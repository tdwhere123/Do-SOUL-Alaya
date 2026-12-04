import {
  HostSpanCatalogSchema,
  PublicIssuedSpanSchema,
  SourceExposureDescriptorSchema,
  canonicalJson,
  deepFreeze,
  type GroundedObservation,
  type HostSpanCatalog,
  type IssuedSpanEntry,
  type IssuedSpanKind,
  type PhysicalByteInterval,
  type PublicIssuedSpan,
  type SourceExposureDescriptor,
  type SourceSemanticResourceLedger,
  type TurnAttribution
} from "@do-soul/alaya-protocol";
import { assertSpanInContent, isUtf8Boundary } from "../../memory/evidence-create/source-span-views.js";
import { CoreError } from "../../shared/errors.js";
import { fieldContractSha256 } from "../../shared/field-hash.js";
import { RecallEnvelopeFraming } from "../runtime/recall-envelope-framing.js";
import { versionedPinKey } from "./physical-interval-coverage.js";
import { emitStructuralSpans, maxStructuralSentenceUnits, trimCodeUnitRange } from "./structural-span-segmentation.js";

const KIND_PRIORITY: Record<IssuedSpanKind, number> = { exposure: 0, line: 1, sentence: 2, clause: 3 };
const PINNED_PUBLIC_SPAN_ID_RE = /^sp_([0-9a-f]{16})_S[1-9]\d*$/u;
const verifiedCatalogs = new WeakSet<HostSpanCatalog>();
const validatedPublicSpanRows = new WeakMap<readonly PublicIssuedSpan[], SourceSemanticResourceLedger>();

export type SpanCatalogOptions = Readonly<{
  requested_subspans?: readonly Readonly<{ rel_start: number; rel_end: number; kind?: IssuedSpanKind }>[];
  pin_span_ids?: boolean;
  requested_span_ids?: ReadonlySet<string>;
}>;

/** Computes the 16-hex slice pin binding a public span handle to its exact workspace, root, version, digest, and byte slice. */
export function computeExposureSlicePin(
  exposure: Pick<SourceExposureDescriptor, "workspace_id" | "root_id" | "source_version" | "content_digest" | "start_byte" | "end_byte">
): string {
  return fieldContractSha256(canonicalJson(exposureSlicePinInput(exposure))).slice(0, 16);
}

function exposureSlicePinInput(
  exposure: Parameters<typeof computeExposureSlicePin>[0]
): readonly (string | number)[] {
  return ["public-slice-v1", exposure.workspace_id, exposure.root_id, exposure.source_version, exposure.content_digest, exposure.start_byte, exposure.end_byte];
}

/** Extracts the 16-hex slice pin from a server-issued public `span_id`, or `undefined` if unpinned/malformed. */
export function parsePinnedPublicSpanPin(spanId: string): string | undefined {
  return PINNED_PUBLIC_SPAN_ID_RE.exec(spanId)?.[1];
}

/** Resolves a label-addressed fragment against versioned intervals already known to the caller. */
export function resolveIssuedPublicSliceSource(
  fragment: Readonly<{ start_byte: number; end_byte: number; text: string; issued_spans?: unknown }>,
  knownIntervals: readonly PhysicalByteInterval[],
  defaultWorkspaceId?: string
): Pick<SourceExposureDescriptor, "workspace_id" | "root_id" | "source_version" | "content_digest"> | undefined {
  const { start_byte, end_byte, text, issued_spans } = fragment;
  if (!Array.isArray(issued_spans) || !Number.isSafeInteger(start_byte) || start_byte < 0 ||
    !Number.isSafeInteger(end_byte) || end_byte <= start_byte || Buffer.byteLength(text) !== end_byte - start_byte) return undefined;
  const exposures = issued_spans.filter((entry) => entry?.kind === "exposure");
  if (exposures.length !== 1) return undefined;
  const parsed = PublicIssuedSpanSchema.safeParse(exposures[0]);
  if (!parsed.success) return undefined;
  const span = parsed.data;
  if (span.rel_start !== 0 || span.rel_end !== end_byte - start_byte || span.abs_start !== start_byte ||
    span.abs_end !== end_byte || span.text !== text) return undefined;
  const slicePin = parsePinnedPublicSpanPin(span.span_id);
  if (slicePin === undefined) return undefined;

  let match: ReturnType<typeof resolveIssuedPublicSliceSource>;
  for (const { workspace_id = defaultWorkspaceId, root_id, source_version, content_digest, start_byte: from, end_byte: to } of knownIntervals) {
    if (workspace_id === undefined || from >= to || from >= end_byte || to <= start_byte) continue;
    const candidate = { workspace_id, root_id, source_version, content_digest };
    if (computeExposureSlicePin({ ...candidate, start_byte, end_byte }) !== slicePin) continue;
    if (match !== undefined && versionedPinKey(match) !== versionedPinKey(candidate)) return undefined;
    match = candidate;
  }
  return match;
}

/** Deterministically issues host-grounded UTF-8 span IDs inside an authorized versioned exposure. */
export function issueHostSpanCatalog(
  exposureInput: SourceExposureDescriptor,
  options?: SpanCatalogOptions,
  meter?: SourceSemanticResourceLedger
): HostSpanCatalog {
  if (options?.requested_span_ids === undefined || meter === undefined) return buildHostSpanCatalog(exposureInput, options, meter);
  const before = meter.bytes;
  try { return buildHostSpanCatalog(exposureInput, options, meter); }
  catch (error) { meter.bytes = before; throw error; }
}

function buildHostSpanCatalog(
  exposureInput: SourceExposureDescriptor, options?: SpanCatalogOptions, meter?: SourceSemanticResourceLedger
): HostSpanCatalog {
  meter?.retain(exposureInput, "host span catalog exposure");
  const available = meter?.bytes;
  const textUnits = typeof exposureInput?.text === "string" ? exposureInput.text.length : 0;
  const maxUtf8Bytes = 3 * textUnits;
  meter?.charge(1 + RecallEnvelopeFraming.workForBytes(maxUtf8Bytes), 128 + maxUtf8Bytes, "host span exposure validation");
  let exposure: SourceExposureDescriptor;
  try { exposure = SourceExposureDescriptorSchema.parse(exposureInput); }
  finally { if (meter !== undefined) meter.bytes = available!; }
  const spans = options?.requested_span_ids === undefined
    ? materializeHostSpans(exposure, options, meter)
    : materializeReferencedSpans(exposure, options, options.requested_span_ids, meter);
  const validated = deepFreeze({ exposure, spans: HostSpanCatalogSchema.shape.spans.parse(spans) });
  verifiedCatalogs.add(validated);
  return validated;
}

type SpanRange = Readonly<{ relStart: number; relEnd: number; kind: IssuedSpanKind }>;

function materializeHostSpans(exposure: SourceExposureDescriptor, options?: SpanCatalogOptions, meter?: SourceSemanticResourceLedger) {
  const bytes = Buffer.from(exposure.text, "utf8");
  const ranges = spanRanges(exposure.text, bytes.length, options);
  const prefix = options?.pin_span_ids === true ? `sp_${computeExposureSlicePin(exposure)}_S` : "S";
  const spans = ranges.map((range, index) => hostSpan(range, index, exposure, bytes, prefix));
  meter?.retain(spans, "host span catalog entries");
  return spans;
}

function hostSpan({ relStart, relEnd, kind }: SpanRange, index: number, exposure: SourceExposureDescriptor,
  bytes: Buffer, prefix: string): IssuedSpanEntry {
  return {
    ...materializeSpan(relStart, relEnd, kind, index, exposure, bytes, prefix),
    workspace_id: exposure.workspace_id, root_id: exposure.root_id, source_version: exposure.source_version,
    content_digest: exposure.content_digest
  };
}

function materializeReferencedSpans(exposure: SourceExposureDescriptor, options: SpanCatalogOptions,
  requested: ReadonlySet<string>, meter?: SourceSemanticResourceLedger): IssuedSpanEntry[] {
  const before = meter?.bytes;
  let retained = 0;
  try {
    const byteLength = exposure.end_byte - exposure.start_byte;
    meter?.charge(RecallEnvelopeFraming.workForBytes(exposure.text.length), 0, "issued span sentence sizing");
    const scanScratch = meter === undefined ? 0 : 256 + maxStructuralSentenceUnits(exposure.text) * 4;
    meter?.charge(1 + RecallEnvelopeFraming.workForBytes(exposure.text.length * 4), scanScratch, "issued span range planning");
    const ranges = spanRanges(exposure.text, byteLength, options, meter);
    // The range map and sentence scratch have been discarded. Only sorted ranges survive.
    if (meter !== undefined) meter.bytes = before! - 24 - ranges.length * 56;
    const pinBytes = meter === undefined || options.pin_span_ids !== true ? 0
      : new RecallEnvelopeFraming(meter).measure(exposureSlicePinInput(exposure));
    meter?.charge(1 + ranges.length + RecallEnvelopeFraming.workForBytes(byteLength + pinBytes),
      344 + Math.max(pinBytes * 2, byteLength), "referenced span materialization");
    const prefix = options.pin_span_ids === true ? `sp_${computeExposureSlicePin(exposure)}_S` : "S";
    const bytes = Buffer.from(exposure.text, "utf8");
    const spans: IssuedSpanEntry[] = [];
    const afterScratch = meter?.bytes;
    for (const [index, range] of ranges.entries()) {
      if (!requested.has(`${prefix}${index + 1}`)) continue;
      const entry = hostSpan(range, index, exposure, bytes, prefix);
      meter?.retain(entry, "referenced host span entry");
      spans.push(entry);
    }
    meter?.charge(1, 64 + spans.length * 8, "referenced host span array");
    // Charge entries while scratch is live, then keep just the result rows on the ledger.
    retained = meter === undefined ? 0 : afterScratch! - meter.bytes;
    return spans;
  } finally { if (meter !== undefined) meter.bytes = before! - retained; }
}

function materializeSpan(relStart: number, relEnd: number, kind: IssuedSpanKind, index: number,
  exposure: SourceExposureDescriptor, bytes: Buffer, prefix: string): PublicIssuedSpan {
  if (!isUtf8Boundary(bytes, relStart) || !isUtf8Boundary(bytes, relEnd)) {
    throw new CoreError("VALIDATION", `sub-span [${relStart}, ${relEnd}) does not align to UTF-8 boundaries`);
  }
  return {
    span_id: `${prefix}${index + 1}`, rel_start: relStart, rel_end: relEnd,
    abs_start: exposure.start_byte + relStart, abs_end: exposure.start_byte + relEnd, kind,
    text: relStart === 0 && relEnd === bytes.length ? exposure.text : bytes.subarray(relStart, relEnd).toString("utf8")
  };
}

function spanRanges(text: string, byteLength: number, options?: SpanCatalogOptions, meter?: SourceSemanticResourceLedger) {
  const byRange = new Map<number | string, SpanRange>();
  const stride = byteLength + 1;
  const numericKeys = Number.isSafeInteger(stride * stride);

  const addByteRange = (relStart: number, relEnd: number, kind: IssuedSpanKind): void => {
    if (relEnd <= relStart || relStart < 0 || relEnd > byteLength) return;

    const key = numericKeys ? relStart * stride + relEnd : `${relStart}:${relEnd}`;
    const existing = byRange.get(key);
    if (existing !== undefined && KIND_PRIORITY[existing.kind] <= KIND_PRIORITY[kind]) return;
    meter?.charge(1, 96 + (typeof key === "string" ? key.length * 2 : 0), "issued span range and key");
    byRange.set(key, { relStart, relEnd, kind });
  };

  const addCodeUnitRange = (startUnit: number, endUnit: number, kind: IssuedSpanKind): void => {
    meter?.charge(RecallEnvelopeFraming.workForBytes(endUnit - startUnit), 0, "issued span trimming");
    const trimmed = trimCodeUnitRange(text, startUnit, endUnit);
    if (trimmed === null) return;
    meter?.charge(RecallEnvelopeFraming.workForBytes(trimmed.start + trimmed.end), 0, "issued span UTF-8 offsets");
    addByteRange(
      Buffer.byteLength(text.slice(0, trimmed.start), "utf8"),
      Buffer.byteLength(text.slice(0, trimmed.end), "utf8"),
      kind
    );
  };

  addByteRange(0, byteLength, "exposure");
  emitStructuralSpans(text, addCodeUnitRange);
  for (const custom of options?.requested_subspans ?? []) {
    const checked = assertSpanInContent(text, { start_offset: custom.rel_start, end_offset: custom.rel_end, purpose: "proposed_subspan" });
    addByteRange(checked.start_offset, checked.end_offset, custom.kind ?? "clause");
  }
  meter?.charge(byRange.size * Math.ceil(Math.log2(Math.max(2, byRange.size))), 0, "issued span ordering");
  return [...byRange.values()].sort((left, right) => left.relStart - right.relStart || left.relEnd - right.relEnd);
}

/** Issues host-grounded public span handles for a delivered UTF-8 slice via issueHostSpanCatalog. */
export function issuePublicSpansForSlice(
  input: Readonly<{ workspaceId: string; rootId: string; sourceVersion: string; contentDigest: string; startByte: number; endByte: number; text: string }>,
  meter?: SourceSemanticResourceLedger
): readonly PublicIssuedSpan[] {
  const exposure = {
    workspace_id: input.workspaceId, root_id: input.rootId, source_version: input.sourceVersion,
    content_digest: input.contentDigest, start_byte: input.startByte, end_byte: input.endByte, text: input.text
  };
  meter?.charge(1 + RecallEnvelopeFraming.workForBytes(input.text.length), 0, "issued span UTF-8 length");
  const byteLength = Buffer.byteLength(input.text, "utf8");
  const before = meter?.bytes;
  let retained = 0;
  try {
    meter?.charge(RecallEnvelopeFraming.workForBytes(input.text.length), 0, "issued span sentence sizing");
    const scanScratch = meter === undefined ? 0 : 256 + maxStructuralSentenceUnits(input.text) * 4;
    meter?.charge(1 + RecallEnvelopeFraming.workForBytes(input.text.length * 4), scanScratch, "issued span range planning");
    const ranges: Array<SpanRange | undefined> = spanRanges(input.text, byteLength, undefined, meter);
    // Only sorted range references survive planning. The result rows are built
    // directly so no host-only catalog overlaps the published spans.
    if (meter !== undefined) meter.bytes = before! - 24 - ranges.length * 56;
    const idBytes = 42 + String(ranges.length).length * 2;
    const rowBytes = (start: number, end: number) => 80 + idBytes + (start === 0 && end === byteLength ? 0 : 2 * (end - start));
    let eventualRows = 0;
    for (const range of ranges) eventualRows += rowBytes(range!.relStart, range!.relEnd);
    const pinBytes = meter === undefined ? 0 : new RecallEnvelopeFraming(meter).measure(exposureSlicePinInput(exposure));
    // The sorted array loses each range frame before its corresponding public
    // row is built. Every row weighs more than its range, so the last row
    // gives the peak. The pin hash ends before the source buffer is made.
    const common = 344;
    const sweep = eventualRows - ranges.length * 48 + byteLength;
    const scratch = common + Math.max(pinBytes * 2, sweep);
    const work = 1 + 2 * ranges.length + RecallEnvelopeFraming.workForBytes(byteLength + pinBytes + eventualRows);
    meter?.charge(work, scratch, "issued span public rows");
    const validated = SourceExposureDescriptorSchema.parse(exposure);
    const prefix = `sp_${computeExposureSlicePin(validated)}_S`;
    const bytes = Buffer.from(validated.text, "utf8");
    const spans: PublicIssuedSpan[] = [];
    for (let offset = 0; offset < ranges.length; offset++) {
      const { relStart, relEnd, kind } = ranges[offset]!;
      ranges[offset] = undefined;
      spans.push(Object.freeze(PublicIssuedSpanSchema.parse(materializeSpan(relStart, relEnd, kind, offset, validated, bytes, prefix))));
    }
    const published = Object.freeze(spans);
    retained = 24 + eventualRows;
    if (meter !== undefined) validatedPublicSpanRows.set(published, meter);
    return published;
  } finally { if (meter !== undefined) meter.bytes = before! - retained; }
}

/** A published fragment can share the immutable rows parsed by this issuer. */
export function ownsValidatedPublicSpans(rows: readonly PublicIssuedSpan[], meter: SourceSemanticResourceLedger): boolean {
  return validatedPublicSpanRows.get(rows) === meter;
}

/** Finds an issued span in a host catalog matching exact text (or throws if absent). */
export function requireHostSpan(catalog: HostSpanCatalog, exactText: string): IssuedSpanEntry {
  const match = catalog.spans.find((span) => span.text === exactText);
  if (match === undefined) throw new CoreError("NOT_FOUND", `host span not issued for exact text: ${JSON.stringify(exactText)}`);
  return match;
}

/** Verifies every span in a HostSpanCatalog binds verbatim to its exposure's bytes and version/digest pins. */
export function verifyCatalogBoundToExposure(catalogInput: HostSpanCatalog): HostSpanCatalog {
  if (verifiedCatalogs.has(catalogInput)) return catalogInput;
  const parsed = HostSpanCatalogSchema.safeParse(catalogInput);
  if (!parsed.success) throw new CoreError("VALIDATION", `invalid host span catalog: ${parsed.error.message}`);
  const catalog = parsed.data;
  const { exposure } = catalog;
  const exposureBytes = Buffer.from(exposure.text, "utf8");
  const seenSpanIds = new Set<string>();
  for (const span of catalog.spans) {
    if (seenSpanIds.has(span.span_id)) throw new CoreError("VALIDATION", `duplicate catalog span_id ${span.span_id}`);
    seenSpanIds.add(span.span_id);
    if (span.root_id !== exposure.root_id || span.source_version !== exposure.source_version || span.content_digest !== exposure.content_digest ||
        (span.workspace_id !== undefined && span.workspace_id !== exposure.workspace_id)) {
      throw new CoreError("VALIDATION", `catalog span ${span.span_id} pin mismatch against exposure`);
    }
    if (span.rel_start < 0 || span.rel_end <= span.rel_start || span.rel_end > exposureBytes.length ||
        span.abs_start !== exposure.start_byte + span.rel_start || span.abs_end !== exposure.start_byte + span.rel_end) {
      throw new CoreError("VALIDATION", `catalog span ${span.span_id} offsets outside exposure bounds`);
    }
    if (!isUtf8Boundary(exposureBytes, span.rel_start) || !isUtf8Boundary(exposureBytes, span.rel_end)) {
      throw new CoreError("VALIDATION", `catalog span ${span.span_id} does not align to UTF-8 boundaries`);
    }
    if (span.text !== exposureBytes.subarray(span.rel_start, span.rel_end).toString("utf8")) {
      throw new CoreError("VALIDATION", `catalog span ${span.span_id} text does not match exposure bytes`);
    }
  }
  const frozen = deepFreeze(catalog);
  verifiedCatalogs.add(frozen);
  return frozen;
}

export type GroundedEdgeSpanInput = Readonly<{
  edge_id: string; left_observation_id: string; right_observation_id: string;
  supporting_span_ids?: readonly string[]; supporting_spans?: readonly IssuedSpanEntry[];
}>;

export type VerifiedEdgeCatalogIndex = Readonly<{
  readonly verifiedByPin: ReadonlyMap<string, readonly HostSpanCatalog[]>;
  readonly endpointSpansByPin: ReadonlyMap<string, ReadonlyMap<string, readonly IssuedSpanEntry[]>>;
  readonly allSpansById: ReadonlyMap<string, readonly IssuedSpanEntry[]>;
  readonly exactSpansByJson: ReadonlyMap<string, IssuedSpanEntry>;
  readonly obsMap: ReadonlyMap<string, GroundedObservation>;
}>;

export type EdgeAdmissionOptions = Readonly<{
  readonly meter?: SourceSemanticResourceLedger;
  readonly catalogIndex?: VerifiedEdgeCatalogIndex;
}>;

/** Builds and meters a reusable verified span index across observations and HostSpanCatalogs once per batch. */
export function prepareVerifiedEdgeCatalogIndex(
  observations: readonly GroundedObservation[], catalogs: readonly HostSpanCatalog[], meter?: SourceSemanticResourceLedger
): VerifiedEdgeCatalogIndex {
  const obsMap = new Map(observations.map((o) => [o.observation_id, o]));
  meter?.charge(1 + observations.length, 64 + observations.length * 32, "edge observation map");
  const verifiedByPin = new Map<string, HostSpanCatalog[]>();
  const endpointSpansByPin = new Map<string, Map<string, IssuedSpanEntry[]>>();
  const allSpansById = new Map<string, IssuedSpanEntry[]>();
  const exactSpansByJson = new Map<string, IssuedSpanEntry>();
  for (const cat of catalogs) {
    const v = verifyCatalogBoundToExposure(cat);
    meter?.charge(1 + v.spans.length, 64 + v.spans.length * 64, "edge span catalog index");
    const key = canonicalJson([v.exposure.workspace_id, v.exposure.root_id, v.exposure.source_version, v.exposure.content_digest]);
    (verifiedByPin.get(key) ?? (verifiedByPin.set(key, []), verifiedByPin.get(key)!)).push(v);
    let pinMap = endpointSpansByPin.get(key);
    if (pinMap === undefined) { pinMap = new Map(); endpointSpansByPin.set(key, pinMap); }
    for (const s of v.spans) {
      (pinMap.get(s.span_id) ?? (pinMap.set(s.span_id, []), pinMap.get(s.span_id)!)).push(s);
      (allSpansById.get(s.span_id) ?? (allSpansById.set(s.span_id, []), allSpansById.get(s.span_id)!)).push(s);
      exactSpansByJson.set(canonicalJson(s), s);
      if (s.workspace_id !== undefined) exactSpansByJson.set(canonicalJson({ ...s, workspace_id: undefined }), s);
    }
  }
  return { verifiedByPin, endpointSpansByPin, allSpansById, exactSpansByJson, obsMap };
}

/** Verifies edge endpoints, catalog bindings (merging multi-fragment catalogs per pin), and supporting spans. */
export function resolveVerifiedEdgeSpans(
  input: GroundedEdgeSpanInput, observations: readonly GroundedObservation[],
  catalogs: readonly HostSpanCatalog[], options?: EdgeAdmissionOptions
): readonly IssuedSpanEntry[] {
  if (input.left_observation_id === input.right_observation_id) {
    throw new CoreError("VALIDATION", `edge ${input.edge_id} cannot connect an observation to itself`);
  }
  const idx = options?.catalogIndex ?? prepareVerifiedEdgeCatalogIndex(observations, catalogs, options?.meter);
  const effectiveSupportCount = input.supporting_spans !== undefined && input.supporting_spans.length > 0
    ? input.supporting_spans.length
    : input.supporting_span_ids !== undefined && input.supporting_span_ids.length > 0
      ? input.supporting_span_ids.length
      : 2;
  options?.meter?.charge(1 + effectiveSupportCount, 256, "grounded edge admission");
  const left = idx.obsMap.get(input.left_observation_id), right = idx.obsMap.get(input.right_observation_id);
  if (left === undefined || right === undefined) {
    throw new CoreError("NOT_FOUND", `edge endpoints (${input.left_observation_id}, ${input.right_observation_id}) must exist`);
  }
  if (input.supporting_spans !== undefined && input.supporting_spans.length > 0) {
    return dedupeVerifiedSpans(input.supporting_spans.map((span) => verifySpanInIndex(span, idx)));
  }
  if (input.supporting_span_ids === undefined || input.supporting_span_ids.length === 0) {
    return dedupeVerifiedSpans([verifySpanInIndex(left.mention_span, idx, left.workspace_id), verifySpanInIndex(right.mention_span, idx, right.workspace_id)]);
  }
  const leftKey = canonicalJson([left.workspace_id, left.root_id, left.source_version, left.content_digest]);
  const rightKey = canonicalJson([right.workspace_id, right.root_id, right.source_version, right.content_digest]);
  return dedupeVerifiedSpans(input.supporting_span_ids.map((id) => {
    const endpointMatches = [
      ...(idx.endpointSpansByPin.get(leftKey)?.get(id) ?? []),
      ...(leftKey === rightKey ? [] : (idx.endpointSpansByPin.get(rightKey)?.get(id) ?? []))
    ];
    const matches = endpointMatches.length > 0 ? endpointMatches : (idx.allSpansById.get(id) ?? []);
    if (matches.length === 0) throw new CoreError("NOT_FOUND", `supporting span_id ${id} not found in verified catalogs`);
    options?.meter?.charge(matches.length, 0, "edge span candidate check");
    const distinct = new Set(matches.map((m) => canonicalJson([m.workspace_id, m.root_id, m.source_version, m.content_digest, m.abs_start, m.abs_end, m.text])));
    if (distinct.size > 1) throw new CoreError("VALIDATION", `ambiguous or conflicting supporting span_id ${id}; pass verified supporting_spans`);
    return matches[0]!;
  }));
}

function dedupeVerifiedSpans(spans: readonly IssuedSpanEntry[]): readonly IssuedSpanEntry[] {
  const seen = new Set<string>(), out: IssuedSpanEntry[] = [];
  for (const span of spans) {
    const key = canonicalJson(span);
    if (!seen.has(key)) { seen.add(key); out.push(span); }
  }
  return out;
}

function verifySpanInIndex(span: IssuedSpanEntry, idx: VerifiedEdgeCatalogIndex, fallbackWorkspaceId?: string): IssuedSpanEntry {
  const normalized = span.workspace_id === undefined && fallbackWorkspaceId !== undefined
    ? { ...span, workspace_id: fallbackWorkspaceId }
    : span;
  const found = idx.exactSpansByJson.get(canonicalJson(normalized)) ?? idx.exactSpansByJson.get(canonicalJson(span));
  if (found !== undefined) return found;
  throw new CoreError("VALIDATION", `supporting span ${span.span_id} (${span.root_id}@${span.source_version}) is not verified in supplied HostSpanCatalogs`);
}

// Leave the separator unconsumed so consecutive headers share a newline.
const ROLE_TURN_HEADER_RE = /(?:^|\r?\n)(User|Assistant|System):[^\S\r\n]*(?:([^:\r\n]{1,32}):(?=\s))?/gu;
const NON_NAMED_SPEAKER_RE = /^(?:user|assistant|system|http|https)$/iu;
const BARE_DIALOGUE_TURN_RE = /(?:^|\r?\n)([\p{Lu}][\p{L}\p{M}'’-]{0,24}(?:[^\S\r\n]+[\p{Lu}][\p{L}\p{M}'’-]{0,24})?):(?=\s)/gu;
const STRUCTURAL_LABEL_RE = /^(?:User|Assistant|System|Note|Summary|Example|Step|Day|Week|Month|Date|Time|Question|Answer|Context|Memory|Title|Topic|Location|Source|Status|Result|Output|Input|http|https)$/iu;

function roleTurnAttribution(match: RegExpMatchArray) {
  const host_role = match[1]!.toLowerCase() as "user" | "assistant" | "system";
  const name = match[2]?.trim();
  const named = name !== undefined && name.length >= 1 && name.length <= 32 &&
    /\p{L}/u.test(name) && !NON_NAMED_SPEAKER_RE.test(name);
  return { speaker: named ? name : host_role, host_role };
}

function bareTurnSpeaker(match: RegExpMatchArray): string | undefined {
  const candidate = match[1]!.trim();
  return STRUCTURAL_LABEL_RE.test(candidate) ? undefined : candidate;
}

/** Removes transcript speaker headers before lexical evidence matching. */
export function stripTurnSpeakerHeaders(text: string): string {
  // Present a fragment ending at a header colon as a complete line to the shared patterns.
  return `${text.replace(/\r\n|\r|\n/gu, "\n")}\n`.replace(ROLE_TURN_HEADER_RE, "\n")
    .replace(BARE_DIALOGUE_TURN_RE, (header, name: string) => STRUCTURAL_LABEL_RE.test(name) ? header : "\n").trimEnd();
}

/** Projects a named speaker when the delivered source starts with a turn header and every recognized turn agrees. */
export function resolveDeliveredFragmentAttribution(
  text: string, startByte: number, meter?: SourceSemanticResourceLedger
): Readonly<{ speaker: string; recorded_role?: "user" | "assistant" | "system" }> | undefined {
  if (startByte !== 0) return undefined;
  meter?.charge(2 * RecallEnvelopeFraming.workForBytes(text.length * 2), 0, "delivered turn attribution");
  let speaker: string | undefined;
  let role: "user" | "assistant" | "system" | undefined;
  let hasOpeningHeader = false;
  for (const match of text.matchAll(ROLE_TURN_HEADER_RE)) {
    const turn = roleTurnAttribution(match);
    if (NON_NAMED_SPEAKER_RE.test(turn.speaker) || (speaker !== undefined && speaker !== turn.speaker)) return undefined;
    hasOpeningHeader ||= match.index === 0 && text.startsWith(match[1]!);
    role = speaker === undefined || role === turn.host_role ? turn.host_role : undefined;
    speaker = turn.speaker;
  }
  for (const match of text.matchAll(BARE_DIALOGUE_TURN_RE)) {
    const name = bareTurnSpeaker(match);
    if (name === undefined) continue;
    if (speaker !== undefined && speaker !== name) return undefined;
    hasOpeningHeader ||= match.index === 0 && text.startsWith(name);
    speaker = name;
    role = undefined;
  }
  return !hasOpeningHeader || speaker === undefined ? undefined : { speaker, ...(role === undefined ? {} : { recorded_role: role }) };
}

/** Resolves effective turn speaker and host_role for a grounded span from exposure metadata or transcript turn headers. */
export function resolveSpanTurnAttribution(
  exposure: Pick<SourceExposureDescriptor, "text" | "turn_attribution">,
  span: Pick<IssuedSpanEntry, "rel_start" | "text">
): TurnAttribution | undefined {
  if (exposure.turn_attribution?.speaker !== undefined) return exposure.turn_attribution;
  const rawBytes = Buffer.from(exposure.text, "utf8");
  const safeStart = Math.max(0, Math.min(rawBytes.length, span.rel_start));
  const prefix = rawBytes.subarray(0, safeStart).toString("utf8");
  const combined = prefix + span.text.slice(0, 64);

  let lastRoleMatch: RegExpExecArray | undefined;
  for (const match of combined.matchAll(ROLE_TURN_HEADER_RE)) {
    if (match.index <= prefix.length) lastRoleMatch = match;
  }
  if (lastRoleMatch !== undefined) {
    return roleTurnAttribution(lastRoleMatch);
  }

  let lastBareSpeaker: string | undefined;
  for (const match of combined.matchAll(BARE_DIALOGUE_TURN_RE)) {
    if (match.index > prefix.length) continue;
    lastBareSpeaker = bareTurnSpeaker(match) ?? lastBareSpeaker;
  }
  if (lastBareSpeaker !== undefined) {
    return {
      speaker: lastBareSpeaker,
      ...(exposure.turn_attribution?.host_role === undefined ? {} : { host_role: exposure.turn_attribution.host_role })
    };
  }

  return exposure.turn_attribution;
}
