import {
  projectCompactRecallResponse,
  projectPassageRecallResponse,
  renderPassageRecallText,
  type ProjectPassageRecallOptions,
  type SoulMemorySearchResponseWire,
  type SoulRecallPassageResponse,
  type SourceSemanticResourceLedger
} from "@do-soul/alaya-protocol";
import { RecallEnvelopeFraming } from "./recall-envelope-framing.js";

/** A projection borrows immutable strings and charges the new containers and bounded scans. */
export function projectRecallPassageWithinAllowance(
  wire: SoulMemorySearchResponseWire, options: ProjectPassageRecallOptions | undefined, meter: SourceSemanticResourceLedger,
  issuedSpanBase?: SoulRecallPassageResponse
): SoulRecallPassageResponse {
  const { issueFragmentSpans, ...data } = options ?? {};
  const base = issuedSpanBase ?? withRecallProjection(wire, meter, "recall passage projection",
    () => projectPassageRecallResponse(wire, data), data);
  if (issueFragmentSpans === undefined) return base;
  const phase = "recall passage issued-span rows";
  const availableBytes = meter.bytes;
  meter.charge(1 + base.items.length, 128 + base.items.length * 8, phase);
  try {
    for (const item of base.items) {
      if (item.kind === "source_passage" && item.fragments.length > 0) {
        meter.charge(item.fragments.length, 160 + 128 * item.fragments.length, phase);
      }
    }
    return projectPassageRecallResponse(wire, {
      issueFragmentSpans: (fragment, pin) => issueFragmentSpans(fragment, pin, meter)
    }, base);
  } finally { meter.bytes = availableBytes; }
}

export function projectCompactRecallWithinAllowance(wire: SoulMemorySearchResponseWire, meter: SourceSemanticResourceLedger) {
  return withRecallProjection(wire, meter, "recall compact projection", () => projectCompactRecallResponse(wire));
}

/** Price structural copies of already resident values at a final wire validation boundary. */
export function materializeRecallWire<T>(
  resident: unknown, meter: SourceSemanticResourceLedger, materialize: () => T
): T {
  const phase = "recall wire materialization";
  meter.charge(1, 0, phase);
  meter.reserve(0, 256, phase);
  const framing = new RecallEnvelopeFraming(meter);
  const size = framing.measure(resident);
  return framing.withMaterialization(size, phase, materialize, 256 + 2 * framing.structuralCopyBytes);
}

function withRecallProjection<T>(
  wire: SoulMemorySearchResponseWire, meter: SourceSemanticResourceLedger, phase: string,
  project: () => T, options?: Omit<ProjectPassageRecallOptions, "issueFragmentSpans">
): T {
  const slots = wire.results.length;
  const shellBytes = 256 + slots * 512 + (wire.index?.entries.length ?? 0) * 96 + (wire.member_index?.length ?? 0) * 128;
  const availableBytes = meter.bytes;
  meter.charge(1 + slots, shellBytes, phase);
  try {
    const framing = new RecallEnvelopeFraming(meter);
    framing.measure({ results: wire.results, directory: wire.member_index, constraints: wire.active_constraints,
      products: wire.product_updates, continuation: wire.index?.continuation, receipt: wire.task_delivery_receipt, options });
    const keys = new RecallEnvelopeFraming(meter);
    for (const entry of wire.index?.entries ?? []) keys.measure(entry.target);
    for (const row of wire.results) {
      keys.measure(row.target);
      if (options !== undefined && row.semantic_dependencies !== undefined) keys.measure(row.semantic_dependencies);
    }
    // Lookup and qualifier keys are released by the builders before schema validation copies the shape.
    meter.charge(RecallEnvelopeFraming.workForBytes(framing.measuredBytes + keys.measuredBytes),
      Math.max(framing.structuralCopyBytes, keys.measuredBytes * 2), phase);
    return project();
  } finally {
    // Encoding and lookup scratch ends at the projection handoff.
    meter.bytes = availableBytes;
  }
}

/** Both MCP projections use the actual wire and renderer for final size checks. */
export function measureRecallSurfaceEnvelope(
  payload: Record<string, unknown>, meter: SourceSemanticResourceLedger,
  textView?: Readonly<{ passage: SoulRecallPassageResponse; maxEncodedBytes: number }>
): Readonly<{ jsonBytes: number; textBytes: number }> {
  const framing = new RecallEnvelopeFraming(meter);
  const jsonBytes = framing.measure(payload);
  const textBytes = textView === undefined || jsonBytes > textView.maxEncodedBytes ? 0 :
    framing.withMaterialization(jsonBytes, "recall passage text rendering", () => {
      let bytes = -1;
      renderPassageRecallText(textView.passage, { writeLine: line => { bytes += Buffer.byteLength(line, "utf8") + 1; } });
      return bytes;
    }, framing.structuralCopyBytes + framing.maxStringBytes * 4 + 512);
  return { jsonBytes, textBytes };
}
