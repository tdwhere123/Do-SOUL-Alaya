import { SnapshotIdSchema, structuralStamp } from "@do-soul/alaya-protocol";
import { CoreError } from "../../shared/errors.js";
import { stableStringify } from "../../shared/stable-stringify.js";
import { digestRecallFieldIdentity } from "./field-identity.js";
import {
  createRecallFiniteFieldSeal,
  type RecallFiniteFieldChannelInput
} from "./finite-field-seal.js";

const RECALL_FINITE_FIELD_CHANNEL_CAPTURE_OPERATOR_ID =
  "recall_finite_field_channel_capture_v1";

const RECALL_RETRIEVAL_FIELD_CHANNEL_CATALOG_V1 = Object.freeze([
  "lexical_relaxed_exact",
  "lexical_relaxed_porter",
  "lexical_relaxed_trigram",
  "lexical_expanded_exact",
  "lexical_expanded_porter",
  "lexical_expanded_trigram",
  "lexical_anchor_exact",
  "lexical_anchor_porter",
  "lexical_anchor_trigram",
  "synthesis_fts",
  "evidence_fts_exact",
  "evidence_fts_porter",
  "evidence_fts_trigram",
  "object_embedding_pool",
  "object_embedding_workspace",
  "evidence_semantic",
  "session_event_index",
  "explicit_pointer"
] as const);

export type RecallRetrievalFieldChannelId =
  typeof RECALL_RETRIEVAL_FIELD_CHANNEL_CATALOG_V1[number];

type RetrievalFieldChannelInput = RecallFiniteFieldChannelInput & Readonly<{
  readonly channel_id: RecallRetrievalFieldChannelId;
}>;

export type RecallFiniteFieldChannelCapture = Readonly<{
  readonly schema_version: 1;
  readonly operator_id: typeof RECALL_FINITE_FIELD_CHANNEL_CAPTURE_OPERATOR_ID;
  readonly source_snapshot_digest: string;
  readonly channel: Readonly<RetrievalFieldChannelInput>;
  readonly capture_digest: string;
}>;

export function createRecallFiniteFieldChannelCapture(params: Readonly<{
  readonly source_snapshot_digest: string;
  readonly channel: Readonly<RetrievalFieldChannelInput>;
}>): RecallFiniteFieldChannelCapture {
  const body = buildCaptureBody(params);
  return Object.freeze({
    ...body,
    capture_digest: structuralStamp("rcap:v1", stableStringify(body))
  });
}

export function verifyRecallFiniteFieldChannelCapture(
  capture: RecallFiniteFieldChannelCapture
): void {
  if (capture.schema_version !== 1 ||
      capture.operator_id !== RECALL_FINITE_FIELD_CHANNEL_CAPTURE_OPERATOR_ID) {
    throw new CoreError("VALIDATION", "finite field channel capture operator mismatch");
  }
  const body = buildCaptureBody({
    source_snapshot_digest: capture.source_snapshot_digest,
    channel: capture.channel
  });
  let expected: string;
  if (capture.capture_digest.startsWith("sha256:")) {
    expected = digestRecallFieldIdentity(body);
  } else if (capture.capture_digest.startsWith("rcap:v1:")) {
    expected = structuralStamp("rcap:v1", stableStringify(body));
  } else {
    throw new CoreError("VALIDATION", "finite field channel capture digest mismatch");
  }
  if (expected !== capture.capture_digest) {
    throw new CoreError("VALIDATION", "finite field channel capture digest mismatch");
  }
}

function buildCaptureBody(params: Readonly<{
  readonly source_snapshot_digest: string;
  readonly channel: Readonly<RetrievalFieldChannelInput>;
}>) {
  assertSnapshotIdentity(params.source_snapshot_digest, "finite field source snapshot digest");
  assertCatalogChannel(params.channel.channel_id);
  const channel = validateAndFreezeChannel(params);
  return Object.freeze({
    schema_version: 1 as const,
    operator_id: RECALL_FINITE_FIELD_CHANNEL_CAPTURE_OPERATOR_ID,
    source_snapshot_digest: params.source_snapshot_digest,
    channel
  });
}

function validateAndFreezeChannel(params: Readonly<{
  readonly source_snapshot_digest: string;
  readonly channel: Readonly<RetrievalFieldChannelInput>;
}>): Readonly<RetrievalFieldChannelInput> {
  const validated = createRecallFiniteFieldSeal({
    upstream_snapshot_digest: params.source_snapshot_digest,
    channel_catalog: [params.channel.channel_id],
    channels: [params.channel]
  }).channels[0]!;
  return Object.freeze({
    channel_id: params.channel.channel_id,
    status: validated.status,
    depth: validated.depth,
    observations: validated.observations,
    unseen_upper_bound: validated.unseen_upper_bound
  });
}

function assertCatalogChannel(channelId: string): asserts channelId is
  RecallRetrievalFieldChannelId {
  if (!RECALL_RETRIEVAL_FIELD_CHANNEL_CATALOG_V1.includes(
    channelId as RecallRetrievalFieldChannelId
  )) {
    throw new CoreError("VALIDATION", "finite field capture channel is outside the retrieval catalog");
  }
}

function assertSnapshotIdentity(value: string, field: string): void {
  if (!SnapshotIdSchema.safeParse(value).success) throw new CoreError("VALIDATION", `${field} must be a valid snapshot identity`);
}
