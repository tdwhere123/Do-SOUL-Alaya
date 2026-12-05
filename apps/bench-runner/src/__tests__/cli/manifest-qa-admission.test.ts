import { closeSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { parseManifestQaArgs } from "../../cli/manifest-qa/args.js";
import { copyFromOpenAdmittedFile, openAndHashAdmittedRegularFile, type OpenAdmittedRegularFile } from "../../cli/manifest-qa/items.js";
import { isKernelContainedPath, resolveKernelPath } from "../../cli/manifest-qa/held-out.js";
import { bindManifestQaGroups, closeAllOpenSnapshots, preflightManifestQaRun, prepareContainedScratchDirectory } from "../../cli/manifest-qa/preflight.js";
import { runCli } from "../../cli/index.js";
import { QUESTION, nativeRecallFixture } from "../runs/recall-measurement/native-recall.test-support.js";

const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

describe("manifest-qa admission", () => {
  it("binds snapshot inputs and rejects invalid CLI paths before acquiring them", async () => {
    const f1 = await nativeRecallFixture("Alpha launch date is 2023-09-10.");
    const f2 = await nativeRecallFixture("Beta launch date is 2023-09-11.");
    roots.push(f1.root, f2.root);
    const runRoot = mkdtempSync(join(tmpdir(), "manifest-qa-admission-"));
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
    process.env.ALAYA_QA_PROVIDER_URL = "http://127.0.0.1:9/v1";
    process.env.ALAYA_QA_API_KEY = "unused-under-zero-cap";
    process.env.ALAYA_QA_MODEL = "gpt-4o-mini";
    process.env.ALAYA_QA_JUDGE_MODEL = "gpt-4o-mini";
    try {
      const cacheDb = join(runRoot, "cache.sqlite");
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
        if (process.platform === "win32") {
          expect(() => renameSync(replacement, swapTarget)).toThrow(/EPERM|EACCES|EBUSY/u);
        } else {
          renameSync(replacement, swapTarget);
          expect(() => copyFromOpenAdmittedFile(openedSnap, join(swapDir, "copied.bin"), "snapshot_path")).toThrow(/descriptor changed|mutated or unlinked|pathname no longer binds/u);
        }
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
        if (process.platform === "win32") {
          expect(() => renameSync(dirBefore, dirAfter)).toThrow(/EPERM|EACCES|EBUSY/u);
        } else {
          renameSync(dirBefore, dirAfter);
          expect(() => copyFromOpenAdmittedFile(openedInDir, join(parentMoveBase, "copy.bin"), "snapshot_path")).toThrow(/path drifted|pathname no longer binds/u);
        }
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
});
