import { AlayaError, canonicalJson } from "@do-soul/alaya-protocol";
import { buildProviderChatRequestBody } from "@do-soul/alaya-engine-gateway";
import {
  TEXT_MCP_ACTION_PROTOCOL, TEXT_MCP_ALLOWED_READ_TOOLS, TEXT_MCP_ANSWER_DISCIPLINE,
  TEXT_MCP_CALLABLE_READ_ONLY_ACTION_PROTOCOL, TEXT_MCP_CALLABLE_READ_ONLY_ANSWER_DISCIPLINE,
  TEXT_MCP_CALLABLE_READ_ONLY_RESTRICTION, TEXT_MCP_CONSUMER_CATALOG_SCOPED_RESTRICTION,
  TEXT_MCP_CONSUMER_DIAGNOSTIC_RESTRICTION, TEXT_MCP_PLAIN_QUERY_CALLABLE_READ_ONLY_RESTRICTION,
  TEXT_MCP_PLAIN_QUERY_RESTRICTION, TEXT_MCP_SCRIPTED_MODEL, isAllowedTextMcpReadTool,
  type TextMcpCallerCapabilityProfile, type TextMcpDecodedAction,
  type TextMcpEncodedRequest, type TextMcpLiveSurface, type TextMcpToolCatalogView, type TextMcpActionProtocol
} from "./contract.js";
import { projectLiveSurfaceForCaller, type TextMcpPromptOptions } from "./caller-capability-profile.js";
import { projectModelFacingToolResult } from "./single-copy-projection.js";
import { decodeStrictTextMcpAction, refusedTool, STRICT_ACTION_PROTOCOL, strictActionSchema } from "./action-protocol.js";

/** Named schema for the provider-bound sender. Not the scripted jsonObject fixture. */
export const TEXT_MCP_ACTION_SCHEMA_NAME = "text_mcp_action" as const;
/** Standard JSON Schema union. Outer additionalProperties must not wrap oneOf or every action is forbidden. */
export const TEXT_MCP_ACTION_RESPONSE_JSON_SCHEMA = Object.freeze({
  oneOf: Object.freeze([
    Object.freeze({
      type: "object",
      additionalProperties: false,
      required: Object.freeze(["action", "tool", "arguments"]),
      properties: Object.freeze({
        action: Object.freeze({ const: "read" }),
        tool: Object.freeze({ enum: Object.freeze([...TEXT_MCP_ALLOWED_READ_TOOLS]) }),
        arguments: Object.freeze({ type: "object" })
      })
    }),
    Object.freeze({
      type: "object",
      additionalProperties: false,
      required: Object.freeze(["action", "text"]),
      properties: Object.freeze({
        action: Object.freeze({ const: "answer" }),
        text: Object.freeze({ type: "string" })
      })
    })
  ])
});

export function encodeTextMcpRequest(input: Readonly<{
  surface: TextMcpLiveSurface;
  query: string;
  events: readonly Record<string, unknown>[];
  remaining_tool_calls?: number;
} & TextMcpPromptOptions>): TextMcpEncodedRequest {
  const isCallableReadOnly = input.tool_catalog_view === "callable_read_only";
  const native = input.action_protocol === "native_tools";
  const passage = (isCallableReadOnly || native) && input.recall_dispatch_defaults?.response_view === "passage";
  const strict = input.action_protocol === "strict_json_schema";
  const surface = projectLiveSurfaceForCaller(
    input.surface,
    input.caller_capability_profile,
    native ? "callable_read_only" : input.tool_catalog_view,
    passage
  );
  const discipline = answerDiscipline(isCallableReadOnly || native, passage);
  const systemPrompt = [
    formatLiveInstructions(surface),
    "LIVE_MCP_SERVER:",
    canonicalJson({ version: surface.version, capabilities: surface.capabilities }),
    ...(native ? [] : ["LIVE_TOOLS:", canonicalJson(promptCatalog(surface.tools, isCallableReadOnly && !passage && !strict))]),
    "DIAGNOSTIC_RESTRICTION:",
    native ? "Use the provided read-only functions to recall evidence and open its pointers."
      : selectDiagnosticRestriction(input, surface),
    "ANSWER_DISCIPLINE:",
    native ? discipline.replaceAll("soul.recall", "soul_recall").replaceAll("soul.open_pointer", "soul_open_pointer") : discipline,
    ...(native ? [] : ["TEXT_ACTION_PROTOCOL:", strict ? STRICT_ACTION_PROTOCOL
      : isCallableReadOnly ? TEXT_MCP_CALLABLE_READ_ONLY_ACTION_PROTOCOL : TEXT_MCP_ACTION_PROTOCOL])
  ].join("\n");
  const dated = input.question_date === undefined ? [] : [`Current date: ${input.question_date}`];
  const toolBudget = input.remaining_tool_calls === 0
    ? [budgetInstruction(native, strict)]
    : [];
  return {
    systemPrompt,
    userPrompt: [...dated, "CALLER_QUERY:", input.query, ...toolBudget, "EVENTS:",
      formatEvents(native ? input.events.filter(event => event.kind === "host_setup") : input.events)].join("\n")
  };
}

function answerDiscipline(callable: boolean, passage: boolean): string {
  if (!callable) return TEXT_MCP_ANSWER_DISCIPLINE;
  if (!passage) return TEXT_MCP_CALLABLE_READ_ONLY_ANSWER_DISCIPLINE;
  return [
    "Answer strictly from recalled sources. Before answering, verify exact speaker/subject ownership inside each passage (never swap speakers or attribute one person's pet, trait, plan, or abstained fact to another; abstain when unsupported, or give a strictly grounded inference for \"would ... likely\" questions), and if a named item lacks a required date or detail with tool calls left, open the matching `[DIRECTORY]` label, `open_at`, `adjacent_turns`, or one focused bridge `soul.recall`.",
    "1. Resolve relative dates ('yesterday', 'last week', etc.) against THAT source's `time=` (when it carries a recorded timestamp, not `undisclosed` or `unknown:*`), not `Current date`.",
    "2. Enumerate distinct items/events for counts/lists and trust the newest dated source for updates.",
    "3. Start with `soul.recall`. Open `[DIRECTORY]` clues with `soul.open_pointer` rather than treating directory lines as complete evidence (`quoted(...)`/`role=` is host capture attribution, verify named speakers in source text): pass numeric `open_at` or `next_offset` (never `null`) as `start_offset`, follow `prev_turn`/`next_turn`, and use `adjacent_turns: 1|2` when `has_prev=true`/`has_next=true`."
  ].join("\n");
}

function promptCatalog(tools: readonly unknown[], legacyCallable: boolean): readonly unknown[] {
  if (!legacyCallable) return tools;
  return tools.map(tool => {
    if (!isPlainObject(tool) || tool.name !== "soul.open_pointer") return tool;
    const copy = structuredClone(tool);
    const schema = copy.inputSchema ?? copy.input_schema;
    if (isPlainObject(schema) && isPlainObject(schema.properties)) delete schema.properties.response_view;
    if (isPlainObject(schema) && Array.isArray(schema.required)) {
      schema.required = schema.required.filter(key => key !== "response_view");
    }
    return copy;
  });
}

function budgetInstruction(native: boolean, strict: boolean): string {
  const instruction = "TOOL_BUDGET_STATUS: No tool calls remain (0 remaining). Answer now from the evidence already returned";
  const format = native ? "" : strict ? ' using the "answer" action'
    : ' using {"action":"answer","text":"..."}';
  return `${instruction}${format}; state uncertainty if needed.`;
}

/** Credential-free gateway body. Does not fetch, bind a grant, or load secrets. */
export function bindTextMcpGatewayBody(encoded: TextMcpEncodedRequest, options?: TextMcpPromptOptions): Record<string, unknown> {
  const body = buildProviderChatRequestBody({
    providerUrl: "http://127.0.0.1:9", apiKey: "", model: TEXT_MCP_SCRIPTED_MODEL,
    systemPrompt: encoded.systemPrompt, userPrompt: encoded.userPrompt, jsonObject: true
  });
  if (options?.action_protocol === "strict_json_schema") {
    body.response_format = { type: "json_schema", json_schema: {
      name: TEXT_MCP_ACTION_SCHEMA_NAME, strict: true, schema: strictActionSchema(options.caller_capability_profile)
    } };
  }
  return structuredClone(body);
}

export function decodeTextMcpAction(text: string, protocol?: TextMcpActionProtocol,
  profile?: TextMcpCallerCapabilityProfile): TextMcpDecodedAction {
  if (protocol === "strict_json_schema") return decodeStrictTextMcpAction(text, profile);
  let parsed: unknown;
  try { parsed = JSON.parse(text.trim()); }
  catch { return { kind: "invalid_action", reason: "unparseable_text" }; }
  if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
    return { kind: "invalid_action", reason: "non_object_action" };
  }
  const record = parsed as Record<string, unknown>;
  const keys = Object.keys(record);
  if (record.action === "answer") {
    if (keys.length !== 2 || typeof record.text !== "string") {
      return { kind: "invalid_action", reason: "invalid_answer" };
    }
    return { kind: "answer", text: record.text };
  }
  if (record.action !== "read") return { kind: "invalid_action", reason: "unknown_action" };
  if (keys.length !== 3 || typeof record.tool !== "string" || !isPlainObject(record.arguments)) {
    return { kind: "invalid_action", reason: "invalid_read" };
  }
  const tool = record.tool, args = structuredClone(record.arguments);
  if (!isAllowedTextMcpReadTool(tool)) {
    return refusedTool(tool);
  }
  return { kind: "read", tool, arguments: args };
}

export function textMcpUtf8Bytes(encoded: TextMcpEncodedRequest): number {
  return Buffer.byteLength(encoded.systemPrompt, "utf8") + Buffer.byteLength(encoded.userPrompt, "utf8");
}

function formatLiveInstructions(surface: TextMcpLiveSurface): string {
  if (surface.instructions_status === "absent" || surface.instructions === null) {
    return "LIVE_INSTRUCTIONS_STATUS: absent";
  }
  return `LIVE_INSTRUCTIONS_STATUS: present\nLIVE_INSTRUCTIONS:\n${surface.instructions}`;
}

function formatEvents(events: readonly Record<string, unknown>[]): string {
  if (events.length === 0) return "(none)";
  return events.map((event, index) => formatEvent(event, index + 1)).join("\n");
}

function formatEvent(event: Record<string, unknown>, ordinal: number): string {
  const kind = typeof event.kind === "string" ? event.kind : "unknown";
  if (kind === "host_setup" || kind === "mcp_call") {
    const origin = kind === "host_setup" ? "controlled setup; not model-generated" : "model-selected";
    return [
      `--- ${kind} ordinal=${ordinal} origin=${origin} tool=${String(event.tool ?? "")}`,
      "arguments:", canonicalJson(event.arguments ?? null),
      `mcp_response_state: ${String(event.response_state ?? "unknown")}`,
      "mcp_envelope:", modelFacingToolText(event.envelope ?? null)
    ].join("\n");
  }
  if (kind === "model_turn") {
    return [
      `--- model_turn ordinal=${ordinal}`,
      `finish_reason: ${String(event.finishReason ?? null)}`,
      "decoded_action:", canonicalJson(event.decoded ?? null),
      "model_text:", typeof event.model_text === "string" ? event.model_text : canonicalJson(event.model_text ?? null)
    ].join("\n");
  }
  return `--- ${kind} ordinal=${ordinal}\n${canonicalJson(event)}`;
}

export function modelFacingToolText(envelope: unknown): string {
  const projected = projectModelFacingToolResult(envelope);
  if (projected.kind === "invalid_passage") {
    throw new AlayaError("CONFLICT", "invalid passage envelope cannot enter model context");
  }
  return projected.kind === "passage_text" ? projected.text : canonicalJson(projected.value);
}

function selectDiagnosticRestriction(
  input: Readonly<{
    surface: TextMcpLiveSurface;
    caller_capability_profile?: TextMcpCallerCapabilityProfile;
    tool_catalog_view?: TextMcpToolCatalogView;
  }>,
  projectedSurface: TextMcpLiveSurface
): string {
  if (input.tool_catalog_view === "callable_read_only") {
    return input.caller_capability_profile === "plain_query"
      ? TEXT_MCP_PLAIN_QUERY_CALLABLE_READ_ONLY_RESTRICTION
      : TEXT_MCP_CALLABLE_READ_ONLY_RESTRICTION;
  }
  if (input.caller_capability_profile === "plain_query") return TEXT_MCP_PLAIN_QUERY_RESTRICTION;
  return projectedSurface === input.surface
    ? TEXT_MCP_CONSUMER_DIAGNOSTIC_RESTRICTION
    : TEXT_MCP_CONSUMER_CATALOG_SCOPED_RESTRICTION;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}
