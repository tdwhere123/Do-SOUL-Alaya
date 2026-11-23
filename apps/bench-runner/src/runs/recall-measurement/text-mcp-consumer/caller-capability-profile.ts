import { canonicalJson } from "@do-soul/alaya-protocol";
import {
  isAllowedTextMcpReadTool,
  type TextMcpCallerCapabilityProfile,
  type TextMcpLiveSurface,
  type TextMcpRecallDispatchDefaults,
  type TextMcpToolCatalogView
} from "./contract.js";

const COORDINATE_FIELDS = ["query_coordinates", "interpretation_proposal"] as const;
const MISPLACED_COORDINATE_FIELDS = ["question_time", "evidence_conditions", "evidence_relation"] as const;

export type TextMcpPromptOptions = Readonly<{
  caller_capability_profile?: TextMcpCallerCapabilityProfile;
  tool_catalog_view?: TextMcpToolCatalogView;
  question_date?: string;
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
export function textMcpPromptOptions(value: TextMcpPromptOptions): TextMcpPromptOptions {
  return {
    ...(value.caller_capability_profile === undefined
      ? {} : { caller_capability_profile: value.caller_capability_profile }),
    ...(value.tool_catalog_view === undefined
      ? {} : { tool_catalog_view: value.tool_catalog_view }),
    ...(value.question_date === undefined ? {} : { question_date: value.question_date }),
    ...(value.recall_dispatch_defaults === undefined
      ? {} : { recall_dispatch_defaults: value.recall_dispatch_defaults })
  };
}

export function projectLiveSurfaceForCaller(
  surface: TextMcpLiveSurface,
  profile: TextMcpCallerCapabilityProfile | undefined,
  toolCatalogView?: TextMcpToolCatalogView
): TextMcpLiveSurface {
  const hasHostInterpretation = surface.tools.some(isHostInterpretationTool);
  const projectCallableReadOnly = toolCatalogView === "callable_read_only";
  if (profile !== "plain_query" && !hasHostInterpretation && !projectCallableReadOnly) return surface;
  const projected = structuredClone(surface) as TextMcpLiveSurface & { tools: unknown[] };
  projected.tools = projectCallableReadOnly
    ? projected.tools.filter(isCallableReadTool)
    : projected.tools.filter((tool) => !isHostInterpretationTool(tool));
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
  if (tool !== "soul.recall" || defaults === undefined) return structuredClone(rawArgs);
  const effective = structuredClone(rawArgs);
  if (defaults.result_kind_view !== undefined && effective.result_kind_view === undefined) {
    effective.result_kind_view = defaults.result_kind_view;
  }
  if (defaults.source_observed_at !== undefined) {
    effective.source_observed_at = effective.source_observed_at ?? defaults.source_observed_at;
  }
  if (defaults.response_view !== undefined && effective.response_view === undefined) {
    effective.response_view = defaults.response_view;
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
