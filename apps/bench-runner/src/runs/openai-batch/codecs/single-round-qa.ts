import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import {
  AlayaError,
  SOURCE_DISCLOSURE_CODEC_VERSION,
  SOURCE_DISCLOSURE_DELTA_CODEC_VERSION,
  SourceDisclosureSchema,
  sourceDisclosure,
  type SourceDisclosure
} from "@do-soul/alaya-protocol";
import { buildQaAnswerContextReceipt } from "../../qa/qa-answer-context.js";
import { buildAnswerPrompt, type QaDeliveredCandidate, type QaPromptMode } from "../../qa/qa-harness.js";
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

const MemberIndexItemSchema = z
  .object({
    label: z.string().optional(),
    root_id: z.string().optional(),
    date: z.string().nullable().optional(),
    line: z.string(),
    producer: z.string().optional(),
    in_pool: z.boolean().optional()
  })
  .passthrough();

const SourceTimeEntrySchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("known"), at: z.string() }).strict(),
  z.object({ kind: z.literal("unknown"), reason: z.string() }).strict()
]);

const SourceDisclosureDeltaSlotSchema = z
  .object({
    v: z.literal(SOURCE_DISCLOSURE_DELTA_CODEC_VERSION),
    "1": z.unknown().optional(),
    "2": z.unknown().optional(),
    "3": z.unknown().optional(),
    "4": z.unknown().optional(),
    "5": z.unknown().optional(),
    "6": z.unknown().optional(),
    "7": z.unknown().optional(),
    "8": z.unknown().optional()
  })
  .strict();

const SourceDisclosureSlotSchema = z.union([SourceDisclosureSchema, SourceDisclosureDeltaSlotSchema]);

const DeliveredCandidateSchema = z
  .object({
    objectId: z.string(),
    objectKind: z.enum(["memory_entry", "synthesis_capsule", "evidence_capsule"]).optional(),
    content: z.string(),
    eventDate: z.string().optional(),
    sessionId: z.string().nullable().optional(),
    sourceRank: z.number().int().positive().optional(),
    source_time: SourceTimeEntrySchema.optional(),
    source_disclosure: SourceDisclosureSlotSchema.optional(),
    recorded_at: z.string().nullable().optional()
  })
  .passthrough();

const FirstPageResultSchema = z
  .object({
    target: z.union([
      z.object({ kind: z.literal("source_evidence"), root_id: z.string().min(1) }).passthrough(),
      z.object({ kind: z.string().min(1), object_id: z.string().min(1) }).passthrough()
    ]),
    object_kind: z.string().optional(),
    content_preview: z.string(),
    source_time: SourceTimeEntrySchema.optional(),
    source_disclosure: SourceDisclosureSlotSchema.optional(),
    recorded_at: z.string().nullable().optional()
  })
  .passthrough();

export const SingleRoundDeliveryRowSchema = z
  .object({
    question_id: z.string().min(1),
    question_type: z.string().min(1),
    is_abstention: z.boolean().default(false),
    question: z.string().min(1),
    question_date: z.string().default(""),
    gold_answer: z.string().default(""),
    delivered: z.array(DeliveredCandidateSchema).optional(),
    page1: z.array(DeliveredCandidateSchema).optional(),
    first_page: z
      .object({
        results: z.array(FirstPageResultSchema),
        member_index: z.array(MemberIndexItemSchema).optional()
      })
      .passthrough()
      .nullable()
      .optional(),
    member_index: z.array(MemberIndexItemSchema).optional(),
    cohort: z.string().optional(),
    category: z.union([z.number().int(), z.string()]).optional()
  })
  .passthrough();

export type SingleRoundDeliveryRow = z.infer<typeof SingleRoundDeliveryRowSchema>;

export interface SingleRoundAnsweredRow {
  readonly custom_id: string;
  readonly question_id: string;
  readonly question_type: string;
  readonly is_abstention: boolean;
  readonly question: string;
  readonly question_date: string;
  readonly gold_answer: string;
  readonly model_answer: string;
  readonly context_chars: number;
  readonly context_clipped: boolean;
  readonly cohort?: string;
  readonly category?: number | string;
  readonly status: "answered" | "failed";
  readonly error?: string;
  readonly usage?: OpenAiBatchUsage;
  readonly usd?: number;
}

export interface PreparedSingleRoundQaWorkset {
  readonly plan: OpenAiBatchPlan;
  readonly rowsByCustomId: ReadonlyMap<
    string,
    {
      readonly row: SingleRoundDeliveryRow;
      readonly contextChars: number;
      readonly contextClipped: boolean;
    }
  >;
}

type SingleRoundCandidateInput = z.infer<typeof DeliveredCandidateSchema>;
type FirstPageResultInput = z.infer<typeof FirstPageResultSchema>;

function mapFirstPageResultsToCandidates(
  results: readonly FirstPageResultInput[] | undefined
): SingleRoundCandidateInput[] {
  if (results === undefined) return [];
  return results.map((result, index) => {
    const objectId = result.target.kind === "source_evidence"
      ? String((result.target as { readonly root_id: string }).root_id)
      : String((result.target as { readonly object_id: string }).object_id);
    const objectKind =
      result.object_kind === "memory_entry" ||
      result.object_kind === "synthesis_capsule" ||
      result.object_kind === "evidence_capsule"
        ? result.object_kind
        : undefined;
    return {
      objectId,
      ...(objectKind === undefined ? {} : { objectKind }),
      content: result.content_preview,
      sourceRank: index + 1,
      ...(result.source_time === undefined ? {} : { source_time: result.source_time }),
      ...(result.source_disclosure === undefined ? {} : { source_disclosure: result.source_disclosure }),
      ...(result.recorded_at === undefined ? {} : { recorded_at: result.recorded_at })
    };
  });
}

function decodeDisclosureSlot(
  rawSlot: unknown,
  anchor: SourceDisclosure | undefined
): SourceDisclosure | undefined {
  if (Array.isArray(rawSlot)) {
    const parsed = SourceDisclosureSchema.safeParse(rawSlot);
    return parsed.success ? parsed.data : undefined;
  }
  const deltaParsed = SourceDisclosureDeltaSlotSchema.safeParse(rawSlot);
  if (!deltaParsed.success || anchor === undefined) return undefined;
  const delta = deltaParsed.data;
  const tuple = [
    SOURCE_DISCLOSURE_CODEC_VERSION,
    Object.hasOwn(delta, "1") && delta["1"] !== undefined ? delta["1"] : anchor[1],
    Object.hasOwn(delta, "2") && delta["2"] !== undefined ? delta["2"] : anchor[2],
    Object.hasOwn(delta, "3") && delta["3"] !== undefined ? delta["3"] : anchor[3],
    Object.hasOwn(delta, "4") && delta["4"] !== undefined ? delta["4"] : anchor[4],
    Object.hasOwn(delta, "5") && delta["5"] !== undefined ? delta["5"] : anchor[5],
    Object.hasOwn(delta, "6") && delta["6"] !== undefined ? delta["6"] : anchor[6],
    Object.hasOwn(delta, "7") && delta["7"] !== undefined ? delta["7"] : anchor[7],
    Object.hasOwn(delta, "8") && delta["8"] !== undefined ? delta["8"] : anchor[8]
  ];
  const parsed = SourceDisclosureSchema.safeParse(tuple);
  return parsed.success ? parsed.data : undefined;
}

function decodePageDisclosures(
  delivered: readonly (QaDeliveredCandidate & Partial<SingleRoundCandidateInput>)[]
): (SourceDisclosure | undefined)[] {
  let anchor: SourceDisclosure | undefined;
  return delivered.map((candidate) => {
    if (candidate.source_disclosure === undefined) return undefined;
    const decoded = decodeDisclosureSlot(candidate.source_disclosure, anchor);
    if (decoded !== undefined) {
      anchor ??= decoded;
    }
    return decoded;
  });
}

function resolveCandidateEventDate(
  candidate: QaDeliveredCandidate & Partial<SingleRoundCandidateInput>,
  decodedDisclosure: SourceDisclosure | undefined
): string | undefined {
  if (typeof candidate.eventDate === "string" && candidate.eventDate.trim().length > 0) {
    return candidate.eventDate;
  }
  if (candidate.source_time !== undefined) {
    const parsedTime = SourceTimeEntrySchema.safeParse(candidate.source_time);
    if (parsedTime.success) {
      return parsedTime.data.kind === "known" && parsedTime.data.at.trim().length > 0
        ? parsedTime.data.at
        : undefined;
    }
  }
  if (decodedDisclosure !== undefined) {
    const disclosedTime = sourceDisclosure(decodedDisclosure).source_time;
    return disclosedTime?.kind === "known" && disclosedTime.at.trim().length > 0
      ? disclosedTime.at
      : undefined;
  }
  if (typeof candidate.recorded_at === "string" && candidate.recorded_at.trim().length > 0) {
    return candidate.recorded_at;
  }
  return undefined;
}

/**
 * Resolve every known source timestamp (`eventDate`, `source_time`, `source_disclosure`,
 * or `recorded_at`) onto `QaDeliveredCandidate.eventDate`, leaving unknown/undisclosed times omitted.
 */
export function normalizeSingleRoundDeliveredCandidates(
  delivered: readonly (QaDeliveredCandidate & Partial<SingleRoundCandidateInput>)[]
): QaDeliveredCandidate[] {
  // Decode the full page's source_disclosure sequence first so earlier results carrying
  // eventDate or source_time never skip capturing the page anchor for later v2 deltas.
  const decodedDisclosures = decodePageDisclosures(delivered);
  return delivered.map((candidate, index) => {
    const eventDate = resolveCandidateEventDate(candidate, decodedDisclosures[index]);
    return {
      objectId: candidate.objectId,
      ...(candidate.objectKind === undefined ? {} : { objectKind: candidate.objectKind }),
      content: candidate.content,
      ...(candidate.sessionId === undefined ? {} : { sessionId: candidate.sessionId }),
      ...(candidate.sourceRank === undefined ? {} : { sourceRank: candidate.sourceRank }),
      ...(eventDate === undefined ? {} : { eventDate })
    };
  });
}

/** Format `page1` slots + optional `member_index` lines into the single-round QA memory context. */
export function formatSingleRoundRecallContext(
  delivered: readonly (QaDeliveredCandidate & Partial<SingleRoundCandidateInput>)[],
  memberIndex?: readonly z.infer<typeof MemberIndexItemSchema>[]
): { readonly context: string; readonly contextChars: number; readonly clipped: boolean } {
  const normalized = normalizeSingleRoundDeliveredCandidates(delivered);
  const base = buildQaAnswerContextReceipt(normalized);
  if (memberIndex === undefined || memberIndex.length === 0) {
    return { context: base.context, contextChars: base.context.length, clipped: base.clipped };
  }
  const rawCap = Number(process.env.ALAYA_BENCH_QA_CONTEXT_CHARS);
  const cap = Number.isFinite(rawCap) && rawCap > 0 ? Math.floor(rawCap) : 60_000;
  const header = base.context.length > 0 ? "\n\n[Member Index]\n" : "[Member Index]\n";
  const lines = memberIndex.map((item, idx) => {
    const label = item.label ?? `M${idx + 1}`;
    const datePart = typeof item.date === "string" && item.date.length > 0 ? ` | recorded=${item.date}` : "";
    return `[${label}${datePart}] ${item.line}`;
  });
  const combined = `${base.context}${header}${lines.join("\n")}`;
  const clipped = base.clipped || combined.length > cap;
  const context = combined.slice(0, cap);
  return { context, contextChars: context.length, clipped };
}

export function parseSingleRoundDeliveryJsonl(jsonl: string): SingleRoundDeliveryRow[] {
  const rows: SingleRoundDeliveryRow[] = [];
  for (const line of jsonl.split("\n")) {
    if (line.trim() === "") continue;
    rows.push(SingleRoundDeliveryRowSchema.parse(JSON.parse(line)));
  }
  return rows;
}

export function prepareSingleRoundQaBatchWorkset(input: {
  readonly rows: readonly SingleRoundDeliveryRow[];
  readonly model?: string;
  readonly limits: OpenAiBatchLimits;
  readonly window?: string;
  readonly offset?: number;
  readonly requestLimit?: number;
  readonly promptMode?: QaPromptMode;
}): PreparedSingleRoundQaWorkset {
  const model = input.model ?? "gpt-4o-mini";
  const start = input.offset ?? 0;
  const sliced = input.requestLimit === undefined ? input.rows.slice(start) : input.rows.slice(start, start + input.requestLimit);
  const rowsByCustomId = new Map<
    string,
    { readonly row: SingleRoundDeliveryRow; readonly contextChars: number; readonly contextClipped: boolean }
  >();
  const lines: OpenAiBatchLine[] = [];

  for (const row of sliced) {
    const delivered = row.delivered ?? row.page1 ?? mapFirstPageResultsToCandidates(row.first_page?.results);
    const memberIndex = row.member_index ?? row.first_page?.member_index;
    const formatted = formatSingleRoundRecallContext(delivered, memberIndex);
    const prompt = buildAnswerPrompt({
      questionType: row.question_type,
      isAbstention: row.is_abstention,
      questionDate: row.question_date,
      context: formatted.context,
      question: row.question,
      ...(input.promptMode === undefined ? {} : { promptMode: input.promptMode })
    });
    const customId = `qa_${openAiBatchDigest(`${row.cohort ?? ""}:${row.question_id}`).slice(0, 48)}`;
    if (rowsByCustomId.has(customId)) {
      throw new AlayaError("VALIDATION", `duplicate single-round QA question_id ${row.question_id}`);
    }
    rowsByCustomId.set(customId, {
      row,
      contextChars: formatted.contextChars,
      contextClipped: formatted.clipped
    });
    const body = {
      model,
      temperature: 0,
      max_completion_tokens: input.limits.maxOutputTokens,
      messages: [
        { role: "system" as const, content: prompt.system },
        { role: "user" as const, content: prompt.user }
      ]
    };
    lines.push({
      customId,
      unitKeys: [`qa:${row.cohort ?? "default"}:${row.question_id}`],
      requestSha256: openAiBatchDigest(JSON.stringify(body)),
      body
    });
  }

  const identity = openAiBatchDigest(
    JSON.stringify({
      workload: "single-round-qa",
      window: input.window ?? "default",
      model,
      ...(input.promptMode === undefined || input.promptMode === "legacy_typed"
        ? {}
        : { promptMode: input.promptMode }),
      limits: input.limits,
      requests: lines.map((l) => [l.customId, l.requestSha256])
    })
  );
  return {
    plan: { identity, workload: "single-round-qa", model, lines, limits: input.limits },
    rowsByCustomId
  };
}

export async function executeSingleRoundQaBatch(input: {
  readonly operation: OpenAiBatchOperation;
  readonly workRoot: string;
  readonly workset: PreparedSingleRoundQaWorkset;
  readonly http: OpenAiBatchHttp;
  readonly outputPath?: string;
  readonly reconcile?: { readonly localJob: string; readonly remoteJob: string };
  readonly signal?: AbortSignal;
}): Promise<{
  readonly state: OpenAiBatchState;
  readonly answeredPath: string;
  readonly answeredRows: readonly SingleRoundAnsweredRow[];
}> {
  mkdirSync(input.workRoot, { recursive: true });
  const answeredPath = input.outputPath ?? join(input.workRoot, "answered.jsonl");
  const importedByCustomId = new Map<string, SingleRoundAnsweredRow>();

  const state = await runOpenAiBatchOperation({
    operation: input.operation,
    root: input.workRoot,
    plan: input.workset.plan,
    http: input.http,
    ...(input.reconcile === undefined ? {} : { reconcile: input.reconcile }),
    ...(input.signal === undefined ? {} : { signal: input.signal }),
    importLine: async ({ line, content, provenance }) => {
      const item = input.workset.rowsByCustomId.get(line.customId);
      if (item === undefined) {
        throw new AlayaError("CONFLICT", `single-round-qa import lost row ${line.customId}`);
      }
      const { row, contextChars, contextClipped } = item;
      importedByCustomId.set(line.customId, {
        custom_id: line.customId,
        question_id: row.question_id,
        question_type: row.question_type,
        is_abstention: row.is_abstention,
        question: row.question,
        question_date: row.question_date,
        gold_answer: row.gold_answer,
        model_answer: content.trim(),
        context_chars: contextChars,
        context_clipped: contextClipped,
        ...(row.cohort === undefined ? {} : { cohort: row.cohort }),
        ...(row.category === undefined ? {} : { category: row.category }),
        status: "answered",
        ...(provenance.usage === undefined ? {} : { usage: provenance.usage }),
        ...(provenance.usd === undefined ? {} : { usd: provenance.usd })
      });
    }
  });

  const answeredRows = materializeAnsweredRows(state, input.workset, importedByCustomId, answeredPath);
  if (input.operation === "import" || input.operation === "resume") {
    writeFileSync(
      answeredPath,
      answeredRows.map((row) => JSON.stringify(row)).join("\n") + (answeredRows.length > 0 ? "\n" : ""),
      "utf8"
    );
  }
  return { state, answeredPath, answeredRows };
}

function materializeAnsweredRows(
  state: OpenAiBatchState,
  workset: PreparedSingleRoundQaWorkset,
  newlyImported: ReadonlyMap<string, SingleRoundAnsweredRow>,
  existingPath: string
): SingleRoundAnsweredRow[] {
  const existing = loadExistingAnsweredByCustomId(existingPath);
  const rows: SingleRoundAnsweredRow[] = [];
  for (const line of workset.plan.lines) {
    const fresh = newlyImported.get(line.customId);
    if (fresh !== undefined) {
      rows.push(fresh);
      continue;
    }
    const prev = existing.get(line.customId);
    if (prev !== undefined) {
      rows.push(prev);
      continue;
    }
    const outcome = state.jobs.flatMap((j) => (j.outcomes[line.customId] ? [j.outcomes[line.customId]!] : []))[0];
    if (outcome !== undefined && outcome.status !== "admitted") {
      const item = workset.rowsByCustomId.get(line.customId)!;
      rows.push({
        custom_id: line.customId,
        question_id: item.row.question_id,
        question_type: item.row.question_type,
        is_abstention: item.row.is_abstention,
        question: item.row.question,
        question_date: item.row.question_date,
        gold_answer: item.row.gold_answer,
        model_answer: "",
        context_chars: item.contextChars,
        context_clipped: item.contextClipped,
        ...(item.row.cohort === undefined ? {} : { cohort: item.row.cohort }),
        ...(item.row.category === undefined ? {} : { category: item.row.category }),
        status: "failed",
        error: outcome.reason ?? outcome.status
      });
    }
  }
  return rows;
}

function loadExistingAnsweredByCustomId(path: string): Map<string, SingleRoundAnsweredRow> {
  const out = new Map<string, SingleRoundAnsweredRow>();
  try {
    const raw = readFileSync(path, "utf8");
    for (const line of raw.split("\n")) {
      if (line.trim() === "") continue;
      const parsed = JSON.parse(line) as SingleRoundAnsweredRow;
      if (typeof parsed.custom_id === "string") out.set(parsed.custom_id, parsed);
    }
  } catch {
    // Missing output file on first run is normal.
  }
  return out;
}
