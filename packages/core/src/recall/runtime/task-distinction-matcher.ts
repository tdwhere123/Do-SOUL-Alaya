import {
  SourceSemanticResourceExhausted, SourceSemanticResourceLedger,
  type GapLegalAction, type RecallTaskEvidenceContext, type TaskDeliveryReceipt
} from "@do-soul/alaya-protocol";
import { stripTurnSpeakerHeaders } from "../observation/span-catalog.js";
import {
  computeCorpusTokenStats, directoryQueryTokens, hintDirectoryTokens, isTaskDistinctionToken, MAX_DIRECTORY_QUERY_TOKENS,
  scoreQueryMatch, tokenizeNeutral, tokensMorphologicallyClose
} from "../observation/task-gap-routing.js";
import { RecallEnvelopeFraming } from "./recall-envelope-framing.js";
import type { ConditionalFieldRecallRequest } from "./recall-service-runner-types.js";
import type { RequestCostLedger } from "./request-cost-ledger.js";
import { availableLoopWork, remainingLoopMemoryBytes, type PoolSlot } from "./task-pinned-hydration.js";

export function withTaskDistinctionMatcher<T>(
  task: Pick<RecallTaskEvidenceContext, "contract" | "bridge_hints">, queryText: string, pool: ReadonlyMap<string, PoolSlot>,
  meter: SourceSemanticResourceLedger, select: (matches: (slot: PoolSlot) => boolean) => T, anchors: readonly string[] = []
): T {
  const before = meter.bytes;
  try {
    let corpusBytes = 0;
    let fragments = 0;
    for (const slot of pool.values()) {
      corpusBytes += Buffer.byteLength(slot.preview, "utf8");
      for (const extra of slot.extra_fragments ?? []) {
        corpusBytes += Buffer.byteLength(extra.text, "utf8");
        fragments++;
      }
    }
    const frames = pool.size + fragments;
    meter.charge(1 + frames + RecallEnvelopeFraming.workForBytes(4 * corpusBytes), 64 + 96 * frames + 8 * corpusBytes,
      "discovery distinctive corpus scan");
    const { contract, bridge_hints } = task;
    const queryBytes = Buffer.byteLength(queryText, "utf8") + Buffer.byteLength(contract.target_subject ?? "", "utf8")
      + utf8TextBytes(anchors) + utf8TextBytes(contract.query_tokens ?? [])
      + (contract.premise_goals ?? []).reduce((sum, goal) => sum + utf8TextBytes(goal.focus_tokens ?? []), 0)
      + (bridge_hints ?? []).reduce((sum, hint) => sum + Buffer.byteLength(hint.query_hint, "utf8") + utf8TextBytes(hint.bridge_tokens), 0);
    meter.charge(1 + RecallEnvelopeFraming.workForBytes(4 * queryBytes), 64 + 8 * queryBytes, "discovery distinctive query scan");
    const contractTokens = directoryQueryTokens(contract);
    const explicitQuery = [...new Set([...contractTokens, ...tokenizeNeutral(queryText)])].filter(isTaskDistinctionToken);
    const hintTokens = hintDirectoryTokens(bridge_hints).flatMap(tokenizeNeutral);
    const directoryTokens = [...new Set([...contractTokens, ...hintTokens])].slice(0, MAX_DIRECTORY_QUERY_TOKENS);
    const query = [...new Set([...directoryTokens, ...explicitQuery, ...anchors.flatMap(tokenizeNeutral)])];
    const stats = computeCorpusTokenStats([...pool.values()].map((slot) => slotTexts(slot).join("\n")));
    return select((slot) => {
      const texts = slotTexts(slot);
      const bytes = utf8TextBytes(texts);
      const scratch = meter.bytes;
      try {
        meter.charge(texts.length + RecallEnvelopeFraming.workForBytes(bytes * Math.max(4, query.length)),
          64 + 8 * bytes, "discovery distinctive slice match");
        const bodyTokens = new Set(texts.flatMap((text) => tokenizeNeutral(stripTurnSpeakerHeaders(text))));
        if (scoreQueryMatch(bodyTokens, query, stats, "task_distinction").hasDistinctive) return true;
        // A focused page can make an explicit question topic common across the pool.
        const saturated = (token: string) => (stats.df.get(token) ?? 0) * 2 >= stats.n;
        return [...bodyTokens].some((token) => isTaskDistinctionToken(token) && explicitQuery.some((queryToken) =>
          (saturated(queryToken) || saturated(token)) && tokensMorphologicallyClose(queryToken, token)));
      } finally {
        meter.bytes = scratch;
      }
    });
  } finally {
    meter.bytes = before;
  }
}

function utf8TextBytes(texts: readonly string[]): number {
  return texts.reduce((sum, text) => sum + Buffer.byteLength(text, "utf8"), 0);
}

function slotTexts(slot: PoolSlot): string[] {
  return [slot.preview, ...(slot.extra_fragments ?? []).map(({ text }) => text)];
}

export function prepareTaskContinuity(params: Readonly<{
  input: ConditionalFieldRecallRequest; task: RecallTaskEvidenceContext; pool: ReadonlyMap<string, PoolSlot>;
  incumbent: TaskDeliveryReceipt; continuityRoots: Set<string>; action: GapLegalAction; addedRoots: readonly string[];
  cost: RequestCostLedger; finalizationReserve: number; releasedPreLoopNativeBytes: number;
}>): Readonly<{ roots: Set<string>; spentWork: number }> {
  const { action, continuityRoots, addedRoots, input, cost } = params;
  if (action.kind === "open_directory_entry") return { roots: new Set([...continuityRoots, ...addedRoots]), spentWork: 0 };
  if (action.kind !== "adjacent_turns") return { roots: continuityRoots, spentWork: 0 };
  const meter = new SourceSemanticResourceLedger({
    work_units: availableLoopWork(input, cost, params.finalizationReserve),
    memory_bytes: remainingLoopMemoryBytes(input, cost, params.releasedPreLoopNativeBytes)
  });
  const roots = promoteDistinctiveAdjacency(params.task, input.query_text, params.pool, params.incumbent, continuityRoots,
    action.root_id, addedRoots, meter);
  cost.add("index", { budget_work: meter.spentWork, charged_retained_bytes: meter.spentBytes });
  cost.addFieldBudgetWork(meter.spentWork);
  return { roots, spentWork: meter.spentWork };
}

export function promoteDistinctiveAdjacency(
  task: RecallTaskEvidenceContext, queryText: string, pool: ReadonlyMap<string, PoolSlot>,
  incumbent: TaskDeliveryReceipt, continuityRoots: ReadonlySet<string>, anchorRoot: string, addedRoots: readonly string[],
  meter: SourceSemanticResourceLedger
): Set<string> {
  const recoverable = new Set(incumbent.recoverable_observation_ids);
  const anchors = task.observations.filter((observation) => recoverable.has(observation.observation_id));
  const roots = new Set(continuityRoots);
  if (anchors.some(({ root_id }) => root_id === anchorRoot)) roots.add(anchorRoot);
  if (addedRoots.length === 0) return roots;
  try {
    const anchorTexts = anchors.flatMap(({ canonical_key, verbatim_text }) => [canonical_key ?? "", verbatim_text]);
    const supported = withTaskDistinctionMatcher({ contract: task.contract }, queryText, pool, meter, (matches) => {
      const selected: string[] = [];
      for (const root of addedRoots) {
        const slot = pool.get(root);
        if (slot !== undefined && matches(slot)) selected.push(root);
        if (selected.length === 4) break;
      }
      return selected;
    }, anchorTexts);
    for (const root of supported) roots.add(root);
  } catch (error) {
    if (!(error instanceof SourceSemanticResourceExhausted)) throw error;
  }
  return roots;
}
