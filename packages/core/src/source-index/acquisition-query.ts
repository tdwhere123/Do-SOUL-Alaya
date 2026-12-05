import {
  QuestionTimePreferenceSchema, SourceSemanticResourceExhausted, SourceSemanticResourceLedger,
  hashContentDigest, sourceIndexNativeRootKey,
  type FieldContractSha256, type SourceIndexAcquisitionInput, type SourceIndexAcquisitionResult,
  type SourceSemanticResourceBudget,
  type SourceIndexLexicalCandidate, type SourceIndexQueryResources, type SourceIndexScopeAdmission, type SourceIndexTarget,
  type SourceSemanticNominationOccurrence, type QuestionTimePreference
} from "@do-soul/alaya-protocol";
import { AcquisitionNominations, type RetainedNomination } from "./acquisition-nominations.js";
import {
  applyConditionDiscoveryOutcome,
  discoverConditionVectors,
  type AcquisitionRepository,
  type ConditionVectorRoot
} from "./condition-vector-discovery.js";
import { agreedQuestionTimeHeadPrefix, collectQuestionTimeIndexMembers, exactRecordedDay, interleaveThreeWayIndexMembers,
  preferQuestionTime, recordedQuestionTime,
  type QuestionTimeIndexMemberPrefix, type ScoredVectorRoot, type SourcePreferenceRetention } from "./question-time-preference.js";
import { collapseStatementCandidates, evidenceWindow, StatementKeyRetention, type EvidenceDemands,
  type StatementAssociation } from "./statement-association.js";
import { restoreSourceTemplate } from "./source-template-restoration.js";
import { preferTaskObservations } from "./task-observation-preference.js";
import { acquisitionResultEnvelopeCost, acquisitionNavigationDigestCost } from "./acquisition-prices.js";
import { NativeVectorScan } from "./native-vector-scan.js";
import { admitResidualSources } from "./residual-source-admission.js";
import { observeLexicalCandidates, sourceTaskInventory,
  type SourceIndexAcquisitionFact, type SourceIndexAcquisitionObserver } from "./acquisition-observation.js";
import {
  ACQUISITION_CHANNEL_NOT_REQUESTED,
  type SourceAcquisitionChannelControl
} from "./source-index-query-preparation.js";

type QueryResourceRefusal = SourceIndexAcquisitionResult["resource_refusals"][number];
type ScoredRoot = ScoredVectorRoot;
type AcquisitionCapture = Readonly<{
  view: "original" | "hint"; grouped: boolean; retained: SourceSemanticNominationOccurrence[];
  progress: { lexical: number; vector: number }; associate?: EvidenceDemands;
  preferenceRetention?: SourcePreferenceRetention; observationSourceId?: string; indexMembers?: number;
  funding?: "allowance" | "request"; ordinaryResidual?: boolean;
}>;

/** Fixed-prefix policy: collect at most max_attempts lexical rows and max_vector_windows vectors;
 * rank best observed window/root, then alternate lexical/vector root slots, lexical first.
 * Each slot (including denied, unknown, stale, duplicate and union-full) consumes one attempt.
 * Exhausted channels are skipped; there is no discovery refill. Lane ranks are not fused scores.
 */
export class AcquisitionQuery {
  private readonly meter: SourceSemanticResourceLedger;
  private readonly originalQuestionTime: QuestionTimePreference | undefined;
  private readonly input: SourceIndexAcquisitionInput;
  private nativeBytes = 0;
  private navigationDigest: string | null = null;
  private readonly native: NativeVectorScan;
  private lexicalCandidates: readonly SourceIndexLexicalCandidate[] = [];
  private restrictedVectorCandidates: readonly ScoredRoot[] | undefined;
  private get vectorCandidates() { return this.restrictedVectorCandidates ?? this.native.vectorCandidates; }
  private readonly nominated: AcquisitionNominations;
  private get nominations() { return this.nominated.nominations; }
  private get counts() { return this.nominated.counts; }
  private readonly resourceRefusals: QueryResourceRefusal[] = [];
  private stage: QueryResourceRefusal["stage"] = "input";
  private lexical: SourceIndexAcquisitionResult["lexical"] = {
    completion: "not_run", index_coverage: "partial", reason: "read_budget", limitations: [], tokenization: null
  };
  private limited = false;
  public questionTimeOrder?: readonly string[];
  public agreedHeadPrefix?: readonly string[];
  public association?: StatementAssociation;
  public prepaidBaseBytes?: number;
  /** Admitted overflow in native order, including roots displaced by question-time preference. */
  public readonly indexMembers: SourceIndexTarget[] = [];
  private readonly indexMemberKeys = new Set<string>();
  private listingMeter: SourceSemanticResourceLedger | undefined;
  private readonly statements?: StatementKeyRetention;
  private conditionOverflow: readonly ConditionVectorRoot[] = [];
  private get requestFunded() { return this.capture?.funding === "request"; }
  private get conditionsEnabled() {
    const demands = this.capture?.associate;
    return demands?.status === "ready" && demands.vectors.length > 0 && this.input.allowance.max_vector_windows > 0
      && (this.repository.readStatementRelationVectorCandidates !== undefined
        || this.repository.readStatementKeyVectorCandidates !== undefined);
  }

  private requestConditionBudget(): SourceSemanticResourceBudget | undefined {
    return this.requestFunded && this.conditionsEnabled
      ? { work_units: Math.floor(this.meter.work / 3), memory_bytes: Math.floor(this.meter.bytes / 3) }
      : undefined;
  }

  constructor(private readonly repository: AcquisitionRepository, private readonly sha256: FieldContractSha256,
    input: SourceIndexAcquisitionInput, private readonly admitScope: SourceIndexScopeAdmission,
    private readonly control: SourceAcquisitionChannelControl | undefined,
    private readonly observer: SourceIndexAcquisitionObserver | undefined,
    private readonly capture?: AcquisitionCapture) {
    const { question_time: proposed, ...rest } = input;
    const recorded = proposed && recordedQuestionTime(QuestionTimePreferenceSchema.parse(proposed));
    this.originalQuestionTime = proposed;
    this.input = { ...rest, ...(recorded === undefined ? {} : { question_time: recorded }) };
    this.meter = new SourceSemanticResourceLedger(input.budget);
    if (capture?.associate !== undefined) this.statements = new StatementKeyRetention(this.meter,
      phase => this.resourceRefusals.push({ stage: this.stage, phase }), capture.associate);
    this.native = new NativeVectorScan(repository, sha256, this.input, control, capture?.grouped === true, this.meter,
      (kind, fact) => this.observe(kind, fact), this.resourceRefusals, resources => { this.nativeBytes += resources.native_bytes; },
      capture?.funding === "request" && this.conditionsEnabled ? undefined
        : (candidate, cosine) => this.statements?.consider(sourceIndexNativeRootKey(candidate.source), cosine, candidate.embedding, candidate.source));
    this.nominated = new AcquisitionNominations(this.input, repository, this.meter, admitScope, this.resourceRefusals,
      resources => this.absorb(resources), (kind, fact) => this.observe(kind, fact), (key, source) => {
        if (this.native.rawVectorCandidates.length === 0 || this.native.statementVectorCandidates.length === 0) {
          this.retainIndexMember(key, source);
        }
      }, capture, stage => { this.stage = stage; });
  }

  capturedNative() { return { lexical: this.lexicalCandidates, vector: this.vectorCandidates, binding: this.native.vectorBinding }; }

  run(captureOnly = false): SourceIndexAcquisitionResult {
    const targetCount = this.capture?.indexMembers ?? 0;
    if (!captureOnly && targetCount > 0) {
      this.listingMeter = new SourceSemanticResourceLedger({ work_units: 524_288, memory_bytes: 8 * 1024 * 1024 });
    }
    let listing: QuestionTimeIndexMemberPrefix | undefined;
    let completedNomination = false;
    try {
      // Result envelope and per-nomination output references are admitted before discovery can exhaust the ledger.
      const envelope = acquisitionResultEnvelopeCost(this.input.allowance.max_roots);
      this.meter.charge(envelope.work_units, envelope.memory_bytes, "source acquisition result envelope");
      this.meter.retain(this.input.navigation_text, "source navigation capture");
      const digest = acquisitionNavigationDigestCost(this.input.navigation_text);
      this.meter.charge(digest.work_units, digest.memory_bytes, "source navigation digest");
      this.navigationDigest = hashContentDigest(this.input.navigation_text, this.sha256);
      this.native.prepare(this.navigationDigest);
      this.stage = "lexical";
      this.loadLexicalPage();
      this.stage = "vector";
      if (this.control !== "lexical") {
        this.native.listingMeter = this.listingMeter;
        this.native.scanWithBudget(this.requestConditionBudget());
        this.limited ||= this.native.refused;
      }
      this.stage = "nomination";
      if (!captureOnly) {
        const prefix = this.nominateRetainedRoots(targetCount);
        this.associateStatementWitnesses();
        listing = prefix;
        completedNomination = true;
      }
    } catch (error) {
      // Keep all completed debits even when a repository or admission callback fails.
      // Work inside the failed operation remains unknown; it is not successful absence.
      this.resourceRefusals.push({ stage: this.stage, phase: error instanceof SourceSemanticResourceExhausted
        ? error.phase : "acquisition_failed_unknown_additional_cost" });
      if (this.stage === "input" && this.native.vector.completion === "not_run") {
        this.native.vector = { ...this.native.vector, reason: error instanceof SourceSemanticResourceExhausted ? "read_budget" : "acquisition_failed" };
      }
      this.limited = true;
    }
    if (completedNomination && targetCount > 0) {
      try {
        if (!this.nominated.timeRoute && this.native.rawVectorCandidates.length > 0 && this.native.statementVectorCandidates.length > 0) {
          this.populateThreeWayIndexMembers(targetCount);
        } else if (this.nominated.timeRoute && listing !== undefined) {
          collectQuestionTimeIndexMembers({
            ...listing, targetCount,
            maxExtraAttempts: Math.max(0, this.input.allowance.max_attempts - this.counts.attempted),
            nominationKeys: this.nominations.keys(), indexMembers: this.indexMembers, indexMemberKeys: this.indexMemberKeys,
            ...this.indexMemberAdmission()
          });
        }
        // Condition-only discoveries can fill spare directory slots without displacing the native overflow prefix.
        this.populateConditionIndexMembers();
      } catch {
        // Optional tail listing failures never abort completed nomination or acquisition_complete observation.
      }
    }
    const result = this.result();
    this.observe("acquisition_complete", () => ({ kind: "acquisition_complete", completion: result.completion, accounting: { ...this.counts },
      lexical_completion: this.lexical.completion, vector_completion: this.native.vector.completion,
      statement_association: this.statements?.availability() ?? { status: "not_requested", reason: "association_not_requested" } }));
    return result;
  }

  private loadLexicalPage(): void {
    if (this.control === "vector") {
      this.lexical = { completion: "not_run", index_coverage: "partial",
        reason: ACQUISITION_CHANNEL_NOT_REQUESTED, limitations: [], tokenization: null };
      return;
    }
    const lexical = this.repository.readLexicalCandidates(this.input.workspace_id, this.input.navigation_text,
      this.input.allowance.max_attempts, this.meter.remaining());
    this.absorb(lexical.resources);
    this.lexical = { completion: lexical.completion, reason: lexical.reason,
      index_coverage: lexical.index_coverage, limitations: lexical.limitations, tokenization: lexical.tokenization };
    if (lexical.resource_refusal) this.resourceRefusals.push(lexical.resource_refusal);
    this.lexicalCandidates = collapseStatementCandidates(lexical.candidates, this.meter);
    observeLexicalCandidates(this.lexicalCandidates, fact => this.observe("lexical_candidate", fact));
  }

  private nominateRetainedRoots(targetCount: number): QuestionTimeIndexMemberPrefix | undefined {
    const preference = this.input.question_time;
    const cursor = { lexicalIndex: 0, vectorIndex: 0, takeLexical: true };
    // Secure the original prefix before optional time reads can exhaust resources.
    const temporal = Boolean(preference?.intervals.length);
    const conditionRequest = this.requestFunded && this.conditionsEnabled;
    const maxRoots = this.input.allowance.max_roots;
    const day = exactRecordedDay(this.originalQuestionTime);
    const raw = this.native.rawVectorCandidates, statement = this.native.statementVectorCandidates;
    if (this.capture?.ordinaryResidual === true && !temporal && !this.conditionsEnabled && day !== undefined) {
      this.nominatePrefix(true, cursor, [], Math.min(5, maxRoots));
      const calendar = this.repository.readLexicalCandidates(
        this.input.workspace_id, this.input.navigation_text, Math.min(32, this.input.allowance.max_attempts),
        this.meter.remaining(), day);
      this.absorb(calendar.resources);
      if (calendar.resource_refusal) this.resourceRefusals.push(calendar.resource_refusal);
      if (calendar.candidates.length === 0) { this.nominatePrefix(false, cursor); return undefined; }
      const pending = admitResidualSources({ nominations: this.nominated, lexical: this.lexicalCandidates, raw, statement,
        calendar: calendar.candidates, binding: this.native.vectorBinding, maxRoots, maxAttempts: this.input.allowance.max_attempts });
      this.limited ||= pending;
      if (!this.nominated.limited && this.nominations.size < maxRoots) this.nominatePrefix(false, cursor);
      return undefined;
    }
    const nativePending = conditionRequest ? false : this.nominatePrefix(temporal || this.conditionsEnabled, cursor, [],
      temporal || !this.conditionsEnabled ? maxRoots : Math.max(16, maxRoots - 6));
    const domain = preference?.intervals.length ? this.repository.readQuestionTimeDomain?.(
      this.input.workspace_id, preference, [], this.meter.remaining()) : undefined;
    if (domain !== undefined) this.absorb(domain.resources);
    const active = domain?.status === "ready" && domain.exists;
    if (preference?.intervals.length && (domain === undefined || domain.status === "unavailable")) {
      this.limited = true;
      this.resourceRefusals.push({ stage: "nomination", phase: domain?.reason ?? "question_time_reader_unavailable" });
    }
    if (!active) {
      const shouldDiscover = this.conditionsEnabled && (this.nominations.size < maxRoots || targetCount > 0);
      const conditions = shouldDiscover ? this.discoverConditions() : [];
      if (conditionRequest) {
        const pending = this.nominatePrefix(true, cursor, [], maxRoots, conditions);
        this.limited ||= pending;
      } else {
        this.nominateConditionTail(conditions);
        this.conditionOverflow = conditions;
        if (temporal || this.conditionsEnabled) this.nominatePrefix(false, cursor);
      }
    } else if (conditionRequest) {
      // Request-funded time recall gets a restricted prefix first. Keep unrestricted input as fallback.
      this.nominatePrefix(true, cursor, [], Math.min(2, maxRoots));
    }
    if (!active) this.observe("source_task_inventory", () => sourceTaskInventory({
      state: preference?.intervals.length && (domain === undefined || domain.status === "unavailable") ? "unavailable" : "inactive",
      reason: preference === undefined ? this.originalQuestionTime === undefined ? "question_time_not_proposed" : "question_time_no_recorded_domain"
        : domain?.status === "unavailable" ? domain.reason : domain === undefined ? "question_time_reader_unavailable" : "question_time_domain_empty",
      restrictedComplete: true, original: [...this.nominations.entries()], nominations: this.nominations, result: this.result() }));
    if (!active) return undefined;
    const originalEntries = [...this.nominations.entries()];
    const listing = targetCount > 0 ? {
      unrestrictedLexical: this.lexicalCandidates, unrestrictedVector: this.vectorCandidates,
      unrestrictedRawVector: this.native.rawVectorCandidates, unrestrictedStatementVector: this.native.statementVectorCandidates,
      cursor: { lexicalIndex: cursor.lexicalIndex, vectorIndex: cursor.vectorIndex, takeLexical: cursor.takeLexical },
      originalPrefix: originalEntries.map(([key, row]) => [key, row.source] as const)
    } : undefined;
    // Mid-scan unavailable lanes may still hold partial candidates; those are not a joint unrestricted prefix.
    const agreedHeadPrefix = this.lexical.completion !== "unavailable" && this.native.vector.completion !== "unavailable"
      && this.native.vector.input.status === "available"
      ? agreedQuestionTimeHeadPrefix(originalEntries, this.lexicalCandidates, this.vectorCandidates) : [];
    // Attach the prefix before optional retention so prepaid base bytes include it.
    if (agreedHeadPrefix.length > 0) this.agreedHeadPrefix = agreedHeadPrefix;
    this.preferActiveQuestionTime(preference!, nativePending);
    return listing;
  }

  private preferActiveQuestionTime(preference: QuestionTimePreference, nativePending: boolean): void {
    this.limited ||= nativePending;
    const conditions = this.discoverConditions(preference);
    this.conditionOverflow = conditions;
    const partial = preferQuestionTime({
      repository: this.repository, workspace: this.input.workspace_id,
      navigation: this.input.navigation_text, preference, nominations: this.nominations, counts: this.counts,
      maxRoots: this.input.allowance.max_roots, maxAttempts: this.input.allowance.max_attempts, meter: this.meter,
      conditionRootKeys: conditions.map(row => sourceIndexNativeRootKey(row.source)),
      prioritizeConditionRoots: this.requestFunded,
      absorb: resources => this.absorb(resources), refusals: this.resourceRefusals,
      ordered: keys => { this.questionTimeOrder = keys; },
      observeInventory: (original, restrictedComplete, reason) => this.observe("source_task_inventory", () => sourceTaskInventory({
        state: reason === undefined ? "active" : "unavailable", reason, restrictedComplete,
        sourceId: this.capture?.observationSourceId, original, nominations: this.nominations, result: this.result() })),
      ...this.preferredRetentionHook(),
      ...(this.capture === undefined ? {} : { occurrences: this.capture.retained }),
      nominate: (candidates, protectedHeadKeys, originalByKey) => {
        this.nominated.timeRoute = true; this.lexicalCandidates = collapseStatementCandidates(candidates, this.meter); this.restrictedVectorCandidates = [];
        observeLexicalCandidates(this.lexicalCandidates, fact => this.observe("lexical_candidate", fact), "question_time");
        this.nominated.priorOriginalNominations = originalByKey;
        try {
          if (this.requestFunded) {
            const pending = this.nominatePrefix(true, undefined, protectedHeadKeys, undefined, conditions);
            this.limited ||= pending;
          } else {
            const maxRoots = this.input.allowance.max_roots;
            const lexicalCap = maxRoots <= 16 ? maxRoots : Math.max(16, maxRoots - Math.min(6, conditions.length));
            const pending = this.nominatePrefix(true, undefined, protectedHeadKeys, lexicalCap);
            if (maxRoots > 16) this.nominateConditionTail(conditions, protectedHeadKeys);
            this.limited ||= pending;
          }
        } finally {
          this.nominated.priorOriginalNominations = undefined;
        }
      }
    });
    this.limited ||= partial;
  }

  private preferredRetentionHook(): {
    beforeFinalRetention?: (original: readonly (readonly [string, RetainedNomination])[],
      fallbackRestoredKeys: ReadonlySet<string>) => void;
  } {
    const capture = this.capture;
    if (capture?.preferenceRetention === undefined) return {};
    const retention = capture.preferenceRetention;
    const occurrences = capture.retained;
    const shared = (original: readonly (readonly [string, RetainedNomination])[]) => ({
      original, nominations: this.nominations, occurrences,
      max_roots: this.input.allowance.max_roots, repository: this.repository, meter: this.meter,
      retention, association: this.associationProtection(original),
      result: () => this.result(), nativeBytes: (bytes: number) => { this.nativeBytes += bytes; },
      ...(this.agreedHeadPrefix === undefined ? {} : { questionTimeAgreedPrefix: this.agreedHeadPrefix })
    });
    const template = this.input.source_template;
    if (template !== undefined) {
      return {
        beforeFinalRetention: (original, fallbackRestoredKeys) => {
          this.prepaidBaseBytes = restoreSourceTemplate({
            ...shared(original), proposal: template, fallbackRestoredKeys,
            observe: observation => this.observe("source_template_restoration", () => ({
              kind: "source_template_restoration", observation, index_binding: this.native.vectorBinding
            }))
          });
        }
      };
    }
    const observation = this.input.source_task_observation;
    const question = this.originalQuestionTime;
    if (observation !== undefined && question !== undefined) {
      return {
        beforeFinalRetention: original => {
          this.prepaidBaseBytes = preferTaskObservations({
            ...shared(original), proposal: observation, question, query: this.input.navigation_text,
            observe: inspected => this.observe("source_task_observation", () => ({
              kind: "source_task_observation", observation: inspected
            }))
          });
        }
      };
    }
    return {};
  }

  private associationProtection(original: readonly (readonly [string, RetainedNomination])[]): SourceSemanticResourceBudget {
    return this.statements?.finalizationProtection(this.input.allowance.max_roots,
      original.reduce((sum, [key]) => sum + key.length, 0)
        + [...this.nominations.keys()].reduce((sum, key) => sum + key.length, 0))
      ?? { work_units: 0, memory_bytes: 0 };
  }

  /** Native snapshot owns the witness read; association scores only those facts and absorbs measured resources. */
  private associateStatementWitnesses(): void {
    this.association = this.statements?.associate([...this.nominations.keys()], (root, keys, anchors) => {
      const read = this.repository.readStatementWitnesses?.(this.nominations.get(root)!.source, keys, anchors, this.meter.remaining());
      if (read !== undefined) this.absorb(read.resources);
      return read;
    }, evidenceWindow(this.originalQuestionTime), this.repository.readStatementRelationVectors === undefined ? undefined : keys => {
      const read = this.repository.readStatementRelationVectors!(this.input.workspace_id, keys, this.meter.remaining());
      this.absorb(read.resources);
      return read.status === "ready" ? { status: "ready", vectors: read.vectors } : { status: "unknown", reason: read.reason };
    });
  }

  private result(): SourceIndexAcquisitionResult {
    const lexicalDone = this.lexical.completion === "complete" || this.control === "vector" && this.lexical.completion === "not_run";
    const complete = !this.limited && !this.nominated.limited && this.counts.native_unknown === 0 && lexicalDone &&
      (this.native.vector.completion === "complete" || this.native.vector.completion === "not_run");
    return {
      policy: "source-index-interleaved-prefix.v1", navigation_digest: this.navigationDigest,
      completion: complete ? "complete" : this.nominations.size === 0 && this.lexical.completion === "unavailable" &&
        this.native.vector.completion === "unavailable" ? "unavailable" : "partial",
      nominations: [...this.nominations.values()], accounting: this.counts,
      resources: { work: this.meter.spentWork, memory_bytes: this.meter.spentBytes,
        native_bytes: this.nativeBytes, sql_internal_work: "unknown" },
      lexical: this.lexical, vector: this.native.vector, resource_refusals: this.resourceRefusals,
      limitations: ["nominations_are_not_source_absence", "sqlite_internal_work_unknown",
        "native_deadline_and_interruption_require_daemon_integration", "caller_owned_read_snapshot_required",
        "lexical_corpus_coverage_untracked", ...(this.nominated.timeRoute ? ["question_time_bounded_preference"] : [])]
    };
  }

  private observe(kind: SourceIndexAcquisitionFact["kind"], capture: () => SourceIndexAcquisitionFact): void {
    try { this.observer?.(capture, kind); } catch { /* Observer failure cannot alter nomination, budget or output. */ }
  }

  private nominatePrefix(stopAtRootLimit = false,
    cursor = { lexicalIndex: 0, vectorIndex: 0, takeLexical: true },
    protectedHeadKeys: readonly string[] = [], maxRoots = this.input.allowance.max_roots,
    conditions: readonly ConditionVectorRoot[] = []): boolean {
    let conditionIndex = 0, takeCondition = conditions.length > 0;
    // Question-time lexical leaves tail room for unplaced original head roots; an admitted head shrinks that reservation.
    while ((!stopAtRootLimit || this.nominations.size
        + protectedHeadKeys.filter(key => !this.nominations.has(key)).length < maxRoots)
      && this.counts.attempted < this.input.allowance.max_attempts &&
        (cursor.lexicalIndex < this.lexicalCandidates.length || cursor.vectorIndex < this.vectorCandidates.length
          || conditionIndex < conditions.length)) {
      const vecAvail = cursor.vectorIndex < this.vectorCandidates.length;
      const conditionAvail = conditionIndex < conditions.length;
      const lexicalTurn: boolean = cursor.lexicalIndex < this.lexicalCandidates.length && (cursor.takeLexical || !vecAvail && !conditionAvail);
      if (!lexicalTurn && conditionAvail && (takeCondition || !vecAvail)) {
        const candidate = conditions[conditionIndex++]!;
        if (this.nominations.has(sourceIndexNativeRootKey(candidate.source))) continue;
        takeCondition = false;
        if (!this.nominated.attempt(null, candidate, candidate.binding, true)) break;
        if (!vecAvail) cursor.takeLexical = true;
        continue;
      }
      cursor.takeLexical = !lexicalTurn;
      if (!lexicalTurn) takeCondition = true;
      const lexical = lexicalTurn ? this.lexicalCandidates[cursor.lexicalIndex++]! : null;
      const vector = lexicalTurn ? null : (cursor.vectorIndex < this.vectorCandidates.length ? this.vectorCandidates[cursor.vectorIndex++]! : null);
      if (lexical === null && vector === null) break;
      if (!this.nominated.attempt(lexical, vector, vector === null ? null : this.native.vectorBinding)) break;
    }
    const pending = cursor.lexicalIndex < this.lexicalCandidates.length || cursor.vectorIndex < this.vectorCandidates.length
      || conditionIndex < conditions.length;
    if (!stopAtRootLimit) this.limited ||= pending;
    return pending;
  }

  private discoverConditions(preference?: QuestionTimePreference): readonly ConditionVectorRoot[] {
    const demands = this.capture?.associate;
    if (!this.conditionsEnabled || demands?.status !== "ready") return [];
    const discovery = discoverConditionVectors({
      repository: this.repository, query: this.input, demands, preference, meter: this.meter,
      retainKey: (candidate, cosine, conditionScores) => this.statements?.consider(sourceIndexNativeRootKey(candidate.source),
        this.native.queryCosine(candidate.embedding) ?? -1, candidate.embedding, candidate.source, conditionScores ?? cosine),
      absorbNativeBytes: bytes => { this.nativeBytes += bytes; },
      refused: refusal => { this.limited = true; this.resourceRefusals.push(refusal); }
    });
    const outcome = applyConditionDiscoveryOutcome(discovery, this.native.vector);
    this.native.vector = outcome.vector;
    this.limited ||= outcome.limited;
    return discovery.candidates;
  }

  private nominateConditionTail(conditions: readonly ConditionVectorRoot[], protectedHeadKeys: readonly string[] = []): void {
    const { max_attempts, max_roots } = this.input.allowance;
    const end = Math.min(max_roots, this.nominations.size + (max_roots <= 16 ? max_roots : 6));
    for (const candidate of conditions) {
      if (this.nominations.size + protectedHeadKeys.filter(key => !this.nominations.has(key)).length >= end || this.counts.attempted >= max_attempts) break;
      if (this.nominations.has(sourceIndexNativeRootKey(candidate.source))) continue;
      if (!this.nominated.attempt(null, candidate, candidate.binding, true)) break;
    }
  }

  private populateConditionIndexMembers(): void {
    const meter = this.listingMeter!;
    const targetCount = this.capture?.indexMembers ?? 0;
    for (const { source, binding } of this.conditionOverflow) {
      if (this.indexMembers.length >= targetCount) break;
      const key = sourceIndexNativeRootKey(source);
      if (this.nominations.has(key) || this.indexMemberKeys.has(key)) continue;
      const admission = this.repository.admitQueryCandidate(source, binding, meter.remaining());
      meter.charge(admission.resources.work, admission.resources.memory_bytes, "condition index member admission");
      if (admission.status === "resource_limited") break;
      if (admission.status !== "ready") continue;
      meter.charge(1 + (admission.scope_class?.length ?? 0), 0, "condition index member scope admission");
      if (this.admitScope(admission.scope_class, source) === "admitted") this.retainIndexMember(key, source);
    }
  }

  /** Bounded by the requested count and kept off the ledger the nominated prefix and association share. */
  private retainIndexMember(key: string, source: SourceIndexTarget): void {
    if (this.indexMembers.length >= (this.capture?.indexMembers ?? 0) || this.indexMemberKeys.has(key)) return;
    this.indexMemberKeys.add(key); this.indexMembers.push(source);
  }

  private indexMemberAdmission() {
    return { retainIndexMember: (key: string, source: SourceIndexTarget) => this.retainIndexMember(key, source),
      repository: this.repository, vectorBinding: this.native.vectorBinding, admitScope: this.admitScope,
      unboundAdmissions: this.nominated.unboundAdmissions, boundAdmissions: this.nominated.boundAdmissions,
      ...(this.listingMeter === undefined ? {} : { listingMeter: this.listingMeter }) };
  }

  private populateThreeWayIndexMembers(targetCount: number): void {
    interleaveThreeWayIndexMembers({
      lanes: [this.lexicalCandidates, this.native.rawVectorCandidates, this.native.statementVectorCandidates],
      targetCount, maxExtraAttempts: targetCount * 4, indexMembers: this.indexMembers,
      seen: new Set([...this.nominations.keys(), ...this.indexMemberKeys]), ...this.indexMemberAdmission()
    });
  }

  private absorb(resources: SourceIndexQueryResources): void {
    this.nativeBytes += resources.native_bytes;
    this.meter.charge(resources.work, 0, "source index bounded native phase");
    this.meter.charge(0, resources.memory_bytes, "source index bounded native phase");
  }
}
