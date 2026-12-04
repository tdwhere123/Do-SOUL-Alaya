import type { SynthesizedComponentSummary, TaskDeliveryReceipt } from "@do-soul/alaya-protocol";
import {
  buildQaAnswerContextReceipt, packQaBundlesWithinBudget, packQaPassagesWithinBudget, qaReductionPrefix, resolveQaContextCharCap
} from "./qa-answer-context.js";
import { buildCoreProofBundles, buildQaCandidateBundles, type QaDependencyVerification } from "./qa-evidence-bundles.js";
import type { QaDeliveredCandidate } from "./qa-public-recall.js";
import { MAX_PACKED_READER_PASSAGES } from "./qa-witness-curator.js";

function compactComponent(component: SynthesizedComponentSummary | null) {
  if (component === null) return null;
  const {
    canonical_key, qualification, observation_ids, speaker, speaker_basis, state_values, effective_iso,
    recorded_at, resolved_interval, superseded, numeric_value
  } = component;
  return { canonical_key, qualification, observation_ids, speaker, speaker_basis, state_values, effective_iso,
    recorded_at, resolved_interval, superseded, numeric_value };
}

function nonEmpty<T>(values: readonly T[] | undefined): readonly T[] | undefined {
  return values !== undefined && values.length > 0 ? values : undefined;
}

function renderVerifiedReduction(receipt: TaskDeliveryReceipt): string | undefined {
  const synthesis = receipt.evidence_synthesis;
  const closedScope = receipt.scope_status === "exhausted_under_contract" && receipt.conditional_on_extraction !== true;
  if (synthesis === undefined || (!closedScope && !synthesis.has_any_non_disqualified_evidence)) return undefined;
  const hasFormalOpenSynthesis =
    synthesis.confirmed_component_count > 0 || synthesis.disqualified_mentions.length > 0 ||
    synthesis.extensive_sums.length > 0 || synthesis.numeric_component_sum !== null ||
    synthesis.ordered_state_revisions.length > 0 || synthesis.intensive_state_resolutions.length > 0 ||
    synthesis.relational_join !== null || synthesis.identity_quotient !== undefined ||
    synthesis.consecutive_date_deltas.length > 0 || synthesis.span_days_earliest_to_latest !== null;
  if (!closedScope && !hasFormalOpenSynthesis) return undefined;
  if (receipt.recoverable_observation_ids.length === 0 && !hasFormalOpenSynthesis &&
      synthesis.candidate_unknown_component_count === 0 && synthesis.chronological_timeline.length === 0) return undefined;
  if (receipt.recoverable_observation_ids.length === 0 && synthesis.abstention_guard === "abstain_no_mentions") return undefined;

  return `Verified Core Evidence Reduction:\n${JSON.stringify({
    scope_status: receipt.scope_status,
    semantic_status: receipt.semantic_status,
    conditional_on_extraction: receipt.conditional_on_extraction,
    observed_count_bounds: receipt.observed_count_bounds,
    task_answer_bounds: receipt.task_answer_bounds,
    operand_gaps: nonEmpty(receipt.unresolved_residuals),
    target_subject: synthesis.target_subject,
    qualification_basis: synthesis.qualification_basis,
    confirmed_component_count: synthesis.confirmed_component_count,
    candidate_unknown_component_count: synthesis.candidate_unknown_component_count || undefined,
    confirmed_components: nonEmpty(synthesis.confirmed_components.map(compactComponent)),
    candidate_components: nonEmpty(synthesis.candidate_components.map(compactComponent)),
    disqualified_mentions: nonEmpty(synthesis.disqualified_mentions),
    identity_quotient: synthesis.identity_quotient,
    extensive_sums: nonEmpty(synthesis.extensive_sums),
    numeric_component_sum: synthesis.numeric_component_sum ?? undefined,
    ordered_state_revisions: nonEmpty(synthesis.ordered_state_revisions),
    latest_active_component: compactComponent(synthesis.latest_active_component) ?? undefined,
    intensive_state_resolutions: nonEmpty(synthesis.intensive_state_resolutions),
    chronological_timeline: nonEmpty(synthesis.chronological_timeline.map(compactComponent)),
    consecutive_date_deltas: nonEmpty(synthesis.consecutive_date_deltas),
    span_days_earliest_to_latest: synthesis.span_days_earliest_to_latest ?? undefined,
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
