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

export const OWNER_VERB = String.raw`has|have|had|owns|got|gets|get|received|brought|keeps|(?:hosted|owned|adopted|kept)(?!\s+by\b)`;
export const POST_OWNER = String.raw`belong(?:s|ed)?\s+to|(?:(?:is|are|was|were|be|been)\s+)?(?:owned|hosted|adopted|kept)\s+by`;
const WB_LEFT = String.raw`(?<![\p{L}\p{N}_])`;
const WB_RIGHT = String.raw`(?![\p{L}\p{N}_])`;
const PERSON = String.raw`(?:(?i:she|he|they)|\p{Lu}[\p{L}'-]*)`;
const CONJ = String.raw`(?i:and|but|while|whereas)`;
const NOUN_LIST_PASSIVE = String.raw`${WB_LEFT}${PERSON}(?:\s*(?:,\s*(?:(?i:and)${WB_RIGHT}\s+)?|\s+(?i:and)\s+)\s*${PERSON})*\s+(?i:${POST_OWNER})${WB_RIGHT}`;
const ACTIVE_PRE_OWNER = new RegExp(
  String.raw`(?:[,;](?:\s*${CONJ}${WB_RIGHT})?|${WB_LEFT}${CONJ}${WB_RIGHT})\s*(?=${WB_LEFT}${PERSON}(?:'s${WB_RIGHT}|\s+(?i:${OWNER_VERB})${WB_RIGHT}))`,
  "gu"
);
const COMPLETED_PASSIVE = new RegExp(
  String.raw`(?<=${WB_LEFT}(?i:${POST_OWNER})\s+${PERSON}${WB_RIGHT})(?:\s*,\s*|\s+)${CONJ}\s+`,
  "gu"
);
const PASSIVE_NOUN_LIST = new RegExp(
  String.raw`(?:[,;](?:\s*${CONJ}${WB_RIGHT})?|${WB_LEFT}(?i:while|whereas|but)${WB_RIGHT})\s*(?=${NOUN_LIST_PASSIVE})`,
  "gu"
);
export const OWNER_NAME = new RegExp(
  String.raw`${WB_LEFT}(\p{Lu}[\p{L}'-]*)(?:'s${WB_RIGHT}|\s+(?i:${OWNER_VERB})${WB_RIGHT})`,
  "gu"
);
export const POST_OWNER_NAME = new RegExp(
  String.raw`${WB_LEFT}(?i:${POST_OWNER})\s+(\p{Lu}[\p{L}'-]*)${WB_RIGHT}`,
  "gu"
);
const POST_OWNER_SPAN = new RegExp(String.raw`${WB_LEFT}(?i:${POST_OWNER})\s+\p{Lu}[\p{L}'-]*${WB_RIGHT}`, "gu");

export function hasOwnerPredicate(text: string): boolean {
  return new RegExp(OWNER_NAME.source, "u").test(text) || new RegExp(POST_OWNER_NAME.source, "u").test(text);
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
    const isListOrdinalDot =
      char === "."
      && text[index + 1] !== undefined
      && /\s/u.test(text[index + 1]!)
      && /^\s*\d+$/u.test(text.slice(text.lastIndexOf("\n", index - 1) + 1, index));
    const isBreak = char === "\n"
      || (!isListOrdinalDot && /[.!?;]/u.test(char) && (text[index + 1] === undefined || /\s/u.test(text[index + 1]!)));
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

function pushSplitPart(parts: string[], raw: string): void {
  const cleaned = raw.trim().replace(/^(?:and|but|while|whereas)(?:\s+|$)/iu, "").trim();
  if (cleaned.length > 0) parts.push(cleaned);
}

export function splitAtDepthZero(text: string): string[] {
  const parts: string[] = [];
  let start = 0;
  let depth = 0;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i]!;
    if (ch === "(") { depth += 1; continue; }
    if (ch === ")") { depth = Math.max(0, depth - 1); continue; }
    if (depth !== 0) continue;
    const sepBreak = (ch === "," && !/^\s*\d{4}\b/u.test(text.slice(i + 1))) || ch === ";";
    const ampBreak = ch === "&" && (i === 0 || /\s/u.test(text[i - 1]!)) && (text[i + 1] === undefined || /\s/u.test(text[i + 1]!));
    if (sepBreak || ampBreak) {
      pushSplitPart(parts, text.slice(start, i));
      start = i + 1;
      continue;
    }
    const conj = /^(?:and|but|while|whereas)\b/iu.exec(text.slice(i));
    if (conj !== null && i > 0 && /\s/u.test(text[i - 1]!) && /\s/u.test(text[i + conj[0].length] ?? "")) {
      pushSplitPart(parts, text.slice(start, i));
      start = i + conj[0].length;
      i = start - 1;
    }
  }
  pushSplitPart(parts, text.slice(start));
  return parts;
}

export function peelTopLevelParens(text: string): { readonly host: string; readonly inner: readonly string[] } {
  const inner: string[] = [];
  let host = "";
  let depth = 0;
  let innerStart = -1;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i]!;
    if (ch === "(") {
      if (depth === 0) innerStart = i + 1;
      depth += 1;
    } else if (ch === ")" && depth > 0) {
      depth -= 1;
      if (depth === 0) {
        inner.push(text.slice(innerStart, i));
        host += " ";
      }
    } else if (depth === 0) {
      host += ch;
    }
  }
  if (depth > 0 && innerStart >= 0) host += text.slice(innerStart - 1);
  return { host: host.replaceAll(/\s+/gu, " ").trim(), inner };
}

export function expandParenEntityPart(part: string, hasEntity: (chunk: string) => boolean): string[] {
  const { host: rawHost, inner } = peelTopLevelParens(part);
  if (!inner.some(hasEntity)) return [part];
  let host = rawHost;
  const innerResults: string[] = [];
  for (const body of inner) {
    if (!hasEntity(body)) {
      if (body.trim().length > 0) host = `${host} (${body})`.trim();
      continue;
    }
    const subparts = splitSentences(body)
      .flatMap(splitAtDepthZero)
      .flatMap((sub) => expandParenEntityPart(sub, hasEntity));
    const firstEntityIdx = subparts.findIndex(hasEntity);
    const beforeFirst = firstEntityIdx < 0 ? subparts : subparts.slice(0, firstEntityIdx);
    const bodyEntities: string[] = [];
    if (firstEntityIdx >= 0) {
      for (const sub of subparts.slice(firstEntityIdx)) {
        if (!hasEntity(sub) && bodyEntities.length > 0) {
          bodyEntities[bodyEntities.length - 1] = `${bodyEntities[bodyEntities.length - 1]}, ${sub}`;
        } else {
          bodyEntities.push(sub);
        }
      }
    }
    if (beforeFirst.length > 0) {
      const qualifier = beforeFirst.join(", ");
      if (hasEntity(host)) host = `${host} (${qualifier})`.trim();
      else if (bodyEntities.length > 0) bodyEntities[0] = `${qualifier} ${bodyEntities[0]}`;
      else host = `${host} (${qualifier})`.trim();
    }
    innerResults.push(...bodyEntities);
  }
  return [...(host.length > 0 ? [host] : []), ...innerResults];
}

export function splitMultiEntityFragments(
  clause: string,
  hasEntity: (chunk: string) => boolean,
  countEntities: (chunk: string) => number
): string[] {
  const colon = splitTopLevelColon(clause);
  const target = colon !== null && colon.right.trim().length > 0 && !hasEntity(colon.left)
    ? colon.right
    : clause;
  if (countEntities(target) <= 1) return [target];
  const expanded = splitAtDepthZero(target).flatMap((part) => expandParenEntityPart(part, hasEntity));
  const merged: string[] = [];
  for (const part of expanded) {
    if (!hasEntity(part) && merged.length > 0) {
      merged[merged.length - 1] = `${merged[merged.length - 1]} and ${part}`;
    } else {
      merged.push(part);
    }
  }
  return merged;
}

export function splitTopLevelColon(text: string): { readonly left: string; readonly right: string } | null {
  let depth = 0;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i]!;
    if (ch === "(") depth += 1;
    else if (ch === ")") depth = Math.max(0, depth - 1);
    else if (ch === ":" && depth === 0) return { left: text.slice(0, i), right: text.slice(i + 1) };
  }
  return null;
}

const STRONG_ADDITIVE_DET = String.raw`another|one more|an additional|a second|a third|a fourth`;
const CLAUSE_VERB_OR_ADDITIVE = new RegExp(
  String.raw`(?<![\p{L}\p{N}_])(?:${OWNER_VERB}|${POST_OWNER}|is|are|was|were|be|been|being|am|do|does|did|can|could|will|would|shall|should|may|might|must|mentioned|said|noted|added|gained|bought|rescued|found|lives?|lived|${STRONG_ADDITIVE_DET})(?![\p{L}\p{N}_])`,
  "iu"
);
const COORD_BOUNDARY = /(?:[,;]\s*(?:and|but|while|whereas|plus|also|additionally)\b|\b(?:and|but|while|whereas|plus)\b|(?:—|--|\s-\s))/giu;
const TRAILING_RELATIVE = /\b(?:who|which|that|whom|whose)\b[\s\S]*$/iu;

function parenDepthAt(text: string, offset: number): number {
  let depth = 0;
  for (let i = 0; i < offset; i += 1) {
    if (text[i] === "(") depth += 1;
    else if (text[i] === ")") depth = Math.max(0, depth - 1);
  }
  return depth;
}

export function splitCountClauses(sentence: string): string[] {
  const candidates = [...sentence.matchAll(COORD_BOUNDARY)]
    .filter((match) => (match.index ?? 0) > 0 && parenDepthAt(sentence, match.index ?? 0) === 0);
  const parts: string[] = [];
  let start = 0;
  for (let i = 0; i < candidates.length; i += 1) {
    const match = candidates[i]!;
    const at = match.index ?? 0;
    const rightStart = at + match[0].length;
    const nextAt = candidates[i + 1]?.index ?? sentence.length;
    const rightSlice = sentence.slice(rightStart, nextAt).replace(TRAILING_RELATIVE, "");
    if (!CLAUSE_VERB_OR_ADDITIVE.test(rightSlice)) continue;
    const left = sentence.slice(start, at).trim();
    if (left.length > 0) parts.push(left);
    start = rightStart;
  }
  const tail = sentence.slice(start).trim();
  if (tail.length > 0) parts.push(tail);
  return parts.flatMap((part) => (parenDepthAt(part, part.length) === 0 && !part.includes("(") ? splitClauseSpan(part) : [part]));
}

export function isNegated(text: string): boolean {
  return NEGATION.test(text);
}

function afterColon(sentence: string): string {
  const colon = sentence.indexOf(":");
  if (colon < 0) return sentence;
  const right = sentence.slice(colon + 1);
  return right.trim().length > 0 ? right : sentence;
}

function afterColonOrNamed(sentence: string): string {
  const colon = sentence.indexOf(":");
  if (colon >= 0) return afterColon(sentence);
  const named = /\bnamed\s+(.+)$/iu.exec(sentence);
  return named?.[1] ?? sentence;
}

export function listTail(sentence: string): string {
  return afterColonOrNamed(sentence).replace(new RegExp(
    String.raw`^(?<![\p{L}\p{N}_])[\p{L}][\p{L}'-]*\s+(?:(?i:also)\s+)?(?i:${OWNER_VERB})\s+`,
    "u"
  ), "");
}

export function polarityItems(sentence: string): readonly PolarityItem[] {
  const { host, inner } = peelParens(sentence);
  return [
    ...splitClauseSpan(host),
    ...inner.flatMap((body) => splitSentences(body).flatMap(splitClauseSpan))
  ].flatMap((clause) => splitList(afterColon(clause))).map((text) => ({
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

const DISCOURSE_PREFIX = /^(?:thus|therefore|however|overall|in summary|specifically|first|second|finally|moreover|furthermore|accordingly|so|additionally|also|including)\b[,:]?\s*/iu;
const CALENDAR = new RegExp(
  String.raw`\b(?:${MONTH})\s+\d{1,2}(?:st|nd|rd|th)?(?:,\s*\d{4})?\b`,
  "giu"
);
const DISCOURSE_WORDS = new Set([
  "thus", "therefore", "however", "overall", "specifically", "first", "second", "finally",
  "moreover", "furthermore", "accordingly", "summary", "so", "additionally", "also", "including"
]);
const PRONOUN_STARTERS = new Set([
  "i", "you", "we", "they", "he", "she", "it", "her", "his", "their",
  "there", "here", "this", "that", "these", "those"
]);

export function stripListNoise(text: string): string {
  return text
    .replace(DISCOURSE_PREFIX, " ")
    .replace(CALENDAR, " ")
    .replace(TIME_PHRASE, " ")
    .replace(POST_OWNER_SPAN, " ")
    .replaceAll(/\b\d{4}-\d{2}-\d{2}\b/gu, " ")
    .replaceAll(/\bR\d+\b/gu, " ")
    .replaceAll(/\b\d+\b/gu, " ");
}

export function looksLikeListedName(
  item: string,
  stop: ReadonlySet<string>,
  requireCapitalized = false
): boolean {
  const unwrapped = item
    .replaceAll(/['’]s\b/gu, "")
    .replaceAll(/["“”]/gu, " ")
    .replaceAll(/(?<!\p{L})['‘’]|['‘’](?!\p{L})/gu, " ");
  const cleaned = stripListNoise(unwrapped.replace(NEGATION, " "))
    .replaceAll(/[^ \p{L}\p{N}-]/gu, " ")
    .trim();
  if (cleaned.length === 0) return false;
  const words = cleaned.split(/\s+/u).filter((word) => {
    const lower = word.toLowerCase();
    return word.length > 0
      && !stop.has(lower)
      && !DISCOURSE_WORDS.has(lower)
      && !(requireCapitalized && PRONOUN_STARTERS.has(lower));
  });
  if (words.length === 0 || words.length > 3) return false;
  return !requireCapitalized || words.every((word) => /^\p{Lu}/u.test(word));
}

const ADJUNCT_PREP = "with|for|from|near|at|before|after|by|beside|around|alongside|about|without|against|into|onto|under|over|through|during";
const ADJUNCT_PREP_PATTERN = new RegExp(String.raw`\b(?:${ADJUNCT_PREP})\b`, "giu");
const ADJUNCT_PREP_TEST = new RegExp(String.raw`\b(?:${ADJUNCT_PREP})\b`, "iu");
const ACQ_OR_CLAUSE_VERB = new RegExp(String.raw`\b(?:${OWNER_VERB}|${POST_OWNER}|is|are|was|were|became|mentioned|said|noted|getting|adopting|adding|setting|acquired|set up|added|rescued)\b`, "iu");
const SUBORDINATOR = /\b(?:who|whom|whose|which|where|when|because|although|though|if|unless|until|whereas|while)\b|(?<!\b(?:mentioned|said|noted)\s+)\bthat\b/iu;
const STRONG_ADDITIVE_PATTERN = new RegExp(String.raw`\b(?:${STRONG_ADDITIVE_DET})\b`, "giu");
const ACQ_BRIDGE = String.raw`(?:(?:recently|later|also|then|subsequently|just|has|have|had|did)\s+)*(?:(?:mentioned|said|noted)\s+(?:that\s+(?:she|he|they|i|we|you)\s+(?:recently\s+|later\s+)?)?(?:getting|adopting|having|acquiring|setting up|adding)\b|(?:got|gets|get|getting|adopted|adopting|has|have|had|owns|acquired|acquiring|set up|setting up|added|adding|keeps|kept|rescued|brought)\b)`;
const ADDITIVE_ACQ_VERB = new RegExp(
  String.raw`\b(?:also|additionally|later|subsequently|then)\s+${ACQ_BRIDGE}|(?<=^|[,;]\s*)(?:additionally|also|later|subsequently|then|furthermore|moreover|plus)\s*,\s*(?:she|he|they|i|we|you|\p{Lu}[\p{L}'-]*)\s+${ACQ_BRIDGE}`,
  "giu"
);
const APPOSITIVE_BEFORE = /(?:\b(?:another|a|an|one|two|three|four|\d+|the|her|his|their|my)(?:\s+[\p{L}\p{N}'-]+){0,2}|\b(?:adopted|got|added|rescued|named|called))\s*$/iu;

function isInsideUnclosedAdjunct(prefix: string): boolean {
  let lastPrepEnd = -1;
  ADJUNCT_PREP_PATTERN.lastIndex = 0;
  for (const match of prefix.matchAll(ADJUNCT_PREP_PATTERN)) lastPrepEnd = (match.index ?? 0) + match[0].length;
  if (lastPrepEnd < 0) return false;
  const afterPrep = prefix.slice(lastPrepEnd);
  return !afterPrep.includes(",") && !ACQ_OR_CLAUSE_VERB.test(afterPrep);
}

function spanIntroducesAlias(span: string, alias: string): boolean {
  const escaped = alias.replaceAll(/[.*+?^${}()|[\]\\]/gu, "\\$&");
  const copular = new RegExp(String.raw`(?<![\p{L}\p{N}_])${escaped}\s+(?:is|was|became)\s+(?:also\s+)?(?:${STRONG_ADDITIVE_DET})\b`, "iu");
  const passive = new RegExp(String.raw`(?<![\p{L}\p{N}_])${escaped}\s+(?:was|were)\s+(?:also|later|subsequently|then)\s+(?:adopted|acquired|set up|added|rescued|brought)\b`, "iu");
  for (const direct of [copular, passive]) {
    const hit = direct.exec(span);
    if (hit !== null && !isInsideUnclosedAdjunct(span.slice(0, hit.index)) && !SUBORDINATOR.test(span.slice(0, hit.index))) {
      if (!isNegated(span.slice(span.lastIndexOf(",", hit.index) + 1, hit.index + hit[0].length))) return true;
    }
  }
  const tokenPattern = new RegExp(String.raw`(?<![\p{L}\p{N}_])${escaped}(?![\p{L}\p{N}_]|['’]s\b)`, "giu");
  for (const pattern of [STRONG_ADDITIVE_PATTERN, ADDITIVE_ACQ_VERB]) {
    pattern.lastIndex = 0;
    for (const match of span.matchAll(pattern)) {
      const matchAt = match.index ?? 0;
      const prefix = span.slice(0, matchAt);
      if (isInsideUnclosedAdjunct(prefix) || SUBORDINATOR.test(prefix)) continue;
      const tailStart = matchAt + match[0].length;
      const tail = span.slice(tailStart);
      tokenPattern.lastIndex = 0;
      for (const tokenHit of tail.matchAll(tokenPattern)) {
        const hitAt = tokenHit.index ?? 0;
        const between = tail.slice(0, hitAt);
        if (ADJUNCT_PREP_TEST.test(between) || SUBORDINATOR.test(between)) continue;
        if (!isNegated(span.slice(span.lastIndexOf(",", matchAt) + 1, tailStart + hitAt + tokenHit[0].length))) return true;
      }
    }
  }
  return false;
}

function isPureAppositiveAliasList(inner: string, allowedAliases: readonly string[]): boolean {
  const trimmed = inner.trim().replace(/^(?:named|called|namely|specifically)\s+/iu, "").trim();
  const parts = trimmed.length === 0 ? [] : trimmed.split(/\s*,\s*|\s+(?:and|&)\s+/iu).map((p) => p.trim()).filter(Boolean);
  return parts.length > 0 && parts.every((part) => allowedAliases.some((alias) => part.toLowerCase() === alias.toLowerCase()));
}

export function entityIntroducedByAdditive(
  clause: string,
  aliases: readonly string[],
  allEntityAliases: readonly string[] = aliases
): boolean {
  let hostView = "", depth = 0, innerStart = -1;
  const nonAppositives: string[] = [];
  for (let i = 0; i < clause.length; i += 1) {
    const ch = clause[i]!;
    if (ch === "(") { if (depth === 0) innerStart = i + 1; depth += 1; }
    else if (ch === ")" && depth > 0) {
      depth -= 1;
      if (depth === 0) {
        const inner = clause.slice(innerStart, i);
        if (isPureAppositiveAliasList(inner, allEntityAliases) && APPOSITIVE_BEFORE.test(hostView)) hostView += `, ${inner} `;
        else { nonAppositives.push(inner); hostView += " "; }
      }
    } else if (depth === 0) hostView += ch;
  }
  if (depth > 0 && innerStart >= 0) hostView += clause.slice(innerStart - 1);
  for (const spanMatch of hostView.matchAll(/[^.!?;()\n]+/gu)) {
    if (aliases.some((alias) => spanIntroducesAlias(spanMatch[0]!, alias))) return true;
  }
  return nonAppositives.some((inner) =>
    splitSentences(inner).flatMap(splitCountClauses).some((sub) => entityIntroducedByAdditive(sub, aliases, allEntityAliases))
  );
}
