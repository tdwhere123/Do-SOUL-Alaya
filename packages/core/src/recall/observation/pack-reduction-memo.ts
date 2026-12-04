import type {
  PackCandidatePassage, PhysicalByteInterval, SourceExposureDescriptor, SourceSemanticResourceLedger
} from "@do-soul/alaya-protocol";
import { indexScopeInventoryPins, scopeInventoryIncludesExposure } from "./dred-evidence-revision.js";
import type { PackTaskContext } from "./interval-union-pack-selector.js";
import {
  inferDefaultWorkspaceId, mergePinnedByteRuns, mergeVersionedPhysicalIntervals, observationOperandSpans, versionedPinKey
} from "./physical-interval-coverage.js";
import { reduceTaskEvidenceWithGrounding } from "./task-evidence-reducer.js";
import type { TaskEvidenceWorkCounters } from "./task-evidence-work-counters.js";

const MAX_REDUCTIONS = 512;

type ExposureGroup = {
  sources: SourceExposureDescriptor[];
  buffers: Map<SourceExposureDescriptor, Buffer>;
  runs?: ReturnType<typeof mergePinnedByteRuns>;
};

function indexExposures(exposures: readonly SourceExposureDescriptor[] | undefined, defaultWs: string) {
  const byPin = new Map<string, ExposureGroup>();
  for (const exp of exposures ?? []) {
    const pin = versionedPinKey(exp, defaultWs);
    const group = byPin.get(pin);
    if (group === undefined) byPin.set(pin, { sources: [exp], buffers: new Map() });
    else group.sources.push(exp);
  }
  return byPin;
}

function exposureBuffer(group: ExposureGroup, exposure: SourceExposureDescriptor): Buffer {
  const cached = group.buffers.get(exposure);
  if (cached !== undefined) return cached;
  const bytes = Buffer.from(exposure.text, "utf8");
  group.buffers.set(exposure, bytes);
  return bytes;
}

function sliceExposure(group: ExposureGroup, { start_byte, end_byte }: PhysicalByteInterval): SourceExposureDescriptor | undefined {
  const single = group.sources.find((exp) => exp.start_byte <= start_byte && exp.end_byte >= end_byte);
  let text: string;
  if (single !== undefined) {
    text = start_byte === single.start_byte && end_byte === single.end_byte
      ? single.text
      : exposureBuffer(group, single).subarray(start_byte - single.start_byte, end_byte - single.start_byte).toString("utf8");
  } else {
    // A pin can have conflicting chunks. Cache that result as well as successful merges.
    if (!Object.hasOwn(group, "runs")) {
      group.runs = mergePinnedByteRuns(group.sources.map((exp) => ({
        start_byte: exp.start_byte, end_byte: exp.end_byte, bytes: exposureBuffer(group, exp)
      })));
    }
    const run = group.runs?.find((r) => r.start_byte <= start_byte && r.end_byte >= end_byte);
    if (run === undefined) return undefined;
    text = run.bytes.subarray(start_byte - run.start_byte, end_byte - run.start_byte).toString("utf8");
  }
  if (Buffer.byteLength(text, "utf8") !== end_byte - start_byte) return undefined;
  const { workspace_id, root_id, source_version, content_digest } = single ?? group.sources[0]!;
  return {
    workspace_id, root_id, source_version, content_digest, start_byte, end_byte, text,
    ...(single?.recorded_at === undefined ? {} : { recorded_at: single.recorded_at }),
    ...(single?.turn_attribution === undefined ? {} : { turn_attribution: single.turn_attribution })
  };
}

function sliceIndexedExposures(
  byPin: ReadonlyMap<string, ExposureGroup>, intervals: readonly PhysicalByteInterval[], defaultWs: string
): readonly SourceExposureDescriptor[] | undefined {
  if (byPin.size === 0) return undefined;
  const seen = new Set<string>();
  const sliced: SourceExposureDescriptor[] = [];
  for (const iv of intervals) {
    if (iv.end_byte <= iv.start_byte) continue;
    const pin = versionedPinKey(iv, defaultWs);
    const group = byPin.get(pin);
    if (group === undefined) continue;
    const key = `${pin}:${iv.start_byte}:${iv.end_byte}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const exposure = sliceExposure(group, iv);
    if (exposure !== undefined) sliced.push(exposure);
  }
  return sliced;
}

/** Preserves the exact delivered UTF-8 slices, including slices spanning adjacent chunks. */
export function sliceExposuresToDeliveredIntervals(
  exposures: readonly SourceExposureDescriptor[] | undefined,
  intervals: readonly PhysicalByteInterval[],
  defaultWs = ""
): readonly SourceExposureDescriptor[] | undefined {
  return sliceIndexedExposures(indexExposures(exposures, defaultWs), intervals, defaultWs);
}

function scopePins(ctx: PackTaskContext) {
  const certificate = ctx.scope_certificate;
  return certificate?.status === "exhausted_under_contract"
    ? [...certificate.inventory_pins, ...certificate.extraction_receipts]
    : [];
}

function indexRelevantPins(ctx: PackTaskContext, inventory: ReturnType<typeof scopePins>) {
  const fixed = new Set<string>();
  const workspaceRelative: Array<Parameters<typeof versionedPinKey>[0]> = [];
  for (const o of ctx.observations) {
    fixed.add(versionedPinKey(o));
    for (const span of observationOperandSpans(o)) fixed.add(versionedPinKey(span, o.workspace_id));
  }
  for (const pin of [...inventory, ...(ctx.contract.declared_scope.authorized_inventory_pins ?? [])]) {
    fixed.add(versionedPinKey(pin));
  }
  const relationSpans = [
    ...[...(ctx.equality_edges ?? []), ...(ctx.difference_edges ?? [])].flatMap((edge) => edge.supporting_spans),
    ...(ctx.guard_constraints ?? []).flatMap((guard) =>
      guard.provenance.kind === "source_witness" ? guard.provenance.supporting_spans : [])
  ];
  for (const span of relationSpans) {
    if (span.workspace_id === undefined) workspaceRelative.push(span);
    else fixed.add(versionedPinKey(span));
  }
  const byWorkspace = new Map<string, ReadonlySet<string>>();
  return (ws: string): ReadonlySet<string> => {
    const existing = byWorkspace.get(ws);
    if (existing !== undefined) return existing;
    const pins = new Set([...fixed, ...workspaceRelative.map((span) => versionedPinKey(span, ws))]);
    byWorkspace.set(ws, pins);
    return pins;
  };
}

function workspaceAgnosticKey(pin: Parameters<typeof versionedPinKey>[0]): string {
  return versionedPinKey({ ...pin, workspace_id: undefined });
}

function orderedPinEntries<T>(byPin: ReadonlyMap<string, T>) {
  return [...byPin].sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0);
}

function relevantExposureSlices(exposures: readonly SourceExposureDescriptor[] | undefined, pins: ReadonlySet<string>) {
  const byPin = new Map<string, Array<readonly [number, number]>>();
  for (const exp of exposures ?? []) {
    const pin = versionedPinKey(exp);
    if (!pins.has(pin)) continue;
    const ranges = byPin.get(pin) ?? [];
    ranges.push([exp.start_byte, exp.end_byte]);
    byPin.set(pin, ranges);
  }
  // For a fixed source pool, each range identifies its text, time and attribution.
  // Preserve within-pin order because equal-width attribution matches use the first slice.
  return orderedPinEntries(byPin);
}

export type PackReductionSession = ReturnType<typeof createPackReductionSession>;

export function reduceDeliveredPack(
  ctx: PackTaskContext, observations: PackTaskContext["observations"], intervals: readonly PhysicalByteInterval[],
  exposures: readonly SourceExposureDescriptor[] | undefined, meter?: SourceSemanticResourceLedger,
  workCounters?: TaskEvidenceWorkCounters
) {
  return reduceTaskEvidenceWithGrounding({
    contract: ctx.contract, observations, equality_edges: ctx.equality_edges ?? [],
    difference_edges: ctx.difference_edges ?? [], guard_constraints: ctx.guard_constraints ?? [],
    scope_certificate: ctx.scope_certificate, delivered_intervals: intervals, exposures, meter, workCounters
  });
}

/** One session per pack search. Contract, observations, edges, guards and the exposure pool are fixed. */
export function createPackReductionSession(ctx: PackTaskContext, ordered: readonly PackCandidatePassage[]) {
  const declaredPins = ctx.contract.declared_scope.authorized_inventory_pins;
  const defaultWs = inferDefaultWorkspaceId(ctx.observations, declaredPins);
  const exposuresByPin = indexExposures(ctx.attribution_exposures ?? ctx.exposures, defaultWs);
  const inventory = scopePins(ctx);
  const scopePinByRoot = ctx.scope_certificate?.status === "exhausted_under_contract"
    ? indexScopeInventoryPins(ctx.scope_certificate.inventory_pins) : undefined;
  const mismatchesScope = (exp: SourceExposureDescriptor) =>
    scopePinByRoot !== undefined && !scopeInventoryIncludesExposure(scopePinByRoot, exp);
  const wildcardScopePins = new Set(inventory.map(workspaceAgnosticKey));
  const pinsForWorkspace = indexRelevantPins(ctx, inventory);
  const defaultPins = pinsForWorkspace(defaultWs), noDefaultPins = pinsForWorkspace("");
  const suffixHasRelevantEvidence = new Array<boolean>(ordered.length + 1);
  suffixHasRelevantEvidence[ordered.length] = false;
  for (let i = ordered.length - 1; i >= 0; i -= 1) {
    const candidate = ordered[i]!;
    suffixHasRelevantEvidence[i] = suffixHasRelevantEvidence[i + 1]! || defaultWs === "" ||
      (ctx.candidate_observation_ids?.get(candidate.candidate_id)?.length ?? 0) > 0 ||
      candidate.intervals.some((iv) => {
        const key = versionedPinKey(iv, defaultWs);
        if (defaultPins.has(key) || noDefaultPins.has(versionedPinKey(iv)) ||
          (iv.workspace_id === undefined && wildcardScopePins.has(workspaceAgnosticKey(iv)))) return true;
        const group = exposuresByPin.get(key);
        if (group === undefined || iv.end_byte <= iv.start_byte) return false;
        const source = group.sources[0]!;
        return (source.workspace_id !== defaultWs || mismatchesScope(source)) && sliceExposure(group, iv) !== undefined;
      });
  }

  const memo = new Map<string, ReturnType<typeof reduceTaskEvidenceWithGrounding>>();
  function reduce(
    observations: PackTaskContext["observations"], intervals: readonly PhysicalByteInterval[],
    meter?: SourceSemanticResourceLedger, workCounters?: TaskEvidenceWorkCounters
  ) {
    const reducerWs = inferDefaultWorkspaceId(observations, declaredPins);
    const pins = pinsForWorkspace(reducerWs);
    const scoringExposures = sliceIndexedExposures(exposuresByPin, intervals, defaultWs);
    const relevantIntervals = intervals.filter((iv) => pins.has(versionedPinKey(iv, reducerWs)));
    // Scope coverage treats an omitted workspace as a wildcard, even if the reducer infers a default.
    const wildcardIntervals = intervals.filter((iv) => iv.workspace_id === undefined && wildcardScopePins.has(workspaceAgnosticKey(iv)));
    const key = JSON.stringify([
      observations.map((o) => o.observation_id).sort(),
      orderedPinEntries(mergeVersionedPhysicalIntervals(relevantIntervals, reducerWs)),
      orderedPinEntries(mergeVersionedPhysicalIntervals(wildcardIntervals)),
      relevantExposureSlices(scoringExposures, pins),
      inferDefaultWorkspaceId(observations, scoringExposures),
      scoringExposures?.some(mismatchesScope) ?? false
    ]);
    const cached = memo.get(key);
    if (cached !== undefined) {
      meter?.charge(1, 0, "task evidence reduction cache hit");
      if (workCounters !== undefined) workCounters.reduce_cache_hits += 1;
      return cached;
    }
    const result = reduceDeliveredPack(ctx, observations, intervals, scoringExposures, meter, workCounters);
    if (memo.size >= MAX_REDUCTIONS) memo.delete(memo.keys().next().value!);
    memo.set(key, result);
    return result;
  }

  return { suffixHasRelevantEvidence: Object.freeze(suffixHasRelevantEvidence), reduce };
}
