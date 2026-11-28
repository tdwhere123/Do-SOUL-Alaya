import type { ScopeInventoryPin } from "@do-soul/alaya-protocol";
import type { StorageDatabase } from "../../sqlite/db.js";
import { cachedReadStatement } from "../../sqlite/dynamic-prepared-statement-cache.js";
import { parseRows, readIntegerField, readRecord, readStringField, type RowParser } from "../shared/parse-row.js";
import type { SqliteFieldSourceRecordRepo } from "./source-repo.js";

const containerRoundParser: RowParser<{ round_index: number; root_id: string; state: string }> = {
  parse(value) {
    const r = readRecord(value, "host session container round");
    return {
      round_index: readIntegerField(r, "round_index"),
      root_id: readStringField(r, "root_id"),
      state: readStringField(r, "state")
    };
  }
};

const sourceIdParser: RowParser<{ source_id: string }> = {
  parse(value) {
    return { source_id: readStringField(readRecord(value, "container source id"), "source_id") };
  }
};

export type ContainerManifestReadInput = Readonly<{
  readonly workspaceId: string;
  readonly domainId: string;
  readonly authorizedScopes: readonly string[] | null | undefined;
  readonly proposedPins?: readonly ScopeInventoryPin[];
}>;

export type ContainerManifestReadResult = Readonly<{
  readonly status: "verified_complete" | "unavailable" | "open";
  readonly domainId: string;
  readonly pins: readonly ScopeInventoryPin[];
  readonly pendingRoundCount: number;
  readonly rowsRead: number;
  readonly bytesRead: number;
  readonly reason?: string;
}>;

/** Verifies finite-container membership strictly against SQLite source records and host session rounds. */
export function readContainerInventoryManifest(
  database: StorageDatabase,
  records: SqliteFieldSourceRecordRepo,
  input: ContainerManifestReadInput
): ContainerManifestReadResult {
  const { workspaceId, domainId, authorizedScopes, proposedPins } = input;
  let rowsRead = 0;
  let bytesRead = 0;
  const fail = (status: "unavailable" | "open", reason: string, pendingRoundCount = 0): ContainerManifestReadResult => ({
    status, domainId, pins: [], pendingRoundCount, rowsRead, bytesRead, reason
  });

  if (authorizedScopes === undefined || authorizedScopes?.length === 0) {
    return fail("unavailable", "unauthorized_scopes");
  }

  return database.connection.transaction(() => {
    const roundRows = parseRows(
      cachedReadStatement(database, `
        SELECT round_index, root_id, state FROM host_session_rounds
        WHERE workspace_id = ? AND container_key = ?
        ORDER BY round_index LIMIT 1025
      `).all(workspaceId, domainId),
      containerRoundParser,
      "host session container round"
    );
    rowsRead += roundRows.length;
    if (roundRows.length > 1024) return fail("open", "container_exceeds_limit");

    if (roundRows.length > 0) {
      const pendingCount = roundRows.filter((r) => r.state === "pending" || r.state === "erased_pending").length;
      if (pendingCount > 0) return fail("open", "pending_container_rounds", pendingCount);
      if (roundRows.some((r) => r.state !== "done")) return fail("open", "erased_or_incomplete_container_round");
      return verifyRootIdsAsPins(records, workspaceId, roundRows.map((r) => r.root_id), authorizedScopes, proposedPins, domainId, rowsRead, bytesRead);
    }

    const prefixRows = parseRows(
      cachedReadStatement(database, `
        SELECT DISTINCT source_id FROM source_records
        WHERE workspace_id = ? AND (source_id = ? OR source_id LIKE ? ESCAPE '\\')
        ORDER BY source_id LIMIT 1025
      `).all(workspaceId, domainId, `${escapeLike(domainId)}:%`),
      sourceIdParser,
      "container source id"
    );
    rowsRead += prefixRows.length;
    if (prefixRows.length > 1024) return fail("open", "container_exceeds_limit");
    if (prefixRows.length > 0) {
      const currentIds: string[] = [];
      for (const { source_id } of prefixRows) {
        const current = records.findCurrent(workspaceId, source_id);
        rowsRead += 1;
        if (current === null) continue;
        currentIds.push(current.record_id);
      }
      if (currentIds.length === 0) return fail("unavailable", "no_active_container_records");
      return verifyRootIdsAsPins(records, workspaceId, currentIds, authorizedScopes, proposedPins, domainId, rowsRead, bytesRead);
    }

    if (proposedPins === undefined || proposedPins.length === 0) {
      return fail("unavailable", "no_verified_container_manifest");
    }
    if (proposedPins.some((p) => p.workspace_id !== workspaceId)) {
      return fail("open", "cross_workspace_pin_rejected");
    }
    return verifyRootIdsAsPins(records, workspaceId, proposedPins.map((p) => p.root_id), authorizedScopes, proposedPins, domainId, rowsRead, bytesRead);
  })();
}

function verifyRootIdsAsPins(
  records: SqliteFieldSourceRecordRepo,
  workspaceId: string,
  rootIds: readonly string[],
  authorizedScopes: readonly string[] | null,
  proposedPins: readonly ScopeInventoryPin[] | undefined,
  domainId: string,
  initialRowsRead: number,
  initialBytesRead: number
): ContainerManifestReadResult {
  let rowsRead = initialRowsRead;
  let bytesRead = initialBytesRead;
  const pins: ScopeInventoryPin[] = [];
  const seenRoots = new Set<string>();
  for (const rootId of rootIds) {
    if (seenRoots.has(rootId)) continue;
    seenRoots.add(rootId);
    const row = records.findById(workspaceId, rootId);
    rowsRead += 1;
    if (row === null || row.source_body === null) {
      return { status: "open", domainId, pins: [], pendingRoundCount: 0, rowsRead, bytesRead, reason: "missing_or_erased_container_member" };
    }
    const current = records.findCurrent(workspaceId, row.source_id);
    if (current === null || current.record_id !== row.record_id) {
      return { status: "open", domainId, pins: [], pendingRoundCount: 0, rowsRead, bytesRead, reason: "stale_container_member_revision" };
    }
    if (authorizedScopes !== null && (row.scope_class === null || !authorizedScopes.includes(row.scope_class))) {
      return { status: "open", domainId, pins: [], pendingRoundCount: 0, rowsRead, bytesRead, reason: "unauthorized_container_member" };
    }
    const byteLength = Buffer.byteLength(row.source_body, "utf8");
    bytesRead += byteLength;
    pins.push({
      workspace_id: workspaceId,
      root_id: row.record_id,
      source_version: row.source_version,
      content_digest: row.content_digest,
      byte_length: byteLength
    });
  }
  if (proposedPins !== undefined && proposedPins.length > 0 && !pinsMatch(pins, proposedPins)) {
    return { status: "open", domainId, pins: [], pendingRoundCount: 0, rowsRead, bytesRead, reason: "caller_pin_mismatch" };
  }
  return { status: "verified_complete", domainId, pins, pendingRoundCount: 0, rowsRead, bytesRead };
}

function pinsMatch(actual: readonly ScopeInventoryPin[], proposed: readonly ScopeInventoryPin[]): boolean {
  if (actual.length !== proposed.length) return false;
  const set = new Set(actual.map((p) => `${p.workspace_id}\0${p.root_id}\0${p.source_version}\0${p.content_digest}\0${p.byte_length}`));
  return proposed.every((p) => set.has(`${p.workspace_id}\0${p.root_id}\0${p.source_version}\0${p.content_digest}\0${p.byte_length}`));
}

function escapeLike(value: string): string {
  return value.replaceAll("\\", "\\\\").replaceAll("%", "\\%").replaceAll("_", "\\_");
}
