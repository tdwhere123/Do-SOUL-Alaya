import { computeExposureSlicePin } from "@do-soul/alaya-core";
import type { PhysicalByteInterval, TaskDeliveryReceipt } from "@do-soul/alaya-protocol";
import type { QaContextExposure } from "./qa-answer-context.js";
import { qaEvidenceMetadata } from "./qa-evidence-metadata.js";
import { deduplicateQaPassages, novelQaPassages, qaPassageText, type QaDeliveredCandidate } from "./qa-public-recall.js";

type QaBundleDependency = Readonly<{ id: string }> & (
  { readonly kind: "source_pins"; readonly spans: readonly PhysicalByteInterval[]; readonly workspaceId: string } |
  { readonly kind: "passage"; readonly passage: QaDeliveredCandidate; readonly workspaceId?: string }
);

export interface QaEvidenceBundle {
  readonly id: string;
  readonly members: readonly QaDeliveredCandidate[];
  readonly requiredDependencies: readonly QaBundleDependency[];
  readonly sourcePins: readonly PhysicalByteInterval[];
  readonly purpose: "core_proof_closure" | "dialogue_closure" | "standalone";
  readonly authoritative: boolean;
  readonly alternativeGroupId?: string;
}

export interface QaBundleDelivery {
  readonly admittedBundles: readonly QaEvidenceBundle[];
  readonly omittedBundles: readonly QaEvidenceBundle[];
  readonly usedPartialFallback: boolean;
}

function matchesOperand(
  span: PhysicalByteInterval, workspaceId: string, start: number, end: number, pin: string | undefined
): boolean {
  // Core operands can be narrower than the issued exposure that contains them.
  return pin !== undefined && start <= span.start_byte && end >= span.end_byte && pin === computeExposureSlicePin({
    ...span, workspace_id: span.workspace_id ?? workspaceId, start_byte: start, end_byte: end
  });
}

function coreDependencies(receipt: TaskDeliveryReceipt): QaBundleDependency[] {
  const alternatives = receipt.evidence_synthesis?.relational_join?.conditional_endpoint_alternatives ?? [];
  const observationIds = new Set(receipt.recoverable_observation_ids);
  const edgeIds = new Set(receipt.recoverable_edge_ids);
  const guardIndices = new Set<number>();
  receipt.guard_conditions?.forEach(({ provenance }, index) => {
    if (provenance?.kind === "source_witness") guardIndices.add(index);
  });
  for (const { endpoints, premises, proof_dependencies: proof } of alternatives) {
    for (const id of [...endpoints, ...(premises ?? [])]) observationIds.add(id.observation_id);
    for (const id of proof?.observation_ids ?? []) observationIds.add(id);
    for (const id of proof?.edge_ids ?? []) edgeIds.add(id);
    for (const index of proof?.guard_condition_indices ?? []) guardIndices.add(index);
  }
  const dependency = (id: string, spans: readonly PhysicalByteInterval[] = []): QaBundleDependency => ({
    id, kind: "source_pins", spans, workspaceId: receipt.workspace_id
  });
  const operands = new Map(receipt.operand_pins?.map(({ observation_id, spans }) => [observation_id, spans]));
  const edges = new Map(receipt.edge_pins?.map(({ edge_id, spans }) => [edge_id, spans]));
  return [
    ...[...observationIds].map((id) => dependency(`observation:${id}`, operands.get(id))),
    ...[...edgeIds].map((id) => dependency(`edge:${id}`, edges.get(id))),
    ...[...guardIndices].map((index) => {
      const provenance = receipt.guard_conditions?.[index]?.provenance;
      return dependency(`guard:${index}`, provenance?.kind === "source_witness"
        ? provenance.supporting_spans.map(({ workspace_id, root_id, source_version, content_digest, abs_start, abs_end }) =>
          ({ workspace_id, root_id, source_version, content_digest, start_byte: abs_start, end_byte: abs_end }))
        : []);
    })
  ];
}

export function buildCoreProofBundles(
  receipt: TaskDeliveryReceipt, taskPassages: readonly QaDeliveredCandidate[], navigation: readonly QaDeliveredCandidate[]
): QaEvidenceBundle[] {
  const requiredDependencies = coreDependencies(receipt);
  const sourcePins = requiredDependencies.flatMap((dep) => dep.kind === "source_pins" ? dep.spans : []);
  const candidates = [...taskPassages, ...navigation].filter(({ pinned }) => pinned === true)
    .map((passage) => ({ passage, cost: qaPassageText(passage).length })).sort((a, b) => a.cost - b.cost);
  const members = new Set<QaDeliveredCandidate>();
  for (const span of sourcePins) {
    const contains = (passage: QaDeliveredCandidate) => passage.fragments?.some(({ startByte, endByte, slicePin }) =>
      matchesOperand(span, receipt.workspace_id, startByte, endByte, slicePin));
    if ([...members].some(contains)) continue;
    const witness = candidates.find(({ passage }) => contains(passage));
    if (witness !== undefined) members.add(witness.passage);
  }
  return [{
    id: `core:${receipt.delivery_id}`, members: deduplicateQaPassages([...members], receipt.workspace_id), requiredDependencies, sourcePins,
    purpose: "core_proof_closure", authoritative: true
  }];
}

function anchoredPosition({ continuity, deliveryId, label }: QaDeliveredCandidate) {
  if (continuity?.anchorDeliveryId !== undefined && continuity.anchorLabel !== undefined && continuity.turnOffset !== undefined) {
    return { key: JSON.stringify([continuity.anchorDeliveryId, continuity.anchorLabel]), offset: continuity.turnOffset };
  }
  return deliveryId === undefined || label === undefined ? undefined : { key: JSON.stringify([deliveryId, label]), offset: 0 };
}

function briefTurn(passage: QaDeliveredCandidate): boolean {
  const text = qaPassageText(passage).trim();
  // The threshold only proposes context for short anchored turns. It never qualifies evidence.
  return !passage.isTruncated && (passage.fragments?.length ?? 0) <= 1 && text.length <= 32 && text.split(/\s+/u).length <= 3;
}

export function buildQaCandidateBundles(
  passages: readonly QaDeliveredCandidate[], pool: readonly QaDeliveredCandidate[], workspaceId?: string
): QaEvidenceBundle[] {
  const positioned = pool.map((passage) => ({ passage, position: anchoredPosition(passage) }));
  return passages.filter((passage) => qaPassageText(passage).trim().length > 0).flatMap((passage, index): QaEvidenceBundle[] => {
    const position = anchoredPosition(passage);
    const neighbors = position === undefined || !briefTurn(passage) ? [] : positioned
      .filter(({ position: other }) => other?.key === position.key && Math.abs(other.offset - position.offset) === 1 &&
        (other.offset === 0 || position.offset === 0))
      .sort((a, b) => a.position!.offset - b.position!.offset).map((row) => row.passage);
    if (neighbors.length === 0) return [{
      id: `passage:${index}:${passage.objectId}`, members: [passage], requiredDependencies: [], sourcePins: [],
      purpose: "standalone", authoritative: false
    }];

    const groupId = `dialogue:${position!.key}:${position!.offset}`;
    return neighbors.map((neighbor, option) => ({
      id: `${groupId}:${option}`, members: deduplicateQaPassages([passage, neighbor], workspaceId),
      requiredDependencies: [passage, neighbor].map((member, i) => ({
        kind: "passage", id: `turn:${i === 0 ? position!.offset : anchoredPosition(neighbor)!.offset}:${member.objectId}`, passage: member, workspaceId
      })),
      sourcePins: [], purpose: "dialogue_closure", authoritative: false,
      ...(neighbors.length > 1 ? { alternativeGroupId: groupId } : {})
    }));
  });
}

function preservesPassage(candidate: QaDeliveredCandidate, required: QaDeliveredCandidate, workspaceId?: string): boolean {
  if (candidate.isTruncated === true) return false;
  if (candidate === required) return true;
  if (required.pinned === true && candidate.pinned !== true) return false;
  const metadata = qaEvidenceMetadata(candidate);
  const requiredMetadata = qaEvidenceMetadata(required);
  return (required.speaker == null || candidate.speaker === required.speaker) &&
    (Object.keys(requiredMetadata) as (keyof typeof requiredMetadata)[]).every((field) =>
      requiredMetadata[field] === undefined || requiredMetadata[field] === metadata[field]) &&
    novelQaPassages([candidate], [required], workspaceId).length === 0 &&
    (required.fragments?.length ? required.fragments : [{ text: required.content }])
      .every(({ text }) => qaPassageText(candidate).includes(text));
}

export function bundleCanBeDelivered(bundle: QaEvidenceBundle, delivered: readonly QaDeliveredCandidate[]): boolean {
  return bundle.requiredDependencies.every((dep) => dep.kind === "passage"
    ? delivered.some((candidate) => preservesPassage(candidate, dep.passage, dep.workspaceId))
    : dep.spans.length > 0 && dep.spans.every((span) => delivered.some((candidate) =>
      candidate.pinned === true && candidate.fragments?.some(({ startByte, endByte, slicePin }) =>
        matchesOperand(span, dep.workspaceId, startByte, endByte, slicePin)))));
}

type VisiblePassage = Readonly<{ passage: QaDeliveredCandidate; exposure: QaContextExposure }>;

export function verifyBundleDependencies(
  delivery: QaBundleDelivery | undefined, visible: readonly VisiblePassage[], replayVerified: boolean
) {
  const bundles = [...(delivery?.admittedBundles ?? []), ...(delivery?.omittedBundles ?? [])];
  const survivors = replayVerified ? visible.filter(({ exposure }) =>
    exposure.includedContentChars > 0 && !exposure.clipped) : [];
  const missingDependencies = bundles.flatMap(({ id, requiredDependencies }) => requiredDependencies
    .filter((dep) => dep.kind === "passage"
      ? !survivors.some(({ passage, exposure }) => preservesPassage(passage, dep.passage, dep.workspaceId) &&
        (dep.passage.pinned !== true || exposure.pinned))
      : dep.spans.length === 0 || !dep.spans.every((span) => survivors.some(({ exposure }) => exposure.pinned &&
        exposure.byteSpans.some(([start, end], index) =>
          matchesOperand(span, dep.workspaceId, start, end, exposure.slicePins[index])))))
    .map((dep) => ({ bundleId: id, dependencyId: dep.id })));
  return { allSatisfied: missingDependencies.length === 0 && delivery?.usedPartialFallback !== true,
    checkedBundles: bundles.length, missingDependencies };
}

export type QaDependencyVerification = ReturnType<typeof verifyBundleDependencies>;
