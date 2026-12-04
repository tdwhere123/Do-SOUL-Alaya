import { asPublicRecord } from "./qa-public-recall.js";

export type QaMcpPhase = "primary_recall" | "open_directory" | "complete_primary" | "followup_recall" |
  "expand_adjacent" | "bridge_query" | "memory_nav_probe" | "task_evidence" | "authorized_source_replay";
export type QaChatPhase = "selector" | "curator" | "final_curator" | "task_contract" | "task_proposal" | "reader" | "judge";

type McpCall = (
  args: Record<string, unknown>, observeResources?: (vector: Record<string, unknown>) => void
) => Promise<unknown>;

const cumulativeDimensions = [
  "work_units_spent", "wire_bytes", "native_bytes_read", "memory_bytes_spent", "delivered_slot_count",
  "interval_union_bytes", "provider_calls", "garden_enqueue", "open_actions_taken"
] as const;
const peakDimensions = ["memory_bytes_peak", "worker_rss_peak_bytes", "max_encoded_bytes", "max_total_tokens", "page_budget"] as const;

type ResourceTotals = Partial<Record<(typeof cumulativeDimensions | typeof peakDimensions)[number], number>> & {
  max_total_tokens_unit?: "utf8_bytes";
};

function emptyMcpLedger() {
  return { calls: 0, failures: 0, callsWithResourceVector: 0, resourceVector: {} as ResourceTotals };
}

export function addQaMcpResources(totals: ResourceTotals, vector: Record<string, unknown>): void {
  for (const field of cumulativeDimensions) {
    const value = vector[field];
    if (typeof value === "number" && Number.isFinite(value) && value >= 0) totals[field] = (totals[field] ?? 0) + value;
  }
  for (const field of peakDimensions) {
    const value = vector[field];
    if (typeof value === "number" && Number.isFinite(value) && value >= 0) totals[field] = Math.max(totals[field] ?? 0, value);
  }
  if (vector.max_total_tokens_unit === "utf8_bytes") totals.max_total_tokens_unit = "utf8_bytes";
}

export function emptyQaProviderLedger() {
  return {
    coldApiCalls: 0, cacheHits: 0, unmeteredCalls: 0, failedAttempts: 0,
    reservedUsd: 0, settledUsd: 0, promptTokens: 0, completionTokens: 0
  };
}
type ProviderLedger = ReturnType<typeof emptyQaProviderLedger>;

export function addQaProviderResources(totals: ProviderLedger, delta: Partial<ProviderLedger>): void {
  for (const field of Object.keys(totals) as (keyof ProviderLedger)[]) totals[field] += delta[field] ?? 0;
}

type BudgetDecision = { allowed: true } | { allowed: false; reason: "exit_reserve_protected" };
export type QaExitHold = "unavailable" | "exit_held" | "exit_and_action_available";

export class QaExitReserveProtected extends Error {
  constructor() { super("exit_reserve_protected"); }
}

export async function optionalQaStep<T>(run: () => Promise<T>): Promise<T | "budget_exhausted"> {
  try { return await run(); }
  catch (error) {
    if (error instanceof QaExitReserveProtected) return "budget_exhausted";
    throw error;
  }
}

export class QaHostTaskState {
  readonly mcp = {
    ...emptyMcpLedger(),
    phases: {} as Partial<Record<QaMcpPhase, ReturnType<typeof emptyMcpLedger>>>
  };
  readonly provider = {
    totals: emptyQaProviderLedger(),
    phases: {} as Partial<Record<QaChatPhase, ProviderLedger>>
  };
  primaryResourceVector?: Record<string, unknown>;
  taskEvidenceWork?: unknown;

  constructor(private readonly budget?: {
    remainingRunUsdCap: () => number;
    estimateReaderExitReserveUsd: () => number;
    tryHoldExit: (holdUsd: number, headroomUsd: number) => QaExitHold;
    releaseExit: (holdUsd: number) => void;
  }) {}

  private exitHeldUsd = 0;

  readonly call = (phase: QaMcpPhase, run: McpCall): McpCall => async (args) => {
    const row = this.mcp.phases[phase] ??= emptyMcpLedger();
    this.mcp.calls += 1;
    row.calls += 1;
    let diagnostic: Record<string, unknown> | undefined;
    let vector: Record<string, unknown> | undefined;
    try {
      const result = await run(args, (data) => { diagnostic = data; });
      const output = asPublicRecord(result);
      vector = asPublicRecord(output?.resource_vector) ??
        asPublicRecord(asPublicRecord(output?.task_delivery_receipt)?.resource_vector) ??
        (output === undefined ? undefined : { wire_bytes: Buffer.byteLength(JSON.stringify(output), "utf8") });
      return result;
    } catch (error) {
      this.mcp.failures += 1;
      row.failures += 1;
      throw error;
    } finally {
      if (diagnostic !== undefined || vector !== undefined) {
        const resources = { ...diagnostic, ...vector };
        if (phase === "primary_recall") this.primaryResourceVector = resources;
        if (phase === "task_evidence") this.taskEvidenceWork = diagnostic?.task_evidence_work;
        addQaMcpResources(this.mcp.resourceVector, resources);
        addQaMcpResources(row.resourceVector, resources);
        this.mcp.callsWithResourceVector += 1;
        row.callsWithResourceVector += 1;
      }
    }
  };

  recordProvider(phase: QaChatPhase, delta: Partial<ProviderLedger>): void {
    addQaProviderResources(this.provider.phases[phase] ??= emptyQaProviderLedger(), delta);
    addQaProviderResources(this.provider.totals, delta);
  }

  canAffordOptionalStep(estimateActionUpperUsd: number): BudgetDecision {
    if (this.budget === undefined) return { allowed: true };
    const hold = this.exitHeldUsd === 0 ? this.budget.estimateReaderExitReserveUsd() : 0;
    const remaining = this.budget.remainingRunUsdCap();
    if (this.exitHeldUsd + hold <= remaining) {
      const result = this.budget.tryHoldExit(hold, estimateActionUpperUsd);
      if (result !== "unavailable") this.exitHeldUsd += hold;
      if (result === "exit_and_action_available" && this.exitHeldUsd + estimateActionUpperUsd <= remaining) {
        return { allowed: true };
      }
    }
    return { allowed: false, reason: "exit_reserve_protected" };
  }

  exitCredit(attemptUsd: number): number {
    return Math.min(this.exitHeldUsd, attemptUsd);
  }

  consumeExitCredit(credit: number): void {
    this.exitHeldUsd -= credit;
  }

  releaseExit(): void {
    if (this.exitHeldUsd > 0) this.budget?.releaseExit(this.exitHeldUsd);
    this.exitHeldUsd = 0;
  }
}
