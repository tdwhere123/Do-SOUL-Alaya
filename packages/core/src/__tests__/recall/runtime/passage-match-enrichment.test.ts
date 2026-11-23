import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  SoulRecallPassageResponseSchema,
  indexEntryCacheKey,
  projectPassageRecallResponse,
  renderPassageRecallText,
  sourceGoldRootIdentity,
  sourceIndexTarget,
  sourceRecallTarget,
  type SourceDeliveryBoundaries
} from "@do-soul/alaya-protocol";
import {
  capableRecallConsumerDeclaration,
  captureIndexPassageEnrichment,
  captureIndexPreviews,
  captureIndexSourceMetadata,
  encodeIndexResults,
  encodeRecallPageResponse,
  runConditionalFieldRecallWithReceipt,
  type ConditionalFieldRecallRequest,
  type ObserverReaders
} from "@do-soul/alaya-core";
import type { RecallPageAttempt } from "../../../recall/runtime/recall-page-fit.js";
import type { SourceRootHydrateObserverPage } from "../../../recall/conditional-field/observers/observe-ports.js";
import { defaultBudget, FAR_FUTURE_EXPIRY } from "../conditional-field/reference/deployment.fixture.js";

const CLOCK = "2026-09-25T10:00:00.000Z";
const WS = "workspace-passage-b3";

function sha(text: string): string {
  return `sha256:${createHash("sha256").update(text, "utf8").digest("hex")}`;
}

type MockDoc = Readonly<{
  readonly id: string;
  readonly body: string;
  readonly messageEnds: readonly number[];
  readonly match: Readonly<{ readonly start_byte: number; readonly end_byte: number }>;
}>;

function makeB3Readers(doc: MockDoc): ObserverReaders {
  const rootId = sha(doc.id);
  const digest = sha(doc.body);
  const bodyBytes = Buffer.byteLength(doc.body, "utf8");
  const target = sourceRecallTarget({
    workspace_id: WS,
    root_kind: "source_record",
    root_id: rootId,
    source_version: "1",
    content_digest: digest,
    evidence_object_id: null
  });
  const indexTarget = sourceIndexTarget(target, doc.id, bodyBytes);
  return {
    nominateSources: () => ({
      result: null,
      witness: [
        {
          reference: rootId,
          attempt: 1,
          source: indexTarget,
          view: "original",
          route: {
            kind: "vector",
            native_rank: 1,
            cosine: 0.95,
            window: {
              status: "available",
              window: {
                window_id: sha("window-1"),
                start_byte: doc.match.start_byte,
                end_byte: doc.match.end_byte,
                content_digest: digest
              }
            }
          }
        }
      ],
      admitted_roots: [target],
      catalog_positions: { [sourceGoldRootIdentity(target)]: 0 },
      navigation_digests: { original: sha("q") }
    }),
    sourceRoot: (input): SourceRootHydrateObserverPage => {
      if (input.rootId !== rootId) return { row: null, rowsRead: 1, bytesRead: 0, unavailable: true };
      const buf = Buffer.from(doc.body, "utf8");
      const offset = input.offset ?? 0;
      if (offset > buf.length || (offset < buf.length && (buf[offset]! & 0xc0) === 0x80)) {
        return { row: null, rowsRead: 1, bytesRead: 0, unavailable: true };
      }
      const byteLimit = input.byteLimit ?? 65_536;
      let end = Math.min(buf.length, offset + byteLimit);
      while (end > offset && end < buf.length && (buf[end]! & 0xc0) === 0x80) end -= 1;
      const chunk = buf.subarray(offset, end).toString("utf8");
      const complete = end >= buf.length;
      const inWindow = doc.messageEnds
        .filter((m) => m > offset && m <= end)
        .map((m) => ({ purpose: "message" as const, end_offset: m }));
      const firstBeyond = doc.messageEnds.find((m) => m > end);
      const boundaries: SourceDeliveryBoundaries = {
        status: "available",
        spans: inWindow,
        ...(inWindow.length === 0 && firstBeyond !== undefined ? { first_end_offset: firstBeyond } : {})
      };
      return {
        row: {
          kind: "source_record",
          workspace_id: WS,
          root_id: rootId,
          revision: "1",
          digest,
          evidence_object_id: null,
          scope_class: "project",
          content: chunk,
          content_start: offset,
          content_end: end,
          content_complete: complete,
          original_complete: true,
          retained_extent: "body",
          source_representation: { kind: "original_body" },
          delivery_boundaries: boundaries,
          valid_from: "2026-09-25T00:00:00.000Z",
          valid_to: "2026-09-26T00:00:00.000Z"
        },
        rowsRead: 1,
        bytesRead: end - offset,
        metadataBytes: 64,
        nativeWork: 1,
        unavailable: false,
        resourceLimited: !complete
      };
    }
  };
}

function makeRequest(
  doc: MockDoc,
  overrides: Partial<ConditionalFieldRecallRequest> = {}
): ConditionalFieldRecallRequest {
  return {
    ...capableRecallConsumerDeclaration(),
    workspace_id: WS,
    query_text: "q",
    snapshot_id: sha("snap"),
    interpretation_clock: CLOCK,
    as_of: CLOCK,
    expires_at: FAR_FUTURE_EXPIRY,
    authorized_scopes: ["project"],
    result_kind_view: "source_only",
    budget: { ...defaultBudget(), page_budget: 1 },
    delivery_budget: { max_total_tokens: 3000, max_encoded_bytes: 500_000 },
    response_view: "passage",
    readers: makeB3Readers(doc),
    ...overrides
  };
}

describe("passage match enrichment (open_at + 3B inline ladder)", () => {
  it("emits open_at: 183 with zero base displacement when page slack is 31 B, and adds 3B inline fragment with interior hole when slack permits", () => {
    const m1 = "User: Intro message ending neatly at byte one seventy-one. " + "a".repeat(171 - 59);
    expect(Buffer.byteLength(m1, "utf8")).toBe(171);
    const gap = "0123456789ab"; // 12 bytes -> 171..183
    const m2 = "Melanie: Found key pottery fact here with multibyte €uro note! " + "x".repeat(2520);
    const body = m1 + gap + m2;
    const m1End = 171;
    const m2Start = 183;
    const bodyBytes = Buffer.byteLength(body, "utf8");
    const doc: MockDoc = {
      id: "b759caee-doc",
      body,
      messageEnds: [m1End, bodyBytes],
      match: { start_byte: m2Start, end_byte: bodyBytes }
    };

    // Estimate base row charge first so we can pin exact 31 B slack and exact 250 B slack.
    const probeReq = makeRequest(doc, { delivery_budget: { max_total_tokens: 3000, max_encoded_bytes: 500_000 } });
    const probeExecuted = runConditionalFieldRecallWithReceipt(probeReq);
    const probePreviews = captureIndexPreviews(probeExecuted.index, probeReq.readers, WS);
    const probeMeta = captureIndexSourceMetadata(probeExecuted.index);
    const baseEncoded = encodeIndexResults(probeExecuted.index, probePreviews, 3000, probeMeta);
    const baseTokens = baseEncoded[0]!.budget_state.token_estimate;

    // 1. Tight 31 B slack: cannot afford even 96 B cap step -> open_at: 183 only, zero base span widening!
    const tightAttempts: RecallPageAttempt[] = [];
    const tightReq = makeRequest(doc, {
      delivery_budget: { max_total_tokens: baseTokens + 31, max_encoded_bytes: 500_000 },
      observe_page_attempt: (cap) => { tightAttempts.push(cap()); }
    });
    const tightOut = runConditionalFieldRecallWithReceipt(tightReq);
    const tightSpan = tightOut.index.entries[0]!.target.kind === "source_evidence"
      ? tightOut.index.entries[0]!.target.span : undefined;
    expect(tightSpan).toMatchObject({ content_start: 0, content_end: 171, content_complete: false });
    const tightEnrichment = captureIndexPassageEnrichment(tightOut.index);
    const tightKey = indexEntryCacheKey(tightOut.index.entries[0]!);
    expect(tightEnrichment?.[tightKey]).toEqual({ open_at: 183 });
    expect(tightAttempts[0]?.passage_enrichment?.attempts[0]).toMatchObject({
      open_at: 183,
      tried_caps: [768, 384, 192, 96]
    });

    const tightWire = encodeRecallPageResponse({
      delivery_id: "delivery_tight",
      index: tightOut.index,
      results: encodeIndexResults(tightOut.index, captureIndexPreviews(tightOut.index, tightReq.readers, WS), baseTokens + 31, captureIndexSourceMetadata(tightOut.index)),
      active_constraints: [],
      active_constraints_count: 0,
      degradation_reason: null
    });
    const tightPassage = projectPassageRecallResponse(tightWire, { enrichmentByEntryKey: tightEnrichment });
    const tightItem = tightPassage.items[0]!;
    if (tightItem.kind !== "source_passage") throw new Error("expected source_passage");
    expect(tightItem.open_at).toBe(183);
    expect(tightItem.fragments).toHaveLength(1);
    expect(tightItem.coverage).toMatchObject({
      covered_intervals: [{ start_byte: 0, end_byte: 171 }],
      more_before: false,
      more_after: true,
      next_offset: 171
    });

    // 2. Generous 250 B slack: 768 and 384 fail, 192 or 96 succeeds with disjoint interior hole [171, 183)!
    const generousAttempts: RecallPageAttempt[] = [];
    const generousReq = makeRequest(doc, {
      delivery_budget: { max_total_tokens: baseTokens + 250, max_encoded_bytes: 500_000 },
      observe_page_attempt: (cap) => { generousAttempts.push(cap()); }
    });
    const generousOut = runConditionalFieldRecallWithReceipt(generousReq);
    const generousEnrichment = captureIndexPassageEnrichment(generousOut.index);
    const generousKey = indexEntryCacheKey(generousOut.index.entries[0]!);
    const extraFrag = generousEnrichment?.[generousKey]?.extra_fragments?.[0];
    expect(extraFrag).toBeDefined();
    expect(extraFrag!.start_byte).toBe(183);
    expect(extraFrag!.end_byte - extraFrag!.start_byte).toBeLessThanOrEqual(192);
    expect(Buffer.byteLength(extraFrag!.text, "utf8")).toBe(extraFrag!.end_byte - extraFrag!.start_byte);
    expect(generousEnrichment?.[generousKey]?.open_at).toBeUndefined();
    expect(generousAttempts[0]?.passage_enrichment?.attempts[0]?.accepted_fragment).toBeDefined();

    const generousWire = encodeRecallPageResponse({
      delivery_id: "delivery_generous",
      index: generousOut.index,
      results: encodeIndexResults(generousOut.index, captureIndexPreviews(generousOut.index, generousReq.readers, WS), baseTokens + 250, captureIndexSourceMetadata(generousOut.index)),
      active_constraints: [],
      active_constraints_count: 0,
      degradation_reason: null
    });
    const generousPassage = SoulRecallPassageResponseSchema.parse(
      projectPassageRecallResponse(generousWire, { enrichmentByEntryKey: generousEnrichment })
    );
    const generousItem = generousPassage.items[0]!;
    if (generousItem.kind !== "source_passage") throw new Error("expected source_passage");
    expect(generousItem.fragments).toHaveLength(2);
    expect(generousItem.coverage.covered_intervals).toEqual([
      { start_byte: 0, end_byte: 171 },
      { start_byte: extraFrag!.start_byte, end_byte: extraFrag!.end_byte }
    ]);
    expect(generousItem.coverage.next_offset).toBe(171);
    expect(generousItem.open_at).toBeUndefined();
    expect(renderPassageRecallText(generousPassage)).toContain("[GAP | bytes 171..183 | unread interior]");

    // 3. Replay parity: replaying the issued Page-1 request retains identical passage_enrichment.
    const replayedOut = runConditionalFieldRecallWithReceipt(generousReq);
    expect(captureIndexPassageEnrichment(replayedOut.index)).toEqual(generousEnrichment);
  });

  it("omits open_at when match overlaps delivered interval or falls past retained end, and preserves multibyte UTF-8 scalar boundaries", () => {
    const m1 = "User: Overlap already covered here.";
    const m1Bytes = Buffer.byteLength(m1, "utf8");
    const m2 = " €€€€€€€€€€€€€€€€€€€€€€€€€€€€€€€€€€€€€€€€" + "x".repeat(2500);
    const body = m1 + m2;
    const totalBytes = Buffer.byteLength(body, "utf8");

    // Overlapping match -> no open_at, no extra fragment.
    const overlapDoc: MockDoc = {
      id: "overlap-doc",
      body,
      messageEnds: [m1Bytes, totalBytes],
      match: { start_byte: 6, end_byte: 25 }
    };
    const overlapOut = runConditionalFieldRecallWithReceipt(makeRequest(overlapDoc));
    expect(captureIndexPassageEnrichment(overlapOut.index)).toBeUndefined();

    // Mid-UTF-8 start byte -> snaps forward to whole scalar boundary, never splits €!
    const midUtf8Start = m1Bytes + 2; // inside first '€' (bytes m1Bytes+1..m1Bytes+4)
    const utf8Doc: MockDoc = {
      id: "utf8-doc",
      body,
      messageEnds: [m1Bytes, totalBytes],
      match: { start_byte: midUtf8Start, end_byte: totalBytes }
    };
    const utf8ProbeReq = makeRequest(utf8Doc, { delivery_budget: { max_total_tokens: 600, max_encoded_bytes: 500_000 } });
    const utf8Probe = runConditionalFieldRecallWithReceipt(utf8ProbeReq);
    const utf8BaseTokens = encodeIndexResults(
      utf8Probe.index,
      captureIndexPreviews(utf8Probe.index, utf8ProbeReq.readers, WS),
      600,
      captureIndexSourceMetadata(utf8Probe.index)
    )[0]!.budget_state.token_estimate;
    const utf8Out = runConditionalFieldRecallWithReceipt(makeRequest(utf8Doc, {
      delivery_budget: { max_total_tokens: utf8BaseTokens + 31, max_encoded_bytes: 500_000 }
    }));
    const utf8Span = utf8Out.index.entries[0]!.target.kind === "source_evidence"
      ? utf8Out.index.entries[0]!.target.span : undefined;
    expect(utf8Span).toMatchObject({ content_start: 0, content_end: m1Bytes, content_complete: false });
    const utf8Key = indexEntryCacheKey(utf8Out.index.entries[0]!);
    const utf8Enrich = captureIndexPassageEnrichment(utf8Out.index)?.[utf8Key];
    expect(utf8Enrich?.open_at).toBe(m1Bytes + 4);
  });

  it("does not run passage enrichment when response_view is omitted, full, or compact", () => {
    const m1 = "User: " + "a".repeat(80);
    const m1Bytes = Buffer.byteLength(m1, "utf8");
    const m2 = "Melanie: later occurrence text here.";
    const body = m1 + m2;
    const doc: MockDoc = {
      id: "legacy-doc",
      body,
      messageEnds: [m1Bytes, Buffer.byteLength(body, "utf8")],
      match: { start_byte: m1Bytes, end_byte: Buffer.byteLength(body, "utf8") }
    };
    for (const view of [undefined, "full", "compact"] as const) {
      const attempts: RecallPageAttempt[] = [];
      const out = runConditionalFieldRecallWithReceipt(makeRequest(doc, {
        response_view: view,
        observe_page_attempt: (cap) => { attempts.push(cap()); }
      }));
      expect(captureIndexPassageEnrichment(out.index)).toBeUndefined();
      expect(attempts[0]?.passage_enrichment).toBeUndefined();
    }
  });
});
