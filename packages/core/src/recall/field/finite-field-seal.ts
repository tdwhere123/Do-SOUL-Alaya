import { SnapshotIdSchema, structuralStamp, structuralStampHex } from "@do-soul/alaya-protocol";
import { CoreError } from "../../shared/errors.js";
import { stableStringify } from "../../shared/stable-stringify.js";
import { digestRecallFieldIdentity } from "./field-identity.js";

const RECALL_FINITE_FIELD_SEAL_OPERATOR_ID =
  "recall_finite_field_seal_v1";

const PREFIX_STAMPS = Symbol("finite_field_prefix_stamps");

type ObservationsWithPrefixStamps = readonly Readonly<RecallFiniteFieldObservation>[] & {
  readonly [PREFIX_STAMPS]?: readonly string[];
};

type RecallFiniteFieldChannelStatus =
  | "complete"
  | "truncated"
  | "unavailable"
  | "ineligible";

type RecallFiniteFieldObservation = Readonly<{
  readonly observation_id: string;
  readonly candidate_key: string;
  readonly rank: number;
}>;

export type RecallFiniteFieldChannelInput = Readonly<{
  readonly channel_id: string;
  readonly status: RecallFiniteFieldChannelStatus;
  readonly depth: number;
  readonly observations: readonly Readonly<RecallFiniteFieldObservation>[];
  readonly unseen_upper_bound: number | null;
}>;

type RecallFiniteFieldChannelReceipt = RecallFiniteFieldChannelInput & Readonly<{
  readonly channel_digest: string;
}>;

export type RecallFiniteFieldSeal = Readonly<{
  readonly schema_version: 1;
  readonly operator_id: typeof RECALL_FINITE_FIELD_SEAL_OPERATOR_ID;
  readonly upstream_snapshot_digest: string;
  readonly channel_catalog: readonly string[];
  readonly channels: readonly Readonly<RecallFiniteFieldChannelReceipt>[];
  readonly seal_digest: string;
}>;

export function createRecallFiniteFieldSeal(params: Readonly<{
  readonly upstream_snapshot_digest: string;
  readonly channel_catalog: readonly string[];
  readonly channels: readonly Readonly<RecallFiniteFieldChannelInput>[];
}>): RecallFiniteFieldSeal {
  const built = buildValidatedSealBody(params);
  return Object.freeze({
    ...built.body,
    seal_digest: structuralStamp("rseal:v1", stableStringify(built.body))
  });
}

function buildValidatedSealBody(params: Readonly<{
  readonly upstream_snapshot_digest: string;
  readonly channel_catalog: readonly string[];
  readonly channels: readonly Readonly<RecallFiniteFieldChannelInput>[];
}>, legacySha256 = false): Readonly<{
  readonly body: Readonly<{
    readonly schema_version: 1;
    readonly operator_id: typeof RECALL_FINITE_FIELD_SEAL_OPERATOR_ID;
    readonly upstream_snapshot_digest: string;
    readonly channel_catalog: readonly string[];
    readonly channels: readonly Readonly<RecallFiniteFieldChannelReceipt>[];
  }>;
}> {
  assertAllowedKeys(params, ["upstream_snapshot_digest", "channel_catalog", "channels"],
    ["upstream_snapshot_digest", "channel_catalog", "channels"],
    "finite field seal input");
  assertSnapshotIdentity(params.upstream_snapshot_digest, "upstream snapshot digest");
  const catalog = freezeUniqueIdentities(params.channel_catalog, "channel catalog");
  const inputs = indexChannels(params.channels, catalog);
  const channels = Object.freeze(catalog.map((channelId) =>
    materializeChannel(inputs.get(channelId)!, params.upstream_snapshot_digest, legacySha256)
  ));
  return {
    body: Object.freeze({
      schema_version: 1 as const,
      operator_id: RECALL_FINITE_FIELD_SEAL_OPERATOR_ID,
      upstream_snapshot_digest: params.upstream_snapshot_digest,
      channel_catalog: catalog,
      channels
    })
  };
}

export function verifyRecallFiniteFieldSeal(seal: RecallFiniteFieldSeal): void {
  assertAllowedKeys(seal, [
    "schema_version", "operator_id", "upstream_snapshot_digest", "channel_catalog",
    "channels", "seal_digest"
  ], [
    "schema_version", "operator_id", "upstream_snapshot_digest", "channel_catalog",
    "channels", "seal_digest"
  ], "finite field seal");
  seal.channels.forEach((channel) => assertAllowedKeys(channel, [
    "channel_id", "status", "depth", "observations", "unseen_upper_bound",
    "channel_digest"
  ], [
    "channel_id", "status", "depth", "observations", "unseen_upper_bound",
    "channel_digest"
  ], "finite field channel receipt"));
  if (seal.schema_version !== 1 ||
      seal.operator_id !== RECALL_FINITE_FIELD_SEAL_OPERATOR_ID) {
    throw new CoreError("VALIDATION", "finite field schema or operator mismatch");
  }
  if (seal.channels.length !== seal.channel_catalog.length ||
      seal.channels.some((channel, index) => channel.channel_id !== seal.channel_catalog[index])) {
    throw new CoreError("VALIDATION", "finite field channels must match channel_catalog order");
  }
  const useLegacySha256 = seal.seal_digest.startsWith("sha256:");
  if (!useLegacySha256 && !seal.seal_digest.startsWith("rseal:v1:")) {
    throw new CoreError("VALIDATION", "finite field digest mismatch");
  }
  const built = buildValidatedSealBody({
    upstream_snapshot_digest: seal.upstream_snapshot_digest,
    channel_catalog: seal.channel_catalog,
    channels: seal.channels.map(({ channel_digest: _digest, ...channel }) => channel)
  }, useLegacySha256);
  const expectedDigest = useLegacySha256
    ? digestRecallFieldIdentity(built.body)
    : structuralStamp("rseal:v1", stableStringify(built.body));
  if (expectedDigest !== seal.seal_digest ||
      built.body.channels.some((channel, index) =>
        channel.channel_digest !== seal.channels[index]?.channel_digest)) {
    throw new CoreError("VALIDATION", "finite field digest mismatch");
  }
}

export function assertRecallFiniteFieldRefinement(
  previous: RecallFiniteFieldSeal,
  next: RecallFiniteFieldSeal
): void {
  verifyRecallFiniteFieldSeal(previous);
  verifyRecallFiniteFieldSeal(next);
  if (previous.upstream_snapshot_digest !== next.upstream_snapshot_digest ||
      previous.channel_catalog.length !== next.channel_catalog.length ||
      previous.channel_catalog.some((channelId, index) => channelId !== next.channel_catalog[index])) {
    throw new CoreError("CONFLICT", "finite field refinement requires one catalog and upstream snapshot");
  }
  previous.channels.forEach((channel, index) =>
    assertChannelRefinement(channel, next.channels[index]!)
  );
}

function materializeChannel(
  input: Readonly<RecallFiniteFieldChannelInput>,
  upstreamSnapshotDigest: string,
  legacySha256 = false
): RecallFiniteFieldChannelReceipt {
  assertChannel(input);
  const frozenObservations = input.observations.map((observation) =>
    Object.freeze({ ...observation })
  );
  const stamps: string[] = [structuralStampHex("obs-pfx", "")];
  for (let i = 0; i < frozenObservations.length; i += 1) {
    const obs = frozenObservations[i]!;
    stamps.push(structuralStampHex("obs-pfx", JSON.stringify([
      stamps[i]!,
      obs.observation_id,
      obs.candidate_key,
      obs.rank
    ])));
  }
  Object.defineProperty(frozenObservations, PREFIX_STAMPS, {
    value: Object.freeze(stamps),
    enumerable: false,
    configurable: false,
    writable: false
  });
  const observations = Object.freeze(frozenObservations);
  const body = Object.freeze({ ...input, observations });
  const digestPayload = {
    upstream_snapshot_digest: upstreamSnapshotDigest,
    ...body
  };
  return Object.freeze({
    ...body,
    channel_digest: legacySha256
      ? digestRecallFieldIdentity(digestPayload)
      : structuralStamp("rseal:v1", stableStringify(digestPayload))
  });
}

function assertChannel(input: Readonly<RecallFiniteFieldChannelInput>): void {
  assertAllowedKeys(input, [
    "channel_id", "status", "depth", "observations", "unseen_upper_bound"
  ], ["channel_id", "status", "depth", "observations", "unseen_upper_bound"],
  "finite field channel");
  assertIdentity(input.channel_id, "channel id");
  if (!CHANNEL_STATUSES.has(input.status)) {
    throw new CoreError("VALIDATION", "finite field channel status is invalid");
  }
  if (!Number.isSafeInteger(input.depth) || input.depth < 0) {
    throw new CoreError("VALIDATION", "finite field channel depth must be a non-negative safe integer");
  }
  if ((input.status === "complete" || input.status === "truncated") &&
      !isUnit(input.unseen_upper_bound)) {
    throw new CoreError("VALIDATION", `${input.status} finite field channel requires an unseen bound`);
  }
  if ((input.status === "unavailable" || input.status === "ineligible") &&
      input.unseen_upper_bound !== null) {
    throw new CoreError("VALIDATION", `${input.status} finite field channel cannot claim an unseen bound`);
  }
  if (input.status === "complete" && input.unseen_upper_bound !== 0) {
    throw new CoreError("VALIDATION", "complete finite field channel requires a zero unseen upper bound");
  }
  if ((input.status === "unavailable" || input.status === "ineligible") &&
      (input.depth !== 0 || input.observations.length !== 0)) {
    throw new CoreError("VALIDATION", `${input.status} finite field channel cannot contain observations`);
  }
  assertObservations(input.observations, input.depth);
}

function assertObservations(
  observations: readonly Readonly<RecallFiniteFieldObservation>[],
  depth: number
): void {
  const identities = new Set<string>();
  let previousRank = 0;
  for (const observation of observations) {
    assertAllowedKeys(observation, ["observation_id", "candidate_key", "rank"],
      ["observation_id", "candidate_key", "rank"], "finite field observation");
    assertIdentity(observation.observation_id, "observation id");
    assertIdentity(observation.candidate_key, "candidate key");
    if (identities.has(observation.observation_id)) {
      throw new CoreError("VALIDATION", "finite field observation identities must be unique");
    }
    if (!Number.isSafeInteger(observation.rank) || observation.rank < previousRank ||
        observation.rank < 1 || observation.rank > depth) {
      throw new CoreError("VALIDATION", "finite field observation ranks must be ordered within depth");
    }
    identities.add(observation.observation_id);
    previousRank = observation.rank;
  }
}

function assertChannelRefinement(
  previous: Readonly<RecallFiniteFieldChannelReceipt>,
  next: Readonly<RecallFiniteFieldChannelReceipt>
): void {
  if (previous.channel_id !== next.channel_id) {
    throw new CoreError("CONFLICT", "finite field refinement channel order changed");
  }
  if (previous.status !== "truncated") {
    if (previous.channel_digest === next.channel_digest) return;
    const crossFormat =
      previous.channel_digest.startsWith("sha256:") !== next.channel_digest.startsWith("sha256:");
    if (crossFormat && sameVerifiedChannelContent(previous, next)) return;
    throw new CoreError("CONFLICT", "sealed finite field channel cannot change within one snapshot");
  }
  if (next.status !== "truncated" && next.status !== "complete") {
    throw new CoreError("CONFLICT", "truncated finite field channel may only remain truncated or complete");
  }
  if (next.depth < previous.depth ||
      (next.unseen_upper_bound !== null && previous.unseen_upper_bound !== null &&
        next.unseen_upper_bound > previous.unseen_upper_bound)) {
    throw new CoreError("CONFLICT", "finite field refinement widened depth or unseen bound");
  }
  const prevLen = previous.observations.length;
  if (next.observations.length < prevLen ||
      (next.depth === previous.depth && next.observations.length !== prevLen)) {
    throw new CoreError("CONFLICT", "finite field refinement must preserve the observation prefix");
  }
  if (prevLen === 0) return;
  const prevStamps = (previous.observations as ObservationsWithPrefixStamps)[PREFIX_STAMPS];
  const nextStamps = (next.observations as ObservationsWithPrefixStamps)[PREFIX_STAMPS];
  if (prevStamps !== undefined && nextStamps !== undefined) {
    if (prevStamps[prevLen] !== nextStamps[prevLen]) {
      throw new CoreError("CONFLICT", "finite field refinement must preserve the observation prefix");
    }
    return;
  }
  for (let i = 0; i < prevLen; i += 1) {
    const prevObs = previous.observations[i]!;
    const nextObs = next.observations[i]!;
    if (prevObs === nextObs) continue;
    if (prevObs.observation_id !== nextObs.observation_id ||
        prevObs.candidate_key !== nextObs.candidate_key ||
        prevObs.rank !== nextObs.rank) {
      throw new CoreError("CONFLICT", "finite field refinement must preserve the observation prefix");
    }
  }
}

function sameVerifiedChannelContent(
  left: Readonly<RecallFiniteFieldChannelReceipt>,
  right: Readonly<RecallFiniteFieldChannelReceipt>
): boolean {
  if (
    left.channel_id !== right.channel_id ||
    left.status !== right.status ||
    left.depth !== right.depth ||
    left.unseen_upper_bound !== right.unseen_upper_bound ||
    left.observations.length !== right.observations.length
  ) {
    return false;
  }
  for (let i = 0; i < left.observations.length; i += 1) {
    const lo = left.observations[i]!;
    const ro = right.observations[i]!;
    if (
      lo.observation_id !== ro.observation_id ||
      lo.candidate_key !== ro.candidate_key ||
      lo.rank !== ro.rank
    ) {
      return false;
    }
  }
  return true;
}

function indexChannels(
  channels: readonly Readonly<RecallFiniteFieldChannelInput>[],
  catalog: readonly string[]
): ReadonlyMap<string, Readonly<RecallFiniteFieldChannelInput>> {
  const byId = new Map<string, Readonly<RecallFiniteFieldChannelInput>>();
  for (const channel of channels) {
    if (byId.has(channel.channel_id)) throw new CoreError("VALIDATION", "finite field channel ids must be unique");
    byId.set(channel.channel_id, channel);
  }
  if (byId.size !== catalog.length || catalog.some((channelId) => !byId.has(channelId))) {
    throw new CoreError("VALIDATION", "finite field channels must exactly cover the channel catalog");
  }
  return byId;
}

function freezeUniqueIdentities(values: readonly string[], field: string): readonly string[] {
  const output = values.map((value) => {
    assertIdentity(value, field);
    return value;
  });
  if (new Set(output).size !== output.length) throw new CoreError("VALIDATION", `${field} must be unique`);
  return Object.freeze(output);
}

function assertIdentity(value: string, field: string): void {
  if (value.length === 0 || value.trim() !== value) {
    throw new CoreError("VALIDATION", `${field} must be a non-empty canonical identity`);
  }
}

function isUnit(value: number | null): value is number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 && value <= 1;
}

function assertSnapshotIdentity(value: string, field: string): void {
  if (!SnapshotIdSchema.safeParse(value).success) throw new CoreError("VALIDATION", `${field} must be a valid snapshot identity`);
}

function assertAllowedKeys(
  value: object,
  allowed: readonly string[],
  required: readonly string[],
  field: string
): void {
  const keys = Object.keys(value);
  if (keys.some((key) => !allowed.includes(key)) || required.some((key) =>
    !Object.prototype.hasOwnProperty.call(value, key))) {
    throw new CoreError("VALIDATION", `${field} has unknown or missing fields`);
  }
}

const CHANNEL_STATUSES: ReadonlySet<string> = new Set([
  "complete",
  "truncated",
  "unavailable",
  "ineligible"
]);
