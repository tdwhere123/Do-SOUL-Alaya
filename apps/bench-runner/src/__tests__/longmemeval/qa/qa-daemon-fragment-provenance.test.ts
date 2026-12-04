import { join } from "node:path";
import { afterAll, assert, expect, it, vi } from "vitest";
import { createAuditedSourceAdmission, fieldContractSha256 } from "@do-soul/alaya-core";
import { SoulOpenPointerResponseSchema, SoulRecallPassageResponseSchema } from "@do-soul/alaya-protocol";
import { closeCachedDatabase, SqliteEventLogRepo } from "@do-soul/alaya-storage";
import { createRecallRealStorage } from "../../../../../../packages/core/src/__tests__/shared/real-sqlite.test-support.js";
import { withMcpClient } from "../../../../../core-daemon/src/__tests__/runtime/recall/public-issued-spans-mcp.test-support.js";
import { CLOCK, SIMULATED_CONFIGURATION, WS, withIndexedSources }
  from "../../../../../core-daemon/src/__tests__/runtime/recall/source-semantic-index-acquisition.test-support.js";
import { createDaemonFieldRepos } from "../../../../../core-daemon/src/runtime/field/field-repos.js";
import { createSqliteFieldFormationStores } from "../../../../../core-daemon/src/runtime/field/sqlite-field-formation-stores.js";
import { callMcpTool } from "../../../harness/daemon/runtime/daemon-mcp-support.js";
import { buildQaAnswerContextReceipt } from "../../../runs/qa/qa-answer-context.js";
import { runPublicQaNavigation } from "../../../runs/qa/qa-public-navigator.js";

const isolation = await vi.hoisted(async () => {
  const { installProviderFreeBoundary } = await import("../../../../../../scripts/test-support/provider-free/provider-free-boundary.js");
  return installProviderFreeBoundary();
});

afterAll(() => {
  isolation.restore();
  expect(isolation.violations).toEqual([]);
});

const sourceId = "host-session:qa-provenance:doc";
const opening = "User: Intro message ending neatly here. " + "a".repeat(131);
const gap = "0123456789".repeat(420);
const match = "陶器 Clay throwing starts next Tuesday in cedar studio! " + "z".repeat(8_000);
const body = opening + gap + match;
const firstEnd = Buffer.byteLength(opening);
const secondStart = Buffer.byteLength(opening + gap);
const end = Buffer.byteLength(body);

async function ingestOccurrences(directory: string) {
  const file = join(directory, "alaya.db");
  const { database } = await createRecallRealStorage(() => undefined, file);
  try {
    const stores = createSqliteFieldFormationStores({ database, repos: createDaemonFieldRepos({ database }) });
    const admission = createAuditedSourceAdmission({
      stores, eventLogRepo: new SqliteEventLogRepo(database),
      runtimeNotifier: { notifyEntry: async () => undefined }, sha256: fieldContractSha256
    });
    const occurrence = (index: number, role: "user" | "assistant", utf8_span: [number, number]) => ({
      occurrence_id: `message-${index}`, role, utf8_span, channel: null, author_ref: null, container_ref: null,
      upstream_message_ref: null, upstream_position: index, completeness: "complete" as const, fidelity: "original_bytes" as const
    });
    await admission.admit({
      workspace_id: WS, source_id: sourceId, source_version: "1", content_bytes: body,
      evidence_object_id: null, recorded_at: CLOCK, event_time: CLOCK, valid_from: null, valid_to: null,
      speaker: "user", scope_class: "project", spans: [],
      host_occurrences: [occurrence(0, "user", [0, firstEnd]), occurrence(1, "assistant", [secondStart, end])]
    }, {
      workspaceId: WS,
      hostCapture: () => ({ namespace: "test", workspace_id: WS, producer: "test", basis: "pinned_dataset" })
    });
  } finally {
    database.close();
    closeCachedDatabase(file);
  }
}

it("replays a real pinned two-fragment Recall passage after a bounded stdio pointer open", async () => {
  await withIndexedSources([{
    id: sourceId, text: body, eventTime: CLOCK,
    vector: (window) => window.includes("Clay throwing") ? [1, 0, 0] : [0, 1, 0]
  }], async (fixture) => {
    await withMcpClient(fixture, async (client) => {
      let recallFragments: readonly { start_byte: number; end_byte: number; text: string }[] = [];
      let openedText: string | null | undefined;
      let label: string | undefined;
      const pointerArgs: Record<string, unknown>[] = [];
      const navigation = await runPublicQaNavigation({
        question: "kiln ceramic workshop", questionDate: CLOCK, isoClock: CLOCK,
        runRecall: async (args) => {
          expect(args.include_issued_spans).toBe(true);
          const page = SoulRecallPassageResponseSchema.parse(await callMcpTool(client, "soul.recall", args));
          const first = page.items[0];
          assert(first?.kind === "source_passage" && first.label !== undefined);
          label = first.label;
          recallFragments = first.fragments;
          return page;
        },
        selectorChat: async () => JSON.stringify({ relevant: [1], open_directory: [label] }),
        runOpenPointer: async (args) => {
          pointerArgs.push(args);
          const result = SoulOpenPointerResponseSchema.parse(await callMcpTool(client, "soul.open_pointer", args));
          expect(result.content.issued_spans?.some((span) => span.kind === "exposure")).toBe(true);
          openedText = result.content.content;
          return result;
        }
      });
      expect(navigation.stats.openPointerCalls).toBe(2);
      expect(pointerArgs).toMatchObject([
        { adjacent_window: "byte_budget", byte_budget: 4_096, include_issued_spans: true },
        { adjacent_turns: 0, byte_budget: 8_192, include_issued_spans: true }
      ]);
      expect(openedText).toContain(opening);
      expect(recallFragments).toHaveLength(2);
      expect(recallFragments.map((fragment) => fragment.start_byte)).toEqual([0, secondStart]);
      const bytes = Buffer.from(body, "utf8");
      for (const fragment of recallFragments) {
        expect(Buffer.from(fragment.text, "utf8")).toEqual(bytes.subarray(fragment.start_byte, fragment.end_byte));
      }
      const retained = navigation.delivered.find((passage) => passage.fragments?.length === 2);
      assert(retained !== undefined);
      expect(retained).toMatchObject({ pinned: true, fragments: recallFragments.map((fragment) => ({
        startByte: fragment.start_byte, endByte: fragment.end_byte, text: fragment.text
      })) });
      expect(retained.byteSpan).toBeUndefined();
      const receipt = buildQaAnswerContextReceipt(navigation.delivered);
      expect(receipt.deliveredTexts).toContain(recallFragments.map((fragment) => fragment.text).join("\n"));
      expect(receipt.replayVerified).toBe(true);
      const exposed = receipt.exposures.filter((entry) => entry.includedContentChars > 0);
      expect(exposed.filter((entry) => entry.pinned).length).toBeGreaterThan(0);
      expect(exposed.filter((entry) => !entry.pinned)).toHaveLength(0);
      expect(exposed).toContainEqual(expect.objectContaining({
        spanIds: [expect.stringMatching(/^sp_/u), expect.stringMatching(/^sp_/u)],
        slicePins: [expect.stringMatching(/^[0-9a-f]{16}$/u), expect.stringMatching(/^[0-9a-f]{16}$/u)],
        byteSpans: recallFragments.map((fragment) => [fragment.start_byte, fragment.end_byte])
      }));
    });
  }, { ...SIMULATED_CONFIGURATION, profile: { ...SIMULATED_CONFIGURATION.profile, window_bytes: secondStart } }, ingestOccurrences);
}, 60_000);
