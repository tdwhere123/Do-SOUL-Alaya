import {
  SourceIndexProfileSchema, SourceSemanticResourceExhausted, SourceSemanticResourceLedger, canonicalJson, sourceIndexProfileId,
  sourceIndexNativeRootKey, type FieldContractSha256, type SourceIndexAcquisitionInput, type SourceIndexAcquisitionResult,
  type SourceIndexQueryRepository, type SourceIndexQueryResources, type SourceIndexVectorBinding, type SourceIndexVectorCandidate,
  type SourceIndexVectorCursor, type SourceSemanticResourceBudget
} from "@do-soul/alaya-protocol";
import { createValidatedCosineBatchScorer, isFiniteNonzeroVector } from "../embedding-recall/helpers.js";
import { acquisitionQueryBindingCost, acquisitionQueryVectorNormCost, VECTOR_COST } from "./acquisition-prices.js";
import { rankOverflowVectorCandidates, recordOverflowVectorCandidate, type ScoredVectorRoot as ScoredRoot } from "./question-time-preference.js";
import type { SourceIndexAcquisitionFact } from "./acquisition-observation.js";
import { ACQUISITION_CHANNEL_NOT_REQUESTED, type SourceAcquisitionChannelControl } from "./source-index-query-preparation.js";

type QueryResourceRefusal = SourceIndexAcquisitionResult["resource_refusals"][number];

/** Holds the original query-vector receipt and its inspected window order. */
export class NativeVectorScan {
  private queryVector: Float32Array | null = null;
  private scoreVector: ((right: Float32Array) => number | null) | null = null;
  private overflowExhausted = false;
  vectorBinding: SourceIndexVectorBinding | null = null;
  vectorCandidates: readonly ScoredRoot[] = [];
  rawVectorCandidates: readonly ScoredRoot[] = [];
  statementVectorCandidates: readonly ScoredRoot[] = [];
  vector: SourceIndexAcquisitionResult["vector"];
  listingMeter?: SourceSemanticResourceLedger;
  refused = false;

  constructor(private readonly repository: SourceIndexQueryRepository, private readonly sha256: FieldContractSha256,
    private readonly input: SourceIndexAcquisitionInput, private readonly control: SourceAcquisitionChannelControl | undefined,
    private readonly grouped: boolean, private meter: SourceSemanticResourceLedger,
    private readonly observe: (kind: SourceIndexAcquisitionFact["kind"], capture: () => SourceIndexAcquisitionFact) => void,
    private readonly resourceRefusals: QueryResourceRefusal[], private readonly native: (resources: SourceIndexQueryResources) => void,
    private readonly onStatement?: (candidate: SourceIndexVectorCandidate, cosine: number) => void) {
    const vector = input.vector;
    // Keep the supplied preparation metadata even when input validation cannot be funded.
    this.vector = { completion: "not_run", state: null, reason: "validation_not_run", inspected_windows: 0,
      invalid_windows: 0, ranking: "exact_over_inspected_subset",
      validation: vector.status === "available" ? "not_run" : "not_applicable",
      input: vector.status === "available" ? { status: "available", profile_id: vector.profile_id,
        input_digest: vector.input_digest } : { status: "unavailable", reason: vector.reason } };
  }

  scanWithBudget(budget?: SourceSemanticResourceBudget): void {
    if (budget === undefined) { this.scan(); return; }
    const parent = this.meter, child = new SourceSemanticResourceLedger(budget);
    this.meter = child;
    try { this.scan(); }
    finally {
      this.meter = parent;
      parent.charge(child.spentWork, child.spentBytes, "request-funded source vector scan");
    }
  }

  queryCosine(embedding: Float32Array): number | null {
    if (this.scoreVector === null) return null;
    this.meter.charge(VECTOR_COST.validation_per_dimension * embedding.length, 0, "source statement query cosine");
    return this.scoreVector?.(embedding) ?? null;
  }

  private absorb(resources: SourceIndexQueryResources): void {
    this.native(resources);
    this.meter.charge(resources.work, resources.memory_bytes, "source index bounded native vector phase");
  }

  prepare(navigationDigest: string): void {
    const vector = this.input.vector;
    if (this.control === "lexical") {
      this.vector = { completion: "not_run", state: null, reason: ACQUISITION_CHANNEL_NOT_REQUESTED,
        inspected_windows: 0, invalid_windows: 0, ranking: "exact_over_inspected_subset", validation: "not_applicable",
        input: { status: "unavailable", reason: ACQUISITION_CHANNEL_NOT_REQUESTED } };
      return;
    }
    if (vector.status === "unavailable") {
      this.meter.retain(vector.reason);
      this.vector = { ...this.vector, completion: "unavailable", reason: vector.reason };
      return;
    }
    this.meter.retain(vector.profile, "source query profile");
    const parsed = SourceIndexProfileSchema.safeParse(vector.profile);
    if (!parsed.success) { this.unavailableVector("invalid_profile"); return; }
    const binding = acquisitionQueryBindingCost();
    this.meter.charge(binding.work_units, binding.memory_bytes, "source query binding");
    if (sourceIndexProfileId(parsed.data, this.sha256) !== vector.profile_id) {
      this.unavailableVector("profile_binding_mismatch"); return;
    }
    if (vector.input_digest !== navigationDigest) { this.unavailableVector("input_binding_mismatch"); return; }
    const dimensions = parsed.data.dimensions;
    const capture = acquisitionQueryVectorNormCost(dimensions);
    this.meter.charge(capture.work_units, capture.memory_bytes, "source query vector capture, validation and norm");
    if (!(vector.embedding instanceof Float32Array) || vector.embedding.length !== dimensions || !isFiniteNonzeroVector(vector.embedding)) {
      this.unavailableVector("invalid_query_vector"); return;
    }
    this.queryVector = new Float32Array(vector.embedding);
    this.scoreVector = createValidatedCosineBatchScorer(this.queryVector);
    this.vector = { ...this.vector, reason: null, validation: "validated" };
  }

  private unavailableVector(reason: string): void {
    this.vector = { ...this.vector, completion: "unavailable", reason, validation: "invalid" };
  }

  private scan(): void {
    if (this.queryVector === null) return;
    const best = new Map<string, ScoredRoot>();
    const trackOverflow = this.listingMeter !== undefined;
    const bestRaw = trackOverflow ? new Map<string, ScoredRoot>() : undefined;
    const bestStatement = trackOverflow ? new Map<string, ScoredRoot>() : undefined;
    let cursor: SourceIndexVectorCursor | null = null, remaining = this.input.allowance.max_vector_windows;
    if (remaining === 0) { this.vector = { ...this.vector, completion: "partial", reason: "window_limit" }; return; }
    try {
      while (remaining > 0) {
        const page = this.repository.readVectorCandidates(this.input.workspace_id, cursor,
          Math.min(128, remaining), this.meter.remaining());
        const previousState = this.vector.state;
        this.vector = { ...this.vector, state: page.state, completion: page.completion, reason: page.reason,
          inspected_windows: this.vector.inspected_windows + page.inspected,
          invalid_windows: this.vector.invalid_windows + page.invalid };
        if (page.resource_refusal) this.resourceRefusals.push(page.resource_refusal);
        this.absorb(page.resources);
        if (!("binding" in page.state)) {
          if (page.reason === "read_budget") {
            this.vector = { ...this.vector, state: previousState ?? page.state, completion: "partial" }; break;
          }
          best.clear(); return;
        }
        const binding = page.state.binding;
        this.meter.charge(1, 0, "source vector page binding");
        if (page.reason === "active_generation_changed" || this.vectorBinding !== null &&
            canonicalJson(this.vectorBinding) !== canonicalJson(binding)) {
          this.vector = { ...this.vector, completion: "unavailable", reason: "active_generation_changed" };
          this.vectorBinding = null; best.clear(); return;
        }
        if (this.vector.input.status !== "available" || this.vector.input.profile_id !== binding.profile_id ||
            this.queryVector.length !== binding.dimensions) {
          this.vector = { ...this.vector, completion: "unavailable", reason: "selected_profile_mismatch" }; best.clear(); return;
        }
        this.vectorBinding = binding;
        for (const candidate of page.candidates) this.considerVector(best, candidate, bestRaw, bestStatement);
        remaining -= page.inspected;
        if (page.completion === "complete" || page.completion === "unavailable" || page.reason === "read_budget") break;
        if (page.inspected === 0 || page.cursor === null || page.cursor.after_window_id === cursor?.after_window_id) {
          this.vector = { ...this.vector, completion: "partial", reason: "scan_did_not_advance" }; break;
        }
        cursor = page.cursor;
      }
      if (remaining === 0 && this.vector.completion === "partial" && this.vector.reason === "window_page_limit") {
        this.vector = { ...this.vector, completion: "partial", reason: "window_limit" };
      }
      if (this.vector.invalid_windows > 0 && this.vector.completion === "complete") {
        this.vector = { ...this.vector, completion: "partial", reason: "invalid_vectors" };
      }
      this.meter.charge(VECTOR_COST.ordering_work, VECTOR_COST.ordering_bytes
        + best.size * VECTOR_COST.ordering_reference_bytes, "source vector root ordering");
      const ranked = [...best.values()];
      ranked.sort((left, right) => {
        this.meter.charge(VECTOR_COST.comparison_work, 0, "source vector root comparison");
        return right.vector.cosine - left.vector.cosine || compareKey(left.source.root_key, right.source.root_key) ||
          compareKey(left.vector.window.window_id, right.vector.window.window_id);
      });
      const retained = ranked.map((candidate, index) => {
        this.meter.charge(VECTOR_COST.rank_work, VECTOR_COST.rank_bytes, "source vector rank retention");
        return { ...candidate, vector: { ...candidate.vector, rank: index + 1 } };
      });
      // Publish only after the whole ranked set is retained. A later meter refusal discards this map.
      this.vectorCandidates = retained;
      if (!this.overflowExhausted && this.listingMeter !== undefined
          && bestRaw !== undefined && bestStatement !== undefined && bestRaw.size > 0 && bestStatement.size > 0) {
        try {
          this.rawVectorCandidates = rankOverflowVectorCandidates(bestRaw, this.listingMeter);
          this.statementVectorCandidates = rankOverflowVectorCandidates(bestStatement, this.listingMeter);
        } catch (error) {
          if (!(error instanceof SourceSemanticResourceExhausted)) throw error;
          this.clearOverflowVectors(bestRaw, bestStatement);
        }
      }
      for (const rankedCandidate of retained) {
        this.observe("vector_ranked", () => ({ kind: "vector_ranked", target: structuredClone(rankedCandidate.source.target),
          window: structuredClone(rankedCandidate.vector.window), cosine: rankedCandidate.vector.cosine,
          rank: rankedCandidate.vector.rank }));
      }
    } catch (error) {
      if (!(error instanceof SourceSemanticResourceExhausted)) throw error;
      this.resourceRefusals.push({ stage: "vector", phase: error.phase });
      if (this.vector.completion !== "unavailable") {
        this.vector = { ...this.vector, completion: "partial",
          reason: this.vector.reason === "read_budget" ? "read_budget" : "scoring_budget" };
      }
      this.refused = true;
      // An unfinished sort is not an exact ranked subset. Lexical candidates remain independently usable.
      this.vectorCandidates = [];
      this.rawVectorCandidates = [];
      this.statementVectorCandidates = [];
    }
  }

  private clearOverflowVectors(bestRaw?: Map<string, ScoredRoot>, bestStatement?: Map<string, ScoredRoot>): void {
    this.overflowExhausted = true;
    bestRaw?.clear();
    bestStatement?.clear();
    this.rawVectorCandidates = [];
    this.statementVectorCandidates = [];
  }

  private considerVector(best: Map<string, ScoredRoot>, candidate: SourceIndexVectorCandidate,
    bestRaw?: Map<string, ScoredRoot>, bestStatement?: Map<string, ScoredRoot>): void {
    const dimensions = this.queryVector!.length;
    this.meter.charge(VECTOR_COST.validation_per_dimension * dimensions, 0, "source vector validation and cosine");
    const cosine = this.scoreVector!(candidate.embedding);
    if (cosine === null) {
      this.vector = { ...this.vector, completion: "partial", reason: "invalid_vectors",
        invalid_windows: this.vector.invalid_windows + 1 }; return;
    }
    if (!Number.isFinite(cosine)) return;
    const isAuxiliary = candidate.source.auxiliary !== undefined;
    if (isAuxiliary) this.onStatement?.(candidate, cosine);
    this.observe("vector_inspected", () => ({ kind: "vector_inspected", target: structuredClone(candidate.source.target),
      window: structuredClone(candidate.window), cosine }));
    const key = this.grouped ? candidate.window.window_id : sourceIndexNativeRootKey(candidate.source);
    const channelBest = isAuxiliary ? bestStatement : bestRaw;
    if (channelBest !== undefined && this.listingMeter !== undefined && !this.overflowExhausted) {
      try {
        recordOverflowVectorCandidate(channelBest, key, candidate, cosine, this.listingMeter);
      } catch (error) {
        if (!(error instanceof SourceSemanticResourceExhausted)) throw error;
        this.clearOverflowVectors(bestRaw, bestStatement);
      }
    }
    // Both keys are captured by the native reader. Reuse their identities rather
    // than reconstructing the same canonical root for every vector window.
    this.meter.charge(VECTOR_COST.lookup_work, 0, "source vector root lookup");
    const previous = best.get(key);
    if (previous !== undefined && (previous.vector.cosine > cosine || previous.vector.cosine === cosine &&
        compareKey(previous.vector.window.window_id, candidate.window.window_id) <= 0)) return;
    this.meter.charge(VECTOR_COST.replacement_work, VECTOR_COST.replacement_bytes
      + VECTOR_COST.key_bytes_per_character * key.length, "source vector best-window retention");
    best.set(key, { source: candidate.source, vector: { rank: 0, cosine, window: candidate.window } });
  }

}

function compareKey(left: string, right: string): number { return left < right ? -1 : left > right ? 1 : 0; }
