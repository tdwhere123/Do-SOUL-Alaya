import type {
  GroundedObservation, IssuedSpanEntry, ObservationAdmissionResult, ObservationIdentitySort, SourceExposureDescriptor, SourceSemanticResourceLedger
} from "@do-soul/alaya-protocol";
import { citedClauses, enclosingCitedClause, spanReopenedIn } from "./cited-observation-clause.js";
import { findUnsplitQuoteCodeRanges } from "./numeric-quote-grounding.js";
import { versionedPinKey } from "./physical-interval-coverage.js";
import { deriveCalendarInterval } from "./relative-calendar-grounding.js";

type TemporalReading = GroundedObservation["temporal_reading"];
const undated = { kind: "undated" } as const;

export function resolveObservationCalendar(input: Readonly<{
  mention: IssuedSpanEntry;
  timeSpan?: IssuedSpanEntry;
  quote?: string;
  exposure?: SourceExposureDescriptor;
  identitySort?: ObservationIdentitySort;
  temporalKind?: "any" | "within_window";
  asOf?: string;
  meter?: SourceSemanticResourceLedger;
}>): TemporalReading {
  const { mention, timeSpan = mention, quote, exposure, identitySort, temporalKind, asOf, meter } = input;
  if (identitySort?.kind === "recurrence_slot" && identitySort.projection === "weekday" &&
      temporalKind !== "within_window" && asOf === undefined) return undated;
  meter?.charge(1 + Math.ceil((mention.text.length + timeSpan.text.length) / 64), 0, "calendar anchor scan");
  // A lone date in a multi-clause mention need not belong to the clause that qualifies the event.
  if (citedClauses(mention.text.trim()).length !== 1) return undated;
  const local = deriveCalendarInterval(mention, exposure?.recorded_at);
  if (local.status === "resolved") {
    if (exposure !== undefined) {
      const clause = enclosingCitedClause(mention, exposure, Buffer.from(exposure.text, "utf8"));
      const governing = deriveCalendarInterval({ text: clause, rel_start: 0, rel_end: Buffer.byteLength(clause) }, exposure.recorded_at);
      if (governing.status !== "resolved" || governing.start_iso !== local.start_iso || governing.end_iso !== local.end_iso) return undated;
    }
    return { kind: "interval", start_iso: local.start_iso, end_iso: local.end_iso, time_span: mention };
  }
  if (local.reason !== "no_temporal_expression" || timeSpan === mention) return undated;
  const linked = deriveCalendarInterval(timeSpan, exposure?.recorded_at);
  if (linked.status !== "resolved") return undated;
  const reading = { kind: "interval", start_iso: linked.start_iso, end_iso: linked.end_iso, time_span: timeSpan } as const;
  // Legacy full submissions stage an absolute operand for the delivery verifier to reopen and check for locality.
  if (exposure === undefined) return reading;
  const bytes = Buffer.from(exposure.text, "utf8");
  if (!spanReopenedIn(mention, exposure, bytes) || !spanReopenedIn(timeSpan, exposure, bytes)) return undated;
  if (quote !== undefined && !findUnsplitQuoteCodeRanges(timeSpan, quote, meter).some(({ relStart, relEnd }) =>
    relStart <= linked.anchorStartByte && linked.anchorEndByte <= relEnd)) return undated;

  const sliceStart = timeSpan.abs_start - timeSpan.rel_start;
  const start = Math.min(mention.abs_start, sliceStart + linked.anchorStartByte) - exposure.start_byte;
  const end = Math.max(mention.abs_end, sliceStart + linked.anchorEndByte) - exposure.start_byte;
  // A linked span can extend beyond the local clause. Only its actual anchor may date this mention.
  const carrier = bytes.toString("utf8", start, end).trim();
  if (citedClauses(carrier).length !== 1) return undated;
  const carrierInterval = deriveCalendarInterval({ text: carrier, rel_start: 0, rel_end: Buffer.byteLength(carrier) }, exposure.recorded_at);
  if (carrierInterval.status !== "resolved" || carrierInterval.start_iso !== linked.start_iso || carrierInterval.end_iso !== linked.end_iso) {
    return undated;
  }
  return reading;
}

export function applySiblingCalendarLocality(
  results: readonly ObservationAdmissionResult[], meter?: SourceSemanticResourceLedger,
  trustedQuotes?: ReadonlyMap<string, string | undefined>
): ObservationAdmissionResult[] {
  const observations = results.flatMap((row) => row.status === "admitted" ? [row.observation] : []);
  return results.map((row) => {
    if (row.status !== "admitted" || row.observation.temporal_reading.kind !== "interval") return row;
    const obs = row.observation;
    const reading = row.observation.temporal_reading;
    const span = reading.time_span;
    if (span === obs.mention_span || span.abs_start === obs.mention_span.abs_start && span.abs_end === obs.mention_span.abs_end) return row;
    const mention = obs.mention_span;
    const pin = versionedPinKey(obs);
    meter?.charge(observations.length, 0, "sibling calendar locality scan");
    const siblings = observations.flatMap((other) => {
      if (other === obs || versionedPinKey(other) !== pin) return [];
      const sibling = other.mention_span;
      return (mention.abs_end <= sibling.abs_start || sibling.abs_end <= mention.abs_start) &&
        span.abs_start < sibling.abs_end && sibling.abs_start < span.abs_end ? [sibling] : [];
    });
    if (siblings.length === 0) return row;
    const overlapsSibling = trustedQuotes === undefined ? overlapsCalendarAnchor(obs, span, siblings)
      : overlapsTrustedTimeQuote(span, siblings, trustedQuotes.get(obs.observation_id), meter);
    if (!overlapsSibling) return row;
    const { effective_at_iso: _dropped, ...rest } = obs;
    return { status: "admitted", observation: { ...rest, temporal_reading: undated } };
  });
}

function overlapsCalendarAnchor(obs: GroundedObservation, span: IssuedSpanEntry, siblings: readonly IssuedSpanEntry[]): boolean {
  const anchor = deriveCalendarInterval(span, obs.recorded_at);
  if (anchor.status !== "resolved") return false;
  const origin = span.abs_start - span.rel_start;
  return siblings.some(({ abs_start, abs_end }) => origin + anchor.anchorStartByte < abs_end && abs_start < origin + anchor.anchorEndByte);
}

function overlapsTrustedTimeQuote(
  span: IssuedSpanEntry, siblings: readonly IssuedSpanEntry[], quote: string | undefined, meter?: SourceSemanticResourceLedger
): boolean {
  if (quote === undefined) return siblings.some(({ abs_start, abs_end }) => span.abs_start === abs_start && span.abs_end === abs_end);
  const origin = span.abs_start - span.rel_start;
  return !findUnsplitQuoteCodeRanges(span, quote, meter).some(({ relStart, relEnd }) =>
    siblings.every(({ abs_start, abs_end }) => origin + relStart >= abs_end || origin + relEnd <= abs_start));
}
