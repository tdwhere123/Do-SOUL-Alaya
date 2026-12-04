import { computeExposureSlicePin } from "@do-soul/alaya-core";
import { expect, it } from "vitest";
import { buildQaAnswerContextReceipt } from "../../../runs/qa/qa-answer-context.js";
import { collectPublicQaEvidence } from "../../../runs/qa/qa-public-recall.js";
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
