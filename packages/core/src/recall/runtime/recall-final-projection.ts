import {
  alignedRecallIndexEntries,
  JSON_STRING_CHUNK_UNITS,
  projectCompactRecallResponse,
  projectPassageRecallResponse,
  projectUnenrichedRecallPassageGeometry,
  renderPassageRecallText,
  renderValidatedPassageRecallText,
  indexEntryCacheKey,
  type ProjectPassageRecallOptions,
  type SoulMemorySearchResponseWire,
  type SoulRecallPassageResponse,
  type SourceSemanticResourceLedger
} from "@do-soul/alaya-protocol";
import { RecallEnvelopeFraming, withRecallScratch } from "./recall-envelope-framing.js";
import { captureRecallData } from "./captured-recall-request.js";
import { attestRecallPassage, canAttestRecallPassage, hasSealedRecallPassage, matchingRecallPassageProof } from "./recall-projection-proof.js";
import { ownsValidatedPublicSpans } from "../observation/span-catalog.js";

export function measureRecallResidentBytes(value: unknown, meter: SourceSemanticResourceLedger): number {
  return new RecallEnvelopeFraming(meter).residentBytes(value);
}

/** A projection borrows immutable strings and charges the new containers and bounded scans. */
export function projectRecallPassageWithinAllowance(
  wire: SoulMemorySearchResponseWire, options: ProjectPassageRecallOptions | undefined, meter: SourceSemanticResourceLedger,
  issuedSpanBase?: SoulRecallPassageResponse
): SoulRecallPassageResponse {
  const { issueFragmentSpans, resolveFragmentAttribution, ...data } = options ?? {};
  const proof = issuedSpanBase === undefined ? undefined : matchingRecallPassageProof(issuedSpanBase, wire, data, meter);
  const snapshot = proof?.options ?? (canAttestRecallPassage(wire) && Object.keys(data).length > 0
    ? materializeRecallWire(data, meter, () => captureRecallData(data)) : data);
  const base = issuedSpanBase ?? withRecallProjection(wire, meter, "recall passage projection",
    beforeValidation => projectPassageRecallResponse(wire, snapshot, undefined, { beforeValidation }), snapshot);
  if (issuedSpanBase === undefined) attestRecallPassage(base, { wire, options: snapshot, issue: undefined }, meter);
  if (issueFragmentSpans === undefined) return base;
  const phase = "recall passage issued-span rows";
  meter.charge(1 + base.items.length, 128 + base.items.length * 8, phase);
  for (const item of base.items) {
    if (item.kind === "source_passage" && item.fragments.length > 0) {
      meter.charge(item.fragments.length, 160 + 128 * item.fragments.length, phase);
    }
  }
  const issued = projectPassageRecallResponse(wire, {
    ...(resolveFragmentAttribution === undefined ? {} : {
      resolveFragmentAttribution: (text: string) => resolveFragmentAttribution(text, meter)
    }),
    issueFragmentSpans: (fragment, pin) => {
      const spans = issueFragmentSpans(fragment, pin, meter);
      if (spans.length > 0 && !ownsValidatedPublicSpans(spans, meter)) {
        const frames = 24 + spans.length * 88;
        meter.charge(RecallEnvelopeFraming.workForBytes(frames), frames, "recall issued-span schema copy");
      }
      return spans;
    }
  }, base, { reuseIssuedSpans: spans => ownsValidatedPublicSpans(spans, meter) });
  if (issuedSpanBase === undefined || proof !== undefined) {
    attestRecallPassage(issued, { wire, options: snapshot, issue: issueFragmentSpans, resolveAttribution: resolveFragmentAttribution, base }, meter);
  }
  return issued;
}

export function projectCompactRecallWithinAllowance(wire: SoulMemorySearchResponseWire, meter: SourceSemanticResourceLedger) {
  return withRecallProjection(wire, meter, "recall compact projection",
    beforeValidation => projectCompactRecallResponse(wire, undefined, beforeValidation));
}

/** Price only the changed JSON fields. The selected passage's other rows and
 * the companion wire stay live while each independent geometry scratch dies. */
export function measurePassageEnrichmentWithinAllowance(
  passage: SoulRecallPassageResponse, wire: SoulMemorySearchResponseWire,
  enrichment: ProjectPassageRecallOptions["enrichmentByEntryKey"], meter: SourceSemanticResourceLedger
): number {
  if (enrichment === undefined) return 0;
  const framing = new RecallEnvelopeFraming(meter);
  let fragBytes = 0;
  let delta = 0;
  const entries = wire.index?.entries ?? [];
  meter.charge(1 + entries.length, 0, "recall passage enrichment rows");
  for (const [offset, entry] of entries.entries()) {
    const extras = enrichment[indexEntryCacheKey(entry)]?.extra_fragments;
    if (extras === undefined || extras.length === 0) continue;
    const item = passage.items[offset], row = wire.results[offset];
    if (item?.kind !== "source_passage" || row?.target.kind !== "source_evidence") continue;
    meter.charge(extras.length, 0, "recall passage enrichment bytes");
    for (const extra of extras) fragBytes += extra.end_byte - extra.start_byte;
    delta += withRecallScratch(meter, () => {
      meter.charge(1, 400, "recall unenriched passage geometry");
      const baseline = projectUnenrichedRecallPassageGeometry(row);
      const from = framing.measuredBytes;
      const prior = framing.measure(baseline);
      const fragments = item.fragments.some(fragment => fragment.issued_spans !== undefined)
        ? withoutIssuedFragmentSpans(item.fragments, meter) : item.fragments;
      const deltaEnd = framing.measure({ fragments, coverage: item.coverage, payload_available: item.payload_available, open_at: item.open_at });
      return (deltaEnd - prior) - (prior - from);
    });
  }
  return Math.max(fragBytes, delta);
}

function withoutIssuedFragmentSpans<T extends { readonly issued_spans?: unknown }>(fragments: readonly T[],
  meter: SourceSemanticResourceLedger) {
  meter.charge(1 + fragments.length, 24 + fragments.length * 80, "recall span-free enrichment geometry");
  return fragments.map(({ issued_spans: _issued, ...fragment }) => fragment);
}

/** A schema copy owns containers but shares its input strings. The caller holds
 * the returned copy through its last use, alongside the original input if live. */
export function materializeRecallWire<T>(
  resident: unknown, meter: SourceSemanticResourceLedger, materialize: () => T,
  copies: 1 | 2 = 1
): T {
  const phase = "recall wire materialization";
  meter.reserve(1, 256, phase);
  const framing = new RecallEnvelopeFraming(meter);
  const size = framing.measure(resident);
  const output = 256 + framing.structuralCopyBytes;
  const scratch = copies === 1 ? 0 : output;
  meter.charge(1 + RecallEnvelopeFraming.workForBytes(size * copies), output + scratch, phase);
  try { return materialize(); }
  finally { meter.bytes += scratch; }
}

function withRecallProjection<T>(
  wire: SoulMemorySearchResponseWire, meter: SourceSemanticResourceLedger, phase: string,
  project: (beforeValidation: (projection: unknown) => void) => T,
  options?: Omit<ProjectPassageRecallOptions, "issueFragmentSpans" | "resolveFragmentAttribution">
): T {
  const slots = wire.results.length;
  let rawFrames = 256 + slots * 512 + (wire.member_index?.length ?? 0) * 88;
  meter.charge(1 + slots, rawFrames, phase);
  const fields = new RecallEnvelopeFraming(meter);
  fields.measure({ results: wire.results, directory: wire.member_index, constraints: wire.active_constraints,
    products: wire.product_updates, continuation: wire.index?.continuation, receipt: wire.task_delivery_receipt, options });
  meter.charge(RecallEnvelopeFraming.workForBytes(fields.measuredBytes + slots * 128), 0, "recall projection membership alignment");
  const needsIndexLookup = wire.index !== undefined && alignedRecallIndexEntries(wire) === undefined;
  const lookupFrames = 128 + (needsIndexLookup ? wire.index!.entries.length * 96 : 0) + (wire.member_index?.length ?? 0) * 40;
  const keys = new RecallEnvelopeFraming(meter);
  if (needsIndexLookup) for (const entry of wire.index!.entries) keys.measure(entry.target);
  const indexKeys = keys.measuredBytes;
  const sourceUpdates = options === undefined ? 0 :
    wire.product_updates?.filter(update => update.product.target.kind === "source_evidence").length ?? 0;
  let largestLookupKey = 0;
  for (const row of needsIndexLookup ? wire.results : []) {
    const before = keys.measuredBytes;
    keys.measure(row.target);
    largestLookupKey = Math.max(largestLookupKey, keys.measuredBytes - before);
  }
  const startDisclosure = keys.measuredBytes;
  if (options !== undefined) {
    for (const row of wire.results) if (row.source_disclosure !== undefined) keys.measure(row.source_disclosure);
  }
  meter.charge(RecallEnvelopeFraming.workForBytes(fields.measuredBytes + keys.measuredBytes
    + sourceUpdates * fields.measuredBytes),
    fields.structuralCopyBytes, phase);
  rawFrames += fields.structuralCopyBytes;
  const qualifierKeys = keys.measuredBytes - startDisclosure;
  const lookupScratch = Math.max(indexKeys * 2 + largestLookupKey * 4, qualifierKeys * 2);
  let lookup = lookupFrames + lookupScratch;
  meter.charge(0, lookup, "recall projection lookups and qualifiers");
  try {
    return project(projection => {
      // The builder returned its raw projection. No lookup survives into the
      // schema clone, and only this shape, rather than its wire inputs, is copied.
      meter.bytes += lookup;
      lookup = 0;
      const quote = new RecallEnvelopeFraming(meter);
      const bytes = quote.measure(projection);
      const frames = 128 + quote.structuralCopyBytes + slots * 24;
      const surplus = Math.max(0, rawFrames - frames);
      rawFrames -= surplus;
      meter.bytes += surplus;
      meter.charge(1 + RecallEnvelopeFraming.workForBytes(bytes), frames, "recall projected response validation");
    });
  } finally { meter.bytes += lookup + rawFrames; }
}

/** Both MCP projections use the actual wire and renderer for final size checks. */
export function measureRecallSurfaceEnvelope(
  payload: Record<string, unknown>, meter: SourceSemanticResourceLedger,
  textView?: Readonly<{ passage: SoulRecallPassageResponse; maxEncodedBytes: number }>
): Readonly<{ jsonBytes: number; textBytes: number }> {
  const framing = new RecallEnvelopeFraming(meter);
  const jsonBytes = framing.measure(payload, textView !== undefined);
  const sealed = textView !== undefined && hasSealedRecallPassage(textView.passage);
  const render = sealed ? renderValidatedPassageRecallText : renderPassageRecallText;
  const textBytes = textView === undefined || jsonBytes > textView.maxEncodedBytes ? 0 :
    framing.withMaterialization(jsonBytes, "recall passage text rendering", () => {
      let bytes = 0;
      render(textView.passage, { writeChunk: chunk => { bytes += Buffer.byteLength(chunk, "utf8"); } });
      return bytes;
    }, (sealed ? 0 : framing.structuralCopyBytes) + Math.max(framing.maxRenderAtomBytes * 4, JSON_STRING_CHUNK_UNITS * 32) + 512);
  return { jsonBytes, textBytes };
}
