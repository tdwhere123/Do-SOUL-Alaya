import { z } from "zod";
import { OrdinaryRecallEntryQuerySchema } from "../ordinary/ordinary-entry-contract.js";

/** Bounded read-only MCP consumer contract. */
export const TEXT_MCP_CONSUMER_CONTRACT = "text-mcp-consumer-v1" as const;
export const TEXT_MCP_SCRIPTED_MODEL = "text-mcp-consumer-scripted" as const;
export const TEXT_MCP_ALLOWED_READ_TOOLS = ["soul.recall", "soul.open_pointer"] as const;
export type TextMcpAllowedReadTool = (typeof TEXT_MCP_ALLOWED_READ_TOOLS)[number];

const READ_TOOL_RESTRICTIONS = [
  "This diagnostic consumer may dispatch only soul.recall and soul.open_pointer through the live MCP client.",
  "Writes, garden, and generation tools are refused by host policy without calling MCP."
];
export const TEXT_MCP_CONSUMER_DIAGNOSTIC_RESTRICTION = [
  ...READ_TOOL_RESTRICTIONS,
  "Published server instructions and tool definitions above are unmodified; this restriction is host diagnostic policy, not a rewrite of guidance."
].join(" ");
export const TEXT_MCP_CONSUMER_CATALOG_SCOPED_RESTRICTION = [
  ...READ_TOOL_RESTRICTIONS,
  "Published server instructions and consumer tool definitions above are unmodified (host-only soul.interpretation omitted); this restriction is host diagnostic policy, not a rewrite of guidance."
].join(" ");
export const TEXT_MCP_PLAIN_QUERY_RESTRICTION = [
  ...READ_TOOL_RESTRICTIONS,
  "The displayed Recall instructions and schema reflect the plain-query capability profile."
].join(" ");
export const TEXT_MCP_CALLABLE_READ_ONLY_RESTRICTION = [
  ...READ_TOOL_RESTRICTIONS,
  "LIVE_INSTRUCTIONS and LIVE_TOOLS are projected to the callable read-only subset (soul.recall, soul.open_pointer)."
].join(" ");
export const TEXT_MCP_PLAIN_QUERY_CALLABLE_READ_ONLY_RESTRICTION = [
  ...READ_TOOL_RESTRICTIONS,
  "LIVE_INSTRUCTIONS and LIVE_TOOLS are projected to the callable read-only subset (soul.recall, soul.open_pointer) for the plain-query capability profile."
].join(" ");

export const TEXT_MCP_ACTION_PROTOCOL = [
  "Return only a JSON object, one of:",
  '{"action":"read","tool":"soul.recall"|"soul.open_pointer","arguments":{...}}',
  '{"action":"answer","text":"..."}',
  "Pass tool arguments unchanged. Do not summarize, relabel, or clip MCP envelopes."
].join(" ");

export const TEXT_MCP_ANSWER_DISCIPLINE = [
  "Answer the user's question grounded strictly in the recalled sources.",
  "1. Verify exact speaker, entity, and person attribution; if the recalled evidence does not support the asked fact or person, clearly say you don't know or that it is not mentioned rather than guessing or substituting another person.",
  "2. Resolve relative time expressions inside a source ('yesterday', 'last week', 'this month', 'last year', etc.) against THAT source's `source_time.at` (its recorded event time), NOT `Current date`; compute concrete calendar dates or durations when supported by the dated sources.",
  "3. For counts, lists, or updates across multiple sources, enumerate distinct events or items carefully and trust the most recently dated source when an attribute changed over time.",
  "4. Before giving up or answering from a truncated preview or incomplete clue, inspect listed `member_index` entries, open relevant lines or `adjacent_turns` via `soul.open_pointer`, or run a focused follow-up `soul.recall` for a missing bridge clue."
].join("\n");

export const TEXT_MCP_CALLABLE_READ_ONLY_ACTION_PROTOCOL = [
  "Return ONLY one JSON object, either:",
  '{"action":"read","tool":"soul.recall","arguments":{"query":"..."}}',
  '{"action":"read","tool":"soul.open_pointer","arguments":{"delivery_id":"...","label":"R01","start_offset":171}} (or {"delivery_id":"...","label":"R17","adjacent_turns":2})',
  '{"action":"answer","text":"..."}',
  'Always wrap tool calls in {"action":"read","tool":...,"arguments":...}. Pass tool arguments unchanged. Do not summarize, relabel, or clip MCP envelopes.'
].join("\n");

export const TEXT_MCP_CALLABLE_READ_ONLY_ANSWER_DISCIPLINE = [
  "Answer the user's question grounded strictly in the recalled sources.",
  '1. Verify exact speaker, entity, and person attribution. For factual questions about an event, attribute, or specific person not supported by the sources (or attributed to a different person), clearly say you don\'t know rather than guessing or substituting another person. When the question explicitly asks what a person would likely think, prefer, or do (e.g., "would ... likely", preferences, or recommendations), give a concise inference grounded strictly in THAT specific person\'s stated traits, interests, or experiences in the sources.',
  "2. Resolve relative time expressions inside a source ('yesterday', 'last week', 'this month', 'last year', etc.) against THAT source's `source_time.at` (its recorded event time), NOT `Current date`; compute concrete calendar dates or durations when supported by the dated sources.",
  "3. For counts, lists, or updates across multiple sources, enumerate distinct events or items carefully and trust the most recently dated source when an attribute changed over time.",
  "4. Always call `soul.recall` first before answering. When a relevant result is truncated (`span.content_complete: false`, for example showing only the user's question without the assistant's reply, or `match.start_byte >= span.content_end`), do NOT answer \"I don't know\" yet — call `soul.open_pointer` with `{\"delivery_id\":\"<delivery_id>\",\"label\":\"<label>\",\"start_offset\":<span.content_end>}` to read the rest.",
  "5. Before giving up on missing details or multi-hop clues, inspect listed `member_index` entries and open the best matching `label` via `soul.open_pointer` (using `\"adjacent_turns\": 2` when nearby rounds in the same session may hold the answer), or run a focused follow-up `soul.recall` using a bridge entity or clue from the recalled text."
].join("\n");

/** Frozen-answer grants cover static windows. Adaptive MCP turns have no grant in this slice. */
export const TEXT_MCP_WALL_MS_MEANING = "admission_and_model_wait_budget" as const;
export const TEXT_MCP_MODEL_WORK_STATUSES = [
  "idle", "settled", "settled_late", "acked", "unsettled_unknown"
] as const;
export type TextMcpModelWorkStatus = (typeof TEXT_MCP_MODEL_WORK_STATUSES)[number];

export const TEXT_MCP_CONSUMER_PAID_READINESS = Object.freeze({
  status: "blocked_without_separate_grant" as const,
  request_binding_owner: "apps/bench-runner/src/runs/provider-request/request-binding.ts",
  attempt_owner: "apps/bench-runner/src/runs/provider-request/execution.ts",
  static_grant_note: "frozen-answer grants are static evidence windows, not interactive MCP turns",
  wall_ms_meaning: TEXT_MCP_WALL_MS_MEANING,
  in_process_complete: "cannot_preempt" as const
});

export const TEXT_MCP_CONSUMER_REMOTE_BLOCKED_MESSAGE = [
  "text MCP consumer has no live-provider authorization for adaptive turns;",
  "per-turn binding belongs to bindSemanticProviderRequest,",
  "attempt/unknown-usage persistence belongs to executeProviderRequestLine;",
  "do not load default credentials or bypass those owners.",
  `paid_readiness=${TEXT_MCP_CONSUMER_PAID_READINESS.status}`
].join(" ");

export const TEXT_MCP_RESPONSE_STATES = [
  "received", "public_error", "transport_error", "invalid_response", "unknown"
] as const;
export type TextMcpResponseState = (typeof TEXT_MCP_RESPONSE_STATES)[number];
export const TEXT_MCP_UNRESOLVED_RESPONSE_STATES = [
  "transport_error", "unknown", "invalid_response"
] as const;
export type TextMcpUnresolvedResponseState = (typeof TEXT_MCP_UNRESOLVED_RESPONSE_STATES)[number];

export function isUnresolvedTextMcpDelivery(state: unknown): state is TextMcpUnresolvedResponseState {
  return (TEXT_MCP_UNRESOLVED_RESPONSE_STATES as readonly string[]).includes(String(state));
}

const Digest = z.string().regex(/^[a-f0-9]{64}$/u);
export const TextMcpCeilingsSchema = z.object({
  max_model_turns: z.number().int().min(1).max(16),
  max_tool_calls: z.number().int().min(0).max(32),
  max_input_bytes: z.number().int().min(1).max(2_000_000),
  max_output_bytes: z.number().int().min(1).max(1_000_000),
  /** Admission and model-wait budget. Does not preempt in-process complete(), startup, or MCP. */
  wall_ms: z.number().int().min(1).max(300_000)
}).strict();
/** Ordinary query authority, including an optional admitted frozen interpretation proposal. */
export const TextMcpConsumerQuerySchema = OrdinaryRecallEntryQuerySchema;
export const TextMcpCallerCapabilityProfileSchema = z.enum(["plain_query", "caller_coordinates"]);
export type TextMcpCallerCapabilityProfile = z.infer<typeof TextMcpCallerCapabilityProfileSchema>;
export const TextMcpToolCatalogViewSchema = z.enum(["full", "callable_read_only"]);
export type TextMcpToolCatalogView = z.infer<typeof TextMcpToolCatalogViewSchema>;
export const TextMcpJsonActionProtocolSchema = z.enum(["json_object", "strict_json_schema"]);
export const TextMcpActionProtocolSchema = z.enum([...TextMcpJsonActionProtocolSchema.options, "native_tools"]);
export type TextMcpActionProtocol = z.infer<typeof TextMcpActionProtocolSchema>;
export const TextMcpRecallDispatchDefaultsSchema = z.object({
  result_kind_view: z.literal("source_only").optional(),
  source_observed_at: z.string().min(1).optional(),
  response_view: z.enum(["full", "compact", "passage"]).optional(),
  pin_response_view: z.boolean().optional()
}).strict();
export type TextMcpRecallDispatchDefaults = z.infer<typeof TextMcpRecallDispatchDefaultsSchema>;
export const TextMcpConsumerInputSchema = z.object({
  config: z.unknown(), root: z.string().min(1), query: TextMcpConsumerQuerySchema,
  host_issued_initial_recall: z.boolean(), model_kind: z.enum(["scripted", "remote"]),
  ceilings: TextMcpCeilingsSchema,
  caller_capability_profile: TextMcpCallerCapabilityProfileSchema.optional(),
  tool_catalog_view: TextMcpToolCatalogViewSchema.optional(),
  question_date: z.string().min(1).optional(),
  action_protocol: TextMcpActionProtocolSchema.optional(),
  recall_dispatch_defaults: TextMcpRecallDispatchDefaultsSchema.optional()
}).strict();
export type TextMcpConsumerInput = z.infer<typeof TextMcpConsumerInputSchema>;
export type TextMcpCeilings = z.infer<typeof TextMcpCeilingsSchema>;

export const TextMcpConsumerTerminalSchema = z.discriminatedUnion("outcome", [
  z.object({ outcome: z.literal("answered"), text: z.string() }).strict(),
  z.object({ outcome: z.literal("invalid_action"), reason: z.string().min(1) }).strict(),
  z.object({
    outcome: z.literal("host_policy_refusal"), tool: z.string().min(1), reason: z.string().min(1)
  }).strict(),
  z.object({ outcome: z.literal("input_ceiling") }).strict(),
  z.object({ outcome: z.literal("output_ceiling") }).strict(),
  z.object({ outcome: z.literal("model_turn_ceiling") }).strict(),
  z.object({ outcome: z.literal("tool_call_ceiling") }).strict(),
  z.object({
    outcome: z.literal("time_ceiling"),
    model_work: z.enum(["idle", "settled", "settled_late", "acked", "unsettled_unknown"])
  }).strict(),
  z.object({ outcome: z.literal("model_incomplete"), finishReason: z.string().min(1) }).strict(),
  z.object({ outcome: z.literal("model_unknown"), finishReason: z.string().nullable() }).strict(),
  z.object({
    outcome: z.literal("unresolved_delivery"),
    response_state: z.enum(["transport_error", "unknown", "invalid_response"])
  }).strict(),
  z.object({ outcome: z.literal("model_failure"), reason: z.string().min(1) }).strict(),
  z.object({ outcome: z.literal("not_run"), reason: z.string().min(1) }).strict()
]);
export type TextMcpConsumerTerminal = z.infer<typeof TextMcpConsumerTerminalSchema>;

export const TextMcpLiveSurfaceSchema = z.object({
  instructions_status: z.enum(["present", "absent"]),
  instructions: z.string().nullable(),
  version: z.unknown(),
  capabilities: z.unknown(),
  tools: z.array(z.unknown())
}).strict();
export type TextMcpLiveSurface = z.infer<typeof TextMcpLiveSurfaceSchema>;

export const TextMcpConsumerExecutionSchema = z.object({
  contract: z.literal(TEXT_MCP_CONSUMER_CONTRACT),
  consumer_kind: z.literal("text_mediated_mcp"),
  model_kind: z.literal("scripted"),
  claims: z.object({
    native_provider_tool_calling: z.boolean(),
    cli_host_equivalence: z.literal(false),
    answer_quality: z.literal("not_verified")
  }).strict(),
  paid_readiness: z.object({
    status: z.literal("blocked_without_separate_grant"),
    request_binding_owner: z.string().min(1),
    attempt_owner: z.string().min(1),
    static_grant_note: z.string().min(1),
    wall_ms_meaning: z.literal(TEXT_MCP_WALL_MS_MEANING),
    in_process_complete: z.literal("cannot_preempt")
  }).strict(),
  diagnostic_restriction: z.literal(TEXT_MCP_CONSUMER_DIAGNOSTIC_RESTRICTION),
  live_surface: TextMcpLiveSurfaceSchema.nullable(),
  consumer_model_calls: z.number().int().nonnegative(),
  mcp_dispatches: z.number().int().nonnegative(),
  host_setup: z.boolean(),
  model_work: z.object({
    status: z.enum(TEXT_MCP_MODEL_WORK_STATUSES),
    wall_ms_meaning: z.literal(TEXT_MCP_WALL_MS_MEANING)
  }).strict(),
  events: z.array(z.record(z.string(), z.unknown())),
  terminal: TextMcpConsumerTerminalSchema,
  original_snapshot_sha256: Digest,
  caller_capability_profile: TextMcpCallerCapabilityProfileSchema.optional(),
  tool_catalog_view: TextMcpToolCatalogViewSchema.optional(),
  action_protocol: TextMcpActionProtocolSchema.optional()
}).strict().refine(value => value.claims.native_provider_tool_calling === (value.action_protocol === "native_tools"), {
  path: ["claims", "native_provider_tool_calling"], message: "claim must match the selected action protocol"
});
export type TextMcpConsumerExecution = z.infer<typeof TextMcpConsumerExecutionSchema>;

export type TextMcpDecodedAction =
  | { readonly kind: "read"; readonly tool: TextMcpAllowedReadTool; readonly arguments: Record<string, unknown> }
  | { readonly kind: "answer"; readonly text: string }
  | { readonly kind: "invalid_action"; readonly reason: string }
  | { readonly kind: "host_policy_refusal"; readonly tool: string; readonly reason: string };

export type TextMcpEncodedRequest = Readonly<{ systemPrompt: string; userPrompt: string }>;
export type TextMcpModelRequest = Readonly<{
  systemPrompt: string;
  userPrompt: string;
  gatewayBody: Readonly<Record<string, unknown>>;
  messages?: readonly Record<string, unknown>[];
  responseFormat?: Readonly<Record<string, unknown>>;
  tools?: readonly Record<string, unknown>[];
  toolChoice?: "none";
  parallelToolCalls?: false;
  /** Turn abort. Cooperative ports may ack; uncooperative work is reported unsettled_unknown. */
  abortSignal?: AbortSignal;
}>;
export type TextMcpModelResult = Readonly<{
  text: string; finishReason: string | null;
  toolCalls?: unknown;
  messageContent?: string | null;
  refusal?: string | null;
}>;
export type TextMcpScriptedPort = Readonly<{
  complete(request: TextMcpModelRequest): TextMcpModelResult | Promise<TextMcpModelResult>;
}>;
export type TextMcpDispatch = Readonly<{
  tool: string;
  arguments: Record<string, unknown>;
  response_state: TextMcpResponseState;
  envelope: unknown;
}>;

export function isAllowedTextMcpReadTool(name: string): name is TextMcpAllowedReadTool {
  return (TEXT_MCP_ALLOWED_READ_TOOLS as readonly string[]).includes(name);
}
