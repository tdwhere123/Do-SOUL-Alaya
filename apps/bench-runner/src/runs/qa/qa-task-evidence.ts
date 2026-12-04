import {
  CallerTaskContractInputSchema, TASK_EVIDENCE_MAX_CALLER_COVERAGE, TaskDeliveryReceiptSchema,
  type CallerTaskContractInput, type CallerTaskEvidenceRequest, type TaskDeliveryReceipt
} from "@do-soul/alaya-protocol";
import type { QaChatFn } from "./qa-chat.js";
import type { optionalQaStep } from "./qa-host-task-state.js";
import { parseQaReply } from "./qa-harness.js";
import { asPublicRecord, buildQaSourceRecallArgs, collectPublicQaEvidence, type QaDeliveredCandidate } from "./qa-public-recall.js";
import { buildQaTaskProposals } from "./qa-task-evidence-proposals.js";
import { qaPointerAddress } from "./qa-open-state.js";

const CONTRACT_SYSTEM = [
  'Interpret the Question alone. Top-level "status" must be "ordinary" or "contract". Return {"status":"ordinary"} when no formal counting, enumeration, latest-state update, numeric total, time window, or linked-premise check is needed. Otherwise return {"status":"contract","contract":{...}}. Use "open_qa" and "latest" only as "contract.objective.kind", never as top-level "status".',
  'Inside "contract", "objective" has only "kind", plus "threshold_k" only when "kind":"at_least_k". Valid examples: {"kind":"exact_count"} and {"kind":"at_least_k","threshold_k":1}. Never use "at_least_k" as a key or add extra keys to "objective". Other kinds are "enumerate", "latest", and "open_qa". Use "exact_count" for any "How many..." question; for distinct counts or lists set identity_sort:{kind:"entity"|"event_instance"}, {kind:"holder_item_class",holders:[names]}, or {kind:"recurrence_slot",projection:"weekday"} for distinct weekdays (such as days per week).',
  'Use latest for a changing value or status. Leave as_of_iso unset for host clock binding. Use open_qa only for extensive numeric totals, temporal order or duration, or linked premises. For a resolved time window, set "temporal_requirement" with exactly "kind":"within_window", "start_iso", "end_iso", and "interpretation_clock" copied from ISO clock. Omit "temporal_requirement" if the window or ISO clock is unavailable.',
  '"subject_requirement" must be a string, never an object. Its only allowed strings are "any" and "attributed_match". Never put a person\'s name in "subject_requirement". For first-person or general questions use "any" or omit it, and omit "target_subject". For a contract targeting a specific proper person name appearing verbatim in the Question, use "subject_requirement":"attributed_match","target_subject":"<Exact Person Name>". Never put pronouns ("I","me","my") or generic noun phrases (such as "one of my relatives" or "research paper") in "target_subject".',
  'Named-person template: {"status":"contract","contract":{"objective":{"kind":"enumerate"},"subject_requirement":"attributed_match","target_subject":"<Exact Person Name>","allowed_realization_states":["realized_current","realized_historical"]}}',
  'For jointly required conditions use "premise_goals" with "goal_id", "predicate", "join_vars", and "output_vars". For two dated endpoints use "endpoint_order":0 and "endpoint_order":1.',
  '"allowed_realization_states" must always be a JSON array of 1–3 strings from ["realized_current","realized_historical","planned_or_hypothetical"], even for a single state (e.g. ["realized_current"]). Completed actions exclude plans. Include plans when requested. Do not answer the question or supply evidence, scope, or revision fields.'
].join("\n");

interface QuestionContractInput {
  readonly question: string;
  readonly questionDate: string;
  readonly isoClock?: string;
  readonly chat: QaChatFn;
}

async function interpretQaTaskContract(input: QuestionContractInput): Promise<
  { status: "ordinary" | "invalid_contract" } | { status: "contract"; contract: CallerTaskContractInput }
> {
  const reply = parseQaReply(await input.chat(CONTRACT_SYSTEM,
    `Question: ${input.question}\nCurrent date: ${input.questionDate}${input.isoClock === undefined ? "" : `\nISO clock: ${input.isoClock}`}`,
    { maxOutputTokens: 280 }));
  if (reply?.status === "ordinary") return { status: "ordinary" };
  const raw = asPublicRecord(reply?.contract);
  if (reply?.status !== "contract" || raw === undefined) return { status: "invalid_contract" };
  const temporal = asPublicRecord(raw.temporal_requirement);
  const bindClock = temporal?.kind === "within_window" && temporal.interpretation_clock === undefined && input.isoClock !== undefined;
  const parsed = CallerTaskContractInputSchema.safeParse({
    ...raw, contract_version: 1, task_revision: "qa-task-1",
    ...(bindClock ? { temporal_requirement: { ...temporal, interpretation_clock: input.isoClock } } : {}),
    declared_scope: { domain_id: "recall-open", scope_kind: "open_corpus" }
  });
  if (!parsed.success) return { status: "invalid_contract" };
  const contract = parsed.data;
  if (contract.query_digest !== undefined || contract.query_tokens !== undefined ||
      (contract.subject_requirement === "attributed_match" &&
        (contract.target_subject === undefined || /^(?:i|me|my)$/iu.test(contract.target_subject) ||
          !input.question.includes(contract.target_subject)))) {
    return { status: "invalid_contract" };
  }
  if (contract.objective.kind === "latest" && contract.objective.as_of_iso !== undefined) {
    return { status: "contract", contract: { ...contract, objective: { kind: "latest" } } };
  }
  return { status: "contract", contract };
}

interface QaTaskEvidenceInput extends QuestionContractInput {
  readonly maxObservationSteps?: number;
  readonly proposalChat?: QaChatFn;
  readonly budgetGuard?: typeof optionalQaStep;
  readonly delivered: readonly QaDeliveredCandidate[];
  readonly runRecall: (args: Record<string, unknown>) => Promise<unknown>;
}

export interface QaTaskEvidenceOutcome {
  readonly status: "ordinary" | "invalid_contract" | "no_valid_proposals" | "transport_error" | "invalid_receipt" | "attached" | "chat_error" | "budget_exhausted";
  readonly attempted: boolean;
  readonly proposals_submitted: number;
  readonly rejected_before_transport: number;
  readonly dropped_invalid_rows: number;
  readonly downgraded_temporal_count: number;
  readonly accepted_observations: number | null;
  readonly recoverable_observations: number | null;
  reader_synthesis_consumed: boolean;
  withheld_reason?: string;
  readonly error?: string;
}

export function qaTaskEvidenceOutcome(
  status: QaTaskEvidenceOutcome["status"], detail: Partial<Omit<QaTaskEvidenceOutcome, "status">> = {}
): QaTaskEvidenceOutcome {
  return {
    status, attempted: false, proposals_submitted: 0, rejected_before_transport: 0,
    dropped_invalid_rows: 0, downgraded_temporal_count: 0, accepted_observations: null,
    recoverable_observations: null, reader_synthesis_consumed: false, ...detail
  };
}

interface AttachedEvidence {
  readonly contract: CallerTaskContractInput;
  readonly receipt: TaskDeliveryReceipt;
  readonly passages: readonly QaDeliveredCandidate[];
}

function callerCoverage(delivered: readonly QaDeliveredCandidate[]): NonNullable<CallerTaskEvidenceRequest["caller_coverage"]> {
  const handles = new Map<string, NonNullable<CallerTaskEvidenceRequest["caller_coverage"]>[number]>();
  for (const passage of delivered) {
    if (passage.pinned !== true) continue;
    const slot = qaPointerAddress(passage);
    const address = slot !== undefined ? { delivery_id: slot.deliveryId, label: slot.label } :
      passage.sourceTarget === undefined ? undefined : { source_target: passage.sourceTarget };
    if (address === undefined) continue;
    for (const fragment of passage.fragments ?? []) {
      if (fragment.exposureSpanId === undefined || fragment.slicePin === undefined) continue;
      handles.set(fragment.slicePin, { ...address, exposure_span_id: fragment.exposureSpanId,
        exposure_start_byte: fragment.startByte, exposure_end_byte: fragment.endByte });
      if (handles.size === TASK_EVIDENCE_MAX_CALLER_COVERAGE) return [...handles.values()];
    }
  }
  return [...handles.values()];
}

export async function runQaTaskEvidence(input: QaTaskEvidenceInput): Promise<{
  readonly outcome: QaTaskEvidenceOutcome;
  readonly attached?: AttachedEvidence;
}> {
  const { question, questionDate, isoClock, chat, delivered } = input;
  const guard = input.budgetGuard ?? (async (run) => await run());
  const steps = input.maxObservationSteps ?? 0;
  const interpreted = await guard(() => interpretQaTaskContract({ question, questionDate, isoClock, chat }));
  if (interpreted === "budget_exhausted") return { outcome: qaTaskEvidenceOutcome(interpreted) };
  if (interpreted.status === "invalid_contract" || (interpreted.status === "ordinary" && steps === 0)) {
    return { outcome: qaTaskEvidenceOutcome(interpreted.status) };
  }
  const contract = interpreted.status === "contract" ? interpreted.contract : CallerTaskContractInputSchema.parse({
    task_revision: "qa-task-1", objective: { kind: "open_qa" },
    declared_scope: { domain_id: "recall-open", scope_kind: "open_corpus" }
  });
  const built = interpreted.status === "ordinary"
    ? { proposals: [], equality: [], difference: [], rejectedBeforeTransport: 0, droppedInvalidRows: 0, downgradedTemporalCount: 0 }
    : await guard(() => buildQaTaskProposals({ contract, question, questionDate, delivered, chat: input.proposalChat ?? chat }));
  if (built === "budget_exhausted") return { outcome: qaTaskEvidenceOutcome(built) };
  const proposalStats = {
    rejected_before_transport: built.rejectedBeforeTransport, dropped_invalid_rows: built.droppedInvalidRows,
    downgraded_temporal_count: built.downgradedTemporalCount
  };
  if (built.proposals.length === 0 && steps === 0) return { outcome: qaTaskEvidenceOutcome("no_valid_proposals", proposalStats) };

  const attempt = { ...proposalStats, attempted: true, proposals_submitted: built.proposals.length };
  let response: unknown;
  try {
    response = await guard(() => input.runRecall({
      ...buildQaSourceRecallArgs(question, 16, isoClock),
      task_evidence: {
        mode: "select", contract, observation_proposals: built.proposals,
        ...(built.equality.length === 0 ? {} : { equality_proposals: built.equality }),
        ...(built.difference.length === 0 ? {} : { difference_proposals: built.difference }),
        ...(steps > 0 ? { caller_coverage: callerCoverage(delivered) } : {}),
        max_observation_steps: steps, max_source_bytes: 65_536, max_delivery_bytes: 65_536
      }
    }));
  } catch (error) {
    return { outcome: qaTaskEvidenceOutcome("transport_error", {
      ...attempt, error: error instanceof Error ? error.message : String(error)
    }) };
  }
  if (response === "budget_exhausted") return { outcome: qaTaskEvidenceOutcome(response, proposalStats) };
  const page = asPublicRecord(response);
  const parsed = TaskDeliveryReceiptSchema.safeParse(page?.task_delivery_receipt);
  if (!parsed.success || parsed.data.task_revision !== contract.task_revision) {
    return { outcome: qaTaskEvidenceOutcome("invalid_receipt", {
      ...attempt, error: parsed.success ? "Task revision mismatch" : "Missing or malformed public task receipt"
    }) };
  }
  const receipt = parsed.data;
  if (receipt.delivery_id !== page?.delivery_id) {
    return { outcome: qaTaskEvidenceOutcome("invalid_receipt", { ...attempt, error: "Task receipt delivery ID mismatch" }) };
  }
  const rejected = new Set(receipt.rejected_observation_proposals?.map((row) => row.observation_id));
  return {
    outcome: qaTaskEvidenceOutcome("attached", {
      ...attempt,
      accepted_observations: receipt.within_wire_budget || receipt.rejected_observation_proposals !== undefined
        ? built.proposals.filter(({ observation_id }) => !rejected.has(observation_id)).length : null,
      recoverable_observations: receipt.recoverable_observation_ids.length
    }),
    attached: { contract, receipt, passages: collectPublicQaEvidence(response).passages }
  };
}
