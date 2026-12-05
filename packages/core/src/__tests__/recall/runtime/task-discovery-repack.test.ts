import {
  SourceSemanticResourceLedger, sourceIndexEntry, sourceRecallTarget,
  type GapLegalAction, type InformationIndex, type RecallTaskEvidenceContext
} from "@do-soul/alaya-protocol";
import { expect, it, vi } from "vitest";
import * as routing from "../../../recall/observation/task-gap-routing.js";
import { mergeVersionedPhysicalIntervals } from "../../../recall/observation/physical-interval-coverage.js";
import type { ConditionalFieldRecallRequest } from "../../../recall/runtime/recall-service-runner-types.js";
import { withTaskDistinctionMatcher } from "../../../recall/runtime/task-distinction-matcher.js";
import type { PoolSlot } from "../../../recall/runtime/task-pinned-hydration.js";
import { repackDiscovery } from "../../../recall/runtime/task-repack-candidates.js";
import { contractFor, makeExp } from "../observation/task-selector-fixtures.js";

function sourceSlot(exposure: ReturnType<typeof makeExp>): PoolSlot {
  const { text } = exposure;
  const pin = { ...exposure, root_kind: "source_record" as const, evidence_object_id: null };
  return {
    entry: { ...sourceIndexEntry({
      ...pin, association_milligrades: 500, hypothesis_id: "studio", program_state: "result",
      time_state: "undated", output_binding: "event"
    }), target: sourceRecallTarget(pin) },
    preview: text, start_byte: 0, end_byte: exposure.end_byte, retained_extent: "body",
    content_complete: true, original_complete: true
  };
}

function repack(text: string, query: string, limits = { work_units: 128, memory_bytes: 128_000 },
  discoveryActionKind?: GapLegalAction["kind"], covered = false) {
  const exposure = { ...makeExp("opened-turn", text), content_digest: `sha256:${"a".repeat(64)}` };
  const slot = sourceSlot(exposure);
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
    pool: { byRoot: new Map([["opened-turn", slot]]) }, addedRootIds: ["opened-turn"],
    budget: { max_total_tokens: 16_384, max_encoded_bytes: 32_768 }, fitCandidate: () => true,
    discoveryActionKind, discoveryBaseline: covered ? mergeVersionedPhysicalIntervals([exposure]) : undefined
  }, 2, assemble, meter, 0);
  return { result, assemble, meter, corpusCharge: charge.mock.calls.find(([, , phase]) => phase === "discovery distinctive corpus scan") };
}

it("matches saturated query topics in turn bodies and ignores speaker headers", () => {
  const slot = (root: string, text: string) =>
    sourceSlot({ ...makeExp(root, text), content_digest: `sha256:${"a".repeat(64)}` });
  const pool = new Map(Array.from({ length: 12 }, (_, index) => {
    const root = `turn-${index}`;
    return [root, slot(root, index < 8 ? "User: Jon: I inspected the dance studio and other studios." : "User: Jon: I went out for lunch.")] as const;
  }));
  const query = "What does Jon think the ideal dance studio should look like?";
  const contract = contractFor({ kind: "open_qa" });
  const meter = new SourceSemanticResourceLedger({ work_units: 8_000, memory_bytes: 128_000 });
  withTaskDistinctionMatcher({ contract }, query, pool, meter, (matches) => {
    expect(matches(slot("marley", "User: Jon: I'm after Marley flooring, which is what dance studios usually use."))).toBe(true);
    expect(matches(slot("weather", "User: Jon: Nice weather today!"))).toBe(false);
    expect(matches(slot("weather", "Jon: Nice weather today!"))).toBe(false);
  });
});

it.each([
  "User: Jon:",
  "User: Jon: \t",
  "User: Nice weather.\rUser: Jon: Nice weather.",
  "User: Nice weather.\r\nUser: Jon: Nice weather.",
  "User: Nice weather.\nUser: Jon: Nice weather."
])("rejects a speaker-name-only match against %j", (text) => {
  const slot = (root: string, body: string) =>
    sourceSlot({ ...makeExp(root, body), content_digest: `sha256:${"a".repeat(64)}` });
  const pool = new Map(Array.from({ length: 12 }, (_, index) =>
    [`turn-${index}`, slot(`turn-${index}`, "User: Jon: Nice weather.")] as const));
  const meter = new SourceSemanticResourceLedger({ work_units: 8_000, memory_bytes: 128_000 });
  withTaskDistinctionMatcher({ contract: contractFor({ kind: "open_qa" }) }, "Jon", pool, meter, (matches) => {
    expect(matches(slot("speaker-header", text))).toBe(false);
    expect(matches(slot("named-in-body", "User: Anna: Jon told me about the weather."))).toBe(true);
  });
});

it("charges contract and bridge query bytes before tokenization and scans the contract once", () => {
  const query_tokens = Array.from({ length: 256 }, (_, index) => String(index).padEnd(256, "x"));
  const contract = { ...contractFor({ kind: "open_qa" }), query_tokens, target_subject: "Élodie",
    premise_goals: [{ goal_id: "location", focus_tokens: ["臺北"] }] };
  const task = { contract, bridge_hints: [{ query_hint: "Find the café", bridge_tokens: ["珈琲"] }] };
  const contractTokens = vi.spyOn(routing, "directoryQueryTokens");
  const bridgeTokens = vi.spyOn(routing, "hintDirectoryTokens");
  const select = vi.fn(() => true);
  try {
    for (const limits of [{ work_units: 128, memory_bytes: 1_000_000 }, { work_units: 1_000, memory_bytes: 128_000 }]) {
      const meter = new SourceSemanticResourceLedger(limits);
      expect(() => withTaskDistinctionMatcher(task, "Jon", new Map(), meter, select, ["Café"]))
        .toThrow("discovery distinctive query scan budget exhausted");
      expect(meter.bytes).toBe(limits.memory_bytes);
    }
    expect(contractTokens).not.toHaveBeenCalled();
    expect(bridgeTokens).not.toHaveBeenCalled();
    expect(select).not.toHaveBeenCalled();

    const meter = new SourceSemanticResourceLedger({ work_units: 1_000, memory_bytes: 1_000_000 });
    const charge = vi.spyOn(meter, "charge");
    expect(withTaskDistinctionMatcher(task, "Jon", new Map(), meter, select, ["Café"])).toBe(true);
    const queryBytes = 256 * 256 + Buffer.byteLength("JonCaféÉlodie臺北Find the café珈琲");
    expect(charge).toHaveBeenCalledWith(1 + Math.ceil(queryBytes / 256), 64 + 8 * queryBytes, "discovery distinctive query scan");
    expect(contractTokens).toHaveBeenCalledExactlyOnceWith(contract);
    expect(bridgeTokens).toHaveBeenCalledExactlyOnceWith(task.bridge_hints);
  } finally {
    contractTokens.mockRestore();
    bridgeTokens.mockRestore();
  }
});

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
