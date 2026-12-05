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

const PAST_VERB = String.raw`(?:[a-z]{2,}ed|ate|began|bought|broke|brought|built|came|chose|did|drove|fell|found|gave|got|had|held|heard|kept|left|lost|made|met|paid|read|ran|said|saw|sent|sold|spoke|stood|taught|told|took|was|went|were|wore|wrote)`;
const FINITE_VERB = new RegExp(String.raw`^\s*${PAST_VERB}\b`, "iu");
const SHARED_SUBJECT = new RegExp(String.raw`^\s*(?:(?:then|also|later|finally)\s+)*${PAST_VERB}\b`, "iu");
const CLAUSE_BREAK = /[!?;\r\n。！？；]|\.(?=\s|$)(?!(?<=\b(?:jan|feb|mar|apr|jun|jul|aug|sep|sept|oct|nov|dec)\.)\s+\d)|\b(?:but|whereas|before|after|when|while|until|since|because|although)\s+(?=\p{L})|(?:,\s+|\b)(?:and\s+(?:then\s+)?|then\s+)|,\s+(?=(?:i|we|he|she|they|you|it)\b)/giu;

/** Bounded lexical cue for recognizing overt past predicates without assigning dependency roles. */
export function startsWithPastVerb(text: string): boolean {
  return FINITE_VERB.test(text);
}

function coordinatesSubject(before: string, after: string): boolean {
  const left = before.trim().split(/[:,]\s*/u).at(-1) ?? "";
  const leftSubject = /^(?:(?:my|our|the)\s+[\p{L}]+(?:\s+[\p{L}]+){0,3}|\p{Lu}[\p{L}'’-]*(?:\s+\p{Lu}[\p{L}'’-]*){0,2})$/u;
  return leftSubject.test(left.replace(/^(?:My|Our|The)\b/u, (word) => word.toLowerCase())) &&
    !left.split(/\s+/u).some(startsWithPastVerb) &&
    /^(?:i|we|he|she|they|you|it)\s+/iu.test(after) &&
    startsWithPastVerb(after.replace(/^\S+\s+(?:(?:both|also|recently|just)\s+)*/iu, ""));
}

/** Split at overt clause boundaries without cutting decimal literals or commas in dates and amounts. */
export function citedClauses(
  text: string, keepSharedScope?: (preceding: string) => boolean
): readonly Readonly<{ text: string; start: number; end: number }>[] {
  const clauses: Array<{ text: string; start: number; end: number }> = [];
  let start = 0;
  for (const match of text.matchAll(CLAUSE_BREAK)) {
    if (/^(?:,\s*)?(?:and|then)\s/iu.test(match[0])) {
      const after = text.slice(match.index + match[0].length);
      const sharedSubject = SHARED_SUBJECT.test(after);
      const explicitBoundary = /^(?:,|and\s+then\b)/iu.test(match[0]);
      if (!explicitBoundary && coordinatesSubject(text.slice(start, match.index), after)) continue;
      if (!explicitBoundary && !sharedSubject && !/^(?:i|we|he|she|they|you|it)\b/iu.test(after)) continue;
      // Only qualification can inherit an operator across a shared-subject coordination.
      if (sharedSubject && keepSharedScope?.(text.slice(start, match.index))) continue;
    }
    // Keep conjunctions with the following clause so isolated operands retain their qualifiers.
    const end = /^\p{L}/u.test(match[0]) ? match.index : match.index + match[0].length;
    if (/\S/u.test(text.slice(start, end))) clauses.push({ text: text.slice(start, end), start, end });
    start = end;
  }
  if (start < text.length) clauses.push({ text: text.slice(start), start, end: text.length });
  return clauses;
}

export function overlappingCitedClauses(
  span: IssuedSpanEntry, exposure: SourceExposureDescriptor, bytes: Buffer, keepSharedScope?: (preceding: string) => boolean
) {
  const start = bytes.subarray(0, span.abs_start - exposure.start_byte).toString("utf8").length;
  const end = start + span.text.length;
  return citedClauses(exposure.text, keepSharedScope).filter((clause) => clause.start < end && start < clause.end);
}

export function enclosingCitedClause(
  span: IssuedSpanEntry, exposure: SourceExposureDescriptor, bytes: Buffer, keepSharedScope?: (preceding: string) => boolean
): string {
  const clauses = overlappingCitedClauses(span, exposure, bytes, keepSharedScope);
  return clauses.length === 0 ? "" : exposure.text.slice(clauses[0]!.start, clauses.at(-1)!.end);
}
