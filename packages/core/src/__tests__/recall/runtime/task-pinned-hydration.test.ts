import { describe, expect, it } from "vitest";
import { CONDITIONAL_FIELD_SCHEMA_VERSION, type TaskContract } from "@do-soul/alaya-protocol";
import { admitGroundedObservation, issueHostSpanCatalog, requireHostSpan } from "../../../index.js";
import { runConditionalFieldRecallWithReceipt } from "../../../recall/runtime/recall-service-runner.js";
import type { ConditionalFieldRecallRequest } from "../../../recall/runtime/recall-service-runner-types.js";
import { RequestCostLedger } from "../../../recall/runtime/request-cost-ledger.js";
import { readSelectionDiagnostics } from "../../../recall/runtime/task-evidence-page-selection.js";
import { runTaskEvidenceObservationLoop } from "../../../recall/runtime/task-evidence-observation-loop.js";
import { FAR_FUTURE_EXPIRY, SNAPSHOT_ID } from "../conditional-field/reference/deployment.fixture.js";

const DIG_U = `sha256:${"a".repeat(64)}`;

const DIG_P = `sha256:${"b".repeat(64)}`;

const DIG_C = `sha256:${"c".repeat(64)}`;

describe("pinned operand hydration", () => {
  it("admits resourceLimited 4KiB prefix containing Pin #1 mention and continues to Pin #2; keeps steps_taken=0 on zero-step refusal (Sol #3)", () => {
    const prefix4k = `pin1 anchor ${"p".repeat(4084)}`;
    const pin2Text = "pin2 full body";
    const seedText = "seed anchor";
    const expSeed = {
      workspace_id: "ws-safety", root_id: "root-seed", source_version: "v1",
      content_digest: DIG_U, start_byte: 0, end_byte: Buffer.byteLength(seedText, "utf8"), text: seedText
    };
    const catSeed = issueHostSpanCatalog(expSeed, { requested_subspans: [{ rel_start: 0, rel_end: Buffer.byteLength(seedText, "utf8") }] });
    const obsSeed = admitGroundedObservation(catSeed, {
      observation_id: "obs-sol3-seed", task_revision: "rev-sol3", root_id: "root-seed",
      source_version: "v1", content_digest: DIG_U, mention_span_id: requireHostSpan(catSeed, seedText).span_id,
      canonical_key: "seed", compatibility_keys: ["anchor"],
      subject_match: "true", category_match: "true", realization_state: "realized_current", temporal_reading: { kind: "undated" }
    });
    const expPin1 = {
      workspace_id: "ws-safety", root_id: "root-pin1", source_version: "v1",
      content_digest: DIG_P, start_byte: 0, end_byte: 4096, text: prefix4k
    };
    const catPin1 = issueHostSpanCatalog(expPin1, { requested_subspans: [{ rel_start: 0, rel_end: 11 }] });
    const obsPin1 = admitGroundedObservation(catPin1, {
      observation_id: "obs-sol3-pin1", task_revision: "rev-sol3", root_id: "root-pin1",
      source_version: "v1", content_digest: DIG_P, mention_span_id: requireHostSpan(catPin1, "pin1 anchor").span_id,
      canonical_key: "pin1", compatibility_keys: ["anchor"],
      subject_match: "true", category_match: "true", realization_state: "realized_current", temporal_reading: { kind: "undated" }
    });
    const expPin2 = {
      workspace_id: "ws-safety", root_id: "root-pin2", source_version: "v1",
      content_digest: DIG_C, start_byte: 0, end_byte: Buffer.byteLength(pin2Text, "utf8"), text: pin2Text
    };
    const catPin2 = issueHostSpanCatalog(expPin2, { requested_subspans: [{ rel_start: 0, rel_end: Buffer.byteLength(pin2Text, "utf8") }] });
    const obsPin2 = admitGroundedObservation(catPin2, {
      observation_id: "obs-sol3-pin2", task_revision: "rev-sol3", root_id: "root-pin2",
      source_version: "v1", content_digest: DIG_C, mention_span_id: requireHostSpan(catPin2, pin2Text).span_id,
      canonical_key: "pin2", compatibility_keys: ["anchor"],
      subject_match: "true", category_match: "true", realization_state: "realized_current", temporal_reading: { kind: "undated" }
    });
    if (obsSeed.status !== "admitted" || obsPin1.status !== "admitted" || obsPin2.status !== "admitted") throw new Error("admit failed");
    const contract: TaskContract = {
      contract_version: 1, task_revision: "rev-sol3", query_digest: "qd-sol3",
      query_tokens: ["anchor"], objective: { kind: "exact_count" },
      subject_requirement: "any", temporal_requirement: { kind: "any" },
      allowed_realization_states: ["realized_current"], declared_scope: { domain_id: "dom-sol3", scope_kind: "open_corpus" }
    };
    const seedRow = {
      kind: "source_record" as const, workspace_id: "ws-safety", root_id: "root-seed",
      revision: "v1", digest: DIG_U, evidence_object_id: null, scope_class: "project",
      content: seedText, content_start: 0, content_end: Buffer.byteLength(seedText, "utf8"),
      content_complete: true, original_complete: true, event_time: "2023-09-01T00:00:00.000Z"
    };
    const seedRun = runConditionalFieldRecallWithReceipt({
      workspace_id: "ws-safety", query_text: "anchor", authorized_scopes: ["project"],
      budget: { schema_version: CONDITIONAL_FIELD_SCHEMA_VERSION, work_units: 64_000, memory_bytes: 256_000, page_budget: 4, finalization_reserve: 50, min_envelope: 5 },
      delivery_budget: { max_total_tokens: 16_384, max_encoded_bytes: 65_536 },
      snapshot_id: SNAPSHOT_ID, interpretation_clock: "2023-10-01T00:00:00.000Z", as_of: "2023-10-01T00:00:00.000Z", expires_at: FAR_FUTURE_EXPIRY,
      enumeration_policy: "native_query", response_view: "full",
      readers: {
        sourceRoots: () => ({ rows: [seedRow], nativeVisits: 1, nativeBytes: 11, rowsRead: 1, bytesRead: 11, truncated: false, unavailable: false }),
        sourceRoot: () => ({ row: seedRow, unavailable: false, rowsRead: 1, bytesRead: 11 })
      },
      task_evidence: { mode: "select", contract, observations: [obsSeed.observation], max_observation_steps: 0 }
    } as unknown as ConditionalFieldRecallRequest);

    const partialLoop = runTaskEvidenceObservationLoop({
      input: {
        workspace_id: "ws-safety", query_text: "anchor", authorized_scopes: ["project"],
        budget: { schema_version: CONDITIONAL_FIELD_SCHEMA_VERSION, work_units: 64_000, memory_bytes: 256_000, page_budget: 4, finalization_reserve: 10, min_envelope: 2 },
        delivery_budget: { max_total_tokens: 16_384, max_encoded_bytes: 65_536 },
        snapshot_id: seedRun.index.snapshot_id, interpretation_clock: "2023-10-01T00:00:00.000Z", as_of: "2023-10-01T00:00:00.000Z", expires_at: FAR_FUTURE_EXPIRY,
        enumeration_policy: "native_query", response_view: "full",
        readers: {
          sourceRoot: (req: { rootId: string }) => {
            if (req.rootId === "root-pin1") {
              return {
                row: {
                  kind: "source_record", workspace_id: "ws-safety", root_id: "root-pin1",
                  revision: "v1", digest: DIG_P, evidence_object_id: null, scope_class: "project",
                  content: prefix4k, content_start: 0, content_end: 4096,
                  content_complete: false, original_complete: true, event_time: "2023-09-10T00:00:00.000Z"
                },
                unavailable: false, resourceLimited: true, rowsRead: 1, bytesRead: 4096
              };
            }
            const txt = req.rootId === "root-seed" ? seedText : pin2Text;
            return {
              row: {
                kind: "source_record", workspace_id: "ws-safety", root_id: req.rootId,
                revision: "v1", digest: req.rootId === "root-seed" ? DIG_U : DIG_C, evidence_object_id: null, scope_class: "project",
                content: txt, content_start: 0, content_end: Buffer.byteLength(txt, "utf8"),
                content_complete: true, original_complete: true, event_time: "2023-09-11T00:00:00.000Z"
              },
              unavailable: false, rowsRead: 1, bytesRead: Buffer.byteLength(txt, "utf8")
            };
          }
        },
        task_evidence: { mode: "select", contract, observations: [obsSeed.observation, obsPin1.observation, obsPin2.observation], max_observation_steps: 0 }
      } as unknown as ConditionalFieldRecallRequest,
      initialIndex: seedRun.index, cost: new RequestCostLedger(), executionReceipt: seedRun.execution_receipt,
      deliveryId: "del-sol3-partial", requestDigest: "req-sol3-partial"
    });
    const pin1Entry = partialLoop.index.entries.find((e) => e.target.kind === "source_evidence" && e.target.root_id === "root-pin1");
    expect(pin1Entry?.target.kind === "source_evidence" ? pin1Entry.target.span?.content_complete : undefined).toBe(false);
    expect(partialLoop.index.entries.map((e) => e.target.kind === "source_evidence" ? e.target.root_id : "")).toEqual(["root-seed", "root-pin1", "root-pin2"]);

    // Zero-step prehydration refusal keeps steps_taken=0 and open_actions_taken=0 while reporting budget_exhausted
    const zeroStepRefusal = runTaskEvidenceObservationLoop({
      input: {
        workspace_id: "ws-safety", query_text: "anchor", authorized_scopes: ["project"],
        budget: { schema_version: CONDITIONAL_FIELD_SCHEMA_VERSION, work_units: 64_000, memory_bytes: 256_000, page_budget: 4, finalization_reserve: 10, min_envelope: 2 },
        delivery_budget: { max_total_tokens: 16_384, max_encoded_bytes: 65_536 },
        snapshot_id: seedRun.index.snapshot_id, interpretation_clock: "2023-10-01T00:00:00.000Z", as_of: "2023-10-01T00:00:00.000Z", expires_at: FAR_FUTURE_EXPIRY,
        enumeration_policy: "native_query", response_view: "full",
        readers: {
          sourceRoot: (req: { rootId: string }) => {
            if (req.rootId === "root-pin1") {
              return { row: null, unavailable: false, resourceLimited: true, rowsRead: 1, bytesRead: 0 };
            }
            return { row: seedRow, unavailable: false, rowsRead: 1, bytesRead: 11 };
          }
        },
        task_evidence: { mode: "select", contract, observations: [obsSeed.observation, obsPin1.observation], max_observation_steps: 0 }
      } as unknown as ConditionalFieldRecallRequest,
      initialIndex: seedRun.index, cost: new RequestCostLedger(), executionReceipt: seedRun.execution_receipt,
      deliveryId: "del-sol3-zero", requestDigest: "req-sol3-zero"
    });
    expect(zeroStepRefusal.execution_receipt.verified_session?.steps_taken).toBe(0);
    expect(zeroStepRefusal.execution_receipt.task_delivery_receipt?.resource_vector.open_actions_taken).toBe(0);
    expect(zeroStepRefusal.execution_receipt.task_delivery_receipt?.execution_status).toBe("budget_exhausted");
    expect(zeroStepRefusal.execution_receipt.task_delivery_receipt?.execution_stop_reason).toBe("budget_exhausted");
  });

  it("omits unavailable or resourceLimited candidate reads from evaluated_pins so funded prehydration retries them (Sol #5)", () => {
    const seedText = "seed anchor";
    const retryText = "retry target body";
    const expSeed = {
      workspace_id: "ws-safety", root_id: "root-seed", source_version: "v1",
      content_digest: DIG_U, start_byte: 0, end_byte: Buffer.byteLength(seedText, "utf8"), text: seedText
    };
    const catSeed = issueHostSpanCatalog(expSeed, { requested_subspans: [{ rel_start: 0, rel_end: Buffer.byteLength(seedText, "utf8") }] });
    const obsSeed = admitGroundedObservation(catSeed, {
      observation_id: "obs-sol5-seed", task_revision: "rev-sol5", root_id: "root-seed",
      source_version: "v1", content_digest: DIG_U, mention_span_id: requireHostSpan(catSeed, seedText).span_id,
      canonical_key: "seed", compatibility_keys: ["anchor"],
      subject_match: "true", category_match: "true", realization_state: "realized_current", temporal_reading: { kind: "undated" }
    });
    const expRetry = {
      workspace_id: "ws-safety", root_id: "root-retry", source_version: "v1",
      content_digest: DIG_P, start_byte: 0, end_byte: Buffer.byteLength(retryText, "utf8"), text: retryText
    };
    const catRetry = issueHostSpanCatalog(expRetry, { requested_subspans: [{ rel_start: 0, rel_end: Buffer.byteLength(retryText, "utf8") }] });
    const obsRetry = admitGroundedObservation(catRetry, {
      observation_id: "obs-sol5-retry", task_revision: "rev-sol5", root_id: "root-retry",
      source_version: "v1", content_digest: DIG_P, mention_span_id: requireHostSpan(catRetry, retryText).span_id,
      canonical_key: "retry", compatibility_keys: ["anchor"],
      subject_match: "true", category_match: "true", realization_state: "realized_current", temporal_reading: { kind: "undated" }
    });
    if (obsSeed.status !== "admitted" || obsRetry.status !== "admitted") throw new Error("admit failed");
    const contract: TaskContract = {
      contract_version: 1, task_revision: "rev-sol5", query_digest: "qd-sol5",
      query_tokens: ["anchor"], objective: { kind: "exact_count" },
      subject_requirement: "any", temporal_requirement: { kind: "any" },
      allowed_realization_states: ["realized_current"], declared_scope: { domain_id: "dom-sol5", scope_kind: "open_corpus" }
    };
    const seedRow = {
      kind: "source_record" as const, workspace_id: "ws-safety", root_id: "root-seed",
      revision: "v1", digest: DIG_U, evidence_object_id: null, scope_class: "project",
      content: seedText, content_start: 0, content_end: Buffer.byteLength(seedText, "utf8"),
      content_complete: true, original_complete: true, event_time: "2023-09-01T00:00:00.000Z"
    };
    const retryRow = {
      kind: "source_record" as const, workspace_id: "ws-safety", root_id: "root-retry",
      revision: "v1", digest: DIG_P, evidence_object_id: null, scope_class: "project",
      content: retryText, content_start: 0, content_end: Buffer.byteLength(retryText, "utf8"),
      content_complete: true, original_complete: true, event_time: "2023-09-02T00:00:00.000Z"
    };
    let retryReadCount = 0;
    let seedReadCount = 0;
    const res = runConditionalFieldRecallWithReceipt({
      workspace_id: "ws-safety", query_text: "anchor", authorized_scopes: ["project"],
      budget: { schema_version: CONDITIONAL_FIELD_SCHEMA_VERSION, work_units: 64_000, memory_bytes: 256_000, page_budget: 2, finalization_reserve: 50, min_envelope: 5 },
      delivery_budget: { max_total_tokens: 8192, max_encoded_bytes: 32_768 },
      snapshot_id: SNAPSHOT_ID, interpretation_clock: "2023-10-01T00:00:00.000Z", as_of: "2023-10-01T00:00:00.000Z", expires_at: FAR_FUTURE_EXPIRY,
      enumeration_policy: "native_query", response_view: "full",
      readers: {
        sourceRoots: () => ({
          rows: [
            seedRow,
            {
              kind: "source_record" as const, workspace_id: "ws-safety", root_id: "root-retry",
              revision: "v1", digest: DIG_P, evidence_object_id: null, scope_class: "project",
              content: undefined, event_time: "2023-09-02T00:00:00.000Z"
            }
          ],
          nativeVisits: 2, nativeBytes: 28, rowsRead: 2, bytesRead: 28, truncated: false, unavailable: false
        }),
        sourceRoot: (req: { rootId: string }) => {
          if (req.rootId === "root-retry") {
            retryReadCount += 1;
            if (retryReadCount === 1) {
              return { row: null, unavailable: false, resourceLimited: true, rowsRead: 1, bytesRead: 0 };
            }
            return { row: retryRow, unavailable: false, rowsRead: 1, bytesRead: Buffer.byteLength(retryText, "utf8") };
          }
          seedReadCount += 1;
          return { row: seedRow, unavailable: false, rowsRead: 1, bytesRead: Buffer.byteLength(seedText, "utf8") };
        }
      },
      task_evidence: { mode: "select", contract, observations: [obsSeed.observation, obsRetry.observation], max_observation_steps: 0 }
    } as unknown as ConditionalFieldRecallRequest);
    const diag = readSelectionDiagnostics(res.index);
    const evaluatedPins = diag?.evaluated_pins?.map((key) => JSON.parse(key) as unknown);
    expect(evaluatedPins).toContainEqual(["ws-safety", "root-seed", "v1", DIG_U]);
    expect(evaluatedPins).not.toContainEqual(["ws-safety", "root-retry", "v1", DIG_P]);
    expect(res.index.entries.map((e) => e.target.kind === "source_evidence" ? e.target.root_id : "")).toEqual(["root-seed", "root-retry"]);
    expect(retryReadCount).toBe(2);
    expect(seedReadCount).toBeLessThanOrEqual(2);
  });

  it("does not add incomplete 0-4096 page to evaluated_pins when observation ends past 4096 and resumes at offset=4096 (Sol P2 #3)", () => {
    const fullText = `${"p".repeat(4200)}late anchor witness${"q".repeat(50)}`;
    const prefix4k = fullText.slice(0, 4096);
    const tailText = fullText.slice(4096);
    const expTail = { workspace_id: "ws-safety", root_id: "root-tail", source_version: "v1", content_digest: DIG_P, start_byte: 0, end_byte: Buffer.byteLength(fullText, "utf8"), text: fullText };
    const catTail = issueHostSpanCatalog(expTail, { requested_subspans: [{ rel_start: 4200, rel_end: 4219 }] });
    const obsTail = admitGroundedObservation(catTail, {
      observation_id: "obs-p2-3-tail", task_revision: "rev-p2-3", root_id: "root-tail",
      source_version: "v1", content_digest: DIG_P, mention_span_id: requireHostSpan(catTail, "late anchor witness").span_id,
      canonical_key: "late-wit", compatibility_keys: ["anchor"],
      subject_match: "true", category_match: "true", realization_state: "realized_current", temporal_reading: { kind: "undated" }
    });
    if (obsTail.status !== "admitted") throw new Error("admit failed");
    const contract: TaskContract = {
      contract_version: 1, task_revision: "rev-p2-3", query_digest: "qd-p2-3",
      query_tokens: ["anchor"], objective: { kind: "exact_count" },
      subject_requirement: "any", temporal_requirement: { kind: "any" },
      allowed_realization_states: ["realized_current"], declared_scope: { domain_id: "dom-p2-3", scope_kind: "open_corpus" }
    };
    const offsetsSeen: number[] = [];
    let allowTail = false;
    const readers = {
      sourceRoots: () => ({
        rows: [{
          kind: "source_record" as const, workspace_id: "ws-safety", root_id: "root-tail",
          revision: "v1", digest: DIG_P, evidence_object_id: null, scope_class: "project",
          content: undefined, event_time: "2023-09-01T00:00:00.000Z"
        }],
        nativeVisits: 1, nativeBytes: 10, rowsRead: 1, bytesRead: 10, truncated: false, unavailable: false
      }),
      sourceRoot: (req: { offset?: number }) => {
        const off = req.offset ?? 0;
        offsetsSeen.push(off);
        if (off === 0) {
          return {
            row: {
              kind: "source_record" as const, workspace_id: "ws-safety", root_id: "root-tail",
              revision: "v1", digest: DIG_P, evidence_object_id: null, scope_class: "project",
              content: prefix4k, content_start: 0, content_end: 4096,
              content_complete: false, original_complete: true, event_time: "2023-09-01T00:00:00.000Z"
            },
            unavailable: false, rowsRead: 1, bytesRead: 4096
          };
        }
        if (!allowTail) {
          return { row: null, unavailable: false, resourceLimited: true, rowsRead: 1, bytesRead: 0 };
        }
        return {
          row: {
            kind: "source_record" as const, workspace_id: "ws-safety", root_id: "root-tail",
            revision: "v1", digest: DIG_P, evidence_object_id: null, scope_class: "project",
            content: tailText, content_start: 4096, content_end: Buffer.byteLength(fullText, "utf8"),
            content_complete: true, original_complete: true, event_time: "2023-09-01T00:00:00.000Z"
          },
          unavailable: false, rowsRead: 1, bytesRead: Buffer.byteLength(tailText, "utf8")
        };
      }
    };
    const initialRun = runConditionalFieldRecallWithReceipt({
      workspace_id: "ws-safety", query_text: "anchor", authorized_scopes: ["project"],
      budget: { schema_version: CONDITIONAL_FIELD_SCHEMA_VERSION, work_units: 64_000, memory_bytes: 256_000, page_budget: 2, finalization_reserve: 50, min_envelope: 5 },
      delivery_budget: { max_total_tokens: 16_384, max_encoded_bytes: 65_536 },
      snapshot_id: SNAPSHOT_ID, interpretation_clock: "2023-10-01T00:00:00.000Z", as_of: "2023-10-01T00:00:00.000Z", expires_at: FAR_FUTURE_EXPIRY,
      enumeration_policy: "native_query", response_view: "full",
      readers,
      task_evidence: { mode: "select", contract, observations: [obsTail.observation], max_observation_steps: 0 }
    } as unknown as ConditionalFieldRecallRequest);

    expect(readSelectionDiagnostics(initialRun.index)?.evaluated_pins).toEqual([]);
    allowTail = true;
    const loopRes = runTaskEvidenceObservationLoop({
      input: {
        workspace_id: "ws-safety", query_text: "anchor", authorized_scopes: ["project"],
        budget: { schema_version: CONDITIONAL_FIELD_SCHEMA_VERSION, work_units: 64_000, memory_bytes: 256_000, page_budget: 2, finalization_reserve: 10, min_envelope: 2 },
        delivery_budget: { max_total_tokens: 16_384, max_encoded_bytes: 65_536 },
        snapshot_id: initialRun.index.snapshot_id, interpretation_clock: "2023-10-01T00:00:00.000Z", as_of: "2023-10-01T00:00:00.000Z", expires_at: FAR_FUTURE_EXPIRY,
        enumeration_policy: "native_query", response_view: "full",
        readers,
        task_evidence: { mode: "select", contract, observations: [obsTail.observation], max_observation_steps: 0 }
      } as unknown as ConditionalFieldRecallRequest,
      initialIndex: initialRun.index, cost: new RequestCostLedger(), executionReceipt: initialRun.execution_receipt,
      deliveryId: "del-p2-3", requestDigest: "req-p2-3"
    });
    expect(offsetsSeen).toContain(4096);
    expect(loopRes.execution_receipt.task_delivery_receipt?.observed_count_bounds).toMatchObject({ min: 1, max: 1 });
  });

  it("falls back to evidence_capsule when source_record returns unavailable: true during prehydration (Sol P2 #4)", () => {
    const seedText = "seed anchor";
    const capText = "capsule witness body";
    const expSeed = { workspace_id: "ws-safety", root_id: "root-seed", source_version: "v1", content_digest: DIG_U, start_byte: 0, end_byte: 11, text: seedText };
    const catSeed = issueHostSpanCatalog(expSeed, { requested_subspans: [{ rel_start: 0, rel_end: 11 }] });
    const obsSeed = admitGroundedObservation(catSeed, {
      observation_id: "obs-p2-4-seed", task_revision: "rev-p2-4", root_id: "root-seed",
      source_version: "v1", content_digest: DIG_U, mention_span_id: requireHostSpan(catSeed, seedText).span_id,
      canonical_key: "seed", compatibility_keys: ["anchor"],
      subject_match: "true", category_match: "true", realization_state: "realized_current", temporal_reading: { kind: "undated" }
    });
    const expCap = { workspace_id: "ws-safety", root_id: "root-cap-only", source_version: "v1", content_digest: DIG_C, start_byte: 0, end_byte: Buffer.byteLength(capText, "utf8"), text: capText };
    const catCap = issueHostSpanCatalog(expCap, { requested_subspans: [{ rel_start: 0, rel_end: Buffer.byteLength(capText, "utf8") }] });
    const obsCap = admitGroundedObservation(catCap, {
      observation_id: "obs-p2-4-cap", task_revision: "rev-p2-4", root_id: "root-cap-only",
      source_version: "v1", content_digest: DIG_C, mention_span_id: requireHostSpan(catCap, capText).span_id,
      canonical_key: "cap-wit", compatibility_keys: ["anchor"],
      subject_match: "true", category_match: "true", realization_state: "realized_current", temporal_reading: { kind: "undated" }
    });
    if (obsSeed.status !== "admitted" || obsCap.status !== "admitted") throw new Error("admit failed");
    const contract: TaskContract = {
      contract_version: 1, task_revision: "rev-p2-4", query_digest: "qd-p2-4",
      query_tokens: ["anchor"], objective: { kind: "exact_count" },
      subject_requirement: "any", temporal_requirement: { kind: "any" },
      allowed_realization_states: ["realized_current"], declared_scope: { domain_id: "dom-p2-4", scope_kind: "open_corpus" }
    };
    const seedRow = {
      kind: "source_record" as const, workspace_id: "ws-safety", root_id: "root-seed",
      revision: "v1", digest: DIG_U, evidence_object_id: null, scope_class: "project",
      content: seedText, content_start: 0, content_end: 11, content_complete: true, original_complete: true, event_time: "2023-09-01T00:00:00.000Z"
    };
    const seedRun = runConditionalFieldRecallWithReceipt({
      workspace_id: "ws-safety", query_text: "anchor", authorized_scopes: ["project"],
      budget: { schema_version: CONDITIONAL_FIELD_SCHEMA_VERSION, work_units: 64_000, memory_bytes: 256_000, page_budget: 2, finalization_reserve: 50, min_envelope: 5 },
      delivery_budget: { max_total_tokens: 8192, max_encoded_bytes: 32_768 },
      snapshot_id: SNAPSHOT_ID, interpretation_clock: "2023-10-01T00:00:00.000Z", as_of: "2023-10-01T00:00:00.000Z", expires_at: FAR_FUTURE_EXPIRY,
      enumeration_policy: "native_query", response_view: "full",
      readers: {
        sourceRoots: () => ({ rows: [seedRow], nativeVisits: 1, nativeBytes: 11, rowsRead: 1, bytesRead: 11, truncated: false, unavailable: false }),
        sourceRoot: () => ({ row: seedRow, unavailable: false, rowsRead: 1, bytesRead: 11 })
      },
      task_evidence: { mode: "select", contract, observations: [obsSeed.observation], max_observation_steps: 0 }
    } as unknown as ConditionalFieldRecallRequest);

    const loopRes = runTaskEvidenceObservationLoop({
      input: {
        workspace_id: "ws-safety", query_text: "anchor", authorized_scopes: ["project"],
        budget: { schema_version: CONDITIONAL_FIELD_SCHEMA_VERSION, work_units: 64_000, memory_bytes: 256_000, page_budget: 2, finalization_reserve: 10, min_envelope: 2 },
        delivery_budget: { max_total_tokens: 8192, max_encoded_bytes: 32_768 },
        snapshot_id: seedRun.index.snapshot_id, interpretation_clock: "2023-10-01T00:00:00.000Z", as_of: "2023-10-01T00:00:00.000Z", expires_at: FAR_FUTURE_EXPIRY,
        enumeration_policy: "native_query", response_view: "full",
        readers: {
          sourceRoot: (req: { rootId: string; rootKind: string }) => {
            if (req.rootId === "root-cap-only" && req.rootKind === "source_record") {
              return { row: null, unavailable: true, rowsRead: 1, bytesRead: 0 };
            }
            if (req.rootId === "root-cap-only" && req.rootKind === "evidence_capsule") {
              return {
                row: {
                  kind: "evidence_capsule" as const, workspace_id: "ws-safety", root_id: "root-cap-only",
                  revision: "v1", digest: DIG_C, evidence_object_id: null, scope_class: "project",
                  retained_extent: "excerpt" as const, content: capText, content_start: 0, content_end: Buffer.byteLength(capText, "utf8"),
                  content_complete: true, original_complete: false, event_time: "2023-09-02T00:00:00.000Z"
                },
                unavailable: false, rowsRead: 1, bytesRead: Buffer.byteLength(capText, "utf8")
              };
            }
            return { row: seedRow, unavailable: false, rowsRead: 1, bytesRead: 11 };
          }
        },
        task_evidence: { mode: "select", contract, observations: [obsSeed.observation, obsCap.observation], max_observation_steps: 0 }
      } as unknown as ConditionalFieldRecallRequest,
      initialIndex: seedRun.index, cost: new RequestCostLedger(), executionReceipt: seedRun.execution_receipt,
      deliveryId: "del-p2-4", requestDigest: "req-p2-4"
    });
    const capEntry = loopRes.index.entries.find((e) => e.target.kind === "source_evidence" && e.target.root_id === "root-cap-only");
    expect(capEntry?.target.kind === "source_evidence" ? capEntry.target.root_kind : undefined).toBe("evidence_capsule");
    expect(loopRes.execution_receipt.task_delivery_receipt?.selected_roots).toEqual(["root-seed", "root-cap-only"]);
    expect(loopRes.execution_receipt.task_delivery_receipt?.observed_count_bounds).toMatchObject({ min: 1, max: 2 });
  });
});
