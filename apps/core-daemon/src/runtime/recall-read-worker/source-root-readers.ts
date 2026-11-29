import { sourceRecallTarget } from "@do-soul/alaya-protocol";
import { fieldContractSha256, readSourceDependencyDelivery, toSourceRootObserverRow, type ObserverReaders } from "@do-soul/alaya-core";
import {
  SqliteEvidenceCapsuleRepo,
  SqliteFieldSourceRecordRepo,
  SqliteRelationRecallReader,
  SqliteSourceIndexRepository,
  SqliteSourceRootRecallReader,
  type StorageDatabase
} from "@do-soul/alaya-storage";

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
    adjacentSourceRoots: ({ workspaceId, rootId, steps, asOf, byteLimit, nativeByteLimit, workLimit, authorizedScopes }) => {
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
      const adjacent = sourceRoots.readAdjacentSourceTargets({
        workspaceId,
        rootId,
        steps,
        asOf,
        remainingByteBudget: byteLimit,
        authorizedScopes,
        onRead: (read) => {
          nativeWork += read.nativeVisits;
          rowsRead += read.rowVisits;
          nativeBytes += read.bytesRead;
        },
        onResourceLimited: () => {
          resourceLimited = true;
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
        resourceLimited: page.resourceLimited
      };
    }
  };
}
