import type { NativeSourceNomination, ObserverReaders } from "@do-soul/alaya-core";
import {
  SourceSemanticResourceExhausted,
  SourceSemanticResourceLedger,
  sourceGoldRootIdentity,
  sourceRecallTarget,
  type SourceEvidenceTarget
} from "@do-soul/alaya-protocol";

const MAX_ANCHORS = 16;
const MAX_NEIGHBORS = 8;
const SHORT_TURN_BYTES = 512;
const ADJACENCY_ALLOWANCE = { work_units: 4096, memory_bytes: 512 * 1024 } as const;

type NominationInput = Parameters<NonNullable<ObserverReaders["nominateSources"]>>[0];

/** Append verified physical turns to the captured frontier. Catalog-only
 * positions put them after every native hit and keep the native lane ranks.
 */
export function appendShortTurnContinuity(
  nomination: NativeSourceNomination,
  read: ObserverReaders["adjacentSourceRoots"],
  input: NominationInput,
  asOf: string
): NativeSourceNomination {
  if (read === undefined || input.sourceId !== undefined || input.taskObservationBlock !== undefined ||
    input.sourceTemplate !== undefined || input.sourceTaskObservation !== undefined ||
    input.questionTime !== undefined || nomination.result === null || !nomination.charged_by_caller) return nomination;

  const sources = nomination.result.nominations.map(({ source }) => source);
  const roots = sources.map(({ target }) => target);
  const seen = new Set(roots.map(sourceGoldRootIdentity));
  const head = sources.slice(0, MAX_ANCHORS);
  const anchors = head.filter(({ target, body_bytes }) =>
    target.root_kind === "source_record" && body_bytes > 0 && body_bytes <= SHORT_TURN_BYTES);
  if (anchors.length === 0 || anchors.length * 2 < head.length) return nomination;

  const meter = new SourceSemanticResourceLedger(ADJACENCY_ALLOWANCE);
  const added: SourceEvidenceTarget[] = [];
  let nativeBytes = 0;
  for (const { target } of anchors) {
    if (added.length >= MAX_NEIGHBORS || meter.work < 32 || meter.bytes < 16_384) break;
    const page = read({
      workspaceId: input.workspaceId, rootId: target.root_id, steps: 2, asOf,
      byteLimit: 4 * SHORT_TURN_BYTES, authorizedScopes: input.authorizedScopes,
      nativeByteLimit: meter.bytes, workLimit: meter.work
    });
    const work = Math.max(1, page.nativeWork ?? page.rowsRead);
    const bytes = page.nativeBytes ?? page.bytesRead;
    meter.charge(work, bytes, "ordinary short-turn adjacency");
    nativeBytes += bytes;
    for (const { row } of [...page.rows].sort((left, right) => left.step - right.step)) {
      if (added.length >= MAX_NEIGHBORS) break;
      if (row.kind !== "source_record" || row.workspace_id !== input.workspaceId || row.content_complete !== true ||
        row.retained_extent !== "body" || row.content_start !== 0 ||
        row.content_end === undefined || row.content_end <= 0 || row.content_end > SHORT_TURN_BYTES) continue;
      const root = sourceRecallTarget({ workspace_id: row.workspace_id, root_kind: row.kind,
        root_id: row.root_id, source_version: row.revision, content_digest: row.digest,
        evidence_object_id: row.evidence_object_id });
      const key = sourceGoldRootIdentity(root);
      if (seen.has(key)) continue;
      seen.add(key);
      added.push(root);
    }
  }
  const prior = nomination.acquisition_resources ?? nomination.result.resources;
  const acquisition_resources = { ...prior, work: prior.work + meter.spentWork,
    memory_bytes: prior.memory_bytes + meter.spentBytes, native_bytes: prior.native_bytes + nativeBytes };
  if (added.length === 0) return { ...nomination, acquisition_resources };
  const admitted_roots = [...roots, ...added];
  const catalog_positions = Object.fromEntries(admitted_roots.map((root, index) => [sourceGoldRootIdentity(root), index]));
  const retained = new SourceSemanticResourceLedger({ ...input.budget,
    memory_bytes: Math.max(0, input.budget.memory_bytes - (nomination.retained_bytes ?? 0)) });
  try { retained.retain({ admitted_roots, catalog_positions }, "ordinary short-turn frontier"); }
  catch (error) {
    if (!(error instanceof SourceSemanticResourceExhausted)) throw error;
    return { ...nomination, acquisition_resources };
  }
  return { ...nomination, admitted_roots, catalog_positions, acquisition_resources,
    retained_bytes: (nomination.retained_bytes ?? 0) + retained.spentBytes };
}
