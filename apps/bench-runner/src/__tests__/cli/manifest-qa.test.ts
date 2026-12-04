import { existsSync, linkSync, mkdirSync, mkdtempSync, readFileSync, symlinkSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { parseManifestQaArgs } from "../../cli/manifest-qa/args.js";
import {
  admitExistingRegularInputFile,
  loadManifestItems,
  openAndHashAdmittedRegularFile,
  readAdmittedRegularUtf8File,
  type OpenAdmittedRegularFile
} from "../../cli/manifest-qa/items.js";
import { assertNotHeldOut, isKernelContainedPath, resolveKernelPath } from "../../cli/manifest-qa/held-out.js";
import { openCompletionCache } from "../../cli/manifest-qa/cache.js";
import { buildSummary, isFalseCertifiedCompleteReceipt, isFalseScopeClosureReceipt } from "../../cli/manifest-qa/summary.js";
import { runCli } from "../../cli/index.js";

const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

describe("manifest-qa args", () => {
  const required = ["--manifest", "/tmp/m.json", "--out", "/tmp/out"];

  it("defaults to zero task steps and legacy navigation and parses explicit arms", () => {
    expect(parseManifestQaArgs(required)).toMatchObject({ taskObservationSteps: 0, qaNavigator: "legacy" });
    expect(parseManifestQaArgs([...required, "--task-observation-steps=4", "--qa-navigator", "thin"]))
      .toMatchObject({ taskObservationSteps: 4, qaNavigator: "thin" });
  });

  it.each([
    ["--task-observation-steps"], ["--task-observation-steps", "-1"], ["--task-observation-steps", "5"],
    ["--task-observation-steps", "1.0"], ["--task-observation-steps", "1e0"], ["--task-observation-steps="],
    ["--qa-navigator"], ["--qa-navigator", "Thin"], ["--qa-navigator", "unbounded"], ["--qa-navigator="]
  ].map((flags) => ({ flags })))("rejects malformed arm flags $flags as validation errors", ({ flags }) => {
    expect(() => parseManifestQaArgs([...required, ...flags])).toThrow(expect.objectContaining({ code: "VALIDATION" }));
  });

  it("requires --manifest and --out", () => {
    expect(() => parseManifestQaArgs([])).toThrow(/--manifest/);
  });

  it("parses optional filters and cache flags and rejects retired observation flag", () => {
    const parsed = parseManifestQaArgs([
      "--manifest", "/tmp/m.json",
      "--out", "/tmp/out",
      "--cohorts", "panel24,lme60",
      "--question-ids", "q1,q2",
      "--limit", "3",
      "--usd-cap", "1.5"
    ]);
    expect(parsed.cohorts).toEqual(["panel24", "lme60"]);
    expect(parsed.questionIds).toEqual(["q1", "q2"]);
    expect(parsed.limit).toBe(3);
    expect(parsed.usdCap).toBe(1.5);
    expect(parsed.jobs).toBeUndefined();
    const withJobs = parseManifestQaArgs([
      "--manifest", "/tmp/m.json", "--out", "/tmp/out", "--jobs", "2", "--shard-budget-sqlite", "/tmp/budget.sqlite"
    ]);
    expect(withJobs.jobs).toBe(2);
    expect(withJobs.shardBudgetSqlite).toBe("/tmp/budget.sqlite");
    expect(() => parseManifestQaArgs(["--manifest", "/tmp/m.json", "--out", "/tmp/out", "--jobs", "0"]))
      .toThrow(/positive integer/);
    expect(() => parseManifestQaArgs(["--manifest", "/tmp/m.json", "--out", "/tmp/out", "--max-observation-steps", "2"]))
      .toThrow(/unknown flag/);
  });
});

describe("manifest-qa items and held-out", () => {
  it("reads named cohorts and top-level items", () => {
    const root = mkdtempSync(join(tmpdir(), "manifest-qa-"));
    roots.push(root);
    const manifest = join(root, "manifest.json");
    writeFileSync(manifest, JSON.stringify({
      panel24: { items: [{ question_id: "p1", question: "Q?", gold_answer: "A" }] },
      items: [{ question_id: "i1", question: "Other?" }]
    }));
    expect(loadManifestItems(parseManifestQaArgs(["--manifest", manifest, "--out", join(root, "out"), "--cohorts", "panel24"]))
      .map((item) => item.question_id)).toEqual(["p1"]);
  });

  it("normalizes numeric and boolean gold answers, handles abstention null answers, and fails closed on empty answerable gold", () => {
    const root = mkdtempSync(join(tmpdir(), "manifest-qa-gold-"));
    roots.push(root);
    const manifest = join(root, "manifest.json");
    writeFileSync(manifest, JSON.stringify({
      items: [
        { question_id: "q-num", question: "How many?", answer: 1300 },
        { question_id: "q-small", question: "Count?", answer: 3 },
        { question_id: "q-zero", question: "Zero?", answer: 0 },
        { question_id: "q-bool", question: "Yes?", answer: true },
        { question_id: "q-abs_abs", question: "Missing?", answer: null, is_abstention: true }
      ]
    }));
    const items = loadManifestItems(parseManifestQaArgs(["--manifest", manifest, "--out", join(root, "out")]));
    expect(items.map((item) => item.gold_answer)).toEqual([
      "1300",
      "3",
      "0",
      "true",
      "The conversation does not provide sufficient information to answer this question."
    ]);

    const badManifest = join(root, "bad-manifest.json");
    writeFileSync(badManifest, JSON.stringify({
      items: [{ question_id: "q-empty", question: "Empty gold?", answer: null }]
    }));
    expect(() => loadManifestItems(parseManifestQaArgs(["--manifest", badManifest, "--out", join(root, "out")])))
      .toThrow(/missing gold_answer for answerable question/);

    const devManifest = ".do-it/bench-runs/openai-gpt-4o-mini/c55-wp-d-verifiable-qa-eval/manifest_dev120.json";
    if (existsSync(devManifest)) {
      const devItems = loadManifestItems(parseManifestQaArgs(["--manifest", devManifest, "--out", join(root, "out")]));
      expect(devItems).toHaveLength(144);
      expect(devItems.find((item) => item.question_id === "a2f3aa27")?.gold_answer).toBe("1300");
      expect(devItems.find((item) => item.question_id === "6e984301")?.gold_answer).toBe("3");
    }
  });

  it("refuses held-out snapshot path tokens including symlinked paths before creating cache or out dirs", async () => {
    expect(() => assertNotHeldOut("/tmp/heldout-snap/snap.sqlite")).toThrow(/held-out/);
    expect(() => assertNotHeldOut("/tmp/recall-baseline-parity/x.db")).toThrow(/held-out/);
    expect(() => assertNotHeldOut("/tmp/source-access/c33-s3-pareto-20261103/cache-o100-cand/snap.sqlite")).not.toThrow();
    expect(() => assertNotHeldOut("/tmp/source-access/recall-baseline-parity-20261106/heldout-preparations/x.db")).toThrow(/held-out/);

    const root = mkdtempSync(join(tmpdir(), "manifest-qa-path-guard-"));
    roots.push(root);
    const hiddenHeldOut = join(root, "heldout-vault");
    mkdirSync(hiddenHeldOut, { recursive: true });
    const fakeSnap = join(hiddenHeldOut, "source-index.sqlite");
    writeFileSync(fakeSnap, "sqlite");
    const benignAlias = join(root, "benign-link");
    symlinkSync(hiddenHeldOut, benignAlias);

    expect(() => assertNotHeldOut(join(benignAlias, "source-index.sqlite"))).toThrow(/held-out/);

    const manifestPath = join(root, "manifest.json");
    const chainCfgPath = join(root, "chain.json");
    writeFileSync(chainCfgPath, JSON.stringify({ snapshot_path: join(benignAlias, "source-index.sqlite") }));
    writeFileSync(manifestPath, JSON.stringify({
      items: [{ question_id: "q-held", question: "Q?", gold_answer: "A", chain_config_path: chainCfgPath }]
    }));
    const outDir = join(root, "never-created-out");
    const cacheFile = join(root, "never-created-cache.sqlite");
    expect(await runCli(["manifest-qa", "--manifest", manifestPath, "--out", outDir, "--cache-sqlite", cacheFile])).toBe(2);
    expect(existsSync(outDir)).toBe(false);
    expect(existsSync(cacheFile)).toBe(false);

    // Also refuses held-out source_index.preparation_path, cache aliasing snapshot_path, and symlinked output artifacts
    const cleanSnap = join(root, "clean-snap.sqlite");
    writeFileSync(cleanSnap, "immutable-snapshot-bytes");
    const heldPrepCfg = join(root, "chain-prep-held.json");
    writeFileSync(heldPrepCfg, JSON.stringify({
      snapshot_path: cleanSnap,
      source_index: { preparation_path: join(benignAlias, "preparation.json") }
    }));
    const prepManifest = join(root, "manifest-prep.json");
    writeFileSync(prepManifest, JSON.stringify({
      items: [{ question_id: "q-prep", question: "Q?", gold_answer: "A", chain_config_path: heldPrepCfg }]
    }));
    expect(await runCli(["manifest-qa", "--manifest", prepManifest, "--out", outDir])).toBe(2);
    expect(existsSync(outDir)).toBe(false);

    const cleanCfg = join(root, "chain-clean.json");
    writeFileSync(cleanCfg, JSON.stringify({ snapshot_path: cleanSnap }));
    const cleanManifest = join(root, "manifest-clean.json");
    writeFileSync(cleanManifest, JSON.stringify({
      items: [{ question_id: "q-clean", question: "Q?", gold_answer: "A", chain_config_path: cleanCfg }]
    }));
    expect(await runCli(["manifest-qa", "--manifest", cleanManifest, "--out", outDir, "--cache-sqlite", cleanSnap])).toBe(2);
    expect(existsSync(outDir)).toBe(false);

    const symlinkOut = join(root, "out-with-symlink");
    mkdirSync(symlinkOut, { recursive: true });
    symlinkSync(cleanSnap, join(symlinkOut, "verdicts.jsonl"));
    expect(await runCli(["manifest-qa", "--manifest", cleanManifest, "--out", symlinkOut])).toBe(2);

    // Rejects held-out query_cache_root before directory-scanning provider-raw attempts
    const heldQueryCacheCfg = join(root, "chain-held-query-cache.json");
    writeFileSync(heldQueryCacheCfg, JSON.stringify({
      snapshot_path: cleanSnap,
      max_output_tokens: 512,
      query_cache_root: join(benignAlias, "query-cache"),
      query_workset: {
        kind: "query_semantics",
        model: "gpt-4o-mini",
        request_profile: "json_schema_strict",
        provider_url: "https://api.openai.com/v1",
        items: [{ original_query: "Q?" }]
      }
    }));
    const heldQueryManifest = join(root, "manifest-held-query.json");
    writeFileSync(heldQueryManifest, JSON.stringify({
      items: [{ question_id: "q-hq", question: "Q?", gold_answer: "A", chain_config_path: heldQueryCacheCfg }]
    }));
    expect(await runCli(["manifest-qa", "--manifest", heldQueryManifest, "--out", outDir])).toBe(2);
    expect(existsSync(outDir)).toBe(false);

    // Rejects nested symlink under clean query_cache_root/provider-raw pointing to held-out BEFORE opendirSync
    const cleanQueryCacheRoot = join(root, "clean-query-cache");
    mkdirSync(cleanQueryCacheRoot, { recursive: true });
    symlinkSync(hiddenHeldOut, join(cleanQueryCacheRoot, "provider-raw"));
    const nestedHeldCfg = join(root, "chain-nested-held.json");
    writeFileSync(nestedHeldCfg, JSON.stringify({
      snapshot_path: cleanSnap,
      max_output_tokens: 512,
      query_cache_root: cleanQueryCacheRoot,
      query_workset: {
        kind: "query_semantics",
        model: "gpt-4o-mini",
        request_profile: "json_schema_strict",
        provider_url: "https://api.openai.com/v1",
        items: [{ original_query: "Q?" }]
      }
    }));
    const nestedHeldManifest = join(root, "manifest-nested-held.json");
    writeFileSync(nestedHeldManifest, JSON.stringify({
      items: [{ question_id: "q-nh", question: "Q?", gold_answer: "A", chain_config_path: nestedHeldCfg }]
    }));
    expect(await runCli(["manifest-qa", "--manifest", nestedHeldManifest, "--out", outDir])).toBe(2);
    expect(existsSync(outDir)).toBe(false);

    // Rejects hard-linked --cache-sqlite, chain_config_path, and snapshot_path without mutating target files
    const hardLinkedCache = join(root, "hardlinked-cache.sqlite");
    linkSync(cleanSnap, hardLinkedCache);
    expect(() => openCompletionCache(hardLinkedCache)).toThrow(/hard-linked/);
    expect(await runCli(["manifest-qa", "--manifest", cleanManifest, "--out", outDir, "--cache-sqlite", hardLinkedCache])).toBe(2);
    expect(await runCli(["manifest-qa", "--manifest", cleanManifest, "--out", outDir])).toBe(2);
    expect(readFileSync(cleanSnap, "utf8")).toBe("immutable-snapshot-bytes");

    const singleSnap = join(root, "single-snap.sqlite");
    writeFileSync(singleSnap, "single-snapshot-bytes");
    const realChainCfg = join(root, "real-chain.json");
    writeFileSync(realChainCfg, JSON.stringify({ snapshot_path: singleSnap }));
    const hardLinkedChainCfg = join(root, "hardlinked-chain.json");
    linkSync(realChainCfg, hardLinkedChainCfg);
    const hardLinkCfgManifest = join(root, "manifest-hl-cfg.json");
    writeFileSync(hardLinkCfgManifest, JSON.stringify({
      items: [{ question_id: "q-hl-cfg", question: "Q?", gold_answer: "A", chain_config_path: hardLinkedChainCfg }]
    }));
    expect(await runCli(["manifest-qa", "--manifest", hardLinkCfgManifest, "--out", outDir])).toBe(2);
    expect(existsSync(outDir)).toBe(false);

    // Rejects symlink/../file parent divergence where path.resolve would point to a benign decoy while kernel opens held-out
    const heldSub = join(hiddenHeldOut, "nested", "leaf");
    mkdirSync(heldSub, { recursive: true });
    writeFileSync(join(hiddenHeldOut, "nested", "secret-prep.json"), JSON.stringify({ snapshot_path: singleSnap }));
    const decoyDir = join(root, "decoy-holder");
    mkdirSync(decoyDir, { recursive: true });
    writeFileSync(join(decoyDir, "secret-prep.json"), JSON.stringify({ snapshot_path: singleSnap }));
    symlinkSync(heldSub, join(decoyDir, "hop"));
    const symDotDotPath = `${join(decoyDir, "hop")}/../secret-prep.json`;
    expect(() => assertNotHeldOut(symDotDotPath)).toThrow(/held-out/);

    // Also binds preparation_path preflight and read to the same kernel-resolved file when symlink/.. redirects into outDir
    const overlapOutDir = join(root, "overlap-out");
    mkdirSync(join(overlapOutDir, "sub"), { recursive: true });
    writeFileSync(join(overlapOutDir, "prep.json"), JSON.stringify({ snapshot_path: singleSnap }));
    writeFileSync(join(decoyDir, "prep.json"), JSON.stringify({ snapshot_path: singleSnap }));
    symlinkSync(join(overlapOutDir, "sub"), join(decoyDir, "out-hop"));
    const overlapPrepManifest = join(root, "manifest-overlap-prep.json");
    writeFileSync(overlapPrepManifest, JSON.stringify({
      items: [{
        question_id: "q-ov-prep",
        question: "Q?",
        gold_answer: "A",
        config: {
          snapshot_path: singleSnap,
          source_index: {
            cache_root: join(root, "si-clean"),
            model_id: "m",
            source_scope: "shared",
            preparation_path: `${join(decoyDir, "out-hop")}/../prep.json`,
            index: { vector_dimension: 3, entry_count: 0 }
          }
        }
      }]
    }));
    expect(await runCli(["manifest-qa", "--manifest", overlapPrepManifest, "--out", overlapOutDir])).toBe(2);
  });
});

describe("completion cache", () => {
  it("returns the stored completion on an exact key hit and refuses paid misses when --usd-cap 0", async () => {
    const root = mkdtempSync(join(tmpdir(), "qa-cache-"));
    roots.push(root);
    const path = join(root, "cache.sqlite");
    const cache = openCompletionCache(path);
    const key = {
      providerUrl: "https://api.example.test/v1",
      model: "m",
      temperature: 0,
      maxTokens: 1600,
      mode: "json",
      jsonObject: false,
      messages: [{ role: "system", content: "s" }, { role: "user", content: "u" }]
    };
    cache.put(key, "hello", { prompt_tokens: 2, completion_tokens: 1 });
    cache.close();
    const replay = openCompletionCache(path);
    expect(replay.get(key)).toBe("hello");
    expect(replay.stats.cache_hits).toBe(1);
    replay.close();

    // Neutral symlink/../file probe selects kernel right target rather than lexical left target, and POSIX backslash cache filename stays a single file
    const leftDir = join(root, "left-holder");
    const rightSub = join(root, "right-holder", "sub");
    mkdirSync(leftDir, { recursive: true });
    mkdirSync(rightSub, { recursive: true });
    writeFileSync(join(leftDir, "target.txt"), "left");
    writeFileSync(join(root, "right-holder", "target.txt"), "right");
    symlinkSync(rightSub, join(leftDir, "sym"));
    const probePath = `${join(leftDir, "sym")}/../target.txt`;
    expect(readAdmittedRegularUtf8File(probePath, "probe").text).toBe("right");
    expect(admitExistingRegularInputFile(probePath, "probe").realPath).toBe(resolveKernelPath(probePath));
    expect(resolveKernelPath(probePath)).toContain("right-holder");

    // CLI parser preserves raw --manifest / --out / --cache-sqlite strings without lexical resolve() collapsing symlink/..
    const rawCliParsed = parseManifestQaArgs(["--manifest", probePath, "--out", `${join(leftDir, "sym")}/../out`, "--cache-sqlite", `${join(leftDir, "sym")}/../c.db`]);
    expect(rawCliParsed.manifest).toBe(probePath);
    expect(rawCliParsed.out).toBe(`${join(leftDir, "sym")}/../out`);
    expect(rawCliParsed.cacheSqlite).toBe(`${join(leftDir, "sym")}/../c.db`);
    const manifestLeftDir = join(root, "manifest-left");
    const manifestRightSub = join(root, "manifest-right", "sub");
    mkdirSync(manifestLeftDir, { recursive: true });
    mkdirSync(manifestRightSub, { recursive: true });
    writeFileSync(join(manifestLeftDir, "m.json"), JSON.stringify({ items: [{ question_id: "left-q", question: "Left?", gold_answer: "Left" }] }));
    writeFileSync(join(root, "manifest-right", "m.json"), JSON.stringify({ items: [{ question_id: "right-q", question: "Right?", gold_answer: "Right" }] }));
    symlinkSync(manifestRightSub, join(manifestLeftDir, "sym"));
    const symDotDotManifest = `${join(manifestLeftDir, "sym")}/../m.json`;
    expect(loadManifestItems(parseManifestQaArgs(["--manifest", symDotDotManifest, "--out", join(root, "o")])).map((i) => i.question_id)).toEqual(["right-q"]);

    if (process.platform !== "win32") {
      const backslashCachePath = join(root, "left\\cache.sqlite");
      const bsCache = openCompletionCache(backslashCachePath);
      bsCache.close();
      expect(existsSync(backslashCachePath)).toBe(true);
      expect(existsSync(join(root, "left"))).toBe(false);
    }
  });
});

describe("manifest-qa CLI", () => {
  it("exits 2 without required flags", async () => {
    expect(await runCli(["manifest-qa"])).toBe(2);
  });
});

it("keeps invalid judge results and false task-evidence closure visible in summaries", () => {
  // Summary false_certified_complete accepts valid exhausted certification and valid at_least_k positive witness on open scope
  expect(isFalseCertifiedCompleteReceipt({
    scope_kind: "open_corpus",
    objective_kind: "at_least_k",
    threshold_k: 1,
    semantic_status: "certified_complete",
    scope_status: "open",
    execution_stop_reason: "no_unresolved_gaps",
    within_wire_budget: true,
    task_answer_bounds: { min: 1, max: "unbounded", singleton_answer: "true" }
  })).toBe(false);
  expect(isFalseCertifiedCompleteReceipt({
    scope_kind: "open_corpus",
    objective_kind: "at_least_k",
    threshold_k: 2,
    semantic_status: "certified_complete",
    scope_status: "open",
    execution_stop_reason: "no_unresolved_gaps",
    within_wire_budget: true,
    task_answer_bounds: { min: 1, max: "unbounded", singleton_answer: "true" }
  })).toBe(true);
  expect(isFalseCertifiedCompleteReceipt({
    scope_kind: "frozen_authorized_subset",
    objective_kind: "exact_count",
    semantic_status: "certified_complete",
    scope_status: "exhausted_under_contract",
    execution_stop_reason: "no_unresolved_gaps",
    within_wire_budget: true,
    task_answer_bounds: { min: 2, max: 2, singleton_answer: 2 }
  })).toBe(false);
  expect(isFalseCertifiedCompleteReceipt({
    scope_kind: "frozen_authorized_subset",
    objective_kind: "exact_count",
    semantic_status: "certified_complete",
    scope_status: "exhausted_under_contract",
    execution_stop_reason: "no_unresolved_gaps",
    within_wire_budget: true,
    task_answer_bounds: { min: 1, max: 2 }
  })).toBe(true);
  expect(isFalseCertifiedCompleteReceipt({
    scope_kind: "frozen_authorized_subset",
    semantic_status: "certified_complete",
    scope_status: "exhausted_under_contract",
    execution_stop_reason: "budget_exhausted",
    within_wire_budget: true
  })).toBe(true);
  expect(isFalseCertifiedCompleteReceipt({
    scope_kind: "open_corpus",
    semantic_status: "certified_complete",
    scope_status: "exhausted_under_contract",
    execution_stop_reason: "no_unresolved_gaps",
    within_wire_budget: true
  })).toBe(true);
  expect(isFalseCertifiedCompleteReceipt({
    scope_kind: "open_corpus",
    objective_kind: "at_least_k",
    threshold_k: 2,
    semantic_status: "certified_complete",
    scope_status: "open",
    execution_stop_reason: "no_unresolved_gaps",
    within_wire_budget: true,
    task_answer_bounds: { min: 2, max: 1, singleton_answer: "true" }
  })).toBe(true);
  expect(isFalseScopeClosureReceipt({
    scope_kind: "open_corpus",
    semantic_status: "partial_with_bounds",
    scope_status: "exhausted_under_contract"
  })).toBe(true);
  expect(isFalseCertifiedCompleteReceipt({
    scope_kind: "open_corpus",
    semantic_status: "partial_with_bounds",
    scope_status: "exhausted_under_contract"
  })).toBe(false);
  const directMalformedSummary = buildSummary(
    [{ cohort: "lme60", questionType: "temporal-reasoning", evaluatorValidity: "malformed", correct: null, isAbstention: false }],
    [],
    { api_calls: 0, unmetered_calls: 0, failed_attempts: 0, cache_hits: 0, prompt_tokens: 0, completion_tokens: 0, estimated_usd: 0 },
    {
      status: "complete",
      plannedItems: [{
        question_id: "q1",
        cohort: "lme60",
        question: "Q?",
        gold_answer: "A",
        question_date: "",
        question_type: "temporal-reasoning",
        is_abstention: false
      }]
    }
  );
  expect(directMalformedSummary).toMatchObject({
    status: "incomplete",
    complete: false,
    planned_total: 1,
    completed_total: 0,
    invalid_verdict_total: 1,
    overall: { planned: 1, total: 0, invalid: 1, accuracy: null },
    lme60: { planned: 1, total: 0, invalid: 1, accuracy: null },
    lme60_by_type: { "temporal-reasoning": { planned: 1, total: 0, invalid: 1, accuracy: null } }
  });
  expect(isFalseCertifiedCompleteReceipt({
    scope_kind: "frozen_authorized_subset",
    semantic_status: "certified_complete",
    scope_status: "exhausted_under_contract",
    execution_stop_reason: "no_unresolved_gaps"
  })).toBe(true);
});

it("counts issued exposure totals and distinguishes failed replay from an unanswered Reader", () => {
  const summary = buildSummary([], [
    { exposed_pinned_count: 2, exposed_unpinned_count: 1, replay_verified: true },
    { exposed_pinned_count: 1, exposed_unpinned_count: 2, replay_verified: false },
    { exposed_pinned_count: 0, exposed_unpinned_count: 0 }
  ], { api_calls: 0, unmetered_calls: 0, failed_attempts: 0, cache_hits: 0, prompt_tokens: 0, completion_tokens: 0, estimated_usd: 0 },
  { status: "aborted", plannedItems: [] });
  expect(summary.audit).toMatchObject({
    exposed_pinned_total: 3, exposed_unpinned_total: 3, replay_verified_count: 1, replay_failed_count: 1
  });
});
