import {
  compareUtcInstants,
  isRelationValidityActiveAt,
  MAX_BYTE_BUDGET_ADJACENT_TURNS,
  resolveDirectionalAdjacentTurns,
  sourceRecallTarget, type SourceEvidenceTarget
} from "@do-soul/alaya-protocol";
import type {
  RecallAssertionObservation,
  RelationReadResult,
  SqliteRelationRecallReader
} from "../path/reads/relation-assertion/bounded-reader.js";
import { selectUnambiguousAdjacentCandidate } from "./adjacent-session-edge.js";
import { StorageError } from "../../shared/errors.js";
import { BOUNDED_SOURCE_RECORD_READ_WORK, type BoundedSourceRecordRead, type SqliteFieldSourceRecordRepo } from "./source-repo.js";
import type { SourceRootRow, SqliteSourceRootRecallReader } from "./bounded-source-root-reader.js";
import { RETAINED_SOURCE_READ_RESERVATION } from "./retained-source-chunks.js";
import type { SourceRecordReadAllowance } from "./source-representation-read.js";

export { selectUnambiguousAdjacentCandidate } from "./adjacent-session-edge.js";

const NO_TIMELESS_POLICIES = new Set<string>();
const RELATION_READ_LIMIT = 8;
const MAX_ADJACENT_BYTES_PER_TURN = 4096;
const TARGET_OPEN_WORK_RESERVE = BOUNDED_SOURCE_RECORD_READ_WORK * 2 + 1;
const TARGET_OPEN_NATIVE_BYTE_RESERVE = RETAINED_SOURCE_READ_RESERVATION + 256;
export const ADJACENT_PROBE_MIN_BYTES = 4;

export type AdjacentSourceRootEntry<Step extends number = number> = Readonly<{
  readonly relation: "prev_round_in_session" | "next_round_in_session";
  readonly step: Step;
  readonly row: SourceRootRow;
}>;

type AdjacentWalkState = {
  readonly seen: Set<string>;
  remainingBytes: number;
  remainingWork: number;
  remainingNativeBytes: number;
  resourceLimited: boolean;
};

function remainingReadAllowance(state: AdjacentWalkState): SourceRecordReadAllowance {
  return {
    ...(Number.isFinite(state.remainingWork) ? { workLimit: state.remainingWork } : {}),
    ...(Number.isFinite(state.remainingNativeBytes) ? { nativeByteLimit: state.remainingNativeBytes } : {})
  };
}

type AdjacentWalkInput = Readonly<{
  readonly records: SqliteFieldSourceRecordRepo;
  readonly relations: SqliteRelationRecallReader;
  readonly openCurrent: SqliteSourceRootRecallReader["openCurrentSourceTarget"];
  readonly workspaceId: string;
  readonly rootId: string;
  readonly asOf: string;
  readonly resolvedScopeClass: string | null;
  readonly authorizedScopes?: readonly string[] | null;
  readonly onRead?: AdjacentReadReporter;
  readonly isCovered?: (target: SourceEvidenceTarget, bodyBytes: number) => boolean;
}>;

export type EligibleAdjacentTargetResult =
  | Readonly<{
      readonly status: "eligible";
      readonly row: SourceRootRow;
      readonly raw: NonNullable<BoundedSourceRecordRead["record"]>;
    }>
  | Readonly<{ readonly status: "budget_exhausted" }>
  | Readonly<{ readonly status: "ineligible" }>;

type AdjacentReadReporter = (
  read: Readonly<{ readonly nativeVisits: number; readonly bytesRead: number; readonly rowVisits: number }>
) => void;

function readAdjacentSourceHead(records: SqliteFieldSourceRecordRepo, workspaceId: string, rootId: string,
  onRead?: AdjacentReadReporter, allowance?: SourceRecordReadAllowance): BoundedSourceRecordRead | null {
  const head = records.findByIdBounded(workspaceId, rootId, 1, 0, allowance);
  onRead?.(head === null ? { nativeVisits: 1, bytesRead: 0, rowVisits: 0 } : {
    nativeVisits: BOUNDED_SOURCE_RECORD_READ_WORK + head.dependencyWork,
    bytesRead: head.nativeBytes + head.metadataBytes,
    rowVisits: 1
  });
  return head;
}

function canReadAdjacentHead(allowance?: SourceRecordReadAllowance): boolean {
  return (allowance?.workLimit ?? Infinity) >= BOUNDED_SOURCE_RECORD_READ_WORK &&
    (allowance?.nativeByteLimit ?? Infinity) >= RETAINED_SOURCE_READ_RESERVATION;
}

/** Shared authority for resolving an anchor's governed scope class within a snapshot. */
export function resolveAnchorScopeClass(
  records: SqliteFieldSourceRecordRepo,
  workspaceId: string,
  rootId: string,
  anchorScopeClass?: string | null,
  onRead?: AdjacentReadReporter,
  allowance?: SourceRecordReadAllowance
): Readonly<{ readonly ok: true; readonly scopeClass: string | null } | { readonly ok: false; readonly resourceLimited?: boolean }> {
  if (anchorScopeClass !== undefined) {
    return { ok: true, scopeClass: anchorScopeClass };
  }
  if (!canReadAdjacentHead(allowance)) return { ok: false, resourceLimited: true };
  const anchorHead = readAdjacentSourceHead(records, workspaceId, rootId, onRead, allowance);
  if (anchorHead?.resourceLimited) return { ok: false, resourceLimited: true };
  if (anchorHead === null || anchorHead.record === null) {
    return { ok: false };
  }
  return { ok: true, scopeClass: anchorHead.record.scope_class ?? null };
}

type AdjacentEligibilityInput = Readonly<{
  readonly records: SqliteFieldSourceRecordRepo;
  readonly workspaceId: string;
  readonly observation: Pick<RecallAssertionObservation, "targetObjectId" | "resolvedAt" | "resolutionKind" | "validity">;
  readonly asOf: string;
  readonly anchorScopeClass: string | null;
  readonly authorizedScopes?: readonly string[] | null;
  readonly onRead?: AdjacentReadReporter;
  readonly allowance?: SourceRecordReadAllowance;
}>;

/** Read pinned identity and extent before opening any adjacent turn for delivery. */
export function verifyAdjacentTargetIdentity(input: AdjacentEligibilityInput) {
  const { observation, asOf, anchorScopeClass, authorizedScopes, onRead } = input;
  if (
    observation.resolvedAt !== null ||
    observation.resolutionKind !== null ||
    !isRelationValidityActiveAt(observation.validity, asOf, NO_TIMELESS_POLICIES)
  ) {
    return { status: "ineligible" as const };
  }
  if (authorizedScopes !== undefined) {
    if (anchorScopeClass === null) return { status: "ineligible" as const };
    if (authorizedScopes !== null && !authorizedScopes.includes(anchorScopeClass)) {
      return { status: "ineligible" as const };
    }
  }
  if (!canReadAdjacentHead(input.allowance)) return { status: "budget_exhausted" as const };
  const candidateId = observation.targetObjectId;
  let openAllowance = input.allowance;
  const head = readAdjacentSourceHead(input.records, input.workspaceId, candidateId, (read) => {
    if (openAllowance !== undefined) {
      openAllowance = {
        workLimit: openAllowance.workLimit === undefined ? undefined : Math.max(0, openAllowance.workLimit - read.nativeVisits),
        nativeByteLimit: openAllowance.nativeByteLimit === undefined ? undefined : Math.max(0, openAllowance.nativeByteLimit - read.bytesRead)
      };
    }
    onRead?.(read);
  }, input.allowance);
  if (head?.resourceLimited) return { status: "budget_exhausted" as const };
  const raw = head?.record ?? null;
  if (
    head === null ||
    raw === null ||
    raw.source_body === null ||
    (raw.scope_class ?? null) !== anchorScopeClass ||
    (raw.valid_from !== null && (compareUtcInstants(raw.valid_from, asOf) ?? 1) > 0) ||
    (raw.valid_to !== null && (compareUtcInstants(asOf, raw.valid_to) ?? 0) >= 0)
  ) {
    return { status: "ineligible" as const };
  }
  const target = sourceRecallTarget({
    workspace_id: input.workspaceId,
    root_kind: "source_record",
    root_id: raw.record_id,
    source_version: raw.source_version,
    content_digest: raw.content_digest,
    evidence_object_id: raw.evidence_object_id
  });
  return { status: "eligible" as const, target, raw, bodyBytes: head.bodyBytes, openAllowance };
}

/** Shared authority for verifying whether a candidate adjacent relation target is active, scoped, current, and readable. */
export function verifyEligibleAdjacentTarget(input: AdjacentEligibilityInput & Readonly<{
  readonly openCurrent: SqliteSourceRootRecallReader["openCurrentSourceTarget"];
  readonly byteBudget: number;
}>): EligibleAdjacentTargetResult {
  if (input.byteBudget < 1) return { status: "budget_exhausted" };
  const identity = verifyAdjacentTargetIdentity(input);
  if (identity.status !== "eligible") return identity;
  const opened = input.openCurrent(input.workspaceId, identity.target, input.byteBudget, 0, input.onRead, identity.openAllowance);
  if (opened.status === "unavailable" && opened.reason === "resource_limited") {
    return { status: "budget_exhausted" };
  }
  if (opened.status !== "ok") return { status: "ineligible" };
  if (!opened.row.content_complete && opened.row.content_end === 0) {
    return { status: "budget_exhausted" };
  }
  return { status: "eligible", row: opened.row, raw: identity.raw };
}

export function readAdjacentSourceRoots(input: Readonly<{
  readonly records: SqliteFieldSourceRecordRepo;
  readonly relations: SqliteRelationRecallReader | undefined;
  readonly openCurrent: SqliteSourceRootRecallReader["openCurrentSourceTarget"];
  readonly workspaceId: string;
  readonly rootId: string;
  readonly steps?: 0 | 1 | 2;
  readonly beforeSteps?: number;
  readonly afterSteps?: number;
  readonly adjacentWindow?: "byte_budget";
  readonly maxWindowSteps?: number;
  readonly isCovered?: AdjacentWalkInput["isCovered"];
  readonly asOf: string;
  readonly remainingByteBudget: number;
  readonly anchorScopeClass?: string | null;
  readonly authorizedScopes?: readonly string[] | null;
  readonly onRead?: AdjacentReadReporter;
  readonly onResourceLimited?: () => void;
  readonly onUnavailable?: () => void;
  readonly allowance?: SourceRecordReadAllowance;
}>): readonly AdjacentSourceRootEntry[] {
  const { relations, workspaceId, rootId, steps, asOf, remainingByteBudget } = input;
  const directional = resolveDirectionalAdjacentTurns(input.beforeSteps, input.afterSteps, steps);
  if (directional?.issue !== undefined) throw new StorageError("VALIDATION_FAILED", directional.issue.message);
  const beforeSteps = directional?.beforeSteps ?? steps ?? 0;
  const afterSteps = directional?.afterSteps ?? steps ?? 0;
  if (input.adjacentWindow === undefined && beforeSteps + afterSteps === 0) return [];
  const state: AdjacentWalkState = {
    seen: new Set<string>([rootId]),
    remainingBytes: Math.max(0, remainingByteBudget),
    remainingWork: input.allowance?.workLimit === undefined ? Infinity : Math.max(0, Math.trunc(input.allowance.workLimit)),
    remainingNativeBytes: input.allowance?.nativeByteLimit === undefined ? Infinity : Math.max(0, Math.trunc(input.allowance.nativeByteLimit)),
    resourceLimited: false
  };
  if (relations === undefined) {
    input.onUnavailable?.();
    return [];
  }
  if (remainingByteBudget < 1 || state.remainingWork < 1 || state.remainingNativeBytes < 1) {
    input.onResourceLimited?.();
    return [];
  }
  const recordRead: AdjacentReadReporter = (read) => {
    state.remainingWork = Math.max(0, state.remainingWork - read.nativeVisits);
    state.remainingNativeBytes = Math.max(0, state.remainingNativeBytes - read.bytesRead);
    input.onRead?.(read);
  };
  const scopeResolution = resolveAnchorScopeClass(input.records, workspaceId, rootId, input.anchorScopeClass, recordRead,
    remainingReadAllowance(state));
  if (!scopeResolution.ok) {
    if (scopeResolution.resourceLimited) input.onResourceLimited?.();
    else input.onUnavailable?.();
    return [];
  }
  if (input.authorizedScopes !== undefined && (
    scopeResolution.scopeClass === null ||
    (input.authorizedScopes !== null && !input.authorizedScopes.includes(scopeResolution.scopeClass))
  )) {
    input.onUnavailable?.();
    return [];
  }
  const walkInput: AdjacentWalkInput = {
    records: input.records,
    relations,
    openCurrent: input.openCurrent,
    workspaceId,
    rootId,
    asOf,
    resolvedScopeClass: scopeResolution.scopeClass,
    authorizedScopes: input.authorizedScopes,
    isCovered: input.isCovered,
    onRead: recordRead
  };
  if (input.adjacentWindow === "byte_budget") {
    const window = walkByteBudgetWindow(walkInput, state, input.maxWindowSteps);
    if (state.resourceLimited) input.onResourceLimited?.();
    return window;
  }
  const previous = walkAdjacentDirection(walkInput, "prev_round_in_session", beforeSteps, afterSteps, state).reverse();
  const next = walkAdjacentDirection(walkInput, "next_round_in_session", afterSteps, 0, state);
  if (state.resourceLimited) input.onResourceLimited?.();
  return [...previous, ...next];
}

function walkAdjacentDirection(
  input: AdjacentWalkInput,
  relation: "prev_round_in_session" | "next_round_in_session",
  maxSteps: number,
  reserveTurns: number,
  state: AdjacentWalkState
): AdjacentSourceRootEntry[] {
  const collected: AdjacentSourceRootEntry[] = [];
  let currentAnchor = input.rootId;
  for (let step = 1; step <= maxSteps; step += 1) {
    if (state.remainingBytes <= 0 || !canOpenNeighbor(state, 5, 512)) {
      state.resourceLimited = true;
      break;
    }
    const potentialSlots = maxSteps - step + 1 + reserveTurns;
    const turnBudget = Math.min(MAX_ADJACENT_BYTES_PER_TURN, state.remainingBytes,
      Math.max(1, Math.floor(state.remainingBytes / Math.max(1, potentialSlots))));
    const obs = readAdjacentObservation(input, relation, currentAnchor, state);
    if (obs === null) break;
    const candidateId = obs.targetObjectId;
    if (!canOpenNeighbor(state)) {
      state.resourceLimited = true;
      break;
    }
    const verified = verifyEligibleAdjacentTarget({
      records: input.records,
      openCurrent: input.openCurrent,
      workspaceId: input.workspaceId,
      observation: obs,
      asOf: input.asOf,
      anchorScopeClass: input.resolvedScopeClass,
      authorizedScopes: input.authorizedScopes,
      byteBudget: turnBudget,
      onRead: input.onRead,
      allowance: remainingReadAllowance(state)
    });
    if (verified.status !== "eligible") {
      if (verified.status === "budget_exhausted") state.resourceLimited = true;
      break;
    }
    state.remainingBytes = Math.max(0, state.remainingBytes - Buffer.byteLength(verified.row.content ?? "", "utf8"));
    state.seen.add(candidateId);
    currentAnchor = candidateId;
    collected.push({ relation, step, row: verified.row });
  }
  return collected;
}

function walkByteBudgetWindow(input: AdjacentWalkInput, state: AdjacentWalkState, maxSteps = MAX_BYTE_BUDGET_ADJACENT_TURNS): AdjacentSourceRootEntry[] {
  const frontiers = (["prev_round_in_session", "next_round_in_session"] as const).map((relation) => ({
    relation, rootId: input.rootId, open: true, turns: [] as AdjacentSourceRootEntry[]
  }));
  let admitted = 0;
  for (let step = 1; step <= maxSteps && frontiers.some((side) => side.open); step += 1) {
    for (const side of frontiers) {
      if (!side.open || state.resourceLimited || state.remainingBytes === 0 || admitted === MAX_BYTE_BUDGET_ADJACENT_TURNS) continue;
      const neighbor = readWindowNeighbor(input, side.relation, side.rootId, step, state);
      side.open = neighbor?.complete === true;
      if (neighbor === undefined) continue;
      state.seen.add(neighbor.rootId);
      side.rootId = neighbor.rootId;
      if (neighbor.row !== undefined) {
        state.remainingBytes -= Buffer.byteLength(neighbor.row.content ?? "", "utf8");
        side.turns.push({ relation: side.relation, step, row: neighbor.row });
      }
      admitted += 1;
    }
    if (state.resourceLimited || state.remainingBytes === 0 || admitted === MAX_BYTE_BUDGET_ADJACENT_TURNS) break;
  }
  return [...frontiers[0]!.turns.reverse(), ...frontiers[1]!.turns];
}

function readWindowNeighbor(
  input: AdjacentWalkInput, relation: AdjacentSourceRootEntry["relation"], rootId: string, step: number, state: AdjacentWalkState
): Readonly<{ rootId: string; complete: boolean; row?: SourceRootRow }> | undefined {
  if (!canOpenNeighbor(state, 5, 512)) {
    state.resourceLimited = true;
    return undefined;
  }
  const observation = readAdjacentObservation(input, relation, rootId, state);
  if (observation === null) return undefined;
  if (!canOpenNeighbor(state)) {
    state.resourceLimited = true;
    return undefined;
  }
  const identity = verifyAdjacentTargetIdentity({
    records: input.records, workspaceId: input.workspaceId, observation, asOf: input.asOf,
    anchorScopeClass: input.resolvedScopeClass, authorizedScopes: input.authorizedScopes, onRead: input.onRead,
    allowance: remainingReadAllowance(state)
  });
  if (identity.status === "budget_exhausted") state.resourceLimited = true;
  if (identity.status !== "eligible") return undefined;
  if (input.isCovered?.(identity.target, identity.bodyBytes) === true) {
    return { rootId: identity.target.root_id, complete: true };
  }
  const whole = identity.bodyBytes <= state.remainingBytes;
  if (!whole && step > 1) return undefined;
  const opened = input.openCurrent(input.workspaceId, identity.target, state.remainingBytes, 0, input.onRead,
    identity.openAllowance, "byte_budget");
  if (opened.status === "unavailable" && opened.reason === "resource_limited") state.resourceLimited = true;
  if (opened.status !== "ok") return undefined;
  const { row } = opened;
  return row.content_complete === whole && (whole || row.content_end > 0)
    ? { rootId: row.root_id, complete: whole, row } : undefined;
}

function canOpenNeighbor(state: AdjacentWalkState, workReserve = 0, byteReserve = 0): boolean {
  return state.remainingWork >= TARGET_OPEN_WORK_RESERVE + workReserve &&
    state.remainingNativeBytes >= TARGET_OPEN_NATIVE_BYTE_RESERVE + byteReserve;
}

function readAdjacentObservation(
  input: AdjacentWalkInput, relation: AdjacentSourceRootEntry["relation"], currentAnchor: string, state: AdjacentWalkState
): RecallAssertionObservation | null {
  const relWorkBudget = state.remainingWork - TARGET_OPEN_WORK_RESERVE;
  const relByteBudget = state.remainingNativeBytes - TARGET_OPEN_NATIVE_BYTE_RESERVE;
  const limitPerPair = Number.isFinite(relWorkBudget)
    ? Math.min(RELATION_READ_LIMIT, Math.max(1, Math.floor((relWorkBudget - 1) / 4)))
    : RELATION_READ_LIMIT;
  const maxRelBytes = Number.isFinite(relByteBudget)
    ? Math.min(262_144, Math.max(256, Math.floor(relByteBudget / 2)))
    : 262_144;
  let page: RelationReadResult | undefined;
  const batchReads: { nativeVisits: number; nativeBytes: number; rowsRead: number }[] = [];
  try {
    page = input.relations
      .readBatchBySubjects(input.workspaceId, [currentAnchor], [relation], limitPerPair, input.asOf, {
        maxBytes: maxRelBytes,
        onRead: (stats) => batchReads.push(stats)
      })
      .get(currentAnchor)
      ?.get(relation);
    for (const stats of batchReads) {
      input.onRead?.({ nativeVisits: stats.nativeVisits, bytesRead: stats.nativeBytes, rowVisits: stats.rowsRead });
    }
    if (page?.truncated === true && limitPerPair < RELATION_READ_LIMIT) {
      state.resourceLimited = true;
      return null;
    }
  } catch (error) {
    if (error instanceof StorageError && error.code === "RESOURCE_LIMIT") {
      const preflight = batchReads[0];
      const visits = preflight?.nativeVisits ?? 1;
      const locatorBytes = Math.min(Math.max(128, Math.trunc(relByteBudget)), Math.max(128, visits * 256));
      input.onRead?.({ nativeVisits: visits, bytesRead: locatorBytes, rowVisits: preflight?.rowsRead ?? 0 });
      state.resourceLimited = true;
      return null;
    }
    throw error;
  }
  let attestationLimited = false;
  const obs = selectUnambiguousAdjacentCandidate({
    workspaceId: input.workspaceId,
    read: page,
    direction: relation,
    sourceRootId: currentAnchor,
    asOf: input.asOf,
    canAttestFallback: () => {
      const allowed = state.remainingWork >= TARGET_OPEN_WORK_RESERVE + 2 &&
        state.remainingNativeBytes >= TARGET_OPEN_NATIVE_BYTE_RESERVE + 128;
      if (!allowed) attestationLimited = true;
      return allowed;
    },
    hasConsecutiveHostSessionRounds: (src, tgt, dir) =>
      input.relations.hasConsecutiveHostSessionRounds(input.workspaceId, src, tgt, dir, (stats) => {
        input.onRead?.({
          nativeVisits: Math.max(2, stats.nativeVisits),
          bytesRead: Math.max(128, stats.nativeBytes),
          rowVisits: Math.max(1, stats.rowsRead)
        });
      })
  });
  if (attestationLimited) state.resourceLimited = true;
  return obs !== null && !state.seen.has(obs.targetObjectId) ? obs : null;
}
