import { describe, expect, it } from "vitest";
import { collectReceiptReads, executeReceiptReads, inspectTaskDeliveryReceipt, isRound1ReceiptSettled } from "../../../runs/qa/qa-receipt-feedback.js";
import { createPublicQaPointerAcquisition } from "../../../runs/qa/qa-receipt-feedback.js";
import { runPublicQaNavigation } from "../../../runs/qa/qa-public-navigator.js";
import { packDeliveredPassagesForReader } from "../../../runs/qa/qa-session-passage-pack.js";

describe("receipt-directed evidence routing", () => {
  it("preserves ordered receipt next_actions within the query budget and workspace filter", () => {
    const longClue = "ceramics".repeat(24);
    const receipt = inspectTaskDeliveryReceipt({ task_delivery_receipt: {
      delivery_id: "round-one", semantic_status: "partial_with_bounds", unopened_directory_labels: ["R02"],
      next_actions: [
        { kind: "open_directory_entry", label: "R03", matched_tokens: ["kiln"], target: { kind: "delivery_slot", workspace_id: "other", delivery_id: "action-delivery", label: "R03" } },
        { kind: "bridge_recall", bridge_tokens: ["窑"], query_hint: "check the studio" },
        { kind: "open_directory_entry", label: "R03", matched_tokens: ["kiln"], target: { kind: "delivery_slot", workspace_id: "work", delivery_id: "action-delivery", label: "R03" } },
        ...["wheel", longClue, "staff"].map((word) => ({ kind: "bridge_recall", bridge_tokens: [word], query_hint: "check the studio" }))
      ]
    } });
    const reads = collectReceiptReads({
      actions: receipt.nextActions, priorQueries: [], workspaceId: "work", openedSlotKeys: new Set()
    });
    expect(reads.map((r) => r.kind === "bridge_recall" ? r.query : `${r.target.delivery_id}:${r.target.label}`))
      .toEqual(["窑", "action-delivery:R03", "wheel", longClue, "staff"]);
    expect(isRound1ReceiptSettled(inspectTaskDeliveryReceipt({}))).toBe(false);
  });

  it.each(["absent", "empty", "issued"])("only dispatches issued reads for a receipt with unresolved gaps and %s actions", async (actionList) => {
    const oldDigest = `sha256:${"a".repeat(64)}`, newDigest = `sha256:${"b".repeat(64)}`;
    const actions = [
      { kind: "open_directory_entry", label: "R09", matched_tokens: ["Friday"], target: {
        kind: "delivery_slot", workspace_id: "work", delivery_id: "task", label: "R09"
      } },
      { kind: "bridge_recall", bridge_tokens: ["Friday", "schedule"], query_hint: "published schedule" },
      { kind: "open_at", root_id: "root", byte_offset: 36, target: {
        kind: "pinned_source", workspace_id: "work", root_id: "root", source_version: "v2", content_digest: newDigest
      } }
    ];
    const receipt = {
      delivery_id: "task", semantic_status: "partial_with_bounds", scope_status: "open",
      unopened_directory_labels: ["R77"],
      unresolved_residuals: [
        { kind: "missing_join_counterpart", goal_id: "end", bound_value: "Quasar" },
        { kind: "truncated_carrier_boundary", root_id: "root", direction: "after" },
        { kind: "unresolved_collective_or_deictic_referent", root_id: "root" }
      ],
      ...(actionList === "absent" ? {} : { next_actions: actionList === "issued" ? actions : [] })
    };
    const reads: unknown[] = [];
    let sawReceipt = false;
    const nav = await runPublicQaNavigation({
      question: "Which venue hosted the event?", questionDate: "2023-07-20", workspaceId: "work",
      chat: async (_sys, user) => user.includes("Directory lines:")
        ? JSON.stringify({ objective_kind: "open_qa", premise_goals: [
          { goal_id: "start", predicate: "event", join_vars: ["referent"] }, { goal_id: "end", predicate: "venue", join_vars: ["referent"] }
        ] })
        : JSON.stringify({ directory_refs: ["D01"], followup_queries: ["extra caller query"], observations: [] }),
      runRecall: async (args) => {
        if (args.task_evidence !== undefined && args.max_results === 20) {
          sawReceipt = true;
          return { response_view: "passage", delivery_id: "task", items: [], task_delivery_receipt: receipt };
        }
        if (sawReceipt) {
          reads.push(args.query);
          return { delivery_id: "bridge-resp", results: [{ object_kind: "source_evidence", label: "R01", payload_available: false,
            coverage: { more_after: true, next_offset: 10 },
            target: { kind: "source_evidence",
              root_kind: "evidence_capsule", workspace_id: "work", root_id: "root", source_version: "v2", content_digest: newDigest, evidence_object_id: "capsule" } }] };
        }
        return { delivery_id: "initial", results: [{ object_kind: "source_evidence", coverage: { next_offset: 91 },
          target: { kind: "source_evidence", root_kind: "source_record", workspace_id: "work", root_id: "root", source_version: "v1", content_digest: oldDigest } }],
        directory: [{ label: "R77", date: "2023-07-10", line: "Studio schedule notes.", in_pool: false }] };
      },
      runOpenPointer: async (args) => {
        if (sawReceipt) reads.push(args);
        return {};
      }
    });
    expect(inspectTaskDeliveryReceipt({ task_delivery_receipt: receipt }).unresolvedResiduals).toEqual(receipt.unresolved_residuals);
    expect(reads).toEqual(actionList === "issued" ? [
      expect.objectContaining({ delivery_id: "task", label: "R09" }),
      "Friday schedule",
      expect.objectContaining({ source_target: { root_kind: "evidence_capsule", root_id: "root", source_version: "v2", content_digest: newDigest, evidence_object_id: "capsule" }, start_offset: 36 })
    ] : []);
  });

  it("opens a label-addressed capsule at the offset issued in its pinned receipt action", async () => {
    const target = { kind: "pinned_source", workspace_id: "work", root_id: "capsule", source_version: "v2",
      content_digest: `sha256:${"a".repeat(64)}`, delivery_id: "page", label: "R01" };
    const prefix = "Opening hours: ", tail = "Friday.";
    const action = { kind: "open_at", root_id: target.root_id, byte_offset: prefix.length, target };
    const receipt = inspectTaskDeliveryReceipt({ task_delivery_receipt: { next_actions: [action] } });
    const page = { response_view: "passage", delivery_id: "page", items: [{ kind: "source_passage", rank: 1, label: "R01",
      open_at: prefix.length, fragments: [{ start_byte: 0, end_byte: prefix.length, text: prefix }] }] };
    const result = await executeReceiptReads({
      receipt, workspaceId: "work", priorQueries: [], priorResponses: [page], pointers: createPublicQaPointerAcquisition(),
      pointerBudget: 1, recallBridge: async () => { throw new Error("unexpected bridge"); },
      openPointer: async (args) => {
        if (args.delivery_id !== "page" || args.label !== "R01" || args.start_offset !== prefix.length) {
          throw Object.assign(new Error("capsule is bound to the issued slot"), { code: "NOT_FOUND" });
        }
        return { object_kind: "source_evidence", target: { ...target, kind: "source_evidence", root_kind: "evidence_capsule" },
          content: { content: tail } };
      }
    });
    expect(result.failures).toEqual([]);
    expect(result.pointerReads.map(({ args, response }) => [args, response])).toEqual([[
      { delivery_id: "page", label: "R01", start_offset: prefix.length, byte_budget: 24_576 },
      expect.objectContaining({ content: { content: tail } })
    ]]);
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
