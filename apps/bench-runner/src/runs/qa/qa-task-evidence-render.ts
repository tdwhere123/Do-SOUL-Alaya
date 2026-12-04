import { normalizeBindingValue, versionedPinKey } from "@do-soul/alaya-core";
import type { SynthesizedComponentSummary, TaskContract, TaskDeliveryReceipt } from "@do-soul/alaya-protocol";
import {
  buildQaAnswerContextReceipt, MAX_PACKED_READER_PASSAGES, packQaBundlesWithinBudget, qaReductionPrefix, resolveQaContextCharCap, sliceQaText
} from "./qa-answer-context.js";
import { buildCoreProofBundles, buildQaCandidateBundles, type QaDependencyVerification } from "./qa-evidence-bundles.js";
import { novelQaPassages, type QaDeliveredCandidate } from "./qa-public-recall.js";

type ReaderTaskContract = Pick<TaskContract, "objective" | "identity_sort" | "premise_goals">;

function clip(text: string, max = 80): string {
  return text.length <= max ? text : `${sliceQaText(text, max - 1)}…`;
}

function compactComponent(component: SynthesizedComponentSummary | null) {
  if (component === null) return undefined;
  return {
    canonical_key: clip(component.canonical_key),
    ...(component.speaker === null ? {} : { speaker: component.speaker }),
    ...(component.state_values.length === 0 ? {} : { state_values: component.state_values.slice(0, 3).map((v) => clip(v)) }),
    ...(component.effective_iso === null ? {} : { effective_iso: component.effective_iso }),
    ...(component.superseded ? { superseded: true } : {}),
    ...(component.numeric_value === null ? {} : { numeric_value: component.numeric_value })
  };
}

function nonEmpty<T>(values: readonly T[] | undefined): readonly T[] | undefined {
  return values !== undefined && values.length > 0 ? values : undefined;
}

function compactRevisions(revisions: NonNullable<TaskDeliveryReceipt["evidence_synthesis"]>["ordered_state_revisions"]) {
  return nonEmpty(revisions.slice(0, 6).map((item) => ({
    effective_iso: item.effective_iso,
    qualification: item.qualification,
    ...(item.superseded ? { superseded: true } : {}),
    ...(item.state_value === null ? {} : { state_value: clip(item.state_value) })
  })));
}

function compactResolutions(resolutions: NonNullable<TaskDeliveryReceipt["evidence_synthesis"]>["intensive_state_resolutions"]) {
  return nonEmpty(resolutions.slice(0, 4).map((item) => {
    const resolved = (item.status === "certified" || item.status === "unique_observed") &&
      (item.maximal_alternatives?.some(({ qualification }) => qualification === "true") ?? true);
    return {
      state_key: item.state_key,
      status: item.status,
      effective_iso: resolved ? item.effective_iso : undefined,
      maximal_alternatives: nonEmpty(item.maximal_alternatives?.map(({ value, qualification }) => ({ value: clip(value), qualification }))),
      ...(resolved && item.numeric_value !== null ? { numeric_value: item.numeric_value } : {}),
      ...(resolved && item.unit !== null ? { unit: item.unit } : {}),
      ...(resolved && item.representative_quote !== null ? { quote: clip(item.representative_quote) } : {})
    };
  }));
}

function hasIndependentEnumerationWitnesses(
  receipt: TaskDeliveryReceipt, observationIds: readonly string[], holderComponents: readonly SynthesizedComponentSummary[]
): boolean {
  const witnesses = new Set(observationIds);
  if (witnesses.size < 2) return false;
  const pinned = new Set<string>();
  const mentions = new Set<string>();
  for (const { observation_id, spans: [mention] } of receipt.operand_pins ?? []) {
    // Core puts the mention first, followed by supporting and temporal spans.
    if (mention === undefined || !witnesses.has(observation_id)) continue;
    pinned.add(observation_id);
    mentions.add(JSON.stringify([versionedPinKey(mention, receipt.workspace_id), mention.start_byte, mention.end_byte]));
    if (mentions.size > 1) return true;
  }
  // A single statement may independently attest the item for several holders.
  const holders = holderComponents.flatMap(({ bindings, observation_ids }) =>
    bindings.holder !== undefined && observation_ids.some((id) => pinned.has(id)) ? [normalizeBindingValue(bindings.holder)] : []);
  return new Set(holders).size > 1;
}

function licensedReduction(contract: ReaderTaskContract, receipt: TaskDeliveryReceipt, closedScope: boolean) {
  const synthesis = receipt.evidence_synthesis;
  if (synthesis === undefined || receipt.semantic_status === "model_conflict") return undefined;
  const { objective, identity_sort: sort, premise_goals: goals } = contract;
  const bounds = receipt.task_answer_bounds;
  const closedEmpty = closedScope && receipt.semantic_status === "certified_complete" && bounds.min === 0 && bounds.max === 0;
  const quotient = sort !== undefined && synthesis.identity_quotient?.sort === sort.kind ? synthesis.identity_quotient : undefined;

  if (objective.kind === "exact_count" || objective.kind === "at_least_k") {
    const informative = receipt.observed_count_bounds.min > 0 || bounds.min > 0 ||
      (bounds.max !== "unbounded" && bounds.max > 0);
    if (closedEmpty || informative || quotient?.witnessed.some(({ observation_ids }) => observation_ids.length > 0)) {
      return { identity_quotient: quotient };
    }
  } else if (objective.kind === "enumerate") {
    const confirmed = synthesis.confirmed_components.filter(({ qualification, observation_ids }) =>
      qualification === "true" && observation_ids.length > 0);
    const groundedComponents = sort === undefined && new Set(confirmed.map(({ canonical_key }) => canonical_key)).size > 1;
    const witnesses = quotient?.witnessed.flatMap(({ observation_ids }) => observation_ids) ??
      (groundedComponents ? confirmed.flatMap(({ observation_ids }) => observation_ids) : []);
    const holderComponents = quotient?.sort === "holder_item_class" ? confirmed : [];
    if (closedEmpty || (closedScope ? witnesses.length > 0 : hasIndependentEnumerationWitnesses(receipt, witnesses, holderComponents))) {
      return { identity_quotient: quotient };
    }
  } else if (objective.kind === "latest") {
    if (synthesis.ordered_state_revisions.some(({ qualification }) => qualification === "true") ||
        synthesis.intensive_state_resolutions.some(({ maximal_alternatives }) =>
          maximal_alternatives?.some(({ qualification }) => qualification === "true"))) {
      const latest = synthesis.latest_active_component;
      return {
        ordered_state_revisions: compactRevisions(synthesis.ordered_state_revisions),
        intensive_state_resolutions: compactResolutions(synthesis.intensive_state_resolutions),
        latest_active_component: latest?.qualification === "true" && !(synthesis.confirmed_components.length === 1 &&
          latest.component_id === synthesis.confirmed_components[0]?.component_id) ? compactComponent(latest) : undefined
      };
    }
  } else {
    return licensedOpenQaReduction(synthesis, goals);
  }
  return undefined;
}

function licensedOpenQaReduction(
  synthesis: NonNullable<TaskDeliveryReceipt["evidence_synthesis"]>, goals: TaskContract["premise_goals"]
) {
  if (goals !== undefined) {
    const join = synthesis.relational_join;
    if (goals.length === 0 || join === null) return undefined;
    const hasEndpointResult = join.goal_pair_day_range !== null || join.goal_pair_day_delta !== null ||
      (join.conditional_endpoint_alternatives?.length ?? 0) > 0;
    // Partial bindings can help answer a relational question, but an ordered endpoint request needs Core's joint proof.
    const hasWitnessedPartial = !goals.some(({ endpoint_order }) => endpoint_order !== undefined) &&
      join.partial_bindings.some(({ status, bindings }) => status === "witnessed" && Object.keys(bindings).length > 0);
    if (hasEndpointResult || join.joined_bindings.length > 0 || hasWitnessedPartial) return { relational_join: join };
    return undefined;
  }
  const sums = nonEmpty(synthesis.extensive_sums);
  const numericSum = synthesis.numeric_component_sum ?? undefined;
  if (sums === undefined && numericSum === undefined) return undefined;
  return { extensive_sums: sums, numeric_component_sum: numericSum };
}

function renderVerifiedReduction(contract: ReaderTaskContract, receipt: TaskDeliveryReceipt): string | undefined {
  const synthesis = receipt.evidence_synthesis;
  if (synthesis === undefined) return undefined;
  const closedScope = receipt.scope_status === "exhausted_under_contract" && receipt.conditional_on_extraction !== true;
  const reduction = licensedReduction(contract, receipt, closedScope);
  if (reduction === undefined) return undefined;
  // Core can qualify premise witnesses independently of the general observation pool.
  if (!closedScope && (receipt.recoverable_observation_ids.length === 0 ||
      (!synthesis.has_any_non_disqualified_evidence && !("relational_join" in reduction)))) return undefined;
  const confirmed = synthesis.confirmed_components.slice(0, 8).map(compactComponent).filter((c) => c !== undefined);
  const disqualified = synthesis.disqualified_mentions.slice(0, 6).map((item) => ({
    canonical_key: clip(item.canonical_key),
    ...(item.speaker === null ? {} : { speaker: item.speaker }),
    reason: item.reason
  }));
  return `Verified Core Evidence Reduction:\n${JSON.stringify({
    scope_status: receipt.scope_status,
    semantic_status: receipt.semantic_status,
    conditional_on_extraction: receipt.conditional_on_extraction ?? !closedScope,
    observed_count_bounds: { min: receipt.observed_count_bounds.min, max: receipt.observed_count_bounds.max },
    task_answer_bounds: receipt.task_answer_bounds,
    target_subject: synthesis.target_subject,
    confirmed_component_count: synthesis.confirmed_component_count,
    confirmed_components: nonEmpty(confirmed),
    disqualified_mentions: nonEmpty(disqualified),
    ...reduction,
    abstention_guard: closedScope ? synthesis.abstention_guard : undefined
  })}`;
}

type ReaderTaskContext = ReturnType<typeof packQaBundlesWithinBudget> & (
  | { readonly withheldReason: string; readonly verifiedReductionBlock?: never; readonly withheldDependencyVerification?: QaDependencyVerification }
  | { readonly verifiedReductionBlock: string; readonly withheldReason?: never; readonly withheldDependencyVerification?: never }
);

export function prepareQaTaskReaderContext(
  contract: ReaderTaskContract, receipt: TaskDeliveryReceipt,
  taskPassages: readonly QaDeliveredCandidate[], navigation: readonly QaDeliveredCandidate[],
  provenance?: Readonly<{
    selectedWitnesses: readonly QaDeliveredCandidate[];
    backgroundPool: readonly QaDeliveredCandidate[];
    bundleDelivery?: ReaderTaskContext["bundleDelivery"];
  }>
): ReaderTaskContext {
  const packOptions = { maxPassages: MAX_PACKED_READER_PASSAGES, allowPartialFallback: false, workspaceId: receipt.workspace_id };
  const pinnedTaskPassages = taskPassages.filter(({ pinned }) => pinned === true);
  const candidates = pinnedTaskPassages.length === 0 ? navigation :
    provenance === undefined ? [...navigation, ...pinnedTaskPassages] :
      [...provenance.selectedWitnesses, ...pinnedTaskPassages, ...provenance.backgroundPool];
  const candidateBundles = buildQaCandidateBundles(candidates, candidates, receipt.workspace_id);
  const fallback = (withheldReason: string, withheldDependencyVerification?: QaDependencyVerification): ReaderTaskContext => {
    const covered = novelQaPassages(navigation, pinnedTaskPassages, receipt.workspace_id).length === 0;
    const packing = covered && provenance?.bundleDelivery !== undefined
      ? { delivered: [...navigation], bundleDelivery: provenance.bundleDelivery }
      : packQaBundlesWithinBudget(covered ? buildQaCandidateBundles(navigation, navigation, receipt.workspace_id) : candidateBundles, packOptions);
    return { ...packing, withheldReason, withheldDependencyVerification };
  };
  const verifiedReductionBlock = renderVerifiedReduction(contract, receipt);
  if (verifiedReductionBlock === undefined) return fallback("no_grounded_reduction");
  if (!receipt.within_wire_budget) return fallback("receipt_outside_wire_budget");

  const maxChars = resolveQaContextCharCap() - qaReductionPrefix(verifiedReductionBlock).length;
  if (maxChars <= 0) return fallback("reduction_exceeds_reader_budget");
  const packing = packQaBundlesWithinBudget([
    ...buildCoreProofBundles(receipt, pinnedTaskPassages, navigation),
    ...candidateBundles
  ], { ...packOptions, maxChars });
  const packed = buildQaAnswerContextReceipt(packing.delivered, verifiedReductionBlock, packing.bundleDelivery);
  if (packed.clipped || !packed.replayVerified) return fallback("reader_context_replay_failed");
  if (!packed.dependencyVerification.allSatisfied ||
      !packing.bundleDelivery.admittedBundles.some(({ authoritative }) => authoritative)) {
    return fallback("operand_pins_missing_from_reader_context", packed.dependencyVerification);
  }
  return { ...packing, verifiedReductionBlock };
}
