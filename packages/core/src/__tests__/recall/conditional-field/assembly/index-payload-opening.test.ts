import { expect, it, vi } from "vitest";
import { indexEntryCacheKey, memoryIndexEntry, sourceIndexEntry, type HostOccurrence } from "@do-soul/alaya-protocol";
import type { ObserverReaders } from "../../../../recall/conditional-field/observers/observe-ports.js";
import { BoundedIndexPayload } from "../../../../recall/runtime/index-payload.js";

const source = sourceIndexEntry({ workspace_id: "workspace", root_kind: "source_record", root_id: "round",
  source_version: "v1", content_digest: `sha256:${"a".repeat(64)}`, evidence_object_id: null, association_milligrades: 1000 });
const hint = memoryIndexEntry({ workspace_id: "workspace", object_id: "first", source_revision: "v1", association_milligrades: 1000 });
const user = "Quartz quartz and the", assistant = "Réponse: cedar café.";
const userEnd = Buffer.byteLength(user), assistantStart = userEnd + 1, assistantEnd = assistantStart + Buffer.byteLength(assistant);
const body = Buffer.from(`${user}\n${assistant}`);
const variant = (start_byte: number, end_byte: number) => ({ ...source, navigation: {
  contract: "native-query-navigation.v1" as const, view: "original" as const, operator: "source_lexical" as const,
  query_digest: `sha256:${"b".repeat(64)}`, ordinal: 0, reference: "lexical",
  evidence_variant: { support_span: { start_byte, end_byte } }
} });

function openingFixture(input: Partial<ConstructorParameters<typeof BoundedIndexPayload>[0]> = {}) {
  const occurrence = (role: string, utf8_span: readonly [number, number]): HostOccurrence => ({
    occurrence_id: role, role, utf8_span, completeness: "complete", fidelity: "original_bytes",
    channel: null, author_ref: null, container_ref: null, upstream_message_ref: null, upstream_position: null
  });
  const sourceHostInventory = vi.fn<NonNullable<ObserverReaders["sourceHostInventory"]>>(() => ({
    status: "captured", work: 100, memory: 300, nativeBytes: 100, rowsRead: 2,
    inventory: { contract: "host-occurrence-v1", issuer: { namespace: "fixture", workspace_id: "workspace",
      producer: "test", basis: "pinned_dataset" }, occurrences: [occurrence("user", [0, userEnd]),
      occurrence("assistant", [assistantStart, assistantEnd])] }
  }));
  const sourceRoot = vi.fn<NonNullable<ObserverReaders["sourceRoot"]>>(({ offset = 0, byteLimit = body.length }) => {
    const content = body.subarray(offset, offset + byteLimit), end = offset + content.length;
    return { rowsRead: 1, bytesRead: content.length, unavailable: false, row: {
      kind: "source_record", workspace_id: "workspace", root_id: "round", revision: "v1",
      digest: `sha256:${"a".repeat(64)}`, evidence_object_id: null, content: content.toString("utf8"),
      content_start: offset, content_end: end, content_complete: end === body.length
    } };
  });
  const payload = new BoundedIndexPayload({ workspaceId: "workspace", authorizedScopes: null, remainingMemoryBytes: 100_000,
    asOf: "2026-01-01T00:00:00.000Z",
    membershipTokenBudget: 2048, openingSpeaker: "assistant", openingQuery: "Quartz cedar café the and",
    manifestationFor: () => "hint", ...input, readers: { sourceHostInventory, sourceRoot, ...input.readers } });
  return { payload, sourceRoot, sourceHostInventory, preview: () => payload.previews.get(indexEntryCacheKey(source)) };
}

it.each([0, 1])("opens the assistant at position %i using one UTF-8 hydration read", position => {
  // An exact-budget message misses the legacy head's strict inequality.
  const fixture = openingFixture(position === 0 ? { membershipTokenBudget: Buffer.byteLength(assistant) } : {});
  expect(fixture.payload.finalize(position === 0 ? [source] : [hint, source], 200_000).complete).toBe(true);
  expect(fixture.preview()).toBe(assistant);
  expect(fixture.payload.deliveredSpanFor(source)).toMatchObject({ content_start: assistantStart, content_end: assistantEnd });
  expect(fixture.sourceRoot).toHaveBeenCalledTimes(1);
  expect(fixture.sourceHostInventory).toHaveBeenCalledTimes(1);
});

it.each(["user", undefined] as const)("skips inventory work on a later slot for the %s hint", openingSpeaker => {
  const fixture = openingFixture({ openingSpeaker });
  expect(fixture.payload.finalize([hint, source], 200_000).complete).toBe(true);
  expect(fixture.payload.deliveredSpanFor(source)?.content_start).toBe(0);
  expect(fixture.sourceHostInventory).not.toHaveBeenCalled();
});

it.each(["quartz cedar", "quartz the and", "quartz cedar cedar cedar"])("preserves a later opening on a tie or user lead for %s", openingQuery => {
  const fixture = openingFixture({ openingQuery });
  fixture.payload.finalize([hint, source], 200_000);
  expect(fixture.payload.deliveredSpanFor(source)?.content_start).toBe(0);
});

it("preserves an explicit support span on the user before considering overlap", () => {
  const fixture = openingFixture({ readers: { sourceRootPayloadRange: () => ({ start_byte: 0, end_byte: userEnd }) } });
  const entry = variant(0, userEnd);
  fixture.payload.finalize([entry], 200_000);
  expect(fixture.payload.previews.get(indexEntryCacheKey(entry))).toBe(user);
  expect(fixture.sourceHostInventory).not.toHaveBeenCalled();
});

it.each([0, 1])("opens the immediately following assistant from a leading-user variant at position %i", position => {
  const fixture = openingFixture(), entry = variant(1, userEnd);
  fixture.payload.finalize(position === 0 ? [entry] : [hint, entry], 200_000);
  expect(fixture.payload.previews.get(indexEntryCacheKey(entry))).toBe(assistant);
  expect(fixture.payload.deliveredSpanFor(entry)).toMatchObject({ content_start: assistantStart, content_end: assistantEnd });
  expect(fixture.sourceRoot.mock.calls.map(([read]) => [read.offset, read.byteLimit])).toEqual([
    [1, userEnd - 1], [0, assistantEnd]
  ]);
});

it("keeps the leading-user variant when widening would spend another slot's bytes", () => {
  const entry = variant(0, userEnd), key = indexEntryCacheKey(entry);
  const control = openingFixture({ openingSpeaker: undefined });
  control.payload.finalize([hint, entry], 200_000);
  const source_disclosure = control.payload.sourceMetadata[key]!.source_disclosure;
  const hintBytes = Buffer.byteLength(control.payload.previews.get(indexEntryCacheKey(hint))!);
  const membershipTokenBudget = hintBytes + userEnd + Buffer.byteLength(JSON.stringify({ source_disclosure }));
  const fixture = openingFixture({ membershipTokenBudget });
  fixture.payload.finalize([hint, entry], 200_000);
  expect(fixture.payload.previews.get(key)).toBe(user);
  expect(fixture.payload.previews.get(indexEntryCacheKey(hint))).toBe(control.payload.previews.get(indexEntryCacheKey(hint)));
});

it.each(["user", undefined] as const)("hydrates only the leading-user variant for the %s hint", openingSpeaker => {
  const fixture = openingFixture({ openingSpeaker }), entry = variant(0, userEnd);
  fixture.payload.finalize([entry], 200_000);
  expect(fixture.payload.previews.get(indexEntryCacheKey(entry))).toBe(user);
  expect(fixture.sourceRoot).toHaveBeenCalledTimes(1);
  expect(fixture.sourceHostInventory).not.toHaveBeenCalled();
});

it("keeps a variant that already overlaps the assistant", () => {
  const fixture = openingFixture(), entry = variant(0, assistantStart + 1);
  fixture.payload.finalize([entry], 200_000);
  expect(fixture.payload.deliveredSpanFor(entry)).toMatchObject({ content_start: 0, content_end: assistantStart + 1 });
  expect(fixture.sourceRoot).toHaveBeenCalledTimes(1);
});

it("keeps a leading-user variant when another occurrence precedes the assistant", () => {
  const fixture = openingFixture(), entry = variant(0, userEnd);
  const read = fixture.sourceHostInventory.getMockImplementation()!;
  fixture.sourceHostInventory.mockImplementation(input => {
    const page = read(input), inventory = page.inventory!, [first, second] = inventory.occurrences;
    return { ...page, inventory: { ...inventory, occurrences: [first!, {
      ...first!, occurrence_id: "system", role: "system", utf8_span: [userEnd, assistantStart]
    }, second!] } };
  });
  fixture.payload.finalize([entry], 200_000);
  expect(fixture.payload.previews.get(indexEntryCacheKey(entry))).toBe(user);
  expect(fixture.sourceRoot).toHaveBeenCalledTimes(1);
});

it("keeps a leading-user variant when the assistant ties on distinct terms", () => {
  const fixture = openingFixture({ openingQuery: "quartz cedar cedar the and" }), entry = variant(0, userEnd);
  fixture.payload.finalize([entry], 200_000);
  expect(fixture.payload.previews.get(indexEntryCacheKey(entry))).toBe(user);
  expect(fixture.payload.deliveredSpanFor(entry)).toMatchObject({ content_start: 0, content_end: userEnd });
});

it("keeps a fitting variant without a probe when work is tight", () => {
  const fixture = openingFixture(), entry = variant(0, userEnd);
  fixture.payload.finalize([entry], 48);
  expect(fixture.payload.previews.get(indexEntryCacheKey(entry))).toBe(user);
  expect(fixture.sourceHostInventory).not.toHaveBeenCalled();
});

it.each([{ remainingMemoryBytes: 4096, allowance: 200_000 }, { remainingMemoryBytes: 100_000, allowance: 48 }])(
  "preserves a fitting baseline with $remainingMemoryBytes bytes and $allowance work", ({ remainingMemoryBytes, allowance }) => {
    const fixture = openingFixture({ remainingMemoryBytes });
    const baseline = openingFixture({ openingSpeaker: undefined, remainingMemoryBytes });
    const control = baseline.payload.finalize([hint, source], allowance);
    expect(control.complete).toBe(true);
    expect(fixture.payload.finalize([hint, source], allowance)).toEqual(control);
    expect(fixture.preview()).toBe(baseline.preview());
    expect(fixture.sourceHostInventory).not.toHaveBeenCalled();
  });
