import { z } from "zod";
import { AlayaError, canonicalJson } from "@do-soul/alaya-protocol";
import { extractPublicFrameSpans } from "./public-response-frames.js";
import {
  manifestIdentity,
  sha256Utf8,
  VerifiableRunManifestSchema,
  type ExecutionMode,
  type VerifiableRunManifest
} from "./verifiable-run-manifest.js";

export const NOT_REPLAYABLE = "NOT_REPLAYABLE";

const ExtraSpanSchema = z.object({
  path: z.string().min(1),
  text: z.string()
}).strict();

export const PublicResponseArtifactSchema = z.object({
  artifact_id: z.string().min(1),
  tool: z.enum(["soul.recall", "soul.open_pointer"]),
  response_view: z.enum(["ordinary", "passage"]),
  body: z.unknown(),
  declared_public_digest: z.string().regex(/^sha256:[0-9a-f]{64}$/u).optional(),
  extra_spans: z.array(ExtraSpanSchema).readonly().optional()
}).strict();

export const PublicReplayRequestSchema = z.object({
  query: z.string().min(1),
  observed_at: z.string().min(1),
  required_artifact_ids: z.array(z.string().min(1)).readonly().optional()
}).strict();

export type PublicResponseArtifact = z.infer<typeof PublicResponseArtifactSchema>;
export type PublicReplayRequest = z.infer<typeof PublicReplayRequestSchema>;

export type ReplayPublicResponsesInput = {
  readonly request: PublicReplayRequest;
  readonly response_artifacts: readonly PublicResponseArtifact[];
  readonly manifest: VerifiableRunManifest;
};

export type PublicExposure = {
  readonly artifact_id: string;
  readonly path: string;
  readonly text: string;
  readonly digest: `sha256:${string}`;
  readonly origin: "public_response" | "diagnostic_fixture";
  readonly start_byte: number;
  readonly end_byte: number;
  readonly source_disclosure?: unknown;
  readonly source_time?: unknown;
  readonly source_target?: unknown;
  readonly delivery_id?: string;
  readonly label?: string;
  readonly shared_qualifiers?: unknown;
};

export type ProvenanceReceipt = {
  readonly artifact_id: string;
  readonly tool: PublicResponseArtifact["tool"];
  readonly response_view: PublicResponseArtifact["response_view"];
  readonly public_bytes_digest: `sha256:${string}`;
  readonly span_count: number;
};

export type VerifiableReplayResult = {
  readonly status: "replayed";
  readonly exposures: readonly PublicExposure[];
  readonly reader_input: string;
  readonly provenance_receipts: readonly ProvenanceReceipt[];
  readonly ledger: {
    readonly execution_mode: ExecutionMode;
    readonly observed_at: string;
    readonly exposure_count: number;
    readonly reader_input_utf8_bytes: number;
    readonly diagnostic_span_count: number;
  };
};

function failNotReplayable(message: string): never {
  throw new AlayaError(NOT_REPLAYABLE, message);
}

export function publicFrameDigest(input: {
  readonly manifest: VerifiableRunManifest;
  readonly tool: PublicResponseArtifact["tool"];
  readonly response_view: PublicResponseArtifact["response_view"];
  readonly raw_body: unknown;
}): `sha256:${string}` {
  return sha256Utf8(canonicalJson({
    manifest_identity: manifestIdentity(input.manifest),
    tool: input.tool,
    response_view: input.response_view,
    raw_body: input.raw_body
  }));
}

function toExposures(
  artifactId: string,
  spans: readonly { path: string; text: string; start_byte?: number; end_byte?: number; source_disclosure?: unknown; source_time?: unknown; source_target?: unknown; delivery_id?: string; label?: string; shared_qualifiers?: unknown }[],
  origin: PublicExposure["origin"]
): PublicExposure[] {
  return spans.map((span) => ({
    artifact_id: artifactId,
    path: span.path,
    text: span.text,
    digest: sha256Utf8(span.text),
    origin,
    start_byte: span.start_byte ?? 0,
    end_byte: span.end_byte ?? Buffer.byteLength(span.text, "utf8"),
    ...(span.source_disclosure !== undefined ? { source_disclosure: span.source_disclosure } : {}),
    ...(span.source_time !== undefined ? { source_time: span.source_time } : {}),
    ...(span.source_target !== undefined ? { source_target: span.source_target } : {}),
    ...(span.delivery_id !== undefined ? { delivery_id: span.delivery_id } : {}),
    ...(span.label !== undefined ? { label: span.label } : {}),
    ...(span.shared_qualifiers !== undefined ? { shared_qualifiers: span.shared_qualifiers } : {})
  }));
}

function replayOneArtifact(
  artifact: PublicResponseArtifact,
  manifest: VerifiableRunManifest
): { readonly exposures: PublicExposure[]; readonly receipt: ProvenanceReceipt } {
  const rawBody = structuredClone(artifact.body);
  const publicBytesDigest = publicFrameDigest({
    manifest,
    tool: artifact.tool,
    response_view: artifact.response_view,
    raw_body: rawBody
  });
  if (artifact.declared_public_digest !== undefined && artifact.declared_public_digest !== publicBytesDigest) {
    failNotReplayable(`tampered public bytes for ${artifact.artifact_id}`);
  }
  const nativeDrafts = extractPublicFrameSpans({
    tool: artifact.tool,
    response_view: artifact.response_view,
    body: rawBody
  });
  const extras = artifact.extra_spans ?? [];
  if (manifest.execution_mode === "native_public" && extras.length > 0) {
    failNotReplayable(`unmapped text is not public-response-replayable (${artifact.artifact_id})`);
  }
  const exposures = [
    ...toExposures(artifact.artifact_id, nativeDrafts, "public_response"),
    ...(manifest.execution_mode === "diagnostic_fixture"
      ? toExposures(artifact.artifact_id, extras, "diagnostic_fixture")
      : [])
  ];
  return {
    exposures,
    receipt: {
      artifact_id: artifact.artifact_id,
      tool: artifact.tool,
      response_view: artifact.response_view,
      public_bytes_digest: publicBytesDigest,
      span_count: exposures.length
    }
  };
}

function assertRequiredArtifacts(
  required: readonly string[] | undefined,
  artifacts: readonly PublicResponseArtifact[]
): void {
  if (required === undefined) return;
  const present = new Set(artifacts.map((row) => row.artifact_id));
  for (const id of required) {
    if (!present.has(id)) failNotReplayable(`missing required response ${id}`);
  }
}

export function publicDeliveryBoundary(result: VerifiableReplayResult): string {
  return canonicalJson({
    exposures: result.exposures,
    reader_input: result.reader_input,
    provenance_receipts: result.provenance_receipts
  });
}

export function replayPublicResponses(raw: ReplayPublicResponsesInput): VerifiableReplayResult {
  const request = PublicReplayRequestSchema.parse(structuredClone(raw.request));
  const artifacts = z.array(PublicResponseArtifactSchema).parse(structuredClone(raw.response_artifacts));
  const manifest = VerifiableRunManifestSchema.parse(structuredClone(raw.manifest));
  assertRequiredArtifacts(request.required_artifact_ids, artifacts);
  const exposures: PublicExposure[] = [];
  const receipts: ProvenanceReceipt[] = [];
  for (const artifact of artifacts) {
    const replayed = replayOneArtifact(artifact, manifest);
    exposures.push(...replayed.exposures);
    receipts.push(replayed.receipt);
  }
  const delivered = manifest.execution_mode === "native_public"
    ? exposures.filter((row) => row.origin === "public_response")
    : exposures;
  const readerInput = canonicalJson(delivered.map((row) => ({ path: row.path, text: row.text })));
  return {
    status: "replayed",
    exposures: delivered,
    reader_input: readerInput,
    provenance_receipts: receipts,
    ledger: {
      execution_mode: manifest.execution_mode,
      observed_at: request.observed_at,
      exposure_count: delivered.length,
      reader_input_utf8_bytes: Buffer.byteLength(readerInput, "utf8"),
      diagnostic_span_count: delivered.filter((row) => row.origin === "diagnostic_fixture").length
    }
  };
}
