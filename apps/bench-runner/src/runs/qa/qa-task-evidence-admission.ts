import {
  admitGroundedDifferenceEdge,
  admitGroundedEqualityEdge,
  admitGroundedObservation,
  fieldContractSha256,
  issueHostSpanCatalog
} from "@do-soul/alaya-core";
import {
  CallerTaskEvidenceRequestSchema,
  TASK_EVIDENCE_MAX_OBSERVATION_STEPS,
  TaskContractSchema,
  canonicalJson,
  type CallerTaskEvidenceRequest,
  type GroundedDifferenceEdge,
  type GroundedEqualityEdge,
  type GroundedObservation,
  type GroundedObservationInput,
  type HostSpanCatalog,
  type SourceExposureDescriptor,
  type TaskContract
} from "@do-soul/alaya-protocol";
import {
  asPublicRecord,
  collectDirectoryRows,
  collectPublicRecallRows,
  publicRecallContentText,
  rowHasSourceEvidencePin,
  sourceTargetOf
} from "./qa-public-recall.js";

export interface GroundingCatalogs {
  readonly catalogs: readonly HostSpanCatalog[];
  readonly bySpanId: ReadonlyMap<string, HostSpanCatalog>;
}

export interface GroundingProposal {
  readonly contract: unknown;
  readonly mentions: readonly Record<string, unknown>[];
  readonly equality_edges: readonly Record<string, unknown>[];
  readonly difference_edges: readonly Record<string, unknown>[];
}

export interface GroundingAdmission {
  readonly contract: TaskContract | undefined;
  readonly observations: readonly GroundedObservation[];
  readonly equality_edges: readonly GroundedEqualityEdge[];
  readonly difference_edges: readonly GroundedDifferenceEdge[];
  readonly rejectedMentions: number;
}

export function extractPublicCatalogs(
  recall: unknown,
  workspaceId: string | undefined
): GroundingCatalogs {
  const catalogs: HostSpanCatalog[] = [];
  const bySpanId = new Map<string, HostSpanCatalog>();
  for (const [index, row] of collectPublicRecallRows(recall).entries()) {
    const catalog = catalogFromPublicRow(row, index, workspaceId);
    if (catalog === undefined) continue;
    catalogs.push(catalog);
    for (const span of catalog.spans) {
      if (!bySpanId.has(span.span_id)) bySpanId.set(span.span_id, catalog);
    }
  }
  return { catalogs, bySpanId };
}

export function publicDirectorySummary(recall: unknown, limit = 24): readonly string[] {
  const lines: string[] = [];
  for (const row of collectDirectoryRows(recall)) {
    if (typeof row.line !== "string" || row.line.length === 0) continue;
    const label = typeof row.label === "string" ? row.label : "";
    const recorded = typeof row.date === "string" ? row.date : "";
    lines.push(`[${label} | ${recorded}]: ${row.line}`);
    if (lines.length >= limit) break;
  }
  return lines;
}

export function issuedSpanPromptLines(catalogs: readonly HostSpanCatalog[]): readonly string[] {
  const lines: string[] = [];
  for (const [sourceIdx, catalog] of catalogs.entries()) {
    const recorded = catalog.exposure.recorded_at ?? "";
    const speaker = catalog.exposure.turn_attribution?.speaker ?? "";
    for (const span of catalog.spans) {
      if (span.kind === "clause") continue;
      lines.push(`[${span.span_id} | ${sourceIdx + 1} | ${recorded} | ${speaker}]: ${span.text}`);
      if (lines.length >= 48) return lines;
    }
  }
  return lines;
}

export function parseGroundingProposal(text: string): GroundingProposal | undefined {
  const parsed = parseJsonObject(text);
  if (parsed === undefined) return undefined;
  return {
    contract: parsed.contract,
    mentions: recordList(parsed.mentions),
    equality_edges: recordList(parsed.equality_edges),
    difference_edges: recordList(parsed.difference_edges)
  };
}

export function admitGroundingProposal(
  proposal: GroundingProposal,
  catalogs: GroundingCatalogs,
  question: string
): GroundingAdmission {
  const contract = sanitizeTaskContract(proposal.contract, question);
  const admitted: GroundedObservation[] = [];
  let rejectedMentions = 0;
  for (const mention of proposal.mentions) {
    const observation = admitMention(mention, catalogs);
    if (observation === undefined) rejectedMentions += 1;
    else admitted.push(observation);
  }
  const admittedIds = new Set(admitted.map((row) => row.observation_id));
  return {
    contract,
    observations: admitted,
    equality_edges: admitEqualityEdges(proposal.equality_edges, admitted, admittedIds, catalogs),
    difference_edges: admitDifferenceEdges(proposal.difference_edges, admitted, admittedIds, catalogs),
    rejectedMentions
  };
}

export function buildCallerTaskEvidence(
  admission: GroundingAdmission,
  maxObservationSteps: number
): CallerTaskEvidenceRequest | undefined {
  if (admission.contract === undefined) return undefined;
  const parsed = CallerTaskEvidenceRequestSchema.safeParse({
    mode: "select",
    contract: admission.contract,
    observations: admission.observations,
    equality_edges: admission.equality_edges,
    difference_edges: admission.difference_edges,
    guard_constraints: [],
    max_observation_steps: clampObservationSteps(maxObservationSteps)
  });
  return parsed.success ? parsed.data : undefined;
}

export function groundingSystemPrompt(): string {
  return [
    "Return one JSON object only.",
    "Use only the supplied question, date, issued spans, and directory lines.",
    "Do not invent span_id values.",
    "Schema:",
    '{"contract":{"task_kind":"open_qa"|"count"|"measure_sum"|"temporal_diff"|"state_latest"|"existence",',
    '"identity_sort":"occurrence"|"event_episode"|"entity"|"type_category"|"attribute_state",',
    '"target_unit":string,"premise_goals":[{"goal_id":string,"description":string,"required_bindings":[string],',
    '"time_constraint":{"relation":string,"reference_iso":string,"window_end_iso":string}}],',
    '"latest":{"entity_key":string,"attribute_key":string,"as_of_iso":string},',
    '"temporal_diff":{"unit":"days"|"weeks"|"months"|"years","start_goal_id":string,"end_goal_id":string,"anchor_iso":string},',
    '"bridge_hints":[string]},',
    '"mentions":[{"observation_id":string,"span_id":string,"verbatim_text":string,"binding_key":string,',
    '"entity_binding":string,"holder_binding":"self_user"|"other_person"|"assistant"|"unspecified",',
    '"polarity":"affirmed"|"negated"|"hypothetical"|"queried",',
    '"realization":"realized"|"planned_or_intended"|"habitual"|"uncertain",',
    '"time_binding":{"kind":"point"|"interval"|"anchored_relative"|"unbound","start_iso":string,"end_iso":string},',
    '"measure":{"value":number,"unit":string,"extensive":boolean},',
    '"state_update":{"entity_key":string,"attribute_key":string,"value_text":string,"mode":"replace"|"accumulate"|"retract"},',
    '"satisfied_goal_ids":[string],',
    '"qualification":{"status":"confirmed"|"guarded"|"disqualified","guard_name":string}}],',
    '"equality_edges":[{"left_observation_id":string,"right_observation_id":string,"witness_span_id":string}],',
    '"difference_edges":[{"left_observation_id":string,"right_observation_id":string,"witness_span_id":string,',
    '"reason":"explicit_distinct"|"disjoint_time"|"contradictory_attribute"}]}'
  ].join("\n");
}

export function groundingUserPrompt(input: {
  readonly question: string;
  readonly questionDate?: string;
  readonly spanLines: readonly string[];
  readonly directoryLines: readonly string[];
}): string {
  const dateLine = input.questionDate === undefined || input.questionDate.length === 0
    ? ""
    : `\nquestion_date: ${input.questionDate}`;
  return `question: ${input.question}${dateLine}\nspans:\n${input.spanLines.join("\n")}\ndirectory:\n${input.directoryLines.join("\n")}`;
}

function catalogFromPublicRow(
  row: Record<string, unknown>,
  index: number,
  workspaceId: string | undefined
): HostSpanCatalog | undefined {
  if (!rowHasSourceEvidencePin(row)) return undefined;
  const text = publicRecallContentText(row);
  if (text.length === 0) return undefined;
  const exposure = buildExposure(row, text, index, workspaceId);
  if (exposure === undefined) return undefined;
  try {
    return issueHostSpanCatalog(exposure);
  } catch {
    return undefined;
  }
}

function buildExposure(
  row: Record<string, unknown>,
  text: string,
  index: number,
  workspaceId: string | undefined
): SourceExposureDescriptor | undefined {
  const target = sourceTargetOf(row);
  if (target === undefined) return undefined;
  const workspace = firstString(asString(target.workspace_id), workspaceId);
  const rootId = asString(target.root_id);
  const sourceVersion = asString(target.source_version);
  const contentDigest = asString(target.content_digest);
  if (workspace === undefined || rootId === undefined || sourceVersion === undefined || contentDigest === undefined) {
    return undefined;
  }
  const bytes = Buffer.byteLength(text, "utf8");
  const recorded = publicRecordedAt(row);
  const speaker = publicSpeaker(row);
  const moreAfter = publicMoreAfter(row);
  return {
    workspace_id: workspace,
    root_id: rootId,
    source_version: sourceVersion,
    content_digest: contentDigest,
    start_byte: 0,
    end_byte: bytes,
    text,
    ...(recorded === undefined ? {} : { recorded_at: recorded }),
    ...(speaker === undefined ? {} : { turn_attribution: { speaker } }),
    ...(moreAfter === undefined ? {} : { more_after: moreAfter }),
    ...(deliverySlot(row, index) === undefined ? {} : { delivery_slot: deliverySlot(row, index) })
  };
}

function deliverySlot(
  row: Record<string, unknown>,
  index: number
): { readonly delivery_id: string; readonly label: string } | undefined {
  const deliveryId = asString(row.delivery_id);
  const label = asString(row.label) ?? `R${String(index + 1).padStart(2, "0")}`;
  if (deliveryId === undefined) return undefined;
  return { delivery_id: deliveryId, label };
}

function publicRecordedAt(row: Record<string, unknown>): string | undefined {
  if (typeof row.recorded_at === "string" && row.recorded_at.length > 0) return row.recorded_at;
  const sourceTime = asPublicRecord(row.source_time);
  if (sourceTime?.kind === "known" && typeof sourceTime.at === "string") return sourceTime.at;
  return undefined;
}

function publicSpeaker(row: Record<string, unknown>): string | undefined {
  if (typeof row.recorded_role === "string" && row.recorded_role.length > 0) return row.recorded_role;
  if (typeof row.speaker === "string" && row.speaker.length > 0) return row.speaker;
  return undefined;
}

function publicMoreAfter(row: Record<string, unknown>): boolean | undefined {
  if (row.more_after === true) return true;
  const coverage = asPublicRecord(row.coverage);
  return coverage?.more_after === true ? true : undefined;
}

function sanitizeTaskContract(value: unknown, question: string): TaskContract | undefined {
  const record = asPublicRecord(value) ?? {};
  const parsed = TaskContractSchema.safeParse({
    contract_version: 1,
    task_revision: "qa-task-1",
    query_digest: fieldContractSha256(canonicalJson(question)),
    objective: mapObjective(record),
    ...(mapIdentitySort(record.identity_sort) === undefined
      ? {}
      : { identity_sort: mapIdentitySort(record.identity_sort) }),
    ...(mapPremiseGoals(record.premise_goals) === undefined
      ? {}
      : { premise_goals: mapPremiseGoals(record.premise_goals) }),
    subject_requirement: "any",
    temporal_requirement: { kind: "any" },
    allowed_realization_states: [
      "realized_current",
      "realized_historical",
      "planned_or_hypothetical"
    ],
    declared_scope: { domain_id: "qa-open", scope_kind: "open_corpus" }
  });
  return parsed.success ? parsed.data : undefined;
}

function mapObjective(record: Record<string, unknown>): TaskContract["objective"] {
  const kind = asString(record.task_kind);
  if (kind === "count" || kind === "measure_sum") return { kind: "exact_count" };
  if (kind === "existence") return { kind: "at_least_k", threshold_k: 1 };
  if (kind === "state_latest") {
    const latest = asPublicRecord(record.latest);
    const asOf = asString(latest?.as_of_iso);
    return asOf === undefined ? { kind: "latest" } : { kind: "latest", as_of_iso: asOf };
  }
  return { kind: "open_qa" };
}

function mapIdentitySort(value: unknown): TaskContract["identity_sort"] | undefined {
  const kind = asString(value);
  if (kind === "entity" || kind === "type_category" || kind === "attribute_state") {
    return { kind: "entity" };
  }
  if (kind === "occurrence" || kind === "event_episode") return { kind: "event_instance" };
  return undefined;
}

function mapPremiseGoals(value: unknown): TaskContract["premise_goals"] | undefined {
  if (!Array.isArray(value)) return undefined;
  const goals = value.flatMap((item) => {
    const record = asPublicRecord(item);
    const goalId = asString(record?.goal_id);
    return goalId === undefined ? [] : [{ goal_id: goalId }];
  });
  return goals.length === 0 ? undefined : goals;
}

function admitMention(
  mention: Record<string, unknown>,
  catalogs: GroundingCatalogs
): GroundedObservation | undefined {
  const spanId = asString(mention.span_id);
  const observationId = asString(mention.observation_id);
  if (spanId === undefined || observationId === undefined) return undefined;
  const catalog = catalogs.bySpanId.get(spanId);
  const span = catalog?.spans.find((entry) => entry.span_id === spanId);
  if (catalog === undefined || span === undefined) return undefined;
  const quote = asString(mention.verbatim_text);
  if (quote !== undefined && quote !== span.text) return undefined;
  const candidate: GroundedObservationInput = {
    observation_id: observationId,
    root_id: catalog.exposure.root_id,
    source_version: catalog.exposure.source_version,
    content_digest: catalog.exposure.content_digest,
    mention_span_id: span.span_id,
    subject_match: mentionPolarity(mention),
    category_match: mentionCategory(mention),
    realization_state: mentionRealization(mention),
    temporal_reading: { kind: "undated" },
    ...(mapMeasure(mention.measure) === undefined ? {} : { measure: mapMeasure(mention.measure) }),
    ...(stateValue(mention) === undefined ? {} : { state_value: stateValue(mention) })
  };
  try {
    const result = admitGroundedObservation(catalog, candidate);
    return result.status === "admitted" ? result.observation : undefined;
  } catch {
    return undefined;
  }
}

function mentionPolarity(mention: Record<string, unknown>): "true" | "false" | "unknown" {
  const polarity = asString(mention.polarity);
  if (polarity === "negated") return "false";
  if (polarity === "hypothetical" || polarity === "queried") return "unknown";
  const status = asString(asPublicRecord(mention.qualification)?.status);
  if (status === "disqualified") return "false";
  if (status === "guarded") return "unknown";
  return "true";
}

function mentionCategory(mention: Record<string, unknown>): "true" | "false" | "unknown" {
  const status = asString(asPublicRecord(mention.qualification)?.status);
  if (status === "disqualified") return "false";
  if (status === "guarded") return "unknown";
  return "true";
}

function mentionRealization(
  mention: Record<string, unknown>
): GroundedObservation["realization_state"] {
  const value = asString(mention.realization);
  if (value === "planned_or_intended") return "planned_or_hypothetical";
  if (value === "uncertain" || value === "habitual") return "unknown";
  return "realized_current";
}

function mapMeasure(value: unknown): GroundedObservationInput["measure"] | undefined {
  const record = asPublicRecord(value);
  if (record === undefined || typeof record.value !== "number" || !Number.isFinite(record.value)) {
    return undefined;
  }
  const unit = asString(record.unit);
  if (unit === undefined) return undefined;
  return {
    value: record.value,
    unit,
    kind: record.extensive === false ? "intensive" : "extensive"
  };
}

function stateValue(mention: Record<string, unknown>): string | undefined {
  const update = asPublicRecord(mention.state_update);
  return asString(update?.value_text);
}

function admitEqualityEdges(
  edges: readonly Record<string, unknown>[],
  observations: readonly GroundedObservation[],
  admittedIds: ReadonlySet<string>,
  catalogs: GroundingCatalogs
): GroundedEqualityEdge[] {
  const admitted: GroundedEqualityEdge[] = [];
  for (const [index, edge] of edges.entries()) {
    const left = asString(edge.left_observation_id);
    const right = asString(edge.right_observation_id);
    const witness = asString(edge.witness_span_id);
    if (left === undefined || right === undefined || witness === undefined) continue;
    if (!admittedIds.has(left) || !admittedIds.has(right)) continue;
    if (!catalogs.bySpanId.has(witness)) continue;
    try {
      admitted.push(admitGroundedEqualityEdge({
        edge_id: `eq-${index + 1}`,
        left_observation_id: left,
        right_observation_id: right,
        supporting_span_ids: [witness],
        epistemic_status: "structural_exact"
      }, observations, catalogs.catalogs));
    } catch {
      continue;
    }
  }
  return admitted;
}

function admitDifferenceEdges(
  edges: readonly Record<string, unknown>[],
  observations: readonly GroundedObservation[],
  admittedIds: ReadonlySet<string>,
  catalogs: GroundingCatalogs
): GroundedDifferenceEdge[] {
  const admitted: GroundedDifferenceEdge[] = [];
  for (const [index, edge] of edges.entries()) {
    const left = asString(edge.left_observation_id);
    const right = asString(edge.right_observation_id);
    const witness = asString(edge.witness_span_id);
    if (left === undefined || right === undefined || witness === undefined) continue;
    if (!admittedIds.has(left) || !admittedIds.has(right)) continue;
    if (!catalogs.bySpanId.has(witness)) continue;
    const reason = asString(edge.reason);
    try {
      admitted.push(admitGroundedDifferenceEdge({
        edge_id: `diff-${index + 1}`,
        left_observation_id: left,
        right_observation_id: right,
        supporting_span_ids: [witness],
        epistemic_status: "structural_exact",
        ...(reason === undefined ? {} : { reason })
      }, observations, catalogs.catalogs));
    } catch {
      continue;
    }
  }
  return admitted;
}

function parseJsonObject(text: string): Record<string, unknown> | undefined {
  const trimmed = text.trim();
  const direct = tryParseRecord(trimmed);
  if (direct !== undefined) return direct;
  const start = trimmed.indexOf("{");
  const end = trimmed.lastIndexOf("}");
  if (start < 0 || end <= start) return undefined;
  return tryParseRecord(trimmed.slice(start, end + 1));
}

function tryParseRecord(text: string): Record<string, unknown> | undefined {
  try {
    return asPublicRecord(JSON.parse(text));
  } catch {
    return undefined;
  }
}

function recordList(value: unknown): Record<string, unknown>[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((item) => {
    const record = asPublicRecord(item);
    return record === undefined ? [] : [record];
  });
}

function asString(value: unknown): string | undefined {
  return typeof value === "string" && value.length > 0 ? value : undefined;
}

function firstString(...values: readonly (string | undefined)[]): string | undefined {
  return values.find((value) => value !== undefined && value.length > 0);
}

function clampObservationSteps(value: number): number {
  if (!Number.isFinite(value)) return 4;
  return Math.min(TASK_EVIDENCE_MAX_OBSERVATION_STEPS, Math.max(0, Math.trunc(value)));
}
