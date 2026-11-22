import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { z } from "zod";
import {
  AlayaError,
  SOURCE_STATEMENTS_CONTRACT,
  type ConversationMessage,
  type SourceStatementReceipt,
  type SourceStatementRequest
} from "@do-soul/alaya-protocol";
import { SOURCE_STATEMENTS_PROMPT, assertSourceStatementSessionReceipt } from "@do-soul/alaya-soul";
import { buildLongMemEvalSessionMessages, type LongMemEvalQuestion } from "../../../datasets/longmemeval/ingestion/dataset.js";
import { extractSessions, type LocomoSample } from "../../../datasets/locomo/dataset.js";
import { parseLocomoSessionDateTime } from "../../../datasets/locomo/native/host-session-import.js";
import { buildLocomoSessionMessages } from "../../../datasets/locomo/runner-utils.js";
import { inspectStatementResponse, sourceStatementRequests, sourceStatementSession } from "../../extraction/source-statement-request.js";
import { replaceBytesDurable } from "../../extraction/fill/manifest/durable-exclusive-publication.js";
import { readBoundedCanonicalUtf8Artifact } from "../../extraction/cache-audit/bounded-artifact-reader.js";
import type {
  OpenAiBatchHttp,
  OpenAiBatchLimits,
  OpenAiBatchLine,
  OpenAiBatchOperation,
  OpenAiBatchPlan,
  OpenAiBatchState,
  OpenAiBatchUsage
} from "../contract.js";
import { runOpenAiBatchOperation } from "../executor.js";
import { openAiBatchDigest } from "../plan.js";

export function buildSourceStatementsChunkJsonSchema(
  request: SourceStatementRequest
): Readonly<Record<string, unknown>> {
  const keys = request.messages.map((_, idx) => `t${idx}`);
  const properties: Record<string, unknown> = {};
  request.messages.forEach((msg, idx) => {
    properties[`t${idx}`] = {
      type: "object",
      additionalProperties: false,
      required: ["message_id", "statements"],
      properties: {
        message_id: { type: "string", enum: [msg.message_id] },
        statements: {
          type: "array",
          items: {
            type: "object",
            additionalProperties: false,
            required: ["text", "relation"],
            properties: {
              text: { type: "string" },
              relation: { type: "string" }
            }
          }
        }
      }
    };
  });
  return {
    type: "object",
    additionalProperties: false,
    required: ["by_target"],
    properties: {
      by_target: {
        type: "object",
        additionalProperties: false,
        required: keys,
        properties
      }
    }
  };
}

function normalizeSourceStatementsWireJson(request: SourceStatementRequest, content: string): string {
  let parsed: unknown;
  try {
    parsed = JSON.parse(content);
  } catch {
    return content;
  }
  if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) return content;
  const record = parsed as Record<string, unknown>;
  if (Array.isArray(record.messages)) return content;
  const byTarget = record.by_target;
  if (byTarget === null || typeof byTarget !== "object" || Array.isArray(byTarget)) return content;
  const targetMap = byTarget as Record<string, unknown>;
  const messages = request.messages.flatMap((_, idx) => {
    const slot = targetMap[`t${idx}`];
    return slot !== null && typeof slot === "object" && !Array.isArray(slot) ? [slot] : [];
  });
  return JSON.stringify({ messages });
}

export interface SourceStatementOccurrenceInput {
  readonly occurrenceId: string;
  readonly questionId?: string;
  readonly sampleId?: string;
  readonly sessionIndex?: number;
  readonly sessionKey: string;
  readonly messages: readonly ConversationMessage[];
}

export interface SessionMapEntry {
  readonly occurrence_id: string;
  readonly question_id?: string;
  readonly sample_id?: string;
  readonly session_index?: number;
  readonly session_key: string;
  readonly session_id: string;
  readonly chunk_count: number;
  readonly custom_ids: readonly string[];
  readonly request_hashes: readonly string[];
}

interface DeduplicatedChunk {
  readonly sessionId: string;
  readonly chunkIndex: number;
  readonly customId: string;
  readonly source: SourceStatementRequest;
  readonly userPrompt: string;
  readonly requestSha256: string;
}

interface DeduplicatedSession {
  readonly sessionId: string;
  readonly messages: ReturnType<typeof sourceStatementSession>["messages"];
  readonly chunks: readonly DeduplicatedChunk[];
}

export interface PreparedSourceStatementsWorkset {
  readonly plan: OpenAiBatchPlan;
  readonly sessionMap: readonly SessionMapEntry[];
  readonly chunksByCustomId: ReadonlyMap<string, DeduplicatedChunk>;
  readonly sessionsById: ReadonlyMap<string, DeduplicatedSession>;
}

const ChunkReceiptSchema = z
  .object({
    custom_id: z.string(),
    session_id: z.string(),
    chunk_index: z.number().int().nonnegative(),
    request: z.unknown(),
    source_statement: z.object({ request: z.unknown() }).optional(),
    raw_json: z.string(),
    receipt: z.unknown(),
    admitted_statements: z.number().int().nonnegative(),
    status: z.enum(["completed_signals", "completed_empty"]),
    usage: z
      .object({
        promptTokens: z.number().int().nonnegative(),
        cachedTokens: z.number().int().nonnegative(),
        completionTokens: z.number().int().nonnegative(),
        totalTokens: z.number().int().nonnegative()
      })
      .optional(),
    usd: z.number().nonnegative().optional()
  })
  .strict();

export function longMemEvalSourceOccurrences(
  questions: readonly LongMemEvalQuestion[]
): SourceStatementOccurrenceInput[] {
  const out: SourceStatementOccurrenceInput[] = [];
  for (const question of questions) {
    for (let sessionIndex = 0; sessionIndex < question.haystack_sessions.length; sessionIndex += 1) {
      const turns = question.haystack_sessions[sessionIndex]!;
      const messages = buildLongMemEvalSessionMessages(turns, question.haystack_dates[sessionIndex]);
      if (messages.length === 0) continue;
      out.push({
        occurrenceId: `${question.question_id}:s${sessionIndex}`,
        questionId: question.question_id,
        sessionIndex,
        sessionKey: question.haystack_session_ids[sessionIndex] ?? `s${sessionIndex}`,
        messages
      });
    }
  }
  return out;
}

export function locomoSourceOccurrences(conversations: readonly LocomoSample[]): SourceStatementOccurrenceInput[] {
  const out: SourceStatementOccurrenceInput[] = [];
  for (const conv of conversations) {
    const sessions = extractSessions(conv.conversation);
    for (const session of sessions) {
      if (session.date_time === null) {
        throw new AlayaError("VALIDATION", "missing LoCoMo session timestamp");
      }
      const timestamp = parseLocomoSessionDateTime(session.date_time);
      const ordinal = Number(session.session_id.slice("session_".length));
      if (!Number.isSafeInteger(ordinal) || ordinal < 1) {
        throw new AlayaError("VALIDATION", "invalid LoCoMo session ordinal");
      }
      const messages = buildLocomoSessionMessages(session, timestamp);
      if (messages.length === 0) continue;
      out.push({
        occurrenceId: `${conv.sample_id}:${session.session_id}`,
        sampleId: conv.sample_id,
        sessionIndex: ordinal - 1,
        sessionKey: session.session_id,
        messages
      });
    }
  }
  return out;
}

export function prepareSourceStatementsBatchWorkset(input: {
  readonly occurrences: readonly SourceStatementOccurrenceInput[];
  readonly model?: string;
  readonly limits: OpenAiBatchLimits;
  readonly responseFormat?: "json_schema" | "json_object";
  readonly window?: string;
  readonly requestLimit?: number;
  readonly offset?: number;
}): PreparedSourceStatementsWorkset {
  const model = input.model ?? "gpt-4o-mini";
  const format = input.responseFormat ?? "json_schema";
  const sessionsById = new Map<string, DeduplicatedSession>();
  const chunksByCustomId = new Map<string, DeduplicatedChunk>();
  const sessionMap: SessionMapEntry[] = [];

  for (const occurrence of input.occurrences) {
    const session = sourceStatementSession(occurrence.messages);
    const reqs = sourceStatementRequests(occurrence.messages);
    if (reqs.length === 0) continue;
    let dedup = sessionsById.get(session.sessionId);
    if (dedup === undefined) {
      const chunks: DeduplicatedChunk[] = reqs.map((req) => {
        const customId = `stmt_${openAiBatchDigest(`${session.sessionId}:${req.source.chunk_index}`).slice(0, 48)}`;
        const chunk: DeduplicatedChunk = {
          sessionId: session.sessionId,
          chunkIndex: req.source.chunk_index,
          customId,
          source: req.source,
          userPrompt: req.userPrompt,
          requestSha256: openAiBatchDigest(req.userPrompt)
        };
        chunksByCustomId.set(customId, chunk);
        return chunk;
      });
      dedup = { sessionId: session.sessionId, messages: session.messages, chunks };
      sessionsById.set(session.sessionId, dedup);
    }
    sessionMap.push({
      occurrence_id: occurrence.occurrenceId,
      ...(occurrence.questionId === undefined ? {} : { question_id: occurrence.questionId }),
      ...(occurrence.sampleId === undefined ? {} : { sample_id: occurrence.sampleId }),
      ...(occurrence.sessionIndex === undefined ? {} : { session_index: occurrence.sessionIndex }),
      session_key: occurrence.sessionKey,
      session_id: session.sessionId,
      chunk_count: dedup.chunks.length,
      custom_ids: dedup.chunks.map((c) => c.customId),
      request_hashes: dedup.chunks.map((c) => c.requestSha256)
    });
  }

  const allChunks = [...chunksByCustomId.values()].sort((a, b) =>
    a.customId < b.customId ? -1 : a.customId > b.customId ? 1 : 0
  );
  const start = input.offset ?? 0;
  const sliced = input.requestLimit === undefined ? allChunks.slice(start) : allChunks.slice(start, start + input.requestLimit);
  const lines: OpenAiBatchLine[] = sliced.map((chunk) => ({
    customId: chunk.customId,
    unitKeys: [`${chunk.sessionId}:${chunk.chunkIndex}`],
    requestSha256: chunk.requestSha256,
    body: {
      model,
      temperature: 0,
      max_completion_tokens: input.limits.maxOutputTokens,
      response_format:
        format === "json_object"
          ? { type: "json_object" }
          : {
              type: "json_schema",
              json_schema: {
                name: "source_statements_by_target_v2",
                strict: true,
                schema: buildSourceStatementsChunkJsonSchema(chunk.source)
              }
            },
      messages: [
        { role: "system", content: SOURCE_STATEMENTS_PROMPT },
        { role: "user", content: chunk.userPrompt }
      ]
    }
  }));
  const identity = openAiBatchDigest(
    JSON.stringify({
      workload: "source-statements",
      window: input.window ?? "default",
      model,
      format,
      schemaVersion: format === "json_schema" ? "by_target_v2" : "json_object",
      limits: input.limits,
      customIds: lines.map((l) => l.customId),
      requestHashes: lines.map((l) => l.requestSha256)
    })
  );
  return {
    plan: { identity, workload: "source-statements", model, lines, limits: input.limits },
    sessionMap,
    chunksByCustomId,
    sessionsById
  };
}

export async function executeSourceStatementsBatch(input: {
  readonly operation: OpenAiBatchOperation;
  readonly workRoot: string;
  readonly workset: PreparedSourceStatementsWorkset;
  readonly http: OpenAiBatchHttp;
  readonly reconcile?: { readonly localJob: string; readonly remoteJob: string };
  readonly signal?: AbortSignal;
}): Promise<{
  readonly state: OpenAiBatchState;
  readonly sessionMapPath: string;
  readonly overlaySessionMapPath: string;
  readonly receiptsDir: string;
}> {
  const receiptsDir = join(input.workRoot, "receipts");
  const chunksDir = join(receiptsDir, "chunks");
  const sessionsDir = join(receiptsDir, "sessions");
  mkdirSync(chunksDir, { recursive: true });
  mkdirSync(sessionsDir, { recursive: true });
  const sessionMapPath = join(input.workRoot, "session-map.jsonl");
  const overlaySessionMapPath = join(input.workRoot, "overlay-session-map.jsonl");
  writeFileSync(
    sessionMapPath,
    input.workset.sessionMap.map((entry) => JSON.stringify(entry)).join("\n") +
      (input.workset.sessionMap.length > 0 ? "\n" : ""),
    "utf8"
  );

  const state = await runOpenAiBatchOperation({
    operation: input.operation,
    root: input.workRoot,
    plan: input.workset.plan,
    http: input.http,
    ...(input.reconcile === undefined ? {} : { reconcile: input.reconcile }),
    ...(input.signal === undefined ? {} : { signal: input.signal }),
    importLine: async ({ line, content, provenance }) => {
      const chunk = input.workset.chunksByCustomId.get(line.customId);
      if (chunk === undefined) {
        throw new AlayaError("CONFLICT", `source-statements import lost chunk ${line.customId}`);
      }
      const normalized = normalizeSourceStatementsWireJson(chunk.source, content);
      const inspected = inspectStatementResponse(chunk.source, normalized);
      if (inspected.status === "unclassified_empty") {
        return {
          status: "quarantined",
          reason: `source-statements response failed grounding/schema (${inspected.receipt.rejections.map((r) => r.reason).join(",") || "unclassified_empty"})`
        };
      }
      const chunkPath = join(chunksDir, `${chunk.customId}.json`);
      const receiptRecord = {
        custom_id: chunk.customId,
        session_id: chunk.sessionId,
        chunk_index: chunk.chunkIndex,
        request: chunk.source,
        source_statement: { request: chunk.source },
        raw_json: normalized,
        receipt: inspected.receipt,
        admitted_statements: inspected.admitted,
        status: inspected.status,
        ...(provenance.usage === undefined ? {} : { usage: provenance.usage }),
        ...(provenance.usd === undefined ? {} : { usd: provenance.usd })
      };
      replaceBytesDurable({
        destination: chunkPath,
        bytes: Buffer.from(JSON.stringify(receiptRecord), "utf8"),
        ownerIdentity: input.workset.plan.identity,
        temporaryDirectory: dirname(chunkPath)
      });
      maybeSealSessionReceipt({
        session: input.workset.sessionsById.get(chunk.sessionId)!,
        chunksDir,
        sessionsDir,
        planIdentity: input.workset.plan.identity
      });
    }
  });

  if (input.operation === "import" || input.operation === "resume") {
    const overlayLines: string[] = [];
    for (const entry of input.workset.sessionMap) {
      const qid = entry.question_id ?? entry.sample_id;
      if (qid === undefined || entry.session_index === undefined) continue;
      for (const cid of entry.custom_ids) {
        const chunkFile = resolve(chunksDir, `${cid}.json`);
        if (existsSync(chunkFile)) {
          overlayLines.push(JSON.stringify({ question_id: qid, session_index: entry.session_index, cache_file: chunkFile }));
        }
      }
    }
    writeFileSync(overlaySessionMapPath, overlayLines.join("\n") + (overlayLines.length > 0 ? "\n" : ""), "utf8");
  }

  return { state, sessionMapPath, overlaySessionMapPath, receiptsDir };
}

function maybeSealSessionReceipt(input: {
  readonly session: DeduplicatedSession;
  readonly chunksDir: string;
  readonly sessionsDir: string;
  readonly planIdentity: string;
}): void {
  const chunkReceipts: Array<{
    readonly request: SourceStatementRequest;
    readonly rawJson: string;
    readonly receipt: SourceStatementReceipt;
    readonly usage?: OpenAiBatchUsage;
    readonly usd?: number;
  }> = [];
  for (const chunk of input.session.chunks) {
    const path = join(input.chunksDir, `${chunk.customId}.json`);
    if (!existsSync(path)) return;
    const parsed = ChunkReceiptSchema.parse(
      JSON.parse(readBoundedCanonicalUtf8Artifact({ path, maxBytes: 16 * 1024 * 1024, label: "chunk receipt" }))
    );
    chunkReceipts.push({
      request: chunk.source,
      rawJson: parsed.raw_json,
      receipt: parsed.receipt as SourceStatementReceipt,
      ...(parsed.usage === undefined ? {} : { usage: parsed.usage }),
      ...(parsed.usd === undefined ? {} : { usd: parsed.usd })
    });
  }

  const messages = chunkReceipts.flatMap((c) => c.receipt.messages);
  const rejections = chunkReceipts.flatMap((c) => c.receipt.rejections);
  const chunks = chunkReceipts.map((c) => ({
    chunk_index: c.request.chunk_index,
    status: receiptStatusOf(c.receipt.messages, c.receipt.rejections),
    usage:
      c.usage === undefined
        ? null
        : { input_tokens: c.usage.promptTokens, output_tokens: c.usage.completionTokens }
  }));
  const status: SourceStatementReceipt["status"] = receiptStatusOf(messages, rejections);
  const fullReceipt: SourceStatementReceipt = {
    contract: SOURCE_STATEMENTS_CONTRACT,
    session_id: input.session.sessionId,
    status,
    messages,
    rejections,
    chunks
  };
  assertSourceStatementSessionReceipt({
    session_id: input.session.sessionId,
    messages: input.session.messages,
    receipt: fullReceipt,
    responses: chunkReceipts.map((c) => ({
      request: c.request,
      rawJson: c.rawJson,
      ...(c.usage === undefined
        ? {}
        : { usage: { input_tokens: c.usage.promptTokens, output_tokens: c.usage.completionTokens } })
    }))
  });
  const dest = join(input.sessionsDir, `${input.session.sessionId}.json`);
  replaceBytesDurable({
    destination: dest,
    bytes: Buffer.from(JSON.stringify(fullReceipt), "utf8"),
    ownerIdentity: input.planIdentity,
    temporaryDirectory: dirname(dest)
  });
}

export function readSourceStatementsSessionReceipt(
  workRoot: string,
  sessionId: string
): SourceStatementReceipt | undefined {
  if (!/^[a-f0-9]{64}$/u.test(sessionId)) {
    throw new AlayaError("VALIDATION", "invalid session_id format");
  }
  const path = join(workRoot, "receipts", "sessions", `${sessionId}.json`);
  if (!existsSync(path)) return undefined;
  return JSON.parse(readFileSync(path, "utf8")) as SourceStatementReceipt;
}

function receiptStatusOf(
  messages: SourceStatementReceipt["messages"],
  rejections: SourceStatementReceipt["rejections"]
): SourceStatementReceipt["status"] {
  if (messages.length > 0 && messages.every((m) => m.status === "failed")) return "failed";
  return rejections.length > 0 || messages.some((m) => m.status !== "complete") ? "partial" : "complete";
}
