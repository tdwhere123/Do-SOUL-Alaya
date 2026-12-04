import type {
  GroundedObservation, IssuedSpanEntry, ObservationMeasure, SourceExposureDescriptor, SourceSemanticResourceLedger
} from "@do-soul/alaya-protocol";
import { canonicalDecimalLiteral, extractCompleteNumericTokens, findUnsplitQuoteCodeRanges } from "./numeric-quote-grounding.js";

type StateOperand = Pick<GroundedObservation, "state_value" | "measure"> & Readonly<{ value_quote?: string }>;
type StateSpan = Pick<IssuedSpanEntry, "text" | "abs_start" | "abs_end">;
type StateSource = Pick<SourceExposureDescriptor, "text" | "start_byte" | "more_after">;
type Scalar = Readonly<{ decimal: string; unit: string; position: "prefix" | "suffix" }>;

const LITERAL_PART = /\\([!-/:-@\[-`{-~])|\s+|./gsu;
const PROSE = /^[\p{L}\p{M} ]+$/u;
const WORD = /[\p{L}\p{M}\p{N}_@]/u;
const CJK = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u;
const PERCENT = /^(?:%|percent)$/iu;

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
  const prefix = normalizeUnit(value.slice(0, token.start));
  const suffix = normalizeUnit(value.slice(token.end));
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

function normalizeSource(source: StateSource, prose: boolean, meter?: SourceSemanticResourceLedger) {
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
  return {
    text,
    interval(start: number, end: number) {
      const a = offsets[start] ?? -1, b = offsets[end] ?? -1;
      return a < 0 || b <= a ? undefined : { start: source.start_byte + a, end: source.start_byte + b };
    }
  };
}

function hasLiteralBoundaries(
  text: string, start: number, end: number, source: StateSource, allowUnspacedCjk: boolean
): boolean {
  const left = text.slice(Math.max(0, start - 3), start), right = text.slice(end, end + 3);
  const wordEdge = (ch: string) => WORD.test(ch) && !(allowUnspacedCjk && CJK.test(ch));
  // A terminal connector may belong to a token that continues outside the retained bytes.
  if (source.start_byte > 0 && start <= 1 && /^[.,-]?$/u.test(left)) return false;
  if (source.more_after !== false && text.length - end <= 1 && /^[.,-]?$/u.test(right)) return false;
  if ((/\d,$/u.test(left) && /^\d/u.test(text.slice(start, start + 1))) ||
      (/\d$/u.test(text.slice(end - 1, end)) && /^,\d/u.test(right))) return false;
  return !wordEdge(left.match(/[\s\S]$/u)?.[0] ?? "") && !wordEdge(right.match(/^[\s\S]/u)?.[0] ?? "") &&
    !/[\p{L}\p{M}\p{N}_@][.-]$/u.test(left) && !/^[.-][\p{L}\p{M}\p{N}_@]/u.test(right);
}

function sourceScalarRange(
  text: string, start: number, end: number, unit: string, position: Scalar["position"]
): readonly [number, number] | undefined {
  const spellings = unit === "%" ? ["%", "percent"] : [unit];
  const matches = (at: number, spelling: string) => {
    const sourceUnit = text.slice(at, at + spelling.length);
    return unit === "%" ? PERCENT.test(sourceUnit) : sourceUnit === spelling;
  };
  if (position === "prefix") {
    const unitEnd = text[start - 1] === " " ? start - 1 : start;
    const spelling = spellings.find((u) => unitEnd >= u.length && matches(unitEnd - u.length, u));
    return spelling === undefined ? undefined : [unitEnd - spelling.length, end];
  }
  const unitStart = text[end] === " " ? end + 1 : end;
  const spelling = spellings.find((u) => matches(unitStart, u));
  return spelling === undefined ? undefined : [start, unitStart + spelling.length];
}

/** The enclosing text establishes token boundaries. Only a match contained in a cited span supplies evidence. */
export function isStateValueGrounded(
  operand: StateOperand, spans: readonly StateSpan[], source: StateSource, meter?: SourceSemanticResourceLedger
): boolean {
  if (operand.state_value === undefined) return true;
  meter?.charge(Math.max(1, Math.ceil(operand.state_value.length / 64)), operand.state_value.length * 4, "state value normalization");
  const value = normalizeLiteral(operand.state_value);
  if (!value) return false;
  const measure = operand.measure;
  const unit = measure === undefined ? "" : normalizeUnit(measure.unit);
  const scalar = measure === undefined ? undefined : scalarState(value, unit, meter);
  if (scalar !== undefined && (!unit || (scalar.unit && scalar.unit !== unit) ||
      scalar.decimal !== canonicalDecimalLiteral(String(measure?.value)))) return false;
  const prose = PROSE.test(value);
  const { text, interval } = normalizeSource(source, prose, meter);
  const cited = (start: number, end: number) => {
    const bytes = interval(start, end);
    return bytes !== undefined && spans.some((span) => span.abs_start <= bytes.start && bytes.end <= span.abs_end);
  };
  if (scalar === undefined) {
    return findUnsplitQuoteCodeRanges({ text, rel_start: 0 }, prose ? foldProse(value) : value, meter).some(({ start, end }) =>
      cited(start, end) && hasLiteralBoundaries(text, start, end, source, prose));
  }
  const quotes = operand.value_quote === undefined ? undefined
    : findUnsplitQuoteCodeRanges({ text: source.text, rel_start: source.start_byte }, operand.value_quote, meter)
        .filter(({ relStart, relEnd }) => spans.some(({ abs_start, abs_end }) => abs_start <= relStart && relEnd <= abs_end));
  return extractCompleteNumericTokens(text, meter).some(({ start, end, value: numericValue }) => {
    if (numericValue !== measure?.value || canonicalDecimalLiteral(text.slice(start, end)) !== scalar.decimal) return false;
    const token = interval(start, end);
    if (token === undefined || (quotes !== undefined && !quotes.some(({ relStart, relEnd }) => relStart <= token.start && token.end <= relEnd))) {
      return false;
    }
    const positions = scalar.unit ? [scalar.position] : ["suffix", "prefix"] as const;
    return positions.some((position) => {
      const range = sourceScalarRange(text, start, end, unit, position);
      return range !== undefined && cited(...range) && hasLiteralBoundaries(text, ...range, source, true);
    });
  });
}
