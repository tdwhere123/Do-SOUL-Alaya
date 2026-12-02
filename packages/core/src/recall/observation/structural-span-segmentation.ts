import type { IssuedSpanKind } from "@do-soul/alaya-protocol";

const SENTENCE_STOPS = new Set([".", "!", "?", "。", "！", "？"]);

/** The sentence iterator and clause scanner hold only their current match. */
export function maxStructuralSentenceUnits(text: string): number {
  let longest = 0, start = 0, punctuated = false;
  for (let i = 0; i < text.length; i++) {
    const unit = text[i]!;
    if (unit === "\n") {
      longest = Math.max(longest, i - start);
      start = i + 1;
      punctuated = false;
    } else if (SENTENCE_STOPS.has(unit)) {
      punctuated = true;
    } else if (punctuated) {
      longest = Math.max(longest, i - start);
      start = i;
      punctuated = false;
    }
  }
  return Math.max(longest, text.length - start);
}

export function emitStructuralSpans(text: string, emit: (startUnit: number, endUnit: number, kind: IssuedSpanKind) => void): void {
  let lineStart = 0;
  while (lineStart <= text.length) {
    const newline = text.indexOf("\n", lineStart);
    const lineEnd = newline === -1 ? text.length : newline;
    if (lineEnd > lineStart) emit(lineStart, lineEnd, "line");
    if (newline === -1) break;
    lineStart = lineEnd + 1;
  }
  for (const sentMatch of text.matchAll(/[^.!?\u3002\uff01\uff1f\n]+(?:[.!?\u3002\uff01\uff1f]+|(?=$|\n))/gu)) {
    const sentStart = sentMatch.index ?? 0;
    const sentEnd = sentStart + sentMatch[0].length;
    emit(sentStart, sentEnd, "sentence");
    emitPunctuationClauses(text, sentStart, sentEnd, emit);
  }
}

function emitPunctuationClauses(text: string, sentStart: number, sentEnd: number, emit: (startUnit: number, endUnit: number, kind: IssuedSpanKind) => void): void {
  let bodyEnd = sentEnd;
  while (bodyEnd > sentStart && SENTENCE_STOPS.has(text[bodyEnd - 1]!)) bodyEnd--;
  const body = text.slice(sentStart, bodyEnd);
  let clauseStart = 0;
  for (const sep of body.matchAll(/(?<!\p{Nd})[,:]|[,:](?!\p{Nd})|[;\u2013\u2014\uff0c\uff1b\uff1a\u3001()\uff08\uff09]|\s+-\s+/gu)) {
    const sepIndex = sep.index ?? 0;
    emit(sentStart + clauseStart, sentStart + sepIndex, "clause");
    clauseStart = sepIndex + sep[0].length;
  }
  if (clauseStart > 0) emit(sentStart + clauseStart, bodyEnd, "clause");
}

export function trimCodeUnitRange(text: string, start: number, end: number): { start: number; end: number } | null {
  let left = start;
  let right = end;
  while (left < right && /\s/u.test(text.charAt(left))) left += 1;
  while (right > left && /\s/u.test(text.charAt(right - 1))) right -= 1;
  return right > left ? { start: left, end: right } : null;
}
