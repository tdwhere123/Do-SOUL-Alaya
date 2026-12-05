import { expect, it, vi } from "vitest";
import { CONDITIONAL_FIELD_SCHEMA_VERSION, indexEntryCacheKey, InformationIndexSchema, memoryIndexEntry,
  ORDINARY_NATIVE_FIELD_RESULT_VERSION, sourceIndexEntry, SourceSemanticResourceLedger, type HostOccurrence } from "@do-soul/alaya-protocol";
import type { ObserverReaders } from "../../../../recall/conditional-field/observers/observe-ports.js";
import { fitAssistantOpening } from "../../../../recall/runtime/assistant-opening-fit.js";
import { BoundedIndexPayload } from "../../../../recall/runtime/index-payload.js";
import { fitProjectedRecallPage } from "../../../../recall/runtime/recall-page-fit.js";
import type { ConditionalFieldRecallRequest } from "../../../../recall/runtime/recall-service-runner-types.js";
import { RequestCostLedger } from "../../../../recall/runtime/request-cost-ledger.js";

const source = sourceIndexEntry({ workspace_id: "workspace", root_kind: "source_record", root_id: "round",
  source_version: "v1", content_digest: `sha256:${"a".repeat(64)}`, evidence_object_id: null, association_milligrades: 1000 });
const hint = memoryIndexEntry({ workspace_id: "workspace", object_id: "first", source_revision: "v1", association_milligrades: 1000 });
const user = "Quartz quartz and the", assistant = "Réponse: cedar café.";
const userEnd = Buffer.byteLength(user), assistantStart = userEnd + 1, assistantEnd = assistantStart + Buffer.byteLength(assistant);
const variant = (start_byte: number, end_byte: number) => ({ ...source, navigation: {
  contract: "native-query-navigation.v1" as const, view: "original" as const, operator: "source_lexical" as const,
  query_digest: `sha256:${"b".repeat(64)}`, ordinal: 0, reference: "lexical",
  evidence_variant: { support_span: { start_byte, end_byte } }
} });

function openingFixture(input: Partial<ConstructorParameters<typeof BoundedIndexPayload>[0]> = {},
  text = { prefix: "", user, assistant }) {
  const body = Buffer.from(`${text.prefix}${text.user}\n${text.assistant}`);
  const userStart = Buffer.byteLength(text.prefix), userEnd = userStart + Buffer.byteLength(text.user);
  const occurrence = (role: string, utf8_span: readonly [number, number]): HostOccurrence => ({
    occurrence_id: role, role, utf8_span, completeness: "complete", fidelity: "original_bytes",
    channel: null, author_ref: null, container_ref: null, upstream_message_ref: null, upstream_position: null
  });
  const sourceHostInventory = vi.fn<NonNullable<ObserverReaders["sourceHostInventory"]>>(() => ({
    status: "captured", work: 100, memory: 300, nativeBytes: 100, rowsRead: 2,
    inventory: { contract: "host-occurrence-v1", issuer: { namespace: "fixture", workspace_id: "workspace",
      producer: "test", basis: "pinned_dataset" }, occurrences: [occurrence("user", [userStart, userEnd]),
      occurrence("assistant", [userEnd + 1, body.length])] }
  }));
  const sourceRoot = vi.fn<NonNullable<ObserverReaders["sourceRoot"]>>(({ rootId, offset = 0, byteLimit = body.length }) => {
    const content = body.subarray(offset, offset + byteLimit), end = offset + content.length;
    return { rowsRead: 1, bytesRead: content.length, unavailable: false, row: {
      kind: "source_record", workspace_id: "workspace", root_id: rootId, revision: "v1",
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
  expect(fixture.payload.finalize(position === 0 ? [entry] : [hint, entry], 200_000))
    .toMatchObject({ complete: true, retryable: false });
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

it.each([0, 1])("blocks an unbound opening across an intervening system message at position %i", position => {
  const fixture = openingFixture();
  const read = fixture.sourceHostInventory.getMockImplementation()!;
  fixture.sourceHostInventory.mockImplementation(input => {
    const page = read(input), inventory = page.inventory!, [first, second] = inventory.occurrences;
    return { ...page, inventory: { ...inventory, occurrences: [first!, {
      ...first!, occurrence_id: "system", role: "system", utf8_span: [userEnd, assistantStart]
    }, second!] } };
  });
  fixture.payload.finalize(position === 0 ? [source] : [hint, source], 200_000);
  expect(fixture.payload.deliveredSpanFor(source)?.content_start).toBe(0);
  expect(fixture.sourceRoot).toHaveBeenCalledTimes(1);
});

it("keeps the unbound head on a tie despite repeated assistant query words", () => {
  const fixture = openingFixture({ openingQuery: "quartz cedar cedar" });
  fixture.payload.finalize([source], 200_000);
  expect(fixture.payload.deliveredSpanFor(source)?.content_start).toBe(0);
});

it("keeps a header-only variant before a user occurrence at [6,12)", () => {
  const fixture = openingFixture({}, { prefix: "User: ", user: "quartz", assistant });
  const entry = variant(0, 5);
  fixture.payload.finalize([entry], 200_000);
  expect(fixture.payload.previews.get(indexEntryCacheKey(entry))).toBe("User:");
  expect(fixture.sourceRoot).toHaveBeenCalledTimes(1);
});

it.each([{ prefix: "User: ", opens: true }, { prefix: "Title:", opens: false }])(
  "checks the stored prefix before relocating a full-message opening with '$prefix'", ({ prefix, opens }) => {
    const fixture = openingFixture({}, { prefix, user: "quartz", assistant });
    const entry = variant(0, 12);
    fixture.payload.finalize([entry], 200_000);
    expect(fixture.payload.previews.get(indexEntryCacheKey(entry))).toBe(opens ? assistant : `${prefix}quartz`);
  });

it("funds a mandatory 16,450-work tail before considering a no-op assistant opening", () => {
  const tail = { ...source, target: { ...source.target, root_id: "tail" } };
  const fixture = openingFixture({ openingQuery: "quartz cedar" });
  const sourceRead = fixture.sourceRoot.getMockImplementation()!;
  fixture.sourceRoot.mockImplementation(input => {
    if (input.rootId !== "tail") return sourceRead(input);
    if ((input.workLimit ?? 0) < 16_450) return { row: null, unavailable: false, rowsRead: 0, bytesRead: 0, resourceLimited: true };
    return { ...sourceRead(input), nativeWork: 16_450 };
  });
  expect(fixture.payload.finalize([source, tail], 16_500)).toMatchObject({ complete: true, retryable: false });
  expect(fixture.payload.previews.get(indexEntryCacheKey(tail))).toBe(`${user}\n${assistant}`);
  expect(fixture.sourceHostInventory).not.toHaveBeenCalled();
});

it("clears the relocated entry's EOF retry while preserving another failed entry", () => {
  const longerUser = `${user} additional words`;
  const failed = { ...source, target: { ...source.target, root_id: "failed" } }, entry = variant(0, Buffer.byteLength(longerUser));
  const fixture = openingFixture({}, { prefix: "", user: longerUser, assistant });
  const sourceRead = fixture.sourceRoot.getMockImplementation()!;
  fixture.sourceRoot.mockImplementation(input => input.rootId === "failed"
    ? { row: null, unavailable: true, rowsRead: 1, bytesRead: 0 } : sourceRead(input));
  expect(fixture.payload.finalize([entry, failed], 200_000)).toMatchObject({ complete: false, retryable: false });
  expect(fixture.payload.deliveredSpanFor(entry)?.content_complete).toBe(true);
});

it.each([
  { name: "keeps the baseline when the assistant overflows the envelope", transport: "complete", maxBytes: 2806, expected: "partial" },
  { name: "keeps payload partial with a pending member after an EOF opening", transport: "partial", maxBytes: 4096, expected: "partial" },
  { name: "completes the final page after an EOF opening", transport: "complete", maxBytes: 4096, expected: "complete" }
] as const)("$name", ({ transport, maxBytes, expected }) => {
  // These lengths pin the baseline and alternate wire sizes under the native encoder.
  const leading = `${user} ${"x".repeat(8)}`, reply = `${assistant} ${"y".repeat(314)}`;
  const entry = variant(0, Buffer.byteLength(leading)), key = indexEntryCacheKey(entry);
  const fixture = openingFixture({ membershipTokenBudget: 4096 }, { prefix: "", user: leading, assistant: reply });
  fixture.payload.finalize([entry], 200_000, undefined, true);
  const disclosure = fixture.payload.sourceMetadata[key];
  const clock = "2026-01-01T00:00:00.000Z", expires = "2099-01-01T00:00:00.000Z", observe = vi.fn();
  const query_id = "opening-envelope", snapshot_id = `sha256:${"a".repeat(64)}`, result_version = ORDINARY_NATIVE_FIELD_RESULT_VERSION;
  const index = fixture.payload.applyDeliveredSpans(InformationIndexSchema.parse({
    schema_version: CONDITIONAL_FIELD_SCHEMA_VERSION, query_id, snapshot_id, result_version, entries: [entry], as_of: clock,
    completeness: { schema_version: CONDITIONAL_FIELD_SCHEMA_VERSION, logical_index: "complete", observed_coverage: "complete",
      transport, payload: "partial", representation: "complete" },
    continuation: transport === "partial" ? { schema_version: 1, continuation_id: "pending-member", cursor: "p1r1",
      query_id, snapshot_id, result_version, expires_at: expires, interpretation_clock: clock } : null,
    representation: { schema_version: CONDITIONAL_FIELD_SCHEMA_VERSION, policy: "construct_index_then_page_then_payload",
      page_budget: 1, identity_tie_break: "serialization" }
  }));
  const input: ConditionalFieldRecallRequest = { workspace_id: "workspace", query_text: "quartz cedar café", readers: {},
    snapshot_id, interpretation_clock: clock, as_of: clock, expires_at: expires,
    budget: { schema_version: 1, work_units: 200_000, memory_bytes: 100_000, page_budget: 1, finalization_reserve: 100, min_envelope: 10 },
    delivery_budget: { max_total_tokens: 4096, max_encoded_bytes: maxBytes }, observe_page_fit: observe };
  const meter = new SourceSemanticResourceLedger({ work_units: 200_000, memory_bytes: 100_000 });
  const requestDigest = `sha256:${"c".repeat(64)}`;
  const baseline = fitProjectedRecallPage({ index, previews: fixture.payload.previews, metadata: fixture.payload.sourceMetadata,
    request: input, request_digest: requestDigest, meter });
  expect(baseline.fits).toBe(true);
  const fitted = fitAssistantOpening({ context: { input, requestDigest, cost: new RequestCostLedger() }, payload: fixture.payload, index,
    baseline, meter, firstMessageOnly: false });
  expect(fitted.index.completeness).toMatchObject({ transport, payload: expected });
  if (maxBytes === 2806) {
    expect(baseline.observation).toMatchObject({ measured_bytes: 2806, byte_overflow: false });
    expect(fitted).toBe(baseline);
    expect(observe.mock.calls.at(-1)?.[0].observation).toMatchObject({ measured_bytes: 3118, byte_overflow: true });
    expect(fixture.payload.previews.get(key)).toBe(leading);
    expect(fixture.payload.sourceMetadata[key]).toEqual(disclosure);
    expect(fixture.payload.deliveredSpanFor(entry)).toEqual(index.entries[0]!.target.kind === "source_evidence"
      ? index.entries[0]!.target.span : undefined);
  } else {
    expect(fitted.previews.get(key)).toBe(reply);
    expect(fitted.index.entries[0]!.target).toMatchObject({ span: { content_complete: true } });
  }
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
