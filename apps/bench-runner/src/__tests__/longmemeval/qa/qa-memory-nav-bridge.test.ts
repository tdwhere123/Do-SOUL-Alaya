import { expect, it, vi } from "vitest";
import type { BoundSourceStatement } from "@do-soul/alaya-protocol";
import { runGroundedMemoryNavigation } from "../../../runs/qa/qa-memory-nav-bridge.js";
import { runPublicQaNavigation } from "../../../runs/qa/qa-public-navigator.js";
import { CURATOR_SYSTEM, FINAL_CURATOR_SYSTEM } from "../../../runs/qa/qa-witness-curator.js";

const clock = "2025-07-02T00:00:00.000Z";
const query = "beacon inspection";
const text = "Raúl checked the beacon at 06:30.";
const length = Buffer.byteLength(text);
const span = { content_start: 0, content_end: length, retained_extent: "body",
  content_complete: true, original_complete: true } as const;
const openTarget = { root_kind: "source_record", root_id: "beacon-record", source_version: "1",
  content_digest: `sha256:${"b".repeat(64)}`, evidence_object_id: "source-provenance" } as const;
const bound: BoundSourceStatement = {
  contract: "source-statements-v1", session_id: "beacon-session", artifact_key: "inspection",
  source_root_id: openTarget.root_id, source_corpus_digest: "b".repeat(64), source_context: [],
  message: { message_id: "turn", role: "user", text, recorded_at: clock },
  source_span: [0, length], statement: { text: "Derived inspection summary.", relation: "inspection" },
  source_target: { ...openTarget, kind: "source_evidence", workspace_id: "workspace", span }
};
const capsule = (gist: string) => ({ content: { object_kind: "evidence_capsule", gist } });
const source = {
  target: bound.source_target,
  content: { object_kind: "source_evidence", content: text, span, issued_spans: [{
    span_id: "sp_0123456789abcdef_S1", kind: "exposure", text,
    abs_start: 0, abs_end: length, rel_start: 0, rel_end: length
  }] }
};
const memory = (pointers: string[]) => ({ kind: "memory_entry", text: "Governed navigation summary.", evidence_pointers: pointers });

it("opens distinct memory evidence pointers and admits only a matching pinned source record", async () => {
  const runRecall = vi.fn().mockResolvedValue({ items: [
    { kind: "source_passage", evidence_pointers: ["ignored-source-pointer"] },
    memory(["statement", "statement"]), { object_kind: "memory_entry", evidence_pointers: ["same-root"] },
    { kind: "memory_entry", text: "Summary with no grounding." }
  ] });
  const runOpenPointer = vi.fn().mockResolvedValueOnce(capsule(JSON.stringify(bound)))
    .mockResolvedValueOnce(source).mockResolvedValueOnce(capsule(JSON.stringify(bound)));
  const result = await runGroundedMemoryNavigation({ query, isoClock: clock, knownRootIds: new Set(), runRecall, runOpenPointer });
  expect(runRecall).toHaveBeenCalledExactlyOnceWith({
    query, scope_class: "project", enumeration_policy: "native_query", result_kind_view: "memory_only",
    max_results: 8, response_view: "passage", protocol_version: 1, supports_source_evidence: true, source_observed_at: clock
  });
  expect(runOpenPointer.mock.calls.flat()).toEqual([
    { object_id: "statement", response_view: "full" },
    { source_target: openTarget, start_offset: 0, byte_budget: 4_096, adjacent_turns: 0, response_view: "full", include_issued_spans: true },
    { object_id: "same-root", response_view: "full" }
  ]);
  expect(result).toMatchObject({ memoryHits: 3, capsuleOpens: 2, boundStatements: 2, sourceOpens: 1,
    groundedCount: 1, failures: 0, openPointerFailures: 0, errors: [],
    passages: [{ objectId: openTarget.root_id, rootId: openTarget.root_id, objectKind: "source_evidence", pinned: true, content: text }]
  });
  expect(result.passages[0]).toMatchObject({ label: undefined, deliveryId: undefined, continuity: undefined });
});

it("bounds attempts and distinguishes failed calls from rejected evidence and known roots", async () => {
  const runRecall = vi.fn().mockResolvedValue({ items: [memory(["invalid", "invalid", "non-source", "known", "refused", "too-late"])] });
  const runOpenPointer = vi.fn()
    .mockResolvedValueOnce(capsule("narrative gist"))
    .mockResolvedValueOnce(capsule(JSON.stringify({ ...bound, source_target: { ...bound.source_target, root_kind: "evidence_capsule" } })))
    .mockResolvedValueOnce(capsule(JSON.stringify(bound)))
    .mockRejectedValueOnce(new Error("capsule read refused"));
  const result = await runGroundedMemoryNavigation({
    query, knownRootIds: new Set([openTarget.root_id]), runRecall, runOpenPointer
  });
  expect(runOpenPointer.mock.calls.map(([args]) => args.object_id)).toEqual(["invalid", "non-source", "known", "refused"]);
  expect(result).toEqual({ passages: [], memoryHits: 1, capsuleOpens: 4, boundStatements: 1, sourceOpens: 0,
    groundedCount: 0, failures: 3, openPointerFailures: 1,
    errors: ["capsule invalid: invalid bound source statement", "capsule non-source: invalid bound source statement",
      "capsule refused: capsule read refused"]
  });
});

it.each([
  ["unpinned bytes", { ...source, content: { ...source.content, issued_spans: [] } }],
  ["wrong object kind", { ...source, content: { ...source.content, object_kind: "memory_entry" } }],
  ["wrong root", { ...source, target: { ...source.target, root_id: "other-record" } }],
  ["blank text", { ...source, content: { ...source.content, content: " " } }]
])("rejects a source open with %s", async (_case, response) => {
  const runOpenPointer = vi.fn().mockResolvedValueOnce(capsule(JSON.stringify(bound))).mockResolvedValueOnce(response);
  const result = await runGroundedMemoryNavigation({
    query, knownRootIds: new Set(), runRecall: async () => ({ items: [memory(["statement"])] }), runOpenPointer
  });
  expect(result).toMatchObject({ passages: [], sourceOpens: 1, groundedCount: 0, failures: 1, openPointerFailures: 0 });
});

it("runs one Step 2 probe, audits both pointer calls and passes only the grounded witness to final curation", async () => {
  const items = Array.from({ length: 17 }, (_, i) => ({ kind: "source_passage", root_id: `known-${i}`, content: `Source ${i}.` }));
  const runRecall = vi.fn().mockResolvedValueOnce({ items }).mockResolvedValueOnce({ items: [] })
    .mockResolvedValueOnce({ items: [memory(["statement", "refused"])] });
  const runOpenPointer = vi.fn().mockResolvedValueOnce(capsule(JSON.stringify(bound))).mockResolvedValueOnce(source)
    .mockRejectedValueOnce(new Error("unavailable"));
  const result = await runPublicQaNavigation({
    question: "When was the beacon checked?", questionDate: clock, runRecall, runOpenPointer,
    selectorChat: async (system, prompt) => {
      if (system === CURATOR_SYSTEM) return JSON.stringify({ keep: items.slice(0, 16).map((_, i) => i + 1), bridge_query: query });
      if (system === FINAL_CURATOR_SYSTEM) {
        expect(prompt).toContain(`[#17] ${text}`);
        expect(prompt).not.toContain(bound.statement.text);
        expect(prompt).not.toContain(memory([]).text);
        return '{"reasoning":"The new source gives the time.","keep":[17]}';
      }
      return '{"relevant":[1]}';
    }
  });
  expect(runRecall.mock.calls.map(([args]) => [args.result_kind_view, args.query]))
    .toEqual([["source_only", "When was the beacon checked?"], ["source_only", query], ["memory_only", query]]);
  expect(runOpenPointer).toHaveBeenCalledTimes(3);
  expect(result.stats).toMatchObject({ observationStepsUsed: 2, step2NovelCount: 1, curatorCalls: 2,
    openPointerAttempts: 3, openPointerCalls: 2, openPointerFailures: 1,
    nav_memory_probes_total: 1, nav_memory_grounded_total: 1, nav_memory_novel_total: 1
  });
  expect(result.stats.timings.step2_memory_nav_ms).toBeGreaterThan(0);
  expect(result.stats.actionLog.filter(({ kind }) => kind === "memory_nav_probe")).toMatchObject([
    { step: 2, status: "ok", novelCount: 1, detail: { query, memoryHits: 1, boundStatements: 1, groundedCount: 1, failures: 1 } }
  ]);
  expect(result.delivered).toMatchObject([{ content: text, pinned: true }]);
});
