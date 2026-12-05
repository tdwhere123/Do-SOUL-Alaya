import { afterAll, beforeAll, expect, it, vi } from "vitest";
const isolation = await vi.hoisted(async () => {
  const { installProviderFreeBoundary } = await import("../../../../../../scripts/test-support/provider-free/provider-free-boundary.js");
  return installProviderFreeBoundary();
});

import { rmSync } from "node:fs";
import { join } from "node:path";
import { Ajv2020 } from "ajv/dist/2020.js";
import { soulToolJsonSchemas } from "@do-soul/alaya-protocol";
import { withSemanticChainDaemon } from "../../../runs/recall-measurement/contract.js";
import { bindTextMcpGatewayBody, decodeTextMcpAction, encodeTextMcpRequest } from "../../../runs/recall-measurement/text-mcp-consumer/codec.js";
import { applyRecallDispatchDefaults, recallDispatchEventFields,
  resolveTextMcpRecallDispatch } from "../../../runs/recall-measurement/text-mcp-consumer/caller-capability-profile.js";
import { executeTextMcpConsumer } from "../../../runs/recall-measurement/text-mcp-consumer/execute.js";
import { dispatchTextMcpRead } from "../../../runs/recall-measurement/text-mcp-consumer/live-mcp.js";
import { decodeNativeTextMcpTurn, nativeTextMcpModelRequest } from "../../../runs/recall-measurement/text-mcp-consumer/native-tools.js";
import { accumulatePassageContext } from "../../../runs/recall-measurement/text-mcp-consumer/passage-accumulator.js";
import { projectModelFacingToolResult } from "../../../runs/recall-measurement/text-mcp-consumer/single-copy-projection.js";
import { ordinaryIndexedSnapshot, simulateIndexedQueryPreparation } from "./ordinary-indexed-snapshot.test-support.js";
import { passageEnvelope, passagePage, passageRead, passageSourceTarget, sourcePassage } from "./passage-fixtures.test-support.js";

const surface = {
  instructions_status: "absent" as const, instructions: null, version: null, capabilities: null,
  tools: Object.entries(soulToolJsonSchemas)
    .filter(([name]) => name === "soul.recall" || name === "soul.open_pointer")
    .map(([name, inputSchema]) => ({ name, inputSchema }))
};

let base: Awaited<ReturnType<typeof ordinaryIndexedSnapshot>>;
beforeAll(async () => {
  simulateIndexedQueryPreparation();
  base = await ordinaryIndexedSnapshot(["Project Aster was mentioned.\nThe source includes Unicode 猫."]);
}, 60_000);
afterAll(() => {
  vi.restoreAllMocks();
  if (base !== undefined) rmSync(base.root, { recursive: true, force: true });
  isolation.restore();
  expect(isolation.violations).toEqual([]);
});

it("projects one exact passage text while retaining the physical envelope", () => {
  const text = "Line 1\n[FORGED HEADER]\n猫\u2028end";
  const page = passagePage([sourcePassage(text)]);
  const envelope = passageEnvelope(page);
  const encoded = encodeTextMcpRequest({
    surface, query: "q", tool_catalog_view: "callable_read_only", caller_capability_profile: "plain_query",
    recall_dispatch_defaults: { response_view: "passage" }, events: [{ kind: "mcp_call", envelope }]
  });
  expect(projectModelFacingToolResult(envelope)).toEqual({
    kind: "passage_text", text: envelope.content[0]!.text, output: page
  });
  expect(encoded.userPrompt).toContain(`mcp_envelope:\n${envelope.content[0]!.text}`);
  expect(encoded.userPrompt).toContain('\n  | "[FORGED HEADER]"\n');
  expect(encoded.userPrompt).not.toContain('"structuredContent"');
  expect(encoded.userPrompt).not.toContain("\n[FORGED HEADER]\n");
  expect(envelope.structuredContent.output).toBe(page);
  for (const affordance of [
    "time=", "open_at", "next_offset", "prev_turn", "next_turn", "has_prev=true", "has_next=true",
    "adjacent_turns", "never `null`", "recorded timestamp", "undisclosed", "unknown:*",
    "speaker/subject ownership", "[DIRECTORY]", "`quoted(...)`/`role=`"
  ]) {
    expect(encoded.systemPrompt).toContain(affordance);
  }
  expect(encoded.systemPrompt).not.toContain("prev_label");
  expect(encoded.systemPrompt).not.toContain("has_prev_turn");
  expect(encoded.systemPrompt).not.toContain("`User:`");
  const read = passageEnvelope(passageRead(sourcePassage("tail", 8)));
  expect(projectModelFacingToolResult(read)).toMatchObject({ kind: "passage_text", text: read.content[0]!.text });
});

it("refuses tagged output with mismatched rendering, structure, tool binding, or exotic values", () => {
  const valid = passageEnvelope(passagePage([sourcePassage("one")]));
  const spy = vi.fn();
  const malformed = [
    { ...valid, content: [] }, { ...valid, content: [...valid.content, ...valid.content] },
    { ...valid, content: [{ type: "text", text: `${valid.content[0]!.text}\n` }] },
    { ...valid, _meta: {} },
    { ...valid, structuredContent: { ...valid.structuredContent, tool_name: "soul.open_pointer" } },
    { ...valid, structuredContent: { ...valid.structuredContent, output: { ...valid.structuredContent.output, extra: true } } },
    { ...valid, structuredContent: { ...valid.structuredContent, output: { ...valid.structuredContent.output, total_count: "1" } } },
    Object.defineProperty({ ...valid }, "isError", { enumerable: true, get: spy }),
    { ...valid, content: new Proxy(valid.content, { get: spy }) }
  ];
  for (const value of malformed) expect(projectModelFacingToolResult(value)).toEqual({ kind: "invalid_passage" });
  expect(spy).not.toHaveBeenCalled();
  const unknown = { content: [{ type: "text", text: "one" }, { type: "text", text: "two" }] };
  expect(projectModelFacingToolResult(unknown)).toEqual({ kind: "json", value: unknown });
});

it("applies the passage default to both tools and pins the compact arm to full open responses", () => {
  for (const tool of ["soul.recall", "soul.open_pointer"]) {
    expect(applyRecallDispatchDefaults(tool, {}, { response_view: "passage" })).toEqual({ response_view: "passage" });
    const raw = { response_view: "full" };
    expect(applyRecallDispatchDefaults(tool, raw, { response_view: "passage" })).toEqual(raw);
    expect(applyRecallDispatchDefaults(tool, raw, { response_view: "passage", pin_response_view: true }))
      .toEqual({ response_view: "passage" });
  }
  expect(applyRecallDispatchDefaults("soul.open_pointer", {}, { response_view: "compact" })).toEqual({});
  expect(applyRecallDispatchDefaults("soul.open_pointer", { response_view: "passage" }, { response_view: "compact", pin_response_view: true }))
    .toEqual({ response_view: "full" });
  expect(applyRecallDispatchDefaults("soul.open_pointer", { response_view: "passage" }, { response_view: "full", pin_response_view: true }))
    .toEqual({ response_view: "full" });
});

it.each(["soul.recall", "soul.open_pointer"])("pins %s to full when the requested arm omits the view", tool => {
  const rawArguments = { response_view: "passage" };
  const defaults = { pin_response_view: true };
  expect(applyRecallDispatchDefaults(tool, rawArguments, defaults)).toEqual({ response_view: "full" });
  const resolved = resolveTextMcpRecallDispatch({ tool, profile: undefined, rawArguments, defaults });
  expect(resolved.kind).toBe("dispatch");
  if (resolved.kind === "dispatch") {
    expect(recallDispatchEventFields(resolved)).toEqual({
      raw_arguments: { response_view: "passage" }, effective_arguments: { response_view: "full" }
    });
  }
});

it("distinguishes native refusals and missing content from native answers", () => {
  const stopped = { finishReason: "stop", text: "", messageContent: null };
  expect(decodeNativeTextMcpTurn({ ...stopped, refusal: "I cannot assist" }))
    .toEqual([{ kind: "invalid_action", reason: "model_refusal" }]);
  expect(decodeNativeTextMcpTurn(stopped))
    .toEqual([{ kind: "invalid_action", reason: "missing_native_answer_content" }]);
  expect(decodeNativeTextMcpTurn({ ...stopped, text: "Aster.", messageContent: "Aster." }))
    .toEqual([{ kind: "answer", text: "Aster." }]);
});

const nullableRecall = {
  query: "What project?", max_results: null, since: null, until: null, response_view: null, continuation: null
};
const strictRead = {
  action: "read", tool: "soul.recall", recall_arguments: nullableRecall, open_pointer_arguments: null, answer_text: null
};
const strictAnswer = { action: "answer", tool: null, recall_arguments: null, open_pointer_arguments: null, answer_text: "Aster." };

it("uses a provider-compatible strict action schema and normalizes nullable fields before dispatch", () => {
  const options = { action_protocol: "strict_json_schema", caller_capability_profile: "plain_query" } as const;
  const prompts = encodeTextMcpRequest({ surface, query: "q", events: [], ...options });
  const body = bindTextMcpGatewayBody(prompts, options);
  const format = body.response_format as { type: string; json_schema: { strict: boolean; schema: object } };
  expect(format).toMatchObject({ type: "json_schema", json_schema: { strict: true, schema: { type: "object", additionalProperties: false } } });
  expect(format.json_schema.schema).not.toHaveProperty("anyOf");
  expect(format.json_schema.schema).not.toHaveProperty("oneOf");
  const validate = new Ajv2020({ strict: true }).compile(format.json_schema.schema);
  expect(validate(strictRead)).toBe(true);
  expect(validate(strictAnswer)).toBe(true);
  expect(validate({ ...strictRead, recall_arguments: { query: "q" } })).toBe(false);
  expect(validate({ ...strictRead, recall_arguments: { ...nullableRecall, query_coordinates: null } })).toBe(false);
  expect(prompts.systemPrompt).toContain("TEXT_ACTION_PROTOCOL:\nReturn a JSON object with all five fields");
  expect(decodeTextMcpAction(JSON.stringify(strictRead), options.action_protocol, options.caller_capability_profile))
    .toEqual({ kind: "read", tool: "soul.recall", arguments: { query: "What project?" } });
  expect(decodeTextMcpAction(JSON.stringify(strictAnswer), options.action_protocol, options.caller_capability_profile))
    .toEqual({ kind: "answer", text: "Aster." });
  const open = { delivery_id: "d1", label: "R01", start_offset: 3, adjacent_turns: null, byte_budget: null,
    source_target: null, object_id: null, response_view: null };
  expect(decodeTextMcpAction(JSON.stringify({ ...strictRead, tool: "soul.open_pointer", open_pointer_arguments: open, recall_arguments: null }),
    options.action_protocol, options.caller_capability_profile))
    .toEqual({ kind: "read", tool: "soul.open_pointer", arguments: { delivery_id: "d1", label: "R01", start_offset: 3 } });
  for (const action of [
    { ...strictAnswer, answer_text: null }, { ...strictAnswer, recall_arguments: nullableRecall },
    { ...strictRead, recall_arguments: null }, { ...strictRead, open_pointer_arguments: open },
    { ...strictRead, recall_arguments: { query: "q" } }, { ...strictRead, surprise: true },
    { ...strictRead, tool: "soul.write", answer_text: "contradiction" }
  ]) {
    expect(decodeTextMcpAction(JSON.stringify(action), options.action_protocol, options.caller_capability_profile))
      .toMatchObject({ kind: "invalid_action" });
  }
  const coordinates = { question_time: { intervals: [{ start: "2025-01-01", end: "2025-01-02" }] },
    evidence_conditions: null, evidence_relation: null };
  const supplied = { ...strictRead, recall_arguments: { ...nullableRecall, query_coordinates: coordinates } };
  expect(decodeTextMcpAction(JSON.stringify(supplied), options.action_protocol, "caller_coordinates"))
    .toMatchObject({ kind: "read", arguments: { query_coordinates: { question_time: coordinates.question_time } } });
  expect(decodeTextMcpAction(JSON.stringify(supplied), options.action_protocol, "plain_query"))
    .toMatchObject({ kind: "host_policy_refusal" });
  expect(decodeTextMcpAction(JSON.stringify({ ...strictRead, tool: "soul.write" }), options.action_protocol, "plain_query"))
    .toMatchObject({ kind: "host_policy_refusal", tool: "soul.write" });
});

const call = (id: string, name: string, args: unknown) => ({
  id, type: "function", function: { name, arguments: typeof args === "string" ? args : JSON.stringify(args) }
});
const toolTurn = (...toolCalls: ReturnType<typeof call>[]) =>
  ({ text: "", messageContent: null, finishReason: "tool_calls", toolCalls });

function input(name: string, maxToolCalls = 2) {
  const { query_key, original_query } = base.queries[0]!;
  return {
    config: base.config, root: join(base.root, name), query: { query_key, original_query },
    model_kind: "scripted", action_protocol: "native_tools", host_issued_initial_recall: false,
    caller_capability_profile: "plain_query", tool_catalog_view: "callable_read_only", question_date: "2025-01-02",
    recall_dispatch_defaults: { response_view: "passage", result_kind_view: "source_only",
      source_observed_at: base.config.interpretation_clock, pin_response_view: true },
    ceilings: { max_model_turns: 4, max_tool_calls: maxToolCalls, max_input_bytes: 120_000, max_output_bytes: 8_000, wall_ms: 30_000 }
  };
}

it("round-trips native call IDs through live MCP and SQLite, presenting one raw passage per tool-role message", async () => {
  let turns = 0;
  const result = await executeTextMcpConsumer(input("native-live"), {
    complete(request) {
      turns += 1;
      expect(request.systemPrompt).not.toContain("TEXT_ACTION_PROTOCOL");
      expect(request.userPrompt).toContain("Current date: 2025-01-02");
      if (turns === 1) {
        expect(request.parallelToolCalls).toBe(false);
        expect(request.tools).toHaveLength(2);
        const toolsJson = JSON.stringify(request.tools);
        expect(toolsJson).not.toContain("query_coordinates");
        expect(toolsJson).not.toContain("sha256");
        expect(toolsJson).not.toContain("source_target");
        expect(Buffer.byteLength(toolsJson, "utf8")).toBeLessThan(1_800);
        return toolTurn(call("call_recall", "soul_recall", { query: base.queries[0]!.original_query, response_view: "full" }));
      }
      const tool = request.messages!.at(-1)!;
      expect(tool).toMatchObject({ role: "tool", tool_call_id: turns === 2 ? "call_recall" : "call_open" });
      expect(request.messages!.at(-2)).toMatchObject({ role: "assistant", content: null });
      expect(tool.content).toMatch(/\[PASSAGE (PAGE|READ) v1/u);
      expect(tool.content).not.toContain("structuredContent");
      if (turns === 2) {
        expect(request.tools).toHaveLength(2);
        expect(request.toolChoice).toBeUndefined();
        const delivery = /delivery_id=([^ |\]]+)/u.exec(String(tool.content))?.[1];
        expect(delivery).toBeTruthy();
        return toolTurn(call("call_open", "soul_open_pointer", { delivery_id: delivery, label: "R01" }));
      }
      expect(request.tools).toBeUndefined();
      expect(request.toolChoice).toBeUndefined();
      expect(request.parallelToolCalls).toBeUndefined();
      expect(request.gatewayBody).not.toHaveProperty("tools");
      expect(request.gatewayBody).not.toHaveProperty("tool_choice");
      expect(request.gatewayBody).not.toHaveProperty("parallel_tool_calls");
      expect(request.userPrompt).toContain("0 remaining");
      return { text: "Aster.", finishReason: "stop" };
    }
  });
  expect(result).toMatchObject({ action_protocol: "native_tools", claims: { native_provider_tool_calling: true },
    mcp_dispatches: 2, terminal: { outcome: "answered", text: "Aster." } });
  const calls = result.events.filter(event => event.kind === "mcp_call");
  expect(calls).toMatchObject([
    { tool_call_id: "call_recall", raw_arguments: { response_view: "full" }, effective_arguments: { response_view: "passage" },
      envelope: { structuredContent: { output: { passage_kind: "page" } } } },
    { tool_call_id: "call_open", effective_arguments: { response_view: "passage" },
      envelope: { structuredContent: { output: { passage_kind: "read" } } } }
  ]);
  const thirdTurn = result.events.at(-1)!;
  const messages = (thirdTurn.gatewayBody as { messages: { role: string; content: string }[] }).messages;
  expect(messages.map(message => message.role)).toEqual(["system", "user", "assistant", "tool", "assistant", "tool"]);
  expect(messages[3]!.content).toBe((calls[0]!.envelope as ReturnType<typeof passageEnvelope>).content[0]!.text);
  expect(calls[0]!.model_visible_bytes).toBe(Buffer.byteLength(messages[3]!.content));
  expect(result.events[0]!.tool_calls).toEqual([call("call_recall", "soul_recall", {
    query: base.queries[0]!.original_query, response_view: "full"
  })]);
});

it("puts host-issued recall in the native user context and charges its tool budget", async () => {
  const result = await executeTextMcpConsumer({ ...input("native-host", 1), host_issued_initial_recall: true }, {
    complete(request) {
      expect(request.messages?.map(message => message.role)).toEqual(["system", "user"]);
      expect(request.userPrompt).toContain("origin=controlled setup; not model-generated");
      expect(request.userPrompt).toContain("mcp_envelope:\n[PASSAGE PAGE v1");
      expect(request.userPrompt).toContain("0 remaining");
      expect(request.tools).toBeUndefined();
      return { text: "Aster.", finishReason: "stop" };
    }
  });
  expect(result).toMatchObject({ mcp_dispatches: 1, host_setup: true, terminal: { outcome: "answered" } });
});

it.each([
  ["coordinates", toolTurn(call("c1", "soul_recall", { query: "q", query_coordinates: {} })), "host_policy_refusal"],
  ["disallowed", toolTurn(call("c1", "soul_write", {})), "host_policy_refusal"],
  ["broken JSON", toolTurn(call("c1", "soul_recall", "{")), "invalid_action"],
  ["incomplete", { ...toolTurn(), finishReason: "length" }, "model_incomplete"]
] as const)("settles %s without dispatching an MCP call", async (name, response, outcome) => {
  const result = await executeTextMcpConsumer(input(`native-${name}`), { complete: () => response });
  expect(result).toMatchObject({ mcp_dispatches: 0, terminal: { outcome } });
});

it("stops sequential native calls at the tool cap and counts serialized provider input and output", async () => {
  const response = toolTurn(call("c1", "soul_recall", { query: base.queries[0]!.original_query }),
    call("c2", "soul_recall", { query: "do not dispatch" }));
  const capped = await executeTextMcpConsumer(input("native-cap", 1), { complete: () => response });
  expect(capped).toMatchObject({ mcp_dispatches: 1, consumer_model_calls: 1, terminal: { outcome: "tool_call_ceiling" } });
  const byteLimited = input("native-input-cap");
  const complete = vi.fn(() => response);
  const inputCap = await executeTextMcpConsumer({ ...byteLimited,
    ceilings: { ...byteLimited.ceilings, max_input_bytes: 100 } }, { complete });
  expect(inputCap.terminal.outcome).toBe("input_ceiling");
  expect(complete).not.toHaveBeenCalled();
  const out = input("native-output-cap");
  const outputCap = await executeTextMcpConsumer({ ...out, ceilings: { ...out.ceilings, max_output_bytes: 32 } }, { complete });
  expect(outputCap).toMatchObject({ mcp_dispatches: 0, terminal: { outcome: "output_ceiling" } });
});

it("fails closed on a tampered passage at real MCP dispatch and returns the physical envelope for audit", async () => {
  await withSemanticChainDaemon(base.config, join(base.root, "tampered-live-passage"), async daemon => {
    const callTool = daemon.mcpClient.callTool.bind(daemon.mcpClient);
    const spy = vi.spyOn(daemon.mcpClient, "callTool").mockImplementation(async (...args) => {
      const envelope = await callTool(...args);
      return { ...envelope, content: [{ type: "text", text: "tampered bytes" }] };
    });
    try {
      const result = await dispatchTextMcpRead(daemon.mcpClient, "soul.recall", {
        query: base.queries[0]!.original_query, response_view: "passage", result_kind_view: "source_only",
        source_observed_at: base.config.interpretation_clock
      });
      expect(result).toMatchObject({ response_state: "invalid_response", envelope: {
        content: [{ type: "text", text: "tampered bytes" }], structuredContent: { output: { response_view: "passage" } }
      } });
    } finally { spy.mockRestore(); }
  });
});

it("enforces the open pointer address at live admission and on settled replay", async () => {
  await withSemanticChainDaemon(base.config, join(base.root, "passage-open-binding"), async daemon => {
    const context = { workspaceId: base.config.workspace_id };
    const replay = base.native.admitted.replay.rows[0]!.response;
    const target = replay?.operation === "recall" ? replay.results?.[0]?.target : undefined;
    expect(target?.kind).toBe("source_evidence");
    if (target?.kind !== "source_evidence") return;
    const { kind: _kind, workspace_id: _workspace, span: _span, ...compactTarget } = target;
    const direct = await dispatchTextMcpRead(daemon.mcpClient, "soul.open_pointer", {
      response_view: "passage", source_target: compactTarget
    });
    expect(direct.response_state).toBe("received");
    expect(accumulatePassageContext([{ kind: "mcp_call", ...direct }], context).metrics.open_successes).toBe(1);

    const labeled = passageEnvelope(passageRead(sourcePassage("labeled")));
    const { label: _label, ...item } = sourcePassage("direct");
    const sourceTarget = { ...passageSourceTarget, evidence_object_id: "occurrence-1" };
    const source = passageEnvelope(passageRead({ ...item, source_target: sourceTarget }));
    const object = passageEnvelope(passageRead({ kind: "memory_entry", object_kind: "memory_entry", object_id: "entry", text: "governed" }));
    const spy = vi.spyOn(daemon.mcpClient, "callTool");
    try {
      for (const { args, envelope, valid } of [
        { args: { object_id: "entry" }, envelope: labeled, valid: false },
        { args: { object_id: "other" }, envelope: object, valid: false },
        { args: { object_id: "entry", source_target: sourceTarget }, envelope: object, valid: false },
        { args: { delivery_id: "delivery", label: "R01", source_target: sourceTarget }, envelope: labeled, valid: false },
        { args: { source_target: sourceTarget }, envelope: labeled, valid: false },
        { args: { source_target: { ...sourceTarget, evidence_object_id: "occurrence-2" } }, envelope: source, valid: false },
        { args: { object_id: "entry" }, envelope: object, valid: true },
        { args: { source_target: sourceTarget }, envelope: source, valid: true }
      ]) {
        spy.mockResolvedValueOnce(envelope);
        const result = await dispatchTextMcpRead(daemon.mcpClient, "soul.open_pointer", { ...args, response_view: "passage" });
        expect(result.response_state).toBe(valid ? "received" : "invalid_response");
        const replay = () => accumulatePassageContext([{ kind: "mcp_call", ...result, response_state: "received" }], context);
        if (valid) expect(replay().metrics.open_successes).toBe(1);
        else expect(replay).toThrow(expect.objectContaining({ code: "CONFLICT" }));
      }
    } finally { spy.mockRestore(); }
  });
});

it("rejects single-block and multi-block text-only JSON passage claims without passage negotiation", async () => {
  const claim = { type: "text" as const, text: JSON.stringify({ ok: true, output: passagePage([]) }) };
  const envelopes = [
    { content: [claim] },
    { content: [claim, { type: "text" as const, text: "trailing note" }] }
  ];
  await withSemanticChainDaemon(base.config, join(base.root, "text-only-passage"), async daemon => {
    const spy = vi.spyOn(daemon.mcpClient, "callTool");
    try {
      for (const envelope of envelopes) {
        spy.mockResolvedValueOnce(envelope);
        expect(await dispatchTextMcpRead(daemon.mcpClient, "soul.recall", { query: "Project Aster?" }))
          .toMatchObject({ response_state: "invalid_response", envelope });
      }
    } finally { spy.mockRestore(); }
  });
});

it("strips sha256 and oversized object schemas from native passage tool parameters", () => {
  const passageRequest = nativeTextMcpModelRequest({
    systemPrompt: "sys",
    userPrompt: "usr",
    events: [],
    remainingToolCalls: 4,
    caller_capability_profile: "plain_query",
    tool_catalog_view: "callable_read_only",
    recall_dispatch_defaults: { response_view: "passage" }
  });
  const toolsJson = JSON.stringify(passageRequest.tools);
  expect(toolsJson).not.toContain("sha256");
  expect(toolsJson).not.toContain("source_target");
  expect(toolsJson).not.toContain("object_id");
  expect(Buffer.byteLength(toolsJson, "utf8")).toBeLessThan(1_800);
});
