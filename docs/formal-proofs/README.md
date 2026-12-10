# Alaya Selective Mechanization Artifact (`AlayaFormal`, Lean 4 + Mathlib4)

This directory contains **`AlayaFormal`**, the machine-checked **Lean 4 + Mathlib4** formalization and transitive kernel axiom auditor for the mathematical theory of the **Do-SOUL Alaya** memory plane, together with the zero-dependency exhaustive & explicit world-model Python regression suite ([`docs/formal-proofs/scripts/verify_math_suites.py`](scripts/verify_math_suites.py)).

All Lean 4 proof modules are compiled and audited against the **full transitive declaration graph** in the Lean kernel (`lake exe audit-axioms`) under the strictest mechanization standard:

- **`0` `sorry` / `sorryAx`** across all modules and transitive dependencies;
- **`0` custom `axiom` declarations** (external algorithmic results such as Zuckerman's $\mathrm{NP}$-hardness amplification or Harris–Nagarajan–Tan's rooted-tree batch schedule enter solely as explicit structured theorem hypotheses or constructive witnesses, never as global axioms);
- **`0` `unsafe`, `partial`, `native_decide`, `Lean.ofReduceBool`, or `Lean.trustCompiler` dependencies**;
- **Exclusively standard Lean 4 foundational axioms:** `{propext, Classical.choice, Quot.sound}`.

---

## 1. Pinned Toolchain & Verification Environment

| Component | Pinned Version / Identifier |
|---|---|
| **Lean 4 Toolchain** | `leanprover/lean4:v4.36.0` (`commit 611c117bfaf7b7ae1cfcf246ce6fba31e8f509e9`, `x86_64-unknown-linux-gnu`) |
| **Lake Build System** | `Lake 5.0.0-src+611c117` ([`lakefile.toml`](lakefile.toml)) |
| **Mathlib4** | `v4.36.0` (`commit fc4f59e577feb1a4956671bc04ac18aaaf8cd842`, pinned in [`lake-manifest.json`](lake-manifest.json)) |
| **Remote Verification Host** | Google Colab **High-RAM CPU** runtime (`8` vCPUs, `50.99 GiB` RAM, precompiled Mathlib `.olean` cache via `lake exe cache get`) |
| **Transitive Kernel Auditor** | [`AlayaFormal/AuditAxioms.lean`](AlayaFormal/AuditAxioms.lean) (`lake exe audit-axioms`) |
| **Exhaustive Finite-Model Verifier** | [`docs/formal-proofs/scripts/verify_math_suites.py`](scripts/verify_math_suites.py) (Python 3 standard library only; **12 suites, `2,726,933` exact assertions**) |

> **Zero-Local-Toolchain Policy:** No local `elan`, `lean`, or `lake` installation is required or invoked on developer workstations. [`docs/formal-proofs/scripts/colab-verify.sh`](scripts/colab-verify.sh) and [`docs/formal-proofs/scripts/remote_verify_driver.py`](scripts/remote_verify_driver.py) synchronize tracked Lean sources to a Google Colab High-RAM CPU runtime, verify pre-build and post-build source manifest SHA-256 parity, reuse precompiled Mathlib `.olean` caches, run `lake build AlayaFormal audit-axioms`, and execute `lake exe audit-axioms`.

---

## 2. Mechanization Scope & Boundary

`AlayaFormal` provides complete, unconditional Lean 4 proofs for the **entire algebraic, order-theoretic, combinatorial, projective-geometric, online-state, and sequential-observation core** of the Alaya mathematical specification (**Volume I §0.3–§4.2**, **Volume III Part I §I.1–§I.6**, and **Volume IV §2.9 Proposition S.11**), spanning **18 domain proof modules** (`22,132` lines of Lean 4 source, `628` explicit `theorem`/`lemma` declarations; `2,145` kernel `TheoremInfo` constants and `3,723` total kernel constants audited):

1. **Epistemic Semantics, Policy-Independent Sufficiency, Chromatic Quotient Bounds, & Guarded Rule Generalization (`AlayaFormal/Epistemic/`)**
   - Antitone evidence–world Galois connection, Belnap four-valued bilattice `FOUR₂`, outer-envelope evolution soundness, Knaster–Tarski least-fixed-point sandwich, and certificate non-interference (**Propositions E1–E2, Lemma 2.1a, Corollary 1a, Counterexamples C33–C34**);
   - Policy-independent ex-post sufficiency vs. signal uniqueness, subcube parity communication/witness lower bounds, rectangular two-source evidence lower bounds, and XOR non-submodularity (**Theorem 1(1)–(2), Counterexamples C15, C18**);
   - Quotient-graph contiguous chromatic interval realization, complete-graph uniqueness characterization, $C_5$ separation, and Mycielskian unbounded clique–chromatic gap (**Proposition 3.1(1)–(2)**);
   - Open-history guarded candidate-rule assumption disclosure, deterministic zero-mask refutation vs. noisy likelihood retention, fourfold single-rule MDL counterexamples, finite & countable Kraft prefix-code uniform zero-empirical-error generalization bounds, rare-guard $R/\rho$ conditional error amplification, and hard `(I-Faith)` feasibility separation from finite-weight scalarized penalties (**Proposition S.11(1)–(3), Counterexamples C68(a)–(d)**).

2. **Parameterized Shared-Cost Cone, Circuit Extraction, & Dynamic Minimax Lifecycle (`AlayaFormal/SharedCost/`)**
   - One-sided directed log-dominance $\ell_{\mathrm{dom}}$ vs. scale-invariant symmetric Hilbert projective metric $D_H$, downward-closed reuse duality, powerset dominance characterization, shareable ratio bounds, and hard-budget loss bands (**Theorem 3(1), Corollaries 3a–4a, Propositions 4.1–4.2, Counterexample C31(b)**);
   - $\alpha = 2$ single-representative phase transition, finite-generating-function Hamming covering-code lower bound for $\alpha = 2 - \delta$, fixed-rank `UR` vs. `OE` $2^k$ separation, and multi-dimensional heavy-shared + $c_{j,\min}$ bucketing $(1+\varepsilon)$-`UR` (**Theorem 4(1)–(3), Counterexample C21**);
   - Division-free slack identity for $C_\tau(A, V) = c(A \setminus V) + \tau c(V)$, tight single-representative constant $K(\rho, \tau)$, continuous $\alpha^\star(\tau) = 1 + 1/\tau$ phase transition, uniform-family $(\tau, \ell)$ supremum identity, and forced-inclusion $\beta$-oracle lifting (**Lemma 4.0, Theorem 4A(1)–(3), Theorem 4B(1), Counterexamples C42, C43(a)**);
   - Decomposable DNNF idempotent tropical $(\min, +)$ extraction, Johnson-graph ball-volume covering lower bound, and OBDD vs. ex-post `OE` representation separation (**Theorem 4B(2)–(4), Counterexample C43(b)**);
   - Projective-drift lazy recovery bound, calculus-free residual contraction inequality, **exact minimax integer recovery identity $R^\star(\tau, \varepsilon)$** (both universal upper bound and explicit $(2M+1)$-element perturbed-affine matching lower bound **C53**), $\tau = 0$ positive-residual dynamic-range tight bound, hard-budget multiplicative headroom & unified effective violation-gap bounds (attained at every integer $m \ge 1$ by **C56**), and static `UR/OE` certificate lifetime $\alpha e^\Delta$ under zero-preserving weight drift (**Theorem 4C(1)–(4), Counterexamples C53, C54(a)–(b), C56**).

3. **Exact Left-Quotient Interface, Projective/Factorized Belief Compression, Memory–Decision Pullback, & Simulation Cover / Anti-Thrashing Recovery (`AlayaFormal/OnlineState/`)**
   - Universal static right-congruence dichotomy ($\mathcal L = \Sigma^*$), `S-Update` cross-layer online summary characterization, external-history vs. self-contained parity separation, budget-monotone admissibility refinement, exact bounded-horizon union-threshold count $N_{n,k,h}$ (Eq. 4.1), $2^n$ insert-delete lower bound, and finite-horizon stochastic continuation bisimulation with controller memory (**Theorem 2(1)–(3), Corollary 2a, Counterexamples C17, C19–C20, C30**);
   - Exact Bayes projective non-expansiveness (contrasted with rare-event TV flip **C44**), polynomial sum-of-squares proof of $d_{\mathrm{TV}}(p, q) \le \tanh(D_H(p, q)/4)$, log-grid quantization $Q_\eta$ trajectory bound $(t+1)\eta$ and reachable state count $(M+1)^N - M^N$, pathwise zero-slack hard safety and backward Bellman regret bounds for **both** fixed-interface terminal utility and posterior-driven terminal decision models, and clocked two-world $\Omega(\log H)$ state lower bound & infinite-horizon impossibility (**Theorem 2B(1)–(3), Counterexamples C44–C45**);
   - Treewidth-$0$ $3^n$ and paid-ledger $2^k$ exact retraction lower bounds, root-table retraction non-Markovianity (**C49(a)**), zero-probability non-logical exclusion (**C49(b)**), treewidth-$1$ star $n+1$ bit flips, exact integer zero-count mask $\times$ horizon-free summable grid $\delta_t = \frac{\Gamma}{2 q_t t(t+1)}$ achieving $D_H < \Gamma$ for all $t \ge 0$ (vs. destructive overwrite **C52**), and binary contraction tree `log-sum-exp` truncation error non-accumulation $\le \Gamma + 2\zeta$ (**Proposition 2.1(1)–(3), Theorem 2C(1)–(2), Counterexamples C49(a)–(b), C52**);
   - Scalar optimal-value merge inequivalence (**C57**), universal-policy vs. single-task quantifier boundary, Jensen compression-loss & VOI duality ($\Delta(\phi) = 0 \iff$ common optimal action per fiber), linear predictive test closure & adaptive policy-tree readout, exogenous vs. endogenous retraction (**C61**), $d$-parameter product family vs. $2^d$ linear predictive rank (**C58**), local conditionally independent parent-scope pullback, and anchored indicator tensor basis exact dimension $r_{\mathcal C} = \sum_{J \in \mathcal C^\downarrow} \prod_{i \in J} (|D_i| - 1)$ & linear independence (**Theorem 2D(1)–(3), Counterexamples C57–C59, C61**);
   - Interior simplex perturbation proof of linear reuse necessity & sufficiency ($g \in \operatorname{col}(B)$ even against arbitrary nonlinear/discontinuous decoders $\psi$, and $K'\mathcal V \subseteq \mathcal V$), passive interventional non-identifiability (**C62**), two-sided test-seminorm regret sandwich, rare-branch conditioning amplification (**C60(a)–(b)**), finite-horizon AIS coupling recursion, and general **non-diagonal** positive-kernel Birkhoff–Hilbert non-expansiveness & relative kernel-mismatch bound $D_H(pK, q\widehat K) \le D_H(p, q) + \xi$ (**Theorem 2E(1)–(3), Counterexamples C60(a)–(b), C62**);
   - Zero-false-issuance no-reread coverage tight bound $\min(1, M/n)$ (**C63**), set-cover minimum message count $k^*$ & non-transitivity/non-Helly failure (**C64**), overlapping relational simulation cover characterization and **$2^d$ vs. $3^d$ exponential separation** over every disjoint-partition congruence on $\{0,1,2\}^d$ (**C65(a)**), shared-cost sealing subset characterization $T_{\mathrm{sup}} \subseteq S_{\mathrm{sup}}$ (**C66**), dual-zone pinned CEGAR no-resurrection termination vs. unpinned infinite oscillation (**C67**), dual-watermark hysteresis bound, and **arbitrary-retraction competitive LRU clause-reload bound** $\operatorname{Loads}(\mathrm{LRU}, k) \le \frac{k}{k - k_{\mathrm{opt}} + 1}\operatorname{Loads}(\mathrm{OPT}, k_{\mathrm{opt}}) + k$ (**Theorem 2F(1)–(3), Theorem 2G(1)–(3), Counterexamples C63–C64, C65(a), C66–C67**).

4. **Persistent Shared-Cost Sequential Observation & Minimax Experiment Trees (`AlayaFormal/Sequential/`)**
   - Pathwise & arbitrary-joint-prior comparison $\operatorname{OPT}_{\mathrm{perm}} \le \operatorname{OPT}_{\mathrm{batch}}$, measure-theoretic interval-integral proof of the log-uniform geometric batching $e$-bridge ($\operatorname{OPT}_{\mathrm{batch}} \le e\,\operatorname{OPT}_{\mathrm{perm}}$) without test independence, pure-rational dyadic prefix-doubling $4$-bridge with exact zero-cost dichotomy ($= 0$ when $x = 0$, strictly $< 4x$ when $x > 0$), rooted-tree $e(5+\varepsilon)$ transfer, mandatory observable binding $Z$ first-step exchange lemma & zeroed-weight residual tree decomposition, general subadditive residual failure (**C46**), and optional-binding $+b$ tightness (**C47**) (**Theorem 7B(1)–(3), Counterexamples C46–C47**);
   - Shared-cost deterministic adaptive experiment-tree minimax Bellman recursion $F_h(V, U, b)$ (both soundness and attainability), $3$-bit XOR irrelevant-variable experiment separation (**C65(b)**), and within-budget total-variation indistinguishability residual minimax risk lower bound $\frac{1-\nu}{2}$ (**Proposition 7C(1)–(2), Counterexample C65(b)**).

### Out-of-Scope Companion Volume Boundary
Graph/hypergraph algorithmic maintenance and complexity-class completeness reductions from **Volume II** ($\mathrm{coNP}/\mathrm{DP}/\mathrm{W}[1]/\mathrm{PSPACE}$ hardness reductions, indexed binary min-heap invariants, SCC topological condensation, integer DBM shortest-path closure hierarchies in Theorem 5B, and dynamic treewidth DFS witness extraction in Theorem 5C) and runtime paging/schema bridge propositions **S.1–S.10** from **Volume IV** are verified outside Lean by the 12-suite pure-stdlib exhaustive & world-model verifier [`docs/formal-proofs/scripts/verify_math_suites.py`](scripts/verify_math_suites.py) (`2,726,933` exact assertions).

---

## 3. Pre-Mechanization Mathematical Audit & Precision Refinements

Prior to writing Lean proofs, six subtle boundary conditions in the prose specification were audited and tightened identically across the four-volume manuscript and `AlayaFormal` so that every mechanized theorem proves the exact intended strong statement without vacuity or hidden hypotheses:

1. **Non-Isomorphic Algebraic–Geometric Core (§0.3):** Replaced informal "isomorphic mother structure" phrasing with four orthogonal algebraic–geometric structures linked by forward–backward evaluation–update adjoint compatibility.
2. **One-Sided Log-Dominance vs. Symmetric Hilbert Projective Metric (§0.3(2), §2.2):** Explicitly separated one-sided directed log-dominance $\ell_{\mathrm{dom}}(a, b) = \max_i \log(a_i / b_i)$ (which can be negative and shifts by $\log \lambda$ under $a \mapsto \lambda a$) from its nonnegative truncation $\max\{0, \ell_{\mathrm{dom}}\}$ and the scale-invariant symmetric Hilbert projective metric $D_H(a, b) = \ell_{\mathrm{dom}}(a, b) + \ell_{\mathrm{dom}}(b, a) \ge 0$ (`DualAndPhaseTransition.lean`, `HilbertQuantization.lean`).
3. **Forced-Inclusion Tightness Parameter Regime (Theorem 4B(1) & (3)):** Documented and formalized the Johnson-graph covering lower bound $\binom{k}{m} / \sum_{i=0}^{\lfloor \varepsilon m \rfloor} \binom{m}{i}\binom{k-m}{i}$ in its exact non-vacuous regime $\varepsilon m < \ell \le m \le k$ (`CircuitExtraction.lean`).
4. **Shared-Component Difference in Counterexample C43(a):** Proved both $B \setminus A = \{p_B\} \ne \varnothing$ and $(B \setminus A) \cap J = \varnothing$ (only the shared projection of $B \setminus A$ is empty, while private slack drives the $(1+\rho)\beta - \rho$ ratio; `ParameterizedCone.lean`).
5. **Zero-Cost Degenerate Branch in Theorem 7B(1) Dyadic $4$-Bridge:** Proved the exact dichotomy $x_{i^*} = 0 \implies \text{batchCost} = 0$ and $x_{i^*} > 0 \implies \text{batchCost} < 4 x_{i^*}$, yielding the unconditional global bound $\text{batchCost} \le 4 x_{i^*}$ (`PersistentCostBridge.lean`).
6. **Dual Terminal Models in Theorem 2B(2) Approximate Dynamic Programming:** Formalized both the base fixed-interface terminal model ($\alpha_H = 0$, loss $\le \min\{1, \frac{\eta H(H+1)}{4}\}$) and the posterior-driven terminal decision extended model ($\alpha_H = \delta_H$, loss $\le \min\{1, \frac{\eta(H+1)(H+2)}{4}\}$) (`HilbertQuantization.lean`), plus the unified all-$\varepsilon > 0$ joint-gating effective gap $\underline\Delta$ in Theorem 4C(3)(ii) (`DynamicSupportCache.lean`).

---

## 4. Complete Paper-to-Lean Theorem Mapping Table

| Paper Section & Result | Lean 4 Module (`docs/formal-proofs/AlayaFormal/`) | Key Verified Lean 4 Theorems & Definitions |
|---|---|---|
| **Vol. I §0.3(1), §1.2–§1.4**<br>Galois Connection, Belnap `FOUR₂`, Props E1–E2, Lem 2.1a, Cor 1a, C33–C34 | [`Epistemic/GaloisBelnap.lean`](AlayaFormal/Epistemic/GaloisBelnap.lean) | `worldFiber_galoisConnection`, `BelnapFour.ofBoolPair_toBoolPair`, `propE1_outer_envelope_soundness`, `propE1_lfp_sandwich`, `c34_cycle_prefixed_exceeds_lfp`, `propE2_certificate_noninterference`, `lemma2_1a_monotone_threshold_iff_witness`, `c33_negative_premise_breaks_monotonicity`, `cor1a_sound_constraints_preserve_true_pair`, `cor1a_singleton_answer_iff`, `cor1a_count_squeeze_exact` |
| **Vol. I §1.4–§1.5**<br>Theorem 1(1), Theorem 1(2a)–(2b), C15, C18 | [`Epistemic/PolicySufficiency.lean`](AlayaFormal/Epistemic/PolicySufficiency.lean) | `thm1_exPostSufficient_implies_signalUnique`, `c18_signalUnique_not_exPostSufficient`, `thm1_fiber_coincidence_iff`, `thm1_coord_literal_parity_lower_bound`, `thm1_coord_literal_single_witness_upper_bound`, `thm1_two_source_signal_one_bit`, `thm1_two_source_rectangular_lower_bound`, `c15_xor_non_submodular_and_zero_single_step` |
| **Vol. I §1.6**<br>Proposition 3.1(1)–(2), $C_5$ & Mycielskian Gap | [`Epistemic/ChromaticInterval.lean`](AlayaFormal/Epistemic/ChromaticInterval.lean) | `prop3_1_valid_map_bounds`, `prop3_1_chromatic_interval_realized`, `prop3_1_unique_max_count_iff_complete`, `cycle5_gap_two_vs_three`, `mycielskian_cliqueFree_three`, `prop3_1_mycielski_unbounded_gap` |
| **Vol. IV §2.9 & Vol. III §H.5**<br>Proposition S.11(1)–(3), Kraft Eqs. (S.8)–(S.9), C68(a)–(d) | [`Epistemic/GuardedRuleGeneralization.lean`](AlayaFormal/Epistemic/GuardedRuleGeneralization.lean) | `prop_s11_1_disclosed_claim_sound`, `prop_s11_1_uncertified_unconditional_violates_ifaith`, `prop_s11_1_zRefute_increments_iff_contradiction`, `prop_s11_1_retract_restores_unrefuted_not_truth`, `prop_s11_1_noisy_positive_likelihood_retains_weight`, `c68a_net_compression_not_truth`, `c68b_short_guard_unbounded_resident_table`, `c68c_per_rule_compression_linear_total_memory`, `c68d_incompressible_singleton_drop_breaks_recall`, `prop_s11_2_kraft_finset_eq_s8`, `prop_s11_2_kraft_countable_eq_s8`, `prop_s11_2_rare_guard_cond_error_eq_s9`, `c68d_rare_guard_total_conditional_failure`, `prop_s11_3_c68_finite_penalty_separation`, `prop_s11_3_no_universal_finite_safety_weight` |
| **Vol. I §0.3(2), §2.1–§2.2**<br>$\ell_{\mathrm{dom}}$ vs. $D_H$, Theorem 3(1) Eqs. (4.2)–(4.3), Cors 3a–4a, Props 4.1–4.2, C31(b) | [`SharedCost/DualAndPhaseTransition.lean`](AlayaFormal/SharedCost/DualAndPhaseTransition.lean) | `directedLogDom_can_be_negative`, `directedLogDom_not_scale_invariant`, `hilbertSymDom_nonneg_symm_and_scale_invariant`, `thm3_downward_closed_duality`, `thm3_powerset_domination_iff`, `thm3_exact_future_cost_eq_iff`, `cor3a_4a_stateful_dominance_and_c31b`, `prop4_1_shareable_ratio_tight`, `prop4_2_hard_budget_loss_band`, `prop4_2_three_way_failure_partition` |
| **Vol. I §2.2**<br>Theorem 4(1)–(3) Eq. (4.5), Hamming Cover, Bucketing `UR`, C21 | [`SharedCost/RepresentativeBounds.lean`](AlayaFormal/SharedCost/RepresentativeBounds.lean) | `thm4_1_alpha_two_single_rep`, `c21_two_dim_no_single_two_approx`, `thm4_1_block_ur_oe_hamming_equiv`, `hamming_cover_exp_lower_bound`, `thm4_2_exact_ur_upper_bound`, `thm4_2_exact_ur_pow_two_lower_bound`, `thm4_2_pure_shared_uniform_lower_bound`, `thm4_2_exact_oe_polynomial_tight`, `thm4_3_joint_bucket_ur_domination` |
| **Vol. I §2.2**<br>Lemma 4.0 Eq. (4.5g), Theorem 4A(1)–(3) Eq. (4.5j), Theorem 4B(1), C42, C43(a) | [`SharedCost/ParameterizedCone.lean`](AlayaFormal/SharedCost/ParameterizedCone.lean) | `lemma4_0_division_free_slack_identity`, `lemma4_0_division_free_domination`, `thm4A_1_tight_single_rep_K`, `thm4A_2_continuous_phase_transition`, `thm4A_2_robust_k_adaptability_single_rep`, `c42_tau_zero_positive_private_floor_incompressible`, `thm4A_3_uniform_family_supremum_identity`, `thm4B_1_forced_inclusion_oracle_lifting`, `c43a_private_slack_amplification_tight` |
| **Vol. I §2.2**<br>Theorem 4B(2)–(4) Eqs. (4.5m)–(4.5n), DNNF Extraction, Johnson Bound, C43(b) | [`SharedCost/CircuitExtraction.lean`](AlayaFormal/SharedCost/CircuitExtraction.lean) | `thm4B_2_decomposable_dnnf_tropical_extraction`, `johnson_ball_card`, `thm4B_3_johnson_covering_lower_bound`, `thm4B_4_residual_oe_and_c43b_separation` |
| **Vol. I §2.3 & Vol. III §D.8**<br>Theorem 4C(1)–(4) Eqs. (4.6)–(4.6e), $R^\star(\tau, \varepsilon)$, Weight Drift, C53–C54, C56 | [`SharedCost/DynamicSupportCache.lean`](AlayaFormal/SharedCost/DynamicSupportCache.lean) | `eq4_6_instantaneous_minimizer_invariance`, `projectiveDrift_rescale_invariant`, `thm4C_1_projective_drift_lazy_recovery_bound`, `eq4_6c_residual_contraction`, `thm4C_2_unconditional_upper_bound`, `c53_tight_lower_bound_witness`, `thm4C_2_exact_minimax_recovery_identity`, `thm4C_3_tau_zero_dynamic_range_bound`, `thm4C_3_tau_zero_boundary_max_one_witness`, `c54a_tau_zero_geometric_chain_unbounded`, `c54b_nonmonotone_alternating_linear_recoveries`, `thm4C_3_hard_budget_multiplicative_headroom`, `thm4C_3_hard_budget_violation_gap_bound`, `thm4C_3_unified_effective_gap_bound`, `c56_pure_hard_budget_tight_attainment`, `thm4C_4_weight_drift_preserves_ur_oe`, `thm4C_4_weight_drift_two_singleton_tight`, `thm4C_4_multistep_maintenance_free_lifetime` |
| **Vol. I §3.1 & Vol. III §C.1–§C.2**<br>Theorem 2(1)–(3) Eq. (4.1), Corollary 2a, C17, C19–C20, C30 | [`OnlineState/LeftQuotient.lean`](AlayaFormal/OnlineState/LeftQuotient.lean) | `thm2_1_static_quotient_wellDefined_iff`, `c17_prefix_suffix_closed_counterexample`, `thm2_2_history_summary_iff`, `c19_refinement_without_sUpdate`, `thm2_2_canonicalSummary_valid_and_coarsest`, `thm2_2_parityFlip_external_vs_unified_separation`, `thm2_2_budget_monotone_leftQuot_and_refinement`, `c20_budget_dependent_gating_breaks_monotonicity`, `thm2_3_bounded_horizon_card`, `thm2_3_insDel_card`, `corollary2a_stochastic_continuation_sufficiency`, `c30_omitting_controller_memory_breaks_suffix_dist` |
| **Vol. I §3.1 & Vol. III §C.3**<br>Theorem 2B(1)–(3) Eqs. (4.1a)–(4.1c), Dual Terminal ADP, C44–C45 | [`OnlineState/HilbertQuantization.lean`](AlayaFormal/OnlineState/HilbertQuantization.lean) | `hilbertDist_bayesUpdate_le`, `c44_rare_event_posterior_flip`, `tvDist_le_tanh_hilbertDist_div_four`, `thm2b_part1_trajectory_bounds`, `thm2b_part1_reachable_stat_card_le`, `ExtHistPolicy.allPathsAdmissible_preserves_invariant`, `thm2b_part2_base_dp_regret`, `thm2b_part2_extended_dp_regret`, `thm2b_part3_c45_clocked_state_lower_bound`, `thm2b_part3_infinite_horizon_impossibility` |
| **Vol. I §3.2 & Vol. III §C.4**<br>Proposition 2.1(1)–(3), Theorem 2C(1)–(2) Eqs. (4.1d)–(4.1f), C49(a)–(b), C52 | [`OnlineState/DynamicFactorBelief.lean`](AlayaFormal/OnlineState/DynamicFactorBelief.lean) | `prop2_1_1_summary_injective_and_card_lower_bound`, `prop2_1_2_paid_ledger_injective_and_card_lower_bound`, `counterexample_C49a_root_retraction_non_markov`, `counterexample_C49b_zero_prob_not_logical_exclusion`, `prop2_1_3_star_materialized_flips`, `FactorSlot.retract_insertZeroMask`, `counterexample_C52_overwrite_catastrophic_tv_error`, `thm2C_1_exact_support_invariance`, `thm2C_1_horizon_free_projective_and_tv_bound`, `tableOscOn_lseMarginal_sub_le`, `thm2C_2_contractionTree_osc_bound`, `thm2C_2_global_projective_and_query_tv_bound` |
| **Vol. I §3.3 & Vol. III §C.5**<br>Theorem 2D(1)–(3) Eqs. (4.1h)–(4.1k), Jensen Duality, Tensor Pullback, C57–C59, C61 | [`OnlineState/LinearPullbackClosure.lean`](AlayaFormal/OnlineState/LinearPullbackClosure.lean) | `c57_scalar_opt_val_eq`, `c57_merged_regret_bounds`, `fixedTask_common_argmax_zero_regret`, `jensen_compression_loss_nonneg`, `jensen_compression_loss_eq_zero_iff`, `pureObs_voi_nonneg`, `linear_predictive_closure_recursion`, `policyTree_value_eq_coord_dotProduct`, `c61_exogenous_vs_endogenous_retraction`, `c58_linear_factorization_dim_lb`, `local_scope_pullback_dependsOnlyOn`, `card_anchoredIdx`, `anchoredBasis_linearIndependent`, `c59_pullback_generates_crossterm_and_expands_dim` |
| **Vol. I §3.3 & Vol. III §C.6**<br>Theorem 2E(1)–(3) Eqs. (4.1l)–(4.1m), Interior Simplex Reuse, Non-Diagonal Hilbert Stability, C60, C62 | [`OnlineState/MemoryDecisionPullback.lean`](AlayaFormal/OnlineState/MemoryDecisionPullback.lean)<br>*(re-exports `LinearPullbackClosure`)* | `thm2e_part1_new_test_reuse_iff`, `thm2e_part1_new_kernel_reuse_iff`, `c62_passive_indistinguishability`, `thm2e_part2_optValue_diff_le`, `thm2e_part2_cross_policy_regret_le`, `thm2e_part2_merged_minimax_regret_randomized`, `thm2e_part2_post_conditioning_coord_error`, `c60a_rare_branch_tv_jump_to_one`, `c60b_empty_separator_internal_addition_noncomposable`, `thm2e_part2_aisErr_closed_form`, `thm2e_part2_ais_lifted_regret_bound`, `thm2e_part3_hilbertDist_kernel_mismatch_le`, `thm2e_part3_hilbertDist_common_kernel_le`, `thm2e_part3_trajectory_tvDist_le` |
| **Vol. I §3.4 & Vol. III §C.7**<br>Theorem 2F(1)–(3) & Theorem 2G(1)–(3) Eqs. (4.1n)–(4.1s), $2^d:3^d$ Cover Gap, Competitive Retraction-LRU, C63–C67 | [`OnlineState/SimulationCoverAndRecovery.lean`](AlayaFormal/OnlineState/SimulationCoverAndRecovery.lean) | `thm2F_1_zero_false_issuance_coverage_bound`, `c63_prefix_code_exact_attainment`, `thm2F_2_actionability_iff`, `c64b_non_transitive_and_non_helly`, `thm2F_2_min_message_count_eq_min_set_cover`, `thm2F_3_online_automaton_iff_simulation_cover`, `c65a_overlapping_cover_two_pow_d`, `c65a_disjoint_partition_three_pow_d_lower_bound`, `thm2G_1_sealing_shared_cost_le_iff_subset`, `c66a_refcount_insufficient_for_min_cost_and_odds`, `thm2G_2_dual_zone_pinned_no_resurrection`, `c67_unpinned_infinite_oscillation_and_pinned_fix`, `thm2G_3_dual_watermark_hysteresis_bound`, `thm2G_3_competitive_lru_clause_reload_bound`, `thm2G_3_two_competitive_at_double_headroom`, `thm2G_3_piecewise_monotone_support_recovery_bound` |
| **Vol. I §4.1 & Vol. III §G.3**<br>Theorem 7B(1) Eq. (6.5), Geometric $e$-Bridge & Dyadic $4$-Bridge Dichotomy | [`Sequential/PersistentCostBridge.lean`](AlayaFormal/Sequential/PersistentCostBridge.lean) | `thm7B_1_perm_le_batch_pathwise`, `thm7B_1_perm_le_batch_expected`, `thm7B_1_pathwise_e_bridge`, `thm7B_1_exists_deterministic_e_batch_schedule`, `thm7B_1_dyadic_four_bridge_dichotomy` |
| **Vol. I §4.1 & Vol. III §G.3**<br>Theorem 7B(2)–(3) Eq. (6.6), Tree $e(5+\varepsilon)$ Transfer, Binding $Z$ Exchange, C46–C47 | [`Sequential/TreeBindingApprox.lean`](AlayaFormal/Sequential/TreeBindingApprox.lean) | `thm7B_2_batch_to_perm_transfer`, `thm7B_2_rooted_tree_e_five_plus_eps`, `thm7B_3_mandatory_binding_exchange_eq`, `thm7B_3_residual_tree_zeroing_decomposition`, `thm7B_3_binding_approx_bounds`, `counterexample_C46_general_subadditive_residual_fails`, `counterexample_C47_optional_binding_additive_b_tight` |
| **Vol. I §4.2 & Vol. III §G.4**<br>Proposition 7C(1)–(2) Eqs. (6.7)–(6.8), Minimax Experiment DP & TV Lower Bound, C65(b) | [`Sequential/MinimaxExperimentTree.lean`](AlayaFormal/Sequential/MinimaxExperimentTree.lean) | `prop7C_1_bellman_soundness`, `prop7C_1_bellman_optimality`, `prop7C_1_bellman_exact_identity`, `counterexample_C65b_minimax_tables`, `counterexample_C65b_irrelevant_bit_separation`, `prop7C_2_tv_minimax_lower_bound`, `prop7C_2_zero_tv_randomized`, `prop7C_2_zero_tv_deterministic` |

---

## 5. Reproduction Guide

### A. Remote Lean 4 Compilation & Transitive Kernel Axiom Audit (Google Colab High-RAM CPU)

Prerequisites: Python 3 and [`google-colab-cli`](https://pypi.org/project/google-colab-cli/) (`uv tool install google-colab-cli` and `colab auth login`).

1. **Full-package verification with automatic VM release (`--ephemeral`):**
   ```bash
   docs/formal-proofs/scripts/colab-verify.sh verify --ephemeral
   ```
   This provisions (or reuses) an isolated Google Colab High-RAM CPU session (`--high-mem`), uploads the tracked `AlayaFormal` source bundle, verifies exact SHA-256 manifest parity before and after compilation, fetches precompiled Mathlib `.olean` caches (`lake exe cache get`), runs `lake build AlayaFormal audit-axioms`, runs `lake exe audit-axioms`, downloads build logs and the JSON audit report to `docs/formal-proofs/.colab-artifacts/` (gitignored), and releases the Colab runtime on exit.

2. **Iterative single-module development (keeping the Colab session warm across edits):**
   ```bash
   docs/formal-proofs/scripts/colab-verify.sh verify --module AlayaFormal.SharedCost.DynamicSupportCache
   # Inspect session status / compute-unit usage:
   docs/formal-proofs/scripts/colab-verify.sh status
   # Explicitly stop and release the dedicated session when finished:
   docs/formal-proofs/scripts/colab-verify.sh stop
   ```

### B. Exhaustive Pure-Stdlib Python Finite-Model Regression Suite

Run all 12 exhaustive & explicit world-model verification suites (`2,726,933` exact assertions covering Volumes I–IV and Counterexamples `C01–C68`, requiring zero third-party packages):

```bash
python3 docs/formal-proofs/scripts/verify_math_suites.py
```

---

## 6. Verified Compilation & Transitive Axiom Audit Record

Verified on Google Colab High-RAM CPU (`8` vCPUs, `50.99 GiB` RAM):

```text
Lean toolchain         : leanprover/lean4:v4.36.0 (commit 611c117bfaf7b7ae1cfcf246ce6fba31e8f509e9)
Mathlib4 revision      : v4.36.0 (commit fc4f59e577feb1a4956671bc04ac18aaaf8cd842)
Source manifest SHA-256: 9e4987b2a249019a2ada4fb6a628b49b505018162eaf72018a58947b5c6d6f0c
Tracked package files  : 23 (AlayaFormal.lean + AuditAxioms.lean + 18 proof modules + 3 Lake configs)
Lake build exit code   : 0 (5,734 jobs, 0 warnings)
Axiom audit exit code  : 0 (PASS)
Audited Lean modules   : 19 (18 domain proof modules + root AlayaFormal)
Total constants audited: 3,723
Total theorems audited : 2,145 (628 explicit theorem/lemma declarations across 22,132 lines)
Observed kernel axioms : [propext, Quot.sound, Classical.choice]
Zero sorryAx           : true
Zero custom axioms     : true
Only standard axioms   : true
Auditor self-test      : true
Python 12-suite check  : PASS (12 suites, 41 check groups, 2,726,933 exact assertions)
```
