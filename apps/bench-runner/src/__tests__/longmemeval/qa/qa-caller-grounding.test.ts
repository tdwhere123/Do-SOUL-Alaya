import { fieldContractSha256, issuePublicSpansForSlice } from "@do-soul/alaya-core";
import { hashContentDigest } from "@do-soul/alaya-protocol";
import { describe, expect, it, vi } from "vitest";
import { parseNavigationPlan } from "../../../runs/qa/qa-contract-compiler.js";
import { collectCandidateSpanMenu, surfaceTokenSet, type CandidateSpanMenuEntry } from "../../../runs/qa/qa-span-menu.js";
import { buildTaskEvidenceContractRequest, buildTaskEvidenceProposals, mergeTaskEvidenceRequests, resolveReferentResolution } from "../../../runs/qa/qa-task-evidence-proposals.js";

const CLOCK = "2023-06-15T12:00:00Z";
const QUESTION = "Do Maya and Lee share at least two classes of pottery equipment?";

function issuedSource(rootId: string, text: string) {
  const target = {
    kind: "source_evidence" as const, root_kind: "source_record" as const, workspace_id: "fixture-workspace",
    root_id: rootId, source_version: "v1", content_digest: hashContentDigest(text, fieldContractSha256), evidence_object_id: null
  };
  const endByte = Buffer.byteLength(text);
  return {
    target, content: text, span: { content_start: 0, content_end: endByte, content_complete: true },
    issued_spans: issuePublicSpansForSlice({
      workspaceId: target.workspace_id, rootId, sourceVersion: target.source_version, contentDigest: target.content_digest,
      startByte: 0, endByte, text
    })
  };
}

function menuEntry(ref: string, text: string): CandidateSpanMenuEntry {
  const src = issuedSource(ref, text);
  return { ref, text, deliveryId: "fixture-delivery", label: "R01", spanId: src.issued_spans.find((s) => s.kind === "exposure")!.span_id,
    startByte: 0, endByte: src.span.content_end };
}

describe("thin caller task evidence", () => {
  it.each([undefined, null, "2", "2 kg", 0, -1, 2.5, Number.MAX_SAFE_INTEGER + 1])(
    "preserves first discovery while declining an invalid count threshold %s",
    (threshold_k) => {
      const plan = parseNavigationPlan(JSON.stringify({
        objective_kind: "at_least_k", threshold_k, bridge_queries: ["pottery gear inventory"], directory_labels: ["R08"]
      }), QUESTION, new Set(["R08"]), CLOCK);
      expect(plan.objective).toEqual({ kind: "open_qa" });
      expect(plan.bridgeQueries).toEqual(["pottery gear inventory"]);
      expect(plan.directoryLabels).toEqual(["R08"]);
    }
  );

  it("keeps the explicit threshold and holder set in the contract and binds only named ownership roles", async () => {
    const plan = parseNavigationPlan(JSON.stringify({
      objective_kind: "at_least_k", threshold_k: 2, identity_sort: "holder_item_class",
      holders: ["Maya", "LEE", " lee "]
    }), QUESTION, new Set(), CLOCK);
    expect(plan.objective).toEqual({ kind: "at_least_k", threshold_k: 2 });
    expect(plan.identitySort).toEqual({ kind: "holder_item_class", holders: ["maya", "lee"] });
    const menu = [
      menuEntry("C01", "Maya owns a pottery wheel, which Lee cleaned."),
      menuEntry("C02", "Lee owns a pottery wheel."),
      menuEntry("C03", "Maya used the studio's kiln.")
    ];
    const chat = vi.fn(async () => JSON.stringify({
      observations: [
        { ref: "C01", holder: "Maya", item_class: "Pottery Wheel", actor: "Lee", entity_slug: "Maya's blue wheel" },
        { ref: "C02", bindings: { holder: "Lee", item_class: "pottery wheel" } },
        { ref: "C03", actor: "Maya", entity_slug: "kiln", bindings: { subject: "Maya" } }
      ]
    }));
    const built = await buildTaskEvidenceProposals({ ...plan, question: QUESTION, questionDate: CLOCK, menu, chat });
    expect(built.request.contract).toEqual(buildTaskEvidenceContractRequest(plan).contract);
    expect(built.request.observation_proposals?.map((obs) => obs.canonical_key)).toEqual(["pottery-wheel", "pottery-wheel", undefined]);
    expect(built.request.observation_proposals?.map((obs) => obs.bindings)).toEqual([
      { holder: "maya", item_class: "pottery-wheel", actor: "lee", entity: "maya's-blue-wheel" },
      { holder: "lee", item_class: "pottery-wheel" },
      { actor: "maya", entity: "kiln", subject: "maya" }
    ]);
  });

  it.each([undefined, ["Maya"], ["Maya", "maya"], ["Maya", ""], ["Maya", 3]].map((holders) => ({ holders })))(
    "declines holder intersection with invalid explicit set %j",
    ({ holders }) => {
      const plan = parseNavigationPlan(JSON.stringify({
        objective_kind: "exact_count", identity_sort: "holder_item_class", holders, actor: "Lee"
      }), QUESTION, new Set(), CLOCK);
      expect(plan.identitySort).toBeUndefined();
      expect(plan.objective.kind).toBe("open_qa");
    }
  );

  it("defaults omitted identity_sort to entity on enumerate and exact_count, and leaves open_qa/latest unset",
    () => {
      const enumerate = parseNavigationPlan(JSON.stringify({
        objective_kind: "enumerate", bridge_queries: [], directory_labels: []
      }), "Which events has Melanie participated in?", new Set(), CLOCK);
      expect(enumerate.objective).toEqual({ kind: "enumerate" });
      expect(enumerate.identitySort).toEqual({ kind: "entity" });

      const exactCount = parseNavigationPlan(JSON.stringify({
        objective_kind: "exact_count", bridge_queries: [], directory_labels: []
      }), "How many books did I buy?", new Set(), CLOCK);
      expect(exactCount.objective).toEqual({ kind: "exact_count" });
      expect(exactCount.identitySort).toEqual({ kind: "entity" });

      const openQa = parseNavigationPlan(JSON.stringify({
        objective_kind: "open_qa", identity_sort: "entity", bridge_queries: [], directory_labels: []
      }), "When did Melanie move?", new Set(), CLOCK);
      expect(openQa.objective).toEqual({ kind: "open_qa" });
      expect(openQa.identitySort).toBeUndefined();

      const tupleIntervalsAndPlural = parseNavigationPlan(JSON.stringify({
        question_time_intervals: [["2023-06-08", "2023-06-15"]],
        qualifying_time_intervals: [["2023-06-08", "2023-06-15"]],
        objective_kind: "open_qa", bridge_queries: [], directory_labels: []
      }), "What recipes has Nate made?", new Set(), CLOCK);
      expect(tupleIntervalsAndPlural.queryCoordinates?.question_time).toEqual({
        intervals: [{ start: "2023-06-08", end: "2023-06-15" }]
      });
      expect(tupleIntervalsAndPlural.objective).toEqual({ kind: "enumerate" });
      expect(tupleIntervalsAndPlural.identitySort).toEqual({ kind: "entity" });

      const weeklyDays = parseNavigationPlan(JSON.stringify({
        objective_kind: "exact_count", identity_sort: "activity_slot", bridge_queries: [], directory_labels: []
      }), "How many days a week do I attend fitness classes?", new Set(), CLOCK);
      expect(weeklyDays.objective).toEqual({ kind: "exact_count" });
      expect(weeklyDays.identitySort).toEqual({ kind: "recurrence_slot", projection: "weekday" });
    });

  it("classifies singular deictic mentions as collective_or_deictic unless the slug is a concrete name",
    () => {
      expect(resolveReferentResolution(undefined, undefined, undefined, "wanting to play this one")).toBe("collective_or_deictic");
      expect(resolveReferentResolution(undefined, "this one", "this-one", "wanting to play this one")).toBe("collective_or_deictic");
      expect(resolveReferentResolution("concrete", undefined, undefined, "wanting to play this one")).toBe("concrete");
      expect(resolveReferentResolution(undefined, "Xeonoblade", "xeonoblade", "wanting to play this one")).toBeUndefined();
    });

  it("returns the contract with zero candidate spans and zero grounding calls", async () => {
    const chat = vi.fn(async () => "{}");
    const plan = { objective: { kind: "at_least_k", threshold_k: 2 } } as const;
    const built = await buildTaskEvidenceProposals({ ...plan, question: QUESTION, questionDate: CLOCK, menu: [], chat });
    expect(built).toEqual({ request: buildTaskEvidenceContractRequest(plan), count: 0, status: "empty" });
    expect(chat).not.toHaveBeenCalled();
  });

  it("forwards only explicit difference proposals with unique local endpoints and an issued quoted witness", async () => {
    const question = "Did I attend at least two separate workshops?";
    const contract = { objective: { kind: "at_least_k", threshold_k: 2 } } as const;
    const first = await buildTaskEvidenceProposals({
      ...contract, question, questionDate: CLOCK, menu: [menuEntry("C01", "I attended the ceramics workshop.")],
      chat: async () => JSON.stringify({ observations: [{ ref: "C01", entity_slug: "ceramics class" }] })
    });
    const woodwork = menuEntry("C01", "I attended the woodworking workshop.");
    const witness = menuEntry("C02", "Ceramics and woodworking were separate workshops.");
    const unissued = { ...menuEntry("C03", witness.text), spanId: "not-issued" };
    const cite = (ref: string, quote = "were separate workshops") => [{ ref, quote }];
    const later = await buildTaskEvidenceProposals({
      ...contract, question, questionDate: CLOCK, menu: [woodwork, witness, unissued],
      priorProposals: first.request.observation_proposals!,
      chat: async () => JSON.stringify({
        observations: [{ ref: "C01", entity_slug: "woodwork class" }],
        differences: [
          { left_ref: "P01", right_ref: "C01", support: cite("C99") },
          { left_ref: "P01", right_ref: "C01", support: cite("C03") },
          { left_ref: "P01", right_ref: "C01", support: cite("C02", "were the same workshop") },
          { left_ref: "P01", right_ref: "C99", support: cite("C02") },
          { left_ref: "C01", right_ref: "C01", support: cite("C02") },
          { left_ref: "P01", right_ref: "C01", support: [] },
          { left_ref: "P01", right_ref: "C01", support: cite("C02") },
          { left_ref: "C01", right_ref: "P01", support: cite("C02") }
        ]
      })
    });
    expect(first.request.difference_proposals).toBeUndefined();
    expect(mergeTaskEvidenceRequests(first.request, later.request).difference_proposals).toEqual([{
      edge_id: "diff-1", left_observation_id: "prop-1", right_observation_id: "prop-2",
      supporting_span_ids: [witness.spanId], epistemic_status: "conditional_hypothesis"
    }]);
  });

  it("retains a short nonlexical adjacent answer within 32 candidates only with a supported native read", async () => {
    const question = "How old was the child during the remote control car purchase?";
    const anchor = issuedSource("prompt", "他当时多大？");
    const answer = issuedSource("answer", "七岁。");
    const focus = surfaceTokenSet(question);
    const pointer = {
      target: anchor.target, content: anchor,
      adjacent_context: [{ ...answer, relation: "next_round_in_session", step: 1 }]
    };
    const slot = { delivery_id: "fixture-delivery", label: "R01", adjacent_turns: 1 };
    const distractors = Array.from({ length: 32 }, (_, idx) => {
      const src = issuedSource(`distractor-${idx}`, `The remote control car purchase was reviewed by store ${idx}.`);
      return { label: `R${String(idx + 2).padStart(2, "0")}`, fragments: [{ start_byte: 0, end_byte: src.span.content_end, issued_spans: src.issued_spans }] };
    });
    const unsupportedRecall = { delivery_id: slot.delivery_id, items: [{ label: slot.label }, ...distractors] };
    const recall = {
      ...unsupportedRecall,
      items: [{ label: slot.label, support: { start_byte: 0, end_byte: anchor.span.content_end } }, ...distractors]
    };
    const unissuedPointer = { ...pointer, adjacent_context: [{ ...pointer.adjacent_context[0], issued_spans: [] }] };
    const foreignSpanPointer = { ...pointer, adjacent_context: [{ ...pointer.adjacent_context[0], target: anchor.target }] };
    for (const [page, ptr, hasAction] of [
      [unsupportedRecall, pointer, true], [recall, pointer, false], [recall, unissuedPointer, true], [recall, foreignSpanPointer, true],
      [recall, pointer, true]
    ] as const) {
      const menu = collectCandidateSpanMenu([page], [ptr], focus, undefined, undefined, new Map(hasAction ? [[ptr, slot]] : []));
      expect(menu).toHaveLength(32);
      const offered = menu.find((entry) => entry.text === answer.content);
      if (page !== recall || ptr !== pointer || !hasAction) {
        expect(offered).toBeUndefined();
        continue;
      }
      expect(offered).toMatchObject({
        spanId: answer.issued_spans[0]!.span_id, sourceTarget: { root_id: "answer" }, startByte: 0, endByte: 9,
        adjacentContext: { relation: "next_round_in_session", anchorText: anchor.content }
      });
      const built = await buildTaskEvidenceProposals({
        question, questionDate: CLOCK, objective: { kind: "open_qa" }, menu,
        chat: async (_system, prompt) => {
          expect(prompt).toContain(`[${offered!.ref}] "七岁。" | next_round_in_session relative to "他当时多大？"`);
          return JSON.stringify({ observations: [{ ref: offered!.ref, state_value: "七岁", category_match: "true" }] });
        }
      });
      expect(built.request.observation_proposals).toMatchObject([{
        mention_span_id: answer.issued_spans[0]!.span_id, source_target: { root_id: "answer" },
        exposure_start_byte: 0, exposure_end_byte: 9, state_value: "七岁", subject_match: "unknown"
      }]);
    }
  });
});
