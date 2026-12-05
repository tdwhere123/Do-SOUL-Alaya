import { expect, it, vi } from "vitest";
import { computeExposureSlicePin } from "@do-soul/alaya-core";
import { CallerTaskEvidenceRequestSchema, SoulOpenPointerResponseSchema, SoulRecallPassageResponseSchema } from "@do-soul/alaya-protocol";
import { openCompletionCache, requireQaModelPricing } from "../../../cli/manifest-qa/cache.js";
import { cachedChat } from "../../../cli/manifest-qa/provider-chat.js";
import { buildSummary } from "../../../cli/manifest-qa/summary.js";
import { readBenchMcpToolOutput } from "../../../harness/daemon/runtime/daemon-mcp-support.js";
import { optionalQaStep, QaHostTaskState } from "../../../runs/qa/qa-host-task-state.js";
import { collectPublicQaEvidence, buildQaSourceRecallArgs } from "../../../runs/qa/qa-public-recall.js";
import { runQaTaskEvidence } from "../../../runs/qa/qa-task-evidence.js";
import { measureQaTaskPassageNovelty } from "../../../runs/qa/qa-task-passage-novelty.js";
import { createQaTaskReader } from "../../../runs/qa/qa-task-reader.js";
import { prepareQaTaskReaderContext } from "../../../runs/qa/qa-task-evidence-render.js";
import { callToolJson, withMcpClient } from "../../../../../core-daemon/src/__tests__/runtime/recall/public-issued-spans-mcp.test-support.js";
import { CLOCK, withIndexedSources } from "../../../../../core-daemon/src/__tests__/runtime/recall/source-semantic-index-acquisition.test-support.js";
import { linkFixtureSessionTurns } from "../../../../../core-daemon/src/__tests__/runtime/recall/task-evidence-session.test-support.js";

const question = "Which batch vouchers did Harbor Labs archive?";
const first = "Harbor Labs archived the initial batch voucher.";
const second = "Harbor Labs archived the copper batch voucher.";
const third = "Harbor Labs archived the silver batch voucher.";
const background = "Which batch vouchers did Harbor Labs archive? The office had a wide hallway and an old fire door.";
const contractReply = '{"status":"contract","contract":{"objective":{"kind":"enumerate"},"identity_sort":{"kind":"entity"}}}';
const fixtureProvider = { url: "https://api.openai.com/v1", model: "gpt-4o-mini", apiKey: "fixture-key" };

function emitObservations(prompt: string, facts: ReadonlyMap<string, string>) {
  const table = prompt.split("Span table:\n")[1]!;
  const rows = table.split("\n").map((line): { row: string; text: string; context_only?: boolean } => JSON.parse(line));
  return JSON.stringify({ observations: [...facts].flatMap(([text, canonical_key]) => {
    const row = rows.find((witness) => witness.text === text && witness.context_only !== true);
    return row === undefined ? [] : [{ mention_row: row.row, canonical_key, bindings: { entity: canonical_key }, subject_match: "true",
      category_match: "true", realization_state: "realized_historical" }];
  }) });
}

function sessionSources(turns: readonly string[]) {
  return turns.map((text, index) => ({
    id: `host-session:qa-vouchers:r${index}`, text,
    eventTime: index === 0 ? "2026-09-10T10:00:00Z" : "2026-09-14T10:00:00Z",
    vector: [1, 0, 0], ...(index === 0 ? {} : { indexed: false as const })
  }));
}

it.each([
  ["John", "When did John go to a convention with his colleagues?",
    "My colleagues and I went to a convention together last month.", "2023-04-18", "2023-03-01", "2023-03-31"],
  ["Joanna", "When did Joanna finish up the writing for her book?",
    "I finished up my writing for my book last week.", "2022-10-06", "2022-09-26", "2022-10-02"]
])("licenses the event interval in the reader after SQLite/MCP qualification for %s", async (name, question, clause, at, start, end) => {
  const text = `User: ${name}: ${clause}`;
  await withIndexedSources([{ id: "dated-event", text, eventTime: `${at}T12:00:00Z`, vector: [1, 0, 0] }], async (fixture) => {
    await withMcpClient(fixture, async (client) => {
      const recall = (args: Record<string, unknown>) => callToolJson(client, "soul.recall", args);
      const { passages: delivered } = collectPublicQaEvidence(await recall(buildQaSourceRecallArgs(question, 16, CLOCK)));
      const result = await runQaTaskEvidence({ question, questionDate: CLOCK, isoClock: CLOCK, delivered, runRecall: recall,
        chat: async () => JSON.stringify({ status: "contract", contract: {
          objective: { kind: "enumerate" }, target_subject: name, subject_requirement: "attributed_match"
        } }),
        proposalChat: async (_system, prompt) => {
          const rows = prompt.split("Span table:\n")[1]!.split("\n").map((line) => JSON.parse(line));
          const row = rows.find((row) => row.text === text) ?? rows.find((row) => row.text === clause);
          expect(row).toBeDefined();
          return JSON.stringify({ observations: [{ mention_row: row.row, subject_match: "true", category_match: "unknown",
            realization_state: "realized_historical" }] });
        }
      });
      expect(result.outcome.status).toBe("attached");
      const { contract, receipt, passages } = result.attached!;
      expect(contract.objective.kind).toBe("open_qa");
      expect(receipt.evidence_synthesis?.confirmed_components).toMatchObject([{
        resolved_interval: { start_iso: `${start}T00:00:00.000Z`, end_iso: `${end}T23:59:59.999Z` }
      }]);
      expect(prepareQaTaskReaderContext(contract, receipt, passages, []).verifiedReductionBlock).toContain('"verified_event_time"');
      expect(prepareQaTaskReaderContext(contract, receipt, [], []).withheldReason).toBe("operand_pins_missing_from_reader_context");
    });
  });
}, 30_000);

it("carries witnessed currency terms across real MCP and withholds an exact open-corpus total", async () => {
  const facts = [
    ["I helped raise $2,000 at the library drive.", "library drive", 2000, "money"],
    ["I raised $500 for the food bank.", "food bank", 500, "dollars"],
    ["I raised $250 for the animal shelter.", "animal shelter", 250, "USD"],
    ["I helped raise over $1,000 for the museum.", "museum", 1000, "USD"],
    ["I raised $2,100 at the library drive recap.", "library drive recap", 2100, "USD"]
  ] as const;
  await withIndexedSources(facts.map(([text, key]) => ({ id: key, text, vector: [1, 0, 0] })), async (fixture) => {
    await withMcpClient(fixture, async (client) => {
      const question = "How much money did I raise?";
      const recall = (args: Record<string, unknown>) => callToolJson(client, "soul.recall", args);
      const { passages: delivered } = collectPublicQaEvidence(await recall(buildQaSourceRecallArgs(question, 16, CLOCK)));
      const result = await runQaTaskEvidence({ question, questionDate: CLOCK, isoClock: CLOCK, delivered, runRecall: recall,
        chat: async () => '{"status":"contract","contract":{"objective":{"kind":"open_qa"}}}',
        proposalChat: async (_system, prompt) => {
          const rows = prompt.split("Span table:\n")[1]!.split("\n").map((line) => JSON.parse(line));
          return JSON.stringify({ observations: facts.map(([text, canonical_key, value, unit], index) => {
            const row = rows.find((row) => row.text === text);
            expect(row).toBeDefined();
            return { mention_row: row.row, canonical_key, subject_match: "true", category_match: "true",
              realization_state: "realized_historical", ...(index === 0 || index === 4 ? { bindings: { measure_id: "library drive" } } : {}),
              ...(index === 3 ? { state_value: "over $1,000", measure: { value, unit, quantity_kind: "extensive" } }
                : { state_value: { value, unit } }) };
          }) });
        }
      });
      expect(result.outcome.status).toBe("attached");
      const { contract, receipt, passages } = result.attached!;
      const sums = receipt.evidence_synthesis?.extensive_sums;
      expect(receipt.scope_status).toBe("open");
      expect(sums).toMatchObject([{ unit: "USD", certified_complete: false, total: null, lower_bound: 2750, upper_bound: 2850 }]);
      const terms = sums?.[0]?.terms.map(({ value }) => value).sort((a, b) => a - b);
      expect(terms).toHaveLength(3);
      expect(terms?.slice(0, 2)).toEqual([250, 500]);
      const block = prepareQaTaskReaderContext(contract, receipt, passages, []).verifiedReductionBlock;
      expect(passages.some(({ content }) => content.includes("over $1,000"))).toBe(true);
      expect(block).toContain("Same-unit terms:");
      expect(block).not.toContain("Certified total:");
      expect(block).not.toMatch(/"total":/u);
    });
  });
}, 30_000);

it("reports known delta admission separately from failed and indeterminate outcomes", () => {
  const empty = { api_calls: 0, unmetered_calls: 0, failed_attempts: 0, cache_hits: 0,
    prompt_tokens: 0, completion_tokens: 0, estimated_usd: 0 };
  const summary = buildSummary([], [
    { i5_delta_submitted: 56, i5_delta_admitted: 47 },
    { i5_delta_submitted: 5, i5_delta_admitted: null, task_evidence_outcome: { followup_stop_reason: "transport_error" } }
  ], empty, { status: "complete", plannedItems: [] });
  expect(summary.audit).toMatchObject({ i5_delta_admitted: null, i5_delta_submitted: 61, i5_delta_admitted_known: 47,
    i5_delta_submitted_known: 56, i5_delta_submitted_unknown: 5, i5_delta_failed_requests: 1 });
});

it("licenses two source-attested moves as one open state history over SQLite/MCP", async () => {
  const city = "User: Sam: I'm thinking about visiting my friend Rachel who recently moved to a new apartment in the city.";
  const suburbs = "User: Sam: Rachel actually just moved back to the suburbs again.";
  const moves = [[city, "a new apartment in the city"], [suburbs, "the suburbs again"]] as const;
  await withIndexedSources(moves.map(([text], i) =>
    ({ id: `move-${i}`, text, eventTime: `2023-0${i + 4}-18T12:00:00Z`, vector: [1, 0, 0] })), async (fixture) => {
    await withMcpClient(fixture, async (client) => {
      const question = "Where did Rachel move to?";
      const recall = (args: Record<string, unknown>) => callToolJson(client, "soul.recall", args);
      const { passages: delivered } = collectPublicQaEvidence(await recall(buildQaSourceRecallArgs(question, 16, CLOCK)));
      const result = await runQaTaskEvidence({ question, questionDate: CLOCK, isoClock: CLOCK, delivered, runRecall: recall,
        chat: async () => '{"status":"contract","contract":{"objective":{"kind":"latest"},"target_subject":"Rachel","subject_requirement":"attributed_match"}}',
        proposalChat: async (_system, prompt) => {
          const rows = prompt.split("Span table:\n")[1]!.split("\n").map((line) => JSON.parse(line));
          return JSON.stringify({ observations: moves.map(([text, state_value]) => ({
            mention_row: (rows.find((row) => row.text === text) ?? rows.find((row) => text.endsWith(row.text) && row.text.includes(state_value))).row,
            subject_match: "true", category_match: "unknown", realization_state: "realized_historical", state_value
          })) });
        }
      });
      expect(result.outcome.status).toBe("attached");
      const { receipt } = result.attached!;
      expect(receipt.scope_status).toBe("open");
      expect(receipt.evidence_synthesis?.ordered_state_revisions.map(({ state_value, qualification }) => [state_value, qualification]))
        .toEqual(moves.map(([, value]) => [value, "true"]));
      expect(receipt.evidence_synthesis?.intensive_state_resolutions).toMatchObject([{ status: "unique_observed", value: "the suburbs again" }]);
    });
  });
}, 30_000);

it.each(["acquires evidence", "finds no novel evidence", "declines the delta at the exit reserve", "withholds a proof after failed replay",
  "receives a public MCP error on the delta"])(
  "runs one Reader call through a real Daemon MCP session when s1 %s", async (mode) => {
    const sources = sessionSources(mode === "finds no novel evidence" ? [first] : [first, second]);
    await withIndexedSources(sources, async (fixture) => {
      await linkFixtureSessionTurns(fixture.database, "qa-vouchers", sources.map(({ id }) => id));
      await withMcpClient(fixture, async (client) => {
        const recall = (args: Record<string, unknown>) => callToolJson(client, "soul.recall", args);
        const { passages: delivered } = collectPublicQaEvidence(await recall(buildQaSourceRecallArgs(question, 16, CLOCK)));
        expect(delivered.map(({ content }) => content)).toEqual([first]);
        const replayFails = mode === "withholds a proof after failed replay";
        const deltaFails = mode === "receives a public MCP error on the delta";
        const openPointer = vi.fn(async (args: Record<string, unknown>) => {
          if (replayFails && openPointer.mock.calls.length === 1) throw new Error("transient open_pointer failure");
          return callToolJson(client, "soul.open_pointer", args);
        });
        const readerChat = vi.fn(async (_system: string, prompt: string) => {
          expect(openPointer).toHaveBeenCalled();
          return JSON.stringify({ final_answer: prompt.includes("Verified Core Evidence Reduction:")
            ? "the verified vouchers" : "the archived vouchers" });
        });
        const proposalChat = vi.fn(async (system: string, prompt: string) => {
          if (system.includes("newly exposed rows")) {
            expect(readerChat).not.toHaveBeenCalled();
            expect(prompt).toContain(second);
            const incumbent = prompt.split("Span table:\n")[1]!.split("\n").map((line) => JSON.parse(line))
              .filter(({ text }) => text === first);
            expect(incumbent.length).toBeGreaterThan(0);
            expect(incumbent.every(({ context_only }) => context_only === true)).toBe(true);
          }
          const reply = emitObservations(prompt, new Map([[first, "initial batch voucher"], [second, "copper batch voucher"]]));
          if (!deltaFails) return reply;
          return reply.replace('"mention_row"', '"effective_at_iso":"invalid","mention_row"');
        });
        const reader = createQaTaskReader({ question, questionDate: CLOCK,
          navigation: { delivered, selectedWitnesses: delivered, backgroundPool: [] }, chat: readerChat, upgradeChat: readerChat,
          runOpenPointer: openPointer });
        const requests: ReturnType<typeof CallerTaskEvidenceRequestSchema.parse>[] = [];
        const receipts: NonNullable<ReturnType<typeof SoulRecallPassageResponseSchema.parse>["task_delivery_receipt"]>[] = [];
        const result = await runQaTaskEvidence({ question, questionDate: CLOCK, isoClock: CLOCK, delivered,
          chat: async () => contractReply, proposalChat, maxObservationSteps: 1, onStepSettled: reader.settle,
          runOpenPointer: (args) => callToolJson(client, "soul.open_pointer", args),
          budgetGuard: async (run) => mode === "declines the delta at the exit reserve" && requests.length === 1 ? "budget_exhausted" : run(),
          runRecall: async (args) => {
            const request = CallerTaskEvidenceRequestSchema.parse(args.task_evidence);
            requests.push(request);
            if (deltaFails && requests.length === 2) {
              const error = await client.callTool({ name: "soul.recall",
                arguments: { ...args, task_evidence: { ...request, max_observation_steps: -1 } } });
              expect(error.isError).toBe(true);
              return readBenchMcpToolOutput("soul.recall", error);
            }
            const page = SoulRecallPassageResponseSchema.parse(await recall(args));
            receipts.push(page.task_delivery_receipt!);
            return page;
          }
        });
        const settled = await reader.finish();
        if (deltaFails) {
          expect(requests.map(({ max_observation_steps }) => max_observation_steps)).toEqual([1, 0]);
          expect(receipts).toHaveLength(1);
          expect(result.attached?.receipt).toEqual(receipts[0]);
          expect(settled.attached?.receipt).toEqual(receipts[0]);
          expect(result.outcome).toMatchObject({ status: "attached", followup_stop_reason: "transport_error",
            i5_delta_submitted: 1, i5_delta_admitted: null, optional_field_diagnostics_count: 2,
            optional_field_diagnostics_by_reason: { invalid_effective_at: 2 } });
          return;
        }
        const acquired = mode === "acquires evidence" || replayFails;
        expect(result.outcome, JSON.stringify(receipts.map((receipt) => ({
          roots: receipt.selected_roots, pins: receipt.recoverable_observation_ids, rejected: receipt.rejected_observation_proposals,
          open: receipt.resource_vector.open_actions_taken, synthesis: receipt.evidence_synthesis?.confirmed_canonical_keys
        })))).toMatchObject({ status: "attached", i5_delta_rounds: Number(acquired),
          i5_delta_submitted: Number(acquired), i5_delta_admitted: Number(acquired) });
        expect(proposalChat).toHaveBeenCalledTimes(acquired ? 2 : 1);
        expect(requests.map(({ max_observation_steps }) => max_observation_steps)).toEqual(acquired ? [1, 0] : [1]);
        expect(receipts.map(({ resource_vector }) => resource_vector.provider_calls)).toEqual(acquired ? [0, 0] : [0]);
        expect(readerChat).toHaveBeenCalledTimes(1);
        expect(readerChat.mock.calls[0]![1].includes("Verified Core Evidence Reduction:"),
          JSON.stringify({ withheld: settled.withheldReason, quotient: settled.attached?.receipt.evidence_synthesis?.identity_quotient }))
          .toBe(acquired && !replayFails);
        expect(settled.reason).toBe("initial");
        expect(settled.answer.render.replayVerified).toBe(true);
        expect(settled.authorizedReplay.status).toBe("verified");
        if (acquired) {
          expect(requests[1]!.observation_proposals).toMatchObject([
            requests[0]!.observation_proposals![0]!, { observation_id: "obs-delta-1-1" }
          ]);
          expect(receipts[1]!.operand_pins).toEqual(expect.arrayContaining([...(receipts[0]!.operand_pins ?? [])]));
          expect(receipts[1]!.recoverable_observation_ids).toEqual(["obs-1", "obs-delta-1-1"]);
          expect(receipts[1]!.evidence_synthesis?.identity_quotient?.witnessed.map(({ key }) => key))
            .toEqual(["copper-batch-voucher", "initial-batch-voucher"]);
          expect(settled.attached?.receipt).toEqual(receipts[1]);
        }
        if (replayFails) {
          expect(settled.withheldReason).toBe("authorized_source_replay_failed");
          expect(settled.withheldProofReplay).toMatchObject({ status: "failed", failures: [
            expect.objectContaining({ reason: "transient open_pointer failure" })
          ] });
          expect(settled.proofDigest).toBeUndefined();
          expect(settled.answer.modelAnswer).toBe("the archived vouchers");
          expect(settled.contextExposure).toHaveLength(settled.answer.render.exposures.length);
          await reader.settle(result.attached);
          const duplicate = await reader.finish();
          expect(duplicate.reason).toBe("incumbent_preserved");
          expect(duplicate.answer).toBe(settled.answer);
          expect(duplicate.contextExposure).toBe(settled.contextExposure);
          expect(readerChat).toHaveBeenCalledTimes(1);
        }
      });
    });
  }, 30_000
);

it.each(["background only", "proof upgrade", 409, 425] as const)("binds the s2 answer and pin ledger with %s", async (mode) => {
  const upgrade = mode !== "background only";
  // Constrain the first page to the incumbent pin. The next page has room
  // for both the incumbent operand and the adjacent turn.
  const sources = sessionSources([first, upgrade ? third : background]);
  await withIndexedSources(sources, async (fixture) => {
    await linkFixtureSessionTurns(fixture.database, "qa-vouchers", sources.map(({ id }) => id));
    await withMcpClient(fixture, async (client) => {
      const recall = (args: Record<string, unknown>) => callToolJson(client, "soul.recall", args);
      const { passages: delivered } = collectPublicQaEvidence(await recall(buildQaSourceRecallArgs(question, 1, CLOCK)));
      const read = vi.fn(async (_system: string, prompt: string) =>
        JSON.stringify({ final_answer: prompt.includes("Verified Core Evidence Reduction:") ? "initial and silver" : "initial" }));
      const upgradeRead = vi.fn(async (system: string, prompt: string) => {
        expect(prompt).toContain("Verified Core Evidence Reduction:");
        if (typeof mode === "number") {
          const cache = openCompletionCache(undefined);
          const host = new QaHostTaskState();
          const fetch = vi.spyOn(globalThis, "fetch").mockImplementation(async () => Response.json({}, { status: mode }));
          try {
            const price = requireQaModelPricing(fixtureProvider.url, fixtureProvider.model);
            return await cachedChat(fixtureProvider, price, cache, 1, 450, true)(host, "reader", true)(system, prompt);
          } finally {
            const attempts = fetch.mock.calls.length;
            fetch.mockRestore();
            cache.close();
            expect(attempts).toBe(4);
            expect(cache.stats.failed_attempts).toBe(4);
            const ledger = host.provider.phases.reader!;
            expect(ledger).toMatchObject({ coldApiCalls: 4, failedAttempts: 4, settledUsd: ledger.reservedUsd });
            expect(ledger.settledUsd).toBeGreaterThan(0);
            expect(cache.stats.estimated_usd).toBe(ledger.settledUsd);
          }
        }
        return read(system, prompt);
      });
      const reader = createQaTaskReader({ question, questionDate: CLOCK,
        navigation: { delivered, selectedWitnesses: delivered, backgroundPool: [] }, chat: read, upgradeChat: upgradeRead,
        runOpenPointer: (args) => callToolJson(client, "soul.open_pointer", args) });
      const stages: Awaited<ReturnType<typeof reader.finish>>[] = [];
      const requests: number[] = [];
      const result = await runQaTaskEvidence({ question, questionDate: CLOCK, isoClock: CLOCK, delivered,
        chat: async () => contractReply, proposalChat: async (_system, prompt) =>
          emitObservations(prompt, new Map([[first, "initial batch voucher"], [third, "silver batch voucher"]])),
        runOpenPointer: (args) => callToolJson(client, "soul.open_pointer", args),
        maxObservationSteps: 2, runRecall: (args) => {
          requests.push(CallerTaskEvidenceRequestSchema.parse(args.task_evidence).max_observation_steps!);
          return recall({ ...args, max_results: requests.length === 1 ? 1 : 2 });
        },
        onStepSettled: async (attached) => {
          await reader.settle(attached);
          stages.push(await reader.finish());
        }
      });
      expect(stages).toHaveLength(2);
      expect(requests).toEqual(upgrade ? [1, 1, 0] : [1, 1]);
      expect(result.outcome).toMatchObject({ i5_delta_rounds: 1, i5_delta_submitted: Number(upgrade), i5_delta_admitted: Number(upgrade) });
      expect(stages[0]!.answer.modelAnswer).toBe("initial");
      const settled = await reader.finish();
      expect(result.attached?.passages.map(({ content }) => content),
        JSON.stringify({ outcome: result.outcome, stageOne: stages[0]!.attached?.passages.map(({ content }) => content) }))
        .toContain(sources[1]!.text);
      expect(settled.answer.render.replayVerified).toBe(true);
      expect(settled.authorizedReplay.status).toBe("verified");
      expect(upgradeRead).toHaveBeenCalledTimes(Number(upgrade));
      if (mode === "proof upgrade") {
        expect(read).toHaveBeenCalledTimes(2);
        expect(settled.reason).toBe("licensed_proof_upgrade");
        expect(settled.answer.modelAnswer).toBe("initial and silver");
        expect(settled.proofDigest).toBeTypeOf("string");
        expect(settled.attached?.receipt.recoverable_observation_ids).toContain("obs-delta-2-1");
      } else {
        expect(read).toHaveBeenCalledTimes(1);
        expect(settled.reason).toBe("incumbent_preserved");
        expect(settled.answer).toBe(stages[0]!.answer);
        expect(settled.contextExposure).toBe(stages[0]!.contextExposure);
        expect(settled.attached?.receipt).toBe(stages[0]!.attached?.receipt);
        expect(settled.answer.verifiedReductionBlock).toBeUndefined();
        expect(settled.authorizedReplay).toBe(stages[0]!.authorizedReplay);
        expect(settled.upgradeFailure).toBe(typeof mode === "number" ? "provider_error" : undefined);
      }
    });
  });
}, 30_000);

it.each([0, 1])("counts %i delta rounds when the exit reserve denies another provider attempt", async (allowAttempts) => {
  const sources = sessionSources([first, second]);
  await withIndexedSources(sources, async (fixture) => {
    await linkFixtureSessionTurns(fixture.database, "qa-vouchers", sources.map(({ id }) => id));
    await withMcpClient(fixture, async (client) => {
      const recall = (args: Record<string, unknown>) => callToolJson(client, "soul.recall", args);
      const { passages: delivered } = collectPublicQaEvidence(await recall(buildQaSourceRecallArgs(question, 1, CLOCK)));
      const cache = openCompletionCache(undefined);
      const host = new QaHostTaskState({
        remainingRunUsdCap: () => 1 - cache.stats.estimated_usd,
        estimateReaderExitReserveUsd: () => 0.0001,
        tryHoldExit: () => cache.stats.failed_attempts < allowAttempts ? "exit_and_action_available" : "exit_held",
        releaseExit: () => undefined
      });
      const price = requireQaModelPricing(fixtureProvider.url, fixtureProvider.model);
      const propose = cachedChat(fixtureProvider, price, cache, 1, 1600, true)(host, "task_proposal");
      const fetch = vi.spyOn(globalThis, "fetch").mockImplementation(async () => Response.json({}, { status: 503 }));
      try {
        const budgetChecks = vi.spyOn(host, "canAffordOptionalStep");
        const result = await runQaTaskEvidence({ question, questionDate: CLOCK, isoClock: CLOCK, delivered,
          chat: async () => contractReply, maxObservationSteps: 1, budgetGuard: optionalQaStep, runRecall: recall,
          runOpenPointer: (args) => callToolJson(client, "soul.open_pointer", args),
          proposalChat: (system, prompt, options) => system.includes("newly exposed rows")
            ? propose(system, prompt, options) : Promise.resolve(emitObservations(prompt, new Map([[first, "initial batch voucher"]])))
        });
        expect(result.outcome).toMatchObject({ status: "attached", followup_stop_reason: "budget_exhausted",
          i5_delta_rounds: allowAttempts, i5_delta_submitted: 0, i5_delta_admitted: 0 });
        expect(result.attached?.receipt.recoverable_observation_ids).toEqual(["obs-1"]);
        expect(fetch).toHaveBeenCalledTimes(allowAttempts);
        expect(budgetChecks).toHaveBeenCalledTimes(allowAttempts + 1);
        expect(host.provider.totals).toMatchObject({ coldApiCalls: allowAttempts, failedAttempts: allowAttempts });
        expect(cache.stats.estimated_usd).toBe(host.provider.totals.settledUsd);
      } finally {
        fetch.mockRestore();
        host.releaseExit();
        cache.close();
      }
    });
  });
}, 30_000);

it("spends one task-level delta pass across two acquiring steps with different new evidence", async () => {
  const sources = sessionSources([first, background, third]);
  await withIndexedSources(sources, async (fixture) => {
    const turns = await linkFixtureSessionTurns(fixture.database, "qa-vouchers", sources.map(({ id }) => id));
    await withMcpClient(fixture, async (client) => {
      const recall = async (args: Record<string, unknown>) =>
        SoulRecallPassageResponseSchema.parse(await callToolJson(client, "soul.recall", args));
      const open = (args: Record<string, unknown>) => callToolJson(client, "soul.open_pointer", args);
      const { passages: delivered } = collectPublicQaEvidence(await recall(buildQaSourceRecallArgs(question, 1, CLOCK)));
      const target = { root_kind: "source_record", root_id: turns[2]!.record_id, source_version: turns[2]!.source_version,
        content_digest: turns[2]!.content_digest, evidence_object_id: null };
      const { content } = SoulOpenPointerResponseSchema.parse(await open({
        source_target: target, response_view: "full", include_issued_spans: true
      }));
      expect(content.content).toBe(third);
      const next = { source_target: target, fragments: [{ text: content.content, start_byte: content.span?.content_start,
        end_byte: content.span?.content_end, issued_spans: content.issued_spans }] };
      const propose = vi.fn(async (_system: string, prompt: string) => emitObservations(prompt, new Map([[first, "initial batch voucher"]])));
      const staged: string[][] = [];
      const result = await runQaTaskEvidence({ question, questionDate: CLOCK, isoClock: CLOCK, delivered,
        chat: async () => contractReply, proposalChat: propose, maxObservationSteps: 2,
        runOpenPointer: open,
        runRecall: async (args) => {
          const page = await recall({ ...args, max_results: 2 });
          // Deliver an independently opened, pinned next turn at the host port.
          return staged.length === 0 ? page : { ...page, items: [...page.items, next] };
        },
        onStepSettled: async ({ passages }) => { staged.push(passages.map(({ content }) => content)); }
      });
      expect(staged).toHaveLength(2);
      expect(staged[0]).toContain(background);
      expect(staged[0]).not.toContain(third);
      expect(staged[1]).toContain(third);
      expect(result.outcome).toMatchObject({ open_actions_taken: 2, i5_delta_rounds: 1 });
      expect(propose).toHaveBeenCalledTimes(2);
      expect(propose.mock.calls[1]![1]).toContain(background);
    });
  });
}, 30_000);

it.each([true, false])("skips a narrowed label-addressed slice without novel bytes (lookup succeeds=%s)", async (lookupSucceeds) => {
  const wide = "Harbor Labs archived two vouchers";
  const narrow = wide.slice(0, 12);
  expect(Buffer.byteLength(wide)).toBe(33);
  const sources = sessionSources([wide, second]);
  await withIndexedSources(sources, async (fixture) => {
    await linkFixtureSessionTurns(fixture.database, "qa-vouchers", sources.map(({ id }) => id));
    await withMcpClient(fixture, async (client) => {
      const recall = async (args: Record<string, unknown>) =>
        SoulRecallPassageResponseSchema.parse(await callToolJson(client, "soul.recall", args));
      const nav = await recall(buildQaSourceRecallArgs(question, 1, CLOCK));
      const original = nav.items.find((row) => row.kind === "source_passage")!;
      const opened = SoulOpenPointerResponseSchema.parse(await callToolJson(client, "soul.open_pointer", {
        delivery_id: nav.delivery_id, label: original.label, start_offset: 0, byte_budget: 12, response_view: "full", include_issued_spans: true
      }));
      const { target, content } = opened;
      expect(target?.kind).toBe("source_evidence");
      if (target?.kind !== "source_evidence") return;
      expect(content.content).toBe(narrow);
      const makeFragment = (text: string, end_byte: number, inspected?: string) => {
        const pin = computeExposureSlicePin({ ...target, start_byte: 0, end_byte });
        const row = (body: string, kind: "exposure" | "clause", index: number) =>
          ({ span_id: `sp_${pin}_S${index}`, kind, text: body, abs_start: 0, abs_end: body.length, rel_start: 0, rel_end: body.length });
        return { text, start_byte: 0, end_byte, issued_spans: [row(text, "exposure", 1),
          ...(inspected === undefined ? [] : [row(inspected, "clause", 2)])] };
      };
      const labelRow = { label: original.label, fragments: [makeFragment(wide, 33, narrow)] };
      const { passages: delivered } = collectPublicQaEvidence({ delivery_id: nav.delivery_id, items: [labelRow] });
      expect(delivered[0]).toMatchObject({ pinned: true, label: original.label });
      expect(delivered[0]?.sourceVersion).toBeUndefined();
      const propose = vi.fn(async (_system: string, prompt: string) => {
        expect(prompt).toContain(narrow);
        return '{"observations":[]}';
      });
      const runOpenPointer = vi.fn(async (args: Record<string, unknown>) => {
        if (!lookupSucceeds) throw new Error("label lookup unavailable");
        return callToolJson(client, "soul.open_pointer", args);
      });
      const result = await runQaTaskEvidence({ question, questionDate: CLOCK, isoClock: CLOCK, delivered, runOpenPointer,
        chat: async () => contractReply, proposalChat: propose, maxObservationSteps: 1,
        runRecall: async (args) => {
          const task = await recall(args);
          const seed = task.items.find((row) => row.kind === "source_passage" && row.fragments.some(({ text }) => text === wide));
          if (seed?.kind !== "source_passage") throw new Error("expected source_passage seed");
          expect(seed.label).toBeDefined();
          return { ...task, items: [{ label: seed.label, fragments: [makeFragment(narrow, 12)] }] };
        }
      });
      expect(result.attached?.passages[0]).toMatchObject({ content: narrow, pinned: true });
      expect(result.outcome).toMatchObject({ open_actions_taken: 1, i5_delta_rounds: 0, i5_delta_submitted: 0 });
      expect(runOpenPointer).toHaveBeenCalled();
      expect(propose).toHaveBeenCalledTimes(1);
      const visible = result.attached!.passages;
      expect(measureQaTaskPassageNovelty(result.attached!.receipt.workspace_id, delivered, visible))
        .toMatchObject({ task_novel_passages_returned: 0 });
    });
  });
}, 30_000);
