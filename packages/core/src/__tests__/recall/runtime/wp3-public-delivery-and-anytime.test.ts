import { afterEach, describe, expect, it } from "vitest";
import {
  TaskDeliveryReceiptSchema,
  canonicalJson,
  hashSourceRecordId,
  projectPassageRecallResponse,
  sourceGoldRootIdentity,
  sourceRecallTarget,
  type GroundedDifferenceEdge,
  type GroundedObservation,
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
  return {
    workspace_id: WS,
    root_id,
    source_version,
    content_digest,
    start_byte: 0,
    end_byte: Buffer.byteLength(text, "utf8"),
    text
  };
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

function admitObs(cat: HostSpanCatalog, id: string, sub: string, taskRevision = "rev-e2e"): GroundedObservation {
  const res = admitGroundedObservation(cat, {
    observation_id: id,
    task_revision: taskRevision,
    root_id: cat.exposure.root_id,
    source_version: cat.exposure.source_version,
    content_digest: cat.exposure.content_digest,
    mention_span_id: requireHostSpan(cat, sub).span_id,
    canonical_key: sub,
    subject_match: "true",
    category_match: "true",
    realization_state: "realized_current",
    temporal_reading: { kind: "undated" }
  });
  if (res.status !== "admitted") throw new Error(res.reason);
  return res.observation;
}

function buildClosedCert(
  domainId: string,
  taskRevision: string,
  exposures: readonly SourceExposureDescriptor[],
  observations: readonly GroundedObservation[]
): ScopeCertificate {
  const pins: ScopeInventoryPin[] = exposures.map((e) => ({
    workspace_id: e.workspace_id,
    root_id: e.root_id,
    source_version: e.source_version,
    content_digest: e.content_digest,
    byte_length: e.end_byte
  }));
  const receipts: ScopeExtractionReceipt[] = exposures.map((e) => ({
    workspace_id: e.workspace_id,
    root_id: e.root_id,
    source_version: e.source_version,
    content_digest: e.content_digest,
    covered_intervals: [[e.start_byte, e.end_byte]],
    observation_ids: observations
      .filter((o) => o.workspace_id === e.workspace_id && o.root_id === e.root_id && o.source_version === e.source_version)
      .map((o) => o.observation_id)
  }));
  return {
    status: "exhausted_under_contract",
    domain_id: domainId,
    task_revision: taskRevision,
    manifest_digest: computeInventoryManifestDigest(pins),
    inventory_pins: pins,
    observed_coverage_digest: computeExtractionCoverageDigest(receipts),
    extraction_receipts: receipts,
    closure_basis: "complete_authorized_inventory",
    conditional_on_extraction: true
  };
}

function buildLiveSqliteRecallService(
  slice: Awaited<ReturnType<typeof openSourceSlice>>,
  orderedRecords: () => readonly ReturnType<typeof hashedOriginalRecord>[],
  snapshotRev: () => string
): RecallService {
  const baseReaders = readersFor(slice);
  return new RecallService({
    ...createDependencies().dependencies,
    now: () => NOW,
    observerReaders: {
      ...baseReaders,
      snapshotPin: () => ({ source_revision: snapshotRev(), applied_at: NOW }),
      nominateSources: () => {
        const targets = orderedRecords().map((r) => sourceRecallTarget({
          workspace_id: WS,
          root_kind: "source_record",
          root_id: r.record_id,
          source_version: r.source_version,
          content_digest: r.content_digest,
          evidence_object_id: r.evidence_object_id
        }));
        return {
          result: null,
          witness: [],
          admitted_roots: targets,
          catalog_positions: Object.fromEntries(targets.map((t, idx) => [sourceGoldRootIdentity(t), idx]))
        };
      }
    }
  });
}

describe("WP3 Public-Entry End-to-End Wiring & Post-Decode Falsification", () => {
  it("runs the 3-request SQLite public trace: (1) no-contribution Arm A=B, (2) Arm B vs Arm C selection certifying [3,3], (3) v1->v2 stale revocation", async () => {
    const slice = await openSourceSlice((db) => databases.add(db));
    const repo = new SqliteFieldSourceRecordRepo(slice.database, fieldSha256);

    // 2 bulky distractors ranked first natively + 3 compact dog witnesses ranked later natively
    const pad1 = hashedOriginalRecord(WS, "Unrelated archival padding entry alpha " + "x".repeat(120), "src-pad-1");
    const pad2 = hashedOriginalRecord(WS, "Unrelated archival padding entry beta " + "y".repeat(120), "src-pad-2");
    const w1 = hashedOriginalRecord(WS, "dog Luna", "src-w1");
    const w2 = hashedOriginalRecord(WS, "dog Milo", "src-w2");
    const w3 = hashedOriginalRecord(WS, "dog Coco", "src-w3");
    for (const rec of [pad1, pad2, w1, w2, w3]) repo.insert(rec);

    let liveRecords = [pad1, pad2, w1, w2, w3];
    let liveRev = "rev-db-1";
    const service = buildLiveSqliteRecallService(slice, () => liveRecords, () => liveRev);

    const exp1 = makeExp(w1.record_id, w1.source_version, w1.content_digest, w1.source_body!);
    const exp2 = makeExp(w2.record_id, w2.source_version, w2.content_digest, w2.source_body!);
    const exp3 = makeExp(w3.record_id, w3.source_version, w3.content_digest, w3.source_body!);
    const cat1 = catWith(exp1, ["dog Luna"]);
    const cat2 = catWith(exp2, ["dog Milo"]);
    const cat3 = catWith(exp3, ["dog Coco"]);
    const obs1 = admitObs(cat1, "obs-1", "dog Luna");
    const obs2 = admitObs(cat2, "obs-2", "dog Milo");
    const obs3 = admitObs(cat3, "obs-3", "dog Coco");
    const diffs: GroundedDifferenceEdge[] = [
      admitGroundedDifferenceEdge({ edge_id: "d12", left_observation_id: "obs-1", right_observation_id: "obs-2", epistemic_status: "structural_exact" }, [obs1, obs2], [cat1, cat2]),
      admitGroundedDifferenceEdge({ edge_id: "d13", left_observation_id: "obs-1", right_observation_id: "obs-3", epistemic_status: "structural_exact" }, [obs1, obs3], [cat1, cat3]),
      admitGroundedDifferenceEdge({ edge_id: "d23", left_observation_id: "obs-2", right_observation_id: "obs-3", epistemic_status: "structural_exact" }, [obs2, obs3], [cat2, cat3])
    ];

    const authorizedPins: ScopeInventoryPin[] = [exp1, exp2, exp3].map((e) => ({
      workspace_id: e.workspace_id, root_id: e.root_id, source_version: e.source_version, content_digest: e.content_digest, byte_length: e.end_byte
    }));
    const contract: TaskContract = {
      contract_version: 1,
      task_revision: "rev-e2e",
      query_digest: "qd-e2e",
      query_tokens: ["dog", "pets"],
      objective: { kind: "exact_count" },
      subject_requirement: "attributed_match",
      temporal_requirement: { kind: "any" },
      allowed_realization_states: ["realized_current"],
      declared_scope: { domain_id: "dom-e2e", scope_kind: "frozen_authorized_subset", authorized_inventory_pins: authorizedPins }
    };
    const closedCert = buildClosedCert("dom-e2e", "rev-e2e", [exp1, exp2, exp3], [obs1, obs2, obs3]);

    // Tight policy: max_total_tokens=450 allows 3 compact witnesses (~3x140=420B with page_delta) OR 2 bulky distractors, NOT all 5!
    const basePolicy = service.buildDefaultPolicy("chat", "wp3-e2e", NOW);
    const tightPolicy: RecallPolicy = {
      ...basePolicy,
      coarse_filter: { ...basePolicy.coarse_filter, deterministic_match: { ...basePolicy.coarse_filter.deterministic_match, scope_filter: null } },
      fine_assessment: { ...basePolicy.fine_assessment, budgets: { ...basePolicy.fine_assessment.budgets, max_entries: 3, max_total_tokens: 450 } }
    };
    const baseParams = {
      workspaceId: WS,
      taskSurface: { ...createTaskSurface(), display_name: "dog" },
      strategy: "chat" as const,
      queryText: "dog",
      policyOverride: tightPolicy,
      pageBudget: 3,
      result_kind_view: "source_only" as const,
      ...capableRecallConsumerDeclaration()
    };

    // Request 1 (No contribution): Arm A (task_evidence omitted) vs Arm B (produce_only with 0 observations)
    const armA = await service.recall(baseParams);
    const emptyEvidence: RecallTaskEvidenceContext = { mode: "produce_only", contract: { ...contract, declared_scope: { domain_id: "dom-e2e", scope_kind: "open_corpus" } }, observations: [] };
    const armBEmpty = await service.recall({ ...baseParams, task_evidence: emptyEvidence });
    expect(armA.provider_calls).toBe(0);
    expect(armBEmpty.provider_calls).toBe(0);
    expect(armBEmpty.index.entries).toEqual(armA.index.entries);
    expect(armBEmpty.candidates.map((c) => c.content_preview)).toEqual(armA.candidates.map((c) => c.content_preview));
    const receipt1 = TaskDeliveryReceiptSchema.parse(armBEmpty.execution_receipt?.task_delivery_receipt);
    expect(receipt1.semantic_status).toBe("partial_with_bounds");
    expect(receipt1.resource_vector.provider_calls).toBe(0);

    // Request 2 (Valid contribution): Arm B (produce_only) vs Arm C (select)
    const validEvidenceProduce: RecallTaskEvidenceContext = {
      mode: "produce_only", contract, observations: [obs1, obs2, obs3], difference_edges: diffs, scope_certificate: closedCert
    };
    const armBValid = await service.recall({ ...baseParams, task_evidence: validEvidenceProduce });
    expect(armBValid.index.entries).toEqual(armA.index.entries);
    expect(armBValid.execution_receipt?.task_delivery_receipt?.semantic_status).toBe("partial_with_bounds");

    const armCSelect = await service.recall({ ...baseParams, task_evidence: { ...validEvidenceProduce, mode: "select" } });
    const receiptC = TaskDeliveryReceiptSchema.parse(armCSelect.execution_receipt?.task_delivery_receipt);
    expect(receiptC.within_wire_budget).toBe(true);
    expect(receiptC.selector_mode).toBe("select");
    expect([...receiptC.selected_roots].sort()).toEqual([w1.record_id, w2.record_id, w3.record_id].sort());
    expect(receiptC.semantic_status).toBe("certified_complete");
    expect(receiptC.scope_status).toBe("exhausted_under_contract");
    expect(receiptC.observed_count_bounds).toMatchObject({ min: 3, max: 3 });
    expect(receiptC.task_answer_bounds).toEqual({ min: 3, max: 3, singleton_answer: 3 });
    expect(receiptC.anytime_bounds).toEqual(expect.objectContaining({
      lower_bound_L: 3, upper_bound_U: 3, stop_reason: "optimal_exhausted", encoder_fit_verified: true
    }));

    // Request 3 (Stale-version contribution): update src-w3 in SQLite to v2, replay v1 observations
    const w3v2Base = hashedOriginalRecord(WS, "dog Coco updated v2", "src-w3");
    const w3v2 = {
      ...w3v2Base,
      source_version: "v2",
      record_id: hashSourceRecordId({
        source_id: "src-w3",
        source_version: "v2",
        content_digest: w3v2Base.content_digest,
        source_representation: w3v2Base.source_representation
      }, fieldSha256)
    };
    slice.database.connection.prepare("DELETE FROM source_records WHERE record_id = ?").run(w3.record_id);
    repo.insert(w3v2);
    liveRecords = [w1, w2, w3v2, pad1, pad2];
    liveRev = "rev-db-2";

    const staleReplay = await service.recall({ ...baseParams, task_evidence: { ...validEvidenceProduce, mode: "select" } });
    const receipt3 = TaskDeliveryReceiptSchema.parse(staleReplay.execution_receipt?.task_delivery_receipt);
    expect(receipt3.dropped_or_stale_observation_ids).toContain("obs-3");
    expect(receipt3.recoverable_observation_ids).not.toContain("obs-3");
    expect(receipt3.semantic_status).toBe("partial_with_bounds");
    expect(receipt3.scope_status).toBe("open");
  });

  it("enforces Theorem 1 & Theorem 5(1) post-decode revocation across member_index, fragment drop, truncation, page_delta anchor corruption, edge witness drop, and passage_v1 equivalence", async () => {
    const slice = await openSourceSlice((db) => databases.add(db));
    const repo = new SqliteFieldSourceRecordRepo(slice.database, fieldSha256);
    const w1 = hashedOriginalRecord(WS, "dog Luna", "src-f1");
    const w2 = hashedOriginalRecord(WS, "dog Milo", "src-f2");
    for (const rec of [w1, w2]) repo.insert(rec);
    const service = buildLiveSqliteRecallService(slice, () => [w1, w2], () => "rev-falsify");

    const exp1 = makeExp(w1.record_id, w1.source_version, w1.content_digest, w1.source_body!);
    const exp2 = makeExp(w2.record_id, w2.source_version, w2.content_digest, w2.source_body!);
    const cat1 = catWith(exp1, ["dog Luna"]);
    const cat2 = catWith(exp2, ["dog Milo"]);
    const obs1 = admitObs(cat1, "f-obs-1", "dog Luna", "rev-f");
    const obs2 = admitObs(cat2, "f-obs-2", "dog Milo", "rev-f");
    const diff12 = admitGroundedDifferenceEdge(
      { edge_id: "f-diff", left_observation_id: "f-obs-1", right_observation_id: "f-obs-2", epistemic_status: "structural_exact" },
      [obs1, obs2], [cat1, cat2]
    );
    const contract: TaskContract = {
      contract_version: 1, task_revision: "rev-f", query_digest: "qd-f", query_tokens: ["dog", "pets"],
      objective: { kind: "exact_count" }, subject_requirement: "attributed_match",
      temporal_requirement: { kind: "any" }, allowed_realization_states: ["realized_current"],
      declared_scope: {
        domain_id: "dom-f", scope_kind: "frozen_authorized_subset",
        authorized_inventory_pins: [exp1, exp2].map((e) => ({ workspace_id: e.workspace_id, root_id: e.root_id, source_version: e.source_version, content_digest: e.content_digest, byte_length: e.end_byte }))
      }
    };
    const closedCert = buildClosedCert("dom-f", "rev-f", [exp1, exp2], [obs1, obs2]);
    const evidence: RecallTaskEvidenceContext = {
      mode: "select", contract, observations: [obs1, obs2], difference_edges: [diff12], scope_certificate: closedCert
    };

    const basePolicy = service.buildDefaultPolicy("chat", "wp3-falsify", NOW);
    const policy: RecallPolicy = {
      ...basePolicy,
      coarse_filter: { ...basePolicy.coarse_filter, deterministic_match: { ...basePolicy.coarse_filter.deterministic_match, scope_filter: null } },
      fine_assessment: { ...basePolicy.fine_assessment, budgets: { ...basePolicy.fine_assessment.budgets, max_entries: 2, max_total_tokens: 2000 } }
    };

    // Baseline passage_v1 end-to-end through RecallService.recall
    const passageRes = await service.recall({
      workspaceId: WS, taskSurface: { ...createTaskSurface(), display_name: "dog" }, strategy: "chat",
      queryText: "dog", policyOverride: policy, pageBudget: 2, result_kind_view: "source_only",
      response_view: "passage", task_evidence: evidence, ...capableRecallConsumerDeclaration()
    });
    const basePassageReceipt = TaskDeliveryReceiptSchema.parse(passageRes.execution_receipt?.task_delivery_receipt);
    expect(basePassageReceipt.encoder_id).toBe("passage_v1");
    expect(basePassageReceipt.semantic_status).toBe("certified_complete");
    expect(basePassageReceipt.observed_count_bounds).toMatchObject({ min: 2, max: 2 });
    expect(basePassageReceipt.anytime_bounds?.encoder_fit_verified).toBe(true);

    // Build page_delta wire envelope for wire-level falsification probes
    const wireRes = await service.recall({
      workspaceId: WS, taskSurface: { ...createTaskSurface(), display_name: "dog" }, strategy: "chat",
      queryText: "dog", policyOverride: policy, pageBudget: 2, result_kind_view: "source_only",
      task_evidence: evidence, ...capableRecallConsumerDeclaration()
    });
    const previews = captureIndexPreviews(wireRes.index, {}, WS);
    const metadata = captureIndexSourceMetadata(wireRes.index);
    const pageDeltaIndex = { ...wireRes.index, representation: { ...wireRes.index.representation, disclosure_codec: "page_delta" as const } };
    const encodedRows = encodeIndexResults(pageDeltaIndex, previews, 2000, metadata);
    const pageDeltaWire = encodeRecallPageResponse({
      delivery_id: `delivery_${wireRes.issued_delivery_id ?? "pd"}`,
      index: pageDeltaIndex, results: encodedRows,
      active_constraints: [], active_constraints_count: null, active_constraints_completeness: "incomplete", degradation_reason: null
    });
    const baseVerifyOpts = {
      workspace_id: WS, request_digest: "req-f", snapshot_id: wireRes.index.snapshot_id,
      program_kind: "native_query", selector_mode: "select" as const, candidate_count: 2,
      selected_roots: [w1.record_id, w2.record_id], task_evidence: evidence,
      stage_timings_ms: { compile_ms: 1, acquire_ms: 0, observe_ms: 1, select_ms: 1, encode_ms: 1, verify_ms: 0, total_ms: 4 },
      resource_vector: {
        max_encoded_bytes: 1_000_000, max_total_tokens: 2000, max_total_tokens_unit: "utf8_bytes" as const,
        page_budget: 2, work_units_spent: 10, memory_bytes_spent: 100, native_bytes_read: 50,
        provider_calls: 0 as const, garden_enqueue: 0 as const, open_actions_taken: 0
      }
    };

    // Valid page_delta and passage_v1 equivalence
    const pdReceipt = verifyDecodedDeliveryEvidence({ ...baseVerifyOpts, wire: pageDeltaWire });
    expect(pdReceipt.encoder_id).toBe("ordinary_page_delta_v2");
    expect(pdReceipt.semantic_status).toBe("certified_complete");
    const projectedPassage = projectPassageRecallResponse(pageDeltaWire);
    const psvReceipt = verifyDecodedDeliveryEvidence({ ...baseVerifyOpts, wire: projectedPassage, companion_wire: pageDeltaWire });
    expect(psvReceipt.encoder_id).toBe("passage_v1");
    expect(psvReceipt.semantic_status).toBe("certified_complete");
    expect(psvReceipt.recoverable_observation_ids).toEqual(pdReceipt.recoverable_observation_ids);

    // Falsification 1: Unopened member_index (R11) matching query tokens ("dog")
    const withUnopenedDir = {
      ...pageDeltaWire,
      member_index: [{
        label: "R11", root_id: "unopened-r11", date: null, line: "dog Rex hidden in directory",
        producer: "first-message" as const, in_pool: true
      }]
    };
    const dirReceipt = verifyDecodedDeliveryEvidence({ ...baseVerifyOpts, wire: withUnopenedDir });
    expect(dirReceipt.unopened_directory_labels).toEqual(["R11"]);
    expect(dirReceipt.scope_status).toBe("open");
    expect(dirReceipt.semantic_status).toBe("partial_with_bounds");
    expect(dirReceipt.execution_status).toBe("action_available");

    // Falsification 2: Drop fragment from passage_v1 item
    const droppedFragPassage = {
      ...projectedPassage,
      items: projectedPassage.items.map((item, idx) =>
        idx === 1 && item.kind === "source_passage"
          ? { ...item, payload_available: false, fragments: [], coverage: { ...item.coverage, covered_intervals: [], more_before: "unknown" as const, more_after: "unknown" as const, next_offset: null } }
          : item
      )
    };
    const droppedFragReceipt = verifyDecodedDeliveryEvidence({ ...baseVerifyOpts, wire: droppedFragPassage, companion_wire: pageDeltaWire });
    expect(droppedFragReceipt.semantic_status).not.toBe("certified_complete");
    expect(droppedFragReceipt.dropped_or_stale_observation_ids).toContain("f-obs-2");

    // Falsification 3: Truncate span mid-observation (content_complete: false)
    const truncatedWire = {
      ...pageDeltaWire,
      results: pageDeltaWire.results.map((r, idx) =>
        idx === 1 && r.target.kind === "source_evidence" && r.target.span !== undefined
          ? { ...r, content_preview: "dog ", target: { ...r.target, span: { ...r.target.span, content_end: 4, content_complete: false } } }
          : r
      )
    };
    const truncReceipt = verifyDecodedDeliveryEvidence({ ...baseVerifyOpts, wire: truncatedWire });
    expect(truncReceipt.semantic_status).not.toBe("certified_complete");
    expect(truncReceipt.dropped_or_stale_observation_ids).toContain("f-obs-2");

    // Falsification 4: Corrupt/drop page_delta anchor (row 0 disclosure is a delta with no preceding full tuple)
    const brokenDeltaWire = {
      ...pageDeltaWire,
      results: pageDeltaWire.results.map((r, idx) =>
        idx === 0 ? { ...r, source_disclosure: { v: 2 as const, "4": NOW } } : r
      )
    };
    const brokenDeltaReceipt = verifyDecodedDeliveryEvidence({ ...baseVerifyOpts, wire: brokenDeltaWire });
    expect(brokenDeltaReceipt.semantic_status).toBe("partial_with_bounds");
    expect(brokenDeltaReceipt.scope_status).toBe("open");

    // Falsification 5: Drop witness span of difference edge (diff12 witness on external span not delivered)
    const extExp = makeExp("ext-wit-root", "v1", `sha256:${"e".repeat(64)}`, "external witness link");
    const extCat = catWith(extExp, ["external witness link"]);
    const extDiff = admitGroundedDifferenceEdge(
      { edge_id: "f-diff-ext", left_observation_id: "f-obs-1", right_observation_id: "f-obs-2", supporting_spans: [requireHostSpan(extCat, "external witness link")], epistemic_status: "structural_exact" },
      [obs1, obs2], [extCat]
    );
    const droppedEdgeReceipt = verifyDecodedDeliveryEvidence({
      ...baseVerifyOpts,
      wire: pageDeltaWire,
      task_evidence: { ...evidence, difference_edges: [extDiff] }
    });
    expect(droppedEdgeReceipt.semantic_status).toBe("partial_with_bounds");
    expect(droppedEdgeReceipt.recoverable_edge_ids).toEqual([]);
    expect(canonicalJson(droppedEdgeReceipt.receipt_digest)).toBeDefined();
  });

  it("forwards task_evidence and preserves task_delivery_receipt across a JSON-roundtripping ConditionalFieldRecallPort", async () => {
    const slice = await openSourceSlice((db) => databases.add(db));
    const repo = new SqliteFieldSourceRecordRepo(slice.database, fieldSha256);
    const r1 = hashedOriginalRecord(WS, "dog Echo", "src-p1");
    const r2 = hashedOriginalRecord(WS, "dog Nova", "src-p2");
    for (const rec of [r1, r2]) repo.insert(rec);
    const baseReaders = readersFor(slice);
    const portReaders = {
      ...baseReaders,
      snapshotPin: () => ({ source_revision: "rev-port", applied_at: NOW }),
      nominateSources: () => {
        const targets = [r1, r2].map((r) => sourceRecallTarget({
          workspace_id: WS, root_kind: "source_record", root_id: r.record_id,
          source_version: r.source_version, content_digest: r.content_digest, evidence_object_id: r.evidence_object_id
        }));
        return {
          result: null, witness: [], admitted_roots: targets,
          catalog_positions: Object.fromEntries(targets.map((t, idx) => [sourceGoldRootIdentity(t), idx]))
        };
      }
    };
    const jsonPort: ConditionalFieldRecallPort = {
      recall: async (input) => {
        const transported = JSON.parse(JSON.stringify(input)) as typeof input;
        const executed = runConditionalFieldRecallWithReceipt({ ...transported, readers: portReaders }, { issue: "now" });
        return JSON.parse(JSON.stringify({
          index: executed.index,
          previews: Object.fromEntries(captureIndexPreviews(executed.index, portReaders, WS)),
          source_metadata: captureIndexSourceMetadata(executed.index),
          execution_receipt: executed.execution_receipt
        })) as ReturnType<ConditionalFieldRecallPort["recall"]> extends Promise<infer R> ? R : never;
      }
    };
    const service = new RecallService({
      ...createDependencies().dependencies,
      now: () => NOW,
      conditionalFieldPort: jsonPort
    });
    const exp1 = makeExp(r1.record_id, r1.source_version, r1.content_digest, r1.source_body!);
    const exp2 = makeExp(r2.record_id, r2.source_version, r2.content_digest, r2.source_body!);
    const cat1 = catWith(exp1, ["dog Echo"]);
    const cat2 = catWith(exp2, ["dog Nova"]);
    const obs1 = admitObs(cat1, "p-obs-1", "dog Echo", "rev-port");
    const obs2 = admitObs(cat2, "p-obs-2", "dog Nova", "rev-port");
    const diff = admitGroundedDifferenceEdge(
      { edge_id: "p-diff", left_observation_id: "p-obs-1", right_observation_id: "p-obs-2", epistemic_status: "structural_exact" },
      [obs1, obs2], [cat1, cat2]
    );
    const contract: TaskContract = {
      contract_version: 1, task_revision: "rev-port", query_digest: "qd-port", query_tokens: ["dog"],
      objective: { kind: "exact_count" }, subject_requirement: "attributed_match",
      temporal_requirement: { kind: "any" }, allowed_realization_states: ["realized_current"],
      declared_scope: {
        domain_id: "dom-port", scope_kind: "frozen_authorized_subset",
        authorized_inventory_pins: [exp1, exp2].map((e) => ({
          workspace_id: e.workspace_id, root_id: e.root_id, source_version: e.source_version,
          content_digest: e.content_digest, byte_length: e.end_byte
        }))
      }
    };
    const res = await service.recall({
      workspaceId: WS,
      taskSurface: { ...createTaskSurface(), display_name: "dog" },
      strategy: "chat",
      queryText: "dog",
      pageBudget: 2,
      result_kind_view: "source_only",
      task_evidence: {
        mode: "select", contract, observations: [obs1, obs2], difference_edges: [diff],
        scope_certificate: buildClosedCert("dom-port", "rev-port", [exp1, exp2], [obs1, obs2])
      },
      ...capableRecallConsumerDeclaration()
    });
    const receipt = TaskDeliveryReceiptSchema.parse(res.execution_receipt?.task_delivery_receipt);
    expect(receipt.semantic_status).toBe("certified_complete");
    expect(receipt.observed_count_bounds).toMatchObject({ min: 2, max: 2 });
    expect(receipt.candidate_count).toBe(2);
    expect(receipt.stage_timings_ms.select_ms).toBeGreaterThanOrEqual(0);
    expect(receipt.anytime_bounds).toMatchObject({
      lower_bound_L: 2,
      upper_bound_U: 2,
      stop_reason: "optimal_exhausted",
      encoder_fit_verified: true
    });
    expect(receipt.resource_vector.provider_calls).toBe(0);
  });

  it("charges selector work on tight work_units without unfunded floors and emits anytime budget_interrupted bounds with a valid page", async () => {
    const slice = await openSourceSlice((db) => databases.add(db));
    const repo = new SqliteFieldSourceRecordRepo(slice.database, fieldSha256);
    const records = ["Alpha", "Beta", "Gamma", "Delta", "Epsilon", "Zeta"].map((n, i) =>
      hashedOriginalRecord(WS, `dog ${n}`, `src-tight-${i}`)
    );
    for (const rec of records) repo.insert(rec);

    const exps = records.map((r) => makeExp(r.record_id, r.source_version, r.content_digest, r.source_body!));
    const cats = exps.map((e, i) => catWith(e, [`dog ${["Alpha", "Beta", "Gamma", "Delta", "Epsilon", "Zeta"][i]!}`]));
    const obs = cats.map((c, i) => admitObs(c, `t-obs-${i}`, c.spans[0]!.text, "rev-tight"));
    const diffs: GroundedDifferenceEdge[] = [];
    for (let i = 0; i < obs.length; i += 1) {
      for (let j = i + 1; j < obs.length; j += 1) {
        diffs.push(admitGroundedDifferenceEdge(
          { edge_id: `t-diff-${i}-${j}`, left_observation_id: obs[i]!.observation_id, right_observation_id: obs[j]!.observation_id, epistemic_status: "structural_exact" },
          [obs[i]!, obs[j]!], [cats[i]!, cats[j]!]
        ));
      }
    }
    const contract: TaskContract = {
      contract_version: 1, task_revision: "rev-tight", query_digest: "qd-tight", query_tokens: ["dog"],
      objective: { kind: "exact_count" }, subject_requirement: "attributed_match",
      temporal_requirement: { kind: "any" }, allowed_realization_states: ["realized_current"],
      declared_scope: { domain_id: "dom-tight", scope_kind: "open_corpus" }
    };
    const service = buildLiveSqliteRecallService(slice, () => records, () => "rev-tight-db");
    const policy = service.buildDefaultPolicy("chat", "wp3-tight", NOW);
    const tightPolicy: RecallPolicy = {
      ...policy,
      coarse_filter: { ...policy.coarse_filter, deterministic_match: { ...policy.coarse_filter.deterministic_match, scope_filter: null } },
      fine_assessment: { ...policy.fine_assessment, budgets: { ...policy.fine_assessment.budgets, max_entries: 3, max_total_tokens: 2000 } }
    };
    const commonCall = {
      workspaceId: WS,
      taskSurface: { ...createTaskSurface(), display_name: "dog" },
      strategy: "chat" as const,
      queryText: "dog",
      policyOverride: tightPolicy,
      pageBudget: 3,
      result_kind_view: "source_only" as const,
      ...capableRecallConsumerDeclaration()
    };
    let baselineFieldWork: number | undefined;
    const baseline = await service.recall({
      ...commonCall,
      task_evidence: { mode: "produce_only", contract, observations: obs, difference_edges: diffs }
    });
    const baseReceipt = TaskDeliveryReceiptSchema.parse(baseline.execution_receipt?.task_delivery_receipt);
    const fullSelect = await service.recall({
      ...commonCall,
      task_evidence: { mode: "select", contract, observations: obs, difference_edges: diffs }
    });
    const fullReceipt = TaskDeliveryReceiptSchema.parse(fullSelect.execution_receipt?.task_delivery_receipt);
    baselineFieldWork = baseReceipt.resource_vector.work_units_spent;
    const fullSelectSpend = fullReceipt.resource_vector.work_units_spent - baselineFieldWork;
    expect(fullSelectSpend).toBeGreaterThan(0);

    // Run observe+index unconstrained, then pass tight work_units = baseline + finalization_reserve + half of selector spend
    const tightWorkBudget = Math.max(100, baselineFieldWork + 50 + Math.floor(fullSelectSpend / 3));

    const interrupted = await service.recall({
      ...commonCall,
      budget: { schema_version: 1, work_units: tightWorkBudget, memory_bytes: 500_000, finalization_reserve: 50, page_budget: 3, min_envelope: 10 },
      task_evidence: { mode: "select", contract, observations: obs, difference_edges: diffs }
    } as Parameters<RecallService["recall"]>[0]);
    const interruptedReceipt = TaskDeliveryReceiptSchema.parse(interrupted.execution_receipt?.task_delivery_receipt);
    expect(interrupted.index.entries.length).toBeGreaterThan(0);
    expect(interruptedReceipt.within_wire_budget).toBe(true);
    expect(interruptedReceipt.resource_vector.work_units_spent).toBeGreaterThan(baseReceipt.resource_vector.work_units_spent);
    expect(interruptedReceipt.anytime_bounds).toBeDefined();
    expect(interruptedReceipt.anytime_bounds!.stop_reason).toBe("budget_interrupted");
    expect(interruptedReceipt.anytime_bounds!.lower_bound_L).toBeLessThanOrEqual(interruptedReceipt.anytime_bounds!.upper_bound_U);
    expect(interruptedReceipt.anytime_bounds!.frontier_summary.unsplit_nodes).toBeGreaterThan(0);
  });
});
