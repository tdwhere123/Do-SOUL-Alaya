import { types } from "node:util";
import {
  canonicalJson, renderPassageToolOutputText, SoulOpenPointerPassageResponseSchema, SoulOpenPointerRequestSchema,
  SoulRecallPassageResponseSchema,
  type SoulOpenPointerPassageResponse, type SoulRecallPassageResponse
} from "@do-soul/alaya-protocol";
import { parseJsonRecord } from "./action-protocol.js";

export type PassageProjection =
  | { kind: "passage_text"; text: string; output: SoulRecallPassageResponse | SoulOpenPointerPassageResponse }
  | { kind: "invalid_passage" };

/** Read only data descriptors so a tag probe cannot execute getters or proxy traps. */
export function passageTag(envelope: unknown): boolean {
  const structured = ownValue(envelope, "structuredContent");
  if (ownValue(ownValue(structured, "output"), "response_view") === "passage") return true;
  const content = ownValue(envelope, "content");
  if (types.isProxy(content) || !Array.isArray(content)) return false;
  for (const key of Object.getOwnPropertyNames(content)) {
    if (key === "length") continue;
    const block = ownValue(content, key);
    const text = ownValue(block, "text");
    if (ownValue(block, "type") === "text" && typeof text === "string" &&
        ownValue(ownValue(parseJsonRecord(text), "output"), "response_view") === "passage") {
      return true;
    }
  }
  return false;
}

function ownValue(value: unknown, key: string): unknown {
  return value !== null && typeof value === "object" && !types.isProxy(value)
    ? Object.getOwnPropertyDescriptor(value, key)?.value : undefined;
}

export function passageReadMatchesRequest(output: SoulOpenPointerPassageResponse, args: Record<string, unknown>): boolean {
  const request = SoulOpenPointerRequestSchema.safeParse(args);
  if (!request.success) return false;
  const { delivery_id, label, object_id, source_target: target } = request.data;
  if (delivery_id !== undefined) return output.delivery_id === delivery_id && output.label === label;
  if (output.delivery_id !== undefined || output.label !== undefined) return false;
  const { item } = output;
  if (object_id !== undefined) return item.kind !== "source_passage" && item.object_id === object_id;
  if (item.kind !== "source_passage" || item.source_target === undefined || target === undefined) return false;
  // Source targets on this surface omit workspace, which the daemon binds from its call context.
  const returned = item.source_target;
  return target.root_kind === returned.root_kind && target.root_id === returned.root_id &&
    target.source_version === returned.source_version && target.content_digest === returned.content_digest &&
    (target.evidence_object_id ?? null) === (returned.evidence_object_id ?? null);
}

/** The caller owns the strict JSON and envelope shape guards. */
export function validatePassageProjection(
  text: string,
  structured: unknown,
  options?: Readonly<{ readonly passageFormat?: "compact_v2" | "compact_v1" | "legacy_v1" }>
): PassageProjection {
  const payload = structured as Record<string, unknown>;
  if (Object.keys(payload).length !== 3 || ownValue(payload, "ok") !== true) return { kind: "invalid_passage" };
  const tool = ownValue(payload, "tool_name");
  const schema = tool === "soul.recall" ? SoulRecallPassageResponseSchema
    : tool === "soul.open_pointer" ? SoulOpenPointerPassageResponseSchema : undefined;
  const parsed = schema?.safeParse(payload.output);
  if (!parsed?.success || canonicalJson(parsed.data) !== canonicalJson(payload.output) ||
      text !== renderPassageToolOutputText(parsed.data, options?.passageFormat === undefined ? undefined : { format: options.passageFormat })) {
    return { kind: "invalid_passage" };
  }
  return { kind: "passage_text", text, output: parsed.data };
}
