import { PassThrough } from "node:stream";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { describe, expect, it, vi } from "vitest";
import { PipeClientTransport, admitMeasureObservation, callSoulRecall, catalogForSubspans, exposureForTarget,
  makeContract, withMcpClient } from "./task-evidence-mcp.test-support.js";
import { SoulMemorySearchCompactResponseSchema, SoulMemorySearchRequestSchema, SoulMemorySearchResponseSchema,
  SoulRecallPassageResponseSchema, renderPassageRecallText } from "@do-soul/alaya-protocol";
import { RecallService, capableRecallConsumerDeclaration, fieldContractSha256 } from "@do-soul/alaya-core";
import { SqliteEvidenceCapsuleRepo, SqliteFieldSourceRecordRepo, SqliteRelationRecallReader, SqliteSourceRootRecallReader } from "@do-soul/alaya-storage";
import { createMcpMemoryToolHandler } from "../../../mcp-memory/tool/tool-handler.js";
import { runAlayaMcpStdioServer } from "../../../mcp/server/mcp-server.js";
import { createDependencies } from "../../../../../../packages/core/src/__tests__/recall/recall-service-test-fixtures.js";
import { createDeps } from "../../mcp-memory/tool/mcp-memory-tool-handler-fixture.js";
import { CLOCK, WS, withIndexedSources } from "./source-semantic-index-acquisition.test-support.js";

describe("MCP task evidence delivery over SQLite and stdio", () => {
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
      // The smallest delivery must witness both lexical boundaries of the quantity.
      const cat2 = catalogForSubspans(exp2, [" 80 EUR "]);
      const obs1 = admitMeasureObservation({
        catalog: cat1, observationId: "obs-alpha", subspan: "120 EUR", taskRevision: "rev-boundary-1",
        canonicalKey: "120-eur", bindings: { entity: "120-eur" }, measureValue: 120, measureUnit: "EUR"
      });
      const obs2 = admitMeasureObservation({
        catalog: cat2, observationId: "obs-beta", subspan: " 80 EUR ", taskRevision: "rev-boundary-1",
        canonicalKey: "80-eur", bindings: { entity: "80-eur" }, measureValue: 80, measureUnit: "EUR"
      });
      const obs1Untyped = admitMeasureObservation({
        catalog: cat1, observationId: "obs-alpha-untyped", subspan: "120 EUR", taskRevision: "rev-boundary-1",
        canonicalKey: "120-eur", measureValue: 120, measureUnit: "EUR"
      });
      const obs2Untyped = admitMeasureObservation({
        catalog: cat2, observationId: "obs-beta-untyped", subspan: " 80 EUR ", taskRevision: "rev-boundary-1",
        canonicalKey: "80-eur", measureValue: 80, measureUnit: "EUR"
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
