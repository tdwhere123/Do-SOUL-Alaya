import {
  CJK_SCRIPT_PATTERN,
  tokenizeFtsQuery as tokenizeFtsQueryPolicy,
  type FtsLaneRankRow
} from "@do-soul/alaya-protocol";
import {
  isCjkSegmentationCandidate,
  segmentCjkRun
} from "@do-soul/alaya-cjk-segmentation";
import { parseRows } from "./parse-row.js";
import { FtsLaneRankRowParser } from "./sqlite-row-schemas.js";

export {
  splitFtsLanes
} from "@do-soul/alaya-protocol";

const MORPHOLOGICAL_ALPHA_TOKEN_PATTERN = /^\p{L}+$/u;

function quoteFtsLiteral(value: string): string {
  return `"${value.replace(/"/g, '""')}"`;
}

export function buildFtsMatchExpression(tokens: readonly string[]): string {
  return tokens.map((token) => quoteFtsLiteral(token)).join(" OR ");
}

/** Expands non-CJK alphabetic tokens (>=4 code units) with a conservative prefix stem on segmented v2 indexes. */
export function buildSegmentedUnicode61MatchExpression(tokens: readonly string[]): string {
  const clauses: string[] = [];
  for (const token of tokens) {
    clauses.push(quoteFtsLiteral(token));
    if (
      token.length >= 4 &&
      MORPHOLOGICAL_ALPHA_TOKEN_PATTERN.test(token) &&
      !CJK_SCRIPT_PATTERN.test(token)
    ) {
      const stemLength = token.length >= 7 ? token.length - 2 : token.length >= 5 ? token.length - 1 : 4;
      clauses.push(`${quoteFtsLiteral(token.slice(0, Math.max(4, stemLength)))}*`);
    }
  }
  return [...new Set(clauses)].join(" OR ");
}

export function buildWorkspaceFtsScopeMatch(workspaceId: string): string {
  return `workspace_id:${quoteFtsLiteral(workspaceId)}`;
}

export function buildWorkspaceScopedFtsMatch(
  workspaceId: string,
  tokens: readonly string[]
): string {
  return `${buildWorkspaceFtsScopeMatch(workspaceId)} AND content:(${buildFtsMatchExpression(tokens)})`;
}

// Require ≥1 anchor token, but keep all terms in the MATCH so BM25 still ranks
// by them; null when no anchor so the caller falls back to the relaxed OR lane.
export function buildAnchorScopedFtsMatch(
  workspaceId: string,
  anchorTokens: readonly string[],
  optionalTokens: readonly string[]
): string | null {
  const anchors = dedupeNonEmpty(anchorTokens);
  if (anchors.length === 0) {
    return null;
  }
  const allTerms = dedupeNonEmpty([...anchorTokens, ...optionalTokens]);
  const required = `(${buildFtsMatchExpression(anchors)})`;
  const body =
    allTerms.length === anchors.length
      ? required
      : `${required} AND (${buildFtsMatchExpression(allTerms)})`;
  return `${buildWorkspaceFtsScopeMatch(workspaceId)} AND content:(${body})`;
}

function dedupeNonEmpty(tokens: readonly string[]): readonly string[] {
  return [...new Set(tokens.map((token) => token.trim()).filter((token) => token.length > 0))];
}

export function queryFtsLaneRows(
  statement: { all(...params: unknown[]): unknown },
  workspaceId: string,
  laneTokens: readonly string[],
  limit: number
): readonly FtsLaneRankRow[] {
  const matchExpression = buildWorkspaceScopedFtsMatch(workspaceId, laneTokens);
  return Object.freeze(parseRows(statement.all(workspaceId, matchExpression, limit),
    FtsLaneRankRowParser,
    "fts lane rank row"
  ));
}

export function tokenizeFtsQuery(queryText: string,
  options: Readonly<{ initializeCjk?: boolean }> = {}): readonly string[] {
  return tokenizeFtsQueryPolicy(queryText, {
    shouldSegmentToken: isCjkSegmentationCandidate,
    segmentToken: token => segmentCjkRun(token, { initialize: options.initializeCjk })
  });
}
