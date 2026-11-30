import type { LongMemEvalQuestion } from "../../ingestion/dataset.js";
import { isEnvFlagDisabled, parseEnvBoolean } from "@do-soul/alaya-protocol";
import { buildLongMemEvalSidecarKey, type LongMemEvalSidecarEntry } from "../runner-helpers.js";
import { scoreQaQuestion, type QaDeliveredCandidate, type QaQuestionVerdict } from "../../../../runs/qa/qa-harness.js";
import type { QaChatFn } from "../../../../runs/qa/qa-chat.js";
import { publicRecallReaderExtras, selectReaderCalculationDisclosure } from "../../../../runs/qa/qa-answer-context.js";
import type { GroundingAdmission } from "../../../../runs/qa/qa-task-evidence-admission.js";
import { normalizePublicQaPassages } from "../../../../runs/qa/qa-session-passage-pack.js";
import { collectPublicRecallRows, publicRecallContentText } from "../../../../runs/qa/qa-public-recall.js";
import {
  runGroundedTaskEvidenceRecall,
  shouldRunTaskEvidenceGrounding
} from "../../../../runs/qa/qa-task-evidence-grounding.js";
import { bindCallerTaskEvidence } from "@do-soul/alaya-core";
import type { BenchRecallOptions, BenchWorkspaceHandle } from "../../../../harness/daemon.js";
import { normalizeQaDeliveryContent } from "./delivery/qa-delivery-content.js";
import { dumpQaDeliveryDiagnostic } from "./delivery/qa-delivery-diagnostics.js";
import type { LongMemEvalGoldObjectIdentity } from
  "../../../../diagnostics/gold-object-identities.js";

const BENCH_PROFILE_ENV = "ALAYA_BENCH_PROFILE";

export function shouldDedupQaDelivery(): boolean {
  return !isEnvFlagDisabled(
    process.env.ALAYA_BENCH_QA_DEDUP_DELIVERY,
    "ALAYA_BENCH_QA_DEDUP_DELIVERY"
  );
}

export function resolveQaDeliveryBudget(): {
  readonly deliverK: number;
  readonly useWideDelivery: boolean;
} {
  const deliverKRaw = Number(process.env.ALAYA_BENCH_QA_DELIVER_K);
  if (Number.isFinite(deliverKRaw) && deliverKRaw > 0) {
    return {
      deliverK: Math.floor(deliverKRaw),
      useWideDelivery: true
    };
  }
  return { deliverK: 10, useWideDelivery: false };
}

function qaDeliveryIdentity(candidate: QaDeliveredCandidate): string | null {
  const normalizedContent = normalizeQaDeliveryContent(candidate.content);
  if (normalizedContent.length === 0) {
    return null;
  }
  return `${candidate.eventDate?.trim() ?? ""}\u0000${normalizedContent}`;
}

export function dedupeQaDeliveredCandidates(
  delivered: readonly QaDeliveredCandidate[],
  maxCandidates = Number.POSITIVE_INFINITY
): QaDeliveredCandidate[] {
  const seen = new Set<string>();
  const unique: QaDeliveredCandidate[] = [];
  for (const candidate of delivered) {
    const key = qaDeliveryIdentity(candidate);
    if (key === null || seen.has(key)) {
      continue;
    }
    seen.add(key);
    unique.push(candidate);
    if (unique.length >= maxCandidates) {
      break;
    }
  }
  return unique;
}

interface QaSourceRecallPointer {
  readonly object_id?: string;
  readonly object_kind?: string | null;
  readonly content_preview?: string;
  readonly extra_fragments?: unknown;
  readonly fragments?: unknown;
  readonly source_time?: QaDeliveredCandidate["source_time"];
  readonly source_disclosure?: unknown;
  readonly recorded_at?: string | null;
  readonly target?: { readonly kind?: string; readonly root_id?: string; readonly object_id?: string };
}

interface QaSidecarContent {
  readonly content?: string;
  readonly sessionId?: string | null;
  readonly eventDate?: string;
}

// sessionId stays a present string | null (not optional) so the session-spread
// generic still narrows; the looser QaDeliveredCandidate is a supertype.
interface QaSourceCandidate extends QaDeliveredCandidate {
  readonly sessionId: string | null;
}

type QaCandidateLookup = (
  objectKind: LongMemEvalSidecarEntry["objectKind"],
  objectId: string
) => QaSidecarContent | undefined;

interface QaDeliveryCandidateSets {
  readonly deliveryCandidates: QaSourceCandidate[];
  readonly memoryEntryCandidates: QaSourceCandidate[];
  readonly goldEligibleCandidates: QaSourceCandidate[];
  readonly goldOnly: QaSourceCandidate[];
}

/** Build the QA delivery candidate sets, ranking against the FULL recall list
 * rather than the memory_entry-filtered subsequence so a non-memory_entry
 * pointer ranked above does not understate sourceRank (and the gold-only path
 * carries sessionId + the gold's original recall rank). Pure: callers select
 * the final delivered set from these. */
export function buildQaDeliveredCandidates(input: {
  readonly results: readonly QaSourceRecallPointer[];
  readonly goldMemoryIds?: readonly string[];
  readonly goldObjectIdentities?: readonly LongMemEvalGoldObjectIdentity[];
  readonly lookupMemoryEntry: (objectId: string) => QaSidecarContent | undefined;
  readonly lookupCandidate?: (
    objectKind: LongMemEvalSidecarEntry["objectKind"],
    objectId: string
  ) => QaSidecarContent | undefined;
}): QaDeliveryCandidateSets {
  const lookupCandidate = resolveQaCandidateLookup(input);
  const rankByIdentity = indexCandidateRanks(input.results);
  const goldObjects = input.goldObjectIdentities ??
    (input.goldMemoryIds ?? []).map((objectId) => ({
      objectId,
      objectKind: "memory_entry" as const
    }));
  const deliveryCandidates = buildDeliveryCandidates(input.results);
  return {
    deliveryCandidates,
    memoryEntryCandidates: buildMemoryEntryCandidates(input.results, input.lookupMemoryEntry),
    goldEligibleCandidates: deliveryCandidates.filter((candidate) =>
      candidate.objectKind === "memory_entry" ||
      candidate.objectKind === "evidence_capsule"),
    goldOnly: buildGoldOnlyCandidates(
      goldObjects,
      lookupCandidate,
      rankByIdentity
    )
  };
}

function resolveQaCandidateLookup(input: Parameters<typeof buildQaDeliveredCandidates>[0]): QaCandidateLookup {
  return (objectKind, objectId) =>
    input.lookupCandidate?.(objectKind, objectId) ??
    (objectKind === "memory_entry" ? input.lookupMemoryEntry(objectId) : undefined);
}

function isDeliverableObjectKind(
  objectKind: string
): objectKind is NonNullable<QaDeliveredCandidate["objectKind"]> {
  return objectKind === "memory_entry" ||
    objectKind === "synthesis_capsule" ||
    objectKind === "evidence_capsule" ||
    objectKind === "source_evidence";
}

function publicRecallObjectId(result: QaSourceRecallPointer): string | undefined {
  if (typeof result.object_id === "string" && result.object_id.length > 0) return result.object_id;
  const rootId = result.target?.root_id;
  return typeof rootId === "string" && rootId.length > 0 ? rootId : undefined;
}

function buildDeliveryCandidates(
  results: readonly QaSourceRecallPointer[]
): QaSourceCandidate[] {
  const candidates: QaSourceCandidate[] = [];
  for (const [index, result] of results.entries()) {
    const objectKind = result.object_kind ?? "memory_entry";
    if (!isDeliverableObjectKind(objectKind)) continue;
    const objectId = publicRecallObjectId(result);
    if (objectId === undefined) continue;
    const preview = publicRecallContentText(result as Record<string, unknown>);
    candidates.push({
      objectId,
      objectKind,
      content: preview,
      sessionId: null,
      sourceRank: index + 1,
      ...(result.source_time === undefined ? {} : { source_time: result.source_time }),
      ...(result.source_disclosure === undefined ? {} : { source_disclosure: result.source_disclosure }),
      ...(result.recorded_at === undefined ? {} : { recorded_at: result.recorded_at })
    });
  }
  return normalizePublicQaPassages(candidates) as QaSourceCandidate[];
}

function buildMemoryEntryCandidates(
  results: readonly QaSourceRecallPointer[],
  lookupMemoryEntry: (objectId: string) => QaSidecarContent | undefined
): QaSourceCandidate[] {
  const candidates: QaSourceCandidate[] = [];
  for (const [index, result] of results.entries()) {
    if ((result.object_kind ?? "memory_entry") !== "memory_entry") continue;
    if (result.object_id === undefined) continue;
    const entry = lookupMemoryEntry(result.object_id);
    candidates.push({
      objectId: result.object_id,
      content: entry?.content ?? "",
      sessionId: entry?.sessionId ?? null,
      sourceRank: index + 1,
      ...(entry?.eventDate === undefined ? {} : { eventDate: entry.eventDate })
    });
  }
  return candidates;
}

function indexCandidateRanks(
  results: readonly QaSourceRecallPointer[]
): ReadonlyMap<string, number> {
  const ranks = new Map<string, number>();
  for (const [index, pointer] of results.entries()) {
    const objectKind = pointer.object_kind ?? "memory_entry";
    if (objectKind !== "memory_entry" && objectKind !== "evidence_capsule") continue;
    if (pointer.object_id === undefined) continue;
    const key = buildLongMemEvalSidecarKey(objectKind, pointer.object_id);
    ranks.set(key, ranks.get(key) ?? index + 1);
  }
  return ranks;
}

function buildGoldOnlyCandidates(
  goldObjects: readonly LongMemEvalGoldObjectIdentity[],
  lookupCandidate: QaCandidateLookup,
  rankByIdentity: ReadonlyMap<string, number>
): QaSourceCandidate[] {
  return goldObjects.map((gold) => {
    const entry = lookupCandidate(gold.objectKind, gold.objectId);
    const goldRank = rankByIdentity.get(
      buildLongMemEvalSidecarKey(gold.objectKind, gold.objectId)
    );
    return {
      objectId: gold.objectId,
      objectKind: gold.objectKind,
      content: entry?.content ?? "",
      sessionId: entry?.sessionId ?? null,
      ...(goldRank === undefined ? {} : { sourceRank: goldRank }),
      ...(entry?.eventDate === undefined ? {} : { eventDate: entry.eventDate })
    };
  });
}

/** Round-robin across the source sessions of the recalled pool so one
 * high-match session can't bury other answer sessions' gold below the delivery
 * budget. Reshapes QA delivery selection only (post-recall); recall-service is
 * untouched. Pair with a wide ALAYA_BENCH_RECALL_MAXK so the deep gold is in
 * the pool to redistribute. */
function selectSessionSpread<T extends { readonly sessionId: string | null }>(
  pool: readonly T[]
): T[] {
  const bySession = new Map<string, T[]>();
  for (const pointer of pool) {
    const sessionId = pointer.sessionId ?? "?";
    const bucket = bySession.get(sessionId);
    if (bucket === undefined) bySession.set(sessionId, [pointer]);
    else bucket.push(pointer);
  }
  // Map insertion order = each session's first (best) fusion rank.
  const buckets = [...bySession.values()];
  const picked: T[] = [];
  for (let depth = 0; ; depth += 1) {
    let progressed = false;
    for (const bucket of buckets) {
      const item = bucket[depth];
      if (item !== undefined) {
        picked.push(item);
        progressed = true;
      }
    }
    if (!progressed) break;
  }
  return picked;
}

export function isBenchProfileEnabled(): boolean {
  return parseEnvBoolean(process.env[BENCH_PROFILE_ENV], BENCH_PROFILE_ENV);
}

interface PhaseTimer {
  readonly tick: () => bigint;
  readonly record: (name: string, started: bigint) => void;
  readonly format: () => string;
}

export function createPhaseTimer(): PhaseTimer {
  const samples: Array<{ name: string; ms: number }> = [];
  return {
    tick: () => process.hrtime.bigint(),
    record: (name: string, started: bigint) => {
      const elapsedNs = process.hrtime.bigint() - started;
      const ms = Number(elapsedNs) / 1_000_000;
      samples.push({ name, ms });
    },
    format: () => samples.map((s) => `${s.name}=${s.ms.toFixed(1)}ms`).join(" ")
  };
}


interface QaDeliverySelection {
  readonly delivered: QaDeliveredCandidate[];
  readonly goldEligibleCandidates: QaSourceCandidate[];
}

function resolveQaDeliverySelection(input: {
  readonly question: LongMemEvalQuestion;
  readonly results: readonly QaSourceRecallPointer[];
  readonly goldMemoryIds: readonly string[];
  readonly goldObjectIdentities: readonly LongMemEvalGoldObjectIdentity[];
  readonly sidecar: ReadonlyMap<string, LongMemEvalSidecarEntry>;
}): QaDeliverySelection {
  const candidates = buildQaDeliveredCandidates({
    results: input.results,
    goldMemoryIds: input.goldMemoryIds,
    goldObjectIdentities: input.goldObjectIdentities,
    lookupMemoryEntry: (objectId) =>
      input.sidecar.get(buildLongMemEvalSidecarKey("memory_entry", objectId)),
    lookupCandidate: (objectKind, objectId) =>
      input.sidecar.get(buildLongMemEvalSidecarKey(objectKind, objectId))
  });
  const delivered = selectInitialQaDelivery(candidates.deliveryCandidates);
  return {
    delivered,
    goldEligibleCandidates: candidates.goldEligibleCandidates
  };
}

function selectInitialQaDelivery(
  deliveryCandidates: readonly QaSourceCandidate[]
): QaDeliveredCandidate[] {
  const { deliverK } = resolveQaDeliveryBudget();
  const deliveryPool =
    parseEnvBoolean(process.env.ALAYA_BENCH_QA_SESSION_SPREAD, "ALAYA_BENCH_QA_SESSION_SPREAD")
      ? selectSessionSpread(deliveryCandidates)
      : deliveryCandidates;
  return shouldDedupQaDelivery()
    ? dedupeQaDeliveredCandidates(deliveryPool, deliverK)
    : deliveryPool.slice(0, deliverK);
}

export async function scoreLongMemEvalQaIfRequested(input: {
  readonly question: LongMemEvalQuestion;
  readonly qaChat?: QaChatFn;
  readonly qaJudgeChat?: QaChatFn;
  readonly isAbstention: boolean;
  readonly results: readonly QaSourceRecallPointer[];
  readonly goldMemoryIds: readonly string[];
  readonly goldObjectIdentities: readonly LongMemEvalGoldObjectIdentity[];
  readonly sidecar: ReadonlyMap<string, LongMemEvalSidecarEntry>;
  readonly recallResponse?: unknown;
  readonly workspace?: BenchWorkspaceHandle;
  readonly recallOptions?: BenchRecallOptions;
}): Promise<QaQuestionVerdict | undefined> {
  const goldMemoryIds = input.goldMemoryIds;
  const goldObjectIdentities = input.goldObjectIdentities;
  const sidecar = input.sidecar;
  const isAbstention = input.isAbstention;
  if (input.qaChat === undefined) {
    return undefined;
  }
  const grounded = await maybeGroundLongMemEvalQa(input);
  const { delivered, goldEligibleCandidates } = resolveQaDeliverySelection({
    question: input.question,
    results: grounded.results,
    goldMemoryIds,
    goldObjectIdentities,
    sidecar
  });
  const rawExtras = publicRecallReaderExtras(grounded.recallResponse);
  const calculation = selectReaderCalculationDisclosure(grounded.recallResponse, grounded.admission);
  const extras = {
    ...(rawExtras.memberIndex === undefined ? {} : { memberIndex: rawExtras.memberIndex }),
    ...(calculation === undefined ? {} : { calculation })
  };
  const qaVerdict = await scoreQaQuestion(
    {
      questionId: input.question.question_id,
      questionType: input.question.question_type,
      isAbstention,
      question: input.question.question,
      questionDate: input.question.question_date,
      goldAnswer: input.question.answer,
      delivered,
      ...extras
    },
    input.qaChat,
    input.qaJudgeChat ?? input.qaChat
  );
  if (process.env.ALAYA_BENCH_QA_DUMP !== undefined) {
    dumpQaDeliveryDiagnostic({
      dumpPath: process.env.ALAYA_BENCH_QA_DUMP,
      question: input.question,
      qaVerdict,
      goldObjectIdentities,
      goldEligibleCandidates,
      delivered
    });
  }
  return qaVerdict;
}

async function maybeGroundLongMemEvalQa(input: {
  readonly question: LongMemEvalQuestion;
  readonly qaChat?: QaChatFn;
  readonly results: readonly QaSourceRecallPointer[];
  readonly recallResponse?: unknown;
  readonly workspace?: BenchWorkspaceHandle;
  readonly recallOptions?: BenchRecallOptions;
}): Promise<{ readonly results: readonly QaSourceRecallPointer[]; readonly recallResponse: unknown; readonly admission?: GroundingAdmission }> {
  const initialRecall = input.recallResponse ?? { results: input.results };
  if (input.qaChat === undefined || input.workspace === undefined) {
    return { results: input.results, recallResponse: input.recallResponse };
  }
  if (!shouldRunTaskEvidenceGrounding({
    qaChat: input.qaChat,
    runFollowupRecall: async () => initialRecall,
    initialRecall
  })) {
    return { results: input.results, recallResponse: input.recallResponse };
  }
  const grounded = await runGroundedTaskEvidenceRecall({
    question: input.question.question,
    questionDate: input.question.question_date,
    initialRecall,
    chat: input.qaChat,
    workspaceId: input.workspace.workspaceId,
    chunkedGrounding: true,
    runBridgeRecall: async ({ query }) => input.workspace!.recall(query, { maxResults: 16 }),
    runFollowupRecall: async (taskEvidence) => input.workspace!.recall(input.question.question, {
      ...input.recallOptions,
      maxResults: Math.max(input.recallOptions?.maxResults ?? resolveQaDeliveryBudget().deliverK, 48),
      task_evidence: bindCallerTaskEvidence(taskEvidence)
    })
  });
  const rows = collectPublicRecallRows(grounded.finalRecall);
  return {
    results: rows.length > 0 ? rows : input.results,
    recallResponse: grounded.finalRecall,
    admission: grounded.admission
  };
}
