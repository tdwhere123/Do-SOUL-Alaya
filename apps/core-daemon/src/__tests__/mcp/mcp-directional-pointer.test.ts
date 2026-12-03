import { PassThrough } from "node:stream";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { expect, it } from "vitest";
import {
  EventPublisher,
  RecallService,
  RelationAssertionService,
  capableRecallConsumerDeclaration,
  computeExposureSlicePin,
  fieldContractSha256,
  parsePinnedPublicSpanPin
} from "@do-soul/alaya-core";
import {
  SoulOpenPointerPassageResponseSchema,
  SoulOpenPointerResponseSchema,
  SoulRecallPassageResponseSchema,
  type PassageSourceItem
} from "@do-soul/alaya-protocol";
import {
  SqliteEventLogRepo,
  SqliteEvidenceCapsuleRepo,
  SqliteFieldSourceRecordRepo,
  SqliteRelationAssertionRepo,
  SqliteRelationRecallReader,
  SqliteSourceRootRecallReader
} from "@do-soul/alaya-storage";
import { createDependencies } from "../../../../../packages/core/src/__tests__/recall/recall-service-test-fixtures.js";
import { runAlayaMcpStdioServer } from "../../mcp/server/mcp-server.js";
import { createMcpMemoryToolHandler } from "../../mcp-memory/tool/tool-handler.js";
import { materializeWorkspaceSessionStructuralRelations } from "../../runtime/garden-wiring/session-structural-relations.js";
import { createDeps } from "../mcp-memory/tool/mcp-memory-tool-handler-fixture.js";
import { CLOCK, WS, digest, withIndexedSources } from "../runtime/recall/source-semantic-index-acquisition.test-support.js";

const anchorIndex = 4;
const anchorText = "Cedar archive inventory marker.";
const sources = Array.from({ length: 9 }, (_, index) => ({
  id: `host-session:directional:r${index}`,
  text: index === anchorIndex ? anchorText : "😀".repeat(300) + ` Turn ${index}.`,
  eventTime: `2026-09-0${index + 1}T10:00:00.000Z`,
  vector: index === anchorIndex ? [1, 0, 0] : [0, 1, 0]
}));

it("opens up to four attested rounds on either side over SQLite-backed MCP stdio", async () => {
  await withIndexedSources(sources, async (fixture) => {
    const { database } = fixture;
    const targets = sources.map(({ id }) => {
      const entry = fixture.targets.find(({ source_id }) => source_id === id);
      if (entry === undefined) throw new Error(`Missing indexed source ${id}`);
      return entry.target;
    });
    const eventLogRepo = new SqliteEventLogRepo(database);
    const assertionService = new RelationAssertionService({
      repo: new SqliteRelationAssertionRepo(database),
      eventPublisher: new EventPublisher({
        eventLogRepo,
        runtimeNotifier: { notify: async () => undefined, notifyEntry: async () => undefined },
        runHotStateService: { apply: () => undefined }
      }),
      eventHistory: eventLogRepo
    });
    const insertMessage = database.connection.prepare(`
      INSERT INTO host_session_messages (workspace_id, container_key, message_id, position, container_scope,
        container_id, role, completeness, fidelity, host_reported_at, content_digest, run_id, producer,
        admitted_at, pending_body, round_index, round_root_id)
      VALUES (?, 'directional-session', ?, ?, 'session', 'directional', 'user', 'complete',
        'original_bytes', ?, ?, 'run-1', 'test', ?, NULL, ?, ?)
    `);
    for (const [index, source] of sources.entries()) {
      insertMessage.run(WS, source.id, index, source.eventTime, digest(source.text).slice(7), CLOCK, index,
        targets[index]!.root_id);
    }
    await materializeWorkspaceSessionStructuralRelations({ database, assertionService, workspaceId: WS, useSourceRecordedTime: true });
    const worker = await fixture.openClient();
    const handler = createMcpMemoryToolHandler({
      ...createDeps(),
      now: () => CLOCK,
      fieldSource: new SqliteSourceRootRecallReader(new SqliteFieldSourceRecordRepo(database, fieldContractSha256),
        new SqliteEvidenceCapsuleRepo(database), new SqliteRelationRecallReader(database)),
      recallService: new RecallService({
        ...createDependencies().dependencies,
        now: () => CLOCK,
        readSnapshot: worker.readSnapshot,
        conditionalFieldPort: worker.conditionalFieldPort,
        activeConstraintsPort: worker.activeConstraintsPort
      })
    });

    const stdin = new PassThrough(), stdout = new PassThrough();
    const server = await runAlayaMcpStdioServer({
      memoryToolHandler: handler, stdin, stdout,
      contextProvider: () => ({ workspaceId: WS, runId: null, agentTarget: "codex", sessionId: "directional-pointer" })
    });
    const client = new Client({ name: "directional-pointer", version: "test" }, { capabilities: {} });
    try {
      await client.connect(new StdioServerTransport(stdout, stdin));
      const output = async (name: string, args: Record<string, unknown>) => {
        const result = await client.callTool({ name, arguments: args });
        expect(result.isError, JSON.stringify(result.structuredContent)).toBeUndefined();
        return result.structuredContent?.output;
      };
      const recall = SoulRecallPassageResponseSchema.parse(await output("soul.recall", {
        ...capableRecallConsumerDeclaration(), query: "cedar archive inventory", scope_class: "project",
        dimension: null, domain_tags: null, max_results: 1, result_kind_view: "source_only", response_view: "passage"
      }));
      const anchor = recall.items[0];
      expect(anchor).toMatchObject({ kind: "source_passage", fragments: [{ text: anchorText }] });
      if (anchor?.kind !== "source_passage") throw new Error("expected a source passage anchor");
      const address = { delivery_id: recall.delivery_id, label: anchor.label };
      const passageOptions = { response_view: "passage", include_issued_spans: true };
      const openPassage = async (args: Record<string, unknown>) => SoulOpenPointerPassageResponseSchema.parse(
        await output("soul.open_pointer", { ...address, ...passageOptions, ...args })
      );
      const expectSlice = (passage: PassageSourceItem, index: number, text: string) => {
        const target = targets[index]!;
        const end = Buffer.byteLength(text);
        expect(passage.fragments).toHaveLength(1);
        const fragment = passage.fragments[0]!;
        expect(fragment).toMatchObject({ start_byte: 0, end_byte: end, text });
        const exposure = fragment.issued_spans?.find((span) => span.kind === "exposure");
        expect(exposure).toMatchObject({ text, abs_start: 0, abs_end: end, rel_start: 0, rel_end: end });
        expect(parsePinnedPublicSpanPin(exposure!.span_id)).toBe(computeExposureSlicePin({
          workspace_id: WS, root_id: target.root_id, source_version: target.source_version,
          content_digest: target.content_digest, start_byte: 0, end_byte: end
        }));
      };

      const forward = await openPassage({ adjacent_before: 0, adjacent_after: 4 });
      const backward = await openPassage({ adjacent_before: 4, adjacent_after: 0 });
      for (const { page, relation, steps, indices } of [
        { page: forward, relation: "next_round_in_session", steps: [1, 2, 3, 4], indices: [5, 6, 7, 8] },
        { page: backward, relation: "prev_round_in_session", steps: [4, 3, 2, 1], indices: [0, 1, 2, 3] }
      ]) {
        expect(page.adjacent?.map((entry) => [entry.relation, entry.step])).toEqual(steps.map((step) => [relation, step]));
        for (const [i, neighbor] of page.adjacent!.entries()) {
          const index = indices[i]!;
          expectSlice(neighbor.passage, index, sources[index]!.text);
        }
      }

      const last = forward.adjacent![3]!;
      const roundTrip = await openPassage({ delivery_id: last.delivery_id, label: last.label });
      expect(roundTrip.item.kind).toBe("source_passage");
      if (roundTrip.item.kind === "source_passage") expectSlice(roundTrip.item, 8, sources[8]!.text);

      const byteBudget = Buffer.byteLength(anchorText) + 32;
      const clipped = await openPassage({ adjacent_before: 3, adjacent_after: 1, byte_budget: byteBudget });
      expect(clipped.adjacent?.map(({ relation, step }) => [relation, step])).toEqual([
        ["prev_round_in_session", 3], ["prev_round_in_session", 2], ["prev_round_in_session", 1], ["next_round_in_session", 1]
      ]);
      for (const [i, index] of [1, 2, 3, 5].entries()) expectSlice(clipped.adjacent![i]!.passage, index, "😀😀");
      expect(clipped.item.kind).toBe("source_passage");
      if (clipped.item.kind === "source_passage") expectSlice(clipped.item, anchorIndex, anchorText);
      const passages = [clipped.item, ...clipped.adjacent!.map(({ passage }) => passage)];
      const bytes = passages.flatMap((item) => item.kind === "source_passage" ? item.fragments : [])
        .reduce((sum, fragment) => sum + Buffer.byteLength(fragment.text), 0);
      expect(bytes).toBe(byteBudget);

      const { root_id, source_version, content_digest } = targets[anchorIndex]!;
      const direct = SoulOpenPointerResponseSchema.parse(await output("soul.open_pointer", {
        source_target: { root_kind: "source_record", root_id, source_version, content_digest, evidence_object_id: null },
        adjacent_after: 4, include_issued_spans: true
      }));
      expect(direct.adjacent_context?.map(({ relation, step, content, issued_spans }) => ({
        relation, step, content, spanPin: parsePinnedPublicSpanPin(issued_spans?.find(({ kind }) => kind === "exposure")?.span_id ?? "")
      }))).toEqual(forward.adjacent!.map(({ relation, step, passage }) => ({
        relation, step, content: passage.fragments[0]!.text,
        spanPin: parsePinnedPublicSpanPin(passage.fragments[0]!.issued_spans!.find(({ kind }) => kind === "exposure")!.span_id)
      })));

      for (const [args, field] of [
        [{ ...address, adjacent_before: 3, adjacent_after: 2 }, "adjacent_after"],
        [{ ...address, adjacent_turns: 0, adjacent_after: 4 }, "adjacent_turns"],
        [{ object_id: "memory-1", adjacent_after: 0 }, "adjacent_after"]
      ] as const) {
        const rejected = await client.callTool({ name: "soul.open_pointer", arguments: args });
        expect(rejected.isError).toBe(true);
        expect(rejected.structuredContent).toMatchObject({ ok: false, error: {
          code: "VALIDATION", message: "Invalid request.", details: [{ code: "custom", path: [field] }]
        } });
      }
    } finally {
      await client.close();
      await server.close();
    }
  });
}, 60_000);
