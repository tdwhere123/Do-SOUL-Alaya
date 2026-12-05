import {
  SourceSemanticResourceExhausted, SourceSemanticResourceLedger, canonicalJson, sourceIndexNativeRootKey,
  type QuestionTimePreference, type SourceIndexAcquisitionInput, type SourceIndexAcquisitionResult,
  type SourceIndexQueryRepository, type SourceIndexVectorBinding, type SourceIndexVectorCandidate,
  type SourceIndexVectorRead, type SourceSemanticResourceBudget
} from "@do-soul/alaya-protocol";
import { rankOverflowVectorCandidates, recordOverflowVectorCandidate, type ScoredVectorRoot } from "./question-time-preference.js";
import { conditionKeyCosinesPrecomputed, statementVectorNormSq, type EvidenceDemands } from "./statement-association.js";

type StatementVectorCursor = Readonly<{ binding: SourceIndexVectorBinding; after_root_key: string }>;
type StatementVectorCandidate = SourceIndexVectorCandidate & Readonly<{ keyEmbedding?: Float32Array }>;
type StatementVectorRead = Omit<SourceIndexVectorRead, "cursor" | "candidates"> & Readonly<{
  cursor: StatementVectorCursor | null; candidates: readonly StatementVectorCandidate[];
}>;
type ReadStatementVectors = (workspaceId: string, cursor: StatementVectorCursor | null, limit: number,
  budget: SourceSemanticResourceBudget, questionTime?: QuestionTimePreference) => StatementVectorRead;

export type AcquisitionRepository = SourceIndexQueryRepository & Readonly<{
  readStatementRelationVectorCandidates?: ReadStatementVectors;
  readStatementKeyVectorCandidates?: ReadStatementVectors;
}>;

export type ConditionVectorRoot = ScoredVectorRoot & Readonly<{ binding: SourceIndexVectorBinding }>;
export type ConditionVectorDiscovery = Readonly<{
  candidates: readonly ConditionVectorRoot[];
  inspected_windows: number;
  invalid_windows: number;
  completion: SourceIndexAcquisitionResult["vector"]["completion"];
  reason: string | null;
}>;

type DiscoveryInput = Readonly<{
  repository: AcquisitionRepository;
  query: SourceIndexAcquisitionInput;
  demands: Extract<EvidenceDemands, { status: "ready" }>;
  preference?: QuestionTimePreference;
  meter: SourceSemanticResourceLedger;
  retainKey: (candidate: SourceIndexVectorCandidate, cosine: number, conditionScores?: readonly number[]) => void;
  absorbNativeBytes: (bytes: number) => void;
  refused: (refusal: SourceIndexAcquisitionResult["resource_refusals"][number]) => void;
}>;

type DiscoveryScanState = {
  remaining: number;
  inspected: number;
  invalid: number;
  partialFault: SourceIndexVectorRead["reason"];
  unavailableReason: SourceIndexVectorRead["reason"];
  windowLimited: boolean;
};

const REASON_SEVERITY = new Map<string, number>([
  ["active_generation_changed", 70],
  ["selected_profile_mismatch", 60],
  ["statement_vector_query_failed", 50],
  ["native_query_failed", 50],
  ["invalid_vectors", 40],
  ["read_budget", 30],
  ["scoring_budget", 20],
  ["window_limit", 10],
  ["window_page_limit", 10],
  ["statement_vector_page_limit", 10]
]);

const reasonSeverity = (reason: string | null): number => (reason === null ? 0 : REASON_SEVERITY.get(reason) ?? 0);

function recordFault(
  state: DiscoveryScanState,
  kind: "unavailable" | "partial",
  reason: NonNullable<SourceIndexVectorRead["reason"]>
): void {
  if (kind === "unavailable") {
    if (state.unavailableReason === null || reasonSeverity(reason) > reasonSeverity(state.unavailableReason)) {
      state.unavailableReason = reason;
    }
    return;
  }
  if (state.partialFault === null || reasonSeverity(reason) > reasonSeverity(state.partialFault)) {
    state.partialFault = reason;
  }
}

/** Supplemental navigation within the same snapshot and budget. Each scan shares one window
 * allowance across relation and key lanes and preserves completion/invalid outcome accounting. */
export function discoverConditionVectors(input: DiscoveryInput): ConditionVectorDiscovery {
  const { repository, meter } = input;
  const best = new Map<string, ScoredVectorRoot>();
  const state: DiscoveryScanState = {
    remaining: input.query.allowance.max_vector_windows,
    inspected: 0,
    invalid: 0,
    partialFault: null,
    unavailableReason: null,
    windowLimited: false
  };
  let binding: SourceIndexVectorBinding | undefined;
  let ranAnyLane = false;
  for (const [reader, keyLane] of [[repository.readStatementRelationVectorCandidates, false],
    [repository.readStatementKeyVectorCandidates, true]] as const) {
    if (reader === undefined) continue;
    if (state.remaining <= 0) {
      state.windowLimited = true;
      break;
    }
    ranAnyLane = true;
    const shareNum = keyLane ? 1 : 3;
    const shareDen = keyLane ? 2 : 5;
    const scanMeter = new SourceSemanticResourceLedger({
      work_units: Math.floor((meter.work * shareNum) / shareDen),
      memory_bytes: Math.floor((meter.bytes * shareNum) / shareDen)
    });
    try {
      const next = scanStatementVectors({ ...input, meter: scanMeter }, reader.bind(repository), best, binding, keyLane, state);
      if (next === "changed") {
        return {
          candidates: [],
          inspected_windows: state.inspected,
          invalid_windows: state.invalid,
          completion: "unavailable",
          reason: state.unavailableReason ?? "active_generation_changed"
        };
      }
      binding = next;
    } catch (error) {
      if (!(error instanceof SourceSemanticResourceExhausted)) throw error;
      input.refused({ stage: "vector", phase: error.phase });
      recordFault(state, "partial", "scoring_budget");
    } finally {
      meter.charge(scanMeter.spentWork, scanMeter.spentBytes, "statement vector discovery");
    }
  }
  const outcome = (): Pick<ConditionVectorDiscovery, "completion" | "reason"> => {
    if (state.unavailableReason !== null) return { completion: "unavailable", reason: state.unavailableReason };
    if (state.partialFault !== null || state.invalid > 0) {
      return { completion: "partial", reason: state.partialFault ?? "invalid_vectors" };
    }
    if (state.windowLimited) return { completion: "partial", reason: "window_limit" };
    return ranAnyLane ? { completion: "complete", reason: null } : { completion: "not_run", reason: null };
  };
  if (binding === undefined || best.size === 0) {
    return { candidates: [], inspected_windows: state.inspected, invalid_windows: state.invalid, ...outcome() };
  }
  try {
    return {
      candidates: rankOverflowVectorCandidates(best, meter).map(row => ({ ...row, binding: binding! })),
      inspected_windows: state.inspected,
      invalid_windows: state.invalid,
      ...outcome()
    };
  } catch (error) {
    if (!(error instanceof SourceSemanticResourceExhausted)) throw error;
    input.refused({ stage: "vector", phase: error.phase });
    recordFault(state, "partial", "scoring_budget");
    return {
      candidates: [],
      inspected_windows: state.inspected,
      invalid_windows: state.invalid,
      ...outcome()
    };
  }
}

export function applyConditionDiscoveryOutcome(
  discovery: ConditionVectorDiscovery,
  vectorState: SourceIndexAcquisitionResult["vector"]
): Readonly<{ vector: SourceIndexAcquisitionResult["vector"]; limited: boolean }> {
  if (discovery.completion === "not_run") {
    return { vector: vectorState, limited: false };
  }
  const nativeDidNotRun = vectorState.completion === "not_run" || vectorState.validation !== "validated";
  const invalidWindows = vectorState.invalid_windows + discovery.invalid_windows;
  const inspectedWindows = nativeDidNotRun
    ? vectorState.inspected_windows + discovery.inspected_windows
    : vectorState.inspected_windows;
  const discoveryDegraded = discovery.completion === "partial" || discovery.completion === "unavailable" || discovery.invalid_windows > 0;
  const discoveryReason = discovery.reason ?? (discovery.invalid_windows > 0 ? "invalid_vectors" : null);
  let completion = vectorState.completion;
  let reason = vectorState.reason;
  if (discoveryDegraded) {
    if (completion === "complete" || completion === "not_run") {
      completion = "partial";
      reason = discoveryReason ?? reason;
    } else if (completion === "partial" && discoveryReason !== null && (reason === null || reasonSeverity(discoveryReason) > reasonSeverity(reason))) {
      reason = discoveryReason;
    } else if (completion === "unavailable" && discoveryReason !== null
      && (reason === null || (discovery.completion === "unavailable" && reasonSeverity(discoveryReason) > reasonSeverity(reason)))) {
      reason = discoveryReason;
    }
  }
  return {
    vector: {
      ...vectorState,
      completion,
      reason,
      inspected_windows: inspectedWindows,
      invalid_windows: invalidWindows
    },
    limited: discoveryDegraded
  };
}

function scanStatementVectors(input: DiscoveryInput, reader: ReadStatementVectors,
  best: Map<string, ScoredVectorRoot>, binding: SourceIndexVectorBinding | undefined,
  keyLane: boolean, state: DiscoveryScanState): SourceIndexVectorBinding | "changed" | undefined {
  const { query, meter, demands } = input;
  const demandNormSqs = Float64Array.from(demands.vectors, statementVectorNormSq);
  const profileId = demands.profile_id ?? (query.vector.status === "available" ? query.vector.profile_id : undefined);
  let cursor: StatementVectorCursor | null = null;
  while (state.remaining > 0) {
    const page = reader(query.workspace_id, cursor, Math.min(state.remaining, 128), meter.remaining(), input.preference);
    input.absorbNativeBytes(page.resources.native_bytes);
    meter.charge(page.resources.work, page.resources.memory_bytes, "statement vector page");
    if (page.resource_refusal !== null) input.refused(page.resource_refusal);
    state.remaining = Math.max(0, state.remaining - page.inspected);
    state.inspected += page.inspected;
    state.invalid += page.invalid;
    if (page.invalid > 0) recordFault(state, "partial", "invalid_vectors");
    if (page.completion === "unavailable") {
      recordFault(state, "unavailable", page.reason ?? "statement_vector_query_failed");
    } else if (page.completion === "partial") {
      if (page.reason === "window_limit") {
        state.windowLimited = true;
      } else if (page.reason !== "statement_vector_page_limit") {
        recordFault(state, "partial", page.reason ?? (page.invalid > 0 ? "invalid_vectors" : "read_budget"));
      }
    }
    if (page.reason === "active_generation_changed") {
      recordFault(state, "unavailable", "active_generation_changed");
      return "changed";
    }
    if (!("binding" in page.state)) return binding;
    const current = page.state.binding;
    if (binding !== undefined && canonicalJson(binding) !== canonicalJson(current)) {
      recordFault(state, "unavailable", "active_generation_changed");
      return "changed";
    }
    if (profileId !== undefined && current.profile_id !== profileId
      || demands.vectors.some(vector => vector.length !== current.dimensions)) {
      recordFault(state, "unavailable", "selected_profile_mismatch");
      return binding;
    }
    binding = current;
    for (const candidate of page.candidates) {
      const relScores = conditionKeyCosinesPrecomputed(candidate.embedding, demands.vectors, demandNormSqs, meter);
      const keyEmbedding = candidate.keyEmbedding;
      const keyScores = keyEmbedding !== undefined
        ? conditionKeyCosinesPrecomputed(keyEmbedding, demands.vectors, demandNormSqs, meter)
        : undefined;
      const conditionScores = keyScores === undefined
        ? relScores
        : relScores.map((rel, index) => Math.max(rel, keyScores[index]!));
      let bestCosine = -Infinity;
      for (const score of conditionScores) if (score > bestCosine) bestCosine = score;
      const key = sourceIndexNativeRootKey(candidate.source);
      if (bestCosine > 0) recordOverflowVectorCandidate(best, key, candidate, bestCosine, meter);
      if (keyEmbedding !== undefined) {
        input.retainKey({ ...candidate, embedding: keyEmbedding }, bestCosine, conditionScores);
      } else if (keyLane) {
        input.retainKey(candidate, bestCosine, relScores);
      }
    }
    const hasMorePages = page.reason === "statement_vector_page_limit" && page.inspected > 0
      && page.cursor !== null && page.cursor.after_root_key !== cursor?.after_root_key;
    if (!hasMorePages) break;
    if (state.remaining <= 0) {
      state.windowLimited = true;
      break;
    }
    cursor = page.cursor;
  }
  return binding;
}
