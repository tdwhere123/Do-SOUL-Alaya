import { expect, it, vi } from "vitest";
import { CallerTaskEvidenceRequestSchema, SoulRecallPassageResponseSchema } from "@do-soul/alaya-protocol";
import { collectPublicQaEvidence, buildQaSourceRecallArgs } from "../../../runs/qa/qa-public-recall.js";
import { runQaTaskEvidence } from "../../../runs/qa/qa-task-evidence.js";
import { createQaTaskReader } from "../../../runs/qa/qa-task-reader.js";
import { callToolJson, withMcpClient } from "../../../../../core-daemon/src/__tests__/runtime/recall/public-issued-spans-mcp.test-support.js";
import { CLOCK, withIndexedSources } from "../../../../../core-daemon/src/__tests__/runtime/recall/source-semantic-index-acquisition.test-support.js";
import { linkFixtureSessionTurns } from "../../../../../core-daemon/src/__tests__/runtime/recall/task-evidence-session.test-support.js";

const question = "Which batch vouchers did Harbor Labs archive?";
const first = "Harbor Labs archived the initial batch voucher.";
const second = "Harbor Labs archived the copper batch voucher.";
const third = "Harbor Labs archived the silver batch voucher.";
const background = "Which batch vouchers did Harbor Labs archive? The office had a wide hallway and an old fire door.";
const contractReply = '{"status":"contract","contract":{"objective":{"kind":"enumerate"},"identity_sort":{"kind":"entity"}}}';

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

it.each(["acquires evidence", "finds no novel evidence", "declines the delta at the exit reserve"])(
  "runs one Reader call through a real Daemon MCP session when s1 %s", async (mode) => {
    const sources = sessionSources(mode === "finds no novel evidence" ? [first] : [first, second]);
    await withIndexedSources(sources, async (fixture) => {
      await linkFixtureSessionTurns(fixture.database, "qa-vouchers", sources.map(({ id }) => id));
      await withMcpClient(fixture, async (client) => {
        const recall = (args: Record<string, unknown>) => callToolJson(client, "soul.recall", args);
        const { passages: delivered } = collectPublicQaEvidence(await recall(buildQaSourceRecallArgs(question, 16, CLOCK)));
        expect(delivered.map(({ content }) => content)).toEqual([first]);
        const readerChat = vi.fn(async (_system: string, _prompt: string) => '{"final_answer":"the archived vouchers"}');
        const proposalChat = vi.fn(async (system: string, prompt: string) => {
          if (system.includes("newly exposed rows")) {
            expect(readerChat).not.toHaveBeenCalled();
            expect(prompt).toContain(second);
            const incumbent = prompt.split("Span table:\n")[1]!.split("\n").map((line) => JSON.parse(line))
              .filter(({ text }) => text === first);
            expect(incumbent.length).toBeGreaterThan(0);
            expect(incumbent.every(({ context_only }) => context_only === true)).toBe(true);
          }
          return emitObservations(prompt, new Map([[first, "initial batch voucher"], [second, "copper batch voucher"]]));
        });
        const reader = createQaTaskReader({ question, questionDate: CLOCK,
          navigation: { delivered, selectedWitnesses: delivered, backgroundPool: [] }, chat: readerChat, upgradeChat: readerChat,
          runOpenPointer: (args) => callToolJson(client, "soul.open_pointer", args) });
        const requests: ReturnType<typeof CallerTaskEvidenceRequestSchema.parse>[] = [];
        const receipts: NonNullable<ReturnType<typeof SoulRecallPassageResponseSchema.parse>["task_delivery_receipt"]>[] = [];
        const result = await runQaTaskEvidence({ question, questionDate: CLOCK, isoClock: CLOCK, delivered,
          chat: async () => contractReply, proposalChat, maxObservationSteps: 1, onStepSettled: reader.settle,
          budgetGuard: async (run) => mode === "declines the delta at the exit reserve" && requests.length === 1 ? "budget_exhausted" : run(),
          runRecall: async (args) => {
            requests.push(CallerTaskEvidenceRequestSchema.parse(args.task_evidence));
            const page = SoulRecallPassageResponseSchema.parse(await recall(args));
            receipts.push(page.task_delivery_receipt!);
            return page;
          }
        });
        const settled = await reader.finish();
        const acquired = mode === "acquires evidence";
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
          .toBe(acquired);
        expect(settled.reason).toBe("initial");
        expect(settled.answer.render.replayVerified).toBe(true);
        expect(settled.authorizedReplay.status).toBe("verified");
        if (acquired) {
          expect(requests[1]!.observation_proposals).toMatchObject([
            requests[0]!.observation_proposals![0]!, { observation_id: "obs-delta-1-1" }
          ]);
          expect(receipts[1]!.operand_pins).toEqual(expect.arrayContaining(receipts[0]!.operand_pins!));
          expect(receipts[1]!.recoverable_observation_ids).toEqual(["obs-1", "obs-delta-1-1"]);
          expect(receipts[1]!.evidence_synthesis?.identity_quotient?.witnessed.map(({ key }) => key))
            .toEqual(["copper-batch-voucher", "initial-batch-voucher"]);
          expect(settled.attached?.receipt).toEqual(receipts[1]);
        }
      });
    });
  }, 30_000
);

it.each([false, true])("binds the returned s2 answer and pin ledger to the licensed Reader request (upgrade=%s)", async (upgrade) => {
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
      const reader = createQaTaskReader({ question, questionDate: CLOCK,
        navigation: { delivered, selectedWitnesses: delivered, backgroundPool: [] }, chat: read, upgradeChat: read,
        runOpenPointer: (args) => callToolJson(client, "soul.open_pointer", args) });
      const stages: Awaited<ReturnType<typeof reader.finish>>[] = [];
      const requests: number[] = [];
      const result = await runQaTaskEvidence({ question, questionDate: CLOCK, isoClock: CLOCK, delivered,
        chat: async () => contractReply, proposalChat: async (_system, prompt) =>
          emitObservations(prompt, new Map([[first, "initial batch voucher"], [third, "silver batch voucher"]])),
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
      if (upgrade) {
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
      }
    });
  });
}, 30_000);
