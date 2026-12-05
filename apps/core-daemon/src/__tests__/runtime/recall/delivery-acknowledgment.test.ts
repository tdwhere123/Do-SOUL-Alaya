import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it, vi } from "vitest";
import { EventPublisher, RecallService, snapshotIdFromPin, type ConditionalFieldExecutionReceipt } from "@do-soul/alaya-core";
import { sourceDisclosure, MemoryDimension, SNAPSHOT_PIN_NATIVE_WORK, SoulMemorySearchRequestSchema, SoulMemorySearchResponseSchema, sourceEvidenceRootTarget, type ContextDeliveryRecord } from "@do-soul/alaya-protocol";
import { closeCachedDatabase, SqliteEventLogRepo, SqliteTrustStateRepo, SqliteFieldSourceRecordRepo, SqliteIndexedRecallProjection } from "@do-soul/alaya-storage";
import { createRecallReadWorkerClient } from "../../../runtime/recall/recall-read-worker-client.js";
import { createRecallHandler } from "../../../mcp-memory/recall/recall-usage-handlers.js";
import { createDeps } from "../../mcp-memory/tool/mcp-memory-tool-handler-fixture.js";
import { builtWorkerUrl } from "./recall-read-worker-client-fixture.js";
import { publishIndexedGeneration } from "./recall-storage.test-support.js";
import { TrustStateRecorder } from "../../../trust/state.js";
import { workerActualCostOf } from "../../../runtime/recall/worker-actual-cost.js";
import { fieldSha256, hashedOriginalRecord } from "../../../../../../packages/storage/src/__tests__/repos/field/field-contract-fixture.js";
import { createDependencies } from "../../../../../../packages/core/src/__tests__/recall/recall-service-test-fixtures.js";
import { MEM, NOW, WS, RUN, openSourceSlice } from "../../../../../../packages/core/src/__tests__/recall/conditional-field/vertical/source-slice.js";

it("replays the same confirmed page and delivery id after public persistence fails across real worker RPC", async () => {
  const directory = await mkdtemp(join(tmpdir(), "alaya-delivery-ack-"));
  const filename = join(directory, "alaya.db");
  const slice = await openSourceSlice(() => {}, filename);
  for (const [i, id] of [MEM.r, MEM.c, MEM.h, MEM.s].entries()) await slice.writeMemory(id, `needle ${i}`, MemoryDimension.FACT);
  slice.database.close();
  closeCachedDatabase(filename);
  const client = createRecallReadWorkerClient({ databaseFilename: filename, workerUrl: builtWorkerUrl, workerCount: 2 })!;
  try {
    await client.ready();
    const acknowledged: string[] = [];
    const port = { ...client.conditionalFieldPort,
      acknowledge: async (...args: Parameters<NonNullable<typeof client.conditionalFieldPort.acknowledge>>) => {
        const receipt = await client.conditionalFieldPort.acknowledge!(...args);
        acknowledged.push(args[0]);
        return receipt;
      } };
    const service = new RecallService({ ...createDependencies().dependencies, now: () => NOW,
      conditionalFieldPort: port, activeConstraintsPort: client.activeConstraintsPort,
      readSnapshot: client.readSnapshot });
    const deps = { ...createDeps(), recallService: service };
    const records = new Map<string, ContextDeliveryRecord>();
    deps.trustStateRecorder.findDeliveryById = vi.fn(async (id) => records.get(id) ?? null);
    const record = deps.trustStateRecorder.recordDelivery;
    let fail = false;
    let failedDelivery: Omit<ContextDeliveryRecord, "audit_event_id"> | undefined;
    deps.trustStateRecorder.recordDelivery = vi.fn(async (...args: Parameters<typeof record>) => {
      const [input] = args;
      if (fail) { failedDelivery = input; throw new Error("injected public delivery persistence failure"); }
      const result = await record(...args); records.set(input.delivery_id, result); return result;
    });
    const handler = createRecallHandler({ deps, now: () => NOW, generateId: randomUUID, warn: () => {} });
    const context = { workspaceId: WS, runId: RUN, sessionId: RUN, agentTarget: "codex" };
    const request = SoulMemorySearchRequestSchema.parse({ query: "needle", max_results: 1,
      scope_class: null, dimension: null, domain_tags: null,
      protocol_version: 1, supported_result_kinds: ["memory_entry", "source_evidence"],
      supports_source_evidence: true, supports_product_updates: true });
    let release!: () => void;
    let locked!: () => void;
    const ready = new Promise<void>((resolve) => { locked = resolve; });
    const occupied = client.readSnapshot.isolate!(async () => {
      locked();
      await new Promise<void>((resolve) => { release = resolve; });
    });
    await ready;
    // Force the first page onto worker 1, then make worker 0 available for retry.
    const first = await handler(request, context).finally(() => release());
    await occupied;
    expect(first.results).toHaveLength(1);
    expect(first.index?.continuation).not.toBeNull();
    expect(acknowledged).toHaveLength(1);
    fail = true;
    const nextRequest = { ...request, continuation: first.index!.continuation! };
    await expect(handler(nextRequest, context)).rejects.toThrow("injected public delivery persistence failure");
    expect(failedDelivery).toBeDefined();
    fail = false;
    const second = await handler(nextRequest, context);
    expect(second.results).toHaveLength(1);
    expect(second.results[0]!.target).not.toEqual(first.results[0]!.target);
    expect(second.delivery_id).toBe(failedDelivery!.delivery_id);
    expect(second.results.map((result) => result.target)).toEqual(failedDelivery!.delivered_objects?.map((object) => object.target));
    const replay = await handler(nextRequest, context);
    expect(replay.delivery_id).toBe(second.delivery_id);
    expect(replay.results).toEqual(second.results);
    expect(replay.page_purpose).toBe("retry");
    for (const page of [first, second, replay]) {
      expect(page.index!.entries.length + (page.index!.product_updates?.length ?? 0)).toBeLessThanOrEqual(1);
    }
  } finally {
    await client.close();
    closeCachedDatabase(filename);
    await rm(directory, { recursive: true, force: true });
  }
}, 30_000);

it.each(["prepare", "record", "replay"] as const)("rejects source withdrawal during %s without phantom delivery receipts", async (phase) => {
  const fixture = await sourceWorkerFixture("needle initial", 2);
  try {
    let armed = false;
    const withdraw = () => fixture.database.connection.prepare("UPDATE source_records SET source_body = NULL WHERE workspace_id = ?").run(WS);
    fixture.hooks.beforeAcknowledgment = () => {
      if (armed && phase !== "record") withdraw();
    };
    const record = fixture.recorder.recordDelivery.bind(fixture.recorder);
    fixture.recorder.recordDelivery = async (...args) => {
      if (armed && phase === "record") withdraw();
      return await record(...args);
    };
    let request = fixture.request;
    if (phase === "replay") {
      const first = await fixture.handler(request, fixture.context);
      expect(first.index?.continuation, JSON.stringify(first)).not.toBeNull();
      request = { ...request, continuation: first.index!.continuation! };
      const second = await fixture.handler(request, fixture.context);
      expect(second.results[0]?.content_preview).toBe("needle initial");
    }
    const before = fixture.receiptCounts();
    armed = true;
    await expect(fixture.handler(request, fixture.context)).rejects.toThrow(/source|generation|revok|invalid/i);
    expect(fixture.receiptCounts()).toEqual(before);
  } finally { await fixture.close(); }
}, 30_000);

it("expands the remaining bytes of a final source clipped by the real public response budget", async () => {
  const body = `needle ${"x".repeat(3000)}`;
  const fixture = await sourceWorkerFixture(body);
  try {
    const first = SoulMemorySearchResponseSchema.parse(await fixture.handler(fixture.request, fixture.context));
    expect(first.results, JSON.stringify(first)).toHaveLength(1);
    const result = first.results[0]!;
    expect(result.target?.kind).toBe("source_evidence");
    if (result.target?.kind !== "source_evidence") throw new Error("source target missing");
    expect(result.target.span).toMatchObject({ content_start: 0, content_complete: false });
    const deliveredEnd = result.target.span!.content_end;
    expect(deliveredEnd).toBe(Buffer.byteLength(result.content_preview));
    expect(deliveredEnd).toBeGreaterThan(0);
    expect(deliveredEnd).toBeLessThan(Buffer.byteLength(body));
    expect(sourceDisclosure(result.source_disclosure!)).toMatchObject({ material_kind: "original_body", source_binding: "checked_record" });
    expect(first.index?.continuation).not.toBeNull();
    const tail = SoulMemorySearchResponseSchema.parse(await fixture.handler({ ...fixture.request, continuation: first.index!.continuation!,
      payload_continuation: { schema_version: 1, purpose: "payload_expansion", target: sourceEvidenceRootTarget(result.target),
        start_offset: deliveredEnd, byte_budget: 2000 } }, fixture.context));
    expect(tail.page_purpose).toBe("payload");
    expect(tail.results).toHaveLength(1);
    expect(tail.results[0]?.target).toMatchObject({ root_id: result.target.root_id, span: { content_start: deliveredEnd,
      content_end: Buffer.byteLength(body), content_complete: true } });
    expect(tail.results[0]?.source_disclosure).toEqual(result.source_disclosure);
    expect(result.content_preview + tail.results[0]!.content_preview).toBe(body);
  } finally { await fixture.close(); }
}, 30_000);

it("defers an unfitted source to membership continuation before permitting its payload expansion", async () => {
  const body = `needle ${"x".repeat(3000)}`;
  const fixture = await sourceWorkerFixture(body, 2);
  try {
    const request = { ...fixture.request, max_results: 8 };
    const first = await fixture.handler(request, fixture.context);
    expect(first.results, JSON.stringify(first)).toHaveLength(1);
    expect(first.index?.entries).toHaveLength(1);
    expect(first.index?.completeness.payload).toBe("partial");
    const visible = first.results[0]!;
    if (visible.target.kind !== "source_evidence") throw new Error("visible source target missing");
    const visibleRootId = visible.target.root_id;
    const next = await fixture.handler({ ...request, continuation: first.index!.continuation! }, fixture.context);
    expect(next.results).toHaveLength(1);
    expect(next.index?.entries).toHaveLength(1);
    const deferred = next.index!.entries.find((entry) => entry.target.kind === "source_evidence"
      && entry.target.root_id !== visibleRootId);
    expect(deferred?.target.kind).toBe("source_evidence");
    if (deferred?.target.kind !== "source_evidence") throw new Error("deferred source target missing from index");
    const deferredPreview = next.results[0]!.content_preview;
    expect(deferredPreview.length).toBeGreaterThan(0);
    expect(deferredPreview).toBe(body.slice(0, Buffer.byteLength(deferredPreview)));
    expect(deferred.target.span).toMatchObject({ content_start: 0,
      content_end: Buffer.byteLength(deferredPreview), content_complete: false });
    expect(next.index?.continuation).not.toBeNull();
    const expanded = await fixture.handler({ ...request, continuation: next.index!.continuation!,
      payload_continuation: { schema_version: 1, purpose: "payload_expansion", target: sourceEvidenceRootTarget(deferred.target),
        start_offset: 0, byte_budget: 1200 } }, fixture.context);
    expect(expanded.page_purpose).toBe("payload");
    expect(expanded.results.map((result) => result.content_preview)).toEqual([body.slice(0, 1200)]);
    expect(expanded.results[0]?.target).toMatchObject({ root_id: deferred.target.root_id, span: { content_start: 0, content_end: 1200, content_complete: false } });
    expect(expanded.results[0]?.source_disclosure).toEqual(visible.source_disclosure);
    const retry = await fixture.handler({ ...request, continuation: next.index!.continuation!,
      payload_continuation: { schema_version: 1, purpose: "payload_expansion", target: sourceEvidenceRootTarget(deferred.target),
        start_offset: 0, byte_budget: 1200 } }, fixture.context);
    expect(retry.results).toEqual(expanded.results);
    expect(retry.delivery_id).toBe(expanded.delivery_id);
  } finally { await fixture.close(); }
}, 30_000);

it.each([false, true])("accounts actual acknowledgment and receipt-generation checks when persistence fails=%s", async (fail) => {
  const fixture = await sourceWorkerFixture("needle initial");
  try {
    let prepared: ConditionalFieldExecutionReceipt | undefined;
    let settled: ConditionalFieldExecutionReceipt | undefined;
    const recall = fixture.service.recall.bind(fixture.service);
    vi.spyOn(fixture.service, "recall").mockImplementation(async (...args) => {
      const result = await recall(...args);
      settled = result.execution_receipt;
      prepared = structuredClone(settled);
      return result;
    });
    const record = fixture.recorder.recordDelivery.bind(fixture.recorder);
    fixture.recorder.recordDelivery = async (...args) => {
      if (fail) fixture.database.connection.prepare("UPDATE source_records SET source_body = NULL WHERE workspace_id = ?").run(WS);
      return await record(...args);
    };
    const response = fixture.handler(fixture.request, fixture.context);
    if (fail) await expect(response).rejects.toThrow(/generation/);
    else await response;
    expect(prepared).toBeDefined();
    expect(settled!.actual!.native_visits - prepared!.actual!.native_visits).toBe(2 * SNAPSHOT_PIN_NATIVE_WORK);
    expect(settled!.actual!.phases.index.native_visits - prepared!.actual!.phases.index.native_visits).toBe(2 * SNAPSHOT_PIN_NATIVE_WORK);
    expect(workerActualCostOf(settled).native_visits - workerActualCostOf(prepared).native_visits).toBe(SNAPSHOT_PIN_NATIVE_WORK);
  } finally { await fixture.close(); }
}, 30_000);

it("delivers literal omission-marker source bytes through real worker acknowledgment and SQLite receipts", async () => {
  const fixture = await sourceWorkerFixture("[payload omitted]");
  try {
    const response = await fixture.handler({ ...fixture.request, query: "payload" }, fixture.context);
    expect(response.results).toEqual([expect.objectContaining({ content_preview: "[payload omitted]", payload_available: true })]);
    expect(response.results[0]?.target).toMatchObject({ kind: "source_evidence",
      span: { content_start: 0, content_end: Buffer.byteLength("[payload omitted]"), content_complete: true } });
    expect(response.index?.completeness.payload).toBe("open");
    expect(fixture.receiptCounts()).toEqual([{ n: 1 }, { n: 1 }]);
  } finally { await fixture.close(); }
}, 30_000);

it("carries incurred host work on measured page and issued-span overflow before Worker acknowledgment", async () => {
  const fixture = await sourceWorkerFixture("Annual inventory. The needle inventory includes three shelves.");
  let maxEncodedBytes: number | undefined;
  let initialWork = 0;
  let acknowledged = 0;
  fixture.hooks.beforeAcknowledgment = () => { acknowledged++; };
  try {
    const handler = createRecallHandler({
      deps: { ...createDeps(), trustStateRecorder: fixture.recorder, recallService: { recall: async input => {
        const result = await fixture.service.recall(input);
        const execution = result.execution_receipt!;
        initialWork = execution.actual!.request_work_units_spent!;
        if (maxEncodedBytes === undefined) return result;
        const view = execution.compile_input.view!;
        return { ...result, execution_receipt: { ...execution, compile_input: { ...execution.compile_input,
          view: { ...view, delivery_budget: { ...view.delivery_budget!, max_encoded_bytes: maxEncodedBytes } } } } };
      } } },
      now: () => NOW, generateId: randomUUID, warn: () => {}
    });
    const args = { ...fixture.request, response_view: "full" as const };
    const base = await handler(args, fixture.context);
    const issued = await handler({ ...args, include_issued_spans: true }, fixture.context);
    const plainSize = Buffer.byteLength(JSON.stringify(base));
    expect(Buffer.byteLength(JSON.stringify(issued))).toBeGreaterThan(plainSize);
    expect(acknowledged).toBe(2);
    const deliveryCounts = fixture.receiptCounts();
    for (const variant of ["issued", "full", "passage"] as const) {
      maxEncodedBytes = variant === "issued" ? plainSize : 1;
      const request = { ...args, response_view: variant === "passage" ? "passage" as const : "full" as const,
        include_issued_spans: variant === "issued" };
      const error = await handler(request, fixture.context).then(() => undefined, (failure: unknown) => failure);
      expect(error).toMatchObject({ code: variant === "issued" ? "VALIDATION" : "CONFLICT",
        details: { execution_receipt: { actual: { request_work_units_spent: expect.any(Number) } } } });
      const receipt = (error as { details: { execution_receipt: ConditionalFieldExecutionReceipt } }).details.execution_receipt;
      expect(receipt.actual!.request_work_units_spent!).toBeGreaterThan(initialWork);
      expect(acknowledged).toBe(2);
      expect(fixture.receiptCounts()).toEqual(deliveryCounts);
    }
  } finally { await fixture.close(); }
}, 30_000);

async function sourceWorkerFixture(body: string, count = 1) {
  const directory = await mkdtemp(join(tmpdir(), "alaya-source-delivery-"));
  const filename = join(directory, "alaya.db");
  const { database } = await openSourceSlice(() => {}, filename);
  const records = new SqliteFieldSourceRecordRepo(database, fieldSha256);
  for (let index = 0; index < count; index += 1) records.insert({
    ...hashedOriginalRecord(WS, body, `source-${index}`), scope_class: "project" });
  // Ordinary membership is the accepted native source-index generation, as at daemon startup.
  await publishIndexedGeneration(database, [{ text: body }]);
  const client = createRecallReadWorkerClient({ databaseFilename: filename, workerUrl: builtWorkerUrl, workerCount: 2 })!;
  await client.ready();
  const hooks: { beforeAcknowledgment?: () => void } = {};
  const port = { ...client.conditionalFieldPort,
    acknowledge: async (...args: Parameters<NonNullable<typeof client.conditionalFieldPort.acknowledge>>) => {
      hooks.beforeAcknowledgment?.();
      return await client.conditionalFieldPort.acknowledge!(...args);
    } };
  const service = new RecallService({ ...createDependencies().dependencies, now: () => NOW,
    conditionalFieldPort: port, activeConstraintsPort: client.activeConstraintsPort, readSnapshot: client.readSnapshot });
  const recorder = new TrustStateRecorder({ ready: true, clock: () => NOW, repo: new SqliteTrustStateRepo(database),
    currentSnapshotId: (workspaceId) => snapshotIdFromPin(workspaceId, new SqliteIndexedRecallProjection(database.connection).observablePin(workspaceId)),
    eventPublisher: new EventPublisher({ eventLogRepo: new SqliteEventLogRepo(database),
      runHotStateService: { apply: () => {} }, runtimeNotifier: { notify: async () => {}, notifyEntry: async () => {} } }) });
  const handler = createRecallHandler({ deps: { ...createDeps(), recallService: service, trustStateRecorder: recorder },
    now: () => NOW, generateId: randomUUID, warn: () => {} });
  return { database, client, recorder, handler, hooks, service,
    request: SoulMemorySearchRequestSchema.parse({ query: "needle", max_results: 1, result_kind_view: "source_only",
      scope_class: null, dimension: null, domain_tags: null, protocol_version: 1,
      supported_result_kinds: ["memory_entry", "source_evidence"], supports_source_evidence: true, supports_product_updates: true }),
    context: { workspaceId: WS, runId: RUN, sessionId: RUN, agentTarget: "codex" },
    receiptCounts: () => [
      database.connection.prepare("SELECT COUNT(*) AS n FROM trust_context_delivery").get(),
      database.connection.prepare("SELECT COUNT(*) AS n FROM event_log WHERE event_type = 'memory.delivered'").get()
    ],
    close: async () => { await client.close(); database.close(); closeCachedDatabase(filename); await rm(directory, { recursive: true, force: true }); }
  };
}
