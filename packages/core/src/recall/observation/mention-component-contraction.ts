import type {
  AdmittedMention,
  ComponentTemporalPremise,
  ComponentTemporalProvenance,
  ContractedMentionComponent,
  MentionEqualityEdge,
  MentionEvaluationPolicy,
  MentionRealizationState
} from "@do-soul/alaya-protocol";

/** Partitions admitted mentions into connected components under active equality edges. */
export function partitionByEquality(
  mentions: readonly AdmittedMention[],
  edges: readonly MentionEqualityEdge[]
): AdmittedMention[][] {
  const parent = new Map<string, string>(mentions.map((m) => [m.mention_id, m.mention_id]));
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
  for (const edge of edges) {
    const a = find(edge.left_mention_id);
    const b = find(edge.right_mention_id);
    if (a !== b) parent.set(a < b ? b : a, a < b ? a : b);
  }
  const groups = new Map<string, AdmittedMention[]>();
  for (const mention of mentions) {
    const root = find(mention.mention_id);
    const bucket = groups.get(root) ?? [];
    bucket.push(mention);
    groups.set(root, bucket);
  }
  return [...groups.values()];
}

/** Contracts one equality component, propagating holder, realization, and temporal qualification conflicts. */
export function buildContractedComponent(
  group: readonly AdmittedMention[],
  index: number,
  hasInternalDiffConflict: boolean,
  policy: MentionEvaluationPolicy,
  conflictDetails: string[]
): ContractedMentionComponent {
  const mentionIds = group.map((m) => m.mention_id);
  const rootMap = new Map<string, { root_id: string; source_version: string; content_digest: string; label?: string }>();
  for (const mention of group) {
    rootMap.set(`${mention.root_id}:${mention.source_version}:${mention.content_digest}`, {
      root_id: mention.root_id,
      source_version: mention.source_version,
      content_digest: mention.content_digest,
      ...(mention.label === undefined ? {} : { label: mention.label })
    });
  }

  let sawMatchTrue = false;
  let sawMatchFalse = false;
  let sawUnattributed = false;
  for (const mention of group) {
    if (mention.holder_role.status === "unattributed") sawUnattributed = true;
    else if (mention.holder_role.target_matches_question_subject) sawMatchTrue = true;
    else sawMatchFalse = true;
  }
  const holderConflict = sawMatchTrue && sawMatchFalse;
  if (holderConflict) {
    conflictDetails.push(`holder attribution conflict in component ${mentionIds.join(",")}`);
  }
  const holderMatchesSubject = !sawMatchFalse && (policy.require_attributed_subject ? sawMatchTrue && !sawUnattributed : true);

  const temporal = deriveComponentTemporal(group, conflictDetails);
  const realizationStates = [...new Set(group.map((m) => m.realization_state))] as MentionRealizationState[];
  const allowedSet = new Set(policy.allowed_realization_states);
  const hasDisallowedPlan = !allowedSet.has("planned_or_hypothetical") && realizationStates.includes("planned_or_hypothetical");
  const realizationAllowed = !hasDisallowedPlan && realizationStates.some((state) => allowedSet.has(state));

  const hasQualifierConflict = holderConflict || temporal.status === "conflict";
  const temporalAllowed = policy.temporal_requirement === "any" || temporal.status === "within_window";
  const qualifiesForTask =
    !hasInternalDiffConflict &&
    !hasQualifierConflict &&
    holderMatchesSubject &&
    realizationAllowed &&
    temporalAllowed;

  return {
    component_id: `comp:${index}:${mentionIds[0]!}`,
    mention_ids: mentionIds,
    source_roots: [...rootMap.values()],
    holder_matches_subject: holderMatchesSubject,
    realization_states: realizationStates,
    temporal,
    qualifies_for_task: qualifiesForTask,
    has_internal_difference_conflict: hasInternalDiffConflict,
    has_qualifier_conflict: hasQualifierConflict
  };
}

function deriveComponentTemporal(
  group: readonly AdmittedMention[],
  conflictDetails: string[]
): ComponentTemporalProvenance {
  const within: ComponentTemporalPremise[] = [];
  const outside: ComponentTemporalPremise[] = [];
  const undated: ComponentTemporalPremise[] = [];
  for (const mention of group) {
    if (mention.temporal_qualification.status === "undated") {
      undated.push({
        root_id: mention.root_id,
        source_version: mention.source_version,
        content_digest: mention.content_digest,
        mention_id: mention.mention_id,
        span_id: mention.mention_span.span_id
      });
    } else if (mention.temporal_qualification.compatibility === "within_window") {
      within.push({
        root_id: mention.root_id,
        source_version: mention.source_version,
        content_digest: mention.content_digest,
        mention_id: mention.mention_id,
        span_id: mention.temporal_qualification.time_span_id
      });
    } else {
      outside.push({
        root_id: mention.root_id,
        source_version: mention.source_version,
        content_digest: mention.content_digest,
        mention_id: mention.mention_id,
        span_id: mention.temporal_qualification.time_span_id
      });
    }
  }
  if (within.length > 0 && outside.length > 0) {
    conflictDetails.push(`temporal qualification conflict across mentions ${group.map((m) => m.mention_id).join(",")}`);
    const allPremises = [...within, ...outside, ...undated];
    return {
      status: "conflict",
      derived_from_cross_record: new Set(allPremises.map((p) => p.root_id)).size > 1,
      premises: allPremises
    };
  }
  if (within.length > 0) {
    const withinRoots = new Set(within.map((p) => p.root_id));
    const derivedFromCrossRecord = undated.some((u) => !withinRoots.has(u.root_id));
    return { status: "within_window", derived_from_cross_record: derivedFromCrossRecord, premises: [...undated, ...within] };
  }
  if (outside.length > 0) {
    const outsideRoots = new Set(outside.map((p) => p.root_id));
    const derivedFromCrossRecord = undated.some((u) => !outsideRoots.has(u.root_id));
    return { status: "outside_window", derived_from_cross_record: derivedFromCrossRecord, premises: [...undated, ...outside] };
  }
  return { status: "undated", derived_from_cross_record: false, premises: undated };
}
