import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { openCompletionCache } from "../../../cli/manifest-qa/cache.js";
import { QaHostTaskState } from "../../../runs/qa/qa-host-task-state.js";

it("aggregates supplied and measured call resources and keeps cumulative bytes separate from peak memory", async () => {
  const host = new QaHostTaskState();
  await host.call("primary_recall", async () => ({
    resource_vector: { work_units_spent: 5, wire_bytes: 23, native_bytes_read: 101, memory_bytes_peak: 93 }
  }))({});
  await host.call("open_directory", async () => ({
    resource_vector: { work_units_spent: 7, wire_bytes: 29, native_bytes_read: 101, memory_bytes_peak: 124 }
  }))({});
  await host.call("task_evidence", async () => ({
    task_delivery_receipt: { resource_vector: { work_units_spent: 11, wire_bytes: 37, memory_bytes_peak: 100 } }
  }))({});
  await expect(host.call("authorized_source_replay", async (_args, observe) => {
    observe?.({ work_units_spent: 13, wire_bytes: 43, native_bytes_read: 53 });
    throw new Error("source unreadable");
  })({})).rejects.toThrow("source unreadable");
  expect(host.mcp).toMatchObject({
    calls: 4, failures: 1, callsWithResourceVector: 4,
    resourceVector: { work_units_spent: 36, wire_bytes: 132, native_bytes_read: 255, memory_bytes_peak: 124 },
    phases: {
      primary_recall: { calls: 1, failures: 0 },
      open_directory: { calls: 1, failures: 0 },
      task_evidence: { calls: 1, failures: 0 },
      authorized_source_replay: { calls: 1, failures: 1 }
    }
  });
});

it("holds exit budget in the shared SQLite bank and spends held credit without double debiting", () => {
  const root = mkdtempSync(join(tmpdir(), "qa-exit-reservation-"));
  const shared = { path: join(root, "budget.sqlite"), usdCap: 1 };
  const left = openCompletionCache(undefined, shared);
  const right = openCompletionCache(undefined, shared);
  const host = new QaHostTaskState({
    remainingRunUsdCap: () => shared.usdCap - left.stats.estimated_usd,
    estimateReaderExitReserveUsd: () => 0.5,
    tryHoldExit: (hold, headroom) => left.tryHoldExitUsd!(hold, headroom),
    releaseExit: (hold) => left.releaseExitUsd!(hold)
  });
  try {
    expect(host.canAffordOptionalStep(0.625)).toEqual({ allowed: false, reason: "exit_reserve_protected" });
    expect(() => right.reserveAttemptUsd(0.625)).toThrow(/usd cap/u);
    expect(host.canAffordOptionalStep(0.125)).toEqual({ allowed: true });
    right.reserveAttemptUsd(0.375);
    expect(host.canAffordOptionalStep(0.2)).toEqual({ allowed: false, reason: "exit_reserve_protected" });
    expect(() => right.reserveAttemptUsd(0.25)).toThrow(/usd cap/u);
    const credit = host.exitCredit(0.375);
    expect(credit).toBe(0.375);
    left.reserveAttemptUsd(0.375, credit);
    host.consumeExitCredit(credit);
    left.settleReservedAttempt(0.375, { prompt_tokens: 1, completion_tokens: 1 }, 0.25);
    host.releaseExit();
    expect(() => right.reserveAttemptUsd(0.375)).not.toThrow();
  } finally {
    host.releaseExit();
    left.close();
    right.close();
    rmSync(root, { recursive: true, force: true });
  }
});
