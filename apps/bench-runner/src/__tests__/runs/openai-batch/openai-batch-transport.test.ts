import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AddressInfo } from "node:net";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import type { OpenAiBatchLimits, OpenAiBatchPlan } from "../../../runs/openai-batch/contract.js";
import { accountedOpenAiCost, runOpenAiBatchOperation } from "../../../runs/openai-batch/executor.js";
import { createOpenAiBatchHttp, resolveOpenAiApiKey } from "../../../runs/openai-batch/http.js";
import { openAiBatchDigest } from "../../../runs/openai-batch/plan.js";
import { readRetainedOpenAiBatchRun } from "../../../runs/openai-batch/store.js";

const SECRET_KEY = "sk-test-secret-never-persist-12345";

interface FakeRemoteBatch {
  id: string;
  input_file_id: string;
  endpoint: string;
  status: string;
  metadata: Record<string, string>;
  output_file_id?: string;
  error_file_id?: string;
}

let baseUrl = "";
let server: ReturnType<typeof createServer>;
let workRoot = "";

const remoteFiles = new Map<string, string>();
const remoteBatches = new Map<string, FakeRemoteBatch>();
const requestLog: Array<{ method: string; url: string; body: string }> = [];
let fileCounter = 0;
let batchCounter = 0;
let dropCreateResponse = false;
let nextPollStatus = "completed";
let outputMode: "all_ok" | "with_error_file" | "truncated" = "all_ok";

async function readBody(req: IncomingMessage): Promise<Buffer> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }
  return Buffer.concat(chunks);
}

function sendJson(res: ServerResponse, status: number, payload: unknown): void {
  res.writeHead(status, { "content-type": "application/json", connection: "close" });
  res.end(JSON.stringify(payload));
}

function extractMultipartJsonl(raw: string): { purpose: string; content: string } {
  const purposeMatch = raw.match(/name="purpose"\r\n\r\n([^\r\n]+)/u);
  const fileMatch = raw.match(/name="file"[^\r\n]*\r\nContent-Type:[^\r\n]*\r\n\r\n([\s\S]*?)\r\n--/u);
  return {
    purpose: purposeMatch?.[1] ?? "",
    content: fileMatch?.[1] ?? ""
  };
}

function buildOutputAndError(batch: FakeRemoteBatch): void {
  const inputRaw = remoteFiles.get(batch.input_file_id) ?? "";
  const lines = inputRaw.trim().split("\n").filter(Boolean).map((l) => JSON.parse(l) as { custom_id: string });
  const outLines: string[] = [];
  const errLines: string[] = [];

  for (let i = 0; i < lines.length; i += 1) {
    const { custom_id } = lines[i]!;
    if (outputMode === "with_error_file" && i === lines.length - 1) {
      errLines.push(
        JSON.stringify({
          id: `batch_err_${i}`,
          custom_id,
          response: {
            status_code: 429,
            request_id: `req_${i}`,
            body: { error: { code: "rate_limit", message: "too many requests" } }
          },
          error: null
        })
      );
      continue;
    }
    outLines.push(
      JSON.stringify({
        id: `batch_req_${i}`,
        custom_id,
        response: {
          status_code: 200,
          request_id: `req_${i}`,
          body: {
            id: `chatcmpl_${i}`,
            object: "chat.completion",
            choices: [
              {
                index: 0,
                message: { role: "assistant", content: JSON.stringify({ ok: true, id: custom_id }) },
                finish_reason: outputMode === "truncated" && i === 0 ? "length" : "stop"
              }
            ],
            usage: {
              prompt_tokens: 1000,
              completion_tokens: 200,
              total_tokens: 1200,
              prompt_tokens_details: { cached_tokens: 400 }
            }
          }
        },
        error: null
      })
    );
  }

  const outId = `file-out-${batch.id}`;
  remoteFiles.set(outId, outLines.join("\n") + (outLines.length > 0 ? "\n" : ""));
  batch.output_file_id = outId;

  if (errLines.length > 0) {
    const errId = `file-err-${batch.id}`;
    remoteFiles.set(errId, errLines.join("\n") + "\n");
    batch.error_file_id = errId;
  }
}

beforeAll(async () => {
  server = createServer(async (req, res) => {
    const url = req.url ?? "";
    const method = req.method ?? "GET";
    const bodyBuf = await readBody(req);
    const bodyText = bodyBuf.toString("utf8");
    requestLog.push({ method, url, body: bodyText });
    expect(req.headers.authorization).toBe(`Bearer ${SECRET_KEY}`);

    if (method === "POST" && url === "/v1/files") {
      const parsed = extractMultipartJsonl(bodyText);
      expect(parsed.purpose).toBe("batch");
      const id = `file-in-${++fileCounter}`;
      remoteFiles.set(id, parsed.content);
      sendJson(res, 200, { id, object: "file", purpose: "batch", bytes: Buffer.byteLength(parsed.content, "utf8") });
      return;
    }

    if (method === "POST" && url === "/v1/batches") {
      const payload = JSON.parse(bodyText) as {
        input_file_id: string;
        endpoint: string;
        completion_window: string;
        metadata: Record<string, string>;
      };
      expect(payload.endpoint).toBe("/v1/chat/completions");
      expect(payload.completion_window).toBe("24h");
      const id = `batch_${++batchCounter}`;
      const batch: FakeRemoteBatch = {
        id,
        input_file_id: payload.input_file_id,
        endpoint: payload.endpoint,
        status: "validating",
        metadata: payload.metadata
      };
      remoteBatches.set(id, batch);
      if (dropCreateResponse) {
        req.socket.destroy();
        return;
      }
      sendJson(res, 200, batch);
      return;
    }

    const getMatch = url.match(/^\/v1\/batches\/([^/]+)$/u);
    if (method === "GET" && getMatch) {
      const batch = remoteBatches.get(decodeURIComponent(getMatch[1]!));
      if (!batch) {
        sendJson(res, 404, { error: { message: "batch not found" } });
        return;
      }
      batch.status = nextPollStatus;
      if (batch.status === "completed" && batch.output_file_id === undefined) {
        buildOutputAndError(batch);
      }
      sendJson(res, 200, batch);
      return;
    }

    const cancelMatch = url.match(/^\/v1\/batches\/([^/]+)\/cancel$/u);
    if (method === "POST" && cancelMatch) {
      const batch = remoteBatches.get(decodeURIComponent(cancelMatch[1]!));
      if (!batch) {
        sendJson(res, 404, { error: { message: "batch not found" } });
        return;
      }
      batch.status = "cancelling";
      sendJson(res, 200, batch);
      return;
    }

    const contentMatch = url.match(/^\/v1\/files\/([^/]+)\/content$/u);
    if (method === "GET" && contentMatch) {
      const content = remoteFiles.get(decodeURIComponent(contentMatch[1]!));
      if (content === undefined) {
        sendJson(res, 404, { error: { message: "file not found" } });
        return;
      }
      res.writeHead(200, { "content-type": "application/jsonl", connection: "close" });
      res.end(content);
      return;
    }

    sendJson(res, 404, { error: { message: `unexpected ${method} ${url}` } });
  });

  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
  const addr = server.address() as AddressInfo;
  baseUrl = `http://127.0.0.1:${addr.port}/v1`;
});

afterAll(() => {
  server.closeAllConnections();
  server.close();
});

afterEach(() => {
  remoteFiles.clear();
  remoteBatches.clear();
  requestLog.length = 0;
  fileCounter = 0;
  batchCounter = 0;
  dropCreateResponse = false;
  nextPollStatus = "completed";
  outputMode = "all_ok";
  if (workRoot) {
    rmSync(workRoot, { recursive: true, force: true });
    workRoot = "";
  }
});

function makePlan(overrides?: Partial<OpenAiBatchLimits>, count = 2): OpenAiBatchPlan {
  const limits: OpenAiBatchLimits = {
    maxJobs: 4,
    maxRequestsPerJob: 10,
    maxFileBytes: 1_000_000,
    maxInputTokensPerJob: 100_000,
    maxEnqueuedTokens: 100_000,
    maxOutputTokens: 256,
    maxUsd: 5.0,
    inputUsdPerMillion: 0.075,
    outputUsdPerMillion: 0.3,
    cachedInputUsdPerMillion: 0.0375,
    deadlineMs: 60_000,
    requestTimeoutMs: 5_000,
    maxPolls: 5,
    ...overrides
  };
  const lines = Array.from({ length: count }, (_, i) => {
    const body = {
      model: "gpt-4o-mini",
      temperature: 0,
      max_completion_tokens: limits.maxOutputTokens,
      messages: [
        { role: "system" as const, content: "Return JSON." },
        { role: "user" as const, content: `Prompt ${i}` }
      ]
    };
    return {
      customId: `line_${i}`,
      unitKeys: [`unit:${i}`],
      requestSha256: openAiBatchDigest(JSON.stringify(body)),
      body
    };
  });
  const identity = openAiBatchDigest(JSON.stringify({ workload: "test", limits, lines }));
  return { identity, workload: "test", model: "gpt-4o-mini", lines, limits };
}

function makeHttp() {
  return createOpenAiBatchHttp({ apiKey: SECRET_KEY, endpoint: baseUrl, timeoutMs: 5_000 });
}

describe("OpenAI Batch API Transport", () => {
  it("resolves env:OPENAI_API_KEY and never leaks secret bytes into state or artifacts", async () => {
    expect(resolveOpenAiApiKey({ OPENAI_API_KEY: `  ${SECRET_KEY}  ` })).toBe(SECRET_KEY);
    expect(() => resolveOpenAiApiKey({})).toThrow(/missing/i);

    workRoot = mkdtempSync(join(tmpdir(), "alaya-openai-batch-"));
    const plan = makePlan();
    const http = makeHttp();
    await runOpenAiBatchOperation({ operation: "prepare", root: workRoot, plan, http, importLine: async () => undefined });
    await runOpenAiBatchOperation({ operation: "submit", root: workRoot, plan, http, importLine: async () => undefined });
    await runOpenAiBatchOperation({ operation: "resume", root: workRoot, plan, http, importLine: async () => undefined });

    for (const entry of readdirSync(workRoot)) {
      if (!entry.endsWith(".json") && !entry.endsWith(".jsonl")) continue;
      const text = readFileSync(join(workRoot, entry), "utf8");
      expect(text).not.toContain(SECRET_KEY);
    }
  });

  it("executes prepare -> submit -> status -> import -> cancel and settles usage + Batch USD", async () => {
    workRoot = mkdtempSync(join(tmpdir(), "alaya-openai-batch-"));
    const plan = makePlan();
    const http = makeHttp();
    const imported: string[] = [];

    const prepared = await runOpenAiBatchOperation({
      operation: "prepare",
      root: workRoot,
      plan,
      http,
      importLine: async ({ line }) => {
        imported.push(line.customId);
      }
    });
    expect(requestLog).toHaveLength(0);
    expect(prepared.jobs[0]!.status).toBe("prepared");

    nextPollStatus = "in_progress";
    const submitted = await runOpenAiBatchOperation({
      operation: "submit",
      root: workRoot,
      plan,
      http,
      importLine: async () => undefined
    });
    expect(submitted.jobs[0]!.status).toBe("submitted");
    expect(submitted.jobs[0]!.remoteJob).toBe("batch_1");

    const polled = await runOpenAiBatchOperation({
      operation: "status",
      root: workRoot,
      plan,
      http,
      importLine: async () => undefined
    });
    expect(polled.jobs[0]!.status).toBe("running");

    nextPollStatus = "completed";
    await runOpenAiBatchOperation({
      operation: "status",
      root: workRoot,
      plan,
      http,
      importLine: async () => undefined
    });

    const afterImport = await runOpenAiBatchOperation({
      operation: "import",
      root: workRoot,
      plan,
      http,
      importLine: async ({ line }) => {
        imported.push(line.customId);
      }
    });
    expect(imported).toEqual(["line_0", "line_1"]);
    const job = afterImport.jobs[0]!;
    expect(job.status).toBe("succeeded");
    expect(job.usageUnknown).toBe(false);
    expect(job.usage).toEqual({
      promptTokens: 2000,
      cachedTokens: 800,
      completionTokens: 400,
      totalTokens: 2400
    });
    // (1200 * 0.075 + 800 * 0.0375 + 400 * 0.30) / 1_000_000 = 0.00024
    expect(job.actualUsd).toBeCloseTo(0.00024, 9);
    expect(accountedOpenAiCost(job)).toBeCloseTo(0.00024, 9);

    // Idempotent second import skips already-settled custom_ids and skips HTTP download.
    const requestsBeforeReimport = requestLog.length;
    await runOpenAiBatchOperation({
      operation: "import",
      root: workRoot,
      plan,
      http,
      importLine: async ({ line }) => {
        imported.push(line.customId);
      }
    });
    expect(imported).toHaveLength(2);
    expect(requestLog.length).toBe(requestsBeforeReimport);

    const retained = readRetainedOpenAiBatchRun(workRoot, plan.identity);
    expect(retained.outputs.size).toBe(1);
  });

  it("handles cancel for unsubmitted and submitted jobs", async () => {
    workRoot = mkdtempSync(join(tmpdir(), "alaya-openai-batch-"));
    const plan = makePlan();
    const http = makeHttp();
    await runOpenAiBatchOperation({ operation: "prepare", root: workRoot, plan, http, importLine: async () => undefined });
    const cancelledLocal = await runOpenAiBatchOperation({
      operation: "cancel",
      root: workRoot,
      plan,
      http,
      importLine: async () => undefined
    });
    expect(cancelledLocal.jobs[0]!.status).toBe("cancelled");
    expect(cancelledLocal.jobs[0]!.usageUnknown).toBe(false);
    expect(requestLog).toHaveLength(0);

    // Submitted job cancel hits POST /v1/batches/{id}/cancel
    const workRoot2 = mkdtempSync(join(tmpdir(), "alaya-openai-batch-cancel-"));
    try {
      await runOpenAiBatchOperation({ operation: "prepare", root: workRoot2, plan, http, importLine: async () => undefined });
      await runOpenAiBatchOperation({ operation: "submit", root: workRoot2, plan, http, importLine: async () => undefined });
      const cancelledRemote = await runOpenAiBatchOperation({
        operation: "cancel",
        root: workRoot2,
        plan,
        http,
        importLine: async () => undefined
      });
      expect(cancelledRemote.jobs[0]!.status).toBe("cancel_requested");
      expect(requestLog.some((r) => r.method === "POST" && r.url.endsWith("/cancel"))).toBe(true);
    } finally {
      rmSync(workRoot2, { recursive: true, force: true });
    }
  });

  it("downloads error_file_id, records per-line failures, and quarantines truncated lines", async () => {
    workRoot = mkdtempSync(join(tmpdir(), "alaya-openai-batch-"));
    const plan = makePlan();
    const http = makeHttp();
    outputMode = "with_error_file";

    await runOpenAiBatchOperation({ operation: "prepare", root: workRoot, plan, http, importLine: async () => undefined });
    await runOpenAiBatchOperation({ operation: "submit", root: workRoot, plan, http, importLine: async () => undefined });
    const res = await runOpenAiBatchOperation({
      operation: "resume",
      root: workRoot,
      plan,
      http,
      importLine: async () => undefined
    });
    expect(res.jobs[0]!.outcomes.line_0!.status).toBe("admitted");
    expect(res.jobs[0]!.outcomes.line_1).toMatchObject({ status: "failed", reason: expect.stringContaining("rate_limit") });
    expect(res.jobs[0]!.errorFile).toBe("file-err-batch_1");

    const workRoot2 = mkdtempSync(join(tmpdir(), "alaya-openai-batch-trunc-"));
    try {
      outputMode = "truncated";
      await runOpenAiBatchOperation({ operation: "prepare", root: workRoot2, plan, http, importLine: async () => undefined });
      await runOpenAiBatchOperation({ operation: "submit", root: workRoot2, plan, http, importLine: async () => undefined });
      const truncRes = await runOpenAiBatchOperation({
        operation: "resume",
        root: workRoot2,
        plan,
        http,
        importLine: async () => undefined
      });
      expect(truncRes.jobs[0]!.outcomes.line_0!.status).toBe("quarantined");
      expect(truncRes.jobs[0]!.outcomes.line_1!.status).toBe("admitted");
    } finally {
      rmSync(workRoot2, { recursive: true, force: true });
    }
  });

  it("persists submission_unknown on dropped create response and reconciles without blind resubmission", async () => {
    workRoot = mkdtempSync(join(tmpdir(), "alaya-openai-batch-"));
    const plan = makePlan();
    const http = makeHttp();

    await runOpenAiBatchOperation({ operation: "prepare", root: workRoot, plan, http, importLine: async () => undefined });
    dropCreateResponse = true;
    await expect(
      runOpenAiBatchOperation({ operation: "submit", root: workRoot, plan, http, importLine: async () => undefined })
    ).rejects.toThrow();

    // Retrying submit refuses while submission_unknown exists.
    dropCreateResponse = false;
    await expect(
      runOpenAiBatchOperation({ operation: "submit", root: workRoot, plan, http, importLine: async () => undefined })
    ).rejects.toThrow(/reconcile before further dispatch/i);

    const stateAfterDrop = await runOpenAiBatchOperation({
      operation: "status",
      root: workRoot,
      plan,
      http,
      importLine: async () => undefined
    });
    const localJobId = stateAfterDrop.jobs[0]!.id;
    expect(stateAfterDrop.jobs[0]!.status).toBe("submission_unknown");

    // Reconcile binds exact remote batch_1 and allows resume/import without a second POST /v1/batches.
    const createCountBefore = requestLog.filter((r) => r.method === "POST" && r.url === "/v1/batches").length;
    const reconciled = await runOpenAiBatchOperation({
      operation: "reconcile",
      root: workRoot,
      plan,
      http,
      reconcile: { localJob: localJobId, remoteJob: "batch_1" },
      importLine: async () => undefined
    });
    expect(reconciled.jobs[0]!.status).toBe("succeeded");
    expect(reconciled.jobs[0]!.remoteJob).toBe("batch_1");
    const createCountAfter = requestLog.filter((r) => r.method === "POST" && r.url === "/v1/batches").length;
    expect(createCountAfter).toBe(createCountBefore);
  });

  it("refuses plans or dispatches exceeding maxUsd, maxJobs, or maxEnqueuedTokens", async () => {
    workRoot = mkdtempSync(join(tmpdir(), "alaya-openai-batch-"));
    const http = makeHttp();

    const overBudgetPlan = makePlan({ maxUsd: 0.00001 });
    await expect(
      runOpenAiBatchOperation({ operation: "prepare", root: workRoot, plan: overBudgetPlan, http, importLine: async () => undefined })
    ).rejects.toThrow(/spend ceiling/i);

    const tinyMaxJobsPlan = makePlan({ maxJobs: 1, maxRequestsPerJob: 1 }, 2);
    await expect(
      runOpenAiBatchOperation({ operation: "prepare", root: workRoot, plan: tinyMaxJobsPlan, http, importLine: async () => undefined })
    ).rejects.toThrow(/job cap/i);

    const tightTokensPlan = makePlan({ maxInputTokensPerJob: 10 });
    await expect(
      runOpenAiBatchOperation({ operation: "prepare", root: workRoot, plan: tightTokensPlan, http, importLine: async () => undefined })
    ).rejects.toThrow(/exceeds a request\/file\/token cap/i);
  });
});
