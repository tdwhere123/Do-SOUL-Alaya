import type { HostSpanCatalog, SourceExposureDescriptor } from "@do-soul/alaya-protocol";
import { parseUtcCalendarDayMs } from "./qa-answer-context.js";
import type { QaChatFn } from "./qa-chat.js";
import { asPublicRecord } from "./qa-public-recall.js";
import { formatIsoWithUtcWeekday } from "./qa-session-passage-pack.js";
import { admitGroundingProposal, type GroundingAdmission } from "./qa-task-evidence-admission.js";
import {
  catalogHeaderParts, extractFocusedCatalogsForRoots, leafPromptSpansForCatalog, parseJsonObject,
  type GroundingProposal
} from "./qa-task-evidence-catalog.js";

const MAX_CHUNK_CATALOGS = 3;
const MAX_CHUNK_CHARS = 2_800;
const CHUNK_CONCURRENCY = 4;
const MAX_SPANS_PER_CATALOG = 28;

export interface FocusedCatalogChunk {
  readonly spanLines: readonly string[];
  readonly catalogNumbers: readonly number[];
}

function contractCompilerSystemPrompt(): string {
  return [
    "Return ONE JSON object only (no markdown):",
    '{"task_kind":"open_qa"|"count"|"measure_sum"|"temporal_diff"|"state_latest"|"existence","target_category":string,"identity_sort":"entity"|"event_episode"|"weekday_slot"|"conjunction_intersection","required_predicates":[string],"subject_requirement":"attributed_match"|"any","include_planned":boolean,"time_window":null|{"start_iso":string,"end_iso":string},"time_windows":[{"start_iso":string,"end_iso":string}],"premise_goals":[{"goal_id":string,"focus_tokens":[string],"join_vars":[string],"output_vars":[string]}],"temporal_diff":null|{"start_goal_id":string,"end_goal_id":string}}',
    '- task_kind: "count" ONLY for how-many item/day/occurrence counts; "measure_sum" for numeric totals/page counts/amounts across items; "temporal_diff" for day/week/month deltas or chronological ordering of events; "state_latest" for current/latest status/attribute that may update; "existence" ONLY for yes/no questions (Did/Has/Is...), NEVER for When/Where/What/Which/Who/How; "open_qa" for all other questions.',
    '- target_category: concise noun phrase naming the exact target class sought by Question (e.g. "completed trip or outing", "model kit worked on or bought", "weekly fitness class", "paper submission venue or conference submission date", "home country moved from").',
    '- identity_sort: "weekday_slot" for days-per-week recurring routines; "conjunction_intersection" (with required_predicates: [pred1_slug, pred2_slug] naming the two conditions required of ONE item, NEVER concrete item names) ONLY when Question asks what single item/activity simultaneously satisfies two distinct conditions (P and Q); "event_episode" for trips, outings, submissions, events; "entity" for physical objects, kits, books, places, countries, games, consoles, people, or attributes.',
    '- subject_requirement: "attributed_match" when Question asks about User (I/my) or a named person; "any" ONLY for general facts or Assistant-authored story/explanation content.',
    '- include_planned: false for completed/past actions (worked on or bought, finished, took, visited, submitted) or active habitual attendance (attend); true ONLY for future plans, upcoming events, or recommendations.',
    '- time_window / time_windows: null / [] UNLESS Question explicitly filters a set of events by calendar month(s)/year/recent window (e.g. "in January and March" -> 2 intervals in time_windows; "in February" -> 1 interval; "in December 2023" -> 2023-12-01..2023-12-31; "in the past three months" -> [question_date - 92d, question_date]). Keep time_window: null and time_windows: [] for "When did..." and "Where did X move from..." questions!',
    '- premise_goals: when Question requires joining two facts across memories (e.g., submitted paper -> venue V, and venue V -> submission date D), emit two premise_goals sharing join_vars: ["venue"] with output_vars ONLY on the second goal.'
  ].join("\n");
}

function chunkExtractionSystemPrompt(): string {
  return [
    "Return ONE JSON object only (no markdown):",
    '{"mentions":[{"span_id":"C<n>:S<m>","quote":string,"item_id":string,"holder":"queried_subject"|"shared_or_world_fact"|"different_person"|"assistant","status":"realized"|"in_progress"|"habitual"|"planned"|"negated"|"disqualified","date_iso":null|string,"end_iso":null|string,"date_basis":"explicit_or_deictic"|"session_logged"|"none","weekday":null|1|2|3|4|5|6|7,"measure":null|{"value":number,"unit":string},"satisfied_predicates":[string],"bindings":{},"goal_ids":[string]}]}',
    "Rules:",
    '- Inspect EVERY catalog in this batch. Extract ONLY items/events matching contract.target_category (or contract.premise_goals join clues)—ignore off-category items (e.g. stamp packages or gym workouts when target_category is trips/outings). Include past or clause-embedded items ("similar to the Dipsea Trail I hiked at Muir Woods"), in-progress builds, origin/home country, and cross-hop venue/deadline clues.',
    '- Split coordinated items or days in a single sentence ("got this kit and a 1/24 \'69 Camaro", "Zumba on Tuesdays and Thursdays", unnamed "416-page novel" AND named "The Power") into separate mention objects with their own specific item_id slugs.',
    '- Cite exact [C<n>:S<m>] span_id and copy an exact verbatim substring in quote. item_id MUST slugify the specific proper name / model / destination from quote (e.g. revell-f-15-eagle, 1-72-b-29-bomber, 1-24-69-camaro, 1-16-german-tiger-i, tamiya-1-48-spitfire-mk-v, muir-woods, big-sur-monterey, yosemite)—NEVER generic numbered labels like model-kit-1 or item-2!',
    '- status: "in_progress" for projects/builds/books already started or currently being worked on ("started working on a diorama featuring X", "currently building/reading X"); "planned" ONLY for unstarted future wishes/thoughts ("thinking of working on X next", "planning to", "going to check out", "want to", "considering").',
    '- holder: "queried_subject" for personal item, action, trip, routine, origin, or emotion of the person Question asks about (I/my or named speaker like Caroline/Joanna); "shared_or_world_fact" for venue/conference deadline, event date, or shared external attribute ("ACL\'s submission date was February 1st") needed to join/answer Question; "different_person" for personal item, process, or emotion belonging to another human speaker instead of the queried person; "assistant" for Assistant suggestion/advice.',
    '- For conjunction_intersection, populate satisfied_predicates ONLY with predicates from required_predicates genuinely affirmed for that item (an activity that relieves/escapes sadness does NOT satisfy bringing/causing sadness -> omit that predicate; if an item satisfies zero required_predicates or relieves what Question requires causing, set status:"disqualified").',
    '- Strict date_iso rule: NEVER guess or invent YYYY-MM-01 for vague adverbs ("recently", "before that", "started", "a while ago")—any past reminiscence or background clause without an explicit calendar date/month or concrete relative day offset (today, yesterday, last weekend, last Friday, N days/weeks ago) MUST have "date_iso": null, "end_iso": null, "date_basis": "none"! Month-only phrases ("in December", "in late April") MUST set BOTH date_iso AND end_iso spanning that month/sub-month ("2022-12-01".."2022-12-31"). Use "session_logged" (date_iso = chat_logged date) ONLY for immediate completion with no day word ("just finished"), and "none" (date_iso: null) for habitual weekly routines.'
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
  subjectRequirement: string,
  questionDayMs?: number
): readonly FocusedCatalogChunk[] {
  const nonAssistantIndices = catalogs.flatMap((cat, idx) =>
    (cat.exposure.turn_attribution?.speaker ?? "").toLowerCase() !== "assistant" ? [idx] : []
  );
  const selectedIndices = subjectRequirement === "attributed_match" && nonAssistantIndices.length > 0
    ? nonAssistantIndices
    : catalogs.map((_, idx) => idx);

  const chunks: FocusedCatalogChunk[] = [];
  let curLines: string[] = [];
  let curNums: number[] = [];
  let curChars = 0;

  for (const idx of selectedIndices) {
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
    "task_kind", "target_category", "identity_sort", "required_predicates", "subject_requirement",
    "include_planned", "time_window", "time_windows", "premise_goals", "temporal_diff"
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

  const subjectReq = compiledContract.subject_requirement === "any" ? "any" : "attributed_match";
  const chunks = partitionFocusedCatalogChunks(catalogs.catalogs, subjectReq, parseUtcCalendarDayMs(input.questionDate));
  if (chunks.length === 0) return { admission: empty, exposures, issuedSpans, parseStatus: "skipped" };

  const contractSummary = summarizeContractForChunk(compiledContract);
  const system = chunkExtractionSystemPrompt();
  const dateLine = questionDateLine(input.questionDate);
  const weekdayDirective = compiledContract.identity_sort === "weekday_slot"
    ? '\nweekday_slot directive: EVERY recurring routine mention MUST set integer weekday (1=Mon,2=Tue,3=Wed,4=Thu,5=Fri,6=Sat,7=Sun) and status="habitual"; emit separate mentions for each distinct day.'
    : "";
  const chunkResults = await mapWithConcurrency(chunks, CHUNK_CONCURRENCY, async (chunk) => {
    const user = `question: ${input.question}${dateLine}\ncontract: ${contractSummary}${weekdayDirective}\nspans:\n${chunk.spanLines.join("\n")}`;
    return parseJsonObject(await input.chat(system, user));
  });

  let parsedAny = false;
  const mentions: Record<string, unknown>[] = [];
  for (const parsed of chunkResults) {
    if (parsed === undefined) continue;
    parsedAny = true;
    if (Array.isArray(parsed.mentions)) {
      for (const item of parsed.mentions) {
        const rec = asPublicRecord(item);
        if (rec !== undefined) mentions.push(rec);
      }
    }
  }
  if (!parsedAny) return { admission: empty, exposures, issuedSpans, parseStatus: "unparseable" };

  const proposal: GroundingProposal = { contract: compiledContract, mentions, equality_edges: [], difference_edges: [] };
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
