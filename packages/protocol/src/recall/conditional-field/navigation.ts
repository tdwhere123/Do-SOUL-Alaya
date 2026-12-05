import { z } from "zod";
import { ConditionalFieldIdSchema, Sha256DigestSchema } from "./common.js";
import { QuestionTimeCaptureDomainSchema } from "./question-time.js";
import { QualifiedTaskObservationSchema } from "./source-task-observation.js";

/** Contract-indexed Hard/Soft proofs and bounds; old identities cannot execute these semantics. */
export const ORDINARY_NATIVE_FIELD_RESULT_VERSION = "ordinary-native-field.v16" as const;

/** Ordinal discovery evidence, not an association grade or factual support. */
export const RecallNavigationWitnessSchema = z.object({
  contract: z.literal("native-query-navigation.v1"),
  query_digest: Sha256DigestSchema,
  view: z.enum(["original", "hint"]),
  operator: z.enum(["source_lexical", "source_vector", "memory_lexical", "bound_catalog"]),
  ordinal: z.number().int().nonnegative(),
  access_ordinal: z.number().int().nonnegative().optional(),
  native_rank: z.number().int().positive().optional(),
  vector_representation: z.enum(["raw", "statement"]).optional(),
  /** Restricted lexical capture; does not change the factual native rank. */
  domain: QuestionTimeCaptureDomainSchema.optional(),
  reference: ConditionalFieldIdSchema,
  task_observation: QualifiedTaskObservationSchema.optional(),
  location: z.object({
    start_byte: z.number().int().nonnegative(),
    end_byte: z.number().int().positive()
  }).strict().refine(value => value.end_byte > value.start_byte).readonly().optional(),
  /** Where delivery opens: the root's unit — its necessary witness messages over all conditions with the
   * prompt an assistant witness answers, or (no `condition`) its first message; for a moved root the message
   * of another instance of a placed condition. The rest of the root stays reachable by payload continuation.
   * `location` never narrows. */
  evidence_variant: z.object({
    condition: z.number().int().nonnegative().optional(),
    support_span: z.object({
      start_byte: z.number().int().nonnegative(),
      end_byte: z.number().int().positive()
    }).strict().refine(value => value.end_byte > value.start_byte).readonly()
  }).strict().readonly().optional()
}).strict().readonly();

export type RecallNavigationWitness = z.infer<typeof RecallNavigationWitnessSchema>;
