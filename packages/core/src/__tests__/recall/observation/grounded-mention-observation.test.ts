import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  SourceSemanticResourceLedger,
  type MentionCandidateInput,
  type PackCandidatePassage,
  type SourceExposureDescriptor
} from "@do-soul/alaya-protocol";
import {
  admitGroundedMention,
  isBareCountNumeral,
  issueHostSpanCatalog,
  requireHostSpan
} from "../../../recall/observation/span-catalog.js";
import {
  addMentionDifferenceEdge,
  addMentionEqualityEdge,
  admitSourceExposureMentions,
  createMentionObservationStore,
  evaluateMentionRelationGraph,
  replaceSourceExposure,
  withdrawSourceExposure
} from "../../../recall/observation/mention-relation-graph.js";
import { assessTaskLocalGaps } from "../../../recall/observation/task-gap-operator.js";
import {
  computeVersionedIntervalUnionBytes,
  selectJointIntervalUnionPack
} from "../../../recall/observation/interval-union-pack-selector.js";
import {
  admitModelMentionProposals,
  formatSpanCatalogForModel
} from "../../../recall/observation/model-observation-codec.js";
import {
  admitModelRelationProposals,
  formatMentionsForRelationModel
} from "../../../recall/observation/model-relation-admission.js";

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
    workspace_id: "ws-bench-replay",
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

// Exact frozen passages from c54-stage2b-exp2/human_ideal.json & frozen/60159905.json
const PET_R17_TEXT =
  "User: Melanie: Luna and Oliver! They are so sweet and playful - they really liven up the house! Just got some new shoes, too! [image: a photo of a person wearing pink sneakers on a white rug] [image query: purple running shoe]";
const PET_R08_TEXT =
  "User: Melanie: Yeah, it's normal to be both excited and nervous with a big decision. And thanks for asking, they're good- we got another cat named Bailey too. Here's a pic of Oliver. Can you show me one of Oscar? [image: a photo of a black dog laying in the grass with a frisbee] [image query: pets Luna Oliver playing frisbee backyard]";
const PET_R06_TEXT =
  "User: Caroline: Thanks, Mel! Exciting but kinda nerve-wracking. Parenting's such a big responsibility. And yup, I do- Oscar, my guinea pig. He's been great. How are your pets?";

const TANK_R01_TEXT =
  "User: I've also been taking care of a small 1-gallon tank that I set up for a friend's kid, which has a few guppies and some plants. I was wondering if the temperature requirements are the same for these plants in a smaller tank like that?";
const TANK_R02_TEXT =
  "User: I've been learning about aquarium keeping for about 6 months now, and I've had some experience with cycling a tank. My old tank was a 5-gallon one that I got from my cousin, and I kept a solitary betta fish named Finley. I've since set up a new 20-gallon community tank, and I want to make sure I'm doing everything right. Can you tell me more about how to maintain a healthy biological filter in my tank?";
const TANK_R03_TEXT =
  "User: I'm thinking about setting up a separate quarantine tank for my new fish before introducing them to my main tank. Can you tell me more about the importance of quarantine and how to set up a quarantine tank?";
const TANK_R04_TEXT =
  'User: I\'m having some issues with the nitrite levels in my tank. I\'ve been doing partial water changes, but I\'m not sure if I\'m doing it correctly. Can you give me some tips on how to lower nitrite levels in a freshwater tank? By the way, I\'ve finally set up my 20-gallon freshwater community tank, which I\'ve named "Amazonia", and it\'s been doing well so far.';
const TANK_R06_TEXT =
  "User: I'm having some issues with high nitrite levels in my tank. I've been doing partial water changes, but I'm not sure if I'm doing it correctly. Can you walk me through the process? By the way, I've had some experience with aquariums - I have a 5-gallon tank with a solitary betta fish named Finley, which I got from my cousin.";

const DINNER_R01_TEXT =
  "User: I'm planning a trip to Japan and I was wondering if you could help me with some cultural differences I should be aware of. By the way, I just attended a pre-departure orientation at my university on February 20th, and it was really helpful.";
const DINNER_R02_TEXT =
  "User: That's great! I think I'll have a mix of grilled and non-grilled dishes to cater to different tastes. By the way, I've also had experience with dinner parties that are more low-key, like the ones we had at Alex's place yesterday, where we had a potluck and tried out different cuisines from around the world, and also at Mike's place, where we had a BBQ and watched a football game together. Do you have any tips on how to make the party more interactive and engaging for guests?";
const DINNER_R03_TEXT =
  "User: I'm planning a movie night with friends next week and I want to pick a movie that everyone will enjoy. Can you suggest some popular movies from the past year that are good for a group? By the way, I just got back from a birthday party for my colleague and friend, David, last week, and it was amazing - we had a blast playing laser tag and singing karaoke!";
const DINNER_R20_TEXT =
  "User: I'm looking for some Italian recipe ideas for a dinner party I'm hosting soon. I attended a lovely Italian feast at Sarah's place last week, and it inspired me to try out some new dishes. Do you have any recommendations for a beginner like me?";
const DINNER_R22_TEXT =
  "User: I love these ideas! I'm definitely going to consider the Global Street Food theme. By the way, I've also had a great experience with a BBQ theme, like the one we had at Mike's place two weeks ago, where we watched a football game together. Do you have any BBQ recipe ideas that would fit well with the Global Street Food theme?";

describe("Grounded mention observation, guarded relation graph, gaps & Algorithm D falsification", () => {
  it("enforces host-issued span catalog admission, UTF-8 boundaries, version/digest pins, quote verification, and bare numeral rejection", () => {
    expect(Buffer.byteLength(PET_R17_TEXT, "utf8")).toBe(226);
    expect(Buffer.byteLength(PET_R08_TEXT, "utf8")).toBe(336);
    expect(Buffer.byteLength(PET_R06_TEXT, "utf8")).toBe(175);
    expect(Buffer.byteLength(TANK_R02_TEXT, "utf8")).toBe(411);
    expect(Buffer.byteLength(TANK_R03_TEXT, "utf8")).toBe(212);
    expect(Buffer.byteLength(TANK_R06_TEXT, "utf8")).toBe(331);
    expect(Buffer.byteLength(DINNER_R01_TEXT, "utf8")).toBe(246);
    expect(Buffer.byteLength(DINNER_R02_TEXT, "utf8")).toBe(485);
    expect(Buffer.byteLength(DINNER_R03_TEXT, "utf8")).toBe(362);
    expect(Buffer.byteLength(DINNER_R20_TEXT, "utf8")).toBe(249);
    expect(Buffer.byteLength(DINNER_R22_TEXT, "utf8")).toBe(333);

    const ledger = new SourceSemanticResourceLedger({ work_units: 100_000, memory_bytes: 2_000_000 });
    const r02 = exposure({ root_id: "60159905:s4:m4", label: "R02", text: DINNER_R02_TEXT, recorded_at: "2023-05-21T19:16:00.000Z" });
    const catR02 = issueHostSpanCatalog(r02, undefined, ledger);
    const mikeBbqSpan = requireHostSpan(catR02, "where we had a BBQ and watched a football game together");

    // 1. Non-verbatim translated quote from EXP2 ("足球赛" vs "football game") is strictly rejected.
    const translatedRejection = admitGroundedMention(catR02, {
      mention_id: "m-bad-quote",
      root_id: r02.root_id,
      source_version: r02.source_version,
      content_digest: r02.content_digest,
      mention_span_id: mikeBbqSpan.span_id,
      caller_quote: "where we had a BBQ and watched a足球赛",
      holder_role: { status: "unattributed" },
      realization_state: "realized_historical",
      temporal_qualification: { status: "undated" }
    }, ledger);
    expect(translatedRejection).toMatchObject({ status: "rejected", reason: "quote_mismatch" });

    // 2. Version / digest mismatch is rejected.
    const staleVersion = admitGroundedMention(catR02, {
      mention_id: "m-stale",
      root_id: r02.root_id,
      source_version: "v2-stale",
      content_digest: r02.content_digest,
      mention_span_id: mikeBbqSpan.span_id,
      holder_role: { status: "unattributed" },
      realization_state: "realized_historical",
      temporal_qualification: { status: "undated" }
    });
    expect(staleVersion).toMatchObject({ status: "rejected", reason: "version_or_digest_mismatch" });

    // 3. Unknown span outside the catalog is rejected.
    const unknownSpan = admitGroundedMention(catR02, {
      mention_id: "m-missing-span",
      root_id: r02.root_id,
      source_version: r02.source_version,
      content_digest: r02.content_digest,
      mention_span_id: "span:forged:0:10",
      holder_role: { status: "unattributed" },
      realization_state: "realized_historical",
      temporal_qualification: { status: "undated" }
    });
    expect(unknownSpan).toMatchObject({ status: "rejected", reason: "unknown_mention_span" });

    // 4. Mid-codepoint UTF-8 boundary is rejected when issuing sub-spans.
    const cjkExposure = exposure({ root_id: "utf8-check", text: "User: 猫" });
    const catCjk = issueHostSpanCatalog(cjkExposure);
    expect(catCjk.spans.length).toBeGreaterThan(0);
    expect(() => issueHostSpanCatalog(cjkExposure, { requested_subspans: [{ rel_start: 6, rel_end: 8 }] }))
      .toThrow(/UTF-8 boundaries/u);

    // 5. Bare count numerals ("1", "2", "three") or count_summary are rejected.
    expect(isBareCountNumeral("1")).toBe(true);
    expect(isBareCountNumeral("2")).toBe(true);
    expect(isBareCountNumeral("three")).toBe(true);
    expect(isBareCountNumeral("1-gallon tank")).toBe(false);

    const r01Tank = exposure({ root_id: "46a3abf7:n1", label: "R01", text: `${TANK_R01_TEXT}\n1. Temperature stability` });
    const catTankR01 = issueHostSpanCatalog(r01Tank);
    const bareOne = requireHostSpan(catTankR01, "1");
    expect(admitGroundedMention(catTankR01, {
      mention_id: "m-numeral-only",
      root_id: r01Tank.root_id,
      source_version: r01Tank.source_version,
      content_digest: r01Tank.content_digest,
      mention_span_id: bareOne.span_id,
      holder_role: { status: "unattributed" },
      realization_state: "realized_current",
      temporal_qualification: { status: "undated" }
    })).toMatchObject({ status: "rejected", reason: "count_numeral_without_referent" });

    expect(admitGroundedMention(catR02, {
      mention_id: "m-count-summary",
      root_id: r02.root_id,
      source_version: r02.source_version,
      content_digest: r02.content_digest,
      mention_span_id: mikeBbqSpan.span_id,
      kind: "count_summary",
      holder_role: { status: "unattributed" },
      realization_state: "realized_historical",
      temporal_qualification: { status: "undated" }
    })).toMatchObject({ status: "rejected", reason: "count_summary_rejected" });

    // 6. Valid admission copies exact host UTF-8 bytes.
    const valid = admitGroundedMention(catR02, {
      mention_id: "m-valid-mike",
      root_id: r02.root_id,
      source_version: r02.source_version,
      content_digest: r02.content_digest,
      mention_span_id: mikeBbqSpan.span_id,
      holder_role: { status: "unattributed" },
      realization_state: "realized_historical",
      temporal_qualification: { status: "undated" }
    });
    expect(valid.status).toBe("admitted");
    if (valid.status === "admitted") {
      expect(valid.mention.verbatim_text).toBe("where we had a BBQ and watched a football game together");
    }
  });

  it("conv-26:53 pet ownership: recovers Luna, Oliver, Bailey while excluding Caroline's Oscar", () => {
    const store = createMentionObservationStore();
    const r17 = exposure({ root_id: "conv-26:53:r17", label: "R17", text: PET_R17_TEXT, recorded_at: "2023-07-12T16:33:00.000Z" });
    const r08 = exposure({ root_id: "conv-26:53:r08", label: "R08", text: PET_R08_TEXT, recorded_at: "2023-08-23T15:31:00.000Z" });
    const r06 = exposure({ root_id: "conv-26:53:r06", label: "R06", text: PET_R06_TEXT, recorded_at: "2023-08-23T15:31:00.000Z" });

    const cat17 = issueHostSpanCatalog(r17);
    const cat08 = issueHostSpanCatalog(r08);
    const cat06 = issueHostSpanCatalog(r06);

    const r17Reg = admitSourceExposureMentions(store, r17, [
      {
        mention_id: "pet-r17-luna",
        root_id: r17.root_id,
        source_version: r17.source_version,
        content_digest: r17.content_digest,
        mention_span_id: requireHostSpan(cat17, "Luna").span_id,
        holder_role: {
          status: "attributed",
          holder_span_id: requireHostSpan(cat17, "Melanie").span_id,
          target_matches_question_subject: true
        },
        realization_state: "realized_current",
        temporal_qualification: { status: "undated" }
      },
      {
        mention_id: "pet-r17-oliver",
        root_id: r17.root_id,
        source_version: r17.source_version,
        content_digest: r17.content_digest,
        mention_span_id: requireHostSpan(cat17, "Oliver").span_id,
        holder_role: {
          status: "attributed",
          holder_span_id: requireHostSpan(cat17, "Melanie").span_id,
          target_matches_question_subject: true
        },
        realization_state: "realized_current",
        temporal_qualification: { status: "undated" }
      }
    ]);

    const r08Reg = admitSourceExposureMentions(store, r08, [
      {
        mention_id: "pet-r08-bailey",
        root_id: r08.root_id,
        source_version: r08.source_version,
        content_digest: r08.content_digest,
        mention_span_id: requireHostSpan(cat08, "Bailey").span_id,
        holder_role: {
          status: "attributed",
          holder_span_id: requireHostSpan(cat08, "Melanie").span_id,
          target_matches_question_subject: true
        },
        realization_state: "realized_current",
        temporal_qualification: { status: "undated" }
      },
      {
        mention_id: "pet-r08-oliver",
        root_id: r08.root_id,
        source_version: r08.source_version,
        content_digest: r08.content_digest,
        mention_span_id: requireHostSpan(cat08, "Oliver").span_id,
        holder_role: {
          status: "attributed",
          holder_span_id: requireHostSpan(cat08, "Melanie").span_id,
          target_matches_question_subject: true
        },
        realization_state: "realized_current",
        temporal_qualification: { status: "undated" }
      },
      {
        mention_id: "pet-r08-oscar",
        root_id: r08.root_id,
        source_version: r08.source_version,
        content_digest: r08.content_digest,
        mention_span_id: requireHostSpan(cat08, "Oscar").span_id,
        holder_role: {
          status: "attributed",
          holder_span_id: requireHostSpan(cat08, "Can you show me one of Oscar?").span_id,
          target_matches_question_subject: false
        },
        realization_state: "realized_current",
        temporal_qualification: { status: "undated" }
      }
    ]);

    const r06Reg = admitSourceExposureMentions(store, r06, [
      {
        mention_id: "pet-r06-oscar",
        root_id: r06.root_id,
        source_version: r06.source_version,
        content_digest: r06.content_digest,
        mention_span_id: requireHostSpan(cat06, "Oscar").span_id,
        holder_role: {
          status: "attributed",
          holder_span_id: requireHostSpan(cat06, "Caroline").span_id,
          target_matches_question_subject: false
        },
        realization_state: "realized_current",
        temporal_qualification: { status: "undated" }
      }
    ]);

    addMentionEqualityEdge(store, {
      edge_id: "eq-oliver",
      left_mention_id: "pet-r17-oliver",
      right_mention_id: "pet-r08-oliver",
      supporting_span_ids: [
        `${r17Reg.exposure_ref}:${requireHostSpan(cat17, "Oliver").span_id}`,
        `${r08Reg.exposure_ref}:${requireHostSpan(cat08, "Oliver").span_id}`
      ],
      compatibility_keys: ["melanie", "oliver"]
    });
    addMentionEqualityEdge(store, {
      edge_id: "eq-oscar",
      left_mention_id: "pet-r08-oscar",
      right_mention_id: "pet-r06-oscar",
      supporting_span_ids: [
        `${r08Reg.exposure_ref}:${requireHostSpan(cat08, "Oscar").span_id}`,
        `${r06Reg.exposure_ref}:${requireHostSpan(cat06, "Oscar").span_id}`
      ],
      compatibility_keys: ["caroline", "oscar"]
    });
    addMentionDifferenceEdge(store, {
      edge_id: "diff-luna-oliver",
      left_mention_id: "pet-r17-luna",
      right_mention_id: "pet-r17-oliver",
      supporting_span_ids: [requireHostSpan(cat17, "Luna and Oliver").span_id]
    });
    addMentionDifferenceEdge(store, {
      edge_id: "diff-luna-bailey",
      left_mention_id: "pet-r17-luna",
      right_mention_id: "pet-r08-bailey",
      supporting_span_ids: [`${r08Reg.exposure_ref}:${requireHostSpan(cat08, "we got another cat named Bailey too").span_id}`]
    });
    addMentionDifferenceEdge(store, {
      edge_id: "diff-oliver-bailey",
      left_mention_id: "pet-r08-oliver",
      right_mention_id: "pet-r08-bailey",
      supporting_span_ids: [requireHostSpan(cat08, "we got another cat named Bailey too").span_id]
    });

    const cert = evaluateMentionRelationGraph(store, {
      temporal_requirement: "any",
      allowed_realization_states: ["realized_current"],
      require_attributed_subject: true
    });
    expect(cert.status).toBe("certified");
    expect(cert.min_distinct).toBe(3);
    expect(cert.max_distinct).toBe(3);
    expect(cert.exact_count).toBe(3);
    const qualifyingMentions = cert.components.filter((c) => c.qualifies_for_task).flatMap((c) => c.mention_ids);
    expect(qualifyingMentions).not.toContain("pet-r08-oscar");
    expect(qualifyingMentions).not.toContain("pet-r06-oscar");
  });

  it("46a3abf7 tanks: certifies 3 distinct realized tanks (1-gal, old 5-gal, new 20-gal), contracts R04/R06 repeats, excludes quarantine plan, and detects E+Delta conflict", () => {
    const store = createMentionObservationStore();
    const r01 = exposure({ root_id: "46a3abf7:n1", label: "R01", text: TANK_R01_TEXT });
    const r02 = exposure({ root_id: "46a3abf7:n2", label: "R02", text: TANK_R02_TEXT });
    const r03 = exposure({ root_id: "46a3abf7:n3", label: "R03", text: TANK_R03_TEXT });
    const r04 = exposure({ root_id: "46a3abf7:n4", label: "R04", text: TANK_R04_TEXT });
    const r06 = exposure({ root_id: "46a3abf7:n6", label: "R06", text: TANK_R06_TEXT });

    const cat01 = issueHostSpanCatalog(r01, {
      requested_subspans: [{
        rel_start: Buffer.byteLength("User: I've also been taking care of a ", "utf8"),
        rel_end: Buffer.byteLength("User: I've also been taking care of a small 1-gallon tank that I set up for a friend's kid", "utf8")
      }]
    });
    const cat02 = issueHostSpanCatalog(r02);
    const cat03 = issueHostSpanCatalog(r03, {
      requested_subspans: [{
        rel_start: Buffer.byteLength("User: I'm thinking about setting up a ", "utf8"),
        rel_end: Buffer.byteLength("User: I'm thinking about setting up a separate quarantine tank", "utf8")
      }]
    });
    const cat04 = issueHostSpanCatalog(r04);
    const cat06 = issueHostSpanCatalog(r06);

    const r01TankReg = admitSourceExposureMentions(store, cat01, [{
      mention_id: "tank-1gal",
      root_id: r01.root_id,
      source_version: r01.source_version,
      content_digest: r01.content_digest,
      mention_span_id: requireHostSpan(cat01, "small 1-gallon tank that I set up for a friend's kid").span_id,
      holder_role: { status: "unattributed" },
      realization_state: "realized_current",
      temporal_qualification: { status: "undated" }
    }]);

    const r02TankReg = admitSourceExposureMentions(store, r02, [
      {
        mention_id: "tank-5gal-r02",
        root_id: r02.root_id,
        source_version: r02.source_version,
        content_digest: r02.content_digest,
        mention_span_id: requireHostSpan(cat02, "My old tank was a 5-gallon one that I got from my cousin").span_id,
        holder_role: { status: "unattributed" },
        realization_state: "realized_historical",
        temporal_qualification: { status: "undated" }
      },
      {
        mention_id: "tank-20gal-r02",
        root_id: r02.root_id,
        source_version: r02.source_version,
        content_digest: r02.content_digest,
        mention_span_id: requireHostSpan(cat02, "I've since set up a new 20-gallon community tank").span_id,
        holder_role: { status: "unattributed" },
        realization_state: "realized_current",
        temporal_qualification: { status: "undated" }
      }
    ]);

    admitSourceExposureMentions(store, cat03, [{
      mention_id: "tank-quarantine-r03",
      root_id: r03.root_id,
      source_version: r03.source_version,
      content_digest: r03.content_digest,
      mention_span_id: requireHostSpan(cat03, "separate quarantine tank").span_id,
      holder_role: { status: "unattributed" },
      realization_state: "planned_or_hypothetical",
      temporal_qualification: { status: "undated" }
    }]);

    const r04TankReg = admitSourceExposureMentions(store, r04, [{
      mention_id: "tank-20gal-r04",
      root_id: r04.root_id,
      source_version: r04.source_version,
      content_digest: r04.content_digest,
      mention_span_id: requireHostSpan(cat04, "I've finally set up my 20-gallon freshwater community tank").span_id,
      holder_role: { status: "unattributed" },
      realization_state: "realized_current",
      temporal_qualification: { status: "undated" }
    }]);

    const r06TankReg = admitSourceExposureMentions(store, r06, [{
      mention_id: "tank-5gal-r06",
      root_id: r06.root_id,
      source_version: r06.source_version,
      content_digest: r06.content_digest,
      mention_span_id: requireHostSpan(cat06, "I have a 5-gallon tank with a solitary betta fish named Finley").span_id,
      holder_role: { status: "unattributed" },
      realization_state: "realized_historical",
      temporal_qualification: { status: "undated" }
    }]);

    addMentionEqualityEdge(store, {
      edge_id: "eq-20gal",
      left_mention_id: "tank-20gal-r02",
      right_mention_id: "tank-20gal-r04",
      supporting_span_ids: [
        `${r02TankReg.exposure_ref}:${requireHostSpan(cat02, "I've since set up a new 20-gallon community tank").span_id}`,
        `${r04TankReg.exposure_ref}:${requireHostSpan(cat04, "I've finally set up my 20-gallon freshwater community tank").span_id}`
      ],
      compatibility_keys: ["20-gallon", "community tank"]
    });
    addMentionEqualityEdge(store, {
      edge_id: "eq-5gal",
      left_mention_id: "tank-5gal-r02",
      right_mention_id: "tank-5gal-r06",
      supporting_span_ids: [
        `${r02TankReg.exposure_ref}:${requireHostSpan(cat02, "My old tank was a 5-gallon one that I got from my cousin").span_id}`,
        `${r06TankReg.exposure_ref}:${requireHostSpan(cat06, "I have a 5-gallon tank with a solitary betta fish named Finley").span_id}`
      ],
      compatibility_keys: ["5-gallon", "Finley", "cousin"]
    });

    addMentionDifferenceEdge(store, {
      edge_id: "diff-1-5",
      left_mention_id: "tank-1gal",
      right_mention_id: "tank-5gal-r02",
      supporting_span_ids: [`${r01TankReg.exposure_ref}:${requireHostSpan(cat01, "small 1-gallon tank that I set up for a friend's kid").span_id}`]
    });
    addMentionDifferenceEdge(store, {
      edge_id: "diff-1-20",
      left_mention_id: "tank-1gal",
      right_mention_id: "tank-20gal-r02",
      supporting_span_ids: [`${r01TankReg.exposure_ref}:${requireHostSpan(cat01, "small 1-gallon tank that I set up for a friend's kid").span_id}`]
    });
    addMentionDifferenceEdge(store, {
      edge_id: "diff-5-20",
      left_mention_id: "tank-5gal-r02",
      right_mention_id: "tank-20gal-r02",
      supporting_span_ids: [requireHostSpan(cat02, "I've since set up a new 20-gallon community tank").span_id]
    });

    const realized = evaluateMentionRelationGraph(store, {
      temporal_requirement: "any",
      allowed_realization_states: ["realized_current", "realized_historical"]
    });
    expect(realized.status).toBe("certified");
    expect(realized.min_distinct).toBe(3);
    expect(realized.max_distinct).toBe(3);
    expect(realized.exact_count).toBe(3);

    // Strictly current-only distinguishes the historical 5-gallon tank without erasing it.
    const currentOnly = evaluateMentionRelationGraph(store, {
      temporal_requirement: "any",
      allowed_realization_states: ["realized_current"]
    });
    expect(currentOnly.min_distinct).toBe(2);
    expect(currentOnly.max_distinct).toBe(2);

    // Equating two mentions already separated by Delta produces explicit conflict.
    addMentionEqualityEdge(store, {
      edge_id: "eq-bad-5-20",
      left_mention_id: "tank-5gal-r02",
      right_mention_id: "tank-20gal-r02",
      supporting_span_ids: [requireHostSpan(cat02, "I've since set up a new 20-gallon community tank").span_id],
      compatibility_keys: ["tank"]
    });
    const conflicted = evaluateMentionRelationGraph(store, {
      temporal_requirement: "any",
      allowed_realization_states: ["realized_current", "realized_historical"]
    });
    expect(conflicted.status).toBe("conflict");
  });

  it("60159905 dinner events: preserves Mike undated state, emits zero-weight gap before R22, supports DRed withdrawal/recovery, and Algorithm D packs R02+R20+R22 in 1,067 B", () => {
    const store = createMentionObservationStore();
    const r01 = exposure({ root_id: "60159905:s41:m0", label: "R01", text: DINNER_R01_TEXT, recorded_at: "2023-05-29T18:47:00.000Z" });
    const r02 = exposure({ root_id: "60159905:s4:m4", label: "R02", text: DINNER_R02_TEXT, recorded_at: "2023-05-21T19:16:00.000Z", delivery_id: "del-1" });
    const r03 = exposure({ root_id: "60159905:s0:m0", label: "R03", text: DINNER_R03_TEXT, recorded_at: "2023-05-20T02:28:00.000Z" });
    const r20 = exposure({ root_id: "60159905:s8:m0", label: "R20", text: DINNER_R20_TEXT, recorded_at: "2023-05-22T10:28:00.000Z" });
    const r22 = exposure({ root_id: "60159905:s4:m2", label: "R22", text: DINNER_R22_TEXT, recorded_at: "2023-05-21T19:16:00.000Z" });

    const cat02 = issueHostSpanCatalog(r02);
    const cat20 = issueHostSpanCatalog(r20);
    const cat22 = issueHostSpanCatalog(r22);

    const policy = {
      temporal_requirement: "within_window" as const,
      allowed_realization_states: ["realized_current" as const, "realized_historical" as const]
    };

    const r02Candidates: MentionCandidateInput[] = [
      {
        mention_id: "din-r02-alex",
        root_id: r02.root_id,
        source_version: r02.source_version,
        content_digest: r02.content_digest,
        mention_span_id: requireHostSpan(cat02, "like the ones we had at Alex's place yesterday").span_id,
        compatibility_keys: ["Alex", "potluck"],
        holder_role: { status: "unattributed" },
        realization_state: "realized_historical",
        temporal_qualification: {
          status: "qualified",
          time_span_id: requireHostSpan(cat02, "yesterday").span_id,
          compatibility: "within_window"
        }
      },
      {
        mention_id: "din-r02-mike",
        root_id: r02.root_id,
        source_version: r02.source_version,
        content_digest: r02.content_digest,
        mention_span_id: requireHostSpan(cat02, "where we had a BBQ and watched a football game together").span_id,
        compatibility_keys: ["Mike", "BBQ", "football", "game"],
        holder_role: { status: "unattributed" },
        realization_state: "realized_historical",
        temporal_qualification: { status: "undated" }
      }
    ];
    const r20Candidates: MentionCandidateInput[] = [
      {
        mention_id: "din-r20-sarah",
        root_id: r20.root_id,
        source_version: r20.source_version,
        content_digest: r20.content_digest,
        mention_span_id: requireHostSpan(cat20, "I attended a lovely Italian feast at Sarah's place last week").span_id,
        compatibility_keys: ["Sarah", "Italian", "feast"],
        holder_role: { status: "unattributed" },
        realization_state: "realized_historical",
        temporal_qualification: {
          status: "qualified",
          time_span_id: requireHostSpan(cat20, "last week").span_id,
          compatibility: "within_window"
        }
      }
    ];
    const r22Candidates: MentionCandidateInput[] = [
      {
        mention_id: "din-r22-mike",
        root_id: r22.root_id,
        source_version: r22.source_version,
        content_digest: r22.content_digest,
        mention_span_id: requireHostSpan(cat22, "like the one we had at Mike's place two weeks ago").span_id,
        compatibility_keys: ["Mike", "BBQ", "football", "game"],
        holder_role: { status: "unattributed" },
        realization_state: "realized_historical",
        temporal_qualification: {
          status: "qualified",
          time_span_id: requireHostSpan(cat22, "two weeks ago").span_id,
          compatibility: "within_window"
        }
      }
    ];

    // Step A: Before R22 is seen (R02 + R20 only)
    const din02Reg = admitSourceExposureMentions(store, r02, r02Candidates);
    const din20Reg = admitSourceExposureMentions(store, r20, r20Candidates);
    addMentionDifferenceEdge(store, {
      edge_id: "diff-alex-sarah",
      left_mention_id: "din-r02-alex",
      right_mention_id: "din-r20-sarah",
      supporting_span_ids: [`${din20Reg.exposure_ref}:${requireHostSpan(cat20, "I attended a lovely Italian feast at Sarah's place last week").span_id}`]
    });
    addMentionDifferenceEdge(store, {
      edge_id: "diff-alex-mike-r02",
      left_mention_id: "din-r02-alex",
      right_mention_id: "din-r02-mike",
      supporting_span_ids: [requireHostSpan(cat02, "where we had a BBQ and watched a football game together").span_id]
    });
    addMentionDifferenceEdge(store, {
      edge_id: "diff-sarah-mike-r02",
      left_mention_id: "din-r20-sarah",
      right_mention_id: "din-r02-mike",
      supporting_span_ids: [`${din02Reg.exposure_ref}:${requireHostSpan(cat02, "where we had a BBQ and watched a football game together").span_id}`]
    });

    const beforeR22 = evaluateMentionRelationGraph(store, policy);
    expect(beforeR22.min_distinct).toBe(2);
    expect(beforeR22.max_distinct).toBe(2);
    const mikeBefore = beforeR22.components.find((c) => c.mention_ids.includes("din-r02-mike"));
    expect(mikeBefore?.temporal.status).toBe("undated");

    // Task-local gap BEFORE R22 is seen: targets R22 directory clue or bridge recall with zero affirmative weight.
    const gapBeforeR22 = assessTaskLocalGaps({
      task_revision: "rev-1",
      evaluation: beforeR22,
      policy,
      admitted_mentions: [...store.mentionsById.values()],
      exposures: [r02, r20],
      directory_entries: [
        { label: "R22", delivery_id: "del-1", line: "I've also had a great experience with a BBQ theme, like the one we had at Mike's place..." },
        { label: "R15", delivery_id: "del-1", line: "vegan recipes with cashew cream" }
      ],
      query_tokens: ["how", "many", "dinner", "parties", "attended", "past", "month"]
    });
    expect(gapBeforeR22.stopping_state).toBe("actionable_gap");
    expect(gapBeforeR22.gaps).toHaveLength(1);
    expect(gapBeforeR22.gaps[0]).toMatchObject({
      missing_distinction: "temporal_qualification",
      disagreement: ["within_window", "outside_window"],
      evidence_weight: 0,
      legal_action: { kind: "open_directory_entry", label: "R22", delivery_id: "del-1" }
    });

    // Without directory clues, falls back to bounded bridge recall hint from non-query tokens.
    const bridgeGap = assessTaskLocalGaps({
      task_revision: "rev-1",
      evaluation: beforeR22,
      policy,
      admitted_mentions: [...store.mentionsById.values()],
      exposures: [r02, r20],
      query_tokens: ["how", "many", "dinner", "parties", "attended", "past", "month"]
    });
    expect(bridgeGap.gaps[0]?.legal_action).toMatchObject({ kind: "bridge_recall" });

    // Step B: Admit R22 and cross-record equality edge E(R02.Mike, R22.Mike).
    const admitR22AndEdges = () => {
      const din22Reg = admitSourceExposureMentions(store, r22, r22Candidates);
      addMentionEqualityEdge(store, {
        edge_id: "eq-mike-bbq",
        left_mention_id: "din-r02-mike",
        right_mention_id: "din-r22-mike",
        supporting_span_ids: [
          `${din02Reg.exposure_ref}:${requireHostSpan(cat02, "where we had a BBQ and watched a football game together").span_id}`,
          `${din22Reg.exposure_ref}:${requireHostSpan(cat22, "where we watched a football game together").span_id}`
        ],
        compatibility_keys: ["Mike", "BBQ", "football game"]
      });
    };
    admitR22AndEdges();

    const withR22 = evaluateMentionRelationGraph(store, policy);
    expect(withR22.status).toBe("certified");
    expect(withR22.min_distinct).toBe(3);
    expect(withR22.max_distinct).toBe(3);
    expect(withR22.exact_count).toBe(3);
    const mikeCompleted = withR22.components.find((c) => c.mention_ids.includes("din-r02-mike"));
    expect(mikeCompleted?.temporal.status).toBe("within_window");
    expect(mikeCompleted?.temporal.derived_from_cross_record).toBe(true);
    expect(mikeCompleted?.temporal.premises.map((p) => p.root_id)).toEqual([r02.root_id, r22.root_id]);

    const determined = assessTaskLocalGaps({
      task_revision: "rev-2",
      evaluation: withR22,
      policy,
      admitted_mentions: [...store.mentionsById.values()],
      exposures: [r02, r20, r22]
    });
    expect(determined.stopping_state).toBe("determined");
    expect(determined.gaps).toHaveLength(0);

    // Step C: DRed withdrawal of R22 invalidates Mike's derived within_window while preserving R02's undated core.
    const withdrawal = withdrawSourceExposure(store, r22.root_id);
    expect(withdrawal.removed_mention_ids).toEqual(["din-r22-mike"]);
    expect(withdrawal.removed_equality_edge_ids).toEqual(["eq-mike-bbq"]);
    const afterWithdraw = evaluateMentionRelationGraph(store, policy);
    expect(afterWithdraw.min_distinct).toBe(2);
    expect(afterWithdraw.components.find((c) => c.mention_ids.includes("din-r02-mike"))?.temporal.status).toBe("undated");

    // Replacing R22 with a changed/empty version leaves Mike undated; restoring R22 at valid version recovers 3.
    const r22Changed = exposure({ root_id: r22.root_id, label: "R22", text: "User: Unrelated text.", version: "v2" });
    replaceSourceExposure(store, r22Changed, []);
    expect(evaluateMentionRelationGraph(store, policy).min_distinct).toBe(2);

    const din22Restored = replaceSourceExposure(store, r22, r22Candidates);
    addMentionEqualityEdge(store, {
      edge_id: "eq-mike-bbq",
      left_mention_id: "din-r02-mike",
      right_mention_id: "din-r22-mike",
      supporting_span_ids: [
        `${din02Reg.exposure_ref}:${requireHostSpan(cat02, "where we had a BBQ and watched a football game together").span_id}`,
        `${din22Restored.exposure_ref}:${requireHostSpan(cat22, "where we watched a football game together").span_id}`
      ],
      compatibility_keys: ["Mike", "BBQ", "football game"]
    });
    expect(evaluateMentionRelationGraph(store, policy).exact_count).toBe(3);

    // Step D: Algorithm D selection under 3-slot, 1,093-byte budget with incumbent R01+R02+R03.
    const packCandidates: PackCandidatePassage[] = [
      {
        candidate_id: "R01",
        root_id: r01.root_id,
        source_version: r01.source_version,
        content_digest: r01.content_digest,
        label: "R01",
        intervals: [{ root_id: r01.root_id, source_version: r01.source_version, content_digest: r01.content_digest, start_byte: 0, end_byte: 246 }],
        unlocked_component_ids: [],
        obligation_ids: [],
        access_position: 1
      },
      {
        candidate_id: "R02",
        root_id: r02.root_id,
        source_version: r02.source_version,
        content_digest: r02.content_digest,
        label: "R02",
        intervals: [{ root_id: r02.root_id, source_version: r02.source_version, content_digest: r02.content_digest, start_byte: 0, end_byte: 485 }],
        unlocked_component_ids: ["alex"],
        obligation_ids: ["alex_yesterday"],
        access_position: 2
      },
      {
        candidate_id: "R03",
        root_id: r03.root_id,
        source_version: r03.source_version,
        content_digest: r03.content_digest,
        label: "R03",
        intervals: [{ root_id: r03.root_id, source_version: r03.source_version, content_digest: r03.content_digest, start_byte: 0, end_byte: 362 }],
        unlocked_component_ids: [],
        obligation_ids: [],
        access_position: 3
      },
      {
        candidate_id: "R20",
        root_id: r20.root_id,
        source_version: r20.source_version,
        content_digest: r20.content_digest,
        label: "R20",
        intervals: [{ root_id: r20.root_id, source_version: r20.source_version, content_digest: r20.content_digest, start_byte: 0, end_byte: 249 }],
        unlocked_component_ids: ["sarah"],
        obligation_ids: ["sarah_last_week"],
        access_position: 20
      },
      {
        candidate_id: "R22",
        root_id: r22.root_id,
        source_version: r22.source_version,
        content_digest: r22.content_digest,
        label: "R22",
        intervals: [{ root_id: r22.root_id, source_version: r22.source_version, content_digest: r22.content_digest, start_byte: 0, end_byte: 333 }],
        unlocked_component_ids: ["mike"],
        obligation_ids: ["mike_two_weeks_ago"],
        access_position: 22
      }
    ];
    const candidateMentionIds = new Map<string, readonly string[]>([
      ["R01", []],
      ["R02", ["din-r02-alex", "din-r02-mike"]],
      ["R03", []],
      ["R20", ["din-r20-sarah"]],
      ["R22", ["din-r22-mike"]]
    ]);

    const optimal = selectJointIntervalUnionPack({
      candidates: packCandidates,
      max_slots: 3,
      max_source_bytes: 1093,
      incumbent_candidate_ids: ["R01", "R02", "R03"],
      relation_context: { store, policy, candidate_mention_ids: candidateMentionIds },
      meter: new SourceSemanticResourceLedger({ work_units: 100_000, memory_bytes: 2_000_000 })
    });
    expect(optimal.status).toBe("optimal");
    expect(optimal.used_incumbent_fallback).toBe(false);
    expect([...optimal.selected_candidate_ids].sort()).toEqual(["R02", "R20", "R22"]);
    expect(optimal.total_slots).toBe(3);
    expect(optimal.total_interval_union_bytes).toBe(1067);
    expect(optimal.certified_min_distinct).toBe(3);
    expect(optimal.certified_max_distinct).toBe(3);

    // Exhausted ledger retains the feasible incumbent R01+R02+R03 = 1,093 B.
    const exhausted = selectJointIntervalUnionPack({
      candidates: packCandidates,
      max_slots: 3,
      max_source_bytes: 1093,
      incumbent_candidate_ids: ["R01", "R02", "R03"],
      relation_context: { store, policy, candidate_mention_ids: candidateMentionIds },
      meter: new SourceSemanticResourceLedger({ work_units: 94, memory_bytes: 2_000_000 })
    });
    expect(exhausted.status).toBe("incumbent_retained_on_exhaustion");
    expect(exhausted.used_incumbent_fallback).toBe(true);
    expect(exhausted.selected_candidate_ids).toEqual(["R01", "R02", "R03"]);
    expect(exhausted.total_interval_union_bytes).toBe(1093);
  });

  it("certifies exact chi(C5)=3 for m<=16, greedy clique bound for m>16, and versioned physical interval-union byte charging", () => {
    // C5 partial difference graph -> chi(C5) = 3, m = 5 -> [3, 5]
    const store5 = createMentionObservationStore();
    const exp5 = exposure({ root_id: "c5-root", text: "alpha bravo charlie delta echo" });
    const cat5 = issueHostSpanCatalog(exp5, {
      requested_subspans: [
        { rel_start: 0, rel_end: 5 },
        { rel_start: 6, rel_end: 11 },
        { rel_start: 12, rel_end: 19 },
        { rel_start: 20, rel_end: 25 },
        { rel_start: 26, rel_end: 30 }
      ]
    });
    const tokens = ["alpha", "bravo", "charlie", "delta", "echo"];
    admitSourceExposureMentions(store5, cat5, tokens.map((t) => ({
      mention_id: `m-${t}`,
      root_id: exp5.root_id,
      source_version: exp5.source_version,
      content_digest: exp5.content_digest,
      mention_span_id: requireHostSpan(cat5, t).span_id,
      holder_role: { status: "unattributed" },
      realization_state: "realized_current",
      temporal_qualification: { status: "undated" }
    })));
    for (let i = 0; i < 5; i += 1) {
      const a = tokens[i]!;
      const b = tokens[(i + 1) % 5]!;
      addMentionDifferenceEdge(store5, {
        edge_id: `c5-${i}`,
        left_mention_id: `m-${a}`,
        right_mention_id: `m-${b}`,
        supporting_span_ids: [requireHostSpan(cat5, a).span_id]
      });
    }
    const c5Cert = evaluateMentionRelationGraph(store5, {
      temporal_requirement: "any",
      allowed_realization_states: ["realized_current"]
    });
    expect(c5Cert.bound_status).toBe("exact_chromatic");
    expect(c5Cert.min_distinct).toBe(3);
    expect(c5Cert.max_distinct).toBe(5);
    expect(c5Cert.exact_count).toBeUndefined();

    // m > 16 uses greedy clique lower bound
    const store18 = createMentionObservationStore();
    const words = Array.from({ length: 18 }, (_, i) => `item${String(i).padStart(2, "0")}`);
    const text18 = words.join(" ");
    const exp18 = exposure({ root_id: "r18", text: text18 });
    const spans18 = words.map((_, i) => ({ rel_start: i * 7, rel_end: i * 7 + 6 }));
    const cat18 = issueHostSpanCatalog(exp18, { requested_subspans: spans18 });
    admitSourceExposureMentions(store18, cat18, words.map((w) => ({
      mention_id: w,
      root_id: exp18.root_id,
      source_version: exp18.source_version,
      content_digest: exp18.content_digest,
      mention_span_id: requireHostSpan(cat18, w).span_id,
      holder_role: { status: "unattributed" },
      realization_state: "realized_current",
      temporal_qualification: { status: "undated" }
    })));
    // Build a 4-clique on first 4 items
    for (let i = 0; i < 4; i += 1) {
      for (let j = i + 1; j < 4; j += 1) {
        addMentionDifferenceEdge(store18, {
          edge_id: `k4-${i}-${j}`,
          left_mention_id: words[i]!,
          right_mention_id: words[j]!,
          supporting_span_ids: [requireHostSpan(cat18, words[i]!).span_id]
        });
      }
    }
    const bound18 = evaluateMentionRelationGraph(store18, {
      temporal_requirement: "any",
      allowed_realization_states: ["realized_current"]
    });
    expect(bound18.bound_status).toBe("clique_lower_bound");
    expect(bound18.min_distinct).toBe(4);
    expect(bound18.max_distinct).toBe(18);

    // Physical interval-union merges overlapping intervals on same versioned root, keeps distinct versions separate.
    const unionBytes = computeVersionedIntervalUnionBytes([
      {
        candidate_id: "c1",
        root_id: "r1",
        source_version: "v1",
        content_digest: "d1",
        intervals: [{ root_id: "r1", source_version: "v1", content_digest: "d1", start_byte: 0, end_byte: 100 }],
        unlocked_component_ids: [],
        obligation_ids: [],
        access_position: 1
      },
      {
        candidate_id: "c2",
        root_id: "r1",
        source_version: "v1",
        content_digest: "d1",
        intervals: [{ root_id: "r1", source_version: "v1", content_digest: "d1", start_byte: 60, end_byte: 150 }],
        unlocked_component_ids: [],
        obligation_ids: [],
        access_position: 2
      },
      {
        candidate_id: "c3",
        root_id: "r1",
        source_version: "v2",
        content_digest: "d2",
        intervals: [{ root_id: "r1", source_version: "v2", content_digest: "d2", start_byte: 0, end_byte: 50 }],
        unlocked_component_ids: [],
        obligation_ids: [],
        access_position: 3
      }
    ]);
    expect(unionBytes).toBe(200);
  });

  it("accumulates disjoint same-version slices (Page-1 + open_at) while DRed-purging on version change", () => {
    const store = createMentionObservationStore();
    const fullDoc = "Turn 1: We adopted Luna in June.\nTurn 2: Later in August we adopted Bailey.";
    const digestV1 = sha256(fullDoc);
    const slice1Text = "Turn 1: We adopted Luna in June.";
    const slice2Start = Buffer.byteLength("Turn 1: We adopted Luna in June.\n", "utf8");
    const slice2Text = "Turn 2: Later in August we adopted Bailey.";
    const exp1: SourceExposureDescriptor = {
      workspace_id: "ws-bench-replay",
      root_id: "long-session-root",
      source_version: "v1",
      content_digest: digestV1,
      start_byte: 0,
      end_byte: Buffer.byteLength(slice1Text, "utf8"),
      text: slice1Text
    };
    const exp2: SourceExposureDescriptor = {
      workspace_id: "ws-bench-replay",
      root_id: "long-session-root",
      source_version: "v1",
      content_digest: digestV1,
      start_byte: slice2Start,
      end_byte: slice2Start + Buffer.byteLength(slice2Text, "utf8"),
      text: slice2Text
    };
    const cat1 = issueHostSpanCatalog(exp1);
    const cat2 = issueHostSpanCatalog(exp2);
    const reg1 = admitSourceExposureMentions(store, cat1, [{
      mention_id: "m-luna",
      root_id: exp1.root_id,
      source_version: "v1",
      content_digest: digestV1,
      mention_span_id: requireHostSpan(cat1, "Luna").span_id,
      holder_role: { status: "unattributed" },
      realization_state: "realized_current",
      temporal_qualification: { status: "undated" }
    }]);
    const reg2 = admitSourceExposureMentions(store, cat2, [{
      mention_id: "m-bailey",
      root_id: exp2.root_id,
      source_version: "v1",
      content_digest: digestV1,
      mention_span_id: requireHostSpan(cat2, "Bailey").span_id,
      holder_role: { status: "unattributed" },
      realization_state: "realized_current",
      temporal_qualification: { status: "undated" }
    }]);
    addMentionDifferenceEdge(store, {
      edge_id: "diff-luna-bailey",
      left_mention_id: "m-luna",
      right_mention_id: "m-bailey",
      supporting_span_ids: [
        `${reg1.exposure_ref}:${requireHostSpan(cat1, "Luna").span_id}`,
        `${reg2.exposure_ref}:${requireHostSpan(cat2, "Bailey").span_id}`
      ]
    });
    const combined = evaluateMentionRelationGraph(store, {
      temporal_requirement: "any",
      allowed_realization_states: ["realized_current"]
    });
    expect(combined.exact_count).toBe(2);

    // Admitting v2 on the same root_id automatically DRed-purges v1 slices and edges.
    const docV2 = "Turn 1: only Oliver remains.";
    const expV2 = exposure({ root_id: "long-session-root", text: docV2, version: "v2" });
    const catV2 = issueHostSpanCatalog(expV2);
    admitSourceExposureMentions(store, catV2, [{
      mention_id: "m-oliver-v2",
      root_id: expV2.root_id,
      source_version: "v2",
      content_digest: expV2.content_digest,
      mention_span_id: requireHostSpan(catV2, "Oliver").span_id,
      holder_role: { status: "unattributed" },
      realization_state: "realized_current",
      temporal_qualification: { status: "undated" }
    }]);
    const afterV2 = evaluateMentionRelationGraph(store, {
      temporal_requirement: "any",
      allowed_realization_states: ["realized_current"]
    });
    expect(afterV2.exact_count).toBe(1);
    expect(store.equalityEdges.size).toBe(0);
    expect(store.differenceEdges.size).toBe(0);
  });

  it("issues S1..Sk / E1..Em / M1..Mn handles with zero sha256, rejects role-header-only mention spans, prevents bare S1 collisions, and retains 3-slot zero-signal incumbents", () => {
    const store = createMentionObservationStore();
    const rootHash = sha256("doc-a");
    const r02 = exposure({ root_id: rootHash, label: "R02", text: DINNER_R02_TEXT, recorded_at: "2023-05-21T19:16:00.000Z" });
    const r22 = exposure({ root_id: sha256("doc-b"), label: "R22", text: DINNER_R22_TEXT, recorded_at: "2023-05-21T19:16:00.000Z" });
    const cat02 = issueHostSpanCatalog(r02);
    const cat22 = issueHostSpanCatalog(r22);

    expect(cat02.spans[0]?.span_id).toBe("S1");
    expect(cat22.spans[0]?.span_id).toBe("S1");
    for (const span of [...cat02.spans, ...cat22.spans]) {
      expect(span.span_id).toMatch(/^S\d+$/u);
      expect(span.span_id).not.toContain("sha256");
      expect(span.span_id).not.toContain(rootHash);
    }

    const formattedCatalog = formatSpanCatalogForModel(cat02);
    expect(formattedCatalog).toContain('[S1] (clause) "User"');
    expect(formattedCatalog).toContain("[S2] (sentence)");
    expect(formattedCatalog).toContain("[S3] (exposure)");
    expect(formattedCatalog).not.toContain("sha256");
    expect(formattedCatalog).not.toContain(rootHash);

    // Role-header-only mention span ("User" / "Assistant:") is rejected while holder_span "User" is allowed.
    const roleCat = issueHostSpanCatalog(exposure({
      root_id: "role-check",
      text: "User: We adopted Luna.\nAssistant: Great!"
    }));
    const userSpan = requireHostSpan(roleCat, "User");
    const assistantSpan = requireHostSpan(roleCat, "Assistant");
    const lunaSpan = requireHostSpan(roleCat, "Luna");
    expect(admitGroundedMention(roleCat, {
      mention_id: "bad-role-user",
      root_id: roleCat.exposure.root_id,
      source_version: roleCat.exposure.source_version,
      content_digest: roleCat.exposure.content_digest,
      mention_span_id: userSpan.span_id,
      holder_role: { status: "unattributed" },
      realization_state: "realized_current",
      temporal_qualification: { status: "undated" }
    })).toMatchObject({ status: "rejected", reason: "role_header_only_rejected" });
    expect(admitGroundedMention(roleCat, {
      mention_id: "bad-role-assistant",
      root_id: roleCat.exposure.root_id,
      source_version: roleCat.exposure.source_version,
      content_digest: roleCat.exposure.content_digest,
      mention_span_id: assistantSpan.span_id,
      holder_role: { status: "unattributed" },
      realization_state: "realized_current",
      temporal_qualification: { status: "undated" }
    })).toMatchObject({ status: "rejected", reason: "role_header_only_rejected" });
    expect(admitGroundedMention(roleCat, {
      mention_id: "good-holder-user",
      root_id: roleCat.exposure.root_id,
      source_version: roleCat.exposure.source_version,
      content_digest: roleCat.exposure.content_digest,
      mention_span_id: lunaSpan.span_id,
      holder_role: { status: "attributed", holder_span_id: userSpan.span_id, target_matches_question_subject: true },
      realization_state: "realized_current",
      temporal_qualification: { status: "undated" }
    })).toMatchObject({ status: "admitted" });

    // Model mention codec: normalizes 3 / "3" / "[S3]" / "s3", assigns E1/E2 + M1..Mn, and rejects unknown span refs safely.
    const mikeSpan02 = requireHostSpan(cat02, "where we had a BBQ and watched a football game together");
    const mikeOrdinal02 = Number(mikeSpan02.span_id.slice(1));
    const userSpan02 = requireHostSpan(cat02, "User");
    const adm02 = admitModelMentionProposals(store, cat02, [
      {
        mention_span: `[${mikeSpan02.span_id.toLowerCase()}]`,
        holder_span: userSpan02.span_id,
        target_matches_question_subject: true,
        realization_state: "realized_historical",
        temporal_status: "undated",
        compatibility_keys: ["Mike", "BBQ"]
      },
      {
        mention_span: 9999,
        holder_span: null,
        target_matches_question_subject: true,
        realization_state: "realized_historical",
        temporal_status: "undated"
      },
      {
        mention_span: mikeOrdinal02,
        holder_span: "S9999",
        target_matches_question_subject: true,
        realization_state: "realized_historical",
        temporal_status: "undated"
      }
    ]);
    expect(adm02.exposure_ref).toBe("E1");
    expect(adm02.admissions[0]).toMatchObject({ status: "admitted", mention: { mention_id: "M1", exposure_ref: "E1" } });
    expect(adm02.admissions[1]).toMatchObject({ status: "rejected", mention_id: "M2", reason: "unknown_mention_span" });
    expect(adm02.admissions[2]).toMatchObject({ status: "rejected", mention_id: "M3", reason: "unknown_qualifier_span" });

    const mikeSpan22 = requireHostSpan(cat22, "like the one we had at Mike's place two weeks ago");
    const timeSpan22 = requireHostSpan(cat22, "two weeks ago");
    const adm22 = admitModelMentionProposals(store, cat22, [
      {
        mention_span: mikeSpan22.span_id.slice(1),
        holder_span: null,
        target_matches_question_subject: true,
        realization_state: "realized_historical",
        temporal_status: "within_window",
        time_span: `[${timeSpan22.span_id}]`,
        compatibility_keys: ["Mike", "BBQ"]
      }
    ]);
    expect(adm22.exposure_ref).toBe("E2");
    expect(adm22.admissions[0]).toMatchObject({ status: "admitted", mention: { mention_id: "M4", exposure_ref: "E2" } });

    const mentionsJson = formatMentionsForRelationModel(store);
    expect(mentionsJson).not.toContain("sha256");
    expect(mentionsJson).not.toContain(rootHash);
    expect(JSON.parse(mentionsJson)).toEqual([
      {
        mention_id: "M1",
        exposure_ref: "E1",
        source_label: "R02",
        recorded_at: "2023-05-21T19:16:00.000Z",
        verbatim_text: mikeSpan02.text,
        holder_text: "User",
        realization_state: "realized_historical",
        temporal_status: "undated",
        compatibility_keys: ["Mike", "BBQ"]
      },
      {
        mention_id: "M4",
        exposure_ref: "E2",
        source_label: "R22",
        recorded_at: "2023-05-21T19:16:00.000Z",
        verbatim_text: mikeSpan22.text,
        holder_text: null,
        realization_state: "realized_historical",
        temporal_status: "within_window",
        compatibility_keys: ["Mike", "BBQ"]
      }
    ]);

    // Ambiguous bare "S1" across endpoints rejects with VALIDATION; missing ref rejects with NOT_FOUND.
    expect(() =>
      addMentionEqualityEdge(store, {
        edge_id: "ambig-s1",
        left_mention_id: "M1",
        right_mention_id: "M4",
        supporting_span_ids: ["S1"],
        compatibility_keys: ["Mike"]
      })
    ).toThrow(/ambiguous bare supporting span_id S1/u);
    expect(() =>
      addMentionDifferenceEdge(store, {
        edge_id: "missing-s999",
        left_mention_id: "M1",
        right_mention_id: "M4",
        supporting_span_ids: ["E1:S9999"]
      })
    ).toThrow(/not in an active exposure catalog/u);

    // Model relation codec binds valid pairs with automatic endpoint supporting_spans.
    const rel = admitModelRelationProposals(store, {
      equality_edges: [{ left_mention_id: "M1", right_mention_id: "M4", compatibility_keys: ["Mike", "BBQ"] }]
    });
    expect(rel.admitted_equality_edges).toHaveLength(1);
    expect(rel.admitted_equality_edges[0]!.supporting_spans).toHaveLength(2);
    expect(
      evaluateMentionRelationGraph(store, {
        temporal_requirement: "within_window",
        allowed_realization_states: ["realized_historical"]
      }).exact_count
    ).toBe(1);

    // Withdrawing r02 must NOT collide on "S1" in r22, and removes eq edge whose span belonged to r02.
    const withdrawn = withdrawSourceExposure(store, r02.root_id);
    expect(withdrawn.removed_mention_ids).toEqual(["M1"]);
    expect(withdrawn.removed_equality_edge_ids).toEqual([rel.admitted_equality_edges[0]!.edge_id]);
    expect(store.mentionsById.has("M4")).toBe(true);

    // Algorithm D: empty semantic graph never shrinks a 3-slot incumbent (R01+R02+R03) down to 1 slot (R01).
    const emptyStore = createMentionObservationStore();
    const zeroPackCandidates: PackCandidatePassage[] = ["R01", "R02", "R03"].map((id, idx) => ({
      candidate_id: id,
      root_id: `zero-root-${id}`,
      source_version: "v1",
      content_digest: sha256(id),
      label: id,
      intervals: [{ root_id: `zero-root-${id}`, source_version: "v1", content_digest: sha256(id), start_byte: 0, end_byte: 100 }],
      unlocked_component_ids: [],
      obligation_ids: [],
      access_position: idx + 1
    }));
    const retained3 = selectJointIntervalUnionPack({
      candidates: zeroPackCandidates,
      max_slots: 3,
      max_source_bytes: 500,
      incumbent_candidate_ids: ["R01", "R02", "R03"],
      relation_context: {
        store: emptyStore,
        policy: { temporal_requirement: "any", allowed_realization_states: ["realized_current"] },
        candidate_mention_ids: new Map([["R01", []], ["R02", []], ["R03", []]])
      },
      meter: new SourceSemanticResourceLedger({ work_units: 10_000, memory_bytes: 500_000 })
    });
    expect(retained3.selected_candidate_ids).toEqual(["R01", "R02", "R03"]);
    expect(retained3.total_slots).toBe(3);
  });

  it("enforces conflict-consistent model relation admission, coordinated sub-clauses, and cross-mention holder completion", () => {
    const store = createMentionObservationStore();
    const cat02 = issueHostSpanCatalog(
      exposure({ root_id: "60159905:r02", label: "R02", text: DINNER_R02_TEXT, recorded_at: "2023-05-21T19:16:00.000Z" })
    );
    // Coordinated sub-clause spans separate Alex's dated potluck from Mike's undated BBQ without requiring the whole sentence.
    const alexClause = requireHostSpan(
      cat02,
      "like the ones we had at Alex's place yesterday, where we had a potluck and tried out different cuisines from around the world"
    );
    const mikeClause = requireHostSpan(cat02, "at Mike's place, where we had a BBQ and watched a football game together");
    expect(alexClause.abs_end).toBeLessThanOrEqual(mikeClause.abs_start);

    // Individual proper tokens ("Luna", "Oliver") and first-person possessives ("we") are issued on PET_R08_TEXT.
    const cat08 = issueHostSpanCatalog(exposure({ root_id: "conv-26:53:r08", label: "R08", text: PET_R08_TEXT }));
    const cat17 = issueHostSpanCatalog(exposure({ root_id: "conv-26:53:r17", label: "R17", text: PET_R17_TEXT }));
    const weSpan08 = requireHostSpan(cat08, "we");
    const baileySpan08 = requireHostSpan(cat08, "Bailey");
    const compoundSpan08 = requireHostSpan(cat08, "Luna Oliver");
    const lunaSpan17 = requireHostSpan(cat17, "Luna");
    const oliverSpan17 = requireHostSpan(cat17, "Oliver");
    const melanieSpan17 = requireHostSpan(cat17, "Melanie");

    admitModelMentionProposals(store, cat08, [
      {
        mention_span: baileySpan08.span_id,
        holder_span: weSpan08.span_id,
        target_matches_question_subject: true,
        realization_state: "realized_current",
        temporal_status: "undated",
        compatibility_keys: ["bailey"]
      },
      {
        mention_span: compoundSpan08.span_id,
        holder_span: null,
        target_matches_question_subject: true,
        realization_state: "realized_current",
        temporal_status: "undated",
        compatibility_keys: ["luna", "oliver"]
      }
    ]);
    admitModelMentionProposals(store, cat17, [
      {
        mention_span: lunaSpan17.span_id,
        holder_span: melanieSpan17.span_id,
        target_matches_question_subject: true,
        realization_state: "realized_current",
        temporal_status: "undated",
        compatibility_keys: ["luna"]
      },
      {
        mention_span: oliverSpan17.span_id,
        holder_span: melanieSpan17.span_id,
        target_matches_question_subject: true,
        realization_state: "realized_current",
        temporal_status: "undated",
        compatibility_keys: ["oliver"]
      }
    ]);

    // Compound M2 ("Luna Oliver") equates to M3 ("Luna"), then equating M2 to M4 ("Oliver") is rejected because M3 and M4 are disjoint on R17;
    // redundant difference edge (M2, M3) is also rejected without poisoning the graph.
    const rel = admitModelRelationProposals(store, {
      equality_edges: [
        { left_mention_id: "M2", right_mention_id: "M3", compatibility_keys: ["luna"] },
        { left_mention_id: "M2", right_mention_id: "M4", compatibility_keys: ["oliver"] }
      ],
      difference_edges: [
        { left_mention_id: "M2", right_mention_id: "M3", reason: "accidental exhaustive pair" },
        { left_mention_id: "M1", right_mention_id: "M3", reason: "Bailey vs Luna" },
        { left_mention_id: "M1", right_mention_id: "M4", reason: "Bailey vs Oliver" },
        { left_mention_id: "M3", right_mention_id: "M4", reason: "Luna vs Oliver" }
      ]
    });
    expect(rel.rejected).toEqual([
      { kind: "equality", left_mention_id: "M2", right_mention_id: "M4", reason: "merges_disjoint_same_exposure_mentions" },
      { kind: "difference", left_mention_id: "M2", right_mention_id: "M3", reason: "contradicts_admitted_equality" }
    ]);
    const evalPets = evaluateMentionRelationGraph(store, {
      temporal_requirement: "any",
      allowed_realization_states: ["realized_current"],
      require_attributed_subject: true
    });
    expect(evalPets.status).toBe("certified");
    expect(evalPets.exact_count).toBe(3);
  });

  it("preserves prior exposure on failed replacement, rejects duplicate catalog span_id, equates distinct slices on one record, and degrades nullish time_span to undated", () => {
    // 1. Staged replaceSourceExposure preserves existing root exposure when validation fails.
    const replaceStore = createMentionObservationStore();
    const baseExp = exposure({ root_id: "rep-root", text: "Luna and Oliver" });
    const baseCat = issueHostSpanCatalog(baseExp);
    const lunaBase = requireHostSpan(baseCat, "Luna");
    admitModelMentionProposals(replaceStore, baseCat, [
      {
        mention_span: lunaBase.span_id,
        holder_span: null,
        target_matches_question_subject: true,
        realization_state: "realized_current",
        temporal_status: "undated"
      }
    ]);
    expect(replaceStore.exposures.size).toBe(1);
    expect(replaceStore.mentionsById.size).toBe(1);
    expect(() =>
      replaceSourceExposure(replaceStore, { ...baseExp, end_byte: 3 }, [])
    ).toThrow();
    expect(replaceStore.exposures.size).toBe(1);
    expect(replaceStore.mentionsById.size).toBe(1);

    // 2. Duplicate span_id in a caller-supplied catalog is rejected by verifyCatalogBoundToExposure.
    expect(() =>
      admitSourceExposureMentions(
        replaceStore,
        {
          ...baseCat,
          spans: [lunaBase, { ...lunaBase }]
        },
        []
      )
    ).toThrow(/duplicate catalog span_id/u);

    // 3. Separate slices E1 and E2 on the same pinned record CAN be equated, whereas disjoint mentions within E1 cannot.
    const sliceStore = createMentionObservationStore();
    const fullText = "Luna here. Luna there, Oliver too.";
    const fullDigest = sha256(fullText);
    const slice1: SourceExposureDescriptor = {
      workspace_id: "ws-bench-replay",
      root_id: "same-record",
      source_version: "v1",
      content_digest: fullDigest,
      start_byte: 0,
      end_byte: 10,
      text: "Luna here."
    };
    const slice2: SourceExposureDescriptor = {
      workspace_id: "ws-bench-replay",
      root_id: "same-record",
      source_version: "v1",
      content_digest: fullDigest,
      start_byte: 11,
      end_byte: Buffer.byteLength(fullText, "utf8"),
      text: "Luna there, Oliver too."
    };
    const catS1 = issueHostSpanCatalog(slice1);
    const catS2 = issueHostSpanCatalog(slice2);
    const lunaS1 = requireHostSpan(catS1, "Luna");
    const lunaS2 = requireHostSpan(catS2, "Luna");
    const oliverS2 = requireHostSpan(catS2, "Oliver");
    const aS1 = admitModelMentionProposals(sliceStore, catS1, [
      {
        mention_span: lunaS1.span_id,
        target_matches_question_subject: true,
        realization_state: "realized_current",
        temporal_status: "undated",
        compatibility_keys: ["luna"]
      }
    ]);
    const aS2 = admitModelMentionProposals(sliceStore, catS2, [
      {
        mention_span: lunaS2.span_id,
        target_matches_question_subject: true,
        realization_state: "realized_current",
        temporal_status: "undated",
        compatibility_keys: ["luna"]
      },
      {
        mention_span: oliverS2.span_id,
        target_matches_question_subject: true,
        realization_state: "realized_current",
        temporal_status: "undated",
        compatibility_keys: ["luna"]
      }
    ]);
    expect(aS1.exposure_ref).toBe("E1");
    expect(aS2.exposure_ref).toBe("E2");
    const sliceRel = admitModelRelationProposals(sliceStore, {
      equality_edges: [
        { left_mention_id: "M1", right_mention_id: "M2", compatibility_keys: ["luna"] },
        { left_mention_id: "M2", right_mention_id: "M3", compatibility_keys: ["luna"] }
      ]
    });
    expect(sliceRel.admitted_equality_edges.map((e) => [e.left_mention_id, e.right_mention_id])).toEqual([["M1", "M2"]]);
    expect(sliceRel.rejected).toEqual([
      { kind: "equality", left_mention_id: "M2", right_mention_id: "M3", reason: "merges_disjoint_same_exposure_mentions" }
    ]);

    // 4. Nullish string time_span ("null", "none", "") degrades within_window to undated and admits, while "S9999" still rejects.
    const nullishStore = createMentionObservationStore();
    const cat02 = issueHostSpanCatalog(
      exposure({ root_id: "60159905:r02", label: "R02", text: DINNER_R02_TEXT, recorded_at: "2023-05-21T19:16:00.000Z" })
    );
    const mikeClause = requireHostSpan(cat02, "at Mike's place, where we had a BBQ and watched a football game together");
    const nullishRes = admitModelMentionProposals(nullishStore, cat02, [
      {
        mention_span: mikeClause.span_id,
        holder_span: "null",
        target_matches_question_subject: true,
        realization_state: "realized_historical",
        temporal_status: "within_window",
        time_span: "null",
        compatibility_keys: ["mike", "bbq"]
      },
      {
        mention_span: mikeClause.span_id,
        holder_span: null,
        target_matches_question_subject: true,
        realization_state: "realized_historical",
        temporal_status: "within_window",
        time_span: "S9999",
        compatibility_keys: ["mike"]
      }
    ]);
    expect(nullishRes.admissions[0]).toMatchObject({
      status: "admitted",
      mention: { temporal_qualification: { status: "undated" }, holder_role: { status: "unattributed" } }
    });
    expect(nullishRes.admissions[1]).toMatchObject({
      status: "rejected",
      reason: "unknown_qualifier_span"
    });

    // 5. Page-1 gap assessment with R20 in directory + distractor single-word overlap emits BOTH bridge_recall (Mike) and open_directory_entry (R20).
    const page1Eval = evaluateMentionRelationGraph(nullishStore, {
      temporal_requirement: "within_window",
      allowed_realization_states: ["realized_historical"]
    });
    const page1Gaps = assessTaskLocalGaps({
      task_revision: "page1-60159905",
      evaluation: page1Eval,
      policy: { temporal_requirement: "within_window", allowed_realization_states: ["realized_historical"] },
      admitted_mentions: [...nullishStore.mentionsById.values()],
      exposures: [cat02.exposure],
      directory_entries: [
        { label: "R08", delivery_id: "del-p1", line: "We watched a movie together last weekend" },
        { label: "R20", delivery_id: "del-p1", line: "I'm actually thinking of making a dish from the Italian dinner party I attended at Sarah's place two weeks ago" }
      ],
      query_tokens: ["how", "many", "dinner", "parties", "have", "i", "attended", "in", "the", "past", "month"]
    });
    expect(page1Gaps.stopping_state).toBe("actionable_gap");
    expect(page1Gaps.gaps.map((g) => [g.missing_distinction, g.legal_action.kind])).toEqual([
      ["temporal_qualification", "bridge_recall"],
      ["unread_span", "open_directory_entry"]
    ]);
    expect(page1Gaps.gaps[1]?.legal_action).toMatchObject({
      kind: "open_directory_entry",
      label: "R20",
      delivery_id: "del-p1",
      matched_tokens: ["dinner", "parties", "attended"]
    });

    // 6. Explicit instance_matches_question_category === false filters non-matching category spans before store admission.
    const catFilterStore = createMentionObservationStore();
    const catFilterRes = admitModelMentionProposals(catFilterStore, cat02, [
      {
        mention_span: mikeClause.span_id,
        holder_span: null,
        target_matches_question_subject: true,
        instance_matches_question_category: false,
        realization_state: "realized_historical",
        temporal_status: "undated",
        compatibility_keys: ["watch_party"]
      },
      {
        mention_span: mikeClause.span_id,
        holder_span: null,
        target_matches_question_subject: true,
        instance_matches_question_category: true,
        realization_state: "realized_historical",
        temporal_status: "undated",
        compatibility_keys: ["mike", "bbq"]
      }
    ]);
    expect(catFilterRes.admissions).toHaveLength(1);
    expect(catFilterRes.admissions[0]).toMatchObject({
      status: "admitted",
      mention: { mention_id: "M1", compatibility_keys: ["mike", "bbq"] }
    });

    // 7. A2: Rejected candidate in replaceSourceExposure preserves E1, M1, M2, D1; explicit empty [] replacement withdraws.
    const a2Store = createMentionObservationStore();
    const a2Exp = exposure({ root_id: "a2-root", text: "Luna and Oliver" });
    const a2Cat = issueHostSpanCatalog(a2Exp);
    const a2Luna = requireHostSpan(a2Cat, "Luna");
    const a2Oliver = requireHostSpan(a2Cat, "Oliver");
    admitSourceExposureMentions(a2Store, a2Cat, [
      {
        mention_id: "M1",
        root_id: a2Exp.root_id,
        source_version: a2Exp.source_version,
        content_digest: a2Exp.content_digest,
        mention_span_id: a2Luna.span_id,
        holder_role: { status: "unattributed" },
        realization_state: "realized_current",
        temporal_qualification: { status: "undated" }
      },
      {
        mention_id: "M2",
        root_id: a2Exp.root_id,
        source_version: a2Exp.source_version,
        content_digest: a2Exp.content_digest,
        mention_span_id: a2Oliver.span_id,
        holder_role: { status: "unattributed" },
        realization_state: "realized_current",
        temporal_qualification: { status: "undated" }
      }
    ]);
    addMentionDifferenceEdge(a2Store, { edge_id: "D1", left_mention_id: "M1", right_mention_id: "M2" });
    const failedMixedRep = replaceSourceExposure(a2Store, a2Exp, [
      {
        mention_id: "M3",
        root_id: a2Exp.root_id,
        source_version: a2Exp.source_version,
        content_digest: a2Exp.content_digest,
        mention_span_id: a2Luna.span_id,
        holder_role: { status: "unattributed" },
        realization_state: "realized_current",
        temporal_qualification: { status: "undated" }
      },
      {
        mention_id: "M4",
        root_id: a2Exp.root_id,
        source_version: a2Exp.source_version,
        content_digest: a2Exp.content_digest,
        mention_span_id: "S9999",
        holder_role: { status: "unattributed" },
        realization_state: "realized_current",
        temporal_qualification: { status: "undated" }
      }
    ]);
    expect(failedMixedRep.committed).toBe(false);
    expect(failedMixedRep.exposure_ref).toBe("E1");
    expect(failedMixedRep.admissions).toMatchObject([
      { status: "rejected", mention_id: "M3", reason: "batch_replacement_aborted" },
      { status: "rejected", mention_id: "M4", reason: "unknown_mention_span" }
    ]);
    expect(failedMixedRep.staged_candidates[0]).toMatchObject({ status: "staged", mention: { mention_id: "M3" } });
    if (failedMixedRep.staged_candidates[0]?.status === "staged") {
      expect(failedMixedRep.staged_candidates[0].mention.exposure_ref).toBeUndefined();
    }
    expect(a2Store.mentionsById.has("M3")).toBe(false);
    expect(a2Store.exposures.get(a2Exp.root_id)?.slices.map((s) => s.exposure_ref)).toEqual(["E1"]);
    expect([...a2Store.mentionsById.keys()]).toEqual(["M1", "M2"]);
    expect([...a2Store.differenceEdges.keys()]).toEqual(["D1"]);

    const unseenAbort = replaceSourceExposure(createMentionObservationStore(), a2Exp, [
      {
        mention_id: "M9",
        root_id: a2Exp.root_id,
        source_version: a2Exp.source_version,
        content_digest: a2Exp.content_digest,
        mention_span_id: "S9999",
        holder_role: { status: "unattributed" },
        realization_state: "realized_current",
        temporal_qualification: { status: "undated" }
      }
    ]);
    expect(unseenAbort.committed).toBe(false);
    expect(unseenAbort.exposure_ref).toBeNull();

    const emptyRep = replaceSourceExposure(a2Store, a2Exp, []);
    expect(emptyRep.committed).toBe(true);
    expect(emptyRep.exposure_ref).toBe("E2");
    expect(a2Store.mentionsById.size).toBe(0);
    expect(a2Store.differenceEdges.size).toBe(0);

    // 8. Syntactic span-geometry: cross-clause, coordinating-sentence overlap, dateless self-span, newline-separated sentences, and whole-exposure overlap.
    const scopeStore = createMentionObservationStore();
    const yesterday02 = requireHostSpan(cat02, "yesterday");
    const mikeShort02 = requireHostSpan(cat02, "and also at Mike's place");
    const coordSentence02 = cat02.spans.find(
      (s) => s.text.includes("Alex's place yesterday") && s.text.includes("Mike's place") && s.kind === "sentence"
    )!;
    const alexCoord02 = cat02.spans.find(
      (s) => s.text.includes("Alex's place yesterday") && !s.text.includes("Mike's place")
    )!;
    const r02Scoped = admitModelMentionProposals(scopeStore, cat02, [
      {
        mention_span: mikeShort02.span_id,
        holder_span: null,
        target_matches_question_subject: true,
        realization_state: "realized_historical",
        temporal_status: "within_window",
        time_span: yesterday02.span_id,
        compatibility_keys: ["mike", "bbq"]
      },
      {
        mention_span: mikeClause.span_id,
        holder_span: null,
        target_matches_question_subject: true,
        realization_state: "realized_historical",
        temporal_status: "within_window",
        time_span: coordSentence02.span_id,
        compatibility_keys: ["mike", "coord_overlap"]
      },
      {
        mention_span: alexCoord02.span_id,
        holder_span: null,
        target_matches_question_subject: true,
        realization_state: "realized_historical",
        temporal_status: "within_window",
        time_span: yesterday02.span_id,
        compatibility_keys: ["alex", "potluck"]
      }
    ]);
    expect(r02Scoped.admissions[0]).toMatchObject({
      status: "admitted",
      mention: { temporal_qualification: { status: "undated" } }
    });
    expect(r02Scoped.admissions[1]).toMatchObject({
      status: "admitted",
      mention: { temporal_qualification: { status: "undated" } }
    });
    expect(r02Scoped.admissions[2]).toMatchObject({
      status: "admitted",
      mention: { temporal_qualification: { status: "qualified", compatibility: "within_window" } }
    });

    const datelessSelfStore = createMentionObservationStore();
    const datelessSelfRes = admitModelMentionProposals(datelessSelfStore, cat02, [
      {
        mention_span: mikeClause.span_id,
        holder_span: null,
        target_matches_question_subject: true,
        realization_state: "realized_historical",
        temporal_status: "within_window",
        time_span: mikeClause.span_id,
        compatibility_keys: ["mike", "self_span"]
      }
    ]);
    expect(datelessSelfRes.admissions[0]).toMatchObject({
      status: "admitted",
      mention: { temporal_qualification: { status: "undated" } }
    });

    const newlineCat = issueHostSpanCatalog(
      exposure({ root_id: "newline-scope", text: "🦊 Luna ran yesterday.\nOliver slept." })
    );
    const newlineUmbrella = newlineCat.spans.find((s) => s.kind === "exposure")!;
    const newlineYesterday = requireHostSpan(newlineCat, "yesterday");
    const newlineOliver = requireHostSpan(newlineCat, "Oliver");
    const newlineRes = admitModelMentionProposals(createMentionObservationStore(), newlineCat, [
      {
        mention_span: newlineUmbrella.span_id,
        holder_span: null,
        target_matches_question_subject: true,
        realization_state: "realized_historical",
        temporal_status: "within_window",
        time_span: newlineYesterday.span_id
      },
      {
        mention_span: newlineOliver.span_id,
        holder_span: null,
        target_matches_question_subject: true,
        realization_state: "realized_historical",
        temporal_status: "within_window",
        time_span: newlineYesterday.span_id
      }
    ]);
    expect(newlineRes.admissions).toHaveLength(1);
    expect(newlineRes.admissions[0]).toMatchObject({
      status: "admitted",
      mention: { verbatim_text: "Oliver", temporal_qualification: { status: "undated" } }
    });

    const sameLineCat = issueHostSpanCatalog(
      exposure({ root_id: "sameline-scope", text: "Luna ran yesterday. Oliver slept." })
    );
    const sameLineExposure = sameLineCat.spans.find((s) => s.kind === "exposure")!;
    const sameLineOliver = requireHostSpan(sameLineCat, "Oliver");
    const sameLineRes = admitModelMentionProposals(createMentionObservationStore(), sameLineCat, [
      {
        mention_span: sameLineOliver.span_id,
        holder_span: null,
        target_matches_question_subject: true,
        realization_state: "realized_historical",
        temporal_status: "within_window",
        time_span: sameLineExposure.span_id
      }
    ]);
    expect(sameLineRes.admissions[0]).toMatchObject({
      status: "admitted",
      mention: { verbatim_text: "Oliver", temporal_qualification: { status: "undated" } }
    });

    const r17Cat = issueHostSpanCatalog(
      exposure({
        root_id: "60159905:r17",
        label: "R17",
        text: "Can you remind me of the score of the Super Bowl that was about a month ago? By the way, I had a big party with at least 15 people to watch it."
      })
    );
    const r17Sent1Time = requireHostSpan(r17Cat, "one month ago".includes("about") ? "about a month ago" : r17Cat.spans.find((s) => s.text.includes("month ago"))!.text);
    const r17PartyClause = requireHostSpan(r17Cat, "By the way, I had a big party with at least 15 people to watch it.");
    const r17Umbrella = r17Cat.spans.find((s) => s.kind === "exposure")!;
    const r17Scoped = admitModelMentionProposals(scopeStore, r17Cat, [
      {
        mention_span: r17Umbrella.span_id,
        holder_span: null,
        target_matches_question_subject: true,
        realization_state: "realized_historical",
        temporal_status: "within_window",
        time_span: r17Sent1Time.span_id,
        compatibility_keys: ["umbrella"]
      },
      {
        mention_span: r17PartyClause.span_id,
        holder_span: null,
        target_matches_question_subject: true,
        realization_state: "realized_historical",
        temporal_status: "within_window",
        time_span: r17Sent1Time.span_id,
        compatibility_keys: ["watch_party"]
      }
    ]);
    expect(r17Scoped.admissions).toHaveLength(1);
    expect(r17Scoped.admissions[0]).toMatchObject({
      status: "admitted",
      mention: { verbatim_text: r17PartyClause.text, temporal_qualification: { status: "undated" } }
    });
  });

  it("degrades dateless quantity spans to undated while qualifying explicit calendar/clock dates and temporal phrases", () => {
    const qtyText = "User: We went to a party at Mike's place, where we had a BBQ for 2 guests and watched a football game together.";
    const clauseText = "at Mike's place, where we had a BBQ for 2 guests and watched a football game together";
    const clauseStart = Buffer.byteLength("User: We went to a party ", "utf8");
    const twoStart = Buffer.byteLength("User: We went to a party at Mike's place, where we had a BBQ for ", "utf8");
    const qtyCat = issueHostSpanCatalog(exposure({ root_id: "qty-scope", text: qtyText }), {
      requested_subspans: [
        { rel_start: clauseStart, rel_end: clauseStart + Buffer.byteLength(clauseText, "utf8") },
        { rel_start: twoStart, rel_end: twoStart + 1 }
      ]
    });
    const qtyClause = requireHostSpan(qtyCat, clauseText);
    const qtyTwo = requireHostSpan(qtyCat, "2");

    const selfQtyRes = admitModelMentionProposals(createMentionObservationStore(), qtyCat, [{
      mention_span: qtyClause.span_id,
      holder_span: null,
      target_matches_question_subject: true,
      realization_state: "realized_historical",
      temporal_status: "within_window",
      time_span: qtyClause.span_id
    }]);
    expect(selfQtyRes.admissions[0]).toMatchObject({
      status: "admitted",
      mention: { temporal_qualification: { status: "undated" } }
    });

    const numeralQtyRes = admitModelMentionProposals(createMentionObservationStore(), qtyCat, [{
      mention_span: qtyClause.span_id,
      holder_span: null,
      target_matches_question_subject: true,
      realization_state: "realized_historical",
      temporal_status: "within_window",
      time_span: qtyTwo.span_id
    }]);
    expect(numeralQtyRes.admissions[0]).toMatchObject({
      status: "admitted",
      mention: { temporal_qualification: { status: "undated" } }
    });

    const validTemporalCases: ReadonlyArray<{
      phrase: string;
      status: "within_window" | "outside_window";
    }> = [
      { phrase: "2023-05-21", status: "within_window" },
      { phrase: "2023/05/21", status: "within_window" },
      { phrase: "5/21", status: "within_window" },
      { phrase: "05/21/23", status: "within_window" },
      { phrase: "05/21/2023", status: "within_window" },
      { phrase: "3pm", status: "within_window" },
      { phrase: "yesterday", status: "within_window" },
      { phrase: "last week", status: "within_window" },
      { phrase: "two weeks ago", status: "within_window" },
      { phrase: "about a month ago", status: "outside_window" }
    ];
    for (const [idx, testCase] of validTemporalCases.entries()) {
      const sentence = `We had a BBQ on ${testCase.phrase}.`;
      const text = `User: ${sentence}`;
      const sentenceStart = Buffer.byteLength("User: ", "utf8");
      const timeStart = Buffer.byteLength("User: We had a BBQ on ", "utf8");
      const cat = issueHostSpanCatalog(exposure({ root_id: `valid-time-${idx}`, text }), {
        requested_subspans: [
          { rel_start: sentenceStart, rel_end: sentenceStart + Buffer.byteLength(sentence, "utf8") },
          { rel_start: timeStart, rel_end: timeStart + Buffer.byteLength(testCase.phrase, "utf8") }
        ]
      });
      const res = admitModelMentionProposals(createMentionObservationStore(), cat, [{
        mention_span: requireHostSpan(cat, sentence).span_id,
        holder_span: null,
        target_matches_question_subject: true,
        realization_state: "realized_historical",
        temporal_status: testCase.status,
        time_span: requireHostSpan(cat, testCase.phrase).span_id
      }]);
      expect(res.admissions[0]).toMatchObject({
        status: "admitted",
        mention: {
          temporal_qualification: {
            status: "qualified",
            compatibility: testCase.status
          }
        }
      });
    }
  });

  it.each([
    ["35-40", "35-40"],
    ["3-5", "3-5"],
    ["10-12", "10-12"],
    ["35-40", "We had a BBQ for 35-40 guests"]
  ])("keeps a BBQ for %s guests undated when the proposed time span is %s", (quantity, timeText) => {
    const sentence = `We had a BBQ for ${quantity} guests`;
    const timeStart = sentence.indexOf(timeText);
    const catalog = issueHostSpanCatalog(exposure({ root_id: "quantity-range", text: sentence }), {
      requested_subspans: [{ rel_start: timeStart, rel_end: timeStart + timeText.length }]
    });
    const result = admitModelMentionProposals(createMentionObservationStore(), catalog, [{
      mention_span: requireHostSpan(catalog, sentence).span_id,
      holder_span: null,
      target_matches_question_subject: true,
      realization_state: "realized_historical",
      temporal_status: "within_window",
      time_span: requireHostSpan(catalog, timeText).span_id
    }]);
    expect(result.admissions[0]).toMatchObject({
      status: "admitted",
      mention: { temporal_qualification: { status: "undated" } }
    });
  });

  it("rejects realization_state_conflict when equating realized Mike BBQ with planned dinner party while preserving exact_count=3 and Algorithm D [R02, R20, R22]", () => {
    const store = createMentionObservationStore();
    const r01 = exposure({ root_id: "60159905:s41:m0", label: "R01", text: DINNER_R01_TEXT, recorded_at: "2023-05-29T18:47:00.000Z" });
    const r02 = exposure({ root_id: "60159905:s4:m4", label: "R02", text: DINNER_R02_TEXT, recorded_at: "2023-05-21T19:16:00.000Z" });
    const r03 = exposure({ root_id: "60159905:s0:m0", label: "R03", text: DINNER_R03_TEXT, recorded_at: "2023-05-20T02:28:00.000Z" });
    const r05 = exposure({
      root_id: "60159905:s12:m0",
      label: "R05",
      text: "User: For my upcoming dinner party next week, I'm planning on setting up a grill station.",
      recorded_at: "2023-05-23T12:00:00.000Z"
    });
    const r20 = exposure({ root_id: "60159905:s8:m0", label: "R20", text: DINNER_R20_TEXT, recorded_at: "2023-05-22T10:28:00.000Z" });
    const r22 = exposure({ root_id: "60159905:s4:m2", label: "R22", text: DINNER_R22_TEXT, recorded_at: "2023-05-21T19:16:00.000Z" });

    const cat02 = issueHostSpanCatalog(r02);
    const cat05 = issueHostSpanCatalog(r05, {
      requested_subspans: [{
        rel_start: Buffer.byteLength("User: For my upcoming dinner party next week, I'm planning on ", "utf8"),
        rel_end: Buffer.byteLength("User: For my upcoming dinner party next week, I'm planning on setting up a grill station", "utf8")
      }]
    });
    const cat20 = issueHostSpanCatalog(r20);
    const cat22 = issueHostSpanCatalog(r22);

    const alexClause = requireHostSpan(
      cat02,
      "like the ones we had at Alex's place yesterday, where we had a potluck and tried out different cuisines from around the world"
    );
    const mikeClause02 = requireHostSpan(cat02, "where we had a BBQ and watched a football game together");
    const sarahSpan = requireHostSpan(cat20, "I attended a lovely Italian feast at Sarah's place last week");
    const mikeSpan22 = requireHostSpan(cat22, "like the one we had at Mike's place two weeks ago");
    const planGrillSpan = requireHostSpan(cat05, "setting up a grill station");

    admitModelMentionProposals(store, cat02, [
      {
        mention_span: alexClause.span_id,
        holder_span: null,
        target_matches_question_subject: true,
        realization_state: "realized_historical",
        temporal_status: "within_window",
        time_span: requireHostSpan(cat02, "yesterday").span_id,
        compatibility_keys: ["alex", "potluck"]
      },
      {
        mention_span: mikeClause02.span_id,
        holder_span: null,
        target_matches_question_subject: true,
        realization_state: "realized_historical",
        temporal_status: "undated",
        compatibility_keys: ["mike", "bbq"]
      }
    ]);
    admitModelMentionProposals(store, cat20, [
      {
        mention_span: sarahSpan.span_id,
        holder_span: null,
        target_matches_question_subject: true,
        realization_state: "realized_historical",
        temporal_status: "within_window",
        time_span: requireHostSpan(cat20, "last week").span_id,
        compatibility_keys: ["sarah", "italian", "feast"]
      }
    ]);
    admitModelMentionProposals(store, cat22, [
      {
        mention_span: mikeSpan22.span_id,
        holder_span: null,
        target_matches_question_subject: true,
        realization_state: "realized_historical",
        temporal_status: "within_window",
        time_span: requireHostSpan(cat22, "two weeks ago").span_id,
        compatibility_keys: ["mike", "bbq"]
      }
    ]);
    admitModelMentionProposals(store, cat05, [
      {
        mention_span: planGrillSpan.span_id,
        holder_span: null,
        target_matches_question_subject: true,
        realization_state: "planned_or_hypothetical",
        temporal_status: "within_window",
        time_span: requireHostSpan(cat05, "next week").span_id,
        compatibility_keys: ["bbq", "grill"]
      }
    ]);

    const rel = admitModelRelationProposals(store, {
      equality_edges: [
        { left_mention_id: "M2", right_mention_id: "M4", compatibility_keys: ["mike", "bbq"] },
        { left_mention_id: "M4", right_mention_id: "M5", compatibility_keys: ["bbq"] }
      ],
      difference_edges: [
        { left_mention_id: "M1", right_mention_id: "M3" },
        { left_mention_id: "M1", right_mention_id: "M2" },
        { left_mention_id: "M3", right_mention_id: "M2" }
      ]
    });
    expect(rel.admitted_equality_edges.map((e) => [e.left_mention_id, e.right_mention_id])).toEqual([["M2", "M4"]]);
    expect(rel.rejected).toEqual([
      { kind: "equality", left_mention_id: "M4", right_mention_id: "M5", reason: "realization_state_conflict" }
    ]);

    const policy = {
      temporal_requirement: "within_window" as const,
      allowed_realization_states: ["realized_current" as const, "realized_historical" as const]
    };
    const evaluation = evaluateMentionRelationGraph(store, policy);
    expect(evaluation.status).toBe("certified");
    expect(evaluation.exact_count).toBe(3);
    expect(evaluation.qualifying_component_count).toBe(3);

    const packCandidates: PackCandidatePassage[] = [
      {
        candidate_id: "R01",
        root_id: r01.root_id,
        source_version: r01.source_version,
        content_digest: r01.content_digest,
        label: "R01",
        intervals: [{ root_id: r01.root_id, source_version: r01.source_version, content_digest: r01.content_digest, start_byte: 0, end_byte: r01.end_byte }],
        unlocked_component_ids: [],
        obligation_ids: [],
        access_position: 1
      },
      {
        candidate_id: "R02",
        root_id: r02.root_id,
        source_version: r02.source_version,
        content_digest: r02.content_digest,
        label: "R02",
        intervals: [{ root_id: r02.root_id, source_version: r02.source_version, content_digest: r02.content_digest, start_byte: 0, end_byte: r02.end_byte }],
        unlocked_component_ids: ["alex"],
        obligation_ids: ["alex_yesterday"],
        access_position: 2
      },
      {
        candidate_id: "R03",
        root_id: r03.root_id,
        source_version: r03.source_version,
        content_digest: r03.content_digest,
        label: "R03",
        intervals: [{ root_id: r03.root_id, source_version: r03.source_version, content_digest: r03.content_digest, start_byte: 0, end_byte: r03.end_byte }],
        unlocked_component_ids: [],
        obligation_ids: [],
        access_position: 3
      },
      {
        candidate_id: "R05",
        root_id: r05.root_id,
        source_version: r05.source_version,
        content_digest: r05.content_digest,
        label: "R05",
        intervals: [{ root_id: r05.root_id, source_version: r05.source_version, content_digest: r05.content_digest, start_byte: 0, end_byte: r05.end_byte }],
        unlocked_component_ids: [],
        obligation_ids: [],
        access_position: 5
      },
      {
        candidate_id: "R20",
        root_id: r20.root_id,
        source_version: r20.source_version,
        content_digest: r20.content_digest,
        label: "R20",
        intervals: [{ root_id: r20.root_id, source_version: r20.source_version, content_digest: r20.content_digest, start_byte: 0, end_byte: r20.end_byte }],
        unlocked_component_ids: ["sarah"],
        obligation_ids: ["sarah_last_week"],
        access_position: 20
      },
      {
        candidate_id: "R22",
        root_id: r22.root_id,
        source_version: r22.source_version,
        content_digest: r22.content_digest,
        label: "R22",
        intervals: [{ root_id: r22.root_id, source_version: r22.source_version, content_digest: r22.content_digest, start_byte: 0, end_byte: r22.end_byte }],
        unlocked_component_ids: ["mike"],
        obligation_ids: ["mike_two_weeks_ago"],
        access_position: 22
      }
    ];
    const optimal = selectJointIntervalUnionPack({
      candidates: packCandidates,
      max_slots: 3,
      max_source_bytes: 1093,
      incumbent_candidate_ids: ["R01", "R02", "R03"],
      relation_context: {
        store,
        policy,
        candidate_mention_ids: new Map([
          ["R01", []],
          ["R02", ["M1", "M2"]],
          ["R03", []],
          ["R05", ["M5"]],
          ["R20", ["M3"]],
          ["R22", ["M4"]]
        ])
      },
      meter: new SourceSemanticResourceLedger({ work_units: 100_000, memory_bytes: 2_000_000 })
    });
    expect([...optimal.selected_candidate_ids].sort()).toEqual(["R02", "R20", "R22"]);
    expect(optimal.certified_min_distinct).toBe(3);
    expect(optimal.certified_max_distinct).toBe(3);
  });

  it.each([
    {
      name: "the same introduction with disjoint possessive anchors",
      left: "By the way, I've also had experience with a potluck at Alex's place yesterday",
      right: "By the way, I've also had experience with a BBQ at Mike's place two weeks ago",
      rejection: "possessive_anchor_conflict"
    },
    {
      name: "a shared contraction without possessive anchors",
      left: "By the way, I've also had experience with a potluck yesterday",
      right: "By the way, I've also had experience with a BBQ two weeks ago",
      rejection: "ungrounded_correspondence_keys"
    },
    {
      name: "shared curly and apostrophe-less contractions",
      left: "We’ve also had experience with a potluck, and ive hosted",
      right: "We’ve also had experience with a BBQ, and ive attended",
      rejection: "ungrounded_correspondence_keys"
    },
    {
      name: "a shared game stem with disjoint possessive anchors",
      left: "At Mike's place we watched a football game",
      right: "At Sarah’s place we tried board games",
      rejection: "possessive_anchor_conflict"
    },
    {
      name: "a shared possessive anchor",
      left: "At Mike's place we had a BBQ",
      right: "At Mike’s place two weeks ago we had a BBQ",
      rejection: null
    },
    {
      name: "a possessive anchor on only one side",
      left: "Luna",
      right: "Melanie's cat Luna",
      rejection: null
    },
    {
      name: "a lowercase possessive on one side",
      left: "At Mike's place we had a BBQ",
      right: "At a friend's place we had a BBQ",
      rejection: null
    }
  ])("checks equality grounding for $name", ({ left, right, rejection }) => {
    const store = createMentionObservationStore();
    for (const [index, text] of [left, right].entries()) {
      const catalog = issueHostSpanCatalog(exposure({ root_id: `relation-grounding-${index}`, text }));
      const admitted = admitModelMentionProposals(store, catalog, [{
        mention_span: requireHostSpan(catalog, text).span_id,
        holder_span: null,
        target_matches_question_subject: true,
        realization_state: "realized_historical",
        temporal_status: "undated"
      }]);
      expect(admitted.admissions[0]).toMatchObject({ status: "admitted" });
    }
    const pair = { left_mention_id: "M1", right_mention_id: "M2" };
    const result = admitModelRelationProposals(store, {
      equality_edges: [{ ...pair, compatibility_keys: ["occasion"] }]
    });
    if (rejection === null) {
      expect(result.rejected).toEqual([]);
      expect(result.admitted_equality_edges).toMatchObject([pair]);
    } else {
      expect(result.admitted_equality_edges).toEqual([]);
      expect(result.rejected).toEqual([{ ...pair, kind: "equality", reason: rejection }]);
    }
  });

  it("rejects disjoint dinner-event possessive anchors while admitting Mike's repeated BBQ and certifying three events", () => {
    const store = createMentionObservationStore();
    const r01 = exposure({ root_id: "60159905:s41:m0", label: "R01", text: DINNER_R01_TEXT, recorded_at: "2023-05-29T18:47:00.000Z" });
    const r02 = exposure({ root_id: "60159905:s4:m4", label: "R02", text: DINNER_R02_TEXT, recorded_at: "2023-05-21T19:16:00.000Z" });
    const r03 = exposure({ root_id: "60159905:s0:m0", label: "R03", text: DINNER_R03_TEXT, recorded_at: "2023-05-20T02:28:00.000Z" });
    const r20 = exposure({ root_id: "60159905:s8:m0", label: "R20", text: DINNER_R20_TEXT, recorded_at: "2023-05-22T10:28:00.000Z" });
    const r22 = exposure({ root_id: "60159905:s4:m2", label: "R22", text: DINNER_R22_TEXT, recorded_at: "2023-05-21T19:16:00.000Z" });

    const cat02 = issueHostSpanCatalog(r02);
    const cat20 = issueHostSpanCatalog(r20);
    const cat22 = issueHostSpanCatalog(r22);

    const alexClause = requireHostSpan(
      cat02,
      "like the ones we had at Alex's place yesterday, where we had a potluck and tried out different cuisines from around the world"
    );
    const mikeClause02 = requireHostSpan(cat02, "where we had a BBQ and watched a football game together");
    const sarahSpan = requireHostSpan(cat20, "I attended a lovely Italian feast at Sarah's place last week");
    const mikeSpan22 = requireHostSpan(cat22, "like the one we had at Mike's place two weeks ago");

    admitModelMentionProposals(store, cat02, [
      {
        mention_span: alexClause.span_id,
        holder_span: null,
        target_matches_question_subject: true,
        realization_state: "realized_historical",
        temporal_status: "within_window",
        time_span: requireHostSpan(cat02, "yesterday").span_id,
        compatibility_keys: ["dinner party", "alex", "potluck"]
      },
      {
        mention_span: mikeClause02.span_id,
        holder_span: null,
        target_matches_question_subject: true,
        realization_state: "realized_historical",
        temporal_status: "undated",
        compatibility_keys: ["mike", "bbq"]
      }
    ]);
    admitModelMentionProposals(store, cat20, [
      {
        mention_span: sarahSpan.span_id,
        holder_span: null,
        target_matches_question_subject: true,
        realization_state: "realized_historical",
        temporal_status: "within_window",
        time_span: requireHostSpan(cat20, "last week").span_id,
        compatibility_keys: ["dinner party", "sarah", "italian", "feast"]
      }
    ]);
    admitModelMentionProposals(store, cat22, [
      {
        mention_span: mikeSpan22.span_id,
        holder_span: null,
        target_matches_question_subject: true,
        realization_state: "realized_historical",
        temporal_status: "within_window",
        time_span: requireHostSpan(cat22, "two weeks ago").span_id,
        compatibility_keys: ["mike", "bbq"]
      }
    ]);

    const rel = admitModelRelationProposals(store, {
      equality_edges: [
        { left_mention_id: "M3", right_mention_id: "M1", compatibility_keys: ["dinner party"] },
        { left_mention_id: "M3", right_mention_id: "M4", compatibility_keys: ["dinner party"] },
        { left_mention_id: "M2", right_mention_id: "M4", compatibility_keys: ["mike", "bbq"] }
      ],
      difference_edges: [
        { left_mention_id: "M1", right_mention_id: "M3" },
        { left_mention_id: "M1", right_mention_id: "M2" },
        { left_mention_id: "M3", right_mention_id: "M2" }
      ]
    });
    expect(rel.admitted_equality_edges.map((e) => [e.left_mention_id, e.right_mention_id])).toEqual([["M2", "M4"]]);
    expect(rel.rejected).toEqual([
      { kind: "equality", left_mention_id: "M3", right_mention_id: "M1", reason: "possessive_anchor_conflict" },
      { kind: "equality", left_mention_id: "M3", right_mention_id: "M4", reason: "possessive_anchor_conflict" }
    ]);

    const policy = {
      temporal_requirement: "within_window" as const,
      allowed_realization_states: ["realized_current" as const, "realized_historical" as const]
    };
    const evaluation = evaluateMentionRelationGraph(store, policy);
    expect(evaluation.status).toBe("certified");
    expect(evaluation.exact_count).toBe(3);
    expect(evaluation.qualifying_component_count).toBe(3);

    const optimal = selectJointIntervalUnionPack({
      candidates: [
        {
          candidate_id: "R01",
          root_id: r01.root_id,
          source_version: r01.source_version,
          content_digest: r01.content_digest,
          label: "R01",
          intervals: [{ root_id: r01.root_id, source_version: r01.source_version, content_digest: r01.content_digest, start_byte: 0, end_byte: r01.end_byte }],
          unlocked_component_ids: [],
          obligation_ids: [],
          access_position: 1
        },
        {
          candidate_id: "R02",
          root_id: r02.root_id,
          source_version: r02.source_version,
          content_digest: r02.content_digest,
          label: "R02",
          intervals: [{ root_id: r02.root_id, source_version: r02.source_version, content_digest: r02.content_digest, start_byte: 0, end_byte: r02.end_byte }],
          unlocked_component_ids: ["alex"],
          obligation_ids: ["alex_yesterday"],
          access_position: 2
        },
        {
          candidate_id: "R03",
          root_id: r03.root_id,
          source_version: r03.source_version,
          content_digest: r03.content_digest,
          label: "R03",
          intervals: [{ root_id: r03.root_id, source_version: r03.source_version, content_digest: r03.content_digest, start_byte: 0, end_byte: r03.end_byte }],
          unlocked_component_ids: [],
          obligation_ids: [],
          access_position: 3
        },
        {
          candidate_id: "R20",
          root_id: r20.root_id,
          source_version: r20.source_version,
          content_digest: r20.content_digest,
          label: "R20",
          intervals: [{ root_id: r20.root_id, source_version: r20.source_version, content_digest: r20.content_digest, start_byte: 0, end_byte: r20.end_byte }],
          unlocked_component_ids: ["sarah"],
          obligation_ids: ["sarah_last_week"],
          access_position: 20
        },
        {
          candidate_id: "R22",
          root_id: r22.root_id,
          source_version: r22.source_version,
          content_digest: r22.content_digest,
          label: "R22",
          intervals: [{ root_id: r22.root_id, source_version: r22.source_version, content_digest: r22.content_digest, start_byte: 0, end_byte: r22.end_byte }],
          unlocked_component_ids: ["mike"],
          obligation_ids: ["mike_two_weeks_ago"],
          access_position: 22
        }
      ],
      max_slots: 3,
      max_source_bytes: 1093,
      incumbent_candidate_ids: ["R01", "R02", "R03"],
      relation_context: {
        store,
        policy,
        candidate_mention_ids: new Map([
          ["R01", []],
          ["R02", ["M1", "M2"]],
          ["R03", []],
          ["R20", ["M3"]],
          ["R22", ["M4"]]
        ])
      },
      meter: new SourceSemanticResourceLedger({ work_units: 100_000, memory_bytes: 2_000_000 })
    });
    expect([...optimal.selected_candidate_ids].sort()).toEqual(["R02", "R20", "R22"]);
    expect(optimal.certified_min_distinct).toBe(3);
    expect(optimal.certified_max_distinct).toBe(3);
  });

  it("rejects ungrounded_correspondence_keys when equating 5-gallon tank with 20-gallon community tank via ubiquitous ['tank'] while admitting 5-gallon tank == My old tank was a 5-gallon one", () => {
    const store = createMentionObservationStore();
    const r01 = exposure({ root_id: "46a3abf7:n1", label: "R01", text: TANK_R01_TEXT });
    const r02 = exposure({ root_id: "46a3abf7:n2", label: "R02", text: TANK_R02_TEXT });
    const r06 = exposure({ root_id: "46a3abf7:n6", label: "R06", text: TANK_R06_TEXT });

    const cat01 = issueHostSpanCatalog(r01, {
      requested_subspans: [{
        rel_start: Buffer.byteLength("User: I've also been taking care of a small ", "utf8"),
        rel_end: Buffer.byteLength("User: I've also been taking care of a small 1-gallon tank", "utf8")
      }]
    });
    const oldStart = Buffer.byteLength("User: I've been learning about aquarium keeping for about 6 months now, and I've had some experience with cycling a tank. ", "utf8");
    const newStart = Buffer.byteLength("User: I've been learning about aquarium keeping for about 6 months now, and I've had some experience with cycling a tank. My old tank was a 5-gallon one that I got from my cousin, and I kept a solitary betta fish named Finley. I've since set up a new ", "utf8");
    const cat02 = issueHostSpanCatalog(r02, {
      requested_subspans: [
        { rel_start: oldStart, rel_end: oldStart + Buffer.byteLength("My old tank was a 5-gallon one", "utf8") },
        { rel_start: newStart, rel_end: newStart + Buffer.byteLength("20-gallon community tank", "utf8") }
      ]
    });
    const fiveGalStart = Buffer.byteLength("User: I'm having some issues with high nitrite levels in my tank. I've been doing partial water changes, but I'm not sure if I'm doing it correctly. Can you walk me through the process? By the way, I've had some experience with aquariums - I have a ", "utf8");
    const cat06 = issueHostSpanCatalog(r06, {
      requested_subspans: [
        { rel_start: fiveGalStart, rel_end: fiveGalStart + Buffer.byteLength("5-gallon tank", "utf8") }
      ]
    });

    admitModelMentionProposals(store, cat01, [{
      mention_span: requireHostSpan(cat01, "1-gallon tank").span_id,
      holder_span: null,
      target_matches_question_subject: true,
      realization_state: "realized_current",
      temporal_status: "undated",
      compatibility_keys: ["tank"]
    }]);
    admitModelMentionProposals(store, cat02, [
      {
        mention_span: requireHostSpan(cat02, "My old tank was a 5-gallon one").span_id,
        holder_span: null,
        target_matches_question_subject: true,
        realization_state: "realized_historical",
        temporal_status: "undated",
        compatibility_keys: ["tank"]
      },
      {
        mention_span: requireHostSpan(cat02, "20-gallon community tank").span_id,
        holder_span: null,
        target_matches_question_subject: true,
        realization_state: "realized_current",
        temporal_status: "undated",
        compatibility_keys: ["tank"]
      }
    ]);
    admitModelMentionProposals(store, cat06, [{
      mention_span: requireHostSpan(cat06, "5-gallon tank").span_id,
      holder_span: null,
      target_matches_question_subject: true,
      realization_state: "realized_historical",
      temporal_status: "undated",
      compatibility_keys: ["tank"]
    }]);

    const rel = admitModelRelationProposals(store, {
      equality_edges: [
        { left_mention_id: "M4", right_mention_id: "M3", compatibility_keys: ["tank"] },
        { left_mention_id: "M4", right_mention_id: "M2", compatibility_keys: ["tank"] }
      ]
    });
    expect(rel.admitted_equality_edges.map((e) => [e.left_mention_id, e.right_mention_id])).toEqual([["M4", "M2"]]);
    expect(rel.rejected).toEqual([
      { kind: "equality", left_mention_id: "M4", right_mention_id: "M3", reason: "ungrounded_correspondence_keys" }
    ]);
  });

  it("rejects correspondence grounded only in straight or curly clitic chains", () => {
    const cases: readonly Readonly<{ left: string; right: string; keys: readonly string[] }>[] = [
      { left: "I can't forget the potluck", right: "I can't describe the concert", keys: ["cant"] },
      { left: "I can’t forget the potluck", right: "I can’t describe the concert", keys: ["can't"] },
      { left: "I won't forget the potluck", right: "I won't describe the concert", keys: ["wont"] },
      ...["I couldn’t’ve", "I wouldn't've", "I shouldn't've", "I mightn't've", "He'd've", "It'll've", "Y'all'd've"].map(
        (subject) => ({
          left: `${subject} forgotten the potluck`,
          right: `${subject} described the concert`,
          keys: [subject]
        })
      ),
      { left: "I will plan a potluck", right: "I may go to a concert", keys: ["will", "may"] },
      { left: "I may plan a potluck", right: "I may go to a concert", keys: ["May"] },
      { left: "I will plan a potluck", right: "I will go to a concert", keys: ["Will"] }
    ];
    for (const [index, entry] of cases.entries()) {
      const store = createMentionObservationStore();
      const leftExp = exposure({ root_id: `contraction:l:${index}`, text: entry.left });
      const rightExp = exposure({ root_id: `contraction:r:${index}`, text: entry.right });
      const leftCat = issueHostSpanCatalog(leftExp);
      const rightCat = issueHostSpanCatalog(rightExp);
      admitModelMentionProposals(store, leftCat, [{
        mention_span: requireHostSpan(leftCat, entry.left).span_id,
        holder_span: null,
        target_matches_question_subject: true,
        realization_state: "realized_historical",
        temporal_status: "undated",
        compatibility_keys: entry.keys
      }]);
      admitModelMentionProposals(store, rightCat, [{
        mention_span: requireHostSpan(rightCat, entry.right).span_id,
        holder_span: null,
        target_matches_question_subject: true,
        realization_state: "realized_historical",
        temporal_status: "undated",
        compatibility_keys: entry.keys
      }]);
      const rel = admitModelRelationProposals(store, {
        equality_edges: [{ left_mention_id: "M1", right_mention_id: "M2", compatibility_keys: entry.keys }]
      });
      expect(rel.admitted_equality_edges).toEqual([]);
      expect(rel.rejected).toEqual([
        { kind: "equality", left_mention_id: "M1", right_mention_id: "M2", reason: "ungrounded_correspondence_keys" }
      ]);
    }
  });

  it("enforces Unicode-aware possessive_anchor_conflict while admitting unanchored generic mentions", () => {
    const runPair = (leftText: string, rightText: string) => {
      const store = createMentionObservationStore();
      const leftCat = issueHostSpanCatalog(exposure({ root_id: "poss:l", text: leftText }));
      const rightCat = issueHostSpanCatalog(exposure({ root_id: "poss:r", text: rightText }));
      admitModelMentionProposals(store, leftCat, [{
        mention_span: requireHostSpan(leftCat, leftText).span_id,
        holder_span: null,
        target_matches_question_subject: true,
        realization_state: "realized_historical",
        temporal_status: "undated",
        compatibility_keys: ["backyard", "BBQ"]
      }]);
      admitModelMentionProposals(store, rightCat, [{
        mention_span: requireHostSpan(rightCat, rightText).span_id,
        holder_span: null,
        target_matches_question_subject: true,
        realization_state: "realized_historical",
        temporal_status: "undated",
        compatibility_keys: ["backyard", "BBQ"]
      }]);
      return admitModelRelationProposals(store, {
        equality_edges: [{ left_mention_id: "M1", right_mention_id: "M2", compatibility_keys: ["backyard", "BBQ"] }]
      });
    };

    const reneeVsMike = runPair("Renée's backyard BBQ", "Mike's backyard BBQ");
    expect(reneeVsMike.admitted_equality_edges).toEqual([]);
    expect(reneeVsMike.rejected).toEqual([
      { kind: "equality", left_mention_id: "M1", right_mention_id: "M2", reason: "possessive_anchor_conflict" }
    ]);

    const emilieVsJose = runPair("Émilie's backyard BBQ", "José's backyard BBQ");
    expect(emilieVsJose.admitted_equality_edges).toEqual([]);
    expect(emilieVsJose.rejected).toEqual([
      { kind: "equality", left_mention_id: "M1", right_mention_id: "M2", reason: "possessive_anchor_conflict" }
    ]);

    const jeanLucVsMike = runPair("Jean-Luc's backyard BBQ", "Mike's backyard BBQ");
    expect(jeanLucVsMike.admitted_equality_edges).toEqual([]);
    expect(jeanLucVsMike.rejected).toEqual([
      { kind: "equality", left_mention_id: "M1", right_mention_id: "M2", reason: "possessive_anchor_conflict" }
    ]);

    const oconnorVsMike = runPair("O'Connor's backyard BBQ", "Mike's backyard BBQ");
    expect(oconnorVsMike.admitted_equality_edges).toEqual([]);
    expect(oconnorVsMike.rejected).toEqual([
      { kind: "equality", left_mention_id: "M1", right_mention_id: "M2", reason: "possessive_anchor_conflict" }
    ]);

    const nfdReneeVsMike = runPair("Rene\u0301e's backyard BBQ", "Mike's backyard BBQ");
    expect(nfdReneeVsMike.admitted_equality_edges).toEqual([]);
    expect(nfdReneeVsMike.rejected).toEqual([
      { kind: "equality", left_mention_id: "M1", right_mention_id: "M2", reason: "possessive_anchor_conflict" }
    ]);

    const reneeVsGeneric = runPair("Renée's backyard", "the backyard BBQ");
    expect(reneeVsGeneric.admitted_equality_edges.map((e) => [e.left_mention_id, e.right_mention_id])).toEqual([["M1", "M2"]]);
    expect(reneeVsGeneric.rejected).toEqual([]);

    for (const [left, right] of [
      ["Will", "Mike"], ["May", "Sarah"], ["April", "Mike"], ["June", "Mike"], ["August", "Mike"],
      ["Summer", "Mike"], ["Autumn", "Mike"], ["Winter", "Mike"], ["Jan", "Mike"]
    ]) {
      const result = runPair(`${left}'s backyard BBQ`, `${right}'s backyard BBQ`);
      expect(result.admitted_equality_edges).toEqual([]);
      expect(result.rejected).toEqual([
        { kind: "equality", left_mention_id: "M1", right_mention_id: "M2", reason: "possessive_anchor_conflict" }
      ]);
    }

    for (const owner of ["Will", "May", "April", "June", "August", "Mike"]) {
      const result = runPair(`${owner}'s potluck`, `${owner}’s dinner`);
      expect(result.admitted_equality_edges.map((edge) => [edge.left_mention_id, edge.right_mention_id])).toEqual([["M1", "M2"]]);
      expect(result.rejected).toEqual([]);
    }

    for (const genericHost of ["Someone", "Today", "The Company"]) {
      const result = runPair(`${genericHost}'s backyard BBQ`, "Mike's backyard BBQ");
      expect(result.admitted_equality_edges.map((edge) => [edge.left_mention_id, edge.right_mention_id])).toEqual([["M1", "M2"]]);
      expect(result.rejected).toEqual([]);
    }
  });

  function checkTemporal(id: string, text: string, timeSubstr: string, expected: "undated" | "within_window"): void {
    const store = createMentionObservationStore();
    const exp = exposure({ root_id: `temp:${id}`, text });
    const startUnit = text.indexOf(timeSubstr);
    expect(startUnit).toBeGreaterThanOrEqual(0);
    const relStart = Buffer.byteLength(text.slice(0, startUnit), "utf8");
    const relEnd = relStart + Buffer.byteLength(timeSubstr, "utf8");
    const cat = issueHostSpanCatalog(exp, { requested_subspans: [{ rel_start: relStart, rel_end: relEnd }] });
    const timeSpan = requireHostSpan(cat, timeSubstr);
    const res = admitModelMentionProposals(store, cat, [{
      mention_span: requireHostSpan(cat, text).span_id,
      holder_span: null,
      target_matches_question_subject: true,
      realization_state: "realized_historical",
      temporal_status: "within_window",
      time_span: timeSpan.span_id,
      compatibility_keys: ["BBQ"]
    }]);
    const qualification = expected === "undated"
      ? { status: "undated" }
      : { status: "qualified", compatibility: "within_window", time_span_id: timeSpan.span_id };
    expect(res.admissions, `Time span ${JSON.stringify(timeSubstr)} in ${JSON.stringify(text)}`).toMatchObject([
      { status: "admitted", mention: { temporal_qualification: qualification } }
    ]);
  }

  it("validates temporal qualification contextually for years, ranges, slash tokens, and homographs", () => {
    checkTemporal("range-sub", "We had a BBQ for 1900-2000 guests", "1900-2000", "undated");
    checkTemporal("range-full", "We had a BBQ for 1900-2000 guests", "We had a BBQ for 1900-2000 guests", "undated");
    checkTemporal("count-2000", "We had a BBQ for 2000 guests", "2000", "undated");
    checkTemporal("around-people", "We had a BBQ around 2000 people", "2000", "undated");
    checkTemporal("fraction", "We invited 1/2 of the guests to the BBQ", "1/2", "undated");
    checkTemporal("rating-8-10", "We scored 8/10 at the BBQ", "8/10", "undated");
    checkTemporal("rating-4-5", "We ate 4/5 at the BBQ", "4/5", "undated");
    checkTemporal("sat-verb", "We sat in the backyard for the BBQ", "We sat in the backyard for the BBQ", "undated");
    checkTemporal("quarter-pie", "We ate a quarter of the pie at the BBQ", "We ate a quarter of the pie at the BBQ", "undated");
    checkTemporal("fall-verb", "Don't fall near the BBQ", "Don't fall near the BBQ", "undated");
    checkTemporal("march-verb", "We watched the band march at the BBQ", "We watched the band march at the BBQ", "undated");
    checkTemporal("hot-spring", "We had a BBQ near a hot spring", "We had a BBQ near a hot spring", "undated");

    checkTemporal("in-2022", "We had a BBQ in 2022", "2022", "within_window");
    checkTemporal("from-range", "From 2021-2022, Mike hosted BBQs", "2021-2022", "within_window");
    checkTemporal("slash-date", "We had a BBQ on 5/21", "5/21", "within_window");
    checkTemporal("standalone-slash", "5/21", "5/21", "within_window");
    checkTemporal("on-half", "We had a BBQ on 1/2", "1/2", "within_window");
    checkTemporal("may-day", "We had a BBQ on May 21", "May 21", "within_window");
    checkTemporal("last-fall", "We had a BBQ last fall", "last fall", "within_window");
    checkTemporal("in-spring", "We had a BBQ in the spring", "in the spring", "within_window");
    checkTemporal("march-15", "We had a BBQ on March 15", "March 15", "within_window");
    checkTemporal("last-quarter", "We had a BBQ last quarter", "last quarter", "within_window");
    checkTemporal("clock-3pm", "We had a BBQ at 3pm", "3pm", "within_window");
    checkTemporal("yesterday", "We had a BBQ yesterday", "yesterday", "within_window");
  });

  it.each([
    ["May I bring dessert to the BBQ?", "May", "undated"],
    ["I invited May to the BBQ", "May", "undated"],
    ["I invited April to the BBQ", "April", "undated"],
    ["I went to April's backyard BBQ", "April", "undated"],
    ["We had a BBQ in June’s backyard", "June", "undated"],
    ["I went to August's backyard BBQ", "August", "undated"],
    ["I joined Summer's backyard BBQ", "Summer", "undated"],
    ["I went to Autumn’s potluck", "Autumn", "undated"],
    ["I went to Jan's backyard BBQ", "Jan", "undated"],
    ["I invited Mon to the BBQ", "Mon", "undated"],
    ["We grilled in April", "April", "within_window"],
    ["We grilled in April", "in April", "within_window"],
    ["April 21 brought a BBQ", "April 21", "within_window"],
    ["We grilled 21st of June", "June", "within_window"],
    ["August, 2023 brought a BBQ", "August", "within_window"],
    ["We grilled Jan-Mar", "Jan", "within_window"],
    ["We grilled April to June", "June", "within_window"],
    ["We grilled Thu. morning", "Thu", "within_window"],
    ["We wed May at the courthouse", "wed", "undated"],
    ["We enjoyed yesterday's BBQ", "yesterday", "within_window"],
    ["I enjoyed today's dinner", "today", "within_window"],
    ["I enjoyed last week's party", "week", "within_window"],
    ["Sat on the patio", "Sat", "undated"],
    ["Sun was hot", "Sun", "undated"],
    ["Wed at the courthouse", "Wed", "undated"],
    ["We saw a Spring in the engine", "Spring", "undated"],
    ["March to the BBQ", "March", "undated"],
    ["Fall toward the net", "Fall", "undated"],
    ["Quarter the potatoes", "Quarter", "undated"],
    ["We held a BBQ in May’s backyard", "May", "undated"],
    ["We had a BBQ last fall", "fall", "within_window"],
    ["We attended a birthday party", "day", "undated"],
    ["We met on 2023-05-21", "2023-05-21", "within_window"],
    ["We met on 05/21/2023", "05/21/2023", "within_window"],
    ["We met at 13:45", "13:45", "within_window"],
    ["We met at 3:45 p.m.", "3:45 p.m.", "within_window"],
    ["We met at 3:45 p.m. for a BBQ", "3:45 p.m.", "within_window"],
    ["We had a BBQ in May", "May", "within_window"],
    ["We had a BBQ in May", "in May", "within_window"],
    ["Renée 🥧 had a BBQ May 21", "May", "within_window"],
    ["We had a BBQ May 21", "May 21", "within_window"],
    ["We had a BBQ on the 21st of March", "March", "within_window"],
    ["We had a BBQ mid-March", "March", "within_window"],
    ["We had a BBQ in Spring 2023", "Spring", "within_window"],
    ["Spring 2023 brought a BBQ", "Spring", "within_window"],
    ["We had a BBQ in the first quarter", "quarter", "within_window"],
    ["We had a BBQ on sat", "sat", "within_window"],
    ["We had a BBQ Sat., May 21", "Sat", "within_window"],
    ["We had a BBQ Wed. morning", "Wed", "within_window"],
    ["Our tasting score: 8/10", "8/10", "undated"],
    ["Result: 5/21", "5/21", "undated"],
    ["We scored (3/4)", "3/4", "undated"],
    ["The split was 10/10", "10/10", "undated"],
    ["We invited 8/11", "8/11", "undated"],
    ["I scored 12/20 on the quiz", "12/20", "undated"],
    ["We got 9/13 right", "9/13", "undated"],
    ["Scored: 5/21", "5/21", "undated"],
    ["We reported 5/21 customers", "5/21", "undated"],
    ["We ate 1/2 a cup of beans", "1/2", "undated"],
    ["(12/20)", "12/20", "undated"],
    ["Date: 8/10", "8/10", "within_window"],
    ["We had a BBQ on 5/21", "5/21", "within_window"],
    ["We had a BBQ on 12/20", "12/20", "within_window"],
    ["We had a BBQ (5/21)", "5/21", "within_window"],
    ["On 5/21 a pipe burst", "5/21", "within_window"],
    ["On 5/21 the party started", "5/21", "within_window"],
    ["5/21: BBQ", "5/21", "within_window"],
    ["From 5/21 to 5/22 we grilled", "5/21", "within_window"],
    ["From 5/21-5/22 we grilled", "5/21", "within_window"],
    ["By 2022 sales had doubled", "2022", "within_window"],
    ["In 2022 guests arrived", "2022", "within_window"],
    ["In 2022 retail sales had doubled", "2022", "within_window"],
    ["Around 2020 we moved", "2020", "within_window"],
    ["Around 2020, we moved", "2020", "within_window"],
    ["We met in the 1990s", "1990s", "within_window"],
    ["We met at the end of 2020", "2020", "within_window"],
    ["We met in the first half of 2020", "2020", "within_window"],
    ["We ate 1 of the 2000 hot dogs", "2000", "undated"],
    ["We ate half of 2000 hot dogs", "2000", "undated"],
    ["We served around 2000 hot dogs", "2000", "undated"],
    ["Around 2000 guests arrived", "2000", "undated"],
    ["It broke into 2000 pieces", "2000", "undated"],
    ["We packed it in 2000 pieces", "2000", "undated"],
    ["We packed it in 2000 hot dogs", "2000", "undated"],
    ["We won by 2000 votes", "2000", "undated"],
    ["Attendance rose by 2000", "2000", "undated"],
    ["We served approx. 2000", "2000", "undated"],
    ["Total: 2000", "2000", "undated"]
  ] as const)("checks temporal qualification for %s with %s and whole-sentence spans", (text, head, expected) => {
    checkTemporal("head", text, head, expected);
    checkTemporal("full", text, text, expected);
  });

  it("requires the selected span to contain a complete temporal head", () => {
    checkTemporal("non-temporal-selection", "We had a BBQ last fall", "BBQ", "undated");
    checkTemporal("unmatched-homograph", "I invited May to a BBQ in May", "May", "undated");
    checkTemporal("partial-season-start", "We had a BBQ last fall", "f", "undated");
    checkTemporal("partial-season-end", "We had a BBQ last fall", "ll", "undated");
    checkTemporal("partial-week", "We met on a weekend", "week", "undated");
    checkTemporal("partial-iso-date", "We met on 2023-05-21", "2023-05-2", "undated");
    checkTemporal("partial-iso-year", "We met in 2023/05/21", "2023", "undated");
    checkTemporal("partial-mdy-date", "We met on 05/21/2023", "05/21/20", "undated");
    checkTemporal("partial-clock", "We met at 13:45:30", "13:45", "undated");
    checkTemporal("partial-dotted-clock", "We met at 3:45 p.m.", "3:45", "undated");
    checkTemporal("partial-slash-date", "We met on 5/21", "5/2", "undated");
    checkTemporal("partial-decade", "We met in the 1990s", "1990", "undated");
    checkTemporal("partial-year-range", "From 2021-2022, we grilled", "021-202", "undated");
    checkTemporal("complete-year-endpoint", "From 2021-2022, we grilled", "2021", "within_window");
  });

  it.each([
    ["The fair runs from 5/21 to 5/23", "5/21", "5/23", "within_window"],
    ["The fair runs from 5/21–5/23", "5/21", "5/23", "within_window"],
    ["The fair runs from 5/21 through 5/23", "5/21", "5/23", "within_window"],
    ["The fair runs from 5/21 until 5/23", "5/21", "5/23", "within_window"],
    ["The fair runs from 5/21 till 5/23", "5/21", "5/23", "within_window"],
    ["The fair runs between 5/21 and 5/23", "5/21", "5/23", "within_window"],
    ["The fair opens on 5/21 and 5/23", "5/21", "5/23", "within_window"],
    ["The fair opens on 5/21 or 5/23", "5/21", "5/23", "within_window"],
    ["The fair opens by 5/21 to 5/23", "5/21", "5/23", "within_window"],
    ["The fair opens on 5/21 through 5/23", "5/21", "5/23", "within_window"],
    ["The fair runs (5/21—5/23)", "5/21", "5/23", "within_window"],
    ["We mixed 1/12-5/12", "1/12", "5/12", "undated"],
    ["We mixed 1/12-5/13", "1/12", "5/13", "undated"],
    ["The odds were 1/20-3/20", "1/20", "3/20", "undated"],
    ["My score was: 7/12-9/13", "7/12", "9/13", "undated"],
    ["We mixed from 1/20 to 3/20", "1/20", "3/20", "undated"],
    ["We mixed from 7/12 to 9/12", "7/12", "9/12", "undated"],
    ["The fair runs from 5/15 to 6/15", "5/15", "6/15", "within_window"],
    ["Mix from 1/4 to 3/4 cup", "1/4", "3/4", "undated"],
    ["I picked between 1/4 and 3/4", "1/4", "3/4", "undated"],
    ["I picked between 1/4 and 2/5 of a liter", "1/4", "2/5", "undated"],
    ["Scores from 7/10 to 9/10", "7/10", "9/10", "undated"],
    ["Ratings between 5/21 and 5/23", "5/21", "5/23", "undated"],
    ["The scores ranged from 5/21 to 5/23", "5/21", "5/23", "undated"],
    ["Scores: 5/21–5/23", "5/21", "5/23", "undated"],
    ["The selection is on 7/10–9/10", "7/10", "9/10", "undated"],
    ["I settled on 1/4 until 3/4 cup", "1/4", "3/4", "undated"],
    ["Date: 7/10–9/10", "7/10", "9/10", "within_window"],
    ["Date: from 7/10 to 9/10", "7/10", "9/10", "within_window"],
    ["The fair ran from 2021 to 2022", "2021", "2022", "within_window"],
    ["The fair ran between 2021 and 2022", "2021", "2022", "within_window"],
    ["The fair ran in 2021 and 2022", "2021", "2022", "within_window"],
    ["The fair ran in 2021-2022", "2021", "2022", "within_window"],
    ["The fair ran from mid-2021 to 2022", "2021", "2022", "within_window"],
    ["The fair ran from the 1980s through the 1990s", "1980s", "1990s", "within_window"],
    ["We ran between 2021 and 2022 miles", "2021", "2022", "undated"],
    ["The fair runs between May and June", "May", "June", "within_window"],
    ["The fair runs April–June", "April", "June", "within_window"],
    ["The fair runs mid-April–mid-June", "April", "June", "within_window"],
    ["The fair runs in May and June", "May", "June", "within_window"],
    ["The fair runs from spring to summer", "spring", "summer", "within_window"],
    ["The fair runs summer–autumn", "summer", "autumn", "within_window"],
    ["The fair runs between fall and winter", "fall", "winter", "within_window"],
    ["The fair runs from the spring through the winter", "spring", "winter", "within_window"],
    ["I copied SKU-5/21-5/23", "5/21", "5/23", "undated"],
    ["I copied 5/21-5/23-SKU", "5/21", "5/23", "undated"],
    ["I copied SKU-2021-2022", "2021", "2022", "undated"],
    ["I copied 2021-2022-SKU", "2021", "2022", "undated"],
    ["I copied SKU-May-June", "May", "June", "undated"],
    ["I copied Spring–Summer_SKU", "Spring", "Summer", "undated"]
  ] as const)("validates both range endpoints in %s (%s, %s)", (sentence, first, last, expected) => {
    const range = sentence.slice(sentence.indexOf(first), sentence.indexOf(last) + last.length);
    for (const selection of [first, last, range, sentence]) checkTemporal("range", sentence, selection, expected);
  });

  it.each([
    ["I copied the identifier SKU2023-05-21X", "2023-05-21", "undated"],
    ["I copied the identifier SKU-2023-05-21", "2023-05-21", "undated"],
    ["I copied the identifier 2023-05-21-SKU", "2023-05-21", "undated"],
    ["I copied the identifier ID05/21/2023X", "05/21/2023", "undated"],
    ["I copied the identifier 05/21/2023_ID", "05/21/2023", "undated"],
    ["I copied e\u03012023-05-21", "2023-05-21", "undated"],
    ["I copied 2023-05-21９", "2023-05-21", "undated"],
    ["I copied SKU2022", "2022", "undated"],
    ["We filed it in 2022X", "2022", "undated"],
    ["We met in mid-2022", "2022", "within_window"],
    ["We met at 2023-05-21T14:30:00Z", "2023-05-21", "within_window"],
    ["On 5/21 guests arrived", "5/21", "within_window"],
    ["On 5/21 people left", "5/21", "within_window"],
    ["By 5/21 votes were counted", "5/21", "within_window"],
    ["On 5/21 games started", "5/21", "within_window"],
    ["We invited 1/2 guests", "1/2", "undated"],
    ["We scored 8/10 points", "8/10", "undated"],
    ["My score was 8/10", "8/10", "undated"],
    ["The odds were 1/4", "1/4", "undated"],
    ["My rating stood at: 5/21", "5/21", "undated"],
    ["We agreed on 3/4 of the points", "3/4", "undated"],
    ["We put the lid on 1/2 cup", "1/2", "undated"],
    ["I invited Summer", "Summer", "undated"],
    ["I invited Autumn", "Autumn", "undated"],
    ["I invited Winter", "Winter", "undated"],
    ["I invited Wednesday", "Wednesday", "undated"],
    ["I called Mrs. Sunday", "Sunday", "undated"],
    ["We had a BBQ Saturday", "Saturday", "within_window"],
    ["We grilled on Monday", "Monday", "within_window"],
    ["We grilled last summer", "last summer", "within_window"],
    ["We grilled in the summer", "in the summer", "within_window"],
    ["Summer 2023 brought a BBQ", "Summer", "within_window"],
    ["We grilled on a warm summer evening", "summer", "within_window"],
    ["We grilled during summer break", "summer", "within_window"],
    ["We grilled all autumn", "autumn", "within_window"],
    ["We grilled in midwinter", "winter", "within_window"],
    ["We grilled in winter’s garden", "winter", "undated"]
  ] as const)("validates calendar context in %s (%s)", (sentence, head, expected) => {
    for (const selection of [head, sentence]) checkTemporal("context", sentence, selection, expected);
  });

  it("requires a calendar cue for a standalone ambiguous slash token", () => {
    checkTemporal("standalone-proper-fraction", "8/10", "8/10", "undated");
  });
});
