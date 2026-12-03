import {
  compareUtcInstants,
  isRelationValidityActiveAt,
  resolveDirectionalAdjacentTurns,
  sourceRecallTarget
} from "@do-soul/alaya-protocol";
import type {
  RecallAssertionObservation,
  RelationReadResult,
  SqliteRelationRecallReader
} from "../path/reads/relation-assertion/bounded-reader.js";
import { StorageError } from "../../shared/errors.js";
import { BOUNDED_SOURCE_RECORD_READ_WORK, type BoundedSourceRecordRead, type SqliteFieldSourceRecordRepo } from "./source-repo.js";
import type { SourceRootRow, SqliteSourceRootRecallReader } from "./bounded-source-root-reader.js";
import { RETAINED_SOURCE_READ_RESERVATION } from "./retained-source-chunks.js";
import type { SourceRecordReadAllowance } from "./source-representation-read.js";

const NO_TIMELESS_POLICIES = new Set<string>();
const RELATION_READ_LIMIT = 8;
const MAX_ADJACENT_BYTES_PER_TURN = 4096;
const TARGET_OPEN_WORK_RESERVE = BOUNDED_SOURCE_RECORD_READ_WORK * 2 + 1;
const TARGET_OPEN_NATIVE_BYTE_RESERVE = RETAINED_SOURCE_READ_RESERVATION + 256;
export const ADJACENT_PROBE_MIN_BYTES = 4;

export type AdjacentSourceRootEntry<Step extends 1 | 2 | 3 | 4 = 1 | 2 | 3 | 4> = Readonly<{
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
  if (beforeSteps + afterSteps === 0) return [];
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
  const scopeResolution = resolveAnchorScopeClass(input.records, workspaceId, rootId, input.anchorScopeClass, recordRead, {
    ...(Number.isFinite(state.remainingWork) ? { workLimit: state.remainingWork } : {}),
    ...(Number.isFinite(state.remainingNativeBytes) ? { nativeByteLimit: state.remainingNativeBytes } : {})
  });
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
    onRead: recordRead
  };
  const previous = walkAdjacentDirection(walkInput, "prev_round_in_session", beforeSteps, afterSteps, state).reverse();
  const next = walkAdjacentDirection(walkInput, "next_round_in_session", afterSteps, 0, state);
  if (state.resourceLimited) input.onResourceLimited?.();
  return [...previous, ...next];
}

export function selectUnambiguousAdjacentCandidate(input: Readonly<{
  readonly workspaceId: string;
  readonly read: RelationReadResult | undefined;
  readonly direction: "prev_round_in_session" | "next_round_in_session";
  readonly sourceRootId: string;
  readonly asOf: string;
  readonly hasConsecutiveHostSessionRounds: (sourceRootId: string, targetRootId: string, direction: "prev_round_in_session" | "next_round_in_session") => boolean;
  readonly canAttestFallback?: (obs: RecallAssertionObservation) => boolean;
}>): RecallAssertionObservation | null {
  const { read, sourceRootId, asOf } = input;
  if (read === undefined || read.truncated || read.observations.length === 0) return null;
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
      !isRelationValidityActiveAt(obs.validity, asOf, NO_TIMELESS_POLICIES)
    ) {
      continue;
    }
    if (byTarget.has(obs.targetObjectId)) continue;
    const attestation = isAttestedSessionRoundEdge(input, obs, rawByAssertionId.get(obs.assertionId));
    if (attestation === "indeterminate") return null;
    if (attestation === "unattested") continue;
    byTarget.set(obs.targetObjectId, obs);
  }
  if (byTarget.size !== 1) return null;
  return byTarget.values().next().value ?? null;
}

function isAttestedSessionRoundEdge(
  input: Readonly<{
    readonly direction: "prev_round_in_session" | "next_round_in_session";
    readonly hasConsecutiveHostSessionRounds: (sourceRootId: string, targetRootId: string, direction: "prev_round_in_session" | "next_round_in_session") => boolean;
    readonly canAttestFallback?: (obs: RecallAssertionObservation) => boolean;
  }>,
  obs: RecallAssertionObservation,
  rawRow: Record<string, unknown> | undefined
): "attested" | "unattested" | "indeterminate" {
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
        const valid =
          typeof params?.container_key === "string" &&
          params.container_key.length > 0 &&
          Number.isSafeInteger(params.prev_round) &&
          Number.isSafeInteger(params.next_round) &&
          Number(params.next_round) === Number(params.prev_round) + 1 &&
          decision?.relation_kind === input.direction &&
          decision?.source_object_id === obs.sourceObjectId &&
          decision?.target_object_id === obs.targetObjectId &&
          obs.sourceObservations.length > 0;
        return valid ? "attested" : "unattested";
      }
    } catch {
      return "unattested";
    }
  }
  if (input.canAttestFallback !== undefined && !input.canAttestFallback(obs)) return "indeterminate";
  return input.hasConsecutiveHostSessionRounds(obs.sourceObjectId, obs.targetObjectId, input.direction)
    ? "attested"
    : "unattested";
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
    if (
      state.remainingBytes <= 0 ||
      state.remainingWork < TARGET_OPEN_WORK_RESERVE + 5 ||
      state.remainingNativeBytes < TARGET_OPEN_NATIVE_BYTE_RESERVE + 512
    ) {
      state.resourceLimited = true;
      break;
    }
    const potentialSlots = maxSteps - step + 1 + reserveTurns;
    const turnBudget = Math.min(MAX_ADJACENT_BYTES_PER_TURN, state.remainingBytes,
      Math.max(1, Math.floor(state.remainingBytes / Math.max(1, potentialSlots))));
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
        break;
      }
    } catch (error) {
      if (error instanceof StorageError && error.code === "RESOURCE_LIMIT") {
        const preflight = batchReads[0];
        const visits = preflight?.nativeVisits ?? 1;
        const locatorBytes = Math.min(Math.max(128, Math.trunc(relByteBudget)), Math.max(128, visits * 256));
        input.onRead?.({ nativeVisits: visits, bytesRead: locatorBytes, rowVisits: preflight?.rowsRead ?? 0 });
        state.resourceLimited = true;
        break;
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
    if (obs === null) {
      if (attestationLimited) state.resourceLimited = true;
      break;
    }
    const candidateId = obs.targetObjectId;
    if (state.seen.has(candidateId)) break;
    if (
      state.remainingWork < TARGET_OPEN_WORK_RESERVE ||
      state.remainingNativeBytes < TARGET_OPEN_NATIVE_BYTE_RESERVE
    ) {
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
      allowance: {
        ...(Number.isFinite(state.remainingWork) ? { workLimit: state.remainingWork } : {}),
        ...(Number.isFinite(state.remainingNativeBytes) ? { nativeByteLimit: state.remainingNativeBytes } : {})
      }
    });
    if (verified.status !== "eligible") {
      if (verified.status === "budget_exhausted") state.resourceLimited = true;
      break;
    }
    state.remainingBytes = Math.max(0, state.remainingBytes - Buffer.byteLength(verified.row.content ?? "", "utf8"));
    state.seen.add(candidateId);
    currentAnchor = candidateId;
    collected.push({ relation, step: step as AdjacentSourceRootEntry["step"], row: verified.row });
  }
  return collected;
}
