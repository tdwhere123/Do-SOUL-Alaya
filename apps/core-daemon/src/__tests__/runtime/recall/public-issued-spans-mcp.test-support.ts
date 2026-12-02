import { PassThrough } from "node:stream";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { RecallService, fieldContractSha256, type ConditionalFieldRecallPort } from "@do-soul/alaya-core";
import type { BoundedActiveConstraintsResult } from "@do-soul/alaya-protocol";
import {
  SqliteEvidenceCapsuleRepo, SqliteFieldSourceRecordRepo, SqliteRelationRecallReader, SqliteSourceRootRecallReader
} from "@do-soul/alaya-storage";
import { createDependencies } from "../../../../../../packages/core/src/__tests__/recall/recall-service-test-fixtures.js";
import { createMcpMemoryToolHandler } from "../../../mcp-memory/tool/tool-handler.js";
import { runAlayaMcpStdioServer } from "../../../mcp/server/mcp-server.js";
import { createDeps } from "../../mcp-memory/tool/mcp-memory-tool-handler-fixture.js";
import { CLOCK, WS, type IndexFixture } from "./source-semantic-index-acquisition.test-support.js";

class PipeClientTransport {
  public onclose?: () => void;
  public onerror?: (error: Error) => void;
  public onmessage?: (message: unknown) => void;
  private buffer = "";
  public constructor(private readonly readable: PassThrough, private readonly writable: PassThrough) {}
  public async start(): Promise<void> {
    this.readable.on("data", (chunk: Buffer | string) => {
      this.buffer += typeof chunk === "string" ? chunk : chunk.toString("utf8");
      let newline = this.buffer.indexOf("\n");
      while (newline >= 0) {
        const line = this.buffer.slice(0, newline).replace(/\r$/, "");
        this.buffer = this.buffer.slice(newline + 1);
        if (line.length > 0) this.onmessage?.(JSON.parse(line) as unknown);
        newline = this.buffer.indexOf("\n");
      }
    });
  }
  public async send(message: unknown): Promise<void> {
    await new Promise<void>((resolve, reject) => {
      this.writable.write(`${JSON.stringify(message)}\n`, (err) => (err ? reject(err) : resolve()));
    });
  }
  public async close(): Promise<void> {
    this.readable.destroy();
    this.writable.end();
    this.onclose?.();
  }
}

export async function withMcpClient<T>(
  fixture: IndexFixture,
  run: (client: Client, setSessionId: (next: string) => void) => Promise<T>,
  adaptRecall?: (result: Awaited<ReturnType<RecallService["recall"]>>) => Awaited<ReturnType<RecallService["recall"]>>,
  adaptWorker?: (port: ConditionalFieldRecallPort) => ConditionalFieldRecallPort,
  hooks?: Readonly<{
    adjustGovernance?: (governance: BoundedActiveConstraintsResult) => BoundedActiveConstraintsResult;
    observeRefusal?: (error: unknown) => void;
  }>
): Promise<T> {
  let activeSessionId = "public-spans-test";
  const workerClient = await fixture.openClient();
  const baseDeps = createDeps();
  const baseRecallService = new RecallService({
    ...createDependencies().dependencies,
    now: () => CLOCK,
    readSnapshot: workerClient.readSnapshot,
    conditionalFieldPort: adaptWorker?.(workerClient.conditionalFieldPort) ?? workerClient.conditionalFieldPort,
    activeConstraintsPort: { ...workerClient.activeConstraintsPort,
      readBounded: async (request) => {
        const result = await workerClient.activeConstraintsPort.readBounded!(request);
        return hooks?.adjustGovernance?.(result) ?? result;
      } }
  });
  const handler = createMcpMemoryToolHandler({
    ...baseDeps,
    memoryService: {
      ...baseDeps.memoryService,
      findByIdScoped: async (objectId, workspaceId) =>
        await baseDeps.memoryService.findByIdScoped(objectId, workspaceId === WS ? "ws1" : workspaceId)
    },
    now: () => CLOCK,
    fieldSource: new SqliteSourceRootRecallReader(
      new SqliteFieldSourceRecordRepo(fixture.database, fieldContractSha256),
      new SqliteEvidenceCapsuleRepo(fixture.database),
      new SqliteRelationRecallReader(fixture.database)
    ),
    recallService: { recall: async (p) => {
      try {
        const result = await baseRecallService.recall(p);
        return adaptRecall?.(result) ?? result;
      } catch (error) {
        hooks?.observeRefusal?.(error);
        throw error;
      }
    } }
  });
  const clientToServer = new PassThrough();
  const serverToClient = new PassThrough();
  const server = await runAlayaMcpStdioServer({
    memoryToolHandler: handler,
    contextProvider: () => ({ workspaceId: WS, runId: null, agentTarget: "codex", sessionId: activeSessionId }),
    stdin: clientToServer,
    stdout: serverToClient
  });
  const client = new Client({ name: "public-spans-client", version: "1.0.0" }, { capabilities: {} });
  await client.connect(new PipeClientTransport(serverToClient, clientToServer));
  try {
    return await run(client, (next) => { activeSessionId = next; });
  } finally {
    await client.close();
    await server.close();
  }
}

export async function callToolJson(client: Client, name: string, args: Record<string, unknown>) {
  const result = await client.callTool({ name, arguments: args });
  if (result.isError) {
    throw new Error(`${name} failed: ${JSON.stringify(result.content)}`);
  }
  return (result.structuredContent as { output: unknown }).output;
}
