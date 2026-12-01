import { randomUUID } from "node:crypto";
import { chmodSync, closeSync, lstatSync, mkdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import { AlayaError, compareUtcInstants } from "@do-soul/alaya-protocol";
import { EventPublisher, RelationAssertionService } from "@do-soul/alaya-core";
import {
  SqliteEventLogRepo,
  SqliteRelationAssertionRepo,
  closeCachedDatabase,
  initDatabase,
  type StorageDatabase
} from "@do-soul/alaya-storage";
import { admitStatementSessionStructuralRelations } from "../../../../core-daemon/dist/runtime/garden-wiring/session-structural-relations.js";
import { assertQuiescentMainDb } from "../../runs/snapshot/recall-eval/workspace-slice/slice-snapshot.js";
import { assertNotHeldOut, isKernelContainedPath, isKernelPhysicalNamedPath } from "../manifest-qa/held-out.js";
import {
  openAndHashAdmittedRegularFile,
  type OpenAdmittedRegularFile
} from "../manifest-qa/items.js";
import { assertNoSymlinkOrHardLinkTarget, ensureContainedPhysicalDirectory } from "../manifest-qa/preflight.js";
import {
  assertDerivedSqliteTargetClean,
  assertDerivedTargetSafe,
  assertDirectoryTargetNotSymlink,
  cleanupSqliteSidecars,
  copyAdmittedFdToExclusiveTemp
} from "./io.js";
import {
  createStatementRelationOverlaySession,
  type StatementRelationOverlaySession
} from "./statement-relation-overlay.js";

export function assertQuiescentSourceSqlite(dbPath: string, label = "snapshot"): void {
  assertQuiescentMainDb(dbPath);
  const walEntry = lstatSync(`${dbPath}-wal`, { throwIfNoEntry: false });
  if (walEntry !== undefined && (walEntry.isSymbolicLink() || !walEntry.isFile())) {
    throw new AlayaError("CONFLICT", `cannot use non-quiescent ${label}: invalid WAL sidecar (${dbPath}-wal)`);
  }
  const journalEntry = lstatSync(`${dbPath}-journal`, { throwIfNoEntry: false });
  if (journalEntry !== undefined) {
    throw new AlayaError("CONFLICT", `cannot use non-quiescent ${label}: leftover rollback journal (${dbPath}-journal)`);
  }
  const shmEntry = lstatSync(`${dbPath}-shm`, { throwIfNoEntry: false });
  if (shmEntry !== undefined && (shmEntry.isSymbolicLink() || !shmEntry.isFile())) {
    throw new AlayaError("CONFLICT", `cannot use non-quiescent ${label}: invalid SHM sidecar (${dbPath}-shm)`);
  }
}

export interface SnapshotRelationCounts {
  readonly relation_assertions: number;
  readonly relation_assertion_evidence: number;
  readonly source_statement_artifacts: number;
  readonly source_statement_relation_vectors: number;
  readonly source_statement_relation_pending: number;
}

export interface WorkspaceMaterializationReceipt {
  readonly workspace_id: string;
  readonly before: SnapshotRelationCounts;
  readonly after: SnapshotRelationCounts;
}

export interface DerivedSnapshotReceipt {
  readonly source_snapshot_path: string;
  readonly source_sha256: string;
  readonly derived_snapshot_path: string;
  readonly derived_sha256: string;
  readonly workspace_ids: readonly string[];
  readonly before: SnapshotRelationCounts;
  readonly after: SnapshotRelationCounts;
  readonly workspaces: readonly WorkspaceMaterializationReceipt[];
}

export interface MaterializeSnapshotResult {
  readonly stageDir: string;
  readonly derivedPath: string;
  readonly stagedPath: string;
  readonly derivedSha256: string;
  readonly resolvedWorkspaces: readonly string[];
  readonly singleWorkspaceId?: string;
  readonly receipt: DerivedSnapshotReceipt;
}

export async function materializeDerivedSnapshot(input: Readonly<{
  readonly boundOutDir: string;
  readonly source: OpenAdmittedRegularFile;
  readonly requestedWorkspaceIds: readonly (string | undefined)[];
  readonly completeStatementRelations?: boolean;
  readonly cacheRootByWorkspace?: ReadonlyMap<string, string>;
  readonly fallbackModelCache?: string;
  readonly overlaySession?: StatementRelationOverlaySession;
}>): Promise<MaterializeSnapshotResult> {
  const snapshotsRoot = join(input.boundOutDir, "snapshots");
  ensureContainedPhysicalDirectory(input.boundOutDir, snapshotsRoot, "snapshots", false);
  const stageDir = join(snapshotsRoot, `.stage-${randomUUID()}`);
  assertNotHeldOut(stageDir);
  assertNoSymlinkOrHardLinkTarget(stageDir, "staged snapshot directory");
  const stagedPath = join(stageDir, "source-index.sqlite");

  const completeRelations = input.completeStatementRelations === true;
  const ownedOverlaySession = completeRelations && input.overlaySession === undefined
    ? createStatementRelationOverlaySession()
    : undefined;
  const activeOverlaySession = input.overlaySession ?? ownedOverlaySession;

  let stageDirCreated = false;
  try {
    mkdirSync(stageDir, { recursive: false, mode: 0o700 });
    stageDirCreated = true;
    if (!isKernelPhysicalNamedPath(stageDir) || !isKernelContainedPath(input.boundOutDir, stageDir)) {
      throw new AlayaError("CONFLICT", `refusing uncontained staging directory: ${stageDir}`);
    }
    assertDerivedTargetSafe(stagedPath, "staged derived snapshot");
    assertDerivedSqliteTargetClean(stagedPath);

    assertQuiescentSourceSqlite(input.source.realPath, "snapshot");
    copyAdmittedFdToExclusiveTemp(input.source, stagedPath);
    assertQuiescentSourceSqlite(input.source.realPath, "snapshot");
    if (!isKernelPhysicalNamedPath(stagedPath) || !isKernelContainedPath(input.boundOutDir, stagedPath)) {
      throw new AlayaError("CONFLICT", `refusing uncontained derived snapshot copy: ${stagedPath}`);
    }

    let workspaceReceipts: WorkspaceMaterializationReceipt[] = [];
    let resolvedWorkspaces: string[] = [];
    let singleWorkspaceId: string | undefined;
    const database = initDatabase({ filename: stagedPath });
    try {
      const resolved = resolveSnapshotWorkspaces(database, input.requestedWorkspaceIds);
      resolvedWorkspaces = resolved.workspaces;
      singleWorkspaceId = resolved.singleWorkspaceId;
      workspaceReceipts = await materializeWorkspacesOnDb(database, resolvedWorkspaces, {
        completeStatementRelations: completeRelations,
        ...(activeOverlaySession === undefined ? {} : { overlaySession: activeOverlaySession }),
        ...(input.cacheRootByWorkspace === undefined ? {} : { cacheRootByWorkspace: input.cacheRootByWorkspace }),
        ...(input.fallbackModelCache === undefined ? {} : { fallbackModelCache: input.fallbackModelCache })
      });
      checkpointAndSealSqlite(database);
    } finally {
      try {
        await ownedOverlaySession?.close();
      } finally {
        database.close({ optimize: false });
        closeCachedDatabase(stagedPath);
      }
    }

    assertQuiescentSourceSqlite(stagedPath, "derived snapshot");
    cleanupSqliteSidecars(stagedPath);
    assertDerivedSqliteTargetClean(stagedPath);
    chmodSync(stagedPath, 0o600);
    const derivedSha256 = hashFinalizedSqlite(stagedPath);

    const derivedDir = join(snapshotsRoot, derivedSha256);
    assertNotHeldOut(derivedDir);
    assertDirectoryTargetNotSymlink(derivedDir, "derived snapshot directory");
    const derivedPath = join(derivedDir, "source-index.sqlite");
    assertDerivedTargetSafe(derivedPath, "derived snapshot");
    assertDerivedSqliteTargetClean(derivedPath);

    const before = sumCounts(workspaceReceipts.map((entry) => entry.before));
    const after = sumCounts(workspaceReceipts.map((entry) => entry.after));
    return {
      stageDir,
      derivedPath,
      stagedPath,
      derivedSha256,
      resolvedWorkspaces,
      ...(singleWorkspaceId === undefined ? {} : { singleWorkspaceId }),
      receipt: {
        source_snapshot_path: input.source.realPath,
        source_sha256: input.source.sha256,
        derived_snapshot_path: derivedPath,
        derived_sha256: derivedSha256,
        workspace_ids: resolvedWorkspaces,
        before,
        after,
        workspaces: workspaceReceipts
      }
    };
  } catch (error) {
    if (stageDirCreated) {
      rmSync(stageDir, { recursive: true, force: true });
    }
    throw error;
  }
}

function resolveSnapshotWorkspaces(
  database: StorageDatabase,
  requested: readonly (string | undefined)[]
): Readonly<{ readonly workspaces: string[]; readonly singleWorkspaceId?: string }> {
  const unique = new Set<string>();
  let fallbackWorkspace: string | undefined;
  for (const ws of requested) {
    if (ws !== undefined) {
      unique.add(ws);
      continue;
    }
    fallbackWorkspace ??= readSingleWorkspaceId(database);
    unique.add(fallbackWorkspace);
  }
  return {
    workspaces: [...unique].sort((left, right) => left.localeCompare(right)),
    ...(fallbackWorkspace === undefined ? {} : { singleWorkspaceId: fallbackWorkspace })
  };
}

function readSingleWorkspaceId(database: StorageDatabase): string {
  const rows = database.connection.prepare(
    "SELECT workspace_id FROM workspaces ORDER BY workspace_id ASC"
  ).all() as Array<{ readonly workspace_id: string }>;
  if (rows.length !== 1 || rows[0] === undefined || rows[0].workspace_id.length === 0) {
    throw new AlayaError(
      "VALIDATION",
      `snapshot must have a unique workspace_id when manifest omits workspace_id (found ${rows.length})`
    );
  }
  return rows[0].workspace_id;
}

async function materializeWorkspacesOnDb(
  database: StorageDatabase,
  workspaceIds: readonly string[],
  overlayOptions: Readonly<{
    readonly completeStatementRelations: boolean;
    readonly overlaySession?: StatementRelationOverlaySession;
    readonly cacheRootByWorkspace?: ReadonlyMap<string, string>;
    readonly fallbackModelCache?: string;
  }>
): Promise<WorkspaceMaterializationReceipt[]> {
  const asOf = resolveDeterministicSnapshotAsOf(database);
  const eventLogRepo = new SqliteEventLogRepo(database);
  const eventPublisher = new EventPublisher({
    eventLogRepo,
    runtimeNotifier: { notify: async () => undefined, notifyEntry: async () => undefined },
    runHotStateService: { apply: () => undefined }
  });
  const assertionService = new RelationAssertionService({
    repo: new SqliteRelationAssertionRepo(database),
    eventHistory: eventLogRepo,
    eventPublisher,
    now: () => asOf
  });

  const receipts: WorkspaceMaterializationReceipt[] = [];
  for (const workspaceId of workspaceIds) {
    const before = readWorkspaceCounts(database, workspaceId);
    await admitStatementSessionStructuralRelations({
      database,
      assertionService,
      workspaceId,
      causedBy: "preproduce_manifest_backfill",
      useSourceRecordedTime: true
    });
    if (overlayOptions.completeStatementRelations && overlayOptions.overlaySession !== undefined) {
      const cacheRoot = overlayOptions.cacheRootByWorkspace?.get(workspaceId) ?? overlayOptions.fallbackModelCache;
      await overlayOptions.overlaySession.completeWorkspace({
        database,
        workspaceId,
        ...(cacheRoot === undefined ? {} : { cacheRoot })
      });
    }
    const after = readWorkspaceCounts(database, workspaceId);
    receipts.push({ workspace_id: workspaceId, before, after });
  }
  return receipts;
}

function readWorkspaceCounts(database: StorageDatabase, workspaceId: string): SnapshotRelationCounts {
  const assertions = database.connection.prepare(
    "SELECT COUNT(*) AS n FROM relation_assertions WHERE workspace_id = ?"
  ).get(workspaceId) as { readonly n: number };
  const evidence = database.connection.prepare(
    `SELECT COUNT(*) AS n
     FROM relation_assertion_evidence e
     JOIN relation_assertions a ON a.assertion_id = e.assertion_id
     WHERE a.workspace_id = ?`
  ).get(workspaceId) as { readonly n: number };
  const statements = database.connection.prepare(
    "SELECT COUNT(*) AS n FROM source_statement_artifacts WHERE workspace_id = ?"
  ).get(workspaceId) as { readonly n: number };
  return {
    relation_assertions: assertions.n,
    relation_assertion_evidence: evidence.n,
    source_statement_artifacts: statements.n,
    source_statement_relation_vectors: countOverlayTableRows(database, "source_statement_relation_vectors", workspaceId),
    source_statement_relation_pending: countOverlayTableRows(database, "source_statement_relation_pending", workspaceId)
  };
}

function countOverlayTableRows(
  database: StorageDatabase,
  table: "source_statement_relation_vectors" | "source_statement_relation_pending",
  workspaceId: string
): number {
  const exists = database.connection.prepare(
    "SELECT 1 AS ok FROM sqlite_master WHERE type = 'table' AND name = ?"
  ).get(table);
  if (exists === undefined) return 0;
  const row = database.connection.prepare(
    `SELECT COUNT(*) AS n FROM ${table} WHERE workspace_id = ?`
  ).get(workspaceId) as { readonly n: number };
  return row.n;
}

function resolveDeterministicSnapshotAsOf(database: StorageDatabase): string {
  const candidates: string[] = [];
  const stateRow = database.connection.prepare(
    "SELECT active_as_of FROM temporal_schema_state WHERE state_id = 1"
  ).get() as { readonly active_as_of: string | null } | undefined;
  if (typeof stateRow?.active_as_of === "string" && stateRow.active_as_of.length > 0) {
    candidates.push(stateRow.active_as_of);
  }
  const sourceRow = database.connection.prepare(
    "SELECT MAX(event_time) AS max_event_time, MAX(recorded_at) AS max_recorded_at FROM source_records"
  ).get() as { readonly max_event_time: string | null; readonly max_recorded_at: string | null } | undefined;
  if (typeof sourceRow?.max_event_time === "string" && sourceRow.max_event_time.length > 0) {
    candidates.push(sourceRow.max_event_time);
  }
  if (typeof sourceRow?.max_recorded_at === "string" && sourceRow.max_recorded_at.length > 0) {
    candidates.push(sourceRow.max_recorded_at);
  }
  if (candidates.length === 0) return new Date().toISOString();
  return candidates.reduce((best, current) =>
    compareUtcInstants(current, best) === 1 ? current : best
  );
}

function checkpointAndSealSqlite(database: StorageDatabase): void {
  const [checkpoint] = database.connection.pragma("wal_checkpoint(TRUNCATE)") as Array<{
    readonly busy: number;
    readonly log: number;
    readonly checkpointed: number;
  }>;
  if (checkpoint === undefined || checkpoint.busy !== 0 || checkpoint.log !== checkpoint.checkpointed) {
    const detail = checkpoint === undefined
      ? "missing checkpoint status"
      : `busy=${checkpoint.busy} log=${checkpoint.log} checkpointed=${checkpoint.checkpointed}`;
    throw new AlayaError("CONFLICT", `incomplete WAL checkpoint for derived snapshot: ${detail}`);
  }
  database.connection.pragma("journal_mode = DELETE");
}

function hashFinalizedSqlite(derivedPath: string): string {
  const opened = openAndHashAdmittedRegularFile(derivedPath, "derived snapshot");
  closeSync(opened.fd);
  return opened.sha256;
}

function sumCounts(list: readonly SnapshotRelationCounts[]): SnapshotRelationCounts {
  let relationAssertions = 0;
  let relationEvidence = 0;
  let statements = 0;
  let relationVectors = 0;
  let relationPending = 0;
  for (const item of list) {
    relationAssertions += item.relation_assertions;
    relationEvidence += item.relation_assertion_evidence;
    statements += item.source_statement_artifacts;
    relationVectors += item.source_statement_relation_vectors;
    relationPending += item.source_statement_relation_pending;
  }
  return {
    relation_assertions: relationAssertions,
    relation_assertion_evidence: relationEvidence,
    source_statement_artifacts: statements,
    source_statement_relation_vectors: relationVectors,
    source_statement_relation_pending: relationPending
  };
}
