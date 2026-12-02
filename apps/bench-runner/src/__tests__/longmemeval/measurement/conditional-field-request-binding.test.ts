import { describe, expect, it } from "vitest";
import { compileConditionalFieldQuery, interpretationIdentity, spentRecallRequestWork } from "@do-soul/alaya-core";
import {
  ConditionalFieldExecutionReceiptSchema, executionBindingMismatch
} from "../../../runs/measurement/conditional-field-request-binding.js";
import {
  BENCH_RSS_SAMPLING_METHOD,
  sampleBenchHandleRss,
  validateBenchRecallIndex
} from "../../../harness/daemon/handle/bench-recall-response.js";
import { InformationIndexSchema } from "@do-soul/alaya-protocol";
import { HARD_IDENTITY_CAP_CONTRACT } from "../../../../../../packages/core/src/recall/conditional-field/cap-contract.js";

const NOW = "2026-09-06T00:00:00.000Z";
const SNAPSHOT = `sha256:${"a".repeat(64)}`;
const BUDGET = {
  schema_version: 1 as const, work_units: 10_000, memory_bytes: 1_000_000,
  page_budget: 2, finalization_reserve: 100, min_envelope: 10
};

function compileIdentityReceipt() {
  const compile_input = {
    source: "ordinary" as const, text: "needle", snapshot_id: SNAPSHOT, budget: BUDGET,
    interpretation_clock: NOW
  };
  return {
    schema_version: 1 as const,
    workspace_id: "workspace",
    requested_budget: BUDGET,
    compile_input,
    query_id: compileConditionalFieldQuery(compile_input).query_id,
    interpretation_id: interpretationIdentity({ interpretation_clock: NOW }),
    snapshot_id: SNAPSHOT,
    interpretation_clock: NOW
  };
}

describe("conditional field execution receipt actual-cost encoding", () => {
  it("binds explicit cap contracts and rejects a valid receipt from a different cap request", () => {
    const base = compileIdentityReceipt();
    const cap_contracts = [HARD_IDENTITY_CAP_CONTRACT];
    const view = { ...compileConditionalFieldQuery(base.compile_input).view,
      enumeration_policy: "associative" as const, cap_contracts };
    const compile_input = { ...base.compile_input, view };
    const receipt = ConditionalFieldExecutionReceiptSchema.parse({ ...base, compile_input,
      query_id: compileConditionalFieldQuery(compile_input).query_id });
    const expected = { queryText: "needle", workspaceId: "workspace", referenceTime: NOW, requestBudget: BUDGET,
      requestFilters: { enumeration_policy: "associative" as const, cap_contracts } };
    expect(executionBindingMismatch(receipt, expected)).toBeNull();
    for (const cap_contracts of [undefined, [], [{ ...HARD_IDENTITY_CAP_CONTRACT, transfer_version: "foreign" }]]) {
      expect(executionBindingMismatch(receipt, { ...expected,
        requestFilters: { enumeration_policy: "associative", cap_contracts } })).toBe("request_identity_mismatch");
    }
    expect(() => ConditionalFieldExecutionReceiptSchema.parse({ ...receipt,
      compile_input: { ...compile_input, view: { ...view, cap_contracts: [] } } })).toThrow();
  });

  it("keeps compile-identity receipts valid when actual-cost fields are absent", () => {
    const receipt = ConditionalFieldExecutionReceiptSchema.parse(compileIdentityReceipt());
    expect(receipt.native_visits).toBeUndefined();
    expect(receipt.worker).toBeUndefined();
    expect(receipt.actual).toBeUndefined();
  });

  it("accepts optional measured visits, bytes, elapsed time and live RSS", () => {
    const receipt = ConditionalFieldExecutionReceiptSchema.parse({
      ...compileIdentityReceipt(),
      native_visits: 7,
      bytes_read: 128,
      row_visits: 7,
      elapsed_ms: 1.5,
      rss_bytes: sampleBenchHandleRss().rss_bytes,
      rss_sampling_method: BENCH_RSS_SAMPLING_METHOD
    });
    expect(receipt.native_visits).toBe(7);
    expect(receipt.bytes_read).toBe(128);
    expect(receipt.row_visits).toBe(7);
    expect(receipt.elapsed_ms).toBe(1.5);
    expect(receipt.rss_bytes).toBeGreaterThan(0);
    expect(receipt.rss_sampling_method).toBe("process.memoryUsage().rss");
  });

  it("still rejects a compile-identity mismatch when actual-cost fields are present", () => {
    expect(() => ConditionalFieldExecutionReceiptSchema.parse({
      ...compileIdentityReceipt(),
      query_id: "foreign",
      native_visits: 3,
      rss_sampling_method: BENCH_RSS_SAMPLING_METHOD
    })).toThrow(/canonical request compiler/);
  });

  it("accepts nested actual only when it matches the core ledger snapshot", () => {
    const phase = {
      exclusive_ms: 0, inclusive_ms: 0, native_visits: 0, native_rows: 0, native_bytes: 0,
      charged_retained_bytes: 0, joins: 0, relaxations: 0, state_creates: 0, pending_work: 0,
      cache_hits: 0, cache_misses: 0
    };
    const receipt = ConditionalFieldExecutionReceiptSchema.parse({
      ...compileIdentityReceipt(),
      native_visits: 4,
      actual: {
        native_visits: 4, native_rows: 4, native_bytes: 128, charged_retained_bytes: 64,
        retained_states_current: 2, retained_bytes_current: 64,
        phases: {
          compile: phase, observe: { ...phase, exclusive_ms: 1, inclusive_ms: 2, budget_work: 4, native_visits: 4 },
          seed: phase, adjacency: phase, measurement: phase, solve: phase, index: phase, payload: phase
        },
        rss: {
          method: "process.memoryUsage().rss", start_bytes: 1_000, after_projection_bytes: 1_100,
          peak_bytes: 1_100
        }
      }
    });
    expect(receipt.actual?.native_visits).toBe(4);
    expect(receipt.actual?.rss.method).toBe("process.memoryUsage().rss");
    expect(receipt.native_visits).toBe(4);
    expect(spentRecallRequestWork(receipt.actual)).toBe(4);

    const actual = receipt.actual!;
    const split = ConditionalFieldExecutionReceiptSchema.parse({ ...receipt, actual: {
      ...actual, request_work_units_spent: 5,
      phases: { ...actual.phases, acquire: { ...phase, budget_work: 90 } }
    } });
    expect(split.actual?.phases.acquire?.budget_work).toBe(90);
    expect(spentRecallRequestWork(split.actual)).toBe(5);
    expect(spentRecallRequestWork(split.actual, 7)).toBe(7);
    expect(ConditionalFieldExecutionReceiptSchema.safeParse({ ...receipt,
      actual: { ...actual, request_work_units_spent: -1 } }).success).toBe(false);
  });

  it("accepts nested worker pages without aliasing actual.native_visits", () => {
    const phase = {
      exclusive_ms: 0, inclusive_ms: 0, native_visits: 0, native_rows: 0, native_bytes: 0,
      charged_retained_bytes: 0, joins: 0, relaxations: 0, state_creates: 0, pending_work: 0,
      cache_hits: 0, cache_misses: 0
    };
    const receipt = ConditionalFieldExecutionReceiptSchema.parse({
      ...compileIdentityReceipt(),
      worker: {
        native_visits: 1,
        bytes_read: 0,
        row_visits: 0,
        elapsed_ms: 0.5,
        rss_bytes: sampleBenchHandleRss().rss_bytes,
        rss_sampling_method: BENCH_RSS_SAMPLING_METHOD
      },
      actual: {
        native_visits: 4, native_rows: 4, native_bytes: 128, charged_retained_bytes: 64,
        retained_states_current: 2, retained_bytes_current: 64,
        phases: {
          compile: phase, observe: { ...phase, exclusive_ms: 1, inclusive_ms: 2, native_visits: 4 },
          seed: phase, adjacency: phase, measurement: phase, solve: phase, index: phase, payload: phase
        },
        rss: {
          method: "process.memoryUsage().rss", start_bytes: 1_000, after_projection_bytes: 1_100,
          peak_bytes: 1_100
        }
      }
    });
    expect(receipt.worker?.native_visits).toBe(1);
    expect(receipt.actual?.native_visits).toBe(4);
    expect(receipt.worker?.native_visits).not.toBe(receipt.actual?.native_visits);
    expect(receipt.native_visits).toBeUndefined();
  });

  it("rejects a nested actual object that is missing required ledger fields", () => {
    expect(() => ConditionalFieldExecutionReceiptSchema.parse({
      ...compileIdentityReceipt(),
      actual: {
        native_visits: 4, native_rows: 4, native_bytes: 128, charged_retained_bytes: 64,
        phases: { observe: { exclusive_ms: 1, inclusive_ms: 2, native_visits: 4 } },
        rss: {
          method: "process.memoryUsage().rss", start_bytes: 1_000, after_projection_bytes: 1_100
        }
      }
    })).toThrow();
  });

  it("rejects guessed RSS methods and unknown receipt keys", () => {
    expect(() => ConditionalFieldExecutionReceiptSchema.parse({
      ...compileIdentityReceipt(),
      rss_sampling_method: "guessed-constant"
    })).toThrow();
    expect(() => ConditionalFieldExecutionReceiptSchema.parse({
      ...compileIdentityReceipt(),
      work_units: BUDGET.work_units
    })).toThrow();
  });

  it("fills missing handle RSS from process.memoryUsage().rss without inventing visits", () => {
    const receipt = compileIdentityReceipt();
    const index = InformationIndexSchema.parse({
      schema_version: 1, query_id: receipt.query_id, snapshot_id: receipt.snapshot_id,
      result_version: "v1", interpretation_id: receipt.interpretation_id, as_of: NOW,
      entries: [],
      completeness: {
        schema_version: 1, logical_index: "open", observed_coverage: "open",
        interpretation_coverage: "open", transport: "complete", payload: "complete",
        representation: "complete"
      },
      continuation: null,
      representation: {
        schema_version: 1, policy: "construct_index_then_page_then_payload",
        page_budget: 2, identity_tie_break: "serialization"
      }
    });
    expect(() => validateBenchRecallIndex({
      execution_receipt: receipt,
      index,
      candidates: [],
      active_constraints: [],
      active_constraints_count: null,
      active_constraints_completeness: "incomplete",
      total_scanned: 0,
      coarse_filter_count: 0,
      fine_assessment_count: 0,
      degradation_reason: null,
      synthesis: { status: "absent" },
      provider_calls: 0,
      garden_enqueue: 0,
      working_projection: null
    })).not.toThrow();
    expect(receipt).not.toHaveProperty("native_visits");
  });
});
