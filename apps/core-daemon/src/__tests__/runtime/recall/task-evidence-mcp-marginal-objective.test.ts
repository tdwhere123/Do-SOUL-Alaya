import { capableRecallConsumerDeclaration, fieldContractSha256 } from "@do-soul/alaya-core";
import { CallerTaskEvidenceRequestSchema, SoulRecallPassageResponseSchema, type CallerTaskEvidenceRequest } from "@do-soul/alaya-protocol";
import { SqliteFieldSourceRecordRepo } from "@do-soul/alaya-storage";
import { describe, expect, it } from "vitest";
import { CLOCK, WS, withIndexedSources } from "./source-semantic-index-acquisition.test-support.js";
import {
  admitMeasureObservation, callSoulRecall, catalogForSubspans, exposureForTarget, makeContract, withMcpClient
} from "./task-evidence-mcp.test-support.js";
import { linkFixtureSessionTurns } from "./task-evidence-session.test-support.js";

const request = {
  ...capableRecallConsumerDeclaration(), scope_class: "project", result_kind_view: "source_only",
  response_view: "passage", include_issued_spans: true, source_observed_at: CLOCK
} as const;

describe("MCP marginal task evidence over SQLite and stdio", () => {
  it("infers weekly days for an untyped count and exposes four conditional operands with exact byte pins", async () => {
    const texts = [
      "User: Café — I started a yoga class on Wednesdays.",
      "User: I attend Zumba classes on Tuesdays and Thursdays at 6:30 pm, and a weightlifting class on Saturdays at 10 am.",
      "Assistant: I recommend yoga classes on Mondays.\nUser: My sister attends yoga classes on Fridays."
    ];
    const sources = texts.map((text, index) => ({ id: `weekday-${index}`, text, vector: [1, 0, 0] }));
    await withIndexedSources(sources, async (fixture) => {
      await withMcpClient(fixture.database, await fixture.openClient(), async (client, lastError) => {
        const task = CallerTaskEvidenceRequestSchema.parse({ mode: "select", max_observation_steps: 0, observation_proposals: [],
          contract: { objective: { kind: "exact_count" }, subject_requirement: "any" } });
        const args = { ...request, query: "How many days a week do I attend fitness classes?", max_results: 8 };
        const open = async (task_evidence: CallerTaskEvidenceRequest) =>
          SoulRecallPassageResponseSchema.parse(await callSoulRecall(client, { ...args, task_evidence }, lastError));
        const page = await open(task);
        const receipt = page.task_delivery_receipt!;
        expect(receipt).toMatchObject({
          within_wire_budget: true, scope_status: "open", semantic_status: "partial_with_bounds",
          observed_count_bounds: { min: 4 }, conditional_on_extraction: true,
          evidence_synthesis: { identity_quotient: { sort: "recurrence_slot", observed_count_range: [4, 4],
            witnessed: ["2", "3", "4", "6"].map((key) => expect.objectContaining({ key })) } }
        });
        const textByRoot = new Map(fixture.targets.map(({ target, source_id }) =>
          [target.root_id, Buffer.from(sources.find(({ id }) => id === source_id)!.text)]));
        expect(receipt.operand_pins).toHaveLength(4);
        const weekdayQuotes = receipt.operand_pins!.map(({ spans }) => {
          const quotes = spans.map(({ root_id, start_byte, end_byte }) =>
            textByRoot.get(root_id)!.subarray(start_byte, end_byte).toString("utf8"));
          expect(quotes).toHaveLength(2);
          expect(quotes[1]).toContain(quotes[0]);
          return quotes[0];
        });
        expect(weekdayQuotes.sort()).toEqual(["Saturdays", "Thursdays", "Tuesdays", "Wednesdays"]);
        const otherSort = await open({ ...task, contract: { ...task.contract, identity_sort: { kind: "entity" } } });
        expect(otherSort.task_delivery_receipt?.recoverable_observation_ids).toEqual([]);
      });
    });
  }, 30_000);

  it.each([false, true])("only admits a distinctive adjacent turn and retains both recall seeds (match=%s)", async (match) => {
    const turns = Array.from({ length: 10 }, (_, offset) => ({
      id: `host-session:studio:r${offset}`, vector: [1, 0, 0], eventTime: CLOCK,
      text: offset === 4 ? "User: What happened at the Marley dance studio?" :
        offset === 8 && match ? "User: Marley opened the dance studio at offset four." : `User: A grocery delivery arrived at turn ${offset}.`,
      ...(offset === 4 ? {} : { indexed: false as const })
    }));
    const otherSeed = { id: "studio-seed", vector: [1, 0, 0], text: "User: I have a note about rehearsals." };
    await withIndexedSources([...turns, otherSeed], async (fixture) => {
      await linkFixtureSessionTurns(fixture.database, "studio", turns.map(({ id }) => id));
      await withMcpClient(fixture.database, await fixture.openClient(), async (client, lastError) => {
        const query = "Marley dance studio";
        const recall = async (max_observation_steps: number) => SoulRecallPassageResponseSchema.parse(
          await callSoulRecall(client, { ...request, query, max_results: 12, task_evidence: {
            contract: { objective: { kind: "open_qa" } }, observation_proposals: [], max_observation_steps
          } }, lastError));
        const initial = (await recall(0)).task_delivery_receipt!;
        const discovered = await recall(1);
        const receipt = discovered.task_delivery_receipt!;
        expect(initial.selected_roots).toHaveLength(2);
        expect(receipt.selected_roots).toEqual(expect.arrayContaining([...initial.selected_roots]));
        expect(receipt.selected_roots).toHaveLength(match ? 3 : 2);
        expect(receipt.resource_vector.open_actions_taken).toBe(1);
        const texts = discovered.items.flatMap((item) => item.kind === "source_passage" ? item.fragments.map(({ text }) => text) : []);
        expect(texts.some((text) => text.includes("at offset four"))).toBe(match);
        expect(texts.every((text) => !text.includes("grocery delivery"))).toBe(true);
      });
    });
  }, 30_000);

  it("keeps a topical +4 turn from a saturated page and rejects a neighbor sharing only the speaker header", async () => {
    const turns = Array.from({ length: 9 }, (_, offset) => ({
      id: `host-session:jon:r${offset}`, vector: [1, 0, 0], eventTime: CLOCK,
      text: offset === 4 ? "User: Jon: I was thinking about the dance studio." :
        offset === 8 ? "User: Jon: I'm after Marley flooring, which is what dance studios usually use." :
          "User: Jon: Nice weather today!",
      ...(offset === 4 ? {} : { indexed: false as const })
    }));
    const seeds = Array.from({ length: 11 }, (_, index) => ({
      id: `studio-note-${index}`, vector: [1, 0, 0],
      text: index < 7 ? `User: Jon: This is my note ${index} about the dance studio and other studios.` : `User: Jon: This is my lunch note ${index}.`
    }));
    await withIndexedSources([...turns, ...seeds], async (fixture) => {
      await linkFixtureSessionTurns(fixture.database, "jon", turns.map(({ id }) => id));
      await withMcpClient(fixture.database, await fixture.openClient(), async (client, lastError) => {
        const query = "What does Jon think the ideal dance studio should look like?";
        const recall = async (max_observation_steps: number) => SoulRecallPassageResponseSchema.parse(
          await callSoulRecall(client, { ...request, query, max_results: 16, task_evidence: {
            contract: { objective: { kind: "open_qa" } }, observation_proposals: [], max_observation_steps
          } }, lastError));
        const initial = (await recall(0)).task_delivery_receipt!;
        expect(initial.selected_roots).toHaveLength(12);
        const discovered = await recall(1);
        const receipt = discovered.task_delivery_receipt!;
        expect(receipt.resource_vector.open_actions_taken).toBe(1);
        expect(receipt.selected_roots).toHaveLength(13);
        expect(receipt.selected_roots).toEqual(expect.arrayContaining([...initial.selected_roots]));
        const texts = discovered.items.flatMap((item) => item.kind === "source_passage" ? item.fragments.map(({ text }) => text) : []);
        expect(texts).toContain(turns[8]!.text);
        expect(texts).not.toContain("User: Jon: Nice weather today!");
      });
    });
  }, 30_000);

  it("rejects prehydrated evidence that would displace four decoded weekday operands on a one-slot page", async () => {
    const incumbent = { id: "weekly-schedule", vector: [1, 0, 0],
      text: "User: I attend yoga classes on Mondays, Tuesdays, Wednesdays and Thursdays." };
    const alternate = { id: "friday-schedule", vector: [1, 0, 0], indexed: false as const,
      text: "User: I attend yoga classes on Fridays." };
    await withIndexedSources([incumbent, alternate], async (fixture) => {
      await withMcpClient(fixture.database, await fixture.openClient(), async (client, lastError) => {
        const contract = makeContract({ objective: { kind: "exact_count" },
          identity_sort: { kind: "recurrence_slot", projection: "weekday" },
          declared_scope: { domain_id: "schedule", scope_kind: "open_corpus" } });
        const stored = new SqliteFieldSourceRecordRepo(fixture.database, fieldContractSha256).findCurrent(WS, alternate.id)!;
        const exposure = {
          workspace_id: WS, root_id: stored.record_id, source_version: stored.source_version, content_digest: stored.content_digest,
          start_byte: 0, end_byte: Buffer.byteLength(alternate.text), text: alternate.text
        };
        const friday = admitMeasureObservation({ catalog: catalogForSubspans(exposure, ["Fridays"]), observationId: "friday",
          subspan: "Fridays", taskRevision: contract.task_revision, canonicalKey: "friday", bindings: { weekday: "5", recurrence_slot: "weekly" } });
        const recall = async (observations: readonly typeof friday[]) => SoulRecallPassageResponseSchema.parse(
          await callSoulRecall(client, { ...request, query: "How many days a week do I attend yoga classes?", max_results: 1,
            task_evidence: { mode: "select", contract, observations, max_observation_steps: 1 } }, lastError)).task_delivery_receipt!;
        const before = await recall([]);
        expect(before.observed_count_bounds.min).toBe(4);
        const after = await recall([friday]);
        expect(after.dropped_or_stale_observation_ids).toContain("friday");
        expect(after.observed_count_bounds.min).toBe(4);
        expect(after.recoverable_observation_ids).toEqual(before.recoverable_observation_ids);
        expect(after.operand_pins).toEqual(before.operand_pins);
        expect(after.resource_vector.native_bytes_read).toBeGreaterThan(before.resource_vector.native_bytes_read);
      });
    });
  }, 30_000);

  it("retains both decoded operands through two adjacent steps on a two-slot page", async () => {
    const source = (session: string, offset: number, text: string) => ({
      id: `host-session:${session}:r${offset}`, vector: [1, 0, 0], text, eventTime: CLOCK,
      ...(offset === 0 ? {} : { indexed: false as const })
    });
    const sessions = ["amber", "birch"].map((name) => [
      source(name, 0, `User: My ${name} pottery class meets weekly.`),
      source(name, 1, "User: The grocery delivery arrived before noon."),
      source(name, 2, "User: The parcel was deposited at the entrance.")
    ]);
    await withIndexedSources(sessions.flat(), async (fixture) => {
      for (const [index, turns] of sessions.entries()) {
        await linkFixtureSessionTurns(fixture.database, index === 0 ? "amber" : "birch", turns.map(({ id }) => id));
      }
      await withMcpClient(fixture.database, await fixture.openClient(), async (client, lastError) => {
        const contract = makeContract({ objective: { kind: "exact_count" }, query_tokens: ["pottery", "class"],
          declared_scope: { domain_id: "pottery", scope_kind: "open_corpus" } });
        const observations = sessions.map(([seed], index) => {
          const name = index === 0 ? "amber" : "birch";
          const exposure = exposureForTarget(fixture.targets.find(({ source_id }) => source_id === seed!.id)!, seed!.text);
          return admitMeasureObservation({ catalog: catalogForSubspans(exposure, [name]), observationId: name,
            subspan: name, taskRevision: contract.task_revision, canonicalKey: name });
        });
        const recall = async (max_observation_steps: number) => SoulRecallPassageResponseSchema.parse(
          await callSoulRecall(client, { ...request, query: "pottery class", max_results: 2,
            task_evidence: { mode: "select", contract, observations, max_observation_steps } }, lastError)).task_delivery_receipt!;
        const initial = await recall(0);
        expect(initial.recoverable_observation_ids).toEqual(["amber", "birch"]);
        for (const step of [1, 2]) {
          const verified = await recall(step);
          expect(verified.resource_vector.open_actions_taken).toBe(step);
          expect(verified.recoverable_observation_ids).toEqual(initial.recoverable_observation_ids);
          expect(verified.operand_pins).toEqual(initial.operand_pins);
        }
      });
    });
  }, 30_000);

  it("keeps a weekday operand when the discovery width would trim its clause from the incumbent", async () => {
    const weeklyClause = "I attend yoga classes on Wednesdays.";
    const source = (offset: number, text: string) => ({
      id: `host-session:weekday-width:r${offset}`, vector: [1, 0, 0], text, eventTime: CLOCK,
      ...(offset === 0 ? {} : { indexed: false as const })
    });
    const sources = [
      source(0, `User: Where is the yoga studio? ${"The changing room has wooden benches. ".repeat(14)}${weeklyClause}`),
      source(1, "User: The yoga studio moved its shoe rack."),
      source(2, "User: The parking lot is on the left.")
    ];
    await withIndexedSources(sources, async (fixture) => {
      await linkFixtureSessionTurns(fixture.database, "weekday-width", sources.map(({ id }) => id));
      await withMcpClient(fixture.database, await fixture.openClient(), async (client, lastError) => {
        const task = CallerTaskEvidenceRequestSchema.parse({ mode: "select", max_source_bytes: 3_072, max_delivery_bytes: 16_384,
          observation_proposals: [], contract: { objective: { kind: "exact_count" },
            identity_sort: { kind: "recurrence_slot", projection: "weekday" } } });
        const recall = async (max_observation_steps: number, contract = task.contract) => SoulRecallPassageResponseSchema.parse(
          await callSoulRecall(client, { ...request, query: "How many weekdays do I take yoga classes?", max_results: 4,
            task_evidence: { ...task, contract, max_observation_steps } }, lastError));
        const incumbent = (await recall(0)).task_delivery_receipt!;
        const afterDiscovery = (await recall(1)).task_delivery_receipt!;
        expect(incumbent.observed_count_bounds.min).toBe(1);
        expect(incumbent.next_actions?.some(({ legal_action }) => legal_action.kind === "adjacent_turns")).toBe(true);
        expect(afterDiscovery.resource_vector.open_actions_taken).toBe(1);
        expect(afterDiscovery.recoverable_observation_ids).toEqual(incumbent.recoverable_observation_ids);
        expect(afterDiscovery.operand_pins).toEqual(incumbent.operand_pins);
        expect(afterDiscovery.selected_roots).toEqual(incumbent.selected_roots);
        const control = await recall(1, { ...task.contract, identity_sort: { kind: "entity" } });
        expect(control.task_delivery_receipt?.selected_roots).toHaveLength(2);
        const controlText = control.items.flatMap((item) =>
          item.kind === "source_passage" ? item.fragments.map(({ text }) => text) : []).join("\n");
        expect(controlText).toContain(sources[1]!.text);
        expect(controlText).not.toContain(weeklyClause);
      });
    });
  }, 30_000);
});
