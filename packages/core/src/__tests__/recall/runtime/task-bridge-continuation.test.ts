import { describe, expect, it } from "vitest";
import { CONDITIONAL_FIELD_SCHEMA_VERSION, SourceSemanticResourceLedger, sourceGoldRootIdentity, sourceRecallTarget, type TaskContract } from "@do-soul/alaya-protocol";
import { CoreError } from "../../../shared/errors.js";
import { admitGroundedObservation, issueHostSpanCatalog, requireHostSpan } from "../../../index.js";
import { runConditionalFieldRecallWithReceipt } from "../../../recall/runtime/recall-service-runner.js";
import type { ConditionalFieldRecallRequest } from "../../../recall/runtime/recall-service-runner-types.js";
import { RequestCostLedger } from "../../../recall/runtime/request-cost-ledger.js";
import { framingReserve } from "../../../recall/runtime/recall-page-fit.js";
import { attachIndexSurfaces, captureIndexPassageEnrichment, captureIndexPreviews, captureIndexSourceMetadata } from "../../../recall/runtime/recall-index-commit.js";
import { encodeRecallAssembly } from "../../../recall/runtime/recall-page-encoding.js";
import { runTaskEvidenceObservationLoop } from "../../../recall/runtime/task-evidence-observation-loop.js";
import { FAR_FUTURE_EXPIRY, INTERPRETATION_CLOCK, SNAPSHOT_ID } from "../conditional-field/reference/deployment.fixture.js";

const DIG_U = `sha256:${"a".repeat(64)}`;

const DIG_P = `sha256:${"b".repeat(64)}`;

const DIG_C = `sha256:${"c".repeat(64)}`;

type SourceRootRequest = Parameters<NonNullable<ConditionalFieldRecallRequest["readers"]["sourceRoot"]>>[0];

describe("bridge recall continuation", () => {
  it("gives input.as_of precedence over initialIndex.as_of and retains first hydrated bridge target when second hits resource floor", () => {
    const seedText = "bridge anchor note";
    const expSeed = {
      workspace_id: "ws-safety", root_id: "root-seed", source_version: "v1",
      content_digest: DIG_U, start_byte: 0, end_byte: Buffer.byteLength(seedText, "utf8"), text: seedText
    };
    const catSeed = issueHostSpanCatalog(expSeed, {
      requested_subspans: [{ rel_start: 0, rel_end: Buffer.byteLength(seedText, "utf8") }]
    });
    const obsSeed = admitGroundedObservation(catSeed, {
      observation_id: "obs-seed", task_revision: "rev-loop-safety", root_id: "root-seed",
      source_version: "v1", content_digest: DIG_U,
      mention_span_id: requireHostSpan(catSeed, seedText).span_id,
      canonical_key: "anchor", compatibility_keys: ["bridge"],
      subject_match: "true", category_match: "unknown",
      realization_state: "realized_current", temporal_reading: { kind: "undated" }
    });
    if (obsSeed.status !== "admitted") throw new Error(obsSeed.reason);
    const contract: TaskContract = {
      contract_version: 1, task_revision: "rev-loop-safety", query_digest: "qd-loop-safety",
      query_tokens: ["bridge"], objective: { kind: "exact_count" },
      subject_requirement: "any", temporal_requirement: { kind: "any" },
      allowed_realization_states: ["realized_current"],
      declared_scope: { domain_id: "dom-loop-safety", scope_kind: "open_corpus" }
    };
    const seedRow = {
      kind: "source_record" as const, workspace_id: "ws-safety", root_id: "root-seed",
      revision: "v1", digest: DIG_U, evidence_object_id: null, scope_class: "project",
      content: seedText, content_start: 0, content_end: Buffer.byteLength(seedText, "utf8"),
      content_complete: true, original_complete: true, event_time: "2023-09-01T00:00:00.000Z"
    };
    const seedRun = runConditionalFieldRecallWithReceipt({
      workspace_id: "ws-safety",
      query_text: "bridge",
      authorized_scopes: ["project"],
      budget: { schema_version: CONDITIONAL_FIELD_SCHEMA_VERSION, work_units: 64_000, memory_bytes: 256_000, page_budget: 16, finalization_reserve: 50, min_envelope: 5 },
      delivery_budget: { max_total_tokens: 8192, max_encoded_bytes: 32_768 },
      snapshot_id: SNAPSHOT_ID,
      interpretation_clock: "2023-10-01T00:00:00.000Z",
      as_of: "2023-10-01T00:00:00.000Z",
      expires_at: FAR_FUTURE_EXPIRY,
      enumeration_policy: "native_query",
      response_view: "full",
      readers: {
        sourceRoots: () => ({ rows: [seedRow], nativeVisits: 1, nativeBytes: 18, rowsRead: 1, bytesRead: 18, truncated: false, unavailable: false }),
        sourceRoot: () => ({ row: seedRow, unavailable: false, rowsRead: 1, bytesRead: 18 })
      },
      task_evidence: { mode: "select", contract, observations: [obsSeed.observation], max_observation_steps: 0 }
    } as unknown as ConditionalFieldRecallRequest);

    const makeLoopReq = (readers: ConditionalFieldRecallRequest["readers"]) => ({
      workspace_id: "ws-safety",
      query_text: "bridge",
      authorized_scopes: ["project"],
      budget: { schema_version: CONDITIONAL_FIELD_SCHEMA_VERSION, work_units: 64_000, memory_bytes: 256_000, page_budget: 16, finalization_reserve: 10, min_envelope: 2 },
      delivery_budget: { max_total_tokens: 8192, max_encoded_bytes: 32_768 },
      snapshot_id: seedRun.index.snapshot_id,
      interpretation_clock: "2023-10-01T00:00:00.000Z",
      as_of: "2023-10-01T00:00:00.000Z",
      expires_at: FAR_FUTURE_EXPIRY,
      enumeration_policy: "native_query",
      response_view: "full",
      readers,
      task_evidence: { mode: "select", contract, observations: [obsSeed.observation], max_observation_steps: 2 }
    } as unknown as ConditionalFieldRecallRequest);

    // (c1) Prehydration as_of cutoff: input.as_of (2023-10-01) overrides initialIndex.as_of (2023-11-01) and rejects valid_from=2023-10-15; positive control with 2023-11-01 admits both
    const futureText = "bridge post-cutoff note";
    const expFuture = {
      workspace_id: "ws-safety", root_id: "root-future-bridge", source_version: "v1",
      content_digest: DIG_P, start_byte: 0, end_byte: Buffer.byteLength(futureText, "utf8"), text: futureText
    };
    const catFuture = issueHostSpanCatalog(expFuture, {
      requested_subspans: [{ rel_start: 0, rel_end: Buffer.byteLength(futureText, "utf8") }]
    });
    const obsFutureBridge = admitGroundedObservation(catFuture, {
      observation_id: "obs-future-bridge", task_revision: "rev-loop-safety", root_id: "root-future-bridge",
      source_version: "v1", content_digest: DIG_P,
      mention_span_id: requireHostSpan(catFuture, futureText).span_id,
      canonical_key: "future-bridge", compatibility_keys: ["bridge"],
      subject_match: "true", category_match: "true",
      realization_state: "realized_current", temporal_reading: { kind: "undated" }
    });
    if (obsFutureBridge.status !== "admitted") throw new Error(obsFutureBridge.reason);
    const futureBridgeTarget = sourceRecallTarget({
      workspace_id: "ws-safety", root_kind: "source_record", root_id: "root-future-bridge",
      source_version: "v1", content_digest: DIG_P, evidence_object_id: null
    });
    const bridgeSourceRootCalls: string[] = [];
    const asOfBase = makeLoopReq({
      nominateSources: () => ({ result: null, witness: [], admitted_roots: [futureBridgeTarget] }),
      sourceRoot: (req) => {
        bridgeSourceRootCalls.push(req.rootId);
        return {
          row: {
            kind: "source_record", workspace_id: "ws-safety", root_id: req.rootId,
            revision: "v1", digest: req.rootId === "root-seed" ? DIG_U : DIG_P, evidence_object_id: null, scope_class: "project",
            content: req.rootId === "root-seed" ? seedText : futureText,
            content_start: 0, content_end: req.rootId === "root-seed" ? 18 : 23,
            content_complete: true, original_complete: true, event_time: "2023-10-15T00:00:00.000Z",
            valid_from: req.rootId === "root-seed" ? "2023-09-01T00:00:00.000Z" : "2023-10-15T00:00:00.000Z",
            valid_to: null
          },
          unavailable: false, rowsRead: 1, bytesRead: 23
        };
      }
    });
    const cloneIndexWithAsOf = (asOfIso: string) => {
      const cloned = { ...seedRun.index, as_of: asOfIso };
      attachIndexSurfaces(
        cloned,
        captureIndexPreviews(seedRun.index, asOfBase.readers, "ws-safety"),
        captureIndexSourceMetadata(seedRun.index),
        captureIndexPassageEnrichment(seedRun.index)
      );
      return cloned;
    };
    const prehydrateAsOfCutoff = runTaskEvidenceObservationLoop({
      input: {
        ...asOfBase,
        task_evidence: { mode: "select", contract, observations: [obsSeed.observation, obsFutureBridge.observation], max_observation_steps: 0 }
      } as unknown as ConditionalFieldRecallRequest,
      initialIndex: cloneIndexWithAsOf("2023-11-01T00:00:00.000Z"),
      cost: new RequestCostLedger(),
      executionReceipt: seedRun.execution_receipt,
      deliveryId: "del-asof-c1-cutoff",
      requestDigest: "req-asof-c1-cutoff"
    });
    expect(prehydrateAsOfCutoff.index.entries.map((e) => e.target.kind === "source_evidence" ? e.target.root_id : "")).toEqual(["root-seed"]);
    const prehydrateAsOfPos = runTaskEvidenceObservationLoop({
      input: {
        ...asOfBase,
        as_of: "2023-11-01T00:00:00.000Z",
        task_evidence: { mode: "select", contract, observations: [obsSeed.observation, obsFutureBridge.observation], max_observation_steps: 0 }
      } as unknown as ConditionalFieldRecallRequest,
      initialIndex: cloneIndexWithAsOf("2023-11-01T00:00:00.000Z"),
      cost: new RequestCostLedger(),
      executionReceipt: seedRun.execution_receipt,
      deliveryId: "del-asof-c1-pos",
      requestDigest: "req-asof-c1-pos"
    });
    expect(prehydrateAsOfPos.index.entries.map((e) => e.target.kind === "source_evidence" ? e.target.root_id : "")).toEqual(["root-seed", "root-future-bridge"]);

    // (c2) Gap-action (executeBridgeRecall) as_of cutoff: only obsSeed in observations so while loop genuinely runs executeBridgeRecall
    const reserve2C2 = framingReserve(2);
    bridgeSourceRootCalls.length = 0;
    const gapCutoffInput = {
      ...asOfBase,
      budget: { schema_version: CONDITIONAL_FIELD_SCHEMA_VERSION, work_units: reserve2C2 + 512, memory_bytes: 256_000, page_budget: 2, finalization_reserve: reserve2C2, min_envelope: 2 },
      task_evidence: { mode: "select", contract, observations: [obsSeed.observation], max_observation_steps: 2 }
    } as const satisfies ConditionalFieldRecallRequest;
    const gapCutoffArgs = {
      input: gapCutoffInput,
      initialIndex: cloneIndexWithAsOf("2023-11-01T00:00:00.000Z"),
      cost: new RequestCostLedger(),
      executionReceipt: seedRun.execution_receipt,
      deliveryId: "del-asof-c2-cutoff",
      requestDigest: "req-asof-c2-cutoff"
    };
    expect(() => runTaskEvidenceObservationLoop({ ...gapCutoffArgs, cost: new RequestCostLedger(),
      input: { ...gapCutoffInput, budget: { ...gapCutoffInput.budget, work_units: reserve2C2 + 20 } }
    })).toThrow("Recall public envelope framing interrupted");
    expect(bridgeSourceRootCalls).toEqual([]);
    const gapAsOfCutoff = runTaskEvidenceObservationLoop(gapCutoffArgs);
    expect(bridgeSourceRootCalls).toEqual(["root-future-bridge"]);
    expect(gapAsOfCutoff.index.entries.map((e) => e.target.kind === "source_evidence" ? e.target.root_id : "")).toEqual(["root-seed"]);

    bridgeSourceRootCalls.length = 0;
    const gapAsOfPos = runTaskEvidenceObservationLoop({
      input: {
        ...gapCutoffInput,
        as_of: "2023-11-01T00:00:00.000Z",
      },
      initialIndex: cloneIndexWithAsOf("2023-11-01T00:00:00.000Z"),
      cost: new RequestCostLedger(),
      executionReceipt: seedRun.execution_receipt,
      deliveryId: "del-asof-c2-pos",
      requestDigest: "req-asof-c2-pos"
    });
    expect(bridgeSourceRootCalls).toEqual(["root-future-bridge"]);
    expect(gapAsOfPos.index.entries.map((e) => e.target.kind === "source_evidence" ? e.target.root_id : "")).toEqual(["root-seed", "root-future-bridge"]);

    // Keep the physical read outcome fixed while varying the total work available for verification and delivery.
    const b1Text = "bridge first target hydrated";
    const expB1 = {
      workspace_id: "ws-safety", root_id: "root-bridge-1", source_version: "v1",
      content_digest: DIG_P, start_byte: 0, end_byte: Buffer.byteLength(b1Text, "utf8"), text: b1Text
    };
    const catB1 = issueHostSpanCatalog(expB1, {
      requested_subspans: [{ rel_start: 0, rel_end: Buffer.byteLength(b1Text, "utf8") }]
    });
    const obsB1 = admitGroundedObservation(catB1, {
      observation_id: "obs-bridge-1", task_revision: "rev-loop-safety", root_id: "root-bridge-1",
      source_version: "v1", content_digest: DIG_P,
      mention_span_id: requireHostSpan(catB1, b1Text).span_id,
      canonical_key: "bridge-first", compatibility_keys: ["bridge"],
      subject_match: "true", category_match: "true",
      realization_state: "realized_current", temporal_reading: { kind: "undated" }
    });
    if (obsB1.status !== "admitted") throw new Error(obsB1.reason);
    const bridgeTarget1 = sourceRecallTarget({
      workspace_id: "ws-safety", root_kind: "source_record", root_id: "root-bridge-1",
      source_version: "v1", content_digest: DIG_P, evidence_object_id: null
    });
    const bridgeTarget2 = sourceRecallTarget({
      workspace_id: "ws-safety", root_kind: "source_record", root_id: "root-bridge-2",
      source_version: "v1", content_digest: DIG_C, evidence_object_id: null
    });
    const reserve2 = framingReserve(2);
    for (const { allowance, expectedRoots } of [
      { allowance: 23, expectedRoots: [] },
      { allowance: 84, expectedRoots: ["root-seed"] },
      { allowance: 512, expectedRoots: ["root-seed", "root-bridge-1"] }
    ]) {
      const sourceRootCalls: string[] = [];
      const partialCost = new RequestCostLedger();
      const partialLoopReq = makeLoopReq({
        nominateSources: () => ({
          result: null, witness: [], admitted_roots: [bridgeTarget1, bridgeTarget2],
          acquisition_resources: { work: 1, memory_bytes: 64, native_bytes: 64, sql_internal_work: "unknown" }
        }),
        sourceRoot: (req) => {
          if (req.rootId === "root-bridge-2") {
            return { row: null, unavailable: false, resourceLimited: true, rowsRead: 0, nativeWork: 0, bytesRead: 0 };
          }
          sourceRootCalls.push(req.rootId);
          const isSeed = req.rootId === "root-seed";
          const txt = isSeed ? seedText : b1Text;
          return {
            row: {
              kind: "source_record", workspace_id: "ws-safety", root_id: req.rootId,
              revision: "v1", digest: isSeed ? DIG_U : DIG_P, evidence_object_id: null, scope_class: "project",
              content: txt, content_start: 0, content_end: Buffer.byteLength(txt, "utf8"),
              content_complete: true, original_complete: true, event_time: "2023-09-15T00:00:00.000Z"
            },
            unavailable: false, rowsRead: 1, nativeWork: 7, bytesRead: Buffer.byteLength(txt, "utf8")
          };
        }
      });
      const runPartial = () => runTaskEvidenceObservationLoop({
        input: {
          ...partialLoopReq,
          budget: { schema_version: CONDITIONAL_FIELD_SCHEMA_VERSION, work_units: reserve2 + allowance, memory_bytes: 256_000,
            page_budget: 2, finalization_reserve: reserve2, min_envelope: 2 },
          task_evidence: { mode: "select", contract, observations: [obsSeed.observation], max_observation_steps: 2 }
        } as unknown as ConditionalFieldRecallRequest,
        initialIndex: cloneIndexWithAsOf(seedRun.index.as_of ?? "2023-10-01T00:00:00.000Z"),
        cost: partialCost,
        executionReceipt: seedRun.execution_receipt,
        deliveryId: `del-partial-retain-${allowance}`,
        requestDigest: `req-partial-retain-${allowance}`
      });
      if (expectedRoots.length === 0) {
        expect(runPartial).toThrow(CoreError);
        expect(sourceRootCalls).toEqual([]);
        expect(partialCost.totalBudgetWork()).toBeLessThanOrEqual(reserve2 + allowance);
        continue;
      }
      const partialLoop = runPartial();
      const wire = encodeRecallAssembly(partialLoop.index, captureIndexPreviews(partialLoop.index, {}, "ws-safety"),
        captureIndexSourceMetadata(partialLoop.index), 8_192, `del-partial-retain-${allowance}`, undefined,
        partialLoop.surface?.member_index, new SourceSemanticResourceLedger({ work_units: 10_000, memory_bytes: 1_000_000 }));
      expect(sourceRootCalls, String(allowance)).toEqual(["root-bridge-1"]);
      expect(wire.results.flatMap((row) => row.target.kind === "source_evidence" && row.payload_available === true
        ? [row.target.root_id] : [])).toEqual(expectedRoots);
      expect(wire.results.some((row) => row.content_preview.includes(b1Text))).toBe(expectedRoots.length > 1);
      const session = partialLoop.execution_receipt.verified_session;
      expect(session?.settled_action_keys).toEqual([]);
      expect(session?.delivered_action_gains ?? []).toEqual(expectedRoots.length > 1
        ? [expect.objectContaining({ covered_bytes: Buffer.byteLength(b1Text), admitted_observations: 0 })]
        : []);
      expect(partialLoop.execution_receipt.task_delivery_receipt?.execution_stop_reason).toBe("budget_exhausted");
      expect(partialLoop.execution_receipt.task_delivery_receipt?.resource_vector.open_actions_taken).toBe(1);
      expect(partialCost.totalBudgetWork()).toBeLessThanOrEqual(reserve2 + allowance);
    }

    // (e) hydrateCallerPinnedObservations hydrates caller-submitted pinned GroundedObservation roots absent from initialIndex into delivery & receipt
    const pinnedLoop = runTaskEvidenceObservationLoop({
      input: {
        ...makeLoopReq({
          sourceRoot: (req) => {
            const isSeed = req.rootId === "root-seed";
            const txt = isSeed ? seedText : b1Text;
            return {
              row: {
                kind: "source_record", workspace_id: "ws-safety", root_id: req.rootId,
                revision: "v1", digest: isSeed ? DIG_U : DIG_P, evidence_object_id: null, scope_class: "project",
                content: txt, content_start: 0, content_end: Buffer.byteLength(txt, "utf8"),
                content_complete: true, original_complete: true, event_time: "2023-09-15T00:00:00.000Z"
              },
              unavailable: false, rowsRead: 1, bytesRead: Buffer.byteLength(txt, "utf8")
            };
          }
        }),
        task_evidence: { mode: "select", contract, observations: [obsSeed.observation, obsB1.observation], max_observation_steps: 0 }
      } as unknown as ConditionalFieldRecallRequest,
      initialIndex: seedRun.index,
      cost: new RequestCostLedger(),
      executionReceipt: seedRun.execution_receipt,
      deliveryId: "del-pinned-prehydrate",
      requestDigest: "req-pinned-prehydrate"
    });
    expect(pinnedLoop.index.entries.map((e) => e.target.kind === "source_evidence" ? e.target.root_id : "")).toEqual(["root-seed", "root-bridge-1"]);
    expect(pinnedLoop.execution_receipt.task_delivery_receipt?.selected_roots).toEqual(["root-seed", "root-bridge-1"]);
    expect(pinnedLoop.execution_receipt.task_delivery_receipt?.observed_count_bounds).toMatchObject({ min: 1, max: 2 });
  });

  it("prioritizes lexical bridge nominations ahead of interleaved vector-only distractors", () => {
    const makeRow = (id: string, body: string) => ({
      kind: "source_record" as const, workspace_id: "ws-safety", root_id: id,
      revision: "v1", digest: DIG_U, evidence_object_id: null, scope_class: "project",
      content: body, content_start: 0, content_end: body.length, content_complete: true, original_complete: true, event_time: INTERPRETATION_CLOCK
    });
    const seedRow = makeRow("root-seed-lex", "User: Elena sketched pottery at The Art Cube venue.");
    const distractorRow = makeRow("root-vec-distractor", "User: Routine studio note #18: weekday open log.");
    const witnessRow = makeRow("root-lex-witness", "User: The Art Cube pottery facility bulletin: open every Friday.");
    const rowsById = new Map([
      [seedRow.root_id, seedRow],
      [distractorRow.root_id, distractorRow],
      [witnessRow.root_id, witnessRow]
    ]);
    const targetFor = (rootId: string) => {
      const target = sourceRecallTarget({
        workspace_id: "ws-safety", root_kind: "source_record", root_id: rootId,
        source_version: "v1", content_digest: DIG_U, evidence_object_id: null
      });
      return { source_id: rootId, target, root_key: sourceGoldRootIdentity(target),
        body_bytes: Buffer.byteLength(rowsById.get(rootId)!.content) };
    };
    const contract: TaskContract = {
      contract_version: 1, task_revision: "lex-bridge-priority", query_digest: "q-lex",
      query_tokens: ["pottery", "venue"], objective: { kind: "open_qa" },
      subject_requirement: "any", temporal_requirement: { kind: "any" },
      allowed_realization_states: ["realized_current"],
      declared_scope: { domain_id: "general", scope_kind: "open_corpus" },
      premise_goals: [{ goal_id: "place", predicate: "Elena's pottery venue", join_vars: ["venue"], focus_tokens: ["pottery", "venue"] }]
    };
    const baseInput = {
      workspace_id: "ws-safety", query_text: "What weekday is Elena's pottery venue open?",
      snapshot_id: SNAPSHOT_ID, interpretation_clock: INTERPRETATION_CLOCK, as_of: INTERPRETATION_CLOCK, expires_at: FAR_FUTURE_EXPIRY,
      authorized_scopes: ["project"], enumeration_policy: "native_query",
      result_kind_view: "source_only", response_view: "passage",
      budget: { schema_version: CONDITIONAL_FIELD_SCHEMA_VERSION, work_units: 200_000, memory_bytes: 512_000, page_budget: 1, finalization_reserve: 64, min_envelope: 8 },
      delivery_budget: { max_total_tokens: 4_096, max_encoded_bytes: 65_536 },
      readers: {
        sourceRoots: () => ({ rows: [seedRow], nativeVisits: 1, nativeBytes: 64, rowsRead: 1, bytesRead: 64, truncated: false, unavailable: false }),
        sourceRoot: (req: SourceRootRequest) => {
          const found = rowsById.get(req.rootId) ?? null;
          return found
            ? { row: found, unavailable: false, rowsRead: 1, bytesRead: found.content.length }
            : { row: null, unavailable: true, rowsRead: 0, bytesRead: 0 };
        }
      },
      task_evidence: { mode: "select", contract, observations: [], max_observation_steps: 1 }
    } as unknown as ConditionalFieldRecallRequest;
    const seedOnly = runConditionalFieldRecallWithReceipt({ ...baseInput, task_evidence: { ...baseInput.task_evidence!, max_observation_steps: 0 } });
    const hydratedOrder: string[] = [];
    const loopRes = runTaskEvidenceObservationLoop({
      input: {
        ...baseInput,
        snapshot_id: seedOnly.index.snapshot_id,
        readers: {
          ...baseInput.readers,
          sourceRoot: (req: SourceRootRequest) => {
            hydratedOrder.push(req.rootId);
            const found = rowsById.get(req.rootId) ?? null;
            return found
              ? { row: found, unavailable: false, rowsRead: 1, bytesRead: found.content.length }
              : { row: null, unavailable: true, rowsRead: 0, bytesRead: 0 };
          },
          nominateSources: () => ({
            result: {
              policy: "source-index-interleaved-prefix.v1",
              navigation_digest: null,
              completion: "complete",
              nominations: [
                { source: targetFor(seedRow.root_id), lexical: [{ rank: 0, lane: "unicode61", lane_rank: 0, bm25: 1.5 }], vector: null },
                { source: targetFor(distractorRow.root_id), lexical: [], vector: { rank: 0, cosine: 0.99, window: { window_id: "w-1", start_byte: 0, end_byte: 48, content_digest: DIG_U } } },
                { source: targetFor(witnessRow.root_id), lexical: [{ rank: 1, lane: "unicode61", lane_rank: 1, bm25: 1.1 }], vector: null }
              ],
              accounting: { attempted: 3, admitted: 3, duplicate: 0, rejected: 0, scope_denied: 0, native_unknown: 0, resource_refused: 0, stale: 0, nomination_limit: 0 },
              resources: { work: 10, memory_bytes: 2_048, native_bytes: 2_048, sql_internal_work: "unknown" },
              resource_refusals: [],
              lexical: { completion: "complete", index_coverage: "partial", reason: null, limitations: [], tokenization: null },
              vector: { completion: "complete", state: null, reason: null, inspected_windows: 3, invalid_windows: 0, validation: "validated", ranking: "exact_over_inspected_subset", input: { status: "unavailable", reason: "not_requested" } },
              limitations: []
            },
            witness: []
          })
        }
      },
      initialIndex: seedOnly.index,
      cost: new RequestCostLedger(),
      executionReceipt: seedOnly.execution_receipt,
      deliveryId: "del-lex-prio",
      requestDigest: "req-lex-prio"
    });
    expect(hydratedOrder[0]).toBe(witnessRow.root_id);
    expect(loopRes.execution_receipt.task_delivery_receipt?.selected_roots).toEqual([witnessRow.root_id]);
  });
});
