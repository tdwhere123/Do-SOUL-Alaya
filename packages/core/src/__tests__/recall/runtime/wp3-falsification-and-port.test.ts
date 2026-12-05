import { performance } from "node:perf_hooks";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  TaskDeliveryReceiptSchema,
  SourceSemanticResourceExhausted,
  SourceSemanticResourceLedger,
  SoulMemorySearchResponseWireSchema,
  canonicalJson,
  deepFreeze,
  indexEntryCacheKey,
  projectPassageRecallResponse,
  sourceGoldRootIdentity,
  sourceRecallTarget,
  type GroundedObservation,
  type GuardConstraint,
  type HostSpanCatalog,
  type RecallPolicy,
  type RecallTaskEvidenceContext,
  type ScopeCertificate,
  type ScopeExtractionReceipt,
  type ScopeInventoryPin,
  type SourceExposureDescriptor,
  type TaskContract
} from "@do-soul/alaya-protocol";
import { SqliteFieldSourceRecordRepo, type StorageDatabase } from "@do-soul/alaya-storage";
import {
  RecallService,
  admitGroundedDifferenceEdge,
  admitGroundedObservation,
  capableRecallConsumerDeclaration,
  captureIndexPreviews,
  captureIndexSourceMetadata,
  computeExtractionCoverageDigest,
  computeInventoryManifestDigest,
  encodeIndexResults,
  encodeRecallPageResponse,
  issueHostSpanCatalog,
  requireHostSpan,
  runConditionalFieldRecallWithReceipt,
  verifyDecodedDeliveryEvidence,
  type ConditionalFieldRecallPort
} from "../../../index.js";
import { preparedDeliveryId } from "../../../recall/runtime/index-continuation.js";
import type { ConditionalFieldRecallRequest } from "../../../recall/runtime/recall-service-runner-types.js";
import { buildTaskDeliveryReceiptForExecution, verifyTaskDeliveryForExecution } from "../../../recall/runtime/task-evidence-page-selection.js";
import { projectCompactRecallWithinAllowance } from "../../../recall/runtime/recall-final-projection.js";
import { fieldSha256, hashedOriginalRecord } from "../../../../../../packages/storage/src/__tests__/repos/field/field-contract-fixture.js";
import { readersFor } from "../conditional-field-oracle/bound-producer.js";
import { NOW, WS, openSourceSlice } from "../conditional-field/vertical/source-slice.js";
import { createDependencies, createTaskSurface } from "../recall-service-test-fixtures.js";

const databases = new Set<StorageDatabase>();
afterEach(() => {
  for (const db of databases) db.close();
  databases.clear();
});

function makeExp(root_id: string, source_version: string, content_digest: string, text: string): SourceExposureDescriptor {
  return { workspace_id: WS, root_id, source_version, content_digest, start_byte: 0, end_byte: Buffer.byteLength(text, "utf8"), text };
}

function catWith(exp: SourceExposureDescriptor, subs: readonly string[]): HostSpanCatalog {
  return issueHostSpanCatalog(exp, {
    requested_subspans: subs.map((s) => {
      const idx = exp.text.indexOf(s);
      const rel_start = Buffer.byteLength(exp.text.slice(0, idx), "utf8");
      return { rel_start, rel_end: rel_start + Buffer.byteLength(s, "utf8") };
    })
  });
}

function admitObs(cat: HostSpanCatalog, id: string, sub: string, taskRevision = "rev-f"): GroundedObservation {
  const res = admitGroundedObservation(cat, {
    observation_id: id, task_revision: taskRevision, root_id: cat.exposure.root_id,
    source_version: cat.exposure.source_version, content_digest: cat.exposure.content_digest,
    mention_span_id: requireHostSpan(cat, sub).span_id, canonical_key: sub,
    subject_match: "true", category_match: "true", realization_state: "realized_current", temporal_reading: { kind: "undated" }
  });
  if (res.status !== "admitted") throw new Error(res.reason);
  return res.observation;
}

function buildClosedCert(domainId: string, taskRevision: string, exposures: readonly SourceExposureDescriptor[], observations: readonly GroundedObservation[]): ScopeCertificate {
  const pins: ScopeInventoryPin[] = exposures.map((e) => ({ workspace_id: e.workspace_id, root_id: e.root_id, source_version: e.source_version, content_digest: e.content_digest, byte_length: e.end_byte }));
  const receipts: ScopeExtractionReceipt[] = exposures.map((e) => ({
    workspace_id: e.workspace_id, root_id: e.root_id, source_version: e.source_version, content_digest: e.content_digest,
    covered_intervals: [[e.start_byte, e.end_byte]],
    observation_ids: observations.filter((o) => o.workspace_id === e.workspace_id && o.root_id === e.root_id && o.source_version === e.source_version).map((o) => o.observation_id)
  }));
  return {
    status: "exhausted_under_contract", domain_id: domainId, task_revision: taskRevision,
    manifest_digest: computeInventoryManifestDigest(pins), inventory_pins: pins,
    observed_coverage_digest: computeExtractionCoverageDigest(receipts), extraction_receipts: receipts,
    closure_basis: "complete_authorized_inventory", conditional_on_extraction: true
  };
}

function buildLiveSqliteRecallService(slice: Awaited<ReturnType<typeof openSourceSlice>>, records: readonly ReturnType<typeof hashedOriginalRecord>[], rev: string): RecallService {
  const baseReaders = readersFor(slice);
  return new RecallService({
    ...createDependencies().dependencies,
    now: () => NOW,
    observerReaders: {
      ...baseReaders,
      snapshotPin: () => ({ source_revision: rev, applied_at: NOW }),
      nominateSources: () => {
        const targets = records.map((r) => sourceRecallTarget({
          workspace_id: WS, root_kind: "source_record", root_id: r.record_id,
          source_version: r.source_version, content_digest: r.content_digest, evidence_object_id: r.evidence_object_id
        }));
        return { result: null, witness: [], admitted_roots: targets, catalog_positions: Object.fromEntries(targets.map((t, idx) => [sourceGoldRootIdentity(t), idx])) };
      }
    }
  });
}

describe("WP3 Post-Decode Falsification, companion_wire Binding & Cross-Worker Port", () => {
  it("enforces Theorem 1 & Theorem 5(1) post-decode revocation across member_index, fragment drop, truncation, page_delta corruption, edge witness drop, and mismatched companion_wire", async () => {
    const slice = await openSourceSlice((db) => databases.add(db));
    const repo = new SqliteFieldSourceRecordRepo(slice.database, fieldSha256);
    const w1 = hashedOriginalRecord(WS, "dog Luna", "src-f1"), w2 = hashedOriginalRecord(WS, "dog Milo", "src-f2");
    for (const rec of [w1, w2]) repo.insert(rec);
    const service = buildLiveSqliteRecallService(slice, [w1, w2], "rev-falsify");

    const exp1 = makeExp(w1.record_id, w1.source_version, w1.content_digest, w1.source_body!);
    const exp2 = makeExp(w2.record_id, w2.source_version, w2.content_digest, w2.source_body!);
    const cat1 = catWith(exp1, ["dog Luna"]), cat2 = catWith(exp2, ["dog Milo"]);
    const obs1 = admitObs(cat1, "f-obs-1", "dog Luna"), obs2 = admitObs(cat2, "f-obs-2", "dog Milo");
    const diff12 = admitGroundedDifferenceEdge({ edge_id: "f-diff", left_observation_id: "f-obs-1", right_observation_id: "f-obs-2", epistemic_status: "structural_exact" }, [obs1, obs2], [cat1, cat2]);
    const contract: TaskContract = {
      contract_version: 1, task_revision: "rev-f", query_digest: "qd-f", query_tokens: ["dog", "pets"],
      objective: { kind: "exact_count" }, subject_requirement: "attributed_match", temporal_requirement: { kind: "any" }, allowed_realization_states: ["realized_current"],
      declared_scope: { domain_id: "dom-f", scope_kind: "frozen_authorized_subset", authorized_inventory_pins: [exp1, exp2].map((e) => ({ workspace_id: e.workspace_id, root_id: e.root_id, source_version: e.source_version, content_digest: e.content_digest, byte_length: e.end_byte })) }
    };
    const closedCert = buildClosedCert("dom-f", "rev-f", [exp1, exp2], [obs1, obs2]);
    const evidence: RecallTaskEvidenceContext = { mode: "select", contract, observations: [obs1, obs2], difference_edges: [diff12], scope_certificate: closedCert };

    const basePolicy = service.buildDefaultPolicy("chat", "wp3-falsify", NOW);
    const policy: RecallPolicy = { ...basePolicy, coarse_filter: { ...basePolicy.coarse_filter, deterministic_match: { ...basePolicy.coarse_filter.deterministic_match, scope_filter: null } }, fine_assessment: { ...basePolicy.fine_assessment, budgets: { ...basePolicy.fine_assessment.budgets, max_entries: 2, max_total_tokens: 2000 } } };
    const passageRes = await service.recall({ workspaceId: WS, taskSurface: { ...createTaskSurface(), display_name: "dog" }, strategy: "chat", queryText: "dog", policyOverride: policy, pageBudget: 2, result_kind_view: "source_only", response_view: "passage", task_evidence: evidence, ...capableRecallConsumerDeclaration() });
    const basePassageReceipt = TaskDeliveryReceiptSchema.parse(passageRes.execution_receipt?.task_delivery_receipt);
    expect(basePassageReceipt.encoder_id).toBe("passage_v1");
    expect(basePassageReceipt.semantic_status).toBe("certified_complete");
    expect(basePassageReceipt.anytime_bounds?.encoder_fit_verified).toBe(true);

    const wireRes = await service.recall({ workspaceId: WS, taskSurface: { ...createTaskSurface(), display_name: "dog" }, strategy: "chat", queryText: "dog", policyOverride: policy, pageBudget: 2, result_kind_view: "source_only", task_evidence: evidence, ...capableRecallConsumerDeclaration() });
    const previews = captureIndexPreviews(wireRes.index, {}, WS), metadata = captureIndexSourceMetadata(wireRes.index);
    const pageDeltaIndex = { ...wireRes.index, representation: { ...wireRes.index.representation, disclosure_codec: "page_delta" as const } };
    const encodedRows = encodeIndexResults(pageDeltaIndex, previews, 2000, metadata);
    const wireInput = { delivery_id: `delivery_${wireRes.issued_delivery_id ?? "pd"}`, index: pageDeltaIndex, results: encodedRows,
      active_constraints: [], active_constraints_count: null, active_constraints_completeness: "incomplete" as const, degradation_reason: null };
    const pageDeltaWire = encodeRecallPageResponse(wireInput);
    assertConcurrentProjectionAllowance(wireInput, pageDeltaWire);
    assertPreparedWireOwnership(wireInput, pageDeltaWire);
    const baseVerifyOpts = {
      workspace_id: WS, request_digest: "req-f", snapshot_id: wireRes.index.snapshot_id, program_kind: "native_query",
      selector_mode: "select" as const, candidate_count: 2, selected_roots: [w1.record_id, w2.record_id], task_evidence: evidence,
      stage_timings_ms: { compile_ms: 1, acquire_ms: 0, observe_ms: 1, select_ms: 1, encode_ms: 1, verify_ms: 0, total_ms: 4 },
      resource_vector: { max_encoded_bytes: 1_000_000, max_total_tokens: 2000, max_total_tokens_unit: "utf8_bytes" as const, page_budget: 2, work_units_spent: 10, memory_bytes_spent: 100, native_bytes_read: 50, provider_calls: 0, garden_enqueue: 0 as const, open_actions_taken: 0 }
    };

    const pdReceipt = verifyDecodedDeliveryEvidence({ ...baseVerifyOpts, wire: pageDeltaWire });
    const { scope_certificate: _certificate, ...openEvidence } = evidence;
    const verifiedOpen = verifyDecodedDeliveryEvidence({ ...baseVerifyOpts, wire: pageDeltaWire, task_evidence: openEvidence });
    expect(verifiedOpen).toMatchObject({
      scope_status: "open",
      evidence_synthesis: { confirmed_component_count: 2 },
      operand_pins: [{ observation_id: "f-obs-1" }, { observation_id: "f-obs-2" }]
    });
    const projectedPassage = projectPassageRecallResponse(pageDeltaWire);
    const psvReceipt = verifyDecodedDeliveryEvidence({ ...baseVerifyOpts, wire: projectedPassage, companion_wire: pageDeltaWire });
    expect(psvReceipt.semantic_status).toBe("certified_complete");
    expect(psvReceipt.recoverable_observation_ids).toEqual(pdReceipt.recoverable_observation_ids);

    // Mismatched delivery_id companion_wire must fail binding and revoke certified_complete
    const mismatchedCompanionReceipt = verifyDecodedDeliveryEvidence({ ...baseVerifyOpts, wire: projectedPassage, companion_wire: { ...pageDeltaWire, delivery_id: "delivery_forged_other" } });
    expect(mismatchedCompanionReceipt.semantic_status).toBe("partial_with_bounds");
    expect(mismatchedCompanionReceipt.scope_status).toBe("open");
    expect(mismatchedCompanionReceipt.recoverable_observation_ids).toEqual([]);
    expect(mismatchedCompanionReceipt.certificate_assumptions).toContain("scope_invalidated:disclosure_decode_failed");

    // Duplicate rank: 1 on R01/R02 must fail single-authority projection binding
    const duplicateRankPassage = {
      ...projectedPassage,
      items: projectedPassage.items.map((item) => (item.kind === "source_passage" ? { ...item, rank: 1 } : item))
    };
    const duplicateRankReceipt = verifyDecodedDeliveryEvidence({ ...baseVerifyOpts, wire: duplicateRankPassage, companion_wire: pageDeltaWire });
    expect(duplicateRankReceipt.semantic_status).toBe("partial_with_bounds");
    expect(duplicateRankReceipt.scope_status).toBe("open");
    expect(duplicateRankReceipt.recoverable_observation_ids).toEqual([]);
    expect(duplicateRankReceipt.certificate_assumptions).toContain("scope_invalidated:disclosure_decode_failed");

    // Valid Wave 3B extraFragments outside base span must pass verification and recover grounded observation
    const firstEntry = pageDeltaWire.index!.entries.find((e) => e.target.kind === "source_evidence" && e.target.root_id === w1.record_id)!;
    const extraText = "dog Extra";
    const extraStart = 20;
    const extraEnd = extraStart + Buffer.byteLength(extraText, "utf8");
    const extraExp: SourceExposureDescriptor = {
      workspace_id: WS, root_id: w1.record_id, source_version: w1.source_version,
      content_digest: w1.content_digest, start_byte: extraStart, end_byte: extraEnd, text: extraText
    };
    const obsExtra = admitObs(catWith(extraExp, ["dog Extra"]), "f-obs-extra", "dog Extra");
    const enrichmentOpts = {
      enrichmentByEntryKey: {
        [indexEntryCacheKey(firstEntry)]: {
          extra_fragments: [{ start_byte: extraStart, end_byte: extraEnd, text: extraText }]
        }
      }
    };
    const enrichedPassage = projectPassageRecallResponse(pageDeltaWire, enrichmentOpts);
    const enrichedReceipt = verifyDecodedDeliveryEvidence({
      ...baseVerifyOpts, wire: enrichedPassage, companion_wire: pageDeltaWire,
      companion_projection_options: enrichmentOpts,
      task_evidence: { ...evidence, observations: [obs1, obs2, obsExtra] }
    });
    expect(enrichedReceipt.recoverable_observation_ids).toContain("f-obs-extra");
    expect(enrichedReceipt.dropped_or_stale_observation_ids).toEqual([]);

    const baseReceiptInput: ConditionalFieldRecallRequest = {
      workspace_id: WS,
      query_text: "dog",
      budget: { schema_version: 1, work_units: 1000, memory_bytes: 1_000_000, finalization_reserve: 50, page_budget: 2, min_envelope: 5 },
      snapshot_id: wireRes.index.snapshot_id,
      interpretation_clock: NOW,
      as_of: NOW,
      expires_at: NOW,
      readers: readersFor(slice),
      task_evidence: evidence
    };
    const schema = vi.spyOn(SoulMemorySearchResponseWireSchema, "parse");
    const previewLookup = vi.spyOn(previews, "get");
    try {
      expect(verifyTaskDeliveryForExecution({ input: baseReceiptInput, index: wireRes.index, previews, metadata,
        requestDigest: "zero-framing-work", programKind: "native_query",
        verificationMeter: new SourceSemanticResourceLedger({ work_units: 0, memory_bytes: 1_000_000 })
      })).toMatchObject({ status: "interrupted", resource: "work" });
      expect(previewLookup).not.toHaveBeenCalled();
      expect(schema).not.toHaveBeenCalled();
    } finally {
      schema.mockRestore();
      previewLookup.mockRestore();
    }
    const nullProviderReceipt = TaskDeliveryReceiptSchema.parse(buildTaskDeliveryReceiptForExecution({
      input: {
        ...baseReceiptInput,
        prepared_query: { receipt: { external_api_attempts: null } } as unknown as NonNullable<ConditionalFieldRecallRequest["prepared_query"]>
      },
      index: wireRes.index,
      previews,
      metadata,
      requestDigest: "req-prov-null",
      programKind: "native_query"
    }));
    expect(nullProviderReceipt.resource_vector.provider_calls).toBeNull();
    const threeProviderReceipt = TaskDeliveryReceiptSchema.parse(buildTaskDeliveryReceiptForExecution({
      input: {
        ...baseReceiptInput,
        prepared_query: { receipt: { external_api_attempts: 3 } } as unknown as NonNullable<ConditionalFieldRecallRequest["prepared_query"]>
      },
      index: wireRes.index,
      previews,
      metadata,
      requestDigest: "req-prov-three",
      programKind: "native_query"
    }));
    expect(threeProviderReceipt.resource_vector.provider_calls).toBe(3);

    const dirReceipt = verifyDecodedDeliveryEvidence({ ...baseVerifyOpts, wire: { ...pageDeltaWire, member_index: [{ label: "R11", root_id: "unopened-r11", date: null, line: "dog Rex hidden", producer: "first-message" as const, in_pool: true }] } });
    expect(dirReceipt.unopened_directory_labels).toEqual(["R11"]);
    expect(dirReceipt.semantic_status).toBe("partial_with_bounds");

    const droppedFragPassage = { ...projectedPassage, items: projectedPassage.items.map((item, idx) => idx === 1 && item.kind === "source_passage" ? { ...item, payload_available: false, fragments: [], coverage: { ...item.coverage, covered_intervals: [], more_before: "unknown" as const, more_after: "unknown" as const, next_offset: null } } : item) };
    expect(verifyDecodedDeliveryEvidence({ ...baseVerifyOpts, wire: droppedFragPassage, companion_wire: pageDeltaWire }).dropped_or_stale_observation_ids).toContain("f-obs-2");

    const truncatedWire = { ...pageDeltaWire, results: pageDeltaWire.results.map((r, idx) => idx === 1 && r.target.kind === "source_evidence" && r.target.span !== undefined ? { ...r, content_preview: "dog ", target: { ...r.target, span: { ...r.target.span, content_end: 4, content_complete: false } } } : r) };
    const truncatedReceipt = verifyDecodedDeliveryEvidence({ ...baseVerifyOpts, wire: truncatedWire, task_evidence: openEvidence });
    expect(truncatedReceipt.dropped_or_stale_observation_ids).toContain("f-obs-2");
    expect(truncatedReceipt.evidence_synthesis?.confirmed_component_count).toBeLessThan(2);
    expect(truncatedReceipt.operand_pins?.map(({ observation_id }) => observation_id)).not.toContain("f-obs-2");

    const brokenDeltaWire = { ...pageDeltaWire, results: pageDeltaWire.results.map((r, idx) => idx === 0 ? { ...r, source_disclosure: { v: 2 as const, "4": NOW } } : r) };
    expect(verifyDecodedDeliveryEvidence({ ...baseVerifyOpts, wire: brokenDeltaWire }).scope_status).toBe("open");

    const extExp = makeExp("ext-wit-root", "v1", `sha256:${"e".repeat(64)}`, "external witness link");
    const extDiff = admitGroundedDifferenceEdge({ edge_id: "f-diff-ext", left_observation_id: "f-obs-1", right_observation_id: "f-obs-2", supporting_spans: [requireHostSpan(catWith(extExp, ["external witness link"]), "external witness link")], epistemic_status: "structural_exact" }, [obs1, obs2], [catWith(extExp, ["external witness link"])]);
    expect(verifyDecodedDeliveryEvidence({ ...baseVerifyOpts, wire: pageDeltaWire, task_evidence: { ...evidence, difference_edges: [extDiff] } }).recoverable_edge_ids).toEqual([]);

    const undeliveredGuard: GuardConstraint = {
      expr: { op: "const", value: true },
      provenance: { kind: "source_witness", supporting_spans: extDiff.supporting_spans }
    };
    const unresolvedPrior: GuardConstraint = {
      expr: { op: "or", args: Array.from({ length: 7 }, (_, i) => ({ op: "var" as const, var_id: `premise-${i}` })) },
      provenance: { kind: "contract_prior", basis_ref: "unresolved-prior" }
    };
    for (const [threshold_k, observations, min, informative, guard_constraints] of [
      [1, [obs1, obs2], 1, true, []],
      [3, [obs1, obs2], 1, false, []],
      [3, [], 0, false, []],
      [3, [], 0, false, [unresolvedPrior]]
    ] as const) {
      const task_evidence: RecallTaskEvidenceContext = {
        mode: "select",
        contract: { ...contract, objective: { kind: "at_least_k", threshold_k } },
        observations,
        guard_constraints,
        scope_certificate: buildClosedCert("dom-f", "rev-f", [exp1, exp2], observations)
      };
      const verified = verifyDecodedDeliveryEvidence({ ...baseVerifyOpts, wire: pageDeltaWire, task_evidence });
      expect(verified).toMatchObject({
        semantic_status: guard_constraints.length === 0 ? "certified_complete" : "partial_with_bounds",
        scope_status: "exhausted_under_contract", has_informative_bound: true, task_answer_bounds: { min, max: observations.length }
      });
      const revoked = verifyDecodedDeliveryEvidence({
        ...baseVerifyOpts,
        wire: pageDeltaWire,
        task_evidence: { ...task_evidence, guard_constraints: [...guard_constraints, undeliveredGuard] }
      });
      expect(revoked.certificate_assumptions).toContain("scope_invalidated:dropped_edge_or_guard");
      expect(revoked.certificate_assumptions).toContain("scope_status:open");
      expect(revoked.certificate_assumptions).not.toContain("scope_status:exhausted_under_contract");
      expect(revoked).toMatchObject({
        semantic_status: "partial_with_bounds", scope_status: "open", has_informative_bound: informative
      });
      expect(revoked.task_answer_bounds).toEqual({ min, max: "unbounded" });
    }
    expect(canonicalJson(pdReceipt.receipt_digest)).toBeDefined();
  });

  it("forwards task_evidence and preserves anytime_bounds and worker request_digest across a JSON-roundtripping ConditionalFieldRecallPort", async () => {
    const slice = await openSourceSlice((db) => databases.add(db));
    const repo = new SqliteFieldSourceRecordRepo(slice.database, fieldSha256);
    const r1 = hashedOriginalRecord(WS, "dog Echo", "src-p1"), r2 = hashedOriginalRecord(WS, "dog Nova", "src-p2");
    for (const rec of [r1, r2]) repo.insert(rec);
    const baseReaders = readersFor(slice);
    const portReaders = {
      ...baseReaders,
      snapshotPin: () => ({ source_revision: "rev-port", applied_at: NOW }),
      nominateSources: () => {
        const targets = [r1, r2].map((r) => sourceRecallTarget({ workspace_id: WS, root_kind: "source_record", root_id: r.record_id, source_version: r.source_version, content_digest: r.content_digest, evidence_object_id: r.evidence_object_id }));
        return { result: null, witness: [], admitted_roots: targets, catalog_positions: Object.fromEntries(targets.map((t, idx) => [sourceGoldRootIdentity(t), idx])) };
      }
    };
    let workerTaskReceipt: ReturnType<typeof TaskDeliveryReceiptSchema.parse> | undefined;
    const jsonPort: ConditionalFieldRecallPort = {
      recall: async (input) => {
        const transported = JSON.parse(JSON.stringify(input)) as typeof input;
        const executed = runConditionalFieldRecallWithReceipt({ ...transported, readers: portReaders }, { issue: "defer" });
        workerTaskReceipt = TaskDeliveryReceiptSchema.parse(executed.execution_receipt.task_delivery_receipt);
        return JSON.parse(JSON.stringify({
          index: executed.index, previews: Object.fromEntries(captureIndexPreviews(executed.index, portReaders, WS)),
          source_metadata: captureIndexSourceMetadata(executed.index),
          ...(executed.delivery_id === undefined ? {} : { issued_delivery_id: executed.delivery_id }),
          execution_receipt: executed.execution_receipt
        })) as ReturnType<ConditionalFieldRecallPort["recall"]> extends Promise<infer R> ? R : never;
      }
    };
    const service = new RecallService({ ...createDependencies().dependencies, now: () => NOW, conditionalFieldPort: jsonPort });
    const exp1 = makeExp(r1.record_id, r1.source_version, r1.content_digest, r1.source_body!), exp2 = makeExp(r2.record_id, r2.source_version, r2.content_digest, r2.source_body!);
    const cat1 = catWith(exp1, ["dog Echo"]), cat2 = catWith(exp2, ["dog Nova"]);
    const obs1 = admitObs(cat1, "p-obs-1", "dog Echo", "rev-port"), obs2 = admitObs(cat2, "p-obs-2", "dog Nova", "rev-port");
    const diff = admitGroundedDifferenceEdge({ edge_id: "p-diff", left_observation_id: "p-obs-1", right_observation_id: "p-obs-2", epistemic_status: "structural_exact" }, [obs1, obs2], [cat1, cat2]);
    const contract: TaskContract = {
      contract_version: 1, task_revision: "rev-port", query_digest: "qd-port", query_tokens: ["dog"], objective: { kind: "exact_count" },
      subject_requirement: "attributed_match", temporal_requirement: { kind: "any" }, allowed_realization_states: ["realized_current"],
      declared_scope: { domain_id: "dom-port", scope_kind: "frozen_authorized_subset", authorized_inventory_pins: [exp1, exp2].map((e) => ({ workspace_id: e.workspace_id, root_id: e.root_id, source_version: e.source_version, content_digest: e.content_digest, byte_length: e.end_byte })) }
    };
    const res = await service.recall({
      workspaceId: WS, taskSurface: { ...createTaskSurface(), display_name: "dog" }, strategy: "chat", queryText: "dog",
      pageBudget: 2, result_kind_view: "source_only",
      task_evidence: { mode: "select", contract, observations: [obs1, obs2], difference_edges: [diff], scope_certificate: buildClosedCert("dom-port", "rev-port", [exp1, exp2], [obs1, obs2]) },
      ...capableRecallConsumerDeclaration()
    });
    const receipt = TaskDeliveryReceiptSchema.parse(res.execution_receipt?.task_delivery_receipt);
    expect(receipt.semantic_status).toBe("certified_complete");
    expect(receipt.observed_count_bounds).toMatchObject({ min: 2, max: 2 });
    expect(receipt.candidate_count).toBe(2);
    expect(receipt.stage_timings_ms.select_ms).toBeGreaterThanOrEqual(0);
    expect(receipt.request_digest).toBe(workerTaskReceipt?.request_digest);
    expect(`delivery_${preparedDeliveryId(receipt.request_digest, res.index)}`).toBe(receipt.delivery_id);
    expect(receipt.anytime_bounds).toMatchObject({ lower_bound_L: 2, upper_bound_U: 2, stop_reason: "optimal_exhausted", encoder_fit_verified: true });
    expect(receipt.resource_vector.provider_calls).toBe(0);

    // Direct RecallService.recall finalizes and verifies the exact returned receipt BEFORE acknowledging delivery across all views
    for (const view of ["full", "compact", "passage"] as const) {
      let useLongFloats = false;
      let tick = 0;
      const nowSpy = vi.spyOn(performance, "now").mockImplementation(() => {
        tick += 1;
        return useLongFloats ? 100 + tick * 1.12345678901234 : 1;
      });
      try {
        let ackCalls = 0;
        let discardCalls = 0;
        const measurePort: ConditionalFieldRecallPort = {
          recall: async (input) => {
            const transported = JSON.parse(JSON.stringify(input)) as typeof input;
            const executed = runConditionalFieldRecallWithReceipt({ ...transported, readers: portReaders }, { issue: "defer" });
            return JSON.parse(JSON.stringify({
              preparation_id: `prep-measure-${view}`,
              index: executed.index, previews: Object.fromEntries(captureIndexPreviews(executed.index, portReaders, WS)),
              source_metadata: captureIndexSourceMetadata(executed.index),
              ...(executed.delivery_id === undefined ? {} : { issued_delivery_id: executed.delivery_id }),
              execution_receipt: executed.execution_receipt
            })) as ReturnType<ConditionalFieldRecallPort["recall"]> extends Promise<infer R> ? R : never;
          },
          acknowledge: async () => { ackCalls += 1; },
          discard: async () => { discardCalls += 1; }
        };
        const measureService = new RecallService({ ...createDependencies().dependencies, now: () => NOW, conditionalFieldPort: measurePort });
        const intRes = await measureService.recall({
          workspaceId: WS, taskSurface: { ...createTaskSurface(), display_name: "dog" }, strategy: "chat", queryText: "dog",
          pageBudget: 1, result_kind_view: "source_only", response_view: view,
          task_evidence: { mode: "produce_only", contract, observations: [obs1] },
          ...capableRecallConsumerDeclaration()
        });
        const intBytes = intRes.execution_receipt!.task_delivery_receipt!.resource_vector.wire_bytes;
        const capBytes = intBytes + 4;

        ackCalls = 0;
        discardCalls = 0;
        useLongFloats = false;
        let preparationReturned = false;
        const tightPort: ConditionalFieldRecallPort = {
          recall: async (input) => {
            const transported = JSON.parse(JSON.stringify(input)) as typeof input;
            const { delivery_budget: _workerCap, ...workerInput } = transported;
            void _workerCap;
            const executed = runConditionalFieldRecallWithReceipt({ ...workerInput, readers: portReaders }, { issue: "defer" });
            useLongFloats = true;
            preparationReturned = true;
            return JSON.parse(JSON.stringify({
              preparation_id: `prep-tight-${view}`,
              index: executed.index, previews: Object.fromEntries(captureIndexPreviews(executed.index, portReaders, WS)),
              source_metadata: captureIndexSourceMetadata(executed.index),
              ...(executed.delivery_id === undefined ? {} : { issued_delivery_id: executed.delivery_id }),
              execution_receipt: executed.execution_receipt
            })) as ReturnType<ConditionalFieldRecallPort["recall"]> extends Promise<infer R> ? R : never;
          },
          acknowledge: async () => { ackCalls += 1; },
          discard: async () => { discardCalls += 1; }
        };
        const strictService = new RecallService({ ...createDependencies().dependencies, now: () => NOW, conditionalFieldPort: tightPort });
        await expect(strictService.recall({
          workspaceId: WS, taskSurface: { ...createTaskSurface(), display_name: "dog" }, strategy: "chat", queryText: "dog",
          pageBudget: 1, result_kind_view: "source_only", response_view: view,
          delivery_budget: { max_total_tokens: 4096, max_encoded_bytes: capBytes },
          task_evidence: { mode: "produce_only", contract, observations: [obs1] },
          ...capableRecallConsumerDeclaration()
        } as never)).rejects.toThrow("Recall output budget cannot carry its required public envelope");
        expect(preparationReturned).toBe(true);
        expect(ackCalls).toBe(0);
        expect(discardCalls).toBe(1);
      } finally {
        nowSpy.mockRestore();
      }
    }

    // In-process direct RecallService.recall preserves settled post-acknowledgement actual native_visits alongside verified task_delivery_receipt
    const inProcessService = new RecallService({
      ...createDependencies().dependencies,
      now: () => NOW,
      observerReaders: portReaders
    });
    const plainInProcess = await inProcessService.recall({
      workspaceId: WS, taskSurface: { ...createTaskSurface(), display_name: "dog" }, strategy: "chat", queryText: "dog",
      pageBudget: 2, result_kind_view: "source_only",
      ...capableRecallConsumerDeclaration()
    });
    const taskInProcess = await inProcessService.recall({
      workspaceId: WS, taskSurface: { ...createTaskSurface(), display_name: "dog" }, strategy: "chat", queryText: "dog",
      pageBudget: 2, result_kind_view: "source_only",
      task_evidence: { mode: "produce_only", contract: { ...contract, declared_scope: { domain_id: "dom-open", scope_kind: "open_corpus" } }, observations: [obs1] },
      ...capableRecallConsumerDeclaration()
    });
    expect(taskInProcess.execution_receipt?.task_delivery_receipt?.within_wire_budget).toBe(true);
    expect(taskInProcess.execution_receipt!.actual!.native_visits).toBeGreaterThanOrEqual(plainInProcess.execution_receipt!.actual!.native_visits);
  });
});

function assertConcurrentProjectionAllowance(input: Parameters<typeof encodeRecallPageResponse>[0],
  wire: ReturnType<typeof encodeRecallPageResponse>): void {
  const generous = 1_000_000;
  class PeakMeter extends SourceSemanticResourceLedger {
    peak = 0;
    override reserve(work: number, bytes: number, phase?: string) {
      super.reserve(work, bytes, phase);
      this.peak = Math.max(this.peak, generous - this.bytes + bytes);
    }
  }
  const original = new PeakMeter({ work_units: 1_000, memory_bytes: generous });
  const projected = new PeakMeter({ work_units: 1_000, memory_bytes: generous });
  encodeRecallPageResponse(input, original);
  projectCompactRecallWithinAllowance(wire, projected);
  const standalone = { work_units: 1_000, memory_bytes: Math.max(original.peak, projected.peak) };
  const jointly = { ...standalone, memory_bytes: Math.max(original.peak, generous - original.bytes + projected.peak) };
  expect(jointly.memory_bytes).toBeGreaterThan(standalone.memory_bytes);
  expect(() => projectCompactRecallWithinAllowance(wire, new SourceSemanticResourceLedger(standalone))).not.toThrow();
  const insufficient = new SourceSemanticResourceLedger(standalone);
  const live = encodeRecallPageResponse(input, insufficient);
  expect(() => projectCompactRecallWithinAllowance(live, insufficient)).toThrow(SourceSemanticResourceExhausted);
  const funded = new SourceSemanticResourceLedger(jointly);
  expect(projectCompactRecallWithinAllowance(encodeRecallPageResponse(input, funded), funded).results).toHaveLength(wire.results.length);
}

function assertPreparedWireOwnership(input: Parameters<typeof encodeRecallPageResponse>[0],
  wire: ReturnType<typeof encodeRecallPageResponse>): void {
  const owned = deepFreeze(structuredClone(wire.index!));
  const budget = { work_units: 10_000, memory_bytes: 1_000_000 };
  const meter = new SourceSemanticResourceLedger(budget);
  const copied = new SourceSemanticResourceLedger(budget);
  const reused = encodeRecallPageResponse(input, meter, owned);
  expect(reused).toEqual(encodeRecallPageResponse(input, copied));
  expect(reused.index).toBe(owned);
  expect(reused.results[0]?.target).toBe(owned.entries[0]?.target);
  expect(meter.bytes).toBeGreaterThan(copied.bytes);
  for (const other of [Object.freeze(structuredClone(owned)), Object.freeze({ ...owned, snapshot_id: "stale-snapshot" })]) {
    const page = encodeRecallPageResponse(input, new SourceSemanticResourceLedger(budget), other);
    expect(page).toEqual(wire);
    expect(page.index).not.toBe(other);
  }
}
