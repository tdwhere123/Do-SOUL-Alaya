import {
  authorizeSourceIndexScope,
  extractDiscourseTurnSignals,
  fieldContractSha256,
  rankDiscourseHypergraphNeighbors,
  RecallService,
  type DiscourseAnchorSeed,
  type DiscourseRoundEdge,
  type DiscourseTurnSignals
} from "@do-soul/alaya-core";
import {
  compareUtcInstants, isRelationValidityActiveAt, sourceIndexTarget, sourceRecallTarget,
  SourceSemanticResourceExhausted, SourceSemanticResourceLedger, type SourceIndexTarget
} from "@do-soul/alaya-protocol";
import { SqliteFieldSourceRecordRepo, SqliteRelationRecallReader, type StorageDatabase } from "@do-soul/alaya-storage";

const ANCHOR_CAP = 16;
const SECOND_HOP_CAP = 12;
const NEIGHBOR_CAP = 6;
const RELATION_PAGE = 16;
const SIGNAL_SNIPPET_BYTES = 192;
const NO_TIMELESS_POLICIES = new Set<string>();

export type StructuralMemberScope = Readonly<{
  workspaceId: string;
  asOf: string;
  authorizedScopes?: readonly string[] | null;
  sourceId?: string;
}>;

type NeighborInput = StructuralMemberScope & Readonly<{
  anchors: readonly string[];
  exclude: ReadonlySet<string>;
  limit?: number;
}>;

/** Propagates 2-hop session discourse hyperedges (Q&A prompt-reply + anaphoric antecedents) under a bounded ledger. */
export function collectSoftStructuralNeighbors(database: StorageDatabase, input: NeighborInput): readonly SourceIndexTarget[] {
  if (input.authorizedScopes === undefined || input.authorizedScopes?.length === 0 || input.anchors.length === 0) return [];
  const sessionGrades = Object.entries(RecallService.sessionStructuralGrades ?? {});
  if (sessionGrades.length === 0) return [];
  const relations = new SqliteRelationRecallReader(database);
  const records = new SqliteFieldSourceRecordRepo(database, fieldContractSha256);
  const ledger = new SourceSemanticResourceLedger({ work_units: 4096, memory_bytes: 4 * 1024 * 1024 });
  const anchors: DiscourseAnchorSeed[] = [];
  const edges: DiscourseRoundEdge[] = [];
  const turns = new Map<string, DiscourseTurnSignals>();
  const neighbors: SourceIndexTarget[] = [];
  const targetCap = input.limit ?? NEIGHBOR_CAP;
  try {
    const hop1Frontier: string[] = [];
    const seenHop1 = new Set<string>();
    for (const [anchorRank, anchor] of [...new Set(input.anchors)].slice(0, ANCHOR_CAP).entries()) {
      const sig = readTurnSignals(records, input.workspaceId, anchor, turns, ledger);
      if (sig === null) continue;
      anchors.push({ root_id: anchor, anchor_rank: anchorRank, base_grade: 960 });
      for (const [kind, grade] of sessionGrades) {
        if (kind !== "prev_round_in_session" && kind !== "next_round_in_session") continue;
        const page = relations.read(input.workspaceId, anchor, kind, RELATION_PAGE, RELATION_PAGE, null, input.asOf);
        ledger.charge(1 + page.nativeVisits, page.nativeBytes, "member structural adjacency");
        for (const row of page.observations) {
          if (row.resolvedAt !== null || row.resolutionKind !== null ||
              !isRelationValidityActiveAt(row.validity, input.asOf, NO_TIMELESS_POLICIES)) continue;
          readTurnSignals(records, input.workspaceId, row.targetObjectId, turns, ledger);
          edges.push({ from_root_id: anchor, to_root_id: row.targetObjectId, relation_kind: kind, grade });
          if (!input.exclude.has(row.targetObjectId) && !seenHop1.has(row.targetObjectId) && hop1Frontier.length < SECOND_HOP_CAP) {
            seenHop1.add(row.targetObjectId);
            hop1Frontier.push(row.targetObjectId);
          }
        }
      }
    }
    for (const mid of hop1Frontier) {
      if (turns.get(mid) === undefined) continue;
      for (const [kind, grade] of sessionGrades) {
        if (kind !== "prev_round_in_session" && kind !== "next_round_in_session") continue;
        const page = relations.read(input.workspaceId, mid, kind, RELATION_PAGE, RELATION_PAGE, null, input.asOf);
        ledger.charge(1 + page.nativeVisits, page.nativeBytes, "member structural 2-hop adjacency");
        for (const row of page.observations) {
          if (input.exclude.has(row.targetObjectId) || row.resolvedAt !== null || row.resolutionKind !== null ||
              !isRelationValidityActiveAt(row.validity, input.asOf, NO_TIMELESS_POLICIES)) continue;
          readTurnSignals(records, input.workspaceId, row.targetObjectId, turns, ledger);
          edges.push({ from_root_id: mid, to_root_id: row.targetObjectId, relation_kind: kind, grade });
        }
      }
    }
    const ranked = rankDiscourseHypergraphNeighbors({
      anchors, turns, edges, exclude: input.exclude, limit: targetCap * 2
    });
    for (const candidate of ranked) {
      const source = readNeighbor(records, input, candidate.root_id, ledger);
      if (source !== null) neighbors.push(source);
      if (neighbors.length === targetCap) break;
    }
  } catch (error) {
    if (!(error instanceof SourceSemanticResourceExhausted)) throw error;
  }
  return neighbors;
}

function readTurnSignals(
  records: SqliteFieldSourceRecordRepo,
  workspaceId: string,
  rootId: string,
  cache: Map<string, DiscourseTurnSignals>,
  ledger: SourceSemanticResourceLedger
): DiscourseTurnSignals | null {
  const cached = cache.get(rootId);
  if (cached !== undefined) return cached;
  ledger.charge(1, 0, "member structural turn currentness");
  if (records.readTargetAvailability(workspaceId, rootId) !== "ok") return null;
  const read = records.findByIdBounded(workspaceId, rootId, SIGNAL_SNIPPET_BYTES, 0, {
    workLimit: ledger.work, nativeByteLimit: ledger.bytes
  });
  if (read === null || read.resourceLimited || read.record === null || read.record.source_body === null) return null;
  ledger.charge(1 + read.dependencyWork, read.nativeBytes + read.metadataBytes, "member structural turn signals");
  const signals = extractDiscourseTurnSignals(rootId, read.record.source_body, read.bodyBytes, read.record.speaker);
  cache.set(rootId, signals);
  return signals;
}

function readNeighbor(records: SqliteFieldSourceRecordRepo, input: NeighborInput, root: string,
  ledger: SourceSemanticResourceLedger): SourceIndexTarget | null {
  ledger.charge(1, 0, "member structural target currentness");
  if (records.readTargetAvailability(input.workspaceId, root) !== "ok") return null;
  const read = records.findByIdBounded(input.workspaceId, root, 1, 0, {
    workLimit: ledger.work, nativeByteLimit: ledger.bytes
  });
  if (read === null) return null;
  ledger.charge(1 + read.dependencyWork, read.nativeBytes + read.metadataBytes, "member structural target identity");
  const row = read.record;
  if (read.resourceLimited || row === null || row.source_body === null
    || (input.sourceId !== undefined && row.source_id !== input.sourceId)
    || (row.valid_from !== null && (compareUtcInstants(row.valid_from, input.asOf) ?? 1) > 0)
    || (row.valid_to !== null && (compareUtcInstants(input.asOf, row.valid_to) ?? 0) >= 0)) return null;
  const source = sourceIndexTarget(sourceRecallTarget({
    workspace_id: input.workspaceId, root_kind: "source_record", root_id: row.record_id,
    source_version: row.source_version, content_digest: row.content_digest, evidence_object_id: row.evidence_object_id
  }), row.source_id, read.bodyBytes);
  try { authorizeSourceIndexScope(row.scope_class, source, input.authorizedScopes ?? null); }
  catch { return null; }
  return source;
}
