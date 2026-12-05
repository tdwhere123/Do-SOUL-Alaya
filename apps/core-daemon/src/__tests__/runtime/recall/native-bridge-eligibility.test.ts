import { afterAll, afterEach, expect, it, vi } from "vitest";

const isolation = await vi.hoisted(async () => {
  const { installProviderFreeBoundary } = await import("../../../../../../scripts/test-support/provider-free/provider-free-boundary.js");
  return installProviderFreeBoundary();
});
afterEach(() => { expect(isolation.violations).toEqual([]); vi.restoreAllMocks(); });
afterAll(() => isolation.restore());

import { RecallService, capableRecallConsumerDeclaration, fieldContractSha256 } from "@do-soul/alaya-core";
import { SoulMemorySearchResponseSchema, SoulOpenPointerResponseSchema, SoulRecallPassageResponseSchema } from "@do-soul/alaya-protocol";
import { SqliteEvidenceCapsuleRepo, SqliteFieldSourceRecordRepo, SqliteSourceRootRecallReader } from "@do-soul/alaya-storage";
import { createDependencies } from "../../../../../../packages/core/src/__tests__/recall/recall-service-test-fixtures.js";
import { createMcpMemoryToolHandler } from "../../../mcp-memory/tool/tool-handler.js";
import { coreFieldSqliteReaders } from "../../../runtime/recall-read-worker/source-root-readers.js";
import { createSqliteConnectionReadSnapshot } from "../../../runtime/recall/sqlite-read-snapshot.js";
import { createDeps } from "../../mcp-memory/tool/mcp-memory-tool-handler-fixture.js";
import { CLOCK, WS, withIndexedSources, type IndexFixture } from "./source-semantic-index-acquisition.test-support.js";

const query = "initial seed atlas";
const context = { workspaceId: WS, runId: "run-1", sessionId: "native-bridge-eligibility", agentTarget: "codex" };
const baseRequest = { ...capableRecallConsumerDeclaration(), query, result_kind_view: "source_only", scope_class: "project" };
const taskEvidence = (goal?: string) => ({ mode: "select", max_observation_steps: 1,
  contract: { objective: { kind: "open_qa" }, ...(goal === undefined ? {} : {
    premise_goals: [{ goal_id: "counterpart", predicate: goal, focus_tokens: goal.split(/\s+/u), support_role: "prerequisite" }]
  }) } });

function publicTools(fixture: IndexFixture, worker?: Awaited<ReturnType<IndexFixture["openClient"]>>) {
  const service = new RecallService({ ...createDependencies().dependencies, now: () => CLOCK,
    ...(worker === undefined ? {
      observerReaders: coreFieldSqliteReaders(fixture.database),
      readSnapshot: createSqliteConnectionReadSnapshot(fixture.database.connection)
    } : {
      readSnapshot: worker.readSnapshot, conditionalFieldPort: worker.conditionalFieldPort,
      activeConstraintsPort: worker.activeConstraintsPort
    }) });
  const source = new SqliteSourceRootRecallReader(new SqliteFieldSourceRecordRepo(fixture.database, fieldContractSha256),
    new SqliteEvidenceCapsuleRepo(fixture.database));
  const handler = createMcpMemoryToolHandler({ ...createDeps(), now: () => CLOCK, recallService: service, fieldSource: source });
  return {
    recall: async (args: object) => {
      const result = await handler.call({ toolName: "soul.recall", arguments: { ...baseRequest, ...args }, context });
      if (!result.ok) throw new Error(JSON.stringify(result.error));
      return result.output;
    },
    open: (arguments_: object) => handler.call({ toolName: "soul.open_pointer", arguments: arguments_, context })
  };
}

it("skips preflight preparation for a generic open-scope query with no live bridge", async () => {
  await withIndexedSources([{ id: "seed", text: "Initial seed ledger." }], async fixture => {
    const tools = publicTools(fixture, await fixture.openClient());
    const response = SoulMemorySearchResponseSchema.parse(await tools.recall({
      task_evidence: taskEvidence(), query: "Which atlas was registered?"
    }));
    expect(response.task_delivery_receipt?.resource_vector.open_actions_taken).toBe(0);
    expect(fixture.prepareQuery.mock.calls.map(([input]) => input.navigation)).toEqual(["Which atlas was registered?"]);
  });
});

it("applies the same admitted conditions to ordinary and bridge nominations", async () => {
  const eventTime = "2020-01-02T12:00:00.000Z";
  await withIndexedSources([
    { id: "seed", text: "Initial seed ledger.", eventTime },
    { id: "counterpart", text: "Counterpart atlas ledger.", eventTime }
  ], async fixture => {
    const worker = await fixture.openClient(), tools = publicTools(fixture, worker);
    const preparedTexts = () => fixture.prepareQuery.mock.calls.map(([input]) => input.navigation);
    const condition = { statement: "The atlas is in the ledger.", speaker: "user", anchors: ["atlas"] };
    const recall = async (questionTime?: { intervals: { start: string; end: string }[] }) => {
      fixture.prepareQuery.mockClear();
      const observed = await worker.observeSourceSemantics({ max_events: 512, max_bytes: 262144 }, () => tools.recall({
        task_evidence: taskEvidence("counterpart atlas"), since: "2020-01-01T00:00:00.000Z", until: "2020-01-03T00:00:00.000Z",
        query_coordinates: { evidence_conditions: [condition], evidence_relation: "derived", question_time: questionTime }
      }));
      if (observed.outcome.status !== "success") throw observed.outcome.error;
      const response = SoulMemorySearchResponseSchema.parse(observed.outcome.value);
      expect(response.task_delivery_receipt?.resource_vector.open_actions_taken).toBe(1);
      expect(preparedTexts()).toEqual([query, "counterpart atlas"]);
      return observed.observations.flatMap(frame => frame.events)
        .filter(event => event.kind === "source_index_acquisition")
        .map(event => event.data as { kind: string; statement_association?: { status: string; statements?: number } })
        .filter(data => data.kind === "acquisition_complete");
    };
    expect(await recall()).toEqual([
      expect.objectContaining({ statement_association: expect.objectContaining({ status: "not_requested" }) }),
      expect.objectContaining({ statement_association: expect.objectContaining({ status: "not_requested" }) })
    ]);
    expect(await recall({ intervals: [{ start: "2020-01-02", end: "2020-01-02" }] })).toEqual([
      expect.objectContaining({ statement_association: expect.objectContaining({ status: "ready", statements: 1 }) }),
      expect.objectContaining({ statement_association: expect.objectContaining({ status: "ready", statements: 1 }) })
    ]);
  });
});

it("delivers current SQLite fallback targets that reopen directly and by label after a source revision", async () => {
  await withIndexedSources([{ id: "archived-index", text: "Unrelated index seed.", scope: "global_core" }], async fixture => {
    const tools = publicTools(fixture);
    const oldText = "Initial seed was written on the older atlas.";
    const currentText = "Initial seed was written on the current atlas.";
    const old = await fixture.admit({ id: "atlas", text: oldText, eventTime: "2020-01-01T00:00:00.000Z" });
    const recall = async (extra: object = {}) => SoulRecallPassageResponseSchema.parse(await tools.recall({ response_view: "passage", ...extra }));
    const discover = async () => SoulMemorySearchResponseSchema.parse(await tools.recall({}));
    const oldTarget = (await discover()).results[0]!.target;
    expect(oldTarget).toMatchObject({ kind: "source_evidence", root_id: old.identity });
    const first = await recall();
    const oldItem = first.items[0]!;
    if (oldItem.kind !== "source_passage") throw new Error("Expected the first source revision");
    const oldLabel = { delivery_id: first.delivery_id, label: oldItem.label };
    const before = await tools.open(oldLabel);
    expect(before.ok).toBe(true);
    if (before.ok) expect(SoulOpenPointerResponseSchema.parse(before.output).content.content).toBe(oldText);
    const current = await fixture.admit({ id: "atlas", text: currentText, eventTime: "2020-01-02T00:00:00.000Z" }, "2");
    await fixture.admit({ id: "other-scope", text: "Initial seed is restricted.", scope: "global_core" });
    const page = await recall();
    const currentTargets = (await discover()).results.map(row => row.target);
    expect(currentTargets).toEqual([expect.objectContaining({ kind: "source_evidence", root_id: current.identity })]);
    expect(page.items).toHaveLength(1);
    const item = page.items[0]!;
    if (item.kind !== "source_passage") throw new Error("Expected the current source revision");
    const pointer = (target: typeof oldTarget) => {
      if (target.kind !== "source_evidence") throw new Error("Expected a source target");
      const { root_kind, root_id, source_version, content_digest, evidence_object_id } = target;
      return { source_target: { root_kind, root_id, source_version, content_digest, evidence_object_id } };
    };
    for (const argument of [pointer(currentTargets[0]!), { delivery_id: page.delivery_id, label: item.label }]) {
      const opened = await tools.open(argument);
      expect(opened.ok).toBe(true);
      if (opened.ok) expect(SoulOpenPointerResponseSchema.parse(opened.output).content.content).toBe(currentText);
    }
    for (const argument of [pointer(oldTarget), oldLabel]) {
      expect(await tools.open(argument)).toMatchObject({ ok: false, error: { code: "CONFLICT" } });
    }
    const records = new SqliteFieldSourceRecordRepo(fixture.database, fieldContractSha256);
    expect(records.readTargetAvailability(WS, old.identity)).toBe("not_current");
    expect(records.findById(WS, old.identity)?.source_body).toBe(oldText);
    const oldWindow = await recall({ source_observed_at: "2020-01-01T12:00:00.000Z",
      since: "2020-01-01T00:00:00.000Z", until: "2020-01-01T23:59:59.999Z" });
    expect(oldWindow.items).toEqual([]);

    const workerTools = publicTools(fixture, await fixture.openClient());
    const bridge = SoulMemorySearchResponseSchema.parse(await workerTools.recall({ query: "register card",
      task_evidence: taskEvidence("atlas") }));
    expect(bridge.task_delivery_receipt?.resource_vector.open_actions_taken).toBe(1);
    expect(bridge.results.map(row => row.target)).toEqual([
      expect.objectContaining({ kind: "source_evidence", root_id: current.identity })
    ]);
  });
});
