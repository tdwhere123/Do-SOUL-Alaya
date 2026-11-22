import { AlayaError } from "@do-soul/alaya-protocol";
import type { OpenAiBatchJob, OpenAiBatchPlan } from "./contract.js";
import { asRecord, requireNonEmptyId } from "./http.js";

export const terminalOpenAiBatchStates = new Set<OpenAiBatchJob["status"]>([
  "succeeded",
  "failed",
  "cancelled",
  "expired"
]);
export const openAiBatchPollingStoppedDiagnostic =
  "poll limit/deadline reached; remote work remains unresolved";

const REMOTE_STATUS_MAP: Readonly<Record<string, OpenAiBatchJob["status"]>> = {
  validating: "submitted",
  in_progress: "running",
  finalizing: "running",
  completed: "succeeded",
  failed: "failed",
  cancelling: "cancel_requested",
  cancelled: "cancelled",
  expired: "expired"
};

export function openAiRemoteWitness(
  job: OpenAiBatchJob,
  plan: OpenAiBatchPlan,
  remoteBatch: unknown
): object {
  return { binding: remoteBinding(job, plan), batch: remoteBatch };
}

export function readOpenAiRemoteWitness(
  job: OpenAiBatchJob,
  plan: OpenAiBatchPlan,
  value: unknown
): unknown {
  const witness = asRecord(value, "remote witness");
  if (JSON.stringify(witness.binding) !== JSON.stringify(remoteBinding(job, plan))) {
    throw new AlayaError("CONFLICT", "OpenAI Batch durable remote receipt binding mismatch");
  }
  assertOpenAiRemoteBatchBinding(job, plan, witness.batch);
  return witness.batch;
}

function remoteBinding(job: OpenAiBatchJob, plan: OpenAiBatchPlan): object {
  return {
    jobId: job.id,
    planIdentity: plan.identity,
    workload: plan.workload,
    model: plan.model,
    displayName: job.displayName,
    inputFile: job.inputFile,
    inputSha256: job.inputSha256
  };
}

export function assertOpenAiRemoteBatchBinding(
  job: OpenAiBatchJob,
  plan: OpenAiBatchPlan,
  value: unknown,
  requireMetadata = false
): Record<string, unknown> {
  const batch = asRecord(value, "batch");
  const remoteId = requireNonEmptyId(batch.id, "batch");
  if (job.remoteJob !== undefined && job.remoteJob !== remoteId) {
    throw new AlayaError("CONFLICT", "foreign OpenAI Batch operation identity");
  }
  if (batch.endpoint !== undefined && batch.endpoint !== "/v1/chat/completions") {
    throw new AlayaError("CONFLICT", "OpenAI Batch remote endpoint mismatch");
  }
  if (batch.input_file_id !== job.inputFile) {
    throw new AlayaError("CONFLICT", "OpenAI Batch remote input_file_id mismatch");
  }
  const metadata = batch.metadata === undefined || batch.metadata === null
    ? undefined
    : asRecord(batch.metadata, "batch metadata");
  if (requireMetadata && metadata === undefined) {
    throw new AlayaError("CONFLICT", "OpenAI Batch reconciliation requires metadata binding");
  }
  if (metadata !== undefined) {
    if (metadata.alaya_job_id !== undefined && metadata.alaya_job_id !== job.id) {
      throw new AlayaError("CONFLICT", "OpenAI Batch metadata alaya_job_id mismatch");
    }
    if (metadata.alaya_plan_identity !== undefined && metadata.alaya_plan_identity !== plan.identity) {
      throw new AlayaError("CONFLICT", "OpenAI Batch metadata alaya_plan_identity mismatch");
    }
    if (requireMetadata && (metadata.alaya_job_id !== job.id || metadata.alaya_plan_identity !== plan.identity)) {
      throw new AlayaError("CONFLICT", "OpenAI Batch reconciliation lacks exact local job metadata binding");
    }
  }
  return batch;
}

export function applyOpenAiRemoteBatch(
  job: OpenAiBatchJob,
  plan: OpenAiBatchPlan,
  value: unknown
): void {
  const batch = assertOpenAiRemoteBatchBinding(job, plan, value);
  const rawStatus = typeof batch.status === "string" ? batch.status : "";
  const status = REMOTE_STATUS_MAP[rawStatus];
  if (status === undefined) {
    throw new AlayaError("VALIDATION", `unknown OpenAI Batch remote status: ${rawStatus}`);
  }
  if (typeof batch.output_file_id === "string" && batch.output_file_id.length > 0) {
    const outputFile = requireNonEmptyId(batch.output_file_id, "output file");
    if (job.outputFile !== undefined && job.outputFile !== outputFile) {
      throw new AlayaError("CONFLICT", "OpenAI Batch output_file_id changed");
    }
    job.outputFile = outputFile;
  }
  if (typeof batch.error_file_id === "string" && batch.error_file_id.length > 0) {
    const errorFile = requireNonEmptyId(batch.error_file_id, "error file");
    if (job.errorFile !== undefined && job.errorFile !== errorFile) {
      throw new AlayaError("CONFLICT", "OpenAI Batch error_file_id changed");
    }
    job.errorFile = errorFile;
  }
  if (status === "succeeded" && job.outputFile === undefined && job.errorFile === undefined) {
    throw new AlayaError("CONFLICT", "completed OpenAI Batch job has neither output_file_id nor error_file_id");
  }
  job.status = status;
  if (job.diagnostic === openAiBatchPollingStoppedDiagnostic) {
    delete job.diagnostic;
  }
}
