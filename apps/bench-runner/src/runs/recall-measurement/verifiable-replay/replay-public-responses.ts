import { z } from "zod";
import { AlayaError, canonicalJson } from "@do-soul/alaya-protocol";
import {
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
  observed_at: z.string().min(1)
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

type SpanDraft = { readonly path: string; readonly text: string };

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return false;
  const proto: unknown = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function pushText(spans: SpanDraft[], path: string, value: unknown): void {
  if (typeof value === "string" && value.length > 0) spans.push({ path, text: value });
}

function extractRecallSpans(body: unknown): SpanDraft[] {
  if (!isPlainObject(body)) return [];
  const spans: SpanDraft[] = [];
  if (Array.isArray(body.results)) {
    body.results.forEach((row, index) => {
      if (!isPlainObject(row)) return;
      pushText(spans, `results[${index}].content_preview`, row.content_preview);
      if (typeof row.passage === "string") pushText(spans, `results[${index}].passage`, row.passage);
      else if (isPlainObject(row.passage)) {
        pushText(spans, `results[${index}].passage.text`, row.passage.text ?? row.passage.content);
      }
    });
  }
  if (Array.isArray(body.member_index)) {
    body.member_index.forEach((row, index) => {
      if (isPlainObject(row)) pushText(spans, `member_index[${index}].line`, row.line);
    });
  }
  return spans;
}

function extractOpenPointerSpans(body: unknown): SpanDraft[] {
  if (!isPlainObject(body)) return [];
  const spans: SpanDraft[] = [];
  if (isPlainObject(body.content)) {
    pushText(spans, "content.content", body.content.content);
    pushText(spans, "content.excerpt", body.content.excerpt);
    pushText(spans, "content.gist", body.content.gist);
  } else pushText(spans, "content", body.content);
  if (Array.isArray(body.adjacent_context)) {
    body.adjacent_context.forEach((row, index) => {
      if (isPlainObject(row)) pushText(spans, `adjacent_context[${index}].content`, row.content);
    });
  }
  return spans;
}

function toExposures(
  artifactId: string,
  drafts: readonly SpanDraft[],
  origin: PublicExposure["origin"]
): PublicExposure[] {
  return drafts.map((span) => ({
    artifact_id: artifactId,
    path: span.path,
    text: span.text,
    digest: sha256Utf8(span.text),
    origin
  }));
}

function failNotReplayable(message: string): never {
  throw new AlayaError(NOT_REPLAYABLE, message);
}

function replayOneArtifact(
  artifact: PublicResponseArtifact,
  mode: ExecutionMode
): { readonly exposures: PublicExposure[]; readonly receipt: ProvenanceReceipt } {
  const nativeDrafts = artifact.tool === "soul.recall"
    ? extractRecallSpans(artifact.body)
    : extractOpenPointerSpans(artifact.body);
  const publicBytesDigest = sha256Utf8(canonicalJson(nativeDrafts.map((span) => span.text)));
  if (artifact.declared_public_digest !== undefined && artifact.declared_public_digest !== publicBytesDigest) {
    failNotReplayable(`tampered public bytes for ${artifact.artifact_id}`);
  }
  const extras = artifact.extra_spans ?? [];
  if (mode === "native_public" && extras.length > 0) {
    failNotReplayable(`unmapped text is not public-response-replayable (${artifact.artifact_id})`);
  }
  const exposures = [
    ...toExposures(artifact.artifact_id, nativeDrafts, "public_response"),
    ...(mode === "diagnostic_fixture"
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

export function publicDeliveryBoundary(result: VerifiableReplayResult): string {
  return canonicalJson({
    exposures: result.exposures,
    reader_input: result.reader_input,
    provenance_receipts: result.provenance_receipts
  });
}

export function replayPublicResponses(raw: ReplayPublicResponsesInput): VerifiableReplayResult {
  const request = PublicReplayRequestSchema.parse(raw.request);
  const artifacts = z.array(PublicResponseArtifactSchema).parse(raw.response_artifacts);
  const manifest = VerifiableRunManifestSchema.parse(raw.manifest);
  const exposures: PublicExposure[] = [];
  const receipts: ProvenanceReceipt[] = [];
  for (const artifact of artifacts) {
    const replayed = replayOneArtifact(artifact, manifest.execution_mode);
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
