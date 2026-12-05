import { describe, expect, it } from "vitest";
import { admitMeasureObservation, callSoulRecall, catalogForSubspans, exposureForTarget,
  makeContract, withMcpClient } from "./task-evidence-mcp.test-support.js";
import { SoulMemorySearchResponseSchema, SoulRecallPassageResponseSchema } from "@do-soul/alaya-protocol";
import { capableRecallConsumerDeclaration } from "@do-soul/alaya-core";
import { WS, withIndexedSources } from "./source-semantic-index-acquisition.test-support.js";

describe("MCP task evidence synthesis over SQLite and stdio", () => {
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
        const firstKey = `alpha-${c.lang}`, secondKey = `beta-${c.lang}`;
        const obs1 = admitMeasureObservation({
          catalog: catalogForSubspans(exposureForTarget(target1, c.t1), [c.s1]),
          observationId: `obs-${c.lang}-1`, subspan: c.s1, taskRevision: "rev-poly-1",
          canonicalKey: firstKey, bindings: { entity: firstKey }, measureValue: 30, measureUnit: c.s1.slice(3)
        });
        const obs2 = admitMeasureObservation({
          catalog: catalogForSubspans(exposureForTarget(target2, c.t2), [c.s2]),
          observationId: `obs-${c.lang}-2`, subspan: c.s2, taskRevision: "rev-poly-1",
          canonicalKey: secondKey, bindings: { entity: secondKey }, measureValue: 20, measureUnit: c.s2.slice(3)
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

});
