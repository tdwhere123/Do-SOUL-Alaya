import {
  type HostSpanCatalog,
  type MentionAdmissionResult,
  type MentionCandidateInput,
  type MentionRealizationState,
  type SourceSemanticResourceLedger
} from "@do-soul/alaya-protocol";
import {
  addMentionDifferenceEdge,
  addMentionEqualityEdge,
  admitSourceExposureMentions,
  type MentionObservationStore,
  type StoredMentionDifferenceEdge,
  type StoredMentionEqualityEdge
} from "./mention-relation-graph.js";
import { verifyCatalogBoundToExposure } from "./span-catalog.js";

export type ModelMentionProposal = Readonly<{
  mention_span: string | number;
  holder_span?: string | number | null;
  target_matches_question_subject: boolean;
  realization_state: MentionRealizationState;
  temporal_status: "within_window" | "outside_window" | "undated";
  time_span?: string | number | null;
  compatibility_keys?: readonly string[];
}>;

export type ModelRelationMentionView = Readonly<{
  mention_id: string;
  exposure_ref: string | null;
  source_label: string | null;
  recorded_at: string | null;
  verbatim_text: string;
  holder_text: string | null;
  realization_state: MentionRealizationState;
  temporal_status: "within_window" | "outside_window" | "undated";
  compatibility_keys: readonly string[];
}>;

export type ModelEqualityEdgeProposal = Readonly<{
  left_mention_id: string;
  right_mention_id: string;
  compatibility_keys: readonly string[];
}>;

export type ModelDifferenceEdgeProposal = Readonly<{
  left_mention_id: string;
  right_mention_id: string;
  reason?: string;
}>;

export type ModelRelationProposals = Readonly<{
  equality_edges?: readonly ModelEqualityEdgeProposal[];
  difference_edges?: readonly ModelDifferenceEdgeProposal[];
}>;

export type ModelRelationRejection = Readonly<{
  kind: "equality" | "difference";
  left_mention_id: string;
  right_mention_id: string;
  reason: string;
}>;

export type ModelRelationAdmissionResult = Readonly<{
  admitted_equality_edges: readonly StoredMentionEqualityEdge[];
  admitted_difference_edges: readonly StoredMentionDifferenceEdge[];
  rejected: readonly ModelRelationRejection[];
}>;

const EDGE_ORDINAL_BY_STORE = new WeakMap<MentionObservationStore, number>();

/** Renders a host span catalog using only local S1..Sk handles, kinds, and quoted verbatim text. */
export function formatSpanCatalogForModel(catalog: HostSpanCatalog): string {
  return catalog.spans
    .map((span) => `[${span.span_id}] (${span.kind}) ${JSON.stringify(span.text)}`)
    .join("\n");
}

/** Normalizes model span proposals into grounded MentionCandidateInputs and admits them under sequential M1..Mn IDs. */
export function admitModelMentionProposals(
  store: MentionObservationStore,
  catalog: HostSpanCatalog,
  proposals: readonly ModelMentionProposal[],
  meter?: SourceSemanticResourceLedger
): Readonly<{ exposure_ref: string; catalog: HostSpanCatalog; admissions: readonly MentionAdmissionResult[] }> {
  const verifiedCatalog = verifyCatalogBoundToExposure(catalog);
  const { exposure } = verifiedCatalog;
  let nextOrdinal = store.nextMentionOrdinal;
  const candidates: MentionCandidateInput[] = proposals.map((proposal) => {
    const mentionId = `M${nextOrdinal}`;
    nextOrdinal += 1;
    const keys = normalizeCompatibilityKeys(proposal.compatibility_keys);
    return {
      mention_id: mentionId,
      root_id: exposure.root_id,
      source_version: exposure.source_version,
      content_digest: exposure.content_digest,
      mention_span_id: normalizeModelSpanRef(proposal.mention_span),
      ...(keys.length === 0 ? {} : { compatibility_keys: keys }),
      holder_role: proposal.holder_span == null
        ? { status: "unattributed" }
        : {
            status: "attributed",
            holder_span_id: normalizeModelSpanRef(proposal.holder_span),
            target_matches_question_subject: proposal.target_matches_question_subject
          },
      realization_state: proposal.realization_state,
      temporal_qualification: proposal.temporal_status === "undated"
        ? { status: "undated" }
        : {
            status: "qualified",
            time_span_id: proposal.time_span == null ? "__missing_time_span__" : normalizeModelSpanRef(proposal.time_span),
            compatibility: proposal.temporal_status
          }
    };
  });
  const outcome = admitSourceExposureMentions(store, verifiedCatalog, candidates, undefined, meter);
  store.nextMentionOrdinal = nextOrdinal;
  return outcome;
}

/** Formats active admitted mentions for relation-graph inference without root_id, content_digest, or sha256. */
export function formatMentionsForRelationModel(store: MentionObservationStore): string {
  const mentions = [...store.mentionsById.values()].sort((left, right) => compareMentionIds(left.mention_id, right.mention_id));
  const payload: ModelRelationMentionView[] = mentions.map((mention) => ({
    mention_id: mention.mention_id,
    exposure_ref: mention.exposure_ref ?? null,
    source_label: mention.label ?? null,
    recorded_at: mention.recorded_at ?? null,
    verbatim_text: mention.verbatim_text,
    holder_text: mention.holder_text ?? null,
    realization_state: mention.realization_state,
    temporal_status: mention.temporal_qualification.status === "undated"
      ? "undated"
      : mention.temporal_qualification.compatibility,
    compatibility_keys: mention.compatibility_keys
  }));
  return JSON.stringify(payload);
}

/** Binds valid model-proposed (M1, M4) equality and difference pairs with automatic endpoint supporting spans. */
export function admitModelRelationProposals(
  store: MentionObservationStore,
  proposals: ModelRelationProposals
): ModelRelationAdmissionResult {
  const admittedEq: StoredMentionEqualityEdge[] = [];
  const admittedDiff: StoredMentionDifferenceEdge[] = [];
  const rejected: ModelRelationRejection[] = [];

  for (const eq of proposals.equality_edges ?? []) {
    const endpointProblem = validateMentionPair(store, eq.left_mention_id, eq.right_mention_id);
    if (endpointProblem !== null) {
      rejected.push({ kind: "equality", left_mention_id: eq.left_mention_id, right_mention_id: eq.right_mention_id, reason: endpointProblem });
      continue;
    }
    const left = store.mentionsById.get(eq.left_mention_id)!;
    const right = store.mentionsById.get(eq.right_mention_id)!;
    const keys = normalizeCompatibilityKeys(eq.compatibility_keys);
    if (left.root_id !== right.root_id && keys.length === 0) {
      rejected.push({ kind: "equality", left_mention_id: eq.left_mention_id, right_mention_id: eq.right_mention_id, reason: "missing_compatibility_keys" });
      continue;
    }
    const edgeId = allocateEdgeId(store, "eq", eq.left_mention_id, eq.right_mention_id);
    admittedEq.push(addMentionEqualityEdge(store, {
      edge_id: edgeId,
      left_mention_id: eq.left_mention_id,
      right_mention_id: eq.right_mention_id,
      compatibility_keys: keys
    }));
  }

  for (const diff of proposals.difference_edges ?? []) {
    const endpointProblem = validateMentionPair(store, diff.left_mention_id, diff.right_mention_id);
    if (endpointProblem !== null) {
      rejected.push({ kind: "difference", left_mention_id: diff.left_mention_id, right_mention_id: diff.right_mention_id, reason: endpointProblem });
      continue;
    }
    const reason = diff.reason === undefined ? undefined : diff.reason.trim().slice(0, 256);
    const edgeId = allocateEdgeId(store, "diff", diff.left_mention_id, diff.right_mention_id);
    admittedDiff.push(addMentionDifferenceEdge(store, {
      edge_id: edgeId,
      left_mention_id: diff.left_mention_id,
      right_mention_id: diff.right_mention_id,
      ...(reason === undefined || reason.length === 0 ? {} : { reason })
    }));
  }

  return {
    admitted_equality_edges: admittedEq,
    admitted_difference_edges: admittedDiff,
    rejected
  };
}

function normalizeModelSpanRef(raw: string | number): string {
  if (typeof raw === "number") {
    return Number.isSafeInteger(raw) && raw >= 1 ? `S${raw}` : "__invalid_span_ref__";
  }
  const unwrapped = raw.trim().replace(/^\[(.+)\]$/u, "$1").trim();
  const numeric = /^s?([1-9]\d*)$/iu.exec(unwrapped);
  if (numeric !== null) return `S${numeric[1]!}`;
  return unwrapped.length > 0 ? unwrapped.slice(0, 256) : "__invalid_span_ref__";
}

function normalizeCompatibilityKeys(keys: readonly string[] | undefined): string[] {
  if (keys === undefined) return [];
  const seen = new Set<string>();
  const normalized: string[] = [];
  for (const key of keys) {
    const trimmed = key.trim();
    if (trimmed.length === 0 || trimmed.length > 256 || seen.has(trimmed)) continue;
    seen.add(trimmed);
    normalized.push(trimmed);
    if (normalized.length >= 32) break;
  }
  return normalized;
}

function validateMentionPair(store: MentionObservationStore, leftId: string, rightId: string): string | null {
  if (!store.mentionsById.has(leftId) || !store.mentionsById.has(rightId)) return "unknown_mention";
  if (leftId === rightId) return "self_edge";
  return null;
}

function allocateEdgeId(store: MentionObservationStore, prefix: "eq" | "diff", leftId: string, rightId: string): string {
  let ordinal = EDGE_ORDINAL_BY_STORE.get(store) ?? 1;
  let candidate = `${prefix}:${ordinal}:${leftId}:${rightId}`;
  while (store.equalityEdges.has(candidate) || store.differenceEdges.has(candidate)) {
    ordinal += 1;
    candidate = `${prefix}:${ordinal}:${leftId}:${rightId}`;
  }
  EDGE_ORDINAL_BY_STORE.set(store, ordinal + 1);
  return candidate.slice(0, 256);
}

function compareMentionIds(left: string, right: string): number {
  const lm = /^M(\d+)$/u.exec(left);
  const rm = /^M(\d+)$/u.exec(right);
  if (lm !== null && rm !== null) return Number(lm[1]) - Number(rm[1]);
  return left < right ? -1 : left > right ? 1 : 0;
}
