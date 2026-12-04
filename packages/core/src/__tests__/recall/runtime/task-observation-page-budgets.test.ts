import { describe, expect, it, vi } from "vitest";
import {
  CONDITIONAL_FIELD_SCHEMA_VERSION,
  SourceSemanticResourceLedger,
  sourceIndexEntry,
  sourceRecallTarget,
  type TaskContract
} from "@do-soul/alaya-protocol";
import { admitGroundedObservation, issueHostSpanCatalog, requireHostSpan } from "../../../index.js";
import { BoundedIndexPayload } from "../../../recall/runtime/index-payload.js";
import { runConditionalFieldRecallWithReceipt } from "../../../recall/runtime/recall-service-runner.js";
import type { ConditionalFieldRecallRequest } from "../../../recall/runtime/recall-service-runner-types.js";
import { RequestCostLedger } from "../../../recall/runtime/request-cost-ledger.js";
import { framingReserve } from "../../../recall/runtime/recall-page-fit.js";
import { readSelectionDiagnostics, recordIndexTaskSelection, selectTaskEvidencePageOrder } from "../../../recall/runtime/task-evidence-page-selection.js";
import { runTaskEvidenceObservationLoop } from "../../../recall/runtime/task-evidence-observation-loop.js";
import { defaultBudget, FAR_FUTURE_EXPIRY, INTERPRETATION_CLOCK, SNAPSHOT_ID }
  from "../conditional-field/reference/deployment.fixture.js";

const DIG_U = `sha256:${"a".repeat(64)}`;

const DIG_P = `sha256:${"b".repeat(64)}`;

const DIG_C = `sha256:${"c".repeat(64)}`;

type SourceRootRequest = Parameters<NonNullable<ConditionalFieldRecallRequest["readers"]["sourceRoot"]>>[0];

describe("observation page budgets and lifecycle", () => {
  it("skips runTaskEvidenceObservationLoop and containerInventory on stale-snapshot invalidated continuations", () => {
    const containerSpy = vi.fn(() => ({
      status: "verified_complete" as const, domainId: "dom-frozen", pins: [],
      pendingRoundCount: 0, rowsRead: 0, bytesRead: 0
    }));
    const res = runConditionalFieldRecallWithReceipt({
      workspace_id: "ws-safety",
      query_text: "frozen query",
      authorized_scopes: ["project"],
      budget: defaultBudget({ work_units: 64, memory_bytes: 32_768, page_budget: 1 }),
      snapshot_id: SNAPSHOT_ID,
      interpretation_clock: INTERPRETATION_CLOCK,
      as_of: INTERPRETATION_CLOCK,
      expires_at: FAR_FUTURE_EXPIRY,
      continuation: {
        schema_version: 1,
        execution_id: "stale-exec-1",
        query_id: "q-stale",
        interpretation_id: "interp-stale",
        snapshot_id: `sha256:${"f".repeat(64)}`,
        authorized_scopes: ["project"],
        expires_at: "2020-01-01T00:00:00.000Z"
      },
      readers: { containerInventory: containerSpy },
      task_evidence: {
        mode: "select",
        max_observation_steps: 2,
        observations: [],
        contract: {
          contract_version: 1,
          task_revision: "rev-stale",
          query_digest: "qd-stale",
          query_tokens: ["frozen"],
          objective: { kind: "open_qa" },
          subject_requirement: "any",
          temporal_requirement: { kind: "any" },
          allowed_realization_states: ["realized_current"],
          declared_scope: { domain_id: "dom-frozen", scope_kind: "frozen_authorized_subset" }
        }
      }
    } as unknown as ConditionalFieldRecallRequest);
    expect(res.index.completeness.logical_index).toBe("invalidated");
    expect(containerSpy).not.toHaveBeenCalled();
  });

  it("rejects incremental fallback when max_total_tokens causes encodeIndexResults to omit Target #1 (Sol #2)", () => {
    const seedText = "bridge seed";
    const longTargetText = `bridge second ${"detail ".repeat(26)}`;
    const expSeed = {
      workspace_id: "ws-safety", root_id: "root-seed", source_version: "v1",
      content_digest: DIG_U, start_byte: 0, end_byte: Buffer.byteLength(seedText, "utf8"), text: seedText
    };
    const catSeed = issueHostSpanCatalog(expSeed, { requested_subspans: [{ rel_start: 0, rel_end: Buffer.byteLength(seedText, "utf8") }] });
    const obsSeed = admitGroundedObservation(catSeed, {
      observation_id: "obs-sol2-seed", task_revision: "rev-sol2", root_id: "root-seed",
      source_version: "v1", content_digest: DIG_U, mention_span_id: requireHostSpan(catSeed, seedText).span_id,
      canonical_key: "seed", compatibility_keys: ["bridge"],
      subject_match: "true", category_match: "unknown", realization_state: "realized_current", temporal_reading: { kind: "undated" }
    });
    if (obsSeed.status !== "admitted") throw new Error(obsSeed.reason);
    const contract: TaskContract = {
      contract_version: 1, task_revision: "rev-sol2", query_digest: "qd-sol2",
      query_tokens: ["bridge"], objective: { kind: "exact_count" },
      subject_requirement: "any", temporal_requirement: { kind: "any" },
      allowed_realization_states: ["realized_current"], declared_scope: { domain_id: "dom-sol2", scope_kind: "open_corpus" }
    };
    const seedRow = {
      kind: "source_record" as const, workspace_id: "ws-safety", root_id: "root-seed",
      revision: "v1", digest: DIG_U, evidence_object_id: null, scope_class: "project",
      content: seedText, content_start: 0, content_end: Buffer.byteLength(seedText, "utf8"),
      content_complete: true, original_complete: true, event_time: "2023-09-01T00:00:00.000Z"
    };
    const seedRun = runConditionalFieldRecallWithReceipt({
      workspace_id: "ws-safety", query_text: "bridge", authorized_scopes: ["project"],
      budget: { schema_version: CONDITIONAL_FIELD_SCHEMA_VERSION, work_units: 64_000, memory_bytes: 256_000, page_budget: 2, finalization_reserve: 10, min_envelope: 2 },
      delivery_budget: { max_total_tokens: 320, max_encoded_bytes: 32_768 },
      snapshot_id: SNAPSHOT_ID, interpretation_clock: "2023-10-01T00:00:00.000Z", as_of: "2023-10-01T00:00:00.000Z", expires_at: FAR_FUTURE_EXPIRY,
      enumeration_policy: "native_query", response_view: "full",
      readers: {
        sourceRoots: () => ({ rows: [seedRow], nativeVisits: 1, nativeBytes: 11, rowsRead: 1, bytesRead: 11, truncated: false, unavailable: false }),
        sourceRoot: () => ({ row: seedRow, unavailable: false, rowsRead: 1, bytesRead: 11 })
      },
      task_evidence: { mode: "select", contract, observations: [obsSeed.observation], max_observation_steps: 0 }
    } as unknown as ConditionalFieldRecallRequest);

    const target2 = sourceRecallTarget({
      workspace_id: "ws-safety", root_kind: "source_record", root_id: "root-sol2-omit",
      source_version: "v1", content_digest: DIG_P, evidence_object_id: null
    });
    const reserve2 = framingReserve(2);
    const calls: string[] = [];
    const fitArgs = {
      input: {
        workspace_id: "ws-safety", query_text: "bridge", authorized_scopes: ["project"],
        budget: { schema_version: CONDITIONAL_FIELD_SCHEMA_VERSION, work_units: reserve2 + 176, memory_bytes: 256_000, page_budget: 2, finalization_reserve: reserve2, min_envelope: 2 },
        delivery_budget: { max_total_tokens: 320, max_encoded_bytes: 32_768 },
        snapshot_id: seedRun.index.snapshot_id, interpretation_clock: "2023-10-01T00:00:00.000Z", as_of: "2023-10-01T00:00:00.000Z", expires_at: FAR_FUTURE_EXPIRY,
        enumeration_policy: "native_query", response_view: "full",
        readers: {
          nominateSources: () => ({
            result: null, witness: [], admitted_roots: [target2],
            acquisition_resources: { work: 1, memory_bytes: 64, native_bytes: 64, sql_internal_work: "unknown" }
          }),
          sourceRoot: (req: { rootId: string }) => {
            calls.push(req.rootId);
            return { row: {
              kind: "source_record", workspace_id: "ws-safety", root_id: req.rootId,
              revision: "v1", digest: req.rootId === "root-seed" ? DIG_U : DIG_P, evidence_object_id: null, scope_class: "project",
              content: req.rootId === "root-seed" ? seedText : longTargetText,
              content_start: 0, content_end: req.rootId === "root-seed" ? Buffer.byteLength(seedText, "utf8") : Buffer.byteLength(longTargetText, "utf8"),
              content_complete: true, original_complete: true, event_time: "2023-09-15T00:00:00.000Z"
            },
            unavailable: false, rowsRead: 1, nativeWork: 5, bytesRead: 64 };
          }
        },
        task_evidence: { mode: "select", contract, observations: [obsSeed.observation], max_observation_steps: 2 }
      } as unknown as ConditionalFieldRecallRequest,
      initialIndex: seedRun.index, cost: new RequestCostLedger(), executionReceipt: seedRun.execution_receipt,
      deliveryId: "del-sol2", requestDigest: "req-sol2"
    };
    expect(() => runTaskEvidenceObservationLoop({ ...fitArgs, cost: new RequestCostLedger(),
      input: { ...fitArgs.input, budget: { ...fitArgs.input.budget, work_units: reserve2 + 7 } }
    })).toThrow("Recall public envelope framing interrupted");
    expect(calls).toEqual([]);
    const loopRes = runTaskEvidenceObservationLoop(fitArgs);
    expect(calls).toContain(target2.root_id);
    expect(loopRes.index.entries.map((e) => e.target.kind === "source_evidence" ? e.target.root_id : "")).toEqual(["root-seed"]);
    expect(loopRes.execution_receipt.task_delivery_receipt?.selected_roots).toEqual(["root-seed"]);
    expect(loopRes.execution_receipt.task_delivery_receipt?.within_wire_budget).toBe(true);
  });

  it("caps aggregate candidate reads within childMeter.bytes and charges cached outcome footprint (Sol P1 #1)", () => {
    const body = "a".repeat(1024);
    const makeRow = (id: string, digest: string) => ({
      kind: "source_record" as const, workspace_id: "ws-safety", root_id: id,
      revision: "v1", digest, evidence_object_id: null, scope_class: "project",
      content: body, content_start: 0, content_end: 1024, content_complete: true, original_complete: true,
      event_time: "2023-09-01T00:00:00.000Z"
    });
    const exp1 = { workspace_id: "ws-safety", root_id: "root-cap-1", source_version: "v1", content_digest: DIG_U, start_byte: 0, end_byte: 1024, text: body };
    const cat1 = issueHostSpanCatalog(exp1, { requested_subspans: [{ rel_start: 0, rel_end: 16 }] });
    const obs1 = admitGroundedObservation(cat1, {
      observation_id: "obs-sol-p1-1", task_revision: "rev-p1-1", root_id: "root-cap-1",
      source_version: "v1", content_digest: DIG_U, mention_span_id: requireHostSpan(cat1, "aaaaaaaaaaaaaaaa").span_id,
      canonical_key: "cand-1", compatibility_keys: ["anchor"],
      subject_match: "true", category_match: "true", realization_state: "realized_current", temporal_reading: { kind: "undated" }
    });
    if (obs1.status !== "admitted") throw new Error("admit failed");
    const contract: TaskContract = {
      contract_version: 1, task_revision: "rev-p1-1", query_digest: "qd-p1-1",
      query_tokens: ["anchor"], objective: { kind: "exact_count" },
      subject_requirement: "any", temporal_requirement: { kind: "any" },
      allowed_realization_states: ["realized_current"], declared_scope: { domain_id: "dom-p1-1", scope_kind: "open_corpus" }
    };
    const seenNativeLimits: number[] = [];
    let sourceRootCalls = 0;
    // With memory_bytes=5_000 and page_budget=1, childMeter gets ~2_000 bytes, so candidate reads stop after <=2 of 4 roots.
    const res = runConditionalFieldRecallWithReceipt({
      workspace_id: "ws-safety", query_text: "anchor", authorized_scopes: ["project"],
      budget: { schema_version: CONDITIONAL_FIELD_SCHEMA_VERSION, work_units: 64_000, memory_bytes: 5_000, page_budget: 1, finalization_reserve: 50, min_envelope: 5 },
      delivery_budget: { max_total_tokens: 8192, max_encoded_bytes: 32_768 },
      snapshot_id: SNAPSHOT_ID, interpretation_clock: "2023-10-01T00:00:00.000Z", as_of: "2023-10-01T00:00:00.000Z", expires_at: FAR_FUTURE_EXPIRY,
      enumeration_policy: "native_query", response_view: "full",
      readers: {
        sourceRoots: () => ({
          rows: [
            { ...makeRow("root-cap-1", DIG_U), content: undefined },
            { ...makeRow("root-cap-2", DIG_P), content: undefined },
            { ...makeRow("root-cap-3", DIG_C), content: undefined },
            { ...makeRow("root-cap-4", DIG_U), content: undefined }
          ],
          nativeVisits: 4, nativeBytes: 120, rowsRead: 4, bytesRead: 120, truncated: false, unavailable: false
        }),
        sourceRoot: (req: { rootId: string; byteLimit: number; nativeByteLimit: number }) => {
          sourceRootCalls += 1;
          seenNativeLimits.push(req.nativeByteLimit);
          const dig = req.rootId === "root-cap-2" ? DIG_P : req.rootId === "root-cap-3" ? DIG_C : DIG_U;
          return { row: makeRow(req.rootId, dig), unavailable: false, rowsRead: 1, bytesRead: 1024 };
        }
      },
      task_evidence: { mode: "select", contract, observations: [obs1.observation], max_observation_steps: 0 }
    } as unknown as ConditionalFieldRecallRequest);
    expect(sourceRootCalls).toBeLessThanOrEqual(3);
    expect(seenNativeLimits[0]).toBeGreaterThan(0);
    if (seenNativeLimits.length >= 2) {
      expect(seenNativeLimits[1]).toBeLessThan(seenNativeLimits[0]!);
    }
    expect(res.execution_receipt.actual?.charged_retained_bytes).toBeGreaterThan(128);
  });

  it("releases sourceDependencies traversal scratch immediately so subsequent prepareDependencies calls are not starved (Sol P2 #5)", () => {
    const entries = ([DIG_U, DIG_P, DIG_C] as const).map((digest, idx) => {
      const rootId = `root-dep-${idx + 1}`;
      const entry = sourceIndexEntry({
        workspace_id: "ws-safety", root_kind: "source_record", root_id: rootId,
        source_version: "v1", content_digest: digest, evidence_object_id: null,
        association_milligrades: 500, hypothesis_id: "h-1", program_state: "p-1", time_state: "t-1", output_binding: "b-1"
      });
      return {
        ...entry,
        target: sourceRecallTarget({
          workspace_id: "ws-safety", root_kind: "source_record",
          root_id: rootId, source_version: "v1", content_digest: digest, evidence_object_id: null,
          span: { content_start: 0, content_end: 20, retained_extent: "body", content_complete: true, original_complete: true }
        })
      };
    });
    const depMemoryBudgets: number[] = [];
    const payload = new BoundedIndexPayload({
      workspaceId: "ws-safety",
      authorizedScopes: ["project"],
      asOf: INTERPRETATION_CLOCK,
      remainingMemoryBytes: 600,
      manifestationFor: () => "excerpt",
      readers: {
        sourceDependencies: (req) => {
          depMemoryBudgets.push(req.budget.memory_bytes);
          return {
            exposure: { status: "complete", roots: [], prerequisites: [] },
            resources: { work: 1, native_bytes: 0, memory_bytes: 350, sql_internal_work: "unknown" }
          };
        }
      }
    });
    const remainingWork = payload.prepareDependencies(entries, 100, 0);
    expect(remainingWork).toBe(97);
    expect(depMemoryBudgets).toHaveLength(3);
    expect(depMemoryBudgets.every((b) => b >= 400)).toBe(true);
    expect(payload.remainingMemoryBytes).toBeGreaterThan(400);
  });

  it("refuses uncharged selection outcome caching and candidate retention overflow under tight memory_bytes (Sol 6b53 P1 #1)", () => {
    const contract: TaskContract = {
      contract_version: 1, task_revision: "rev-mem-tight", query_digest: "qd-mem-tight",
      query_tokens: ["anchor"], objective: { kind: "exact_count" },
      subject_requirement: "any", temporal_requirement: { kind: "any" },
      allowed_realization_states: ["realized_current"], declared_scope: { domain_id: "dom-mem-tight", scope_kind: "open_corpus" }
    };
    const originState = {} as Parameters<typeof selectTaskEvidencePageOrder>[0]["originState"];
    const baseVal = {
      accepting: true,
      milligrades: 900,
      state: {
        target: sourceRecallTarget({
          workspace_id: "ws-safety", root_kind: "source_record", root_id: "root-mem-1",
          source_version: "v1", content_digest: DIG_U, evidence_object_id: null
        }),
        hypothesis_id: "h-1", program_state: "p-1", time_state: "t-1", binding_context: "b-1"
      }
    } as unknown as Parameters<typeof selectTaskEvidencePageOrder>[0]["snapshot"]["values"][number];
    const baseAccessor = { size: 1, at: (idx: number) => (idx === 0 ? baseVal : undefined) };
    let rootReads = 0;
    const tightMeter = new SourceSemanticResourceLedger({ work_units: 1_000, memory_bytes: 32 });
    const returned = selectTaskEvidencePageOrder({
      originState,
      state: { source_facts: new Map() } as unknown as Parameters<typeof selectTaskEvidencePageOrder>[0]["state"],
      input: {
        workspace_id: "ws-safety", query_text: "anchor", authorized_scopes: ["project"],
        budget: { schema_version: CONDITIONAL_FIELD_SCHEMA_VERSION, work_units: 1_000, memory_bytes: 32, page_budget: 2, finalization_reserve: 2, min_envelope: 1 },
        delivery_budget: { max_total_tokens: 4096, max_encoded_bytes: 16_384 },
        snapshot_id: SNAPSHOT_ID, interpretation_clock: INTERPRETATION_CLOCK, as_of: INTERPRETATION_CLOCK, expires_at: FAR_FUTURE_EXPIRY,
        enumeration_policy: "native_query", response_view: "full",
        readers: {
          sourceRoot: () => {
            rootReads += 1;
            return {
              row: {
                kind: "source_record", workspace_id: "ws-safety", root_id: "root-mem-1",
                revision: "v1", digest: DIG_U, evidence_object_id: null, scope_class: "project",
                content: "witness", content_start: 0, content_end: 7, content_complete: true, original_complete: true, event_time: INTERPRETATION_CLOCK
              },
              unavailable: false, rowsRead: 1, bytesRead: 7
            };
          }
        },
        task_evidence: { mode: "select", contract, observations: [], max_observation_steps: 0 }
      } as unknown as ConditionalFieldRecallRequest,
      interpretation: { query_id: "q-mem", snapshot_id: SNAPSHOT_ID } as unknown as Parameters<typeof selectTaskEvidencePageOrder>[0]["interpretation"],
      snapshot: { values: [baseVal] } as unknown as Parameters<typeof selectTaskEvidencePageOrder>[0]["snapshot"],
      baseOrderedValues: baseAccessor,
      meter: tightMeter,
      cost: new RequestCostLedger(),
      requestDigest: "req-mem-tight",
      reserveWorkForFraming: 0,
      reserveMemoryBytes: 0
    });
    expect(returned).toBe(baseAccessor);
    expect(rootReads).toBe(0);
    expect(tightMeter.spentBytes).toBe(0);
    const dummyIndex = { entries: [] } as unknown as Parameters<typeof recordIndexTaskSelection>[0];
    recordIndexTaskSelection(dummyIndex, originState);
    expect(readSelectionDiagnostics(dummyIndex)).toBeUndefined();
  });

  it("fast-paths selectTaskEvidencePageOrder on empty observations, keeps initial seeds alongside newly acquired roots, and releases transient nomination scan bytes across multi-step bridge loops", () => {
    const emptyObsContract: TaskContract = {
      contract_version: 1, task_revision: "rev-fast", query_digest: "qd-fast",
      query_tokens: ["spitfire"], objective: { kind: "open_qa" },
      subject_requirement: "any", temporal_requirement: { kind: "any" },
      allowed_realization_states: ["realized_current"],
      declared_scope: { domain_id: "dom-fast", scope_kind: "open_corpus" }
    };
    const makeRow = (id: string, body: string) => ({
      kind: "source_record" as const, workspace_id: "ws-safety", root_id: id,
      revision: "v1", digest: DIG_U, evidence_object_id: null, scope_class: "project",
      content: body, content_start: 0, content_end: body.length, content_complete: true, original_complete: true, event_time: INTERPRETATION_CLOCK
    });
    const seedRows = [
      makeRow("root-seed-0", "initial hit spitfire model"),
      makeRow("root-seed-1", "initial hit secondary context"),
      makeRow("root-seed-2", "initial hit trailing note")
    ];
    const bridgeARow = makeRow("root-bridge-a", "bridge alpha scale model kit");
    const bridgeBRow = makeRow("root-bridge-b", "bridge beta hobby shop");
    let pageSelReads = 0;
    const baseInput = {
      workspace_id: "ws-safety", query_text: "spitfire", authorized_scopes: ["project"],
      budget: { schema_version: CONDITIONAL_FIELD_SCHEMA_VERSION, work_units: 120_000, memory_bytes: 120_000, page_budget: 4, finalization_reserve: 50, min_envelope: 5 },
      delivery_budget: { max_total_tokens: 36_864, max_encoded_bytes: 65_536 },
      snapshot_id: SNAPSHOT_ID, interpretation_clock: INTERPRETATION_CLOCK, as_of: INTERPRETATION_CLOCK, expires_at: FAR_FUTURE_EXPIRY,
      enumeration_policy: "native_query", response_view: "full",
      readers: {
        sourceRoots: () => ({ rows: seedRows, nativeVisits: 3, nativeBytes: 256, rowsRead: 3, bytesRead: 256, truncated: false, unavailable: false }),
        sourceRoot: (req: SourceRootRequest) => {
          pageSelReads += 1;
          const hit = [...seedRows, bridgeARow, bridgeBRow].find((r) => r.root_id === req.rootId);
          return hit ? { row: hit, unavailable: false, rowsRead: 1, bytesRead: hit.content.length } : { row: null, unavailable: true, rowsRead: 0, bytesRead: 0 };
        }
      },
      task_evidence: {
        mode: "select", contract: emptyObsContract, observations: [], max_observation_steps: 4,
        bridge_hints: [
          { query_hint: "scale model kit", bridge_tokens: ["scale", "model", "kit"] },
          { query_hint: "hobby shop", bridge_tokens: ["hobby", "shop"] }
        ]
      }
    } as unknown as ConditionalFieldRecallRequest;
    const fastOrigin = {} as Parameters<typeof selectTaskEvidencePageOrder>[0]["originState"];
    const fastMeter = new SourceSemanticResourceLedger({ work_units: 60_000, memory_bytes: 60_000 });
    const fastValues = seedRows.map((r) => ({
      accepting: true,
      milligrades: 900,
      state: {
        target: sourceRecallTarget({
          workspace_id: "ws-safety", root_kind: "source_record", root_id: r.root_id,
          source_version: "v1", content_digest: DIG_U, evidence_object_id: null
        }),
        hypothesis_id: "h-1", program_state: "p-1", time_state: "t-1", binding_context: "b-1"
      }
    })) as unknown as Parameters<typeof selectTaskEvidencePageOrder>[0]["snapshot"]["values"];
    const fastAccessor = { size: fastValues.length, at: (idx: number) => fastValues[idx] };
    const fastOut = selectTaskEvidencePageOrder({
      originState: fastOrigin,
      state: { source_facts: new Map() } as unknown as Parameters<typeof selectTaskEvidencePageOrder>[0]["state"],
      input: baseInput,
      interpretation: { query_id: "q-fast", snapshot_id: SNAPSHOT_ID } as unknown as Parameters<typeof selectTaskEvidencePageOrder>[0]["interpretation"],
      snapshot: { values: fastValues } as unknown as Parameters<typeof selectTaskEvidencePageOrder>[0]["snapshot"],
      baseOrderedValues: fastAccessor,
      meter: fastMeter,
      cost: new RequestCostLedger(),
      requestDigest: "req-fast",
      reserveWorkForFraming: 0
    });
    expect(fastOut).toBe(fastAccessor);
    expect(pageSelReads).toBe(0);
    expect(fastMeter.spentWork).toBe(0);

    // Full loop: 3 initial seeds + 2 multi-step bridge probes that each incur 70 KB transient scan native_bytes
    // inside a 120 KB memory_bytes budget (would fail at step 1 without transient scan byte release,
    // and would evict all initial seeds without seed:<root> obligations).
    const seedOnlyRun = runConditionalFieldRecallWithReceipt({
      ...baseInput,
      task_evidence: { ...baseInput.task_evidence!, max_observation_steps: 0 }
    });
    let nomCalls = 0;
    const loopRes = runTaskEvidenceObservationLoop({
      input: {
        ...baseInput,
        snapshot_id: seedOnlyRun.index.snapshot_id,
        readers: {
          ...baseInput.readers,
          nominateSources: (args) => {
            nomCalls += 1;
            const targetRow = args.query.includes("scale") ? bridgeARow : bridgeBRow;
            return {
              result: {
                policy: "source-index-interleaved-prefix.v1",
                navigation_digest: null,
                completion: "complete",
                nominations: [],
                accounting: { attempted: 1, admitted: 1, duplicate: 0, rejected: 0, scope_denied: 0, native_unknown: 0, resource_refused: 0, stale: 0, nomination_limit: 0 },
                resources: { work: 10, memory_bytes: 70_000, native_bytes: 70_000, sql_internal_work: "unknown" },
                resource_refusals: [],
                lexical: { completion: "complete", index_coverage: "complete", reason: null, limitations: [], tokenization: null },
                vector: { completion: "not_run", state: null, reason: "not_requested", inspected_windows: 0, invalid_windows: 0, validation: "not_run", ranking: "exact_over_inspected_subset", input: { status: "unavailable", reason: "not_requested" } },
                limitations: []
              },
              witness: [],
              admitted_roots: [sourceRecallTarget({
                workspace_id: "ws-safety", root_kind: "source_record", root_id: targetRow.root_id,
                source_version: "v1", content_digest: DIG_U, evidence_object_id: null
              })]
            };
          }
        }
      },
      initialIndex: seedOnlyRun.index,
      cost: new RequestCostLedger(),
      executionReceipt: seedOnlyRun.execution_receipt,
      deliveryId: "del-multistep",
      requestDigest: "req-multistep"
    });
    expect(nomCalls).toBe(2);
    expect(loopRes.execution_receipt.task_delivery_receipt?.resource_vector.open_actions_taken).toBe(2);
    const deliveredRoots = loopRes.execution_receipt.task_delivery_receipt?.selected_roots ?? [];
    expect(deliveredRoots).toContain("root-bridge-a");
    expect(deliveredRoots).toContain("root-bridge-b");
    expect(deliveredRoots).toContain("root-seed-0");
    // page_budget = 4: 2 acquired roots displace only 1 trailing seed (root-seed-2), keeping top seeds root-seed-0 & root-seed-1.
    expect(deliveredRoots).toHaveLength(4);
    expect(deliveredRoots).toContain("root-seed-1");
  });
});
