import {
  GapLegalActionSchema,
  TaskLocalGapSchema,
  TaskStoppingStateSchema,
  canonicalJson,
  type AdmittedMention,
  type ContractedMentionComponent,
  type CountCertificationResult,
  type GapLegalAction,
  type MentionEvaluationPolicy,
  type SourceExposureDescriptor,
  type SourceSemanticResourceLedger,
  type TaskLocalGap,
  type TaskStoppingState
} from "@do-soul/alaya-protocol";

const DETAIL_TOKEN_RE = /\p{Script=Han}+|[\p{L}\p{N}][\p{L}\p{N}'’-]*/gu;
const HAN_CHAR_RE = /\p{Script=Han}/u;

const STOPWORDS = new Set([
  "a", "actually", "an", "and", "anything", "are", "around", "as", "at", "be", "but", "by", "did",
  "different", "do", "for", "from", "going", "had", "has", "have", "he", "her", "here", "his", "how",
  "i", "in", "is", "it", "its", "like", "making", "maybe", "me", "my", "of", "on", "or", "our",
  "place", "really", "she", "so", "something", "that", "the", "their", "them", "they", "thinking",
  "this", "to", "together", "us", "was", "we", "were", "what", "when", "where", "which", "who",
  "with", "you", "your"
]);

const QUERY_FRAMING_WORDS = new Set([
  "ago", "count", "day", "days", "last", "many", "month", "months", "much", "number", "often",
  "past", "recent", "recently", "time", "times", "total", "week", "weeks", "year", "years"
]);

export type DirectoryClueEntry = Readonly<{
  label: string;
  line: string;
  opening_quote?: string;
  delivery_id?: string;
}>;

export type UnreadSpanHint = Readonly<{
  root_id: string;
  next_offset: number;
  label?: string;
  delivery_id?: string;
  has_prev_turn?: boolean;
  has_next_turn?: boolean;
}>;

export type DeriveTaskGapsInput = Readonly<{
  task_revision: string;
  evaluation: CountCertificationResult;
  policy: MentionEvaluationPolicy;
  admitted_mentions: readonly AdmittedMention[];
  exposures: readonly SourceExposureDescriptor[];
  directory_entries?: readonly DirectoryClueEntry[];
  unread_spans?: readonly UnreadSpanHint[];
  query_tokens?: readonly string[];
  budget_exhausted?: boolean;
  available_reads_exhausted?: boolean;
  meter?: SourceSemanticResourceLedger;
}>;

export type TaskGapAssessment = Readonly<{
  gaps: readonly TaskLocalGap[];
  stopping_state: TaskStoppingState;
}>;

/** Derives zero-weight advisory task-local gaps and the explicit stopping state before global commitment. */
export function assessTaskLocalGaps(input: DeriveTaskGapsInput): TaskGapAssessment {
  input.meter?.charge(
    input.evaluation.components.length + (input.directory_entries?.length ?? 0) + 1,
    256,
    "task-local gap assessment"
  );
  if (input.evaluation.status === "conflict") {
    return { gaps: [], stopping_state: "conflict" };
  }

  const mentionsById = new Map(input.admitted_mentions.map((m) => [m.mention_id, m]));
  const unreadByRoot = new Map((input.unread_spans ?? []).map((u) => [u.root_id, u]));
  const allowedRealizations = new Set(input.policy.allowed_realization_states);
  const queryTokenSet = new Set((input.query_tokens ?? []).map((t) => t.toLowerCase()));
  const gapsById = new Map<string, TaskLocalGap>();
  let unactionableDistinctions = 0;

  for (const component of input.evaluation.components) {
    if (component.has_internal_difference_conflict || component.has_qualifier_conflict) continue;
    if (!component.holder_matches_subject) continue;
    const realizationOk =
      component.realization_states.some((s) => allowedRealizations.has(s)) &&
      (!(!allowedRealizations.has("planned_or_hypothetical") && component.realization_states.includes("planned_or_hypothetical")));
    if (!realizationOk) continue;

    if (input.policy.temporal_requirement === "within_window" && component.temporal.status === "undated") {
      const gap = buildTemporalGap(
        input.task_revision,
        component,
        mentionsById,
        input.directory_entries ?? [],
        unreadByRoot,
        queryTokenSet
      );
      if (gap === null) unactionableDistinctions += 1;
      else gapsById.set(gap.gap_id, gap);
    }
  }

  for (const unread of input.unread_spans ?? []) {
    if (unread.next_offset <= 0) continue;
    const exposure = input.exposures.find((e) => e.root_id === unread.root_id);
    if (exposure === undefined) continue;
    const action = GapLegalActionSchema.parse({
      kind: "open_at",
      root_id: unread.root_id,
      byte_offset: unread.next_offset,
      ...(unread.label === undefined ? {} : { label: unread.label }),
      ...(unread.delivery_id === undefined ? {} : { delivery_id: unread.delivery_id })
    });
    const gapId = buildGapId(input.task_revision, [exposure.source_version], "unread_span", action);
    if (!gapsById.has(gapId)) {
      gapsById.set(gapId, TaskLocalGapSchema.parse({
        gap_id: gapId,
        task_revision: input.task_revision,
        cited_mention_ids: [],
        disagreement: ["unread_contains_qualifying_evidence", "unread_has_no_qualifying_evidence"],
        missing_distinction: "unread_span",
        legal_action: action,
        evidence_weight: 0
      }));
    }
  }

  for (const dirGap of buildUnopenedDirectoryClueGaps(input, gapsById)) {
    if (!gapsById.has(dirGap.gap_id)) {
      gapsById.set(dirGap.gap_id, dirGap);
    }
  }

  const gaps = [...gapsById.values()];
  const stopping_state = TaskStoppingStateSchema.parse(resolveStoppingState(input, gaps, unactionableDistinctions));
  return { gaps, stopping_state };
}

function buildTemporalGap(
  taskRevision: string,
  component: ContractedMentionComponent,
  mentionsById: ReadonlyMap<string, AdmittedMention>,
  directoryEntries: readonly DirectoryClueEntry[],
  unreadByRoot: ReadonlyMap<string, UnreadSpanHint>,
  queryTokenSet: ReadonlySet<string>
): TaskLocalGap | null {
  const mentions = component.mention_ids.map((id) => mentionsById.get(id)).filter((m): m is AdmittedMention => m !== undefined);
  const versions = [...new Set(component.source_roots.map((r) => `${r.root_id}@${r.source_version}`))].sort();
  const detailTokens = extractMentionDetailTokens(mentions, queryTokenSet);
  const anchorTokenSet = extractMentionAnchorTokenSet(mentions, queryTokenSet);
  const legal_action = selectLegalAction(mentions, detailTokens, anchorTokenSet, directoryEntries, unreadByRoot);
  if (legal_action === null) return null;
  return TaskLocalGapSchema.parse({
    gap_id: buildGapId(taskRevision, versions, "temporal_qualification", legal_action, component.component_id),
    task_revision: taskRevision,
    cited_mention_ids: component.mention_ids,
    disagreement: ["within_window", "outside_window"],
    missing_distinction: "temporal_qualification",
    legal_action,
    evidence_weight: 0
  });
}

function selectLegalAction(
  mentions: readonly AdmittedMention[],
  detailTokens: readonly string[],
  anchorTokenSet: ReadonlySet<string>,
  directoryEntries: readonly DirectoryClueEntry[],
  unreadByRoot: ReadonlyMap<string, UnreadSpanHint>
): GapLegalAction | null {
  const dirMatch = findBestDirectoryEntry(detailTokens, anchorTokenSet, directoryEntries);
  if (dirMatch !== undefined) {
    return GapLegalActionSchema.parse({
      kind: "open_directory_entry",
      label: dirMatch.entry.label,
      matched_tokens: dirMatch.matched,
      ...(dirMatch.entry.delivery_id === undefined ? {} : { delivery_id: dirMatch.entry.delivery_id })
    });
  }
  for (const mention of mentions) {
    const unread = unreadByRoot.get(mention.root_id);
    if (unread !== undefined && unread.next_offset > 0) {
      return GapLegalActionSchema.parse({
        kind: "open_at",
        root_id: unread.root_id,
        byte_offset: unread.next_offset,
        ...(unread.label === undefined ? {} : { label: unread.label }),
        ...(unread.delivery_id === undefined ? {} : { delivery_id: unread.delivery_id })
      });
    }
    if (unread !== undefined && (unread.has_prev_turn || unread.has_next_turn)) {
      return GapLegalActionSchema.parse({
        kind: "adjacent_turns",
        root_id: unread.root_id,
        adjacent_turns: 2,
        ...(unread.label === undefined ? {} : { label: unread.label }),
        ...(unread.delivery_id === undefined ? {} : { delivery_id: unread.delivery_id })
      });
    }
  }
  const bridgeTokens = detailTokens.slice(0, 6);
  if (bridgeTokens.length === 0) return null;
  return GapLegalActionSchema.parse({
    kind: "bridge_recall",
    query_hint: bridgeTokens.join(" "),
    bridge_tokens: bridgeTokens
  });
}

function findBestDirectoryEntry(
  detailTokens: readonly string[],
  anchorTokenSet: ReadonlySet<string>,
  directoryEntries: readonly DirectoryClueEntry[]
): Readonly<{ entry: DirectoryClueEntry; matched: readonly string[] }> | undefined {
  let best: Readonly<{ entry: DirectoryClueEntry; matched: readonly string[] }> | undefined;
  for (const entry of directoryEntries) {
    const hay = `${entry.line} ${entry.opening_quote ?? ""}`.toLowerCase();
    const matched = detailTokens.filter((token) => hay.includes(token.toLowerCase()));
    const hasAnchor = matched.some((token) => anchorTokenSet.has(token.toLowerCase()));
    if (matched.length === 0 || (!hasAnchor && matched.length < 2)) continue;
    if (best === undefined || matched.length > best.matched.length) {
      best = { entry, matched };
    }
  }
  return best;
}

function extractMentionAnchorTokenSet(
  mentions: readonly AdmittedMention[],
  queryTokenSet: ReadonlySet<string>
): ReadonlySet<string> {
  const anchors = new Set<string>();
  const addWord = (raw: string, requireCapitalized: boolean): void => {
    const cleaned = raw.trim().replace(/'s$|’s$/iu, "");
    const lower = cleaned.toLowerCase();
    const minLen = HAN_CHAR_RE.test(cleaned) ? 1 : 2;
    if (cleaned.length < minLen || STOPWORDS.has(lower) || queryTokenSet.has(lower)) return;
    if (requireCapitalized && !HAN_CHAR_RE.test(cleaned) && !/^[A-Z]/u.test(cleaned)) return;
    anchors.add(lower);
    anchors.add(raw.trim().toLowerCase());
  };
  for (const mention of mentions) {
    for (const key of mention.compatibility_keys) {
      for (const word of key.match(DETAIL_TOKEN_RE) ?? []) addWord(word, false);
    }
    for (const word of mention.verbatim_text.match(DETAIL_TOKEN_RE) ?? []) addWord(word, true);
  }
  return anchors;
}

function normalizeLexicalStem(token: string): string {
  const lower = token.toLowerCase().replace(/'s$|’s$/iu, "");
  if (lower.length < 4 || HAN_CHAR_RE.test(lower)) return lower;
  if (lower.endsWith("ies") && lower.length >= 5) return `${lower.slice(0, -3)}y`;
  if (lower.endsWith("ed") && lower.length >= 5) return lower.slice(0, -2);
  if (lower.endsWith("es") && lower.length >= 5 && /(?:ches|shes|xes|zes|ses)$/u.test(lower)) return lower.slice(0, -2);
  if (lower.endsWith("s") && !lower.endsWith("ss")) return lower.slice(0, -1);
  return lower;
}

function buildUnopenedDirectoryClueGaps(
  input: DeriveTaskGapsInput,
  existingGaps: ReadonlyMap<string, TaskLocalGap>
): readonly TaskLocalGap[] {
  const entries = input.directory_entries ?? [];
  if (entries.length === 0) return [];
  const contentQueryTokens = [...new Set(
    (input.query_tokens ?? [])
      .map((t) => t.trim().toLowerCase())
      .filter((t) => (HAN_CHAR_RE.test(t) ? t.length >= 1 : t.length >= 3) && !STOPWORDS.has(t) && !QUERY_FRAMING_WORDS.has(t))
  )];
  if (contentQueryTokens.length === 0) return [];
  const minRequired = Math.min(2, contentQueryTokens.length);
  const exposedLabels = new Set(input.exposures.flatMap((e) => (e.label === undefined ? [] : [e.label])));
  const targetedLabels = new Set(
    [...existingGaps.values()].flatMap((g) => (g.legal_action.kind === "open_directory_entry" ? [g.legal_action.label] : []))
  );
  const candidates: Array<{ entry: DirectoryClueEntry; matched: readonly string[] }> = [];
  for (const entry of entries) {
    if (exposedLabels.has(entry.label) || targetedLabels.has(entry.label)) continue;
    const hayWords = `${entry.line} ${entry.opening_quote ?? ""}`.match(DETAIL_TOKEN_RE) ?? [];
    const hayExact = new Set(hayWords.map((w) => w.toLowerCase()));
    const hayStems = new Set(hayWords.map(normalizeLexicalStem));
    const matched = contentQueryTokens.filter((qt) => hayExact.has(qt) || hayStems.has(normalizeLexicalStem(qt)));
    if (matched.length >= minRequired) {
      candidates.push({ entry, matched });
    }
  }
  candidates.sort((a, b) => b.matched.length - a.matched.length);
  return candidates.slice(0, 2).map(({ entry, matched }) => {
    const action = GapLegalActionSchema.parse({
      kind: "open_directory_entry",
      label: entry.label,
      matched_tokens: matched,
      ...(entry.delivery_id === undefined ? {} : { delivery_id: entry.delivery_id })
    });
    return TaskLocalGapSchema.parse({
      gap_id: buildGapId(input.task_revision, [`dir:${entry.label}`], "unread_span", action),
      task_revision: input.task_revision,
      cited_mention_ids: [],
      disagreement: ["unread_contains_qualifying_evidence", "unread_has_no_qualifying_evidence"],
      missing_distinction: "unread_span",
      legal_action: action,
      evidence_weight: 0
    });
  });
}

function extractMentionDetailTokens(
  mentions: readonly AdmittedMention[],
  queryTokenSet: ReadonlySet<string>
): readonly string[] {
  const seen = new Set<string>();
  const tokens: string[] = [];
  const push = (raw: string): void => {
    const cleaned = raw.trim();
    const lower = cleaned.toLowerCase();
    const minLen = HAN_CHAR_RE.test(cleaned) ? 1 : 2;
    if (cleaned.length < minLen || STOPWORDS.has(lower) || queryTokenSet.has(lower) || seen.has(lower)) return;
    seen.add(lower);
    tokens.push(cleaned);
  };
  for (const mention of mentions) {
    for (const key of mention.compatibility_keys) push(key);
    for (const word of mention.verbatim_text.match(DETAIL_TOKEN_RE) ?? []) push(word);
  }
  return tokens;
}

function buildGapId(
  taskRevision: string,
  versions: readonly string[],
  distinction: string,
  action: GapLegalAction,
  componentId?: string
): string {
  return `gap:${canonicalJson([taskRevision, ...(componentId === undefined ? [] : [componentId]), [...versions].sort(), distinction, action])}`;
}

function resolveStoppingState(
  input: DeriveTaskGapsInput,
  gaps: readonly TaskLocalGap[],
  unactionableDistinctions: number
): TaskStoppingState {
  if (gaps.length > 0) {
    if (input.budget_exhausted) return "budget_exhausted";
    if (input.available_reads_exhausted) return "indistinguishable_under_available_reads";
    return "actionable_gap";
  }
  if (input.evaluation.min_distinct !== input.evaluation.max_distinct || unactionableDistinctions > 0) {
    if (input.budget_exhausted) return "budget_exhausted";
    if (input.available_reads_exhausted === true) return "indistinguishable_under_available_reads";
    return "unresolved_under_current_observations";
  }
  return "determined";
}
