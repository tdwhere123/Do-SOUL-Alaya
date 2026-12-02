import { isDeepStrictEqual } from "node:util";
import {
  ObservationInstantStringSchema,
  QuestionTimeIntervalSchema,
  TASK_EVIDENCE_MAX_OBSERVATION_STEPS,
  TaskDeliveryReceiptSchema,
  TaskTemporalRequirementSchema,
  canonicalJson,
  normalizeObservationInstantToUtc,
  renderPassageRecallText,
  type CallerQueryCoordinates,
  type CallerTaskEvidenceRequest,
  type GroundedDifferenceEdge,
  type GroundedEqualityEdge,
  type GroundedObservation,
  type IssuedSpanEntry,
  type ObservationAdmissionResult,
  type ObservationIdentitySort,
  type PhysicalByteInterval,
  type QuestionTimePreference,
  type RecallTaskEvidenceContext,
  type ScopeCertificate,
  type ScopeInventoryPin,
  type SoulMemorySearchCompactResponse,
  type SoulMemorySearchResponseWire,
  type SoulRecallPassageResponse,
  type SourceExposureDescriptor,
  type SourceSemanticResourceLedger,
  type TaskContract,
  type TaskDeliveryReceipt,
  type TaskObservationGap,
  type TaskTemporalRequirement
} from "@do-soul/alaya-protocol";
import { fieldContractSha256 } from "../../shared/field-hash.js";
import { admitFullCallerObservation } from "./grounded-observation-admission.js";
import { canIndependentlyQualify } from "./mention-component-contraction.js";
import { reconcileObservationAdmission } from "./observation-admission-identity.js";
import { sortedIdentityKey } from "./observation-identity-quotient.js";
import {
  isObservationPhysicallyCovered,
  isSpanPhysicallyCovered,
  mergeVersionedPhysicalIntervals, versionedPinKey
} from "./physical-interval-coverage.js";
import { readJoinDomainValue } from "./premise-bindings.js";
import {
  buildExhaustedScopeCertificate,
  checkObservationReservation,
  createTaskObservationSession,
  type DirectoryClueEntry,
  type TaskObservationPlan
} from "./task-gap-operator.js";
import { estimateActionWorkReserve } from "./task-observation-session.js";
import { tokenizeNeutral } from "./task-gap-routing.js";
import { navigationActionIdentity, navigationSettlement } from "./task-navigation-settlement.js";

type TaskObservationSession = NonNullable<RecallTaskEvidenceContext["session"]>;

function compileQuestionTimeRequirement(
  questionTime: QuestionTimePreference | CallerQueryCoordinates["question_time"] | undefined,
  interpretationClock: string | undefined
): TaskTemporalRequirement | undefined {
  if (questionTime === undefined || interpretationClock === undefined) return undefined;
  if (normalizeObservationInstantToUtc(interpretationClock) === undefined || interpretationClock.length > 128) {
    return undefined;
  }
  const validIntervals = questionTime.intervals
    .filter((iv) => QuestionTimeIntervalSchema.safeParse(iv).success)
    .map((iv) => ({ start_iso: `${iv.start}T00:00:00.000Z`, end_iso: `${iv.end}T23:59:59.999Z` }));
  if (validIntervals.length === 0) return undefined;
  const boundedIntervals = validIntervals.slice(0, 16);
  let startIso = boundedIntervals[0]!.start_iso;
  let endIso = boundedIntervals[0]!.end_iso;
  for (const iv of boundedIntervals) {
    if (iv.start_iso < startIso) startIso = iv.start_iso;
    if (iv.end_iso > endIso) endIso = iv.end_iso;
  }
  const parsed = TaskTemporalRequirementSchema.safeParse({
    kind: "within_window",
    start_iso: startIso,
    end_iso: endIso,
    intervals: boundedIntervals,
    interpretation_clock: interpretationClock
  });
  return parsed.success ? parsed.data : undefined;
}

function resolveEffectiveEdgeIdentitySort(
  contract: TaskContract,
  left: GroundedObservation,
  right: GroundedObservation
): ObservationIdentitySort | undefined {
  if (contract.identity_sort !== undefined) return contract.identity_sort;
  if (left.referent_resolution === "collective_or_deictic" || right.referent_resolution === "collective_or_deictic") {
    return undefined;
  }
  const leftEvent = readJoinDomainValue(left.bindings, "event_instance");
  const rightEvent = readJoinDomainValue(right.bindings, "event_instance");
  const leftEntity = readJoinDomainValue(left.bindings, "entity");
  const rightEntity = readJoinDomainValue(right.bindings, "entity");
  if (leftEvent !== undefined || rightEvent !== undefined) {
    return leftEvent !== undefined && rightEvent !== undefined ? { kind: "event_instance" } : undefined;
  }
  if (leftEntity !== undefined && rightEntity !== undefined) return { kind: "entity" };
  return undefined;
}

function verifyCallerEqualityEdgeCredibility(
  edge: GroundedEqualityEdge,
  contract: TaskContract,
  obsById: ReadonlyMap<string, GroundedObservation>
): GroundedEqualityEdge {
  if (edge.epistemic_status !== "structural_exact") return edge;
  const left = obsById.get(edge.left_observation_id);
  const right = obsById.get(edge.right_observation_id);
  if (left !== undefined && right !== undefined) {
    const effectiveSort = resolveEffectiveEdgeIdentitySort(contract, left, right);
    if (effectiveSort !== undefined) {
      const leftKey = sortedIdentityKey(effectiveSort, left);
      const rightKey = sortedIdentityKey(effectiveSort, right);
      if (leftKey !== undefined && leftKey === rightKey) {
        if (contract.identity_sort !== undefined) return edge;
        const leftEntity = readJoinDomainValue(left.bindings, "entity");
        const rightEntity = readJoinDomainValue(right.bindings, "entity");
        if (leftEntity === rightEntity) return edge;
      }
    }
  }
  return { ...edge, epistemic_status: "conditional_hypothesis" };
}

function verifyCallerDifferenceEdgeCredibility(
  edge: GroundedDifferenceEdge,
  contract: TaskContract,
  obsById: ReadonlyMap<string, GroundedObservation>
): GroundedDifferenceEdge {
  if (edge.epistemic_status !== "structural_exact") return edge;
  const left = obsById.get(edge.left_observation_id);
  const right = obsById.get(edge.right_observation_id);
  if (left !== undefined && right !== undefined) {
    const effectiveSort = resolveEffectiveEdgeIdentitySort(contract, left, right);
    if (effectiveSort !== undefined && effectiveSort.kind !== "holder_item_class") {
      const leftKey = sortedIdentityKey(effectiveSort, left);
      const rightKey = sortedIdentityKey(effectiveSort, right);
      if (leftKey !== undefined && rightKey !== undefined && leftKey !== rightKey) return edge;
    }
  }
  return { ...edge, epistemic_status: "conditional_hypothesis" };
}

/** Binds caller edges only after the request-wide observation admission is complete. */
export function bindCallerTaskEvidenceEdges(
  taskEvidence: RecallTaskEvidenceContext,
  equality?: readonly GroundedEqualityEdge[],
  difference?: readonly GroundedDifferenceEdge[],
  meter?: SourceSemanticResourceLedger
): RecallTaskEvidenceContext {
  const obsById = new Map(taskEvidence.observations.map((obs) => [obs.observation_id, obs]));
  type Edge = { kind: "equality"; row: GroundedEqualityEdge } | { kind: "difference"; row: GroundedDifferenceEdge };
  const byId = new Map<string, Edge | null>();
  const record = (edge: Edge): void => {
    meter?.charge(1 + edge.row.supporting_spans.length, 32, "caller edge admission identity");
    const previous = byId.get(edge.row.edge_id);
    if (previous === undefined) byId.set(edge.row.edge_id, edge);
    else if (previous !== null && !isDeepStrictEqual(previous, edge)) byId.set(edge.row.edge_id, null);
  };
  for (const row of equality ?? []) record({ kind: "equality", row });
  for (const row of difference ?? []) record({ kind: "difference", row });
  const equalityEdges: GroundedEqualityEdge[] = [];
  const differenceEdges: GroundedDifferenceEdge[] = [];
  for (const edge of byId.values()) {
    if (edge === null || !obsById.has(edge.row.left_observation_id) || !obsById.has(edge.row.right_observation_id)) continue;
    if (edge.kind === "equality") equalityEdges.push(verifyCallerEqualityEdgeCredibility(edge.row, taskEvidence.contract, obsById));
    else differenceEdges.push(verifyCallerDifferenceEdgeCredibility(edge.row, taskEvidence.contract, obsById));
  }
  return {
    ...taskEvidence,
    ...(equality === undefined ? {} : { equality_edges: equalityEdges }),
    ...(difference === undefined ? {} : { difference_edges: differenceEdges })
  };
}

/** Binds untrusted MCP caller task_evidence proposals without trusting caller scope certificates or sessions. */
export function bindCallerTaskEvidence(
  caller: CallerTaskEvidenceRequest,
  options?: Readonly<{
    queryText?: string;
    questionTime?: QuestionTimePreference | CallerQueryCoordinates["question_time"];
    interpretationClock?: string;
    resolvedObservationAdmissions?: readonly ObservationAdmissionResult[];
    meter?: SourceSemanticResourceLedger;
  }>
): RecallTaskEvidenceContext {
  const steps = caller.max_observation_steps === undefined
    ? undefined
    : Math.min(TASK_EVIDENCE_MAX_OBSERVATION_STEPS, Math.max(0, caller.max_observation_steps));
  const rawClock = options?.interpretationClock
    ?? (options?.questionTime && "interpretation_clock" in options.questionTime ? options.questionTime.interpretation_clock : undefined);
  const derivedTokens = caller.contract.query_tokens === undefined && options?.queryText !== undefined && options.queryText.length > 0
    ? [...new Set(tokenizeNeutral(options.queryText))].map((t) => t.slice(0, 256)).filter((t) => t.length > 0).slice(0, 64)
    : undefined;
  const boundTemporal = caller.contract.temporal_requirement === undefined
    ? (compileQuestionTimeRequirement(options?.questionTime, rawClock) ?? { kind: "any" as const })
    : caller.contract.temporal_requirement;
  const boundObjective = caller.contract.objective.kind === "latest"
    && caller.contract.objective.as_of_iso === undefined
    && rawClock !== undefined
    && ObservationInstantStringSchema.safeParse(rawClock).success
    ? { kind: "latest" as const, as_of_iso: rawClock }
    : caller.contract.objective;
  const contract: TaskContract = {
    ...caller.contract,
    objective: boundObjective,
    temporal_requirement: boundTemporal,
    query_digest: caller.contract.query_digest ?? fieldContractSha256(canonicalJson(options?.queryText ?? "")),
    ...(derivedTokens !== undefined && derivedTokens.length > 0 ? { query_tokens: derivedTokens } : {})
  };
  const direct = (caller.observations ?? []).map((obs) => admitFullCallerObservation(obs, contract.task_revision, contract.identity_sort, options?.meter));
  const { observations, rejections } = reconcileObservationAdmission([...direct, ...(options?.resolvedObservationAdmissions ?? [])], {
    meter: options?.meter, rejectDependencies: true
  });
  const rejected = [...rejections.values()].map(({ observation_id, reason }) => ({ observation_id, reason }));
  const base: RecallTaskEvidenceContext = {
    mode: caller.mode,
    contract,
    observations,
    ...(rejected.length > 0 ? { rejected_observation_proposals: rejected } : {}),
    ...(caller.guard_constraints === undefined ? {} : { guard_constraints: caller.guard_constraints }),
    ...(steps === undefined ? {} : { max_observation_steps: steps }),
    ...(caller.max_source_bytes === undefined ? {} : { max_source_bytes: caller.max_source_bytes }),
    observation_producer: "caller_proposed"
  };
  return bindCallerTaskEvidenceEdges(base, caller.equality_edges, caller.difference_edges, options?.meter);
}

/** Creates the server-owned TaskObservationSession bounded by max_observation_steps (0..9) and remaining request work. */
export function initializeTaskObservationSession(params: Readonly<{
  maxObservationSteps?: number;
  remainingWorkUnits: number;
  finalizationReserve?: number;
  cancelled?: boolean;
}>): TaskObservationSession {
  const maxSteps = Math.min(TASK_EVIDENCE_MAX_OBSERVATION_STEPS, Math.max(0, Math.trunc(params.maxObservationSteps ?? 0)));
  const totalBudget = Math.max(0, Math.trunc(params.remainingWorkUnits));
  const finalizationReserve = Math.min(totalBudget, Math.max(0, Math.trunc(params.finalizationReserve ?? 8)));
  return createTaskObservationSession({
    total_budget: totalBudget,
    finalization_reserve: finalizationReserve,
    min_envelope: 0,
    max_steps: maxSteps,
    cancelled: params.cancelled === true
  });
}

/** Verifies container closure strictly against the authoritative SQLite manifest and delivered exposures. */
export function buildVerifiedContainerScopeCertificate(params: Readonly<{
  contract: TaskContract;
  manifestStatus?: "verified_complete" | "unavailable" | "open";
  manifestPins?: readonly ScopeInventoryPin[];
  pendingRoundCount?: number;
  exposures: readonly SourceExposureDescriptor[];
  observations: readonly GroundedObservation[];
  checkedThroughIso?: string;
}>): ScopeCertificate {
  if (params.contract.declared_scope.scope_kind !== "frozen_authorized_subset") {
    return { status: "open", reason: "open_corpus" };
  }
  const pins = params.manifestPins ?? [];
  if (params.manifestStatus !== "verified_complete" || (params.pendingRoundCount ?? 0) > 0 || pins.length === 0) {
    return { status: "open", reason: "unverified_or_incomplete_container_manifest" };
  }
  const proposedPins = params.contract.declared_scope.authorized_inventory_pins;
  if (proposedPins !== undefined) {
    const actualKeys = new Set(pins.map(pinKey));
    const proposedKeys = new Set(proposedPins.map(pinKey));
    if (proposedKeys.size !== proposedPins.length || proposedKeys.size !== actualKeys.size ||
      ![...proposedKeys].every((k) => actualKeys.has(k))) {
      return { status: "open", reason: "caller_pin_mismatch" };
    }
  }
  const inventory = new Set(pins.map((pin) => versionedPinKey(pin)));
  const deliveredExposures = params.exposures.filter((exposure) => inventory.has(versionedPinKey(exposure)));
  if (!allManifestPinsFullyCovered(pins, deliveredExposures)) {
    return { status: "open", reason: "incomplete_container_byte_coverage" };
  }
  const allowedObs = params.observations.filter((obs) => inventory.has(versionedPinKey(obs)));
  const built = buildExhaustedScopeCertificate({
    contract: params.contract,
    exposures: deliveredExposures,
    observations: allowedObs,
    ...(params.checkedThroughIso === undefined ? {} : { checked_through_iso: params.checkedThroughIso })
  });
  if (built.status !== "exhausted_under_contract") return built;
  const builtKeys = new Set(built.inventory_pins.map(pinKey));
  if (pins.some((p) => !builtKeys.has(pinKey(p)))) {
    return { status: "open", reason: "missing_container_pin_coverage" };
  }
  return built;
}

/** Collects stable obligation identifiers for candidate intervals covering observations, edge witnesses, or manifest pins. */
export function collectCandidateObligationIds(params: Readonly<{
  intervals: readonly PhysicalByteInterval[];
  workspaceId: string;
  taskEvidence: Pick<RecallTaskEvidenceContext, "observations" | "equality_edges" | "difference_edges" | "guard_constraints"> &
    Partial<Pick<RecallTaskEvidenceContext, "contract">>;
  manifestPins?: readonly ScopeInventoryPin[];
}>): string[] {
  const merged = mergeVersionedPhysicalIntervals(params.intervals, params.workspaceId);
  const obligations = new Set<string>();
  const coversSpan = (span: Pick<IssuedSpanEntry, "workspace_id" | "root_id" | "source_version" | "content_digest" | "abs_start" | "abs_end">): boolean =>
    isSpanPhysicallyCovered(span, merged, params.workspaceId);
  const contract = params.taskEvidence.contract;
  for (const obs of params.taskEvidence.observations) {
    if (contract !== undefined && !canIndependentlyQualify(obs, contract)) continue;
    if (isObservationPhysicallyCovered(obs, merged, params.workspaceId)) {
      obligations.add(`obs:${obs.observation_id}`);
    }
  }
  for (const edge of [...(params.taskEvidence.equality_edges ?? []), ...(params.taskEvidence.difference_edges ?? [])]) {
    for (const span of edge.supporting_spans) {
      if (coversSpan(span)) obligations.add(`edge:${edge.edge_id}:${span.root_id}:${span.abs_start}:${span.abs_end}`);
    }
  }
  for (const [gi, guard] of (params.taskEvidence.guard_constraints ?? []).entries()) {
    if (guard.provenance.kind !== "source_witness") continue;
    for (const span of guard.provenance.supporting_spans) {
      if (coversSpan(span)) obligations.add(`guard:${gi}:${span.root_id}:${span.abs_start}:${span.abs_end}`);
    }
  }
  for (const pin of params.manifestPins ?? []) {
    const key = versionedPinKey(pin);
    if (isSpanPhysicallyCovered({ ...pin, abs_start: 0, abs_end: pin.byte_length }, merged, params.workspaceId)) {
      obligations.add(`pin:${key}`);
    }
  }
  return [...obligations].sort();
}

/** Picks the highest-priority unsettled, non-failed executable gap action. */
export function pickNextObservationAction(
  plan: TaskObservationPlan,
  session: TaskObservationSession,
  exposures: readonly SourceExposureDescriptor[],
  directoryEntries: readonly DirectoryClueEntry[]
): TaskObservationGap | undefined {
  const identity = navigationActionIdentity(directoryEntries, [...new Set(exposures.map((exposure) => exposure.workspace_id))]);
  const isSettled = navigationSettlement(session, identity);
  return plan.gaps.find((gap) =>
    !isSettled(gap.legal_action) &&
    checkObservationReservation(session, estimateActionWorkReserve(gap.legal_action)).allowed
  );
}

function pinKey(pin: Pick<ScopeInventoryPin, "workspace_id" | "root_id" | "source_version" | "content_digest" | "byte_length">): string {
  return `${pin.workspace_id}\0${pin.root_id}\0${pin.source_version}\0${pin.content_digest}\0${pin.byte_length}`;
}

function allManifestPinsFullyCovered(
  pins: readonly ScopeInventoryPin[],
  exposures: readonly SourceExposureDescriptor[]
): boolean {
  const byPin = mergeVersionedPhysicalIntervals(exposures);
  for (const pin of pins) {
    if (pin.byte_length === 0) continue;
    const merged = byPin.get(versionedPinKey(pin));
    if (merged?.length !== 1 || merged[0]!.start_byte !== 0 || merged[0]!.end_byte < pin.byte_length) {
      return false;
    }
  }
  return true;
}

function trimNextActionsToBudget(
  payload: Record<string, unknown>,
  receipt: TaskDeliveryReceipt,
  maxEncodedBytes: number
): TaskDeliveryReceipt {
  const actions = receipt.next_actions;
  if (actions === undefined || actions.length === 0) return receipt;
  for (let len = actions.length - 1; len >= 0; len -= 1) {
    const { next_actions: _prev, receipt_digest: _old, ...rest } = receipt;
    const body = len > 0 ? { ...rest, next_actions: actions.slice(0, len) } : rest;
    const trial = TaskDeliveryReceiptSchema.parse({ ...body, receipt_digest: fieldContractSha256(canonicalJson(body)) });
    if (len === 0 || Buffer.byteLength(JSON.stringify({ ...payload, task_delivery_receipt: trial }), "utf8") <= maxEncodedBytes) {
      return trial;
    }
  }
  return receipt;
}

/** Converges wire_bytes, within_wire_budget, and receipt_digest over the final envelope with task_delivery_receipt attached. */
export function reconcileAttachedReceiptWireBudget(
  payload: SoulMemorySearchResponseWire | SoulRecallPassageResponse | SoulMemorySearchCompactResponse | Record<string, unknown>,
  baseReceipt: TaskDeliveryReceipt,
  maxEncodedBytes: number
): TaskDeliveryReceipt {
  const isPassage = "response_view" in payload && payload.response_view === "passage";
  const rowsWithinBudget = baseReceipt.within_wire_budget;
  let receipt = baseReceipt;
  for (let pass = 0; pass < 8; pass += 1) {
    let finalEnvelope = { ...payload, task_delivery_receipt: receipt };
    let actualJsonBytes = Buffer.byteLength(JSON.stringify(finalEnvelope), "utf8");
    if (actualJsonBytes > maxEncodedBytes && receipt.next_actions !== undefined && receipt.next_actions.length > 0) {
      receipt = trimNextActionsToBudget(payload, receipt, maxEncodedBytes);
      finalEnvelope = { ...payload, task_delivery_receipt: receipt };
      actualJsonBytes = Buffer.byteLength(JSON.stringify(finalEnvelope), "utf8");
    }
    const textFits = !isPassage
      || Buffer.byteLength(renderPassageRecallText(finalEnvelope as SoulRecallPassageResponse), "utf8") <= maxEncodedBytes;
    const nextWithinBudget = rowsWithinBudget && actualJsonBytes <= maxEncodedBytes && textFits;
    if (pass > 0 && receipt.resource_vector.wire_bytes === actualJsonBytes && receipt.within_wire_budget === nextWithinBudget) {
      return receipt;
    }
    const { receipt_digest: _oldDigest, ...body } = receipt;
    const updated = {
      ...body,
      within_wire_budget: nextWithinBudget,
      resource_vector: { ...body.resource_vector, wire_bytes: actualJsonBytes }
    };
    receipt = TaskDeliveryReceiptSchema.parse({
      ...updated,
      receipt_digest: fieldContractSha256(canonicalJson(updated))
    });
  }
  return receipt;
}
