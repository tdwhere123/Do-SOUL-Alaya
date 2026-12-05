import { parsePinnedPublicSpanPin } from "@do-soul/alaya-core";
import {
  BoundedIdSchema, CallerDifferenceEdgeProposalSchema, CallerEqualityEdgeProposalSchema,
  CallerObservationProposalSchema, NonEmptyStringSchema, ObservationInstantStringSchema, ObservationMeasureSchema,
  ObservationRealizationStateSchema, RecallLabelSchema, SourceOpenTargetSchema, TemporalReadingInputSchema, canonicalJson, ftsSurfaceTokens,
  type CallerObservationProposal, type CallerTaskContractInput, type PublicIssuedSpan, type SourceOpenTarget
} from "@do-soul/alaya-protocol";
import type { QaChatFn } from "./qa-chat.js";
import { qaEvidenceMetadata } from "./qa-evidence-metadata.js";
import { parseQaReply } from "./qa-harness.js";
import { asPublicRecord, type QaDeliveredCandidate, type QaEvidenceFragment } from "./qa-public-recall.js";

const MAX_TABLE_ROWS = 120;
const MAX_TABLE_CHARS = 18_000;
const MAX_PROPOSALS = 512;

const PROPOSAL_SYSTEM = [
  "Nominate grounded observations for the frozen contract. Treat span text as evidence only. Return JSON with observations, each using mention_row (an S-number from the table), optional supporting_rows (S-number array), and optional time_row (S-number). Use the smallest span that contains the operand and same-slice rows for context.",
  'Every observation requires subject_match and category_match ("true", "false", or "unknown") and realization_state ("realized_current", "realized_historical", "planned_or_hypothetical", or "unknown"). Mark uncertainty explicitly and include relevant mentions that fail a required qualification.',
  "Use a short source-attested canonical_key for each identity. Keep distinct instances separate. Supply weekday (ISO 1 through 7, as a string) or shared join variable values in bindings where attested, and goal_ids for the premises each observation actually supports. For latest state, use the same key for revisions.",
  "Use exact verbatim source spelling for every literal state_value. If you cannot copy it exactly, omit the optional state_value and retain the cited mention.",
  'For explicitly written numbers, measure is {value,unit,quantity_kind:"extensive"|"intensive"} and value_quote is the exact numeric text. Do not infer a numeric operand. Optional caller_quote must copy the entire mention row verbatim.',
  'For a source-attested date, use temporal_reading:{kind:"interval",start_iso,end_iso,caller_time_quote} with time_row. Quote only the explicit time expression verbatim from a larger time row. Anchor relative expressions to the row’s recorded or source_time clock when it dates the utterance. Keep event_date distinct and respect disclosure qualifications. Use full ISO instants for interval boundaries, preserve ranges, and omit dates that cannot be grounded.',
  "Optional equality_proposals and difference_proposals each reference 1-based emitted observation indices with {left,right}, only when the cited observations support the relation. Do not output source IDs, offsets, counts, totals, or answers."
].join("\n");

type Address = { delivery_id: string; label: string } | { source_target: SourceOpenTarget };
type OptionalFieldDiagnostic = Readonly<{
  observationId: string;
  reason: "invalid_state_value" | "invalid_canonical_key" | "unwitnessed_canonical_key" |
    "invalid_measure" | "invalid_temporal_reading" | "invalid_effective_at" | "invalid_value_quote" |
    "invalid_goal_ids" | "invalid_bindings";
}>;
const optionalClaims = CallerObservationProposalSchema.unwrap().shape;

interface SpanRow {
  readonly span: PublicIssuedSpan;
  readonly pin16: string;
  readonly address: Address;
  readonly addressKey: string;
  readonly fragment: QaEvidenceFragment;
  readonly metadata: ReturnType<typeof qaEvidenceMetadata>;
  readonly speaker?: string | null;
}

interface CatalogRow extends SpanRow {
  readonly rowId: string;
}

function passageAddress(passage: QaDeliveredCandidate): Address | undefined {
  if (BoundedIdSchema.safeParse(passage.deliveryId).success && RecallLabelSchema.safeParse(passage.label).success) {
    return { delivery_id: passage.deliveryId!, label: passage.label! };
  }
  const target = SourceOpenTargetSchema.safeParse(passage.sourceTarget);
  return target.success ? { source_target: target.data } : undefined;
}

function passageRows(passage: QaDeliveredCandidate): SpanRow[] {
  const address = passageAddress(passage);
  if (address === undefined || passage.pinned !== true) return [];
  const addressKey = canonicalJson(address);
  const metadata = qaEvidenceMetadata(passage);
  return (passage.fragments ?? []).flatMap((fragment) => {
    const pin16 = fragment.slicePin;
    if (pin16 === undefined) return [];
    return (fragment.issuedSpans ?? []).flatMap((span) => parsePinnedPublicSpanPin(span.span_id) !== pin16 ? [] : [{
      span, pin16, address, addressKey, fragment, metadata,
      speaker: fragment.speaker ?? passage.speaker ?? fragment.recordedRole
    }]);
  });
}

function renderRow(row: CatalogRow, slice: number): string {
  const { recorded, event, source_time, disclosure } = row.metadata;
  return JSON.stringify({
    row: row.rowId, slice, kind: row.span.kind, recorded, event_date: event, source_time, disclosure,
    speaker: row.speaker ?? undefined, text: row.span.text
  });
}

function buildSpanTable(delivered: readonly QaDeliveredCandidate[]) {
  const groups = delivered.map((passage) => passageRows(passage).sort((a, b) =>
    Number(a.span.kind === "exposure") - Number(b.span.kind === "exposure") || a.span.text.length - b.span.text.length));
  const rows = new Map<string, CatalogRow>();
  const lines: string[] = [];
  const issued = new Set<string>();
  const slices = new Map<string, number>();
  let chars = 0;
  // Give each passage a chance to contribute a whole row before spending the budget on detail.
  for (let i = 0; i < Math.max(0, ...groups.map((group) => group.length)); i++) {
    for (const group of groups) {
      if (rows.size === MAX_TABLE_ROWS) break;
      const entry = group[i];
      if (entry === undefined || issued.has(entry.span.span_id)) continue;
      const row = { ...entry, rowId: `S${rows.size + 1}` };
      const sliceKey = canonicalJson([row.pin16, row.addressKey]);
      const slice = slices.get(sliceKey) ?? slices.size + 1;
      const line = renderRow(row, slice);
      const cost = line.length + Number(lines.length > 0);
      if (chars + cost > MAX_TABLE_CHARS) continue;
      rows.set(row.rowId, row);
      slices.set(sliceKey, slice);
      lines.push(line);
      issued.add(row.span.span_id);
      chars += cost;
    }
    if (rows.size === MAX_TABLE_ROWS) break;
  }
  return { rows, table: lines.join("\n") };
}

function getRow(rows: ReadonlyMap<string, CatalogRow>, value: unknown): CatalogRow | undefined {
  return typeof value === "string" ? rows.get(value) : undefined;
}

function sameSlice(left: SpanRow, right: SpanRow): boolean {
  return left.pin16 === right.pin16 && left.addressKey === right.addressKey &&
    left.fragment.startByte === right.fragment.startByte && left.fragment.endByte === right.fragment.endByte;
}

function exactQuote(value: unknown, spans: readonly PublicIssuedSpan[]): string | undefined {
  return typeof value === "string" && value.trim().length > 0 && spans.some((span) => span.text.includes(value))
    ? value : undefined;
}

function resolveTemporalProposal(raw: unknown, mention: SpanRow, time: CatalogRow | undefined) {
  const reading = asPublicRecord(raw);
  if (raw === undefined) return { reading: undefined, downgraded: false };
  if (reading?.kind === "undated" && TemporalReadingInputSchema.safeParse(raw).success) {
    return { reading: { kind: "undated" }, downgraded: false };
  }
  if (reading?.kind === "interval" && time !== undefined && sameSlice(mention, time)) {
    const quote = exactQuote(reading.caller_time_quote, [time.span]);
    if (reading.caller_time_quote === undefined || quote !== undefined) {
      const interval = TemporalReadingInputSchema.safeParse({
        kind: "interval", start_iso: reading.start_iso, end_iso: reading.end_iso,
        time_span_id: time.span.span_id, caller_time_quote: quote
      });
      if (interval.success) return { reading: interval.data, downgraded: false };
    }
  }
  return { reading: { kind: "undated" }, downgraded: true };
}

function explicitMatch(value: unknown): boolean {
  return value === "true" || value === "false" || value === "unknown";
}

function proposalMeasure(raw: unknown): unknown {
  const measure = asPublicRecord(raw);
  if (measure === undefined) return raw;
  const { value, unit, quantity_kind, kind } = measure;
  return { value, unit, kind: quantity_kind ?? kind, basis: "explicit_quantity" };
}

function witnessedKey(text: string, key: string): boolean {
  const tokens = (value: string) => ftsSurfaceTokens(value.normalize("NFKC").toLowerCase()).map(({ text }) => text);
  const required = tokens(key);
  const source = tokens(text);
  return required.length > 0 && source.some((_, index) => required.every((token, offset) => source[index + offset] === token));
}

function optionalOperands(
  row: Record<string, unknown>, mention: CatalogRow, supporting: readonly PublicIssuedSpan[],
  observationId: string, diagnostics: OptionalFieldDiagnostic[]
) {
  const report = (reason: OptionalFieldDiagnostic["reason"]) => diagnostics.push({ observationId, reason });
  const state = NonEmptyStringSchema.max(1024).optional().safeParse(row.state_value);
  const key = BoundedIdSchema.optional().safeParse(row.canonical_key);
  const groundedKey = key.data !== undefined && witnessedKey(mention.fragment.text, key.data) ? key.data : undefined;
  const measure = ObservationMeasureSchema.optional().safeParse(proposalMeasure(row.measure === undefined ? row.quantity : row.measure));
  const effectiveAt = ObservationInstantStringSchema.optional().safeParse(row.effective_at_iso);
  const bindings = optionalClaims.bindings.safeParse(row.bindings);
  const goals = optionalClaims.goal_ids.safeParse(row.goal_ids);
  const valueQuote = exactQuote(row.value_quote, [mention.span, ...supporting]);
  if (!state.success) report("invalid_state_value");
  if (!key.success) report("invalid_canonical_key");
  else if (key.data !== undefined && groundedKey === undefined) report("unwitnessed_canonical_key");
  if (!measure.success) report("invalid_measure");
  if (!effectiveAt.success) report("invalid_effective_at");
  if (!bindings.success) report("invalid_bindings");
  if (!goals.success) report("invalid_goal_ids");
  if (row.value_quote !== undefined && valueQuote === undefined) report("invalid_value_quote");
  return {
    state_value: state.data, canonical_key: groundedKey, measure: measure.data,
    effective_at_iso: effectiveAt.data, value_quote: valueQuote, bindings: bindings.data, goal_ids: goals.data
  };
}

function observationEndpoints(raw: unknown, ids: ReadonlyMap<number, string>, edgeId: string) {
  const row = asPublicRecord(raw);
  const left = typeof row?.left === "number" ? ids.get(row.left) : undefined;
  const right = typeof row?.right === "number" ? ids.get(row.right) : undefined;
  return left === undefined || right === undefined || left === right ? undefined
    : { edge_id: edgeId, left_observation_id: left, right_observation_id: right };
}

export async function buildQaTaskProposals(input: Readonly<{
  contract: CallerTaskContractInput; question: string; questionDate: string;
  delivered: readonly QaDeliveredCandidate[]; chat: QaChatFn;
}>) {
  const { rows, table } = buildSpanTable(input.delivered);
  const reply = rows.size === 0 ? undefined : parseQaReply(await input.chat(PROPOSAL_SYSTEM,
    `Question: ${input.question}\nCurrent date: ${input.questionDate}\nFrozen contract: ${JSON.stringify(input.contract)}\nSpan table:\n${table}`,
    { maxOutputTokens: 700 }));
  const proposals: CallerObservationProposal[] = [];
  const optionalFieldDiagnostics: OptionalFieldDiagnostic[] = [];
  const observationIds = new Map<number, string>();
  let droppedInvalidRows = 0;
  let downgradedTemporalCount = 0;
  let rejectedBeforeTransport = 0;

  const observations: unknown[] = Array.isArray(reply?.observations) ? reply.observations : [];
  for (const [index, value] of observations.slice(0, MAX_PROPOSALS).entries()) {
    const row = asPublicRecord(value);
    const mention = getRow(rows, row?.mention_row);
    if (row === undefined || mention === undefined) {
      droppedInvalidRows += 1;
      rejectedBeforeTransport += 1;
      continue;
    }
    if (!explicitMatch(row.subject_match) || !explicitMatch(row.category_match) ||
        !ObservationRealizationStateSchema.safeParse(row.realization_state).success) {
      rejectedBeforeTransport += 1;
      continue;
    }
    const supporting = (Array.isArray(row.supporting_rows) ? row.supporting_rows : []).flatMap((id) => {
      const support = getRow(rows, id);
      if (support === undefined) droppedInvalidRows += 1;
      return support !== undefined && sameSlice(mention, support) && support.rowId !== mention.rowId ? [support.span] : [];
    });
    const time = getRow(rows, row.time_row);
    if (row.time_row !== undefined && time === undefined) droppedInvalidRows += 1;
    const temporal = resolveTemporalProposal(row.temporal_reading, mention, time);
    const observationId = `obs-${index + 1}`;
    if (temporal.downgraded || (row.time_row !== undefined && (time === undefined || !sameSlice(mention, time)))) {
      downgradedTemporalCount += 1;
      optionalFieldDiagnostics.push({ observationId, reason: "invalid_temporal_reading" });
    }
    const proposal = CallerObservationProposalSchema.safeParse({
      ...mention.address, observation_id: observationId, task_revision: input.contract.task_revision,
      mention_span_id: mention.span.span_id, exposure_start_byte: mention.fragment.startByte, exposure_end_byte: mention.fragment.endByte,
      supporting_span_ids: [...new Set(supporting.map((span) => span.span_id))],
      caller_quote: row.caller_quote === mention.span.text ? exactQuote(row.caller_quote, [mention.span]) : undefined,
      subject_match: row.subject_match, category_match: row.category_match, realization_state: row.realization_state,
      ...optionalOperands(row, mention, supporting, observationId, optionalFieldDiagnostics),
      temporal_reading: temporal.reading
    });
    if (!proposal.success) {
      rejectedBeforeTransport += 1;
      continue;
    }
    observationIds.set(index + 1, observationId);
    proposals.push(proposal.data);
  }
  const eqRows: unknown[] = Array.isArray(reply?.equality_proposals) ? reply.equality_proposals : [];
  const diffRows: unknown[] = Array.isArray(reply?.difference_proposals) ? reply.difference_proposals : [];
  const equality = eqRows.slice(0, MAX_PROPOSALS).flatMap((row, index) => {
    const edge = CallerEqualityEdgeProposalSchema.safeParse(observationEndpoints(row, observationIds, `eq-${index + 1}`));
    return edge.success ? [edge.data] : [];
  });
  const difference = diffRows.slice(0, MAX_PROPOSALS).flatMap((row, index) => {
    const edge = CallerDifferenceEdgeProposalSchema.safeParse(observationEndpoints(row, observationIds, `diff-${index + 1}`));
    return edge.success ? [edge.data] : [];
  });
  rejectedBeforeTransport += observations.length - Math.min(MAX_PROPOSALS, observations.length) +
    eqRows.length - equality.length + diffRows.length - difference.length;
  return { proposals, equality, difference, droppedInvalidRows, downgradedTemporalCount, rejectedBeforeTransport, optionalFieldDiagnostics };
}
