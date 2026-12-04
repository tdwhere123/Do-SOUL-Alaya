import { afterEach, expect, it, vi } from "vitest";
import { encodeSourceDisclosure } from "@do-soul/alaya-protocol";
import {
  buildQaAnswerContextReceipt, MAX_QA_CONTEXT_CHARS, packQaPassagesWithinBudget, resolveQaContextCharCap
} from "../../../runs/qa/qa-answer-context.js";
import { qaEvidenceHeader, qaEvidenceMetadata } from "../../../runs/qa/qa-evidence-metadata.js";
import { extractReaderFinalAnswer, scoreQaQuestion } from "../../../runs/qa/qa-harness.js";
import { collectOpenedQaPassages, collectPublicQaEvidence, deduplicateQaPassages } from "../../../runs/qa/qa-public-recall.js";

afterEach(() => vi.unstubAllEnvs());

it("renders verbatim memories in recorded order and respects known same-session turns and natural ties", () => {
  const later = "2023-05-26T05:26:00.000Z";
  const earlier = "2023-05-25T05:26:00.000Z";
  const { context, exposures, deliveredTexts, clipped } = buildQaAnswerContextReceipt([
    { objectId: "later", content: "Late.", recordedAt: later, eventDate: "2020-01-01", speaker: "Assistant" },
    { objectId: "second", content: "  Reply.\n", recordedAt: earlier, speaker: "Assistant", sessionId: "s", turnIndex: 2 },
    { objectId: "other", content: "Another turn.", recordedAt: earlier },
    { objectId: "first", content: "Exact\nline.", recordedAt: earlier, speaker: "User", sessionId: "s", turnIndex: 1 },
    { objectId: "undated", content: "No known recording time." }
  ]);
  expect(context).toBe([
    "[Memory 1 | recorded=2023-05-25T05:26:00.000Z (2023-05-25 Thu) | speaker=User]\nExact\nline.",
    "[Memory 2 | recorded=2023-05-25T05:26:00.000Z (2023-05-25 Thu)]\nAnother turn.",
    "[Memory 3 | recorded=2023-05-25T05:26:00.000Z (2023-05-25 Thu) | speaker=Assistant]\n  Reply.\n",
    "[Memory 4 | recorded=2023-05-26T05:26:00.000Z (2023-05-26 Fri) | event=2020-01-01 (Wed) | speaker=Assistant]\nLate.",
    "[Memory 5]\nNo known recording time."
  ].join("\n\n"));
  expect(context).not.toMatch(/\[Public calculation\]|stance=|R23@delivery_|span=/u);
  expect(deliveredTexts).toEqual(["Exact\nline.", "Another turn.", "  Reply.\n", "Late.", "No known recording time."]);
  expect(exposures[0]).toMatchObject({ objectId: "first", contentChars: 11, includedContentChars: 11 });
  expect(clipped).toBe(false);
});

it("audits actual exposed characters at the Reader cap without splitting Unicode", () => {
  const prefix = "x".repeat(17_988);
  const { context, exposures, deliveredTexts, clipped } = buildQaAnswerContextReceipt([
    { objectId: "a", content: prefix + "😀" }, { objectId: "b", content: "Unseen." }
  ]);
  expect(context).toBe("[Memory 1]\n" + prefix);
  expect(deliveredTexts).toEqual([prefix]);
  expect(exposures.map(({ includedContentChars }) => includedContentChars)).toEqual([prefix.length, 0]);
  expect(clipped).toBe(true);
});

it("orders tied opened neighborhoods and page label chains while retaining other slots", () => {
  const opened = (turnOffset: number) => ({ objectId: `open${turnOffset}`, content: `open${turnOffset}`,
    continuity: { turnOffset, anchorDeliveryId: "delivery_open", anchorLabel: "R01" } });
  const reply = { objectId: "reply", content: "Reply", deliveryId: "delivery_page", label: "R02",
    continuity: { prevLabel: "R01" } };
  const question = { objectId: "ask", content: "Ask", deliveryId: "delivery_page", label: "R01",
    continuity: { nextLabel: "R02" } };
  const unrelated = { objectId: "other", content: "Other", deliveryId: "delivery_other", label: "R02" };
  const receipt = buildQaAnswerContextReceipt([
    opened(2), reply, unrelated, opened(0), opened(-2), question, opened(1), opened(-1)
  ]);
  expect(receipt.deliveredTexts).toEqual(["open-2", "Ask", "Other", "open-1", "open0", "Reply", "open1", "open2"]);
  expect(receipt.replayVerified).toBe(true);
});

it("keeps same-day same-speaker substrings on distinct roots in both orders", () => {
  const recordedAt = "2023-05-25T05:26:00.000Z";
  const text = "The eastern main gate of the botanical garden opens again after noon.";
  const excerpt = {
    objectId: "a", rootId: "a", content: text, byteSpan: [0, text.length] as const, recordedAt, speaker: "User"
  };
  const content = `Check the posted notice. ${text}`;
  const complete = {
    ...excerpt, objectId: "b", rootId: "b", content, byteSpan: [0, content.length] as const
  };
  expect(deduplicateQaPassages([excerpt, complete])).toEqual([excerpt, complete]);
  expect(deduplicateQaPassages([complete, excerpt])).toEqual([complete, excerpt]);
});

it("uses all physical intervals and keeps conflicting source versions and digests distinct", () => {
  const base = { rootId: "root", sourceVersion: "1", contentDigest: "one" };
  const partial = { ...base, objectId: "partial", content: "a\nz", fragments: [
    { startByte: 0, endByte: 1, text: "a", issuedSpanIds: [] },
    { startByte: 9, endByte: 10, text: "z", issuedSpanIds: [] }
  ] };
  const whole = { ...base, objectId: "whole", content: "abcdefghiz", byteSpan: [0, 10] as const };
  const prefix = { ...whole, objectId: "prefix", content: "abcdefgh", byteSpan: [0, 8] as const };
  const version = { ...whole, sourceVersion: "2" };
  const digest = { ...whole, contentDigest: "two" };
  const wrongExtent = { ...whole, objectId: "wrong-extent", content: "abc" };
  const rootOnly = { ...prefix, sourceVersion: undefined, contentDigest: undefined };
  expect(deduplicateQaPassages([partial, prefix])).toEqual([partial, prefix]);
  expect(deduplicateQaPassages([partial, whole, version, digest])).toEqual([whole, version, digest]);
  expect(deduplicateQaPassages([whole, partial])).toEqual([whole]);
  expect(deduplicateQaPassages([partial, wrongExtent, rootOnly])).toEqual([partial, wrongExtent, rootOnly]);
  expect(deduplicateQaPassages([whole, rootOnly])).toEqual([whole, rootOnly]);
});

it("requires exact legacy object identity when a repeated address has no coordinates", () => {
  const prior = { objectId: "a", deliveryId: "delivery_1", label: "R01", content: " one   clue " };
  const duplicate = { ...prior, content: "one clue" };
  const distinct = { ...duplicate, objectId: "b" };
  const extra = { ...prior, objectId: "c", content: "one clue and another" };
  expect(deduplicateQaPassages([prior, duplicate, distinct, extra])).toEqual([prior, distinct, extra]);
});

const pin = "0123456789abcdef";
const otherPin = "fedcba9876543210";

function wireFragment(text: string, startByte: number, slicePin: string, role = "user") {
  const size = Buffer.byteLength(text, "utf8");
  return {
    start_byte: startByte, end_byte: startByte + size, text, recorded_role: role,
    issued_spans: [{
      span_id: `sp_${slicePin}_S1`, kind: "exposure", abs_start: startByte, abs_end: startByte + size,
      rel_start: 0, rel_end: size, text
    }]
  };
}

it.each([0, 1])("packs pinned fragments across the tenth header boundary (character shortfall %d)", (shortfall) => {
  const items = Array.from({ length: 10 }, (_, turnIndex) => ({
    object_id: `turn-${turnIndex}`, turn_index: turnIndex, session_id: "same-session",
    fragments: [wireFragment(`Turn ${turnIndex} 😀`, 0, turnIndex.toString(16).padStart(16, "a")),
      wireFragment("Additional detail", 100, turnIndex.toString(16).padStart(16, "b"))]
  }));
  const passages = collectPublicQaEvidence({ items }).passages.map((passage) => ({
    ...passage, content: "stale flattened copy".repeat(1_000)
  }));
  const rendered = (rows: typeof items) => rows.map(({ fragments }, i) =>
    `[Memory ${i + 1} | speaker=user]\n${fragments.map(({ text }) => text).join("\n")}`).join("\n\n");
  const cap = rendered(items).length - shortfall;
  vi.stubEnv("ALAYA_BENCH_QA_CONTEXT_CHARS", `${cap}.9`);
  const oversized = { objectId: "oversized", content: "x".repeat(cap) };
  const empty = { objectId: "empty", content: "" };
  const packed = packQaPassagesWithinBudget([[...passages.slice(1).reverse(), oversized, empty, passages[0]!]]);
  expect(resolveQaContextCharCap()).toBe(cap);
  expect(packed.delivered).toHaveLength(10 - shortfall);
  const receipt = buildQaAnswerContextReceipt(packed.delivered, undefined, packed.bundleDelivery);
  expect(receipt.context).toBe(rendered(items.slice(shortfall)));
  expect(receipt).toMatchObject({ clipped: false, replayVerified: true });
  expect(receipt.exposures.map(({ pinned, slicePins }) => ({ pinned, slicePins }))).toEqual(
    items.slice(shortfall).map(({ fragments }) => ({
      pinned: true, slicePins: fragments.map(({ issued_spans }) => issued_spans[0]!.span_id.slice(3, -3))
    }))
  );
});

it("continues scanning at the passage limit for an upgrade of a selected witness", () => {
  const fragments = [wireFragment("Pinned detail", 0, pin)];
  const [pinned] = collectPublicQaEvidence({ items: [{ fragments, source_target: {
    root_id: "root", source_version: "1", content_digest: "digest"
  } }] }).passages;
  const unpinned = { ...pinned!, pinned: false, fragments: undefined };
  const unrelated = { objectId: "unrelated", content: "Other detail" };
  const packed = packQaPassagesWithinBudget([[unpinned], [unrelated, pinned!]], { maxPassages: 1 });
  expect(packed.delivered).toEqual([pinned]);
  expect(buildQaAnswerContextReceipt(packed.delivered, undefined, packed.bundleDelivery)).toMatchObject({
    clipped: false, replayVerified: true, exposures: [{ pinned: true, slicePins: [pin] }]
  });
});

it("keeps a complete witness ahead of an oversized fallback across tiers", () => {
  vi.stubEnv("ALAYA_BENCH_QA_CONTEXT_CHARS", String(MAX_QA_CONTEXT_CHARS + 1));
  const first = { objectId: "first", content: "x".repeat(20_000) };
  const second = { objectId: "second", content: "x".repeat(1_000) };
  expect(resolveQaContextCharCap()).toBe(18_000);
  const packed = packQaPassagesWithinBudget([[first], [second]]);
  expect(packed.delivered).toEqual([second]);
  expect(buildQaAnswerContextReceipt(packed.delivered, undefined, packed.bundleDelivery))
    .toMatchObject({ clipped: false, usedPartialFallback: false });
  const fallback = packQaPassagesWithinBudget([[first]]);
  expect(fallback.delivered).toEqual([first]);
  expect(buildQaAnswerContextReceipt(fallback.delivered, undefined, fallback.bundleDelivery))
    .toMatchObject({ clipped: true, usedPartialFallback: true, dependencyVerification: { allSatisfied: false } });
});

it("preserves Unicode fragment coordinates, roles and slice pin containment across deliveries", () => {
  const first = wireFragment("港口😀", 12, pin);
  const second = wireFragment("Le port.", 70, otherPin, "assistant");
  const subspan = { span_id: `sp_${pin}_S2`, kind: "line", abs_start: 12, abs_end: 18,
    rel_start: 0, rel_end: 6, text: "港口" };
  const fullFirst = { ...first, issued_spans: [...first.issued_spans, subspan] };
  const [single] = collectPublicQaEvidence({ items: [{ fragments: [first] }] }).passages;
  const [whole] = collectPublicQaEvidence({ items: [{ fragments: [fullFirst, second] }] }).passages;
  expect(whole).toMatchObject({ pinned: true, content: "港口😀\nLe port.", fragments: [
    { startByte: 12, endByte: 22, text: "港口😀", recordedRole: "user", exposureSpanId: `sp_${pin}_S1`,
      slicePin: pin, issuedSpanIds: [`sp_${pin}_S1`, `sp_${pin}_S2`] },
    { startByte: 70, endByte: 78, text: "Le port.", recordedRole: "assistant", slicePin: otherPin }
  ] });
  expect(whole?.byteSpan).toBeUndefined();
  expect(single?.byteSpan).toEqual([12, 22]);
  expect(deduplicateQaPassages([single!, whole!])).toEqual([whole]);
  expect(deduplicateQaPassages([whole!, single!])).toEqual([whole]);
  const pinned = { ...whole!, rootId: "r", sourceVersion: "1", contentDigest: "digest" };
  const unfurnished = { ...pinned, pinned: false, fragments: pinned.fragments!.map((fragment) =>
    ({ ...fragment, slicePin: undefined, exposureSpanId: undefined, issuedSpanIds: [] })) };
  expect(deduplicateQaPassages([unfurnished, pinned])).toEqual([pinned]);
  const ordered = { ...pinned, continuity: { turnOffset: 0, anchorDeliveryId: "delivery_open", anchorLabel: "R01" } };
  expect(deduplicateQaPassages([pinned, ordered])).toEqual([ordered]);
});

it("replays each exact encoded memory and records pinned bytes only for wholly included entries", () => {
  const first = wireFragment("Same\n\n[Memory 2]\n内", 0, pin);
  const second = wireFragment("😀", 100, otherPin);
  const [passage] = collectPublicQaEvidence({ items: [{ fragments: [first, second], source_target: {
    root_id: "root", source_version: "1", content_digest: "digest"
  } }] }).passages;
  const text = `${first.text}\n${second.text}`;
  const repeated = { objectId: "other", content: first.text };
  const context = buildQaAnswerContextReceipt([{ ...passage!, content: "stale flattened copy" }, repeated]);
  expect(context.context).toBe(`[Memory 1 | speaker=user]\n${text}\n\n[Memory 2]\n${first.text}`);
  expect(context.deliveredTexts).toEqual([text, first.text]);
  expect(context.exposures[0]).toMatchObject({
    pinned: true, clipped: false, spanIds: [`sp_${pin}_S1`, `sp_${otherPin}_S1`], slicePins: [pin, otherPin],
    byteSpans: [[0, first.end_byte], [100, second.end_byte]], rootId: "root", sourceVersion: "1", contentDigest: "digest"
  });
  expect(context.replayVerified).toBe(true);

  vi.stubEnv("ALAYA_BENCH_QA_CONTEXT_CHARS", String(context.context.indexOf("😀") + 1));
  const clipped = buildQaAnswerContextReceipt([passage!]);
  expect(clipped.deliveredTexts).toEqual([`${first.text}\n`]);
  expect(clipped.exposures[0]).toMatchObject({ pinned: false, clipped: true, spanIds: [], slicePins: [] });
  expect(clipped.replayVerified).toBe(true);
});

it("reports failed replay for a claimed pin without a matching exposure handle", () => {
  const receipt = buildQaAnswerContextReceipt([{
    objectId: "a", content: "a", pinned: true, fragments: [
      { startByte: 0, endByte: 1, text: "a", exposureSpanId: `sp_${pin}_S1`, slicePin: otherPin, issuedSpanIds: [] }
    ]
  }]);
  expect(receipt.replayVerified).toBe(false);
});

it.each([
  { abs_start: 3 }, { abs_end: 7 }, { rel_start: 1 }, { rel_end: 3 }, { text: "x" }, { span_id: "S1" },
  { span_id: "sp_0123456789abcdef_S01" }, { span_id: "sp_0123456789ABCDEF_S1" }
])("rejects an issued exposure with invalid fields %j", (mismatch) => {
  const part = wireFragment("é", 2, pin);
  const good = wireFragment("confirm", 6, otherPin);
  const [candidate] = collectPublicQaEvidence({ items: [{ fragments: [
    { ...part, issued_spans: [{ ...part.issued_spans[0], ...mismatch }] }, good
  ] }] }).passages;
  expect(candidate).toMatchObject({ pinned: false, fragments: [
    { text: "é", issuedSpanIds: [] }, { text: "confirm", slicePin: otherPin }
  ] });
  expect(candidate?.fragments?.[0]?.exposureSpanId).toBeUndefined();
});

it("rejects clipped UTF-8 wire coordinates and extracts source version, digest and anchored offsets from full opens", () => {
  const part = wireFragment("前の質問", 0, pin);
  const neighbor = wireFragment("回答", 10, otherPin);
  const target = { root_id: "before", source_version: "2", content_digest: "digest", kind: "source_evidence" };
  const open = collectOpenedQaPassages({
    target, content: { content: part.text, issued_spans: part.issued_spans, span: { content_start: 0, content_end: part.end_byte } },
    adjacent_context: [{ relation: "next_round_in_session", step: 2, content: neighbor.text,
      target: { ...target, root_id: "after" }, issued_spans: neighbor.issued_spans,
      span: { content_start: 10, content_end: neighbor.end_byte } }]
  }, "delivery_open", "R04");
  expect(open.passage).toMatchObject({ rootId: "before", sourceVersion: "2", contentDigest: "digest", pinned: true,
    continuity: { turnOffset: 0, anchorDeliveryId: "delivery_open", anchorLabel: "R04" } });
  expect(open.adjacent).toMatchObject([{ offset: 2, passage: { rootId: "after", pinned: true,
    continuity: { turnOffset: 2, anchorDeliveryId: "delivery_open", anchorLabel: "R04" }, fragments: [{ startByte: 10 }] } }]);
  const [malformed] = collectPublicQaEvidence({ items: [{ fragments: [{ ...part, end_byte: part.end_byte - 1 }] }] }).passages;
  expect(malformed).toMatchObject({ pinned: false, fragments: [{ text: part.text, issuedSpanIds: [] }] });
});

it("prefers named wire speakers and accepts byte-window offsets through 32", () => {
  const caroline = { ...wireFragment("User: Caroline: Hello.", 0, pin), recorded_role: "user", speaker: "Caroline" };
  const melanie = { ...wireFragment("User: Melanie: Hi.", caroline.end_byte, otherPin), recorded_role: "user", speaker: "Melanie" };
  const { passages } = collectPublicQaEvidence({
    items: [{ label: "R01", fragments: [caroline] }, { label: "R02", fragments: [caroline, melanie] }],
    directory: [{ label: "R01", line: "Hello.", attribution: { recorded_role: "user" } }]
  });
  expect(passages[0]).toMatchObject({ speaker: "Caroline", fragments: [{ speaker: "Caroline", recordedRole: "user" }] });
  expect(passages[1]?.speaker).toBeUndefined();
  expect(buildQaAnswerContextReceipt(passages).context).toContain("speaker=Caroline]");
  expect(buildQaAnswerContextReceipt(passages).context).not.toContain("speaker=user]");
  const { passage, adjacent } = collectOpenedQaPassages({
    content: { content: caroline.text, speaker: "Caroline", recorded_role: "user" },
    adjacent_context: [0, 1.5, 5, 32, 33, "5"].map((step) => ({
      step, relation: "next_round_in_session", content: melanie.text, speaker: "Melanie", recorded_role: "user"
    }))
  });
  expect(passage?.speaker).toBe("Caroline");
  expect(adjacent.map(({ offset, passage }) => [offset, passage.speaker])).toEqual([[5, "Melanie"], [32, "Melanie"]]);
});

it("preserves an unknown source clock separately from recording time and excludes directory text", () => {
  const page = collectPublicQaEvidence({
    delivery_id: "delivery_example",
    results: [{ label: "R01", object_id: "a", content_preview: "An excerpt.",
      source_time: { kind: "unknown", reason: "unbound" }, recorded_at: "2023-05-25T00:00:00.000Z" }],
    member_index: [{ label: "R01", line: "Already read." }, { label: "R02", line: "Unread.", attribution: { recorded_role: "user" } }]
  });
  expect(page.passages).toMatchObject([{ objectId: "a", content: "An excerpt." }]);
  expect(page.passages[0]).toMatchObject({ sourceTime: undefined, eventDate: undefined, recordedAt: "2023-05-25T00:00:00.000Z" });
  expect(page.directory).toMatchObject([{ label: "R02", line: "Unread.", speaker: "user" }]);
});

it("merges shared and item disclosure while keeping distinct source, recording, and event clocks in the Reader receipt", () => {
  const sourceTime = "2025-05-25T00:00:00.000Z", recordedAt = "2025-05-26T00:00:00.000Z", eventDate = "2025-05-24";
  const { passages, rankedPointers } = collectPublicQaEvidence({
    shared_qualifiers: { source_disclosure: {
      material_kind: "original_body", source_binding: "checked_record", source_representation: { kind: "original_body" },
      validity: { kind: "open", from: sourceTime }, temporal_state: "within_interval",
      proof_use: { kind: "source_only", qualification: "not_current_proof" }
    } },
    items: [
      { kind: "memory_entry", label: "R01", text: "Unverified summary.", root_id: "pretend-source" },
      { object_kind: "memory_entry", label: "R02", content: "Another summary." },
      { target: { kind: "memory_entry", object_id: "memory-target" }, content: "A legacy memory summary." },
      { kind: "source_passage", label: "R03", content: "Raw source.", recorded_role: "user",
        source_time: { kind: "known", at: sourceTime }, recorded_at: recordedAt, event_date: eventDate,
        source_disclosure: { material_kind: "retained_excerpt" } }
    ]
  });
  const sourceDisclosure = { materialKind: "retained_excerpt", sourceBinding: "checked_record",
    sourceRepresentationKind: "original_body", validity: "open", temporalState: "within_interval", proofUse: "source_only" };
  expect(rankedPointers.map(({ objectKind }) => objectKind))
    .toEqual(["memory_entry", "memory_entry", "memory_entry", "source_evidence"]);
  expect(rankedPointers[0]?.sourceDisclosure).toBeUndefined();
  expect(passages).toMatchObject([{ label: "R03", sourceTime, recordedAt, eventDate, sourceDisclosure }]);
  const receipt = buildQaAnswerContextReceipt(passages);
  expect(receipt.exposures).toMatchObject([{ sourceTime, recordedAt, eventDate, sourceDisclosure }]);
  expect(receipt.context).toBe(`[Memory 1 | recorded=${recordedAt} (2025-05-26 Mon) | event=${eventDate} (Sat) | source_time=${sourceTime} (2025-05-25 Sun) | disclosure=material_kind:retained_excerpt | speaker=user]\nRaw source.`);
});

it("decodes full recall disclosure deltas and preserves an undisclosed source clock", () => {
  const clock = "2025-05-25T00:00:00.000Z";
  const disclosure = encodeSourceDisclosure({
    material_kind: "original_body", source_binding: "checked_record", evaluated_as_of: clock,
    source_time: { kind: "known", at: clock }, validity: { kind: "open", from: clock }, temporal_state: "within_interval",
    proof_use: { kind: "source_only", qualification: "not_current_proof" }
  });
  const { passages } = collectPublicQaEvidence({ results: [
    { object_kind: "source_evidence", object_id: "full", content: "Anchor.", source_disclosure: disclosure },
    { object_kind: "source_evidence", object_id: "delta", content: "Delta.", source_disclosure: {
      v: 2, 1: "retained_excerpt", 5: null, 8: { kind: "conditional_support", qualification: "not_world_claim" }
    } }
  ] });
  expect(passages).toMatchObject([
    { sourceTime: clock, recordedAt: undefined, eventDate: undefined, sourceDisclosure: {
      materialKind: "original_body", sourceBinding: "checked_record", validity: "open", temporalState: "within_interval", proofUse: "source_only"
    } },
    { sourceTime: undefined, recordedAt: undefined, eventDate: undefined, sourceDisclosure: {
      materialKind: "retained_excerpt", sourceBinding: "checked_record", validity: "open", temporalState: "within_interval",
      proofUse: "conditional_support"
    } }
  ]);
  expect(buildQaAnswerContextReceipt(passages).context)
    .toBe("[Memory 1 | source_time=2025-05-25T00:00:00.000Z (2025-05-25 Sun)]\nAnchor.\n\n[Memory 2 | disclosure=material_kind:retained_excerpt,proof_use:conditional_support]\nDelta.");
});

it("uses recorded roles without treating transcript prefixes as attribution", () => {
  const page = collectPublicQaEvidence({
    delivery_id: "delivery_dialogue",
    items: [
      { label: "R01", recorded_role: "user", fragments: [{ text: "User: Ren: We visited Kyoto yesterday." }] },
      { label: "R02", recorded_role: "User", fragments: [{ text: "User: I went hiking last weekend." }] }
    ]
  });
  expect(page.passages.map((p) => p.speaker)).toEqual(["user", "User"]);
});

it.each([
  ["original_body", "open", "within_interval"],
  ["unknown", "unknown", "unknown"]
])("keeps %s disclosure defaults in the delivery and out of the prompt", (materialKind, validity, temporalState) => {
  const { passages } = collectPublicQaEvidence({ items: [{
    kind: "source_passage", content: "Prompt evidence.",
    source_disclosure: { material_kind: materialKind, source_binding: "checked_record", validity: { kind: validity },
      temporal_state: temporalState, proof_use: { kind: "source_only" } }
  }] });
  const disclosure = { materialKind, validity, temporalState, sourceBinding: "checked_record", proofUse: "source_only" };
  const passage = passages[0]!;
  expect(passage.sourceDisclosure).toMatchObject(disclosure);
  expect(qaEvidenceMetadata(passage).disclosure).toBeUndefined();
  expect(qaEvidenceHeader(passage)).toEqual([]);
  const receipt = buildQaAnswerContextReceipt(passages);
  expect(receipt.context).toBe("[Memory 1]\nPrompt evidence.");
  expect(receipt.exposures[0]?.sourceDisclosure).toEqual(passage.sourceDisclosure);
});

it.each([
  [{ materialKind: "retained_excerpt" }, "material_kind:retained_excerpt"],
  [{ materialKind: "retained_gist" }, "material_kind:retained_gist"],
  [{ materialKind: "interpretation" }, "material_kind:interpretation"],
  [{ materialKind: "canonical_projection" }, "material_kind:canonical_projection"],
  [{ sourceBinding: "unbound", materialKind: "unknown" }, "source_binding:unbound"],
  [{ validity: "bounded" }, "validity:bounded"],
  [{ temporalState: "before_start" }, "temporal_state:before_start"],
  [{ temporalState: "at_or_after_end" }, "temporal_state:at_or_after_end"],
  [{ proofUse: "conditional_support" }, "proof_use:conditional_support"]
])("renders the prompt caveat %j", (sourceDisclosure, qualifier) => {
  expect(qaEvidenceHeader({ sourceDisclosure })).toEqual([`disclosure=${qualifier}`]);
});

const insufficient = "The provided memories do not contain enough information to answer this question.";
const reply = (holders: unknown, answer = "Around three.", missing = false) => JSON.stringify({
  reasoning: "Checked the memories in order and kept the latest approximate value.",
  attested_holders: holders, insufficient: missing, final_answer: answer
});

it("extracts a concise answer from fenced JSON and preserves the language of an explicit insufficiency answer", () => {
  expect(extractReaderFinalAnswer(`\`\`\`json\n${reply(["Ren"])}\n\`\`\``)).toBe("Around three.");
  const answer = "記録には十分な情報がありません。";
  expect(extractReaderFinalAnswer(reply([], answer, true))).toBe(answer);
  expect(extractReaderFinalAnswer(reply([], "", true))).toBe(insufficient);
  expect(extractReaderFinalAnswer('{"reasoning":"internal only"}')).toBe("");
});

it("passes the Reader's final answer to the judge even when holder metadata names someone else", async () => {
  const reader = vi.fn(async () => reply(["Different holder"]));
  const judge = vi.fn(async () => "yes");
  const scored = await scoreQaQuestion({
    questionId: "subject", questionType: "single-session-user", isAbstention: true,
    question: "How many does Ren have?", questionDate: "2023-05-27", goldAnswer: "PRIVATE_EXPLANATION",
    delivered: [{ objectId: "a", content: "The count is three." }]
  }, reader, judge);
  expect(reader).toHaveBeenCalledWith(
    expect.stringContaining("check every memory from first to last"),
    expect.stringContaining("[Memory 1]\nThe count is three."),
    { maxOutputTokens: 450 }
  );
  expect(reader.mock.calls[0]?.join(" ")).toContain(
    "Preserve approximate or hedged values in a genuinely later state update"
  );
  expect(reader.mock.calls[0]?.join(" ")).not.toContain("PRIVATE_EXPLANATION");
  expect(judge).toHaveBeenCalledWith(
    expect.stringContaining("strict grader"),
    expect.stringContaining("Model Response: Around three.")
  );
  expect(scored).toMatchObject({ modelAnswer: "Around three.", correct: true });
});
