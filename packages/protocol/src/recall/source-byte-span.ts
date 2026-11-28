import type { RefinementCtx } from "zod";
import { BoundedIdSchema, NonNegativeIntSchema } from "../shared/schema-primitives.js";

export const sourcePinFields = {
  workspace_id: BoundedIdSchema.optional(),
  root_id: BoundedIdSchema,
  source_version: BoundedIdSchema,
  content_digest: BoundedIdSchema
};

export const sourceByteSpanFields = { start_byte: NonNegativeIntSchema, end_byte: NonNegativeIntSchema };

export function requirePositiveByteSpan(span: Readonly<{ start_byte: number; end_byte: number }>, ctx: RefinementCtx): void {
  if (span.end_byte <= span.start_byte) {
    ctx.addIssue({ code: "custom", message: "end_byte must be > start_byte", path: ["end_byte"] });
  }
}
