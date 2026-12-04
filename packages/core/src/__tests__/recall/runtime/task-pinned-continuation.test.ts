import { describe, expect, it } from "vitest";
import { CONDITIONAL_FIELD_SCHEMA_VERSION, GuardConstraintSchema, TaskContractSchema, type TaskContract } from "@do-soul/alaya-protocol";
import { admitGroundedObservation, issueHostSpanCatalog, requireHostSpan } from "../../../index.js";
import { runConditionalFieldRecallWithReceipt } from "../../../recall/runtime/recall-service-runner.js";
import type { ConditionalFieldRecallRequest } from "../../../recall/runtime/recall-service-runner-types.js";
import { RequestCostLedger } from "../../../recall/runtime/request-cost-ledger.js";
import { captureIndexPassageEnrichment } from "../../../recall/runtime/recall-index-commit.js";
import { runTaskEvidenceObservationLoop } from "../../../recall/runtime/task-evidence-observation-loop.js";
import { FAR_FUTURE_EXPIRY, INTERPRETATION_CLOCK, SNAPSHOT_ID } from "../conditional-field/reference/deployment.fixture.js";

const DIG_U = `sha256:${"a".repeat(64)}`;

const DIG_P = `sha256:${"b".repeat(64)}`;

const DIG_C = `sha256:${"c".repeat(64)}`;

type SourceRootRequest = Parameters<NonNullable<ConditionalFieldRecallRequest["readers"]["sourceRoot"]>>[0];

describe("pinned source continuation coverage", () => {
  it("hydrates far (>6000B) witness intervals with UTF-8 boundary safety across passage extra_fragments and full re-windowing", () => {
    const filler = "a".repeat(2999) + "é" + "x".repeat(3398); // multi-byte UTF-8 straddling ~3000B
    const witnessA = "alpha witness token at offset 6400";
    const gapFiller = "y".repeat(420);
    const witnessB = "beta guard token near end";
    const fullText = `${filler}${witnessA}${gapFiller}${witnessB}`;
    const fullBytes = Buffer.from(fullText, "utf8");
    const witAStart = Buffer.byteLength(filler, "utf8");
    expect(witAStart).toBeGreaterThan(6000);
    const witAEnd = witAStart + Buffer.byteLength(witnessA, "utf8");
    const witBStart = witAEnd + Buffer.byteLength(gapFiller, "utf8");
    const witBEnd = witBStart + Buffer.byteLength(witnessB, "utf8");

    const cat = issueHostSpanCatalog(
      {
        workspace_id: "ws-safety", root_id: "root-long-witness", source_version: "v1",
        content_digest: DIG_P, start_byte: 0, end_byte: fullBytes.length, text: fullText
      },
      { requested_subspans: [{ rel_start: witAStart, rel_end: witAEnd }, { rel_start: witBStart, rel_end: witBEnd }] }
    );
    const spanA = requireHostSpan(cat, witnessA);
    const spanB = requireHostSpan(cat, witnessB);
    const obsFar = admitGroundedObservation(cat, {
      observation_id: "obs-far", task_revision: "rev-far-1", root_id: "root-long-witness",
      source_version: "v1", content_digest: DIG_P, mention_span_id: spanA.span_id,
      canonical_key: "alpha-far", compatibility_keys: ["alpha"],
      subject_match: "true", category_match: "true", realization_state: "realized_current",
      temporal_reading: { kind: "undated" }
    });
    if (obsFar.status !== "admitted") throw new Error(obsFar.reason);
    const guardFar = GuardConstraintSchema.parse({
      expr: { op: "const", value: true },
      provenance: { kind: "source_witness", supporting_spans: [spanB] }
    });
    const contract: TaskContract = TaskContractSchema.parse({
      contract_version: 1, task_revision: "rev-far-1", query_digest: DIG_U,
      query_tokens: ["alpha"], objective: { kind: "enumerate" },
      subject_requirement: "any", temporal_requirement: { kind: "any" },
      allowed_realization_states: ["realized_current"],
      declared_scope: { domain_id: "dom-far", scope_kind: "open_corpus" }
    });

    const prefixEnd = 4096;
    const prefixBuf = fullBytes.subarray(0, prefixEnd);
    let safePrefixEnd = prefixEnd;
    while (safePrefixEnd > 0 && (prefixBuf[safePrefixEnd - 1]! & 0xc0) === 0x80) safePrefixEnd -= 1;
    const prefixText = fullBytes.subarray(0, safePrefixEnd).toString("utf8");
    const prefixRow = {
      kind: "source_record" as const, workspace_id: "ws-safety", root_id: "root-long-witness",
      revision: "v1", digest: DIG_P, evidence_object_id: null, scope_class: "project",
      content: prefixText, content_start: 0, content_end: safePrefixEnd,
      content_complete: false, original_complete: true, event_time: "2023-09-15T00:00:00.000Z"
    };
    const seedRun = runConditionalFieldRecallWithReceipt({
      workspace_id: "ws-safety", query_text: "alpha", authorized_scopes: ["project"],
      budget: { schema_version: CONDITIONAL_FIELD_SCHEMA_VERSION, work_units: 64_000, memory_bytes: 256_000, page_budget: 2, finalization_reserve: 50, min_envelope: 5 },
      delivery_budget: { max_total_tokens: 4096, max_encoded_bytes: 65_536 },
      snapshot_id: SNAPSHOT_ID, interpretation_clock: INTERPRETATION_CLOCK, as_of: INTERPRETATION_CLOCK, expires_at: FAR_FUTURE_EXPIRY,
      enumeration_policy: "native_query", response_view: "full",
      readers: {
        sourceRoots: () => ({ rows: [prefixRow], nativeVisits: 1, nativeBytes: safePrefixEnd, rowsRead: 1, bytesRead: safePrefixEnd, truncated: false, unavailable: false }),
        sourceRoot: () => ({ row: prefixRow, unavailable: false, rowsRead: 1, bytesRead: safePrefixEnd })
      }
    } as unknown as ConditionalFieldRecallRequest);

    const slicedReader: ConditionalFieldRecallRequest["readers"] = {
      sourceRoot: (req) => {
        const start = Math.min(fullBytes.length, req.offset ?? 0);
        const cap = Math.min(fullBytes.length, start + (req.byteLimit ?? 4096));
        let end = cap;
        while (end > start && end < fullBytes.length && (fullBytes[end]! & 0xc0) === 0x80) end -= 1;
        const text = fullBytes.subarray(start, end).toString("utf8");
        expect(text.includes("\uFFFD")).toBe(false);
        return {
          row: {
            kind: "source_record", workspace_id: "ws-safety", root_id: "root-long-witness",
            revision: "v1", digest: DIG_P, evidence_object_id: null, scope_class: "project",
            content: text, content_start: start, content_end: end,
            content_complete: end >= fullBytes.length, original_complete: true, event_time: "2023-09-15T00:00:00.000Z"
          },
          unavailable: false, rowsRead: 1, bytesRead: end - start
        };
      }
    };

    const passageLoop = runTaskEvidenceObservationLoop({
      input: {
        workspace_id: "ws-safety", query_text: "alpha", authorized_scopes: ["project"],
        budget: { schema_version: CONDITIONAL_FIELD_SCHEMA_VERSION, work_units: 64_000, memory_bytes: 256_000, page_budget: 2, finalization_reserve: 50, min_envelope: 5 },
        delivery_budget: { max_total_tokens: 4096, max_encoded_bytes: 65_536 },
        snapshot_id: seedRun.index.snapshot_id, interpretation_clock: INTERPRETATION_CLOCK, as_of: INTERPRETATION_CLOCK, expires_at: FAR_FUTURE_EXPIRY,
        enumeration_policy: "native_query", response_view: "passage",
        readers: slicedReader,
        task_evidence: { mode: "select", contract, observations: [obsFar.observation], guard_constraints: [guardFar], max_observation_steps: 0 }
      } as unknown as ConditionalFieldRecallRequest,
      initialIndex: seedRun.index,
      cost: new RequestCostLedger(),
      executionReceipt: seedRun.execution_receipt,
      deliveryId: "del-far-passage",
      requestDigest: "req-far-passage"
    });
    const pEnrich = captureIndexPassageEnrichment(passageLoop.index);
    const firstKey = Object.keys(pEnrich ?? {})[0]!;
    const frags = pEnrich?.[firstKey]?.extra_fragments ?? [];
    expect(frags.length).toBeGreaterThanOrEqual(1);
    expect(frags.some((f) => f.start_byte <= witAStart && f.end_byte >= witAEnd && !f.text.includes("\uFFFD"))).toBe(true);
    expect(frags.some((f) => f.start_byte <= witBStart && f.end_byte >= witBEnd && !f.text.includes("\uFFFD"))).toBe(true);
    expect(passageLoop.execution_receipt.task_delivery_receipt?.observed_count_bounds).toMatchObject({ min: 1, max: 1 });

    // Full view with [0, safePrefixEnd) covering 0 witnesses re-windows cleanly onto the >=6400B witness slice.
    const fullLoop = runTaskEvidenceObservationLoop({
      input: {
        workspace_id: "ws-safety", query_text: "alpha", authorized_scopes: ["project"],
        budget: { schema_version: CONDITIONAL_FIELD_SCHEMA_VERSION, work_units: 64_000, memory_bytes: 256_000, page_budget: 2, finalization_reserve: 50, min_envelope: 5 },
        delivery_budget: { max_total_tokens: 4096, max_encoded_bytes: 65_536 },
        snapshot_id: seedRun.index.snapshot_id, interpretation_clock: INTERPRETATION_CLOCK, as_of: INTERPRETATION_CLOCK, expires_at: FAR_FUTURE_EXPIRY,
        enumeration_policy: "native_query", response_view: "full",
        readers: slicedReader,
        task_evidence: { mode: "select", contract, observations: [obsFar.observation], max_observation_steps: 0 }
      } as unknown as ConditionalFieldRecallRequest,
      initialIndex: seedRun.index,
      cost: new RequestCostLedger(),
      executionReceipt: seedRun.execution_receipt,
      deliveryId: "del-far-full",
      requestDigest: "req-far-full"
    });
    const fullEntry = fullLoop.index.entries[0]!;
    expect(fullEntry.target.kind).toBe("source_evidence");
    if (fullEntry.target.kind === "source_evidence") {
      expect(fullEntry.target.span?.content_start).toBe(witAStart);
      expect(fullEntry.target.span?.content_end).toBeGreaterThanOrEqual(witAEnd);
    }
    expect(fullLoop.execution_receipt.task_delivery_receipt?.observed_count_bounds).toMatchObject({ min: 1, max: 1 });
  });

  it("subtracts covered [0, 16384) prefix from wide [0, 20000) witness interval to seek offset=16384 on attempt 2", () => {
    const wideText = "w".repeat(20_000);
    const wideCat = issueHostSpanCatalog(
      { workspace_id: "ws-safety", root_id: "root-wide-20k", source_version: "v1", content_digest: DIG_C, start_byte: 0, end_byte: 20_000, text: wideText },
      { requested_subspans: [{ rel_start: 0, rel_end: 20_000 }] }
    );
    const wideSpan = requireHostSpan(wideCat, wideText);
    const obsWide = admitGroundedObservation(wideCat, {
      observation_id: "obs-wide-20k", task_revision: "rev-wide-20k", root_id: "root-wide-20k",
      source_version: "v1", content_digest: DIG_C, mention_span_id: wideSpan.span_id,
      canonical_key: "wide-witness", compatibility_keys: ["wide"],
      subject_match: "true", category_match: "true", realization_state: "realized_current",
      temporal_reading: { kind: "undated" }
    });
    if (obsWide.status !== "admitted") throw new Error(obsWide.reason);
    const wideContract = TaskContractSchema.parse({
      contract_version: 1, task_revision: "rev-wide-20k", query_digest: DIG_C,
      query_tokens: ["wide"], objective: { kind: "enumerate" },
      subject_requirement: "any", temporal_requirement: { kind: "any" },
      allowed_realization_states: ["realized_current"],
      declared_scope: { domain_id: "dom-wide", scope_kind: "open_corpus" }
    });
    const seedRun = runConditionalFieldRecallWithReceipt({
      workspace_id: "ws-safety", query_text: "wide", authorized_scopes: ["project"],
      budget: { schema_version: CONDITIONAL_FIELD_SCHEMA_VERSION, work_units: 64_000, memory_bytes: 256_000, page_budget: 2, finalization_reserve: 50, min_envelope: 5 },
      delivery_budget: { max_total_tokens: 32_768, max_encoded_bytes: 65_536 },
      snapshot_id: SNAPSHOT_ID, interpretation_clock: INTERPRETATION_CLOCK, as_of: INTERPRETATION_CLOCK, expires_at: FAR_FUTURE_EXPIRY,
      enumeration_policy: "native_query", response_view: "passage",
      readers: {}
    } as unknown as ConditionalFieldRecallRequest);

    const offsetsSeen: number[] = [];
    const wideLoop = runTaskEvidenceObservationLoop({
      input: {
        workspace_id: "ws-safety", query_text: "wide", authorized_scopes: ["project"],
        budget: { schema_version: CONDITIONAL_FIELD_SCHEMA_VERSION, work_units: 64_000, memory_bytes: 256_000, page_budget: 2, finalization_reserve: 50, min_envelope: 5 },
        delivery_budget: { max_total_tokens: 32_768, max_encoded_bytes: 65_536 },
        snapshot_id: seedRun.index.snapshot_id, interpretation_clock: INTERPRETATION_CLOCK, as_of: INTERPRETATION_CLOCK, expires_at: FAR_FUTURE_EXPIRY,
        enumeration_policy: "native_query", response_view: "passage",
        readers: {
          sourceRoot: (req: SourceRootRequest) => {
            const start = Math.min(20_000, req.offset ?? 0);
            offsetsSeen.push(start);
            const end = Math.min(20_000, start + (req.byteLimit ?? 16_384));
            return {
              row: {
                kind: "source_record", workspace_id: "ws-safety", root_id: "root-wide-20k",
                revision: "v1", digest: DIG_C, evidence_object_id: null, scope_class: "project",
                content: wideText.slice(start, end), content_start: start, content_end: end,
                content_complete: end >= 20_000, original_complete: true, event_time: "2023-09-15T00:00:00.000Z"
              },
              unavailable: false, rowsRead: 1, bytesRead: end - start
            };
          }
        },
        task_evidence: { mode: "select", contract: wideContract, observations: [obsWide.observation], max_observation_steps: 0 }
      } as unknown as ConditionalFieldRecallRequest,
      initialIndex: seedRun.index, cost: new RequestCostLedger(), executionReceipt: seedRun.execution_receipt,
      deliveryId: "del-wide-20k", requestDigest: "req-wide-20k"
    });
    expect(offsetsSeen).toEqual([0, 16_384]);
    const wideEntry = wideLoop.index.entries.find((e) => e.target.kind === "source_evidence" && e.target.root_id === "root-wide-20k");
    expect(wideEntry?.target.kind === "source_evidence" ? wideEntry.target.span : undefined).toMatchObject({
      content_start: 0,
      content_end: 20_000,
      content_complete: true
    });
    expect(wideLoop.execution_receipt.task_delivery_receipt?.observed_count_bounds).toMatchObject({ min: 1, max: 1 });
  });

  it("caps contiguous continuation byteLimit in full view so 40KB source merges [0, 24000) without spilling to extra_fragments", () => {
    const srcText = "k".repeat(40_000);
    const srcCat = issueHostSpanCatalog(
      { workspace_id: "ws-safety", root_id: "root-full-40k", source_version: "v1", content_digest: DIG_C, start_byte: 0, end_byte: 40_000, text: srcText },
      { requested_subspans: [{ rel_start: 0, rel_end: 20_000 }] }
    );
    const span20k = requireHostSpan(srcCat, srcText.slice(0, 20_000));
    const obsFull = admitGroundedObservation(srcCat, {
      observation_id: "obs-full-20k", task_revision: "rev-full-40k", root_id: "root-full-40k",
      source_version: "v1", content_digest: DIG_C, mention_span_id: span20k.span_id,
      canonical_key: "full-wide-witness", compatibility_keys: ["fullwide"],
      subject_match: "true", category_match: "true", realization_state: "realized_current",
      temporal_reading: { kind: "undated" }
    });
    if (obsFull.status !== "admitted") throw new Error(obsFull.reason);
    const fullContract = TaskContractSchema.parse({
      contract_version: 1, task_revision: "rev-full-40k", query_digest: DIG_C,
      query_tokens: ["fullwide"], objective: { kind: "enumerate" },
      subject_requirement: "any", temporal_requirement: { kind: "any" },
      allowed_realization_states: ["realized_current"],
      declared_scope: { domain_id: "dom-full-40k", scope_kind: "open_corpus" }
    });
    const seedRun = runConditionalFieldRecallWithReceipt({
      workspace_id: "ws-safety", query_text: "fullwide", authorized_scopes: ["project"],
      budget: { schema_version: CONDITIONAL_FIELD_SCHEMA_VERSION, work_units: 64_000, memory_bytes: 256_000, page_budget: 2, finalization_reserve: 50, min_envelope: 5 },
      delivery_budget: { max_total_tokens: 24_000, max_encoded_bytes: 65_536 },
      snapshot_id: SNAPSHOT_ID, interpretation_clock: INTERPRETATION_CLOCK, as_of: INTERPRETATION_CLOCK, expires_at: FAR_FUTURE_EXPIRY,
      enumeration_policy: "native_query", response_view: "full",
      readers: {}
    } as unknown as ConditionalFieldRecallRequest);

    const callsSeen: Array<Readonly<{ offset: number; byteLimit: number | undefined }>> = [];
    const fullLoop = runTaskEvidenceObservationLoop({
      input: {
        workspace_id: "ws-safety", query_text: "fullwide", authorized_scopes: ["project"],
        budget: { schema_version: CONDITIONAL_FIELD_SCHEMA_VERSION, work_units: 64_000, memory_bytes: 256_000, page_budget: 2, finalization_reserve: 50, min_envelope: 5 },
        delivery_budget: { max_total_tokens: 24_000, max_encoded_bytes: 65_536 },
        snapshot_id: seedRun.index.snapshot_id, interpretation_clock: INTERPRETATION_CLOCK, as_of: INTERPRETATION_CLOCK, expires_at: FAR_FUTURE_EXPIRY,
        enumeration_policy: "native_query", response_view: "full",
        readers: {
          sourceRoot: (req: SourceRootRequest) => {
            const start = Math.min(40_000, req.offset ?? 0);
            callsSeen.push({ offset: start, byteLimit: req.byteLimit });
            const end = Math.min(40_000, start + (req.byteLimit ?? 16_384));
            return {
              row: {
                kind: "source_record", workspace_id: "ws-safety", root_id: "root-full-40k",
                revision: "v1", digest: DIG_C, evidence_object_id: null, scope_class: "project",
                content: srcText.slice(start, end), content_start: start, content_end: end,
                content_complete: end >= 40_000, original_complete: true, event_time: "2023-09-15T00:00:00.000Z"
              },
              unavailable: false, rowsRead: 1, bytesRead: end - start
            };
          }
        },
        task_evidence: { mode: "select", contract: fullContract, observations: [obsFull.observation], max_observation_steps: 0 }
      } as unknown as ConditionalFieldRecallRequest,
      initialIndex: seedRun.index, cost: new RequestCostLedger(), executionReceipt: seedRun.execution_receipt,
      deliveryId: "del-full-40k", requestDigest: "req-full-40k"
    });
    expect(callsSeen).toEqual([
      { offset: 0, byteLimit: 16_384 },
      { offset: 16_384, byteLimit: 7_616 }
    ]);
    const fullEntry = fullLoop.index.entries.find((e) => e.target.kind === "source_evidence" && e.target.root_id === "root-full-40k");
    const fullSpan = fullEntry?.target.kind === "source_evidence" ? fullEntry.target.span : undefined;
    expect(fullSpan).toMatchObject({ content_start: 0, content_complete: false });
    expect(fullSpan?.content_end).toBeGreaterThanOrEqual(20_000);
    expect(fullSpan?.content_end).toBeLessThanOrEqual(24_000);
    expect(Object.values(captureIndexPassageEnrichment(fullLoop.index) ?? {}).flatMap((item) => item.extra_fragments ?? [])).toEqual([]);
    expect(fullLoop.execution_receipt.task_delivery_receipt?.recoverable_observation_ids).toContain("obs-full-20k");
    expect(fullLoop.execution_receipt.task_delivery_receipt?.observed_count_bounds).toMatchObject({ min: 1, max: 1 });
  });

  it("does not apply continuation cap when next witness exceeds budgetMaxTokens with coveredCount=0 so full view rewindows [0, 600) to [600, 800)", () => {
    const srcText = "p".repeat(600) + "w".repeat(200) + "z".repeat(700);
    const cat = issueHostSpanCatalog(
      { workspace_id: "ws-safety", root_id: "root-rewindow-600-800", source_version: "v1", content_digest: DIG_C, start_byte: 0, end_byte: srcText.length, text: srcText },
      { requested_subspans: [{ rel_start: 600, rel_end: 800 }] }
    );
    const witSpan = requireHostSpan(cat, "w".repeat(200));
    const obsRes = admitGroundedObservation(cat, {
      observation_id: "obs-600-800", task_revision: "rev-600-800", root_id: "root-rewindow-600-800",
      source_version: "v1", content_digest: DIG_C, mention_span_id: witSpan.span_id,
      canonical_key: "rewindow-witness", compatibility_keys: ["rewindow600"],
      subject_match: "true", category_match: "true", realization_state: "realized_current",
      temporal_reading: { kind: "undated" }
    });
    if (obsRes.status !== "admitted") throw new Error(obsRes.reason);
    const contract = TaskContractSchema.parse({
      contract_version: 1, task_revision: "rev-600-800", query_digest: DIG_C,
      query_tokens: ["rewindow600"], objective: { kind: "enumerate" },
      subject_requirement: "any", temporal_requirement: { kind: "any" },
      allowed_realization_states: ["realized_current"],
      declared_scope: { domain_id: "dom-rewindow-600", scope_kind: "open_corpus" }
    });
    const prefixRow = {
      kind: "source_record" as const, workspace_id: "ws-safety", root_id: "root-rewindow-600-800",
      revision: "v1", digest: DIG_C, evidence_object_id: null, scope_class: "project",
      content: srcText.slice(0, 600), content_start: 0, content_end: 600,
      content_complete: false, original_complete: true, event_time: "2023-09-15T00:00:00.000Z"
    };
    const seedRun = runConditionalFieldRecallWithReceipt({
      workspace_id: "ws-safety", query_text: "rewindow600", authorized_scopes: ["project"],
      budget: { schema_version: CONDITIONAL_FIELD_SCHEMA_VERSION, work_units: 64_000, memory_bytes: 256_000, page_budget: 2, finalization_reserve: 50, min_envelope: 5 },
      delivery_budget: { max_total_tokens: 1000, max_encoded_bytes: 16_384 },
      snapshot_id: SNAPSHOT_ID, interpretation_clock: INTERPRETATION_CLOCK, as_of: INTERPRETATION_CLOCK, expires_at: FAR_FUTURE_EXPIRY,
      enumeration_policy: "native_query", response_view: "full",
      readers: {
        sourceRoots: () => ({ rows: [prefixRow], nativeVisits: 1, nativeBytes: 600, rowsRead: 1, bytesRead: 600, truncated: false, unavailable: false }),
        sourceRoot: () => ({ row: prefixRow, unavailable: false, rowsRead: 1, bytesRead: 600 })
      }
    } as unknown as ConditionalFieldRecallRequest);
    const seedEntry = seedRun.index.entries.find((e) => e.target.kind === "source_evidence" && e.target.root_id === "root-rewindow-600-800");
    expect(seedEntry?.target.kind === "source_evidence" ? seedEntry.target.span : undefined).toMatchObject({ content_start: 0, content_end: 600 });

    const callsSeen: Array<Readonly<{ offset: number; byteLimit: number | undefined }>> = [];
    const loopRes = runTaskEvidenceObservationLoop({
      input: {
        workspace_id: "ws-safety", query_text: "rewindow600", authorized_scopes: ["project"],
        budget: { schema_version: CONDITIONAL_FIELD_SCHEMA_VERSION, work_units: 64_000, memory_bytes: 256_000, page_budget: 2, finalization_reserve: 50, min_envelope: 5 },
        delivery_budget: { max_total_tokens: 700, max_encoded_bytes: 16_384 },
        snapshot_id: seedRun.index.snapshot_id, interpretation_clock: INTERPRETATION_CLOCK, as_of: INTERPRETATION_CLOCK, expires_at: FAR_FUTURE_EXPIRY,
        enumeration_policy: "native_query", response_view: "full",
        readers: {
          sourceRoot: (req: SourceRootRequest) => {
            const start = Math.min(srcText.length, req.offset ?? 0);
            callsSeen.push({ offset: start, byteLimit: req.byteLimit });
            const end = Math.min(srcText.length, start + (req.byteLimit ?? 700));
            return {
              row: {
                kind: "source_record", workspace_id: "ws-safety", root_id: "root-rewindow-600-800",
                revision: "v1", digest: DIG_C, evidence_object_id: null, scope_class: "project",
                content: srcText.slice(start, end), content_start: start, content_end: end,
                content_complete: end >= srcText.length, original_complete: true, event_time: "2023-09-15T00:00:00.000Z"
              },
              unavailable: false, rowsRead: 1, bytesRead: end - start
            };
          }
        },
        task_evidence: { mode: "select", contract, observations: [obsRes.observation], max_observation_steps: 0 }
      } as unknown as ConditionalFieldRecallRequest,
      initialIndex: seedRun.index, cost: new RequestCostLedger(), executionReceipt: seedRun.execution_receipt,
      deliveryId: "del-rewindow-600-800", requestDigest: "req-rewindow-600-800"
    });
    expect(callsSeen).toEqual([{ offset: 600, byteLimit: 700 }]);
    const outEntry = loopRes.index.entries.find((e) => e.target.kind === "source_evidence" && e.target.root_id === "root-rewindow-600-800");
    const outSpan = outEntry?.target.kind === "source_evidence" ? outEntry.target.span : undefined;
    expect(outSpan?.content_start).toBe(600);
    expect(outSpan?.content_end).toBeGreaterThanOrEqual(800);
    expect(outSpan?.content_end).toBeLessThanOrEqual(1300);
    expect(loopRes.execution_receipt.task_delivery_receipt?.recoverable_observation_ids).toContain("obs-600-800");
    expect(loopRes.execution_receipt.task_delivery_receipt?.observed_count_bounds).toMatchObject({ min: 1, max: 1 });
  });
});
