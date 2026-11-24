import { meterReaders } from "./observer-reader-budget.js";
import { nativeSourceReaders } from "./native-source-observer.js";
import { nominationScopes } from "./captured-recall-request.js";
import { observationSettled } from "./index-continuation.js";
import { sourceDeliveryConditions } from "./source-delivery-prefix.js";
import {
  CONDITIONAL_FIELD_SCHEMA_VERSION,
  SNAPSHOT_PIN_NATIVE_WORK,
  SourceSemanticResourceLedger, SourceSemanticResourceExhausted,
  type CoverageRegion,
  type ObserverCursor,
  type QueryInterpretation,
  type SnapshotReadLease
} from "@do-soul/alaya-protocol";
import {
  startObserverCursor,
  type ObserverReaders,
  type SourceObserverPage
} from "../conditional-field/observers/observe.js";
import { requiresStoredMeasurement } from "../conditional-field/observers/measure-stored.js";
import { sourceIdentityObservationWork } from "../conditional-field/observers/observe-ports.js";
import { resumePathEffects } from "./pending-path-effects.js";
import { bindEngineState } from "../conditional-field/engine/field-update.js";
import { ObservedRelations } from "../conditional-field/engine/observed-relations.js";
import { ObservationPairs, ObservationSubjects } from "../conditional-field/engine/observation-frontier.js";
import {
  applyObserverPage,
  createConditionalField,
  type FieldEngineState
} from "../conditional-field/engine/field-engine.js";
import { adjacencyKindsFor } from "../conditional-field/engine/path-composition-adjacency.js";
import { runtimeProgram, seedProgramStates } from "../conditional-field/engine/path-composition-seed.js";
import { compileProgramAutomaton, programAutomatonCost, ProgramAutomatonResourceError } from "../conditional-field/engine/program-automaton.js";
import { routingOverlayKinds } from "../conditional-field/engine/path-routing.js";
import { authorizedScopesMismatch, viewIdentityMaterial } from "../conditional-field/query/compile-query-identity.js";
import { stableStringify } from "../../shared/stable-stringify.js";
import { collectRelations } from "../conditional-field/query/compile-query.js";
import { ObservedSourceFacts } from "./observed-source-facts.js";
import { indexedIdentityWork } from "../conditional-field/engine/state-endpoint-index.js";
import {
  openResiduals,
  interruptAtomicWork,
  reportAtomicWorkBlock,
  interruptObservedField,
  type SourceDomainCoverage
} from "./observe-field-residuals.js";
import type { RequestCostLedger } from "./request-cost-ledger.js";
import { restoredFieldFootprint, restoredFieldRemainingMemory, stampRetainedFieldLevel } from "./request-cost-engine-snapshot.js";
import { CoreError } from "../../shared/errors.js";
import {
  RELATION_ROUTING,
  loadStoredRelationKinds,
  reopenAdjacency,
  runObservationRounds
} from "./conditional-field-observe-session.js";
export { RELATION_ROUTING, seedEffects } from "./conditional-field-observe-session.js";

export type ObserveFieldInput = Readonly<{
  readonly workspace_id: string;
  readonly query_text: string;
  readonly budget: import("@do-soul/alaya-protocol").RequestBudget;
  readonly as_of: string;
  readonly readers: ObserverReaders;
  readonly observe_source_association?: import("./recall-service-runner-types.js").ConditionalFieldRecallRequest["observe_source_association"];
  readonly authorized_scopes?: readonly string[] | null;
  readonly source_id?: string;
  readonly access_hint?: string;
  readonly cancelled?: boolean;
  readonly resume_cursors?: Readonly<Record<string, string | null>>;
  readonly resume_field?: FieldEngineState;
  readonly expected_source_revision?: string;
  readonly model_id?: string;
  readonly expected_model_id?: string;
  readonly cost?: RequestCostLedger;
  readonly on_reused_cost_owner?: (reused: FieldEngineState | undefined) => void;
  readonly on_retained_progress?: () => void;
  readonly on_atomic_work_block?: (block: Readonly<{
    phase: "seed" | "adjacency" | "source_fact" | "program_compile" | "snapshot_pin" | "native_source_setup" | "path_prepare" | "measurement";
    required_exploration_work: number;
    available_exploration_work: number;
  }>) => void;
  /** Work that every retry must pay again before its next retained operation. */
  readonly repeated_setup_work?: number;
  /** Payload expansion owes the restored frontier, not a new observation round. */
  readonly payload_expansion?: boolean;
  readonly initial_passage_page?: boolean;
}>;

const MAX_FINALIZATION_MEMORY_BYTES = 65_536;
const MAX_PASSAGE_FINALIZATION_MEMORY_BYTES = 3 * MAX_FINALIZATION_MEMORY_BYTES;

export function observeField(
  interpretation: QueryInterpretation,
  input: ObserveFieldInput
): FieldEngineState {
  const residuals = openResiduals(
    requiresStoredMeasurement(interpretation),
    interpretationNeedsGuardWork(interpretation),
    sourceDomainCoverageOf(interpretation, input)
  );
  let initial = startObservedField(interpretation, input, residuals);
  const initialWork = initial.remaining_exploration + initial.remaining_reserve;
  // A wider passage page must leave room for grounding, hydration and the delivery
  // ledger before observation can spend the field's remaining memory.
  const finalizationLimit = input.initial_passage_page === true
    ? MAX_PASSAGE_FINALIZATION_MEMORY_BYTES : MAX_FINALIZATION_MEMORY_BYTES;
  const finalizationBytes = Math.min(initial.remaining_memory_bytes, finalizationLimit,
    Math.max(0, Math.floor((input.budget.memory_bytes - input.budget.min_envelope) / 4)));
  initial = { ...initial, remaining_memory_bytes: initial.remaining_memory_bytes - finalizationBytes };
  if (interpretation.view.enumeration_policy === "native_query" && !input.cancelled
    && interpretation.view.result_kind_view !== "memory_only" && input.authorized_scopes !== undefined
    && input.readers.nominateSources !== undefined) {
    if (initial.native_sources === undefined) {
      initial = acquireNativeSources(initial, input, interpretation);
      if (initial.native_sources !== undefined) input.on_retained_progress?.();
    }
    // An exhausted retained observation has no source-reader call left to make.
    // Rebuilding its frozen frontier would repay acquisition frames merely to
    // acknowledge an empty tail. Payload reads use their own original reader.
    if (input.resume_field === undefined || (!observationSettled(initial) && !retainedProjectionHasPriority(initial, input))) {
      const bridge = new SourceSemanticResourceLedger({ work_units: initial.remaining_exploration,
        memory_bytes: initial.remaining_memory_bytes });
      try {
        input = { ...input, readers: nativeSourceReaders(input.readers, initial.native_sources ?? null, bridge) };
      } catch (error) {
        if (!(error instanceof SourceSemanticResourceExhausted)) throw error;
        if (error.constraints?.work !== undefined) {
          interruptAtomicWork({ state: initial, input }, "native_source_setup", bridge.spentWork + error.constraints.work.required);
        }
        input = { ...input, readers: { ...input.readers, sourceRoots: undefined } };
        initial = { ...initial, last_observer_status: "interrupted",
          memory_exhausted: initial.memory_exhausted || error.constraints?.memory !== undefined };
      } finally {
        input.cost?.add("observe", { budget_work: bridge.spentWork });
        initial = { ...initial, remaining_exploration: Math.max(0, initial.remaining_exploration - bridge.spentWork),
          remaining_memory_bytes: bridge.bytes,
          admitted_allocation_bytes: initial.admitted_allocation_bytes + bridge.spentBytes };
        input = { ...input, repeated_setup_work: (input.repeated_setup_work ?? 0) + bridge.spentWork };
      }
    }
  }
  const observed = observeWithinMemory(interpretation, input, initial);
  const incompleteNative = observed.native_sources !== undefined
    && (observed.native_sources === null || observed.native_sources.result?.completion !== "complete");
  const nativeStatus = observed.native_sources === null ? "unavailable" as const : "unknown" as const;
  // Preserve the unchanged residual reference: it participates in projection's
  // revision identity. Reallocating the same unknown frontier on every resume
  // would restart a settled membership scan and charge it again.
  const unchangedNative = observed.residuals.some(row => row.region_id === "native-source-membership"
    && row.status === nativeStatus);
  const completed = { ...observed, remaining_memory_bytes: observed.remaining_memory_bytes + finalizationBytes,
    ...(incompleteNative && !unchangedNative ? { residuals: [...observed.residuals.filter(row => row.region_id !== "native-source-membership"),
      { schema_version: 1 as const, region_id: "native-source-membership", kind: "source_domain" as const,
        status: nativeStatus, semantic_effects: ["membership" as const, "order" as const] }] } : {}) };
  input.cost?.addFieldBudgetWork(initialWork - completed.remaining_exploration - completed.remaining_reserve);
  return restoredFieldFootprint(completed) > input.budget.memory_bytes
    ? completed : stampRetainedFieldLevel(completed, input.budget.memory_bytes);
}

function acquireNativeSources(initial: FieldEngineState, input: ObserveFieldInput,
  interpretation: QueryInterpretation): FieldEngineState {
  const task = interpretation.interpretation_proposal?.source_task_observation;
  const taskObservationBlock = input.access_hint !== undefined ? "access_hint" as const
    : interpretation.source_guard !== undefined ? "source_guard" as const
    : interpretation.time_window !== undefined ? "time_window" as const
    : interpretation.program.kind !== "epsilon" ? "program" as const
    : (interpretation.interpretation_proposal?.conditions?.length ?? 0) > 0 ? "conditions" as const : undefined;
  const acquire = () => input.readers.nominateSources?.({ workspaceId: input.workspace_id,
    query: input.query_text, authorizedScopes: nominationScopes(input.authorized_scopes),
    ...(input.source_id === undefined ? {} : { sourceId: input.source_id }),
    ...(input.access_hint === undefined ? {} : { hint: input.access_hint }),
    ...(interpretation.interpretation_proposal?.question_time === undefined ? {}
      : { questionTime: interpretation.interpretation_proposal.question_time }),
    // A question window becomes the conditions' time dimension; a query window alone has no witness rule.
    ...(sourceDeliveryConditions(interpretation) === undefined ? {}
      : { evidenceConditions: sourceDeliveryConditions(interpretation),
        ...(interpretation.interpretation_proposal?.evidence_relation === undefined ? {}
          : { evidenceRelation: interpretation.interpretation_proposal.evidence_relation }) }),
    // Hard source guards require Field-owned facts unavailable at the acquisition seam.
    // Abstain instead of allowing a later-ineligible restoration to evict an incumbent.
    ...(interpretation.source_guard !== undefined || interpretation.interpretation_proposal?.source_template === undefined ? {}
      : { sourceTemplate: interpretation.interpretation_proposal.source_template }),
    // Explicit guards and programs need later field facts, so optional acquisition must abstain.
    ...(task === undefined || taskObservationBlock !== undefined ? {} : { sourceTaskObservation: task }),
    ...(taskObservationBlock === undefined ? {} : { taskObservationBlock }),
    budget: { work_units: initial.remaining_exploration, memory_bytes: initial.remaining_memory_bytes } }) ?? null;
  let captured = input.cost === undefined ? acquire() : input.cost.time("acquire", acquire);
  const requiredNominationBytes = captured?.retained_bytes ?? null;
  let associationDiscarded = false;
  // The optional vectors must not prevent otherwise fundable base nominations from entering
  // the field. Acquisition still reports all work/allocation already spent on the discarded data.
  if (captured?.association !== undefined && captured.charged_by_caller
    && (captured.retained_bytes ?? 0) > initial.remaining_memory_bytes) {
    const optionalBytes = captured.association_retained_bytes;
    if (optionalBytes !== undefined) {
      associationDiscarded = true;
      const { association: _discarded, ...base } = captured;
      captured = { ...base, retained_bytes: (base.retained_bytes ?? 0) - optionalBytes, association_retained_bytes: 0,
        result: base.result === null ? null : { ...base.result, resource_refusals: [...base.result.resource_refusals,
          { stage: "admission", phase: "field retained statement association" }] } };
    }
  }
  const resources = captured?.result?.resources;
  const fresh = captured?.acquisition_resources ?? (captured?.charged_by_caller ? undefined : resources);
  input.cost?.add("acquire", { budget_work: fresh?.work ?? 0, native_bytes: fresh?.native_bytes ?? 0 });
  const work = captured?.charged_by_caller ? 0 : resources?.work ?? 0;
  const retained = captured?.retained_bytes ?? resources?.memory_bytes ?? 0;
  const bytes = captured?.charged_by_caller ? captured.retained_bytes ?? 0 : resources?.memory_bytes ?? 0;
  // Acquisition scratch is gone. Only the frozen nomination survives into the field.
  // Do not turn an unretained nomination into cached unavailability. No page or
  // continuation is issued; a caller can start again with enough field memory.
  if (bytes > initial.remaining_memory_bytes) throw new CoreError("CONFLICT", "Recall acquisition cannot fit retained nominations", {
    details: { outcome: "resource_exhausted", resource: "acquisition_memory",
      available_bytes: initial.remaining_memory_bytes, required_bytes: bytes }
  });
  try { input.observe_source_association?.(() => ({ stage: "field_admission",
    status: associationDiscarded ? "discarded" : captured?.association === undefined ? "absent" : "retained",
    reason: associationDiscarded ? "field_retained_statement_association" : captured?.association === undefined ? "association_not_provided" : null,
    required_bytes: requiredNominationBytes, available_bytes: initial.remaining_memory_bytes,
    retained_bytes: captured?.association_retained_bytes ?? null })); }
  catch { /* Diagnostic failure cannot change field admission or its accounting. */ }
  return { ...initial, native_sources: captured, native_source_retained_bytes: retained,
    remaining_exploration: initial.remaining_exploration - work,
    remaining_memory_bytes: initial.remaining_memory_bytes - bytes,
    admitted_allocation_bytes: initial.admitted_allocation_bytes + bytes };
}

function retainedProjectionHasPriority(state: FieldEngineState, input: ObserveFieldInput): boolean {
  if (input.payload_expansion === true && input.resume_field !== undefined && state.binding.kind === "bound") {
    return true;
  }
  return input.resume_field !== undefined && input.budget.page_budget > 0
    && state.binding.kind === "bound" && state.projection_progress !== undefined
    && state.projection_progress.offset < state.binding.snapshot.values.length
    && state.pending_path_effects === undefined && state.remaining_work.length === 0;
}

function observeWithinMemory(
  interpretation: QueryInterpretation,
  input: ObserveFieldInput,
  initial: FieldEngineState
): FieldEngineState {
  let state = initial;
  if (input.cancelled === true) return cancelledField(state);
  if (state.memory_exhausted) return interruptObservedField(state);
  // A resumed, solved frontier already owes projection. Spend this page on that
  // finite frontier before discovering another batch that would invalidate its
  // unfinished facet/grounding scan. Native cursors remain retained and resume
  // after the acknowledged projection frontier catches up.
  if (retainedProjectionHasPriority(state, input)) return state;
  const prepared = admitObservationSetup(interpretation, input, state);
  if (prepared.status === "blocked") return prepared.state;
  ({ state, input } = prepared);
  const { seedUnitCost, expectedRevision } = prepared;
  const lease = activeLease(interpretation);
  const cursors = new Map<string, ObserverCursor>();
  const pairProgress = new ObservationPairs(state.pair_progress, state.pair_completed_count, state.pair_revision,
    state.pair_demands, state.pair_progress_bytes);
  for (const region of state.residuals) {
    const regionId = region.region_id;
    const position = input.resume_cursors?.[regionId] !== undefined ? input.resume_cursors[regionId] : state.resume_cursors[regionId];
    if (position === undefined) continue;
    const created = startObserverCursor({
      cursor_id: regionId,
      snapshot_id: interpretation.snapshot_id,
      query_id: interpretation.query_id,
      region_id: regionId
    });
    cursors.set(regionId, {
      ...created,
      position,
      committed_through: position
    });
  }
  const subjects = new ObservationSubjects(state.resume_subjects);
  let relationRows = state.observed_relations instanceof ObservedRelations ? state.observed_relations
    : state.observed_relations === undefined ? new ObservedRelations() : ObservedRelations.unindexed();
  if (state.observed_relations !== undefined && !(state.observed_relations instanceof ObservedRelations)) {
    for (const row of state.observed_relations) relationRows = relationRows.with(row);
  }
  const observedAt: Record<string, string> = {};
  const sourceFacts = new ObservedSourceFacts(state.source_facts, state.source_fact_bytes);
  const memoryBox = { remaining: state.remaining_memory_bytes, cachedBytes: 0 };
  const sourceCache = new Map<string, SourceObserverPage>();
  let observedInput: ObserveFieldInput = {
    ...input,
    ...(expectedRevision === undefined ? {} : { expected_source_revision: expectedRevision }),
    readers: meterReaders(input.readers, memoryBox, sourceCache, work => input.cost?.add("observe", work))
  };
  let unresolvedGuard = state.observation_gaps?.guards ?? false;
  let missingMeasurement = state.observation_gaps?.measurements ?? false;
  const storedKinds = loadStoredRelationKinds(
    interpretation.program,
    observedInput.readers,
    observedInput.workspace_id,
    state.remaining_exploration,
    observedInput.as_of
  );
  if (storedKinds.charged > 0) {
    input.cost?.add("observe", { native_visits: storedKinds.charged });
    state = Object.freeze({
      ...state,
      remaining_exploration: Math.max(0, state.remaining_exploration - storedKinds.charged)
    });
    observedInput = { ...observedInput,
      repeated_setup_work: (observedInput.repeated_setup_work ?? 0) + storedKinds.charged };
  }
  const programKinds = adjacencyKindsFor(interpretation.program, storedKinds.kinds);
  const predicates = [...new Set([
    ...adjacencyKindsFor(
      interpretation.program,
      storedKinds.kinds,
      programKinds.length === 0 ? [] : routingOverlayKinds(RELATION_ROUTING)
    ),
    ...(interpretation.view.claim_demands ?? []).map((demand) => demand.proposition_kind)
  ])];
  if (pairProgress.hasOpenDemand()) state = reopenAdjacency(state);
  return runObservationRounds({ state, interpretation, input: observedInput, lease, cursors, pairProgress,
    subjects, relationRows, observedAt, sourceFacts, sourceCache, memoryBox, predicates, seedUnitCost,
    storedKindsOpen: storedKinds.open, pairIndex: state.pair_scan_offset, unresolvedGuard, missingMeasurement,
    sourceFamilyUnavailable: false });
}

function admitObservationSetup(interpretation: QueryInterpretation, input: ObserveFieldInput, state: FieldEngineState):
  | Readonly<{ status: "blocked"; state: FieldEngineState }>
  | Readonly<{ status: "ready"; state: FieldEngineState; input: ObserveFieldInput; seedUnitCost: number; expectedRevision?: string }> {
  const runtime = runtimeProgram(interpretation.program);
  if (runtime !== "empty" && runtime !== "epsilon" && state.compiled_automaton === undefined) {
    let compilation;
    try { compilation = programAutomatonCost(runtime); }
    catch (error) {
      if (!(error instanceof ProgramAutomatonResourceError)) throw error;
      return { status: "blocked", state: { ...interruptObservedField(state), memory_exhausted: true } };
    }
    if (compilation.work_units > state.remaining_exploration || compilation.retained_bytes > state.remaining_memory_bytes) {
      const interrupted = compilation.work_units > state.remaining_exploration
        ? interruptAtomicWork({ state, input }, "program_compile", compilation.work_units) : interruptObservedField(state);
      return { status: "blocked", state: { ...interrupted, memory_exhausted: compilation.retained_bytes > state.remaining_memory_bytes } };
    }
    state = { ...state, compiled_automaton: compileProgramAutomaton(runtime), compiled_automaton_bytes: compilation.retained_bytes,
      admitted_allocation_bytes: (state.admitted_allocation_bytes ?? 0) + compilation.retained_bytes,
      remaining_exploration: state.remaining_exploration - compilation.work_units,
      remaining_memory_bytes: state.remaining_memory_bytes - compilation.retained_bytes };
    input.cost?.add("observe", { joins: compilation.work_units });
    input.on_retained_progress?.();
  }
  const seedUnitCost = sourceIdentityObservationWork(input.readers) + seedProgramStates(interpretation.program, state.compiled_automaton).length
    * Math.max(1, interpretation.hypotheses.length) * indexedIdentityWork(state);
  let expectedRevision = input.expected_source_revision;
  if (expectedRevision === undefined && input.readers.snapshotPin !== undefined) {
    if (state.remaining_exploration < SNAPSHOT_PIN_NATIVE_WORK) {
      return { status: "blocked", state: interruptAtomicWork({ state, input }, "snapshot_pin", SNAPSHOT_PIN_NATIVE_WORK) };
    }
    expectedRevision = input.readers.snapshotPin(input.workspace_id).source_revision;
    input.cost?.add("observe", { native_visits: SNAPSHOT_PIN_NATIVE_WORK });
    state = { ...state, remaining_exploration: state.remaining_exploration - SNAPSHOT_PIN_NATIVE_WORK };
    input = { ...input, repeated_setup_work: (input.repeated_setup_work ?? 0) + SNAPSHOT_PIN_NATIVE_WORK };
  }
  if (state.pending_path_effects !== undefined) {
    const beforePathWork = state.remaining_exploration;
    state = resumePathEffects(state, input.on_retained_progress,
      (required, available) => reportAtomicWorkBlock(input, "path_prepare", required, available));
    input.cost?.add("adjacency", { joins: Math.max(0, beforePathWork - state.remaining_exploration) });
    if (state.pending_path_effects !== undefined || state.memory_exhausted) return { status: "blocked", state };
    if (state.last_observer_status === "interrupted") state = { ...state, last_observer_status: "open" };
  }
  return { status: "ready", state, input, seedUnitCost, ...(expectedRevision === undefined ? {} : { expectedRevision }) };
}

function startObservedField(
  interpretation: QueryInterpretation,
  input: ObserveFieldInput,
  residuals: readonly CoverageRegion[]
): FieldEngineState {
  const resumed = input.resume_field;
  if (resumed !== undefined
    && resumed.query_id === interpretation.query_id
    && resumed.snapshot_id === interpretation.snapshot_id
    // Reuse only the identical interpretation and program; the resource-derived
    // delivery envelope is not interpretation identity.
    && stableStringify({ ...resumed.interpretation, view: viewIdentityMaterial(resumed.interpretation.view) })
      === stableStringify({ ...interpretation, view: viewIdentityMaterial(interpretation.view) })
    && !authorizedScopesMismatch(resumed.authorized_scopes, input.authorized_scopes)
    && resumed.observation_workspace_id === input.workspace_id
    && resumed.observation_query_text === input.query_text
    && resumed.observation_as_of === input.as_of
    && resumed.observation_source_revision === input.expected_source_revision) {
    input.on_reused_cost_owner?.(resumed);
    const exploration = Math.max(0, input.budget.work_units - input.budget.finalization_reserve);
    const restored: FieldEngineState = {
      ...resumed,
      interpretation,
      authorized_scopes: input.authorized_scopes,
      budget: input.budget,
      remaining_exploration: exploration,
      remaining_reserve: input.budget.finalization_reserve,
      remaining_memory_bytes: restoredFieldRemainingMemory(resumed, input.budget.memory_bytes),
      binding_contexts: resumed.binding_contexts?.snapshot(),
      memory_exhausted: false,
      last_observer_status: input.payload_expansion === true && resumed.binding.kind === "bound"
        ? resumed.last_observer_status
        : (resumed.last_observer_status === "interrupted" ? "open" : resumed.last_observer_status),
      retention_rejected: undefined
    };
    if (restoredFieldFootprint(resumed) > input.budget.memory_bytes) {
      return { ...interruptObservedField(restored), memory_exhausted: true };
    }
    if (input.payload_expansion === true) return restored;
    if (restored.binding.kind !== "bound" || restored.binding.solver_complete && restored.identity_spool.length === 0) return restored;
    const { binding, ...pending } = restored;
    return bindEngineState({ ...pending, proven_binding: binding });
  }
  input.on_reused_cost_owner?.(undefined);
  return { ...createConditionalField({
    interpretation,
    budget: input.budget,
    residuals,
    authorized_scopes: input.authorized_scopes
  }), observation_workspace_id: input.workspace_id,
    observation_query_text: input.query_text, observation_as_of: input.as_of,
    observation_source_revision: input.expected_source_revision };
}

function cancelledField(state: FieldEngineState): FieldEngineState {
  return applyObserverPage(state, {
    page: {
      schema_version: CONDITIONAL_FIELD_SCHEMA_VERSION,
      query_id: state.query_id,
      snapshot_id: state.snapshot_id,
      cursor: startObserverCursor({
        cursor_id: "cancelled",
        snapshot_id: state.snapshot_id,
        query_id: state.query_id,
        region_id: "seed"
      }),
      observations: [],
      outcome: { schema_version: CONDITIONAL_FIELD_SCHEMA_VERSION, status: "cancelled" },
      open_regions: state.residuals.map((region) => ({ ...region, status: "cancelled" as const }))
    },
    effects: []
  });
}

export function emptyField(
  interpretation: QueryInterpretation,
  input: ObserveFieldInput
): FieldEngineState {
  return createConditionalField({
    interpretation,
    budget: input.budget,
    residuals: openResiduals(false, false, sourceDomainCoverageOf(interpretation, input)),
    authorized_scopes: input.authorized_scopes
  });
}

function sourceDomainCoverageOf(
  interpretation: QueryInterpretation,
  input: ObserveFieldInput
): SourceDomainCoverage {
  return {
    resultKindView: interpretation.view.result_kind_view ?? "mixed",
    hasSourceReader: input.readers.sourceRoots !== undefined,
    hypothesisId: interpretation.hypotheses[0]?.hypothesis_id ?? "h0",
    programBranch: "accepting"
  };
}

function interpretationNeedsGuardWork(interpretation: QueryInterpretation): boolean {
  if (interpretation.source_guard !== undefined ||
    (interpretation.interpretation_proposal?.conditions?.length ?? 0) > 0) return true;
  return collectRelations(interpretation.program).some((relation) =>
    relation.guard.kind === "equality"
    || relation.guard.kind === "authorization"
    || relation.guard.kind === "source_bound_entity"
    || relation.guard.kind === "query_predicate"
    || relation.guard.kind === "interval_relation"
  );
}

function activeLease(interpretation: QueryInterpretation): SnapshotReadLease {
  return {
    schema_version: CONDITIONAL_FIELD_SCHEMA_VERSION,
    lease_id: "recall-lease",
    snapshot_id: interpretation.snapshot_id,
    query_id: interpretation.query_id,
    status: "active"
  };
}
