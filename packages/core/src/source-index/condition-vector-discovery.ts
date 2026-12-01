import {
  SourceSemanticResourceExhausted, SourceSemanticResourceLedger, canonicalJson, sourceIndexNativeRootKey,
  type QuestionTimePreference, type SourceIndexAcquisitionInput, type SourceIndexAcquisitionResult,
  type SourceIndexQueryRepository, type SourceIndexVectorBinding, type SourceIndexVectorCandidate,
  type SourceIndexVectorRead, type SourceSemanticResourceBudget
} from "@do-soul/alaya-protocol";
import { rankOverflowVectorCandidates, recordOverflowVectorCandidate, type ScoredVectorRoot } from "./question-time-preference.js";
import { maxConditionKeyCosine, type EvidenceDemands } from "./statement-association.js";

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

type DiscoveryInput = Readonly<{
  repository: AcquisitionRepository;
  query: SourceIndexAcquisitionInput;
  demands: Extract<EvidenceDemands, { status: "ready" }>;
  preference?: QuestionTimePreference;
  meter: SourceSemanticResourceLedger;
  retainKey: (candidate: SourceIndexVectorCandidate, cosine: number) => void;
  absorbNativeBytes: (bytes: number) => void;
  refused: (refusal: SourceIndexAcquisitionResult["resource_refusals"][number]) => void;
}>;

/** Supplemental navigation within the same snapshot and budget. Each scan is bounded by the
 * existing attempt and window bounds. Its order and cosines are local to the condition lane. */
export function discoverConditionVectors(input: DiscoveryInput): readonly ConditionVectorRoot[] {
  const { repository, meter } = input;
  const best = new Map<string, ScoredVectorRoot>();
  let binding: SourceIndexVectorBinding | undefined;
  for (const [reader, keyLane] of [[repository.readStatementRelationVectorCandidates, false],
    [repository.readStatementKeyVectorCandidates, true]] as const) {
    if (reader === undefined) continue;
    const shareNum = keyLane ? 1 : 3;
    const shareDen = keyLane ? 2 : 5;
    const scanMeter = new SourceSemanticResourceLedger({
      work_units: Math.floor((meter.work * shareNum) / shareDen),
      memory_bytes: Math.floor((meter.bytes * shareNum) / shareDen)
    });
    try {
      const next = scanStatementVectors({ ...input, meter: scanMeter }, reader.bind(repository), best, binding, keyLane);
      if (next === "changed") return [];
      binding = next;
    } catch (error) {
      if (!(error instanceof SourceSemanticResourceExhausted)) throw error;
      input.refused({ stage: "vector", phase: error.phase });
    } finally {
      meter.charge(scanMeter.spentWork, scanMeter.spentBytes, "statement vector discovery");
    }
  }
  if (binding === undefined || best.size === 0) return [];
  try {
    return rankOverflowVectorCandidates(best, meter).map(row => ({ ...row, binding: binding! }));
  } catch (error) {
    if (!(error instanceof SourceSemanticResourceExhausted)) throw error;
    input.refused({ stage: "vector", phase: error.phase });
    return [];
  }
}

function scanStatementVectors(input: DiscoveryInput, reader: ReadStatementVectors,
  best: Map<string, ScoredVectorRoot>, binding: SourceIndexVectorBinding | undefined,
  keyLane: boolean): SourceIndexVectorBinding | "changed" | undefined {
  const { query, meter, demands } = input;
  const profileId = demands.profile_id ?? (query.vector.status === "available" ? query.vector.profile_id : undefined);
  let remaining = query.allowance.max_vector_windows;
  let cursor: StatementVectorCursor | null = null;
  while (remaining > 0) {
    const page = reader(query.workspace_id, cursor, Math.min(remaining, 128), meter.remaining(), input.preference);
    input.absorbNativeBytes(page.resources.native_bytes);
    meter.charge(page.resources.work, page.resources.memory_bytes, "statement vector page");
    if (page.resource_refusal !== null) input.refused(page.resource_refusal);
    if (page.reason === "active_generation_changed") return "changed";
    if (!("binding" in page.state)) return binding;
    const current = page.state.binding;
    if (binding !== undefined && canonicalJson(binding) !== canonicalJson(current)) return "changed";
    if (profileId !== undefined && current.profile_id !== profileId
      || demands.vectors.some(vector => vector.length !== current.dimensions)) return binding;
    binding = current;
    for (const candidate of page.candidates) {
      const cosine = maxConditionKeyCosine(candidate.embedding, demands.vectors, meter);
      const keyEmbedding = candidate.keyEmbedding;
      const keyCosine = keyEmbedding !== undefined ? maxConditionKeyCosine(keyEmbedding, demands.vectors, meter) : -Infinity;
      const bestCosine = Math.max(cosine, keyCosine);
      const key = sourceIndexNativeRootKey(candidate.source);
      if (bestCosine > 0) recordOverflowVectorCandidate(best, key, candidate, bestCosine, meter);
      if (keyEmbedding !== undefined) {
        input.retainKey({ ...candidate, embedding: keyEmbedding }, bestCosine);
      } else if (keyLane) {
        input.retainKey(candidate, cosine);
      }
    }
    remaining -= page.inspected;
    if (page.reason !== "statement_vector_page_limit" || page.inspected === 0
      || page.cursor === null || page.cursor.after_root_key === cursor?.after_root_key) break;
    cursor = page.cursor;
  }
  return binding;
}
