import {
  type HostSpanCatalog,
  type MentionAdmissionResult,
  type MentionCandidateInput,
  type MentionRealizationState,
  type SourceSemanticResourceLedger
} from "@do-soul/alaya-protocol";
import {
  admitSourceExposureMentions,
  type MentionObservationStore
} from "./mention-relation-graph.js";
import { verifyCatalogBoundToExposure } from "./span-catalog.js";

export type ModelMentionProposal = Readonly<{
  mention_span: string | number;
  holder_span?: string | number | null;
  target_matches_question_subject: boolean;
  instance_matches_question_category?: boolean;
  realization_state: MentionRealizationState;
  temporal_status: "within_window" | "outside_window" | "undated";
  time_span?: string | number | null;
  compatibility_keys?: readonly string[];
}>;

/** Renders a host span catalog using only local S1..Sk handles, kinds, and quoted verbatim text. */
export function formatSpanCatalogForModel(catalog: HostSpanCatalog): string {
  return catalog.spans
    .map((span) => `[${span.span_id}] (${span.kind}) ${JSON.stringify(span.text)}`)
    .join("\n");
}

/** Normalizes model span proposals into grounded MentionCandidateInputs and admits them under sequential M1..Mn IDs. */
export function admitModelMentionProposals(
  store: MentionObservationStore,
  catalog: HostSpanCatalog,
  proposals: readonly ModelMentionProposal[],
  meter?: SourceSemanticResourceLedger
): Readonly<{ exposure_ref: string; catalog: HostSpanCatalog; admissions: readonly MentionAdmissionResult[] }> {
  const verifiedCatalog = verifyCatalogBoundToExposure(catalog);
  const { exposure } = verifiedCatalog;
  const spanById = new Map(verifiedCatalog.spans.map((span) => [span.span_id, span]));
  const sentenceRanges = computeSentenceByteRanges(exposure.text);
  const seenAdmissibleSpanIds = new Set<string>();
  let nextOrdinal = store.nextMentionOrdinal;
  const candidates: MentionCandidateInput[] = [];
  for (const proposal of proposals) {
    if (proposal.instance_matches_question_category === false) continue;
    const mentionSpanId = normalizeModelSpanRef(proposal.mention_span);
    const mentionSpan = spanById.get(mentionSpanId);
    if (mentionSpan !== undefined && sentenceRanges.length >= 2) {
      const containedSentences = sentenceRanges.filter(
        (sent) => sent.rel_start >= mentionSpan.rel_start && sent.rel_end <= mentionSpan.rel_end
      );
      if (containedSentences.length >= 2) continue;
    }
    const holderSpanId = normalizeOptionalModelSpanRef(proposal.holder_span);
    let timeSpanId = proposal.temporal_status === "undated"
      ? undefined
      : normalizeOptionalModelSpanRef(proposal.time_span);
    if (timeSpanId !== undefined && mentionSpan !== undefined) {
      const timeSpan = spanById.get(timeSpanId);
      if (timeSpan !== undefined && !isTimeSpanLocallyScoped(exposure.text, sentenceRanges, mentionSpan, timeSpan)) {
        timeSpanId = undefined;
      }
    }
    // An unanchored or cross-clause/cross-sentence temporal claim degrades to undated.
    const effectiveTemporalStatus = timeSpanId === undefined ? "undated" : proposal.temporal_status;
    const allRefsExist =
      spanById.has(mentionSpanId) &&
      (holderSpanId === undefined || spanById.has(holderSpanId)) &&
      (timeSpanId === undefined || spanById.has(timeSpanId));
    if (allRefsExist && seenAdmissibleSpanIds.has(mentionSpanId)) continue;
    if (allRefsExist) seenAdmissibleSpanIds.add(mentionSpanId);
    const mentionId = `M${nextOrdinal}`;
    nextOrdinal += 1;
    const keys = normalizeCompatibilityKeys(proposal.compatibility_keys);
    candidates.push({
      mention_id: mentionId,
      root_id: exposure.root_id,
      source_version: exposure.source_version,
      content_digest: exposure.content_digest,
      mention_span_id: mentionSpanId,
      ...(keys.length === 0 ? {} : { compatibility_keys: keys }),
      holder_role: holderSpanId === undefined
        ? { status: "unattributed" }
        : {
            status: "attributed",
            holder_span_id: holderSpanId,
            target_matches_question_subject: proposal.target_matches_question_subject
          },
      realization_state: proposal.realization_state,
      temporal_qualification: effectiveTemporalStatus === "undated"
        ? { status: "undated" }
        : {
            status: "qualified",
            time_span_id: timeSpanId!,
            compatibility: effectiveTemporalStatus
          }
    });
  }
  const outcome = admitSourceExposureMentions(store, verifiedCatalog, candidates, undefined, meter);
  store.nextMentionOrdinal = nextOrdinal;
  return outcome;
}

type ByteRange = Readonly<{ rel_start: number; rel_end: number }>;

const HAS_TEMPORAL_LEXEME_RE =
  /(?:\b(?:19|20)\d{2}s?\b|\b(?:19|20)\d{2}[-/](?:0?[1-9]|1[0-2])[-/](?:0?[1-9]|[12]\d|3[01])\b|\b(?:0?[1-9]|1[0-2])\/(?:0?[1-9]|[12]\d|3[01])(?:\/(?:\d{2}|(?:19|20)\d{2}))?\b|\b\d{1,2}(?::\d{2}|\s*(?:am|pm|a\.m\.|p\.m\.|o'clock))\b|\b(?:yesterday|today|tomorrow|tonight|currently|recently|lately|ago|earlier|later|second|seconds|sec|secs|minute|minutes|min|mins|hour|hours|hr|hrs|day|days|daily|week|weeks|weekly|weekend|weekends|fortnight|month|months|monthly|quarter|quarters|season|seasons|year|years|annual|annually|decade|decades|morning|afternoon|evening|night|tonight|noon|midnight|monday|tuesday|wednesday|thursday|friday|saturday|sunday|mon|tue|tues|wed|thu|thur|thurs|fri|sat|sun|january|february|march|april|may|june|july|august|september|october|november|december|jan|feb|mar|apr|jun|jul|aug|sep|sept|oct|nov|dec|spring|summer|autumn|fall|winter)\b)/iu;

function computeSentenceByteRanges(text: string): readonly ByteRange[] {
  const ranges: ByteRange[] = [];
  for (const match of text.matchAll(/[^.!?\n]+(?:[.!?]+|(?=$|\n))/gu)) {
    const rawStart = match.index ?? 0;
    const rawEnd = rawStart + match[0].length;
    const range = trimmedCodeUnitToByteRange(text, rawStart, rawEnd);
    if (range !== null) ranges.push(range);
  }
  return ranges;
}

function computeCoordinatedClauseRanges(sentence: ByteRange, exposureBytes: Buffer): readonly ByteRange[] {
  const sentenceText = exposureBytes.subarray(sentence.rel_start, sentence.rel_end).toString("utf8");
  const segments: ByteRange[] = [];
  let segStartUnit = 0;
  for (const sep of sentenceText.matchAll(/,(?=\s*(?:and|but|or)(?:\s+also)?\b)|;/giu)) {
    const sepIdx = sep.index ?? 0;
    const sub = trimmedCodeUnitToByteRange(sentenceText, segStartUnit, sepIdx);
    if (sub !== null) {
      segments.push({ rel_start: sentence.rel_start + sub.rel_start, rel_end: sentence.rel_start + sub.rel_end });
    }
    segStartUnit = sepIdx + sep[0].length;
  }
  if (segStartUnit > 0) {
    const tail = trimmedCodeUnitToByteRange(sentenceText, segStartUnit, sentenceText.length);
    if (tail !== null) {
      segments.push({ rel_start: sentence.rel_start + tail.rel_start, rel_end: sentence.rel_start + tail.rel_end });
    }
  }
  return segments;
}

function trimmedCodeUnitToByteRange(text: string, startUnit: number, endUnit: number): ByteRange | null {
  let left = startUnit;
  let right = endUnit;
  while (left < right && /\s/u.test(text.charAt(left))) left += 1;
  while (right > left && /\s/u.test(text.charAt(right - 1))) right -= 1;
  if (right <= left) return null;
  return {
    rel_start: Buffer.byteLength(text.slice(0, left), "utf8"),
    rel_end: Buffer.byteLength(text.slice(0, right), "utf8")
  };
}

function isTimeSpanLocallyScoped(
  exposureText: string,
  sentenceRanges: readonly ByteRange[],
  mentionSpan: import("@do-soul/alaya-protocol").IssuedSpanEntry,
  timeSpan: import("@do-soul/alaya-protocol").IssuedSpanEntry
): boolean {
  if (!HAS_TEMPORAL_LEXEME_RE.test(timeSpan.text)) return false;
  const enclosingSentence = sentenceRanges.find(
    (sent) => sent.rel_start <= mentionSpan.rel_start && sent.rel_end >= mentionSpan.rel_end
  );
  if (enclosingSentence === undefined && sentenceRanges.length > 0) return false;
  if (
    enclosingSentence !== undefined &&
    (timeSpan.rel_start < enclosingSentence.rel_start || timeSpan.rel_end > enclosingSentence.rel_end)
  ) {
    return false;
  }
  const exposureBytes = Buffer.from(exposureText, "utf8");
  if (enclosingSentence !== undefined) {
    const clauseRanges = computeCoordinatedClauseRanges(enclosingSentence, exposureBytes);
    if (clauseRanges.length >= 2) {
      const enclosingClause = clauseRanges.find(
        (clause) => clause.rel_start <= mentionSpan.rel_start && clause.rel_end >= mentionSpan.rel_end
      );
      if (
        enclosingClause !== undefined &&
        (timeSpan.rel_start < enclosingClause.rel_start || timeSpan.rel_end > enclosingClause.rel_end)
      ) {
        return false;
      }
    }
  }
  if (timeSpan.rel_end <= mentionSpan.rel_start || mentionSpan.rel_end <= timeSpan.rel_start) {
    const leftSpan = timeSpan.rel_end <= mentionSpan.rel_start ? timeSpan : mentionSpan;
    const rightSpan = timeSpan.rel_end <= mentionSpan.rel_start ? mentionSpan : timeSpan;
    const between = exposureBytes.subarray(leftSpan.rel_end, rightSpan.rel_start).toString("utf8");
    if (
      /(?:,\s*(?:and|but|or)\b|;)/iu.test(between) ||
      (/,\s*$/u.test(between) && /^(?:and|but|or)\b/iu.test(rightSpan.text))
    ) {
      return false;
    }
  }
  return true;
}

function normalizeOptionalModelSpanRef(raw: string | number | null | undefined): string | undefined {
  if (raw == null) return undefined;
  if (typeof raw === "string") {
    const trimmed = raw.trim();
    if (trimmed.length === 0 || /^(?:null|none|n\/a)$/iu.test(trimmed)) return undefined;
  }
  return normalizeModelSpanRef(raw);
}

function normalizeModelSpanRef(raw: string | number): string {
  if (typeof raw === "number") {
    return Number.isSafeInteger(raw) && raw >= 1 ? `S${raw}` : "__invalid_span_ref__";
  }
  const unwrapped = raw.trim().replace(/^\[(.+)\]$/u, "$1").trim();
  const numeric = /^s?([1-9]\d*)$/iu.exec(unwrapped);
  if (numeric !== null) return `S${numeric[1]!}`;
  return unwrapped.length > 0 ? unwrapped.slice(0, 256) : "__invalid_span_ref__";
}

/** Normalizes and deduplicates model-proposed compatibility keys (bounded to 32 keys of <= 256 chars). */
export function normalizeCompatibilityKeys(keys: readonly string[] | undefined): string[] {
  if (keys === undefined) return [];
  const seen = new Set<string>();
  const normalized: string[] = [];
  for (const key of keys) {
    const trimmed = key.trim();
    if (trimmed.length === 0 || trimmed.length > 256 || seen.has(trimmed)) continue;
    seen.add(trimmed);
    normalized.push(trimmed);
    if (normalized.length >= 32) break;
  }
  return normalized;
}
