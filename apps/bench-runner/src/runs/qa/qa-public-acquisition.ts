import { SourceOpenTargetSchema, ftsSurfaceTokens, type SourceOpenTarget } from "@do-soul/alaya-protocol";
import {
  asPublicRecord,
  collectDeliveredLabelsForRecall,
  collectDirectoryRows,
  collectOpenPointerRows,
  collectPublicRecallRows,
  publicRecallContentText
} from "./qa-public-recall.js";
import { coalesceIntervals } from "./qa-session-passage-pack.js";

const RECALL_LABEL_RE = /^R\d{2,4}$/u;
const SHORT_TURN_MAX_UTF8_BYTES = 900;
export const CONTINUATION_BYTE_BUDGET = 24_576;
const DEFAULT_MAX_OPEN_POINTER_CALLS = 10;
const MAX_INCOMPLETE_CONTINUATIONS = 6;
const MAX_DIRECTORY_OPENS = 5;
const MAX_SHORT_TURN_ADJACENT = 5;
const OMITTED_PAYLOAD_MARKER = "[source payload omitted]";

export interface PlannedOpenPointerCall {
  readonly kind: "continue_incomplete" | "open_directory" | "expand_short_turn";
  readonly args: Record<string, unknown>;
}

export interface PublicQaAcquisitionStats {
  readonly openPointerAttempts: number;
  readonly openPointerCalls: number;
  readonly openPointerFailures: number;
  readonly incompleteContinuations: number;
  readonly directoryOpens: number;
  readonly shortTurnExpansions: number;
}

export type OpenedSlotCoverage = Readonly<{
  completeFromZero: boolean;
  intervals: readonly { start: number; end: number }[];
}>;

export interface PublicQaPointerAcquisition {
  readonly pointerResponses: unknown[];
  readonly shortTurnResponseIndices: number[];
  readonly openedSlotKeys: Set<string>;
  readonly openedSlotRootIds: Map<string, string>;
  readonly openedSlotCoverage: Map<string, OpenedSlotCoverage>;
  readonly stats: { -readonly [Key in keyof PublicQaAcquisitionStats]: PublicQaAcquisitionStats[Key] };
}

export interface PublicQaAcquisitionResult {
  readonly finalRecall: unknown;
  readonly pointerResponses: readonly unknown[];
  readonly shortTurnResponseIndices?: readonly number[];
  readonly openedSlotKeys: ReadonlySet<string>;
  readonly openedSlotRootIds: ReadonlyMap<string, string>;
  readonly openedSlotCoverage: ReadonlyMap<string, OpenedSlotCoverage>;
  readonly stats: PublicQaAcquisitionStats;
}

export type SkipPublicQaCandidate = (
  candidate:
    | Readonly<{ kind: "continue_incomplete"; row: Record<string, unknown>; startOffset: number; adjacentTurns?: number }>
    | Readonly<{ kind: "expand_short_turn"; row: Record<string, unknown> }>
) => boolean;

export interface AcquirePublicQaPassagesInput {
  readonly question: string;
  readonly initialRecall: unknown;
  readonly preferredDirectoryLabels?: readonly string[];
  readonly preferZeroStartUnderBytes?: number;
  readonly runOpenPointer?: (args: Record<string, unknown>) => Promise<unknown>;
  readonly maxOpenPointerCalls?: number;
  readonly maxDirectoryOpens?: number;
  readonly shortTurnFirst?: boolean;
  readonly onlyWireSignaledContinuity?: boolean;
  readonly skipCandidate?: SkipPublicQaCandidate;
}

function surfaceTokens(text: string): ReadonlySet<string> {
  const out = new Set<string>();
  for (const tok of ftsSurfaceTokens(text.normalize("NFKC").toLowerCase())) {
    if (tok.text.length >= 2) out.add(tok.text);
  }
  return out;
}

function countOverlap(left: ReadonlySet<string>, right: ReadonlySet<string>): number {
  let hits = 0;
  for (const token of left) {
    if (right.has(token)) hits += 1;
  }
  return hits;
}

function validLabel(value: unknown): string | undefined {
  return typeof value === "string" && RECALL_LABEL_RE.test(value) ? value : undefined;
}

function hasPositiveWireContinuity(row: Record<string, unknown>): boolean {
  const c = asPublicRecord(row.continuity);
  return c?.has_prev_turn === true || c?.has_next_turn === true;
}

function continuationStartOffsets(row: Record<string, unknown>, preferZeroStartUnderBytes: number): readonly number[] {
  const openAt = typeof row.open_at === "number" && Number.isSafeInteger(row.open_at) && row.open_at >= 0
    ? row.open_at
    : undefined;
  const coverage = asPublicRecord(row.coverage);
  const nextOffset = typeof coverage?.next_offset === "number" && Number.isSafeInteger(coverage.next_offset) && coverage.next_offset >= 0
    ? coverage.next_offset
    : undefined;
  const targetSpan = asPublicRecord(asPublicRecord(row.target)?.span);
  const fallbackOffset = row.payload_available === false
    ? 0
    : nextOffset !== undefined && (coverage?.more_after === true || nextOffset === 0)
      ? nextOffset
      : targetSpan?.content_complete === false && typeof targetSpan.content_end === "number" && Number.isSafeInteger(targetSpan.content_end) && targetSpan.content_end >= 0
        ? targetSpan.content_end
        : undefined;
  const firstFrag = Array.isArray(row.fragments) ? asPublicRecord(row.fragments[0]) : undefined;
  const firstFragStart = typeof firstFrag?.start_byte === "number" && Number.isSafeInteger(firstFrag.start_byte) && firstFrag.start_byte > 0
    ? firstFrag.start_byte
    : undefined;
  const missingPrefix =
    row.payload_available === false ||
    nextOffset === 0 ||
    (firstFragStart !== undefined && firstFragStart > 0);
  if (missingPrefix) {
    return openAt !== undefined && openAt >= CONTINUATION_BYTE_BUDGET ? [0, openAt] : [0];
  }
  const rawOffset = openAt ?? fallbackOffset;
  if (rawOffset === undefined || !Number.isSafeInteger(rawOffset) || rawOffset < 0) return [];
  return [preferZeroStartUnderBytes > 0 && rawOffset < preferZeroStartUnderBytes ? 0 : rawOffset];
}

function collectIncompleteContinuations(
  rows: readonly Record<string, unknown>[], deliveryId: string, usedLabels: Set<string>,
  preferZeroStartUnderBytes = 0, requireWireContinuity = false, skipCandidate?: SkipPublicQaCandidate
): PlannedOpenPointerCall[] {
  const candidates: Array<{ readonly label: string; readonly startOffset: number; readonly hasOpenAt: boolean; readonly adjacentTurns?: number; readonly rank: number }> = [];
  for (const [index, row] of rows.entries()) {
    const label = validLabel(row.label) ?? `R${String(index + 1).padStart(2, "0")}`;
    if (usedLabels.has(label)) continue;
    const offsets = continuationStartOffsets(row, preferZeroStartUnderBytes);
    if (offsets.length === 0) continue;
    const hasOpenAt = typeof row.open_at === "number" && Number.isSafeInteger(row.open_at) && row.open_at >= 0;
    const adjacentTurns = !requireWireContinuity || hasPositiveWireContinuity(row) ? 2 : undefined;
    for (const startOffset of offsets) {
      if (skipCandidate?.({ kind: "continue_incomplete", row, startOffset, ...(adjacentTurns === undefined ? {} : { adjacentTurns }) }) === true) continue;
      candidates.push({ label, startOffset, hasOpenAt, ...(adjacentTurns === undefined ? {} : { adjacentTurns }), rank: index });
    }
  }
  candidates.sort((a, b) => Number(b.hasOpenAt) - Number(a.hasOpenAt) || a.rank - b.rank || a.startOffset - b.startOffset);
  const out: PlannedOpenPointerCall[] = [];
  for (const cand of candidates.slice(0, MAX_INCOMPLETE_CONTINUATIONS)) {
    usedLabels.add(cand.label);
    out.push({
      kind: "continue_incomplete",
      args: {
        delivery_id: deliveryId, label: cand.label, start_offset: cand.startOffset, byte_budget: CONTINUATION_BYTE_BUDGET,
        ...(cand.adjacentTurns === undefined ? {} : { adjacent_turns: cand.adjacentTurns })
      }
    });
  }
  return out;
}

function collectDirectoryOpens(
  directoryRows: readonly Record<string, unknown>[],
  deliveredRowLabels: ReadonlySet<string>,
  questionTokens: ReadonlySet<string>,
  preferredLabels: readonly string[],
  deliveryId: string,
  usedLabels: Set<string>,
  maxDirectoryOpens = MAX_DIRECTORY_OPENS
): PlannedOpenPointerCall[] {
  const dirCap = Math.max(0, maxDirectoryOpens);
  const dirLabels = new Set<string>();
  for (const entry of directoryRows) {
    const label = validLabel(entry.label);
    if (label !== undefined) dirLabels.add(label);
  }
  const out: PlannedOpenPointerCall[] = [];
  for (const raw of preferredLabels) {
    if (out.length >= dirCap) break;
    const label = validLabel(raw);
    if (label === undefined || usedLabels.has(label) || (!dirLabels.has(label) && !deliveredRowLabels.has(label))) continue;
    usedLabels.add(label);
    out.push({
      kind: "open_directory",
      args: { delivery_id: deliveryId, label, byte_budget: CONTINUATION_BYTE_BUDGET, adjacent_turns: 2 }
    });
  }
  if (questionTokens.size === 0 || out.length >= dirCap) return out;
  const scored = directoryRows
    .map((entry, idx) => {
      const label = validLabel(entry.label);
      const line = typeof entry.line === "string" ? entry.line : "";
      const score = label !== undefined && !deliveredRowLabels.has(label) && line.length > 0
        ? countOverlap(surfaceTokens(line), questionTokens)
        : 0;
      return { label, idx, score };
    })
    .filter((entry): entry is { readonly label: string; readonly idx: number; readonly score: number } =>
      entry.label !== undefined && entry.score > 0 && !usedLabels.has(entry.label))
    .sort((a, b) => b.score - a.score || a.idx - b.idx);

  for (const candidate of scored.slice(0, dirCap - out.length)) {
    usedLabels.add(candidate.label);
    out.push({
      kind: "open_directory",
      args: { delivery_id: deliveryId, label: candidate.label, byte_budget: CONTINUATION_BYTE_BUDGET, adjacent_turns: 2 }
    });
  }
  return out;
}

const DEICTIC_SHORT_TURN_RE = /\b(?:this|that)\s+(?:one|series|book|game|show|place|recipe|class|event|thing)\b|\bthese\s+(?:little\s+)?(?:guys|ones)\b|\blike\s+this\b/iu;

export function collectShortTurnExpansions(
  rows: readonly Record<string, unknown>[], deliveryId: string, usedLabels: Set<string>,
  requireWireContinuity = false, skipCandidate?: SkipPublicQaCandidate
): PlannedOpenPointerCall[] {
  const deictic: PlannedOpenPointerCall[] = [], ordinary: PlannedOpenPointerCall[] = [];
  for (const [index, row] of rows.entries()) {
    const label = validLabel(row.label) ?? `R${String(index + 1).padStart(2, "0")}`;
    if (usedLabels.has(label) || (requireWireContinuity && !hasPositiveWireContinuity(row))) continue;
    const text = publicRecallContentText(row), n = Buffer.byteLength(text, "utf8");
    if (n <= 0 || n >= SHORT_TURN_MAX_UTF8_BYTES || skipCandidate?.({ kind: "expand_short_turn", row }) === true) continue;
    (DEICTIC_SHORT_TURN_RE.test(text) ? deictic : ordinary).push({
      kind: "expand_short_turn",
      args: { delivery_id: deliveryId, label, byte_budget: CONTINUATION_BYTE_BUDGET, adjacent_turns: 2 }
    });
  }
  const out = [...deictic, ...ordinary].slice(0, MAX_SHORT_TURN_ADJACENT);
  for (const step of out) usedLabels.add(String(step.args.label));
  return out;
}

/** Parses a strict `SourceOpenTarget` omitting `workspace_id` for `soul.open_pointer` / proposal calls. */
export function parseCleanSourceTarget(rawTarget: unknown): SourceOpenTarget | undefined {
  const rec = asPublicRecord(rawTarget);
  if (rec === undefined) return undefined;
  const parsed = SourceOpenTargetSchema.safeParse({
    root_kind: rec.root_kind,
    root_id: rec.root_id,
    source_version: rec.source_version,
    content_digest: rec.content_digest,
    ...(rec.evidence_object_id == null ? {} : { evidence_object_id: rec.evidence_object_id })
  });
  return parsed.success ? parsed.data : undefined;
}

/** Identifies root IDs whose byte-0 prefix is already covered by prior pointer opens. */
export function collectZeroPrefixCoveredRootIds(
  pointerResponses: readonly unknown[],
  openedSlotRootIds: ReadonlyMap<string, string>,
  openedSlotCoverage: ReadonlyMap<string, OpenedSlotCoverage>
): Set<string> {
  const covered = new Set<string>();
  for (const [slotKey, cov] of openedSlotCoverage) {
    if (!cov.completeFromZero && !cov.intervals.some((iv) => iv.start === 0 && iv.end > 0)) continue;
    const rootId = openedSlotRootIds.get(slotKey);
    if (typeof rootId === "string" && rootId.length > 0) covered.add(rootId);
  }
  for (const resp of pointerResponses) {
    const primaryRow = collectOpenPointerRows(resp)[0];
    const rootId = asPublicRecord(asPublicRecord(resp)?.target)?.root_id ?? asPublicRecord(primaryRow?.target)?.root_id;
    if (typeof rootId !== "string" || rootId.length === 0 || primaryRow?.payload_available === false) continue;
    const firstFrag = Array.isArray(primaryRow?.fragments) ? asPublicRecord(primaryRow.fragments[0]) : undefined;
    if (typeof firstFrag?.start_byte === "number" && firstFrag.start_byte > 0) continue;
    const span = asPublicRecord(asPublicRecord(primaryRow?.target)?.span) ?? asPublicRecord(asPublicRecord(asPublicRecord(resp)?.content)?.span);
    const zeroCovered = span === undefined ||
      (span.content_start === 0 && (span.content_complete === true || (typeof span.content_end === "number" && span.content_end > 0)));
    if (zeroCovered) covered.add(rootId);
  }
  return covered;
}

function orderFrontierResponseIndices(
  total: number,
  priorityIndices?: readonly number[]
): number[] {
  const seen = new Set<number>();
  const ordered: number[] = [];
  for (const idx of priorityIndices ?? []) {
    if (Number.isInteger(idx) && idx >= 0 && idx < total && !seen.has(idx)) {
      seen.add(idx);
      ordered.push(idx);
    }
  }
  for (let i = 0; i < total; i += 1) {
    if (!seen.has(i)) ordered.push(i);
  }
  return ordered;
}

/** Plans bounded 2-hop radius-2 frontier continuations over short opened pointer turns (`step === 2`). */
export function planAdjacentFrontierContinuations(
  pointerResponses: readonly unknown[],
  openedRootIds: Set<string>,
  maxCalls = 4,
  priorityIndices?: readonly number[]
): readonly Record<string, unknown>[] {
  if (maxCalls <= 0) return [];
  const eligibleAdjacent: (readonly unknown[])[] = [];
  for (const idx of orderFrontierResponseIndices(pointerResponses.length, priorityIndices)) {
    const rec = asPublicRecord(pointerResponses[idx]);
    const contentRec = asPublicRecord(rec?.content);
    const primaryText = typeof contentRec?.content === "string"
      ? contentRec.content
      : typeof contentRec?.excerpt === "string"
        ? contentRec.excerpt
        : typeof contentRec?.gist === "string"
          ? contentRec.gist
          : "";
    if (
      primaryText.length === 0 ||
      primaryText === OMITTED_PAYLOAD_MARKER ||
      Buffer.byteLength(primaryText, "utf8") >= SHORT_TURN_MAX_UTF8_BYTES
    ) {
      continue;
    }
    eligibleAdjacent.push(Array.isArray(rec?.adjacent_context) ? rec.adjacent_context : []);
  }
  const nextCands: Record<string, unknown>[] = [];
  const prevCands: Record<string, unknown>[] = [];
  for (const adjacent of eligibleAdjacent) {
    for (const rawAdj of adjacent) {
      const adj = asPublicRecord(rawAdj);
      if (adj === undefined || adj.step !== 2) continue;
      if (adj.relation === "next_round_in_session") nextCands.push(adj);
      else prevCands.push(adj);
    }
  }
  const out: Record<string, unknown>[] = [];
  const tryPushAdj = (adj: Record<string, unknown>): void => {
    const cleanTarget = parseCleanSourceTarget(adj.target);
    if (cleanTarget === undefined || openedRootIds.has(cleanTarget.root_id)) return;
    const adjText = typeof adj.content === "string" ? adj.content : "";
    if (adjText === OMITTED_PAYLOAD_MARKER || Buffer.byteLength(adjText, "utf8") >= SHORT_TURN_MAX_UTF8_BYTES) return;
    openedRootIds.add(cleanTarget.root_id);
    out.push({ source_target: cleanTarget, byte_budget: CONTINUATION_BYTE_BUDGET, adjacent_turns: 2 });
  };
  const nextFirstCap = maxCalls <= 2 ? maxCalls : maxCalls <= 5 ? maxCalls - 1 : maxCalls - 2;
  for (const adj of nextCands) {
    if (out.length >= nextFirstCap) break;
    tryPushAdj(adj);
  }
  for (const adj of prevCands) {
    if (out.length >= maxCalls) break;
    tryPushAdj(adj);
  }
  for (const adj of nextCands) {
    if (out.length >= maxCalls) break;
    tryPushAdj(adj);
  }
  return out;
}

/** Deterministically plans bounded public `soul.open_pointer` follow-ups without LLM calls. */
export function planDeterministicOpenPointers(
  initialRecall: unknown,
  question: string,
  maxCalls = DEFAULT_MAX_OPEN_POINTER_CALLS,
  preferredDirectoryLabels: readonly string[] = [],
  preferZeroStartUnderBytes = 0,
  options?: Readonly<{ maxDirectoryOpens?: number; shortTurnFirst?: boolean; onlyWireSignaledContinuity?: boolean; skipCandidate?: SkipPublicQaCandidate }>
): readonly PlannedOpenPointerCall[] {
  const record = asPublicRecord(initialRecall);
  const deliveryId = typeof record?.delivery_id === "string" && record.delivery_id.length > 0
    ? record.delivery_id
    : undefined;
  if (deliveryId === undefined || maxCalls <= 0) return [];
  const usedLabels = new Set<string>();
  const rows = collectPublicRecallRows(initialRecall);
  const deliveredRowLabels = collectDeliveredLabelsForRecall(initialRecall);
  const requireContinuity = options?.onlyWireSignaledContinuity === true;
  const continuations = collectIncompleteContinuations(rows, deliveryId, usedLabels, preferZeroStartUnderBytes, requireContinuity, options?.skipCandidate);
  const directoryOpens = collectDirectoryOpens(
    collectDirectoryRows(initialRecall),
    deliveredRowLabels,
    surfaceTokens(question),
    preferredDirectoryLabels,
    deliveryId,
    usedLabels,
    requireContinuity ? 0 : (options?.maxDirectoryOpens ?? MAX_DIRECTORY_OPENS)
  );
  const shortTurns = collectShortTurnExpansions(rows, deliveryId, usedLabels, requireContinuity, options?.skipCandidate);
  return (options?.shortTurnFirst === true
    ? [...continuations, ...shortTurns.slice(0, 1), ...directoryOpens, ...shortTurns.slice(1)]
    : [...continuations, ...directoryOpens, ...shortTurns]
  ).slice(0, maxCalls);
}

/** A planner's labels are explicit requests on its seed delivery. */
export function planPreferredDirectoryOpens(recall: unknown, labels: readonly string[]): readonly PlannedOpenPointerCall[] {
  const deliveryId = asPublicRecord(recall)?.delivery_id;
  if (labels.length === 0 || typeof deliveryId !== "string" || deliveryId.length === 0) return [];
  return collectDirectoryOpens(collectDirectoryRows(recall), collectDeliveredLabelsForRecall(recall), new Set(), labels, deliveryId, new Set());
}

export function createPublicQaPointerAcquisition(): PublicQaPointerAcquisition {
  return {
    pointerResponses: [], shortTurnResponseIndices: [], openedSlotKeys: new Set(),
    openedSlotRootIds: new Map(), openedSlotCoverage: new Map(),
    stats: { openPointerAttempts: 0, openPointerCalls: 0, openPointerFailures: 0, incompleteContinuations: 0, directoryOpens: 0, shortTurnExpansions: 0 }
  };
}

/** Meters the physical call even when transport rejects it. Callers own placement and recovery. */
export async function openTrackedPublicQaPointer(
  state: PublicQaPointerAcquisition, { kind, args }: PlannedOpenPointerCall, runOpenPointer: NonNullable<AcquirePublicQaPassagesInput["runOpenPointer"]>
): Promise<unknown> {
  state.stats.openPointerAttempts += 1;
  try {
    const response = await runOpenPointer(args);
    recordOpenedPointerSlot(args, response, state.openedSlotKeys, state.openedSlotRootIds, state.openedSlotCoverage);
    state.stats.openPointerCalls += 1;
    if (kind === "continue_incomplete") state.stats.incompleteContinuations += 1;
    else if (kind === "open_directory") state.stats.directoryOpens += 1;
    else state.stats.shortTurnExpansions += 1;
    return response;
  } catch (error) {
    state.stats.openPointerFailures += 1;
    throw error;
  }
}

/** Executes bounded deterministic `soul.open_pointer` follow-ups over a public `soul.recall` page. */
export async function acquirePublicQaPassages(
  input: AcquirePublicQaPassagesInput
): Promise<PublicQaAcquisitionResult> {
  const planned = input.runOpenPointer === undefined
    ? []
    : planDeterministicOpenPointers(
        input.initialRecall,
        input.question,
        input.maxOpenPointerCalls,
        input.preferredDirectoryLabels,
        input.preferZeroStartUnderBytes ?? 0,
        {
          ...(input.maxDirectoryOpens === undefined ? {} : { maxDirectoryOpens: input.maxDirectoryOpens }),
          ...(input.shortTurnFirst === undefined ? {} : { shortTurnFirst: input.shortTurnFirst }),
          ...(input.onlyWireSignaledContinuity === undefined ? {} : { onlyWireSignaledContinuity: input.onlyWireSignaledContinuity }),
          ...(input.skipCandidate === undefined ? {} : { skipCandidate: input.skipCandidate })
        }
      );
  const acquisition = createPublicQaPointerAcquisition();
  for (const step of planned) {
    try {
      const response = await openTrackedPublicQaPointer(acquisition, step, input.runOpenPointer!);
      if (step.kind === "expand_short_turn") acquisition.shortTurnResponseIndices.push(acquisition.pointerResponses.length);
      acquisition.pointerResponses.push(response);
    } catch {
      // This legacy best-effort batch can still offer the successful sibling reads.
    }
  }
  return { finalRecall: input.initialRecall, ...acquisition };
}

export function openedPointerRootId(response: unknown): string | undefined {
  const rootId = asPublicRecord(asPublicRecord(response)?.target)?.root_id ?? asPublicRecord(collectOpenPointerRows(response)[0]?.target)?.root_id;
  return typeof rootId === "string" && rootId.length > 0 ? rootId : undefined;
}

function recordOpenedPointerSlot(
  args: Record<string, unknown>,
  response: unknown,
  openedSlotKeys: Set<string>,
  openedSlotRootIds: Map<string, string>,
  openedSlotCoverage: Map<string, OpenedSlotCoverage>
): void {
  const deliveryId = typeof args.delivery_id === "string" && args.delivery_id.length > 0 ? args.delivery_id : undefined;
  const label = typeof args.label === "string" ? args.label : undefined;
  if (deliveryId === undefined || label === undefined || label.length === 0) return;
  const slotKey = `${deliveryId}:${label}`;
  const primaryRow = collectOpenPointerRows(response)[0];
  const rootId = openedPointerRootId(response);
  if (rootId === undefined) return;
  openedSlotRootIds.set(slotKey, rootId);
  if (primaryRow?.payload_available !== true) return;
  const span = asPublicRecord(asPublicRecord(primaryRow.target)?.span) ?? asPublicRecord(asPublicRecord(asPublicRecord(response)?.content)?.span);
  const start = typeof span?.content_start === "number" && Number.isSafeInteger(span.content_start) && span.content_start >= 0 ? span.content_start : undefined;
  const end = typeof span?.content_end === "number" && Number.isSafeInteger(span.content_end) && start !== undefined && span.content_end >= start ? span.content_end : undefined;
  const existing = openedSlotCoverage.get(slotKey);
  const completeFromZero = (existing?.completeFromZero ?? false) || (span?.content_complete === true && start === 0);
  const nextInterval = start !== undefined && end !== undefined && end > start ? [{ start, end }] : [];
  openedSlotCoverage.set(slotKey, {
    completeFromZero,
    intervals: coalesceIntervals([...(existing?.intervals ?? []), ...nextInterval])
  });
  if (completeFromZero) openedSlotKeys.add(slotKey);
}
