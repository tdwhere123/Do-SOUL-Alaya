import { explicitRelationProposal, RELATION_QUERY } from "../../../../../../packages/core/src/__tests__/recall/conditional-field/reference/explicit-relation.fixture.js";
import { mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { afterAll, afterEach, describe, expect, it, vi } from "vitest";
const isolation = await vi.hoisted(async () => {
  const { installProviderFreeBoundary } = await import("../../../../../../scripts/test-support/provider-free/provider-free-boundary.js");
  return installProviderFreeBoundary();
});
afterEach(() => { expect(isolation.violations).toEqual([]); });
afterAll(() => isolation.restore());
import {
  sourceDisclosure, MemoryDimension,
  indexEntryCacheKey,
  sourceIndexEntry,
  type InformationIndex,
  type RequestBudget
} from "@do-soul/alaya-protocol";
import type {
  ConditionalFieldRecallPortResult,
  ObserverReaders,
  RequestActualCost
} from "@do-soul/alaya-core";
import { type StorageDatabase } from "@do-soul/alaya-storage";
import { CoreError, encodeIndexResults } from "@do-soul/alaya-core";
import { runConditionalFieldWorkerRecall } from "../../../runtime/recall-read-worker/observer-operations.js";
import { acknowledgeWorkerDelivery } from "../../../runtime/recall-read-worker/prepared-delivery.js";
import type { RecallReadWorkerRuntime } from "../../../runtime/recall-read-worker/runtime.js";
import {
  RSS_SAMPLING_METHOD,
  attachMeasuredWorkerCost,
  withWorkerActualCost,
  workerActualCostOf,
  type WorkerActualCost
} from "../../../runtime/recall/worker-actual-cost.js";
import { MEM, NOW, WS, openSourceSlice } from "../../../../../../packages/core/src/__tests__/recall/conditional-field/vertical/source-slice.js";
import { validateSourceObserverPage } from "../../../../../../packages/core/src/recall/conditional-field/observers/observe-ports.js";
import {
  FAR_FUTURE_EXPIRY,
  defaultBudget
} from "../../../../../../packages/core/src/__tests__/recall/conditional-field/reference/deployment.fixture.js";

import { serializeWorkerError } from "../../../runtime/recall-read-worker/protocol-validation.js";

const databases = new Set<StorageDatabase>();
const directories: string[] = [];
afterEach(async () => {
  for (const database of databases) database.close();
  databases.clear();
  for (const path of directories.splice(0)) await rm(path, { recursive: true, force: true });
});

describe("native worker actual cost", () => {
  it.each(["ordinary", "core", "frozen"])("serializes the latest physical sample without overwriting other owner records: %s", kind => {
    const details = { work: { native_work: 17 }, execution_receipt: { actual: { native_visits: 29 } } };
    const error = kind === "ordinary" ? Object.assign(new Error("native refusal"), { details })
      : new CoreError("CONFLICT", "native refusal", { details });
    if (kind === "frozen") Object.freeze(error);
    const first = { native_visits: 3, bytes_read: 7, row_visits: 2, elapsed_ms: 11, rss_bytes: 1024,
      rss_sampling_method: RSS_SAMPLING_METHOD };
    attachMeasuredWorkerCost(error, first);
    const latest = { ...first, native_visits: 5, bytes_read: 13, elapsed_ms: 19 };
    attachMeasuredWorkerCost(error, latest);
    const wire = structuredClone(serializeWorkerError(error));
    expect(wire.core?.details ?? wire.details).toEqual({ ...details, worker: latest });
    if (kind !== "ordinary") expect(wire.core?.code).toBe("CONFLICT");
    else expect(wire.core).toBeUndefined();
  });
  it("charges reader pages instead of copying the requested work_units", () => {
    const readers: ObserverReaders = {
      lexical: () => ({
        ids: ["a"], nativeVisits: 4, nativeBytes: 12, rowsRead: 4, bytesRead: 12, truncated: false
      })
    };
    const executed = withWorkerActualCost(readers, (instrumented) => {
      instrumented.lexical!({
        workspaceId: WS, query: "needle", limit: 8, nativeLimit: 8, afterObjectId: null
      });
      return { execution_receipt: compileReceipt(defaultBudget({ work_units: 10_000 })) };
    });
    const cost = workerActualCostOf(executed.execution_receipt);
    expect(cost.native_visits).toBe(4);
    expect(cost.row_visits).toBe(4);
    expect(cost.bytes_read).toBe(12);
    expect(cost.native_visits).not.toBe(10_000);
    expect(cost.rss_sampling_method).toBe(RSS_SAMPLING_METHOD);
    expect(cost.rss_bytes).toBeGreaterThan(0);
    expect(cost.elapsed_ms).toBeGreaterThanOrEqual(0);
    expect(executed.execution_receipt).not.toHaveProperty("native_visits");
    expect(executed.execution_receipt.worker.native_visits).toBe(4);
  });

  it("counts the visits and bytes reported by the SQLite source reader", async () => {
    const slice = await openSourceSlice((database) => databases.add(database));
    await slice.writeMemory(MEM.r, "source body", MemoryDimension.FACT);
    const expected = slice.memoryReader.source(WS, MEM.r);
    expect(expected.row?.object_id).toBe(MEM.r);
    expect(expected.rowsRead).toBe(4);
    const executed = withWorkerActualCost({
      source: (input) => slice.memoryReader.source(input.workspaceId, input.objectId, input.byteLimit)
    }, (instrumented) => {
      const page = instrumented.source!({ workspaceId: WS, objectId: MEM.r });
      expect(page.row?.object_id).toBe(MEM.r);
      return { execution_receipt: compileReceipt(defaultBudget()) };
    });
    expect(workerActualCostOf(executed.execution_receipt)).toMatchObject({
      native_visits: 4, row_visits: 4, bytes_read: expected.bytesRead
    });
  });

  it("counts work from the batched stored-pair reader, including a partial result", () => {
    const calls: string[][] = [];
    const executed = withWorkerActualCost({
      measureStoredPairs: (input) => {
        calls.push([...input.objectIds]);
        return { byObjectId: {}, rowVisits: 3, bytesRead: 40, resourceLimited: true };
      }
    }, (instrumented) => {
      const page = instrumented.measureStoredPairs!({ workspaceId: WS, objectIds: [MEM.r, MEM.c], queryDigest: "digest" });
      expect(page.resourceLimited).toBe(true);
      return { execution_receipt: compileReceipt(defaultBudget()) };
    });
    expect(calls).toEqual([[MEM.r, MEM.c]]);
    expect(workerActualCostOf(executed.execution_receipt)).toMatchObject({
      native_visits: 3, row_visits: 3, bytes_read: 40
    });
  });

  it.each([
    { rowsRead: Number.NaN, bytesRead: 7, visits: null, bytes: 10 },
    { rowsRead: 4, bytesRead: Number.NaN, visits: 6, bytes: null },
    { rowsRead: 4, bytesRead: -1, visits: 6, bytes: null }
  ])("serializes unknown source counters without falsifying the worker failure receipt: %j", invalid => {
    let failure: unknown;
    try {
      withWorkerActualCost({ source: ({ objectId }) => objectId === "prior"
        ? { row: null, rowsRead: 2, bytesRead: 3, unavailable: true }
        : { row: null, rowsRead: invalid.rowsRead, bytesRead: invalid.bytesRead, unavailable: true }
      }, (instrumented) => {
        validateSourceObserverPage(instrumented.source!({ workspaceId: WS, objectId: "prior" }));
        validateSourceObserverPage(instrumented.source!({ workspaceId: WS, objectId: "invalid" }));
        return { execution_receipt: compileReceipt(defaultBudget()) };
      });
    } catch (error) { failure = error; }
    expect(failure).toBeInstanceOf(CoreError);
    attachMeasuredWorkerCost(failure, { native_visits: 2, row_visits: 2, bytes_read: 3,
      elapsed_ms: 1, rss_bytes: 1, rss_sampling_method: RSS_SAMPLING_METHOD });
    const wire = JSON.parse(JSON.stringify(serializeWorkerError(failure)));
    expect(wire.core.code).toBe("OBLIGATION_VIOLATION");
    expect(wire.core.details.source_read).toEqual({
      native_visits: Number.isSafeInteger(invalid.rowsRead) ? invalid.rowsRead : null,
      native_bytes: Number.isSafeInteger(invalid.bytesRead) && invalid.bytesRead >= 0 ? invalid.bytesRead : null
    });
    expect(wire.core.details.worker).toMatchObject({
      native_visits: invalid.visits, row_visits: invalid.visits, bytes_read: invalid.bytes
    });
  });

  it.each([undefined, -1])("keeps missing or invalid host inventory rows unknown (%s)", rowsRead => {
    let failure: unknown;
    try {
      withWorkerActualCost({
        sourceHostInventory: () => {
          const page = { status: "unavailable" as const, nativeBytes: 7, work: 10, memory: 0, rowsRead: rowsRead ?? 0 };
          if (rowsRead === undefined) Reflect.deleteProperty(page, "rowsRead");
          return page;
        }
      }, readers => {
        readers.sourceHostInventory!({ workspaceId: WS, rootId: "missing", sourceVersion: "1", contentDigest: "digest",
          authorizedScopes: ["project"], workLimit: 100, nativeByteLimit: 100, memoryLimit: 100 });
        return { execution_receipt: compileReceipt(defaultBudget()) };
      });
    } catch (error) { failure = error; }
    expect(failure).toMatchObject({ code: "OBLIGATION_VIOLATION" });
    expect(serializeWorkerError(failure)).toMatchObject({ core: { details: {
      worker: { native_visits: 10, bytes_read: 7, row_visits: null }
    } } });
  });

  it("keeps a measured zero source receipt distinct from unknown work", () => {
    const executed = withWorkerActualCost({
      source: () => ({ row: null, rowsRead: 0, bytesRead: 0, unavailable: false })
    }, (instrumented) => {
      instrumented.source!({ workspaceId: WS, objectId: "missing" });
      return { execution_receipt: compileReceipt(defaultBudget()) };
    });
    expect(workerActualCostOf(executed.execution_receipt)).toMatchObject({
      native_visits: 0, row_visits: 0, bytes_read: 0
    });
  });

  it("keeps actual.native_visits unchanged and distinct from worker pages", () => {
    const actualVisits = 7;
    const readers: ObserverReaders = {
      sourceRoots: () => ({
        rows: [], nativeVisits: 0, nativeBytes: 0, rowsRead: 0, bytesRead: 0, nativeWork: 1, truncated: false
      })
    };
    const executed = withWorkerActualCost(readers, (instrumented) => {
      instrumented.sourceRoots!({
        workspaceId: WS, query: "needle", limit: 8, nativeLimit: 8, afterCursor: null
      });
      return {
        execution_receipt: {
          ...compileReceipt(defaultBudget({ work_units: 10_000 })),
          actual: phaseSumActual(actualVisits)
        }
      };
    });
    const cost = workerActualCostOf(executed.execution_receipt);
    expect(executed.execution_receipt.actual?.native_visits).toBe(actualVisits);
    expect(cost.native_visits).toBe(1);
    expect(executed.execution_receipt.actual?.native_visits).not.toBe(cost.native_visits);
    expect(executed.execution_receipt).not.toHaveProperty("native_visits");
    expect(executed.execution_receipt.worker.native_visits).toBe(1);
  });

  it("rejects workerActualCostOf when the receipt only has actual.native_visits", () => {
    expect(() => workerActualCostOf({
      ...compileReceipt(defaultBudget({ work_units: 10_000 })),
      actual: phaseSumActual(7)
    })).toThrow(/worker actual cost missing/);
  });

  it("charges nativeWork when nativeVisits is explicitly 0", () => {
    const readers: ObserverReaders = {
      sourceRoots: () => ({
        rows: [], nativeVisits: 0, nativeBytes: 0, rowsRead: 0, bytesRead: 0, nativeWork: 1, truncated: false
      })
    };
    const executed = withWorkerActualCost(readers, (instrumented) => {
      instrumented.sourceRoots!({
        workspaceId: WS, query: "needle", limit: 8, nativeLimit: 8, afterCursor: null
      });
      return { execution_receipt: compileReceipt(defaultBudget({ work_units: 10_000 })) };
    });
    expect(workerActualCostOf(executed.execution_receipt).native_visits).toBe(1);
  });

  it("reports measured visits/rows/bytes bounded by work_units on the shipped worker dispatch", async () => {
    const slice = await openSourceSlice((database) => databases.add(database));
    for (const [id, text] of [[MEM.r, "needle first"], [MEM.c, "needle second"], [MEM.h, "needle third"]]) {
      await slice.writeMemory(id!, text!, MemoryDimension.FACT);
    }
    // Preserve the shipped 240-unit success without hiding native work in a larger allowance.
    const budget = defaultBudget({ work_units: 240, finalization_reserve: 20, min_envelope: 1, page_budget: 10 });
    const result = runConditionalFieldWorkerRecall(runtime(slice.database), payload(budget, "needle"));
    const cost = assertMeasuredWork(result, budget);
    expect(result.index.entries.map((entry) => entry.object_id).sort())
      .toEqual([MEM.c, MEM.h, MEM.r].sort());
    expect(cost.native_visits).toBeGreaterThan(0);
    expect(cost.row_visits).toBeGreaterThan(0);
    expect(cost.bytes_read).toBeGreaterThan(0);
    expect(cost.native_visits).not.toBe(budget.work_units);
    expect(cost.native_visits).not.toBe(result.execution_receipt!.requested_budget.work_units);
    expect(cost.native_visits).not.toBe(result.execution_receipt!.compile_input.budget.work_units);
    expect(result.execution_receipt!.actual).toBeDefined();
    expect(result.execution_receipt).not.toHaveProperty("native_visits");
  });

  it("retains physical and logical costs when the encoded byte allowance refuses a 240-unit request", async () => {
    const slice = await openSourceSlice((database) => databases.add(database));
    for (const [id, text] of [[MEM.r, "needle first"], [MEM.c, "needle second"], [MEM.h, "needle third"]]) {
      await slice.writeMemory(id!, text!, MemoryDimension.FACT);
    }
    const budget = defaultBudget({ work_units: 240, finalization_reserve: 20, min_envelope: 1, page_budget: 10 });
    let failure: unknown;
    try {
      runConditionalFieldWorkerRecall(runtime(slice.database), { ...payload(budget, "needle"),
        delivery_budget: { max_total_tokens: 2_000, max_encoded_bytes: 64 } }, {
        // This authored surface has a compact control frame, but its real index
        // cannot fit. Force refusal after native work, not at control admission.
        encode_page: index => index.entries.length === 0 ? { pending: true } : { index }
      });
    } catch (error) { failure = error; }
    expect(failure).toBeInstanceOf(CoreError);
    if (!(failure instanceof CoreError)) throw new Error("encoded page refusal expected");
    expect(failure.details).toMatchObject({ outcome: "resource_exhausted", resource: "encoded_page",
      reason: "encoded_byte_overflow", page_fit: { measurement: "complete", byte_overflow: true } });
    // The final empty shrink attempt must not overwrite the failed nonempty fit.
    const fit = failure.details?.page_fit as { expected_result_count: number; measured_bytes: number };
    expect(fit.expected_result_count).toBeGreaterThan(0);
    expect(fit.measured_bytes).toBeGreaterThan(64);
    const receipt = failure.details?.execution_receipt as { actual: RequestActualCost };
    expect(receipt.actual.phases.observe.budget_work).toBeGreaterThan(0);
    expect(receipt.actual.phases.observe.budget_work).toBeLessThan(budget.work_units);
    const cost = failure.details?.worker as WorkerActualCost;
    expect(cost.native_visits).toBeGreaterThan(0);
    expect(cost.native_visits).toBeLessThanOrEqual(240);
    expect(cost.bytes_read).toBeGreaterThan(0);
    expect(failure.details).not.toHaveProperty("index");
    expect(failure.details).not.toHaveProperty("results");
  });

  it("samples live process RSS via process.memoryUsage().rss", async () => {
    const slice = await openSourceSlice((database) => databases.add(database));
    await slice.writeMemory(MEM.r, "needle", MemoryDimension.FACT);
    const result = runConditionalFieldWorkerRecall(runtime(slice.database), payload(defaultBudget(), "needle"));
    const cost = workerActualCostOf(result.execution_receipt);
    expect(cost.rss_sampling_method).toBe("process.memoryUsage().rss");
    expect(cost.rss_bytes).toBeGreaterThan(0);
    expect(cost.rss_bytes).not.toBe(result.execution_receipt!.requested_budget.memory_bytes);
  });

  it("records chain, hub, and multi-page continuation with cold vs repeat cost on one SQLite file", async () => {
    const directory = await mkdtemp(join(tmpdir(), "alaya-worker-cost-"));
    directories.push(directory);
    const filename = join(directory, "field.sqlite");
    const slice = await openSourceSlice((database) => databases.add(database), filename);
    const relationQuery = RELATION_QUERY;
    const hub = MEM.r;
    const chain = [MEM.c, MEM.h, MEM.u];
    const spokes = [MEM.l, MEM.s, MEM.p, MEM.sb];
    await slice.writeMemory(hub, relationQuery, MemoryDimension.FACT);
    for (const [index, id] of chain.entries()) {
      await slice.writeMemory(id, `chain node ${index}`, MemoryDimension.FACT);
    }
    for (const [index, id] of spokes.entries()) {
      await slice.writeMemory(id, `hub spoke ${index}`, MemoryDimension.FACT);
    }
    await link(slice, hub, chain[0]!, 1);
    await link(slice, chain[0]!, chain[1]!, 2);
    await link(slice, chain[1]!, chain[2]!, 3);
    for (const [index, spoke] of spokes.entries()) await link(slice, hub, spoke, 10 + index);
    const lexicalIds = Array.from({ length: 18 }, (_, index) =>
      `aaaaaaaa-aaaa-4aaa-8aaa-${String(30_000 + index).padStart(12, "0")}`);
    for (const id of lexicalIds) await slice.writeMemory(id, "needle page", MemoryDimension.FACT);

    const graphBudget = defaultBudget({
      work_units: 2_000, memory_bytes: 1_000_000, page_budget: 20, finalization_reserve: 80, min_envelope: 1
    });
    const coldGraph = collectPages(slice.database, graphBudget, relationQuery, 20);
    const repeatGraph = collectPages(slice.database, graphBudget, relationQuery, 20);
    expect(members(repeatGraph)).toEqual(members(coldGraph));
    expect(members(coldGraph).length).toBeGreaterThan(0);
    const largerGraph = collectPages(slice.database, { ...graphBudget, work_units: 8_000 }, relationQuery, 20);
    expect(members(largerGraph)).toEqual(members(coldGraph));
    const coldCost = workerActualCostOf(coldGraph[0]!.execution_receipt);
    const repeatCost = workerActualCostOf(repeatGraph[0]!.execution_receipt);
    expect(coldCost.rss_sampling_method).toBe(RSS_SAMPLING_METHOD);
    expect(repeatCost.elapsed_ms).toBeGreaterThanOrEqual(0);
    expect(coldCost.native_visits).toBeLessThanOrEqual(graphBudget.work_units);
    expect(repeatCost.native_visits).toBeLessThanOrEqual(graphBudget.work_units);

    const pageBudget = defaultBudget({
      work_units: 2_000, page_budget: 5, finalization_reserve: 40, min_envelope: 1
    });
    const pages = collectPages(slice.database, pageBudget, "needle page", 40, {
      result_kind_view: "memory_only"
    });
    expect(pages.length).toBeGreaterThan(1);
    expect(pages.at(-1)!.index.continuation).toBeNull();
    expect(pages.some((page) => page.index.continuation !== null)).toBe(true);
    const delivered = pages.flatMap((page) => page.index.entries.flatMap((entry) =>
      entry.object_id === undefined || entry.object_id.length === 0 ? [] : [entry.object_id]));
    expect(new Set(delivered)).toEqual(new Set(lexicalIds));
    for (const page of pages) {
      const cost = workerActualCostOf(page.execution_receipt);
      expect(cost.native_visits).toBeLessThanOrEqual(pageBudget.work_units);
      expect(cost.rss_bytes).toBeGreaterThan(0);
    }
    const later = pages.slice(1);
    expect(later.length).toBeGreaterThan(0);
    for (const page of later) {
      const cost = workerActualCostOf(page.execution_receipt);
      const actual = page.execution_receipt!.actual;
      expect(cost.native_visits).toBeLessThanOrEqual(pageBudget.work_units);
      expect(actual?.phases.observe.state_creates).toBe(0);
      expect(actual?.phases.observe.relaxations).toBe(0);
    }
  });

  it.each([0, 1, 3])("rejects an unserviceable %i-unit budget without consuming a never-sent product", async (work_units) => {
    const slice = await openSourceSlice((database) => databases.add(database));
    await slice.writeMemory(MEM.r, "needle", MemoryDimension.FACT);
    const budget = defaultBudget({ work_units, finalization_reserve: 0, min_envelope: 1, page_budget: 1 });
    let failure: unknown;
    try { runConditionalFieldWorkerRecall(runtime(slice.database), payload(budget, "needle")); }
    catch (error) { failure = error; }
    expect(failure).toMatchObject({ code: "CONFLICT", details: { outcome: "resource_exhausted",
      resource: "framing_work", worker: { native_visits: 0, row_visits: 0, bytes_read: 0 } } });
    // A failed envelope has no issued membership to consume.
    const recovered = runConditionalFieldWorkerRecall(runtime(slice.database), payload(defaultBudget(), "needle"));
    expect(recovered.index.entries.map(entry => entry.object_id)).toContain(MEM.r);
  });

  it("treats sequential first-page recalls with omitted continuation as independent observation epochs", async () => {
    // Retrying that issued page request within the valid process lifetime
    // replays the same page/delivery identity. A first request with
    // continuation omitted is a new observation epoch, not an issued-page retry.
    const slice = await openSourceSlice((database) => databases.add(database));
    for (const [index, id] of [MEM.r, MEM.c, MEM.h].entries()) {
      await slice.writeMemory(id, `needle ${index}`, MemoryDimension.FACT);
    }
    const budget = defaultBudget({
      work_units: 2_000, page_budget: 1, finalization_reserve: 20, min_envelope: 1
    });
    const first = runConditionalFieldWorkerRecall(runtime(slice.database), payload(budget, "needle"));
    const second = runConditionalFieldWorkerRecall(runtime(slice.database), payload(budget, "needle"));
    expect(first.issued_delivery_id).toBeDefined();
    expect(second.issued_delivery_id).toBeDefined();
    expect(first.issued_delivery_id).not.toBe(second.issued_delivery_id);
    expect(second.index.page_purpose).not.toBe("retry");
    expect(first.execution_receipt!.actual?.phases.observe.state_creates).toBeGreaterThan(0);
    expect(second.execution_receipt!.actual?.phases.observe.state_creates).toBeGreaterThan(0);
  });

  it("replays the same delivery_id when retrying a last page with null continuation", async () => {
    const slice = await openSourceSlice((database) => databases.add(database));
    for (const [index, id] of [MEM.r, MEM.c, MEM.h].entries()) {
      await slice.writeMemory(id, `needle ${index}`, MemoryDimension.FACT);
    }
    const budget = defaultBudget({
      work_units: 2_000, page_budget: 1, finalization_reserve: 20, min_envelope: 1
    });
    const pages = collectPages(slice.database, budget, "needle", 8);
    expect(pages.length).toBeGreaterThan(1);
    const last = pages.at(-1)!;
    expect(last.index.continuation).toBeNull();
    expect(last.issued_delivery_id).toBeDefined();
    const prior = pages.at(-2)!;
    expect(prior.index.continuation).not.toBeNull();
    const retry = runConditionalFieldWorkerRecall(runtime(slice.database), {
      ...payload(budget, "needle"),
      continuation: prior.index.continuation
    });
    expect(retry.index.continuation).toBeNull();
    expect(retry.issued_delivery_id).toBe(last.issued_delivery_id);
    expect(retry.index.entries.map((entry) => entry.object_id))
      .toEqual(last.index.entries.map((entry) => entry.object_id));
  });

  it("keeps every index.entries identity when encodeIndexResults omits preview", () => {
    const digest = `sha256:${"a".repeat(64)}`;
    const source = sourceIndexEntry({
      workspace_id: WS, root_kind: "source_record", root_id: "rec-1", source_version: "v1",
      content_digest: digest, evidence_object_id: null, association_milligrades: 700,
      hypothesis_id: "h1", output_binding: "default", program_state: "matched", time_state: "current"
    });
    const memory = {
      schema_version: 1 as const,
      object_id: MEM.r,
      target: { kind: "memory_entry" as const, workspace_id: WS, object_id: MEM.r, source_revision: "rev" },
      hypothesis_id: "h0",
      output_binding: "default",
      role: "requested" as const,
      association_milligrades: 850,
      claim: "unknown" as const,
      explanation_ids: [],
      program_state: "matched",
      time_state: "current"
    };
    const index = {
      schema_version: 1 as const,
      query_id: "needle",
      snapshot_id: digest,
      result_version: "v1",
      as_of: NOW,
      entries: [memory, source],
      completeness: {
        schema_version: 1 as const, logical_index: "open" as const, observed_coverage: "open" as const,
        transport: "complete" as const, payload: "complete" as const, representation: "complete" as const
      },
      continuation: null,
      representation: {
        schema_version: 1 as const, policy: "construct_index_then_page_then_payload" as const,
        page_budget: 2, identity_tie_break: "serialization" as const
      }
    };
    const encoded = encodeIndexResults(index, new Map());
    expect(encoded).toHaveLength(index.entries.length);
    expect(encoded.map((row) => row.object_id ?? row.target)).toEqual(
      index.entries.map((entry) => entry.object_id ?? entry.target)
    );
    const sourceRow = encoded.find((row) => row.object_kind === "source_evidence");
    expect(sourceRow).toBeDefined();
    expect(sourceRow?.object_id).toBeUndefined();
    expect(sourceDisclosure(sourceRow!.source_disclosure!).evaluated_as_of).toBe(NOW);
  });
});

function assertMeasuredWork(
  result: ConditionalFieldRecallPortResult,
  budget: RequestBudget
): WorkerActualCost {
  const cost = workerActualCostOf(result.execution_receipt);
  expect(cost.native_visits).toBeLessThanOrEqual(budget.work_units);
  expect(cost.row_visits).toBeLessThanOrEqual(budget.work_units);
  expect(cost.elapsed_ms).toBeGreaterThanOrEqual(0);
  expect(cost.rss_bytes).toBeGreaterThan(0);
  expect(cost.rss_sampling_method).toBe(RSS_SAMPLING_METHOD);
  return cost;
}

function collectPages(
  database: StorageDatabase,
  budget: RequestBudget,
  query: string,
  maximum: number,
  extra: Record<string, unknown> = {}
): ConditionalFieldRecallPortResult[] {
  const pages: ConditionalFieldRecallPortResult[] = [];
  let continuation: InformationIndex["continuation"] = null;
  const worker = runtime(database);
  for (let attempt = 0; attempt < maximum; attempt += 1) {
    const page = runConditionalFieldWorkerRecall(worker, {
      ...payload(budget, query), ...extra, continuation
    });
    if (page.preparation_id === undefined) {
      throw new Error("expected preparation_id for worker delivery settle");
    }
    acknowledgeWorkerDelivery(worker, {
      preparation_id: page.preparation_id,
      issued_entry_ids: page.index.entries.map(indexEntryCacheKey),
      previews: page.previews
    });
    pages.push(page);
    continuation = page.index.continuation;
    if (continuation === null) break;
  }
  return pages;
}

function members(pages: readonly ConditionalFieldRecallPortResult[]): string[] {
  return [...new Set(pages.flatMap((page) => page.index.entries.flatMap((entry) =>
    entry.object_id === undefined || entry.object_id.length === 0 ? [] : [entry.object_id])))].sort();
}

function payload(budget: RequestBudget, query: string) {
  return {
    workspace_id: WS,
    query_text: query,
    ...(query === RELATION_QUERY ? { interpretation_proposal: explicitRelationProposal(query) } : {}),
    budget,
    requested_budget: budget,
    snapshot_id: `sha256:${"a".repeat(64)}`,
    interpretation_clock: NOW,
    as_of: NOW,
    expires_at: FAR_FUTURE_EXPIRY,
    lifetime_now: NOW,
    protocol_version: 1 as const,
    supports_source_evidence: true,
    supported_result_kinds: ["memory_entry", "source_evidence"] as const,
    authorized_scopes: { mode: "unrestricted" as const }
  };
}

function runtime(database: StorageDatabase): RecallReadWorkerRuntime {
  return { database, closed: false } as RecallReadWorkerRuntime;
}

function compileReceipt(budget: RequestBudget) {
  return {
    schema_version: 1 as const,
    workspace_id: WS,
    requested_budget: budget,
    compile_input: {
      source: "ordinary" as const,
      text: "needle",
      snapshot_id: `sha256:${"a".repeat(64)}`,
      budget,
      interpretation_clock: NOW
    },
    query_id: "needle",
    interpretation_id: "interp",
    snapshot_id: `sha256:${"a".repeat(64)}`,
    interpretation_clock: NOW
  };
}

function phaseSumActual(native_visits: number): RequestActualCost {
  const phase = {
    exclusive_ms: 0, inclusive_ms: 0, native_visits: 0, native_rows: 0, native_bytes: 0,
    charged_retained_bytes: 0, joins: 0, relaxations: 0, state_creates: 0, pending_work: 0,
    cache_hits: 0, cache_misses: 0
  };
  return {
    native_visits, native_rows: 0, native_bytes: 0, charged_retained_bytes: 0,
    retained_states_current: 0, retained_bytes_current: 0,
    phases: {
      compile: phase, observe: { ...phase, native_visits }, seed: phase, adjacency: phase,
      measurement: phase, solve: phase, index: phase, payload: phase
    },
    rss: { method: "process.memoryUsage().rss", start_bytes: 1, after_projection_bytes: 1, peak_bytes: 1 }
  };
}

async function link(
  slice: Awaited<ReturnType<typeof openSourceSlice>>,
  sourceId: string,
  targetId: string,
  index: number
) {
  await slice.admitRelation({
    evidenceId: `bbbbbbbb-bbbb-4bbb-8bbb-${String(index).padStart(12, "0")}`,
    assertionId: `assert-cost-${index}`,
    sourceId,
    targetId,
    resultObjectId: targetId,
    relationKind: "observed_log",
    validity: { kind: "open", valid_from: "2026-01-01T00:00:00.000Z" },
    gist: "stored observation proof"
  });
}
