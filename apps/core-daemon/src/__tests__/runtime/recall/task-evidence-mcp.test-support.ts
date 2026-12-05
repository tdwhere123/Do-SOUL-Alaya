import { PassThrough } from "node:stream";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { afterAll, afterEach, expect, vi } from "vitest";
const isolation = await vi.hoisted(async () => {
  const { installProviderFreeBoundary } = await import("../../../../../../scripts/test-support/provider-free/provider-free-boundary.js");
  return installProviderFreeBoundary();
});
afterEach(() => {
  expect(isolation.violations).toEqual([]);
  vi.restoreAllMocks();
});
afterAll(() => isolation.restore());

import { SoulMemorySearchRequestSchema, type GroundedObservation, type HostSpanCatalog,
  type SourceExposureDescriptor, type TaskContract } from "@do-soul/alaya-protocol";
import { RecallService, admitGroundedObservation, fieldContractSha256, issueHostSpanCatalog, requireHostSpan } from "@do-soul/alaya-core";
import { SqliteEvidenceCapsuleRepo, SqliteFieldSourceRecordRepo, SqliteRelationRecallReader,
  SqliteSourceRootRecallReader, type StorageDatabase } from "@do-soul/alaya-storage";
import { createMcpMemoryToolHandler } from "../../../mcp-memory/tool/tool-handler.js";
import { runAlayaMcpStdioServer } from "../../../mcp/server/mcp-server.js";
import { createDependencies } from "../../../../../../packages/core/src/__tests__/recall/recall-service-test-fixtures.js";
import { createDeps } from "../../mcp-memory/tool/mcp-memory-tool-handler-fixture.js";
import { CLOCK, digest, WS, type IndexFixture } from "./source-semantic-index-acquisition.test-support.js";
export class PipeClientTransport {
  public onclose?: () => void;
  public onerror?: (error: Error) => void;
  public onmessage?: (message: unknown) => void;
  private buffer = "";

  public constructor(
    private readonly readable: PassThrough,
    private readonly writable: PassThrough
  ) {}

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
      this.writable.write(`${JSON.stringify(message)}\n`, (error) => {
        if (error !== undefined && error !== null) reject(error);
        else resolve();
      });
    });
  }

  public async close(): Promise<void> {
    this.readable.destroy();
    this.writable.end();
    this.onclose?.();
  }
}

export function exposureForTarget(
  target: IndexFixture["targets"][number],
  text: string
): SourceExposureDescriptor {
  return {
    workspace_id: WS,
    root_id: target.target.root_id,
    source_version: target.target.source_version,
    content_digest: target.target.content_digest,
    start_byte: 0,
    end_byte: Buffer.byteLength(text, "utf8"),
    text
  };
}

export function catalogForSubspans(exp: SourceExposureDescriptor, subs: readonly string[]): HostSpanCatalog {
  return issueHostSpanCatalog(exp, {
    requested_subspans: subs.map((sub) => {
      const charIdx = exp.text.indexOf(sub);
      if (charIdx < 0) throw new Error(`Missing subspan ${sub} in ${exp.text}`);
      const rel_start = Buffer.byteLength(exp.text.slice(0, charIdx), "utf8");
      return { rel_start, rel_end: rel_start + Buffer.byteLength(sub, "utf8") };
    })
  });
}

export function admitMeasureObservation(params: Readonly<{
  catalog: HostSpanCatalog;
  observationId: string;
  subspan: string;
  taskRevision: string;
  canonicalKey: string;
  measureValue?: number;
  measureUnit?: string;
  stateValue?: string;
  bindings?: Record<string, string>;
  temporal?:
    | Readonly<{ kind: "undated" }>
    | Readonly<{ kind: "interval"; startIso: string; endIso: string; timeSubspan: string }>;
  subjectMatch?: "true" | "false" | "unknown";
}>): GroundedObservation {
  const { catalog } = params;
  const timeSpan = params.temporal?.kind === "interval" ? requireHostSpan(catalog, params.temporal.timeSubspan) : undefined;
  const res = admitGroundedObservation(catalog, {
    observation_id: params.observationId,
    task_revision: params.taskRevision,
    root_id: catalog.exposure.root_id,
    source_version: catalog.exposure.source_version,
    content_digest: catalog.exposure.content_digest,
    mention_span_id: requireHostSpan(catalog, params.subspan).span_id,
    canonical_key: params.canonicalKey,
    subject_match: params.subjectMatch ?? "true",
    category_match: "true",
    realization_state: "realized_current",
    temporal_reading: params.temporal?.kind === "interval"
      ? { kind: "interval", start_iso: params.temporal.startIso, end_iso: params.temporal.endIso, time_span_id: timeSpan!.span_id }
      : { kind: "undated" },
    ...(params.stateValue === undefined ? {} : { state_value: params.stateValue }),
    ...(params.bindings === undefined ? {} : { bindings: params.bindings }),
    ...(params.measureValue === undefined
      ? {}
      : { measure: { kind: "extensive" as const, value: params.measureValue, unit: params.measureUnit ?? "EUR" } })
  });
  if (res.status !== "admitted") throw new Error(res.reason);
  return res.observation;
}

export function makeContract(overrides: Partial<TaskContract> & Pick<TaskContract, "objective" | "declared_scope">): TaskContract {
  return {
    contract_version: 1,
    task_revision: overrides.task_revision ?? "rev-boundary-1",
    query_digest: digest(overrides.query_digest ?? "boundary-query"),
    query_tokens: overrides.query_tokens ?? ["budget", "eur", "project"],
    objective: overrides.objective,
    subject_requirement: overrides.subject_requirement ?? "any",
    temporal_requirement: overrides.temporal_requirement ?? { kind: "any" },
    allowed_realization_states: overrides.allowed_realization_states ?? ["realized_current"],
    declared_scope: overrides.declared_scope,
    ...(overrides.identity_sort === undefined ? {} : { identity_sort: overrides.identity_sort }),
    ...(overrides.premise_goals === undefined ? {} : { premise_goals: overrides.premise_goals })
  };
}

function createMcpHandlerForFixture(
  database: StorageDatabase,
  workerClient: Awaited<ReturnType<IndexFixture["openClient"]>>,
  maxTotalTokens?: number,
  onError?: (err: unknown) => void
) {
  const baseDeps = createDeps();
  const baseRecallService = new RecallService({
    ...createDependencies().dependencies,
    now: () => CLOCK,
    readSnapshot: workerClient.readSnapshot,
    conditionalFieldPort: workerClient.conditionalFieldPort,
    activeConstraintsPort: workerClient.activeConstraintsPort
  });
  return createMcpMemoryToolHandler({
    ...baseDeps,
    memoryService: {
      ...baseDeps.memoryService,
      findByIdScoped: async (objectId, workspaceId) =>
        await baseDeps.memoryService.findByIdScoped(objectId, workspaceId === WS ? "ws1" : workspaceId)
    },
    now: () => CLOCK,
    fieldSource: new SqliteSourceRootRecallReader(
      new SqliteFieldSourceRecordRepo(database, fieldContractSha256),
      new SqliteEvidenceCapsuleRepo(database),
      new SqliteRelationRecallReader(database)
    ),
    recallService: {
      recall: async (recallParams) => {
        try {
          return await baseRecallService.recall({
            ...recallParams,
            ...(maxTotalTokens === undefined || recallParams.policyOverride === undefined ? {} : {
              policyOverride: {
                ...recallParams.policyOverride,
                fine_assessment: {
                  ...recallParams.policyOverride.fine_assessment,
                  budgets: { ...recallParams.policyOverride.fine_assessment.budgets, max_total_tokens: maxTotalTokens }
                }
              }
            })
          });
        } catch (err) {
          onError?.(err);
          throw err;
        }
      }
    }
  });
}

export async function withMcpClient<T>(
  database: StorageDatabase,
  workerClient: Awaited<ReturnType<IndexFixture["openClient"]>>,
  run: (client: Client, getLastError: () => unknown) => Promise<T>,
  maxTotalTokens?: number,
  sessionId = () => "task-evidence-boundary"
): Promise<T> {
  const clientToServer = new PassThrough();
  const serverToClient = new PassThrough();
  let lastError: unknown;
  const handler = createMcpHandlerForFixture(database, workerClient, maxTotalTokens, (err) => { lastError = err; });
  const server = await runAlayaMcpStdioServer({
    memoryToolHandler: handler,
    contextProvider: () => ({ workspaceId: WS, runId: null, agentTarget: "codex", sessionId: sessionId() }),
    stdin: clientToServer,
    stdout: serverToClient
  });
  const client = new Client({ name: "task-evidence-boundary-client", version: "1.0.0" }, { capabilities: {} });
  await client.connect(new PipeClientTransport(serverToClient, clientToServer));
  try {
    return await run(client, () => lastError);
  } finally {
    await client.close();
    await server.close();
  }
}

export async function callSoulRecall(client: Client, args: Record<string, unknown>, getLastError?: () => unknown) {
  SoulMemorySearchRequestSchema.parse(args);
  const result = await client.callTool({ name: "soul.recall", arguments: args });
  if (result.isError) {
    const err = getLastError?.();
    const detail = err instanceof Error ? `${err.name}: ${err.message} | ${JSON.stringify((err as { details?: unknown }).details)}` : String(err);
    throw new Error(`soul.recall returned error: ${JSON.stringify(result.content)} | internal=${detail}`);
  }
  return (result.structuredContent as { output: unknown }).output;
}
