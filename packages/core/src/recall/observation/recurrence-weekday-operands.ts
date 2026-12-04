import type {
  GroundedObservation, GroundedObservationInput, HostSpanCatalog, RecallTaskEvidenceContext,
  SourceExposureDescriptor, SourceSemanticResourceLedger, TaskContract
} from "@do-soul/alaya-protocol";
import { fieldContractSha256 } from "../../shared/field-hash.js";
import { RecallEnvelopeFraming } from "../runtime/recall-envelope-framing.js";
import { admitGroundedObservations } from "./grounded-observation-admission.js";
import { sortedIdentityKey } from "./observation-identity-quotient.js";
import { versionedPinKey } from "./physical-interval-coverage.js";
import { normalizeBindingValue, parseWeekdayToken } from "./premise-bindings.js";
import { issueHostSpanCatalog, resolveSpanTurnAttribution } from "./span-catalog.js";
import { directoryQueryTokens, isTaskDistinctionToken, tokenizeNeutral, tokensMorphologicallyClose } from "./task-gap-routing.js";

const WEEKDAY = /\b(monday|tuesday|wednesday|thursday|friday|saturday|sunday)(s?)\b/giu;
const RECURRENCE = /\b(?:weekly|a week|per week|every week|each week|routine|schedule|regularly)\b/iu;
const WEEKLY_DAY_COUNT = /\b(?:days?|weekdays?)\s+(?:a|per|each|every)\s+week\b/iu;
const MONTH = "jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?";
const DATED_WEEKDAY = new RegExp(String.raw`^\s*,?\s+(?:(?:${MONTH})\.?\s+\d{1,2}\b|\d{1,2}(?:st|nd|rd|th)?\s+(?:${MONTH})\b|\d{1,2}[/-]\d{1,2}\b)`, "iu");
const NON_ACTIVITY = new Set("attend attends attending attended day days time times weekday weekdays weekend weekends week weeks weekly per each every often routine schedule regularly currently take takes go goes monday mondays tuesday tuesdays wednesday wednesdays thursday thursdays friday fridays saturday saturdays sunday sundays".split(" "));
const NON_AUTHOR = /\b(?:you|your|he|she|they|their|his|her|someone|everyone)\b|\b(?:my|our|his|her|their)\s+(?:cousin|friend|sister|brother|wife|husband|partner|mom|mother|dad|father|son|daughter|kid|child|parent|colleague|coworker|boss|neighbor|roommate|coach|trainer|teacher)\b/iu;
const OTHER_POSSESSIVE_SUBJECT = /(?:^|[,:—]\s*)\b(?:my|our|his|her|their)\s+\p{L}+\s+\p{L}{2,}s\b/iu;
const FIRST_PERSON_SUBJECT = /(?:^|[,:—]\s*)\bi(?:['’](?:m|ve|d|ll))?\b/iu;
const NON_REALIZED = /\b(?:no|not|never|stopped|quit|cancel(?:ed|led|ling|ing)?|dropped|used to|paused|skipped|would|could|might|should|plan to|want to|hope to)\b|n['’]t\b/iu;
const ROLE_HEADER = /(?:^|\r\n|\r|\n)[^\S\r\n]*(user|assistant|system):[^\S\r\n]*/giu;
const CLAUSE = new RegExp(String.raw`(?:[^.!?;\r\n]|(?<=\b(?:${MONTH}))\.(?=[^\S\r\n]+\d))+[.!?;]*`, "giu");

type RelativeSpan = Readonly<{ rel_start: number; rel_end: number }>;
type WeekdayOccurrence = Readonly<{ key: string; weekday: string; mention: RelativeSpan; clause: RelativeSpan; quote: string }>;

export function isWeekdayRecurrence(contract: Pick<TaskContract, "identity_sort">): boolean {
  return contract.identity_sort?.kind === "recurrence_slot" && contract.identity_sort.projection === "weekday";
}

export function inferWeekdayIdentitySort(contract: Pick<TaskContract, "identity_sort" | "objective" | "query_tokens">, queryText?: string) {
  if (contract.identity_sort !== undefined || (contract.objective.kind !== "exact_count" && contract.objective.kind !== "at_least_k")) {
    return undefined;
  }
  if (WEEKLY_DAY_COUNT.test(queryText ?? "") || WEEKLY_DAY_COUNT.test(contract.query_tokens?.join(" ") ?? "")) {
    return { kind: "recurrence_slot", projection: "weekday" } as const;
  }
  return undefined;
}

/** Produces conditional witnesses exclusively from the pinned bytes available on this page. */
export function admitRecurrenceWeekdayOperands(
  task: RecallTaskEvidenceContext, exposures: readonly SourceExposureDescriptor[], recoverableCaller: readonly GroundedObservation[],
  meter: SourceSemanticResourceLedger
): readonly GroundedObservation[] {
  const { contract } = task;
  if (!isWeekdayRecurrence(contract) || exposures.length === 0) return [];
  const activity = directoryQueryTokens(contract).filter((token) =>
    !NON_ACTIVITY.has(token) && isTaskDistinctionToken(token) && /\p{L}/u.test(token));
  if (activity.length === 0) return [];
  const target = normalizeBindingValue(contract.target_subject ?? "");
  const before = meter.bytes;
  try {
    meter.charge(1 + task.observations.length, 32 + 112 * task.observations.length, "weekday operand deduplication");
    const occupied = new Set(task.observations.map((obs) =>
      occurrenceKey(versionedPinKey(obs), obs.mention_span.abs_start, obs.mention_span.abs_end)));
    const callerIds = new Set(task.observations.map(({ observation_id }) => observation_id));
    const callerWeekdays = indexCallerWeekdays(contract, recoverableCaller, meter);
    const output: GroundedObservation[] = [];
    for (const exposure of exposures) {
      const bytes = exposure.end_byte - exposure.start_byte;
      meter.charge(1 + RecallEnvelopeFraming.workForBytes(bytes * 4), 128 + bytes * 2, "weekday clause scan");
      const occurrences = findWeekdays(exposure, activity, target, meter);
      if (occurrences.length === 0) continue;
      const pin = versionedPinKey(exposure);
      const pinShort = fieldContractSha256(pin).slice(0, 24);
      const novel = occurrences.filter(({ weekday, mention }) => {
        const start = exposure.start_byte + mention.rel_start;
        const end = exposure.start_byte + mention.rel_end;
        const callerSpans = callerWeekdays.get(`${pin}:${weekday}`) ?? [];
        meter.charge(callerSpans.length, 0, "weekday caller span comparison");
        return !occupied.has(occurrenceKey(pin, start, end)) &&
          !callerSpans.some(({ abs_start, abs_end }) => abs_start <= start && end <= abs_end);
      });
      if (novel.length === 0) continue;
      const catalog = issueHostSpanCatalog(exposure, { requested_subspans: novel.flatMap(({ mention, clause }) => [mention, clause]) }, meter);
      const spanIds = new Map(catalog.spans.map((span) => [spanKey(span), span.span_id]));
      const candidates = novel.map((occurrence) => toCandidate(catalog.exposure, contract, occurrence, pinShort, spanIds))
        .filter(({ observation_id }) => !callerIds.has(observation_id));
      const admitted = admitGroundedObservations(catalog, candidates, { identity_sort: contract.identity_sort, meter }).admitted;
      for (const observation of admitted) {
        const { abs_start, abs_end } = observation.mention_span;
        occupied.add(occurrenceKey(pin, abs_start, abs_end));
        output.push(observation);
      }
    }
    return output;
  } finally {
    meter.bytes = before;
  }
}

function indexCallerWeekdays(contract: TaskContract, observations: readonly GroundedObservation[], meter: SourceSemanticResourceLedger) {
  const byPinAndDay = new Map<string, GroundedObservation["mention_span"][]>();
  for (const obs of observations) {
    const weekday = sortedIdentityKey(contract.identity_sort!, obs);
    if (weekday === undefined || obs.subject_match !== "true" || obs.category_match !== "true" ||
        obs.observation_kind !== "instance_mention" || obs.realization_state !== "realized_current") continue;
    // An admitted typed mention can already quote the enclosing sentence instead of the weekday token.
    meter.charge(1, 64, "caller weekday witness");
    const key = `${versionedPinKey(obs)}:${weekday}`;
    const spans = byPinAndDay.get(key) ?? [];
    spans.push(obs.mention_span);
    byPinAndDay.set(key, spans);
  }
  return byPinAndDay;
}

function occurrenceKey(pin: string, start: number, end: number): string {
  return `${pin}:${start}:${end}`;
}

function spanKey({ rel_start, rel_end }: RelativeSpan): string {
  return `${rel_start}:${rel_end}`;
}

function toCandidate(
  exposure: HostSpanCatalog["exposure"], contract: TaskContract, occurrence: WeekdayOccurrence,
  pinShort: string, spanIds: ReadonlyMap<string, string>
): GroundedObservationInput {
  const { mention, clause, key, weekday, quote } = occurrence;
  const { root_id, source_version, content_digest, start_byte } = exposure;
  return {
    observation_id: `core-weekday:${pinShort}:${start_byte + mention.rel_start}:${start_byte + mention.rel_end}`,
    task_revision: contract.task_revision, root_id, source_version, content_digest,
    mention_span_id: spanIds.get(spanKey(mention))!, supporting_span_ids: [spanIds.get(spanKey(clause))!],
    caller_quote: quote, canonical_key: key, bindings: { weekday, recurrence_slot: "weekly" },
    subject_match: "true", category_match: "true", support_role: "direct",
    realization_state: "realized_current", temporal_reading: { kind: "undated" }
  };
}

function findWeekdays(exposure: SourceExposureDescriptor, activity: readonly string[], target: string,
  meter: SourceSemanticResourceLedger): WeekdayOccurrence[] {
  const occurrences: WeekdayOccurrence[] = [];
  const namedTarget = target !== "" && target !== "user" && target !== "caller";
  const namedSubject = namedTarget ? subjectPrefix(target) : undefined;
  for (const { text, start, speaker } of authoredSegments(exposure, target)) {
    if (namedTarget && speaker !== undefined && speaker !== "user" && speaker !== target) continue;
    let relByte = start, end = 0;
    for (const match of text.matchAll(CLAUSE)) {
      const clause = match[0].trim();
      const index = match.index + (match[0].length - match[0].trimStart().length);
      relByte += Buffer.byteLength(text.slice(end, index), "utf8");
      const clauseStart = relByte;
      const clauseEnd = clauseStart + Buffer.byteLength(clause, "utf8");
      relByte = clauseEnd;
      end = index + clause.length;
      if (!qualifyingClause(clause, activity, namedSubject, meter)) continue;
      occurrences.push(...weekdaysInClause(clause, { rel_start: clauseStart, rel_end: clauseEnd }, text, index, meter));
    }
  }
  return occurrences;
}

function* authoredSegments(exposure: SourceExposureDescriptor, target: string) {
  const { text, turn_attribution: attributed } = exposure;
  if (attributed?.host_role === "assistant" || attributed?.host_role === "system") return;
  let bodyStart = 0, segmentStart = 0, byteStart = 0;
  let user = exposure.start_byte === 0 || attributed !== undefined;
  let speaker = (attributed ?? resolveSpanTurnAttribution(exposure, { rel_start: 0, text }))?.speaker;
  if (attributed === undefined && speaker !== undefined && !/^(?:user|assistant|system)$/iu.test(speaker)) {
    user = normalizeBindingValue(speaker) === target;
  }
  for (const header of text.matchAll(ROLE_HEADER)) {
    if (user && header.index > bodyStart) yield {
      text: text.slice(bodyStart, header.index), start: byteStart, speaker: speaker && normalizeBindingValue(speaker)
    };
    bodyStart = header.index + header[0].length;
    user = header[1]!.toLowerCase() === "user";
    const roleText = text.slice(header.index, bodyStart + 64).trimStart();
    speaker = user ? resolveSpanTurnAttribution({ text: roleText }, { rel_start: 0, text: roleText })?.speaker : undefined;
    byteStart += Buffer.byteLength(text.slice(segmentStart, bodyStart));
    segmentStart = bodyStart;
  }
  if (user && bodyStart < text.length) yield { text: text.slice(bodyStart), start: byteStart, speaker: speaker && normalizeBindingValue(speaker) };
}

function subjectPrefix(target: string): RegExp {
  const name = target.split("-").map((part) => part.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&")).join("[\\s_-]+");
  return new RegExp(`^${name}\\s+\\p{L}`, "iu");
}

function qualifyingClause(clause: string, activity: readonly string[], namedSubject: RegExp | undefined,
  meter: SourceSemanticResourceLedger): boolean {
  if (clause.endsWith("?") || NON_AUTHOR.test(clause) || OTHER_POSSESSIVE_SUBJECT.test(clause) || NON_REALIZED.test(clause)) return false;
  if (!FIRST_PERSON_SUBJECT.test(clause) && namedSubject?.test(clause) !== true) return false;
  const tokens = tokenizeNeutral(clause);
  meter.charge(1 + RecallEnvelopeFraming.workForBytes(8 * tokens.length * activity.length), 0, "weekday activity match");
  return tokens.some((token) => activity.some((query) => tokensMorphologicallyClose(token, query)));
}

function weekdaysInClause(text: string, clause: RelativeSpan, segment: string, clauseIndex: number,
  meter: SourceSemanticResourceLedger): WeekdayOccurrence[] {
  const result: WeekdayOccurrence[] = [];
  const recurring = RECURRENCE.test(text);
  let end = 0, nextByte = clause.rel_start;
  for (const match of text.matchAll(WEEKDAY)) {
    const [quote, raw, plural] = match;
    const start = match.index;
    const previous = text.slice(Math.max(0, start - 24), start);
    const rel_start = nextByte + Buffer.byteLength(text.slice(end, start), "utf8");
    const rel_end = rel_start + Buffer.byteLength(quote, "utf8");
    end = start + quote.length;
    nextByte = rel_end;
    if (/\b(?:last|next|this)\s+$/iu.test(previous) || DATED_WEEKDAY.test(text.slice(end)) ||
        DATED_WEEKDAY.test(segment.slice(clauseIndex + end))) continue;
    if (!plural && !recurring && !/\b(?:every|each)\s+$/iu.test(previous)) continue;
    const key = raw!.toLowerCase();
    const weekday = parseWeekdayToken(key);
    if (weekday === undefined) continue;
    meter.charge(1, 112, "weekday occurrence");
    result.push({ key, weekday, mention: { rel_start, rel_end }, clause, quote });
  }
  return result;
}
