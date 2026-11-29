import { afterEach, describe, expect, it } from "vitest";
import {
  CONDITIONAL_FIELD_SCHEMA_VERSION,
  TaskDeliveryReceiptSchema,
  sourceGoldRootIdentity,
  sourceRecallTarget,
  type HostSpanCatalog,
  type RecallPolicy,
  type SourceExposureDescriptor,
  type TaskContract
} from "@do-soul/alaya-protocol";
import { SqliteFieldSourceRecordRepo, type StorageDatabase } from "@do-soul/alaya-storage";
import {
  RecallService,
  admitGroundedObservation,
  capableRecallConsumerDeclaration,
  issueHostSpanCatalog,
  requireHostSpan
} from "../../../index.js";
import { RequestCostLedger } from "../../../recall/runtime/request-cost-ledger.js";
import { runTaskEvidenceObservationLoop } from "../../../recall/runtime/task-evidence-observation-loop.js";
import { fieldSha256, hashedOriginalRecord } from "../../../../../../packages/storage/src/__tests__/repos/field/field-contract-fixture.js";
import { readersFor } from "../conditional-field-oracle/bound-producer.js";
import { NOW, WS, openSourceSlice } from "../conditional-field/vertical/source-slice.js";
import { createDependencies, createTaskSurface } from "../recall-service-test-fixtures.js";

const databases = new Set<StorageDatabase>();
afterEach(() => {
  for (const db of databases) db.close();
  databases.clear();
});

function makeExp(rootId: string, sourceVersion: string, contentDigest: string, text: string): SourceExposureDescriptor {
  return {
    workspace_id: WS,
    root_id: rootId,
    source_version: sourceVersion,
    content_digest: contentDigest,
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

describe("task-evidence selection retention & candidate hydration budget", () => {
  it("reserves deliveryRetention on response_view='full' over >100 roots and admits late referenced roots without exhausting budget", async () => {
    const slice = await openSourceSlice((db) => databases.add(db));
    const repo = new SqliteFieldSourceRecordRepo(slice.database, fieldSha256);
    const records = Array.from({ length: 120 }, (_, i) =>
      hashedOriginalRecord(
        WS,
        i === 110
          ? `dog TargetMarley ${"note ".repeat(30)}`
          : `dog filler-${i} ${"padding ".repeat(30)}`,
        `src-ret-${i}`
      )
    );
    for (const rec of records) repo.insert(rec);

    const baseReaders = readersFor(slice);
    let sourceRootReads = 0;
    const service = new RecallService({
      ...createDependencies().dependencies,
      now: () => NOW,
      observerReaders: {
        ...baseReaders,
        sourceRoot: (req) => {
          sourceRootReads += 1;
          return baseReaders.sourceRoot!(req);
        },
        snapshotPin: () => ({ source_revision: "rev-ret-120", applied_at: NOW }),
        nominateSources: () => {
          const targets = records.map((r) =>
            sourceRecallTarget({
              workspace_id: WS,
              root_kind: "source_record",
              root_id: r.record_id,
              source_version: r.source_version,
              content_digest: r.content_digest,
              evidence_object_id: r.evidence_object_id
            })
          );
          return {
            result: null,
            witness: [],
            admitted_roots: targets,
            catalog_positions: Object.fromEntries(targets.map((t, idx) => [sourceGoldRootIdentity(t), idx]))
          };
        }
      }
    });

    const lateRec = records[110]!;
    const lateExp = makeExp(lateRec.record_id, lateRec.source_version, lateRec.content_digest, lateRec.source_body!);
    const lateCat = catWith(lateExp, ["dog TargetMarley"]);
    const admitted = admitGroundedObservation(lateCat, {
      observation_id: "obs-late-110",
      task_revision: "rev-ret",
      root_id: lateCat.exposure.root_id,
      source_version: lateCat.exposure.source_version,
      content_digest: lateCat.exposure.content_digest,
      mention_span_id: requireHostSpan(lateCat, "dog TargetMarley").span_id,
      canonical_key: "target-marley",
      subject_match: "true",
      category_match: "true",
      realization_state: "realized_current",
      temporal_reading: { kind: "undated" }
    });
    if (admitted.status !== "admitted") throw new Error(admitted.reason);

    const contract: TaskContract = {
      contract_version: 1,
      task_revision: "rev-ret",
      query_digest: "qd-ret-120",
      query_tokens: ["dog", "TargetMarley"],
      objective: { kind: "at_least_k", threshold_k: 1 },
      subject_requirement: "attributed_match",
      temporal_requirement: { kind: "any" },
      allowed_realization_states: ["realized_current"],
      declared_scope: { domain_id: "dom-open-ret", scope_kind: "open_corpus" }
    };

    const basePolicy = service.buildDefaultPolicy("chat", "ret-120", NOW);
    const policy: RecallPolicy = {
      ...basePolicy,
      coarse_filter: {
        ...basePolicy.coarse_filter,
        deterministic_match: { ...basePolicy.coarse_filter.deterministic_match, scope_filter: null }
      },
      fine_assessment: {
        ...basePolicy.fine_assessment,
        budgets: { ...basePolicy.fine_assessment.budgets, max_entries: 4, max_total_tokens: 4096 }
      }
    };

    const baseRecallParams = {
      workspaceId: WS,
      taskSurface: { ...createTaskSurface(), display_name: "dog" },
      strategy: "chat" as const,
      queryText: "dog",
      policyOverride: policy,
      pageBudget: 4,
      enumeration_policy: "native_query" as const,
      result_kind_view: "source_only" as const,
      response_view: "full" as const,
      task_evidence: {
        mode: "select" as const,
        contract,
        observations: [admitted.observation],
        max_observation_steps: 2
      },
      ...capableRecallConsumerDeclaration()
    };

    // 1. Tight memory_bytes on response_view='full' still reserves deliveryRetention and never throws exhaustion.
    const tightRes = await service.recall({
      ...baseRecallParams,
      budget: {
        schema_version: CONDITIONAL_FIELD_SCHEMA_VERSION,
        work_units: 32_000,
        memory_bytes: 96_000,
        page_budget: 4,
        finalization_reserve: 50,
        min_envelope: 5
      }
    });
    const tightReceipt = TaskDeliveryReceiptSchema.parse(tightRes.execution_receipt?.task_delivery_receipt);
    expect(tightReceipt.within_wire_budget).toBe(true);

    // 2. When >100 source roots are observed in the field, buildCandidateInfos bounds hydration to 48 + referenced roots and selects lateRec (index 110).
    sourceRootReads = 0;
    const fullRes = await service.recall({
      ...baseRecallParams,
      budget: {
        schema_version: CONDITIONAL_FIELD_SCHEMA_VERSION,
        work_units: 200_000,
        memory_bytes: 4_000_000,
        page_budget: 4,
        finalization_reserve: 50,
        min_envelope: 5
      }
    });
    const fullReceipt = TaskDeliveryReceiptSchema.parse(fullRes.execution_receipt?.task_delivery_receipt);
    expect(fullReceipt.within_wire_budget).toBe(true);
    expect(fullReceipt.selected_roots).toContain(lateRec.record_id);
    expect(fullReceipt.candidate_count).toBeLessThanOrEqual(49);
    // Avoids hydrating candidates redundantly during selection (120 observe + 4 final payload = 124, well below 240+).
    expect(sourceRootReads).toBeLessThan(140);

    // 3. Tiny synthetic memory_bytes (< 64 KiB) is not starved upfront by reserveMemoryBytes.
    const tinyRes = await service.recall({
      ...baseRecallParams,
      budget: {
        schema_version: CONDITIONAL_FIELD_SCHEMA_VERSION,
        work_units: 32_000,
        memory_bytes: 28_000,
        page_budget: 2,
        finalization_reserve: 50,
        min_envelope: 5
      }
    });
    const tinyReceipt = TaskDeliveryReceiptSchema.parse(tinyRes.execution_receipt?.task_delivery_receipt);
    expect(tinyReceipt.within_wire_budget).toBe(true);
  });

  it("charges positive repacked retention delta within memory_bytes and rolls back without leaking cost when over memory_bytes", async () => {
    const slice = await openSourceSlice((db) => databases.add(db));
    const repo = new SqliteFieldSourceRecordRepo(slice.database, fieldSha256);
    const records = [
      hashedOriginalRecord(WS, `cat alpha ${"detail ".repeat(12)}`, "src-delta-1"),
      hashedOriginalRecord(WS, `cat beta ${"extra ".repeat(12)}`, "src-delta-2")
    ];
    for (const rec of records) repo.insert(rec);
    const baseReaders = readersFor(slice);
    const service = new RecallService({
      ...createDependencies().dependencies,
      now: () => NOW,
      observerReaders: {
        ...baseReaders,
        snapshotPin: () => ({ source_revision: "rev-delta", applied_at: NOW }),
        nominateSources: () => {
          const targets = records.map((r) =>
            sourceRecallTarget({
              workspace_id: WS, root_kind: "source_record", root_id: r.record_id,
              source_version: r.source_version, content_digest: r.content_digest, evidence_object_id: r.evidence_object_id
            })
          );
          return {
            result: null, witness: [], admitted_roots: targets,
            catalog_positions: Object.fromEntries(targets.map((t, idx) => [sourceGoldRootIdentity(t), idx]))
          };
        }
      }
    });

    const contract: TaskContract = {
      contract_version: 1, task_revision: "rev-delta", query_digest: "qd-delta",
      query_tokens: ["cat", "beta"], objective: { kind: "exact_count" },
      subject_requirement: "any", temporal_requirement: { kind: "any" },
      allowed_realization_states: ["realized_current"],
      declared_scope: { domain_id: "dom-delta", scope_kind: "open_corpus" }
    };
    const basePolicy = service.buildDefaultPolicy("chat", "delta-1", NOW);
    const policy: RecallPolicy = {
      ...basePolicy,
      coarse_filter: { ...basePolicy.coarse_filter, deterministic_match: { ...basePolicy.coarse_filter.deterministic_match, scope_filter: null } },
      fine_assessment: { ...basePolicy.fine_assessment, budgets: { ...basePolicy.fine_assessment.budgets, max_entries: 2, max_total_tokens: 4096 } }
    };
    const res = await service.recall({
      workspaceId: WS,
      taskSurface: { ...createTaskSurface(), display_name: "cat" },
      strategy: "chat",
      queryText: "cat",
      policyOverride: policy,
      pageBudget: 1,
      enumeration_policy: "native_query",
      result_kind_view: "source_only",
      response_view: "full",
      budget: {
        schema_version: CONDITIONAL_FIELD_SCHEMA_VERSION,
        work_units: 64_000, memory_bytes: 512_000, page_budget: 1, finalization_reserve: 50, min_envelope: 5
      },
      task_evidence: { mode: "select", contract, observations: [], max_observation_steps: 2 },
      ...capableRecallConsumerDeclaration()
    });
    const initialIndex = res.index!;
    const tightBudget = {
      schema_version: CONDITIONAL_FIELD_SCHEMA_VERSION,
      work_units: 64_000,
      memory_bytes: 64_000,
      page_budget: 1,
      finalization_reserve: 50,
      min_envelope: 5
    };
    const cost = new RequestCostLedger();
    cost.add("index", { native_bytes: tightBudget.memory_bytes });
    const beforeCharge = cost.snapshot().charged_retained_bytes;
    const loopRes = runTaskEvidenceObservationLoop({
      input: {
        workspace_id: WS, query_text: "cat", authorized_scopes: ["project"], budget: tightBudget,
        delivery_budget: { max_total_tokens: 4096, max_encoded_bytes: 32_768 },
        snapshot_id: initialIndex.snapshot_id, interpretation_clock: NOW, as_of: NOW, expires_at: "2030-01-01T00:00:00.000Z",
        readers: baseReaders, enumeration_policy: "native_query", response_view: "full",
        task_evidence: { mode: "select", contract, observations: [], max_observation_steps: 1 }
      } as unknown as Parameters<typeof runTaskEvidenceObservationLoop>[0]["input"],
      initialIndex,
      cost,
      executionReceipt: res.execution_receipt!,
      deliveryId: res.execution_receipt?.task_delivery_receipt?.delivery_id ?? "del-tight",
      requestDigest: "req-tight"
    });
    expect(loopRes.index.entries.length).toBe(initialIndex.entries.length);
    expect(cost.snapshot().charged_retained_bytes).toBe(beforeCharge);
  });
});
