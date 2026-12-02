import { afterEach, describe, expect, it } from "vitest";
import {
  CONDITIONAL_FIELD_SCHEMA_VERSION,
  TaskDeliveryReceiptSchema,
  productStateKeyFromIndexEntry,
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
import { MEMORY_PAYLOAD_READ_RESERVE } from "../../../recall/runtime/index-payload.js";
import { committedRevisionRetentionBytes, stageIndexField, transferPreparedIndexStateWithRollback } from "../../../recall/runtime/recall-index-commit.js";
import { runTaskEvidenceObservationLoop } from "../../../recall/runtime/task-evidence-observation-loop.js";
import { runConditionalFieldRecallWithReceipt } from "../../../recall/runtime/recall-service-runner.js";
import type { ConditionalFieldRecallRequest } from "../../../recall/runtime/recall-service-runner-types.js";
import { executeGapAction } from "../../../recall/runtime/task-observation-actions.js";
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
    expect(tightRes.index?.entries).toHaveLength(4);
    expect(tightRes.candidates.every(candidate => candidate.payload_available)).toBe(true);
    expect(tightRes.execution_receipt?.actual?.retained_bytes_current).toBeLessThanOrEqual(96_000);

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
    expect(tinyReceipt.resource_vector.delivered_slot_count).toBeGreaterThan(0);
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
    const baseInput: ConditionalFieldRecallRequest = {
      workspace_id: WS, query_text: "cat", authorized_scopes: null,
      budget: { schema_version: CONDITIONAL_FIELD_SCHEMA_VERSION, work_units: 64_000,
        memory_bytes: 512_000, page_budget: 1, finalization_reserve: 50, min_envelope: 5 },
      delivery_budget: { max_total_tokens: 4096, max_encoded_bytes: 32_768 },
      snapshot_id: res.index!.snapshot_id, interpretation_clock: NOW, as_of: NOW, expires_at: "2030-01-01T00:00:00.000Z",
      readers: baseReaders, enumeration_policy: "native_query", result_kind_view: "source_only", response_view: "full",
      ...capableRecallConsumerDeclaration()
    };
    const runLoop = (liveBytes: number) => {
      const seed = runConditionalFieldRecallWithReceipt(baseInput, { issue: "defer" });
      const [incumbent] = seed.index.entries;
      if (incumbent?.target.kind !== "source_evidence") throw new Error("Expected one incumbent source");
      const observations = records.map(record => {
        const exposure = makeExp(record.record_id, record.source_version, record.content_digest, record.source_body!);
        const quote = exposure.text.slice(0, 8);
        const catalog = catWith(exposure, [quote]);
        const result = admitGroundedObservation(catalog, {
          observation_id: record.record_id, task_revision: contract.task_revision,
          root_id: record.record_id, source_version: record.source_version, content_digest: record.content_digest,
          mention_span_id: requireHostSpan(catalog, quote).span_id, canonical_key: record.record_id,
          subject_match: "true", category_match: "true", realization_state: "realized_current", temporal_reading: { kind: "undated" }
        });
        if (result.status !== "admitted") throw new Error(result.reason);
        return result.observation;
      });
      const priorRevisionBytes = committedRevisionRetentionBytes(seed.index);
      const cost = new RequestCostLedger();
      cost.recordRetainedLevels({ retained_states_current: seed.execution_receipt.actual!.retained_states_current,
        retained_bytes_current: baseInput.budget.memory_bytes - liveBytes });
      const delivered = runTaskEvidenceObservationLoop({
        input: { ...baseInput, budget: { ...baseInput.budget, page_budget: 2 },
          task_evidence: { mode: "select", contract, observations, max_observation_steps: 0 } },
        initialIndex: seed.index, cost, executionReceipt: seed.execution_receipt,
        deliveryId: seed.delivery_id!, requestDigest: "req-delta"
      });
      return { seed, delivered, cost: cost.snapshot(), priorRevisionBytes };
    };
    const funded = runLoop(100_000);
    expect(funded.delivered.index.entries).toHaveLength(2);
    const delta = committedRevisionRetentionBytes(funded.delivered.index) - funded.priorRevisionBytes;
    expect(delta).toBeGreaterThan(0);
    expect(funded.cost.phases.index.charged_retained_bytes).toBe(delta + 608);
    expect(funded.delivered.execution_receipt.task_delivery_receipt?.recoverable_observation_ids).toHaveLength(2);

    const tight = runLoop(11_000);
    expect(tight.delivered.index).toBe(tight.seed.index);
    expect(tight.delivered.execution_receipt.task_delivery_receipt?.recoverable_observation_ids).toHaveLength(1);
    expect(committedRevisionRetentionBytes(tight.seed.index)).toBe(tight.priorRevisionBytes);
    expect(tight.cost.phases.index.charged_retained_bytes).toBe(0);
    expect(tight.cost.phases.payload.charged_retained_bytes).toBeGreaterThan(0);
    expect(tight.cost.retained_bytes_current).toBe(baseInput.budget.memory_bytes - 11_000
      + tight.delivered.execution_receipt.task_delivery_retained_bytes!);
  });

  it("caps action read memory allowances, treats resourceLimited as budget_exhausted leaving targets unsettled, and tracks exact rebound revision bytes", async () => {
    const slice = await openSourceSlice((db) => databases.add(db));
    const repo = new SqliteFieldSourceRecordRepo(slice.database, fieldSha256);
    const rec = { ...hashedOriginalRecord(WS, "caroline moved four years ago from home country", "src-rl-1"), scope_class: "project" as const };
    repo.insert(rec);
    const baseReaders = readersFor(slice);
    const service = new RecallService({
      ...createDependencies().dependencies,
      now: () => NOW,
      observerReaders: {
        ...baseReaders,
        snapshotPin: () => ({ source_revision: "rev-rl", applied_at: NOW }),
        nominateSources: () => ({
          result: null,
          witness: [],
          admitted_roots: [sourceRecallTarget({
            workspace_id: WS, root_kind: "source_record", root_id: rec.record_id,
            source_version: rec.source_version, content_digest: rec.content_digest, evidence_object_id: rec.evidence_object_id
          })]
        })
      }
    });
    const exp = makeExp(rec.record_id, rec.source_version, rec.content_digest, rec.source_body!);
    const cat = catWith(exp, ["caroline moved"]);
    const obs = admitGroundedObservation(cat, {
      observation_id: "obs-rl-1", task_revision: "rev-rl", root_id: exp.root_id,
      source_version: exp.source_version, content_digest: exp.content_digest,
      mention_span_id: requireHostSpan(cat, "caroline moved").span_id,
      canonical_key: "caroline", compatibility_keys: ["home-country"],
      subject_match: "true", category_match: "unknown",
      realization_state: "realized_current", temporal_reading: { kind: "undated" }
    });
    if (obs.status !== "admitted") throw new Error(obs.reason);
    const contract: TaskContract = {
      contract_version: 1, task_revision: "rev-rl", query_digest: "qd-rl",
      query_tokens: ["caroline"], objective: { kind: "exact_count" },
      subject_requirement: "any", temporal_requirement: { kind: "any" },
      allowed_realization_states: ["realized_current"],
      declared_scope: { domain_id: "dom-rl", scope_kind: "open_corpus" }
    };
    const basePolicy = service.buildDefaultPolicy("chat", "rl-1", NOW);
    const policy: RecallPolicy = {
      ...basePolicy,
      coarse_filter: { ...basePolicy.coarse_filter, deterministic_match: { ...basePolicy.coarse_filter.deterministic_match, scope_filter: null } },
      fine_assessment: { ...basePolicy.fine_assessment, budgets: { ...basePolicy.fine_assessment.budgets, max_entries: 2, max_total_tokens: 4096 } }
    };
    const res = await service.recall({
      workspaceId: WS,
      taskSurface: { ...createTaskSurface(), display_name: "caroline" },
      strategy: "chat",
      queryText: "caroline",
      policyOverride: policy,
      pageBudget: 1,
      enumeration_policy: "native_query",
      result_kind_view: "source_only",
      response_view: "full",
      budget: {
        schema_version: CONDITIONAL_FIELD_SCHEMA_VERSION,
        work_units: 64_000, memory_bytes: 512_000, page_budget: 1, finalization_reserve: 50, min_envelope: 5
      },
      task_evidence: { mode: "select", contract, observations: [obs.observation], max_observation_steps: 2 },
      ...capableRecallConsumerDeclaration()
    });
    const initialIndex = res.index!;
    const rec2 = { ...hashedOriginalRecord(WS, "caroline home country sweden detail", "src-rl-2"), scope_class: "project" as const };
    repo.insert(rec2);

    // 1. Tight memory caps nativeByteLimit on bridge sourceRoots & sourceRoot, and resourceLimited -> budget_exhausted (leaving target unsettled)
    const seenHydrateLimits: Array<{ byteLimit?: number; nativeByteLimit?: number }> = [];
    const rlReaders: NonNullable<Parameters<typeof runTaskEvidenceObservationLoop>[0]["input"]["readers"]> = {
      ...baseReaders,
      sourceRoots: (args) => {
        expect(args.nativeByteLimit).toBe(12_500);
        const page = baseReaders.sourceRoots!(args);
        return { ...page, bytesRead: 200, metadataBytes: 0, resourceLimited: false };
      },
      sourceRoot: (args) => {
        seenHydrateLimits.push({ byteLimit: args.byteLimit, nativeByteLimit: args.nativeByteLimit });
        return { row: null, rowsRead: 0, bytesRead: 0, unavailable: false, resourceLimited: true };
      }
    };
    const cost1 = new RequestCostLedger();
    cost1.add("index", { native_bytes: 10_000 });
    const rlLoop = runTaskEvidenceObservationLoop({
      input: {
        workspace_id: WS, query_text: "caroline", authorized_scopes: ["project"],
        budget: {
          schema_version: CONDITIONAL_FIELD_SCHEMA_VERSION,
          work_units: 64_000, memory_bytes: 22_500, page_budget: 1, finalization_reserve: 50, min_envelope: 5
        },
        delivery_budget: { max_total_tokens: 8192, max_encoded_bytes: 32_768 },
        snapshot_id: initialIndex.snapshot_id, interpretation_clock: NOW, as_of: NOW, expires_at: "2030-01-01T00:00:00.000Z",
        readers: rlReaders,
        enumeration_policy: "native_query", response_view: "full",
        task_evidence: { mode: "select", contract, observations: [obs.observation], max_observation_steps: 2 }
      } as unknown as Parameters<typeof runTaskEvidenceObservationLoop>[0]["input"],
      initialIndex,
      cost: cost1,
      executionReceipt: res.execution_receipt!,
      deliveryId: res.execution_receipt?.task_delivery_receipt?.delivery_id ?? "del-rl",
      requestDigest: "req-rl"
    });
    expect(seenHydrateLimits[0]?.byteLimit).toBe(8192);
    expect(seenHydrateLimits[0]?.nativeByteLimit).toBe(12_300);
    expect(rlLoop.execution_receipt.verified_session?.last_read_failed).toBe(false);
    expect(rlLoop.execution_receipt.verified_session?.settled_action_keys).toEqual([]);
    expect(rlLoop.execution_receipt.verified_session?.failed_action_keys).toEqual([]);
    expect(rlLoop.execution_receipt.task_delivery_receipt?.execution_status).toBe("budget_exhausted");
    expect(rlLoop.execution_receipt.task_delivery_receipt?.execution_stop_reason).toBe("budget_exhausted");

    // 1b. Real SQLite sourceRoots receiving nativeByteLimit < 12_288 returns resourceLimited -> budget_exhausted
    const costSqliteRl = new RequestCostLedger();
    costSqliteRl.add("index", { native_bytes: 10_000 });
    const sqliteRlLoop = runTaskEvidenceObservationLoop({
      input: {
        workspace_id: WS, query_text: "caroline", authorized_scopes: ["project"],
        budget: {
          schema_version: CONDITIONAL_FIELD_SCHEMA_VERSION,
          work_units: 64_000, memory_bytes: 16_000, page_budget: 1, finalization_reserve: 50, min_envelope: 5
        },
        delivery_budget: { max_total_tokens: 4096, max_encoded_bytes: 32_768 },
        snapshot_id: initialIndex.snapshot_id, interpretation_clock: NOW, as_of: NOW, expires_at: "2030-01-01T00:00:00.000Z",
        readers: baseReaders,
        enumeration_policy: "native_query", response_view: "full",
        task_evidence: { mode: "select", contract, observations: [obs.observation], max_observation_steps: 2 }
      } as unknown as Parameters<typeof runTaskEvidenceObservationLoop>[0]["input"],
      initialIndex,
      cost: costSqliteRl,
      executionReceipt: res.execution_receipt!,
      deliveryId: res.execution_receipt?.task_delivery_receipt?.delivery_id ?? "del-rl-sqlite",
      requestDigest: "req-rl-sqlite"
    });
    expect(sqliteRlLoop.execution_receipt.task_delivery_receipt?.execution_status).toBe("budget_exhausted");
    expect(sqliteRlLoop.execution_receipt.task_delivery_receipt?.execution_stop_reason).toBe("budget_exhausted");

    // 1c. Zero remaining memory skips bridge discovery/hydration completely and emits budget_exhausted
    let calledZeroMem = false;
    const costZero = new RequestCostLedger();
    costZero.add("index", { native_bytes: 12_500 });
    const zeroMemLoop = runTaskEvidenceObservationLoop({
      input: {
        workspace_id: WS, query_text: "caroline", authorized_scopes: ["project"],
        budget: {
          schema_version: CONDITIONAL_FIELD_SCHEMA_VERSION,
          work_units: 64_000, memory_bytes: 12_500, page_budget: 1, finalization_reserve: 50, min_envelope: 5
        },
        delivery_budget: { max_total_tokens: 4096, max_encoded_bytes: 32_768 },
        snapshot_id: initialIndex.snapshot_id, interpretation_clock: NOW, as_of: NOW, expires_at: "2030-01-01T00:00:00.000Z",
        readers: {
          ...baseReaders,
          sourceRoots: () => { calledZeroMem = true; throw new Error("should not call"); },
          sourceRoot: () => { calledZeroMem = true; throw new Error("should not call"); }
        },
        enumeration_policy: "native_query", response_view: "full",
        task_evidence: { mode: "select", contract, observations: [obs.observation], max_observation_steps: 2 }
      } as unknown as Parameters<typeof runTaskEvidenceObservationLoop>[0]["input"],
      initialIndex,
      cost: costZero,
      executionReceipt: res.execution_receipt!,
      deliveryId: res.execution_receipt?.task_delivery_receipt?.delivery_id ?? "del-rl0",
      requestDigest: "req-rl0"
    });
    expect(calledZeroMem).toBe(false);
    expect(zeroMemLoop.execution_receipt.task_delivery_receipt?.execution_status).toBe("budget_exhausted");
    expect(zeroMemLoop.execution_receipt.task_delivery_receipt?.execution_stop_reason).toBe("budget_exhausted");

    // 2. Exact rebound revision-retention delta deducts only new revision bytes from FieldEngineState.remaining_memory_bytes
    let reboundRemaining: number | undefined;
    const baseState = {
      query_id: initialIndex.query_id,
      snapshot_id: initialIndex.snapshot_id,
      epoch: 1,
      interpretation: {
        schema_version: 1,
        view: { enumeration_policy: "native_query", result_kind_view: "source_only" }
      },
      remaining_memory_bytes: 50_000,
      remaining_work: [],
      memory_exhausted: false,
      last_observer_status: "exhausted",
      facets: [],
      binding: {
        kind: "bound",
        snapshot: {
          values: initialIndex.entries.map((entry) => ({
            accepting: true,
            state: productStateKeyFromIndexEntry(entry)
          })),
          facets: []
        }
      },
      projection_progress: {
        revision: "projection-generation:1",
        input_references: [],
        generation: 1,
        offset: 0,
        delivered_entries: {}
      }
    } as unknown as Parameters<typeof stageIndexField>[2];
    const reqArg = {
      workspace_id: WS,
      expires_at: "2030-01-01T00:00:00.000Z",
      interpretation_clock: NOW,
      authorized_scopes: ["project"]
    } as unknown as Parameters<typeof stageIndexField>[3];
    stageIndexField(initialIndex, () => {}, baseState, reqArg, Date.now() + 60_000, "exec-rev-delta", undefined, (_prev, next) => {
      reboundRemaining = next.remaining_memory_bytes;
    });
    const beforeBytes = committedRevisionRetentionBytes(initialIndex);
    const nextIndex = { ...initialIndex, entries: [...initialIndex.entries] };
    const xfer = transferPreparedIndexStateWithRollback(initialIndex, nextIndex);
    const afterBytes = committedRevisionRetentionBytes(xfer.index);
    expect(afterBytes).toBeGreaterThan(beforeBytes);
    expect(reboundRemaining).toBe(50_000 - (afterBytes - beforeBytes));
    xfer.rollback();
    expect(committedRevisionRetentionBytes(initialIndex)).toBe(beforeBytes);
  });

  it("debits metadataBytes and nativeBytes before outcome checks, propagates partial bridge hitResourceLimit and nomination resource_refusals as budget_exhausted, and holds MEMORY_PAYLOAD_READ_RESERVE across both discovery legs", async () => {
    const slice = await openSourceSlice((db) => databases.add(db));
    const repo = new SqliteFieldSourceRecordRepo(slice.database, fieldSha256);
    const seedRec = { ...hashedOriginalRecord(WS, "caroline moved four years ago from home country", "src-br-seed"), scope_class: "project" as const };
    const bridgeA = { ...hashedOriginalRecord(WS, "caroline home country sweden note alpha", "src-br-a"), scope_class: "project" as const };
    const bridgeB = { ...hashedOriginalRecord(WS, "caroline home country sweden note beta", "src-br-b"), scope_class: "project" as const };
    for (const r of [seedRec, bridgeA, bridgeB]) repo.insert(r);

    const baseReaders = readersFor(slice);
    const seedService = new RecallService({
      ...createDependencies().dependencies,
      now: () => NOW,
      observerReaders: {
        ...baseReaders,
        snapshotPin: () => ({ source_revision: "rev-br-edge", applied_at: NOW }),
        nominateSources: () => ({
          result: null,
          witness: [],
          admitted_roots: [sourceRecallTarget({
            workspace_id: WS, root_kind: "source_record", root_id: seedRec.record_id,
            source_version: seedRec.source_version, content_digest: seedRec.content_digest, evidence_object_id: seedRec.evidence_object_id
          })]
        })
      }
    });
    const expSeed = makeExp(seedRec.record_id, seedRec.source_version, seedRec.content_digest, seedRec.source_body!);
    const catSeed = catWith(expSeed, ["caroline moved"]);
    const obsSeed = admitGroundedObservation(catSeed, {
      observation_id: "obs-br-seed", task_revision: "rev-br-edge", root_id: expSeed.root_id,
      source_version: expSeed.source_version, content_digest: expSeed.content_digest,
      mention_span_id: requireHostSpan(catSeed, "caroline moved").span_id,
      canonical_key: "caroline", compatibility_keys: ["home-country"],
      subject_match: "true", category_match: "unknown",
      realization_state: "realized_current", temporal_reading: { kind: "undated" }
    });
    if (obsSeed.status !== "admitted") throw new Error(obsSeed.reason);
    const contract: TaskContract = {
      contract_version: 1, task_revision: "rev-br-edge", query_digest: "qd-br-edge",
      query_tokens: ["caroline"], objective: { kind: "exact_count" },
      subject_requirement: "any", temporal_requirement: { kind: "any" },
      allowed_realization_states: ["realized_current"],
      declared_scope: { domain_id: "dom-br-edge", scope_kind: "open_corpus" }
    };
    const basePolicy = seedService.buildDefaultPolicy("chat", "br-edge", NOW);
    const policy: RecallPolicy = {
      ...basePolicy,
      coarse_filter: { ...basePolicy.coarse_filter, deterministic_match: { ...basePolicy.coarse_filter.deterministic_match, scope_filter: null } },
      fine_assessment: { ...basePolicy.fine_assessment, budgets: { ...basePolicy.fine_assessment.budgets, max_entries: 2, max_total_tokens: 4096 } }
    };
    const res = await seedService.recall({
      workspaceId: WS,
      taskSurface: { ...createTaskSurface(), display_name: "caroline" },
      strategy: "chat",
      queryText: "caroline",
      policyOverride: policy,
      pageBudget: 1,
      enumeration_policy: "native_query",
      result_kind_view: "source_only",
      response_view: "full",
      budget: { schema_version: CONDITIONAL_FIELD_SCHEMA_VERSION, work_units: 64_000, memory_bytes: 512_000, page_budget: 1, finalization_reserve: 50, min_envelope: 5 },
      task_evidence: { mode: "select", contract, observations: [obsSeed.observation], max_observation_steps: 2 },
      ...capableRecallConsumerDeclaration()
    });
    const initialIndex = res.index!;
    const makeLoopInput = (readers: NonNullable<Parameters<typeof runTaskEvidenceObservationLoop>[0]["input"]["readers"]>, workUnits = 64_000) => ({
      workspace_id: WS,
      query_text: "caroline",
      authorized_scopes: ["project"],
      budget: { schema_version: CONDITIONAL_FIELD_SCHEMA_VERSION, work_units: workUnits, memory_bytes: 256_000, page_budget: 1, finalization_reserve: 10, min_envelope: 2 },
      delivery_budget: { max_total_tokens: 8192, max_encoded_bytes: 32_768 },
      snapshot_id: initialIndex.snapshot_id,
      interpretation_clock: NOW,
      as_of: NOW,
      expires_at: "2030-01-01T00:00:00.000Z",
      readers,
      enumeration_policy: "native_query",
      response_view: "full",
      task_evidence: { mode: "select", contract, observations: [obsSeed.observation], max_observation_steps: 2 }
    } as unknown as Parameters<typeof runTaskEvidenceObservationLoop>[0]["input"]);

    // 1. Direct metadataBytes & nativeBytes debits before outcome checks across open_at, adjacent_turns, open_directory_entry, and bridge sourceRoots
    const openAtCost = new RequestCostLedger();
    const openAtRes = executeGapAction({
      input: makeLoopInput({
        sourceRoot: () => ({ row: null, rowsRead: 1, bytesRead: 40, metadataBytes: 310, unavailable: true })
      }),
      gap: {
        kind: "open_at", root_id: seedRec.record_id, byte_offset: 0,
        target: { kind: "pinned_source", workspace_id: WS, root_id: seedRec.record_id, source_version: seedRec.source_version, content_digest: seedRec.content_digest, delivery_id: "del-oa", label: "R01" }
      },
      pool: { byRoot: new Map() }, budgetMaxTokens: 4096, cost: openAtCost
    });
    expect(openAtRes.outcome).toBe("read_failed");
    expect(openAtCost.snapshot().native_bytes).toBe(350);

    const adjCost = new RequestCostLedger();
    const adjRes = executeGapAction({
      input: makeLoopInput({
        adjacentSourceRoots: () => ({ rows: [], rowsRead: 1, bytesRead: 50, metadataBytes: 250, unavailable: false, resourceLimited: true })
      }),
      gap: {
        kind: "adjacent_turns", root_id: seedRec.record_id, adjacent_turns: 1,
        target: { kind: "pinned_source", workspace_id: WS, root_id: seedRec.record_id, source_version: seedRec.source_version, content_digest: seedRec.content_digest, delivery_id: "del-adj", label: "R01" }
      },
      pool: { byRoot: new Map() }, budgetMaxTokens: 4096, cost: adjCost
    });
    expect(adjRes.outcome).toBe("resource_limited");
    expect(adjCost.snapshot().native_bytes).toBe(300);

    const dirCost = new RequestCostLedger();
    const dirRes = executeGapAction({
      input: makeLoopInput({
        sourceRoot: () => ({ row: null, rowsRead: 1, bytesRead: 25, metadataBytes: 175, unavailable: true })
      }),
      gap: { kind: "open_directory_entry", label: "R02", matched_tokens: ["caroline"], target: { kind: "delivery_slot", workspace_id: WS, label: "R02", delivery_id: "del-dir" } },
      memberIndex: [{
        label: "R02", root_id: bridgeA.record_id, date: null, line: "dir line", producer: "first-message", in_pool: false,
        source_target: { root_kind: "source_record", root_id: bridgeA.record_id, source_version: bridgeA.source_version, content_digest: bridgeA.content_digest, evidence_object_id: bridgeA.evidence_object_id }
      }],
      pool: { byRoot: new Map() }, budgetMaxTokens: 4096, cost: dirCost
    });
    expect(dirRes.outcome).toBe("read_failed");
    expect(dirCost.snapshot().native_bytes).toBe(200);

    // 2. Partial bridge hydration hitResourceLimit (target 1 hydrated, target 2 resourceLimited) -> budget_exhausted, unsettled action, page_budget=1 retains seedRec, incurred cost preserved
    const partialCost = new RequestCostLedger();
    const partialLoop = runTaskEvidenceObservationLoop({
      input: makeLoopInput({
        ...baseReaders,
        sourceRoots: () => ({
          rows: [
            { kind: "source_record", workspace_id: WS, root_id: bridgeA.record_id, revision: bridgeA.source_version, digest: bridgeA.content_digest, evidence_object_id: bridgeA.evidence_object_id, scope_class: "project", content: bridgeA.source_body! },
            { kind: "source_record", workspace_id: WS, root_id: bridgeB.record_id, revision: bridgeB.source_version, digest: bridgeB.content_digest, evidence_object_id: bridgeB.evidence_object_id, scope_class: "project", content: bridgeB.source_body! }
          ],
          nativeVisits: 2, nativeBytes: 4_000, rowsRead: 2, bytesRead: 120, truncated: false, unavailable: false
        }),
        sourceRoot: (req) => {
          if (req.rootId === bridgeB.record_id) {
            return { row: null, rowsRead: 1, bytesRead: 64, metadataBytes: 256, unavailable: false, resourceLimited: true };
          }
          const base = baseReaders.sourceRoot!(req);
          return { ...base, metadataBytes: 180 };
        }
      }),
      initialIndex,
      cost: partialCost,
      executionReceipt: res.execution_receipt!,
      deliveryId: "del-partial",
      requestDigest: "req-partial"
    });
    expect(partialLoop.index.entries.map((e) => e.target.kind === "source_evidence" ? e.target.root_id : "")).toEqual([seedRec.record_id]);
    expect(partialLoop.execution_receipt.verified_session?.settled_action_keys).toEqual([]);
    expect(partialLoop.execution_receipt.verified_session?.failed_action_keys).toEqual([]);
    expect(partialLoop.execution_receipt.task_delivery_receipt?.execution_status).toBe("budget_exhausted");
    expect(partialLoop.execution_receipt.task_delivery_receipt?.execution_stop_reason).toBe("budget_exhausted");
    expect(partialCost.snapshot().native_bytes).toBeGreaterThanOrEqual(4_000 + 64 + 256 + 180);

    // 3. Nomination resource_refusals with 0 targets propagates resource_limited -> budget_exhausted
    const nomRefusalCost = new RequestCostLedger();
    const nomRefusalLoop = runTaskEvidenceObservationLoop({
      input: makeLoopInput({
        ...baseReaders,
        sourceRoots: undefined,
        nominateSources: () => ({
          result: {
            policy: "source-index-interleaved-prefix.v1",
            navigation_digest: null,
            completion: "partial",
            nominations: [],
            accounting: { attempted: 0, admitted: 0, duplicate: 0, rejected: 0, scope_denied: 0, native_unknown: 0, resource_refused: 1, stale: 0, nomination_limit: 0 },
            resources: { work: 1, memory_bytes: 0, native_bytes: 128, sql_internal_work: "unknown" },
            resource_refusals: [{ stage: "lexical", phase: "read_budget" }],
            lexical: { completion: "partial", index_coverage: "partial", reason: "read_budget", limitations: [], tokenization: null },
            vector: { completion: "not_run", state: null, reason: "read_budget", inspected_windows: 0, invalid_windows: 0, validation: "not_run", ranking: "exact_over_inspected_subset", input: { status: "unavailable", reason: "read_budget" } },
            limitations: []
          },
          witness: [],
          admitted_roots: []
        })
      }),
      initialIndex,
      cost: nomRefusalCost,
      executionReceipt: res.execution_receipt!,
      deliveryId: "del-nom-refusal",
      requestDigest: "req-nom-refusal"
    });
    expect(nomRefusalLoop.execution_receipt.verified_session?.settled_action_keys).toEqual([]);
    expect(nomRefusalLoop.execution_receipt.verified_session?.failed_action_keys).toEqual([]);
    expect(nomRefusalLoop.execution_receipt.task_delivery_receipt?.execution_status).toBe("budget_exhausted");
    expect(nomRefusalLoop.execution_receipt.task_delivery_receipt?.execution_stop_reason).toBe("budget_exhausted");

    // 4. MEMORY_PAYLOAD_READ_RESERVE is held across BOTH discovery legs (no drop from 6 to 1)
    let nomBudgetSeen: number | undefined;
    let nomFundingSeen: string | undefined;
    let enumCalledWithReducedHold = false;
    const holdCostZero = new RequestCostLedger();
    const holdZeroRes = executeGapAction({
      input: makeLoopInput({
        nominateSources: () => { throw new Error("should not call nominateSources when available <= MEMORY_PAYLOAD_READ_RESERVE"); },
        sourceRoots: () => { throw new Error("should not call sourceRoots when available <= MEMORY_PAYLOAD_READ_RESERVE"); }
      }, 10 + MEMORY_PAYLOAD_READ_RESERVE),
      gap: { kind: "bridge_recall", query_hint: "caroline", bridge_tokens: ["caroline"] },
      pool: { byRoot: new Map() }, budgetMaxTokens: 4096, cost: holdCostZero, finalizationReserve: 10
    });
    expect(holdZeroRes.outcome).toBe("resource_limited");

    const holdCostTwo = new RequestCostLedger();
    const holdTwoRes = executeGapAction({
      input: makeLoopInput({
        nominateSources: (args) => {
          nomBudgetSeen = args.budget.work_units;
          nomFundingSeen = args.funding;
          return {
            result: null, witness: [], admitted_roots: [],
            acquisition_resources: { work: 2, memory_bytes: 96, native_bytes: 64, sql_internal_work: "unknown" }
          };
        },
        sourceRoots: () => {
          enumCalledWithReducedHold = true;
          return { rows: [], nativeVisits: 0, nativeBytes: 0, rowsRead: 0, bytesRead: 0, truncated: false };
        }
      }, 10 + MEMORY_PAYLOAD_READ_RESERVE + 2),
      gap: { kind: "bridge_recall", query_hint: "caroline", bridge_tokens: ["caroline"] },
      pool: { byRoot: new Map() }, budgetMaxTokens: 4096, cost: holdCostTwo, finalizationReserve: 10
    });
    expect(nomBudgetSeen).toBe(2);
    expect(nomFundingSeen).toBe("request");
    expect(holdCostTwo.snapshot().native_bytes).toBeGreaterThanOrEqual(96);
    expect(enumCalledWithReducedHold).toBe(false);
    expect(holdTwoRes.outcome).toBe("resource_limited");
  });
});
