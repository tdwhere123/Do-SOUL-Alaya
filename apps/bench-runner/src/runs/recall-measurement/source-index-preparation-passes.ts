import { join } from "node:path";
import { AlayaError, captureSourceIndexLexicalPreparationAllocation, type SourceIndexLexicalPreparationAllocation } from "@do-soul/alaya-protocol";
import { fieldContractSha256 } from "@do-soul/alaya-core";
import { SqliteSourceIndexRepository, openReadOnlyDatabase } from "@do-soul/alaya-storage";
import type { BenchDaemonHandle } from "../../harness/daemon.js";
import { currentBenchScope, refuseBenchWorkAfterCancel } from "../../harness/daemon-task.js";
import type { SourceIndexProducerLimitsOverride, SourceIndexProducerPassReceipt, SourceIndexProducerPassRemaining } from
  "../../../../core-daemon/src/runtime/source-index/source-index-producer.js";
import { writeChainArtifact } from "./contract.js";
import { captureSourceIndexProgress, compareSourceIndexProgress, sourceIndexProgressBindingMatches,
  type SourceIndexProgressSnapshot, type SourceIndexProgressComparison } from "./source-index-progress.js";

const SETUP_METER_KEYS = ["work", "nativeBytes", "modelInputs", "inputBytes",
  "maxCapturePages", "maxRootsPerPass"] as const;
const PRODUCER_PASS_LIMIT_KEYS: Readonly<Record<keyof SourceIndexProducerLimitsOverride, true>> = {
  capturePage: true, maxCapturePages: true, maxRootsPerPass: true, work: true, nativeBytes: true, modelInputs: true, inputBytes: true
};
/** `producerPassLimits` sizes each pass of the setup daemon's producer; meters only restrict the whole setup. */
export type SemanticChainSourceSetupAllowance = Readonly<{ maxPasses: number; softElapsedMs?: number;
  completeStatementRelationOverlay?: true;
  lexicalPreparation?: SourceIndexLexicalPreparationAllocation; producerPassLimits?: SourceIndexProducerLimitsOverride }
  & SourceIndexProducerPassRemaining>;
export type CapturedAllowance = { maxPasses: number; softElapsedMs?: number; leftover?: SourceIndexProducerPassRemaining;
  completeStatementRelationOverlay?: true;
  lexicalPreparation?: SourceIndexLexicalPreparationAllocation; producerPassLimits?: SourceIndexProducerLimitsOverride };
type SourceIndexPassRemainingBuilder = { [K in typeof SETUP_METER_KEYS[number]]?: number };

export type SourceIndexSetupReceipt = SourceIndexProducerPassReceipt | Readonly<{
  status: "not_run"; reason: "setup_pass_exhausted" | "setup_allowance_exhausted" | "setup_soft_deadline" |
    "memory_provider_not_ready" | "memory_artifact_mismatch" | "memory_profile_unavailable";
  binding: { status: "not_run" }; resources: { work: 0; native_bytes: 0; model_inputs: 0; input_bytes: 0 };
  accounting: "lower_bound"; model_execution_work: "unknown"; warmup: "not_separately_measured"; elapsed_ms: 0;
}>;
export const SETUP_RESOURCE_ZERO = { work: 0, native_bytes: 0, model_inputs: 0, input_bytes: 0 } as const;
export const SETUP_DIAGNOSTIC_ZERO = { snapshots: 0, metadata_transactions: 0, target_rows: 0, pending_reads: 0,
  work: 0, native_bytes: 0, sql_internal_work: "unknown" as const };
type SourceIndexSetupPass = {
  pass: number; receipt: SourceIndexProducerPassReceipt;
  remaining_before: SourceIndexProducerPassRemaining | null; remaining_after: SourceIndexProducerPassRemaining | null;
  effective_limits: SourceIndexProducerPassReceipt["limits"];
  before: SourceIndexProgressSnapshot; after: SourceIndexProgressSnapshot; progress: SourceIndexProgressComparison;
  elapsed_ms: number;
};
export type SourceIndexSetupRun = { setup: SourceIndexSetupReceipt; passes: number;
  resources: { work: number; native_bytes: number; model_inputs: number; input_bytes: number }; diagnostics: typeof SETUP_DIAGNOSTIC_ZERO;
  history: SourceIndexSetupPass[]; stop_reason: string };

export function parseSetupAllowance(value: SemanticChainSourceSetupAllowance | undefined): CapturedAllowance {
  if (value === undefined) return { maxPasses: 1 };
  value = structuredClone(value);
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    throw new AlayaError("VALIDATION", "invalid Source setup allowance");
  }
  const maxPasses = value.maxPasses;
  if (typeof maxPasses !== "number" || !Number.isSafeInteger(maxPasses) || maxPasses < 0) {
    throw new AlayaError("VALIDATION", "invalid Source setup allowance");
  }
  for (const key of Object.keys(value)) {
    if (key !== "maxPasses" && key !== "softElapsedMs" && key !== "lexicalPreparation" && key !== "producerPassLimits" &&
        key !== "completeStatementRelationOverlay" &&
        !(SETUP_METER_KEYS as readonly string[]).includes(key)) {
      throw new AlayaError("VALIDATION", "invalid Source setup allowance");
    }
  }
  const leftover: SourceIndexPassRemainingBuilder = {};
  let restricted = false;
  for (const key of SETUP_METER_KEYS) {
    if (!Object.hasOwn(value, key)) continue;
    const meter = value[key];
    if (typeof meter !== "number" || !Number.isSafeInteger(meter) || meter < 0) {
      throw new AlayaError("VALIDATION", "invalid Source setup allowance");
    }
    leftover[key] = meter;
    restricted = true;
  }
  const softElapsedMs = value.softElapsedMs;
  if (Object.hasOwn(value, "softElapsedMs") && (typeof softElapsedMs !== "number" ||
      !Number.isSafeInteger(softElapsedMs) || softElapsedMs < 0)) {
    throw new AlayaError("VALIDATION", "invalid Source setup soft elapsed allowance");
  }
  const lexicalPreparation = Object.hasOwn(value, "lexicalPreparation")
    ? captureSourceIndexLexicalPreparationAllocation(value.lexicalPreparation) : undefined;
  const producerPassLimits = Object.hasOwn(value, "producerPassLimits")
    ? parseProducerPassLimits(value.producerPassLimits) : undefined;
  if (Object.hasOwn(value, "completeStatementRelationOverlay") && value.completeStatementRelationOverlay !== true) {
    throw new AlayaError("VALIDATION", "invalid Source statement relation overlay allowance");
  }
  return { maxPasses, ...(restricted ? { leftover } : {}), ...(softElapsedMs === undefined ? {} : { softElapsedMs }),
    ...(value.completeStatementRelationOverlay === true ? { completeStatementRelationOverlay: true as const } : {}),
    ...(lexicalPreparation === undefined ? {} : { lexicalPreparation }),
    ...(producerPassLimits === undefined ? {} : { producerPassLimits }) };
}

function parseProducerPassLimits(value: unknown): SourceIndexProducerLimitsOverride {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    throw new AlayaError("VALIDATION", "invalid Source producer pass limits");
  }
  const limits: { -readonly [K in keyof SourceIndexProducerLimitsOverride]: number } = {};
  for (const [key, limit] of Object.entries(value)) {
    if (!Object.hasOwn(PRODUCER_PASS_LIMIT_KEYS, key) || typeof limit !== "number" || !Number.isSafeInteger(limit) || limit < 1) {
      throw new AlayaError("VALIDATION", "invalid Source producer pass limits");
    }
    limits[key as keyof SourceIndexProducerLimitsOverride] = limit;
  }
  return Object.freeze(limits);
}

function setupMetersExhausted(leftover: SourceIndexProducerPassRemaining): boolean {
  return (leftover.work === 0 || leftover.nativeBytes === 0 || leftover.modelInputs === 0 || leftover.inputBytes === 0);
}

const LEXICAL_OR_CENSUS_PARTIAL_REASONS = ["enumeration_budget", "enumeration_page", "incomplete", "read_budget", "deadline_exceeded"];
function canContinueSourceIndexPass(status: string, reason: string): boolean {
  if (reason === "enumeration_allocation_exhausted") return false;
  if (status === "resource_exhausted") return true;
  return status === "partial" && (reason === "pending_targets" || reason === "capture_incomplete" ||
    LEXICAL_OR_CENSUS_PARTIAL_REASONS.includes(reason));
}

function debitSetupLeftover(leftover: SourceIndexProducerPassRemaining, spent: {
  work: number; native_bytes: number; model_inputs: number; input_bytes: number;
}): SourceIndexProducerPassRemaining {
  const next: SourceIndexPassRemainingBuilder = { ...leftover };
  if (next.work !== undefined) next.work = Math.max(0, next.work - spent.work);
  if (next.nativeBytes !== undefined) next.nativeBytes = Math.max(0, next.nativeBytes - spent.native_bytes);
  if (next.modelInputs !== undefined) next.modelInputs = Math.max(0, next.modelInputs - spent.model_inputs);
  if (next.inputBytes !== undefined) next.inputBytes = Math.max(0, next.inputBytes - spent.input_bytes);
  return next;
}

export function idleSetupReceipt(reason: Extract<SourceIndexSetupReceipt, { status: "not_run" }>["reason"]): SourceIndexSetupReceipt {
  return { status: "not_run", reason, binding: { status: "not_run" }, resources: SETUP_RESOURCE_ZERO,
    accounting: "lower_bound", model_execution_work: "unknown", warmup: "not_separately_measured", elapsed_ms: 0 };
}

export async function runBoundedSourceIndexPasses(daemon: BenchDaemonHandle, allowance: CapturedAllowance,
  filename: string, workspace: string, root: string, expired: () => boolean,
  representation?: import("@do-soul/alaya-protocol").SourceEmbeddingRepresentation,
  windowing?: import("@do-soul/alaya-protocol").SourceIndexWindowing, expectedArtifact?: string): Promise<SourceIndexSetupRun> {
  const run = daemon.runtime.runSourceIndexPass!;
  let leftover = allowance.leftover === undefined ? undefined : { ...allowance.leftover };
  let last: SourceIndexSetupReceipt | undefined;
  const resources = { ...SETUP_RESOURCE_ZERO }, history: SourceIndexSetupPass[] = [], diagnostics = { ...SETUP_DIAGNOSTIC_ZERO };
  // Nothing writes between one pass's after-capture and the next pass's before-capture, so it is reused.
  let lastAfter: SourceIndexProgressSnapshot | undefined;
  const observe = (pass: number, phase: "before" | "after") => {
    const reused = phase === "before" ? lastAfter : undefined;
    const snapshot = reused ?? captureSourceIndexProgress(filename, workspace, currentBenchScope()?.signal);
    if (phase === "after") lastAfter = snapshot;
    if (reused === undefined) {
      diagnostics.snapshots++;
      diagnostics.metadata_transactions += snapshot.cost.metadata_transactions;
      diagnostics.target_rows += snapshot.cost.target_rows;
      diagnostics.pending_reads += snapshot.cost.pending_reads;
      diagnostics.work += snapshot.cost.work;
      diagnostics.native_bytes += snapshot.cost.native_bytes;
    }
    // Retain even a diagnostic followed by a deadline/throw before the native pass starts.
    writeChainArtifact(join(root, "diagnostics", `${phase}-${pass}.json`), snapshot);
    return snapshot;
  };
  let stop_reason = "setup_pass_exhausted";
  try {
    for (let index = 0; index < allowance.maxPasses; index++) {
      refuseBenchWorkAfterCancel();
      if (expired()) { stop_reason = "setup_soft_deadline"; break; }
      if (leftover !== undefined && setupMetersExhausted(leftover)) { stop_reason = "setup_allowance_exhausted"; break; }
      const started = performance.now(), remaining = leftover === undefined ? undefined : { ...leftover };
      const before = observe(index + 1, "before");
      if (expired()) { stop_reason = "setup_soft_deadline"; break; }
      // The retained capture is never passed to a collaborator that could mutate it.
      const pass = structuredClone(await run(remaining === undefined ? undefined : { ...remaining }, representation, windowing));
      last = pass;
      resources.work += pass.resources.work;
      resources.native_bytes += pass.resources.native_bytes;
      resources.model_inputs += pass.resources.model_inputs;
      resources.input_bytes += pass.resources.input_bytes;
      const exceeded = remaining !== undefined && (pass.resources.work > (remaining.work ?? Infinity) ||
        pass.resources.native_bytes > (remaining.nativeBytes ?? Infinity) ||
        pass.resources.model_inputs > (remaining.modelInputs ?? Infinity) || pass.resources.input_bytes > (remaining.inputBytes ?? Infinity));
      if (leftover !== undefined) leftover = debitSetupLeftover(leftover, pass.resources);
      const after = observe(index + 1, "after"), witnessed = compareSourceIndexProgress(before, after);
      // The aggregate may describe lexical/census work in another workspace. An unchanged
      // requested-workspace vector witness cannot certify that the whole pass stalled.
      const progress: SourceIndexProgressComparison = witnessed.status === "no_progress" && pass.status === "partial" &&
        LEXICAL_OR_CENSUS_PARTIAL_REASONS.includes(pass.reason)
        ? { status: "unknown", reason: "aggregate_preparation_outside_witness" } : witnessed;
      const effective = { ...pass.limits };
      for (const key of SETUP_METER_KEYS) if (remaining?.[key] !== undefined) effective[key] = Math.min(effective[key], remaining[key]!);
      const entry: SourceIndexSetupPass = { pass: index + 1, receipt: pass,
        remaining_before: remaining ?? null, remaining_after: leftover === undefined ? null : { ...leftover },
        effective_limits: effective, before, after, progress, elapsed_ms: performance.now() - started };
      history.push(entry);
      // Keep every completed native receipt and its meters before another pass or cancellation check.
      writeChainArtifact(join(root, "passes", `pass-${index + 1}.json`), entry);
      refuseBenchWorkAfterCancel();
      if (expired()) { stop_reason = "setup_soft_deadline"; break; }
      if (exceeded) { stop_reason = "setup_accounting_exceeded"; break; }
      if (pass.binding.status === "ready" && expectedArtifact !== undefined && pass.binding.profile.artifact_digest !== expectedArtifact) {
        stop_reason = "source_artifact_mismatch"; break;
      }
      if (pass.binding.status !== "ready" || !sourceIndexProgressBindingMatches(after, pass.binding)) {
        stop_reason = "source_binding_invalid"; break;
      }
      if (pass.status === "settled") {
        if (allowance.completeStatementRelationOverlay !== true || statementRelationOverlayDrained(filename, workspace)) {
          stop_reason = "settled"; break;
        }
        stop_reason = "statement_relation_overlay_incomplete";
        // Settled raw coverage can still leave pending overlay roots after the producer used its pass budget.
        if (pass.resources.model_inputs === 0 || leftover !== undefined && setupMetersExhausted(leftover)) break;
        continue;
      }
      if (!canContinueSourceIndexPass(pass.status, pass.reason)) { stop_reason = "native_terminal"; break; }
      if (progress.status === "no_progress") { stop_reason = "setup_no_progress"; break; }
      if (leftover !== undefined && setupMetersExhausted(leftover)) { stop_reason = "setup_allowance_exhausted"; break; }
    }
  } catch (error) {
    writeChainArtifact(join(root, "setup-failure-prefix.json"), { setup: last ?? null, history, resources, diagnostics,
      stop_reason: "threw", failure: error instanceof Error ? { name: error.name, message: error.message } : String(error) });
    throw error;
  }
  last ??= idleSetupReceipt(stop_reason === "setup_soft_deadline" || stop_reason === "setup_allowance_exhausted"
    ? stop_reason : "setup_pass_exhausted");
  return { setup: last, passes: history.length, resources, history, diagnostics, stop_reason };
}

function statementRelationOverlayDrained(filename: string, workspace: string): boolean {
  const database = openReadOnlyDatabase(filename);
  try {
    const repository = new SqliteSourceIndexRepository(database, fieldContractSha256);
    const state = repository.state(workspace);
    if (!("selection" in state) || state.active_generation_id === null) return false;
    const pending = repository.nextStatementRelationOverlayTarget(workspace, state.active_generation_id, null,
      { work: 100, native_bytes: 16 * 1024 });
    return pending.status === "ready" && pending.root_key === null;
  } finally {
    database.close({ optimize: false });
  }
}
