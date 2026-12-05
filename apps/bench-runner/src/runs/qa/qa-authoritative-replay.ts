import { parsePinnedPublicSpanPin } from "@do-soul/alaya-core";
import {
  SoulOpenPointerRequestSchema, SoulOpenPointerResponseSchema, sourceDisclosure, type SourceOpenTarget
} from "@do-soul/alaya-protocol";
import type { QaContextExposure } from "./qa-answer-context.js";

export interface QaAuthoritativeReplayResult {
  readonly status: "verified" | "failed" | "skipped_no_pinned_exposures";
  readonly checkedIntervals: number;
  readonly verifiedIntervals: number;
  readonly failedIntervals: number;
  readonly failures: readonly { objectId: string; rootId?: string; reason: string }[];
}

type OpenPointer = (args: Record<string, unknown>) => Promise<unknown>;

export async function resolveQaReplayTarget(
  exposure: Pick<QaContextExposure, "sourceTarget" | "deliveryId" | "label">, runOpenPointer: OpenPointer
):
Promise<{ target: SourceOpenTarget } | { reason: string }> {
  if (exposure.sourceTarget !== undefined) return { target: exposure.sourceTarget };
  if (exposure.deliveryId === undefined || exposure.label === undefined) return { reason: "missing_source_target" };
  // Recall passage rows can carry only a delivery label. Resolve its bound
  // identity, then prove it against the committed slice pin in a fresh read.
  try {
    const request = SoulOpenPointerRequestSchema.parse({
      delivery_id: exposure.deliveryId, label: exposure.label, byte_budget: 4, adjacent_turns: 0, response_view: "full"
    });
    const opened = SoulOpenPointerResponseSchema.safeParse(await runOpenPointer(request));
    const target = opened.data?.target;
    if (target?.kind !== "source_evidence") return { reason: "invalid_label_resolution" };
    const { root_kind, root_id, source_version, content_digest, evidence_object_id } = target;
    return { target: { root_kind, root_id, source_version, content_digest, evidence_object_id } };
  } catch (error) {
    return { reason: error instanceof Error ? error.message : String(error) };
  }
}

async function replayInterval(
  target: SourceOpenTarget, start: number, end: number,
  expected: Buffer, pin: string | undefined, runOpenPointer: OpenPointer
): Promise<string | undefined> {
  try {
    const request = SoulOpenPointerRequestSchema.parse({
      source_target: target, start_offset: start, byte_budget: end - start,
      adjacent_turns: 0, response_view: "full", include_issued_spans: true
    });
    const opened = SoulOpenPointerResponseSchema.safeParse(await runOpenPointer(request));
    if (!opened.success) return "invalid_open_response";
    const { content, target: returned } = opened.data;
    if (returned?.kind !== "source_evidence" || returned.root_kind !== target.root_kind ||
        returned.root_id !== target.root_id || returned.source_version !== target.source_version ||
        returned.content_digest !== target.content_digest) return "source_pin_mismatch";
    const disclosure = content.source_disclosure;
    const validity = disclosure === undefined ? undefined : sourceDisclosure(disclosure).validity.kind;
    if (["revoked", "invalid"].includes(validity ?? "")) return "source_disclosure_" + validity;
    if (content.content === null || content.span?.content_start !== start || content.span.content_end !== end ||
        !expected.equals(Buffer.from(content.content, "utf8"))) return "source_bytes_mismatch";
    const issued = content.issued_spans?.filter((span) => span.kind === "exposure");
    if (pin === undefined || issued?.length !== 1 || issued[0]!.abs_start !== start || issued[0]!.abs_end !== end ||
        issued[0]!.text !== content.content || parsePinnedPublicSpanPin(issued[0]!.span_id) !== pin) return "slice_pin_mismatch";
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
}

export async function verifyAuthorizedSourceReplay({ exposures, deliveredTexts, runOpenPointer, onVerifiedSourceTarget }: {
  exposures: readonly QaContextExposure[];
  deliveredTexts: readonly string[];
  runOpenPointer: OpenPointer;
  onVerifiedSourceTarget?: (exposureIndex: number, target: SourceOpenTarget) => void;
}): Promise<QaAuthoritativeReplayResult> {
  const failures: QaAuthoritativeReplayResult["failures"][number][] = [];
  let verifiedIntervals = 0;
  let textIndex = 0;
  for (const [exposureIndex, exposure] of exposures.entries()) {
    if (exposure.includedContentChars === 0) continue;
    const text = deliveredTexts[textIndex++];
    if (!exposure.pinned) continue;
    const { byteSpans, slicePins, objectId, rootId } = exposure;
    const bytes = Buffer.from(text ?? "", "utf8");
    const expectedLength = byteSpans.reduce((size, [start, end]) => size + end - start, byteSpans.length - 1);
    const validLayout = text !== undefined && text.length === exposure.includedContentChars &&
      slicePins.length === byteSpans.length && bytes.length === expectedLength;
    if (byteSpans.length === 0) {
      failures.push({ objectId, rootId, reason: "missing_committed_intervals" });
      continue;
    }
    const resolved = await resolveQaReplayTarget(exposure, runOpenPointer);
    const target = "target" in resolved ? resolved.target : undefined;
    const mismatchedTarget = target !== undefined && (
      (rootId !== undefined && rootId !== target.root_id) ||
      (exposure.sourceVersion !== undefined && exposure.sourceVersion !== target.source_version) ||
      (exposure.contentDigest !== undefined && exposure.contentDigest !== target.content_digest)
    );
    const failuresBefore = failures.length;
    let cursor = 0;
    for (const [index, [start, end]] of byteSpans.entries()) {
      const next = cursor + end - start;
      const reason = "reason" in resolved ? resolved.reason
        : mismatchedTarget ? "committed_source_pin_mismatch"
        : !validLayout || next <= cursor || (index < byteSpans.length - 1 && bytes[next] !== 10) ? "invalid_committed_fragment"
        : await replayInterval(resolved.target, start, end, bytes.subarray(cursor, next), slicePins[index], runOpenPointer);
      if (reason === undefined) verifiedIntervals += 1;
      else failures.push({ objectId, rootId, reason });
      cursor = next + 1;
    }
    if (target !== undefined && failures.length === failuresBefore) onVerifiedSourceTarget?.(exposureIndex, target);
  }
  const checkedIntervals = verifiedIntervals + failures.length;
  return {
    status: failures.length > 0 ? "failed" : checkedIntervals > 0 ? "verified" : "skipped_no_pinned_exposures",
    checkedIntervals, verifiedIntervals, failedIntervals: failures.length, failures
  };
}
