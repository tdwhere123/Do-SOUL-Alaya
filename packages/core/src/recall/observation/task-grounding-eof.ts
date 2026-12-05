import type { PassageCoverage, PassageSourceDisclosure } from "@do-soul/alaya-protocol";

type RetainedEnd = Readonly<{
  end_byte: number | undefined;
  complete: boolean;
  pinnedSourceRecord: boolean;
  retainedExtent: PassageCoverage["retained_extent"];
  originalBody: boolean;
  disclosure?: PassageSourceDisclosure;
}>;

type VerifiedFragmentEnd = Readonly<{ end_byte: number; more_after?: boolean }>;

/** Certify the right edge for literal grounding, or carry it forward from an already verified fragment. */
export function hasTaskGroundingEof(endByte: number, terminal: RetainedEnd | VerifiedFragmentEnd): boolean {
  if (endByte !== terminal.end_byte) return false;
  if (!("complete" in terminal)) return terminal.more_after === false;
  const { disclosure } = terminal;
  if (terminal.complete !== true || !terminal.pinnedSourceRecord || terminal.retainedExtent !== "body" ||
      disclosure?.source_binding === "unbound") return false;
  const material = disclosure?.material_kind;
  if (material !== undefined && material !== "original_body" && material !== "unknown") return false;
  const representation = disclosure?.source_representation?.kind;
  if (representation !== undefined && representation !== "original_body") return false;
  return terminal.originalBody || representation === "original_body" ||
    disclosure?.source_binding === "checked_record";
}
