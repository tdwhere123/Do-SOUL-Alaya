// Replay the actual pre-commit page attempts through the production fit owner.
import { createRequire } from "node:module";
import { isDeepStrictEqual } from "node:util";
import { AlayaError, SourceSemanticResourceLedger, stableCanonicalStringify } from "@do-soul/alaya-protocol";
import { StorageDatabase } from "@do-soul/alaya-storage";
import { verifyPassageEnrichmentReplay } from "../../../packages/core/dist/recall/runtime/passage-match-replay.js";
import { fitProjectedRecallPage } from "../../../packages/core/dist/recall/runtime/recall-page-fit.js";
import { sourceRootReaders } from "../../core-daemon/dist/runtime/recall-read-worker/source-root-readers.js";
import { createPassageFitReplay } from "../../core-daemon/dist/runtime/recall-read-worker/passage-fit-replay.js";
import { ordinaryEntryStopCause } from "../dist/runs/recall-measurement/ordinary/ordinary-entry-policy.js";
import { withRecallSnapshot } from "./recall-bound-snapshot.mjs";
import { passageParity } from "./recall-passage-parity.mjs";

const Database = createRequire(new URL("../package.json", import.meta.url))("better-sqlite3");
const rootId = target => target?.kind === "source_evidence" ? target.root_id : null;

/** This order is the observed field order, not a reconstruction from delivered answers. */
export function observedAccessOrder(capture) {
  const order = capture.access_orders?.find(row => row.status === "ordered" && !row.truncated);
  if (!order || order.total !== order.entries.length) throw new AlayaError("UNAVAILABLE", "complete field access order unavailable");
  const entries = order.entries.filter(entry => rootId(entry.target) !== null);
  if (entries.some(entry => !Number.isSafeInteger(entry.access_ordinal))) throw new AlayaError("UNAVAILABLE", "source access ordinal unavailable");
  const sorted = [...entries].sort((a, b) => a.access_ordinal - b.access_ordinal);
  const seen = new Set(), result = [];
  for (const entry of sorted) {
    const id = rootId(entry.target);
    if (!seen.has(id)) { seen.add(id); result.push(id); }
  }
  return result;
}

function comparableAttempt({ index, request, allowance, metadata, previews, outcome, first_recorded_message_only }) {
  const { continuation, ...membership } = index;
  const { continuation_id, capability, ...control } = continuation ?? {};
  return { index: { ...membership, continuation: continuation === null ? null : control },
    request, allowance, metadata, previews, outcome, first_recorded_message_only };
}

function replayAttempt(attempt, replaySource, livePassage, nativeAttempt) {
  if (attempt.codec !== "default" || !Array.isArray(attempt.previews) || !attempt.metadata || !attempt.index
    || !attempt.request || !attempt.outcome || !attempt.allowance) throw new AlayaError("UNAVAILABLE", "native page fit inputs unavailable");
  const { work_units, memory_bytes } = attempt.allowance;
  if (![work_units, memory_bytes].every(value => Number.isSafeInteger(value) && value >= 0)) {
    throw new AlayaError("UNAVAILABLE", "native page fit allowance unavailable");
  }
  if (attempt.first_recorded_message_only !== undefined && typeof attempt.first_recorded_message_only !== "boolean") {
    throw new AlayaError("UNAVAILABLE", "native page fit option unavailable");
  }
  const previews = new Map(attempt.previews);
  if (previews.size !== attempt.previews.length) throw new AlayaError("CONFLICT", "ambiguous native page preview keys");
  const meter = new SourceSemanticResourceLedger({ work_units, memory_bytes });
  const fit = fitProjectedRecallPage({ index: attempt.index, previews, metadata: attempt.metadata,
    request: attempt.request, request_digest: attempt.request_digest, meter,
    ...(attempt.first_recorded_message_only === true ? { first_recorded_message_only: true } : {}) });
  const outcome = { fits: fit.fits, bytes: fit.bytes, result_count: fit.result_count,
    interruption: fit.interruption ?? null, observation: fit.observation };
  if (!isDeepStrictEqual(outcome, attempt.outcome)) throw new AlayaError("CONFLICT", "native page fit replay differs from observed attempt");
  if (fit.interruption !== undefined) throw new AlayaError("UNAVAILABLE", `native page fit interrupted: ${fit.interruption}`);
  let passage;
  if (attempt.passage_enrichment !== undefined) {
    const native = nativeAttempt?.passage_enrichment;
    if (native === undefined || nativeAttempt.passage_fit_resources === undefined || attempt.passage_fit_resources === undefined) {
      throw new AlayaError("UNAVAILABLE", "native passage fit ledger unavailable");
    }
    if (!isDeepStrictEqual(nativeAttempt.passage_fit_resources, attempt.passage_fit_resources)) {
      throw new AlayaError("CONFLICT", "passage_enrichment resources differ from replayed fit ledger");
    }
    const verified = verifyPassageEnrichmentReplay(attempt.passage_enrichment, { ...attempt.request, ...replaySource },
      attempt.request_digest, {
        ...fit,
        metadata: native.settled_base.metadata,
        bytes: native.settled_base.bytes,
        first_recorded_message_only: attempt.first_recorded_message_only,
        ...native.allowance
      });
    if (!verified.valid) {
      throw new AlayaError("CONFLICT", `passage_enrichment replay differs: ${verified.reason}`);
    }
    if (livePassage !== undefined && JSON.stringify(verified.passage) !== JSON.stringify(livePassage)) {
      throw new AlayaError("CONFLICT", "passage replay differs from live page");
    }
    passage = verified.passage;
  } else if (livePassage !== undefined) {
    throw new AlayaError("UNAVAILABLE", "live passage has no settled replay evidence");
  }
  return { fit, passage };
}

/** Native attempts witness one execution. Other orders and displays need their own projection. */
export function simulateRecallDelivery(row, order, display = {}) {
  const capture = row.pool_capture, pages = capture?.pages, frames = capture?.page_attempts;
  if (capture?.status !== "captured" || !Array.isArray(pages) || !Array.isArray(frames)
    || pages.length === 0 || frames.length !== pages.length) throw new AlayaError("UNAVAILABLE", "complete native page attempts unavailable");
  const livePassageWindow = row.response_view === "passage" || pages[0].request?.response_view === "passage";
  if (livePassageWindow && pages.some(page => page.request?.response_view !== "passage")) {
    throw new AlayaError("CONFLICT", "native passage request view changed within its page sequence");
  }
  if (!Array.isArray(order) || new Set(order).size !== order.length) throw new AlayaError("VALIDATION", "policy order must contain unique roots");
  if (!isDeepStrictEqual(order, observedAccessOrder(capture)) || Object.keys(display).length > 0) {
    throw new AlayaError("UNAVAILABLE", "counterfactual projection attempts were not observed");
  }
  return withRecallSnapshot(row, (snapshotPath) => {
    const db = new Database(snapshotPath, { readonly: true, fileMustExist: true });
    let nativeReplay;
    try {
      db.pragma("query_only = ON");
      const storageDb = new StorageDatabase(snapshotPath, db);
      const replaySource = { workspace_id: row.workspace, authorized_scopes: ["project"], readers: sourceRootReaders(storageDb) };
      if (livePassageWindow) nativeReplay = createPassageFitReplay(storageDb, row.workspace);
      const intervals = [], passagePages = [];
      let occupied = 0, previous = null, stop = null, lastPassageEnrichment = undefined;
      for (let pageIndex = 0; pageIndex < frames.length; pageIndex++) {
        const frame = frames[pageIndex], page = pages[pageIndex], metadata = capture.page_metadata?.[pageIndex];
        if (!Array.isArray(frame.attempts) || frame.attempts.length === 0 || frame.request_id !== metadata?.request_id
          || !isDeepStrictEqual(page.request?.continuation ?? null, previous)) throw new AlayaError("UNAVAILABLE", "native page attempt sequence unavailable");
        const livePassage = page.request?.response_view === "passage" ? page.passage_output : undefined;
        if (page.request?.response_view === "passage" && livePassage == null) {
          throw new AlayaError("UNAVAILABLE", "live passage output unavailable");
        }
        const request = metadata.passage_fit_request;
        let nativeAttempts;
        if (nativeReplay !== undefined) {
          if (request === undefined) throw new AlayaError("UNAVAILABLE", "native passage fit request unavailable");
          if (!isDeepStrictEqual(request.authorized_scopes, { mode: "named", scopes: replaySource.authorized_scopes }) ||
            !isDeepStrictEqual(request.continuation ?? null, previous)) {
            throw new AlayaError("CONFLICT", "native passage fit request differs from the bound scope or continuation");
          }
          nativeAttempts = nativeReplay.next(request, pageIndex + 1 < frames.length);
          if (nativeAttempts.length !== frame.attempts.length) {
            throw new AlayaError("CONFLICT", "native passage fit attempt count differs from snapshot replay");
          }
          for (const [i, attempt] of frame.attempts.entries()) {
            const observed = comparableAttempt(attempt), expected = comparableAttempt(nativeAttempts[i]);
            const difference = Object.keys(expected).find(key => stableCanonicalStringify(observed[key]) !== stableCanonicalStringify(expected[key]));
            if (difference !== undefined) {
              throw new AlayaError("CONFLICT", `native passage fit ${difference} differs from snapshot replay (page ${pageIndex + 1}, attempt ${i + 1})`);
            }
          }
        }
        let fit, passage, finalAttempt;
        frame.attempts.forEach((attempt, attemptIndex) => {
          ({ fit, passage } = replayAttempt(attempt, replaySource,
            attemptIndex === frame.attempts.length - 1 ? livePassage : undefined, nativeAttempts?.[attemptIndex]));
          finalAttempt = attempt;
          if (fit.fits !== (attemptIndex === frame.attempts.length - 1)) throw new AlayaError("CONFLICT", "native page fit commit sequence unavailable");
        });
        if (!fit || fit.result_count !== fit.index.entries.length
          || !isDeepStrictEqual(fit.index.entries, metadata.entries.map(item => item.entry))
          || fit.result_count !== page.occupied_slots) throw new AlayaError("CONFLICT", "native fitted membership is not bound to its page");
        if (finalAttempt?.passage_enrichment !== undefined) lastPassageEnrichment = finalAttempt.passage_enrichment;
        if (livePassageWindow) {
          passagePages.push({ passage });
        } else {
          fit.index.entries.forEach((entry, offset) => {
            if (rootId(entry.target) !== null) intervals.push({ slot_index: occupied + offset,
              target: entry.target, span: entry.target.span ?? null });
          });
        }
        occupied += fit.result_count;
        const delivered = livePassageWindow ? passage : fit.index;
        previous = delivered.continuation ?? null;
        stop = ordinaryEntryStopCause(delivered, occupied, pageIndex + 1);
        if (pageIndex < frames.length - 1 && stop !== null) throw new AlayaError("CONFLICT", "native page sequence continued after its stop");
      }
      const completedWindow = stop === "observed_ten_slot_prefix" || stop === "occupancy_tail_exhausted";
      const observedPassageTail = livePassageWindow && stop === "no_issued_continuation";
      if ((!completedWindow && !observedPassageTail) || stop !== row.stop_cause) {
        throw new AlayaError("CONFLICT", "native page sequence has no matching completed stop");
      }
      const parity = livePassageWindow ? passageParity(passagePages) : undefined;
      return {
        pages: frames.length,
        metadata_scope: "captured_native",
        intervals: parity?.passage_intervals ?? intervals,
        ...(parity === undefined ? {} : { ...parity, stop_cause: stop }),
        ...(lastPassageEnrichment === undefined ? {} : { passage_enrichment: lastPassageEnrichment })
      };
    } finally {
      nativeReplay?.close();
      db.close();
    }
  });
}
