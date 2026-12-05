import {
  CallerTaskContractInputSchema, TASK_EVIDENCE_MAX_CALLER_COVERAGE, TaskDeliveryReceiptSchema, canonicalJson,
  type CallerTaskContractInput, type CallerTaskEvidenceRequest, type TaskDeliveryReceipt
} from "@do-soul/alaya-protocol";
import type { QaChatFn } from "./qa-chat.js";
import type { optionalQaStep } from "./qa-host-task-state.js";
import { parseQaReply } from "./qa-harness.js";
import { asPublicRecord, buildQaSourceRecallArgs, collectPublicQaEvidence, deduplicateQaPassages, type QaDeliveredCandidate } from "./qa-public-recall.js";
import { buildQaTaskProposals, type OptionalFieldDiagnostic, type QaProposalReplyDiagnostic } from "./qa-task-evidence-proposals.js";
import { qaPointerAddress } from "./qa-open-state.js";
import { newlyAcquiredQaTaskPassages } from "./qa-task-passage-novelty.js";

const CONTRACT_SYSTEM = [
  'Interpret the Question alone. Top-level "status" must be "ordinary" or "contract". Return {"status":"ordinary"} when no formal counting, enumeration, latest-state update, numeric total, event date, time window, or linked-premise check is needed. Otherwise return {"status":"contract","contract":{...}}. Use "open_qa" and "latest" only as "contract.objective.kind", never as top-level "status".',
  'Inside "contract", "objective" has only "kind", plus "threshold_k" only when "kind":"at_least_k". Valid examples: {"kind":"exact_count"} and {"kind":"at_least_k","threshold_k":1}. Never use "at_least_k" as a key or add extra keys to "objective". Other kinds are "enumerate", "latest", and "open_qa". Use "exact_count" for any "How many..." question; for distinct counts or lists set identity_sort:{kind:"entity"|"event_instance"}, {kind:"holder_item_class",holders:[names]}, or {kind:"recurrence_slot",projection:"weekday"} for distinct weekdays (such as days per week).',
  'Use latest for a changing value or status, including a person’s destination after a move. Leave as_of_iso unset for host clock binding. Use open_qa for a single dated event ("When did ...?"), extensive numeric totals, temporal order or duration, or linked premises. For a resolved time window, set "temporal_requirement" with exactly "kind":"within_window", "start_iso", "end_iso", and "interpretation_clock" copied from ISO clock. Omit "temporal_requirement" if the window or ISO clock is unavailable.',
  '"subject_requirement" must be a string, never an object. Its only allowed strings are "any" and "attributed_match". Never put a person\'s name in "subject_requirement". For first-person or general questions use "any" or omit it, and omit "target_subject". For a contract targeting a specific proper person name appearing verbatim in the Question, use "subject_requirement":"attributed_match","target_subject":"<Exact Person Name>". Never put pronouns ("I","me","my") or generic noun phrases (such as "one of my relatives" or "research paper") in "target_subject".',
  'For a named-person list, use this enumeration template: {"status":"contract","contract":{"objective":{"kind":"enumerate"},"subject_requirement":"attributed_match","target_subject":"<Exact Person Name>","allowed_realization_states":["realized_current","realized_historical"]}}',
  'For jointly required conditions use "premise_goals" with "goal_id", "predicate", "join_vars", and "output_vars". For two dated endpoints use "endpoint_order":0 and "endpoint_order":1.',
  '"allowed_realization_states" must always be a JSON array of 1–3 strings from ["realized_current","realized_historical","planned_or_hypothetical"], even for a single state (e.g. ["realized_current"]). Completed actions exclude plans. Include plans when requested. Do not answer the question or supply evidence, scope, or revision fields.'
].join("\n");

interface QuestionContractInput {
  readonly question: string;
  readonly questionDate: string;
  readonly isoClock?: string;
  readonly chat: QaChatFn;
}

function asksForOneDatedEvent(question: string, subject: string): boolean {
  const match = /^when\s+did\s+([^?!.]+)\?\s*$/iu.exec(question.trim());
  if (match === null || !match[1]!.toLowerCase().startsWith(subject.toLowerCase() + " ")) return false;
  const predicate = match[1]!.slice(subject.length).trim();
  if (/\b(?:each|all|every|list|both|several|multiple|respectively|dates|times|parties|events|occasions|and|or|two|three|four|five|six|seven|eight|nine|ten|\d+)\b/iu.test(predicate)) return false;
  const lead = /^\p{L}+(?:\s+(?:up|out|off|back|down|to|on|at))*\s+(an?|the|my|his|her|their)\s+/iu.exec(predicate);
  if (lead === null) return false;
  const argument = predicate.slice(lead[0].length)
    .split(/\s+(?:in|on|at|of|to|with|for|during|since|last|next|this|together|yesterday|today)\b/iu, 1)[0]!;
  if (!/^\p{L}[\p{L}\p{M}'’-]*(?:\s+[\p{L}\p{M}'’-]+)*$/u.test(argument)) return false;
  const head = argument.split(/\s+/u).at(-1)!;
  return /^an?$/iu.test(lead[1]!) || (!/(?<!s)s$/iu.test(head) && !/^(?:children|people|men|women)$/iu.test(head));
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
  if (contract.objective.kind === "enumerate" && contract.premise_goals === undefined &&
      contract.target_subject !== undefined && asksForOneDatedEvent(input.question, contract.target_subject)) {
    return { status: "contract", contract: { ...contract, objective: { kind: "open_qa" } } };
  }
  return { status: "contract", contract };
}

interface QaTaskEvidenceInput extends QuestionContractInput {
  readonly maxObservationSteps?: number;
  readonly proposalChat?: QaChatFn;
  readonly budgetGuard?: typeof optionalQaStep;
  readonly delivered: readonly QaDeliveredCandidate[];
  readonly runRecall: (args: Record<string, unknown>) => Promise<unknown>;
  readonly runOpenPointer?: Parameters<typeof newlyAcquiredQaTaskPassages>[3];
  readonly onStepSettled?: (attached: QaAttachedTaskEvidence) => Promise<void>;
}

export interface QaTaskEvidenceOutcome {
  readonly status: "ordinary" | "invalid_contract" | "no_valid_proposals" | "transport_error" | "invalid_receipt" | "attached" | "chat_error" | "budget_exhausted";
  readonly attempted: boolean;
  readonly proposals_submitted: number;
  readonly rejected_before_transport: number;
  readonly dropped_invalid_rows: number;
  readonly downgraded_temporal_count: number;
  readonly optional_field_diagnostics_count: number;
  readonly optional_field_diagnostics_by_reason: Readonly<Partial<Record<OptionalFieldDiagnostic["reason"], number>>>;
  readonly accepted_observations: number | null;
  readonly recoverable_observations: number | null;
  readonly i5_delta_rounds: number;
  readonly i5_delta_submitted: number;
  readonly i5_delta_admitted: number | null;
  readonly open_actions_taken: number;
  readonly proposal_reply_diagnostics: readonly QaProposalReplyDiagnostic[];
  readonly followup_stop_reason?: "budget_exhausted" | "transport_error" | "invalid_receipt";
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
    optional_field_diagnostics_count: 0, optional_field_diagnostics_by_reason: {},
    recoverable_observations: null, i5_delta_rounds: 0, i5_delta_submitted: 0, i5_delta_admitted: 0,
    open_actions_taken: 0, proposal_reply_diagnostics: [], reader_synthesis_consumed: false, ...detail
  };
}

export interface QaAttachedTaskEvidence {
  readonly contract: CallerTaskContractInput;
  readonly receipt: TaskDeliveryReceipt;
  readonly passages: readonly QaDeliveredCandidate[];
}

type ProposalBatch = Pick<Awaited<ReturnType<typeof buildQaTaskProposals>>, "proposals" | "equality" | "difference">;

function appendProposals(prior: ProposalBatch, delta: ProposalBatch): ProposalBatch {
  // Protocol's arrays are independently bounded. Keep all previous operands
  // and only submit edges whose two endpoints fit in the resulting request.
  const proposals = [...prior.proposals, ...delta.proposals].slice(0, 512);
  const ids = new Set(proposals.map(({ observation_id }) => observation_id));
  return {
    proposals,
    equality: [...prior.equality, ...delta.equality].filter(({ left_observation_id, right_observation_id }) =>
      ids.has(left_observation_id) && ids.has(right_observation_id)).slice(0, 512),
    difference: [...prior.difference, ...delta.difference].filter(({ left_observation_id, right_observation_id }) =>
      ids.has(left_observation_id) && ids.has(right_observation_id)).slice(0, 512)
  };
}

type Submission =
  | { readonly status: "attached"; readonly attached: QaAttachedTaskEvidence }
  | { readonly status: "budget_exhausted" | "invalid_receipt" | "transport_error"; readonly error?: string };

function preservesPins(previous: TaskDeliveryReceipt, next: TaskDeliveryReceipt): boolean {
  const operandPins = new Set(next.operand_pins?.map((pin) => canonicalJson(pin)));
  const edgePins = new Set(next.edge_pins?.map((pin) => canonicalJson(pin)));
  return (previous.operand_pins ?? []).every((pin) => operandPins.has(canonicalJson(pin))) &&
    (previous.edge_pins ?? []).every((pin) => edgePins.has(canonicalJson(pin)));
}

async function submitQaTaskEvidence(input: QaTaskEvidenceInput, contract: CallerTaskContractInput, batch: ProposalBatch,
  steps: number, known: readonly QaDeliveredCandidate[]): Promise<Submission> {
  const guard = input.budgetGuard ?? (async (run) => await run());
  const { question, isoClock } = input;
  let response: unknown;
  try {
    response = await guard(() => input.runRecall({
      ...buildQaSourceRecallArgs(question, 16, isoClock),
      task_evidence: {
        mode: "select", contract, observation_proposals: batch.proposals,
        ...(batch.equality.length === 0 ? {} : { equality_proposals: batch.equality }),
        ...(batch.difference.length === 0 ? {} : { difference_proposals: batch.difference }),
        ...(steps > 0 ? { caller_coverage: callerCoverage(known) } : {}),
        max_observation_steps: steps, max_source_bytes: 65_536, max_delivery_bytes: 65_536
      } satisfies CallerTaskEvidenceRequest
    }));
  } catch (error) {
    return { status: "transport_error", error: error instanceof Error ? error.message : String(error) };
  }
  if (response === "budget_exhausted") return { status: response };
  const page = asPublicRecord(response);
  const parsed = TaskDeliveryReceiptSchema.safeParse(page?.task_delivery_receipt);
  if (!parsed.success) return { status: "invalid_receipt", error: "Missing or malformed public task receipt" };
  const receipt = parsed.data;
  if (receipt.task_revision !== contract.task_revision) return { status: "invalid_receipt", error: "Task revision mismatch" };
  if (receipt.delivery_id !== page?.delivery_id) return { status: "invalid_receipt", error: "Task receipt delivery ID mismatch" };
  return { status: "attached", attached: { contract, receipt, passages: collectPublicQaEvidence(response).passages } };
}

function admittedCount(receipt: TaskDeliveryReceipt, proposals: ProposalBatch["proposals"]): number | null {
  if (!receipt.within_wire_budget && receipt.rejected_observation_proposals === undefined) return null;
  const rejected = new Set(receipt.rejected_observation_proposals?.map(({ observation_id }) => observation_id));
  return proposals.filter(({ observation_id }) => !rejected.has(observation_id)).length;
}

function acceptedSpanIds(receipt: TaskDeliveryReceipt, proposals: ProposalBatch["proposals"]): string[] {
  const pinned = new Set(receipt.operand_pins?.map(({ observation_id }) => observation_id));
  const rejected = new Set(receipt.rejected_observation_proposals?.map(({ observation_id }) => observation_id));
  return proposals.filter(({ observation_id }) => pinned.has(observation_id) ||
    (receipt.within_wire_budget && !rejected.has(observation_id))).flatMap((row) => [
    row.mention_span_id, ...(row.supporting_span_ids ?? []),
    ...(row.temporal_reading?.kind === "interval" ? [row.temporal_reading.time_span_id] : [])
  ]);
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
      if (fragment.exposureSpanId === undefined || fragment.slicePin === undefined || handles.has(fragment.slicePin)) continue;
      handles.set(fragment.slicePin, { ...address, exposure_span_id: fragment.exposureSpanId,
        exposure_start_byte: fragment.startByte, exposure_end_byte: fragment.endByte });
      if (handles.size === TASK_EVIDENCE_MAX_CALLER_COVERAGE) return [...handles.values()];
    }
  }
  return [...handles.values()];
}

export async function runQaTaskEvidence(input: QaTaskEvidenceInput): Promise<{
  readonly outcome: QaTaskEvidenceOutcome;
  readonly attached?: QaAttachedTaskEvidence;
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
  const proposalInput = { contract, question, questionDate, chat: input.proposalChat ?? chat };
  const built = interpreted.status === "ordinary" ? undefined
    : await guard(() => buildQaTaskProposals({ ...proposalInput, delivered }));
  if (built === "budget_exhausted") return { outcome: qaTaskEvidenceOutcome(built) };
  const loop = new QaTaskEvidenceLoop(input, contract);
  if (built !== undefined) loop.recordCatalog(built);
  let batch: ProposalBatch = built ?? { proposals: [], equality: [], difference: [] };
  if (batch.proposals.length === 0 && steps === 0) return { outcome: loop.outcome("no_valid_proposals") };

  for (let step = 1; step <= Math.max(1, steps); step++) {
    const result = await loop.submit(batch, steps === 0 ? 0 : 1, step === 1 ? batch.proposals.length : 0);
    if (result.status !== "attached") return loop.finish(result);
    if (loop.deltaRounds === 0 && result.attached.receipt.resource_vector.open_actions_taken > 0 && batch.proposals.length < 512) {
      const novel = await newlyAcquiredQaTaskPassages(
        result.attached.receipt.workspace_id, loop.known, result.attached.passages, input.runOpenPointer
      );
      if (novel.length === 0) {
        loop.retain(result.attached);
        await input.onStepSettled?.(loop.attached!);
        continue;
      }
      const delta = await guard(() => buildQaTaskProposals({
        ...proposalInput, delivered: novel, operandPins: result.attached.receipt.operand_pins,
        operandSpanIds: acceptedSpanIds(result.attached.receipt, batch.proposals),
        delta: { round: step, represented: loop.represented, retained: loop.known, onAttemptAdmitted: () => { loop.deltaRounds = 1; } }
      }));
      loop.retain(result.attached);
      if (delta === "budget_exhausted") {
        await input.onStepSettled?.(loop.attached!);
        return loop.finish({ status: delta });
      }
      loop.recordCatalog(delta);
      if (delta.catalogInspected) loop.deltaRounds = 1;
      const combined = appendProposals(batch, delta);
      const added = combined.proposals.slice(batch.proposals.length);
      if (added.length > 0) {
        const reduced = await loop.submit(combined, 0, added.length);
        if (reduced.status !== "budget_exhausted") {
          loop.deltaSubmitted += added.length;
          const admitted = reduced.status === "attached" ? admittedCount(reduced.attached.receipt, added) : null;
          loop.deltaAdmitted = admitted === null || loop.deltaAdmitted === null ? null : loop.deltaAdmitted + admitted;
        }
        if (reduced.status !== "attached") {
          await input.onStepSettled?.(loop.attached!);
          return loop.finish(reduced);
        }
        loop.retain(reduced.attached);
        batch = combined;
      }
    } else {
      loop.retain(result.attached);
    }
    await input.onStepSettled?.(loop.attached!);
  }
  return loop.finish();
}

class QaTaskEvidenceLoop {
  readonly represented = new Set<string>();
  readonly known: QaDeliveredCandidate[];
  attached?: QaAttachedTaskEvidence;
  deltaRounds = 0;
  deltaSubmitted = 0;
  deltaAdmitted: number | null = 0;
  private readonly diagnostics: QaProposalReplyDiagnostic[] = [];
  private readonly optionalFields: Partial<Record<OptionalFieldDiagnostic["reason"], number>> = {};
  private optionalFieldCount = 0;
  private rejected = 0;
  private dropped = 0;
  private downgraded = 0;
  private submitted = 0;
  private attempted = false;
  private accepted: number | null = null;
  private actions = 0;

  constructor(private readonly input: QaTaskEvidenceInput, private readonly contract: CallerTaskContractInput) {
    this.known = [...input.delivered];
  }

  recordCatalog(catalog: Awaited<ReturnType<typeof buildQaTaskProposals>>): void {
    for (const key of catalog.represented) this.represented.add(key);
    if (catalog.replyDiagnostic !== undefined) this.diagnostics.push(catalog.replyDiagnostic);
    this.rejected += catalog.rejectedBeforeTransport;
    this.dropped += catalog.droppedInvalidRows;
    this.downgraded += catalog.downgradedTemporalCount;
    this.optionalFieldCount += catalog.optionalFieldDiagnostics.length;
    for (const { reason } of catalog.optionalFieldDiagnostics) this.optionalFields[reason] = (this.optionalFields[reason] ?? 0) + 1;
  }

  async submit(batch: ProposalBatch, steps: number, newProposals: number): Promise<Submission> {
    const result = await submitQaTaskEvidence(this.input, this.contract, batch, steps, this.known);
    if (result.status === "budget_exhausted") return result;
    this.attempted = true;
    this.submitted += newProposals;
    if (result.status === "attached") {
      const { receipt } = result.attached;
      this.actions += receipt.resource_vector.open_actions_taken;
      if (this.attached !== undefined && (receipt.workspace_id !== this.attached.receipt.workspace_id ||
          !preservesPins(this.attached.receipt, receipt))) {
        return { status: "invalid_receipt", error: "Task evidence continuation lost previously verified pins" };
      }
      this.accepted = admittedCount(receipt, batch.proposals);
    }
    return result;
  }

  retain(attached: QaAttachedTaskEvidence): void {
    this.known.unshift(...attached.passages);
    const passages = deduplicateQaPassages([...(this.attached?.passages ?? []), ...attached.passages], attached.receipt.workspace_id);
    this.attached = { ...attached, passages };
  }

  outcome(status: QaTaskEvidenceOutcome["status"]): QaTaskEvidenceOutcome {
    return qaTaskEvidenceOutcome(status, {
      attempted: this.attempted, proposals_submitted: this.submitted, rejected_before_transport: this.rejected,
      dropped_invalid_rows: this.dropped, downgraded_temporal_count: this.downgraded,
      optional_field_diagnostics_count: this.optionalFieldCount, optional_field_diagnostics_by_reason: { ...this.optionalFields },
      accepted_observations: this.accepted, recoverable_observations: this.attached?.receipt.recoverable_observation_ids.length ?? null,
      i5_delta_rounds: this.deltaRounds, i5_delta_submitted: this.deltaSubmitted, i5_delta_admitted: this.deltaAdmitted,
      open_actions_taken: this.actions, proposal_reply_diagnostics: this.diagnostics
    });
  }

  finish(stopped?: Exclude<Submission, { status: "attached" }>) {
    const outcome = this.outcome(this.attached === undefined ? (stopped?.status ?? "no_valid_proposals") : "attached");
    return {
      outcome: { ...outcome, followup_stop_reason: this.attached === undefined ? undefined : stopped?.status, error: stopped?.error },
      attached: this.attached
    };
  }
}
