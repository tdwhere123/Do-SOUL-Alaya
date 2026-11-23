import {
  isRelationValidityActiveAt,
  SourceSemanticResourceExhausted,
  SourceSemanticResourceLedger,
  type PassageContinuity
} from "@do-soul/alaya-protocol";
import { fieldContractSha256 } from "@do-soul/alaya-core";
import {
  ADJACENT_PROBE_MIN_BYTES,
  resolveAnchorScopeClass,
  SqliteEvidenceCapsuleRepo,
  SqliteFieldSourceRecordRepo,
  SqliteRelationRecallReader,
  SqliteSourceRootRecallReader,
  verifyEligibleAdjacentTarget,
  type RecallAssertionObservation,
  type RelationReadResult,
  type StorageDatabase
} from "@do-soul/alaya-storage";

const CONTINUITY_PREDICATES = ["prev_round_in_session", "next_round_in_session"] as const;
const RELATION_BATCH_LIMIT_PER_PAIR = 8;
const MAX_OFF_PAGE_TARGET_PROBES = 8;
const PROBE_BYTE_BUDGET = Math.max(ADJACENT_PROBE_MIN_BYTES, 64);
const CONTINUITY_LEDGER_BUDGET = { work_units: 4096, memory_bytes: 2 * 1024 * 1024 } as const;
const NO_TIMELESS_POLICIES = new Set<string>();

export type VisibleContinuityEntry = Readonly<{
  readonly label: string;
  readonly rootId: string;
}>;

type ContinuityDirection = (typeof CONTINUITY_PREDICATES)[number];

type DirectionResolution = Readonly<{
  readonly available: boolean;
  readonly visibleLabel?: string;
}>;

type ContinuityProbeEnv = Readonly<{
  readonly database: StorageDatabase;
  readonly workspaceId: string;
  readonly asOf: string;
  readonly authorizedScopes: readonly string[] | null;
  readonly records: SqliteFieldSourceRecordRepo;
  readonly sourceRoots: SqliteSourceRootRecallReader;
  readonly ledger: SourceSemanticResourceLedger;
  readonly anchorScopeCache: Map<string, string | null | "ineligible">;
  readonly targetProbeCache: Map<string, "eligible" | "ineligible" | "budget_exhausted">;
  readonly probedOffPageTargets: Set<string>;
}>;

/** Resolve verified immediate session continuity and delivery-local aliases on one read snapshot. */
export function resolveVisibleMemberContinuity(
  database: StorageDatabase,
  input: Readonly<{
    readonly workspaceId: string;
    readonly asOf: string;
    readonly authorizedScopes?: readonly string[] | null;
    readonly visibleEntries: readonly VisibleContinuityEntry[];
  }>
): Readonly<Record<string, PassageContinuity>> {
  if (
    input.authorizedScopes === undefined ||
    input.authorizedScopes?.length === 0 ||
    input.visibleEntries.length === 0
  ) {
    return {};
  }
  const visibleRoots: string[] = [];
  const labelByRoot = new Map<string, string>();
  for (const entry of input.visibleEntries) {
    if (!labelByRoot.has(entry.rootId)) {
      labelByRoot.set(entry.rootId, entry.label);
      visibleRoots.push(entry.rootId);
    }
  }
  const relations = new SqliteRelationRecallReader(database);
  const batch = relations.readBatchBySubjects(
    input.workspaceId,
    visibleRoots,
    CONTINUITY_PREDICATES,
    RELATION_BATCH_LIMIT_PER_PAIR,
    input.asOf
  );
  const records = new SqliteFieldSourceRecordRepo(database, fieldContractSha256);
  const sourceRoots = new SqliteSourceRootRecallReader(records, new SqliteEvidenceCapsuleRepo(database), relations);
  const env: ContinuityProbeEnv = {
    database,
    workspaceId: input.workspaceId,
    asOf: input.asOf,
    authorizedScopes: input.authorizedScopes,
    records,
    sourceRoots,
    ledger: new SourceSemanticResourceLedger(CONTINUITY_LEDGER_BUDGET),
    anchorScopeCache: new Map(),
    targetProbeCache: new Map(),
    probedOffPageTargets: new Set()
  };

  const resolvedByLabel = new Map<string, { prev: DirectionResolution; next: DirectionResolution }>();
  for (const entry of input.visibleEntries) {
    const byPredicate = batch.get(entry.rootId);
    const prev = resolveDirection(env, entry, "prev_round_in_session", byPredicate?.get("prev_round_in_session"), labelByRoot);
    const next = resolveDirection(env, entry, "next_round_in_session", byPredicate?.get("next_round_in_session"), labelByRoot);
    resolvedByLabel.set(entry.label, { prev, next });
  }

  const sessionAliases = assignSessionAliases(input.visibleEntries, resolvedByLabel);
  const result: Record<string, PassageContinuity> = {};
  for (const entry of input.visibleEntries) {
    const dirs = resolvedByLabel.get(entry.label)!;
    const sessionAlias = sessionAliases.get(entry.label);
    result[entry.label] = {
      ...(sessionAlias === undefined ? {} : { session_alias: sessionAlias }),
      ...(dirs.prev.visibleLabel === undefined ? {} : { prev_label: dirs.prev.visibleLabel }),
      ...(dirs.next.visibleLabel === undefined ? {} : { next_label: dirs.next.visibleLabel }),
      has_prev_turn: dirs.prev.available ? true : "unknown",
      has_next_turn: dirs.next.available ? true : "unknown"
    };
  }
  return result;
}

function resolveDirection(
  env: ContinuityProbeEnv,
  entry: VisibleContinuityEntry,
  direction: ContinuityDirection,
  read: RelationReadResult | undefined,
  labelByRoot: ReadonlyMap<string, string>
): DirectionResolution {
  if (read === undefined || read.observations.length === 0) return { available: false };
  const anchorScope = cachedAnchorScope(env, entry.rootId);
  if (anchorScope === "ineligible") return { available: false };
  const candidates = selectUnambiguousCandidate(env, read, direction, entry.rootId);
  if (candidates === null) return { available: false };
  const visibleLabel = labelByRoot.get(candidates.targetObjectId);
  if (visibleLabel !== undefined && visibleLabel !== entry.label) {
    const status = probeTargetEligibility(env, candidates, anchorScope, false);
    return status === "eligible" ? { available: true, visibleLabel } : { available: false };
  }
  const status = probeTargetEligibility(env, candidates, anchorScope, true);
  return status === "eligible" ? { available: true } : { available: false };
}

function cachedAnchorScope(env: ContinuityProbeEnv, rootId: string): string | null | "ineligible" {
  const existing = env.anchorScopeCache.get(rootId);
  if (existing !== undefined) return existing;
  const resolved = resolveAnchorScopeClass(env.records, env.workspaceId, rootId);
  const eligible = resolved.ok &&
    resolved.scopeClass !== null &&
    (env.authorizedScopes === null || env.authorizedScopes.includes(resolved.scopeClass));
  const value = eligible ? resolved.scopeClass : ("ineligible" as const);
  env.anchorScopeCache.set(rootId, value);
  return value;
}

function selectUnambiguousCandidate(
  env: ContinuityProbeEnv,
  read: RelationReadResult,
  direction: ContinuityDirection,
  sourceRootId: string
): RecallAssertionObservation | null {
  const rawByAssertionId = new Map<string, Record<string, unknown>>();
  for (const row of read.rawRows) {
    const id = String(row.assertion_id);
    if (!rawByAssertionId.has(id)) rawByAssertionId.set(id, row);
  }
  const byTarget = new Map<string, RecallAssertionObservation>();
  for (const obs of read.observations) {
    if (obs.targetObjectId === sourceRootId) continue;
    if (
      obs.resolvedAt !== null ||
      obs.resolutionKind !== null ||
      !isRelationValidityActiveAt(obs.validity, env.asOf, NO_TIMELESS_POLICIES)
    ) {
      continue;
    }
    if (!isAttestedSessionRoundEdge(env, obs, direction, rawByAssertionId.get(obs.assertionId))) continue;
    if (!byTarget.has(obs.targetObjectId)) byTarget.set(obs.targetObjectId, obs);
  }
  if (byTarget.size !== 1) return null;
  return byTarget.values().next().value ?? null;
}

function isAttestedSessionRoundEdge(
  env: ContinuityProbeEnv,
  obs: RecallAssertionObservation,
  direction: ContinuityDirection,
  rawRow: Record<string, unknown> | undefined
): boolean {
  const rawReceipt = rawRow?.formation_receipt_json;
  if (rawReceipt !== null && rawReceipt !== undefined) {
    try {
      const parsed = JSON.parse(String(rawReceipt)) as {
        readonly operator_id?: unknown;
        readonly parameters?: { readonly container_key?: unknown; readonly prev_round?: unknown; readonly next_round?: unknown };
        readonly decision?: { readonly relation_kind?: unknown; readonly source_object_id?: unknown; readonly target_object_id?: unknown };
      };
      if (parsed.operator_id === "session_structural_relation_v1") {
        const params = parsed.parameters;
        const decision = parsed.decision;
        return (
          typeof params?.container_key === "string" &&
          params.container_key.length > 0 &&
          Number.isSafeInteger(params.prev_round) &&
          Number.isSafeInteger(params.next_round) &&
          Number(params.next_round) === Number(params.prev_round) + 1 &&
          decision?.relation_kind === direction &&
          decision?.source_object_id === obs.sourceObjectId &&
          decision?.target_object_id === obs.targetObjectId &&
          obs.sourceObservations.length > 0
        );
      }
    } catch {
      return false;
    }
  }
  return hasConsecutiveHostSessionRounds(env, obs.sourceObjectId, obs.targetObjectId, direction);
}

function hasConsecutiveHostSessionRounds(
  env: ContinuityProbeEnv,
  sourceRootId: string,
  targetRootId: string,
  direction: ContinuityDirection
): boolean {
  const expectedDelta = direction === "next_round_in_session" ? 1 : -1;
  try {
    const row = env.database.connection
      .prepare(
        `SELECT 1 AS ok
         FROM host_session_messages src
         JOIN host_session_messages tgt
           ON tgt.workspace_id = src.workspace_id
          AND tgt.container_key = src.container_key
         WHERE src.workspace_id = ?
           AND src.round_root_id = ?
           AND tgt.round_root_id = ?
           AND src.round_index IS NOT NULL
           AND tgt.round_index IS NOT NULL
           AND tgt.round_index = src.round_index + ?
         LIMIT 1`
      )
      .get(env.workspaceId, sourceRootId, targetRootId, expectedDelta);
    return row !== undefined;
  } catch {
    return false;
  }
}

function probeTargetEligibility(
  env: ContinuityProbeEnv,
  obs: RecallAssertionObservation,
  anchorScope: string | null,
  offPage: boolean
): "eligible" | "ineligible" | "budget_exhausted" {
  const cacheKey = `${anchorScope ?? ""}\0${obs.targetObjectId}`;
  const cached = env.targetProbeCache.get(cacheKey);
  if (cached !== undefined) return cached;
  if (offPage) {
    if (env.probedOffPageTargets.size >= MAX_OFF_PAGE_TARGET_PROBES) return "budget_exhausted";
    try {
      env.ledger.charge(16, 16_384, "continuity off-page target probe");
    } catch (error) {
      if (error instanceof SourceSemanticResourceExhausted) return "budget_exhausted";
      throw error;
    }
    env.probedOffPageTargets.add(obs.targetObjectId);
  }
  const verified = verifyEligibleAdjacentTarget({
    records: env.records,
    openCurrent: (ws, target, limit, offset) => env.sourceRoots.openCurrentSourceTarget(ws, target, limit, offset),
    workspaceId: env.workspaceId,
    observation: obs,
    asOf: env.asOf,
    anchorScopeClass: anchorScope,
    authorizedScopes: env.authorizedScopes,
    byteBudget: PROBE_BYTE_BUDGET
  });
  const outcome = verified.status;
  env.targetProbeCache.set(cacheKey, outcome);
  return outcome;
}

function assignSessionAliases(
  visibleEntries: readonly VisibleContinuityEntry[],
  resolvedByLabel: ReadonlyMap<string, { readonly prev: DirectionResolution; readonly next: DirectionResolution }>
): ReadonlyMap<string, string> {
  const adjacency = new Map<string, Set<string>>();
  const addEdge = (a: string, b: string) => {
    let setA = adjacency.get(a);
    if (setA === undefined) { setA = new Set<string>(); adjacency.set(a, setA); }
    setA.add(b);
    let setB = adjacency.get(b);
    if (setB === undefined) { setB = new Set<string>(); adjacency.set(b, setB); }
    setB.add(a);
  };
  for (const entry of visibleEntries) {
    const dirs = resolvedByLabel.get(entry.label);
    if (dirs?.prev.visibleLabel !== undefined) addEdge(entry.label, dirs.prev.visibleLabel);
    if (dirs?.next.visibleLabel !== undefined) addEdge(entry.label, dirs.next.visibleLabel);
  }
  const aliases = new Map<string, string>();
  const visited = new Set<string>();
  let sessionIndex = 1;
  for (const entry of visibleEntries) {
    if (visited.has(entry.label)) continue;
    const neighbors = adjacency.get(entry.label);
    if (neighbors === undefined || neighbors.size === 0) continue;
    const component: string[] = [];
    const queue: string[] = [entry.label];
    visited.add(entry.label);
    while (queue.length > 0) {
      const curr = queue.shift()!;
      component.push(curr);
      for (const next of adjacency.get(curr) ?? []) {
        if (!visited.has(next)) {
          visited.add(next);
          queue.push(next);
        }
      }
    }
    if (component.length >= 2) {
      const alias = `S${sessionIndex}`;
      sessionIndex += 1;
      for (const label of component) aliases.set(label, alias);
    }
  }
  return aliases;
}
