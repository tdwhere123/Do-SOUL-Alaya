import { GroundedObservationSchema } from "@do-soul/alaya-protocol";
import type {
  GroundedObservation, IssuedSpanEntry, ObservationMeasure, SourceExposureDescriptor, SourceSemanticResourceLedger
} from "@do-soul/alaya-protocol";
import { canonicalDecimalLiteral, extractCompleteNumericTokens, findMatchingNumericQuoteText as findNumericLiteral, findUnsplitQuoteCodeRanges } from "./numeric-quote-grounding.js";
import { citedClauses } from "./cited-observation-clause.js";
import { isAssertedClause, type CurrencyWitness } from "./positive-constraint-grounding.js";

type StateOperand = Pick<GroundedObservation, "state_value" | "measure"> & Readonly<{ value_quote?: string }>;
type StateSpan = Pick<IssuedSpanEntry, "text" | "abs_start" | "abs_end">;
type StateSource = Pick<SourceExposureDescriptor, "text" | "start_byte" | "more_after">;
type StateEvidence = Readonly<{ source: StateSource; spans: readonly StateSpan[] }>;
type Scalar = Readonly<{ decimal: string; unit: string; position: "prefix" | "suffix" }>;

const LITERAL_PART = /\\([!-/:-@\[-`{-~])|\s+|./gsu;
const PROSE = /^[\p{L}\p{M} ]+$/u;
const WORD = /[\p{L}\p{M}\p{N}_@]/u;
const CJK = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u;
const PERCENT = /^(?:%|percent)$/iu;
const DOLLAR_UNIT = /^(?:USD|(?:US )?dollars?|money)$/iu;
const OTHER_DOLLAR = /^\s+(?:CAD|AUD|NZD|SGD|HKD|MXN|(?:Canadian|Australian|New Zealand|Hong Kong|Singapore) dollars?)\b/iu;
const MONEY_PREDICATE = /\b(raised|(?<=\bhelped )raise|donated|spent|paid|gave|contributed|collected|cost)\s+(?:(?:a (?:total|sum) of|in total)\s+)?$/iu;
const DURATION_UNIT = /^(?:second|minute|hour|day|week|month|year)s?$/iu;
const ELAPSED_ACTIVITY = /\b(?:took|went on|completed|spent|attended|finished|held|hosted|joined|lasted|returned from)(?:\s+(?:for|an?|the|another|our|my|their|his|her))*\s+$/iu;

function literalPart(raw: string, unescaped?: string): string {
  return unescaped ?? (/^\s/u.test(raw) ? " " : raw);
}

function normalizeLiteral(text: string): string {
  return text.replace(LITERAL_PART, literalPart).trim();
}

function foldProse(text: string): string {
  return text.replace(/./gsu, (part) => part.toLowerCase());
}

function normalizeUnit(unit: string): string {
  const literal = normalizeLiteral(unit).normalize("NFC");
  return PERCENT.test(literal) ? "%" : literal;
}

function scalarState(value: string, unit: string, meter?: SourceSemanticResourceLedger): Scalar | undefined {
  const token = extractCompleteNumericTokens(value, meter)[0];
  if (token === undefined) return undefined;
  const rawPrefix = normalizeUnit(value.slice(0, token.start));
  const prefix = rawPrefix === "$" && DOLLAR_UNIT.test(unit) ? unit : rawPrefix;
  const rawSuffix = normalizeUnit(value.slice(token.end));
  const suffix = rawSuffix.startsWith("-") && singularUnit(unit).toLowerCase() === rawSuffix.slice(1).toLowerCase() ? unit : rawSuffix;
  if (prefix && prefix !== unit && !/^(?:[\p{Sc}%]+|[A-Z]{3})$/u.test(prefix)) return undefined;
  return {
    decimal: canonicalDecimalLiteral(value.slice(token.start, token.end)),
    unit: [prefix, suffix].filter(Boolean).join(" "), position: prefix ? "prefix" : "suffix"
  };
}

export function canonicalStateValue(value: string, measure?: ObservationMeasure): string {
  const literal = normalizeLiteral(value);
  if (measure !== undefined) {
    const unit = normalizeUnit(measure.unit);
    const scalar = scalarState(literal, unit);
    if (scalar !== undefined && (!scalar.unit || scalar.unit === unit)) {
      return JSON.stringify(["scalar", scalar.decimal, unit]);
    }
  }
  return JSON.stringify(["text", PROSE.test(literal) ? foldProse(literal) : literal]);
}

function normalizeSource({ source, spans }: StateEvidence, prose: boolean, meter?: SourceSemanticResourceLedger) {
  meter?.charge(Math.max(1, Math.ceil(source.text.length / 64)), source.text.length * 12, "state source normalization");
  // Case folds can expand one code point into two. Interior offsets of an expanded or escaped part have no source boundary.
  const offsets = new Int32Array(source.text.length * 2 + 1).fill(-1);
  let text = "", byte = 0;
  for (const [raw, unescaped] of source.text.matchAll(LITERAL_PART)) {
    offsets[text.length] = byte;
    const part = literalPart(raw, unescaped);
    text += prose ? part.toLowerCase() : part;
    byte += Buffer.byteLength(raw, "utf8");
  }
  offsets[text.length] = byte;
  function interval(start: number, end: number) {
    const a = offsets[start] ?? -1, b = offsets[end] ?? -1;
    return a < 0 || b <= a ? undefined : { start: source.start_byte + a, end: source.start_byte + b };
  }
  function citedInterval(start: number, end: number) {
    const bytes = interval(start, end);
    return bytes !== undefined && spans.some((span) => span.abs_start <= bytes.start && bytes.end <= span.abs_end)
      ? bytes : undefined;
  }
  return { text, interval, citedInterval };
}

function hasLiteralBoundaries(
  text: string, start: number, end: number, source: StateSource, allowUnspacedCjk: boolean
): boolean {
  const left = text.slice(Math.max(0, start - 3), start), right = text.slice(end, end + 3);
  const wordEdge = (ch: string) => WORD.test(ch) && !(allowUnspacedCjk && CJK.test(ch));
  // A terminal connector may belong to a token that continues outside the retained bytes.
  if (source.start_byte > 0 && start <= 1 && /^[.,-]?$/u.test(left)) return false;
  const danglingEscape = right === "\\" && /(?:^|[^\\])(?:\\\\)*\\$/u.test(source.text);
  if (source.more_after !== false && text.length - end <= 1 && (/^[.,-]?$/u.test(right) || danglingEscape)) return false;
  if ((/\d,$/u.test(left) && /^\d/u.test(text.slice(start, start + 1))) ||
      (/\d$/u.test(text.slice(end - 1, end)) && /^,\d/u.test(right))) return false;
  return !wordEdge(left.match(/[\s\S]$/u)?.[0] ?? "") && !wordEdge(right.match(/^[\s\S]/u)?.[0] ?? "") &&
    !/[\p{L}\p{M}\p{N}_@][.-]$/u.test(left) && !/^[.-][\p{L}\p{M}\p{N}_@]/u.test(right);
}

function singularUnit(unit: string): string {
  return /^[a-z]+[^s]s$/iu.test(unit) ? unit.slice(0, -1) : unit;
}

function sourceScalarRange(
  text: string, start: number, end: number, unit: string, position: Scalar["position"]
): readonly [number, number] | undefined {
  const spellings = unit === "%" ? ["%", "percent"] : DOLLAR_UNIT.test(unit) ? [unit, "$"] : [unit];
  const matches = (at: number, spelling: string) => {
    const sourceUnit = text.slice(at, at + spelling.length);
    return unit === "%" ? PERCENT.test(sourceUnit) : sourceUnit === spelling;
  };
  if (position === "prefix") {
    const unitEnd = text[start - 1] === " " ? start - 1 : start;
    const spelling = spellings.find((u) => unitEnd >= u.length && matches(unitEnd - u.length, u));
    return spelling === undefined ? undefined : [unitEnd - spelling.length, end];
  }
  if (text[end] === "-" && /^[a-z]+$/iu.test(unit)) {
    const singular = singularUnit(unit);
    if (text.slice(end + 1, end + 1 + singular.length).toLowerCase() === singular.toLowerCase()) {
      return [start, end + 1 + singular.length];
    }
  }
  const unitStart = text[end] === " " ? end + 1 : end;
  const spelling = spellings.find((u) => matches(unitStart, u));
  return spelling === undefined ? undefined : [start, unitStart + spelling.length];
}

function findLiteralDisplay(value: string, evidence: StateEvidence, meter?: SourceSemanticResourceLedger): string | null | undefined {
  const { source } = evidence;
  const prose = PROSE.test(value);
  const { text, citedInterval } = normalizeSource(evidence, prose, meter);
  const alreadyQualified = hasQualifiedQuantity(value, meter);
  for (const { start, end, spanTokens } of findUnsplitQuoteCodeRanges({ text, rel_start: 0 }, prose ? foldProse(value) : value, meter)) {
    const bytes = citedInterval(start, end);
    if (bytes === undefined || !hasLiteralBoundaries(text, start, end, source, prose)) continue;
    if (!alreadyQualified && spanTokens.some((token) => start <= token.start && token.end <= end &&
      (isQualifiedQuantity(text, token.start, token.end) || isQualifiedQuantity(text, start, end)))) return null;
    meter?.charge(0, Buffer.byteLength(source.text, "utf8"), "state display source bytes");
    return Buffer.from(source.text, "utf8").toString("utf8", bytes.start - source.start_byte, bytes.end - source.start_byte);
  }
  return undefined;
}

type MeasureGrounding = Readonly<{ literal: string; unit: string; currency?: CurrencyWitness; duration?: boolean }> |
  "bounded" | "non_additive" | "ungrounded";
const QUANTITY_QUALIFIER = /(?:\b(?:over|under|about|approximately|around|roughly|nearly|almost|at (?:least|most)|(?:more|less|fewer) than|up to|between|minimum of|maximum of)\s*|[<>≤≥~≈]\s*)$/iu;
const UNIT_WORD = String.raw`(?!(?:and|or|to|but|then|before|after|while|when|because|although|until|since)\b)[\p{L}%°]+`;
const ENDPOINT = String.raw`(?:\p{Sc}\s*)?[+-]?(?:\d+(?:,\d{3})*(?:\.\d+)?|\.\d+)(?:[eE][+-]?\d+)?(?:[-–—]?\s*${UNIT_WORD}(?:\s+${UNIT_WORD}){0,3})?`;
const PREVIOUS_ENDPOINT = new RegExp(String.raw`(?:\bbetween\s+${ENDPOINT}\s+and|${ENDPOINT}\s*(?:[-–—]?\s*\b(?:to|or)\b|[-–—]))\s*$`, "iu");
const NEXT_ENDPOINT = new RegExp(String.raw`^\s*(?:[-–—]?[\p{L}%°]+\s*)?(?:\b(to|or)\s+|[-–—]\s*)${ENDPOINT}`, "iu");
const TRAILING_QUALIFIER = /^\s*(?:,\s*)?(?:\+|[-–—]?\s*ish\b|plus\b|approx(?:\.|imately\b|\b)|roughly\b|more or less\b|give or take\b|or\s+(?:so|more|less|fewer)\b|(?:hundred|thousand|million|billion|trillion)\b)/iu;
const RATE_DENOMINATOR = /^\s*(?:,\s*)?(?:per\b|each\b|(?:an?\s+|\/\s*)(?:night|day|hour|hr|week|wk|month|mo|year|yr)s?\b)/iu;
const TRANSITION = String.raw`\b(?:went|changed|rose|fell|increased|decreased|dropped|moved|shifted|climbed)\s+from`;
const TRANSITION_FROM = new RegExp(String.raw`${TRANSITION}\s*$`, "iu");
const TRANSITION_TO = new RegExp(String.raw`${TRANSITION}\s+${ENDPOINT}\s+to\s*$`, "iu");

function isQualifiedQuantity(text: string, start: number, end: number): boolean {
  const prefix = text.slice(Math.max(0, start - 96), start);
  const before = prefix.replace(/(?:\p{Sc}+|\b[A-Z]{3})\s*$/u, "");
  const after = text.slice(end, end + 96);
  if (QUANTITY_QUALIFIER.test(before) || TRAILING_QUALIFIER.test(after)) return true;
  if ((/\p{Sc}\s*$/u.test(prefix) || /^\p{Sc}/u.test(text[start] ?? "")) && /^\s*[kmb]\b/iu.test(after)) return true;
  if (PREVIOUS_ENDPOINT.test(before) && !TRANSITION_TO.test(before)) return true;
  const next = NEXT_ENDPOINT.exec(after);
  return next !== null && (next[1]?.toLowerCase() !== "to" || !TRANSITION_FROM.test(before));
}

function hasQualifiedQuantity(text: string, meter?: SourceSemanticResourceLedger): boolean {
  return extractCompleteNumericTokens(text, meter).some(({ start, end }) => isQualifiedQuantity(text, start, end));
}

function quantityClauses(source: StateSource) {
  let cursor = 0, byte = source.start_byte;
  return citedClauses(source.text, (preceding) => !isAssertedClause(preceding)).map(({ start, end, text }) => {
    const clauseStart = byte + Buffer.byteLength(source.text.slice(cursor, start));
    cursor = end;
    byte = clauseStart + Buffer.byteLength(text);
    return { text, clauseStart, clauseEnd: byte };
  });
}

function measureGrounding(
  measure: ObservationMeasure, unit: string, decimal: string, position: Scalar["position"] | undefined,
  valueQuote: string | undefined, evidence: StateEvidence, meter?: SourceSemanticResourceLedger
): MeasureGrounding {
  const { source, spans } = evidence;
  const { text, interval, citedInterval } = normalizeSource(evidence, false, meter);
  const quotes = valueQuote === undefined ? undefined
    : findUnsplitQuoteCodeRanges({ text: source.text, rel_start: source.start_byte }, valueQuote, meter)
        .filter(({ relStart, relEnd }) => spans.some(({ abs_start, abs_end }) => abs_start <= relStart && relEnd <= abs_end));
  const positions = position === undefined ? ["suffix", "prefix"] as const : [position];
  const clauses = DOLLAR_UNIT.test(unit) || DURATION_UNIT.test(unit) ? quantityClauses(source) : [];
  let sourceBytes: Buffer | undefined;
  let result: MeasureGrounding = "ungrounded";
  for (const { start, end, value: numericValue } of extractCompleteNumericTokens(text, meter)) {
    if (numericValue !== measure.value || canonicalDecimalLiteral(text.slice(start, end)) !== decimal) continue;
    const token = interval(start, end);
    if (token === undefined || (quotes !== undefined && !quotes.some(({ relStart, relEnd }) => relStart <= token.start && token.end <= relEnd))) {
      continue;
    }
    if (citedInterval(start, end) !== undefined && isQualifiedQuantity(text, start, end)) return "bounded";
    for (const position of positions) {
      const range = sourceScalarRange(text, start, end, unit, position);
      if (range === undefined || !hasLiteralBoundaries(text, ...range, source, true)) continue;
      const bytes = citedInterval(...range);
      if (bytes === undefined) continue;
      if (isQualifiedQuantity(text, ...range)) return "bounded";
      const symbol = text[range[0]] === "$" && DOLLAR_UNIT.test(unit);
      if ((symbol || text[end] === "-") &&
          (/[+-]/u.test(text[start] ?? "") || /(?:[+\-−–—]|\d\/)$/u.test(text.slice(Math.max(0, range[0] - 2), range[0])))) continue;
      sourceBytes ??= Buffer.from(source.text, "utf8");
      const literal = sourceBytes.toString("utf8", bytes.start - source.start_byte, bytes.end - source.start_byte);
      const clause = clauses.find(({ clauseStart, clauseEnd }) => clauseStart <= bytes.start && bytes.end <= clauseEnd);
      const before = clause === undefined || !isAssertedClause(clause.text) ? ""
        : sourceBytes.toString("utf8", clause.clauseStart - source.start_byte, bytes.start - source.start_byte);
      const relation = symbol ? MONEY_PREDICATE.exec(before)?.[1] : undefined;
      if (symbol && (relation === undefined || OTHER_DOLLAR.test(text.slice(range[1], range[1] + 40)))) continue;
      const tail = clause === undefined ? "" : sourceBytes.toString("utf8", bytes.end - source.start_byte, clause.clauseEnd - source.start_byte);
      const rate = RATE_DENOMINATOR.test(text.slice(range[1], range[1] + 96)) ||
        /\b(?:each|per)\b/iu.test(tail);
      if (rate && measure.kind === "extensive") return "non_additive";
      const currency = relation === undefined || clause === undefined ? undefined : {
        relation, tail, clauseStart: clause.clauseStart, clauseEnd: clause.clauseEnd,
        additive: relation.toLowerCase() !== "cost" && !rate
      };
      result = { literal, unit: symbol ? "USD" : measure.unit, currency,
        duration: text[end] === "-" && DURATION_UNIT.test(unit) && ELAPSED_ACTIVITY.test(before) };
    }
  }
  return result;
}

export function groundObservationMeasure(
  measure: ObservationMeasure, valueQuote: string | undefined, evidence: StateEvidence, meter?: SourceSemanticResourceLedger
): MeasureGrounding {
  const unit = normalizeUnit(measure.unit);
  if (!unit) return "ungrounded";
  return measureGrounding(measure, unit, canonicalDecimalLiteral(String(measure.value)), undefined, valueQuote, evidence, meter);
}

/** Finds either a numeric quote or its grounded quantity spelling with the cited unit. */
export function findMatchingNumericQuoteText(
  text: string, quote: string, target: number, meter?: SourceSemanticResourceLedger
): string | undefined;
export function findMatchingNumericQuoteText(
  evidence: StateEvidence & { measure: ObservationMeasure }, quote?: string
): MeasureGrounding;
export function findMatchingNumericQuoteText(
  source: string | (StateEvidence & { measure: ObservationMeasure }), quote?: string, target?: number, meter?: SourceSemanticResourceLedger
): string | undefined | MeasureGrounding {
  if (typeof source !== "string") return groundObservationMeasure(source.measure, quote, source);
  return quote === undefined || target === undefined ? undefined : findNumericLiteral(source, quote, target, meter);
}

/** Returns the witnessed display, null for a bounded literal nominated as exact, or undefined for an unwitnessed state. */
export function groundStateValue(
  operand: StateOperand, evidence: readonly StateEvidence[], meter?: SourceSemanticResourceLedger
): string | null | undefined {
  const { state_value: proposed, measure, value_quote: valueQuote } = operand;
  if (proposed === undefined) return undefined;
  meter?.charge(Math.max(1, Math.ceil(proposed.length / 64)), proposed.length * 4, "state value normalization");
  const value = normalizeLiteral(proposed);
  if (!value) return undefined;
  const unit = measure === undefined ? "" : normalizeUnit(measure.unit);
  const scalar = measure === undefined ? undefined : scalarState(value, unit, meter);
  if (measure !== undefined) {
    const decimal = canonicalDecimalLiteral(String(measure.value));
    if (!unit || (scalar !== undefined && (scalar.decimal !== decimal || (scalar.unit && scalar.unit !== unit)))) return undefined;
    const position = scalar?.unit ? scalar.position : undefined;
    if (!evidence.some((item) => typeof measureGrounding(measure, unit, decimal, position, valueQuote, item, meter) === "object")) return undefined;
  }
  for (const item of evidence) {
    const display = findLiteralDisplay(value, item, meter);
    if (display === null) return null;
    if (display !== undefined) {
      // Markdown escapes and whitespace can expand a match beyond the wire field's size limit.
      return GroundedObservationSchema.shape.state_value.safeParse(display).success ? display : proposed;
    }
  }
  if (measure === undefined && !hasQualifiedQuantity(value, meter)) {
    const nominated = scalarState(value, "", meter);
    if (nominated !== undefined && evidence.some((item) => {
      const { text, citedInterval } = normalizeSource(item, false, meter);
      return extractCompleteNumericTokens(text, meter).some(({ start, end }) =>
        citedInterval(start, end) !== undefined && canonicalDecimalLiteral(text.slice(start, end)) === nominated.decimal &&
        isQualifiedQuantity(text, start, end));
    })) return null;
  }
  return scalar === undefined ? undefined : proposed;
}
