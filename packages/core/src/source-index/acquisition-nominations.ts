import {
  SourceSemanticResourceExhausted, sourceIndexNativeRootKey,
  type SourceIndexAcquisitionInput, type SourceIndexAcquisitionResult, type SourceIndexLexicalCandidate, type SourceIndexLexicalRank,
  type SourceIndexNominationAccounting, type SourceIndexQueryAdmission, type SourceIndexQueryRepository, type SourceIndexQueryResources,
  type SourceIndexRootNomination, type SourceIndexScopeAdmission, type SourceIndexTarget, type SourceIndexVectorBinding,
  type SourceSemanticNominationOccurrence, type SourceSemanticResourceLedger
} from "@do-soul/alaya-protocol";
import { CoreError } from "../shared/errors.js";
import type { NativeAdmissionFact, SourceIndexAcquisitionFact } from "./acquisition-observation.js";
import type { ScoredVectorRoot } from "./question-time-preference.js";

type QueryResourceRefusal = SourceIndexAcquisitionResult["resource_refusals"][number];
export type RetainedNomination = {
  source: SourceIndexTarget; lexical: SourceIndexLexicalRank[]; vector: SourceIndexRootNomination["vector"];
};
type NominationCapture = Readonly<{
  view: "original" | "hint"; retained: SourceSemanticNominationOccurrence[]; progress: { lexical: number; vector: number };
}>;
export type ResidualNominationRoute = Readonly<{ representation?: "raw" | "statement"; domain?: "calendar_day" }>;

/** One attempt ledger, scope guard, and retained-occurrence owner for every nomination lane. */
export class AcquisitionNominations {
  readonly nominations = new Map<string, RetainedNomination>();
  readonly unboundAdmissions = new Map<string, SourceIndexQueryAdmission>();
  readonly boundAdmissions = new Map<string, SourceIndexQueryAdmission>();
  readonly counts = { attempted: 0, admitted: 0, duplicate: 0, rejected: 0,
    scope_denied: 0, native_unknown: 0, resource_refused: 0, stale: 0, nomination_limit: 0 } satisfies SourceIndexNominationAccounting;
  limited = false;
  timeRoute = false;
  priorOriginalNominations: ReadonlyMap<string, RetainedNomination> | undefined;
  private lastVectorRank = 0;

  constructor(private readonly input: SourceIndexAcquisitionInput, private readonly repository: SourceIndexQueryRepository,
    private readonly meter: SourceSemanticResourceLedger, private readonly admitScope: SourceIndexScopeAdmission,
    private readonly resourceRefusals: QueryResourceRefusal[], private readonly absorb: (resources: SourceIndexQueryResources) => void,
    private readonly observe: (kind: SourceIndexAcquisitionFact["kind"], capture: () => SourceIndexAcquisitionFact) => void,
    private readonly onOverflow: (key: string, source: SourceIndexTarget) => void, private readonly capture?: NominationCapture,
    private readonly onStage?: (stage: QueryResourceRefusal["stage"]) => void) {}

  attempt(lexical: SourceIndexLexicalCandidate | null, vector: ScoredVectorRoot | null,
    binding: SourceIndexVectorBinding | null, condition = false, residual?: ResidualNominationRoute): boolean {
    let stage: QueryResourceRefusal["stage"] = "nomination";
    const setStage = (next: QueryResourceRefusal["stage"]) => { stage = next; this.onStage?.(next); };
    const source = lexical?.source ?? vector!.source;
    const channel = lexical !== null ? "lexical" as const : "vector" as const;
    setStage("nomination");
    this.meter.charge(1, 0, "source nomination attempt");
    this.counts.attempted++;
    if (this.capture !== undefined) this.capture.progress[channel]++;
    setStage("admission");
    try {
      const admission = this.admit(source, binding);
      if (admission.status !== "ready") {
        this.counts.rejected++;
        if (admission.status === "resource_limited") {
          this.counts.resource_refused++;
          const refusal: QueryResourceRefusal = { stage: "admission", phase: admission.phase };
          this.resourceRefusals.push(refusal);
          this.observeNomination(channel, source, "resource_refused",
            { status: admission.status, reason: admission.reason, phase: admission.phase }, undefined, refusal);
          this.limited = true; return false;
        }
        const native = { status: admission.status, reason: admission.reason };
        if (admission.status === "stale") {
          this.counts.stale++;
          this.observeNomination(channel, source, "stale", native);
          return true;
        }
        this.counts.native_unknown++;
        this.observeNomination(channel, source, "native_unknown", native);
        return true;
      }
      this.meter.charge(1 + (admission.scope_class?.length ?? 0), 0, "source scope admission");
      const scope = this.admitScope(admission.scope_class, source);
      if (scope === "denied") {
        this.counts.rejected++; this.counts.scope_denied++;
        this.observeNomination(channel, source, "scope_denied"); return true;
      }
      if (scope !== "admitted") throw new CoreError("VALIDATION", "invalid source scope admission result");
      setStage("nomination");
      const rank = vector === null ? null : residual === undefined ? this.vectorRank(vector.vector, condition) : vector.vector;
      this.retainNomination(channel, source, lexical?.lexical ?? null, rank, condition, residual);
    } catch (error) {
      // A thrown admission leaves this attempt unsettled, not a native-unknown result.
      if (this.counts.attempted > this.counts.admitted + this.counts.duplicate + this.counts.rejected) {
        this.counts.rejected++;
      }
      const resource = error instanceof SourceSemanticResourceExhausted;
      if (!resource) {
        this.observeNomination(channel, source, "rejected");
        throw error;
      }
      const refusal: QueryResourceRefusal = { stage: stage, phase: error.phase };
      this.observeNomination(channel, source, "resource_refused", undefined, undefined, refusal);
      this.counts.resource_refused++;
      this.resourceRefusals.push(refusal);
      this.limited = true; return false;
  }
    return true;
  }

  private vectorRank(vector: ScoredVectorRoot["vector"], condition: boolean): ScoredVectorRoot["vector"] {
    // Retained witnesses share one vector lane. Preserve increasing ranks as the two scan orders are interleaved.
    const rank = condition ? this.lastVectorRank + 1 : Math.max(vector.rank, this.lastVectorRank + 1);
    return rank === vector.rank ? vector : { ...vector, rank };
  }

  private observeNomination(channel: "lexical" | "vector", source: SourceIndexTarget,
    disposition: Extract<SourceIndexAcquisitionFact, { kind: "nomination_attempt" }>["disposition"],
    admission?: NativeAdmissionFact, mergeTarget?: SourceIndexTarget["target"],
    resourceRefusal?: QueryResourceRefusal): void {
    this.observe("nomination_attempt", () => ({ kind: "nomination_attempt", channel,
      target: structuredClone(source.target), disposition,
      ...(admission === undefined ? {} : { admission }),
      ...(mergeTarget === undefined ? {} : { merge_target: structuredClone(mergeTarget) }),
      ...(resourceRefusal === undefined ? {} : { resource_refusal: { ...resourceRefusal } }) }));
  }

  /** One snapshot decides a root once per binding mode; a resource-limited result is never reused. */
  private admit(source: SourceIndexTarget, binding: SourceIndexVectorBinding | null): SourceIndexQueryAdmission {
    const decided = binding === null ? this.unboundAdmissions : this.boundAdmissions;
    const previous = decided.get(source.root_key);
    if (previous !== undefined) {
      this.meter.charge(1, 0, "source admission reuse");
      return previous;
    }
    const admission = this.repository.admitQueryCandidate(source, binding, this.meter.remaining());
    this.absorb(admission.resources);
    if (admission.status !== "resource_limited") {
      this.meter.charge(0, 64, "source admission reuse retention");
      decided.set(source.root_key, admission);
    }
    return admission;
  }

  private retainNomination(channel: "lexical" | "vector", source: SourceIndexTarget,
    lexical: SourceIndexLexicalRank | null, vector: SourceIndexRootNomination["vector"], condition: boolean,
    residual?: ResidualNominationRoute): void {
    // Admission owns canonical target validation. Reuse that admitted identity;
    // reconstructing it here copies and scans a key already retained by the reader.
    const domain = residual?.domain ?? (this.timeRoute ? "question_time" : undefined);
    if (domain !== undefined && lexical !== null) {
      lexical = { ...lexical, domain };
      this.meter.retain(lexical, "restricted lexical rank provenance");
    }
    const key = sourceIndexNativeRootKey(source), previous = this.nominations.get(key);
    if (previous !== undefined) {
      this.meter.charge(1, lexical === null ? 0 : 8, "source nomination overlap");
      this.retainOccurrence(source, lexical, vector, condition);
      if (lexical !== null) previous.lexical.push(lexical);
      if (!condition && vector !== null && previous.source.root_key === source.root_key) previous.vector = vector;
      this.counts.duplicate++;
      this.observeNomination(channel, source, "duplicate", undefined, previous.source.target); return;
    }
    if (this.nominations.size >= this.input.allowance.max_roots) {
      this.counts.rejected++; this.counts.nomination_limit++; this.limited = true;
      this.observeNomination(channel, source, "nomination_limit");
      this.onOverflow(key, source);
      return;
    }
    const priorOriginal = this.priorOriginalNominations?.get(key);
    if (priorOriginal !== undefined) {
      this.meter.charge(1, lexical === null ? 0 : 8, "source nomination overlap");
      this.retainOccurrence(source, lexical, vector, condition);
      if (lexical !== null) priorOriginal.lexical.push(lexical);
      if (!condition && vector !== null && priorOriginal.source.root_key === source.root_key) priorOriginal.vector = vector;
      this.nominations.set(key, priorOriginal);
      this.counts.duplicate++;
      this.observeNomination(channel, source, "duplicate", undefined, priorOriginal.source.target); return;
    }
    this.meter.charge(1, 192, "source nomination reference retention");
    this.retainOccurrence(source, lexical, vector, condition, residual);
    // The combined nomination summary cannot represent a representation-local rank.
    this.nominations.set(key, { source, lexical: lexical === null ? [] : [lexical],
      vector: residual?.representation === undefined ? vector : null });
    this.counts.admitted++;
    this.observeNomination(channel, source, "admitted");
  }

  private retainOccurrence(source: SourceIndexTarget, lexical: SourceIndexLexicalRank | null,
    vector: SourceIndexRootNomination["vector"], condition: boolean, residual?: ResidualNominationRoute): void {
    const capture = this.capture;
    if (capture === undefined) return;
    const view = capture.view;
    const route: SourceSemanticNominationOccurrence["route"] = lexical !== null
      ? { kind: "lexical", native_rank: lexical.rank, lane: lexical.lane, lane_rank: lexical.lane_rank, bm25: lexical.bm25 }
      : { kind: "vector", native_rank: vector!.rank, cosine: vector!.cosine,
        ...(residual?.representation === undefined ? {} : { representation: residual.representation }),
        window: { status: "available", window: vector!.window } };
    const part = residual?.representation ?? residual?.domain ?? (residual === undefined ? "" : "residual");
    const metadata = { reference: part === ""
      ? `${view}:${this.timeRoute ? "question-time:" : ""}${condition ? "condition-vector" : route.kind}:${route.native_rank}`
      : `${view}:${part}:${route.kind}:${route.native_rank}`,
      attempt: this.counts.attempted, view, route,
      ...(residual === undefined ? {} : { residual: true as const }),
      ...((residual?.domain ?? lexical?.domain) === undefined ? {} : { domain: residual?.domain ?? lexical?.domain }) };
    this.meter.retain(metadata, "source retained nomination occurrence");
    // The native reader already owns and charges the immutable source graph.
    // Attach its reference after measuring the newly allocated metadata, rather
    // than traversing that same graph again for each lexical/vector occurrence.
    this.meter.charge(1, 8, "source retained occurrence source reference");
    capture.retained.push(Object.assign(metadata, { source }));
    if (vector !== null && residual === undefined) this.lastVectorRank = vector.rank;
  }

}
