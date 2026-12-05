import { sourceRecallTarget } from "@do-soul/alaya-protocol";
import {
  fieldContractSha256,
  readSourceDependencyDelivery,
  toSourceObserverRow,
  toSourceRootObserverRow,
  type ObserverReaders
} from "@do-soul/alaya-core";
import {
  SqliteEvidenceCapsuleRepo,
  SqliteFieldSourceRecordRepo,
  SqliteIndexedRecallProjection,
  SqliteMemoryRecallReader,
  SqliteRelationRecallReader,
  SqliteSourceIndexRepository,
  SqliteSourceRootRecallReader,
  type StorageDatabase
} from "@do-soul/alaya-storage";
import { storedMeasurementReaders } from "./stored-measurement-readers.js";

const RELATION_KINDS_SQL = `SELECT relation_kind AS kind FROM relation_assertions
     WHERE workspace_id = ? AND relation_kind > ?
       AND NOT EXISTS (
         SELECT 1 FROM relation_assertion_resolution_current r
         WHERE r.assertion_id = relation_assertions.assertion_id
           AND r.workspace_id = relation_assertions.workspace_id
       )
     ORDER BY relation_kind LIMIT 1`;
const RELATION_KINDS_AS_OF_SQL = `SELECT relation_kind AS kind FROM relation_assertions
     WHERE workspace_id = ? AND relation_kind > ?
       AND alaya_utc_compare(admitted_at, @asOf) <= 0
       AND NOT EXISTS (
         SELECT 1 FROM relation_assertion_resolution_current r
         WHERE r.assertion_id = relation_assertions.assertion_id
           AND r.workspace_id = relation_assertions.workspace_id
           AND alaya_utc_compare(r.resolved_at, @asOf) <= 0
       )
       AND NOT EXISTS (
         SELECT 1 FROM event_log e
         WHERE e.workspace_id = relation_assertions.workspace_id
           AND e.entity_id = relation_assertions.assertion_id
           AND e.event_type = 'relation.assertion_resolved'
           AND alaya_utc_compare(json_extract(e.payload_json, '$.resolved_at'), @asOf) <= 0
       )
     ORDER BY relation_kind LIMIT 1`;

function listRelationKinds(
  currentSql: ReturnType<StorageDatabase["connection"]["prepare"]>,
  asOfSql: ReturnType<StorageDatabase["connection"]["prepare"]>,
  input: Readonly<{ workspaceId: string; limit?: number; asOf?: string }>
): string[] {
  const kinds: string[] = [];
  const stmt = input.asOf === undefined ? currentSql : asOfSql;
  for (let i = 0; i < Math.min(512, input.limit ?? 32); i += 1) {
    const last = kinds.at(-1) ?? "";
    const row = (input.asOf === undefined ? stmt.get(input.workspaceId, last)
      : stmt.get({ asOf: input.asOf }, input.workspaceId, last)) as { readonly kind: string } | undefined;
    if (row === undefined) break;
    kinds.push(row.kind);
  }
  return kinds;
}

export function coreFieldSqliteReaders(
  database: StorageDatabase,
  permittedTimelessPolicyIds: readonly string[] = []
): Omit<ObserverReaders, "nominateSources"> {
  const memory = new SqliteMemoryRecallReader(database);
  const relation = new SqliteRelationRecallReader(database);
  const projection = new SqliteIndexedRecallProjection(database.connection);
  const kindsSql = database.connection.prepare(RELATION_KINDS_SQL);
  const kindsAsOfSql = database.connection.prepare(RELATION_KINDS_AS_OF_SQL);
  const sourceRecordSql = database.connection.prepare(`
    SELECT record_id, source_id, source_version, content_digest, evidence_object_id,
           recorded_at, event_time, valid_from, valid_to
    FROM source_records
    WHERE workspace_id = ? AND record_id = ?
      AND NOT EXISTS (
        SELECT 1 FROM projection_erase_barriers barrier
        WHERE barrier.workspace_id = source_records.workspace_id
          AND barrier.subject_kind = 'source_record'
          AND barrier.subject_id = source_records.record_id
      )
    LIMIT 1
  `);
  return {
    permittedTimelessPolicyIds: () => permittedTimelessPolicyIds,
    lexical: (input) => memory.lexical(input.workspaceId, input.query, input.limit, input.nativeLimit, input.afterObjectId),
    source: (input) => {
      const page = memory.source(input.workspaceId, input.objectId, input.byteLimit ?? 65536);
      if (page.row !== null || page.unavailable || page.resourceLimited) {
        return {
          row: page.row === null ? null : toSourceObserverRow(page.row),
          rowsRead: page.rowsRead, bytesRead: page.bytesRead, unavailable: page.unavailable, resourceLimited: page.resourceLimited
        };
      }
      const sr = sourceRecordSql.get(input.workspaceId, input.objectId) as
        | {
            readonly record_id: string; readonly source_id: string; readonly source_version: string;
            readonly content_digest: string; readonly evidence_object_id: string | null; readonly recorded_at: string;
            readonly event_time: string | null; readonly valid_from: string | null; readonly valid_to: string | null;
          }
        | undefined;
      if (sr === undefined) return { row: null, rowsRead: page.rowsRead, bytesRead: page.bytesRead, unavailable: false, resourceLimited: false };
      const row = {
        target: sourceRecallTarget({
          workspace_id: input.workspaceId, root_kind: "source_record", root_id: sr.record_id,
          source_version: sr.source_version, content_digest: sr.content_digest, evidence_object_id: sr.evidence_object_id
        }),
        object_id: sr.record_id, sourceRevision: sr.source_version, observed_at: sr.event_time ?? sr.recorded_at, scope_class: "project",
        ...(sr.valid_from === null ? {} : { valid_from: sr.valid_from }),
        ...(sr.valid_to === null ? {} : { valid_to: sr.valid_to })
      };
      return {
        row, rowsRead: Math.max(1, page.rowsRead), bytesRead: Math.max(page.bytesRead, Buffer.byteLength(JSON.stringify(row), "utf8")),
        unavailable: false, resourceLimited: false
      };
    },
    ...sourceRootReaders(database),
    relation: (input) => relation.read(input.workspaceId, input.subject, input.predicate, input.limit, input.nativeLimit, input.afterAssertionId, input.asOf),
    relationKinds: (input) => listRelationKinds(kindsSql, kindsAsOfSql, input),
    snapshotPin: (workspaceId) => projection.observablePin(workspaceId),
    ...storedMeasurementReaders(database)
  };
}

export function sourceRootReaders(database: StorageDatabase): Pick<ObserverReaders, "sourceRootMetadataByteLimit"
  | "sourceRootChunkByteLimit" | "sourceRoots" | "sourceRoot" | "sourceHostInventory" | "sourceDependencies"
  | "adjacentSourceRoots" | "containerInventory"> {
  const records = new SqliteFieldSourceRecordRepo(database, fieldContractSha256);
  const relations = new SqliteRelationRecallReader(database);
  const sourceRoots = new SqliteSourceRootRecallReader(
    records,
    new SqliteEvidenceCapsuleRepo(database),
    relations
  );
  return {
    sourceRootMetadataByteLimit: 8192,
    sourceRootChunkByteLimit: 4096,
    sourceHostInventory: ({ rootId, authorizedScopes, ...input }) => authorizedScopes === undefined
      ? { status: "unavailable", nativeBytes: 0, work: 0, memory: 0, rowsRead: 0 }
      : records.readHostInventory({ ...input, recordId: rootId, authorizedScopes }),
    containerInventory: ({ workspaceId, domainId, authorizedScopes, proposedPins, workLimit, nativeByteLimit }) =>
      records.readContainerManifest({ workspaceId, domainId, authorizedScopes, proposedPins, workLimit, nativeByteLimit }),
    adjacentSourceRoots: ({ workspaceId, rootId, steps, asOf, byteLimit, adjacentWindow, byteBudget, maxWindowSteps, isCovered, nativeByteLimit, workLimit, authorizedScopes }) => {
      if (authorizedScopes === undefined || authorizedScopes?.length === 0) {
        return { rows: [], rowsRead: 0, bytesRead: 0, nativeWork: 0, unavailable: true };
      }
      if (
        (workLimit !== undefined && workLimit < 1) ||
        (nativeByteLimit !== undefined && nativeByteLimit < 1)
      ) {
        return { rows: [], rowsRead: 0, bytesRead: 0, nativeWork: 0, unavailable: false, resourceLimited: true };
      }
      let nativeWork = 0;
      let rowsRead = 0;
      let nativeBytes = 0;
      let resourceLimited = false;
      let unavailable = false;
      const adjacent = sourceRoots.readAdjacentSourceTargets({
        workspaceId,
        rootId,
        steps,
        asOf,
        remainingByteBudget: Math.min(byteLimit, byteBudget ?? byteLimit),
        ...(adjacentWindow === undefined ? {} : { adjacentWindow, maxWindowSteps, isCovered }),
        authorizedScopes,
        onRead: (read) => {
          nativeWork += read.nativeVisits;
          rowsRead += read.rowVisits;
          nativeBytes += read.bytesRead;
        },
        onResourceLimited: () => {
          resourceLimited = true;
        },
        onUnavailable: () => {
          unavailable = true;
        },
        allowance: {
          ...(workLimit === undefined ? {} : { workLimit }),
          ...(nativeByteLimit === undefined ? {} : { nativeByteLimit })
        }
      });
      let contentBytes = 0;
      const rows = adjacent.map((entry) => {
        const obsRow = toSourceRootObserverRow(entry.row);
        contentBytes += Buffer.byteLength(entry.row.content ?? "", "utf8");
        return { relation: entry.relation, step: entry.step, row: obsRow };
      });
      return {
        rows,
        rowsRead,
        bytesRead: Math.max(contentBytes, nativeBytes),
        nativeWork,
        ...(unavailable ? { unavailable: true } : {}),
        ...(resourceLimited ? { resourceLimited: true } : {})
      };
    },
    sourceDependencies: input => readSourceDependencyDelivery(new SqliteSourceIndexRepository(database, fieldContractSha256), input),
    sourceRoots: (input) => {
      const page = sourceRoots.page({
        workspaceId: input.workspaceId,
        query: input.query,
        limit: input.limit,
        nativeLimit: input.nativeLimit,
        workLimit: input.workLimit,
        afterCursor: input.afterCursor,
        byteLimit: input.byteLimit,
        nativeByteLimit: input.nativeByteLimit
      });
      return {
        rows: page.rows.map(toSourceRootObserverRow),
        nativeVisits: page.nativeVisits,
        nativeBytes: page.nativeBytes,
        rowsRead: page.rowsRead,
        bytesRead: page.bytesRead,
        metadataBytes: page.metadataBytes,
        nativeWork: page.nativeWork,
        truncated: page.truncated,
        committedThrough: page.committedThrough,
        unavailable: page.unavailable,
        resourceLimited: page.resourceLimited
      };
    },
    sourceRoot: (input) => {
      if (input.revision === undefined || input.digest === undefined) {
        return { row: null, rowsRead: 0, bytesRead: 0, unavailable: true };
      }
      const page = sourceRoots.hydrate(
        input.workspaceId,
        sourceRecallTarget({
          workspace_id: input.workspaceId,
          root_kind: input.rootKind,
          root_id: input.rootId,
          source_version: input.revision,
          content_digest: input.digest,
          evidence_object_id: input.evidenceObjectId ?? (input.rootKind === "evidence_capsule" ? input.rootId : null)
        }),
        input.byteLimit ?? 65536,
        input.offset ?? 0,
        // 12288 is the retained chunk+metadata reservation; logical clip is separate.
        input.nativeByteLimit ?? Math.max(input.byteLimit ?? 65536, 12_288),
        input.workLimit,
        input.purpose === "payload",
        input.firstDeliveryUnit === true
      );
      const pageNativeBytes = "nativeBytes" in page && typeof page.nativeBytes === "number" ? page.nativeBytes : undefined;
      return {
        row: page.row === null ? null : toSourceRootObserverRow(page.row),
        rowsRead: page.rowsRead,
        bytesRead: page.bytesRead,
        metadataBytes: page.metadataBytes,
        ...(pageNativeBytes === undefined ? {} : { nativeBytes: pageNativeBytes }),
        nativeWork: page.nativeWork,
        unavailable: page.unavailable,
        resourceLimited: page.resourceLimited,
        contentWindowClipped: page.contentWindowClipped
      };
    }
  };
}
