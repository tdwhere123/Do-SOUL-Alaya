import {
  canonicalJson,
  decodePageSourceDisclosure,
  indexEntryCacheKey,
  projectPassageRecallResponse,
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
import { fieldContractSha256 } from "../../shared/field-hash.js";
import { readTargetMatchesObsPin } from "./physical-interval-coverage.js";
import type { DirectoryClueEntry, UnreadSpanHint } from "./task-gap-operator.js";
import { directoryOpeningOffset } from "./task-gap-routing.js";

export type DeliveredByteFragment = Readonly<{
  workspace_id: string;
  root_id: string;
  source_version: string;
  content_digest: string;
  start_byte: number;
  end_byte: number;
  bytes: Buffer;
}>;

export type ExtractedWireDelivery = Readonly<{
  encoder_id: TaskDeliveryReceipt["encoder_id"];
  delivery_id: string;
  delivered_slot_count: number;
  within_budget_rows: boolean;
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
  wire: SoulMemorySearchResponseWire, workspaceId: string,
  projectionOptions?: ProjectPassageRecallOptions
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
    if (row.source_disclosure !== undefined) {
      if (!deltaAllowed && !Array.isArray(row.source_disclosure)) {
        disclosureInvalid = true;
        disclosureError = "page_delta_without_codec";
        continue;
      }
      try {
        const decoded = decodePageSourceDisclosure(row.source_disclosure, anchor);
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
    const label = `R${String(i + 1).padStart(2, "0")}`;
    const span = row.target.span;
    const { workspace_id, root_id, source_version, content_digest } = row.target;
    const pin = { workspace_id, root_id, source_version, content_digest };
    const slot = { label, delivery_id: wire.delivery_id };
    if (row.payload_available !== true || span === undefined) {
      unreadSpans.push({ ...pin, ...slot, next_offset: 0 });
      continue;
    }
    if (span.content_end === span.content_start) {
      if (!span.content_complete || span.content_start > 0) unreadSpans.push({ ...pin, ...slot, next_offset: 0 });
      continue;
    }
    const bytes = Buffer.from(row.content_preview, "utf8");
    if (bytes.length !== span.content_end - span.content_start) {
      disclosureInvalid = true; disclosureError = "span_byte_length_mismatch";
      continue;
    }
    fragments.push({ ...pin, start_byte: span.content_start, end_byte: span.content_end, bytes });
    exposures.push({ ...pin, start_byte: span.content_start, end_byte: span.content_end, text: row.content_preview, delivery_slot: slot });
    if (!span.content_complete || span.content_start > 0) {
      unreadSpans.push({ ...pin, ...slot, next_offset: !span.content_complete ? span.content_end : 0 });
    }
  }
  const directoryEntries = (wire.member_index ?? []).map((entry): DirectoryClueEntry =>
    extractDirectoryClue(entry, wire.delivery_id, workspaceId, projectionOptions?.directoryAttributionByLabel?.[entry.label], entry.source_target));
  const withinBudgetRows = wire.results.every((r) => r.budget_state.within_budget) && (wire.results.length === 0 || totalRowTokens <= maxRowTokens);
  return {
    encoder_id: deltaAllowed && wire.index?.representation.disclosure_codec === "page_delta" ? "ordinary_page_delta_v2" : "ordinary_wire_v1",
    delivery_id: wire.delivery_id, delivered_slot_count: wire.results.length, within_budget_rows: withinBudgetRows,
    fragments, exposures, unread_spans: unreadSpans, directory_entries: directoryEntries, disclosure_invalid: disclosureInvalid,
    ...(disclosureError === undefined ? {} : { disclosure_error: disclosureError })
  };
}

function verifyCompanionWireForPassage(
  passage: SoulRecallPassageResponse,
  companionWire: SoulMemorySearchResponseWire,
  workspaceId: string,
  companionProjectionOptions?: ProjectPassageRecallOptions
): Readonly<{ ok: boolean; withinBudget: boolean; companion: ExtractedWireDelivery }> {
  const companion = extractOrdinaryWire(companionWire, workspaceId);
  if (companionWire.delivery_id !== passage.delivery_id || companion.disclosure_invalid ||
    companionWire.results.length !== passage.items.length) {
    return { ok: false, withinBudget: false, companion };
  }
  if (companionProjectionOptions?.enrichmentByEntryKey !== undefined) {
    const validEntryKeys = new Set((companionWire.index?.entries ?? []).map((entry) => indexEntryCacheKey(entry)));
    for (const [entryKey, enrichment] of Object.entries(companionProjectionOptions.enrichmentByEntryKey)) {
      const extras = enrichment.extra_fragments;
      if (extras === undefined || extras.length === 0) continue;
      if (!validEntryKeys.has(entryKey)) return { ok: false, withinBudget: false, companion };
      for (const ef of extras) {
        if (ef.end_byte <= ef.start_byte || Buffer.byteLength(ef.text, "utf8") !== ef.end_byte - ef.start_byte) {
          return { ok: false, withinBudget: false, companion };
        }
      }
    }
  }
  try {
    const expectedPassage = projectPassageRecallResponse(companionWire, companionProjectionOptions);
    if (canonicalJson(expectedPassage) !== canonicalJson(passage)) {
      return { ok: false, withinBudget: false, companion };
    }
  } catch {
    return { ok: false, withinBudget: false, companion };
  }
  return { ok: true, withinBudget: companion.within_budget_rows, companion };
}

export function extractPassageWire(
  passage: SoulRecallPassageResponse,
  companionWire: SoulMemorySearchResponseWire | undefined,
  workspaceId: string,
  companionProjectionOptions: ProjectPassageRecallOptions | undefined,
  taskObservations: readonly GroundedObservation[]
): ExtractedWireDelivery {
  const compCheck = companionWire === undefined
    ? undefined
    : verifyCompanionWireForPassage(passage, companionWire, workspaceId, companionProjectionOptions);
  if (compCheck !== undefined && !compCheck.ok) {
    return {
      encoder_id: "passage_v1", delivery_id: passage.delivery_id, delivered_slot_count: passage.items.length,
      within_budget_rows: false, fragments: [], exposures: [], unread_spans: [], directory_entries: [],
      disclosure_invalid: true, disclosure_error: "companion_wire_mismatch"
    };
  }
  const directoryEntries = (passage.directory ?? []).map((dir, i) =>
    extractDirectoryClue(dir, passage.delivery_id, workspaceId, dir.attribution, companionWire?.member_index?.[i]?.source_target));
  const fragments: DeliveredByteFragment[] = [];
  const exposures: SourceExposureDescriptor[] = [];
  const unreadSpans: UnreadSpanHint[] = [];
  let disclosureInvalid = false, disclosureError: string | undefined, unpinnedPublicPassage = false;
  for (let i = 0; i < passage.items.length; i += 1) {
    const item = passage.items[i]!;
    if (item.kind !== "source_passage") continue;
    const resolved = resolvePassageItemPin(item, passage, companionWire, workspaceId, i, taskObservations);
    if ("error" in resolved) { disclosureInvalid = true; disclosureError = resolved.error; continue; }
    if (resolved.unpinned) unpinnedPublicPassage = true;
    const { pin } = resolved, cov = item.coverage;
    if (item.payload_available) {
      for (const frag of item.fragments) {
        const bytes = Buffer.from(frag.text, "utf8");
        if (frag.end_byte <= frag.start_byte || bytes.length !== frag.end_byte - frag.start_byte) {
          disclosureInvalid = true; disclosureError = "passage_fragment_byte_mismatch"; continue;
        }
        fragments.push({ ...pin, start_byte: frag.start_byte, end_byte: frag.end_byte, bytes });
        exposures.push({ ...pin, start_byte: frag.start_byte, end_byte: frag.end_byte, text: frag.text,
          more_before: cov.more_before === true && frag === item.fragments[0], more_after: cov.more_after === true && frag === item.fragments.at(-1),
          ...(item.label === undefined ? {} : { delivery_slot: { delivery_id: passage.delivery_id, label: item.label } }) });
      }
    }
    const nextOffset = item.open_at ?? cov.next_offset ?? (!item.payload_available ? 0 : null);
    const hasPrev = item.continuity?.has_prev_turn === true;
    const hasNext = item.continuity?.has_next_turn === true;
    if (nextOffset !== null || hasPrev || hasNext) {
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
  entry: Pick<RecallMemberIndexLine, "label" | "line" | "statement_ids">,
  deliveryId: string,
  workspaceId: string,
  attribution: PassageDirectoryAttribution | undefined,
  target: RecallMemberIndexLine["source_target"]
): DirectoryClueEntry {
  const startByte = directoryOpeningOffset(attribution);
  return {
    label: entry.label, line: entry.line, delivery_id: deliveryId, workspace_id: workspaceId,
    ...(entry.statement_ids === undefined ? {} : { statement_ids: entry.statement_ids }),
    ...(attribution?.opening_quote === undefined ? {} : { opening_quote: attribution.opening_quote }),
    ...(target === undefined ? {} : { opening: {
      pin: { workspace_id: workspaceId, root_id: target.root_id, source_version: target.source_version, content_digest: target.content_digest },
      start_byte: startByte,
      ...(attribution?.status === "quoted" && attribution.start_byte !== undefined && attribution.end_byte !== undefined
        ? { end_byte: attribution.end_byte } : {})
    } })
  };
}

function resolvePassageItemPin(
  item: Extract<SoulRecallPassageResponse["items"][number], { kind: "source_passage" }>,
  passage: SoulRecallPassageResponse,
  companionWire: SoulMemorySearchResponseWire | undefined,
  workspaceId: string, index: number, taskObservations: readonly GroundedObservation[]
): Readonly<{ pin: PassagePin; unpinned?: true }> | Readonly<{ error: string }> {
  const compTarget = companionWire?.results[(item.rank ?? index + 1) - 1]?.target;
  if (item.source_target !== undefined) {
    return { pin: {
      workspace_id: compTarget?.kind === "source_evidence" ? compTarget.workspace_id : workspaceId,
      root_id: item.source_target.root_id, source_version: item.source_target.source_version, content_digest: item.source_target.content_digest
    } };
  }
  if (compTarget?.kind === "source_evidence") {
    return { pin: { workspace_id: compTarget.workspace_id, root_id: compTarget.root_id, source_version: compTarget.source_version, content_digest: compTarget.content_digest } };
  }
  if (companionWire !== undefined) return { error: "passage_source_pin_unbound" };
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
  return {
    pin: {
      workspace_id: workspaceId, root_id: `slot:${passage.delivery_id}:${item.label ?? String(index + 1)}`,
      source_version: "v1", content_digest: fieldContractSha256(item.fragments.map((f) => f.text).join(""))
    },
    unpinned: true
  };
}
