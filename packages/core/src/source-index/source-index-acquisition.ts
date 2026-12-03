import {
  EVIDENCE_CONDITION_LIMITS, type FieldContractSha256, type SourceIndexAcquisitionInput, type SourceIndexAcquisitionResult,
  type SourceIndexScopeAdmission, type SourceSemanticNominationOccurrence, type SourceSemanticResourceBudget,
  type SourceIndexQueryCapacity
} from "@do-soul/alaya-protocol";
import { validateInput, WITNESSED_SOURCE_INDEX_ROOT_CEILING } from "./source-index-acquisition-input.js";
import { quoteStatementAssociation, type EvidenceDemands } from "./statement-association.js";
import { quoteStatementParetoExchange } from "./statement-pareto-exchange.js";
import { VECTOR_COST, acquisitionEnvelopeAndInputCaptureCost } from "./acquisition-prices.js";
import type { SourcePreferenceRetention } from "./question-time-preference.js";
import type { SourceIndexAcquisitionObserver } from "./acquisition-observation.js";
import { AcquisitionQuery } from "./acquisition-query.js";
import type { AcquisitionRepository } from "./condition-vector-discovery.js";
import {
  ACQUISITION_CHANNEL_NOT_REQUESTED, assertAcquisitionControl, capturePreparedSourceQuery, prepareSourceQuery,
  type SourceAcquisitionChannelControl
} from "./source-index-query-preparation.js";

/** Snapshot nomination coordinator. prepareQuery runs before the caller-owned read snapshot;
 * nominate runs inside it. Neither creates a snapshot lease.
 * Nomination does not run inference, read bodies, select delivery packages or publish public receipts.
 * Observation facts stay in this producer so they can be captured before candidate loss; they are not a second policy.
 */
export class SourceIndexAcquisition {
  /** Disabled-channel receipts; not infrastructure unavailability. Named consumers: nominate/prepareQuery/assertControl. */
  public static readonly channelNotRequested = ACQUISITION_CHANNEL_NOT_REQUESTED;

  /** Planning quotation of envelope and input capture. Not a debit. Named consumer: acquireRoute. */
  public static quoteEnvelopeAndInputCapture = acquisitionEnvelopeAndInputCaptureCost;

  public static assertControl = assertAcquisitionControl;
  public static capturePreparedQuery = capturePreparedSourceQuery;
  public static prepareQuery = prepareSourceQuery;

  public constructor(private readonly repository: AcquisitionRepository, private readonly sha256: FieldContractSha256) {}

  /** Ordinary acquisition is funded by its bounded native reads, not a delivery page's remainder.
   * The conservative ordering bound permits every comparison of the inspected roots;
   * receipts still report only executed debits. Native guards can refuse on their own bounds.
   */
  public static quoteAllowanceBudget(input: Omit<SourceIndexAcquisitionInput, "budget">,
    native: SourceIndexQueryCapacity): SourceSemanticResourceBudget {
    const captured = SourceIndexAcquisition.quoteEnvelopeAndInputCapture({ navigation: input.navigation_text,
      vector: input.vector, max_roots: input.allowance.max_roots }, native.budget);
    const windows = native.vector_windows;
    const association = quoteStatementAssociation(input.allowance.max_roots, windows, native.dimensions);
    const pareto = quoteStatementParetoExchange(input.allowance.max_roots, EVIDENCE_CONDITION_LIMITS.max_conditions);
    return {
      work_units: native.budget.work_units + captured.work_units + native.resources.work
        + VECTOR_COST.ordering_work + windows * (VECTOR_COST.validation_per_dimension * native.dimensions
          + VECTOR_COST.lookup_work + VECTOR_COST.replacement_work + VECTOR_COST.rank_work)
        + windows * windows * VECTOR_COST.comparison_work + association.work_units + pareto.work_units,
      memory_bytes: native.budget.memory_bytes + captured.memory_bytes + native.resources.memory_bytes
        + VECTOR_COST.ordering_bytes + windows * (VECTOR_COST.replacement_bytes
          + VECTOR_COST.key_bytes_per_character * native.root_key_bytes + VECTOR_COST.rank_bytes + VECTOR_COST.ordering_reference_bytes)
        + association.memory_bytes + pareto.memory_bytes
    };
  }

  /** Private comparison producer: real captured pages, not observer diagnostics. */
  public captureNative(input: SourceIndexAcquisitionInput, admitScope: SourceIndexScopeAdmission,
    view: "original" | "hint", grouped: boolean, control: SourceAcquisitionChannelControl, observer?: SourceIndexAcquisitionObserver) {
    validateInput(input, admitScope, grouped ? 128 : 16);
    const retained: SourceSemanticNominationOccurrence[] = [];
    const progress = { lexical: 0, vector: 0 };
    const query = new AcquisitionQuery(this.repository, this.sha256, input, admitScope, control,
      observer, { view, grouped, retained, progress });
    const result = query.run(grouped);
    return { result, retained, progress, ...query.capturedNative() };
  }

  /** Runtime capture retains every admitted occurrence before root occupancy is projected.
   * The caller owns the snapshot and the returned inventory's lifetime. Statement-key association runs
   * only on request for the original view, whose budget must include `quoteStatementAssociation`;
   * its keys yield coverage only for supplied evidence statements.
   */
  public nominateWithWitness(input: SourceIndexAcquisitionInput, admitScope: SourceIndexScopeAdmission,
    view: "original" | "hint" = "original", observer?: SourceIndexAcquisitionObserver, associate?: EvidenceDemands,
    preferenceRetention?: SourcePreferenceRetention, observationSourceId?: string, indexMembers = 0,
    funding: "allowance" | "request" = "allowance", ordinaryResidual = false) {
    validateInput(input, admitScope, WITNESSED_SOURCE_INDEX_ROOT_CEILING);
    const retained: SourceSemanticNominationOccurrence[] = [];
    const query = new AcquisitionQuery(this.repository, this.sha256, input, admitScope, undefined,
      observer, { view, grouped: false, retained, progress: { lexical: 0, vector: 0 }, associate: view === "original" ? associate : undefined,
        ...(view === "original" && preferenceRetention !== undefined ? { preferenceRetention } : {}), observationSourceId,
        indexMembers: view === "original" ? indexMembers : 0, funding, ordinaryResidual: view === "original" && ordinaryResidual });
    const result = query.run();
    return { result, witness: retained, ...(indexMembers > 0 && view === "original" ? { index_members: query.indexMembers } : {}),
      ...(query.questionTimeOrder === undefined ? {}
      : { question_time_order: query.questionTimeOrder }),
      ...(query.agreedHeadPrefix === undefined ? {} : { question_time_agreed_prefix: query.agreedHeadPrefix }),
      ...(query.association === undefined ? {} : { association: query.association }),
      ...(query.prepaidBaseBytes === undefined ? {} : { prepaid_base_bytes: query.prepaidBaseBytes }) };
  }

  public nominate(input: SourceIndexAcquisitionInput, admitScope: SourceIndexScopeAdmission,
    control?: SourceAcquisitionChannelControl, observer?: SourceIndexAcquisitionObserver): SourceIndexAcquisitionResult {
    validateInput(input, admitScope);
    const capturedControl = control;
    SourceIndexAcquisition.assertControl({ control: capturedControl, vector: input.vector, navigation: input.navigation_text });
    const captured = { ...input, allowance: { ...input.allowance }, budget: { ...input.budget } };
    return new AcquisitionQuery(this.repository, this.sha256, captured, admitScope, capturedControl, observer).run();
  }
}
