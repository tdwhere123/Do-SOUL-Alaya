import { issueHostSpanCatalog } from "@do-soul/alaya-core";
import {
  SOURCE_DISCLOSURE_DELTA_CODEC_VERSION, SourceDisclosureSchema, compareObservationInstants, decodePageSourceDisclosure,
  sourceDisclosure, type HostSpanCatalog, type IssuedSpanEntry, type SourceDisclosure, type SourceExposureDescriptor
} from "@do-soul/alaya-protocol";
import { parseUtcCalendarDayMs } from "./qa-answer-context.js";
import {
  asPublicRecord, collectDirectoryRows, collectResponseRows, extractVerifiableRowFragments,
  rowHasSourceEvidencePin, sourceTargetOf, type PublicRowFragment
} from "./qa-public-recall.js";
import { formatIsoWithUtcWeekday } from "./qa-session-passage-pack.js";

const RECALL_LABEL_RE = /^R\d{2,4}$/u;
const MAX_PROMPT_SPANS = 280;
const MAX_PROMPT_SPAN_CHARS = 36_000;
const FOCUSED_MAX_SPANS = 420;
const FOCUSED_MAX_CHARS = 42_000;
const MS_PER_DAY = 86_400_000;

export interface SpanRefBinding {
  readonly catalog: HostSpanCatalog;
  readonly span: IssuedSpanEntry;
}

export interface GroundingCatalogs {
  readonly catalogs: readonly HostSpanCatalog[];
  readonly bySpanId: ReadonlyMap<string, HostSpanCatalog>;
  readonly bySpanRef: ReadonlyMap<string, SpanRefBinding>;
}

export interface GroundingProposal {
  readonly contract: unknown;
  readonly mentions: readonly Record<string, unknown>[];
  readonly equality_edges: readonly Record<string, unknown>[];
  readonly difference_edges: readonly Record<string, unknown>[];
  readonly bridge_queries?: readonly string[];
  readonly open_directory_labels?: readonly string[];
  readonly expand_adjacent_sources?: readonly number[];
}

export function extractPublicCatalogs(
  recall: unknown,
  workspaceId: string | undefined
): GroundingCatalogs {
  const catalogs = deduplicateHostSpanCatalogs(extractCatalogListFromResponse(recall, workspaceId));
  return indexGroundingCatalogs(catalogs);
}

export function extractFocusedCatalogsForRoots(
  responses: readonly unknown[], workspaceId: string | undefined, allowedRootIds: ReadonlySet<string>
): GroundingCatalogs {
  const collected: Array<{ row: Record<string, unknown>; index: number; topDeliveryId: string | undefined; decoded: SourceDisclosure | undefined; matched: boolean }> = [];
  for (const response of responses) {
    const rows = collectResponseRows(response);
    const topDeliveryId = asString(asPublicRecord(response)?.delivery_id);
    let anchorDisclosure: SourceDisclosure | undefined;
    for (const [index, row] of rows.entries()) {
      const decoded = decodeRowDisclosure(row.source_disclosure, anchorDisclosure);
      if (decoded !== undefined) anchorDisclosure ??= decoded;
      const target = sourceTargetOf(row);
      const rootId = asString(target?.root_id) ?? asString(row.object_id);
      collected.push({ row, index, topDeliveryId, decoded, matched: rootId !== undefined && allowedRootIds.has(rootId) });
    }
  }
  const hasMatched = collected.some((entry) => entry.matched);
  const selected = hasMatched ? collected.filter((entry) => entry.matched) : collected;
  const rawCatalogs: HostSpanCatalog[] = [];
  for (const { row, index, topDeliveryId, decoded } of selected) {
    if (!rowHasSourceEvidencePin(row)) continue;
    const rowSpeaker = publicSpeaker(row);
    for (const frag of extractVerifiableRowFragments(row)) {
      for (const sub of splitTurnSubFragments(frag, rowSpeaker)) {
        const exposure = buildFragmentExposure(row, sub, index, workspaceId, topDeliveryId, decoded);
        if (exposure === undefined) continue;
        try { rawCatalogs.push(issueHostSpanCatalog(exposure)); } catch { continue; }
      }
    }
  }
  return indexGroundingCatalogs(deduplicateHostSpanCatalogs(rawCatalogs).sort(compareCatalogRecordedAsc));
}

function resolveSubFragmentSpeaker(text: string, fallback: string | undefined): string | undefined {
  if (text.startsWith("Assistant:")) return "Assistant";
  const named = /^User:\s*([^:\r\n]{1,32}):\s/u.exec(text);
  return named !== null && named[1]!.trim().length > 0 ? named[1]!.trim() : fallback;
}

function splitTurnSubFragments(frag: PublicRowFragment, rowSpeaker: string | undefined): PublicRowFragment[] {
  const splits = [...frag.text.matchAll(/\n(?=(?:User|Assistant):\s)/gu)].flatMap((m) => (m.index !== undefined ? [m.index + 1] : []));
  const baseFallback = frag.recordedRole ?? rowSpeaker;
  if (splits.length === 0) {
    const sp = resolveSubFragmentSpeaker(frag.text, baseFallback);
    return [{ ...frag, ...(sp === undefined ? {} : { recordedRole: sp }) }];
  }
  const out: PublicRowFragment[] = [];
  let prevChar = 0, curByte = frag.startByte;
  for (const nextChar of [...splits, frag.text.length]) {
    if (nextChar <= prevChar) continue;
    const subText = frag.text.slice(prevChar, nextChar);
    const subBytes = Buffer.byteLength(subText, "utf8");
    const sp = resolveSubFragmentSpeaker(subText, baseFallback);
    out.push({ startByte: curByte, endByte: curByte + subBytes, text: subText, ...(sp === undefined ? {} : { recordedRole: sp }) });
    curByte += subBytes;
    prevChar = nextChar;
  }
  return out;
}

function compareCatalogRecordedAsc(a: HostSpanCatalog, b: HostSpanCatalog): number {
  const ar = a.exposure.recorded_at, br = b.exposure.recorded_at;
  if (ar === undefined && br === undefined) return 0;
  if (ar === undefined) return 1;
  if (br === undefined) return -1;
  return compareObservationInstants(ar, br) ?? ar.localeCompare(br);
}

/** Extract verifiable HostSpanCatalog entries from one `soul.recall` or `soul.open_pointer` response. */
export function extractCatalogListFromResponse(response: unknown, workspaceId: string | undefined): HostSpanCatalog[] {
  const catalogs: HostSpanCatalog[] = [];
  const rows = collectResponseRows(response);
  const topDeliveryId = asString(asPublicRecord(response)?.delivery_id);
  let anchorDisclosure: SourceDisclosure | undefined;
  for (const [index, row] of rows.entries()) {
    const decoded = decodeRowDisclosure(row.source_disclosure, anchorDisclosure);
    if (decoded !== undefined) anchorDisclosure ??= decoded;
    for (const catalog of catalogsFromPublicRow(row, index, workspaceId, topDeliveryId, decoded)) catalogs.push(catalog);
  }
  return catalogs;
}

/** Deduplicate catalogs across responses by physical `(workspace_id, root_id, source_version, content_digest, start_byte, end_byte)`. */
export function deduplicateHostSpanCatalogs(catalogs: readonly HostSpanCatalog[]): HostSpanCatalog[] {
  const seen = new Set<string>(), out: HostSpanCatalog[] = [];
  for (const catalog of catalogs) {
    const key = catalogSliceKey(catalog);
    if (!seen.has(key)) { seen.add(key); out.push(catalog); }
  }
  return out;
}

export function catalogSliceKey(catalog: HostSpanCatalog): string {
  const exp = catalog.exposure;
  return `${exp.workspace_id}\0${exp.root_id}\0${exp.source_version}\0${exp.content_digest}\0${exp.start_byte}\0${exp.end_byte}`;
}

/** Assign `C1..Ck` catalog prefixes and index `bySpanRef` (`C<n>:S<m>`, plus unique bare `S<m>`). */
export function indexGroundingCatalogs(catalogs: readonly HostSpanCatalog[]): GroundingCatalogs {
  const bySpanId = new Map<string, HostSpanCatalog>();
  const bySpanRef = new Map<string, SpanRefBinding>();
  const ambiguousBare = new Set<string>();

  for (const [idx, catalog] of catalogs.entries()) {
    const catalogTag = `C${idx + 1}`;
    for (const span of catalog.spans) {
      bySpanRef.set(`${catalogTag}:${span.span_id}`, { catalog, span });
      if (ambiguousBare.has(span.span_id)) continue;
      if (bySpanRef.has(span.span_id)) {
        bySpanRef.delete(span.span_id);
        bySpanId.delete(span.span_id);
        ambiguousBare.add(span.span_id);
      } else {
        bySpanRef.set(span.span_id, { catalog, span });
        bySpanId.set(span.span_id, catalog);
      }
    }
  }
  return { catalogs, bySpanId, bySpanRef };
}

export function publicDirectorySummary(recall: unknown, limit = 24): readonly string[] {
  const lines: string[] = [];
  for (const row of collectDirectoryRows(recall)) {
    if (typeof row.line !== "string" || row.line.length === 0) continue;
    const label = typeof row.label === "string" ? row.label : "";
    const recorded = typeof row.date === "string" ? row.date : "";
    lines.push(`[${label} | ${recorded}]: ${row.line}`);
    if (lines.length >= limit) break;
  }
  return lines;
}

interface PromptSpanCandidate {
  readonly catalogIdx: number;
  readonly relStart: number;
  readonly relEnd: number;
  readonly line: string;
}

function leafPromptSpansForCatalog(catalog: HostSpanCatalog): readonly IssuedSpanEntry[] {
  const nonClause = catalog.spans.filter((span) => span.kind !== "clause");
  return nonClause.filter((span) =>
    !nonClause.some((o) => o !== span && o.rel_start >= span.rel_start && o.rel_end <= span.rel_end && o.rel_end - o.rel_start < span.rel_end - span.rel_start)
  );
}

/**
 * Format finest non-`clause` non-containing spans across catalogs for grounding prompts,
 * using round-robin selection within char and span caps so later catalogs stay represented.
 */
export function issuedSpanPromptLines(catalogs: readonly HostSpanCatalog[]): readonly string[] {
  return formatSpanLines(catalogs, MAX_PROMPT_SPANS, MAX_PROMPT_SPAN_CHARS, undefined);
}

function catalogHeaderParts(catalog: HostSpanCatalog, questionDayMs: number | undefined): string {
  const recorded = formatIsoWithUtcWeekday(catalog.exposure.recorded_at) ?? "";
  const speaker = catalog.exposure.turn_attribution?.speaker ?? "";
  const eventDayMs = questionDayMs !== undefined ? parseUtcCalendarDayMs(catalog.exposure.recorded_at) : undefined;
  let deltaPart = "";
  if (questionDayMs !== undefined && eventDayMs !== undefined) {
    const d = Math.round((questionDayMs - eventDayMs) / MS_PER_DAY);
    deltaPart = ` | delta_days=${d >= 0 ? `${d}d_before_current` : `${-d}d_after_current`}`;
  }
  return `recorded=${recorded}${deltaPart} | speaker=${speaker}`;
}

export function focusedSpanPromptLines(catalogs: readonly HostSpanCatalog[], questionDayMs?: number): readonly string[] {
  const groups = catalogs.map((catalog, catalogIdx) => {
    const srcNum = catalogIdx + 1;
    const isAssistant = (catalog.exposure.turn_attribution?.speaker ?? "").toLowerCase() === "assistant";
    const header = `=== C${srcNum} | ${catalogHeaderParts(catalog, questionDayMs)} ===`;
    const spans = leafPromptSpansForCatalog(catalog).slice(0, isAssistant ? 6 : 32).map((span) => `[C${srcNum}:${span.span_id}] ${span.text}`);
    return { catalogIdx, isAssistant, header, spans };
  });
  const accepted = new Map<number, { header: string; lines: string[] }>();
  let spanCount = 0, totalChars = 0;
  for (const g of groups) {
    if (g.isAssistant || g.spans.length === 0) continue;
    if (spanCount >= FOCUSED_MAX_SPANS || totalChars + g.header.length + g.spans[0]!.length > FOCUSED_MAX_CHARS) continue;
    const lines: string[] = [];
    totalChars += g.header.length;
    for (const s of g.spans) {
      if (spanCount >= FOCUSED_MAX_SPANS || totalChars + s.length > FOCUSED_MAX_CHARS) break;
      lines.push(s); spanCount += 1; totalChars += s.length;
    }
    if (lines.length > 0) accepted.set(g.catalogIdx, { header: g.header, lines });
  }
  const asstGroups = groups.filter((g) => g.isAssistant && g.spans.length > 0);
  for (let round = 0; round < 6 && spanCount < FOCUSED_MAX_SPANS; round += 1) {
    let added = false;
    for (const g of asstGroups) {
      const s = g.spans[round];
      if (s === undefined) continue;
      const existing = accepted.get(g.catalogIdx);
      const extraCost = (existing === undefined ? g.header.length : 0) + s.length;
      if (spanCount >= FOCUSED_MAX_SPANS || totalChars + extraCost > FOCUSED_MAX_CHARS) continue;
      const bucket = existing ?? { header: g.header, lines: [] };
      if (existing === undefined) accepted.set(g.catalogIdx, bucket);
      bucket.lines.push(s); spanCount += 1; totalChars += extraCost; added = true;
    }
    if (!added) break;
  }
  return [...accepted.entries()].sort(([a], [b]) => a - b).flatMap(([, g]) => [g.header, ...g.lines]);
}

function formatSpanLines(
  catalogs: readonly HostSpanCatalog[], maxSpans: number, maxChars: number, questionDayMs: number | undefined
): readonly string[] {
  const perCatalog: PromptSpanCandidate[][] = catalogs.map((catalog, catalogIdx) => {
    const srcNum = catalogIdx + 1;
    const meta = catalogHeaderParts(catalog, questionDayMs);
    return leafPromptSpansForCatalog(catalog).map((span) => ({
      catalogIdx, relStart: span.rel_start, relEnd: span.rel_end,
      line: `[C${srcNum}:${span.span_id} | src=${srcNum} | ${meta}]: ${span.text}`
    }));
  });
  const selected: PromptSpanCandidate[] = [], exhausted = new Array<boolean>(catalogs.length).fill(false);
  let totalChars = 0;
  for (let round = 0; selected.length < maxSpans; round += 1) {
    let addedInRound = false;
    for (let catalogIdx = 0; catalogIdx < perCatalog.length; catalogIdx += 1) {
      if (exhausted[catalogIdx]) continue;
      const candidate = perCatalog[catalogIdx]![round];
      if (candidate === undefined || totalChars + candidate.line.length > maxChars) {
        exhausted[catalogIdx] = true; continue;
      }
      selected.push(candidate); totalChars += candidate.line.length; addedInRound = true;
      if (selected.length >= maxSpans) break;
    }
    if (!addedInRound) break;
  }
  selected.sort((left, right) => left.catalogIdx - right.catalogIdx || left.relStart - right.relStart || left.relEnd - right.relEnd);
  return selected.map((item) => item.line);
}

export function parseGroundingProposal(text: string): GroundingProposal | undefined {
  const parsed = parseJsonObject(text);
  if (parsed === undefined) return undefined;
  const bridgeQueries = parseBridgeQueries(parsed.bridge_queries);
  const openDirectoryLabels = parseDirectoryLabels(parsed.open_directory_labels);
  const expandAdjacentSources = parseAdjacentSourceIndices(parsed.expand_adjacent_sources);
  return {
    contract: parsed.contract,
    mentions: recordList(parsed.mentions),
    equality_edges: recordList(parsed.equality_edges),
    difference_edges: recordList(parsed.difference_edges),
    ...(bridgeQueries === undefined ? {} : { bridge_queries: bridgeQueries }),
    ...(openDirectoryLabels === undefined ? {} : { open_directory_labels: openDirectoryLabels }),
    ...(expandAdjacentSources === undefined ? {} : { expand_adjacent_sources: expandAdjacentSources })
  };
}

export function groundingSystemPrompt(): string {
  return [
    "Return one JSON object only.",
    "Use only the supplied question, question_date, issued spans, and directory lines.",
    "Never invent span_id values; cite exact C<n>:S<m> span_id strings from spans (e.g. C1:S1, C2:S3).",
    "Navigation fields: include up to 6 diverse bridge_queries covering missing multi-session premises, entity full names/aliases discovered in spans, both exact and standard spellings if the question has a typo, subtypes, and related activities; when a question uses abstract categories, inferences, or meta-descriptions rarely spoken verbatim in dialogue (e.g., owned device/console, socioeconomic status, joked-about pursuits, or recommendations), target concrete first-order conversational expressions and domain instances in the question's language (specific game/book/movie/recipe/activity terms, praise/suggestion phrasing, laughter/banter cues alongside creative works, job/expense/lifestyle cues); include relevant open_directory_labels (up to 3 matching directory labels like \"R17\") and expand_adjacent_sources (up to 4 1-based src integers whenever a source is part of a multi-turn Q&A exchange or hints at adjacent reaction/details).",
    "Extraction rules: extract every qualifying C<n>:S<m> mention across all catalogs, set measure ({value, unit, extensive}) on counted/measured quantities, and resolve relative dates in time_binding against each span's recorded date and weekday.",
    "Schema:",
    '{"contract":{"task_kind":"open_qa"|"count"|"measure_sum"|"temporal_diff"|"state_latest"|"existence",',
    '"identity_sort":"occurrence"|"event_episode"|"entity"|"type_category"|"attribute_state",',
    '"subject_requirement":"any"|"attributed_match",',
    '"time_window":{"start_iso":string,"end_iso":string},',
    '"premise_goals":[{"goal_id":string,"focus_tokens":[string],"join_vars":[string],"output_vars":[string]}],',
    '"latest":{"entity_key":string,"attribute_key":string,"as_of_iso":string},',
    '"temporal_diff":{"start_goal_id":string,"end_goal_id":string},',
    '"bridge_hints":[string]},',
    '"bridge_queries":[string],',
    '"open_directory_labels":[string],',
    '"expand_adjacent_sources":[number],',
    '"mentions":[{"observation_id":string,"span_id":string,"verbatim_text":string,"binding_key":string,',
    '"entity_binding":string,"holder_binding":"self_user"|"other_person"|"assistant"|"unspecified",',
    '"polarity":"affirmed"|"negated"|"hypothetical"|"queried",',
    '"realization":"realized"|"planned_or_intended"|"habitual"|"uncertain",',
    '"time_binding":{"kind":"point"|"interval"|"unbound","start_iso":string,"end_iso":string,"time_span_id":string},',
    '"measure":{"value":number,"unit":string,"extensive":boolean},',
    '"state_update":{"entity_key":string,"attribute_key":string,"value_text":string},',
    '"bindings":{},"satisfied_goal_ids":[string],"supersedes_observation_id":string,',
    '"qualification":{"status":"confirmed"|"guarded"|"disqualified"}}],',
    '"equality_edges":[{"left_observation_id":string,"right_observation_id":string,"witness_span_id":string}],',
    '"difference_edges":[{"left_observation_id":string,"right_observation_id":string,"witness_span_id":string}]}'
  ].join("\n");
}

export function groundingUserPrompt(input: {
  readonly question: string;
  readonly questionDate?: string;
  readonly spanLines: readonly string[];
  readonly directoryLines: readonly string[];
}): string {
  const formattedDate = formatIsoWithUtcWeekday(input.questionDate);
  const dateLine = formattedDate === undefined || formattedDate.length === 0
    ? ""
    : `\nquestion_date: ${formattedDate}`;
  return `question: ${input.question}${dateLine}\nspans:\n${input.spanLines.join("\n")}\ndirectory:\n${input.directoryLines.join("\n")}`;
}

export function focusedExtractionSystemPrompt(): string {
  return [
    "Return ONE JSON object only with schema:",
    '{"contract":{"task_kind":"open_qa"|"count"|"measure_sum"|"temporal_diff"|"state_latest"|"existence","identity_sort":"occurrence"|"event_episode"|"entity"|"weekday_slot"|"conjunction_intersection","required_predicates":[string],"subject_requirement":"any"|"attributed_match","include_planned":boolean,"time_window":null|{"start_iso":string,"end_iso":string},"time_windows":[{"start_iso":string,"end_iso":string}],"premise_goals":[{"goal_id":string,"focus_tokens":[string],"join_vars":[string],"output_vars":[string]}],"latest":{"entity_key":string,"attribute_key":string,"as_of_iso":string},"temporal_diff":{"start_goal_id":string,"end_goal_id":string}},"mentions":[{"observation_id":string,"span_id":string,"verbatim_text":string,"item_id":string,"holder_binding":"self_user"|"other_person"|"assistant"|"unspecified","polarity":"affirmed"|"negated"|"hypothetical"|"queried","realization":"realized"|"planned_or_intended"|"habitual"|"uncertain","time_binding":{"kind":"point"|"interval"|"unbound","start_iso":string,"end_iso":string,"time_span_id":string},"measure":{"value":number,"unit":string,"extensive":true},"state_update":{"entity_key":string,"attribute_key":string,"value_text":string},"bindings":{},"satisfied_goal_ids":[string],"supersedes_observation_id":string,"qualification":{"status":"confirmed"|"guarded"|"disqualified"}}],"equality_edges":[{"left_observation_id":string,"right_observation_id":string,"witness_span_id":string}],"difference_edges":[{"left_observation_id":string,"right_observation_id":string,"witness_span_id":string}]}',
    '1) Spans & time_window: cite exact C<n>:S<m> span_id values from [C<n>:S<m>] span lines under === C<n> | ... === headers. Set subject_requirement="attributed_match" when Question asks about User or a specific named speaker ("any" only for Assistant-authored story/book/explanation content); set include_planned=false for completed/past/attended events, counts, or sums (true only for future/upcoming/scheduled plans). time_window MUST be null (and time_windows:[]) UNLESS Question explicitly restricts events to a calendar month/season/recent range ("in January and March", "in the past three months", "a week ago" -> [question_date-9d, question_date-5d], "past three months" -> [question_date-92d, question_date]). NEVER set time_window on all-time counts ("How many X have I..."), "When did...", "Where did...", "How many days a week...", or general factual/conjunction questions!',
    '2) identity_sort: use "entity" for distinct physical objects/kits/books/items, "event_episode" for distinct trips/events, "weekday_slot" (emitting one mention per distinct weekday with bindings:{"weekday":"1".."7"} 1=Mon..7=Sun and realization:"habitual", NEVER bundling multiple weekdays into one measure:3 mention!) for "how many days a week", and "conjunction_intersection" (required_predicates:[P,Q], bindings:{"holder":P|Q,"item_class":slug}) ONLY when Question requires ONE item/activity to satisfy TWO predicates simultaneously (never marking an activity that relieves/escapes Q as bringing Q, or set qualification:{"status":"disqualified"}).',
    '3) item_id & completeness: emit a separate mention (distinct observation_id) for EVERY qualifying item across C1..Ck even on the same span, INCLUDING unnamed quantified items (e.g. unnamed novel with page count) and verbal/adverbial emotions; give each distinct specific item/kit/book/trip/venue/country its own specific slug (e.g. "revell-f15-eagle", "spitfire-mkv", "tiger-i-tank", "b29-bomber", "69-camaro", "muir-woods-hike", "big-sur-road-trip", "yosemite-camping", "jan-novel-416p", "nightingale-440p", "sweden" — NEVER generic category words like "model_kit" or "trip", and NEVER "self_user"!), giving cross-session mentions of the SAME physical item/trip the exact same item_id + equality_edges and distinct items difference_edges.',
    '4) time_binding & joins: set holder_binding="self_user" for User/queried speaker facts, "other_person" for another person/friend, "assistant" for Assistant advice. Set time_binding:{"kind":"unbound"} when a speaker reminisces about an older undated past event ("before that, I submitted to ACL", "four years ago from my home country", "I recently got back from Yosemite" without a specific day when another session gives "got back ... today") — NEVER copy the span\'s recorded chat date onto an older undated past event! Only set kind:"point"|"interval" when the text states when that event happened ("today", "yesterday", "last weekend", "in late April", "in January", "February 1st", "two weekends later" on Friday D -> Weekend #1 D+1..D+2, Weekend #2 D+8..D+9), resolving relative dates against THAT span\'s recorded date (not question_date when delta_days is old). For "When did I submit X?" across two memories (submitted X to venue V + venue V submission date D), emit BOTH mentions and link them via two premise_goals sharing join_vars:["venue"] with output_vars:["submission_date"] ONLY on the venue-date goal, set bindings with both vars, and tag satisfied_goal_ids.'
  ].join("\n");
}

export function focusedExtractionUserPrompt(input: { readonly question: string; readonly questionDate?: string; readonly spanLines: readonly string[] }): string {
  const formattedDate = formatIsoWithUtcWeekday(input.questionDate);
  const dateLine = formattedDate === undefined || formattedDate.length === 0 ? "" : `\nquestion_date: ${formattedDate}`;
  return `question: ${input.question}${dateLine}\nspans:\n${input.spanLines.join("\n")}`;
}

function catalogsFromPublicRow(
  row: Record<string, unknown>, index: number, workspaceId: string | undefined,
  topDeliveryId: string | undefined, decodedDisclosure: SourceDisclosure | undefined
): HostSpanCatalog[] {
  if (!rowHasSourceEvidencePin(row)) return [];
  const out: HostSpanCatalog[] = [];
  for (const fragment of extractVerifiableRowFragments(row)) {
    const exposure = buildFragmentExposure(row, fragment, index, workspaceId, topDeliveryId, decodedDisclosure);
    if (exposure !== undefined) { try { out.push(issueHostSpanCatalog(exposure)); } catch { continue; } }
  }
  return out;
}

function buildFragmentExposure(
  row: Record<string, unknown>, fragment: PublicRowFragment, index: number, workspaceId: string | undefined,
  topDeliveryId: string | undefined, decodedDisclosure: SourceDisclosure | undefined
): SourceExposureDescriptor | undefined {
  const target = sourceTargetOf(row);
  if (target === undefined) return undefined;
  const workspace = asString(target.workspace_id) ?? workspaceId, rootId = asString(target.root_id);
  const sourceVersion = asString(target.source_version), contentDigest = asString(target.content_digest);
  if (workspace === undefined || rootId === undefined || sourceVersion === undefined || contentDigest === undefined) return undefined;
  const recorded = publicRecordedAt(row, decodedDisclosure), speaker = fragment.recordedRole ?? publicSpeaker(row);
  const moreAfter = publicMoreAfter(row, target), slot = deliverySlot(row, index, topDeliveryId);
  return {
    workspace_id: workspace, root_id: rootId, source_version: sourceVersion, content_digest: contentDigest,
    start_byte: fragment.startByte, end_byte: fragment.endByte, text: fragment.text,
    ...(recorded === undefined ? {} : { recorded_at: recorded }),
    ...(speaker === undefined ? {} : { turn_attribution: { speaker } }),
    ...(moreAfter === undefined ? {} : { more_after: moreAfter }),
    ...(slot === undefined ? {} : { delivery_slot: slot })
  };
}

function deliverySlot(row: Record<string, unknown>, index: number, topDeliveryId: string | undefined) {
  const deliveryId = asString(row.delivery_id) ?? topDeliveryId;
  const label = asString(row.label) ?? `R${String(index + 1).padStart(2, "0")}`;
  return deliveryId === undefined ? undefined : { delivery_id: deliveryId, label };
}

function decodeRowDisclosure(rawSlot: unknown, anchor: SourceDisclosure | undefined): SourceDisclosure | undefined {
  if (rawSlot === undefined || rawSlot === null) return undefined;
  if (Array.isArray(rawSlot)) {
    const parsed = SourceDisclosureSchema.safeParse(rawSlot);
    return parsed.success ? parsed.data : undefined;
  }
  const record = asPublicRecord(rawSlot);
  if (record === undefined || record.v !== SOURCE_DISCLOSURE_DELTA_CODEC_VERSION || anchor === undefined) return undefined;
  try { return decodePageSourceDisclosure(rawSlot as Parameters<typeof decodePageSourceDisclosure>[0], anchor); } catch { return undefined; }
}

function publicRecordedAt(row: Record<string, unknown>, decodedDisclosure: SourceDisclosure | undefined): string | undefined {
  const sourceTime = asPublicRecord(row.source_time);
  if (sourceTime !== undefined) {
    if (sourceTime.kind === "known" && typeof sourceTime.at === "string" && sourceTime.at.length > 0) return sourceTime.at;
    if (sourceTime.kind === "unknown") return undefined;
  }
  if (decodedDisclosure !== undefined) {
    const disclosed = sourceDisclosure(decodedDisclosure).source_time;
    if (disclosed?.kind === "known" && disclosed.at.length > 0) return disclosed.at;
    if (disclosed?.kind === "unknown") return undefined;
  }
  return typeof row.recorded_at === "string" && row.recorded_at.length > 0 ? row.recorded_at : undefined;
}

function publicSpeaker(row: Record<string, unknown>): string | undefined {
  if (typeof row.recorded_role === "string" && row.recorded_role.length > 0) return row.recorded_role;
  return typeof row.speaker === "string" && row.speaker.length > 0 ? row.speaker : undefined;
}

function publicMoreAfter(row: Record<string, unknown>, target: Record<string, unknown>): boolean | undefined {
  if (row.more_after === true || asPublicRecord(row.coverage)?.more_after === true) return true;
  return asPublicRecord(target.span)?.content_complete === false ? true : undefined;
}

function parseBridgeQueries(value: unknown): readonly string[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const seen = new Set<string>(), out: string[] = [];
  for (const item of value) {
    const text = asString(item)?.trim();
    if (text === undefined || text.length === 0 || text.length > 256 || seen.has(text.toLowerCase())) continue;
    seen.add(text.toLowerCase()); out.push(text);
    if (out.length >= 6) break;
  }
  return out.length === 0 ? undefined : out;
}

function parseDirectoryLabels(value: unknown): readonly string[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const seen = new Set<string>(), out: string[] = [];
  for (const item of value) {
    const label = asString(item)?.trim();
    if (label === undefined || !RECALL_LABEL_RE.test(label) || seen.has(label)) continue;
    seen.add(label); out.push(label);
    if (out.length >= 3) break;
  }
  return out.length === 0 ? undefined : out;
}

function parseAdjacentSourceIndices(value: unknown): readonly number[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const seen = new Set<number>(), out: number[] = [];
  for (const item of value) {
    const num = typeof item === "number" ? item : typeof item === "string" ? Number(item.trim()) : NaN;
    if (!Number.isSafeInteger(num) || num < 1 || seen.has(num)) continue;
    seen.add(num); out.push(num);
    if (out.length >= 4) break;
  }
  return out.length === 0 ? undefined : out;
}

function parseJsonObject(text: string): Record<string, unknown> | undefined {
  const trimmed = text.trim(), direct = tryParseRecord(trimmed);
  if (direct !== undefined) return direct;
  const start = trimmed.indexOf("{"), end = trimmed.lastIndexOf("}");
  return start >= 0 && end > start ? tryParseRecord(trimmed.slice(start, end + 1)) : undefined;
}
function tryParseRecord(text: string): Record<string, unknown> | undefined {
  try { return asPublicRecord(JSON.parse(text)); } catch { return undefined; }
}
function recordList(value: unknown): Record<string, unknown>[] {
  return Array.isArray(value) ? value.flatMap((item) => { const r = asPublicRecord(item); return r === undefined ? [] : [r]; }) : [];
}
function asString(value: unknown): string | undefined { return typeof value === "string" && value.length > 0 ? value : undefined; }
