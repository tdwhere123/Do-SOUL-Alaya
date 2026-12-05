import { explicitRelationProposal, RELATION_QUERY } from "../reference/explicit-relation.fixture.js";
import { afterEach, describe, expect, it, vi } from "vitest";
import { canonicalProductIdentityOfEntry, MemoryDimension, type InformationIndex, type RequestBudget } from "@do-soul/alaya-protocol";
import type { StorageDatabase } from "@do-soul/alaya-storage";
import { runConditionalFieldRecall, runConditionalFieldRecallWithReceipt, captureIndexPreviews } from "../../../../recall/runtime/recall-service-runner.js";
import { toSourceObserverRow, type ObserverReaders } from "../../../../recall/conditional-field/observers/observe.js";
import { defaultBudget, INTERPRETATION_CLOCK, SNAPSHOT_ID } from "../reference/deployment.fixture.js";
import { openSourceSlice, WS } from "../vertical/source-slice.js";
import { indexEntryRevision } from "../../../../recall/conditional-field/index/project-accepting-index.js";
import { traceDerivationForest } from "../../../../recall/conditional-field/engine/derivation-provenance.js";
import { restoreField } from "../../../../recall/runtime/index-continuation.js";

const databases = new Set<StorageDatabase>();
afterEach(() => { for (const database of databases) database.close(); databases.clear(); });

describe("native lexical delivery at corpus scale", () => {
  it("recovers the first memory-blocked continuation under a larger budget and replays consumed tokens", async () => {
    const slice = await openSourceSlice((database) => databases.add(database));
    const expected = Array.from({ length: 48 }, (_, index) =>
      `aaaaaaaa-aaaa-4aaa-8aaa-${String(60_000 + index).padStart(12, "0")}`);
    for (const id of expected) await slice.writeMemory(id, "graduation degree", MemoryDimension.FACT);
    const readers = readersFor(slice, []);
    const run = (budget: RequestBudget, continuation: InformationIndex["continuation"] = null) =>
      runConditionalFieldRecall({ workspace_id: WS, query_text: "graduation degree", budget,
        result_kind_view: "memory_only", snapshot_id: SNAPSHOT_ID, interpretation_clock: INTERPRETATION_CLOCK,
        as_of: INTERPRETATION_CLOCK, expires_at: "2099-01-01T00:00:00.000Z", readers, continuation,
        authorized_scopes: null });
    const small = defaultBudget({ page_budget: 5, memory_bytes: 250_000 });
    let page = run(small);
    const ids = page.entries.map((entry) => entry.object_id);
    for (let attempt = 0; attempt < 40 && !restoreField(page.continuation)?.memory_exhausted; attempt += 1) {
      expect(page.continuation).not.toBeNull();
      page = run(small, page.continuation);
      ids.push(...page.entries.map((entry) => entry.object_id));
    }
    const blocked = page.continuation;
    expect(blocked).not.toBeNull();
    expect(restoreField(blocked)?.memory_exhausted).toBe(true);
    const large = { ...small, memory_bytes: 10_000_000 };
    const recovered = run(large, blocked);
    expect(run(large, blocked)).toEqual({ ...recovered, page_purpose: "retry" });
    expect(() => run(small, blocked)).toThrowError(expect.objectContaining({ code: "CONFLICT",
      details: expect.objectContaining({ outcome: "resource_exhausted", resource: "framing_memory" }) }));
    expect(run(large, blocked)).toEqual({ ...recovered, page_purpose: "retry" });
    page = recovered;
    ids.push(...page.entries.map((entry) => entry.object_id));
    for (let attempt = 0; attempt < 40 && page.continuation !== null; attempt += 1) {
      page = run(large, page.continuation);
      ids.push(...page.entries.map((entry) => entry.object_id));
    }
    expect(page.continuation).toBeNull();
    expect(page.completeness.logical_index).toBe("complete");
    expect(ids).toEqual(expected);
    expect(new Set(ids).size).toBe(expected.length);
  });

  it.each([0, 1])("terminates an unserviceable %i-unit request without a replayable no-progress cursor", (work_units) => {
    const read = vi.fn(() => { throw new Error("An unserviceable action must not read"); });
    let failure: unknown;
    try {
      collectPages({ lexical: read, snapshotPin: read }, defaultBudget({ work_units, finalization_reserve: 0,
        min_envelope: 0, page_budget: 1 }), 2);
    } catch (error) { failure = error; }
    expect(failure).toMatchObject({ code: "CONFLICT", details: { outcome: "resource_exhausted", resource: "framing_work",
      execution_receipt: { requested_budget: { work_units }, actual: { native_visits: 0, native_rows: 0, native_bytes: 0 } } } });
    expect(read).not.toHaveBeenCalled();
    expect(JSON.stringify(failure)).not.toMatch(/continuation|delivery_id/u);
  });

  it("delivers and exhausts 180 grounded matches in a thousand-source corpus with the default reserve", async () => {
    const slice = await openSourceSlice((database) => databases.add(database));
    const expected: string[] = [];
    for (let index = 0; index < 1_024; index += 1) {
      const id = `aaaaaaaa-aaaa-4aaa-8aaa-${String(10_000 + index).padStart(12, "0")}`;
      if (index < 180) expected.push(id);
      await slice.writeMemory(id, index < 180 ? `graduation degree record ${index}` : `unrelated bicycle trip ${index}`, MemoryDimension.FACT);
    }
    const limits: number[] = [];
    const readers = readersFor(slice, limits);
    const budget = defaultBudget({ page_budget: 5, memory_bytes: 10_000_000 });
    const pages = collectPages(readers, budget, 50);
    expect(pages[0]!.entries).toHaveLength(5);
    expect(pages.flatMap((page) => page.entries.map((entry) => (entry.object_id ?? "")))).toEqual(expected);
    expect(pages.at(-1)!.continuation).toBeNull();
    expect(limits.some((limit) => limit > 1)).toBe(true);
    expect(limits.length).toBeLessThan(20);
    for (const page of pages) {
      expect(page.completeness.interpretation_coverage).toBe("open");
      expect(page.completeness.payload).not.toBe("omitted");
      const previews = captureIndexPreviews(page, readers, WS);
      for (const entry of page.entries) {
        expect(entry.claim).toBe("unknown");
        expect(entry.explanation_ids.length).toBeGreaterThan(0);
        expect(previews.get((entry.object_id ?? ""))).toContain("graduation degree");
        expect(page.explanations?.some((root) => root.kind === "leaf" && root.observation_ids.includes((entry.object_id ?? "")))).toBe(true);
      }
    }
  }, 30_000);

  it("advances retained grounding and delivery across small work allowances", async () => {
    const slice = await openSourceSlice((database) => databases.add(database));
    const expected: string[] = [];
    for (let index = 0; index < 48; index += 1) {
      const id = `aaaaaaaa-aaaa-4aaa-8aaa-${String(20_000 + index).padStart(12, "0")}`;
      expected.push(id);
      await slice.writeMemory(id, `graduation degree record ${index}`, MemoryDimension.FACT);
    }
    const pages = collectPages(readersFor(slice, []), defaultBudget({ memory_bytes: 10_000_000, work_units: 120, finalization_reserve: 30,
      min_envelope: 1, page_budget: 3 }), 100);
    expect(pages.at(-1)!.continuation, JSON.stringify(pages.map((page) => [page.entries.length, page.continuation?.cursor, page.completeness]))).toBeNull();
    expect(pages.flatMap((page) => page.entries.map((entry) => (entry.object_id ?? "")))).toEqual(expected);
    const cursors = pages.flatMap((page) => page.continuation === null ? [] : [page.continuation.cursor]);
    expect(new Set(cursors).size).toBe(cursors.length);
    expect(cursors).not.toContain("p0g0");
  });

  it.each(["reverse", "interleaved"].flatMap((order) => [
    { order, count: 48, work: 120, reserve: 30, partial: false },
    { order, count: 96, work: 240, reserve: 160, partial: true }
  ]))("delivers $count products once in $order UUID order with unchanged allowance", async ({ order, count, work, reserve, partial }) => {
    const slice = await openSourceSlice((database) => databases.add(database));
    const numbers = Array.from({ length: count }, (_, index) => order === "reverse" ? count - 1 - index
      : index % 2 === 0 ? count - 1 - index / 2 : (index - 1) / 2);
    const ids = numbers.map((number) => `aaaaaaaa-aaaa-4aaa-8aaa-${String(40_000 + number).padStart(12, "0")}`);
    for (const id of ids) await slice.writeMemory(id, "graduation degree", MemoryDimension.FACT);
    const pages = collectPages(readersFor(slice, []), defaultBudget({ memory_bytes: 10_000_000, work_units: work,
      finalization_reserve: reserve, min_envelope: 1, page_budget: 3 }), 100);
    const delivered = pages.flatMap((page) => page.entries.map((entry) => (entry.object_id ?? "")));
    expect(pages.at(-1)!.continuation).toBeNull();
    expect(delivered, JSON.stringify(pages.map((page) => [page.entries.length, page.continuation?.cursor, page.completeness]))).toHaveLength(ids.length);
    expect([...delivered].sort()).toEqual([...ids].sort());
    expect(new Set(delivered).size).toBe(ids.length);
    if (partial) expect(pages.some((page) => page.entries.length > 0 && page.completeness.observed_coverage === "interrupted"),
      JSON.stringify(pages.map((page) => [page.entries.length, page.completeness]))).toBe(true);
  });

  it("retains delivered identities when later relation pages discover earlier-sorting targets", async () => {
    const slice = await openSourceSlice((database) => databases.add(database));
    const seed = "ffffffff-ffff-4fff-8fff-000000000001";
    const query = RELATION_QUERY;
    await slice.writeMemory(seed, query, MemoryDimension.FACT);
    const ids: string[] = [];
    for (let index = 0; index < 12; index += 1) {
      const id = `aaaaaaaa-aaaa-4aaa-8aaa-${String(50_011 - index).padStart(12, "0")}`;
      ids.push(id);
      await slice.writeMemory(id, `target record ${index}`, MemoryDimension.FACT);
      await slice.admitRelation({ evidenceId: `bbbbbbbb-bbbb-4bbb-8bbb-${String(50_000 + index).padStart(12, "0")}`,
        assertionId: `observation-${String(index).padStart(3, "0")}`, sourceId: seed, targetId: id, resultObjectId: id,
        relationKind: "observed_log", validity: { kind: "open", valid_from: "2026-01-01T00:00:00.000Z" }, gist: "stored observation proof" });
    }
    const readers: ObserverReaders = { ...readersFor(slice, []), relation: (input) => slice.relationReader.read(
      input.workspaceId, input.subject, input.predicate, input.limit, input.nativeLimit, input.afterAssertionId, input.asOf) };
    const pages = collectPages(readers, defaultBudget({ work_units: 120, finalization_reserve: 60,
      min_envelope: 1, page_budget: 2 }), 100, query, "2026-09-07T00:00:00.000Z");
    const delivered = pages.flatMap((page) => page.entries.map((entry) => (entry.object_id ?? "")));
    expect(pages.at(-1)!.continuation).toBeNull();
    expect([...new Set(delivered)].sort()).toEqual([...ids].sort());
    const revisions = pages.flatMap((page) => page.entries.map(indexEntryRevision));
    expect(new Set(revisions).size).toBe(revisions.length);
    for (const page of pages) expect(new Set(page.entries.map((entry) => (entry.object_id ?? ""))).size).toBe(page.entries.length);
    // Each target has one distinct relation proof. Later, earlier-sorting
    // discoveries must leave the earlier identities and their proofs intact.
    expect(delivered[0]! > delivered.at(-1)!).toBe(true);
    expect(pages.flatMap(page => page.product_updates ?? [])).toEqual([]);
    expect(pages.flatMap(page => page.entries).every(entry => entry.explanation_ids.length > 0)).toBe(true);
    expect(delivered.length).toBe(new Set(delivered).size);
    const latest = new Map(pages.flatMap((page) => page.entries.map((entry) => [(entry.object_id ?? ""), canonicalProductIdentityOfEntry(entry)] as const)));
    const complete = collectPages(readers, defaultBudget({ work_units: 10_000, finalization_reserve: 1_000,
      memory_bytes: 10_000_000, page_budget: 100 }), 10, query, "2026-09-07T00:00:00.000Z");
    expect(complete.at(-1)!.continuation).toBeNull();
    for (const entry of complete.flatMap((page) => page.entries)) {
      expect(latest.get((entry.object_id ?? ""))).toBe(canonicalProductIdentityOfEntry(entry));
    }
    expect(new Set(delivered).size).toBe(ids.length);
    expect(pages.some((page) => page.entries.length > 0 && page.completeness.observed_coverage === "interrupted")).toBe(true);
  });

  it.each(["forward", "reverse"])("delivers grounded partial seeds under default memory with %s UUID arrival", async (order) => {
    const slice = await openSourceSlice((database) => databases.add(database));
    for (let index = 0; index < 1_024; index += 1) {
      const id = `aaaaaaaa-aaaa-4aaa-8aaa-${String(30_000 + (order === "forward" ? index : 1_023 - index)).padStart(12, "0")}`;
      await slice.writeMemory(id, `graduation degree record ${index}`, MemoryDimension.FACT);
    }
    const pages = collectPages(readersFor(slice, []), defaultBudget({ page_budget: 5 }), 250);
    const delivered = pages.flatMap((page) => page.entries);
    expect(delivered.length).toBeGreaterThan(0);
    expect(delivered.length, JSON.stringify(pages.slice(-3).map((page) => [page.entries.map((entry) => (entry.object_id ?? "")), page.continuation?.cursor, page.completeness]))).toBeLessThan(1_024);
    expect(new Set(delivered.map((entry) => (entry.object_id ?? ""))).size).toBe(delivered.length);
    expect(pages.at(-1)!.continuation).toBeNull();
    expect(pages.at(-1)!.completeness.logical_index).not.toBe("complete");
    const forest = new Map(pages.flatMap((page) => (page.explanations ?? []).map((node) => [node.derivation_id, node] as const)));
    let explained = 0;
    for (const page of pages) for (const entry of page.entries) {
      expect(entry.explanation_ids.length).toBeGreaterThan(0);
      const traced = traceDerivationForest({ forest, roots: entry.explanation_ids });
      if (traced.complete) {
        expect([...traced.traversal.nodes.values()].some((root) => root.kind === "leaf"
          && root.observation_ids.includes(entry.object_id ?? ""))).toBe(true);
        explained += 1;
      } else expect(page.completeness.payload).not.toBe("complete");
    }
    expect(explained).toBeGreaterThan(0);
  }, 30_000);
});

function collectPages(readers: ObserverReaders, budget: RequestBudget, maximum: number,
  query = "graduation degree", clock = INTERPRETATION_CLOCK): InformationIndex[] {
  const pages: InformationIndex[] = [];
  let continuation: InformationIndex["continuation"] = null;
  for (let attempt = 0; attempt < maximum; attempt += 1) {
    let charged: number | undefined;
    const executed = runConditionalFieldRecallWithReceipt({ workspace_id: WS, query_text: query, budget,
      ...(query === RELATION_QUERY ? { interpretation_proposal: explicitRelationProposal(query) } : {}),
      result_kind_view: "memory_only",
      snapshot_id: SNAPSHOT_ID, interpretation_clock: clock, as_of: clock,
      expires_at: "2099-01-01T00:00:00.000Z", readers, continuation,
      authorized_scopes: null }, { capture_budget_work: value => { charged = value; } });
    const index = executed.index;
    expect(charged).toBeTypeOf("number");
    expect(charged!).toBeLessThanOrEqual(budget.work_units);
    expect(index.continuation?.emitted_revisions).toBeUndefined();
    pages.push(index);
    continuation = index.continuation;
    if (continuation === null) break;
    expect(continuation.continuation_id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u);
  }
  return pages;
}

function readersFor(slice: Awaited<ReturnType<typeof openSourceSlice>>, limits: number[]): ObserverReaders {
  return {
    lexical: (input) => {
      limits.push(input.limit);
      return slice.memoryReader.lexical(input.workspaceId, input.query, input.limit, input.nativeLimit, input.afterObjectId);
    },
    source: (input) => {
      const page = slice.memoryReader.source(input.workspaceId, input.objectId);
      return { ...page, row: page.row === null ? null : toSourceObserverRow(page.row) };
    },
    relation: () => { throw new Error("Lexical seed acceptance must not invent a stored relation"); },
    snapshotPin: (workspaceId) => slice.indexProjection.observablePin(workspaceId)
  };
}
