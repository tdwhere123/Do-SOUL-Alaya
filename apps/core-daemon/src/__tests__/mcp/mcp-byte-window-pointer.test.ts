import { expect, it } from "vitest";
import { capableRecallConsumerDeclaration, computeExposureSlicePin, parsePinnedPublicSpanPin } from "@do-soul/alaya-core";
import {
  SoulOpenPointerPassageResponseSchema, SoulOpenPointerResponseSchema, SoulRecallPassageResponseSchema,
  type PublicIssuedSpan, type SourceIndexTarget
} from "@do-soul/alaya-protocol";
import { WS } from "../runtime/recall/source-semantic-index-acquisition.test-support.js";
import { withSessionPointerStdio } from "./mcp-session-pointer.test-support.js";

type Target = SourceIndexTarget["target"];
const recorded = "2026-09-01T10:00:00.000Z";
const shortAnchor = "Juniper almanac inventory marker.";
const tinyAnchor = "Kestrel longitude inventory marker.";
const makeSession = (name: string, texts: readonly string[]) => texts.map((text, index) => ({
  id: `host-session:${name}:r${index}`, text, eventTime: recorded
}));

function address({ root_kind, root_id, source_version, content_digest, evidence_object_id }: Target) {
  return { source_target: { root_kind, root_id, source_version, content_digest, evidence_object_id } };
}

function expectExposure(spans: readonly PublicIssuedSpan[] | undefined, target: Target, text: string) {
  const end = Buffer.byteLength(text, "utf8");
  const exposure = spans?.find(({ kind }) => kind === "exposure");
  expect(exposure).toMatchObject({ abs_start: 0, abs_end: end, rel_start: 0, rel_end: end, text });
  expect(parsePinnedPublicSpanPin(exposure!.span_id)).toBe(computeExposureSlicePin({
    workspace_id: WS, root_id: target.root_id, source_version: target.source_version,
    content_digest: target.content_digest, start_byte: 0, end_byte: end
  }));
}

it("opens 24 whole neighbors with reusable child labels and applies the 32-turn ceiling over stdio", async () => {
  const short = Array.from({ length: 25 }, (_, i) => i === 12 ? shortAnchor : `Turn ${i}: ${"資料😀".repeat(10)}.`);
  const tiny = Array.from({ length: 40 }, (_, i) => i === 19 ? tinyAnchor : `T${i}`);
  const shortSession = makeSession("short", short);
  const tinySession = makeSession("tiny", tiny);
  await withSessionPointerStdio([shortSession, tinySession], async ({ output, admitSessionRounds }) => {
    const recallAddress = async (query: string, text: string) => {
      const recall = SoulRecallPassageResponseSchema.parse(await output("soul.recall", {
        ...capableRecallConsumerDeclaration(), query, scope_class: "project", max_results: 1,
        result_kind_view: "source_only", response_view: "passage"
      }));
      const anchor = recall.items[0];
      expect(anchor).toMatchObject({ kind: "source_passage", fragments: [{ text }] });
      if (anchor?.kind !== "source_passage" || anchor.label === undefined) throw new Error("Missing anchor label");
      return { delivery_id: recall.delivery_id, label: anchor.label };
    };
    const open = async (args: Record<string, unknown>) => SoulOpenPointerResponseSchema.parse(await output("soul.open_pointer", {
      adjacent_window: "byte_budget", byte_budget: 4_096, include_issued_spans: true, ...args
    }));
    const label = await recallAddress("juniper almanac inventory", shortAnchor);
    const tinyLabel = await recallAddress("kestrel longitude inventory", tinyAnchor);
    const targets = await admitSessionRounds();
    const full = await open(label);
    const indices = short.map((_, index) => index).filter((index) => index !== 12);
    expect(full.content.content).toBe(shortAnchor);
    expectExposure(full.content.issued_spans, targets[12]!, shortAnchor);
    expect(full.adjacent_context?.map(({ content }) => content)).toEqual(indices.map((index) => short[index]));
    expect(full.adjacent_context?.map(({ step }) => step)).toEqual(indices.map((index) => Math.abs(index - 12)));
    expect([full.content, ...full.adjacent_context!].reduce((sum, item) => sum + Buffer.byteLength(item.content ?? ""), 0))
      .toBeLessThanOrEqual(4_096);
    for (const [i, turn] of full.adjacent_context!.entries()) {
      const index = indices[i]!;
      expect(turn).toMatchObject({ label: `R${String(i + 1).padStart(2, "0")}`, span: { content_complete: true } });
      expectExposure(turn.issued_spans, targets[index]!, short[index]!);
    }

    const passage = SoulOpenPointerPassageResponseSchema.parse(await output("soul.open_pointer", {
      ...label, response_view: "passage", adjacent_window: "byte_budget", byte_budget: 4_096, include_issued_spans: true
    }));
    expect(passage.adjacent?.map(({ delivery_id, label }) => [delivery_id, label]))
      .toEqual(full.adjacent_context?.map(({ delivery_id, label }) => [delivery_id, label]));
    const last = passage.adjacent!.at(-1)!;
    const reopened = SoulOpenPointerResponseSchema.parse(await output("soul.open_pointer", { delivery_id: last.delivery_id, label: last.label }));
    expect(reopened.content.content).toBe(short.at(-1));

    const capped = await open(tinyLabel);
    expect(capped.adjacent_context).toHaveLength(32);
    expect(capped.adjacent_context?.map(({ content }) => content)).toEqual(tiny.slice(3, 36).filter((_, i) => i !== 16));
    expect(capped.adjacent_context?.at(-1)?.label).toBe("R32");
    const oneSided = await open(address(targets[25]!));
    expect(oneSided.adjacent_context?.map(({ relation, step }) => [relation, step]))
      .toEqual(Array.from({ length: 32 }, (_, i) => ["next_round_in_session", i + 1]));
  }, [shortSession[12]!, tinySession[19]!]);
}, 60_000);

it("slices only a non-fitting first hop, closes later non-fitting sides, and counts exact UTF-8 bytes", async () => {
  const large = "😀".repeat(1_300);
  const longAnchor = "a".repeat(3_320);
  const later = ["out of reach", large, "前", "focal", "次", "🧪 farther", "last"];
  await withSessionPointerStdio([makeSession("fallback", [large, longAnchor, "next"]), makeSession("later", later)],
    async ({ targets, output }) => {
      const open = async (index: number, byte_budget: number) => SoulOpenPointerResponseSchema.parse(await output("soul.open_pointer", {
        ...address(targets[index]!), adjacent_window: "byte_budget", byte_budget, include_issued_spans: true
      }));
      const fallback = await open(1, 4_096);
      const prefix = "😀".repeat(194);
      expect(fallback.content.content).toBe(longAnchor);
      expect(fallback.adjacent_context).toMatchObject([{
        relation: "prev_round_in_session", step: 1, content: prefix,
        span: { content_start: 0, content_end: 776, content_complete: false }, source_disclosure: expect.anything()
      }]);
      expectExposure(fallback.adjacent_context?.[0]?.issued_spans, targets[0]!, prefix);

      const laterWindow = await open(6, 44);
      expect(laterWindow.adjacent_context?.map(({ step, content, span }) => [step, content, span.content_complete])).toEqual([
        [1, "前", true], [1, "次", true], [2, "🧪 farther", true], [3, "last", true]
      ]);
      const incomplete = await open(0, 4_095);
      expect(incomplete.content.span).toMatchObject({ content_end: 4_092, content_complete: false });
      expect(incomplete.adjacent_context).toEqual([]);
      const subCodePoint = await open(0, 1);
      expect(subCodePoint.content).toMatchObject({ content: null, span: { content_end: 0, content_complete: false } });
      expect(subCodePoint.adjacent_context).toEqual([]);
      const stitched = await open(0, 6_144);
      expect(stitched.content.content).toBe(large);
      expect(stitched.content.span).toMatchObject({ content_end: 5_200, content_complete: true });
      expectExposure(stitched.content.issued_spans, targets[0]!, large);
    });
}, 60_000);
