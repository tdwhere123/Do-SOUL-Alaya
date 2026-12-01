import { describe, expect, it } from "vitest";
import { issueHostSpanCatalog } from "../../../index.js";
import { mergePinnedByteRuns } from "../../../recall/observation/physical-interval-coverage.js";
import { collectCandidateObligationIds } from "../../../recall/observation/task-observation-loop.js";
import { makeExp } from "./task-selector-fixtures.js";

describe("structural clause coverage", () => {
  it("keeps digit-delimited punctuation inside a clause", () => {
    const exposure = makeExp("pin", "Approved for $400,000 at 10:30, contingent on inspection.");
    const catalog = issueHostSpanCatalog(exposure);
    expect(catalog.spans.filter(({ kind }) => kind === "clause").map(({ text }) => text)).toEqual([
      "Approved for $400,000 at 10:30", "contingent on inspection"
    ]);
  });
});

describe("passage fragment coverage", () => {
  const fragment = (start_byte: number, text: string) => {
    const bytes = Buffer.from(text);
    return { start_byte, end_byte: start_byte + bytes.length, bytes };
  };

  it("preserves UTF-8 coordinates of disjoint runs and fills only the delivered interior", () => {
    const runs = mergePinnedByteRuns([fragment(15, "犬"), fragment(6, "猫"), fragment(9, "abc"), fragment(9, "abcd")]);
    expect(runs).toEqual([fragment(6, "猫abcd"), fragment(15, "犬")]);
    expect(mergePinnedByteRuns([...runs!, fragment(13, "ef")])).toEqual([fragment(6, "猫abcdef犬")]);
  });

  it("rejects conflicting input bytes", () => {
    expect(mergePinnedByteRuns([fragment(0, "猫"), fragment(0, "犬z")])).toBeUndefined();
  });

  it("credits the complete byte range at the corresponding version of an inventory root", () => {
    const pin = { workspace_id: "w", root_id: "same", source_version: "v2", content_digest: "new", byte_length: 10 };
    const interval = { ...pin, start_byte: 0, end_byte: 10 };
    const collect = (part: typeof interval) => collectCandidateObligationIds({
      intervals: [part], workspaceId: "w", taskEvidence: { observations: [] }, manifestPins: [pin]
    });
    expect(collect(interval)).toHaveLength(1);
    expect(collect({ ...interval, end_byte: 5 })).toEqual([]);
    expect(collect({ ...interval, source_version: "v1" })).toEqual([]);
    expect(collect({ ...interval, content_digest: "old" })).toEqual([]);
  });
});
