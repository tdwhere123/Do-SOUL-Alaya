const NEGATION = /\b(?:not|never|no|without|except|excluding|neither|didn't|did not|didnt|n't)\b/iu;
const PRONOUN = /\b(?:she|he|they|her|his|their)\b/iu;
const MONTH = "january|february|march|april|may|june|july|august|september|october|november|december";
export const TIME_PHRASE = new RegExp(
  String.raw`\b(?:yesterday|today|tomorrow|last week|this week|two weeks ago|a week ago|\d{4}-\d{2}-\d{2}|(?:${MONTH})\s+\d{1,2}(?:st|nd|rd|th)?(?:,\s*\d{4})?)\b`,
  "giu"
);

export type PolarityItem = {
  readonly text: string;
  readonly negated: boolean;
};

export const OWNER_VERB = String.raw`has|have|had|owns|got|gets|get|received|brought|keeps|(?:hosted|owned|adopted|kept|named)(?!\s+by\b)`;
export const POST_OWNER = String.raw`belong(?:s|ed)?\s+to|(?:(?:is|are|was|were|be|been)\s+)?(?:owned|hosted|adopted|kept)\s+by`;
const PERSON = String.raw`[\p{L}][\p{L}'-]*`;
const NOUN_LIST_PASSIVE = String.raw`${PERSON}(?:\s*(?:,\s*(?:and\s+)?|\s+and\s+)\s*${PERSON})*\s+(?:${POST_OWNER})\b`;
const ACTIVE_PRE_OWNER = new RegExp(
  String.raw`(?:[,;](?:\s*(?:and|but|while|whereas)\b)?|\b(?:while|whereas|but|and)\b)\s*(?=${PERSON}(?:'s\b|\s+(?:${OWNER_VERB})\b))`,
  "giu"
);
const COMPLETED_PASSIVE = new RegExp(
  String.raw`(?<=\b(?:${POST_OWNER})\s+${PERSON})(?:\s*,\s*|\s+)(?:and|but|while|whereas)\s+`,
  "giu"
);
const PASSIVE_NOUN_LIST = new RegExp(
  String.raw`(?:[,;](?:\s*(?:and|but|while|whereas)\b)?|\b(?:while|whereas|but)\b)\s*(?=${NOUN_LIST_PASSIVE})`,
  "giu"
);
export const OWNER_NAME = new RegExp(
  String.raw`\b([\p{L}][\p{L}'-]*)(?:'s|\s+(?:${OWNER_VERB}))\b`,
  "giu"
);
export const POST_OWNER_NAME = new RegExp(
  String.raw`\b(?:${POST_OWNER})\s+([\p{L}][\p{L}'-]*)\b`,
  "giu"
);
const POST_OWNER_SPAN = new RegExp(String.raw`\b(?:${POST_OWNER})\s+[\p{L}][\p{L}'-]*\b`, "giu");

export function hasOwnerPredicate(text: string): boolean {
  return new RegExp(OWNER_NAME.source, "iu").test(text) || new RegExp(POST_OWNER_NAME.source, "iu").test(text);
}

function nextClauseCut(span: string): { readonly at: number; readonly right: number } | null {
  const cuts: { readonly at: number; readonly right: number }[] = [];
  for (const match of span.matchAll(ACTIVE_PRE_OWNER)) {
    if ((match.index ?? 0) === 0) continue;
    cuts.push({ at: match.index ?? 0, right: (match.index ?? 0) + match[0].length });
  }
  for (const match of span.matchAll(COMPLETED_PASSIVE)) {
    cuts.push({ at: match.index ?? 0, right: (match.index ?? 0) + match[0].length });
  }
  for (const match of span.matchAll(PASSIVE_NOUN_LIST)) {
    if ((match.index ?? 0) === 0) continue;
    if (!hasOwnerPredicate(span.slice(0, match.index))) continue;
    cuts.push({ at: match.index ?? 0, right: (match.index ?? 0) + match[0].length });
  }
  if (cuts.length === 0) return null;
  return cuts.reduce((best, cut) => (cut.at < best.at || (cut.at === best.at && cut.right < best.right) ? cut : best));
}

export function splitClauseSpan(span: string): string[] {
  const parts: string[] = [];
  let rest = span.trim();
  while (rest.length > 0) {
    const cut = nextClauseCut(rest);
    if (cut === null) {
      parts.push(rest);
      break;
    }
    const left = rest.slice(0, cut.at).trim();
    if (left.length > 0) parts.push(left);
    rest = rest.slice(cut.right).trim();
  }
  return parts;
}

export function peelParens(text: string): { readonly host: string; readonly inner: readonly string[] } {
  const inner: string[] = [];
  const host = text.replaceAll(/\(([^)]*)\)/gu, (_all, body: string) => {
    inner.push(body);
    return " ";
  });
  return { host, inner };
}

export function splitSentences(text: string): string[] {
  const parts: string[] = [];
  let start = 0;
  let depth = 0;
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index]!;
    if (char === "(") {
      depth += 1;
      continue;
    }
    if (char === ")") {
      depth = Math.max(0, depth - 1);
      continue;
    }
    if (depth !== 0) continue;
    const isBreak = char === "\n" || (/[.!?;]/u.test(char) && (text[index + 1] === undefined || /\s/u.test(text[index + 1]!)));
    if (!isBreak) continue;
    const end = char === "\n" ? index : index + 1;
    const part = text.slice(start, end).trim();
    if (part.length > 0) parts.push(part);
    start = end;
    while (start < text.length && /\s/u.test(text[start]!)) start += 1;
    index = start - 1;
  }
  const tail = text.slice(start).trim();
  if (tail.length > 0) parts.push(tail);
  return parts;
}

export function splitAttributionClauses(text: string): string[] {
  return splitSentences(text).flatMap((sentence) => {
    const { host, inner } = peelParens(sentence);
    return [
      ...splitClauseSpan(host),
      ...inner.flatMap((body) => splitSentences(body).flatMap(splitClauseSpan))
    ];
  });
}

export function hasToken(haystack: string, needle: string): boolean {
  const escaped = needle.replaceAll(/[.*+?^${}()|[\]\\]/gu, "\\$&");
  return new RegExp(`(?<![\\p{L}\\p{N}_])${escaped}(?![\\p{L}\\p{N}_])`, "iu").test(haystack);
}

export function splitList(text: string): string[] {
  return text.split(/\s*,\s*|\s+and\s+|\s+&\s+/iu)
    .map((part) => part.replace(/^(?:and|&)\s+/iu, "").trim())
    .filter((part) => part.length > 0);
}

export function isNegated(text: string): boolean {
  return NEGATION.test(text);
}

function afterColonOrNamed(sentence: string): string {
  const colon = sentence.indexOf(":");
  if (colon >= 0) return sentence.slice(colon + 1);
  const named = /\bnamed\s+(.+)$/iu.exec(sentence);
  return named?.[1] ?? sentence;
}

export function listTail(sentence: string): string {
  return afterColonOrNamed(sentence).replace(new RegExp(
    String.raw`^[\p{L}][\p{L}'-]*\s+(?:also\s+)?(?:${OWNER_VERB})\s+`,
    "iu"
  ), "");
}

export function polarityItems(sentence: string): readonly PolarityItem[] {
  const { host, inner } = peelParens(sentence);
  return [
    ...splitClauseSpan(host),
    ...inner.flatMap((body) => splitSentences(body).flatMap(splitClauseSpan))
  ].flatMap((clause) => splitList(afterColonOrNamed(clause))).map((text) => ({
    text,
    negated: NEGATION.test(text)
  }));
}

export function sentenceHasPronoun(sentence: string): boolean {
  return PRONOUN.test(sentence);
}

export function collectTimePhrases(text: string): string[] {
  TIME_PHRASE.lastIndex = 0;
  return [...text.matchAll(TIME_PHRASE)].map((match) => match[0]!.toLowerCase());
}

const DISCOURSE_PREFIX = /^(?:thus|therefore|however|overall|in summary|specifically|first|second|finally|moreover|furthermore|accordingly)\b[,:]?\s*/iu;
const CALENDAR = new RegExp(
  String.raw`\b(?:${MONTH})\s+\d{1,2}(?:st|nd|rd|th)?(?:,\s*\d{4})?\b`,
  "giu"
);
const DISCOURSE_WORDS = new Set([
  "thus", "therefore", "however", "overall", "specifically", "first", "second", "finally",
  "moreover", "furthermore", "accordingly", "summary"
]);

export function stripListNoise(text: string): string {
  return text
    .replace(DISCOURSE_PREFIX, " ")
    .replace(CALENDAR, " ")
    .replace(POST_OWNER_SPAN, " ")
    .replaceAll(/\b\d{4}-\d{2}-\d{2}\b/gu, " ")
    .replaceAll(/\bR\d+\b/gu, " ")
    .replaceAll(/\b\d+\b/gu, " ");
}

export function looksLikeListedName(item: string, stop: ReadonlySet<string>): boolean {
  const cleaned = stripListNoise(item.replace(NEGATION, " ")).replaceAll(/[^ \p{L}\p{N}-]/gu, " ").trim();
  if (cleaned.length === 0) return false;
  const words = cleaned.toLowerCase().split(/\s+/u).filter((word) =>
    word.length > 0 && !stop.has(word) && !DISCOURSE_WORDS.has(word)
  );
  return words.length > 0 && words.length <= 3;
}
