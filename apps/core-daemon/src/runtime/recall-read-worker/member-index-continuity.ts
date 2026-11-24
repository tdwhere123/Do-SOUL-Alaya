import {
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
  StorageError,
  verifyEligibleAdjacentTarget,
  type RecallAssertionObservation,
  type RelationReadResult,
  type StorageDatabase
} from "@do-soul/alaya-storage";
import { selectUnambiguousAdjacentCandidate } from "@do-soul/alaya-storage/adjacent-source-root-reader";

const CONTINUITY_PREDICATES = ["prev_round_in_session", "next_round_in_session"] as const;
const RELATION_BATCH_LIMIT_PER_PAIR = 8;
const MAX_OFF_PAGE_TARGET_PROBES = 8;
const PROBE_BYTE_BUDGET = Math.max(ADJACENT_PROBE_MIN_BYTES, 64);
const CONTINUITY_LEDGER_BUDGET = { work_units: 4096, memory_bytes: 2 * 1024 * 1024 } as const;

export type VisibleContinuityEntry = Readonly<{
  readonly label: string;
  readonly rootId: string;
}>;

type ContinuityDirection = (typeof CONTINUITY_PREDICATES)[number];

type DirectionResolution = Readonly<{
  readonly available: boolean;
  readonly visibleLabel?: string;
}>;

type ContinuityReadReporter = (
  read: Readonly<{ readonly nativeVisits: number; readonly bytesRead: number; readonly rowVisits: number }>
) => void;

type ContinuityProbeEnv = Readonly<{
  readonly workspaceId: string;
  readonly asOf: string;
  readonly authorizedScopes: readonly string[] | null;
  readonly records: SqliteFieldSourceRecordRepo;
  readonly relations: SqliteRelationRecallReader;
  readonly sourceRoots: SqliteSourceRootRecallReader;
  readonly ledger: SourceSemanticResourceLedger;
  readonly onRead?: ContinuityReadReporter;
  readonly anchorScopeCache: Map<string, string | null | "ineligible">;
  readonly targetProbeCache: Map<string, "eligible" | "ineligible" | "budget_exhausted">;
  readonly probedOffPageTargets: Set<string>;
}>;

type ContinuityInput = Readonly<{
  readonly workspaceId: string;
  readonly asOf: string;
  readonly authorizedScopes?: readonly string[] | null;
  readonly visibleEntries: readonly VisibleContinuityEntry[];
  readonly onRead?: ContinuityReadReporter;
}>;

/** Resolve verified immediate session continuity and delivery-local aliases on one read snapshot. */
export function resolveVisibleMemberContinuity(database: StorageDatabase, input: ContinuityInput): Readonly<Record<string, PassageContinuity>> {
  const authorizedScopes = input.authorizedScopes;
  if (
    authorizedScopes === undefined ||
    authorizedScopes?.length === 0 ||
    input.visibleEntries.length === 0
  ) {
    return {};
  }
  const resolve = () => resolveContinuityInSnapshot(database, input, authorizedScopes);
  return database.connection.inTransaction ? resolve() : database.connection.transaction(resolve)();
}

function resolveContinuityInSnapshot(
  database: StorageDatabase,
  input: ContinuityInput,
  authorizedScopes: readonly string[] | null
): Readonly<Record<string, PassageContinuity>> {
  const visibleRoots: string[] = [];
  const labelByRoot = new Map<string, string>();
  for (const entry of input.visibleEntries) {
    if (!labelByRoot.has(entry.rootId)) {
      labelByRoot.set(entry.rootId, entry.label);
      visibleRoots.push(entry.rootId);
    }
  }
  const ledger = new SourceSemanticResourceLedger(CONTINUITY_LEDGER_BUDGET);
  const relations = new SqliteRelationRecallReader(database);
  let batch: ReadonlyMap<string, ReadonlyMap<string, RelationReadResult>>;
  try {
    // Pre-charge the bounded batch floor before the SQLite preflight and row scan.
    const pairCount = visibleRoots.length * CONTINUITY_PREDICATES.length;
    const preChargeWork = pairCount * RELATION_BATCH_LIMIT_PER_PAIR * 4;
    const preChargeBytes = pairCount * 1024;
    ledger.charge(preChargeWork, preChargeBytes, "continuity batch relation reservation");
    batch = relations.readBatchBySubjects(
      input.workspaceId,
      visibleRoots,
      CONTINUITY_PREDICATES,
      RELATION_BATCH_LIMIT_PER_PAIR,
      input.asOf,
      {
        maxBytes: CONTINUITY_LEDGER_BUDGET.memory_bytes,
        onRead: (stats) => input.onRead?.({ nativeVisits: stats.nativeVisits, bytesRead: stats.nativeBytes, rowVisits: stats.rowsRead })
      }
    );
    let totalNativeVisits = 0;
    let totalNativeBytes = 0;
    for (const byPred of batch.values()) {
      for (const read of byPred.values()) {
        totalNativeVisits += read.nativeVisits;
        totalNativeBytes += read.nativeBytes;
      }
    }
    const extraVisits = Math.max(0, totalNativeVisits - preChargeWork);
    const extraBytes = Math.max(0, totalNativeBytes - preChargeBytes);
    if (extraVisits > 0 || extraBytes > 0) {
      ledger.charge(extraVisits, extraBytes, "continuity batch relation read excess");
    }
  } catch (error) {
    if (error instanceof SourceSemanticResourceExhausted) return {};
    if (error instanceof StorageError && error.code === "RESOURCE_LIMIT") return {};
    throw error;
  }

  const records = new SqliteFieldSourceRecordRepo(database, fieldContractSha256);
  const sourceRoots = new SqliteSourceRootRecallReader(records, new SqliteEvidenceCapsuleRepo(database), relations);
  const env: ContinuityProbeEnv = {
    workspaceId: input.workspaceId,
    asOf: input.asOf,
    authorizedScopes,
    records,
    relations,
    sourceRoots,
    ledger,
    onRead: input.onRead,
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
  if (read === undefined || read.truncated || read.observations.length === 0) return { available: false };
  const anchorScope = cachedAnchorScope(env, entry.rootId);
  if (anchorScope === "ineligible") return { available: false };
  const candidate = selectUnambiguousAdjacentCandidate({
    workspaceId: env.workspaceId,
    read,
    direction,
    sourceRootId: entry.rootId,
    asOf: env.asOf,
    hasConsecutiveHostSessionRounds: (src, tgt, dir) => env.relations.hasConsecutiveHostSessionRounds(
      env.workspaceId, src, tgt, dir, stats => env.onRead?.({
        nativeVisits: stats.nativeVisits, bytesRead: stats.nativeBytes, rowVisits: stats.rowsRead
      })
    ),
    canAttestFallback: (obs) => canRunHostSessionFallback(env, entry.label, obs, labelByRoot)
  });
  if (candidate === null) return { available: false };
  const visibleLabel = labelByRoot.get(candidate.targetObjectId);
  if (visibleLabel !== undefined && visibleLabel !== entry.label) {
    const status = probeTargetEligibility(env, candidate, anchorScope, false);
    return status === "eligible" ? { available: true, visibleLabel } : { available: false };
  }
  const status = probeTargetEligibility(env, candidate, anchorScope, true);
  return status === "eligible" ? { available: true } : { available: false };
}

function canRunHostSessionFallback(
  env: ContinuityProbeEnv,
  entryLabel: string,
  obs: RecallAssertionObservation,
  labelByRoot: ReadonlyMap<string, string>
): boolean {
  const visibleLabel = labelByRoot.get(obs.targetObjectId);
  const offPage = visibleLabel === undefined || visibleLabel === entryLabel;
  if (offPage) {
    if (!env.probedOffPageTargets.has(obs.targetObjectId) && env.probedOffPageTargets.size >= MAX_OFF_PAGE_TARGET_PROBES) {
      return false;
    }
    env.probedOffPageTargets.add(obs.targetObjectId);
  }
  try {
    env.ledger.charge(4, 1024, "continuity host-session fallback lookup");
    return true;
  } catch (error) {
    if (error instanceof SourceSemanticResourceExhausted) return false;
    throw error;
  }
}

function cachedAnchorScope(env: ContinuityProbeEnv, rootId: string): string | null | "ineligible" {
  const existing = env.anchorScopeCache.get(rootId);
  if (existing !== undefined) return existing;
  const resolved = withContinuityProbe(env, 5, 8192, "continuity anchor scope currentness",
    (allowance, onRead) => resolveAnchorScopeClass(env.records, env.workspaceId, rootId, undefined, onRead, allowance));
  const eligible = resolved?.ok === true &&
    resolved.scopeClass !== null &&
    (env.authorizedScopes === null || env.authorizedScopes.includes(resolved.scopeClass));
  const value = eligible ? resolved.scopeClass : ("ineligible" as const);
  env.anchorScopeCache.set(rootId, value);
  return value;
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
    if (!env.probedOffPageTargets.has(obs.targetObjectId) && env.probedOffPageTargets.size >= MAX_OFF_PAGE_TARGET_PROBES) {
      return "budget_exhausted";
    }
    env.probedOffPageTargets.add(obs.targetObjectId);
  }
  const verified = withContinuityProbe(env, 16, 16_384, "continuity target probe", (allowance, onRead) => verifyEligibleAdjacentTarget({
    records: env.records,
    openCurrent: env.sourceRoots.openCurrentSourceTarget.bind(env.sourceRoots),
    workspaceId: env.workspaceId,
    observation: obs,
    asOf: env.asOf,
    anchorScopeClass: anchorScope,
    authorizedScopes: env.authorizedScopes,
    byteBudget: PROBE_BYTE_BUDGET,
    allowance,
    onRead
  }));
  const outcome = verified?.status ?? "budget_exhausted";
  env.targetProbeCache.set(cacheKey, outcome);
  return outcome;
}

function withContinuityProbe<T>(
  env: ContinuityProbeEnv,
  reservedWork: number,
  reservedBytes: number,
  phase: string,
  probe: (allowance: { workLimit: number; nativeByteLimit: number }, onRead: ContinuityReadReporter) => T
): T | undefined {
  try {
    env.ledger.charge(reservedWork, reservedBytes, phase);
    const allowance = { workLimit: reservedWork + env.ledger.work, nativeByteLimit: reservedBytes + env.ledger.bytes };
    return probe(allowance, (read) => {
      env.onRead?.(read);
      env.ledger.charge(Math.max(0, read.nativeVisits - reservedWork), Math.max(0, read.bytesRead - reservedBytes), phase);
      reservedWork = Math.max(0, reservedWork - read.nativeVisits);
      reservedBytes = Math.max(0, reservedBytes - read.bytesRead);
    });
  } catch (error) {
    if (error instanceof SourceSemanticResourceExhausted) return undefined;
    throw error;
  }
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
    const u = entry.label;
    const uDirs = resolvedByLabel.get(u);
    const v = uDirs?.next.visibleLabel;
    if (v === undefined || v === u || !uDirs?.next.available) continue;
    const vDirs = resolvedByLabel.get(v);
    if (vDirs?.prev.available && vDirs.prev.visibleLabel === u) {
      addEdge(u, v);
    }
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
