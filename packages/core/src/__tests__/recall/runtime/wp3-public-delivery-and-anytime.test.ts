import { afterEach, describe, expect, it } from "vitest";
import {
  TaskDeliveryReceiptSchema,
  projectPassageRecallResponse,
  sourceGoldRootIdentity,
  sourceRecallTarget,
  type GroundedDifferenceEdge,
  type GroundedObservation,
  type HostSpanCatalog,
  type RecallPolicy,
  type ScopeCertificate,
  type ScopeExtractionReceipt,
  type ScopeInventoryPin,
  type SourceExposureDescriptor,
  type SoulMemorySearchResponseWire,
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
  type ConditionalFieldRecallResult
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

function admitObs(cat: HostSpanCatalog, id: string, sub: string, taskRevision = "rev-e2e"): GroundedObservation {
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
          workspace_id: WS, root_kind: "source_record", root_id: r.record_id,
          source_version: r.source_version, content_digest: r.content_digest, evidence_object_id: r.evidence_object_id
        }));
        return {
          result: null, witness: [], admitted_roots: targets,
          catalog_positions: Object.fromEntries(targets.map((t, idx) => [sourceGoldRootIdentity(t), idx]))
        };
      }
    }
  });
}

function encodeWireAndPassageNormalized(res: ConditionalFieldRecallResult, maxTokens: number): Readonly<{ wireJson: string; passageJson: string }> {
  const idx = res.index;
  const previews = captureIndexPreviews(idx, {}, WS);
  const metadata = captureIndexSourceMetadata(idx);
  const encoded = encodeIndexResults(idx, previews, maxTokens, metadata);
  const wire: SoulMemorySearchResponseWire = encodeRecallPageResponse({
    delivery_id: "delivery_fixed_parity",
    index: idx.continuation === null ? idx : { ...idx, continuation: { ...idx.continuation, continuation_id: "fixed-cont", capability: "fixed-cap" } },
    results: encoded, active_constraints: res.active_constraints, active_constraints_count: res.active_constraints_count,
    active_constraints_completeness: res.active_constraints_completeness, degradation_reason: res.degradation_reason
  });
  const passage = projectPassageRecallResponse(wire);
  return { wireJson: JSON.stringify(wire), passageJson: JSON.stringify(passage) };
}

describe("WP3 Public-Entry End-to-End Trace, Parity & Tight Budget", () => {
  it("preserves Arm A=B byte-for-byte wire/passage parity, upgrades Arm C to certified [3,3], and revokes stale v2 replay", async () => {
    const slice = await openSourceSlice((db) => databases.add(db));
    const repo = new SqliteFieldSourceRecordRepo(slice.database, fieldSha256);
    const pad1 = hashedOriginalRecord(WS, "Unrelated archival padding entry alpha " + "x".repeat(120), "src-pad-1");
    const pad2 = hashedOriginalRecord(WS, "Unrelated archival padding entry beta " + "y".repeat(120), "src-pad-2");
    const w1 = hashedOriginalRecord(WS, "dog Luna", "src-w1"), w2 = hashedOriginalRecord(WS, "dog Milo", "src-w2"), w3 = hashedOriginalRecord(WS, "dog Coco", "src-w3");
    for (const rec of [pad1, pad2, w1, w2, w3]) repo.insert(rec);

    let liveRecords = [pad1, pad2, w1, w2, w3], liveRev = "rev-db-1";
    const service = buildLiveSqliteRecallService(slice, () => liveRecords, () => liveRev);
    const exp1 = makeExp(w1.record_id, w1.source_version, w1.content_digest, w1.source_body!);
    const exp2 = makeExp(w2.record_id, w2.source_version, w2.content_digest, w2.source_body!);
    const exp3 = makeExp(w3.record_id, w3.source_version, w3.content_digest, w3.source_body!);
    const cat1 = catWith(exp1, ["dog Luna"]), cat2 = catWith(exp2, ["dog Milo"]), cat3 = catWith(exp3, ["dog Coco"]);
    const obs1 = admitObs(cat1, "obs-1", "dog Luna"), obs2 = admitObs(cat2, "obs-2", "dog Milo"), obs3 = admitObs(cat3, "obs-3", "dog Coco");
    const diffs: GroundedDifferenceEdge[] = [
      admitGroundedDifferenceEdge({ edge_id: "d12", left_observation_id: "obs-1", right_observation_id: "obs-2", epistemic_status: "structural_exact" }, [obs1, obs2], [cat1, cat2]),
      admitGroundedDifferenceEdge({ edge_id: "d13", left_observation_id: "obs-1", right_observation_id: "obs-3", epistemic_status: "structural_exact" }, [obs1, obs3], [cat1, cat3]),
      admitGroundedDifferenceEdge({ edge_id: "d23", left_observation_id: "obs-2", right_observation_id: "obs-3", epistemic_status: "structural_exact" }, [obs2, obs3], [cat2, cat3])
    ];
    const pins: ScopeInventoryPin[] = [exp1, exp2, exp3].map((e) => ({ workspace_id: e.workspace_id, root_id: e.root_id, source_version: e.source_version, content_digest: e.content_digest, byte_length: e.end_byte }));
    const contract: TaskContract = {
      contract_version: 1, task_revision: "rev-e2e", query_digest: "qd-e2e", query_tokens: ["dog", "pets"],
      objective: { kind: "exact_count" }, subject_requirement: "attributed_match", temporal_requirement: { kind: "any" },
      allowed_realization_states: ["realized_current"],
      declared_scope: { domain_id: "dom-e2e", scope_kind: "frozen_authorized_subset", authorized_inventory_pins: pins }
    };
    const closedCert = buildClosedCert("dom-e2e", "rev-e2e", [exp1, exp2, exp3], [obs1, obs2, obs3]);
    const basePolicy = service.buildDefaultPolicy("chat", "wp3-e2e", NOW);
    const tightPolicy: RecallPolicy = {
      ...basePolicy,
      coarse_filter: { ...basePolicy.coarse_filter, deterministic_match: { ...basePolicy.coarse_filter.deterministic_match, scope_filter: null } },
      fine_assessment: { ...basePolicy.fine_assessment, budgets: { ...basePolicy.fine_assessment.budgets, max_entries: 3, max_total_tokens: 450 } }
    };
    const baseParams = {
      workspaceId: WS, taskSurface: { ...createTaskSurface(), display_name: "dog" }, strategy: "chat" as const,
      queryText: "dog", policyOverride: tightPolicy, pageBudget: 3, result_kind_view: "source_only" as const, ...capableRecallConsumerDeclaration()
    };

    const armA = await service.recall(baseParams);
    const armB = await service.recall({ ...baseParams, task_evidence: { mode: "produce_only", contract, observations: [obs1, obs2, obs3], difference_edges: diffs, scope_certificate: closedCert } });
    expect(armA.provider_calls).toBe(0);
    expect(armB.provider_calls).toBe(0);
    expect(armB.index.entries).toEqual(armA.index.entries);
    expect(encodeWireAndPassageNormalized(armB, 450)).toEqual(encodeWireAndPassageNormalized(armA, 450));

    const armC = await service.recall({ ...baseParams, task_evidence: { mode: "select", contract, observations: [obs1, obs2, obs3], difference_edges: diffs, scope_certificate: closedCert } });
    const receiptC = TaskDeliveryReceiptSchema.parse(armC.execution_receipt?.task_delivery_receipt);
    expect(receiptC.within_wire_budget).toBe(true);
    expect([...receiptC.selected_roots].sort()).toEqual([w1.record_id, w2.record_id, w3.record_id].sort());
    expect(receiptC.semantic_status).toBe("certified_complete");
    expect(receiptC.has_informative_bound).toBe(true);
    expect(receiptC.task_answer_bounds).toEqual({ min: 3, max: 3, singleton_answer: 3 });
    expect(receiptC.anytime_bounds).toEqual(expect.objectContaining({ lower_bound_L: 3, upper_bound_U: 3, stop_reason: "optimal_exhausted", encoder_fit_verified: true }));

    const w3v2 = hashedOriginalRecord(WS, "dog Coco updated v2", "src-w3");
    slice.database.connection.prepare("DELETE FROM source_records WHERE record_id = ?").run(w3.record_id);
    repo.insert(w3v2);
    liveRecords = [w1, w2, w3v2, pad1, pad2];
    liveRev = "rev-db-2";
    const stale = await service.recall({ ...baseParams, task_evidence: { mode: "select", contract, observations: [obs1, obs2, obs3], difference_edges: diffs, scope_certificate: closedCert } });
    const receipt3 = TaskDeliveryReceiptSchema.parse(stale.execution_receipt?.task_delivery_receipt);
    expect(receipt3.dropped_or_stale_observation_ids).toContain("obs-3");
    expect(receipt3.semantic_status).toBe("partial_with_bounds");
    expect(receipt3.scope_status).toBe("open");
  });

  it("enforces tight encoded-byte cap reconciliation so 1-root delivery never falsely claims encoder_fit_verified: true with L=2", async () => {
    const slice = await openSourceSlice((db) => databases.add(db));
    const repo = new SqliteFieldSourceRecordRepo(slice.database, fieldSha256);
    const d1 = hashedOriginalRecord(WS, "dog Luna " + "a".repeat(250), "src-cap-1");
    const d2 = hashedOriginalRecord(WS, "dog Milo " + "b".repeat(250), "src-cap-2");
    for (const rec of [d1, d2]) repo.insert(rec);
    const service = buildLiveSqliteRecallService(slice, () => [d1, d2], () => "rev-cap");
    const exp1 = makeExp(d1.record_id, d1.source_version, d1.content_digest, d1.source_body!);
    const exp2 = makeExp(d2.record_id, d2.source_version, d2.content_digest, d2.source_body!);
    const cat1 = catWith(exp1, ["dog Luna"]), cat2 = catWith(exp2, ["dog Milo"]);
    const obs1 = admitObs(cat1, "c-obs-1", "dog Luna", "rev-cap"), obs2 = admitObs(cat2, "c-obs-2", "dog Milo", "rev-cap");
    const diff = admitGroundedDifferenceEdge({ edge_id: "c-diff", left_observation_id: "c-obs-1", right_observation_id: "c-obs-2", epistemic_status: "structural_exact" }, [obs1, obs2], [cat1, cat2]);
    const contract: TaskContract = {
      contract_version: 1, task_revision: "rev-cap", query_digest: "qd-cap", query_tokens: ["dog"],
      objective: { kind: "exact_count" }, subject_requirement: "attributed_match", temporal_requirement: { kind: "any" },
      allowed_realization_states: ["realized_current"], declared_scope: { domain_id: "dom-cap", scope_kind: "open_corpus" }
    };
    const basePolicy = service.buildDefaultPolicy("chat", "wp3-cap", NOW);
    const capPolicy: RecallPolicy = {
      ...basePolicy,
      coarse_filter: { ...basePolicy.coarse_filter, deterministic_match: { ...basePolicy.coarse_filter.deterministic_match, scope_filter: null } },
      fine_assessment: { ...basePolicy.fine_assessment, budgets: { ...basePolicy.fine_assessment.budgets, max_entries: 2, max_total_tokens: 5000 } }
    };
    const res = await service.recall({
      workspaceId: WS, taskSurface: { ...createTaskSurface(), display_name: "dog" }, strategy: "chat", queryText: "dog",
      policyOverride: capPolicy, pageBudget: 2, result_kind_view: "source_only",
      delivery_budget: { max_total_tokens: 5000, max_encoded_bytes: 5000 },
      task_evidence: { mode: "select", contract, observations: [obs1, obs2], difference_edges: [diff] },
      ...capableRecallConsumerDeclaration()
    } as Parameters<RecallService["recall"]>[0]);
    const receipt = TaskDeliveryReceiptSchema.parse(res.execution_receipt?.task_delivery_receipt);
    const committedRoots = res.index.entries.flatMap((e) => (e.target.kind === "source_evidence" ? [e.target.root_id] : []));
    expect(committedRoots.length).toBe(1);
    expect(receipt.selected_roots).toEqual(committedRoots);
    expect(receipt.within_wire_budget).toBe(true);
    expect(receipt.resource_vector.wire_bytes).toBeLessThanOrEqual(5000);
    expect(receipt.anytime_bounds!.lower_bound_L).toBe(1);
    expect(receipt.anytime_bounds!.lower_bound_L).toBeLessThanOrEqual(receipt.anytime_bounds!.upper_bound_U);
  });

  it("accounts selector work against navigationMeter and authoritative field budget within a 220-unit request", async () => {
    const slice = await openSourceSlice((db) => databases.add(db));
    const repo = new SqliteFieldSourceRecordRepo(slice.database, fieldSha256);
    const records = ["Alpha", "Beta", "Gamma"].map((n, i) => hashedOriginalRecord(WS, `dog ${n}`, `src-220-${i}`));
    for (const rec of records) repo.insert(rec);
    const exps = records.map((r) => makeExp(r.record_id, r.source_version, r.content_digest, r.source_body!));
    const cats = exps.map((e, i) => catWith(e, [`dog ${["Alpha", "Beta", "Gamma"][i]!}`]));
    const obs = cats.map((c, i) => admitObs(c, `t-obs-${i}`, c.spans[0]!.text, "rev-220"));
    const diffs: GroundedDifferenceEdge[] = [
      admitGroundedDifferenceEdge({ edge_id: "d01", left_observation_id: "t-obs-0", right_observation_id: "t-obs-1", epistemic_status: "structural_exact" }, [obs[0]!, obs[1]!], [cats[0]!, cats[1]!]),
      admitGroundedDifferenceEdge({ edge_id: "d02", left_observation_id: "t-obs-0", right_observation_id: "t-obs-2", epistemic_status: "structural_exact" }, [obs[0]!, obs[2]!], [cats[0]!, cats[2]!]),
      admitGroundedDifferenceEdge({ edge_id: "d12", left_observation_id: "t-obs-1", right_observation_id: "t-obs-2", epistemic_status: "structural_exact" }, [obs[1]!, obs[2]!], [cats[1]!, cats[2]!])
    ];
    const contract: TaskContract = {
      contract_version: 1, task_revision: "rev-220", query_digest: "qd-220", query_tokens: ["dog"],
      objective: { kind: "exact_count" }, subject_requirement: "attributed_match", temporal_requirement: { kind: "any" },
      allowed_realization_states: ["realized_current"], declared_scope: { domain_id: "dom-220", scope_kind: "open_corpus" }
    };
    const service = buildLiveSqliteRecallService(slice, () => records, () => "rev-220-db");
    const policy = service.buildDefaultPolicy("chat", "wp3-220", NOW);
    const tightPolicy: RecallPolicy = {
      ...policy,
      coarse_filter: { ...policy.coarse_filter, deterministic_match: { ...policy.coarse_filter.deterministic_match, scope_filter: null } },
      fine_assessment: { ...policy.fine_assessment, budgets: { ...policy.fine_assessment.budgets, max_entries: 2, max_total_tokens: 2000 } }
    };
    const runBudget = async (workUnits: number, finalizationReserve: number, minEnvelope: number) => {
      const res = await service.recall({
        workspaceId: WS, taskSurface: { ...createTaskSurface(), display_name: "dog" }, strategy: "chat", queryText: "dog",
        policyOverride: tightPolicy, pageBudget: 2, result_kind_view: "source_only",
        budget: { schema_version: 1, work_units: workUnits, memory_bytes: 500_000, finalization_reserve: finalizationReserve, page_budget: 2, min_envelope: minEnvelope },
        task_evidence: { mode: "select", contract, observations: obs, difference_edges: diffs },
        ...capableRecallConsumerDeclaration()
      } as Parameters<RecallService["recall"]>[0]);
      const receipt = TaskDeliveryReceiptSchema.parse(res.execution_receipt?.task_delivery_receipt);
      expect(receipt.within_wire_budget).toBe(true);
      expect(receipt.resource_vector.work_units_spent).toBeGreaterThan(0);
      expect(receipt.resource_vector.work_units_spent).toBeLessThanOrEqual(workUnits);
      expect(receipt.anytime_bounds).toBeDefined();
      expect(receipt.anytime_bounds!.lower_bound_L).toBeLessThanOrEqual(receipt.anytime_bounds!.upper_bound_U);
      return { res, receipt };
    };
    const r220 = await runBudget(220, 20, 5);
    if (r220.res.index.entries.length === 0) {
      expect(r220.res.index.completeness.transport).toBe("interrupted");
      expect(r220.receipt.anytime_bounds!.lower_bound_L).toBe(0);
    }
    const r320 = await runBudget(1500, 100, 10);
    expect(r320.res.index.entries.length).toBeGreaterThan(0);
    expect(r320.receipt.anytime_bounds!.lower_bound_L).toBeGreaterThanOrEqual(1);
  });

  it("Fix 3: aligns native checkRealEncoderFit and reconcileCommittedSelection with exposure-projected windows", async () => {
    const slice = await openSourceSlice((db) => databases.add(db));
    const repo = new SqliteFieldSourceRecordRepo(slice.database, fieldSha256);
    const d1 = hashedOriginalRecord(WS, "dog Luna " + "a".repeat(400), "src-fix3-1");
    repo.insert(d1);
    const service = buildLiveSqliteRecallService(slice, () => [d1], () => "rev-fix3");
    const exp1 = makeExp(d1.record_id, d1.source_version, d1.content_digest, d1.source_body!);
    const cat1 = catWith(exp1, ["dog Luna"]);
    const obs1 = admitObs(cat1, "f3-obs-1", "dog Luna", "rev-fix3");
    const contract: TaskContract = {
      contract_version: 1, task_revision: "rev-fix3", query_digest: "qd-fix3", query_tokens: ["dog"],
      objective: { kind: "exact_count" }, subject_requirement: "attributed_match", temporal_requirement: { kind: "any" },
      allowed_realization_states: ["realized_current"], declared_scope: { domain_id: "dom-fix3", scope_kind: "open_corpus" }
    };
    const basePolicy = service.buildDefaultPolicy("chat", "wp3-fix3", NOW);
    const tightPolicy: RecallPolicy = {
      ...basePolicy,
      coarse_filter: { ...basePolicy.coarse_filter, deterministic_match: { ...basePolicy.coarse_filter.deterministic_match, scope_filter: null } },
      fine_assessment: { ...basePolicy.fine_assessment, budgets: { ...basePolicy.fine_assessment.budgets, max_entries: 1, max_total_tokens: 300 } }
    };
    const res = await service.recall({
      workspaceId: WS, taskSurface: { ...createTaskSurface(), display_name: "dog" }, strategy: "chat", queryText: "dog",
      policyOverride: tightPolicy, pageBudget: 1, result_kind_view: "source_only",
      delivery_budget: { max_total_tokens: 300, max_encoded_bytes: 5000 },
      task_evidence: { mode: "select", contract, observations: [obs1] },
      ...capableRecallConsumerDeclaration()
    } as Parameters<RecallService["recall"]>[0]);
    const receipt = TaskDeliveryReceiptSchema.parse(res.execution_receipt?.task_delivery_receipt);
    expect(receipt.selected_roots).toEqual([d1.record_id]);
    expect(receipt.anytime_bounds).toMatchObject({ lower_bound_L: 1, upper_bound_U: 1, encoder_fit_verified: true });
  });
});
