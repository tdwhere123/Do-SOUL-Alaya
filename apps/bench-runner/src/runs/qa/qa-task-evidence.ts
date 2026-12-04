import {
  CallerTaskContractInputSchema, TaskDeliveryReceiptSchema,
  type CallerTaskContractInput, type TaskDeliveryReceipt
} from "@do-soul/alaya-protocol";
import type { QaChatFn } from "./qa-chat.js";
import { parseQaReply } from "./qa-harness.js";
import { asPublicRecord, buildQaSourceRecallArgs, collectPublicQaEvidence, type QaDeliveredCandidate } from "./qa-public-recall.js";
import { buildQaTaskProposals } from "./qa-task-evidence-proposals.js";

const CONTRACT_SYSTEM = [
  'Interpret the Question alone. Return JSON {"status":"ordinary"} for descriptive, preference, recommendation, and other questions needing no formal evidence operation. Otherwise return {"status":"contract","contract":{...}}.',
  'Set objective:{kind:"exact_count"|"at_least_k"|"enumerate"|"latest"|"open_qa"} and threshold_k inside an at_least_k objective. For distinct counts or lists set identity_sort:{kind:"entity"|"event_instance"}, {kind:"holder_item_class",holders:[names]}, or {kind:"recurrence_slot",projection:"weekday"} for distinct weekdays.',
  'Use latest for a changing value or status. Leave as_of_iso unset for host clock binding. Use open_qa for extensive totals, temporal order or duration, strict named-person attribution, or linked premises. For a time window set temporal_requirement:{kind:"within_window",start_iso,end_iso,interpretation_clock} using the supplied clock. Omit if unresolved.',
  'For a specific named person’s own facts, actions, or opinions set subject_requirement:"attributed_match" and target_subject to the exact name in the Question. For jointly required conditions use premise_goals with goal_id, predicate, and shared join_vars and output_vars. For two dated endpoints use endpoint_order 0 and 1.',
  'Set allowed_realization_states to what the question qualifies: "realized_current", "realized_historical", and/or "planned_or_hypothetical". Completed actions exclude plans. Include plans when requested. Do not answer the question or supply evidence, scope, or revision fields.'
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
  const parsed = CallerTaskContractInputSchema.safeParse({
    ...raw, contract_version: 1, task_revision: "qa-task-1",
    declared_scope: { domain_id: "recall-open", scope_kind: "open_corpus" }
  });
  if (!parsed.success) return { status: "invalid_contract" };
  const contract = parsed.data;
  if (contract.query_digest !== undefined || contract.query_tokens !== undefined ||
      (contract.subject_requirement === "attributed_match" &&
        (contract.target_subject === undefined || !input.question.includes(contract.target_subject)))) {
    return { status: "invalid_contract" };
  }
  if (contract.objective.kind === "latest" && contract.objective.as_of_iso !== undefined) {
    return { status: "contract", contract: { ...contract, objective: { kind: "latest" } } };
  }
  return { status: "contract", contract };
}

interface QaTaskEvidenceInput extends QuestionContractInput {
  readonly delivered: readonly QaDeliveredCandidate[];
  readonly runRecall: (args: Record<string, unknown>) => Promise<unknown>;
}

export interface QaTaskEvidenceOutcome {
  readonly status: "ordinary" | "invalid_contract" | "no_valid_proposals" | "transport_error" | "invalid_receipt" | "attached" | "chat_error";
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

export async function runQaTaskEvidence(input: QaTaskEvidenceInput): Promise<{
  readonly outcome: QaTaskEvidenceOutcome;
  readonly attached?: AttachedEvidence;
}> {
  const { question, questionDate, isoClock, chat, delivered } = input;
  const interpreted = await interpretQaTaskContract({ question, questionDate, isoClock, chat });
  if (interpreted.status !== "contract") return { outcome: qaTaskEvidenceOutcome(interpreted.status) };
  const { contract } = interpreted;
  const built = await buildQaTaskProposals({ contract, question, questionDate, delivered, chat });
  const proposalStats = {
    rejected_before_transport: built.rejectedBeforeTransport, dropped_invalid_rows: built.droppedInvalidRows,
    downgraded_temporal_count: built.downgradedTemporalCount
  };
  if (built.proposals.length === 0) return { outcome: qaTaskEvidenceOutcome("no_valid_proposals", proposalStats) };

  const attempt = { ...proposalStats, attempted: true, proposals_submitted: built.proposals.length };
  let response: unknown;
  try {
    response = await input.runRecall({
      ...buildQaSourceRecallArgs(question, 16, isoClock),
      task_evidence: {
        mode: "select", contract, observation_proposals: built.proposals,
        ...(built.equality.length === 0 ? {} : { equality_proposals: built.equality }),
        ...(built.difference.length === 0 ? {} : { difference_proposals: built.difference }),
        max_observation_steps: 0, max_source_bytes: 65_536, max_delivery_bytes: 65_536
      }
    });
  } catch (error) {
    return { outcome: qaTaskEvidenceOutcome("transport_error", {
      ...attempt, error: error instanceof Error ? error.message : String(error)
    }) };
  }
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
