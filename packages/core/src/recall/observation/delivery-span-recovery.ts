import type {
  GroundedDifferenceEdge, GroundedEqualityEdge, GroundedObservation, GuardConstraint, IssuedSpanEntry, SourceSemanticResourceLedger, TaskContract
} from "@do-soul/alaya-protocol";
import { admitFullCallerObservation } from "./grounded-observation-admission.js";
import { copyVerifiedUtf8, matchesUtf8Length, type DeliveredByteFragment } from "./delivery-wire-extraction.js";
import {
  mergePinnedByteRuns, observationOperandSpans, observationSpanMatchesPin, readTargetMatchesObsPin, versionedPinKey
} from "./physical-interval-coverage.js";
import { replayAttestedStateRequirement } from "./positive-constraint-grounding.js";
import { groundStateValue } from "./state-value-grounding.js";
import { parsePinnedPublicSpanPin } from "./span-catalog.js";
import { hasTaskGroundingEof } from "./task-grounding-eof.js";

export function indexFragmentsByPin(
  fragments: readonly DeliveredByteFragment[],
  defaultWorkspaceId: string,
  meter: SourceSemanticResourceLedger
): Map<string, readonly DeliveredByteFragment[]> {
  meter.charge(1 + fragments.length, fragments.length * 48, "receipt fragment index");
  const map = new Map<string, DeliveredByteFragment[]>();
  for (const frag of fragments) {
    const key = versionedPinKey(frag, defaultWorkspaceId);
    const list = map.get(key) ?? []; list.push(frag); map.set(key, list);
  }
  for (const list of map.values()) list.sort((a, b) => a.start_byte - b.start_byte || a.end_byte - b.end_byte);
  return map;
}

function spanMatchesDeliveredBytes(
  span: IssuedSpanEntry,
  byPin: ReadonlyMap<string, readonly DeliveredByteFragment[]>,
  defaultWorkspaceId: string,
  meter: SourceSemanticResourceLedger,
  quote?: string
): boolean {
  const frags = byPin.get(versionedPinKey(span, defaultWorkspaceId));
  if (frags === undefined || span.abs_end <= span.abs_start) return false;
  const size = span.abs_end - span.abs_start;
  const available = meter.bytes;
  try {
    meter.charge(1 + frags.length, size, "receipt span byte recovery");
    if (!matchesUtf8Length(span.text, size, meter)) return false;
    const expected = copyVerifiedUtf8(span.text, size, meter);
    const overlaps = frags.flatMap((frag) => {
      const start_byte = Math.max(span.abs_start, frag.start_byte);
      const end_byte = Math.min(span.abs_end, frag.end_byte);
      if (end_byte <= start_byte) return [];
      const bytes = copyVerifiedUtf8(frag.text, frag.end_byte - frag.start_byte, meter);
      return [{ start_byte, end_byte, bytes: bytes.subarray(start_byte - frag.start_byte, end_byte - frag.start_byte) }];
    });
    const runs = mergePinnedByteRuns(overlaps);
    const run = runs?.[0];
    return runs?.length === 1 && run?.start_byte === span.abs_start && run.end_byte === span.abs_end && run.bytes.equals(expected)
      && (quote === undefined || quote === span.text || (matchesUtf8Length(quote, size, meter) && copyVerifiedUtf8(quote, size, meter).equals(expected)));
  } finally { meter.bytes = available; }
}

export function partitionObservations(
  observations: readonly GroundedObservation[],
  byPin: ReadonlyMap<string, readonly DeliveredByteFragment[]>,
  defaultWorkspaceId: string,
  meter: SourceSemanticResourceLedger,
  recoverableObs: GroundedObservation[],
  droppedObsIds: string[],
  callerProposed: boolean, contract?: TaskContract
): void {
  for (const obs of observations) {
    meter.charge(1, 32, "receipt observation partition");
    const ok = readTargetMatchesObsPin(obs.read_target, obs) && observationOperandSpans(obs).every((span) => {
      if (!observationSpanMatchesPin(span, obs)) return false;
      const quote = span === obs.mention_span ? obs.verbatim_text : undefined;
      return spanMatchesDeliveredBytes(span, byPin, obs.workspace_id ?? defaultWorkspaceId, meter, quote);
    });
    if (!ok) { droppedObsIds.push(obs.observation_id); continue; }
    if (!callerProposed) { recoverableObs.push(obs); continue; }
    const legacy = parsePinnedPublicSpanPin(obs.mention_span.span_id) === undefined;
    if (!legacy && obs.state_value === undefined) { recoverableObs.push(obs); continue; }
    const fragments = byPin.get(versionedPinKey(obs, obs.workspace_id ?? defaultWorkspaceId)) ?? [];
    const available = meter.bytes;
    let settled: GroundedObservation | undefined;
    try {
      const exposures = recoverOperandExposures(obs, fragments, meter);
      if (legacy) {
        const requirement = replayAttestedStateRequirement(obs, contract);
        const reopened = admitFullCallerObservation(obs, contract?.task_revision ?? obs.task_revision ?? "legacy",
          contract?.identity_sort, meter, {
            exposures, requireHostExposure: true, target_subject: contract?.target_subject,
            premise_goals: contract?.premise_goals, temporal_requirement_kind: contract?.temporal_requirement.kind,
            objective_as_of_iso: contract?.objective.as_of_iso, requirement
          });
        // The host-bound question qualified this row at admission. Replaying source
        // bytes may remove that qualification but never supply a missing one.
        if (reopened.status === "admitted" && (requirement === undefined ||
            reopened.observation.realization_state === obs.realization_state)) settled = reopened.observation;
      } else {
        const spans = [obs.mention_span, ...obs.supporting_spans];
        const state = groundStateValue(obs, exposures.map((source) => ({ source, spans })), meter);
        if (state !== undefined) {
          const { state_value: _prior, ...rest } = obs;
          settled = state === null ? rest : { ...rest, state_value: state };
        }
      }
    } finally { meter.bytes = available; }
    if (settled === undefined) droppedObsIds.push(obs.observation_id);
    else recoverableObs.push(settled);
  }
}

function recoverOperandExposures(
  obs: GroundedObservation, fragments: readonly DeliveredByteFragment[], meter: SourceSemanticResourceLedger
): DeliveredByteFragment[] {
  const spans = observationOperandSpans(obs);
  meter.charge(1 + fragments.length, 2 * fragments.reduce((sum, f) => sum + f.end_byte - f.start_byte, 0),
    "receipt enclosing observation bytes");
  const runs = mergePinnedByteRuns(fragments.map((f) => ({ ...f, bytes: Buffer.from(f.text, "utf8") })));
  if (runs === undefined || fragments.length === 0) return [];
  const { workspace_id, root_id, source_version, content_digest } = fragments[0]!;
  const finalEnd = runs.at(-1)?.end_byte;
  const terminalFragments = fragments.filter((frag) => frag.end_byte === finalEnd);
  const verifiedEnd = terminalFragments.some((frag) => frag.more_after === true) ? undefined
    : terminalFragments.find((frag) => frag.more_after === false);
  return runs.flatMap(({ start_byte, end_byte, bytes }) => {
    if (!spans.some((span) => start_byte <= span.abs_start && span.abs_end <= end_byte)) return [];
    const clocks = new Set(fragments.filter((fragment) => start_byte <= fragment.start_byte && fragment.end_byte <= end_byte)
      .map(({ recorded_at }) => recorded_at));
    const recorded_at = clocks.size === 1 ? [...clocks][0] : undefined;
    const reachesSourceEnd = verifiedEnd !== undefined && hasTaskGroundingEof(end_byte, verifiedEnd);
    return [{
      workspace_id, root_id, source_version, content_digest, start_byte, end_byte, text: bytes.toString("utf8"),
      ...(recorded_at === undefined ? {} : { recorded_at }), ...(reachesSourceEnd ? { more_after: false } : {})
    }];
  });
}

export function partitionEdges<T extends GroundedEqualityEdge | GroundedDifferenceEdge>(
  edges: readonly T[],
  obsIdSet: ReadonlySet<string>,
  byPin: ReadonlyMap<string, readonly DeliveredByteFragment[]>,
  defaultWorkspaceId: string,
  meter: SourceSemanticResourceLedger
): Readonly<{ recoverable: readonly T[]; droppedCount: number }> {
  const recoverable: T[] = [];
  for (const edge of edges) {
    meter.charge(1 + edge.supporting_spans.length, 16, "receipt edge partition");
    if (obsIdSet.has(edge.left_observation_id) && obsIdSet.has(edge.right_observation_id) &&
      edge.supporting_spans.every((s) => spanMatchesDeliveredBytes(s, byPin, defaultWorkspaceId, meter))) {
      recoverable.push(edge);
    }
  }
  return { recoverable, droppedCount: edges.length - recoverable.length };
}

export function partitionGuards(
  constraints: readonly GuardConstraint[],
  byPin: ReadonlyMap<string, readonly DeliveredByteFragment[]>,
  defaultWorkspaceId: string,
  meter: SourceSemanticResourceLedger
): Readonly<{ recoverable: readonly GuardConstraint[]; droppedCount: number }> {
  const recoverable: GuardConstraint[] = [];
  for (const gc of constraints) {
    const spans = gc.provenance.kind === "contract_prior" ? [] : gc.provenance.supporting_spans;
    meter.charge(1 + spans.length, 16, "receipt guard partition");
    if (gc.provenance.kind === "contract_prior" || spans.every((s) => spanMatchesDeliveredBytes(s, byPin, defaultWorkspaceId, meter))) {
      recoverable.push(gc);
    }
  }
  return { recoverable, droppedCount: constraints.length - recoverable.length };
}
