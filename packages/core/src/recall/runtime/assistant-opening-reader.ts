import { hostOccurrenceIsMessage, SourceScopeClassSchema, type SourceEvidenceTarget } from "@do-soul/alaya-protocol";
import type { ObserverReaders } from "../conditional-field/observers/observe-ports.js";
import { isTaskDistinctionToken, tokenizeNeutral } from "../observation/task-gap-routing.js";
import { RecallEnvelopeFraming } from "./recall-envelope-framing.js";

export type OpeningRange = Readonly<{ start_byte: number; end_byte: number }>;
export type OpeningVariant = Readonly<{ support_span: OpeningRange; condition?: number }>;
type ReadContext = Readonly<{
  readers: ObserverReaders;
  workspaceId: string;
  authorizedScopes?: readonly string[] | null;
  report: (work: number, rows: number, bytes: number) => void;
}>;

function readInventory(context: ReadContext, target: SourceEvidenceTarget, workLimit: number, memoryLimit: number) {
  const reader = context.readers.sourceHostInventory;
  const scopes = context.authorizedScopes;
  if (reader === undefined || scopes === undefined || target.root_kind !== "source_record") return { work: 0 };
  const read = reader({ workspaceId: context.workspaceId, rootId: target.root_id,
    sourceVersion: target.source_version, contentDigest: target.content_digest,
    authorizedScopes: scopes === null ? null : SourceScopeClassSchema.options.filter(scope => scopes.includes(scope)),
    workLimit, nativeByteLimit: memoryLimit, memoryLimit });
  context.report(read.work, read.rowsRead, read.nativeBytes);
  const occurrences = read.status === "captured" ? read.inventory?.occurrences : undefined;
  if (occurrences === undefined || read.work + occurrences.length > workLimit) return { work: read.work };
  return { work: read.work + occurrences.length, occurrences };
}

/** Preserve the existing user-hinted head opening. */
export function readUserHeadOpening(context: ReadContext, target: SourceEvidenceTarget, tokenBudget: number,
  workLimit: number, memoryLimit: number): Readonly<{ work: number; range?: OpeningRange }> {
  const { occurrences, work } = readInventory(context, target, workLimit, memoryLimit);
  const first = occurrences?.find(hostOccurrenceIsMessage);
  if (first === undefined || first.role === "user") return { work };
  const match = occurrences?.find(row => row.role === "user" && hostOccurrenceIsMessage(row));
  if (match === undefined) return { work };
  const [start_byte, end_byte] = match.utf8_span;
  return end_byte - start_byte < tokenBudget ? { work, range: { start_byte, end_byte } } : { work };
}

export function readAssistantOpening(context: ReadContext, input: Readonly<{
  target: SourceEvidenceTarget; variant?: OpeningVariant; query: string; tokenBudget: number;
  workLimit: number; memoryLimit: number; baseline?: { content: string; start: number; end: number; complete: boolean };
}>): Readonly<{ work: number; fragment?: { range: OpeningRange; content: string; complete: boolean } }> {
  const { target, variant, query, tokenBudget, workLimit, memoryLimit, baseline } = input;
  const { readers } = context;
  if (!query || workLimit < 1024 || memoryLimit < 4096 || tokenBudget < 1) return { work: 0 };
  const { occurrences, work } = readInventory(context, target, workLimit, memoryLimit);
  const firstIndex = occurrences?.findIndex(hostOccurrenceIsMessage) ?? -1;
  const first = occurrences?.[firstIndex], next = occurrences?.[firstIndex + 1];
  if (first?.role !== "user" || next?.role !== "assistant" || !hostOccurrenceIsMessage(next)) return { work };
  const [userStart, userEnd] = first.utf8_span, [start, end] = next.utf8_span;
  const span = variant?.support_span;
  // A conditionless source opening may include the role header of the whole
  // leading message. Verify those bytes before treating it as contained.
  const framed = variant?.condition === undefined && span?.start_byte === 0 && span.end_byte === userEnd
    && firstIndex === 0 && userStart > 0;
  if (span !== undefined && !framed && (span.start_byte < userStart || span.end_byte > userEnd)) return { work };
  const messageStart = framed ? 0 : userStart;
  const chunkLimit = readers.sourceRootChunkByteLimit ?? 4096;
  const resident = baseline !== undefined && baseline.start <= messageStart && baseline.end >= end
    && end - baseline.start <= chunkLimit ? baseline : undefined;
  const offset = resident?.start ?? messageStart, byteLimit = end - offset;
  const compareBytes = 4 * (byteLimit + query.length), compareWork = RecallEnvelopeFraming.workForBytes(compareBytes);
  if (start < userEnd || end - start > tokenBudget || byteLimit > chunkLimit
    || compareBytes * 4 > memoryLimit || work + compareWork >= workLimit) return { work };
  let body: string, complete: boolean, spent = work + compareWork;
  if (resident !== undefined) {
    body = resident.content.slice(0, byteLimit);
    complete = resident.complete && resident.end === end;
  } else {
    if (readers.sourceRoot === undefined) return { work };
    // Read the pinned bytes without repeating delivery-boundary discovery.
    const page = readers.sourceRoot({ workspaceId: context.workspaceId, rootKind: target.root_kind, rootId: target.root_id,
      revision: target.source_version, digest: target.content_digest, evidenceObjectId: target.evidence_object_id,
      offset, byteLimit, workLimit: workLimit - spent, nativeByteLimit: memoryLimit - compareBytes * 4 });
    const visits = Math.max(1, page.nativeWork ?? page.rowsRead);
    context.report(visits, page.rowsRead, page.bytesRead + (page.metadataBytes ?? 0));
    spent += visits;
    if (page.unavailable || page.row?.content === undefined || page.row.content_start !== offset
      || page.row.content_end !== end) return { work: spent };
    body = page.row.content;
    complete = page.row.content_complete === true;
  }
  const bytes = Buffer.from(body);
  if (bytes.length < byteLimit || (framed && !/^user:[ \t]+$/iu.test(bytes.subarray(0, userStart).toString("utf8")))) {
    return { work: spent };
  }
  const content = bytes.subarray(start - offset, byteLimit).toString("utf8");
  const terms = new Set(tokenizeNeutral(query).filter(isTaskDistinctionToken));
  const overlap = (text: string) => new Set(tokenizeNeutral(text).filter(term => terms.has(term))).size;
  return overlap(content) > overlap(bytes.subarray(userStart - offset, userEnd - offset).toString("utf8"))
    ? { work: spent, fragment: { range: { start_byte: start, end_byte: end }, content, complete } }
    : { work: spent };
}
