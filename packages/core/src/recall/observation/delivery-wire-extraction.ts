import {
  SourceSemanticResourceExhausted,
  type SourceSemanticResourceLedger,
  canonicalJson,
  decodePageSourceDisclosure,
  indexEntryCacheKey,
  sourceDisclosure,
  type GroundedObservation,
  type PassageDirectoryAttribution,
  type ProjectPassageRecallOptions,
  type RecallMemberIndexLine,
  type SoulMemorySearchResponseWire,
  type SoulRecallPassageResponse,
  type SourceDisclosure,
  type SourceExposureDescriptor,
  type TaskDeliveryReceipt
} from "@do-soul/alaya-protocol";
import { RecallEnvelopeFraming, withRecallScratch } from "../runtime/recall-envelope-framing.js";
import { measurePassageEnrichmentWithinAllowance, projectRecallPassageWithinAllowance } from "../runtime/recall-final-projection.js";
import { matchingRecallPassageProof, sameRecallProjectionData } from "../runtime/recall-projection-proof.js";
import { fieldContractSha256 } from "../../shared/field-hash.js";
import { readTargetMatchesObsPin } from "./physical-interval-coverage.js";
import type { DirectoryClueEntry, UnreadSpanHint } from "./task-gap-operator.js";
import { directoryOpeningWindow } from "./task-gap-routing.js";
import { hasTaskGroundingEof } from "./task-grounding-eof.js";

export type DeliveredByteFragment = Readonly<{
  workspace_id: string;
  root_id: string;
  source_version: string;
  content_digest: string;
  start_byte: number;
  end_byte: number;
  text: string;
  recorded_at?: string;
  more_after?: boolean;
}>;

export type ExtractedWireDelivery = Readonly<{
  encoder_id: TaskDeliveryReceipt["encoder_id"];
  delivery_id: string;
  delivered_slot_count: number;
  within_budget_rows: boolean | undefined;
  fragments: readonly DeliveredByteFragment[];
  exposures: readonly SourceExposureDescriptor[];
  unread_spans: readonly UnreadSpanHint[];
  directory_entries: readonly DirectoryClueEntry[];
  disclosure_invalid: boolean;
  disclosure_error?: string;
  unpinned_public_passage?: boolean;
}>;

type PassagePin = Readonly<{ workspace_id: string; root_id: string; source_version: string; content_digest: string }>;

export function isPassageWire(wire: SoulMemorySearchResponseWire | SoulRecallPassageResponse): wire is SoulRecallPassageResponse {
  return "response_view" in wire && wire.response_view === "passage";
}

export function extractOrdinaryWire(
  wire: SoulMemorySearchResponseWire, workspaceId: string, meter: SourceSemanticResourceLedger,
  projectionOptions?: ProjectPassageRecallOptions, companionOnly = false
): ExtractedWireDelivery {
  const deltaAllowed = wire.index === undefined || wire.index.representation.disclosure_codec === "page_delta";
  const fragments: DeliveredByteFragment[] = [];
  const exposures: SourceExposureDescriptor[] = [];
  const unreadSpans: UnreadSpanHint[] = [];
  let anchor: SourceDisclosure | undefined;
  let disclosureInvalid = false;
  let disclosureError: string | undefined;
  let totalRowTokens = 0;
  let maxRowTokens = Infinity;

  for (let i = 0; i < wire.results.length; i += 1) {
    const row = wire.results[i]!;
    totalRowTokens += row.budget_state.token_estimate;
    maxRowTokens = Math.min(maxRowTokens, row.budget_state.max_total_tokens);
    let decoded: SourceDisclosure | undefined;
    if (row.source_disclosure !== undefined) {
      if (!deltaAllowed && !Array.isArray(row.source_disclosure)) {
        disclosureInvalid = true;
        disclosureError = "page_delta_without_codec";
        continue;
      }
      try {
        decoded = decodePageSourceDisclosure(row.source_disclosure, anchor);
        anchor ??= decoded;
      } catch (err) {
        disclosureInvalid = true;
        disclosureError = err instanceof Error ? err.message : "disclosure_decode_failed";
        continue;
      }
    } else if (row.target.kind === "source_evidence") {
      disclosureInvalid = true;
      disclosureError = "missing_source_disclosure";
      continue;
    }
    if (row.target.kind !== "source_evidence") continue;
    const span = row.target.span;
    const nonempty = row.payload_available === true && span !== undefined && span.content_end !== span.content_start;
    if (nonempty && !matchesUtf8Length(row.content_preview, span.content_end - span.content_start, meter)) {
      disclosureInvalid = true; disclosureError = "span_byte_length_mismatch";
      continue;
    }
    if (companionOnly) continue;
    const label = `R${String(i + 1).padStart(2, "0")}`;
    const { workspace_id, root_id, source_version, content_digest } = row.target;
    const pin = { workspace_id, root_id, source_version, content_digest };
    const slot = { label, delivery_id: wire.delivery_id };
    if (!nonempty) {
      if (row.payload_available !== true || span === undefined || !span.content_complete || span.content_start > 0) {
        meter.charge(0, 88, "receipt unread source span");
        unreadSpans.push({ ...pin, ...slot, next_offset: 0 });
      }
      continue;
    }
    meter.charge(0, 136, "receipt source fragment and exposure");
    const disclosure = decoded === undefined ? undefined : sourceDisclosure(decoded);
    const time = disclosure?.source_time;
    const eof = hasTaskGroundingEof(span.content_end, {
      end_byte: span.content_end, complete: span.content_complete, retainedExtent: span.retained_extent,
      pinnedSourceRecord: row.target.root_kind === "source_record", originalBody: span.original_complete,
      disclosure
    });
    const exposure = { ...pin, start_byte: span.content_start, end_byte: span.content_end, text: row.content_preview, delivery_slot: slot,
      ...(time?.kind === "known" ? { recorded_at: time.at } : {}),
      ...(eof ? { more_after: false } : {}) };
    fragments.push(exposure);
    exposures.push(exposure);
    if (!span.content_complete || span.content_start > 0) {
      meter.charge(0, 88, "receipt unread source span");
      unreadSpans.push({ ...pin, ...slot, next_offset: !span.content_complete ? span.content_end : 0 });
    }
  }
  const directory = companionOnly ? [] : wire.member_index ?? [];
  meter.charge(0, directory.length * 64, "receipt directory entries");
  const directoryEntries = directory.map((entry): DirectoryClueEntry =>
    extractDirectoryClue(entry, wire.delivery_id, workspaceId, projectionOptions?.directoryAttributionByLabel?.[entry.label], entry.source_target));
  const withinBudgetRows = wire.results.every((r) => r.budget_state.within_budget) && (wire.results.length === 0 || totalRowTokens <= maxRowTokens);
  return {
    encoder_id: deltaAllowed && wire.index?.representation.disclosure_codec === "page_delta" ? "ordinary_page_delta_v2" : "ordinary_wire_v1",
    delivery_id: wire.delivery_id, delivered_slot_count: wire.results.length, within_budget_rows: withinBudgetRows,
    fragments, exposures, unread_spans: unreadSpans, directory_entries: directoryEntries, disclosure_invalid: disclosureInvalid,
    ...(disclosureError === undefined ? {} : { disclosure_error: disclosureError })
  };
}

export function matchesUtf8Length(text: string, expected: number, meter: SourceSemanticResourceLedger): boolean {
  // UTF-8 needs between one and three bytes per UTF-16 code unit.
  if (expected < text.length || expected > text.length * 3) return false;
  meter.charge(RecallEnvelopeFraming.workForBytes(text.length), 0, "receipt UTF-8 length");
  return Buffer.byteLength(text, "utf8") === expected;
}

export function copyVerifiedUtf8(text: string, bytes: number, meter: SourceSemanticResourceLedger): Buffer {
  meter.charge(RecallEnvelopeFraming.workForBytes(bytes), bytes, "receipt UTF-8 materialization");
  return Buffer.from(text, "utf8");
}

function verifyCompanionWireForPassage(
  passage: SoulRecallPassageResponse,
  companionWire: SoulMemorySearchResponseWire,
  workspaceId: string, meter: SourceSemanticResourceLedger,
  companionProjectionOptions: ProjectPassageRecallOptions | undefined,
  maxRowBytes: number
): Readonly<{ ok: boolean; withinBudget: boolean }> {
  meter.charge(1 + companionWire.results.length, 64, "receipt companion row decode");
  const companion = extractOrdinaryWire(companionWire, workspaceId, meter, undefined, true);
  if (companionWire.delivery_id !== passage.delivery_id || companion.disclosure_invalid ||
    companionWire.results.length !== passage.items.length) {
    return { ok: false, withinBudget: false };
  }
  const { issueFragmentSpans, resolveFragmentAttribution: _attribution, ...projectionData } = companionProjectionOptions ?? {};
  const framing = new RecallEnvelopeFraming(meter);
  const proof = matchingRecallPassageProof(passage, companionWire, companionProjectionOptions, meter);
  if (companionProjectionOptions?.enrichmentByEntryKey !== undefined) {
    const validEntryKeys = new Set((companionWire.index?.entries ?? []).map((entry) => indexEntryCacheKey(entry)));
    for (const [entryKey, enrichment] of Object.entries(companionProjectionOptions.enrichmentByEntryKey)) {
      const extras = enrichment.extra_fragments;
      if (extras === undefined || extras.length === 0) continue;
      if (!validEntryKeys.has(entryKey)) return { ok: false, withinBudget: false };
      for (const ef of extras) {
        if (ef.end_byte <= ef.start_byte || !matchesUtf8Length(ef.text, ef.end_byte - ef.start_byte, meter)) {
          return { ok: false, withinBudget: false };
        }
      }
    }
  }
  const verifyBaseRows = (base: SoulRecallPassageResponse) => ({
    ok: true,
    withinBudget: companion.within_budget_rows === true &&
      fitsPassageEnrichmentRows(base, companionWire, projectionData, maxRowBytes, meter)
  });
  if (proof !== undefined) return verifyBaseRows(proof.base ?? passage);
  return withRecallScratch(meter, () => {
    let base: SoulRecallPassageResponse;
    try {
      base = projectRecallPassageWithinAllowance(companionWire, projectionData, meter);
      const expected = issueFragmentSpans === undefined ? base
        : projectRecallPassageWithinAllowance(companionWire, companionProjectionOptions, meter, base);
      if (!sameRecallProjectionData(expected, passage, framing)) return { ok: false, withinBudget: false };
    } catch (error) {
      if (error instanceof SourceSemanticResourceExhausted) throw error;
      return { ok: false, withinBudget: false };
    }
    return verifyBaseRows(base);
  });
}

function fitsPassageEnrichmentRows(
  passage: SoulRecallPassageResponse, wire: SoulMemorySearchResponseWire, options: ProjectPassageRecallOptions,
  maxRowBytes: number, meter: SourceSemanticResourceLedger
): boolean {
  const enrichment = options.enrichmentByEntryKey;
  if (enrichment === undefined) return true;
  const entries = wire.index?.entries ?? [];
  let hasExtras = false;
  for (const [index, entry] of entries.entries()) {
    const extras = enrichment[indexEntryCacheKey(entry)]?.extra_fragments;
    if (extras === undefined || extras.length === 0) continue;
    hasExtras = true;
    const item = passage.items[index];
    if (item?.kind !== "source_passage" || extras.some((extra) => !item.fragments.some((fragment) =>
      fragment.start_byte === extra.start_byte && fragment.end_byte === extra.end_byte && fragment.text === extra.text))) return false;
  }
  if (!hasExtras) return true;
  const rowBytes = wire.results.reduce((sum, row) => sum + row.budget_state.token_estimate, 0);
  return measurePassageEnrichmentWithinAllowance(passage, wire, enrichment, meter) <= Math.max(0, maxRowBytes - rowBytes);
}

export function extractPassageWire(
  passage: SoulRecallPassageResponse,
  companionWire: SoulMemorySearchResponseWire | undefined,
  workspaceId: string, meter: SourceSemanticResourceLedger,
  companionProjectionOptions: ProjectPassageRecallOptions | undefined,
  taskObservations: readonly GroundedObservation[],
  maxRowBytes: number
): ExtractedWireDelivery {
  const compCheck = companionWire === undefined
    ? undefined
    : verifyCompanionWireForPassage(passage, companionWire, workspaceId, meter, companionProjectionOptions, maxRowBytes);
  if (compCheck !== undefined && !compCheck.ok) {
    return {
      encoder_id: "passage_v1", delivery_id: passage.delivery_id, delivered_slot_count: passage.items.length,
      within_budget_rows: false, fragments: [], exposures: [], unread_spans: [], directory_entries: [],
      disclosure_invalid: true, disclosure_error: "companion_wire_mismatch"
    };
  }
  meter.charge(0, (passage.directory?.length ?? 0) * 64, "receipt passage directory entries");
  const directoryEntries = (passage.directory ?? []).map((dir, i) =>
    extractDirectoryClue(dir, passage.delivery_id, workspaceId, dir.attribution, companionWire?.member_index?.[i]?.source_target));
  const fragments: DeliveredByteFragment[] = [];
  const exposures: SourceExposureDescriptor[] = [];
  const unreadSpans: UnreadSpanHint[] = [];
  let disclosureInvalid = false, disclosureError: string | undefined, unpinnedPublicPassage = false;
  for (let i = 0; i < passage.items.length; i += 1) {
    const item = passage.items[i]!;
    if (item.kind !== "source_passage") continue;
    meter.charge(0, 56, "receipt passage pin");
    const resolved = resolvePassageItemPin(item, passage, companionWire, workspaceId, i, taskObservations, meter);
    if ("error" in resolved) { disclosureInvalid = true; disclosureError = resolved.error; continue; }
    if (resolved.unpinned) unpinnedPublicPassage = true;
    const { pin } = resolved, cov = item.coverage;
    if (item.payload_available) {
      const terminal = {
        end_byte: cov.covered_intervals.at(-1)?.end_byte,
        complete: cov.more_after === false,
        retainedExtent: cov.retained_extent,
        pinnedSourceRecord: resolved.sourceRecord === true,
        originalBody: cov.original_fidelity === "original_body",
        disclosure: { ...passage.shared_qualifiers?.source_disclosure, ...item.source_disclosure }
      };
      for (const frag of item.fragments) {
        const expected = frag.end_byte - frag.start_byte;
        if (expected <= 0 || !matchesUtf8Length(frag.text, expected, meter)) {
          disclosureInvalid = true; disclosureError = "passage_fragment_byte_mismatch"; continue;
        }
        meter.charge(0, 152, "receipt passage fragment and exposure");
        const terminalFragment = frag === item.fragments.at(-1);
        const exposure = { ...pin, start_byte: frag.start_byte, end_byte: frag.end_byte, text: frag.text,
          ...(item.source_time?.kind === "known" ? { recorded_at: item.source_time.at } : {}),
          more_before: cov.more_before === true && frag === item.fragments[0],
          ...(terminalFragment && cov.more_after === true ? { more_after: true } : {}),
          ...(hasTaskGroundingEof(frag.end_byte, terminal) ? { more_after: false } : {}),
          ...(item.label === undefined ? {} : { delivery_slot: { delivery_id: passage.delivery_id, label: item.label } }) };
        fragments.push(exposure);
        exposures.push(exposure);
      }
    }
    const nextOffset = item.open_at ?? cov.next_offset ?? (!item.payload_available ? 0 : null);
    const hasPrev = item.continuity?.has_prev_turn === true;
    const hasNext = item.continuity?.has_next_turn === true;
    if (nextOffset !== null || hasPrev || hasNext) {
      meter.charge(0, 112, "receipt unread passage span");
      unreadSpans.push({ ...pin, next_offset: nextOffset, has_prev_turn: hasPrev, has_next_turn: hasNext,
        ...(item.label === undefined ? {} : { label: item.label }), delivery_id: passage.delivery_id,
        ...(resolved.unpinned ? { unpinned_public_slot: true } : {}) });
    }
  }
  return {
    encoder_id: "passage_v1", delivery_id: passage.delivery_id, delivered_slot_count: passage.items.length,
    within_budget_rows: compCheck?.withinBudget ?? true, fragments, exposures, unread_spans: unreadSpans,
    directory_entries: directoryEntries, disclosure_invalid: disclosureInvalid,
    ...(disclosureError === undefined ? {} : { disclosure_error: disclosureError }),
    ...(unpinnedPublicPassage ? { unpinned_public_passage: true } : {})
  };
}

function extractDirectoryClue(
  entry: Pick<RecallMemberIndexLine, "label" | "line" | "statement_ids" | "date">,
  deliveryId: string,
  workspaceId: string,
  attribution: PassageDirectoryAttribution | undefined,
  target: RecallMemberIndexLine["source_target"]
): DirectoryClueEntry {
  return {
    label: entry.label, line: entry.line, delivery_id: deliveryId, workspace_id: workspaceId,
    ...(typeof entry.date === "string" && entry.date.length > 0 ? { recorded_at: entry.date } : {}),
    ...(entry.statement_ids === undefined ? {} : { statement_ids: entry.statement_ids }),
    ...(attribution?.opening_quote === undefined ? {} : { opening_quote: attribution.opening_quote }),
    ...(target === undefined ? {} : { opening: {
      pin: { workspace_id: workspaceId, root_id: target.root_id, source_version: target.source_version, content_digest: target.content_digest },
      ...directoryOpeningWindow(attribution)
    } })
  };
}

function resolvePassageItemPin(
  item: Extract<SoulRecallPassageResponse["items"][number], { kind: "source_passage" }>,
  passage: SoulRecallPassageResponse,
  companionWire: SoulMemorySearchResponseWire | undefined,
  workspaceId: string, index: number, taskObservations: readonly GroundedObservation[], meter: SourceSemanticResourceLedger
): Readonly<{ pin: PassagePin; sourceRecord?: boolean; unpinned?: true }> | Readonly<{ error: string }> {
  const compTarget = companionWire?.results[(item.rank ?? index + 1) - 1]?.target;
  if (item.source_target !== undefined) {
    return { sourceRecord: item.source_target.root_kind === "source_record", pin: {
      workspace_id: compTarget?.kind === "source_evidence" ? compTarget.workspace_id : workspaceId,
      root_id: item.source_target.root_id, source_version: item.source_target.source_version, content_digest: item.source_target.content_digest
    } };
  }
  if (compTarget?.kind === "source_evidence") {
    return { sourceRecord: compTarget.root_kind === "source_record", pin: {
      workspace_id: compTarget.workspace_id, root_id: compTarget.root_id,
      source_version: compTarget.source_version, content_digest: compTarget.content_digest
    } };
  }
  if (companionWire !== undefined) return { error: "passage_source_pin_unbound" };
  meter.charge(taskObservations.length, 0, "receipt unpinned observation scan");
  const pins = new Map<string, PassagePin>();
  for (const obs of taskObservations) {
    const rt = obs.read_target;
    if (rt?.kind !== "pinned_source" || rt.delivery_id !== passage.delivery_id || rt.label !== item.label) continue;
    if (!readTargetMatchesObsPin(rt, obs)) return { error: "contradictory_observation_slot_pin" };
    pins.set(canonicalJson([obs.workspace_id, obs.root_id, obs.source_version, obs.content_digest]),
      { workspace_id: obs.workspace_id, root_id: obs.root_id, source_version: obs.source_version, content_digest: obs.content_digest });
  }
  if (pins.size > 1) return { error: "conflicting_public_slot_pins" };
  if (pins.size === 1) return { pin: [...pins.values()][0]!, unpinned: true };
  const textUnits = item.fragments.reduce((sum, fragment) => sum + fragment.text.length, 0);
  meter.charge(RecallEnvelopeFraming.workForBytes(textUnits * 3), textUnits * 2, "receipt unpinned passage digest");
  return {
    pin: {
      workspace_id: workspaceId, root_id: `slot:${passage.delivery_id}:${item.label ?? String(index + 1)}`,
      source_version: "v1", content_digest: fieldContractSha256(item.fragments.map((f) => f.text).join(""))
    },
    unpinned: true
  };
}
