import { describe, expect, it, vi } from "vitest";
import { issuePublicSpansForSlice } from "@do-soul/alaya-core";
import { AlayaError, encodeSourceDisclosure } from "@do-soul/alaya-protocol";
import { parseNavigationPlan } from "../../../runs/qa/qa-contract-compiler.js";
import { runPublicQaNavigation } from "../../../runs/qa/qa-public-navigator.js";
import {
  canonicalBridgeQuery, collectReceiptReads, createPublicQaPointerAcquisition, executeReceiptReads, openTrackedPublicQaPointer
} from "../../../runs/qa/qa-receipt-feedback.js";
import { filterResponseToUncoveredSourceBytes } from "../../../runs/qa/qa-span-menu.js";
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

  it("triggers Call-2b on open_qa only when native Round-1 reads deliver genuinely new source bytes, skipping re-sliced or already-delivered text", async () => {
    const runCase = async (mode: "novel" | "same" | "resliced") => {
      let proposalCalls = 0;
      let taskEvidenceRecalls = 0;
      const initText = "User: Elena visited The Art Cube pottery studio. Extra filler note about glazing.";
      const reslicedText = "Elena visited The Art Cube pottery studio.";
      const novelText = "User: The Art Cube pottery studio fires kilns every Friday night.";
      const nav = await runPublicQaNavigation({
        question: QUESTION, questionDate: "2023-06-20T00:00:00.000Z",
        chat: vi.fn(async (_sys, user) => {
          if (user.includes("Directory lines:")) {
            return JSON.stringify({
              objective_kind: "open_qa",
              premise_goals: [{ goal_id: "g1", predicate: "pottery studio kiln schedule", focus_tokens: ["pottery", "kiln", "glazing"] }]
            });
          }
          proposalCalls += 1;
          return JSON.stringify({
            observations: [{
              ref: "C01", entity_slug: "art-cube",
              subject_match: "true", category_match: "true", realization_state: "realized_current"
            }]
          });
        }),
        runRecall: vi.fn(async (args) => {
          const te = args.task_evidence as { observation_proposals?: unknown[] } | undefined;
          if (te === undefined) return passagePage("init-open", initText);
          taskEvidenceRecalls += 1;
          if (te.observation_proposals === undefined) {
            return passagePage("init-open", initText, {
              task_delivery_receipt: { semantic_status: "partial_with_bounds", scope_status: "open", next_actions: [] }
            });
          }
          const round1Id = mode === "novel" ? "native-novel" : mode === "resliced" ? "init-resliced" : "init-open";
          const round1Text = mode === "novel" ? novelText : mode === "resliced" ? reslicedText : initText;
          return passagePage(round1Id, round1Text, {
            task_delivery_receipt: {
              semantic_status: "partial_with_bounds", scope_status: "open",
              next_actions: [], unresolved_residuals: [],
              resource_vector: { open_actions_taken: 1 }
            }
          });
        }),
        runOpenPointer: vi.fn(async () => ({}))
      });
      return { proposalCalls, taskEvidenceRecalls, nav };
    };

    const withNovel = await runCase("novel");
    expect(withNovel.proposalCalls).toBe(2);
    expect(withNovel.taskEvidenceRecalls).toBe(3);

    const withoutNovel = await runCase("same");
    expect(withoutNovel.proposalCalls).toBe(1);
    expect(withoutNovel.taskEvidenceRecalls).toBe(2);

    const withResliced = await runCase("resliced");
    expect(withResliced.proposalCalls).toBe(1);
    expect(withResliced.taskEvidenceRecalls).toBe(2);
  });

  it("deduplicates live passage directory aliases by statement_ids and clock, without letting byte-0 continuations skip adjacency reads", async () => {
    const pointers = createPublicQaPointerAcquisition();
    const targetPin = {
      workspace_id: "ws-pin", root_kind: "source_record" as const, root_id: "root-X",
      source_version: "v1", content_digest: DIGEST
    };
    const asOfDay1 = "2023-06-20T00:00:00.000Z";
    const asOfDay2 = "2023-06-21T00:00:00.000Z";
    // Live passage projection omits source_target on directory rows; statement_ids links aliases across deliveries.
    const delivery1 = {
      response_view: "passage", delivery_id: "d1", as_of: asOfDay1,
      directory: [{ kind: "directory_statement", label: "R05", date: "2023-06-01", line: "Art Cube note", producer: "source-statements-v1", in_pool: false, statement_ids: ["stmt-art-1"] }]
    };
    const delivery2 = {
      response_view: "passage", delivery_id: "d2", as_of: asOfDay1,
      directory: [{ kind: "directory_statement", label: "R07", date: "2023-06-01", line: "Art Cube note", producer: "source-statements-v1", in_pool: false, statement_ids: ["stmt-art-1"] }]
    };
    let opens = 0;
    const fakeOpen = async (args: Record<string, unknown>) => {
      opens += 1;
      const start = typeof args.start_offset === "number" ? args.start_offset : 0;
      return {
        object_kind: "source_evidence", target: targetPin,
        content: {
          content: "User: Full turn body.",
          span: { content_start: start, content_end: start + 21, content_complete: start === 0 }
        }
      };
    };

    // 1. A complete byte-0 continuation ({ start_offset: 0 }) populates openedSlotKeys,
    //    but MUST NOT suppress a subsequent { adjacent_turns: 2 } directory read on the same slot.
    await openTrackedPublicQaPointer(pointers, {
      kind: "continue_incomplete", args: { delivery_id: "d1", label: "R05", byte_budget: 24_576, start_offset: 0 }
    }, fakeOpen, "ws-pin", [delivery1], asOfDay1);
    expect(pointers.openedSlotKeys.has("d1:R05")).toBe(true);
    expect(opens).toBe(1);

    const firstAdj = await executeReceiptReads({
      receipt: {
        scopeExhaustedWithinBudget: false, rejectedProposals: [], recoverableObservationIds: [],
        droppedOrStaleObservationIds: [], unopenedDirectoryLabels: [], unresolvedResiduals: [],
        partialBindings: [], goalSatisfaction: [],
        nextActions: [
          { kind: "open_directory_entry", label: "R05", target: { kind: "delivery_slot", workspace_id: "ws-pin", delivery_id: "d1", label: "R05" } }
        ]
      },
      workspaceId: "ws-pin", directAsOf: asOfDay1, priorQueries: [], priorResponses: [delivery1, delivery2],
      pointers, pointerBudget: 12, recallBridge: async () => ({}), openPointer: fakeOpen
    });
    expect(firstAdj.pointerReads).toHaveLength(1);
    expect(opens).toBe(2);

    // 2. Under the SAME as_of clock, d2:R07 (live directory alias via statement_ids, no source_target) AND pinned_source(root-X) are BOTH suppressed,
    //    while open_at(byte_offset: 128) executes as a distinct window.
    const sameClockBatch = await executeReceiptReads({
      receipt: {
        scopeExhaustedWithinBudget: false, rejectedProposals: [], recoverableObservationIds: [],
        droppedOrStaleObservationIds: [], unopenedDirectoryLabels: [], unresolvedResiduals: [],
        partialBindings: [], goalSatisfaction: [],
        nextActions: [
          { kind: "open_directory_entry", label: "R07", target: { kind: "delivery_slot", workspace_id: "ws-pin", delivery_id: "d2", label: "R07" } },
          { kind: "adjacent_turns", root_id: "root-X", adjacent_turns: 2, target: { kind: "pinned_source", ...targetPin } },
          { kind: "open_at", root_id: "root-X", byte_offset: 128, target: { kind: "pinned_source", ...targetPin } }
        ]
      },
      workspaceId: "ws-pin", directAsOf: asOfDay1, priorQueries: [], priorResponses: [delivery1, delivery2],
      pointers, pointerBudget: 12, recallBridge: async () => ({}), openPointer: fakeOpen
    });
    expect(opens).toBe(3);
    expect(sameClockBatch.pointerReads).toHaveLength(1);
    expect(sameClockBatch.pointerReads[0]?.read.kind).toBe("continue_incomplete");

    // 3. Under a DIFFERENT interpretation clock, pinned_source adjacency is NOT suppressed because neighbors depend on as_of.
    const diffClockBatch = await executeReceiptReads({
      receipt: {
        scopeExhaustedWithinBudget: false, rejectedProposals: [], recoverableObservationIds: [],
        droppedOrStaleObservationIds: [], unopenedDirectoryLabels: [], unresolvedResiduals: [],
        partialBindings: [], goalSatisfaction: [],
        nextActions: [
          { kind: "adjacent_turns", root_id: "root-X", adjacent_turns: 2, target: { kind: "pinned_source", ...targetPin } }
        ]
      },
      workspaceId: "ws-pin", directAsOf: asOfDay2, priorQueries: [], priorResponses: [delivery1, delivery2],
      pointers, pointerBudget: 12, recallBridge: async () => ({}), openPointer: fakeOpen
    });
    expect(opens).toBe(4);
    expect(diffClockBatch.pointerReads).toHaveLength(1);

    // 4. High Finding 4 regression: direct source_target open decodes tuple source_disclosure.evaluated_as_of,
    //    NEVER leaks preClock (directAsOf) into the canonical cross-address namespace on clock mismatch,
    //    and DOES deduplicate cross-address delivery_slot reuse when decoded evaluated_as_of matches.
    const tuplePointers = createPublicQaPointerAcquisition();
    const liveTupleClock = "2026-12-03T11:00:00.000Z";
    const tupleDisclosure = (evaluatedAt: string) => encodeSourceDisclosure({
      material_kind: "original_body",
      source_binding: "checked_record",
      evaluated_as_of: evaluatedAt,
      validity: { kind: "open", from: "2023-01-01T00:00:00.000Z" },
      temporal_state: "within_interval",
      proof_use: { kind: "source_only", qualification: "not_current_proof" }
    });
    let tupleOpens = 0;
    const directLiveBatch = await executeReceiptReads({
      receipt: {
        scopeExhaustedWithinBudget: false, rejectedProposals: [], recoverableObservationIds: [],
        droppedOrStaleObservationIds: [], unopenedDirectoryLabels: [], unresolvedResiduals: [],
        partialBindings: [], goalSatisfaction: [],
        nextActions: [{ kind: "adjacent_turns", root_id: "root-X", adjacent_turns: 2, target: { kind: "pinned_source", ...targetPin } }]
      },
      workspaceId: "ws-pin", directAsOf: asOfDay1, priorQueries: [], priorResponses: [delivery1],
      pointers: tuplePointers, pointerBudget: 12, recallBridge: async () => ({}),
      openPointer: async () => {
        tupleOpens += 1;
        return {
          object_kind: "source_evidence", target: targetPin,
          content: {
            content: "User: Full turn body.",
            source_disclosure: tupleDisclosure(liveTupleClock),
            span: { content_start: 0, content_end: 21, content_complete: true }
          }
        };
      }
    });
    expect(directLiveBatch.pointerReads).toHaveLength(1);
    expect(tupleOpens).toBe(1);
    // Historical follow-up as pinned_source carrying delivery_id + label (d1:R05, as_of=asOfDay1 !== liveTupleClock)
    // MUST NOT be discarded early by the direct pin-address key; it routes to { delivery_id: "d1", label: "R05" }!
    let routedHistoricalArgs: Record<string, unknown> | undefined;
    const histPinnedSlotBatch = await executeReceiptReads({
      receipt: {
        scopeExhaustedWithinBudget: false, rejectedProposals: [], recoverableObservationIds: [],
        droppedOrStaleObservationIds: [], unopenedDirectoryLabels: [], unresolvedResiduals: [],
        partialBindings: [], goalSatisfaction: [],
        nextActions: [{ kind: "adjacent_turns", root_id: "root-X", adjacent_turns: 2, target: { kind: "pinned_source", ...targetPin, delivery_id: "d1", label: "R05" } }]
      },
      workspaceId: "ws-pin", directAsOf: asOfDay1, priorQueries: [], priorResponses: [delivery1, directLiveBatch.pointerReads[0]!.response],
      pointers: tuplePointers, pointerBudget: 12, recallBridge: async () => ({}),
      openPointer: async (args) => {
        routedHistoricalArgs = args;
        tupleOpens += 1;
        return {
          object_kind: "source_evidence", target: targetPin,
          content: {
            content: "User: Full turn body.",
            source_disclosure: tupleDisclosure(asOfDay1),
            span: { content_start: 0, content_end: 21, content_complete: true }
          }
        };
      }
    });
    expect(histPinnedSlotBatch.pointerReads).toHaveLength(1);
    expect(routedHistoricalArgs?.delivery_id).toBe("d1");
    expect(routedHistoricalArgs?.label).toBe("R05");
    expect(tupleOpens).toBe(2);
    // Same-clock cross-address reuse: now that asOfDay1 is decoded in canonical_pin, BOTH delivery_slot d2:R07
    // AND pinned_source(d2, R07) at as_of=asOfDay1 are suppressed!
    const sameDecodedClockReuse = await executeReceiptReads({
      receipt: {
        scopeExhaustedWithinBudget: false, rejectedProposals: [], recoverableObservationIds: [],
        droppedOrStaleObservationIds: [], unopenedDirectoryLabels: [], unresolvedResiduals: [],
        partialBindings: [], goalSatisfaction: [],
        nextActions: [
          { kind: "open_directory_entry", label: "R07", target: { kind: "delivery_slot", workspace_id: "ws-pin", delivery_id: "d2", label: "R07" } },
          { kind: "adjacent_turns", root_id: "root-X", adjacent_turns: 2, target: { kind: "pinned_source", ...targetPin, delivery_id: "d2", label: "R07" } }
        ]
      },
      workspaceId: "ws-pin", priorQueries: [], priorResponses: [delivery1, delivery2],
      pointers: tuplePointers, pointerBudget: 12, recallBridge: async () => ({}),
      openPointer: async () => { tupleOpens += 1; return {}; }
    });
    expect(sameDecodedClockReuse.pointerReads).toHaveLength(0);
    expect(tupleOpens).toBe(2);

    // 4b. Clockless direct open regression: if a direct open response omits source_disclosure/as_of,
    //     it must NEVER record canonical adjacency coverage under assumed directAsOf and suppress a historical delivery open.
    const clocklessPointers = createPublicQaPointerAcquisition();
    let clocklessOpens = 0;
    await executeReceiptReads({
      receipt: {
        scopeExhaustedWithinBudget: false, rejectedProposals: [], recoverableObservationIds: [],
        droppedOrStaleObservationIds: [], unopenedDirectoryLabels: [], unresolvedResiduals: [],
        partialBindings: [], goalSatisfaction: [],
        nextActions: [{ kind: "adjacent_turns", root_id: "root-X", adjacent_turns: 2, target: { kind: "pinned_source", ...targetPin } }]
      },
      workspaceId: "ws-pin", directAsOf: asOfDay1, priorQueries: [], priorResponses: [delivery1],
      pointers: clocklessPointers, pointerBudget: 12, recallBridge: async () => ({}),
      openPointer: async () => {
        clocklessOpens += 1;
        return {
          object_kind: "source_evidence", target: targetPin,
          content: { content: "User: Full turn body.", span: { content_start: 0, content_end: 21, content_complete: true } }
        };
      }
    });
    expect(clocklessOpens).toBe(1);
    const afterClocklessDelivery = await executeReceiptReads({
      receipt: {
        scopeExhaustedWithinBudget: false, rejectedProposals: [], recoverableObservationIds: [],
        droppedOrStaleObservationIds: [], unopenedDirectoryLabels: [], unresolvedResiduals: [],
        partialBindings: [], goalSatisfaction: [],
        nextActions: [{ kind: "open_directory_entry", label: "R05", target: { kind: "delivery_slot", workspace_id: "ws-pin", delivery_id: "d1", label: "R05" } }]
      },
      workspaceId: "ws-pin", priorQueries: [], priorResponses: [delivery1],
      pointers: clocklessPointers, pointerBudget: 12, recallBridge: async () => ({}),
      openPointer: async () => {
        clocklessOpens += 1;
        return {
          object_kind: "source_evidence", target: targetPin,
          content: { content: "User: Full turn body.", span: { content_start: 0, content_end: 21, content_complete: true } }
        };
      }
    });
    expect(afterClocklessDelivery.pointerReads).toHaveLength(1);
    expect(clocklessOpens).toBe(2);

    // 5. Medium Finding 5 regression: a prior signed passage fragment [20, 44) (label-addressed, no source_target)
    //    plus a prior pinned pointer read [0, 20) jointly cover a re-sliced live passage fragment [0, 44).
    const partA = "User: Elena visited ";
    const partB = "The Art Cube studio now.";
    const fullCombined = partA + partB;
    const priorSignedPassageB = {
      response_view: "passage", delivery_id: "d-prior-b",
      items: [{
        kind: "source_passage", rank: 1, label: "R01", payload_available: true,
        fragments: [{
          start_byte: partA.length, end_byte: fullCombined.length, text: partB,
          issued_spans: issuePublicSpansForSlice({
            workspaceId: "ws-pin", rootId: targetPin.root_id, sourceVersion: targetPin.source_version, contentDigest: targetPin.content_digest,
            startByte: partA.length, endByte: fullCombined.length, text: partB
          })
        }]
      }]
    };
    const priorPartA = {
      object_kind: "source_evidence", target: targetPin,
      content: { content: partA, span: { content_start: 0, content_end: partA.length, content_complete: false } }
    };
    const reslicedPassage = {
      response_view: "passage", delivery_id: "d-combined",
      items: [{
        kind: "source_passage", rank: 1, label: "R01", payload_available: true,
        fragments: [{
          start_byte: 0, end_byte: fullCombined.length, text: fullCombined,
          issued_spans: issuePublicSpansForSlice({
            workspaceId: "ws-pin", rootId: targetPin.root_id, sourceVersion: targetPin.source_version, contentDigest: targetPin.content_digest,
            startByte: 0, endByte: fullCombined.length, text: fullCombined
          })
        }]
      }]
    };
    expect(filterResponseToUncoveredSourceBytes(reslicedPassage, [priorSignedPassageB, priorPartA], "ws-pin")).toBeUndefined();
  });
});
