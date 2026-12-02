import { describe, expect, it } from "vitest";
import { SourceSemanticResourceLedger, type EvidenceCondition, type SourceIndexTarget } from "@do-soul/alaya-protocol";
import { StatementKeyRetention, STATEMENT_ASSOCIATION_KEYS_PER_ROOT, type EvidenceDemands, type StatementWitnessReader } from "../../source-index/statement-association.js";

const key = (id: string) => ({ root_key: id }) as unknown as SourceIndexTarget;
const condition = (statement: string): EvidenceCondition => ({ statement, speaker: "user", anchors: [] });
const demands2: EvidenceDemands = {
  status: "ready",
  vectors: [Float32Array.from([1, 0]), Float32Array.from([0, 1])],
  conditions: [condition("condA"), condition("condB")]
};
const zero = { work: 0, memory_bytes: 0, native_bytes: 0, sql_internal_work: "unknown" } as const;

function fillPrimary64(retention: StatementKeyRetention, root: string): void {
  for (let i = 0; i < STATEMENT_ASSOCIATION_KEYS_PER_ROOT; i++) {
    retention.consider(root, 0.99 - i * 0.001, Float32Array.from([0, 0]), key(`prim-${i}`), [0, 0]);
  }
}

function readAssociateKeys(retention: StatementKeyRetention, root: string): string[] {
  const seen: string[] = [];
  const witnesses: StatementWitnessReader = (_root, keys) => {
    seen.push(...keys.map((k) => k.root_key));
    return {
      status: "ready",
      resources: zero,
      session_time: null,
      inventory: {
        status: "captured",
        inventory: {
          contract: "host-occurrence-v1",
          issuer: { namespace: "test", workspace_id: "test", producer: "test", basis: "pinned_dataset" },
          occurrences: []
        }
      },
      witnesses: keys.map(() => ({ role: "user", anchors: [], statement: "ok" }))
    };
  };
  retention.associate([root], witnesses);
  return seen;
}

describe("StatementKeyRetention joint 65-item per-condition protection", () => {
  it("protects an incoming secondary-condition winner over redundant primary-condition incumbents", () => {
    const meter = new SourceSemanticResourceLedger({ work_units: 1e9, memory_bytes: 1e9 });
    const retention = new StatementKeyRetention(meter, () => { throw new Error("unexpected refusal"); }, demands2);
    fillPrimary64(retention, "r1");
    for (let i = 0; i < 64; i++) {
      retention.consider("r1", 0.5 - i * 0.001, Float32Array.from([1, 0]), key(`cand-A-${i}`), [0.9, 0]);
    }
    // Incoming B = 0.6 must be protected and evict weakest A incumbent
    retention.consider("r1", 0.1, Float32Array.from([0, 1]), key("cand-B-strong"), [0, 0.6]);
    // Weaker redundant B = 0.4 after B = 0.6 must be dropped without evicting any A = 0.9
    retention.consider("r1", 0.2, Float32Array.from([0, 1]), key("cand-B-weak"), [0, 0.4]);

    const keys = readAssociateKeys(retention, "r1");
    expect(keys).toContain("cand-B-strong");
    expect(keys).not.toContain("cand-B-weak");
  });

  it("replaces a weaker redundant pending candidate with a stronger incoming candidate on the same condition", () => {
    const meter = new SourceSemanticResourceLedger({ work_units: 1e9, memory_bytes: 1e9 });
    const retention = new StatementKeyRetention(meter, () => { throw new Error("unexpected refusal"); }, demands2);
    fillPrimary64(retention, "r1");
    for (let i = 0; i < 63; i++) {
      retention.consider("r1", 0.5, Float32Array.from([1, 0]), key(`cand-A-${i}`), [0.9, 0]);
    }
    retention.consider("r1", 0.4, Float32Array.from([1, 0]), key("cand-A-weak"), [0.85, 0]);
    retention.consider("r1", 0.4, Float32Array.from([1, 0]), key("cand-A-strong"), [0.95, 0]);

    const keys = readAssociateKeys(retention, "r1");
    expect(keys).toContain("cand-A-strong");
    expect(keys).not.toContain("cand-A-weak");
  });

  it("does not evict an incumbent when funding the incoming candidate exhausts the resource ledger", () => {
    const meter = new SourceSemanticResourceLedger({ work_units: 1e9, memory_bytes: 1e9 });
    let refusedPhase: string | undefined;
    const retention = new StatementKeyRetention(meter, (phase) => { refusedPhase = phase; }, demands2);
    fillPrimary64(retention, "r1");
    for (let i = 0; i < 64; i++) {
      retention.consider("r1", 0.5 - i * 0.001, Float32Array.from([1, 0]), key(`cand-A-${i}`), [0.9, 0]);
    }
    // Exhaust work before attempting incoming B = 0.6
    meter.work = 0;
    const pendingBefore = (retention as unknown as { pendingConditionByRoot: Map<string, Array<{ key: SourceIndexTarget }>> })
      .pendingConditionByRoot.get("r1")!.map((row) => row.key.root_key);
    expect(pendingBefore).toHaveLength(64);
    retention.consider("r1", 0.1, Float32Array.from([0, 1]), key("cand-B-unfunded"), [0, 0.6]);
    expect(refusedPhase).toBe("statement condition candidate retention");
    expect(retention.availability().status).toBe("unavailable");
  });
});
