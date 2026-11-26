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
const OWNER_SPLIT = new RegExp(
  [
    String.raw`(?:[,;]|\b(?:while|whereas|but|and)\s+)\s*(?=${PERSON}(?:'s\b|\s+(?:${OWNER_VERB})\b))`,
    String.raw`(?:[,;]|\b(?:while|whereas|but)\s+)\s*(?=${PERSON}(?:\s*(?:,\s*|\s+and\s+)\s*${PERSON})*\s+(?:${POST_OWNER})\b)`,
    String.raw`(?<=(?:${POST_OWNER})\s+${PERSON})(?:\s*,\s*|\s+)(?:and|but|while|whereas)\s+`
  ].join("|"),
  "giu"
);
const POST_OWNER_SPAN = new RegExp(String.raw`\b(?:${POST_OWNER})\s+[\p{L}][\p{L}'-]*\b`, "giu");

export function peelParens(text: string): { readonly host: string; readonly inner: readonly string[] } {
  const inner: string[] = [];
  const host = text.replaceAll(/\(([^)]*)\)/gu, (_all, body: string) => {
    inner.push(body);
    return " ";
  });
  return { host, inner };
}

export function splitSentences(text: string): string[] {
  return text.split(/(?<=[.!?;])(?:\s+|$)/u)
    .flatMap((part) => part.split(/\n+/u))
    .map((part) => part.trim())
    .filter((part) => part.length > 0);
}

export function splitOwnerClauses(text: string): string[] {
  return splitSentences(text).flatMap((sentence) => {
    OWNER_SPLIT.lastIndex = 0;
    return sentence.split(OWNER_SPLIT).map((row) => row.trim()).filter((row) => row.length > 0);
  });
}

export function splitAttributionClauses(text: string): string[] {
  return splitSentences(text).flatMap((sentence) => {
    const { host, inner } = peelParens(sentence);
    return [host, ...inner].flatMap((part) => {
      OWNER_SPLIT.lastIndex = 0;
      return part.split(OWNER_SPLIT).map((row) => row.trim()).filter((row) => row.length > 0);
    });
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

export function listTail(sentence: string): string {
  const colon = sentence.indexOf(":");
  if (colon >= 0) return sentence.slice(colon + 1);
  const named = /\bnamed\s+(.+)$/iu.exec(sentence);
  return named?.[1] ?? sentence;
}

export function polarityItems(sentence: string): readonly PolarityItem[] {
  const { host, inner } = peelParens(sentence);
  return [...splitList(listTail(host)), ...inner.flatMap(splitList)].map((text) => ({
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
