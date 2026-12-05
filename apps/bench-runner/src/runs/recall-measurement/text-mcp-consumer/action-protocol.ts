import {
  ContinuationSchema, SoulMemorySearchRequestSchema, SoulOpenPointerRequestSchema
} from "@do-soul/alaya-protocol";
import { callableToolParameters, resolveTextMcpRecallDispatch } from "./caller-capability-profile.js";
import {
  isAllowedTextMcpReadTool, type TextMcpAllowedReadTool, type TextMcpCallerCapabilityProfile, type TextMcpDecodedAction
} from "./contract.js";

export const STRICT_ACTION_PROTOCOL = [
  "Return a JSON object with all five fields: action, tool, recall_arguments, open_pointer_arguments, answer_text.",
  'For a read use action: "read", name the tool, populate only its argument object, and set the other arguments and answer_text to null.',
  'For an answer use action: "answer", put the answer in answer_text, and set tool and both argument objects to null.',
  "Use null for each unused optional argument. To resume a recall page, pass the JSON-encoded continuation object as a string."
].join("\n");

type JsonSchema = Readonly<{
  type?: string;
  enum?: readonly unknown[];
  nullable?: boolean;
  properties?: Readonly<Record<string, JsonSchema>>;
  required?: readonly string[];
  additionalProperties?: unknown;
  items?: JsonSchema;
  anyOf?: readonly JsonSchema[];
}>;

function closedObject(properties: Record<string, JsonSchema>): JsonSchema {
  return { type: "object", properties, required: Object.keys(properties), additionalProperties: false };
}

function nullable(schema: JsonSchema): JsonSchema {
  const options = schema.anyOf ?? [schema];
  return options.some(option => option.type === "null") ? schema : { anyOf: [...options, { type: "null" }] };
}

// Keep the provider subset structural. The MCP schemas still own domain validation.
function closeSchema(schema: JsonSchema): JsonSchema {
  let closed: JsonSchema;
  if (schema.type === "object" && schema.properties !== undefined) {
    closed = closedObject(Object.fromEntries(Object.entries(schema.properties).map(([key, child]) => {
      const field = closeSchema(child);
      return [key, schema.required?.includes(key) ? field : nullable(field)];
    })));
  } else if (schema.anyOf !== undefined) {
    const alternatives = schema.anyOf.map(closeSchema);
    closed = alternatives.every(item => item.type === "string" && item.enum === undefined)
      ? { type: "string" } : { anyOf: alternatives };
  } else if (schema.items !== undefined) {
    closed = { type: "array", items: closeSchema(schema.items) };
  } else {
    closed = { type: schema.type!, ...(schema.enum === undefined ? {} : { enum: schema.enum }) };
  }
  return schema.nullable === true ? nullable(closed) : closed;
}

export function strictActionSchema(profile?: TextMcpCallerCapabilityProfile): JsonSchema {
  const recall = callableToolParameters("soul.recall", profile) as JsonSchema;
  // The public cursor and task_evidence bag contain open/polymorphic fields; keep strict_json_schema closed.
  const { task_evidence: _taskEvidence, ...strictRecallProperties } = recall.properties ?? {};
  const recallArguments = closeSchema({ ...recall, properties: { ...strictRecallProperties, continuation: { type: "string" } } });
  const openArguments = closeSchema(callableToolParameters("soul.open_pointer") as JsonSchema);
  return closedObject({
    action: { type: "string", enum: ["read", "answer"] },
    tool: nullable({ type: "string", enum: ["soul.recall", "soul.open_pointer"] }),
    recall_arguments: nullable(recallArguments),
    open_pointer_arguments: nullable(openArguments),
    answer_text: nullable({ type: "string" })
  });
}

const INVALID = Symbol("invalid strict action field");

function normalize(schema: JsonSchema, value: unknown): unknown {
  if (schema.anyOf !== undefined) {
    for (const alternative of schema.anyOf) {
      const result = normalize(alternative, value);
      if (result !== INVALID) return result;
    }
    return INVALID;
  }
  if (schema.type === "object" && schema.properties !== undefined) {
    if (!isRecord(value) || Object.keys(value).length !== schema.required?.length) return INVALID;
    const result: [string, unknown][] = [];
    for (const [key, field] of Object.entries(schema.properties)) {
      if (!Object.hasOwn(value, key)) return INVALID;
      const normalized = normalize(field, value[key]);
      if (normalized === INVALID) return INVALID;
      if (normalized !== null) result.push([key, normalized]);
    }
    return Object.fromEntries(result);
  }
  if (schema.type === "array" && schema.items !== undefined) {
    if (!Array.isArray(value)) return INVALID;
    const items = value.map(item => normalize(schema.items!, item));
    return items.includes(INVALID) ? INVALID : items;
  }
  if (schema.enum !== undefined && !schema.enum.includes(value)) return INVALID;
  if (schema.type === "null") return value === null ? null : INVALID;
  if (schema.type === "integer") return Number.isSafeInteger(value) ? value : INVALID;
  return typeof value === schema.type ? value : INVALID;
}

export function decodeStrictTextMcpAction(text: string, profile?: TextMcpCallerCapabilityProfile): TextMcpDecodedAction {
  const action = parseJsonRecord(text);
  const schema = strictActionSchema(profile);
  const keys = schema.required!;
  if (action === undefined || Object.keys(action).length !== keys.length || keys.some(key => !Object.hasOwn(action, key))) {
    return invalid("invalid_strict_action");
  }
  const { tool, recall_arguments: recallArgs, open_pointer_arguments: openArgs } = action;
  if (action.action === "read" && typeof tool === "string") {
    const usingRecall = isRecord(recallArgs) && openArgs === null;
    const usingOpen = isRecord(openArgs) && recallArgs === null;
    if (action.answer_text !== null || (!usingRecall && !usingOpen) ||
        (tool === "soul.recall" && !usingRecall) || (tool === "soul.open_pointer" && !usingOpen)) {
      return invalid("contradictory_strict_action");
    }
    if (!isAllowedTextMcpReadTool(tool)) return refusedTool(tool);
    if (tool === "soul.recall" && isRecord(recallArgs)) {
      const policy = resolveTextMcpRecallDispatch({ profile, tool, rawArguments: recallArgs, defaults: undefined });
      if (policy.kind === "refuse") return { ...policy, kind: "host_policy_refusal" };
    }
  }
  const normalized = normalize(schema, action);
  if (!isRecord(normalized)) return invalid("invalid_strict_action");
  if (action.action === "answer" && tool === null && recallArgs === null && openArgs === null &&
      typeof action.answer_text === "string") return { kind: "answer", text: action.answer_text };
  if (action.action !== "read" || typeof tool !== "string" || !isAllowedTextMcpReadTool(tool) ||
      action.answer_text !== null) return invalid("contradictory_strict_action");
  const args = tool === "soul.recall" && openArgs === null ? normalized.recall_arguments
    : tool === "soul.open_pointer" && recallArgs === null ? normalized.open_pointer_arguments : undefined;
  return isRecord(args) ? strictRead(tool, args) : invalid("contradictory_strict_action");
}

function strictRead(tool: TextMcpAllowedReadTool, args: Record<string, unknown>): TextMcpDecodedAction {
  if (tool === "soul.recall" && typeof args.continuation === "string") {
    const continuation = ContinuationSchema.safeParse(parseJsonRecord(args.continuation));
    if (!continuation.success) return invalid("invalid_continuation");
    args.continuation = continuation.data;
  }
  const schema = tool === "soul.recall" ? SoulMemorySearchRequestSchema : SoulOpenPointerRequestSchema;
  return schema.safeParse(args).success ? { kind: "read", tool, arguments: args } : invalid("invalid_tool_arguments");
}

export function refusedTool(tool: string): Extract<TextMcpDecodedAction, { kind: "host_policy_refusal" }> {
  return { kind: "host_policy_refusal", tool, reason: "tool not on the diagnostic read allowlist" };
}

export function parseJsonRecord(text: string): Record<string, unknown> | undefined {
  try {
    const value: unknown = JSON.parse(text);
    return isRecord(value) ? value : undefined;
  } catch { return undefined; }
}

function invalid(reason: string): Extract<TextMcpDecodedAction, { kind: "invalid_action" }> {
  return { kind: "invalid_action", reason };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}
