import { randomUUID } from "node:crypto";
import { afterEach, expect, it } from "vitest";
import {
  AlayaError,
  BoundSourceStatementSchema,
  SoulMemorySearchRequestSchema,
  SoulMemorySearchResponseSchema,
  sourceIndexTarget,
  type HostSessionMessage
} from "@do-soul/alaya-protocol";
import { RecallService, fieldContractSha256 } from "@do-soul/alaya-core";
import {
  SqliteFieldSourceRecordRepo,
  SqliteSourceIndexRepository,
  SqliteSourceRootRecallReader,
  SqliteEvidenceCapsuleRepo,
  prepareIndexedRecallProjection
} from "@do-soul/alaya-storage";
import {
  createDaemonHostSessionCapture
} from "../../../../../core-daemon/src/garden/host-session/host-session-capture.js";
import {
  STATEMENT_SESSION_IDLE_MS
} from "../../../../../core-daemon/src/garden/statement-session/statement-session-closure.js";
import {
  createRecallHandler
} from "../../../../../core-daemon/src/mcp-memory/recall/recall-usage-handlers.js";
import {
  createRecallReadWorkerClient
} from "../../../../../core-daemon/src/runtime/recall/recall-read-worker-client.js";
import {
  RUN, WORKSPACE, createStatementSessionEnvironment
} from "../../../../../core-daemon/src/__tests__/garden/statement-session-fixture.js";
import {
  createDeps
} from "../../../../../core-daemon/src/__tests__/mcp-memory/tool/mcp-memory-tool-handler-fixture.js";
import {
  assertBuiltWorker, builtWorkerUrl
} from "../../../../../core-daemon/src/__tests__/runtime/recall/recall-read-worker-client-fixture.js";
import {
  createDependencies
} from "../../../../../../packages/core/src/__tests__/recall/recall-service-test-fixtures.js";
import { buildOfficialApiSourceCorpus } from "@do-soul/alaya-soul";
import {
  buildLongMemEvalRoundMessages, pairSessionIntoRounds, type LongMemEvalQuestion
} from "../../../datasets/longmemeval/ingestion/dataset.js";
import {
  captureLongMemEvalWindow, createLongMemEvalHostSessionIssuer, importLongMemEvalQuestion, longMemEvalHostSessionRequests
} from "../../../datasets/longmemeval/ingestion/host-session-import.js";
import { prepareRecordedStatementIndex } from "../../support/recorded-statement-index.js";
import { createTestLongMemEvalDatasetAuthority } from "./test-dataset-authority.js";

type Environment = Awaited<ReturnType<typeof createStatementSessionEnvironment>>;
const environments: Environment[] = [];
afterEach(async () => { for (const environment of environments.splice(0)) await environment.close(); });
const QUERY_BUDGET = { work_units: 1000000, memory_bytes: 16 * 1024 * 1024 };

const question = {
  question_id: "equivalence-q", question_type: "multi-session", question: "Where does the user's greyhound sleep?",
  answer: "on the blue sofa", question_date: "2023/09/13 (Wed) 09:00", answer_session_ids: ["s-a"],
  haystack_session_ids: ["s-a", "s-b"], haystack_dates: ["2023/09/11 (Mon) 08:30", "2023/09/12 (Tue) 19:05"],
  haystack_sessions: [
    [{ role: "user", content: "I adopted a greyhound named Comet." }, { role: " Assistant ", content: "Congratulations on Comet." },
      { role: "user", content: "He sleeps on the\n blue  sofa." }, { role: "assistant", content: "That sounds cosy." },
      { role: "user", content: "Comet finished his first marathon walk 雪." }],
    [{ role: "assistant", content: "Welcome back." }, { role: "user", content: "My sister Ana visits Lisbon in May." },
      { role: "assistant", content: "Enjoy the visit." }]
  ]
} satisfies LongMemEvalQuestion;
const sha256 = "b".repeat(64);
const dataset = { questions: [question], sha256, checksumSource: "authored-fixture", sourcePath: "authored-fixture",
  promotionAuthority: createTestLongMemEvalDatasetAuthority({ datasetSha256: sha256, questionInputs: [question],
    assignments: [{ question_id: question.question_id, dataset_cohort: "answerable" }] }) };
const userStatements = (text: string) => /^(I |He |Comet |My )/u.test(text) ? [{ text: `The user said: ${text}`, relation: "life" }] : [];

async function environment(): Promise<Environment> {
  const created = await createStatementSessionEnvironment();
  environments.push(created);
  return created;
}

/** An attached host reports each completed exchange, re-sending the previous message as overlap, and
 * closes the conversation when it ends; an unclosed tail would wait for the idle sweep and only its
 * round's receipt time would differ. */
async function captureThroughMcp(env: Environment): Promise<void> {
  for (const session of longMemEvalHostSessionRequests(question)) {
    const messages: readonly HostSessionMessage[] = session.requests.flatMap(request => request.messages);
    const container = session.requests[0]!.container;
    for (let end = 2; end <= messages.length + 1; end += 2) {
      const last = end >= messages.length;
      await env.capture({ container, messages: messages.slice(Math.max(0, end - 3), Math.min(end, messages.length)),
        ...(last ? { closes_tail: true } : {}) });
    }
  }
}

async function settle(env: Environment): Promise<void> {
  env.advance(STATEMENT_SESSION_IDLE_MS);
  for (let pass = 0; pass < 4; pass++) await env.processSession(env.provider(userStatements));
}

/** Every durable product of capture and statement publication that a reader can observe. */
function observe(env: Environment) {
  const db = env.database.connection;
  const records = new SqliteFieldSourceRecordRepo(env.database, fieldContractSha256);
  const roots = db.prepare(`SELECT record_id, source_id, source_version, content_digest, source_body, event_time, recorded_at,
    speaker, scope_class FROM source_records ORDER BY source_id`).all() as { record_id: string; source_version: string; event_time: string; source_body: string;
    content_digest: string }[];
  const inventories = roots.map(root => records.readHostInventory({ workspaceId: WORKSPACE, recordId: root.record_id,
    sourceVersion: root.source_version, contentDigest: root.content_digest, authorizedScopes: ["project"],
    nativeByteLimit: 65536, workLimit: 262144, memoryLimit: 262144 }).inventory);
  const { index, targets } = prepareRecordedStatementIndex(env.database, WORKSPACE);
  return {
    roots,
    occurrences: inventories.map(inventory => inventory?.occurrences),
    issuers: inventories.map(inventory => inventory?.issuer),
    requests: [...env.requests].sort((left, right) => left.session_id.localeCompare(right.session_id)
      || left.chunk_index - right.chunk_index),
    statements: (db.prepare("SELECT gist FROM evidence_capsules WHERE gist LIKE '{%' ORDER BY gist").all() as { gist: string }[])
      .map(row => BoundSourceStatementSchema.parse(JSON.parse(row.gist))),
    memories: db.prepare("SELECT content, dimension, run_id FROM memory_entries ORDER BY content").all(),
    sessions: db.prepare(`SELECT status, json_extract(payload_json, '$.container_key') AS container_key,
      json_extract(payload_json, '$.chunk_index') AS chunk_index, json_extract(payload_json, '$.run_id') AS run_id
      FROM garden_tasks WHERE kind = 'source_statement_session' ORDER BY container_key, chunk_index`).all(),
    sourceIndex: targets,
    lexical: index.readLexicalCandidates(WORKSPACE, "sofa", 10, QUERY_BUDGET).candidates
      .map(row => [row.source.target, row.source.auxiliary ?? null])
  };
}

it("produces identical roots, occurrences, times, requests, statements and SourceIndex rows from the MCP entry and the bench import",
  { timeout: 60_000 }, async () => {
    const mcp = await environment(), bench = await environment();
    await captureThroughMcp(mcp);
    const issuer = createLongMemEvalHostSessionIssuer(dataset);
    await importLongMemEvalQuestion((request, named) => bench.hostSessionCapture.capture({ workspaceId: WORKSPACE, runId: RUN,
      request, issuer: named }), question, issuer);
    await settle(mcp);
    await settle(bench);

    const viaMcp = observe(mcp), viaBench = observe(bench);
    expect(viaMcp.roots).toHaveLength(5);
    expect(viaMcp.roots.map(root => root.event_time).sort()).toEqual([
      "2023-09-11T08:30:00.000Z", "2023-09-11T08:30:00.000Z", "2023-09-11T08:30:00.000Z",
      "2023-09-12T19:05:00.000Z", "2023-09-12T19:05:00.000Z"]);
    expect(viaMcp.statements.length).toBeGreaterThan(0);
    expect(viaMcp.lexical.length).toBeGreaterThan(0);
    const { issuers: mcpIssuers, ...mcpProducts } = viaMcp, { issuers: benchIssuers, ...benchProducts } = viaBench;
    expect(mcpProducts).toEqual(benchProducts);
    // Round bodies are byte-identical to the census rendering; only source ids and versions change.
    const census = question.haystack_sessions.flatMap((session, sessionIndex) => pairSessionIntoRounds(session).map(round =>
      buildOfficialApiSourceCorpus(round.content.trim(), buildLongMemEvalRoundMessages(session, round, `s${sessionIndex}`))));
    expect(viaBench.roots.map(root => root.source_body).sort()).toEqual(census.sort());
    // Only who asserts the host facts differs.
    expect(new Set(mcpIssuers.map(row => `${row?.producer}/${row?.basis}`))).toEqual(new Set(["mcp-host-session/host_session"]));
    expect(new Set(benchIssuers.map(row => `${row?.producer}/${row?.basis}`)))
      .toEqual(new Set(["longmemeval-structured-source/pinned_dataset"]));
  });

it("imports a session larger than one request window and an over-limit message as an honest excerpt", () => {
  const long = { ...question, haystack_sessions: [Array.from({ length: 70 }, (_, index) => ({
    role: index % 2 === 0 ? "user" : "assistant", content: index === 3 ? "x".repeat(20_000) : `Message ${index}.` }))] };
  const [session] = longMemEvalHostSessionRequests({ ...long, haystack_dates: [question.haystack_dates[0]!] });
  expect(session!.requests.map(request => [request.messages.length, request.closes_tail ?? false])).toEqual([[64, false], [6, true]]);
  const completeMessages = session!.requests.flatMap(request => request.messages).filter((_, index) => index !== 3);
  expect(completeMessages.every(message => message.completeness === "complete"
    && Array.isArray(message.semantic_dependencies) && message.semantic_dependencies.length === 0)).toBe(true);
  const excerpt = session!.requests[0]!.messages[3]!;
  expect(excerpt).toMatchObject({ completeness: "excerpt", fidelity: "original_bytes" });
  expect("semantic_dependencies" in excerpt).toBe(false);
  expect(excerpt.semantic_dependencies).toBeUndefined();
  expect(Buffer.byteLength(excerpt.content, "utf8")).toBe(16_384);
});

it("extends Page 1 into the assistant reply via extendNextMessageBoundary for imported LongMemEval rounds, and refuses excerpt rounds or complete rounds without semantic_dependencies", async () => {
  assertBuiltWorker();
  const env = await environment();
  const hostCapture = createDaemonHostSessionCapture({
    stores: env.field.stores,
    eventLogRepo: env.eventLogRepo,
    runtimeNotifier: { notifyEntry: async () => undefined },
    gardenTaskRepo: env.gardenTaskRepo,
    now: env.now,
    warn: () => undefined
  });

  const userText = `amber zircon lmecomplete ${"u".repeat(850)}`;
  const assistantText = `assistant reply gold-answer-42 ${"a".repeat(300)}`;
  const boundaryQuestion: LongMemEvalQuestion = {
    question_id: "boundary-q",
    question_type: "single-session-assistant",
    question: "What is the gold answer?",
    answer: "gold-answer-42",
    question_date: "2023/09/13 (Wed) 09:00",
    answer_session_ids: ["s-boundary"],
    haystack_session_ids: ["s-boundary"],
    haystack_dates: ["2023/09/11 (Mon) 08:30"],
    haystack_sessions: [[
      { role: "user", content: userText },
      { role: "assistant", content: assistantText }
    ]]
  };
  const boundaryDataset = {
    questions: [boundaryQuestion],
    sha256,
    checksumSource: "authored-fixture",
    sourcePath: "authored-fixture",
    promotionAuthority: createTestLongMemEvalDatasetAuthority({
      datasetSha256: sha256,
      questionInputs: [boundaryQuestion],
      assignments: [{ question_id: boundaryQuestion.question_id, dataset_cohort: "answerable" }]
    })
  };
  const issuer = createLongMemEvalHostSessionIssuer(boundaryDataset);
  await importLongMemEvalQuestion(
    (request, named) => hostCapture.capture({ workspaceId: WORKSPACE, runId: RUN, request, issuer: named }),
    boundaryQuestion,
    issuer
  );

  // Also capture a (complete user, excerpt assistant) round where semantic_dependencies is omitted on the excerpt.
  const excerptUser = `quartz topaz lmeexcerpt ${"x".repeat(500)}`;
  const excerptAssistant = `truncated assistant reply ${"y".repeat(250)}`;
  await hostCapture.capture({
    workspaceId: WORKSPACE,
    runId: RUN,
    issuer,
    request: {
      container: { scope: "longmemeval_s", id: "boundary-excerpt:s0" },
      messages: [
        {
          message_id: "boundary-excerpt:s0:m0",
          position: 0,
          role: "user",
          content: excerptUser,
          completeness: "complete",
          fidelity: "original_bytes",
          host_reported_at: "2023-09-11T08:30:00.000Z",
          semantic_dependencies: []
        },
        {
          message_id: "boundary-excerpt:s0:m1",
          position: 1,
          role: "assistant",
          content: excerptAssistant,
          completeness: "excerpt",
          fidelity: "original_bytes",
          host_reported_at: "2023-09-11T08:30:00.000Z"
        }
      ],
      closes_tail: true
    }
  });

  // Also capture a (complete user, complete assistant) round with semantic_dependencies omitted
  // so source-admission emits a message boundary and extendNextMessageBoundary reaches nextExtensionDependenciesSafe.
  const noDepUser = `cobalt beryl lmenodep ${"u".repeat(500)}`;
  const noDepAssistant = `complete assistant reply without deps ${"a".repeat(250)}`;
  const noDepCapture = await hostCapture.capture({
    workspaceId: WORKSPACE,
    runId: RUN,
    issuer,
    request: {
      container: { scope: "longmemeval_s", id: "boundary-complete-no-dep:s0" },
      messages: [
        {
          message_id: "boundary-complete-no-dep:s0:m0",
          position: 0,
          role: "user",
          content: noDepUser,
          completeness: "complete",
          fidelity: "original_bytes",
          host_reported_at: "2023-09-11T08:30:00.000Z"
        },
        {
          message_id: "boundary-complete-no-dep:s0:m1",
          position: 1,
          role: "assistant",
          content: noDepAssistant,
          completeness: "complete",
          fidelity: "original_bytes",
          host_reported_at: "2023-09-11T08:30:00.000Z"
        }
      ],
      closes_tail: true
    }
  });
  const noDepSource = noDepCapture.message_sources?.[0]?.source;
  expect(noDepSource).toBeDefined();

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

  const expectedNoDepFirstMessage = `User: ${noDepUser}`;
  const expectedNoDepFullBody = `User: ${noDepUser}\nAssistant: ${noDepAssistant}`;
  const rootReader = new SqliteSourceRootRecallReader(records, new SqliteEvidenceCapsuleRepo(env.database));
  const noDepBoundaries = rootReader.hydrate(
    WORKSPACE,
    {
      kind: "source_evidence",
      workspace_id: WORKSPACE,
      root_kind: "source_record",
      root_id: noDepSource!.root_id,
      source_version: noDepSource!.source_version,
      content_digest: noDepSource!.content_digest,
      evidence_object_id: null
    },
    65536,
    Buffer.byteLength(expectedNoDepFirstMessage, "utf8"),
    500_000,
    10_000,
    true
  );
  expect(noDepBoundaries.row?.delivery_boundaries).toEqual({
    status: "available",
    spans: [{ purpose: "message", end_offset: Buffer.byteLength(expectedNoDepFullBody, "utf8") }]
  });

  const client = createRecallReadWorkerClient({
    databaseFilename: env.filename,
    workerUrl: builtWorkerUrl,
    workerCount: 1
  })!;
  try {
    await client.ready();
    const service = new RecallService({
      ...createDependencies().dependencies,
      now: env.now,
      conditionalFieldPort: client.conditionalFieldPort,
      activeConstraintsPort: client.activeConstraintsPort,
      readSnapshot: client.readSnapshot
    });
    const handler = createRecallHandler({
      deps: { ...createDeps(), recallService: service },
      now: env.now,
      generateId: randomUUID,
      warn: () => undefined
    });
    const context = { workspaceId: WORKSPACE, runId: RUN, agentTarget: "codex", sessionId: "session-lme-boundary" };

    const extendedPage = SoulMemorySearchResponseSchema.parse(await handler(SoulMemorySearchRequestSchema.parse({
      query: "amber zircon lmecomplete",
      query_coordinates: {
        evidence_conditions: [{ statement: "amber zircon lmecomplete", speaker: "user", anchors: ["amber"] }]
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
    }), context));
    const expectedFullBody = `User: ${userText}\nAssistant: ${assistantText}`;
    expect(extendedPage.results).toHaveLength(1);
    expect(extendedPage.results[0]!.content_preview).toBe(expectedFullBody);
    expect(extendedPage.results[0]!.content_preview).toContain("assistant reply gold-answer-42");
    expect(extendedPage.results[0]!.target).toMatchObject({
      kind: "source_evidence",
      span: {
        content_start: 0,
        content_end: Buffer.byteLength(expectedFullBody, "utf8"),
        content_complete: true,
        original_complete: false
      }
    });

    const excerptPage = SoulMemorySearchResponseSchema.parse(await handler(SoulMemorySearchRequestSchema.parse({
      query: "quartz topaz lmeexcerpt",
      query_coordinates: {
        evidence_conditions: [{ statement: "quartz topaz lmeexcerpt", speaker: "user", anchors: ["quartz"] }]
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
    }), context));
    const expectedFirstMessage = `User: ${excerptUser}`;
    expect(excerptPage.results).toHaveLength(1);
    expect(excerptPage.results[0]!.content_preview).toBe(expectedFirstMessage);
    expect(excerptPage.results[0]!.content_preview).not.toContain("truncated assistant reply");
    expect(excerptPage.results[0]!.target).toMatchObject({
      kind: "source_evidence",
      span: {
        content_start: 0,
        content_end: Buffer.byteLength(expectedFirstMessage, "utf8"),
        content_complete: false,
        original_complete: false
      }
    });

    const noDepPage = SoulMemorySearchResponseSchema.parse(await handler(SoulMemorySearchRequestSchema.parse({
      query: "cobalt beryl lmenodep",
      query_coordinates: {
        evidence_conditions: [{ statement: "cobalt beryl lmenodep", speaker: "user", anchors: ["cobalt"] }]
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
    }), context));
    expect(noDepPage.results).toHaveLength(1);
    expect(noDepPage.results[0]!.content_preview).toBe(expectedNoDepFirstMessage);
    expect(noDepPage.results[0]!.content_preview).not.toContain("complete assistant reply without deps");
    expect(noDepPage.results[0]!.target).toMatchObject({
      kind: "source_evidence",
      span: {
        content_start: 0,
        content_end: Buffer.byteLength(expectedNoDepFirstMessage, "utf8"),
        content_complete: false,
        original_complete: false
      }
    });
  } finally {
    await client.close();
  }
}, 30_000);

it("rejects replaying semantic_dependencies: [] onto an existing pre-dependency ledger while allowing fresh isolated capture", async () => {
  const legacyEnv = await environment();
  const container = { scope: "longmemeval_s", id: "upgrade-contract:s0" };
  const legacyMessage = {
    message_id: "upgrade-contract:s0:m0",
    position: 0,
    role: "user" as const,
    content: "Legacy message captured before semantic_dependencies was populated.",
    completeness: "complete" as const,
    fidelity: "original_bytes" as const,
    host_reported_at: "2023-09-11T08:30:00.000Z"
  };
  await expect(legacyEnv.capture({ container, messages: [legacyMessage], closes_tail: true })).resolves.toMatchObject({
    admitted_message_count: 1,
    replayed_message_count: 0
  });

  const upgradedRequest = {
    container,
    messages: [{ ...legacyMessage, semantic_dependencies: [] }],
    closes_tail: true
  };
  await expect(legacyEnv.capture(upgradedRequest)).rejects.toMatchObject({
    name: "AlayaError",
    code: "CONFLICT"
  });

  const freshEnv = await environment();
  await expect(freshEnv.capture(upgradedRequest)).resolves.toMatchObject({
    admitted_message_count: 1,
    replayed_message_count: 0
  });
  expect(observe(freshEnv).occurrences[0]?.[0]).toMatchObject({
    occurrence_id: "upgrade-contract:s0:m0",
    semantic_dependencies: []
  });
});

it("finishes all source rounds in a captured window before returning publication readiness", async () => {
  const env = await environment();
  const request = { container: { scope: "test-host", id: "publication-window" }, closes_tail: true,
    messages: Array.from({ length: 64 }, (_, position) => ({ message_id: `message-${position}`, position,
      role: "assistant" as const, content: `Retained message ${position}`, completeness: "complete" as const,
      fidelity: "original_bytes" as const })) };
  const pages: number[] = [];
  const response = await captureLongMemEvalWindow(async () => {
    const result = await env.capture(request);
    pages.push(result.admitted_round_count);
    return result;
  });
  expect(pages).toEqual([16, 16, 16, 16]);
  expect(response).toMatchObject({ admitted_message_count: 64, admitted_round_count: 64, pending_round_count: 0 });
  expect(new SqliteFieldSourceRecordRepo(env.database, fieldContractSha256).listByWorkspace(WORKSPACE)).toHaveLength(64);
});
