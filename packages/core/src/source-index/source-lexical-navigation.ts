import { CJK_SCRIPT_PATTERN, DEFAULT_FTS_QUERY_MIN_TOKEN_LENGTH, ftsSurfaceTokens } from "@do-soul/alaya-protocol";
import { isCjkSegmentationCandidate, segmentCjkRun } from "@do-soul/alaya-cjk-segmentation";

export type SourceLexicalQuery = Readonly<{
  lexical_terms: readonly string[];
  phrases: readonly string[];
}>;

function normalizedSurface(text: string): string {
  return text.normalize("NFKC").toLowerCase();
}

export function sourceLexicalTerms(text: string): readonly string[] {
  const terms = new Set<string>();
  for (const token of ftsSurfaceTokens(normalizedSurface(text))) {
    if (token.text.length >= DEFAULT_FTS_QUERY_MIN_TOKEN_LENGTH || CJK_SCRIPT_PATTERN.test(token.text)) terms.add(token.text);
    if (!isCjkSegmentationCandidate(token.text)) continue;
    for (const piece of segmentCjkRun(token.text)) {
      const normalized = normalizedSurface(piece);
      if (CJK_SCRIPT_PATTERN.test(normalized)) terms.add(normalized);
    }
  }
  return [...terms];
}

export function compileSourceLexicalQuery(text: string): SourceLexicalQuery {
  const lexical_terms = Object.freeze(sourceLexicalTerms(text).slice(0, 48));
  const surface = ftsSurfaceTokens(normalizedSurface(text)).slice(0, 13).map(({ text }) => text);
  const phrases = Object.freeze([...new Set(surface.slice(0, -1).map((term, index) => `${term} ${surface[index + 1]}`))]);
  return Object.freeze({ lexical_terms, phrases });
}

export function scoreSourceLexicalContent(
  contentRaw: string,
  query: SourceLexicalQuery
): number {
  if (query.lexical_terms.length === 0) {
    return 0;
  }

  const content = normalizedSurface(contentRaw);
  const tokens = ftsSurfaceTokens(content).map(({ text }) => text);
  const terms = new Set(tokens);
  const sequence = ` ${tokens.join(" ")} `;
  const needles = query.lexical_terms.slice(0, 32);
  const contentHits = needles.filter((term) => CJK_SCRIPT_PATTERN.test(term) ? content.includes(term) : terms.has(term)).length;
  if (contentHits === 0) {
    return 0;
  }
  const phraseHits = query.phrases.filter((phrase) => sequence.includes(` ${phrase} `)).length;
  const termCoverage = clampScore(contentHits / Math.max(1, needles.length));
  const phraseScore = clampScore(phraseHits / 3);
  const tokenCount = Math.max(8, tokens.length);
  const densityScore = clampScore(contentHits / Math.sqrt(tokenCount));
  const conciseScore = content.length <= 420 ? 0.04 : content.length <= 1_200 ? 0.02 : 0;
  return clampScore(termCoverage * 0.48 + phraseScore * 0.12 + densityScore * 0.08 + conciseScore);
}

const clampScore = (score: number): number => Math.max(0, Math.min(1, score));
