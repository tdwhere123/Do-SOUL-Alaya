import { SourceSemanticResourceLedger, type GroundedObservation, type GroundedObservationInput } from "@do-soul/alaya-protocol";
import { expect, it } from "vitest";
import { admitGroundedObservation, issueHostSpanCatalog, reduceTaskEvidence, requireHostSpan } from "../../../index.js";
import { partitionObservations } from "../../../recall/observation/delivery-span-recovery.js";
import { admitFullCallerObservation } from "../../../recall/observation/grounded-observation-admission.js";
import { versionedPinKey } from "../../../recall/observation/physical-interval-coverage.js";
import { compilePositiveRequirement } from "../../../recall/observation/positive-constraint-grounding.js";
import { groundObservationMeasure } from "../../../recall/observation/state-value-grounding.js";
import { bindHostQuestion, hostQuestionRequirement } from "../../../recall/observation/task-question-context.js";
import { baseContract, makeExposure } from "./task-evidence-fixtures.js";

function fixture(text: string, mention = text, pinned = false) {
  const exposure = makeExposure({ root_id: "witness", text, more_after: false, recorded_at: "2023-04-18T12:00:00.000Z" });
  const rel_start = Buffer.byteLength(text.slice(0, text.indexOf(mention)));
  const catalog = issueHostSpanCatalog(exposure, {
    pin_span_ids: pinned, requested_subspans: [{ rel_start, rel_end: rel_start + Buffer.byteLength(mention) }]
  });
  const input: GroundedObservationInput = {
    observation_id: "witness", task_revision: "rev-1", root_id: exposure.root_id,
    source_version: exposure.source_version, content_digest: exposure.content_digest, mention_span_id: requireHostSpan(catalog, mention).span_id,
    subject_match: "true", category_match: "unknown", realization_state: "realized_historical", temporal_reading: { kind: "undated" }
  };
  return { catalog, exposure, input };
}

it.each([true, false])("attributes a clipped predicate to Sarah after admission and replay (pinned=%s)", (pinned) => {
  const text = "User: Mike: Sarah attended a dinner party yesterday.";
  const { catalog, exposure, input } = fixture(text, "attended a dinner party yesterday.", pinned);
  const raw = admitGroundedObservation(catalog, input);
  if (raw.status !== "admitted") throw new Error(raw.detail);
  for (const person of ["Sarah", "Mike"]) {
    const question = `When did ${person} attend a dinner party?`;
    const contract = baseContract({ target_subject: person, objective: { kind: "open_qa" } });
    const requirement = bindHostQuestion(contract, question);
    const proposal = admitGroundedObservation(catalog, input, {
      verify_proposal_operands: true, target_subject: person, host_question: { text: question, contract }
    });
    const full = admitFullCallerObservation(raw.observation, contract.task_revision, undefined, undefined, {
      exposures: [exposure], requireHostExposure: true, requirement, target_subject: person
    });
    const confirmed = person === "Sarah";
    for (const admitted of [proposal, full]) {
      expect(admitted).toMatchObject({ status: "admitted", observation: { category_match: confirmed ? "true" : "unknown" } });
      if (admitted.status !== "admitted") throw new Error(admitted.detail);
      if (confirmed) expect(admitted.observation).toMatchObject({
        subject_match: "true", bindings: { actor: "Sarah", holder: "Sarah" },
        supporting_spans: [{ text, abs_start: 0, abs_end: Buffer.byteLength(text) }]
      });
      const recovered: GroundedObservation[] = [];
      const dropped: string[] = [];
      partitionObservations([admitted.observation], new Map([[versionedPinKey(exposure), [exposure]]]),
        exposure.workspace_id, new SourceSemanticResourceLedger({ work_units: 10000, memory_bytes: 100000 }),
        recovered, dropped, true, contract, hostQuestionRequirement(contract));
      expect(dropped).toEqual([]);
      expect(reduceTaskEvidence({ contract, exposures: [exposure], observations: recovered }).evidence_synthesis.confirmed_components)
        .toHaveLength(confirmed ? 1 : 0);
    }
  }
});

it("matches the companion within the clause that witnesses the convention", () => {
  const text = "User: John: I went to a convention with her colleagues. I later had dinner with my colleagues.";
  const question = "When did John go to a convention with his colleagues?";
  const contract = baseContract({ target_subject: "John" });
  for (const [source, status] of [[text, "unknown"], [text.replace("her colleagues", "my colleagues"), "true"]] as const) {
    const { catalog, input } = fixture(source);
    expect(admitGroundedObservation(catalog, input, { verify_proposal_operands: true, host_question: { text: question, contract } }))
      .toMatchObject({ status: "admitted", observation: { category_match: status } });
  }
});

it.each([["“", "”"], ['"', '"']] as const)("preserves quotation scope across sentences with %s and %s", (open, close) => {
  for (const [statement, question, target_subject, state_value] of [
    ["Sarah attended a dinner party yesterday.", "When did Sarah attend a dinner party?", "Sarah", undefined],
    ["Rachel moved to Boston.", "Where did Rachel move to?", "Rachel", "Boston"]
  ] as const) {
    for (const [text, category_match] of [
      [`User: Mike: I read aloud: ${open}Opening line. ${statement} The end.${close}`, "unknown"],
      [`User: Mike: I read aloud: ${open}Opening line.${close}\n${statement}`, "true"]
    ] as const) {
      const { catalog, input } = fixture(text, statement);
      const contract = baseContract({ target_subject });
      expect(admitGroundedObservation(catalog, { ...input, state_value }, {
        verify_proposal_operands: true, host_question: { text: question, contract }
      })).toMatchObject({ status: "admitted", observation: { category_match } });
    }
  }
});

it.each([
  ["I'm thinking about whether Rachel moved to Boston.", "Rachel moved to Boston."],
  ["I wondered if Rachel moved to Boston.", "Rachel moved to Boston."],
  ["I imagined a fictional Rachel who moved to Boston.", "Rachel who moved to Boston."],
  ["I made up an imaginary friend named Rachel who moved to Boston.", "Rachel who moved to Boston."],
  ["I wrote a story about a make-believe Rachel who moved to Boston.", "Rachel who moved to Boston."],
  ["I read a novel about a character named Rachel who moved to Boston.", "Rachel who moved to Boston."],
  ["I dreamed that Rachel moved to Boston.", "Rachel moved to Boston."],
  ["I pretend Rachel moved to Boston.", "Rachel moved to Boston."]
] as const)("excludes a move from both qualification and realization in %s", (text, clip) => {
  const { catalog, exposure, input } = fixture(text, clip);
  const contract = baseContract({ target_subject: "Rachel", objective: { kind: "latest" } });
  const question = "Where did Rachel move to?";
  const proposal = admitGroundedObservation(catalog, { ...input, state_value: "Boston" },
    { verify_proposal_operands: true, host_question: { text: question, contract } });
  expect(proposal).toMatchObject({ status: "admitted", observation: { category_match: "unknown", realization_state: "planned_or_hypothetical" } });
  if (proposal.status !== "admitted") throw new Error(proposal.detail);
  const { evidence_synthesis: result } = reduceTaskEvidence({ contract, observations: [proposal.observation], exposures: [exposure] });
  expect(result.confirmed_components).toEqual([]);
  expect(result.intensive_state_resolutions.some(({ status }) => status === "unique_observed")).toBe(false);
});

it("retains an asserted move inside a planned visit", () => {
  const { catalog, input } = fixture("I'm thinking about visiting my friend Rachel who recently moved to a new apartment in the city.",
    "Rachel who recently moved to a new apartment in the city.");
  expect(admitGroundedObservation(catalog, { ...input, state_value: "a new apartment in the city" }, {
    verify_proposal_operands: true,
    host_question: { text: "Where did Rachel move to?", contract: baseContract({ target_subject: "Rachel" }) }
  })).toMatchObject({ status: "admitted", observation: { category_match: "true", realization_state: "realized_historical" } });
});

it("keeps reading a novel realized when its character is fictional", () => {
  const { catalog, input } = fixture("I read a novel about a character named Rachel who moved to Boston.");
  expect(admitGroundedObservation(catalog, { ...input, category_match: "true" }, {
    verify_proposal_operands: true, host_question: { text: "What novel did I read?", contract: baseContract() }
  })).toMatchObject({ status: "admitted", observation: { category_match: "true", realization_state: "realized_historical" } });
});

it.each([true, false])("replays a dated move using the original event question (pinned=%s)", (pinned) => {
  const { catalog, exposure, input } = fixture("User: Rachel: I moved to Boston on Monday.", undefined, pinned);
  const raw = admitGroundedObservation(catalog, { ...input, category_match: "true", state_value: "Boston", bindings: { holder: "Rachel", state_key: "move" } });
  if (raw.status !== "admitted") throw new Error(raw.detail);
  const contract = baseContract({ target_subject: "Rachel", objective: { kind: "open_qa" } });
  const requirement = bindHostQuestion(contract, "When did Rachel move to Boston?");
  const admitted = admitFullCallerObservation(raw.observation, contract.task_revision, undefined, undefined, {
    exposures: [exposure], requireHostExposure: true, requirement, target_subject: "Rachel"
  });
  if (admitted.status !== "admitted") throw new Error(admitted.detail);
  expect(admitted.observation.category_match).toBe("true");
  const recovered: GroundedObservation[] = [];
  const dropped: string[] = [];
  partitionObservations([admitted.observation], new Map([[versionedPinKey(exposure), [exposure]]]),
    exposure.workspace_id, new SourceSemanticResourceLedger({ work_units: 10000, memory_bytes: 100000 }),
    recovered, dropped, true, contract, hostQuestionRequirement(contract));
  expect(dropped).toEqual([]);
  expect(recovered).toMatchObject([{ category_match: "true", state_value: "Boston", realization_state: "realized_historical" }]);
});

it.each([
  ["How much money did I raise for the library?", "I raised $500 for the library director's personal vacation.", "unknown"],
  ["How much money did I raise for the library?", "I raised $500 for the library's roof.", "unknown"],
  ["How much money did I raise for the library?", "I raised $500 for the library.", "true"],
  ["How much money did I raise for charity?", "I raised $500 at the charity fundraiser.", "true"]
] as const)("requires the full beneficiary for %s in %s", (question, text, category_match) => {
  const { catalog, exposure, input } = fixture(text);
  const contract = baseContract({ objective: { kind: "open_qa" } });
  const operand = { ...input, category_match: "true", measure: { kind: "extensive", unit: "USD", value: 500 }, value_quote: "$500" } as const;
  const proposal = admitGroundedObservation(catalog, operand, { verify_proposal_operands: true, host_question: { text: question, contract } });
  const raw = admitGroundedObservation(catalog, operand);
  if (raw.status !== "admitted") throw new Error(raw.detail);
  const full = admitFullCallerObservation(raw.observation, contract.task_revision, undefined, undefined, {
    exposures: [exposure], requireHostExposure: true, requirement: compilePositiveRequirement(question, contract)
  });
  for (const row of [proposal, full]) expect(row).toMatchObject({ status: "admitted", observation: {
    category_match, measure: { unit: "USD", value: 500 }
  } });
});

it.each(["or so", "approximately", "roughly", "more or less", "give or take", "ish", "plus", "+"])(
  "treats the amount followed by a comma and %s as bounded", (qualifier) => {
    const { catalog, exposure } = fixture(`I raised $500, ${qualifier}.`);
    const spans = [requireHostSpan(catalog, exposure.text)];
    expect(groundObservationMeasure({ kind: "extensive", unit: "USD", value: 500 }, "$500", { source: exposure, spans })).toBe("bounded");
  }
);

it.each(["a night", "per day", "an hour", "a week", "a month", "a year", "/night", "/day", "/hr", "/mo", "each"])(
  "retains USD 500 %s only as a non-additive quantity", (denominator) => {
    const text = `I paid $500${denominator.startsWith("/") ? "" : " "}${denominator}.`;
    const { exposure, catalog, input } = fixture(text);
    const spans = [requireHostSpan(catalog, text)];
    const measure = { kind: "extensive", unit: "USD", value: 500 } as const;
    expect(groundObservationMeasure(measure, "$500", { source: exposure, spans })).toBe("non_additive");
    expect(groundObservationMeasure({ ...measure, kind: "intensive" }, "$500", { source: exposure, spans }))
      .toMatchObject({ currency: { additive: false }, unit: "USD" });
    const admitted = admitGroundedObservation(catalog, { ...input, measure, value_quote: "$500" }, { verify_proposal_operands: true });
    expect(admitted).toMatchObject({ status: "admitted" });
    if (admitted.status !== "admitted") throw new Error(admitted.detail);
    expect(admitted.observation.measure).toBeUndefined();
  }
);
