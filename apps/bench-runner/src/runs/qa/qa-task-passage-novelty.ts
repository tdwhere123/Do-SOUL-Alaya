import { computeExposureSlicePin } from "@do-soul/alaya-core";
import type { QaContextExposure } from "./qa-answer-context.js";
import { mergeIntervals, physicalIntervals, physicalKey } from "./qa-open-state.js";
import type { QaDeliveredCandidate } from "./qa-public-recall.js";

type ByteRange = ReturnType<typeof physicalIntervals>[number];
type SourceVersion = Pick<QaDeliveredCandidate, "rootId" | "sourceVersion" | "contentDigest">;
type PassageRanges = SourceVersion & { readonly ranges: readonly ByteRange[]; readonly slicePins: readonly (string | undefined)[] };
type KeyedRange = { readonly key: string; readonly range: ByteRange };

function passageRanges(passage: QaDeliveredCandidate): PassageRanges {
  return { ...passage, ranges: physicalIntervals(passage), slicePins: passage.fragments?.map(({ slicePin }) => slicePin) ?? [] };
}

function versionedRanges(workspaceId: string, passages: readonly PassageRanges[]) {
  const versions = new Map<string, Parameters<typeof computeExposureSlicePin>[0]>();
  for (const passage of passages) {
    const key = physicalKey(passage);
    if (key === undefined) continue;
    versions.set(key, {
      workspace_id: workspaceId, root_id: passage.rootId!, source_version: passage.sourceVersion!,
      content_digest: passage.contentDigest!, start_byte: 0, end_byte: 0
    });
  }
  return (passage: PassageRanges): KeyedRange[] => passage.ranges.flatMap((range, index) => {
    const key = physicalKey(passage);
    if (key !== undefined) return [{ key, range }];
    const slicePin = passage.slicePins[index];
    if (slicePin === undefined) return [];
    // A label-only row can join the physical union when its issued pin proves a known source version.
    const matches = [...versions].filter(([, version]) =>
      computeExposureSlicePin({ ...version, start_byte: range[0], end_byte: range[1] }) === slicePin);
    return [{ key: matches.length === 1 ? matches[0]![0] : slicePin, range }];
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
  const uncovered = (key: string, start: number, end: number) =>
    start < end && !known.get(key)?.some(([from, to]) => from <= start && end <= to);
  const taskRanges = task.map(keyed);
  return {
    task_novel_passages_returned: taskRanges.filter((ranges) =>
      ranges.some(({ key, range: [start, end] }) => uncovered(key, start, end))).length,
    task_novel_passages_reader_visible: taskRanges.filter((ranges) =>
      ranges.some(({ key, range: [start, end] }) => visible.get(key)?.some(([from, to]) =>
        uncovered(key, Math.max(from, start), Math.min(to, end))))).length
  };
}
