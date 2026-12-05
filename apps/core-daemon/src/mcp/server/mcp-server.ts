/**
 * @internal Unstable package export (`@do-soul/alaya/mcp-server`).
 * Not a stability promise: the export surface, symbol names, and
 * signatures may change without a deprecation period. If you rename
 * or split this module, also update the matching
 * `apps/core-daemon/package.json` exports entry.
 */
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
  type CallToolResult,
  type Tool
} from "@modelcontextprotocol/sdk/types.js";
import {
  SoulOpenPointerPassageResponseSchema,
  SoulRecallPassageResponseSchema,
  isPassageToolOutput,
  renderPassageOpenPointerText,
  renderPassageRecallText
} from "@do-soul/alaya-protocol";
import {
  SOUL_RECALL_CALLER_GUIDANCE,
  isHandlerTimeoutError,
  resolveMcpToolTimeoutMs,
  withTimeout
} from "@do-soul/alaya-engine-gateway";
import {
  isMemoryToolAllowedForAgentTarget,
  listAlayaMemoryToolsForAgentTarget,
  type McpToolCatalogProfile
} from "../../mcp-memory/tool/attach-profile-tool-allowlist.js";
import {
  listAlayaMemoryTools,
  type AlayaMemoryToolDefinition
} from "../../mcp-memory/tool/tool-catalog.js";
import { fail } from "../../mcp-memory/tool/tool-handler-support.js";
import { processEnvLookup } from "../../runtime/config/daemon-config-environment.js";
import { readRuntimeVersion } from "../../runtime/daemon/support/build-info.js";
import type {
  McpMemoryToolCallContext,
  McpMemoryToolHandler
} from "../../mcp-memory/tool/tool-handler.js";

export interface AlayaMcpServerOptions {
  readonly memoryToolHandler: McpMemoryToolHandler;
  readonly contextProvider: () => McpMemoryToolCallContext;
  readonly warn?: (message: string, meta: Record<string, unknown>) => void;
  readonly tools?: readonly AlayaMemoryToolDefinition[];
  readonly toolCatalogProfile?: McpToolCatalogProfile;
  readonly version?: string;
  readonly toolTimeoutMs?: number;
  readonly toolTimeoutEnv?: string;
  /** Private, opt-in diagnostics for the in-process benchmark client. */
  readonly observePointerResources?: boolean;
}

export interface AlayaMcpStdioServer {
  close(): Promise<void>;
}

export const ALAYA_MCP_SERVER_INSTRUCTIONS = [
  "This MCP server exposes tools only (no prompts, no resources).",
  "START every memory-sensitive turn by calling soul.recall BEFORE answering.",
  ...SOUL_RECALL_CALLER_GUIDANCE,
  "You SHOULD call soul.recall when the user message touches: personal preferences, working style, or past corrections; prior decisions, architecture choices, or project context; or any \"do you remember / last time / we agreed\" reference.",
  "Workflow: soul.recall -> post-recall inspection: (1) for cut passages (span.content_complete: false, or target.span.content_complete in full view), continue with soul.open_pointer({\"delivery_id\": \"...\", \"label\": \"R01\", \"start_offset\": span.content_end}) (or payload_continuation), or expand short turns (adjacent_turns: 1 | 2), (2) open listed member_index entries beyond the first page via soul.open_pointer({\"delivery_id\": \"...\", \"label\": \"R17\", \"adjacent_turns\": 2}) (or member_index[i].source_target when present), (3) run a focused follow-up soul.recall when an opened source reveals a bridge clue or missing premise -> answer -> soul.report_context_usage -> soul.capture_host_session.",
  "To read a contiguous session window, use adjacent_window: \"byte_budget\" with an explicit byte_budget of 1–6144 and offset zero or omitted. The anchor and up to 32 neighboring turns share that budget. Omit all adjacent turn counts.",
  "Opt-in passage view: pass response_view: \"passage\" on soul.recall and soul.open_pointer. In passage text, `time=` is each source's recorded event time when known (not `undisclosed`/`unknown:*`), numeric `open_at=` seeks to a match and numeric `next_offset=` (never `null`) continues unread bytes via `start_offset`, `prev_turn=` / `next_turn=` / `prev=` / `next=` name neighbors, `has_prev=true` / `has_next=true` flag nearby turns for `adjacent_turns: 1 | 2`, and `[DIRECTORY]` `quoted(...)` is the host capture role rather than a named speaker.",
  "For replayable passage expansion, repeat soul.recall with the returned index.continuation (or top-level continuation in compact view) and payload_continuation {schema_version:1, purpose:\"payload_expansion\", delivery_id:\"...\", label:\"R01\", start_offset: span.content_end} (or target: that source's index entry target in full view, or source_target when present).",
  "Source timestamps: source_time is optional; when present, {kind:\"known\",at} carries at and {kind:\"unknown\",reason} carries reason (on soul.open_pointer, at content.source_time and adjacent_context[i].source_time). On soul.recall, source_disclosure[5] (or delta key \"5\"; {\"v\":2} omitting slot \"5\" inherits from the first full disclosure on the page) is the underlying compact disclosure, and time_state is the query evaluation clock, not the event date.",
  "After each turn, call soul.capture_host_session with the turn's messages (stable message_id, container scope/id, position, role, content, completeness, fidelity) so Alaya retains the conversation as source. soul.report_context_usage is usage feedback only; ordinary soul.recall does not enqueue extraction; recent_turn is ignored.",
  "You MAY still call soul.emit_candidate_signal then soul.propose_memory_update for a fact you judge clearly worth recording explicitly.",
  "Durable memory mutates only through accepted proposal apply; rejected proposals do not mutate durable memory.",
  "GARDEN HOST-WORKER LOOP: when the operator has set garden compute provider_kind=host_worker, Alaya queues SOURCE_STATEMENT_SESSION background tasks for an attached CLI agent (Codex / Claude Code / similar) to run as host worker.",
  "When you have spare capacity between user turns (or are explicitly asked to flush the garden queue), you MAY: garden.list_pending_tasks -> garden.claim_task -> execute the provided source_statements requests with their system_prompt -> garden.complete_task with source_statement_responses [{chunk_index,raw_json}]. Each model statement contains only text and relation; do not return candidate_signals for SOURCE_STATEMENT_SESSION.",
  "Only the agent target that claimed a task can complete it; another attached host completing it is rejected. Task payload carries the run_id bound by the MCP context; attached MCP sessions without ALAYA_RUN_ID are first canonicalized as session runs. Never substitute a different run id."
].join("\n");

export function createAlayaMcpServerInfo(options: Pick<AlayaMcpServerOptions, "version"> = {}): Readonly<{
  readonly name: "do-soul-alaya";
  readonly version: string;
}> {
  return Object.freeze({
    name: "do-soul-alaya",
    version: options.version ?? readRuntimeVersion()
  });
}

export function createAlayaMcpServer(options: AlayaMcpServerOptions): Server {
  const tools = options.tools ?? listAlayaMemoryTools();
  const server = new Server(
    createAlayaMcpServerInfo(options),
    {
      capabilities: {
        tools: {}
      },
      instructions: ALAYA_MCP_SERVER_INSTRUCTIONS
    }
  );

  server.setRequestHandler(ListToolsRequestSchema, () =>
    createAlayaMcpToolsResult(
      listAlayaMemoryToolsForAgentTarget(
        options.contextProvider().agentTarget,
        tools,
        options.toolCatalogProfile
      )
    )
  );

  server.setRequestHandler(CallToolRequestSchema, async (request): Promise<CallToolResult> =>
    await callAlayaMcpMemoryTool(options, request.params.name, request.params.arguments ?? {})
  );

  return server;
}

export function createAlayaMcpToolsResult(tools: readonly AlayaMemoryToolDefinition[] = listAlayaMemoryTools()): {
  readonly tools: readonly Tool[];
} {
  return {
    tools: tools.map(toMcpTool)
  };
}

export async function callAlayaMcpMemoryTool(
  options: Pick<
    AlayaMcpServerOptions,
    "memoryToolHandler" | "contextProvider" | "warn" | "toolTimeoutMs" | "toolTimeoutEnv" | "observePointerResources"
  >,
  toolName: string,
  rawArguments: unknown
): Promise<CallToolResult> {
  const timeoutMs =
    options.toolTimeoutMs ??
    resolveMcpToolTimeoutMs(
      options.toolTimeoutEnv ?? processEnvLookup().ALAYA_MCP_TOOL_TIMEOUT_MS
    );
  let result: Awaited<ReturnType<McpMemoryToolHandler["call"]>>;
  const context = options.contextProvider();
  const pointerResources = options.observePointerResources === true && toolName === "soul.open_pointer"
    ? { work_units_spent: 0, native_bytes_read: 0, reads: 0 } : undefined;
  const pointerDiagnostics = () => pointerResources?.reads ? { _meta: { alaya_pointer_resources: pointerResources } } : {};
  try {
    if (!isMemoryToolAllowedForAgentTarget(toolName, context.agentTarget)) {
      result = fail(toolName, "UNKNOWN_TOOL", `Unsupported Alaya memory tool: ${toolName}`);
    } else {
      result = await withTimeout(async (signal) => {
        return await options.memoryToolHandler.call({
          toolName,
          arguments: rawArguments,
          context: {
            ...context, abortSignal: signal,
            ...(pointerResources === undefined ? {} : { observePointerRead: (read) => {
              pointerResources.work_units_spent += read.nativeVisits;
              pointerResources.native_bytes_read += read.bytesRead;
              pointerResources.reads += 1;
            } })
          }
        });
      }, timeoutMs);
    }
  } catch (error) {
    if (isHandlerTimeoutError(error)) {
      const payload = {
        ok: false as const,
        error: {
          code: "UNAVAILABLE" as const,
          message: error.message
        }
      };
      return {
        isError: true,
        content: [{ type: "text", text: JSON.stringify(payload) }],
        structuredContent: payload,
        ...pointerDiagnostics()
      };
    }
    options.warn?.("MCP memory tool handler rejected", {
      error: error instanceof Error ? error.message : String(error),
      toolName
    });
    const payload = {
      ok: false as const,
      error: {
        code: "INTERNAL" as const,
        message: "Unexpected MCP tool failure"
      }
    };
    return {
      isError: true,
      content: [{ type: "text", text: JSON.stringify(payload) }],
      structuredContent: payload,
      ...pointerDiagnostics()
    };
  }

  if (result.tool_name !== toolName) {
    return internalPassageFailure(
      options,
      toolName,
      `Handler returned tool_name ${result.tool_name} for requested tool ${toolName}`
    );
  }

  if (!result.ok) {
    const payload = {
      ok: false,
      error: result.error
    };
    return {
      isError: true,
      content: [{ type: "text", text: JSON.stringify(payload) }],
      structuredContent: payload,
      ...pointerDiagnostics()
    };
  }

  try {
    let output: unknown = result.output;
    let text: string;
    const requestedPassage = isPassageViewRequested(toolName, rawArguments);
    const isPassageCandidate = isPassageEnvelopeCandidate(output);
    if (toolName === "soul.recall" && (requestedPassage || isPassageCandidate)) {
      const validated = SoulRecallPassageResponseSchema.parse(output);
      output = validated;
      text = renderPassageRecallText(validated);
    } else if (toolName === "soul.open_pointer" && (requestedPassage || isPassageCandidate)) {
      const validated = SoulOpenPointerPassageResponseSchema.parse(output);
      output = validated;
      text = renderPassageOpenPointerText(validated);
    } else if (isPassageCandidate) {
      return internalPassageFailure(
        options,
        toolName,
        `Unexpected passage envelope returned for tool ${toolName}`
      );
    } else {
      text = JSON.stringify({
        ok: true,
        tool_name: toolName,
        output
      });
    }
    const payload = {
      ok: true,
      tool_name: toolName,
      output
    };
    return {
      content: [{ type: "text", text }],
      structuredContent: payload,
      ...pointerDiagnostics()
    };
  } catch (error) {
    return internalPassageFailure(
      options,
      toolName,
      error instanceof Error ? error.message : String(error)
    );
  }
}

function internalPassageFailure(
  options: Pick<AlayaMcpServerOptions, "warn">,
  toolName: string,
  error: string
): CallToolResult {
  options.warn?.("MCP passage response formatting failed", { error, toolName });
  const payload = {
    ok: false as const,
    error: {
      code: "INTERNAL" as const,
      message: "Unexpected MCP tool failure"
    }
  };
  return {
    isError: true,
    content: [{ type: "text", text: JSON.stringify(payload) }],
    structuredContent: payload
  };
}

function isPassageViewRequested(toolName: string, rawArguments: unknown): boolean {
  if (toolName !== "soul.recall" && toolName !== "soul.open_pointer") return false;
  if (rawArguments === null || typeof rawArguments !== "object" || Array.isArray(rawArguments)) return false;
  return (rawArguments as { readonly response_view?: unknown }).response_view === "passage";
}

function isPassageEnvelopeCandidate(output: unknown): boolean {
  if (output === null || typeof output !== "object" || Array.isArray(output)) return false;
  if (isPassageToolOutput(output)) return true;
  const candidate = output as {
    readonly response_view?: unknown;
    readonly passage_kind?: unknown;
    readonly passage_version?: unknown;
  };
  return (
    candidate.response_view === "passage" ||
    candidate.passage_kind !== undefined ||
    candidate.passage_version !== undefined
  );
}

export async function runAlayaMcpStdioServer(
  options: AlayaMcpServerOptions & {
    readonly stdin?: ConstructorParameters<typeof StdioServerTransport>[0];
    readonly stdout?: ConstructorParameters<typeof StdioServerTransport>[1];
  }
): Promise<AlayaMcpStdioServer> {
  const server = createAlayaMcpServer(options);
  const transport = new StdioServerTransport(options.stdin, options.stdout);
  await server.connect(transport);
  return {
    async close() {
      await transport.close();
      await server.close();
    }
  };
}

function toMcpTool(tool: AlayaMemoryToolDefinition): Tool {
  // Preserve the authoritative derived schema, including union constraints.
  // MCP requires the object envelope even when a union has no top-level type.
  return {
    name: tool.name,
    description: tool.description,
    inputSchema: { ...structuredClone(tool.inputSchema), type: "object" },
    annotations: tool.annotations
  };
}
