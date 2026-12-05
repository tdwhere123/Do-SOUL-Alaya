import {
  GardenClaimTaskRequestSchema,
  GardenCompleteTaskRequestSchema,
  GardenListPendingTasksRequestSchema,
  SoulApplyOverrideRequestSchema,
  SoulEmitCandidateSignalRequestSchema,
  SoulExploreGraphRequestSchema,
  SoulBatchReviewEdgeProposalsRequestSchema,
  SoulListPendingEdgeProposalsRequestSchema,
  SoulListPendingProposalsRequestSchema,
  SoulMemorySearchRequestSchema,
  SoulOpenPointerRequestSchema,
  SoulProposeEdgeRequestSchema,
  SoulProposeMemoryUpdateRequestSchema,
  SoulReportContextUsageRequestSchema,
  SoulCaptureHostSessionRequestSchema,
  SoulResolveRequestSchema,
  SoulReviewMemoryProposalRequestSchema,
  SoulInterpretationRequestSchema
} from "@do-soul/alaya-protocol";

export interface ProviderNeutralSchema<T = unknown> {
  parse(input: unknown): T;
}

export interface SoulToolSpec {
  readonly name: string;
  readonly description: string;
  readonly parametersSchema: ProviderNeutralSchema;
}

const emitCandidateSignalDescription =
  "WHEN: you observe a new durable signal worth memorizing — a preference, decision, constraint, handoff, conflict, synthesis, or evidence anchor. Emit a candidate memory signal so the governance loop can promote it to a durable proposal. Optional source_delivery_ids must reference recorded recall deliveries in the current trusted context. Use first-class source_memory_refs, supersedes_refs, exception_to_refs, contradicts_refs, and incompatible_with_refs when the signal should propose graph edges; do not put those graph hints only in raw_payload. (Language-agnostic. 当你检测到需要记忆的偏好、决定、约束、冲突或证据时，请触发此工具)";

export const SOUL_RECALL_CALLER_GUIDANCE = Object.freeze([
  'Start with soul.recall `{"query": "..."}`.',
  "For conversation passages (`source_evidence`), you must omit `dimension` and `domain_tags` or pass null. A non-null dimension or non-empty tag list filters curated `memory_entry` metadata and excludes all `source_evidence` rows. Omit `scope_class` or pass null unless deliberately restricting to one scope (`project`, `global_domain`, `global_core`).",
  [
    'Optional caller coordinates on soul.recall use `{"query": "...", "query_coordinates": {"question_time": {"intervals": [{"start": "YYYY-MM-DD", "end": "YYYY-MM-DD"}]}, "evidence_conditions": [{"statement": "...", "speaker": "user", "anchors": ["..."]}], "evidence_relation": "derived"}}`.',
    "Include `question_time` (up to 32 closed UTC date intervals as soft preferences on source event time) when dated, and `evidence_conditions` (1–4 independent fact demands with `speaker` `\"user\"` or `\"assistant\"` and up to 8 verbatim substring `anchors` from `query`, adding `\"evidence_relation\": \"derived\"` when combining multiple facts for multi-fact, comparison, or aggregation questions) when the question depends on specific facts; keep `query` close to the user's original wording so anchors match verbatim.",
    "`interpretation_proposal` is host replay only. Callers must never pass `interpretation_proposal`, place `question_time` at top level, or place `interpretation_clock` inside `query_coordinates`. The daemon binds the query digest and clock."
  ].join(" "),
  "Check source_time on source results and opened pointers. When span.content_complete is false (or target.span.content_complete in full view), continue with soul.open_pointer({\"delivery_id\": \"...\", \"label\": \"R01\", \"start_offset\": span.content_end}). For context around a short turn, request adjacent_turns: 1 (or 2) for checked preceding and succeeding rounds in the same session.",
  "When a listed member_index entry has a needed date, item, or detail, open it via soul.open_pointer({\"delivery_id\": \"...\", \"label\": \"R17\", \"adjacent_turns\": 2}) (or member_index[i].source_target when present). When a source reveals a bridge clue or entity, or coverage across sessions is incomplete, keep earlier evidence and issue a focused follow-up soul.recall.",
  "For structured task-evidence verification, pass `include_issued_spans: true` on `soul.recall` or `soul.open_pointer` (`\"full\"` or `\"passage\"` `response_view`) to receive server-issued slice-pinned `issued_spans` (`sp_<16hex>_S1..Sk`), then pass `task_evidence.observation_proposals` (citing `delivery_id`+`label` or `source_target`, `mention_span_id`, and optional `exposure_start_byte`/`exposure_end_byte`), `task_evidence.equality_proposals`, and `task_evidence.difference_proposals` on follow-up `soul.recall`; the daemon resolves and binds them server-side against SQLite. Set `task_evidence.contract.target_subject` with `subject_requirement: \"attributed_match\"`, optional `task_evidence.bridge_hints` (`{query_hint, bridge_tokens}`) for cross-source hops, and optional `task_evidence.max_delivery_bytes` to size the recalled page budget."
]);

export const soulToolDefs: readonly SoulToolSpec[] = [
  {
    name: "soul.recall",
    description: [
      ...SOUL_RECALL_CALLER_GUIDANCE,
      "Recall prior memory as an index with milligrades, completeness, unknown-cause claims, and a delivery id. Use `response_view: \"compact\"` (lossless) or `\"passage\"` (wider 6,000 B page budget with coverage, gaps, shared qualifiers, and handles). Pass `include_issued_spans: true` on `\"full\"` or `\"passage\"` view to attach slice-pinned `issued_spans` (`sp_<16hex>_S1..Sk`) for `task_evidence` proposals (`observation_proposals`, `equality_proposals`, `difference_proposals`). `max_results` defaults to 10 across all views (pass an explicit `max_results` up to 24 in passage view for broad sweeps). Pass `index.continuation` (or top-level `continuation`) back for the next page. `since`/`until` are hard time filters; `recent_turn` is ignored; page 1 may add `member_index` (`in_pool` follows later; `statement_ids` optional)."
    ].join("\n"),
    parametersSchema: SoulMemorySearchRequestSchema
  },
  {
    name: "soul.open_pointer",
    description:
      "Open a recalled object by `object_id`, a passage/`member_index` entry by `{\"delivery_id\":\"...\",\"label\":\"R01\",\"start_offset\":0}`, or `source_target` (`{root_kind,root_id,source_version,content_digest,evidence_object_id}`, omitting `workspace_id`/`kind`/`span`). Pass `response_view: \"passage\"` for passage coverage, gaps, and checked adjacent labels, and `include_issued_spans: true` on `\"full\"` or `\"passage\"` view to receive server-issued slice-pinned `issued_spans` (`sp_<16hex>_S1..Sk`) on opened slices and adjacent turns. When `content_complete === false`, pass `content_end` as `start_offset` instead of `0`; do not reopen `content_start === 0` with `content_complete === true`. Never pass a source `root_id` in `object_id`. Use `adjacent_turns` (1 or 2 on each side) or `adjacent_before` and `adjacent_after` (each 0–4, sum at most 4) for neighboring rounds. Use `adjacent_window: \"byte_budget\"` with a source or label, offset zero or omitted, and explicit `byte_budget` (1–6144) for up to 32 checked adjacent turns sharing the anchor budget. Omit all adjacent turn counts in this mode. Legacy byte_budget is at most 65536. Check `source_time` and keep prior evidence across follow-up `soul.recall`. Read-only.",
    parametersSchema: SoulOpenPointerRequestSchema
  },
  {
    name: "soul.emit_candidate_signal",
    description: emitCandidateSignalDescription,
    parametersSchema: SoulEmitCandidateSignalRequestSchema
  },
  {
    name: "soul.propose_memory_update",
    description:
      "WHEN: a durable memory update or source privacy deletion needs governance review. Submit a pending memory update or privacy_erase proposal; this does not directly mutate storage. An accepted privacy_erase irreversibly removes the source closure. Optional source_delivery_ids must reference recorded recall deliveries in the current trusted context.",
    parametersSchema: SoulProposeMemoryUpdateRequestSchema
  },
  {
    name: "soul.review_memory_proposal",
    description:
      "WHEN: a human reviewer has explicitly approved or rejected a pending memory update or privacy erase proposal. Record the decision with an explicit governance trace; accepting privacy_erase irreversibly removes the source closure, while rejecting it does not erase. Requires reviewer_identity so the review record names who approved or rejected the change.",
    parametersSchema: SoulReviewMemoryProposalRequestSchema
  },
  {
    name: "soul.list_pending_proposals",
    description:
      "WHEN: you need to present the pending governance queue to the reviewer (read-only) before calling soul.review_memory_proposal. List proposals in the pending state for a workspace.",
    parametersSchema: SoulListPendingProposalsRequestSchema
  },
  {
    name: "soul.propose_edge",
    description:
      "WHEN: a human or attached agent wants to propose a memory graph relation for review. This creates a pending edge proposal only; it does not write durable memory. Accepted proposals mint a governed path relation.",
    parametersSchema: SoulProposeEdgeRequestSchema
  },
  {
    name: "soul.list_pending_edge_proposals",
    description:
      "WHEN: you need to inspect pending memory graph relation proposals before review. Read-only; filters by edge_type, confidence, trigger source, and time.",
    parametersSchema: SoulListPendingEdgeProposalsRequestSchema
  },
  {
    name: "soul.batch_review_edge_proposals",
    description:
      "WHEN: a reviewer has explicitly accepted or rejected pending edge proposals. Accepting mints a governed path relation through the path-relation service.",
    parametersSchema: SoulBatchReviewEdgeProposalsRequestSchema
  },
  {
    name: "soul.apply_override",
    description:
      "WHEN: the user explicitly says the current assumption, tool, or behavior is wrong and must be replaced for this run. Apply an immediate session-only correction.",
    parametersSchema: SoulApplyOverrideRequestSchema
  },
  {
    name: "soul.explore_graph",
    description:
      "WHEN: you need 1-hop graph neighbors of an existing memory entry to ground related context. Inspect memory path-relation neighbors. Read-only; does not create or mutate relations.",
    parametersSchema: SoulExploreGraphRequestSchema
  },
  {
    name: "soul.report_context_usage",
    description:
      "WHEN: you used recalled memory in your answer and need to close the delivery loop. Report whether recalled context for a delivery was used, skipped, or not applicable. Supports delivered-vs-used trust state. Usage trust weight is server-derived: a self-reported usage is always treated as automatic attribution and carries the lower path-plasticity weight. Usage feedback only: `turn_index`, `turn_digest` and `source_observed_at` are deprecated and ignored; capture messages with soul.capture_host_session.",
    parametersSchema: SoulReportContextUsageRequestSchema
  },
  {
    name: "soul.capture_host_session",
    description:
      "WHEN: after each turn (or with any window of the conversation) so Alaya retains the host conversation as source. Send each message with its host-stable `message_id`, its `position` in the conversation `container` (`scope` + `id`), `role` (user/assistant), `content`, `completeness` (complete or excerpt) and honest `fidelity`; add `host_reported_at` when the host knows the message time. Set `semantic_dependencies: []` when the host establishes a complete message has no external prerequisites (or list explicit prerequisite references), and omit it when unknown or excerpted. Re-sending an already captured `message_id` is idempotent only when body and metadata (including `host_reported_at` and `semantic_dependencies`) match; changing body or dependency metadata for the same `message_id` is a conflict. Set `closes_tail` when the conversation has no further message for now.",
    parametersSchema: SoulCaptureHostSessionRequestSchema
  },
  {
    name: "soul.resolve",
    description:
      "WHEN: a recalled pointer carries a `staged_warnings` entry and you have decided how to handle it (confirm / reject / correct / stale / defer / not_relevant). Resolve a staged warning attached to a recall result. `confirm` activates a draft claim_form (draft -> active); `reject` archives a non-draft claim_form or records the dismissal for a memory_entry; `correct` records the corrected proposition (downstream consumers pick it up from the audit row); `stale` transitions an active memory_entry to dormant; `defer` creates a deferred obligation that expires at `defer_until`; `not_relevant` records the dismissal without mutating the target. delivery_id MUST be the same delivery_id soul.recall returned for the pointer being resolved.",
    parametersSchema: SoulResolveRequestSchema
  },
  {
    name: "soul.interpretation",
    description:
      "WHEN: you have authorized sources and want host-owned interpretation operations with explicit phase accounting. Initial query-conditioned access may prepare an embedding through the configured runtime before its read snapshot. prepare_source binds an existing source and catalog. propose publishes an unreviewed interpretation as evidence, without creating memory or relation truth. invalidate archives one exact interpretation with a caller-supplied error basis and provenance, retaining history and raw source even if replacement fails. prepare_query admits original-query-bound semantics and discovers bounded descriptors; original navigation is prepared first, and an optional access_hint adds one supplemental navigation that never replaces the original task or semantic support. reason admits correspondence and executes conditional computation, requiring accepts_unreviewed_conditional_results. recall delivers opt-in library evidence and complete conditional proofs from frozen preparation, without replacing soul.recall. Missing sources or semantics remain unavailable; language drafts and semantic generation occur outside this tool; local inference and external embedding attempts are reported separately. soul.report_context_usage is not an interpretation delivery loop.",
    parametersSchema: SoulInterpretationRequestSchema
  },
  {
    name: "garden.list_pending_tasks",
    description:
      "WHEN: you have spare capacity (idle between user turns, or operator asks to flush the garden queue) and the operator has set garden compute provider_kind=host_worker so the host CLI agent is the worker. List Garden background tasks pending for this workspace. Read-only. Use before garden.claim_task to scope what work the host can pick up. (当 garden compute 模式为 host_worker 时，CLI agent 在空闲间隙先 list 再 claim 抢任务)",
    parametersSchema: GardenListPendingTasksRequestSchema
  },
  {
    name: "garden.claim_task",
    description:
      "WHEN: a pending Garden task should be picked up by this host (atomic claim). Returns already_claimed when another worker already grabbed it. The host (Codex / Claude Code / similar attached CLI agent) then runs its own sub-agent extraction on the task payload and posts the result back via garden.complete_task. Abandoned claims are reclaimed automatically after a stale timeout, so don't claim more than you'll actually run.",
    parametersSchema: GardenClaimTaskRequestSchema
  },
  {
    name: "garden.complete_task",
    description:
      "WHEN: the host finished its task work and is reporting the result back. Only the agent target that claimed the task can complete it. Candidate signals in the result_envelope flow into the same governance review queue host agents use via soul.emit_candidate_signal — they are NOT durable memory writes.",
    parametersSchema: GardenCompleteTaskRequestSchema
  }
];
