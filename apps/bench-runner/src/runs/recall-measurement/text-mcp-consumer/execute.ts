import { AlayaError } from "@do-soul/alaya-protocol";
import { currentBenchScope, refuseBenchWorkAfterCancel, trackBenchOperation } from "../../../harness/daemon-task.js";
import type { BenchDaemonHandle } from "../../../harness/daemon.js";
import {
  SemanticChainConfigSchema, withSemanticChainDaemon, type SemanticChainConfig
} from "../contract.js";
import { buildOrdinaryRecallRequest, mapOrdinaryRecallScope } from "../ordinary/ordinary-entry-contract.js";
import {
  TEXT_MCP_CONSUMER_CONTRACT, TEXT_MCP_CONSUMER_DIAGNOSTIC_RESTRICTION, TEXT_MCP_CONSUMER_PAID_READINESS,
  TEXT_MCP_CONSUMER_REMOTE_BLOCKED_MESSAGE, TEXT_MCP_WALL_MS_MEANING, TextMcpConsumerExecutionSchema,
  TextMcpConsumerInputSchema, isUnresolvedTextMcpDelivery, type TextMcpCeilings, type TextMcpConsumerExecution,
  type TextMcpConsumerInput, type TextMcpConsumerTerminal, type TextMcpLiveSurface, type TextMcpModelRequest,
  type TextMcpModelResult, type TextMcpModelWorkStatus, type TextMcpScriptedPort
} from "./contract.js";
import { bindTextMcpGatewayBody, decodeTextMcpAction, encodeTextMcpRequest, modelFacingToolText, textMcpUtf8Bytes } from "./codec.js";
import { decodeNativeTextMcpTurn, nativeTextMcpModelRequest, type NativeRead } from "./native-tools.js";
import { assertTextMcpOutputRoot, dispatchTextMcpRead, snapshotLiveMcpSurface } from "./live-mcp.js";
import {
  recallDispatchEventFields, resolveTextMcpRecallDispatch, textMcpPromptOptions, type TextMcpPromptOptions
} from "./caller-capability-profile.js";

type TextMcpComplete = TextMcpScriptedPort["complete"];

/**
 * Bounded text-mediated MCP consumer. One `withSemanticChainDaemon` lifetime.
 * Scripted complete() is the local fixture port; remote execution is refused here.
 * wall_ms is an admission/wait budget, not preemption of in-process complete().
 */
export async function executeTextMcpConsumer(
  value: unknown, port?: TextMcpScriptedPort
): Promise<TextMcpConsumerExecution> {
  const input = TextMcpConsumerInputSchema.parse(structuredClone(value));
  if (input.model_kind === "remote") {
    throw new AlayaError("UNAVAILABLE", TEXT_MCP_CONSUMER_REMOTE_BLOCKED_MESSAGE);
  }
  if (port === undefined) {
    throw new AlayaError("VALIDATION", "scripted text MCP consumer requires a complete() port");
  }
  const completeFn = port.complete;
  if (typeof completeFn !== "function") {
    throw new AlayaError("VALIDATION", "scripted text MCP consumer requires a complete() port");
  }
  const complete = completeFn.bind(port);
  const scope = currentBenchScope();
  const operation = async () => {
    refuseBenchWorkAfterCancel();
    return runTextMcpConsumer(input, complete);
  };
  return scope === undefined ? operation() : trackBenchOperation(scope, operation);
}

async function runTextMcpConsumer(
  input: TextMcpConsumerInput, complete: TextMcpComplete
): Promise<TextMcpConsumerExecution> {
  const config = SemanticChainConfigSchema.parse(structuredClone(input.config));
  assertTextMcpOutputRoot(input.root, config);
  const mapping = mapOrdinaryRecallScope(config.authorized_scopes);
  if (input.host_issued_initial_recall && mapping.status === "not_run") {
    return freezeExecution(emptyExecution(config, { outcome: "not_run", reason: mapping.reason }, false, "idle", input));
  }
  const started = performance.now();
  return withSemanticChainDaemon(config, input.root, async daemon => {
    refuseBenchWorkAfterCancel();
    const surface = await snapshotLiveMcpSurface(daemon.mcpClient);
    const events: Record<string, unknown>[] = [];
    let mcpDispatches = 0;
    let hostSetup = false;
    if (input.host_issued_initial_recall && mapping.status === "mapped") {
      const blocked = textMcpDispatchBudget(started, input.ceilings, mcpDispatches);
      if (blocked !== null) {
        const terminal = blocked.outcome === "time_ceiling"
          ? { outcome: "time_ceiling" as const, model_work: "idle" as const } : blocked;
        return freezeExecution(completeExecution(config, surface, false, {
          events, modelCalls: 0, mcpDispatches, terminal, modelWork: "idle"
        }, input));
      }
      const args = structuredClone(buildOrdinaryRecallRequest({
        query: input.query.original_query, scope_class: mapping.scope_class,
        source_observed_at: config.interpretation_clock,
        ...(input.query.interpretation_proposal === undefined
          ? {} : { interpretation_proposal: input.query.interpretation_proposal })
      }));
      const resolved = resolveTextMcpRecallDispatch({
        profile: input.caller_capability_profile, tool: "soul.recall", rawArguments: args,
        defaults: input.recall_dispatch_defaults
      });
      if (resolved.kind === "refuse") {
        return freezeExecution(completeExecution(config, surface, false, {
          events, modelCalls: 0, mcpDispatches, modelWork: "idle",
          terminal: { outcome: "host_policy_refusal", tool: resolved.tool, reason: resolved.reason }
        }, input));
      }
      const dispatched = await dispatchTextMcpRead(daemon.mcpClient, "soul.recall", resolved.arguments);
      mcpDispatches += 1;
      hostSetup = true;
      events.push({
        kind: "host_setup", generated_by: "host_controlled_setup", tool: dispatched.tool,
        arguments: dispatched.arguments, response_state: dispatched.response_state, envelope: dispatched.envelope,
        ...recallDispatchEventFields(resolved), ...modelVisibleDelivery(input, dispatched)
      });
      if (isUnresolvedTextMcpDelivery(dispatched.response_state)) {
        return freezeExecution(completeExecution(config, surface, true, {
          events, modelCalls: 0, mcpDispatches, modelWork: "idle",
          terminal: { outcome: "unresolved_delivery", response_state: dispatched.response_state }
        }, input));
      }
    }
    const loop = await runTextMcpLoop({
      daemon, complete, input, surface, events, started, mcpDispatches
    });
    return freezeExecution(completeExecution(config, surface, hostSetup, loop, input));
  });
}

async function runTextMcpLoop(input: Readonly<{
  daemon: BenchDaemonHandle; complete: TextMcpComplete; input: TextMcpConsumerInput;
  surface: TextMcpLiveSurface; events: Record<string, unknown>[]; started: number; mcpDispatches: number;
}>): Promise<{
  events: Record<string, unknown>[]; modelCalls: number; mcpDispatches: number;
  terminal: TextMcpConsumerTerminal; modelWork: TextMcpModelWorkStatus;
}> {
  const { daemon, complete, surface, events } = input, ceilings = input.input.ceilings;
  const query = input.input.query.original_query;
  let modelCalls = 0, mcpDispatches = input.mcpDispatches, modelWork: TextMcpModelWorkStatus = "idle";
  let terminal: TextMcpConsumerTerminal | null = null;
  while (terminal === null) {
    refuseBenchWorkAfterCancel();
    if (performance.now() - input.started >= ceilings.wall_ms) {
      terminal = { outcome: "time_ceiling", model_work: modelWork }; break;
    }
    if (modelCalls >= ceilings.max_model_turns) { terminal = { outcome: "model_turn_ceiling" }; break; }
    const remainingToolCalls = Math.max(0, ceilings.max_tool_calls - mcpDispatches);
    const request = buildTurnRequest(surface, query, events, input.input, remainingToolCalls);
    const inputBytes = modelInputBytes(request, input.input.action_protocol);
    if (inputBytes > ceilings.max_input_bytes) { terminal = { outcome: "input_ceiling" }; break; }
    if (performance.now() - input.started >= ceilings.wall_ms) {
      terminal = { outcome: "time_ceiling", model_work: modelWork }; break;
    }
    const model = await awaitOwnedTextMcpModel(complete, request, input.started, ceilings.wall_ms);
    if (model.invoked) modelCalls += 1;
    if (model.status === "cancelled") throw cancelledTextMcpTurn(model.model_work);
    if (model.status === "time_ceiling") {
      if (model.invoked) modelWork = model.model_work;
      terminal = { outcome: "time_ceiling", model_work: model.invoked ? model.model_work : modelWork }; break;
    }
    if (model.status === "failed") {
      modelWork = "settled";
      terminal = { outcome: "model_failure", reason: model.reason }; break;
    }
    if (performance.now() - input.started >= ceilings.wall_ms) {
      modelWork = "settled_late";
      terminal = { outcome: "time_ceiling", model_work: "settled_late" }; break;
    }
    modelWork = "settled";
    const native = input.input.action_protocol === "native_tools";
    const outputBytes = Buffer.byteLength(model.text, "utf8") +
      (native && model.toolCalls !== undefined ? Buffer.byteLength(JSON.stringify(model.toolCalls), "utf8") : 0);
    if (outputBytes > ceilings.max_output_bytes) {
      events.push(modelTurnEvent(request, model, { kind: "invalid_action", reason: "output_ceiling" }, native, inputBytes));
      terminal = { outcome: "output_ceiling" }; break;
    }
    const finish = textMcpFinishTerminal(model.finishReason, native);
    const decoded = native ? decodeNativeTextMcpTurn(model)
      : [decodeTextMcpAction(model.text, input.input.action_protocol, input.input.caller_capability_profile)];
    events.push(modelTurnEvent(request, model, native ? decoded : decoded[0], native, inputBytes));
    if (finish !== null) { terminal = finish; break; }
    for (const action of decoded) {
      refuseBenchWorkAfterCancel();
      if (action.kind !== "read") {
        terminal = action.kind === "answer" ? { outcome: "answered", text: action.text }
          : action.kind === "host_policy_refusal" ? { outcome: action.kind, tool: action.tool, reason: action.reason }
            : { outcome: action.kind, reason: action.reason };
        break;
      }
      const follow = await followDecodedRead(input, action, events, mcpDispatches);
      mcpDispatches = follow.mcpDispatches;
      terminal = follow.terminal;
      if (terminal !== null) break;
    }
  }
  return { events, modelCalls, mcpDispatches, modelWork, terminal: terminal ?? { outcome: "model_turn_ceiling" } };
}

function buildTurnRequest(surface: TextMcpLiveSurface, query: string, events: readonly Record<string, unknown>[],
  input: TextMcpConsumerInput, remainingToolCalls: number): TextMcpModelRequest {
  const options = textMcpPromptOptions(input);
  const encoded = encodeTextMcpRequest({ surface, query, events, ...options, remaining_tool_calls: remainingToolCalls });
  if (input.action_protocol === "native_tools") {
    return nativeTextMcpModelRequest({ ...encoded, ...options, events, remainingToolCalls });
  }
  const gatewayBody = bindTextMcpGatewayBody(encoded, options);
  return { ...encoded, gatewayBody, ...(input.action_protocol === "strict_json_schema"
    ? { responseFormat: gatewayBody.response_format as Record<string, unknown> } : {}) };
}

function modelInputBytes(request: TextMcpModelRequest, protocol: TextMcpPromptOptions["action_protocol"]): number {
  if (protocol === "native_tools" || protocol === "strict_json_schema") {
    const { model: _model, ...input } = request.gatewayBody;
    return Buffer.byteLength(JSON.stringify(input), "utf8");
  }
  return textMcpUtf8Bytes(request);
}

async function followDecodedRead(
  input: Readonly<{
    daemon: BenchDaemonHandle; input: TextMcpConsumerInput; started: number;
  }>,
  decoded: Extract<ReturnType<typeof decodeTextMcpAction>, { kind: "read" }> | NativeRead,
  events: Record<string, unknown>[], mcpDispatches: number
): Promise<{ terminal: TextMcpConsumerTerminal | null; mcpDispatches: number }> {
  const blocked = textMcpDispatchBudget(input.started, input.input.ceilings, mcpDispatches);
  if (blocked !== null) {
    return {
      mcpDispatches,
      terminal: blocked.outcome === "time_ceiling" ? { outcome: "time_ceiling", model_work: "settled" } : blocked
    };
  }
  const resolved = resolveTextMcpRecallDispatch({
    profile: input.input.caller_capability_profile, tool: decoded.tool,
    rawArguments: structuredClone(decoded.arguments), defaults: input.input.recall_dispatch_defaults
  });
  if (resolved.kind === "refuse") {
    return {
      mcpDispatches,
      terminal: { outcome: "host_policy_refusal", tool: resolved.tool, reason: resolved.reason }
    };
  }
  const dispatched = await dispatchTextMcpRead(input.daemon.mcpClient, resolved.tool, resolved.arguments);
  events.push({
    kind: "mcp_call", origin: "model_selected", tool: dispatched.tool, arguments: dispatched.arguments,
    response_state: dispatched.response_state, envelope: dispatched.envelope,
    ...recallDispatchEventFields(resolved), ...modelVisibleDelivery(input.input, dispatched),
    ...("toolCallId" in decoded ? { tool_call_id: decoded.toolCallId } : {})
  });
  if (isUnresolvedTextMcpDelivery(dispatched.response_state)) {
    return {
      mcpDispatches: mcpDispatches + 1,
      terminal: { outcome: "unresolved_delivery", response_state: dispatched.response_state }
    };
  }
  return { mcpDispatches: mcpDispatches + 1, terminal: null };
}

function modelVisibleDelivery(input: TextMcpConsumerInput, dispatched: Awaited<ReturnType<typeof dispatchTextMcpRead>>) {
  if ((input.action_protocol === undefined || input.action_protocol === "json_object") &&
      dispatched.arguments.response_view !== "passage") return {};
  return { model_visible_bytes: isUnresolvedTextMcpDelivery(dispatched.response_state) ? 0
    : Buffer.byteLength(modelFacingToolText(dispatched.envelope), "utf8") };
}

/** Default gateway chat-completions body completes only on `stop`. length/null/unknown are not ready. */
function textMcpFinishTerminal(finishReason: string | null, native: boolean): TextMcpConsumerTerminal | null {
  if (finishReason === "stop" || native && finishReason === "tool_calls") return null;
  if (finishReason === "length") return { outcome: "model_incomplete", finishReason };
  return { outcome: "model_unknown", finishReason };
}

function textMcpDispatchBudget(
  started: number, ceilings: TextMcpCeilings, mcpDispatches: number
): Extract<TextMcpConsumerTerminal, { outcome: "time_ceiling" | "tool_call_ceiling" }> | null {
  if (performance.now() - started >= ceilings.wall_ms) return { outcome: "time_ceiling", model_work: "idle" };
  if (mcpDispatches >= ceilings.max_tool_calls) return { outcome: "tool_call_ceiling" };
  return null;
}

async function awaitOwnedTextMcpModel(
  complete: TextMcpComplete, request: TextMcpModelRequest, started: number, wallMs: number
): Promise<
  | ({ invoked: true; status: "ok" } & TextMcpModelResult)
  | { invoked: true; status: "failed"; reason: string }
  | { invoked: false; status: "time_ceiling"; model_work: "idle" }
  | { invoked: true; status: "time_ceiling"; model_work: Exclude<TextMcpModelWorkStatus, "idle" | "settled"> }
  | { invoked: true; status: "cancelled"; model_work: Exclude<TextMcpModelWorkStatus, "idle"> }
> {
  refuseBenchWorkAfterCancel();
  const scope = currentBenchScope();
  const turn = new AbortController();
  const requestForModel = { ...structuredClone(request), abortSignal: turn.signal };
  if (performance.now() - started >= wallMs) return { invoked: false, status: "time_ceiling", model_work: "idle" };
  // Keep admission and invocation in one turn: deferring the callback lets cancellation
  // become observable before previously admitted model work actually starts.
  let work: Promise<TextMcpModelResult>;
  try { work = Promise.resolve(complete(requestForModel)); }
  catch (error) { work = Promise.reject(error); }
  const wait = startModelWait(started, wallMs, scope);
  work.then(() => undefined, () => undefined);
  const winner = await Promise.race([
    work.then(result => ({ kind: "returned" as const, result }), error => ({ kind: "threw" as const, error })),
    wait.promise.then(why => ({ kind: "wait" as const, why }))
  ]);
  wait.dispose();
  if (winner.kind === "returned" || winner.kind === "threw") {
    return settleReturnedModel(winner, started, wallMs, scope);
  }
  turn.abort();
  const acked = await observeModelAck(work);
  const model_work = acked ? "acked" as const : "unsettled_unknown" as const;
  if (scope?.cancelled === true || scope?.signal.aborted === true) {
    return { invoked: true, status: "cancelled", model_work };
  }
  return { invoked: true, status: "time_ceiling", model_work };
}

function startModelWait(
  started: number, wallMs: number, scope: ReturnType<typeof currentBenchScope>
): { promise: Promise<"time" | "cancel">; dispose: () => void } {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let onCancel: (() => void) | undefined;
  const promise = new Promise<"time" | "cancel">(resolve => {
    const remaining = Math.max(1, Math.ceil(wallMs - (performance.now() - started)));
    timer = setTimeout(() => resolve("time"), remaining);
    if (scope === undefined) return;
    onCancel = () => resolve("cancel");
    if (scope.cancelled || scope.signal.aborted) resolve("cancel");
    else scope.signal.addEventListener("abort", onCancel, { once: true });
  });
  return {
    promise,
    dispose: () => {
      if (timer !== undefined) { clearTimeout(timer); timer = undefined; }
      if (onCancel !== undefined && scope !== undefined) {
        scope.signal.removeEventListener("abort", onCancel);
        onCancel = undefined;
      }
    }
  };
}

function settleReturnedModel(
  winner: { kind: "returned"; result: TextMcpModelResult } | { kind: "threw"; error: unknown },
  started: number, wallMs: number, scope: ReturnType<typeof currentBenchScope>
): Awaited<ReturnType<typeof awaitOwnedTextMcpModel>> {
  if (performance.now() - started >= wallMs) {
    return { invoked: true, status: "time_ceiling", model_work: "settled_late" };
  }
  if (scope?.cancelled === true || scope?.signal.aborted === true) {
    return { invoked: true, status: "cancelled", model_work: "settled" };
  }
  if (winner.kind === "threw") {
    if (winner.error instanceof AlayaError && (winner.error.code === "CANCELLED" || winner.error.code === "CONFLICT")) {
      throw winner.error;
    }
    return {
      invoked: true, status: "failed",
      reason: winner.error instanceof Error ? winner.error.message : String(winner.error)
    };
  }
  return { invoked: true, ...readReturnedModel(winner.result) };
}

function observeModelAck(work: Promise<unknown>): Promise<boolean> {
  return new Promise(resolve => {
    let settled = false;
    work.then(() => { settled = true; resolve(true); }, () => { settled = true; resolve(true); });
    // A cooperative port may settle its promise on a following microtask.
    queueMicrotask(() => queueMicrotask(() => { if (!settled) resolve(false); }));
  });
}

function readReturnedModel(result: TextMcpModelResult):
  ({ status: "ok" } & TextMcpModelResult) | { status: "failed"; reason: string } {
  if (typeof result?.text !== "string") return { status: "failed", reason: "model result text is not a string" };
  return {
    status: "ok", text: result.text,
    finishReason: typeof result.finishReason === "string" ? result.finishReason : null,
    ...(result.toolCalls === undefined ? {} : { toolCalls: structuredClone(result.toolCalls) }),
    ...(result.messageContent === undefined ? {} : { messageContent: result.messageContent }),
    ...(result.refusal === undefined ? {} : { refusal: result.refusal })
  };
}

function cancelledTextMcpTurn(modelWork: Exclude<TextMcpModelWorkStatus, "idle">): AlayaError {
  return new AlayaError(
    "CANCELLED",
    `bench scope was cancelled before new work could start; model_work=${modelWork}`,
    { cause: { model_work: modelWork, wall_ms_meaning: TEXT_MCP_WALL_MS_MEANING } }
  );
}

function modelTurnEvent(
  request: TextMcpModelRequest, model: TextMcpModelResult, decoded: unknown, native: boolean, inputBytes: number
): Record<string, unknown> {
  return {
    kind: "model_turn", gatewayBody: structuredClone(request.gatewayBody),
    model_text: native && model.messageContent !== undefined ? model.messageContent : model.text,
    finishReason: model.finishReason, decoded: structuredClone(decoded),
    ...(native && model.toolCalls !== undefined ? { tool_calls: model.toolCalls } : {}),
    ...(native || request.responseFormat !== undefined ? { model_visible_bytes: inputBytes } : {})
  };
}

function completeExecution(
  config: SemanticChainConfig, surface: TextMcpLiveSurface, hostSetup: boolean,
  loop: {
    events: Record<string, unknown>[]; modelCalls: number; mcpDispatches: number;
    terminal: TextMcpConsumerTerminal; modelWork: TextMcpModelWorkStatus;
  },
  options: TextMcpPromptOptions
): TextMcpConsumerExecution {
  return {
    ...baseExecution(config, hostSetup, loop.modelWork, options), live_surface: surface,
    consumer_model_calls: loop.modelCalls, mcp_dispatches: loop.mcpDispatches,
    events: loop.events, terminal: loop.terminal
  };
}

function emptyExecution(
  config: SemanticChainConfig, terminal: TextMcpConsumerTerminal, hostSetup: boolean,
  modelWork: TextMcpModelWorkStatus,
  options: TextMcpPromptOptions
): TextMcpConsumerExecution {
  return {
    ...baseExecution(config, hostSetup, modelWork, options), live_surface: null, consumer_model_calls: 0,
    mcp_dispatches: 0, events: [], terminal
  };
}

function baseExecution(
  config: SemanticChainConfig, hostSetup: boolean, modelWork: TextMcpModelWorkStatus,
  { caller_capability_profile: profile, tool_catalog_view: toolCatalogView, action_protocol: protocol }: TextMcpPromptOptions
) {
  return {
    contract: TEXT_MCP_CONSUMER_CONTRACT, consumer_kind: "text_mediated_mcp" as const, model_kind: "scripted" as const,
    claims: {
      native_provider_tool_calling: protocol === "native_tools", cli_host_equivalence: false as const,
      answer_quality: "not_verified" as const
    },
    paid_readiness: { ...TEXT_MCP_CONSUMER_PAID_READINESS },
    diagnostic_restriction: TEXT_MCP_CONSUMER_DIAGNOSTIC_RESTRICTION,
    host_setup: hostSetup, original_snapshot_sha256: config.snapshot_sha256,
    model_work: { status: modelWork, wall_ms_meaning: TEXT_MCP_WALL_MS_MEANING },
    ...(profile === undefined ? {} : { caller_capability_profile: profile }),
    ...(toolCatalogView === undefined ? {} : { tool_catalog_view: toolCatalogView }),
    ...(protocol === undefined ? {} : { action_protocol: protocol })
  };
}

function freezeExecution(value: TextMcpConsumerExecution): TextMcpConsumerExecution {
  return TextMcpConsumerExecutionSchema.parse(JSON.parse(JSON.stringify(value)));
}
