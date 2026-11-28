import { canonicalJson, soulToolJsonSchemas } from "@do-soul/alaya-protocol";
import {
  isAllowedTextMcpReadTool,
  type TextMcpActionProtocol, type TextMcpAllowedReadTool,
  type TextMcpCallerCapabilityProfile,
  type TextMcpLiveSurface,
  type TextMcpRecallDispatchDefaults,
  type TextMcpToolCatalogView
} from "./contract.js";

const COORDINATE_FIELDS = ["query_coordinates", "interpretation_proposal"] as const;
const MISPLACED_COORDINATE_FIELDS = ["question_time", "evidence_conditions", "evidence_relation", "task_evidence"] as const;
const CALLABLE_RECALL_BASE_FIELDS = ["query", "max_results", "since", "until", "response_view", "continuation"] as const;
const CALLABLE_RECALL_COORDINATE_FIELDS = [...CALLABLE_RECALL_BASE_FIELDS, "query_coordinates", "task_evidence"] as const;
const CALLABLE_OPEN_POINTER_FIELDS = [
  "delivery_id",
  "label",
  "start_offset",
  "adjacent_turns",
  "byte_budget",
  "source_target",
  "object_id",
  "response_view"
] as const;
const CALLABLE_OPEN_POINTER_PASSAGE_FIELDS = [
  "delivery_id",
  "label",
  "start_offset",
  "adjacent_turns",
  "byte_budget",
  "response_view"
] as const;
const PASSAGE_CONTINUATION_HANDLE_SCHEMA = {
  type: "string",
  minLength: 1,
  maxLength: 256,
  description: "Prior page delivery_id (from CONTINUATION continuation=...) to fetch the next page."
} as const;
const PASSAGE_ISO_TIME_SCHEMA = {
  type: "string",
  nullable: true,
  format: "date-time"
} as const;
const CALLABLE_TASK_EVIDENCE_SCHEMA = {
  type: "object",
  additionalProperties: true,
  description: "Caller-bound task evidence for a follow-up soul.recall. Mentions must cite issued span_id values from the prior catalog."
} as const;

const NON_CALLABLE_INSTRUCTION_PATTERNS = [
  "soul.capture_host_session",
  "soul.emit_candidate_signal",
  "soul.propose_memory_update",
  "Durable memory mutates",
  "GARDEN HOST-WORKER LOOP",
  "garden.list_pending_tasks",
  "Only the agent target that claimed",
  "soul.report_context_usage",
  "payload_continuation",
  "source_disclosure[5]",
  "Optional caller coordinates on soul.recall "
] as const;
const FILTER_OR_COORDINATE_INSTRUCTION_RE = /\b(?:dimension|domain_tags)\b/u;
const PLAIN_QUERY_COORDINATE_INSTRUCTION_RE = /\b(?:query_coordinates|evidence_conditions|evidence_relation|question_time|interpretation_proposal)\b/u;

export type TextMcpPromptOptions<Protocol extends TextMcpActionProtocol = TextMcpActionProtocol> = Readonly<{
  caller_capability_profile?: TextMcpCallerCapabilityProfile;
  tool_catalog_view?: TextMcpToolCatalogView;
  question_date?: string;
  action_protocol?: Protocol;
  recall_dispatch_defaults?: TextMcpRecallDispatchDefaults;
}>;

export type TextMcpRecallDispatchResolution =
  | { readonly kind: "refuse"; readonly tool: string; readonly reason: string }
  | {
    readonly kind: "dispatch";
    readonly tool: string;
    readonly arguments: Record<string, unknown>;
    readonly raw_arguments: Record<string, unknown>;
  };

/** Drop undefined prompt fields so omitted options stay byte-identical to legacy transcripts. */
export function textMcpPromptOptions<Protocol extends TextMcpActionProtocol>(
  value: TextMcpPromptOptions<Protocol>
): TextMcpPromptOptions<Protocol> {
  return {
    ...(value.caller_capability_profile === undefined
      ? {} : { caller_capability_profile: value.caller_capability_profile }),
    ...(value.tool_catalog_view === undefined
      ? {} : { tool_catalog_view: value.tool_catalog_view }),
    ...(value.question_date === undefined ? {} : { question_date: value.question_date }),
    ...(value.action_protocol === undefined ? {} : { action_protocol: value.action_protocol }),
    ...(value.recall_dispatch_defaults === undefined
      ? {} : { recall_dispatch_defaults: value.recall_dispatch_defaults })
  };
}

export function projectLiveSurfaceForCaller(
  surface: TextMcpLiveSurface,
  profile: TextMcpCallerCapabilityProfile | undefined,
  toolCatalogView?: TextMcpToolCatalogView,
  passage = false
): TextMcpLiveSurface {
  const hasHostInterpretation = surface.tools.some(isHostInterpretationTool);
  const projectCallableReadOnly = toolCatalogView === "callable_read_only";
  if (profile !== "plain_query" && !hasHostInterpretation && !projectCallableReadOnly) return surface;
  const projected = structuredClone(surface) as TextMcpLiveSurface & { tools: unknown[] };
  if (projectCallableReadOnly) {
    projected.tools = projected.tools
      .filter(isCallableReadTool)
      .map((tool) => projectCallableReadOnlyTool(tool, profile, passage));
    if (typeof projected.instructions === "string") {
      projected.instructions = projectCallableReadOnlyInstructions(projected.instructions, profile);
    }
    return projected;
  }
  projected.tools = projected.tools.filter((tool) => !isHostInterpretationTool(tool));
  if (profile === "plain_query") {
    if (typeof projected.instructions === "string") {
      projected.instructions = stripCallerCoordinateGuidance(projected.instructions);
    }
    projected.tools = projected.tools.map(projectRecallTool);
  }
  return projected;
}

function isCallableReadTool(tool: unknown): boolean {
  return isPlainObject(tool) && typeof tool.name === "string" && isAllowedTextMcpReadTool(tool.name);
}

function isHostInterpretationTool(tool: unknown): boolean {
  return isPlainObject(tool) && tool.name === "soul.interpretation";
}

function stripCallerCoordinateGuidance(text: string): string {
  return text.split("\n").filter(line => !line.startsWith("Optional caller coordinates on soul.recall ")).join("\n");
}

function projectCallableReadOnlyInstructions(
  text: string,
  profile: TextMcpCallerCapabilityProfile | undefined
): string {
  return text
    .split("\n")
    .filter((line) => {
      if (NON_CALLABLE_INSTRUCTION_PATTERNS.some((pattern) => line.includes(pattern))) return false;
      if (FILTER_OR_COORDINATE_INSTRUCTION_RE.test(line)) return false;
      if (line.startsWith('Start with soul.recall `{"query"')) return false;
      if (line.startsWith("You SHOULD call soul.recall ")) return false;
      if (profile === "plain_query" && PLAIN_QUERY_COORDINATE_INSTRUCTION_RE.test(line)) return false;
      return true;
    })
    .join("\n");
}

function projectCallableReadOnlyTool(
  tool: unknown,
  profile: TextMcpCallerCapabilityProfile | undefined,
  passage: boolean
): unknown {
  if (!isPlainObject(tool) || typeof tool.name !== "string") return tool;
  const next = structuredClone(tool);
  if (tool.name === "soul.recall") {
    const keepFields = profile === "plain_query"
      ? CALLABLE_RECALL_BASE_FIELDS
      : CALLABLE_RECALL_COORDINATE_FIELDS;
    next.description = profile === "plain_query"
      ? 'Start with soul.recall {"query": "..."}. Parameters: query (string), max_results (int, default 10), since/until (ISO UTC), response_view ("compact"|"full"), continuation (from prior page for next page). Returns ranked results and optional member_index with delivery_id and R-labels.'
      : 'Start with soul.recall {"query": "..."}. Optional query_coordinates: {"question_time":{"intervals":[{"start":"YYYY-MM-DD","end":"YYYY-MM-DD"}]},"evidence_conditions":[{"statement":"...","speaker":"user"|"assistant","anchors":["..."]}],"evidence_relation":"derived"}. Optional task_evidence cites issued span_id values from the prior catalog. Parameters: query, max_results (default 10), since/until (ISO UTC), response_view ("compact"|"full"), continuation (from prior page for next page).';
    if (passage) next.description = String(next.description)
      .replace('"compact"|"full"', '"passage"|"compact"|"full"')
      .replace("default 10", "default 10; 6,000 B passage page budget, up to 24 in passage view for broad sweeps")
      .replace("Returns ranked results and optional member_index with delivery_id and R-labels.",
        "Passage view returns source fragments, coverage and a directory with delivery_id and R-labels.");
    retainSchemaProperties(next, keepFields);
    compactCallableTaskEvidence(next);
    if (passage || profile === "plain_query") simplifyRecallToolProperties(next, passage);
    return next;
  }
  if (tool.name === "soul.open_pointer") {
    next.description = passage
      ? 'Read passage text with response_view: "passage". Open by delivery_id and label. Pass numeric open_at to seek to a match or numeric next_offset (never null) as start_offset. Follow prev_turn/next_turn (or prev/next) or request adjacent_turns: 1|2 when has_prev=true/has_next=true.'
      :
      'Open a recalled passage or member_index entry via {"delivery_id": "...", "label": "R01"} (or "R17" from member_index), or source_target / object_id. When span.content_complete is false, pass start_offset: span.content_end. Use adjacent_turns: 1 | 2 for nearby turns. Read-only.';
    retainSchemaProperties(next, passage ? CALLABLE_OPEN_POINTER_PASSAGE_FIELDS : CALLABLE_OPEN_POINTER_FIELDS);
    return next;
  }
  return next;
}

export function callableToolParameters(
  tool: TextMcpAllowedReadTool,
  profile?: TextMcpCallerCapabilityProfile,
  passage = false
) {
  const projected = { inputSchema: structuredClone(soulToolJsonSchemas[tool]) };
  const allowedFields = tool === "soul.open_pointer"
    ? (passage ? CALLABLE_OPEN_POINTER_PASSAGE_FIELDS : CALLABLE_OPEN_POINTER_FIELDS)
    : (profile === "plain_query" ? CALLABLE_RECALL_BASE_FIELDS : CALLABLE_RECALL_COORDINATE_FIELDS);
  retainSchemaProperties(projected, allowedFields);
  compactCallableTaskEvidence(projected);
  if (tool === "soul.recall" && (passage || profile === "plain_query")) {
    simplifyRecallToolProperties(projected, passage);
  }
  return projected.inputSchema;
}

function compactCallableTaskEvidence(tool: Record<string, unknown>): void {
  const schema = isPlainObject(tool.inputSchema)
    ? tool.inputSchema
    : isPlainObject(tool.input_schema)
      ? tool.input_schema
      : null;
  if (schema === null || !isPlainObject(schema.properties) || !("task_evidence" in schema.properties)) return;
  schema.properties.task_evidence = { ...CALLABLE_TASK_EVIDENCE_SCHEMA };
}

function simplifyRecallToolProperties(tool: Record<string, unknown>, passage: boolean): void {
  const schema = isPlainObject(tool.inputSchema)
    ? tool.inputSchema
    : isPlainObject(tool.input_schema)
      ? tool.input_schema
      : null;
  if (schema === null || !isPlainObject(schema.properties)) return;
  if ("continuation" in schema.properties) {
    schema.properties.continuation = { ...PASSAGE_CONTINUATION_HANDLE_SCHEMA };
  }
  if (passage) {
    if ("since" in schema.properties) schema.properties.since = { ...PASSAGE_ISO_TIME_SCHEMA };
    if ("until" in schema.properties) schema.properties.until = { ...PASSAGE_ISO_TIME_SCHEMA };
  }
}

function retainSchemaProperties(
  tool: Record<string, unknown>,
  allowedFields: readonly string[]
): void {
  const schema = isPlainObject(tool.inputSchema)
    ? tool.inputSchema
    : isPlainObject(tool.input_schema)
      ? tool.input_schema
      : null;
  if (schema === null) return;
  const allowed = new Set(allowedFields);
  if (isPlainObject(schema.properties)) {
    for (const key of Object.keys(schema.properties)) {
      if (!allowed.has(key)) {
        delete schema.properties[key];
      }
    }
  }
  if (Array.isArray(schema.required)) {
    schema.required = schema.required.filter((key) => typeof key === "string" && allowed.has(key));
  }
}

export function resolveTextMcpRecallDispatch(input: Readonly<{
  profile: TextMcpCallerCapabilityProfile | undefined;
  tool: string;
  rawArguments: Record<string, unknown>;
  defaults: TextMcpRecallDispatchDefaults | undefined;
}>): TextMcpRecallDispatchResolution {
  const raw = structuredClone(input.rawArguments);
  if (input.profile === "plain_query" && input.tool === "soul.recall" && carriesCallerCoordinates(raw)) {
    return {
      kind: "refuse", tool: input.tool,
      reason: "plain_query forbids caller coordinates and host replay proposals"
    };
  }
  return {
    kind: "dispatch", tool: input.tool, raw_arguments: raw,
    arguments: applyRecallDispatchDefaults(input.tool, raw, input.defaults)
  };
}

export function applyRecallDispatchDefaults(
  tool: string, rawArgs: Record<string, unknown>, defaults: TextMcpRecallDispatchDefaults | undefined
): Record<string, unknown> {
  const effective = structuredClone(rawArgs);
  const recall = tool === "soul.recall";
  if (!isAllowedTextMcpReadTool(tool) || defaults === undefined) return effective;
  if (recall) {
    if (defaults.result_kind_view !== undefined && effective.result_kind_view === undefined) {
      effective.result_kind_view = defaults.result_kind_view;
    }
    if (defaults.source_observed_at !== undefined) {
      effective.source_observed_at = effective.source_observed_at ?? defaults.source_observed_at;
    }
  }
  const { response_view: view, pin_response_view: pin } = defaults;
  if (pin === true) {
    const effectiveView = view ?? "full";
    effective.response_view = !recall && effectiveView === "compact" ? "full" : effectiveView;
  } else if (view !== undefined && (recall || view === "passage") && effective.response_view === undefined) {
    effective.response_view = view;
  }
  return effective;
}

export function recallDispatchEventFields(resolution: Extract<TextMcpRecallDispatchResolution, { kind: "dispatch" }>) {
  if (canonicalJson(resolution.raw_arguments) === canonicalJson(resolution.arguments)) return {};
  return { raw_arguments: resolution.raw_arguments, effective_arguments: resolution.arguments };
}

function projectRecallTool(tool: unknown): unknown {
  if (!isPlainObject(tool) || tool.name !== "soul.recall") return tool;
  const next = structuredClone(tool);
  if (typeof next.description === "string") {
    next.description = stripCallerCoordinateGuidance(next.description);
  }
  const schema = isPlainObject(next.inputSchema) ? next.inputSchema
    : isPlainObject(next.input_schema) ? next.input_schema : null;
  if (schema !== null) stripCoordinateProperties(schema);
  return next;
}

function stripCoordinateProperties(schema: Record<string, unknown>): void {
  if (isPlainObject(schema.properties)) {
    for (const field of COORDINATE_FIELDS) delete schema.properties[field];
  }
  if (Array.isArray(schema.required)) {
    schema.required = schema.required.filter(key =>
      key !== "query_coordinates" && key !== "interpretation_proposal");
  }
}

function carriesCallerCoordinates(args: Record<string, unknown>): boolean {
  return [...COORDINATE_FIELDS, ...MISPLACED_COORDINATE_FIELDS]
    .some(field => Object.hasOwn(args, field) && args[field] !== undefined);
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}
