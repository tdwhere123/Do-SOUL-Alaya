import { findUnsplitQuoteText } from "@do-soul/alaya-core";
import type { CallerObservationProposal } from "@do-soul/alaya-protocol";
import { asPublicRecord } from "./qa-public-recall.js";
import { formatIsoWithUtcWeekday } from "./qa-session-passage-pack.js";
import type { CandidateSpanMenuEntry } from "./qa-span-menu.js";

const EVIDENCE_STANCES = ["supports", "contradicts", "hypothetical", "other_person", "uncertain"] as const;
type EvidenceStance = typeof EVIDENCE_STANCES[number];

export interface QaVerifiedExcerpt {
  readonly spanId: string;
  readonly contextHandle: string;
  readonly quote: string;
  readonly stances: readonly EvidenceStance[];
  readonly recordedAt?: string;
  readonly speaker?: string;
  readonly callerSpeaker?: string;
}

function spanExcerpt(span: CandidateSpanMenuEntry, quote: string, stance: EvidenceStance, callerSpeaker?: string): QaVerifiedExcerpt | undefined {
  if (findUnsplitQuoteText(span.text, quote) === undefined) return undefined;
  const contextHandle = span.label !== undefined && span.deliveryId !== undefined
    ? `${span.label}@${span.deliveryId}`
    : span.sourceTarget?.root_id ?? span.spanId;
  return {
    spanId: span.spanId, contextHandle, quote, stances: [stance],
    ...(span.recordedAt === undefined ? {} : { recordedAt: span.recordedAt }),
    ...(span.speaker !== undefined ? { speaker: span.speaker } : callerSpeaker ? { callerSpeaker } : {})
  };
}

export function mergeVerifiedExcerpts(excerpts: readonly QaVerifiedExcerpt[]): QaVerifiedExcerpt[] {
  const byQuote = new Map<string, QaVerifiedExcerpt>();
  for (const excerpt of excerpts) {
    const key = JSON.stringify([excerpt.spanId, excerpt.quote]);
    const prior = byQuote.get(key);
    byQuote.set(key, prior === undefined ? excerpt : {
      ...prior, stances: [...new Set([...prior.stances, ...excerpt.stances])],
      ...(prior.speaker === undefined && excerpt.speaker !== undefined ? { speaker: excerpt.speaker } : {}),
      ...(prior.recordedAt === undefined && excerpt.recordedAt !== undefined ? { recordedAt: excerpt.recordedAt } : {})
    });
  }
  return [...byQuote.values()];
}

function proposalStance(proposal: CallerObservationProposal): EvidenceStance {
  if (proposal.realization_state === "planned_or_hypothetical") return "hypothetical";
  if (proposal.subject_match === "false") return "other_person";
  if (proposal.subject_match === "true" && proposal.category_match === "true" && proposal.realization_state !== "unknown") return "supports";
  return "uncertain";
}

export function collectVerifiedExcerpts(
  rawNotes: unknown, byRef: ReadonlyMap<string, CandidateSpanMenuEntry>,
  proposals: readonly CallerObservationProposal[], refIndices: ReadonlyMap<string, readonly number[]>
): readonly QaVerifiedExcerpt[] {
  const excerpts: QaVerifiedExcerpt[] = [];
  for (const rawNote of Array.isArray(rawNotes) ? rawNotes.slice(0, 12) : []) {
    const note = asPublicRecord(rawNote);
    if (typeof note?.ref !== "string" || typeof note.quote !== "string") continue;
    const stance = EVIDENCE_STANCES.find((value) => value === note.stance);
    const span = byRef.get(note.ref.trim().toUpperCase());
    if (span === undefined || stance === undefined) continue;
    const callerSpeaker = typeof note.speaker === "string" ? note.speaker.trim().slice(0, 128) : undefined;
    const excerpt = spanExcerpt(span, note.quote, stance, callerSpeaker);
    if (excerpt !== undefined) excerpts.push(excerpt);
  }
  for (const [ref, indices] of refIndices) {
    const span = byRef.get(ref);
    if (span === undefined) continue;
    for (const index of indices) {
      const proposal = proposals[index];
      if (proposal === undefined) continue;
      const excerpt = spanExcerpt(span, span.text, proposalStance(proposal), proposal.bindings?.actor);
      if (excerpt !== undefined) excerpts.push(excerpt);
    }
  }
  return mergeVerifiedExcerpts(excerpts);
}

export function renderVerifiedExcerpts(excerpts: readonly QaVerifiedExcerpt[], maxChars: number) {
  const header = "[Verified Verbatim Excerpts]\nQuotes are byte-verified. Stance and caller_speaker are caller interpretations. Check surrounding context in Memories.";
  const lines: string[] = [], quotes: string[] = [];
  const cap = Math.min(3_500, maxChars);
  let used = header.length;
  for (const excerpt of excerpts) {
    const recorded = formatIsoWithUtcWeekday(excerpt.recordedAt) ?? excerpt.recordedAt;
    const line = [
      `[${JSON.stringify(excerpt.contextHandle)} | span=${JSON.stringify(excerpt.spanId)}`,
      ...(recorded === undefined ? [] : [`recorded=${recorded}`]),
      ...(excerpt.speaker !== undefined ? [`speaker=${JSON.stringify(excerpt.speaker)}`] :
        excerpt.callerSpeaker !== undefined ? [`caller_speaker=${JSON.stringify(excerpt.callerSpeaker)}`] : []),
      `stance=${excerpt.stances.join(",")}] ${JSON.stringify(excerpt.quote)}`
    ].join(" | ");
    if (used + line.length + 1 > cap) continue;
    used += line.length + 1;
    lines.push(line);
    quotes.push(excerpt.quote);
  }
  return { text: lines.length === 0 ? "" : [header, ...lines].join("\n"), quotes };
}
