import { AlayaError, canonicalJson, quotePassageText, sourceDisclosure, SourceDisclosureSchema, type PassageItem } from "@do-soul/alaya-protocol";
import { projectModelFacingToolResult } from "./single-copy-projection.js";
import { parseJsonRecord } from "./action-protocol.js";
import { passageReadMatchesRequest } from "./passage-projection.js";

export const ANSWER_SYSTEM_UNIVERSAL =
  "Answer the user's question grounded strictly in the provided sources.\n" +
  "Rules:\n" +
  '1. Verify exact speaker, entity, and person attribution. For factual questions about an event, attribute, or specific person not supported by the sources (or attributed to a different person), clearly say you don\'t know rather than guessing or substituting another person. When the question explicitly asks what a person would likely think, prefer, or do (e.g., "would ... likely", preferences, or recommendations), give a concise inference grounded strictly in THAT specific person\'s stated traits, interests, or experiences in the sources.\n' +
  "2. Resolve relative time expressions inside a source ('yesterday', 'last week', 'this month', 'last year', etc.) against THAT source's recorded event time (its `recorded=` / `source_time.at` timestamp), NOT `Current date`; compute concrete calendar dates or durations when supported by the dated sources.\n" +
  "3. For counts, lists, or updates across multiple sources, enumerate distinct events or items carefully and trust the most recently dated source when an attribute changed over time.";

type Row = Record<string, unknown>;
type Interval = { start_byte: number; end_byte: number; text: string };
type MoreAfter = boolean | "unknown";
type Address = {
  delivery?: string; label?: string; asOf?: string; target?: Row;
  adjacentTo?: { anchor: Address; relation: unknown; step: unknown };
};
type Observation = {
  address: Address; fragments: readonly Interval[]; edge?: number; moreAfter: MoreAfter;
  qualifications: Row;
};
type DirectoryStatement = { address: Address; statement: Row };
type Acquisitions = {
  observations: Observation[]; directory: DirectoryStatement[]; governed: Row[];
  pageQualifications: Map<string, Row>;
};
type Source = {
  key: string; intervals: Interval[]; observations: Observation[];
  leadingGapEnd: number; moreAfter: MoreAfter;
};

export function accumulatePassageContext(events: readonly Row[], options: { workspaceId?: string } = {}) {
  const additions: Acquisitions = { observations: [], directory: [], governed: [], pageQualifications: new Map() };
  const metrics = {
    recall_calls: 0, open_attempts: 0, open_successes: 0, open_zero_byte_successes: 0,
    public_errors: 0, failed_calls: 0, model_facing_recall_bytes: 0, model_facing_open_bytes: 0,
    bound_text_recall_bytes: 0, bound_text_open_bytes: 0, leading_gap_count: 0, source_count: 0,
    total_covered_utf8_bytes: 0, directory_remaining_count: 0
  };
  for (const event of events) {
    if (event.kind !== "mcp_call" && event.kind !== "host_setup") continue;
    const recall = event.tool === "soul.recall";
    if (!recall && event.tool !== "soul.open_pointer") continue;
    if (recall) metrics.recall_calls += 1; else metrics.open_attempts += 1;
    const reply = readReply(event);
    if (recall) metrics.model_facing_recall_bytes += reply.visibleBytes;
    else metrics.model_facing_open_bytes += reply.visibleBytes;
    if (event.response_state === "public_error") metrics.public_errors += 1;
    if (reply.output === undefined) { metrics.failed_calls += 1; continue; }
    const start = additions.observations.length;
    const zeroByteOpen = acquireReply(additions, recall, reply.output, record(event.arguments) ?? {});
    const acquired = additions.observations.slice(start).flatMap(observation => observation.fragments);
    const boundBytes = coveredBytes(acquired);
    if (recall) {
      metrics.bound_text_recall_bytes += boundBytes;
    } else {
      metrics.open_successes += 1;
      if (zeroByteOpen) metrics.open_zero_byte_successes += 1;
      metrics.bound_text_open_bytes += boundBytes;
    }
  }
  const { sources, directory } = bindAcquisitions(additions, options.workspaceId);
  metrics.source_count = sources.length;
  metrics.total_covered_utf8_bytes = sources.reduce((sum, source) => sum + coveredBytes(source.intervals), 0);
  metrics.leading_gap_count = sources.filter(source => source.leadingGapEnd > 0).length;
  metrics.directory_remaining_count = directory.length;
  return { sources, directory, governed: additions.governed,
    page_qualifications: [...additions.pageQualifications.values()], metrics };
}

function readReply(event: Row): { output?: Row; visibleBytes: number } {
  if (event.response_state !== "received" && event.response_state !== "public_error") return { visibleBytes: 0 };
  const projection = projectModelFacingToolResult(event.envelope ?? null);
  if (projection.kind === "invalid_passage") conflict("invalid passage in a settled MCP call");
  const visibleBytes = Buffer.byteLength(projection.kind === "passage_text" ? projection.text : canonicalJson(projection.value));
  if (event.model_visible_bytes !== undefined && event.model_visible_bytes !== visibleBytes) {
    conflict("recorded model-visible byte count differs from the tool projection");
  }
  if (event.response_state === "public_error") return { visibleBytes };
  if (projection.kind === "passage_text") {
    const expected = event.tool === "soul.recall" ? "page" : "read";
    const args = record(event.arguments);
    if (projection.output.passage_kind !== expected || args?.response_view !== "passage") {
      conflict("passage does not bind its MCP request");
    }
    if (projection.output.passage_kind === "read" && !passageReadMatchesRequest(projection.output, args)) {
      conflict("passage read returned a different address");
    }
    return { visibleBytes, output: projection.output };
  }
  const envelope = record(event.envelope);
  const structured = record(envelope?.structuredContent);
  const blocks = envelope?.content;
  const text = Array.isArray(blocks) && blocks.length === 1 ? record(blocks[0])?.text : undefined;
  const payload = typeof text === "string" ? parseJsonRecord(text) : undefined;
  if (structured !== undefined && (payload === undefined || canonicalJson(structured) !== canonicalJson(payload))) {
    conflict("legacy MCP text and structured output disagree");
  }
  if (payload?.ok !== true || (payload.tool_name !== undefined && payload.tool_name !== event.tool)) return { visibleBytes };
  const output = record(payload.output);
  if (output?.response_view === "passage" || record(event.arguments)?.response_view === "passage") {
    conflict("passage receipt lacks validated passage text and structure");
  }
  return { visibleBytes, ...(output === undefined ? {} : { output }) };
}

function acquireReply(into: Acquisitions, recall: boolean, output: Row, args: Row): boolean {
  const index = record(output.index);
  if (recall) acquirePageQualifications(into, output, index);
  const address: Address = {
    delivery: string(output.delivery_id) ?? string(args.delivery_id),
    label: string(output.label) ?? string(args.label),
    asOf: string(output.as_of) ?? string(index?.as_of) ?? string(args.source_observed_at)
  };
  if (output.response_view === "passage") {
    // readReply checked the tagged schema and its exact rendering.
    return acquirePassage(into, output, address, record(args.source_target));
  }
  if (!recall) return acquireLegacyOpen(into, output, args, address);
  const entries = rows(index?.entries);
  rows(output.results).forEach((row, ordinal) => {
    const entry = entries[ordinal];
    const target = record(row.target) ?? record(entry?.target);
    const rowAddress = { ...address, label: string(row.label) ?? string(entry?.label),
      target: record(row.source_target) ?? target };
    const span = record(row.span) ?? record(target?.span) ?? record(record(entry?.target)?.span);
    if (row.object_kind === "source_evidence" || target?.kind === "source_evidence" ||
        row.object_kind === undefined && target?.kind === undefined && span !== undefined) {
      acquireLegacySource(into, rowAddress, span, row.payload_available === false ? undefined : row.text ?? row.content_preview,
        { ...qualifications(row), rank: row.rank ?? ordinal + 1 });
    } else {
      into.governed.push(row);
    }
  });
  acquireDirectory(into, address, output.member_index);
  return false;
}

function acquirePageQualifications(into: Acquisitions, output: Row, index: Row | undefined): void {
  const details = {
    active_constraints: output.active_constraints,
    active_constraints_count: output.active_constraints_count,
    active_constraints_completeness: output.active_constraints_completeness,
    degradation_reason: output.degradation_reason,
    completeness: output.completeness ?? index?.completeness,
    order_status: output.order_status ?? index?.order_status
  };
  if (Object.values(details).some(value => value !== undefined)) {
    into.pageQualifications.set(canonicalJson(details), details);
  }
}

function acquireLegacyOpen(into: Acquisitions, output: Row, args: Row, address: Address): boolean {
  const content = record(output.content);
  if (content === undefined) return false;
  const kind = output.object_kind ?? content.object_kind;
  if (kind !== "source_evidence" && !(kind === undefined && content.span !== undefined)) {
    into.governed.push({ ...content, object_id: output.object_id ?? content.object_id });
    return false;
  }
  const target = record(output.target) ?? record(args.source_target);
  const span = record(content.span) ?? record(target?.span);
  const zeroByte = span?.content_complete === true && typeof span.content_end === "number" &&
    span.content_start === span.content_end && (content.content === null || content.content === "");
  acquireLegacySource(into, { ...address, target }, span, zeroByte ? "" : content.content, qualifications(content));
  for (const adjacent of rows(output.adjacent_context)) {
    const nested = record(adjacent.content);
    const neighbor = { ...adjacent, ...nested };
    const neighborTarget = record(adjacent.target) ?? record(adjacent.source_target);
    acquireLegacySource(into, neighborAddress(address, adjacent, neighborTarget),
      record(neighbor.span) ?? record(neighborTarget?.span), nested?.content ?? adjacent.content ?? adjacent.text,
      { ...qualifications(neighbor), relation: adjacent.relation, step: adjacent.step });
  }
  return zeroByte;
}

function acquirePassage(into: Acquisitions, output: Row, address: Address, requestedTarget: Row | undefined): boolean {
  if (output.passage_kind === "page") {
    for (const item of output.items as readonly PassageItem[]) {
      acquirePassageItem(into, item, address, record(output.shared_qualifiers));
    }
    acquireDirectory(into, address, output.directory);
    return false;
  }
  const item = output.item as PassageItem;
  acquirePassageItem(into, item, { ...address, target: requestedTarget });
  for (const adjacent of rows(output.adjacent)) {
    acquirePassageItem(into, adjacent.passage as PassageItem, neighborAddress(address, adjacent),
      { relation: adjacent.relation, step: adjacent.step });
  }
  return item.kind === "source_passage" && item.payload_available && item.fragments.length === 0 &&
    item.coverage.requested_offset !== undefined && item.coverage.more_after === false;
}

function acquirePassageItem(into: Acquisitions, item: PassageItem, address: Address, inherited?: Row): void {
  if (item.kind !== "source_passage") { into.governed.push(item); return; }
  const { fragments, coverage } = item;
  const details = { ...inherited, ...qualifications(item) };
  into.observations.push({
    address: {
      ...address, label: item.label ?? address.label, target: item.source_target ?? address.target,
      asOf: address.asOf ?? string(record(details.source_disclosure)?.evaluated_as_of)
    },
    fragments: fragments.map(({ start_byte, end_byte, text }) => ({ start_byte, end_byte, text })),
    edge: fragments.at(-1)?.end_byte ?? coverage.requested_offset,
    moreAfter: coverage.more_after,
    qualifications: {
      ...details, coverage, payload_available: item.payload_available,
      fragment_attribution: fragments.map(({ text: _text, ...attribution }) => attribution)
    }
  });
}

function acquireLegacySource(into: Acquisitions, address: Address, span: Row | undefined, text: unknown, details: Row): void {
  if (span === undefined || typeof text !== "string") return;
  const start = span.content_start, end = span.content_end;
  if (typeof start !== "number" || typeof end !== "number") conflict("legacy source read lacks byte offsets");
  const fragment = { start_byte: start, end_byte: end, text };
  validateInterval(fragment);
  into.observations.push({
    address: { ...address, asOf: address.asOf ?? string(record(details.source_disclosure)?.evaluated_as_of) },
    fragments: end === start ? [] : [fragment], edge: end,
    moreAfter: span.content_complete === true ? false : span.content_complete === false ? true : "unknown",
    qualifications: { ...details, span }
  });
}

function acquireDirectory(into: Acquisitions, address: Address, entries: unknown): void {
  for (const entry of rows(entries)) {
    const label = string(entry.label);
    if (address.delivery === undefined || label === undefined) continue;
    into.directory.push({
      address: { ...address, label, target: record(entry.source_target) },
      statement: { ...entry, kind: "directory_statement" }
    });
  }
}

function qualifications(row: Row): Row {
  const keys = [
    "rank", "source_time", "source_disclosure", "text_disclosures", "continuity", "recorded_role",
    "semantic_dependencies", "pending_incomplete", "staged_warnings", "source_lookup_reasons", "evidence_pointers"
  ];
  const fields = Object.fromEntries(keys.filter(key => row[key] !== undefined).map(key => [key, row[key]]));
  if (Array.isArray(fields.source_disclosure)) {
    const parsed = SourceDisclosureSchema.safeParse(fields.source_disclosure);
    if (parsed.success) {
      const disclosure = sourceDisclosure(parsed.data);
      fields.source_disclosure = disclosure;
      if (fields.source_time === undefined && disclosure.source_time !== undefined) fields.source_time = disclosure.source_time;
    }
  }
  return fields;
}

function neighborAddress(anchor: Address, neighbor: Row, target?: Row): Address {
  const label = string(neighbor.label) ?? string(record(neighbor.passage)?.label);
  return label !== undefined ? { delivery: string(neighbor.delivery_id) ?? anchor.delivery, label, target, asOf: anchor.asOf }
    : { delivery: anchor.delivery, asOf: anchor.asOf, target,
      adjacentTo: { anchor, relation: neighbor.relation, step: neighbor.step } };
}

function bindAcquisitions(additions: Acquisitions, workspaceId: string | undefined) {
  const clocks = new Map<string, string>();
  const addresses = [...additions.observations, ...additions.directory].map(row => row.address);
  for (const address of addresses) {
    if (address.delivery === undefined || address.asOf === undefined) continue;
    const prior = clocks.get(address.delivery);
    if (prior !== undefined && prior !== address.asOf) conflict("a delivery was reused at another as-of clock");
    clocks.set(address.delivery, address.asOf);
  }
  const roots = new Map<string, string>();
  const identity = (address: Address): string | undefined => rootKey({
    ...address, asOf: address.asOf ?? clocks.get(address.delivery ?? "")
  }, workspaceId);
  for (const address of addresses) {
    const label = labelKey(address), root = identity(address);
    if (label === undefined || root === undefined) continue;
    const prior = roots.get(label);
    if (prior !== undefined && prior !== root) conflict("a delivery label was rebound to another source");
    roots.set(label, root);
  }
  function keyOf(address: Address): string | undefined {
    const label = labelKey(address);
    const key = identity(address) ?? (label === undefined ? undefined : roots.get(label) ?? label);
    if (key !== undefined || address.adjacentTo === undefined) return key;
    const { anchor, relation, step } = address.adjacentTo;
    const anchorKey = keyOf(anchor);
    return anchorKey === undefined ? undefined : canonicalJson(["adjacent", anchorKey, relation, step]);
  }
  const grouped = new Map<string, Observation[]>();
  for (const observation of additions.observations) {
    const key = keyOf(observation.address);
    if (key === undefined) conflict("source bytes lack immutable target or delivery label");
    const observations = grouped.get(key) ?? [];
    if (observations.length === 0) grouped.set(key, observations);
    observations.push(observation);
  }
  const directory = new Map<string, DirectoryStatement>();
  for (const entry of additions.directory) {
    const key = keyOf(entry.address)!;
    if (!grouped.get(key)?.some(row => row.edge !== undefined || row.fragments.length > 0)) {
      directory.set(labelKey(entry.address)!, entry);
    }
  }
  return {
    sources: [...grouped].map(([key, observations]) => mergeSource(key, observations)),
    directory: [...directory.values()]
  };
}

function rootKey(address: Address, workspaceId?: string): string | undefined {
  const target = address.target;
  const workspace = string(target?.workspace_id) ?? workspaceId;
  const parts = [workspace, target?.root_kind, target?.root_id, target?.source_version, target?.content_digest];
  return parts.every(part => typeof part === "string" && part.length > 0)
    ? canonicalJson(["source", ...parts, target?.evidence_object_id ?? null, address.asOf ?? null]) : undefined;
}

function labelKey({ delivery, label }: Address): string | undefined {
  return delivery !== undefined && label !== undefined ? canonicalJson(["label", delivery, label]) : undefined;
}

function mergeSource(key: string, observations: Observation[]): Source {
  const intervals: Interval[] = [];
  const sorted = observations.flatMap(observation => observation.fragments)
    .sort((a, b) => a.start_byte - b.start_byte || a.end_byte - b.end_byte);
  for (const fragment of sorted) {
    validateInterval(fragment);
    const prior = intervals.at(-1);
    if (prior === undefined || fragment.start_byte > prior.end_byte) {
      intervals.push({ ...fragment });
    } else {
      const bytes = Buffer.from(prior.text);
      const incoming = Buffer.from(fragment.text);
      const start = fragment.start_byte - prior.start_byte;
      const overlap = Math.min(prior.end_byte, fragment.end_byte) - fragment.start_byte;
      if (!bytes.subarray(start, start + overlap).equals(incoming.subarray(0, overlap))) {
        conflict("overlapping source reads contain different UTF-8 bytes");
      }
      if (fragment.end_byte > prior.end_byte) {
        prior.text = Buffer.concat([bytes, incoming.subarray(overlap)]).toString("utf8");
        prior.end_byte = fragment.end_byte;
      }
    }
  }
  const edges = observations.flatMap(row => row.edge === undefined ? [] : [row.edge]);
  const end = Math.max(0, ...edges);
  const complete = observations.filter(row => row.moreAfter === false && row.edge !== undefined);
  if (complete.some(row => row.edge !== end) || complete.length > 0 &&
      observations.some(row => row.moreAfter === true && row.edge === end)) {
    conflict("source reads disagree on retained byte extent");
  }
  const moreAfter = complete.length > 0 ? false
    : observations.some(row => row.moreAfter === true && row.edge === end) ? true : "unknown";
  return { key, intervals, observations, leadingGapEnd: intervals[0]?.start_byte ?? end, moreAfter };
}

function validateInterval({ start_byte, end_byte, text }: Interval): void {
  if (!Number.isSafeInteger(start_byte) || !Number.isSafeInteger(end_byte) || start_byte < 0 ||
      end_byte - start_byte !== Buffer.byteLength(text) || Buffer.from(text).toString("utf8") !== text) {
    conflict("source text does not match its UTF-8 byte interval");
  }
}

function coveredBytes(intervals: readonly Interval[]): number {
  return intervals.reduce((sum, row) => sum + row.end_byte - row.start_byte, 0);
}

export function renderAccumulatedPassageContext(accumulated: ReturnType<typeof accumulatePassageContext>): string {
  const qualifications = new Set(accumulated.page_qualifications.map(renderPageQualifications).filter(Boolean));
  const sources = accumulated.sources.map(renderSource);
  const directory = accumulated.directory.map(({ address, statement }) =>
    `[DIRECTORY STATEMENT | unopened | label=${quotePassageText(address.label ?? "")}]\n  > ${quotePassageText(canonicalJson(statement))}`);
  const governed = accumulated.governed.map(row =>
    `[GOVERNED OBJECT]\n  > ${quotePassageText(canonicalJson(row))}`);
  return [...qualifications, ...sources, ...directory, ...governed].join("\n\n");
}

function renderPageQualifications(details: Row): string {
  const lines: string[] = [];
  const note = (field: string, value: string) => lines.push(`  ! ${quotePassageText(`${field}: ${value}`)}`);
  const degradation = string(details.degradation_reason), order = string(details.order_status);
  if (degradation !== undefined) note("degradation_reason", degradation);
  if (order !== undefined && order !== "complete") note("order_status", order);
  const completeness = record(details.completeness);
  if (completeness !== undefined) {
    for (const key of ["logical_index", "observed_coverage", "interpretation_coverage", "transport", "payload",
      "representation", "claim_coverage", "explanation_coverage", "order_coverage", "pending_computation"]) {
      const status = completeness[key];
      if (typeof status === "string" && status !== "complete" && status !== "not_applicable") {
        note(`completeness.${key}`, status);
      }
    }
  }
  const constraints = rows(details.active_constraints);
  const count = typeof details.active_constraints_count === "number" ? details.active_constraints_count : constraints.length;
  if (count > 0 || constraints.length > 0) {
    lines.push(`[ACTIVE CONSTRAINTS | count=${count}]`);
    for (const constraint of constraints) {
      if (typeof constraint.content === "string") {
        note(`[${constraint.object_kind}:${constraint.object_id}]`, constraint.content);
      }
    }
  }
  if (details.active_constraints_completeness === "incomplete") note("active_constraints_completeness", "incomplete");
  return lines.join("\n");
}

function renderSource(source: Source, ordinal: number): string {
  const details = new Set(source.observations.map(row => canonicalJson(row.qualifications)));
  const ends = source.observations.flatMap(row => row.edge === undefined ? [] : [row.edge]);
  const recorded = source.observations.map(row => record(row.qualifications.source_time)?.at).find(at => typeof at === "string");
  const label = source.observations.find(row => row.address.label !== undefined)?.address.label;
  const lines = [`[SOURCE ${ordinal + 1}${recorded === undefined ? "" : ` | recorded=${quotePassageText(recorded)}`}${label === undefined ? "" : ` | label=${quotePassageText(label)}`}]`];
  for (const detail of details) lines.push(`  ! ${quotePassageText(detail)}`);
  let end = source.leadingGapEnd;
  if (end > 0) lines.push(`[GAP | bytes 0..${end} | unread prefix]`);
  for (const interval of source.intervals) {
    if (interval.start_byte > end) lines.push(`[GAP | bytes ${end}..${interval.start_byte} | unread]`);
    lines.push(`[BYTES ${interval.start_byte}..${interval.end_byte}]`);
    for (const line of interval.text.split("\n")) lines.push(`  > ${quotePassageText(line)}`);
    end = interval.end_byte;
  }
  const lastRead = Math.max(end, ...ends);
  if (lastRead > end) lines.push(`[GAP | bytes ${end}..${lastRead} | unread]`);
  if (source.moreAfter !== false) {
    lines.push(`[GAP | after byte ${lastRead} | ${source.moreAfter === true ? "unread suffix" : "extent unknown"}]`);
  }
  return lines.join("\n");
}

export function buildCleanSynthesisPrompt(input: {
  question: string; questionDate: string; accumulated: ReturnType<typeof accumulatePassageContext>;
}) {
  return {
    systemPrompt: ANSWER_SYSTEM_UNIVERSAL,
    userPrompt: `Current date: ${input.questionDate}\n\nMemory context:\n${renderAccumulatedPassageContext(input.accumulated)}\n\nQuestion: ${input.question}\nAnswer:`
  };
}

function record(value: unknown): Row | undefined {
  return value !== null && typeof value === "object" && !Array.isArray(value) ? value as Row : undefined;
}

function rows(value: unknown): Row[] {
  return Array.isArray(value) ? value.map(record).filter((item): item is Row => item !== undefined) : [];
}

function string(value: unknown): string | undefined {
  return typeof value === "string" && value.length > 0 ? value : undefined;
}

function conflict(message: string): never {
  throw new AlayaError("CONFLICT", `passage accumulator: ${message}`);
}
