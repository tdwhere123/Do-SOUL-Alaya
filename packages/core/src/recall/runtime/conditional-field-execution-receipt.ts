import type { RequestBudget } from "@do-soul/alaya-protocol";
import { CoreError } from "../../shared/errors.js";
import type { OrdinaryLanguageCompileInput } from "../conditional-field/query/compile-query.js";
import type { RequestActualCost } from "./request-cost-ledger.js";
import { spentRecallRequestWork } from "./request-cost-ledger.js";
import type { RecallAdmissionCost } from "./recall-service-runner-types.js";

export type {
  RequestActualCost
} from "./request-cost-ledger.js";

export interface ConditionalFieldExecutionReceipt {
  readonly schema_version: 1;
  readonly workspace_id: string;
  readonly requested_budget: RequestBudget;
  /** The bank after externally funded reads, before field execution. */
  readonly effective_budget?: RequestBudget;
  readonly admission_cost?: Readonly<{ governance: RecallAdmissionCost; proposal?: RecallAdmissionCost }>;
  readonly reserved_delivery_work?: number;
  readonly compile_input: Omit<OrdinaryLanguageCompileInput, "memory" | "relations" | "query_id">;
  readonly query_id: string;
  readonly interpretation_id: string;
  readonly snapshot_id: string;
  readonly interpretation_clock: string;
  readonly actual?: RequestActualCost;
  readonly query_preparation?: import("@do-soul/alaya-protocol").SourceSemanticQueryPreparation;
  readonly bridge_query_preparations?: Readonly<Record<string, import("@do-soul/alaya-protocol").SourceSemanticQueryPreparation>>;
  readonly task_delivery_receipt?: import("@do-soul/alaya-protocol").TaskDeliveryReceipt;
  readonly task_evidence_work?: Readonly<import("../observation/task-evidence-work-counters.js").TaskEvidenceWorkCounters>;
  readonly verified_scope_certificate?: import("@do-soul/alaya-protocol").ScopeCertificate;
  readonly verified_session?: import("@do-soul/alaya-protocol").RecallTaskEvidenceContext["session"];
  /** Portion of actual.retained_bytes_current owned by the receipt and session. */
  readonly task_delivery_retained_bytes?: number;
  readonly verified_navigation_gains?: import("../observation/task-navigation-settlement.js").NavigationGainProof;
}

/** The host's verified public page, handed to the prepared execution at acknowledgment. */
export type VerifiedRecallDelivery = Readonly<{
  readonly task_delivery_receipt: NonNullable<ConditionalFieldExecutionReceipt["task_delivery_receipt"]>;
  readonly verified_session?: ConditionalFieldExecutionReceipt["verified_session"];
}>;

/** Keep the final page and its session together when the Worker returns its preparation costs. */
export function applyAcknowledgedDelivery(
  execution: ConditionalFieldExecutionReceipt | undefined,
  settled: ConditionalFieldExecutionReceipt | void,
  delivery: VerifiedRecallDelivery | undefined,
  preparedActual?: RequestActualCost
): void {
  if (execution === undefined) return;
  const receipt = delivery?.task_delivery_receipt ?? execution.task_delivery_receipt;
  const session = delivery === undefined ? execution.verified_session : delivery.verified_session;
  const hostActual = execution.actual;
  const { effective_budget, admission_cost, task_delivery_retained_bytes } = execution;
  Object.assign(execution, settled,
    { effective_budget, admission_cost, task_delivery_retained_bytes, reserved_delivery_work: undefined },
    receipt === undefined ? {} : { task_delivery_receipt: receipt },
    delivery === undefined && session === undefined ? {} : { verified_session: session });
  if (hostActual === undefined) return;
  const acknowledgedActual = settled?.actual ?? hostActual;
  const hostWork = Math.max(0, spentRecallRequestWork(hostActual) - spentRecallRequestWork(preparedActual ?? hostActual));
  const hostBytes = Math.max(0, hostActual.charged_retained_bytes - (preparedActual ?? hostActual).charged_retained_bytes);
  if (settled?.actual !== undefined) {
    const hostRetained = hostActual.retained_bytes_current - (preparedActual ?? hostActual).retained_bytes_current;
    recordRecallFinalizationCost(execution, spentRecallRequestWork(acknowledgedActual), hostWork, hostBytes, hostRetained);
  } else {
    Object.assign(execution, { actual: hostActual });
  }
}

/** The same field balance goes to service, public surface and private refusal. */
export function recordRecallFinalizationCost(receipt: ConditionalFieldExecutionReceipt | undefined,
  priorWork: number, work: number, bytes: number, retained = 0): void {
  const actual = receipt?.actual;
  if (actual === undefined || (work === 0 && bytes === 0 && retained === 0)) return;
  Object.assign(receipt!, { actual: {
    ...actual, request_work_units_spent: priorWork + work,
    charged_retained_bytes: actual.charged_retained_bytes + bytes,
    retained_bytes_current: actual.retained_bytes_current + retained,
    phases: { ...actual.phases, payload: { ...actual.phases.payload,
      budget_work: (actual.phases.payload.budget_work ?? 0) + work,
      charged_retained_bytes: actual.phases.payload.charged_retained_bytes + bytes } }
  } });
}

/** Preserve the incurred request receipt through the existing refusal boundary.
 * Daemon/library measured work keeps its own authority (`details.worker`,
 * `details.work`); this only adds Core's request ledger and never replaces,
 * reinterprets or sums an existing snapshot.
 */
export function attachIncurredExecutionReceipt(
  error: unknown, receipt: ConditionalFieldExecutionReceipt
): unknown {
  if (!(error instanceof CoreError) || error.details?.execution_receipt !== undefined) return error;
  return new CoreError(error.code, error.message, {
    ...(error.subCode === undefined ? {} : { subCode: error.subCode }),
    details: { ...(error.details ?? {}), execution_receipt: receipt },
    cause: error
  });
}
