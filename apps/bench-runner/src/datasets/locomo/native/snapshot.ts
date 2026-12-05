import { chmodSync, mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { join, resolve } from "node:path";
import { z } from "zod";
import { AlayaError, HOST_SESSION_CONTRACT, canonicalJson, type HostSessionRoundSource } from "@do-soul/alaya-protocol";
import { fieldContractSha256 } from "@do-soul/alaya-core";
import { SqliteFieldSourceRecordRepo, openReadOnlyDatabase, type StatementSessionRoot } from "@do-soul/alaya-storage";
import type { HostSessionIssuer } from "../../../../../core-daemon/src/garden/host-session/host-session-capture.js";
import { runBenchDaemonOperation } from "../../../harness/daemon-task.js";
import { readCurrentExtractionAuthorityRevision } from "../../../runs/extraction/authority/inspection.js";
import { canonicalPath, canonicalPathsOverlap } from "../../../runs/fs/opened-contained-path.js";
import { SemanticChainConfigSchema, readChainArtifact, writeChainArtifact } from "../../../runs/recall-measurement/contract.js";
import { prepareSemanticChainSourceIndex } from "../../../runs/recall-measurement/source-index-binding.js";
import { SEMANTIC_PROPOSAL_WORKSET_CONTRACT } from "../../../runs/semantic-cache/workset.js";
import { hashRegularFileNoFollow } from "../../../runs/snapshot/bound-file.js";
import { captureHostSessionSnapshot } from "../../../runs/snapshot/source-records/host-session-publication.js";
import type { NativeLocomoConversation, NativeLocomoDataset } from "./host-session-import.js";
import { publishLocomoStatements, type LocomoStatementOverlay } from "./statement-overlay.js";

const WINDOW_BYTES = 504;
const SCHEMA_VERSION = 52;
const PRODUCER = "locomo10-structured-source";
const LOCOMO_SNAPSHOT_MANIFEST_V1 = "locomo10-native-snapshots-v1" as const;
const LOCOMO_SNAPSHOT_MANIFEST_V2 = "locomo10-native-snapshots-v2" as const;
const SnapshotManifest = z.object({
  contract: z.enum([LOCOMO_SNAPSHOT_MANIFEST_V1, LOCOMO_SNAPSHOT_MANIFEST_V2]),
  dataset_sha256: z.string().regex(/^[a-f0-9]{64}$/u), schema_version: z.literal(SCHEMA_VERSION),
  conversations: z.array(z.object({ sample_id: z.string(), config: SemanticChainConfigSchema,
    host_rounds: z.number().int().positive(),
    statements: z.object({ status: z.enum(["not_requested", "mapped"]),
      map_sha256: z.string().nullable(), requests: z.number(), matched: z.number(),
      incomplete: z.number(), statements: z.number() }).strict(),
    relation_vectors: z.number().int().nonnegative() }).strict()).min(1)
}).strict();
type LocomoSnapshotContract = z.infer<typeof SnapshotManifest>["contract"];

export function readLocomoSnapshotManifest(path: string, dataset: NativeLocomoDataset) {
  const manifest = SnapshotManifest.parse(readChainArtifact(path));
  if (manifest.dataset_sha256 !== dataset.sha256 || manifest.conversations.length !== dataset.conversations.length) {
    throw new AlayaError("CONFLICT", "LoCoMo snapshot manifest differs from the dataset pin");
  }
  for (const [index, item] of manifest.conversations.entries()) {
    const conversation = dataset.conversations[index]!;
    const profile = item.config.source_index?.index.configuration.profile;
    if (item.sample_id !== conversation.sample.sample_id || item.config.workspace_id !== conversation.workspaceId ||
        item.config.run_id !== conversation.workspaceId || item.config.interpretation_clock !== conversation.questionDate ||
        profile?.windowing !== "utf8-byte-windows.v1" || profile.window_bytes !== WINDOW_BYTES ||
        item.config.authorized_scopes.mode !== "named" || canonicalJson(item.config.authorized_scopes.scopes) !== '["project"]') {
      throw new AlayaError("CONFLICT", "LoCoMo snapshot workspace, clock or index profile changed");
    }
  }
  return manifest;
}

export function readLocomoRoots(path: string, conversation: NativeLocomoConversation, contract: LocomoSnapshotContract) {
  const database = openReadOnlyDatabase(path);
  try {
    const { workspaceId } = conversation;
    const version = database.connection.prepare("SELECT MAX(version) AS version FROM schema_version").get() as { version: number };
    const count = database.connection.prepare("SELECT COUNT(*) AS n FROM source_records").get() as { n: number };
    const sources = new SqliteFieldSourceRecordRepo(database, fieldContractSha256);
    const roots = new Map(conversation.sessions.flatMap(session => session.roots.map(expected =>
      [expected.occurrences[0]!.occurrence_id, readPinnedRound(sources, conversation, expected, contract)] as const)));
    if (version.version !== SCHEMA_VERSION || count.n !== roots.size) {
      throw new AlayaError("CONFLICT", "LoCoMo snapshot schema or isolated host round count changed");
    }
    const vectors = database.connection.prepare(
      "SELECT COUNT(*) AS n FROM source_statement_relation_vectors WHERE workspace_id=?").get(workspaceId) as { n: number };
    return { roots, relationVectors: vectors.n };
  } finally {
    database.close({ optimize: false });
  }
}

function readPinnedRound(sources: SqliteFieldSourceRecordRepo, conversation: NativeLocomoConversation,
  expected: HostSessionRoundSource, contract: LocomoSnapshotContract): StatementSessionRoot {
  const workspaceId = conversation.workspaceId;
  const row = sources.findCurrent(workspaceId, expected.source_id);
  const conflict = () => new AlayaError("CONFLICT", `LoCoMo host round differs from pinned source: ${expected.source_id}`);
  if (row === null || row.source_version !== HOST_SESSION_CONTRACT || row.source_body !== expected.content ||
      row.recorded_at !== conversation.questionDate || row.event_time !== expected.event_time) throw conflict();
  const fromHost = sources.readHostInventory({ workspaceId, recordId: row.record_id,
    sourceVersion: row.source_version, contentDigest: row.content_digest, authorizedScopes: ["project"],
    nativeByteLimit: 512 * 1024, memoryLimit: 2 * 1024 * 1024, workLimit: 2 * 1024 * 1024 });
  const occurrences = fromHost.inventory?.occurrences;
  const expectedOccurrences = contract === LOCOMO_SNAPSHOT_MANIFEST_V1
    ? expected.occurrences.map(({ semantic_dependencies: _, ...legacy }) => legacy)
    : expected.occurrences;
  if (fromHost.status !== "captured" || occurrences === undefined ||
      canonicalJson(occurrences) !== canonicalJson(expectedOccurrences)) throw conflict();
  return { workspace_id: workspaceId, root_id: row.record_id, source_id: row.source_id, source_version: row.source_version,
    content_digest: row.content_digest, content: row.source_body, recorded_at: row.recorded_at, occurrences };
}

type PreparationOptions = Readonly<{
  out: string; modelCache: string; model: string; modelDigest?: string;
  overlay?: LocomoStatementOverlay;
}>;

export async function prepareLocomoSnapshots(dataset: NativeLocomoDataset, options: PreparationOptions) {
  const out = resolve(options.out), modelCache = resolve(options.modelCache);
  const revision = readCurrentExtractionAuthorityRevision();
  if (canonicalPathsOverlap(canonicalPath(out), canonicalPath(modelCache))) {
    throw new AlayaError("CONFLICT", "LoCoMo snapshot output overlaps the read-only model cache");
  }
  mkdirSync(out);
  const conversations: z.infer<typeof SnapshotManifest>["conversations"] = [];
  for (const conversation of dataset.conversations) {
    conversations.push(await prepareConversation(conversation, dataset.sha256, revision, { ...options, out, modelCache }));
  }
  const manifest = SnapshotManifest.parse({ contract: LOCOMO_SNAPSHOT_MANIFEST_V2,
    dataset_sha256: dataset.sha256, schema_version: SCHEMA_VERSION, conversations });
  writeChainArtifact(join(out, "manifest.json"), manifest);
  return manifest;
}

async function prepareConversation(conversation: NativeLocomoConversation, sha256: string, revision: string, options: PreparationOptions) {
  const { workspaceId, questionDate, sample, sessions } = conversation;
  const folder = join(options.out, sample.sample_id);
  mkdirSync(folder);
  const staging = mkdtempSync(join(folder, "capture-"));
  const raw = join(staging, "host-sources.sqlite");
  mkdirSync(join(staging, "config"));
  const issuer: HostSessionIssuer = { producer: PRODUCER, binding: request => ({
    namespace: `locomo10:${sha256}`, workspace_id: request.workspace_id, producer: PRODUCER, basis: "pinned_dataset"
  }) };
  let statements!: Awaited<ReturnType<typeof publishLocomoStatements>>;
  try {
    await runBenchDaemonOperation(() => captureHostSessionSnapshot({
      dataDirRoot: join(staging, "runtime"), snapshotPath: raw, recordedAt: questionDate, workspaceId, runId: workspaceId,
      captures: sessions.map(session => ({ requests: session.captures, issuer })),
      importEffects: { configDirectoryRoot: join(staging, "config"), sqliteWriteQueue: "disabled",
        embeddingStartupProbe: "omit", gardenCompute: "disabled" },
      afterCapture: async (daemon, failures) => {
        if (failures.size > 0) throw new AlayaError("UNAVAILABLE", `LoCoMo host capture failed: ${[...failures.values()][0]}`);
        const { roots } = readLocomoRoots(join(daemon.dataDir, "alaya.db"), conversation, LOCOMO_SNAPSHOT_MANIFEST_V2);
        statements = await publishLocomoStatements({ conversation, daemon, overlay: options.overlay, roots });
      }
    }));
    const config = locomoChainConfig(conversation, revision, raw, folder);
    const prepared = await prepareSemanticChainSourceIndex(config, { cache_root: options.modelCache, model_id: options.model,
      ...(options.modelDigest === undefined ? {} : { artifact_digest: options.modelDigest }),
      windowing: "utf8-byte-windows.v1" }, join(folder, "index"), undefined,
    { maxPasses: 1024, producerPassLimits: { modelInputs: 96, maxRootsPerPass: 96, maxCapturePages: 48 },
      ...(options.overlay === undefined ? {} : { completeStatementRelationOverlay: true }) });
    if (prepared.config === null) throw new AlayaError("UNAVAILABLE", `LoCoMo SourceIndex preparation: ${prepared.report.reason}`);
    const profile = prepared.config.source_index?.index.configuration.profile;
    if (profile?.window_bytes !== WINDOW_BYTES) throw new AlayaError("CONFLICT", "LoCoMo profile requires 504-byte raw windows");
    const { roots, relationVectors } = readLocomoRoots(prepared.config.snapshot_path, conversation, LOCOMO_SNAPSHOT_MANIFEST_V2);
    chmodSync(prepared.config.snapshot_path, 0o444);
    return { sample_id: sample.sample_id, config: prepared.config, host_rounds: roots.size,
      statements, relation_vectors: relationVectors };
  } finally {
    rmSync(staging, { recursive: true, force: true });
  }
}

function locomoChainConfig(conversation: NativeLocomoConversation, revision: string, snapshot: string, folder: string) {
  return SemanticChainConfigSchema.parse({
    snapshot_path: snapshot, snapshot_sha256: hashRegularFileNoFollow(snapshot),
    implementation_revision: revision, interpretation_clock: conversation.questionDate,
    workspace_id: conversation.workspaceId, run_id: conversation.workspaceId,
    // Semantic-chain runtime configuration requires a query workset. Ordinary Recall uses its own public requests.
    query_workset: { contract: SEMANTIC_PROPOSAL_WORKSET_CONTRACT, kind: "query", model: "provider-free",
      provider_url: "provider-free", request_profile: "provider-free",
      items: conversation.sample.qa.map(qa => ({ original_query: qa.question })) },
    query_cache_root: join(folder, "query-cache"), correspondence_cache_root: join(folder, "correspondence-cache"),
    max_output_tokens: 16384, discovery_page_cap: 4, correspondence_pair_cap: 0, access_policy: "query-conditioned-v1",
    budget: { schema_version: 1, work_units: 10_000_000, memory_bytes: 60_000_000, page_budget: 10_000,
      finalization_reserve: 50_000, min_envelope: 10 },
    authorized_scopes: { mode: "named", scopes: ["project"] }, output_byte_limit: 1_000_000
  });
}
