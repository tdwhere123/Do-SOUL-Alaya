import { types } from "node:util";
import {
  canonicalJson, renderPassageToolOutputText, SoulOpenPointerPassageResponseSchema, SoulRecallPassageResponseSchema,
  type SoulOpenPointerPassageResponse, type SoulRecallPassageResponse
} from "@do-soul/alaya-protocol";

export type PassageProjection =
  | { kind: "passage_text"; text: string; output: SoulRecallPassageResponse | SoulOpenPointerPassageResponse }
  | { kind: "invalid_passage" };

/** Read only data descriptors so a tag probe cannot execute getters or proxy traps. */
export function passageTag(envelope: unknown): boolean {
  return ownValue(ownValue(ownValue(envelope, "structuredContent"), "output"), "response_view") === "passage";
}

function ownValue(value: unknown, key: string): unknown {
  return value !== null && typeof value === "object" && !types.isProxy(value)
    ? Object.getOwnPropertyDescriptor(value, key)?.value : undefined;
}

/** The caller owns the strict JSON and envelope shape guards. */
export function validatePassageProjection(text: string, structured: unknown): PassageProjection {
  const payload = structured as Record<string, unknown>;
  if (Object.keys(payload).length !== 3 || ownValue(payload, "ok") !== true) return { kind: "invalid_passage" };
  const tool = ownValue(payload, "tool_name");
  const schema = tool === "soul.recall" ? SoulRecallPassageResponseSchema
    : tool === "soul.open_pointer" ? SoulOpenPointerPassageResponseSchema : undefined;
  const parsed = schema?.safeParse(payload.output);
  if (!parsed?.success || canonicalJson(parsed.data) !== canonicalJson(payload.output) ||
      text !== renderPassageToolOutputText(parsed.data)) return { kind: "invalid_passage" };
  return { kind: "passage_text", text, output: parsed.data };
}
