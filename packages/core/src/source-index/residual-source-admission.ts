import { sourceIndexNativeRootKey, type SourceIndexLexicalCandidate, type SourceIndexVectorBinding } from "@do-soul/alaya-protocol";
import type { AcquisitionNominations, ResidualNominationRoute } from "./acquisition-nominations.js";
import type { ScoredVectorRoot } from "./question-time-preference.js";

type Lane = Readonly<{
  candidates: readonly (SourceIndexLexicalCandidate | ScoredVectorRoot)[];
  route: ResidualNominationRoute;
}>;

/** Each lane offers the next distinct, admitted physical root in its own native order. */
export function admitResidualSources(input: Readonly<{
  nominations: AcquisitionNominations;
  lexical: readonly SourceIndexLexicalCandidate[];
  raw: readonly ScoredVectorRoot[];
  statement: readonly ScoredVectorRoot[];
  calendar: readonly SourceIndexLexicalCandidate[];
  binding: SourceIndexVectorBinding | null;
  maxRoots: number;
  maxAttempts: number;
}>): boolean {
  const { nominations: admission, maxRoots, maxAttempts } = input;
  const lanes: Lane[] = [
    { candidates: input.calendar, route: { domain: "calendar_day" } },
    { candidates: input.lexical, route: {} },
    { candidates: input.raw, route: { representation: "raw" } },
    { candidates: input.statement, route: { representation: "statement" } }
  ];
  const cursors = lanes.map(() => 0);
  let pending = true;
  while (pending && admission.nominations.size < maxRoots && admission.counts.attempted < maxAttempts) {
    pending = false;
    for (const [index, lane] of lanes.entries()) {
      const before = admission.nominations.size;
      while (cursors[index]! < lane.candidates.length && admission.nominations.size < maxRoots
        && admission.counts.attempted < maxAttempts) {
        const candidate = lane.candidates[cursors[index]!]!;
        cursors[index]!++;
        const key = sourceIndexNativeRootKey(candidate.source);
        if (admission.nominations.has(key)) continue;
        const ok = "lexical" in candidate
          ? admission.attempt(candidate, null, null, false, lane.route)
          : admission.attempt(null, candidate, input.binding, false, lane.route);
        if (!ok) return false;
        if (before < admission.nominations.size) break;
      }
      pending ||= cursors[index]! < lane.candidates.length;
    }
  }
  return pending;
}
