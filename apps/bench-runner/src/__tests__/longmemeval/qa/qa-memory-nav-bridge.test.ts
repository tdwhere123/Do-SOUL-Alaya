import { expect, it, vi } from "vitest";
import type { BoundSourceStatement } from "@do-soul/alaya-protocol";
import { buildQaAnswerContextReceipt } from "../../../runs/qa/qa-answer-context.js";
import { runGroundedMemoryNavigation } from "../../../runs/qa/qa-memory-nav-bridge.js";
import { runPublicQaNavigation } from "../../../runs/qa/qa-public-navigator.js";
import { collectOpenedQaPassages } from "../../../runs/qa/qa-public-recall.js";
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
function openedSource(content: string, start: number, pin = "0123456789abcdef") {
  const size = Buffer.byteLength(content);
  const extent = { ...span, content_start: start, content_end: start + size };
  return {
    target: { ...bound.source_target, span: extent },
    content: { object_kind: "source_evidence", content, span: extent, issued_spans: [{
      span_id: `sp_${pin}_S1`, kind: "exposure", text: content,
      abs_start: start, abs_end: start + size, rel_start: 0, rel_end: size
    }] }
  };
}
const source = openedSource(text, 0);
const memory = (pointers: string[]) => ({ kind: "memory_entry", text: "Governed navigation summary.", evidence_pointers: pointers });

it("opens distinct memory evidence pointers and admits only a matching pinned source record", async () => {
  const runRecall = vi.fn().mockResolvedValue({ items: [
    { kind: "source_passage", evidence_pointers: ["ignored-source-pointer"] },
    memory(["statement", "statement"]), { object_kind: "memory_entry", evidence_pointers: ["same-root"] },
    { kind: "memory_entry", text: "Summary with no grounding." }
  ] });
  const runOpenPointer = vi.fn().mockResolvedValueOnce(capsule(JSON.stringify(bound)))
    .mockResolvedValueOnce(source).mockResolvedValueOnce(capsule(JSON.stringify(bound)));
  const result = await runGroundedMemoryNavigation({ query, isoClock: clock, knownCovered: [], runRecall, runOpenPointer });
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
    groundedCount: 1, corroborated: [], corroboratedCount: 0,
    fullBoundCoverageCount: 1, partialBoundCoverageCount: 0, failures: 0, openPointerFailures: 0, errors: [],
    passages: [{ objectId: openTarget.root_id, rootId: openTarget.root_id, objectKind: "source_evidence", pinned: true, content: text }]
  });
  expect(result.passages[0]).toMatchObject({ label: undefined, deliveryId: undefined, continuity: undefined });
});

it("bounds attempts and reuses a matching pinned passage for an already covered span", async () => {
  const known = collectOpenedQaPassages(source).passage!;
  const runRecall = vi.fn().mockResolvedValue({ items: [memory(["invalid", "invalid", "non-source", "known", "refused", "too-late"])] });
  const runOpenPointer = vi.fn()
    .mockResolvedValueOnce(capsule("narrative gist"))
    .mockResolvedValueOnce(capsule(JSON.stringify({ ...bound, source_target: { ...bound.source_target, root_kind: "evidence_capsule" } })))
    .mockResolvedValueOnce(capsule(JSON.stringify(bound)))
    .mockRejectedValueOnce(new Error("capsule read refused"));
  const result = await runGroundedMemoryNavigation({
    query, knownCovered: [known], runRecall, runOpenPointer
  });
  expect(runOpenPointer.mock.calls.map(([args]) => args.object_id)).toEqual(["invalid", "non-source", "known", "refused"]);
  expect(result).toEqual({ passages: [], corroborated: [known], corroboratedCount: 1,
    memoryHits: 1, capsuleOpens: 4, boundStatements: 1, sourceOpens: 0,
    groundedCount: 0, fullBoundCoverageCount: 0, partialBoundCoverageCount: 0, failures: 3, openPointerFailures: 1,
    errors: ["capsule invalid: invalid bound source statement", "capsule non-source: invalid bound source statement",
      "capsule refused: capsule read refused"]
  });
  expect(result.corroborated[0]).toBe(known);
});

it("grounds the bound start, retries a rejected window and counts full and partial same-root reads", async () => {
  const forSpan = (start: number, end: number) => capsule(JSON.stringify({ ...bound, source_span: [start, end] }));
  const runOpenPointer = vi.fn()
    .mockResolvedValueOnce(forSpan(5_000, 5_120)).mockResolvedValueOnce(openedSource("x".repeat(120), 5_001))
    .mockResolvedValueOnce(forSpan(5_000, 5_120)).mockResolvedValueOnce(openedSource("a".repeat(120), 5_000))
    .mockResolvedValueOnce(forSpan(8_000, 8_100)).mockResolvedValueOnce(openedSource("b".repeat(100), 8_000))
    .mockResolvedValueOnce(forSpan(12_000, 22_000)).mockResolvedValueOnce(openedSource("c".repeat(8_192), 12_000));
  const result = await runGroundedMemoryNavigation({
    query, knownCovered: [collectOpenedQaPassages(openedSource("a", 5_000)).passage!], runOpenPointer,
    runRecall: async () => ({ items: [memory(["first", "retry", "separate-window", "long-window"])] })
  });
  expect(runOpenPointer.mock.calls.flat().filter((args) => args.source_target)).toEqual([
    [5_000, 4_096], [5_000, 4_096], [8_000, 4_096], [12_000, 8_192]
  ].map(([start_offset, byte_budget]) => ({
    source_target: openTarget, start_offset, byte_budget, adjacent_turns: 0, response_view: "full", include_issued_spans: true
  })));
  expect(result.passages.map(({ byteSpan }) => byteSpan)).toEqual([[5_000, 5_120], [8_000, 8_100], [12_000, 20_192]]);
  expect(result).toMatchObject({ boundStatements: 4, sourceOpens: 4, groundedCount: 3, fullBoundCoverageCount: 2,
    partialBoundCoverageCount: 1, failures: 1, openPointerFailures: 0 });
});

it("retries a bound interval after its source pointer call fails", async () => {
  const statement = capsule(JSON.stringify(bound));
  const runOpenPointer = vi.fn().mockResolvedValueOnce(statement).mockRejectedValueOnce(new Error("source unavailable"))
    .mockResolvedValueOnce(statement).mockResolvedValueOnce(source);
  const result = await runGroundedMemoryNavigation({
    query, knownCovered: [], runOpenPointer, runRecall: async () => ({ items: [memory(["first", "retry"])] })
  });
  expect(result).toMatchObject({ sourceOpens: 2, groundedCount: 1, fullBoundCoverageCount: 1, failures: 1, openPointerFailures: 1 });
});

it.each([
  ["unpinned bytes", { ...source, content: { ...source.content, issued_spans: [] } }],
  ["wrong object kind", { ...source, content: { ...source.content, object_kind: "memory_entry" } }],
  ["wrong root", { ...source, target: { ...source.target, root_id: "other-record" } }],
  ["wrong version", { ...source, target: { ...source.target, source_version: "2" } }],
  ["wrong digest", { ...source, target: { ...source.target, content_digest: `sha256:${"a".repeat(64)}` } }],
  ["blank text", { ...source, content: { ...source.content, content: " " } }]
])("rejects a source open with %s", async (_case, response) => {
  const runOpenPointer = vi.fn().mockResolvedValueOnce(capsule(JSON.stringify(bound))).mockResolvedValueOnce(response);
  const result = await runGroundedMemoryNavigation({
    query, knownCovered: [], runRecall: async () => ({ items: [memory(["statement"])] }), runOpenPointer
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
        return '{"keep":[17],"coverage":"The new source gives the time."}';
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
    { step: 2, status: "ok", novelCount: 1, detail: { query, memoryHits: 1, boundStatements: 1, groundedCount: 1,
      fullBoundCoverageCount: 1, partialBoundCoverageCount: 0, capsuleOpens: 2, sourceOpens: 1, openPointerFailures: 1, failures: 1 } }
  ]);
  expect(result.delivered).toMatchObject([{ content: text, pinned: true }, ...items.slice(0, 15).map(({ content }) => ({ content }))]);
});

it.each([[1, true], [14, true], [1, false]] as const)(
  "restores vetted witnesses with %d unvetted bridge hits and a valid final selection=%s", async (bridgeCount, finalKeep) => {
  const primary = "The beacon was inspected this week.";
  const kept = "Which inspection interval does the log cover?";
  const focal = "The directory labels the entry as a routine inspection.";
  const adjacent = "The inspection started before sunrise.";
  const keptSpan = { content_start: 0, content_end: kept.length };
  const bridges = Array.from({ length: bridgeCount }, (_, i) => ({ content: `Unrelated catalog entry ${i + 1}.` }));
  const unvetted = openedSource("The stock list includes tarps.", 100, "fedcba9876543210");
  const unvettedBound = { ...bound, source_span: [100, unvetted.target.span.content_end] };
  const runRecall = vi.fn().mockResolvedValueOnce({
    delivery_id: "primary",
    items: [{ label: "R01", content: primary }, { label: "R02", target: source.target, ...source.content },
      { label: "R03", content: kept, span: keptSpan }],
    directory: [{ label: "R04", line: "Beacon log notation" }]
  }).mockResolvedValueOnce({ items: bridges }).mockResolvedValueOnce({ items: [memory(["known", "unvetted"])] });
  const runOpenPointer = vi.fn().mockResolvedValueOnce({ content: { content: focal } }).mockResolvedValueOnce({
    content: { content: kept, span: keptSpan },
    adjacent_context: [{ relation: "next_round_in_session", step: 1, content: adjacent }]
  }).mockResolvedValueOnce(capsule(JSON.stringify(bound))).mockResolvedValueOnce(capsule(JSON.stringify(unvettedBound)))
    .mockResolvedValueOnce(unvetted);
  const selectorChat = vi.fn(async (system: string, prompt: string) => {
    if (system === CURATOR_SYSTEM) return JSON.stringify({ keep: [4], expand_adjacent: [4], bridge_query: query });
    if (system === FINAL_CURATOR_SYSTEM) {
      expect(prompt.match(/^\[#\d+/gmu)).toHaveLength(bridgeCount + 6);
      expect(prompt).toContain(kept);
      expect(prompt).toContain(focal);
      expect(prompt).toContain(text);
      expect(prompt).toContain(bridges[0]!.content);
      expect(prompt).toContain(unvetted.content.content);
      return JSON.stringify({ keep: finalKeep ? [1] : [], coverage: "The log identifies the interval." });
    }
    return '{"relevant":[1],"open_directory":["R04"]}';
  });
  const result = await runPublicQaNavigation({
    question: "When was the beacon inspected?", questionDate: clock, runRecall, runOpenPointer, selectorChat
  });
  expect(result.stats).toMatchObject({ executionStopReason: "step_budget_exhausted", curatorCalls: 2 });
  expect(result.stats.actionLog).toContainEqual({ step: 2, kind: "final_curator", status: finalKeep ? "ok" : "empty", novelCount: 0 });
  expect(runOpenPointer.mock.calls.flat()).toEqual([
    expect.objectContaining({ label: "R04", adjacent_window: "byte_budget" }),
    expect.objectContaining({ label: "R03", adjacent_window: "byte_budget" }),
    { object_id: "known", response_view: "full" },
    { object_id: "unvetted", response_view: "full" },
    expect.objectContaining({ source_target: openTarget, start_offset: 100 })
  ]);
  expect(result.delivered.map(({ content }) => content)).toEqual(finalKeep
    ? [kept, adjacent, text, focal, primary] : [kept, text, focal, primary, adjacent]);
  expect(result.delivered[0]?.continuity?.turnOffset).toBe(0);
  const receipt = buildQaAnswerContextReceipt(result.delivered);
  expect(receipt).toMatchObject({ clipped: false, replayVerified: true });
  expect(receipt.exposures).toContainEqual(expect.objectContaining({ pinned: true, slicePins: ["0123456789abcdef"] }));
});

it("shows every swept turn and delivers only selected turns, dialogue partners, and vetted focals", async () => {
  const dates = ["2025-07-01T00:00:00.000Z", clock];
  const sessions = ["a", "b"].map((session_id, i) => Array.from({ length: 20 }, (_, turn_index) => {
    const object_id = `${session_id}-${turn_index + 1}`;
    const content = `Session ${session_id}, turn ${turn_index + 1}. `.padEnd(140, "Conversation detail. ").trimEnd();
    const pin = `${session_id}${turn_index.toString(16).padStart(15, "0")}`;
    const opened = openedSource(content, 0, pin);
    return { ...opened.content, object_id, session_id, turn_index, recorded_at: dates[i],
      speaker: turn_index % 2 === 0 ? "user" : "assistant", target: { ...opened.target, root_id: object_id } };
  }));
  const focals = sessions.map((turns, index) => ({ ...turns[1]!, label: `R0${index + 1}` }));
  const windows = sessions.map((turns) => ({
    content: turns[1],
    adjacent_context: turns.flatMap((passage, index) => index === 1 ? [] : [{
      relation: index < 1 ? "prev_round_in_session" : "next_round_in_session", step: Math.abs(index - 1), passage
    }])
  }));
  const bridge = "Unrelated supplier directory entry.";
  const runRecall = vi.fn().mockResolvedValueOnce({ delivery_id: "primary", items: focals })
    .mockResolvedValueOnce({ items: [{ content: bridge }] }).mockResolvedValueOnce({ items: [memory(["statement"])] });
  const runOpenPointer = vi.fn().mockResolvedValueOnce(windows[0]).mockResolvedValueOnce(windows[1])
    .mockResolvedValueOnce(capsule(JSON.stringify(bound))).mockResolvedValueOnce(source);
  const result = await runPublicQaNavigation({
    question: "What did both sessions record?", questionDate: clock, runRecall, runOpenPointer,
    selectorChat: async (system, prompt) => {
      if (system === CURATOR_SYSTEM) return JSON.stringify({ keep: [1, 2], expand_adjacent: [1, 2], bridge_query: query });
      if (system === FINAL_CURATOR_SYSTEM) {
        const numbered = prompt.split("\n").filter((line) => line.startsWith("[#"));
        expect(numbered).toHaveLength(42);
        expect(numbered.slice(0, 40)).toEqual(sessions.flat().map(({ speaker, content }, i) =>
          `[#${i + 1} | speaker=${speaker}] ${content}`));
        expect(prompt.split("\n").filter((line) => line.startsWith("[Session")))
          .toEqual(dates.map((date) => `[Session | recorded=${date} | 20 turns]`));
        expect(numbered[40]).toContain(bridge);
        expect(numbered[41]).toContain(text);
        return '{"keep":[14,31],"coverage":"One direct witness from each session."}';
      }
      return '{"relevant":[1]}';
    }
  });
  expect(runOpenPointer.mock.calls.slice(0, 2).flat()).toEqual(focals.map(({ label }) =>
    expect.objectContaining({ delivery_id: "primary", label, adjacent_window: "byte_budget", byte_budget: 4_096 })));
  expect(result.stats.actionLog).toEqual(expect.arrayContaining([
    expect.objectContaining({ kind: "bridge_query", status: "ok", novelCount: 1 }),
    expect.objectContaining({ kind: "memory_nav_probe", status: "ok", novelCount: 1 })
  ]));
  expect(result.delivered.map(({ objectId }) => objectId)).toEqual(["a-14", "b-11", "a-13", "a-15", "b-10", "b-12", "a-2", "b-2"]);
  const receipt = buildQaAnswerContextReceipt(result.delivered);
  expect(receipt).toMatchObject({ clipped: false, replayVerified: true });
  expect(receipt.exposures.filter(({ pinned }) => !pinned)).toHaveLength(0);
  const expected = [focals[0], ...sessions[0]!.slice(12, 15), focals[1], ...sessions[1]!.slice(9, 12)];
  expect(receipt.deliveredTexts).toEqual(expected.map((turn) => turn!.content));
  expect(receipt.exposures.map(({ objectId, slicePins }) => [objectId, slicePins])).toEqual(expected.map((turn) =>
    [turn!.object_id, [turn!.issued_spans[0]!.span_id.slice(3, -3)]]));
  expect(receipt.context).not.toContain(bridge);
  expect(receipt.context).not.toContain(text);
});

it("curates a dropped corroborated witness even when Step 2 opens no new source evidence", async () => {
  const kept = "The beacon is checked regularly.";
  const runRecall = vi.fn().mockResolvedValueOnce({ items: [{ content: kept }, { target: source.target, ...source.content }] })
    .mockResolvedValueOnce({ items: [] }).mockResolvedValueOnce({ items: [memory(["known", "also-known"])] });
  const runOpenPointer = vi.fn().mockResolvedValue(capsule(JSON.stringify(bound)));
  const result = await runPublicQaNavigation({
    question: "When was the beacon checked?", questionDate: clock, runRecall, runOpenPointer,
    selectorChat: async (system, prompt) => {
      if (system === CURATOR_SYSTEM) return JSON.stringify({ keep: [1], bridge_query: query });
      if (system === FINAL_CURATOR_SYSTEM) {
        expect(prompt).toContain(text);
        return '{"keep":[1],"coverage":"This witness confirms there was an inspection."}';
      }
      return '{"relevant":[1]}';
    }
  });
  expect(runOpenPointer.mock.calls.flat()).toEqual([
    { object_id: "known", response_view: "full" }, { object_id: "also-known", response_view: "full" }
  ]);
  expect(result.stats).toMatchObject({ executionStopReason: "step_budget_exhausted", step2NovelCount: 0, curatorCalls: 2 });
  expect(result.stats.actionLog).toContainEqual(expect.objectContaining({
    kind: "memory_nav_probe", status: "ok", novelCount: 0,
    detail: expect.objectContaining({ sourceOpens: 0, groundedCount: 0, corroboratedCount: 1 })
  }));
  expect(result.delivered).toMatchObject([{ content: kept }, { content: text, pinned: true }]);
});
