import type { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { fieldContractSha256 } from "@do-soul/alaya-core";
import { initDatabase, SqliteFieldSourceRecordRepo } from "@do-soul/alaya-storage";
import { hashContentDigest, hashSourceRecordId } from "@do-soul/alaya-protocol";
import { join } from "node:path";
import { expect } from "vitest";
import { callMcpTool } from "../../../harness/daemon/runtime/daemon-mcp-support.js";
import { buildQaAnswerContextReceipt } from "../../../runs/qa/qa-answer-context.js";
import { verifyAuthorizedSourceReplay } from "../../../runs/qa/qa-authoritative-replay.js";
import { BENCH_DAEMON_DB_FILENAME } from "../../../runs/snapshot/materialize.js";
import type { QaDeliveredCandidate } from "../../../runs/qa/qa-public-recall.js";

export async function verifyPinnedReplay(client: Client, passage: QaDeliveredCandidate, dataDir: string, workspaceId: string) {
  const committed = buildQaAnswerContextReceipt([passage]);
  const runOpenPointer = (args: Record<string, unknown>) => callMcpTool(client, "soul.open_pointer", args);
  const original = await verifyAuthorizedSourceReplay({ ...committed, runOpenPointer });
  expect(committed.replayVerified).toBe(true);
  expect(original).toMatchObject({ status: "verified", checkedIntervals: 1, verifiedIntervals: 1, failedIntervals: 0 });
  const tampered = buildQaAnswerContextReceipt([{
    ...passage, fragments: passage.fragments?.map((fragment) => ({ ...fragment, text: fragment.text.replace("swim", "skim") }))
  }]);
  expect(tampered.replayVerified).toBe(true);
  expect(await verifyAuthorizedSourceReplay({ ...tampered, runOpenPointer })).toMatchObject({
    status: "failed", failures: [{ reason: "source_bytes_mismatch" }]
  });
  const target = { ...passage.sourceTarget!, content_digest: hashContentDigest("different", fieldContractSha256) };
  const mismatched = buildQaAnswerContextReceipt([{ ...passage, sourceTarget: target, contentDigest: target.content_digest }]);
  expect(mismatched.replayVerified).toBe(true);
  expect(await verifyAuthorizedSourceReplay({ ...mismatched, runOpenPointer })).toMatchObject({ status: "failed" });

  const database = initDatabase({ filename: join(dataDir, BENCH_DAEMON_DB_FILENAME) });
  try {
    const records = new SqliteFieldSourceRecordRepo(database, fieldContractSha256);
    const record = records.findById(workspaceId, passage.rootId!)!;
    const publishRevision = (source_version: string, source_body: string, recorded_at: string) => {
      const row = { ...record, source_version, source_body, recorded_at, evidence_object_id: null,
        content_digest: hashContentDigest(source_body, fieldContractSha256) };
      return records.insert({ ...row, record_id: hashSourceRecordId(row, fieldContractSha256) });
    };
    // Record IDs include the version and digest. A backfilled revision of the same
    // logical source leaves the committed record current and independently readable.
    const backfill = publishRevision("backfilled-revision", "An older swim schedule.", "2000-01-01T00:00:00.000Z");
    expect(backfill.source_id).toBe(record.source_id);
    expect(backfill.source_version).not.toBe(record.source_version);
    expect(await verifyAuthorizedSourceReplay({ ...committed, runOpenPointer })).toEqual(original);

    publishRevision("replacing-revision", "A new swim schedule.", "2040-01-01T00:00:00.000Z");
    expect(records.readTargetAvailability(workspaceId, record.record_id)).toBe("not_current");
    expect(committed.replayVerified).toBe(true);
    expect(await verifyAuthorizedSourceReplay({ ...committed, runOpenPointer })).toMatchObject({
      status: "failed", failedIntervals: 1, failures: [{ reason: expect.stringContaining('"code":"CONFLICT"') }]
    });
  } finally {
    database.close({ optimize: false });
  }
}
