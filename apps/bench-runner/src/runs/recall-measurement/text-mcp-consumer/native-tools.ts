import { AlayaError } from "@do-soul/alaya-protocol";
import { z } from "zod";
import { callableToolParameters, type TextMcpPromptOptions } from "./caller-capability-profile.js";
import { modelFacingToolText } from "./codec.js";
import {
  TEXT_MCP_ALLOWED_READ_TOOLS, TEXT_MCP_SCRIPTED_MODEL,
  type TextMcpAllowedReadTool, type TextMcpDecodedAction, type TextMcpEncodedRequest, type TextMcpModelRequest,
  type TextMcpModelResult
} from "./contract.js";
import { parseJsonRecord, refusedTool } from "./action-protocol.js";

const functions = {
  "soul.recall": "soul_recall",
  "soul.open_pointer": "soul_open_pointer"
} as const;

const NativeCall = z.object({
  id: z.string().min(1), type: z.literal("function"),
  function: z.object({ name: z.string().min(1), arguments: z.string() })
});
type NativeCall = z.infer<typeof NativeCall>;
const NativeCalls = z.array(NativeCall);

function toolDescription(tool: TextMcpAllowedReadTool, passage: boolean): string {
  if (tool === "soul.recall") return passage
    ? "Recall source passages with coverage and a directory. Use a focused natural-language query."
    : "Recall prior source evidence with a focused natural-language query. Inspect ranked results and member_index.";
  return passage
    ? "Open a passage by delivery_id and label, source_target, or object_id. Pass numeric open_at to seek to a match or numeric next_offset (never null) as start_offset. Follow prev_turn/next_turn (or prev/next) for listed neighbors, or use adjacent_turns: 1|2 when has_prev=true/has_next=true or nearby turns are available."
    : "Open by delivery_id and label, source_target, or object_id. Continue at the delivered span end or request adjacent_turns: 1|2.";
}

export function nativeTextMcpModelRequest(input: TextMcpEncodedRequest & TextMcpPromptOptions & Readonly<{
  events: readonly Record<string, unknown>[];
  remainingToolCalls: number;
}>): TextMcpModelRequest {
  const messages: Record<string, unknown>[] = [
    { role: "system", content: input.systemPrompt },
    { role: "user", content: input.userPrompt }
  ];
  for (const event of input.events) {
    if (event.kind === "model_turn") {
      const calls = NativeCalls.safeParse(event.tool_calls);
      if (!calls.success || calls.data.length === 0) {
        throw new AlayaError("CONFLICT", "native transcript lacks its assistant tool calls");
      }
      messages.push({ role: "assistant", content: event.model_text, tool_calls: calls.data });
    } else if (event.kind === "mcp_call") {
      if (typeof event.tool_call_id !== "string") throw new AlayaError("CONFLICT", "native tool result lacks its call ID");
      messages.push({ role: "tool", tool_call_id: event.tool_call_id, content: modelFacingToolText(event.envelope) });
    }
  }
  const tools = input.remainingToolCalls === 0 ? undefined : TEXT_MCP_ALLOWED_READ_TOOLS.map(tool => ({
    type: "function",
    function: {
      name: functions[tool],
      description: toolDescription(tool, input.recall_dispatch_defaults?.response_view === "passage"),
      parameters: callableToolParameters(tool, input.caller_capability_profile)
    }
  }));
  return {
    systemPrompt: input.systemPrompt, userPrompt: input.userPrompt, messages,
    ...(tools === undefined ? {} : { tools, parallelToolCalls: false as const }),
    gatewayBody: {
      model: TEXT_MCP_SCRIPTED_MODEL, messages,
      ...(tools === undefined ? {} : { tools, parallel_tool_calls: false })
    }
  };
}

export type NativeRead = Extract<TextMcpDecodedAction, { kind: "read" }> & { toolCallId: string };
type NativeAction = NativeRead | Exclude<TextMcpDecodedAction, { kind: "read" }>;

export function decodeNativeTextMcpTurn(model: TextMcpModelResult): readonly NativeAction[] {
  if (typeof model.refusal === "string" && model.refusal.length > 0) {
    return [{ kind: "invalid_action", reason: "model_refusal" }];
  }
  const calls = NativeCalls.safeParse(model.toolCalls);
  if (model.finishReason === "stop" && (model.toolCalls === undefined || calls.success && calls.data.length === 0)) {
    return model.messageContent === null
      ? [{ kind: "invalid_action", reason: "missing_native_answer_content" }]
      : [{ kind: "answer", text: model.messageContent ?? model.text }];
  }
  if (model.finishReason !== "tool_calls" || !calls.success || calls.data.length === 0 ||
      new Set(calls.data.map(call => call.id)).size !== calls.data.length) {
    return [{ kind: "invalid_action", reason: "invalid_native_tool_calls" }];
  }
  return calls.data.map(decodeCall);
}

function decodeCall(call: NativeCall): NativeAction {
  const tool = TEXT_MCP_ALLOWED_READ_TOOLS.find(name => functions[name] === call.function.name);
  if (tool === undefined) return refusedTool(call.function.name);
  const args = parseJsonRecord(call.function.arguments);
  if (args === undefined) return { kind: "invalid_action", reason: "invalid_native_tool_arguments" };
  return { kind: "read", tool, arguments: args, toolCallId: call.id };
}
