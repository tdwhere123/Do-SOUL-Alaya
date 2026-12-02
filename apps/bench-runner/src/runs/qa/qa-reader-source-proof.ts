import { deliveryExposureDigest, resolveIssuedPublicSliceSource, versionedPinKey } from "@do-soul/alaya-core";
import { GuardConstraintProvenanceSchema, RelationalJoinSummarySchema, type PhysicalByteInterval } from "@do-soul/alaya-protocol";
import type { QaVerbatimSourceSegment } from "./qa-harness.js";
import { asPublicRecord, extractRowFragments } from "./qa-public-recall.js";

type SourcePin = Omit<PhysicalByteInterval, "start_byte" | "end_byte">;
const alternativeSchema = RelationalJoinSummarySchema.unwrap().shape.conditional_endpoint_alternatives.unwrap().unwrap().element.unwrap();
const proofSchema = alternativeSchema.shape.proof_dependencies.unwrap();
const ALTERNATIVE_PROOFS = new WeakMap<Record<string, unknown>, ReturnType<typeof proofSchema.safeParse>>();

export function readReaderTaskReceipt(response: unknown): Record<string, unknown> | undefined {
  const record = asPublicRecord(response);
  return asPublicRecord(record?.task_delivery_receipt) ?? asPublicRecord(asPublicRecord(record?.execution_receipt)?.task_delivery_receipt);
}

/** Keep receipt witness references out of the model-facing synthesis. */
export function readReaderSynthesis(raw: unknown): Record<string, unknown> | undefined {
  const synthesis = asPublicRecord(raw);
  const join = asPublicRecord(synthesis?.relational_join);
  const alternatives = join?.conditional_endpoint_alternatives;
  if (!Array.isArray(alternatives)) return synthesis;
  const disclosures = alternatives.map((rawAlternative) => {
    const alternative = asPublicRecord(rawAlternative);
    if (alternative === undefined || !Object.hasOwn(alternative, "proof_dependencies")) return rawAlternative;
    const { proof_dependencies, ...disclosure } = alternative;
    ALTERNATIVE_PROOFS.set(disclosure, proofSchema.safeParse(proof_dependencies));
    return disclosure;
  });
  return { ...synthesis, relational_join: { ...join, conditional_endpoint_alternatives: disclosures } };
}

export function readGuardWitnessPins(rawGuards: unknown): readonly (readonly PhysicalByteInterval[] | undefined)[] {
  return (Array.isArray(rawGuards) ? rawGuards : []).map((raw) => {
    const parsed = GuardConstraintProvenanceSchema.safeParse(asPublicRecord(raw)?.provenance);
    if (!parsed.success) return undefined;
    const provenance = parsed.data;
    if (provenance.kind !== "source_witness") return [];
    return provenance.supporting_spans.map(({ abs_start, abs_end, workspace_id, root_id, source_version, content_digest }) => ({
      ...(workspace_id === undefined ? {} : { workspace_id }), root_id, source_version, content_digest,
      start_byte: abs_start, end_byte: abs_end
    }));
  });
}

type WitnessCoverage = Readonly<{
  observation: (id: string) => boolean;
  edge: (id: string) => boolean;
  sourceGuard: (index: number) => boolean;
  legacyEdgeAndGuardCoverage: boolean;
}>;

export function conditionalAlternativeCovered(raw: unknown, covered: WitnessCoverage): boolean {
  const alternative = asPublicRecord(raw);
  const endpoints = alternative?.endpoints, guards = alternative?.guards;
  if (alternative === undefined || !Array.isArray(endpoints) || endpoints.length !== 2 || !Array.isArray(guards) || guards.length === 0) return false;
  const observationsCovered = (rows: unknown): boolean => Array.isArray(rows) && rows.every((row) => {
    const id = asPublicRecord(row)?.observation_id;
    return typeof id === "string" && covered.observation(id);
  });
  if (!observationsCovered(endpoints) || !observationsCovered(guards) ||
      (alternative.premises !== undefined && !observationsCovered(alternative.premises))) return false;
  const proof = ALTERNATIVE_PROOFS.get(alternative);
  if (proof === undefined) return covered.legacyEdgeAndGuardCoverage;
  return proof.success && proof.data.observation_ids.every(covered.observation) &&
    proof.data.edge_ids.every(covered.edge) && proof.data.guard_condition_indices.every(covered.sourceGuard);
}

export function receiptExposureDigests(response: unknown): ReadonlySet<string> | undefined {
  const record = asPublicRecord(response);
  const receipt = readReaderTaskReceipt(response);
  if (!Array.isArray(receipt?.exposure_digests)) return undefined;
  return new Set(receipt.delivery_id === record?.delivery_id
    ? receipt.exposure_digests.filter((value): value is string => typeof value === "string")
    : []);
}

function explicitSourcePin(
  row: Record<string, unknown>, target: Record<string, unknown> | undefined, fallbackWorkspaceId?: string
): SourcePin | undefined {
  // A label-addressed passage can only be matched via a server-issued slice handle.
  if (row.kind === "source_passage" && (row.label !== undefined || row.source_target === undefined)) return undefined;
  if (typeof target?.root_id !== "string" || typeof target.source_version !== "string" || typeof target.content_digest !== "string") return undefined;
  const ws = typeof target.workspace_id === "string" && target.workspace_id.length > 0 ? target.workspace_id : fallbackWorkspaceId;
  return { ...(ws === undefined ? {} : { workspace_id: ws }), root_id: target.root_id, source_version: target.source_version, content_digest: target.content_digest };
}

/** Project public fragments to the exact positions used by publicRecallContentText. */
export function projectReaderSourceRow(
  row: Record<string, unknown>, target: Record<string, unknown> | undefined,
  proofPins: readonly PhysicalByteInterval[], workspaceId?: string, exposureDigests?: ReadonlySet<string>
): Readonly<{ pin?: SourcePin; segments: readonly QaVerbatimSourceSegment[]; allFragmentsPinned: boolean }> {
  const directPin = explicitSourcePin(row, target, workspaceId);
  const fragments = extractRowFragments(row);
  const segments: QaVerbatimSourceSegment[] = [];
  let offset = 0;
  for (const fragment of fragments) {
    const char_start = offset, char_end = offset + fragment.text.length;
    offset = char_end + 1; // The reader joins the original fragments with one newline.
    if (fragment.exactSlice === undefined) continue;
    const start_byte = fragment.startByte, end_byte = fragment.endByte;
    const pin = directPin ?? resolveIssuedPublicSliceSource({
      start_byte, end_byte, text: fragment.text, issued_spans: fragment.exactSlice.issuedSpans
    }, proofPins, workspaceId);
    if (pin === undefined) continue;
    if (exposureDigests !== undefined && (pin.workspace_id === undefined || !exposureDigests.has(
      deliveryExposureDigest({ ...pin, workspace_id: pin.workspace_id, start_byte, end_byte, text: fragment.text })
    ))) continue;
    segments.push({ ...pin, start_byte, end_byte, char_start, char_end });
  }
  const first = directPin ?? segments[0];
  if (first === undefined || segments.some((segment) => versionedPinKey(segment) !== versionedPinKey(first))) {
    return { segments: [], allFragmentsPinned: false };
  }
  const { workspace_id, root_id, source_version, content_digest } = first;
  const pin = { ...(workspace_id === undefined ? {} : { workspace_id }), root_id, source_version, content_digest };
  return { pin, segments, allFragmentsPinned: segments.length > 0 && segments.length === fragments.length };
}
