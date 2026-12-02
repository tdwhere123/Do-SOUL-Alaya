import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  GuardConstraintSchema,
  SoulRecallPassageResponseSchema,
  SourceSemanticResourceLedger,
  projectPassageRecallResponse,
  renderPassageRecallText,
  type TaskContract
} from "@do-soul/alaya-protocol";
import { admitGroundedObservation, issueHostSpanCatalog, requireHostSpan } from "../../../index.js";
import { captureIndexPassageEnrichment, captureIndexPreviews, captureIndexSourceMetadata } from "../../../recall/runtime/recall-index-commit.js";
import { runConditionalFieldRecallWithReceipt } from "../../../recall/runtime/recall-service-runner.js";
import type { ConditionalFieldRecallRequest } from "../../../recall/runtime/recall-service-runner-types.js";
import { buildProjectionOpts } from "../../../recall/runtime/task-evidence-loop-repack.js";
import { encodeRecallAssembly } from "../../../recall/runtime/recall-page-encoding.js";
import { defaultBudget, FAR_FUTURE_EXPIRY, INTERPRETATION_CLOCK, SNAPSHOT_ID } from "../conditional-field/reference/deployment.fixture.js";

const workspaceId = "witness-windows";
const rootId = "pinned-source";
const contract: TaskContract = {
  contract_version: 1, task_revision: "witness-window", query_digest: "witness-window",
  query_tokens: ["anchor"], objective: { kind: "enumerate" },
  subject_requirement: "any", temporal_requirement: { kind: "any" },
  allowed_realization_states: ["realized_current"], declared_scope: { domain_id: "fixture", scope_kind: "open_corpus" }
};

function pinnedSource(text: string, witnesses: readonly string[], prefixLimit: number, tailLimit = Number.MAX_SAFE_INTEGER) {
  const bytes = Buffer.from(text);
  const digest = `sha256:${createHash("sha256").update(bytes).digest("hex")}`;
  const pin = { workspace_id: workspaceId, root_id: rootId, source_version: "v1", content_digest: digest };
  const spans = witnesses.map((witness) => {
    const start = bytes.indexOf(witness);
    return { rel_start: start, rel_end: start + Buffer.byteLength(witness) };
  });
  const catalog = issueHostSpanCatalog({ ...pin, start_byte: 0, end_byte: bytes.length, text }, { requested_subspans: spans });
  const signedSpans = witnesses.map((witness) => requireHostSpan(catalog, witness));
  const observation = admitGroundedObservation(catalog, {
    observation_id: "target-observation", task_revision: contract.task_revision,
    root_id: rootId, source_version: "v1", content_digest: digest, mention_span_id: signedSpans[0]!.span_id,
    canonical_key: "anchor", compatibility_keys: ["anchor"], subject_match: "true", category_match: "true",
    realization_state: "realized_current", temporal_reading: { kind: "undated" }
  });
  if (observation.status !== "admitted") throw new Error(observation.reason);
  const reads: Array<readonly [number, number]> = [];
  const slice = (start: number, limit: number) => {
    let end = Math.min(start + limit, bytes.length);
    while (end > start && end < bytes.length && (bytes[end]! & 0xc0) === 0x80) end -= 1;
    return {
      kind: "source_record" as const, workspace_id: workspaceId, root_id: rootId,
      revision: "v1", digest, scope_class: "project", evidence_object_id: null, event_time: INTERPRETATION_CLOCK,
      content: bytes.subarray(start, end).toString("utf8"), content_start: start, content_end: end,
      content_complete: end === bytes.length, original_complete: true
    };
  };
  const prefix = slice(0, prefixLimit);
  const readers: ConditionalFieldRecallRequest["readers"] = {
    sourceRoots: () => ({
      rows: [prefix], nativeVisits: 1, nativeBytes: prefix.content_end, rowsRead: 1,
      bytesRead: prefix.content_end, unavailable: false, truncated: false
    }),
    sourceRoot: (req) => {
      expect(req.revision).toBe(pin.source_version);
      expect(req.digest).toBe(pin.content_digest);
      const start = Math.min(bytes.length, req.offset ?? 0);
      const row = slice(start, Math.min(req.byteLimit ?? 4096, start === 0 ? prefixLimit : tailLimit));
      reads.push([start, row.content_end]);
      return { row, rowsRead: 1, bytesRead: row.content_end - start, unavailable: false };
    }
  };
  return { bytes, readers, reads, observation: observation.observation, signedSpans };
}

function delivery(source: ReturnType<typeof pinnedSource>, view: "full" | "passage", maxSteps = 0,
  guards: NonNullable<NonNullable<ConditionalFieldRecallRequest["task_evidence"]>["guard_constraints"]> = []) {
  const request: ConditionalFieldRecallRequest = {
    workspace_id: workspaceId, query_text: "anchor", authorized_scopes: ["project"],
    budget: defaultBudget({ work_units: 64_000, memory_bytes: 512_000, page_budget: 1 }),
    delivery_budget: { max_total_tokens: 4096, max_encoded_bytes: 65_536 },
    snapshot_id: SNAPSHOT_ID, interpretation_clock: INTERPRETATION_CLOCK, as_of: INTERPRETATION_CLOCK,
    expires_at: FAR_FUTURE_EXPIRY, enumeration_policy: "native_query", response_view: view, readers: source.readers,
    task_evidence: { mode: "select", contract, observations: [source.observation], guard_constraints: guards, max_observation_steps: maxSteps }
  };
  const result = runConditionalFieldRecallWithReceipt(request);
  const { index, surface } = result;
  const wire = encodeRecallAssembly(index, captureIndexPreviews(index, source.readers, workspaceId),
    captureIndexSourceMetadata(index), request.delivery_budget!.max_total_tokens, result.delivery_id ?? "witness-window-test",
    undefined, surface?.member_index, new SourceSemanticResourceLedger({ work_units: 10_000, memory_bytes: 1_000_000 }));
  const enrichment = captureIndexPassageEnrichment(index);
  const receipt = result.execution_receipt.task_delivery_receipt!;
  expect(receipt.within_wire_budget).toBe(true);
  const passage = SoulRecallPassageResponseSchema.parse({
    ...projectPassageRecallResponse(wire, buildProjectionOpts(enrichment, surface)),
    task_delivery_receipt: receipt
  });
  if (view === "passage") expect(Buffer.byteLength(renderPassageRecallText(passage))).toBeLessThanOrEqual(65_536);
  return { wire, passage, receipt };
}

function sourceFragments(result: ReturnType<typeof delivery>) {
  return result.passage.items.flatMap((item) => item.kind === "source_passage" ? item.fragments : []);
}

describe("task witness windows at the Core recall boundary", () => {
  it.each(["full", "passage"] as const)("delivers the signed multibyte tail from a full storage window in %s view", (view) => {
    const witness = "é🙂 tail evidence";
    const text = `anchor${"x".repeat(6394)}${witness}${"z".repeat(5000)}`;
    const wide = pinnedSource(text, [witness], 800);
    const short = pinnedSource(text, [witness], 800, Buffer.byteLength(witness));
    for (const source of [wide, short]) {
      const result = delivery(source, view);
      expect(result.receipt.recoverable_observation_ids).toEqual(["target-observation"]);
      const fragments = sourceFragments(result);
      expect(fragments.some((f) => f.start_byte <= 6400 && f.end_byte >= 6400 + Buffer.byteLength(witness))).toBe(true);
      for (const f of fragments) expect(f.text).toBe(source.bytes.subarray(f.start_byte, f.end_byte).toString("utf8"));
      if (view === "full") expect(fragments).toHaveLength(1);
    }
    expect(wide.reads).toContainEqual([6400, 10_496]);
    expect(short.reads).toContainEqual([6400, 6400 + Buffer.byteLength(witness)]);
  });

  it.each(["full", "passage"] as const)("re-windows a source when its signed tail would be clipped by disclosure overhead in %s view", (view) => {
    const witness = "é🙂 tail evidence";
    const text = `anchor${"x".repeat(3924)}${witness}${"z".repeat(3980 - 3930 - Buffer.byteLength(witness))}`;
    const source = pinnedSource(text, [witness], 3980);
    const result = delivery(source, view);
    expect(result.receipt.recoverable_observation_ids).toEqual(["target-observation"]);
    expect(result.wire.results[0]?.content_preview).toContain(witness);
  });

  it("hydrates a disjoint signed guard even when its pin already delivered the mention", () => {
    const mention = "anchor";
    const guard = "é🙂 guard evidence";
    const source = pinnedSource(`${mention}${"x".repeat(6394)}${guard}${"z".repeat(5000)}`, [mention, guard], 800);
    const result = delivery(source, "passage", 0, [GuardConstraintSchema.parse({
      expr: { op: "const", value: true },
      provenance: { kind: "source_witness", supporting_spans: [source.signedSpans[1]] }
    })]);
    expect(result.receipt.recoverable_observation_ids).toEqual(["target-observation"]);
    expect(source.reads).toContainEqual([6400, 10_496]);
    const fragments = sourceFragments(result);
    expect(fragments.map((f) => f.start_byte)).toEqual([0, 6400]);
    expect(fragments[0]!.end_byte).toBeLessThan(6400);
    for (const f of fragments) expect(f.text).toBe(source.bytes.subarray(f.start_byte, f.end_byte).toString("utf8"));
  });

  it("delivers one contiguous full-view window across adjacent storage chunks", () => {
    const mention = "anchor";
    const guard = "é🙂 guard evidence";
    const source = pinnedSource(`${"x".repeat(794)}${mention}${"y".repeat(400)}${guard}${"z".repeat(5000)}`, [mention, guard], 800);
    const result = delivery(source, "full", 0, [GuardConstraintSchema.parse({
      expr: { op: "const", value: true },
      provenance: { kind: "source_witness", supporting_spans: [source.signedSpans[1]] }
    })]);
    expect(source.reads.some(([start, end]) => start === 800 && end >= 1200 + Buffer.byteLength(guard))).toBe(true);
    const fragments = sourceFragments(result);
    expect(fragments).toHaveLength(1);
    const fragment = fragments[0]!;
    expect(fragment.start_byte).toBeLessThanOrEqual(794);
    expect(fragment.end_byte).toBeGreaterThanOrEqual(1200 + Buffer.byteLength(guard));
    expect(fragment.text).toBe(source.bytes.subarray(fragment.start_byte, fragment.end_byte).toString("utf8"));
  });

  it("keeps the encoded incumbent when an observation step reads a larger non-improving chunk", () => {
    const witness = "é🙂 tail evidence";
    const witnessBytes = Buffer.byteLength(witness);
    const text = `anchor${"x".repeat(6394)}${witness}${"z".repeat(5000)}`;
    const withoutStep = delivery(pinnedSource(text, [witness], 800, witnessBytes), "passage");
    const source = pinnedSource(text, [witness], 800, witnessBytes);
    const wideRead = pinnedSource(text, [witness], 800);
    const withStep = delivery({ ...source, readers: {
      ...source.readers,
      sourceRoot: (req) => (req.offset === 0 || req.offset === 6400 ? source : wideRead).readers.sourceRoot!(req)
    } }, "passage", 1);
    expect(wideRead.reads.some(([start, end]) => end - start === 4096)).toBe(true);
    expect(withStep.receipt.resource_vector.open_actions_taken).toBe(1);
    expect(withStep.receipt.recoverable_observation_ids).toEqual(["target-observation"]);
    expect(sourceFragments(withStep)).toEqual(sourceFragments(withoutStep));
  });
});
