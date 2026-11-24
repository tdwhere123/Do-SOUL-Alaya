import { createHash } from "node:crypto";
import { join } from "node:path";
import { z } from "zod";
import { AlayaError, canonicalJson } from "@do-soul/alaya-protocol";
import type { CompileSeedExtractionConfig } from "../../compile-seed/compile-seed-types.js";
import { boundedArtifactEntryExists, readBoundedCanonicalUtf8Artifact } from "../../extraction/cache-audit/bounded-artifact-reader.js";
import { publishBytesExclusiveDurable, replaceBytesDurable } from "../../extraction/fill/manifest/durable-exclusive-publication.js";
import { ExtractionTransportProvenanceSchema } from "../../extraction/transport-route.js";
import { bindSemanticProviderRequest, semanticProviderRequestCacheKey } from "../../provider-request/request-binding.js";
import { TEXT_MCP_ACTION_RESPONSE_JSON_SCHEMA, TEXT_MCP_ACTION_SCHEMA_NAME, encodeTextMcpRequest, textMcpUtf8Bytes } from "./codec.js";
import {
  TextMcpCallerCapabilityProfileSchema, TextMcpJsonActionProtocolSchema, TextMcpLiveSurfaceSchema, TextMcpRecallDispatchDefaultsSchema,
  TextMcpToolCatalogViewSchema, type TextMcpLiveSurface
} from "./contract.js";
import { textMcpPromptOptions, type TextMcpPromptOptions } from "./caller-capability-profile.js";
import { strictActionSchema } from "./action-protocol.js";
import {
  TEXT_MCP_PROVIDER_SESSION_CONTRACT, check, type TextMcpProviderSessionGrant
} from "./session-authority.js";

const Digest = z.string().regex(/^[a-f0-9]{64}$/u);
const Admitted = z.object({
  turn: z.number().int().positive(),
  key: Digest,
  request_digest: Digest,
  kind: z.literal("task_consumer"),
  systemPrompt: z.string().min(1),
  userPrompt: z.string().min(1),
  responseJsonSchema: z.unknown(),
  inputByteUpper: z.number().int().positive(),
  transportProvenance: ExtractionTransportProvenanceSchema,
  transcript_digest: Digest
}).strict();
export type TextMcpProviderSessionLine = z.infer<typeof Admitted> & {
  readonly responseJsonSchema: object;
};

const Transcript = z.object({
  contract: z.literal("text-mcp-provider-session-transcript-v1"),
  live_surface: TextMcpLiveSurfaceSchema,
  query: z.string().min(1),
  host_setup: z.boolean(),
  events: z.array(z.record(z.string(), z.unknown())),
  caller_capability_profile: TextMcpCallerCapabilityProfileSchema.optional(),
  tool_catalog_view: TextMcpToolCatalogViewSchema.optional(),
  question_date: z.string().min(1).optional(),
  action_protocol: TextMcpJsonActionProtocolSchema.optional(),
  recall_dispatch_defaults: TextMcpRecallDispatchDefaultsSchema.optional()
}).strict();
export type TextMcpProviderSessionTranscript = z.infer<typeof Transcript>;

const transcriptPath = (root: string) => join(root, "session-transcript.json");
const admittedPath = (root: string, turn: number) => join(root, `admitted.${turn}.json`);

export function sessionTranscriptDigest(input: Readonly<{
  surface: TextMcpLiveSurface;
  query: string;
  events: readonly Record<string, unknown>[];
} & TextMcpPromptOptions>): string {
  return createHash("sha256").update(canonicalJson({
    surface: input.surface, query: input.query, events: input.events, ...textMcpPromptOptions(input)
  }), "utf8").digest("hex");
}

export function materializeTextMcpProviderSessionRequest(input: Readonly<{
  grant: TextMcpProviderSessionGrant;
  config: CompileSeedExtractionConfig;
  surface: TextMcpLiveSurface;
  query: string;
  events: readonly Record<string, unknown>[];
} & TextMcpPromptOptions>): Omit<TextMcpProviderSessionLine, "turn"> {
  const prompt = textMcpPromptOptions(input);
  check(prompt.action_protocol === input.grant.action_protocol, "session action protocol differs from its grant");
  const usedToolCalls = input.events.filter(event => event.kind === "host_setup" || event.kind === "mcp_call").length;
  const remainingToolCalls = Math.max(0, input.grant.limits.max_tool_calls - usedToolCalls);
  const encoded = encodeTextMcpRequest({
    surface: input.surface, query: input.query, events: input.events, ...prompt,
    ...(remainingToolCalls === 0 ? { remaining_tool_calls: 0 } : {})
  });
  if (textMcpUtf8Bytes(encoded) > input.grant.limits.max_input_bytes) {
    throw new AlayaError("CONFLICT", "session request exceeds granted input byte ceiling");
  }
  const responseJsonSchema = sessionActionSchema(input.grant);
  const request = Object.freeze({
    systemPrompt: encoded.systemPrompt, userPrompt: encoded.userPrompt,
    responseJsonSchema, maxOutputTokens: input.grant.limits.max_output_tokens
  });
  const bound = bindSemanticProviderRequest(input.config, request, TEXT_MCP_ACTION_SCHEMA_NAME);
  check(bound.inputByteUpper <= input.grant.limits.maximum_input_tokens_per_attempt,
    "session request exceeds granted input/window bounds");
  return Object.freeze({
    kind: "task_consumer" as const,
    systemPrompt: request.systemPrompt,
    userPrompt: request.userPrompt,
    responseJsonSchema,
    key: semanticProviderRequestCacheKey({
      identityPrefix: TEXT_MCP_PROVIDER_SESSION_CONTRACT, model: input.config.model,
      requestProfile: input.config.requestProfile, systemPrompt: request.systemPrompt, userPrompt: request.userPrompt,
      schema: request.responseJsonSchema, maxOutputTokens: request.maxOutputTokens,
      providerUrl: input.config.providerUrl, schemaName: TEXT_MCP_ACTION_SCHEMA_NAME
    }),
    request_digest: bound.requestDigest,
    inputByteUpper: bound.inputByteUpper,
    transportProvenance: bound.transportProvenance,
    transcript_digest: sessionTranscriptDigest({
      surface: input.surface, query: input.query, events: input.events, ...prompt
    })
  });
}

export function admitTextMcpProviderSessionRequest(root: string, grant: TextMcpProviderSessionGrant,
  turn: number, derived: Omit<TextMcpProviderSessionLine, "turn">): TextMcpProviderSessionLine {
  check(turn >= 1 && turn <= grant.limits.max_model_turns, "session turn exceeds granted model-turn ceiling");
  check(!grant.history.closed_keys.includes(derived.key), "known closed session request");
  const existing = readAdmittedSessionRequest(root, turn, grant);
  const line = Object.freeze({ ...derived, turn });
  if (existing !== undefined) {
    check(canonicalJson(existing) === canonicalJson(line), "session request drifted from its admitted transcript binding");
    return existing;
  }
  publishBytesExclusiveDurable({
    destination: admittedPath(root, turn),
    bytes: Buffer.from(JSON.stringify(line)),
    ownerIdentity: grant.lineage,
    temporaryDirectory: root
  });
  return line;
}

export function listAdmittedSessionRequests(root: string, grant: TextMcpProviderSessionGrant): TextMcpProviderSessionLine[] {
  const lines: TextMcpProviderSessionLine[] = [];
  for (let turn = 1; turn <= 16; turn += 1) {
    const line = readAdmittedSessionRequest(root, turn, grant);
    if (line === undefined) break;
    check(line.turn === turn, "admitted session request ordinal drift");
    lines.push(line);
  }
  return lines;
}

function readAdmittedSessionRequest(root: string, turn: number, grant: TextMcpProviderSessionGrant): TextMcpProviderSessionLine | undefined {
  const path = admittedPath(root, turn);
  if (!boundedArtifactEntryExists(path)) return undefined;
  const parsed = Admitted.parse(JSON.parse(readBoundedCanonicalUtf8Artifact({
    path, maxBytes: 8 * 1024 * 1024, label: "admitted provider session request"
  })));
  const responseJsonSchema = sessionActionSchema(grant);
  check(canonicalJson(parsed.responseJsonSchema) === canonicalJson(responseJsonSchema),
    "admitted session schema drifted");
  return Object.freeze({ ...parsed, responseJsonSchema });
}

function sessionActionSchema(grant: TextMcpProviderSessionGrant): object {
  return grant.action_protocol === "strict_json_schema"
    ? strictActionSchema(grant.caller_capability_profile) : TEXT_MCP_ACTION_RESPONSE_JSON_SCHEMA;
}

export function readSessionTranscript(root: string): TextMcpProviderSessionTranscript | undefined {
  const path = transcriptPath(root);
  if (!boundedArtifactEntryExists(path)) return undefined;
  return Transcript.parse(JSON.parse(readBoundedCanonicalUtf8Artifact({
    path, maxBytes: 8 * 1024 * 1024, label: "provider session transcript"
  })));
}

export function persistSessionTranscript(root: string, grant: TextMcpProviderSessionGrant,
  transcript: TextMcpProviderSessionTranscript): void {
  const parsed = Transcript.parse(structuredClone(transcript));
  const bytes = Buffer.from(JSON.stringify(parsed));
  const path = transcriptPath(root);
  if (!boundedArtifactEntryExists(path)) {
    publishBytesExclusiveDurable({
      destination: path, bytes, ownerIdentity: grant.lineage, temporaryDirectory: root
    });
    return;
  }
  const current = readSessionTranscript(root);
  if (current !== undefined && canonicalJson(current) === canonicalJson(parsed)) return;
  replaceBytesDurable({ destination: path, bytes, ownerIdentity: grant.lineage, temporaryDirectory: root });
}
