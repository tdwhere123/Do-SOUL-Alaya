import { describe, expect, it } from "vitest";
import { MemoryDimension, ScopeClass } from "@do-soul/alaya-protocol";
import {
  captureIndexPreviews,
  captureIndexSourceMetadata,
  encodeRecallResult,
  runConditionalFieldRecall,
  toSourceObserverRow
} from "../../../../recall/recall-service.js";
import { FAR_FUTURE_EXPIRY, defaultBudget, SNAPSHOT_ID, INTERPRETATION_CLOCK } from "../reference/deployment.fixture.js";
import { BoundedIndexPayload } from "../../../../recall/runtime/index-payload.js";

function recall(metadata: boolean, encodedBytes?: number) {
  const row = toSourceObserverRow({
    object_id: "memory", sourceRevision: "rev", content: "needle source content",
    lifecycle_state: "active", scope_class: "project", dimension: "episode",
    ...(metadata ? {
      evidence_refs: ["capsule"],
      staged_warnings: [{ kind: "evidence_missing" as const, severity: "warning" as const,
        policy: "fixture", summary: "Source needs review", resolution_options: ["request_evidence" as const] }]
    } : {})
  });
  return runConditionalFieldRecall({
    workspace_id: "workspace", query_text: "needle", budget: defaultBudget(),
    ...(encodedBytes === undefined ? {} : { delivery_budget: { max_total_tokens: 2_000, max_encoded_bytes: encodedBytes } }),
    snapshot_id: SNAPSHOT_ID, interpretation_clock: INTERPRETATION_CLOCK,
    as_of: INTERPRETATION_CLOCK, expires_at: FAR_FUTURE_EXPIRY,
    readers: {
      lexical: () => ({ ids: ["memory"], nativeVisits: 1, nativeBytes: 6,
        rowsRead: 1, bytesRead: 6, truncated: false }),
      source: () => ({ row, rowsRead: 1, bytesRead: Buffer.byteLength(JSON.stringify(row)), unavailable: false })
    },
    authorized_scopes: null
  });
}

describe("bounded source metadata retention", () => {
  it("preserves source references and supplied warnings without changing association or minting witnesses", () => {
    const bare = recall(false);
    const enriched = recall(true);
    expect(enriched.entries).toHaveLength(1);
    expect(enriched.entries.map((entry) => [entry.object_id, entry.association_milligrades]))
      .toEqual(bare.entries.map((entry) => [entry.object_id, entry.association_milligrades]));
    expect(captureIndexSourceMetadata(enriched)).toMatchObject({ memory: {
      evidence_refs: ["capsule"], staged_warnings: [{ kind: "evidence_missing" }]
    } });
    expect(enriched.entries[0]?.explanation_ids).toEqual(bare.entries[0]?.explanation_ids);
    expect(JSON.stringify(enriched)).not.toContain("capsule");
  });

  it("copies observed dimension and scope onto candidates instead of overwriting them", () => {
    const index = recall(false);
    const encoded = encodeRecallResult(
      index,
      captureIndexPreviews(index, { source: () => ({ row: null, rowsRead: 0, bytesRead: 0, unavailable: false }) }, "workspace"),
      undefined,
      captureIndexSourceMetadata(index)
    );
    expect(encoded.candidates[0]?.dimension).toBe(MemoryDimension.EPISODE);
    expect(encoded.candidates[0]?.scope_class).toBe(ScopeClass.PROJECT);
  });

  it("refuses an undersized public envelope and exposes no source metadata in its error", () => {
    let failure: unknown;
    try { recall(true, 100); } catch (error) { failure = error; }
    expect(failure).toMatchObject({ code: "CONFLICT", details: {
      outcome: "resource_exhausted", resource: "encoded_page", available_bytes: 100,
      required_bytes: expect.any(Number)
    } });
    expect(JSON.stringify(failure)).not.toContain("capsule");
    expect(JSON.stringify(failure)).not.toContain("Source needs review");
    expect(JSON.stringify(failure)).not.toContain("needle source content");
    expect(captureIndexSourceMetadata(recall(true))).toMatchObject({ memory: { evidence_refs: ["capsule"] } });
  });

  it("replaces a cached body with an object hint without exposing source references", () => {
    const payload = new BoundedIndexPayload({
      sourceFacts: new Map([["memory", { object_id: "memory", content: "protected body", evidence_refs: ["private-ref"] }]]),
      previewCache: { memory: "protected body" }, readers: {}, workspaceId: "workspace",
      remainingMemoryBytes: 1000, manifestationFor: () => "hint"
    });
    expect(payload.finalize(recall(false).entries, 5).complete).toBe(true);
    expect(payload.previews.get("memory")).toBe("[memory ref: memory]");
    expect(payload.sourceMetadata).toEqual({});
  });
});
