import { z } from "zod";
import { AlayaError } from "@do-soul/alaya-protocol";
import type { OpenAiBatchOperation } from "../../runs/openai-batch/contract.js";
import { matchFlagToken, nextIndex, parseNonNegativeInt, parsePositiveInt, readRequiredFlagValue } from "../options/flag-values.js";

export type OpenAiBatchWorkload =
  | "source-statements"
  | "single-round-qa"
  | "official-judge"
  | "live-mcp";

export interface OpenAiBatchCliOptions {
  readonly workload: OpenAiBatchWorkload;
  readonly operation?: OpenAiBatchOperation;
  readonly workRoot: string;
  readonly inputPath?: string;
  readonly limitsPath?: string;
  readonly spendCapPath?: string;
  readonly outputPath?: string;
  readonly summaryPath?: string;
  readonly datasetKind?: "longmemeval" | "locomo";
  readonly model?: string;
  readonly endpoint?: string;
  readonly responseFormat?: "json_schema" | "json_object";
  readonly window?: string;
  readonly offset?: number;
  readonly limit?: number;
  readonly requestLimit?: number;
  readonly reconcile?: { readonly localJob: string; readonly remoteJob: string };
  readonly retryIncomplete?: boolean;
}

const WorkloadSchema = z.enum(["source-statements", "single-round-qa", "official-judge", "live-mcp"]);
const OperationSchema = z.enum(["prepare", "submit", "status", "resume", "import", "cancel", "reconcile"]);

const VALUE_FLAGS = [
  "--workload",
  "--operation",
  "--work-root",
  "--input",
  "--limits",
  "--spend-cap",
  "--output",
  "--summary-out",
  "--dataset-kind",
  "--model",
  "--endpoint",
  "--response-format",
  "--window",
  "--offset",
  "--limit",
  "--request-limit",
  "--local-job",
  "--remote-job"
] as const;

export function parseOpenAiBatchCliArgs(args: readonly string[]): OpenAiBatchCliOptions {
  const values = new Map<string, string>();
  let retryIncomplete = false;

  for (let index = 0; index < args.length; index += 1) {
    const token = args[index]!;
    if (token === "--retry-incomplete") {
      retryIncomplete = true;
      continue;
    }
    const flag = VALUE_FLAGS.find((name) => matchFlagToken(token, name));
    if (flag === undefined) {
      throw new AlayaError("VALIDATION", `openai-batch: unknown argument '${token}'`);
    }
    if (values.has(flag)) {
      throw new AlayaError("VALIDATION", `openai-batch: ${flag} provided more than once`);
    }
    values.set(flag, readRequiredFlagValue(args, index, token, flag, `${flag} requires a value`));
    index = nextIndex(index, token);
  }

  const workloadRaw = values.get("--workload");
  const workloadParsed = WorkloadSchema.safeParse(workloadRaw);
  if (!workloadParsed.success) {
    throw new AlayaError(
      "VALIDATION",
      "openai-batch requires --workload source-statements|single-round-qa|official-judge|live-mcp"
    );
  }
  const workRoot = values.get("--work-root");
  if (workRoot === undefined) {
    throw new AlayaError("VALIDATION", "openai-batch requires --work-root <dir>");
  }

  const localJob = values.get("--local-job");
  const remoteJob = values.get("--remote-job");
  if ((localJob === undefined) !== (remoteJob === undefined)) {
    throw new AlayaError("VALIDATION", "openai-batch reconciliation requires both --local-job and --remote-job");
  }
  const datasetKindRaw = values.get("--dataset-kind");
  if (datasetKindRaw !== undefined && datasetKindRaw !== "longmemeval" && datasetKindRaw !== "locomo") {
    throw new AlayaError("VALIDATION", "--dataset-kind must be longmemeval or locomo");
  }
  const formatRaw = values.get("--response-format");
  if (formatRaw !== undefined && formatRaw !== "json_schema" && formatRaw !== "json_object") {
    throw new AlayaError("VALIDATION", "--response-format must be json_schema or json_object");
  }

  const workload = workloadParsed.data;
  if (workload === "live-mcp") {
    if (values.get("--spend-cap") === undefined || values.get("--input") === undefined) {
      throw new AlayaError("VALIDATION", "openai-batch --workload live-mcp requires --spend-cap <json> and --input <jsonl>");
    }
  } else {
    const opParsed = OperationSchema.safeParse(values.get("--operation"));
    if (!opParsed.success || values.get("--limits") === undefined) {
      throw new AlayaError(
        "VALIDATION",
        "openai-batch requires --operation prepare|submit|status|resume|import|cancel|reconcile and --limits <json>"
      );
    }
    if (opParsed.data === "reconcile" && localJob === undefined) {
      throw new AlayaError("VALIDATION", "--operation reconcile requires --local-job and --remote-job");
    }
  }

  const offset = parseNonNegativeInt(values.get("--offset"), "--offset");
  const limit = parsePositiveInt(values.get("--limit"), "--limit");
  const requestLimit = parsePositiveInt(values.get("--request-limit"), "--request-limit");
  const window = values.get("--window");
  const op = values.get("--operation");
  const inputPath = values.get("--input");
  const limitsPath = values.get("--limits");
  const spendCapPath = values.get("--spend-cap");
  const outputPath = values.get("--output");
  const summaryPath = values.get("--summary-out");
  const model = values.get("--model");
  const endpoint = values.get("--endpoint");

  return {
    workload,
    workRoot,
    ...(op === undefined ? {} : { operation: OperationSchema.parse(op) }),
    ...(inputPath === undefined ? {} : { inputPath }),
    ...(limitsPath === undefined ? {} : { limitsPath }),
    ...(spendCapPath === undefined ? {} : { spendCapPath }),
    ...(outputPath === undefined ? {} : { outputPath }),
    ...(summaryPath === undefined ? {} : { summaryPath }),
    ...(datasetKindRaw === undefined ? {} : { datasetKind: datasetKindRaw }),
    ...(model === undefined ? {} : { model }),
    ...(endpoint === undefined ? {} : { endpoint }),
    ...(formatRaw === undefined ? {} : { responseFormat: formatRaw }),
    ...(window === undefined ? {} : { window }),
    ...(offset === undefined ? {} : { offset }),
    ...(limit === undefined ? {} : { limit }),
    ...(requestLimit === undefined ? {} : { requestLimit }),
    ...(localJob === undefined ? {} : { reconcile: { localJob, remoteJob: remoteJob! } }),
    ...(retryIncomplete ? { retryIncomplete: true } : {})
  };
}
