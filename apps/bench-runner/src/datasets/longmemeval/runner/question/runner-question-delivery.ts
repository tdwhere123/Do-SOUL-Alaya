import type { LongMemEvalQuestion } from "../../ingestion/dataset.js";
import { isEnvFlagDisabled, parseEnvBoolean } from "@do-soul/alaya-protocol";
import { buildLongMemEvalSidecarKey, type LongMemEvalSidecarEntry } from "../runner-helpers.js";
import { scoreQaQuestion, type QaDeliveredCandidate, type QaQuestionVerdict } from "../../../../runs/qa/qa-harness.js";
import type { QaChatFn } from "../../../../runs/qa/qa-chat.js";
import { publicRecallReaderExtras } from "../../../../runs/qa/qa-answer-context.js";
import { normalizeQaDeliveryContent } from "./delivery/qa-delivery-content.js";
import { dumpQaDeliveryDiagnostic } from "./delivery/qa-delivery-diagnostics.js";
import type { LongMemEvalGoldObjectIdentity } from
  "../../../../diagnostics/gold-object-identities.js";

const BENCH_PROFILE_ENV = "ALAYA_BENCH_PROFILE";
export const WIDE_QA_DELIVERY_QUESTION_TYPES = new Set([
  "knowledge-update",
  "multi-session",
  "locomo-aggregation"
]);

export function shouldDedupQaDelivery(): boolean {
  return !isEnvFlagDisabled(
    process.env.ALAYA_BENCH_QA_DEDUP_DELIVERY,
    "ALAYA_BENCH_QA_DEDUP_DELIVERY"
  );
}

export function resolveQaDeliveryBudget(questionType: string): {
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
  const useWideDelivery =
    parseEnvBoolean(process.env.ALAYA_BENCH_QA_WIDE_AGG, "ALAYA_BENCH_QA_WIDE_AGG") &&
    WIDE_QA_DELIVERY_QUESTION_TYPES.has(questionType);
  return {
    deliverK: useWideDelivery ? 20 : 10,
    useWideDelivery
  };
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
  const deliveryCandidates = buildDeliveryCandidates(input.results, lookupCandidate);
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
  results: readonly QaSourceRecallPointer[],
  lookupCandidate: QaCandidateLookup
): QaSourceCandidate[] {
  const candidates: QaSourceCandidate[] = [];
  for (const [index, result] of results.entries()) {
    const objectKind = result.object_kind ?? "memory_entry";
    if (!isDeliverableObjectKind(objectKind)) continue;
    const objectId = publicRecallObjectId(result);
    if (objectId === undefined) continue;
    const entry = objectKind === "source_evidence"
      ? undefined
      : lookupCandidate(objectKind, objectId);
    const preview = typeof result.content_preview === "string" ? result.content_preview : "";
    candidates.push({
      objectId,
      objectKind,
      content: preview.length > 0 ? preview : entry?.content ?? "",
      sessionId: entry?.sessionId ?? null,
      sourceRank: index + 1,
      ...(entry?.eventDate === undefined ? {} : { eventDate: entry.eventDate }),
      ...(result.source_time === undefined ? {} : { source_time: result.source_time }),
      ...(result.source_disclosure === undefined ? {} : { source_disclosure: result.source_disclosure }),
      ...(result.recorded_at === undefined ? {} : { recorded_at: result.recorded_at })
    });
  }
  return candidates;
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
  const goldOnlyRequested = parseEnvBoolean(
    process.env.ALAYA_BENCH_DELIVER_GOLD_ONLY,
    "ALAYA_BENCH_DELIVER_GOLD_ONLY"
  );
  const delivered = selectInitialQaDelivery(
    candidates.deliveryCandidates,
    candidates.goldOnly,
    input.question.question_type,
    goldOnlyRequested
  );
  return {
    delivered: goldOnlyRequested && shouldDedupQaDelivery()
      ? dedupeQaDeliveredCandidates(delivered)
      : delivered,
    goldEligibleCandidates: candidates.goldEligibleCandidates
  };
}

function selectInitialQaDelivery(
  deliveryCandidates: readonly QaSourceCandidate[],
  goldOnly: QaSourceCandidate[],
  questionType: string,
  goldOnlyRequested: boolean
): QaDeliveredCandidate[] {
  const { deliverK } = resolveQaDeliveryBudget(questionType);
  const deliveryPool =
    parseEnvBoolean(process.env.ALAYA_BENCH_QA_SESSION_SPREAD, "ALAYA_BENCH_QA_SESSION_SPREAD")
      ? selectSessionSpread(deliveryCandidates)
      : deliveryCandidates;
  return goldOnlyRequested
    ? goldOnly
    : shouldDedupQaDelivery()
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
}): Promise<QaQuestionVerdict | undefined> {
  const { results, goldMemoryIds, goldObjectIdentities, sidecar, isAbstention } = input;
  if (input.qaChat === undefined) {
    return undefined;
  }
  const { delivered, goldEligibleCandidates } = resolveQaDeliverySelection({
    question: input.question,
    results,
    goldMemoryIds,
    goldObjectIdentities,
    sidecar
  });
  const extras = publicRecallReaderExtras(input.recallResponse);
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
