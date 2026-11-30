import { describe, expect, it } from "vitest";
import { issueHostSpanCatalog } from "../../../index.js";
import { makeExp } from "./task-selector-fixtures.js";

function assertUtf8OffsetsMatch(text: string): ReturnType<typeof issueHostSpanCatalog> {
  const exposure = makeExp("multilingual-seg", text);
  const catalog = issueHostSpanCatalog(exposure, { pin_span_ids: true });
  const rawBytes = Buffer.from(text, "utf8");
  for (const span of catalog.spans) {
    expect(span.span_id).toMatch(/^sp_[0-9a-f]{16}_S[1-9]\d*$/u);
    expect(span.abs_start).toBe(exposure.start_byte + span.rel_start);
    expect(span.abs_end).toBe(exposure.start_byte + span.rel_end);
    expect(rawBytes.subarray(span.rel_start, span.rel_end).toString("utf8")).toBe(span.text);
  }
  return catalog;
}

function clausesOf(text: string): string[] {
  const catalog = assertUtf8OffsetsMatch(text);
  return catalog.spans.filter(({ kind }) => kind === "clause").map(({ text: spanText }) => spanText);
}

describe("multilingual structural sub-clause span segmentation", () => {
  it("segments ZH clauses across 、 and （...） with exact UTF-8 byte alignment", () => {
    expect(clausesOf("今天去了北京（朝阳区），买了苹果、香蕉、橘子。")).toEqual([
      "今天去了北京",
      "朝阳区",
      "买了苹果",
      "香蕉",
      "橘子"
    ]);
  });

  it("segments JA clauses across 、 and （...） with exact UTF-8 byte alignment", () => {
    expect(clausesOf("東京（新宿）、大阪（梅田）を訪れた；次は京都。")).toEqual([
      "東京",
      "新宿",
      "大阪",
      "梅田",
      "を訪れた",
      "次は京都"
    ]);
  });

  it("segments ES clauses across (...), ;, and  -  with exact UTF-8 byte alignment", () => {
    expect(clausesOf("Café (Madrid) - abierto; horario 10:30, entrada €1,200.")).toEqual([
      "Café",
      "Madrid",
      "abierto",
      "horario 10:30",
      "entrada €1,200"
    ]);
  });

  it("segments EN clauses across (...), ;, and  -  while preserving digit punctuation", () => {
    expect(clausesOf("Approved (phase two) - budget $400,000 at 10:30; final signoff.")).toEqual([
      "Approved",
      "phase two",
      "budget $400,000 at 10:30",
      "final signoff"
    ]);
  });

  it("preserves existing clause segmentation when 、 and parentheses are absent", () => {
    expect(clausesOf("Approved for $400,000 at 10:30, contingent on inspection.")).toEqual([
      "Approved for $400,000 at 10:30",
      "contingent on inspection"
    ]);
  });

  it("preserves Unicode decimal digit punctuation in １２:３０ and １,２００ while splitting surrounding CJK clauses", () => {
    expect(clausesOf("１２:３０")).toEqual([]);
    expect(clausesOf("１,２００")).toEqual([]);
    expect(clausesOf("時間：１２:３０（東京）、予算１,２００円。")).toEqual([
      "時間",
      "１２:３０",
      "東京",
      "予算１,２００円"
    ]);
    expect(clausesOf("時間：１２:３０（東京）、晴れ")).toEqual([
      "時間",
      "１２:３０",
      "東京",
      "晴れ"
    ]);
  });
});
