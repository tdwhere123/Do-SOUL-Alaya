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
  instance_matches_question_category?: boolean;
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
  const spanById = new Map(verifiedCatalog.spans.map((span) => [span.span_id, span]));
  const sentenceRanges = computeSentenceByteRanges(exposure.text);
  const seenAdmissibleSpanIds = new Set<string>();
  let nextOrdinal = store.nextMentionOrdinal;
  const candidates: MentionCandidateInput[] = [];
  for (const proposal of proposals) {
    if (proposal.instance_matches_question_category === false) continue;
    const mentionSpanId = normalizeModelSpanRef(proposal.mention_span);
    const mentionSpan = spanById.get(mentionSpanId);
    if (mentionSpan !== undefined && sentenceRanges.length >= 2) {
      const containedSentences = sentenceRanges.filter(
        (sent) => sent.rel_start >= mentionSpan.rel_start && sent.rel_end <= mentionSpan.rel_end
      );
      if (containedSentences.length >= 2) continue;
    }
    const holderSpanId = normalizeOptionalModelSpanRef(proposal.holder_span);
    let timeSpanId = proposal.temporal_status === "undated"
      ? undefined
      : normalizeOptionalModelSpanRef(proposal.time_span);
    if (timeSpanId !== undefined && mentionSpan !== undefined) {
      const timeSpan = spanById.get(timeSpanId);
      if (timeSpan !== undefined && !isTimeSpanLocallyScoped(exposure.text, sentenceRanges, mentionSpan, timeSpan)) {
        timeSpanId = undefined;
      }
    }
    // An unanchored or cross-clause/cross-sentence temporal claim degrades to undated.
    const effectiveTemporalStatus = timeSpanId === undefined ? "undated" : proposal.temporal_status;
    const allRefsExist =
      spanById.has(mentionSpanId) &&
      (holderSpanId === undefined || spanById.has(holderSpanId)) &&
      (timeSpanId === undefined || spanById.has(timeSpanId));
    if (allRefsExist && seenAdmissibleSpanIds.has(mentionSpanId)) continue;
    if (allRefsExist) seenAdmissibleSpanIds.add(mentionSpanId);
    const mentionId = `M${nextOrdinal}`;
    nextOrdinal += 1;
    const keys = normalizeCompatibilityKeys(proposal.compatibility_keys);
    candidates.push({
      mention_id: mentionId,
      root_id: exposure.root_id,
      source_version: exposure.source_version,
      content_digest: exposure.content_digest,
      mention_span_id: mentionSpanId,
      ...(keys.length === 0 ? {} : { compatibility_keys: keys }),
      holder_role: holderSpanId === undefined
        ? { status: "unattributed" }
        : {
            status: "attributed",
            holder_span_id: holderSpanId,
            target_matches_question_subject: proposal.target_matches_question_subject
          },
      realization_state: proposal.realization_state,
      temporal_qualification: effectiveTemporalStatus === "undated"
        ? { status: "undated" }
        : {
            status: "qualified",
            time_span_id: timeSpanId!,
            compatibility: effectiveTemporalStatus
          }
    });
  }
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

/** Binds valid, conflict-consistent model-proposed (M1, M4) equality and difference pairs. */
export function admitModelRelationProposals(
  store: MentionObservationStore,
  proposals: ModelRelationProposals
): ModelRelationAdmissionResult {
  const admittedEq: StoredMentionEqualityEdge[] = [];
  const admittedDiff: StoredMentionDifferenceEdge[] = [];
  const rejected: ModelRelationRejection[] = [];
  const uf = createConsistencyUnionFind(store);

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
    const mergeConflict = uf.checkEqualityMerge(eq.left_mention_id, eq.right_mention_id);
    if (mergeConflict !== null) {
      rejected.push({ kind: "equality", left_mention_id: eq.left_mention_id, right_mention_id: eq.right_mention_id, reason: mergeConflict });
      continue;
    }
    const edgeId = allocateEdgeId(store, "eq", eq.left_mention_id, eq.right_mention_id);
    admittedEq.push(addMentionEqualityEdge(store, {
      edge_id: edgeId,
      left_mention_id: eq.left_mention_id,
      right_mention_id: eq.right_mention_id,
      compatibility_keys: keys
    }));
    uf.mergeEquality(eq.left_mention_id, eq.right_mention_id);
  }

  for (const diff of proposals.difference_edges ?? []) {
    const endpointProblem = validateMentionPair(store, diff.left_mention_id, diff.right_mention_id);
    if (endpointProblem !== null) {
      rejected.push({ kind: "difference", left_mention_id: diff.left_mention_id, right_mention_id: diff.right_mention_id, reason: endpointProblem });
      continue;
    }
    if (uf.sameComponent(diff.left_mention_id, diff.right_mention_id)) {
      rejected.push({
        kind: "difference",
        left_mention_id: diff.left_mention_id,
        right_mention_id: diff.right_mention_id,
        reason: "contradicts_admitted_equality"
      });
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
    uf.recordDifference(diff.left_mention_id, diff.right_mention_id);
  }

  return {
    admitted_equality_edges: admittedEq,
    admitted_difference_edges: admittedDiff,
    rejected
  };
}

function createConsistencyUnionFind(store: MentionObservationStore) {
  const parent = new Map<string, string>();
  const members = new Map<string, Set<string>>();
  for (const id of store.mentionsById.keys()) {
    parent.set(id, id);
    members.set(id, new Set([id]));
  }
  const find = (id: string): string => {
    let cur = id;
    while (parent.get(cur) !== cur) cur = parent.get(cur)!;
    let node = id;
    while (node !== cur) {
      const next = parent.get(node)!;
      parent.set(node, cur);
      node = next;
    }
    return cur;
  };
  const mergeEquality = (a: string, b: string): void => {
    const ra = find(a);
    const rb = find(b);
    if (ra === rb) return;
    const keep = ra < rb ? ra : rb;
    const drop = ra < rb ? rb : ra;
    parent.set(drop, keep);
    const keepSet = members.get(keep)!;
    for (const item of members.get(drop)!) keepSet.add(item);
    members.delete(drop);
  };
  for (const eq of store.equalityEdges.values()) {
    if (parent.has(eq.left_mention_id) && parent.has(eq.right_mention_id)) {
      mergeEquality(eq.left_mention_id, eq.right_mention_id);
    }
  }
  const diffPairs = new Set<string>();
  const recordDifference = (a: string, b: string): void => {
    diffPairs.add(a < b ? `${a}:${b}` : `${b}:${a}`);
  };
  for (const diff of store.differenceEdges.values()) {
    if (parent.has(diff.left_mention_id) && parent.has(diff.right_mention_id)) {
      recordDifference(diff.left_mention_id, diff.right_mention_id);
    }
  }

  const checkEqualityMerge = (leftId: string, rightId: string): string | null => {
    const rLeft = find(leftId);
    const rRight = find(rightId);
    if (rLeft === rRight) return "duplicate_equality_component";
    const leftSet = members.get(rLeft)!;
    const rightSet = members.get(rRight)!;
    let sawHolderTrue = false;
    let sawHolderFalse = false;
    let sawWithin = false;
    let sawOutside = false;
    for (const id of [...leftSet, ...rightSet]) {
      const m = store.mentionsById.get(id)!;
      if (m.holder_role.status === "attributed") {
        if (m.holder_role.target_matches_question_subject) sawHolderTrue = true;
        else sawHolderFalse = true;
      }
      if (m.temporal_qualification.status === "qualified") {
        if (m.temporal_qualification.compatibility === "within_window") sawWithin = true;
        else sawOutside = true;
      }
    }
    if (sawHolderTrue && sawHolderFalse) return "holder_attribution_conflict";
    if (sawWithin && sawOutside) return "temporal_window_conflict";
    for (const a of leftSet) {
      const ma = store.mentionsById.get(a)!;
      for (const b of rightSet) {
        const key = a < b ? `${a}:${b}` : `${b}:${a}`;
        if (diffPairs.has(key)) return "contradicts_admitted_difference";
        const mb = store.mentionsById.get(b)!;
        const sameExposureSlice =
          ma.exposure_ref !== undefined && mb.exposure_ref !== undefined
            ? ma.exposure_ref === mb.exposure_ref
            : ma.root_id === mb.root_id &&
              ma.source_version === mb.source_version &&
              ma.content_digest === mb.content_digest;
        if (
          sameExposureSlice &&
          (ma.mention_span.abs_end <= mb.mention_span.abs_start || mb.mention_span.abs_end <= ma.mention_span.abs_start)
        ) {
          return "merges_disjoint_same_exposure_mentions";
        }
      }
    }
    return null;
  };

  return {
    sameComponent: (a: string, b: string) => find(a) === find(b),
    checkEqualityMerge,
    mergeEquality,
    recordDifference
  };
}

type ByteRange = Readonly<{ rel_start: number; rel_end: number }>;

const HAS_TEMPORAL_LEXEME_RE =
  /(?:\d|\b(?:yesterday|today|tomorrow|tonight|now|currently|recently|lately|ago|last|this|next|past|previous|prior|earlier|later|before|after|since|during|within|second|seconds|minute|minutes|hour|hours|day|days|week|weeks|weekend|weekends|fortnight|month|months|quarter|quarters|season|seasons|year|years|decade|decades|morning|afternoon|evening|night|noon|midnight|monday|tuesday|wednesday|thursday|friday|saturday|sunday|mon|tue|tues|wed|thu|thur|thurs|fri|sat|sun|january|february|march|april|may|june|july|august|september|october|november|december|jan|feb|mar|apr|jun|jul|aug|sep|sept|oct|nov|dec|spring|summer|autumn|fall|winter)\b)/iu;

function computeSentenceByteRanges(text: string): readonly ByteRange[] {
  const ranges: ByteRange[] = [];
  for (const match of text.matchAll(/[^.!?\n]+(?:[.!?]+|(?=$|\n))/gu)) {
    const rawStart = match.index ?? 0;
    const rawEnd = rawStart + match[0].length;
    const range = trimmedCodeUnitToByteRange(text, rawStart, rawEnd);
    if (range !== null) ranges.push(range);
  }
  return ranges;
}

function computeCoordinatedClauseRanges(sentence: ByteRange, exposureBytes: Buffer): readonly ByteRange[] {
  const sentenceText = exposureBytes.subarray(sentence.rel_start, sentence.rel_end).toString("utf8");
  const segments: ByteRange[] = [];
  let segStartUnit = 0;
  for (const sep of sentenceText.matchAll(/,(?=\s*(?:and|but|or)(?:\s+also)?\b)|;/giu)) {
    const sepIdx = sep.index ?? 0;
    const sub = trimmedCodeUnitToByteRange(sentenceText, segStartUnit, sepIdx);
    if (sub !== null) {
      segments.push({ rel_start: sentence.rel_start + sub.rel_start, rel_end: sentence.rel_start + sub.rel_end });
    }
    segStartUnit = sepIdx + sep[0].length;
  }
  if (segStartUnit > 0) {
    const tail = trimmedCodeUnitToByteRange(sentenceText, segStartUnit, sentenceText.length);
    if (tail !== null) {
      segments.push({ rel_start: sentence.rel_start + tail.rel_start, rel_end: sentence.rel_start + tail.rel_end });
    }
  }
  return segments;
}

function trimmedCodeUnitToByteRange(text: string, startUnit: number, endUnit: number): ByteRange | null {
  let left = startUnit;
  let right = endUnit;
  while (left < right && /\s/u.test(text.charAt(left))) left += 1;
  while (right > left && /\s/u.test(text.charAt(right - 1))) right -= 1;
  if (right <= left) return null;
  return {
    rel_start: Buffer.byteLength(text.slice(0, left), "utf8"),
    rel_end: Buffer.byteLength(text.slice(0, right), "utf8")
  };
}

function isTimeSpanLocallyScoped(
  exposureText: string,
  sentenceRanges: readonly ByteRange[],
  mentionSpan: import("@do-soul/alaya-protocol").IssuedSpanEntry,
  timeSpan: import("@do-soul/alaya-protocol").IssuedSpanEntry
): boolean {
  if (!HAS_TEMPORAL_LEXEME_RE.test(timeSpan.text)) return false;
  const enclosingSentence = sentenceRanges.find(
    (sent) => sent.rel_start <= mentionSpan.rel_start && sent.rel_end >= mentionSpan.rel_end
  );
  if (enclosingSentence === undefined && sentenceRanges.length > 0) return false;
  if (
    enclosingSentence !== undefined &&
    (timeSpan.rel_start < enclosingSentence.rel_start || timeSpan.rel_end > enclosingSentence.rel_end)
  ) {
    return false;
  }
  const exposureBytes = Buffer.from(exposureText, "utf8");
  if (enclosingSentence !== undefined) {
    const clauseRanges = computeCoordinatedClauseRanges(enclosingSentence, exposureBytes);
    if (clauseRanges.length >= 2) {
      const enclosingClause = clauseRanges.find(
        (clause) => clause.rel_start <= mentionSpan.rel_start && clause.rel_end >= mentionSpan.rel_end
      );
      if (
        enclosingClause !== undefined &&
        (timeSpan.rel_start < enclosingClause.rel_start || timeSpan.rel_end > enclosingClause.rel_end)
      ) {
        return false;
      }
    }
  }
  if (timeSpan.rel_end <= mentionSpan.rel_start || mentionSpan.rel_end <= timeSpan.rel_start) {
    const leftSpan = timeSpan.rel_end <= mentionSpan.rel_start ? timeSpan : mentionSpan;
    const rightSpan = timeSpan.rel_end <= mentionSpan.rel_start ? mentionSpan : timeSpan;
    const between = exposureBytes.subarray(leftSpan.rel_end, rightSpan.rel_start).toString("utf8");
    if (
      /(?:,\s*(?:and|but|or)\b|;)/iu.test(between) ||
      (/,\s*$/u.test(between) && /^(?:and|but|or)\b/iu.test(rightSpan.text))
    ) {
      return false;
    }
  }
  return true;
}

function normalizeOptionalModelSpanRef(raw: string | number | null | undefined): string | undefined {
  if (raw == null) return undefined;
  if (typeof raw === "string") {
    const trimmed = raw.trim();
    if (trimmed.length === 0 || /^(?:null|none|n\/a)$/iu.test(trimmed)) return undefined;
  }
  return normalizeModelSpanRef(raw);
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
