import {
  SourceSemanticResourceLedger, sourceIndexEntry, sourceRecallTarget,
  type GapLegalAction, type InformationIndex, type RecallTaskEvidenceContext
} from "@do-soul/alaya-protocol";
import { expect, it, vi } from "vitest";
import * as routing from "../../../recall/observation/task-gap-routing.js";
import { mergeVersionedPhysicalIntervals } from "../../../recall/observation/physical-interval-coverage.js";
import type { ConditionalFieldRecallRequest } from "../../../recall/runtime/recall-service-runner-types.js";
import type { PoolSlot } from "../../../recall/runtime/task-pinned-hydration.js";
import { repackDiscovery } from "../../../recall/runtime/task-repack-candidates.js";
import { contractFor, makeExp } from "../observation/task-selector-fixtures.js";

function repack(text: string, query: string, limits = { work_units: 128, memory_bytes: 128_000 },
  discoveryActionKind?: GapLegalAction["kind"], covered = false) {
  const exposure = { ...makeExp("opened-turn", text), content_digest: `sha256:${"a".repeat(64)}` };
  const pin = { ...exposure, root_kind: "source_record" as const, evidence_object_id: null };
  const slot: PoolSlot = {
    entry: { ...sourceIndexEntry({
      ...pin, association_milligrades: 500, hypothesis_id: "studio", program_state: "result",
      time_state: "undated", output_binding: "event"
    }), target: sourceRecallTarget(pin) },
    preview: text, start_byte: 0, end_byte: exposure.end_byte, retained_extent: "body",
    content_complete: true, original_complete: true
  };
  const input = { query_text: query, workspace_id: exposure.workspace_id, response_view: "full" } as ConditionalFieldRecallRequest;
  const baseIndex = {} as InformationIndex;
  const baseTask: RecallTaskEvidenceContext = {
    contract: { ...contractFor({ kind: "open_qa" }), query_tokens: [query] }, observations: [], mode: "select"
  };
  const assemble = vi.fn(() => ({ index: baseIndex, bytes: 0, previews: new Map(), metadata: {} }));
  const meter = new SourceSemanticResourceLedger(limits);
  const charge = vi.spyOn(meter, "charge");
  const result = repackDiscovery({
    input, baseIndex, baseTask, incumbentRoots: [], initialSeedRootIds: new Set(),
    pool: { byRoot: new Map([[exposure.root_id, slot]]) }, addedRootIds: [exposure.root_id],
    budget: { max_total_tokens: 16_384, max_encoded_bytes: 32_768 }, fitCandidate: () => true,
    discoveryActionKind, discoveryBaseline: covered ? mergeVersionedPhysicalIntervals([exposure]) : undefined
  }, 2, assemble, meter, 0);
  return { result, assemble, meter, corpusCharge: charge.mock.calls.find(([, , phase]) => phase === "discovery distinctive corpus scan") };
}

it("uses opening authorization only for novel bytes from an opening action", () => {
  const body = "The locker code is 7391.";
  for (const action of ["open_directory_entry", "open_at"] as const) {
    expect(repack(body, "yoga", undefined, action).result.selectedRootIds).toEqual(["opened-turn"]);
    expect(repack(body, "yoga", undefined, action, true).result.assembled).toBeUndefined();
  }
  for (const action of ["adjacent_turns", "bridge_recall"] as const) {
    expect(repack(body, "yoga", undefined, action).result.assembled).toBeUndefined();
  }
});

it("prices corpus work and memory by actual UTF-8 bytes and rejects before tokenization under either tight allowance", () => {
  const short = repack("paint", "paint");
  const longText = `paint ${"x".repeat(3_979)}`;
  expect(Buffer.byteLength(longText)).toBe(3_985);
  const long = repack(longText, "paint");
  expect(short.result.assembled).toBeDefined();
  expect(long.result.assembled).toBeDefined();
  expect(long.corpusCharge?.[0]).toBeGreaterThan(short.corpusCharge![0]);
  expect(long.corpusCharge?.[1]).toBeGreaterThan(short.corpusCharge![1]);
  expect(long.meter.spentWork).toBeGreaterThan(short.meter.spentWork);
  expect(long.meter.spentBytes).toBeGreaterThan(short.meter.spentBytes);
  const corpus = vi.spyOn(routing, "computeCorpusTokenStats");
  try {
    for (const limits of [{ work_units: 10, memory_bytes: 128_000 }, { work_units: 128, memory_bytes: 1_024 }]) {
      const limited = repack(longText, "paint", limits);
      expect(limited.corpusCharge).toBeDefined();
      expect(limited.result).toMatchObject({ selectedRootIds: [], assembled: undefined, retainIncumbentBackup: true });
      expect(limited.assemble).not.toHaveBeenCalled();
      expect(limited.meter.bytes).toBe(limits.memory_bytes);
    }
    expect(corpus).not.toHaveBeenCalled();
  } finally {
    corpus.mockRestore();
  }
});
