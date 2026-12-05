import { afterEach, describe, expect, it, vi } from "vitest";
import { InformationIndexSchema, MemoryDimension, SoulMemorySearchRequestSchema, type InformationIndex, type QueryProgram } from "@do-soul/alaya-protocol";
import { capableRecallConsumerDeclaration, RecallService, type ObserverReaders } from "@do-soul/alaya-core";
import type { StorageDatabase } from "@do-soul/alaya-storage";
import { createRecallHandler } from "../../../../mcp-memory/recall/recall-usage-handlers.js";
import { createDependencies } from "../../../../../../../packages/core/src/__tests__/recall/recall-service-test-fixtures.js";
import { openBoundSlice, plantDeployment, readersFor, runRecall, observeProgram, indexFromObserved, stamp } from "../../../../../../../packages/core/src/__tests__/recall/conditional-field-oracle/bound-producer.js";
import { MEM, NOW, WS } from "../../../../../../../packages/core/src/__tests__/recall/conditional-field/vertical/source-slice.js";
import { defaultBudget, INTERPRETATION_CLOCK, YESTERDAY_INSTANT, SNAPSHOT_ID } from "../../../../../../../packages/core/src/__tests__/recall/conditional-field/reference/deployment.fixture.js";
import { compileConditionalFieldQuery } from "../../../../../../../packages/core/src/recall/conditional-field/query/compile-query.js";

import { deploymentProposal, deploymentClaimDemands } from "../../../../../../../packages/core/src/__tests__/recall/conditional-field/reference/deployment-proposal.fixture.js";
import { YESTERDAY_END, YESTERDAY_START } from "../../../../../../../packages/core/src/__tests__/recall/conditional-field/reference/deployment.fixture.js";

function residualDeploymentProposal(query: string) {
  const base = deploymentProposal(query);
  const program = base.program!;
  if (program.kind !== "alternative") return base;
  return {
    ...base,
    program: {
      ...program,
      options: [
        ...program.options,
        {
          schema_version: 1 as const,
          kind: "relation" as const,
          relation_kind: "config_via_log",
          source_variable: "r",
          target_variable: "c",
          guard: {
            schema_version: 1 as const,
            kind: "interval_relation" as const,
            variable: "r",
            time_scope: "anchor" as const,
            interval: { start: YESTERDAY_START, end: YESTERDAY_END, time_domain: "calendar_day" },
            predicate_name: "source.role.v1",
            entity_id: "user"
          },
          facet_mode: "same_path" as const,
          threshold_milligrades: 0
        }
      ]
    }
  };
}

const databases = new Set<StorageDatabase>();
const COMPLETE_FINALIZATION_RESERVE = 512;
afterEach(() => { for (const database of databases) database.close(); databases.clear(); });
async function planted() {
  const slice = await openBoundSlice((database) => databases.add(database));
  await plantDeployment(slice);
  return slice;
}
function session(slice: Awaited<ReturnType<typeof planted>>, readers: ObserverReaders = readersFor(slice),
  clock = INTERPRETATION_CLOCK) {
  const { dependencies } = createDependencies();
  const service = new RecallService({ ...dependencies,
    now: () => clock, observerReaders: readers });
  const handler = createRecallHandler({ deps: { recallService: {
    recall: (params: Parameters<RecallService["recall"]>[0]) => service.recall({
      ...capableRecallConsumerDeclaration(),
      ...params, budget: defaultBudget({
        page_budget: params.policyOverride?.fine_assessment.budgets.max_entries ?? 30,
        finalization_reserve: COMPLETE_FINALIZATION_RESERVE
      })
    } as Parameters<RecallService["recall"]>[0])
  },
    trustStateRecorder: { recordDelivery: vi.fn(async (input) => ({ ...input, audit_event_id: "event1" })),
      recordUsage: vi.fn(async (input) => ({ ...input, audit_event_id: "event2" })), findDeliveryById: vi.fn(async () => null) },
    memoryService: { findByIdScoped: async () => null } }, now: () => clock,
    warn: () => undefined, generateId: () => "00000000-0000-4000-8000-000000000001" });
  return async (width = 800, continuation?: InformationIndex["continuation"]) => {
    const result = await handler(SoulMemorySearchRequestSchema.parse({ query: "yesterday failed deployment", scope_class: null, dimension: null,
      interpretation_proposal: residualDeploymentProposal("yesterday failed deployment"), claim_demands: deploymentClaimDemands,
      domain_tags: null, max_results: width,
      protocol_version: 1, supports_source_evidence: true, supports_product_updates: true,
      supported_result_kinds: ["memory_entry", "source_evidence"],
      ...(continuation == null ? {} : { continuation }) }),
    { workspaceId: WS, runId: null, agentTarget: "codex", sessionId: "semantic-residual" });
    return InformationIndexSchema.parse(result.index);
  };
}
const key = (entry: InformationIndex["entries"][number]) => JSON.stringify([entry.object_id, entry.hypothesis_id,
  entry.output_binding, entry.program_state, entry.time_state]);

function expectUnresolvedLogInterpretation(index: InformationIndex): void {
  // The in-window log is reachable through its relation, but its prose does
  // not decide whether it independently denotes another failed deployment.
  expect(index.completeness).toMatchObject({ logical_index: "open", observed_coverage: "unknown",
    transport: "open", representation: "open" });
  expect(index.continuation).toBeNull();
}

async function complete(read: ReturnType<typeof session>): Promise<InformationIndex> {
  let page = await read();
  const entries = [...page.entries];
  for (let attempt = 0; page.continuation !== null && attempt < 20; attempt += 1) {
    page = await read(800, page.continuation);
    entries.push(...page.entries);
  }
  expect(page.continuation).toBeNull();
  return { ...page, entries };
}

describe("bounded semantic residual producer-consumer regressions", () => {
  it("separates ambiguous ordinary identities and rejects a cross-query continuation", async () => {
    const slice = await planted();
    const queries = ["yesterday failure of checkout", "yesterday failure of payments"];
    const proposals = queries.map(text => ({ ...residualDeploymentProposal(text), hypotheses: [
      { schema_version: 1 as const, hypothesis_id: "authored-failure", bindings: [
        { schema_version: 1 as const, variable: "event", value: "failed_deployment" }] },
      { schema_version: 1 as const, hypothesis_id: "authored-unresolved-event", bindings: [
        { schema_version: 1 as const, variable: "event", value: "unresolved" }] }
    ] }));
    const compiled = queries.map((text, index) => compileConditionalFieldQuery({ source: "ordinary", text,
      interpretation_proposal: proposals[index],
      interpretation_clock: INTERPRETATION_CLOCK, snapshot_id: SNAPSHOT_ID, budget: defaultBudget() }));
    expect(compiled.map((item) => item.status)).toEqual(["hypotheses", "hypotheses"]);
    expect(compiled[0]!.query_id).not.toBe(compiled[1]!.query_id);
    for (let index = 0; index < 3; index += 1) {
      const id = `aaaaaaaa-aaaa-4aaa-8aaa-00000000081${index}`;
      await slice.writeMemory(id, "yesterday failure of checkout; yesterday failure of payments; failed deployment", MemoryDimension.EPISODE);
      stamp(slice, id, YESTERDAY_INSTANT);
    }
    const first = runRecall(slice, { query_text: queries[0], interpretation_proposal: proposals[0], budget: defaultBudget({ page_budget: 1, finalization_reserve: 1000 }) });
    expect(first.continuation).not.toBeNull();
    const wrong = runRecall(slice, { query_text: queries[1], interpretation_proposal: proposals[1], continuation: first.continuation,
      budget: defaultBudget({ page_budget: 1, finalization_reserve: 1000 }) });
    expect(wrong.completeness.logical_index).toBe("invalidated");
    expect(wrong.entries).toEqual([]);
  });

  it("delivers the independently admitted requested deployment alongside its associated outputs", async () => {
    const slice = await planted();
    const native = readersFor(slice);
    const relation = vi.fn(native.relation!);
    const index = await session(slice, { ...native, relation })();
    expect(relation).toHaveBeenCalled();
    const requests = relation.mock.calls.map(([input]) => JSON.stringify(input));
    expect(new Set(requests).size).toBe(requests.length);
    const query = compileConditionalFieldQuery({ source: "ordinary", text: "yesterday failed deployment",
      interpretation_proposal: residualDeploymentProposal("yesterday failed deployment"),
      interpretation_clock: INTERPRETATION_CLOCK, snapshot_id: SNAPSHOT_ID, budget: defaultBudget() });
    const observed = observeProgram(slice, query.program, { query_text: "yesterday failed deployment" });
    expect(observed.field.observations.find((row) => row.object_id === MEM.l)?.applicability.verdict).toBe("unresolved");
    expectUnresolvedLogInterpretation(index);
    expect(index.entries.find((entry) => entry.object_id === MEM.r)).toMatchObject({ role: "requested", association_milligrades: 1000 });
    expect(index.entries.some((entry) => entry.object_id === MEM.c && entry.association_milligrades === 1000)).toBe(true);
    expect(index.entries.find((entry) => entry.object_id === MEM.h)).toMatchObject({
      role: "associated", association_milligrades: 1000, claim: "unknown"
    });
  });

  it("preserves unknown guard coverage through actual SQLite observation and index projection", async () => {
    const slice = await planted();
    const program = (verdict: "true" | "false" | "unresolved"): QueryProgram => ({ schema_version: 1, kind: "relation",
      relation_kind: "observed_log", source_variable: "q", target_variable: "x", facet_mode: "same_path", threshold_milligrades: 0,
      guard: { schema_version: 1, kind: "query_predicate", verdict, variable: "x", time_scope: "none",
        ...(verdict === "unresolved" ? { predicate_name: "log_has_proven_root_cause" }
          : verdict === "false" ? { predicate_name: "source.literal.nfc.v1", entity_id: "not-in-any-source" }
            : {}) } });
    const absent = observeProgram(slice, program("unresolved"), { query_text: "yesterday failed deployment" });
    expect(absent.field.residuals.some((region) => region.kind === "guard" && region.status === "unknown")).toBe(true);
    expect(absent.field.closure).toMatchObject({ observation: "unknown", requested_index: "open" });
    const index = InformationIndexSchema.parse(indexFromObserved(absent));
    expect(index.completeness).toMatchObject({ logical_index: "open", observed_coverage: "unknown" });
    expect(index.continuation).toBeNull();
    expect(index.entries).toEqual([]);
    const positive = observeProgram(slice, program("true"), { query_text: "yesterday failed deployment" });
    const positiveIndex = indexFromObserved(positive);
    expect(positiveIndex.entries.some((entry) => entry.object_id === MEM.l)).toBe(true);
    expect(indexFromObserved(observeProgram(slice, program("false"), { query_text: "yesterday failed deployment" })).entries).toEqual([]);
  });

  it("one-entry MCP pages recover exactly the wide page's grounded forests", async () => {
    const slice = await planted();
    const wide = await session(slice)();
    expectUnresolvedLogInterpretation(wide);
    const read = session(slice);
    const entries: InformationIndex["entries"][number][] = [];
    const forest = new Map<string, NonNullable<InformationIndex["explanations"]>[number]>();
    let continuation: InformationIndex["continuation"] = null;
    for (let count = 0; count < 30; count += 1) {
      const page = await read(1, continuation);
      expect(page.entries.length).toBeLessThanOrEqual(1);
      for (const entry of page.entries) expect(entry.explanation_ids.length).toBeGreaterThan(0);
      entries.push(...page.entries);
      for (const node of page.explanations ?? []) forest.set(node.derivation_id, node);
      continuation = page.continuation;
      if (continuation === null) { expect(page.completeness.payload).toBe("open"); break; }
    }
    expect(continuation).toBeNull();
    expect(entries.map(key).sort()).toEqual(wide.entries.map(key).sort());
    for (const entry of entries) expect(entry.explanation_ids).toEqual(wide.entries.find((item) => key(item) === key(entry))!.explanation_ids);
    expect([...forest.values()].sort((a, b) => a.derivation_id.localeCompare(b.derivation_id)))
      .toEqual([...(wide.explanations ?? [])].sort((a, b) => a.derivation_id.localeCompare(b.derivation_id)));
  });

  it("observes actual demanded causal receipts and respects retraction and unavailable capability", async () => {
    const slice = await planted();
    // The log was recorded today about yesterday's deployment. It is outside
    // the seed window, while its existing open relation validity is unchanged.
    stamp(slice, MEM.l, INTERPRETATION_CLOCK);
    const absent = await session(slice)();
    expect(absent.completeness).toMatchObject({ logical_index: "complete", observed_coverage: "complete",
      transport: "complete", representation: "complete" });
    expect(absent.continuation).toBeNull();
    expect(absent.entries.find((entry) => entry.object_id === MEM.r)?.role).toBe("requested");
    expect(absent.entries.some((entry) => entry.object_id === MEM.c)).toBe(true);
    expect(absent.entries.find((entry) => entry.object_id === MEM.h)?.claim).toBe("unknown");
    await slice.admitRelation({ evidenceId: "bbbbbbbb-bbbb-4bbb-8bbb-000000000887", assertionId: "assert-cause-live",
      sourceId: MEM.r, targetId: MEM.h, resultObjectId: MEM.h, relationKind: "common_cause",
      validity: { kind: "open", valid_from: "2026-01-01T00:00:00.000Z" }, gist: "Accepted common cause" });
    const supported = await complete(session(slice));
    expect(supported.entries.find((entry) => entry.object_id === MEM.h)).toMatchObject({ claim: "supported", association_milligrades: 1000,
      claim_proposition: { kind: "common_cause", arguments: [MEM.r, MEM.h] } });
    const native = readersFor(slice);
    const unavailable = await session(slice, { ...native, relation: (input) => input.predicate === "common_cause"
      ? { observations: [], nativeVisits: 0, nativeBytes: 0, rowsRead: 0, bytesRead: 0, truncated: false, unavailable: true }
      : native.relation!(input) })();
    expect(unavailable.completeness.observed_coverage).toBe("unknown");
    expect(unavailable.completeness.logical_index).toBe("open");
    await slice.relations.resolve({ assertionId: "assert-cause-live", workspaceId: WS, runId: null, causedBy: "test",
      // A retraction cannot precede the admission it resolves.
      resolutionKind: "retracted", reason: "source correction", resolvedAt: NOW });
    // Read after the retraction; "yesterday" is unchanged later the same day.
    const readRetracted = session(slice, readersFor(slice), NOW);
    let retracted = await readRetracted();
    const retractedEntries = [...retracted.entries];
    for (let attempt = 0; retracted.continuation !== null && attempt < 10; attempt += 1) {
      retracted = await readRetracted(800, retracted.continuation);
      retractedEntries.push(...retracted.entries);
    }
    expect(retracted.continuation).toBeNull();
    expect(retracted.completeness).toMatchObject({ logical_index: "complete", observed_coverage: "complete",
      transport: "complete", representation: "complete" });
    expect(retractedEntries.find((entry) => entry.object_id === MEM.h)).toMatchObject({
      role: "associated", association_milligrades: 1000, claim: "unknown"
    });
  });
});
