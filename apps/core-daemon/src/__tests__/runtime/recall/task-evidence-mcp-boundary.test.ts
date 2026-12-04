import { PassThrough } from "node:stream";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { afterAll, afterEach, describe, expect, it, vi } from "vitest";

const isolation = await vi.hoisted(async () => {
  const { installProviderFreeBoundary } = await import("../../../../../../scripts/test-support/provider-free/provider-free-boundary.js");
  return installProviderFreeBoundary();
});
afterEach(() => {
  expect(isolation.violations).toEqual([]);
  vi.restoreAllMocks();
});
afterAll(() => isolation.restore());

import {
  SoulMemorySearchCompactResponseSchema,
  SoulMemorySearchRequestSchema,
  SoulMemorySearchResponseSchema,
  SoulOpenPointerResponseSchema,
  SoulRecallPassageResponseSchema,
  renderPassageRecallText,
  type GroundedObservation,
  type HostSpanCatalog,
  type SourceExposureDescriptor,
  type TaskContract
} from "@do-soul/alaya-protocol";
import {
  EventPublisher,
  RecallService,
  RelationAssertionService,
  admitGroundedObservation,
  capableRecallConsumerDeclaration,
  fieldContractSha256,
  issueHostSpanCatalog,
  requireHostSpan
} from "@do-soul/alaya-core";
import {
  SqliteEventLogRepo,
  SqliteEvidenceCapsuleRepo,
  SqliteFieldSourceRecordRepo,
  SqliteRelationAssertionRepo,
  SqliteRelationRecallReader,
  SqliteSourceRootRecallReader,
  type StorageDatabase
} from "@do-soul/alaya-storage";
import { createMcpMemoryToolHandler } from "../../../mcp-memory/tool/tool-handler.js";
import { runAlayaMcpStdioServer } from "../../../mcp/server/mcp-server.js";
import { materializeWorkspaceSessionStructuralRelations } from "../../../runtime/garden-wiring/session-structural-relations.js";
import { createDependencies } from "../../../../../../packages/core/src/__tests__/recall/recall-service-test-fixtures.js";
import { createDeps } from "../../mcp-memory/tool/mcp-memory-tool-handler-fixture.js";
import { CLOCK, digest, WS, withIndexedSources, type IndexFixture } from "./source-semantic-index-acquisition.test-support.js";

class PipeClientTransport {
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

function exposureForTarget(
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

function catalogForSubspans(exp: SourceExposureDescriptor, subs: readonly string[]): HostSpanCatalog {
  return issueHostSpanCatalog(exp, {
    requested_subspans: subs.map((sub) => {
      const charIdx = exp.text.indexOf(sub);
      if (charIdx < 0) throw new Error(`Missing subspan ${sub} in ${exp.text}`);
      const rel_start = Buffer.byteLength(exp.text.slice(0, charIdx), "utf8");
      return { rel_start, rel_end: rel_start + Buffer.byteLength(sub, "utf8") };
    })
  });
}

function admitMeasureObservation(params: Readonly<{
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

function makeContract(overrides: Partial<TaskContract> & Pick<TaskContract, "objective" | "declared_scope">): TaskContract {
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

async function withMcpClient<T>(
  database: StorageDatabase,
  workerClient: Awaited<ReturnType<IndexFixture["openClient"]>>,
  run: (client: Client, getLastError: () => unknown) => Promise<T>,
  maxTotalTokens?: number
): Promise<T> {
  const clientToServer = new PassThrough();
  const serverToClient = new PassThrough();
  let lastError: unknown;
  const handler = createMcpHandlerForFixture(database, workerClient, maxTotalTokens, (err) => { lastError = err; });
  const server = await runAlayaMcpStdioServer({
    memoryToolHandler: handler,
    contextProvider: () => ({ workspaceId: WS, runId: null, agentTarget: "codex", sessionId: "task-evidence-boundary" }),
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

async function callSoulRecall(client: Client, args: Record<string, unknown>, getLastError?: () => unknown) {
  SoulMemorySearchRequestSchema.parse(args);
  const result = await client.callTool({ name: "soul.recall", arguments: args });
  if (result.isError) {
    const err = getLastError?.();
    const detail = err instanceof Error ? `${err.name}: ${err.message} | ${JSON.stringify((err as { details?: unknown }).details)}` : String(err);
    throw new Error(`soul.recall returned error: ${JSON.stringify(result.content)} | internal=${detail}`);
  }
  return (result.structuredContent as { output: unknown }).output;
}

describe("MCP task_evidence real SQLite + worker + stdio boundary acceptance", () => {
  it("Case 1: rejects untrusted caller certificate pins, computes open-scope sum, revokes on tight-budget byte removal, and stays omitted on ordinary recall", async () => {
    const t1Text = "Project Alpha compute spend is 120 EUR in quarterly ledger.";
    const t2Text = `Project Beta ${"padding ".repeat(45)}compute spend is 80 EUR in quarterly ledger.`;
    await withIndexedSources([
      { id: "src-alpha", text: t1Text, vector: [1, 0, 0] },
      { id: "src-beta", text: t2Text, vector: [0.95, 0.05, 0] }
    ], async (fixture) => {
      const workerClient = await fixture.openClient();
      const target1 = fixture.targets.find((t) => t.source_id === "src-alpha")!;
      const target2 = fixture.targets.find((t) => t.source_id === "src-beta")!;
      const exp1 = exposureForTarget(target1, t1Text);
      const exp2 = exposureForTarget(target2, t2Text);
      const cat1 = catalogForSubspans(exp1, ["120 EUR"]);
      const cat2 = catalogForSubspans(exp2, ["80 EUR"]);
      const obs1 = admitMeasureObservation({
        catalog: cat1, observationId: "obs-alpha", subspan: "120 EUR", taskRevision: "rev-boundary-1",
        canonicalKey: "alpha-spend", bindings: { entity: "alpha-spend" }, measureValue: 120, measureUnit: "EUR"
      });
      const obs2 = admitMeasureObservation({
        catalog: cat2, observationId: "obs-beta", subspan: "80 EUR", taskRevision: "rev-boundary-1",
        canonicalKey: "beta-spend", bindings: { entity: "beta-spend" }, measureValue: 80, measureUnit: "EUR"
      });
      const obs1Untyped = admitMeasureObservation({
        catalog: cat1, observationId: "obs-alpha-untyped", subspan: "120 EUR", taskRevision: "rev-boundary-1",
        canonicalKey: "alpha-spend", measureValue: 120, measureUnit: "EUR"
      });
      const obs2Untyped = admitMeasureObservation({
        catalog: cat2, observationId: "obs-beta-untyped", subspan: "80 EUR", taskRevision: "rev-boundary-1",
        canonicalKey: "beta-spend", measureValue: 80, measureUnit: "EUR"
      });
      const diffEdge = {
        edge_id: "diff-alpha-beta", left_observation_id: obs1.observation_id, right_observation_id: obs2.observation_id,
        supporting_spans: [obs1.mention_span, obs2.mention_span], epistemic_status: "structural_exact" as const
      };
      const baseContract = makeContract({
        objective: { kind: "exact_count" },
        declared_scope: { domain_id: "open-calc", scope_kind: "open_corpus" },
        query_tokens: ["Project", "compute", "EUR"]
      });

      // Strictly reject caller-forged trusted pins or session on public wire
      expect(SoulMemorySearchRequestSchema.safeParse({
        ...capableRecallConsumerDeclaration(),
        query: "Project compute spend EUR",
        task_evidence: {
          mode: "select",
          contract: baseContract,
          observations: [obs1],
          scope_certificate: { status: "open" },
          session: { total_budget: 100 }
        }
      }).success).toBe(false);

      await withMcpClient(fixture.database, workerClient, async (client) => {
        // Ordinary recall without task_evidence has zero task_delivery_receipt
        const plainRaw = await callSoulRecall(client, {
          ...capableRecallConsumerDeclaration(),
          query: "Project compute spend EUR",
          scope_class: "project",
          dimension: null,
          domain_tags: null,
          max_results: 4
        });
        const plainParsed = SoulMemorySearchResponseSchema.parse(plainRaw);
        expect(plainParsed.task_delivery_receipt).toBeUndefined();

        // Untrusted structural_exact edges without complete typed identity are downgraded to conditional_hypothesis
        const downgradedRaw = await callSoulRecall(client, {
          ...capableRecallConsumerDeclaration(),
          query: "Project compute spend EUR",
          scope_class: "project",
          dimension: null,
          domain_tags: null,
          max_results: 4,
          task_evidence: {
            mode: "select",
            contract: baseContract,
            observations: [obs1Untyped, obs2Untyped],
            equality_edges: [{
              edge_id: "eq-untyped-claim", left_observation_id: obs1Untyped.observation_id, right_observation_id: obs2Untyped.observation_id,
              supporting_spans: [obs1Untyped.mention_span, obs2Untyped.mention_span], epistemic_status: "structural_exact"
            }],
            difference_edges: [{
              edge_id: "diff-untyped-claim", left_observation_id: obs1Untyped.observation_id, right_observation_id: obs2Untyped.observation_id,
              supporting_spans: [obs1Untyped.mention_span, obs2Untyped.mention_span], epistemic_status: "structural_exact"
            }],
            max_observation_steps: 0
          }
        });
        const downgradedParsed = SoulMemorySearchResponseSchema.parse(downgradedRaw);
        expect(downgradedParsed.task_delivery_receipt?.semantic_status).toBe("partial_with_bounds");
        expect(downgradedParsed.task_delivery_receipt?.observed_count_bounds).toMatchObject({ min: 1, max: 2 });
        // One transaction can have either recorded amount. Two distinct transactions total 200 EUR.
        expect(downgradedParsed.task_delivery_receipt?.evidence_synthesis?.extensive_sums[0]).toMatchObject({
          total: null, lower_bound: 80, upper_bound: 200
        });

        // Open-scope sum through full, compact, and passage views
        const fullRaw = await callSoulRecall(client, {
          ...capableRecallConsumerDeclaration(),
          query: "Project compute spend EUR",
          scope_class: "project",
          dimension: null,
          domain_tags: null,
          max_results: 4,
          task_evidence: { mode: "select", contract: baseContract, observations: [obs1, obs2], difference_edges: [diffEdge], max_observation_steps: 0 }
        });
        const fullParsed = SoulMemorySearchResponseSchema.parse(fullRaw);
        expect(fullParsed.task_delivery_receipt).toBeDefined();
        expect(fullParsed.task_delivery_receipt!.scope_status).toBe("open");
        expect(fullParsed.task_delivery_receipt!.semantic_status).toBe("partial_with_bounds");
        expect(fullParsed.task_delivery_receipt!.evidence_synthesis?.extensive_sums[0]?.total).toBe(200);
        expect(fullParsed.task_delivery_receipt!.execution_stop_reason).toBe("budget_exhausted");

        const compactRaw = await callSoulRecall(client, {
          ...capableRecallConsumerDeclaration(),
          query: "Project compute spend EUR",
          scope_class: "project",
          dimension: null,
          domain_tags: null,
          max_results: 4,
          response_view: "compact",
          task_evidence: { mode: "select", contract: baseContract, observations: [obs1, obs2], difference_edges: [diffEdge], max_observation_steps: 0 }
        });
        const compactParsed = SoulMemorySearchCompactResponseSchema.parse(compactRaw);
        expect(compactParsed.task_delivery_receipt?.scope_status).toBe("open");
        expect(compactParsed.task_delivery_receipt?.evidence_synthesis?.extensive_sums[0]?.lower_bound).toBe(200);

        const passageRaw = await callSoulRecall(client, {
          ...capableRecallConsumerDeclaration(),
          query: "Project compute spend EUR",
          scope_class: "project",
          dimension: null,
          domain_tags: null,
          max_results: 4,
          response_view: "passage",
          task_evidence: { mode: "select", contract: baseContract, observations: [obs1, obs2], difference_edges: [diffEdge], max_observation_steps: 0 }
        });
        const passageParsed = SoulRecallPassageResponseSchema.parse(passageRaw);
        expect(passageParsed.task_delivery_receipt?.evidence_synthesis?.extensive_sums[0]?.total).toBe(200);

        // Forged inventory pin for frozen_authorized_subset fails SQLite verification -> remains open
        const forgedRaw = await callSoulRecall(client, {
          ...capableRecallConsumerDeclaration(),
          query: "Project compute spend EUR",
          scope_class: "project",
          dimension: null,
          domain_tags: null,
          max_results: 4,
          task_evidence: {
            mode: "select",
            contract: makeContract({
              objective: { kind: "exact_count" },
              declared_scope: {
                domain_id: "forged-domain",
                scope_kind: "frozen_authorized_subset",
                authorized_inventory_pins: [{
                  workspace_id: WS,
                  root_id: target1.target.root_id,
                  source_version: target1.target.source_version,
                  content_digest: `sha256:${"0".repeat(64)}`,
                  byte_length: 999
                }]
              }
            }),
            observations: [obs1, obs2],
            difference_edges: [diffEdge]
          }
        });
        const forgedParsed = SoulMemorySearchResponseSchema.parse(forgedRaw);
        expect(forgedParsed.task_delivery_receipt?.scope_status).toBe("open");
      });

      // Both small source windows can fit even when a full prefix would exhaust the byte cap.
      await withMcpClient(fixture.database, workerClient, async (tightClient, getLastErr) => {
        const args = {
          ...capableRecallConsumerDeclaration(),
          query: "Project compute spend EUR",
          scope_class: "project",
          dimension: null,
          domain_tags: null,
          task_evidence: { mode: "select", contract: baseContract, observations: [obs1, obs2], difference_edges: [diffEdge], max_observation_steps: 0 }
        };
        const page = SoulMemorySearchResponseSchema.parse(await callSoulRecall(tightClient, { ...args, max_results: 4 }, getLastErr));
        const text = page.results.map((row) => row.content_preview).join("\n");
        expect(text).toContain("120 EUR");
        expect(text).toContain("80 EUR");
        expect(page.task_delivery_receipt?.recoverable_observation_ids).toEqual(["obs-alpha", "obs-beta"]);
        expect(page.task_delivery_receipt?.evidence_synthesis?.extensive_sums[0]?.total).toBe(200);

        const limited = SoulMemorySearchResponseSchema.parse(await callSoulRecall(tightClient, { ...args, max_results: 1 }, getLastErr));
        expect(limited.results).toHaveLength(1);
        const visible = [obs1, obs2].filter((obs) => limited.results[0]?.content_preview?.includes(obs.mention_span.text));
        expect(visible).toHaveLength(1);
        const hidden = visible[0] === obs1 ? obs2 : obs1;
        expect(limited.task_delivery_receipt?.recoverable_observation_ids).toEqual([visible[0]!.observation_id]);
        expect(limited.task_delivery_receipt?.dropped_or_stale_observation_ids).toContain(hidden.observation_id);
        expect(limited.task_delivery_receipt?.evidence_synthesis?.extensive_sums[0]?.total).toBe(visible[0]!.measure!.value);
        expect(limited.task_delivery_receipt?.scope_status).toBe("open");
      }, 420);
    });
  });

  it("Case 2: certifies closed finite SQLite container with conditional_on_extraction: true while open_corpus stays open", async () => {
    const r0Text = "Session batch A accounted 1 unit in Ledger Vault.";
    const r1Text = "Session batch B accounted 1 unit in Ledger Vault.";
    await withIndexedSources([
      { id: "host-session:fixed-audit:r0", text: r0Text, vector: [1, 0, 0] },
      { id: "host-session:fixed-audit:r1", text: r1Text, vector: [0.95, 0.05, 0] }
    ], async (fixture) => {
      const target0 = fixture.targets.find((t) => t.source_id === "host-session:fixed-audit:r0")!;
      const target1 = fixture.targets.find((t) => t.source_id === "host-session:fixed-audit:r1")!;
      fixture.database.connection.prepare(
        `INSERT INTO host_session_rounds (workspace_id, container_key, round_index, root_id, state) VALUES (?, 'fixed-audit', ?, ?, 'done')`
      ).run(WS, 0, target0.target.root_id);
      fixture.database.connection.prepare(
        `INSERT INTO host_session_rounds (workspace_id, container_key, round_index, root_id, state) VALUES (?, 'fixed-audit', ?, ?, 'done')`
      ).run(WS, 1, target1.target.root_id);

      const exp0 = exposureForTarget(target0, r0Text);
      const exp1 = exposureForTarget(target1, r1Text);
      const obs0 = admitMeasureObservation({
        catalog: catalogForSubspans(exp0, ["batch A"]), observationId: "obs-r0", subspan: "batch A",
        taskRevision: "rev-closed-1", canonicalKey: "batch-A", bindings: { entity: "batch-A" }
      });
      const obs1 = admitMeasureObservation({
        catalog: catalogForSubspans(exp1, ["batch B"]), observationId: "obs-r1", subspan: "batch B",
        taskRevision: "rev-closed-1", canonicalKey: "batch-B", bindings: { entity: "batch-B" }
      });
      const diffClosed = {
        edge_id: "diff-r0-r1", left_observation_id: obs0.observation_id, right_observation_id: obs1.observation_id,
        supporting_spans: [obs0.mention_span, obs1.mention_span], epistemic_status: "structural_exact" as const
      };

      const workerClient = await fixture.openClient();
      await withMcpClient(fixture.database, workerClient, async (client) => {
        const closedRaw = await callSoulRecall(client, {
          ...capableRecallConsumerDeclaration(),
          query: "Session batch Ledger Vault",
          scope_class: "project",
          dimension: null,
          domain_tags: null,
          max_results: 4,
          response_view: "passage",
          task_evidence: {
            mode: "select",
            contract: makeContract({
              task_revision: "rev-closed-1",
              objective: { kind: "exact_count" },
              declared_scope: { domain_id: "fixed-audit", scope_kind: "frozen_authorized_subset" },
              query_tokens: ["Session", "batch", "Ledger", "Vault"]
            }),
            observations: [obs0, obs1],
            difference_edges: [diffClosed]
          }
        });
        const closed = SoulRecallPassageResponseSchema.parse(closedRaw);
        const receipt = closed.task_delivery_receipt!;
        expect(receipt.scope_status).toBe("exhausted_under_contract");
        expect(receipt.conditional_on_extraction).toBe(true);
        expect(receipt.certificate_assumptions).toContain("closure_basis:complete_authorized_inventory");
        expect(receipt.certificate_assumptions).toContain("conditional_on_extraction:true");
        expect(receipt.semantic_status).toBe("certified_complete");
        expect(receipt.observed_count_bounds).toMatchObject({ min: 2, max: 2 });

        // open_corpus stays open over the exact same SQLite container
        const openRaw = await callSoulRecall(client, {
          ...capableRecallConsumerDeclaration(),
          query: "Session batch Ledger Vault",
          scope_class: "project",
          dimension: null,
          domain_tags: null,
          max_results: 4,
          response_view: "passage",
          task_evidence: {
            mode: "select",
            contract: makeContract({
              task_revision: "rev-closed-1",
              objective: { kind: "exact_count" },
              declared_scope: { domain_id: "fixed-audit", scope_kind: "open_corpus" },
              query_tokens: ["Session", "batch", "Ledger", "Vault"]
            }),
            observations: [obs0, obs1]
          }
        });
        const openParsed = SoulRecallPassageResponseSchema.parse(openRaw);
        expect(openParsed.task_delivery_receipt?.scope_status).toBe("open");

        // Explicit empty authorized_inventory_pins: [] on a nonempty container must fail closed -> open
        const emptyPinsRaw = await callSoulRecall(client, {
          ...capableRecallConsumerDeclaration(),
          query: "Session batch Ledger Vault",
          scope_class: "project",
          dimension: null,
          domain_tags: null,
          max_results: 4,
          response_view: "passage",
          task_evidence: {
            mode: "select",
            contract: makeContract({
              task_revision: "rev-closed-1",
              objective: { kind: "exact_count" },
              declared_scope: {
                domain_id: "fixed-audit",
                scope_kind: "frozen_authorized_subset",
                authorized_inventory_pins: []
              },
              query_tokens: ["Session", "batch", "Ledger", "Vault"]
            }),
            observations: [obs0, obs1],
            difference_edges: [diffClosed]
          }
        });
        const emptyPinsParsed = SoulRecallPassageResponseSchema.parse(emptyPinsRaw);
        expect(emptyPinsParsed.task_delivery_receipt?.scope_status).toBe("open");
      });
    });
  });

  it("Case 3: preserves overlapping-time maximal_alternatives ambiguity vs strict total-order singleton collapse", async () => {
    const s1Text = "Deployment mode during 2026-09-10..2026-09-15 is staging.";
    const s2Text = "Deployment mode during 2026-09-12..2026-09-18 is production.";
    const s3Text = "Deployment mode during 2026-09-16..2026-09-20 is production.";
    // Latest-state replay needs a verified source boundary for these sentence-final values.
    const sourceRepresentation = { kind: "original_body" } as const;
    await withIndexedSources([
      { id: "state-domain:s1", text: s1Text, vector: [1, 0, 0], sourceRepresentation },
      { id: "state-domain:s2", text: s2Text, vector: [0.95, 0.05, 0], sourceRepresentation },
      { id: "total-domain:t1", text: s1Text, vector: [1, 0, 0], sourceRepresentation },
      { id: "total-domain:t2", text: s3Text, vector: [0.95, 0.05, 0], sourceRepresentation }
    ], async (fixture) => {
      const targetS1 = fixture.targets.find((t) => t.source_id === "state-domain:s1")!;
      const targetS2 = fixture.targets.find((t) => t.source_id === "state-domain:s2")!;
      const targetT1 = fixture.targets.find((t) => t.source_id === "total-domain:t1")!;
      const targetT2 = fixture.targets.find((t) => t.source_id === "total-domain:t2")!;

      const oS1 = admitMeasureObservation({
        catalog: catalogForSubspans(exposureForTarget(targetS1, s1Text), ["staging", "2026-09-10..2026-09-15"]),
        observationId: "obs-staging", subspan: "staging", taskRevision: "rev-state-1", canonicalKey: "deploy-mode", stateValue: "staging",
        temporal: { kind: "interval", startIso: "2026-09-10T00:00:00Z", endIso: "2026-09-15T00:00:00Z", timeSubspan: "2026-09-10..2026-09-15" }
      });
      const oS2 = admitMeasureObservation({
        catalog: catalogForSubspans(exposureForTarget(targetS2, s2Text), ["production", "2026-09-12..2026-09-18"]),
        observationId: "obs-prod-overlap", subspan: "production", taskRevision: "rev-state-1", canonicalKey: "deploy-mode", stateValue: "production",
        temporal: { kind: "interval", startIso: "2026-09-12T00:00:00Z", endIso: "2026-09-18T00:00:00Z", timeSubspan: "2026-09-12..2026-09-18" }
      });
      const oT1 = admitMeasureObservation({
        catalog: catalogForSubspans(exposureForTarget(targetT1, s1Text), ["staging", "2026-09-10..2026-09-15"]),
        observationId: "obs-total-1", subspan: "staging", taskRevision: "rev-state-2", canonicalKey: "deploy-mode", stateValue: "staging",
        temporal: { kind: "interval", startIso: "2026-09-10T00:00:00Z", endIso: "2026-09-15T00:00:00Z", timeSubspan: "2026-09-10..2026-09-15" }
      });
      const oT2 = admitMeasureObservation({
        catalog: catalogForSubspans(exposureForTarget(targetT2, s3Text), ["production", "2026-09-16..2026-09-20"]),
        observationId: "obs-total-2", subspan: "production", taskRevision: "rev-state-2", canonicalKey: "deploy-mode", stateValue: "production",
        temporal: { kind: "interval", startIso: "2026-09-16T00:00:00Z", endIso: "2026-09-20T00:00:00Z", timeSubspan: "2026-09-16..2026-09-20" }
      });

      const workerClient = await fixture.openClient();
      await withMcpClient(fixture.database, workerClient, async (client, getLastErr) => {
        const ambiguousRaw = await callSoulRecall(client, {
          ...capableRecallConsumerDeclaration(),
          query: "Deployment mode staging production",
          scope_class: "project",
          dimension: null,
          domain_tags: null,
          max_results: 6,
          task_evidence: {
            mode: "select",
            contract: makeContract({
              task_revision: "rev-state-1",
              objective: { kind: "latest", as_of_iso: "2026-09-25T00:00:00Z" },
              declared_scope: { domain_id: "state-domain", scope_kind: "frozen_authorized_subset" },
              query_tokens: ["Deployment", "mode"]
            }),
            observations: [oS1, oS2]
          }
        }, getLastErr);
        const ambiguous = SoulMemorySearchResponseSchema.parse(ambiguousRaw);
        const synAmb = ambiguous.task_delivery_receipt?.evidence_synthesis?.intensive_state_resolutions[0];
        expect(synAmb?.status).toBe("ambiguous");
        expect(synAmb?.maximal_alternatives?.map((a) => a.value).sort()).toEqual(["production", "staging"]);
        expect(ambiguous.task_delivery_receipt?.semantic_status).toBe("partial_with_bounds");

        const totalRaw = await callSoulRecall(client, {
          ...capableRecallConsumerDeclaration(),
          query: "Deployment mode staging production",
          scope_class: "project",
          dimension: null,
          domain_tags: null,
          max_results: 6,
          task_evidence: {
            mode: "select",
            contract: makeContract({
              task_revision: "rev-state-2",
              objective: { kind: "latest", as_of_iso: "2026-09-25T00:00:00Z" },
              declared_scope: { domain_id: "total-domain", scope_kind: "frozen_authorized_subset" },
              query_tokens: ["Deployment", "mode"]
            }),
            observations: [oT1, oT2]
          }
        });
        const total = SoulMemorySearchResponseSchema.parse(totalRaw);
        const synTot = total.task_delivery_receipt?.evidence_synthesis?.intensive_state_resolutions[0];
        expect(synTot?.status).toBe("unique_observed");
        expect(synTot?.value).toBe("production");
        expect(total.task_delivery_receipt?.scope_status).toBe("exhausted_under_contract");
      });
    });
  });

  it("Case 4: resolves cross-turn split referent via bounded max_observation_steps on same snapshot and certifies joined witnesses", async () => {
    const turn0Text = "Harbor Labs archived the initial batch voucher.";
    const turn1Text = "Voucher batch date is 2026-09-14 with finalized count confirmation.";
    await withIndexedSources([
      { id: "host-session:split-conv:r0", text: turn0Text, eventTime: "2026-09-10T10:00:00Z", vector: [1, 0, 0] },
      { id: "host-session:split-conv:r1", text: turn1Text, eventTime: "2026-09-14T10:00:00Z", vector: [0, 1, 0], indexed: false }
    ], async (fixture) => {
      const target0 = fixture.targets.find((t) => t.source_id === "host-session:split-conv:r0")!;
      const allRecords = new SqliteFieldSourceRecordRepo(fixture.database, fieldContractSha256).listByWorkspace(WS);
      const target1Row = allRecords.find((r) => r.source_id === "host-session:split-conv:r1")!;
      const target1 = {
        target: {
          workspace_id: WS,
          root_kind: "source_record" as const,
          root_id: target1Row.record_id,
          source_version: target1Row.source_version,
          content_digest: target1Row.content_digest,
          evidence_object_id: null
        }
      };
      const insertMsg = fixture.database.connection.prepare(
        `INSERT INTO host_session_messages (workspace_id, container_key, message_id, position, container_scope, container_id, role, completeness, fidelity, host_reported_at, content_digest, run_id, producer, admitted_at, pending_body, round_index, round_root_id)
         VALUES (?, 'split-conv', ?, ?, 'session', 'split-conv', 'user', 'complete', 'original_bytes', ?, ?, 'run-split', 'test', ?, NULL, ?, ?)`
      );
      insertMsg.run(WS, "msg-split-0", 0, "2026-09-10T10:00:00Z", target0.target.content_digest, CLOCK, 0, target0.target.root_id);
      insertMsg.run(WS, "msg-split-1", 1, "2026-09-14T10:00:00Z", target1.target.content_digest, CLOCK, 1, target1.target.root_id);
      const insertRound = fixture.database.connection.prepare(
        `INSERT INTO host_session_rounds (workspace_id, container_key, round_index, root_id, state) VALUES (?, 'split-conv', ?, ?, 'done')`
      );
      insertRound.run(WS, 0, target0.target.root_id);
      insertRound.run(WS, 1, target1.target.root_id);

      const eventLogRepo = new SqliteEventLogRepo(fixture.database);
      const assertionService = new RelationAssertionService({
        repo: new SqliteRelationAssertionRepo(fixture.database),
        eventPublisher: new EventPublisher({
          eventLogRepo, runtimeNotifier: { notify: async () => undefined, notifyEntry: async () => undefined },
          runHotStateService: { apply: () => undefined }
        }),
        eventHistory: eventLogRepo
      });
      await materializeWorkspaceSessionStructuralRelations({
        database: fixture.database, assertionService, workspaceId: WS, admittedAt: CLOCK
      });

      const exp0 = exposureForTarget(target0, turn0Text);
      const exp1: SourceExposureDescriptor = {
        workspace_id: WS,
        root_id: target1.target.root_id,
        source_version: target1.target.source_version,
        content_digest: target1.target.content_digest,
        start_byte: 0,
        end_byte: Buffer.byteLength(turn1Text, "utf8"),
        text: turn1Text
      };
      const obs0 = admitMeasureObservation({
        catalog: catalogForSubspans(exp0, ["initial batch voucher"]),
        observationId: "obs-split-0", subspan: "initial batch voucher", taskRevision: "rev-split-1",
        canonicalKey: "batch-voucher", bindings: { entity: "batch-voucher" }, temporal: { kind: "undated" }
      });
      const obs1 = admitMeasureObservation({
        catalog: catalogForSubspans(exp1, ["Voucher batch date", "2026-09-14"]),
        observationId: "obs-split-1", subspan: "Voucher batch date", taskRevision: "rev-split-1",
        canonicalKey: "batch-voucher", bindings: { entity: "batch-voucher" },
        temporal: { kind: "interval", startIso: "2026-09-14T00:00:00Z", endIso: "2026-09-14T23:59:59Z", timeSubspan: "2026-09-14" }
      });

      const workerClient = await fixture.openClient();
      await withMcpClient(fixture.database, workerClient, async (client, getLastErr) => {
        const contract = makeContract({
          task_revision: "rev-split-1",
          objective: { kind: "exact_count" },
          declared_scope: { domain_id: "split-conv", scope_kind: "frozen_authorized_subset" },
          temporal_requirement: {
            kind: "within_window", start_iso: "2026-09-01T00:00:00Z", end_iso: "2026-09-30T23:59:59Z", interpretation_clock: CLOCK
          },
          query_tokens: ["Harbor", "Labs", "initial", "batch", "voucher"]
        });

        const zeroStepArgs = {
          ...capableRecallConsumerDeclaration(),
          query: "Harbor Labs initial batch voucher",
          scope_class: "project",
          dimension: null,
          domain_tags: null,
          max_results: 2,
          response_view: "passage",
          task_evidence: {
            mode: "select",
            contract,
            observations: [obs0],
            max_observation_steps: 0
          }
        };
        // Initial Page 1 nominates only 1 matching root even with max_results = 2 -> stops at budget_exhausted
        const zeroStepsRaw = await callSoulRecall(client, zeroStepArgs, getLastErr);
        const zeroSteps = SoulRecallPassageResponseSchema.parse(zeroStepsRaw);
        expect(zeroSteps.items).toHaveLength(1);
        expect(zeroSteps.task_delivery_receipt?.execution_status).toBe("budget_exhausted");
        expect(zeroSteps.task_delivery_receipt?.execution_stop_reason).toBe("budget_exhausted");

        // Requesting max_results = 1 strictly honors the page slot ceiling even with max_observation_steps = 3
        const cappedOneRaw = await callSoulRecall(client, {
          ...zeroStepArgs,
          max_results: 1,
          task_evidence: { ...zeroStepArgs.task_evidence, max_observation_steps: 3 }
        }, getLastErr);
        const cappedOne = SoulRecallPassageResponseSchema.parse(cappedOneRaw);
        expect(cappedOne.items.length).toBeLessThanOrEqual(1);
        expect(cappedOne.task_delivery_receipt?.resource_vector.delivered_slot_count).toBeLessThanOrEqual(1);

        // With max_results = 2 and max_observation_steps = 3: bounded step discovers r1, repacks within page_budget, and aligns delivery handles
        const multiStepRaw = await callSoulRecall(client, {
          ...zeroStepArgs,
          max_results: 2,
          task_evidence: { ...zeroStepArgs.task_evidence, max_observation_steps: 3 }
        }, getLastErr);
        const multiStep = SoulRecallPassageResponseSchema.parse(multiStepRaw);
        const receipt = multiStep.task_delivery_receipt!;
        expect(multiStep.items).toHaveLength(2);
        expect(receipt.resource_vector.open_actions_taken).toBeGreaterThanOrEqual(1);
        expect(receipt.resource_vector.work_units_spent).toBeGreaterThan(
          zeroSteps.task_delivery_receipt!.resource_vector.work_units_spent
        );
        expect(receipt.scope_status).toBe("exhausted_under_contract");

        // Post-repack delivery_id + newly acquired label open cleanly via soul.open_pointer
        const secondItem = multiStep.items[1]!;
        if (secondItem.kind !== "source_passage" || secondItem.label === undefined) {
          throw new Error("Expected second repacked item to carry source_passage label");
        }
        const openResult = await client.callTool({
          name: "soul.open_pointer",
          arguments: { delivery_id: multiStep.delivery_id, label: secondItem.label }
        });
        expect(openResult.isError).toBeUndefined();
        const opened = SoulOpenPointerResponseSchema.parse((openResult.structuredContent as { output: unknown }).output);
        expect(opened.content.content).toContain("Voucher batch date");

        // Submitting joined observations [obs0, obs1] across r0+r1 pre-hydrates r1 and certifies the joined split referent
        const certifiedRaw = await callSoulRecall(client, {
          ...zeroStepArgs,
          max_results: 2,
          task_evidence: {
            mode: "select",
            contract,
            observations: [obs0, obs1],
            equality_edges: [{
              edge_id: "eq-split-voucher", left_observation_id: obs0.observation_id, right_observation_id: obs1.observation_id,
              supporting_spans: [obs0.mention_span, obs1.mention_span], epistemic_status: "structural_exact"
            }],
            max_observation_steps: 0
          }
        }, getLastErr);
        const certified = SoulRecallPassageResponseSchema.parse(certifiedRaw);
        const certifiedReceipt = certified.task_delivery_receipt!;
        expect(certified.items).toHaveLength(2);
        expect(certifiedReceipt.dropped_or_stale_observation_ids).toEqual([]);
        expect(certifiedReceipt.recoverable_observation_ids).toEqual(["obs-split-0", "obs-split-1"]);
        expect(certifiedReceipt.observed_count_bounds).toMatchObject({ min: 1, max: 1 });
        expect(certifiedReceipt.scope_status).toBe("exhausted_under_contract");
        expect(certifiedReceipt.semantic_status).toBe("certified_complete");

        // Evicting Page-1 in-field r0 in favor of out-of-field r1 under max_results=1 keeps Page-2 continuation valid and delivers evicted r0
        const evictPage1Raw = await callSoulRecall(client, {
          ...capableRecallConsumerDeclaration(),
          query: "Harbor Labs initial batch voucher",
          scope_class: "project",
          dimension: null,
          domain_tags: null,
          max_results: 1,
          task_evidence: {
            mode: "select",
            contract: makeContract({
              task_revision: "rev-split-1",
              objective: { kind: "exact_count" },
              declared_scope: { domain_id: "split-conv", scope_kind: "open_corpus" },
              query_tokens: ["Harbor", "Labs", "Voucher", "batch", "date"]
            }),
            observations: [obs1],
            max_observation_steps: 3
          }
        }, getLastErr);
        const evictPage1 = SoulMemorySearchResponseSchema.parse(evictPage1Raw);
        expect(evictPage1.results).toHaveLength(1);
        expect(evictPage1.results[0]?.content_preview).toContain("Voucher batch date");
        expect(evictPage1.index?.continuation).not.toBeNull();

        const resumedPage2Raw = await callSoulRecall(client, {
          ...capableRecallConsumerDeclaration(),
          query: "Harbor Labs initial batch voucher",
          scope_class: "project",
          dimension: null,
          domain_tags: null,
          max_results: 1,
          continuation: evictPage1.index!.continuation
        }, getLastErr);
        const resumedPage2 = SoulMemorySearchResponseSchema.parse(resumedPage2Raw);
        expect(resumedPage2.index?.completeness.logical_index).not.toBe("invalidated");
        expect(resumedPage2.results).toHaveLength(1);
        expect(resumedPage2.results[0]?.content_preview).toContain("Harbor Labs archived");
      });
    });
  }, 30_000);

  it("Case 5: achieves algebraic parity across ZH / JA / ES / EN UTF-8 source records through real MCP soul.recall", async () => {
    const cases = [
      { lang: "zh", q: "项目支出预算", t1: "项目基础支出 30 欧元。编号 alpha-zh。", t2: "项目额外支出 20 欧元。编号 beta-zh。", s1: "30 欧元", s2: "20 欧元" },
      { lang: "ja", q: "プロジェクト支出予算", t1: "プロジェクト基本支出 30 ユーロ。番号 alpha-ja。", t2: "プロジェクト追加支出 20 ユーロ。番号 beta-ja。", s1: "30 ユーロ", s2: "20 ユーロ" },
      { lang: "es", q: "presupuesto proyecto", t1: "Gasto base del proyecto 30 euros. Código alpha-es.", t2: "Gasto adicional del proyecto 20 euros. Código beta-es.", s1: "30 euros", s2: "20 euros" },
      { lang: "en", q: "project budget spend", t1: "Base project spend 30 euros. Code alpha-en.", t2: "Extra project spend 20 euros. Code beta-en.", s1: "30 euros", s2: "20 euros" }
    ] as const;

    const receiptsByLang: Array<NonNullable<ReturnType<typeof SoulRecallPassageResponseSchema.parse>["task_delivery_receipt"]>> = [];
    for (const c of cases) {
      await withIndexedSources([
        { id: `poly-${c.lang}:1`, text: c.t1, vector: [1, 0, 0] },
        { id: `poly-${c.lang}:2`, text: c.t2, vector: [0.95, 0.05, 0] }
      ], async (fixture) => {
        const target1 = fixture.targets.find((t) => t.source_id === `poly-${c.lang}:1`)!;
        const target2 = fixture.targets.find((t) => t.source_id === `poly-${c.lang}:2`)!;
        const obs1 = admitMeasureObservation({
          catalog: catalogForSubspans(exposureForTarget(target1, c.t1), [c.s1]),
          observationId: `obs-${c.lang}-1`, subspan: c.s1, taskRevision: "rev-poly-1",
          canonicalKey: "spend-base", bindings: { entity: "spend-base" }, measureValue: 30, measureUnit: "EUR"
        });
        const obs2 = admitMeasureObservation({
          catalog: catalogForSubspans(exposureForTarget(target2, c.t2), [c.s2]),
          observationId: `obs-${c.lang}-2`, subspan: c.s2, taskRevision: "rev-poly-1",
          canonicalKey: "spend-extra", bindings: { entity: "spend-extra" }, measureValue: 20, measureUnit: "EUR"
        });
        const workerClient = await fixture.openClient();
        await withMcpClient(fixture.database, workerClient, async (client) => {
          const raw = await callSoulRecall(client, {
            ...capableRecallConsumerDeclaration(),
            query: c.q,
            scope_class: "project",
            dimension: null,
            domain_tags: null,
            max_results: 4,
            response_view: "passage",
            task_evidence: {
              mode: "select",
              contract: makeContract({
                task_revision: "rev-poly-1",
                objective: { kind: "exact_count" },
                declared_scope: { domain_id: `poly-${c.lang}`, scope_kind: "frozen_authorized_subset" },
                query_tokens: c.q.split(/\s+/u)
              }),
              observations: [obs1, obs2],
              difference_edges: [{
                edge_id: `diff-${c.lang}`, left_observation_id: obs1.observation_id, right_observation_id: obs2.observation_id,
                supporting_spans: [obs1.mention_span, obs2.mention_span], epistemic_status: "structural_exact"
              }]
            }
          });
          const parsed = SoulRecallPassageResponseSchema.parse(raw);
          expect(parsed.task_delivery_receipt).toBeDefined();
          receiptsByLang.push(parsed.task_delivery_receipt!);
        });
      });
    }

    const baseline = receiptsByLang[0]!;
    expect(baseline.semantic_status).toBe("certified_complete");
    expect(baseline.scope_status).toBe("exhausted_under_contract");
    expect(baseline.observed_count_bounds).toMatchObject({ min: 2, max: 2, bound_status: "exact_chromatic", feasible_counts: [2] });
    expect(baseline.evidence_synthesis?.extensive_sums[0]?.total).toBe(50);
    for (const r of receiptsByLang.slice(1)) {
      expect(r.semantic_status).toBe(baseline.semantic_status);
      expect(r.scope_status).toBe(baseline.scope_status);
      expect(r.observed_count_bounds.min).toBe(baseline.observed_count_bounds.min);
      expect(r.observed_count_bounds.max).toBe(baseline.observed_count_bounds.max);
      expect(r.observed_count_bounds.feasible_counts).toEqual(baseline.observed_count_bounds.feasible_counts);
      expect(r.task_answer_bounds).toEqual(baseline.task_answer_bounds);
      expect(r.evidence_synthesis?.extensive_sums.map((s) => s.total)).toEqual(
        baseline.evidence_synthesis?.extensive_sums.map((s) => s.total)
      );
      expect(r.evidence_synthesis?.extensive_sums[0]?.lower_bound).toBe(50);
      expect(r.evidence_synthesis?.extensive_sums[0]?.upper_bound).toBe(50);
    }
  }, 30_000);

  it("Case 6: accounts for serialized task_delivery_receipt and rendered footer within passage max_encoded_bytes", async () => {
    const t1Text = `Anchor project spend is 45 EUR for final passage framing check.`;
    await withIndexedSources([{ id: "src-budget-1", text: t1Text, vector: [1, 0, 0] }], async (fixture) => {
      const target1 = fixture.targets.find((t) => t.source_id === "src-budget-1")!;
      const exp1 = exposureForTarget(target1, t1Text);
      const obs1 = admitMeasureObservation({
        catalog: catalogForSubspans(exp1, ["45 EUR"]),
        observationId: "obs-budget-1", subspan: "45 EUR", taskRevision: "rev-budget-1",
        canonicalKey: "budget-anchor", measureValue: 45, measureUnit: "EUR"
      });
      const workerClient = await fixture.openClient();
      await withMcpClient(fixture.database, workerClient, async (client, getLastErr) => {
        const raw = await callSoulRecall(client, {
          ...capableRecallConsumerDeclaration(),
          query: "Anchor project spend 45 EUR",
          scope_class: "project",
          dimension: null,
          domain_tags: null,
          max_results: 2,
          response_view: "passage",
          task_evidence: {
            mode: "select",
            contract: makeContract({
              task_revision: "rev-budget-1",
              objective: { kind: "exact_count" },
              declared_scope: { domain_id: "budget-domain", scope_kind: "open_corpus" },
              query_tokens: ["Anchor", "project", "spend"]
            }),
            observations: [obs1]
          }
        }, getLastErr);
        const parsed = SoulRecallPassageResponseSchema.parse(raw);
        const receipt = parsed.task_delivery_receipt!;
        const serializedBytes = Buffer.byteLength(JSON.stringify(parsed), "utf8");
        const renderedBytes = Buffer.byteLength(renderPassageRecallText(parsed), "utf8");
        expect(receipt.within_wire_budget).toBe(true);
        expect(receipt.resource_vector.wire_bytes).toBe(serializedBytes);
        expect(serializedBytes).toBeLessThanOrEqual(receipt.resource_vector.max_encoded_bytes);
        expect(renderedBytes).toBeLessThanOrEqual(receipt.resource_vector.max_encoded_bytes);

        // Multi-step observation repack also checks attached receipt + rendered passage envelope and rolls back if tight max_encoded_bytes would overflow
        const steppedRaw = await callSoulRecall(client, {
          ...capableRecallConsumerDeclaration(),
          query: "Anchor project spend 45 EUR",
          scope_class: "project",
          dimension: null,
          domain_tags: null,
          max_results: 2,
          response_view: "passage",
          task_evidence: {
            mode: "select",
            contract: makeContract({
              task_revision: "rev-budget-2",
              objective: { kind: "exact_count" },
              declared_scope: { domain_id: "budget-domain", scope_kind: "open_corpus" },
              query_tokens: ["Anchor", "project", "spend", "unopened_token"]
            }),
            observations: [obs1],
            max_observation_steps: 2
          }
        }, getLastErr);
        const steppedParsed = SoulRecallPassageResponseSchema.parse(steppedRaw);
        const steppedBytes = Buffer.byteLength(JSON.stringify(steppedParsed), "utf8");
        expect(steppedParsed.task_delivery_receipt!.within_wire_budget).toBe(true);
        expect(steppedParsed.task_delivery_receipt!.resource_vector.wire_bytes).toBe(steppedBytes);

        // Full and compact views also attach wire-budget-reconciled receipts
        for (const view of ["full", "compact"] as const) {
          const viewRaw = await callSoulRecall(client, {
            ...capableRecallConsumerDeclaration(),
            query: "Anchor project spend 45 EUR",
            scope_class: "project",
            dimension: null,
            domain_tags: null,
            max_results: 2,
            response_view: view,
            task_evidence: {
              mode: "select",
              contract: makeContract({
                task_revision: `rev-budget-${view}`,
                objective: { kind: "exact_count" },
                declared_scope: { domain_id: "budget-domain", scope_kind: "open_corpus" },
                query_tokens: ["Anchor", "project", "spend"]
              }),
              observations: [obs1]
            }
          }, getLastErr);
          const viewParsed = view === "compact"
            ? SoulMemorySearchCompactResponseSchema.parse(viewRaw)
            : SoulMemorySearchResponseSchema.parse(viewRaw);
          const viewBytes = Buffer.byteLength(JSON.stringify(viewParsed), "utf8");
          expect(viewParsed.task_delivery_receipt!.within_wire_budget).toBe(true);
          expect(viewParsed.task_delivery_receipt!.resource_vector.wire_bytes).toBe(viewBytes);
        }

        // Oversized full and compact final receipt envelopes refuse BEFORE acknowledging or recording delivery
        for (const view of ["full", "compact"] as const) {
          const tightDeps = createDeps();
          const recordDeliverySpy = vi.spyOn(tightDeps.trustStateRecorder, "recordDelivery");
          let acknowledgeCalls = 0;
          let discardCalls = 0;
          const realRecallService = new RecallService({
            ...createDependencies().dependencies,
            now: () => CLOCK,
            readSnapshot: workerClient.readSnapshot,
            conditionalFieldPort: workerClient.conditionalFieldPort,
            activeConstraintsPort: workerClient.activeConstraintsPort
          });
          const tightHandler = createMcpMemoryToolHandler({
            ...tightDeps,
            now: () => CLOCK,
            fieldSource: new SqliteSourceRootRecallReader(
              new SqliteFieldSourceRecordRepo(fixture.database, fieldContractSha256),
              new SqliteEvidenceCapsuleRepo(fixture.database),
              new SqliteRelationRecallReader(fixture.database)
            ),
            recallService: {
              recall: async (recallParams) => {
                const res = await realRecallService.recall(recallParams);
                const origDiscard = res.discard_delivery;
                return {
                  ...res,
                  acknowledge_delivery: async () => { acknowledgeCalls += 1; },
                  discard_delivery: async () => { discardCalls += 1; await origDiscard?.(); },
                  execution_receipt: res.execution_receipt === undefined ? undefined : {
                    ...res.execution_receipt,
                    compile_input: {
                      ...res.execution_receipt.compile_input,
                      view: {
                        ...res.execution_receipt.compile_input.view!,
                        delivery_budget: { max_total_tokens: 4096, max_encoded_bytes: 256 }
                      }
                    }
                  }
                };
              }
            }
          });
          const cToS = new PassThrough();
          const sToC = new PassThrough();
          const tightServer = await runAlayaMcpStdioServer({
            memoryToolHandler: tightHandler,
            contextProvider: () => ({ workspaceId: WS, runId: null, agentTarget: "codex", sessionId: "tight-envelope-boundary" }),
            stdin: cToS,
            stdout: sToC
          });
          const tightClient = new Client({ name: "tight-envelope-client", version: "1.0.0" }, { capabilities: {} });
          await tightClient.connect(new PipeClientTransport(sToC, cToS));
          try {
            const tightRes = await tightClient.callTool({
              name: "soul.recall",
              arguments: {
                ...capableRecallConsumerDeclaration(),
                query: "Anchor project spend 45 EUR",
                scope_class: "project",
                dimension: null,
                domain_tags: null,
                max_results: 2,
                response_view: view,
                task_evidence: {
                  mode: "select",
                  contract: makeContract({
                    task_revision: `rev-overflow-${view}`,
                    objective: { kind: "exact_count" },
                    declared_scope: { domain_id: "budget-domain", scope_kind: "open_corpus" }
                  }),
                  observations: [obs1]
                }
              }
            });
            expect(tightRes.isError).toBe(true);
            const errBody = JSON.parse((tightRes.content as { text: string }[])[0]!.text) as { ok: boolean; error?: { code?: string } };
            expect(errBody).toMatchObject({ ok: false, error: { code: "CONFLICT" } });
          } finally {
            await tightClient.close();
            await tightServer.close();
          }
          expect(acknowledgeCalls).toBe(0);
          expect(recordDeliverySpy).not.toHaveBeenCalled();
          expect(discardCalls).toBe(1);
        }
      });
    });
  }, 30_000);
});
