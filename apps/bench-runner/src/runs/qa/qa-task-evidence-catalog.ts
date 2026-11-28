import { issueHostSpanCatalog } from "@do-soul/alaya-core";
import {
  SourceDisclosureSchema,
  sourceDisclosure,
  type HostSpanCatalog,
  type SourceDisclosure,
  type SourceExposureDescriptor
} from "@do-soul/alaya-protocol";
import {
  asPublicRecord,
  collectDirectoryRows,
  collectPublicRecallRows,
  extractRowFragments,
  rowHasSourceEvidencePin,
  sourceTargetOf,
  type PublicRowFragment
} from "./qa-public-recall.js";

export interface GroundingCatalogs {
  readonly catalogs: readonly HostSpanCatalog[];
  readonly bySpanId: ReadonlyMap<string, HostSpanCatalog>;
}

export interface GroundingProposal {
  readonly contract: unknown;
  readonly mentions: readonly Record<string, unknown>[];
  readonly equality_edges: readonly Record<string, unknown>[];
  readonly difference_edges: readonly Record<string, unknown>[];
}

export function extractPublicCatalogs(
  recall: unknown,
  workspaceId: string | undefined
): GroundingCatalogs {
  const catalogs: HostSpanCatalog[] = [];
  const bySpanId = new Map<string, HostSpanCatalog>();
  const rows = collectPublicRecallRows(recall);
  const topDeliveryId = asString(asPublicRecord(recall)?.delivery_id);
  let anchorDisclosure: SourceDisclosure | undefined;
  for (const [index, row] of rows.entries()) {
    const decoded = decodeRowDisclosure(row.source_disclosure, anchorDisclosure);
    if (decoded !== undefined) anchorDisclosure ??= decoded;
    for (const catalog of catalogsFromPublicRow(row, index, workspaceId, topDeliveryId, decoded)) {
      catalogs.push(catalog);
      for (const span of catalog.spans) {
        if (!bySpanId.has(span.span_id)) bySpanId.set(span.span_id, catalog);
      }
    }
  }
  return { catalogs, bySpanId };
}

export function publicDirectorySummary(recall: unknown, limit = 24): readonly string[] {
  const lines: string[] = [];
  for (const row of collectDirectoryRows(recall)) {
    if (typeof row.line !== "string" || row.line.length === 0) continue;
    const label = typeof row.label === "string" ? row.label : "";
    const recorded = typeof row.date === "string" ? row.date : "";
    lines.push(`[${label} | ${recorded}]: ${row.line}`);
    if (lines.length >= limit) break;
  }
  return lines;
}

export function issuedSpanPromptLines(catalogs: readonly HostSpanCatalog[]): readonly string[] {
  const lines: string[] = [];
  for (const [sourceIdx, catalog] of catalogs.entries()) {
    const recorded = catalog.exposure.recorded_at ?? "";
    const speaker = catalog.exposure.turn_attribution?.speaker ?? "";
    for (const span of catalog.spans) {
      if (span.kind === "clause") continue;
      lines.push(`[${span.span_id} | ${sourceIdx + 1} | ${recorded} | ${speaker}]: ${span.text}`);
      if (lines.length >= 64) return lines;
    }
  }
  return lines;
}

export function parseGroundingProposal(text: string): GroundingProposal | undefined {
  const parsed = parseJsonObject(text);
  if (parsed === undefined) return undefined;
  return {
    contract: parsed.contract,
    mentions: recordList(parsed.mentions),
    equality_edges: recordList(parsed.equality_edges),
    difference_edges: recordList(parsed.difference_edges)
  };
}

export function groundingSystemPrompt(): string {
  return [
    "Return one JSON object only.",
    "Use only the supplied question, question_date, issued spans, and directory lines.",
    "Never invent span_id values; cite exact span_id strings from spans.",
    "Schema:",
    '{"contract":{"task_kind":"open_qa"|"count"|"measure_sum"|"temporal_diff"|"state_latest"|"existence",',
    '"identity_sort":"occurrence"|"event_episode"|"entity"|"type_category"|"attribute_state",',
    '"subject_requirement":"any"|"attributed_match",',
    '"time_window":{"start_iso":string,"end_iso":string},',
    '"premise_goals":[{"goal_id":string,"focus_tokens":[string],"join_vars":[string],"output_vars":[string]}],',
    '"latest":{"entity_key":string,"attribute_key":string,"as_of_iso":string},',
    '"temporal_diff":{"start_goal_id":string,"end_goal_id":string},',
    '"bridge_hints":[string]},',
    '"mentions":[{"observation_id":string,"span_id":string,"verbatim_text":string,"binding_key":string,',
    '"entity_binding":string,"holder_binding":"self_user"|"other_person"|"assistant"|"unspecified",',
    '"polarity":"affirmed"|"negated"|"hypothetical"|"queried",',
    '"realization":"realized"|"planned_or_intended"|"habitual"|"uncertain",',
    '"time_binding":{"kind":"point"|"interval"|"unbound","start_iso":string,"end_iso":string,"time_span_id":string},',
    '"measure":{"value":number,"unit":string,"extensive":boolean},',
    '"state_update":{"entity_key":string,"attribute_key":string,"value_text":string},',
    '"bindings":{},"satisfied_goal_ids":[string],"supersedes_observation_id":string,',
    '"qualification":{"status":"confirmed"|"guarded"|"disqualified"}}],',
    '"equality_edges":[{"left_observation_id":string,"right_observation_id":string,"witness_span_id":string}],',
    '"difference_edges":[{"left_observation_id":string,"right_observation_id":string,"witness_span_id":string}]}'
  ].join("\n");
}

export function groundingUserPrompt(input: {
  readonly question: string;
  readonly questionDate?: string;
  readonly spanLines: readonly string[];
  readonly directoryLines: readonly string[];
}): string {
  const dateLine = input.questionDate === undefined || input.questionDate.length === 0
    ? ""
    : `\nquestion_date: ${input.questionDate}`;
  return `question: ${input.question}${dateLine}\nspans:\n${input.spanLines.join("\n")}\ndirectory:\n${input.directoryLines.join("\n")}`;
}

function catalogsFromPublicRow(
  row: Record<string, unknown>,
  index: number,
  workspaceId: string | undefined,
  topDeliveryId: string | undefined,
  decodedDisclosure: SourceDisclosure | undefined
): HostSpanCatalog[] {
  if (!rowHasSourceEvidencePin(row)) return [];
  const out: HostSpanCatalog[] = [];
  for (const fragment of extractRowFragments(row)) {
    const exposure = buildFragmentExposure(row, fragment, index, workspaceId, topDeliveryId, decodedDisclosure);
    if (exposure === undefined) continue;
    try {
      out.push(issueHostSpanCatalog(exposure));
    } catch {
      continue;
    }
  }
  return out;
}

function buildFragmentExposure(
  row: Record<string, unknown>,
  fragment: PublicRowFragment,
  index: number,
  workspaceId: string | undefined,
  topDeliveryId: string | undefined,
  decodedDisclosure: SourceDisclosure | undefined
): SourceExposureDescriptor | undefined {
  const target = sourceTargetOf(row);
  if (target === undefined) return undefined;
  const workspace = asString(target.workspace_id) ?? workspaceId;
  const rootId = asString(target.root_id);
  const sourceVersion = asString(target.source_version);
  const contentDigest = asString(target.content_digest);
  if (workspace === undefined || rootId === undefined || sourceVersion === undefined || contentDigest === undefined) {
    return undefined;
  }
  const recorded = publicRecordedAt(row, decodedDisclosure);
  const speaker = fragment.recordedRole ?? publicSpeaker(row);
  const moreAfter = publicMoreAfter(row, target);
  const slot = deliverySlot(row, index, topDeliveryId);
  return {
    workspace_id: workspace,
    root_id: rootId,
    source_version: sourceVersion,
    content_digest: contentDigest,
    start_byte: fragment.startByte,
    end_byte: fragment.endByte,
    text: fragment.text,
    ...(recorded === undefined ? {} : { recorded_at: recorded }),
    ...(speaker === undefined ? {} : { turn_attribution: { speaker } }),
    ...(moreAfter === undefined ? {} : { more_after: moreAfter }),
    ...(slot === undefined ? {} : { delivery_slot: slot })
  };
}

function deliverySlot(
  row: Record<string, unknown>,
  index: number,
  topDeliveryId: string | undefined
): { readonly delivery_id: string; readonly label: string } | undefined {
  const deliveryId = asString(row.delivery_id) ?? topDeliveryId;
  const label = asString(row.label) ?? `R${String(index + 1).padStart(2, "0")}`;
  return deliveryId === undefined ? undefined : { delivery_id: deliveryId, label };
}

function decodeRowDisclosure(
  rawSlot: unknown,
  anchor: SourceDisclosure | undefined
): SourceDisclosure | undefined {
  if (!Array.isArray(rawSlot)) return anchor;
  const parsed = SourceDisclosureSchema.safeParse(rawSlot);
  return parsed.success ? parsed.data : undefined;
}

function publicRecordedAt(
  row: Record<string, unknown>,
  decodedDisclosure: SourceDisclosure | undefined
): string | undefined {
  if (typeof row.recorded_at === "string" && row.recorded_at.length > 0) return row.recorded_at;
  const sourceTime = asPublicRecord(row.source_time);
  if (sourceTime?.kind === "known" && typeof sourceTime.at === "string" && sourceTime.at.length > 0) {
    return sourceTime.at;
  }
  if (decodedDisclosure !== undefined) {
    const disclosed = sourceDisclosure(decodedDisclosure).source_time;
    if (disclosed?.kind === "known" && disclosed.at.length > 0) return disclosed.at;
  }
  return undefined;
}

function publicSpeaker(row: Record<string, unknown>): string | undefined {
  if (typeof row.recorded_role === "string" && row.recorded_role.length > 0) return row.recorded_role;
  if (typeof row.speaker === "string" && row.speaker.length > 0) return row.speaker;
  return undefined;
}

function publicMoreAfter(
  row: Record<string, unknown>,
  target: Record<string, unknown>
): boolean | undefined {
  if (row.more_after === true) return true;
  const coverage = asPublicRecord(row.coverage);
  if (coverage?.more_after === true) return true;
  const span = asPublicRecord(target.span);
  return span?.content_complete === false ? true : undefined;
}

function parseJsonObject(text: string): Record<string, unknown> | undefined {
  const trimmed = text.trim();
  const direct = tryParseRecord(trimmed);
  if (direct !== undefined) return direct;
  const start = trimmed.indexOf("{");
  const end = trimmed.lastIndexOf("}");
  if (start < 0 || end <= start) return undefined;
  return tryParseRecord(trimmed.slice(start, end + 1));
}

function tryParseRecord(text: string): Record<string, unknown> | undefined {
  try {
    return asPublicRecord(JSON.parse(text));
  } catch {
    return undefined;
  }
}

function recordList(value: unknown): Record<string, unknown>[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((item) => {
    const record = asPublicRecord(item);
    return record === undefined ? [] : [record];
  });
}

function asString(value: unknown): string | undefined {
  return typeof value === "string" && value.length > 0 ? value : undefined;
}
