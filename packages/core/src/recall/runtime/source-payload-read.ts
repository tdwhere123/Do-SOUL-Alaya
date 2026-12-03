import type { ObserverReaders, SourceRootHydrateObserverPage } from "../conditional-field/observers/observe-ports.js";

type ReadSource = NonNullable<ObserverReaders["sourceRoot"]>;
type ReadInput = Parameters<ReadSource>[0];
type ReportRead = (page: SourceRootHydrateObserverPage) => number;

export function readSourcePayload(
  reader: ReadSource,
  input: ReadInput & { workLimit: number; nativeByteLimit: number },
  report: ReportRead,
  openingBudget?: number
): Readonly<{ page: SourceRootHydrateObserverPage; remaining: number }> {
  const page = reader(input);
  let remaining = input.workLimit + 2 - report(page);
  const row = page.row;
  const boundaries = row?.delivery_boundaries;
  if (openingBudget === undefined || input.byteLimit === undefined || openingBudget <= input.byteLimit ||
    remaining < 5 || page.unavailable || boundaries?.status !== "available" || boundaries.spans.length !== 0 ||
    row?.content_complete !== false || row.content === undefined) return { page, remaining };

  // Keep the shorter verified preview while asking for the first complete
  // recorded message. An unreadable boundary or oversized opening keeps it.
  const liveBytes = Buffer.byteLength(row.content) * 2 + (page.metadataBytes ?? 0);
  if (input.nativeByteLimit - liveBytes < openingBudget) return { page, remaining };
  const opening = reader({ ...input, firstDeliveryUnit: true, byteLimit: openingBudget,
    workLimit: remaining - 2, nativeByteLimit: input.nativeByteLimit - liveBytes });
  remaining -= report(opening);
  const openingBoundaries = opening.row?.delivery_boundaries;
  const end = openingBoundaries?.status === "available"
    ? openingBoundaries.spans.find(span => span.purpose === "message")?.end_offset : undefined;
  const hasOpening = !opening.unavailable && end !== undefined && opening.row?.content_end !== undefined
    && end > (row.content_end ?? 0) && end <= opening.row.content_end;
  return { page: hasOpening ? opening : page, remaining };
}
