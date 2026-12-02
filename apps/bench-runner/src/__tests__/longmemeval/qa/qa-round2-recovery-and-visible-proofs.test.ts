import { describe, expect, it, vi } from "vitest";
import { issuePublicSpansForSlice } from "@do-soul/alaya-core";
import { AlayaError } from "@do-soul/alaya-protocol";
import { buildQaAnswerContextReceipt, selectReaderCalculationDisclosure } from "../../../runs/qa/qa-answer-context.js";
import { compactPostMapDistilledPassages, mergeTopAnchorsWithMapHits } from "../../../runs/qa/qa-navigator-pack.js";
import { runPublicQaNavigation } from "../../../runs/qa/qa-public-navigator.js";
import { inspectTaskDeliveryReceipt } from "../../../runs/qa/qa-receipt-feedback.js";
import { packDeliveredPassagesForReader } from "../../../runs/qa/qa-session-passage-pack.js";
import {
  collectVisibleIntervalsFromExposures, getCalculationProofBundle, readPublicCalculationDisclosure,
  verifyAndFilterCalculationForVisibleBytes
} from "../../../runs/qa/qa-visible-calculation.js";

describe("qa round-2 recovery and visible-proof verification", () => {
  it.each(["unissued", "failed", "empty", "delivered"])("grounds new handles only from the %s Round 2 read", async (outcome) => {
    const workspaceId = "round-two", digest = `sha256:${"1".repeat(64)}`;
    const firstText = "The venue calendar lists a firing date at Bluebell Studio.";
    const newText = "The kiln firing venue is North Hall.";
    const page = (delivery_id: string, text: string) => ({
      response_view: "passage", delivery_id,
      items: [{ kind: "source_passage", label: "R01", payload_available: true,
        fragments: [{ start_byte: 0, end_byte: text.length, text, issued_spans: issuePublicSpansForSlice({
          workspaceId, rootId: delivery_id, sourceVersion: "v1", contentDigest: digest, startByte: 0, endByte: text.length, text
        }) }] }]
    });
    const first = { ...page("first-task", firstText), task_delivery_receipt: {
      delivery_id: "first-task", semantic_status: "partial_with_bounds", scope_status: "open",
      unresolved_residuals: [{ kind: "missing_join_counterpart", goal_id: "venue", bound_value: "kiln" }],
      next_actions: outcome === "unissued" ? [] : [{ kind: "bridge_recall", bridge_tokens: ["North", "Hall"], query_hint: "North Hall" }]
    } };
    const second = page("grounded-after-read", newText);
    const groundingPrompts: string[] = [];
    const runRecall = vi.fn(async (args: Record<string, unknown>) => {
      if (args.query === "North Hall") {
        if (outcome === "failed") throw new AlayaError("RESOURCE_EXHAUSTED", "read budget exhausted");
        return outcome === "delivered" ? page("receipt-bridge", newText) : { items: [] };
      }
      if (args.max_results !== 20) return { items: [] };
      const task = args.task_evidence as { observation_proposals?: unknown[] };
      return task.observation_proposals?.length ? second : first;
    });
    const result = await runPublicQaNavigation({
      question: "Where is the kiln firing venue?", questionDate: "2023-07-01", workspaceId, runRecall,
      runOpenPointer: vi.fn(async () => ({})),
      chat: vi.fn(async (_system: string, user: string) => {
        if (user.includes("Directory lines:")) return JSON.stringify({ objective_kind: "open_qa" });
        groundingPrompts.push(user);
        return JSON.stringify({ observations: [{ ref: "C01", subject_match: "true", category_match: "true", entity_slug: "North Hall" }] });
      })
    });

    const groundedCalls = runRecall.mock.calls.filter(([args]) => args.max_results === 20);
    expect(groundedCalls).toHaveLength(outcome === "delivered" ? 2 : 1);
    expect(result.stats.round2PartialRecoveryCode).toBe(outcome === "failed" ? "RESOURCE_EXHAUSTED" : undefined);
    if (outcome === "delivered") {
      expect(groundingPrompts).toHaveLength(1);
      expect(groundingPrompts[0]).toContain(newText);
      expect(groundingPrompts[0]).not.toContain(firstText);
      expect(result.finalRecall).toBe(second);
    } else {
      expect(groundingPrompts).toEqual([]);
      expect(result.finalRecall).toBe(first);
      expect(result.distilledPassages.some(({ content }) => content.includes(firstText))).toBe(true);
    }
  });

  it("reserves space in mergeTopAnchorsWithMapHits for unquoted rank-10 receipt proof witnesses above 22,000 packed chars", async () => {
    const digest = `sha256:${"d".repeat(64)}`;
    const fillerBody = (idx: number) => `User: Routine filler entry #${idx} about daily chores and weather notes. ${"x".repeat(2_750)}`;
    const witnessText = "User: On May 4 I visited the Botanical Conservatory and sketched orchids.";
    const items = [
      ...Array.from({ length: 9 }, (_, i) => ({
        kind: "source_passage", rank: i + 1, label: `R${String(i + 1).padStart(2, "0")}`,
        source_time: { kind: "known", at: `2023-05-0${Math.min(9, i + 1)}T10:00:00.000Z` }, payload_available: true,
        fragments: [{ start_byte: 0, end_byte: Buffer.byteLength(fillerBody(i + 1), "utf8"), text: fillerBody(i + 1) }]
      })),
      {
        kind: "source_passage", rank: 10, label: "R10",
        source_time: { kind: "known", at: "2023-05-04T15:00:00.000Z" }, payload_available: true,
        fragments: [{
          start_byte: 0, end_byte: Buffer.byteLength(witnessText, "utf8"), text: witnessText,
          issued_spans: issuePublicSpansForSlice({
            workspaceId: "ws-nav-proof", rootId: "r-rank10-witness", sourceVersion: "v1", contentDigest: digest,
            startByte: 0, endByte: Buffer.byteLength(witnessText, "utf8"), text: witnessText
          })
        }]
      }
    ];
    const proofStart = Buffer.byteLength("User: On May 4 I visited the ", "utf8");
    const proofEnd = Buffer.byteLength("User: On May 4 I visited the Botanical Conservatory", "utf8");
    const receipt = {
      schema_version: 1,
      workspace_id: "ws-nav-proof",
      scope_status: "open",
      semantic_status: "partial_with_bounds",
      recoverable_observation_ids: ["prop-1"],
      recoverable_edge_ids: [],
      operand_pins: [{ observation_id: "prop-1", spans: [{ workspace_id: "ws-nav-proof", root_id: "r-rank10-witness", source_version: "v1", content_digest: digest, start_byte: proofStart, end_byte: proofEnd }] }],
      edge_pins: [],
      observed_count_bounds: { min: 1, max: 1, bound_status: "exact_chromatic" },
      evidence_synthesis: {
        confirmed_component_count: 1,
        has_any_non_disqualified_evidence: true,
        confirmed_components: [{
          component_id: "c1", canonical_key: "botanical-conservatory", qualification: "true", observation_ids: ["prop-1"],
          representative_quote: "Botanical Conservatory", speaker: "user", state_values: [], numeric_value: null, bindings: {}, measure: null,
          effective_iso: null, recorded_at: null, resolved_interval: null, superseded: false
        }]
      }
    };
    const nav = await runPublicQaNavigation({
      question: "Where did I sketch orchids?",
      questionDate: "2023-05-20T00:00:00.000Z",
      workspaceId: "ws-nav-proof",
      chat: vi.fn(async (_sys, user) => {
        if (user.includes("Directory lines:")) return JSON.stringify({ bridge_queries: [], directory_labels: [], objective_kind: "open_qa" });
        if (user.includes("Candidate spans:")) return JSON.stringify({ observations: [{ ref: "C01", actor: "User", entity_slug: "Botanical Conservatory", subject_match: "true", category_match: "true", realization_state: "realized_current" }] });
        return JSON.stringify({ hits: [{ handle: "B1", quote: "Routine filler entry #1" }] });
      }),
      runRecall: vi.fn(async (args) => args.task_evidence !== undefined
        ? { response_view: "passage", delivery_id: "del-task", items, task_delivery_receipt: receipt }
        : { response_view: "passage", delivery_id: "del-init", items }),
      runOpenPointer: vi.fn(async () => ({ object_kind: "source_evidence", target: { root_id: "r-fill-1", source_version: "v1", content_digest: digest }, content: { content: fillerBody(1), span: { content_start: 0, content_end: fillerBody(1).length, content_complete: true } } }))
    });
    expect(nav.mapInvoked).toBe(true);
    expect(nav.distilledPassages.some((p) => p.objectId === "del-task:R10" && p.sourceSegments?.some((segment) => segment.root_id === "r-rank10-witness"))).toBe(true);
    const readerCtx = buildQaAnswerContextReceipt(nav.distilledPassages, {
      calculation: selectReaderCalculationDisclosure(nav.finalRecall)
    });
    expect(readerCtx.calculationDisclosed).toBe(true);
    expect(readerCtx.context).toContain("[Public calculation]");
    expect(readerCtx.context).toContain("Botanical Conservatory");

    const packedRank10 = [
      ...Array.from({ length: 9 }, (_, i) => ({
        objectId: `f-${i + 1}`, content: fillerBody(i + 1), sourceRank: i + 1,
        sourceSegments: [{ workspace_id: "ws-nav-proof", root_id: `f-${i + 1}`, source_version: "v1", content_digest: digest, char_start: 0, char_end: fillerBody(i + 1).length, start_byte: 0, end_byte: Buffer.byteLength(fillerBody(i + 1), "utf8") }]
      })),
      {
        objectId: "r-rank10-witness", content: witnessText, sourceRank: 10,
        sourceSegments: [{ workspace_id: "ws-nav-proof", root_id: "r-rank10-witness", source_version: "v1", content_digest: digest, char_start: 0, char_end: witnessText.length, start_byte: 0, end_byte: Buffer.byteLength(witnessText, "utf8") }]
      }
    ];
    const proofPins = receipt.operand_pins[0]!.spans;
    const mergedRank10 = mergeTopAnchorsWithMapHits(packedRank10.slice(0, 8), packedRank10, [{ objectId: "f-1", quote: "Routine filler entry #1", candidate: packedRank10[0]! }], { recoverableProofPins: proofPins, workspaceId: "ws-nav-proof" });
    const compactedRank10 = compactPostMapDistilledPassages(mergedRank10, new Map(packedRank10.map((p) => [p.objectId, p.objectId === "r-rank10-witness" ? 0 as const : 2 as const])), [], 22_000, { recoverableProofPins: proofPins, workspaceId: "ws-nav-proof" });
    expect(compactedRank10.some((p) => p.objectId === "r-rank10-witness")).toBe(true);
    expect(buildQaAnswerContextReceipt(compactedRank10, { calculation: selectReaderCalculationDisclosure(nav.finalRecall) }).calculationDisclosed).toBe(true);
  });

  it("handles Round-2 per-action recoverable errors (VALIDATION/RESOURCE_EXHAUSTED) without misreporting retained_first_round before merged task_evidence recall", async () => {
    const digest = `sha256:${"c".repeat(64)}`;
    const makeRound1Receipt = () => ({
      delivery_id: "del-r1-task",
      semantic_status: "partial_with_bounds",
      scope_status: "open",
      unopened_directory_labels: [],
      dropped_or_stale_observation_ids: [],
      unresolved_residuals: [],
      next_actions: [
        { gap_id: "g-1", action_key: "a-1", task_revision: "t1", cited_observation_ids: ["prop-1"], disagreement: ["a", "b"], missing_distinction: "missing_bridge", legal_action: { kind: "bridge_recall", bridge_tokens: ["pottery"], query_hint: "pottery studio" }, evidence_weight: 0 },
        { gap_id: "g-2", action_key: "a-2", task_revision: "t1", cited_observation_ids: ["prop-1"], disagreement: ["a", "b"], missing_distinction: "missing_bridge", legal_action: { kind: "bridge_recall", bridge_tokens: ["kiln"], query_hint: "kiln schedule" }, evidence_weight: 0 }
      ]
    });
    const runNavWithRound2Fault = (faultMode: "partial_bridge" | "all_bridges" | "mixed_bridge_and_merged_fallback" | "abort" | "transport_ptr") => runPublicQaNavigation({
      question: "Which pottery kiln fires on Fridays?",
      questionDate: "2023-06-20T00:00:00.000Z",
      chat: vi.fn(async (_sys, user) => {
        if (user.includes("Directory lines:")) return JSON.stringify({ bridge_queries: [], directory_labels: [], objective_kind: "open_qa" });
        if (user.includes("Candidate spans:")) {
          return JSON.stringify({
            observations: [{ ref: "C01", actor: "Elena", entity_slug: user.includes("[Receipt gaps]") ? "Kiln Schedule" : "Pottery Studio", subject_match: "true", category_match: "true", realization_state: "realized_current" }]
          });
        }
        return JSON.stringify({ hits: [] });
      }),
      runRecall: vi.fn(async (args) => {
        const te = args.task_evidence as { observation_proposals?: unknown[] } | undefined;
        if (te !== undefined) {
          if ((te.observation_proposals?.length ?? 0) === 1) {
            const receipt = makeRound1Receipt();
            if (faultMode === "transport_ptr") {
              (receipt.next_actions as unknown[]).push({ gap_id: "g-3", action_key: "a-3", task_revision: "t1", cited_observation_ids: ["prop-1"], disagreement: ["a", "b"], missing_distinction: "unread_span", legal_action: { kind: "open_directory_entry", label: "R09", matched_tokens: ["kiln"], target: { kind: "delivery_slot", workspace_id: "ws", delivery_id: "del-r1-task", label: "R09" } }, evidence_weight: 0 });
            }
            return { response_view: "passage", delivery_id: "del-r1-task", items: [], task_delivery_receipt: receipt };
          }
          if (faultMode === "mixed_bridge_and_merged_fallback") throw new AlayaError("RESOURCE_EXHAUSTED", "merged recall budget");
          return { response_view: "passage", delivery_id: "del-r2-final", items: [], task_delivery_receipt: { semantic_status: "certified_complete", scope_status: "exhausted_under_contract" } };
        }
        if (args.query === "pottery") {
          if (faultMode === "abort") throw Object.assign(new Error("aborted"), { name: "AbortError" });
          if (faultMode === "partial_bridge" || faultMode === "all_bridges" || faultMode === "mixed_bridge_and_merged_fallback") throw new AlayaError("VALIDATION", "oversized issued spans");
        }
        if (args.query === "kiln") {
          if (faultMode === "all_bridges") throw new AlayaError("RESOURCE_EXHAUSTED", "rate limit");
          const kilnText = "User: Kiln schedule is Friday nights.";
          return {
            response_view: "passage", delivery_id: "del-bridge-kiln",
            items: [{ kind: "source_passage", rank: 1, label: "R02", payload_available: true, target: { kind: "source_evidence", root_kind: "source_record", root_id: "r-kiln", source_version: "v1", content_digest: digest }, fragments: [{ start_byte: 0, end_byte: kilnText.length, text: kilnText, issued_spans: [{ span_id: "sp_4444555566667777_S1", kind: "sentence", text: kilnText }] }] }]
          };
        }
        const initText = "User: Elena visited Pottery Studio.";
        return {
          response_view: "passage", delivery_id: "del-init",
          items: [{ kind: "source_passage", rank: 1, label: "R01", payload_available: true, target: { kind: "source_evidence", root_kind: "source_record", root_id: "r-init", source_version: "v1", content_digest: digest }, fragments: [{ start_byte: 0, end_byte: initText.length, text: initText, issued_spans: [{ span_id: "sp_1111222233334444_S1", kind: "sentence", text: initText }] }] }]
        };
      }),
      runOpenPointer: vi.fn(async (args) => {
        if (faultMode === "transport_ptr" && args.label === "R09") throw new Error("ECONNRESET");
        const initText = "User: Elena visited Pottery Studio.";
        return { object_kind: "source_evidence", target: { root_id: "r-init", source_version: "v1", content_digest: digest }, content: { content: initText, span: { content_start: 0, content_end: initText.length, content_complete: true } } };
      })
    });

    const partial = await runNavWithRound2Fault("partial_bridge");
    expect((partial.finalRecall as { delivery_id?: string }).delivery_id).toBe("del-r2-final");
    expect(partial.stats.retained_first_round).toBeUndefined();
    expect(partial.stats.proposalRecovery).not.toBe("retained_first_round");
    expect(partial.stats.round2PartialRecoveryCode).toBe("VALIDATION");

    const allFailed = await runNavWithRound2Fault("all_bridges");
    expect((allFailed.finalRecall as { delivery_id?: string }).delivery_id).toBe("del-r1-task");
    expect(allFailed.stats.retained_first_round).toBeUndefined();
    expect(allFailed.stats.proposalRecovery).not.toBe("retained_first_round");
    expect(allFailed.stats.round2PartialRecoveryCode).toBe("VALIDATION");

    const mixedFallback = await runNavWithRound2Fault("mixed_bridge_and_merged_fallback");
    expect((mixedFallback.finalRecall as { delivery_id?: string }).delivery_id).toBe("del-r1-task");
    expect(mixedFallback.stats.round2PartialRecoveryCode).toBe("VALIDATION");
    expect(mixedFallback.stats.proposalRecovery).toBe("retained_first_round");
    expect(mixedFallback.stats.proposalRecoveryCode).toBe("RESOURCE_EXHAUSTED");
    expect(mixedFallback.stats.retained_first_round).toBe(true);

    await expect(runNavWithRound2Fault("abort")).rejects.toThrow("aborted");
    await expect(runNavWithRound2Fault("transport_ptr")).rejects.toThrow("ECONNRESET");
  });

  it("suppresses [Public calculation] when calculation prefix pushes a tail witness past maxChars, while keeping it when clipping an unrelated tail distractor", () => {
    const digest = `sha256:${"a".repeat(64)}`;
    const distText = `User: ${"z".repeat(380)}`;
    const witText = "User: Visited Clay Studio.";
    const witStart = Buffer.byteLength("User: ", "utf8");
    const witEnd = Buffer.byteLength("User: Visited Clay Studio", "utf8");
    const distCand = {
      objectId: "r-dist", content: distText, sourceRank: 1,
      sourceSegments: [{ workspace_id: "ws-clip", root_id: "r-dist", source_version: "v1", content_digest: digest, char_start: 0, char_end: distText.length, start_byte: 0, end_byte: Buffer.byteLength(distText, "utf8") }]
    };
    const witCand = {
      objectId: "r-wit", content: witText, sourceRank: 2,
      sourceSegments: [{ workspace_id: "ws-clip", root_id: "r-wit", source_version: "v1", content_digest: digest, char_start: 0, char_end: witText.length, start_byte: 0, end_byte: Buffer.byteLength(witText, "utf8") }]
    };
    const calculation = selectReaderCalculationDisclosure({
      task_delivery_receipt: {
        schema_version: 1, workspace_id: "ws-clip", scope_status: "open", semantic_status: "partial_with_bounds",
        recoverable_observation_ids: ["obs-1"], recoverable_edge_ids: [],
        operand_pins: [{ observation_id: "obs-1", spans: [{ workspace_id: "ws-clip", root_id: "r-wit", source_version: "v1", content_digest: digest, start_byte: witStart, end_byte: witEnd }] }],
        edge_pins: [],
        observed_count_bounds: { min: 1, max: 1, bound_status: "exact_chromatic" },
        evidence_synthesis: {
          confirmed_component_count: 1, has_any_non_disqualified_evidence: true,
          confirmed_components: [{ component_id: "c1", canonical_key: "clay-studio", qualification: "true", observation_ids: ["obs-1"], representative_quote: "Visited Clay Studio", speaker: "user", state_values: [], numeric_value: null, bindings: {}, measure: null, effective_iso: null, recorded_at: null, resolved_interval: null, superseded: false }]
        }
      }
    });

    const tailWitnessClipped = buildQaAnswerContextReceipt([distCand, witCand], { calculation, maxChars: 600 });
    expect(tailWitnessClipped.calculationDisclosed).toBe(false);
    expect(tailWitnessClipped.context).not.toContain("[Public calculation]");
    expect(tailWitnessClipped.context).toContain(witText);

    const tailDistractorClipped = buildQaAnswerContextReceipt([{ ...witCand, sourceRank: 1 }, { ...distCand, sourceRank: 2 }], { calculation, maxChars: 600 });
    expect(tailDistractorClipped.calculationDisclosed).toBe(true);
    expect(tailDistractorClipped.context).toContain("[Public calculation]");
    expect(tailDistractorClipped.clipped).toBe(true);
  });

  it("verifies CJK and 4-byte emoji UTF-8 byte spans, avoids surrogate splits, rejects version/digest mismatches, and never substitutes pinnedExcerpts", () => {
    const digestA = `sha256:${"a".repeat(64)}`, digestB = `sha256:${"b".repeat(64)}`;
    const text = "User: 在景德镇陶艺展买了🎨🏺陶瓷杯。";
    const spanStart = Buffer.byteLength("User: 在景德镇陶艺展买了", "utf8");
    const spanEnd = Buffer.byteLength("User: 在景德镇陶艺展买了🎨🏺陶瓷杯", "utf8");
    const makeCand = (source_version: string, content_digest: string) => ({
      objectId: "r-cjk", content: text, sourceRank: 1,
      sourceSegments: [{ workspace_id: "ws-utf8", root_id: "r-cjk", source_version, content_digest, char_start: 0, char_end: text.length, start_byte: 0, end_byte: Buffer.byteLength(text, "utf8") }]
    });
    const calculation = selectReaderCalculationDisclosure({
      task_delivery_receipt: {
        schema_version: 1, workspace_id: "ws-utf8", scope_status: "open", semantic_status: "partial_with_bounds",
        recoverable_observation_ids: ["obs-cjk"], recoverable_edge_ids: [],
        operand_pins: [{ observation_id: "obs-cjk", spans: [{ workspace_id: "ws-utf8", root_id: "r-cjk", source_version: "v1", content_digest: digestA, start_byte: spanStart, end_byte: spanEnd }] }],
        edge_pins: [],
        observed_count_bounds: { min: 1, max: 1, bound_status: "exact_chromatic" },
        evidence_synthesis: {
          confirmed_component_count: 1, has_any_non_disqualified_evidence: true,
          confirmed_components: [{ component_id: "c1", canonical_key: "ceramic-cup", qualification: "true", observation_ids: ["obs-cjk"], representative_quote: "🎨🏺陶瓷杯", speaker: "user", state_values: [], numeric_value: null, bindings: {}, measure: null, effective_iso: null, recorded_at: null, resolved_interval: null, superseded: false }]
        }
      }
    });

    const unclipped = buildQaAnswerContextReceipt([makeCand("v1", digestA)], { calculation });
    expect(unclipped.calculationDisclosed).toBe(true);
    const contentOffset = unclipped.context.indexOf(text);
    expect(contentOffset).toBeGreaterThan(0);

    const clippedMidEmoji = buildQaAnswerContextReceipt([makeCand("v1", digestA)], { calculation, maxChars: contentOffset + 18 });
    expect(clippedMidEmoji.calculationDisclosed).toBe(false);
    expect(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/u.test(clippedMidEmoji.context)).toBe(false);

    const clipped1Char = buildQaAnswerContextReceipt([makeCand("v1", digestA)], { calculation, maxChars: contentOffset + 21 });
    expect(clipped1Char.calculationDisclosed).toBe(false);

    const wrongVersion = buildQaAnswerContextReceipt([makeCand("v2", digestA)], {
      calculation, pinnedExcerpts: ['[Memory 1 | speaker=User]: "🎨🏺陶瓷杯"']
    });
    expect(wrongVersion.calculationDisclosed).toBe(false);
    const wrongDigest = buildQaAnswerContextReceipt([makeCand("v1", digestB)], {
      calculation, pinnedExcerpts: ['[Memory 1 | speaker=User]: "🎨🏺陶瓷杯"']
    });
    expect(wrongDigest.calculationDisclosed).toBe(false);
  });

  it("suppresses observed_count_bounds and extensive_sums when edge_pins bridgeSpan is dropped even if both observation operands are visible", () => {
    const digest = `sha256:${"e".repeat(64)}`;
    const t1 = "User: Bought a mug for $20.", t2 = "User: Bought a vase for $30.", t3 = "User: Mug and vase were separate orders.";
    const makeC = (id: string, text: string, rank: number) => ({
      objectId: id, content: text, sourceRank: rank,
      sourceSegments: [{ workspace_id: "ws-edge", root_id: id, source_version: "v1", content_digest: digest, char_start: 0, char_end: text.length, start_byte: 0, end_byte: Buffer.byteLength(text, "utf8") }]
    });
    const calculation = selectReaderCalculationDisclosure({
      task_delivery_receipt: {
        schema_version: 1, workspace_id: "ws-edge", scope_status: "open", semantic_status: "partial_with_bounds",
        recoverable_observation_ids: ["obs-1", "obs-2"], recoverable_edge_ids: ["diff-1-2"],
        operand_pins: [
          { observation_id: "obs-1", spans: [{ workspace_id: "ws-edge", root_id: "r1", source_version: "v1", content_digest: digest, start_byte: 0, end_byte: Buffer.byteLength(t1, "utf8") }] },
          { observation_id: "obs-2", spans: [{ workspace_id: "ws-edge", root_id: "r2", source_version: "v1", content_digest: digest, start_byte: 0, end_byte: Buffer.byteLength(t2, "utf8") }] }
        ],
        edge_pins: [{ edge_id: "diff-1-2", spans: [{ workspace_id: "ws-edge", root_id: "r3", source_version: "v1", content_digest: digest, start_byte: 0, end_byte: Buffer.byteLength(t3, "utf8") }] }],
        observed_count_bounds: { min: 2, max: 2, bound_status: "exact_chromatic" },
        evidence_synthesis: {
          confirmed_component_count: 2, has_any_non_disqualified_evidence: true,
          confirmed_components: [
            { component_id: "c1", canonical_key: "mug", qualification: "true", observation_ids: ["obs-1"], representative_quote: t1, speaker: "user", state_values: [], numeric_value: 20, bindings: {}, measure: { value: 20, unit: "USD", kind: "extensive" }, effective_iso: null, recorded_at: null, resolved_interval: null, superseded: false },
            { component_id: "c2", canonical_key: "vase", qualification: "true", observation_ids: ["obs-2"], representative_quote: t2, speaker: "user", state_values: [], numeric_value: 30, bindings: {}, measure: { value: 30, unit: "USD", kind: "extensive" }, effective_iso: null, recorded_at: null, resolved_interval: null, superseded: false }
          ],
          extensive_sums: [{ unit: "USD", total: 50, lower_bound: 50, upper_bound: 50, terms: [{ component_id: "c1", canonical_key: "mug", value: 20 }, { component_id: "c2", canonical_key: "vase", value: 30 }], distinctness: "delta_certified", certified_complete: true }]
        }
      }
    });

    const missingBridge = buildQaAnswerContextReceipt([makeC("r1", t1, 1), makeC("r2", t2, 2)], { calculation });
    expect(missingBridge.calculationDisclosed).toBe(false);
    expect(missingBridge.context).not.toContain("observed_count_bounds");
    expect(missingBridge.context).not.toContain("extensive_sums");

    const withBridge = buildQaAnswerContextReceipt([makeC("r1", t1, 1), makeC("r2", t2, 2), makeC("r3", t3, 3)], { calculation });
    expect(withBridge.calculationDisclosed).toBe(true);
    expect(withBridge.context).toContain("observed_count_bounds.min=2");
    expect(withBridge.context).toContain("evidence_synthesis.extensive_sums:");
  });

  it("keeps physically disjoint duplicate-text passages during deduplication without crediting unrendered byte offsets", () => {
    const digest = `sha256:${"a".repeat(64)}`;
    const firstText = "User: I ran 5 miles from home to the park";
    const secondText = "User: I ran 5 miles from home to the park\nAssistant: Great job!";
    const slice = (text: string, start_byte: number) => {
      const end_byte = start_byte + Buffer.byteLength(text, "utf8");
      return { start_byte, end_byte, text, issued_spans: issuePublicSpansForSlice({
        workspaceId: "ws-dup", rootId: "r-dup", sourceVersion: "v1", contentDigest: digest, startByte: start_byte, endByte: end_byte, text
      }) };
    };
    const packed = packDeliveredPassagesForReader({
      workspaceId: "ws-dup",
      recoverableOperandPins: [{ workspace_id: "ws-dup", root_id: "r-dup", source_version: "v1", content_digest: digest, start_byte: 0, end_byte: 300 }],
      finalRecall: {
        response_view: "passage",
        delivery_id: "del-dup",
        items: [
          {
            kind: "source_passage", rank: 1, label: "R01", payload_available: true,
            fragments: [slice(firstText, 0)]
          },
          {
            kind: "source_passage", rank: 2, label: "R02", payload_available: true,
            fragments: [slice(secondText, 200)]
          }
        ]
      }
    });

    expect(packed.passages).toHaveLength(2);
    const secondOnly = packed.passages.filter((p) => p.sourceSegments?.some((s) => s.start_byte === 200));
    expect(secondOnly).toHaveLength(1);
    const visible = collectVisibleIntervalsFromExposures(secondOnly, [{ includedContentChars: secondOnly[0]!.content.length }]);
    expect(visible).toEqual([{
      workspace_id: "ws-dup", root_id: "r-dup", source_version: "v1", content_digest: digest,
      start_byte: 200, end_byte: 200 + Buffer.byteLength(secondText, "utf8")
    }]);
  });

  it("downgrades closed-scope calculations when scope_inventory_pins full byte range is not visible, and keeps closed scope intact when covered", () => {
    const digest = `sha256:${"b".repeat(64)}`;
    const rawReceipt = {
      schema_version: 1,
      workspace_id: "ws-1",
      scope_status: "exhausted_under_contract",
      semantic_status: "certified_complete",
      selected_roots: ["r1"],
      recoverable_observation_ids: [],
      recoverable_edge_ids: [],
      operand_pins: [],
      edge_pins: [],
      scope_inventory_pins: [{ workspace_id: "ws-1", root_id: "r1", source_version: "v1", content_digest: digest, byte_length: 300 }],
      task_answer_bounds: { min: 1, max: 1, singleton_answer: 1 }
    };
    const parsedFeedback = inspectTaskDeliveryReceipt({ task_delivery_receipt: rawReceipt });
    expect(parsedFeedback.recoverableProofPins).toEqual([
      { workspace_id: "ws-1", root_id: "r1", source_version: "v1", content_digest: digest, start_byte: 0, end_byte: 300 }
    ]);

    const calc = readPublicCalculationDisclosure(rawReceipt)!;
    const bundle = getCalculationProofBundle(calc)!;
    const shortContent = "x".repeat(120);
    const shortCand = {
      objectId: "r1",
      content: shortContent,
      sourceRank: 1,
      sourceSegments: [{ workspace_id: "ws-1", root_id: "r1", source_version: "v1", content_digest: digest, char_start: 0, char_end: 120, start_byte: 0, end_byte: 120 }]
    };

    const downgraded = verifyAndFilterCalculationForVisibleBytes(
      calc, bundle, collectVisibleIntervalsFromExposures([shortCand], [{ includedContentChars: shortCand.content.length }])
    );
    expect(downgraded).toMatchObject({
      scope_status: "open",
      semantic_status: "partial_with_bounds",
      task_answer_bounds: { min: 1, max: "unbounded" }
    });
    expect(downgraded?.task_answer_bounds).toEqual({ min: 1, max: "unbounded" });
    const downgradedCtx = buildQaAnswerContextReceipt([shortCand], { calculation: selectReaderCalculationDisclosure({ task_delivery_receipt: rawReceipt }) });
    expect(downgradedCtx.calculationDisclosed).toBe(true);
    expect(downgradedCtx.context).toContain("scope_status=open");
    expect(downgradedCtx.context).toContain("semantic_status=partial_with_bounds");
    expect(downgradedCtx.context).not.toContain("singleton_answer");

    const fullContent = "y".repeat(300);
    const fullCand = {
      objectId: "r1",
      content: fullContent,
      sourceRank: 1,
      sourceSegments: [{ workspace_id: "ws-1", root_id: "r1", source_version: "v1", content_digest: digest, char_start: 0, char_end: 300, start_byte: 0, end_byte: 300 }]
    };
    const intact = verifyAndFilterCalculationForVisibleBytes(
      calc, bundle, collectVisibleIntervalsFromExposures([fullCand], [{ includedContentChars: fullCand.content.length }])
    );
    expect(intact).toMatchObject({
      scope_status: "exhausted_under_contract",
      semantic_status: "certified_complete",
      task_answer_bounds: { min: 1, max: 1, singleton_answer: 1 }
    });
    const intactCtx = buildQaAnswerContextReceipt([fullCand], { calculation: selectReaderCalculationDisclosure({ task_delivery_receipt: rawReceipt }) });
    expect(intactCtx.calculationDisclosed).toBe(true);
    expect(intactCtx.context).toContain("scope_status=exhausted_under_contract");
    expect(intactCtx.context).toContain("task_answer_bounds.singleton_answer=1");
  });
});
