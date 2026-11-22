import {
  compareUtcInstants,
  isRelationValidityActiveAt,
  sourceRecallTarget
} from "@do-soul/alaya-protocol";
import type { SqliteRelationRecallReader } from "../path/reads/relation-assertion/bounded-reader.js";
import type { SqliteFieldSourceRecordRepo } from "./source-repo.js";
import type { SourceRootRow, SqliteSourceRootRecallReader } from "./bounded-source-root-reader.js";

const NO_TIMELESS_POLICIES = new Set<string>();
const RELATION_READ_LIMIT = 8;

type AdjacentSourceRootEntry = Readonly<{
  readonly relation: "prev_round_in_session" | "next_round_in_session";
  readonly step: 1 | 2;
  readonly row: SourceRootRow;
}>;

export function readAdjacentSourceRoots(input: Readonly<{
  readonly records: SqliteFieldSourceRecordRepo;
  readonly relations: SqliteRelationRecallReader | undefined;
  readonly openCurrent: SqliteSourceRootRecallReader["openCurrentSourceTarget"];
  readonly workspaceId: string;
  readonly rootId: string;
  readonly steps: 1 | 2;
  readonly asOf: string;
  readonly byteBudgetPerTurn: number;
}>): readonly AdjacentSourceRootEntry[] {
  const { relations, workspaceId, rootId, steps, asOf, byteBudgetPerTurn } = input;
  if (relations === undefined) return [];
  const seen = new Set<string>([rootId]);
  const walkDirection = (
    relation: "prev_round_in_session" | "next_round_in_session"
  ): AdjacentSourceRootEntry[] => {
    const collected: AdjacentSourceRootEntry[] = [];
    let currentAnchor = rootId;
    for (let step = 1; step <= steps; step += 1) {
      const page = relations.read(workspaceId, currentAnchor, relation, RELATION_READ_LIMIT, RELATION_READ_LIMIT, null, asOf);
      let matched: AdjacentSourceRootEntry | null = null;
      for (const obs of page.observations) {
        const candidateId = obs.targetObjectId;
        if (
          seen.has(candidateId) ||
          obs.resolvedAt !== null ||
          obs.resolutionKind !== null ||
          !isRelationValidityActiveAt(obs.validity, asOf, NO_TIMELESS_POLICIES)
        ) {
          continue;
        }
        const head = input.records.findByIdBounded(workspaceId, candidateId, 1, 0);
        const raw = head?.record ?? null;
        if (
          head === null ||
          head.resourceLimited ||
          raw === null ||
          raw.source_body === null ||
          (raw.valid_from !== null && (compareUtcInstants(raw.valid_from, asOf) ?? 1) > 0) ||
          (raw.valid_to !== null && (compareUtcInstants(asOf, raw.valid_to) ?? 0) >= 0)
        ) {
          continue;
        }
        const target = sourceRecallTarget({
          workspace_id: workspaceId,
          root_kind: "source_record",
          root_id: raw.record_id,
          source_version: raw.source_version,
          content_digest: raw.content_digest,
          evidence_object_id: raw.evidence_object_id
        });
        const opened = input.openCurrent(workspaceId, target, byteBudgetPerTurn, 0);
        if (opened.status !== "ok") continue;
        seen.add(candidateId);
        matched = { relation, step: step as 1 | 2, row: opened.row };
        currentAnchor = candidateId;
        break;
      }
      if (matched === null) break;
      collected.push(matched);
    }
    return collected;
  };
  const previous = walkDirection("prev_round_in_session").reverse();
  const next = walkDirection("next_round_in_session");
  return [...previous, ...next];
}
