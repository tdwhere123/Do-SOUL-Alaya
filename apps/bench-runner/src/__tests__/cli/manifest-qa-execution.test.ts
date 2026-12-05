import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import * as cacheModule from "../../cli/manifest-qa/cache.js";
import { openCompletionCache, requireQaModelPricing, resolveQaModelPricing } from "../../cli/manifest-qa/cache.js";
import { cachedChat } from "../../cli/manifest-qa/provider-chat.js";
import { buildSummary } from "../../cli/manifest-qa/summary.js";
import { runCli } from "../../cli/index.js";
import { QaChatError } from "../../runs/qa/qa-chat.js";
import { QaHostTaskState } from "../../runs/qa/qa-host-task-state.js";
import { QUESTION, nativeRecallFixture } from "../runs/recall-measurement/native-recall.test-support.js";
import { ordinaryIndexedSnapshot, simulateIndexedQueryPreparation } from "../runs/recall-measurement/ordinary-indexed-snapshot.test-support.js";

const roots: string[] = [];
const selection = JSON.stringify({ target_person: null, relevant: [1], open_directory: [], followup_query: null });
const readerAnswer = (final_answer: string) => JSON.stringify({
  reasoning: "Read the delivered passage.", attested_holders: [], insufficient: false, final_answer
});
afterEach(() => {
  for (const root of roots.splice(0)) {
    try {
      rmSync(root, { recursive: true, force: true });
    } catch (err) {
      // Windows cannot unlink a tree that still has an open handle after timeout/abort.
      if (process.platform === "win32" && (err as NodeJS.ErrnoException).code === "EPERM") continue;
      throw err;
    }
  }
});

describe("manifest-qa execution", () => {
  it("counts final observation actions without manufacturing task receipts", () => {
    const stats = { api_calls: 0, unmetered_calls: 0, failed_attempts: 0, cache_hits: 0,
      prompt_tokens: 0, completion_tokens: 0, estimated_usd: 0 };
    const summary = buildSummary([], [
      { task_delivery_receipt: false, render_pin_consistency: true, authorized_source_replay: { status: "failed" } },
      { task_delivery_receipt: false, observation_steps_used: 1, replay_verified: true, authorized_source_replay: { status: "verified" } },
      { task_delivery_receipt: false, observation_steps_used: 2, execution_stop_reason: "step_budget_exhausted",
        acquisitionStats: { step2ExpandCount: 2, step2BridgeQuery: "signed ledger", step2NovelCount: 3,
          nav_memory_probes_total: 1, nav_memory_grounded_total: 2, nav_memory_novel_total: 1 } },
      { task_delivery_receipt: false, observation_steps_used: 2, execution_stop_reason: "no_novel_evidence",
        acquisitionStats: { step2ExpandCount: 1, step2BridgeQuery: null, step2NovelCount: 0,
          nav_memory_probes_total: 1, nav_memory_grounded_total: 0, nav_memory_novel_total: 0 } }
    ], stats, { status: "aborted", plannedItems: [] });
    expect(summary.audit).toMatchObject({ step2_exercised_count: 2, step2_expand_total: 3,
      step2_bridge_total: 1, step2_novel_total: 3, task_evidence_exercised: false,
      nav_memory_probes_total: 2, nav_memory_grounded_total: 2, nav_memory_novel_total: 1,
      task_receipt_attached: 0, false_certified_complete: null, false_scope_closure: null,
      replay_verified_count: 2, render_pin_consistency_verified_count: 2, render_pin_consistency_failed_count: 0,
      authorized_source_replay_verified_count: 1, authorized_source_replay_failed_count: 1,
      certified_complete_denominator: 0, exhausted_scope_denominator: 0,
      false_certified_complete_rate: null, false_scope_closure_rate: null });
  });

  it("refuses paid cache misses under --usd-cap 0 before making any provider call and isolates distinct snapshot groups", async () => {
    const f1 = await nativeRecallFixture("Alpha launch date is 2023-09-10.");
    const f2 = await nativeRecallFixture("Beta launch date is 2023-09-11.");
    roots.push(f1.root, f2.root);
    const runRoot = mkdtempSync(join(tmpdir(), "manifest-qa-zero-cap-"));
    roots.push(runRoot);
    const manifest = join(runRoot, "manifest.json");
    writeFileSync(manifest, JSON.stringify({
      items: [
        { question_id: "q1", question: "When was Alpha launched?", question_date: "2023/09/13 (Wed) 00:00", question_type: "single-session-user", gold_answer: "2023-09-10", config: f1.admitted.plan.config },
        { question_id: "q2", question: "When was Beta launched?", question_date: "2023/09/13 (Wed) 00:00", question_type: "single-session-user", gold_answer: "2023-09-11", config: f2.admitted.plan.config }
      ]
    }));
    const savedUrl = process.env.ALAYA_QA_PROVIDER_URL;
    const savedKey = process.env.ALAYA_QA_API_KEY;
    const savedModel = process.env.ALAYA_QA_MODEL;
    const savedJudge = process.env.ALAYA_QA_JUDGE_MODEL;
    process.env.ALAYA_QA_PROVIDER_URL = "http://127.0.0.1:9";
    process.env.ALAYA_QA_API_KEY = "unused-under-zero-cap";
    process.env.ALAYA_QA_MODEL = "gpt-4o-mini";
    process.env.ALAYA_QA_JUDGE_MODEL = "gpt-4o-mini";
    try {
      const outDir = join(runRoot, "out");
      const cacheDb = join(runRoot, "cache.sqlite");
      expect(await runCli([
        "manifest-qa", "--manifest", manifest, "--out", outDir, "--cache-sqlite", cacheDb, "--usd-cap", "0"
      ])).toBe(2);
      const summary = JSON.parse(readFileSync(join(outDir, "summary.json"), "utf8")) as {
        status: string;
        complete: boolean;
        planned_total: number;
        completed_total: number;
        overall: { planned: number; total: number; accuracy: number | null };
        usd: { api_calls: number };
      };
      expect(summary.usd.api_calls).toBe(0);
      expect(summary.status).toBe("aborted");
      expect(summary.complete).toBe(false);
      expect(summary.planned_total).toBe(2);
      expect(summary.completed_total).toBe(0);
      expect(summary.overall).toMatchObject({ planned: 2, total: 0, accuracy: null });

      // Refuses unpriced provider URLs and unknown model snapshots fail-closed when --usd-cap > 0, and rejects insufficient micro-caps before network calls
      expect(resolveQaModelPricing("https://api.openai.com/v1", "gpt-4o-2099-01-01")).toBeUndefined();
      expect(resolveQaModelPricing("http://127.0.0.1:9/v1", "gpt-4o-mini")).toBeUndefined();
      expect(requireQaModelPricing("https://api.openai.com/v1", "gpt-4o-2024-05-13")).toEqual({
        inputUsdPerMillion: 5.0,
        outputUsdPerMillion: 15.0
      });
      const unpricedProviderOut = join(runRoot, "out-unpriced-provider");
      expect(await runCli([
        "manifest-qa", "--manifest", manifest, "--out", unpricedProviderOut, "--usd-cap", "1.0"
      ])).toBe(2);
      expect(existsSync(unpricedProviderOut)).toBe(false);

      process.env.ALAYA_QA_PROVIDER_URL = "https://api.openai.com/v1";
      process.env.ALAYA_QA_MODEL = "gpt-4o-2099-01-01";
      const unpricedOut = join(runRoot, "out-unpriced");
      expect(await runCli([
        "manifest-qa", "--manifest", manifest, "--out", unpricedOut, "--usd-cap", "1.0"
      ])).toBe(2);
      expect(existsSync(unpricedOut)).toBe(false);

      process.env.ALAYA_QA_MODEL = "gpt-4o";
      const microCapOut = join(runRoot, "out-micro-cap");
      expect(await runCli([
        "manifest-qa", "--manifest", manifest, "--out", microCapOut, "--cache-sqlite", cacheDb, "--usd-cap", "0.0001"
      ])).toBe(2);
      const microSummary = JSON.parse(readFileSync(join(microCapOut, "summary.json"), "utf8")) as {
        status: string;
        usd: { api_calls: number; estimated_usd: number };
      };
      expect(microSummary.status).toBe("aborted");
      expect(microSummary.usd.api_calls).toBe(0);
      expect(microSummary.usd.estimated_usd).toBe(0);

      // Missing usage from gateway retains full worst-case reservation without refund; malformed judge verdict suppresses complete/accuracy and fails run
      process.env.ALAYA_QA_MODEL = "gpt-4o-mini";
      process.env.ALAYA_QA_JUDGE_MODEL = "gpt-4o-mini";
      const unmeteredSpy = vi.spyOn(globalThis, "fetch").mockImplementation(async (_input, init) => {
        const rawBody = typeof init?.body === "string" ? init.body : "{}";
        const parsed = JSON.parse(rawBody) as {
          messages?: Array<{ role?: string; content?: string }>;
          response_format?: { type?: string };
        };
        const systemPrompt = parsed.messages?.find((m) => m.role === "system")?.content ?? "";
        const userPrompt = parsed.messages?.find((m) => m.role === "user")?.content ?? "";
        const isJudge = userPrompt.includes("GOLD") || systemPrompt.includes("grader") || systemPrompt.includes("Judge");
        const content = systemPrompt.includes("open_directory") ? selection
          : isJudge ? "MAYBE_UNJUDGED" : readerAnswer("Alpha");
        return new Response(
          JSON.stringify({
            id: "chatcmpl-test",
            object: "chat.completion",
            created: 1,
            model: "gpt-4o-mini",
            choices: [{ index: 0, finish_reason: "stop", message: { role: "assistant", content } }]
          }),
          { status: 200, headers: { "content-type": "application/json" } }
        );
      });
      try {
        const malformedJudgeOut = join(runRoot, "out-malformed-judge-unmetered");
        expect(await runCli([
          "manifest-qa", "--manifest", manifest, "--out", malformedJudgeOut, "--limit", "1", "--usd-cap", "1.0"
        ])).toBe(2);
        const malformedSummary = JSON.parse(readFileSync(join(malformedJudgeOut, "summary.json"), "utf8")) as {
          status: string;
          complete: boolean;
          planned_total: number;
          completed_total: number;
          invalid_verdict_total: number;
          overall: { planned: number; total: number; invalid: number; accuracy: number | null };
          usd: { api_calls: number; unmetered_calls: number; estimated_usd: number };
        };
        expect(malformedSummary.status).toBe("aborted");
        expect(malformedSummary.complete).toBe(false);
        expect(malformedSummary.planned_total).toBe(1);
        expect(malformedSummary.completed_total).toBe(0);
        expect(malformedSummary.invalid_verdict_total).toBe(1);
        expect(malformedSummary.overall).toMatchObject({ planned: 1, total: 0, invalid: 1, accuracy: null });
        const malformedReceipts = readFileSync(join(malformedJudgeOut, "receipts.jsonl"), "utf8")
          .trim().split("\n").filter(Boolean).map((line) => JSON.parse(line) as { scored?: boolean });
        expect(malformedReceipts).toHaveLength(1);
        expect(malformedReceipts[0]).toMatchObject({ scored: false, replay_verified: true });
        expect(malformedSummary.usd.api_calls).toBe(4);
        expect(malformedSummary.usd.unmetered_calls).toBe(malformedSummary.usd.api_calls);
        // Unmetered completions retain the output reservations plus their input costs.
        expect(malformedSummary.usd.estimated_usd).toBeGreaterThan((220 + 280 + 450 + 1600) * 0.60 / 1_000_000);
      } finally {
        unmeteredSpy.mockRestore();
      }

      // Transient provider timeout retries cleanly and succeeds within --usd-cap
      let timeoutAttemptCount = 0;
      const retrySpy = vi.spyOn(globalThis, "fetch").mockImplementation(async (_input, init) => {
        timeoutAttemptCount += 1;
        if (timeoutAttemptCount === 1) {
          throw new Error("provider chat completion timed out");
        }
        const rawBody = typeof init?.body === "string" ? init.body : "{}";
        const parsed = JSON.parse(rawBody) as {
          messages?: Array<{ role?: string; content?: string }>;
          response_format?: { type?: string };
        };
        const systemPrompt = parsed.messages?.find((m) => m.role === "system")?.content ?? "";
        const userPrompt = parsed.messages?.find((m) => m.role === "user")?.content ?? "";
        const isJudge = userPrompt.includes("GOLD") || systemPrompt.includes("grader") || systemPrompt.includes("Judge");
        const content = systemPrompt.includes("open_directory") ? selection : isJudge ? "yes" : readerAnswer("Alpha");
        return new Response(
          JSON.stringify({
            id: "chatcmpl-retry-test",
            object: "chat.completion",
            created: 1,
            model: "gpt-4o-mini",
            usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 },
            choices: [{ index: 0, finish_reason: "stop", message: { role: "assistant", content } }]
          }),
          { status: 200, headers: { "content-type": "application/json" } }
        );
      });
      try {
        const retryOut = join(runRoot, "out-timeout-retry");
        expect(await runCli([
          "manifest-qa", "--manifest", manifest, "--out", retryOut, "--limit", "1", "--usd-cap", "1.0"
        ])).toBe(0);
        const retrySummary = JSON.parse(readFileSync(join(retryOut, "summary.json"), "utf8")) as {
          status: string;
          complete: boolean;
          overall: { total: number; correct: number };
          usd: { failed_attempts: number };
        };
        expect(retrySummary.status).toBe("complete");
        expect(retrySummary.complete).toBe(true);
        expect(retrySummary.overall).toMatchObject({ total: 1, correct: 1 });
        expect(retrySummary.usd.failed_attempts).toBe(1);
        const receipt = JSON.parse(readFileSync(join(retryOut, "receipts.jsonl"), "utf8"));
        expect(receipt.host_task_state.provider.phases.selector).toMatchObject({ coldApiCalls: 2, failedAttempts: 1, cacheHits: 0 });
        expect(receipt.host_task_state.provider.phases.reader).toMatchObject({ coldApiCalls: 1, promptTokens: 10, completionTokens: 5 });
      } finally {
        retrySpy.mockRestore();
      }
    } finally {
      if (savedUrl === undefined) delete process.env.ALAYA_QA_PROVIDER_URL; else process.env.ALAYA_QA_PROVIDER_URL = savedUrl;
      if (savedKey === undefined) delete process.env.ALAYA_QA_API_KEY; else process.env.ALAYA_QA_API_KEY = savedKey;
      if (savedModel === undefined) delete process.env.ALAYA_QA_MODEL; else process.env.ALAYA_QA_MODEL = savedModel;
      if (savedJudge === undefined) delete process.env.ALAYA_QA_JUDGE_MODEL; else process.env.ALAYA_QA_JUDGE_MODEL = savedJudge;
    }
  }, 45_000);

  it("executes multiple snapshot and clock groups end-to-end without cross-item clock inheritance and replays cached runs at $0", async () => {
    const f1 = await ordinaryIndexedSnapshot(["Alpha project was mentioned on 2023-09-10."]);
    const f2 = await nativeRecallFixture("Beta project was mentioned on 2023-09-11.");
    roots.push(f1.root, f2.root);
    const seenPrompts: string[] = [];

    const runRoot = mkdtempSync(join(tmpdir(), "manifest-qa-multigroup-"));
    roots.push(runRoot);
    const clockA = "2020-01-01T00:00:00.000Z";
    const clockB = "2035-09-15T00:00:00.000Z";
    const clockC = "2035-09-20T00:00:00.000Z";
    const manifest = join(runRoot, "manifest.json");
    writeFileSync(manifest, JSON.stringify({
      items: [
        {
          question_id: "q-clock-a",
          question: QUESTION,
          question_type: "single-session-user",
          gold_answer: "Alpha project",
          config: { ...f1.config, interpretation_clock: clockA }
        },
        {
          question_id: "q-clock-b",
          question: "Did I mention at least one project?",
          question_type: "single-session-user",
          gold_answer: "Alpha project",
          config: { ...f1.config, interpretation_clock: clockB }
        },
        {
          question_id: "q-snap-2",
          question: QUESTION,
          question_type: "single-session-user",
          gold_answer: "Beta project",
          config: { ...f2.admitted.plan.config, interpretation_clock: clockC }
        }
      ]
    }));

    const savedUrl = process.env.ALAYA_QA_PROVIDER_URL;
    const savedKey = process.env.ALAYA_QA_API_KEY;
    const savedModel = process.env.ALAYA_QA_MODEL;
    const savedJudge = process.env.ALAYA_QA_JUDGE_MODEL;
    process.env.ALAYA_QA_PROVIDER_URL = "http://127.0.0.1:9/v1";
    process.env.ALAYA_QA_API_KEY = "unused-provider-free-key";
    process.env.ALAYA_QA_MODEL = "gpt-4o";
    process.env.ALAYA_QA_JUDGE_MODEL = "gpt-4o-mini";
    const queryPreparation = simulateIndexedQueryPreparation();
    try {
      const warmOut = join(runRoot, "out-warm");
      const cacheDb = join(runRoot, "cache.sqlite");
      const realOpenCache = openCompletionCache;
      const cacheSpy = vi.spyOn(cacheModule, "openCompletionCache").mockImplementation((dbPath) => {
        const inner = realOpenCache(dbPath);
        return {
          ...inner,
          get(key) {
            const hit = inner.get(key);
            if (hit !== undefined) return hit;
            const sysText = key.messages.find((m) => m.role === "system")?.content ?? "";
            const userText = key.messages.find((m) => m.role === "user")?.content ?? "";
            seenPrompts.push(userText);
            const isSelector = sysText.includes("open_directory");
            const isJudge = sysText.includes("grader");
            const isContract = sysText.startsWith("Interpret the Question alone");
            const isProposer = sysText.startsWith("Nominate grounded observations");
            expect(key).toMatchObject({
              model: isSelector || isJudge || isContract || isProposer ? "gpt-4o-mini" : "gpt-4o",
              temperature: 0, maxTokens: isSelector ? 220 : isJudge || isProposer ? 1600 : isContract ? 280 : 450
            });
            const synthetic = isSelector ? selection : isJudge ? "yes"
              : isContract ? userText.includes("at least one")
                ? '{"status":"contract","contract":{"objective":{"kind":"at_least_k","threshold_k":1},"identity_sort":{"kind":"entity"}}}'
                : '{"status":"ordinary"}'
              : isProposer
                ? '{"observations":[{"mention_row":"S1","subject_match":"true","category_match":"true","realization_state":"realized_historical","canonical_key":"Alpha"}]}'
                : readerAnswer(userText.includes("Beta") ? "Beta project" : "Alpha project");
            inner.put(key, synthetic, { prompt_tokens: 10, completion_tokens: 2 });
            return inner.get(key);
          }
        };
      });

      expect(await runCli([
        "manifest-qa", "--manifest", manifest, "--out", warmOut, "--cache-sqlite", cacheDb, "--usd-cap", "0"
      ])).toBe(0);
      cacheSpy.mockRestore();

      const groupDirs = readdirSync(join(warmOut, "_sessions")).sort();
      expect(groupDirs).toHaveLength(3);
      expect(seenPrompts.some((p) => p.includes(clockA))).toBe(true);
      expect(seenPrompts.some((p) => p.includes(clockB))).toBe(true);
      expect(seenPrompts.some((p) => p.includes(clockC))).toBe(true);
      expect(seenPrompts.some((p) => p.includes("[Public calculation]"))).toBe(false);
      const warmReceipts = readFileSync(join(warmOut, "receipts.jsonl"), "utf8").trim().split("\n").map((l) => JSON.parse(l));
      expect(warmReceipts).toHaveLength(3);
      for (const receipt of warmReceipts) {
        const primaryStatus = receipt.delivered_count === 0 ? "empty" : "ok";
        const taskItem = receipt.question_id === "q-clock-b";
        expect(receipt).toMatchObject({
          task_delivery_receipt: taskItem, scored: true, replay_verified: true,
          render_pin_consistency: true, host_task_state: { provider: { phases: { reader: { cacheHits: 1, coldApiCalls: 0 } } } },
          i5_delta_rounds: 0, i5_delta_submitted: 0, i5_delta_admitted: 0,
          incumbent_answer_preserved: false, answer_replacement_reason: "initial",
          navigation_stop_reason: "thin_packed",
          task_evidence_outcome: { status: taskItem ? "attached" : "ordinary", attempted: taskItem, reader_synthesis_consumed: taskItem },
          observation_steps_used: 1,
          acquisitionStats: {
            actionLog: expect.arrayContaining([expect.objectContaining({ kind: "primary_recall", status: primaryStatus })]),
            candidateObligations: [], gapSummary: null, coverageSummary: null,
            frontier: { untriedDirectoryLabels: expect.any(Array), untriedAdjacentTargets: expect.any(Array) },
            stepDeltas: expect.arrayContaining([expect.objectContaining({ actionKind: "primary_recall",
              newBytes: expect.any(Number), unresolvedObligations: [] })]),
            dependencyVerification: { allSatisfied: true, missingDependencies: [] }
          },
          dependencyVerification: { allSatisfied: true, missingDependencies: [] },
          usedPartialFallback: false,
          timings: { primary_recall_ms: expect.any(Number), selector_ms: expect.any(Number),
            pointer_ms: 0, followup_recall_ms: 0,
            task_evidence_ms: expect.any(Number), reader_ms: expect.any(Number), judge_ms: expect.any(Number) }
        });
        if (taskItem) {
          expect(receipt).toMatchObject({
            navigation_stop_reason: receipt.acquisitionStats.executionStopReason,
            execution_stop_reason: receipt.task_receipt.execution_stop_reason,
            task_receipt_digest: receipt.task_receipt.receipt_digest,
            acquisitionStats: { stepDeltas: expect.arrayContaining([expect.objectContaining({ actionKind: "task_evidence",
              proposalsSubmitted: 1, admittedCount: 1, rejectedCount: 0, unresolvedObligations: [] })]) },
            scope_kind: "open_corpus", objective_kind: "at_least_k", threshold_k: 1,
            scope_status: "open", task_answer_bounds: { min: 1 }
          });
          expect(receipt.task_evidence_work).toMatchObject({
            reduce_calls: expect.any(Number), reduce_cache_hits: expect.any(Number), guard_world_evaluations: expect.any(Number),
            pack_fit_calls: expect.any(Number), reduce_work_units: expect.any(Number)
          });
          expect(receipt.task_evidence_work.reduce_calls).toBeGreaterThan(0);
          expect(receipt.task_evidence_work.pack_fit_calls).toBeGreaterThan(0);
          expect(receipt.authorized_source_replay, JSON.stringify(receipt.authorized_source_replay.failures))
            .toMatchObject({ status: "verified", failedIntervals: 0 });
          expect(receipt.host_task_state.mcp.phases).toMatchObject({
            primary_recall: { calls: 1, callsWithResourceVector: 1 },
            task_evidence: { calls: 1, callsWithResourceVector: 1 },
            authorized_source_replay: { callsWithResourceVector: receipt.authorized_source_replay.checkedIntervals + 1 }
          });
          expect(receipt.contextExposure.find((entry: { pinned: boolean }) => entry.pinned)?.sourceTarget)
            .toMatchObject({ root_id: expect.any(String), source_version: expect.any(String), content_digest: expect.any(String) });
          expect(receipt.host_task_state.mcp.phases.authorized_source_replay.resourceVector.native_bytes_read).toBeGreaterThan(0);
          expect(receipt.resource_vector.native_bytes_read).toBeGreaterThan(receipt.task_receipt.resource_vector.native_bytes_read);
          expect(receipt.dependencyVerification.checkedBundles).toBeGreaterThan(0);
        } else {
          expect(receipt).not.toHaveProperty("semantic_status");
        }
        const exposed = receipt.contextExposure.filter((entry: { includedContentChars: number }) => entry.includedContentChars > 0);
        expect(receipt.exposed_pinned_count).toBe(exposed.filter((entry: { pinned: boolean }) => entry.pinned).length);
        expect(receipt.exposed_unpinned_count).toBe(exposed.filter((entry: { pinned: boolean }) => !entry.pinned).length);
      }

      // Replay with zero mocks and --usd-cap 0 succeeds purely from completion cache across all 3 groups
      const replayOut = join(runRoot, "out-replay");
      expect(await runCli([
        "manifest-qa", "--manifest", manifest, "--out", replayOut, "--cache-sqlite", cacheDb, "--usd-cap", "0"
      ])).toBe(0);
      const summary = JSON.parse(readFileSync(join(replayOut, "summary.json"), "utf8")) as {
        overall: { total: number; correct: number };
        audit: { task_evidence_exercised: boolean; false_scope_closure: number | null; false_certified_complete: number | null };
        usd: { api_calls: number; cache_hits: number };
      };
      expect(summary.overall.total).toBe(3);
      expect(summary.overall.correct).toBe(3);
      expect(summary.audit).toMatchObject({
        task_evidence_exercised: true, task_receipt_attached: 1, task_evidence_attempted: 1, task_evidence_reader_consumed: 1,
        false_scope_closure: 0, false_certified_complete: 0,
        open_pointer_attempts: 0, open_pointer_calls: 0, open_pointer_failures: 0,
        exposed_pinned_total: warmReceipts.reduce((total, row) => total + row.exposed_pinned_count, 0),
        exposed_unpinned_total: warmReceipts.reduce((total, row) => total + row.exposed_unpinned_count, 0),
        replay_verified_count: 3, replay_failed_count: 0
      });
      expect(summary.usd.api_calls).toBe(0);
      expect(summary.usd.cache_hits).toBeGreaterThanOrEqual(9);

      // Changing ALAYA_QA_PROVIDER_URL misses the completion cache rather than reusing completions across endpoints
      process.env.ALAYA_QA_PROVIDER_URL = "http://127.0.0.1:10/v1";
      const diffEndpointOut = join(runRoot, "out-diff-endpoint");
      expect(await runCli([
        "manifest-qa", "--manifest", manifest, "--out", diffEndpointOut, "--cache-sqlite", cacheDb, "--usd-cap", "0"
      ])).toBe(2);
    } finally {
      vi.restoreAllMocks();
      queryPreparation.mockRestore();
      if (savedUrl === undefined) delete process.env.ALAYA_QA_PROVIDER_URL; else process.env.ALAYA_QA_PROVIDER_URL = savedUrl;
      if (savedKey === undefined) delete process.env.ALAYA_QA_API_KEY; else process.env.ALAYA_QA_API_KEY = savedKey;
      if (savedModel === undefined) delete process.env.ALAYA_QA_MODEL; else process.env.ALAYA_QA_MODEL = savedModel;
      if (savedJudge === undefined) delete process.env.ALAYA_QA_JUDGE_MODEL; else process.env.ALAYA_QA_JUDGE_MODEL = savedJudge;
    }
  }, 120_000);

  it("stops paid optional phases and completes the Reader and judge within a tight run cap", async () => {
    const fixture = await ordinaryIndexedSnapshot(["The Alpha project launched on Monday.", "The Beta project launched on Tuesday."]);
    roots.push(fixture.root);
    const root = mkdtempSync(join(tmpdir(), "manifest-qa-exit-reserve-"));
    roots.push(root);
    const manifest = join(root, "manifest.json");
    const out = join(root, "out");
    writeFileSync(manifest, JSON.stringify({ items: [{
      question_id: "q-exit", question: "When did the projects launch?", question_type: "single-session-user",
      gold_answer: "Monday and Tuesday", config: fixture.config
    }] }));
    const queryPreparation = simulateIndexedQueryPreparation();
    vi.stubEnv("ALAYA_QA_PROVIDER_URL", "https://api.openai.com/v1");
    vi.stubEnv("ALAYA_QA_API_KEY", "fixture-key");
    vi.stubEnv("ALAYA_QA_MODEL", "gpt-4o-mini");
    vi.stubEnv("ALAYA_QA_JUDGE_MODEL", "gpt-4o-mini");
    const paid: string[] = [];
    const fetch = vi.spyOn(globalThis, "fetch").mockImplementation(async (_input, init) => {
      const [{ content: system }] = JSON.parse(String(init?.body)).messages;
      const phase = system.includes("open_directory") ? "selector" : system.includes("grader") ? "judge"
        : system.includes("attested_holders") ? "reader" : "optional";
      paid.push(phase);
      const content = phase === "selector" ? selection : phase === "judge" ? "yes" : readerAnswer("Monday and Tuesday");
      return Response.json({ choices: [{ message: { content } }], usage: { prompt_tokens: 50, completion_tokens: 20, total_tokens: 70 } });
    });
    try {
      expect(await runCli(["manifest-qa", "--manifest", manifest, "--out", out, "--usd-cap", "0.004"])).toBe(0);
      const receipt = JSON.parse(readFileSync(join(out, "receipts.jsonl"), "utf8"));
      expect(paid).toEqual(["selector", "reader", "judge"]);
      expect(receipt).toMatchObject({
        scored: true, execution_stop_reason: "budget_exhausted", navigation_stop_reason: "thin_packed",
        task_evidence_outcome: { status: "budget_exhausted", attempted: false }
      });
      expect(receipt.host_task_state.provider.totals.settledUsd).toBeLessThanOrEqual(0.004);
    } finally {
      fetch.mockRestore();
      queryPreparation.mockRestore();
      vi.unstubAllEnvs();
    }
  }, 45_000);

  it("charges each failed optional Reader attempt before returning a recoverable error", async () => {
    const config = { url: "https://api.openai.com/v1", model: "gpt-4o-mini", apiKey: "fixture-key" };
    const cache = openCompletionCache(undefined);
    const host = new QaHostTaskState();
    const fetch = vi.spyOn(globalThis, "fetch").mockImplementation(async () => Response.json({}, { status: 503 }));
    try {
      const upgrade = cachedChat(config, requireQaModelPricing(config.url, config.model), cache, 1, 450, true)(host, "reader", true);
      await expect(upgrade("system", "upgraded evidence")).rejects.toBeInstanceOf(QaChatError);
      expect(fetch).toHaveBeenCalledTimes(4);
      expect(cache.stats.failed_attempts).toBe(4);
      const ledger = host.provider.phases.reader!;
      expect(ledger).toMatchObject({ coldApiCalls: 4, failedAttempts: 4, settledUsd: ledger.reservedUsd });
      expect(ledger.settledUsd).toBeGreaterThan(0);
      expect(cache.stats.estimated_usd).toBe(ledger.settledUsd);
    } finally {
      fetch.mockRestore();
      cache.close();
    }
  }, 20_000);
});
