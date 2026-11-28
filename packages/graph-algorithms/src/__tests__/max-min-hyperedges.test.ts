import { describe, expect, it } from "vitest";
import { solveMaxMinField, type MaxMinHyperedge, type MaxMinInput } from "../max-min-field.js";

function enumerateFixedPoint(input: MaxMinInput): Map<string, number> {
  const values = new Map(input.seeds);
  const rules: readonly MaxMinHyperedge[] = input.hyperedges ?? [];
  let changed = true;
  while (changed) {
    changed = false;
    for (const { from, to, strength, kind } of rules) {
      const candidates = from.map((id) => values.get(id) ?? -1);
      const grade = Math.min(strength, kind === "and" ? Math.min(input.top, ...candidates) : Math.max(-1, ...candidates));
      if (grade < 0 || grade <= (values.get(to) ?? -1)) continue;
      values.set(to, grade);
      changed = true;
    }
  }
  return values;
}

describe("max-min hyperedge settlement", () => {
  it("matches an independent fixed-point iteration across interruption widths", () => {
    const nodeIds = ["a", "b", "c", "d", "e"];
    for (let i = 0; i < 60; i++) {
      const input: MaxMinInput = {
        nodeIds, bottom: 0, top: 10, transitions: [],
        seeds: new Map([["a", i % 10], ["c", (i * 7) % 10]]),
        hyperedges: nodeIds.flatMap((to, index) =>
          ["and", "or"].map((kind, op): MaxMinHyperedge => ({
            id: JSON.stringify([to, op]), to, kind: kind === "and" ? "and" : "or",
            strength: (i + index * 5 + op) % 11,
            from: nodeIds.filter((_, j) => (i + index * 3 + j * 7 + op) % 5 < 2)
          })))
      };
      for (const workLimit of [1, 3, 9]) {
        let result = solveMaxMinField({ ...input, workLimit });
        let pages = 1;
        while (!result.complete && pages < 200) {
          result = solveMaxMinField({ ...input, seeds: new Map(), workLimit,
            priorValues: result.values, workQueue: result.workQueue, settlement: result.settlement });
          expect(result.steps).toBeLessThanOrEqual(workLimit);
          pages++;
        }
        expect(result.complete).toBe(true);
        const expected = [...enumerateFixedPoint(input)].sort();
        expect([...result.values].sort()).toEqual(expected);
        expect([...result.settlement.settledValues].sort()).toEqual(expected);
      }
    }
  });

  it("keeps the zero witness and an unsettled head separate from an unreachable rule", () => {
    const input: MaxMinInput = {
      nodeIds: ["source", "independent", "head", "missing", "unreachable"], bottom: 0, top: 10,
      transitions: [], seeds: new Map([["source", 0]]),
      hyperedges: [
        { id: "axiom", kind: "and", from: [], to: "independent", strength: 7 },
        { id: "proof", kind: "and", from: ["source", "independent"], to: "head", strength: 7 },
        { id: "blocked", kind: "and", from: ["source", "missing"], to: "unreachable", strength: 9 }
      ],
      workLimit: 3
    };
    const paused = solveMaxMinField(input);
    expect(paused.values.get("head")).toBe(0);
    expect(paused.settlement.settledValues.has("head")).toBe(false);
    expect(paused.settlement.witnesses.get("head")).toEqual({
      kind: "rule", ruleId: "proof", grade: 0, premises: ["source", "independent"]
    });
    expect(solveMaxMinField({ ...input, workLimit: undefined }).values.has("unreachable")).toBe(false);
  });
});
