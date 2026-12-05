import { z } from "zod";
import {
  EvidenceTextDisclosuresSchema,
  SourceDisclosedTimeSchema,
  validateDisclosedSourceTime,
  SourceDisclosureSchema,
  sourceDisclosure
} from "../recall/source-disclosure.js";
import { RecallTargetRefSchema, SourceDeliveredSpanSchema } from "../recall/conditional-field/product-identity.js";
import { PublicIssuedSpanSchema } from "../recall/task-delivery-receipt.js";
import {
  BoundedContentSchema,
  BoundedIdSchema,
  BoundedLabelSchema,
  NonEmptyStringSchema,
  NonNegativeIntSchema
} from "../shared/schema-primitives.js";
import { RecallLabelSchema, SourceOpenTargetSchema } from "./mcp-memory-search-types.js";

function isPlainOwnRecord(raw: unknown): raw is Record<string, unknown> {
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) return false;
  const proto: unknown = Object.getPrototypeOf(raw);
  return proto === Object.prototype || proto === null;
}

const DirectionalAdjacentTurnCountSchema = z.number().int().min(0).max(4);
export const MAX_BYTE_BUDGET_ADJACENT_TURNS = 32;
export const MAX_ADJACENT_WINDOW_BYTE_BUDGET = 6_144;

export function resolveDirectionalAdjacentTurns(before: number | undefined, after: number | undefined, symmetric?: number) {
  if (before === undefined && after === undefined) return undefined;
  if (symmetric !== undefined) {
    return { issue: { path: ["adjacent_turns"], message: "adjacent_turns cannot be combined with adjacent_before or adjacent_after" } };
  }
  const beforeSteps = before === undefined ? 0 : before;
  const afterSteps = after === undefined ? 0 : after;
  for (const [field, count] of [["adjacent_before", beforeSteps], ["adjacent_after", afterSteps]] as const) {
    if (!DirectionalAdjacentTurnCountSchema.safeParse(count).success) {
      return { issue: { path: [field], message: `${field} must be an integer from 0 to 4` } };
    }
  }
  if (beforeSteps + afterSteps > 4) {
    return { issue: { path: ["adjacent_after"], message: "adjacent_before + adjacent_after cannot exceed 4" } };
  }
  return { beforeSteps, afterSteps };
}

export function resolveOpenPointerAdjacency(input: Readonly<{
  adjacent_window?: "byte_budget";
  adjacent_turns?: number;
  adjacent_before?: number;
  adjacent_after?: number;
  object_id?: string;
  start_offset?: number;
  byte_budget?: number;
}>) {
  if (input.adjacent_window === undefined) {
    return resolveDirectionalAdjacentTurns(input.adjacent_before, input.adjacent_after, input.adjacent_turns);
  }
  if (input.object_id !== undefined) {
    return { issue: { path: ["adjacent_window"], message: "adjacent_window requires source_target or (delivery_id and label)" } };
  }
  for (const field of ["adjacent_turns", "adjacent_before", "adjacent_after"] as const) {
    if (input[field] !== undefined) {
      return { issue: { path: [field], message: `${field} cannot be combined with adjacent_window` } };
    }
  }
  if (input.start_offset !== undefined && input.start_offset !== 0) {
    return { issue: { path: ["start_offset"], message: "adjacent_window requires start_offset to be zero or omitted" } };
  }
  const budget = input.byte_budget;
  if (budget === undefined || !Number.isInteger(budget) || budget < 1 || budget > MAX_ADJACENT_WINDOW_BYTE_BUDGET) {
    return { issue: { path: ["byte_budget"], message: `adjacent_window requires byte_budget from 1 to ${MAX_ADJACENT_WINDOW_BYTE_BUDGET}` } };
  }
  return { adjacentWindow: input.adjacent_window } as const;
}

// workspace_id is intentionally omitted from source_target: the daemon binds
// workspace from the trusted MCP call context per invariants §29 Default Scope.
const SoulOpenPointerRequestShape = z
  .object({
    object_id: BoundedIdSchema.optional(),
    source_target: z.preprocess((raw: unknown) => {
      if (!isPlainOwnRecord(raw) || !Object.hasOwn(raw, "kind") || raw.kind !== "source_evidence") return raw;
      const { kind, ...target } = raw;
      return target;
    }, SourceOpenTargetSchema).optional(),
    delivery_id: BoundedIdSchema.optional(),
    label: RecallLabelSchema.optional(),
    start_offset: NonNegativeIntSchema.optional(),
    byte_budget: z.number().int().min(1).max(65536).optional(),
    adjacent_turns: z.number().int().min(0).max(2).optional(),
    adjacent_before: DirectionalAdjacentTurnCountSchema.optional(),
    adjacent_after: DirectionalAdjacentTurnCountSchema.optional(),
    adjacent_window: z.literal("byte_budget").optional(),
    response_view: z.enum(["full", "passage"]).optional(),
    include_issued_spans: z.boolean().optional()
  })
  .strict()
  .superRefine((value, context) => {
    const hasObjectId = value.object_id !== undefined;
    const hasSourceTarget = value.source_target !== undefined;
    const hasDeliveryId = value.delivery_id !== undefined;
    const hasLabel = value.label !== undefined;
    if (hasDeliveryId !== hasLabel) {
      context.addIssue({
        code: "custom",
        path: [hasDeliveryId ? "label" : "delivery_id"],
        message: "delivery_id and label must be provided together"
      });
      return;
    }
    const hasDeliveryLabel = hasDeliveryId && hasLabel;
    const modeCount = Number(hasObjectId) + Number(hasSourceTarget) + Number(hasDeliveryLabel);
    if (modeCount !== 1) {
      context.addIssue({
        code: "custom",
        path: [modeCount === 0 ? "object_id" : hasSourceTarget ? "source_target" : "delivery_id"],
        message: "soul.open_pointer requires exactly one of object_id, source_target, or (delivery_id and label)"
      });
      return;
    }
    if (
      value.adjacent_window === undefined && hasObjectId &&
      (value.start_offset !== undefined || value.byte_budget !== undefined || value.adjacent_turns !== undefined)
    ) {
      const invalidField = value.start_offset !== undefined
        ? "start_offset"
        : value.byte_budget !== undefined
          ? "byte_budget"
          : "adjacent_turns";
      context.addIssue({
        code: "custom",
        path: [invalidField],
        message: "start_offset, byte_budget, and adjacent_turns require source_target or (delivery_id and label)"
      });
    }
    const directionalField = value.adjacent_before !== undefined ? "adjacent_before"
      : value.adjacent_after !== undefined ? "adjacent_after" : undefined;
    if (value.adjacent_window === undefined && hasObjectId && directionalField !== undefined) {
      context.addIssue({
        code: "custom",
        path: [directionalField],
        message: `${directionalField} requires source_target or (delivery_id and label)`
      });
    }
    const adjacency = resolveOpenPointerAdjacency(value);
    if (adjacency !== undefined && "issue" in adjacency && adjacency.issue !== undefined) {
      context.addIssue({ code: "custom", ...adjacency.issue });
    }
  })
  .readonly();

// Normalize callers that redundantly echo one of source_target's own identity fields
// (root_id, content_digest, or non-null evidence_object_id) in object_id while keeping
// distinct/ambiguous object_id + source_target requests and foreign workspace_id strictly rejected.
function matchesRedundantSourceTargetId(objectId: string, target: Record<string, unknown>): boolean {
  if (objectId.length === 0) return false;
  if (Object.hasOwn(target, "root_id") && typeof target.root_id === "string" && objectId === target.root_id) return true;
  if (Object.hasOwn(target, "content_digest") && typeof target.content_digest === "string" && objectId === target.content_digest) return true;
  if (
    Object.hasOwn(target, "evidence_object_id") &&
    typeof target.evidence_object_id === "string" &&
    objectId === target.evidence_object_id
  ) {
    return true;
  }
  return false;
}

export const SoulOpenPointerRequestSchema = z.preprocess<
  unknown,
  typeof SoulOpenPointerRequestShape,
  z.input<typeof SoulOpenPointerRequestShape>
>((raw: unknown) => {
  if (!isPlainOwnRecord(raw) || !Object.hasOwn(raw, "object_id") || !Object.hasOwn(raw, "source_target")) return raw;
  if (raw.adjacent_window !== undefined) return raw;
  if (raw.delivery_id !== undefined || raw.label !== undefined) return raw;
  if (typeof raw.object_id !== "string" || !isPlainOwnRecord(raw.source_target)) return raw;
  if (!matchesRedundantSourceTargetId(raw.object_id, raw.source_target)) return raw;
  const { object_id: _redundantTargetId, ...normalized } = raw;
  return normalized;
}, SoulOpenPointerRequestShape);

// Public projection: only the fields agents may read. MemoryEntry internals
// (lifecycle_state, created_by, storage_tier, workspace_id, ...) are not
// exposed (invariants §29 Default Scope). EvidenceCapsule projection adds
// gist / excerpt so attached agents can inspect retained evidence reductions.
// Source_evidence reads stay bounded and never mint a memory or capsule object_id.
export const SoulOpenPointerContentSchema = z
  .object({
    object_id: NonEmptyStringSchema.optional(),
    object_kind: NonEmptyStringSchema,
    schema_version: z.number().int().min(1),
    content: BoundedContentSchema.nullable(),
    domain_tags: z.array(NonEmptyStringSchema).readonly(),
    evidence_refs: z.array(NonEmptyStringSchema).readonly(),
    gist: BoundedContentSchema.nullable().optional(),
    excerpt: BoundedContentSchema.nullable().optional(),
    text_disclosures: EvidenceTextDisclosuresSchema.optional(),
    source_disclosure: SourceDisclosureSchema.optional(),
    source_time: SourceDisclosedTimeSchema.optional(),
    span: SourceDeliveredSpanSchema.optional(),
    recorded_role: BoundedLabelSchema.optional(),
    speaker: BoundedLabelSchema.optional(),
    issued_spans: z.array(PublicIssuedSpanSchema).readonly().optional()
  })
  .strict()
  .superRefine((value, context) => {
    if (value.object_kind === "evidence_capsule" && value.text_disclosures === undefined) {
      context.addIssue({ code: "custom", path: ["text_disclosures"], message: "evidence pointer requires text disclosure" });
    }
    if (value.object_kind === "source_evidence") {
      if (value.object_id !== undefined) {
        context.addIssue({ code: "custom", path: ["object_id"], message: "source_evidence must not fill object_id" });
      }
      if (value.text_disclosures === undefined && value.source_disclosure === undefined) {
        context.addIssue({ code: "custom", path: ["text_disclosures"], message: "source_evidence pointer requires disclosure" });
      }
      if (value.span === undefined) {
        context.addIssue({ code: "custom", path: ["span"], message: "source_evidence pointer requires span" });
      }
    } else if (value.object_id === undefined) {
      context.addIssue({ code: "custom", path: ["object_id"], message: "memory or capsule pointer requires object_id" });
    }
    validateDisclosedSourceTime(value.source_time,
      value.source_disclosure === undefined ? undefined : sourceDisclosure(value.source_disclosure).source_time, context);
  })
  .readonly();

export const SoulOpenPointerAdjacentTurnSchema = z
  .object({
    relation: z.enum(["prev_round_in_session", "next_round_in_session"]),
    step: z.number().int().min(1).max(MAX_BYTE_BUDGET_ADJACENT_TURNS),
    delivery_id: BoundedIdSchema.optional(),
    label: RecallLabelSchema.optional(),
    target: RecallTargetRefSchema,
    content: BoundedContentSchema.nullable(),
    span: SourceDeliveredSpanSchema,
    source_disclosure: SourceDisclosureSchema,
    source_time: SourceDisclosedTimeSchema.optional(),
    recorded_role: BoundedLabelSchema.optional(),
    speaker: BoundedLabelSchema.optional(),
    issued_spans: z.array(PublicIssuedSpanSchema).readonly().optional()
  })
  .strict()
  .superRefine((value, context) => {
    if (value.target.kind !== "source_evidence") {
      context.addIssue({ code: "custom", path: ["target"], message: "adjacent source turn requires source_evidence target" });
    }
    validateDisclosedSourceTime(value.source_time, sourceDisclosure(value.source_disclosure).source_time, context);
  })
  .readonly();

export const SoulOpenPointerResponseSchema = z
  .object({
    object_id: NonEmptyStringSchema.optional(),
    object_kind: NonEmptyStringSchema,
    target: RecallTargetRefSchema.optional(),
    content: SoulOpenPointerContentSchema,
    adjacent_context: z.array(SoulOpenPointerAdjacentTurnSchema).max(MAX_BYTE_BUDGET_ADJACENT_TURNS).readonly().optional()
  })
  .strict()
  .superRefine((value, context) => {
    if (value.object_kind === "source_evidence") {
      if (value.object_id !== undefined) {
        context.addIssue({ code: "custom", path: ["object_id"], message: "source_evidence must not fill object_id" });
      }
      if (value.target?.kind !== "source_evidence") {
        context.addIssue({ code: "custom", path: ["target"], message: "source_evidence pointer requires target" });
      }
    } else {
      if (value.object_id === undefined) {
        context.addIssue({ code: "custom", path: ["object_id"], message: "memory or capsule pointer requires object_id" });
      }
      if (value.adjacent_context !== undefined) {
        context.addIssue({ code: "custom", path: ["adjacent_context"], message: "adjacent_context is only valid for source_evidence" });
      }
    }
  })
  .readonly();

export type SoulOpenPointerRequest = z.infer<typeof SoulOpenPointerRequestSchema>;
export type SoulOpenPointerContent = z.infer<typeof SoulOpenPointerContentSchema>;
export type SoulOpenPointerAdjacentTurn = z.infer<typeof SoulOpenPointerAdjacentTurnSchema>;
export type SoulOpenPointerResponse = z.infer<typeof SoulOpenPointerResponseSchema>;
