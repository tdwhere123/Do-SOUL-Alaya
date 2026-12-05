import {
  AlayaError,
  SoulMemorySearchResponseSchema,
  SoulOpenPointerPassageResponseSchema,
  SoulOpenPointerResponseSchema,
  SoulRecallPassageResponseSchema
} from "@do-soul/alaya-protocol";

const NOT_REPLAYABLE = "NOT_REPLAYABLE";

export type PublicFrameTool = "soul.recall" | "soul.open_pointer";
export type PublicFrameView = "ordinary" | "passage";

export type FrameSpan = {
  readonly path: string;
  readonly text: string;
  readonly start_byte: number;
  readonly end_byte: number;
  readonly source_disclosure?: unknown;
  readonly source_time?: unknown;
  readonly source_target?: unknown;
  readonly delivery_id?: string;
  readonly label?: string;
  readonly shared_qualifiers?: unknown;
};

const utf8 = new TextEncoder();

function utf8Len(text: string): number {
  return utf8.encode(text).length;
}

function failFrame(message: string): never {
  throw new AlayaError(NOT_REPLAYABLE, message);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function requireRecord(value: unknown, label: string): Record<string, unknown> {
  if (!isRecord(value)) failFrame(`${label}: expected object record`);
  return value;
}

function bindMeta(base: FrameSpan, extra: {
  readonly source_disclosure?: unknown;
  readonly source_time?: unknown;
  readonly source_target?: unknown;
  readonly delivery_id?: string;
  readonly label?: string;
  readonly shared_qualifiers?: unknown;
}): FrameSpan {
  return {
    ...base,
    ...(extra.source_disclosure !== undefined ? { source_disclosure: extra.source_disclosure } : {}),
    ...(extra.source_time !== undefined ? { source_time: extra.source_time } : {}),
    ...(extra.source_target !== undefined ? { source_target: extra.source_target } : {}),
    ...(extra.delivery_id !== undefined ? { delivery_id: extra.delivery_id } : {}),
    ...(extra.label !== undefined ? { label: extra.label } : {}),
    ...(extra.shared_qualifiers !== undefined ? { shared_qualifiers: extra.shared_qualifiers } : {})
  };
}

function textSpan(path: string, text: string, start = 0, end = utf8Len(text)): FrameSpan {
  return { path, text, start_byte: start, end_byte: end };
}

function parseOrThrow<T>(
  schema: { safeParse: (value: unknown) => { success: true; data: T } | { success: false; error: { issues: readonly { message: string }[] } } },
  body: unknown,
  label: string
): T {
  const parsed = schema.safeParse(body);
  if (!parsed.success) {
    failFrame(`${label}: ${parsed.error.issues[0]?.message ?? "invalid public MCP frame"}`);
  }
  return parsed.data;
}

function extractRecallOrdinary(body: unknown): FrameSpan[] {
  const page = parseOrThrow(SoulMemorySearchResponseSchema, body, "soul.recall/ordinary");
  const spans: FrameSpan[] = [];
  page.results.forEach((row, index) => {
    const preview = "content_preview" in row ? row.content_preview : undefined;
    if (typeof preview !== "string" || preview.length === 0) return;
    spans.push(bindMeta(textSpan(`results[${index}].content_preview`, preview), {
      source_disclosure: "source_disclosure" in row ? row.source_disclosure : undefined,
      source_time: "source_time" in row ? row.source_time : undefined,
      source_target: "target" in row ? row.target : undefined
    }));
  });
  return spans;
}

function spanOffsets(span: unknown, text: string): { start: number; end: number } {
  if (span !== null && typeof span === "object" && "content_start" in span && "content_end" in span) {
    const start = (span as { content_start: unknown }).content_start;
    const end = (span as { content_end: unknown }).content_end;
    if (typeof start === "number" && typeof end === "number") return { start, end };
  }
  return { start: 0, end: utf8Len(text) };
}

function pushGovernedText(
  spans: FrameSpan[],
  item: Record<string, unknown>,
  pathPrefix: string,
  extra: Parameters<typeof bindMeta>[1]
): void {
  for (const field of ["text", "gist", "excerpt"] as const) {
    const value = item[field];
    if (typeof value === "string" && value.length > 0) {
      spans.push(bindMeta(textSpan(`${pathPrefix}.${field}`, value), extra));
    }
  }
}

function extractRecallPassage(body: unknown): FrameSpan[] {
  const page = parseOrThrow(SoulRecallPassageResponseSchema, body, "soul.recall/passage");
  const spans: FrameSpan[] = [];
  const shared = page.shared_qualifiers;
  page.items.forEach((item, index) => {
    if (item.kind === "source_passage") {
      item.fragments.forEach((fragment, fragIndex) => {
        spans.push(bindMeta(
          textSpan(`items[${index}].fragments[${fragIndex}].text`, fragment.text, fragment.start_byte, fragment.end_byte),
          {
            source_disclosure: item.source_disclosure ?? shared?.source_disclosure,
            source_time: item.source_time,
            source_target: item.source_target,
            delivery_id: page.delivery_id,
            label: item.label,
            ...(shared !== undefined ? { shared_qualifiers: shared } : {})
          }
        ));
      });
      return;
    }
    pushGovernedText(spans, requireRecord(item, "soul.recall/passage governed item"), `items[${index}]`, {
      delivery_id: page.delivery_id,
      source_target: item.object_id,
      ...(shared !== undefined ? { shared_qualifiers: shared } : {})
    });
  });
  (page.directory ?? []).forEach((entry, index) => {
    spans.push(bindMeta(textSpan(`directory[${index}].line`, entry.line), {
      source_time: entry.date,
      delivery_id: page.delivery_id,
      label: entry.label,
      ...(shared !== undefined ? { shared_qualifiers: shared } : {})
    }));
    const quote = entry.attribution?.opening_quote;
    if (typeof quote === "string" && quote.length > 0) {
      spans.push(bindMeta(textSpan(`directory[${index}].attribution.opening_quote`, quote), {
        delivery_id: page.delivery_id,
        label: entry.label,
        ...(shared !== undefined ? { shared_qualifiers: shared } : {})
      }));
    }
  });
  return spans;
}

function extractOpenOrdinary(body: unknown): FrameSpan[] {
  const page = parseOrThrow(SoulOpenPointerResponseSchema, body, "soul.open_pointer/ordinary");
  const spans: FrameSpan[] = [];
  const record = requireRecord(page.content, "soul.open_pointer/ordinary content");
  const sourceTarget = page.target ?? record.source_target ?? record.target ?? page.object_id;
  for (const field of ["content", "excerpt", "gist"] as const) {
    const value = record[field];
    if (typeof value !== "string" || value.length === 0) continue;
    const offset = spanOffsets(record.span, value);
    spans.push(bindMeta(textSpan(`content.${field}`, value, offset.start, offset.end), {
      source_disclosure: record.source_disclosure ?? record.text_disclosures,
      source_time: record.source_time,
      source_target: sourceTarget
    }));
  }
  (page.adjacent_context ?? []).forEach((row, index) => {
    if (typeof row.content !== "string" || row.content.length === 0) return;
    const offset = spanOffsets(row.span, row.content);
    spans.push(bindMeta(
      textSpan(`adjacent_context[${index}].content`, row.content, offset.start, offset.end),
      { source_target: row.target, source_time: row.source_time, source_disclosure: row.source_disclosure }
    ));
  });
  return spans;
}

function extractOpenPassage(body: unknown): FrameSpan[] {
  const page = parseOrThrow(SoulOpenPointerPassageResponseSchema, body, "soul.open_pointer/passage");
  const spans: FrameSpan[] = [];
  const pushItem = (
    item: {
      kind: string;
      fragments?: readonly { start_byte: number; end_byte: number; text: string }[];
      source_target?: unknown;
      source_time?: unknown;
      source_disclosure?: unknown;
      label?: string;
      object_id?: string;
      text?: string | null;
      gist?: string | null;
      excerpt?: string | null;
    },
    pathPrefix: string,
    ids: { delivery_id?: string; label?: string }
  ): void => {
    const deliveryId = ids.delivery_id ?? page.delivery_id;
    const label = item.label ?? ids.label ?? page.label;
    if (item.kind === "source_passage" && item.fragments !== undefined) {
      item.fragments.forEach((fragment, fragIndex) => {
        spans.push(bindMeta(
          textSpan(`${pathPrefix}.fragments[${fragIndex}].text`, fragment.text, fragment.start_byte, fragment.end_byte),
          {
            source_disclosure: item.source_disclosure,
            source_time: item.source_time,
            source_target: item.source_target,
            delivery_id: deliveryId,
            label
          }
        ));
      });
      return;
    }
    pushGovernedText(spans, requireRecord(item, "soul.open_pointer/passage item"), pathPrefix, {
      delivery_id: deliveryId,
      label,
      source_target: item.object_id ?? item.source_target
    });
  };
  pushItem(page.item, "item", { delivery_id: page.delivery_id, label: page.label });
  (page.adjacent ?? []).forEach((row, index) => pushItem(row.passage, `adjacent[${index}].passage`, {
    delivery_id: row.delivery_id ?? page.delivery_id,
    label: row.passage.label ?? row.label
  }));
  return spans;
}

export function extractPublicFrameSpans(input: {
  readonly tool: PublicFrameTool;
  readonly response_view: PublicFrameView;
  readonly body: unknown;
}): readonly FrameSpan[] {
  if (input.tool === "soul.recall" && input.response_view === "ordinary") return extractRecallOrdinary(input.body);
  if (input.tool === "soul.recall" && input.response_view === "passage") return extractRecallPassage(input.body);
  if (input.tool === "soul.open_pointer" && input.response_view === "ordinary") return extractOpenOrdinary(input.body);
  return extractOpenPassage(input.body);
}
