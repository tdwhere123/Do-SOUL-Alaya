// Replay the actual pre-commit page attempts through the production fit owner.
import { createRequire } from "node:module";
import { isDeepStrictEqual } from "node:util";
import { AlayaError, SourceSemanticResourceLedger, hostOccurrenceIsMessage } from "@do-soul/alaya-protocol";
import { fieldContractSha256 } from "@do-soul/alaya-core";
import {
  StorageDatabase,
  SqliteEvidenceCapsuleRepo,
  SqliteFieldSourceRecordRepo,
  SqliteSourceRootRecallReader
} from "@do-soul/alaya-storage";
import { verifyPassageEnrichmentReplay } from "../../../packages/core/dist/recall/runtime/passage-match-replay.js";
import { fitProjectedRecallPage } from "../../../packages/core/dist/recall/runtime/recall-page-fit.js";
import { ordinaryEntryStopCause } from "../dist/runs/recall-measurement/ordinary/ordinary-entry-policy.js";
import { withRecallSnapshot } from "./recall-bound-snapshot.mjs";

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

function replayAttempt(attempt, readBoundOccurrences, readBoundSourceSlice, livePassage) {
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
  const fit = fitProjectedRecallPage({ index: attempt.index, previews, metadata: attempt.metadata,
    request: attempt.request, request_digest: attempt.request_digest,
    meter: new SourceSemanticResourceLedger({ work_units, memory_bytes }),
    ...(attempt.first_recorded_message_only === true ? { first_recorded_message_only: true } : {}) });
  const outcome = { fits: fit.fits, bytes: fit.bytes, result_count: fit.result_count,
    interruption: fit.interruption ?? null, observation: fit.observation };
  if (!isDeepStrictEqual(outcome, attempt.outcome)) throw new AlayaError("CONFLICT", "native page fit replay differs from observed attempt");
  if (fit.interruption !== undefined) throw new AlayaError("UNAVAILABLE", `native page fit interrupted: ${fit.interruption}`);
  if (attempt.passage_enrichment !== undefined) {
    const verified = verifyPassageEnrichmentReplay(attempt.passage_enrichment, attempt.request, attempt.request_digest, {
      index: fit.index,
      previews: fit.previews,
      metadata: fit.metadata,
      bytes: fit.bytes,
      result_count: fit.result_count,
      first_recorded_message_only: attempt.first_recorded_message_only === true,
      readBoundOccurrences,
      readBoundSourceSlice
    });
    if (!verified.valid) {
      throw new AlayaError("CONFLICT", `passage_enrichment replay differs: ${verified.reason}`);
    }
    if (livePassage !== undefined && JSON.stringify(verified.passage) !== JSON.stringify(livePassage)) {
      throw new AlayaError("CONFLICT", "passage replay differs from live page");
    }
  } else if (livePassage !== undefined) {
    throw new AlayaError("UNAVAILABLE", "live passage has no settled replay evidence");
  }
  return fit;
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
    try {
      db.pragma("query_only = ON");
      const storageDb = new StorageDatabase(snapshotPath, db);
      const sourceRepo = new SqliteFieldSourceRecordRepo(storageDb, fieldContractSha256);
      const rootReader = new SqliteSourceRootRecallReader(sourceRepo, new SqliteEvidenceCapsuleRepo(storageDb));
      const readBoundOccurrences = (target) => {
        if (target.workspace_id !== row.workspace) return null;
        const res = sourceRepo.readHostInventory({
          workspaceId: target.workspace_id,
          recordId: target.root_id,
          sourceVersion: target.source_version,
          contentDigest: target.content_digest,
          authorizedScopes: ["project"],
          workLimit: 10_000_000,
          nativeByteLimit: 16 * 1024 * 1024,
          memoryLimit: 48 * 1024 * 1024
        });
        if (res.status !== "captured" || res.inventory === undefined) return null;
        return res.inventory.occurrences
          .filter(hostOccurrenceIsMessage)
          .map((occ) => ({
            occurrence_id: occ.occurrence_id,
            start_byte: occ.utf8_span[0],
            end_byte: occ.utf8_span[1],
            role: occ.role
          }));
      };
      const readBoundSourceSlice = (target, startByte, endByte) => {
        if (target.workspace_id !== row.workspace) return null;
        const byteLimit = endByte - startByte;
        if (!Number.isSafeInteger(startByte) || !Number.isSafeInteger(endByte) || byteLimit <= 0) return null;
        const hydrated = rootReader.hydrate(
          target.workspace_id,
          { kind: "source_evidence", ...target },
          byteLimit,
          startByte,
          Math.max(65_536, byteLimit * 4),
          10_000_000
        );
        if (
          hydrated.unavailable ||
          hydrated.row === null ||
          hydrated.row.content_start !== startByte ||
          hydrated.row.content_end !== endByte ||
          typeof hydrated.row.content !== "string"
        ) {
          return null;
        }
        return {
          content: hydrated.row.content,
          content_complete: hydrated.row.content_complete === true
        };
      };
      const intervals = [];
      let occupied = 0, previous = null, stop = null, lastPassageEnrichment = undefined;
      for (let pageIndex = 0; pageIndex < frames.length; pageIndex++) {
        const frame = frames[pageIndex], page = pages[pageIndex], metadata = capture.page_metadata?.[pageIndex];
        if (!Array.isArray(frame.attempts) || frame.attempts.length === 0 || frame.request_id !== metadata?.request_id
          || !isDeepStrictEqual(page.request?.continuation ?? null, previous)) throw new AlayaError("UNAVAILABLE", "native page attempt sequence unavailable");
        const livePassage = page.request?.response_view === "passage" ? page.passage_output : undefined;
        if (page.request?.response_view === "passage" && livePassage == null) {
          throw new AlayaError("UNAVAILABLE", "live passage output unavailable");
        }
        let fit, finalAttempt;
        frame.attempts.forEach((attempt, attemptIndex) => {
          fit = replayAttempt(attempt, readBoundOccurrences, readBoundSourceSlice,
            attemptIndex === frame.attempts.length - 1 ? livePassage : undefined);
          finalAttempt = attempt;
          if (fit.fits !== (attemptIndex === frame.attempts.length - 1)) throw new AlayaError("CONFLICT", "native page fit commit sequence unavailable");
        });
        if (!fit || fit.result_count !== fit.index.entries.length
          || !isDeepStrictEqual(fit.index.entries, metadata.entries.map(item => item.entry))
          || fit.result_count !== page.occupied_slots) throw new AlayaError("CONFLICT", "native fitted membership is not bound to its page");
        if (finalAttempt?.passage_enrichment !== undefined) lastPassageEnrichment = finalAttempt.passage_enrichment;
        fit.index.entries.forEach((entry, offset) => {
          if (rootId(entry.target) !== null) intervals.push({ slot_index: occupied + offset,
            target: entry.target, span: entry.target.span ?? null });
        });
        occupied += fit.result_count;
        previous = fit.index.continuation;
        stop = ordinaryEntryStopCause(fit.index, occupied, pageIndex + 1);
        if (pageIndex < frames.length - 1 && stop !== null) throw new AlayaError("CONFLICT", "native page sequence continued after its stop");
      }
      const completedWindow = stop === "observed_ten_slot_prefix" || stop === "occupancy_tail_exhausted";
      const observedPassageTail = livePassageWindow && stop === "no_issued_continuation";
      if ((!completedWindow && !observedPassageTail) || stop !== row.stop_cause) {
        throw new AlayaError("CONFLICT", "native page sequence has no matching completed stop");
      }
      return {
        pages: frames.length,
        metadata_scope: "captured_native",
        intervals,
        ...(livePassageWindow ? { stop_cause: stop } : {}),
        ...(lastPassageEnrichment === undefined ? {} : { passage_enrichment: lastPassageEnrichment })
      };
    } finally {
      db.close();
    }
  });
}
