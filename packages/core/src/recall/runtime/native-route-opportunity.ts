import { CoreError } from "../../shared/errors.js";
import { EVIDENCE_CONDITION_LIMITS, SourceSemanticResourceExhausted, SourceSemanticResourceLedger,
  type SourceSemanticResourceBudget } from "@do-soul/alaya-protocol";
import { selectEvidenceWitnesses, type StatementAssociation } from "../../source-index/statement-association.js";
import { exchangeStatementParetoSecondary } from "../../source-index/statement-pareto-exchange.js";

// One demand, four views/operators. This is not a caller-configurable strategy registry.
const OPPORTUNITY_CYCLE = ["original-lexical", "original-vector", "hint-lexical", "hint-vector"] as const;
type LaneId = typeof OPPORTUNITY_CYCLE[number];

/** Omission means unprovided, not an empty hit or an inferred window. */
type NativeRoutePosition = Readonly<
  { status: "unavailable"; reason: string } |
  { status: "captured"; reference: string; start: number; end: number }
>;
export type NativeRouteOccurrence = Readonly<{
  reference: string; root_key: string; native_rank: number;
  window?: NativeRoutePosition; hit?: NativeRoutePosition;
}>;
type NativeLaneCapture = (
  { state: "absent" | "disabled" | "measured-empty" } |
  { state: "unavailable"; reason: string } |
  { state: "exact-captured"; occurrences: readonly NativeRouteOccurrence[] }
);
export type NativeRouteLane = Readonly<{ lane: LaneId; scope: string } & NativeLaneCapture>;
export type NativeMemoryLane = Readonly<{ lane: "memory-lexical"; scope: string } & NativeLaneCapture>;
type NativeTimeCapture = Readonly<{ lane: "question-time-lexical"; scope: string } & NativeLaneCapture>;
type AnyNativeLane = NativeRouteLane | NativeMemoryLane | NativeTimeCapture;
export type NativeRoutePending = Readonly<{
  ordinal: number; lane: LaneId; scope: string; occurrence: NativeRouteOccurrence;
}>;
/** The caller owns admission, effects and metering. Phase names are caller facts, not receipts. */
export type NativeRouteAdmission = Readonly<
  { status: "admitted"; started_phase: string } |
  { status: "denied" | "unknown"; started_phase: string; reason: string } |
  { status: "resource_refused"; started_phase: string | null; reason: string }
>;
type NominationDecision = "admitted_new_root" | "admitted_duplicate" | "nomination_limit" |
  "denied" | "admission_unknown" | "resource_refused";
type NominationStop = "attempt_limit" | "captured_pages_exhausted" | "resource_refused_before_start" |
  "resource_refused_after_start" | "admission_unknown";
type NominationTrace = Readonly<{
  pending: NativeRoutePending; outcome: NativeRouteAdmission; decision: NominationDecision;
}>;

function requireFact(condition: boolean, message: string): asserts condition {
  if (!condition) throw new CoreError("VALIDATION", message);
}
function nonempty(value: unknown): value is string { return typeof value === "string" && value.length > 0; }
function integer(value: number, minimum = 0): boolean { return Number.isSafeInteger(value) && value >= minimum; }

function validatePosition(position: NativeRoutePosition | undefined): void {
  if (position === undefined) return;
  requireFact(position !== null && typeof position === "object", "invalid native position");
  if (position.status === "unavailable") requireFact(nonempty(position.reason), "missing native position reason");
  else {
    requireFact(position.status === "captured" && nonempty(position.reference) && integer(position.start) &&
      integer(position.end) && position.end > position.start, "invalid captured native position");
  }
  Object.freeze(position);
}

/** Validate only the owned clone; never freeze or retain caller-owned objects. */
function validateLanes(lanes: readonly AnyNativeLane[], cycle: readonly string[] = OPPORTUNITY_CYCLE): void {
  requireFact(Array.isArray(lanes) && lanes.length === cycle.length, "complete ordered native lanes required");
  const references = new Set<string>();
  for (let index = 0; index < lanes.length; index++) {
    const lane = lanes[index]!;
    requireFact(lane !== null && typeof lane === "object" && lane.lane === cycle[index] &&
      nonempty(lane.scope), "invalid native lane order or scope");
    requireFact(["absent", "disabled", "unavailable", "measured-empty", "exact-captured"].includes(lane.state),
      "invalid native lane state");
    if (lane.state !== "exact-captured") {
      requireFact(!("occurrences" in lane), "uncaptured lane cannot contain occurrences");
      if (lane.state === "unavailable") requireFact(nonempty(lane.reason), "missing native lane reason");
      continue;
    }
    requireFact(Array.isArray(lane.occurrences) && lane.occurrences.length > 0, "exact capture must be nonempty");
    let priorRank = 0;
    for (const occurrence of lane.occurrences) {
      requireFact(occurrence !== null && typeof occurrence === "object" && nonempty(occurrence.reference) &&
        nonempty(occurrence.root_key) && integer(occurrence.native_rank, 1) && occurrence.native_rank > priorRank,
      "native occurrences require increasing factual ranks and opaque identities");
      requireFact(!references.has(occurrence.reference), "ambiguous native occurrence reference");
      references.add(occurrence.reference); priorRank = occurrence.native_rank;
      validatePosition(occurrence.window); validatePosition(occurrence.hit); Object.freeze(occurrence);
    }
  }
}

/** Only captured pages are walked. End-of-capture says nothing about the full corpus. */
function capturedWalk<L extends AnyNativeLane>(lanes: readonly L[]) {
  const cursors = lanes.map(() => 0);
  let turn = 0;
  return {
    peek: (): Omit<NativeRoutePending, "ordinal" | "lane"> & { lane: L["lane"] } | null => {
      for (let skipped = 0; skipped < lanes.length; skipped++) {
        const index = (turn + skipped) % lanes.length, lane = lanes[index]!;
        if (lane.state !== "exact-captured") continue;
        const occurrence = lane.occurrences[cursors[index]!];
        if (occurrence !== undefined) return { lane: lane.lane, scope: lane.scope, occurrence };
      }
      return null;
    },
    advance: (lane: L["lane"]): void => {
      const index = lanes.findIndex(row => row.lane === lane);
      cursors[index] = cursors[index]! + 1; turn = (index + 1) % lanes.length;
    },
    trace: () => lanes.map((lane, index) => {
      const consumed = cursors[index]!, occurrences = lane.state === "exact-captured" ? lane.occurrences : [];
      return { ...lane, consumed_occurrences: consumed, remaining_captured_occurrences: occurrences.length - consumed,
        last_native_rank: consumed === 0 ? null : occurrences[consumed - 1]!.native_rank };
    })
  };
}

function validateAdmission(outcome: NativeRouteAdmission): void {
  requireFact(outcome !== null && typeof outcome === "object" &&
    ["admitted", "denied", "unknown", "resource_refused"].includes(outcome.status), "invalid admission outcome");
  requireFact(nonempty(outcome.started_phase) || outcome.status === "resource_refused" && outcome.started_phase === null,
    "admission requires the caller's started phase");
  if (outcome.status !== "admitted") requireFact(nonempty(outcome.reason), "missing admission outcome reason");
}

/** Request-local nomination. Acquisition's envelope owner must already admit these ceilings.
 * Resource refusal terminates even before start; only started opportunities advance the cursor.
 * Counters below are scheduling facts, never native debits; unknown native cost stays outside this kernel.
 */
export function createNativeRouteNomination(input: Readonly<{
  lanes: readonly NativeRouteLane[]; max_attempts: number; max_roots: number;
}>) {
  const captured = structuredClone(input);
  validateLanes(captured.lanes);
  requireFact(integer(captured.max_attempts, 1) && integer(captured.max_roots, 1) &&
    captured.max_roots <= captured.max_attempts, "invalid nomination ceilings");
  const walk = capturedWalk(captured.lanes), roots = new Map<string, NativeRoutePending[]>();
  const trace: NominationTrace[] = [];
  const counts = { attempts_consumed: 0, admitted_roots: 0, duplicate_occurrences: 0, denied: 0,
    nomination_limit: 0, unknown: 0, resource_refused_before_start: 0, resource_refused_after_start: 0 };
  let pending: NativeRoutePending | null = null, ordinal = 0, stop: NominationStop | null = null;

  const settle = (offered: NativeRoutePending, outcome: NativeRouteAdmission): NominationDecision => {
    if (outcome.status === "resource_refused") {
      const reason = outcome.started_phase === null ? "resource_refused_before_start" : "resource_refused_after_start";
      counts[reason]++; stop = reason; return "resource_refused";
    }
    if (outcome.status === "unknown") { counts.unknown++; stop = "admission_unknown"; return "admission_unknown"; }
    if (outcome.status === "denied") { counts.denied++; return "denied"; }
    const key = offered.occurrence.root_key, existing = roots.get(key);
    if (existing !== undefined) { existing.push(offered); counts.duplicate_occurrences++; return "admitted_duplicate"; }
    // Continue walking after this ceiling: later duplicates can still retain useful factual hits.
    if (roots.size === captured.max_roots) { counts.nomination_limit++; return "nomination_limit"; }
    roots.set(key, [offered]); counts.admitted_roots++; return "admitted_new_root";
  };

  return {
    next: (): NativeRoutePending | null => {
      if (pending !== null) return pending;
      if (stop !== null) return null;
      // Never even pull a captured occurrence after the attempt ceiling.
      if (counts.attempts_consumed === captured.max_attempts) { stop = "attempt_limit"; return null; }
      const next = walk.peek();
      if (next === null) { stop = "captured_pages_exhausted"; return null; }
      pending = Object.freeze({ ordinal: ++ordinal, ...next }); return pending;
    },
    commit: (pendingOrdinal: number, supplied: NativeRouteAdmission): NominationDecision => {
      const outcome = structuredClone(supplied);
      requireFact(pending !== null && pending.ordinal === pendingOrdinal, "stale or already settled nomination");
      validateAdmission(outcome);
      const offered = pending;
      if (outcome.started_phase !== null) { counts.attempts_consumed++; walk.advance(offered.lane); }
      const decision = settle(offered, outcome);
      trace.push({ pending: offered, outcome, decision }); pending = null;
      return decision;
    },
    snapshot: () => structuredClone({ stop, pending, counts, lanes: walk.trace(), trace,
      roots: [...roots].map(([root_key, occurrences]) => ({ root_key, occurrences })) })
  };
}

export type NativeRoutePoolMember = Readonly<{
  record_id: string;
  /** Captured catalog position; null is genuinely unavailable, not array index. */
  catalog_position: number | null;
}>;
/** Internal closure record: a verified occurrence-to-root association, never a
 * public receipt shape.
 */
type NativeRouteAssociation = Readonly<{
  occurrence_reference: string; root_key: string; record_id: string;
}>;
type AccessTrace<L extends AnyNativeLane> = Readonly<{
  lane: L["lane"]; scope: string; occurrence: NativeRouteOccurrence; record_id: string; decision: "placed" | "duplicate";
}>;

function validateAccessMembership(input: Readonly<{
  pool: readonly NativeRoutePoolMember[]; acquired_root_keys: readonly string[];
  associations: readonly NativeRouteAssociation[];
}>, lanes: readonly AnyNativeLane[]) {
  const members = new Set<string>(), positions = new Set<number>();
  for (const member of input.pool) {
    requireFact(nonempty(member.record_id) && !members.has(member.record_id), "invalid closed pool membership");
    members.add(member.record_id);
    if (member.catalog_position === null) continue;
    requireFact(integer(member.catalog_position) && !positions.has(member.catalog_position), "ambiguous catalog position");
    positions.add(member.catalog_position);
  }
  const acquired = new Set(input.acquired_root_keys);
  requireFact(acquired.size === input.acquired_root_keys.length && input.acquired_root_keys.every(nonempty),
    "invalid acquired nomination membership");
  const occurrences = new Map(lanes.flatMap(lane => lane.state === "exact-captured" ?
    lane.occurrences.map(occurrence => [occurrence.reference, occurrence] as const) : []));
  const associations = new Map<string, NativeRouteAssociation>(), rootRecords = new Map<string, string>();
  for (const association of input.associations) {
    const occurrence = occurrences.get(association.occurrence_reference), prior = rootRecords.get(association.root_key);
    requireFact(occurrence !== undefined && occurrence.root_key === association.root_key && acquired.has(association.root_key) &&
      members.has(association.record_id), "association is outside captured or acquired membership");
    requireFact(!associations.has(association.occurrence_reference) && (prior === undefined || prior === association.record_id),
      "ambiguous supplied native association");
    associations.set(association.occurrence_reference, association); rootRecords.set(association.root_key, association.record_id);
  }
  requireFact(associations.size === occurrences.size, "every eligible occurrence requires a verified association");
  return associations;
}

/** Access-only permutation over the baseline's exact closed pool, not a receipt or a completeness certificate.
 * The bridge supplies only eligible occurrences and verified associations. No source-id join or identity derivation occurs.
 * Global unvisited sources do not invalidate a total order over this independently closed pool.
 */
type AccessInput<L extends AnyNativeLane> = Readonly<{
  lanes: readonly L[]; pool: readonly NativeRoutePoolMember[];
  acquired_root_keys: readonly string[]; associations: readonly NativeRouteAssociation[]; unvisited_sources: boolean;
}>;
export function orderNativeRouteAccess(input: AccessInput<NativeRouteLane>) {
  return orderCapturedAccess(input, OPPORTUNITY_CYCLE);
}

/** Ordinary field navigation adds one observed memory-FTS lane to the same
 * captured-opportunity walk. This is navigation, not a cross-kind relevance score.
 * An unavailable lane is skipped, never filled from an unrelated catalog.
 */
export function orderNativeFieldAccess(input: AccessInput<NativeRouteLane> & {
  memory: NativeMemoryLane;
  question_time?: Readonly<{ capture: NativeTimeCapture; root_order: readonly string[];
    agreed_head_prefix?: readonly string[] }>;
  association?: StatementAssociation;
}, meter?: SourceSemanticResourceLedger, mandatoryReserve: SourceSemanticResourceBudget = { work_units: 0, memory_bytes: 0 }) {
  const ordered = orderTimedFieldAccess(input);
  const association = input.association;
  const agreedPrefix = input.question_time?.agreed_head_prefix;
  if (association === undefined && !agreedPrefix?.length) return ordered;
  // Coverage and prefix exchange permute source slots only; memory keeps its observed positions.
  const memoryIds = new Set(ordered.trace.filter(row => row.lane === "memory-lexical").map(row => row.record_id));
  const current = "preferred_record_ids" in ordered ? ordered.preferred_record_ids
    : ordered.status === "ordered" ? ordered.record_ids : ordered.trace.filter(row => row.decision === "placed").map(row => row.record_id);
  const originalSources = current.filter(id => !memoryIds.has(id));
  const byRoot = new Map(ordered.trace.filter(row => row.lane !== "memory-lexical")
    .map(row => [row.occurrence.root_key, row.record_id]));
  const originalSet = new Set(originalSources);
  const agreedIds = (agreedPrefix ?? []).flatMap(key => {
    const id = byRoot.get(key);
    return id !== undefined && originalSet.has(id) ? [id] : [];
  });
  let decided: ReturnType<typeof selectEvidenceWitnesses> | undefined;
  let exchanged = { sources: [...originalSources], variants: [] as ReturnType<typeof selectEvidenceWitnesses>["variants"] };
  if (association !== undefined) {
    requireFact(meter !== undefined, "evidence coverage requires a navigation resource ledger");
    const optional = new SourceSemanticResourceLedger({
      work_units: Math.max(0, meter!.work - mandatoryReserve.work_units),
      memory_bytes: Math.max(0, meter!.bytes - mandatoryReserve.memory_bytes) });
    if (association.decision.refused === null) {
      try {
        optional.charge(association.roots.length * (association.statements + 1), 0, "evidence statement coverage validation");
        validateAssociation(association);
        decided = selectEvidenceWitnesses(originalSources, association, optional);
        exchanged = exchangeAgreedHead(originalSources, decided.order, agreedIds, association, decided, optional);
        if (decided.order.some((id, i) => id !== originalSources[i]) || decided.variants.length > 0
          || exchanged.sources.some((id, i) => id !== originalSources[i])) association.decision.applied = true;
      } catch (error) {
        if (!(error instanceof SourceSemanticResourceExhausted)) throw error;
        // A later small page must not replace an already applied permutation with base order.
        if (association.decision.applied) throw new SourceSemanticResourceExhausted(error.phase,
          error.constraints === undefined ? undefined : {
            ...(error.constraints.work === undefined ? {} : { work: {
              required: error.constraints.work.required + mandatoryReserve.work_units,
              available: meter!.work - optional.spentWork } }),
            ...(error.constraints.memory === undefined ? {} : { memory: {
              required: error.constraints.memory.required + mandatoryReserve.memory_bytes,
              available: meter!.bytes - optional.spentBytes } })
          });
        association.decision.refused = error.phase;
        decided = undefined;
        exchanged = exchangeAgreedHead(originalSources, originalSources, agreedIds, association, undefined);
      } finally {
        // The child limits optional work; it does not forgive work already performed on refusal.
        meter!.charge(optional.spentWork, optional.spentBytes, "evidence statement coverage executed");
      }
    } else {
      exchanged = exchangeAgreedHead(originalSources, originalSources, agreedIds, association, undefined);
    }
  } else {
    exchanged = exchangeAgreedHead(originalSources, originalSources, agreedIds, undefined, undefined);
  }
  // Witness protection can change the prefix exchange without permuting coverage order.
  if (decided !== undefined && association !== undefined) {
    const unprotected = applyAgreedHeadPrefix(originalSources, agreedIds);
    if (exchanged.sources.some((id, i) => id !== unprotected[i])) association.decision.applied = true;
  }
  let cursor = 0;
  const recordIds = current.map(id => memoryIds.has(id) ? id : exchanged.sources[cursor++]!);
  if (association === undefined) {
    return { ...ordered, preferred_record_ids: recordIds,
      ...(ordered.status === "ordered" ? { record_ids: recordIds } : {}) };
  }
  const injected = decided?.injections.some(row => row.status === "injected") === true;
  const variants = exchanged.variants;
  const evidence_coverage = { status: association.decision.refused !== null ? "resource_refused" as const
    : injected || variants.length > 0 || exchanged.sources.some((id, i) => id !== originalSources[i])
      ? "permuted" as const : "unchanged" as const, statements: association.statements,
    top_source_positions: decided?.top_positions ?? null, injections: decided?.injections ?? [],
    variants: variants.map(row => ({ statement: row.statement, root_position: row.root_position })),
    reason: association.decision.refused };
  // Every root opens at its unit (witness messages, else its first message); a variant keeps its own.
  const openings = decided === undefined || association.openings === undefined ? []
    : association.roots.flatMap((root, i) => { const opening = association.openings![i];
      return opening == null ? [] : [{ root, ...(opening.statement === null ? {} : { statement: opening.statement }),
        support_span: { start_byte: opening.span[0], end_byte: opening.span[1] } }]; });
  if (decided !== undefined && association.decision.refused === null && openings.length > 0) {
    association.decision.applied = true;
  }
  return { ...ordered, evidence_coverage, evidence_variants: variants, evidence_openings: openings, preferred_record_ids: recordIds,
    ...(ordered.status === "ordered" ? { record_ids: recordIds } : {}) };
}

function applyAgreedHeadPrefix(
  sources: readonly string[], agreedIds: readonly string[], protectedHeadIds?: ReadonlySet<string>,
): string[] {
  if (agreedIds.length === 0) return [...sources];
  const nextSources = [...sources], headLen = Math.min(5, nextSources.length), agreedSet = new Set(agreedIds);
  for (const agreedId of agreedIds) {
    if (nextSources.slice(0, headLen).includes(agreedId)) continue;
    let z = -1;
    for (let slot = headLen - 1; slot >= 1; slot--) {
      const occupant = nextSources[slot]!;
      if (agreedSet.has(occupant) || protectedHeadIds?.has(occupant) === true) continue;
      z = slot; break;
    }
    if (z < 1) break;
    const tailPos = nextSources.indexOf(agreedId);
    if (tailPos < headLen) continue;
    const displaced = nextSources[z]!;
    nextSources[z] = agreedId;
    nextSources[tailPos] = displaced;
  }
  return nextSources;
}

function necessaryWitnessIds(association: StatementAssociation): Set<string> {
  const ids = new Set<string>();
  association.roots.forEach((id, row) => {
    if (association.coverage[row]!.some(value => value !== null)) ids.add(id);
  });
  return ids;
}

function exchangeAgreedHead(
  originalSources: readonly string[], sources: readonly string[], agreedIds: readonly string[],
  association: StatementAssociation | undefined,
  decided: ReturnType<typeof selectEvidenceWitnesses> | undefined,
  meter?: SourceSemanticResourceLedger,
): { sources: string[]; variants: ReturnType<typeof selectEvidenceWitnesses>["variants"] } {
  const variants = decided?.variants ?? [];
  const shouldPareto = association?.relations !== undefined && association.decision.refused === null
    && association.decision.pareto !== "refused" && decided !== undefined && meter !== undefined
    && originalSources.length > 0 && association.statements > 0;
  if (agreedIds.length === 0 && !shouldPareto) return { sources: [...sources], variants: [...variants] };
  const protectedHeadIds = association !== undefined && association.decision.refused === null && decided !== undefined
    ? necessaryWitnessIds(association) : undefined;
  const base = decided?.base_order ?? [...originalSources];
  const exchanged = applyAgreedHeadPrefix(base, agreedIds, protectedHeadIds);
  const headLen = Math.min(5, exchanged.length);
  const head = exchanged.slice(0, headLen), tail = exchanged.slice(headLen);
  if (shouldPareto && association !== undefined && meter !== undefined) {
    try {
      const result = exchangeStatementParetoSecondary({
        association, pool: originalSources, head, tail, agreed: agreedIds, meter });
      if (result.executed) association.decision.pareto = "applied";
      if (result.swapped) association.decision.applied = true;
    } catch (error) {
      if (!(error instanceof SourceSemanticResourceExhausted) || association.decision.pareto === "applied") throw error;
      association.decision.pareto = "refused";
    }
  }
  const finalHead = head, finalHeadSet = new Set(finalHead);
  const survivingVariants = variants.filter(row => !finalHeadSet.has(row.root));
  const survivingMoved = survivingVariants.map(row => row.root);
  const survivingMovedSet = new Set(survivingMoved);
  return {
    sources: [...finalHead, ...survivingMoved,
      ...tail.filter(root => !finalHeadSet.has(root) && !survivingMovedSet.has(root))],
    variants: survivingVariants
  };
}

function validateAssociation({ roots, statements, coverage, derived_coverage, possible, spans, openings, decision, relations }: StatementAssociation): void {
  requireFact(Array.isArray(roots) && Array.isArray(coverage) && new Set(roots).size === roots.length
    && roots.every(nonempty) && coverage.length === roots.length, "evidence coverage roots must be distinct identities");
  requireFact(integer(statements, 1) && statements <= EVIDENCE_CONDITION_LIMITS.max_conditions && decision !== null && typeof decision === "object",
    "evidence coverage requires one to four statements");
  for (let i = 0; i < coverage.length; i++) {
    const row = coverage[i];
    requireFact(Object.hasOwn(coverage, i) && Array.isArray(row) && row.length === statements
      && row.every((value, j) => Object.hasOwn(row, j) && (value === null || Number.isFinite(value))),
    "evidence coverage must hold one finite value or null per statement");
  }
  requireFact(derived_coverage === undefined || spans !== undefined && Array.isArray(derived_coverage) && derived_coverage.length === roots.length
    && derived_coverage.every(row => Array.isArray(row) && row.length === statements
      && row.every((value, j) => Object.hasOwn(row, j) && (value === null || Number.isFinite(value)))),
  "derived coverage must hold one finite value or null per statement under derived spans");
  requireFact(possible === undefined || Array.isArray(possible) && possible.length === roots.length
    && possible.every(row => Array.isArray(row) && row.length === statements && row.every(value => typeof value === "boolean")),
  "possible witnesses must hold one boolean per root and statement");
  requireFact(spans === undefined || Array.isArray(spans) && spans.length === roots.length
    && spans.every(row => Array.isArray(row) && row.length === statements && row.every(cell => cell === null
      || Array.isArray(cell) && cell.length === 2 && integer(cell[0]!) && integer(cell[1]!, 1) && cell[1]! > cell[0]!)),
  "witness spans must hold one byte range or null per root and statement");
  requireFact(openings === undefined || Array.isArray(openings) && openings.length === roots.length
    && openings.every(cell => cell === null || (cell.statement === null || integer(cell.statement) && cell.statement < statements) && Array.isArray(cell.span)
      && cell.span.length === 2 && integer(cell.span[0]!) && integer(cell.span[1]!, 1) && cell.span[1]! > cell.span[0]!),
  "witness openings must hold one statement or none and a byte range, or null, per root");
  requireFact(relations === undefined || Array.isArray(relations) && relations.length === roots.length
    && relations.every(row => Array.isArray(row) && row.length === statements
      && row.every((value, j) => Object.hasOwn(row, j) && (value === null || Number.isFinite(value)))),
  "relation coverage must hold one finite value or null per statement");
}

function orderTimedFieldAccess(input: Parameters<typeof orderNativeFieldAccess>[0]) {
  const result = orderCapturedAccess<AnyNativeLane>({ ...input, lanes: [...input.lanes, input.memory] },
    [...OPPORTUNITY_CYCLE, "memory-lexical"], input.question_time?.capture);
  if (input.question_time === undefined) return result;
  // Preference permutes source slots only. Memory keeps its observed opportunity
  // positions; restricted lexical capture is not another round-robin allowance.
  const rootOrder = [...input.question_time.root_order];
  const byRoot = new Map(result.trace.filter(row => row.lane !== "memory-lexical")
    .map(row => [row.occurrence.root_key, row.record_id]));
  requireFact(new Set(rootOrder).size === rootOrder.length && rootOrder.every(key => byRoot.has(key)),
    "question-time order requires distinct captured source roots");
  const memoryIds = new Set(result.trace.filter(row => row.lane === "memory-lexical").map(row => row.record_id));
  const ordered = result.status === "ordered" ? result.record_ids
    : result.trace.filter(row => row.decision === "placed").map(row => row.record_id);
  const preferred = rootOrder.map(key => byRoot.get(key)!);
  const preferredIds = new Set(preferred);
  const sources = [...preferred, ...ordered.filter(id => !memoryIds.has(id) && !preferredIds.has(id))];
  let cursor = 0;
  const recordIds = ordered.map(id => memoryIds.has(id) ? id : sources[cursor++]!);
  return { ...result, preferred_record_ids: recordIds,
    ...(result.status === "ordered" ? { record_ids: recordIds } : {}) };
}

function orderCapturedAccess<L extends AnyNativeLane>(input: AccessInput<L>, cycle: readonly string[], additional?: L) {
  const captured = structuredClone(input), extra = additional === undefined ? undefined : structuredClone(additional);
  const allLanes = extra === undefined ? captured.lanes : [...captured.lanes, extra];
  validateLanes(allLanes, extra === undefined ? cycle : [...cycle, extra.lane]);
  requireFact(typeof captured.unvisited_sources === "boolean", "missing global source residual state");
  const associations = validateAccessMembership(captured, allLanes), walk = capturedWalk(captured.lanes);
  const recordIds: string[] = [], placed = new Set<string>(), trace: AccessTrace<L>[] = [];
  const place = (next: { lane: L["lane"]; scope: string; occurrence: NativeRouteOccurrence }) => {
    const recordId = associations.get(next.occurrence.reference)!.record_id;
    const decision = placed.has(recordId) ? "duplicate" : "placed";
    trace.push({ ...next, record_id: recordId, decision });
    if (decision === "placed") { placed.add(recordId); recordIds.push(recordId); }
  };
  for (let next = walk.peek(); next !== null; next = walk.peek()) { place(next); walk.advance(next.lane); }
  if (extra?.state === "exact-captured") for (const occurrence of extra.occurrences) {
    place({ lane: extra.lane, scope: extra.scope, occurrence });
  }
  const tail = captured.pool.filter(member => !placed.has(member.record_id));
  const missing = tail.filter(member => member.catalog_position === null).map(member => member.record_id);
  const local = { pool_record_ids: captured.pool.map(member => member.record_id), acquired_root_keys: captured.acquired_root_keys,
    unvisited_sources: captured.unvisited_sources, lanes: walk.trace(), trace };
  if (missing.length > 0) return { ...local, status: "non_total" as const,
    reason: "missing_catalog_position" as const, missing_record_ids: missing };
  tail.sort((left, right) => left.catalog_position! - right.catalog_position!);
  return { ...local, status: "ordered" as const, record_ids: [...recordIds, ...tail.map(member => member.record_id)] };
}
