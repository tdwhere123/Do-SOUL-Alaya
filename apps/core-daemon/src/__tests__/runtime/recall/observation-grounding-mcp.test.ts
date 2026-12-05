import { afterAll, afterEach, expect, it, vi } from "vitest";
import { capableRecallConsumerDeclaration } from "@do-soul/alaya-core";
import {
  SoulOpenPointerResponseSchema, SoulRecallPassageResponseSchema, type CallerObservationProposal, type GroundedObservation, type IssuedSpanEntry
} from "@do-soul/alaya-protocol";
import { callToolJson, withMcpClient } from "./public-issued-spans-mcp.test-support.js";
import { WS, withIndexedSources } from "./source-semantic-index-acquisition.test-support.js";

const isolation = await vi.hoisted(async () => {
  const { installProviderFreeBoundary } = await import("../../../../../../scripts/test-support/provider-free/provider-free-boundary.js");
  return installProviderFreeBoundary();
});
afterEach(() => {
  expect(isolation.violations).toEqual([]);
  vi.restoreAllMocks();
});
afterAll(() => isolation.restore());

const SOURCE_CLOCK = "2023-01-01T18:12:00.000Z";
const frames = {
  actor: "User: Mike: Sarah attended a dinner party yesterday.",
  otherCompanion: "User: John: I went to a convention with her colleagues last month.",
  separateCompanion: "User: John: I went to a convention with her colleagues. I later had dinner with my colleagues.",
  myCompanion: "User: John: I went to a convention with my colleagues last month.",
  hisCompanion: "User: John: I went to a convention with his colleagues last month.",
  embeddedQuestion: "User: Sam: I'm thinking about whether Rachel moved to Boston.",
  fiction: "User: Sam: I imagined a fictional Rachel who moved to Boston.",
  story: "User: Sam: I wrote a story about a make-believe Rachel who moved to Boston.",
  city: "User: Sam: I'm thinking about visiting my friend Rachel who recently moved to a new apartment in the city.",
  suburbs: "User: Sam: Rachel actually just moved back to the suburbs again.",
  datedMove: "User: Rachel: I moved to Boston on Monday.",
  library: "User: Sam: I raised $500 for the library.",
  personalVacation: "User: Sam: I raised $500 for the library director's personal vacation.",
  payment: "User: Sam: I paid $500 in total.",
  approximatePayment: "User: Sam: I paid $500, or so.",
  rate: "User: Sam: I paid $500 a night."
} as const;

it.each(["pinned", "legacy"] as const)("replays %s full rows with the actor, possessor, and state frame attested by SQLite/MCP", async (form) => {
  await withIndexedSources(Object.entries(frames).map(([id, text]) => ({
    id, text, eventTime: id === "suburbs" ? "2023-05-01T18:12:00.000Z" : SOURCE_CLOCK, vector: [1, 0, 0]
  })), async (fixture) => await withMcpClient(fixture, async (client) => {
    async function row(id: keyof typeof frames, clipped?: string, state_value?: string): Promise<GroundedObservation> {
      const { root_id, source_version, content_digest } = fixture.targets.find(({ source_id }) => source_id === id)!.target;
      const offset = clipped === undefined ? 0 : frames[id].indexOf(clipped);
      const { content } = SoulOpenPointerResponseSchema.parse(await callToolJson(client, "soul.open_pointer", {
        source_target: { root_kind: "source_record", root_id, source_version, content_digest },
        start_offset: form === "pinned" ? offset : 0, response_view: "full", include_issued_spans: true
      }));
      const exposed = content.issued_spans?.find(({ kind }) => kind === "exposure")!;
      expect(exposed.text).toEqual(form === "pinned" ? clipped ?? frames[id] : frames[id]);
      const mention_span = form === "pinned" ? exposed : {
        ...exposed, span_id: `legacy-${id}`, text: clipped ?? frames[id], rel_start: offset, abs_start: offset
      };
      return { observation_id: id, workspace_id: WS, root_id, source_version, content_digest, state_value,
        mention_span: { ...mention_span, workspace_id: WS, root_id, source_version, content_digest }, supporting_spans: [],
        verbatim_text: mention_span.text, observation_kind: "instance_mention", compatibility_keys: [],
        category_match: "unknown", subject_match: "true", realization_state: "realized_historical", temporal_reading: { kind: "undated" } };
    }
    async function submit(query: string, person: string, observations: GroundedObservation[], latest = false) {
      const result = SoulRecallPassageResponseSchema.parse(await callToolJson(client, "soul.recall", {
        ...capableRecallConsumerDeclaration(), query, response_view: "passage", include_issued_spans: true, max_results: 10,
        task_evidence: { mode: "select", max_observation_steps: 0, observations, contract: {
          objective: { kind: latest ? "latest" : "open_qa" }, subject_requirement: "attributed_match", target_subject: person
        } }
      })).task_delivery_receipt!;
      expect(result.within_wire_budget).toBe(true);
      return result.evidence_synthesis!;
    }

    const wrongActor = await submit("When did Mike attend a dinner party?", "Mike", [await row("actor", "attended a dinner party yesterday.")]);
    expect(wrongActor.confirmed_components).toEqual([]);
    const rightActor = await submit("When did Sarah attend a dinner party?", "Sarah",
      [await row("actor", form === "legacy" ? "attended a dinner party yesterday." : undefined)]);
    expect(rightActor.confirmed_components.flatMap(({ observation_ids }) => observation_ids)).toEqual(["actor"]);
    const companions = await submit("When did John go to a convention with his colleagues?", "John",
      [await row("otherCompanion"), await row("separateCompanion"), await row("myCompanion"), await row("hisCompanion")]);
    expect(companions.confirmed_components.flatMap(({ observation_ids }) => observation_ids).sort())
      .toEqual(["hisCompanion", "myCompanion"]);

    const question = "Where did Rachel move to?";
    const negatives = await submit(question, "Rachel", [
      await row("embeddedQuestion", "Rachel moved to Boston.", "Boston"), await row("fiction", undefined, "Boston"),
      await row("story", undefined, "Boston")
    ], true);
    expect(negatives.confirmed_components).toEqual([]);
    expect(negatives.intensive_state_resolutions.every(({ status }) => status !== "unique_observed")).toBe(true);

    const moves = await submit(question, "Rachel", [
      await row("city", undefined, "a new apartment in the city"), await row("suburbs", undefined, "the suburbs again")
    ], true);
    expect(moves.ordered_state_revisions.map(({ observation_id, qualification }) => [observation_id, qualification]))
      .toEqual([["city", "true"], ["suburbs", "true"]]);
    expect(moves.intensive_state_resolutions).toMatchObject([{ status: "unique_observed", value: "the suburbs again" }]);

    const datedMove = await submit("When did Rachel move to Boston?", "Rachel", [{
      ...await row("datedMove", undefined, "Boston"), category_match: "true", bindings: { holder: "Rachel", state_key: "move" }
    }]);
    expect(datedMove.confirmed_components.flatMap(({ observation_ids }) => observation_ids)).toEqual(["datedMove"]);

    async function amount(id: Parameters<typeof row>[0]): Promise<GroundedObservation> {
      return { ...await row(id), category_match: "true", measure: { kind: "extensive", unit: "USD", value: 500 } };
    }
    const funds = await submit("How much money did Sam raise for the library?", "Sam", [await amount("library"), await amount("personalVacation")]);
    expect(funds.confirmed_components.flatMap(({ observation_ids }) => observation_ids)).toEqual(["library"]);
    const payments = await submit("How much money did Sam pay?", "Sam", [
      await amount("payment"), await amount("approximatePayment"), await amount("rate")
    ]);
    expect(payments.confirmed_components.flatMap(({ observation_ids }) => observation_ids)).toEqual(["payment"]);
    expect(payments.extensive_sums).toMatchObject([{ unit: "USD", certified_complete: false, terms: [{ value: 500 }] }]);
  }));
}, 45_000);

const sources = [
  ["filler", "For sure.\nNo problem.\nAssistant\nDune\nDo you read Dune?\nI read a thermometer.\nUser: For sure.\nThe thermometer broke.\nI read a book called Dune."],
  ["dinner", "I attended a cooking class.\nI attended a wonderful dinner party: the winter banquet.\nI never did any of the following: attend a dinner party.\nI'm planning on attending the dinner party.\nI attended a dinner party before I painted the studio yesterday.\nI attended a dinner party long ago and painted the studio yesterday.\nI decided against attending the dinner party.\nI was supposed to attend the dinner party.\nI attended a cooking class instead of a dinner party."],
  ["degree", "I received a bachelor's degree in June 2021.\nI received a master's degree in June 2023."],
  ["calendar", "Café: I took the photo at the beach last month.\nI will participate in the marathon tomorrow.\nI painted the studio.\nI took a photo twenty to thirty days ago."],
  ["different-events", "I took a photo last month. I painted the studio."],
  ["measures", "2.\n3.\n4.\n5.\nThe course takes 5 days.\nThe trip takes 3 days.\nThe fee was over $1,000.\nThe deposit was over $1,000.\nI paid 5 dollars.\nThe fee was between 900 and 1,000 dollars."]
] as const;

it("grounds caller categories, calendars, and measures after SQLite reopening for abbreviated, pinned-full, and legacy-full submissions", async () => {
  await withIndexedSources(sources.map(([id, text]) => ({ id, text, eventTime: SOURCE_CLOCK, vector: [1, 0, 0] })),
    async (fixture) => await withMcpClient(fixture, async (client) => {
      const recall = async (query: string, task_evidence?: unknown) => SoulRecallPassageResponseSchema.parse(await callToolJson(client, "soul.recall", {
        ...capableRecallConsumerDeclaration(), query, response_view: "passage", include_issued_spans: true, max_results: 10,
        ...(task_evidence === undefined ? {} : { task_evidence })
      }));
      const discovery = await recall("Dune dinner party degree photo marathon fee course trip");
      const find = (source: typeof sources[number][0], text: string) => {
        const target = fixture.targets.find(({ source_id }) => source_id === source)!.target;
        const item = discovery.items.find((row) => row.kind === "source_passage" &&
          row.fragments.some(({ text }) => text.includes(sources.find(([id]) => source === id)![1])));
        if (item?.kind !== "source_passage") throw new Error(`Missing passage for ${source}`);
        const span = item.fragments.flatMap(({ issued_spans }) => issued_spans ?? []).find((span) => span.text.trim() === text);
        if (span === undefined) throw new Error(`Missing issued span for ${text}`);
        const { root_id, source_version, content_digest } = target;
        return {
          proposal: { delivery_id: discovery.delivery_id, label: item.label, mention_span_id: span.span_id },
          entry: { ...span, workspace_id: WS, root_id, source_version, content_digest } satisfies IssuedSpanEntry
        };
      };
      const submit = async (
        mode: "abbreviated" | "full" | "legacy", query: string, rows: readonly {
          id: string; mention: ReturnType<typeof find>; support?: ReturnType<typeof find>;
          measure?: GroundedObservation["measure"]; key?: string; time?: ReturnType<typeof find>;
          state?: string; recordedAt?: string; goalIds?: readonly string[]
        }[],
        contract: Record<string, unknown> = {}
      ) => {
        const proposedStart = "2040-12-01T00:00:00.000Z";
        const proposedEnd = "2040-12-31T23:59:59.999Z";
        const entry = ({ entry }: ReturnType<typeof find>) =>
          mode === "legacy" ? { ...entry, span_id: `legacy-${entry.rel_start}-${entry.rel_end}` } : entry;
        const observations = rows.map(({ id, mention, support, measure, key, time, state, recordedAt, goalIds }) => {
          const common = {
            observation_id: id, category_match: "true", subject_match: "true", realization_state: "realized_current",
            ...(measure === undefined ? {} : { measure }), ...(key === undefined ? {} : { canonical_key: key }),
            ...(state === undefined ? {} : { state_value: state }), ...(goalIds === undefined ? {} : { goal_ids: goalIds })
          } as const;
          if (mode === "abbreviated") return {
            ...common, ...mention.proposal, ...(support === undefined ? {} : { supporting_span_ids: [support.entry.span_id] }),
            temporal_reading: time === undefined ? { kind: "undated" } : {
              kind: "interval", start_iso: proposedStart, end_iso: proposedEnd, time_span_id: time.entry.span_id
            }
          } satisfies CallerObservationProposal;
          const { workspace_id, root_id, source_version, content_digest, text } = mention.entry;
          return {
            ...common, workspace_id, root_id, source_version, content_digest, mention_span: entry(mention),
            supporting_spans: support === undefined ? [] : [entry(support)], verbatim_text: text,
            ...(recordedAt === undefined ? {} : { recorded_at: recordedAt }),
            observation_kind: "instance_mention", compatibility_keys: [],
            temporal_reading: time === undefined ? { kind: "undated" } : {
              kind: "interval", start_iso: proposedStart, end_iso: proposedEnd, time_span: entry(time)
            }
          } satisfies GroundedObservation;
        });
        const page = await recall(query, {
          mode: "select", max_observation_steps: 0, contract: { objective: { kind: "open_qa" }, ...contract },
          [mode === "abbreviated" ? "observation_proposals" : "observations"]: observations
        });
        expect(page.task_delivery_receipt).toBeDefined();
        return page.task_delivery_receipt!;
      };
      for (const form of ["abbreviated", "full", "legacy"] as const) {
        const item = await submit(form, "Which book did I read?", [
          ...["For sure.", "No problem.", "Assistant", "Do you read Dune?", "I read a thermometer.", "User: For sure.", "The thermometer broke."]
            .map((text, i) => ({ id: `filler-${i}`, mention: find("filler", text) })),
          { id: "book", mention: find("filler", "Dune"), key: "Dune" },
          { id: "invented-book", mention: find("filler", "Dune"), key: "Dune-Invented" }
        ]);
        expect(item.rejected_observation_proposals).toContainEqual({ observation_id: "invented-book", reason: "quote_mismatch" });
        expect(item.evidence_synthesis?.confirmed_components.map(({ observation_ids }) => observation_ids)).toEqual([["book"]]);
        expect(item.evidence_synthesis?.candidate_components.flatMap(({ observation_ids }) => observation_ids).sort())
          .toEqual(["filler-0", "filler-1", "filler-2", "filler-3", "filler-4", "filler-5", "filler-6"]);
        const premise = await submit(form, "Which book did I read?", [
          { id: "thermometer", mention: find("filler", "I read a thermometer."), goalIds: ["one"] },
          { id: "book-read", mention: find("filler", "I read a book called Dune."), goalIds: ["one"] }
        ], { premise_goals: [{ goal_id: "one", predicate: "read" }] });
        expect(premise.evidence_synthesis?.confirmed_components.map(({ observation_ids }) => observation_ids)).toEqual([["book-read"]]);
        expect(premise.evidence_synthesis?.candidate_components[0]?.observation_ids).toEqual(["thermometer"]);
        const dinner = await submit(form, "How many dinner parties did I attend?", [
          { id: "wrong-event", mention: find("dinner", "I attended a cooking class."),
            support: find("dinner", "I attended a wonderful dinner party: the winter banquet.") },
          { id: "linked-event", mention: find("dinner", "the winter banquet"),
            support: find("dinner", "I attended a wonderful dinner party: the winter banquet.") },
          { id: "decided-against", mention: find("dinner", "I decided against attending the dinner party.") },
          { id: "supposed", mention: find("dinner", "I was supposed to attend the dinner party.") },
          { id: "excluded", mention: find("dinner", "I attended a cooking class instead of a dinner party.") }
        ], { objective: { kind: "exact_count" } });
        expect(dinner.observed_count_bounds.min).toBe(1);
        expect(dinner.evidence_synthesis?.confirmed_components.map(({ observation_ids }) => observation_ids)).toEqual([["linked-event"]]);
        expect(dinner.evidence_synthesis?.candidate_components.flatMap(({ observation_ids }) => observation_ids).sort())
          .toEqual(["excluded", "wrong-event"]);
        expect(dinner.evidence_synthesis?.disqualified_mentions).toEqual(expect.arrayContaining([
          expect.objectContaining({ observation_id: "decided-against", reason: "realization_mismatch" }),
          expect.objectContaining({ observation_id: "supposed", reason: "realization_mismatch" })
        ]));

        const degree = await submit(form, "On what date did I receive my master's degree?", [
          { id: "wrong-degree", mention: find("degree", "I received a bachelor's degree in June 2021.") },
          { id: "right-degree", mention: find("degree", "I received a master's degree in June 2023.") }
        ]);
        expect(degree.evidence_synthesis?.confirmed_components[0]?.observation_ids).toEqual(["right-degree"]);
        expect(degree.evidence_synthesis?.candidate_components[0]?.observation_ids).toEqual(["wrong-degree"]);

        const modality = await submit(form, "How many dinner parties did I attend?", [
          { id: "negated", mention: find("dinner", "attend a dinner party") },
          { id: "planned", mention: find("dinner", "I'm planning on attending the dinner party.") }
        ], { objective: { kind: "exact_count" } });
        expect(modality.evidence_synthesis?.disqualified_mentions).toEqual(expect.arrayContaining([
          expect.objectContaining({ observation_id: "negated", reason: "category_mismatch" }),
          expect.objectContaining({ observation_id: "planned", reason: "realization_mismatch" })
        ]));
        const subordinate = await submit(form, "When did I attend a dinner party?", [{
          id: "dinner", mention: find("dinner", "I attended a dinner party before I painted the studio yesterday.")
        }]);
        expect(subordinate.evidence_synthesis?.confirmed_components[0]).toMatchObject({ resolved_interval: null });
        const coordinated = await submit(form, "When did I attend a dinner party?", [{
          id: "dinner-coordinated", mention: find("dinner", "I attended a dinner party long ago and painted the studio yesterday.")
        }]);
        expect(coordinated.evidence_synthesis?.confirmed_components[0]).toMatchObject({ resolved_interval: null });

        const photo = find("calendar", "Café: I took the photo at the beach last month.");
        const calendar = await submit(form, "When did I take the photo?", [{ id: "photo", mention: photo }]);
        expect(calendar.evidence_synthesis?.confirmed_components[0]).toMatchObject({
          recorded_at: SOURCE_CLOCK, resolved_interval: {
            start_iso: "2022-12-01T00:00:00.000Z", end_iso: "2022-12-31T23:59:59.999Z", verbatim_anchor: "last month"
          }
        });
        const forgedBounds = await submit(form, "When did I take the photo?", [{ id: "photo", mention: photo, time: photo }]);
        expect(forgedBounds.evidence_synthesis?.confirmed_components[0]?.resolved_interval)
          .toEqual(calendar.evidence_synthesis?.confirmed_components[0]?.resolved_interval);
        const rangeDate = await submit(form, "When did I take a photo?", [{
          id: "photo-range", mention: find("calendar", "I took a photo twenty to thirty days ago.")
        }]);
        expect(rangeDate.evidence_synthesis?.confirmed_components[0]).toMatchObject({ resolved_interval: null });
        const stolen = await submit(form, "When did I paint the studio?", [{
          id: "studio", mention: find("calendar", "I painted the studio."), time: photo
        }]);
        expect(stolen.evidence_synthesis?.confirmed_components[0]).toMatchObject({ resolved_interval: null });
        const broad = await submit(form, "When did I paint the studio?", [{
          id: "studio-broad", mention: find("different-events", "I took a photo last month. I painted the studio.")
        }]);
        expect(broad.evidence_synthesis?.confirmed_components[0]).toMatchObject({ resolved_interval: null });

        const marathon = find("calendar", "I will participate in the marathon tomorrow.");
        const scheduled = await submit(form, "When will I participate in the marathon?", [{ id: "future", mention: marathon }], {
          allowed_realization_states: ["planned_or_hypothetical"]
        });
        expect(scheduled.evidence_synthesis?.confirmed_components[0]).toMatchObject({
          support_role: "scheduled", resolved_interval: {
            start_iso: "2023-01-02T00:00:00.000Z", end_iso: "2023-01-02T23:59:59.999Z", verbatim_anchor: "tomorrow"
          }
        });
        const notRealized = await submit(form, "When will I participate in the marathon?", [{ id: "future", mention: marathon }]);
        expect(notRealized.evidence_synthesis?.disqualified_mentions).toMatchObject([{ observation_id: "future", reason: "realization_mismatch" }]);

        const measures = await submit(form, "course trip fee", [
          ...["2.", "3.", "4.", "5."].map((text, i) => ({ id: `marker-${i}`, mention: find("measures", text) })),
          { id: "course", mention: find("measures", "The course takes 5 days."), measure: { kind: "extensive", value: 5, unit: "days" } },
          { id: "trip", mention: find("measures", "The trip takes 3 days."), measure: { kind: "extensive", value: 3, unit: "days" } },
          { id: "floor", mention: find("measures", "The fee was over $1,000."), measure: { kind: "intensive", value: 1000, unit: "$" } },
          { id: "floor-state", mention: find("measures", "The deposit was over $1,000."), state: "1,000" },
          { id: "wrong-unit", mention: find("measures", "I paid 5 dollars."), measure: { kind: "extensive", value: 5, unit: "days" } },
          { id: "range-upper", mention: find("measures", "The fee was between 900 and 1,000 dollars."),
            state: "1,000", measure: { kind: "intensive", value: 1000, unit: "dollars" } },
          { id: "invented", mention: find("measures", "The trip takes 3 days."), key: "fabricated" }
        ]);
        expect(measures.rejected_observation_proposals).toEqual(expect.arrayContaining([
          ...[0, 1, 2, 3].map((i) => ({ observation_id: `marker-${i}`, reason: "count_numeral_without_referent" })),
          { observation_id: "invented", reason: "quote_mismatch" }
        ]));
        const quantities = measures.evidence_synthesis?.confirmed_components;
        expect(quantities).toEqual(expect.arrayContaining([
          expect.objectContaining({ observation_ids: ["course"], measure: expect.objectContaining({ value: 5, unit: "days" }) }),
          expect.objectContaining({ observation_ids: ["trip"], measure: expect.objectContaining({ value: 3, unit: "days" }) }),
          expect.objectContaining({ observation_ids: ["floor"], measure: null, numeric_value: null, representative_quote: "The fee was over $1,000." }),
          expect.objectContaining({ observation_ids: ["floor-state"], state_values: [], numeric_value: null }),
          expect.objectContaining({ observation_ids: ["wrong-unit"], measure: null, numeric_value: null }),
          expect.objectContaining({ observation_ids: ["range-upper"], state_values: [], measure: null, numeric_value: null })
        ]));
      }
      const photo = find("calendar", "Café: I took the photo at the beach last month.");
      const spoofed = await submit("legacy", "When did I take the photo?", [{
        id: "clock", mention: photo, recordedAt: "2040-01-01T00:00:00.000Z"
      }]);
      expect(spoofed.rejected_observation_proposals).toMatchObject([{ observation_id: "clock", reason: "exposure_metadata_mismatch" }]);
      const stale = await client.callTool({ name: "soul.recall", arguments: {
        ...capableRecallConsumerDeclaration(), query: "When did I take the photo?", response_view: "passage",
        task_evidence: { contract: { objective: { kind: "open_qa" } }, observation_proposals: [{
          ...photo.proposal, mention_span_id: "sp_0000000000000000_S1", observation_id: "stale"
        }] }
      } });
      expect(stale.structuredContent).toMatchObject({ ok: false, error: { code: "VALIDATION" } });
    }));
}, 30_000);
