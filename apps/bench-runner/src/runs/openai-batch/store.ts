import { readdirSync } from "node:fs";
import { join } from "node:path";
import { AlayaError } from "@do-soul/alaya-protocol";
import {
  boundedArtifactEntryExists,
  readBoundedCanonicalUtf8Artifact
} from "../extraction/cache-audit/bounded-artifact-reader.js";
import {
  publishBytesExclusiveDurable,
  replaceBytesDurable
} from "../extraction/fill/manifest/durable-exclusive-publication.js";
import type { ExtractionCacheWriteLease } from "../extraction/fill/manifest/fill-root-guard.js";
import {
  OpenAiBatchStateSchema,
  type OpenAiBatchJob,
  type OpenAiBatchPlan,
  type OpenAiBatchState
} from "./contract.js";
import { asRecord } from "./http.js";
import {
  MAX_OPENAI_BATCH_ARTIFACT_BYTES,
  canonicalOpenAiBatchPlan,
  openAiBatchDigest,
  prepareOpenAiBatchJobs
} from "./plan.js";
import {
  applyOpenAiRemoteBatch,
  readOpenAiRemoteWitness,
  terminalOpenAiBatchStates
} from "./remote-operation.js";

export function openOpenAiBatchState(input: {
  readonly plan: OpenAiBatchPlan;
  readonly endpoint: string;
  readonly lease: ExtractionCacheWriteLease;
  readonly prepare: boolean;
}): OpenAiBatchState {
  const { plan, lease } = input;
  lease.assertOwned();
  const path = statePath(lease, plan);
  const planDigest = openAiBatchDigest(JSON.stringify(plan));
  const jobs = prepareOpenAiBatchJobs(plan);
  if (!boundedArtifactEntryExists(path)) {
    if (!input.prepare) {
      throw new AlayaError("NOT_FOUND", "OpenAI Batch plan is not prepared");
    }
    assertNewWindow(input);
    replaceBytesDurable({
      destination: join(lease.stableRootPath, `batch-plan-${plan.identity}.json`),
      bytes: Buffer.from(JSON.stringify(plan), "utf8"),
      ownerIdentity: lease.generation,
      temporaryDirectory: lease.stableRootPath
    });
    for (const job of jobs) {
      if (job.lineKeys.length === 0) {
        throw new AlayaError("VALIDATION", "empty OpenAI Batch job");
      }
    }
    const state: OpenAiBatchState = {
      version: 1,
      transport: "openai-batch",
      planDigest,
      endpoint: input.endpoint,
      jobs
    };
    saveOpenAiBatchState(lease, plan, state);
    return state;
  }
  const state = OpenAiBatchStateSchema.parse(
    JSON.parse(readOpenAiArtifact(lease, `batch-state-${plan.identity}.json`))
  );
  const verified = verifyOpenAiBatchState(lease.stableRootPath, plan, state, input.endpoint);
  lease.assertOwned();
  return verified;
}

function verifyOpenAiBatchState(
  root: string,
  plan: OpenAiBatchPlan,
  state: OpenAiBatchState,
  endpoint: string
): OpenAiBatchState {
  const jobs = prepareOpenAiBatchJobs(plan);
  const planDigest = openAiBatchDigest(JSON.stringify(plan));
  if (state.planDigest !== planDigest || state.endpoint !== endpoint || state.jobs.length !== jobs.length) {
    throw new AlayaError("CONFLICT", "OpenAI Batch plan/endpoint drift on resume");
  }
  for (let index = 0; index < jobs.length; index += 1) {
    const expected = jobs[index]!;
    const actual = state.jobs[index]!;
    assertJobImmutableFields(expected, actual);
    if (Object.keys(actual.outcomes).some((key) => !actual.lineKeys.includes(key))) {
      throw new AlayaError("CONFLICT", "OpenAI Batch durable outcome contains a foreign custom_id");
    }
    assertOpenAiBatchJobState(actual);
    recoverOpenAiRemoteEvidence(root, plan, actual);
    const retainedOutput = readRetainedFileAtRoot(root, actual, "output");
    if (retainedOutput !== undefined) {
      actual.rawOutputSha256 = openAiBatchDigest(retainedOutput);
    }
    const retainedError = readRetainedFileAtRoot(root, actual, "error");
    if (retainedError !== undefined) {
      actual.rawErrorSha256 = openAiBatchDigest(retainedError);
    }
    assertOpenAiBatchJobState(actual);
  }
  return state;
}

function assertJobImmutableFields(expected: OpenAiBatchJob, actual: OpenAiBatchJob): void {
  const fields = ["id", "displayName", "lineKeys", "inputSha256", "inputBytes", "inputTokenBound", "costBoundUsd"] as const;
  for (const field of fields) {
    if (JSON.stringify(expected[field]) !== JSON.stringify(actual[field])) {
      throw new AlayaError("CONFLICT", "OpenAI Batch durable job binding mismatch");
    }
  }
}

function recoverOpenAiRemoteEvidence(root: string, plan: OpenAiBatchPlan, job: OpenAiBatchJob): void {
  let acknowledged = false;
  let observedTerminal = false;
  for (const kind of ["created", "reconciled"] as const) {
    const name = `batch-${kind}-${job.id}.json`;
    if (!artifactExistsAtRoot(root, name)) continue;
    if (job.submittedAt === undefined) {
      throw new AlayaError("CONFLICT", "OpenAI Batch remote receipt contradicts unsubmitted state");
    }
    const batch = asRecord(
      readOpenAiRemoteWitness(job, plan, JSON.parse(readArtifactAtRoot(root, name))),
      "remote witness"
    );
    acknowledged = true;
    job.remoteJob ??= String(batch.id);
    if (job.status === "submission_unknown") job.status = "submitted";
    applyOpenAiRemoteBatch(job, plan, batch);
    if (terminalOpenAiBatchStates.has(job.status) || kind === "reconciled") {
      observedTerminal = true;
    }
  }
  if (job.remoteJob !== undefined && !acknowledged) {
    throw new AlayaError("CONFLICT", "OpenAI Batch remote job lacks durable creation/reconciliation receipt");
  }
  const observedPoll = applyLatestPollWitness(root, plan, job);
  if (
    job.submittedAt !== undefined &&
    terminalOpenAiBatchStates.has(job.status) &&
    !observedPoll &&
    !observedTerminal
  ) {
    throw new AlayaError("CONFLICT", "OpenAI Batch terminal state lacks a durable remote observation");
  }
}

function applyLatestPollWitness(root: string, plan: OpenAiBatchPlan, job: OpenAiBatchJob): boolean {
  for (let ordinal = job.polls; ordinal > 0; ordinal -= 1) {
    const name = `batch-poll-${openAiBatchDigest(`${job.id}:${ordinal}`)}.json`;
    if (!artifactExistsAtRoot(root, name)) continue;
    const batch = readOpenAiRemoteWitness(job, plan, JSON.parse(readArtifactAtRoot(root, name)));
    applyOpenAiRemoteBatch(job, plan, batch);
    return true;
  }
  return false;
}

function assertOpenAiBatchJobState(job: OpenAiBatchJob): void {
  const unsubmitted = ["prepared", "uploading", "uploaded"].includes(job.status);
  if (
    unsubmitted &&
    (job.submittedAt !== undefined ||
      job.remoteJob !== undefined ||
      job.outputFile !== undefined ||
      job.errorFile !== undefined ||
      job.polls !== 0 ||
      job.cancelRequested)
  ) {
    throw new AlayaError("CONFLICT", "OpenAI Batch unsubmitted state contradicts submission evidence");
  }
  if (
    (job.status === "uploaded" && job.inputFile === undefined) ||
    (job.status === "prepared" && job.inputFile !== undefined)
  ) {
    throw new AlayaError("CONFLICT", "OpenAI Batch upload state contradicts input file identity");
  }
  if (job.submittedAt === undefined) {
    assertUnsubmittedJob(job, unsubmitted);
  } else if (job.inputFile === undefined || (job.status !== "submission_unknown" && job.remoteJob === undefined)) {
    throw new AlayaError("CONFLICT", "OpenAI Batch submitted state lacks its input or remote identity");
  }
  assertOutputJobState(job);
}

function assertUnsubmittedJob(job: OpenAiBatchJob, unsubmitted: boolean): void {
  if (!unsubmitted && !(job.status === "cancelled" && job.cancelRequested)) {
    throw new AlayaError("CONFLICT", "OpenAI Batch submission intent missing");
  }
  if (
    job.remoteJob !== undefined ||
    job.outputFile !== undefined ||
    job.errorFile !== undefined ||
    job.usage !== undefined ||
    job.actualUsd !== undefined ||
    job.rawOutputSha256 !== undefined ||
    job.rawErrorSha256 !== undefined ||
    Object.keys(job.outcomes).length > 0 ||
    (!job.usageUnknown && job.status !== "cancelled")
  ) {
    throw new AlayaError("CONFLICT", "OpenAI Batch unsubmitted state contains remote results");
  }
}

function assertOutputJobState(job: OpenAiBatchJob): void {
  if (!job.usageUnknown && job.submittedAt !== undefined && (job.usage === undefined || job.actualUsd === undefined)) {
    throw new AlayaError("CONFLICT", "OpenAI Batch known usage lacks settled usage or USD");
  }
  if (
    (job.rawOutputSha256 !== undefined ||
      job.rawErrorSha256 !== undefined ||
      job.usage !== undefined ||
      Object.keys(job.outcomes).length > 0) &&
    !terminalOpenAiBatchStates.has(job.status)
  ) {
    throw new AlayaError("CONFLICT", "OpenAI Batch pending state contains terminal results");
  }
  if (job.rawOutputSha256 !== undefined && (job.outputFile === undefined || job.remoteJob === undefined)) {
    throw new AlayaError("CONFLICT", "OpenAI Batch retained output lacks remote binding");
  }
  if (job.rawErrorSha256 !== undefined && (job.errorFile === undefined || job.remoteJob === undefined)) {
    throw new AlayaError("CONFLICT", "OpenAI Batch retained error file lacks remote binding");
  }
  if (Object.values(job.outcomes).some((o) => o.status === "admitted") && job.rawOutputSha256 === undefined) {
    throw new AlayaError("CONFLICT", "OpenAI Batch admission lacks retained output");
  }
}

export function readRootOpenAiBatchRuns(
  lease: ExtractionCacheWriteLease
): readonly { readonly plan: OpenAiBatchPlan; readonly state: OpenAiBatchState }[] {
  lease.assertOwned();
  return readdirSync(lease.stableRootPath)
    .filter((name) => /^batch-state-[a-f0-9]{64}\.json$/u.test(name))
    .sort()
    .map((name) => {
      const identity = name.slice("batch-state-".length, -".json".length);
      const plan = canonicalOpenAiBatchPlan(
        JSON.parse(readOpenAiArtifact(lease, `batch-plan-${identity}.json`)) as OpenAiBatchPlan
      );
      const state = OpenAiBatchStateSchema.parse(JSON.parse(readOpenAiArtifact(lease, name)));
      if (plan.identity !== identity || state.planDigest !== openAiBatchDigest(JSON.stringify(plan))) {
        throw new AlayaError("CONFLICT", "OpenAI Batch root accounting plan/state binding mismatch");
      }
      const verified = openOpenAiBatchState({ plan, endpoint: state.endpoint, lease, prepare: false });
      return { plan, state: verified };
    });
}

function assertNewWindow(input: {
  readonly plan: OpenAiBatchPlan;
  readonly endpoint: string;
  readonly lease: ExtractionCacheWriteLease;
}): void {
  const selectedKeys = new Set(input.plan.lines.map((line) => line.customId));
  const selectedUnits = new Set(input.plan.lines.flatMap((line) => line.unitKeys));
  for (const prior of readRootOpenAiBatchRuns(input.lease)) {
    if (
      prior.plan.model !== input.plan.model ||
      prior.plan.workload !== input.plan.workload ||
      prior.state.endpoint !== input.endpoint ||
      prior.plan.limits.inputUsdPerMillion !== input.plan.limits.inputUsdPerMillion ||
      prior.plan.limits.outputUsdPerMillion !== input.plan.limits.outputUsdPerMillion ||
      prior.plan.limits.maxOutputTokens !== input.plan.limits.maxOutputTokens
    ) {
      throw new AlayaError("CONFLICT", "OpenAI Batch root model/workload/endpoint/price contract cannot drift");
    }
    const activeKeys = new Set(
      prior.state.jobs.flatMap((job) => {
        if (!terminalOpenAiBatchStates.has(job.status)) return job.lineKeys;
        return job.submittedAt === undefined ? [] : job.lineKeys.filter((key) => job.outcomes[key] === undefined);
      })
    );
    for (const line of prior.plan.lines) {
      if (
        activeKeys.has(line.customId) &&
        (selectedKeys.has(line.customId) || line.unitKeys.some((unit) => selectedUnits.has(unit)))
      ) {
        throw new AlayaError("CONFLICT", "OpenAI Batch window overlaps pending or unknown work; resume it first");
      }
    }
  }
}

export function saveOpenAiBatchState(
  lease: ExtractionCacheWriteLease,
  plan: OpenAiBatchPlan,
  state: OpenAiBatchState
): void {
  lease.assertOwned();
  for (const job of state.jobs) assertOpenAiBatchJobState(job);
  const bytes = Buffer.from(JSON.stringify(OpenAiBatchStateSchema.parse(state)), "utf8");
  if (bytes.length > MAX_OPENAI_BATCH_ARTIFACT_BYTES) {
    throw new AlayaError("VALIDATION", "OpenAI Batch state exceeds byte cap");
  }
  replaceBytesDurable({
    destination: statePath(lease, plan),
    bytes,
    ownerIdentity: lease.generation,
    temporaryDirectory: lease.stableRootPath
  });
  lease.assertOwned();
}

export function readRetainedOpenAiOutput(lease: ExtractionCacheWriteLease, job: OpenAiBatchJob): string | undefined {
  lease.assertOwned();
  return readRetainedFileAtRoot(lease.stableRootPath, job, "output");
}

export function readRetainedOpenAiErrorFile(lease: ExtractionCacheWriteLease, job: OpenAiBatchJob): string | undefined {
  lease.assertOwned();
  return readRetainedFileAtRoot(lease.stableRootPath, job, "error");
}

export function publishRetainedOpenAiOutput(
  lease: ExtractionCacheWriteLease,
  job: OpenAiBatchJob,
  raw: string
): string {
  return publishRetainedFile(lease, job, raw, "output");
}

export function publishRetainedOpenAiErrorFile(
  lease: ExtractionCacheWriteLease,
  job: OpenAiBatchJob,
  raw: string
): string {
  return publishRetainedFile(lease, job, raw, "error");
}

function publishRetainedFile(
  lease: ExtractionCacheWriteLease,
  job: OpenAiBatchJob,
  raw: string,
  kind: "output" | "error"
): string {
  lease.assertOwned();
  const digest = openAiBatchDigest(raw);
  const expectedSha = kind === "output" ? job.rawOutputSha256 : job.rawErrorSha256;
  const previous = retainedFileDigest(lease.stableRootPath, job, kind);
  if ((previous !== undefined && previous !== digest) || (expectedSha !== undefined && expectedSha !== digest)) {
    throw new AlayaError("CONFLICT", `OpenAI Batch ${kind} artifact digest mismatch`);
  }
  const downloadName = kind === "output" ? `batch-download-${job.id}.json` : `batch-error-download-${job.id}.json`;
  const dataName = kind === "output" ? `batch-output-${job.id}.jsonl` : `batch-error-${job.id}.jsonl`;
  publishOpenAiArtifact(lease, downloadName, JSON.stringify({ binding: fileBinding(job, kind), rawSha256: digest }));
  publishOpenAiArtifact(lease, dataName, raw);
  return digest;
}

function readRetainedFileAtRoot(root: string, job: OpenAiBatchJob, kind: "output" | "error"): string | undefined {
  const dataName = kind === "output" ? `batch-output-${job.id}.jsonl` : `batch-error-${job.id}.jsonl`;
  const expectedSha = kind === "output" ? job.rawOutputSha256 : job.rawErrorSha256;
  const expected = retainedFileDigest(root, job, kind);
  if (!artifactExistsAtRoot(root, dataName)) {
    if (expectedSha !== undefined) {
      throw new AlayaError("CONFLICT", `OpenAI Batch retained ${kind} artifact is missing`);
    }
    return undefined;
  }
  if (expected === undefined) {
    throw new AlayaError("CONFLICT", `OpenAI Batch retained ${kind} has no durable download binding`);
  }
  const raw = readArtifactAtRoot(root, dataName);
  if (openAiBatchDigest(raw) !== expected || (expectedSha !== undefined && expectedSha !== expected)) {
    throw new AlayaError("CONFLICT", `OpenAI Batch ${kind} artifact digest mismatch`);
  }
  return raw;
}

function retainedFileDigest(root: string, job: OpenAiBatchJob, kind: "output" | "error"): string | undefined {
  const downloadName = kind === "output" ? `batch-download-${job.id}.json` : `batch-error-download-${job.id}.json`;
  if (!artifactExistsAtRoot(root, downloadName)) return undefined;
  const retained = asRecord(JSON.parse(readArtifactAtRoot(root, downloadName)), "retained download");
  if (
    JSON.stringify(retained.binding) !== JSON.stringify(fileBinding(job, kind)) ||
    typeof retained.rawSha256 !== "string" ||
    !/^[a-f0-9]{64}$/u.test(retained.rawSha256)
  ) {
    throw new AlayaError("CONFLICT", `OpenAI Batch retained ${kind} download binding mismatch`);
  }
  return retained.rawSha256;
}

function fileBinding(job: OpenAiBatchJob, kind: "output" | "error"): object {
  return {
    jobId: job.id,
    remoteJob: job.remoteJob,
    inputFile: job.inputFile,
    inputSha256: job.inputSha256,
    ...(kind === "output" ? { outputFile: job.outputFile } : { errorFile: job.errorFile })
  };
}

export function publishOpenAiArtifact(lease: ExtractionCacheWriteLease, name: string, text: string): string {
  lease.assertOwned();
  assertArtifactName(name);
  const bytes = Buffer.from(text, "utf8");
  if (bytes.length > MAX_OPENAI_BATCH_ARTIFACT_BYTES) {
    throw new AlayaError("VALIDATION", "OpenAI Batch artifact exceeds byte cap");
  }
  publishBytesExclusiveDurable({
    destination: join(lease.stableRootPath, name),
    bytes,
    ownerIdentity: lease.generation,
    temporaryDirectory: lease.stableRootPath,
    allowExistingExact: true
  });
  lease.assertOwned();
  return openAiBatchDigest(text);
}

export function readOpenAiArtifact(lease: ExtractionCacheWriteLease, name: string): string {
  lease.assertOwned();
  return readArtifactAtRoot(lease.stableRootPath, name);
}

function readArtifactAtRoot(root: string, name: string): string {
  assertArtifactName(name);
  return readBoundedCanonicalUtf8Artifact({
    path: join(root, name),
    maxBytes: MAX_OPENAI_BATCH_ARTIFACT_BYTES,
    label: "OpenAI Batch artifact"
  });
}

function artifactExistsAtRoot(root: string, name: string): boolean {
  assertArtifactName(name);
  return boundedArtifactEntryExists(join(root, name));
}

function statePath(lease: ExtractionCacheWriteLease, plan: OpenAiBatchPlan): string {
  if (!/^[a-f0-9]{64}$/u.test(plan.identity)) {
    throw new AlayaError("VALIDATION", "invalid OpenAI Batch plan identity");
  }
  return join(lease.stableRootPath, `batch-state-${plan.identity}.json`);
}

function assertArtifactName(name: string): void {
  if (!/^batch-[a-z-]+-[a-f0-9]{64}\.(json|jsonl)$/u.test(name)) {
    throw new AlayaError("VALIDATION", `invalid OpenAI Batch artifact name: ${name}`);
  }
}

export function readRetainedOpenAiBatchRun(root: string, identity: string): {
  readonly plan: OpenAiBatchPlan;
  readonly state: OpenAiBatchState;
  readonly outputs: ReadonlyMap<string, string>;
  readonly errors: ReadonlyMap<string, string>;
} {
  const plan = canonicalOpenAiBatchPlan(
    JSON.parse(readArtifactAtRoot(root, `batch-plan-${identity}.json`)) as OpenAiBatchPlan
  );
  if (plan.identity !== identity) {
    throw new AlayaError("CONFLICT", "OpenAI Batch retained plan identity mismatch");
  }
  const persisted = OpenAiBatchStateSchema.parse(JSON.parse(readArtifactAtRoot(root, `batch-state-${identity}.json`)));
  const state = verifyOpenAiBatchState(root, plan, persisted, persisted.endpoint);
  const outputs = new Map<string, string>();
  const errors = new Map<string, string>();
  for (const job of state.jobs) {
    const out = readRetainedFileAtRoot(root, job, "output");
    if (out !== undefined) outputs.set(job.id, out);
    const err = readRetainedFileAtRoot(root, job, "error");
    if (err !== undefined) errors.set(job.id, err);
  }
  return { plan, state, outputs, errors };
}
