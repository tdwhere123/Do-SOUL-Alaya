import type {
  RecallPolicy,
  OpenSemanticFactorFormationCapture,
  QueryOsfSemanticCompletenessReceipt,
  SoulRecallHostContext,
  TaskObjectSurface
} from "@do-soul/alaya-protocol";
import type {
  ConditionalFieldRecallParams,
  NodeStrategy,
  RecallDiagnosticCapture
} from "@do-soul/alaya-core";

export type RecallBoundSideEffectMode = "production_mcp" | "benchmark";

type BoundRecallFieldOptions = Pick<ConditionalFieldRecallParams,
  "pageBudget" | "queryText" | "interpretationClock" | "since" | "until" |
  "continuation" | "cancelled" | "budget" | "enumeration_policy" | "result_kind_view" | "cap_contracts" |
  "task_evidence" | "response_view" |
  "protocol_version" | "supported_result_kinds" | "supports_source_evidence" |
  "supports_product_updates"
>;

type BoundRecallTimeFilter = Readonly<{
  readonly since?: string | null;
  readonly until?: string | null;
  readonly field?: "created_at" | "last_used_at";
}>;

export type BoundRecallInvokeParams = BoundRecallFieldOptions & Readonly<{
  readonly taskSurface: Readonly<TaskObjectSurface>;
  readonly workspaceId: string;
  readonly strategy: NodeStrategy;
  readonly runId?: string | null;
  readonly policyOverride?: Readonly<RecallPolicy>;
  readonly timeFilter?: BoundRecallTimeFilter;
  readonly hostContext?: Readonly<SoulRecallHostContext>;
  readonly activeConstraintsCap?: number | null;
  readonly referenceTime?: string;
  readonly querySemanticFactorFormationCapture?: Readonly<OpenSemanticFactorFormationCapture>;
  readonly querySemanticFactorCompletenessReceipt?: Readonly<QueryOsfSemanticCompletenessReceipt>;
  readonly diagnosticCapture?: RecallDiagnosticCapture;
  readonly snapshotDigest?: string;
}>;

export type InvokeBoundRecallParams<TRecallResult> = BoundRecallFieldOptions & Readonly<{
  /** Caller label only; not forwarded and not a delivery or ACK switch. */
  readonly sideEffectMode: RecallBoundSideEffectMode;
  readonly recallService: {
    recall(params: BoundRecallInvokeParams): Promise<TRecallResult>;
  };
  readonly taskSurface: Readonly<TaskObjectSurface>;
  readonly workspaceId: string;
  readonly runId?: string | null;
  readonly policyOverride: Readonly<RecallPolicy>;
  readonly strategy?: NodeStrategy;
  readonly timeFilter?: BoundRecallTimeFilter;
  readonly hostContext?: Readonly<SoulRecallHostContext>;
  readonly activeConstraintsCap?: number | null;
  readonly referenceTime?: string;
  readonly querySemanticFactorFormationCapture?: Readonly<OpenSemanticFactorFormationCapture>;
  readonly querySemanticFactorCompletenessReceipt?: Readonly<QueryOsfSemanticCompletenessReceipt>;
  readonly diagnosticCapture?: RecallDiagnosticCapture;
  readonly snapshotDigest?: string;
}>;

// sideEffectMode is a required caller label. This wrapper does not branch on it
// and does not set defer_delivery or ACK. Production MCP uses runProductionBoundRecall;
// the bench handle records delivery separately. Scoring identity is not established here.
// Embedding warmup hold annotation is applied by the daemon RecallService proxy.
export async function invokeBoundRecall<TRecallResult>(
  params: InvokeBoundRecallParams<TRecallResult>
): Promise<TRecallResult> {
  void params.sideEffectMode;
  return await params.recallService.recall({
    taskSurface: params.taskSurface,
    workspaceId: params.workspaceId,
    strategy: params.strategy ?? "chat",
    runId: params.runId,
    policyOverride: params.policyOverride,
    ...(params.timeFilter === undefined ? {} : { timeFilter: params.timeFilter }),
    ...(params.hostContext === undefined ? {} : { hostContext: params.hostContext }),
    ...(params.referenceTime === undefined ? {} : { referenceTime: params.referenceTime }),
    ...(params.querySemanticFactorFormationCapture === undefined ? {} : {
      querySemanticFactorFormationCapture: params.querySemanticFactorFormationCapture
    }),
    ...(params.querySemanticFactorCompletenessReceipt === undefined ? {} : {
      querySemanticFactorCompletenessReceipt: params.querySemanticFactorCompletenessReceipt
    }),
    ...(params.diagnosticCapture === undefined ? {} : { diagnosticCapture: params.diagnosticCapture }),
    ...(params.snapshotDigest === undefined ? {} : { snapshotDigest: params.snapshotDigest }),
    ...(params.pageBudget === undefined ? {} : { pageBudget: params.pageBudget }),
    ...(params.queryText === undefined ? {} : { queryText: params.queryText }),
    ...(params.interpretationClock === undefined ? {} : { interpretationClock: params.interpretationClock }),
    ...(params.since === undefined ? {} : { since: params.since }),
    ...(params.until === undefined ? {} : { until: params.until }),
    ...(params.continuation === undefined ? {} : { continuation: params.continuation }),
    ...(params.cancelled === undefined ? {} : { cancelled: params.cancelled }),
    ...(params.budget === undefined ? {} : { budget: params.budget }),
    ...(params.enumeration_policy === undefined ? {} : { enumeration_policy: params.enumeration_policy }),
    ...(params.cap_contracts === undefined ? {} : { cap_contracts: params.cap_contracts }),
    ...(params.result_kind_view === undefined ? {} : { result_kind_view: params.result_kind_view }),
    ...(params.task_evidence === undefined ? {} : { task_evidence: params.task_evidence }),
    ...(params.response_view === undefined ? {} : { response_view: params.response_view }),
    ...(params.protocol_version === undefined ? {} : { protocol_version: params.protocol_version }),
    ...(params.supported_result_kinds === undefined
      ? {}
      : { supported_result_kinds: params.supported_result_kinds }),
    ...(params.supports_source_evidence === undefined
      ? {}
      : { supports_source_evidence: params.supports_source_evidence }),
    ...(params.supports_product_updates === undefined
      ? {}
      : { supports_product_updates: params.supports_product_updates }),
    activeConstraintsCap: params.activeConstraintsCap ?? null
  });
}
