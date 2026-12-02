import type { RequestBudget } from "@do-soul/alaya-protocol";
import { CoreError } from "../../shared/errors.js";
import type { OrdinaryLanguageCompileInput } from "../conditional-field/query/compile-query.js";
import type { RequestActualCost } from "./request-cost-ledger.js";

export type {
  RequestActualCost
} from "./request-cost-ledger.js";

export interface ConditionalFieldExecutionReceipt {
  readonly schema_version: 1;
  readonly workspace_id: string;
  readonly requested_budget: RequestBudget;
  readonly compile_input: Omit<OrdinaryLanguageCompileInput, "memory" | "relations" | "query_id">;
  readonly query_id: string;
  readonly interpretation_id: string;
  readonly snapshot_id: string;
  readonly interpretation_clock: string;
  readonly actual?: RequestActualCost;
  readonly query_preparation?: import("@do-soul/alaya-protocol").SourceSemanticQueryPreparation;
  readonly bridge_query_preparations?: Readonly<Record<string, import("@do-soul/alaya-protocol").SourceSemanticQueryPreparation>>;
  readonly task_delivery_receipt?: import("@do-soul/alaya-protocol").TaskDeliveryReceipt;
  readonly verified_scope_certificate?: import("@do-soul/alaya-protocol").ScopeCertificate;
  readonly verified_session?: import("@do-soul/alaya-protocol").RecallTaskEvidenceContext["session"];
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
  delivery: VerifiedRecallDelivery | undefined
): void {
  if (execution === undefined) return;
  const receipt = delivery?.task_delivery_receipt ?? execution.task_delivery_receipt;
  const session = delivery === undefined ? execution.verified_session : delivery.verified_session;
  Object.assign(execution, settled,
    receipt === undefined ? {} : { task_delivery_receipt: receipt },
    delivery === undefined && session === undefined ? {} : { verified_session: session });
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
