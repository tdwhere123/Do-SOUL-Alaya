import { createHash } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import {
  SoulRecallPassageResponseSchema,
  SourceSemanticResourceLedger,
  TaskContractSchema,
  indexEntryCacheKey,
  projectPassageRecallResponse,
  renderPassageRecallText,
  sourceGoldRootIdentity,
  sourceIndexTarget,
  sourceRecallTarget,
  structuralStamp,
  type HostOccurrence,
  type SourceDeliveryBoundaries
} from "@do-soul/alaya-protocol";
import {
  admitGroundedObservation,
  capableRecallConsumerDeclaration,
  captureIndexPassageEnrichment,
  captureIndexPreviews,
  captureIndexSourceMetadata,
  encodeIndexResults,
  encodeRecallPageResponse,
  issueHostSpanCatalog,
  requireHostSpan,
  runConditionalFieldRecallWithReceipt,
  type ConditionalFieldRecallRequest,
  type ObserverReaders
} from "@do-soul/alaya-core";
import { fitProjectedRecallPage, type RecallPageAttempt } from "../../../recall/runtime/recall-page-fit.js";
import { verifyPassageEnrichmentReplay, type ExpectedPassageReplayFit, type PassageEnrichmentCapture }
  from "../../../recall/runtime/passage-match-replay.js";
import type { SourceRootHydrateObserverPage } from "../../../recall/conditional-field/observers/observe-ports.js";
import { defaultBudget, FAR_FUTURE_EXPIRY } from "../conditional-field/reference/deployment.fixture.js";

const CLOCK = "2026-09-25T10:00:00.000Z";
const WS = "workspace-passage-b3";

function replayFit(attempt: RecallPageAttempt): ExpectedPassageReplayFit {
  const meter = new SourceSemanticResourceLedger(attempt.allowance);
  const fit = fitProjectedRecallPage({
    index: attempt.index, metadata: attempt.metadata, previews: new Map(attempt.previews),
    request: attempt.request,
    request_digest: attempt.request_digest, meter,
    first_recorded_message_only: attempt.first_recorded_message_only
  });
  const produced = attempt.passage_enrichment!;
  return { ...fit, first_recorded_message_only: attempt.first_recorded_message_only,
    metadata: produced.settled_base.metadata, bytes: produced.settled_base.bytes, ...produced.allowance };
}

function replayCapturedPassage(capture: PassageEnrichmentCapture,
  source: Pick<ConditionalFieldRecallRequest, "readers" | "authorized_scopes">, attempt: RecallPageAttempt) {
  return verifyPassageEnrichmentReplay(capture, { ...attempt.request, workspace_id: WS, ...source },
    attempt.request_digest, replayFit(attempt));
}

function sha(text: string): string {
  return `sha256:${createHash("sha256").update(text, "utf8").digest("hex")}`;
}

type MockDoc = Readonly<{
  readonly id: string;
  readonly body: string;
  readonly messageEnds: readonly number[];
  readonly occurrences?: readonly Readonly<{ readonly start: number; readonly end: number; readonly role: string | null }>[];
  readonly match: Readonly<{ readonly start_byte: number; readonly end_byte: number }>;
  readonly inventoryStatus?: "captured" | "unavailable" | "unknown";
  readonly failNonBaseRead?: boolean;
}>;

function makeOccurrence(index: number, start: number, end: number, role: string | null): HostOccurrence {
  return {
    occurrence_id: `occ-${index}`,
    utf8_span: [start, end],
    role,
    channel: null,
    author_ref: null,
    container_ref: null,
    upstream_message_ref: null,
    upstream_position: index,
    completeness: "complete",
    fidelity: "original_bytes"
  };
}

function makeMultiDocB3Readers(docs: readonly MockDoc[]): ObserverReaders {
  const prepared = docs.map((doc, docIndex) => {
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
    const occurrences: HostOccurrence[] = doc.occurrences
      ? doc.occurrences.map((occ, idx) => makeOccurrence(idx, occ.start, occ.end, occ.role))
      : doc.messageEnds.map((end, idx) => {
          const start = idx === 0 ? 0 : doc.messageEnds[idx - 1]!;
          return makeOccurrence(idx, start, end, idx === 0 ? "user" : "assistant");
        });
    return { doc, docIndex, rootId, digest, bodyBytes, target, indexTarget, occurrences };
  });
  const byRootId = new Map(prepared.map((item) => [item.rootId, item] as const));

  return {
    nominateSources: () => ({
      result: null,
      witness: prepared.map((item) => ({
        reference: item.rootId,
        attempt: item.docIndex + 1,
        source: item.indexTarget,
        view: "original" as const,
        route: {
          kind: "vector" as const,
          native_rank: item.docIndex + 1,
          cosine: 0.95 - item.docIndex * 0.05,
          window: {
            status: "available" as const,
            window: {
              window_id: sha(`window-${item.doc.id}`),
              start_byte: item.doc.match.start_byte,
              end_byte: item.doc.match.end_byte,
              content_digest: item.digest
            }
          }
        }
      })),
      admitted_roots: prepared.map((item) => item.target),
      catalog_positions: Object.fromEntries(prepared.map((item) => [sourceGoldRootIdentity(item.target), item.docIndex])),
      navigation_digests: { original: sha("q") }
    }),
    sourceHostInventory: (input) => {
      const item = byRootId.get(input.rootId);
      if (item === undefined || input.authorizedScopes === undefined) {
        return { status: "unavailable", nativeBytes: 64, work: 4, memory: 128, rowsRead: 0 };
      }
      if (item.doc.inventoryStatus === "unavailable" || item.doc.inventoryStatus === "unknown") {
        return { status: item.doc.inventoryStatus, nativeBytes: 64, work: 4, memory: 128, rowsRead: 1 };
      }
      return {
        status: "captured",
        inventory: {
          contract: "host-occurrence-v1",
          issuer: { namespace: "test", workspace_id: WS, producer: "test", basis: "pinned_dataset" },
          occurrences: item.occurrences
        },
        nativeBytes: 256,
        rowsRead: 2,
        work: 12,
        memory: 512
      };
    },
    sourceRoot: (input): SourceRootHydrateObserverPage => {
      const item = byRootId.get(input.rootId);
      if (item === undefined) return { row: null, rowsRead: 1, bytesRead: 0, unavailable: true };
      const offset = input.offset ?? 0;
      if (item.doc.failNonBaseRead && offset > 0) {
        return { row: null, rowsRead: 1, bytesRead: 0, unavailable: true };
      }
      const buf = Buffer.from(item.doc.body, "utf8");
      if (offset > buf.length || (offset < buf.length && (buf[offset]! & 0xc0) === 0x80)) {
        return { row: null, rowsRead: 1, bytesRead: 0, unavailable: true };
      }
      const byteLimit = input.byteLimit ?? 65_536;
      let end = Math.min(buf.length, offset + byteLimit);
      while (end > offset && end < buf.length && (buf[end]! & 0xc0) === 0x80) end -= 1;
      const chunk = buf.subarray(offset, end).toString("utf8");
      const complete = end >= buf.length;
      const inWindow = item.doc.messageEnds
        .filter((m) => m > offset && m <= end)
        .map((m) => ({ purpose: "message" as const, end_offset: m }));
      const firstBeyond = item.doc.messageEnds.find((m) => m > end);
      const boundaries: SourceDeliveryBoundaries = {
        status: "available",
        spans: inWindow,
        ...(inWindow.length === 0 && firstBeyond !== undefined ? { first_end_offset: firstBeyond } : {})
      };
      return {
        row: {
          kind: "source_record",
          workspace_id: WS,
          root_id: item.rootId,
          revision: "1",
          digest: item.digest,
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

function makeB3Readers(doc: MockDoc): ObserverReaders {
  return makeMultiDocB3Readers([doc]);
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
  it("retains an uncovered verified occurrence across task repack and expires it once the wire covers it", () => {
    const firstMessage = `First recorded context ${"x".repeat(148)}`;
    const detachedWitness = "guard in the intervening bytes";
    const occurrenceWitness = "matched occurrence starts here";
    const gap = `${"y".repeat(600)}${detachedWitness}${"z".repeat(600)}`;
    const body = `${firstMessage}${gap}${occurrenceWitness}${"v".repeat(5200)}`;
    const occurrenceStart = Buffer.byteLength(firstMessage + gap);
    const bodyBytes = Buffer.byteLength(body);
    const doc: MockDoc = {
      id: "repacked-occurrence", body, messageEnds: [Buffer.byteLength(firstMessage), bodyBytes],
      occurrences: [
        { start: 0, end: Buffer.byteLength(firstMessage), role: "user" },
        { start: occurrenceStart, end: bodyBytes, role: "assistant" }
      ],
      match: { start_byte: occurrenceStart, end_byte: occurrenceStart + Buffer.byteLength(occurrenceWitness) }
    };
    const probe = makeRequest(doc);
    const base = runConditionalFieldRecallWithReceipt(probe);
    const baseTokens = encodeIndexResults(base.index, captureIndexPreviews(base.index, probe.readers, WS),
      probe.delivery_budget!.max_total_tokens, captureIndexSourceMetadata(base.index))[0]!.budget_state.token_estimate;
    const request = { ...probe, delivery_budget: { max_total_tokens: baseTokens + 31, max_encoded_bytes: 65_536 } };
    const control = runConditionalFieldRecallWithReceipt(request);
    expect(Object.values(captureIndexPassageEnrichment(control.index) ?? {})).toEqual([{ open_at: occurrenceStart }]);
    const rootId = sha(doc.id);
    const digest = sha(body);
    const contract = TaskContractSchema.parse({
      contract_version: 1, task_revision: "repacked-occurrence", query_digest: "repacked-occurrence",
      query_tokens: ["q"], objective: { kind: "enumerate" }, subject_requirement: "any",
      temporal_requirement: { kind: "any" }, allowed_realization_states: ["realized_current"],
      declared_scope: { domain_id: "repacked-occurrence", scope_kind: "open_corpus" }
    });
    for (const [witness, expectedOpenAt] of [[detachedWitness, occurrenceStart], [occurrenceWitness, undefined]] as const) {
      const start = Buffer.from(body).indexOf(witness);
      const catalog = issueHostSpanCatalog({
        workspace_id: WS, root_id: rootId, source_version: "1", content_digest: digest,
        start_byte: 0, end_byte: bodyBytes, text: body
      }, { requested_subspans: [{ rel_start: start, rel_end: start + Buffer.byteLength(witness) }] });
      const observation = admitGroundedObservation(catalog, {
        observation_id: "repacked-witness", task_revision: contract.task_revision, root_id: rootId, source_version: "1",
        content_digest: digest, mention_span_id: requireHostSpan(catalog, witness).span_id, canonical_key: "match",
        compatibility_keys: ["match"], subject_match: "true", category_match: "true",
        realization_state: "realized_current", temporal_reading: { kind: "undated" }
      });
      if (observation.status !== "admitted") throw new Error(observation.reason);
      const result = runConditionalFieldRecallWithReceipt({
        ...request, task_evidence: { mode: "select", contract, observations: [observation.observation], max_observation_steps: 0 }
      });
      expect(result.execution_receipt.task_delivery_receipt?.recoverable_observation_ids).toEqual(["repacked-witness"]);
      const wire = encodeRecallPageResponse({
        delivery_id: "delivery_repacked_occurrence", index: result.index,
        results: encodeIndexResults(result.index, captureIndexPreviews(result.index, request.readers, WS),
          request.delivery_budget.max_total_tokens, captureIndexSourceMetadata(result.index)),
        active_constraints: [], active_constraints_count: 0, degradation_reason: null
      });
      const passage = projectPassageRecallResponse(wire, { enrichmentByEntryKey: captureIndexPassageEnrichment(result.index) });
      const item = passage.items[0];
      expect(item?.kind).toBe("source_passage");
      if (item?.kind !== "source_passage") throw new Error("Expected repacked source passage");
      expect(item.open_at).toBe(expectedOpenAt);
    }
  });

  it("emits open_at: 183 with zero base displacement when page slack is 31 B, adds occurrence-bounded 3B fragment with recorded_role, and refits on issued-page replay", () => {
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
      occurrences: [
        { start: 0, end: m1End, role: "user" },
        { start: m2Start, end: bodyBytes, role: "assistant" }
      ],
      match: { start_byte: m2Start, end_byte: bodyBytes }
    };

    const probeReq = makeRequest(doc, { delivery_budget: { max_total_tokens: 3000, max_encoded_bytes: 500_000 } });
    const probeExecuted = runConditionalFieldRecallWithReceipt(probeReq);
    const probePreviews = captureIndexPreviews(probeExecuted.index, probeReq.readers, WS);
    const probeMeta = captureIndexSourceMetadata(probeExecuted.index);
    const baseEncoded = encodeIndexResults(probeExecuted.index, probePreviews, 3000, probeMeta);
    const baseTokens = baseEncoded[0]!.budget_state.token_estimate;

    // 1. Tight 31 B slack (< 96 B smallest fragment cap): skips doomed inline read plan, uses 64 B probe (`tried_caps: []`),
    //    and retains open_at: 183 with zero base span widening!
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
      tried_caps: [],
      read_window: { content_start: 183, content_end: 247, bytes_read: 64 },
      verified_occurrence: { occurrence_id: "occ-1", start_byte: m2Start, end_byte: bodyBytes, recorded_role: "assistant" }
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

    // 2. Generous 250 B slack: accepts 3B fragment bounded inside M2 with verified recorded_role: "assistant"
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
    expect(extraFrag!.start_byte).toBe(m2Start);
    expect(extraFrag!.end_byte - extraFrag!.start_byte).toBeLessThanOrEqual(192);
    expect(extraFrag!.recorded_role).toBe("assistant");
    expect(Buffer.byteLength(extraFrag!.text, "utf8")).toBe(extraFrag!.end_byte - extraFrag!.start_byte);
    // Prepared enrichment retains verified open_at so final-fitting fallback preserves the address if fragments are dropped;
    // public projection still suppresses item.open_at while covered by the fragment (checked below).
    expect(generousEnrichment?.[generousKey]?.open_at).toBe(m2Start);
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
    expect(generousItem.fragments[1]?.recorded_role).toBe("assistant");
    expect(generousItem.coverage.covered_intervals).toEqual([
      { start_byte: 0, end_byte: 171 },
      { start_byte: extraFrag!.start_byte, end_byte: extraFrag!.end_byte }
    ]);
    expect(generousItem.coverage.next_offset).toBe(171);
    expect(generousItem.open_at).toBeUndefined();
    expect(renderPassageRecallText(generousPassage)).toContain("[GAP | bytes 171..183 | unread interior]");

    // 3. Real issued-page continuation & replay path (NO manual rememberIssuedDelivery injection!):
    //    Use a 2-doc fixture with page_budget: 1 so Page 2 is genuinely issued under Page 1's continuation token,
    //    produces real non-empty passage enrichment, replays identically at matching budget, and refits cleanly at tighter budget.
    const doc2: MockDoc = { ...doc, id: "b759caee-doc-page2" };
    const multiReaders = makeMultiDocB3Readers([doc, doc2]);
    const page1Out = runConditionalFieldRecallWithReceipt(
      makeRequest(doc, {
        readers: multiReaders,
        delivery_budget: { max_total_tokens: baseTokens + 250, max_encoded_bytes: 500_000 }
      })
    );
    expect(page1Out.index.continuation).not.toBeNull();
    const contToken = page1Out.index.continuation!;

    const page2Out = runConditionalFieldRecallWithReceipt(
      makeRequest(doc, {
        readers: multiReaders,
        continuation: contToken,
        delivery_budget: { max_total_tokens: baseTokens + 250, max_encoded_bytes: 500_000 }
      })
    );
    const page2Enrichment = captureIndexPassageEnrichment(page2Out.index);
    const page2Key = indexEntryCacheKey(page2Out.index.entries[0]!);
    expect(page2Enrichment?.[page2Key]?.extra_fragments).toHaveLength(1);
    expect(page2Enrichment?.[page2Key]?.extra_fragments?.[0]?.recorded_role).toBe("assistant");

    // Replay Page 2 at the same budget -> real issued-page replay returns identical enrichment.
    const replayedSameBudget = runConditionalFieldRecallWithReceipt(
      makeRequest(doc, {
        readers: multiReaders,
        continuation: contToken,
        delivery_budget: { max_total_tokens: baseTokens + 250, max_encoded_bytes: 500_000 }
      })
    );
    expect(replayedSameBudget.index.page_purpose).toBe("retry");
    expect(captureIndexPassageEnrichment(replayedSameBudget.index)).toEqual(page2Enrichment);

    // Replay Page 2 at a tighter budget -> real refitPassageEnrichment drops the oversized fragment
    // while retaining the verified open_at address even at 0 B max_total_tokens slack (zero row charge for open_at!).
    const replayedTightBudget = runConditionalFieldRecallWithReceipt(
      makeRequest(doc, {
        readers: multiReaders,
        continuation: contToken,
        delivery_budget: { max_total_tokens: baseTokens + 16, max_encoded_bytes: 500_000 }
      })
    );
    expect(replayedTightBudget.index.page_purpose).toBe("retry");
    expect(captureIndexPassageEnrichment(replayedTightBudget.index)).toEqual({ [page2Key]: { open_at: m2Start } });
    const replayedZeroSlack = runConditionalFieldRecallWithReceipt(
      makeRequest(doc, {
        readers: multiReaders,
        continuation: contToken,
        delivery_budget: { max_total_tokens: baseTokens, max_encoded_bytes: 500_000 }
      })
    );
    expect(replayedZeroSlack.index.page_purpose).toBe("retry");
    expect(captureIndexPassageEnrichment(replayedZeroSlack.index)).toEqual({ [page2Key]: { open_at: m2Start } });

    // 4. Deferred issuance: handler explicitly dropping enrichment (`passageEnrichment: null`) is retained on commit,
    //    and forged enrichment outside prepared enrichment is rejected with CONFLICT!
    const multiReadersDrop = makeMultiDocB3Readers([doc, { ...doc, id: "b759caee-doc-drop-p2" }]);
    const dropP1 = runConditionalFieldRecallWithReceipt(
      makeRequest(doc, {
        readers: multiReadersDrop,
        delivery_budget: { max_total_tokens: baseTokens + 250, max_encoded_bytes: 500_000 }
      })
    );
    const dropCont = dropP1.index.continuation!;
    const dropP2Deferred = runConditionalFieldRecallWithReceipt(
      makeRequest(doc, {
        readers: multiReadersDrop,
        continuation: dropCont,
        delivery_budget: { max_total_tokens: baseTokens + 250, max_encoded_bytes: 500_000 }
      }),
      { issue: "defer" }
    );
    const dropP2Key = indexEntryCacheKey(dropP2Deferred.index.entries[0]!);
    expect(captureIndexPassageEnrichment(dropP2Deferred.index)?.[dropP2Key]?.extra_fragments).toHaveLength(1);
    // Forged enrichment is rejected before commit.
    expect(() =>
      dropP2Deferred.issue!({
        index: dropP2Deferred.index,
        previews: captureIndexPreviews(dropP2Deferred.index, multiReadersDrop, WS),
        metadata: captureIndexSourceMetadata(dropP2Deferred.index),
        passageEnrichment: { [dropP2Key]: { open_at: 999 } }
      })
    ).toThrow("not a subset of prepared enrichment");
    // Explicit null drops enrichment cleanly on commit -> replay returns undefined (never stale prepared map!).
    dropP2Deferred.issue!({
      index: dropP2Deferred.index,
      previews: captureIndexPreviews(dropP2Deferred.index, multiReadersDrop, WS),
      metadata: captureIndexSourceMetadata(dropP2Deferred.index),
      passageEnrichment: null
    });
    const replayedAfterDrop = runConditionalFieldRecallWithReceipt(
      makeRequest(doc, {
        readers: multiReadersDrop,
        continuation: dropCont,
        delivery_budget: { max_total_tokens: baseTokens + 250, max_encoded_bytes: 500_000 }
      })
    );
    expect(replayedAfterDrop.index.page_purpose).toBe("retry");
    expect(captureIndexPassageEnrichment(replayedAfterDrop.index)).toBeUndefined();
  });

  it("rejects inter-message gap matches, unavailable host inventories, and failed source reads", () => {
    const m1 = "User: Intro message ending neatly at byte one seventy-one. " + "a".repeat(171 - 59);
    const gap = "0123456789ab"; // 12 bytes -> [171, 183)
    const m2 = "Melanie: Found key pottery fact here with enough text! " + "x".repeat(3500);
    const body = m1 + gap + m2;
    const m1End = 171;
    const m2Start = 183;
    const bodyBytes = Buffer.byteLength(body, "utf8");
    const occurrences = [
      { start: 0, end: m1End, role: "user" },
      { start: m2Start, end: bodyBytes, role: "assistant" }
    ];

    // 1. Inter-message gap match [172, 182) -> NO open_at, NO fragment!
    const gapAttempts: RecallPageAttempt[] = [];
    const gapOut = runConditionalFieldRecallWithReceipt(makeRequest({
      id: "gap-doc",
      body,
      messageEnds: [m1End, bodyBytes],
      occurrences,
      match: { start_byte: 172, end_byte: 182 }
    }, {
      observe_page_attempt: (cap) => { gapAttempts.push(cap()); }
    }));
    expect(captureIndexPassageEnrichment(gapOut.index)).toBeUndefined();
    expect(gapAttempts[0]?.passage_enrichment?.attempts[0]?.rejected_reasons).toEqual(["match_outside_message_occurrence"]);

    // 2. Unavailable host inventory -> NO open_at, NO fragment (never trusts raw delivery_boundaries)!
    const noInvAttempts: RecallPageAttempt[] = [];
    const noInvOut = runConditionalFieldRecallWithReceipt(makeRequest({
      id: "no-inv-doc",
      body,
      messageEnds: [m1End, bodyBytes],
      occurrences,
      match: { start_byte: m2Start, end_byte: bodyBytes },
      inventoryStatus: "unavailable"
    }, {
      observe_page_attempt: (cap) => { noInvAttempts.push(cap()); }
    }));
    expect(captureIndexPassageEnrichment(noInvOut.index)).toBeUndefined();
    expect(noInvAttempts[0]?.passage_enrichment?.attempts[0]?.rejected_reasons).toEqual(["host_inventory_unavailable"]);

    // 3. Source read failure on non-base offset -> NO open_at, NO fragment!
    const readFailAttempts: RecallPageAttempt[] = [];
    const readFailOut = runConditionalFieldRecallWithReceipt(makeRequest({
      id: "read-fail-doc",
      body,
      messageEnds: [m1End, bodyBytes],
      occurrences,
      match: { start_byte: m2Start, end_byte: bodyBytes },
      failNonBaseRead: true
    }, {
      observe_page_attempt: (cap) => { readFailAttempts.push(cap()); }
    }));
    expect(captureIndexPassageEnrichment(readFailOut.index)).toBeUndefined();
    expect(readFailAttempts[0]?.passage_enrichment?.attempts[0]?.rejected_reasons).toEqual(["source_read_unavailable"]);
  });

  it("omits open_at when open_at-only exceeds budget or match overlaps delivered interval, and snaps mid-UTF-8 boundaries", () => {
    const m1 = "User: Overlap already covered here.";
    const m1Bytes = Buffer.byteLength(m1, "utf8");
    const m2 = " €€€€€€€€€€€€€€€€€€€€€€€€€€€€€€€€€€€€€€€€" + "x".repeat(2500);
    const body = m1 + m2;
    const totalBytes = Buffer.byteLength(body, "utf8");

    // Overlapping match -> no open_at, no extra fragment.
    const overlapOut = runConditionalFieldRecallWithReceipt(makeRequest({
      id: "overlap-doc",
      body,
      messageEnds: [m1Bytes, totalBytes],
      match: { start_byte: 6, end_byte: 25 }
    }));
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

    // Zero max_total_tokens slack (0 B above baseTokens) with generous max_encoded_bytes -> retains open_at!
    const zeroRowAttempts: RecallPageAttempt[] = [];
    const zeroRowSlackOut = runConditionalFieldRecallWithReceipt(makeRequest(utf8Doc, {
      delivery_budget: { max_total_tokens: utf8BaseTokens, max_encoded_bytes: 500_000 },
      observe_page_attempt: (cap) => { zeroRowAttempts.push(cap()); }
    }));
    expect(captureIndexPassageEnrichment(zeroRowSlackOut.index)).toEqual({ [utf8Key]: { open_at: m1Bytes + 4 } });

    // Zero max_encoded_bytes envelope slack -> omits open_at cleanly!
    const utf8BaseMeasuredBytes = zeroRowAttempts.at(-1)!.outcome.observation.measured_bytes;
    const zeroEnvelopeSlackOut = runConditionalFieldRecallWithReceipt(makeRequest(utf8Doc, {
      delivery_budget: { max_total_tokens: utf8BaseTokens, max_encoded_bytes: utf8BaseMeasuredBytes }
    }));
    expect(captureIndexPassageEnrichment(zeroEnvelopeSlackOut.index)).toBeUndefined();
  });

  it("enforces at most 1 extra fragment per root across multiple entries for the same root and computes per-root delivered interval union", async () => {
    const { enrichSettledPassagePage } = await import("../../../recall/runtime/passage-match-enrichment.js");
    const m1 = "User: First turn text here. " + "a".repeat(1200);
    const m2 = "Assistant: Second turn pottery kiln clue! " + "b".repeat(1200);
    const m3 = "User: Third turn ceramic glaze clue! " + "c".repeat(1200);
    const body = m1 + m2 + m3;
    const m1End = Buffer.byteLength(m1, "utf8");
    const m2End = m1End + Buffer.byteLength(m2, "utf8");
    const totalBytes = Buffer.byteLength(body, "utf8");
    const baseDoc: MockDoc = {
      id: "multi-entry-root",
      body,
      messageEnds: [m1End, m2End, totalBytes],
      occurrences: [
        { start: 0, end: m1End, role: "user" },
        { start: m1End, end: m2End, role: "assistant" },
        { start: m2End, end: totalBytes, role: "user" }
      ],
      match: { start_byte: m1End, end_byte: m2End }
    };
    const req = makeRequest(baseDoc, {
      budget: { ...defaultBudget(), page_budget: 2 },
      delivery_budget: { max_total_tokens: 4000, max_encoded_bytes: 500_000 }
    });
    const probe = runConditionalFieldRecallWithReceipt(makeRequest(baseDoc));
    const entry1Base = probe.index.entries[0]!;
    if (entry1Base.target.kind !== "source_evidence") throw new Error("expected source_evidence");
    // Case A: Both entries deliver M1 [0, m1End); entry1 matches M2, entry2 matches M3 -> at most 1 extra fragment per root!
    const entry1 = {
      ...entry1Base,
      target: {
        ...entry1Base.target,
        span: { ...entry1Base.target.span!, content_start: 0, content_end: m1End, content_complete: false }
      },
      navigation: { ...entry1Base.navigation!, location: { start_byte: m1End, end_byte: m2End } }
    };
    const entry2 = {
      ...entry1Base,
      hypothesis_id: "h-2",
      output_binding: "b-2",
      target: {
        ...entry1Base.target,
        span: { ...entry1Base.target.span!, content_start: 0, content_end: m1End, content_complete: false }
      },
      navigation: { ...entry1Base.navigation!, location: { start_byte: m2End, end_byte: totalBytes } }
    };
    const index = { ...probe.index, representation: { ...probe.index.representation, page_budget: 2 }, entries: [entry1, entry2] };
    const previews = new Map<string, string>([
      [indexEntryCacheKey(entry1), m1],
      [indexEntryCacheKey(entry2), m1]
    ]);
    const meta1 = captureIndexSourceMetadata(probe.index)[indexEntryCacheKey(entry1Base)]!;
    const metadata = {
      [indexEntryCacheKey(entry1)]: meta1,
      [indexEntryCacheKey(entry2)]: meta1
    };
    const enrichmentInput = {
      fitted: {
        index,
        previews,
        metadata,
        bytes: 1600,
        result_count: 2,
        fits: true,
        observation: {
          measurement: "complete",
          expected_result_count: 2,
          representation_page_budget: 2,
          max_total_tokens: 4000,
          max_encoded_bytes: 500_000,
          measured_bytes: 1600,
          byte_overflow: false,
          encoding: null,
          codec_invocations: 1,
          spent_work: 10,
          spent_memory_bytes: 0
        }
      },
      request: req,
      requestDigest: "digest-multi-entry",
      retentionBytes: 0,
      remainingWork: 50_000,
      remainingMemoryBytes: 500_000
    } as const;
    const previewRead = vi.fn(() => enrichmentInput.fitted.previews);
    const sourceRoot = vi.fn(req.readers.sourceRoot!);
    const sourceHostInventory = vi.fn(req.readers.sourceHostInventory!);
    const workReported = vi.fn();
    const exhausted = enrichSettledPassagePage({
      ...enrichmentInput,
      fitted: { ...enrichmentInput.fitted, get previews(): ReadonlyMap<string, string> {
        return previewRead();
      } },
      request: { ...req, readers: { sourceRoot, sourceHostInventory } },
      onWork: workReported,
      remainingWork: 0
    });
    expect(exhausted).toEqual({ enrichmentByEntryKey: {}, retentionBytes: 0, capture: undefined, remainingWork: 0 });
    for (const activity of [previewRead, sourceRoot, sourceHostInventory, workReported]) expect(activity).not.toHaveBeenCalled();
    const codecWork: number[] = [];
    let nativeWork = 0;
    let payloadReads = 0;
    const enriched = enrichSettledPassagePage({
      ...enrichmentInput,
      onWork: ({ budget_work, native_visits = 0 }) => {
        if (budget_work !== undefined) codecWork.push(budget_work);
        nativeWork += native_visits;
      },
      request: { ...req, readers: {
        ...req.readers,
        sourceRoot: input => { payloadReads += 1; return req.readers.sourceRoot!(input); }
      } }
    });
    expect(enriched.capture).toBeUndefined();
    expect(codecWork).toHaveLength(4); // Base, two open_at candidates and the first fragment cap.
    expect(enriched.remainingWork).toBe(enrichmentInput.remainingWork -
      codecWork.reduce((sum, work) => sum + work, 0) - nativeWork - 2 * payloadReads);
    const totalExtraFrags = Object.values(enriched.enrichmentByEntryKey)
      .reduce((sum, item) => sum + (item.extra_fragments?.length ?? 0), 0);
    expect(totalExtraFrags).toBe(1);
    const e1Enrich = enriched.enrichmentByEntryKey[indexEntryCacheKey(entry1)];
    const e2Enrich = enriched.enrichmentByEntryKey[indexEntryCacheKey(entry2)];
    expect(e1Enrich?.extra_fragments).toHaveLength(1);
    expect(e2Enrich?.extra_fragments).toBeUndefined();
    expect(e2Enrich?.open_at).toBe(m2End);

    // Case B: Per-root delivered interval union: entryB delivers M2 [m1End, m2End), so entry1's match in M2 is ALREADY covered by the union!
    const entryB = {
      ...entry2,
      target: {
        ...entry2.target,
        span: { ...entry2.target.span, content_start: m1End, content_end: m2End, content_complete: false }
      }
    };
    const unionEnriched = enrichSettledPassagePage({
      fitted: {
        index: { ...probe.index, representation: { ...probe.index.representation, page_budget: 2 }, entries: [entry1, entryB] },
        previews: new Map<string, string>([
          [indexEntryCacheKey(entry1), m1],
          [indexEntryCacheKey(entryB), m2]
        ]),
        metadata: {
          [indexEntryCacheKey(entry1)]: meta1,
          [indexEntryCacheKey(entryB)]: meta1
        },
        bytes: 1600,
        result_count: 2,
        fits: true,
        observation: {
          measurement: "complete",
          expected_result_count: 2,
          representation_page_budget: 2,
          max_total_tokens: 4000,
          max_encoded_bytes: 500_000,
          measured_bytes: 1600,
          byte_overflow: false,
          encoding: null,
          codec_invocations: 1,
          spent_work: 10,
          spent_memory_bytes: 0
        }
      },
      request: req,
      requestDigest: "digest-multi-union",
      retentionBytes: 0,
      remainingWork: 50_000,
      remainingMemoryBytes: 500_000
    });
    expect(unionEnriched.enrichmentByEntryKey[indexEntryCacheKey(entry1)]).toBeUndefined();
    expect(unionEnriched.enrichmentByEntryKey[indexEntryCacheKey(entryB)]?.extra_fragments?.[0]?.start_byte).toBe(m2End);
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

  it("rejects unknown-entry attempts, unrecorded open_at with recomputed hashes, and 1-byte settled_base.bytes drift with optional dependency metadata", async () => {
    const { recallRetentionBytes } = await import("../../../recall/runtime/recall-execution-retention.js");

    const m1 = "User: Intro message ending neatly at byte one seventy-one. " + "a".repeat(171 - 59);
    const gap = "0123456789ab";
    const m2 = "Melanie: Found key pottery fact here with multibyte €uro note! " + "x".repeat(2520);
    const body = m1 + gap + m2;
    const m1End = 171;
    const m2Start = 183;
    const bodyBytes = Buffer.byteLength(body, "utf8");
    const doc: MockDoc = {
      id: "replay-strict-doc",
      body,
      messageEnds: [m1End, bodyBytes],
      occurrences: [
        { start: 0, end: m1End, role: "user" },
        { start: m2Start, end: bodyBytes, role: "assistant" }
      ],
      match: { start_byte: m2Start, end_byte: bodyBytes }
    };

    const attempts: RecallPageAttempt[] = [];
    const req = makeRequest(doc, {
      delivery_budget: { max_total_tokens: 3000, max_encoded_bytes: 500_000 },
      observe_page_attempt: (cap) => { attempts.push(cap()); }
    });
    runConditionalFieldRecallWithReceipt(req);
    const pageAttempt = attempts.at(-1)!;
    const capture = pageAttempt.passage_enrichment!;
    expect(capture).toBeDefined();
    expect(Object.keys(capture.by_entry_key)).toHaveLength(1);
    const entryKey = Object.keys(capture.by_entry_key)[0]!;
    expect(capture.attempts[0]?.open_at).toBe(m2Start);
    expect(capture.attempts[0]?.accepted_fragment).toBeDefined();
    const replayReq = { ...pageAttempt.request, authorized_scopes: req.authorized_scopes, readers: req.readers };
    expect(replayCapturedPassage(capture, replayReq, pageAttempt).valid).toBe(true);
    // Calling replay without any bound host inventory reader when an attempt claims verified_occurrence MUST fail closed!
    expect(replayCapturedPassage(capture, { readers: {} }, pageAttempt).valid).toBe(false);

    // (a) Appending an accepted attempt for an entry absent from settled_base.index MUST fail!
    const extraAttempt = {
      ...capture,
      attempts: [
        ...capture.attempts,
        { ...capture.attempts[0]!, entry_key: "source_evidence:ghost-entry" }
      ]
    };
    expect(replayCapturedPassage(extraAttempt, replayReq, pageAttempt).valid).toBe(false);

    // (a2) Malformed non-numeric attempt offset (e.g. JSON-round-tripped "not-a-byte") MUST fail even if omitted from by_entry_key!
    const malformedOffset = JSON.parse(JSON.stringify(capture)) as Record<string, unknown>;
    ((malformedOffset.attempts as Record<string, unknown>[])[0]!).open_at = "not-a-byte";
    expect(
      replayCapturedPassage(malformedOffset as never, replayReq, pageAttempt).valid
    ).toBe(false);

    // (a3) Mutating attempt.match to disagree with the settled index entry's navigation.location MUST fail!
    const wrongMatch = JSON.parse(JSON.stringify(capture)) as Record<string, unknown>;
    ((wrongMatch.attempts as Record<string, unknown>[])[0]!).match = { start_byte: 0, end_byte: 1 };
    expect(
      replayCapturedPassage(wrongMatch as never, replayReq, pageAttempt).valid
    ).toBe(false);

    // (a4) A verified_occurrence disjoint from attempt.match MUST also fail!
    const disjointOcc = JSON.parse(JSON.stringify(capture)) as Record<string, unknown>;
    const disjointAttempt = (disjointOcc.attempts as Record<string, unknown>[])[0]!;
    disjointAttempt.verified_occurrence = {
      ...(disjointAttempt.verified_occurrence as Record<string, unknown>),
      start_byte: 0,
      end_byte: 10
    };
    expect(
      replayCapturedPassage(disjointOcc as never, replayReq, pageAttempt).valid
    ).toBe(false);

    // (b) Changing open_at in by_entry_key to disagree with attempt.open_at — EVEN WITH recomputed passage hashes — MUST fail!
    const { preparedDeliveryId } = await import("../../../recall/runtime/index-continuation.js");
    const forgedByEntryKey = {
      ...capture.by_entry_key,
      [entryKey]: { ...capture.by_entry_key[entryKey]!, open_at: m2Start + 5 }
    };
    const baseWire = encodeRecallPageResponse({
      delivery_id: `delivery_${preparedDeliveryId(pageAttempt.request_digest, capture.settled_base.index)}`,
      index: capture.settled_base.index,
      results: encodeIndexResults(
        capture.settled_base.index,
        new Map(capture.settled_base.previews),
        capture.allowance.max_total_tokens,
        capture.settled_base.metadata
      ),
      active_constraints: [],
      active_constraints_count: null,
      active_constraints_completeness: "incomplete",
      degradation_reason: null
    });
    const forgedPassage = projectPassageRecallResponse(baseWire, { enrichmentByEntryKey: forgedByEntryKey });
    const forgedJson = JSON.stringify(forgedPassage);
    const forgedText = renderPassageRecallText(forgedPassage);
    const forgedOpenAt = {
      ...capture,
      by_entry_key: forgedByEntryKey,
      representation: {
        ...capture.representation,
        final_passage_json_bytes: Buffer.byteLength(forgedJson, "utf8"),
        final_passage_text_bytes: Buffer.byteLength(forgedText, "utf8"),
        final_passage_stamp: structuralStamp("pm-v1", forgedJson),
        final_passage_text_stamp: structuralStamp("pm-v1", forgedText),
        enrichment_retention_bytes: recallRetentionBytes(forgedByEntryKey)
      }
    };
    expect(replayCapturedPassage(forgedOpenAt, replayReq, pageAttempt).valid).toBe(false);

    // Even consistently re-encoded dependency metadata must match the replayed fit.
    const depMeta = {
      ...capture.settled_base.metadata,
      [entryKey]: {
        ...capture.settled_base.metadata[entryKey]!,
        semantic_dependencies: {
          status: "complete" as const,
          roots: [],
          prerequisites: []
        }
      }
    };
    const depResults = encodeIndexResults(
      capture.settled_base.index,
      new Map(capture.settled_base.previews),
      capture.allowance.max_total_tokens,
      depMeta
    );
    const depWire = encodeRecallPageResponse({
      delivery_id: `delivery_${preparedDeliveryId(pageAttempt.request_digest, capture.settled_base.index)}`,
      index: capture.settled_base.index,
      results: depResults,
      active_constraints: [],
      active_constraints_count: null,
      active_constraints_completeness: "incomplete",
      degradation_reason: null
    });
    const depBasePassage = projectPassageRecallResponse(depWire);
    const depFinalPassage = projectPassageRecallResponse(depWire, { enrichmentByEntryKey: capture.by_entry_key });
    const exactDepBytes = Buffer.byteLength(JSON.stringify(depWire), "utf8");
    const depFinalJson = JSON.stringify(depFinalPassage);
    const depFinalText = renderPassageRecallText(depFinalPassage);
    const depCapture = {
      ...capture,
      settled_base: {
        ...capture.settled_base,
        metadata: depMeta,
        bytes: exactDepBytes,
        used_row_bytes: depResults.reduce((s, r) => s + r.budget_state.token_estimate, 0),
        base_passage_json_bytes: Buffer.byteLength(JSON.stringify(depBasePassage), "utf8"),
        base_passage_text_bytes: Buffer.byteLength(renderPassageRecallText(depBasePassage), "utf8")
      },
      representation: {
        ...capture.representation,
        final_passage_json_bytes: Buffer.byteLength(depFinalJson, "utf8"),
        final_passage_text_bytes: Buffer.byteLength(depFinalText, "utf8"),
        final_passage_stamp: structuralStamp("pm-v1", depFinalJson),
        final_passage_text_stamp: structuralStamp("pm-v1", depFinalText)
      }
    };
    expect(
      replayCapturedPassage(depCapture, replayReq, pageAttempt)
    ).toEqual({ valid: false, reason: "passage_enrichment settled_base metadata differs from replayed fit" });
    const driftedDepCapture = {
      ...depCapture,
      settled_base: { ...depCapture.settled_base, bytes: exactDepBytes + 1 }
    };
    expect(
      replayCapturedPassage(driftedDepCapture, replayReq, pageAttempt).valid
    ).toBe(false);
  });

  it("rejects forged fragments and open_at offsets outside the unread bound match even with consistent hashes", async () => {
    const { preparedDeliveryId } = await import("../../../recall/runtime/index-continuation.js");
    const { recallRetentionBytes } = await import("../../../recall/runtime/recall-execution-retention.js");
    const { encodeIndexResults, encodeRecallPageResponse } = await import("../../../recall/runtime/recall-page-encoding.js");
    const { projectPassageRecallResponse, renderPassageRecallText } = await import("@do-soul/alaya-protocol");

    const m1 = "User: Intro message ending neatly at byte one seventy-one. " + "a".repeat(171 - 59);
    const gap = "0123456789ab";
    const m2 = "Melanie: Found key pottery fact here inside a long assistant message! " + "x".repeat(2500);
    const body = m1 + gap + m2;
    const m1End = 171;
    const m2Start = 183;
    const bodyBytes = Buffer.byteLength(body, "utf8");
    const doc: MockDoc = {
      id: "replay-match-bounds-doc",
      body,
      messageEnds: [m1End, bodyBytes],
      occurrences: [
        { start: 0, end: m1End, role: "user" },
        { start: m2Start, end: bodyBytes, role: "assistant" }
      ],
      match: { start_byte: 220, end_byte: 240 }
    };

    const attempts: RecallPageAttempt[] = [];
    const req = makeRequest(doc, {
      delivery_budget: { max_total_tokens: 3000, max_encoded_bytes: 500_000 },
      observe_page_attempt: (cap) => { attempts.push(cap()); }
    });
    runConditionalFieldRecallWithReceipt(req);
    const pageAttempt = attempts.at(-1)!;
    const capture = pageAttempt.passage_enrichment!;
    expect(capture).toBeDefined();
    const replayReq = { ...pageAttempt.request, authorized_scopes: req.authorized_scopes, readers: req.readers };
    expect(replayCapturedPassage(capture, replayReq, pageAttempt).valid).toBe(true);

    const entryKey = Object.keys(capture.by_entry_key)[0]!;
    const baseWire = encodeRecallPageResponse({
      delivery_id: `delivery_${preparedDeliveryId(pageAttempt.request_digest, capture.settled_base.index)}`,
      index: capture.settled_base.index,
      results: encodeIndexResults(
        capture.settled_base.index,
        new Map(capture.settled_base.previews),
        capture.allowance.max_total_tokens,
        capture.settled_base.metadata
      ),
      active_constraints: [],
      active_constraints_count: null,
      active_constraints_completeness: "incomplete",
      degradation_reason: null
    });

    const rebuildWithConsistentHashes = (
      byEntryKey: typeof capture.by_entry_key,
      nextAttempts: typeof capture.attempts
    ) => {
      const passage = projectPassageRecallResponse(baseWire, { enrichmentByEntryKey: byEntryKey });
      const json = JSON.stringify(passage);
      const text = renderPassageRecallText(passage);
      return {
        ...capture,
        by_entry_key: byEntryKey,
        attempts: nextAttempts,
        representation: {
          ...capture.representation,
          final_passage_json_bytes: Buffer.byteLength(json, "utf8"),
          final_passage_text_bytes: Buffer.byteLength(text, "utf8"),
          final_passage_stamp: structuralStamp("pm-v1", json),
          final_passage_text_stamp: structuralStamp("pm-v1", text),
          enrichment_retention_bytes: recallRetentionBytes(byEntryKey)
        }
      };
    };

    // Variant 1: Forged fragment [900, 920) inside occurrence [183, bodyBytes) but outside match [220, 240) -> REJECTED!
    const forgedText = "x".repeat(20);
    const { open_at: _omitOpenAt, ...baseAttempt } = capture.attempts[0]!;
    const forgedFragCapture = rebuildWithConsistentHashes(
      {
        [entryKey]: {
          extra_fragments: [
            { start_byte: 900, end_byte: 920, text: forgedText, recorded_role: "assistant" }
          ]
        }
      },
      [
        {
          ...baseAttempt,
          accepted_fragment: {
            start_byte: 900,
            end_byte: 920,
            bytes: 20,
            text_stamp: structuralStamp("pm-v1", forgedText)
          }
        }
      ]
    );
    expect(
      replayCapturedPassage(forgedFragCapture, replayReq, pageAttempt).valid
    ).toBe(false);

    // Variant 2: Forged open_at=900 inside occurrence [183, bodyBytes) but outside match [220, 240) -> REJECTED!
    const { accepted_fragment: _omitFrag, ...openOnlyAttempt } = baseAttempt;
    const forgedOpenAtCapture = rebuildWithConsistentHashes(
      { [entryKey]: { open_at: 900 } },
      [{ ...openOnlyAttempt, open_at: 900 }]
    );
    expect(
      replayCapturedPassage(forgedOpenAtCapture, replayReq, pageAttempt).valid
    ).toBe(false);

    // Variant 3: Valid open_at=220 inside unread match overlap [220, 240) with consistent hashes -> ACCEPTED!
    const validOpenAtCapture = rebuildWithConsistentHashes(
      { [entryKey]: { open_at: 220 } },
      capture.attempts
    );
    expect(
      replayCapturedPassage(validOpenAtCapture, replayReq, pageAttempt).valid
    ).toBe(true);

    // Variant 3b: Off-by-one open_at=221 when bound source selects 220 (both unshifted and shifted read_window) -> REJECTED!
    const offByOneCapture = rebuildWithConsistentHashes(
      { [entryKey]: { open_at: 221 } },
      [{ ...openOnlyAttempt, open_at: 221 }]
    );
    expect(
      replayCapturedPassage(offByOneCapture, replayReq, pageAttempt).valid
    ).toBe(false);
    const shiftedRwOffByOne = rebuildWithConsistentHashes(
      { [entryKey]: { open_at: 221 } },
      [{
        ...openOnlyAttempt,
        read_window: { content_start: 221, content_end: 285, bytes_read: 64 },
        open_at: 221
      }]
    );
    expect(
      replayCapturedPassage(shiftedRwOffByOne, replayReq, pageAttempt).valid
    ).toBe(false);

    // Variant 3c: Equal-length substituted fragment text with recomputed text_stamp & passage stamps -> REJECTED against bound source!
    const origFrag = capture.by_entry_key[entryKey]!.extra_fragments![0]!;
    const subText = "Z".repeat(Buffer.byteLength(origFrag.text, "utf8"));
    expect(subText).not.toBe(origFrag.text);
    const substitutedSourceCapture = rebuildWithConsistentHashes(
      {
        [entryKey]: {
          extra_fragments: [{ ...origFrag, text: subText }]
        }
      },
      [
        {
          ...capture.attempts[0]!,
          accepted_fragment: {
            ...capture.attempts[0]!.accepted_fragment!,
            text_stamp: structuralStamp("pm-v1", subText)
          }
        }
      ]
    );
    expect(
      replayCapturedPassage(substitutedSourceCapture, replayReq, pageAttempt).valid
    ).toBe(false);

    // Variant 4: Partially-delivered match [100, 240) inside occurrence [100, bodyBytes) where base covers [0, 171):
    // open_at=120 lies inside match AND occurrence, yet inside already-delivered base bytes -> REJECTED!
    const partialDoc: MockDoc = {
      id: "replay-partial-delivered-doc",
      body,
      messageEnds: [m1End, bodyBytes],
      occurrences: [{ start: 100, end: bodyBytes, role: "assistant" }],
      match: { start_byte: 100, end_byte: 240 }
    };
    const partialAttempts: RecallPageAttempt[] = [];
    const partialReq = makeRequest(partialDoc, {
      delivery_budget: { max_total_tokens: 3000, max_encoded_bytes: 500_000 },
      observe_page_attempt: (cap) => { partialAttempts.push(cap()); }
    });
    runConditionalFieldRecallWithReceipt(partialReq);
    const partialAttempt = partialAttempts.at(-1)!;
    const partialCapture = partialAttempt.passage_enrichment!;
    const partialReplayReq = {
      ...partialAttempt.request,
      authorized_scopes: partialReq.authorized_scopes,
      readers: partialReq.readers
    };
    expect(replayCapturedPassage(partialCapture, partialReplayReq, partialAttempt).valid).toBe(true);
    const partialEntryKey = Object.keys(partialCapture.by_entry_key)[0]!;
    const partialWire = encodeRecallPageResponse({
      delivery_id: `delivery_${preparedDeliveryId(partialAttempt.request_digest, partialCapture.settled_base.index)}`,
      index: partialCapture.settled_base.index,
      results: encodeIndexResults(
        partialCapture.settled_base.index,
        new Map(partialCapture.settled_base.previews),
        partialCapture.allowance.max_total_tokens,
        partialCapture.settled_base.metadata
      ),
      active_constraints: [],
      active_constraints_count: null,
      active_constraints_completeness: "incomplete",
      degradation_reason: null
    });
    const forgedDeliveredByKey = { [partialEntryKey]: { open_at: 120 } };
    const forgedDeliveredPassage = projectPassageRecallResponse(partialWire, { enrichmentByEntryKey: forgedDeliveredByKey });
    const forgedDeliveredJson = JSON.stringify(forgedDeliveredPassage);
    const forgedDeliveredText = renderPassageRecallText(forgedDeliveredPassage);
    const { accepted_fragment: _omitPartialFrag, open_at: _omitPartialOpen, ...partialBaseAttempt } = partialCapture.attempts[0]!;
    const forgedDeliveredCapture = {
      ...partialCapture,
      by_entry_key: forgedDeliveredByKey,
      attempts: [{ ...partialBaseAttempt, open_at: 120 }],
      representation: {
        ...partialCapture.representation,
        final_passage_json_bytes: Buffer.byteLength(forgedDeliveredJson, "utf8"),
        final_passage_text_bytes: Buffer.byteLength(forgedDeliveredText, "utf8"),
        final_passage_stamp: structuralStamp("pm-v1", forgedDeliveredJson),
        final_passage_text_stamp: structuralStamp("pm-v1", forgedDeliveredText),
        enrichment_retention_bytes: recallRetentionBytes(forgedDeliveredByKey)
      }
    };
    expect(
      replayCapturedPassage(forgedDeliveredCapture, partialReplayReq, partialAttempt).valid
    ).toBe(false);
  });

  it("enforces read_window bounds, earliest same-root occurrence, and already-issued subset checks", async () => {
    const { enrichSettledPassagePage } = await import("../../../recall/runtime/passage-match-enrichment.js");
    const { issueRetainedIndex, captureIndexPreviews, captureIndexSourceMetadata } = await import("../../../recall/runtime/recall-index-commit.js");
    const { preparedDeliveryId } = await import("../../../recall/runtime/index-continuation.js");
    const { recallRetentionBytes } = await import("../../../recall/runtime/recall-execution-retention.js");
    const { encodeIndexResults, encodeRecallPageResponse } = await import("../../../recall/runtime/recall-page-encoding.js");
    const { projectPassageRecallResponse, renderPassageRecallText } = await import("@do-soul/alaya-protocol");

    const m1 = "User: Intro message ending neatly at byte one seventy-one. " + "a".repeat(171 - 59);
    const gap = "0123456789ab";
    const occ1Text = "Melanie: First long occurrence with pottery details! " + "b".repeat(3100);
    const midGap = "c".repeat(4000);
    const occ2Text = "Melanie: Second later occurrence far away. " + "d".repeat(1000);
    const body = m1 + gap + occ1Text + midGap + occ2Text;
    const m1End = 171;
    const occ1Start = 183;
    const occ1End = occ1Start + Buffer.byteLength(occ1Text, "utf8");
    const occ2Start = occ1End + Buffer.byteLength(midGap, "utf8");
    const occ2End = occ2Start + Buffer.byteLength(occ2Text, "utf8");

    const doc: MockDoc = {
      id: "replay-window-and-multi-occ-doc",
      body,
      messageEnds: [m1End, occ1End, occ2End],
      occurrences: [
        { start: 0, end: m1End, role: "user" },
        { start: occ1Start, end: occ1End, role: "assistant" },
        { start: occ2Start, end: occ2End, role: "assistant" }
      ],
      match: { start_byte: occ1Start, end_byte: occ2End }
    };

    const attempts: RecallPageAttempt[] = [];
    const req = makeRequest(doc, {
      delivery_budget: { max_total_tokens: 3000, max_encoded_bytes: 500_000 },
      observe_page_attempt: (cap) => { attempts.push(cap()); }
    });
    const out = runConditionalFieldRecallWithReceipt(req);
    const pageAttempt = attempts.at(-1)!;
    const capture = pageAttempt.passage_enrichment!;
    expect(capture).toBeDefined();
    const replayReq = { ...pageAttempt.request, authorized_scopes: req.authorized_scopes, readers: req.readers };
    expect(replayCapturedPassage(capture, replayReq, pageAttempt).valid).toBe(true);

    const entryKey = Object.keys(capture.by_entry_key)[0]!;
    const rw = capture.attempts[0]!.read_window!;
    expect(rw).toBeDefined();
    const baseWire = encodeRecallPageResponse({
      delivery_id: `delivery_${preparedDeliveryId(pageAttempt.request_digest, capture.settled_base.index)}`,
      index: capture.settled_base.index,
      results: encodeIndexResults(
        capture.settled_base.index,
        new Map(capture.settled_base.previews),
        capture.allowance.max_total_tokens,
        capture.settled_base.metadata
      ),
      active_constraints: [],
      active_constraints_count: null,
      active_constraints_completeness: "incomplete",
      degradation_reason: null
    });

    const rebuildCapture = (
      baseCap: typeof capture,
      wire: typeof baseWire,
      byEntryKey: typeof capture.by_entry_key,
      nextAttempts: typeof capture.attempts
    ) => {
      const passage = projectPassageRecallResponse(wire, { enrichmentByEntryKey: byEntryKey });
      const json = JSON.stringify(passage);
      const text = renderPassageRecallText(passage);
      return {
        ...baseCap,
        by_entry_key: byEntryKey,
        attempts: nextAttempts,
        representation: {
          ...baseCap.representation,
          final_passage_json_bytes: Buffer.byteLength(json, "utf8"),
          final_passage_text_bytes: Buffer.byteLength(text, "utf8"),
          final_passage_stamp: structuralStamp("pm-v1", json),
          final_passage_text_stamp: structuralStamp("pm-v1", text),
          enrichment_retention_bytes: recallRetentionBytes(byEntryKey)
        }
      };
    };

    // 1. Fragment strictly past read_window.content_end (still inside occ1 and match!) with consistent hashes -> REJECTED!
    const outsideStart = rw.content_end + 1;
    const outsideEnd = outsideStart + 12;
    expect(outsideEnd).toBeLessThan(occ1End);
    const outsideText = "b".repeat(12);
    const { open_at: _o1, ...attempt0Base } = capture.attempts[0]!;
    const outOfWindowFrag = rebuildCapture(
      capture,
      baseWire,
      {
        [entryKey]: {
          extra_fragments: [
            { start_byte: outsideStart, end_byte: outsideEnd, text: outsideText, recorded_role: "assistant" }
          ]
        }
      },
      [
        {
          ...attempt0Base,
          accepted_fragment: {
            start_byte: outsideStart,
            end_byte: outsideEnd,
            bytes: 12,
            text_stamp: structuralStamp("pm-v1", outsideText)
          }
        }
      ]
    );
    expect(replayCapturedPassage(outOfWindowFrag, replayReq, pageAttempt).valid).toBe(false);

    // 1b. Missing read_window on a successful attempt -> REJECTED!
    const { read_window: _dropRw, ...attemptNoRw } = capture.attempts[0]!;
    const missingRwCapture = { ...capture, attempts: [attemptNoRw] };
    expect(replayCapturedPassage(missingRwCapture, replayReq, pageAttempt).valid).toBe(false);

    // 2. Two entries on the same root: first consumes [occ1Start, fragEnd) leaving [fragEnd, occ1End) unread in occ-1.
    // Production opens second entry inside occ-1; switching second entry to occ-2 (still valid match!) MUST fail replay.
    const entry0 = capture.settled_base.index.entries[0]!;
    const entry1 = {
      ...structuredClone(entry0),
      hypothesis_id: "h-2",
      output_binding: "b-2"
    };
    const twoEntryIndex = {
      ...capture.settled_base.index,
      representation: { ...capture.settled_base.index.representation, page_budget: 2 },
      entries: [entry0, entry1]
    };
    const k0 = indexEntryCacheKey(entry0);
    const k1 = indexEntryCacheKey(entry1);
    expect(k1).not.toBe(k0);
    const twoPreviews = new Map(capture.settled_base.previews);
    twoPreviews.set(k1, twoPreviews.get(k0)!);
    const twoMeta = { ...capture.settled_base.metadata, [k1]: capture.settled_base.metadata[k0]! };
    const twoResults = encodeIndexResults(twoEntryIndex, twoPreviews, 3000, twoMeta);
    const twoWire = encodeRecallPageResponse({
      delivery_id: `delivery_${preparedDeliveryId(pageAttempt.request_digest, twoEntryIndex)}`,
      index: twoEntryIndex,
      results: twoResults,
      active_constraints: [],
      active_constraints_count: null,
      active_constraints_completeness: "incomplete",
      degradation_reason: null
    });
    const fitted = {
      fits: true, index: twoEntryIndex, previews: twoPreviews, metadata: twoMeta,
      bytes: Buffer.byteLength(JSON.stringify(twoWire), "utf8"), result_count: 2, observation: pageAttempt.outcome.observation
    };
    const twoEnriched = enrichSettledPassagePage({
      fitted,
      request: req,
      requestDigest: pageAttempt.request_digest,
      retentionBytes: 0,
      remainingWork: 5000,
      remainingMemoryBytes: 1_000_000,
      observeCapture: true
    });
    const twoCapture = twoEnriched.capture!;
    const replayTwo = (record: typeof twoCapture) => verifyPassageEnrichmentReplay(record, req, pageAttempt.request_digest, {
      ...fitted, remaining_work: 5000, remaining_memory_bytes: 1_000_000,
      retention_bytes: 0, releasable_source_bytes: 0
    });
    expect(twoCapture.attempts).toHaveLength(2);
    expect(twoCapture.attempts[0]!.verified_occurrence?.occurrence_id).toBe("occ-1");
    expect(twoCapture.attempts[1]!.verified_occurrence?.occurrence_id).toBe("occ-1");
    expect(replayTwo(twoCapture).valid).toBe(true);

    const skippedOccEnrichment = {
      ...twoCapture.by_entry_key,
      [k1]: { open_at: occ2Start }
    };
    const skippedOccAttempts = [
      twoCapture.attempts[0]!,
      {
        ...twoCapture.attempts[1]!,
        verified_occurrence: {
          occurrence_id: "occ-2",
          start_byte: occ2Start,
          end_byte: occ2End,
          recorded_role: "assistant"
        },
        read_window: {
          content_start: occ2Start,
          content_end: occ2Start + 64,
          bytes_read: 64
        },
        open_at: occ2Start
      }
    ];
    const skippedOccCapture = rebuildCapture(twoCapture, twoWire, skippedOccEnrichment, skippedOccAttempts);
    expect(replayTwo(skippedOccCapture).valid).toBe(false);

    // 2b. Omitting attempts[0] altogether STILL fails against the full bound host inventory (cannot bypass earliest occurrence!).
    const omittedFirstCapture = rebuildCapture(
      twoCapture,
      twoWire,
      { [k1]: { open_at: occ2Start } },
      [skippedOccAttempts[1]!]
    );
    expect(replayTwo(omittedFirstCapture).valid).toBe(false);

    // 3. Already-issued page MUST still reject unprepared passage_enrichment via issueRetainedIndex!
    const previews = captureIndexPreviews(out.index, req.readers, WS);
    const metadata = captureIndexSourceMetadata(out.index);
    const firstId = issueRetainedIndex(out.index, { index: out.index, previews, metadata, passageEnrichment: null });
    expect(firstId).toBeDefined();
    expect(() =>
      issueRetainedIndex(out.index, {
        index: out.index,
        previews,
        metadata,
        passageEnrichment: { [entryKey]: { open_at: occ1Start } }
      })
    ).toThrow(/not a subset of prepared enrichment/u);
  });

  it("charges cached host inventory summaries against remaining source-memory allowance across roots", async () => {
    const m1 = "User: Intro message ending neatly at byte one seventy-one. " + "a".repeat(171 - 59);
    const m2 = "Melanie: Pottery note with many extra occurrences following! " + "x".repeat(2600);
    const body = m1 + m2;
    const m1End = 171;
    const bodyBytes = Buffer.byteLength(body, "utf8");
    const manyOccurrences = [
      { start: 0, end: m1End, role: "user" as const },
      ...Array.from({ length: 40 }, (_, i) => ({
        start: m1End + i * 60,
        end: m1End + (i + 1) * 60,
        role: "assistant" as const
      })),
      { start: m1End + 40 * 60, end: bodyBytes, role: "assistant" as const }
    ];
    const docA: MockDoc = {
      id: "mem-charge-root-a",
      body,
      messageEnds: [m1End, bodyBytes],
      occurrences: manyOccurrences,
      match: { start_byte: m1End, end_byte: m1End + 60 }
    };
    const docB: MockDoc = {
      id: "mem-charge-root-b",
      body,
      messageEnds: [m1End, bodyBytes],
      occurrences: manyOccurrences,
      match: { start_byte: m1End, end_byte: m1End + 60 }
    };
    const baseReaders = makeMultiDocB3Readers([docA, docB]);
    const observedLimits: { rootId: string; memoryLimit: number; nativeByteLimit: number }[] = [];
    const wrappedReaders: ObserverReaders = {
      ...baseReaders,
      sourceHostInventory: (input) => {
        observedLimits.push({
          rootId: input.rootId,
          memoryLimit: input.memoryLimit,
          nativeByteLimit: input.nativeByteLimit
        });
        return baseReaders.sourceHostInventory!(input);
      }
    };
    const req: ConditionalFieldRecallRequest = {
      ...makeRequest(docA, {
        budget: { ...defaultBudget(), page_budget: 2, memory_bytes: 96_000 },
        delivery_budget: { max_total_tokens: 3000, max_encoded_bytes: 96_000 }
      }),
      readers: wrappedReaders
    };
    runConditionalFieldRecallWithReceipt(req);
    expect(observedLimits.length).toBeGreaterThanOrEqual(2);
    expect(observedLimits[0]!.rootId).not.toBe(observedLimits[1]!.rootId);
    expect(observedLimits[1]!.memoryLimit).toBeLessThan(observedLimits[0]!.memoryLimit);
    expect(observedLimits[1]!.nativeByteLimit).toBeLessThan(observedLimits[0]!.nativeByteLimit);
    // 42 cached occurrence summaries consume several KB under recallRetentionBytes; second root must see the reduced allowance.
    expect(observedLimits[0]!.memoryLimit - observedLimits[1]!.memoryLimit).toBeGreaterThan(2000);
  });

  it("proves skipped UTF-8 continuation bytes across 4096-byte chunk splits and enforces read_window bounds before hydration", async () => {
    const { MAX_OCCURRENCE_READ_BYTES } = await import("../../../recall/runtime/passage-match-intervals.js");
    const { enrichSettledPassagePage } = await import("../../../recall/runtime/passage-match-enrichment.js");
    const { encodeIndexResults, encodeRecallPageResponse } = await import(
      "../../../recall/runtime/recall-page-encoding.js"
    );
    const { preparedDeliveryId } = await import("../../../recall/runtime/index-continuation.js");
    const { recallRetentionBytes } = await import("../../../recall/runtime/recall-execution-retention.js");
    const { projectPassageRecallResponse, renderPassageRecallText } = await import("@do-soul/alaya-protocol");

    // Helper simulating retained_source_chunks (4096-byte UTF-8-aligned single-chunk reads).
    const makeChunkedSliceReader = (rawBody: string) => {
      const fullBuf = Buffer.from(rawBody, "utf8");
      const chunks: { start: number; end: number }[] = [];
      for (let start = 0; start < fullBuf.length;) {
        let end = Math.min(fullBuf.length, start + 4096);
        while (end < fullBuf.length && (fullBuf[end]! & 0xc0) === 0x80) end -= 1;
        chunks.push({ start, end });
        start = end;
      }
      return (startByte: number, byteLimit: number) => {
        if ((fullBuf[startByte]! & 0xc0) === 0x80) return undefined;
        const chunk = chunks.find((c) => startByte >= c.start && startByte < c.end);
        if (chunk === undefined) return undefined;
        let endByte = Math.min(startByte + byteLimit, chunk.end);
        while (endByte > startByte && (fullBuf[endByte]! & 0xc0) === 0x80) endByte -= 1;
        if (endByte === startByte) return undefined;
        return {
          content: fullBuf.subarray(startByte, endByte).toString("utf8"),
          content_start: startByte,
          content_end: endByte,
          content_complete: endByte === fullBuf.length
        };
      };
    };

    const makeBaseFixture = (id: string, body: string, matchStart: number, matchEnd: number, occStart: number, occEnd: number) => {
      const doc: MockDoc = {
        id,
        body,
        messageEnds: [171, occEnd],
        occurrences: [
          { start: 0, end: 171, role: "user" },
          { start: occStart, end: occEnd, role: "assistant" }
        ],
        match: { start_byte: matchStart, end_byte: matchEnd }
      };
      const attempts: RecallPageAttempt[] = [];
      const req = makeRequest(doc, {
        delivery_budget: { max_total_tokens: 3000, max_encoded_bytes: 500_000 },
        observe_page_attempt: (cap) => { attempts.push(cap()); }
      });
      runConditionalFieldRecallWithReceipt(req);
      const pageAttempt = attempts.at(-1)!;
      const capture = pageAttempt.passage_enrichment!;
      const entry = capture.settled_base.index.entries[0]!;
      const entryKey = indexEntryCacheKey(entry);
      const baseResults = encodeIndexResults(
        capture.settled_base.index,
        new Map(capture.settled_base.previews),
        capture.allowance.max_total_tokens,
        capture.settled_base.metadata
      );
      const baseWire = encodeRecallPageResponse({
        delivery_id: `delivery_${preparedDeliveryId(pageAttempt.request_digest, capture.settled_base.index)}`,
        index: capture.settled_base.index,
        results: baseResults,
        active_constraints: [],
        active_constraints_count: null,
        active_constraints_completeness: "incomplete",
        degradation_reason: null
      });
      return { doc, req, pageAttempt, capture, entry, entryKey, baseResults, baseWire };
    };

    const replayChunkBoundary = (id: string, body: string, start: number, occStart: number, expectedOpenAt: number) => {
      const fixture = makeBaseFixture(id, body, start, 4130, occStart, 4600);
      const slice = makeChunkedSliceReader(body);
      const readers = {
        ...fixture.req.readers,
        sourceRoot: (input: Parameters<NonNullable<ObserverReaders["sourceRoot"]>>[0]) => {
          const window = slice(input.offset ?? 0, input.byteLimit ?? 65_536);
          if (window === undefined) return { row: null, rowsRead: 1, bytesRead: 0, unavailable: true };
          return fixture.req.readers.sourceRoot!({ ...input, byteLimit: window.content_end - window.content_start });
        }
      };
      const request = { ...fixture.req, readers };
      const fit = replayFit(fixture.pageAttempt);
      const capture = enrichSettledPassagePage({
        fitted: fit, request, requestDigest: fixture.pageAttempt.request_digest, observeCapture: true,
        remainingWork: fit.remaining_work, remainingMemoryBytes: fit.remaining_memory_bytes,
        retentionBytes: fit.retention_bytes, releasableSourceBytes: fit.releasable_source_bytes
      }).capture!;
      expect(capture.attempts[0]?.open_at).toBe(expectedOpenAt);
      expect(replayCapturedPassage(capture, request, fixture.pageAttempt).valid).toBe(true);
      return { fixture, request, capture };
    };
    const asciiBody = "a".repeat(171) + "b".repeat(4095 - 171) + "Z" + "c".repeat(600);
    const euroBody = "a".repeat(171) + "b".repeat(4093 - 171) + "€" + "c".repeat(600);
    for (const { fixture, request, capture } of [
      replayChunkBoundary("chunk-ascii-boundary", asciiBody, 4095, 4095, 4095),
      replayChunkBoundary("chunk-euro-lead", euroBody, 4093, 4093, 4093)
    ]) {
      const skipped = { ...capture, attempts: [{ ...capture.attempts[0]!, open_at: 4096,
        read_window: { content_start: 4096, content_end: 4160, bytes_read: 64 } }] };
      expect(replayCapturedPassage(skipped, request, fixture.pageAttempt).valid).toBe(false);
    }
    replayChunkBoundary("chunk-euro-cont", euroBody, 4094, 4093, 4096);

    // (c) Producer read_window bounds (<= MAX_OCCURRENCE_READ_BYTES, inside unreadOccSpan, >= overlapStart - 64)
    // MUST reject before hydrating the source window.
    // Body > 3000 bytes with occ [200, 3300) ensures base span stops at message 1 [0, 171) leaving [600, 640) unread.
    const boundsBody = "a".repeat(171) + "b".repeat(3200);
    const boundsFix = makeBaseFixture("rw-bounds-pre-hydrate", boundsBody, 600, 640, 200, 3300);
    const boundsTarget = boundsFix.entry.target as Extract<typeof boundsFix.entry.target, { kind: "source_evidence" }>;
    const rebuild = (byEntryKey: typeof boundsFix.capture.by_entry_key, nextAttempts: typeof boundsFix.capture.attempts) => {
      const passage = projectPassageRecallResponse(boundsFix.baseWire, { enrichmentByEntryKey: byEntryKey });
      const json = JSON.stringify(passage);
      const text = renderPassageRecallText(passage);
      return {
        ...boundsFix.capture,
        by_entry_key: byEntryKey,
        attempts: nextAttempts,
        representation: {
          ...boundsFix.capture.representation,
          final_passage_json_bytes: Buffer.byteLength(json, "utf8"),
          final_passage_text_bytes: Buffer.byteLength(text, "utf8"),
          final_passage_stamp: structuralStamp("pm-v1", json),
          final_passage_text_stamp: structuralStamp("pm-v1", text),
          enrichment_retention_bytes: Object.keys(byEntryKey).length === 0 ? 0 : recallRetentionBytes(byEntryKey)
        }
      };
    };

    const assertRejectedWithoutHydration = (rw: { content_start: number; content_end: number; bytes_read: number }) => {
      let hydrateCalls = 0;
      const baseSourceRoot = boundsFix.req.readers.sourceRoot!;
      const spyReq = {
        ...boundsFix.pageAttempt.request,
        authorized_scopes: boundsFix.req.authorized_scopes,
        readers: {
          ...boundsFix.req.readers,
          sourceRoot: (input: Parameters<typeof baseSourceRoot>[0]) => {
            hydrateCalls += 1;
            return baseSourceRoot(input);
          }
        }
      };
      const cap = rebuild(
        { [boundsFix.entryKey]: { open_at: 600 } },
        [
          {
            entry_key: boundsFix.entryKey,
            root_id: boundsTarget.root_id,
            match: { start_byte: 600, end_byte: 640 },
            base_span: {
              content_start: boundsTarget.span!.content_start,
              content_end: boundsTarget.span!.content_end
            },
            verified_occurrence: {
              occurrence_id: "occ-1",
              start_byte: 200,
              end_byte: 3300,
              recorded_role: "assistant"
            },
            read_window: rw,
            open_at: 600,
            tried_caps: [768],
            rejected_reasons: []
          }
        ]
      );
      const res = replayCapturedPassage(cap, spyReq, boundsFix.pageAttempt);
      expect(res.valid).toBe(false);
      expect(hydrateCalls).toBe(0);
    };

    // Exceeds MAX_OCCURRENCE_READ_BYTES (832)
    assertRejectedWithoutHydration({
      content_start: 536,
      content_end: 536 + MAX_OCCURRENCE_READ_BYTES + 1,
      bytes_read: MAX_OCCURRENCE_READ_BYTES + 1
    });
    // Extends past unreadOccSpan.end (3300)
    assertRejectedWithoutHydration({
      content_start: 3250,
      content_end: 3350,
      bytes_read: 100
    });
    // Starts more than 64 bytes before overlapStart (600 - 64 = 536)
    assertRejectedWithoutHydration({
      content_start: 500,
      content_end: 700,
      bytes_read: 200
    });
    assertRejectedWithoutHydration({ content_start: 550, content_end: 1382, bytes_read: 832 });

    // (d) Fix 2: Replay MUST reject a fragment the producer slicer cannot emit (e.g. 1-byte [600, 601) at tried_caps=[768]),
    // AND reject decidable out-of-bounds fragments (start_byte=535 < rw.content_start=536) BEFORE any hydration!
    const validSliceText = Buffer.from(boundsBody, "utf8").subarray(600, 601).toString("utf8");
    const nonProducerFragCap = rebuild(
      {
        [boundsFix.entryKey]: {
          open_at: 600,
          extra_fragments: [{ start_byte: 600, end_byte: 601, text: validSliceText, recorded_role: "assistant" }]
        }
      },
      [
        {
          entry_key: boundsFix.entryKey,
          root_id: boundsTarget.root_id,
          match: { start_byte: 600, end_byte: 640 },
          base_span: {
            content_start: boundsTarget.span!.content_start,
            content_end: boundsTarget.span!.content_end
          },
          verified_occurrence: {
            occurrence_id: "occ-1",
            start_byte: 200,
            end_byte: 3300,
            recorded_role: "assistant"
          },
          read_window: { content_start: 536, content_end: 1368, bytes_read: 832 },
          open_at: 600,
          tried_caps: [768],
          rejected_reasons: [],
          accepted_fragment: {
            start_byte: 600,
            end_byte: 601,
            bytes: 1,
            text_stamp: structuralStamp("pm-v1", validSliceText)
          }
        }
      ]
    );
    const boundsReplayReq = {
      ...boundsFix.pageAttempt.request,
      authorized_scopes: boundsFix.req.authorized_scopes,
      readers: boundsFix.req.readers
    };
    const nonProducerRes = replayCapturedPassage(nonProducerFragCap, boundsReplayReq, boundsFix.pageAttempt);
    expect(nonProducerRes.valid).toBe(false);

    const shrunkAttempt = {
      ...nonProducerFragCap.attempts[0]!,
      read_window: { content_start: 600, content_end: 601, bytes_read: 1 }
    };
    for (const retained of [nonProducerFragCap.by_entry_key, {}]) {
      const shrunk = replayCapturedPassage(rebuild(retained, [shrunkAttempt]), boundsReplayReq, boundsFix.pageAttempt);
      expect(shrunk.valid).toBe(false);
    }
    const actualAttempt = boundsFix.capture.attempts[0]!;
    expect(boundsFix.capture.allowance.max_total_tokens - boundsFix.capture.settled_base.used_row_bytes).toBe(2496);
    expect(boundsFix.capture.allowance.max_encoded_bytes - boundsFix.capture.settled_base.bytes).toBe(495149);
    expect(actualAttempt).toMatchObject({ open_at: 600, tried_caps: [768],
      read_window: { content_start: 536, content_end: 1368, bytes_read: 832 }, accepted_fragment: expect.any(Object) });
    const settledOpen = { [boundsFix.entryKey]: { open_at: 600 } };
    const { accepted_fragment: _accepted, ...incompleteAttempt } = actualAttempt;
    expect(replayCapturedPassage(rebuild(settledOpen, [actualAttempt]), boundsReplayReq, boundsFix.pageAttempt).valid).toBe(true);
    expect(replayCapturedPassage(rebuild(settledOpen, [incompleteAttempt]), boundsReplayReq, boundsFix.pageAttempt).valid).toBe(false);
    expect(replayCapturedPassage(rebuild({}, [actualAttempt]), boundsReplayReq, boundsFix.pageAttempt).valid).toBe(true);
    expect(replayCapturedPassage(rebuild({}, []), boundsReplayReq, boundsFix.pageAttempt).valid).toBe(false);

    const fitted = replayFit(boundsFix.pageAttempt);
    const scenarioFit = (remaining_work: number, remaining_memory_bytes: number): ExpectedPassageReplayFit => ({
      ...fitted, remaining_work, remaining_memory_bytes,
      retention_bytes: 0, releasable_source_bytes: 0
    });
    const openOnly = enrichSettledPassagePage({
      fitted,
      request: boundsFix.req, requestDigest: boundsFix.pageAttempt.request_digest, retentionBytes: 0,
      // Enough for the address and capture, while the fragment framing quote exceeds the remaining work.
      remainingWork: 62, remainingMemoryBytes: 1_000_000, observeCapture: true
    }).capture!;
    expect(openOnly).toBeDefined();
    expect(openOnly.by_entry_key).toEqual({ [boundsFix.entryKey]: { open_at: 600 } });
    expect(openOnly.attempts[0]).toMatchObject({ open_at: 600, tried_caps: [768], read_window: actualAttempt.read_window,
      rejected_reasons: ["cap_768:framing_work_exhausted"] });
    const verifyScenario = (cap: PassageEnrichmentCapture, request: ConditionalFieldRecallRequest, work: number, memory: number) =>
      verifyPassageEnrichmentReplay(cap, request, boundsFix.pageAttempt.request_digest, scenarioFit(work, memory));
    expect(verifyScenario(openOnly, boundsFix.req, 62, 1_000_000).valid).toBe(true);
    const boundarySource = vi.fn(boundsFix.req.readers.sourceRoot!);
    const boundaryInventory = vi.fn(boundsFix.req.readers.sourceHostInventory!);
    const metadataReserve = 8192;
    const payloadReserve = 4096 + 512;
    const boundaryRequest = { ...boundsFix.req, readers: { ...boundsFix.req.readers,
      sourceRootChunkByteLimit: 4096,
      sourceRootMetadataByteLimit: metadataReserve,
      sourceRoot: boundarySource, sourceHostInventory: boundaryInventory } };
    // Below payloadReserve (after inventory cache debit), readMatchSourceWindow refuses before calling sourceRoot.
    const memoryBoundary = enrichSettledPassagePage({ fitted, request: boundaryRequest,
      requestDigest: boundsFix.pageAttempt.request_digest, retentionBytes: 0, remainingWork: 1000,
      remainingMemoryBytes: payloadReserve, observeCapture: true }).capture!;
    expect(memoryBoundary.attempts[0]).toMatchObject({
      verified_occurrence: { occurrence_id: "occ-1" }, rejected_reasons: ["source_read_unavailable"]
    });
    expect(verifyScenario(memoryBoundary, boundaryRequest, 1000, payloadReserve).valid).toBe(true);
    expect(boundaryInventory).toHaveBeenCalledTimes(2);
    expect(boundarySource).not.toHaveBeenCalled();

    // At 8,192 B (previously blocked by <= metadataReserve), both inventory and bounded payload read succeed.
    boundaryInventory.mockClear();
    boundarySource.mockClear();
    const admittedBelowOldGate = enrichSettledPassagePage({ fitted, request: boundaryRequest,
      requestDigest: boundsFix.pageAttempt.request_digest, retentionBytes: 0, remainingWork: 1000,
      remainingMemoryBytes: metadataReserve, observeCapture: true }).capture!;
    expect(admittedBelowOldGate.by_entry_key[boundsFix.entryKey]?.open_at).toBe(600);
    expect(verifyScenario(admittedBelowOldGate, boundaryRequest, 1000, metadataReserve).valid).toBe(true);
    expect(boundaryInventory).toHaveBeenCalledTimes(2);
    expect(boundarySource).toHaveBeenCalled();
    const probe = { ...openOnly, attempts: [{ ...openOnly.attempts[0]!, tried_caps: [],
      read_window: { content_start: 600, content_end: 664, bytes_read: 64 } }] };

    let oobHydrateCalls = 0;
    const baseBoundsSourceRoot = boundsFix.req.readers.sourceRoot!;
    const oobSpyReq = {
      ...boundsFix.req,
      readers: {
        ...boundsFix.req.readers,
        sourceRoot: (input: Parameters<typeof baseBoundsSourceRoot>[0]) => {
          oobHydrateCalls += 1;
          return baseBoundsSourceRoot(input);
        }
      }
    };
    expect(verifyScenario(probe, oobSpyReq, 62, 1_000_000).valid).toBe(false);
    expect(oobHydrateCalls).toBe(0);
    const underfundedInventory = vi.fn(boundsFix.req.readers.sourceHostInventory!);
    const underfundedRequest = { ...oobSpyReq, readers: { ...oobSpyReq.readers, sourceHostInventory: underfundedInventory } };
    for (const remaining_work of [0, 25, 40, 55, 68]) {
      const underfunded = { ...boundsFix.capture, spent_work: remaining_work, allowance: { ...boundsFix.capture.allowance,
        remaining_work, remaining_memory_bytes: 1_000_000, retention_bytes: 0, releasable_source_bytes: 0 } };
      const result = verifyScenario(underfunded, underfundedRequest, remaining_work, 1_000_000);
      expect(result.valid).toBe(false);
      if (remaining_work === 68) expect(result).toMatchObject({ reason: expect.stringContaining("cannot fund") });
      expect(oobHydrateCalls).toBe(0);
      expect(underfundedInventory).not.toHaveBeenCalled();
    }
    const oobFragText = Buffer.from(boundsBody, "utf8").subarray(535, 610).toString("utf8");
    const oobFragCap = rebuild(
      {
        [boundsFix.entryKey]: {
          open_at: 600,
          extra_fragments: [{ start_byte: 535, end_byte: 610, text: oobFragText, recorded_role: "assistant" }]
        }
      },
      [
        {
          entry_key: boundsFix.entryKey,
          root_id: boundsTarget.root_id,
          match: { start_byte: 600, end_byte: 640 },
          base_span: {
            content_start: boundsTarget.span!.content_start,
            content_end: boundsTarget.span!.content_end
          },
          verified_occurrence: {
            occurrence_id: "occ-1",
            start_byte: 200,
            end_byte: 3300,
            recorded_role: "assistant"
          },
          read_window: { content_start: 536, content_end: 1368, bytes_read: 832 },
          open_at: 600,
          tried_caps: [768],
          rejected_reasons: [],
          accepted_fragment: {
            start_byte: 535,
            end_byte: 610,
            bytes: 75,
            text_stamp: structuralStamp("pm-v1", oobFragText)
          }
        }
      ]
    );
    expect(replayCapturedPassage(oobFragCap, oobSpyReq, boundsFix.pageAttempt).valid).toBe(false);
    expect(oobHydrateCalls).toBe(0);
  });

  it("retries at the next chunk after a four-byte scalar and marks EOF fragments content_complete", async () => {
    const { projectPassageRecallResponse, SoulRecallPassageResponseSchema } = await import("@do-soul/alaya-protocol");
    const { encodeIndexResults, encodeRecallPageResponse } = await import(
      "../../../recall/runtime/recall-page-encoding.js"
    );
    const { preparedDeliveryId } = await import("../../../recall/runtime/index-continuation.js");

    // The match starts at the first continuation byte of 😀 in chunk 0 and ends after XYZ in chunk 1.
    const chunkBody = "a".repeat(171) + "b".repeat(4092 - 171) + "😀XYZ" + "d".repeat(901);
    expect(Buffer.byteLength(chunkBody, "utf8")).toBe(5000);
    const chunkDoc: MockDoc = {
      id: "chunk-boundary-retry-4096",
      body: chunkBody,
      messageEnds: [171, 4900],
      occurrences: [
        { start: 0, end: 171, role: "user" },
        { start: 4000, end: 4900, role: "assistant" }
      ],
      match: { start_byte: 4093, end_byte: 4099 }
    };
    const chunkBaseReq = makeRequest(chunkDoc, {
      delivery_budget: { max_total_tokens: 3000, max_encoded_bytes: 500_000 }
    });
    const baseSourceRoot = chunkBaseReq.readers.sourceRoot!;
    // Wrap sourceRoot to enforce 4096-byte single-chunk boundaries just like SqliteSourceRootRecallReader.hydrate.
    const chunkedReaders: ObserverReaders = {
      ...chunkBaseReq.readers,
      sourceRoot: (input) => {
        const chunkEnd = Math.min(5000, (Math.floor((input.offset ?? 0) / 4096) + 1) * 4096);
        const cappedLimit = Math.min(input.byteLimit ?? 65_536, Math.max(1, chunkEnd - (input.offset ?? 0)));
        return baseSourceRoot({ ...input, byteLimit: cappedLimit });
      }
    };
    const chunkAttempts: RecallPageAttempt[] = [];
    const chunkReq: ConditionalFieldRecallRequest = {
      ...chunkBaseReq,
      readers: chunkedReaders,
      observe_page_attempt: (cap) => { chunkAttempts.push(cap()); }
    };
    const chunkOut = runConditionalFieldRecallWithReceipt(chunkReq);
    const chunkEnrich = captureIndexPassageEnrichment(chunkOut.index);
    const chunkKey = indexEntryCacheKey(chunkOut.index.entries[0]!);
    expect(chunkEnrich?.[chunkKey]?.open_at).toBe(4096);
    expect(chunkEnrich?.[chunkKey]?.extra_fragments?.[0]?.start_byte).toBe(4096);
    expect(chunkEnrich?.[chunkKey]?.extra_fragments?.[0]?.text.startsWith("XYZ")).toBe(true);
    const chunkCapture = chunkAttempts.at(-1)!.passage_enrichment!;
    expect(chunkCapture.attempts[0]?.open_at).toBe(4096);
    expect(chunkCapture.attempts[0]?.read_window?.content_start).toBe(4096);
    const chunkReplay = replayCapturedPassage(chunkCapture, chunkReq, chunkAttempts.at(-1)!);
    expect(chunkReplay.valid).toBe(true);

    // 2. EOF fragment: 220-byte source with base [0, 171) (content_complete: false) and inline fragment [171, 220).
    // Projection MUST report covered_intervals: [[0, 220]], more_after: false, next_offset: null!
    const eofBody = "a".repeat(171) + "Melanie: Final 49-byte answer reaching exact EOF.";
    expect(Buffer.byteLength(eofBody, "utf8")).toBe(220);
    const eofDoc: MockDoc = {
      id: "eof-fragment-220",
      body: eofBody,
      messageEnds: [171, 220],
      occurrences: [
        { start: 0, end: 171, role: "user" },
        { start: 171, end: 220, role: "assistant" }
      ],
      match: { start_byte: 171, end_byte: 220 }
    };
    const eofBaseReq = makeRequest(eofDoc, {
      delivery_budget: { max_total_tokens: 3000, max_encoded_bytes: 500_000 }
    });
    const baseEofSourceRoot = eofBaseReq.readers.sourceRoot!;
    // Emulate first-message base preview [0, 171) (content_complete: false) while offset >= 171 reads [171, 220) to EOF.
    const eofReaders: ObserverReaders = {
      ...eofBaseReq.readers,
      sourceRoot: (input) => {
        if ((input.offset ?? 0) === 0) {
          return baseEofSourceRoot({ ...input, byteLimit: Math.min(input.byteLimit ?? 171, 171) });
        }
        return baseEofSourceRoot(input);
      }
    };
    const eofAttempts: RecallPageAttempt[] = [];
    const eofReq: ConditionalFieldRecallRequest = {
      ...eofBaseReq,
      readers: eofReaders,
      observe_page_attempt: (cap) => { eofAttempts.push(cap()); }
    };
    const eofOut = runConditionalFieldRecallWithReceipt(eofReq);
    const eofEnrich = captureIndexPassageEnrichment(eofOut.index);
    const eofKey = indexEntryCacheKey(eofOut.index.entries[0]!);
    expect(eofEnrich?.[eofKey]?.extra_fragments?.[0]?.start_byte).toBe(171);
    expect(eofEnrich?.[eofKey]?.extra_fragments?.[0]?.end_byte).toBe(220);
    expect(eofEnrich?.[eofKey]?.extra_fragments?.[0]?.content_complete).toBe(true);
    const eofAttempt = eofAttempts.at(-1)!;
    const eofCapture = eofAttempt.passage_enrichment!;
    expect(eofCapture.attempts[0]?.accepted_fragment?.content_complete).toBe(true);
    const eofWire = encodeRecallPageResponse({
      delivery_id: `delivery_${preparedDeliveryId(eofAttempt.request_digest, eofCapture.settled_base.index)}`,
      index: eofCapture.settled_base.index,
      results: encodeIndexResults(
        eofCapture.settled_base.index,
        new Map(eofCapture.settled_base.previews),
        eofCapture.allowance.max_total_tokens,
        eofCapture.settled_base.metadata
      ),
      active_constraints: [],
      active_constraints_count: null,
      active_constraints_completeness: "incomplete",
      degradation_reason: null
    });
    const eofPassage = SoulRecallPassageResponseSchema.parse(
      projectPassageRecallResponse(eofWire, { enrichmentByEntryKey: eofEnrich })
    );
    const eofItem = eofPassage.items[0]!;
    if (eofItem.kind !== "source_passage") throw new Error("expected source_passage");
    expect(eofItem.coverage.covered_intervals).toEqual([{ start_byte: 0, end_byte: 220 }]);
    expect(eofItem.coverage.more_after).toBe(false);
    expect(eofItem.coverage.next_offset).toBeNull();
    // Public wire fragment strips internal content_complete flag.
    expect("content_complete" in (eofItem.fragments[1] as Record<string, unknown>)).toBe(false);
    expect(
      replayCapturedPassage(eofCapture, eofReq, eofAttempt).valid
    ).toBe(true);
  });

  it("emits multiple open_at addresses at 0 B max_total_tokens slack and passes replay and refit", async () => {
    const { refitPassageEnrichment } = await import("../../../recall/runtime/passage-match-refit.js");
    const { enrichSettledPassagePage } = await import("../../../recall/runtime/passage-match-enrichment.js");
    const { preparedDeliveryId } = await import("../../../recall/runtime/index-continuation.js");

    const m1 = "User: First message on root A. " + "a".repeat(142);
    const m1End = Buffer.byteLength(m1, "utf8");
    const m2 = "Melanie: Second message with answer on root. " + "b".repeat(2500);
    const bodyA = m1 + m2;
    const bodyB = m1 + "Melanie: Another answer on root B. " + "c".repeat(2500);
    const docA: MockDoc = {
      id: "zero-slack-multi-a",
      body: bodyA,
      messageEnds: [m1End, Buffer.byteLength(bodyA, "utf8")],
      match: { start_byte: m1End, end_byte: Buffer.byteLength(bodyA, "utf8") }
    };
    const docB: MockDoc = {
      id: "zero-slack-multi-b",
      body: bodyB,
      messageEnds: [m1End, Buffer.byteLength(bodyB, "utf8")],
      match: { start_byte: m1End, end_byte: Buffer.byteLength(bodyB, "utf8") }
    };
    const readers = makeMultiDocB3Readers([docA, docB]);
    const probeReq = makeRequest(docA, {
      readers,
      budget: { ...defaultBudget(), page_budget: 2 },
      delivery_budget: { max_total_tokens: 4000, max_encoded_bytes: 500_000 }
    });
    const probeOut = runConditionalFieldRecallWithReceipt(probeReq);
    const probePreviews = captureIndexPreviews(probeOut.index, readers, WS);
    const probeMeta = captureIndexSourceMetadata(probeOut.index);
    const baseTokens = encodeIndexResults(probeOut.index, probePreviews, 4000, probeMeta)
      .reduce((sum, r) => sum + r.budget_state.token_estimate, 0);

    const zeroSlackAttempts: RecallPageAttempt[] = [];
    const zeroSlackReq = makeRequest(docA, {
      readers,
      budget: { ...defaultBudget(), page_budget: 2 },
      delivery_budget: { max_total_tokens: baseTokens, max_encoded_bytes: 500_000 },
      observe_page_attempt: (cap) => { zeroSlackAttempts.push(cap()); }
    });
    const zeroSlackOut = runConditionalFieldRecallWithReceipt(zeroSlackReq);
    const zeroEnrich = captureIndexPassageEnrichment(zeroSlackOut.index);
    const k0 = indexEntryCacheKey(zeroSlackOut.index.entries[0]!);
    const k1 = indexEntryCacheKey(zeroSlackOut.index.entries[1]!);
    expect(zeroEnrich).toEqual({
      [k0]: { open_at: m1End },
      [k1]: { open_at: m1End }
    });
    const zeroAttempt = zeroSlackAttempts.at(-1)!;
    const zeroCapture = zeroAttempt.passage_enrichment!;
    expect(zeroCapture.attempts).toHaveLength(2);
    expect(zeroCapture.attempts.every(a => a.tried_caps.length === 0 && a.read_window?.bytes_read === 64)).toBe(true);
    expect(replayCapturedPassage(zeroCapture, zeroSlackReq, zeroAttempt).valid).toBe(true);

    const refitted = refitPassageEnrichment({
      enrichment: zeroEnrich,
      fitted: replayFit(zeroAttempt),
      request: zeroSlackReq,
      requestDigest: zeroAttempt.request_digest,
      remainingMemoryBytes: 500_000,
      remainingWork: 50_000
    });
    expect(refitted).toEqual(zeroEnrich);

    // Tight max_encoded_bytes drops fragments first (open_at survives), then drops open_at when envelope cannot fit it.
    const generousOut = runConditionalFieldRecallWithReceipt(makeRequest(docA, {
      readers,
      budget: { ...defaultBudget(), page_budget: 2 },
      delivery_budget: { max_total_tokens: baseTokens + 1500, max_encoded_bytes: 500_000 }
    }));
    const generousEnrich = captureIndexPassageEnrichment(generousOut.index)!;
    expect(generousEnrich[k0]?.extra_fragments).toHaveLength(1);
    const baseWire = encodeRecallPageResponse({
      delivery_id: `delivery_${preparedDeliveryId(zeroAttempt.request_digest, zeroCapture.settled_base.index)}`,
      index: zeroCapture.settled_base.index,
      results: encodeIndexResults(
        zeroCapture.settled_base.index,
        new Map(zeroCapture.settled_base.previews),
        baseTokens + 1500,
        zeroCapture.settled_base.metadata
      ),
      active_constraints: [],
      active_constraints_count: 0,
      degradation_reason: null
    });
    const basePassage = projectPassageRecallResponse(baseWire);
    const basePassageJsonBytes = Buffer.byteLength(JSON.stringify(basePassage), "utf8");
    const basePassageTextBytes = Buffer.byteLength(renderPassageRecallText(basePassage), "utf8");
    const openAtOnlyPassage = projectPassageRecallResponse(baseWire, { enrichmentByEntryKey: zeroEnrich });
    const openAtEnvelopeDelta = Math.max(
      Buffer.byteLength(JSON.stringify(openAtOnlyPassage), "utf8") - basePassageJsonBytes,
      Buffer.byteLength(renderPassageRecallText(openAtOnlyPassage), "utf8") - basePassageTextBytes
    );
    const envBetween = zeroCapture.settled_base.bytes + openAtEnvelopeDelta + 16;

    const envDropFragReq = makeRequest(docA, {
      readers,
      budget: { ...defaultBudget(), page_budget: 2 },
      delivery_budget: { max_total_tokens: baseTokens + 1500, max_encoded_bytes: envBetween }
    });
    const envDropFragFit = replayFit(zeroAttempt);
    const envDropFragOut = enrichSettledPassagePage({
      fitted: envDropFragFit,
      request: envDropFragReq,
      requestDigest: zeroAttempt.request_digest,
      retentionBytes: 0,
      remainingWork: 50_000,
      remainingMemoryBytes: 500_000
    });
    expect(envDropFragOut.enrichmentByEntryKey).toEqual(zeroEnrich);
    expect(refitPassageEnrichment({
      enrichment: generousEnrich,
      fitted: envDropFragFit,
      request: envDropFragReq,
      requestDigest: zeroAttempt.request_digest,
      remainingMemoryBytes: 500_000,
      remainingWork: 50_000
    })).toEqual(zeroEnrich);

    const envZeroReq = makeRequest(docA, {
      readers,
      budget: { ...defaultBudget(), page_budget: 2 },
      delivery_budget: { max_total_tokens: baseTokens + 1500, max_encoded_bytes: zeroCapture.settled_base.bytes }
    });
    expect(enrichSettledPassagePage({
      fitted: envDropFragFit,
      request: envZeroReq,
      requestDigest: zeroAttempt.request_digest,
      retentionBytes: 0,
      remainingWork: 50_000,
      remainingMemoryBytes: 500_000
    }).enrichmentByEntryKey).toEqual({});
    expect(refitPassageEnrichment({
      enrichment: generousEnrich,
      fitted: envDropFragFit,
      request: envZeroReq,
      requestDigest: zeroAttempt.request_digest,
      remainingMemoryBytes: 500_000,
      remainingWork: 50_000
    })).toBeUndefined();
  });

  it("charges only inline fragments and not address-only open_at on mixed pages across producer, refit, and replay", async () => {
    const { passageEnrichmentRowCharge, passageFragmentRowCharge } = await import("../../../recall/runtime/passage-match-budget.js");
    const { refitPassageEnrichment } = await import("../../../recall/runtime/passage-match-refit.js");
    const { preparedDeliveryId } = await import("../../../recall/runtime/index-continuation.js");

    expect(passageFragmentRowCharge(0, 42)).toBe(0);
    expect(passageFragmentRowCharge(96, 120)).toBe(120);
    expect(passageFragmentRowCharge(96, -5)).toBe(96);

    const m1 = "User: Intro turn here. " + "a".repeat(148);
    const m1End = Buffer.byteLength(m1, "utf8");
    const m2 = "Melanie: Pottery clue for E1! " + "b".repeat(2500);
    const doc1: MockDoc = {
      id: "mixed-page-e1",
      body: m1 + m2,
      messageEnds: [m1End, Buffer.byteLength(m1 + m2, "utf8")],
      match: { start_byte: m1End, end_byte: Buffer.byteLength(m1 + m2, "utf8") }
    };
    const doc2: MockDoc = {
      id: "mixed-page-e2",
      body: m1 + "Melanie: Glaze clue for E2! " + "c".repeat(2500),
      messageEnds: [m1End, Buffer.byteLength(m1 + "Melanie: Glaze clue for E2! " + "c".repeat(2500), "utf8")],
      match: { start_byte: m1End, end_byte: Buffer.byteLength(m1 + "Melanie: Glaze clue for E2! " + "c".repeat(2500), "utf8") }
    };
    const readers = makeMultiDocB3Readers([doc1, doc2]);
    const probeReq = makeRequest(doc1, {
      readers,
      budget: { ...defaultBudget(), page_budget: 2 },
      delivery_budget: { max_total_tokens: 4000, max_encoded_bytes: 500_000 }
    });
    const probeOut = runConditionalFieldRecallWithReceipt(probeReq);
    const probePreviews = captureIndexPreviews(probeOut.index, readers, WS);
    const probeMeta = captureIndexSourceMetadata(probeOut.index);
    const baseTokens = encodeIndexResults(probeOut.index, probePreviews, 4000, probeMeta)
      .reduce((sum, r) => sum + r.budget_state.token_estimate, 0);
    const k1 = indexEntryCacheKey(probeOut.index.entries[0]!);
    const k2 = indexEntryCacheKey(probeOut.index.entries[1]!);

    // Determine the exact row charge of E1's 96 B fragment alone.
    const e1FragOnlyOut = runConditionalFieldRecallWithReceipt(makeRequest(doc1, {
      readers,
      budget: { ...defaultBudget(), page_budget: 2 },
      delivery_budget: { max_total_tokens: baseTokens + 300, max_encoded_bytes: 500_000 }
    }));
    const e1Frag = captureIndexPassageEnrichment(e1FragOnlyOut.index)?.[k1]?.extra_fragments?.[0];
    expect(e1Frag).toBeDefined();
    const mixedEnrich = {
      [k1]: { open_at: m1End, extra_fragments: [e1Frag!] },
      [k2]: { open_at: m1End }
    };
    const baseWire = encodeRecallPageResponse({
      delivery_id: `delivery_${preparedDeliveryId("mixed", probeOut.index)}`,
      index: probeOut.index,
      results: encodeIndexResults(probeOut.index, probePreviews, 4000, probeMeta),
      active_constraints: [],
      active_constraints_count: 0,
      degradation_reason: null
    });
    const mixedPassageJsonBytes = Buffer.byteLength(
      JSON.stringify(projectPassageRecallResponse(baseWire, { enrichmentByEntryKey: mixedEnrich })),
      "utf8"
    );
    const noEnrichJsonBytes = Buffer.byteLength(JSON.stringify(projectPassageRecallResponse(baseWire)), "utf8");
    const e1OnlyRowCharge = passageEnrichmentRowCharge({
      enrichment: mixedEnrich,
      jsonBytes: mixedPassageJsonBytes,
      projectBaselineJsonBytes: (addrOnly) =>
        Buffer.byteLength(JSON.stringify(projectPassageRecallResponse(baseWire, addrOnly === undefined ? undefined : { enrichmentByEntryKey: addrOnly })), "utf8")
    });
    const unadjustedTotalDelta = mixedPassageJsonBytes - noEnrichJsonBytes;
    expect(e1OnlyRowCharge).toBeGreaterThan(0);
    expect(e1OnlyRowCharge).toBeLessThan(unadjustedTotalDelta);

    // At max_total_tokens = baseTokens + e1OnlyRowCharge (strictly below unadjustedTotalDelta!),
    // producer, refit, and replay ALL accept E1's fragment AND E2's open_at!
    const tightMixedAttempts: RecallPageAttempt[] = [];
    const tightMixedReq = makeRequest(doc1, {
      readers,
      budget: { ...defaultBudget(), page_budget: 2 },
      delivery_budget: { max_total_tokens: baseTokens + e1OnlyRowCharge, max_encoded_bytes: 500_000 },
      observe_page_attempt: (cap) => { tightMixedAttempts.push(cap()); }
    });
    const tightMixedOut = runConditionalFieldRecallWithReceipt(tightMixedReq);
    const tightMixedEnrich = captureIndexPassageEnrichment(tightMixedOut.index);
    expect(tightMixedEnrich?.[k1]?.extra_fragments).toHaveLength(1);
    expect(tightMixedEnrich?.[k2]).toEqual({ open_at: m1End });

    const tightMixedAttempt = tightMixedAttempts.at(-1)!;
    expect(replayCapturedPassage(tightMixedAttempt.passage_enrichment!, tightMixedReq, tightMixedAttempt).valid).toBe(true);

    const refittedMixed = refitPassageEnrichment({
      enrichment: tightMixedEnrich,
      fitted: replayFit(tightMixedAttempt),
      request: tightMixedReq,
      requestDigest: tightMixedAttempt.request_digest,
      remainingMemoryBytes: 500_000,
      remainingWork: 50_000
    });
    expect(refittedMixed).toEqual(tightMixedEnrich);
  });
});
