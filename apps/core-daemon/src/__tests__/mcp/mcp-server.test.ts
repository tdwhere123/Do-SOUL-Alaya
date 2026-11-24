import { afterEach, describe, expect, it, vi } from "vitest";
import {
  ALAYA_MCP_SERVER_INSTRUCTIONS,
  callAlayaMcpMemoryTool,
  createAlayaMcpServer,
  createAlayaMcpServerInfo,
  createAlayaMcpToolsResult
} from "../../mcp/server/mcp-server.js";
import { readRuntimeVersion } from "../../runtime/daemon/support/build-info.js";
import type { McpMemoryToolHandler } from "../../mcp-memory/tool/tool-handler.js";

describe("mcp server", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("lists the Alaya memory tools as MCP tools", () => {
    const result = createAlayaMcpToolsResult();

    expect(result.tools.map((tool) => tool.name)).toContain("soul.recall");
    expect(result.tools.map((tool) => tool.name)).toContain("soul.report_context_usage");
    expect(result.tools.every((tool) => tool.inputSchema.type === "object")).toBe(true);
  });

  it("converts successful handler output into an MCP call result", async () => {
    const handler = {
      call: async () => ({
        ok: true,
        tool_name: "soul.open_pointer",
        output: { object_id: "mem1" }
      })
    } as unknown as McpMemoryToolHandler;

    const result = await callAlayaMcpMemoryTool(
      {
        memoryToolHandler: handler,
        contextProvider: () => ({ workspaceId: "ws1", runId: null, agentTarget: "codex", sessionId: "session-1" })
      },
      "soul.open_pointer",
      { object_id: "mem1" }
    );

    expect(result.isError).toBeUndefined();
    expect(result.structuredContent).toMatchObject({
      ok: true,
      tool_name: "soul.open_pointer",
      output: { object_id: "mem1" }
    });
    expect(result.content).toEqual([
      {
        type: "text",
        text: JSON.stringify({
          ok: true,
          tool_name: "soul.open_pointer",
          output: { object_id: "mem1" }
        })
      }
    ]);
  });

  it("converts handler failures into MCP error results", async () => {
    const handler = {
      call: async () => ({
        ok: false,
        tool_name: "memory.recall",
        error: { code: "UNKNOWN_TOOL", message: "Unsupported" }
      })
    } as unknown as McpMemoryToolHandler;

    const result = await callAlayaMcpMemoryTool(
      {
        memoryToolHandler: handler,
        contextProvider: () => ({ workspaceId: "ws1", runId: null, agentTarget: "codex", sessionId: "session-1" })
      },
      "memory.recall",
      {}
    );

    expect(result.isError).toBe(true);
    expect(result.structuredContent).toMatchObject({
      ok: false,
      error: { code: "UNKNOWN_TOOL" }
    });
  });

  it("converts a rejected handler promise into a structured MCP error result", async () => {
    const warn = vi.fn();
    const handler = {
      call: async () => {
        throw new Error("private handler detail");
      }
    } as unknown as McpMemoryToolHandler;

    const result = await callAlayaMcpMemoryTool(
      {
        memoryToolHandler: handler,
        contextProvider: () => ({ workspaceId: "ws1", runId: null, agentTarget: "codex", sessionId: "session-1" }),
        warn
      },
      "soul.recall",
      {}
    );

    expect(result.isError).toBe(true);
    expect(result.structuredContent).toEqual({
      ok: false,
      error: { code: "INTERNAL", message: "Unexpected MCP tool failure" }
    });
    expect(warn).toHaveBeenCalledWith("MCP memory tool handler rejected", {
      error: "private handler detail",
      toolName: "soul.recall"
    });
    expect(JSON.stringify(result.structuredContent)).not.toContain("private handler detail");
  });

  it("pins tools-only MCP server instructions for the full memory loop", () => {
    const handler = {
      call: async () => ({
        ok: true,
        tool_name: "soul.recall",
        output: { delivery_id: "d1", results: [], total_count: 0 }
      })
    } as unknown as McpMemoryToolHandler;
    createAlayaMcpServer({
      memoryToolHandler: handler,
      contextProvider: () => ({ workspaceId: "ws1", runId: null, agentTarget: "codex", sessionId: "session-1" })
    });

    expect(ALAYA_MCP_SERVER_INSTRUCTIONS).toContain("tools only");
    expect(ALAYA_MCP_SERVER_INSTRUCTIONS).toContain("no prompts, no resources");
    expect(ALAYA_MCP_SERVER_INSTRUCTIONS).toContain("START every memory-sensitive turn");
    expect(ALAYA_MCP_SERVER_INSTRUCTIONS).toContain("soul.recall -> post-recall inspection:");
    expect(ALAYA_MCP_SERVER_INSTRUCTIONS).toContain("payload_continuation");
    expect(ALAYA_MCP_SERVER_INSTRUCTIONS).toContain("adjacent_turns: 1 | 2");
    expect(ALAYA_MCP_SERVER_INSTRUCTIONS).toContain("listed member_index entries beyond the first page");
    expect(ALAYA_MCP_SERVER_INSTRUCTIONS).not.toContain("member_index (R06..R32)");
    expect(ALAYA_MCP_SERVER_INSTRUCTIONS).not.toMatch(/R06\.\.R32/u);
    expect(ALAYA_MCP_SERVER_INSTRUCTIONS).toContain("member_index[i].source_target");
    expect(ALAYA_MCP_SERVER_INSTRUCTIONS).toContain("focused follow-up soul.recall");
    expect(ALAYA_MCP_SERVER_INSTRUCTIONS).toContain("start_offset: span.content_end");
    expect(ALAYA_MCP_SERVER_INSTRUCTIONS).toContain("query_coordinates");
    expect(ALAYA_MCP_SERVER_INSTRUCTIONS).toContain("source_target");
    expect(ALAYA_MCP_SERVER_INSTRUCTIONS).toContain("source_time is optional");
    expect(ALAYA_MCP_SERVER_INSTRUCTIONS).toContain('{kind:"known",at} carries at');
    expect(ALAYA_MCP_SERVER_INSTRUCTIONS).toContain('{kind:"unknown",reason} carries reason');
    expect(ALAYA_MCP_SERVER_INSTRUCTIONS).toContain("content.source_time");
    expect(ALAYA_MCP_SERVER_INSTRUCTIONS).toContain("adjacent_context[i].source_time");
    expect(ALAYA_MCP_SERVER_INSTRUCTIONS).toContain("source_disclosure[5]");
    expect(ALAYA_MCP_SERVER_INSTRUCTIONS).toContain("inherits from the first full disclosure on the page");
    expect(ALAYA_MCP_SERVER_INSTRUCTIONS).toContain("time_state is the query evaluation clock, not the event date");
    expect(ALAYA_MCP_SERVER_INSTRUCTIONS).not.toContain("for each source result");
    expect(ALAYA_MCP_SERVER_INSTRUCTIONS).toContain("soul.emit_candidate_signal");
    expect(ALAYA_MCP_SERVER_INSTRUCTIONS).toContain("accepted proposal apply");
    expect(ALAYA_MCP_SERVER_INSTRUCTIONS).toContain("ordinary soul.recall does not enqueue extraction");
    expect(ALAYA_MCP_SERVER_INSTRUCTIONS).toContain("call soul.capture_host_session");
    expect(ALAYA_MCP_SERVER_INSTRUCTIONS).toContain("soul.report_context_usage is usage feedback only");
    expect(ALAYA_MCP_SERVER_INSTRUCTIONS).not.toContain("turn_digest");
    expect(ALAYA_MCP_SERVER_INSTRUCTIONS).not.toContain(
      "On soul.recall, pass the user's latest message verbatim in recent_turn"
    );
    expect(ALAYA_MCP_SERVER_INSTRUCTIONS).toContain("`time=` is each source's recorded event time when known");
    expect(ALAYA_MCP_SERVER_INSTRUCTIONS).toContain("numeric `open_at=` seeks to a match and numeric `next_offset=` (never `null`)");
    expect(ALAYA_MCP_SERVER_INSTRUCTIONS).toContain("`prev_turn=` / `next_turn=`");
    expect(ALAYA_MCP_SERVER_INSTRUCTIONS).toContain("`has_prev=true` / `has_next=true`");
    expect(ALAYA_MCP_SERVER_INSTRUCTIONS).toContain("host capture role rather than a named speaker");
  });

  it("derives MCP server info version from runtime metadata instead of a hardcoded sentinel", () => {
    expect(createAlayaMcpServerInfo()).toEqual({
      name: "do-soul-alaya",
      version: readRuntimeVersion()
    });
    expect(createAlayaMcpServerInfo().version).not.toBe("0.0.1");
  });

  it("does not start a handler write after the MCP tool timeout aborts", async () => {
    const writes: string[] = [];
    const handler: McpMemoryToolHandler = {
      call: async ({ context }) => {
        const signal = context.abortSignal;
        await new Promise<void>((resolve) => {
          if (signal === undefined || signal.aborted) {
            resolve();
            return;
          }
          signal.addEventListener("abort", () => resolve(), { once: true });
        });
        if (context.abortSignal?.aborted) {
          throw context.abortSignal.reason;
        }
        writes.push("signal-row");
        return {
          ok: true,
          tool_name: "soul.emit_candidate_signal",
          output: { signal_id: "late", status: "emitted" }
        };
      }
    };

    const result = await callAlayaMcpMemoryTool(
      {
        memoryToolHandler: handler,
        contextProvider: () => ({
          workspaceId: "ws1",
          runId: "run-1",
          agentTarget: "codex",
          sessionId: "session-1"
        }),
        toolTimeoutMs: 20
      },
      "soul.emit_candidate_signal",
      { signal_kind: "potential_claim" }
    );
    await new Promise((resolve) => setTimeout(resolve, 20));

    expect(result.isError).toBe(true);
    expect(result.structuredContent).toMatchObject({
      ok: false,
      error: { code: "UNAVAILABLE", message: "MCP tool execution timed out." }
    });
    expect(writes).toEqual([]);
  });

  it("applies ALAYA_MCP_TOOL_TIMEOUT_MS from process env when options omit timeout", async () => {
    vi.stubEnv("ALAYA_MCP_TOOL_TIMEOUT_MS", "20");
    const writes: string[] = [];
    const handler: McpMemoryToolHandler = {
      call: async ({ context }) => {
        const signal = context.abortSignal;
        await new Promise<void>((resolve) => {
          if (signal === undefined || signal.aborted) {
            resolve();
            return;
          }
          signal.addEventListener("abort", () => resolve(), { once: true });
        });
        if (context.abortSignal?.aborted) {
          throw context.abortSignal.reason;
        }
        writes.push("signal-row");
        return {
          ok: true,
          tool_name: "soul.emit_candidate_signal",
          output: { signal_id: "late", status: "emitted" }
        };
      }
    };

    const result = await callAlayaMcpMemoryTool(
      {
        memoryToolHandler: handler,
        contextProvider: () => ({
          workspaceId: "ws1",
          runId: "run-1",
          agentTarget: "codex",
          sessionId: "session-1"
        })
      },
      "soul.emit_candidate_signal",
      { signal_kind: "potential_claim" }
    );
    await new Promise((resolve) => setTimeout(resolve, 20));

    expect(result.isError).toBe(true);
    expect(result.structuredContent).toMatchObject({
      ok: false,
      error: { code: "UNAVAILABLE", message: "MCP tool execution timed out." }
    });
    expect(writes).toEqual([]);
  });

  it("rejects malformed passage-tagged output and mismatched passage_kind inside the MCP error boundary", async () => {
    const warn = vi.fn();
    const malformedHandler = {
      call: async () => ({
        ok: true,
        tool_name: "soul.recall",
        output: {
          response_view: "passage",
          passage_version: 1,
          passage_kind: "page",
          delivery_id: "d1"
          // missing required total_count & items
        }
      })
    } as unknown as McpMemoryToolHandler;

    const malformedResult = await callAlayaMcpMemoryTool(
      {
        memoryToolHandler: malformedHandler,
        contextProvider: () => ({ workspaceId: "ws1", runId: null, agentTarget: "codex", sessionId: "session-1" }),
        warn
      },
      "soul.recall",
      {}
    );
    expect(malformedResult.isError).toBe(true);
    expect(malformedResult.structuredContent).toEqual({
      ok: false,
      error: { code: "INTERNAL", message: "Unexpected MCP tool failure" }
    });
    expect(malformedResult.content).toEqual([
      {
        type: "text",
        text: JSON.stringify({
          ok: false,
          error: { code: "INTERNAL", message: "Unexpected MCP tool failure" }
        })
      }
    ]);
    expect(warn).toHaveBeenCalledWith(
      "MCP passage response formatting failed",
      expect.objectContaining({ toolName: "soul.recall" })
    );

    const mismatchedKindHandler = {
      call: async () => ({
        ok: true,
        tool_name: "soul.recall",
        output: {
          response_view: "passage",
          passage_version: 1,
          passage_kind: "read",
          item: {
            kind: "memory_entry",
            object_id: "mem1",
            object_kind: "memory_entry",
            text: "Remember coffee"
          }
        }
      })
    } as unknown as McpMemoryToolHandler;

    const mismatchedResult = await callAlayaMcpMemoryTool(
      {
        memoryToolHandler: mismatchedKindHandler,
        contextProvider: () => ({ workspaceId: "ws1", runId: null, agentTarget: "codex", sessionId: "session-1" }),
        warn
      },
      "soul.recall",
      {}
    );
    expect(mismatchedResult.isError).toBe(true);
    expect(mismatchedResult.structuredContent).toEqual({
      ok: false,
      error: { code: "INTERNAL", message: "Unexpected MCP tool failure" }
    });
    expect(mismatchedResult.content).toEqual([
      {
        type: "text",
        text: JSON.stringify({
          ok: false,
          error: { code: "INTERNAL", message: "Unexpected MCP tool failure" }
        })
      }
    ]);

    // Handler spoofing tool_name="soul.open_pointer" on a soul.recall request must be rejected.
    const spoofedToolNameHandler = {
      call: async () => ({
        ok: true,
        tool_name: "soul.open_pointer",
        output: {
          response_view: "passage",
          passage_version: 1,
          passage_kind: "read",
          item: {
            kind: "memory_entry",
            object_id: "mem1",
            object_kind: "memory_entry",
            text: "Remember coffee"
          }
        }
      })
    } as unknown as McpMemoryToolHandler;

    const spoofedResult = await callAlayaMcpMemoryTool(
      {
        memoryToolHandler: spoofedToolNameHandler,
        contextProvider: () => ({ workspaceId: "ws1", runId: null, agentTarget: "codex", sessionId: "session-1" }),
        warn
      },
      "soul.recall",
      {}
    );
    expect(spoofedResult.isError).toBe(true);
    expect(spoofedResult.structuredContent).toEqual({
      ok: false,
      error: { code: "INTERNAL", message: "Unexpected MCP tool failure" }
    });

    // A malformed passage-tagged payload on a non-passage tool must also fail closed, not pass through as JSON.
    const strayPassageHandler = {
      call: async () => ({
        ok: true,
        tool_name: "soul.explore_graph",
        output: { response_view: "passage", broken: true }
      })
    } as unknown as McpMemoryToolHandler;

    const strayResult = await callAlayaMcpMemoryTool(
      {
        memoryToolHandler: strayPassageHandler,
        contextProvider: () => ({ workspaceId: "ws1", runId: null, agentTarget: "codex", sessionId: "session-1" }),
        warn
      },
      "soul.explore_graph",
      {}
    );
    expect(strayResult.isError).toBe(true);
    expect(strayResult.structuredContent).toEqual({
      ok: false,
      error: { code: "INTERNAL", message: "Unexpected MCP tool failure" }
    });

    // Handler failure reported under a mismatched tool_name returns INTERNAL, not the spoofed error code.
    const spoofedFailureHandler = {
      call: async () => ({
        ok: false,
        tool_name: "soul.open_pointer",
        error: { code: "NOT_FOUND", message: "missing" }
      })
    } as unknown as McpMemoryToolHandler;
    const spoofedFail = await callAlayaMcpMemoryTool(
      {
        memoryToolHandler: spoofedFailureHandler,
        contextProvider: () => ({ workspaceId: "ws1", runId: null, agentTarget: "codex", sessionId: "session-1" }),
        warn
      },
      "soul.recall",
      {}
    );
    expect(spoofedFail.isError).toBe(true);
    expect(spoofedFail.structuredContent).toEqual({
      ok: false,
      error: { code: "INTERNAL", message: "Unexpected MCP tool failure" }
    });

    // Passage-shaped response missing response_view must not fall through to JSON success.
    const missingViewHandler = {
      call: async () => ({
        ok: true,
        tool_name: "soul.recall",
        output: { passage_version: 1, passage_kind: "page", delivery_id: "d1", total_count: 0, items: [] }
      })
    } as unknown as McpMemoryToolHandler;
    const missingView = await callAlayaMcpMemoryTool(
      {
        memoryToolHandler: missingViewHandler,
        contextProvider: () => ({ workspaceId: "ws1", runId: null, agentTarget: "codex", sessionId: "session-1" }),
        warn
      },
      "soul.recall",
      {}
    );
    expect(missingView.isError).toBe(true);
    expect(missingView.structuredContent).toEqual({
      ok: false,
      error: { code: "INTERNAL", message: "Unexpected MCP tool failure" }
    });

    // Explicit response_view: "passage" request receiving unvalidated plain JSON must fail closed.
    const nonPassageForPassageReqHandler = {
      call: async () => ({
        ok: true,
        tool_name: "soul.recall",
        output: { delivery_id: "d1", total_count: 0, results: [] }
      })
    } as unknown as McpMemoryToolHandler;
    const wrongView = await callAlayaMcpMemoryTool(
      {
        memoryToolHandler: nonPassageForPassageReqHandler,
        contextProvider: () => ({ workspaceId: "ws1", runId: null, agentTarget: "codex", sessionId: "session-1" }),
        warn
      },
      "soul.recall",
      { query: "hi", response_view: "passage" }
    );
    expect(wrongView.isError).toBe(true);
    expect(wrongView.structuredContent).toEqual({
      ok: false,
      error: { code: "INTERNAL", message: "Unexpected MCP tool failure" }
    });
  });
});
