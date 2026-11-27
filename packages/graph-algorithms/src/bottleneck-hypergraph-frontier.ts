export interface PriorityFrontier {
  buildFromTentative(tentative: Float64Array): { readonly pushes: number; readonly comparisons: number };
  push(node: number, grade: number): void;
  peekValid(tentative: Float64Array, settled: Uint8Array): { readonly node: number; readonly grade: number } | undefined;
  popValid(tentative: Float64Array, settled: Uint8Array): { readonly node: number; readonly grade: number } | undefined;
}

export const BUCKET_MAX_TOP = 4096;

/** Creates an exact bucketed frontier using dense range [0..top] or sparse coordinate compression (Lemma 1.1(2)). */
export function createFrontier(top: number, activeGrades?: readonly number[]): PriorityFrontier {
  if (top <= BUCKET_MAX_TOP) {
    return createRankBucketFrontier(top + 1, (g) => g, (r) => r);
  }
  const uniqueGrades = deduplicateSortedGrades(activeGrades ?? []);
  const rankByGrade = new Map<number, number>();
  for (let r = 0; r < uniqueGrades.length; r += 1) {
    rankByGrade.set(uniqueGrades[r]!, r);
  }
  return createRankBucketFrontier(
    uniqueGrades.length,
    (grade) => {
      const rank = rankByGrade.get(grade);
      if (rank === undefined) {
        throw new RangeError(`grade ${grade} missing from active bottleneck coordinate set`);
      }
      return rank;
    },
    (rank) => uniqueGrades[rank]!
  );
}

function deduplicateSortedGrades(rawGrades: readonly number[]): number[] {
  if (rawGrades.length === 0) return [];
  const sorted = [...rawGrades].sort((a, b) => a - b);
  const unique: number[] = [sorted[0]!];
  for (let i = 1; i < sorted.length; i += 1) {
    const val = sorted[i]!;
    if (val !== unique[unique.length - 1]) unique.push(val);
  }
  return unique;
}

function createRankBucketFrontier(
  bucketCount: number,
  rankOf: (grade: number) => number,
  gradeOf: (rank: number) => number
): PriorityFrontier {
  const buckets: number[][] = Array.from({ length: bucketCount }, () => []);
  let cursor = -1;
  const peekValid = (tentative: Float64Array, settled: Uint8Array) => {
    while (cursor >= 0) {
      const grade = gradeOf(cursor);
      const bucket = buckets[cursor]!;
      while (bucket.length > 0) {
        const node = bucket[bucket.length - 1]!;
        if (settled[node] === 1 || tentative[node] !== grade) {
          bucket.pop();
          continue;
        }
        return { node, grade };
      }
      cursor -= 1;
    }
    return undefined;
  };
  return {
    buildFromTentative(tentative: Float64Array) {
      let pushes = 0;
      for (let u = 0; u < tentative.length; u += 1) {
        const grade = tentative[u]!;
        if (grade >= 0) {
          const rank = rankOf(grade);
          buckets[rank]!.push(u);
          if (rank > cursor) cursor = rank;
          pushes += 1;
        }
      }
      return { pushes, comparisons: 0 };
    },
    push(node: number, grade: number): void {
      const rank = rankOf(grade);
      buckets[rank]!.push(node);
      if (rank > cursor) cursor = rank;
    },
    peekValid,
    popValid(tentative: Float64Array, settled: Uint8Array) {
      const topEntry = peekValid(tentative, settled);
      if (topEntry !== undefined) buckets[cursor]!.pop();
      return topEntry;
    }
  };
}
