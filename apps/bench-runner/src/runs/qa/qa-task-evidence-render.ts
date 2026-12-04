import { computeExposureSlicePin } from "@do-soul/alaya-core";
import type { PhysicalByteInterval, SynthesizedComponentSummary, TaskDeliveryReceipt } from "@do-soul/alaya-protocol";
import {
  buildQaAnswerContextReceipt, packQaPassagesWithinBudget, qaReductionPrefix, resolveQaContextCharCap,
  type QaContextExposure
} from "./qa-answer-context.js";
import type { QaDeliveredCandidate } from "./qa-public-recall.js";
import { MAX_READER_PASSAGES } from "./qa-witness-curator.js";

function compactComponent(component: SynthesizedComponentSummary | null) {
  if (component === null) return null;
  const {
    canonical_key, qualification, observation_ids, speaker, speaker_basis, state_values, effective_iso,
    recorded_at, resolved_interval, superseded, numeric_value
  } = component;
  return { canonical_key, qualification, observation_ids, speaker, speaker_basis, state_values, effective_iso,
    recorded_at, resolved_interval, superseded, numeric_value };
}

function renderVerifiedReduction(receipt: TaskDeliveryReceipt): string | undefined {
  const synthesis = receipt.evidence_synthesis;
  if (synthesis === undefined || (receipt.recoverable_observation_ids.length === 0 &&
      synthesis.confirmed_component_count === 0 && synthesis.candidate_unknown_component_count === 0 &&
      synthesis.disqualified_mentions.length === 0 && synthesis.extensive_sums.length === 0 &&
      synthesis.ordered_state_revisions.length === 0 && synthesis.chronological_timeline.length === 0 &&
      synthesis.relational_join === null)) return undefined;
  if (receipt.recoverable_observation_ids.length === 0 && synthesis.abstention_guard === "abstain_no_mentions") return undefined;

  return `Verified Core Evidence Reduction:\n${JSON.stringify({
    scope_status: receipt.scope_status,
    semantic_status: receipt.semantic_status,
    conditional_on_extraction: receipt.conditional_on_extraction,
    observed_count_bounds: receipt.observed_count_bounds,
    task_answer_bounds: receipt.task_answer_bounds,
    operand_gaps: receipt.unresolved_residuals,
    target_subject: synthesis.target_subject,
    qualification_basis: synthesis.qualification_basis,
    confirmed_component_count: synthesis.confirmed_component_count,
    candidate_unknown_component_count: synthesis.candidate_unknown_component_count,
    confirmed_components: synthesis.confirmed_components.map(compactComponent),
    candidate_components: synthesis.candidate_components.map(compactComponent),
    disqualified_mentions: synthesis.disqualified_mentions,
    identity_quotient: synthesis.identity_quotient,
    extensive_sums: synthesis.extensive_sums,
    numeric_component_sum: synthesis.numeric_component_sum,
    ordered_state_revisions: synthesis.ordered_state_revisions,
    latest_active_component: compactComponent(synthesis.latest_active_component),
    intensive_state_resolutions: synthesis.intensive_state_resolutions,
    chronological_timeline: synthesis.chronological_timeline.map(compactComponent),
    consecutive_date_deltas: synthesis.consecutive_date_deltas,
    span_days_earliest_to_latest: synthesis.span_days_earliest_to_latest,
    relational_join: synthesis.relational_join,
    abstention_guard: synthesis.abstention_guard
  })}`;
}

function exposesOperand(
  exposures: readonly QaContextExposure[], operand: PhysicalByteInterval, workspaceId: string
): boolean {
  // Receipt operands are physical intervals. Their containing public exposure can have wider bounds.
  return exposures.some((exposure) => exposure.pinned && exposure.byteSpans.some(([start, end], index) =>
    start <= operand.start_byte && end >= operand.end_byte &&
    exposure.slicePins[index] === computeExposureSlicePin({
      ...operand, workspace_id: operand.workspace_id ?? workspaceId, start_byte: start, end_byte: end
    })));
}

function operandsSurvivedPacking(receipt: TaskDeliveryReceipt, exposures: readonly QaContextExposure[]): boolean {
  const hasPins = (spans: readonly PhysicalByteInterval[] | undefined) =>
    spans !== undefined && spans.length > 0 && spans.every((span) => exposesOperand(exposures, span, receipt.workspace_id));
  const byObservation = new Map(receipt.operand_pins?.map((pin) => [pin.observation_id, pin.spans]));
  const byEdge = new Map(receipt.edge_pins?.map((pin) => [pin.edge_id, pin.spans]));
  return receipt.recoverable_observation_ids.every((id) => hasPins(byObservation.get(id))) &&
    receipt.recoverable_edge_ids.every((id) => hasPins(byEdge.get(id)));
}

type ReaderTaskContext =
  | { readonly delivered: readonly QaDeliveredCandidate[]; readonly withheldReason: string; readonly verifiedReductionBlock?: never }
  | { readonly delivered: readonly QaDeliveredCandidate[]; readonly verifiedReductionBlock: string; readonly withheldReason?: never };

export function prepareQaTaskReaderContext(
  receipt: TaskDeliveryReceipt, taskPassages: readonly QaDeliveredCandidate[], navigation: readonly QaDeliveredCandidate[]
): ReaderTaskContext {
  const packOptions = { maxPassages: MAX_READER_PASSAGES, allowFirstOverBudget: false };
  const fallback = (withheldReason: string): ReaderTaskContext => ({
    delivered: packQaPassagesWithinBudget([navigation], packOptions), withheldReason
  });
  const verifiedReductionBlock = renderVerifiedReduction(receipt);
  if (verifiedReductionBlock === undefined) return fallback("no_grounded_reduction");
  if (!receipt.within_wire_budget) return fallback("receipt_outside_wire_budget");

  const maxChars = resolveQaContextCharCap() - qaReductionPrefix(verifiedReductionBlock).length;
  if (maxChars <= 0) return fallback("reduction_exceeds_reader_budget");
  const delivered = packQaPassagesWithinBudget([taskPassages, navigation], { ...packOptions, maxChars });
  const packed = buildQaAnswerContextReceipt(delivered, verifiedReductionBlock);
  if (packed.clipped || !packed.replayVerified) return fallback("reader_context_replay_failed");
  if (!operandsSurvivedPacking(receipt, packed.exposures)) return fallback("operand_pins_missing_from_reader_context");
  return { delivered, verifiedReductionBlock };
}
