import type {
  GroundedDifferenceEdge, GroundedEqualityEdge, GroundedObservation, GuardConstraint, IssuedSpanEntry, SourceSemanticResourceLedger
} from "@do-soul/alaya-protocol";
import { copyVerifiedUtf8, matchesUtf8Length, type DeliveredByteFragment } from "./delivery-wire-extraction.js";
import {
  mergePinnedByteRuns, observationOperandSpans, observationSpanMatchesPin, readTargetMatchesObsPin, versionedPinKey
} from "./physical-interval-coverage.js";
import { isStateValueGrounded } from "./state-value-grounding.js";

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
  callerProposed: boolean
): void {
  for (const obs of observations) {
    meter.charge(1, 32, "receipt observation partition");
    const ok = readTargetMatchesObsPin(obs.read_target, obs) && observationOperandSpans(obs).every((span) => {
      if (!observationSpanMatchesPin(span, obs)) return false;
      const quote = span === obs.mention_span ? obs.verbatim_text : undefined;
      return spanMatchesDeliveredBytes(span, byPin, obs.workspace_id ?? defaultWorkspaceId, meter, quote);
    });
    const needsStateCheck = callerProposed && obs.state_value !== undefined;
    if (ok && (!needsStateCheck || stateMatchesDelivery(obs, byPin, defaultWorkspaceId, meter))) recoverableObs.push(obs);
    else droppedObsIds.push(obs.observation_id);
  }
}

function stateMatchesDelivery(
  obs: GroundedObservation,
  byPin: ReadonlyMap<string, readonly DeliveredByteFragment[]>,
  workspaceId: string,
  meter: SourceSemanticResourceLedger
): boolean {
  const fragments = byPin.get(versionedPinKey(obs, workspaceId));
  if (fragments === undefined) return false;
  const spans = [obs.mention_span, ...obs.supporting_spans];
  const available = meter.bytes;
  try {
    meter.charge(1 + fragments.length, 2 * fragments.reduce((sum, f) => sum + f.end_byte - f.start_byte, 0),
      "receipt state enclosing bytes");
    const runs = mergePinnedByteRuns(fragments.map((f) => ({ ...f, bytes: Buffer.from(f.text, "utf8") })));
    return runs?.some(({ start_byte, end_byte, bytes }) => {
      const cited = spans.filter(({ abs_start, abs_end }) => start_byte <= abs_start && abs_end <= end_byte);
      const reachesSourceEnd = end_byte === runs.at(-1)?.end_byte &&
        fragments.some((frag) => frag.end_byte === end_byte && frag.more_after === false);
      return cited.length > 0 && isStateValueGrounded(obs, cited, {
        start_byte, text: bytes.toString("utf8"), ...(reachesSourceEnd ? { more_after: false } : {})
      }, meter);
    }) ?? false;
  } finally { meter.bytes = available; }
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
