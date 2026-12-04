import { computeExposureSlicePin } from "@do-soul/alaya-core";
import { expect, it } from "vitest";
import { buildQaAnswerContextReceipt } from "../../../runs/qa/qa-answer-context.js";
import { collectPublicQaEvidence, deduplicateQaPassages } from "../../../runs/qa/qa-public-recall.js";
import { measureQaTaskPassageNovelty } from "../../../runs/qa/qa-task-passage-novelty.js";

const workspaceId = "workspace";
const source = { root_kind: "source_record", root_id: "root", source_version: "1", content_digest: "content" };
const body = "hello, world! 42";

function passages(ranges: readonly (readonly [number, number])[], { labelOnly = false, version = "1" } = {}) {
  const target = { ...source, source_version: version };
  return collectPublicQaEvidence({ items: ranges.map(([start_byte, end_byte], index) => {
    const text = body.slice(start_byte, end_byte);
    const pin = computeExposureSlicePin({ workspace_id: workspaceId, ...target, start_byte, end_byte });
    return {
      object_id: `row-${index}`, ...(labelOnly ? {} : { source_target: target }),
      fragments: [{ start_byte, end_byte, text, issued_spans: [{
        kind: "exposure", span_id: `sp_${pin}_S1`, text, abs_start: start_byte, abs_end: end_byte,
        rel_start: 0, rel_end: end_byte - start_byte
      }] }]
    };
  }) }).passages;
}

it("reports no novel passages when touching intervals are combined or split", () => {
  const split = passages([[0, 6], [6, 13]]);
  const whole = passages([[0, 13]]);
  const expected = { task_novel_passages_returned: 0, task_novel_passages_reader_visible: 0 };
  expect(measureQaTaskPassageNovelty(workspaceId, split, whole, buildQaAnswerContextReceipt(whole).exposures)).toEqual(expected);
  expect(measureQaTaskPassageNovelty(workspaceId, whole, split, buildQaAnswerContextReceipt(split).exposures)).toEqual(expected);
});

it("counts a passage as visible only when the Reader sees bytes outside navigation coverage", () => {
  const nav = passages([[0, 6], [6, 13]], { labelOnly: true });
  const task = passages([[0, 16]], { labelOnly: true });
  const seen = (ranges: readonly (readonly [number, number])[], version?: string) =>
    measureQaTaskPassageNovelty(workspaceId, nav, task, buildQaAnswerContextReceipt(passages(ranges, { version })).exposures);
  expect(seen([[0, 13]])).toEqual({ task_novel_passages_returned: 1, task_novel_passages_reader_visible: 0 });
  expect(seen([[0, 13], [13, 16]], "2")).toEqual({ task_novel_passages_returned: 1, task_novel_passages_reader_visible: 0 });
  expect(seen([[0, 6], [6, 15]])).toEqual({ task_novel_passages_returned: 1, task_novel_passages_reader_visible: 1 });
});

it("collapses differently addressed pinned slices only with compatible source and Reader attribution", () => {
  const text = "Melanie trained for the race.".padEnd(2585, ".");
  const recordedAt = "2026-01-03T00:00:00Z";
  const slice = (end_byte: number, delivery_id: string, label: string, source_version: string, withTarget: boolean) => {
    const target = { ...source, source_version };
    const value = text.slice(0, end_byte);
    const pin = computeExposureSlicePin({ workspace_id: workspaceId, ...target, start_byte: 0, end_byte });
    return collectPublicQaEvidence({ delivery_id, items: [{
      label, speaker: "Melanie", recorded_at: recordedAt, event_date: "2026-01-02",
      ...(withTarget ? { source_target: target } : {}), fragments: [{ start_byte: 0, end_byte, text: value,
        issued_spans: [{ kind: "exposure", span_id: `sp_${pin}_S1`, text: value, rel_start: 0, rel_end: end_byte,
          abs_start: 0, abs_end: end_byte }] }]
    }] }).passages[0]!;
  };
  const narrow = slice(401, "discovery", "R01", "1", false);
  const wide = slice(2585, "navigation", "R04", "1", true);
  const conflict = slice(2585, "other-revision", "R04", "2", true);
  expect(narrow.sourceVersion).toBeUndefined();
  expect(deduplicateQaPassages([narrow, wide], workspaceId)).toEqual([wide]);
  const rendered = buildQaAnswerContextReceipt(deduplicateQaPassages([wide, narrow], workspaceId));
  expect(rendered.context).toContain("speaker=Melanie");
  expect(rendered.context).toContain("recorded=2026-01-03");
  expect(rendered.exposures).toMatchObject([{ byteSpans: [[0, 2585]], pinned: true,
    slicePins: [wide.fragments![0]!.slicePin], eventDate: "2026-01-02" }]);
  expect(rendered.replayVerified).toBe(true);
  expect(deduplicateQaPassages([narrow, conflict], workspaceId)).toEqual([narrow, conflict]);
  expect(deduplicateQaPassages([narrow, { ...wide, speaker: "Caroline" }], workspaceId)).toHaveLength(2);
  expect(deduplicateQaPassages([narrow, { ...wide, recordedAt: undefined }], workspaceId)).toHaveLength(2);
});
