import { readCjkSegmentationStatus, segmentCjkRun } from "@do-soul/alaya-cjk-segmentation";
import type {
  GroundedObservation,
  GroundedObservationInput,
  IssuedSpanEntry,
  PremiseGoal,
  SourceExposureDescriptor,
  TaskObjective,
  VariableBindings
} from "@do-soul/alaya-protocol";
import { evaluatePremiseGoalRow, normalizeBindingValue, resolveObservationGoalIds } from "./premise-bindings.js";
import { resolveSpanTurnAttribution } from "./span-catalog.js";

const HAN_RE = /\p{Script=Han}/u;
const HAN_RUN_RE = /\p{Script=Han}+/gu;
const ALPHA_NUM_RE = /[\p{L}\p{N}]/u;

const isGenericSubjectRole = (normalized: string): boolean =>
  normalized === "caller" || normalized === "user" || normalized === "assistant" || normalized === "system";

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&");
}

function bindingMatchPattern(normalized: string): string {
  const parts = normalized.split("-").filter((part) => part.length > 0);
  if (parts.length === 0) return "";
  return parts.map(escapeRegExp).join("[\\s_-]+");
}

function maskTextNames(text: string, normSubject: string, maskNames: readonly string[]): string {
  let masked = text.normalize("NFKC").toLowerCase();
  const normalizedMasks = [...new Set(
    maskNames
      .map(normalizeBindingValue)
      .filter((name) => name.length > 0 && name !== normSubject && !isGenericSubjectRole(name))
  )].sort((a, b) => b.length - a.length);

  for (const mask of normalizedMasks) {
    const pattern = bindingMatchPattern(mask);
    if (pattern.length === 0) continue;
    const regex = HAN_RE.test(mask)
      ? new RegExp(pattern, "gu")
      : new RegExp(`(?<![\\p{L}\\p{N}])${pattern}(?![\\p{L}\\p{N}])`, "gu");
    masked = masked.replace(regex, "\u0000");
  }
  return masked;
}

function matchesCjkSegmentationBoundaries(masked: string, matchStart: number, matchEnd: number): boolean {
  if (readCjkSegmentationStatus() !== "ready") return true;
  HAN_RUN_RE.lastIndex = 0;
  let runMatch: RegExpExecArray | null;
  while ((runMatch = HAN_RUN_RE.exec(masked)) !== null) {
    const runStart = runMatch.index;
    const runText = runMatch[0];
    const runEnd = runStart + runText.length;
    if (matchStart < runStart || matchEnd > runEnd) continue;
    const pieces = segmentCjkRun(runText);
    let offset = runStart;
    let startAligned = offset === matchStart;
    let endAligned = false;
    for (const piece of pieces) {
      offset += piece.length;
      if (offset === matchStart) startAligned = true;
      if (offset === matchEnd) endAligned = true;
    }
    return startAligned && endAligned;
  }
  return true;
}

/** Language-agnostic, boundary-aware check for whether text mentions a normalized subject name. */
function textMentionsSubject(
  text: string,
  subject: string,
  maskNames: readonly string[] = []
): boolean {
  const normSubject = normalizeBindingValue(subject);
  if (normSubject.length === 0) return false;
  const masked = maskTextNames(text, normSubject, maskNames);
  const pattern = bindingMatchPattern(normSubject);
  if (pattern.length === 0) return false;

  if (!HAN_RE.test(normSubject)) {
    const leftBound = ALPHA_NUM_RE.test(normSubject[0] ?? "") ? "(?<![\\p{L}\\p{N}])" : "";
    const rightBound = ALPHA_NUM_RE.test(normSubject[normSubject.length - 1] ?? "") ? "(?![\\p{L}\\p{N}])" : "";
    return new RegExp(`${leftBound}${pattern}${rightBound}`, "u").test(masked);
  }

  const regex = new RegExp(pattern, "gu");
  let match: RegExpExecArray | null;
  while ((match = regex.exec(masked)) !== null) {
    const start = match.index;
    const end = start + match[0].length;
    const prevChar = start > 0 ? masked[start - 1]! : "";
    const nextChar = end < masked.length ? masked[end]! : "";
    if (HAN_RE.test(prevChar) && HAN_RE.test(nextChar)) continue;
    if (!matchesCjkSegmentationBoundaries(masked, start, end)) continue;
    return true;
  }
  return false;
}

/** Resolves turn speaker from exposure metadata/headers, falling back to span-level turn headers when no exposure is available. */
export function resolveObservationTurnSpeaker(
  exposure: Pick<SourceExposureDescriptor, "text" | "turn_attribution"> | undefined,
  mentionSpan: IssuedSpanEntry,
  supportingSpans: readonly IssuedSpanEntry[]
): string | undefined {
  if (exposure !== undefined) {
    return resolveSpanTurnAttribution(exposure, mentionSpan)?.speaker;
  }
  const direct = resolveSpanTurnAttribution({ text: mentionSpan.text }, { rel_start: 0, text: mentionSpan.text });
  if (direct?.speaker !== undefined) return direct.speaker;
  const supportSpeakers = new Set<string>();
  for (const span of supportingSpans) {
    const attr = resolveSpanTurnAttribution({ text: span.text }, { rel_start: 0, text: span.text });
    if (attr?.speaker !== undefined) supportSpeakers.add(attr.speaker);
  }
  return supportSpeakers.size === 1 ? [...supportSpeakers][0] : undefined;
}

export type SubjectAttributionInput = Readonly<{
  subject_match: GroundedObservationInput["subject_match"];
  turn_speaker?: string;
  mention_span: IssuedSpanEntry;
  supporting_spans: readonly IssuedSpanEntry[];
  bindings?: VariableBindings;
  goal_ids?: readonly string[];
  referent_resolution?: GroundedObservation["referent_resolution"];
  support_role?: GroundedObservation["support_role"];
  temporal_reading?: GroundedObservation["temporal_reading"];
  target_subject?: string;
  premise_goals?: readonly PremiseGoal[];
  objective_kind?: TaskObjective["kind"];
}>;

/** Single semantic authority enforcing target_subject attribution, concrete speaker precedence, and scoped goal exemptions. */
export function resolveGroundedSubjectMatch(
  input: SubjectAttributionInput
): GroundedObservationInput["subject_match"] {
  if (typeof input.subject_match !== "string" || input.subject_match === "false") return input.subject_match;
  const normSpeaker = input.turn_speaker !== undefined ? normalizeBindingValue(input.turn_speaker) : undefined;
  const normActor = input.bindings?.actor !== undefined ? normalizeBindingValue(input.bindings.actor) : undefined;
  const normHolder = input.bindings?.holder !== undefined ? normalizeBindingValue(input.bindings.holder) : undefined;
  const concreteSpeaker = normSpeaker && !isGenericSubjectRole(normSpeaker) ? normSpeaker : undefined;
  const concreteActor = normActor && !isGenericSubjectRole(normActor) ? normActor : undefined;
  const concreteHolder = normHolder && !isGenericSubjectRole(normHolder) ? normHolder : undefined;

  const groundedText = [input.mention_span.text, ...input.supporting_spans.map((span) => span.text)].join("\n");
  const goals = input.premise_goals ?? [];
  const resolvedGoalIds = resolveObservationGoalIds(input.goal_ids, goals);
  const obsLike = {
    bindings: input.bindings,
    ...(resolvedGoalIds === undefined ? {} : { goal_ids: resolvedGoalIds }),
    ...(input.referent_resolution === undefined ? {} : { referent_resolution: input.referent_resolution }),
    ...(input.support_role === undefined ? {} : { support_role: input.support_role }),
    ...(input.temporal_reading === undefined ? {} : { temporal_reading: input.temporal_reading }),
    verbatim_text: input.mention_span.text,
    supporting_spans: input.supporting_spans
  };
  const goalTargetsPerson = (person: string): boolean => goals.some((goal) => {
    const targetsPerson = [goal.required_bindings?.actor, goal.required_bindings?.holder, goal.required_bindings?.possessor]
      .some((val) => val !== undefined && normalizeBindingValue(val) === person);
    if (!targetsPerson) return false;
    const row = evaluatePremiseGoalRow(obsLike, goal, goals);
    return row.targeted && row.missing_bindings.length === 0;
  });

  if (input.target_subject !== undefined) {
    const normTarget = normalizeBindingValue(input.target_subject);
    if (normTarget.length > 0 && !isGenericSubjectRole(normTarget)) {
      if (concreteHolder !== undefined && concreteHolder !== normTarget && !goalTargetsPerson(concreteHolder)) {
        return "false";
      }
      const otherActorsOrSpeakers = [concreteActor, concreteSpeaker].filter(
        (person): person is string => person !== undefined && person !== normTarget && !goalTargetsPerson(person)
      );
      const maskNames = [concreteActor, concreteSpeaker, concreteHolder].filter(
        (person): person is string => person !== undefined && person !== normTarget
      );
      if (otherActorsOrSpeakers.length > 0) {
        if (!textMentionsSubject(groundedText, normTarget, maskNames)) {
          return "false";
        }
        if (input.subject_match !== "true") return input.subject_match;
        return concreteHolder === normTarget ? "true" : "unknown";
      }
      const satisfiesNonPersonJoinGoal =
        concreteSpeaker === undefined &&
        concreteActor === undefined &&
        concreteHolder === undefined &&
        goals.length >= 2 &&
        goals.some((goal) => {
          if (input.objective_kind !== "open_qa" && goal.support_role !== "prerequisite") return false;
          const joinVars = goal.join_vars ?? [];
          if (joinVars.length === 0) return false;
          const hasPersonBinding = [goal.required_bindings?.actor, goal.required_bindings?.holder, goal.required_bindings?.possessor]
            .some((val) => val !== undefined && normalizeBindingValue(val).length > 0);
          if (hasPersonBinding) return false;
          const sharesJoinVar = goals.some(
            (other) => other.goal_id !== goal.goal_id && (other.join_vars ?? []).some((v) => joinVars.includes(v))
          );
          if (!sharesJoinVar) return false;
          const row = evaluatePremiseGoalRow(obsLike, goal, goals);
          return row.targeted && row.missing_bindings.length === 0 && row.missing_output_vars.length === 0;
        });
      const exemptedByGoal =
        satisfiesNonPersonJoinGoal ||
        (concreteSpeaker !== undefined && goalTargetsPerson(concreteSpeaker)) ||
        (concreteActor !== undefined && goalTargetsPerson(concreteActor)) ||
        (concreteHolder !== undefined && goalTargetsPerson(concreteHolder));
      if (concreteSpeaker !== normTarget && !exemptedByGoal &&
          input.subject_match === "true" && !textMentionsSubject(groundedText, normTarget, maskNames)) {
        return "unknown";
      }
    }
  }

  if (input.subject_match !== "true") return input.subject_match;
  const rawClaimed = input.bindings?.actor ?? input.bindings?.holder;
  const normClaimed = rawClaimed !== undefined ? normalizeBindingValue(rawClaimed) : undefined;
  if (concreteSpeaker !== undefined && normClaimed !== undefined && !isGenericSubjectRole(normClaimed) &&
      normClaimed !== concreteSpeaker && !textMentionsSubject(groundedText, normClaimed, [concreteSpeaker])) {
    return "unknown";
  }
  return "true";
}
