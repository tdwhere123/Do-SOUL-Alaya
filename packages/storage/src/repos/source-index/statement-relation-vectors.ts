import {
  BoundSourceStatementSchema, BoundedIdSchema, hashContentDigest, SourceIndexOperationError, SourceIndexTargetSchema,
  SourceSemanticResourceExhausted, canonicalJson,
  type FieldContractSha256, type SourceIndexBudget, type SourceIndexGuardedWriteResult,
  type QuestionTimePreference, type SourceIndexVectorBinding, type SourceIndexVectorCandidate, type SourceIndexVectorRead,
  type SourceIndexReadResult, type SourceIndexResources, type SourceIndexStatementRelationTextRead,
  type SourceIndexStatementRelationVector, type SourceIndexStatementRelationVectorRead,
  type SourceSemanticResourceBudget
} from "@do-soul/alaya-protocol";
import type { StorageDatabase } from "../../sqlite/db.js";
import { cachedReadStatement } from "../../sqlite/dynamic-prepared-statement-cache.js";
import { StorageError } from "../../shared/errors.js";
import { decodeValidEmbeddingBlob, encodeEmbeddingBlob, isFiniteNonzeroEmbedding } from "../memory/embedding-vector-validity.js";
import { readBufferField, readIntegerField, readJsonColumn, readRecord, readStringField } from "../shared/parse-row.js";
import type { SqliteFieldSourceRecordRepo } from "../field/source-repo.js";
import { SOURCE_INDEX_STANDALONE_BUDGET, assertIndexBudget, assertIndexPageLimit, guardSourceIndexTarget } from "./native-source.js";
import { QueryReadMeter } from "./query-read-meter.js";
import { questionTimeSql } from "./question-time-domain.js";
import { readSourceIndexGeneration, readSourceIndexQueryState, sourceIndexBuildGuard } from "./generation-state.js";
import {
  consumableRows, parseSourceIndexQueryTarget, sourceIndexWindowWithinSource, vectorDecodeReservation,
  type SourceIndexTargetCapture
} from "./source-index-query-reader.js";

const RELATION_TABLE = "source_statement_relation_vectors";
const PENDING_TABLE = "source_statement_relation_pending";
const STATEMENT_TARGETS_SQL = `SELECT root_key,target_json,octet_length(target_json) AS target_bytes FROM source_index_roots
  WHERE workspace_id=? AND root_key IN (SELECT value FROM json_each(?))`;

type StatementVectorCursor = Readonly<{ binding: SourceIndexVectorBinding; after_root_key: string }>;
type StatementVectorCandidate = SourceIndexVectorCandidate & Readonly<{ keyEmbedding?: Float32Array }>;
type StatementVectorPage = Omit<SourceIndexVectorRead, "cursor" | "candidates"> & Readonly<{
  cursor: StatementVectorCursor | null; candidates: readonly StatementVectorCandidate[];
}>;

/** Keyset pages of active statement keys. The persisted key window supplies navigation
 * provenance even when the cosine is from the relation overlay; nominated roots still run
 * `admitQueryCandidate` and scope checks before entering the retained pool or directory. */
export function readStatementVectorCandidates(database: StorageDatabase, _records: SqliteFieldSourceRecordRepo,
  workspaceId: string, cursor: StatementVectorCursor | null, limit: number, budget: SourceSemanticResourceBudget,
  questionTime: QuestionTimePreference | undefined, kind: "key" | "relation",
  capture?: SourceIndexTargetCapture): StatementVectorPage {
  assertIndexPageLimit(limit);
  const meter = new QueryReadMeter(budget), candidates: StatementVectorCandidate[] = [];
  let state: StatementVectorPage["state"] = { status: "unavailable", reason: "read_budget" };
  let next = cursor, inspected = 0, invalid = 0;
  const result = (completion: StatementVectorPage["completion"], reason: string | null,
    phase?: string): StatementVectorPage => ({
    candidates, state, cursor: next, inspected, invalid, completion, reason, resources: meter.resources(),
    resource_refusal: phase === undefined ? null : { stage: "vector", phase }
  });
  try {
    const captured = capture?.begin(database, workspaceId, meter) === true;
    const read = readSourceIndexQueryState(database, workspaceId, meter.remaining());
    meter.absorb(read.resources); state = read.state;
    if (!("binding" in state)) return state.reason === "read_budget"
      ? result("partial", state.reason, "statement vector binding read") : result("unavailable", state.reason);
    const binding = state.binding, dims = binding.dimensions;
    if (cursor !== null) {
      meter.ledger.retain(cursor);
      if (canonicalJson(cursor.binding) !== canonicalJson(binding)) return result("unavailable", "active_generation_changed");
    }
    const time = questionTime === undefined ? undefined : questionTimeSql(questionTime);
    if (time !== undefined) meter.ledger.retain(time, "statement vector question time domain");
    let excludeOverlay = kind === "key";
    let page = statementVectorPageStatement(database, kind, time?.sql, excludeOverlay);
    const targetsStatement = cachedReadStatement(database, STATEMENT_TARGETS_SQL);
    const parsedTargets = new Map<string, ReturnType<typeof parseSourceIndexQueryTarget>>();
    while (inspected < limit) {
      meter.ledger.reserve(1, 32);
      meter.read(1, 0);
      const vectorMult = kind === "relation" ? 2 : 1;
      const size = Math.min(limit - inspected,
        consumableRows(meter.ledger.work, 134 + vectorMult * dims, 6 + vectorMult * dims),
        consumableRows(meter.ledger.bytes, 4160 + 8 * vectorMult * dims, 40 + 8 * vectorMult * dims));
      let rawRows: unknown[];
      try {
        rawRows = page.all(workspaceId, binding.generation_id, next?.after_root_key ?? "", ...(time?.parameters ?? []), size);
      } catch (queryError) {
        if (kind === "key" && excludeOverlay && overlayTableMissing(queryError)) {
          excludeOverlay = false;
          page = statementVectorPageStatement(database, kind, time?.sql, false);
          rawRows = page.all(workspaceId, binding.generation_id, next?.after_root_key ?? "", ...(time?.parameters ?? []), size);
        } else {
          throw queryError;
        }
      }
      if (rawRows.length === 0) return result(invalid > 0 ? "partial" : "complete", invalid > 0 ? "invalid_vectors" : null);
      const rows = rawRows.map(item => readRecord(item, "statement vector candidate"));
      const pending = new Set<string>();
      for (const row of rows) {
        const rootKey = readStringField(row, "root_key");
        if (!parsedTargets.has(rootKey) && !(captured && capture!.owns(rootKey))) pending.add(rootKey);
      }
      const targets = new Map<string, Record<string, unknown>>();
      if (pending.size > 0) {
        for (const item of targetsStatement.all(workspaceId, JSON.stringify([...pending]))) {
          const target = readRecord(item, "statement vector target");
          targets.set(readStringField(target, "root_key"), target);
        }
      }
      const costs = rows.map(row => {
        const rootKey = readStringField(row, "root_key");
        const carries = pending.delete(rootKey);
        const targetBytes = carries ? readIntegerField(readRecord(targets.get(rootKey), "statement vector target"), "target_bytes") : 0;
        const blobBytes = Buffer.isBuffer(row.embedding_blob) ? row.embedding_blob.length : 0;
        const keyBlobBytes = Buffer.isBuffer(row.key_blob) ? row.key_blob.length : 0;
        return 40 + Buffer.byteLength(rootKey) + readIntegerField(row, "window_bytes") + blobBytes + keyBlobBytes + targetBytes;
      });
      const refusal = meter.readRows(costs);
      if (refusal !== null) throw refusal;
      for (const row of rows) {
        const rootKey = readStringField(row, "root_key");
        const owned = captured ? capture!.get(rootKey, meter) : undefined;
        const known = owned ?? parsedTargets.get(rootKey);
        const targetRec = targets.get(rootKey);
        const decoded = decodeStatementVectorCandidate(row, targetRec, known, workspaceId, dims, captured ? capture : undefined, meter);
        next = { binding, after_root_key: rootKey }; inspected++;
        if (decoded !== null) {
          parsedTargets.set(rootKey, decoded.source);
          candidates.push(decoded);
        } else {
          invalid++;
        }
      }
      if (rows.length < size) return result(invalid > 0 ? "partial" : "complete", invalid > 0 ? "invalid_vectors" : null);
    }
    return result("partial", "statement_vector_page_limit");
  } catch (error) {
    if (kind === "relation" && overlayTableMissing(error)) return result("complete", null);
    if (error instanceof SourceSemanticResourceExhausted) return result("partial", "read_budget", error.phase);
    return result("unavailable", "statement_vector_query_failed");
  }
}

function statementVectorPageStatement(database: StorageDatabase, kind: "key" | "relation", time?: string, excludeOverlay = false) {
  const relation = kind === "relation";
  const from = relation
    ? `${RELATION_TABLE} s JOIN source_index_targets t USING (workspace_id, generation_id, root_key)`
    : "source_index_targets t";
  const blob = relation ? "s.embedding_blob" : "v.embedding_blob";
  const noOverlayClause = !relation && excludeOverlay
    ? `AND NOT EXISTS (SELECT 1 FROM ${RELATION_TABLE} s WHERE s.workspace_id=t.workspace_id AND s.generation_id=t.generation_id AND s.root_key=t.root_key)`
    : "";
  return cachedReadStatement(database, `SELECT t.root_key,
      w.window_id, w.start_byte, w.end_byte, w.content_digest,
      octet_length(w.window_id)+octet_length(w.content_digest)+24 AS window_bytes,
      ${blob} AS embedding_blob, ${relation ? "v.embedding_blob" : "NULL"} AS key_blob,
      ${relation ? "s" : "v"}.dimensions AS dimensions
    FROM ${from}
    JOIN source_index_roots r ON r.workspace_id=t.workspace_id AND r.root_key=t.root_key
    JOIN source_index_windows w ON w.workspace_id=t.workspace_id AND w.generation_id=t.generation_id AND w.root_key=t.root_key
    ${relation ? "LEFT" : "INNER"} JOIN source_index_vectors v ON v.workspace_id=w.workspace_id AND v.generation_id=w.generation_id
      AND v.root_key=w.root_key AND v.window_id=w.window_id
    WHERE t.workspace_id=? AND t.generation_id=? AND t.root_key>? AND r.root_kind='source_record'
      AND json_type(r.target_json, '$.auxiliary')='object' AND w.ordinal=0
      ${noOverlayClause} ${time === undefined ? "" : `AND ${time}`}
    ORDER BY t.root_key ASC LIMIT ?`);
}

function decodeStatementVectorCandidate(
  row: Record<string, unknown>, targetRow: Record<string, unknown> | undefined,
  known: ReturnType<typeof parseSourceIndexQueryTarget> | undefined, workspaceId: string, dimensions: number,
  capture: SourceIndexTargetCapture | undefined, meter: QueryReadMeter
): StatementVectorCandidate | null {
  const windowBytes = readIntegerField(row, "window_bytes");
  const targetBytes = known === undefined ? readIntegerField(readRecord(targetRow, "statement vector target"), "target_bytes") : 0;
  const payloadBytes = windowBytes + targetBytes;
  const decodeWork = known === undefined ? payloadBytes : 5;
  const blobLen = Buffer.isBuffer(row.embedding_blob) ? row.embedding_blob.length : 0;
  const reservation = vectorDecodeReservation(payloadBytes, dimensions);
  meter.ledger.reserve(reservation.work_units - payloadBytes + decodeWork,
    reservation.memory_bytes - dimensions * 4 + blobLen, "statement vector candidate decode");
  meter.ledger.charge(decodeWork, 0, known === undefined ? "statement vector target decode" : "statement vector window fields");
  const source = known ?? parseSourceIndexQueryTarget(targetRow, workspaceId, meter);
  const rootKey = readStringField(row, "root_key");
  if (source.auxiliary === undefined || source.root_key !== rootKey) return null;
  const window = { window_id: readStringField(row, "window_id"), start_byte: readIntegerField(row, "start_byte"),
    end_byte: readIntegerField(row, "end_byte"), content_digest: readStringField(row, "content_digest") };
  if (readIntegerField(row, "dimensions") !== dimensions || !sourceIndexWindowWithinSource(window, source) || !Buffer.isBuffer(row.embedding_blob)) {
    return null;
  }
  meter.ledger.charge(dimensions, dimensions * 4, "statement vector decode");
  const embedding = decodeValidEmbeddingBlob(row.embedding_blob, dimensions);
  if (embedding === null) return null;
  if (known === undefined) meter.ledger.retain({ source, window }, "statement vector target and window");
  else {
    meter.ledger.retain(window, "statement vector window");
    meter.ledger.charge(1, 8, "statement vector captured target reference");
  }
  meter.ledger.charge(1, 64, "statement vector candidate retention");
  capture?.remember(source, meter);
  const candidate = { source, window, embedding };
  if (!Buffer.isBuffer(row.key_blob)) return candidate;
  meter.ledger.charge(dimensions, dimensions * 4, "statement key vector decode");
  const keyEmbedding = decodeValidEmbeddingBlob(row.key_blob, dimensions);
  return keyEmbedding === null ? candidate : { ...candidate, keyEmbedding };
}

function dequeueStatementRelationPending(database: StorageDatabase, workspaceId: string, generationId: string,
  rootKey: string): void {
  database.connection.prepare(`DELETE FROM ${PENDING_TABLE} WHERE workspace_id=? AND generation_id=? AND root_key=?`)
    .run(workspaceId, generationId, rootKey);
}

function rejected(reason: Extract<SourceIndexGuardedWriteResult, { status: "rejected" }>["reason"],
  resources: SourceIndexGuardedWriteResult["resources"]): SourceIndexGuardedWriteResult {
  return { status: "rejected", reason, resources };
}

function statementTarget(database: StorageDatabase, workspaceId: string, generationId: string, rootKey: string) {
  const raw = cachedReadStatement(database, `SELECT r.target_json FROM source_index_targets t
    JOIN source_index_roots r ON r.workspace_id=t.workspace_id AND r.root_key=t.root_key
    WHERE t.workspace_id=? AND t.generation_id=? AND t.root_key=?`).get(workspaceId, generationId, rootKey);
  return raw === undefined ? null : SourceIndexTargetSchema.parse(readJsonColumn(readRecord(raw, "source index target"), "target_json"));
}

function parseRelationFromGistText(gist: string, sha256: FieldContractSha256) {
  let parsed: unknown;
  try { parsed = JSON.parse(gist); } catch { return null; }
  const bound = BoundSourceStatementSchema.safeParse(parsed);
  if (!bound.success) return null;
  const relation = bound.data.statement.relation;
  return { relation, digest: hashContentDigest(relation, sha256) };
}

function readBoundedRelationGist(database: StorageDatabase, workspaceId: string, artifactId: string,
  maxBytes: number, sha256: FieldContractSha256) {
  const raw = cachedReadStatement(database, `SELECT octet_length(gist) AS gist_bytes,
    CASE WHEN octet_length(gist) <= ? THEN gist ELSE NULL END AS gist
    FROM evidence_capsules WHERE workspace_id=? AND object_id=? AND lifecycle_state='active'`)
    .get(maxBytes, workspaceId, artifactId);
  if (raw === undefined) return { status: "unavailable", gistBytes: 0 } as const;
  const row = readRecord(raw, "statement relation gist");
  const gistBytes = readIntegerField(row, "gist_bytes");
  if (gistBytes > maxBytes) return { status: "read_budget", gistBytes: 0 } as const;
  const gist = parseRelationFromGistText(readStringField(row, "gist"), sha256);
  return gist === null
    ? { status: "unavailable", gistBytes } as const
    : { status: "ready", gistBytes, ...gist } as const;
}

export function readStatementRelationText(database: StorageDatabase, records: SqliteFieldSourceRecordRepo,
  workspaceId: string, generationId: string, rootKey: string, budget: SourceIndexBudget,
  sha256: FieldContractSha256): SourceIndexStatementRelationTextRead {
  BoundedIdSchema.parse(workspaceId);
  assertIndexBudget(budget);
  const resources = { work: 0, native_bytes: 0 };
  const unknown = (reason: string): SourceIndexStatementRelationTextRead => ({ status: "unknown", reason, resources });
  const unavailable = (reason: string, dequeue = false): SourceIndexStatementRelationTextRead => {
    if (dequeue) dequeueStatementRelationPending(database, workspaceId, generationId, rootKey);
    return { status: "unavailable", reason, resources };
  };
  if (budget.work < 1) return unknown("statement_relation_text_read_budget");
  const generation = readSourceIndexGeneration(database, workspaceId, generationId);
  resources.work++;
  if (generation === null) return unavailable("missing_generation");
  if (resources.work >= budget.work) return unknown("statement_relation_text_read_budget");
  const source = statementTarget(database, workspaceId, generationId, rootKey);
  resources.work++;
  if (source === null || source.auxiliary === undefined) return unavailable("missing_target", true);
  const guard = guardSourceIndexTarget(database, records, source, {
    work: budget.work - resources.work, native_bytes: budget.native_bytes - resources.native_bytes });
  resources.work += guard.resources.work;
  resources.native_bytes += guard.resources.native_bytes;
  if (guard.status !== "ready") {
    return guard.status === "partial"
      ? unknown(guard.reason === "read_budget" ? "statement_relation_text_read_budget" : guard.reason)
      : unavailable(guard.reason, true);
  }
  if (resources.work >= budget.work) return unknown("statement_relation_text_read_budget");
  const gist = readBoundedRelationGist(database, source.target.workspace_id, source.auxiliary.artifact_id,
    budget.native_bytes - resources.native_bytes, sha256);
  resources.work++;
  resources.native_bytes += gist.gistBytes;
  if (gist.status === "read_budget") return unknown("statement_relation_text_read_budget");
  if (gist.status === "unavailable") return unavailable("statement_relation_unavailable", true);
  return { status: "ready", relation: gist.relation, resources };
}

export function writeStatementRelationVector(database: StorageDatabase, records: SqliteFieldSourceRecordRepo,
  sha256: FieldContractSha256, workspaceId: string, generationId: string, vector: SourceIndexStatementRelationVector,
  budget: SourceIndexBudget = SOURCE_INDEX_STANDALONE_BUDGET): SourceIndexGuardedWriteResult {
  const input = structuredClone({ workspaceId, generationId, vector, budget });
  BoundedIdSchema.parse(input.workspaceId);
  assertIndexBudget(input.budget);
  let resources = { work: 0, native_bytes: 0 };
  const generation = readSourceIndexGeneration(database, input.workspaceId, input.generationId);
  if (generation === null) return rejected("missing_generation", resources);
  const stale = sourceIndexBuildGuard(database, generation);
  if (stale !== null) return rejected(stale, resources);
  if (generation.status === "failed") return rejected("incomplete", resources);
  const source = statementTarget(database, input.workspaceId, input.generationId, input.vector.root_key);
  if (source === null || source.auxiliary === undefined) return rejected("missing_target", resources);
  const guard = guardSourceIndexTarget(database, records, source, input.budget);
  resources = guard.resources;
  if (guard.status !== "ready") return rejected(guard.status === "partial" ? guard.reason : "stale", resources);
  const profile = generation.selection.configuration.profile;
  const value = input.vector;
  if (value.root_key !== source.root_key || !(value.embedding instanceof Float32Array)
      || value.embedding.length !== profile.dimensions || !isFiniteNonzeroEmbedding(value.embedding)
      || !Number.isSafeInteger(value.token_count) || value.token_count < 1 || value.token_count > profile.max_input_tokens) {
    throw new StorageError("VALIDATION_FAILED", "statement relation vector requires compatible complete statement input");
  }
  if (resources.work >= input.budget.work) return rejected("read_budget", resources);
  resources.work++;
  try {
    const gist = readBoundedRelationGist(database, source.target.workspace_id, source.auxiliary.artifact_id,
      input.budget.native_bytes - resources.native_bytes, sha256);
    resources.native_bytes += gist.gistBytes;
    if (gist.status === "read_budget") return rejected("read_budget", resources);
    if (gist.status === "unavailable" || value.input_digest !== gist.digest) {
      throw new StorageError("VALIDATION_FAILED", "statement relation vector requires the published relation digest");
    }
    persistStatementRelationVector(database, input.workspaceId, input.generationId, value);
    return { status: "accepted", resources };
  } catch (error) {
    throw new SourceIndexOperationError(error, resources);
  }
}

function persistStatementRelationVector(database: StorageDatabase, workspaceId: string, generationId: string,
  value: SourceIndexStatementRelationVector): void {
  const dimensions = value.embedding.length;
  const blob = encodeEmbeddingBlob(value.embedding);
  const previous = cachedReadStatement(database, `SELECT dimensions,embedding_blob,token_count,input_digest
    FROM ${RELATION_TABLE} WHERE workspace_id=? AND generation_id=? AND root_key=?`)
    .get(workspaceId, generationId, value.root_key);
  if (previous !== undefined) {
    const persisted = readRecord(previous, "statement relation vector");
    if (readIntegerField(persisted, "dimensions") !== dimensions
        || readIntegerField(persisted, "token_count") !== value.token_count
        || readStringField(persisted, "input_digest") !== value.input_digest
        || !readBufferField(persisted, "embedding_blob").equals(blob)) {
      throw new StorageError("CONFLICT", "statement relation vector retry differs from its persisted result");
    }
  } else {
    database.connection.prepare(`INSERT INTO ${RELATION_TABLE}
      (workspace_id,generation_id,root_key,input_digest,dimensions,embedding_blob,token_count) VALUES(?,?,?,?,?,?,?)`)
      .run(workspaceId, generationId, value.root_key, value.input_digest, dimensions, blob, value.token_count);
  }
  dequeueStatementRelationPending(database, workspaceId, generationId, value.root_key);
}

function overlayTableMissing(error: unknown): boolean {
  return error instanceof Error && /no such table: source_statement_relation_(vectors|pending)/u.test(error.message);
}

type OverlayTargetRead = Readonly<{ status: "ready"; root_key: string | null; resources: SourceIndexResources }> |
  Readonly<{ status: "resource_exhausted"; reason: string; resources: SourceIndexResources }> |
  Exclude<SourceIndexReadResult, { status: "ready" }>;

const OVERLAY_SEEK_SCALAR_BYTES = 16;

export function nextStatementRelationOverlayTarget(database: StorageDatabase, workspaceId: string, generationId: string,
  afterRootKey: string | null, budget: SourceIndexBudget): OverlayTargetRead {
  BoundedIdSchema.parse(workspaceId);
  assertIndexBudget(budget);
  const resources = { work: 0, native_bytes: 0 };
  if (budget.work < 2 || budget.native_bytes < OVERLAY_SEEK_SCALAR_BYTES) {
    return { status: "resource_exhausted", reason: "overlay_target_read_budget", resources };
  }
  try {
    const genExists = cachedReadStatement(database,
      "SELECT 1 AS ok FROM source_index_generations WHERE workspace_id=? AND generation_id=?")
      .get(workspaceId, generationId);
    resources.work++;
    resources.native_bytes += 8;
    if (genExists === undefined) return { status: "unbound", reason: "missing_generation", resources };
    const maxKeyBytes = budget.native_bytes - OVERLAY_SEEK_SCALAR_BYTES;
    const raw = cachedReadStatement(database, `SELECT CASE WHEN octet_length(root_key) <= ? THEN root_key ELSE NULL END AS root_key,
      octet_length(root_key) AS key_bytes FROM ${PENDING_TABLE}
      WHERE workspace_id = ? AND generation_id = ? AND root_key > ? ORDER BY root_key LIMIT 1`)
      .get(maxKeyBytes, workspaceId, generationId, afterRootKey ?? "");
    resources.work++;
    if (raw === undefined) return { status: "ready", root_key: null, resources };
    resources.native_bytes += 8;
    const row = readRecord(raw, "statement relation overlay target");
    const keyBytes = readIntegerField(row, "key_bytes");
    if (keyBytes > maxKeyBytes) {
      return { status: "resource_exhausted", reason: "overlay_target_read_budget", resources };
    }
    const root_key = readStringField(row, "root_key");
    resources.native_bytes += keyBytes;
    return { status: "ready", root_key, resources };
  } catch (error) {
    if (overlayTableMissing(error)) return { status: "ready", root_key: null, resources };
    throw error instanceof SourceIndexOperationError ? error : new SourceIndexOperationError(error, resources);
  }
}

export function readStatementRelationVectors(database: StorageDatabase, workspaceId: string, keys: readonly string[],
  budget: SourceSemanticResourceBudget): SourceIndexStatementRelationVectorRead {
  BoundedIdSchema.parse(workspaceId);
  const captured = structuredClone({ keys: [...keys] });
  const meter = new QueryReadMeter(budget);
  const unknown = (reason: string): SourceIndexStatementRelationVectorRead =>
    ({ status: "unknown", reason, resources: meter.resources() });
  const ready = (vectors: readonly (Float32Array | null)[]): SourceIndexStatementRelationVectorRead =>
    ({ status: "ready", vectors, resources: meter.resources() });
  if (captured.keys.length === 0) return ready([]);
  try {
    const state = readSourceIndexQueryState(database, workspaceId, meter.remaining());
    meter.absorb(state.resources);
    if (!("binding" in state.state)) {
      if (state.state.status === "unbound" || state.state.reason === "missing_selection") {
        return ready(captured.keys.map(() => null));
      }
      return unknown(state.state.reason);
    }
    const dims = state.state.binding.dimensions, generationId = state.state.binding.generation_id;
    const expectedBytes = dims * 4;
    const lookupBatch = cachedReadStatement(database, `SELECT root_key, dimensions, octet_length(embedding_blob) AS blob_bytes,
      CASE WHEN dimensions = ? AND octet_length(embedding_blob) = ? THEN embedding_blob ELSE NULL END AS embedding_blob
      FROM ${RELATION_TABLE} WHERE workspace_id=? AND generation_id=? AND root_key IN (SELECT value FROM json_each(?))`);
    const vectors: (Float32Array | null)[] = [];
    let pos = 0;
    while (pos < captured.keys.length) {
      const uniqueKeys: string[] = [];
      const seenKeys = new Set<string>();
      let end = pos;
      const maxBatchKeys = Math.min(64, Math.max(1, meter.ledger.work), Math.max(1, Math.floor(meter.ledger.bytes / Math.max(1, 32 + expectedBytes))));
      while (end < captured.keys.length) {
        const key = captured.keys[end]!;
        if (typeof key !== "string" || key.length < 1 || key.length > 2048) break;
        if (!seenKeys.has(key)) {
          if (uniqueKeys.length >= maxBatchKeys) break;
          seenKeys.add(key);
          uniqueKeys.push(key);
        }
        end++;
      }
      if (end === pos) return unknown("invalid_relation_key");
      meter.ledger.reserve(1, 32 + expectedBytes);
      const byKey = new Map<string, Record<string, unknown>>();
      for (const raw of lookupBatch.all(dims, expectedBytes, workspaceId, generationId, JSON.stringify(uniqueKeys))) {
        const row = readRecord(raw, "statement relation vector");
        byKey.set(readStringField(row, "root_key"), row);
      }
      for (let i = pos; i < end; i++) {
        const key = captured.keys[i]!;
        meter.ledger.reserve(1, 32 + expectedBytes);
        meter.read(1, 0);
        const row = byKey.get(key);
        if (row === undefined) { vectors.push(null); continue; }
        const blob = row.embedding_blob;
        if (readIntegerField(row, "dimensions") !== dims || readIntegerField(row, "blob_bytes") !== expectedBytes
            || !Buffer.isBuffer(blob)) {
          return unknown("statement_relation_vector_dimension_mismatch");
        }
        meter.read(1, expectedBytes);
        meter.ledger.charge(dims, expectedBytes, "statement relation vector decode");
        const embedding = decodeValidEmbeddingBlob(blob, dims);
        if (embedding === null) return unknown("statement_relation_invalid_vector");
        vectors.push(embedding);
      }
      pos = end;
    }
    return ready(vectors);
  } catch (error) {
    if (overlayTableMissing(error)) return ready(captured.keys.map(() => null));
    if (error instanceof SourceSemanticResourceExhausted) return unknown("read_budget");
    if (error instanceof StorageError) return unknown("statement_relation_invalid_vector");
    throw error instanceof SourceIndexOperationError ? error : new SourceIndexOperationError(error, meter.resources());
  }
}
