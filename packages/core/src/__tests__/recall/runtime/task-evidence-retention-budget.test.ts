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
import { committedRevisionRetentionBytes, stageIndexField, transferPreparedIndexStateWithRollback } from "../../../recall/runtime/recall-index-commit.js";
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
        return { ...page, bytesRead: 200 };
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
});
