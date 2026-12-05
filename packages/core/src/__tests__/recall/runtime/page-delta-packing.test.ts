import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  ORDINARY_NATIVE_FIELD_RESULT_VERSION,
  SourceSemanticResourceLedger,
  SoulMemorySearchResponseSchema,
  SoulMemorySearchResponseWireSchema,
  sourceDisclosure,
  sourceGoldRootIdentity,
  sourceIndexTarget,
  sourceRecallTarget,
  type HostDependencyExposure,
  type HostOccurrence,
  type SourceDeliveryBoundaries
} from "@do-soul/alaya-protocol";
import { BoundedIndexPayload } from "../../../recall/runtime/index-payload.js";
import { prepareInitialPageDeltaPacking } from "../../../recall/runtime/page-delta-packing.js";
import { fitProjectedRecallPage, type RecallPageAttempt } from "../../../recall/runtime/recall-page-fit.js";
import { RequestCostLedger } from "../../../recall/runtime/request-cost-ledger.js";
import { readSourceDependencyDelivery } from "../../../recall/runtime/source-dependency-delivery.js";
import {
  captureIndexPreviews,
  captureIndexSourceMetadata
} from "../../../recall/runtime/recall-index-commit.js";
import {
  encodeIndexResults,
  encodeRecallPageResponse,
  frameEncodedIndex
} from "../../../recall/runtime/recall-page-encoding.js";
import { runConditionalFieldRecallWithReceipt } from "../../../recall/runtime/recall-service-runner.js";
import type { ConditionalFieldRecallRequest } from "../../../recall/runtime/recall-service-runner-types.js";
import { capableRecallConsumerDeclaration } from "../../../recall/runtime/recall-consumer-compatibility.js";
import type { ObserverReaders, SourceRootHydrateObserverPage } from "../../../recall/conditional-field/observers/observe-ports.js";
import { defaultBudget, FAR_FUTURE_EXPIRY } from "../conditional-field/reference/deployment.fixture.js";

const CLOCK = "2026-09-25T10:00:00.000Z";
const WS = "workspace-delta";

function sha(text: string): string {
  return `sha256:${createHash("sha256").update(text, "utf8").digest("hex")}`;
}

type MockRoot = Readonly<{
  id: string;
  body: string;
  messages: readonly number[];
  omitPayload?: boolean;
  dependency?: (span: readonly [number, number]) => HostDependencyExposure;
}>;

function makeReaders(roots: readonly MockRoot[], options?: Readonly<{
  payloadRange?: ObserverReaders["sourceRootPayloadRange"];
}>): ObserverReaders {
  const byId = new Map(roots.map(root => [root.id, root]));
  const admittedRoots = roots.map(root => sourceRecallTarget({
    workspace_id: WS,
    root_kind: "source_record",
    root_id: root.id,
    source_version: "1",
    content_digest: sha(root.body),
    evidence_object_id: null
  }));
  return {
    nominateSources: () => ({
      result: null,
      witness: [],
      admitted_roots: admittedRoots,
      catalog_positions: Object.fromEntries(admittedRoots.map((root, idx) => [sourceGoldRootIdentity(root), idx]))
    }),
    sourceRootPayloadRange: options?.payloadRange,
    sourceRoot: (input): SourceRootHydrateObserverPage => {
      const root = byId.get(input.rootId);
      if (root === undefined) return { row: null, rowsRead: 1, bytesRead: 0, unavailable: true };
      if (input.purpose === "payload" && root.omitPayload === true) {
        return { row: null, rowsRead: 1, bytesRead: 0, unavailable: true };
      }
      const buf = Buffer.from(root.body, "utf8");
      const offset = input.offset ?? 0;
      const byteLimit = input.byteLimit ?? 65_536;
      const sliceEnd = Math.min(buf.length, offset + byteLimit);
      const chunk = buf.subarray(offset, sliceEnd).toString("utf8");
      const complete = sliceEnd >= buf.length;
      const inWindowSpans = root.messages
        .filter(end => end > offset && end <= sliceEnd)
        .map(end => ({ purpose: "message" as const, end_offset: end }));
      const firstBeyond = root.messages.find(end => end > sliceEnd);
      const boundaries: SourceDeliveryBoundaries = {
        status: "available",
        spans: inWindowSpans,
        ...(inWindowSpans.length === 0 && firstBeyond !== undefined ? { first_end_offset: firstBeyond } : {})
      };
      return {
        row: {
          kind: "source_record",
          workspace_id: WS,
          root_id: root.id,
          revision: "1",
          digest: sha(root.body),
          evidence_object_id: null,
          ...(root.omitPayload === true ? {} : { content: chunk }),
          content_start: offset,
          content_end: sliceEnd,
          content_complete: complete,
          original_complete: true,
          retained_extent: "body",
          source_representation: { kind: "original_body" },
          scope_class: "project",
          delivery_boundaries: boundaries,
          valid_from: "2026-09-25T00:00:00.000Z",
          valid_to: "2026-09-26T00:00:00.000Z"
        },
        rowsRead: 1,
        bytesRead: Buffer.byteLength(chunk, "utf8"),
        metadataBytes: 64,
        nativeWork: 1,
        unavailable: false,
        resourceLimited: !complete
      };
    },
    ...(roots.some(root => root.dependency !== undefined) ? {
      sourceDependencies: input => {
        const root = byId.get(input.target.root_id);
        const exposure = root?.dependency?.(input.span) ?? {
          status: "unknown",
          roots: [],
          prerequisites: []
        };
        return {
          exposure,
          resources: { work: 1, native_bytes: 0, memory_bytes: 64, sql_internal_work: "unknown" as const }
        };
      }
    } : {})
  };
}

function makeRequest(
  readers: ObserverReaders,
  overrides?: Partial<ConditionalFieldRecallRequest>
): ConditionalFieldRecallRequest {
  return {
    workspace_id: WS,
    query_text: "needle",
    budget: defaultBudget({ page_budget: 10 }),
    snapshot_id: sha("snapshot"),
    interpretation_clock: CLOCK,
    as_of: CLOCK,
    expires_at: FAR_FUTURE_EXPIRY,
    readers,
    authorized_scopes: ["project"],
    enumeration_policy: "native_query",
    result_kind_view: "source_only",
    delivery_budget: { max_total_tokens: 2_000, max_encoded_bytes: 1_000_000 },
    ...capableRecallConsumerDeclaration(),
    ...overrides
  };
}

function encodeEnvelope(
  req: ConditionalFieldRecallRequest,
  executed: ReturnType<typeof runConditionalFieldRecallWithReceipt>
) {
  const previews = captureIndexPreviews(executed.index, req.readers, WS);
  const metadata = captureIndexSourceMetadata(executed.index);
  const results = encodeIndexResults(executed.index, previews, 2_000, metadata);
  const reframed = frameEncodedIndex(executed.index, results);
  const wire = encodeRecallPageResponse({
    delivery_id: `delivery_${executed.delivery_id ?? "p1"}`,
    index: reframed,
    results,
    active_constraints: [],
    active_constraints_count: null,
    degradation_reason: null
  });
  return { previews, metadata, results, reframed, wire };
}

describe("Page-1 fixed-fragment Delta + Next packing", () => {
  it("widens Page 1 from 3 literal slots to 4 Delta slots under 2,000 B, preserves reframing, and resumes at slot 5", () => {
    // Each message is 340 B; with ~290 B literal SourceDisclosure, each slot is ~630 B.
    // Literally 3 slots = ~1,890 B <= 2,000 B < 4 slots (~2,520 B).
    // With Codec v2 page_delta saving ~260 B per slot after anchor, 4 slots = ~1,740 B <= 2,000 B.
    const roots: MockRoot[] = Array.from({ length: 6 }, (_, idx) => {
      const m1 = `needle r${idx} ${"a".repeat(330)}`;
      const m2 = `tail r${idx} ${"b".repeat(1691)}`;
      return {
        id: `root-${idx}`,
        body: `${m1}${m2}`,
        messages: [Buffer.byteLength(m1), Buffer.byteLength(m1) + Buffer.byteLength(m2)]
      };
    });

    const req = makeRequest(makeReaders(roots));
    const page1 = runConditionalFieldRecallWithReceipt(req);
    expect(page1.index.result_version).toBe(ORDINARY_NATIVE_FIELD_RESULT_VERSION);
    expect(page1.index.representation.disclosure_codec).toBe("page_delta");
    const page1Ids = page1.index.entries.map(e => e.target.kind === "source_evidence" ? e.target.root_id : null);
    expect(page1Ids).toHaveLength(4);

    const { reframed, results, wire } = encodeEnvelope(req, page1);
    expect(reframed.entries).toEqual(page1.index.entries);
    expect(results).toHaveLength(4);
    expect(Array.isArray(wire.results[0]!.source_disclosure)).toBe(true);
    for (const row of wire.results.slice(1)) {
      expect(Array.isArray(row.source_disclosure)).toBe(false);
      expect(row.source_disclosure).toMatchObject({ v: 2 });
    }

    const decoded = SoulMemorySearchResponseSchema.parse(wire);
    for (const row of decoded.results) {
      expect(Array.isArray(row.source_disclosure)).toBe(true);
      expect(sourceDisclosure(row.source_disclosure!)).toMatchObject({
        material_kind: "original_body",
        evaluated_as_of: CLOCK
      });
      expect(row.source_time).toEqual(sourceDisclosure(row.source_disclosure!).source_time);
    }

    // Page 2 resumes cleanly at z_{j+1} with literal disclosure codec and covers the remaining 2 roots.
    expect(page1.index.continuation).not.toBeNull();
    const page2 = runConditionalFieldRecallWithReceipt({ ...req, continuation: page1.index.continuation });
    expect(page2.index.representation.disclosure_codec).toBeUndefined();
    const page2Ids = page2.index.entries.map(e => e.target.kind === "source_evidence" ? e.target.root_id : null);
    expect(page2Ids).toHaveLength(2);
    expect(new Set([...page1Ids, ...page2Ids])).toEqual(new Set(roots.map(r => r.id)));
  });

  it("Counterexample 12: never truncates a deferred multi-message row 2 into a small residual scrap on Page 1", () => {
    // Row 0 consumes ~1,568 B on V_1 (1,400 B + ~168 B disclosure), leaving ~432 B literal (~572 B with delta).
    // Row 1 has M1 = 500 B and M2 = 750 B (1,250 B multi-message prefix) + M3 = 1,500 B.
    // On V_1 literally, 500 + 168 = 668 > 432, so row 1 defers to V_2 where z_2 delivers 1,250 B (M1 + M2).
    // Fixed-fragment Delta sees z_1 (~1,568) + z_2 (~1,418) - savings (~140) = ~2,846 > 2,000, keeping row 1 on Page 2.
    const r0m1 = `needle r0 ${"x".repeat(1390)}`;
    const r1m1 = `needle r1 m1 ${"y".repeat(487)}`;
    const r1m2 = `r1 m2 ${"z".repeat(744)}`;
    const r1m3 = `r1 m3 ${"w".repeat(1494)}`;
    const roots: MockRoot[] = [
      { id: "r0", body: r0m1, messages: [Buffer.byteLength(r0m1)] },
      {
        id: "r1",
        body: `${r1m1}${r1m2}${r1m3}`,
        messages: [
          Buffer.byteLength(r1m1),
          Buffer.byteLength(r1m1) + Buffer.byteLength(r1m2),
          Buffer.byteLength(r1m1) + Buffer.byteLength(r1m2) + Buffer.byteLength(r1m3)
        ]
      }
    ];

    const req = makeRequest(makeReaders(roots));
    const page1 = runConditionalFieldRecallWithReceipt(req);
    expect(page1.index.entries.map(e => e.target.kind === "source_evidence" ? e.target.root_id : null))
      .toEqual(["r0"]);

    expect(page1.index.continuation).not.toBeNull();
    const page2 = runConditionalFieldRecallWithReceipt({ ...req, continuation: page1.index.continuation });
    const page2Enc = encodeEnvelope(req, page2);
    expect(page2Enc.results).toHaveLength(1);
    expect(page2Enc.results[0]!.content_preview).toBe(`${r1m1}${r1m2}`);
    expect(page2Enc.results[0]!.target).toMatchObject({
      root_id: "r1",
      span: { content_start: 0, content_end: 1250, content_complete: false }
    });
  });

  it("Residual Next extends an incomplete Page-1 slot to its next message right boundary when dependencies are contained", () => {
    const m1 = `needle user prompt ${"p".repeat(381)}`; // 400 B
    const m2 = `assistant reply ${"r".repeat(484)}`;    // 500 B -> end 900
    const m3 = `later turn ${"l".repeat(1989)}`;        // 2000 B -> end 2900
    const body = `${m1}${m2}${m3}`;
    const b1 = Buffer.byteLength(m1);
    const b2 = b1 + Buffer.byteLength(m2);
    const b3 = b2 + Buffer.byteLength(m3);

    const root: MockRoot = {
      id: "conv-1",
      body,
      messages: [b1, b2, b3],
      dependency: span => ({
        status: "complete",
        roots: [{
          occurrence_id: "occ-m2",
          utf8_span: [span[0], span[1]],
          dependencies: [{
            source_id: "conv-1",
            root_id: "conv-1",
            source_version: "1",
            content_digest: sha(body),
            occurrence_id: "occ-m1"
          }]
        }],
        prerequisites: [{
          reference: {
            source_id: "conv-1",
            root_id: "conv-1",
            source_version: "1",
            content_digest: sha(body),
            occurrence_id: "occ-m1"
          },
          status: "partial",
          utf8_span: [0, b1],
          content_span: [0, 0],
          dependencies: []
        }]
      })
    };

    const req = makeRequest(makeReaders([root]), {
      budget: defaultBudget({ page_budget: 1 })
    });
    const page1 = runConditionalFieldRecallWithReceipt(req);
    const { reframed, results } = encodeEnvelope(req, page1);
    expect(reframed.entries).toEqual(page1.index.entries);
    expect(results).toHaveLength(1);
    expect(results[0]!.content_preview).toBe(`${m1}${m2}`);
    expect(results[0]!.target).toMatchObject({
      root_id: "conv-1",
      span: { content_start: 0, content_end: b2, content_complete: false, retained_extent: "body" }
    });
  });

  it("Residual Next rejects extensions requiring a missing preceding prompt, unavailable dependency, or overflowing residual", () => {
    const m1 = `prompt ${"p".repeat(393)}`;   // [0, 400)
    const m2 = `reply ${"r".repeat(294)}`;    // [400, 700)
    const m3 = `followup ${"f".repeat(391)}`; // [700, 1100)
    const body = `${m1}${m2}${m3}`;
    const b1 = Buffer.byteLength(m1);
    const b2 = b1 + Buffer.byteLength(m2);
    const b3 = b2 + Buffer.byteLength(m3);

    // Case A: Opened at M2 ([400, 700)); M3 depends on M1 ([0, 400) < content_start=400).
    const missingPromptRoot: MockRoot = {
      id: "missing-prompt",
      body,
      messages: [b1, b2, b3],
      dependency: span => ({
        status: "partial",
        roots: [{
          occurrence_id: "occ-m3",
          utf8_span: [span[0], span[1]],
          dependencies: [{
            source_id: "missing-prompt",
            root_id: "missing-prompt",
            source_version: "1",
            content_digest: sha(body),
            occurrence_id: "occ-m1"
          }]
        }],
        prerequisites: [{
          reference: {
            source_id: "missing-prompt",
            root_id: "missing-prompt",
            source_version: "1",
            content_digest: sha(body),
            occurrence_id: "occ-m1"
          },
          status: "partial",
          utf8_span: [0, b1],
          content_span: [0, 0]
        }]
      })
    };
    const missingPromptReq = makeRequest(makeReaders([missingPromptRoot], {
      payloadRange: () => ({ start_byte: b1, end_byte: b2 })
    }), { budget: defaultBudget({ page_budget: 1 }) });
    const missingPromptPage = runConditionalFieldRecallWithReceipt(missingPromptReq);
    expect(missingPromptPage.index.entries[0]!.target).toMatchObject({
      span: { content_start: b1, content_end: b2, content_complete: false }
    });

    // Case B: M2 ([400, 700)) depends on an unavailable/erased occurrence.
    const unavailableDepRoot: MockRoot = {
      id: "erased-dep",
      body,
      messages: [b1, b2, b3],
      dependency: span => ({
        status: "partial",
        roots: [{
          occurrence_id: "occ-m2",
          utf8_span: [span[0], span[1]],
          dependencies: [{
            source_id: "other-root",
            root_id: "other-root",
            source_version: "1",
            content_digest: sha("other"),
            occurrence_id: "occ-other"
          }]
        }],
        prerequisites: [{
          reference: {
            source_id: "other-root",
            root_id: "other-root",
            source_version: "1",
            content_digest: sha("other"),
            occurrence_id: "occ-other"
          },
          status: "unavailable"
        }]
      })
    };
    const erasedReq = makeRequest(makeReaders([unavailableDepRoot], {
      payloadRange: () => ({ start_byte: 0, end_byte: b1 })
    }), { budget: defaultBudget({ page_budget: 1 }) });
    const erasedPage = runConditionalFieldRecallWithReceipt(erasedReq);
    expect(erasedPage.index.entries[0]!.target).toMatchObject({
      span: { content_start: 0, content_end: b1, content_complete: false }
    });

    // Case C: M2 exceeds residualBytes (400 + 1800 > 2000).
    const largeM2 = `huge ${"h".repeat(1795)}`;
    const largeBody = `${m1}${largeM2}`;
    const overflowRoot: MockRoot = {
      id: "overflow-next",
      body: largeBody,
      messages: [b1, b1 + Buffer.byteLength(largeM2)]
    };
    const overflowReq = makeRequest(makeReaders([overflowRoot]), { budget: defaultBudget({ page_budget: 1 }) });
    const overflowPage = runConditionalFieldRecallWithReceipt(overflowReq);
    expect(overflowPage.index.entries[0]!.target).toMatchObject({
      span: { content_start: 0, content_end: b1, content_complete: false }
    });
  });

  it("falls back cleanly to literal shrink when outer max_encoded_bytes rejects the widened Delta page", () => {
    const roots: MockRoot[] = Array.from({ length: 4 }, (_, idx) => {
      const m1 = `needle r${idx} ${"a".repeat(389)}`;
      const m2 = `tail r${idx} ${"b".repeat(1691)}`;
      return {
        id: `root-${idx}`,
        body: `${m1}${m2}`,
        messages: [Buffer.byteLength(m1), Buffer.byteLength(m1) + Buffer.byteLength(m2)]
      };
    });
    const req = makeRequest(makeReaders(roots), {
      delivery_budget: { max_total_tokens: 2_000, max_encoded_bytes: 5_500 }
    });
    const page1 = runConditionalFieldRecallWithReceipt(req);
    expect(page1.index.representation.disclosure_codec).toBeUndefined();
    expect(page1.index.entries.length).toBeLessThan(4);
    expect(page1.index.entries.length).toBeGreaterThanOrEqual(1);

    expect(() => runConditionalFieldRecallWithReceipt(makeRequest(makeReaders(roots), {
      delivery_budget: { max_total_tokens: 2_000, max_encoded_bytes: 64 }
    }))).toThrow("Recall output budget cannot carry its required public envelope");
  });

  it("handles bounded narrower reprojection, rejects unknown dependencies, preserves omitted fragments, respects literal codec, and never restores framing work", () => {
    // 1. Bounded narrower reprojection returning fewer entries than widened.j must not crash.
    const eightRoots: MockRoot[] = Array.from({ length: 8 }, (_, idx) => {
      const m1 = `needle r${idx} ${"a".repeat(330)}`;
      return { id: `b-${idx}`, body: m1, messages: [Buffer.byteLength(m1)] };
    });
    const tightReprojReq = makeRequest(makeReaders(eightRoots), {
      budget: defaultBudget({ page_budget: 10, work_units: 260, finalization_reserve: 10 })
    });
    const tightRes = runConditionalFieldRecallWithReceipt(tightReprojReq);
    expect(tightRes.index.entries.length).toBeLessThanOrEqual(8);

    // 2. Next rejects occurrences with unknown (undefined) prerequisite declarations.
    const m1 = `needle prompt ${"p".repeat(386)}`; // 400 B
    const m2 = `reply ${"r".repeat(494)}`;         // 500 B
    const m3 = `tail ${"t".repeat(1995)}`;         // 2000 B
    const unknownDepBody = `${m1}${m2}${m3}`;
    const unknownDepRoot: MockRoot = {
      id: "unknown-dep",
      body: unknownDepBody,
      messages: [400, 900, 2900],
      dependency: span => ({
        status: "unknown",
        roots: [{ occurrence_id: "occ-m2", utf8_span: [span[0], span[1]] }],
        prerequisites: []
      })
    };
    const unknownDepPage = runConditionalFieldRecallWithReceipt(
      makeRequest(makeReaders([unknownDepRoot], {
        payloadRange: () => ({ start_byte: 0, end_byte: 400 })
      }), { budget: defaultBudget({ page_budget: 1 }) })
    );
    expect(unknownDepPage.index.entries[0]!.target).toMatchObject({
      span: { content_start: 0, content_end: 400, content_complete: false }
    });

    // 3. Omitted middle fragment (payload_available: false) never silently materializes bytes under Delta packing,
    // and encodeRecallPageResponse respects explicit disclosure_codec: "literal".
    const probeEnc = encodeEnvelope(
      makeRequest(makeReaders([{ id: "probe", body: "x", messages: [] }])),
      runConditionalFieldRecallWithReceipt(makeRequest(makeReaders([{ id: "probe", body: "x", messages: [] }])))
    );
    const discBytes = Buffer.byteLength(JSON.stringify({ source_disclosure: probeEnc.results[0]!.source_disclosure }));
    const omittedHead = `needle ${"h".repeat(Math.max(1, 2_000 - 2 * discBytes - 39))}`;
    const omittedMid = "mid twenty byte text";
    const omittedTail = "end twenty byte text";
    const omittedMidRoots: MockRoot[] = [
      { id: "om-0", body: omittedHead, messages: [] },
      { id: "om-1", body: omittedMid, messages: [], omitPayload: true },
      { id: "om-2", body: omittedTail, messages: [] }
    ];
    const omittedReq = makeRequest(makeReaders(omittedMidRoots));
    const omittedExec = runConditionalFieldRecallWithReceipt(omittedReq);
    const omittedWire = encodeEnvelope(omittedReq, omittedExec);
    expect(omittedWire.results.map(row => [row.target.kind === "source_evidence" && row.target.root_id, row.payload_available]))
      .toEqual([["om-0", true], ["om-1", false], ["om-2", true]]);
    expect(omittedWire.results[1]?.content_preview).toBe("[payload omitted]");
    expect(omittedWire.results[1]?.target).toMatchObject({ root_id: "om-1" });

    // 3b. A locked tail one byte over the residual is deferred intact.
    const remaining = omittedWire.results[2]!.budget_state.remaining_tokens;
    expect(remaining).toBeTypeOf("number");
    const tailCapacity = remaining! + Buffer.byteLength(omittedTail);
    const tooLargeTail = "z".repeat(tailCapacity + 1);
    const fittingTail = "y".repeat(tailCapacity);

    const requestWithTail = (body: string) => makeRequest(makeReaders([
      ...omittedMidRoots.slice(0, 2), { id: "om-2", body, messages: [] }
    ]));
    const oversizeReq = requestWithTail(tooLargeTail);
    const oversize = runConditionalFieldRecallWithReceipt(oversizeReq);
    const first = encodeEnvelope(oversizeReq, oversize);
    expect(first.results).toHaveLength(2);
    expect(first.results[0]?.target).toMatchObject({ root_id: "om-0", span: { content_complete: true } });
    expect(first.results[1]?.payload_available).toBe(false);
    const resumed = runConditionalFieldRecallWithReceipt({ ...oversizeReq, continuation: oversize.index.continuation });
    const second = encodeEnvelope(oversizeReq, resumed);
    expect(second.results).toHaveLength(1);
    expect(second.results[0]?.content_preview).toBe(tooLargeTail);
    expect(second.results[0]?.target).toMatchObject({ root_id: "om-2",
      span: { content_end: tailCapacity + 1, content_complete: true } });

    const fittingReq = requestWithTail(fittingTail);
    const fitting = encodeEnvelope(fittingReq, runConditionalFieldRecallWithReceipt(fittingReq));
    expect(fitting.results).toHaveLength(3);
    expect(fitting.results[1]?.payload_available).toBe(false);
    expect(fitting.results[2]?.content_preview).toBe(fittingTail);
    expect(fitting.results[2]?.target).toMatchObject({ root_id: "om-2",
      span: { content_end: tailCapacity, content_complete: true } });
    const literalReq = makeRequest(makeReaders(omittedMidRoots.slice(1)));
    const literalExec = runConditionalFieldRecallWithReceipt(literalReq);
    const literalIndex = {
      ...literalExec.index,
      representation: { ...literalExec.index.representation, disclosure_codec: "literal" as const }
    };
    const literalPreviews = captureIndexPreviews(literalIndex, literalReq.readers, WS);
    const literalMeta = captureIndexSourceMetadata(literalExec.index);
    const literalResults = encodeIndexResults(literalIndex, literalPreviews, 2_000, literalMeta);
    const literalWire = encodeRecallPageResponse({
      delivery_id: "delivery_literal",
      index: literalIndex,
      results: literalResults,
      active_constraints: [],
      active_constraints_count: null,
      degradation_reason: null
    });
    expect(literalWire.results).toHaveLength(2);
    expect(Array.isArray(literalWire.results[0]!.source_disclosure)).toBe(true);
    expect(Array.isArray(literalWire.results[1]!.source_disclosure)).toBe(true);
    expect(SoulMemorySearchResponseWireSchema.safeParse({
      ...omittedWire.wire,
      index: {
        ...omittedWire.wire.index!,
        representation: { ...omittedWire.wire.index!.representation, disclosure_codec: "literal" }
      }
    }).success).toBe(false);
    expect(SoulMemorySearchResponseWireSchema.safeParse({
      ...omittedWire.wire,
      index: {
        ...omittedWire.wire.index!,
        representation: {
          schema_version: omittedWire.wire.index!.representation.schema_version,
          policy: omittedWire.wire.index!.representation.policy,
          page_budget: omittedWire.wire.index!.representation.page_budget,
          identity_tie_break: omittedWire.wire.index!.representation.identity_tie_break
        }
      }
    }).success).toBe(false);

    // 4. Next refuses to extend when dependency reader or authorized scopes are absent.
    const noDepReaderRoot: MockRoot = { id: "no-dep-reader", body: unknownDepBody, messages: [400, 900, 2900] };
    const noDepReaderPage = runConditionalFieldRecallWithReceipt(
      makeRequest(makeReaders([noDepReaderRoot], { payloadRange: () => ({ start_byte: 0, end_byte: 400 }) }), {
        budget: defaultBudget({ page_budget: 1 })
      })
    );
    expect(noDepReaderPage.index.entries[0]!.target).toMatchObject({
      span: { content_start: 0, content_end: 400, content_complete: false }
    });
    const noScopeReaders = makeReaders([{
      ...noDepReaderRoot,
      dependency: span => ({
        status: "complete",
        roots: [{ occurrence_id: "occ-m2", utf8_span: [span[0], span[1]], dependencies: [] }],
        prerequisites: []
      })
    }], { payloadRange: () => ({ start_byte: 0, end_byte: 400 }) });
    const noScopePayload = new BoundedIndexPayload({
      readers: noScopeReaders,
      workspaceId: WS,
      authorizedScopes: undefined,
      asOf: CLOCK,
      remainingMemoryBytes: 1_000_000,
      manifestationFor: () => "excerpt"
    });
    noScopePayload.finalize(noDepReaderPage.index.entries, 100);
    expect(noScopePayload.extendNextMessageBoundary({
      entry: noDepReaderPage.index.entries[0]!,
      residualBytes: 800,
      availableWork: 100,
      framingReserve: 10,
      retentionBytes: 0
    })).toEqual({ extendedBytes: 0, spentWork: 0 });

    // 5. Framing work spent during Next is never restored into the outer fit allowance.
    let heavyNextCalls = 0;
    const heavyRoot: MockRoot = {
      id: "heavy-next",
      body: unknownDepBody,
      messages: [400, 900, 2900],
      dependency: span => ({
        status: "complete",
        roots: [{ occurrence_id: "occ-m2", utf8_span: [span[0], span[1]], dependencies: [] }],
        prerequisites: []
      })
    };
    const heavyReaders: ObserverReaders = {
      ...makeReaders([heavyRoot]),
      sourceRoot: input => {
        const base = makeReaders([heavyRoot]).sourceRoot!(input);
        if ((input.offset ?? 0) > 0) {
          heavyNextCalls += 1;
          return { ...base, nativeWork: 8 };
        }
        return base;
      }
    };
    let observedFitAllowance: number | undefined;
    runConditionalFieldRecallWithReceipt(makeRequest(heavyReaders, {
      budget: defaultBudget({ page_budget: 10, work_units: 70, finalization_reserve: 5 }),
      observe_page_attempt: capture => {
        observedFitAllowance ??= capture().allowance.work_units;
      }
    }));
    if (heavyNextCalls > 0 && observedFitAllowance !== undefined) {
      expect(observedFitAllowance).toBeLessThan(70);
    }
  });

  it("blocks extendNextMessageBoundary across a zero-width [400, 400] excerpt while allowing a trailing [900, 900] excerpt", () => {
    const m1 = `prompt ${"p".repeat(393)}`;   // 400 B
    const m2 = `reply ${"r".repeat(494)}`;    // 500 B -> end 900
    const m3 = `tail ${"t".repeat(1995)}`;    // 2000 B -> end 2900
    const body = `${m1}${m2}${m3}`;
    const b1 = Buffer.byteLength(m1, "utf8");
    const b2 = b1 + Buffer.byteLength(m2, "utf8");
    const b3 = b2 + Buffer.byteLength(m3, "utf8");

    const mkOcc = (id: string, utf8_span: readonly [number, number], completeness: "complete" | "excerpt",
      deps?: readonly never[]): HostOccurrence => ({
      occurrence_id: id, utf8_span, role: "user", channel: null, author_ref: null, container_ref: null,
      upstream_message_ref: null, upstream_position: null, completeness, fidelity: "original_bytes",
      ...(deps === undefined ? {} : { semantic_dependencies: deps })
    });
    const runWithOccurrences = (id: string, occurrences: readonly HostOccurrence[]) => {
      const baseReaders = makeReaders([{ id, body, messages: [b1, b2, b3] }], {
        payloadRange: () => ({ start_byte: 0, end_byte: b1 })
      });
      const rootTarget = sourceRecallTarget({
        workspace_id: WS,
        root_kind: "source_record",
        root_id: id,
        source_version: "1",
        content_digest: sha(body),
        evidence_object_id: null
      });
      const readers: ObserverReaders = {
        ...baseReaders,
        sourceDependencies: depInput => readSourceDependencyDelivery({
          readHostDependency: workspace => ({
            status: "ready",
            source: sourceIndexTarget(rootTarget, id, Buffer.byteLength(body, "utf8")),
            occurrence: occurrences[0],
            text: body,
            content_span: [0, Buffer.byteLength(body, "utf8")],
            content_complete: true,
            resources: { work: 1, native_bytes: 0, memory_bytes: 0, sql_internal_work: "unknown" },
            inventory: {
              contract: "host-occurrence-v1",
              issuer: { namespace: "fixture", workspace_id: workspace, producer: "fixture", basis: "pinned_dataset" },
              occurrences
            }
          })
        }, depInput)
      };
      return runConditionalFieldRecallWithReceipt(makeRequest(readers, {
        budget: defaultBudget({ page_budget: 1 })
      }));
    };

    const blockedPage = runWithOccurrences("zw-blocked", [
      mkOcc("occ-m1", [0, b1], "complete", []),
      mkOcc("occ-empty", [b1, b1], "excerpt"),
      mkOcc("occ-m2", [b1, b2], "complete", []),
      mkOcc("occ-m3", [b2, b3], "complete", [])
    ]);
    expect(blockedPage.index.entries[0]!.target).toMatchObject({
      span: { content_start: 0, content_end: b1, content_complete: false }
    });

    const trailingPage = runWithOccurrences("zw-trailing", [
      mkOcc("occ-m1", [0, b1], "complete", []),
      mkOcc("occ-m2", [b1, b2], "complete", []),
      mkOcc("occ-empty", [b2, b2], "excerpt"),
      mkOcc("occ-m3", [b2, b3], "complete", [])
    ]);
    expect(trailingPage.index.entries[0]!.target).toMatchObject({
      span: { content_start: 0, content_end: b2, content_complete: false }
    });

    // Defense in depth: nextExtensionDependenciesSafe also rejects a zero-width root if incomplete_occurrences is omitted.
    const forgedZeroWidthReaders = makeReaders([{
      id: "zw-forged",
      body,
      messages: [b1, b2, b3],
      dependency: span => ({
        status: "complete",
        roots: [
          { occurrence_id: "occ-empty", utf8_span: [span[0], span[0]], dependencies: [] },
          { occurrence_id: "occ-m2", utf8_span: [span[0], span[1]], dependencies: [] }
        ],
        prerequisites: []
      })
    }], { payloadRange: () => ({ start_byte: 0, end_byte: b1 }) });
    const forgedZeroWidthPage = runConditionalFieldRecallWithReceipt(makeRequest(forgedZeroWidthReaders, {
      budget: defaultBudget({ page_budget: 1 })
    }));
    expect(forgedZeroWidthPage.index.entries[0]!.target).toMatchObject({
      span: { content_start: 0, content_end: b1, content_complete: false }
    });
  });

  it("widens Page 1 to 10 and 16 short turns under 3,000 B with Page-2 resumption, and stays literal at 17 tiny entries", () => {
    const shortRoots = (count: number, padLen: number): MockRoot[] =>
      Array.from({ length: count }, (_, idx) => {
        const m1 = `needle s${String(idx).padStart(2, "0")} ${"a".repeat(padLen)}`;
        return { id: `short-${idx}`, body: m1, messages: [Buffer.byteLength(m1)] };
      });

    // 12 roots x ~200 B body: literal fits ~6, Delta under 3,000 B widens to 10, Page 2 resumes cleanly with remaining 2.
    const roots12 = shortRoots(12, 188);
    const req12 = makeRequest(makeReaders(roots12), {
      budget: defaultBudget({ page_budget: 16 }),
      delivery_budget: { max_total_tokens: 3_000, max_encoded_bytes: 1_000_000 }
    });
    const page1_10 = runConditionalFieldRecallWithReceipt(req12);
    expect(page1_10.index.representation.disclosure_codec).toBe("page_delta");
    expect(page1_10.index.entries.length).toBeGreaterThanOrEqual(10);
    expect(page1_10.index.entries.length).toBeLessThan(12);
    const ids10 = page1_10.index.entries.map(e => e.target.kind === "source_evidence" ? e.target.root_id : null);
    const page2_10 = runConditionalFieldRecallWithReceipt({ ...req12, continuation: page1_10.index.continuation });
    const ids10p2 = page2_10.index.entries.map(e => e.target.kind === "source_evidence" ? e.target.root_id : null);
    expect(new Set([...ids10, ...ids10p2])).toEqual(new Set(roots12.map(r => r.id)));
    expect(ids10.length + ids10p2.length).toBe(12);

    // 18 roots x ~120 B body: Delta under 3,000 B widens all the way to the 16-slot prefix cap, Page 2 delivers 2.
    const roots18 = shortRoots(18, 108);
    const req18 = makeRequest(makeReaders(roots18), {
      budget: defaultBudget({ page_budget: 20 }),
      delivery_budget: { max_total_tokens: 3_000, max_encoded_bytes: 1_000_000 }
    });
    const page1_16 = runConditionalFieldRecallWithReceipt(req18);
    expect(page1_16.index.representation.disclosure_codec).toBe("page_delta");
    expect(page1_16.index.entries).toHaveLength(16);
    const page2_16 = runConditionalFieldRecallWithReceipt({ ...req18, continuation: page1_16.index.continuation });
    expect(page2_16.index.entries).toHaveLength(2);
    expect(new Set([
      ...page1_16.index.entries.map(e => e.target.kind === "source_evidence" ? e.target.root_id : null),
      ...page2_16.index.entries.map(e => e.target.kind === "source_evidence" ? e.target.root_id : null)
    ])).toEqual(new Set(roots18.map(r => r.id)));

    // 17 tiny entries fitting literally within max_total_tokens trigger exceedsPrefixLimit and stay literal.
    const tinyRoots = shortRoots(17, 1);
    const tinyReq = makeRequest(makeReaders(tinyRoots), {
      budget: defaultBudget({ page_budget: 20 }),
      delivery_budget: { max_total_tokens: 6_000, max_encoded_bytes: 1_000_000 }
    });
    const tinyPage1 = runConditionalFieldRecallWithReceipt(tinyReq);
    expect(tinyPage1.index.representation.disclosure_codec).toBeUndefined();
    expect(tinyPage1.index.entries).toHaveLength(17);
  });

  it("packs 24 passage entries with page delta while the same legacy request packs 16", () => {
    const roots = Array.from({ length: 24 }, (_, idx) => {
      const body = `needle s${String(idx).padStart(2, "0")} ${"a".repeat(108)}`;
      return { id: `wide-${idx}`, body, messages: [Buffer.byteLength(body)] };
    });
    const request = {
      budget: defaultBudget({ page_budget: 24 }),
      delivery_budget: { max_total_tokens: 6_000, max_encoded_bytes: 1_000_000 }
    };
    const passage = runConditionalFieldRecallWithReceipt(makeRequest(makeReaders(roots), { ...request, response_view: "passage" }));
    expect(passage.index.representation.disclosure_codec).toBe("page_delta");
    expect(passage.index.entries).toHaveLength(24);
    for (const response_view of ["full", "compact"] as const) {
      const legacy = runConditionalFieldRecallWithReceipt(makeRequest(makeReaders(roots), { ...request, response_view }));
      expect(legacy.index.representation.disclosure_codec).toBe("page_delta");
      expect(legacy.index.entries).toHaveLength(16);
    }
  });

  it("prioritizes core match-reaching before widening slots 6..16 without double-reading SQLite, and leaves complete roots untouched", () => {
    const m1 = `needle lead ${"a".repeat(288)}`; // 300 B
    const m2 = `target match ${"b".repeat(487)}`; // 500 B -> end 800
    const b1 = Buffer.byteLength(m1, "utf8");
    const b2 = b1 + Buffer.byteLength(m2, "utf8");
    const body = `${m1}${m2}`;

    const matchRoot: MockRoot = {
      id: "core-match",
      body,
      messages: [b1, b2],
      dependency: span => ({
        status: "complete",
        roots: [{ occurrence_id: "occ-m2", utf8_span: [span[0], span[1]], dependencies: [] }],
        prerequisites: []
      })
    };
    const shortFillers: MockRoot[] = Array.from({ length: 9 }, (_, idx) => {
      const text = `needle filler ${idx} ${"f".repeat(203)}`; // ~220 B
      return { id: `filler-${idx}`, body: text, messages: [Buffer.byteLength(text, "utf8")] };
    });
    const allRoots = [shortFillers[0]!, matchRoot, ...shortFillers.slice(1)];

    let extReadsForMatch = 0;
    const baseReaders = makeReaders(allRoots, {
      payloadRange: target => target.root_id === "core-match" ? { start_byte: 0, end_byte: b1 } : undefined
    });
    const countingReaders: ObserverReaders = {
      ...baseReaders,
      nominateSources: input => {
        const nom = baseReaders.nominateSources!(input);
        return {
          ...nom,
          navigation_digests: { original: sha("nav") },
          witness: [{
            reference: "occ-match",
            attempt: 1,
            source: sourceIndexTarget(nom.admitted_roots![1]!, "core-match", Buffer.byteLength(body, "utf8")),
            view: "original",
            route: {
              kind: "vector",
              native_rank: 1,
              cosine: 0.9,
              window: {
                status: "available",
                window: { window_id: sha("win"), start_byte: b1 + 10, end_byte: b1 + 20, content_digest: sha(body) }
              }
            }
          }]
        };
      },
      sourceRoot: input => {
        if (input.rootId === "core-match" && (input.offset ?? 0) > 0) extReadsForMatch += 1;
        return baseReaders.sourceRoot!(input);
      }
    };

    const req = makeRequest(countingReaders, {
      budget: defaultBudget({ page_budget: 10 }),
      delivery_budget: { max_total_tokens: 3_000, max_encoded_bytes: 1_000_000 }
    });
    const page1 = runConditionalFieldRecallWithReceipt(req);
    expect(page1.index.representation.disclosure_codec).toBe("page_delta");
    // Core match-reaching extended core-match to M2 (only once!) AND still widened beyond 5 slots.
    expect(extReadsForMatch).toBe(1);
    expect(page1.index.entries.length).toBeGreaterThan(5);
    expect(page1.index.entries.length).toBeLessThan(10);
    const enc = encodeIndexResults(
      page1.index,
      captureIndexPreviews(page1.index, countingReaders, WS),
      3_000,
      captureIndexSourceMetadata(page1.index)
    );
    const deliveredMatch = enc.find(r => r.target.kind === "source_evidence" && r.target.root_id === "core-match");
    expect(deliveredMatch?.content_preview).toBe(`${m1}${m2}`);
    expect(deliveredMatch?.target).toMatchObject({ span: { content_start: 0, content_end: b2, content_complete: true } });

    // Complete single-turn roots: zero extension reads, full 3,000 B widens beyond 5 slots.
    let completeExtReads = 0;
    const completeRoots: MockRoot[] = Array.from({ length: 12 }, (_, idx) => {
      const text = `needle complete ${String(idx).padStart(2, "0")} ${"c".repeat(179)}`; // ~200 B
      return { id: `complete-${idx}`, body: text, messages: [Buffer.byteLength(text, "utf8")] };
    });
    const completeBase = makeReaders(completeRoots);
    const completeReaders: ObserverReaders = {
      ...completeBase,
      sourceRoot: input => {
        if ((input.offset ?? 0) > 0) completeExtReads += 1;
        return completeBase.sourceRoot!(input);
      }
    };
    const completePage1 = runConditionalFieldRecallWithReceipt(makeRequest(completeReaders, {
      budget: defaultBudget({ page_budget: 16 }),
      delivery_budget: { max_total_tokens: 3_000, max_encoded_bytes: 1_000_000 }
    }));
    expect(completeExtReads).toBe(0);
    expect(completePage1.index.entries.length).toBeGreaterThanOrEqual(10);
  });

  it("extends multiple message boundaries (M1 -> M2 -> M3) via multi-pass residual Next and rolls back cleanly on outer max_encoded_bytes overflow", () => {
    const m1 = `needle m1 ${"a".repeat(290)}`; // 300 B
    const m2 = `m2 ${"b".repeat(297)}`;        // 300 B -> end 600
    const m3 = `m3 ${"c".repeat(297)}`;        // 300 B -> end 900
    const m4 = `m4 ${"d".repeat(2497)}`;       // 2500 B -> end 3400
    const b1 = Buffer.byteLength(m1, "utf8");
    const b2 = b1 + Buffer.byteLength(m2, "utf8");
    const b3 = b2 + Buffer.byteLength(m3, "utf8");
    const b4 = b3 + Buffer.byteLength(m4, "utf8");
    const body = `${m1}${m2}${m3}${m4}`;

    const multiRoot: MockRoot = {
      id: "multi-hop",
      body,
      messages: [b1, b2, b3, b4],
      dependency: span => ({
        status: "complete",
        roots: [{ occurrence_id: "occ", utf8_span: [span[0], span[1]], dependencies: [] }],
        prerequisites: []
      })
    };
    const readers = makeReaders([multiRoot], { payloadRange: () => ({ start_byte: 0, end_byte: b1 }) });
    const req = makeRequest(readers, {
      budget: defaultBudget({ page_budget: 1 }),
      delivery_budget: { max_total_tokens: 3_000, max_encoded_bytes: 1_000_000 }
    });
    const extendedPage = runConditionalFieldRecallWithReceipt(req);
    expect(extendedPage.index.entries[0]!.target).toMatchObject({
      span: { content_start: 0, content_end: b3, content_complete: false }
    });
    const extendedWire = encodeEnvelope(req, extendedPage);
    expect(extendedWire.results[0]!.content_preview).toBe(`${m1}${m2}${m3}`);

    // Outer max_encoded_bytes tighter than extended envelope forces restoreFragments() rollback to M1 only.
    const extendedBytes = Buffer.byteLength(JSON.stringify(extendedWire.wire), "utf8");
    const tightOuterReq = makeRequest(readers, {
      budget: defaultBudget({ page_budget: 1 }),
      delivery_budget: { max_total_tokens: 3_000, max_encoded_bytes: extendedBytes - 100 }
    });
    const rolledBackPage = runConditionalFieldRecallWithReceipt(tightOuterReq);
    expect(rolledBackPage.index.representation.disclosure_codec).toBeUndefined();
    expect(rolledBackPage.index.entries[0]!.target).toMatchObject({
      span: { content_start: 0, content_end: b1, content_complete: false }
    });
    const rolledBackWire = encodeEnvelope(tightOuterReq, rolledBackPage);
    expect(rolledBackWire.results[0]!.content_preview).toBe(m1);
  });

  it("never shrinks Page 1 below firstVirtualWidth when work_units is tight during core match-reaching", () => {
    const m1 = `needle lead ${"a".repeat(338)}`; // 350 B
    const m2 = `target match ${"b".repeat(487)}`; // 500 B -> end 850
    const b1 = Buffer.byteLength(m1, "utf8");
    const b2 = b1 + Buffer.byteLength(m2, "utf8");
    const matchBody = `${m1}${m2}`;

    const matchRoot: MockRoot = {
      id: "tight-core-match",
      body: matchBody,
      messages: [b1, b2],
      dependency: span => ({
        status: "complete",
        roots: [{ occurrence_id: "occ-m2", utf8_span: [span[0], span[1]], dependencies: [] }],
        prerequisites: []
      })
    };
    const fillers: MockRoot[] = Array.from({ length: 7 }, (_, idx) => {
      const text = `needle filler ${idx} ${"f".repeat(333)}`; // ~350 B
      return { id: `tight-filler-${idx}`, body: text, messages: [Buffer.byteLength(text, "utf8")] };
    });
    const allRoots = [fillers[0]!, matchRoot, ...fillers.slice(1)];
    const baseReaders = makeReaders(allRoots, {
      payloadRange: target => target.root_id === "tight-core-match" ? { start_byte: 0, end_byte: b1 } : undefined
    });
    const heavyReaders: ObserverReaders = {
      ...baseReaders,
      nominateSources: input => {
        const nom = baseReaders.nominateSources!(input);
        return {
          ...nom,
          navigation_digests: { original: sha("nav-tight") },
          witness: [{
            reference: "occ-tight-match",
            attempt: 1,
            source: sourceIndexTarget(nom.admitted_roots![1]!, "tight-core-match", Buffer.byteLength(matchBody, "utf8")),
            view: "original",
            route: {
              kind: "vector",
              native_rank: 1,
              cosine: 0.9,
              window: {
                status: "available",
                window: { window_id: sha("win-tight"), start_byte: b1 + 10, end_byte: b1 + 20, content_digest: sha(matchBody) }
              }
            }
          }]
        };
      },
      sourceRoot: input => {
        const base = baseReaders.sourceRoot!(input);
        if (input.rootId === "tight-core-match" && (input.offset ?? 0) > 0) {
          return { ...base, nativeWork: 16 };
        }
        return base;
      }
    };

    // Baseline literal width under generous budget: 4 entries (~630 B each -> 4 fit in 3,000 B, 5 overflow).
    const generous = runConditionalFieldRecallWithReceipt(makeRequest(baseReaders, {
      budget: defaultBudget({ page_budget: 10 }),
      delivery_budget: { max_total_tokens: 3_000, max_encoded_bytes: 1_000_000 }
    }));
    expect(generous.index.entries.length).toBeGreaterThanOrEqual(4);

    // Sweep across the paid framing boundary after the eight-entry projection.
    // A fitted page must retain at least the four-entry literal baseline.
    let succeededCount = 0;
    let interruptedCount = 0;
    for (let work = 380; work <= 700; work += 8) {
      let res: ReturnType<typeof runConditionalFieldRecallWithReceipt>;
      try {
        res = runConditionalFieldRecallWithReceipt(makeRequest(heavyReaders, {
          budget: defaultBudget({ page_budget: 10, work_units: work, finalization_reserve: 100 }),
          delivery_budget: { max_total_tokens: 3_000, max_encoded_bytes: 1_000_000 }
        }));
      } catch (error) {
        expect(error).toMatchObject({ code: "CONFLICT", details: { outcome: "resource_exhausted" } });
        interruptedCount += 1;
        continue;
      }
      expect(res.execution_receipt.actual?.request_work_units_spent).toBeLessThanOrEqual(work);
      if (res.index.completeness.transport === "interrupted") {
        interruptedCount += 1;
        continue;
      }
      succeededCount += 1;
      expect(res.index.entries.length, `framed at ${work} work units`).toBeGreaterThanOrEqual(4);
    }
    expect(succeededCount).toBeGreaterThan(5);
    expect(interruptedCount).toBeGreaterThan(0);
  });

  it("skips already-failed core slots in residual Next without repeating SQLite reads or dependency checks, while extending succeeded core slots", () => {
    const m0 = `prior prompt ${"q".repeat(287)}`;       // [0, 300)
    const m1 = `needle lead ${"a".repeat(288)}`;        // [300, 600)
    const m2 = `target blocked ${"b".repeat(285)}`;     // [600, 900)
    const m3 = `tail ${"c".repeat(1995)}`;              // [900, 2900)
    const b0 = Buffer.byteLength(m0, "utf8");
    const b1 = b0 + Buffer.byteLength(m1, "utf8");
    const b2 = b1 + Buffer.byteLength(m2, "utf8");
    const b3 = b2 + Buffer.byteLength(m3, "utf8");
    const depFailBody = `${m0}${m1}${m2}${m3}`;

    const depFailRoot: MockRoot = {
      id: "core-dep-fail",
      body: depFailBody,
      messages: [b0, b1, b2, b3],
      dependency: span => ({
        status: "partial",
        roots: [{
          occurrence_id: "occ-m2",
          utf8_span: [span[0], span[1]],
          dependencies: [{
            source_id: "core-dep-fail",
            root_id: "core-dep-fail",
            source_version: "1",
            content_digest: sha(depFailBody),
            occurrence_id: "occ-m0"
          }]
        }],
        prerequisites: [{
          reference: {
            source_id: "core-dep-fail",
            root_id: "core-dep-fail",
            source_version: "1",
            content_digest: sha(depFailBody),
            occurrence_id: "occ-m0"
          },
          status: "partial",
          utf8_span: [0, b0],
          content_span: [0, 0]
        }]
      })
    };

    // Second core slot succeeds in reaching M2 during core pass AND still has M3 to extend in residual Next.
    const okM1 = `needle ok ${"k".repeat(290)}`;   // [0, 300)
    const okM2 = `ok target ${"m".repeat(290)}`;   // [300, 600)
    const okM3 = `ok more ${"n".repeat(292)}`;     // [600, 900)
    const okM4 = `ok tail ${"z".repeat(1992)}`;    // [900, 2900)
    const okB1 = Buffer.byteLength(okM1, "utf8");
    const okB2 = okB1 + Buffer.byteLength(okM2, "utf8");
    const okB3 = okB2 + Buffer.byteLength(okM3, "utf8");
    const okB4 = okB3 + Buffer.byteLength(okM4, "utf8");
    const okBody = `${okM1}${okM2}${okM3}${okM4}`;
    const okRoot: MockRoot = {
      id: "core-ok-then-more",
      body: okBody,
      messages: [okB1, okB2, okB3, okB4],
      dependency: span => ({
        status: "complete",
        roots: [{ occurrence_id: "occ-ok", utf8_span: [span[0], span[1]], dependencies: [] }],
        prerequisites: []
      })
    };

    const fillers: MockRoot[] = Array.from({ length: 4 }, (_, idx) => {
      const text = `needle filler ${idx} ${"f".repeat(233)}`; // ~250 B
      return { id: `dup-filler-${idx}`, body: text, messages: [Buffer.byteLength(text, "utf8")] };
    });

    const allRoots = [depFailRoot, okRoot, ...fillers];
    const baseReaders = makeReaders(allRoots, {
      payloadRange: target => {
        if (target.root_id === "core-dep-fail") return { start_byte: b0, end_byte: b1 };
        if (target.root_id === "core-ok-then-more") return { start_byte: 0, end_byte: okB1 };
        return undefined;
      }
    });

    let failExtReads = 0;
    let failExtDepChecks = 0;
    let failDeliveredDepChecks = 0;
    const countingReaders: ObserverReaders = {
      ...baseReaders,
      nominateSources: input => {
        const nom = baseReaders.nominateSources!(input);
        return {
          ...nom,
          navigation_digests: { original: sha("nav-dup") },
          witness: [
            {
              reference: "occ-fail-match",
              attempt: 1,
              source: sourceIndexTarget(nom.admitted_roots![0]!, "core-dep-fail", b3),
              view: "original",
              route: {
                kind: "vector",
                native_rank: 1,
                cosine: 0.95,
                window: {
                  status: "available",
                  window: { window_id: sha("win-fail"), start_byte: b1 + 10, end_byte: b1 + 20, content_digest: sha(depFailBody) }
                }
              }
            },
            {
              reference: "occ-ok-match",
              attempt: 2,
              source: sourceIndexTarget(nom.admitted_roots![1]!, "core-ok-then-more", okB4),
              view: "original",
              route: {
                kind: "vector",
                native_rank: 2,
                cosine: 0.9,
                window: {
                  status: "available",
                  window: { window_id: sha("win-ok"), start_byte: okB1 + 10, end_byte: okB1 + 20, content_digest: sha(okBody) }
                }
              }
            }
          ]
        };
      },
      sourceRoot: input => {
        if (input.rootId === "core-dep-fail" && (input.offset ?? 0) > b0) failExtReads += 1;
        return baseReaders.sourceRoot!(input);
      },
      sourceDependencies: input => {
        if (input.target.root_id === "core-dep-fail") {
          if (input.span[1] > b1) failExtDepChecks += 1;
          else failDeliveredDepChecks += 1;
        }
        return baseReaders.sourceDependencies!(input);
      }
    };

    const req = makeRequest(countingReaders, {
      budget: defaultBudget({ page_budget: 6 }),
      delivery_budget: { max_total_tokens: 3_500, max_encoded_bytes: 1_000_000 }
    });
    const page1 = runConditionalFieldRecallWithReceipt(req);
    expect(failExtReads).toBe(1);
    expect(failExtDepChecks).toBe(1);
    expect(failDeliveredDepChecks).toBe(1);

    const failEntry = page1.index.entries.find(e => e.target.kind === "source_evidence" && e.target.root_id === "core-dep-fail");
    expect(failEntry?.target).toMatchObject({
      span: { content_start: b0, content_end: b1, content_complete: false }
    });
    const okEntry = page1.index.entries.find(e => e.target.kind === "source_evidence" && e.target.root_id === "core-ok-then-more");
    expect(okEntry?.target).toMatchObject({
      span: { content_start: 0, content_end: okB3, content_complete: false }
    });
  });

  it("lets Residual Next deliver a matched M2 that core match-reaching deferred only due to temporary reprojectWorkHold, and bounds snapshot rollback to touched keys", () => {
    const m1 = `user prompt ${"p".repeat(388)}`; // 400 B
    const m2 = `matched assistant ${"m".repeat(382)}`; // 400 B -> end 800
    const m3 = `tail ${"t".repeat(3000)}`; // 3005 B
    const body = `${m1}${m2}${m3}`;
    const b1 = Buffer.byteLength(m1), b2 = b1 + Buffer.byteLength(m2), b3 = b2 + Buffer.byteLength(m3);
    const filler = `long unrelated ${"u".repeat(1600)}`;
    const roots: MockRoot[] = [
      {
        id: "deferred-match", body, messages: [b1, b2, b3],
        dependency: span => ({ status: "complete", roots: [{ occurrence_id: "occ-m2", utf8_span: [span[0], span[1]], dependencies: [] }], prerequisites: [] })
      },
      ...Array.from({ length: 15 }, (_, idx) => ({ id: `filler-${idx}`, body: `${filler} ${idx}`, messages: [Buffer.byteLength(`${filler} ${idx}`)] }))
    ];
    const baseReaders = makeReaders(roots, {
      payloadRange: target => target.root_id === "deferred-match" ? { start_byte: 0, end_byte: b1 } : undefined
    });
    const readers: ObserverReaders = {
      ...baseReaders,
      nominateSources: input => {
        const nom = baseReaders.nominateSources!(input);
        return {
          ...nom,
          navigation_digests: { original: sha("nav-deferred") },
          witness: [{
            reference: "occ-deferred-match",
            attempt: 1,
            source: sourceIndexTarget(nom.admitted_roots![0]!, "deferred-match", b3),
            view: "original",
            route: {
              kind: "vector", native_rank: 1, cosine: 0.99,
              window: { status: "available", window: { window_id: sha("win-deferred"), start_byte: b1 + 10, end_byte: b1 + 30, content_digest: sha(body) } }
            }
          }]
        };
      }
    };
    // Deterministic test: give available work below core framingHold + 7 (framingReserve(16) + 16*4 + 7 = 89)
    // so core match-reaching defers M2 with reason="budget_deferred" before any extension read;
    // narrowed reprojection to j=2 drops framingHold to framingReserve(2)=4, letting Residual Next deliver M2 once.
    const events: string[] = [];
    const trackingReaders: ObserverReaders = {
      ...readers,
      sourceRoot: input => {
        if (input.rootId === "deferred-match" && (input.offset ?? 0) === b1) events.push("extend_m2");
        return readers.sourceRoot!(input);
      }
    };
    const fullPage = runConditionalFieldRecallWithReceipt(makeRequest(baseReaders, {
      budget: defaultBudget({ page_budget: 16 }),
      delivery_budget: { max_total_tokens: 100_000, max_encoded_bytes: 1_000_000 }
    }));
    expect(fullPage.index.entries).toHaveLength(16);
    const stampedMatchIndex = {
      ...fullPage.index,
      entries: fullPage.index.entries.map((entry, idx) => idx !== 0 ? entry : {
        ...entry,
        navigation: {
          contract: "native-query-navigation.v1" as const,
          query_digest: sha("nav-deferred"),
          view: "original" as const,
          operator: "source_vector" as const,
          ordinal: 0,
          reference: "occ-deferred-match",
          access_ordinal: 0,
          location: { start_byte: b1 + 10, end_byte: b1 + 30 }
        }
      })
    };
    const payload = new BoundedIndexPayload({
      readers: trackingReaders, workspaceId: WS, authorizedScopes: ["project"],
      asOf: CLOCK, remainingMemoryBytes: 1_000_000, manifestationFor: () => "excerpt"
    });
    payload.finalize(stampedMatchIndex.entries, 500);
    const makeCandidate = (idx: typeof stampedMatchIndex, work: number) => ({
      index: idx,
      payload,
      framing: 10,
      retained: {
        remaining_reserve: Math.min(10, work),
        remaining_exploration: Math.max(0, work - Math.min(10, work))
      } as never,
      first_retention: true
    });
    const packed = prepareInitialPageDeltaPacking({
      input: makeRequest(trackingReaders, {
        budget: defaultBudget({ page_budget: 16 }),
        delivery_budget: { max_total_tokens: 3_000, max_encoded_bytes: 1_000_000 }
      }),
      projectionProgress: { offset: 0, delivered_entries: [] } as never,
      candidate: makeCandidate(stampedMatchIndex, 70),
      cost: new RequestCostLedger(),
      remainingWorkFields: (_state, total) => ({ remaining_reserve: Math.min(10, total), remaining_exploration: Math.max(0, total - Math.min(10, total)) }),
      projectAtWidth: (nextAvailableWork, _nextMemoryBytes, width) => {
        events.push(`reproject:${width}`);
        return makeCandidate({
          ...stampedMatchIndex,
          entries: stampedMatchIndex.entries.slice(0, width),
          representation: { ...stampedMatchIndex.representation, page_budget: width }
        }, Math.max(0, nextAvailableWork - 10));
      }
    });
    expect(packed.packed).toBe(true);
    expect(events).toEqual(["reproject:2", "extend_m2"]);
    expect(payload.deliveredSpanFor(stampedMatchIndex.entries[0]!)).toMatchObject({
      content_start: 0, content_end: b2, content_complete: false
    });

    // Also verify SQLite-style boundary resource_limited and dependency resource_limited during core pass
    // are treated as budget_deferred so Residual Next retries under the freed narrowed allowance, while a
    // confirmed unsafe dependency (cycle + resource_limited) stays terminal and is NOT retried by Residual Next.
    for (const mode of ["boundary_limited", "dependency_limited", "cycle_plus_limited"] as const) {
      const modeEvents: string[] = [];
      let extAttempts = 0;
      const modeReaders: ObserverReaders = {
        ...readers,
        sourceRoot: input => {
          const page = readers.sourceRoot!(input);
          if (input.rootId === "deferred-match" && (input.offset ?? 0) === b1) {
            extAttempts += 1;
            modeEvents.push(`ext:${extAttempts}`);
            if (mode === "boundary_limited" && extAttempts === 1 && page.row !== null) {
              return { ...page, resourceLimited: false, row: { ...page.row, delivery_boundaries: { status: "unavailable", reason: "resource_limited" } } };
            }
          }
          return page;
        },
        sourceDependencies: input => {
          if (mode === "dependency_limited" && input.target.root_id === "deferred-match" && extAttempts === 1) {
            modeEvents.push("dep:limited");
            return {
              exposure: { status: "partial", roots: [], prerequisites: [] },
              resources: { work: 1, native_bytes: 0, memory_bytes: 64, sql_internal_work: "unknown" as const },
              resource_limited: true
            };
          }
          if (mode === "cycle_plus_limited" && input.target.root_id === "deferred-match" && extAttempts === 1) {
            modeEvents.push("dep:cycle+limited");
            const cycleRef = { source_id: "deferred-match", root_id: "deferred-match", source_version: "1", content_digest: sha(body), occurrence_id: "occ-m2" };
            return {
              exposure: {
                status: "partial",
                roots: [{ occurrence_id: "occ-m2", utf8_span: [b1, b2], dependencies: [cycleRef] }],
                prerequisites: [{ reference: cycleRef, status: "cycle" }, { status: "resource_limited" }]
              },
              resources: { work: 1, native_bytes: 0, memory_bytes: 64, sql_internal_work: "unknown" as const },
              resource_limited: true
            };
          }
          return readers.sourceDependencies!(input);
        }
      };
      const modePayload = new BoundedIndexPayload({
        readers: modeReaders, workspaceId: WS, authorizedScopes: ["project"],
        asOf: CLOCK, remainingMemoryBytes: 1_000_000, manifestationFor: () => "excerpt"
      });
      modePayload.finalize(stampedMatchIndex.entries, 500);
      const makeModeCand = (idx: typeof stampedMatchIndex, work: number) => ({
        index: idx, payload: modePayload, framing: 10,
        retained: { remaining_reserve: Math.min(10, work), remaining_exploration: Math.max(0, work - Math.min(10, work)) } as never,
        first_retention: true
      });
      const modePacked = prepareInitialPageDeltaPacking({
        input: makeRequest(modeReaders, { budget: defaultBudget({ page_budget: 16 }), delivery_budget: { max_total_tokens: 3_000, max_encoded_bytes: 1_000_000 } }),
        projectionProgress: { offset: 0, delivered_entries: [] } as never,
        candidate: makeModeCand(stampedMatchIndex, 200),
        cost: new RequestCostLedger(),
        remainingWorkFields: (_state, total) => ({ remaining_reserve: Math.min(10, total), remaining_exploration: Math.max(0, total - Math.min(10, total)) }),
        projectAtWidth: (nextWork, _nextMem, width) => {
          modeEvents.push(`reproject:${width}`);
          return makeModeCand({ ...stampedMatchIndex, entries: stampedMatchIndex.entries.slice(0, width),
            representation: { ...stampedMatchIndex.representation, page_budget: width } }, Math.max(0, nextWork - 10));
        }
      });
      expect(modePacked.packed).toBe(true);
      expect(modeEvents).toEqual(mode === "boundary_limited"
        ? ["ext:1", "reproject:2", "ext:2"]
        : mode === "dependency_limited"
          ? ["ext:1", "dep:limited", "reproject:2", "ext:2"]
          : ["ext:1", "dep:cycle+limited", "reproject:2"]);
      expect(modePayload.deliveredSpanFor(stampedMatchIndex.entries[0]!)).toMatchObject({
        content_start: 0, content_end: mode === "cycle_plus_limited" ? b1 : b2, content_complete: false
      });
    }

    // Bounded snapshotDeliveredFragments: hydrate an unrelated key AFTER the snapshot so full-set restore would fail
    // by wiping its sourcePreviewKeys membership before releaseSourceHydration().
    const [firstEntry, secondEntry] = fullPage.index.entries;
    const snapPayload = new BoundedIndexPayload({
      readers: baseReaders, workspaceId: WS, authorizedScopes: ["project"],
      asOf: CLOCK, remainingMemoryBytes: 1_000_000, manifestationFor: () => "excerpt"
    });
    const restoreFirst = snapPayload.snapshotDeliveredFragments([firstEntry!]);
    snapPayload.finalize([secondEntry!], 100);
    snapPayload.finalize([firstEntry!], 100);
    restoreFirst();
    expect(snapPayload.previews.size).toBe(1);
    snapPayload.releaseSourceHydration();
    // Under scoped restore, secondEntry stayed in sourcePreviewKeys and releaseSourceHydration removes its preview.
    expect(snapPayload.previews.size).toBe(0);
  });

  it("caps multi-entry Page 1 to first recorded message so rank-1 M1+M2 cannot evict slots 2..5, triggers core match-reaching, keeps single-entry uncapped, and never caps line boundaries", () => {
    const r0m1 = `needle r0 m1 ${"a".repeat(187)}`; // 200 B
    const r0m2 = `unrelated r0 essay ${"b".repeat(2381)}`; // 2,400 B -> total 2,600 B <= 3,000 B
    const r0Body = `${r0m1}${r0m2}`;
    const r0B1 = Buffer.byteLength(r0m1, "utf8");
    const r0B2 = r0B1 + Buffer.byteLength(r0m2, "utf8");

    const r1m1 = `lead r1 m1 ${"c".repeat(189)}`; // 200 B
    const r1m2 = `matched r1 m2 ${"d".repeat(486)}`; // 500 B -> total 700 B
    const r1Body = `${r1m1}${r1m2}`;
    const r1B1 = Buffer.byteLength(r1m1, "utf8");
    const r1B2 = r1B1 + Buffer.byteLength(r1m2, "utf8");

    const makeTailRoot = (idx: number): MockRoot => {
      const m1 = `needle r${idx} m1 ${"e".repeat(187)}`; // 200 B
      const m2 = `tail r${idx} m2 ${"f".repeat(1987)}`; // 2,000 B
      const b1 = Buffer.byteLength(m1, "utf8");
      const b2 = b1 + Buffer.byteLength(m2, "utf8");
      return { id: `tail-${idx}`, body: `${m1}${m2}`, messages: [b1, b2] };
    };

    const roots: MockRoot[] = [
      { id: "rank-0", body: r0Body, messages: [r0B1, r0B2] },
      {
        id: "rank-1-match-m2",
        body: r1Body,
        messages: [r1B1, r1B2],
        dependency: span => ({
          status: "complete",
          roots: [{ occurrence_id: "occ-r1-m2", utf8_span: [span[0], span[1]], dependencies: [] }],
          prerequisites: []
        })
      },
      makeTailRoot(2),
      makeTailRoot(3),
      makeTailRoot(4),
      makeTailRoot(5)
    ];

    const baseReaders = makeReaders(roots);
    const readers: ObserverReaders = {
      ...baseReaders,
      nominateSources: input => {
        const nom = baseReaders.nominateSources!(input);
        return {
          ...nom,
          navigation_digests: { original: sha("nav-c53-3b") },
          witness: [
            {
              reference: "occ-r0-m1",
              attempt: 1,
              source: sourceIndexTarget(nom.admitted_roots![0]!, "rank-0", r0B2),
              view: "original",
              route: {
                kind: "vector",
                native_rank: 1,
                cosine: 0.99,
                window: {
                  status: "available",
                  window: { window_id: sha("win-r0"), start_byte: 10, end_byte: 20, content_digest: sha(r0Body) }
                }
              }
            },
            {
              reference: "occ-r1-m2",
              attempt: 2,
              source: sourceIndexTarget(nom.admitted_roots![1]!, "rank-1-match-m2", r1B2),
              view: "original",
              route: {
                kind: "vector",
                native_rank: 2,
                cosine: 0.95,
                window: {
                  status: "available",
                  window: { window_id: sha("win-r1"), start_byte: r1B1 + 10, end_byte: r1B1 + 25, content_digest: sha(r1Body) }
                }
              }
            }
          ]
        };
      }
    };

    const req = makeRequest(readers, {
      budget: defaultBudget({ page_budget: 10 }),
      delivery_budget: { max_total_tokens: 3_000, max_encoded_bytes: 1_000_000 }
    });
    const page1 = runConditionalFieldRecallWithReceipt(req);
    expect(page1.index.representation.disclosure_codec).toBe("page_delta");
    expect(page1.index.entries.length).toBeGreaterThanOrEqual(5);

    const enc1 = encodeIndexResults(
      page1.index,
      captureIndexPreviews(page1.index, readers, WS),
      3_000,
      captureIndexSourceMetadata(page1.index)
    );
    // 1. Root 0 delivers M1 (200 B), not full 2,600 B, so Roots 0..4 all remain on Page 1.
    expect(enc1[0]!.content_preview).toBe(r0m1);
    expect(enc1[0]!.target).toMatchObject({
      root_id: "rank-0",
      span: { content_start: 0, content_end: r0B1, content_complete: false }
    });
    // 2. Root 1 (match inside M2) is extended by runCoreMatchReaching to M1 + M2 (700 B, content_complete: true).
    expect(enc1[1]!.content_preview).toBe(r1Body);
    expect(enc1[1]!.target).toMatchObject({
      root_id: "rank-1-match-m2",
      span: { content_start: 0, content_end: r1B2, content_complete: true }
    });

    // 3. Single-entry Page 1 (page_budget: 1 or sole matching root) delivers M1 + M2 (2,600 B) directly.
    const singleBudgetReq = makeRequest(readers, {
      budget: defaultBudget({ page_budget: 1 }),
      delivery_budget: { max_total_tokens: 3_000, max_encoded_bytes: 1_000_000 }
    });
    const singleBudgetPage = runConditionalFieldRecallWithReceipt(singleBudgetReq);
    const singleBudgetEnc = encodeIndexResults(
      singleBudgetPage.index,
      captureIndexPreviews(singleBudgetPage.index, readers, WS),
      3_000,
      captureIndexSourceMetadata(singleBudgetPage.index)
    );
    expect(singleBudgetEnc).toHaveLength(1);
    expect(singleBudgetEnc[0]!.content_preview).toBe(r0Body);
    expect(singleBudgetEnc[0]!.target).toMatchObject({
      root_id: "rank-0",
      span: { content_start: 0, content_end: r0B2, content_complete: true }
    });

    const soleReaders = makeReaders([roots[0]!]);
    const soleReq = makeRequest(soleReaders, {
      budget: defaultBudget({ page_budget: 10 }),
      delivery_budget: { max_total_tokens: 3_000, max_encoded_bytes: 1_000_000 }
    });
    const solePage = runConditionalFieldRecallWithReceipt(soleReq);
    const soleEnc = encodeIndexResults(
      solePage.index,
      captureIndexPreviews(solePage.index, soleReaders, WS),
      3_000,
      captureIndexSourceMetadata(solePage.index)
    );
    expect(soleEnc).toHaveLength(1);
    expect(soleEnc[0]!.content_preview).toBe(r0Body);
    expect(soleEnc[0]!.target).toMatchObject({
      root_id: "rank-0",
      span: { content_start: 0, content_end: r0B2, content_complete: true }
    });

    // 4. purpose: "line" multi-line plain-text documents are NOT capped to 1 line.
    const line1 = "line one needle\n";
    const line2 = "line two detail\n";
    const lineDoc = `${line1}${line2}`;
    const line1End = Buffer.byteLength(line1, "utf8");
    const line2End = Buffer.byteLength(lineDoc, "utf8");
    const lineBase = makeReaders([
      { id: "line-0", body: lineDoc, messages: [] },
      { id: "line-1", body: lineDoc, messages: [] }
    ]);
    const lineReaders: ObserverReaders = {
      ...lineBase,
      sourceRoot: input => {
        const res = lineBase.sourceRoot!(input);
        if (res.row === null) return res;
        return {
          ...res,
          row: {
            ...res.row,
            delivery_boundaries: {
              status: "available",
              spans: [
                { purpose: "line", end_offset: line1End },
                { purpose: "line", end_offset: line2End }
              ]
            }
          }
        };
      }
    };
    const lineReq = makeRequest(lineReaders, {
      budget: defaultBudget({ page_budget: 10 }),
      delivery_budget: { max_total_tokens: 3_000, max_encoded_bytes: 1_000_000 }
    });
    const linePage = runConditionalFieldRecallWithReceipt(lineReq);
    const linePreviews = captureIndexPreviews(linePage.index, lineReaders, WS);
    const lineMetadata = captureIndexSourceMetadata(linePage.index);
    const lineEnc = encodeIndexResults(linePage.index, linePreviews, 3_000, lineMetadata, undefined, undefined, {
      first_recorded_message_only: true
    });
    expect(lineEnc).toHaveLength(2);
    expect(lineEnc[0]!.content_preview).toBe(lineDoc);
    expect(lineEnc[1]!.content_preview).toBe(lineDoc);
  });

  it("restores full M1+M2 when a multi-candidate Page 1 narrows to 1 row without dependencies, and preserves M1 capping on multi-row max_encoded_bytes retries", () => {
    // Case A: Multi-candidate Page 1 narrows to 1 row (second root's M1 cannot fit alongside even root 0's M1)
    // -> must drop M1 capping immediately without wasting payloadRange extension reads and deliver full M1+M2+M3.
    const aM1 = `needle r0 m1 ${"a".repeat(387)}`; // 400 B
    const aM2 = `r0 m2 ${"b".repeat(794)}`;       // 800 B
    const aM3 = `r0 m3 ${"d".repeat(994)}`;       // 1000 B -> total 2200 B <= 3000 B
    const aBody = `${aM1}${aM2}${aM3}`;
    const aB1 = Buffer.byteLength(aM1, "utf8");
    const aB2 = Buffer.byteLength(`${aM1}${aM2}`, "utf8");
    const aB3 = Buffer.byteLength(aBody, "utf8");
    const bigM1 = `needle r1 big m1 ${"c".repeat(2483)}`; // 2500 B (fits fresh <= 3000 B, overflows alongside aM1)
    let nextExtensionReads = 0;
    const baseNarrowReaders = makeReaders([
      { id: "narrow-r0", body: aBody, messages: [aB1, aB2, aB3] },
      { id: "narrow-r1", body: bigM1, messages: [Buffer.byteLength(bigM1, "utf8")] }
    ]);
    const narrowReaders: ObserverReaders = {
      ...baseNarrowReaders,
      sourceRoot: input => {
        if ((input.offset ?? 0) > 0) nextExtensionReads++;
        return baseNarrowReaders.sourceRoot!(input);
      }
    };
    const narrowReq = makeRequest(narrowReaders, {
      budget: defaultBudget({ page_budget: 10 }),
      delivery_budget: { max_total_tokens: 3_000, max_encoded_bytes: 1_000_000 }
    });
    const narrowPage = runConditionalFieldRecallWithReceipt(narrowReq);
    expect(narrowPage.index.entries).toHaveLength(1);
    expect(narrowPage.index.representation.disclosure_codec).toBeUndefined();
    expect(nextExtensionReads).toBe(0);
    const narrowEnc = encodeIndexResults(
      narrowPage.index,
      captureIndexPreviews(narrowPage.index, narrowReaders, WS),
      3_000,
      captureIndexSourceMetadata(narrowPage.index)
    );
    expect(narrowEnc).toHaveLength(1);
    expect(narrowEnc[0]!.content_preview).toBe(aBody);
    expect(narrowEnc[0]!.target).toMatchObject({
      root_id: "narrow-r0",
      span: { content_start: 0, content_end: aB3, content_complete: true }
    });

    // Case B: 3 capped multi-message rows overflow max_encoded_bytes; narrower 2-row retry must keep M1 capping
    // so 2 rows fit instead of letting root 0 reclaim M1+M2 and collapsing the page to 1 row.
    const capM1 = `needle cap m1 ${"x".repeat(186)}`; // 200 B
    const capM2 = `cap m2 essay ${"y".repeat(2387)}`; // 2400 B -> total 2600 B
    const capBody = `${capM1}${capM2}`;
    const capB1 = Buffer.byteLength(capM1, "utf8");
    const capB2 = Buffer.byteLength(capBody, "utf8");
    const threeReaders = makeReaders([
      { id: "cap-r0", body: capBody, messages: [capB1, capB2] },
      { id: "cap-r1", body: capBody, messages: [capB1, capB2] },
      { id: "cap-r2", body: capBody, messages: [capB1, capB2] }
    ]);
    // Measure exact literal 2-capped-row envelope bytes vs 3-delta-capped-row envelope bytes cleanly.
    let twoCappedBytes = 0;
    let threeCappedBytes = 0;
    const probeTwo = runConditionalFieldRecallWithReceipt(makeRequest(threeReaders, {
      budget: defaultBudget({ page_budget: 2 }),
      delivery_budget: { max_total_tokens: 3_000, max_encoded_bytes: 1_000_000 },
      observe_page_fit: fit => { twoCappedBytes = fit.bytes; }
    }));
    expect(probeTwo.index.entries).toHaveLength(2);
    const probeThree = runConditionalFieldRecallWithReceipt(makeRequest(threeReaders, {
      budget: defaultBudget({ page_budget: 3 }),
      delivery_budget: { max_total_tokens: 3_000, max_encoded_bytes: 1_000_000 },
      observe_page_fit: fit => { threeCappedBytes = fit.bytes; }
    }));
    expect(probeThree.index.entries).toHaveLength(3);
    // Literal 2-row envelope adds ~260 B over 2-row page_delta (disclosure delta), still well below 3-row envelope.
    const capLimit = Math.floor((twoCappedBytes + 500 + threeCappedBytes) / 2);
    expect(capLimit).toBeLessThan(threeCappedBytes);

    const retryAttempts: RecallPageAttempt[] = [];
    const retryReq = makeRequest(threeReaders, {
      budget: defaultBudget({ page_budget: 3 }),
      delivery_budget: { max_total_tokens: 3_000, max_encoded_bytes: capLimit },
      observe_page_attempt: capture => { retryAttempts.push(capture()); }
    });
    const retryPage = runConditionalFieldRecallWithReceipt(retryReq);
    expect(retryPage.index.entries).toHaveLength(2);
    expect(retryPage.index.representation.disclosure_codec).toBeUndefined();
    const retryEnc = encodeIndexResults(
      retryPage.index,
      captureIndexPreviews(retryPage.index, threeReaders, WS),
      3_000,
      captureIndexSourceMetadata(retryPage.index)
    );
    expect(retryEnc).toHaveLength(2);
    for (const row of retryEnc) {
      expect(row.content_preview).toBe(capM1);
      expect(row.target).toMatchObject({ span: { content_start: 0, content_end: capB1, content_complete: false } });
    }
    // Every captured attempt replays identically when honoring first_recorded_message_only,
    // while omitting it (legacy capture default) would fail to fit both rows on the capped retry.
    expect(retryAttempts).toHaveLength(2);
    expect(retryAttempts[0]!.first_recorded_message_only).toBeUndefined();
    expect(retryAttempts[1]!.first_recorded_message_only).toBe(true);
    for (const attempt of retryAttempts) {
      const replayed = fitProjectedRecallPage({
        index: attempt.index,
        previews: new Map(attempt.previews),
        metadata: attempt.metadata,
        request: { ...retryReq, ...attempt.request },
        request_digest: attempt.request_digest,
        meter: new SourceSemanticResourceLedger(attempt.allowance),
        ...(attempt.first_recorded_message_only === true ? { first_recorded_message_only: true } : {})
      });
      expect({
        fits: replayed.fits, bytes: replayed.bytes, result_count: replayed.result_count,
        interruption: replayed.interruption ?? null, observation: replayed.observation
      }).toEqual(attempt.outcome);
    }
    const legacyReplay = fitProjectedRecallPage({
      index: retryAttempts[1]!.index,
      previews: new Map(retryAttempts[1]!.previews),
      metadata: retryAttempts[1]!.metadata,
      request: { ...retryReq, ...retryAttempts[1]!.request },
      request_digest: retryAttempts[1]!.request_digest,
      meter: new SourceSemanticResourceLedger(retryAttempts[1]!.allowance)
    });
    expect(legacyReplay.fits).toBe(false);
    expect(legacyReplay.result_count).toBe(1);
  });

  it("applies first_recorded_message_only consistently to the 17-row probe and wider literal fallback while keeping single-row uncapped", () => {
    const m1 = `needle short m1 ${"m".repeat(44)}`; // 60 B
    const m2 = `long second message ${"z".repeat(1980)}`; // 2000 B -> 17 full rows (~35 KB) cannot fit 6000 B, but 17 M1s do
    const body = `${m1}${m2}`;
    const b1 = Buffer.byteLength(m1, "utf8");
    const b2 = Buffer.byteLength(body, "utf8");
    const roots17: MockRoot[] = Array.from({ length: 17 }, (_, i) => ({
      id: `wide-${String(i).padStart(2, "0")}`,
      body,
      messages: [b1, b2]
    }));
    const wideReaders = makeReaders(roots17);
    const wideAttempts: RecallPageAttempt[] = [];
    const wideReq = makeRequest(wideReaders, {
      budget: defaultBudget({ page_budget: 20 }),
      delivery_budget: { max_total_tokens: 7_000, max_encoded_bytes: 1_000_000 },
      observe_page_attempt: capture => { wideAttempts.push(capture()); }
    });
    const widePage = runConditionalFieldRecallWithReceipt(wideReq);
    // All 17 capped rows fit literally (past the 16-slot page_delta prefix cap) with literal codec.
    expect(widePage.index.entries).toHaveLength(17);
    expect(widePage.index.representation.disclosure_codec).toBeUndefined();
    const wideEnc = encodeIndexResults(
      widePage.index,
      captureIndexPreviews(widePage.index, wideReaders, WS),
      7_000,
      captureIndexSourceMetadata(widePage.index)
    );
    expect(wideEnc).toHaveLength(17);
    for (const row of wideEnc) {
      expect(row.content_preview).toBe(m1);
      expect(row.target).toMatchObject({ span: { content_start: 0, content_end: b1, content_complete: false } });
    }
    expect(wideAttempts).toHaveLength(1);
    expect(wideAttempts[0]!.first_recorded_message_only).toBe(true);
    const replayedWide = fitProjectedRecallPage({
      index: wideAttempts[0]!.index,
      previews: new Map(wideAttempts[0]!.previews),
      metadata: wideAttempts[0]!.metadata,
      request: { ...wideReq, ...wideAttempts[0]!.request },
      request_digest: wideAttempts[0]!.request_digest,
      meter: new SourceSemanticResourceLedger(wideAttempts[0]!.allowance),
      first_recorded_message_only: wideAttempts[0]!.first_recorded_message_only
    });
    expect({
      fits: replayedWide.fits, bytes: replayedWide.bytes, result_count: replayedWide.result_count,
      interruption: replayedWide.interruption ?? null, observation: replayedWide.observation
    }).toEqual(wideAttempts[0]!.outcome);

    // When max_encoded_bytes forces that wider literal fallback down to 1 row, single-row fallback stays uncapped (M1+M2).
    // Use a 2-message size where 1 uncapped row fits strictly below 2 capped rows so shrinking from 17 -> 1 lands on 1 uncapped row.
    const smallM2 = `m2 ${"q".repeat(17)}`; // 20 B -> total 80 B (1 uncapped row < 2 capped rows)
    const smallBody = `${m1}${smallM2}`;
    const sb2 = Buffer.byteLength(smallBody, "utf8");
    const smallReaders = makeReaders(Array.from({ length: 17 }, (_, i) => ({
      id: `wide-small-${String(i).padStart(2, "0")}`,
      body: smallBody,
      messages: [b1, sb2]
    })));
    let smallOneBytes = 0;
    let smallTwoBytes = 0;
    runConditionalFieldRecallWithReceipt(makeRequest(smallReaders, {
      budget: defaultBudget({ page_budget: 1 }),
      delivery_budget: { max_total_tokens: 7_000, max_encoded_bytes: 1_000_000 },
      observe_page_fit: fit => { smallOneBytes = fit.bytes; }
    }));
    runConditionalFieldRecallWithReceipt(makeRequest(smallReaders, {
      budget: defaultBudget({ page_budget: 2 }),
      delivery_budget: { max_total_tokens: 7_000, max_encoded_bytes: 1_000_000 },
      observe_page_fit: fit => { smallTwoBytes = fit.bytes; }
    }));
    expect(smallOneBytes).toBeLessThan(smallTwoBytes);
    const singleFallbackAttempts: RecallPageAttempt[] = [];
    const singleFallback = runConditionalFieldRecallWithReceipt(makeRequest(smallReaders, {
      budget: defaultBudget({ page_budget: 20 }),
      delivery_budget: { max_total_tokens: 7_000, max_encoded_bytes: smallOneBytes + 64 },
      observe_page_attempt: capture => { singleFallbackAttempts.push(capture()); }
    }));
    expect(singleFallback.index.entries).toHaveLength(1);
    const lastAttempt = singleFallbackAttempts.at(-1)!;
    expect(lastAttempt.first_recorded_message_only).toBeUndefined();
    const singleEnc = encodeIndexResults(
      singleFallback.index,
      captureIndexPreviews(singleFallback.index, smallReaders, WS),
      7_000,
      captureIndexSourceMetadata(singleFallback.index)
    );
    expect(singleEnc[0]!.content_preview).toBe(smallBody);
    expect(singleEnc[0]!.target).toMatchObject({ span: { content_start: 0, content_end: sb2, content_complete: true } });
  });
});
