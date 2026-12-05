import type { QaContextExposure } from "./qa-answer-context.js";
import { mergeIntervals, physicalIntervals, physicalKey } from "./qa-open-state.js";
import { resolveQaSliceSource } from "./qa-passage-identity.js";
import type { QaDeliveredCandidate } from "./qa-public-recall.js";

type ByteRange = ReturnType<typeof physicalIntervals>[number];
type SourceVersion = Pick<QaDeliveredCandidate, "rootId" | "sourceVersion" | "contentDigest">;
type PassageRanges = SourceVersion & { readonly ranges: readonly ByteRange[]; readonly slicePins: readonly (string | undefined)[] };
type KeyedRange = { readonly key: string; readonly range: ByteRange };

function passageRanges(passage: QaDeliveredCandidate): QaDeliveredCandidate & PassageRanges {
  return { ...passage, ranges: physicalIntervals(passage), slicePins: passage.fragments?.map(({ slicePin }) => slicePin) ?? [] };
}

function versionedRanges(workspaceId: string, passages: readonly PassageRanges[]) {
  const resolve = resolveQaSliceSource(workspaceId, passages);
  return (passage: PassageRanges): KeyedRange[] => passage.ranges.flatMap((range, index) => {
    const key = physicalKey(passage);
    if (key !== undefined) return [{ key, range }];
    const slicePin = passage.slicePins[index];
    if (slicePin === undefined) return [];
    return [{ key: resolve(passage, range, slicePin) ?? slicePin, range }];
  });
}

function coverage(ranges: readonly KeyedRange[]) {
  const grouped = new Map<string, ByteRange[]>();
  for (const { key, range } of ranges) {
    const existing = grouped.get(key);
    if (existing === undefined) grouped.set(key, [range]);
    else existing.push(range);
  }
  return new Map([...grouped].map(([key, ranges]) => [key, mergeIntervals(ranges)] as const));
}

function outsideCoverage(known: ReturnType<typeof coverage>, key: string, start: number, end: number) {
  return start < end && !known.get(key)?.some(([from, to]) => from <= start && end <= to);
}

export function newlyAcquiredQaTaskPassages(
  workspaceId: string, prior: readonly QaDeliveredCandidate[], returned: readonly QaDeliveredCandidate[]
): QaDeliveredCandidate[] {
  const known = prior.filter(({ pinned }) => pinned === true).map(passageRanges);
  const candidates = returned.filter(({ pinned }) => pinned === true).map(passageRanges);
  const keyed = versionedRanges(workspaceId, [...known, ...candidates]);
  const covered = coverage(known.flatMap(keyed));
  return candidates.flatMap((passage) => {
    const uncovered = keyed(passage).filter(({ key, range: [start, end] }) => outsideCoverage(covered, key, start, end));
    const fragments = passage.fragments?.filter(({ startByte, endByte }) =>
      uncovered.some(({ range: [start, end] }) => start === startByte && end === endByte));
    return fragments === undefined || fragments.length === 0 ? [] : [{
      ...passage, fragments, content: fragments.map(({ text }) => text).join("\n")
    }];
  });
}

export function measureQaTaskPassageNovelty(
  workspaceId: string, navigation: readonly QaDeliveredCandidate[], taskPassages: readonly QaDeliveredCandidate[],
  exposures: readonly QaContextExposure[] = []
) {
  const nav = navigation.map(passageRanges);
  const task = taskPassages.filter(({ pinned }) => pinned === true).map(passageRanges);
  const reader = exposures.filter(({ includedContentChars, pinned }) => includedContentChars > 0 && pinned)
    .map((exposure) => ({ ...exposure, ranges: exposure.byteSpans }));
  const keyed = versionedRanges(workspaceId, [...nav, ...task, ...reader]);
  const known = coverage(nav.flatMap(keyed));
  const visible = coverage(reader.flatMap(keyed));
  const uncovered = (key: string, start: number, end: number) => outsideCoverage(known, key, start, end);
  const taskRanges = task.map(keyed);
  return {
    task_novel_passages_returned: taskRanges.filter((ranges) =>
      ranges.some(({ key, range: [start, end] }) => uncovered(key, start, end))).length,
    task_novel_passages_reader_visible: taskRanges.filter((ranges) =>
      ranges.some(({ key, range: [start, end] }) => visible.get(key)?.some(([from, to]) =>
        uncovered(key, Math.max(from, start), Math.min(to, end))))).length
  };
}
