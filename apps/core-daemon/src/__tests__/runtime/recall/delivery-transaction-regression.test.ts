import { afterAll, afterEach, expect, it, vi } from "vitest";
const isolation = await vi.hoisted(async () => {
  const { installProviderFreeBoundary } = await import("../../../../../../scripts/test-support/provider-free/provider-free-boundary.js");
  return installProviderFreeBoundary();
});
afterEach(() => { expect(isolation.violations).toEqual([]); });
afterAll(() => isolation.restore());
import { MemoryDimension, SNAPSHOT_PIN_NATIVE_WORK, sourceGoldRootIdentity, sourceRecallTarget,
  type InformationIndex, type Continuation } from "@do-soul/alaya-protocol";
import { SqliteFieldSourceRecordRepo, type StorageDatabase } from "@do-soul/alaya-storage";
import { runConditionalFieldRecallWithReceipt, captureIndexPreviews, captureIndexSourceMetadata, type ConditionalFieldRecallRequest } from "@do-soul/alaya-core";
import { readersFor } from "../../../../../../packages/core/src/__tests__/recall/conditional-field-oracle/bound-producer.js";
import { FAR_FUTURE_EXPIRY, defaultBudget } from "../../../../../../packages/core/src/__tests__/recall/conditional-field/reference/deployment.fixture.js";
import { MEM, NOW, WS, openSourceSlice } from "../../../../../../packages/core/src/__tests__/recall/conditional-field/vertical/source-slice.js";
import { fieldSha256, hashedRecord } from "../../../../../../packages/storage/src/__tests__/repos/field/field-contract-fixture.js";
import { createConditionalFieldObserverReaders } from "../../../runtime/recall-read-worker/observer-operations.js";
import { commitIssuedDelivery, replayIssuedSurfaces } from "../../../../../../packages/core/src/recall/runtime/recall-index-commit.js";
import { recallExecutionRetention } from "../../../../../../packages/core/src/recall/runtime/recall-execution-retention.js";
import { evictIssuedDeliveries, recallDeliveryIdentity, replayIssuedDelivery, restoreField } from "../../../../../../packages/core/src/recall/runtime/index-continuation.js";

const databases = new Set<StorageDatabase>();
afterEach(() => { for (const db of databases) db.close(); databases.clear(); });

it("keeps the settled empty tail page retry identity", async () => {
  const { slice, input: base } = await fixture(true);
  const record = hashedRecord(WS, "needle only", "only");
  new SqliteFieldSourceRecordRepo(slice.database, fieldSha256).insert(record);
  // A source-only page is nominated through the native inventory, not through the
  // retired exhaustive source-root enumeration.
  const input = nominated(base, [record]);
  const first = runConditionalFieldRecallWithReceipt(input);
  expect(first.index.continuation).not.toBeNull();
  const request = { ...input, continuation: first.index.continuation };
  const page = runConditionalFieldRecallWithReceipt(request, { issue: "defer" });
  expect(page.index.entries).toHaveLength(0);
  expect(page.index.continuation).toBeNull();
  expect(page.delivery_id).toBeDefined();
  const id = page.issue!({ index: page.index, previews: new Map(), metadata: {} });
  const retry = runConditionalFieldRecallWithReceipt(request, { issue: "defer" });
  expect(retry.delivery_id).toBe(id);
  expect(retry.index).toEqual({ ...page.index, page_purpose: "retry" });
  expect(retry.issue!({ index: retry.index, previews: new Map(), metadata: {} })).toBe(id);
});

it("refuses an unfunded empty tail without consuming its token", async () => {
  const { slice, input: base } = await fixture(true);
  const record = hashedRecord(WS, "needle only", "only");
  new SqliteFieldSourceRecordRepo(slice.database, fieldSha256).insert(record);
  const input = nominated(base, [record]);
  const first = runConditionalFieldRecallWithReceipt(input);
  expect(first.index.continuation).not.toBeNull();
  // The paid control fits, but no retained work advances, so no progress page ships.
  expect(() => runConditionalFieldRecallWithReceipt({ ...input, continuation: first.index.continuation,
    budget: { ...input.budget, work_units: SNAPSHOT_PIN_NATIVE_WORK * 3 + 1, finalization_reserve: 0, min_envelope: 1 } },
  { issue: "defer" })).toThrow(expect.objectContaining({
    details: expect.objectContaining({ resource: "framing_work", reason: "framing_interrupted" }) }));
  const recovered = runConditionalFieldRecallWithReceipt({ ...input, continuation: first.index.continuation });
  expect(recovered.index.entries).toEqual([]);
  expect(recovered.index.continuation).toBeNull();
  expect(recovered.index.completeness.logical_index).not.toBe("invalidated");
});

it("refuses unfinished-page framing without consuming its token or declaring size impossibility", async () => {
  const { slice, input: base } = await fixture(true);
  // Unlike the settled tail above, this page still owes an undelivered source.
  const records = [hashedRecord(WS, "needle first", "first"), hashedRecord(WS, "needle second", "second")];
  const repo = new SqliteFieldSourceRecordRepo(slice.database, fieldSha256);
  for (const record of records) repo.insert(record);
  const input = nominated(base, records);
  const first = runConditionalFieldRecallWithReceipt(input);
  expect(first.index.continuation).not.toBeNull();
  // The ordinary control now fits this allowance. Deliberately scan a larger
  // JSON envelope so the real framing owner, not obsolete overhead, refuses it.
  const workload = framingWorkload(16_384);
  const constrained = { ...input, ...workload.port, continuation: first.index.continuation,
    budget: { ...input.budget,
      work_units: SNAPSHOT_PIN_NATIVE_WORK * 3 + 1, finalization_reserve: 0, min_envelope: 1 } };
  const incoming = structuredClone(first.index.continuation);
  for (let attempt = 0; attempt < 2; attempt++) {
    expect(() => runConditionalFieldRecallWithReceipt(constrained, { issue: "defer" }))
      .toThrow(expect.objectContaining({ code: "CONFLICT", details: expect.objectContaining({
        resource: "framing_work", execution_receipt: expect.objectContaining({ actual: expect.objectContaining({
          native_visits: SNAPSHOT_PIN_NATIVE_WORK, native_rows: 0, charged_retained_bytes: 0,
          phases: expect.objectContaining({ index: expect.objectContaining({ budget_work: 4 }) })
        }) }) }) }));
  }
  expect(workload.port.encode_page).toHaveBeenCalledTimes(2);
  expectInterruptedFits(workload);
  expect(first.index.continuation).toEqual(incoming);
  const recovery = { ...input, ...workload.port, continuation: incoming };
  const recovered = runConditionalFieldRecallWithReceipt(recovery, { issue: "defer" });
  expect(recovered.index.page_purpose).toBe("membership");
  expect(recovered.index.completeness.logical_index).not.toBe("invalidated");
  expect(recovered.index.entries).toHaveLength(1);
  expect(recovered.index.entries[0]!.target).not.toEqual(first.index.entries[0]!.target);
  const id = recovered.issue!({ index: recovered.index,
    previews: captureIndexPreviews(recovered.index, input.readers, WS),
    metadata: captureIndexSourceMetadata(recovered.index) });
  expect(id).toBeDefined();
  const replay = runConditionalFieldRecallWithReceipt(recovery, { issue: "defer" });
  expect(replay.delivery_id).toBe(id);
  expect(replay.index).toEqual({ ...recovered.index, page_purpose: "retry" });
});

it("refuses interrupted framing without issuing its unfitted members and recovers on retry", async () => {
  const { slice, input } = await fixture();
  await slice.writeMemory(MEM.r, "needle member", MemoryDimension.FACT);
  // 100,000 ASCII bytes cost only 100 framing units and now fit the paid control.
  // This envelope exceeds the unchanged 120-work allowance but fits normal retry.
  const workload = framingWorkload(131_072);
  expect(() => runConditionalFieldRecallWithReceipt({ ...input, ...workload.port,
    budget: { ...input.budget, work_units: 120, finalization_reserve: 30 } }, { issue: "defer" }))
    .toThrow(expect.objectContaining({ code: "CONFLICT", details: expect.objectContaining({
      resource: "framing_work", execution_receipt: expect.objectContaining({ actual: expect.objectContaining({
        native_visits: SNAPSHOT_PIN_NATIVE_WORK, native_rows: 0, charged_retained_bytes: 0,
        phases: expect.objectContaining({ index: expect.objectContaining({ budget_work: 114 }) })
      }) }) }) }));
  expect(workload.port.encode_page).toHaveBeenCalledTimes(1);
  expectInterruptedFits(workload);
  const unissued = workload.port.observe_page_fit.mock.calls[0]![0].index.continuation;
  expect(unissued).not.toBeNull();
  expect(runConditionalFieldRecallWithReceipt({ ...input, continuation: unissued }).index.completeness.logical_index)
    .toBe("invalidated");
  const recovered = runConditionalFieldRecallWithReceipt({ ...input, ...workload.port });
  expect(recovered.index.entries.map(entry => entry.object_id)).toEqual([MEM.r]);
  expect(recovered.index.completeness.transport).not.toBe("interrupted");
  // Recovery pays both the control fit and the member fit, not one cached attempt.
  expect(workload.port.encode_page).toHaveBeenCalledTimes(3);
  for (const [fit] of workload.port.observe_page_fit.mock.calls.slice(1)) {
    expect(fit).toMatchObject({ fits: true, bytes: workload.encodedBytes, codec_invocations: 1 });
    expect(fit.interruption).toBeUndefined();
  }
});

function framingWorkload(bytes: number) {
  const envelope = { large: "x".repeat(bytes) };
  return { encodedBytes: Buffer.byteLength(JSON.stringify(envelope)), port: {
    encode_page: vi.fn(() => envelope),
    observe_page_fit: vi.fn<NonNullable<ConditionalFieldRecallRequest["observe_page_fit"]>>()
  } };
}

function expectInterruptedFits(workload: ReturnType<typeof framingWorkload>) {
  expect(workload.port.observe_page_fit.mock.calls.length).toBeGreaterThan(0);
  for (const [fit] of workload.port.observe_page_fit.mock.calls) {
    expect(fit).toMatchObject({ fits: false, interruption: "work", result_count: 0, codec_invocations: 1 });
    expect(fit.bytes).toBeGreaterThan(0);
    expect(fit.bytes).toBeLessThan(workload.encodedBytes);
    expect(fit.previews.size).toBe(0);
  }
}

/** Native inventory for fixtures that used to rely on exhaustive source enumeration. */
function nominated(input: ConditionalFieldRecallRequest, records: readonly ReturnType<typeof hashedRecord>[]) {
  const roots = records.map(record => sourceRecallTarget({ workspace_id: record.workspace_id,
    root_kind: "source_record", root_id: record.record_id, source_version: record.source_version,
    content_digest: record.content_digest, evidence_object_id: record.evidence_object_id }));
  const positions = Object.fromEntries(roots.map((root, index) => [sourceGoldRootIdentity(root), index]));
  const nominate = input.readers.nominateSources!;
  return { ...input, readers: { ...input.readers, nominateSources: (seed: Parameters<typeof nominate>[0]) => {
    const captured = nominate(seed);
    return { ...captured, admitted_roots: roots, catalog_positions: positions };
  } } };
}

async function fixture(source = false) {
  const slice = await openSourceSlice((db) => databases.add(db));
  const readers = source ? createConditionalFieldObserverReaders(slice.database) : readersFor(slice);
  const budget = defaultBudget({ work_units: 2_000, page_budget: 1, finalization_reserve: 50, min_envelope: 1 });
  const input: ConditionalFieldRecallRequest = { workspace_id: WS, query_text: "needle", budget,
    requested_budget: budget, snapshot_id: `sha256:${"a".repeat(64)}`, interpretation_clock: NOW,
    as_of: NOW, expires_at: FAR_FUTURE_EXPIRY, lifetime_now: NOW, readers, protocol_version: 1,
    supports_source_evidence: true, supported_result_kinds: ["memory_entry", "source_evidence"],
    authorized_scopes: null, ...(source ? { result_kind_view: "source_only" as const } : {}) };
  return { slice, input };
}

it("retries unissued preparation and prevents stale acknowledgment from overwriting its successor", async () => {
  const { slice, input } = await fixture();
  for (const [i, id] of [MEM.r, MEM.c, MEM.h, MEM.s].entries()) await slice.writeMemory(id, `needle ${i}`, MemoryDimension.FACT);
  const first = runConditionalFieldRecallWithReceipt(input);
  const request = { ...input, continuation: first.index.continuation };
  const abandoned = runConditionalFieldRecallWithReceipt(request, { issue: "defer" });
  expect(() => abandoned.issue!({ index: { ...abandoned.index, entries: [] }, previews: new Map(), metadata: {} }))
    .toThrow("Recall envelope changed prepared membership");
  const retry = runConditionalFieldRecallWithReceipt(request, { issue: "defer" });
  expect(retry.index.entries).toEqual(abandoned.index.entries);
  expect(retry.index.completeness.logical_index).not.toBe("invalidated");
  retry.issue!({ index: retry.index, previews: new Map(), metadata: {} });
  expect(() => abandoned.issue!({ index: abandoned.index, previews: new Map(), metadata: {} })).toThrow("stale prepared");
  const successor = runConditionalFieldRecallWithReceipt({ ...input, continuation: retry.index.continuation });
  retry.issue!({ index: retry.index, previews: new Map(), metadata: {} });
  const next = runConditionalFieldRecallWithReceipt({ ...input, continuation: successor.index.continuation });
  expect(next.index.completeness.logical_index).not.toBe("invalidated");
});

it("hydrates only the delivered target within the requested byte range and preserves the next member", async () => {
  const { slice, input: base } = await fixture(true);
  const repo = new SqliteFieldSourceRecordRepo(slice.database, fieldSha256);
  const records = [hashedRecord(WS, "needle first", "first"), hashedRecord(WS, "needle second", "second")];
  for (const record of records) repo.insert(record);
  const input = nominated(base, records);
  const first = runConditionalFieldRecallWithReceipt(input).index;
  expect(first.entries).toHaveLength(1);
  const target = first.entries[0]!.target;
  const request: ConditionalFieldRecallRequest = { ...input, continuation: first.continuation,
    payload_continuation: { schema_version: 1, purpose: "payload_expansion", target, start_offset: 0, byte_budget: 4 } };
  const expanded = runConditionalFieldRecallWithReceipt(request).index;
  expect(expanded.page_purpose).toBe("payload");
  expect(expanded.entries).toHaveLength(1);
  expect(expanded.entries[0]!.target).toMatchObject({ ...target, span: { content_start: 0, content_end: 4, content_complete: false } });
  const previews = captureIndexPreviews(expanded, input.readers, WS);
  expect([...previews.values()].some((value) => value === "need")).toBe(true);
  expect([...previews.values()].reduce((bytes, text) => bytes + Buffer.byteLength(text), 0)).toBeLessThanOrEqual(4);
  const replayed = runConditionalFieldRecallWithReceipt(request).index;
  expect(replayed.entries).toEqual(expanded.entries);
  expect(replayed.page_purpose).toBe("retry");
  const differentRange = runConditionalFieldRecallWithReceipt({ ...request,
    payload_continuation: { ...request.payload_continuation!, start_offset: 4, byte_budget: 3 } }).index;
  expect(differentRange.entries[0]!.target).toMatchObject({ span: { content_start: 4, content_end: 7 } });
  const zero = runConditionalFieldRecallWithReceipt({ ...request,
    payload_continuation: { ...request.payload_continuation!, byte_budget: 0 } }).index;
  expect(zero.entries[0]!.target).not.toHaveProperty("span");
  expect(captureIndexPreviews(zero, input.readers, WS).size).toBe(0);
  expect(zero.completeness.payload).not.toBe("complete");
  const next = runConditionalFieldRecallWithReceipt({ ...input, continuation: first.continuation }).index;
  expect(next.entries).toHaveLength(1);
  expect(next.entries[0]!.target).not.toMatchObject({ root_id: target.kind === "source_evidence" ? target.root_id : "" });
});

it("rejects unissued targets, forged source epochs, and changed scope or snapshot", async () => {
  const { slice, input: base } = await fixture(true);
  const repo = new SqliteFieldSourceRecordRepo(slice.database, fieldSha256);
  const records = [hashedRecord(WS, "needle first", "first"), hashedRecord(WS, "needle second", "second")];
  for (const record of records) repo.insert(record);
  const input = nominated(base, records);
  const first = runConditionalFieldRecallWithReceipt(input).index;
  const target = first.entries[0]!.target;
  if (target.kind !== "source_evidence") throw new Error("source expected");
  const unissued = records.find((record) => record.record_id !== target.root_id)!;
  const request: ConditionalFieldRecallRequest = { ...input, continuation: first.continuation,
    payload_continuation: { schema_version: 1, purpose: "payload_expansion", target, byte_budget: 4 } };
  for (const candidate of [
    { ...request, payload_continuation: { ...request.payload_continuation!, target: { ...target,
      root_id: unissued.record_id, content_digest: unissued.content_digest } } },
    { ...request, payload_continuation: { ...request.payload_continuation!, target: { ...target, root_id: "forged" } } },
    { ...request, payload_continuation: { ...request.payload_continuation!, target: { ...target, source_version: "forged" } } },
    { ...request, payload_continuation: { ...request.payload_continuation!, target: { ...target, evidence_object_id: MEM.r } } },
    { ...request, authorized_scopes: [] },
    { ...request, snapshot_id: `sha256:${"b".repeat(64)}` }
  ]) expect(runConditionalFieldRecallWithReceipt(candidate).index.completeness.logical_index).toBe("invalidated");
});

it("refuses payload_continuation at the 20-unit work cap and issues the same range once funded", async () => {
  const { slice, input: base } = await fixture(true);
  const record = hashedRecord(WS, "needle body for tight work", "tight-work");
  new SqliteFieldSourceRecordRepo(slice.database, fieldSha256).insert(record);
  const input = nominated(base, [record]);
  const first = runConditionalFieldRecallWithReceipt(input).index;
  const target = first.entries[0]!.target;
  const sourceRoot = vi.fn(input.readers.sourceRoot!);
  const fits = vi.fn<NonNullable<ConditionalFieldRecallRequest["observe_page_fit"]>>();
  const expansion = { ...input, continuation: first.continuation, readers: { ...input.readers, sourceRoot }, observe_page_fit: fits,
    payload_continuation: { schema_version: 1 as const, purpose: "payload_expansion" as const,
      target, start_offset: 0, byte_budget: 8 } };
  const run = (work_units: number, finalization_reserve: number) => {
    const budget = defaultBudget({ work_units, finalization_reserve, min_envelope: 1, page_budget: 1 });
    return runConditionalFieldRecallWithReceipt({ ...expansion, budget, requested_budget: budget });
  };
  const requestDigest = recallDeliveryIdentity(expansion).request_digest;
  const frontier = restoreField(first.continuation);
  expect(frontier).toBeDefined();
  // Six units are held for generation checks. At 20 the range dispatch uses
  // three units without reading a row. Its remaining eleven cannot frame even
  // the unhydrated member. Only the first generation check actually executes.
  expect(() => run(20, 5)).toThrow(expect.objectContaining({ details: expect.objectContaining({
    outcome: "resource_exhausted", resource: "framing_work",
    page_fit: expect.objectContaining({ measurement: "interrupted", spent_work: 11, codec_invocations: 1 }),
    execution_receipt: expect.objectContaining({ requested_budget: expect.objectContaining({ work_units: 20, finalization_reserve: 5 }),
      actual: expect.objectContaining({ request_work_units_spent: SNAPSHOT_PIN_NATIVE_WORK + 3 + 11,
        native_visits: SNAPSHOT_PIN_NATIVE_WORK + 1, native_rows: 0 }) })
  }) }));
  expect(sourceRoot).toHaveBeenNthCalledWith(1, expect.objectContaining({ workLimit: 3 }));
  expect(sourceRoot).toHaveNthReturnedWith(1, expect.objectContaining({ rowsRead: 0, resourceLimited: true }));
  expect(fits).toHaveBeenCalledTimes(1);
  expect(restoreField(first.continuation)).toBe(frontier);
  expect(replayIssuedDelivery(requestDigest)).toBeUndefined();

  // More framing work can verify the payload-free page, but it must leave the
  // range retryable while the native read is still unfunded.
  const omitted = run(36, 5);
  expect(omitted.index.entries[0]?.target).not.toHaveProperty("span");
  expect(captureIndexPreviews(omitted.index, input.readers, WS).size).toBe(0);
  expect(restoreField(first.continuation)).toBe(frontier);
  expect(replayIssuedDelivery(requestDigest)).toBeUndefined();

  // The actual range needs five SQLite units plus two hydration units. A
  // validated one-member envelope needs twenty-three more, so 35 is one short.
  expect(() => run(35, 7)).toThrow(expect.objectContaining({ details: expect.objectContaining({
    outcome: "resource_exhausted", resource: "framing_work"
  }) }));
  expect(restoreField(first.continuation)).toBe(frontier);
  expect(replayIssuedDelivery(requestDigest)).toBeUndefined();
  fits.mockClear();
  const expanded = run(36, 7);
  expect(sourceRoot).toHaveBeenCalledTimes(4);
  expect(sourceRoot).toHaveNthReturnedWith(4, expect.objectContaining({ nativeWork: 5, rowsRead: 1 }));
  expect(expanded.execution_receipt.actual).toMatchObject({ request_work_units_spent: 36,
    phases: { payload: { native_visits: 5, native_rows: 1 }, index: { budget_work: 23 } } });
  expect(fits).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ fits: true, result_count: 1,
    observation: expect.objectContaining({ measurement: "complete", spent_work: 23, codec_invocations: 1 }) }));
  expect(expanded.index).toMatchObject({ page_purpose: "payload", continuation: first.continuation,
    entries: [{ target: { kind: "source_evidence", span: { content_start: 0, content_end: 8 } } }] });
  expect([...captureIndexPreviews(expanded.index, input.readers, WS).values()]).toEqual(["needle b"]);
  expect(replayIssuedDelivery(requestDigest)?.index.entries).toEqual(expanded.index.entries);
});

it("advances payload_continuation across 35 calls after four membership pages", async () => {
  const { slice, input: base } = await fixture(true);
  const repo = new SqliteFieldSourceRecordRepo(slice.database, fieldSha256);
  const body = `needle ${"x".repeat(400)}`;
  const records = [0, 1, 2, 3].map(i => hashedRecord(WS, `${body} ${i}`, `page-${i}`));
  for (const record of records) repo.insert(record);
  const input = nominated(base, records);
  const pages = [];
  let live = input;
  for (let i = 0; i < 4; i++) {
    const page = runConditionalFieldRecallWithReceipt(live).index;
    pages.push(page);
    expect(page.continuation, `membership ${i}`).not.toBeNull();
    live = { ...input, continuation: page.continuation };
  }
  const target = pages[0]!.entries[0]!.target;
  expect(target.kind).toBe("source_evidence");
  if (target.kind !== "source_evidence") return;
  let offset = 0;
  for (let i = 0; i < 35; i++) {
    const expanded = runConditionalFieldRecallWithReceipt({
      ...input, continuation: pages[3]!.continuation,
      payload_continuation: {
        schema_version: 1, purpose: "payload_expansion", target, start_offset: offset, byte_budget: 4
      }
    }).index;
    expect(expanded.completeness.logical_index, `payload ${i}`).not.toBe("invalidated");
    const got = expanded.entries[0]?.target;
    expect(got?.kind, `payload ${i}`).toBe("source_evidence");
    if (got?.kind !== "source_evidence") return;
    expect(got.span, `payload ${i} omitted span`).toBeDefined();
    expect(got.span!.content_end, `payload ${i}`).toBeGreaterThan(offset);
    offset = got.span!.content_end;
    if (got.span!.content_complete) break;
  }
  expect(offset).toBeGreaterThan(0);
});

it("does not repeat membership when a source payload remains incomplete", async () => {
  const { slice, input: base } = await fixture(true);
  const record = hashedRecord(WS, `needle ${"x".repeat(9000)}`, "large");
  new SqliteFieldSourceRecordRepo(slice.database, fieldSha256).insert(record);
  const input = nominated(base, [record]);
  const first = runConditionalFieldRecallWithReceipt(input).index;
  expect(first.entries).toHaveLength(1);
  expect(first.continuation).not.toBeNull();
  const next = runConditionalFieldRecallWithReceipt({ ...input, continuation: first.continuation }).index;
  expect(next.entries).toHaveLength(0);
});

it("retains live issued source surfaces beyond 32 pages and deletes only the evicted execution", () => {
  const index = { query_id: "eviction", snapshot_id: "snapshot", entries: [], continuation: null } as unknown as InformationIndex;
  for (let i = 0; i < 34; i++) commitIssuedDelivery({ query_key: i === 33 ? "other" : "eviction",
    request_digest: `eviction-${i}`, index, request: { continuation_id: `eviction-${i}` } as Continuation,
    previews: new Map([["key", "protected source bytes"]]), metadata: { key: {} } });
  expect(replayIssuedDelivery("eviction-0")?.index).toBe(index);
  expect(replayIssuedSurfaces("eviction-0")?.previews.get("key")).toBe("protected source bytes");
  evictIssuedDeliveries("eviction");
  for (let i = 0; i < 33; i++) expect(replayIssuedSurfaces(`eviction-${i}`)).toBeUndefined();
  expect(replayIssuedSurfaces("eviction-33")?.previews.get("key")).toBe("protected source bytes");
  evictIssuedDeliveries("other");
  expect(replayIssuedSurfaces("eviction-33")).toBeUndefined();
});


it("expires issued source surfaces and revokes their handles without a resume request", () => {
  vi.useFakeTimers();
  const removed = vi.fn();
  const unsubscribe = recallExecutionRetention.subscribe(removed);
  try {
    const index = { query_id: "expiry", snapshot_id: "snapshot", entries: [], continuation: null } as unknown as InformationIndex;
    const deliveryId = commitIssuedDelivery({ query_key: "expiry", request_digest: "expiry-page", index,
      deadline: Date.now() + 100, request: { continuation_id: "expiry-token" } as Continuation,
      previews: new Map([["key", "protected source bytes"]]), metadata: { key: {} } });
    expect(replayIssuedSurfaces("expiry-page")?.previews.get("key")).toBe("protected source bytes");
    vi.advanceTimersByTime(100);
    expect(removed).toHaveBeenCalledWith({ handles: [deliveryId, "expiry-token"], reason: "expired" });
    expect(replayIssuedDelivery("expiry-page")).toBeUndefined();
    expect(replayIssuedSurfaces("expiry-page")).toBeUndefined();
    expect(recallExecutionRetention.executionFor("expiry-token")).toBeUndefined();
  } finally {
    evictIssuedDeliveries("expiry");
    unsubscribe();
    vi.useRealTimers();
  }
});
