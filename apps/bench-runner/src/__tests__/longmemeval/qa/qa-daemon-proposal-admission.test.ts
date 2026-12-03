import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

const isolation = await vi.hoisted(async () => {
  const { installProviderFreeBoundary } = await import("../../../../../../scripts/test-support/provider-free/provider-free-boundary.js");
  return installProviderFreeBoundary();
});

import { mkdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import { renderPassageRecallText, SoulOpenPointerResponseSchema, SoulRecallPassageResponseSchema } from "@do-soul/alaya-protocol";
import { startBenchDaemon } from "../../../harness/daemon.js";
import { callMcpTool } from "../../../harness/daemon/runtime/daemon-mcp-support.js";
import { selectReaderCalculationDisclosure } from "../../../runs/qa/qa-answer-context.js";
import { scoreQaQuestion } from "../../../runs/qa/qa-harness.js";
import { runPublicQaNavigation } from "../../../runs/qa/qa-public-navigator.js";
import { planPublicRecallNavigation } from "../../../runs/qa/qa-contract-compiler.js";
import { inspectTaskDeliveryReceipt } from "../../../runs/qa/qa-receipt-feedback.js";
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

  it("offers the short answer from an actual issued adjacent-turn pointer response", async () => {
    const root = join(snap.root, "adjacent-answer");
    const configDirectoryRoot = join(root, "config");
    mkdirSync(configDirectoryRoot, { recursive: true });
    const clock = "2023-06-15T12:00:00Z";
    const daemon = await startBenchDaemon({
      dataDirRoot: join(root, "runtime"), configDirectoryRoot, workspaceId: "adjacent-answer-fixture",
      embeddingMode: "disabled", gardenCompute: "disabled", embeddingStartupProbe: "omit", fieldProjectionAdmissionMode: "explicit_checkpoint",
      hostSessionReceiptTime: clock
    });
    try {
      const capture = await daemon.captureHostSession({
        container: { scope: "session", id: "adjacent-dialogue" }, closes_tail: true,
        messages: ["How old was the child when he got the remote control car?", "七岁。"].map((content, position) => ({
          message_id: `message-${position}`, position, role: "user" as const, content,
          completeness: "complete" as const, fidelity: "original_bytes" as const, host_reported_at: clock
        }))
      }, {
        producer: "provider-free-fixture",
        binding: (request) => ({ namespace: "provider-free-fixture", workspace_id: request.workspace_id, producer: "provider-free-fixture", basis: "host_session" })
      });
      expect(capture.admitted_round_count).toBe(2);
      await daemon.checkpointFieldProjection();
      const { root_id, source_version, content_digest } = capture.message_sources![0]!.source;
      const action = { source_target: { root_kind: "source_record", root_id, source_version, content_digest },
        adjacent_turns: 1, response_view: "full", include_issued_spans: true };
      const pointer = SoulOpenPointerResponseSchema.parse(await callMcpTool(daemon.mcpClient, "soul.open_pointer", action));
      const neighbor = pointer.adjacent_context?.find((turn) => turn.relation === "next_round_in_session");
      expect(neighbor?.content).toContain("七岁。");
      const menu = collectCandidateSpanMenu([], [pointer], surfaceTokenSet("remote control car"), undefined, undefined, new Map([[pointer, action]]));
      expect(menu.find((entry) => entry.text.includes("七岁。"))).toMatchObject({
        sourceTarget: { root_id: capture.message_sources![1]!.source.root_id },
        spanId: neighbor?.issued_spans?.find((span) => span.kind === "exposure")?.span_id,
        adjacentContext: { relation: "next_round_in_session" }
      });
    } finally {
      await daemon.shutdown();
    }
  }, 60_000);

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
        menu,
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

  it("admits normalized slugs, time spans, and explicitly witnessed relation proposals through Daemon", async () => {
    const museumSnap = await ordinaryIndexedSnapshot(
      [
        "On June 5, I sketched at The Art Cube gallery.",
        "On June 9, I also visited the Natural History Museum and loved the Art Cube studio. The museum and the Art Cube were separate venues."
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
          menu,
          chat: async () => JSON.stringify({
            observations: [
              {
                ref: cubeMenu!.ref,
                subject_match: "true",
                category_match: "true",
                realization_state: "realized_current",
                actor: "User",
                entity_slug: "The Art Cube",
                bindings: { entity: "the_art_cube" },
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
        expect(built.request.equality_proposals?.[0]?.epistemic_status).toBe("conditional_hypothesis");

        const endpoints = await planPublicRecallNavigation({
          question: "How many days between my visit to The Art Cube and my visit to the Natural History Museum?",
          questionDate: "2023-06-15", initialRecall,
          chat: async () => JSON.stringify({ premise_mode: "endpoint_delta", premise_descriptions: [],
            evidence_conditions: [
              { statement: "Visited The Art Cube", speaker: "user", anchors: ["The Art Cube"] },
              { statement: "Visited the Natural History Museum", speaker: "user", anchors: ["Natural History Museum"] }
            ] })
        });
        expect(endpoints.premiseGoals?.map((g) => g.join_vars)).toEqual([undefined, undefined]);
        const delta = SoulRecallPassageResponseSchema.parse(await callMcpTool(daemon.mcpClient, "soul.recall", {
          ...baseArgs, include_issued_spans: false, task_evidence: {
            mode: "select", contract: { ...built.request.contract, objective: { kind: "open_qa" }, premise_goals: endpoints.premiseGoals },
            observation_proposals: built.request.observation_proposals!.slice(0, 2).map((p, i) => ({ ...p, goal_ids: [`g${i + 1}`] }))
          }
        })).task_delivery_receipt!;
        expect(delta.recoverable_observation_ids).toEqual(["prop-1", "prop-2"]);
        expect(delta.evidence_synthesis?.relational_join).toMatchObject({ joined_bindings: [], goal_pair_day_delta: 4 });

        const finalRecall = SoulRecallPassageResponseSchema.parse(
          await callMcpTool(daemon.mcpClient, "soul.recall", {
            ...baseArgs,
            include_issued_spans: false,
            task_evidence: built.request
          })
        );
        expect(finalRecall.task_delivery_receipt?.recoverable_observation_ids).toEqual(["prop-1", "prop-2", "prop-3"]);
        // Conditional same_as_ref across distinct slugs ("the-art-cube" vs "art-cube-studio") keeps [2, 3] bounds and does not merge confirmed_components.
        expect(finalRecall.task_delivery_receipt?.observed_count_bounds).toMatchObject({ min: 2, max: 3 });
        expect(finalRecall.task_delivery_receipt?.evidence_synthesis?.confirmed_components.map((c) => c.observation_ids)).toEqual([["prop-1"], ["prop-2"]]);
        expect(finalRecall.task_delivery_receipt?.evidence_synthesis?.candidate_components.map((c) => c.observation_ids)).toEqual([["prop-3"]]);

        // When two mentions share identical typed entity identity ("art-cube"), [2, 2] is structurally proven.
        const [cubeObs, museumObs, studioObs] = built.request.observation_proposals!;
        const structuralRecall = SoulRecallPassageResponseSchema.parse(
          await callMcpTool(daemon.mcpClient, "soul.recall", {
            ...baseArgs,
            include_issued_spans: false,
            task_evidence: {
              ...built.request,
              observation_proposals: [
                (() => { const { binding_assertions: _drop, ...rest } = cubeObs!; return { ...rest, canonical_key: "art-cube", bindings: { actor: "user", entity: "art-cube" } }; })(),
                museumObs!,
                { ...studioObs!, canonical_key: "art-cube", bindings: { actor: "user", entity: "art-cube" } }
              ]
            }
          })
        );
        expect(structuralRecall.task_delivery_receipt?.observed_count_bounds).toMatchObject({ min: 2, max: 2, bound_status: "exact_chromatic" });

        const distinction = "The museum and the Art Cube were separate venues.";
        const witness = menu.find((m) => m.text.includes(distinction));
        expect(witness).toBeDefined();
        const threshold = await buildTaskEvidenceProposals({
          question: "Did I visit at least two distinct venues?", questionDate: "2023-06-15T12:00:00Z",
          objective: { kind: "at_least_k", threshold_k: 2 }, identitySort: { kind: "entity" }, menu,
          chat: async () => JSON.stringify({
            observations: [
              { ref: cubeMenu!.ref, entity_slug: "The Art Cube" },
              { ref: museumMenu!.ref, entity_slug: "Natural History Museum" }
            ].map((obs) => ({ ...obs, subject_match: "true", category_match: "true", realization_state: "realized_historical" })),
            differences: [{ left_ref: cubeMenu!.ref, right_ref: museumMenu!.ref, support: [{ ref: witness!.ref, quote: distinction }] }]
          })
        });
        const thresholdReceipt = SoulRecallPassageResponseSchema.parse(await callMcpTool(daemon.mcpClient, "soul.recall", {
          ...baseArgs, task_evidence: threshold.request
        })).task_delivery_receipt!;
        expect(thresholdReceipt.recoverable_edge_ids).toContain("diff-1");
        expect(thresholdReceipt.recoverable_observation_ids).toEqual(["prop-1", "prop-2"]);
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
          menu,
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
                },
                { ref: fireMenu!.ref, actor: "Elena", bindings: { venue: "Art Cube", Venue: "Art+Cube", VENUE: "Art Cube" }, goal_ids: ["g2"] },
                { ref: fireMenu!.ref, bindings: Object.fromEntries(Array.from({ length: 17 }, (_, i) => [`role_${i}`, "x"])), goal_ids: ["g2"] }
              ]
            });
          }
        });

        expect(call2User).toContain("g1: Elena sketched pottery | join_vars=[venue] | output_vars=[venue] | required_bindings={\"actor\":\"elena\"}");
        expect(call2User).toContain("g2: Elena fired ceramics | join_vars=[venue] | output_vars=[venue] | required_bindings={\"actor\":\"elena\"}");
        expect(built.request.observation_proposals?.slice(0, 2).map((p) => p.bindings)).toEqual([
          { actor: "elena", venue: "art-cube" },
          { actor: "elena", venue: "art-cube" }
        ]);

        const [sketch, fire, spellingConflict, tooMany] = built.request.observation_proposals!;
        const partialPage = SoulRecallPassageResponseSchema.parse(await callMcpTool(daemon.mcpClient, "soul.recall", {
          ...baseArgs, include_issued_spans: false, task_evidence: {
            ...built.request, observation_proposals: [
              sketch, { ...fire, canonical_key: "art-cube", bindings: { actor: "elena", entity: "art-cube" } },
              { ...fire, observation_id: "contradiction", binding_assertions: { actor: "nora" } },
              spellingConflict, tooMany
            ],
            equality_proposals: [{ edge_id: "contradicted-edge", left_observation_id: sketch!.observation_id, right_observation_id: "contradiction" }]
          }
        }));
        const partial = partialPage.task_delivery_receipt!;
        expect(renderPassageRecallText(partialPage)).toContain("rejected_proposals=3");
        expect(partial.rejected_observation_proposals).toEqual([
          { observation_id: "contradiction", reason: "conflicting_bindings" },
          { observation_id: "prop-3", reason: "conflicting_bindings" },
          { observation_id: "prop-4", reason: "too_many_bindings" }
        ]);
        expect(partial.recoverable_observation_ids).toEqual(["prop-1", "prop-2"]);
        expect(partial.recoverable_edge_ids).not.toContain("contradicted-edge");
        expect(partial.evidence_synthesis?.relational_join?.joined_bindings).toEqual([]);
        expect(partial.evidence_synthesis?.relational_join?.partial_bindings).toContainEqual(expect.objectContaining({
          goal_id: "g2", status: "candidate", missing_vars: ["venue"]
        }));
        expect(partial.unresolved_residuals).toContainEqual(expect.objectContaining({ kind: "unwitnessed_premise_goal", goal_id: "g2" }));

        const finalRecall = SoulRecallPassageResponseSchema.parse(
          await callMcpTool(daemon.mcpClient, "soul.recall", {
            ...baseArgs,
            include_issued_spans: false,
            task_evidence: { ...built.request, observation_proposals: [{ ...sketch, binding_assertions: { venue: "ART_CUBE" } }, fire] }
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

  it("executes live-Daemon Round-1 receipt next_actions through runPublicQaNavigation into Round-2 recall, open_pointer, Call-2b grounding, and joined Round-2 receipt", async () => {
    const fillerDocs = Array.from({ length: 24 }, (_, idx) => `Routine studio note #${idx + 1}: weekday open log.`);
    const doc0 = "On June 5, Elena sketched pottery at The Art Cube venue.";
    const doc1 = "The Art Cube facility notice. " + "Routine annex detail. ".repeat(60) + "The Art Cube operates every Friday for electric kiln work.";
    const allDocs = [doc0, ...fillerDocs, doc1];
    const liveSnap = await ordinaryIndexedSnapshot(allDocs, {
      dates: allDocs.map((_, idx) => (idx === allDocs.length - 1 ? "2023/06/09 (Fri) 14:00" : "2023/06/05 (Mon) 10:00")),
      vectors: allDocs.map((_, idx) => (idx === allDocs.length - 1 ? [0, -1, 0] : [0, 1, 0]))
    });
    try {
      await withSemanticChainDaemon(liveSnap.config, join(liveSnap.root, "daemon-live-receipt-loop"), async (daemon) => {
        const call2Prompts: string[] = [];
        const earlyTaskReceipts: Array<ReturnType<typeof SoulRecallPassageResponseSchema.parse>["task_delivery_receipt"]> = [];
        const round1TaskReceipts: Array<ReturnType<typeof SoulRecallPassageResponseSchema.parse>["task_delivery_receipt"]> = [];
        const round1Responses: unknown[] = [];
        const round2RecallResponses: unknown[] = [];
        const round2OpenCalls: Array<{ args: Record<string, unknown>; response: unknown }> = [];
        let sawRound1Receipt = false;

        const nav = await runPublicQaNavigation({
          question: "What weekday is Elena's pottery venue open?",
          questionDate: "2023-06-15T12:00:00Z",
          isoClock: "2023-06-15T12:00:00Z",
          chat: async (_sys, user) => {
            if (user.includes("Directory lines:")) {
              return JSON.stringify({
                question_time_intervals: [],
                evidence_conditions: [],
                bridge_queries: ["Elena pottery"],
                directory_labels: [],
                objective_kind: "open_qa",
                identity_sort: "entity",
                subject_requirement: "attributed_match",
                target_subject: "Elena",
                premise_goals: [
                  {
                    goal_id: "g1",
                    join_vars: ["venue"],
                    required_bindings: { actor: "elena" },
                    predicate: "Elena sketched pottery"
                  },
                  {
                    goal_id: "g2",
                    join_vars: ["venue"],
                    output_vars: ["weekday"],
                    focus_tokens: ["hours"],
                    predicate: "venue operating hours"
                  }
                ]
              });
            }
            if (user.includes("Candidate spans:")) {
              call2Prompts.push(user);
              if (user.includes("[Receipt gaps]")) {
                const kilnLine = user.split("\n").find((l) => l.includes("electric kiln work")) ?? "[C01]";
                const kilnRef = /^\[(C\d+)/u.exec(kilnLine)?.[1] ?? "C01";
                return JSON.stringify({
                  directory_refs: [],
                  followup_queries: [],
                  observations: [
                    {
                      ref: kilnRef,
                      subject_match: "true",
                      category_match: "true",
                      realization_state: "realized_current",
                      weekday: "Friday",
                      bindings: { venue: "Art Cube", weekday: "Friday" },
                      goal_ids: ["g2"]
                    }
                  ]
                });
              }
              const sketchLine = user.split("\n").find((l) => l.includes("Elena sketched pottery")) ?? "[C01]";
              const sketchRef = /^\[(C\d+)/u.exec(sketchLine)?.[1] ?? "C01";
              return JSON.stringify({
                directory_refs: [],
                followup_queries: [],
                observations: [
                  {
                    ref: sketchRef,
                    subject_match: "true",
                    category_match: "true",
                    realization_state: "realized_current",
                    actor: "Elena",
                    bindings: { venue: "Art Cube" },
                    goal_ids: ["g1"]
                  }
                ]
              });
            }
            return JSON.stringify({ hits: [] });
          },
          runRecall: async (args) => {
            const resp = await callMcpTool(daemon.mcpClient, "soul.recall", args);
            if (args.task_evidence !== undefined) {
              const te = args.task_evidence as {
                max_delivery_bytes?: number; bridge_hints?: unknown[]; observation_proposals?: unknown[];
                contract?: { target_subject?: string };
              };
              expect(te.max_delivery_bytes).toBe(36_864);
              if (te.observation_proposals === undefined || te.observation_proposals.length === 0) {
                expect(te.bridge_hints?.length).toBeGreaterThan(0);
              }
              expect(te.contract?.target_subject).toMatch(/elena/iu);
              const parsed = SoulRecallPassageResponseSchema.parse(resp);
              if (te.observation_proposals === undefined || te.observation_proposals.length === 0) {
                earlyTaskReceipts.push(parsed.task_delivery_receipt);
              } else if (!sawRound1Receipt) {
                sawRound1Receipt = true;
                round1TaskReceipts.push(parsed.task_delivery_receipt);
                round1Responses.push(resp);
              }
            } else if (sawRound1Receipt) {
              round2RecallResponses.push(resp);
            }
            return resp;
          },
          runOpenPointer: async (args) => {
            const resp = await callMcpTool(daemon.mcpClient, "soul.open_pointer", args);
            if (sawRound1Receipt) round2OpenCalls.push({ args, response: resp });
            return resp;
          }
        });

        expect(earlyTaskReceipts).toHaveLength(1);
        expect(earlyTaskReceipts[0]?.recoverable_observation_ids).toEqual([]);
        expect(round1TaskReceipts).toHaveLength(1);
        const r1Receipt = round1TaskReceipts[0]!;
        expect(r1Receipt).toBeDefined();
        expect(r1Receipt.semantic_status).toBe("partial_with_bounds");
        expect(r1Receipt.recoverable_observation_ids).toEqual(["prop-1"]);
        // Core's native Round-1 observation loop either settles the join-counterpart bridge directly
        // (delivering the anti-correlated notice inside Round 1) or emits a bridge_recall next_action.
        const r1DeliveredNotice = JSON.stringify(round1Responses).includes("electric kiln work");
        const r1EmittedBridge = inspectTaskDeliveryReceipt({ task_delivery_receipt: r1Receipt }).nextActions.some((a) => a.kind === "bridge_recall");
        expect(r1DeliveredNotice || r1EmittedBridge).toBe(true);
        expect(r1Receipt.resource_vector.open_actions_taken).toBeGreaterThanOrEqual(1);
        expect([...round1Responses, ...round2RecallResponses, ...round2OpenCalls.map((c) => c.response)]
          .some((r) => JSON.stringify(r).includes("electric kiln work"))).toBe(true);

        expect(call2Prompts).toHaveLength(2);
        expect(call2Prompts[0]).not.toContain("electric kiln work");
        expect(call2Prompts[1]).toContain("[Receipt gaps]");
        expect(call2Prompts[1]).toContain("missing_premise_goals=g2(unwitnessed)");
        expect(call2Prompts[1]).toContain("electric kiln work");

        const finalParsed = SoulRecallPassageResponseSchema.parse(nav.finalRecall);
        expect(finalParsed.task_delivery_receipt?.recoverable_observation_ids).toEqual(["prop-1", "prop-2"]);
        expect(finalParsed.task_delivery_receipt?.evidence_synthesis?.relational_join?.goal_satisfaction).toEqual([
          expect.objectContaining({ goal_id: "g1", status: "witnessed" }),
          expect.objectContaining({ goal_id: "g2", status: "witnessed" })
        ]);
        expect(finalParsed.task_delivery_receipt?.evidence_synthesis?.relational_join?.joined_bindings).toEqual([
          { venue: "art-cube" }
        ]);

        const reader = await scoreQaQuestion({
          questionId: "pottery-hours", questionType: "multi-session", isAbstention: false,
          question: "What weekday is Elena's pottery venue open?", questionDate: "2023-06-15T12:00:00Z",
          goldAnswer: "Friday", delivered: nav.distilledPassages,
          calculation: selectReaderCalculationDisclosure(nav.finalRecall)
        }, async (_system, prompt) => {
          expect(prompt).toContain("[Public calculation]");
          expect(prompt).toContain(doc0);
          expect(prompt).toContain("The Art Cube operates every Friday for electric kiln work.");
          expect(prompt).toContain('relational_join.joined_bindings=[{"venue":"art-cube"}]');
          return "Friday";
        }, async () => "yes");
        expect(reader.calculationDisclosed).toBe(true);
      });
    } finally {
      rmSync(liveSnap.root, { recursive: true, force: true });
    }
  }, 60_000);
});
