import {
  renderPassageToolOutputText, type PassageSourceItem, type SoulOpenPointerPassageResponse, type SoulRecallPassageResponse
} from "@do-soul/alaya-protocol";

export const passageClock = "2025-01-01T01:00:00.000Z";
export const passageDelivery = "delivery_test";
export const passageSourceTarget = {
  root_kind: "source_record", root_id: "source-1", source_version: "v1", content_digest: `sha256:${"a".repeat(64)}`
} as const;

export function sourcePassage(text: string, start = 0, moreAfter: boolean | "unknown" = false): PassageSourceItem {
  const end = start + Buffer.byteLength(text);
  return {
    kind: "source_passage", label: "R01", payload_available: true,
    source_time: { at: passageClock, kind: "known" },
    fragments: text === "" ? [] : [{ start_byte: start, end_byte: end, text }],
    coverage: {
      covered_intervals: text === "" ? [] : [{ start_byte: start, end_byte: end }],
      retained_extent: moreAfter === "unknown" ? "unknown" : "body",
      more_before: start > 0, more_after: moreAfter,
      next_offset: start > 0 ? 0 : moreAfter === true ? end : null,
      original_fidelity: "unknown",
      ...(text === "" ? { requested_offset: start } : {})
    }
  };
}

export function passagePage(items: SoulRecallPassageResponse["items"], extra: Partial<SoulRecallPassageResponse> = {}):
  SoulRecallPassageResponse {
  return {
    response_view: "passage", passage_version: 1, passage_kind: "page",
    total_count: items.length, delivery_id: passageDelivery, items, ...extra
  };
}

export function passageRead(item: SoulOpenPointerPassageResponse["item"],
  extra: Partial<SoulOpenPointerPassageResponse> = {}): SoulOpenPointerPassageResponse {
  return { response_view: "passage", passage_version: 1, passage_kind: "read", item,
    ...(item.kind === "source_passage" && item.label !== undefined ? { delivery_id: passageDelivery, label: item.label } : {}),
    ...extra };
}

export function passageEnvelope(output: SoulRecallPassageResponse | SoulOpenPointerPassageResponse) {
  const tool = output.passage_kind === "page" ? "soul.recall" : "soul.open_pointer";
  return {
    content: [{ type: "text" as const, text: renderPassageToolOutputText(output) }],
    structuredContent: { ok: true, tool_name: tool, output }
  };
}

export function passageEvent(output: SoulRecallPassageResponse | SoulOpenPointerPassageResponse) {
  const envelope = passageEnvelope(output);
  const address = output.passage_kind === "page" ? {} : output.delivery_id !== undefined
    ? { delivery_id: output.delivery_id, label: output.label }
    : output.item.kind === "source_passage" ? { source_target: output.item.source_target } : { object_id: output.item.object_id };
  return { kind: "mcp_call", tool: envelope.structuredContent.tool_name, arguments: { response_view: "passage", ...address },
    response_state: "received", envelope };
}
