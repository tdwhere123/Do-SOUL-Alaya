import { existsSync, linkSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, symlinkSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { parseManifestQaArgs } from "../../cli/manifest-qa/args.js";
import { admitExistingRegularInputFile, loadManifestItems, readAdmittedRegularUtf8File } from "../../cli/manifest-qa/items.js";
import { assertNotHeldOut, resolveKernelPath } from "../../cli/manifest-qa/held-out.js";
import * as cacheModule from "../../cli/manifest-qa/cache.js";
import { openCompletionCache } from "../../cli/manifest-qa/cache.js";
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

  it("parses optional filters and cache flags", () => {
    const parsed = parseManifestQaArgs([
      "--manifest", "/tmp/m.json",
      "--out", "/tmp/out",
      "--cohorts", "panel24,lme60",
      "--question-ids", "q1,q2",
      "--limit", "3",
      "--usd-cap", "1.5",
      "--max-observation-steps", "2"
    ]);
    expect(parsed.cohorts).toEqual(["panel24", "lme60"]);
    expect(parsed.questionIds).toEqual(["q1", "q2"]);
    expect(parsed.limit).toBe(3);
    expect(parsed.usdCap).toBe(1.5);
    expect(parsed.maxObservationSteps).toBe(2);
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

  it("refuses held-out snapshot path tokens including symlinked paths before creating cache or out dirs", async () => {
    expect(() => assertNotHeldOut("/tmp/source-access/snap.sqlite")).toThrow(/held-out/);
    expect(() => assertNotHeldOut("/tmp/recall-baseline-parity/x.db")).toThrow(/held-out/);

    const root = mkdtempSync(join(tmpdir(), "manifest-qa-heldout-"));
    roots.push(root);
    const hiddenHeldOut = join(root, "source-access-vault");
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
      model: "m",
      temperature: 0,
      maxTokens: 1600,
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
    process.env.ALAYA_QA_PROVIDER_URL = "http://127.0.0.1:9";
    process.env.ALAYA_QA_API_KEY = "unused-under-zero-cap";
    process.env.ALAYA_QA_MODEL = "gpt-4o-mini";
    try {
      const outDir = join(runRoot, "out");
      const cacheDb = join(runRoot, "cache.sqlite");
      expect(await runCli([
        "manifest-qa", "--manifest", manifest, "--out", outDir, "--cache-sqlite", cacheDb, "--usd-cap", "0"
      ])).toBe(2);
      const summary = JSON.parse(readFileSync(join(outDir, "summary.json"), "utf8")) as { usd: { api_calls: number } };
      expect(summary.usd.api_calls).toBe(0);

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
        snapshot_sha256: snapSha,
        consumer_snapshot_path: join(symlinkGroupOut, "_scratch_snapshots", snapSha, "source-index.sqlite")
      };
      const predictedGroupName = `group-0001-${chainIdentity(predictedBound).slice(0, 16)}`;
      symlinkSync(externalTarget, join(symlinkGroupOut, "_sessions", predictedGroupName));
      expect(await runCli([
        "manifest-qa", "--manifest", manifest, "--out", symlinkGroupOut, "--cache-sqlite", cacheDb, "--usd-cap", "0"
      ])).toBe(2);
      expect(readdirSync(externalTarget)).toEqual([]);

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
    }
  }, 30_000);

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
            const synthetic = sysText.includes("task_evidence") || userText.includes("HostSpanCatalog") || userText.includes("catalog")
              ? JSON.stringify({
                  contract: {
                    objective: { kind: "open_qa" },
                    scope_kind: "open_corpus",
                    domain_id: "qa-test",
                    subject_filter: null,
                    category_filter: null,
                    temporal_requirement: { kind: "any" },
                    realization_policy: "asserted_only",
                    query_tokens: ["project", "mentioned"]
                  },
                  observations: [],
                  equality_edges: [],
                  difference_edges: []
                })
              : userText.includes("GOLD") || sysText.includes("grader") || sysText.includes("Judge")
                ? "yes"
                : userText.includes("Beta")
                  ? "Beta project"
                  : "Alpha project";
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

      // Replay with zero mocks and --usd-cap 0 succeeds purely from completion cache across all 3 groups
      const replayOut = join(runRoot, "out-replay");
      expect(await runCli([
        "manifest-qa", "--manifest", manifest, "--out", replayOut, "--cache-sqlite", cacheDb, "--usd-cap", "0"
      ])).toBe(0);
      const summary = JSON.parse(readFileSync(join(replayOut, "summary.json"), "utf8")) as {
        overall: { total: number; correct: number };
        usd: { api_calls: number; cache_hits: number };
      };
      expect(summary.overall.total).toBe(3);
      expect(summary.overall.correct).toBe(3);
      expect(summary.usd.api_calls).toBe(0);
      expect(summary.usd.cache_hits).toBe(6);
    } finally {
      vi.restoreAllMocks();
      if (savedUrl === undefined) delete process.env.ALAYA_QA_PROVIDER_URL; else process.env.ALAYA_QA_PROVIDER_URL = savedUrl;
      if (savedKey === undefined) delete process.env.ALAYA_QA_API_KEY; else process.env.ALAYA_QA_API_KEY = savedKey;
      if (savedModel === undefined) delete process.env.ALAYA_QA_MODEL; else process.env.ALAYA_QA_MODEL = savedModel;
      if (savedJudge === undefined) delete process.env.ALAYA_QA_JUDGE_MODEL; else process.env.ALAYA_QA_JUDGE_MODEL = savedJudge;
    }
  }, 45_000);
});
