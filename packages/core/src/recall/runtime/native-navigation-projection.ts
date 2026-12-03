import { memoryRecallTarget, sourceGoldRootIdentity, sourceIndexNativeRootKey, sourceIndexNavigationLocation, hashContentDigest, SourceSemanticResourceLedger, SourceSemanticResourceExhausted,
  type FieldValue, type IndexEntry, type RecallNavigationWitness, type RecallTargetRef } from "@do-soul/alaya-protocol";
import { sourceFactKey } from "../conditional-field/engine/binding-environment.js";
import type { FieldEngineState } from "../conditional-field/engine/field-engine.js";
import { fieldContractSha256 } from "../../shared/field-hash.js";
import { orderNativeFieldAccess, type NativeRouteLane, type NativeRouteOccurrence } from "./native-route-opportunity.js";
import type { EvidenceCoverageInjection } from "../../source-index/statement-association.js";
import { compareFieldValues } from "./index-continuation.js";
import { CoreError } from "../../shared/errors.js";

/** Field membership is observed before access ordering. The native opportunity
 * owner sees the complete captured occurrences, including duplicate source hits,
 * and the observed memory-FTS lane. No separately selected pages are concatenated.
 *
 * The returned status keeps three distinct facts apart: a total navigation order,
 * a non-total order where a bound root lacks its captured catalog position, and a
 * refused ordering because the resource ledger was exhausted. A non-total order is
 * navigation incompleteness, not a retryable resource interruption.
 */
export type NativeFieldNavigation = Readonly<{ retained_bytes: number }> & (
  | Readonly<{ status: "ordered"; witnessFor: (target: RecallTargetRef) => RecallNavigationWitness | undefined;
    values: Readonly<{ size: number; at: (index: number) => FieldValue | undefined }> }>
  | Readonly<{ status: "non_total"; missing_record_ids: readonly string[];
    witnessFor: (target: RecallTargetRef) => RecallNavigationWitness | undefined;
    values: Readonly<{ size: number; at: (index: number) => FieldValue | undefined }> }>
  | Readonly<{ status: "resource_refused";
    constraints?: Readonly<{ work?: Readonly<{ required: number; available: number }>;
      memory?: Readonly<{ required: number; available: number }> }>;
    witnessFor: (target: RecallTargetRef) => RecallNavigationWitness | undefined;
    values: Readonly<{ size: number; at: (index: number) => FieldValue | undefined }> }>);

const WITNESS_BYTES = 128;
const VARIANT_BYTES = 64;

/** Fitted rows and a pending explanation page can outlive the ordering tables. */
export function releasableNavigationBytes(navigation: NativeFieldNavigation | undefined,
  delivered: readonly IndexEntry[], pending: readonly IndexEntry[] | undefined): number {
  if (navigation === undefined) return 0;
  const borrowed = new Set<RecallNavigationWitness>();
  for (const entry of delivered) {
    if (entry.navigation === undefined) continue;
    const witness = navigation.witnessFor(entry.target);
    if (witness !== undefined) borrowed.add(witness);
  }
  for (const entry of pending ?? []) {
    if (entry.navigation !== undefined && navigation.witnessFor(entry.target) === entry.navigation) {
      borrowed.add(entry.navigation);
    }
  }
  return navigation.retained_bytes - navigationWitnessBytes(borrowed);
}

function navigationWitnessBytes(witnesses: Iterable<RecallNavigationWitness>): number {
  let bytes = 0;
  for (const witness of witnesses) {
    bytes += WITNESS_BYTES + (witness.evidence_variant === undefined ? 0 : VARIANT_BYTES);
  }
  return bytes;
}

export type NativeNavigationObservation = Readonly<{
  status: "ordered" | "non_total" | "resource_refused"; total: number; truncated: boolean;
  navigation_refusal?: Readonly<{ phase: string; constraints: SourceSemanticResourceExhausted["constraints"] | null }>;
  entries: readonly Readonly<{ target: RecallTargetRef; access_ordinal: number | null }>[];
  /** Positions are 1-based within the source order before the permutation. */
  evidence_coverage?: Readonly<{ status: "permuted" | "unchanged" | "resource_refused" | "not_run"; statements: number | null;
    top_source_positions: readonly (number | null)[] | null; injections: readonly EvidenceCoverageInjection[];
    variants?: readonly Readonly<{ statement: number; root_position: number }>[]; reason: string | null }>;
}>;

function captureNativeNavigation(state: FieldEngineState, meter: SourceSemanticResourceLedger) {
    const digest = hashContentDigest(state.observation_query_text ?? "", fieldContractSha256);
    const lanes = new Map<NativeRouteLane["lane"], NativeRouteOccurrence[]>([
      ["original-lexical", []], ["original-vector", []], ["hint-lexical", []], ["hint-vector", []]
    ]);
    const timeOccurrences: NativeRouteOccurrence[] = [];
    const sourceKeys = new Map<string, string>();
    const pool = new Map<string, { record_id: string; catalog_position: number | null }>();
    const associations: { occurrence_reference: string; root_key: string; record_id: string }[] = [];
    const navigation = new Map<string, RecallNavigationWitness>();
    const catalog = new Map<string, RecallNavigationWitness>();
    for (const target of state.native_sources?.admitted_roots ?? []) {
      const key = sourceFactKey(target), position = state.native_sources?.catalog_positions?.[sourceGoldRootIdentity(target)];
      meter.charge(1, 0, "bound source catalog position");
      pool.set(key, { record_id: key, catalog_position: position ?? null });
      if (position !== undefined) catalog.set(key, { contract: "native-query-navigation.v1", query_digest: digest,
        view: "original", operator: "bound_catalog", ordinal: position, reference: `catalog:${position}` });
    }
    const memory: NativeRouteOccurrence[] = [];
    const append = (key: string, occurrence: NativeRouteOccurrence, witness: RecallNavigationWitness) => {
      meter.charge(1, 0, "field navigation occurrence");
      if (!pool.has(key)) pool.set(key, { record_id: key, catalog_position: null });
      associations.push({ occurrence_reference: occurrence.reference, root_key: key, record_id: key });
      navigation.set(occurrence.reference, witness);
    };
    for (const occurrence of state.native_sources?.witness ?? []) {
      meter.charge(1, 0, "native occurrence scope association");
      const route = occurrence.route, key = sourceFactKey(occurrence.source.target);
      if (state.native_sources?.admitted_roots !== undefined && !pool.has(key)) continue;
      sourceKeys.set(sourceIndexNativeRootKey(occurrence.source), key);
      if (occurrence.domain !== undefined && (occurrence.view !== "original" || route.kind !== "lexical")) {
        throw new CoreError("OBLIGATION_VIOLATION", "Question-time capture requires original-query lexical provenance");
      }
      const lane = occurrence.domain === "question_time" ? timeOccurrences
        : lanes.get(`${occurrence.view}-${occurrence.route.kind}`)!;
      const queryDigest = state.native_sources?.navigation_digests?.[occurrence.view]
        ?? (occurrence.view === "original" ? state.native_sources?.result?.navigation_digest ?? undefined : undefined);
      if (queryDigest === undefined) throw new CoreError("OBLIGATION_VIOLATION", "Hint occurrence lacks its query identity");
      const window = route.kind === "vector" && route.window?.status === "available" ? route.window.window : undefined;
      const location = sourceIndexNavigationLocation(occurrence.source, window);
      const witness: RecallNavigationWitness = { contract: "native-query-navigation.v1", query_digest: queryDigest,
        view: occurrence.view, operator: route.kind === "lexical" ? "source_lexical" : "source_vector",
        ordinal: occurrence.residual === true ? route.native_rank - 1 : lane.length,
        native_rank: route.native_rank, reference: occurrence.reference,
        ...(occurrence.domain === undefined ? {} : { domain: occurrence.domain }),
        ...(route.kind !== "vector" || route.representation === undefined ? {} : { vector_representation: route.representation }),
        ...(location === undefined ? {} : { location }) };
      if (occurrence.residual === true) {
        // Replaying local ranks as one interleaved combined lane would give them
        // a different meaning. These roots already have a settled access order.
        const position = pool.get(key)?.catalog_position ?? occurrence.attempt;
        pool.set(key, { record_id: key, catalog_position: position });
        catalog.set(key, witness);
        continue;
      }
      const row = { reference: occurrence.reference, root_key: key, native_rank: route.native_rank };
      append(key, row, witness); lane.push(row);
    }
    const seedRegions = state.residuals.filter(row => row.kind === "seed").map(row => `${row.region_id}:`);
    for (const observation of state.observations) {
      meter.charge(1, 0, "field navigation observation");
      if (!seedRegions.some(prefix => observation.observation_id.startsWith(prefix))
        || observation.applicability.verdict === "false") continue;
      const target = observation.target ?? memoryRecallTarget({ workspace_id: state.observation_workspace_id!,
        object_id: observation.object_id, source_revision: observation.source_revision });
      if (target.kind !== "memory_entry") continue;
      const key = sourceFactKey(target), reference = `memory:${observation.observation_id}`;
      const row = { reference, root_key: key, native_rank: memory.length + 1 };
      append(key, row, { contract: "native-query-navigation.v1", query_digest: digest, view: "original",
        operator: "memory_lexical", ordinal: memory.length, reference });
      memory.push(row);
    }
    const input = { lanes: [...lanes].map(([lane, occurrences]): NativeRouteLane => ({ lane, scope: digest,
      ...(occurrences.length === 0 ? { state: "measured-empty" } : { state: "exact-captured", occurrences }) })),
      memory: { lane: "memory-lexical" as const, scope: digest,
        ...(memory.length === 0 ? { state: "measured-empty" as const }
          : { state: "exact-captured" as const, occurrences: memory }) },
      pool: [...pool.values()], acquired_root_keys: [...new Set(associations.map(row => row.root_key))], associations,
      unvisited_sources: state.native_sources?.result?.completion !== "complete",
      ...(state.native_sources?.association === undefined ? {} : { association: { ...state.native_sources.association,
        roots: state.native_sources.association.roots.map(key => sourceKeys.get(key) ?? key) } }),
      ...(state.native_sources?.question_time_order === undefined ? {} : { question_time: {
        root_order: state.native_sources.question_time_order.map(key => sourceKeys.get(key) ?? key),
        ...(state.native_sources.question_time_agreed_prefix === undefined
          || state.native_sources.question_time_agreed_prefix.length === 0 ? {}
          : { agreed_head_prefix: state.native_sources.question_time_agreed_prefix.map(key => sourceKeys.get(key) ?? key) }),
        capture: { lane: "question-time-lexical" as const, scope: digest,
          ...(timeOccurrences.length === 0 ? { state: "measured-empty" as const }
            : { state: "exact-captured" as const, occurrences: timeOccurrences }) }
      } }) };
    if (timeOccurrences.length > 0 && input.question_time === undefined) {
      throw new CoreError("OBLIGATION_VIOLATION", "Question-time capture lacks its bounded preference order");
    }
    // The ordering owner receives field-owned references and returns a bounded
    // trace. Charge that trace's containers, not a deep copy of the same values.
    meter.charge(4 + associations.length + pool.size, WITNESS_BYTES * (associations.length + pool.size + 5), "field navigation frames");
    return { input, navigation, catalog };
}

export function nativeNavigationProjection(state: FieldEngineState, values: readonly FieldValue[],
  meter: SourceSemanticResourceLedger,
  observe?: (capture: () => NativeNavigationObservation) => void): NativeFieldNavigation {
  const initial = { work: meter.work, bytes: meter.bytes, spentWork: meter.spentWork };
  const witnesses = new Map<string, RecallNavigationWitness>();
  let retainedBytes = 0;
  try {
    const { input, navigation, catalog } = captureNativeNavigation(state, meter);
    // Keep the mandatory coordinate/reference pass and a conservative comparison allowance
    // available even if optional evidence coverage spends its entire child grant and then refuses.
    const coordinates = input.lanes.reduce((sum, lane) => sum + (lane.state === "exact-captured" ? lane.occurrences.length : 0), 0)
      + (input.memory.state === "exact-captured" ? input.memory.occurrences.length : 0)
      + (input.question_time?.capture.state === "exact-captured" ? input.question_time.capture.occurrences.length : 0) + catalog.size;
    const ordered = orderNativeFieldAccess(input, meter, {
      work_units: coordinates + values.length + values.length * values.length,
      memory_bytes: values.length * 16 });
    // A bound source without a captured catalog position may still be returned,
    // but cannot manufacture a total navigation order or a native hit witness.
    const nativeIds = "preferred_record_ids" in ordered ? ordered.preferred_record_ids
      : ordered.status === "ordered" ? ordered.record_ids
        : ordered.trace.filter(row => row.decision === "placed").map(row => row.record_id);
    const recordIds = [...nativeIds];
    const bracket = state.native_sources?.short_turn_bracket;
    if (bracket !== undefined) {
      const key = sourceFactKey(bracket.target), index = recordIds.indexOf(key);
      const headKeys = new Set(recordIds.slice(0, 5));
      const head = new Set(values.filter(value => headKeys.has(sourceFactKey(value.state.target)))
        .map(value => value.state.target).flatMap(target => target.kind === "source_evidence" ? [target.root_id] : []));
      if (index >= 5 && bracket.anchors.every(anchor => head.has(anchor))) {
        recordIds.splice(index, 1);
        recordIds.splice(5, 0, key);
      }
    }
    const positions = new Map(recordIds.map((key, index) => [key, index]));
    // Keep the complete order and its access ordinals. Only current field values
    // can borrow a witness in projection; the other captured roots are scratch.
    meter.charge(values.length, values.length * 16, "field navigation value references");
    const fieldKeys = new Set<string>();
    const result: FieldValue[] = [];
    for (const value of values) {
      fieldKeys.add(sourceFactKey(value.state.target));
      result.push(value);
    }
    const observations = state.native_sources?.task_observations ?? [];
    meter.charge(observations.length, observations.length * 32, "source task observation coordinates");
    const tasks = new Map(observations.map(item => [sourceFactKey(item.observation.source), item]));
    for (const row of ordered.trace) if (row.decision === "placed") {
      meter.charge(1, 0, "field access coordinate");
      if (!fieldKeys.has(row.record_id)) continue;
      const task = tasks.get(row.record_id);
      const witness = { ...navigation.get(row.occurrence.reference)!, access_ordinal: positions.get(row.record_id)!,
        ...(task === undefined ? {} : { task_observation: task }) };
      witnesses.set(row.record_id, witness);
    }
    for (const [key, witness] of catalog) if (!witnesses.has(key) && positions.has(key)) {
      meter.charge(1, 0, "bound catalog access coordinate");
      if (!fieldKeys.has(key)) continue;
      const task = tasks.get(key);
      const placed = { ...witness, access_ordinal: positions.get(key)!,
        ...(task === undefined ? {} : { task_observation: task }) };
      witnesses.set(key, placed);
    }
    for (const variant of "evidence_variants" in ordered ? ordered.evidence_variants : []) {
      const witness = witnesses.get(variant.root);
      if (witness === undefined) continue;
      meter.charge(1, VARIANT_BYTES, "evidence witness variant");
      witnesses.set(variant.root, { ...witness, evidence_variant: { condition: variant.statement, support_span: variant.support_span } });
    }
    for (const opening of "evidence_openings" in ordered ? ordered.evidence_openings : []) {
      const witness = witnesses.get(opening.root);
      if (witness === undefined || witness.evidence_variant !== undefined) continue;
      meter.charge(1, VARIANT_BYTES, "evidence witness opening");
      witnesses.set(opening.root, { ...witness, evidence_variant: { ...(opening.statement === undefined ? {} : { condition: opening.statement }), support_span: opening.support_span } });
    }
    result.sort((left, right) => {
      meter.charge(1, 0, "field navigation comparison");
      return (positions.get(sourceFactKey(left.state.target)) ?? Number.MAX_SAFE_INTEGER)
        - (positions.get(sourceFactKey(right.state.target)) ?? Number.MAX_SAFE_INTEGER)
        || compareFieldValues(left, right, "canonical");
    });
    // The field navigation frames fund each surviving witness. The lane capture,
    // order trace, coverage workspace and coordinate tables end here.
    retainedBytes = WITNESS_BYTES + navigationWitnessBytes(witnesses.values()) + result.length * 8
      + (ordered.status === "ordered" ? 0 : ordered.missing_record_ids.length * 8);
    const shared = { retained_bytes: retainedBytes, witnessFor: (target: RecallTargetRef) => witnesses.get(sourceFactKey(target)),
      values: { size: result.length, at: (index: number) => result[index] } };
    try { observe?.(() => ({ status: ordered.status === "ordered" ? "ordered" : "non_total", total: result.length,
      evidence_coverage: input.association === undefined ? { status: "not_run", statements: null,
        top_source_positions: null, injections: [], reason: "coverage_absent_at_navigation" }
        : "evidence_coverage" in ordered ? ordered.evidence_coverage : undefined,
      truncated: result.length > 128, entries: result.slice(0, 128).map(value => ({ target: structuredClone(value.state.target),
        access_ordinal: witnesses.get(sourceFactKey(value.state.target))?.access_ordinal ?? null })) })); }
    catch { /* Diagnostic capture cannot change the native result. */ }
    return ordered.status === "ordered"
      ? { status: "ordered", ...shared }
      : { status: "non_total", missing_record_ids: ordered.missing_record_ids, ...shared };
  } catch (error) {
    if (!(error instanceof SourceSemanticResourceExhausted)) throw error;
    // Detach nested costs: the operational refusal below still reads this error.
    try { observe?.(() => ({ status: "resource_refused", total: values.length, truncated: values.length > 0,
      entries: [], navigation_refusal: { phase: error.phase, constraints: structuredClone(error.constraints ?? null) } })); }
    catch { /* Refusal evidence cannot replace the native resource outcome. */ }
    // Never substitute another order on resource failure or commit a partial sort.
    return { status: "resource_refused" as const, retained_bytes: 0,
      ...(error.constraints === undefined ? {} : { constraints: {
        ...(error.constraints.work === undefined ? {} : { work: {
          required: meter.spentWork - initial.spentWork + error.constraints.work.required, available: initial.work } }),
        ...(error.constraints.memory === undefined ? {} : { memory: {
          required: initial.bytes - meter.bytes + error.constraints.memory.required, available: initial.bytes } })
      } }),
      witnessFor: (_target: RecallTargetRef): RecallNavigationWitness | undefined => undefined,
      values: { size: 0, at: (_index: number): FieldValue | undefined => undefined } };
  } finally {
    meter.bytes = initial.bytes - retainedBytes;
  }
}
