import { describe, expect, it, vi } from "vitest";
import { issuePublicSpansForSlice } from "@do-soul/alaya-core";
import { AlayaError } from "@do-soul/alaya-protocol";
import { parseNavigationPlan } from "../../../runs/qa/qa-contract-compiler.js";
import { runPublicQaNavigation } from "../../../runs/qa/qa-public-navigator.js";
import {
  canonicalBridgeQuery, collectReceiptReads, createPublicQaPointerAcquisition, executeReceiptReads
} from "../../../runs/qa/qa-receipt-feedback.js";
import { extractReaderFinalAnswer } from "../../../runs/qa/qa-reader-ledger.js";
import { buildTaskEvidenceContractRequest } from "../../../runs/qa/qa-task-evidence-proposals.js";

const DIGEST = `sha256:${"a".repeat(64)}`;
const QUESTION = "Which studio fires kilns on Fridays?";

function passagePage(deliveryId: string, text: string, extra?: Record<string, unknown>) {
  return {
    response_view: "passage", delivery_id: deliveryId,
    items: [{
      kind: "source_passage", rank: 1, label: "R01", payload_available: true,
      fragments: [{
        start_byte: 0, end_byte: text.length, text,
        issued_spans: issuePublicSpansForSlice({
          workspaceId: "ws-thin", rootId: deliveryId, sourceVersion: "v1", contentDigest: DIGEST,
          startByte: 0, endByte: text.length, text
        })
      }]
    }],
    ...extra
  };
}

describe("qa thin real-wiring fixes", () => {
  it("runs up to two plan.bridgeQueries when discovery fails recoverably without a receipt", async () => {
    const queries: string[] = [];
    const nav = await runPublicQaNavigation({
      question: QUESTION, questionDate: "2023-06-20T00:00:00.000Z",
      chat: vi.fn(async (_sys, user) => {
        if (user.includes("Directory lines:")) {
          return JSON.stringify({
            objective_kind: "open_qa",
            bridge_queries: [QUESTION, "studio kiln", "pottery hours", "third extra"]
          });
        }
        return JSON.stringify({ observations: [] });
      }),
      runRecall: vi.fn(async (args) => {
        queries.push(String(args.query));
        const te = args.task_evidence as { observation_proposals?: unknown[] } | undefined;
        if (te !== undefined && args.max_results !== 20) {
          throw new AlayaError("RESOURCE_EXHAUSTED", "discovery exhausted");
        }
        if (args.query === "studio kiln") return passagePage("bridge-1", "User: Studio kiln is at North Hall.");
        if (args.query === "pottery hours") return passagePage("bridge-2", "User: Pottery hours are Friday nights.");
        return passagePage("init", "User: Elena visited a pottery studio.");
      }),
      runOpenPointer: vi.fn(async () => ({}))
    });
    expect(queries.filter((q) => q === "studio kiln")).toHaveLength(1);
    expect(queries.filter((q) => q === "pottery hours")).toHaveLength(1);
    expect(queries.filter((q) => q === "third extra")).toHaveLength(0);
    expect(nav.bridgeResponses.length).toBeGreaterThanOrEqual(2);
    expect(nav.distilledPassages.some((p) => p.content.includes("North Hall"))).toBe(true);
  });

  it("degrades empty-proposal RESOURCE_EXHAUSTED to a contract-only receipt instead of throwing", async () => {
    const teCalls: Array<{ max_delivery_bytes?: number; max_observation_steps?: number }> = [];
    const nav = await runPublicQaNavigation({
      question: QUESTION, questionDate: "2023-06-20T00:00:00.000Z",
      chat: vi.fn(async (system) => {
        if (system.includes("bridge_queries")) return "not-json";
        return JSON.stringify({ observations: [] });
      }),
      runRecall: vi.fn(async (args) => {
        const te = args.task_evidence as { max_delivery_bytes?: number; max_observation_steps?: number } | undefined;
        if (te !== undefined) {
          teCalls.push({ max_delivery_bytes: te.max_delivery_bytes, max_observation_steps: te.max_observation_steps });
          if (te.max_delivery_bytes !== undefined || (te.max_observation_steps ?? 0) > 0) {
            throw new AlayaError("RESOURCE_EXHAUSTED", "contract page too large");
          }
          return {
            response_view: "passage", delivery_id: "stripped", items: [],
            task_delivery_receipt: { semantic_status: "partial_with_bounds", scope_status: "open" }
          };
        }
        return passagePage("init", "User: Elena visited a pottery studio.");
      }),
      runOpenPointer: vi.fn(async () => ({}))
    });
    expect(teCalls.some((c) => c.max_delivery_bytes !== undefined)).toBe(true);
    expect(teCalls.some((c) => c.max_delivery_bytes === undefined && (c.max_observation_steps ?? 0) > 0)).toBe(true);
    expect(teCalls.some((c) => c.max_observation_steps === 0 && c.max_delivery_bytes === undefined)).toBe(true);
    expect((nav.finalRecall as { delivery_id?: string }).delivery_id).toBe("stripped");
    expect(nav.stats.proposalRecovery).toBe("contract_only");
  });

  it("retains Round-1 pages in distilledPassages, priorEvidenceRecalls, and merged member index", async () => {
    const round1Text = "User: Round-one studio address is 12 Clay Street.";
    const round2Text = "User: Round-two kiln fires Friday nights.";
    const nav = await runPublicQaNavigation({
      question: QUESTION, questionDate: "2023-06-20T00:00:00.000Z",
      chat: vi.fn(async (_sys, user) => {
        if (user.includes("Directory lines:")) return JSON.stringify({ objective_kind: "open_qa" });
        const slug = user.includes("[Receipt gaps]") ? "kiln-friday" : "clay-street";
        return JSON.stringify({
          observations: [{ ref: "C01", subject_match: "true", category_match: "true", entity_slug: slug }]
        });
      }),
      runRecall: vi.fn(async (args) => {
        const te = args.task_evidence as { observation_proposals?: unknown[] } | undefined;
        if (args.query === "North Hall") return passagePage("bridge", round2Text);
        if (args.max_results !== 20) return { items: [], delivery_id: "empty" };
        if (te?.observation_proposals?.length) {
          return passagePage("round-2", round2Text, {
            member_index: [{ label: "R02", line: "round-two member" }],
            task_delivery_receipt: { semantic_status: "certified_complete", scope_status: "exhausted_under_contract" }
          });
        }
        return passagePage("round-1", round1Text, {
          member_index: [{ label: "R01", line: "round-one member" }],
          task_delivery_receipt: {
            delivery_id: "round-1", semantic_status: "partial_with_bounds", scope_status: "open",
            unresolved_residuals: [{ kind: "missing_join_counterpart", goal_id: "venue", bound_value: "kiln" }],
            next_actions: [{ kind: "bridge_recall", bridge_tokens: ["North", "Hall"], query_hint: "North Hall" }]
          }
        });
      }),
      runOpenPointer: vi.fn(async () => ({}))
    });
    expect((nav.finalRecall as { delivery_id?: string }).delivery_id).toBe("round-2");
    expect(nav.priorEvidenceRecalls).toHaveLength(1);
    expect(nav.distilledPassages.some((p) => p.content.includes("12 Clay Street"))).toBe(true);
    expect(nav.distilledPassages.some((p) => p.content.includes("Friday nights"))).toBe(true);
    const priorPage = nav.priorEvidenceRecalls?.[0] as { member_index?: Array<{ line?: string }> };
    expect(priorPage.member_index?.some((e) => e.line === "round-one member")).toBe(true);
    expect((nav.finalRecall as { member_index?: Array<{ line?: string }> }).member_index?.some((e) => e.line === "round-two member")).toBe(true);
  });

  it("skips completed pointer reads across rounds while retrying failed ones", async () => {
    const openAt = {
      kind: "open_at" as const, root_id: "root-1", byte_offset: 10,
      target: { kind: "pinned_source" as const, workspace_id: "ws", root_id: "root-1", source_version: "v1", content_digest: DIGEST }
    };
    const receipt = {
      scopeExhaustedWithinBudget: false, rejectedProposals: [], recoverableObservationIds: [],
      droppedOrStaleObservationIds: [], unopenedDirectoryLabels: [], unresolvedResiduals: [],
      partialBindings: [], goalSatisfaction: [], nextActions: [openAt]
    };
    const pointers = createPublicQaPointerAcquisition();
    let opens = 0;
    const first = await executeReceiptReads({
      receipt, workspaceId: "ws", priorQueries: [], priorResponses: [], pointers, pointerBudget: 12,
      recallBridge: async () => ({}),
      openPointer: async () => {
        opens += 1;
        throw new AlayaError("RESOURCE_EXHAUSTED", "pointer budget");
      }
    });
    expect(first.failures).toHaveLength(1);
    expect(pointers.completedPointerCallKeys.size).toBe(0);
    expect(opens).toBe(1);
    const retry = await executeReceiptReads({
      receipt, workspaceId: "ws", priorQueries: [], priorResponses: [], pointers, pointerBudget: 12,
      recallBridge: async () => ({}),
      openPointer: async () => {
        opens += 1;
        return { object_kind: "source_evidence", target: { root_id: "root-1" } };
      }
    });
    expect(retry.pointerReads).toHaveLength(1);
    expect(opens).toBe(2);
    const skipped = await executeReceiptReads({
      receipt, workspaceId: "ws", priorQueries: [], priorResponses: [], pointers, pointerBudget: 12,
      recallBridge: async () => ({}),
      openPointer: async () => {
        opens += 1;
        return {};
      }
    });
    expect(skipped.pointerReads).toHaveLength(0);
    expect(opens).toBe(2);
  });

  it("canonicalizes bridge queries and records them only after success", async () => {
    expect(canonicalBridgeQuery("  Studio   Kiln ")).toBe("studio kiln");
    const reads = collectReceiptReads({
      actions: [
        { kind: "bridge_recall", query_hint: "studio kiln", bridge_tokens: ["studio", "kiln"] },
        { kind: "bridge_recall", query_hint: "Studio Kiln", bridge_tokens: ["Studio", "Kiln"] }
      ],
      priorQueries: ["Studio   Kiln"], openedSlotKeys: new Set()
    });
    expect(reads.filter((r) => r.kind === "bridge_recall")).toHaveLength(0);
    const pointers = createPublicQaPointerAcquisition();
    let bridges = 0;
    const failed = await executeReceiptReads({
      receipt: {
        scopeExhaustedWithinBudget: false, rejectedProposals: [], recoverableObservationIds: [],
        droppedOrStaleObservationIds: [], unopenedDirectoryLabels: [], unresolvedResiduals: [],
        partialBindings: [], goalSatisfaction: [],
        nextActions: [{ kind: "bridge_recall", query_hint: "pottery hours", bridge_tokens: ["pottery", "hours"] }]
      },
      workspaceId: "ws", priorQueries: [QUESTION], priorResponses: [], pointers, pointerBudget: 12,
      recallBridge: async () => {
        bridges += 1;
        throw new AlayaError("RESOURCE_EXHAUSTED", "bridge budget");
      },
      openPointer: async () => ({})
    });
    expect(failed.failures).toHaveLength(1);
    expect(pointers.completedBridgeQueries.size).toBe(0);
    await executeReceiptReads({
      receipt: {
        scopeExhaustedWithinBudget: false, rejectedProposals: [], recoverableObservationIds: [],
        droppedOrStaleObservationIds: [], unopenedDirectoryLabels: [], unresolvedResiduals: [],
        partialBindings: [], goalSatisfaction: [],
        nextActions: [{ kind: "bridge_recall", query_hint: "pottery hours", bridge_tokens: ["pottery", "hours"] }]
      },
      workspaceId: "ws", priorQueries: [QUESTION], priorResponses: [], pointers, pointerBudget: 12,
      recallBridge: async () => {
        bridges += 1;
        return passagePage("bridge", "User: Pottery hours are Friday.");
      },
      openPointer: async () => ({})
    });
    expect(bridges).toBe(2);
    expect([...pointers.completedBridgeQueries]).toEqual(["pottery hours"]);
  });

  it("caps 129+ char targetSubject at 128 and routes an invalid compiled contract to fallback", () => {
    const longSubject = `Caroline-${"x".repeat(200)}`;
    expect(longSubject.length).toBeGreaterThan(128);
    expect(() => buildTaskEvidenceContractRequest({
      objective: { kind: "open_qa" }, subjectRequirement: "attributed_match", targetSubject: longSubject
    })).toThrow();
    const plan = parseNavigationPlan(JSON.stringify({
      objective_kind: "open_qa", subject_requirement: "attributed_match", target_subject: longSubject
    }), QUESTION, new Set());
    expect(plan.status).toBe("ok");
    expect(plan.targetSubject?.length).toBe(128);
    expect(() => buildTaskEvidenceContractRequest(plan)).not.toThrow();

    const invalid = parseNavigationPlan(JSON.stringify({
      objective_kind: "at_least_k", threshold_k: "not-a-number",
      identity_sort: "holder_item_class", holders: ["only-one"],
      subject_requirement: "attributed_match",
      target_subject: { not: "a string" },
      premise_goals: [{ goal_id: "g1", join_vars: ["bad key"] }]
    }), QUESTION, new Set());
    expect(invalid.status === "fallback" || invalid.status === "ok").toBe(true);
    expect(() => buildTaskEvidenceContractRequest(invalid)).not.toThrow();
  });

  it("does not force abstention on capitalized non-person nouns when the reader reports supported", () => {
    expect(extractReaderFinalAnswer(JSON.stringify({
      reasoning: "The project is hosted on Amazon and uses Python in Paris.",
      premise_check: {
        queried_premise: "cloud provider", queried_person: "user",
        attested_holders: ["Amazon"], status: "supported"
      },
      must_abstain: false, final_answer: "Amazon"
    }), "When does Python training start in Paris?")).toBe("Amazon");
  });
});
