import process from "node:process";
import { runSourceSnapshotCommand } from "./source-snapshot/command.js";
import { runMergeLongMemEvalCommand } from "./merge.js";
import { parseFlags, type ParsedFlags } from "./cli-options.js";
import { runAuthorizeExtractionCommand } from "./extraction-authority/command.js";
import { runSelectExtractionTargetCommand } from "./target-selection/command.js";
import { runDiagnosticLoopCommand } from "./diagnostic-loop/command.js";
import { runEmitEmbeddingCacheOverlayCommand } from
  "./emit-embedding-cache-overlay/command.js";
import { runProviderPreflightCommand } from "./provider-preflight/command.js";
import { peelExtractionFillLazyFlags } from "./extraction-fill/lazy-field-flags.js";
import { peelExtractionBatchFlags } from "./extraction-fill/batch-flags.js";
import { runBatchCampaignCommand } from "./extraction-fill/campaign-command.js";
import { runOpenAiBatchCommand } from "./openai-batch/command.js";
import {
  runExtractionFillCommand,
  runFetchLocomoCommand,
  runFetchLongMemEval,
  runLocomoCommand,
  runLongMemEvalCommand,
  runRecallEvalCommand
} from "./cli-commands.js";
import { runWp1MeasurementClosureCli } from
  "../runs/recall-measurement/verifiable-replay/wp1-measurement-closure-cli.js";
import { runManifestQaCommand } from "./manifest-qa/command.js";
import { runPreproduceManifestCommand } from "./preproduce-manifest/command.js";

const HELP_TEXT = `alaya-bench-runner — daemon-attached benchmark harness

Operator benches are LongMemEval-S (\`s\`) and LoCoMo. Dataset files still
include oracle|s|m; \`s\` is the operator bench.

Usage:
  alaya-bench-runner source-snapshot prepare --snapshot <db> --data-dir-root <isolated-dir> --limit N --recorded-at <ISO> [--offset N] [--data-dir <path>] [--pinned-meta-root <path>] [--producer-commit <full-sha>]
    Opt-in persona successor: --attribution-policy longmemeval-question-local-persona-v1 --parent-snapshot <sealed-db>; requires the official dataset pin, complete parent membership, fresh output and later recorded time.
  alaya-bench-runner source-snapshot query-input --offset N --question-id <id> [--data-dir <path>] [--attribution-policy longmemeval-question-local-persona-v1]
    Provider-free original query item for retained request identity; persona context is task-local, not authenticated human identity.
  alaya-bench-runner source-snapshot inspect --snapshot <db> --question-id <id> --query <text> [--max-results N] [--max-pages N]
  alaya-bench-runner fetch-longmemeval [--variant oracle|s|m] [--data-dir <path>] [--force]
  alaya-bench-runner longmemeval [--variant oracle|s|m] [--limit N] [--offset N] [--concurrency N] [--embedding disabled|env] [--embedding-provider openai|local_onnx] [--policy-shape stress|chat] [--simulate-report none|always-used|gold-only|mixed] [--expected-reconciliation-basis rule_only|garden_llm] [--qa] [--data-dir <path>] [--snapshot-out <db>] [--data-dir-root <path>] [--pinned-meta-root <path>] [--history-root <path>]
    --qa  end-to-end QA accuracy (answer-LLM + LLM-judge over delivered recall). OFF by default. ON => 2 provider chat calls/question (costs money). Needs ALAYA_QA_PROVIDER_URL / ALAYA_QA_API_KEY / ALAYA_QA_MODEL; optional ALAYA_QA_JUDGE_MODEL.
    --expected-reconciliation-basis  fail before question execution unless the daemon attests the requested effective decision basis.
  alaya-bench-runner fetch-locomo [--data-dir <path>] [--force]
  alaya-bench-runner locomo [--limit N] [--offset N] [--embedding disabled|env] [--embedding-provider openai|local_onnx] [--edge-plane] [--data-dir <path>] [--history-root <path>]
    --edge-plane  drain the BULK_ENRICH edge pass before recall (cumulative modes only). OFF by default to keep embedding ON/OFF corpora comparable.
  alaya-bench-runner merge-longmemeval --shards <dir1> <dir2> ... --variant <v> --history-root <path> [--concurrency N]
  alaya-bench-runner extraction-fill [--extraction-source-packing session-statements] [--variant oracle|s|m] [--limit N] [--offset N] [--concurrency N] [--extraction-initial-concurrency N] [--question-batch-limit N] [--tolerate-provider-task-failures] [--data-dir <path>] [--extraction-cache-root <path>] --extraction-authority <receipt.json> [--extraction-predecessor-authority <receipt.json>] [--extraction-target-selection <receipt.json>] [--pinned-meta-root <path>] [--expansion-spend-approval <json>] [--ingestion-mode precomputed_full]
  alaya-bench-runner authorize-extraction [--variant oracle|s|m] [--limit N] [--offset N] [--question-batch-limit N] [--concurrency N] [--data-dir <path>] [--extraction-cache-root <path>] [--pinned-meta-root <path>] --extraction-action probe|fill|sample --extraction-receipt-out <receipt.json> --extraction-output-token-cap N --extraction-output-token-field max_tokens|max_completion_tokens|maxOutputTokens --extraction-input-price-usd-per-million N --extraction-output-price-usd-per-million N --extraction-max-input-tokens N --extraction-disk-floor-bytes N [--extraction-probe-key <sha256>] [--extraction-sample-keys <file>] [--extraction-source-preflight <report.json>] [--extraction-source-packing session-statements|reference-eight|singleton|complete-source] [--extraction-predecessor-authority <receipt.json>] [--extraction-target-selection <receipt.json>] [--repair-invalid-shards]
  alaya-bench-runner select-extraction-target --variant s --offset 0 --limit 100 --extraction-cache-root <target-root> (--cache-audit-receipt <audit-receipt.json> | --materialization-receipt <receipt.json> | --retired-source-rebuild-operator <operator> | --predecessor-target-selection <receipt.json> --extraction-predecessor-authority <receipt.json> [--adopt-existing-child-target-selection <receipt.json> --adopt-existing-child-authority <receipt.json>]) --target-selection-out <receipt.json> [--data-dir <path>] [--pinned-meta-root <path>]
  alaya-bench-runner recall-eval --snapshot <db> [--embedding-cache-overlay <receipt.json>] [--experiment [--seed-extraction-system-prompt <txt>] [--rebuild-evidence-search-projections] [--warm-derived-snapshot-receipt <json>]] [--variant oracle|s|m] [--limit N] [--offset N] [--concurrency N] [--policy-shape stress|chat] [--data-dir <path>] [--data-dir-root <path>] [--pinned-meta-root <path>] [--history-root <path>]
  alaya-bench-runner emit-embedding-cache-overlay --snapshot <db> --receipt <json>
    Cache-only document embed into a source-bound overlay sidecar. Frozen snapshot stays read-only; recall-eval imports the overlay before scoring.
  alaya-bench-runner diagnostic-loop --work-root <dir> --request-manifest <json> [--mode smoke|run|cache-only|report-only] [--from-phase <phase>] [--snapshot <db>] [--snapshot-out <db>] [--embedding-cache-overlay <receipt.json>] [--canary-unlock <3q-work-root>] [--history-root <path>]
    One resumable cache-only campaign: preflight → authority/cache → extraction proof → snapshot → control/treatment recall → miss ledger → report. Smoke uses the same path including host_worker. Report-only never reruns extraction or recall.
  alaya-bench-runner provider-preflight --mode replay --request-manifest <json>
  alaya-bench-runner provider-preflight --mode probe|probe-sse --provider-route <url> [--model <id>] [--request-profile <probe-profile>]
    Explicit Intern format profiles are diagnostic only; provider support and enforcement are unverified.
  alaya-bench-runner provider-preflight --mode retire-obsolete --extraction-cache-root <dir> --expected-path <dir> --profile <profile> [--confirm-retire]
    Replay requires the canonical sealed request manifest and a credentialless environment. Probe requires credentials and a catalog binding. Retire-obsolete is a path/lock preflight and does not delete.
  alaya-bench-runner extraction-fill --extraction-open-semantics [--generation-task-json <task.json>] --extraction-source-packing complete-source --extraction-preflight-out <new-report.json> [--extraction-preflight-keys <keys.json>] [--extraction-preflight-output-token-cap N]
    Retained-source inspection only. --generation-task-json reads the historical task descriptor; it does not authorize generation.
    Provider-free Step source preparation defaults to 4096 output tokens; an explicit positive safe cap binds its encoded request and quoted bound.
    New conversation extraction uses session-statements. Legacy packings, packet/open-semantic producers and passive overlay selectors are rejected for new work.
  alaya-bench-runner extraction-fill [ordinary fill options] [--extraction-packet-profile <profile.json> | --extraction-open-semantics] [--extraction-preflight-out <new-report.json> --extraction-preflight-keys <keys.json>] --batch-operation prepare|submit|status|resume|recover|import|cancel --batch-limits <json> [--batch-window <name>] [--batch-request-limit N] [--batch-local-job <id> --batch-remote-job <batches/id>]
    Retired packet/open-semantic generations allow only acknowledged-job status/cancel/recover. Other operations are rejected. Retained prices, input/output caps and root spending remain receipt-bound.
  alaya-bench-runner extraction-fill --batch-campaign <manifest.json>
    Runs durable bounded windows until shared scope coverage is complete or a failure needs inspection. Restart uses the same current window. Run as an ordinary foreground process; its state reports the next check time.
  alaya-bench-runner openai-batch --workload source-statements|single-round-qa|official-judge --operation prepare|submit|status|resume|import|cancel|reconcile --work-root <dir> --limits <json> --input <path> [--dataset-kind longmemeval|locomo] [--model <id>] [--endpoint <url>] [--window <name>] [--offset N] [--limit N] [--request-limit N] [--local-job <id> --remote-job <batch_id>] [--output <path>] [--summary-out <path>]
  alaya-bench-runner openai-batch --workload live-mcp --work-root <dir> --spend-cap <json> --input <jsonl> [--output <answered.jsonl>] [--offset N] [--limit N] [--retry-incomplete]
  alaya-bench-runner c54-wp1-measurement-closure [--alaya-root <path>] [--worktree-root <path>] [--output-dir <path>]
    Offline $0 WP1 measurement closure. Writes JSONL/JSON/MD. Does not overwrite EXP2/CF2/D23 sources.
  alaya-bench-runner manifest-qa --manifest <path> --out <dir> [--cohorts panel24,lme60,locomo60] [--question-ids <csv>] [--limit N] [--cache-sqlite <path>] [--usd-cap N] [--task-observation-steps 0..4] [--qa-navigator legacy|thin]
    Official sealed-snapshot cohort QA. Public passage soul.recall + deterministic soul.open_pointer + universal reader. Refuses held-out snapshot paths.
  alaya-bench-runner preproduce-manifest --manifest <in.json> --out-dir <derived-dir> --manifest-out <out.json>
    Offline $0.00 write-side session-structural-relations backfill into derived dev snapshots with updated snapshot_sha256. Refuses held-out paths.
  alaya-bench-runner --help

Variants:
  oracle  longmemeval_oracle (default)
  s       longmemeval_s (operator bench)
  m       longmemeval_m

Exit codes:
  0  success (verdict ok or warn)
  1  verdict = fail (regression)
  2  argument / IO error
`;

/**
 * CLI entry point for the bench-runner binary.
 * Operator benches are LongMemEval-S and LoCoMo.
 */
export async function runCli(argv: ReadonlyArray<string>): Promise<number> {
  if (argv.length === 0 || argv[0] === "--help" || argv[0] === "-h") {
    process.stdout.write(HELP_TEXT);
    return 0;
  }

  const [command, ...rest] = argv;
  if (command === "authorize-extraction") {
    return runAuthorizeExtractionCommand(rest);
  }
  if (command === "select-extraction-target") {
    return runSelectExtractionTargetCommand(rest);
  }
  if (command === "diagnostic-loop") {
    return runDiagnosticLoopCommand(rest);
  }
  if (command === "emit-embedding-cache-overlay") {
    return runEmitEmbeddingCacheOverlayCommand(rest);
  }
  if (command === "provider-preflight") {
    return runProviderPreflightCommand(rest);
  }
  if (command === "extraction-fill") {
    return dispatchExtractionFill(rest);
  }
  if (command === "openai-batch") {
    return runOpenAiBatchCommand(rest);
  }
  if (command === "source-snapshot") return runSourceSnapshotCommand(rest);
  if (command === "c54-wp1-measurement-closure") return runWp1MeasurementClosureCli(rest);
  if (command === "manifest-qa") return runManifestQaCommand(rest);
  if (command === "preproduce-manifest") return runPreproduceManifestCommand(rest);
  const opts = parseCommandFlags(rest);
  if (opts === null) return 2;
  const compatibilityError = commandFlagCompatibilityError(command, opts);
  if (compatibilityError !== null) {
    process.stderr.write(`alaya-bench-runner: ${compatibilityError}\n`);
    return 2;
  }
  return dispatchParsedCommand(command, opts);
}

function commandFlagCompatibilityError(
  command: string | undefined,
  opts: ParsedFlags
): string | null {
  if (opts.extractionGenerationTaskJson !== undefined && command !== "extraction-fill") {
    return "--generation-task-json is only valid for extraction commands";
  }
  if (opts.extractionPredecessorAuthority !== undefined &&
      command !== "extraction-fill") {
    return "--extraction-predecessor-authority is only valid for " +
      "continuation extraction commands";
  }
  if (opts.experiment === true && command !== "recall-eval") {
    return "--experiment is only valid for recall-eval";
  }
  if (opts.tolerateProviderTaskFailures && command !== "extraction-fill") {
    return "--tolerate-provider-task-failures is only valid for extraction-fill";
  }
  if (opts.rebuildEvidenceSearchProjections === true && command !== "recall-eval") {
    return "--rebuild-evidence-search-projections is only valid for recall-eval";
  }
  if (opts.warmDerivedSnapshotReceipt !== undefined && command !== "recall-eval") {
    return "--warm-derived-snapshot-receipt is only valid for recall-eval";
  }
  if (opts.embeddingCacheOverlayReceipt !== undefined && command !== "recall-eval") {
    return "--embedding-cache-overlay is only valid for recall-eval";
  }
  if (opts.seedExtractionSystemPrompt !== undefined && command !== "recall-eval") {
    return "--seed-extraction-system-prompt is only valid for recall-eval";
  }
  if (opts.querySemanticFactorCache !== undefined && command !== "recall-eval") {
    return "--query-semantic-factor-cache is only valid for recall-eval";
  }
  return null;
}

function dispatchExtractionFill(rest: ReadonlyArray<string>): number | Promise<number> {
  if (rest.includes("--batch-campaign")) return runBatchCampaignCommand(rest);
  let peeled;
  let batch;
  try {
    batch = peelExtractionBatchFlags(rest);
    peeled = peelExtractionFillLazyFlags(batch.rest);
  } catch (err) {
    process.stderr.write(
      `alaya-bench-runner: ${err instanceof Error ? err.message : String(err)}\n`
    );
    return 2;
  }
  const opts = parseCommandFlags(peeled.rest);
  if (opts === null) return 2;
  const compatibilityError = commandFlagCompatibilityError("extraction-fill", opts);
  if (compatibilityError !== null) {
    process.stderr.write(`alaya-bench-runner: ${compatibilityError}\n`);
    return 2;
  }
  return runExtractionFillCommand(opts, undefined, peeled.lazy, batch.batch);
}

function parseCommandFlags(rest: ReadonlyArray<string>): ParsedFlags | null {
  try {
    return parseFlags(rest);
  } catch (err) {
    process.stderr.write(
      `alaya-bench-runner: ${err instanceof Error ? err.message : String(err)}\n`
    );
    return null;
  }
}

function dispatchParsedCommand(
  command: string | undefined,
  opts: ParsedFlags
): number | Promise<number> {
  switch (command) {
    case "fetch-longmemeval":
      return runFetchLongMemEval(opts);
    case "longmemeval":
      return runLongMemEvalCommand(opts);
    case "fetch-locomo":
      return runFetchLocomoCommand(opts);
    case "locomo":
      return runLocomoCommand(opts);
    case "merge-longmemeval":
      return runMergeLongMemEvalCommand(opts);
    case "recall-eval":
      return runRecallEvalCommand(opts);
    default:
      process.stderr.write(
        `alaya-bench-runner: unknown command '${command ?? ""}'\n${HELP_TEXT}`
      );
      return 2;
  }
}
