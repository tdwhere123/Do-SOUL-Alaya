import { z } from "zod";
import { BoundedIdSchema, NonEmptyStringSchema } from "../shared/schema-primitives.js";

export const ObservationMeasureBasisSchema = z.enum(["explicit_quantity", "singular_instance"]);
export const ObservationSupportRoleSchema = z.enum(["direct", "prerequisite", "inference_anchor", "scheduled"]);
export const ObservationReferentResolutionSchema = z.enum(["concrete", "collective_or_deictic"]);

export const ObservationMeasureSchema = z.object({
  value: z.number().finite(),
  unit: NonEmptyStringSchema.max(64),
  kind: z.enum(["extensive", "intensive"]),
  basis: ObservationMeasureBasisSchema.optional(),
  state_key: BoundedIdSchema.optional()
}).strict();
export type ObservationMeasure = z.infer<typeof ObservationMeasureSchema>;

export const VariableBindingsSchema = z.record(BoundedIdSchema, NonEmptyStringSchema.max(256))
  .refine((bindings) => Object.keys(bindings).length <= 16);
export type VariableBindings = z.infer<typeof VariableBindingsSchema>;

export const ProposalVariableBindingsSchema = z.record(BoundedIdSchema, NonEmptyStringSchema.max(256))
  .refine((bindings) => Object.keys(bindings).length <= 64);
export type ProposalVariableBindings = z.infer<typeof ProposalVariableBindingsSchema>;

export type PremiseGuardExpr =
  | Readonly<{ op: "const"; value: boolean }>
  | Readonly<{ op: "var"; var_id: string }>
  | Readonly<{ op: "not"; arg: PremiseGuardExpr }>
  | Readonly<{ op: "and"; args: readonly PremiseGuardExpr[] }>
  | Readonly<{ op: "or"; args: readonly PremiseGuardExpr[] }>;

export const PremiseGuardExprSchema: z.ZodType<PremiseGuardExpr> = z.lazy(() =>
  z.discriminatedUnion("op", [
    z.object({ op: z.literal("const"), value: z.boolean() }).strict(),
    z.object({ op: z.literal("var"), var_id: BoundedIdSchema }).strict(),
    z.object({ op: z.literal("not"), arg: PremiseGuardExprSchema }).strict(),
    z.object({ op: z.literal("and"), args: z.array(PremiseGuardExprSchema).max(64).readonly() }).strict(),
    z.object({ op: z.literal("or"), args: z.array(PremiseGuardExprSchema).max(64).readonly() }).strict()
  ])
);
