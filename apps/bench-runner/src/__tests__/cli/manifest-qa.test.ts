import { existsSync, mkdirSync, mkdtempSync, symlinkSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { parseManifestQaArgs } from "../../cli/manifest-qa/args.js";
import { loadManifestItems } from "../../cli/manifest-qa/items.js";
import { assertNotHeldOut } from "../../cli/manifest-qa/held-out.js";
import { openCompletionCache } from "../../cli/manifest-qa/cache.js";
import { runCli } from "../../cli/index.js";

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
  });
});

describe("completion cache", () => {
  it("returns the stored completion on an exact key hit", () => {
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
  });
});

describe("manifest-qa CLI", () => {
  it("exits 2 without required flags", async () => {
    expect(await runCli(["manifest-qa"])).toBe(2);
  });
});
