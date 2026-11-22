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
const MAX_ADJACENT_BYTES_PER_TURN = 4096;

type AdjacentSourceRootEntry = Readonly<{
  readonly relation: "prev_round_in_session" | "next_round_in_session";
  readonly step: 1 | 2;
  readonly row: SourceRootRow;
}>;

type AdjacentWalkState = {
  readonly seen: Set<string>;
  remainingBytes: number;
};

type AdjacentWalkInput = Readonly<{
  readonly records: SqliteFieldSourceRecordRepo;
  readonly relations: SqliteRelationRecallReader;
  readonly openCurrent: SqliteSourceRootRecallReader["openCurrentSourceTarget"];
  readonly workspaceId: string;
  readonly rootId: string;
  readonly steps: 1 | 2;
  readonly asOf: string;
  readonly resolvedScopeClass: string | null;
}>;

export function readAdjacentSourceRoots(input: Readonly<{
  readonly records: SqliteFieldSourceRecordRepo;
  readonly relations: SqliteRelationRecallReader | undefined;
  readonly openCurrent: SqliteSourceRootRecallReader["openCurrentSourceTarget"];
  readonly workspaceId: string;
  readonly rootId: string;
  readonly steps: 1 | 2;
  readonly asOf: string;
  readonly remainingByteBudget: number;
  readonly anchorScopeClass?: string | null;
}>): readonly AdjacentSourceRootEntry[] {
  const { relations, workspaceId, rootId, steps, asOf, remainingByteBudget } = input;
  if (relations === undefined || remainingByteBudget < 1) return [];
  let resolvedScopeClass: string | null;
  if (input.anchorScopeClass !== undefined) {
    resolvedScopeClass = input.anchorScopeClass;
  } else {
    const anchorHead = input.records.findByIdBounded(workspaceId, rootId, 1, 0);
    if (anchorHead === null || anchorHead.resourceLimited || anchorHead.record === null) return [];
    resolvedScopeClass = anchorHead.record.scope_class ?? null;
  }
  const walkInput: AdjacentWalkInput = {
    records: input.records,
    relations,
    openCurrent: input.openCurrent,
    workspaceId,
    rootId,
    steps,
    asOf,
    resolvedScopeClass
  };
  const state: AdjacentWalkState = {
    seen: new Set<string>([rootId]),
    remainingBytes: Math.max(0, remainingByteBudget)
  };
  const previous = walkAdjacentDirection(walkInput, "prev_round_in_session", steps, state).reverse();
  const next = walkAdjacentDirection(walkInput, "next_round_in_session", 0, state);
  return [...previous, ...next];
}

function walkAdjacentDirection(
  input: AdjacentWalkInput,
  relation: "prev_round_in_session" | "next_round_in_session",
  trailingSlots: number,
  state: AdjacentWalkState
): AdjacentSourceRootEntry[] {
  const collected: AdjacentSourceRootEntry[] = [];
  let currentAnchor = input.rootId;
  for (let step = 1; step <= input.steps && state.remainingBytes > 0; step += 1) {
    const potentialSlots = (input.steps - step + 1) + trailingSlots;
    const turnBudget = Math.min(MAX_ADJACENT_BYTES_PER_TURN, state.remainingBytes,
      Math.max(1, Math.floor(state.remainingBytes / Math.max(1, potentialSlots))));
    const page = input.relations.read(input.workspaceId, currentAnchor, relation, RELATION_READ_LIMIT, RELATION_READ_LIMIT, null, input.asOf);
    let matched: AdjacentSourceRootEntry | null = null;
    let budgetExhausted = false;
    for (const obs of page.observations) {
      const candidateId = obs.targetObjectId;
      if (state.seen.has(candidateId) || obs.resolvedAt !== null || obs.resolutionKind !== null
        || !isRelationValidityActiveAt(obs.validity, input.asOf, NO_TIMELESS_POLICIES)) continue;
      const head = input.records.findByIdBounded(input.workspaceId, candidateId, 1, 0);
      const raw = head?.record ?? null;
      if (head === null || head.resourceLimited || raw === null || raw.source_body === null
        || (raw.scope_class ?? null) !== input.resolvedScopeClass
        || (raw.valid_from !== null && (compareUtcInstants(raw.valid_from, input.asOf) ?? 1) > 0)
        || (raw.valid_to !== null && (compareUtcInstants(input.asOf, raw.valid_to) ?? 0) >= 0)) continue;
      const target = sourceRecallTarget({ workspace_id: input.workspaceId, root_kind: "source_record",
        root_id: raw.record_id, source_version: raw.source_version, content_digest: raw.content_digest,
        evidence_object_id: raw.evidence_object_id });
      const opened = input.openCurrent(input.workspaceId, target, turnBudget, 0);
      if (opened.status !== "ok") continue;
      if (!opened.row.content_complete && opened.row.content_end === 0) { budgetExhausted = true; break; }
      state.remainingBytes = Math.max(0, state.remainingBytes - Buffer.byteLength(opened.row.content ?? "", "utf8"));
      state.seen.add(candidateId);
      matched = { relation, step: step as 1 | 2, row: opened.row };
      currentAnchor = candidateId;
      break;
    }
    if (budgetExhausted || matched === null) break;
    collected.push(matched);
  }
  return collected;
}
