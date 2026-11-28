import { describe, expect, it } from "vitest";
import {
  SourceSemanticNominationOccurrenceSchema,
  SourceSemanticResourceLedger,
  sourceGoldRootIdentity,
  sourceIndexProfileId,
  type SourceIndexAcquisitionInput,
  type SourceIndexQueryRepository,
  type SourceIndexVectorRead,
  type TaskContract
} from "@do-soul/alaya-protocol";
import {
  admitGroundedObservation,
  advanceTaskObservationSession,
  buildExhaustedScopeCertificate,
  createTaskObservationSession,
  extractDiscourseTurnSignals,
  planTaskObservations,
  rankDiscourseHypergraphNeighbors,
  reduceTaskEvidence,
  requireHostSpan,
  SourceIndexAcquisition
} from "../../../index.js";
import { orderNativeFieldAccess, type NativeRouteLane } from "../../../recall/runtime/native-route-opportunity.js";
import { configuration, fieldSha256 } from "../../../../../storage/src/__tests__/repos/source-index/source-index-fixture.js";
import { digest } from "../../source-index/source-index-acquisition-fixture.js";
import { templateBudget, templateStatement } from "../../source-index/source-template-fixture.js";
import { admitObs, catWith, contractFor, makeExp } from "./task-selector-fixtures.js";

describe("WP-C Discourse Hypergraph, Dual-Lane Nomination & Multi-Action Observation Planner", () => {
  it("promotes Q&A prompt-reply and compact anaphoric antecedent turns above uncoupled drift and beats degree-matched Shuffle", () => {
    const turns = new Map([
      ["anchor-prompt", extractDiscourseTurnSignals("anchor-prompt", "User: Joanna: Have you tried any new ice cream recipes?", 56)],
      ["anchor-flat", extractDiscourseTurnSignals("anchor-flat", "User: Joanna: I went to the park yesterday afternoon.", 54)],
      ["reply-gold", extractDiscourseTurnSignals("reply-gold", "User: Nate: I whipped up some chocolate and vanilla swirl.", 58)],
      ["drift-same-speaker", extractDiscourseTurnSignals("drift-same-speaker", "User: Joanna: Also bought groceries on the way back.", 53)],
      ["reply-2hop", extractDiscourseTurnSignals("reply-2hop", "User: Joanna: That swirl sounds delicious!", 42)]
    ]);
    const edges = [
      { from_root_id: "anchor-flat", to_root_id: "drift-same-speaker", relation_kind: "next_round_in_session" as const, grade: 900 },
      { from_root_id: "anchor-prompt", to_root_id: "reply-gold", relation_kind: "next_round_in_session" as const, grade: 900 },
      { from_root_id: "reply-gold", to_root_id: "reply-2hop", relation_kind: "next_round_in_session" as const, grade: 900 }
    ];
    const ranked = rankDiscourseHypergraphNeighbors({
      anchors: [
        { root_id: "anchor-flat", anchor_rank: 0, base_grade: 960 },
        { root_id: "anchor-prompt", anchor_rank: 1, base_grade: 960 }
      ],
      turns,
      edges,
      exclude: new Set(["anchor-flat", "anchor-prompt"]),
      limit: 3
    });
    expect(ranked[0]?.root_id).toBe("reply-gold");
    expect(ranked[0]?.coupling).toBe("qa_prompt_reply");
    expect(ranked.map((r) => r.root_id)).toEqual(["reply-gold", "drift-same-speaker", "reply-2hop"]);
  });

  it("reaches four turns with monotone path grades and excludes paths past the selected limit", () => {
    const edges = Array.from({ length: 5 }, (_, i) => ({
      from_root_id: `turn-${i}`, to_root_id: `turn-${i + 1}`,
      relation_kind: "next_round_in_session" as const, grade: i === 0 ? 850 : 930
    }));
    const input = {
      anchors: [{ root_id: "turn-0", anchor_rank: 0 }],
      turns: new Map(), edges, exclude: new Set(["turn-0"]), limit: 10
    };
    const sequence = rankDiscourseHypergraphNeighbors(input);
    expect(sequence.map(({ root_id, min_hop_distance }) => [root_id, min_hop_distance])).toEqual([
      ["turn-1", 1], ["turn-2", 2], ["turn-3", 3], ["turn-4", 4]
    ]);
    expect(sequence.map(({ grade }) => grade)).toEqual([850, 820, 790, 760]);
    expect(rankDiscourseHypergraphNeighbors({ ...input, max_hops: 2 }).map(({ root_id }) => root_id))
      .toEqual(["turn-1", "turn-2"]);
  });

  it("reserves raw-window vector nominations in passage dualLaneVector mode when auxiliary statements crowd best", () => {
    const empty = { work: 0, memory_bytes: 0, native_bytes: 0, sql_internal_work: "unknown" as const };
    const lexicalRows = Array.from({ length: 8 }, (_, i) => templateStatement(`lex-${i}`));
    const stmtRows = Array.from({ length: 12 }, (_, i) => templateStatement(`stmt-${i}`));
    const rawWinner = templateStatement("raw-dialogue-winner");
    const config = configuration({ dimensions: 2, window_bytes: 8 });
    const profileId = sourceIndexProfileId(config.profile, fieldSha256);
    const binding = {
      workspace_id: "workspace-template", selection_revision: 1, config_id: "cfg-1",
      profile_id: profileId, generation_id: "gen-dual", source_epoch: 1, dimensions: 2
    };
    const candidates: SourceIndexVectorRead["candidates"] = [
      ...stmtRows.map((row, i) => ({
        source: row.statement.source,
        window: { window_id: digest(`ws-${i}`), start_byte: 0, end_byte: 8, content_digest: `sha256:${"a".repeat(64)}` },
        embedding: Float32Array.of(0.99 - i * 0.005, 0.05)
      })),
      {
        source: rawWinner.source,
        window: { window_id: digest("wr-win"), start_byte: 0, end_byte: 8, content_digest: `sha256:${"b".repeat(64)}` },
        embedding: Float32Array.of(0.82, 0.05)
      }
    ];
    const repository: SourceIndexQueryRepository = {
      readLexicalCandidates: (_ws, _q, limit) => ({
        completion: "complete", reason: null, resources: empty, resource_refusal: null, index_coverage: "partial", limitations: [], tokenization: null,
        candidates: lexicalRows.slice(0, limit).map((r, idx) => ({ source: r.source, lexical: { lane: "unicode61", rank: idx + 1, lane_rank: idx + 1, bm25: -1 } }))
      }),
      readVectorCandidates: () => ({
        completion: "complete", reason: null, candidates, resources: empty, state: { status: "ready", binding },
        resource_refusal: null, cursor: null, inspected: candidates.length, invalid: 0
      }),
      admitQueryCandidate: () => ({ status: "ready", scope_class: "project", resources: empty })
    };
    const input: SourceIndexAcquisitionInput = {
      workspace_id: "workspace-template", navigation_text: "dance",
      allowance: { max_attempts: 32, max_roots: 8, max_vector_windows: 64 },
      budget: templateBudget,
      vector: { status: "available", profile: config.profile, profile_id: profileId, input_digest: digest("dance"), embedding: Float32Array.of(1, 0) }
    };
    const acquisition = new SourceIndexAcquisition(repository, fieldSha256);
    const singleLane = acquisition.nominateWithWitness(input, () => "admitted", "original", undefined, undefined, undefined, undefined, 0, false);
    const dualLane = acquisition.nominateWithWitness(input, () => "admitted", "original", undefined, undefined, undefined, undefined, 0, true);
    expect(singleLane.result.nominations.map((n) => n.source.source_id)).not.toContain("raw-dialogue-winner");
    expect(dualLane.result.nominations.map((n) => n.source.source_id)).toContain("raw-dialogue-winner");
    // Slot 2 (R02) still preserves the overall top mixed/statement winner!
    expect(dualLane.result.nominations[1]?.source.source_id).toBe("stmt-0");
    // Slot 4 (R04) rescues the #1 raw conversational root!
    expect(dualLane.result.nominations[3]?.source.source_id).toBe("raw-dialogue-winner");

    // Regression: dual-lane vector witness occurrences must have strictly increasing >= 1 native_rank in orderNativeFieldAccess
    for (const occ of dualLane.witness) {
      expect(Number.isSafeInteger(occ.route.native_rank) && occ.route.native_rank >= 1).toBe(true);
      if (occ.source.auxiliary === undefined) {
        expect(() => SourceSemanticNominationOccurrenceSchema.parse(occ)).not.toThrow();
      }
    }
    const vectorOccurrences = dualLane.witness.filter((occ) => occ.route.kind === "vector");
    expect(vectorOccurrences.map((occ) => occ.route.native_rank)).toEqual([1, 2, 3, 4]);
    expect(vectorOccurrences[1]?.source.source_id).toBe("raw-dialogue-winner");
    expect(vectorOccurrences[2]?.source.source_id).toBe("stmt-1");

    const scope = digest("dance");
    const lexLane = dualLane.witness
      .filter((occ) => occ.route.kind === "lexical")
      .map((occ) => ({ reference: occ.reference, root_key: sourceGoldRootIdentity(occ.source.target), native_rank: occ.route.native_rank }));
    const vecLane = vectorOccurrences
      .map((occ) => ({ reference: occ.reference, root_key: sourceGoldRootIdentity(occ.source.target), native_rank: occ.route.native_rank }));
    const lanes: readonly NativeRouteLane[] = [
      { lane: "original-lexical", scope, state: "exact-captured", occurrences: lexLane },
      { lane: "original-vector", scope, state: "exact-captured", occurrences: vecLane },
      { lane: "hint-lexical", scope, state: "measured-empty" },
      { lane: "hint-vector", scope, state: "measured-empty" }
    ];
    const acquiredKeys = dualLane.result.nominations.map((n) => sourceGoldRootIdentity(n.source.target));
    const ordered = orderNativeFieldAccess({
      lanes,
      memory: { lane: "memory-lexical", scope, state: "measured-empty" },
      pool: acquiredKeys.map((record_id, idx) => ({ record_id, catalog_position: idx })),
      acquired_root_keys: acquiredKeys,
      associations: [...lexLane, ...vecLane].map((occ) => ({ occurrence_reference: occ.reference, root_key: occ.root_key, record_id: occ.root_key })),
      unvisited_sources: true
    });
    expect(ordered.status).toBe("ordered");
  });

  it("emits both local adjacent_turns and operand-seeded bridge_recall without starvation, plus open-scope bridge_hints and ScopeCertificate", () => {
    const exp = makeExp("r-deictic", "Maria: Last week I dropped off that stuff I baked at the shelter.", "del-m", "R01");
    const cat = catWith(exp, ["that stuff I baked"]);
    const obsRes = admitGroundedObservation(cat, {
      observation_id: "obs-baked", task_revision: "rev-plan", root_id: exp.root_id,
      source_version: exp.source_version, content_digest: exp.content_digest,
      mention_span_id: requireHostSpan(cat, "that stuff I baked").span_id,
      canonical_key: "maria-baked-item", compatibility_keys: ["maria", "baked"],
      subject_match: "true", category_match: "unknown", realization_state: "realized_historical",
      temporal_reading: { kind: "undated" }
    });
    if (obsRes.status !== "admitted") throw new Error(obsRes.reason);
    const contract: TaskContract = {
      ...contractFor({ kind: "open_qa" }),
      allowed_realization_states: ["realized_current", "realized_historical"],
      query_tokens: ["food", "item", "shelter"]
    };
    const unread = [{ root_id: exp.root_id, next_offset: -1, has_prev_turn: true, has_next_turn: true, delivery_id: "del-m", label: "R01" }];
    const red = reduceTaskEvidence({ contract, observations: [obsRes.observation], exposures: [exp] });
    const plan = planTaskObservations({
      contract, reduction: red, observations: [obsRes.observation], exposures: [exp], unread_spans: unread,
      bridge_hints: [{ query_hint: "Maria baked cake cookies", bridge_tokens: ["maria", "baked", "cake"] }],
      meter: new SourceSemanticResourceLedger({ work_units: 50_000, memory_bytes: 1_000_000 })
    });
    expect(plan.gaps.some((g) => g.legal_action.kind === "adjacent_turns")).toBe(true);
    expect(plan.gaps.some((g) => g.legal_action.kind === "bridge_recall" && g.legal_action.bridge_tokens.includes("baked"))).toBe(true);

    // Settling adjacent_turns immediately advances to bridge_recall on step 2!
    const adjGap = plan.gaps.find((g) => g.legal_action.kind === "adjacent_turns")!;
    const sess = advanceTaskObservationSession(
      createTaskObservationSession({ total_budget: 10, max_steps: 4 }),
      { action_key: adjGap.action_key, cost: 1, outcome: "observed" }
    );
    const plan2 = planTaskObservations({
      contract, reduction: red, observations: [obsRes.observation], exposures: [exp], unread_spans: unread, session: sess
    });
    expect(plan2.gaps[0]?.legal_action.kind).toBe("bridge_recall");

    // Exhausted ScopeCertificate validates cleanly on a closed authorized subset
    const closedContract: TaskContract = contractFor({ kind: "exact_count" }, "frozen_authorized_subset");
    const confirmedObs = admitObs(cat, "obs-conf", "that stuff I baked");
    const cert = buildExhaustedScopeCertificate({
      contract: closedContract, exposures: [exp], observations: [confirmedObs], checked_through_iso: "2023-08-01T00:00:00Z"
    });
    const closedRed = reduceTaskEvidence({
      contract: closedContract, observations: [confirmedObs], exposures: [exp], scope_certificate: cert
    });
    expect(closedRed.scope_status).toBe("exhausted_under_contract");
    expect(closedRed.semantic_status).toBe("certified_complete");
  });
});
