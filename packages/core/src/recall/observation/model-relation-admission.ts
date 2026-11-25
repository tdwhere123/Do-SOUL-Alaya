import { type AdmittedMention, type MentionRealizationState } from "@do-soul/alaya-protocol";
import {
  addMentionDifferenceEdge,
  addMentionEqualityEdge,
  type MentionObservationStore,
  type StoredMentionDifferenceEdge,
  type StoredMentionEqualityEdge
} from "./mention-relation-graph.js";
import { normalizeCompatibilityKeys } from "./model-observation-codec.js";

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

type MentionTokenIndex = Readonly<{
  verbatimByMention: ReadonlyMap<string, ReadonlySet<string>>;
  compatByMention: ReadonlyMap<string, ReadonlySet<string>>;
  ubiquitousTokens: ReadonlySet<string>;
}>;

const EDGE_ORDINAL_BY_STORE = new WeakMap<MentionObservationStore, number>();
const GROUNDING_TOKEN_RE = /\p{Script=Han}+|[\p{L}\p{N}][\p{L}\p{N}'’-]*/gu;
const HAN_CHAR_RE = /\p{Script=Han}/u;
const POSSESSIVE_ANCHOR_RE = /(?<![\p{L}\p{N}])(\p{Lu}(?:['’]\p{Lu})?\p{L}{1,24}(?:-\p{Lu}\p{L}{1,24})?)(?:'s|’s)(?![\p{L}\p{N}]|['’-][\p{L}\p{N}])/gu;
const NON_PERSON_POSSESSIVE_HOSTS = new Set([
  "i", "it", "he", "she", "we", "they", "you", "who", "what", "that", "this", "there", "here", "where", "when", "why", "how", "let",
  "one", "someone", "somebody", "everyone", "everybody", "anyone", "anybody", "nobody", "noone", "other", "another", "each", "either", "neither",
  "user", "assistant", "system", "people", "men", "women", "children", "world", "city", "town", "company", "team", "group", "family", "friend", "colleague", "neighbor",
  "today", "yesterday", "tomorrow", "tonight", "last", "next", "week", "weekend", "month", "year", "decade", "morning", "afternoon", "evening", "night",
  "monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday", "mon", "tue", "tues", "wed", "thu", "thur", "thurs", "fri", "sat", "sun",
  "january", "february", "march", "july", "september", "october", "november", "december", "spring", "summer", "autumn", "fall", "winter"
]);

const GROUNDING_STOPWORDS = new Set([
  "a", "an", "the", "and", "or", "but", "at", "in", "on", "of", "for", "to", "from", "with", "by", "as",
  "is", "are", "was", "were", "be", "been", "have", "has", "had", "having", "do", "does", "did",
  "can", "cannot", "cant", "ca", "will", "wont", "wo", "shall", "shant", "sha", "shan", "aint", "ai",
  "would", "wouldnt", "could", "couldnt", "should", "shouldnt", "might", "mightnt", "must", "mustnt",
  "may", "neednt", "doesnt", "didnt", "dont", "isnt", "arent", "wasnt", "werent", "havent", "hasnt", "hadnt",
  "not", "let", "lets", "ive", "im", "ill", "weve", "youre", "theyre", "hes", "shes", "thats", "whats",
  "whos", "wheres", "heres", "theres", "hows", "someone", "somebody", "everyone", "everybody",
  "anyone", "anybody", "nobody", "noone", "yall",
  "i", "me", "my", "mine", "we", "us", "our", "ours", "you", "your", "he", "him", "his", "she", "her",
  "it", "its", "they", "them", "their", "user", "assistant", "system",
  "way", "also", "like", "where", "when", "what", "who", "which", "that", "this", "these", "those",
  "there", "here", "some", "any", "more", "most", "other", "another", "one", "ones",
  "place", "house", "home", "attended", "attend", "attending", "went", "going", "hosted", "hosting", "host",
  "making", "make", "made", "set", "setting", "up", "out", "tried", "trying", "experience", "experiences",
  "lovely", "great", "good", "nice", "big", "small", "new", "old", "low-key", "theme", "together",
  "around", "world", "recently", "soon"
]);

const GROUNDING_TEMPORAL_LEXEMES = new Set([
  "yesterday", "today", "tomorrow", "tonight", "now", "currently", "lately", "ago", "last", "next",
  "past", "previous", "prior", "earlier", "later", "before", "after", "since", "during", "within",
  "second", "minute", "hour", "day", "week", "last_week", "weekend", "fortnight", "month", "quarter",
  "season", "year", "decade", "morning", "afternoon", "evening", "night", "noon", "midnight",
  "monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday",
  "mon", "tue", "tues", "wed", "thu", "thur", "thurs", "fri", "sat", "sun",
  "january", "february", "march", "april", "may", "june", "july", "august", "september", "october",
  "november", "december", "jan", "feb", "mar", "apr", "jun", "jul", "aug", "sep", "sept", "oct", "nov", "dec",
  "spring", "summer", "autumn", "fall", "winter"
]);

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
  const tokenIndex = buildMentionTokenIndex(store);

  const checkEqualityMerge = (leftId: string, rightId: string): string | null => {
    const rLeft = find(leftId);
    const rRight = find(rightId);
    if (rLeft === rRight) return "duplicate_equality_component";
    const leftSet = members.get(rLeft)!;
    const rightSet = members.get(rRight)!;
    const qualifierConflict = detectMemberQualifierConflict(store, leftSet, rightSet);
    if (qualifierConflict !== null) return qualifierConflict;
    const pairwiseConflict = detectPairwiseGraphConflict(store, leftSet, rightSet, diffPairs);
    if (pairwiseConflict !== null) return pairwiseConflict;
    if (!hasGroundedCorrespondence(leftSet, rightSet, tokenIndex)) return "ungrounded_correspondence_keys";
    return null;
  };

  return {
    sameComponent: (a: string, b: string) => find(a) === find(b),
    checkEqualityMerge,
    mergeEquality,
    recordDifference
  };
}

function detectMemberQualifierConflict(
  store: MentionObservationStore,
  leftSet: ReadonlySet<string>,
  rightSet: ReadonlySet<string>
): string | null {
  let sawHolderTrue = false;
  let sawHolderFalse = false;
  let sawRealized = false;
  let sawPlanned = false;
  let sawWithin = false;
  let sawOutside = false;
  for (const id of [...leftSet, ...rightSet]) {
    const mention = store.mentionsById.get(id)!;
    if (mention.holder_role.status === "attributed") {
      if (mention.holder_role.target_matches_question_subject) sawHolderTrue = true;
      else sawHolderFalse = true;
    }
    if (mention.realization_state === "realized_current" || mention.realization_state === "realized_historical") {
      sawRealized = true;
    } else if (mention.realization_state === "planned_or_hypothetical") {
      sawPlanned = true;
    }
    if (mention.temporal_qualification.status === "qualified") {
      if (mention.temporal_qualification.compatibility === "within_window") sawWithin = true;
      else sawOutside = true;
    }
  }
  if (sawHolderTrue && sawHolderFalse) return "holder_attribution_conflict";
  if (sawRealized && sawPlanned) return "realization_state_conflict";
  if (sawWithin && sawOutside) return "temporal_window_conflict";
  const leftPossessives = collectPossessiveAnchors(store, leftSet);
  const rightPossessives = collectPossessiveAnchors(store, rightSet);
  if (leftPossessives.size > 0 && rightPossessives.size > 0
    && ![...leftPossessives].some((anchor) => rightPossessives.has(anchor))) {
    return "possessive_anchor_conflict";
  }
  return null;
}

function collectPossessiveAnchors(store: MentionObservationStore, componentIds: ReadonlySet<string>): Set<string> {
  const anchors = new Set<string>();
  for (const id of componentIds) {
    const { verbatim_text } = store.mentionsById.get(id)!;
    for (const anchor of personPossessiveAnchors(verbatim_text.normalize("NFC"))) anchors.add(anchor);
  }
  return anchors;
}

function* personPossessiveAnchors(text: string): Iterable<string> {
  for (const match of text.matchAll(POSSESSIVE_ANCHOR_RE)) {
    const anchor = match[1]!.replace(/’/gu, "'").toLowerCase();
    if (!NON_PERSON_POSSESSIVE_HOSTS.has(anchor)) yield anchor;
  }
}

function detectPairwiseGraphConflict(
  store: MentionObservationStore,
  leftSet: ReadonlySet<string>,
  rightSet: ReadonlySet<string>,
  diffPairs: ReadonlySet<string>
): string | null {
  for (const a of leftSet) {
    const ma = store.mentionsById.get(a)!;
    for (const b of rightSet) {
      const key = a < b ? `${a}:${b}` : `${b}:${a}`;
      if (diffPairs.has(key)) return "contradicts_admitted_difference";
      const mb = store.mentionsById.get(b)!;
      if (isSameExposureSlice(ma, mb) && areSpansDisjoint(ma, mb)) {
        return "merges_disjoint_same_exposure_mentions";
      }
    }
  }
  return null;
}

function isSameExposureSlice(left: AdmittedMention, right: AdmittedMention): boolean {
  if (left.exposure_ref !== undefined && right.exposure_ref !== undefined) {
    return left.exposure_ref === right.exposure_ref;
  }
  return (
    left.root_id === right.root_id &&
    left.source_version === right.source_version &&
    left.content_digest === right.content_digest
  );
}

function areSpansDisjoint(left: AdmittedMention, right: AdmittedMention): boolean {
  return (
    left.mention_span.abs_end <= right.mention_span.abs_start ||
    right.mention_span.abs_end <= left.mention_span.abs_start
  );
}

function buildMentionTokenIndex(store: MentionObservationStore): MentionTokenIndex {
  const verbatimByMention = new Map<string, Set<string>>();
  const compatByMention = new Map<string, Set<string>>();
  const docFreq = new Map<string, number>();

  for (const mention of store.mentionsById.values()) {
    const verbTokens = tokenizeGroundingText(mention.verbatim_text, true);
    const compatTokens = new Set<string>();
    for (const key of mention.compatibility_keys) {
      for (const token of tokenizeGroundingText(key)) compatTokens.add(token);
    }
    verbatimByMention.set(mention.mention_id, verbTokens);
    compatByMention.set(mention.mention_id, compatTokens);
    const union = new Set<string>([...verbTokens, ...compatTokens]);
    for (const token of union) {
      docFreq.set(token, (docFreq.get(token) ?? 0) + 1);
    }
  }

  const ubiquitousTokens = new Set<string>();
  const mentionCount = store.mentionsById.size;
  if (mentionCount >= 4) {
    for (const [token, freq] of docFreq) {
      if (freq >= 3 && freq * 2 > mentionCount) ubiquitousTokens.add(token);
    }
  }
  return { verbatimByMention, compatByMention, ubiquitousTokens };
}

function hasGroundedCorrespondence(
  leftSet: ReadonlySet<string>,
  rightSet: ReadonlySet<string>,
  index: MentionTokenIndex
): boolean {
  const { verb: leftVerb, compat: leftCompat } = collectComponentTokens(leftSet, index);
  const { verb: rightVerb, compat: rightCompat } = collectComponentTokens(rightSet, index);
  for (const token of leftVerb) {
    if (rightVerb.has(token)) return true;
  }
  for (const token of leftCompat) {
    if (rightCompat.has(token) && (leftVerb.has(token) || rightVerb.has(token))) return true;
  }
  return false;
}

function collectComponentTokens(
  componentIds: ReadonlySet<string>,
  index: MentionTokenIndex
): Readonly<{ verb: Set<string>; compat: Set<string> }> {
  const verb = new Set<string>();
  const compat = new Set<string>();
  for (const id of componentIds) {
    for (const token of index.verbatimByMention.get(id) ?? []) {
      if (!index.ubiquitousTokens.has(token)) verb.add(token);
    }
    for (const token of index.compatByMention.get(id) ?? []) {
      if (!index.ubiquitousTokens.has(token)) compat.add(token);
    }
  }
  return { verb, compat };
}

function tokenizeGroundingText(text: string, verbatim = false): Set<string> {
  const canonical = text.normalize("NFC");
  const tokens = new Set(verbatim ? personPossessiveAnchors(canonical) : undefined);
  for (const match of canonical.match(GROUNDING_TOKEN_RE) ?? []) {
    const normalized = normalizeGroundingToken(match);
    if (normalized !== null) tokens.add(normalized);
  }
  return tokens;
}

function normalizeGroundingToken(raw: string): string | null {
  let lower = raw.normalize("NFC").trim().replace(/’/gu, "'").toLowerCase();
  for (;;) {
    const compact = lower.replace(/'/gu, "");
    if (GROUNDING_STOPWORDS.has(lower) || GROUNDING_STOPWORDS.has(compact) ||
      GROUNDING_TEMPORAL_LEXEMES.has(lower) || GROUNDING_TEMPORAL_LEXEMES.has(compact)) return null;
    const stem = lower.replace(/(?:'s|'ve|'m|'ll|'d|'re|n't|'all)$/u, "");
    if (stem === lower) break;
    lower = stem;
  }
  if (lower.length === 0 || /^\d+$/u.test(lower)) return null;
  const isHan = HAN_CHAR_RE.test(lower);
  if (!isHan && lower.length < 2) return null;
  const stemmed = stemRegularEnglishPlural(lower, isHan);
  if (GROUNDING_STOPWORDS.has(stemmed) || GROUNDING_TEMPORAL_LEXEMES.has(stemmed)) return null;
  return stemmed;
}

function stemRegularEnglishPlural(token: string, isHan: boolean): string {
  if (isHan) return token;
  if (token.length >= 5 && token.endsWith("ies")) return `${token.slice(0, -3)}y`;
  if (token.length >= 5 && /(?:ches|shes|xes|zes|ses)$/u.test(token)) return token.slice(0, -2);
  if (token.length >= 4 && token.endsWith("s") && !token.endsWith("ss")) return token.slice(0, -1);
  return token;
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
