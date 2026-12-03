import type { SourceRootKind } from "./source-root-read-projection.js";

export type ContentCursor = Readonly<{
  readonly kind: SourceRootKind;
  readonly rootId: string;
  readonly offset: number;
  readonly afterCursor?: string;
}>;

export function encodeContentCursor(input: ContentCursor): string {
  if (input.afterCursor !== undefined) return `o:${JSON.stringify(input)}`;
  return `o:${input.kind}\t${input.rootId}\t${input.offset}`;
}

export function parseContentCursor(cursor: string | null | undefined): ContentCursor | null {
  if (cursor == null || !cursor.startsWith("o:")) return null;
  if (cursor.startsWith("o:{")) {
    try {
      const value = JSON.parse(cursor.slice(2)) as Partial<ContentCursor>;
      if ((value.kind !== "source_record" && value.kind !== "evidence_capsule")
        || typeof value.rootId !== "string" || !Number.isSafeInteger(value.offset) || value.offset! < 0) return null;
      return { kind: value.kind, rootId: value.rootId, offset: value.offset!,
        ...(typeof value.afterCursor === "string" ? { afterCursor: value.afterCursor } : {}) };
    } catch { return null; }
  }
  const payload = cursor.slice(2);
  const first = payload.indexOf("\t");
  const second = first < 0 ? -1 : payload.indexOf("\t", first + 1);
  if (first <= 0 || second <= first) return null;
  const kind = payload.slice(0, first);
  const rootId = payload.slice(first + 1, second);
  const offset = Number(payload.slice(second + 1));
  if (kind !== "source_record" && kind !== "evidence_capsule") return null;
  if (rootId.length === 0 || !Number.isSafeInteger(offset) || offset < 0) return null;
  return { kind, rootId, offset };
}

export type FamilyCursor = Readonly<{
  readonly recordsAfter: string | null;
  readonly capsulesAfter: string | null;
  readonly recordsDone: boolean;
  readonly capsulesDone: boolean;
  readonly nextFamily?: "record" | "capsule";
}>;

export function encodeFamilyCursor(input: FamilyCursor): string {
  return `f:${JSON.stringify(input)}`;
}

export function parseFamilyCursor(cursor: string | null | undefined): FamilyCursor | null {
  if (cursor?.startsWith("f:{")) {
    try {
      const value = JSON.parse(cursor.slice(2)) as FamilyCursor;
      if ((value.recordsAfter !== null && typeof value.recordsAfter !== "string")
        || (value.capsulesAfter !== null && typeof value.capsulesAfter !== "string")
        || typeof value.recordsDone !== "boolean" || typeof value.capsulesDone !== "boolean") return null;
      return value;
    } catch { return null; }
  }
  if (cursor == null || !cursor.startsWith("f:") || cursor.length < 5) return null;
  const recordsDoneFlag = cursor[2];
  const capsulesDoneFlag = cursor[3];
  if (
    (recordsDoneFlag !== "0" && recordsDoneFlag !== "1")
    || (capsulesDoneFlag !== "0" && capsulesDoneFlag !== "1")
    || cursor[4] !== "\n"
  ) {
    return null;
  }
  const rest = cursor.slice(5);
  const split = rest.indexOf("\n");
  if (split < 0) return null;
  const recordsAfter = rest.slice(0, split);
  const capsulesAfter = rest.slice(split + 1);
  if (capsulesAfter.includes("\n")) return null;
  return {
    recordsAfter: recordsAfter === "" ? null : recordsAfter,
    capsulesAfter: capsulesAfter === "" ? null : capsulesAfter,
    recordsDone: recordsDoneFlag === "1",
    capsulesDone: capsulesDoneFlag === "1"
  };
}
