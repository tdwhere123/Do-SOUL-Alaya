import { ftsSurfaceTokens, type HostSpanCatalog, type SourceExposureDescriptor } from "@do-soul/alaya-protocol";
import { parseUtcCalendarDayMs } from "./qa-answer-context.js";
import type { QaChatFn } from "./qa-chat.js";
import { asPublicRecord, collectDirectoryRows } from "./qa-public-recall.js";
import { formatIsoWithUtcWeekday } from "./qa-session-passage-pack.js";
import { admitGroundingProposal, type GroundingAdmission } from "./qa-task-evidence-admission.js";
import {
  catalogHeaderParts, catalogSliceKey, extractFocusedCatalogsForRoots, indexGroundingCatalogs,
  leafPromptSpansForCatalog, parseJsonObject, publicDirectorySummary, type GroundingCatalogs, type GroundingProposal
} from "./qa-task-evidence-catalog.js";
import type {
  GroundedTaskEvidenceRecall, GroundedTaskEvidenceRecallInput, QuestionTimeIntervalArg
} from "./qa-task-evidence-grounding.js";

const MAX_CHUNK_CATALOGS = 3;
const MAX_CHUNK_CHARS = 2_800;
const CHUNK_CONCURRENCY = 4;
const MAX_SPANS_PER_CATALOG = 36;

export interface FocusedCatalogChunk {
  readonly spanLines: readonly string[];
  readonly catalogNumbers: readonly number[];
}

function contractCompilerSystemPrompt(): string {
  return [
    "Return ONE JSON object only (no markdown):",
    '{"task_kind":"open_qa"|"count"|"measure_sum"|"temporal_diff"|"state_latest"|"existence","is_polar_yes_no":boolean,"target_category":string,"identity_sort":"entity"|"event_episode"|"weekday_slot"|"conjunction_intersection","required_predicates":[string],"subject_requirement":"attributed_match"|"any","include_planned":boolean,"time_window":null|{"start_iso":string,"end_iso":string},"time_windows":[{"start_iso":string,"end_iso":string}],"premise_goals":[{"goal_id":string,"focus_tokens":[string],"join_vars":[string],"output_vars":[string]}],"temporal_diff":null|{"start_goal_id":string,"end_goal_id":string},"bridge_queries":[string]}',
    '- is_polar_yes_no: true ONLY for yes/no questions; false for all wh-/how/list/count/when/where questions.',
    '- task_kind: "measure_sum" whenever summing numeric quantities/pages/batch counts across items (including "How many total <units>..."); "count" for counting discrete items/occurrences/weekdays; "temporal_diff" whenever Question asks for the chronological order/sequence of multiple events ("What is the order of...", "in order", earliest-to-latest or latest-to-earliest, leaving temporal_diff: null when ordering >= 2 events) OR the time/day/week/month delta between events; "state_latest" for a mutable value/count that updates over time ("now", "currently"); "existence" ONLY when is_polar_yes_no is true; "open_qa" otherwise.',
    '- target_category: concise noun phrase naming the exact target class sought by Question (e.g. "completed trip or outing", "project worked on or bought", "weekly fitness class", "submission venue or deadline date", "home country moved from").',
    '- identity_sort: "weekday_slot" for days-per-week recurring routines; "conjunction_intersection" (with required_predicates: [pred1_slug, pred2_slug] naming the two abstract conditions required of ONE referent) whenever a "What/Which ..." Question coordinates two distinct verb phrases or effects with "and" (e.g. "What <verb_phrase_1> and <verb_phrase_2>?") asking what single referent satisfies BOTH predicates simultaneously; "event_episode" for discrete events/trips/outings; "entity" otherwise.',
    '- subject_requirement: "attributed_match" when Question asks about User (I/my) or a named person; "any" ONLY for general facts or Assistant-authored story/explanation content.',
    '- include_planned: false for completed/past actions or active habitual routines; true ONLY for future plans, upcoming events, or recommendations.',
    '- time_window / time_windows: null / [] UNLESS Question explicitly filters a set of events by calendar month(s)/year/recent window (e.g. "in January and March" -> 2 intervals in time_windows; "in February" -> 1 interval; "in December 2023" -> 2023-12-01..2023-12-31; "in the past three months" -> [question_date - 92d, question_date]). Keep time_window: null and time_windows: [] for "When did..." and origin questions.',
    '- premise_goals: when Question requires joining two facts across memories (e.g. entity -> intermediate attribute V, and attribute V -> target value D), emit two premise_goals sharing join_vars with output_vars ONLY on the second goal.',
    '- bridge_queries: up to 4 concise lexical/entity search queries targeting likely cross-session terms, synonyms, attributes, or multi-hop targets for Question.'
  ].join("\n");
}

function chunkExtractionSystemPrompt(): string {
  return [
    "Return ONE JSON object only (no markdown):",
    '{"mentions":[{"span_id":"C<n>:S<m>","quote":string,"item_id":string,"holder":"queried_subject"|"shared_or_world_fact"|"different_person"|"assistant","status":"realized"|"in_progress"|"habitual"|"planned"|"negated"|"disqualified","date_iso":null|string,"end_iso":null|string,"date_basis":"explicit_or_deictic"|"session_logged"|"none","weekday":null|1|2|3|4|5|6|7,"measure":null|{"value":number,"unit":string},"satisfied_predicates":[string],"bindings":{},"goal_ids":[string]}],"follow_up_queries":[string]}',
    "Rules:",
    '- Inspect EVERY catalog in this batch. Extract every span providing direct, indirect, multi-hop, preference, quote, or counterfactual holder evidence for contract.target_category / Question (including past/clause-embedded items, in-progress builds, origin clues, and cross-hop venue/deadline/platform clues); ignore unrelated off-category spans.',
    '- Split coordinated items, weekdays, or batch quantities in a single sentence into separate mention objects with distinct specific item_id slugs derived from the span\'s own words (never generic numbered labels like item-1).',
    '- Cite exact [C<n>:S<m>] span_id and copy an exact verbatim substring in quote.',
    '- status: "in_progress" for projects/items already started or currently being worked on; "planned" ONLY for unstarted future thoughts, plans, or promises to try something ("give X a try", "try out", "planning to", "thinking of").',
    '- holder & named-entity fidelity: "queried_subject" ONLY when the span\'s fact belongs to the exact person/entity asked about in Question; if a span names a different person or title+surname than Question or belongs only to a friend/other speaker, set holder: "different_person" and status: "disqualified"; "shared_or_world_fact" for shared external dates/deadlines/platform facts needed for a cross-memory join; "assistant" for Assistant advice/content.',
    '- measure: populate {"value": number, "unit": string} ONLY for explicit additive quantities (pages, piece counts, item counts, durations), NEVER model scale ratios like 1/N.',
    '- For conjunction_intersection, populate satisfied_predicates ONLY with predicates from required_predicates genuinely affirmed for that exact referent in that span (never assign both predicates to an item that satisfies only one of the two clauses); if an item relieves or opposes a required predicate, omit that predicate and set status: "disqualified" when zero predicates match.',
    '- Strict date_iso rule: null (date_basis: "none") for habitual routines or undated past clauses ("recently", "before that", "a while ago"—never invent YYYY-MM-01!). Month-only phrases set date_iso..end_iso across that month. Use "session_logged" (date_iso = chat_logged date) ONLY for immediate completion with no day word ("just finished").',
    '- follow_up_queries: up to 2 short entity/venue/topic queries when a span reveals an intermediate clue (e.g. a venue acronym, software/game title, or origin clue) whose details live in another session; otherwise [].'
  ].join("\n");
}

function questionDateLine(questionDate: string | undefined): string {
  const formatted = formatIsoWithUtcWeekday(questionDate);
  return formatted === undefined || formatted.length === 0 ? "" : `\nquestion_date: ${formatted}`;
}

export async function compileFocusedTaskContract(
  question: string,
  questionDate: string | undefined,
  chat: QaChatFn
): Promise<Record<string, unknown> | undefined> {
  const user = `question: ${question}${questionDateLine(questionDate)}`;
  return parseJsonObject(await chat(contractCompilerSystemPrompt(), user));
}

export function partitionFocusedCatalogChunks(
  catalogs: readonly HostSpanCatalog[],
  _subjectRequirement: string,
  questionDayMs?: number,
  startIndex = 0
): readonly FocusedCatalogChunk[] {
  const chunks: FocusedCatalogChunk[] = [];
  let curLines: string[] = [];
  let curNums: number[] = [];
  let curChars = 0;

  for (let idx = startIndex; idx < catalogs.length; idx += 1) {
    const catalog = catalogs[idx]!;
    const srcNum = idx + 1;
    const spans = leafPromptSpansForCatalog(catalog)
      .slice(0, MAX_SPANS_PER_CATALOG)
      .map((span) => `[C${srcNum}:${span.span_id}] ${span.text}`);
    if (spans.length === 0) continue;
    const header = `=== C${srcNum} | ${catalogHeaderParts(catalog, questionDayMs, "chat_logged")} ===`;
    const blockLines = [header, ...spans];
    const blockChars = blockLines.reduce((sum, line) => sum + line.length + 1, 0);

    if (curNums.length > 0 && (curNums.length >= MAX_CHUNK_CATALOGS || curChars + blockChars > MAX_CHUNK_CHARS)) {
      chunks.push({ spanLines: curLines, catalogNumbers: curNums });
      curLines = [];
      curNums = [];
      curChars = 0;
    }
    curLines.push(...blockLines);
    curNums.push(srcNum);
    curChars += blockChars;
  }
  if (curNums.length > 0) chunks.push({ spanLines: curLines, catalogNumbers: curNums });
  return chunks;
}

function summarizeContractForChunk(contract: Record<string, unknown>): string {
  const keys = [
    "task_kind", "is_polar_yes_no", "target_category", "identity_sort", "required_predicates",
    "subject_requirement", "include_planned", "time_window", "time_windows", "premise_goals", "temporal_diff"
  ] as const;
  const compact: Record<string, unknown> = {};
  for (const key of keys) {
    if (contract[key] !== undefined && contract[key] !== null) compact[key] = contract[key];
  }
  return JSON.stringify(compact);
}

async function mapWithConcurrency<TIn, TOut>(
  items: readonly TIn[],
  concurrency: number,
  worker: (item: TIn, index: number) => Promise<TOut>
): Promise<TOut[]> {
  const results = new Array<TOut>(items.length);
  let nextIdx = 0;
  const runWorker = async (): Promise<void> => {
    while (nextIdx < items.length) {
      const idx = nextIdx;
      nextIdx += 1;
      results[idx] = await worker(items[idx]!, idx);
    }
  };
  await Promise.all(Array.from({ length: Math.min(concurrency, items.length) }, runWorker));
  return results;
}

export async function extractCatalogChunkMentions(input: {
  readonly question: string;
  readonly questionDate?: string;
  readonly contract: Record<string, unknown>;
  readonly catalogs: readonly HostSpanCatalog[];
  readonly startIndex?: number;
  readonly chat: QaChatFn;
}): Promise<{
  readonly mentions: Record<string, unknown>[];
  readonly followUpQueries: string[];
  readonly matchedCatalogNumbers: number[];
  readonly parsedAny: boolean;
}> {
  const chunks = partitionFocusedCatalogChunks(
    input.catalogs,
    input.contract.subject_requirement === "any" ? "any" : "attributed_match",
    parseUtcCalendarDayMs(input.questionDate),
    input.startIndex ?? 0
  );
  if (chunks.length === 0) {
    return { mentions: [], followUpQueries: [], matchedCatalogNumbers: [], parsedAny: false };
  }
  const contractSummary = summarizeContractForChunk(input.contract);
  const system = chunkExtractionSystemPrompt();
  const dateLine = questionDateLine(input.questionDate);
  const weekdayDirective = input.contract.identity_sort === "weekday_slot"
    ? '\nweekday_slot directive: EVERY recurring routine mention MUST set integer weekday (1=Mon,2=Tue,3=Wed,4=Thu,5=Fri,6=Sat,7=Sun) and status="habitual"; emit separate mentions for each distinct day.'
    : "";
  const chunkResults = await mapWithConcurrency(chunks, CHUNK_CONCURRENCY, async (chunk) => {
    const user = `question: ${input.question}${dateLine}\ncontract: ${contractSummary}${weekdayDirective}\nspans:\n${chunk.spanLines.join("\n")}`;
    return parseJsonObject(await input.chat(system, user));
  });

  let parsedAny = false;
  const mentions: Record<string, unknown>[] = [];
  const followUpQueries: string[] = [];
  const seenQueries = new Set<string>();
  const matchedSet = new Set<number>();
  for (const parsed of chunkResults) {
    if (parsed === undefined) continue;
    parsedAny = true;
    if (Array.isArray(parsed.mentions)) {
      for (const item of parsed.mentions) {
        const rec = asPublicRecord(item);
        if (rec === undefined) continue;
        mentions.push(rec);
        const m = /^C(\d+):/iu.exec(typeof rec.span_id === "string" ? rec.span_id : "");
        if (m !== null) matchedSet.add(Number(m[1]));
      }
    }
    if (Array.isArray(parsed.follow_up_queries)) {
      for (const q of parsed.follow_up_queries) {
        if (typeof q !== "string") continue;
        const trimmed = q.trim();
        if (trimmed.length === 0 || trimmed.length > 256 || seenQueries.has(trimmed.toLowerCase())) continue;
        seenQueries.add(trimmed.toLowerCase());
        followUpQueries.push(trimmed);
      }
    }
  }
  return { mentions, followUpQueries, matchedCatalogNumbers: [...matchedSet], parsedAny };
}

export function matchDirectoryLabelsForQueries(
  responses: readonly unknown[],
  question: string,
  extraQueries: readonly string[],
  maxLabels = 3
): string[] {
  const qTokens = new Set(
    [question, ...extraQueries]
      .flatMap((text) => ftsSurfaceTokens(text.normalize("NFKC").toLowerCase()).map((t) => t.text))
      .filter((tok) => tok.length >= 2)
  );
  if (qTokens.size === 0) return [];
  const scored: Array<{ label: string; score: number }> = [];
  const seen = new Set<string>();
  for (const resp of responses) {
    for (const row of collectDirectoryRows(resp)) {
      const label = typeof row.label === "string" ? row.label : "";
      const line = typeof row.line === "string" ? row.line : "";
      if (!/^R\d{2,4}$/u.test(label) || line.length === 0 || seen.has(label)) continue;
      seen.add(label);
      const rToks = new Set(ftsSurfaceTokens(line.normalize("NFKC").toLowerCase()).map((t) => t.text));
      let score = 0;
      for (const tok of qTokens) if (rToks.has(tok)) score += 1;
      if (score > 0) scored.push({ label, score });
    }
  }
  return scored.sort((a, b) => b.score - a.score).slice(0, maxLabels).map((x) => x.label);
}

/** Compile contract from question alone, then extract verifiable mentions per <=3-catalog chunk. */
export async function runFocusedTaskEvidenceExtraction(input: {
  readonly question: string;
  readonly questionDate?: string;
  readonly responses: readonly unknown[];
  readonly convergedRootIds: ReadonlySet<string>;
  readonly workspaceId?: string;
  readonly chat: QaChatFn;
}): Promise<{
  readonly admission: GroundingAdmission;
  readonly exposures: readonly SourceExposureDescriptor[];
  readonly issuedSpans: number;
  readonly parseStatus: "ok" | "unparseable" | "skipped";
}> {
  const workspaceId = input.workspaceId ?? input.responses.map(publicWorkspaceId).find((w) => w !== undefined);
  const catalogs = extractFocusedCatalogsForRoots(input.responses, workspaceId, input.convergedRootIds);
  const issuedSpans = catalogs.catalogs.reduce((sum, cat) => sum + cat.spans.length, 0);
  const exposures = catalogs.catalogs.map((cat) => cat.exposure);
  const empty: GroundingAdmission = { contract: undefined, observations: [], equality_edges: [], difference_edges: [], rejectedMentions: 0 };
  if (catalogs.catalogs.length === 0) return { admission: empty, exposures: [], issuedSpans: 0, parseStatus: "skipped" };

  const compiledContract = await compileFocusedTaskContract(input.question, input.questionDate, input.chat);
  if (compiledContract === undefined) return { admission: empty, exposures, issuedSpans, parseStatus: "unparseable" };

  const extracted = await extractCatalogChunkMentions({
    question: input.question,
    questionDate: input.questionDate,
    contract: compiledContract,
    catalogs: catalogs.catalogs,
    chat: input.chat
  });
  if (!extracted.parsedAny && extracted.mentions.length === 0) {
    return { admission: empty, exposures, issuedSpans, parseStatus: "unparseable" };
  }
  const proposal: GroundingProposal = { contract: compiledContract, mentions: extracted.mentions, equality_edges: [], difference_edges: [] };
  return {
    admission: admitGroundingProposal(proposal, catalogs, input.question, input.questionDate),
    exposures,
    issuedSpans,
    parseStatus: "ok"
  };
}

function publicWorkspaceId(recall: unknown): string | undefined {
  const record = asPublicRecord(recall);
  return typeof record?.workspace_id === "string" && record.workspace_id.length > 0 ? record.workspace_id : undefined;
}

const CHUNKED_MAX_SOURCE_BYTES = 42_000;

export interface ChunkedRoundState {
  readonly openedAdjacentRoots: Set<string>; readonly openedDirectoryLabels: Set<string>;
  readonly executedBridgeQueries: Set<string>; readonly pointerResponses: unknown[]; readonly bridgeResponses: unknown[];
}

export async function runChunkedGroundedRecall(
  input: GroundedTaskEvidenceRecallInput,
  ops: {
    readonly emptyGrounding: (initialRecall: unknown, parseStatus: "ok" | "unparseable" | "skipped") => GroundedTaskEvidenceRecall;
    readonly extractQuestionTimeIntervals: (contract: unknown, catalogs?: readonly HostSpanCatalog[]) => QuestionTimeIntervalArg[];
    readonly runAcquisitionRound: (
      input: GroundedTaskEvidenceRecallInput, sourceResponses: readonly unknown[], proposal: GroundingProposal,
      catalogs: GroundingCatalogs, intervals: readonly QuestionTimeIntervalArg[], state: ChunkedRoundState,
      limits: { readonly maxAdj: number; readonly maxDir: number; readonly maxCut: number; readonly maxBridge: number; readonly autoShort: boolean; readonly postBridgeAutoShort: number }
    ) => Promise<unknown[]>;
    readonly finalizeGroundedRecall: (
      input: GroundedTaskEvidenceRecallInput, proposal: GroundingProposal, catalogs: GroundingCatalogs,
      state: ChunkedRoundState, intervals: readonly QuestionTimeIntervalArg[], regrounded: boolean, maxSourceBytes?: number
    ) => Promise<GroundedTaskEvidenceRecall>;
  }
): Promise<GroundedTaskEvidenceRecall> {
  const workspaceId = input.workspaceId ?? publicWorkspaceId(input.initialRecall);
  const initialCatalogs = extractFocusedCatalogsForRoots([input.initialRecall], workspaceId, new Set()).catalogs;
  if (initialCatalogs.length === 0 && publicDirectorySummary(input.initialRecall).length === 0) {
    return ops.emptyGrounding(input.initialRecall, "skipped");
  }
  const compiledContract = await compileFocusedTaskContract(input.question, input.questionDate, input.chat);
  if (compiledContract === undefined) return ops.emptyGrounding(input.initialRecall, "unparseable");

  const orderedCatalogs = [...initialCatalogs];
  const seenSliceKeys = new Set(orderedCatalogs.map(catalogSliceKey));
  const appendCatalogs = (responses: readonly unknown[]) => {
    const startIndex = orderedCatalogs.length;
    for (const cat of extractFocusedCatalogsForRoots(responses, workspaceId, new Set()).catalogs) {
      const key = catalogSliceKey(cat);
      if (!seenSliceKeys.has(key)) { seenSliceKeys.add(key); orderedCatalogs.push(cat); }
    }
    return { startIndex, hasNew: orderedCatalogs.length > startIndex };
  };
  const state: ChunkedRoundState = {
    openedAdjacentRoots: new Set(), openedDirectoryLabels: new Set(),
    executedBridgeQueries: new Set([input.question.trim().toLowerCase()]), pointerResponses: [], bridgeResponses: []
  };
  const accumulatedMentions: Record<string, unknown>[] = [];
  let parsedAny = false, regrounded = false;

  const r1 = await extractCatalogChunkMentions({
    question: input.question, questionDate: input.questionDate, contract: compiledContract, catalogs: orderedCatalogs, startIndex: 0, chat: input.chat
  });
  if (r1.parsedAny) parsedAny = true;
  accumulatedMentions.push(...r1.mentions);
  const intervals = ops.extractQuestionTimeIntervals(compiledContract, orderedCatalogs);
  const contractQueries = Array.isArray(compiledContract.bridge_queries)
    ? compiledContract.bridge_queries.filter((x): x is string => typeof x === "string" && x.trim().length > 0).map((x) => x.trim())
    : [];
  const navQueries1 = [...contractQueries, ...r1.followUpQueries];
  const nav1: GroundingProposal = {
    contract: compiledContract, mentions: r1.mentions, equality_edges: [], difference_edges: [],
    bridge_queries: navQueries1, open_directory_labels: matchDirectoryLabelsForQueries([input.initialRecall], input.question, navQueries1, 3),
    expand_adjacent_sources: r1.matchedCatalogNumbers
  };
  await ops.runAcquisitionRound(input, [input.initialRecall], nav1, indexGroundingCatalogs(orderedCatalogs), intervals, state,
    { maxAdj: 5, maxDir: 3, maxCut: 2, maxBridge: 6, autoShort: true, postBridgeAutoShort: 4 });

  const batch2 = appendCatalogs([...state.pointerResponses, ...state.bridgeResponses]);
  if (batch2.hasNew) {
    regrounded = true;
    const r2 = await extractCatalogChunkMentions({
      question: input.question, questionDate: input.questionDate, contract: compiledContract, catalogs: orderedCatalogs, startIndex: batch2.startIndex, chat: input.chat
    });
    if (r2.parsedAny) parsedAny = true;
    accumulatedMentions.push(...r2.mentions);
    const allResponses = [input.initialRecall, ...state.pointerResponses, ...state.bridgeResponses];
    const nav2: GroundingProposal = {
      contract: compiledContract, mentions: r2.mentions, equality_edges: [], difference_edges: [],
      bridge_queries: r2.followUpQueries, open_directory_labels: matchDirectoryLabelsForQueries(allResponses, input.question, r2.followUpQueries, 2),
      expand_adjacent_sources: r2.matchedCatalogNumbers
    };
    const round2Extras = await ops.runAcquisitionRound(input, allResponses, nav2, indexGroundingCatalogs(orderedCatalogs), intervals, state,
      { maxAdj: 4, maxDir: 2, maxCut: 0, maxBridge: 3, autoShort: true, postBridgeAutoShort: 2 });
    if (round2Extras.length > 0) {
      const batch3 = appendCatalogs(round2Extras);
      if (batch3.hasNew) {
        const r3 = await extractCatalogChunkMentions({
          question: input.question, questionDate: input.questionDate, contract: compiledContract, catalogs: orderedCatalogs, startIndex: batch3.startIndex, chat: input.chat
        });
        if (r3.parsedAny) parsedAny = true;
        accumulatedMentions.push(...r3.mentions);
      }
    }
  }
  if (!parsedAny && orderedCatalogs.length > 0) return ops.emptyGrounding(input.initialRecall, "unparseable");
  return ops.finalizeGroundedRecall(
    input, { contract: compiledContract, mentions: accumulatedMentions, equality_edges: [], difference_edges: [] },
    indexGroundingCatalogs(orderedCatalogs), state, intervals, regrounded, CHUNKED_MAX_SOURCE_BYTES
  );
}
