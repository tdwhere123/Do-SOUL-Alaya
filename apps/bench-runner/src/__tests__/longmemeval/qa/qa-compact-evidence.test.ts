import { expect, it, vi } from "vitest";
import { buildQaAnswerContextReceipt } from "../../../runs/qa/qa-answer-context.js";
import { scoreQaQuestion } from "../../../runs/qa/qa-harness.js";
import { runPublicQaNavigation } from "../../../runs/qa/qa-public-navigator.js";
import { buildTaskEvidenceProposals } from "../../../runs/qa/qa-task-evidence-proposals.js";
import { hasSubjectMismatchOnly, readPublicCalculationDisclosure } from "../../../runs/qa/qa-visible-calculation.js";

const text = "The total is close to 1200, but the next update is uncertain. 🧭";
const menu = [{
  ref: "C01", spanId: "span-a", deliveryId: "delivery-a", label: "R01", text,
  startByte: 0, endByte: Buffer.byteLength(text), recordedAt: "2023-05-22T13:27:00.000Z", speaker: "Riley"
}];

it("uses the same grounding call to collect exact excerpts and preserves source metadata and cautious stances", async () => {
  const quote = "close to 1200";
  const chat = vi.fn(async () => JSON.stringify({
    evidence_notes: [
      { ref: "C01", quote, stance: "uncertain", speaker: "Incorrect", note: "Approximate amount" },
      { ref: "C01", quote, stance: "hypothetical", speaker: "", note: "" },
      { ref: "C01", quote: "about 1,200", stance: "supports", speaker: "", note: "" },
      { ref: "C01", quote: "120", stance: "supports", speaker: "", note: "" },
      { ref: "C01", quote: "\ud83e", stance: "supports", speaker: "", note: "" },
      { ref: "C02", quote, stance: "supports", speaker: "", note: "" }
    ],
    observations: [{
      ref: "C01", subject_match: "true", category_match: "true", realization_state: "realized_current"
    }]
  }));
  const built = await buildTaskEvidenceProposals({
    objective: { kind: "enumerate" }, question: "Which updates were reported?", questionDate: "", menu, chat
  });
  expect(chat).toHaveBeenCalledTimes(1);
  expect(built.verifiedExcerpts).toEqual([
    { spanId: "span-a", contextHandle: "R01@delivery-a", quote, speaker: "Riley", recordedAt: menu[0]!.recordedAt, stances: ["uncertain", "hypothetical"] },
    { spanId: "span-a", contextHandle: "R01@delivery-a", quote: text, speaker: "Riley", recordedAt: menu[0]!.recordedAt, stances: ["supports"] }
  ]);
  const context = buildQaAnswerContextReceipt([{ objectId: "p1", content: "Other source content." }], {
    targetSubject: "Riley", verifiedExcerpts: built.verifiedExcerpts,
    calculation: {
      scope_status: "open", conditional_on_extraction: true, observed_count_bounds: { min: 1, max: 1 },
      evidence_synthesis: { confirmed_components: [{ representative_quote: text, numeric_value: 1200 }] }
    }
  });
  expect(context.context).toContain("target_subject=Riley");
  expect(context.context).not.toContain("verified subset");
  expect(context.context).toContain("caller-proposed candidates (quotes byte-verified in source; category/realization/date and entity binding interpretations unverified)");
  expect(context.context).toContain("include ALL other qualifying facts from Memories");
  expect(context.context).toContain("deterministic arithmetic over the cited quotes");
  expect(context.context).toContain("close to 1200");
  expect(context.context).not.toContain("about 1,200");
  expect(context.context).toContain('speaker="Riley" | stance=uncertain,hypothetical');
  expect(context.context).toContain("recorded=2023-05-22T13:27:00.000Z");
  const excerptOffset = context.context.indexOf("[Verified Verbatim Excerpts]");
  expect(excerptOffset).toBeGreaterThan(context.context.indexOf("[Public calculation]"));
  expect(excerptOffset).toBeLessThan(context.context.indexOf("[Memory 1"));
  expect(context.deliveredTexts).toEqual([quote, text, "Other source content."]);
});

it("keeps target_subject visible beside Core disqualifications and does not treat missing or viable evidence as mismatch-only", () => {
  const evidence_synthesis = {
    target_subject: "Riley", confirmed_component_count: 0, candidate_components: [],
    disqualified_mentions: [{ reason: "subject_mismatch", speaker: "Morgan", verbatim_quote: "I own it." }]
  };
  const receipt = { scope_status: "open", conditional_on_extraction: true, evidence_synthesis };
  const calculation = readPublicCalculationDisclosure(receipt);
  expect(calculation).toBeDefined();
  const { context } = buildQaAnswerContextReceipt([], { calculation: calculation! });
  expect(context).toContain("target_subject=Riley");
  expect(context).toContain("disqualified: subject_mismatch | speaker=Morgan");
  expect(hasSubjectMismatchOnly(receipt)).toBe(true);
  expect(hasSubjectMismatchOnly({})).toBe(false);
  expect(hasSubjectMismatchOnly({ evidence_synthesis: { ...evidence_synthesis, candidate_components: [{ qualification: "unknown" }] } })).toBe(false);
});

it("carries notes-only grounding through navigation without an extra model call", async () => {
  const source = "User: Riley: I renewed the workshop permit this morning.";
  const quote = "I renewed the workshop permit this morning.";
  const chat = vi.fn(async (system: string) => system.includes("bridge_queries")
    ? '{"objective_kind":"open_qa","subject_requirement":"attributed_match","target_subject":"Riley"}'
    : JSON.stringify({ evidence_notes: [{ ref: "C01", quote, stance: "supports", speaker: "Riley", note: "" }] }));
  const nav = await runPublicQaNavigation({
    question: "Did Riley renew the workshop permit?", questionDate: "2023-06-12T00:00:00Z", chat,
    runOpenPointer: vi.fn(async () => ({})),
    runRecall: async () => ({
      response_view: "full", delivery_id: "delivery",
      index: { entries: [{ label: "R01" }] },
      results: [{
        target: { kind: "source_evidence", root_kind: "source_record", root_id: "permit",
          source_version: "v1", content_digest: `sha256:${"a".repeat(64)}`,
          span: { content_start: 0, content_end: Buffer.byteLength(source), content_complete: true } },
        content_preview: source, payload_available: true,
        issued_spans: [{ span_id: "sp_4444555566667777_S1", kind: "sentence", text: source }]
      }]
    })
  });
  expect(chat).toHaveBeenCalledTimes(2);
  expect(nav.taskEvidence.contract.target_subject).toBe("riley");
  expect(nav.verifiedExcerpts).toMatchObject([{ quote, speaker: "Riley", stances: ["supports"] }]);
});

it("checks the cite override against the exact text that reached the Reader", async () => {
  const quote = "Riley confirmed the repair.";
  const score = (maxSourceChars: number) => scoreQaQuestion({
    questionId: "q", questionType: "single-session-user", isAbstention: false,
    question: "Did Riley confirm the repair?", questionDate: "", goldAnswer: "Yes",
    delivered: [{ objectId: "p", content: `${"a".repeat(maxSourceChars)}\n${quote}` }],
    targetSubject: "Riley", subjectMismatchOnly: true
  }, async () => JSON.stringify({
    premise_check: { queried_person: "Morgan", attested_holders: ["Morgan"], status: "supported" },
    cited_items: [{ item: "confirmation", holder: "Riley", quote }], must_abstain: false, final_answer: "Yes"
  }), async () => "yes");
  expect((await score(1)).modelAnswer).toBe("Yes");
  expect((await score(61_000)).modelAnswer).toBe("The provided memories do not contain enough information to answer this question.");
});
