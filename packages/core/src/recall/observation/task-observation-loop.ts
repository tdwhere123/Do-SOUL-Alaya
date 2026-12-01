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
  type PhysicalByteInterval,
  type QuestionTimePreference,
  type RecallTaskEvidenceContext,
  type ScopeCertificate,
  type ScopeInventoryPin,
  type SoulMemorySearchCompactResponse,
  type SoulMemorySearchResponseWire,
  type SoulRecallPassageResponse,
  type SourceExposureDescriptor,
  type TaskContract,
  type TaskDeliveryReceipt,
  type TaskObservationGap,
  type TaskTemporalRequirement
} from "@do-soul/alaya-protocol";
import { fieldContractSha256 } from "../../shared/field-hash.js";
import { canIndependentlyQualify } from "./mention-component-contraction.js";
import {
  isObservationPhysicallyCovered,
  isSpanPhysicallyCovered,
  mergeVersionedPhysicalIntervals
} from "./physical-interval-coverage.js";
import {
  buildExhaustedScopeCertificate,
  checkObservationReservation,
  createTaskObservationSession,
  type DirectoryClueEntry,
  type TaskObservationPlan
} from "./task-gap-operator.js";
import { estimateActionWorkReserve } from "./task-observation-session.js";
import { mergeExposureRanges, tokenizeNeutral } from "./task-gap-routing.js";
import { navigationSettlement } from "./task-navigation-settlement.js";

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

/** Binds untrusted MCP caller task_evidence proposals without trusting caller scope certificates or sessions. */
export function bindCallerTaskEvidence(
  caller: CallerTaskEvidenceRequest,
  options?: Readonly<{
    queryText?: string;
    questionTime?: QuestionTimePreference | CallerQueryCoordinates["question_time"];
    interpretationClock?: string;
    resolvedObservations?: readonly GroundedObservation[];
    resolvedEqualityEdges?: readonly GroundedEqualityEdge[];
    resolvedDifferenceEdges?: readonly GroundedDifferenceEdge[];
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
  const compiledTemporal = caller.contract.temporal_requirement.kind === "any"
    ? compileQuestionTimeRequirement(options?.questionTime, rawClock)
    : undefined;
  const boundObjective = caller.contract.objective.kind === "latest"
    && caller.contract.objective.as_of_iso === undefined
    && rawClock !== undefined
    && ObservationInstantStringSchema.safeParse(rawClock).success
    ? { kind: "latest" as const, as_of_iso: rawClock }
    : caller.contract.objective;
  const contract: TaskContract = {
    ...caller.contract,
    objective: boundObjective,
    query_digest: caller.contract.query_digest ?? fieldContractSha256(canonicalJson(options?.queryText ?? "")),
    ...(derivedTokens !== undefined && derivedTokens.length > 0 ? { query_tokens: derivedTokens } : {}),
    ...(compiledTemporal === undefined ? {} : { temporal_requirement: compiledTemporal })
  };
  const observations = [...(caller.observations ?? []), ...(options?.resolvedObservations ?? [])];
  const hasEquality = caller.equality_edges !== undefined || (options?.resolvedEqualityEdges?.length ?? 0) > 0;
  const hasDifference = caller.difference_edges !== undefined || (options?.resolvedDifferenceEdges?.length ?? 0) > 0;
  const equalityEdges = [...(caller.equality_edges ?? []), ...(options?.resolvedEqualityEdges ?? [])];
  const differenceEdges = [...(caller.difference_edges ?? []), ...(options?.resolvedDifferenceEdges ?? [])];
  return {
    mode: caller.mode,
    contract,
    observations,
    ...(hasEquality ? { equality_edges: equalityEdges } : {}),
    ...(hasDifference ? { difference_edges: differenceEdges } : {}),
    ...(caller.guard_constraints === undefined ? {} : { guard_constraints: caller.guard_constraints }),
    ...(steps === undefined ? {} : { max_observation_steps: steps }),
    ...(caller.max_source_bytes === undefined ? {} : { max_source_bytes: caller.max_source_bytes }),
    observation_producer: "caller_proposed"
  };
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
  const deliveredExposures = filterExposuresToManifest(params.exposures, pins);
  if (!allManifestPinsFullyCovered(pins, deliveredExposures)) {
    return { status: "open", reason: "incomplete_container_byte_coverage" };
  }
  const allowedObs = filterObservationsToManifest(params.observations, pins);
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
    if (params.intervals.some((iv) => (iv.workspace_id ?? params.workspaceId) === pin.workspace_id && iv.root_id === pin.root_id)) {
      obligations.add(`pin:${pin.root_id}`);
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
  const exposuresByPin = new Map<string, SourceExposureDescriptor[]>();
  for (const exp of exposures) {
    const key = canonicalJson([exp.workspace_id, exp.root_id, exp.source_version, exp.content_digest]);
    const list = exposuresByPin.get(key) ?? [];
    list.push(exp);
    exposuresByPin.set(key, list);
  }
  const settled = new Set(session.settled_action_keys);
  const failed = new Set(session.failed_action_keys);
  const isSettled = navigationSettlement(settled, exposuresByPin, directoryEntries);
  return plan.gaps.find((gap) =>
    !failed.has(gap.action_key) &&
    !isSettled(gap.legal_action) &&
    checkObservationReservation(session, estimateActionWorkReserve(gap.legal_action)).allowed
  );
}

function pinKey(pin: Pick<ScopeInventoryPin, "workspace_id" | "root_id" | "source_version" | "content_digest" | "byte_length">): string {
  return `${pin.workspace_id}\0${pin.root_id}\0${pin.source_version}\0${pin.content_digest}\0${pin.byte_length}`;
}

function filterExposuresToManifest(
  exposures: readonly SourceExposureDescriptor[],
  pins: readonly ScopeInventoryPin[]
): SourceExposureDescriptor[] {
  const pinSet = new Set(pins.map((p) => `${p.workspace_id}\0${p.root_id}\0${p.source_version}\0${p.content_digest}`));
  return exposures.filter((e) => pinSet.has(`${e.workspace_id}\0${e.root_id}\0${e.source_version}\0${e.content_digest}`));
}

function filterObservationsToManifest(
  observations: readonly GroundedObservation[],
  pins: readonly ScopeInventoryPin[]
): GroundedObservation[] {
  const pinSet = new Set(pins.map((p) => `${p.workspace_id}\0${p.root_id}\0${p.source_version}\0${p.content_digest}`));
  return observations.filter((o) => pinSet.has(`${o.workspace_id}\0${o.root_id}\0${o.source_version}\0${o.content_digest}`));
}

function allManifestPinsFullyCovered(
  pins: readonly ScopeInventoryPin[],
  exposures: readonly SourceExposureDescriptor[]
): boolean {
  const byPin = new Map<string, SourceExposureDescriptor[]>();
  for (const exp of exposures) {
    const key = `${exp.workspace_id}\0${exp.root_id}\0${exp.source_version}\0${exp.content_digest}`;
    const list = byPin.get(key) ?? [];
    list.push(exp);
    byPin.set(key, list);
  }
  for (const pin of pins) {
    if (pin.byte_length === 0) continue;
    const matched = byPin.get(`${pin.workspace_id}\0${pin.root_id}\0${pin.source_version}\0${pin.content_digest}`) ?? [];
    const merged = mergeExposureRanges(matched);
    if (merged.length !== 1 || merged[0]!.start_byte !== 0 || merged[0]!.end_byte < pin.byte_length) {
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
