import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

const isolation = await vi.hoisted(async () => {
  const { installProviderFreeBoundary } = await import("../../../../../../scripts/test-support/provider-free/provider-free-boundary.js");
  return installProviderFreeBoundary();
});

import { rmSync } from "node:fs";
import { join } from "node:path";
import { SoulRecallPassageResponseSchema } from "@do-soul/alaya-protocol";
import { callMcpTool } from "../../../harness/daemon/runtime/daemon-mcp-support.js";
import { planPublicRecallNavigation } from "../../../runs/qa/qa-contract-compiler.js";
import { collectCandidateSpanMenu, surfaceTokenSet } from "../../../runs/qa/qa-span-menu.js";
import { buildTaskEvidenceProposals } from "../../../runs/qa/qa-task-evidence-proposals.js";
import { withSemanticChainDaemon } from "../../../runs/recall-measurement/contract.js";
import { ordinaryIndexedSnapshot, simulateIndexedQueryPreparation } from "../../runs/recall-measurement/ordinary-indexed-snapshot.test-support.js";

describe("integrated caller-to-daemon proposal operand admission", () => {
  let snap: Awaited<ReturnType<typeof ordinaryIndexedSnapshot>>;

  beforeAll(async () => {
    simulateIndexedQueryPreparation();
    snap = await ordinaryIndexedSnapshot(
      [
        "I ran 5km this morning, walked .5 km to the cafe, and donated 1e3 USD to the shelter.",
        "Purchased 2 laptops last week for the team."
      ],
      { dates: ["2023/06/12 (Mon) 08:30", "2023/06/12 (Mon) 10:00"] }
    );
  }, 60_000);

  afterAll(() => {
    vi.restoreAllMocks();
    if (snap !== undefined) rmSync(snap.root, { recursive: true, force: true });
    isolation.restore();
    expect(isolation.violations).toEqual([]);
  });

  it("admits 5km and 1e3 end-to-end while stripping contradicted singular_instance and preserving multi-day last week", async () => {
    await withSemanticChainDaemon(snap.config, join(snap.root, "daemon-admission"), async (daemon) => {
      const baseArgs = {
        query: "5kmshelter donated 1e3 USD Purchased laptops last week",
        max_results: 24,
        scope_class: "project",
        enumeration_policy: "native_query",
        result_kind_view: "source_only",
        response_view: "passage",
        include_issued_spans: true,
        protocol_version: 1,
        supports_source_evidence: true
      };
      const initialRecall = await callMcpTool(daemon.mcpClient, "soul.recall", baseArgs);
      const focus = surfaceTokenSet("ran 5km donated 1e3 USD shelter Purchased laptops last week");
      const menu = collectCandidateSpanMenu([initialRecall], [], focus);
      const kmMenu = menu.find((m) => m.text.includes("5km") && m.text.includes("1e3"));
      const laptopMenu = menu.find((m) => m.text.includes("Purchased 2 laptops"));
      expect(kmMenu).toBeDefined();
      expect(laptopMenu).toBeDefined();

      const built = await buildTaskEvidenceProposals({
        question: "How far did I run, how much did I donate, and when did I purchase laptops?",
        questionDate: "2023-06-15T12:00:00Z",
        objective: { kind: "open_qa" },
        identitySort: { kind: "entity" },
        subjectRequirement: "attributed_match",
        priorQueries: ["5km 1e3 laptops"],
        menu,
        dirMenu: [],
        chat: async () => JSON.stringify({
          directory_refs: [],
          followup_queries: [],
          observations: [
            {
              ref: kmMenu!.ref,
              subject_match: "true",
              category_match: "true",
              realization_state: "realized_current",
              entity_slug: "morning-run",
              measure: { value: 5, unit: "km", kind: "extensive" },
              value_quote: "5km"
            },
            {
              ref: kmMenu!.ref,
              subject_match: "true",
              category_match: "true",
              realization_state: "realized_current",
              entity_slug: "cafe-walk",
              measure: { value: 0.5, unit: "km", kind: "extensive" },
              value_quote: ".5 km"
            },
            {
              ref: kmMenu!.ref,
              subject_match: "true",
              category_match: "true",
              realization_state: "realized_current",
              entity_slug: "shelter-donation",
              measure: { value: 1000, unit: "USD", kind: "extensive" },
              value_quote: "1e3 USD"
            },
            {
              ref: laptopMenu!.ref,
              subject_match: "true",
              category_match: "true",
              realization_state: "realized_current",
              entity_slug: "team-laptops",
              event_start_date: "2023-05-30",
              event_end_date: "2023-06-11",
              time_quote: "last week",
              measure: { value: 1, unit: "laptop", kind: "extensive", basis: "singular_instance" },
              value_quote: "Purchased"
            }
          ]
        })
      });

      expect(built.count).toBe(4);
      const laptopProp = built.request.observation_proposals?.find((p) => p.canonical_key === "team-laptops");
      expect(laptopProp?.measure).toBeUndefined();
      expect(laptopProp?.effective_at_iso).toBeUndefined();
      expect(laptopProp?.temporal_reading).toMatchObject({
        kind: "interval",
        start_iso: "2023-05-30T00:00:00.000Z",
        end_iso: "2023-06-11T23:59:59.999Z",
        caller_time_quote: "last week"
      });

      const finalRecall = SoulRecallPassageResponseSchema.parse(
        await callMcpTool(daemon.mcpClient, "soul.recall", {
          ...baseArgs,
          include_issued_spans: false,
          task_evidence: built.request
        })
      );
      expect(finalRecall.task_delivery_receipt?.recoverable_observation_ids).toEqual(["prop-1", "prop-2", "prop-3", "prop-4"]);
      const sums = finalRecall.task_delivery_receipt?.evidence_synthesis?.extensive_sums ?? [];
      expect(sums).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ unit: "km", total: 5.5 }),
          expect.objectContaining({ unit: "USD", total: 1000 })
        ])
      );
      const laptopComp = finalRecall.task_delivery_receipt?.evidence_synthesis?.confirmed_components?.find((c) => c.canonical_key === "team-laptops");
      expect(laptopComp?.resolved_interval).toMatchObject({
        start_iso: "2023-05-30T00:00:00.000Z",
        end_iso: "2023-06-11T23:59:59.999Z"
      });

      // Direct MCP proposal adversarial check: fake caller_time_quote="2" on "Purchased 2 laptops" cannot hide "2" from singular_instance=1.
      const adversarialRecall = SoulRecallPassageResponseSchema.parse(
        await callMcpTool(daemon.mcpClient, "soul.recall", {
          ...baseArgs,
          include_issued_spans: false,
          task_evidence: {
            mode: "select",
            contract: { objective: { kind: "open_qa" }, identity_sort: { kind: "entity" }, subject_requirement: "attributed_match" },
            observation_proposals: [
              {
                observation_id: "adv-fake-time-quote",
                delivery_id: laptopMenu!.deliveryId,
                label: laptopMenu!.label,
                mention_span_id: laptopMenu!.spanId,
                exposure_start_byte: laptopMenu!.startByte,
                exposure_end_byte: laptopMenu!.endByte,
                canonical_key: "fake-singular",
                subject_match: "true",
                category_match: "true",
                realization_state: "realized_current",
                temporal_reading: {
                  kind: "interval",
                  start_iso: "2023-06-06T00:00:00.000Z",
                  end_iso: "2023-06-06T23:59:59.999Z",
                  time_span_id: laptopMenu!.spanId,
                  caller_time_quote: "2"
                },
                measure: { value: 1, unit: "laptop", kind: "extensive", basis: "singular_instance" }
              }
            ]
          }
        })
      );
      expect(adversarialRecall.task_delivery_receipt?.recoverable_observation_ids ?? []).toEqual([]);
    });
  }, 60_000);

  it("admits normalized multi-word slugs, same-slice sibling time_span_id, and cross-slice same_as_ref equality_proposals through Daemon", async () => {
    const museumSnap = await ordinaryIndexedSnapshot(
      [
        "On June 5, I sketched at The Art Cube gallery.",
        "On June 9, I also visited the Natural History Museum and loved the Art Cube studio."
      ],
      { dates: ["2023/06/05 (Mon) 10:00", "2023/06/09 (Fri) 14:00"] }
    );
    try {
      await withSemanticChainDaemon(museumSnap.config, join(museumSnap.root, "daemon-eq"), async (daemon) => {
        const baseArgs = {
          query: "Art Cube gallery Natural History Museum sketched",
          max_results: 24,
          scope_class: "project",
          enumeration_policy: "native_query",
          result_kind_view: "source_only",
          response_view: "passage",
          include_issued_spans: true,
          protocol_version: 1,
          supports_source_evidence: true
        };
        const initialRecall = await callMcpTool(daemon.mcpClient, "soul.recall", baseArgs);
        const menu = collectCandidateSpanMenu([initialRecall], [], surfaceTokenSet("Art Cube Natural History Museum sketched"));
        const cubeMenu = menu.find((m) => m.text.includes("The Art Cube"));
        const museumMenu = menu.find((m) => m.text.includes("Natural History Museum"));
        expect(cubeMenu).toBeDefined();
        expect(museumMenu).toBeDefined();

        const built = await buildTaskEvidenceProposals({
          question: "How many distinct venues did I visit in June?",
          questionDate: "2023-06-15T12:00:00Z",
          objective: { kind: "exact_count" },
          identitySort: { kind: "entity" },
          subjectRequirement: "attributed_match",
          temporalRequirement: {
            kind: "within_window",
            start_iso: "2023-06-01T00:00:00.000Z",
            end_iso: "2023-06-15T23:59:59.999Z",
            intervals: [{ start_iso: "2023-06-01T00:00:00.000Z", end_iso: "2023-06-15T23:59:59.999Z" }],
            interpretation_clock: "2023-06-15T12:00:00Z"
          },
          priorQueries: ["Art Cube Natural History Museum"],
          menu,
          dirMenu: [],
          chat: async () => JSON.stringify({
            observations: [
              {
                ref: cubeMenu!.ref,
                subject_match: "true",
                category_match: "true",
                realization_state: "realized_current",
                actor: "User",
                entity_slug: "The Art Cube",
                event_start_date: "2023-06-05",
                event_end_date: "2023-06-05",
                time_quote: "June 5"
              },
              {
                ref: museumMenu!.ref,
                subject_match: "true",
                category_match: "true",
                realization_state: "realized_current",
                actor: "User",
                entity_slug: "Natural History Museum",
                event_start_date: "2023-06-09",
                event_end_date: "2023-06-09",
                time_quote: "June 9"
              },
              {
                ref: museumMenu!.ref,
                subject_match: "true",
                category_match: "true",
                realization_state: "realized_current",
                actor: "User",
                entity_slug: "Art Cube Studio",
                same_as_ref: cubeMenu!.ref
              }
            ]
          })
        });

        expect(built.request.observation_proposals?.map((p) => p.canonical_key)).toEqual([
          "the-art-cube",
          "natural-history-museum",
          "art-cube-studio"
        ]);
        expect(built.request.equality_proposals).toHaveLength(1);

        const finalRecall = SoulRecallPassageResponseSchema.parse(
          await callMcpTool(daemon.mcpClient, "soul.recall", {
            ...baseArgs,
            include_issued_spans: false,
            task_evidence: built.request
          })
        );
        expect(finalRecall.task_delivery_receipt?.recoverable_observation_ids).toEqual(["prop-1", "prop-2", "prop-3"]);
        // Cross-slice equality_proposals contracts prop-1 (the-art-cube) and prop-3 (art-cube-studio) into 2 distinct venues instead of 3!
        expect(finalRecall.task_delivery_receipt?.observed_count_bounds).toMatchObject({ min: 2, max: 2, bound_status: "exact_chromatic" });
      });
    } finally {
      rmSync(museumSnap.root, { recursive: true, force: true });
    }
  }, 60_000);

  it("formats custom premise_goals variables for Call 2, emits custom bindings, and witnesses the joined venue on Daemon admission", async () => {
    const venueSnap = await ordinaryIndexedSnapshot(
      [
        "On June 5, Elena sketched pottery at The Art Cube.",
        "On June 9, Elena fired ceramics at The Art Cube."
      ],
      { dates: ["2023/06/05 (Mon) 10:00", "2023/06/09 (Fri) 14:00"] }
    );
    try {
      await withSemanticChainDaemon(venueSnap.config, join(venueSnap.root, "daemon-premise-venue"), async (daemon) => {
        const baseArgs = {
          query: "Elena sketched pottery fired ceramics Art Cube",
          max_results: 24,
          scope_class: "project",
          enumeration_policy: "native_query",
          result_kind_view: "source_only",
          response_view: "passage",
          include_issued_spans: true,
          protocol_version: 1,
          supports_source_evidence: true
        };
        const initialRecall = await callMcpTool(daemon.mcpClient, "soul.recall", baseArgs);
        const plan = await planPublicRecallNavigation({
          question: "Where did Elena sketch pottery and fire ceramics?",
          questionDate: "2023-06-15T12:00:00Z",
          initialRecall,
          chat: async () => JSON.stringify({
            bridge_queries: [],
            directory_labels: [],
            objective_kind: "open_qa",
            premise_goals: [
              {
                goal_id: "g1",
                join_vars: ["venue"],
                output_vars: ["venue"],
                required_bindings: { actor: "elena" },
                predicate: "Elena sketched pottery"
              },
              {
                goal_id: "g2",
                join_vars: ["venue"],
                output_vars: ["venue"],
                required_bindings: { actor: "elena" },
                predicate: "Elena fired ceramics"
              }
            ]
          })
        });

        const menu = collectCandidateSpanMenu([initialRecall], [], surfaceTokenSet("Elena sketched pottery fired ceramics Art Cube"));
        const sketchMenu = menu.find((m) => m.text.includes("sketched pottery"));
        const fireMenu = menu.find((m) => m.text.includes("fired ceramics"));
        expect(sketchMenu).toBeDefined();
        expect(fireMenu).toBeDefined();

        let call2User = "";
        const built = await buildTaskEvidenceProposals({
          question: "Where did Elena sketch pottery and fire ceramics?",
          questionDate: "2023-06-15T12:00:00Z",
          objective: plan.objective,
          premiseGoals: plan.premiseGoals,
          premiseDescriptions: plan.premiseDescriptions,
          priorQueries: ["Elena sketched pottery fired ceramics Art Cube"],
          menu,
          dirMenu: [],
          chat: async (_sys, user) => {
            call2User = user;
            return JSON.stringify({
              observations: [
                {
                  ref: sketchMenu!.ref,
                  subject_match: "true",
                  category_match: "true",
                  realization_state: "realized_current",
                  actor: "Elena",
                  bindings: { venue: "Art Cube" },
                  goal_ids: ["g1"]
                },
                {
                  ref: fireMenu!.ref,
                  subject_match: "true",
                  category_match: "true",
                  realization_state: "realized_current",
                  actor: "Elena",
                  bindings: { venue: "Art Cube" },
                  goal_ids: ["g2"]
                }
              ]
            });
          }
        });

        expect(call2User).toContain("g1: Elena sketched pottery | join_vars=[venue] | output_vars=[venue] | required_bindings={\"actor\":\"elena\"}");
        expect(call2User).toContain("g2: Elena fired ceramics | join_vars=[venue] | output_vars=[venue] | required_bindings={\"actor\":\"elena\"}");
        expect(built.request.observation_proposals?.map((p) => p.bindings)).toEqual([
          { actor: "elena", venue: "art-cube" },
          { actor: "elena", venue: "art-cube" }
        ]);

        const finalRecall = SoulRecallPassageResponseSchema.parse(
          await callMcpTool(daemon.mcpClient, "soul.recall", {
            ...baseArgs,
            include_issued_spans: false,
            task_evidence: built.request
          })
        );
        expect(finalRecall.task_delivery_receipt?.recoverable_observation_ids).toEqual(["prop-1", "prop-2"]);
        expect(finalRecall.task_delivery_receipt?.evidence_synthesis?.relational_join?.goal_satisfaction).toEqual([
          expect.objectContaining({ goal_id: "g1", status: "witnessed" }),
          expect.objectContaining({ goal_id: "g2", status: "witnessed" })
        ]);
        expect(finalRecall.task_delivery_receipt?.evidence_synthesis?.relational_join?.joined_bindings).toEqual([
          expect.objectContaining({ venue: "art-cube" })
        ]);
      });
    } finally {
      rmSync(venueSnap.root, { recursive: true, force: true });
    }
  }, 60_000);
});
