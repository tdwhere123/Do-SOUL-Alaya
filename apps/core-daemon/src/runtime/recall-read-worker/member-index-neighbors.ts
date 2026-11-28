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
const FRONTIER_CAP = 12;
const MEMBER_MAX_HOPS = 4;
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

/** Propagates session discourse hyperedges under the same bounded read ledger at every hop. */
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
    for (const [anchorRank, anchor] of [...new Set(input.anchors)].slice(0, ANCHOR_CAP).entries()) {
      if (readTurnSignals(records, input.workspaceId, anchor, turns, ledger) === null) continue;
      anchors.push({ root_id: anchor, anchor_rank: anchorRank, base_grade: 960 });
    }
    let frontier = anchors.map(({ root_id }) => root_id);
    const expanded = new Set(frontier);
    try {
      for (let depth = 0; depth < MEMBER_MAX_HOPS && frontier.length > 0; depth += 1) {
        const next = new Set<string>();
        for (const root of frontier) {
          for (const [kind, grade] of sessionGrades) {
            if (kind !== "prev_round_in_session" && kind !== "next_round_in_session") continue;
            const page = relations.read(input.workspaceId, root, kind, RELATION_PAGE, RELATION_PAGE, null, input.asOf);
            ledger.charge(1 + page.nativeVisits, page.nativeBytes, "member structural adjacency");
            for (const row of page.observations) {
              if (row.resolvedAt !== null || row.resolutionKind !== null ||
                  !isRelationValidityActiveAt(row.validity, input.asOf, NO_TIMELESS_POLICIES)) continue;
              const target = row.targetObjectId;
              const signals = readTurnSignals(records, input.workspaceId, target, turns, ledger);
              edges.push({ from_root_id: root, to_root_id: target, relation_kind: kind, grade });
              if (signals !== null && !input.exclude.has(target) && !expanded.has(target) && next.size < FRONTIER_CAP) {
                next.add(target);
              }
            }
          }
        }
        frontier = [...next];
        for (const root of frontier) expanded.add(root);
      }
    } catch (error) {
      if (!(error instanceof SourceSemanticResourceExhausted)) throw error;
    }
    const ranked = rankDiscourseHypergraphNeighbors({
      anchors, turns, edges, exclude: input.exclude, limit: targetCap * 2, max_hops: MEMBER_MAX_HOPS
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
