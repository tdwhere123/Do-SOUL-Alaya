import { createServer } from "node:http";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AddressInfo } from "node:net";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { runOpenAiBatchCommand } from "../../../cli/openai-batch/command.js";
import { SOURCE_STATEMENTS_PROMPT } from "@do-soul/alaya-soul";
import type { LongMemEvalQuestion } from "../../../datasets/longmemeval/ingestion/dataset.js";
import type { LocomoSample } from "../../../datasets/locomo/dataset.js";
import type { OpenAiBatchLimits } from "../../../runs/openai-batch/contract.js";
import { createOpenAiBatchHttp } from "../../../runs/openai-batch/http.js";
import {
  buildSourceStatementsChunkJsonSchema,
  executeSourceStatementsBatch,
  locomoSourceOccurrences,
  longMemEvalSourceOccurrences,
  prepareSourceStatementsBatchWorkset,
  readSourceStatementsSessionReceipt
} from "../../../runs/openai-batch/codecs/source-statements.js";
import {
  executeSingleRoundQaBatch,
  formatSingleRoundRecallContext,
  parseSingleRoundDeliveryJsonl,
  prepareSingleRoundQaBatchWorkset,
  type SingleRoundDeliveryRow
} from "../../../runs/openai-batch/codecs/single-round-qa.js";
import {
  executeOfficialJudgeBatch,
  prepareOfficialJudgeBatchWorkset,
  type JudgeInputRow
} from "../../../runs/openai-batch/codecs/official-judge.js";
import { ANSWER_SYSTEM_UNIVERSAL, buildJudgePrompt, scoreQaQuestion } from "../../../runs/qa/qa-harness.js";

const SECRET_KEY = "sk-codecs-loopback-test";

let baseUrl = "";
let server: ReturnType<typeof createServer>;
let workRoot = "";

const files = new Map<string, string>();
const batches = new Map<string, { id: string; input_file_id: string; endpoint: string; status: string; metadata: Record<string, string>; output_file_id?: string }>();
let fileSeq = 0;
let batchSeq = 0;
let responder: (reqBody: { custom_id: string; body: { model: string; messages: Array<{ role: string; content: string }> } }) => string = () => "";

function extractMultipart(raw: string): string {
  const m = raw.match(/name="file"[^\r\n]*\r\nContent-Type:[^\r\n]*\r\n\r\n([\s\S]*?)\r\n--/u);
  return m?.[1] ?? "";
}

beforeAll(async () => {
  server = createServer(async (req, res) => {
    const chunks: Buffer[] = [];
    for await (const c of req) chunks.push(Buffer.isBuffer(c) ? c : Buffer.from(c));
    const bodyText = Buffer.concat(chunks).toString("utf8");
    const url = req.url ?? "";
    const method = req.method ?? "GET";

    if (method === "POST" && url === "/v1/files") {
      const id = `file-in-${++fileSeq}`;
      files.set(id, extractMultipart(bodyText));
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ id }));
      return;
    }
    if (method === "POST" && url === "/v1/batches") {
      const parsed = JSON.parse(bodyText) as { input_file_id: string; endpoint: string; metadata: Record<string, string> };
      const id = `batch_${++batchSeq}`;
      const batch = { id, input_file_id: parsed.input_file_id, endpoint: parsed.endpoint, status: "completed", metadata: parsed.metadata, output_file_id: `file-out-${id}` };
      const inLines = (files.get(parsed.input_file_id) ?? "").trim().split("\n").filter(Boolean);
      const outLines = inLines.map((rawLine, idx) => {
        const line = JSON.parse(rawLine) as { custom_id: string; body: { model: string; max_completion_tokens?: number; messages: Array<{ role: string; content: string }> } };
        const content = responder(line);
        const completionTokens = Math.min(30, line.body.max_completion_tokens ?? 30);
        return JSON.stringify({
          id: `req_${idx}`,
          custom_id: line.custom_id,
          response: {
            status_code: 200,
            body: {
              choices: [{ index: 0, message: { role: "assistant", content }, finish_reason: "stop" }],
              usage: { prompt_tokens: 120, completion_tokens: completionTokens, total_tokens: 120 + completionTokens, prompt_tokens_details: { cached_tokens: 40 } }
            }
          },
          error: null
        });
      });
      files.set(batch.output_file_id, outLines.join("\n") + "\n");
      batches.set(id, batch);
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
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1`;
});

afterAll(() => {
  server.closeAllConnections();
  server.close();
});

afterEach(() => {
  files.clear();
  batches.clear();
  fileSeq = 0;
  batchSeq = 0;
  if (workRoot) {
    rmSync(workRoot, { recursive: true, force: true });
    workRoot = "";
  }
});

const LIMITS_MINI: OpenAiBatchLimits = {
  maxJobs: 4,
  maxRequestsPerJob: 50,
  maxFileBytes: 4_000_000,
  maxInputTokensPerJob: 1_000_000,
  maxEnqueuedTokens: 1_000_000,
  maxOutputTokens: 512,
  maxUsd: 5.0,
  inputUsdPerMillion: 0.075,
  outputUsdPerMillion: 0.3,
  cachedInputUsdPerMillion: 0.0375,
  deadlineMs: 60_000,
  requestTimeoutMs: 5_000,
  maxPolls: 5
};

describe("OpenAI Batch 3-Workload Codecs", () => {
  it("Codec A deduplicates identical LongMemEval sessions, handles LoCoMo, preserves session-map.jsonl, and writes validated receipts", async () => {
    workRoot = mkdtempSync(join(tmpdir(), "alaya-codec-a-"));
    const sharedTurns = [
      { role: "user", content: "I adopted a golden retriever named Sunny." },
      { role: "assistant", content: "Congrats on adopting Sunny!" }
    ];
    const lmeQuestions: LongMemEvalQuestion[] = [
      {
        question_id: "q1",
        question_type: "single-session-user",
        question: "What dog did I adopt?",
        answer: "A golden retriever named Sunny.",
        question_date: "2023/05/10 (Wed) 10:00",
        haystack_session_ids: ["s_shared"],
        haystack_dates: ["2023/05/01 (Mon) 09:00"],
        haystack_sessions: [sharedTurns],
        answer_session_ids: ["s_shared"]
      },
      {
        question_id: "q2",
        question_type: "single-session-user",
        question: "What is my dog's name?",
        answer: "Sunny.",
        question_date: "2023/05/11 (Thu) 10:00",
        haystack_session_ids: ["s_shared_dup"],
        haystack_dates: ["2023/05/01 (Mon) 09:00"],
        haystack_sessions: [sharedTurns],
        answer_session_ids: ["s_shared_dup"]
      }
    ];
    const locomoSamples: LocomoSample[] = [
      {
        sample_id: "conv_1",
        conversation: {
          speaker_a: "Alice",
          speaker_b: "Bob",
          session_1_date_time: "12:00 pm on 1 June, 2023",
          session_1: [{ speaker: "Alice", dia_id: "D1:1", text: "I love hiking in Yosemite." }]
        },
        qa: [{ question: "Where does Alice love hiking?", answer: "Yosemite", evidence: ["D1:1"], category: 1 }]
      }
    ];

    const occurrences = [...longMemEvalSourceOccurrences(lmeQuestions), ...locomoSourceOccurrences(locomoSamples)];
    expect(occurrences).toHaveLength(3);

    const workset = prepareSourceStatementsBatchWorkset({ occurrences, limits: LIMITS_MINI });
    // Two identical LongMemEval sessions deduplicated to 1 + 1 LoCoMo session = 2 unique chunks.
    expect(workset.plan.lines).toHaveLength(2);
    expect(workset.sessionMap).toHaveLength(3);
    expect(workset.sessionMap[0]!.session_id).toBe(workset.sessionMap[1]!.session_id);
    for (const line of workset.plan.lines) {
      expect(line.body.model).toBe("gpt-4o-mini");
      expect(line.body.messages[0]!.content).toBe(SOURCE_STATEMENTS_PROMPT);
      expect(line.body.response_format).toMatchObject({
        type: "json_schema",
        json_schema: { name: "source_statements_v1", strict: true }
      });
    }
    const sampleChunk = [...workset.chunksByCustomId.values()].find((c) => c.source.messages.length === 2)!;
    expect(buildSourceStatementsChunkJsonSchema(sampleChunk.source)).toMatchObject({
      type: "object",
      required: ["messages"],
      properties: {
        messages: {
          type: "array",
          items: {
            properties: {
              message_id: { enum: sampleChunk.source.messages.map((m) => m.message_id) }
            }
          }
        }
      }
    });

    responder = (reqLine) => {
      const parsed = JSON.parse(reqLine.body.messages[1]!.content) as { messages: Array<{ message_id: string; text: string }> };
      return JSON.stringify({
        messages: parsed.messages.map((m) => ({
          message_id: m.message_id,
          statements: [{ text: m.text, relation: "personal experience" }]
        }))
      });
    };

    const http = createOpenAiBatchHttp({ apiKey: SECRET_KEY, endpoint: baseUrl, timeoutMs: 5_000 });
    await executeSourceStatementsBatch({ operation: "prepare", workRoot, workset, http });
    await executeSourceStatementsBatch({ operation: "submit", workRoot, workset, http });
    const res = await executeSourceStatementsBatch({ operation: "resume", workRoot, workset, http });

    expect(existsSync(res.sessionMapPath)).toBe(true);
    const mapRows = readFileSync(res.sessionMapPath, "utf8").trim().split("\n").map((l) => JSON.parse(l) as { session_id: string });
    expect(mapRows).toHaveLength(3);
    for (const row of mapRows) {
      const receipt = readSourceStatementsSessionReceipt(workRoot, row.session_id);
      expect(receipt?.status).toBe("complete");
    }
  });

  it("Codec B emits byte-identical prompts to scoreQaQuestion across all questionTypes and pipes answered rows into Codec C", async () => {
    workRoot = mkdtempSync(join(tmpdir(), "alaya-codec-bc-"));
    const rows: SingleRoundDeliveryRow[] = [
      {
        question_id: "q_pref",
        question_type: "single-session-preference",
        is_abstention: false,
        question: "Suggest a movie for me.",
        question_date: "2023/08/01",
        gold_answer: "Recommend sci-fi films with strong world-building.",
        delivered: [{ objectId: "m1", content: "User loves Dune and Blade Runner.", eventDate: "2023/07/01", sourceRank: 1 }],
        member_index: [{ label: "R02", date: "2023/07/02", line: "User prefers slow-burn sci-fi over comedies." }],
        cohort: "lme"
      },
      {
        question_id: "q_temp",
        question_type: "temporal-reasoning",
        is_abstention: false,
        question: "How many days since I visited Paris?",
        question_date: "2023/08/10",
        gold_answer: "9 days",
        delivered: [{ objectId: "m2", content: "User visited Paris.", eventDate: "2023/08/01", sourceRank: 1 }],
        cohort: "lme"
      },
      {
        question_id: "q_multi",
        question_type: "multi-session",
        is_abstention: false,
        question: "How many marathons did I run?",
        question_date: "2023/08/10",
        gold_answer: "2",
        delivered: [{ objectId: "m3", content: "Boston and Chicago marathons.", sourceRank: 1 }],
        cohort: "lme"
      },
      {
        question_id: "q_ku",
        question_type: "knowledge-update",
        is_abstention: false,
        question: "What city do I live in now?",
        question_date: "2023/08/10",
        gold_answer: "Seattle",
        delivered: [{ objectId: "m4", content: "Moved to Seattle in July.", eventDate: "2023/07/20", sourceRank: 1 }],
        cohort: "lme"
      },
      {
        question_id: "q_open",
        question_type: "locomo-open-domain",
        is_abstention: false,
        question: "What country is that monument in?",
        question_date: "2023/08/10",
        gold_answer: "France",
        delivered: [{ objectId: "m5", content: "Visited the Eiffel Tower.", sourceRank: 1 }],
        cohort: "locomo",
        category: 4
      },
      {
        question_id: "q_abs",
        question_type: "single-session-user",
        is_abstention: true,
        question: "What is my secret PIN?",
        question_date: "2023/08/10",
        gold_answer: "Never mentioned.",
        delivered: [{ objectId: "m6", content: "User likes coffee.", sourceRank: 1 }],
        cohort: "lme"
      }
    ];

    // Verify byte-identical prompts against scoreQaQuestion for rows without member_index.
    for (const row of rows.filter((r) => r.member_index === undefined)) {
      let capturedSystem = "";
      let capturedUser = "";
      await scoreQaQuestion(
        {
          questionId: row.question_id,
          questionType: row.question_type,
          isAbstention: row.is_abstention,
          question: row.question,
          questionDate: row.question_date,
          goldAnswer: row.gold_answer,
          delivered: row.delivered ?? []
        },
        async (system, user) => {
          capturedSystem = system;
          capturedUser = user;
          return "stub";
        },
        async () => "yes"
      );
      const singleWorkset = prepareSingleRoundQaBatchWorkset({ rows: [row], limits: LIMITS_MINI });
      const msg = singleWorkset.plan.lines[0]!.body.messages;
      expect(msg[0]!.content).toBe(capturedSystem);
      expect(msg[1]!.content).toBe(capturedUser);
    }

    // Verify member_index rendering is included in q_pref.
    const ctxWithMember = formatSingleRoundRecallContext(rows[0]!.delivered!, rows[0]!.member_index);
    expect(ctxWithMember.context).toContain("[Member Index]");
    expect(ctxWithMember.context).toContain("R02");

    const qaRoot = join(workRoot, "qa");
    const qaWorkset = prepareSingleRoundQaBatchWorkset({ rows, limits: LIMITS_MINI });
    responder = (reqLine) => `Answer for ${reqLine.custom_id}`;
    const http = createOpenAiBatchHttp({ apiKey: SECRET_KEY, endpoint: baseUrl, timeoutMs: 5_000 });
    await executeSingleRoundQaBatch({ operation: "prepare", workRoot: qaRoot, workset: qaWorkset, http });
    await executeSingleRoundQaBatch({ operation: "submit", workRoot: qaRoot, workset: qaWorkset, http });
    const qaResult = await executeSingleRoundQaBatch({ operation: "resume", workRoot: qaRoot, workset: qaWorkset, http });
    expect(qaResult.answeredRows).toHaveLength(6);

    // Pipe Codec B answered.jsonl + synthetic Track 2 malformed/empty judge rows into Codec C.
    const judgeRoot = join(workRoot, "judge");
    const judgeLimits: OpenAiBatchLimits = { ...LIMITS_MINI, maxOutputTokens: 16, inputUsdPerMillion: 1.25, outputUsdPerMillion: 5.0 };
    const judgeInputRows: JudgeInputRow[] = [
      ...qaResult.answeredRows,
      {
        question_id: "track2_malformed",
        question_type: "factual",
        is_abstention: false,
        question: "Malformed test?",
        gold_answer: "42",
        model_answer: "42",
        cohort: "track2_live_mcp",
        category: 1
      },
      {
        question_id: "track2_empty",
        question_type: "factual",
        is_abstention: false,
        question: "Empty test?",
        gold_answer: "42",
        model_answer: "42",
        cohort: "track2_live_mcp",
        category: 1
      }
    ];
    const judgeWorkset = prepareOfficialJudgeBatchWorkset({ rows: judgeInputRows, limits: judgeLimits });
    expect(judgeWorkset.plan.model).toBe("gpt-4o");
    expect(judgeWorkset.plan.lines[0]!.body.max_completion_tokens).toBe(16);

    // Check judge prompt matches buildJudgePrompt identically.
    const sampleJudgeRow = judgeInputRows[0]!;
    const expectedJudge = buildJudgePrompt({
      questionType: sampleJudgeRow.question_type,
      isAbstention: sampleJudgeRow.is_abstention,
      question: sampleJudgeRow.question,
      goldAnswer: sampleJudgeRow.gold_answer,
      modelAnswer: sampleJudgeRow.model_answer
    });
    const actualJudgeLine = judgeWorkset.plan.lines.find((l) => l.unitKeys[0] === `judge:${sampleJudgeRow.cohort}:${sampleJudgeRow.question_id}`)!;
    expect(actualJudgeLine.body.messages[0]!.content).toBe(expectedJudge.system);
    expect(actualJudgeLine.body.messages[1]!.content).toBe(expectedJudge.user);

    responder = (reqLine) => {
      if (reqLine.body.messages[1]!.content.includes("Malformed test?")) return "maybe";
      if (reqLine.body.messages[1]!.content.includes("Empty test?")) return "   ";
      return "yes";
    };
    await executeOfficialJudgeBatch({ operation: "prepare", workRoot: judgeRoot, workset: judgeWorkset, http });
    await executeOfficialJudgeBatch({ operation: "submit", workRoot: judgeRoot, workset: judgeWorkset, http });
    const judgeRes = await executeOfficialJudgeBatch({ operation: "resume", workRoot: judgeRoot, workset: judgeWorkset, http });

    expect(judgeRes.verdicts).toHaveLength(8);
    const malformed = judgeRes.verdicts.find((v) => v.questionId === "track2_malformed")!;
    const empty = judgeRes.verdicts.find((v) => v.questionId === "track2_empty")!;
    expect(malformed).toMatchObject({ evaluatorValidity: "malformed", correct: null });
    expect(empty).toMatchObject({ evaluatorValidity: "empty", correct: null });
    expect(judgeRes.summary.overall.qa_invalid_judge_count).toBe(2);
    expect(judgeRes.summary.by_cohort.lme!.qa_accuracy).toBe(1);
    expect(judgeRes.summary.by_cohort.locomo!.qa_accuracy).toBe(1);
    expect(judgeRes.summary.by_category["4"]!.qa_correct).toBe(1);
  });

  it("CLI driver runs prepare -> submit -> resume for single-round-qa and official-judge over loopback HTTP", async () => {
    workRoot = mkdtempSync(join(tmpdir(), "alaya-cli-openai-batch-"));
    const limitsPath = join(workRoot, "limits.json");
    const deliveryPath = join(workRoot, "deliveries.jsonl");
    const qaRoot = join(workRoot, "qa-work");
    const judgeRoot = join(workRoot, "judge-work");

    writeFileSync(limitsPath, JSON.stringify({ ...LIMITS_MINI, maxOutputTokens: 64 }), "utf8");
    writeFileSync(
      deliveryPath,
      JSON.stringify({
        question_id: "cli_q1",
        question_type: "single-session-user",
        is_abstention: false,
        question: "What color is my bike?",
        question_date: "2023/08/10",
        gold_answer: "Blue",
        delivered: [{ objectId: "m1", content: "My bike is blue.", sourceRank: 1 }]
      }) + "\n",
      "utf8"
    );

    const prevKey = process.env.OPENAI_API_KEY;
    process.env.OPENAI_API_KEY = SECRET_KEY;
    try {
      responder = () => "Blue";
      expect(
        await runOpenAiBatchCommand([
          "--workload", "single-round-qa",
          "--operation", "prepare",
          "--work-root", qaRoot,
          "--limits", limitsPath,
          "--input", deliveryPath,
          "--endpoint", baseUrl
        ])
      ).toBe(0);
      expect(
        await runOpenAiBatchCommand([
          "--workload", "single-round-qa",
          "--operation", "submit",
          "--work-root", qaRoot,
          "--limits", limitsPath,
          "--input", deliveryPath,
          "--endpoint", baseUrl
        ])
      ).toBe(0);
      expect(
        await runOpenAiBatchCommand([
          "--workload", "single-round-qa",
          "--operation", "resume",
          "--work-root", qaRoot,
          "--limits", limitsPath,
          "--input", deliveryPath,
          "--endpoint", baseUrl
        ])
      ).toBe(0);

      responder = () => "yes";
      expect(
        await runOpenAiBatchCommand([
          "--workload", "official-judge",
          "--operation", "prepare",
          "--work-root", judgeRoot,
          "--limits", limitsPath,
          "--input", join(qaRoot, "answered.jsonl"),
          "--endpoint", baseUrl
        ])
      ).toBe(0);
      expect(
        await runOpenAiBatchCommand([
          "--workload", "official-judge",
          "--operation", "submit",
          "--work-root", judgeRoot,
          "--limits", limitsPath,
          "--input", join(qaRoot, "answered.jsonl"),
          "--endpoint", baseUrl
        ])
      ).toBe(0);
      expect(
        await runOpenAiBatchCommand([
          "--workload", "official-judge",
          "--operation", "resume",
          "--work-root", judgeRoot,
          "--limits", limitsPath,
          "--input", join(qaRoot, "answered.jsonl"),
          "--endpoint", baseUrl
        ])
      ).toBe(0);

      const summary = JSON.parse(readFileSync(join(judgeRoot, "summary.json"), "utf8")) as {
        overall: { qa_accuracy: number; qa_correct: number };
      };
      expect(summary.overall.qa_accuracy).toBe(1);
      expect(summary.overall.qa_correct).toBe(1);
    } finally {
      if (prevKey === undefined) delete process.env.OPENAI_API_KEY;
      else process.env.OPENAI_API_KEY = prevKey;
    }
  });

  it("restores known recorded= dates across LME and LoCoMo single-round row shapes while leaving unknown dates omitted", () => {
    const knownDisclosure = [
      1,
      "original_body",
      "checked_record",
      null,
      "2023-08-10T00:00:00.000Z",
      { kind: "known", at: "2023-04-02T11:00:00.000Z" },
      { kind: "open", from: "2023-04-02T11:00:00.000Z" },
      "within_interval",
      { kind: "source_only", qualification: "not_current_proof" }
    ] as const;
    const unknownDisclosureDelta = {
      v: 2 as const,
      "5": { kind: "unknown" as const, reason: "not_recorded" as const },
      "6": { kind: "unknown" as const, reason: "not_recorded" as const },
      "7": "unknown" as const
    };
    const inheritedKnownDelta = { v: 2 as const };

    const jsonl = [
      // LME page1 shape with source_time known/unknown, source_disclosure v1 + v2 delta, recorded_at, and undisclosed
      JSON.stringify({
        question_id: "lme_dates_1",
        question_type: "temporal-reasoning",
        is_abstention: false,
        question: "How many weeks ago?",
        question_date: "2023/08/10 (Thu) 10:00",
        gold_answer: "18 weeks",
        page1: [
          {
            objectId: "root-st-known",
            content: "known via source_time",
            source_time: { kind: "known", at: "2023-03-15T09:30:00.000Z" },
            sourceRank: 1
          },
          {
            objectId: "root-sd-known",
            content: "known via source_disclosure",
            source_disclosure: knownDisclosure,
            sourceRank: 2
          },
          {
            objectId: "root-sd-delta-known",
            content: "known via delta inheriting anchor source_time",
            source_disclosure: inheritedKnownDelta,
            sourceRank: 3
          },
          {
            objectId: "root-sd-delta-unknown",
            content: "unknown via delta source_time",
            source_disclosure: unknownDisclosureDelta,
            recorded_at: "2023-08-10T00:00:00.000Z",
            sourceRank: 4
          },
          {
            objectId: "root-st-unknown",
            content: "unknown via source_time",
            source_time: { kind: "unknown", reason: "not_recorded" },
            recorded_at: "2023-08-10T00:00:00.000Z",
            sourceRank: 5
          },
          {
            objectId: "root-recorded-at",
            content: "known via recorded_at",
            recorded_at: "2023-05-01T08:00:00.000Z",
            sourceRank: 6
          },
          {
            objectId: "root-undisclosed",
            content: "genuinely undisclosed",
            sourceRank: 7
          }
        ]
      }),
      // LME raw first_page.results shape (as captured by recall-harness-d1)
      JSON.stringify({
        question_id: "lme_first_page_1",
        question_type: "temporal-reasoning",
        is_abstention: false,
        question: "When did I go?",
        question_date: "2023/08/10",
        gold_answer: "March 15",
        first_page: {
          results: [
            {
              target: { kind: "source_evidence", root_id: "fp-root-1" },
              object_kind: "source_evidence",
              content_preview: "first_page known date",
              source_time: { kind: "known", at: "2023-03-15T00:00:00.000Z" },
              source_disclosure: knownDisclosure
            },
            {
              target: { kind: "source_evidence", root_id: "fp-root-2" },
              object_kind: "source_evidence",
              content_preview: "first_page unknown date",
              source_time: { kind: "unknown", reason: "unbound" }
            }
          ]
        }
      }),
      // LoCoMo delivered shape with eventDate already populated + undated memory
      JSON.stringify({
        question_id: "conv-26:1",
        question_type: "temporal-reasoning",
        is_abstention: false,
        question: "When did Caroline go?",
        question_date: "2023-10-22T09:55:00.000Z",
        gold_answer: "7 May 2023",
        cohort: "locomo",
        category: 2,
        delivered: [
          {
            objectId: "locomo-1",
            content: "Caroline: I went yesterday.",
            eventDate: "2023-05-08T13:56:00.000Z",
            sourceRank: 1
          },
          {
            objectId: "locomo-2",
            content: "Undated snippet.",
            sourceRank: 2
          }
        ]
      })
    ].join("\n");

    const rows = parseSingleRoundDeliveryJsonl(jsonl);
    const workset = prepareSingleRoundQaBatchWorkset({ rows, limits: LIMITS_MINI });
    expect(workset.plan.lines).toHaveLength(3);

    const lmeUser = workset.plan.lines[0]!.body.messages[1]!.content;
    expect(lmeUser).toContain("[Memory 1 | recorded=2023-03-15T09:30:00.000Z (2023-03-15 Wed) | delta_days=148d_before_current | rank=1]");
    expect(lmeUser).toContain("[Memory 2 | recorded=2023-04-02T11:00:00.000Z (2023-04-02 Sun) | delta_days=130d_before_current | rank=2]");
    expect(lmeUser).toContain("[Memory 3 | recorded=2023-04-02T11:00:00.000Z (2023-04-02 Sun) | delta_days=130d_before_current | rank=3]");
    expect(lmeUser).toContain("[Memory 4 | rank=4]\nunknown via delta source_time");
    expect(lmeUser).toContain("[Memory 5 | rank=5]\nunknown via source_time");
    expect(lmeUser).toContain("[Memory 6 | recorded=2023-05-01T08:00:00.000Z (2023-05-01 Mon) | delta_days=101d_before_current | rank=6]");
    expect(lmeUser).toContain("[Memory 7 | rank=7]\ngenuinely undisclosed");
    // Must never substitute question_date for unknown/undisclosed memories
    expect(lmeUser).not.toContain("recorded=2023/08/10");
    expect(lmeUser).not.toContain("recorded=2023-08-10");

    const fpUser = workset.plan.lines[1]!.body.messages[1]!.content;
    expect(fpUser).toContain("[Memory 1 | recorded=2023-03-15T00:00:00.000Z (2023-03-15 Wed) | delta_days=148d_before_current | rank=1]");
    expect(fpUser).toContain("[Memory 2 | rank=2]\nfirst_page unknown date");

    const locomoUser = workset.plan.lines[2]!.body.messages[1]!.content;
    expect(locomoUser).toContain("[Memory 1 | recorded=2023-05-08T13:56:00.000Z (2023-05-08 Mon) | delta_days=167d_before_current | rank=1]");
    expect(locomoUser).toContain("[Memory 2 | rank=2]\nUndated snippet.");

    // The reader system prompt is identical regardless of questionType/isAbstention
    for (const line of workset.plan.lines) {
      expect(line.body.messages[0]!.content).toBe(ANSWER_SYSTEM_UNIVERSAL);
    }
    const universalAbstention = prepareSingleRoundQaBatchWorkset({
      rows: [{ ...rows[0]!, question_type: "single-session-preference", is_abstention: true }],
      limits: LIMITS_MINI
    });
    expect(universalAbstention.plan.lines[0]!.body.messages[0]!.content).toBe(ANSWER_SYSTEM_UNIVERSAL);
    expect(universalAbstention.plan.lines[0]!.body.messages[1]!.content).toBe(lmeUser);
  });

  it("captures the page source_disclosure anchor even when result 0 carries eventDate or source_time so v2 deltas inherit recorded=", () => {
    const anchorDisclosure = [
      1,
      "original_body",
      "checked_record",
      null,
      "2023-08-10T00:00:00.000Z",
      { kind: "known", at: "2023-04-02T11:00:00.000Z" },
      { kind: "open", from: "2023-04-02T11:00:00.000Z" },
      "within_interval",
      { kind: "source_only", qualification: "not_current_proof" }
    ] as const;
    const deltaOmittingSlot5 = { v: 2 as const };

    const rows = parseSingleRoundDeliveryJsonl([
      // Case A: result 0 has BOTH eventDate and a full v1 9-tuple source_disclosure; result 1 has only { v: 2 }.
      JSON.stringify({
        question_id: "anchor_event_date",
        question_type: "temporal-reasoning",
        is_abstention: false,
        question: "When did that happen?",
        question_date: "2023-08-10T00:00:00.000Z",
        gold_answer: "April 2",
        delivered: [
          {
            objectId: "r0-eventdate",
            content: "result 0 with eventDate + v1 disclosure",
            eventDate: "2023-04-01T08:00:00.000Z",
            source_disclosure: anchorDisclosure,
            sourceRank: 1
          },
          {
            objectId: "r1-delta",
            content: "result 1 with only v2 delta",
            source_disclosure: deltaOmittingSlot5,
            sourceRank: 2
          }
        ]
      }),
      // Case B: result 0 has BOTH source_time and a full v1 9-tuple source_disclosure; result 1 has only { v: 2 }.
      JSON.stringify({
        question_id: "anchor_source_time",
        question_type: "temporal-reasoning",
        is_abstention: false,
        question: "When did that happen?",
        question_date: "2023-08-10T00:00:00.000Z",
        gold_answer: "April 2",
        first_page: {
          results: [
            {
              target: { kind: "source_evidence", root_id: "fp-r0" },
              object_kind: "source_evidence",
              content_preview: "first_page result 0 with source_time + v1 disclosure",
              source_time: { kind: "known", at: "2023-04-02T11:00:00.000Z" },
              source_disclosure: anchorDisclosure
            },
            {
              target: { kind: "source_evidence", root_id: "fp-r1" },
              object_kind: "source_evidence",
              content_preview: "first_page result 1 with only v2 delta",
              source_disclosure: deltaOmittingSlot5
            }
          ]
        }
      })
    ].join("\n"));

    const workset = prepareSingleRoundQaBatchWorkset({ rows, limits: LIMITS_MINI });
    expect(workset.plan.lines).toHaveLength(2);

    const caseAUser = workset.plan.lines[0]!.body.messages[1]!.content;
    expect(caseAUser).toContain("[Memory 1 | recorded=2023-04-01T08:00:00.000Z (2023-04-01 Sat) | delta_days=131d_before_current | rank=1]\nresult 0 with eventDate + v1 disclosure");
    expect(caseAUser).toContain("[Memory 2 | recorded=2023-04-02T11:00:00.000Z (2023-04-02 Sun) | delta_days=130d_before_current | rank=2]\nresult 1 with only v2 delta");

    const caseBUser = workset.plan.lines[1]!.body.messages[1]!.content;
    expect(caseBUser).toContain("[Memory 1 | recorded=2023-04-02T11:00:00.000Z (2023-04-02 Sun) | delta_days=130d_before_current | rank=1]\nfirst_page result 0 with source_time + v1 disclosure");
    expect(caseBUser).toContain("[Memory 2 | recorded=2023-04-02T11:00:00.000Z (2023-04-02 Sun) | delta_days=130d_before_current | rank=2]\nfirst_page result 1 with only v2 delta");
  });

  it("tolerates malformed source_disclosure slots on JSONL intake without losing later valid anchor or delta inheritance", () => {
    const validAnchorDisclosure = [
      1,
      "original_body",
      "checked_record",
      null,
      "2023-08-10T00:00:00.000Z",
      { kind: "known", at: "2023-04-02T11:00:00.000Z" },
      { kind: "open", from: "2023-04-02T11:00:00.000Z" },
      "within_interval",
      { kind: "source_only", qualification: "not_current_proof" }
    ] as const;
    const deltaOmittingSlot5 = { v: 2 as const };

    const rows = parseSingleRoundDeliveryJsonl([
      JSON.stringify({
        question_id: "malformed_array_slot",
        question_type: "temporal-reasoning",
        is_abstention: false,
        question: "When did that happen?",
        question_date: "2023-08-10T00:00:00.000Z",
        gold_answer: "April 2",
        delivered: [
          {
            objectId: "r0-malformed",
            content: "result 0 malformed array slot",
            source_disclosure: [1],
            sourceRank: 1
          },
          {
            objectId: "r1-anchor",
            content: "result 1 valid full anchor",
            source_disclosure: validAnchorDisclosure,
            sourceRank: 2
          },
          {
            objectId: "r2-delta",
            content: "result 2 v2 delta inheriting anchor",
            source_disclosure: deltaOmittingSlot5,
            sourceRank: 3
          }
        ]
      }),
      JSON.stringify({
        question_id: "malformed_delta_version_slot",
        question_type: "temporal-reasoning",
        is_abstention: false,
        question: "When did that happen?",
        question_date: "2023-08-10T00:00:00.000Z",
        gold_answer: "April 2",
        first_page: {
          results: [
            {
              target: { kind: "source_evidence", root_id: "fp-malformed" },
              object_kind: "source_evidence",
              content_preview: "first_page result 0 malformed delta v3",
              source_disclosure: { v: 3 }
            },
            {
              target: { kind: "source_evidence", root_id: "fp-anchor" },
              object_kind: "source_evidence",
              content_preview: "first_page result 1 valid full anchor",
              source_disclosure: validAnchorDisclosure
            },
            {
              target: { kind: "source_evidence", root_id: "fp-delta" },
              object_kind: "source_evidence",
              content_preview: "first_page result 2 v2 delta inheriting anchor",
              source_disclosure: deltaOmittingSlot5
            }
          ]
        }
      })
    ].join("\n"));

    const workset = prepareSingleRoundQaBatchWorkset({ rows, limits: LIMITS_MINI });
    expect(workset.plan.lines).toHaveLength(2);

    const arrayUser = workset.plan.lines[0]!.body.messages[1]!.content;
    expect(arrayUser).toContain("[Memory 1 | rank=1]\nresult 0 malformed array slot");
    expect(arrayUser).toContain("[Memory 2 | recorded=2023-04-02T11:00:00.000Z (2023-04-02 Sun) | delta_days=130d_before_current | rank=2]\nresult 1 valid full anchor");
    expect(arrayUser).toContain("[Memory 3 | recorded=2023-04-02T11:00:00.000Z (2023-04-02 Sun) | delta_days=130d_before_current | rank=3]\nresult 2 v2 delta inheriting anchor");

    const v3User = workset.plan.lines[1]!.body.messages[1]!.content;
    expect(v3User).toContain("[Memory 1 | rank=1]\nfirst_page result 0 malformed delta v3");
    expect(v3User).toContain("[Memory 2 | recorded=2023-04-02T11:00:00.000Z (2023-04-02 Sun) | delta_days=130d_before_current | rank=2]\nfirst_page result 1 valid full anchor");
    expect(v3User).toContain("[Memory 3 | recorded=2023-04-02T11:00:00.000Z (2023-04-02 Sun) | delta_days=130d_before_current | rank=3]\nfirst_page result 2 v2 delta inheriting anchor");
  });

  it("keeps batch plan identity independent of questionType and abstention labels", () => {
    const rows: SingleRoundDeliveryRow[] = [
      {
        question_id: "plan_compat_1",
        question_type: "temporal-reasoning",
        is_abstention: false,
        question: "How many days ago?",
        question_date: "2023/08/10",
        gold_answer: "9 days",
        delivered: [{ objectId: "m1", content: "Visited Paris.", eventDate: "2023/08/01", sourceRank: 1 }],
        cohort: "lme"
      }
    ];
    const preference: SingleRoundDeliveryRow[] = [{
      ...rows[0]!,
      question_type: "single-session-preference",
      is_abstention: true
    }];

    const factual = prepareSingleRoundQaBatchWorkset({ rows, limits: LIMITS_MINI, window: "w1" });
    const labeled = prepareSingleRoundQaBatchWorkset({
      rows: preference,
      limits: LIMITS_MINI,
      window: "w1"
    });

    expect(labeled.plan.lines[0]!.body.messages[0]!.content).toBe(
      factual.plan.lines[0]!.body.messages[0]!.content
    );
    expect(labeled.plan.lines[0]!.body.messages[0]!.content).toBe(ANSWER_SYSTEM_UNIVERSAL);
  });
});
