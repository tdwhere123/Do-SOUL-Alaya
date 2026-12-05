import { mkdtemp, rm } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, describe, expect, it, vi } from "vitest";
const isolation = await vi.hoisted(async () => {
  const { installProviderFreeBoundary } = await import("../../../../../../scripts/test-support/provider-free/provider-free-boundary.js");
  return installProviderFreeBoundary();
});
afterAll(() => {
  expect(isolation.violations).toEqual([]);
  isolation.restore();
});

import {
  QueryInterpretationProposalSchema,
  SOURCE_DISCLOSURE_CODEC_VERSION,
  SOURCE_DISCLOSURE_DELTA_CODEC_VERSION,
  SoulMemorySearchRequestSchema,
  SoulMemorySearchResponseSchema,
  hashContentDigest,
  hashSourceRecordId,
  hostSessionContainerKey,
  hostSessionRoundSource,
  sourceDisclosure,
  sourceIndexTarget,
  type HostSessionMessage,
  type HostSourceDependency,
  type SourceRepresentation,
  type SoulMemorySearchResponseWire
} from "@do-soul/alaya-protocol";
import { digestOriginalQuery } from "../../../../../../packages/core/src/recall/conditional-field/query/compile-query-identity.js";
import { QUERY_PROPOSAL_CORE_PRODUCER_ID } from "../../../../../../packages/core/src/recall/conditional-field/query/query-proposal-producer-registry.js";
import {
  EventPublisher,
  RecallService,
  SourceIndexAcquisition,
  SourceIndexBackfill,
  SourceIndexLifecycle,
  createAuditedSourceAdmission,
  fieldContractSha256,
  snapshotIdFromPin
} from "@do-soul/alaya-core";
import { createConditionalFieldObserverReaders } from "../../../runtime/recall-read-worker/observer-operations.js";
import {
  SqliteEventLogRepo,
  SqliteFieldSourceRecordRepo,
  SqliteGardenTaskRepo,
  SqliteRunRepo,
  SqliteSourceIndexRepository,
  SqliteWorkspaceRepo,
  closeCachedDatabase,
  initDatabase,
  prepareIndexedRecallProjection,
  type StorageDatabase
} from "@do-soul/alaya-storage";
import { createDaemonHostSessionCapture, MCP_HOST_SESSION_ISSUER } from "../../../garden/host-session/host-session-capture.js";
import { createRecallHandler } from "../../../mcp-memory/recall/recall-usage-handlers.js";
import { createDaemonFieldComposition } from "../../../runtime/field/field-composition.js";
import { createRecallReadWorkerClient } from "../../../runtime/recall/recall-read-worker-client.js";
import { createDeps } from "../../mcp-memory/tool/mcp-memory-tool-handler-fixture.js";
import { createDependencies } from "../../../../../../packages/core/src/__tests__/recall/recall-service-test-fixtures.js";
import { assertBuiltWorker, builtWorkerUrl } from "./recall-read-worker-client-fixture.js";
import {
  INDEX_BUDGET,
  PROVIDER_FREE_WORKER_IMPORT,
  SIMULATED_CONFIGURATION,
  digest
} from "./source-semantic-index-acquisition.test-support.js";

const WORKSPACE = "workspace-page-delta";
const RUN = "run-page-delta";
const NOW = "2026-09-18T00:00:00.000Z";
const BUDGET = {
  schema_version: 1 as const,
  work_units: 2_000_000,
  memory_bytes: 16_000_000,
  page_budget: 64,
  finalization_reserve: 10_000,
  min_envelope: 10
};

type Environment = {
  readonly database: StorageDatabase;
  readonly filename: string;
  readonly directory: string;
  readonly admission: ReturnType<typeof createAuditedSourceAdmission>;
};

const cleanups: Array<() => Promise<void>> = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

async function createEnvironment(): Promise<Environment> {
  assertBuiltWorker();
  const directory = await mkdtemp(join(tmpdir(), "alaya-page-delta-"));
  const filename = join(directory, "alaya.sqlite");
  const database = initDatabase({ filename });
  await new SqliteWorkspaceRepo(database).create({
    workspace_id: WORKSPACE,
    name: "workspace",
    root_path: directory,
    workspace_kind: "local_repo",
    default_engine_binding: null,
    workspace_state: "active"
  });
  await new SqliteRunRepo(database).create({
    run_id: RUN,
    workspace_id: WORKSPACE,
    title: "run",
    goal: null,
    run_mode: "chat",
    engine_binding_id: null,
    engine_class: null,
    run_state: "idle",
    current_surface_id: null
  });
  const eventLogRepo = new SqliteEventLogRepo(database);
  const field = createDaemonFieldComposition({ database, eventLogRepo });
  const admission = createAuditedSourceAdmission({
    stores: field.stores,
    eventLogRepo,
    runtimeNotifier: { notifyEntry: async () => undefined },
    sha256: fieldContractSha256
  });
  cleanups.push(async () => {
    try {
      database.close();
    } catch {
      // Closed before worker handoff in some scenarios.
    }
    closeCachedDatabase(filename);
    await rm(directory, { recursive: true, force: true });
  });
  return { database, filename, directory, admission };
}

function prepareLexicalAndOpenClient(env: Environment) {
  const records = new SqliteFieldSourceRecordRepo(env.database, fieldContractSha256);
  const repository = new SqliteSourceIndexRepository(env.database, fieldContractSha256);
  for (const row of records.listByWorkspace(WORKSPACE)) {
    const target = {
      kind: "source_evidence" as const,
      workspace_id: WORKSPACE,
      root_kind: "source_record" as const,
      root_id: row.record_id,
      source_version: row.source_version,
      content_digest: row.content_digest,
      evidence_object_id: row.evidence_object_id
    };
    const native = sourceIndexTarget(target, row.source_id, Buffer.byteLength(row.source_body!, "utf8"));
    expect(repository.writeLexical(native, row.source_body!, { work: 100_000, native_bytes: 1_000_000 }).status).toBe("accepted");
  }
  prepareIndexedRecallProjection(env.database);

  process.execArgv.push(PROVIDER_FREE_WORKER_IMPORT);
  let client;
  try {
    client = createRecallReadWorkerClient({
      databaseFilename: env.filename,
      workerUrl: builtWorkerUrl,
      workerCount: 1
    })!;
  } finally {
    process.execArgv.splice(process.execArgv.lastIndexOf(PROVIDER_FREE_WORKER_IMPORT), 1);
  }
  cleanups.push(async () => {
    await client.close();
  });
  return client;
}

function createWireRecallHandler(client: NonNullable<ReturnType<typeof createRecallReadWorkerClient>>) {
  const service = new RecallService({
    ...createDependencies().dependencies,
    now: () => NOW,
    conditionalFieldPort: client.conditionalFieldPort,
    activeConstraintsPort: client.activeConstraintsPort,
    readSnapshot: client.readSnapshot
  });
  return createRecallHandler({
    deps: { ...createDeps(), recallService: service },
    now: () => NOW,
    generateId: randomUUID,
    warn: () => undefined
  });
}

async function admitMessageRecord(
  env: Environment,
  sourceId: string,
  segments: readonly Readonly<{
    readonly occurrenceId: string;
    readonly text: string;
    readonly role: "user" | "assistant";
    readonly semanticDependencies?: (selfRef: {
      source_id: string;
      root_id: string;
      source_version: string;
      content_digest: string;
    }) => readonly HostSourceDependency[];
  }>[],
  representation: SourceRepresentation = { kind: "original_body" }
) {
  const contentBytes = segments.map(segment => segment.text).join("");
  const sourceVersion = representation.kind === "canonical_projection" ? "host-session-v1" : "1";
  const contentDigest = hashContentDigest(contentBytes, fieldContractSha256);
  const rootId = hashSourceRecordId(
    {
      source_id: sourceId,
      source_version: sourceVersion,
      content_digest: contentDigest,
      source_representation: representation
    },
    fieldContractSha256
  );

  let offset = 0;
  const hostOccurrences = segments.map(segment => {
    const end = offset + Buffer.byteLength(segment.text, "utf8");
    const span: readonly [number, number] = [offset, end];
    offset = end;
    const deps = segment.semanticDependencies?.({
      source_id: sourceId,
      root_id: rootId,
      source_version: sourceVersion,
      content_digest: contentDigest
    }) ?? [];
    return {
      occurrence_id: segment.occurrenceId,
      utf8_span: span,
      role: segment.role,
      channel: null,
      author_ref: null,
      container_ref: null,
      upstream_message_ref: null,
      upstream_position: null,
      completeness: "complete" as const,
      fidelity: "original_bytes" as const,
      semantic_dependencies: deps
    };
  });

  const admitted = await env.admission.admit(
    {
      workspace_id: WORKSPACE,
      source_id: sourceId,
      source_version: sourceVersion,
      content_bytes: contentBytes,
      evidence_object_id: null,
      recorded_at: NOW,
      event_time: NOW,
      valid_from: null,
      valid_to: null,
      speaker: "user",
      scope_class: "project",
      source_representation: representation,
      spans: [],
      host_occurrences: hostOccurrences
    },
    {
      workspaceId: WORKSPACE,
      hostCapture: () => ({ namespace: "test", workspace_id: WORKSPACE, producer: "test", basis: "pinned_dataset" })
    }
  );
  return { rootId, sourceId, sourceVersion, contentDigest, admitted };
}

describe("daemon SQLite + built-worker Page-1 Delta + Next packing", () => {
  it("delivers Codec v2 page_delta slots over MCP soul.recall and decodes losslessly through SoulMemorySearchResponseSchema", async () => {
    const env = await createEnvironment();
    for (let i = 0; i < 6; i += 1) {
      const m1 = `needle r${i} ${"a".repeat(490)}`;
      const m2 = `tail r${i} ${"b".repeat(2691)}`;
      await admitMessageRecord(env, `delta-source-${i}`, [
        { occurrenceId: `occ-${i}-0`, role: "user", text: m1 },
        { occurrenceId: `occ-${i}-1`, role: "assistant", text: m2 }
      ]);
    }

    const client = prepareLexicalAndOpenClient(env);
    await client.ready();
    const handler = createWireRecallHandler(client);
    const context = { workspaceId: WORKSPACE, runId: RUN, agentTarget: "codex", sessionId: "session-delta" };
    const baseRequest = SoulMemorySearchRequestSchema.parse({
      query: "needle",
      max_results: 6,
      scope_class: "project",
      dimension: null,
      domain_tags: null,
      result_kind_view: "source_only",
      enumeration_policy: "native_query",
      protocol_version: 1,
      supported_result_kinds: ["memory_entry", "source_evidence"],
      supports_source_evidence: true,
      supports_product_updates: true
    });

    const wirePage1: SoulMemorySearchResponseWire = await handler(baseRequest, context);
    expect(wirePage1.index?.representation.disclosure_codec).toBe("page_delta");
    // Literally 3 slots fit in max_total_tokens=3,000 (~790 B/slot); page_delta widens Page 1 to 5 slots.
    expect(wirePage1.results.length).toBeGreaterThanOrEqual(4);
    expect(Array.isArray(wirePage1.results[0]?.source_disclosure)).toBe(true);
    expect(wirePage1.results[0]?.source_disclosure).toHaveLength(9);
    for (const slot of wirePage1.results.slice(1)) {
      expect(Array.isArray(slot.source_disclosure)).toBe(false);
      expect((slot.source_disclosure as { v: number }).v).toBe(SOURCE_DISCLOSURE_DELTA_CODEC_VERSION);
    }

    for (const index of [0, 1]) {
      expect(wirePage1.results[index]?.source_time).toEqual({ kind: "known", at: NOW });
      const mismatched = wirePage1.results.map((row, i) => index === i
        ? { ...row, source_time: { kind: "unknown", reason: "not_recorded" } } : row);
      expect(SoulMemorySearchResponseSchema.safeParse({ ...wirePage1, results: mismatched }).success).toBe(false);
    }
    const decodedPage1 = SoulMemorySearchResponseSchema.parse(wirePage1);
    expect(decodedPage1.results).toHaveLength(wirePage1.results.length);
    for (const row of decodedPage1.results) {
      expect(Array.isArray(row.source_disclosure)).toBe(true);
      expect(row.source_disclosure?.[0]).toBe(SOURCE_DISCLOSURE_CODEC_VERSION);
    }

    expect(decodedPage1.index?.continuation).not.toBeNull();
    const wirePage2 = await handler(
      SoulMemorySearchRequestSchema.parse({ ...baseRequest, continuation: decodedPage1.index!.continuation }),
      context
    );
    const decodedPage2 = SoulMemorySearchResponseSchema.parse(wirePage2);
    expect(decodedPage2.results.length).toBeGreaterThanOrEqual(1);
    const page1Ids = new Set(decodedPage1.results.map(r => r.target.kind === "source_evidence" ? r.target.root_id : r.object_id));
    const page2Ids = decodedPage2.results.map(r => r.target.kind === "source_evidence" ? r.target.root_id : r.object_id);
    for (const id of page2Ids) {
      expect(page1Ids.has(id)).toBe(false);
    }
  }, 30_000);

  it("applies residual Next extension with SQLite host_occurrence_inventory dependencies and rejects denied prerequisite", async () => {
    const env = await createEnvironment();
    const m1 = `needle user prompt ${"p".repeat(381)}`; // 400 B: [0, 400)
    const m2 = `assistant reply ${"r".repeat(484)}`;    // 500 B: [400, 900)
    const m3 = `later turn ${"l".repeat(1989)}`;        // 2000 B: [900, 2900)
    const basis = await admitMessageRecord(env, "captured-message", [
      { occurrenceId: "captured", role: "user", text: "archived input" }
    ]);
    const allowed = await admitMessageRecord(env, "next-allowed", [
      { occurrenceId: "occ-m1", role: "user", text: m1 },
      {
        occurrenceId: "occ-m2",
        role: "assistant",
        text: m2,
        semanticDependencies: self => [{ ...self, occurrence_id: "occ-m1" }]
      },
      { occurrenceId: "occ-m3", role: "user", text: m3 }
    ], { kind: "canonical_projection", source_record_ids: [basis.rootId] });

    const excerpt = await admitMessageRecord(env, "excerpt", [
      { occurrenceId: "ex-user", role: "user", text: m1.replace("needle", "quartz") },
      { occurrenceId: "ex-assistant", role: "assistant", text: m2 },
      { occurrenceId: "ex-tail", role: "user", text: m3 }
    ], { kind: "retained_excerpt" });

    const protectedBody = "classified prerequisite outside project scope";
    const protectedDigest = hashContentDigest(protectedBody, fieldContractSha256);
    const protectedAdmitted = await env.admission.admit(
      {
        workspace_id: WORKSPACE,
        source_id: "protected-prereq",
        source_version: "1",
        content_bytes: protectedBody,
        evidence_object_id: null,
        recorded_at: NOW,
        event_time: NOW,
        valid_from: null,
        valid_to: null,
        speaker: "user",
        scope_class: "global_core",
        spans: [],
        host_occurrences: [{
          occurrence_id: "occ-protected",
          utf8_span: [0, Buffer.byteLength(protectedBody, "utf8")],
          role: "user",
          channel: null,
          author_ref: null,
          container_ref: null,
          upstream_message_ref: null,
          upstream_position: null,
          completeness: "complete",
          fidelity: "original_bytes",
          semantic_dependencies: []
        }]
      },
      {
        workspaceId: WORKSPACE,
        hostCapture: () => ({ namespace: "test", workspace_id: WORKSPACE, producer: "test", basis: "pinned_dataset" })
      }
    );
    const deniedRef: HostSourceDependency = {
      source_id: "protected-prereq",
      root_id: protectedAdmitted.record.identity,
      source_version: "1",
      content_digest: protectedDigest,
      occurrence_id: "occ-protected"
    };

    const r1 = `obsidian primary prompt ${"e".repeat(376)}`; // 400 B: [0, 400)
    const r2 = `dependent follow ${"f".repeat(383)}`;        // 400 B: [400, 800)
    const r3 = `trailing turn ${"t".repeat(1986)}`;          // 2000 B: [800, 2800)
    const rejected = await admitMessageRecord(env, "next-rejected", [
      { occurrenceId: "occ-r1", role: "user", text: r1 },
      {
        occurrenceId: "occ-r2",
        role: "assistant",
        text: r2,
        semanticDependencies: () => [deniedRef]
      },
      { occurrenceId: "occ-r3", role: "user", text: r3 }
    ]);

    const client = prepareLexicalAndOpenClient(env);
    await client.ready();
    const readersPort = client.conditionalFieldPort;
    const snapshotPin = createConditionalFieldObserverReaders(env.database).snapshotPin!(WORKSPACE);
    const snapshotId = snapshotIdFromPin(WORKSPACE, snapshotPin);

    const makeWorkerRequest = (queryText: string) => ({
      workspace_id: WORKSPACE,
      query_text: queryText,
      budget: { ...BUDGET, page_budget: 1 },
      snapshot_id: snapshotId,
      interpretation_clock: NOW,
      as_of: NOW,
      expires_at: "2099-01-01T00:00:00.000Z",
      authorized_scopes: ["project"],
      enumeration_policy: "native_query" as const,
      result_kind_view: "source_only" as const,
      interpretation_proposal: QueryInterpretationProposalSchema.parse({
        schema_version: 1,
        producer_id: QUERY_PROPOSAL_CORE_PRODUCER_ID,
        original_query_digest: digestOriginalQuery(queryText),
        evidence_conditions: [{ statement: queryText, speaker: "user", anchors: [] }]
      }),
      protocol_version: 1 as const,
      supported_result_kinds: ["memory_entry", "source_evidence"] as const,
      supports_source_evidence: true,
      supports_product_updates: true,
      delivery_budget: { max_total_tokens: 2_000, max_encoded_bytes: 4_000_000 }
    });

    const allowedReq = makeWorkerRequest("needle user prompt");
    const allowedRes = await readersPort.recall(allowedReq);
    expect(allowedRes.index.entries).toHaveLength(1);
    const allowedEntry = allowedRes.index.entries[0]!;
    expect(allowedEntry.target).toMatchObject({
      root_id: allowed.rootId,
      span: { content_start: 0, content_end: 900, content_complete: false, original_complete: false }
    });
    const allowedPreviewKey = Object.keys(allowedRes.previews)[0]!;
    expect(allowedRes.previews[allowedPreviewKey]).toBe(`${m1}${m2}`);
    await readersPort.acknowledge!(allowedRes.preparation_id!, allowedRes.index, new Map(Object.entries(allowedRes.previews)));

    // Payload continuation resumes cleanly from the Next-extended content_end (900).
    const continuedRes = await readersPort.recall({
      ...allowedReq,
      continuation: allowedRes.index.continuation!,
      payload_continuation: {
        schema_version: 1,
        purpose: "payload_expansion",
        target: allowedEntry.target,
        start_offset: 900,
        byte_budget: 512
      }
    });
    const continuedKey = Object.keys(continuedRes.previews)[0]!;
    expect(continuedRes.previews[continuedKey]).toBe(m3.slice(0, 512));

    const excerptRes = await readersPort.recall(makeWorkerRequest("quartz user prompt"));
    expect(excerptRes.index.entries[0]?.target).toMatchObject({
      root_id: excerpt.rootId, span: { content_end: 400, content_complete: false, original_complete: false }
    });
    const rejectedRes = await readersPort.recall(makeWorkerRequest("obsidian primary prompt"));
    expect(rejectedRes.index.entries).toHaveLength(1);
    const rejectedEntry = rejectedRes.index.entries[0]!;
    expect(rejectedEntry.target).toMatchObject({
      root_id: rejected.rootId,
      span: { content_start: 0, content_end: 400, content_complete: false }
    });
    const rejectedPreviewKey = Object.keys(rejectedRes.previews)[0]!;
    expect(rejectedRes.previews[rejectedPreviewKey]).toBe(r1);
    await readersPort.acknowledge!(rejectedRes.preparation_id!, rejectedRes.index, new Map(Object.entries(rejectedRes.previews)));
  }, 30_000);

  it("extends live createDaemonHostSessionCapture 2-message host-session-v1 rounds across the user->assistant boundary on Page 1", async () => {
    const env = await createEnvironment();
    const eventLogRepo = new SqliteEventLogRepo(env.database);
    const field = createDaemonFieldComposition({ database: env.database, eventLogRepo });
    const notifier = { notifyEntry: async () => undefined, notify: async () => undefined };
    const eventPublisher = new EventPublisher({
      eventLogRepo,
      runtimeNotifier: notifier,
      runHotStateService: { apply: async () => undefined }
    });
    const gardenTaskRepo = new SqliteGardenTaskRepo(env.database.connection, eventPublisher);
    const hostCapture = createDaemonHostSessionCapture({
      stores: field.stores,
      eventLogRepo,
      runtimeNotifier: notifier,
      gardenTaskRepo,
      now: () => NOW,
      warn: () => undefined
    });

    const userText = `needle daemon user prompt ${"u".repeat(374)}`;
    const assistantText = `daemon assistant answer ${"a".repeat(426)}`;
    const captured = await hostCapture.capture({
      workspaceId: WORKSPACE,
      runId: RUN,
      issuer: MCP_HOST_SESSION_ISSUER,
      request: {
        container: { scope: "session", id: "live-host-session-complete" },
        messages: [
          {
            message_id: "hs-u0",
            position: 0,
            role: "user",
            content: userText,
            completeness: "complete",
            fidelity: "original_bytes",
            host_reported_at: NOW,
            semantic_dependencies: []
          },
          {
            message_id: "hs-a1",
            position: 1,
            role: "assistant",
            content: assistantText,
            completeness: "complete",
            fidelity: "original_bytes",
            host_reported_at: NOW,
            semantic_dependencies: []
          }
        ],
        closes_tail: true
      }
    });
    expect(captured.admitted_round_count).toBe(1);

    const client = prepareLexicalAndOpenClient(env);
    await client.ready();
    const handler = createWireRecallHandler(client);
    const context = { workspaceId: WORKSPACE, runId: RUN, agentTarget: "codex", sessionId: "session-live-hs" };
    const response = await handler(SoulMemorySearchRequestSchema.parse({
      query: "needle daemon user prompt",
      query_coordinates: {
        evidence_conditions: [{ statement: "needle daemon user prompt", speaker: "user", anchors: ["needle"] }]
      },
      max_results: 4,
      scope_class: "project",
      dimension: null,
      domain_tags: null,
      result_kind_view: "source_only",
      enumeration_policy: "native_query",
      protocol_version: 1,
      supported_result_kinds: ["memory_entry", "source_evidence"],
      supports_source_evidence: true,
      supports_product_updates: true
    }), context);

    expect(response.results).toHaveLength(1);
    const expectedBody = `User: ${userText}\nAssistant: ${assistantText}`;
    const expectedBytes = Buffer.byteLength(expectedBody, "utf8");
    const row = response.results[0]!;
    expect(row.content_preview).toBe(expectedBody);
    expect(row.source_time).toEqual({ kind: "known", at: NOW });
    expect(row.target).toMatchObject({
      kind: "source_evidence",
      span: {
        content_start: 0,
        content_end: expectedBytes,
        retained_extent: "body",
        original_complete: false
      }
    });
    const decoded = SoulMemorySearchResponseSchema.parse(response);
    expect(sourceDisclosure(decoded.results[0]!.source_disclosure!).source_representation).toBeUndefined();
  }, 30_000);

  it("refuses Next extension across a middle excerpt occurrence in host-session-v1 rounds", async () => {
    const env = await createEnvironment();
    const eventLogRepo = new SqliteEventLogRepo(env.database);
    const field = createDaemonFieldComposition({ database: env.database, eventLogRepo });
    const notifier = { notifyEntry: async () => undefined, notify: async () => undefined };
    const eventPublisher = new EventPublisher({
      eventLogRepo,
      runtimeNotifier: notifier,
      runHotStateService: { apply: async () => undefined }
    });
    const gardenTaskRepo = new SqliteGardenTaskRepo(env.database.connection, eventPublisher);
    const hostCapture = createDaemonHostSessionCapture({
      stores: field.stores,
      eventLogRepo,
      runtimeNotifier: notifier,
      gardenTaskRepo,
      now: () => NOW,
      warn: () => undefined
    });

    // 1. Live createDaemonHostSessionCapture with [complete user, excerpt assistant] refuses to extend to the excerpt.
    const capUser = `topaz amethyst quartz ${"u".repeat(378)}`;
    const capExcerpt = `excerpt assistant reply ${"e".repeat(250)}`;
    await hostCapture.capture({
      workspaceId: WORKSPACE,
      runId: RUN,
      issuer: MCP_HOST_SESSION_ISSUER,
      request: {
        container: { scope: "session", id: "live-host-session-excerpt-pair" },
        messages: [
          {
            message_id: "ex-pair-u0",
            position: 0,
            role: "user",
            content: capUser,
            completeness: "complete",
            fidelity: "original_bytes",
            host_reported_at: NOW,
            semantic_dependencies: []
          },
          {
            message_id: "ex-pair-a1",
            position: 1,
            role: "assistant",
            content: capExcerpt,
            completeness: "excerpt",
            fidelity: "normalized",
            host_reported_at: NOW,
            semantic_dependencies: []
          }
        ],
        closes_tail: true
      }
    });

    // 2. A 3-message [complete user, excerpt assistant, complete user] host-session-v1 round
    //    must refuse to jump from occ[0] across occ[1] (excerpt) to occ[2].end.
    const container = { scope: "session", id: "live-host-session-3msg-excerpt" };
    const containerKey = hostSessionContainerKey(container, fieldContractSha256);
    const m0 = `beryl jasper cobalt ${"z".repeat(380)}`;
    const m1 = `middle excerpt one ${"m".repeat(200)}`;
    const m2 = `final complete two ${"f".repeat(220)}`;
    const messages: readonly HostSessionMessage[] = [
      {
        message_id: "m3-0",
        position: 0,
        role: "user",
        content: m0,
        completeness: "complete",
        fidelity: "original_bytes",
        host_reported_at: NOW,
        semantic_dependencies: []
      },
      {
        message_id: "m3-1",
        position: 1,
        role: "assistant",
        content: m1,
        completeness: "excerpt",
        fidelity: "normalized",
        host_reported_at: NOW,
        semantic_dependencies: []
      },
      {
        message_id: "m3-2",
        position: 2,
        role: "user",
        content: m2,
        completeness: "complete",
        fidelity: "original_bytes",
        host_reported_at: NOW,
        semantic_dependencies: []
      }
    ];
    const rendered = hostSessionRoundSource(container, containerKey, 0, messages);
    const admittedThree = await env.admission.admit(
      {
        workspace_id: WORKSPACE,
        source_id: rendered.source_id,
        source_version: rendered.source_version,
        content_bytes: rendered.content,
        evidence_object_id: null,
        recorded_at: NOW,
        event_time: rendered.event_time,
        valid_from: null,
        valid_to: null,
        scope_class: "project",
        spans: [],
        host_occurrences: rendered.occurrences
      },
      { workspaceId: WORKSPACE, hostCapture: MCP_HOST_SESSION_ISSUER.binding }
    );

    const client = prepareLexicalAndOpenClient(env);
    await client.ready();
    const handler = createWireRecallHandler(client);
    const context = { workspaceId: WORKSPACE, runId: RUN, agentTarget: "codex", sessionId: "session-excerpt-hs" };

    const pairRes = await handler(SoulMemorySearchRequestSchema.parse({
      query: "topaz amethyst quartz",
      query_coordinates: {
        evidence_conditions: [{ statement: "topaz amethyst quartz", speaker: "user", anchors: ["topaz"] }]
      },
      max_results: 4,
      scope_class: "project",
      dimension: null,
      domain_tags: null,
      result_kind_view: "source_only",
      enumeration_policy: "native_query",
      protocol_version: 1,
      supported_result_kinds: ["memory_entry", "source_evidence"],
      supports_source_evidence: true,
      supports_product_updates: true
    }), context);
    expect(pairRes.results).toHaveLength(1);
    expect(pairRes.results[0]!.content_preview).toBe(`User: ${capUser}`);

    const threeRes = await handler(SoulMemorySearchRequestSchema.parse({
      query: "beryl jasper cobalt",
      query_coordinates: {
        evidence_conditions: [{ statement: "beryl jasper cobalt", speaker: "user", anchors: ["beryl"] }]
      },
      max_results: 4,
      scope_class: "project",
      dimension: null,
      domain_tags: null,
      result_kind_view: "source_only",
      enumeration_policy: "native_query",
      protocol_version: 1,
      supported_result_kinds: ["memory_entry", "source_evidence"],
      supports_source_evidence: true,
      supports_product_updates: true
    }), context);
    expect(threeRes.results).toHaveLength(1);
    const expectedPrefix = `User: ${m0}`;
    expect(threeRes.results[0]!.content_preview).toBe(expectedPrefix);
    expect(threeRes.results[0]!.target).toMatchObject({
      kind: "source_evidence",
      root_id: admittedThree.record.identity,
      span: {
        content_start: 0,
        content_end: Buffer.byteLength(expectedPrefix, "utf8"),
        content_complete: false,
        original_complete: false
      }
    });
  }, 30_000);

  it("blocks Next across a zero-width [400, 400] excerpt while allowing [0, 400] -> [0, 900] with a trailing [900, 900] excerpt", async () => {
    const env = await createEnvironment();
    const m1 = `amber zircon beryl ${"a".repeat(381)}`; // 400 B
    const m2 = `reply two ${"b".repeat(490)}`;          // 500 B -> end 900
    const m3 = `tail three ${"c".repeat(1989)}`;        // 2000 B -> end 2900
    const b1 = Buffer.byteLength(m1, "utf8");
    const b2 = b1 + Buffer.byteLength(m2, "utf8");
    const b3 = b2 + Buffer.byteLength(m3, "utf8");
    expect(b1).toBe(400);
    expect(b2).toBe(900);

    const admitWithZeroWidth = async (
      sourceId: string,
      firstMessage: string,
      emptyOffset: number
    ) => {
      const contentBytes = `${firstMessage}${m2}${m3}`;
      const occurrences = emptyOffset === b1
        ? [
          {
            occurrence_id: `${sourceId}-m1`, utf8_span: [0, b1] as const, role: "user", channel: null,
            author_ref: null, container_ref: null, upstream_message_ref: null, upstream_position: 0,
            completeness: "complete" as const, fidelity: "original_bytes" as const, semantic_dependencies: []
          },
          {
            occurrence_id: `${sourceId}-empty`, utf8_span: [b1, b1] as const, role: "assistant", channel: null,
            author_ref: null, container_ref: null, upstream_message_ref: null, upstream_position: 1,
            completeness: "excerpt" as const, fidelity: "normalized" as const
          },
          {
            occurrence_id: `${sourceId}-m2`, utf8_span: [b1, b2] as const, role: "assistant", channel: null,
            author_ref: null, container_ref: null, upstream_message_ref: null, upstream_position: 2,
            completeness: "complete" as const, fidelity: "original_bytes" as const, semantic_dependencies: []
          },
          {
            occurrence_id: `${sourceId}-m3`, utf8_span: [b2, b3] as const, role: "user", channel: null,
            author_ref: null, container_ref: null, upstream_message_ref: null, upstream_position: 3,
            completeness: "complete" as const, fidelity: "original_bytes" as const, semantic_dependencies: []
          }
        ]
        : [
          {
            occurrence_id: `${sourceId}-m1`, utf8_span: [0, b1] as const, role: "user", channel: null,
            author_ref: null, container_ref: null, upstream_message_ref: null, upstream_position: 0,
            completeness: "complete" as const, fidelity: "original_bytes" as const, semantic_dependencies: []
          },
          {
            occurrence_id: `${sourceId}-m2`, utf8_span: [b1, b2] as const, role: "assistant", channel: null,
            author_ref: null, container_ref: null, upstream_message_ref: null, upstream_position: 1,
            completeness: "complete" as const, fidelity: "original_bytes" as const, semantic_dependencies: []
          },
          {
            occurrence_id: `${sourceId}-empty`, utf8_span: [b2, b2] as const, role: "assistant", channel: null,
            author_ref: null, container_ref: null, upstream_message_ref: null, upstream_position: 2,
            completeness: "excerpt" as const, fidelity: "normalized" as const
          },
          {
            occurrence_id: `${sourceId}-m3`, utf8_span: [b2, b3] as const, role: "user", channel: null,
            author_ref: null, container_ref: null, upstream_message_ref: null, upstream_position: 3,
            completeness: "complete" as const, fidelity: "original_bytes" as const, semantic_dependencies: []
          }
        ];
      return env.admission.admit(
        {
          workspace_id: WORKSPACE,
          source_id: sourceId,
          source_version: "1",
          content_bytes: contentBytes,
          evidence_object_id: null,
          recorded_at: NOW,
          event_time: NOW,
          valid_from: null,
          valid_to: null,
          speaker: "user",
          scope_class: "project",
          source_representation: { kind: "original_body" },
          spans: [],
          host_occurrences: occurrences
        },
        {
          workspaceId: WORKSPACE,
          hostCapture: () => ({ namespace: "test", workspace_id: WORKSPACE, producer: "test", basis: "pinned_dataset" })
        }
      );
    };

    const blockedText = `amber zircon blocked ${"a".repeat(379)}`;
    expect(Buffer.byteLength(blockedText, "utf8")).toBe(b1);
    const blockedAdmitted = await admitWithZeroWidth("zw-blocked", blockedText, b1);
    const trailingAdmitted = await admitWithZeroWidth("zw-trailing", m1, b2);

    const client = prepareLexicalAndOpenClient(env);
    await client.ready();
    const handler = createWireRecallHandler(client);
    const context = { workspaceId: WORKSPACE, runId: RUN, agentTarget: "codex", sessionId: "session-zw" };

    const blockedRes = await handler(SoulMemorySearchRequestSchema.parse({
      query: "amber zircon blocked",
      query_coordinates: {
        evidence_conditions: [{ statement: "amber zircon blocked", speaker: "user", anchors: ["amber"] }]
      },
      max_results: 1,
      scope_class: "project",
      dimension: null,
      domain_tags: null,
      result_kind_view: "source_only",
      enumeration_policy: "native_query",
      protocol_version: 1,
      supported_result_kinds: ["memory_entry", "source_evidence"],
      supports_source_evidence: true,
      supports_product_updates: true
    }), context);
    expect(blockedRes.results).toHaveLength(1);
    expect(blockedRes.results[0]!.content_preview).toBe(blockedText);
    expect(blockedRes.results[0]!.target).toMatchObject({
      kind: "source_evidence",
      root_id: blockedAdmitted.record.identity,
      span: { content_start: 0, content_end: b1, content_complete: false }
    });

    const trailingRes = await handler(SoulMemorySearchRequestSchema.parse({
      query: "amber zircon beryl",
      query_coordinates: {
        evidence_conditions: [{ statement: "amber zircon beryl", speaker: "user", anchors: ["amber"] }]
      },
      max_results: 1,
      scope_class: "project",
      dimension: null,
      domain_tags: null,
      result_kind_view: "source_only",
      enumeration_policy: "native_query",
      protocol_version: 1,
      supported_result_kinds: ["memory_entry", "source_evidence"],
      supports_source_evidence: true,
      supports_product_updates: true
    }), context);
    expect(trailingRes.results).toHaveLength(1);
    expect(trailingRes.results[0]!.content_preview).toBe(`${m1}${m2}`);
    expect(trailingRes.results[0]!.target).toMatchObject({
      kind: "source_evidence",
      root_id: trailingAdmitted.record.identity,
      span: { content_start: 0, content_end: b2, content_complete: false }
    });
  }, 30_000);

  it("preserves extended text, target.span, and navigation.evidence_variant.support_span across narrowed reprojection in the built worker", async () => {
    const env = await createEnvironment();
    const m1 = `needle lead ${"a".repeat(244)}`;   // 256 B: [0, 256)
    const m2 = `HIT target ${"b".repeat(373)}`;    // 384 B: [256, 640)
    const m3 = `later tail ${"c".repeat(1989)}`;   // 2000 B: [640, 2640)
    expect(Buffer.byteLength(m1, "utf8")).toBe(256);
    expect(Buffer.byteLength(m2, "utf8")).toBe(384);

    const coreHit = await admitMessageRecord(env, "reproj-core-hit", [
      { occurrenceId: "occ-core-m1", role: "user", text: m1 },
      { occurrenceId: "occ-core-m2", role: "assistant", text: m2 },
      { occurrenceId: "occ-core-m3", role: "user", text: m3 }
    ]);

    for (let i = 0; i < 9; i += 1) {
      const f1 = `needle filler ${i} ${"f".repeat(303)}`; // 320 B
      const f2 = `tail filler ${i} ${"t".repeat(1985)}`;
      await admitMessageRecord(env, `reproj-filler-${i}`, [
        { occurrenceId: `occ-f-${i}-0`, role: "user", text: f1 },
        { occurrenceId: `occ-f-${i}-1`, role: "assistant", text: f2 }
      ]);
    }

    const records = new SqliteFieldSourceRecordRepo(env.database, fieldContractSha256);
    const repository = new SqliteSourceIndexRepository(env.database, fieldContractSha256);
    for (const row of records.listByWorkspace(WORKSPACE)) {
      const target = {
        kind: "source_evidence" as const,
        workspace_id: WORKSPACE,
        root_kind: "source_record" as const,
        root_id: row.record_id,
        source_version: row.source_version,
        content_digest: row.content_digest,
        evidence_object_id: row.evidence_object_id
      };
      const native = sourceIndexTarget(target, row.source_id, Buffer.byteLength(row.source_body!, "utf8"));
      expect(repository.writeLexical(native, row.source_body!, { work: 100_000, native_bytes: 1_000_000 }).status).toBe("accepted");
    }

    const config = {
      ...SIMULATED_CONFIGURATION,
      profile: { ...SIMULATED_CONFIGURATION.profile, window_bytes: 128 }
    };
    const lifecycle = new SourceIndexLifecycle(repository, fieldContractSha256);
    const selection = lifecycle.select(WORKSPACE, config);
    const generation = lifecycle.begin(selection);
    const captured = lifecycle.capture(WORKSPACE, generation.generation_id, 128, INDEX_BUDGET);
    expect(captured.generation.enumeration_complete).toBe(true);
    const targets = repository.listTargets(WORKSPACE, generation.generation_id, null, 128);
    expect(targets).toHaveLength(10);

    const backfill = new SourceIndexBackfill(lifecycle);
    const backfillBinding = {
      status: "ready" as const,
      profile: selection.configuration.profile,
      profile_id: selection.profile_id,
      embedInputs: async (inputs: readonly { input_id: string; text: string; role: "query" | "passage" }[]) =>
        inputs.map(input => ({
          status: "embedded" as const,
          input_id: input.input_id,
          input_digest: digest(input.text),
          vector: new Float32Array(input.text.startsWith("HIT target ") ? [1, 0, 0] : [0, 1, 0]),
          token_count: 2,
          truncated: false as const
        }))
    };
    for (const target of targets) {
      const step = await backfill.step({
        selection,
        generation_id: generation.generation_id,
        binding: backfillBinding,
        budget: { ...INDEX_BUDGET, model_inputs: 128, input_bytes: 1_000_000, max_body_bytes: 1_000_000 },
        deadline_ms: Date.now() + 60_000,
        signal: new AbortController().signal,
        root_key: target.root_key
      });
      expect(step.status).toBe("root_complete");
    }
    expect(lifecycle.publish(WORKSPACE, generation.generation_id)).toEqual({ status: "accepted" });
    prepareIndexedRecallProjection(env.database);

    const prepareSourceQuery = async (input: {
      navigation: string;
      supplemental_navigation?: string;
      signal: AbortSignal;
      remainingMs: () => number;
    }) => {
      const state = repository.state(WORKSPACE);
      return SourceIndexAcquisition.prepareQuery({
        ...input,
        selection: "selection" in state ? state.selection : null,
        bind: async () => ({
          status: "ready" as const,
          profile: selection.configuration.profile,
          profile_id: selection.profile_id,
          embedInputs: async inputs => inputs.map(item => ({
            status: "embedded" as const,
            input_id: item.input_id,
            input_digest: digest(item.text),
            vector: new Float32Array([1, 0, 0]),
            token_count: 2,
            truncated: false as const
          }))
        })
      });
    };

    process.execArgv.push(PROVIDER_FREE_WORKER_IMPORT);
    let client;
    try {
      client = createRecallReadWorkerClient({
        databaseFilename: env.filename,
        workerUrl: builtWorkerUrl,
        workerCount: 1,
        prepareSourceQuery
      })!;
    } finally {
      process.execArgv.splice(process.execArgv.lastIndexOf(PROVIDER_FREE_WORKER_IMPORT), 1);
    }
    cleanups.push(async () => {
      await client.close();
    });
    await client.ready();

    const handler = createWireRecallHandler(client);
    const context = { workspaceId: WORKSPACE, runId: RUN, agentTarget: "codex", sessionId: "session-reproj-m2" };
    const response = await handler(SoulMemorySearchRequestSchema.parse({
      query: "needle",
      query_coordinates: {
        evidence_conditions: [{ statement: "needle", speaker: "user", anchors: ["needle"] }]
      },
      max_results: 10,
      scope_class: "project",
      dimension: null,
      domain_tags: null,
      result_kind_view: "source_only",
      enumeration_policy: "native_query",
      protocol_version: 1,
      supported_result_kinds: ["memory_entry", "source_evidence"],
      supports_source_evidence: true,
      supports_product_updates: true
    }), context);

    expect(response.index?.representation.disclosure_codec).toBe("page_delta");
    expect(response.results.length).toBeGreaterThan(4);
    expect(response.results.length).toBeLessThan(10);

    const coreResult = response.results.find(r => r.target.kind === "source_evidence" && r.target.root_id === coreHit.rootId);
    const coreEntry = response.index?.entries.find(e => e.target.kind === "source_evidence" && e.target.root_id === coreHit.rootId);
    expect(coreResult?.content_preview).toBe(`${m1}${m2}`);
    expect(coreResult?.target).toMatchObject({
      kind: "source_evidence",
      root_id: coreHit.rootId,
      span: { content_start: 0, content_end: 640, content_complete: false }
    });
    expect(coreEntry?.target).toMatchObject({
      kind: "source_evidence",
      root_id: coreHit.rootId,
      span: { content_start: 0, content_end: 640, content_complete: false }
    });
    expect(coreEntry?.navigation?.evidence_variant?.support_span).toEqual({
      start_byte: 0,
      end_byte: 640
    });
    SoulMemorySearchResponseSchema.parse(response);
  }, 30_000);
});
