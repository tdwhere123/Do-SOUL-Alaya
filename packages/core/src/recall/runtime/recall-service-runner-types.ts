import type {
  AssociationCapContract,
  BoundedActiveConstraintsResult,
  ClaimDemand,
  Continuation,
  EnumerationPolicy,
  PayloadContinuationRequest,
  QueryInterpretationProposal,
  RecallPolicy,
  RecallTargetKind,
  RequestBudget,
  ResultKindView,
  SoulRecallHostContext,
  TaskObjectSurface
} from "@do-soul/alaya-protocol";
import type { NodeStrategy } from "../../conversation/task-surface-builder.js";
import type { ObserverReaders } from "../conditional-field/observers/observe.js";
import type { RecallTimeFilter } from "./recall-service-helpers.js";
import type {
  RecallServiceDependencies
} from "./recall-service-types.js";
import type { RecallReadSnapshotPort } from "./recall-read-snapshot.js";

export type RecallDiagnosticCapture = "answer_features" | "packet_trace";

/** Work and memory already debited by the caller's trusted proposal admission. */
export type RecallAdmissionCost = Readonly<{ work_units: number; memory_bytes: number; native_bytes: number }>;

export type ConditionalFieldRecallRequest = Readonly<{
  readonly prepared_query?: Awaited<ReturnType<typeof import("../../source-index/source-index-acquisition.js").SourceIndexAcquisition.prepareQuery>> & {
    readonly bridge_routes?: Readonly<Record<string, Readonly<{
      readonly vector: import("@do-soul/alaya-protocol").SourceIndexQueryVector;
      readonly receipt: import("@do-soul/alaya-protocol").SourceSemanticQueryPreparation;
    }>>>;
    readonly bridge_preflight_cost?: import("@do-soul/alaya-protocol").BridgePreflightCost;
  };
  readonly requested_budget?: RequestBudget;
  readonly delivery_context?: string;
  readonly delivery_budget?: NonNullable<import("@do-soul/alaya-protocol").QueryView["delivery_budget"]>;
  /** Internal surface codec: selection remains owned by the shared field projection. */
  /** Private diagnostics observe an executed fit, never decide or pay for it. */
  readonly observe_page_fit?: (fit: import("./recall-page-fit.js").RecallPageFit & { readonly codec_invocations: number }) => void;
  /** Private, bounded pre-commit evidence; previews can include source text. */
  readonly observe_page_attempt?: (capture: () => import("./recall-page-fit.js").RecallPageAttempt) => void;
  /** Private diagnostics observe the completed native navigation, without choosing it. */
  readonly observe_navigation?: (capture: () => import("./native-navigation-projection.js").NativeNavigationObservation) => void;
  /** Optional request-local measurements, excluded from retained or digested input. */
  readonly task_work_counters?: import("../observation/task-evidence-work-counters.js").TaskEvidenceWorkCounters;
  /** Private field-admission evidence, outside retained state and request identity. */
  readonly observe_source_association?: (capture: () => StatementAssociationRetentionObservation) => void;
  readonly encode_page?: (index: import("@do-soul/alaya-protocol").InformationIndex,
    previews: ReadonlyMap<string, string>, metadata: Readonly<Record<string, import("./recall-service-results.js").RecallSourceMetadata>>,
    meter: import("@do-soul/alaya-protocol").SourceSemanticResourceLedger) => unknown;
  readonly workspace_id: string;
  readonly query_text: string;
  readonly budget: RequestBudget;
  readonly snapshot_id: string;
  readonly interpretation_clock: string;
  readonly as_of: string;
  readonly expires_at: string;
  readonly lifetime_now?: string;
  readonly readers: ObserverReaders;
  readonly since?: string;
  readonly until?: string;
  readonly time_field?: "created_at" | "last_used_at";
  readonly dimension_filter?: readonly string[];
  readonly domain_tag_filter?: readonly string[];
  readonly continuation?: Continuation | null;
  readonly cancelled?: boolean;
  readonly authorized_scopes?: readonly string[] | null;
  /** Library lease restriction; native nomination must stay within this source. */
  readonly source_id?: string;
  /** Prepared access hint for discovery only; never proof or rank. */
  readonly access_hint?: string;
  readonly governance?: BoundedActiveConstraintsResult;
  readonly enumeration_policy?: EnumerationPolicy;
  readonly result_kind_view?: ResultKindView;
  readonly interpretation_proposal?: QueryInterpretationProposal;
  readonly payload_continuation?: PayloadContinuationRequest;
  readonly cap_contracts?: readonly AssociationCapContract[];
  readonly claim_demands?: readonly ClaimDemand[];
  readonly protocol_version?: number;
  readonly supported_result_kinds?: readonly RecallTargetKind[];
  readonly supports_source_evidence?: boolean;
  readonly supports_product_updates?: boolean;
  readonly response_view?: "full" | "compact" | "passage";
  readonly task_evidence?: import("@do-soul/alaya-protocol").RecallTaskEvidenceContext;
}>;

export interface RecallExecutionParams {
  /** Live caller capability, excluded from captured domain data and Worker payloads. */
  readonly abortSignal?: AbortSignal;
  readonly continuation?: Continuation | null;
  readonly defer_delivery?: boolean;
  readonly proposal_admission_cost?: RecallAdmissionCost;
  readonly taskSurface: Readonly<TaskObjectSurface>;
  readonly workspaceId: string;
  readonly strategy: NodeStrategy;
  readonly runId?: string | null;
  readonly policyOverride?: Readonly<RecallPolicy>;
  readonly timeFilter?: RecallTimeFilter;
  readonly hostContext?: Readonly<SoulRecallHostContext>;
  readonly activeConstraintsCap?: number | null;
  readonly referenceTime?: string;
  readonly querySemanticFactorFormationCapture?: Readonly<
    import("@do-soul/alaya-protocol").OpenSemanticFactorFormationCapture
  >;
  readonly querySemanticFactorCompletenessReceipt?: Readonly<
    import("@do-soul/alaya-protocol").QueryOsfSemanticCompletenessReceipt
  >;
  readonly diagnosticCapture?: RecallDiagnosticCapture;
  // Artifact provenance may outlive a working copy; live readers own the runtime pin.
  readonly snapshotDigest?: string;
  readonly enumeration_policy?: EnumerationPolicy;
  readonly result_kind_view?: ResultKindView;
  readonly interpretation_proposal?: QueryInterpretationProposal;
  readonly payload_continuation?: PayloadContinuationRequest;
  readonly cap_contracts?: readonly AssociationCapContract[];
  readonly claim_demands?: readonly ClaimDemand[];
  readonly protocol_version?: number;
  readonly supported_result_kinds?: readonly RecallTargetKind[];
  readonly supports_source_evidence?: boolean;
  readonly supports_product_updates?: boolean;
  readonly response_view?: "full" | "compact" | "passage";
  readonly task_evidence?: import("@do-soul/alaya-protocol").RecallTaskEvidenceContext;
}

export interface RecallExecutionContext {
  readonly dependencies: RecallServiceDependencies;
  readonly now: () => string;
  readonly readSnapshot?: RecallReadSnapshotPort;
  readonly buildDefaultPolicy: (
    strategy: NodeStrategy,
    taskSurfaceRef: string,
    capturedAt: string
  ) => Readonly<RecallPolicy>;
}
import type { StatementAssociationRetentionObservation } from "../../source-index/statement-association.js";
