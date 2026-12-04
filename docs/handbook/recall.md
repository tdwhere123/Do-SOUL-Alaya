# Recall

Live Recall contract (invariant §32). Recall executes synchronously and **provider-free**: zero LLM calls, on-demand embedding generation, or query-time index backfill. Code in `packages/core/src/recall/` and `packages/protocol/src/recall/` is the authoritative schema and implementation reference.

## Fallible interpretation and task use

Source records, navigation observations, conditional support (`Q`, `H_s`, `C`), and consumer utility hold non-interchangeable authority ([invariants §12](invariants.md)). Structural admission and derivation never certify fidelity or world truth; server-internal state never substitutes for reader-visible closure (`K_D`); unresolved premises never revoke independent authorized source access.

## Live Route & Conditional Meaning

`RecallService.recall` -> `executeRecall` -> `compileConditionalFieldQuery` -> `observeField` -> `projectAcceptingIndex` -> `BoundedIndexPayload` -> MCP `soul.recall` / CLI fallback.

- **Single live route:** `native_query` (legacy `canonical`/`associative`/prefix/flood/SliceKey/Gamma selectors are rejected). `RECALL_CONSUMER_PROTOCOL_VERSION = 1` defaults to `["memory_entry", "source_evidence"]` on `mixed` / `source_only` (`result_kind_view: "memory_only"` remains explicit).
- **Bottleneck cap algebra (`cap-contract.ts`):** `assoc.bottleneck.milligrade.v1` over `{unreachable, 0..1000}` (`min` for `AND`/serial, `max` for `OR`; `0 != unreachable`; `Hard = 1000` is polymorphic identity; distinct Soft contracts are `incomparable`).
- **Zero-hop ordinary recall vs hypergraph solver:** Ordinary `soul.recall` compiles `EPSILON` (`r = 0, I = 0`) with uniform Hard seeds—`FieldEngine` enforces qualification guards, product dedup, completeness, and continuation retention while navigation and joint witness selection own slot order. Non-`EPSILON` hypergraph rules (`@do-soul/alaya-graph-algorithms` `BottleneckHypergraph` Alg. A/B/C) require provenance-backed Soft coordinates and typed bindings rather than Hard absorption.
- **Memory & ledger bounds:** `PreparedFieldGraph.retainedBytes` (`M_retained`) is metered separately from transient `atom.bytes` and cumulative allocation `A_cum` (128 MiB/process, 64 MiB/workspace ceilings, explicit `execution_retention` refusal). Request ledgers enforce non-overlapping accounting and spend-commitment conservation (`W_t + H_t + c_bar_t + dH_bar_t <= B`).

## Evidence Condition Coverage

- Minimal input: `{"query": "..."}` (`max_results` defaults to `10`; omit `dimension`, `domain_tags`, `scope_class` for conversation `source_evidence`).
- Optional `query_coordinates` (`question_time`, `evidence_conditions` 1–4 items with `speaker` & <= 8 verbatim anchors, `evidence_relation: "derived"`) is mutually exclusive with host-only `interpretation_proposal`; `bindCallerQueryCoordinates` binds digest and clock server-side.
- `question_time` softly prioritizes in-window roots while reserving pool tail capacity and protecting `agreedQuestionTimeHeadPrefix`.
- Explicit `since` and `until` filter source event times in both the results and the first-page member directory. Opening an issued pointer makes a separate read against its authorized snapshot.
- **Statement-relation overlay & fibered secondary exchange (schema `047`):** Stage 2a performs score-scale-invariant injective assignment via exact `bigint` LCM rank-survival quantiles; Stage 2b applies `U_min` coverage-order coherence veto before evicting unprotected head slots. Missing cells stay `null` (all-null overlay is a deterministic no-op). Active conditions open at witnessing host-message spans (assistant witnesses back-extend to the preceding user prompt).

## Ordinary Native Field Delivery

`ORDINARY_NATIVE_FIELD_RESULT_VERSION = "ordinary-native-field.v16"` (Protocol `44.0.0`, library field protocol `15`).

- **Page-1 fixed-fragment `Delta + Next`:** `BoundedIndexPayload` clips at coarsest structural boundary (`message` > `line` > UTF-8 prefix) under UTF-8 `max_total_tokens` (2,000 B default). Stage 1 (`Delta`) keeps literal virtual-page fragment boundaries invariant and widens prefix `j` via `sourceDisclosureFieldByteSavings` (`disclosure_codec: "page_delta"`, charging omitted-payload placeholder bytes); Stage 2 (`Next`) extends incomplete `source_record` `"body"` slots to the next complete `"message"` boundary only when prerequisite dependency checks pass. Non-`page_delta` wire envelopes reject delta slots. Later partial `evidence_variant.condition` entries defer intact to the next page when they fit a fresh page.
- The first-page `member_index` lists up to 32 roots. Remaining pool entries come first, followed by up to six structural neighbors reachable within four hops, then interleaved lexical, raw-passage, and statement-key overflow. Callers can pass a `source_target` to `soul.open_pointer` with `start_offset` and `byte_budget <= 65536`. They can omit workspace, kind, and span. The host strips an echoed `kind: "source_evidence"`.
- **`soul.interpretation`:** Host/CLI surface only (omitted from default consumer MCP `tools/list`).

## Source Index Window Representations

`recorded-message-windows.v1` (default; `utf8-byte-windows.v1` control) groups complete nonempty host occurrences up to `window_bytes` without overlap, balancing final two windows; local ONNX embedding enforces exact tokenizer `input_token_limit`.

## Source Index Lexical Representations

`SOURCE_INDEX_DEFAULT_LEXICAL_REPRESENTATION = "segmented-unicode61.v2"` uses `@node-rs/jieba` CJK segmentation + raw trigram over active-generation BM25 statistics (`alaya source-index-lexical select` switches generations without lexical outage).

## Source disclosure

Retained-source deliveries encode compact `SourceDisclosure` (`original_body`, `retained_excerpt`, `retained_gist`, `interpretation`, `evaluated_as_of`, checked interval, `not_current_proof` vs `conditional_support`). Multi-row pages may emit lossless Codec v2 page-local deltas (`SOURCE_DISCLOSURE_DELTA_CODEC_VERSION = 2`) when strictly shorter; `SoulMemorySearchResponseSchema.parse` decodes v1/v2 to full v1 9-tuples.

## Governance, accounting and recovery

Ordinary `soul.recall` ignores `recent_turn`; `soul.report_context_usage` captures nothing (weight `0`). Worker RPC rejections emit bounded stderr diagnostics (8,192 chars/field, 32,768 bytes/details). Missing evidence stays `NOT_REPLAYABLE`.

The execution receipt records total acquisition work in `actual.phases.acquire`. Its `actual.request_work_units_spent` tracks work paid from the request, including bridge reads and verification attempts. Initial source search can draw on a separate acquisition allowance. Historical receipts without the funding split use gross phase work when checking the remaining allowance.

Core carries the work and memory left after governance and proposal admission into final page construction. The Worker and the issuing host draw from that allowance through verification. A refusal carries the incurred execution cost back to the caller through the private execution path.

## Bounded `task_evidence` Observation & Delivery Receipts

- A caller can submit named `bindings` and an independent set of `binding_assertions` on an observation proposal. Core compares values before admitting the observation. A conflicting proposal appears in `rejected_observation_proposals` with its ID and reason. Other valid observations from the request can still contribute. A missing role stays unbound and can produce a partial premise and a follow-up action. Across retrieval rounds, a receipt's `operand_pins` identify the source versions and byte ranges recoverable from that delivery.
- MCP returns `RESOURCE_EXHAUSTED` when proposal reads exhaust their budget or page framing runs out of work or memory. A caller can retain an earlier successful delivery when an incremental request exhausts its allowance. A handle outside the referenced delivery slice returns `VALIDATION`.
- **Public span handles.** Set `include_issued_spans: true` on `soul.recall` or `soul.open_pointer` in `full` or `passage` view to receive slice-pinned `sp_<16hex>_S…` handles for the delivered source slices. The default omits the handles, and `compact` rejects the option. A follow-up `observation_proposal` references the slice by `delivery_id` and `label` or by `source_target`, and identifies its `mention_span_id` and optional `exposure_start_byte` and `exposure_end_byte`. The daemon resolves the handles against the session and meters source reads and catalog retention in `resource_vector`.
- **Dialogue attribution.** With `include_issued_spans: true`, recall passage fragments and opened source slices (including adjacent turns) carry `speaker` when the slice starts at source byte zero with a turn header and all its turn headers agree on one named speaker. For example, `User: Caroline: …` yields `speaker: "Caroline"` with `recorded_role: "user"`. The recorded role identifies the host role.
- Core applies the same source-literal rule to quantities in full `observations` and abbreviated proposals. It coalesces matching observation IDs before binding equality or difference edges. A conflicting ID is reported as `conflicting_observation_id`. A supersession depending on a rejected observation is reported as `rejected_observation_dependency`. Independent observations remain eligible for the delivery receipt.
- Candidate checks and final response checks share the request work allowance, including failed attempts. When a receipt lists `verification_budget_exhausted`, an admitted observation ID absent from both `recoverable_observation_ids` and `dropped_or_stale_observation_ids` can still be unchecked. A positive `within_wire_budget` requires verification of the row limits and the encoded envelope.
- **Caller envelope vs server authority:** `soul.recall` accepts an optional `task_evidence` proposal (`mode`, `contract`, optional caller-proposed grounded `observations`/`equality_edges`/`difference_edges`/`guard_constraints` or `observation_proposals`/`equality_proposals`/`difference_proposals`, and optional bounded `max_observation_steps` in `[0, 9]`). Callers cannot mint trusted `scope_certificate` or `session` pins; Core strips untrusted pins, verifies `frozen_authorized_subset` manifests directly against SQLite at `snapshot_id` (`conditional_on_extraction: true`), and runs a bounded snapshot-consistent continuation loop (`open_at`, `adjacent_turns`, `open_directory_entry`, `bridge_recall`) re-packing with `selectJointIntervalUnionPack`. When `task_evidence` is omitted, zero extra reads or provider calls occur.
- **Public wire receipt.** Core verifies `task_delivery_receipt` against the decoded `full`, `compact`, or `passage` payload. The Worker acknowledges the final page together with the byte ranges and observations that survived encoding. A consumer that shortens a passage must retain the corresponding witness bytes to display its calculated result.
- **Caller coverage and discovery.** An optional `caller_coverage` array accepts up to 64 previously delivered slices identified by either `delivery_id` and `label` or `source_target`. For multi-slice addresses, include `exposure_span_id`, the exact delivered byte offsets, or both. The daemon binds coverage in memory against the workspace and session delivery store. Core applies a delivered slice only to candidates with the same source version and content digest. Core measures discovery by decoded source bytes outside the union of verified caller coverage and the page at the start of observation. Each read also checks the currently retained page. Proof operands and scope closure still require verified delivered evidence. A positive `max_observation_steps` enables discovery with an empty proposal list. Task adjacency can specify `adjacent_window: "byte_budget"` and `byte_budget` to traverse same-session turns within the byte and request allowances.
- Extensive sums report bounds for the confirmed delivered operands, including signed quantities. `total` is present as a number only when both bounds coincide. An open domain can certify a positive `at_least_k` once the delivered evidence meets the threshold.
- Each conditional endpoint alternative identifies its premises and guards. Its `proof_dependencies` identify one supporting set of observations, alias equations and source-backed guards. The reader can show each alternative whose proof remains visible. Clipping a witness filters the reader's disclosed operands and preserves Core's original `dropped_or_stale_observation_ids`.
- **Payload-relative `evidence_synthesis` vs global `scope_status`:** `evidence_synthesis`, `observed_count_bounds`, and `task_answer_bounds` report the algebraic reduction over surviving verified operands present in the decoded payload (empty/open payloads report bounded/vacuous synthesis rather than hallucinating complete answers). Independently, `scope_status` reports whether global domain closure holds under the contract (`exhausted_under_contract` strictly requires verified finite container closure and full byte coverage; `open_corpus` remains `open`).
- **Orthogonal `semantic_status` vs `execution_stop_reason`:** `semantic_status` (`certified_complete`, `partial_with_bounds`, `model_conflict`) classifies epistemic completeness over verified evidence, while `execution_status` and `execution_stop_reason` report control-plane termination (`no_unresolved_gaps`, `budget_exhausted` when hitting step/budget limits while unresolved gaps remain, `action_exhausted`, `no_distinguishing_actions`, `cancelled`, `read_failed`).
