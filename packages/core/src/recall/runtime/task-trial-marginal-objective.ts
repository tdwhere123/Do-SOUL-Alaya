import { canonicalJson, type RecallTaskEvidenceContext, type TaskDeliveryReceipt } from "@do-soul/alaya-protocol";
import { computeCorpusTokenStats, directoryQueryTokens, scoreQueryMatch, tokenizeNeutral } from "../observation/task-gap-routing.js";
import type { PoolSlot } from "./task-pinned-hydration.js";

/** Compare only evidence recovered from the decoded deliveries. */
export function trialPreservesOrImprovesIncumbent(trial: TaskDeliveryReceipt, incumbent: TaskDeliveryReceipt): boolean {
  const complete = trial.semantic_status === "certified_complete";
  const incumbentComplete = incumbent.semantic_status === "certified_complete";
  const exhausted = trial.scope_status === "exhausted_under_contract";
  const incumbentExhausted = incumbent.scope_status === "exhausted_under_contract";
  const lowerDelta = trial.observed_count_bounds.min - incumbent.observed_count_bounds.min;
  const observationDelta = trial.recoverable_observation_ids.length - incumbent.recoverable_observation_ids.length;
  const edgeDelta = trial.recoverable_edge_ids.length - incumbent.recoverable_edge_ids.length;
  if ((complete && !incumbentComplete) || (exhausted && !incumbentExhausted) || lowerDelta > 0 ||
      (observationDelta > 0 && edgeDelta >= 0)) return true;
  if ((incumbentComplete && !complete) || (incumbentExhausted && !exhausted) ||
      lowerDelta < 0 || observationDelta < 0 || edgeDelta < 0) return false;
  return preservesSynthesizedOperands(trial, incumbent);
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

export function taskDistinctionMatcher(
  task: Pick<RecallTaskEvidenceContext, "contract" | "bridge_hints">, queryText: string, pool: ReadonlyMap<string, PoolSlot>,
  anchorTokens: readonly string[] = []
): (slot: PoolSlot) => boolean {
  const query = [...new Set([...directoryQueryTokens(task.contract, task.bridge_hints), ...tokenizeNeutral(queryText), ...anchorTokens])];
  const stats = computeCorpusTokenStats([...pool.values()].map((slot) => slotTexts(slot).join("\n")));
  return (slot) => scoreQueryMatch(new Set(slotTexts(slot).flatMap(tokenizeNeutral)), query, stats, "task_distinction").hasDistinctive;
}

function slotTexts(slot: PoolSlot): string[] {
  return [slot.preview, ...(slot.extra_fragments ?? []).map(({ text }) => text)];
}

export function promoteDistinctiveAdjacency(
  task: RecallTaskEvidenceContext, queryText: string, pool: ReadonlyMap<string, PoolSlot>,
  incumbent: TaskDeliveryReceipt, continuityRoots: ReadonlySet<string>, anchorRoot: string, addedRoots: readonly string[]
): Set<string> {
  const recoverable = new Set(incumbent.recoverable_observation_ids);
  const anchors = task.observations.filter((observation) => recoverable.has(observation.observation_id));
  const anchorTokens = anchors.flatMap(({ canonical_key, verbatim_text }) => tokenizeNeutral(`${canonical_key ?? ""} ${verbatim_text}`));
  const matches = taskDistinctionMatcher({ contract: task.contract }, queryText, pool, anchorTokens);
  const roots = new Set(continuityRoots);
  if (anchors.some(({ root_id }) => root_id === anchorRoot)) roots.add(anchorRoot);
  const supported = addedRoots.filter((root) => {
    const slot = pool.get(root);
    return slot !== undefined && matches(slot);
  });
  for (const root of supported.slice(0, 4)) roots.add(root);
  return roots;
}
