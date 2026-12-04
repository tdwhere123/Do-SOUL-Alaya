import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { parseManifestQaArgs } from "../../cli/manifest-qa/args.js";
import { openCompletionCache } from "../../cli/manifest-qa/cache.js";
import { assignGroupsToShards } from "../../cli/manifest-qa/parallel-shards.js";
import { runCli } from "../../cli/index.js";
import { QUESTION, nativeRecallFixture } from "../runs/recall-measurement/native-recall.test-support.js";
import * as cacheModule from "../../cli/manifest-qa/cache.js";

const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

describe("manifest-qa --jobs", () => {
  it("balances groups by item count with deterministic ties", () => {
    const grouped = [
      { items: ["a"] },
      { items: ["b", "c", "d"] },
      { items: ["e", "f"] },
      { items: ["g", "h"] }
    ];
    const shards = assignGroupsToShards(grouped, 2);
    expect(shards).toHaveLength(2);
    expect(shards.map((shard) => shard.reduce((sum, group) => sum + group.items.length, 0)).sort((a, b) => a - b)).toEqual([4, 4]);
    expect(assignGroupsToShards(grouped, 1)).toHaveLength(1);
    expect(assignGroupsToShards(grouped, 9)).toHaveLength(4);
  });

  it("enforces a shared usd cap across concurrent cache connections", () => {
    const root = mkdtempSync(join(tmpdir(), "manifest-qa-budget-"));
    roots.push(root);
    const budget = join(root, "budget.sqlite");
    const left = openCompletionCache(join(root, "left.sqlite"), { path: budget, usdCap: 1 });
    const right = openCompletionCache(join(root, "right.sqlite"), { path: budget, usdCap: 1 });
    left.reserveAttemptUsd(0.7);
    expect(() => right.reserveAttemptUsd(0.7)).toThrow(/usd cap/);
    left.settleReservedAttempt(0.7, { prompt_tokens: 10, completion_tokens: 2 }, 0.2);
    right.reserveAttemptUsd(0.7);
    right.close();
    left.close();
  });

  it("emits planned-item order for --jobs 2 and removes shard artifacts after a cached replay", async () => {
    const f1 = await nativeRecallFixture("Alpha project was mentioned on 2023-09-10.");
    const f2 = await nativeRecallFixture("Beta project was mentioned on 2023-09-11.");
    roots.push(f1.root, f2.root);
    const runRoot = mkdtempSync(join(tmpdir(), "manifest-qa-jobs-"));
    roots.push(runRoot);
    const clockA = "2020-01-01T00:00:00.000Z";
    const clockB = "2035-09-15T00:00:00.000Z";
    const clockC = "2035-09-20T00:00:00.000Z";
    const manifest = join(runRoot, "manifest.json");
    writeFileSync(manifest, JSON.stringify({
      items: [
        {
          question_id: "q-clock-a",
          question: QUESTION,
          question_type: "single-session-user",
          gold_answer: "Alpha project",
          config: { ...f1.admitted.plan.config, interpretation_clock: clockA }
        },
        {
          question_id: "q-clock-b",
          question: QUESTION,
          question_type: "single-session-user",
          gold_answer: "Alpha project",
          config: { ...f1.admitted.plan.config, interpretation_clock: clockB }
        },
        {
          question_id: "q-snap-2",
          question: QUESTION,
          question_type: "single-session-user",
          gold_answer: "Beta project",
          config: { ...f2.admitted.plan.config, interpretation_clock: clockC }
        }
      ]
    }));
    const savedUrl = process.env.ALAYA_QA_PROVIDER_URL;
    const savedKey = process.env.ALAYA_QA_API_KEY;
    const savedModel = process.env.ALAYA_QA_MODEL;
    const savedJudge = process.env.ALAYA_QA_JUDGE_MODEL;
    process.env.ALAYA_QA_PROVIDER_URL = "http://127.0.0.1:9/v1";
    process.env.ALAYA_QA_API_KEY = "unused-provider-free-key";
    process.env.ALAYA_QA_MODEL = "gpt-4o-mini";
    process.env.ALAYA_QA_JUDGE_MODEL = "gpt-4o-mini";
    try {
      const warmOut = join(runRoot, "out-warm");
      const cacheDb = join(runRoot, "cache.sqlite");
      const realOpenCache = openCompletionCache;
      const cacheSpy = vi.spyOn(cacheModule, "openCompletionCache").mockImplementation((dbPath) => {
        const inner = realOpenCache(dbPath);
        return {
          ...inner,
          get(key) {
            const hit = inner.get(key);
            if (hit !== undefined) return hit;
            const sysText = key.messages.find((m) => m.role === "system")?.content ?? "";
            const userText = key.messages.find((m) => m.role === "user")?.content ?? "";
            const synthetic = userText.includes("Directory lines:")
              ? JSON.stringify({
                question_time_intervals: [],
                evidence_conditions: [],
                bridge_queries: [],
                directory_labels: [],
                objective_kind: "open_qa",
                identity_sort: "entity"
              })
              : userText.includes("Candidate spans:")
                ? JSON.stringify({
                  observations: [{
                    ref: "C01",
                    subject_match: "true",
                    category_match: "true",
                    realization_state: "realized_current",
                    entity_slug: "project"
                  }]
                })
                : userText.includes("GOLD") || sysText.includes("grader") || sysText.includes("Judge")
                  ? "yes"
                  : JSON.stringify({
                    qualifying_operands: [],
                    reasoning_and_math: "",
                    premise_checks: [],
                    must_abstain: false,
                    final_answer: userText.includes("Beta") ? "Beta project" : "Alpha project"
                  });
            inner.put(key, synthetic, { prompt_tokens: 10, completion_tokens: 2 });
            return inner.get(key);
          }
        };
      });
      expect(await runCli([
        "manifest-qa", "--manifest", manifest, "--out", warmOut, "--cache-sqlite", cacheDb, "--usd-cap", "0",
        "--task-observation-steps", "1", "--qa-navigator", "thin"
      ])).toBe(0);
      cacheSpy.mockRestore();

      const jobsOut = join(runRoot, "out-jobs");
      expect(await runCli([
        "manifest-qa", "--manifest", manifest, "--out", jobsOut, "--cache-sqlite", cacheDb, "--usd-cap", "0", "--jobs", "2",
        "--task-observation-steps", "1", "--qa-navigator", "thin"
      ])).toBe(0);
      const verdicts = readFileSync(join(jobsOut, "verdicts.jsonl"), "utf8").trim().split("\n")
        .map((line) => JSON.parse(line) as { questionId: string; cohort: string });
      const receipts = readFileSync(join(jobsOut, "receipts.jsonl"), "utf8").trim().split("\n")
        .map((line) => JSON.parse(line) as { question_id: string; cohort: string });
      expect(verdicts.map((row) => row.questionId)).toEqual(["q-clock-a", "q-clock-b", "q-snap-2"]);
      expect(receipts.map((row) => row.question_id)).toEqual(["q-clock-a", "q-clock-b", "q-snap-2"]);
      for (const receipt of receipts) {
        expect(receipt).toMatchObject({ task_observation_steps_requested: 1, qa_navigator_mode: "thin" });
      }
      expect(existsSync(join(jobsOut, "_shards"))).toBe(false);
      expect(existsSync(join(jobsOut, "_shared_budget.sqlite"))).toBe(false);
      expect(parseManifestQaArgs(["--manifest", manifest, "--out", jobsOut, "--jobs", "2"]).jobs).toBe(2);
    } finally {
      vi.restoreAllMocks();
      if (savedUrl === undefined) delete process.env.ALAYA_QA_PROVIDER_URL; else process.env.ALAYA_QA_PROVIDER_URL = savedUrl;
      if (savedKey === undefined) delete process.env.ALAYA_QA_API_KEY; else process.env.ALAYA_QA_API_KEY = savedKey;
      if (savedModel === undefined) delete process.env.ALAYA_QA_MODEL; else process.env.ALAYA_QA_MODEL = savedModel;
      if (savedJudge === undefined) delete process.env.ALAYA_QA_JUDGE_MODEL; else process.env.ALAYA_QA_JUDGE_MODEL = savedJudge;
    }
  }, 60_000);
});
