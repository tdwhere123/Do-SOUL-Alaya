import { fieldContractSha256, type NativeSourceNomination, type ObserverReaders } from "@do-soul/alaya-core";
import { SourceSemanticResourceExhausted, SourceSemanticResourceLedger, sourceGoldRootIdentity } from "@do-soul/alaya-protocol";
import { SqliteFieldSourceRecordRepo, SqliteRelationRecallReader, StorageError, type StorageDatabase } from "@do-soul/alaya-storage";
import { resolveAnchorScopeClass, selectUnambiguousAdjacentCandidate,
  verifyAdjacentTargetIdentity } from "@do-soul/alaya-storage/adjacent-source-root-reader";

const PROTECTED_HEAD = 5;
const SHORT_TURN_BYTES = 512;
const PREDICATES = ["prev_round_in_session", "next_round_in_session"] as const;
const RELATION_LIMIT = 8;
const ALLOWANCE = { work_units: 512, memory_bytes: 2 * 1024 * 1024 };

type NominationInput = Parameters<NonNullable<ObserverReaders["nominateSources"]>>[0];

export function captureBracketedShortTurn(
  nomination: NativeSourceNomination,
  database: StorageDatabase,
  input: NominationInput,
  asOf: string
): NativeSourceNomination {
  if (input.sourceId !== undefined || input.taskObservationBlock !== undefined || input.sourceTemplate !== undefined
    || input.sourceTaskObservation !== undefined || input.questionTime !== undefined
    || nomination.result === null || !nomination.charged_by_caller) return nomination;
  const sources = nomination.result.nominations.map(({ source }) => source);
  const anchors = sources.slice(0, PROTECTED_HEAD).filter(({ target, body_bytes }) =>
    target.root_kind === "source_record" && body_bytes > 0 && body_bytes <= SHORT_TURN_BYTES);
  if (anchors.length < 2) return nomination;
  const meter = new SourceSemanticResourceLedger(ALLOWANCE);
  const records = new SqliteFieldSourceRecordRepo(database, fieldContractSha256);
  const relations = new SqliteRelationRecallReader(database);
  const ids = anchors.map(({ target }) => target.root_id);
  const seen = new Set(sources.map(({ target }) => target.root_id));
  const admitted = new Set(sources.map(({ target }) => sourceGoldRootIdentity(target)));
  let nativeBytes = 0;
  const debit = (work: number, bytes: number) => {
    nativeBytes += bytes;
    meter.charge(work, bytes, "short-turn bracket read");
  };
  const onRead = (stats: { nativeVisits: number; bytesRead: number }) => debit(stats.nativeVisits, stats.bytesRead);
  const allowance = () => ({ workLimit: meter.work, nativeByteLimit: meter.bytes });
  const consecutive = (source: string, target: string, direction: typeof PREDICATES[number]) =>
    relations.hasConsecutiveHostSessionRounds(input.workspaceId, source, target, direction,
      stats => debit(stats.nativeVisits, stats.nativeBytes));
  let bracket: NativeSourceNomination["short_turn_bracket"];
  try {
    meter.reserve(ids.length * PREDICATES.length * RELATION_LIMIT * 4, 1024, "short-turn batch reservation");
    const batch = relations.readBatchBySubjects(input.workspaceId, ids, PREDICATES, RELATION_LIMIT, asOf,
      { maxBytes: meter.bytes, onRead: stats => debit(stats.nativeVisits, stats.nativeBytes) });
    const byDirection = PREDICATES.map(direction => ids.flatMap(anchor => {
      const observation = selectUnambiguousAdjacentCandidate({
        workspaceId: input.workspaceId, read: batch.get(anchor)?.get(direction), direction, sourceRootId: anchor, asOf,
        hasConsecutiveHostSessionRounds: consecutive
      });
      return observation === null || seen.has(observation.targetObjectId) ? [] : [{ anchor, observation }];
    }));
    for (const next of byDirection[1]!) {
      const id = next.observation.targetObjectId;
      const prev = byDirection[0]!.find(candidate => candidate.anchor !== next.anchor &&
        candidate.observation.targetObjectId === id);
      if (prev === undefined || !consecutive(next.anchor, id, "next_round_in_session")
        || !consecutive(prev.anchor, id, "prev_round_in_session")) continue;
      const firstScope = resolveAnchorScopeClass(records, input.workspaceId, next.anchor, undefined, onRead, allowance());
      const secondScope = resolveAnchorScopeClass(records, input.workspaceId, prev.anchor, undefined, onRead, allowance());
      if (!firstScope.ok || !secondScope.ok || firstScope.scopeClass !== secondScope.scopeClass) continue;
      const identity = verifyAdjacentTargetIdentity({ records, workspaceId: input.workspaceId, observation: next.observation,
        asOf, anchorScopeClass: firstScope.scopeClass, authorizedScopes: input.authorizedScopes, allowance: allowance(), onRead });
      if (identity.status !== "eligible" || identity.bodyBytes < 1 || identity.bodyBytes > SHORT_TURN_BYTES
        || admitted.has(sourceGoldRootIdentity(identity.target))) continue;
      bracket = { target: identity.target, body_bytes: identity.bodyBytes, anchors: [next.anchor, prev.anchor] };
      break;
    }
  } catch (error) {
    if (!(error instanceof SourceSemanticResourceExhausted) && !(error instanceof StorageError && error.code === "RESOURCE_LIMIT")) throw error;
  }
  const prior = nomination.acquisition_resources ?? nomination.result.resources;
  const acquisition_resources = { ...prior, work: prior.work + meter.spentWork,
    memory_bytes: prior.memory_bytes + meter.spentBytes, native_bytes: prior.native_bytes + nativeBytes };
  if (bracket === undefined) return { ...nomination, acquisition_resources };
  const roots = sources.map(source => source.target);
  const admitted_roots = [...roots.slice(0, PROTECTED_HEAD), bracket.target, ...roots.slice(PROTECTED_HEAD)];
  const catalog_positions = Object.fromEntries(admitted_roots.map((root, index) => [sourceGoldRootIdentity(root), index]));
  const retained = new SourceSemanticResourceLedger({ ...input.budget,
    memory_bytes: Math.max(0, input.budget.memory_bytes - (nomination.retained_bytes ?? 0)) });
  try { retained.retain({ admitted_roots, catalog_positions, bracket }, "ordinary short-turn bracket"); }
  catch (error) {
    if (!(error instanceof SourceSemanticResourceExhausted)) throw error;
    return { ...nomination, acquisition_resources };
  }
  return { ...nomination, admitted_roots, catalog_positions, short_turn_bracket: bracket, acquisition_resources,
    retained_bytes: (nomination.retained_bytes ?? 0) + retained.spentBytes };
}
