import { findMatchingNumericQuoteText, parsePinnedPublicSpanPin } from "@do-soul/alaya-core";
import {
  BoundedIdSchema, CallerDifferenceEdgeProposalSchema, CallerEqualityEdgeProposalSchema,
  CallerObservationProposalSchema, NonEmptyStringSchema, ObservationInstantStringSchema, ObservationMeasureSchema,
  ObservationRealizationStateSchema, RecallLabelSchema, SourceOpenTargetSchema, TemporalReadingInputSchema, canonicalJson, ftsSurfaceTokens,
  type CallerObservationProposal, type CallerTaskContractInput, type PublicIssuedSpan, type SourceOpenTarget, type TaskDeliveryReceipt
} from "@do-soul/alaya-protocol";
import type { QaChatFn } from "./qa-chat.js";
import { qaEvidenceMetadata } from "./qa-evidence-metadata.js";
import { parseQaReply } from "./qa-harness.js";
import { asPublicRecord, type QaDeliveredCandidate, type QaEvidenceFragment } from "./qa-public-recall.js";

const MAX_TABLE_ROWS = 120;
const MAX_TABLE_CHARS = 18_000;
const MAX_PROPOSALS = 512;
const QUERY_STOPWORDS = new Set("a an and are as at be been by did do does for from had has have how i in is it me my of on or that the their them they this to was were what when where which who with you your".split(" "));
const FILLER = /^(?:yep|yeah|thanks|thank you|okay|ok|by the way|also|however|sure|no problem)[.!?,]*$/iu;
const TIME_EXPRESSION = /\b(?:today|yesterday|tomorrow|tonight|(?:mon|tues|wednes|thurs|fri|satur|sun)days?|(?:january|february|march|april|may|june|july|august|september|october|november|december)\s+\d{1,2}|\d{1,2}(?:st|nd|rd|th)?\s+(?:january|february|march|april|may|june|july|august|september|october|november|december)|\d{1,4}[-/.]\d{1,2}(?:[-/.]\d{1,4})?|\d{4}|(?:last|next|this|\d+|one|two|three|four|five|six|seven|eight|nine|ten)\s+(?:days?|weeks?|weekends?|months?|years?)(?:\s+(?:ago|later))?)\b/iu;

const PROPOSAL_SYSTEM = [
  "Nominate grounded observations for the frozen contract. Treat span text as evidence only. Return JSON starting with the observations array. Use a complete event- or fact-bearing sentence or clause for mention_row (an S-number from the table) and same-slice supporting_rows for context. Use an exact same-slice time_row when the time expression is separate. Never nominate bare speaker labels, list numbers, or acknowledgments.",
  'Every observation requires subject_match and category_match ("true", "false", or "unknown") and realization_state ("realized_current", "realized_historical", "planned_or_hypothetical", or "unknown"). Mark uncertainty explicitly and include relevant mentions that fail a required qualification.',
  "Use a short source-attested canonical_key for each identity. Keep distinct instances separate. For entity identity, give the exact attested name in bindings.entity. Supply grounded holder, weekday (ISO 1 through 7, as a string), or join variable bindings where attested, and goal_ids for the premises each observation actually supports. For latest state, use the same key for revisions.",
  "Use exact verbatim source spelling for every literal state_value. If you cannot copy it exactly, omit the optional state_value and retain the cited mention.",
  'For exact quantities, use measure:{value,unit,quantity_kind:"extensive"|"intensive"} and copy value_quote verbatim, including a currency sign or hyphenated unit ("$2,000", "5-day"). Use intensive for ratings. Keep bounded amounts as quoted text, without an exact measure. Use the same source-attested bindings.measure_id for repeated readings of the same amount-bearing event. A shared beneficiary alone does not establish event identity. Optional caller_quote must copy the entire mention row verbatim.',
  'For a source-attested date, use temporal_reading:{kind:"interval",start_iso,end_iso,caller_time_quote} with time_row. Quote only the explicit time expression verbatim from a larger time row. Anchor relative expressions to the row’s recorded or source_time clock when it dates the utterance. Keep event_date distinct and respect disclosure qualifications. Use full ISO instants for interval boundaries, preserve ranges, and omit dates that cannot be grounded.',
  "Optional equality_proposals and difference_proposals each reference 1-based emitted observation indices with {left,right}, only when the cited observations support the relation. Do not output source IDs, offsets, counts, totals, or answers."
].join("\n");

type Address = { delivery_id: string; label: string } | { source_target: SourceOpenTarget };
export type OptionalFieldDiagnostic = Readonly<{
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
  readonly physicalKey: string;
  readonly fragment: QaEvidenceFragment;
  readonly metadata: ReturnType<typeof qaEvidenceMetadata>;
  readonly speaker?: string | null;
}

interface CatalogRow extends SpanRow {
  readonly rowId: string;
  readonly contextOnly: boolean;
}

type OperandPins = NonNullable<TaskDeliveryReceipt["operand_pins"]>;

function spanKey(root: string, version: string, start: number, end: number): string {
  return canonicalJson([root, version, start, end]);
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
      physicalKey: passage.rootId !== undefined && passage.sourceVersion !== undefined
        ? spanKey(passage.rootId, passage.sourceVersion, span.abs_start, span.abs_end) : span.span_id,
      speaker: fragment.speaker ?? passage.speaker ?? fragment.recordedRole
    }]);
  });
}

function renderRow(row: CatalogRow, slice: number): string {
  const { recorded, event, source_time, disclosure } = row.metadata;
  return JSON.stringify({
    row: row.rowId, slice, kind: row.span.kind, recorded, event_date: event, source_time, disclosure,
    speaker: row.speaker ?? undefined, context_only: row.contextOnly || undefined, text: row.span.text
  });
}

function tokens(value: string): string[] {
  return ftsSurfaceTokens(value.normalize("NFKC").toLowerCase()).map(({ text }) => text);
}

function isNoise({ span, fragment }: SpanRow, query: ReadonlySet<string>): boolean {
  const content = span.text.trim();
  if (!/[\p{L}\p{N}]/u.test(content) || /^(?:user|assistant|system|human|st):?\.?$/iu.test(content) ||
      /^\[image(?:\])?$/iu.test(content) || FILLER.test(content) ||
      /^[\p{Lu}][\p{L}'’-]*:$/u.test(content)) return true;
  const numeric = /^(\d+)([.)])?$/u.exec(content);
  if (numeric === null && !/^[\p{Lu}][\p{L}'’-]*$/u.test(content)) return false;
  const bytes = Buffer.from(fragment.text, "utf8");
  const before = bytes.subarray(0, span.rel_start).toString("utf8");
  const after = bytes.subarray(span.rel_end).toString("utf8");
  if (!/(?:^|\n)[\t ]*$/u.test(before)) return false;
  if (/^[\t ]*:/u.test(after)) return true;
  if (numeric === null || (numeric[2] === undefined && query.has(content))) return false;
  const punctuation = numeric[2] ?? /^[.)]/u.exec(after)?.[0];
  if (punctuation === undefined && !/^[\t ]*(?:\n|$)/u.test(after)) return false;
  const ordinal = Number(numeric[1]);
  // A punctuated number can be a complete answer. Require a sibling ordinal
  // in the issued slice before treating it as a list marker.
  return [...fragment.text.matchAll(/^[\t ]*(\d+)(?:([.)])(?=[\t ]|$)|(?=[\t ]*$))/gmu)]
    .some((sibling) => Math.abs(Number(sibling[1]) - ordinal) === 1 && (punctuation !== undefined || sibling[2] !== undefined));
}

function rankedRows(rows: readonly SpanRow[], query: ReadonlySet<string>, pinned: ReadonlySet<string>) {
  return rows.filter((row) => pinned.has(row.physicalKey) || pinned.has(row.span.span_id) || !isNoise(row, query))
    .map((row) => {
      const words = tokens(row.span.text);
      const overlap = new Set(words.filter((word) => query.has(word))).size;
      const time = TIME_EXPRESSION.test(row.span.text);
      return {
        row, overlap, time,
        priority: row.span.kind === "exposure" ? 0 : words.length < 3 ? 1 :
          row.span.kind === "sentence" || row.span.kind === "clause" ? 3 : 2
      };
    }).sort((a, b) => b.priority - a.priority || b.overlap - a.overlap || Number(b.time) - Number(a.time) ||
      a.row.span.text.length - b.row.span.text.length);
}

function buildSpanTable(delivered: readonly QaDeliveredCandidate[], question: string, pinned: ReadonlySet<string>,
  delta?: { readonly represented: ReadonlySet<string>; readonly retained: readonly QaDeliveredCandidate[] }) {
  const query = new Set(tokens(question).filter((token) => !QUERY_STOPWORDS.has(token)));
  const groups = delivered.map((passage) => rankedRows(passageRows(passage), query, pinned));
  const isPinned = (row: SpanRow) => pinned.has(row.physicalKey) || pinned.has(row.span.span_id);
  const eligible = (row: SpanRow) => delta === undefined ||
    (!isPinned(row) && !delta.represented.has(row.physicalKey) && !delta.represented.has(row.span.span_id));
  const rows = new Map<string, CatalogRow>();
  const lines: string[] = [];
  const issued = new Set<string>();
  const slices = new Map<string, number>();
  let chars = 0;
  const append = (entries: readonly SpanRow[]) => {
    const sliceKey = canonicalJson([entries[0]!.pin16, entries[0]!.addressKey]);
    const slice = slices.get(sliceKey) ?? slices.size + 1;
    const pending = entries.filter((row) => !issued.has(row.span.span_id)).map((row, index) =>
      ({ ...row, rowId: `S${rows.size + index + 1}`, contextOnly: !eligible(row) }));
    const rendered = pending.map((row) => renderRow(row, slice));
    const cost = rendered.reduce((total, line) => total + line.length + 1, 0) - Number(lines.length === 0 && pending.length > 0);
    if (rows.size + pending.length > MAX_TABLE_ROWS || chars + cost > MAX_TABLE_CHARS) return;
    for (const row of pending) {
      rows.set(row.rowId, row);
      issued.add(row.span.span_id);
    }
    slices.set(sliceKey, slice);
    lines.push(...rendered);
    chars += cost;
  };
  const retainedRows = delta?.retained.flatMap(passageRows) ?? [];
  for (const row of [...retainedRows, ...groups.flatMap((group) => group.map(({ row }) => row))]) {
    if (isPinned(row)) append([row]);
  }
  const candidates = groups.map((group) => group.filter(({ row }) => eligible(row)));
  // A temporal operand travels with the first selected sentence from its slice.
  const timeRows = groups.map((group) => group.filter(({ row, time }) => time && row.span.kind !== "exposure")
    .sort((a, b) => a.row.span.text.length - b.row.span.text.length));
  const compactOperands = groups.map((group) => group.filter(({ row, priority, time, overlap }) =>
    priority === 1 && !time && !isPinned(row) && (overlap > 0 || /^[\p{Lu}\p{N}]/u.test(row.span.text.trim()))));
  for (let i = 0; i < Math.max(0, ...candidates.map((group) => group.length)); i++) {
    for (const [index, group] of candidates.entries()) {
      const entry = group[i];
      if (entry === undefined || issued.has(entry.row.span.span_id)) continue;
      const times = timeRows[index]!.filter(({ row }) => sameSlice(row, entry.row));
      const time = (times.find(({ row }) =>
        row.span.abs_start >= entry.row.span.abs_start && row.span.abs_end <= entry.row.span.abs_end) ?? times[0])?.row;
      append(time === undefined || time.span.span_id === entry.row.span.span_id ? [entry.row] : [entry.row, time]);
      if (entry.priority >= 2 && issued.has(entry.row.span.span_id)) {
        const compact = compactOperands[index]!.find(({ row }) => sameSlice(row, entry.row))?.row;
        if (compact !== undefined && !issued.has(compact.span.span_id)) append([compact]);
      }
    }
    if (rows.size === MAX_TABLE_ROWS) break;
  }
  return { rows, table: lines.join("\n") };
}

// Reuse a complete array, including invalid entries for the normal validator.
// For a truncated array, recover only complete objects from its prefix.
function recoverObservationPrefix(text: string): unknown[] | undefined {
  const start = observationArrayStart(text);
  if (start === undefined) return undefined;
  const end = objectBoundary(text, start - 1);
  if (end !== undefined) {
    if (end < 0 || !/^\s*(?:,|$)/u.test(text.slice(end))) return undefined;
    try { return JSON.parse(text.slice(start - 1, end)); }
    catch { return undefined; }
  }
  let cursor = start;
  const observations: unknown[] = [];
  while (observations.length < MAX_PROPOSALS) {
    while (/\s/u.test(text[cursor] ?? "")) cursor++;
    if (cursor === text.length) return observations;
    if (text[cursor] !== "{") return undefined;
    const boundary = objectBoundary(text, cursor);
    if (boundary === undefined) return observations;
    if (boundary < 0) return undefined;
    const row = parseQaReply(text.slice(cursor, boundary));
    if (row === undefined) return undefined;
    observations.push(row);
    cursor = boundary;
    while (/\s/u.test(text[cursor] ?? "")) cursor++;
    if (cursor === text.length) return observations;
    if (text[cursor++] !== ",") return undefined;
  }
  return observations;
}

function observationArrayStart(text: string): number | undefined {
  const start = /^\s*(?:```(?:json)?\s*)?\{/iu.exec(text);
  if (start === null) return undefined;
  const property = /\s*("(?:[^"\\]|\\.)*")\s*:\s*/uy;
  const scalar = /(?:"(?:[^"\\]|\\.)*"|null|true|false|-?\d+(?:\.\d+)?(?:e[+-]?\d+)?)/iuy;
  property.lastIndex = start[0].length;
  for (let match = property.exec(text); match !== null; match = property.exec(text)) {
    const value = property.lastIndex;
    if (match[1] === '"observations"' && text[value] === "[") return value + 1;
    scalar.lastIndex = value;
    const end = text[value] === "{" || text[value] === "[" ? objectBoundary(text, value)
      : scalar.test(text) ? scalar.lastIndex : undefined;
    if (end === undefined || end < 0 || parseQaReply(`{${match[0]}${text.slice(value, end)}}`) === undefined) return undefined;
    const separator = /^\s*,/u.exec(text.slice(end));
    if (separator === null) return undefined;
    property.lastIndex = end + separator[0].length;
  }
}

function objectBoundary(text: string, start: number): number | undefined {
  const closing: string[] = [];
  let quoted = false;
  for (let i = start; i < text.length; i++) {
    const char = text[i];
    if (quoted && char === "\\") i++;
    else if (char === '"') quoted = !quoted;
    else if (!quoted && (char === "{" || char === "[")) closing.push(char === "{" ? "}" : "]");
    else if (!quoted && (char === "}" || char === "]")) {
      if (closing.pop() !== char) return -1;
      if (closing.length === 0) return i + 1;
    }
  }
}

export interface QaProposalReplyDiagnostic {
  readonly reason: "truncated_proposal_reply";
  readonly recovered_proposals: number;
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
  const required = tokens(key);
  const source = tokens(text);
  return required.length > 0 && source.some((_, index) => required.every((token, offset) => source[index + offset] === token));
}

function sourceLiteralMeasure(raw: unknown, mention: CatalogRow, spans: readonly PublicIssuedSpan[], quote: string | undefined,
  fromState: boolean) {
  const record = asPublicRecord(raw);
  if (record === undefined || (record.basis !== undefined && record.basis !== "explicit_quantity") ||
      Object.keys(record).some((key) => !["value", "unit", "kind", "quantity_kind", "basis"].includes(key))) return;
  const parsed = ObservationMeasureSchema.safeParse(proposalMeasure({
    ...record, kind: record.kind ?? "extensive"
  }));
  if (!parsed.success) return;
  const fragment = mention.fragment;
  // The nomination uses the visible fragment. Core enforces the actual boundary when it reopens the source.
  const witness = findMatchingNumericQuoteText({
    source: { text: fragment.text, start_byte: fragment.startByte, more_after: false },
    spans, measure: parsed.data
  }, quote);
  if (witness === "bounded" || witness === "non_additive") return witness;
  if (typeof witness === "object" && (witness.duration === true ||
      (witness.currency !== undefined && (!fromState || witness.currency.additive)) ||
      (!fromState && /^\d+(?:,\d{3})*(?:\.\d+)?-[a-z]+$/iu.test(witness.literal)))) {
    return { measure: { ...parsed.data, unit: witness.unit }, value_quote: witness.literal };
  }
}

function optionalOperands(
  row: Record<string, unknown>, mention: CatalogRow, supporting: readonly PublicIssuedSpan[],
  observationId: string, diagnostics: OptionalFieldDiagnostic[]
) {
  const report = (reason: OptionalFieldDiagnostic["reason"]) => diagnostics.push({ observationId, reason });
  const state = NonEmptyStringSchema.max(1024).optional().safeParse(row.state_value);
  const key = BoundedIdSchema.optional().safeParse(row.canonical_key);
  const groundedKey = key.data !== undefined && witnessedKey(mention.fragment.text, key.data) ? key.data : undefined;
  const rawMeasure = row.measure === undefined ? row.quantity : row.measure;
  const measure = ObservationMeasureSchema.optional().safeParse(proposalMeasure(rawMeasure));
  const effectiveAt = ObservationInstantStringSchema.optional().safeParse(row.effective_at_iso);
  const bindings = optionalClaims.bindings.safeParse(row.bindings);
  const goals = optionalClaims.goal_ids.safeParse(row.goal_ids);
  const spans = [mention.span, ...supporting];
  const valueQuote = exactQuote(row.value_quote, spans);
  const fromState = rawMeasure === undefined && !state.success;
  const grounded = row.value_quote !== undefined && valueQuote === undefined ? undefined
    : sourceLiteralMeasure(measure.data ?? (fromState ? row.state_value : undefined), mention, spans, valueQuote, fromState);
  const literal = typeof grounded === "object" ? grounded : undefined;
  const excludedMeasure = grounded === "bounded" || grounded === "non_additive";
  if (!state.success) report("invalid_state_value");
  if (!key.success) report("invalid_canonical_key");
  else if (key.data !== undefined && groundedKey === undefined) report("unwitnessed_canonical_key");
  if (!measure.success || (excludedMeasure && measure.data !== undefined)) report("invalid_measure");
  if (!effectiveAt.success) report("invalid_effective_at");
  if (!bindings.success) report("invalid_bindings");
  if (!goals.success) report("invalid_goal_ids");
  if (row.value_quote !== undefined && valueQuote === undefined) report("invalid_value_quote");
  return {
    state_value: state.data, canonical_key: groundedKey, measure: excludedMeasure ? undefined : literal?.measure ?? measure.data,
    effective_at_iso: effectiveAt.data, value_quote: literal?.value_quote ?? valueQuote, bindings: bindings.data, goal_ids: goals.data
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
  operandPins?: OperandPins;
  operandSpanIds?: readonly string[];
  delta?: { readonly round: number; readonly represented: ReadonlySet<string>; readonly retained: readonly QaDeliveredCandidate[];
    readonly onAttemptAdmitted?: () => void };
}>) {
  const pinned = new Set([...(input.operandSpanIds ?? []), ...(input.operandPins ?? []).flatMap(({ spans }) =>
    spans.map((span) => spanKey(span.root_id, span.source_version, span.start_byte, span.end_byte)))]);
  const { rows, table } = buildSpanTable(input.delivered, input.question, pinned, input.delta);
  const inspected = [...rows.values()].filter(({ contextOnly }) => !contextOnly);
  const raw = inspected.length === 0 ? undefined : await input.chat(PROPOSAL_SYSTEM +
    (input.delta === undefined ? "" : "\nUse only newly exposed rows for mention_row. Rows marked context_only are available as same-slice context."),
    `Question: ${input.question}\nCurrent date: ${input.questionDate}\nFrozen contract: ${JSON.stringify(input.contract)}\nSpan table:\n${table}`,
    { maxOutputTokens: 1600, ...(input.delta?.onAttemptAdmitted === undefined ? {} : { onAttemptAdmitted: input.delta.onAttemptAdmitted }) });
  const reply = raw === undefined ? undefined : parseQaReply(raw);
  const partial = raw === undefined || reply !== undefined ? undefined : recoverObservationPrefix(raw);
  const suffix = input.delta === undefined ? "" : `delta-${input.delta.round}-`;
  const proposals: CallerObservationProposal[] = [];
  const optionalFieldDiagnostics: OptionalFieldDiagnostic[] = [];
  const observationIds = new Map<number, string>();
  let droppedInvalidRows = 0;
  let downgradedTemporalCount = 0;
  let rejectedBeforeTransport = 0;

  const observations: unknown[] = Array.isArray(reply?.observations) ? reply.observations : (partial ?? []);
  for (const [index, value] of observations.slice(0, MAX_PROPOSALS).entries()) {
    const row = asPublicRecord(value);
    const mention = getRow(rows, row?.mention_row);
    if (row === undefined || mention === undefined || mention.contextOnly) {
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
    const observationId = `obs-${suffix}${index + 1}`;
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
    const edge = CallerEqualityEdgeProposalSchema.safeParse(observationEndpoints(row, observationIds, `eq-${suffix}${index + 1}`));
    return edge.success ? [edge.data] : [];
  });
  const difference = diffRows.slice(0, MAX_PROPOSALS).flatMap((row, index) => {
    const edge = CallerDifferenceEdgeProposalSchema.safeParse(observationEndpoints(row, observationIds, `diff-${suffix}${index + 1}`));
    return edge.success ? [edge.data] : [];
  });
  rejectedBeforeTransport += observations.length - Math.min(MAX_PROPOSALS, observations.length) +
    eqRows.length - equality.length + diffRows.length - difference.length;
  const replyDiagnostic: QaProposalReplyDiagnostic | undefined = partial === undefined ? undefined :
    { reason: "truncated_proposal_reply", recovered_proposals: proposals.length };
  return { proposals, equality, difference, droppedInvalidRows, downgradedTemporalCount, rejectedBeforeTransport, optionalFieldDiagnostics,
    replyDiagnostic, catalogInspected: raw !== undefined,
    represented: inspected.flatMap(({ span, physicalKey }) => [span.span_id, physicalKey]) };
}
