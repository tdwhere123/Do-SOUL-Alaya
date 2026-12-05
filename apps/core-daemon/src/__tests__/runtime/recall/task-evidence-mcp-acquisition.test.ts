import { describe, expect, it, vi } from "vitest";
import { admitMeasureObservation, callSoulRecall, catalogForSubspans, exposureForTarget,
  makeContract, withMcpClient } from "./task-evidence-mcp.test-support.js";
import { SoulMemorySearchResponseSchema, SoulOpenPointerResponseSchema, SoulRecallPassageResponseSchema,
  type SourceExposureDescriptor } from "@do-soul/alaya-protocol";
import { RecallService, capableRecallConsumerDeclaration, computeExposureSlicePin } from "@do-soul/alaya-core";
import { SqliteSourceRootRecallReader } from "@do-soul/alaya-storage";
import { CLOCK, WS, withIndexedSources } from "./source-semantic-index-acquisition.test-support.js";
import { linkFixtureSessionTurns } from "./task-evidence-session.test-support.js";

const discoveryRequest = {
  ...capableRecallConsumerDeclaration(), scope_class: "project", result_kind_view: "source_only",
  response_view: "passage", include_issued_spans: true, source_observed_at: CLOCK,
  task_evidence: { contract: { objective: { kind: "open_qa" } }, observation_proposals: [], max_observation_steps: 1 }
} as const;

function passageText(page: ReturnType<typeof SoulRecallPassageResponseSchema.parse>) {
  return page.items.flatMap((item) => item.kind === "source_passage" ? item.fragments.map(({ text }) => text) : []).join("\n");
}

describe("MCP task evidence acquisition over SQLite and stdio", () => {
  it("admits four ranked neighbors from a native byte window spanning four turns in each direction", async () => {
    const turns = Array.from({ length: 20 }, (_, index) => ({
      id: `host-session:window:r${index}`, text: index === 9 ? "User: What happened at the Tamarind observatory?"
        : index === 13 ? "User: At offset 4, the Tamarind observatory reopened."
          : index === 5 ? "User: At offset -4, the observatory started preparations."
          : `User: The witness at offset ${index - 9} confirms a detail.`,
      eventTime: "2026-09-14T10:00:00Z", vector: [1, 0, 0], ...(index === 9 ? {} : { indexed: false as const })
    }));
    await withIndexedSources(turns, async (fixture) => {
      await linkFixtureSessionTurns(fixture.database, "window", turns.map(({ id }) => id));
      await withMcpClient(fixture.database, await fixture.openClient(), async (client, lastError) => {
        const args = { ...discoveryRequest, query: "Tamarind observatory", max_results: 16 };
        const initial = SoulRecallPassageResponseSchema.parse(await callSoulRecall(client,
          { ...args, task_evidence: { ...args.task_evidence, max_observation_steps: 0 } }, lastError));
        expect(passageText(initial)).toContain("Tamarind observatory");
        expect(passageText(initial)).not.toContain("offset -4");
        const anchor = initial.items.find((item) => item.kind === "source_passage");
        if (anchor?.label === undefined) throw new Error("Missing pinned anchor");
        const anchorSlot = { delivery_id: initial.delivery_id, label: anchor.label };
        const discovered = SoulRecallPassageResponseSchema.parse(await callSoulRecall(client, args, lastError));
        expect(passageText(discovered)).toContain(turns[13]!.text);
        expect(passageText(discovered)).not.toMatch(/offset -?[5-9]\b/u);
        expect(discovered.task_delivery_receipt).toMatchObject({ candidate_count: 5, resource_vector: { open_actions_taken: 1 } });
        const opened = await client.callTool({ name: "soul.open_pointer", arguments: { ...anchorSlot, adjacent_turns: 2 } });
        expect(opened.isError).toBeUndefined();
        const aroundAnchor = SoulOpenPointerResponseSchema.parse((opened.structuredContent as { output: unknown }).output);
        const knownTurns = aroundAnchor.adjacent_context?.flatMap(({ target, span }) => {
          if (target?.kind !== "source_evidence" || span === undefined) return [];
          const { root_kind, root_id, source_version, content_digest, evidence_object_id } = target;
          return [{ source_target: { root_kind, root_id, source_version, content_digest, evidence_object_id },
            exposure_start_byte: span.content_start, exposure_end_byte: span.content_end }];
        }) ?? [];
        expect(knownTurns).toHaveLength(4);
        const fullWindow = await client.callTool({ name: "soul.open_pointer", arguments: {
          ...anchorSlot, adjacent_window: "byte_budget", byte_budget: 1_536
        } });
        expect(fullWindow.isError).toBeUndefined();
        const full = SoulOpenPointerResponseSchema.parse((fullWindow.structuredContent as { output: unknown }).output);
        expect(full.adjacent_context).toHaveLength(19);
        const page = SoulRecallPassageResponseSchema.parse(await callSoulRecall(client, {
          ...args, task_evidence: { ...args.task_evidence, caller_coverage: [anchorSlot, ...knownTurns] }
        }, lastError));
        expect(passageText(page)).toContain("offset -4");
        expect(passageText(page)).toContain("offset 4");
        expect(passageText(page)).not.toMatch(/offset -?[12]\b/u);
        expect(page.task_delivery_receipt).toMatchObject({ within_wire_budget: true, recoverable_observation_ids: [],
          resource_vector: { open_actions_taken: 1 } });
        expect(page.task_delivery_receipt!.resource_vector.native_bytes_read)
          .toBeGreaterThan(initial.task_delivery_receipt!.resource_vector.native_bytes_read);
      });
    });
  }, 30_000);

  it("skips a verified covered directory opening within the source cap without reopening it during binding", async () => {
    const sources = [
      { id: "host-session:atlas-seed:r0", text: "User: The Tamarind atlas collection begins here.", vector: [1, 0, 0] },
      { id: "host-session:atlas-copper:r0", text: "User: The Tamarind atlas copper edition contains a new diagram.", vector: [0, 1, 0] },
      { id: "host-session:atlas-paper:r0", text: "User: The Tamarind atlas paper edition contains a separate map.", vector: [0, 1, 0] }
    ];
    await withIndexedSources(sources, async (fixture) => {
      for (const source of sources) {
        await linkFixtureSessionTurns(fixture.database, source.id, [source.id]);
      }
      let session = "coverage-reader";
      await withMcpClient(fixture.database, await fixture.openClient(), async (client, lastError) => {
        const args = { ...discoveryRequest, query: "Tamarind atlas copper edition", max_results: 2,
          task_evidence: { ...discoveryRequest.task_evidence, max_source_bytes: 1_024 } };
        const request = async (caller_coverage?: readonly Record<string, unknown>[]) => SoulRecallPassageResponseSchema.parse(
          await callSoulRecall(client, { ...args, task_evidence: { ...args.task_evidence, caller_coverage } }, lastError));
        const initial = SoulRecallPassageResponseSchema.parse(await callSoulRecall(client,
          { ...args, task_evidence: { ...args.task_evidence, max_observation_steps: 0 } }, lastError));
        const first = initial.task_delivery_receipt?.next_actions?.find(({ legal_action }) => legal_action.kind === "open_directory_entry");
        expect(first?.legal_action).toMatchObject({ kind: "open_directory_entry" });
        if (first?.legal_action.kind !== "open_directory_entry") throw new Error("Missing directory action");
        const slot = { delivery_id: initial.delivery_id, label: first.legal_action.label };
        const daemonSourceRead = vi.spyOn(SqliteSourceRootRecallReader.prototype, "openCurrentSourceTarget");
        const opened = await client.callTool({ name: "soul.open_pointer", arguments: { ...slot, include_issued_spans: true } });
        expect(opened.isError).toBeUndefined();
        expect(daemonSourceRead).toHaveBeenCalled();
        const body = SoulOpenPointerResponseSchema.parse((opened.structuredContent as { output: unknown }).output);
        expect(body.target?.kind).toBe("source_evidence");
        if (body.target?.kind !== "source_evidence" || body.content.span === undefined) throw new Error("Missing pinned slice");
        const { root_id, root_kind, source_version, content_digest, evidence_object_id } = body.target;
        const { content_start, content_end } = body.content.span;
        const interval = { workspace_id: WS, root_id, source_version, content_digest, start_byte: content_start, end_byte: content_end };
        const handle = { ...slot, exposure_span_id: `sp_${computeExposureSlicePin(interval)}_S1`,
          exposure_start_byte: content_start, exposure_end_byte: content_end };
        const control = passageText(await request());
        expect(control).toContain(body.content.content!);
        daemonSourceRead.mockClear();
        const coreRecall = vi.spyOn(RecallService.prototype, "recall");
        const discovered = await request([handle]);
        expect(daemonSourceRead).not.toHaveBeenCalled();
        expect(coreRecall).toHaveBeenLastCalledWith(expect.objectContaining({
          proposal_admission_cost: expect.objectContaining({ native_bytes: 0 }),
          task_evidence: expect.objectContaining({ caller_coverage: [interval], max_source_bytes: 1_024 })
        }));
        expect(discovered.task_delivery_receipt?.resource_vector).toMatchObject({
          max_total_tokens: 1_024, open_actions_taken: 1
        });
        expect(passageText(discovered)).not.toContain(body.content.content!);
        expect(passageText(discovered)).toContain(body.content.content!.includes("copper") ? "separate map" : "new diagram");
        const { delivery_id: _delivery, label: _label, ...coordinates } = handle;
        const wrongVersion = { ...coordinates, source_target: { root_id, root_kind, source_version: "old", content_digest, evidence_object_id } };
        for (const invalid of [
          { ...handle, delivery_id: "expired-delivery" },
          { ...handle, exposure_span_id: "sp_0000000000000000_S1" },
          wrongVersion
        ]) expect(passageText(await request([invalid]))).toContain(body.content.content!);
        session = "different-reader";
        expect(passageText(await request([handle]))).toContain(body.content.content!);
      }, undefined, () => session);
    });
  }, 30_000);

  it("Case 4: resolves cross-turn split referent via bounded max_observation_steps on same snapshot and certifies joined witnesses", async () => {
    const turn0Text = "Harbor Labs archived the initial batch voucher.";
    const turn1Text = "Voucher batch date is 2026-09-14 with finalized count confirmation.";
    await withIndexedSources([
      { id: "host-session:split-conv:r0", text: turn0Text, eventTime: "2026-09-10T10:00:00Z", vector: [1, 0, 0] },
      { id: "host-session:split-conv:r1", text: turn1Text, eventTime: "2026-09-14T10:00:00Z", vector: [0, 1, 0], indexed: false }
    ], async (fixture) => {
      const target0 = fixture.targets.find((t) => t.source_id === "host-session:split-conv:r0")!;
      const [, target1Row] = await linkFixtureSessionTurns(fixture.database, "split-conv", [
        "host-session:split-conv:r0", "host-session:split-conv:r1"
      ]);
      const target1 = {
        target: {
          workspace_id: WS,
          root_kind: "source_record" as const,
          root_id: target1Row!.record_id,
          source_version: target1Row!.source_version,
          content_digest: target1Row!.content_digest,
          evidence_object_id: null
        }
      };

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

});
