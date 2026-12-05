import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
const isolation = await (async () => {
  const { installProviderFreeBoundary } = await import("../../../../../../scripts/test-support/provider-free/provider-free-boundary.js");
  return installProviderFreeBoundary({ ownedTemporaryFixtures: true });
})();
process.env.NODE_ENV = "test";
process.env.ALAYA_ALLOW_PRIVATE_PROVIDER_URL = "true";

import { createServer } from "node:http";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AddressInfo } from "node:net";
import { AlayaError } from "@do-soul/alaya-protocol";
import { TEXT_MCP_CONSUMER_PAID_READINESS } from "../../../runs/recall-measurement/text-mcp-consumer/contract.js";
import { executeTextMcpConsumer } from "../../../runs/recall-measurement/text-mcp-consumer/execute.js";
import { buildOrdinaryRecallRequest, mapOrdinaryRecallScope } from "../../../runs/recall-measurement/ordinary/ordinary-entry-contract.js";
import { createOpenAiBatchHttp } from "../../../runs/openai-batch/http.js";
import { openAiBatchDigest } from "../../../runs/openai-batch/plan.js";
import { executeOfficialJudgeBatch, parseJudgeInputJsonl, prepareOfficialJudgeBatchWorkset } from "../../../runs/openai-batch/codecs/official-judge.js";
import {
  parseOpenAiLiveMcpItemsJsonl,
  runOpenAiLiveMcpCohort,
  summarizeLiveMcpEvents,
  type OpenAiLiveMcpItem
} from "../../../runs/openai-batch/live-mcp/runner.js";
import type { OpenAiLiveMcpSpendCap } from "../../../runs/openai-batch/live-mcp/openai-chat-port.js";
import { ordinaryIndexedSnapshot, simulateIndexedQueryPreparation } from "../recall-measurement/ordinary-indexed-snapshot.test-support.js";

const PROJECTS = ["Aster", "Birch", "Cedar", "Dock"] as const;
const SECRET_KEY = "sk-live-mcp-loopback";

let base: Awaited<ReturnType<typeof ordinaryIndexedSnapshot>>;
let preparation: ReturnType<typeof simulateIndexedQueryPreparation>;
let recallArgs: Record<string, unknown>;
let server: ReturnType<typeof createServer>;
let endpoint = "";
let workRoot = "";

let chatCalls = 0;
let inject429Once = false;
type ChatBody = {
  response_format?: { type: string; json_schema?: { strict: boolean; schema: object } };
  messages: Array<{ role: string; content: string; tool_call_id?: string; tool_calls?: unknown }>;
  tools?: { type: string; function: { name: string; parameters: object } }[];
  parallel_tool_calls?: boolean;
  tool_choice?: string;
};
let respondToChat: ((body: ChatBody) => { message: object; finish_reason: string }) | undefined;
const files = new Map<string, string>();
const batches = new Map<string, unknown>();

beforeAll(async () => {
  preparation = simulateIndexedQueryPreparation();
  base = await ordinaryIndexedSnapshot(PROJECTS.map((name) => `Project ${name} was mentioned.`));
  const mapped = mapOrdinaryRecallScope(base.config.authorized_scopes);
  if (mapped.status !== "mapped") throw new Error(mapped.reason);
  recallArgs = buildOrdinaryRecallRequest({
    query: base.queries[0]!.original_query,
    scope_class: mapped.scope_class,
    source_observed_at: base.config.interpretation_clock
  }) as Record<string, unknown>;

  server = createServer(async (req, res) => {
    const chunks: Buffer[] = [];
    for await (const c of req) chunks.push(Buffer.isBuffer(c) ? c : Buffer.from(c));
    const bodyText = Buffer.concat(chunks).toString("utf8");
    const url = req.url ?? "";
    const method = req.method ?? "GET";

    if (method === "POST" && url === "/v1/chat/completions") {
      chatCalls += 1;
      if (inject429Once) {
        inject429Once = false;
        res.writeHead(429, { "content-type": "application/json", "retry-after": "0" });
        res.end(JSON.stringify({ error: { message: "rate limited" } }));
        return;
      }
      const parsed = JSON.parse(bodyText) as ChatBody;
      if (parsed.tool_choice !== undefined && (!Array.isArray(parsed.tools) || parsed.tools.length === 0)) {
        res.writeHead(400, { "content-type": "application/json", connection: "close" });
        res.end(JSON.stringify({ error: { message: "Invalid value for 'tool_choice': 'tool_choice' is only allowed when 'tools' are specified." } }));
        return;
      }
      const userPrompt = parsed.messages.find((m) => m.role === "user")?.content ?? "";
      const hasMcpCall = userPrompt.includes("mcp_response_state: received");
      const action = hasMcpCall
        ? { action: "answer", text: "Project Aster was mentioned." }
        : { action: "read", tool: "soul.recall", arguments: recallArgs };
      const choice = respondToChat?.(parsed) ??
        { message: { role: "assistant", content: JSON.stringify(action) }, finish_reason: "stop" };
      res.writeHead(200, { "content-type": "application/json", connection: "close" });
      res.end(
        JSON.stringify({
          id: `cmpl_${chatCalls}`,
          object: "chat.completion",
          choices: [{ index: 0, ...choice }],
          usage: {
            prompt_tokens: 500,
            completion_tokens: 40,
            total_tokens: 540,
            prompt_tokens_details: { cached_tokens: hasMcpCall ? 300 : 0 }
          }
        })
      );
      return;
    }

    // Minimal Batch endpoints for piping Track 2 answered.jsonl into Codec C
    if (method === "POST" && url === "/v1/files") {
      const m = bodyText.match(/name="file"[^\r\n]*\r\nContent-Type:[^\r\n]*\r\n\r\n([\s\S]*?)\r\n--/u);
      files.set("file-in-1", m?.[1] ?? "");
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ id: "file-in-1" }));
      return;
    }
    if (method === "POST" && url === "/v1/batches") {
      const parsed = JSON.parse(bodyText) as { input_file_id: string; endpoint: string; metadata: Record<string, string> };
      const inLines = (files.get(parsed.input_file_id) ?? "").trim().split("\n").filter(Boolean);
      const outLines = inLines.map((raw, idx) => {
        const line = JSON.parse(raw) as { custom_id: string };
        return JSON.stringify({
          id: `r_${idx}`,
          custom_id: line.custom_id,
          response: {
            status_code: 200,
            body: {
              choices: [{ index: 0, message: { role: "assistant", content: "yes" }, finish_reason: "stop" }],
              usage: { prompt_tokens: 80, completion_tokens: 2, total_tokens: 82 }
            }
          },
          error: null
        });
      });
      files.set("file-out-1", outLines.join("\n") + "\n");
      const batch = { id: "batch_judge_1", input_file_id: parsed.input_file_id, endpoint: parsed.endpoint, status: "completed", metadata: parsed.metadata, output_file_id: "file-out-1" };
      batches.set(batch.id, batch);
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify(batch));
      return;
    }
    const g = url.match(/^\/v1\/batches\/([^/]+)$/u);
    if (method === "GET" && g) {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify(batches.get(decodeURIComponent(g[1]!))));
      return;
    }
    const f = url.match(/^\/v1\/files\/([^/]+)\/content$/u);
    if (method === "GET" && f) {
      res.writeHead(200, { "content-type": "application/jsonl" });
      res.end(files.get(decodeURIComponent(f[1]!)) ?? "");
      return;
    }

    res.writeHead(404);
    res.end();
  });

  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
  endpoint = `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1`;
}, 120_000);

afterAll(() => {
  preparation?.mockRestore();
  server.closeAllConnections();
  server.close();
  if (base !== undefined) rmSync(base.root, { recursive: true, force: true });
  isolation.restore();
  expect(isolation.violations).toEqual([]);
});

afterEach(() => {
  chatCalls = 0;
  inject429Once = false;
  respondToChat = undefined;
  files.clear();
  batches.clear();
  if (workRoot) {
    rmSync(workRoot, { recursive: true, force: true });
    workRoot = "";
  }
});

describe("OpenAI Live MCP Runner for Track 2", () => {
  it("preserves TEXT_MCP_CONSUMER_PAID_READINESS untouched", async () => {
    expect(TEXT_MCP_CONSUMER_PAID_READINESS.status).toBe("blocked_without_separate_grant");
    await expect(
      executeTextMcpConsumer({
        config: base.config,
        root: join(base.root, "blocked-remote"),
        query: { query_key: base.queries[0]!.query_key, original_query: base.queries[0]!.original_query },
        host_issued_initial_recall: false,
        model_kind: "remote",
        ceilings: { max_model_turns: 2, max_tool_calls: 2, max_input_bytes: 500_000, max_output_bytes: 64_000, wall_ms: 30_000 }
      })
    ).rejects.toThrow(/blocked_without_separate_grant/);
  });

  it("runs text-mcp-consumer with 429 backoff, resumes checkpoint.jsonl, enforces maxUsd, and pipes to Codec C", async () => {
    workRoot = mkdtempSync(join(tmpdir(), "alaya-live-mcp-"));
    const items: OpenAiLiveMcpItem[] = [
      {
        question_id: "q_plain",
        question_type: "single-session-user",
        is_abstention: false,
        question: base.queries[0]!.original_query,
        question_date: "2023/08/01",
        gold_answer: "Aster",
        config: base.config,
        caller_capability_profile: "plain_query",
        host_issued_initial_recall: false,
        ceilings: { max_model_turns: 4, max_tool_calls: 2, max_input_bytes: 1_500_000, max_output_bytes: 64_000, wall_ms: 60_000 },
        cohort: "track2"
      },
      {
        question_id: "q_coords",
        question_type: "single-session-user",
        is_abstention: false,
        question: base.queries[0]!.original_query,
        question_date: "2023/08/01",
        gold_answer: "Aster",
        config: base.config,
        caller_capability_profile: "caller_coordinates",
        host_issued_initial_recall: false,
        ceilings: { max_model_turns: 4, max_tool_calls: 2, max_input_bytes: 1_500_000, max_output_bytes: 64_000, wall_ms: 60_000 },
        cohort: "track2"
      }
    ];

    const spendCap: OpenAiLiveMcpSpendCap = {
      model: "gpt-4o-mini",
      endpoint,
      maxUsd: 1.0,
      inputUsdPerMillion: 0.15,
      cachedInputUsdPerMillion: 0.075,
      outputUsdPerMillion: 0.6,
      maxOutputTokens: 256,
      requestTimeoutMs: 5_000,
      maxRetries: 3,
      retryBaseMs: 5
    };

    // Run first item with 429 injection -> backoff retry succeeds.
    inject429Once = true;
    const firstRun = await runOpenAiLiveMcpCohort({
      items: items.slice(0, 1),
      workRoot,
      spendCap,
      apiKey: SECRET_KEY
    });
    expect(firstRun.rows).toHaveLength(1);
    expect(firstRun.rows[0]!.status).toBe("answered");
    expect(firstRun.rows[0]!.mcp_dispatches).toBe(1);
    expect(firstRun.rows[0]!.soul_recall_calls).toBe(1);
    expect(firstRun.rows[0]!.public_errors).toBe(0);
    expect(firstRun.rows[0]!.ranked_results_gt0).toBe(1);
    expect(firstRun.rows[0]!.prompt_tokens).toBe(1000);
    expect(firstRun.rows[0]!.cached_tokens).toBe(300);
    expect(firstRun.rows[0]!.completion_tokens).toBe(80);
    expect(chatCalls).toBe(3); // 1x 429 + 2x 200

    // Reject non-ISO recall_dispatch_defaults.source_observed_at at $0 parse time before any API call.
    expect(() =>
      parseOpenAiLiveMcpItemsJsonl(
        JSON.stringify({
          ...items[0],
          recall_dispatch_defaults: { result_kind_view: "source_only", source_observed_at: "2023/05/30 (Tue) 21:36" }
        })
      )
    ).toThrow();

    // Resume with both items -> first item is skipped from checkpoint, only second item calls model.
    const callsBeforeResume = chatCalls;
    const resumed = await runOpenAiLiveMcpCohort({
      items,
      workRoot,
      spendCap,
      apiKey: SECRET_KEY
    });
    expect(resumed.rows).toHaveLength(2);
    expect(chatCalls - callsBeforeResume).toBe(2);

    // Pipe Track 2 answered.jsonl directly into Codec C (official-judge Batch).
    const judgeRoot = join(workRoot, "judge");
    const judgeRows = parseJudgeInputJsonl(readFileSync(resumed.answeredPath, "utf8"));
    const judgeWorkset = prepareOfficialJudgeBatchWorkset({
      rows: judgeRows,
      limits: {
        maxJobs: 2,
        maxRequestsPerJob: 10,
        maxFileBytes: 1_000_000,
        maxInputTokensPerJob: 100_000,
        maxEnqueuedTokens: 100_000,
        maxOutputTokens: 16,
        maxUsd: 1.0,
        inputUsdPerMillion: 1.25,
        outputUsdPerMillion: 5.0,
        deadlineMs: 60_000,
        requestTimeoutMs: 5_000,
        maxPolls: 3
      }
    });
    const http = createOpenAiBatchHttp({ apiKey: SECRET_KEY, endpoint, timeoutMs: 5_000 });
    await executeOfficialJudgeBatch({ operation: "prepare", workRoot: judgeRoot, workset: judgeWorkset, http });
    await executeOfficialJudgeBatch({ operation: "submit", workRoot: judgeRoot, workset: judgeWorkset, http });
    const judged = await executeOfficialJudgeBatch({ operation: "resume", workRoot: judgeRoot, workset: judgeWorkset, http });
    expect(judged.summary.overall.qa_correct).toBe(2);
    expect(judged.summary.overall.qa_accuracy).toBe(1);

    // Tight maxUsd stops cleanly without exceeding cap.
    const tightRoot = mkdtempSync(join(tmpdir(), "alaya-live-mcp-cap-"));
    try {
      const capped = await runOpenAiLiveMcpCohort({
        items,
        workRoot: tightRoot,
        spendCap: { ...spendCap, maxUsd: 0.00001 },
        apiKey: SECRET_KEY
      });
      expect(capped.budgetStopped).toBe(true);
      expect(capped.rows).toHaveLength(0);
    } finally {
      rmSync(tightRoot, { recursive: true, force: true });
    }
  }, 120_000);

  it("summarizes both full and compact soul.recall events and accepts callable_read_only + response_view: compact on OpenAiLiveMcpItemSchema", () => {
    const parsedItems = parseOpenAiLiveMcpItemsJsonl(
      JSON.stringify({
        question_id: "q_compact_item",
        question_type: "single-session-user",
        question: base.queries[0]!.original_query,
        config: base.config,
        tool_catalog_view: "callable_read_only",
        recall_dispatch_defaults: {
          result_kind_view: "source_only",
          response_view: "compact"
        }
      })
    );
    expect(parsedItems[0]!.tool_catalog_view).toBe("callable_read_only");
    expect(parsedItems[0]!.recall_dispatch_defaults?.response_view).toBe("compact");

    const events = [
      {
        kind: "host_setup",
        tool: "soul.recall",
        arguments: { query: "q1" },
        response_state: "received",
        envelope: {
          structuredContent: {
            ok: true,
            tool_name: "soul.recall",
            output: {
              delivery_id: "d1",
              total_count: 1,
              index: { entries: [{}] },
              results: [{ content_preview: "full result" }],
              member_index: [{ label: "R02" }, { label: "R03" }]
            }
          }
        }
      },
      {
        kind: "mcp_call",
        tool: "soul.recall",
        arguments: { query: "q1", continuation: { cursor: "c1" }, response_view: "compact" },
        response_state: "received",
        envelope: {
          structuredContent: {
            ok: true,
            tool_name: "soul.recall",
            output: {
              response_view: "compact",
              delivery_id: "d2",
              total_count: 1,
              results: [{ rank: 1, text: "compact result" }],
              member_index: [{ label: "R04" }]
            }
          }
        }
      },
      {
        kind: "mcp_call",
        tool: "soul.open_pointer",
        arguments: { source_target: {} },
        response_state: "public_error",
        envelope: { isError: true, content: [{ type: "text", text: "error" }] }
      }
    ];

    expect(summarizeLiveMcpEvents(events)).toEqual({
      soul_recall_calls: 2,
      open_pointer_calls: 1,
      payload_continuation_calls: 0,
      public_errors: 1,
      ranked_results_gt0: 2,
      member_index_entries: 3,
      coordinates_supplied: 0
    });

    const withPayloadContinuation = [
      ...events,
      {
        kind: "mcp_call",
        tool: "soul.recall",
        arguments: {
          query: "q1",
          continuation: { cursor: "c2" },
          payload_continuation: {
            schema_version: 1,
            purpose: "payload_expansion",
            source_target: {
              root_kind: "source_record",
              root_id: "r1",
              source_version: "1",
              content_digest: `sha256:${"a".repeat(64)}`
            },
            start_offset: 64
          },
          response_view: "compact"
        },
        response_state: "received",
        envelope: {
          structuredContent: {
            ok: true,
            tool_name: "soul.recall",
            output: {
              response_view: "compact",
              delivery_id: "d3",
              total_count: 1,
              results: [{ rank: 1, text: "continued bytes" }]
            }
          }
        }
      }
    ];
    expect(summarizeLiveMcpEvents(withPayloadContinuation)).toEqual({
      soul_recall_calls: 3,
      open_pointer_calls: 1,
      payload_continuation_calls: 1,
      public_errors: 1,
      ranked_results_gt0: 3,
      member_index_entries: 3,
      coordinates_supplied: 0
    });
  });

  it("reuses checkpoint rows when surface variant matches and throws CONFLICT when tool_catalog_view or response_view mismatches", async () => {
    workRoot = mkdtempSync(join(tmpdir(), "alaya-live-mcp-variant-"));
    const spendCap: OpenAiLiveMcpSpendCap = {
      model: "gpt-4o-mini",
      endpoint,
      maxUsd: 1.0,
      inputUsdPerMillion: 0.15,
      cachedInputUsdPerMillion: 0.075,
      outputUsdPerMillion: 0.6,
      maxOutputTokens: 256,
      requestTimeoutMs: 5_000,
      maxRetries: 1,
      retryBaseMs: 5
    };
    const compactItem: OpenAiLiveMcpItem = {
      question_id: "q_var",
      question_type: "single-session-user",
      is_abstention: false,
      question: base.queries[0]!.original_query,
      question_date: "2023/08/01",
      gold_answer: "Aster",
      config: base.config,
      caller_capability_profile: "plain_query",
      tool_catalog_view: "callable_read_only",
      host_issued_initial_recall: false,
      ceilings: { max_model_turns: 4, max_tool_calls: 2, max_input_bytes: 1_500_000, max_output_bytes: 64_000, wall_ms: 60_000 },
      recall_dispatch_defaults: { result_kind_view: "source_only", response_view: "compact" }
    };

    const initial = await runOpenAiLiveMcpCohort({
      items: [compactItem],
      workRoot,
      spendCap,
      apiKey: SECRET_KEY
    });
    expect(initial.rows).toHaveLength(1);
    expect(initial.rows[0]!.tool_catalog_view).toBe("callable_read_only");
    expect(initial.rows[0]!.response_view).toBe("compact");

    // Same variant resumes cleanly with zero extra model calls.
    const callsBeforeSameResume = chatCalls;
    const sameResume = await runOpenAiLiveMcpCohort({
      items: [compactItem],
      workRoot,
      spendCap,
      apiKey: SECRET_KEY
    });
    expect(sameResume.rows).toHaveLength(1);
    expect(chatCalls).toBe(callsBeforeSameResume);

    // Changing tool_catalog_view throws CONFLICT.
    await expect(
      runOpenAiLiveMcpCohort({
        items: [{ ...compactItem, tool_catalog_view: "full" }],
        workRoot,
        spendCap,
        apiKey: SECRET_KEY
      })
    ).rejects.toMatchObject({ code: "CONFLICT" } satisfies Partial<AlayaError>);

    // Changing response_view throws CONFLICT.
    await expect(
      runOpenAiLiveMcpCohort({
        items: [{ ...compactItem, recall_dispatch_defaults: { result_kind_view: "source_only", response_view: "full" } }],
        workRoot,
        spendCap,
        apiKey: SECRET_KEY
      })
    ).rejects.toMatchObject({ code: "CONFLICT" } satisfies Partial<AlayaError>);

    // Legacy checkpoint omitting variant fields is treated as ("full", "full").
    const legacyRoot = mkdtempSync(join(tmpdir(), "alaya-live-mcp-legacy-"));
    try {
      const legacyRow = { ...initial.rows[0]! };
      delete (legacyRow as { tool_catalog_view?: unknown }).tool_catalog_view;
      delete (legacyRow as { response_view?: unknown }).response_view;
      writeFileSync(join(legacyRoot, "checkpoint.jsonl"), `${JSON.stringify(legacyRow)}\n`, "utf8");

      const legacyFullItem: OpenAiLiveMcpItem = {
        ...compactItem,
        tool_catalog_view: undefined,
        recall_dispatch_defaults: { result_kind_view: "source_only" }
      };
      const legacyOk = await runOpenAiLiveMcpCohort({
        items: [legacyFullItem],
        workRoot: legacyRoot,
        spendCap,
        apiKey: SECRET_KEY
      });
      expect(legacyOk.rows).toHaveLength(1);

      await expect(
        runOpenAiLiveMcpCohort({
          items: [compactItem],
          workRoot: legacyRoot,
          spendCap,
          apiKey: SECRET_KEY
        })
      ).rejects.toMatchObject({ code: "CONFLICT" } satisfies Partial<AlayaError>);
    } finally {
      rmSync(legacyRoot, { recursive: true, force: true });
    }
  }, 120_000);

  it("runs passage with strict JSON and native tool calls over HTTP, isolating checkpoint arms", async () => {
    workRoot = mkdtempSync(join(tmpdir(), "alaya-live-mcp-passage-"));
    const bodies: ChatBody[] = [];
    const query = base.queries[0]!.original_query;
    const nativeCall = { id: "loopback_recall", type: "function",
      function: { name: "soul_recall", arguments: JSON.stringify({ query, response_view: "full" }) } };
    respondToChat = body => {
      bodies.push(body);
      const user = body.messages.find(message => message.role === "user")!.content;
      if (body.response_format?.type === "json_schema") {
        const action = user.includes("PASSAGE PAGE v1")
          ? { action: "answer", tool: null, recall_arguments: null, open_pointer_arguments: null, answer_text: "Aster." }
          : { action: "read", tool: "soul.recall", open_pointer_arguments: null, answer_text: null,
            recall_arguments: { query, continuation: null, max_results: null, since: null, until: null, response_view: "full" } };
        return { message: { role: "assistant", content: JSON.stringify(action) }, finish_reason: "stop" };
      }
      return body.messages.some(message => message.role === "tool")
        ? { message: { role: "assistant", content: "Aster." }, finish_reason: "stop" }
        : { message: { role: "assistant", content: null, tool_calls: [nativeCall] }, finish_reason: "tool_calls" };
    };
    const items = parseOpenAiLiveMcpItemsJsonl(["strict_json_schema", "native_tools"].map(action_protocol => JSON.stringify({
      question_id: "shared-question", question_type: "PRIVATE_TYPE", category: 19, gold_answer: "PRIVATE_GOLD",
      question: query, question_date: "2025-01-02", config: base.config, tool_catalog_view: "callable_read_only",
      response_view: "passage", pin_response_view: true, action_protocol, arm_id: action_protocol,
      ceilings: { max_model_turns: 2, max_tool_calls: 1, max_input_bytes: 100_000, max_output_bytes: 8_000, wall_ms: 30_000 }
    })).join("\n"));
    const spendCap: OpenAiLiveMcpSpendCap = { model: "gpt-4o-mini", endpoint, maxUsd: 1,
      inputUsdPerMillion: 0.15, outputUsdPerMillion: 0.6, maxOutputTokens: 256,
      requestTimeoutMs: 5_000, maxRetries: 0, retryBaseMs: 5 };
    const run = { items, workRoot, spendCap, apiKey: SECRET_KEY };
    const result = await runOpenAiLiveMcpCohort(run);
    expect(result.rows).toMatchObject(items.map(item => ({
      status: "answered", arm_id: item.arm_id, response_view: "passage", action_protocol: item.action_protocol,
      consumer_model_calls: 2, soul_recall_calls: 1, ranked_results_gt0: 1, prompt_tokens: 1_000,
      model_answer: "Aster."
    })));
    expect(bodies).toHaveLength(4);
    expect(bodies[0]!.response_format).toMatchObject({ type: "json_schema",
      json_schema: { strict: true, schema: { type: "object", additionalProperties: false } } });
    expect(bodies[1]!.messages.at(-1)!.content).toContain("mcp_envelope:\n[PASSAGE PAGE v1");
    expect(bodies[2]).toMatchObject({ parallel_tool_calls: false, tools: [
      { type: "function", function: { name: "soul_recall" } },
      { type: "function", function: { name: "soul_open_pointer" } }
    ] });
    expect(bodies[2]!.response_format).toBeUndefined();
    expect(bodies[2]!.tool_choice).toBeUndefined();
    expect(bodies[3]!.tool_choice).toBeUndefined();
    expect(bodies[3]!.tools).toBeUndefined();
    expect(bodies[3]!.parallel_tool_calls).toBeUndefined();
    expect(bodies[3]!.messages.slice(-2)).toMatchObject([
      { role: "assistant", content: null, tool_calls: [nativeCall] },
      { role: "tool", tool_call_id: nativeCall.id, content: expect.stringContaining("[PASSAGE PAGE v1") }
    ]);
    expect(JSON.stringify(bodies)).not.toMatch(/PRIVATE_TYPE|PRIVATE_GOLD/u);
    for (const item of items) {
      const dir = join(workRoot, "sessions", openAiBatchDigest(`${item.arm_id}:${item.question_id}`).slice(0, 24));
      const artifact = JSON.parse(readFileSync(join(dir, "synthesis-input.json"), "utf8"));
      expect(artifact).toMatchObject({ metrics: { recall_calls: 1, bound_text_recall_bytes: expect.any(Number) } });
      expect(artifact.metrics.bound_text_recall_bytes).toBeGreaterThan(0);
      expect(JSON.stringify(artifact)).not.toMatch(/PRIVATE_TYPE|PRIVATE_GOLD|gold_answer|question_type/u);
    }
    await runOpenAiLiveMcpCohort(run);
    expect(bodies).toHaveLength(4);
    for (const update of [{ action_protocol: "native_tools" }, { response_view: "compact" }] as const) {
      await expect(runOpenAiLiveMcpCohort({ ...run, items: [{ ...items[0]!, ...update }] }))
        .rejects.toMatchObject({ code: "CONFLICT" });
    }
  }, 120_000);

  it.each([
    { refusal: "I cannot assist", reason: "model_refusal" },
    { refusal: undefined, reason: "missing_native_answer_content" }
  ])("checkpoints a native stop with null content as $reason over HTTP", async ({ refusal, reason }) => {
    workRoot = mkdtempSync(join(tmpdir(), "alaya-live-mcp-native-stop-"));
    respondToChat = () => ({
      message: { role: "assistant", content: null, refusal },
      finish_reason: "stop"
    });
    const items = parseOpenAiLiveMcpItemsJsonl(JSON.stringify({
      question_id: "native-stop", question_type: "single-session-user", gold_answer: "Aster",
      question: base.queries[0]!.original_query, question_date: "2025-01-02", config: base.config,
      action_protocol: "native_tools", tool_catalog_view: "callable_read_only",
      ceilings: { max_model_turns: 2, max_tool_calls: 1, max_input_bytes: 100_000, max_output_bytes: 8_000, wall_ms: 30_000 }
    }));
    const spendCap: OpenAiLiveMcpSpendCap = { model: "gpt-4o-mini", endpoint, maxUsd: 1,
      inputUsdPerMillion: 0.15, outputUsdPerMillion: 0.6, maxOutputTokens: 256,
      requestTimeoutMs: 5_000, maxRetries: 0, retryBaseMs: 5 };
    const result = await runOpenAiLiveMcpCohort({ items, workRoot, spendCap, apiKey: SECRET_KEY });
    const expected = { status: "incomplete", terminal: { outcome: "invalid_action", reason },
      consumer_model_calls: 1, mcp_dispatches: 0 };
    expect(result.rows).toMatchObject([expected]);
    expect(JSON.parse(readFileSync(join(workRoot, "checkpoint.jsonl"), "utf8"))).toMatchObject(expected);
    expect(chatCalls).toBe(1);
  });

  it("counts ranked passage items and derivative directory entries in live telemetry", () => {
    const telemetry = summarizeLiveMcpEvents([{
      kind: "mcp_call", tool: "soul.recall", response_state: "received", arguments: { response_view: "passage" },
      envelope: { structuredContent: { ok: true, tool_name: "soul.recall",
        output: { response_view: "passage", items: [{ kind: "source_passage" }], directory: [{}, {}] } } }
    }]);
    expect(telemetry).toMatchObject({ soul_recall_calls: 1, ranked_results_gt0: 1, member_index_entries: 2 });
  });
});
