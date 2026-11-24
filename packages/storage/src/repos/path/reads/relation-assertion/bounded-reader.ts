import { RelationFormationSourceObservationSchema, RelationValiditySchema, type RelationValidity } from "@do-soul/alaya-protocol";
import type { StorageDatabase } from "../../../../sqlite/db.js";
import { cachedReadStatement } from "../../../../sqlite/dynamic-prepared-statement-cache.js";
import { StorageError } from "../../../../shared/errors.js";
import { erasedAssertionSql } from "../../relation-assertion/erased-formation-evidence.js";
import { CURRENT_STATEMENT_MEMORY_FILTER_SQL, UNAVAILABLE_BOUND_STATEMENT_SQL } from "../../../source-index/statement-dependencies.js";

export interface RecallAssertionObservation {
  readonly assertionId: string;
  readonly workspaceId: string;
  readonly predicate: string;
  readonly sourceObjectId: string;
  readonly targetObjectId: string;
  readonly resultObjectId: string;
  readonly validity: RelationValidity;
  readonly evidenceRefs: readonly string[];
  readonly evidenceReceipts: readonly Readonly<{ evidenceId: string; eventId: string; eventType: string; occurredAt: string }>[];
  readonly sourceObservations: readonly Readonly<{ source_id: string; source_sha256: string }>[];
  readonly resolvedAt: string | null;
  readonly resolutionKind: string | null;
}

type BatchReadCost = Readonly<{ readonly nativeVisits: number; readonly nativeBytes: number; readonly rowsRead: number }>;

export const RELATION_RECALL_INDEX_SQL = `
CREATE INDEX IF NOT EXISTS idx_relation_recall_predicate
  ON relation_assertions(workspace_id, relation_kind, assertion_id);
CREATE INDEX IF NOT EXISTS idx_relation_recall_subject
  ON relation_assertions(workspace_id, lower(json_extract(anchors_json, '$.source_anchor.object_id')), relation_kind, assertion_id);
CREATE INDEX IF NOT EXISTS idx_source_statement_record_lower
  ON source_statement_artifacts(workspace_id, lower(record_id), artifact_id);
CREATE INDEX IF NOT EXISTS idx_statement_memory_binding_artifact
  ON source_statement_memory_bindings(workspace_id, artifact_id, memory_id);
CREATE INDEX IF NOT EXISTS idx_statement_memory_binding_memory_lower
  ON source_statement_memory_bindings(workspace_id, lower(memory_id), artifact_id);
`;

const READ_SQL = `
SELECT a.assertion_id, a.workspace_id, a.relation_kind,
       json_extract(a.anchors_json, '$.source_anchor.object_id') AS source_id,
       json_extract(a.anchors_json, '$.target_anchor.object_id') AS target_id,
       json_extract(a.formation_receipt_json, '$.parameters.result_object_id') AS result_id,
       a.formation_receipt_json, a.validity_json, e.evidence_id, e.source_event_id, e.source_event_type, e.source_occurred_at, r.resolved_at, r.resolution_kind
FROM relation_assertions a
JOIN relation_assertion_evidence e ON e.assertion_id = a.assertion_id
LEFT JOIN relation_assertion_resolution_current r ON r.assertion_id = a.assertion_id AND r.workspace_id = a.workspace_id
WHERE a.workspace_id = ? AND lower(json_extract(a.anchors_json, '$.source_anchor.object_id')) = ?
  AND a.relation_kind = ?
  AND NOT ${erasedAssertionSql("a.workspace_id", "a.assertion_id")}
  AND NOT EXISTS (
    SELECT 1 FROM projection_erase_barriers barrier
    WHERE barrier.workspace_id = a.workspace_id
      AND barrier.subject_kind = 'source_record'
      AND lower(barrier.subject_id) = lower(json_extract(a.anchors_json, '$.target_anchor.object_id'))
  )
  AND NOT EXISTS (
    SELECT 1 FROM memory_entries target_me
    WHERE target_me.workspace_id = a.workspace_id
      AND lower(target_me.object_id) = lower(json_extract(a.anchors_json, '$.target_anchor.object_id'))
      AND (
        target_me.lifecycle_state != 'active'
        OR EXISTS (
          SELECT 1 FROM privacy_current_quarantine q
          WHERE q.workspace_id = target_me.workspace_id
            AND q.object_kind = 'memory_entry'
            AND q.object_id = target_me.object_id
        )
      )
  )
  AND NOT EXISTS (
    SELECT 1 FROM source_statement_memory_bindings binding
    WHERE binding.workspace_id = a.workspace_id
      AND lower(binding.memory_id) = lower(json_extract(a.anchors_json, '$.target_anchor.object_id'))
      AND (${UNAVAILABLE_BOUND_STATEMENT_SQL})
  )
  AND a.assertion_id >= ? AND (a.assertion_id > ? OR e.evidence_id > ?)
ORDER BY a.assertion_id, e.evidence_id
LIMIT ?`;

const BRIDGED_READ_SQL = `
SELECT a.assertion_id, a.workspace_id, a.relation_kind,
       ? AS source_id,
       COALESCE(
         (
           SELECT tgt_ssa.record_id
           FROM source_statement_memory_bindings tgt_ssmb
           JOIN source_statement_artifacts tgt_ssa
             ON tgt_ssa.workspace_id = tgt_ssmb.workspace_id
            AND tgt_ssa.artifact_id = tgt_ssmb.artifact_id
           JOIN evidence_capsules tgt_ec
             ON tgt_ec.object_id = tgt_ssa.artifact_id
            AND tgt_ec.workspace_id = tgt_ssa.workspace_id
            AND tgt_ec.lifecycle_state = 'active'
           JOIN memory_entries tgt_me
             ON tgt_me.workspace_id = tgt_ssmb.workspace_id
            AND tgt_me.object_id = tgt_ssmb.memory_id
            AND tgt_me.lifecycle_state = 'active'
           WHERE tgt_ssmb.workspace_id = a.workspace_id
             AND lower(tgt_ssmb.memory_id) = lower(json_extract(a.anchors_json, '$.target_anchor.object_id'))
             AND NOT EXISTS (
               SELECT 1 FROM privacy_current_quarantine q
               WHERE q.workspace_id = tgt_me.workspace_id
                 AND q.object_kind = 'memory_entry'
                 AND q.object_id = tgt_me.object_id
             )
             AND NOT EXISTS (
               SELECT 1 FROM projection_erase_barriers b
               WHERE b.workspace_id = tgt_ssa.workspace_id
                 AND b.subject_kind = 'source_record'
                 AND b.subject_id = tgt_ssa.record_id
             )
           ORDER BY tgt_ssa.record_id ASC
           LIMIT 1
         ),
         json_extract(a.anchors_json, '$.target_anchor.object_id')
       ) AS target_id,
       json_extract(a.formation_receipt_json, '$.parameters.result_object_id') AS result_id,
       a.formation_receipt_json, a.validity_json, e.evidence_id, e.source_event_id, e.source_event_type, e.source_occurred_at, r.resolved_at, r.resolution_kind
FROM source_statement_artifacts ssa
CROSS JOIN source_statement_memory_bindings ssmb
  ON ssmb.workspace_id = ssa.workspace_id
 AND ssmb.artifact_id = ssa.artifact_id
CROSS JOIN relation_assertions a
  ON a.workspace_id = ssa.workspace_id
 AND lower(json_extract(a.anchors_json, '$.source_anchor.object_id')) = lower(ssmb.memory_id)
JOIN relation_assertion_evidence e ON e.assertion_id = a.assertion_id
JOIN evidence_capsules ec
  ON ec.object_id = ssa.artifact_id
 AND ec.workspace_id = ssa.workspace_id
 AND ec.lifecycle_state = 'active'
JOIN memory_entries
  ON memory_entries.workspace_id = ssmb.workspace_id
 AND memory_entries.object_id = ssmb.memory_id
 AND memory_entries.lifecycle_state = 'active'
LEFT JOIN relation_assertion_resolution_current r ON r.assertion_id = a.assertion_id AND r.workspace_id = a.workspace_id
WHERE ssa.workspace_id = ?
  AND lower(ssa.record_id) = ?
  AND a.relation_kind = ?
  AND NOT ${erasedAssertionSql("a.workspace_id", "a.assertion_id")}
  AND NOT EXISTS (
    SELECT 1 FROM privacy_current_quarantine q
    WHERE q.workspace_id = memory_entries.workspace_id
      AND q.object_kind = 'memory_entry'
      AND q.object_id = memory_entries.object_id
  )
  AND NOT EXISTS (
    SELECT 1 FROM projection_erase_barriers b
    WHERE b.workspace_id = ssa.workspace_id
      AND b.subject_kind = 'source_record'
      AND b.subject_id = ssa.record_id
  )
  ${CURRENT_STATEMENT_MEMORY_FILTER_SQL}
  AND NOT EXISTS (
    SELECT 1 FROM projection_erase_barriers barrier
    WHERE barrier.workspace_id = a.workspace_id
      AND barrier.subject_kind = 'source_record'
      AND lower(barrier.subject_id) = lower(json_extract(a.anchors_json, '$.target_anchor.object_id'))
  )
  AND NOT EXISTS (
    SELECT 1 FROM memory_entries target_me
    WHERE target_me.workspace_id = a.workspace_id
      AND lower(target_me.object_id) = lower(json_extract(a.anchors_json, '$.target_anchor.object_id'))
      AND (
        target_me.lifecycle_state != 'active'
        OR EXISTS (
          SELECT 1 FROM privacy_current_quarantine q
          WHERE q.workspace_id = target_me.workspace_id
            AND q.object_kind = 'memory_entry'
            AND q.object_id = target_me.object_id
        )
      )
  )
  AND NOT EXISTS (
    SELECT 1 FROM source_statement_memory_bindings binding
    WHERE binding.workspace_id = a.workspace_id
      AND lower(binding.memory_id) = lower(json_extract(a.anchors_json, '$.target_anchor.object_id'))
      AND (${UNAVAILABLE_BOUND_STATEMENT_SQL})
  )
  AND a.assertion_id >= ? AND (a.assertion_id > ? OR e.evidence_id > ?)
GROUP BY a.assertion_id, e.evidence_id
ORDER BY a.assertion_id, e.evidence_id
LIMIT ?`;

const HAS_BOUND_STATEMENTS_SQL = `SELECT 1 FROM source_statement_artifacts
  WHERE workspace_id = ? AND lower(record_id) = ?
  LIMIT 1`;

const BATCH_MAX_SUBJECTS = 64;
const BATCH_MAX_PREDICATES = 8;
const BATCH_MAX_LIMIT_PER_PAIR = 64;

const BATCH_ROW_COLUMNS = [
  "assertion_id",
  "workspace_id",
  "relation_kind",
  "source_id",
  "target_id",
  "result_id",
  "formation_receipt_json",
  "validity_json",
  "evidence_id",
  "source_event_id",
  "source_event_type",
  "source_occurred_at",
  "resolved_at",
  "resolution_kind"
] as const;

export type RelationReadResult = Readonly<{
  nativeVisits: number;
  nativeBytes: number;
  rawRows: readonly Record<string, unknown>[];
  observations: readonly RecallAssertionObservation[];
  rowsRead: number;
  bytesRead: number;
  truncated: boolean;
  committedThrough: string | null;
}>;

export class SqliteRelationRecallReader {
  public constructor(private readonly db: StorageDatabase) {}

  public prepareIndex(): void {
    this.db.connection.exec(RELATION_RECALL_INDEX_SQL);
  }

  public explain(workspaceId: string, subject: string, predicate: string) {
    return this.db.connection.prepare(`EXPLAIN QUERY PLAN ${READ_SQL}`).all(workspaceId, subject.toLowerCase(), predicate, "", "", "", 1);
  }

  public explainBridged(workspaceId: string, subject: string, predicate: string) {
    return this.db.connection.prepare(`EXPLAIN QUERY PLAN ${BRIDGED_READ_SQL}`).all(subject, workspaceId, subject.toLowerCase(), predicate, "", "", "", 1);
  }

  public read(
    workspaceId: string,
    subject: string | null,
    predicate: string,
    limit: number,
    nativeLimit = limit,
    afterAssertionId: string | null = null,
    asOf?: string
  ): RelationReadResult {
    if (!Number.isSafeInteger(limit) || limit < 0 || limit > 512 || !Number.isSafeInteger(nativeLimit) || nativeLimit < 0 || nativeLimit > 512) throw new Error("invalid assertion row limit");
    const fetchLimit = Math.min(limit, nativeLimit);
    if (!fetchLimit) {
      return Object.freeze({
        nativeVisits: 0, nativeBytes: 0, rawRows: [], observations: [], rowsRead: 0, bytesRead: 0, truncated: true,
        committedThrough: afterAssertionId
      });
    }
    const cursor = relationResumeParams(afterAssertionId);
    const boundedSql = applyAsOfSql(
      (subject === null ? READ_SQL.replace(" AND lower(json_extract(a.anchors_json, '$.source_anchor.object_id')) = ?", "") : READ_SQL)
        .replace("AND a.assertion_id >= ? AND (a.assertion_id > ? OR e.evidence_id > ?)", cursor.sql),
      asOf
    );
    const tail = [...cursor.params, fetchLimit];
    const parameters = subject === null ? [workspaceId, predicate, ...tail] : [workspaceId, subject.toLowerCase(), predicate, ...tail];
    const directFetched = cachedReadStatement(this.db, boundedSql).all(...(asOf === undefined ? parameters : [{ asOf }, ...parameters])) as readonly Record<string, unknown>[];
    const bridgedFetched = subject === null || !this.hasBoundStatements(workspaceId, subject)
      ? []
      : this.readBridged(workspaceId, subject, predicate, cursor, fetchLimit, asOf);
    const fetched = bridgedFetched.length === 0
      ? directFetched
      : mergeRelationPages(directFetched, bridgedFetched, fetchLimit);
    const preMergeAccounting = computePreMergeNativeAccounting(directFetched, bridgedFetched);
    return this.buildReadResult(fetched, fetchLimit, afterAssertionId, preMergeAccounting);
  }

  public readBatchBySubjects(
    workspaceId: string,
    subjects: readonly string[],
    predicates: readonly string[],
    limitPerPair: number,
    asOf?: string,
    options?: Readonly<{
      readonly maxBytes?: number;
      readonly onRead?: (stats: BatchReadCost) => void;
    }>
  ): ReadonlyMap<string, ReadonlyMap<string, RelationReadResult>> {
    if (subjects.length > BATCH_MAX_SUBJECTS) {
      throw new StorageError("VALIDATION_FAILED", `batch relation read exceeds max ${BATCH_MAX_SUBJECTS} subjects`);
    }
    if (predicates.length > BATCH_MAX_PREDICATES) {
      throw new StorageError("VALIDATION_FAILED", `batch relation read exceeds max ${BATCH_MAX_PREDICATES} predicates`);
    }
    if (!Number.isSafeInteger(limitPerPair) || limitPerPair < 0 || limitPerPair > BATCH_MAX_LIMIT_PER_PAIR) {
      throw new StorageError("VALIDATION_FAILED", "invalid batch assertion row limit");
    }
    const maxBytes = options?.maxBytes;
    if (maxBytes !== undefined && (!Number.isSafeInteger(maxBytes) || maxBytes < 0)) {
      throw new StorageError("VALIDATION_FAILED", "invalid batch assertion byte limit");
    }
    const dedupedSubjects: string[] = [];
    const seenSubjects = new Set<string>();
    for (const subject of subjects) {
      const lower = subject.toLowerCase();
      if (seenSubjects.has(lower)) continue;
      seenSubjects.add(lower);
      dedupedSubjects.push(subject);
    }
    const dedupedPredicates = [...new Set(predicates)];
    const bySubject = new Map<string, Map<string, RelationReadResult>>();
    if (dedupedSubjects.length === 0 || dedupedPredicates.length === 0) {
      return bySubject;
    }
    if (limitPerPair === 0) {
      const empty = Object.freeze({
        nativeVisits: 0, nativeBytes: 0, rawRows: [], observations: [], rowsRead: 0, bytesRead: 0, truncated: true,
        committedThrough: null
      });
      for (const subject of dedupedSubjects) {
        const byPredicate = new Map<string, RelationReadResult>();
        for (const predicate of dedupedPredicates) byPredicate.set(predicate, empty);
        bySubject.set(subject, byPredicate);
      }
      return bySubject;
    }
    const subjectEntries = dedupedSubjects.map((subject) => ({
      raw: subject,
      lower: subject.toLowerCase()
    }));
    const params: Record<string, unknown> = {
      workspaceId,
      subjects: JSON.stringify(subjectEntries),
      predicates: JSON.stringify(dedupedPredicates),
      limitPerPair,
      ...(asOf === undefined ? {} : { asOf })
    };
    const read = () => {
      if (maxBytes !== undefined) this.checkBatchByteLimit(params, asOf, maxBytes, options?.onRead);
      this.readBatchRows(params, asOf, limitPerPair, bySubject, options?.onRead);
      return bySubject;
    };
    // The size check and row read must see the same SQLite snapshot.
    return maxBytes === undefined || this.db.connection.inTransaction ? read() : this.db.connection.transaction(read)();
  }

  private checkBatchByteLimit(params: Record<string, unknown>, asOf: string | undefined, maxBytes: number,
    onRead?: (stats: BatchReadCost) => void): void {
    const preflight = cachedReadStatement(this.db, buildBatchRelationSizeSql(asOf)).get(params) as {
      readonly row_count: number;
      readonly field_bytes: number;
      readonly max_json_bytes: number;
    };
    const stats = {
      nativeVisits: Math.max(1, preflight.row_count), nativeBytes: preflight.field_bytes, rowsRead: preflight.row_count
    };
    onRead?.(stats);
    if (preflight.max_json_bytes > maxBytes) throw new StorageError("RESOURCE_LIMIT", "batch relation read exceeds byte budget", {
      details: { native_visits: stats.nativeVisits, native_bytes: stats.nativeBytes, row_visits: stats.rowsRead }
    });
  }

  private readBatchRows(params: Record<string, unknown>, asOf: string | undefined, limitPerPair: number,
    bySubject: Map<string, Map<string, RelationReadResult>>, onRead?: (stats: BatchReadCost) => void): void {
    const batchSql = buildBatchRelationSql(asOf);
    const iter = cachedReadStatement(this.db, batchSql).iterate(params) as IterableIterator<{
      readonly subject: string;
      readonly predicate: string;
      readonly direct: string;
      readonly bridged: string;
    }>;
    for (const row of iter) {
      const directRows = JSON.parse(row.direct) as readonly Record<string, unknown>[];
      const bridgedRows = JSON.parse(row.bridged) as readonly Record<string, unknown>[];
      const rowsRead = directRows.length + bridgedRows.length;
      onRead?.({ nativeVisits: Math.max(1, rowsRead), nativeBytes: Buffer.byteLength(row.direct) + Buffer.byteLength(row.bridged), rowsRead });
      const fetched = bridgedRows.length === 0
        ? directRows
        : mergeRelationPages(directRows, bridgedRows, limitPerPair);
      const preMergeAccounting = computePreMergeNativeAccounting(directRows, bridgedRows, row.direct, row.bridged);
      let byPredicate = bySubject.get(row.subject);
      if (byPredicate === undefined) {
        byPredicate = new Map<string, RelationReadResult>();
        bySubject.set(row.subject, byPredicate);
      }
      byPredicate.set(row.predicate, this.buildReadResult(fetched, limitPerPair, null, preMergeAccounting));
    }
  }

  private buildReadResult(
    fetched: readonly Record<string, unknown>[],
    fetchLimit: number,
    afterAssertionId: string | null,
    nativeAccounting?: Readonly<{ readonly nativeVisits: number; readonly nativeBytes: number }>
  ): RelationReadResult {
    // A full page retains an open cursor; exhaustion needs its own bounded read.
    const truncated = fetched.length === fetchLimit;
    const pageRows = fetched;
    const lastRow = pageRows.at(-1);
    const committedThrough = lastRow === undefined
      ? afterAssertionId
      : encodeRelationCursor(String(lastRow.assertion_id), String(lastRow.evidence_id));
    const bytesRead = Buffer.byteLength(JSON.stringify(pageRows), "utf8");
    const nativeVisits = Math.max(fetched.length, nativeAccounting?.nativeVisits ?? fetched.length);
    const nativeBytes = Math.max(bytesRead, nativeAccounting?.nativeBytes ?? bytesRead);
    return Object.freeze({
      nativeVisits,
      nativeBytes,
      rawRows: pageRows,
      observations: this.decode(pageRows, null),
      rowsRead: pageRows.length,
      bytesRead,
      truncated,
      committedThrough
    });
  }

  public decode(
    rows: readonly Record<string, unknown>[],
    incompleteId: string | boolean | null
  ): readonly RecallAssertionObservation[] {
    const skipId = incompleteId === true
      ? rows.at(-1)?.assertion_id ?? null
      : incompleteId === false || incompleteId === null
        ? null
        : incompleteId;
    const grouped = new Map<string, RecallAssertionObservation>();
    for (const row of rows) {
      if (row.assertion_id === skipId) continue;
      const id = String(row.assertion_id);
      const prior = grouped.get(id);
      const evidenceRefs = [...(prior?.evidenceRefs ?? []), String(row.evidence_id)];
      const sourceObservations = prior?.sourceObservations ?? sourceObservationsFrom(row.formation_receipt_json);
      grouped.set(id, Object.freeze({ assertionId: id, workspaceId: String(row.workspace_id),
        predicate: String(row.relation_kind), sourceObjectId: String(row.source_id), targetObjectId: String(row.target_id),
        resultObjectId: String(row.result_id), validity: prior?.validity ?? RelationValiditySchema.parse(JSON.parse(String(row.validity_json))),
        evidenceRefs: Object.freeze(evidenceRefs), resolvedAt: row.resolved_at === null ? null : String(row.resolved_at),
        evidenceReceipts: Object.freeze([...(prior?.evidenceReceipts ?? []), { evidenceId: String(row.evidence_id),
          eventId: String(row.source_event_id), eventType: String(row.source_event_type), occurredAt: String(row.source_occurred_at) }]),
        sourceObservations,
        resolutionKind: row.resolution_kind === null ? null : String(row.resolution_kind) }));
    }
    return Object.freeze([...grouped.values()]);
  }

  public hasConsecutiveHostSessionRounds(
    workspaceId: string,
    sourceRootId: string,
    targetRootId: string,
    direction: "prev_round_in_session" | "next_round_in_session",
    onRead?: (stats: BatchReadCost) => void
  ): boolean {
    const expectedDelta = direction === "next_round_in_session" ? 1 : -1;
    let row: unknown;
    try {
      row = cachedReadStatement(
        this.db,
        `SELECT 1 AS ok
         FROM host_session_messages src
         JOIN host_session_messages tgt
           ON tgt.workspace_id = src.workspace_id
          AND tgt.container_key = src.container_key
         WHERE src.workspace_id = ?
           AND src.round_root_id = ?
           AND tgt.round_root_id = ?
           AND src.round_index IS NOT NULL
           AND tgt.round_index IS NOT NULL
           AND tgt.round_index = src.round_index + ?
         LIMIT 1`
      ).get(workspaceId, sourceRootId, targetRootId, expectedDelta);
    } catch {
      return false;
    } finally {
      onRead?.({ nativeVisits: 1, nativeBytes: row === undefined ? 0 : Buffer.byteLength(JSON.stringify(row)), rowsRead: row === undefined ? 0 : 1 });
    }
    return row !== undefined;
  }

  private hasBoundStatements(workspaceId: string, subject: string): boolean {
    return cachedReadStatement(this.db, HAS_BOUND_STATEMENTS_SQL).get(workspaceId, subject.toLowerCase()) !== undefined;
  }

  private readBridged(
    workspaceId: string,
    subject: string,
    predicate: string,
    cursor: Readonly<{ readonly sql: string; readonly params: readonly string[] }>,
    fetchLimit: number,
    asOf: string | undefined
  ): readonly Record<string, unknown>[] {
    const bridgedSql = applyAsOfSql(
      BRIDGED_READ_SQL.replace("AND a.assertion_id >= ? AND (a.assertion_id > ? OR e.evidence_id > ?)", cursor.sql),
      asOf
    );
    const params = [subject, workspaceId, subject.toLowerCase(), predicate, ...cursor.params, fetchLimit];
    return cachedReadStatement(this.db, bridgedSql).all(...(asOf === undefined ? params : [{ asOf }, ...params])) as readonly Record<string, unknown>[];
  }
}

function buildBatchRelationBranches(asOf: string | undefined): Readonly<{
  readonly directBranch: string;
  readonly hasBoundBranch: string;
  readonly bridgedBranch: string;
}> {
  const directBranch = applyAsOfSql(READ_SQL, asOf)
    .replace("WHERE a.workspace_id = ?", "WHERE a.workspace_id = @workspaceId")
    .replace("AND lower(json_extract(a.anchors_json, '$.source_anchor.object_id')) = ?", "AND lower(json_extract(a.anchors_json, '$.source_anchor.object_id')) = v.subject")
    .replace("AND a.relation_kind = ?", "AND a.relation_kind = k.kind")
    .replace("AND a.assertion_id >= ? AND (a.assertion_id > ? OR e.evidence_id > ?)", "AND a.assertion_id >= '' AND (a.assertion_id > '' OR e.evidence_id > '')")
    .replace("LIMIT ?", "LIMIT @limitPerPair");
  const hasBoundBranch = HAS_BOUND_STATEMENTS_SQL
    .replace("WHERE workspace_id = ? AND lower(record_id) = ?", "WHERE workspace_id = @workspaceId AND lower(record_id) = v.subject");
  const bridgedBranch = applyAsOfSql(BRIDGED_READ_SQL, asOf)
    .replace("? AS source_id,", "v.raw_subject AS source_id,")
    .replace("WHERE ssa.workspace_id = ?", "WHERE ssa.workspace_id = @workspaceId")
    .replace("AND lower(ssa.record_id) = ?", "AND lower(ssa.record_id) = v.subject")
    .replace("AND a.relation_kind = ?", "AND a.relation_kind = k.kind")
    .replace("AND a.assertion_id >= ? AND (a.assertion_id > ? OR e.evidence_id > ?)", "AND a.assertion_id >= '' AND (a.assertion_id > '' OR e.evidence_id > '')")
    .replace("LIMIT ?", "LIMIT @limitPerPair");
  return { directBranch, hasBoundBranch, bridgedBranch };
}

function buildBatchRelationSizeSql(asOf: string | undefined): string {
  const { directBranch, hasBoundBranch, bridgedBranch } = buildBatchRelationBranches(asOf);
  const fieldBytes = BATCH_ROW_COLUMNS.filter(col => col !== "result_id" && col !== "formation_receipt_json")
    .map(col => `COALESCE(octet_length(CAST(s.${col} AS TEXT)), 0)`).join(" + ");
  const summarize = (branch: string) => {
    // Only the receipt length is needed here. Its extracted result_id cannot
    // exceed the receipt's byte length, even when JSON escapes are decoded.
    const sizes = branch.replace("json_extract(a.formation_receipt_json, '$.parameters.result_object_id') AS result_id,", "")
      .replace("a.formation_receipt_json, a.validity_json", "COALESCE(octet_length(a.formation_receipt_json), 0) AS receipt_bytes, a.validity_json");
    return `SELECT json_array(COUNT(*), COALESCE(SUM(${fieldBytes} + s.receipt_bytes), 0),
      COALESCE(SUM(s.receipt_bytes), 0)) FROM (${sizes}) AS s`;
  };
  // Quotes, colons, comma, null values, object and array delimiters. Every
  // input byte can require at most six JSON bytes (a control-byte escape).
  const rowOverhead = 3 + BATCH_ROW_COLUMNS.reduce((sum, col) => sum + col.length + 8, 0);
  return `
WITH v(raw_subject, subject) AS (
  SELECT json_extract(value, '$.raw'), json_extract(value, '$.lower') FROM json_each(@subjects)
), k(kind) AS (
  SELECT value FROM json_each(@predicates)
), pair_sizes AS MATERIALIZED (
  SELECT
    (${summarize(directBranch)}) AS direct,
    CASE WHEN EXISTS(${hasBoundBranch})
      THEN (${summarize(bridgedBranch)}) ELSE '[0,0,0]' END AS bridged
  FROM v CROSS JOIN k
), totals AS (
  SELECT COALESCE(SUM(json_extract(direct, '$[0]') + json_extract(bridged, '$[0]')), 0) AS row_count,
    COALESCE(SUM(json_extract(direct, '$[1]') + json_extract(bridged, '$[1]')), 0) AS field_bytes,
    COALESCE(SUM(json_extract(direct, '$[2]') + json_extract(bridged, '$[2]')), 0) AS receipt_bytes,
    COUNT(*) AS pairs
  FROM pair_sizes
)
SELECT row_count, field_bytes, 4 * pairs + ${rowOverhead} * row_count + 6 * (field_bytes + receipt_bytes) AS max_json_bytes FROM totals`;
}

function buildBatchRelationSql(asOf: string | undefined): string {
  const rowFields = BATCH_ROW_COLUMNS.map((col) => `'${col}', s.${col}`).join(", ");
  const { directBranch, hasBoundBranch, bridgedBranch } = buildBatchRelationBranches(asOf);
  return `
WITH v(raw_subject, subject) AS (
  SELECT json_extract(value, '$.raw'), json_extract(value, '$.lower') FROM json_each(@subjects)
), k(kind) AS (
  SELECT value FROM json_each(@predicates)
)
SELECT v.raw_subject AS subject,
       k.kind AS predicate,
       (SELECT json_group_array(json_object(${rowFields})) FROM (${directBranch}) AS s) AS direct,
       CASE WHEN EXISTS(${hasBoundBranch})
         THEN (SELECT json_group_array(json_object(${rowFields})) FROM (${bridgedBranch}) AS s)
         ELSE '[]'
       END AS bridged
FROM v CROSS JOIN k`;
}

function applyAsOfSql(sql: string, asOf: string | undefined): string {
  if (asOf === undefined) return sql;
  return sql.replace("LEFT JOIN relation_assertion_resolution_current r ON r.assertion_id = a.assertion_id AND r.workspace_id = a.workspace_id", `
LEFT JOIN event_log resolution_event ON resolution_event.event_id = (
  SELECT event_id FROM event_log
  WHERE workspace_id = a.workspace_id AND entity_id = a.assertion_id
    AND event_type = 'relation.assertion_resolved'
    AND alaya_utc_compare(json_extract(payload_json, '$.resolved_at'), @asOf) <= 0
  ORDER BY revision DESC LIMIT 1
)
LEFT JOIN relation_assertion_resolution_current r ON r.assertion_id = a.assertion_id
  AND r.workspace_id = a.workspace_id AND alaya_utc_compare(r.resolved_at, @asOf) <= 0`)
    .replace("r.resolved_at, r.resolution_kind", "COALESCE(json_extract(resolution_event.payload_json, '$.resolved_at'), r.resolved_at) AS resolved_at, COALESCE(json_extract(resolution_event.payload_json, '$.resolution_kind'), r.resolution_kind) AS resolution_kind")
    .replace("AND a.relation_kind = ?", "AND a.relation_kind = ? AND alaya_utc_compare(a.admitted_at, @asOf) <= 0");
}

function computePreMergeNativeAccounting(
  directRows: readonly Record<string, unknown>[],
  bridgedRows: readonly Record<string, unknown>[],
  rawDirectJson?: string,
  rawBridgedJson?: string
): Readonly<{ readonly nativeVisits: number; readonly nativeBytes: number }> {
  const nativeVisits = directRows.length + bridgedRows.length;
  const directBytes = directRows.length === 0
    ? 0
    : rawDirectJson !== undefined
      ? Math.max(Buffer.byteLength(rawDirectJson, "utf8"), Buffer.byteLength(JSON.stringify(directRows), "utf8"))
      : Buffer.byteLength(JSON.stringify(directRows), "utf8");
  const bridgedBytes = bridgedRows.length === 0
    ? 0
    : rawBridgedJson !== undefined
      ? Math.max(Buffer.byteLength(rawBridgedJson, "utf8"), Buffer.byteLength(JSON.stringify(bridgedRows), "utf8"))
      : Buffer.byteLength(JSON.stringify(bridgedRows), "utf8");
  return {
    nativeVisits,
    nativeBytes: nativeVisits === 0 ? Buffer.byteLength("[]", "utf8") : directBytes + bridgedBytes
  };
}

function mergeRelationPages(
  direct: readonly Record<string, unknown>[],
  bridged: readonly Record<string, unknown>[],
  limit: number
): readonly Record<string, unknown>[] {
  if (bridged.length === 0) return direct;
  if (direct.length === 0) return bridged.slice(0, limit);
  const byKey = new Map<string, Record<string, unknown>>();
  for (const row of direct) byKey.set(`${String(row.assertion_id)}\u0000${String(row.evidence_id)}`, row);
  for (const row of bridged) {
    const key = `${String(row.assertion_id)}\u0000${String(row.evidence_id)}`;
    if (!byKey.has(key)) byKey.set(key, row);
  }
  return [...byKey.values()]
    .sort((left, right) => {
      const a = String(left.assertion_id).localeCompare(String(right.assertion_id));
      return a !== 0 ? a : String(left.evidence_id).localeCompare(String(right.evidence_id));
    })
    .slice(0, limit);
}

function sourceObservationsFrom(raw: unknown): readonly Readonly<{ source_id: string; source_sha256: string }>[] {
  if (raw === null || raw === undefined) return Object.freeze([]);
  const parsed: unknown = JSON.parse(String(raw));
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    throw new StorageError("VALIDATION_FAILED", "Invalid relation formation receipt");
  }
  const observations = (parsed as { readonly source_observations?: unknown }).source_observations;
  if (observations === undefined) return Object.freeze([]);
  return Object.freeze(RelationFormationSourceObservationSchema.array().parse(observations)
    .map(({ source_id, source_sha256 }) => ({ source_id, source_sha256 })));
}

const RELATION_CURSOR_SEP = "\u001f";

function encodeRelationCursor(assertionId: string, evidenceId: string): string {
  return `${assertionId}${RELATION_CURSOR_SEP}${evidenceId}`;
}

function relationResumeParams(afterAssertionId: string | null): Readonly<{
  readonly sql: string;
  readonly params: readonly string[];
}> {
  if (afterAssertionId === null || afterAssertionId.length === 0) {
    return {
      sql: "AND a.assertion_id >= ? AND (a.assertion_id > ? OR e.evidence_id > ?)",
      params: ["", "", ""]
    };
  }
  const separator = afterAssertionId.indexOf(RELATION_CURSOR_SEP);
  if (separator <= 0) {
    return { sql: "AND a.assertion_id > ?", params: [afterAssertionId] };
  }
  const assertionId = afterAssertionId.slice(0, separator);
  const evidenceId = afterAssertionId.slice(separator + 1);
  return {
    sql: "AND a.assertion_id >= ? AND (a.assertion_id > ? OR e.evidence_id > ?)",
    params: [assertionId, assertionId, evidenceId]
  };
}
