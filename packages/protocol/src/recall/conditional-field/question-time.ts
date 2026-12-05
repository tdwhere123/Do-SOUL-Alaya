import { z } from "zod";
import { IsoDatetimeStringSchema } from "../../shared/schema-primitives.js";

/** Declared question-and-clock-only producer; this is a hypothesis, never a source filter. */
export const QUESTION_TIME_PROPOSAL_PRODUCER_ID = "alaya.query.question-time.v1";
/** Omission means unrestricted capture; a rank is local to its explicit domain. */
export const QuestionTimeCaptureDomainSchema = z.enum(["question_time", "calendar_day"]);
/** Shared closed UTC calendar-day coordinates; they do not establish event identity. */
export const QuestionTimeIntervalSchema = z.object({ start: z.iso.date(), end: z.iso.date() }).strict()
  .refine(value => value.start <= value.end, "calendar interval must be ordered").readonly();
export const QuestionTimePreferenceSchema = z.object({
  interpretation_clock: IsoDatetimeStringSchema,
  intervals: z.array(QuestionTimeIntervalSchema).max(32).readonly(),
  /** A literal query day for an additional recorded-source nomination domain. */
  literal_day: z.iso.date().optional()
}).strict().readonly();
export type QuestionTimePreference = z.infer<typeof QuestionTimePreferenceSchema>;
