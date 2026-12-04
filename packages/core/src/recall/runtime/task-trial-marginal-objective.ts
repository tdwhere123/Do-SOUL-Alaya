import { canonicalJson, type TaskDeliveryReceipt } from "@do-soul/alaya-protocol";

/** Compare only evidence recovered from the decoded deliveries. */
export function trialPreservesOrImprovesIncumbent(trial: TaskDeliveryReceipt, incumbent: TaskDeliveryReceipt): boolean {
  const complete = trial.semantic_status === "certified_complete";
  const incumbentComplete = incumbent.semantic_status === "certified_complete";
  const exhausted = trial.scope_status === "exhausted_under_contract";
  const incumbentExhausted = incumbent.scope_status === "exhausted_under_contract";
  const trialBounds = trial.observed_count_bounds;
  const incumbentBounds = incumbent.observed_count_bounds;
  if ((incumbentComplete && !complete) || (incumbentExhausted && !exhausted) ||
      trialBounds.min < incumbentBounds.min) return false;
  if ((complete && !incumbentComplete) || (exhausted && !incumbentExhausted) ||
      (trialBounds.min > incumbentBounds.min && trialBounds.max >= incumbentBounds.max)) return true;
  const observations = new Set(trial.recoverable_observation_ids);
  const edges = new Set(trial.recoverable_edge_ids);
  return incumbent.recoverable_observation_ids.every((id) => observations.has(id)) &&
    incumbent.recoverable_edge_ids.every((id) => edges.has(id)) &&
    preservesSynthesizedOperands(trial, incumbent);
}

function preservesSynthesizedOperands(trial: TaskDeliveryReceipt, incumbent: TaskDeliveryReceipt): boolean {
  const qualifiedRevisions = (receipt: TaskDeliveryReceipt) => (receipt.evidence_synthesis?.ordered_state_revisions ?? [])
    .filter((revision) => revision.qualification === "true").map((revision) => revision.observation_id);
  const joinedBindings = (receipt: TaskDeliveryReceipt) =>
    (receipt.evidence_synthesis?.relational_join?.joined_bindings ?? []).map((binding) => canonicalJson(binding));
  const trialRevisions = new Set(qualifiedRevisions(trial));
  const trialBindings = new Set(joinedBindings(trial));
  return qualifiedRevisions(incumbent).every((id) => trialRevisions.has(id)) &&
    joinedBindings(incumbent).every((binding) => trialBindings.has(binding));
}
