import type { IssuedSpanEntry, SourceExposureDescriptor } from "@do-soul/alaya-protocol";
import { versionedPinKey } from "./physical-interval-coverage.js";
import { computeExposureSlicePin, parsePinnedPublicSpanPin } from "./span-catalog.js";

export function spanReopenedIn(span: IssuedSpanEntry, exposure: SourceExposureDescriptor, bytes: Buffer): boolean {
  const pin = parsePinnedPublicSpanPin(span.span_id);
  return versionedPinKey(span, exposure.workspace_id) === versionedPinKey(exposure) &&
    (pin === undefined || computeExposureSlicePin(exposure) === pin) &&
    span.abs_start >= exposure.start_byte && span.abs_end <= exposure.end_byte &&
    bytes.toString("utf8", span.abs_start - exposure.start_byte, span.abs_end - exposure.start_byte) === span.text;
}

const CLAUSE_BREAK = /[!?;\r\n。！？；]|\.(?=\s|$)(?!(?<=\b(?:jan|feb|mar|apr|jun|jul|aug|sep|sept|oct|nov|dec)\.)\s+\d)|\b(?:but|whereas|before|after|when|while|until|since|because|although)\s+(?=\p{L})|,\s+and\s+|\band\s+(?=(?:i|we|he|she|they|you|it|then)\b)|,\s+(?=(?:i|we|he|she|they|you|it|then)\b)/giu;

/** Split at overt clause boundaries without cutting decimal literals or commas in dates and amounts. */
export function citedClauses(text: string): readonly Readonly<{ text: string; start: number; end: number }>[] {
  const clauses: Array<{ text: string; start: number; end: number }> = [];
  let start = 0;
  for (const match of text.matchAll(CLAUSE_BREAK)) {
    // Keep conjunctions with the following clause so isolated operands retain their qualifiers.
    const end = /^\p{L}/u.test(match[0]) ? match.index : match.index + match[0].length;
    if (end > start) clauses.push({ text: text.slice(start, end), start, end });
    start = end;
  }
  if (start < text.length) clauses.push({ text: text.slice(start), start, end: text.length });
  return clauses;
}

export function enclosingCitedClause(span: IssuedSpanEntry, exposure: SourceExposureDescriptor, bytes: Buffer): string {
  const start = bytes.subarray(0, span.abs_start - exposure.start_byte).toString("utf8").length;
  const end = start + span.text.length;
  return citedClauses(exposure.text).filter((clause) => clause.start < end && start < clause.end)
    .map(({ text }) => text).join(" ");
}
