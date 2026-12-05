import { createHash } from "node:crypto";
import {
  chmodSync, closeSync, copyFileSync, existsSync, linkSync, mkdirSync, mkdtempSync,
  readdirSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { resolveKernelPath } from "../../cli/manifest-qa/held-out.js";
import { createAuditedSourceAdmission, fieldContractSha256 } from "@do-soul/alaya-core";
import { SqliteEventLogRepo, initDatabase, prepareIndexedRecallProjection } from "@do-soul/alaya-storage";
import BetterSqlite3 from "better-sqlite3";
import { createDaemonFieldRepos } from "../../../../core-daemon/src/runtime/field/field-repos.js";
import { createSqliteFieldFormationStores } from "../../../../core-daemon/src/runtime/field/sqlite-field-formation-stores.js";
import { runCli } from "../../cli/index.js";
import { openAndHashAdmittedRegularFile } from "../../cli/manifest-qa/items.js";
import { runPreproduceManifestCommand } from "../../cli/preproduce-manifest/command.js";
import { copyAdmittedFdToExclusiveTemp } from "../../cli/preproduce-manifest/io.js";
import { loadManifestForPreproduction } from "../../cli/preproduce-manifest/manifest.js";
import { materializeDerivedSnapshot } from "../../cli/preproduce-manifest/materialize.js";
import { chainIdentity } from "../../runs/recall-measurement/contract.js";
import { hashRegularFileNoFollow } from "../../runs/snapshot/bound-file.js";

const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

const CLOCK = "2026-09-20T00:00:00.000Z";
const WS = "ws-preproduce-test";

function sha256File(filePath: string): string {
  return createHash("sha256").update(readFileSync(filePath)).digest("hex");
}

async function seedWorkspaceStatements(
  database: ReturnType<typeof initDatabase>,
  eventLogRepo: SqliteEventLogRepo,
  admission: ReturnType<typeof createAuditedSourceAdmission>,
  workspaceId: string
): Promise<void> {
  database.connection.prepare(
    "INSERT OR IGNORE INTO workspaces (workspace_id, name, root_path, workspace_kind, created_at, workspace_state) VALUES (?, ?, '/tmp/ws', 'local', ?, 'active')"
  ).run(workspaceId, workspaceId, CLOCK);
  database.connection.prepare(
    "INSERT OR IGNORE INTO runs (run_id, workspace_id, title, run_mode, run_state, created_at, last_active_at) VALUES (?, ?, 'Run 1', 'interactive', 'idle', ?, ?)"
  ).run(`run-${workspaceId}`, workspaceId, CLOCK, CLOCK);

  const admit = (idx: number, time: string, content: string) => admission.admit({
    workspace_id: workspaceId, source_id: `host-session:${workspaceId}:${idx}`, source_version: "1",
    content_bytes: content, evidence_object_id: null, recorded_at: time, event_time: time,
    valid_from: null, valid_to: null, speaker: "user", scope_class: "project", spans: []
  }, { workspaceId });

  for (const [id, t, txt] of [[1, "2026-09-11T10:00:00.000Z", "My monthly studio apartment rent budget is 1200 dollars."], [2, "2026-09-15T10:00:00.000Z", "Update: my monthly studio apartment rent budget is 1450 dollars."]] as const) {
    const rec = await admit(id - 1, t, txt);
    const ev = await eventLogRepo.append({ event_type: "engine.response.received", entity_type: "engine_response", entity_id: `ev-${workspaceId}-${id}`, workspace_id: workspaceId, run_id: `run-${workspaceId}`, caused_by: "test", payload_json: { entityId: `ev-${workspaceId}-${id}` } });
    database.connection.prepare(
      `INSERT INTO evidence_capsules (object_id, lifecycle_state, created_at, updated_at, created_by, evidence_kind, semantic_anchor, event_anchor, gist, run_id, workspace_id)
       VALUES (?, 'active', ?, ?, 'test', 'explicit', 'statement', ?, ?, ?, ?)`
    ).run(`cap-${workspaceId}-${id}`, CLOCK, CLOCK, JSON.stringify({ event_type: ev.event_type, event_id: ev.event_id, occurred_at: t }), `rent-${id}`, `run-${workspaceId}`, workspaceId);
    database.connection.prepare(
      "INSERT INTO source_statement_artifacts (workspace_id, artifact_id, record_id, source_id, target_json, key_text) VALUES (?, ?, ?, ?, '{}', ?)"
    ).run(workspaceId, `cap-${workspaceId}-${id}`, rec.record.identity, `host-session:${workspaceId}:${id - 1}`, txt);
  }
}

async function createZeroRelationsSnapshotFixture(dbPath: string, workspaces: readonly string[] = [WS]): Promise<string> {
  const database = initDatabase({ filename: dbPath });
  prepareIndexedRecallProjection(database);
  try {
    const eventLogRepo = new SqliteEventLogRepo(database);
    const runtimeNotifier = { notify: async () => undefined, notifyEntry: async () => undefined };
    const stores = createSqliteFieldFormationStores({ database, repos: createDaemonFieldRepos({ database }) });
    const admission = createAuditedSourceAdmission({ stores, eventLogRepo, runtimeNotifier, sha256: fieldContractSha256 });
    for (const workspaceId of workspaces) {
      await seedWorkspaceStatements(database, eventLogRepo, admission, workspaceId);
    }
    database.connection.pragma("wal_checkpoint(TRUNCATE)");
    database.connection.pragma("journal_mode = DELETE");
  } finally {
    database.close({ optimize: false });
  }
  return sha256File(dbPath);
}

async function runWithCapturedStderr(args: readonly string[]): Promise<{ code: number; stderr: string }> {
  let stderr = "";
  const prevErr = process.stderr.write.bind(process.stderr);
  process.stderr.write = ((chunk: string | Uint8Array) => {
    stderr += typeof chunk === "string" ? chunk : Buffer.from(chunk).toString("utf8");
    return true;
  }) as typeof process.stderr.write;
  try {
    return { code: await runPreproduceManifestCommand(args), stderr };
  } finally {
    process.stderr.write = prevErr;
  }
}

describe("preproduce-manifest CLI", () => {
  it("materializes session-structural-relations into derived snapshots without mutating input DBs", async () => {
    const root = mkdtempSync(join(tmpdir(), "preproduce-manifest-"));
    roots.push(root);
    const inputSnap = join(root, "input-source-index.sqlite");
    const inputSha = await createZeroRelationsSnapshotFixture(inputSnap);

    const checkInDb = new BetterSqlite3(inputSnap, { readonly: true, fileMustExist: true });
    try {
      expect(checkInDb.prepare("SELECT COUNT(*) AS n FROM relation_assertions").get()).toEqual({ n: 0 });
      expect(checkInDb.prepare("SELECT COUNT(*) AS n FROM source_statement_artifacts").get()).toEqual({ n: 2 });
    } finally {
      checkInDb.close();
    }
    const inputShaBeforeRun = sha256File(inputSnap);
    expect(inputShaBeforeRun).toBe(inputSha);

    const inManifest = join(root, "manifest_in.json");
    const outDir = join(root, "derived-dir");
    const outManifest = join(root, "manifest_out.json");
    writeFileSync(inManifest, JSON.stringify({
      schema_version: 1,
      panel24: { items: [{ question_id: "p1", question: "Rent?", gold_answer: "1450", snapshot_path: inputSnap, snapshot_sha256: inputSha, workspace_id: WS }] },
      lme60: [{ question_id: "l1", question: "Budget?", gold_answer: "1450", snapshot_path: inputSnap, snapshot_sha256: inputSha, workspace_id: WS }],
      locomo60: [{ question_id: "c1", question: "Studio?", gold_answer: "1450", config: { snapshot_path: inputSnap, snapshot_sha256: inputSha, workspace_id: WS } }],
      preflight12: [{ question_id: "f1", question: "Preflight?", gold_answer: "1450", snapshot_path: inputSnap, snapshot_sha256: inputSha, workspace_id: WS }]
    }, null, 2));

    expect(await runPreproduceManifestCommand(["--manifest", inManifest, "--out-dir", outDir, "--manifest-out", outManifest])).toBe(0);
    expect(sha256File(inputSnap)).toBe(inputShaBeforeRun);

    const rewritten = JSON.parse(readFileSync(outManifest, "utf8")) as {
      panel24: { items: Array<{ snapshot_path: string; snapshot_sha256: string }> };
      lme60: Array<{ snapshot_path: string; snapshot_sha256: string }>;
      locomo60: Array<{ snapshot_path: string; snapshot_sha256: string; config: { snapshot_path: string; snapshot_sha256: string } }>;
      preflight12: Array<{ snapshot_path: string; snapshot_sha256: string }>;
    };
    const derivedSha = rewritten.panel24.items[0]!.snapshot_sha256;
    const expectedDerivedPath = join(outDir, "snapshots", derivedSha, "source-index.sqlite");
    expect(existsSync(expectedDerivedPath)).toBe(true);
    if (existsSync(`${expectedDerivedPath}-wal`)) expect(statSync(`${expectedDerivedPath}-wal`).size).toBe(0);

    expect(hashRegularFileNoFollow(expectedDerivedPath)).toBe(derivedSha);
    expect(derivedSha).toBe(sha256File(expectedDerivedPath));
    expect(derivedSha).not.toBe(inputShaBeforeRun);

    const derivedDb = new BetterSqlite3(expectedDerivedPath, { readonly: true, fileMustExist: true });
    try {
      expect((derivedDb.prepare("SELECT COUNT(*) AS n FROM relation_assertions WHERE workspace_id = ?").get(WS) as { n: number }).n).toBeGreaterThan(0);
      expect((derivedDb.prepare("SELECT COUNT(*) AS n FROM relation_assertion_evidence").get() as { n: number }).n).toBeGreaterThan(0);
    } finally {
      derivedDb.close();
    }

    const publishedDerivedPath = resolveKernelPath(expectedDerivedPath);
    expect(rewritten.panel24.items[0]).toMatchObject({ snapshot_path: publishedDerivedPath, snapshot_sha256: derivedSha });
    expect(rewritten.lme60[0]).toMatchObject({ snapshot_path: publishedDerivedPath, snapshot_sha256: derivedSha });
    expect(rewritten.locomo60[0]).toMatchObject({
      snapshot_path: publishedDerivedPath, snapshot_sha256: derivedSha,
      config: { snapshot_path: publishedDerivedPath, snapshot_sha256: derivedSha }
    });
    expect(rewritten.preflight12[0]).toMatchObject({ snapshot_path: publishedDerivedPath, snapshot_sha256: derivedSha });

    const receipt = JSON.parse(readFileSync(join(outDir, "preproduction_receipt.json"), "utf8")) as {
      unique_snapshot_count: number;
      held_out_snapshot_dbs_opened: number;
      snapshots: Array<{ before: { relation_assertions: number; source_statement_artifacts: number }; after: { relation_assertions: number } }>;
    };
    expect(receipt.unique_snapshot_count).toBe(1);
    expect(receipt.held_out_snapshot_dbs_opened).toBe(0);
    expect(receipt.snapshots[0]!.before.relation_assertions).toBe(0);
    expect(receipt.snapshots[0]!.before.source_statement_artifacts).toBe(2);
    expect(receipt.snapshots[0]!.after.relation_assertions).toBeGreaterThan(0);

    const outDir2 = join(root, "derived-dir-2");
    const outManifest2 = join(root, "manifest_out_2.json");
    expect(await runCli(["preproduce-manifest", "--manifest", outManifest, "--out-dir", outDir2, "--manifest-out", outManifest2])).toBe(0);
    const receipt2 = JSON.parse(readFileSync(join(outDir2, "preproduction_receipt.json"), "utf8")) as typeof receipt;
    expect(receipt2.snapshots[0]!.before.relation_assertions).toBe(receipt.snapshots[0]!.after.relation_assertions);
    expect(receipt2.snapshots[0]!.after.relation_assertions).toBe(receipt.snapshots[0]!.after.relation_assertions);
  });

  it("rejects held-out paths and symlink/hardlink targets before creating out-dir or opening DBs", async () => {
    const root = mkdtempSync(join(tmpdir(), "preproduce-path-guard-"));
    roots.push(root);
    const cleanSnap = join(root, "clean.sqlite");
    const cleanSha = await createZeroRelationsSnapshotFixture(cleanSnap);
    const cleanManifest = join(root, "clean-manifest.json");
    writeFileSync(cleanManifest, JSON.stringify({
      panel24: [{ question_id: "q1", question: "Q?", gold_answer: "A", snapshot_path: cleanSnap, snapshot_sha256: cleanSha, workspace_id: WS }]
    }));

    const outDir = join(root, "never-created-out");
    const outManifest = join(root, "never-created-manifest.json");
    const heldManifest = join(root, "heldout-manifest.json");
    writeFileSync(heldManifest, readFileSync(cleanManifest));
    const res1 = await runWithCapturedStderr(["--manifest", heldManifest, "--out-dir", outDir, "--manifest-out", outManifest]);
    expect(res1.code).toBe(2);
    expect(res1.stderr).toContain("held-out path refused");
    expect(existsSync(outDir)).toBe(false);

    const heldOutDir = join(root, "recall-baseline-parity-out");
    const res2 = await runWithCapturedStderr(["--manifest", cleanManifest, "--out-dir", heldOutDir, "--manifest-out", outManifest]);
    expect(res2.code).toBe(2);
    expect(res2.stderr).toContain("held-out path refused");
    expect(existsSync(heldOutDir)).toBe(false);

    const heldManifestOut = join(root, "held-out-manifest.json");
    const res3 = await runWithCapturedStderr(["--manifest", cleanManifest, "--out-dir", outDir, "--manifest-out", heldManifestOut]);
    expect(res3.code).toBe(2);
    expect(res3.stderr).toContain("held-out path refused");
    expect(existsSync(heldManifestOut)).toBe(false);

    const heldDir = join(root, "held_out_vault");
    mkdirSync(heldDir, { recursive: true });
    writeFileSync(join(heldDir, "source-index.sqlite"), "not-opened");
    const benignLink = join(root, "benign-alias");
    symlinkSync(heldDir, benignLink);
    const badSnapManifest = join(root, "bad-snap-manifest.json");
    writeFileSync(badSnapManifest, JSON.stringify({
      lme60: [{ question_id: "q2", question: "Q?", gold_answer: "A", snapshot_path: join(benignLink, "source-index.sqlite"), workspace_id: WS }]
    }));
    const res4 = await runWithCapturedStderr(["--manifest", badSnapManifest, "--out-dir", outDir, "--manifest-out", outManifest]);
    expect(res4.code).toBe(2);
    expect(res4.stderr).toContain("held-out path refused");
    expect(existsSync(outDir)).toBe(false);

    const symlinkTargetDir = join(root, "sym-out-dir");
    const realTarget = join(root, "real-sink");
    mkdirSync(realTarget, { recursive: true });
    symlinkSync(realTarget, symlinkTargetDir);
    const res5 = await runWithCapturedStderr(["--manifest", cleanManifest, "--out-dir", symlinkTargetDir, "--manifest-out", outManifest]);
    expect(res5.code).toBe(2);
    expect(res5.stderr).toContain("refusing non-directory or symlink target");

    const hardLinkedOutManifest = join(root, "hardlinked-out.json");
    linkSync(cleanManifest, hardLinkedOutManifest);
    const res6 = await runWithCapturedStderr(["--manifest", cleanManifest, "--out-dir", outDir, "--manifest-out", hardLinkedOutManifest]);
    expect(res6.code).toBe(2);
    expect(res6.stderr).toContain("hard-linked target");
    expect(existsSync(outDir)).toBe(false);
    expect(sha256File(cleanSnap)).toBe(cleanSha);
  });

  it("refuses --manifest-out overlapping consumer_snapshot_path or item.chain_config.snapshot_path without truncating", async () => {
    const root = mkdtempSync(join(tmpdir(), "preproduce-overlap-"));
    roots.push(root);
    const cleanSnap = join(root, "clean.sqlite");
    const cleanSha = await createZeroRelationsSnapshotFixture(cleanSnap);
    const outDir = join(root, "never-created-out");

    const consumerVictim = join(root, "consumer-snapshot.sqlite");
    writeFileSync(consumerVictim, "DO_NOT_TRUNCATE_CONSUMER");
    const consumerSha = sha256File(consumerVictim);
    const consumerManifest = join(root, "consumer-manifest.json");
    writeFileSync(consumerManifest, JSON.stringify({
      panel24: [{
        question_id: "q-consumer", snapshot_path: cleanSnap, snapshot_sha256: cleanSha, workspace_id: WS,
        config: { snapshot_path: cleanSnap, consumer_snapshot_path: consumerVictim, workspace_id: WS }
      }]
    }));
    const resConsumer = await runWithCapturedStderr(["--manifest", consumerManifest, "--out-dir", outDir, "--manifest-out", consumerVictim]);
    expect(resConsumer.code).toBe(2);
    expect(resConsumer.stderr).toContain("overlaps input path");
    expect(existsSync(outDir)).toBe(false);
    expect(sha256File(consumerVictim)).toBe(consumerSha);
    expect(readFileSync(consumerVictim, "utf8")).toBe("DO_NOT_TRUNCATE_CONSUMER");

    const chainVictim = join(root, "chain-config-snapshot.sqlite");
    writeFileSync(chainVictim, "DO_NOT_TRUNCATE_CHAIN_CONFIG_SNAP");
    const chainSha = sha256File(chainVictim);
    const bothConfigsManifest = join(root, "both-configs-manifest.json");
    writeFileSync(bothConfigsManifest, JSON.stringify({
      lme60: [{
        question_id: "q-chain", snapshot_path: cleanSnap, snapshot_sha256: cleanSha, workspace_id: WS,
        config: { snapshot_path: cleanSnap, workspace_id: WS },
        chain_config: { snapshot_path: chainVictim, workspace_id: WS }
      }]
    }));
    const resChain = await runWithCapturedStderr(["--manifest", bothConfigsManifest, "--out-dir", outDir, "--manifest-out", chainVictim]);
    expect(resChain.code).toBe(2);
    expect(resChain.stderr).toContain("overlaps input path");
    expect(existsSync(outDir)).toBe(false);
    expect(sha256File(chainVictim)).toBe(chainSha);
    expect(readFileSync(chainVictim, "utf8")).toBe("DO_NOT_TRUNCATE_CHAIN_CONFIG_SNAP");
  });

  it("groups byte-identical snapshot copies by full sha256 and unions requested workspaces into one derived DB", async () => {
    const root = mkdtempSync(join(tmpdir(), "preproduce-dedup-sha-"));
    roots.push(root);
    const snap1 = join(root, "copy-one.sqlite");
    const snap2 = join(root, "copy-two.sqlite");
    const sharedSha = await createZeroRelationsSnapshotFixture(snap1, ["ws1", "ws2"]);
    copyFileSync(snap1, snap2);
    expect(sha256File(snap2)).toBe(sharedSha);

    const manifestPath = join(root, "manifest.json");
    const outDir = join(root, "derived-out");
    const outManifest = join(root, "manifest_out.json");
    writeFileSync(manifestPath, JSON.stringify({
      panel24: [
        { question_id: "q-ws1", snapshot_path: snap1, snapshot_sha256: sharedSha, workspace_id: "ws1" },
        { question_id: "q-ws2", snapshot_path: snap2, snapshot_sha256: sharedSha, workspace_id: "ws2" }
      ]
    }));

    expect(await runPreproduceManifestCommand(["--manifest", manifestPath, "--out-dir", outDir, "--manifest-out", outManifest])).toBe(0);
    const rewritten = JSON.parse(readFileSync(outManifest, "utf8")) as {
      panel24: Array<{ snapshot_path: string; snapshot_sha256: string; workspace_id: string }>;
    };
    const derivedSha = rewritten.panel24[0]!.snapshot_sha256;
    const derivedPath = join(outDir, "snapshots", derivedSha, "source-index.sqlite");
    expect(hashRegularFileNoFollow(derivedPath)).toBe(derivedSha);
    const publishedDerivedPath = resolveKernelPath(derivedPath);
    expect(rewritten.panel24[0]).toMatchObject({ snapshot_path: publishedDerivedPath, snapshot_sha256: derivedSha, workspace_id: "ws1" });
    expect(rewritten.panel24[1]).toMatchObject({ snapshot_path: publishedDerivedPath, snapshot_sha256: derivedSha, workspace_id: "ws2" });

    const receipt = JSON.parse(readFileSync(join(outDir, "preproduction_receipt.json"), "utf8")) as {
      unique_snapshot_count: number;
      snapshots: Array<{ workspace_ids: string[]; derived_sha256: string }>;
    };
    expect(receipt.unique_snapshot_count).toBe(1);
    expect(receipt.snapshots[0]!.workspace_ids).toEqual(["ws1", "ws2"]);
    expect(receipt.snapshots[0]!.derived_sha256).toBe(derivedSha);

    const derivedDb = new BetterSqlite3(derivedPath, { readonly: true, fileMustExist: true });
    try {
      expect((derivedDb.prepare("SELECT COUNT(*) AS n FROM relation_assertions WHERE workspace_id = ?").get("ws1") as { n: number }).n).toBeGreaterThan(0);
      expect((derivedDb.prepare("SELECT COUNT(*) AS n FROM relation_assertions WHERE workspace_id = ?").get("ws2") as { n: number }).n).toBeGreaterThan(0);
    } finally {
      derivedDb.close();
    }
  });

  it("verifies source_index.preparation_path envelope/binding and rejects non-quiescent -wal before writing outputs", async () => {
    const root = mkdtempSync(join(tmpdir(), "preproduce-prep-wal-"));
    roots.push(root);
    const snap = join(root, "snap.sqlite");
    const snapSha = await createZeroRelationsSnapshotFixture(snap);
    const outDir = join(root, "out-dir");
    const outManifest = join(root, "out-manifest.json");

    const prepPayload = { contract: "semantic-chain-source-preparation-v1", snapshot_path: snap, snapshot_sha256: snapSha, workspace_id: WS };
    const prepIdentity = chainIdentity(prepPayload);
    const badPrepPath = join(root, "tampered-prep.json");
    writeFileSync(badPrepPath, JSON.stringify({ identity: "0".repeat(64), payload: prepPayload }));
    const badPrepManifest = join(root, "bad-prep-manifest.json");
    writeFileSync(badPrepManifest, JSON.stringify({
      panel24: [{
        question_id: "q-bad-prep", snapshot_path: snap, snapshot_sha256: snapSha, workspace_id: WS,
        config: { snapshot_path: snap, snapshot_sha256: snapSha, workspace_id: WS, source_index: { preparation_path: badPrepPath, preparation_identity: prepIdentity } }
      }]
    }));
    const resTampered = await runWithCapturedStderr(["--manifest", badPrepManifest, "--out-dir", outDir, "--manifest-out", outManifest]);
    expect(resTampered.code).toBe(2);
    expect(resTampered.stderr).toContain("identity mismatch");
    expect(existsSync(outDir)).toBe(false);

    const validPrepPath = join(root, "valid-prep.json");
    writeFileSync(validPrepPath, JSON.stringify({ identity: prepIdentity, payload: prepPayload }));
    const validPrepManifest = join(root, "valid-prep-manifest.json");
    writeFileSync(validPrepManifest, JSON.stringify({
      panel24: [{
        question_id: "q-valid-prep", snapshot_path: snap, snapshot_sha256: snapSha, workspace_id: WS,
        config: { snapshot_path: snap, snapshot_sha256: snapSha, workspace_id: WS, source_index: { preparation_path: validPrepPath, preparation_identity: prepIdentity } }
      }]
    }));

    writeFileSync(`${snap}-wal`, "uncheckpointed-wal-bytes");
    const resWal = await runWithCapturedStderr(["--manifest", validPrepManifest, "--out-dir", outDir, "--manifest-out", outManifest]);
    expect(resWal.code).toBe(2);
    expect(resWal.stderr).toContain("leftover WAL");
    expect(existsSync(outDir)).toBe(false);
    rmSync(`${snap}-wal`);

    expect(await runPreproduceManifestCommand(["--manifest", validPrepManifest, "--out-dir", outDir, "--manifest-out", outManifest])).toBe(0);
    const rewritten = JSON.parse(readFileSync(outManifest, "utf8")) as {
      panel24: Array<{ snapshot_path: string; snapshot_sha256: string; config: { source_index: { preparation_path: string; preparation_identity: string } } }>;
    };
    const itemOut = rewritten.panel24[0]!;
    const derivedPrep = JSON.parse(readFileSync(itemOut.config.source_index.preparation_path, "utf8")) as {
      identity: string; payload: { snapshot_path: string; snapshot_sha256: string; workspace_id: string };
    };
    expect(derivedPrep.identity).toBe(itemOut.config.source_index.preparation_identity);
    expect(derivedPrep.identity).toBe(chainIdentity(derivedPrep.payload));
    expect(derivedPrep.payload).toMatchObject({ snapshot_path: itemOut.snapshot_path, snapshot_sha256: itemOut.snapshot_sha256, workspace_id: WS });
  });

  it("requires preparation_identity, verifies DB-resolved workspace_id when omitted, rejects -journal, and allows safe out-dir retry", async () => {
    const root = mkdtempSync(join(tmpdir(), "preproduce-p2-guards-"));
    roots.push(root);
    const snap = join(root, "snap.sqlite");
    const snapSha = await createZeroRelationsSnapshotFixture(snap);
    const outDir = join(root, "retryable-out");
    const outManifest = join(root, "retryable-manifest.json");

    const prepPayload = { contract: "semantic-chain-source-preparation-v1", snapshot_path: snap, snapshot_sha256: snapSha, workspace_id: WS };
    const prepIdentity = chainIdentity(prepPayload);
    const prepPath = join(root, "prep.json");
    writeFileSync(prepPath, JSON.stringify({ identity: prepIdentity, payload: prepPayload }));

    const missingIdentityManifest = join(root, "missing-id-manifest.json");
    writeFileSync(missingIdentityManifest, JSON.stringify({
      panel24: [{
        question_id: "q-missing-id", snapshot_path: snap, snapshot_sha256: snapSha, workspace_id: WS,
        config: { snapshot_path: snap, snapshot_sha256: snapSha, workspace_id: WS, source_index: { preparation_path: prepPath } }
      }]
    }));
    const resMissingId = await runWithCapturedStderr(["--manifest", missingIdentityManifest, "--out-dir", outDir, "--manifest-out", outManifest]);
    expect(resMissingId.code).toBe(2);
    expect(resMissingId.stderr).toContain("preparation_identity");
    expect(existsSync(outDir)).toBe(false);

    const mismatchedWsPrep = { contract: "semantic-chain-source-preparation-v1", snapshot_path: snap, snapshot_sha256: snapSha, workspace_id: "other-ws" };
    const mismatchedWsPrepPath = join(root, "wrong-ws-prep.json");
    writeFileSync(mismatchedWsPrepPath, JSON.stringify({ identity: chainIdentity(mismatchedWsPrep), payload: mismatchedWsPrep }));
    const omittedWsManifest = join(root, "omitted-ws-manifest.json");
    writeFileSync(omittedWsManifest, JSON.stringify({
      panel24: [{
        question_id: "q-omitted-ws", snapshot_path: snap, snapshot_sha256: snapSha,
        config: {
          snapshot_path: snap, snapshot_sha256: snapSha,
          source_index: { preparation_path: mismatchedWsPrepPath, preparation_identity: chainIdentity(mismatchedWsPrep) }
        }
      }]
    }));
    const resWrongWs = await runWithCapturedStderr(["--manifest", omittedWsManifest, "--out-dir", outDir, "--manifest-out", outManifest]);
    expect(resWrongWs.code).toBe(2);
    expect(resWrongWs.stderr).toContain("does not bind the sealed active generation");
    expect(existsSync(outDir)).toBe(false);

    const chainCfgPath = join(root, "chain-cfg.json");
    writeFileSync(chainCfgPath, JSON.stringify({ snapshot_path: snap, snapshot_sha256: snapSha, source_index: { preparation_path: prepPath, preparation_identity: prepIdentity } }));
    const validManifest = join(root, "valid-manifest.json");
    writeFileSync(validManifest, JSON.stringify({ panel24: [{
      question_id: "q-valid", snapshot_path: snap, snapshot_sha256: snapSha, chain_config_path: chainCfgPath,
      config: { snapshot_path: snap, snapshot_sha256: snapSha, source_index: { preparation_path: prepPath, preparation_identity: prepIdentity } },
      chain_config: { snapshot_path: snap, snapshot_sha256: snapSha }
    }] }));
    writeFileSync(`${snap}-journal`, "");
    const resJournal = await runWithCapturedStderr(["--manifest", validManifest, "--out-dir", outDir, "--manifest-out", outManifest]);
    expect(resJournal.code).toBe(2);
    expect(resJournal.stderr).toContain("leftover rollback journal");
    expect(existsSync(outDir)).toBe(false);
    rmSync(`${snap}-journal`);

    mkdirSync(join(outDir, "snapshots"), { recursive: true });
    expect(await runPreproduceManifestCommand(["--manifest", validManifest, "--out-dir", outDir, "--manifest-out", outManifest])).toBe(0);
    expect(await runPreproduceManifestCommand(["--manifest", validManifest, "--out-dir", outDir, "--manifest-out", outManifest])).toBe(0);
    expect(existsSync(join(outDir, "preproduction_receipt.json"))).toBe(true);
    expect(existsSync(outManifest)).toBe(true);
    const rewrittenValid = JSON.parse(readFileSync(outManifest, "utf8")) as {
      panel24: Array<{ workspace_id: string; chain_config_path: string; config: { workspace_id: string }; chain_config: { workspace_id: string } }>;
    };
    expect(rewrittenValid.panel24[0]).toMatchObject({ workspace_id: WS, config: { workspace_id: WS }, chain_config: { workspace_id: WS } });
    expect(JSON.parse(readFileSync(rewrittenValid.panel24[0]!.chain_config_path, "utf8"))).toMatchObject({ workspace_id: WS });
  });

  it("preserves previously published outputs when retry fails mid-materialization and checks source quiescence around copy", async () => {
    const root = mkdtempSync(join(tmpdir(), "preproduce-atomic-retry-"));
    roots.push(root);
    const snap1 = join(root, "snap1.sqlite"), snap2 = join(root, "snap2.sqlite");
    const sha1 = await createZeroRelationsSnapshotFixture(snap1, ["ws-one"]);
    const sha2 = await createZeroRelationsSnapshotFixture(snap2, ["ws-a", "ws-b"]);
    const outDir = join(root, "out-dir"), outManifest = join(root, "out-manifest.json");
    const okManifest = join(root, "ok-manifest.json"), failManifest = join(root, "fail-manifest.json");
    writeFileSync(okManifest, JSON.stringify({ panel24: [{ question_id: "q1", snapshot_path: snap1, snapshot_sha256: sha1, workspace_id: "ws-one" }, { question_id: "q2", snapshot_path: snap2, snapshot_sha256: sha2, workspace_id: "ws-a" }] }));
    writeFileSync(failManifest, JSON.stringify({ panel24: [{ question_id: "q1", snapshot_path: snap1, snapshot_sha256: sha1, workspace_id: "ws-one" }, { question_id: "q2", snapshot_path: snap2, snapshot_sha256: sha2 }] }));
    expect(await runPreproduceManifestCommand(["--manifest", okManifest, "--out-dir", outDir, "--manifest-out", outManifest])).toBe(0);

    const okRewritten = JSON.parse(readFileSync(outManifest, "utf8")) as {
      panel24: Array<{ snapshot_path: string; snapshot_sha256: string }>;
    };
    const derived1 = okRewritten.panel24[0]!.snapshot_path;
    const derived2 = okRewritten.panel24[1]!.snapshot_path;
    expect(derived1).toBe(resolveKernelPath(join(outDir, "snapshots", okRewritten.panel24[0]!.snapshot_sha256, "source-index.sqlite")));
    expect(derived2).toBe(resolveKernelPath(join(outDir, "snapshots", okRewritten.panel24[1]!.snapshot_sha256, "source-index.sqlite")));
    const receiptPath = join(outDir, "preproduction_receipt.json");
    const prior = { d1: sha256File(derived1), d2: sha256File(derived2), m: sha256File(outManifest), r: sha256File(receiptPath) };
    const retryRes = await runWithCapturedStderr(["--manifest", failManifest, "--out-dir", outDir, "--manifest-out", outManifest]);
    expect(retryRes.code).toBe(2);
    expect(retryRes.stderr).toContain("unique workspace_id");
    expect({ d1: sha256File(derived1), d2: sha256File(derived2), m: sha256File(outManifest), r: sha256File(receiptPath) }).toEqual(prior);
    expect(readdirSync(join(outDir, "snapshots")).some((name) => name.startsWith(".stage-") || name.includes(".tmp-"))).toBe(false);
    expect(readdirSync(dirname(derived1)).some((name) => name.includes(".tmp-"))).toBe(false);
    expect(readdirSync(dirname(derived2)).some((name) => name.includes(".tmp-"))).toBe(false);

    const opened = openAndHashAdmittedRegularFile(snap1, "snapshot_path");
    try {
      writeFileSync(`${snap1}-wal`, "late-wal-write");
      await expect(materializeDerivedSnapshot({ boundOutDir: outDir, source: opened, requestedWorkspaceIds: ["ws-one"] })).rejects.toThrow("leftover WAL");
      expect(sha256File(derived1)).toBe(prior.d1);
      expect(readdirSync(join(outDir, "snapshots")).some((name) => name.startsWith(".stage-") || name.includes(".tmp-"))).toBe(false);
    } finally {
      closeSync(opened.fd);
      rmSync(`${snap1}-wal`, { force: true });
    }
  });

  it("refuses to unlink or overwrite an existing target in copyAdmittedFdToExclusiveTemp", async () => {
    const root = mkdtempSync(join(tmpdir(), "preproduce-excl-copy-"));
    roots.push(root);
    const snap = join(root, "snap.sqlite");
    await createZeroRelationsSnapshotFixture(snap);
    const existingVictim = join(root, "existing-victim.sqlite");
    writeFileSync(existingVictim, "DO_NOT_UNLINK_STAGED");
    const victimStatBefore = statSync(existingVictim);

    const opened = openAndHashAdmittedRegularFile(snap, "snapshot_path");
    try {
      expect(() => copyAdmittedFdToExclusiveTemp(opened, existingVictim)).toThrow(/EEXIST/);
      expect(readFileSync(existingVictim, "utf8")).toBe("DO_NOT_UNLINK_STAGED");
      expect(statSync(existingVictim).ino).toBe(victimStatBefore.ino);
    } finally {
      closeSync(opened.fd);
    }
  });

  it("isolates configCache by workspace_id when two items share one external chain_config_path", async () => {
    const root = mkdtempSync(join(tmpdir(), "preproduce-shared-cfg-"));
    roots.push(root);
    const multiSnap = join(root, "multi-ws.sqlite");
    const multiSha = await createZeroRelationsSnapshotFixture(multiSnap, ["ws-alpha", "ws-beta"]);

    const sharedChainCfg = join(root, "shared-chain-config.json");
    writeFileSync(sharedChainCfg, JSON.stringify({ snapshot_path: multiSnap, snapshot_sha256: multiSha }));

    const manifestPath = join(root, "manifest.json");
    const outDir = join(root, "out-dir");
    const outManifest = join(root, "manifest_out.json");
    writeFileSync(manifestPath, JSON.stringify({
      panel24: [
        { question_id: "q-alpha", snapshot_path: multiSnap, snapshot_sha256: multiSha, workspace_id: "ws-alpha", chain_config_path: sharedChainCfg },
        { question_id: "q-beta", snapshot_path: multiSnap, snapshot_sha256: multiSha, workspace_id: "ws-beta", chain_config_path: sharedChainCfg }
      ]
    }));

    expect(await runPreproduceManifestCommand(["--manifest", manifestPath, "--out-dir", outDir, "--manifest-out", outManifest])).toBe(0);
    const rewritten = JSON.parse(readFileSync(outManifest, "utf8")) as {
      panel24: Array<{ snapshot_path: string; snapshot_sha256: string; workspace_id: string; chain_config_path: string }>;
    };
    const [alphaItem, betaItem] = rewritten.panel24;
    expect(alphaItem!.snapshot_path).toBe(betaItem!.snapshot_path);
    expect(alphaItem!.chain_config_path).not.toBe(betaItem!.chain_config_path);

    const alphaCfg = JSON.parse(readFileSync(alphaItem!.chain_config_path, "utf8")) as { workspace_id: string; snapshot_path: string; snapshot_sha256: string };
    const betaCfg = JSON.parse(readFileSync(betaItem!.chain_config_path, "utf8")) as { workspace_id: string; snapshot_path: string; snapshot_sha256: string };
    expect(alphaCfg).toMatchObject({ workspace_id: "ws-alpha", snapshot_path: alphaItem!.snapshot_path, snapshot_sha256: alphaItem!.snapshot_sha256 });
    expect(betaCfg).toMatchObject({ workspace_id: "ws-beta", snapshot_path: betaItem!.snapshot_path, snapshot_sha256: betaItem!.snapshot_sha256 });
  });

  it("preserves manifest_v1, preproduction_receipt, and v1 derived DB when retry fails at manifest-out publication", async () => {
    const root = mkdtempSync(join(tmpdir(), "preproduce-v1-preserve-"));
    roots.push(root);
    const multiSnap = join(root, "multi-ws.sqlite");
    const multiSha = await createZeroRelationsSnapshotFixture(multiSnap, ["ws1", "ws2"]);
    const outDir = join(root, "out-dir");
    const roDir = join(root, "manifest-pub-dir");
    mkdirSync(roDir, { recursive: true });
    const manifestV1Out = join(roDir, "manifest_v1.json");
    const receiptPath = join(outDir, "preproduction_receipt.json");

    const manifestInV1 = join(root, "manifest_in_v1.json");
    writeFileSync(manifestInV1, JSON.stringify({
      panel24: [{ question_id: "q1", snapshot_path: multiSnap, snapshot_sha256: multiSha, workspace_id: "ws1" }]
    }));
    expect(await runPreproduceManifestCommand(["--manifest", manifestInV1, "--out-dir", outDir, "--manifest-out", manifestV1Out])).toBe(0);

    const publishedV1 = JSON.parse(readFileSync(manifestV1Out, "utf8")) as {
      panel24: Array<{ snapshot_path: string; snapshot_sha256: string }>;
    };
    const dbV1Path = publishedV1.panel24[0]!.snapshot_path;
    expect(dbV1Path).toBe(resolveKernelPath(join(outDir, "snapshots", publishedV1.panel24[0]!.snapshot_sha256, "source-index.sqlite")));
    const priorHashes = {
      manifestV1: sha256File(manifestV1Out),
      receipt: sha256File(receiptPath),
      dbV1: sha256File(dbV1Path)
    };

    const manifestInV2 = join(root, "manifest_in_v2.json");
    writeFileSync(manifestInV2, JSON.stringify({
      panel24: [
        { question_id: "q1", snapshot_path: multiSnap, snapshot_sha256: multiSha, workspace_id: "ws1" },
        { question_id: "q2", snapshot_path: multiSnap, snapshot_sha256: multiSha, workspace_id: "ws2" }
      ]
    }));

    // NTFS ignores Unix directory modes, so 0o500 cannot inject a publication failure.
    if (process.platform === "win32") return;

    chmodSync(roDir, 0o500);
    try {
      const retryRes = await runWithCapturedStderr(["--manifest", manifestInV2, "--out-dir", outDir, "--manifest-out", manifestV1Out]);
      expect(retryRes.code).toBe(2);
      expect(existsSync(manifestV1Out)).toBe(true);
      expect(existsSync(receiptPath)).toBe(true);
      expect(existsSync(dbV1Path)).toBe(true);
      expect({
        manifestV1: sha256File(manifestV1Out),
        receipt: sha256File(receiptPath),
        dbV1: sha256File(dbV1Path)
      }).toEqual(priorHashes);
      expect(readdirSync(join(outDir, "snapshots")).some((name) => name.startsWith(".stage-") || name.includes(".tmp-"))).toBe(false);
    } finally {
      chmodSync(roDir, 0o755);
    }
  });

  it("canonicalizes derived preparation envelopes across key-reordered receipts and leaves zero .stage-* dirs on success or destination-guard failure", async () => {
    const root = mkdtempSync(join(tmpdir(), "preproduce-canonical-stage-"));
    roots.push(root);
    const snap = join(root, "snap.sqlite");
    const snapSha = await createZeroRelationsSnapshotFixture(snap);

    const payloadA = { contract: "semantic-chain-source-preparation-v1", snapshot_path: snap, snapshot_sha256: snapSha, workspace_id: WS };
    const payloadB = { workspace_id: WS, snapshot_sha256: snapSha, snapshot_path: snap, contract: "semantic-chain-source-preparation-v1" };
    const prepId = chainIdentity(payloadA);
    expect(chainIdentity(payloadB)).toBe(prepId);

    const prepA = join(root, "prep-a.json");
    const prepB = join(root, "prep-b.json");
    writeFileSync(prepA, JSON.stringify({ identity: prepId, payload: payloadA }));
    writeFileSync(prepB, JSON.stringify({ payload: payloadB, identity: prepId }));

    const manifestPath = join(root, "manifest.json");
    const outDir = join(root, "out-dir");
    const outManifest = join(root, "manifest_out.json");
    writeFileSync(manifestPath, JSON.stringify({
      panel24: [
        { question_id: "q1", snapshot_path: snap, snapshot_sha256: snapSha, workspace_id: WS, config: { snapshot_path: snap, snapshot_sha256: snapSha, workspace_id: WS, source_index: { preparation_path: prepA, preparation_identity: prepId } } },
        { question_id: "q2", snapshot_path: snap, snapshot_sha256: snapSha, workspace_id: WS, config: { snapshot_path: snap, snapshot_sha256: snapSha, workspace_id: WS, source_index: { preparation_path: prepB, preparation_identity: prepId } } }
      ]
    }));

    expect(await runPreproduceManifestCommand(["--manifest", manifestPath, "--out-dir", outDir, "--manifest-out", outManifest])).toBe(0);
    const rewritten = JSON.parse(readFileSync(outManifest, "utf8")) as {
      panel24: Array<{ snapshot_sha256: string; config: { source_index: { preparation_path: string; preparation_identity: string } } }>;
    };
    expect(rewritten.panel24[0]!.config.source_index).toEqual(rewritten.panel24[1]!.config.source_index);
    expect(readdirSync(join(outDir, "snapshots")).some((name) => name.startsWith(".stage-") || name.includes(".tmp-"))).toBe(false);

    const multiSnap = join(root, "multi-ws.sqlite");
    await createZeroRelationsSnapshotFixture(multiSnap, ["ws-one", "ws-two"]);
    const guardOutDir = join(root, "guard-fail-out");
    const opened = openAndHashAdmittedRegularFile(multiSnap, "snapshot_path");
    try {
      await expect(materializeDerivedSnapshot({ boundOutDir: guardOutDir, source: opened, requestedWorkspaceIds: [undefined] })).rejects.toThrow("unique workspace_id");
      expect(readdirSync(join(guardOutDir, "snapshots")).some((name) => name.startsWith(".stage-") || name.includes(".tmp-"))).toBe(false);
    } finally {
      closeSync(opened.fd);
    }
  });

  it("treats preflight12 ID-metadata objects without .items as non-item metadata and preserves them on output", async () => {
    const root = mkdtempSync(join(tmpdir(), "preproduce-preflight12-meta-"));
    roots.push(root);
    const snap = join(root, "snap.sqlite");
    const snapSha = await createZeroRelationsSnapshotFixture(snap);
    const inManifest = join(root, "manifest_in.json");
    const outDir = join(root, "derived-dir");
    const outManifest = join(root, "manifest_out.json");
    const preflightMeta = { lme: ["q1"], locomo: [], all: ["q1"] };
    writeFileSync(inManifest, JSON.stringify({
      schema_version: 1,
      lme60: [{ question_id: "q1", question: "Budget?", gold_answer: "1450", snapshot_path: snap, snapshot_sha256: snapSha, workspace_id: WS }],
      preflight12: preflightMeta
    }));

    expect(await runPreproduceManifestCommand(["--manifest", inManifest, "--out-dir", outDir, "--manifest-out", outManifest])).toBe(0);
    const rewritten = JSON.parse(readFileSync(outManifest, "utf8")) as {
      lme60: Array<{ snapshot_path: string; snapshot_sha256: string }>;
      preflight12: { lme: string[]; locomo: string[]; all: string[] };
    };
    const derivedSha = rewritten.lme60[0]!.snapshot_sha256;
    expect(rewritten.lme60[0]!.snapshot_path).toBe(resolveKernelPath(join(outDir, "snapshots", derivedSha, "source-index.sqlite")));
    expect(rewritten.preflight12).toEqual(preflightMeta);
  });

  it("rejects malformed preflight12.items with VALIDATION and validates/inventories valid preflight12.items", async () => {
    const root = mkdtempSync(join(tmpdir(), "preproduce-preflight12-items-"));
    roots.push(root);
    const snap = join(root, "snap.sqlite");
    const snapSha = await createZeroRelationsSnapshotFixture(snap);
    const outDir = join(root, "derived-dir");
    const outManifest = join(root, "manifest_out.json");

    const malformedManifest = join(root, "malformed-preflight.json");
    writeFileSync(malformedManifest, JSON.stringify({
      preflight12: { items: "not-an-array" },
      panel24: [{ question_id: "p1", snapshot_path: snap, snapshot_sha256: snapSha, workspace_id: WS }]
    }));
    expect(() => loadManifestForPreproduction(malformedManifest)).toThrowError(
      expect.objectContaining({ code: "VALIDATION" })
    );
    const malformedRes = await runWithCapturedStderr(["--manifest", malformedManifest, "--out-dir", outDir, "--manifest-out", outManifest]);
    expect(malformedRes.code).toBe(2);
    expect(malformedRes.stderr).toContain("not an item list");
    expect(existsSync(outDir)).toBe(false);

    const nonStringArrayMeta = join(root, "bad-meta-preflight.json");
    writeFileSync(nonStringArrayMeta, JSON.stringify({
      preflight12: { lme: [123] },
      panel24: [{ question_id: "p1", snapshot_path: snap, snapshot_sha256: snapSha, workspace_id: WS }]
    }));
    expect(() => loadManifestForPreproduction(nonStringArrayMeta)).toThrowError(
      expect.objectContaining({ code: "VALIDATION" })
    );

    const validPreflightItemsManifest = join(root, "valid-preflight-items.json");
    writeFileSync(validPreflightItemsManifest, JSON.stringify({
      preflight12: {
        items: [{ question_id: "pf-1", question: "Rent?", gold_answer: "1450", snapshot_path: snap, snapshot_sha256: snapSha, workspace_id: WS }]
      }
    }));
    const loaded = loadManifestForPreproduction(validPreflightItemsManifest);
    expect(loaded.cohortKeys).toEqual(["preflight12"]);
    expect(loaded.items).toHaveLength(1);
    expect(loaded.items[0]!.questionId).toBe("pf-1");

    const overlapRes = await runWithCapturedStderr(["--manifest", validPreflightItemsManifest, "--out-dir", outDir, "--manifest-out", snap]);
    expect(overlapRes.code).toBe(2);
    expect(overlapRes.stderr).toContain("overlaps input path");
    expect(sha256File(snap)).toBe(snapSha);
    expect(existsSync(outDir)).toBe(false);

    expect(await runPreproduceManifestCommand(["--manifest", validPreflightItemsManifest, "--out-dir", outDir, "--manifest-out", outManifest])).toBe(0);
    const rewritten = JSON.parse(readFileSync(outManifest, "utf8")) as {
      preflight12: { items: Array<{ snapshot_path: string; snapshot_sha256: string }> };
    };
    const derivedSha = rewritten.preflight12.items[0]!.snapshot_sha256;
    expect(rewritten.preflight12.items[0]!.snapshot_path).toBe(resolveKernelPath(join(outDir, "snapshots", derivedSha, "source-index.sqlite")));
  });
});
