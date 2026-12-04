import type { SynthesizedComponentSummary, TaskDeliveryReceipt } from "@do-soul/alaya-protocol";
import {
  buildQaAnswerContextReceipt, packQaBundlesWithinBudget, packQaPassagesWithinBudget, qaReductionPrefix, resolveQaContextCharCap, sliceQaText
} from "./qa-answer-context.js";
import { buildCoreProofBundles, buildQaCandidateBundles, type QaDependencyVerification } from "./qa-evidence-bundles.js";
import type { QaDeliveredCandidate } from "./qa-public-recall.js";
import { MAX_PACKED_READER_PASSAGES } from "./qa-witness-curator.js";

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

function renderVerifiedReduction(receipt: TaskDeliveryReceipt): string | undefined {
  const synthesis = receipt.evidence_synthesis;
  const closedScope = receipt.scope_status === "exhausted_under_contract" && receipt.conditional_on_extraction !== true;
  if (synthesis === undefined || (!closedScope && !synthesis.has_any_non_disqualified_evidence)) return undefined;
  const quotient = synthesis.identity_quotient;
  const hasGroundedQuotient = quotient !== undefined &&
    (closedScope || quotient.witnessed.length > 0 || quotient.observed_count_range[1] > 0);
  const hasAlgebraicOrRelational =
    synthesis.numeric_component_sum !== null || synthesis.extensive_sums.length > 0 ||
    hasGroundedQuotient || synthesis.relational_join !== null;
  const hasConfirmedState = synthesis.ordered_state_revisions.some(({ qualification }) => qualification === "true") ||
    synthesis.intensive_state_resolutions.some(({ maximal_alternatives }) =>
      maximal_alternatives?.some(({ qualification }) => qualification === "true"));
  const hasGroundedReduction = synthesis.confirmed_component_count > 0 || hasAlgebraicOrRelational || hasConfirmedState;
  if (!closedScope && !hasGroundedReduction) return undefined;
  if (receipt.recoverable_observation_ids.length === 0 && !hasGroundedReduction &&
      synthesis.candidate_unknown_component_count === 0 && synthesis.chronological_timeline.length === 0) return undefined;

  const confirmed = synthesis.confirmed_components.slice(0, 8).map(compactComponent).filter((c) => c !== undefined);
  const disqualified = synthesis.disqualified_mentions.slice(0, 6).map((item) => ({
    canonical_key: clip(item.canonical_key),
    ...(item.speaker === null ? {} : { speaker: item.speaker }),
    reason: item.reason
  }));
  const latest = synthesis.latest_active_component?.qualification === "true" && !(confirmed.length === 1 &&
      synthesis.latest_active_component?.component_id === synthesis.confirmed_components[0]?.component_id)
    ? compactComponent(synthesis.latest_active_component) : undefined;
  const confirmedTimeline = synthesis.confirmed_component_count > 0 &&
    synthesis.chronological_timeline.every(({ qualification }) => qualification === "true");
  const timeline = confirmedTimeline && synthesis.chronological_timeline.length > 1 && synthesis.span_days_earliest_to_latest !== null
    ? synthesis.chronological_timeline.slice(0, 8).map((c) => [clip(c.canonical_key, 48), c.effective_iso])
    : undefined;

  return `Verified Core Evidence Reduction:\n${JSON.stringify({
    scope_status: receipt.scope_status,
    semantic_status: receipt.semantic_status,
    observed_count_bounds: { min: receipt.observed_count_bounds.min, max: receipt.observed_count_bounds.max },
    task_answer_bounds: receipt.task_answer_bounds,
    target_subject: synthesis.target_subject,
    confirmed_component_count: synthesis.confirmed_component_count,
    confirmed_components: nonEmpty(confirmed),
    disqualified_mentions: nonEmpty(disqualified),
    identity_quotient: synthesis.identity_quotient,
    extensive_sums: nonEmpty(synthesis.extensive_sums),
    numeric_component_sum: synthesis.numeric_component_sum ?? undefined,
    ordered_state_revisions: compactRevisions(synthesis.ordered_state_revisions),
    latest_active_component: latest,
    intensive_state_resolutions: compactResolutions(synthesis.intensive_state_resolutions),
    chronological_timeline: timeline,
    span_days_earliest_to_latest: confirmedTimeline ? synthesis.span_days_earliest_to_latest ?? undefined : undefined,
    relational_join: synthesis.relational_join ?? undefined,
    abstention_guard: closedScope || synthesis.abstention_guard === "grounded_evidence_present"
      ? synthesis.abstention_guard : undefined
  })}`;
}

type ReaderTaskContext = ReturnType<typeof packQaBundlesWithinBudget> & (
  | { readonly withheldReason: string; readonly verifiedReductionBlock?: never; readonly withheldDependencyVerification?: QaDependencyVerification }
  | { readonly verifiedReductionBlock: string; readonly withheldReason?: never; readonly withheldDependencyVerification?: never }
);

export function prepareQaTaskReaderContext(
  receipt: TaskDeliveryReceipt, taskPassages: readonly QaDeliveredCandidate[], navigation: readonly QaDeliveredCandidate[]
): ReaderTaskContext {
  const packOptions = { maxPassages: MAX_PACKED_READER_PASSAGES, allowPartialFallback: false };
  const fallback = (withheldReason: string, withheldDependencyVerification?: QaDependencyVerification): ReaderTaskContext => ({
    ...packQaPassagesWithinBudget([navigation], packOptions), withheldReason, withheldDependencyVerification
  });
  const verifiedReductionBlock = renderVerifiedReduction(receipt);
  if (verifiedReductionBlock === undefined) return fallback("no_grounded_reduction");
  if (!receipt.within_wire_budget) return fallback("receipt_outside_wire_budget");

  const maxChars = resolveQaContextCharCap() - qaReductionPrefix(verifiedReductionBlock).length;
  if (maxChars <= 0) return fallback("reduction_exceeds_reader_budget");
  const candidates = [...navigation, ...taskPassages];
  const packing = packQaBundlesWithinBudget([
    ...buildCoreProofBundles(receipt, taskPassages, navigation),
    ...buildQaCandidateBundles(candidates, candidates)
  ], { ...packOptions, maxChars });
  const packed = buildQaAnswerContextReceipt(packing.delivered, verifiedReductionBlock, packing.bundleDelivery);
  if (packed.clipped || !packed.replayVerified) return fallback("reader_context_replay_failed");
  if (!packed.dependencyVerification.allSatisfied ||
      !packing.bundleDelivery.admittedBundles.some(({ authoritative }) => authoritative)) {
    return fallback("operand_pins_missing_from_reader_context", packed.dependencyVerification);
  }
  return { ...packing, verifiedReductionBlock };
}
