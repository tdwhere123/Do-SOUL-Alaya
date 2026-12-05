import { AlayaError } from "@do-soul/alaya-protocol";
import {
  acquireExtractionCacheWriteLease,
  withExtractionCacheWriteLease
} from "../extraction/fill/manifest/fill-root-guard.js";
import type {
  OpenAiBatchInvocation,
  OpenAiBatchJob,
  OpenAiBatchLine,
  OpenAiBatchPlan,
  OpenAiBatchState
} from "./contract.js";
import { requireNonEmptyId } from "./http.js";
import { importOpenAiBatchJob } from "./import.js";
import { canonicalOpenAiBatchPlan, encodeOpenAiBatchLines, openAiBatchDigest } from "./plan.js";
import {
  applyOpenAiRemoteBatch,
  assertOpenAiRemoteBatchBinding,
  openAiBatchPollingStoppedDiagnostic,
  openAiRemoteWitness,
  terminalOpenAiBatchStates
} from "./remote-operation.js";
import {
  openOpenAiBatchState,
  publishOpenAiArtifact,
  readRootOpenAiBatchRuns,
  saveOpenAiBatchState
} from "./store.js";

/** Acquire an exclusive root lease if the caller did not supply one and run the Batch operation. */
export async function runOpenAiBatchOperation(invocation: OpenAiBatchInvocation): Promise<OpenAiBatchState> {
  if (invocation.lease !== undefined) {
    return executeOpenAiBatchOperation(invocation);
  }
  const lease = acquireExtractionCacheWriteLease(invocation.root);
  return withExtractionCacheWriteLease(lease, () =>
    executeOpenAiBatchOperation({ ...invocation, lease })
  );
}

/** Execute one OpenAI Batch lifecycle operation under an owned directory lease. */
export async function executeOpenAiBatchOperation(invocation: OpenAiBatchInvocation): Promise<OpenAiBatchState> {
  const lease = invocation.lease;
  if (lease === undefined) {
    throw new AlayaError("VALIDATION", "OpenAI Batch execution requires an owned directory lease");
  }
  const input = { ...invocation, lease, plan: canonicalOpenAiBatchPlan(invocation.plan) };
  input.signal?.throwIfAborted();
  lease.assertRoot(input.root);
  lease.assertOwned();

  const state = openOpenAiBatchState({
    plan: input.plan,
    endpoint: input.http.endpoint,
    lease,
    prepare: input.operation === "prepare"
  });
  for (const job of state.jobs) {
    const wire = encodeOpenAiBatchLines(linesForJob(input.plan, job));
    if (openAiBatchDigest(wire) !== job.inputSha256) {
      throw new AlayaError("CONFLICT", "OpenAI Batch input binding mismatch");
    }
    publishOpenAiArtifact(lease, `batch-input-${job.id}.jsonl`, wire);
  }
  if (input.operation === "prepare") {
    return structuredClone(state);
  }
  if (input.operation === "reconcile" || input.reconcile !== undefined) {
    await reconcileJob(input, state);
    if (input.operation === "reconcile") return structuredClone(state);
  }
  if (input.operation === "submit") {
    const rootJobs = readRootOpenAiBatchRuns(lease).flatMap((run) => run.state.jobs);
    if (rootJobs.some((other) => other.status === "submission_unknown")) {
      throw new AlayaError("CONFLICT", "OpenAI Batch submission is unknown; reconcile before further dispatch");
    }
  }
  for (const job of state.jobs) {
    input.signal?.throwIfAborted();
    lease.assertOwned();
    if (input.operation === "cancel") await cancelJob(input, state, job);
    else if (input.operation === "status" || input.operation === "resume") await pollJob(input, state, job);
    if (input.operation === "submit") await submitJob(input, state, job);
    if (input.operation === "import" || input.operation === "resume") await importOpenAiBatchJob(input, state, job);
  }
  return structuredClone(state);
}

async function submitJob(
  input: OpenAiBatchInvocation & { readonly lease: NonNullable<OpenAiBatchInvocation["lease"]> },
  state: OpenAiBatchState,
  job: OpenAiBatchJob
): Promise<void> {
  if (!["prepared", "uploading", "uploaded"].includes(job.status) || job.cancelRequested) return;
  const rootJobs = readRootOpenAiBatchRuns(input.lease).flatMap((run) => run.state.jobs);
  if (rootJobs.some((other) => other.status === "submission_unknown")) {
    throw new AlayaError("CONFLICT", "OpenAI Batch submission is unknown; reconcile before further dispatch");
  }
  assertDispatchBudget(input.plan, rootJobs, job);
  const lines = linesForJob(input.plan, job);
  if (job.inputFile === undefined) {
    job.status = "uploading";
    saveOpenAiBatchState(input.lease, input.plan, state);
    const fileId = await input.http.upload(encodeOpenAiBatchLines(lines), `${job.displayName}.jsonl`, input.signal);
    input.lease.assertOwned();
    job.inputFile = requireNonEmptyId(fileId, "file");
    job.status = "uploaded";
    saveOpenAiBatchState(input.lease, input.plan, state);
  }
  input.signal?.throwIfAborted();
  // Persist submission_unknown BEFORE the non-idempotent POST /v1/batches call.
  job.status = "submission_unknown";
  job.submittedAt = Date.now();
  saveOpenAiBatchState(input.lease, input.plan, state);
  try {
    const remote = await input.http.create(
      job.inputFile,
      {
        alaya_job_id: job.id,
        alaya_plan_identity: input.plan.identity,
        alaya_workload: input.plan.workload
      },
      input.signal
    );
    input.lease.assertOwned();
    const batch = assertOpenAiRemoteBatchBinding(job, input.plan, remote);
    const remoteJob = requireNonEmptyId(batch.id, "batch");
    publishOpenAiArtifact(
      input.lease,
      `batch-created-${job.id}.json`,
      JSON.stringify(openAiRemoteWitness(job, input.plan, remote))
    );
    job.remoteJob = remoteJob;
    job.status = "submitted";
    applyOpenAiRemoteBatch(job, input.plan, remote);
    saveOpenAiBatchState(input.lease, input.plan, state);
  } catch (cause) {
    job.status = "submission_unknown";
    job.diagnostic = "submission acceptance unknown; reconcile exact remote job, never blindly resubmit";
    saveOpenAiBatchState(input.lease, input.plan, state);
    throw cause;
  }
}

async function pollJob(
  input: OpenAiBatchInvocation & { readonly lease: NonNullable<OpenAiBatchInvocation["lease"]> },
  state: OpenAiBatchState,
  job: OpenAiBatchJob
): Promise<void> {
  if (job.remoteJob === undefined || terminalOpenAiBatchStates.has(job.status)) return;
  if (job.polls >= input.plan.limits.maxPolls || Date.now() - job.submittedAt! >= input.plan.limits.deadlineMs) {
    job.diagnostic = openAiBatchPollingStoppedDiagnostic;
    saveOpenAiBatchState(input.lease, input.plan, state);
    return;
  }
  job.polls += 1;
  saveOpenAiBatchState(input.lease, input.plan, state);
  const remote = await input.http.get(job.remoteJob, input.signal);
  input.lease.assertOwned();
  applyOpenAiRemoteBatch(job, input.plan, remote);
  publishOpenAiArtifact(
    input.lease,
    `batch-poll-${openAiBatchDigest(`${job.id}:${job.polls}`)}.json`,
    JSON.stringify(openAiRemoteWitness(job, input.plan, remote))
  );
  saveOpenAiBatchState(input.lease, input.plan, state);
}

async function reconcileJob(
  input: OpenAiBatchInvocation & { readonly lease: NonNullable<OpenAiBatchInvocation["lease"]> },
  state: OpenAiBatchState
): Promise<void> {
  const requested = input.reconcile;
  if (requested === undefined) {
    throw new AlayaError("VALIDATION", "OpenAI Batch reconciliation requires localJob and remoteJob");
  }
  const job = state.jobs.find((candidate) => candidate.id === requested.localJob);
  if (job === undefined || job.status !== "submission_unknown" || job.inputFile === undefined) {
    throw new AlayaError("CONFLICT", "OpenAI Batch reconciliation requires an unknown-status job with an inputFile");
  }
  const remoteId = requireNonEmptyId(requested.remoteJob, "batch");
  const remote = await input.http.get(remoteId, input.signal);
  input.lease.assertOwned();
  const batch = assertOpenAiRemoteBatchBinding(job, input.plan, remote, true);
  if (batch.id !== remoteId) {
    throw new AlayaError("CONFLICT", "OpenAI Batch reconciliation remote id mismatch");
  }
  job.remoteJob = remoteId;
  job.status = "submitted";
  applyOpenAiRemoteBatch(job, input.plan, remote);
  publishOpenAiArtifact(
    input.lease,
    `batch-reconciled-${job.id}.json`,
    JSON.stringify(openAiRemoteWitness(job, input.plan, remote))
  );
  saveOpenAiBatchState(input.lease, input.plan, state);
  if (job.cancelRequested) await cancelJob(input, state, job);
}

async function cancelJob(
  input: OpenAiBatchInvocation & { readonly lease: NonNullable<OpenAiBatchInvocation["lease"]> },
  state: OpenAiBatchState,
  job: OpenAiBatchJob
): Promise<void> {
  if (terminalOpenAiBatchStates.has(job.status)) return;
  job.cancelRequested = true;
  if (job.submittedAt === undefined) {
    job.status = "cancelled";
    job.usageUnknown = false;
  } else if (job.remoteJob === undefined) {
    job.diagnostic = "cancellation pending: unknown submission requires remote reconciliation";
  } else {
    job.status = "cancel_requested";
  }
  saveOpenAiBatchState(input.lease, input.plan, state);
  if (job.remoteJob !== undefined) {
    const remote = await input.http.cancel(job.remoteJob, input.signal);
    input.lease.assertOwned();
    applyOpenAiRemoteBatch(job, input.plan, remote);
    saveOpenAiBatchState(input.lease, input.plan, state);
  }
}

function assertDispatchBudget(plan: OpenAiBatchPlan, rootJobs: readonly OpenAiBatchJob[], job: OpenAiBatchJob): void {
  const accepted = rootJobs.filter((candidate) => candidate.submittedAt !== undefined);
  const reserved = accepted.reduce((sum, candidate) => sum + accountedOpenAiCost(candidate), 0);
  if (accepted.length >= plan.limits.maxJobs) {
    throw new AlayaError("BUDGET_EXCEEDED", "OpenAI Batch cumulative maxJobs ceiling reached");
  }
  if (reserved + job.costBoundUsd > plan.limits.maxUsd) {
    throw new AlayaError("BUDGET_EXCEEDED", "OpenAI Batch cumulative maxUsd spend ceiling reached");
  }
  const inFlight = accepted
    .filter((candidate) => !terminalOpenAiBatchStates.has(candidate.status))
    .reduce((sum, candidate) => sum + candidate.inputTokenBound, 0);
  if (inFlight + job.inputTokenBound > plan.limits.maxEnqueuedTokens) {
    throw new AlayaError("BUDGET_EXCEEDED", "OpenAI Batch reserved maxEnqueuedTokens ceiling reached");
  }
}

export function accountedOpenAiCost(job: OpenAiBatchJob): number {
  if (job.submittedAt === undefined) return 0;
  const observed = job.actualUsd ?? 0;
  return job.usageUnknown ? Math.max(job.costBoundUsd, observed) : observed;
}

function linesForJob(plan: OpenAiBatchPlan, job: OpenAiBatchJob): OpenAiBatchLine[] {
  const byKey = new Map(plan.lines.map((line) => [line.customId, line]));
  return job.lineKeys.map((key) => {
    const line = byKey.get(key);
    if (line === undefined) {
      throw new AlayaError("CONFLICT", `OpenAI Batch job lost selected input line ${key}`);
    }
    return line;
  });
}
