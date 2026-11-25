import type { StorageDatabase } from "../../sqlite/db.js";
import { cachedReadStatement } from "../../sqlite/dynamic-prepared-statement-cache.js";
import { retainedSourceChunkDigest } from "../../sqlite/retained-source-chunk-digest.js";

export const RETAINED_SOURCE_CHUNK_BYTES = 4096;
const RETAINED_SOURCE_CHUNK_META_BYTES = 72;
const RETAINED_SOURCE_ACTIVE_EVIDENCE_ID_MAX_BYTES = 256;
const RETAINED_SOURCE_METADATA_BYTES = 8192;
export const RETAINED_SOURCE_READ_RESERVATION = RETAINED_SOURCE_CHUNK_BYTES + RETAINED_SOURCE_METADATA_BYTES;
/** Exact post-metadata chunk + chunk-header reservation (8,120 max row+ref metadata + 4,168 = 12,288). */
export const RETAINED_SOURCE_CHUNK_RESERVATION = RETAINED_SOURCE_CHUNK_BYTES + RETAINED_SOURCE_CHUNK_META_BYTES;
/** Exact pre-metadata non-column reservation (7,864 max record metadata + 4,424 = 12,288). */
export const RETAINED_SOURCE_NON_METADATA_RESERVATION =
  RETAINED_SOURCE_CHUNK_RESERVATION + RETAINED_SOURCE_ACTIVE_EVIDENCE_ID_MAX_BYTES;
/** Tight payload entry floor: 4,096 B chunk digest verification + 256 B evidence ref + 256 B row framing. */
export const RETAINED_SOURCE_PAYLOAD_MIN_RESERVATION = RETAINED_SOURCE_CHUNK_BYTES + 512;

type ChunkIdentity = Readonly<{
  workspaceId: string;
  kind: "source_record" | "evidence_capsule";
  rootId: string;
  revision: string;
  digest: string;
}>;

/** Derived bytes are written only alongside their canonical retained source. */
export function writeRetainedSourceChunks(database: Pick<StorageDatabase, "connection">, identity: ChunkIdentity, content: string): void {
  const bytes = Buffer.from(content, "utf8");
  database.connection.prepare(`DELETE FROM retained_source_chunks
    WHERE workspace_id = ? AND root_kind = ? AND root_id = ?`).run(identity.workspaceId, identity.kind, identity.rootId);
  const insert = database.connection.prepare(`INSERT INTO retained_source_chunks
    (workspace_id, root_kind, root_id, source_revision, content_digest, start_offset, body, body_digest)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)`);
  for (let start = 0; start < bytes.length;) {
    let end = Math.min(bytes.length, start + RETAINED_SOURCE_CHUNK_BYTES);
    while (end < bytes.length && (bytes[end]! & 0xc0) === 0x80) end -= 1;
    insert.run(identity.workspaceId, identity.kind, identity.rootId, identity.revision, identity.digest,
      start, bytes.subarray(start, end), chunkDigest(identity, start, bytes.subarray(start, end)));
    start = end;
  }
}

export function readRetainedSourceChunk(database: StorageDatabase, identity: ChunkIdentity,
  offset: number, byteLimit: number, bodyBytes: number): Readonly<{ prefix: Buffer | null; nativeBytes: number; metadataBytes: number; chunkEnd?: number }> {
  if (offset === bodyBytes) return { prefix: Buffer.alloc(0), nativeBytes: 0, metadataBytes: 0 };
  if (offset > bodyBytes) return { prefix: null, nativeBytes: 0, metadataBytes: 0 };
  const chunk = cachedReadStatement(database, `SELECT start_offset, body, body_digest FROM retained_source_chunks
    WHERE workspace_id = ? AND root_kind = ? AND root_id = ? AND source_revision = ? AND content_digest = ?
      AND start_offset <= ? ORDER BY start_offset DESC LIMIT 1`).get(identity.workspaceId, identity.kind,
    identity.rootId, identity.revision, identity.digest, offset) as { start_offset: number; body: Buffer; body_digest: string } | undefined;
  if (chunk === undefined) return { prefix: null, nativeBytes: 0, metadataBytes: 0 };
  if (!Buffer.isBuffer(chunk.body) || chunk.body.length > RETAINED_SOURCE_CHUNK_BYTES
    || chunkDigest(identity, chunk.start_offset, chunk.body) !== chunk.body_digest) {
    return { prefix: null, nativeBytes: Buffer.byteLength(chunk.body), metadataBytes: 72 };
  }
  const local = offset - chunk.start_offset;
  return { prefix: local >= chunk.body.length ? null : chunk.body.subarray(local, local + byteLimit),
    nativeBytes: chunk.body.length, metadataBytes: 72, chunkEnd: chunk.start_offset + chunk.body.length };
}

function chunkDigest(identity: ChunkIdentity, start: number, bytes: Buffer): string {
  return retainedSourceChunkDigest(identity.workspaceId, identity.kind, identity.rootId, identity.revision, identity.digest, start, bytes);
}
