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
  fixture.payload.finalize([source], 200_000);
  expect(fixture.preview()).toBe(user);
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
