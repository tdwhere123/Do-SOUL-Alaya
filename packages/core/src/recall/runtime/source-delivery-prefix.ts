import type { QueryInterpretation, SourceDeliveryBoundaries } from "@do-soul/alaya-protocol";

/** The admitted-condition delivery domain is shared by acquisition and payload projection. */
export function sourceDeliveryConditions(interpretation: QueryInterpretation) {
  const proposal = interpretation.interpretation_proposal;
  return proposal?.evidence_conditions === undefined
    || proposal.question_time === undefined && interpretation.time_window !== undefined
    ? undefined : proposal.evidence_conditions;
}

export function sourceNominationCoordinates(interpretation: QueryInterpretation) {
  const proposal = interpretation.interpretation_proposal;
  const evidenceConditions = sourceDeliveryConditions(interpretation);
  return {
    ...(proposal?.question_time === undefined ? {} : { questionTime: proposal.question_time }),
    // A question window becomes the conditions' time dimension. A query window alone has no witness rule.
    ...(evidenceConditions === undefined ? {} : {
      evidenceConditions,
      ...(proposal?.evidence_relation === undefined ? {} : { evidenceRelation: proposal.evidence_relation })
    })
  };
}

/** Core owns the delivery unit order. Storage supplies recorded span facts only.
 * The message purpose is produced by host-occurrence admission, never inferred.
 * Choosing the unit precedes fitting: an oversized message cannot become a line.
 */
export function sourceDeliveryEnds(boundaries: SourceDeliveryBoundaries | undefined, start = 0): readonly number[] | undefined {
  if (boundaries?.status !== "available") return undefined;
  const unit = boundaries.spans.some(span => span.purpose === "message") ? "message" : "line";
  return boundaries.spans.filter(span => span.purpose === unit).map(span => span.end_offset - start);
}

/** Fit a literal source prefix, then prefer the largest recorded structural end.
 * Ends are relative to this text's source start and already belong to the single
 * coarsest available unit. The caller owns source authority and lookup accounting.
 * Undefined means unavailable; an empty set means a successful lookup found none.
 */
export function sourceDeliveryPrefix(text: string, fits: (prefix: string) => boolean,
  recordedEnds?: readonly number[]): string {
  let low = 0, high = text.length;
  while (low < high) {
    const end = Math.ceil((low + high) / 2);
    if (fits(text.slice(0, end))) low = end;
    else high = end - 1;
  }
  // Never expose half a surrogate pair when converting the fitted prefix to UTF-8.
  if (low > 0 && low < text.length && /[\uD800-\uDBFF]/u.test(text[low - 1]!)
    && /[\uDC00-\uDFFF]/u.test(text[low]!)) low -= 1;
  const prefix = text.slice(0, low);
  const alignedEnd = completeSourceDeliveryEnd(prefix, recordedEnds);
  return alignedEnd === undefined ? prefix : Buffer.from(prefix).subarray(0, alignedEnd).toString("utf8");
}

/** A complete recorded unit is different from a nonempty UTF-8 fragment. */
export function completeSourceDeliveryEnd(text: string, recordedEnds?: readonly number[]): number | undefined {
  if (recordedEnds === undefined || recordedEnds.length === 0) return undefined;
  const bytes = Buffer.from(text);
  let alignedEnd = 0;
  for (const end of recordedEnds) {
    if (Number.isSafeInteger(end) && end > alignedEnd && end <= bytes.length
      && (end === bytes.length || (bytes[end]! & 0xc0) !== 0x80)) alignedEnd = end;
  }
  return alignedEnd === 0 ? undefined : alignedEnd;
}

/** Lower bound on UTF-8 content bytes a hydrated source entry occupies in an encoded page. */
export function minHydratedSourceEntryBytes(
  preview: string | undefined,
  boundaries: SourceDeliveryBoundaries | undefined,
  contentStart = 0
): number {
  if (preview === undefined) return 0;
  const rawBytes = Buffer.byteLength(preview, "utf8");
  const ends = sourceDeliveryEnds(boundaries, contentStart);
  const firstEnd = ends?.find(end => end > 0);
  return firstEnd === undefined ? rawBytes : Math.min(rawBytes, firstEnd);
}
