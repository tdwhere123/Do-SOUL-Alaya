import { describe, expect, it, vi } from "vitest";
import { TaskDeliveryReceiptSchema } from "@do-soul/alaya-protocol";
import {
  admitGroundedObservations, bindCallerTaskEvidence, issueHostSpanCatalog, reduceTaskEvidence
} from "@do-soul/alaya-core";
import { buildQaAnswerContextReceipt } from "../../../runs/qa/qa-answer-context.js";
import { adaptCoordinatesForQuery, runPublicQaNavigation } from "../../../runs/qa/qa-public-navigator.js";
import { COORDINATE_PLANNER_SYSTEM, planPublicRecallNavigation } from "../../../runs/qa/qa-contract-compiler.js";
import { normalizePremiseVarKey } from "../../../runs/qa/qa-proposal-grounding.js";
import {
  collectReceiptReads, inspectTaskDeliveryReceipt
} from "../../../runs/qa/qa-receipt-feedback.js";
import { collectCandidateSpanMenu, collectUnopenedDirectoryMenu, surfaceTokenSet } from "../../../runs/qa/qa-span-menu.js";
import {
  buildTaskEvidenceProposals, mergeTaskEvidenceRequests, normalizeCanonicalEntitySlug
} from "../../../runs/qa/qa-task-evidence-proposals.js";

describe("qa-public-navigator", () => {
  it("preserves valid ISO question_time_intervals outside initialRecall dates (while rejecting invalid calendar dates) and fast-paths <=54 packed passages without redundant Map calls", async () => {
    const makeItem = (idx: number, text: string) => ({
      kind: "source_passage",
      rank: idx,
      label: `R${String(idx).padStart(2, "0")}`,
      source_time: { kind: "known", at: "2023-05-22T10:00:00.000Z" },
      payload_available: true,
      fragments: [{ start_byte: 0, end_byte: text.length, text, issued_spans: [] }],
      coverage: { covered_intervals: [{ start_byte: 0, end_byte: text.length }], retained_extent: "body", more_before: false, more_after: false, next_offset: null, original_fidelity: "original_body" }
    });
    const recallPage = {
      response_view: "passage",
      passage_version: 1,
      passage_kind: "page",
      delivery_id: "del-many",
      total_count: 12,
      items: Array.from({ length: 12 }, (_, i) =>
        makeItem(i + 1, i === 11 ? "User: Started a Wednesday yoga class after work." : `User: Unrelated filler note number ${i + 1} with enough length to stand alone.`)
      )
    };
    const recallCalls: Record<string, unknown>[] = [];
    const runRecall = vi.fn(async (args: Record<string, unknown>) => {
      recallCalls.push(args);
      return recallPage;
    });
    const chat = vi.fn(async (system: string) => {
      if (system.includes("bridge_queries")) {
        return JSON.stringify({
          question_time_intervals: [
            { start: "2023-02-01", end: "2023-03-31" },
            { start: "2020-01-01", end: "2020-03-31" },
            { start: "2023-02-30", end: "2023-03-01" }
          ],
          evidence_conditions: [],
          bridge_queries: [],
          directory_labels: [],
          objective_kind: "exact_count",
          identity_sort: "weekday_slot"
        });
      }
      return JSON.stringify({ observations: [] });
    });

    const nav = await runPublicQaNavigation({
      question: "How many days a week do I attend fitness classes?",
      questionDate: "2023-05-30T00:00:00.000Z",
      chat,
      runRecall,
      runOpenPointer: vi.fn(async () => ({}))
    });

    const coordRecalls = recallCalls.filter((c) => c.query_coordinates !== undefined);
    expect(coordRecalls).toHaveLength(2);
    expect(coordRecalls[0]?.query_coordinates).toEqual({ question_time: { intervals: [{ start: "2023-02-01", end: "2023-03-31" }] } });
    expect(nav.taskEvidence.contract.temporal_requirement).toEqual({ kind: "any" });
    expect(recallCalls.filter((c) => c.task_evidence === undefined).every((c) => c.response_view === "passage")).toBe(true);
    expect(recallCalls.some((c) => c.response_view === "passage" && (c.task_evidence as { max_observation_steps?: number } | undefined)?.max_observation_steps === 9)).toBe(true);
    expect(nav.distilledPassages.length).toBeGreaterThanOrEqual(9);
    expect(nav.distilledPassages.length).toBeLessThanOrEqual(12);
    expect(nav.distilledPassages.some((p) => p.content.includes("Wednesday yoga class"))).toBe(true);
  });
  it("collects issued_spans from response_view=full results[] wire envelopes without items and emits observation_proposals", async () => {
    const digestA = `sha256:${"a".repeat(64)}`;
    const turnText = "User: Submitted draft article on estuary acoustics yesterday.";
    const longPreview = `${turnText} ${"Background telemetry log. ".repeat(40)}`;
    let call2Prompt = "";
    const chat = vi.fn(async (_sys: string, user: string) => {
      if (user.includes("Directory lines:")) {
        return JSON.stringify({ question_time_intervals: [], bridge_queries: [], directory_labels: [], objective_kind: "open_qa" });
      }
      call2Prompt = user;
      const ref = /^\[(C\d+)(?:\s*\|[^\]]*)?\]/mu.exec(user)?.[1] ?? "C01";
      return JSON.stringify({
        directory_refs: [], followup_queries: [],
        observations: [{ ref, subject_match: "true", category_match: "true", realization_state: "realized_current", entity_slug: "estuary" }]
      });
    });
    const runRecall = vi.fn(async () => ({
      response_view: "full",
      delivery_id: "del-full-results",
      index: { entries: [{ label: "R01" }] },
      results: [{
        target: {
          kind: "source_evidence", root_kind: "source_record", root_id: "sha256:full-turn-1",
          source_version: "v1", content_digest: digestA,
          span: { content_start: 0, content_end: longPreview.length, content_complete: true }
        },
        content_preview: longPreview,
        payload_available: true,
        issued_spans: [{ span_id: "sp_4444555566667777_S1", kind: "sentence", text: turnText }]
      }]
    }));
    const runOpenPointer = vi.fn(async () => {
      throw new Error("pointer open not needed when full wire row is already available");
    });
    const nav = await runPublicQaNavigation({
      question: "What draft article did I submit about estuary acoustics?",
      questionDate: "2023-06-12T00:00:00.000Z", chat, runRecall, runOpenPointer
    });
    expect(call2Prompt).toMatch(/\[C01(?:\s*\|[^\]]*)?\]/u);
    expect(call2Prompt).toContain("estuary acoustics");
    expect(nav.taskEvidence.observation_proposals).toHaveLength(1);
    expect(nav.taskEvidence.observation_proposals?.[0]?.mention_span_id).toBe("sp_4444555566667777_S1");
    expect(runOpenPointer).not.toHaveBeenCalled();
  });
  it("retains <=2 numeric/date sibling spans per hit slice with recordedAt/speaker and scales menu to 32 entries", () => {
    const digest = `sha256:${"f".repeat(64)}`;
    const sliceSpans = [
      { span_id: "sp_1111222233334444_S1", kind: "sentence", text: "User: Caroline: My adoption paperwork moved forward." },
      { span_id: "sp_1111222233334444_S2", kind: "sentence", text: "The agency interview is scheduled for February 1st." },
      { span_id: "sp_1111222233334444_S3", kind: "sentence", text: "Total processing fee was $450." },
      { span_id: "sp_1111222233334444_S4", kind: "sentence", text: "Third numeric note 999 should cap at 2 siblings." },
      { span_id: "sp_1111222233334444_S5", kind: "sentence", text: "Unrelated text without digits or focus tokens." }
    ];
    const extraItems = Array.from({ length: 32 }, (_, idx) => ({
      kind: "source_passage", rank: idx + 2, label: `R${String(idx + 2).padStart(2, "0")}`,
      source_time: { kind: "known", at: "2023-05-12T08:00:00.000Z" }, payload_available: true,
      fragments: [{
        start_byte: 0, end_byte: 40, text: `User: Adoption update item ${idx + 2}`,
        issued_spans: [{ span_id: `sp_${String(idx + 2).padStart(16, "0")}_S1`, kind: "sentence", text: `User: Adoption update item ${idx + 2}` }]
      }]
    }));
    const recall = {
      delivery_id: "del-sib",
      items: [
        {
          kind: "source_passage", rank: 1, label: "R01",
          source_time: { kind: "known", at: "2023-01-20T14:30:00.000Z" }, payload_available: true,
          target: { kind: "source_evidence", root_kind: "dialogue_turn", root_id: "sha256:sib-1", source_version: "v1", content_digest: digest },
          fragments: [{ start_byte: 0, end_byte: 180, text: sliceSpans.map((s) => s.text).join(" "), issued_spans: sliceSpans }]
        },
        ...extraItems
      ]
    };
    const menu = collectCandidateSpanMenu([recall], [], surfaceTokenSet("adoption paperwork"));
    expect(menu).toHaveLength(32);
    expect(menu.some((m) => m.text.includes("February 1st") && m.recordedAt === "2023-01-20T14:30:00.000Z" && m.speaker === "Caroline")).toBe(true);
    expect(menu.some((m) => m.text.includes("$450"))).toBe(true);
    expect(menu.some((m) => m.text.includes("Third numeric note 999"))).toBe(false);
    expect(menu.some((m) => m.text.includes("Unrelated text without digits"))).toBe(false);
  });
  it("supports multi-operand same-span proposals, time_quote/value_quote gating, and questionDate stripping", async () => {
    const spanText = "User: Caroline: Adopted two dogs named Bailey and Oliver on February 1st for $300.";
    const menu = [{
      ref: "C01", spanId: "sp_1111222233334444_S1", startByte: 0, endByte: spanText.length,
      deliveryId: "del-1", label: "R01", text: spanText, recordedAt: "2023-02-01T09:15:00.000Z", speaker: "Caroline"
    }, {
      ref: "C02", spanId: "sp_2222333344445555_S1", startByte: 0, endByte: 42,
      deliveryId: "del-1", label: "R02", text: "User: Attends yoga on Tuesday and Thursday.", recordedAt: "2023-03-01T10:00:00.000Z", speaker: "User"
    }];
    let call2User = "";
    const built = await buildTaskEvidenceProposals({
      question: "What pets did Caroline adopt and what days is yoga?",
      questionDate: "2023-12-01",
      objective: { kind: "enumerate" },
      identitySort: { kind: "entity" },
      premiseGoals: [{ goal_id: "g1", join_vars: ["referent"] }, { goal_id: "g2", join_vars: ["referent"] }],
      premiseDescriptions: ["adopted dog", "paid fee"],
      menu,
      chat: async (_sys, user) => {
        call2User = user;
        return JSON.stringify({
          observations: [
            { ref: "C01", subject_match: "true", category_match: "true", entity_slug: "bailey", bindings: { referent: "bailey" }, effective_date: "2023-02-01", time_quote: "February 1st", measure: { value: 300, unit: "USD", kind: "extensive" }, value_quote: "$300", goal_ids: ["g1", "g2"] },
            { ref: "C01", subject_match: "true", category_match: "true", entity_slug: "oliver", effective_date: "2023-12-01", time_quote: "not in span", measure: { value: 999, unit: "USD", kind: "extensive" }, value_quote: "300" },
            { ref: "C01", subject_match: "true", category_match: "true", entity_slug: "partial_split", measure: { value: 30, unit: "USD", kind: "extensive" }, value_quote: "30" },
            { ref: "C01", subject_match: "true", category_match: "true", entity_slug: "no_measure", value_quote: "adopted" }
          ]
        });
      }
    });
    expect(call2User).toContain("recorded=2023-02-01T09:15:00.000Z (2023-02-01 Wed) | speaker=Caroline");
    expect(call2User).toContain("[Premise goals]\ng1: adopted dog | join_vars=[referent]\ng2: paid fee | join_vars=[referent]");
    const props = built.request.observation_proposals ?? [];
    expect(props).toHaveLength(4);
    expect(props[0]).toMatchObject({
      observation_id: "prop-1", canonical_key: "bailey", value_quote: "$300",
      measure: { value: 300, unit: "USD", kind: "extensive" },
      temporal_reading: { kind: "interval", start_iso: "2023-02-01T00:00:00.000Z", end_iso: "2023-02-01T23:59:59.999Z", time_span_id: "sp_1111222233334444_S1", caller_time_quote: "February 1st" },
      goal_ids: ["g1", "g2"],
      bindings: { referent: "bailey" }
    });
    expect(props[0]?.effective_at_iso).toBeUndefined();
    // Hallucinated questionDate (2023-12-01 != recordedAt 2023-02-01), ungrounded measure (999 not in span), split-token 30 in 300, and value_quote on unmeasured observation are stripped
    expect(props[1]?.canonical_key).toBe("oliver");
    expect(props[1]?.effective_at_iso).toBeUndefined();
    expect(props[1]?.temporal_reading).toEqual({ kind: "undated" });
    expect(props[1]?.measure).toBeUndefined();
    expect(props[1]?.value_quote).toBeUndefined();
    expect(props[2]?.canonical_key).toBe("partial_split");
    expect(props[2]?.measure).toBeUndefined();
    expect(props[2]?.value_quote).toBeUndefined();
    expect(props[3]?.canonical_key).toBe("no_measure");
    expect(props[3]?.value_quote).toBeUndefined();
    // Multi-weekday expansion deduplicates duplicate Tuesday
    const weekdayExpanded = await buildTaskEvidenceProposals({
      question: "What days is yoga?",
      questionDate: "2023-12-01",
      objective: { kind: "enumerate" },
      identitySort: { kind: "recurrence_slot", projection: "weekday" },
      menu,
      chat: async () => JSON.stringify({
        observations: [{ ref: "C02", subject_match: "true", category_match: "true", weekdays: ["Tuesday", "Thursday", "Tuesday"] }]
      })
    });
    expect((weekdayExpanded.request.observation_proposals ?? []).map((p) => p.canonical_key)).toEqual(["2", "4"]);
  });
  it("enforces unsplit time_quote/value_quote bounds, multi-day event intervals, explicit numeric measures, acyclic state_key supersession, and initialDeliveryId binding", async () => {
    const digest = `sha256:${"f".repeat(64)}`;
    const menu = [
      { ref: "C01", spanId: "sp_1111222233334444_S1", startByte: 0, endByte: 90, deliveryId: "del-1", label: "R01", recordedAt: "2023-06-10T09:00:00.000Z", speaker: "User", text: "User: May 30 shipment cost 30 dollars, May 30 also had 30 minutes walk and -5 C temp, bonus 1e3 pts yesterday." },
      { ref: "C02", spanId: "sp_aaaabbbbccccdddd_S1", startByte: 0, endByte: 85, deliveryId: "del-1", label: "R02", recordedAt: "2023-06-10T09:00:00.000Z", speaker: "User", text: "User: Updated 6/10 May 3 shipment status, 温度-5度, and 在6月12日开会 note for 3 dollars." }
    ];
    const built = await buildTaskEvidenceProposals({
      question: "Check dates and values",
      questionDate: "2023-06-20",
      objective: { kind: "open_qa" },
      menu,
      chat: async () => JSON.stringify({
        observations: [
          { ref: "C01", entity_slug: "split_date", event_start_date: "2023-05-03", event_end_date: "2023-05-03", time_quote: "May 3" },
          { ref: "C02", entity_slug: "cjk_split_date", event_start_date: "2023-06-01", event_end_date: "2023-06-01", time_quote: "6月1" },
          { ref: "C02", entity_slug: "cjk_flip_sign", measure: { value: 5, unit: "C", kind: "intensive" }, value_quote: "5度" },
          { ref: "C02", entity_slug: "cjk_neg_ok", measure: { value: -5, unit: "C", kind: "intensive" }, value_quote: "-5度" },
          { ref: "C01", entity_slug: "invalid_end_date", event_start_date: "2023-06-05", event_end_date: "2023-06-31", time_quote: "yesterday" },
          { ref: "C01", entity_slug: "inverted_range", event_start_date: "2023-06-10", event_end_date: "2023-06-09", time_quote: "yesterday" },
          { ref: "C01", entity_slug: "sameday_noquote", event_start_date: "2023-06-10", event_end_date: "2023-06-10" },
          { ref: "C01", entity_slug: "dur", measure: { value: 30, unit: "min", kind: "extensive", state_key: "dur" }, value_quote: "30 minutes" },
          { ref: "C01", entity_slug: "cost", measure: { value: 30, unit: "USD", kind: "extensive", state_key: "cost" }, value_quote: "30 dollars" },
          { ref: "C01", entity_slug: "temp", measure: { value: -5, unit: "C", kind: "intensive", state_key: "temp" }, value_quote: "-5 C" },
          { ref: "C01", entity_slug: "sci", event_start_date: "2023-06-09", event_end_date: "2023-06-09", time_quote: "yesterday", measure: { value: 1000, unit: "pts", kind: "extensive", state_key: "pts" }, value_quote: "1e3 pts" },
          { ref: "C02", entity_slug: "cost", measure: { value: 3, unit: "USD", kind: "extensive", state_key: "cost" }, event_start_date: "2023-06-12", event_end_date: "2023-06-12", time_quote: "6月12日", supersedes_ref: "C01" },
          { ref: "C02", entity_slug: "ambig", event_start_date: "2023-06-10", event_end_date: "2023-06-10", time_quote: "6/10", supersedes_ref: "C01" }
        ]
      })
    });
    const props = built.request.observation_proposals ?? [];
    expect(props.find((p) => p.canonical_key === "split_date")?.temporal_reading).toEqual({ kind: "undated" });
    expect(props.find((p) => p.canonical_key === "cjk_split_date")?.temporal_reading).toEqual({ kind: "undated" });
    expect(props.find((p) => p.canonical_key === "cjk_flip_sign")?.measure).toBeUndefined();
    expect(props.find((p) => p.canonical_key === "cjk_neg_ok")).toMatchObject({ measure: { value: -5, unit: "C" }, value_quote: "-5度" });
    expect(props.find((p) => p.canonical_key === "invalid_end_date")?.temporal_reading).toEqual({ kind: "undated" });
    expect(props.find((p) => p.canonical_key === "inverted_range")?.temporal_reading).toEqual({ kind: "undated" });
    expect(props.find((p) => p.canonical_key === "sameday_noquote")?.temporal_reading).toEqual({ kind: "undated" });
    expect(props.find((p) => p.canonical_key === "dur")?.measure).toMatchObject({ value: 30, unit: "min" });
    expect(props.find((p) => p.canonical_key === "temp")?.measure).toMatchObject({ value: -5, unit: "C" });
    expect(props.find((p) => p.canonical_key === "sci")).toMatchObject({
      temporal_reading: { kind: "interval", start_iso: "2023-06-09T00:00:00.000Z", end_iso: "2023-06-09T23:59:59.999Z", caller_time_quote: "yesterday" },
      measure: { value: 1000, unit: "pts" },
      value_quote: "1e3 pts"
    });
    expect(props.find((p) => p.canonical_key === "sci")?.effective_at_iso).toBeUndefined();
    const costC01 = props.find((p) => p.canonical_key === "cost" && p.measure?.value === 30);
    const costC02 = props.find((p) => p.canonical_key === "cost" && p.measure?.value === 3);
    expect(costC01).toBeDefined();
    expect(costC02?.temporal_reading).toMatchObject({ kind: "interval", start_iso: "2023-06-12T00:00:00.000Z", end_iso: "2023-06-12T23:59:59.999Z", caller_time_quote: "6月12日" });
    expect(costC02?.supersedes_observation_id).toBe(costC01?.observation_id);
    expect(props.find((p) => p.canonical_key === "ambig")?.supersedes_observation_id).toBeUndefined();

    // The incremental batch has its own budget and its own observation IDs.
    const first = Array.from({ length: 23 }, (_, i) => ({
      observation_id: `prop-${i + 1}`, delivery_id: "del-1", label: "R01", mention_span_id: "sp_1111222233334444_S1",
      subject_match: "true" as const, category_match: "true" as const, realization_state: "realized_current" as const,
      temporal_reading: { kind: "undated" as const }
    }));
    const second = [
      { ...first[0]!, observation_id: "prop-1", supersedes_observation_id: "prop-2" },
      { ...first[0]!, observation_id: "prop-2" }
    ];
    const merged = mergeTaskEvidenceRequests({ ...built.request, observation_proposals: first }, {
      ...built.request, observation_proposals: second,
      difference_proposals: [{ edge_id: "d", left_observation_id: "prior:prop-1", right_observation_id: "prop-2", epistemic_status: "structural_exact" }]
    });
    expect(merged.observation_proposals).toHaveLength(25);
    expect(merged.observation_proposals?.[23]?.supersedes_observation_id).toBe("prop-25");
    expect(merged.difference_proposals?.[0]).toMatchObject({ left_observation_id: "prop-1", right_observation_id: "prop-25" });

    // initialDeliveryId binds plan.directoryLabels ("R21") to initialRecall's delivery_id even when bridge R21 appears earlier in preDirMenu
    const openedDirs: string[] = [];
    await runPublicQaNavigation({
      question: "Find my studio update?",
      questionDate: "2023-06-20T00:00:00.000Z",
      chat: vi.fn(async (_sys, user) => {
        if (user.includes("Directory lines:")) {
          return JSON.stringify({ question_time_intervals: [], bridge_queries: ["unrelated topic"], directory_labels: ["R21"], objective_kind: "open_qa", premise_mode: "same_referent_join", premise_descriptions: ["dup", "dup"] });
        }
        return JSON.stringify({ observations: [] });
      }),
      runRecall: vi.fn(async (args) => {
        if (args.task_evidence !== undefined) return { response_view: "passage", delivery_id: "del-final", items: [] };
        if (args.query === "unrelated topic") {
          return { response_view: "passage", delivery_id: "del-bridge", items: [], directory: [{ label: "R21", date: "2023-05-01", line: "Bridge R21 decoy", in_pool: false }] };
        }
        return { response_view: "passage", delivery_id: "del-init", items: [], directory: [{ label: "R21", date: "2023-05-02", line: "Initial R21 clue", in_pool: false }] };
      }),
      runOpenPointer: vi.fn(async (args) => {
        openedDirs.push(`${String(args.delivery_id)}:${String(args.label)}`);
        return { object_kind: "source_evidence", target: { kind: "source_evidence", root_kind: "source_record", root_id: "sha256:r21", source_version: "v1", content_digest: digest }, content: { content: "User: Opened R21.", span: { content_start: 0, content_end: 17, content_complete: true } } };
      })
    });
    expect(openedDirs).toContain("del-init:R21");
    expect(openedDirs).not.toContain("del-bridge:R21");

    // Explicit numeric token grounding + caller-declared multi-day interval + unconditional state_key supersession alignment
    const numMenu = [
      { ref: "C01", spanId: "sp_5555666677778888_S1", startByte: 0, endByte: 95, deliveryId: "del-n", label: "R01", recordedAt: "2023-06-12T09:00:00.000Z", speaker: "User", text: "User: Last week on 2023-06-09 ran 5km in 5e-10s and Purchased 2 laptops; weight 70kg." },
      { ref: "C02", spanId: "sp_9999000011112222_S1", startByte: 0, endByte: 40, deliveryId: "del-n", label: "R02", recordedAt: "2023-06-12T09:00:00.000Z", speaker: "User", text: "User: Last week temp 37 C." }
    ];
    const numBuilt = await buildTaskEvidenceProposals({
      question: "Check measures", questionDate: "2023-06-20", objective: { kind: "open_qa" },
      menu: numMenu,
      chat: async () => JSON.stringify({
        observations: [
          { ref: "C01", entity_slug: "entity-a", measure: { value: 70, unit: "kg", kind: "intensive", state_key: "weight" }, value_quote: "70kg" },
          { ref: "C01", entity_slug: "run", measure: { value: 5, unit: "km", kind: "extensive" }, value_quote: "5km" },
          { ref: "C01", entity_slug: "zero_fail", measure: { value: 0, unit: "s", kind: "extensive" }, value_quote: "5e-10s" },
          { ref: "C01", entity_slug: "neg_date_fail", measure: { value: -6, unit: "d", kind: "intensive" }, value_quote: "-06" },
          { ref: "C01", entity_slug: "laptops_no_digit_vq", measure: { value: 1, unit: "laptop", kind: "extensive", basis: "singular_instance" }, value_quote: "Purchased" },
          { ref: "C02", entity_slug: "entity-a", measure: { value: 37, unit: "C", kind: "intensive", state_key: "temperature" }, value_quote: "37 C", event_start_date: "2023-05-30", event_end_date: "2023-06-11", time_quote: "Last week", supersedes_ref: "C01" }
        ]
      })
    });
    const numProps = numBuilt.request.observation_proposals ?? [];
    expect(numProps.find((p) => p.canonical_key === "run")).toMatchObject({ measure: { value: 5, unit: "km" }, value_quote: "5km" });
    expect(numProps.find((p) => p.canonical_key === "zero_fail")?.measure).toBeUndefined();
    expect(numProps.find((p) => p.canonical_key === "neg_date_fail")?.measure).toBeUndefined();
    expect(numProps.find((p) => p.canonical_key === "laptops_no_digit_vq")?.measure).toBeUndefined();
    expect(numProps.find((p) => p.canonical_key === "laptops_no_digit_vq")?.value_quote).toBeUndefined();
    const tempC02 = numProps.find((p) => p.measure?.state_key === "temperature");
    expect(tempC02?.effective_at_iso).toBeUndefined();
    expect(tempC02?.temporal_reading).toEqual({
      kind: "interval", start_iso: "2023-05-30T00:00:00.000Z", end_iso: "2023-06-11T23:59:59.999Z",
      time_span_id: "sp_9999000011112222_S1", caller_time_quote: "Last week"
    });
    // entity-a/temperature must NOT supersede entity-a/weight despite matching canonical_key
    expect(tempC02?.supersedes_observation_id).toBeUndefined();

    // Matching canonical_key + state_key supersession succeeds and stays acyclic on mutual supersedes_ref
    const cycleBuilt = await buildTaskEvidenceProposals({
      question: "Latest weight?", questionDate: "2023-06-20", objective: { kind: "latest" },
      menu: [
        { ref: "C01", spanId: "sp_1111222233334444_S1", startByte: 0, endByte: 20, deliveryId: "del-n", label: "R01", text: "User: Weight 70kg." },
        { ref: "C02", spanId: "sp_aaaabbbbccccdddd_S1", startByte: 0, endByte: 20, deliveryId: "del-n", label: "R02", text: "User: Weight 68kg." }
      ],
      chat: async () => JSON.stringify({
        observations: [
          { ref: "C01", entity_slug: "entity-a", measure: { value: 70, unit: "kg", kind: "intensive", state_key: "weight" }, supersedes_ref: "C02" },
          { ref: "C02", entity_slug: "entity-a", measure: { value: 68, unit: "kg", kind: "intensive", state_key: "weight" }, supersedes_ref: "C01" }
        ]
      })
    });
    expect(cycleBuilt.request.observation_proposals?.[0]?.supersedes_observation_id).toBe("prop-2");
    expect(cycleBuilt.request.observation_proposals?.[1]?.supersedes_observation_id).toBeUndefined();
  });
  it("normalizes Unicode entity slugs, separates actor/referent/state_key, enforces unknown defaults & strict value_quote, and builds same_as_ref equality_proposals", async () => {
    expect(normalizeCanonicalEntitySlug("The Art Cube")).toBe("the-art-cube");
    expect(normalizeCanonicalEntitySlug("Natural History Museum")).toBe("natural-history-museum");
    expect(normalizeCanonicalEntitySlug("Dr. Smith's Clinic")).toBe("dr-smith-s-clinic");
    expect(normalizeCanonicalEntitySlug("东京大学")).toBe("东京大学");
    expect(normalizeCanonicalEntitySlug("partial_split")).toBe("partial_split");
    expect(normalizeCanonicalEntitySlug("  ---  ")).toBeUndefined();

    const built = await buildTaskEvidenceProposals({
      question: "Where did Caroline visit and what is her latest home city?",
      questionDate: "2023-06-20",
      objective: { kind: "latest", as_of_iso: "2023-06-20T00:00:00.000Z" },
      identitySort: { kind: "entity" },
      premiseGoals: [{ goal_id: "g1", join_vars: ["referent"] }, { goal_id: "g2", join_vars: ["referent"] }],
      menu: [
        { ref: "C01", spanId: "sp_1111222233334444_S1", startByte: 0, endByte: 40, deliveryId: "del-1", label: "R01", text: "On May 3rd, visited The Art Cube." },
        { ref: "C02", spanId: "sp_1111222233334444_S2", startByte: 0, endByte: 40, deliveryId: "del-1", label: "R01", text: "Bought 2 tickets at Natural History Museum." },
        { ref: "C03", spanId: "sp_2222333344445555_S1", startByte: 0, endByte: 40, deliveryId: "del-1", label: "R02", text: "Caroline lived in Boston first." },
        { ref: "C04", spanId: "sp_3333444455556666_S1", startByte: 0, endByte: 45, deliveryId: "del-1", label: "R03", text: "Caroline moved to Seattle and saw Art Cube." }
      ],
      chat: async () => JSON.stringify({
        observations: [
          { ref: "C01", actor: "User", entity_slug: "The Art Cube", weekday: "Wed", measure: { value: 2, unit: "tickets", kind: "extensive" }, value_quote: "The Art Cube" },
          { ref: "C02", entity_slug: "Natural History Museum", event_start_date: "2023-05-03", event_end_date: "2023-05-03", time_quote: "May 3rd", same_as_ref: "C01" },
          { ref: "C03", actor: "Caroline", entity_slug: "Boston", state_key: "Home City", state_value: "Boston" },
          { ref: "C04", actor: "Caroline", entity_slug: "Seattle", state_key: "Home City", state_value: "Seattle", supersedes_ref: "C03", same_as_ref: "C01" }
        ]
      })
    });

    const props = built.request.observation_proposals ?? [];
    expect(props).toHaveLength(4);
    // Epistemic defaults are "unknown", NOT "true"/"realized_current"; value_quote without matching numeric token drops measure+value_quote
    expect(props[0]).toMatchObject({
      canonical_key: "the-art-cube",
      subject_match: "unknown",
      category_match: "unknown",
      realization_state: "unknown",
      bindings: { entity: "the-art-cube", actor: "user", weekday: "3" }
    });
    expect(props[0]?.measure).toBeUndefined();
    expect(props[0]?.value_quote).toBeUndefined();
    expect(props[0]?.bindings?.referent).toBeUndefined();

    // C02 cites sibling C01's time_span_id (same 16-hex pin 1111222233334444) when time_quote="May 3rd" is in C01
    expect(props[1]?.canonical_key).toBe("natural-history-museum");
    expect(props[1]?.temporal_reading).toEqual({
      kind: "interval",
      start_iso: "2023-05-03T00:00:00.000Z",
      end_iso: "2023-05-03T23:59:59.999Z",
      time_span_id: "sp_1111222233334444_S1",
      caller_time_quote: "May 3rd"
    });

    // Cross-slug supersession succeeds when state_key matches ("home-city")
    expect(props[2]?.bindings).toEqual({ entity: "boston", actor: "caroline", state_key: "home-city" });
    expect(props[3]?.supersedes_observation_id).toBe("prop-3");

    // Witnessed equality_proposals emit retractable conditional_hypothesis; same-slice cites both mention_span_ids, cross-slice omits supporting_span_ids
    expect(built.request.equality_proposals).toEqual([
      {
        edge_id: "eq-1",
        left_observation_id: "prop-2",
        right_observation_id: "prop-1",
        supporting_span_ids: ["sp_1111222233334444_S2", "sp_1111222233334444_S1"],
        epistemic_status: "conditional_hypothesis"
      },
      {
        edge_id: "eq-2",
        left_observation_id: "prop-4",
        right_observation_id: "prop-1",
        epistemic_status: "conditional_hypothesis"
      }
    ]);

    // Negative observations and newly discovered witnesses both reach Core.
    const distractors = Array.from({ length: 20 }, (_, i) => ({
      observation_id: `prop-${i + 1}`, delivery_id: "del-1", label: "R01", mention_span_id: "sp_1111222233334444_S1",
      subject_match: "false" as const, category_match: "true" as const, realization_state: "realized_current" as const,
      temporal_reading: { kind: "undated" as const }, canonical_key: `distractor-${i + 1}`
    }));
    const qualifying = Array.from({ length: 8 }, (_, i) => ({
      observation_id: `prop-${i + 1}`, delivery_id: "del-2", label: "R02", mention_span_id: "sp_2222333344445555_S1",
      subject_match: "true" as const, category_match: "true" as const, realization_state: "realized_current" as const,
      temporal_reading: { kind: "undated" as const }, canonical_key: `qualifying-${i + 1}`
    }));
    const combined = mergeTaskEvidenceRequests({ ...built.request, observation_proposals: distractors }, { ...built.request, observation_proposals: qualifying });
    expect(combined.observation_proposals).toHaveLength(28);
    expect(combined.observation_proposals?.slice(20).map((p) => p.canonical_key)).toEqual(qualifying.map((q) => q.canonical_key));
  });
  it("compiles premise_goals (multi-condition derived, single-desc fallback, actor_endpoint_delta, structured combined fields), latest.as_of_iso, and case-insensitive anchors", async () => {
    const baseInput = { questionDate: "2023-06-20", isoClock: "2023-06-20T15:00:00.000Z", initialRecall: { items: [], directory: [] } };

    // Multiple discovery conditions alone carry no claim of a shared referent.
    const multiCondPlan = await planPublicRecallNavigation({
      ...baseInput,
      question: "Which studio near the River offers both wheel-throwing and kiln firing?",
      chat: async () => JSON.stringify({
        evidence_conditions: [
          { statement: "Studio offers wheel-throwing", speaker: "user", anchors: ["WHEEL-THROWING"] },
          { statement: "Studio offers kiln firing", speaker: "user", anchors: ["Kiln Firing"] },
          { statement: "Studio is near the river", speaker: "user", anchors: ["river"] }
        ],
        bridge_queries: [],
        directory_labels: [],
        objective_kind: "latest",
        premise_mode: "none",
        premise_descriptions: []
      })
    });
    expect(multiCondPlan.objective).toEqual({ kind: "latest", as_of_iso: "2023-06-20T15:00:00.000Z" });
    expect(multiCondPlan.queryCoordinates?.evidence_conditions).toHaveLength(3);
    expect(multiCondPlan.queryCoordinates?.evidence_conditions?.map((c) => c.anchors)).toEqual([["wheel-throwing"], ["kiln firing"], ["River"]]);
    expect(multiCondPlan.premiseGoals).toBeUndefined();

    // A declared delta supplies endpoint order for the two conditions.
    const singleDescEndpointPlan = await planPublicRecallNavigation({
      ...baseInput,
      question: "How many days between buying and glazing the vase?",
      chat: async () => JSON.stringify({
        evidence_conditions: [
          { statement: "User bought the vase", speaker: "user", anchors: ["buying", "vase"] },
          { statement: "User glazed the vase", speaker: "user", anchors: ["glazing", "vase"] }
        ],
        premise_mode: "endpoint_delta",
        premise_descriptions: ["Only one description"]
      })
    });
    expect(singleDescEndpointPlan.premiseGoals).toEqual([
      { goal_id: "g1", endpoint_order: 0, predicate: "User bought the vase" },
      { goal_id: "g2", endpoint_order: 1, predicate: "User glazed the vase" }
    ]);

    // 3. actor_endpoint_delta & structured combined PremiseGoal (endpoint_order + join_vars + output_vars + focus_tokens)
    const actorPlan = await planPublicRecallNavigation({
      ...baseInput,
      question: "How many days between Caroline's move and graduation?",
      chat: async () => JSON.stringify({
        evidence_conditions: [],
        premise_mode: "actor_endpoint_delta",
        premise_descriptions: ["Caroline moved", "Caroline graduated"]
      })
    });
    expect(actorPlan.premiseGoals).toEqual([
      { goal_id: "g1", endpoint_order: 0, join_vars: ["actor"], predicate: "Caroline moved" },
      { goal_id: "g2", endpoint_order: 1, join_vars: ["actor"], predicate: "Caroline graduated" }
    ]);

    const structuredPlan = await planPublicRecallNavigation({
      ...baseInput,
      question: "Combined goal fields",
      chat: async () => JSON.stringify({
        evidence_conditions: [],
        premise_goals: [
          { goal_id: "start", endpoint_order: 0, join_vars: ["actor"], output_vars: ["venue"], focus_tokens: ["arrival"], predicate: "Actor arrived" },
          { goal_id: "end", endpoint_order: 1, join_vars: ["actor"], output_vars: ["venue"], focus_tokens: ["departure"], predicate: "Actor departed" }
        ]
      })
    });
    expect(structuredPlan.premiseGoals).toEqual([
      { goal_id: "start", endpoint_order: 0, join_vars: ["actor"], output_vars: ["venue"], focus_tokens: ["arrival"], predicate: "Actor arrived" },
      { goal_id: "end", endpoint_order: 1, join_vars: ["actor"], output_vars: ["venue"], focus_tokens: ["departure"], predicate: "Actor departed" }
    ]);
  });
  it("filters excludeSpanKeys before MAX_SPAN_MENU=32 cap and includes min-6-char + adjacent non-numeric sibling spans", () => {
    const spans = Array.from({ length: 34 }, (_, idx) => ({
      span_id: `sp_1111222233334444_S${idx + 1}`,
      kind: "sentence",
      text: idx === 32 ? "Italy!" : idx === 33 ? "Natural History Museum" : `Visited gallery number ${idx + 1} with guide.`
    }));
    const recall = {
      delivery_id: "del-menu",
      items: [{
        kind: "source_passage", rank: 1, label: "R01", payload_available: true,
        fragments: [{ start_byte: 0, end_byte: 500, text: spans.map((s) => s.text).join(" "), issued_spans: spans }]
      }]
    };
    const round1Menu = collectCandidateSpanMenu([recall], [], surfaceTokenSet("visited gallery italy"));
    expect(round1Menu).toHaveLength(32);
    expect(round1Menu.some((m) => m.spanId === "sp_1111222233334444_S33")).toBe(false);

    // Passing excludeSpanKeys of round1Menu skips seen spans BEFORE .slice(0, 32), surfacing S33 ("Italy!") and adjacent non-numeric S34 ("Natural History Museum")
    const round2Menu = collectCandidateSpanMenu([recall], [], surfaceTokenSet("visited gallery italy"), new Set(round1Menu.map((m) => m.spanId)));
    expect(round2Menu.map((m) => m.text)).toEqual(["Italy!", "Natural History Museum"]);
  });
  it("preserves source-attributed custom roles and leaves an unasserted role missing", async () => {
    expect(COORDINATE_PLANNER_SYSTEM).toContain('"premise_goals":[');
    expect(normalizePremiseVarKey("venue")).toBe("venue");
    expect(normalizePremiseVarKey(" Venue ")).toBe("venue");
    expect(normalizePremiseVarKey("bad key")).toBeUndefined();
    expect(normalizePremiseVarKey("1venue")).toBeUndefined();
    expect(normalizePremiseVarKey("Event_Instance")).toBe("event_instance");
    expect(normalizePremiseVarKey("venue-name")).toBeUndefined();

    const baseInput = { questionDate: "2023-06-20", isoClock: "2023-06-20T15:00:00.000Z", initialRecall: { items: [], directory: [] } };
    // Rejects invalid/unproducible keys in structured premise_goals and falls back cleanly when <2 valid goals remain
    const invalidGoalPlan = await planPublicRecallNavigation({
      ...baseInput,
      question: "Where did Elena sketch and fire ceramics?",
      chat: async () => JSON.stringify({
        evidence_conditions: [],
        premise_mode: "same_referent_join",
        premise_descriptions: ["Elena sketched pottery", "Elena fired ceramics"],
        premise_goals: [
          { goal_id: "g1", join_vars: ["bad key"], predicate: "Elena sketched pottery" },
          { goal_id: "g2", join_vars: ["Venue"], output_vars: ["Venue"], required_bindings: { Actor: "Elena" }, predicate: "Elena fired ceramics" }
        ]
      })
    });
    expect(invalidGoalPlan.premiseGoals).toEqual([
      { goal_id: "g1", join_vars: ["referent"], predicate: "Elena sketched pottery" },
      { goal_id: "g2", join_vars: ["referent"], predicate: "Elena fired ceramics" }
    ]);

    // Accepts clean normalized custom keys when >=2 structured goals are valid
    const customGoalPlan = await planPublicRecallNavigation({
      ...baseInput,
      question: "Where did Elena sketch and fire ceramics?",
      chat: async () => JSON.stringify({
        evidence_conditions: [],
        premise_goals: [
          { goal_id: "g1", join_vars: ["Venue"], output_vars: ["Venue"], required_bindings: { Actor: "Elena" }, predicate: "Elena sketched pottery" },
          { goal_id: "g2", join_vars: ["Venue"], output_vars: ["Venue"], required_bindings: { Actor: "Elena" }, predicate: "Elena fired ceramics" }
        ]
      })
    });
    expect(customGoalPlan.premiseGoals).toEqual([
      { goal_id: "g1", join_vars: ["venue"], output_vars: ["venue"], required_bindings: { actor: "elena" }, predicate: "Elena sketched pottery" },
      { goal_id: "g2", join_vars: ["venue"], output_vars: ["venue"], required_bindings: { actor: "elena" }, predicate: "Elena fired ceramics" }
    ]);

    let call2System = "";
    let call2User = "";
    const built = await buildTaskEvidenceProposals({
      question: "Where did Elena sketch and fire ceramics?",
      questionDate: "2023-06-20",
      objective: { kind: "open_qa" },
      premiseGoals: customGoalPlan.premiseGoals,
      menu: [
        { ref: "C01", spanId: "sp_1111222233334444_S1", startByte: 0, endByte: 44, deliveryId: "del-1", label: "R01", text: "Elena sketched pottery at The Art Cube." },
        { ref: "C02", spanId: "sp_2222333344445555_S1", startByte: 0, endByte: 44, deliveryId: "del-1", label: "R02", text: "Elena fired ceramics at The Art Cube." }
      ],
      chat: async (sys, user) => {
        call2System = sys;
        call2User = user;
        return JSON.stringify({
          observations: [
            { ref: "C01", subject_match: "true", category_match: "true", actor: "Elena", bindings: { venue: "The Art Cube", "bad key": "drop" }, goal_ids: ["g1"] },
            { ref: "C01", subject_match: "true", category_match: "true", actor: "Elena", bindings: { venue: "Other Studio" }, goal_ids: ["g1"] },
            { ref: "C02", subject_match: "true", category_match: "true", actor: "Elena", entity_slug: "The Art Cube", goal_ids: ["g2"] }
          ]
        });
      }
    });

    expect(call2System).toContain('"bindings":{string:string}');
    expect(call2User).toContain('g1: Elena sketched pottery | join_vars=[venue] | output_vars=[venue] | required_bindings={"actor":"elena"}');
    const props = built.request.observation_proposals ?? [];
    expect(props).toHaveLength(3);
    expect(props[0]?.bindings).toEqual({ actor: "elena", venue: "the-art-cube" });
    expect(props[1]?.bindings).toEqual({ actor: "elena", venue: "other-studio" });
    expect(props[2]?.bindings).toEqual({ entity: "the-art-cube", actor: "elena" });
  });
  it("carries independent weekday assertions to Core for row-local admission before identity reduction", async () => {
    const digest = `sha256:${"a".repeat(64)}`;
    const sliceText = [
      "User: Attends Monday yoga class.",
      "User: Attends Wednesday swim class.",
      "User: Contradictory weekday entry."
    ].join("\n");
    const catalog = issueHostSpanCatalog({
      workspace_id: "ws-weekday-bindings", root_id: "sha256:weekday-bindings-root", source_version: "v1", content_digest: digest,
      start_byte: 0, end_byte: Buffer.byteLength(sliceText, "utf8"), text: sliceText, recorded_at: "2023-06-05T10:00:00.000Z"
    });
    const issued = catalog.spans.filter((s) => s.kind === "line");
    expect(issued).toHaveLength(3);
    const menu = issued.map((sp, idx) => ({
      ref: `C0${idx + 1}`, spanId: sp.span_id, startByte: 0, endByte: Buffer.byteLength(sliceText, "utf8"),
      deliveryId: "del-wk-1", label: `R0${idx + 1}`, text: sp.text
    }));

    const weekdayBuilt = await buildTaskEvidenceProposals({
      question: "Which days do I attend classes?",
      questionDate: "2023-06-15",
      objective: { kind: "exact_count" },
      identitySort: { kind: "recurrence_slot", projection: "weekday" },
      menu,
      chat: async () => JSON.stringify({
        observations: [
          { ref: "C01", subject_match: "true", category_match: "true", realization_state: "realized_current", weekday: "Monday", bindings: { weekday: "Monday" } },
          { ref: "C02", subject_match: "true", category_match: "true", bindings: { weekday: "Wednesday" } },
          { ref: "C03", subject_match: "true", category_match: "true", weekday: "Monday", bindings: { weekday: "Friday" } }
        ]
      })
    });
    const weekdayProps = weekdayBuilt.request.observation_proposals ?? [];
    expect(weekdayProps).toHaveLength(3);
    expect(weekdayProps[0]?.bindings).toEqual({ weekday: "1" });
    expect(weekdayProps[0]?.canonical_key).toBe("1");
    expect(weekdayProps[1]?.bindings).toEqual({ weekday: "3" });
    expect(weekdayProps[1]?.canonical_key).toBe("3");
    expect(weekdayProps[2]).toMatchObject({ bindings: { weekday: "1" }, binding_assertions: { weekday: "5" } });

    const admittedBatch = admitGroundedObservations(catalog, [weekdayProps[0]!, weekdayProps[2]!].map((p) => ({
      observation_id: p.observation_id, task_revision: p.task_revision ?? "caller-task-1",
      root_id: catalog.exposure.root_id, source_version: catalog.exposure.source_version,
      content_digest: catalog.exposure.content_digest, mention_span_id: p.mention_span_id,
      subject_match: p.subject_match, category_match: p.category_match, realization_state: p.realization_state,
      temporal_reading: p.temporal_reading,
      ...(p.canonical_key === undefined ? {} : { canonical_key: p.canonical_key }),
      ...(p.bindings === undefined ? {} : { bindings: p.bindings }),
      ...(p.binding_assertions === undefined ? {} : { binding_assertions: p.binding_assertions })
    })));
    const admittedObs = admittedBatch.results.flatMap((r) => (r.status === "admitted" ? [r.observation] : []));
    expect(admittedObs).toHaveLength(1);
    expect(admittedBatch.results[1]).toMatchObject({ status: "rejected", reason: "conflicting_bindings" });
    const bound = bindCallerTaskEvidence(
      { mode: "select", contract: weekdayBuilt.request.contract },
      { queryText: "class days", resolvedObservationAdmissions: admittedBatch.results }
    );
    const reduction = reduceTaskEvidence({ contract: bound.contract, observations: bound.observations, exposures: [catalog.exposure] });
    expect(reduction.evidence_synthesis?.identity_quotient).toEqual({
      sort: "recurrence_slot",
      observed_count_range: [1, 1],
      witnessed: [{ key: "1", observation_ids: ["prop-1"] }]
    });

    const conflictBuilt = await buildTaskEvidenceProposals({
      question: "Which studio classes?",
      questionDate: "2023-06-15",
      objective: { kind: "enumerate" },
      identitySort: { kind: "entity" },
      premiseGoals: [{ goal_id: "g1", join_vars: ["entity"] }],
      menu,
      chat: async () => JSON.stringify({
        observations: [
          {
            ref: "C01", subject_match: "true", category_match: "true",
            actor: "Alice", entity_slug: "Yoga", state_key: "city", weekday: "Monday", goal_ids: ["g1"],
            bindings: { actor: "Bob", entity: "Pilates", state_key: "town", weekday: "someday" }
          },
          {
            ref: "C02", subject_match: "true", category_match: "true",
            bindings: { weekday: "someday", venue: "Art Cube" }
          }
        ]
      })
    });
    const conflictProps = conflictBuilt.request.observation_proposals ?? [];
    expect(conflictProps).toHaveLength(2);
    expect(conflictProps[0]?.binding_assertions).toEqual({ actor: "bob", entity: "pilates", state_key: "town" });
    expect(conflictProps[1]?.bindings).toEqual({ venue: "art-cube" });

    const equivBuilt = await buildTaskEvidenceProposals({
      question: "Which studio classes?",
      questionDate: "2023-06-15",
      objective: { kind: "enumerate" },
      identitySort: { kind: "entity" },
      menu,
      chat: async () => JSON.stringify({
        observations: [
          { ref: "C01", subject_match: "true", category_match: "true", entity_slug: "Art Cube", bindings: { entity: "art_cube" } },
          { ref: "C02", subject_match: "true", category_match: "true", entity_slug: "Art Cube", bindings: { entity: "Clay Hub" } }
        ]
      })
    });
    expect(equivBuilt.request.observation_proposals?.[0]?.bindings).toEqual({ entity: "art-cube" });
    expect(equivBuilt.request.observation_proposals?.[0]?.canonical_key).toBe("art-cube");
    expect(equivBuilt.request.observation_proposals?.[1]).toMatchObject({ bindings: { entity: "art-cube" }, binding_assertions: { entity: "clay-hub" } });

    const weekdaySoleBuilt = await buildTaskEvidenceProposals({
      question: "Which days is yoga?",
      questionDate: "2023-06-15",
      objective: { kind: "exact_count" },
      identitySort: { kind: "recurrence_slot", projection: "weekday" },
      menu,
      chat: async () => JSON.stringify({
        observations: [
          { ref: "C01", subject_match: "true", category_match: "true", entity_slug: "yoga", weekday: "Monday" },
          { ref: "C03", subject_match: "true", category_match: "true", entity_slug: "yoga", weekday: "Monday", bindings: { weekday: "Friday" } }
        ]
      })
    });
    expect(weekdaySoleBuilt.request.observation_proposals?.[0]?.canonical_key).toBe("1");
    expect(weekdaySoleBuilt.request.observation_proposals?.[0]?.bindings).toEqual({ entity: "yoga", weekday: "1" });
    expect(weekdaySoleBuilt.request.observation_proposals?.[1]).toMatchObject({ bindings: { entity: "yoga", weekday: "1" }, binding_assertions: { weekday: "5" } });
  });
  it("dispatches a nonzero continuation offset for a delivered slot", async () => {
    const digest = `sha256:${"f".repeat(64)}`;
    const schemaValidReceipt = TaskDeliveryReceiptSchema.parse({
      schema_version: 1,
      receipt_digest: "sha256:receipt-slot-r1",
      workspace_id: "ws-qa",
      request_digest: "sha256:req-slot-r1",
      delivery_id: "del-r1-task",
      snapshot_id: "snap-1",
      program_kind: "passage_select",
      task_contract_version: 1,
      task_revision: "caller-task-1",
      observation_producer: "caller_or_host",
      selector_mode: "select",
      encoder_id: "passage_v1",
      within_wire_budget: true,
      exposure_digests: [],
      candidate_count: 1,
      selected_roots: [],
      recoverable_observation_ids: ["prop-1"],
      recoverable_edge_ids: [],
      dropped_or_stale_observation_ids: [],
      unopened_directory_labels: [],
      semantic_status: "partial_with_bounds",
      has_informative_bound: false,
      execution_status: "action_available",
      execution_stop_reason: null,
      unresolved_residuals: [],
      next_actions: [
        {
          gap_id: "gap-slot-open-at",
          action_key: "act-slot-open-at",
          task_revision: "caller-task-1",
          cited_observation_ids: ["prop-1"],
          disagreement: ["unread_contains_qualifying_evidence", "unread_has_no_qualifying_evidence"],
          missing_distinction: "unread_span",
          legal_action: {
            kind: "open_at",
            root_id: "r-slot",
            byte_offset: 1024,
            target: {
              kind: "delivery_slot",
              workspace_id: "ws-qa",
              delivery_id: "del-r1-task",
              label: "R01"
            }
          },
          evidence_weight: 0
        }
      ],
      observed_count_bounds: { min: 1, max: 2, bound_status: "exact_chromatic" },
      task_answer_bounds: { min: 1, max: "unbounded" },
      scope_status: "open",
      certificate_assumptions: [],
      stage_timings_ms: { compile_ms: 1, acquire_ms: 1, observe_ms: 1, select_ms: 1, encode_ms: 1, verify_ms: 1, total_ms: 6 },
      resource_vector: {
        wire_bytes: 512, max_encoded_bytes: 65536, max_total_tokens: 16384, max_total_tokens_unit: "utf8_bytes",
        delivered_slot_count: 1, page_budget: 20, interval_union_bytes: 128, work_units_spent: 1,
        memory_bytes_spent: 1024, native_bytes_read: 128, provider_calls: null, garden_enqueue: 0, open_actions_taken: 0
      }
    });

    const parsedReceipt = inspectTaskDeliveryReceipt({ task_delivery_receipt: schemaValidReceipt });
    const slotPlans = collectReceiptReads({
      actions: parsedReceipt.nextActions,
      priorQueries: [], openedSlotKeys: new Set()
    });
    expect(slotPlans).toEqual([
      {
        kind: "continue_incomplete",
        target: { kind: "delivery_slot", workspace_id: "ws-qa", delivery_id: "del-r1-task", label: "R01" }, window: { start_offset: 1024 }
      }
    ]);

    const call2Prompts: string[] = [];
    const round2OpenCalls: Record<string, unknown>[] = [];
    let sawRound1Receipt = false;
    const nav = await runPublicQaNavigation({
      question: "Which studio fires kilns on Fridays?",
      questionDate: "2023-06-20T00:00:00.000Z",
      isoClock: "2023-06-20T00:00:00.000Z",
      chat: vi.fn(async (_sys, user) => {
        if (user.includes("Directory lines:")) {
          return JSON.stringify({ question_time_intervals: [], evidence_conditions: [], bridge_queries: [], directory_labels: [], objective_kind: "open_qa" });
        }
        if (user.includes("Candidate spans:")) {
          call2Prompts.push(user);
          if (user.includes("[Receipt gaps]")) {
            return JSON.stringify({
              observations: [{ ref: "C01", actor: "Elena", entity_slug: "Art Cube Kiln", subject_match: "true", category_match: "true", realization_state: "realized_current" }]
            });
          }
          return JSON.stringify({
            observations: [{ ref: "C01", actor: "Elena", entity_slug: "Art Cube", subject_match: "true", category_match: "true", realization_state: "realized_current" }]
          });
        }
        return JSON.stringify({ hits: [] });
      }),
      runRecall: vi.fn(async (args) => {
        const te = args.task_evidence as { observation_proposals?: unknown[] } | undefined;
        if (te !== undefined) {
          if ((te.observation_proposals?.length ?? 0) === 1) {
            sawRound1Receipt = true;
            return { response_view: "passage", delivery_id: "del-r1-task", items: [], task_delivery_receipt: schemaValidReceipt };
          }
          return {
            response_view: "passage", delivery_id: "del-r2-final", items: [],
            task_delivery_receipt: { ...schemaValidReceipt, semantic_status: "certified_complete", scope_status: "exhausted_under_contract", next_actions: [] }
          };
        }
        const initText = "User: Elena visited Art Cube pottery studio.";
        return {
          response_view: "passage",
          delivery_id: "del-init",
          items: [{
            kind: "source_passage", rank: 1, label: "R01", source_time: { kind: "known", at: "2023-06-05T10:00:00.000Z" }, payload_available: true,
            target: { kind: "source_evidence", root_kind: "source_record", root_id: "sha256:init-slot", source_version: "v1", content_digest: digest },
            fragments: [{ start_byte: 0, end_byte: initText.length, text: initText, issued_spans: [{ span_id: "sp_1111222233334444_S1", kind: "sentence", text: initText }] }]
          }]
        };
      }),
      runOpenPointer: vi.fn(async (args) => {
        if (sawRound1Receipt) round2OpenCalls.push(args);
        if (args.delivery_id === "del-r1-task" && args.label === "R01" && args.start_offset === 1024) {
          const text = "User: Continuation at 1024 confirms Art Cube fires kilns Friday nights.";
          return {
            object_kind: "source_evidence",
            target: { kind: "source_evidence", root_kind: "source_record", root_id: "r-slot", source_version: "v1", content_digest: digest },
            content: { content: text, span: { content_start: 1024, content_end: 1024 + text.length, content_complete: true }, issued_spans: [{ span_id: "sp_3333444455556666_S1", kind: "sentence", text }] }
          };
        }
        const initText = "User: Elena visited Art Cube pottery studio.";
        return {
          object_kind: "source_evidence",
          target: { kind: "source_evidence", root_kind: "source_record", root_id: "sha256:init-slot", source_version: "v1", content_digest: digest },
          content: { content: initText, span: { content_start: 0, content_end: initText.length, content_complete: true } }
        };
      })
    });

    expect(round2OpenCalls).toEqual([
      expect.objectContaining({ delivery_id: "del-r1-task", label: "R01", start_offset: 1024, byte_budget: 24_576 })
    ]);
    expect(call2Prompts).toHaveLength(2);
    expect(call2Prompts[1]).toContain("[Receipt gaps]");
    expect(nav.taskEvidence.observation_proposals).toHaveLength(2);
    expect((nav.finalRecall as { delivery_id?: string }).delivery_id).toBe("del-r2-final");
  });
  it("grounds explicit state holder and passes up to 64 distinct bindings without pre-truncating at 16", async () => {
    const built = await buildTaskEvidenceProposals({
      question: "What is the current battery charge of the blue sedan?",
      questionDate: "2023-06-20",
      objective: { kind: "latest", as_of_iso: "2023-06-20T00:00:00.000Z" },
      menu: [
        { ref: "C01", spanId: "sp_1111222233334444_S1", startByte: 0, endByte: 55, deliveryId: "del-1", label: "R01", text: "The blue sedan had battery charge 40% on June 5." },
        { ref: "C02", spanId: "sp_2222333344445555_S1", startByte: 0, endByte: 58, deliveryId: "del-1", label: "R02", text: "The red coupe had battery charge 90% on June 8." },
        { ref: "C03", spanId: "sp_3333444455556666_S1", startByte: 0, endByte: 56, deliveryId: "del-1", label: "R03", text: "The blue sedan charged to 85% on June 10." }
      ],
      chat: async () => JSON.stringify({
        observations: [
          { ref: "C01", holder: "Blue Sedan", state_key: "battery_charge", state_value: "40%", subject_match: "true", category_match: "true", realization_state: "realized_historical" },
          { ref: "C02", holder: "Red Coupe", state_key: "battery_charge", state_value: "90%", subject_match: "true", category_match: "true", realization_state: "realized_current", supersedes_ref: "C01" },
          { ref: "C03", holder: "Blue Sedan", state_key: "battery_charge", state_value: "85%", subject_match: "true", category_match: "true", realization_state: "realized_current", supersedes_ref: "C01" },
          { ref: "C03", bindings: Object.fromEntries(Array.from({ length: 18 }, (_, i) => [`k_${i}`, `v_${i}`])) }
        ]
      })
    });
    const props = built.request.observation_proposals ?? [];
    expect(props[0]?.bindings).toMatchObject({ holder: "blue-sedan", state_key: "battery-charge" });
    // Distinct holders (red-coupe vs blue-sedan) cannot supersede across holder domains; matching holder supersedes cleanly.
    expect(props[1]?.supersedes_observation_id).toBeUndefined();
    expect(props[2]?.supersedes_observation_id).toBe("prop-1");
    expect(Object.keys(props[3]?.bindings ?? {})).toHaveLength(18);
  });
});
