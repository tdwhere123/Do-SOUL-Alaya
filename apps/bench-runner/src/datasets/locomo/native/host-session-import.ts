import { fieldContractSha256 } from "@do-soul/alaya-core";
import {
  AlayaError, HOST_SESSION_LIMITS, HostSessionCaptureRequestSchema, hostSessionContainerKey,
  hostSessionRoundSource, pairHostSessionRounds, type HostSessionMessage
} from "@do-soul/alaya-protocol";
import { SOURCE_STATEMENTS_PROMPT } from "@do-soul/alaya-soul";
import { sourceStatementRequests } from "../../../runs/extraction/source-statement-request.js";
import { extractSessions, type LocomoSample, type LocomoSession } from "../dataset.js";
import { loadVerifiedLocomo } from "../fetch.js";
import { buildLocomoSessionMessages } from "../runner-utils.js";

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August",
  "September", "October", "November", "December"];

/** The dataset gives English local clock readings with no zone. The benchmark binds them as UTC at minute precision. */
export function parseLocomoSessionDateTime(raw: string): string {
  const match = /^(\d{1,2}):(\d{2})[ \t]*(am|pm)[ \t]+on[ \t]+(\d{1,2})[ \t]+([A-Za-z]+),[ \t]*(\d{4})$/u.exec(raw);
  if (match === null || match[0] !== raw) throw new AlayaError("VALIDATION", "unsupported LoCoMo session timestamp");
  const hour = Number(match[1]), minute = Number(match[2]), day = Number(match[4]);
  const month = MONTHS.indexOf(match[5]!), year = Number(match[6]);
  if (hour < 1 || hour > 12 || minute > 59 || month < 0 || year < 1 || day < 1 || day > 31) {
    throw new AlayaError("VALIDATION", "invalid LoCoMo session timestamp");
  }
  const date = new Date(0);
  date.setUTCFullYear(year, month, day);
  date.setUTCHours(hour % 12 + (match[3] === "pm" ? 12 : 0), minute);
  if (date.getUTCMonth() !== month || date.getUTCDate() !== day) {
    throw new AlayaError("VALIDATION", "invalid LoCoMo session calendar date");
  }
  return date.toISOString();
}

function nativeSession(sampleId: string, session: LocomoSession) {
  if (session.date_time === null) throw new AlayaError("VALIDATION", "missing LoCoMo session timestamp");
  const timestamp = parseLocomoSessionDateTime(session.date_time);
  const ordinal = Number(session.session_id.slice("session_".length));
  if (!Number.isSafeInteger(ordinal) || ordinal < 1) {
    throw new AlayaError("VALIDATION", "invalid LoCoMo session ordinal");
  }
  const container = { scope: "locomo10", id: `${sampleId}:s${ordinal}` };
  const containerKey = hostSessionContainerKey(container, fieldContractSha256);
  const conversation = buildLocomoSessionMessages(session, timestamp);
  const messages = conversation.map((message, position): HostSessionMessage => ({
    message_id: message.message_id, role: "user", position, content: message.content,
    completeness: "complete", fidelity: "original_bytes", host_reported_at: timestamp,
    semantic_dependencies: []
  }));
  const { rounds, pendingFrom } = pairHostSessionRounds(messages, true);
  if (pendingFrom !== null || rounds.length !== messages.length ||
      rounds.some((round, index) => round.length !== 1 || round[0] !== index)) {
    throw new AlayaError("CONFLICT", "LoCoMo turns did not form one host round per dialogue");
  }
  const roots = messages.map((message, index) => hostSessionRoundSource(container, containerKey, index, [message]));
  const captures = [];
  for (let start = 0; start < messages.length; start += HOST_SESSION_LIMITS.messagesPerRequest) {
    const window = messages.slice(start, start + HOST_SESSION_LIMITS.messagesPerRequest);
    captures.push(HostSessionCaptureRequestSchema.parse({ container, messages: window,
      closes_tail: start + window.length === messages.length }));
  }
  return { ordinal, timestamp, containerKey, roots, captures, requests: sourceStatementRequests(conversation) };
}

function nativeConversation(sample: LocomoSample) {
  if (!/^[A-Za-z0-9_-]+$/u.test(sample.sample_id)) {
    throw new AlayaError("VALIDATION", "LoCoMo sample id cannot identify an isolated workspace");
  }
  const sessions = extractSessions(sample.conversation).map(session => nativeSession(sample.sample_id, session));
  // Some samples retain dates for sessions with no recorded dialogue.
  const questionDate = sessions.filter(session => session.roots.length > 0).map(session => session.timestamp).sort().at(-1);
  const roots = sessions.flatMap(session => session.roots);
  const ids = roots.map(root => root.occurrences[0]!.occurrence_id);
  if (questionDate === undefined || roots.length === 0 || new Set(ids).size !== roots.length ||
      new Set(sessions.map(session => session.ordinal)).size !== sessions.length) {
    throw new AlayaError("CONFLICT", "LoCoMo conversation has missing or duplicate source identities");
  }
  if (sample.qa.some(qa => qa.category < 1 || qa.category > 5)) {
    throw new AlayaError("VALIDATION", "LoCoMo QA category is outside the benchmark contract");
  }
  return { sample, sessions, questionDate, workspaceId: `locomo10:${sample.sample_id}` };
}
export type NativeLocomoConversation = ReturnType<typeof nativeConversation>;

export async function loadNativeLocomo(options: Parameters<typeof loadVerifiedLocomo>[1]) {
  const dataset = await loadVerifiedLocomo("locomo10", options);
  const conversations = dataset.conversations.map(nativeConversation);
  const { conversation_count, qa_total, dialogue_total } = dataset.metadata;
  const questions = conversations.reduce((sum, row) => sum + row.sample.qa.length, 0);
  const turns = conversations.reduce((sum, row) => sum + row.sessions.reduce((n, session) => n + session.roots.length, 0), 0);
  if (conversations.length !== conversation_count || questions !== qa_total || turns !== dialogue_total ||
      new Set(conversations.map(row => row.workspaceId)).size !== conversations.length) {
    throw new AlayaError("CONFLICT", "LoCoMo dataset inventory differs from the metadata pin");
  }
  return { sha256: dataset.sha256, conversations };
}
export type NativeLocomoDataset = Awaited<ReturnType<typeof loadNativeLocomo>>;

export function locomoStatementWorkset(dataset: NativeLocomoDataset) {
  return dataset.conversations.flatMap(({ sample, sessions }) => sessions.filter(session => session.roots.length > 0)
    .map(session => ({ dataset_sha256: dataset.sha256, question_id: sample.sample_id, session_index: session.ordinal - 1,
      session_id: session.requests[0]?.source.session_id ?? null, recorded_at: session.timestamp,
      system_prompt: SOURCE_STATEMENTS_PROMPT, requests: session.requests })));
}
