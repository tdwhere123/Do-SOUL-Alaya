import { fieldContractSha256 } from "../../shared/field-hash.js";
import {
  candidateFramingWork,
  commitTrackerFit,
  measureCandidateEnrichment,
  type BudgetTracker
} from "./passage-match-budget.js";
import {
  MIN_PASSAGE_SOURCE_READ_WORK,
  PASSAGE_SOURCE_READ_FRAMING_WORK,
  UTF8_FORWARD_SNAP_BYTES,
  fragmentStartBeforeUtf8Snap,
  passageNativeReadWork,
  sliceOccurrenceFragment,
  type ReadableSourceWindow
} from "./passage-match-intervals.js";
import type { PassageItemEnrichment, PassageItemEnrichmentFragment, PassagePageEnrichmentAttempt } from "./passage-match-replay.js";
import type { encodeRecallPageResponse } from "./recall-page-encoding.js";

type ReplayMeasurement = Readonly<{
  readonly baseWire: ReturnType<typeof encodeRecallPageResponse>;
  readonly tracker: BudgetTracker;
  readonly prepared: Record<string, PassageItemEnrichment>;
}>;

/** Reserve the minimum provable read and codec costs without reading source bytes. */
export function minimumAttemptWork(replay: ReplayMeasurement, attempt: PassagePageEnrichmentAttempt,
  minimumReads: number): number {
  const rw = attempt.read_window!;
  const readCost = passageNativeReadWork(0) + PASSAGE_SOURCE_READ_FRAMING_WORK;
  let measurements = 0;
  const { open_at: openAt, tried_caps: caps, rejected_reasons: rejections, accepted_fragment: accepted } = attempt;
  const rows = replay.baseWire.results.length;
  if (openAt !== undefined || rejections.some(reason => reason.startsWith("open_at:") && reason !== "open_at:framing_work_exhausted")) {
    measurements += candidateFramingWork(replay.tracker, rows, 0);
  }
  for (const cap of caps) {
    if (accepted === undefined && cap === caps.at(-1) && rejections.includes(`cap_${cap}:framing_work_exhausted`)) continue;
    const rawStart = fragmentStartBeforeUtf8Snap(rw.content_start, rw.content_end, openAt!, attempt.match.end_byte, cap);
    const minBytes = Math.max(1, Math.min(cap, rw.content_end - rawStart) - 2 * UTF8_FORWARD_SNAP_BYTES);
    const bytes = accepted !== undefined && cap === caps.at(-1) ? accepted.bytes : minBytes;
    measurements += candidateFramingWork(replay.tracker, rows, bytes);
  }
  return (minimumReads - 1) * readCost + Math.max(MIN_PASSAGE_SOURCE_READ_WORK, readCost + measurements);
}

/** Measure the prepared history, which survives even when delivery later drops an address or fragment. */
export function replayAttemptMeasurements(replay: ReplayMeasurement, attempt: PassagePageEnrichmentAttempt,
  window: ReadableSourceWindow, verifiedOpenAt: number | undefined):
  Readonly<{ readonly error: string } | { readonly fragment?: PassageItemEnrichmentFragment }> {
  const { tracker, baseWire, prepared } = replay;
  const { entry_key: key, open_at: openAt, accepted_fragment: accepted, tried_caps: caps, rejected_reasons: rejections } = attempt;
  const rejectedOpen = rejections.find(reason => reason.startsWith("open_at:"));
  if (verifiedOpenAt === undefined) return rejectedOpen === undefined ? {} :
    { error: "passage_enrichment attempt claims framing without a verified open_at" };
  if (openAt === undefined && rejectedOpen === undefined) return { error: "passage_enrichment attempt omitted verified open_at" };
  const open = { open_at: verifiedOpenAt };
  const openFit = measureCandidateEnrichment({ baseWire, tracker, candidateMap: { ...prepared, [key]: open }, fragBytes: 0 });
  const workError = { error: "passage_enrichment attempt exceeds framing work allowance" };
  if (openAt === undefined) {
    const exhausted = !openFit.fits && openFit.reason === "framing_work_exhausted";
    return exhausted !== (rejectedOpen === "open_at:framing_work_exhausted") ? workError : {};
  }
  if (!openFit.fits) return openFit.reason === "framing_work_exhausted" ? workError
    : { error: "passage_enrichment open_at exceeds producer allowance" };
  const contentBuf = Buffer.from(window.content, "utf8");
  for (const cap of caps) {
    const fragment = sliceOccurrenceFragment({
      contentStart: window.content_start, contentBuf, occStart: window.content_start, occEnd: window.content_end,
      openAt, match: attempt.match, cap, role: attempt.verified_occurrence!.recorded_role, windowComplete: window.content_complete
    });
    const expectAccepted = accepted !== undefined && cap === caps.at(-1);
    if (expectAccepted && (fragment === undefined || accepted.start_byte !== fragment.start_byte ||
      accepted.end_byte !== fragment.end_byte || fieldContractSha256(fragment.text) !== accepted.text_sha256 ||
      (accepted.content_complete === true) !== (fragment.content_complete === true))) {
      return { error: "passage_enrichment attempt accepted_fragment differs from producer slicer" };
    }
    if (fragment === undefined) continue;
    const item = { ...open, extra_fragments: [fragment] };
    const fit = measureCandidateEnrichment({ baseWire, tracker, candidateMap: { ...prepared, [key]: item },
      fragBytes: fragment.end_byte - fragment.start_byte });
    if (!fit.fits && fit.reason === "framing_work_exhausted") {
      if (expectAccepted || cap !== caps.at(-1) || !rejections.includes(`cap_${cap}:framing_work_exhausted`)) return workError;
      break;
    }
    if (rejections.includes(`cap_${cap}:framing_work_exhausted`)) return workError;
    if (expectAccepted) {
      if (!fit.fits) return { error: "passage_enrichment accepted_fragment exceeds producer allowance" };
      prepared[key] = item;
      commitTrackerFit(tracker, fit);
      return { fragment };
    }
  }
  prepared[key] = open;
  commitTrackerFit(tracker, openFit);
  return {};
}
