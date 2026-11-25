import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  GapLegalActionSchema,
  SourceSemanticResourceExhausted,
  SourceSemanticResourceLedger,
  type HostSpanCatalog,
  type PackCandidatePassage,
  type SourceExposureDescriptor
} from "@do-soul/alaya-protocol";
import {
  admitGroundedMention,
  issueHostSpanCatalog,
  requireHostSpan
} from "../../../recall/observation/span-catalog.js";
import {
  addMentionDifferenceEdge,
  addMentionEqualityEdge,
  admitSourceExposureMentions,
  createMentionObservationStore,
  evaluateMentionRelationGraph
} from "../../../recall/observation/mention-relation-graph.js";
import { assessTaskLocalGaps } from "../../../recall/observation/task-gap-operator.js";
import {
  computeVersionedIntervalUnionBytes,
  selectJointIntervalUnionPack
} from "../../../recall/observation/interval-union-pack-selector.js";

function sha256(text: string): string {
  return `sha256:${createHash("sha256").update(text, "utf8").digest("hex")}`;
}

function exposure(input: Readonly<{
  root_id: string;
  text: string;
  label?: string;
  recorded_at?: string;
  version?: string;
  delivery_id?: string;
}>): SourceExposureDescriptor {
  return {
    workspace_id: "ws-adversarial",
    root_id: input.root_id,
    source_version: input.version ?? "v1",
    content_digest: sha256(input.text),
    start_byte: 0,
    end_byte: Buffer.byteLength(input.text, "utf8"),
    text: input.text,
    ...(input.recorded_at === undefined ? {} : { recorded_at: input.recorded_at }),
    ...(input.label === undefined ? {} : { label: input.label }),
    ...(input.delivery_id === undefined ? {} : { delivery_id: input.delivery_id })
  };
}

describe("Grounded mention observation adversarial counterexamples & EXP2 natural replay", () => {
  it("Counterexample 1: verifies physical interval coverage for mentions and edge supporting spans in Algorithm D and graph evaluation", () => {
    const store = createMentionObservationStore();
    const expA = exposure({ root_id: "root-A", text: "Item Alpha and Item Bravo." });
    const expZ = exposure({ root_id: "root-Z", text: "Alpha and Bravo are distinct items." });
    const catA = issueHostSpanCatalog(expA);
    const catZ = issueHostSpanCatalog(expZ);
    const alphaSpan = requireHostSpan(catA, "Item Alpha");
    const bravoSpan = requireHostSpan(catA, "Item Bravo");

    admitSourceExposureMentions(store, catA, [
      {
        mention_id: "m-alpha",
        root_id: expA.root_id,
        source_version: expA.source_version,
        content_digest: expA.content_digest,
        mention_span_id: alphaSpan.span_id,
        holder_role: { status: "unattributed" },
        realization_state: "realized_current",
        temporal_qualification: { status: "undated" }
      },
      {
        mention_id: "m-bravo",
        root_id: expA.root_id,
        source_version: expA.source_version,
        content_digest: expA.content_digest,
        mention_span_id: bravoSpan.span_id,
        holder_role: { status: "unattributed" },
        realization_state: "realized_current",
        temporal_qualification: { status: "undated" }
      }
    ]);
    const regZ = admitSourceExposureMentions(store, catZ, []);
    addMentionDifferenceEdge(store, {
      edge_id: "diff-from-z",
      left_mention_id: "m-alpha",
      right_mention_id: "m-bravo",
      supporting_span_ids: [`${regZ.exposure_ref}:${requireHostSpan(catZ, "Alpha and Bravo are distinct items.").span_id}`]
    });

    const policy = {
      temporal_requirement: "any" as const,
      allowed_realization_states: ["realized_current" as const]
    };

    // [0, 1) on A covers neither Alpha nor Bravo -> [0, 0] even with forged unlocked_component_ids.
    const partialA: PackCandidatePassage = {
      candidate_id: "c-partial-A",
      root_id: expA.root_id,
      source_version: expA.source_version,
      content_digest: expA.content_digest,
      intervals: [{ root_id: expA.root_id, source_version: expA.source_version, content_digest: expA.content_digest, start_byte: 0, end_byte: 1 }],
      unlocked_component_ids: ["fake-1", "fake-2"],
      obligation_ids: [],
      access_position: 1
    };
    const partialEval = evaluateMentionRelationGraph(store, policy, {
      mention_ids: new Set(["m-alpha", "m-bravo"]),
      delivered_intervals: partialA.intervals
    });
    expect(partialEval.status).toBe("empty");
    expect(partialEval.min_distinct).toBe(0);
    expect(partialEval.max_distinct).toBe(0);

    const partialPack = selectJointIntervalUnionPack({
      candidates: [partialA],
      max_slots: 1,
      max_source_bytes: 1000,
      relation_context: { store, policy, candidate_mention_ids: new Map([["c-partial-A", ["m-alpha", "m-bravo"]]]) },
      meter: new SourceSemanticResourceLedger({ work_units: 10_000, memory_bytes: 500_000 })
    });
    expect(partialPack.certified_min_distinct).toBe(0);
    expect(partialPack.certified_max_distinct).toBe(0);

    // Full A without Z covers both mentions (max=2) but Delta edge supported by Z is NOT active -> min=1, max=2.
    const fullA: PackCandidatePassage = {
      ...partialA,
      candidate_id: "c-full-A",
      intervals: [{ root_id: expA.root_id, source_version: expA.source_version, content_digest: expA.content_digest, start_byte: 0, end_byte: expA.end_byte }]
    };
    const fullAOnly = evaluateMentionRelationGraph(store, policy, {
      mention_ids: new Set(["m-alpha", "m-bravo"]),
      delivered_intervals: fullA.intervals
    });
    expect(fullAOnly.min_distinct).toBe(1);
    expect(fullAOnly.max_distinct).toBe(2);

    // Including Z activates the Delta supporting span -> [2, 2].
    const fullZ: PackCandidatePassage = {
      candidate_id: "c-full-Z",
      root_id: expZ.root_id,
      source_version: expZ.source_version,
      content_digest: expZ.content_digest,
      intervals: [{ root_id: expZ.root_id, source_version: expZ.source_version, content_digest: expZ.content_digest, start_byte: 0, end_byte: expZ.end_byte }],
      unlocked_component_ids: [],
      obligation_ids: [],
      access_position: 2
    };
    const packWithZ = selectJointIntervalUnionPack({
      candidates: [fullA, fullZ],
      max_slots: 2,
      max_source_bytes: 1000,
      relation_context: {
        store,
        policy,
        candidate_mention_ids: new Map([["c-full-A", ["m-alpha", "m-bravo"]], ["c-full-Z", []]])
      },
      meter: new SourceSemanticResourceLedger({ work_units: 10_000, memory_bytes: 500_000 })
    });
    expect(packWithZ.certified_min_distinct).toBe(2);
    expect(packWithZ.certified_max_distinct).toBe(2);
  });

  it("Counterexamples 2 & 3: rejects duplicate candidate_id and conflicting or unmetered incumbent packs", () => {
    const cand: PackCandidatePassage = {
      candidate_id: "dup-id",
      root_id: "r1",
      source_version: "v1",
      content_digest: "d1",
      intervals: [{ root_id: "r1", source_version: "v1", content_digest: "d1", start_byte: 0, end_byte: 10 }],
      unlocked_component_ids: ["a"],
      obligation_ids: [],
      access_position: 1
    };
    expect(() =>
      selectJointIntervalUnionPack({
        candidates: [cand, { ...cand, root_id: "r2" }],
        max_slots: 2,
        max_source_bytes: 100,
        meter: new SourceSemanticResourceLedger({ work_units: 10_000, memory_bytes: 500_000 })
      })
    ).toThrow(/duplicate pack candidate_id dup-id/u);

    const store = createMentionObservationStore();
    const exp = exposure({ root_id: "r-conflict", text: "Alpha and Beta." });
    const cat = issueHostSpanCatalog(exp);
    admitSourceExposureMentions(store, cat, [
      {
        mention_id: "c-a",
        root_id: exp.root_id,
        source_version: exp.source_version,
        content_digest: exp.content_digest,
        mention_span_id: requireHostSpan(cat, "Alpha").span_id,
        holder_role: { status: "unattributed" },
        realization_state: "realized_current",
        temporal_qualification: { status: "undated" }
      },
      {
        mention_id: "c-b",
        root_id: exp.root_id,
        source_version: exp.source_version,
        content_digest: exp.content_digest,
        mention_span_id: requireHostSpan(cat, "Beta").span_id,
        holder_role: { status: "unattributed" },
        realization_state: "realized_current",
        temporal_qualification: { status: "undated" }
      }
    ]);
    const support = requireHostSpan(cat, "Alpha and Beta.").span_id;
    addMentionEqualityEdge(store, {
      edge_id: "eq-ab", left_mention_id: "c-a", right_mention_id: "c-b",
      supporting_span_ids: [support], compatibility_keys: ["same"]
    });
    addMentionDifferenceEdge(store, {
      edge_id: "diff-ab", left_mention_id: "c-a", right_mention_id: "c-b",
      supporting_span_ids: [support]
    });

    const conflictCand: PackCandidatePassage = {
      candidate_id: "c-incumbent",
      root_id: exp.root_id,
      source_version: exp.source_version,
      content_digest: exp.content_digest,
      intervals: [{ root_id: exp.root_id, source_version: exp.source_version, content_digest: exp.content_digest, start_byte: 0, end_byte: exp.end_byte }],
      unlocked_component_ids: [],
      obligation_ids: [],
      access_position: 1
    };
    const relationContext = {
      store,
      policy: { temporal_requirement: "any" as const, allowed_realization_states: ["realized_current" as const] },
      candidate_mention_ids: new Map([["c-incumbent", ["c-a", "c-b"]]])
    };

    expect(() =>
      selectJointIntervalUnionPack({
        candidates: [conflictCand],
        max_slots: 1,
        max_source_bytes: 500,
        incumbent_candidate_ids: ["c-incumbent"],
        relation_context: relationContext,
        meter: new SourceSemanticResourceLedger({ work_units: 10_000, memory_bytes: 500_000 })
      })
    ).toThrow(/incumbent pack contains conflicting mention evidence/u);

    expect(() =>
      selectJointIntervalUnionPack({
        candidates: [conflictCand],
        max_slots: 1,
        max_source_bytes: 500,
        incumbent_candidate_ids: ["c-incumbent"],
        relation_context: relationContext,
        meter: new SourceSemanticResourceLedger({ work_units: 1, memory_bytes: 500_000 })
      })
    ).toThrow(SourceSemanticResourceExhausted);
  });

  it("Counterexamples 4 & 5: rejects forged catalog spans, supports 250-char root_id, and stages duplicate mention_id transactionally", () => {
    const exp = exposure({ root_id: "r-forged", text: "User: Melanie owns Luna." });
    const realCatalog = issueHostSpanCatalog(exp);
    const melanieSpan = requireHostSpan(realCatalog, "Melanie");
    const forgedCatalog: HostSpanCatalog = {
      exposure: realCatalog.exposure,
      spans: realCatalog.spans.map((span) =>
        span.span_id === melanieSpan.span_id ? { ...span, text: "Carol  " } : span
      )
    };
    expect(() =>
      admitGroundedMention(forgedCatalog, {
        mention_id: "m-carol",
        root_id: exp.root_id,
        source_version: exp.source_version,
        content_digest: exp.content_digest,
        mention_span_id: melanieSpan.span_id,
        holder_role: { status: "unattributed" },
        realization_state: "realized_current",
        temporal_qualification: { status: "undated" }
      })
    ).toThrow(/does not match exposure bytes/u);

    const store = createMentionObservationStore();
    expect(() =>
      admitSourceExposureMentions(store, forgedCatalog, [])
    ).toThrow(/does not match exposure bytes/u);

    // 250-char root_id still produces short sequential span_id (e.g. "S1", "S2") without root_id or sha256.
    const longRootId = "r".repeat(250);
    const longExp = exposure({ root_id: longRootId, text: "User: Luna." });
    const longCat = issueHostSpanCatalog(longExp);
    const lunaSpan = requireHostSpan(longCat, "Luna");
    expect(lunaSpan.span_id).toMatch(/^S\d+$/u);
    expect(lunaSpan.span_id).not.toContain("sha256");
    expect(lunaSpan.span_id).not.toContain(longRootId);
    admitSourceExposureMentions(store, longCat, [{
      mention_id: "m-long-root",
      root_id: longExp.root_id,
      source_version: longExp.source_version,
      content_digest: longExp.content_digest,
      mention_span_id: lunaSpan.span_id,
      holder_role: { status: "unattributed" },
      realization_state: "realized_current",
      temporal_qualification: { status: "undated" }
    }]);
    expect(store.mentionsById.size).toBe(1);

    // Transactional staging: duplicate [m, m] in batch leaves 0 exposures and 0 mentions in a fresh store.
    const txStore = createMentionObservationStore();
    const dupCandidate = {
      mention_id: "m-dup",
      root_id: exp.root_id,
      source_version: exp.source_version,
      content_digest: exp.content_digest,
      mention_span_id: requireHostSpan(realCatalog, "Luna").span_id,
      holder_role: { status: "unattributed" as const },
      realization_state: "realized_current" as const,
      temporal_qualification: { status: "undated" as const }
    };
    expect(() => admitSourceExposureMentions(txStore, realCatalog, [dupCandidate, dupCandidate]))
      .toThrow(/duplicate mention_id m-dup/u);
    expect(txStore.exposures.size).toBe(0);
    expect(txStore.mentionsById.size).toBe(0);
  });

  it("Counterexamples 6, 7 & 8: same-root conflict provenance, multi-gap preservation, Unicode/empty bridge guard, conservative stopping, and collision-free interval keys", () => {
    // 6. Same-root temporal conflict -> derived_from_cross_record === false
    const sameRootStore = createMentionObservationStore();
    const expSame = exposure({ root_id: "same-root", text: "Event A happened yesterday. Event B happened last year." });
    const catSame = issueHostSpanCatalog(expSame);
    admitSourceExposureMentions(sameRootStore, catSame, [
      {
        mention_id: "m-within",
        root_id: expSame.root_id,
        source_version: expSame.source_version,
        content_digest: expSame.content_digest,
        mention_span_id: requireHostSpan(catSame, "Event A happened yesterday.").span_id,
        holder_role: { status: "unattributed" },
        realization_state: "realized_historical",
        temporal_qualification: { status: "qualified", time_span_id: requireHostSpan(catSame, "yesterday").span_id, compatibility: "within_window" }
      },
      {
        mention_id: "m-outside",
        root_id: expSame.root_id,
        source_version: expSame.source_version,
        content_digest: expSame.content_digest,
        mention_span_id: requireHostSpan(catSame, "Event B happened last year.").span_id,
        holder_role: { status: "unattributed" },
        realization_state: "realized_historical",
        temporal_qualification: { status: "qualified", time_span_id: requireHostSpan(catSame, "last year").span_id, compatibility: "outside_window" }
      }
    ]);
    addMentionEqualityEdge(sameRootStore, {
      edge_id: "eq-same-root",
      left_mention_id: "m-within",
      right_mention_id: "m-outside",
      supporting_span_ids: [requireHostSpan(catSame, "Event A happened yesterday.").span_id],
      compatibility_keys: ["event"]
    });
    const sameConflict = evaluateMentionRelationGraph(sameRootStore, {
      temporal_requirement: "within_window",
      allowed_realization_states: ["realized_historical"]
    });
    expect(sameConflict.status).toBe("conflict");
    expect(sameConflict.components[0]?.temporal.derived_from_cross_record).toBe(false);

    // 7a. Two undated mentions on the same root sharing next_offset both retain their temporal gaps.
    const multiGapStore = createMentionObservationStore();
    const expMulti = exposure({ root_id: "multi-undated", text: "I visited Kyoto and Osaka." });
    const catMulti = issueHostSpanCatalog(expMulti);
    admitSourceExposureMentions(multiGapStore, catMulti, [
      {
        mention_id: "m-kyoto",
        root_id: expMulti.root_id,
        source_version: expMulti.source_version,
        content_digest: expMulti.content_digest,
        mention_span_id: requireHostSpan(catMulti, "Kyoto").span_id,
        holder_role: { status: "unattributed" },
        realization_state: "realized_historical",
        temporal_qualification: { status: "undated" }
      },
      {
        mention_id: "m-osaka",
        root_id: expMulti.root_id,
        source_version: expMulti.source_version,
        content_digest: expMulti.content_digest,
        mention_span_id: requireHostSpan(catMulti, "Osaka").span_id,
        holder_role: { status: "unattributed" },
        realization_state: "realized_historical",
        temporal_qualification: { status: "undated" }
      }
    ]);
    const policyWithin = { temporal_requirement: "within_window" as const, allowed_realization_states: ["realized_historical" as const] };
    const multiEval = evaluateMentionRelationGraph(multiGapStore, policyWithin);
    const multiGaps = assessTaskLocalGaps({
      task_revision: "rev-multi",
      evaluation: multiEval,
      policy: policyWithin,
      admitted_mentions: [...multiGapStore.mentionsById.values()],
      exposures: [expMulti],
      unread_spans: [{ root_id: expMulti.root_id, next_offset: 64 }]
    });
    const temporalGaps = multiGaps.gaps.filter((g) => g.missing_distinction === "temporal_qualification");
    expect(temporalGaps).toHaveLength(2);
    expect(temporalGaps.flatMap((g) => g.cited_mention_ids).sort()).toEqual(["m-kyoto", "m-osaka"]);

    // 7b. CJK token "猫" produces non-empty bridge_recall; 100%-query-word undated mention never emits empty query_hint.
    expect(GapLegalActionSchema.safeParse({ kind: "bridge_recall", query_hint: "", bridge_tokens: [] }).success).toBe(false);
    const cjkStore = createMentionObservationStore();
    const expCjk = exposure({ root_id: "cjk-root", text: "User: 猫" });
    const catCjk = issueHostSpanCatalog(expCjk);
    admitSourceExposureMentions(cjkStore, catCjk, [{
      mention_id: "m-cat",
      root_id: expCjk.root_id,
      source_version: expCjk.source_version,
      content_digest: expCjk.content_digest,
      mention_span_id: requireHostSpan(catCjk, "猫").span_id,
      holder_role: { status: "unattributed" },
      realization_state: "realized_historical",
      temporal_qualification: { status: "undated" }
    }]);
    const cjkGap = assessTaskLocalGaps({
      task_revision: "rev-cjk",
      evaluation: evaluateMentionRelationGraph(cjkStore, policyWithin),
      policy: policyWithin,
      admitted_mentions: [...cjkStore.mentionsById.values()],
      exposures: [expCjk],
      query_tokens: ["user"]
    });
    expect(cjkGap.gaps[0]?.legal_action).toEqual({
      kind: "bridge_recall",
      query_hint: "猫",
      bridge_tokens: ["猫"]
    });

    const queryOnlyStore = createMentionObservationStore();
    const expQueryOnly = exposure({ root_id: "q-only", text: "dinner party" });
    const catQueryOnly = issueHostSpanCatalog(expQueryOnly);
    admitSourceExposureMentions(queryOnlyStore, catQueryOnly, [{
      mention_id: "m-q-only",
      root_id: expQueryOnly.root_id,
      source_version: expQueryOnly.source_version,
      content_digest: expQueryOnly.content_digest,
      mention_span_id: requireHostSpan(catQueryOnly, "dinner party").span_id,
      holder_role: { status: "unattributed" },
      realization_state: "realized_historical",
      temporal_qualification: { status: "undated" }
    }]);
    const noEmptyBridge = assessTaskLocalGaps({
      task_revision: "rev-qonly",
      evaluation: evaluateMentionRelationGraph(queryOnlyStore, policyWithin),
      policy: policyWithin,
      admitted_mentions: [...queryOnlyStore.mentionsById.values()],
      exposures: [expQueryOnly],
      query_tokens: ["dinner", "party"],
      available_reads_exhausted: false
    });
    expect(noEmptyBridge.gaps).toEqual([]);
    expect(noEmptyBridge.stopping_state).toBe("unresolved_under_current_observations");

    // 7c. [1, 2] with available_reads_exhausted: false returns unresolved_under_current_observations; true returns indistinguishable_under_available_reads.
    const twoWithoutDelta = evaluateMentionRelationGraph(multiGapStore, {
      temporal_requirement: "any",
      allowed_realization_states: ["realized_historical"]
    });
    expect(twoWithoutDelta.min_distinct).toBe(1);
    expect(twoWithoutDelta.max_distinct).toBe(2);
    expect(assessTaskLocalGaps({
      task_revision: "rev-unres",
      evaluation: twoWithoutDelta,
      policy: { temporal_requirement: "any", allowed_realization_states: ["realized_historical"] },
      admitted_mentions: [...multiGapStore.mentionsById.values()],
      exposures: [expMulti],
      available_reads_exhausted: false
    }).stopping_state).toBe("unresolved_under_current_observations");
    expect(assessTaskLocalGaps({
      task_revision: "rev-indist",
      evaluation: twoWithoutDelta,
      policy: { temporal_requirement: "any", allowed_realization_states: ["realized_historical"] },
      admitted_mentions: [...multiGapStore.mentionsById.values()],
      exposures: [expMulti],
      available_reads_exhausted: true
    }).stopping_state).toBe("indistinguishable_under_available_reads");

    // 8. Unambiguous tuple key in computeVersionedIntervalUnionBytes: ("r\0v", "x") vs ("r", "v\0x") = 200 B.
    const bytes = computeVersionedIntervalUnionBytes([
      {
        candidate_id: "k1",
        root_id: "r\0v",
        source_version: "x",
        content_digest: "d",
        intervals: [{ root_id: "r\0v", source_version: "x", content_digest: "d", start_byte: 0, end_byte: 100 }],
        unlocked_component_ids: [],
        obligation_ids: [],
        access_position: 1
      },
      {
        candidate_id: "k2",
        root_id: "r",
        source_version: "v\0x",
        content_digest: "d",
        intervals: [{ root_id: "r", source_version: "v\0x", content_digest: "d", start_byte: 0, end_byte: 100 }],
        unlocked_component_ids: [],
        obligation_ids: [],
        access_position: 2
      }
    ]);
    expect(bytes).toBe(200);
  });

  it("Replays archived EXP2 natural failure outputs (conv-26:53 Oscar, 46a3abf7 R01 '1' & R02 [], 60159905 R02 '2' + 足球赛 & R20 '1' & R22 [])", () => {
    // 1. conv-26:53 R08 Oscar: unattributed Oscar fails require_attributed_subject; falsely equating R08 Oscar (true) with R06 Caroline's Oscar (false) yields conflict.
    const petStore = createMentionObservationStore();
    const petR08 = exposure({
      root_id: "conv-26:53:r08",
      label: "R08",
      text: "User: Melanie: Yeah, it's normal to be both excited and nervous with a big decision. And thanks for asking, they're good- we got another cat named Bailey too. Here's a pic of Oliver. Can you show me one of Oscar? [image: a photo of a black dog laying in the grass with a frisbee] [image query: pets Luna Oliver playing frisbee backyard]"
    });
    const petR06 = exposure({
      root_id: "conv-26:53:r06",
      label: "R06",
      text: "User: Caroline: Thanks, Mel! Exciting but kinda nerve-wracking. Parenting's such a big responsibility. And yup, I do- Oscar, my guinea pig. He's been great. How are your pets?"
    });
    const catPet08 = issueHostSpanCatalog(petR08);
    const catPet06 = issueHostSpanCatalog(petR06);
    admitSourceExposureMentions(petStore, catPet08, [{
      mention_id: "exp2-r08-oscar",
      root_id: petR08.root_id,
      source_version: petR08.source_version,
      content_digest: petR08.content_digest,
      mention_span_id: requireHostSpan(catPet08, "Oscar").span_id,
      holder_role: { status: "unattributed" },
      realization_state: "realized_current",
      temporal_qualification: { status: "undated" }
    }]);
    admitSourceExposureMentions(petStore, catPet06, [{
      mention_id: "exp2-r06-oscar",
      root_id: petR06.root_id,
      source_version: petR06.source_version,
      content_digest: petR06.content_digest,
      mention_span_id: requireHostSpan(catPet06, "Oscar").span_id,
      holder_role: {
        status: "attributed",
        holder_span_id: requireHostSpan(catPet06, "Caroline").span_id,
        target_matches_question_subject: false
      },
      realization_state: "realized_current",
      temporal_qualification: { status: "undated" }
    }]);
    const petPolicy = {
      temporal_requirement: "any" as const,
      allowed_realization_states: ["realized_current" as const],
      require_attributed_subject: true
    };
    expect(evaluateMentionRelationGraph(petStore, petPolicy).exact_count).toBe(0);

    // 2. 46a3abf7 R01 "1" & R02 []: numeral "1" rejected; empty R02 keeps count at 1 with actionable unread gap (not 3).
    const tankStore = createMentionObservationStore();
    const tankR01 = exposure({
      root_id: "46a3abf7:n1",
      label: "R01",
      text: "User: I've also been taking care of a small 1-gallon tank that I set up for a friend's kid.\n1"
    });
    const tankR02 = exposure({
      root_id: "46a3abf7:n2",
      label: "R02",
      text: "User: My old tank was a 5-gallon one that I got from my cousin. I've since set up a new 20-gallon community tank."
    });
    const catTank01 = issueHostSpanCatalog(tankR01, {
      requested_subspans: [{
        rel_start: Buffer.byteLength("User: I've also been taking care of a ", "utf8"),
        rel_end: Buffer.byteLength("User: I've also been taking care of a small 1-gallon tank that I set up for a friend's kid", "utf8")
      }]
    });
    const tankR01Res = admitSourceExposureMentions(tankStore, catTank01, [
      {
        mention_id: "exp2-tank-numeral-1",
        root_id: tankR01.root_id,
        source_version: tankR01.source_version,
        content_digest: tankR01.content_digest,
        mention_span_id: requireHostSpan(catTank01, "1").span_id,
        holder_role: { status: "unattributed" },
        realization_state: "realized_current",
        temporal_qualification: { status: "undated" }
      },
      {
        mention_id: "exp2-tank-1gal",
        root_id: tankR01.root_id,
        source_version: tankR01.source_version,
        content_digest: tankR01.content_digest,
        mention_span_id: requireHostSpan(catTank01, "small 1-gallon tank that I set up for a friend's kid").span_id,
        holder_role: { status: "unattributed" },
        realization_state: "realized_current",
        temporal_qualification: { status: "undated" }
      }
    ]);
    expect(tankR01Res.admissions[0]).toMatchObject({ status: "rejected", reason: "count_numeral_without_referent" });
    expect(tankR01Res.admissions[1]).toMatchObject({ status: "admitted" });
    const tankR02Res = admitSourceExposureMentions(tankStore, tankR02, []);
    expect(tankR02Res.admissions).toEqual([]);
    const tankEval = evaluateMentionRelationGraph(tankStore, {
      temporal_requirement: "any",
      allowed_realization_states: ["realized_current", "realized_historical"]
    });
    expect(tankEval.exact_count).toBe(1);
    const tankGaps = assessTaskLocalGaps({
      task_revision: "exp2-tank-rev",
      evaluation: tankEval,
      policy: { temporal_requirement: "any", allowed_realization_states: ["realized_current", "realized_historical"] },
      admitted_mentions: [...tankStore.mentionsById.values()],
      exposures: [tankR01, tankR02],
      unread_spans: [{ root_id: tankR02.root_id, next_offset: 32, label: "R02" }]
    });
    expect(tankGaps.stopping_state).toBe("actionable_gap");
    expect(tankGaps.gaps[0]).toMatchObject({
      missing_distinction: "unread_span",
      legal_action: { kind: "open_at", root_id: tankR02.root_id, byte_offset: 32, label: "R02" }
    });

    // 3. 60159905 R02 "2" + 足球赛 quote & R20 "1" & R22 []: rejects numerals/translated quote and refuses 3 without R22.
    const dinnerStore = createMentionObservationStore();
    const dinR02 = exposure({
      root_id: "60159905:s4:m4",
      label: "R02",
      text: "User: We had dinner parties at Alex's place yesterday and also at Mike's place, where we had a BBQ and watched a football game together.\n2"
    });
    const dinR20 = exposure({
      root_id: "60159905:s8:m0",
      label: "R20",
      text: "User: I attended a lovely Italian feast at Sarah's place last week.\n1"
    });
    const dinR22 = exposure({
      root_id: "60159905:s4:m2",
      label: "R22",
      text: "User: Like the one we had at Mike's place two weeks ago, where we watched a football game together."
    });
    const catDin02 = issueHostSpanCatalog(dinR02);
    const catDin20 = issueHostSpanCatalog(dinR20);
    const din02Res = admitSourceExposureMentions(dinnerStore, catDin02, [
      {
        mention_id: "exp2-din-r02-num-2",
        root_id: dinR02.root_id,
        source_version: dinR02.source_version,
        content_digest: dinR02.content_digest,
        mention_span_id: requireHostSpan(catDin02, "2").span_id,
        holder_role: { status: "unattributed" },
        realization_state: "realized_historical",
        temporal_qualification: { status: "undated" }
      },
      {
        mention_id: "exp2-din-r02-zh-quote",
        root_id: dinR02.root_id,
        source_version: dinR02.source_version,
        content_digest: dinR02.content_digest,
        mention_span_id: requireHostSpan(catDin02, "where we had a BBQ and watched a football game together").span_id,
        caller_quote: "where we had a BBQ and watched a足球赛",
        holder_role: { status: "unattributed" },
        realization_state: "realized_historical",
        temporal_qualification: { status: "undated" }
      },
      {
        mention_id: "exp2-din-r02-alex",
        root_id: dinR02.root_id,
        source_version: dinR02.source_version,
        content_digest: dinR02.content_digest,
        mention_span_id: requireHostSpan(catDin02, "We had dinner parties at Alex's place yesterday").span_id,
        holder_role: { status: "unattributed" },
        realization_state: "realized_historical",
        temporal_qualification: { status: "qualified", time_span_id: requireHostSpan(catDin02, "yesterday").span_id, compatibility: "within_window" }
      },
      {
        mention_id: "exp2-din-r02-mike",
        root_id: dinR02.root_id,
        source_version: dinR02.source_version,
        content_digest: dinR02.content_digest,
        mention_span_id: requireHostSpan(catDin02, "where we had a BBQ and watched a football game together").span_id,
        compatibility_keys: ["Mike", "BBQ"],
        holder_role: { status: "unattributed" },
        realization_state: "realized_historical",
        temporal_qualification: { status: "undated" }
      }
    ]);
    expect(din02Res.admissions[0]).toMatchObject({ status: "rejected", reason: "count_numeral_without_referent" });
    expect(din02Res.admissions[1]).toMatchObject({ status: "rejected", reason: "quote_mismatch" });
    const din20Res = admitSourceExposureMentions(dinnerStore, catDin20, [
      {
        mention_id: "exp2-din-r20-num-1",
        root_id: dinR20.root_id,
        source_version: dinR20.source_version,
        content_digest: dinR20.content_digest,
        mention_span_id: requireHostSpan(catDin20, "1").span_id,
        holder_role: { status: "unattributed" },
        realization_state: "realized_historical",
        temporal_qualification: { status: "undated" }
      },
      {
        mention_id: "exp2-din-r20-sarah",
        root_id: dinR20.root_id,
        source_version: dinR20.source_version,
        content_digest: dinR20.content_digest,
        mention_span_id: requireHostSpan(catDin20, "I attended a lovely Italian feast at Sarah's place last week").span_id,
        holder_role: { status: "unattributed" },
        realization_state: "realized_historical",
        temporal_qualification: { status: "qualified", time_span_id: requireHostSpan(catDin20, "last week").span_id, compatibility: "within_window" }
      }
    ]);
    expect(din20Res.admissions[0]).toMatchObject({ status: "rejected", reason: "count_numeral_without_referent" });
    admitSourceExposureMentions(dinnerStore, dinR22, []);
    addMentionDifferenceEdge(dinnerStore, {
      edge_id: "diff-exp2-alex-sarah",
      left_mention_id: "exp2-din-r02-alex",
      right_mention_id: "exp2-din-r20-sarah",
      supporting_span_ids: [`${din20Res.exposure_ref}:${requireHostSpan(catDin20, "I attended a lovely Italian feast at Sarah's place last week").span_id}`]
    });

    const dinPolicy = { temporal_requirement: "within_window" as const, allowed_realization_states: ["realized_historical" as const] };
    const dinEval = evaluateMentionRelationGraph(dinnerStore, dinPolicy);
    expect(dinEval.exact_count).toBe(2);
    const dinGaps = assessTaskLocalGaps({
      task_revision: "exp2-din-rev",
      evaluation: dinEval,
      policy: dinPolicy,
      admitted_mentions: [...dinnerStore.mentionsById.values()],
      exposures: [dinR02, dinR20, dinR22],
      directory_entries: [{ label: "R22", line: "Like the one we had at Mike's place two weeks ago" }]
    });
    expect(dinGaps.stopping_state).toBe("actionable_gap");
    expect(dinGaps.gaps[0]).toMatchObject({
      missing_distinction: "temporal_qualification",
      legal_action: { kind: "open_directory_entry", label: "R22" }
    });
  });
});
