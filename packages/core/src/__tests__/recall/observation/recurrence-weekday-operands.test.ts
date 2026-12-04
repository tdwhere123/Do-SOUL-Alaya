import { CallerTaskEvidenceRequestSchema, SourceSemanticResourceLedger, type RecallTaskEvidenceContext, type TaskContract } from "@do-soul/alaya-protocol";
import { describe, expect, it } from "vitest";
import { admitRecurrenceWeekdayOperands } from "../../../recall/observation/recurrence-weekday-operands.js";
import { reduceTaskEvidence } from "../../../recall/observation/task-evidence-reducer.js";
import { bindCallerTaskEvidence } from "../../../recall/observation/task-observation-loop.js";
import { admitObs, catWith, contractFor, makeExp } from "./task-selector-fixtures.js";

const contract: TaskContract = {
  ...contractFor({ kind: "exact_count" }),
  identity_sort: { kind: "recurrence_slot", projection: "weekday" },
  query_tokens: ["How many days per week do I attend fitness classes?"]
};
const task: RecallTaskEvidenceContext = { contract, observations: [], mode: "select" };
const produce = (exposures: Parameters<typeof admitRecurrenceWeekdayOperands>[1], context = task,
  recoverableCaller: Parameters<typeof admitRecurrenceWeekdayOperands>[2] = []) =>
  admitRecurrenceWeekdayOperands(context, exposures, recoverableCaller,
    new SourceSemanticResourceLedger({ work_units: 50_000, memory_bytes: 2_000_000 }));

describe("page-local weekday operands", () => {
  const weeklyQuestion = "How many days a week do I attend fitness classes?";
  const classSchedule = [
    makeExp("yoga", "User: I started a yoga class on Wednesdays."),
    makeExp("other-classes", "User: I attend Zumba classes on Tuesdays and Thursdays at 6:30 pm, and a weightlifting class on Saturdays at 10 am.")
  ];
  const bind = (partial: Partial<TaskContract>, queryText?: string) => bindCallerTaskEvidence(
    CallerTaskEvidenceRequestSchema.parse({ contract: { objective: { kind: "exact_count" }, ...partial } }), { queryText });

  it("binds an unspecified exact count of weekly days and reduces four pinned weekday witnesses", () => {
    const bound = bind({ query_tokens: ["fitness", "classes"] }, weeklyQuestion);
    const observations = produce(classSchedule, bound);
    expect(observations.map(({ canonical_key, mention_span }) => [canonical_key, mention_span.text])).toEqual([
      ["wednesday", "Wednesdays"], ["tuesday", "Tuesdays"], ["thursday", "Thursdays"], ["saturday", "Saturdays"]
    ]);
    expect(reduceTaskEvidence({ contract: bound.contract, exposures: classSchedule, observations })).toMatchObject({
      observed_count_bounds: { min: 4, max: 4 }, scope_status: "open",
      evidence_synthesis: { identity_quotient: { sort: "recurrence_slot", observed_count_range: [4, 4] } }
    });
  });

  it("binds a threshold from weekly-day wording in the contract and respects other queries, objectives and explicit sorts", () => {
    const threshold = bind({ objective: { kind: "at_least_k", threshold_k: 3 }, query_tokens: ["weekdays", "each", "week", "classes"] });
    expect(produce(classSchedule, threshold)).toHaveLength(4);
    expect(produce(classSchedule, bind({}, "How many fitness classes do I attend a week?"))).toEqual([]);
    expect(produce(classSchedule, bind({ objective: { kind: "open_qa" } }, weeklyQuestion))).toEqual([]);
    const otherSorts = [
      { kind: "entity" }, { kind: "event_instance" }, { kind: "holder_item_class", holders: ["Alice", "Beth"] },
      { kind: "recurrence_slot", projection: "activity_slot" }
    ] satisfies NonNullable<TaskContract["identity_sort"]>[];
    for (const identity_sort of otherSorts) {
      const bound = bind({ identity_sort }, weeklyQuestion);
      expect(bound.contract.identity_sort).toEqual(identity_sort);
      expect(produce(classSchedule, bound)).toEqual([]);
    }
  });

  it("pins four distinct recurrences in UTF-8 and reduces repeated mentions by typed weekday", () => {
    const headline = "User: Café — I have a yoga class on Wednesdays.";
    const first = { ...makeExp("yoga", headline), start_byte: 13, end_byte: 13 + Buffer.byteLength(headline) };
    const second = makeExp("other-classes",
      "User: I attend Zumba classes on Tuesdays and Thursdays at 6:30 pm, and a weightlifting class on Saturdays at 10 am. I take yoga class on Wednesdays.");
    const observations = produce([first, second, first]);
    expect(observations.map(({ bindings }) => bindings)).toEqual(
      ["3", "2", "4", "6", "3"].map((weekday) => ({ weekday, recurrence_slot: "weekly" })));
    expect(observations[0]).toMatchObject({
      canonical_key: "wednesday", support_role: "direct", subject_match: "true", category_match: "true",
      mention_span: { abs_start: 52, abs_end: 62, text: "Wednesdays" },
      supporting_spans: [{ abs_start: 19, abs_end: 63, text: "Café — I have a yoga class on Wednesdays." }]
    });
    for (const observation of observations) {
      const exposure = [first, second].find(({ root_id }) => root_id === observation.root_id)!;
      for (const span of [observation.mention_span, ...observation.supporting_spans]) {
        expect(span.text).toBe(Buffer.from(exposure.text).subarray(
          span.abs_start - exposure.start_byte, span.abs_end - exposure.start_byte).toString("utf8"));
      }
    }
    const reduction = reduceTaskEvidence({ contract, exposures: [first, second], observations });
    expect(reduction).toMatchObject({
      semantic_status: "partial_with_bounds", scope_status: "open", observed_count_bounds: { min: 4, max: 4 },
      evidence_synthesis: { identity_quotient: { sort: "recurrence_slot", observed_count_range: [4, 4],
        witnessed: ["2", "3", "4", "6"].map((key) => expect.objectContaining({ key })) } }
    });
  });

  it.each([
    "Assistant: I attend yoga classes on Fridays.\nI attend yoga classes on Mondays, too.",
    "User: I attend yoga classes at 6:30 pm or 10 am, 4 days a week.",
    "User: I attended yoga class last Monday.",
    "User: I attended my weekly yoga class on Tuesday, May 5.",
    "User: I moved my weekly yoga class to next Wednesday.",
    "User: My weekly yoga class was this Thursday.",
    "User: My sister attends yoga classes on Fridays.",
    "User: You could try Pilates classes on Mondays.",
    "User: I organize my receipts on Wednesdays. I attend yoga class.",
    "User: I don't attend yoga classes on Fridays.",
    "User: Do I attend yoga classes on Fridays?"
  ])("does not produce an operand from %j", (text) => {
    expect(produce([makeExp("negative", text)])).toEqual([]);
  });

  it.each([
    "My cousin attends yoga on Fridays.",
    "My landlord teaches yoga on Fridays.",
    "I do not attend yoga on Mondays.",
    "I haven’t attended yoga on Mondays.",
    "I cancelled my weekly yoga class on Tuesday.",
    "I cancelled my weekly yoga class on Tuesday, 5 May 2026.",
    "I attended my weekly yoga class on Tuesday, 5 May 2026.",
    "Assistant: OK.\rUser: I attended my weekly yoga class on Tuesday, Jan. 5.",
    "User: I attended my weekly yoga class on Tuesday, SEPT. 5.",
    "User: I attended my weekly yoga class on Tuesday, Jan.\n5.",
    "I paused my weekly yoga class on Fridays.",
    "I skipped my weekly yoga class on Mondays.",
    "User: Hi\rAssistant: I attend yoga classes on Mondays."
  ])("cannot certify a weekday threshold from %j", (text) => {
    const exposure = makeExp("unqualified", text);
    const threshold = { ...contract, query_tokens: ["yoga", "classes"],
      objective: { kind: "at_least_k", threshold_k: 1 } } satisfies TaskContract;
    const observations = produce([exposure], { ...task, contract: threshold });
    expect(observations).toEqual([]);
    expect(reduceTaskEvidence({ contract: threshold, exposures: [exposure], observations })).toMatchObject({
      semantic_status: "partial_with_bounds", scope_status: "open", observed_count_bounds: { min: 0 }
    });
  });

  it("keeps user and explicit subject clauses across role boundaries", () => {
    const exposure = makeExp("mixed", "Assistant: I suggest adding yoga classes on Tuesdays.\rUser: I take a class every Monday.\r\nAssistant: I take classes on Fridays.\nUser: I have a class every Sunday.");
    expect(produce([exposure]).map(({ canonical_key }) => canonical_key)).toEqual(["monday", "sunday"]);
    const named = { ...task, contract: { ...contract, target_subject: "Alice" } };
    expect(produce([
      makeExp("other", "User: Beth: I take classes on Thursdays."),
      makeExp("other-after-cr", "User: Hi\rUser: Beth: I take classes on Fridays."),
      makeExp("named", "Alice: I take classes on Wednesdays."),
      makeExp("explicit", "User: Alice takes classes on Sundays."),
      makeExp("object", "User: The message to Alice discusses classes on Mondays.")
    ], named).map(({ canonical_key }) => canonical_key)).toEqual(["wednesday", "sunday"]);
  });

  it("reuses a caller's byte-pinned occurrence and leaves other identity sorts alone", () => {
    const exposure = makeExp("caller", "User: I take classes on Mondays and Wednesdays.");
    const caller = admitObs(catWith(exposure, ["Mondays"]), "caller-monday", "Mondays");
    expect(produce([exposure], { ...task, observations: [caller] })
      .map(({ canonical_key }) => canonical_key)).toEqual(["wednesday"]);
    expect(produce([exposure], { ...task, contract: { ...contract, identity_sort: { kind: "entity" } } })).toEqual([]);
    expect(produce([exposure], { ...task, contract: {
      ...contract, identity_sort: { kind: "recurrence_slot", projection: "activity_slot" }
    } })).toEqual([]);
  });

  it("reuses a recoverable typed caller witness already quoting the weekday inside its sentence", () => {
    const exposure = makeExp("caller-sentence", "User: I take classes on Mondays and Wednesdays.");
    const caller = { ...admitObs(catWith(exposure, [exposure.text]), "caller-monday", exposure.text),
      canonical_key: "1", bindings: { weekday: "1" } };
    const context = { ...task, observations: [caller] };
    expect(produce([exposure], context, [caller]).map(({ canonical_key }) => canonical_key)).toEqual(["wednesday"]);
    expect(produce([exposure], context).map(({ canonical_key }) => canonical_key)).toEqual(["monday", "wednesday"]);
  });

  it("counts at most seven witnessed weekdays while leaving the corpus open", () => {
    const exposure = makeExp("weekly", "User: I attend class on Mondays, Tuesdays, Wednesdays, Thursdays, Fridays, Saturdays and Sundays. I attend class every Monday.");
    const observations = produce([exposure]);
    expect(observations).toHaveLength(8);
    expect(reduceTaskEvidence({ contract, exposures: [exposure], observations })).toMatchObject({
      observed_count_bounds: { min: 7, max: 7 }, scope_status: "open", semantic_status: "partial_with_bounds"
    });
  });
});
