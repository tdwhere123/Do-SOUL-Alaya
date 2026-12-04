import type { IssuedSpanEntry, SourceSemanticResourceLedger } from "@do-soul/alaya-protocol";

const NUMERIC_LITERAL_RE = /[-+]?(?:(?:\d+(?:,\d{3})+|\d+)(?:\.\d+)?|\.\d+)(?:[eE][-+]?\d+)?/gu;
const UNSPACED_SCRIPT_RE = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\p{Script=Thai}\p{Script=Lao}\p{Script=Khmer}\p{Script=Myanmar}]/u;

export type NumericSpanToken = Readonly<{ start: number; end: number; value: number }>;
export type QuoteCodeRange = Readonly<{ relStart: number; relEnd: number; start: number; end: number; spanTokens: readonly NumericSpanToken[] }>;

/** Relative-tolerance numeric equality used for grounding measure values in source literals. */
export function exactNumericMatch(tokValue: number, targetVal: number): boolean {
  if (targetVal === 0 || tokValue === 0) return tokValue === 0 && targetVal === 0;
  if (Math.sign(tokValue) !== Math.sign(targetVal)) return false;
  return Math.abs(tokValue - targetVal) <= 1e-12 * Math.max(Math.abs(tokValue), Math.abs(targetVal));
}

function isIdentifierLetter(ch: string): boolean {
  return (ch === "_" || /\p{L}/u.test(ch)) && !UNSPACED_SCRIPT_RE.test(ch);
}

function hasTrailingIdentifierDigits(text: string, from: number): boolean {
  let sawIdLetter = false;
  for (let pos = from; pos < text.length; ) {
    const cp = text.codePointAt(pos)!;
    const ch = String.fromCodePoint(cp);
    pos += cp > 0xffff ? 2 : 1;
    if (isIdentifierLetter(ch)) {
      sawIdLetter = true;
      continue;
    }
    return sawIdLetter && /\p{Nd}/u.test(ch);
  }
  return false;
}

/** Extracts complete standalone numeric literal tokens (ignoring digits embedded in identifiers or decimals). */
export function extractCompleteNumericTokens(text: string, meter?: SourceSemanticResourceLedger): NumericSpanToken[] {
  meter?.charge(Math.max(1, Math.ceil(Math.max(1, text.length) / 64)), text.length * 2, "numeric token scan");
  const out: NumericSpanToken[] = [];
  for (const match of text.matchAll(NUMERIC_LITERAL_RE)) {
    let start = match.index;
    let raw = match[0];
    const end = start + raw.length;
    const prevSign = start > 0 ? text.slice(Math.max(0, start - 2), start).match(/[\s\S]$/u)?.[0] : undefined;
    if ((raw.startsWith("-") || raw.startsWith("+")) && prevSign !== undefined && (/\p{Nd}/u.test(prevSign) || isIdentifierLetter(prevSign) || prevSign === ")")) {
      start += 1;
      raw = raw.slice(1);
    }
    const prev = start > 0 ? text.slice(Math.max(0, start - 2), start).match(/[\s\S]$/u)?.[0] : undefined;
    if (prev !== undefined && (/\p{Nd}/u.test(prev) || isIdentifierLetter(prev) || prev === ".")) continue;
    const next = end < text.length ? text.slice(end, Math.min(text.length, end + 2)).match(/^[\s\S]/u)?.[0] : undefined;
    if (next !== undefined && (/\p{Nd}/u.test(next) || next === "_" || (next === "." && end + 1 < text.length && /\d/u.test(text[end + 1]!)))) continue;
    if (hasTrailingIdentifierDigits(text, end)) continue;
    const value = Number(raw.replace(/,/gu, ""));
    if (Number.isFinite(value)) out.push({ start, end, value });
  }
  return out;
}

/** Allows equivalent scalar formatting only for an already verified measure and its source unit. */
export function matchesGroundedScalarMeasure(
  value: string, source: string, verifiedMeasureValue: number, meter?: SourceSemanticResourceLedger
): boolean {
  const token = extractCompleteNumericTokens(value, meter)[0];
  if (token === undefined || token.start !== 0 || !exactNumericMatch(token.value, verifiedMeasureValue)) return false;
  const suffix = value.slice(token.end).trim();
  const percent = /^(?:%|percent)$/iu.test(suffix);
  if (suffix !== "" && !percent) return false;
  const digits = value.slice(0, token.end).replace(/,/gu, "");
  return extractCompleteNumericTokens(source, meter).some((sourceToken) =>
    source.slice(sourceToken.start, sourceToken.end).replace(/,/gu, "") === digits &&
    (!percent || /^\s*(?:%|percent(?![\p{L}\p{M}\p{N}_]))/iu.test(source.slice(sourceToken.end)))
  );
}

/** Linear-time UTF-8-boundary-verified KMP matcher for quote substrings inside a span. */
function findUtf8QuoteMatchesLinear(
  span: Pick<IssuedSpanEntry, "text" | "rel_start">,
  quote: string,
  meter?: SourceSemanticResourceLedger
): readonly Readonly<{ relStart: number; relEnd: number; start: number; end: number }>[] {
  meter?.charge(Math.max(1, Math.ceil(Math.max(1, quote.length) / 64)), quote.length * 2, "quote validation");
  const quoteBytes = Buffer.from(quote, "utf8");
  if (quoteBytes.length === 0 || quoteBytes.toString("utf8") !== quote || quote.trim().length === 0) return [];
  const text = span.text, n = text.length, m = quote.length;
  if (m > n) return [];
  const spanBytes = Buffer.from(text, "utf8");
  meter?.charge(Math.max(1, Math.ceil((spanBytes.length + quoteBytes.length) / 64)), spanBytes.length + (n + 1) * 4 + m * 4, "quote span scan");
  const cuToRelByte = new Int32Array(n + 1).fill(-1);
  let cu = 0;
  for (let b = 0; b < spanBytes.length && cu <= n; ) {
    cuToRelByte[cu] = span.rel_start + b;
    const lead = spanBytes[b]!;
    if (lead < 0x80) { b += 1; cu += 1; }
    else if (lead < 0xe0) { b += 2; cu += 1; }
    else if (lead < 0xf0) { b += 3; cu += 1; }
    else { b += 4; cu += 2; }
  }
  if (cu === n) cuToRelByte[n] = span.rel_start + spanBytes.length;
  const pi = new Int32Array(m);
  for (let i = 1, q = 0; i < m; i += 1) {
    while (q > 0 && quote.charCodeAt(q) !== quote.charCodeAt(i)) q = pi[q - 1]!;
    if (quote.charCodeAt(q) === quote.charCodeAt(i)) q += 1;
    pi[i] = q;
  }
  const out: Array<{ relStart: number; relEnd: number; start: number; end: number }> = [];
  for (let i = 0, q = 0; i < n; i += 1) {
    const ch = text.charCodeAt(i);
    while (q > 0 && quote.charCodeAt(q) !== ch) q = pi[q - 1]!;
    if (quote.charCodeAt(q) === ch) q += 1;
    if (q === m) {
      const start = i - m + 1, end = i + 1;
      const relStart = cuToRelByte[start]!, relEnd = cuToRelByte[end]!;
      if (relStart >= 0 && relEnd >= 0) {
        meter?.charge(1, 32, "quote match hit");
        out.push({ relStart, relEnd, start, end });
      }
      q = pi[q - 1]!;
    }
  }
  return out;
}

/** Finds UTF-8 quote matches in `span` that do not bisect any complete numeric token. */
export function findUnsplitQuoteCodeRanges(
  span: Pick<IssuedSpanEntry, "text" | "rel_start">,
  quote: string,
  meter?: SourceSemanticResourceLedger
): QuoteCodeRange[] {
  const occs = findUtf8QuoteMatchesLinear(span, quote, meter);
  if (occs.length === 0) return [];
  const spanTokens = extractCompleteNumericTokens(span.text, meter);
  const ranges: QuoteCodeRange[] = [];
  let leftIdx = 0, rightIdx = 0;
  for (const occ of occs) {
    while (leftIdx < spanTokens.length && spanTokens[leftIdx]!.end <= occ.start) leftIdx += 1;
    while (rightIdx < spanTokens.length && spanTokens[rightIdx]!.end <= occ.end) rightIdx += 1;
    const splitsLeft = leftIdx < spanTokens.length && spanTokens[leftIdx]!.start < occ.start;
    const splitsRight = rightIdx < spanTokens.length && spanTokens[rightIdx]!.start < occ.end;
    if (!splitsLeft && !splitsRight) ranges.push({ ...occ, spanTokens });
  }
  return ranges;
}

/** Returns true iff any unsplit quote range contains a complete numeric token matching `targetVal`. */
export function rangesContainNumericTarget(ranges: readonly QuoteCodeRange[], targetVal: number): boolean {
  if (ranges.length === 0) return false;
  const matching = ranges[0]!.spanTokens.filter((t) => exactNumericMatch(t.value, targetVal));
  if (matching.length === 0) return false;
  let mIdx = 0;
  for (const r of ranges) {
    while (mIdx < matching.length && matching[mIdx]!.start < r.start) mIdx += 1;
    if (mIdx < matching.length && matching[mIdx]!.end <= r.end) return true;
  }
  return false;
}

/** Returns `quote` iff `quote` occurs in `text` as a valid UTF-8 non-whitespace substring without splitting any numeric token. */
export function findUnsplitQuoteText(
  text: string,
  quote: string,
  meter?: SourceSemanticResourceLedger
): string | undefined {
  return findUnsplitQuoteCodeRanges({ text, rel_start: 0 }, quote, meter).length > 0 ? quote : undefined;
}

/** Returns `quote` iff an unsplit occurrence of `quote` in `text` contains a complete numeric token matching `targetValue`. */
export function findMatchingNumericQuoteText(
  text: string,
  quote: string,
  targetValue: number,
  meter?: SourceSemanticResourceLedger
): string | undefined {
  const ranges = findUnsplitQuoteCodeRanges({ text, rel_start: 0 }, quote, meter);
  return rangesContainNumericTarget(ranges, targetValue) ? quote : undefined;
}
