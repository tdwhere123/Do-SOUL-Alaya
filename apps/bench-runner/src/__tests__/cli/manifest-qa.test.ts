import { closeSync, existsSync, linkSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, symlinkSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { parseManifestQaArgs } from "../../cli/manifest-qa/args.js";
import {
  admitExistingRegularInputFile,
  copyFromOpenAdmittedFile,
  loadManifestItems,
  openAndHashAdmittedRegularFile,
  readAdmittedRegularUtf8File,
  type OpenAdmittedRegularFile
} from "../../cli/manifest-qa/items.js";
import { assertNotHeldOut, isKernelContainedPath, resolveKernelPath } from "../../cli/manifest-qa/held-out.js";
import {
  bindManifestQaGroups,
  closeAllOpenSnapshots,
  preflightManifestQaRun,
  prepareContainedScratchDirectory
} from "../../cli/manifest-qa/preflight.js";
import * as cacheModule from "../../cli/manifest-qa/cache.js";
import { openCompletionCache, requireQaModelPricing, resolveQaModelPricing } from "../../cli/manifest-qa/cache.js";
import { buildSummary, isFalseCertifiedCompleteReceipt, isFalseScopeClosureReceipt } from "../../cli/manifest-qa/summary.js";
import { mergeMemberIndex } from "../../cli/manifest-qa/execute.js";
import { runCli } from "../../cli/index.js";
import { QUESTION, nativeRecallFixture } from "../runs/recall-measurement/native-recall.test-support.js";

const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

describe("manifest-qa args", () => {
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

  it("refuses paid cache misses under --usd-cap 0 before making any provider call and isolates distinct snapshot groups", async () => {
    const f1 = await nativeRecallFixture("Alpha launch date is 2023-09-10.");
    const f2 = await nativeRecallFixture("Beta launch date is 2023-09-11.");
    roots.push(f1.root, f2.root);
    const runRoot = mkdtempSync(join(tmpdir(), "manifest-qa-zero-cap-"));
    roots.push(runRoot);
    const manifest = join(runRoot, "manifest.json");
    writeFileSync(manifest, JSON.stringify({
      items: [
        { question_id: "q1", question: "When was Alpha launched?", question_date: "2023/09/13 (Wed) 00:00", question_type: "single-session-user", gold_answer: "2023-09-10", config: f1.admitted.plan.config },
        { question_id: "q2", question: "When was Beta launched?", question_date: "2023/09/13 (Wed) 00:00", question_type: "single-session-user", gold_answer: "2023-09-11", config: f2.admitted.plan.config }
      ]
    }));
    const savedUrl = process.env.ALAYA_QA_PROVIDER_URL;
    const savedKey = process.env.ALAYA_QA_API_KEY;
    const savedModel = process.env.ALAYA_QA_MODEL;
    const savedJudge = process.env.ALAYA_QA_JUDGE_MODEL;
    process.env.ALAYA_QA_PROVIDER_URL = "http://127.0.0.1:9";
    process.env.ALAYA_QA_API_KEY = "unused-under-zero-cap";
    process.env.ALAYA_QA_MODEL = "gpt-4o-mini";
    process.env.ALAYA_QA_JUDGE_MODEL = "gpt-4o-mini";
    try {
      const outDir = join(runRoot, "out");
      const cacheDb = join(runRoot, "cache.sqlite");
      expect(await runCli([
        "manifest-qa", "--manifest", manifest, "--out", outDir, "--cache-sqlite", cacheDb, "--usd-cap", "0"
      ])).toBe(2);
      const summary = JSON.parse(readFileSync(join(outDir, "summary.json"), "utf8")) as {
        status: string;
        complete: boolean;
        planned_total: number;
        completed_total: number;
        overall: { planned: number; total: number; accuracy: number | null };
        usd: { api_calls: number };
      };
      expect(summary.usd.api_calls).toBe(0);
      expect(summary.status).toBe("aborted");
      expect(summary.complete).toBe(false);
      expect(summary.planned_total).toBe(2);
      expect(summary.completed_total).toBe(0);
      expect(summary.overall).toMatchObject({ planned: 2, total: 0, accuracy: null });

      // Refuses unpriced provider URLs and unknown model snapshots fail-closed when --usd-cap > 0, and rejects insufficient micro-caps before network calls
      expect(resolveQaModelPricing("https://api.openai.com/v1", "gpt-4o-2099-01-01")).toBeUndefined();
      expect(resolveQaModelPricing("http://127.0.0.1:9/v1", "gpt-4o-mini")).toBeUndefined();
      expect(requireQaModelPricing("https://api.openai.com/v1", "gpt-4o-2024-05-13")).toEqual({
        inputUsdPerMillion: 5.0,
        outputUsdPerMillion: 15.0
      });
      const unpricedProviderOut = join(runRoot, "out-unpriced-provider");
      expect(await runCli([
        "manifest-qa", "--manifest", manifest, "--out", unpricedProviderOut, "--usd-cap", "1.0"
      ])).toBe(2);
      expect(existsSync(unpricedProviderOut)).toBe(false);

      process.env.ALAYA_QA_PROVIDER_URL = "https://api.openai.com/v1";
      process.env.ALAYA_QA_MODEL = "gpt-4o-2099-01-01";
      const unpricedOut = join(runRoot, "out-unpriced");
      expect(await runCli([
        "manifest-qa", "--manifest", manifest, "--out", unpricedOut, "--usd-cap", "1.0"
      ])).toBe(2);
      expect(existsSync(unpricedOut)).toBe(false);

      process.env.ALAYA_QA_MODEL = "gpt-4o";
      const microCapOut = join(runRoot, "out-micro-cap");
      expect(await runCli([
        "manifest-qa", "--manifest", manifest, "--out", microCapOut, "--cache-sqlite", cacheDb, "--usd-cap", "0.0001"
      ])).toBe(2);
      const microSummary = JSON.parse(readFileSync(join(microCapOut, "summary.json"), "utf8")) as {
        status: string;
        usd: { api_calls: number; estimated_usd: number };
      };
      expect(microSummary.status).toBe("aborted");
      expect(microSummary.usd.api_calls).toBe(0);
      expect(microSummary.usd.estimated_usd).toBe(0);

      // Missing usage from gateway retains full worst-case reservation without refund; malformed judge verdict suppresses complete/accuracy and fails run
      process.env.ALAYA_QA_MODEL = "gpt-4o-mini";
      process.env.ALAYA_QA_JUDGE_MODEL = "gpt-4o-mini";
      const unmeteredSpy = vi.spyOn(globalThis, "fetch").mockImplementation(async (_input, init) => {
        const rawBody = typeof init?.body === "string" ? init.body : "{}";
        const parsed = JSON.parse(rawBody) as {
          messages?: Array<{ role?: string; content?: string }>;
          response_format?: { type?: string };
        };
        const systemPrompt = parsed.messages?.find((m) => m.role === "system")?.content ?? "";
        const userPrompt = parsed.messages?.find((m) => m.role === "user")?.content ?? "";
        const isJudge = userPrompt.includes("GOLD") || systemPrompt.includes("grader") || systemPrompt.includes("Judge");
        const isGrounding = systemPrompt.includes("C<n>:S<m>") || userPrompt.includes("\nspans:\n") || systemPrompt.includes("task_evidence") || userPrompt.includes("HostSpanCatalog");
        const content = isGrounding
          ? JSON.stringify({
              contract: {
                objective: { kind: "open_qa" },
                scope_kind: "open_corpus",
                domain_id: "qa-test",
                subject_filter: null,
                category_filter: null,
                temporal_requirement: { kind: "any" },
                realization_policy: "asserted_only",
                query_tokens: ["project"]
              },
              observations: [],
              equality_edges: [],
              difference_edges: []
            })
          : isJudge
            ? "MAYBE_UNJUDGED"
            : JSON.stringify({
                relevant_memories: [],
                reasoning_and_calculations: "",
                premise_checks: [],
                must_abstain: false,
                final_answer: "Alpha"
              });
        return new Response(
          JSON.stringify({
            id: "chatcmpl-test",
            object: "chat.completion",
            created: 1,
            model: "gpt-4o-mini",
            choices: [{ index: 0, finish_reason: "stop", message: { role: "assistant", content } }]
          }),
          { status: 200, headers: { "content-type": "application/json" } }
        );
      });
      try {
        const malformedJudgeOut = join(runRoot, "out-malformed-judge-unmetered");
        expect(await runCli([
          "manifest-qa", "--manifest", manifest, "--out", malformedJudgeOut, "--limit", "1", "--usd-cap", "1.0"
        ])).toBe(2);
        const malformedSummary = JSON.parse(readFileSync(join(malformedJudgeOut, "summary.json"), "utf8")) as {
          status: string;
          complete: boolean;
          planned_total: number;
          completed_total: number;
          invalid_verdict_total: number;
          overall: { planned: number; total: number; invalid: number; accuracy: number | null };
          usd: { api_calls: number; unmetered_calls: number; estimated_usd: number };
        };
        expect(malformedSummary.status).toBe("aborted");
        expect(malformedSummary.complete).toBe(false);
        expect(malformedSummary.planned_total).toBe(1);
        expect(malformedSummary.completed_total).toBe(0);
        expect(malformedSummary.invalid_verdict_total).toBe(1);
        expect(malformedSummary.overall).toMatchObject({ planned: 1, total: 0, invalid: 1, accuracy: null });
        const malformedReceipts = readFileSync(join(malformedJudgeOut, "receipts.jsonl"), "utf8")
          .trim().split("\n").filter(Boolean).map((line) => JSON.parse(line) as { scored?: boolean });
        expect(malformedReceipts).toHaveLength(1);
        expect(malformedReceipts[0]?.scored).toBe(false);
        expect(malformedSummary.usd.api_calls).toBeGreaterThanOrEqual(2);
        expect(malformedSummary.usd.unmetered_calls).toBe(malformedSummary.usd.api_calls);
        // Full worst-case output token reservation (1600 tokens * $0.60/1M = $0.00096 per call) is retained without refund
        expect(malformedSummary.usd.estimated_usd).toBeGreaterThanOrEqual(malformedSummary.usd.api_calls * 0.00096);
      } finally {
        unmeteredSpy.mockRestore();
      }

      // Transient provider timeout retries cleanly and succeeds within --usd-cap
      let timeoutAttemptCount = 0;
      const retrySpy = vi.spyOn(globalThis, "fetch").mockImplementation(async (_input, init) => {
        timeoutAttemptCount += 1;
        if (timeoutAttemptCount === 1) {
          throw new Error("provider chat completion timed out");
        }
        const rawBody = typeof init?.body === "string" ? init.body : "{}";
        const parsed = JSON.parse(rawBody) as {
          messages?: Array<{ role?: string; content?: string }>;
          response_format?: { type?: string };
        };
        const systemPrompt = parsed.messages?.find((m) => m.role === "system")?.content ?? "";
        const userPrompt = parsed.messages?.find((m) => m.role === "user")?.content ?? "";
        const isJudge = userPrompt.includes("GOLD") || systemPrompt.includes("grader") || systemPrompt.includes("Judge");
        const isGrounding = systemPrompt.includes("C<n>:S<m>") || userPrompt.includes("\nspans:\n") || systemPrompt.includes("task_evidence") || userPrompt.includes("HostSpanCatalog");
        const content = isGrounding
          ? JSON.stringify({
              contract: {
                objective: { kind: "open_qa" },
                scope_kind: "open_corpus",
                domain_id: "qa-test",
                subject_filter: null,
                category_filter: null,
                temporal_requirement: { kind: "any" },
                realization_policy: "asserted_only",
                query_tokens: ["project"]
              },
              observations: [],
              equality_edges: [],
              difference_edges: []
            })
          : isJudge
            ? "yes"
            : JSON.stringify({
                relevant_memories: [],
                reasoning_and_calculations: "",
                premise_checks: [],
                must_abstain: false,
                final_answer: "Alpha"
              });
        return new Response(
          JSON.stringify({
            id: "chatcmpl-retry-test",
            object: "chat.completion",
            created: 1,
            model: "gpt-4o-mini",
            usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 },
            choices: [{ index: 0, finish_reason: "stop", message: { role: "assistant", content } }]
          }),
          { status: 200, headers: { "content-type": "application/json" } }
        );
      });
      try {
        const retryOut = join(runRoot, "out-timeout-retry");
        expect(await runCli([
          "manifest-qa", "--manifest", manifest, "--out", retryOut, "--limit", "1", "--usd-cap", "1.0"
        ])).toBe(0);
        const retrySummary = JSON.parse(readFileSync(join(retryOut, "summary.json"), "utf8")) as {
          status: string;
          complete: boolean;
          overall: { total: number; correct: number };
          usd: { failed_attempts: number };
        };
        expect(retrySummary.status).toBe("complete");
        expect(retrySummary.complete).toBe(true);
        expect(retrySummary.overall).toMatchObject({ total: 1, correct: 1 });
        expect(retrySummary.usd.failed_attempts).toBe(1);
      } finally {
        retrySpy.mockRestore();
      }
      process.env.ALAYA_QA_PROVIDER_URL = "http://127.0.0.1:9/v1";
      process.env.ALAYA_QA_MODEL = "gpt-4o-mini";

      // Refuses symlinked group session directory under _sessions before daemon startup
      const symlinkGroupOut = join(runRoot, "out-symlink-group");
      const externalTarget = join(runRoot, "external-session-sink");
      mkdirSync(join(symlinkGroupOut, "_sessions"), { recursive: true });
      mkdirSync(externalTarget, { recursive: true });
      const { chainIdentity } = await import("../../runs/recall-measurement/contract.js");
      const { readCurrentExtractionAuthorityRevision } = await import("../../runs/extraction/authority/inspection.js");
      const { hashRegularFileNoFollow } = await import("../../runs/snapshot/bound-file.js");
      const snapSha = hashRegularFileNoFollow(f1.admitted.plan.config.snapshot_path);
      const predictedBound = {
        ...f1.admitted.plan.config,
        consumer_revision: readCurrentExtractionAuthorityRevision(),
        snapshot_path: join(symlinkGroupOut, "_scratch_snapshots", snapSha, "source-index.sqlite"),
        snapshot_sha256: snapSha
      };
      const predictedGroupName = `group-0001-${chainIdentity(predictedBound).slice(0, 16)}`;
      symlinkSync(externalTarget, join(symlinkGroupOut, "_sessions", predictedGroupName));
      expect(await runCli([
        "manifest-qa", "--manifest", manifest, "--out", symlinkGroupOut, "--cache-sqlite", cacheDb, "--usd-cap", "0"
      ])).toBe(2);
      expect(readdirSync(externalTarget)).toEqual([]);

      // CLI end-to-end refuses --manifest / --out / --cache-sqlite traversing symlink/.. through held-out even when lexical resolve() would look clean
      const heldHopTarget = join(runRoot, "held-out-cli", "sub");
      mkdirSync(heldHopTarget, { recursive: true });
      const cleanHopHolder = join(runRoot, "clean-cli-holder");
      mkdirSync(cleanHopHolder, { recursive: true });
      writeFileSync(join(cleanHopHolder, "decoy.json"), JSON.stringify({ items: [{ question_id: "d", question: QUESTION }] }));
      writeFileSync(join(runRoot, "held-out-cli", "decoy.json"), JSON.stringify({ items: [{ question_id: "h", question: QUESTION }] }));
      symlinkSync(heldHopTarget, join(cleanHopHolder, "hop"));
      expect(await runCli([
        "manifest-qa", "--manifest", `${join(cleanHopHolder, "hop")}/../decoy.json`, "--out", join(runRoot, "never-cli-out")
      ])).toBe(2);
      expect(await runCli([
        "manifest-qa", "--manifest", manifest, "--out", `${join(cleanHopHolder, "hop")}/../out-via-held`
      ])).toBe(2);
      expect(await runCli([
        "manifest-qa", "--manifest", manifest, "--out", join(runRoot, "never-cli-out-2"), "--cache-sqlite", `${join(cleanHopHolder, "hop")}/../c.sqlite`
      ])).toBe(2);

      // Single-open descriptor copy refuses pathname replacement and binds scratch snapshot so external snapshot is never reopened after copy
      const swapDir = join(runRoot, "swap-check");
      mkdirSync(swapDir, { recursive: true });
      const swapTarget = join(swapDir, "snap.bin");
      const replacement = join(swapDir, "replacement.bin");
      writeFileSync(swapTarget, "original-bytes");
      writeFileSync(replacement, "replaced-bytes");
      const openedSnap = openAndHashAdmittedRegularFile(swapTarget, "snapshot_path");
      try {
        renameSync(replacement, swapTarget);
        expect(() => copyFromOpenAdmittedFile(openedSnap, join(swapDir, "copied.bin"), "snapshot_path")).toThrow(/descriptor changed|mutated or unlinked/);
      } finally {
        try { closeSync(openedSnap.fd); } catch { /* Closed */ }
      }

      const isoRoot = join(runRoot, "isolated-external");
      mkdirSync(isoRoot, { recursive: true });
      const extSnap = join(isoRoot, "external-snap.sqlite");
      writeFileSync(extSnap, readFileSync(f1.admitted.plan.config.snapshot_path));
      const extSnapSha = hashRegularFileNoFollow(extSnap);
      const isoManifest = join(isoRoot, "manifest.json");
      const isoOut = process.platform === "win32" ? join(isoRoot, "out-dir") : join(isoRoot, "out\\dir");
      writeFileSync(isoManifest, JSON.stringify({
        items: [{
          question_id: "q-iso",
          question: QUESTION,
          gold_answer: "A",
          config: { ...f1.admitted.plan.config, snapshot_path: extSnap, snapshot_sha256: extSnapSha }
        }]
      }));
      const openSnaps = new Map<string, OpenAdmittedRegularFile>();
      const preflighted = preflightManifestQaRun(parseManifestQaArgs(["--manifest", isoManifest, "--out", isoOut]), openSnaps);
      const isoScratch = join(preflighted.boundOut, "_scratch_snapshots");
      mkdirSync(preflighted.boundOut, { recursive: true });
      prepareContainedScratchDirectory(preflighted.boundOut, isoScratch);
      const groups = bindManifestQaGroups(preflighted.preflighted, preflighted.boundOut, isoScratch);
      closeAllOpenSnapshots(openSnaps);
      // Delete external snapshot completely after scratch binding; assertChainSnapshot and withSemanticChainDaemon still succeed!
      rmSync(extSnap);
      expect(existsSync(extSnap)).toBe(false);
      expect(isKernelContainedPath(preflighted.boundOut, groups[0]!.config.snapshot_path)).toBe(true);
      const { assertChainSnapshot, withSemanticChainDaemon } = await import("../../runs/recall-measurement/contract.js");
      expect(() => assertChainSnapshot(groups[0]!.config)).not.toThrow();
      let daemonWorkspace = "";
      await withSemanticChainDaemon(groups[0]!.config, join(preflighted.boundOut, "_sessions", "g1"), async (d) => {
        daemonWorkspace = d.workspaceId;
      });
      expect(daemonWorkspace).toBe(f1.admitted.plan.config.workspace_id);

      // Post-copy / parent-rename check rejects ancestor directory rename even when (dev, ino, nlink, mtime, ctime) stay identical
      const parentMoveBase = join(runRoot, "parent-move-base");
      const dirBefore = join(parentMoveBase, "dir-a");
      const dirAfter = join(parentMoveBase, "dir-b");
      mkdirSync(dirBefore, { recursive: true });
      const fileInDir = join(dirBefore, "snap.bin");
      writeFileSync(fileInDir, "immutable-bytes");
      const openedInDir = openAndHashAdmittedRegularFile(fileInDir, "snapshot_path");
      try {
        renameSync(dirBefore, dirAfter);
        expect(() => copyFromOpenAdmittedFile(openedInDir, join(parentMoveBase, "copy.bin"), "snapshot_path")).toThrow(/path drifted|pathname no longer binds/);
      } finally {
        try { closeSync(openedInDir.fd); } catch { /* Closed */ }
      }

      // Setup failure (regular file at <out>/_scratch_snapshots) leaks zero snapshot descriptors AND preserves pre-existing file untouched
      const badSetupOut = join(runRoot, "out-regular-scratch-blocker");
      mkdirSync(badSetupOut, { recursive: true });
      const blockerPath = join(badSetupOut, "_scratch_snapshots");
      writeFileSync(blockerPath, "not-a-directory");
      const fdsBefore = process.platform === "linux" ? readdirSync("/proc/self/fd").length : 0;
      expect(await runCli([
        "manifest-qa", "--manifest", manifest, "--out", badSetupOut, "--cache-sqlite", join(runRoot, "never-opened-setup-cache.sqlite"), "--usd-cap", "0"
      ])).toBe(2);
      expect(existsSync(blockerPath)).toBe(true);
      expect(readFileSync(blockerPath, "utf8")).toBe("not-a-directory");

      const nonEmptyScratchOut = join(runRoot, "out-nonempty-scratch-dir");
      mkdirSync(join(nonEmptyScratchOut, "_scratch_snapshots"), { recursive: true });
      const keepFile = join(nonEmptyScratchOut, "_scratch_snapshots", "keep.txt");
      writeFileSync(keepFile, "preserve-me");
      expect(await runCli([
        "manifest-qa", "--manifest", manifest, "--out", nonEmptyScratchOut, "--usd-cap", "0"
      ])).toBe(2);
      expect(readFileSync(keepFile, "utf8")).toBe("preserve-me");

      // Exclusive scratch & output lock: an existing empty _scratch_snapshots or active .manifest-qa.lock refuses without touching owner's scratch
      const exclusiveOut = join(runRoot, "out-exclusive-claim");
      mkdirSync(exclusiveOut, { recursive: true });
      prepareContainedScratchDirectory(exclusiveOut, join(exclusiveOut, "_scratch_snapshots"));
      const activeSnapMarker = join(exclusiveOut, "_scratch_snapshots", "active-owner.bin");
      writeFileSync(activeSnapMarker, "owned-by-run-1");
      expect(() => prepareContainedScratchDirectory(exclusiveOut, join(exclusiveOut, "_scratch_snapshots"))).toThrow(/pre-existing|refused/);
      expect(await runCli(["manifest-qa", "--manifest", manifest, "--out", exclusiveOut, "--usd-cap", "0"])).toBe(2);
      expect(readFileSync(activeSnapMarker, "utf8")).toBe("owned-by-run-1");
      if (process.platform === "linux") {
        const leakedToSnap = readdirSync("/proc/self/fd").filter((fd) => {
          try {
            const target = readFileSync(`/proc/self/fdinfo/${fd}`, "utf8");
            return target.length >= 0 && resolveKernelPath(`/proc/self/fd/${fd}`) === resolveKernelPath(f1.admitted.plan.config.snapshot_path);
          } catch {
            return false;
          }
        });
        expect(leakedToSnap).toEqual([]);
        expect(readdirSync("/proc/self/fd").length).toBeLessThanOrEqual(fdsBefore);
      }

      // Rejects stale preparation_identity and receipt naming a different snapshot_path before creating out or cache
      const { writeChainArtifact } = await import("../../runs/recall-measurement/contract.js");
      const siDir = join(runRoot, "si-preflight-check");
      mkdirSync(siDir, { recursive: true });
      const validProfile = {
        provider_kind: "local_onnx",
        model_id: "local-model",
        model_revision: "rev-1",
        artifact_digest: `sha256:${"a".repeat(64)}`,
        tokenizer_revision: "tok-1",
        dimensions: 3,
        preprocessing: "none",
        normalization: "l2",
        max_input_tokens: 512,
        windowing: "utf8-byte-windows.v1" as const,
        window_bytes: 512
      };
      const wrongSnapReceiptPath = join(siDir, "prep-wrong-snap.json");
      const wrongSnapPayload = {
        contract: "semantic-chain-source-preparation-v1",
        snapshot_path: join(siDir, "different-snapshot.sqlite"),
        snapshot_sha256: snapSha,
        workspace_id: f1.admitted.plan.config.workspace_id,
        execution: { cache_root: join(siDir, "cache"), model_id: "local-model" },
        index: {
          configuration: { revision: "cfg-1", profile: validProfile },
          config_id: "c".repeat(64),
          profile_id: "p".repeat(64),
          selection_revision: 1,
          generation_id: "g".repeat(64),
          source_epoch: 1,
          status: "ready" as const,
          enumeration_complete: true,
          target_count: 1,
          completed_count: 1
        },
        setup: { status: "settled", binding: { status: "ready", profile_id: "p".repeat(64), profile: validProfile } }
      };
      writeChainArtifact(wrongSnapReceiptPath, wrongSnapPayload);
      let siErr = "";
      const prevErr = process.stderr.write.bind(process.stderr);
      process.stderr.write = ((chunk: string | Uint8Array) => {
        siErr += typeof chunk === "string" ? chunk : Buffer.from(chunk).toString("utf8");
        return true;
      }) as typeof process.stderr.write;
      try {
        const staleIdOut = join(runRoot, "never-created-stale-id-out");
        const staleIdManifest = join(runRoot, "manifest-stale-prep-id.json");
        writeFileSync(staleIdManifest, JSON.stringify({
          items: [{
            question_id: "q-stale-id",
            question: QUESTION,
            gold_answer: "A",
            config: {
              ...f1.admitted.plan.config,
              snapshot_sha256: snapSha,
              source_index: {
                kind: "cached_local",
                cache_root: join(siDir, "cache"),
                model_id: "local-model",
                preparation_path: wrongSnapReceiptPath,
                preparation_identity: "0".repeat(64),
                index: wrongSnapPayload.index
              }
            }
          }]
        }));
        expect(await runCli(["manifest-qa", "--manifest", staleIdManifest, "--out", staleIdOut])).toBe(2);
        expect(siErr).toContain("Source preparation receipt changed");
        expect(existsSync(staleIdOut)).toBe(false);

        siErr = "";
        const wrongSnapOut = join(runRoot, "never-created-wrong-snap-out");
        const wrongSnapManifest = join(runRoot, "manifest-wrong-snap-prep.json");
        writeFileSync(wrongSnapManifest, JSON.stringify({
          items: [{
            question_id: "q-wrong-snap",
            question: QUESTION,
            gold_answer: "A",
            config: {
              ...f1.admitted.plan.config,
              snapshot_sha256: snapSha,
              source_index: {
                kind: "cached_local",
                cache_root: join(siDir, "cache"),
                model_id: "local-model",
                preparation_path: wrongSnapReceiptPath,
                preparation_identity: chainIdentity(wrongSnapPayload),
                index: wrongSnapPayload.index
              }
            }
          }]
        }));
        expect(await runCli(["manifest-qa", "--manifest", wrongSnapManifest, "--out", wrongSnapOut])).toBe(2);
        expect(siErr).toContain("Source execution does not bind the sealed active generation");
        expect(existsSync(wrongSnapOut)).toBe(false);
      } finally {
        process.stderr.write = prevErr;
      }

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

      // Refuses symlinked _scratch_snapshots/<sha256> digest directory before copying snapshot or checking consumer_revision
      const symlinkScratchOut = join(runRoot, "out-symlink-scratch");
      const externalScratchSink = join(runRoot, "external-scratch-sink");
      mkdirSync(join(symlinkScratchOut, "_scratch_snapshots"), { recursive: true });
      mkdirSync(externalScratchSink, { recursive: true });
      symlinkSync(externalScratchSink, join(symlinkScratchOut, "_scratch_snapshots", snapSha));
      const badRevManifest = join(runRoot, "manifest-bad-rev.json");
      writeFileSync(badRevManifest, JSON.stringify({
        items: [{
          question_id: "q-bad-rev",
          question: QUESTION,
          gold_answer: "A",
          config: { ...f1.admitted.plan.config, consumer_revision: "stale-foreign-revision" }
        }]
      }));
      expect(await runCli([
        "manifest-qa", "--manifest", badRevManifest, "--out", symlinkScratchOut, "--cache-sqlite", cacheDb, "--usd-cap", "0"
      ])).toBe(2);
      expect(readdirSync(externalScratchSink)).toEqual([]);

      // Also rejects non-string malformed consumer_revision (e.g. 42) before snapshot hashing or copying
      const nonStringRevManifest = join(runRoot, "manifest-num-rev.json");
      const numRevOut = join(runRoot, "out-num-rev");
      writeFileSync(nonStringRevManifest, JSON.stringify({
        items: [{
          question_id: "q-num-rev",
          question: QUESTION,
          gold_answer: "A",
          config: { ...f1.admitted.plan.config, snapshot_path: join(runRoot, "missing-never-opened.sqlite"), consumer_revision: 42 }
        }]
      }));
      expect(await runCli([
        "manifest-qa", "--manifest", nonStringRevManifest, "--out", numRevOut, "--cache-sqlite", cacheDb, "--usd-cap", "0"
      ])).toBe(2);
      expect(existsSync(numRevOut)).toBe(false);

      // Rejects malformed consumer_revision BEFORE reading preparation_path bytes, and rejects malformed snapshot_sha256 BEFORE creating out or cache
      const binaryPrepFile = join(runRoot, "binary-invalid-utf8.bin");
      writeFileSync(binaryPrepFile, Buffer.from([0xff, 0xfe, 0xfd]));
      const badRevWithBinaryPrep = join(runRoot, "manifest-bad-rev-bin-prep.json");
      const binPrepOut = join(runRoot, "out-bin-prep");
      const binPrepCache = join(runRoot, "never-created-bin-prep-cache.sqlite");
      let capturedStderr = "";
      const origErrWrite = process.stderr.write.bind(process.stderr);
      process.stderr.write = ((chunk: string | Uint8Array) => {
        capturedStderr += typeof chunk === "string" ? chunk : Buffer.from(chunk).toString("utf8");
        return true;
      }) as typeof process.stderr.write;
      try {
        writeFileSync(badRevWithBinaryPrep, JSON.stringify({
          items: [{
            question_id: "q-bin-prep-rev",
            question: QUESTION,
            gold_answer: "A",
            config: {
              ...f1.admitted.plan.config,
              consumer_revision: 42,
              source_index: {
                cache_root: join(runRoot, "si-cache"),
                model_id: "m",
                source_scope: "shared",
                preparation_path: binaryPrepFile,
                index: { vector_dimension: 3, entry_count: 0 }
              }
            }
          }]
        }));
        expect(await runCli([
          "manifest-qa", "--manifest", badRevWithBinaryPrep, "--out", binPrepOut, "--cache-sqlite", binPrepCache, "--usd-cap", "0"
        ])).toBe(2);
        expect(capturedStderr).toContain("invalid consumer_revision");
        expect(capturedStderr).not.toContain("invalid UTF-8");
        expect(existsSync(binPrepOut)).toBe(false);
        expect(existsSync(binPrepCache)).toBe(false);

        const badDigestManifest = join(runRoot, "manifest-bad-digest.json");
        const badDigestOut = join(runRoot, "out-bad-digest");
        const badDigestCache = join(runRoot, "never-created-bad-digest-cache.sqlite");
        writeFileSync(badDigestManifest, JSON.stringify({
          items: [{
            question_id: "q-bad-digest",
            question: QUESTION,
            gold_answer: "A",
            config: {
              ...f1.admitted.plan.config,
              snapshot_path: join(runRoot, "missing-never-opened-2.sqlite"),
              snapshot_sha256: 42
            }
          }]
        }));
        expect(await runCli([
          "manifest-qa", "--manifest", badDigestManifest, "--out", badDigestOut, "--cache-sqlite", badDigestCache, "--usd-cap", "0"
        ])).toBe(2);
        expect(existsSync(badDigestOut)).toBe(false);
        expect(existsSync(badDigestCache)).toBe(false);
      } finally {
        process.stderr.write = origErrWrite;
      }
    } finally {
      if (savedUrl === undefined) delete process.env.ALAYA_QA_PROVIDER_URL; else process.env.ALAYA_QA_PROVIDER_URL = savedUrl;
      if (savedKey === undefined) delete process.env.ALAYA_QA_API_KEY; else process.env.ALAYA_QA_API_KEY = savedKey;
      if (savedModel === undefined) delete process.env.ALAYA_QA_MODEL; else process.env.ALAYA_QA_MODEL = savedModel;
      if (savedJudge === undefined) delete process.env.ALAYA_QA_JUDGE_MODEL; else process.env.ALAYA_QA_JUDGE_MODEL = savedJudge;
    }
  }, 45_000);

  it("executes multiple snapshot and clock groups end-to-end without cross-item clock inheritance and replays cached runs at $0", async () => {
    const f1 = await nativeRecallFixture("Alpha project was mentioned on 2023-09-10.");
    const f2 = await nativeRecallFixture("Beta project was mentioned on 2023-09-11.");
    roots.push(f1.root, f2.root);
    const seenPrompts: string[] = [];

    const runRoot = mkdtempSync(join(tmpdir(), "manifest-qa-multigroup-"));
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
            seenPrompts.push(userText);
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
                    observations: [
                      {
                        ref: "C01",
                        subject_match: "true",
                        category_match: "true",
                        realization_state: "realized_current",
                        entity_slug: "project"
                      }
                    ]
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
        "manifest-qa", "--manifest", manifest, "--out", warmOut, "--cache-sqlite", cacheDb, "--usd-cap", "0"
      ])).toBe(0);
      cacheSpy.mockRestore();

      const groupDirs = readdirSync(join(warmOut, "_sessions")).sort();
      expect(groupDirs).toHaveLength(3);
      expect(seenPrompts.some((p) => p.includes(clockA))).toBe(true);
      expect(seenPrompts.some((p) => p.includes(clockB))).toBe(true);
      expect(seenPrompts.some((p) => p.includes(clockC))).toBe(true);
      expect(seenPrompts.some((p) => p.includes("[Public calculation]"))).toBe(false);
      const warmReceipts = readFileSync(join(warmOut, "receipts.jsonl"), "utf8").trim().split("\n").map((l) => JSON.parse(l) as { scope_status?: string });
      expect(warmReceipts.every((r) => r.scope_status !== "exhausted_under_contract")).toBe(true);

      // Replay with zero mocks and --usd-cap 0 succeeds purely from completion cache across all 3 groups
      const replayOut = join(runRoot, "out-replay");
      expect(await runCli([
        "manifest-qa", "--manifest", manifest, "--out", replayOut, "--cache-sqlite", cacheDb, "--usd-cap", "0"
      ])).toBe(0);
      const summary = JSON.parse(readFileSync(join(replayOut, "summary.json"), "utf8")) as {
        overall: { total: number; correct: number };
        audit: { task_evidence_exercised: boolean; false_scope_closure: number | null; false_certified_complete: number | null };
        usd: { api_calls: number; cache_hits: number };
      };
      expect(summary.overall.total).toBe(3);
      expect(summary.overall.correct).toBe(3);
      expect(summary.audit.task_evidence_exercised).toBe(true);
      expect(summary.audit.false_scope_closure).toBe(0);
      expect(summary.audit.false_certified_complete).toBe(0);
      expect(summary.usd.api_calls).toBe(0);
      expect(summary.usd.cache_hits).toBeGreaterThanOrEqual(9);

      // Changing ALAYA_QA_PROVIDER_URL misses the completion cache rather than reusing completions across endpoints
      process.env.ALAYA_QA_PROVIDER_URL = "http://127.0.0.1:10/v1";
      const diffEndpointOut = join(runRoot, "out-diff-endpoint");
      expect(await runCli([
        "manifest-qa", "--manifest", manifest, "--out", diffEndpointOut, "--cache-sqlite", cacheDb, "--usd-cap", "0"
      ])).toBe(2);
    } finally {
      vi.restoreAllMocks();
      if (savedUrl === undefined) delete process.env.ALAYA_QA_PROVIDER_URL; else process.env.ALAYA_QA_PROVIDER_URL = savedUrl;
      if (savedKey === undefined) delete process.env.ALAYA_QA_API_KEY; else process.env.ALAYA_QA_API_KEY = savedKey;
      if (savedModel === undefined) delete process.env.ALAYA_QA_MODEL; else process.env.ALAYA_QA_MODEL = savedModel;
      if (savedJudge === undefined) delete process.env.ALAYA_QA_JUDGE_MODEL; else process.env.ALAYA_QA_JUDGE_MODEL = savedJudge;
    }
  }, 45_000);

  it("matches unspaced CJK sub-tokens and uses a bounded fallback when mapInvoked has zero overlap in mergeMemberIndex", () => {
    const recall = {
      member_index: [
        { line: "2023-05-01: 今天天气晴朗，去公园散步。" },
        { line: "2023-05-02: 他在社区中心学陶艺。" },
        { line: "2023-05-03: 晚饭买了西红柿和鸡蛋。" },
        { line: "2023-05-04: 周末打算去图书馆看书。" },
        { line: "2023-05-05: 帮邻居照顾了一只猫。" }
      ]
    };
    const cjkMatched = mergeMemberIndex([recall], "他在哪里学陶艺？", [], true);
    expect(cjkMatched.length).toBeGreaterThanOrEqual(1);
    expect(cjkMatched[0]?.line).toBe("2023-05-02: 他在社区中心学陶艺。");

    const englishFallback = mergeMemberIndex([recall], "What astronomy telescope did I buy?", [], true);
    expect(englishFallback).toHaveLength(4);
    expect(englishFallback.map((e) => e.line)).toEqual([
      "2023-05-01: 今天天气晴朗，去公园散步。",
      "2023-05-02: 他在社区中心学陶艺。",
      "2023-05-03: 晚饭买了西红柿和鸡蛋。",
      "2023-05-04: 周末打算去图书馆看书。"
    ]);

    const mixedScriptRecall = {
      member_index: [
        ...Array.from({ length: 9 }, (_, i) => ({ line: `2023-06-0${i + 1}: Routine errand was completed on schedule.` })),
        { line: "2023-06-15: PyCon大会在东京举行。" }
      ]
    };
    const mixedMatched = mergeMemberIndex([mixedScriptRecall], "Where was PyCon?", [], true);
    expect(mixedMatched).toHaveLength(10);
    expect(mixedMatched[0]?.line).toBe("2023-06-15: PyCon大会在东京举行。");

    const scxRecall = {
      member_index: [
        ...Array.from({ length: 9 }, (_, i) => ({ line: `2023-07-0${i + 1}: 散歩コース、ヒーロー映画の話題。` })),
        { line: "2023-07-15: 駅前の店でコーヒーを買いました。" }
      ]
    };
    const scxMatched = mergeMemberIndex([scxRecall], "コーヒーはどこで買いましたか？", [], true);
    expect(scxMatched.length).toBeGreaterThanOrEqual(1);
    expect(scxMatched[0]?.line).toBe("2023-07-15: 駅前の店でコーヒーを買いました。");

    const twoHopRecall = {
      member_index: [
        ...Array.from({ length: 12 }, (_, i) => ({ line: `2023-08-0${(i % 9) + 1}: Routine lunch break note ${i + 1}.` })),
        { line: "2023-08-18: Submitted manuscript to Nordic Ecological Journal Symposium." }
      ]
    };
    const twoHopMatched = mergeMemberIndex(
      [twoHopRecall],
      "What deadline applies to my recent paper?",
      ["User: Finished revisions for the Nordic Ecological Journal draft."],
      true
    );
    expect(twoHopMatched.some((e) => e.line.includes("Nordic Ecological Journal Symposium"))).toBe(true);
  });
});
