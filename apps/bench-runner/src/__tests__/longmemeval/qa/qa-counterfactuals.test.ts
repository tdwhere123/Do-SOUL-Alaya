import { describe, expect, it, vi } from "vitest";
import { buildQaAnswerContextReceipt, publicRecallReaderExtras } from "../../../runs/qa/qa-answer-context.js";
import { extractExplicitAsOfDate, parseNavigationPlan, planPublicRecallNavigation } from "../../../runs/qa/qa-contract-compiler.js";
import { planDeterministicOpenPointers } from "../../../runs/qa/qa-public-acquisition.js";
import { runPublicQaNavigation } from "../../../runs/qa/qa-public-navigator.js";
import { collectReceiptReads } from "../../../runs/qa/qa-receipt-feedback.js";
import { collectCandidateSpanMenu, collectUnopenedDirectoryMenu, surfaceTokenSet } from "../../../runs/qa/qa-span-menu.js";
import { buildTaskEvidenceProposals } from "../../../runs/qa/qa-task-evidence-proposals.js";
import { readPublicCalculationDisclosure, verifyAndFilterCalculationForVisibleBytes, getCalculationProofBundle } from "../../../runs/qa/qa-visible-calculation.js";

describe("qa counterfactuals (#1, #4.1, #4.2, #5.1)", () => {
  it("Counterfactual #1: extracts historical as_of_date and separates qualifying_time_intervals from padded question_time_intervals", async () => {
    expect(extractExplicitAsOfDate("Where did Ada live as of 7/5?", "2023-07-20T15:00:00.000Z")).toBe("2023-07-05");
    expect(extractExplicitAsOfDate("截至2023年7月5日Ada住在哪里？", "2023-07-20T15:00:00.000Z")).toBe("2023-07-05");

    const histPlan = parseNavigationPlan(
      JSON.stringify({
        question_time_intervals: [{ start: "2023-07-02", end: "2023-07-08" }],
        qualifying_time_intervals: [],
        as_of_date: null,
        objective_kind: "open_qa",
        bridge_queries: [],
        directory_labels: []
      }),
      "Where did Ada live as of 7/5?",
      new Set(),
      "2023-07-20T15:00:00.000Z"
    );
    expect(histPlan.objective).toEqual({ kind: "open_qa", as_of_iso: "2023-07-05T23:59:59.999Z" });
    expect(histPlan.queryCoordinates?.question_time?.intervals).toEqual([{ start: "2023-07-02", end: "2023-07-08" }]);
    expect(histPlan.temporalRequirement).toEqual({ kind: "any" });

    const paddedOnlyBuilt = await buildTaskEvidenceProposals({
      question: "How many workshops happened?",
      questionDate: "2023-07-20",
      objective: histPlan.objective,
      temporalRequirement: histPlan.temporalRequirement,
      menu: [],
      chat: vi.fn(async () => "{}")
    });
    expect(paddedOnlyBuilt.request.contract.temporal_requirement).toEqual({ kind: "any" });

    const strictPlan = parseNavigationPlan(
      JSON.stringify({
        question_time_intervals: [{ start: "2023-07-10", end: "2023-07-22" }],
        qualifying_time_intervals: [{ start: "2023-07-13", end: "2023-07-19" }],
        objective_kind: "exact_count",
        bridge_queries: [],
        directory_labels: []
      }),
      "How many sessions happened between July 13 and July 19?",
      new Set(),
      "2023-07-20T15:00:00.000Z"
    );
    expect(strictPlan.temporalRequirement).toEqual({
      kind: "within_window",
      start_iso: "2023-07-13T00:00:00.000Z",
      end_iso: "2023-07-19T23:59:59.999Z",
      intervals: [{ start_iso: "2023-07-13T00:00:00.000Z", end_iso: "2023-07-19T23:59:59.999Z" }],
      interpretation_clock: "2023-07-20T15:00:00.000Z"
    });
  });

  it("Counterfactual #4.1: treats undelivered in_pool:true directory entries (R17) as visible, openable, and menu-eligible", async () => {
    const initialRecall = {
      response_view: "passage",
      delivery_id: "del-pool",
      items: [
        {
          kind: "source_passage",
          rank: 1,
          label: "R01",
          payload_available: true,
          fragments: [{ start_byte: 0, end_byte: 39, text: "User: Already delivered Berlin session." }]
        }
      ],
      directory: [
        { label: "R01", date: "2023-07-01", line: "Already delivered Berlin session.", in_pool: true },
        { label: "R17", date: "2023-07-04", line: "Undelivered in-pool Berlin venue clue.", in_pool: true },
        { label: "R26", date: "2023-07-06", line: "Out-of-pool neighbor Berlin note.", in_pool: false }
      ]
    };

    let plannerPrompt = "";
    const plan = await planPublicRecallNavigation({
      question: "Which Berlin venue was chosen?",
      questionDate: "2023-07-20",
      initialRecall,
      chat: async (_sys, user) => {
        plannerPrompt = user;
        return JSON.stringify({ directory_labels: ["R17"], bridge_queries: [], objective_kind: "open_qa" });
      }
    });
    expect(plannerPrompt).toContain("[R17 | date=2023-07-04] Undelivered in-pool Berlin venue clue.");
    expect(plannerPrompt.split("Directory lines:\n")[1]).not.toContain("[R01 |");
    expect(plan.directoryLabels).toEqual(["R17"]);

    const deterministic = planDeterministicOpenPointers(initialRecall, "Which Berlin venue was chosen?", 4, [], 0);
    expect(deterministic.some((p) => p.kind === "open_directory" && p.args.label === "R17")).toBe(true);
    expect(deterministic.some((p) => p.kind === "open_directory" && p.args.label === "R01")).toBe(false);

    const dirMenu = collectUnopenedDirectoryMenu([initialRecall], new Set());
    expect(dirMenu.map((d) => `${d.ref}:${d.label}`)).toEqual(["D01:R17", "D02:R26"]);

    const receiptPlans = collectReceiptReads({
      actions: [{ kind: "open_directory_entry", label: "R17", matched_tokens: ["Berlin"],
        target: { kind: "delivery_slot", workspace_id: "work", delivery_id: "del-pool", label: "R17" } }],
      priorQueries: [], openedSlotKeys: new Set()
    });
    expect(receiptPlans.some((p) => p.kind === "open_directory" && p.target.delivery_id === "del-pool" && p.target.label === "R17")).toBe(true);
  });

  it("Counterfactual #4.2: carries Round-2 bridge query tokens into collectCandidateSpanMenu (capped at 32) and triggers Round-2 grounding", async () => {
    const distractors = Array.from({ length: 34 }, (_, idx) => ({
      span_id: `sp_dist_${idx}`,
      abs_start: idx * 30,
      abs_end: idx * 30 + 25,
      kind: "sentence",
      text: `Quasar bridge distractor ${idx}.`
    }));
    const primaryHit = {
      span_id: "sp_primary_1",
      abs_start: 2000,
      abs_end: 2030,
      kind: "sentence",
      text: "Quasar venue opens Fridays."
    };
    const bridgeRecall = {
      delivery_id: "del-q",
      items: [{
        label: "R01",
        payload_available: true,
        fragments: [{ start_byte: 0, end_byte: 2030, text: "slice", issued_spans: [...distractors, primaryHit] }]
      }]
    };
    const extraFocus = new Map<unknown, ReadonlySet<string>>([[bridgeRecall, surfaceTokenSet("Quasar")]]);
    const cappedMenu = collectCandidateSpanMenu([bridgeRecall], [], surfaceTokenSet("venue Fridays"), undefined, extraFocus);
    expect(cappedMenu).toHaveLength(32);
    expect(cappedMenu[0]!.spanId).toBe("sp_primary_1");

    const digest = `sha256:${"a".repeat(64)}`;
    let round2GroundingPrompt = "";
    const runRecall = vi.fn(async (args: Record<string, unknown>) => {
      if (args.task_evidence !== undefined && args.max_results === 20) {
        const te = args.task_evidence as { observation_proposals?: unknown[] };
        if ((te.observation_proposals?.length ?? 0) <= 1) {
          return {
            response_view: "passage",
            delivery_id: "del-r1",
            items: [],
            task_delivery_receipt: {
              delivery_id: "del-r1",
              semantic_status: "partial_with_bounds",
              next_actions: [{ kind: "bridge_recall", query_hint: "Quasar", bridge_tokens: ["Quasar"] }]
            }
          };
        }
        return {
          response_view: "passage",
          delivery_id: "del-r2-final",
          items: [{
            label: "R01",
            payload_available: true,
            target: { kind: "source_evidence", root_kind: "source_record", root_id: "root-quasar", source_version: "v1", content_digest: digest },
            fragments: [{ start_byte: 0, end_byte: 21, text: "Quasar opens Fridays." }]
          }]
        };
      }
      if (args.query === "Quasar") {
        return {
          response_view: "passage",
          delivery_id: "del-quasar",
          items: [{
            label: "R01",
            payload_available: true,
            target: { kind: "source_evidence", root_kind: "source_record", root_id: "root-quasar", source_version: "v1", content_digest: digest },
            fragments: [{
              start_byte: 0,
              end_byte: 21,
              text: "Quasar opens Fridays.",
              issued_spans: [{ span_id: "sp_quasar_1", abs_start: 0, abs_end: 21, kind: "sentence", text: "Quasar opens Fridays." }]
            }]
          }]
        };
      }
      return {
        response_view: "passage",
        delivery_id: "del-init",
        items: [{
          label: "R01",
          payload_available: true,
          target: { kind: "source_evidence", root_kind: "source_record", root_id: "root-venue", source_version: "v1", content_digest: digest },
          fragments: [{
            start_byte: 0,
            end_byte: 23,
            text: "The venue is on 5th St.",
            issued_spans: [{ span_id: "sp_venue_1", abs_start: 0, abs_end: 23, kind: "sentence", text: "The venue is on 5th St." }]
          }]
        }]
      };
    });

    const nav = await runPublicQaNavigation({
      question: "Where is the venue?",
      questionDate: "2023-07-20",
      chat: async (_sys, user) => {
        if (user.includes("Directory lines:")) return JSON.stringify({ bridge_queries: [], directory_labels: [], objective_kind: "open_qa" });
        if (user.includes("[Receipt gaps]")) {
          round2GroundingPrompt = user;
          return JSON.stringify({ observations: [{ ref: "C01", subject_match: "true", category_match: "true", realization_state: "realized_current", entity_slug: "quasar", weekday: "Friday" }] });
        }
        return JSON.stringify({ observations: [{ ref: "C01", subject_match: "true", category_match: "true", realization_state: "realized_current", entity_slug: "venue" }] });
      },
      runRecall,
      runOpenPointer: vi.fn(async () => ({}))
    });

    expect(round2GroundingPrompt).toContain("Quasar opens Fridays.");
    expect(nav.taskEvidence.observation_proposals).toHaveLength(2);
    expect(nav.finalRecall).toMatchObject({ delivery_id: "del-r2-final" });
  });

  it("Counterfactual #5.1: serializes referent_resolution, preserves distinct interpretations on one span, and filters/renders conditional_endpoint_alternatives", async () => {
    const built = await buildTaskEvidenceProposals({
      question: "How many paintings did I see?",
      questionDate: "2023-07-20",
      objective: { kind: "exact_count" },
      menu: [{ ref: "C01", deliveryId: "del-1", label: "R01", startByte: 0, endByte: 22, spanId: "sp_1", text: "I saw those paintings." }],
      chat: async () => JSON.stringify({
        observations: [
          { ref: "C01", subject_match: "true", category_match: "true", realization_state: "realized_historical", entity_slug: "those_paintings" },
          { ref: "C01", subject_match: "true", category_match: "true", realization_state: "realized_historical", entity_slug: "those_paintings", referent_resolution: "concrete" }
        ]
      })
    });
    expect(built.request.observation_proposals).toHaveLength(2);
    expect(built.request.observation_proposals![0]!.referent_resolution).toBe("collective_or_deictic");
    expect(built.request.observation_proposals![1]!.referent_resolution).toBe("concrete");

    const digest = `sha256:${"b".repeat(64)}`;
    const rawReceipt = {
      schema_version: 1,
      scope_status: "open",
      semantic_status: "partial_with_bounds",
      selected_roots: ["root-a"],
      recoverable_observation_ids: ["obs-1", "obs-2", "obs-uncovered"],
      dropped_or_stale_observation_ids: ["obs-stale-at-delivery"],
      operand_pins: [
        { observation_id: "obs-1", spans: [{ root_id: "root-a", source_version: "v1", content_digest: digest, start_byte: 0, end_byte: 10 }] },
        { observation_id: "obs-2", spans: [{ root_id: "root-a", source_version: "v1", content_digest: digest, start_byte: 10, end_byte: 20 }] },
        { observation_id: "obs-uncovered", spans: [{ root_id: "root-missing", source_version: "v1", content_digest: digest, start_byte: 0, end_byte: 10 }] }
      ],
      evidence_synthesis: {
        has_any_non_disqualified_evidence: true,
        candidate_components: [
          { component_id: "start", observation_ids: ["obs-1"] },
          { component_id: "near-end", observation_ids: ["obs-2"] },
          { component_id: "far-end", observation_ids: ["obs-uncovered"] }
        ],
        relational_join: {
          goal_satisfaction: [
            { goal_id: "g1", status: "candidate", component_ids: ["start"] },
            { goal_id: "g2", status: "candidate", component_ids: ["near-end", "far-end"] }
          ],
          joined_bindings: [],
          partial_bindings: [{ goal_id: "g2", status: "candidate", component_id: "far-end", bindings: { actor: "ada" } }],
          goal_pair_day_delta: null,
          goal_pair_day_range: null,
          conditional_endpoint_alternatives: [
            {
              bindings: { actor: "ada" },
              day_range: [3, 5],
              endpoints: [
                { goal_id: "g1", observation_id: "obs-1", day_interval: ["2023-07-01", "2023-07-01"] },
                { goal_id: "g2", observation_id: "obs-2", day_interval: ["2023-07-04", "2023-07-06"] }
              ],
              guards: [{ kind: "category_match", observation_id: "obs-1", required_value: true }]
            },
            {
              bindings: { actor: "ada" },
              day_range: [9, 10],
              endpoints: [
                { goal_id: "g1", observation_id: "obs-1", day_interval: ["2023-07-01", "2023-07-01"] },
                { goal_id: "g2", observation_id: "obs-uncovered", day_interval: ["2023-07-10", "2023-07-11"] }
              ],
              guards: [{ kind: "category_match", observation_id: "obs-1", required_value: true }]
            },
            {
              bindings: { actor: "ada" },
              day_range: [3, 5],
              endpoints: [
                { goal_id: "g1", observation_id: "obs-1", day_interval: ["2023-07-01", "2023-07-01"] },
                { goal_id: "g2", observation_id: "obs-2", day_interval: ["2023-07-04", "2023-07-06"] }
              ],
              premises: [{ goal_id: "host_check", observation_id: "obs-uncovered" }],
              guards: [{ kind: "category_match", observation_id: "obs-1", required_value: true }]
            }
          ].map(alternative => ({ ...alternative, proof_dependencies: {
            observation_ids: [], edge_ids: [], guard_condition_indices: []
          } }))
        }
      }
    };
    const calc = readPublicCalculationDisclosure(rawReceipt)!;
    const bundle = getCalculationProofBundle(calc)!;
    const visible = [{ root_id: "root-a", source_version: "v1", content_digest: digest, start_byte: 0, end_byte: 20 }];
    const filtered = verifyAndFilterCalculationForVisibleBytes(calc, bundle, visible);
    const near = rawReceipt.evidence_synthesis.relational_join.conditional_endpoint_alternatives[0]!;
    expect(filtered?.evidence_synthesis).toMatchObject({
      relational_join: { conditional_endpoint_alternatives: [{
        bindings: near.bindings, day_range: near.day_range, endpoints: near.endpoints, guards: near.guards
      }] }
    });
    expect(filtered?.evidence_synthesis).not.toHaveProperty("relational_join.partial_bindings");

    const extras = publicRecallReaderExtras({ task_delivery_receipt: rawReceipt });
    const receipt = buildQaAnswerContextReceipt([{
      objectId: "root-a",
      content: "01234567890123456789",
      sourceSegments: [{ root_id: "root-a", source_version: "v1", content_digest: digest, char_start: 0, char_end: 20, start_byte: 0, end_byte: 20 }]
    }], extras);
    const altLine = receipt.context.split("\n").find((l) => l.startsWith("evidence_synthesis.relational_join.conditional_endpoint_alternatives="));
    expect(altLine).toBeDefined();
    expect(altLine).not.toContain("obs-uncovered");
    expect(receipt.context).toContain('unresolved.dropped_or_stale_observation_ids=["obs-stale-at-delivery"]');
    expect(receipt.context).toContain('unresolved.recoverable_observation_ids=["obs-1","obs-2"]');
  });

  it("preserves as_of_date cutoff on exact_count and enumerate objectives when qualifying_time_intervals is empty", async () => {
    const plan = parseNavigationPlan(
      JSON.stringify({
        objective_kind: "exact_count",
        as_of_date: "2023-06-01",
        qualifying_time_intervals: [],
        question_time_intervals: [],
        evidence_conditions: [],
        bridge_queries: [],
        directory_labels: [],
        subject_requirement: "attributed_match",
        include_hypothetical: false,
        premise_mode: "none",
        premise_descriptions: []
      }),
      "How many books had I read as of June 1, 2023?",
      new Set(),
      "2023-07-20T00:00:00.000Z"
    );
    expect(plan.objective).toEqual({ kind: "exact_count", as_of_iso: "2023-06-01T23:59:59.999Z" });
    expect(plan.temporalRequirement).toEqual({ kind: "any" });

    const openQaOverride = parseNavigationPlan(
      JSON.stringify({
        objective_kind: "open_qa",
        as_of_date: "2023-07-12",
        qualifying_time_intervals: [],
        question_time_intervals: [],
        bridge_queries: [],
        directory_labels: []
      }),
      "What did Ada say about the budget as of July 5, 2023?",
      new Set(),
      "2023-07-20T00:00:00.000Z"
    );
    expect(openQaOverride.objective).toEqual({ kind: "open_qa", as_of_iso: "2023-07-05T23:59:59.999Z" });

    const latestOverride = parseNavigationPlan(
      JSON.stringify({
        objective_kind: "latest",
        as_of_date: "2023-07-12",
        qualifying_time_intervals: [],
        question_time_intervals: [],
        bridge_queries: [],
        directory_labels: []
      }),
      "Where did Ada live as of July 5, 2023?",
      new Set(),
      "2023-07-20T00:00:00.000Z"
    );
    expect(latestOverride.objective).toEqual({ kind: "latest", as_of_iso: "2023-07-05T23:59:59.999Z" });

    const malformedFallback = parseNavigationPlan(
      "not valid json",
      "How many projects have I led as of July 5, 2023?",
      new Set(),
      "2023-08-01T00:00:00.000Z"
    );
    expect(malformedFallback.status).toBe("fallback");
    expect(malformedFallback.objective).toEqual({ kind: "open_qa", as_of_iso: "2023-07-05T23:59:59.999Z" });

    const threwFallback = await planPublicRecallNavigation({
      question: "How many projects have I led as of July 5, 2023?",
      questionDate: "2023/08/01 (Tue) 00:00",
      isoClock: "2023-08-01T00:00:00.000Z",
      initialRecall: {},
      chat: async () => { throw new Error("planner timeout"); }
    });
    expect(threwFallback.status).toBe("fallback");
    expect(threwFallback.objective).toEqual({ kind: "open_qa", as_of_iso: "2023-07-05T23:59:59.999Z" });
  });

  it("bounds question_time_intervals to observed workspace dates, normalizes named/assistant speakers, drops open_qa/latest identitySort, and enforces targetSubject", async () => {
    const plan = await planPublicRecallNavigation({
      question: "Where did Melanie adopt a dog?",
      questionDate: "2023-05-30",
      isoClock: "2023-05-30T00:00:00.000Z",
      initialRecall: {
        items: [{
          kind: "source_passage", rank: 1, label: "R01",
          source_time: { kind: "known", at: "2023-05-08T10:00:00.000Z" }, payload_available: true,
          fragments: [{ start_byte: 0, end_byte: 45, text: "User: Caroline: I visited an adoption agency." }]
        }]
      },
      chat: async () => JSON.stringify({
        question_time_intervals: [
          { start: "2023-06-02", end: "2023-06-04" },
          { start: "2020-01-01", end: "2020-12-31" },
          { start: "2023-05-20", end: "2023-06-02" }
        ],
        evidence_conditions: [
          { statement: "Melanie adopted a dog", speaker: "Caroline", anchors: ["adopt"] },
          { statement: "Shelter noted dog", speaker: "assistant", anchors: ["dog"] }
        ],
        bridge_queries: [], directory_labels: [],
        objective_kind: "open_qa", identity_sort: "entity",
        subject_requirement: "attributed_match", target_subject: "Melanie"
      })
    });
    expect(plan.queryCoordinates?.question_time?.intervals).toEqual([{ start: "2023-05-20", end: "2023-05-30" }]);
    expect(plan.queryCoordinates?.evidence_conditions?.map((c) => c.speaker)).toEqual(["user", "user"]);
    expect(plan.identitySort).toBeUndefined();
    expect(plan.targetSubject).toBe("melanie");

    const built = await buildTaskEvidenceProposals({
      question: "Where did Melanie adopt a dog?",
      questionDate: "2023-05-30",
      objective: plan.objective,
      subjectRequirement: plan.subjectRequirement,
      ...(plan.targetSubject === undefined ? {} : { targetSubject: plan.targetSubject }),
      menu: [
        { ref: "C01", spanId: "sp_1", startByte: 0, endByte: 45, deliveryId: "del-1", label: "R01", speaker: "Caroline", text: "User: Caroline: Looking at Happy Paws agency." },
        { ref: "C02", spanId: "sp_2", startByte: 0, endByte: 45, deliveryId: "del-1", label: "R02", speaker: "Caroline", text: "User: Caroline: Congrats Melanie on your dog!" }
      ],
      chat: async () => JSON.stringify({
        observations: [
          { ref: "C01", subject_match: "true", category_match: "true", entity_slug: "happy-paws" },
          { ref: "C02", subject_match: "true", category_match: "true", holder: "Melanie", entity_slug: "dog" }
        ]
      })
    });
    expect(built.request.observation_proposals?.map((p) => p.subject_match)).toEqual(["false", "true"]);
  });
});
