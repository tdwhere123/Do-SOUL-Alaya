import { BoundSourceStatementSchema, type SourceOpenTarget } from "@do-soul/alaya-protocol";
import { asPublicRecord, collectOpenedQaPassages, deduplicateQaPassages, type QaDeliveredCandidate } from "./qa-public-recall.js";

const MAX_GROUND_ATTEMPTS = 4;

interface QaMemoryNavigationInput {
  readonly query: string;
  readonly isoClock?: string;
  readonly knownCovered: readonly QaDeliveredCandidate[];
  readonly runRecall: (args: Record<string, unknown>) => Promise<unknown>;
  readonly runOpenPointer: (args: Record<string, unknown>) => Promise<unknown>;
}

export interface QaMemoryNavigationResult {
  readonly passages: readonly QaDeliveredCandidate[];
  readonly corroborated: readonly QaDeliveredCandidate[];
  readonly corroboratedCount: number;
  readonly memoryHits: number;
  readonly capsuleOpens: number;
  readonly boundStatements: number;
  readonly sourceOpens: number;
  readonly openPointerFailures: number;
  readonly groundedCount: number;
  readonly fullBoundCoverageCount: number;
  readonly partialBoundCoverageCount: number;
  readonly failures: number;
  readonly errors: readonly string[];
}

interface BoundTarget {
  readonly target: SourceOpenTarget;
  readonly boundSpan: readonly [number, number];
}

function readBoundTarget(response: unknown): BoundTarget | undefined {
  const content = asPublicRecord(asPublicRecord(response)?.content);
  if (content?.object_kind !== "evidence_capsule" || typeof content.gist !== "string") return undefined;
  let gist: unknown;
  try { gist = JSON.parse(content.gist); }
  catch { return undefined; }
  const parsed = BoundSourceStatementSchema.safeParse(gist);
  if (!parsed.success) return undefined;
  const { root_kind, root_id, source_version, content_digest, evidence_object_id } = parsed.data.source_target;
  return { target: { root_kind, root_id, source_version, content_digest, evidence_object_id }, boundSpan: parsed.data.source_span };
}

function boundCoverage(passage: QaDeliveredCandidate | undefined, { target, boundSpan: [start, end] }: BoundTarget) {
  if (passage?.objectKind !== "source_evidence" || passage.pinned !== true || passage.content.trim().length === 0 ||
      passage.rootId !== target.root_id || passage.sourceVersion !== target.source_version ||
      passage.contentDigest !== target.content_digest) return undefined;

  let coverage: "partial" | undefined;
  for (const fragment of passage.fragments ?? []) {
    if (fragment.startByte <= start && fragment.endByte > start) {
      if (fragment.endByte >= end) return "full";
      coverage = "partial";
    }
  }
  return coverage;
}

function collectMemoryPointers(response: unknown) {
  const items = asPublicRecord(response)?.items;
  const pointers = new Set<string>();
  let memoryHits = 0;
  for (const item of Array.isArray(items) ? items : []) {
    const row = asPublicRecord(item);
    if (row === undefined || (row.kind !== "memory_entry" && row.object_kind !== "memory_entry")) continue;
    memoryHits += 1;
    if (!Array.isArray(row.evidence_pointers)) continue;
    for (const pointer of row.evidence_pointers) {
      if (pointers.size === MAX_GROUND_ATTEMPTS) break;
      if (typeof pointer === "string" && pointer.trim().length > 0) pointers.add(pointer);
    }
  }
  return { pointers, memoryHits };
}

export async function runGroundedMemoryNavigation(input: QaMemoryNavigationInput): Promise<QaMemoryNavigationResult> {
  const passages: QaDeliveredCandidate[] = [];
  const corroborated: QaDeliveredCandidate[] = [];
  const errors: string[] = [];
  let capsuleOpens = 0, boundStatements = 0, sourceOpens = 0, openPointerFailures = 0;
  let fullBoundCoverageCount = 0, partialBoundCoverageCount = 0;
  const openPointer = async (args: Record<string, unknown>, description: string) => {
    try { return { response: await input.runOpenPointer(args) }; }
    catch (error) {
      openPointerFailures += 1;
      errors.push(`${description}: ${error instanceof Error ? error.message : String(error)}`);
      return undefined;
    }
  };

  let recall: unknown;
  try {
    recall = await input.runRecall({
      query: input.query, scope_class: "project", enumeration_policy: "native_query",
      result_kind_view: "memory_only", max_results: 8, response_view: "passage",
      protocol_version: 1, supports_source_evidence: true,
      ...(input.isoClock === undefined ? {} : { source_observed_at: input.isoClock })
    });
  } catch (error) {
    errors.push(`memory recall: ${error instanceof Error ? error.message : String(error)}`);
  }
  const { pointers, memoryHits } = collectMemoryPointers(recall);
  for (const pointer of pointers) {
    capsuleOpens += 1;
    const capsule = await openPointer({ object_id: pointer, response_view: "full" }, `capsule ${pointer}`);
    if (capsule === undefined) continue;
    const bound = readBoundTarget(capsule.response);
    if (bound === undefined) {
      errors.push(`capsule ${pointer}: invalid bound source statement`);
      continue;
    }
    boundStatements += 1;
    const fullyCoversBound = (passage: QaDeliveredCandidate) => boundCoverage(passage, bound) === "full";
    const existing = input.knownCovered.find(fullyCoversBound);
    if (existing !== undefined) {
      corroborated.push(existing);
      continue;
    }
    if (passages.some(fullyCoversBound)) continue;

    const { target, boundSpan: [start, end] } = bound;
    sourceOpens += 1;
    const opened = await openPointer({
      source_target: target, start_offset: start, byte_budget: Math.min(8_192, Math.max(4_096, end - start)), adjacent_turns: 0,
      response_view: "full", include_issued_spans: true
    }, `source ${target.root_id}`);
    if (opened === undefined) continue;
    const { passage } = collectOpenedQaPassages(opened.response);
    const coverage = boundCoverage(passage, bound);
    if (passage === undefined || coverage === undefined) {
      errors.push(`source ${target.root_id}: no matching pinned source passage covering bound start ${start}`);
      continue;
    }
    if (coverage === "full") fullBoundCoverageCount += 1;
    else partialBoundCoverageCount += 1;
    passages.push(passage);
  }
  const uniqueCorroborated = deduplicateQaPassages(corroborated);
  return {
    passages, corroborated: uniqueCorroborated, corroboratedCount: uniqueCorroborated.length,
    memoryHits, capsuleOpens, boundStatements, sourceOpens, openPointerFailures,
    groundedCount: passages.length, fullBoundCoverageCount, partialBoundCoverageCount, failures: errors.length, errors
  };
}
