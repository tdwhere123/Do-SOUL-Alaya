import type { z } from "zod";
import { stableCanonicalStringify } from "../recall/conditional-field/product-identity.js";
import type { SourceOpenTarget } from "./mcp-memory-search-types.js";
import type { PassageByteInterval } from "./mcp-passage.js";

export function validatePassageCoverage(
  coverage: Readonly<{
    readonly covered_intervals: readonly { readonly start_byte: number; readonly end_byte: number }[];
    readonly more_before: boolean | "unknown";
    readonly more_after: boolean | "unknown";
    readonly next_offset: number | null;
    readonly requested_offset?: number;
  }>,
  context: z.RefinementCtx
): void {
  const intervals = coverage.covered_intervals;
  for (let i = 0; i < intervals.length; i += 1) {
    const curr = intervals[i]!;
    if (curr.end_byte <= curr.start_byte) {
      context.addIssue({ code: "custom", path: ["covered_intervals", i], message: "covered interval must be non-empty" });
    }
    if (i > 0 && intervals[i - 1]!.end_byte >= curr.start_byte) {
      context.addIssue({
        code: "custom",
        path: ["covered_intervals", i],
        message: "covered intervals must be strictly sorted and disjoint"
      });
    }
  }
  if (intervals.length === 0) {
    if (coverage.requested_offset === undefined) {
      if (coverage.more_before !== "unknown") {
        context.addIssue({ code: "custom", path: ["more_before"], message: "unavailable empty coverage requires more_before: 'unknown'" });
      }
      if (coverage.more_after !== "unknown") {
        context.addIssue({ code: "custom", path: ["more_after"], message: "unavailable empty coverage requires more_after: 'unknown'" });
      }
      if (coverage.next_offset !== null) {
        context.addIssue({ code: "custom", path: ["next_offset"], message: "unavailable empty coverage requires next_offset: null" });
      }
      return;
    }
    const expectedMoreBefore = coverage.requested_offset > 0;
    const expectedNext = expectedMoreBefore ? 0 : null;
    if (coverage.more_before !== expectedMoreBefore) {
      context.addIssue({ code: "custom", path: ["more_before"], message: "empty read more_before must match requested_offset > 0" });
    }
    if (coverage.more_after !== false) {
      context.addIssue({ code: "custom", path: ["more_after"], message: "empty read at retained end must have more_after: false" });
    }
    if (coverage.next_offset !== expectedNext) {
      context.addIssue({ code: "custom", path: ["next_offset"], message: "empty read next_offset must match requested_offset > 0 ? 0 : null" });
    }
    return;
  }
  if (coverage.more_before !== (intervals[0]!.start_byte > 0)) {
    context.addIssue({ code: "custom", path: ["more_before"], message: "more_before must match first covered interval" });
  }
  let interiorGapEnd: number | undefined;
  for (let i = 0; i + 1 < intervals.length; i += 1) {
    if (intervals[i + 1]!.start_byte > intervals[i]!.end_byte) {
      interiorGapEnd = intervals[i]!.end_byte;
      break;
    }
  }
  const last = intervals[intervals.length - 1]!;
  const expectedNext = intervals[0]!.start_byte > 0
    ? 0
    : interiorGapEnd !== undefined
      ? interiorGapEnd
      : coverage.more_after === true
        ? last.end_byte
        : null;
  if (coverage.next_offset !== expectedNext) {
    context.addIssue({ code: "custom", path: ["next_offset"], message: "next_offset must point to the first unread byte or null" });
  }
}

export function validatePassageSourceItem(
  item: Readonly<{
    readonly label?: string;
    readonly source_target?: SourceOpenTarget;
    readonly payload_available: boolean;
    readonly open_at?: number;
    readonly fragments: readonly { readonly start_byte: number; readonly end_byte: number }[];
    readonly coverage: Readonly<{
      readonly covered_intervals: readonly { readonly start_byte: number; readonly end_byte: number }[];
      readonly more_before: boolean | "unknown";
      readonly more_after: boolean | "unknown";
      readonly next_offset: number | null;
      readonly requested_offset?: number;
    }>;
  }>,
  context: z.RefinementCtx
): void {
  if (item.label !== undefined && item.source_target !== undefined) {
    context.addIssue({ code: "custom", path: ["source_target"], message: "passage source item cannot carry both label and source_target" });
  }
  if (!item.payload_available) {
    if (item.fragments.length > 0 || item.coverage.covered_intervals.length > 0) {
      context.addIssue({ code: "custom", path: ["fragments"], message: "unavailable payload cannot carry fragments or intervals" });
    }
    if (
      item.coverage.more_before !== "unknown" ||
      item.coverage.more_after !== "unknown" ||
      item.coverage.next_offset !== null ||
      item.coverage.requested_offset !== undefined
    ) {
      context.addIssue({ code: "custom", path: ["coverage"], message: "unavailable payload coverage must have unknown bounds, next_offset: null, and no requested_offset" });
    }
  } else if (item.coverage.covered_intervals.length === 0) {
    const reqOffset = item.coverage.requested_offset;
    if (
      reqOffset === undefined ||
      item.coverage.more_after !== false ||
      item.coverage.more_before !== (reqOffset > 0) ||
      item.coverage.next_offset !== (reqOffset > 0 ? 0 : null)
    ) {
      context.addIssue({ code: "custom", path: ["coverage"], message: "available empty-range coverage must carry requested_offset, more_after: false, and consistent bounds" });
    }
  }
  if (item.open_at !== undefined) {
    const insideCovered = item.coverage.covered_intervals.some(
      (iv) => item.open_at! >= iv.start_byte && item.open_at! < iv.end_byte
    );
    if (insideCovered) {
      context.addIssue({ code: "custom", path: ["open_at"], message: "open_at must not fall strictly inside covered_intervals" });
    } else if (item.coverage.more_after === false) {
      const lastInterval = item.coverage.covered_intervals[item.coverage.covered_intervals.length - 1];
      const knownRetainedEnd = lastInterval !== undefined ? lastInterval.end_byte : item.coverage.requested_offset;
      if (knownRetainedEnd !== undefined && item.open_at >= knownRetainedEnd) {
        context.addIssue({
          code: "custom",
          path: ["open_at"],
          message: "open_at must point before the known retained end when more_after is false"
        });
      }
    }
  }
  for (let i = 1; i < item.fragments.length; i += 1) {
    if (item.fragments[i - 1]!.end_byte > item.fragments[i]!.start_byte) {
      context.addIssue({ code: "custom", path: ["fragments", i], message: "fragments must be ordered and non-overlapping" });
    }
  }
  const coalesced: PassageByteInterval[] = [];
  for (const frag of item.fragments) {
    const prev = coalesced[coalesced.length - 1];
    if (prev !== undefined && prev.end_byte === frag.start_byte) {
      coalesced[coalesced.length - 1] = { start_byte: prev.start_byte, end_byte: frag.end_byte };
    } else {
      coalesced.push({ start_byte: frag.start_byte, end_byte: frag.end_byte });
    }
  }
  if (stableCanonicalStringify(coalesced) !== stableCanonicalStringify(item.coverage.covered_intervals)) {
    context.addIssue({
      code: "custom",
      path: ["coverage", "covered_intervals"],
      message: "covered_intervals union must equal fragments' intervals"
    });
  }
}

function validateLabelSafeWarnings(
  warnings: readonly { readonly target_object_id?: string }[] | undefined,
  pathPrefix: readonly (string | number)[],
  context: z.RefinementCtx
): void {
  if (warnings === undefined) return;
  for (let i = 0; i < warnings.length; i += 1) {
    const targetId = warnings[i]!.target_object_id;
    if (targetId !== undefined && /sha256:/iu.test(targetId)) {
      context.addIssue({
        code: "custom",
        path: [...pathPrefix, "staged_warnings", i, "target_object_id"],
        message: "label-mode staged warning cannot expose raw sha256 source digest"
      });
    }
  }
}

export function validateRecallPassageResponse(
  response: Readonly<{
    readonly items: readonly {
      readonly kind: string;
      readonly label?: string;
      readonly source_target?: SourceOpenTarget;
      readonly staged_warnings?: readonly { readonly target_object_id?: string }[];
    }[];
    readonly directory?: readonly { readonly label: string }[];
  }>,
  context: z.RefinementCtx
): void {
  const seen = new Set<string>();
  for (let i = 0; i < response.items.length; i += 1) {
    const item = response.items[i]!;
    validateLabelSafeWarnings(item.staged_warnings, ["items", i], context);
    if (item.kind === "source_passage") {
      if (item.source_target !== undefined) {
        context.addIssue({
          code: "custom",
          path: ["items", i, "source_target"],
          message: "recall passage page items cannot carry raw source_target in label mode"
        });
      }
      if (item.label === undefined) {
        context.addIssue({
          code: "custom",
          path: ["items", i, "label"],
          message: "recall passage source item requires label"
        });
      } else if (seen.has(item.label)) {
        context.addIssue({ code: "custom", path: ["items", i, "label"], message: `duplicate passage label ${item.label}` });
      } else seen.add(item.label);
    }
  }
  for (let i = 0; i < (response.directory?.length ?? 0); i += 1) {
    const label = response.directory![i]!.label;
    if (seen.has(label)) {
      context.addIssue({ code: "custom", path: ["directory", i, "label"], message: `duplicate passage label ${label}` });
    } else seen.add(label);
  }
}

export function validateOpenPointerPassageResponse(
  response: Readonly<{
    readonly delivery_id?: string;
    readonly label?: string;
    readonly item: {
      readonly kind: string;
      readonly label?: string;
      readonly source_target?: SourceOpenTarget;
      readonly staged_warnings?: readonly { readonly target_object_id?: string }[];
    };
    readonly adjacent?: readonly {
      readonly delivery_id?: string;
      readonly label?: string;
      readonly passage: {
        readonly label?: string;
        readonly source_target?: SourceOpenTarget;
        readonly staged_warnings?: readonly { readonly target_object_id?: string }[];
      };
    }[];
  }>,
  context: z.RefinementCtx
): void {
  const isLabelMode = response.delivery_id !== undefined || response.label !== undefined;
  if (isLabelMode) {
    if (response.delivery_id === undefined) {
      context.addIssue({ code: "custom", path: ["delivery_id"], message: "label-addressed passage read requires delivery_id" });
    }
    if (response.label === undefined) {
      context.addIssue({ code: "custom", path: ["label"], message: "label-addressed passage read requires label" });
    }
    validateLabelSafeWarnings(response.item.staged_warnings, ["item"], context);
    if (response.item.kind !== "source_passage") {
      context.addIssue({ code: "custom", path: ["item", "kind"], message: "label-addressed passage read requires source_passage item" });
    } else {
      if (response.item.source_target !== undefined) {
        context.addIssue({ code: "custom", path: ["item", "source_target"], message: "label-addressed passage read cannot carry raw source_target" });
      }
      if (response.label !== undefined && response.item.label !== response.label) {
        context.addIssue({ code: "custom", path: ["item", "label"], message: "label-addressed passage read item.label must match header label" });
      }
    }
    for (let i = 0; i < (response.adjacent?.length ?? 0); i += 1) {
      const adj = response.adjacent![i]!;
      validateLabelSafeWarnings(adj.passage.staged_warnings, ["adjacent", i, "passage"], context);
      if (adj.delivery_id === undefined) {
        context.addIssue({ code: "custom", path: ["adjacent", i, "delivery_id"], message: "label-addressed adjacent passage requires delivery_id" });
      }
      if (adj.label === undefined) {
        context.addIssue({ code: "custom", path: ["adjacent", i, "label"], message: "label-addressed adjacent passage requires label" });
      } else if (adj.passage.label !== adj.label) {
        context.addIssue({ code: "custom", path: ["adjacent", i, "passage", "label"], message: "label-addressed adjacent passage.label must match adjacent label" });
      }
      if (adj.passage.source_target !== undefined) {
        context.addIssue({
          code: "custom",
          path: ["adjacent", i, "passage", "source_target"],
          message: "label-addressed adjacent passage cannot carry raw source_target"
        });
      }
    }
    return;
  }

  if (response.item.kind === "source_passage") {
    if (response.item.source_target === undefined) {
      context.addIssue({ code: "custom", path: ["item", "source_target"], message: "source_target passage read requires item.source_target" });
    }
    for (let i = 0; i < (response.adjacent?.length ?? 0); i += 1) {
      const adj = response.adjacent![i]!;
      if (adj.delivery_id !== undefined || adj.label !== undefined) {
        context.addIssue({ code: "custom", path: ["adjacent", i], message: "source_target passage read cannot carry delivery_id or label on adjacent items" });
      }
      if (adj.passage.source_target === undefined) {
        context.addIssue({ code: "custom", path: ["adjacent", i, "passage", "source_target"], message: "source_target passage read requires source_target on adjacent passages" });
      }
    }
  } else if (response.adjacent !== undefined && response.adjacent.length > 0) {
    context.addIssue({ code: "custom", path: ["adjacent"], message: "adjacent passages are only valid for source_passage reads" });
  }
}
