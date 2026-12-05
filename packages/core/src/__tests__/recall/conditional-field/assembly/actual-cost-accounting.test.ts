import { explicitRelationProposal, RELATION_QUERY } from "../reference/explicit-relation.fixture.js";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  CONDITIONAL_FIELD_SCHEMA_VERSION,
  MemoryDimension,
  type Continuation,
  type InformationIndex,
  type RequestBudget,
  type SourceEvidenceTarget
} from "@do-soul/alaya-protocol";
import type { StorageDatabase } from "@do-soul/alaya-storage";
import { hydrateUtf8Chunk } from "../../../../memory/evidence-create/source-utf8-hydrate.js";
import {
  captureIndexPreviews,
  runConditionalFieldRecallWithReceipt,
  toSourceObserverRow,
  type ObserverReaders
} from "../../../../recall/recall-service.js";
import { RSS_SAMPLE_METHOD, type RequestActualCost } from "../../../../recall/runtime/request-cost-ledger.js";
import { restoreField } from "../../../../recall/runtime/index-continuation.js";
import {
  FAR_FUTURE_EXPIRY,
  INTERPRETATION_CLOCK,
  LAST_WEEK_INSTANT,
  SNAPSHOT_ID,
  YESTERDAY_INSTANT,
  defaultBudget
} from "../reference/deployment.fixture.js";
import { MEM, WS, openSourceSlice } from "../vertical/source-slice.js";

const databases = new Set<StorageDatabase>();
afterEach(() => { for (const database of databases) database.close(); databases.clear(); });

const QUERY = RELATION_QUERY;
const CLOCK = "2026-09-07T00:00:00.000Z";
const DIGEST = `sha256:${"a".repeat(64)}`;
const OVERSIZED = `needle ${"汉".repeat(80)}`;

describe("conditional-field actual request cost", () => {
  it("aggregates exclusive native work, phase timing, and RSS without double-charging", async () => {
    const slice = await openSourceSlice((database) => databases.add(database));
    await plantHub(slice, 3);
    const executed = recall(readersFor(slice), defaultBudget({ page_budget: 8 }));
    const actual = requireActual(executed.execution_receipt.actual);
    expect(actual.native_visits).toBeGreaterThan(0);
    expect(actual.native_visits).toBeLessThan(executed.execution_receipt.requested_budget.work_units);
    expect(sumExclusive(actual, "native_visits")).toBe(actual.native_visits);
    expect(sumExclusive(actual, "native_bytes")).toBe(actual.native_bytes);
    expect(sumExclusive(actual, "charged_retained_bytes")).toBe(actual.charged_retained_bytes);
    for (const phase of Object.values(actual.phases)) {
      expect(phase.exclusive_ms).toBeLessThanOrEqual(phase.inclusive_ms + 1e-6);
    }
    expect(actual.phases.observe.inclusive_ms + 1e-6)
      .toBeGreaterThanOrEqual(actual.phases.seed.inclusive_ms + actual.phases.adjacency.inclusive_ms);
    expect(actual.rss.method).toBe(RSS_SAMPLE_METHOD);
    expect(actual.rss.start_bytes).toBeGreaterThan(0);
    expect(actual.rss.after_projection_bytes).toBeGreaterThan(0);
    expect(actual.rss.peak_bytes)
      .toBeGreaterThanOrEqual(Math.max(actual.rss.start_bytes, actual.rss.after_projection_bytes));
    expect(actual.retained_states_current).toBe(actual.phases.observe.state_creates);
    const previews = captureIndexPreviews(executed.index, readersFor(slice), WS);
    const previewBytes = [...new Set(previews.values())]
      .reduce((sum, preview) => sum + Buffer.byteLength(preview, "utf8"), 0);
    expect(previewBytes).toBeGreaterThan(0);
    expect(actual.retained_bytes_current).toBeGreaterThanOrEqual(previewBytes);
    expect(actual.phases.payload.charged_retained_bytes).toBeGreaterThan(0);
  });

  it.each([0, 1])("rejects an unserviceable %i-unit request without a replayable cursor", (work_units) => {
    const read = vi.fn(() => { throw new Error("unserviceable requests must not read"); });
    const encode = vi.fn(() => { throw new Error("unserviceable requests must not enter a codec"); });
    const transfer = vi.fn();
    let failure: unknown;
    try {
      runConditionalFieldRecallWithReceipt({ workspace_id: WS, query_text: QUERY, interpretation_proposal: explicitRelationProposal(QUERY),
        budget: defaultBudget({ work_units, finalization_reserve: 0, min_envelope: 0, page_budget: 1 }),
        result_kind_view: "memory_only", snapshot_id: SNAPSHOT_ID, interpretation_clock: CLOCK,
        as_of: CLOCK, expires_at: FAR_FUTURE_EXPIRY, authorized_scopes: null,
        readers: { lexical: read, snapshotPin: read }, encode_page: encode },
      { issue: "defer", capture_budget_work: transfer });
    } catch (error) { failure = error; }
    expect(failure).toMatchObject({ code: "CONFLICT", details: { outcome: "resource_exhausted", resource: "framing_work",
      execution_receipt: { requested_budget: { work_units }, actual: { native_visits: 0, native_rows: 0, native_bytes: 0,
        phases: { index: { budget_work: 0 } } } } } });
    expect(read).not.toHaveBeenCalled(); expect(encode).not.toHaveBeenCalled(); expect(transfer).not.toHaveBeenCalled();
    expect(JSON.stringify(failure)).not.toMatch(/continuation|delivery_id/u);
  });

  it("pays for useful empty SQLite progress at the same budget without closing a partial interpretation", async () => {
    const slice = await openSourceSlice((database) => databases.add(database));
    const readers = readersFor(slice);
    const budget = defaultBudget({ work_units: 48,
      finalization_reserve: 12, min_envelope: 1, page_budget: 1 });
    const executed = recall(readers, budget);
    expect(executed.index.entries).toEqual([]);
    expect(executed.index.continuation).not.toBeNull();
    expect(restoreField(executed.index.continuation)?.compiled_automaton).toBeDefined();
    expect(executed.execution_receipt.actual!.phases.index.budget_work).toBeGreaterThan(0);
    expect(executed.execution_receipt.actual!.native_visits).toBeGreaterThan(0);
    const pages = collect(readers, budget, 8, executed.index);
    expect(pages.every(page => page.entries.length === 0)).toBe(true);
    expect(pages.at(-1)!.continuation).toBeNull();
    expect(pages.at(-1)!.completeness.logical_index).toBe("open");
  });

  it("reports incurred cost when a tiny budget cannot compile the program before facet indexing", async () => {
    const slice = await openSourceSlice((database) => databases.add(database));
    await plantHub(slice, 24);
    const readers = readersFor(slice);
    const lexical = vi.fn(readers.lexical!);
    const tiny = defaultBudget({ work_units: 12, finalization_reserve: 4, min_envelope: 0, page_budget: 1 });
    expect(() => recall({ ...readers, lexical }, tiny)).toThrowError(expect.objectContaining({
      code: "CONFLICT", details: expect.objectContaining({ resource: "framing_work",
        execution_receipt: expect.objectContaining({ requested_budget: expect.objectContaining({ work_units: 12 }),
          actual: expect.objectContaining({ native_visits: 3, request_work_units_spent: 9 }) }) }) }));
    // Six reserved pin units and seven units of fitted framing leave exactly two
    // for the seven-unit program at this cap.
    expect(() => recall({ ...readers, lexical }, { ...tiny, work_units: 15 })).toThrowError(expect.objectContaining({
      code: "CONFLICT", details: expect.objectContaining({ resource: "observation_work", phase: "program_compile",
        required_work: 7, available_work: 2, execution_receipt: expect.objectContaining({
          requested_budget: expect.objectContaining({ work_units: 15 }), actual: expect.objectContaining({
            native_visits: 3, phases: expect.objectContaining({ index: expect.objectContaining({ budget_work: 7 }) })
          })
        }) }) }));
    expect(lexical).not.toHaveBeenCalled();
    const budget = defaultBudget({
      work_units: 400, finalization_reserve: 40, min_envelope: 1, page_budget: 4, memory_bytes: 500_000
    });
    const pages = collect(readers, budget, 40, recall(readers, budget).index);
    expect(pages.at(-1)!.continuation).toBeNull();
    expect(pages.at(-1)!.completeness).toMatchObject({ logical_index: "open", observed_coverage: "interrupted",
      transport: "open", payload: "open" });
    expect(restoreField(pages.at(-2)!.continuation)?.memory_exhausted).toBe(true);
    expect(pages.some(page => page.entries.length > 0)).toBe(true);
  });

  it("makes retained progress under a tiny serviceable budget then finishes on resume", async () => {
    const slice = await openSourceSlice((database) => databases.add(database));
    const ids = await plantHub(slice, 4);
    const tiny = defaultBudget({ work_units: 48, finalization_reserve: 12, min_envelope: 1, page_budget: 1 });
    const first = recall(readersFor(slice), tiny);
    expect(first.index.completeness.logical_index).not.toBe("complete");
    expect(first.index.continuation !== null || first.index.entries.length > 0).toBe(true);
    const pages = collect(
      readersFor(slice),
      defaultBudget({ work_units: 240, finalization_reserve: 40, min_envelope: 1, page_budget: 2 }),
      40,
      first.index
    );
    const delivered = new Set(pages.flatMap((page) => page.entries.map((entry) => entry.object_id ?? "")));
    expect(pages.at(-1)!.continuation).toBeNull();
    expect([...delivered].sort()).toEqual(expect.arrayContaining(ids.slice(1)));
  });

  it("resumes ordinary grounding across acknowledged pages without repeating its prefix", async () => {
    const slice = await openSourceSlice((database) => databases.add(database));
    const ids = await plantHub(slice, 5);
    const readers = readersFor(slice);
    const small = defaultBudget({ work_units: 165, finalization_reserve: 12,
      min_envelope: 1, page_budget: 1, memory_bytes: 10_000_000 });
    const ample = defaultBudget({ work_units: 600, finalization_reserve: 512,
      min_envelope: 1, page_budget: 8, memory_bytes: 10_000_000 });
    const baseline = collect(readers, ample, 30, recall(readers, ample).index);
    expect(baseline.at(-1)!.continuation).toBeNull();
    const expected = new Set(baseline.flatMap(page => page.entries.map(entry => entry.object_id)));
    expect(ids.slice(1).every(id => expected.has(id))).toBe(true);

    const pages: InformationIndex[] = [];
    const progress: number[] = [];
    const charges: number[] = [];
    const groundingCharges: number[] = [];
    const groundingInputs: (readonly unknown[])[] = [];
    const counts: number[][] = [];
    let continuation: Continuation | null = null;
    for (let attempt = 0; attempt < 80; attempt += 1) {
      const transferred: (number | undefined)[] = [];
      const executed = recall(readers, small, continuation, work => { transferred.push(work); });
      expect(transferred).toHaveLength(1);
      expect(transferred[0]).toBeGreaterThanOrEqual(0);
      expect(transferred[0]).toBeLessThanOrEqual(small.work_units);
      const page = executed.index;
      pages.push(page);
      const retained = restoreField(page.continuation);
      const work = retained?.grounding_progress?.completed_work;
      if (work !== undefined) {
        progress.push(work);
        const inputs = retained!.grounding_input_references;
        expect(inputs).toBeDefined();
        groundingInputs.push(inputs!);
        counts.push([retained!.seeds.length, retained!.transitions.length, retained!.derivations.length]);
      }
      const actual = requireActual(executed.execution_receipt.actual);
      charges.push(actual.phases.solve.relaxations);
      if (work !== undefined) groundingCharges.push(actual.phases.solve.relaxations);
      if (page.continuation === null) break;
      continuation = page.continuation;
    }
    expect(progress.length).toBeGreaterThan(2);
    expect(progress[0]).toBeGreaterThan(0);
    const stablePair = (index: number) => index > 0 && counts[index]![1] === ids.length - 1
      && groundingInputs[index]!.every((row, position) => row === groundingInputs[index - 1]![position]);
    expect(progress.some((value, index) => stablePair(index) && value > progress[index - 1]!),
      JSON.stringify({ progress, charges, counts, inputChanges: groundingInputs.map((inputs, index) =>
        inputs.map((row, position) => index > 0 && row !== groundingInputs[index - 1]![position])) })).toBe(true);
    expect(progress.every((value, index) => !stablePair(index)
      || value - progress[index - 1]! === groundingCharges[index]!),
    JSON.stringify({ progress, groundingCharges, counts })).toBe(true);
    expect(charges.some(value => value > 0)).toBe(true);
    expect(pages.at(-1)!.continuation).toBeNull();
    const delivered = new Set(pages.flatMap(page => page.entries.map(entry => entry.object_id)));
    expect(delivered).toEqual(expected);
    expect(ids.slice(1).every(id => delivered.has(id))).toBe(true);

    const prior = recall(readers, small);
    expect(prior.index.continuation).not.toBeNull();
    const newSpoke = mem(206);
    await slice.writeMemory(newSpoke, "additional hub spoke", MemoryDimension.FACT);
    await admit(slice, 206, ids[0]!, newSpoke);
    const changed = recall(readers, small, prior.index.continuation);
    expect(changed.index.completeness.logical_index).toBe("invalidated");
    expect(changed.index.entries).toEqual([]);
    const revised = collect(readers, ample, 30, recall(readers, ample).index);
    expect(revised.at(-1)!.continuation).toBeNull();
    expect(revised.flatMap(page => page.entries.map(entry => entry.object_id))).toContain(newSpoke);
  });

  it("delivers a hub and SCC from real SQLite without spinning", async () => {
    const slice = await openSourceSlice((database) => databases.add(database));
    const hub = await plantHub(slice, 3);
    const scc = await plantScc(slice);
    const budget = defaultBudget({ page_budget: 4, work_units: 240, finalization_reserve: 40, min_envelope: 1 });
    const first = recall(readersFor(slice), budget);
    const pages = collect(readersFor(slice), budget, 50, first.index);
    const ids = new Set(pages.flatMap((page) => page.entries.map((entry) => entry.object_id ?? "")));
    for (const id of [...hub.slice(1), scc[1]!]) expect(ids.has(id), id).toBe(true);
    expect(pages.length).toBeLessThan(50);
    expect(pages.at(-1)!.continuation).toBeNull();
  });

  it("delivers one diamond product without paying path-count work", async () => {
    const slice = await openSourceSlice((database) => databases.add(database));
    await plantDeploymentDiamond(slice);
    const budget = defaultBudget({ page_budget: 8, work_units: 10_000, finalization_reserve: 512 });
    const first = runConditionalFieldRecallWithReceipt({
      workspace_id: WS,
      query_text: "yesterday failed deployment",
      interpretation_proposal: deploymentProposal("yesterday failed deployment"),
      budget,
      result_kind_view: "memory_only",
      snapshot_id: SNAPSHOT_ID,
      interpretation_clock: INTERPRETATION_CLOCK,
      as_of: INTERPRETATION_CLOCK,
      expires_at: FAR_FUTURE_EXPIRY,
      readers: readersFor(slice),
      authorized_scopes: null
    });
    const pages = collect(readersFor(slice), budget, 20, first.index, "yesterday failed deployment", INTERPRETATION_CLOCK,
      deploymentProposal("yesterday failed deployment"));
    const hits = pages.flatMap((page) => page.entries.filter((entry) => entry.object_id === MEM.c));
    expect(new Set(hits.map((entry) => entry.object_id)).size).toBe(1);
    expect(hits[0]?.association_milligrades).toBe(1000);
    const actual = requireActual(first.execution_receipt.actual);
    expect(actual.phases.observe.relaxations).toBeLessThan(128);
    expect(actual.phases.solve.relaxations).toBeLessThan(128);
    expect(actual.native_visits).toBeLessThan(256);
  });

  it("omits an oversized UTF-8 source chunk and resumes the next offset", () => {
    const firstChunk = hydrateUtf8Chunk(OVERSIZED, { offset: 0, byteLimit: 32 });
    expect(firstChunk.status).toBe("chunk");
    if (firstChunk.status !== "chunk") return;
    const target: SourceEvidenceTarget = {
      kind: "source_evidence",
      workspace_id: "workspace",
      root_kind: "source_record",
      root_id: "rec-1",
      source_version: "v1",
      content_digest: DIGEST,
      evidence_object_id: null
    };
    const calls: Array<Readonly<{ offset?: number; byteLimit?: number }>> = [];
    const first = runConditionalFieldRecallWithReceipt({
      workspace_id: "workspace",
      query_text: "needle",
      budget: defaultBudget({ page_budget: 4 }),
      snapshot_id: SNAPSHOT_ID,
      interpretation_clock: INTERPRETATION_CLOCK,
      as_of: INTERPRETATION_CLOCK,
      expires_at: FAR_FUTURE_EXPIRY,
      result_kind_view: "source_only",
      readers: sourceReaders(calls, false),
      authorized_scopes: null
    });
    const source = first.index.entries.find((entry) => entry.target.kind === "source_evidence");
    expect(source?.target.kind).toBe("source_evidence");
    if (source?.target.kind !== "source_evidence") return;
    expect(["omitted", "partial", "open"]).toContain(first.index.completeness.payload);
    expect(JSON.stringify(captureIndexPreviews(first.index, {}, "workspace"))).not.toContain("汉".repeat(40));
    const startOffset = source.target.span?.content_end ?? firstChunk.end_offset;
    calls.length = 0;
    const resumed = runConditionalFieldRecallWithReceipt({
      continuation: first.index.continuation,
      workspace_id: "workspace",
      query_text: "needle",
      budget: defaultBudget({ page_budget: 4 }),
      snapshot_id: SNAPSHOT_ID,
      interpretation_clock: INTERPRETATION_CLOCK,
      as_of: INTERPRETATION_CLOCK,
      expires_at: FAR_FUTURE_EXPIRY,
      result_kind_view: "source_only",
      payload_continuation: {
        schema_version: CONDITIONAL_FIELD_SCHEMA_VERSION,
        purpose: "payload_expansion",
        target,
        start_offset: startOffset,
        byte_budget: 32
      },
      readers: sourceReaders(calls, true),
      authorized_scopes: null
    });
    expect(calls.some((call) => call.offset === startOffset)).toBe(true);
    const actual = requireActual(resumed.execution_receipt.actual);
    expect(actual.phases.payload.native_bytes).toBeGreaterThan(0);
    expect(actual.native_bytes).toBeGreaterThanOrEqual(actual.phases.payload.native_bytes);
  });

  it("charges solver and identity creates only for this request on a projection resume", async () => {
    const slice = await openSourceSlice((database) => databases.add(database));
    await plantHub(slice, 8);
    const budget = defaultBudget({ page_budget: 1, work_units: 10_000, finalization_reserve: 512 });
    const first = recall(readersFor(slice), budget);
    expect(first.index.continuation).not.toBeNull();
    const firstActual = requireActual(first.execution_receipt.actual);
    expect(firstActual.phases.observe.relaxations).toBeGreaterThan(0);
    expect(firstActual.phases.observe.state_creates).toBeGreaterThan(0);
    expect(firstActual.retained_states_current).toBe(firstActual.phases.observe.state_creates);
    const second = recall(readersFor(slice), budget, first.index.continuation);
    const secondActual = requireActual(second.execution_receipt.actual);
    expect(secondActual.phases.observe.relaxations).toBe(0);
    expect(secondActual.phases.observe.state_creates).toBe(0);
    expect(secondActual.phases.observe.charged_retained_bytes).toBe(0);
    expect(secondActual.retained_states_current).toBe(firstActual.retained_states_current);
    expect(secondActual.retained_states_current).toBeGreaterThan(secondActual.phases.observe.state_creates);
  });

  it("charges a fresh observation owner after the as-of changes on a continuation", async () => {
    const slice = await openSourceSlice((database) => databases.add(database));
    await plantHub(slice, 8);
    const budget = defaultBudget({ page_budget: 1, work_units: 10_000, finalization_reserve: 512 });
    const request = { workspace_id: WS, query_text: QUERY, interpretation_proposal: explicitRelationProposal(QUERY), budget, result_kind_view: "memory_only" as const,
      snapshot_id: SNAPSHOT_ID, interpretation_clock: CLOCK, as_of: CLOCK,
      expires_at: FAR_FUTURE_EXPIRY, authorized_scopes: null };
    const first = runConditionalFieldRecallWithReceipt({ ...request, readers: readersFor(slice) });
    expect(first.index.continuation).not.toBeNull();
    const changedAsOf = "2026-09-08T00:00:00.000Z";
    const continued = runConditionalFieldRecallWithReceipt({ ...request, as_of: changedAsOf,
      continuation: first.index.continuation, readers: readersFor(slice) });
    const fresh = runConditionalFieldRecallWithReceipt({ ...request, as_of: changedAsOf,
      readers: readersFor(slice) });
    expect(continued.index.completeness.logical_index).not.toBe("invalidated");
    const continuedObserve = requireActual(continued.execution_receipt.actual).phases.observe;
    const freshObserve = requireActual(fresh.execution_receipt.actual).phases.observe;
    expect(continuedObserve.charged_retained_bytes).toBe(freshObserve.charged_retained_bytes);
    expect(continuedObserve.relaxations).toBe(freshObserve.relaxations);
    expect(continuedObserve.state_creates).toBe(freshObserve.state_creates);
    expect(continuedObserve.charged_retained_bytes).toBeGreaterThan(0);
  });

  it("does not bill remaining join units as performed adjacency joins", async () => {
    const slice = await openSourceSlice((database) => databases.add(database));
    await plantHub(slice, 24);
    const tiny = defaultBudget({ work_units: 48, finalization_reserve: 12, min_envelope: 1, page_budget: 1 });
    const first = recall(readersFor(slice), tiny);
    const firstActual = requireActual(first.execution_receipt.actual);
    expect(first.index.continuation).not.toBeNull();
    const joinPhases = Object.entries(firstActual.phases)
      .filter(([phase]) => phase !== "adjacency")
      .reduce((sum, [, phase]) => sum + phase.joins, 0);
    // Two states, one edge, two closure entries and two index visits precede adjacency work.
    expect(firstActual.phases.observe.joins).toBe(7);
    expect(joinPhases).toBe(7);
    if (firstActual.phases.observe.pending_work > 0) {
      expect(firstActual.phases.adjacency.joins).not.toBe(firstActual.phases.observe.pending_work);
    }
    const second = recall(readersFor(slice), tiny, first.index.continuation);
    const secondActual = requireActual(second.execution_receipt.actual);
    expect(secondActual.phases.adjacency.joins).toBeGreaterThanOrEqual(0);
    const laterJoins = Object.entries(secondActual.phases)
      .filter(([phase]) => phase !== "adjacency")
      .reduce((sum, [, phase]) => sum + phase.joins, 0);
    expect(laterJoins).toBe(0);
  });

  it("does not re-charge the original solve on an exact retry", async () => {
    const slice = await openSourceSlice((database) => databases.add(database));
    await plantHub(slice, 6);
    const budget = defaultBudget({ page_budget: 1, work_units: 10_000, finalization_reserve: 512 });
    const first = recall(readersFor(slice), budget);
    expect(first.index.continuation).not.toBeNull();
    const second = recall(readersFor(slice), budget, first.index.continuation);
    expect(second.index.page_purpose).not.toBe("retry");
    const retry = recall(readersFor(slice), budget, first.index.continuation);
    expect(retry.index.page_purpose).toBe("retry");
    const retryActual = requireActual(retry.execution_receipt.actual);
    expect(retryActual.phases.observe.relaxations).toBe(0);
    expect(retryActual.phases.observe.state_creates).toBe(0);
    expect(retryActual.phases.solve.relaxations).toBe(0);
    expect(retryActual.phases.payload.charged_retained_bytes).toBe(0);
  });

  it("keeps a payload expansion page's solver and identity deltas at 0 when resuming", () => {
    const firstChunk = hydrateUtf8Chunk(OVERSIZED, { offset: 0, byteLimit: 32 });
    expect(firstChunk.status).toBe("chunk");
    if (firstChunk.status !== "chunk") return;
    const target: SourceEvidenceTarget = {
      kind: "source_evidence",
      workspace_id: "workspace",
      root_kind: "source_record",
      root_id: "rec-1",
      source_version: "v1",
      content_digest: DIGEST,
      evidence_object_id: null
    };
    const first = runConditionalFieldRecallWithReceipt({
      workspace_id: "workspace",
      query_text: "needle",
      budget: defaultBudget({ page_budget: 4 }),
      snapshot_id: SNAPSHOT_ID,
      interpretation_clock: INTERPRETATION_CLOCK,
      as_of: INTERPRETATION_CLOCK,
      expires_at: FAR_FUTURE_EXPIRY,
      result_kind_view: "source_only",
      readers: sourceReaders([], false),
      authorized_scopes: null
    });
    const firstActual = requireActual(first.execution_receipt.actual);
    expect(firstActual.native_visits).toBeGreaterThan(0);
    expect(firstActual.phases.payload.native_bytes).toBeGreaterThan(0);
    const source = first.index.entries.find((entry) => entry.target.kind === "source_evidence");
    expect(source?.target.kind).toBe("source_evidence");
    if (source?.target.kind !== "source_evidence") return;
    expect(first.index.continuation).not.toBeNull();
    const startOffset = source.target.span?.content_end ?? firstChunk.end_offset;
    const resumed = runConditionalFieldRecallWithReceipt({
      workspace_id: "workspace",
      query_text: "needle",
      budget: defaultBudget({ page_budget: 4 }),
      snapshot_id: SNAPSHOT_ID,
      interpretation_clock: INTERPRETATION_CLOCK,
      as_of: INTERPRETATION_CLOCK,
      expires_at: FAR_FUTURE_EXPIRY,
      result_kind_view: "source_only",
      continuation: first.index.continuation,
      payload_continuation: {
        schema_version: CONDITIONAL_FIELD_SCHEMA_VERSION,
        purpose: "payload_expansion",
        target,
        start_offset: startOffset,
        byte_budget: 32
      },
      readers: sourceReaders([], true),
      authorized_scopes: null
    });
    const actual = requireActual(resumed.execution_receipt.actual);
    expect(actual.phases.observe.relaxations).toBe(0);
    expect(actual.phases.observe.state_creates).toBe(0);
    if (actual.retained_states_current > 0) {
      expect(actual.phases.observe.state_creates).not.toBe(actual.retained_states_current);
    }
  });
});

import { deploymentProposal } from "../reference/deployment-proposal.fixture.js";

function recall(readers: ObserverReaders, budget: RequestBudget, continuation: Continuation | null = null,
  captureBudgetWork?: (work: number | undefined) => void) {
  return runConditionalFieldRecallWithReceipt({
    workspace_id: WS,
    query_text: QUERY, interpretation_proposal: explicitRelationProposal(QUERY),
    budget,
    result_kind_view: "memory_only",
    snapshot_id: SNAPSHOT_ID,
    interpretation_clock: CLOCK,
    as_of: CLOCK,
    expires_at: FAR_FUTURE_EXPIRY,
    readers,
    continuation,
    authorized_scopes: null
  }, captureBudgetWork === undefined ? undefined : { capture_budget_work: captureBudgetWork });
}

function collect(
  readers: ObserverReaders,
  budget: RequestBudget,
  maximum: number,
  first: InformationIndex,
  query = QUERY,
  clock = CLOCK,
  proposal?: ReturnType<typeof deploymentProposal>
): InformationIndex[] {
  const pages = [first];
  let continuation = first.continuation;
  for (let attempt = 0; attempt < maximum && continuation !== null; attempt += 1) {
    const next = runConditionalFieldRecallWithReceipt({
      workspace_id: WS,
      query_text: query,
      ...(proposal === undefined && query !== QUERY ? {} : { interpretation_proposal: proposal ?? explicitRelationProposal(query) }),
      budget,
      result_kind_view: "memory_only",
      snapshot_id: SNAPSHOT_ID,
      interpretation_clock: clock,
      as_of: clock,
      expires_at: FAR_FUTURE_EXPIRY,
      readers,
      continuation,
      authorized_scopes: null
    });
    pages.push(next.index);
    continuation = next.index.continuation;
  }
  return pages;
}

function readersFor(slice: Awaited<ReturnType<typeof openSourceSlice>>): ObserverReaders {
  const kindsSql = slice.database.connection.prepare(
    `SELECT DISTINCT relation_kind AS kind FROM relation_assertions
     WHERE workspace_id = ?
       AND (? IS NULL OR lower(json_extract(anchors_json, '$.source_anchor.object_id')) = ?)`
  );
  return {
    lexical: (input) => slice.memoryReader.lexical(
      input.workspaceId, input.query, input.limit, input.nativeLimit, input.afterObjectId
    ),
    source: (input) => {
      const page = slice.memoryReader.source(input.workspaceId, input.objectId);
      return { ...page, row: page.row === null ? null : toSourceObserverRow(page.row) };
    },
    relation: (input) => slice.relationReader.read(
      input.workspaceId, input.subject, input.predicate, input.limit, input.nativeLimit,
      input.afterAssertionId
    ),
    relationKinds: (input) => {
      const subject = input.subject === null ? null : input.subject.toLowerCase();
      return (kindsSql.all(input.workspaceId, subject, subject) as { readonly kind: string }[])
        .map((row) => row.kind);
    },
    snapshotPin: (workspaceId) => slice.indexProjection.observablePin(workspaceId)
  };
}

function sourceReaders(
  calls: Array<Readonly<{ offset?: number; byteLimit?: number }>>,
  continued: boolean
): ObserverReaders {
  return {
    sourceRoots: () => ({
      rows: [{
        kind: "source_record" as const,
        workspace_id: "workspace",
        root_id: "rec-1",
        revision: "v1",
        digest: DIGEST,
        evidence_object_id: null,
        content: OVERSIZED,
        content_complete: false
      }],
      nativeVisits: 1,
      nativeBytes: 40,
      rowsRead: 1,
      bytesRead: 40,
      truncated: false
    }),
    sourceRoot: (input) => {
      const byteLimit = Math.min(input.byteLimit ?? 32, 32);
      calls.push({ offset: input.offset, byteLimit });
      const chunk = hydrateUtf8Chunk(OVERSIZED, {
        offset: input.offset ?? 0,
        byteLimit
      });
      if (chunk.status !== "chunk") {
        return { row: null, rowsRead: 0, bytesRead: 0, unavailable: true };
      }
      return {
        row: {
          kind: "source_record" as const,
          workspace_id: "workspace",
          root_id: "rec-1",
          revision: "v1",
          digest: DIGEST,
          evidence_object_id: null,
          content: chunk.text,
          content_complete: chunk.complete
        },
        rowsRead: 1,
        bytesRead: Buffer.byteLength(chunk.text, "utf8"),
        nativeWork: 5,
        unavailable: false,
        ...(chunk.complete || continued ? {} : { resourceLimited: true })
      };
    }
  };
}

async function plantHub(slice: Awaited<ReturnType<typeof openSourceSlice>>, spokes: number): Promise<string[]> {
  const hub = mem(200);
  await slice.writeMemory(hub, QUERY, MemoryDimension.FACT);
  const ids = [hub];
  for (let index = 1; index <= spokes; index += 1) {
    const id = mem(200 + index);
    ids.push(id);
    await slice.writeMemory(id, `hub spoke ${index}`, MemoryDimension.FACT);
    await admit(slice, 200 + index, hub, id);
  }
  return ids;
}

async function plantDeploymentDiamond(slice: Awaited<ReturnType<typeof openSourceSlice>>): Promise<void> {
  await slice.writeMemory(MEM.r, "yesterday failed deployment of checkout", MemoryDimension.EPISODE);
  await slice.writeMemory(MEM.l, "deployment log for yesterday checkout failure", MemoryDimension.EPISODE);
  await slice.writeMemory(MEM.c, "last-week configuration change for checkout", MemoryDimension.FACT);
  stampObservedAt(slice, MEM.r, YESTERDAY_INSTANT);
  stampObservedAt(slice, MEM.l, YESTERDAY_INSTANT);
  stampObservedAt(slice, MEM.c, LAST_WEEK_INSTANT);
  const open = { kind: "open" as const, valid_from: "2026-01-01T00:00:00.000Z" };
  const edges = [
    [301, MEM.r, MEM.l, "observed_log"],
    [302, MEM.l, MEM.c, "config_via_log"],
    [303, MEM.r, MEM.c, "config_direct"],
    [304, MEM.r, MEM.l, "failed_deployment"],
    [305, MEM.l, MEM.c, "associated_config"],
    [306, MEM.r, MEM.c, "associated_config"]
  ] as const;
  for (const [n, sourceId, targetId, relationKind] of edges) {
    await slice.admitRelation({
      evidenceId: ev(n),
      assertionId: `diamond-${n}`,
      sourceId,
      targetId,
      resultObjectId: targetId,
      relationKind,
      validity: open,
      gist: relationKind
    });
  }
}

function stampObservedAt(
  slice: Awaited<ReturnType<typeof openSourceSlice>>,
  objectId: string,
  instant: string
): void {
  slice.database.connection.prepare(
    "UPDATE memory_entries SET event_time_start = ?, updated_at = ? WHERE object_id = ?"
  ).run(instant, instant, objectId);
}

async function plantScc(slice: Awaited<ReturnType<typeof openSourceSlice>>): Promise<string[]> {
  const a = mem(400);
  const b = mem(401);
  const c = mem(402);
  await slice.writeMemory(a, QUERY, MemoryDimension.FACT);
  await slice.writeMemory(b, "scc b", MemoryDimension.FACT);
  await slice.writeMemory(c, "scc c", MemoryDimension.FACT);
  await admit(slice, 401, a, b);
  await admit(slice, 402, b, c);
  await admit(slice, 403, c, a);
  return [a, b, c];
}

async function admit(
  slice: Awaited<ReturnType<typeof openSourceSlice>>,
  n: number,
  sourceId: string,
  targetId: string
): Promise<void> {
  await slice.admitRelation({
    evidenceId: ev(n),
    assertionId: `observation-${n}`,
    sourceId,
    targetId,
    resultObjectId: targetId,
    relationKind: "observed_log",
    validity: { kind: "open", valid_from: "2026-01-01T00:00:00.000Z" },
    gist: "stored observation proof"
  });
}

function mem(n: number): string {
  return `aaaaaaaa-aaaa-4aaa-8aaa-${String(n).padStart(12, "0")}`;
}

function ev(n: number): string {
  return `bbbbbbbb-bbbb-4bbb-8bbb-${String(n).padStart(12, "0")}`;
}

function requireActual(actual: RequestActualCost | undefined): RequestActualCost {
  expect(actual).toBeDefined();
  return actual!;
}

function sumExclusive(actual: RequestActualCost, key: "native_visits" | "native_bytes" | "charged_retained_bytes"): number {
  return Object.values(actual.phases).reduce((sum, phase) => sum + phase[key], 0);
}
