import { computeExposureSlicePin } from "@do-soul/alaya-core";
import { physicalKey } from "./qa-open-state.js";
import type { QaDeliveredCandidate } from "./qa-public-recall.js";

type SourceVersion = Pick<QaDeliveredCandidate, "rootId" | "sourceVersion" | "contentDigest">;
type ByteRange = readonly [start: number, end: number];

/** Resolves a narrow issued pin against each compatible known version at its own byte extent. */
export function resolveQaSliceSource(workspaceId: string | undefined, known: readonly SourceVersion[]) {
  const versions = new Map<string, Required<SourceVersion>>();
  for (const source of known) {
    const key = physicalKey(source);
    if (key === undefined) continue;
    versions.set(key, { rootId: source.rootId!, sourceVersion: source.sourceVersion!, contentDigest: source.contentDigest! });
  }
  return (source: SourceVersion, [start_byte, end_byte]: ByteRange, slicePin: string | undefined) => {
    if (workspaceId === undefined || slicePin === undefined) return undefined;
    let match: string | undefined;
    for (const [key, candidate] of versions) {
      if ((source.rootId !== undefined && source.rootId !== candidate.rootId) ||
          (source.sourceVersion !== undefined && source.sourceVersion !== candidate.sourceVersion) ||
          (source.contentDigest !== undefined && source.contentDigest !== candidate.contentDigest)) continue;
      const pin = computeExposureSlicePin({
        workspace_id: workspaceId, root_id: candidate.rootId, source_version: candidate.sourceVersion,
        content_digest: candidate.contentDigest, start_byte, end_byte
      });
      if (pin !== slicePin) continue;
      if (match !== undefined) return undefined;
      match = key;
    }
    return match;
  };
}
