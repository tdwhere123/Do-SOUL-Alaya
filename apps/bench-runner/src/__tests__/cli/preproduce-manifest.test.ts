import { createHash } from "node:crypto";
import {
  existsSync,
  linkSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  EventPublisher,
  createAuditedSourceAdmission,
  fieldContractSha256
} from "@do-soul/alaya-core";
import {
  SqliteEventLogRepo,
  initDatabase,
  prepareIndexedRecallProjection
} from "@do-soul/alaya-storage";
import BetterSqlite3 from "better-sqlite3";
import { createDaemonFieldRepos } from "../../../../core-daemon/src/runtime/field/field-repos.js";
import { createSqliteFieldFormationStores } from "../../../../core-daemon/src/runtime/field/sqlite-field-formation-stores.js";
import { runCli } from "../../cli/index.js";
import { runPreproduceManifestCommand } from "../../cli/preproduce-manifest/command.js";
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

async function createZeroRelationsSnapshotFixture(dbPath: string): Promise<string> {
  const database = initDatabase({ filename: dbPath });
  prepareIndexedRecallProjection(database);
  try {
    database.connection.prepare(
      "INSERT OR IGNORE INTO workspaces (workspace_id, name, root_path, workspace_kind, created_at, workspace_state) VALUES (?, ?, '/tmp/ws', 'local', ?, 'active')"
    ).run(WS, WS, CLOCK);
    database.connection.prepare(
      "INSERT OR IGNORE INTO runs (run_id, workspace_id, title, run_mode, run_state, created_at, last_active_at) VALUES ('run-1', ?, 'Run 1', 'interactive', 'idle', ?, ?)"
    ).run(WS, CLOCK, CLOCK);

    const eventLogRepo = new SqliteEventLogRepo(database);
    const runtimeNotifier = { notify: async () => undefined, notifyEntry: async () => undefined };
    const eventPublisher = new EventPublisher({
      eventLogRepo,
      runtimeNotifier,
      runHotStateService: { apply: () => undefined }
    });
    const stores = createSqliteFieldFormationStores({
      database,
      repos: createDaemonFieldRepos({ database })
    });
    const admission = createAuditedSourceAdmission({
      stores,
      eventLogRepo,
      runtimeNotifier,
      sha256: fieldContractSha256
    });

    const r1 = await admission.admit({
      workspace_id: WS,
      source_id: "host-session:conv:0",
      source_version: "1",
      content_bytes: "My monthly studio apartment rent budget is 1200 dollars.",
      evidence_object_id: null,
      recorded_at: "2026-09-11T10:00:00.000Z",
      event_time: "2026-09-11T10:00:00.000Z",
      valid_from: null,
      valid_to: null,
      speaker: "user",
      scope_class: "project",
      spans: []
    }, { workspaceId: WS });

    const r2 = await admission.admit({
      workspace_id: WS,
      source_id: "host-session:conv:1",
      source_version: "1",
      content_bytes: "Update: my monthly studio apartment rent budget is 1450 dollars.",
      evidence_object_id: null,
      recorded_at: "2026-09-15T10:00:00.000Z",
      event_time: "2026-09-15T10:00:00.000Z",
      valid_from: null,
      valid_to: null,
      speaker: "user",
      scope_class: "project",
      spans: []
    }, { workspaceId: WS });

    const ev1 = await eventLogRepo.append({
      event_type: "engine.response.received",
      entity_type: "engine_response",
      entity_id: "ev-cap-1",
      workspace_id: WS,
      run_id: "run-1",
      caused_by: "test",
      payload_json: { entityId: "ev-cap-1" }
    });
    const ev2 = await eventLogRepo.append({
      event_type: "engine.response.received",
      entity_type: "engine_response",
      entity_id: "ev-cap-2",
      workspace_id: WS,
      run_id: "run-1",
      caused_by: "test",
      payload_json: { entityId: "ev-cap-2" }
    });
    expect(eventPublisher).toBeDefined();

    const insertCapsule = database.connection.prepare(
      `INSERT INTO evidence_capsules (object_id, lifecycle_state, created_at, updated_at, created_by, evidence_kind, semantic_anchor, event_anchor, gist, run_id, workspace_id)
       VALUES (?, 'active', ?, ?, 'test', 'explicit', 'statement', ?, ?, 'run-1', ?)`
    );
    insertCapsule.run(
      "cap-1",
      CLOCK,
      CLOCK,
      JSON.stringify({ event_type: ev1.event_type, event_id: ev1.event_id, occurred_at: "2026-09-11T10:00:00.000Z" }),
      "rent 1200",
      WS
    );
    insertCapsule.run(
      "cap-2",
      CLOCK,
      CLOCK,
      JSON.stringify({ event_type: ev2.event_type, event_id: ev2.event_id, occurred_at: "2026-09-15T10:00:00.000Z" }),
      "rent 1450",
      WS
    );

    const insertArtifact = database.connection.prepare(
      `INSERT INTO source_statement_artifacts (workspace_id, artifact_id, record_id, source_id, target_json, key_text)
       VALUES (?, ?, ?, ?, '{}', ?)`
    );
    insertArtifact.run(WS, "cap-1", r1.record.identity, "host-session:conv:0", "My monthly studio apartment rent budget is 1200 dollars.");
    insertArtifact.run(WS, "cap-2", r2.record.identity, "host-session:conv:1", "Update: my monthly studio apartment rent budget is 1450 dollars.");

    database.connection.pragma("wal_checkpoint(TRUNCATE)");
    database.connection.pragma("journal_mode = DELETE");
  } finally {
    database.close({ optimize: false });
  }
  return sha256File(dbPath);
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
      panel24: {
        items: [
          { question_id: "p1", question: "Rent?", gold_answer: "1450", snapshot_path: inputSnap, snapshot_sha256: inputSha, workspace_id: WS }
        ]
      },
      lme60: [
        { question_id: "l1", question: "Budget?", gold_answer: "1450", snapshot_path: inputSnap, snapshot_sha256: inputSha, workspace_id: WS }
      ],
      locomo60: [
        { question_id: "c1", question: "Studio?", gold_answer: "1450", config: { snapshot_path: inputSnap, snapshot_sha256: inputSha, workspace_id: WS } }
      ],
      preflight12: [
        { question_id: "f1", question: "Preflight?", gold_answer: "1450", snapshot_path: inputSnap, snapshot_sha256: inputSha, workspace_id: WS }
      ]
    }, null, 2));

    const exitCode = await runPreproduceManifestCommand([
      "--manifest", inManifest,
      "--out-dir", outDir,
      "--manifest-out", outManifest
    ]);
    expect(exitCode).toBe(0);

    // (a) Original input SQLite file is byte-identical
    expect(sha256File(inputSnap)).toBe(inputShaBeforeRun);

    // (b) Derived SQLite file has relation_assertions > 0, no non-empty -wal, and matching snapshot_sha256
    const expectedDerivedPath = join(outDir, "snapshots", inputSha.slice(0, 12), "source-index.sqlite");
    expect(existsSync(expectedDerivedPath)).toBe(true);
    const walPath = `${expectedDerivedPath}-wal`;
    if (existsSync(walPath)) {
      expect(statSync(walPath).size).toBe(0);
    }

    const derivedSha = hashRegularFileNoFollow(expectedDerivedPath);
    expect(derivedSha).toBe(sha256File(expectedDerivedPath));
    expect(derivedSha).not.toBe(inputShaBeforeRun);

    const derivedDb = new BetterSqlite3(expectedDerivedPath, { readonly: true, fileMustExist: true });
    try {
      const assertionsRow = derivedDb.prepare(
        "SELECT COUNT(*) AS n FROM relation_assertions WHERE workspace_id = ?"
      ).get(WS) as { readonly n: number };
      const evidenceRow = derivedDb.prepare(
        "SELECT COUNT(*) AS n FROM relation_assertion_evidence"
      ).get() as { readonly n: number };
      expect(assertionsRow.n).toBeGreaterThan(0);
      expect(evidenceRow.n).toBeGreaterThan(0);
    } finally {
      derivedDb.close();
    }

    const rewritten = JSON.parse(readFileSync(outManifest, "utf8")) as {
      panel24: { items: Array<{ snapshot_path: string; snapshot_sha256: string }> };
      lme60: Array<{ snapshot_path: string; snapshot_sha256: string }>;
      locomo60: Array<{ snapshot_path: string; snapshot_sha256: string; config: { snapshot_path: string; snapshot_sha256: string } }>;
      preflight12: Array<{ snapshot_path: string; snapshot_sha256: string }>;
    };
    expect(rewritten.panel24.items[0]).toMatchObject({ snapshot_path: expectedDerivedPath, snapshot_sha256: derivedSha });
    expect(rewritten.lme60[0]).toMatchObject({ snapshot_path: expectedDerivedPath, snapshot_sha256: derivedSha });
    expect(rewritten.locomo60[0]).toMatchObject({
      snapshot_path: expectedDerivedPath,
      snapshot_sha256: derivedSha,
      config: { snapshot_path: expectedDerivedPath, snapshot_sha256: derivedSha }
    });
    expect(rewritten.preflight12[0]).toMatchObject({ snapshot_path: expectedDerivedPath, snapshot_sha256: derivedSha });

    const receipt = JSON.parse(readFileSync(join(outDir, "preproduction_receipt.json"), "utf8")) as {
      unique_snapshot_count: number;
      held_out_snapshot_dbs_opened: number;
      snapshots: Array<{
        before: { relation_assertions: number; source_statement_artifacts: number };
        after: { relation_assertions: number; source_statement_artifacts: number };
      }>;
    };
    expect(receipt.unique_snapshot_count).toBe(1);
    expect(receipt.held_out_snapshot_dbs_opened).toBe(0);
    expect(receipt.snapshots[0]!.before.relation_assertions).toBe(0);
    expect(receipt.snapshots[0]!.before.source_statement_artifacts).toBe(2);
    expect(receipt.snapshots[0]!.after.relation_assertions).toBeGreaterThan(0);
    expect(receipt.snapshots[0]!.after.source_statement_artifacts).toBe(2);

    // Idempotent rerun over the already-materialized manifest succeeds without duplicating assertions
    const outDir2 = join(root, "derived-dir-2");
    const outManifest2 = join(root, "manifest_out_2.json");
    expect(await runCli([
      "preproduce-manifest",
      "--manifest", outManifest,
      "--out-dir", outDir2,
      "--manifest-out", outManifest2
    ])).toBe(0);
    const receipt2 = JSON.parse(readFileSync(join(outDir2, "preproduction_receipt.json"), "utf8")) as typeof receipt;
    expect(receipt2.snapshots[0]!.before.relation_assertions).toBe(receipt.snapshots[0]!.after.relation_assertions);
    expect(receipt2.snapshots[0]!.after.relation_assertions).toBe(receipt.snapshots[0]!.after.relation_assertions);
  });

  it("rejects held-out paths in --manifest, snapshot_path, or --out-dir before creating out-dir or opening any DB, and refuses symlink/hardlink targets", async () => {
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

    let stderrBuf = "";
    const prevErr = process.stderr.write.bind(process.stderr);
    process.stderr.write = ((chunk: string | Uint8Array) => {
      stderrBuf += typeof chunk === "string" ? chunk : Buffer.from(chunk).toString("utf8");
      return true;
    }) as typeof process.stderr.write;

    try {
      // Held-out --manifest
      const heldManifest = join(root, "heldout-manifest.json");
      writeFileSync(heldManifest, readFileSync(cleanManifest));
      stderrBuf = "";
      expect(await runPreproduceManifestCommand([
        "--manifest", heldManifest, "--out-dir", outDir, "--manifest-out", outManifest
      ])).toBe(2);
      expect(stderrBuf).toContain("held-out path refused");
      expect(existsSync(outDir)).toBe(false);
      expect(existsSync(outManifest)).toBe(false);

      // Held-out --out-dir
      const heldOutDir = join(root, "recall-baseline-parity-out");
      stderrBuf = "";
      expect(await runPreproduceManifestCommand([
        "--manifest", cleanManifest, "--out-dir", heldOutDir, "--manifest-out", outManifest
      ])).toBe(2);
      expect(stderrBuf).toContain("held-out path refused");
      expect(existsSync(heldOutDir)).toBe(false);

      // Held-out --manifest-out
      const heldManifestOut = join(root, "held-out-manifest.json");
      stderrBuf = "";
      expect(await runPreproduceManifestCommand([
        "--manifest", cleanManifest, "--out-dir", outDir, "--manifest-out", heldManifestOut
      ])).toBe(2);
      expect(stderrBuf).toContain("held-out path refused");
      expect(existsSync(outDir)).toBe(false);
      expect(existsSync(heldManifestOut)).toBe(false);

      // Held-out snapshot_path via symlink alias
      const heldDir = join(root, "held_out_vault");
      mkdirSync(heldDir, { recursive: true });
      const heldSnap = join(heldDir, "source-index.sqlite");
      writeFileSync(heldSnap, "not-opened");
      const benignLink = join(root, "benign-alias");
      symlinkSync(heldDir, benignLink);

      const badSnapManifest = join(root, "bad-snap-manifest.json");
      writeFileSync(badSnapManifest, JSON.stringify({
        lme60: [{ question_id: "q2", question: "Q?", gold_answer: "A", snapshot_path: join(benignLink, "source-index.sqlite"), workspace_id: WS }]
      }));
      stderrBuf = "";
      expect(await runPreproduceManifestCommand([
        "--manifest", badSnapManifest, "--out-dir", outDir, "--manifest-out", outManifest
      ])).toBe(2);
      expect(stderrBuf).toContain("held-out path refused");
      expect(existsSync(outDir)).toBe(false);
      expect(existsSync(outManifest)).toBe(false);

      // Refuses symlink and hardlink output targets
      const symlinkTargetDir = join(root, "sym-out-dir");
      const realTarget = join(root, "real-sink");
      mkdirSync(realTarget, { recursive: true });
      symlinkSync(realTarget, symlinkTargetDir);
      stderrBuf = "";
      expect(await runPreproduceManifestCommand([
        "--manifest", cleanManifest, "--out-dir", symlinkTargetDir, "--manifest-out", outManifest
      ])).toBe(2);
      expect(stderrBuf).toContain("refusing non-directory or symlink target");

      const hardLinkedOutManifest = join(root, "hardlinked-out.json");
      linkSync(cleanManifest, hardLinkedOutManifest);
      stderrBuf = "";
      expect(await runPreproduceManifestCommand([
        "--manifest", cleanManifest, "--out-dir", outDir, "--manifest-out", hardLinkedOutManifest
      ])).toBe(2);
      expect(stderrBuf).toContain("hard-linked target");
      expect(existsSync(outDir)).toBe(false);
      expect(sha256File(cleanSnap)).toBe(cleanSha);
    } finally {
      process.stderr.write = prevErr;
    }
  });
});
