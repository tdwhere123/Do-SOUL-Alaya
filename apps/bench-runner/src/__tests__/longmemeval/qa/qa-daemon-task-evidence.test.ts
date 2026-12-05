import { rmSync } from "node:fs";
import { join } from "node:path";
import { PassThrough } from "node:stream";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { runAlayaMcpStdioServer } from "@do-soul/alaya/mcp-server";
import {
  SoulOpenPointerResponseSchema, SoulRecallPassageResponseSchema, TaskDeliveryReceiptSchema,
  type CallerTaskContractInput, type TaskContract, type TaskDeliveryReceipt
} from "@do-soul/alaya-protocol";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { buildSummary } from "../../../cli/manifest-qa/summary.js";
import { callMcpTool } from "../../../harness/daemon/runtime/daemon-mcp-support.js";
import { buildQaAnswerContextReceipt, qaReductionPrefix } from "../../../runs/qa/qa-answer-context.js";
import { scoreQaQuestion } from "../../../runs/qa/qa-harness.js";
import { collectOpenedQaPassages, collectPublicQaEvidence, type QaDeliveredCandidate } from "../../../runs/qa/qa-public-recall.js";
import { prepareQaTaskReaderContext } from "../../../runs/qa/qa-task-evidence-render.js";
import { runQaTaskEvidence } from "../../../runs/qa/qa-task-evidence.js";
import { withSemanticChainDaemon } from "../../../runs/recall-measurement/contract.js";
import { ordinaryIndexedSnapshot, simulateIndexedQueryPreparation } from "../../runs/recall-measurement/ordinary-indexed-snapshot.test-support.js";
import { callToolJson, withMcpClient } from "../../../../../core-daemon/src/__tests__/runtime/recall/public-issued-spans-mcp.test-support.js";
import { CLOCK, withIndexedSources } from "../../../../../core-daemon/src/__tests__/runtime/recall/source-semantic-index-acquisition.test-support.js";
import { linkFixtureSessionTurns } from "../../../../../core-daemon/src/__tests__/runtime/recall/task-evidence-session.test-support.js";
import { verifyPinnedReplay } from "./qa-pinned-replay.test-support.js";

const isolation = await vi.hoisted(async () => {
  const { installProviderFreeBoundary } = await import("../../../../../../scripts/test-support/provider-free/provider-free-boundary.js");
  return installProviderFreeBoundary();
});
beforeAll(() => { simulateIndexedQueryPreparation(); });
afterAll(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  isolation.restore();
  expect(isolation.violations).toEqual([]);
});
const swimming = "I swim on Tuesdays and Thursdays.";
const pine = "I collected 7 shells at Pine beach.";
const cedar = "I collected 13 shells at Cedar beach.";
const baked = "I baked a lemon tart.";
const planned = "I plan to bake a plum pie.";
const port = "The Aster boat has a solar motor.";
const initial = "The greenhouse humidity was 40 percent that morning.";
const updated = "The greenhouse humidity went from 40% to 61.0% today.";
const handleTypo = "@jessica_pole_jewellery";
const sourceHandle = String.raw`@jessica\_poole\_jewellery`;
const jewellery = `Follow the jewellery shop at ${sourceHandle}.`;
const pump = "The pump is online at 61 rpm this morning.";
const shop = "Follow @example.shop for updates.";
const novel = "I just finished a 416-page novel.";
const documents = [swimming, pine, cedar, baked, planned, port, initial, updated, jewellery, pump, shop, novel];

type Contract = Pick<CallerTaskContractInput, "objective"> & Partial<CallerTaskContractInput>;
interface TaskCase {
  readonly question: string;
  readonly contract: Contract;
  readonly observations: readonly Readonly<{ text: string; fields: Record<string, unknown> }>[];
  readonly verify: (receipt: TaskDeliveryReceipt) => void;
}

function countOn(text: string, canonicalKey: string, fields: Record<string, unknown> = {}) {
  return { text, fields: { canonical_key: canonicalKey, ...fields } };
}

const tasks: readonly TaskCase[] = [
  {
    question: "On how many distinct weekdays do I swim?",
    contract: { objective: { kind: "exact_count" }, identity_sort: { kind: "recurrence_slot", projection: "weekday" } },
    observations: [
      countOn(swimming, "2", { bindings: { weekday: "2" } }),
      countOn(swimming, "4", { bindings: { weekday: "4" } })
    ],
    verify: (receipt) => {
      expect(receipt).toMatchObject({
        scope_status: "open", semantic_status: "partial_with_bounds",
        observed_count_bounds: { min: 2, max: 2 }, task_answer_bounds: { min: 2, max: "unbounded" },
        evidence_synthesis: { identity_quotient: { observed_count_range: [2, 2] } }
      });
    }
  },
  {
    question: "How many shells did I collect in total at Pine and Cedar beaches?",
    contract: { objective: { kind: "open_qa" } },
    observations: [
      countOn(pine, "Pine", { value_quote: "7", measure: { value: 7, unit: "shells", quantity_kind: "extensive" } }),
      countOn(cedar, "Cedar", { value_quote: "13", measure: { value: 13, unit: "shells", quantity_kind: "extensive" } })
    ],
    verify: ({ evidence_synthesis }) => {
      expect(evidence_synthesis).toMatchObject({
        extensive_sums: [{ unit: "shells", total: 20, certified_complete: false }], numeric_component_sum: 20
      });
    }
  },
  {
    question: "How many desserts did I actually bake?",
    contract: { objective: { kind: "exact_count" }, identity_sort: { kind: "entity" },
      allowed_realization_states: ["realized_current", "realized_historical"] },
    observations: [
      countOn(baked, "lemon tart", { realization_state: "realized_historical" }),
      countOn(planned, "plum pie", { realization_state: "planned_or_hypothetical" })
    ],
    verify: ({ evidence_synthesis }) => {
      expect(evidence_synthesis).toMatchObject({
        confirmed_component_count: 1,
        confirmed_components: [{ canonical_key: "lemon tart" }],
        disqualified_mentions: [{ canonical_key: "plum pie", reason: "realization_mismatch" }]
      });
    }
  },
  {
    question: "Which boat has both a solar motor and an icebreaker hull?",
    contract: { objective: { kind: "open_qa" }, premise_goals: [
      { goal_id: "motor", predicate: "has a solar motor", join_vars: ["boat"], output_vars: ["boat"] },
      { goal_id: "hull", predicate: "has an icebreaker hull", join_vars: ["boat"], output_vars: ["boat"] }
    ] },
    observations: [countOn(port, "Aster", { bindings: { boat: "Aster" }, goal_ids: ["motor"] })],
    verify: (receipt) => {
      expect(receipt.evidence_synthesis).toMatchObject({
        relational_join: { joined_bindings: [], partial_bindings: [expect.objectContaining({ bindings: { boat: "aster" } })] },
        abstention_guard: "grounded_evidence_present"
      });
      expect(receipt.unresolved_residuals).toContainEqual(expect.objectContaining({ kind: "missing_join_counterpart" }));
    }
  },
  {
    question: "What is the latest greenhouse humidity?",
    contract: { objective: { kind: "latest" } },
    observations: [
      countOn(initial, "humidity", { state_value: "40 percent", bindings: { state_key: "humidity" } }),
      countOn(updated, "humidity", {
        state_value: "61 percent", value_quote: "61.0%", bindings: { state_key: "humidity" },
        measure: { value: 61, unit: "%", quantity_kind: "intensive" }
      }),
      countOn(updated, "humidity", {
        state_value: "40%", value_quote: "61.0%", bindings: { state_key: "humidity" },
        measure: { value: 61, unit: "%", quantity_kind: "intensive" }
      })
    ],
    verify: ({ evidence_synthesis, rejected_observation_proposals }) => {
      expect(rejected_observation_proposals).toEqual([{ observation_id: "obs-3", reason: "quote_mismatch" }]);
      expect(evidence_synthesis).toMatchObject({
        latest_active_component: { state_values: ["61 percent"] },
        ordered_state_revisions: [
          { state_value: "40 percent", qualification: "true" }, { state_value: "61 percent", qualification: "true" }
        ],
        intensive_state_resolutions: [{ state_key: "humidity", status: "unique_observed", value: "61 percent", numeric_value: 61, unit: "%" }]
      });
    }
  }
];

type Recall = (args: Record<string, unknown>) => Promise<unknown>;

async function runTask(task: TaskCase, delivered: readonly QaDeliveredCandidate[], clock: string, recall: Recall, maxObservationSteps?: number) {
  let rawReceipt: unknown;
  const result = await runQaTaskEvidence({
    question: task.question, questionDate: clock, isoClock: clock, delivered, maxObservationSteps,
    chat: async (_system, user, options) => {
      if (options?.maxOutputTokens === 280) {
        for (const text of documents) expect(user).not.toContain(text);
        expect(user).toContain(task.question);
        return JSON.stringify({ status: "contract", contract: task.contract });
      }
      expect(options?.maxOutputTokens).toBe(1600);
      const rows = user.split("Span table:\n")[1]!.split("\n").map((line) => JSON.parse(line) as { row: string; text: string; context_only?: boolean });
      return JSON.stringify({ observations: task.observations.map(({ text, fields }) => {
        const span = rows.find((row) => row.text.endsWith(text) && row.context_only !== true);
        if (span === undefined && _system.includes("newly exposed rows")) return undefined;
        expect(span?.row).toMatch(/^S\d+$/u);
        return { mention_row: span!.row, subject_match: "true", category_match: "true",
          realization_state: "realized_current", ...fields };
      }).filter(Boolean) });
    },
    runRecall: async (args) => {
      const response = SoulRecallPassageResponseSchema.parse(await recall(args));
      rawReceipt = response.task_delivery_receipt;
      return response;
    }
  });
  expect(result.outcome, result.outcome.error).toMatchObject({ status: "attached", attempted: true });
  expect(result.attached?.receipt).toEqual(TaskDeliveryReceiptSchema.parse(rawReceipt));
  return { ...result.attached!, outcome: result.outcome };
}

async function openTaskWitnesses(client: Client, recall: Recall) {
  const response = SoulRecallPassageResponseSchema.parse(await recall({
    query: "swim shells baked boat humidity jewellery pump example shop novel", max_results: 16
  }));
  const legacy = response.items.find((item) => item.kind === "source_passage" &&
    item.fragments.some(({ text }) => text.endsWith(jewellery)));
  if (legacy?.kind !== "source_passage") throw new Error("Missing legacy handle passage");
  const disclosure = { ...response.shared_qualifiers?.source_disclosure, ...legacy.source_disclosure };
  expect(disclosure).toMatchObject({ source_binding: "checked_record", proof_use: { kind: "source_only" } });
  expect(disclosure.source_representation).toBeUndefined();
  expect(legacy.coverage).toMatchObject({ retained_extent: "body", original_fidelity: "unknown", more_after: false });
  const page = collectPublicQaEvidence(response);
  const swimmingPassage = page.passages.find(({ content }) => content.endsWith(swimming));
  expect(swimmingPassage, JSON.stringify(page.passages.map(({ content }) => content))).toMatchObject({ pinned: true });
  const full = SoulOpenPointerResponseSchema.parse(await callMcpTool(client, "soul.open_pointer", {
    delivery_id: swimmingPassage?.deliveryId, label: swimmingPassage?.label, response_view: "full", include_issued_spans: true
  }));
  const target = collectOpenedQaPassages(full).passage?.sourceTarget;
  expect(target).toBeDefined();
  const opened = SoulOpenPointerResponseSchema.parse(await callMcpTool(client, "soul.open_pointer", {
    source_target: target, response_view: "full", include_issued_spans: true
  }));
  const { passage } = collectOpenedQaPassages(opened);
  expect(passage).toMatchObject({ pinned: true, sourceTarget: target });
  expect(passage?.deliveryId).toBeUndefined();
  expect(passage?.fragments?.[0]?.issuedSpans).toEqual(opened.content.issued_spans);
  return [passage!, ...page.passages.filter((candidate) => candidate !== swimmingPassage)];
}

async function verifyTaskReader(question: string, contract: Pick<TaskContract, "objective" | "identity_sort" | "premise_goals">,
  receipt: TaskDeliveryReceipt, taskPassages: readonly QaDeliveredCandidate[],
  navigation: readonly QaDeliveredCandidate[], clock: string) {
  const prepared = prepareQaTaskReaderContext(contract, receipt, taskPassages, navigation);
  if (contract.objective.kind === "latest") {
    expect(JSON.parse(prepared.verifiedReductionBlock!.split("\n").at(-1)!).ordered_state_revisions)
      .toContainEqual(expect.objectContaining({ state_key: "humidity", state_value: "61 percent", qualification: "true" }));
  }
  expect(prepared.withheldReason).toBeUndefined();
  expect(prepared.verifiedReductionBlock).toContain("Verified Core Evidence Reduction:");
  expect(prepared.verifiedReductionBlock).not.toContain("abstention_guard");
  expect(prepared.verifiedReductionBlock).toContain('"conditional_on_extraction":true');
  const context = buildQaAnswerContextReceipt(prepared.delivered, prepared.verifiedReductionBlock, prepared.bundleDelivery);
  expect(context).toMatchObject({ clipped: false, replayVerified: true, usedPartialFallback: false,
    dependencyVerification: { allSatisfied: true, missingDependencies: [] } });
  const verdict = await scoreQaQuestion({
    ...prepared, question, questionDate: clock,
    questionId: "fixture", questionType: "fixture", isAbstention: false, goldAnswer: "fixture only"
  }, async (_system, user) => {
    expect(user).toContain("Memory context:\n" + context.context + "\n\n" + qaReductionPrefix(prepared.verifiedReductionBlock) + "Question:");
    expect(user).not.toContain("fixture only");
    return '{"final_answer":"witnessed"}';
  }, async () => "yes");
  expect(verdict.contextChars).toBe(context.context.length + qaReductionPrefix(prepared.verifiedReductionBlock).length);
  expect(verdict.contextChars).toBeLessThanOrEqual(18_000);
  expect(verdict.contextClipped).toBe(false);
  return prepared;
}

async function verifyFallbacks(recall: Recall, navigation: readonly QaDeliveredCandidate[], clock: string) {
  const disqualified = await runTask({
    question: "How many desserts did I bake?",
    contract: { objective: { kind: "exact_count" }, identity_sort: { kind: "entity" }, allowed_realization_states: ["realized_historical"] },
    observations: [countOn(planned, "plum pie", { realization_state: "planned_or_hypothetical" })],
    verify: () => {}
  }, navigation, clock, recall);
  expect(disqualified.receipt).toMatchObject({
    scope_status: "open", conditional_on_extraction: true,
    recoverable_observation_ids: ["obs-1"],
    evidence_synthesis: {
      has_any_non_disqualified_evidence: false, abstention_guard: "abstain_only_disqualified_mentions",
      identity_quotient: { witnessed: [], observed_count_range: [0, 0] }
    }
  });
  const disqualifiedContext = prepareQaTaskReaderContext(disqualified.contract, disqualified.receipt, disqualified.passages, navigation);
  expect(disqualifiedContext).toMatchObject({ withheldReason: "no_grounded_reduction" });
  expect(disqualifiedContext.verifiedReductionBlock).toBeUndefined();
  const rejected = await runTask({
    question: "How many shells did I collect at Pine beach?", contract: { objective: { kind: "open_qa" } },
    observations: [countOn(pine, "Pine", { measure: { value: 99, unit: "shells", quantity_kind: "extensive" } })],
    verify: () => {}
  }, navigation, clock, recall);
  expect(rejected.outcome).toMatchObject({ proposals_submitted: 1, accepted_observations: 0, recoverable_observations: 0 });
  expect(rejected.receipt.rejected_observation_proposals).toEqual([{ observation_id: "obs-1", reason: "ungrounded_measure_operand" }]);
  const fallback = prepareQaTaskReaderContext(rejected.contract, rejected.receipt, rejected.passages, navigation);
  expect(fallback.withheldReason).toBe("no_grounded_reduction");
  expect(fallback.verifiedReductionBlock).toBeUndefined();
  expect(buildQaAnswerContextReceipt(fallback.delivered)).toMatchObject({ clipped: false, replayVerified: true });

  const task = tasks[0]!;
  const valid = await runTask(task, navigation, clock, recall);
  const prepared = prepareQaTaskReaderContext(valid.contract, valid.receipt, valid.passages, navigation);
  expect(prepared.verifiedReductionBlock).toBeDefined();
  const guarded = prepareQaTaskReaderContext(valid.contract, {
    ...valid.receipt, evidence_synthesis: { ...valid.receipt.evidence_synthesis!, abstention_guard: "abstain_only_disqualified_mentions" }
  }, valid.passages, navigation);
  expect(guarded.verifiedReductionBlock).toContain('"confirmed_component_count":2');
  expect(guarded.verifiedReductionBlock).not.toContain("abstention_guard");
  const operand = navigation.find(({ content }) => content.endsWith(swimming))!;
  const minimum = qaReductionPrefix(prepared.verifiedReductionBlock).length + buildQaAnswerContextReceipt([operand]).context.length;
  const filler = { objectId: "budget-filler", content: "x" };
  const measured = qaReductionPrefix(prepared.verifiedReductionBlock).length + buildQaAnswerContextReceipt([operand, filler]).context.length;
  const exactCap = prepareQaTaskReaderContext(valid.contract, valid.receipt, [], [operand, { ...filler, content: "x".repeat(18_001 - measured) }]);
  const atCap = buildQaAnswerContextReceipt(exactCap.delivered, exactCap.verifiedReductionBlock);
  expect(atCap.context.length + qaReductionPrefix(exactCap.verifiedReductionBlock).length).toBe(18_000);
  expect(atCap).toMatchObject({ clipped: false, replayVerified: true });
  // A single pinned witness fits at the exact combined budget and loses its slot one character below.
  vi.stubEnv("ALAYA_BENCH_QA_CONTEXT_CHARS", String(minimum));
  const exact = prepareQaTaskReaderContext(valid.contract, valid.receipt, [], [operand]);
  expect(exact.verifiedReductionBlock).toBeDefined();
  const exactContext = buildQaAnswerContextReceipt(exact.delivered, exact.verifiedReductionBlock);
  expect(exactContext.context.length + qaReductionPrefix(exact.verifiedReductionBlock).length).toBe(minimum);
  expect(exactContext).toMatchObject({ clipped: false, replayVerified: true });
  vi.stubEnv("ALAYA_BENCH_QA_CONTEXT_CHARS", String(minimum - 1));
  const tooSmall = prepareQaTaskReaderContext(valid.contract, valid.receipt, [], [operand]);
  expect(tooSmall).toMatchObject({ withheldReason: "operand_pins_missing_from_reader_context", delivered: [operand] });
  expect(tooSmall.withheldDependencyVerification).toMatchObject({ allSatisfied: false, checkedBundles: 1,
    missingDependencies: expect.arrayContaining([expect.objectContaining({ dependencyId: "observation:obs-1" })]) });
  expect(tooSmall.verifiedReductionBlock).toBeUndefined();
  expect(buildQaAnswerContextReceipt(tooSmall.delivered)).toMatchObject({ clipped: false, replayVerified: true });
  vi.unstubAllEnvs();
  const oversized = { objectId: "oversized", content: "x".repeat(20_000) };
  const onlyOversized = prepareQaTaskReaderContext(valid.contract, valid.receipt, [], [oversized]);
  expect(onlyOversized).toMatchObject({ delivered: [], bundleDelivery: { usedPartialFallback: false },
    withheldDependencyVerification: { allSatisfied: false } });
  expect(onlyOversized.verifiedReductionBlock).toBeUndefined();
}

async function verifyStateValueGrounding(recall: Recall, navigation: readonly QaDeliveredCandidate[], clock: string) {
  const { contract, receipt, passages } = await runTask({
    question: "What is the jewellery shop's handle?",
    contract: { objective: { kind: "latest" } },
    observations: [
      countOn(jewellery, "jewellery", { state_value: handleTypo }),
      countOn(jewellery, "jewellery", { state_value: sourceHandle })
    ],
    verify: () => {}
  }, navigation, clock, recall);
  expect(receipt.rejected_observation_proposals).toEqual([{ observation_id: "obs-1", reason: "quote_mismatch" }]);
  expect(receipt.recoverable_observation_ids).toEqual(["obs-2"]);
  expect(receipt.evidence_synthesis?.confirmed_components).toMatchObject([{ state_values: [sourceHandle] }]);
  expect(receipt.evidence_synthesis).toMatchObject({
    ordered_state_revisions: [{ state_value: sourceHandle, qualification: "true" }],
    intensive_state_resolutions: [{ value: sourceHandle, status: "unique_observed" }]
  });
  const prepared = prepareQaTaskReaderContext(contract, receipt, passages, navigation);
  expect(prepared.withheldReason).toBeUndefined();
  expect(prepared.verifiedReductionBlock).toContain(JSON.stringify(sourceHandle));
  expect(prepared.verifiedReductionBlock).not.toContain(handleTypo);
  const pages = await runTask({
    question: "Which novel and page count did I mention?",
    contract: { objective: { kind: "enumerate" } },
    observations: [countOn(novel, "novel", { state_value: "416 pages" }), countOn(novel, "novel", { state_value: "416-page" })],
    verify: () => {}
  }, navigation, clock, recall);
  expect(pages.receipt.rejected_observation_proposals).toEqual([{ observation_id: "obs-1", reason: "quote_mismatch" }]);
  expect(pages.receipt.recoverable_observation_ids).toEqual(["obs-2"]);
  expect(pages.receipt.evidence_synthesis?.confirmed_components).toMatchObject([{ state_values: ["416-page"] }]);
  expect(prepareQaTaskReaderContext(pages.contract, pages.receipt, pages.passages, navigation))
    .toMatchObject({ withheldReason: "no_grounded_reduction" });
  const mixed = await runTask({
    question: "What is the pump state and speed?",
    contract: { objective: { kind: "latest" } },
    observations: [
      countOn(pump, "pump", { state_value: "online", value_quote: "61 rpm",
        measure: { value: 61, unit: "miles", quantity_kind: "intensive" } }),
      countOn(pump, "pump", { state_value: "online", value_quote: "61 rpm",
        measure: { value: 61, unit: "rpm", quantity_kind: "intensive" } })
    ],
    verify: () => {}
  }, navigation, clock, recall);
  expect(mixed.receipt.rejected_observation_proposals ?? []).toEqual([]);
  expect(mixed.receipt.recoverable_observation_ids).toEqual(["obs-1", "obs-2"]);
  expect(mixed.receipt.evidence_synthesis?.intensive_state_resolutions).toMatchObject([
    { value: "online", numeric_value: null, unit: null }, { value: "online", numeric_value: 61, unit: "rpm" }
  ]);
}

async function verifyClippedHandle(client: Client, recall: Recall, navigation: readonly QaDeliveredCandidate[], clock: string) {
  const witness = navigation.find(({ content }) => content.endsWith(shop));
  expect(witness).toMatchObject({ deliveryId: expect.any(String), label: expect.any(String) });
  const fragment = witness!.fragments?.find(({ text }) => text.includes(shop));
  expect(fragment).toBeDefined();
  const startOffset = fragment!.startByte + Buffer.byteLength(fragment!.text.slice(0, fragment!.text.indexOf(shop)));
  const clipped = "Follow @example.";
  const opened = SoulOpenPointerResponseSchema.parse(await callMcpTool(client, "soul.open_pointer", {
    delivery_id: witness!.deliveryId, label: witness!.label, start_offset: startOffset, byte_budget: Buffer.byteLength(clipped),
    response_view: "full", include_issued_spans: true
  }));
  const { passage } = collectOpenedQaPassages(opened);
  expect(passage).toMatchObject({ content: clipped, pinned: true });
  const { receipt } = await runTask({
    question: "What is the example shop handle?",
    contract: { objective: { kind: "latest" } },
    observations: [countOn(clipped, "example", { state_value: "@example" })],
    verify: () => {}
  }, [passage!], clock, recall);
  expect(receipt.rejected_observation_proposals).toEqual([{ observation_id: "obs-1", reason: "quote_mismatch" }]);
  expect(receipt.recoverable_observation_ids).toEqual([]);
}

it("reduces task forms and verifies Reader delivery through SQLite and a single MCP stdio session", async () => {
  const dates = documents.map((_, i) => i === 6 ? "2023/09/11 (Mon) 00:00" : "2023/09/12 (Tue) 00:00");
  const snapshot = await ordinaryIndexedSnapshot(documents, { dates });
  try {
    await withSemanticChainDaemon(snapshot.config, join(snapshot.root, "daemon-task"), async (daemon) => {
      const stdin = new PassThrough(), stdout = new PassThrough();
      const server = await runAlayaMcpStdioServer({
        stdin, stdout, memoryToolHandler: daemon.runtime.services.mcpMemoryToolHandler,
        contextProvider: () => ({ workspaceId: snapshot.config.workspace_id, runId: snapshot.config.run_id,
          agentTarget: "bench-runner", sessionId: "qa-task-stdio", surfaceId: "bench" })
      });
      const client = new Client({ name: "qa-task-stdio", version: "1.0.0" }, { capabilities: {} });
      try {
        await client.connect(new StdioServerTransport(stdout, stdin));
        const clock = snapshot.config.interpretation_clock;
        const recall: Recall = (args) => callMcpTool(client, "soul.recall", {
          response_view: "passage", protocol_version: 1, supports_source_evidence: true,
          result_kind_view: "source_only", scope_class: "project", enumeration_policy: "native_query",
          include_issued_spans: true, source_observed_at: clock, ...args
        });
        const navigation = await openTaskWitnesses(client, recall);
        const rows = [];
        for (const task of tasks) {
          const result = await runTask(task, navigation, clock, recall);
          task.verify(result.receipt);
          await verifyTaskReader(task.question, result.contract, result.receipt, result.passages, navigation, clock);
          rows.push({ task_delivery_receipt: true, ...result.receipt, scope_kind: result.contract.declared_scope.scope_kind,
            objective_kind: result.contract.objective.kind, task_evidence_outcome: { ...result.outcome, reader_synthesis_consumed: true } });
        }
        const summary = buildSummary([], [...rows, {
          task_delivery_receipt: false, semantic_status: "certified_complete", scope_status: "exhausted_under_contract"
        }], { api_calls: 0, unmetered_calls: 0, failed_attempts: 0, cache_hits: 0, prompt_tokens: 0,
          completion_tokens: 0, estimated_usd: 0 }, { status: "aborted", plannedItems: [] });
        expect(summary.audit).toMatchObject({
          task_evidence_exercised: true, task_receipt_attached: 5, task_evidence_attempted: 5, task_evidence_reader_consumed: 5,
          certified_complete_count: 0, exhausted_scope_count: 0, false_scope_closure: 0, false_certified_complete: 0,
          certified_complete_denominator: 0, exhausted_scope_denominator: 0,
          false_scope_closure_rate: null, false_certified_complete_rate: null
        });
        await verifyStateValueGrounding(recall, navigation, clock);
        await verifyClippedHandle(client, recall, navigation, clock);
        await verifyFallbacks(recall, navigation, clock);
        await verifyPinnedReplay(client, navigation[0]!, daemon.dataDir, daemon.workspaceId);
      } finally {
        await client.close();
        await server.close();
      }
    });
  } finally {
    rmSync(snapshot.root, { recursive: true, force: true });
  }
}, 60_000);

it("delivers a step-one adjacent pin to the Reader with the original admitted operands", async () => {
  vi.stubEnv("ALAYA_BENCH_QA_CONTEXT_CHARS", "18000");
  const seed = "Harbor Labs archived the initial batch voucher.";
  const adjacent = `The voucher batch date is 2026-09-14 with finalized count confirmation. ${"Archived copy retained by the warehouse. ".repeat(22).trimEnd()}`;
  const question = "Which batch vouchers did Harbor Labs archive?";
  const sources = [
    { id: "host-session:vouchers:r0", text: seed, eventTime: "2026-09-10T10:00:00Z", vector: [1, 0, 0] },
    { id: "host-session:vouchers:r1", text: adjacent, eventTime: "2026-09-14T10:00:00Z", indexed: false as const }
  ];
  await withIndexedSources(sources, async (fixture) => {
    await linkFixtureSessionTurns(fixture.database, "vouchers", sources.map(({ id }) => id));
    await withMcpClient(fixture, async (client) => {
      const recall: Recall = (args) => callToolJson(client, "soul.recall", args);
      const { passages: navigation } = collectPublicQaEvidence(await recall({ query: question, response_view: "passage",
        protocol_version: 1, supports_source_evidence: true, result_kind_view: "source_only", scope_class: "project",
        enumeration_policy: "native_query", include_issued_spans: true, source_observed_at: CLOCK }));
      expect(navigation.map(({ content }) => content)).toEqual([seed]);
      const task: TaskCase = { question, contract: { objective: { kind: "enumerate" } },
        observations: [countOn(seed, "batch voucher")], verify: () => {} };
      const zero = await runTask(task, navigation, CLOCK, recall, 0);
      const one = await runTask(task, navigation, CLOCK, recall, 1);
      expect(zero.outcome.open_actions_taken).toBe(0);
      expect(one.outcome.open_actions_taken).toBe(1);
      expect(zero.outcome.accepted_observations).toBe(1);
      expect(one.outcome.accepted_observations).toBe(1);
      expect(one.receipt.operand_pins).toEqual(zero.receipt.operand_pins);
      const acquired = one.passages.find(({ content }) => content === adjacent);
      expect(acquired).toMatchObject({ pinned: true });
      const pin = acquired!.fragments![0]!.slicePin;
      expect(pin).toBeDefined();
      const reader = (result: typeof one) => {
        const context = prepareQaTaskReaderContext(result.contract, result.receipt, result.passages, navigation);
        expect(context.withheldReason).toBe("no_grounded_reduction");
        return buildQaAnswerContextReceipt(context.delivered, context.verifiedReductionBlock, context.bundleDelivery);
      };
      expect(reader(zero).exposures.flatMap(({ slicePins }) => slicePins)).not.toContain(pin);
      const context = prepareQaTaskReaderContext(one.contract, one.receipt, one.passages, navigation);
      expect(context.withheldReason).toBe("no_grounded_reduction");
      const verdict = await scoreQaQuestion({ questionId: "vouchers", questionType: "fixture", isAbstention: false, question,
        questionDate: CLOCK, goldAnswer: "batch voucher", ...context },
      async (_system, prompt) => {
        expect(prompt).toContain(adjacent);
        return '{"final_answer":"batch voucher"}';
      }, async () => "yes");
      expect(verdict.contextClipped).toBe(false);
      expect(verdict.contextExposure.some(({ slicePins, includedContentChars }) => slicePins.includes(pin!) && includedContentChars === adjacent.length)).toBe(true);
      const cap = 256;
      const tight = await runTask(task, navigation, CLOCK, async (args) => {
        const page = SoulRecallPassageResponseSchema.parse(await recall({
          ...args, task_evidence: { ...(args.task_evidence as object), max_delivery_bytes: cap }
        }));
        expect(page.task_delivery_receipt?.resource_vector.wire_bytes).toBe(Buffer.byteLength(JSON.stringify(page)));
        return page;
      }, 1);
      expect(tight.receipt).toMatchObject({ within_wire_budget: true, resource_vector: { max_total_tokens: cap } });
      expect(tight.receipt.resource_vector.wire_bytes).toBeLessThanOrEqual(tight.receipt.resource_vector.max_encoded_bytes);
      expect(tight.passages.length).toBeGreaterThan(0);
      expect(reader(tight)).toMatchObject({ clipped: false, replayVerified: true, deliveredTexts: expect.arrayContaining([seed]) });
      expect(reader(tight).exposures.flatMap(({ slicePins }) => slicePins)).not.toContain(pin);
    });
  });
}, 30_000);
