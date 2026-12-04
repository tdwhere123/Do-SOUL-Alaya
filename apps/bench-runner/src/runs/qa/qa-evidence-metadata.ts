import { normalizeObservationInstantToUtc } from "@do-soul/alaya-protocol";
import type { QaDeliveredCandidate } from "./qa-public-recall.js";

type EvidenceMetadata = Pick<QaDeliveredCandidate, "recordedAt" | "eventDate" | "sourceTime" | "sourceDisclosure">;

const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const LEGACY_CLOCK = /^(\d{4})[/-](\d{2})[/-](\d{2})(?:\s+\([^)]*\))?(?:\s+(\d{2}:\d{2}(?::\d{2})?))?$/u;

function readClock(raw: string | undefined) {
  if (raw === undefined) return undefined;
  const instant = normalizeObservationInstantToUtc(raw);
  if (instant !== undefined) {
    // The instant is useful for sorting, while the calendar day belongs to the supplied offset.
    const day = raw.slice(0, 10);
    const weekday = WEEKDAYS[new Date(day).getUTCDay()];
    return { display: `${raw} (${day} ${weekday})`, coordinate: Date.parse(instant) };
  }
  const legacy = LEGACY_CLOCK.exec(raw);
  if (legacy === null) return { display: raw, coordinate: Infinity };
  const day = `${legacy[1]}-${legacy[2]}-${legacy[3]}`;
  const weekday = WEEKDAYS[new Date(day).getUTCDay()];
  const coordinate = Date.parse(legacy[4] === undefined ? day : `${day}T${legacy[4]}Z`);
  return { display: raw === day && weekday !== undefined ? `${day} (${weekday})` : raw, coordinate };
}

export function displaySortCoordinate({ recordedAt, sourceTime, eventDate }: EvidenceMetadata): number {
  return readClock(recordedAt ?? sourceTime ?? eventDate)?.coordinate ?? Infinity;
}

export function compatibleQaClocks(left: EvidenceMetadata, right: EvidenceMetadata, allowEnrichment: boolean): boolean {
  return (["recordedAt", "eventDate", "sourceTime"] as const).every((clock) =>
    left[clock] === right[clock] || (allowEnrichment && (left[clock] === undefined || right[clock] === undefined)));
}

export function qaEvidenceMetadata({ recordedAt, eventDate, sourceTime, sourceDisclosure }: EvidenceMetadata) {
  const qualifiers = [
    ["material_kind", sourceDisclosure?.materialKind === "original_body" ? undefined : sourceDisclosure?.materialKind],
    ["validity", sourceDisclosure?.validity],
    ["proof_use", sourceDisclosure?.proofUse],
    ["temporal_state", sourceDisclosure?.temporalState]
  ].flatMap(([kind, value]) => value !== undefined && /^[a-z][a-z0-9_-]{0,63}$/u.test(value) ? [`${kind}:${value}`] : []);
  return {
    recorded: readClock(recordedAt)?.display,
    event: readClock(eventDate)?.display,
    source_time: readClock(sourceTime)?.display,
    disclosure: qualifiers.length > 0 ? qualifiers.join(",") : undefined
  };
}

export function qaEvidenceHeader(passage: EvidenceMetadata & Pick<QaDeliveredCandidate, "speaker">): string[] {
  return Object.entries({ ...qaEvidenceMetadata(passage), speaker: passage.speaker?.trim() })
    .flatMap(([key, value]) => value ? [`${key}=${value}`] : []);
}
