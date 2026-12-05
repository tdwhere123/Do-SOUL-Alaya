import { expect, it } from "vitest";
import { indexEntryCacheKey, sourceIndexEntry } from "@do-soul/alaya-protocol";
import { BoundedIndexPayload } from "../../../recall/runtime/index-payload.js";
import { preferredPassageMessageEnds } from "../../../recall/runtime/passage-message-units.js";
import { matchWindowPlan, sliceOccurrenceFragment } from "../../../recall/runtime/passage-match-intervals.js";

it("hydrates a complete recorded turn when the match is deep inside it", () => {
  const text = `${"context ".repeat(32)}The ordered piece is a bronze washer.`;
  const content = Buffer.from(text);
  const start = 132;
  const match = { start_byte: start + 256, end_byte: start + content.length };
  const plan = matchWindowPlan({
    occUnreadStart: start, occUnreadEnd: match.end_byte,
    overlapStart: match.start_byte, wantInlineFragment: true
  });
  expect(plan.start).toBe(start);
  expect(sliceOccurrenceFragment({
    contentStart: plan.start, contentBuf: content, occStart: start, occEnd: match.end_byte,
    openAt: match.start_byte, match, cap: 384, role: "assistant"
  })).toMatchObject({ start_byte: start, end_byte: match.end_byte, text, recorded_role: "assistant" });
});

it("keeps a complete immediate reply behind the opening when both fit the passage allocation", () => {
  const prompt = "a".repeat(86);
  const reply = `${" ".repeat(12)}The panel must face east.`;
  const entireTurn = prompt + reply;
  const entry = sourceIndexEntry({ workspace_id: "workspace", root_kind: "source_record",
    root_id: "round", source_version: "1", content_digest: `sha256:${"c".repeat(64)}`,
    evidence_object_id: null, hypothesis_id: "h0", output_binding: "source-evidence", role: "requested",
    association_milligrades: 1000, claim: "unknown", explanation_ids: [] });
  const payload = new BoundedIndexPayload({ workspaceId: "workspace", readers: {}, remainingMemoryBytes: 100_000,
    manifestationFor: () => "excerpt" });
  payload.lockDeliveredFragment(entry, entireTurn, {
    content_start: 0, content_end: entireTurn.length, retained_extent: "body",
    content_complete: true, original_complete: true
  });
  const key = indexEntryCacheKey(entry);
  payload.sourceMetadata[key] = { delivery_boundaries: { status: "available", spans: [
    { purpose: "message", end_offset: prompt.length }, { purpose: "message", end_offset: entireTurn.length }
  ] } };
  const stamped = { ...entry, target: { ...entry.target, span: payload.deliveredSpanFor(entry)! } };
  expect(preferredPassageMessageEnds([stamped], payload, 1500).get(key)).toBe(entireTurn.length);
  expect(preferredPassageMessageEnds([stamped], payload, 100).has(key)).toBe(false);
});
