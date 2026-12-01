import { describe, expect, it } from "vitest";
import { CallerTaskEvidenceRequestSchema } from "@do-soul/alaya-protocol";
import { collectReceiptFollowupQueries, collectReceiptOpenPointerPlans, inspectTaskDeliveryReceipt, isRound1ReceiptSettled } from "../../../runs/qa/qa-receipt-feedback.js";
import { packDeliveredPassagesForReader } from "../../../runs/qa/qa-session-passage-pack.js";

describe("receipt-directed evidence routing", () => {
  const proposals = {
    request: CallerTaskEvidenceRequestSchema.parse({ contract: { objective: { kind: "open_qa" } } }),
    status: "ok" as const, count: 0, directoryRefs: ["D01"], followupQueries: ["studio", "membership"]
  };

  it("uses the core actions first and resolves bare directory labels in the receipt's own delivery", () => {
    const longClue = "ceramics".repeat(24);
    const receipt = inspectTaskDeliveryReceipt({ task_delivery_receipt: {
      delivery_id: "round-one", semantic_status: "partial_with_bounds", unopened_directory_labels: ["R02"],
      next_actions: [
        { kind: "open_directory_entry", label: "R03", matched_tokens: ["kiln"], target: { kind: "delivery_slot", workspace_id: "work", delivery_id: "action-delivery", label: "R03" } },
        ...["窑", "wheel", longClue, "staff"].map((word) => ({ kind: "bridge_recall", bridge_tokens: [word], query_hint: "check the studio" }))
      ]
    } });
    expect(collectReceiptFollowupQueries(receipt, proposals, [], [])).toEqual(["窑", "wheel", longClue, "staff"]);
    expect(collectReceiptOpenPointerPlans({
      receipt, proposals1: proposals, dirMenu: [{ ref: "D01", deliveryId: "unrelated", label: "R02", line: "studio" }],
      recalls: [], openedSlotKeys: new Set(), openedRootIds: new Set()
    }).map((p) => p.slotKey)).toEqual(["action-delivery:R03", "round-one:R02", "unrelated:R02"]);
    expect(isRound1ReceiptSettled(inspectTaskDeliveryReceipt({}), { ...proposals, followupQueries: [], directoryRefs: [] })).toBe(false);
  });

  it("preserves equal byte coordinates from different source versions and prioritizes the recoverable operand", () => {
    const root = "record-1", oldDigest = `sha256:${"a".repeat(64)}`, newDigest = `sha256:${"b".repeat(64)}`;
    const row = (version: string, digest: string, text: string) => ({
      object_id: `row-${version}`, object_kind: "source_evidence", payload_available: true, content_preview: text,
      target: { kind: "source_evidence", root_kind: "source_record", workspace_id: "work", root_id: root, source_version: version,
        content_digest: digest, span: { content_start: 0, content_end: Buffer.byteLength(text), content_complete: true } }
    });
    const old = row("v1", oldDigest, "Pottery studio opens only on Monday.");
    const current = row("v2", newDigest, "Pottery studio opens only on Friday.");
    const result = packDeliveredPassagesForReader({
      finalRecall: { results: [old] }, initialRecall: { results: [current] },
      recoverableOperandPins: [{ workspace_id: "work", root_id: root, source_version: "v2", content_digest: newDigest, start_byte: 29, end_byte: 35 }]
    });
    expect(result.passages.map((p) => p.content)).toEqual([current.content_preview, old.content_preview]);
    expect(result.deliveredIntervals.map((pin) => pin.content_digest)).toEqual([oldDigest, newDigest]);
  });
});
