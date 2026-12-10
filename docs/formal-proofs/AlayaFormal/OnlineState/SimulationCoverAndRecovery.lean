module

public import AlayaFormal.SharedCost.DynamicSupportCache
public import Mathlib.Data.Fintype.Pi
public import Mathlib.Data.Fintype.Powerset
public import Mathlib.Data.Fintype.Card
public import Mathlib.Data.Finset.Card
public import Mathlib.Data.Finset.Lattice.Fold
public import Mathlib.Order.Interval.Finset.Nat
public import Mathlib.Tactic.Linarith
public import Mathlib.Tactic.FieldSimp
public import Mathlib.Tactic.Ring
public import Mathlib.Tactic.Positivity

@[expose] public section

/-!
# Dynamic Task-Sufficient Overlapping Simulation Covers and Anti-Oscillation Competitive Recovery

Formalizes Volume I §3.4 (**Theorem 2F(1)–(3)** and **Theorem 2G(1)–(3)**, Eqs. 4.1n–4.1s),
Volume III Part I §C.7 complete proofs, and Volume IV Counterexamples **C63, C64, C65(a),
C66(a)–(b), C67**:

- **Theorem 2F(1) & Counterexample C63 (Eq. 4.1n)**:
  Zero-false-issuance no-reread definite-answer rate tight upper bound `min(1, M / n)` on `n`
  independent uniform bits across all randomized and deterministic summary encoders satisfying
  mutual information `I(X; Z) ≤ M` (or summary codebook cardinality `≤ 2^M`), fiber cardinality
  bound `|F_z| ≤ 2^(n - k(z))`, expected task-loss lower bound `1 - min(1, M / n)`, and exact
  attainment `M / n` for every `0 ≤ M ≤ n` via `M`-bit prefix storage (including `n = 3, M = 1`
  tight `1 / 3` witness).
- **Theorem 2F(2) & Counterexample C64 (Eq. 4.1o)**:
  Actionability without unique model identification
  `(∃ a ∈ A, ∀ θ ∈ V, r θ a ≤ ε) ↔ (⋂ θ ∈ V, A_ε(θ)).Nonempty ↔ min_{a ∈ A} max_{θ ∈ V} r θ a ≤ ε`,
  randomized terminal LP epigraph equivalence, suboptimal-value mergeability (C64(a)),
  non-transitivity (`{a}, {a,b}, {b}`) and non-Helly property (`{a,b}, {b,c}, {a,c}`) of binary
  action compatibility (C64(b)), and exact equivalence between `k`-message zero-error one-shot
  codes and `k`-action winning-set covers (`k*`, Eq. 4.1o, plus pre-query response-family cover).
- **Theorem 2F(3) & Counterexample C65(a) (Eq. 4.1p)**:
  Exact bidirectional (`↔`) characterization of `K`-state no-reread deterministic online summary
  automata over arbitrary valid update sequences `w ∈ Σ*` via overlapping relational simulation
  covers `(B_1, ..., B_K)`, bounded-horizon pullback mergeability, explicit `2^d`-state overlapping
  cover `∏_i J_{m_i}` (`J_false = {0, 1}, J_true = {1, 2}`) on the `d`-dimensional 3-level
  saturating ladder `Fin d → Fin 3`, and proof that every valid disjoint-partition congruence
  collapses to `x ≈ y → x = y` and forces `≥ 3^d` states (`2^d < 3^d` for all `d ≥ 1`).
- **Theorem 2G(1)–(3) & Counterexamples C66(a)–(b), C67 (Eqs. 4.1q–4.1s)**:
  - **2G(1)**: Boolean existence sufficiency vs non-idempotent cost jump `1 → 100` and `2^c`
    posterior odds (C66(a)), existential separator projection law, and shared-cost sealing
    inclusion equivalence `(∀ U ⊆ J, c(T \ U) ≤ c(S \ U)) ↔ T ⊆ S` under `w > 0` (Eq. 4.1q + C66(b)).
  - **2G(2)**: Unforgetting CEGAR termination in `≤ (A₀ \ Ω).card` steps, `3`-world `2`-source
    unpinned 1-clause recompression infinite oscillation `A_{2k+1} = D₁, A_{2k+2} = D₂` (`R = ∞`,
    C67), and dual-zone pinned no-resurrection law terminating in `≤ min((A₀ \ Ω).card, M_pin)`.
  - **2G(3)**: Immutable versioned provenance-pin soundness and single-parse bound, dual-watermark
    hysteresis bound `N_comp ≤ ⌊(A_tot - M_low) / (M_max - M_low)⌋₊` (Eq. 4.1r), arbitrary-retraction
    competitive LRU clause-reload bound `Loads_LRU ≤ (k / (k - k_opt + 1)) * Loads_OPT + k` via
    greedy `k`-distinct phase partitioning and shifted `OPT` intervals (Eq. 4.1s, `2`-competitive
    at `k = 2 k_opt - 1`), and piecewise-monotone support cache recovery bound
    `≤ (R_ret + 1) * RStar τ ε`.
-/

namespace AlayaFormal.OnlineState.SimulationCoverAndRecovery

open AlayaFormal.SharedCost

/-! ## §1. Theorem 2F(1) & Counterexample C63: Zero-False-Issuance No-Reread Coverage Tight Bound -/

section Theorem2F1

/-- Binary fact history of length `n`: `X ∈ {false, true}^n`. -/
abbrev BitHist (n : ℕ) : Type := Fin n → Bool

theorem card_bitHist (n : ℕ) : Fintype.card (BitHist n) = 2 ^ n := by
  simp

/-- Base-2 logarithm `log₂ t = ln t / ln 2`. -/
noncomputable def log2 (t : ℝ) : ℝ :=
  Real.log t / Real.log 2

lemma log_two_pos : 0 < Real.log 2 :=
  Real.log_pos one_lt_two

lemma log_le_sub_one {u : ℝ} (hu : 0 < u) : Real.log u ≤ u - 1 := by
  have hexp : Real.log u + 1 ≤ Real.exp (Real.log u) := Real.add_one_le_exp (Real.log u)
  rw [Real.exp_log hu] at hexp
  linarith

/-- Elementary Gibbs / log-sum upper bound against the uniform distribution on a finite support `F`:
any strictly positive probability distribution `q` on `F` satisfies
`∑_{x ∈ F} q(x) log₂(1 / q(x)) ≤ log₂ |F|`. -/
lemma gibbs_uniform_entropy_le_log2_card {α : Type*} (F : Finset α) (q : α → ℝ)
    (hq_pos : ∀ x ∈ F, 0 < q x) (hq_sum : ∑ x ∈ F, q x = 1) :
    ∑ x ∈ F, q x * log2 (1 / q x) ≤ log2 (F.card : ℝ) := by
  have hF_ne : F.Nonempty := by
    by_contra hemp
    rw [Finset.not_nonempty_iff_eq_empty] at hemp
    rw [hemp, Finset.sum_empty] at hq_sum
    norm_num at hq_sum
  have hcard_pos : (0 : ℝ) < (F.card : ℝ) := by
    exact_mod_cast Finset.card_pos.mpr hF_ne
  have hpt : ∀ x ∈ F,
      q x * Real.log (1 / q x) - q x * Real.log (F.card : ℝ) ≤ (1 / (F.card : ℝ)) - q x := by
    intro x hx
    have hqx : 0 < q x := hq_pos x hx
    have hu_pos : 0 < (1 / (F.card : ℝ)) / q x := div_pos (div_pos one_pos hcard_pos) hqx
    have hlog_u : Real.log ((1 / (F.card : ℝ)) / q x) =
        Real.log (1 / q x) - Real.log (F.card : ℝ) := by
      rw [Real.log_div (ne_of_gt (div_pos one_pos hcard_pos)) (ne_of_gt hqx)]
      rw [one_div, Real.log_inv, one_div, Real.log_inv]
      ring
    have hbound := log_le_sub_one hu_pos
    have hmul : q x * Real.log ((1 / (F.card : ℝ)) / q x) ≤
        q x * (((1 / (F.card : ℝ)) / q x) - 1) :=
      mul_le_mul_of_nonneg_left hbound hqx.le
    rw [hlog_u, mul_sub] at hmul
    have hsimp : q x * (((1 / (F.card : ℝ)) / q x) - 1) = (1 / (F.card : ℝ)) - q x := by
      field_simp [ne_of_gt hqx]
    linarith
  have hsum_ineq :
      ∑ x ∈ F, (q x * Real.log (1 / q x) - q x * Real.log (F.card : ℝ)) ≤
        ∑ x ∈ F, ((1 / (F.card : ℝ)) - q x) :=
    Finset.sum_le_sum hpt
  rw [Finset.sum_sub_distrib, ← Finset.sum_mul, hq_sum, one_mul,
    Finset.sum_sub_distrib, Finset.sum_const, nsmul_eq_mul, hq_sum] at hsum_ineq
  have hcancel : (F.card : ℝ) * (1 / (F.card : ℝ)) = 1 := by
    field_simp [ne_of_gt hcard_pos]
  have hln : ∑ x ∈ F, q x * Real.log (1 / q x) ≤ Real.log (F.card : ℝ) := by
    linarith
  unfold log2
  have hdiv : (∑ x ∈ F, q x * Real.log (1 / q x)) / Real.log 2 ≤
      Real.log (F.card : ℝ) / Real.log 2 :=
    div_le_div_of_nonneg_right hln log_two_pos.le
  have hrew : (∑ x ∈ F, q x * Real.log (1 / q x)) / Real.log 2 =
      ∑ x ∈ F, q x * (Real.log (1 / q x) / Real.log 2) := by
    rw [div_eq_mul_inv, Finset.sum_mul]
    refine Finset.sum_congr rfl fun x _ ↦ by ring
  rwa [hrew] at hdiv

/-- Randomized summary encoder `W(x, z) = Pr(Z = z | X = x)` from `n`-bit histories into a finite
summary alphabet `Z`. Deterministic encoders embed via indicator rows. -/
structure SummaryChannel (n : ℕ) (Z : Type*) [Fintype Z] where
  kernel  : BitHist n → Z → ℝ
  nonneg  : ∀ x z, 0 ≤ kernel x z
  row_sum : ∀ x, ∑ z : Z, kernel x z = 1

/-- Canonical embedding of a deterministic summary encoder `enc : BitHist n → Z` as a
`SummaryChannel`. -/
def detSummaryChannel {n : ℕ} {Z : Type*} [Fintype Z] [DecidableEq Z]
    (enc : BitHist n → Z) : SummaryChannel n Z where
  kernel x z := if enc x = z then 1 else 0
  nonneg x z := by split_ifs <;> norm_num
  row_sum x := by simp

/-- Induced joint probability `Pr(X = x, Z = z) = 2^{-n} W(x, z)` under uniform prior `X`. -/
noncomputable def jointProb {n : ℕ} {Z : Type*} [Fintype Z]
    (ch : SummaryChannel n Z) (x : BitHist n) (z : Z) : ℝ :=
  ((1 : ℝ) / (2 : ℝ) ^ n) * ch.kernel x z

/-- Summary marginal `Pr(Z = z) = ∑_x Pr(X = x, Z = z)`. -/
noncomputable def marginalZ {n : ℕ} {Z : Type*} [Fintype Z]
    (ch : SummaryChannel n Z) (z : Z) : ℝ :=
  ∑ x : BitHist n, jointProb ch x z

/-- Positive conditional support fiber `F_z = {x ∈ {0, 1}^n : W(x, z) > 0}` (Vol. III §C.7). -/
noncomputable def supportFiber {n : ℕ} {Z : Type*} [Fintype Z]
    (ch : SummaryChannel n Z) (z : Z) : Finset (BitHist n) :=
  open Classical in
  Finset.univ.filter fun x ↦ 0 < ch.kernel x z

/-- Summary Shannon entropy `H(Z)` in bits. -/
noncomputable def entropyZ {n : ℕ} {Z : Type*} [Fintype Z]
    (ch : SummaryChannel n Z) : ℝ :=
  ∑ z : Z, marginalZ ch z * log2 (1 / marginalZ ch z)

/-- Conditional Shannon entropy `H(X | Z)` in bits. -/
noncomputable def condEntropyXZ {n : ℕ} {Z : Type*} [Fintype Z]
    (ch : SummaryChannel n Z) : ℝ :=
  ∑ z : Z, ∑ x : BitHist n, jointProb ch x z * log2 (marginalZ ch z / jointProb ch x z)

/-- Shannon mutual information `I(X; Z)` in bits under uniform `n`-bit history `X`. -/
noncomputable def mutualInfo {n : ℕ} {Z : Type*} [Fintype Z]
    (ch : SummaryChannel n Z) : ℝ :=
  ∑ z : Z, ∑ x : BitHist n,
    jointProb ch x z * log2 (jointProb ch x z / (((1 : ℝ) / (2 : ℝ) ^ n) * marginalZ ch z))

lemma jointProb_nonneg {n : ℕ} {Z : Type*} [Fintype Z]
    (ch : SummaryChannel n Z) (x : BitHist n) (z : Z) :
    0 ≤ jointProb ch x z :=
  mul_nonneg (by positivity) (ch.nonneg x z)

lemma marginalZ_nonneg {n : ℕ} {Z : Type*} [Fintype Z]
    (ch : SummaryChannel n Z) (z : Z) :
    0 ≤ marginalZ ch z :=
  Finset.sum_nonneg fun x _ ↦ jointProb_nonneg ch x z

lemma sum_marginalZ {n : ℕ} {Z : Type*} [Fintype Z] (ch : SummaryChannel n Z) :
    ∑ z : Z, marginalZ ch z = 1 := by
  unfold marginalZ jointProb
  rw [Finset.sum_comm]
  have hrow : ∀ x : BitHist n,
      ∑ z : Z, ((1 : ℝ) / (2 : ℝ) ^ n) * ch.kernel x z = (1 : ℝ) / (2 : ℝ) ^ n := by
    intro x
    rw [← Finset.mul_sum, ch.row_sum x, mul_one]
  simp_rw [hrow]
  rw [Finset.sum_const, Finset.card_univ, card_bitHist, nsmul_eq_mul]
  push_cast
  have h2n : ((2 : ℝ) ^ n) ≠ 0 := by positivity
  field_simp [h2n]

lemma kernel_le_one {n : ℕ} {Z : Type*} [Fintype Z]
    (ch : SummaryChannel n Z) (x : BitHist n) (z : Z) :
    ch.kernel x z ≤ 1 := by
  have hle : ch.kernel x z ≤ ∑ z' : Z, ch.kernel x z' :=
    Finset.single_le_sum (fun z' _ ↦ ch.nonneg x z') (Finset.mem_univ z)
  linarith [ch.row_sum x]

lemma jointProb_pos_iff {n : ℕ} {Z : Type*} [Fintype Z]
    (ch : SummaryChannel n Z) (x : BitHist n) (z : Z) :
    0 < jointProb ch x z ↔ 0 < ch.kernel x z := by
  unfold jointProb
  have h2 : (0 : ℝ) < (1 : ℝ) / (2 : ℝ) ^ n := by positivity
  exact mul_pos_iff_of_pos_left h2

lemma jointProb_le_marginalZ {n : ℕ} {Z : Type*} [Fintype Z]
    (ch : SummaryChannel n Z) (x : BitHist n) (z : Z) :
    jointProb ch x z ≤ marginalZ ch z :=
  Finset.single_le_sum (fun x' _ ↦ jointProb_nonneg ch x' z) (Finset.mem_univ x)

/-- Exact identity `I(X; Z) = n - H(X | Z)` under uniform `n`-bit prior `H(X) = n`. -/
theorem mutualInfo_eq_sub_condEntropyXZ {n : ℕ} {Z : Type*} [Fintype Z]
    (ch : SummaryChannel n Z) :
    mutualInfo ch = (n : ℝ) - condEntropyXZ ch := by
  have hpt : ∀ z : Z, ∀ x : BitHist n,
      jointProb ch x z * log2 (jointProb ch x z / (((1 : ℝ) / (2 : ℝ) ^ n) * marginalZ ch z)) =
        jointProb ch x z * (n : ℝ) -
          jointProb ch x z * log2 (marginalZ ch z / jointProb ch x z) := by
    intro z x
    by_cases hkz : ch.kernel x z = 0
    · simp [jointProb, hkz]
    · have hk_pos : 0 < ch.kernel x z := lt_of_le_of_ne (ch.nonneg x z) (Ne.symm hkz)
      have hp_pos : 0 < jointProb ch x z := (jointProb_pos_iff ch x z).mpr hk_pos
      have hm_pos : 0 < marginalZ ch z := lt_of_lt_of_le hp_pos (jointProb_le_marginalZ ch x z)
      have h2n_pos : (0 : ℝ) < (2 : ℝ) ^ n := by positivity
      have ha_pos : 0 < jointProb ch x z / (((1 : ℝ) / (2 : ℝ) ^ n) * marginalZ ch z) :=
        div_pos hp_pos (mul_pos (by positivity) hm_pos)
      have hb_pos : 0 < marginalZ ch z / jointProb ch x z := div_pos hm_pos hp_pos
      have hprod :
          (jointProb ch x z / (((1 : ℝ) / (2 : ℝ) ^ n) * marginalZ ch z)) *
            (marginalZ ch z / jointProb ch x z) = (2 : ℝ) ^ n := by
        field_simp [ne_of_gt hp_pos, ne_of_gt hm_pos, ne_of_gt h2n_pos]
      have hlog :
          Real.log (jointProb ch x z / (((1 : ℝ) / (2 : ℝ) ^ n) * marginalZ ch z)) +
            Real.log (marginalZ ch z / jointProb ch x z) = (n : ℝ) * Real.log 2 := by
        rw [← Real.log_mul (ne_of_gt ha_pos) (ne_of_gt hb_pos), hprod, Real.log_pow]
      unfold log2
      have hlog2 :
          Real.log (jointProb ch x z / (((1 : ℝ) / (2 : ℝ) ^ n) * marginalZ ch z)) / Real.log 2 =
            (n : ℝ) - Real.log (marginalZ ch z / jointProb ch x z) / Real.log 2 := by
        have hA_eq :
            Real.log (jointProb ch x z / (((1 : ℝ) / (2 : ℝ) ^ n) * marginalZ ch z)) =
              (n : ℝ) * Real.log 2 - Real.log (marginalZ ch z / jointProb ch x z) := by
          linarith
        rw [hA_eq, sub_div, mul_div_cancel_right₀ _ (ne_of_gt log_two_pos)]
      rw [hlog2]
      ring
  unfold mutualInfo condEntropyXZ
  simp_rw [hpt, Finset.sum_sub_distrib, ← Finset.sum_mul]
  have htot : (∑ z : Z, ∑ x : BitHist n, jointProb ch x z) * (n : ℝ) = (n : ℝ) := by
    have h1 : ∑ z : Z, ∑ x : BitHist n, jointProb ch x z = 1 := sum_marginalZ ch
    rw [h1, one_mul]
  linarith

/-- Non-negativity of `H(Z | X)` yields `I(X; Z) ≤ H(Z)`, and Gibbs' inequality yields
`H(Z) ≤ log₂ |Z|`. -/
theorem mutualInfo_le_entropyZ_le_log2_card {n : ℕ} {Z : Type*} [Fintype Z]
    (ch : SummaryChannel n Z) :
    mutualInfo ch ≤ entropyZ ch ∧ entropyZ ch ≤ log2 (Fintype.card Z : ℝ) := by
  have h1 : mutualInfo ch ≤ entropyZ ch := by
    unfold mutualInfo entropyZ
    refine Finset.sum_le_sum fun z _ ↦ ?_
    have hinner :
        ∑ x : BitHist n,
            jointProb ch x z *
              log2 (jointProb ch x z / (((1 : ℝ) / (2 : ℝ) ^ n) * marginalZ ch z)) ≤
          ∑ x : BitHist n, jointProb ch x z * log2 (1 / marginalZ ch z) := by
      refine Finset.sum_le_sum fun x _ ↦ ?_
      by_cases hkz : ch.kernel x z = 0
      · simp [jointProb, hkz]
      · have hk_pos : 0 < ch.kernel x z := lt_of_le_of_ne (ch.nonneg x z) (Ne.symm hkz)
        have hp_pos : 0 < jointProb ch x z := (jointProb_pos_iff ch x z).mpr hk_pos
        have hm_pos : 0 < marginalZ ch z := lt_of_lt_of_le hp_pos (jointProb_le_marginalZ ch x z)
        have h2n_pos : (0 : ℝ) < (2 : ℝ) ^ n := by positivity
        have hquot_eq :
            jointProb ch x z / (((1 : ℝ) / (2 : ℝ) ^ n) * marginalZ ch z) =
              ch.kernel x z / marginalZ ch z := by
          unfold jointProb
          field_simp [ne_of_gt hm_pos, ne_of_gt h2n_pos]
        rw [hquot_eq]
        have hle_q : ch.kernel x z / marginalZ ch z ≤ 1 / marginalZ ch z :=
          div_le_div_of_nonneg_right (kernel_le_one ch x z) hm_pos.le
        have hlog_le :
            log2 (ch.kernel x z / marginalZ ch z) ≤ log2 (1 / marginalZ ch z) :=
          div_le_div_of_nonneg_right
            (Real.log_le_log (div_pos hk_pos hm_pos) hle_q) log_two_pos.le
        exact mul_le_mul_of_nonneg_left hlog_le hp_pos.le
    simpa [← Finset.sum_mul, marginalZ] using hinner
  have h2 : entropyZ ch ≤ log2 (Fintype.card Z : ℝ) := by
    open Classical in
    let Zpos : Finset Z := Finset.univ.filter fun z ↦ 0 < marginalZ ch z
    have hsum_eq :
        entropyZ ch = ∑ z ∈ Zpos, marginalZ ch z * log2 (1 / marginalZ ch z) := by
      unfold entropyZ
      symm
      refine Finset.sum_subset (Finset.filter_subset _ _) fun z _ hz_not ↦ ?_
      simp only [Zpos, Finset.mem_filter, Finset.mem_univ, true_and] at hz_not
      have hz0 : marginalZ ch z = 0 := le_antisymm (le_of_not_gt hz_not) (marginalZ_nonneg ch z)
      simp [hz0]
    have hZpos_sum : ∑ z ∈ Zpos, marginalZ ch z = 1 := by
      rw [← sum_marginalZ ch]
      refine Finset.sum_subset (Finset.filter_subset _ _) fun z _ hz_not ↦ ?_
      simp only [Zpos, Finset.mem_filter, Finset.mem_univ, true_and] at hz_not
      exact le_antisymm (le_of_not_gt hz_not) (marginalZ_nonneg ch z)
    have hZpos_ne : Zpos.Nonempty := by
      by_contra hemp
      rw [Finset.not_nonempty_iff_eq_empty] at hemp
      rw [hemp, Finset.sum_empty] at hZpos_sum
      norm_num at hZpos_sum
    have hgibbs := gibbs_uniform_entropy_le_log2_card Zpos (marginalZ ch)
      (fun z hz ↦ (Finset.mem_filter.mp hz).2) hZpos_sum
    have hcard_pos : (0 : ℝ) < (Zpos.card : ℝ) := by
      exact_mod_cast Finset.card_pos.mpr hZpos_ne
    have hcard_le : (Zpos.card : ℝ) ≤ (Fintype.card Z : ℝ) := by
      exact_mod_cast Finset.card_le_univ Zpos
    have hlog_card : log2 (Zpos.card : ℝ) ≤ log2 (Fintype.card Z : ℝ) :=
      div_le_div_of_nonneg_right (Real.log_le_log hcard_pos hcard_le) log_two_pos.le
    linarith
  exact ⟨h1, h2⟩

/-- Query decoder reading `(z, i)` without external reread and outputting `some false`, `some true`,
or `none` (`"unknown"` / abstain). -/
abbrev BitDecoder (n : ℕ) (Z : Type*) := Z → Fin n → Option Bool

/-- Zero-false-issuance safety constraint: on every positive-probability `(x, z)` pair and query
index `i`, outputting `some b` forces `x i = b` (never issuing the opposite bit). -/
def IsZeroFalseIssuance {n : ℕ} {Z : Type*} [Fintype Z]
    (ch : SummaryChannel n Z) (dec : BitDecoder n Z) : Prop :=
  ∀ x z, 0 < ch.kernel x z → ∀ i b, dec z i = some b → x i = b

/-- Set of coordinates on which decoder `dec(z, ·)` issues a definite `0/1` bit. -/
def fixedCoords {n : ℕ} {Z : Type*} (dec : BitDecoder n Z) (z : Z) : Finset (Fin n) :=
  Finset.univ.filter fun i ↦ (dec z i).isSome

/-- Coordinates taking a constant value across the entire fiber `F ⊆ {0, 1}^n` (Vol. III §C.7). -/
def fiberConstCoords {n : ℕ} (F : Finset (BitHist n)) : Finset (Fin n) :=
  Finset.univ.filter fun i ↦ ∀ x ∈ F, ∀ y ∈ F, x i = y i

/-- Under zero-false-issuance, every coordinate answered definitely at `z` is constant on `F_z`. -/
theorem fixedCoords_subset_fiberConstCoords {n : ℕ} {Z : Type*} [Fintype Z]
    {ch : SummaryChannel n Z} {dec : BitDecoder n Z} (hzfi : IsZeroFalseIssuance ch dec) (z : Z) :
    fixedCoords dec z ⊆ fiberConstCoords (supportFiber ch z) := by
  intro i hi
  simp only [fixedCoords, Finset.mem_filter, Finset.mem_univ, true_and] at hi
  simp only [fiberConstCoords, Finset.mem_filter, Finset.mem_univ, true_and]
  intro x hx y hy
  open Classical in
  simp only [supportFiber, Finset.mem_filter, Finset.mem_univ, true_and] at hx hy
  cases hdec : dec z i with
  | none => simp [hdec] at hi
  | some b =>
    rw [hzfi x z hx i b hdec, hzfi y z hy i b hdec]

/-- Fiber cardinality bound `|F| ≤ 2^{n - k(F)}` for any nonempty fiber `F` with `k(F)` constant
coordinates (Vol. III §C.7). -/
theorem fiber_card_le_two_pow_sub_constCoords {n : ℕ} (F : Finset (BitHist n)) :
    F.card ≤ 2 ^ (n - (fiberConstCoords F).card) := by
  open Classical in
  by_cases hF : F.Nonempty
  · rcases hF with ⟨x₀, hx₀⟩
    let S := fiberConstCoords F
    let U : Finset (Fin n) := Finset.univ \ S
    let restrict : BitHist n → (↥U → Bool) := fun x j ↦ x j.1
    have hinj : Set.InjOn restrict (F : Set (BitHist n)) := by
      intro x₁ hx₁ x₂ hx₂ hEq
      funext i
      by_cases hi : i ∈ S
      · simp only [S, fiberConstCoords, Finset.mem_filter, Finset.mem_univ, true_and] at hi
        exact (hi x₁ hx₁ x₀ hx₀).trans (hi x₂ hx₂ x₀ hx₀).symm
      · have hiU : i ∈ U := Finset.mem_sdiff.mpr ⟨Finset.mem_univ i, hi⟩
        exact congrFun hEq ⟨i, hiU⟩
    have hcard_img : F.card = (F.image restrict).card :=
      (Finset.card_image_of_injOn hinj).symm
    have hle_univ : (F.image restrict).card ≤ Fintype.card (↥U → Bool) :=
      Finset.card_le_univ (F.image restrict)
    have hU_card : Fintype.card ↥U = n - S.card := by
      rw [Fintype.card_coe, Finset.card_sdiff, Finset.inter_univ,
        Finset.card_univ, Fintype.card_fin]
    rw [hcard_img]
    calc (F.image restrict).card
        ≤ Fintype.card (↥U → Bool) := hle_univ
      _ = 2 ^ (Fintype.card ↥U) := by simp
      _ = 2 ^ (n - S.card) := by rw [hU_card]
  · rw [Finset.not_nonempty_iff_eq_empty] at hF
    rw [hF, Finset.card_empty]
    exact Nat.zero_le _

/-- Under zero-false-issuance, positive support fiber `F_z` satisfies
`|F_z| ≤ 2^{n - |fixedCoords(z)|}`. -/
theorem supportFiber_card_le_two_pow_sub_fixedCoords {n : ℕ} {Z : Type*} [Fintype Z]
    {ch : SummaryChannel n Z} {dec : BitDecoder n Z} (hzfi : IsZeroFalseIssuance ch dec) (z : Z) :
    (supportFiber ch z).card ≤ 2 ^ (n - (fixedCoords dec z).card) := by
  have hsub := Finset.card_le_card (fixedCoords_subset_fiberConstCoords hzfi z)
  have hpow : 2 ^ (n - (fiberConstCoords (supportFiber ch z)).card) ≤
      2 ^ (n - (fixedCoords dec z).card) :=
    Nat.pow_le_pow_right (by decide) (Nat.sub_le_sub_left hsub n)
  exact le_trans (fiber_card_le_two_pow_sub_constCoords (supportFiber ch z)) hpow

/-- Definite-answer probability `Pr(dec(Z, I) ∈ {0, 1})` across `X ~ Unif({0, 1}^n)`,
`Z ~ ch(X, ·)`, and independent `I ~ Unif(Fin n)`. -/
noncomputable def definiteAnswerProb {n : ℕ} {Z : Type*} [Fintype Z]
    (ch : SummaryChannel n Z) (dec : BitDecoder n Z) : ℝ :=
  ∑ x : BitHist n, ∑ z : Z, ∑ i : Fin n,
    jointProb ch x z * ((1 : ℝ) / (n : ℝ)) * (if (dec z i).isSome then 1 else 0)

/-- Expected task loss `1 - Pr(dec(Z, I) ∈ {0, 1})` when correct definite issuance has reward `1`
and abstention (`none`) has reward `0` (under zero-false-issuance). -/
noncomputable def expectedAbstainLoss {n : ℕ} {Z : Type*} [Fintype Z]
    (ch : SummaryChannel n Z) (dec : BitDecoder n Z) : ℝ :=
  1 - definiteAnswerProb ch dec

lemma definiteAnswerProb_eq_expected_fixedCoords {n : ℕ} {Z : Type*} [Fintype Z]
    (ch : SummaryChannel n Z) (dec : BitDecoder n Z) :
    definiteAnswerProb ch dec =
      ((1 : ℝ) / (n : ℝ)) * ∑ z : Z, marginalZ ch z * ((fixedCoords dec z).card : ℝ) := by
  unfold definiteAnswerProb
  rw [Finset.sum_comm]
  have hinner_i : ∀ z : Z,
      (∑ i : Fin n, (if (dec z i).isSome then (1 : ℝ) else 0)) = ((fixedCoords dec z).card : ℝ) := by
    intro z
    unfold fixedCoords
    rw [← Finset.sum_filter]
    simp
  have hz : ∀ z : Z,
      (∑ x : BitHist n, ∑ i : Fin n,
        jointProb ch x z * ((1 : ℝ) / (n : ℝ)) * (if (dec z i).isSome then 1 else 0)) =
      ((1 : ℝ) / (n : ℝ)) * (marginalZ ch z * ((fixedCoords dec z).card : ℝ)) := by
    intro z
    have hx : ∀ x : BitHist n,
        (∑ i : Fin n,
          jointProb ch x z * ((1 : ℝ) / (n : ℝ)) * (if (dec z i).isSome then 1 else 0)) =
        jointProb ch x z * ((1 : ℝ) / (n : ℝ)) * ((fixedCoords dec z).card : ℝ) := by
      intro x
      rw [← Finset.mul_sum, hinner_i z]
    simp_rw [hx]
    have hpull :
        (∑ x : BitHist n,
          jointProb ch x z * ((1 : ℝ) / (n : ℝ)) * ((fixedCoords dec z).card : ℝ)) =
        (∑ x : BitHist n, jointProb ch x z) *
          (((1 : ℝ) / (n : ℝ)) * ((fixedCoords dec z).card : ℝ)) := by
      simp_rw [mul_assoc]
      rw [← Finset.sum_mul]
    rw [hpull]
    unfold marginalZ
    ring
  simp_rw [hz, ← Finset.mul_sum]

/-- Key entropy-counting inequality of Vol. III §C.7: under zero-false-issuance,
`E[|fixedCoords(Z)|] ≤ n - H(X | Z) = I(X; Z)`. -/
theorem expected_fixedCoords_le_mutualInfo {n : ℕ} {Z : Type*} [Fintype Z]
    {ch : SummaryChannel n Z} {dec : BitDecoder n Z} (hzfi : IsZeroFalseIssuance ch dec) :
    (∑ z : Z, marginalZ ch z * ((fixedCoords dec z).card : ℝ)) ≤ mutualInfo ch := by
  rw [mutualInfo_eq_sub_condEntropyXZ ch]
  have hn_eq : (n : ℝ) = ∑ z : Z, marginalZ ch z * (n : ℝ) := by
    rw [← Finset.sum_mul, sum_marginalZ ch, one_mul]
  rw [hn_eq]
  unfold condEntropyXZ
  rw [← Finset.sum_sub_distrib]
  refine Finset.sum_le_sum fun z _ ↦ ?_
  by_cases hmz : marginalZ ch z = 0
  · have hall0 : ∀ x : BitHist n, jointProb ch x z = 0 := fun x ↦
      le_antisymm (by linarith [jointProb_le_marginalZ ch x z]) (jointProb_nonneg ch x z)
    simp [hmz, hall0]
  · have hmz_pos : 0 < marginalZ ch z := lt_of_le_of_ne (marginalZ_nonneg ch z) (Ne.symm hmz)
    let F := supportFiber ch z
    let q : BitHist n → ℝ := fun x ↦ jointProb ch x z / marginalZ ch z
    have hq_pos : ∀ x ∈ F, 0 < q x := by
      intro x hx
      open Classical in
      simp only [F, supportFiber, Finset.mem_filter, Finset.mem_univ, true_and] at hx
      exact div_pos ((jointProb_pos_iff ch x z).mpr hx) hmz_pos
    have hF_sum_jp : ∑ x ∈ F, jointProb ch x z = marginalZ ch z := by
      unfold marginalZ
      refine Finset.sum_subset (Finset.subset_univ F) fun x _ hx_not ↦ ?_
      open Classical in
      simp only [F, supportFiber, Finset.mem_filter, Finset.mem_univ, true_and] at hx_not
      have hk0 : ch.kernel x z = 0 := le_antisymm (le_of_not_gt hx_not) (ch.nonneg x z)
      simp [jointProb, hk0]
    have hq_sum : ∑ x ∈ F, q x = 1 := by
      dsimp only [q]
      simp_rw [div_eq_mul_inv]
      rw [← Finset.sum_mul, hF_sum_jp, mul_inv_cancel₀ (ne_of_gt hmz_pos)]
    have hF_ne : F.Nonempty := by
      by_contra hemp
      rw [Finset.not_nonempty_iff_eq_empty] at hemp
      rw [hemp, Finset.sum_empty] at hq_sum
      norm_num at hq_sum
    have hgibbs := gibbs_uniform_entropy_le_log2_card F q hq_pos hq_sum
    have hcond_z :
        (∑ x : BitHist n, jointProb ch x z * log2 (marginalZ ch z / jointProb ch x z)) =
          marginalZ ch z * ∑ x ∈ F, q x * log2 (1 / q x) := by
      have hsub :
          (∑ x : BitHist n, jointProb ch x z * log2 (marginalZ ch z / jointProb ch x z)) =
            ∑ x ∈ F, jointProb ch x z * log2 (marginalZ ch z / jointProb ch x z) := by
        symm
        refine Finset.sum_subset (Finset.subset_univ F) fun x _ hx_not ↦ ?_
        open Classical in
        simp only [F, supportFiber, Finset.mem_filter, Finset.mem_univ, true_and] at hx_not
        have hk0 : ch.kernel x z = 0 := le_antisymm (le_of_not_gt hx_not) (ch.nonneg x z)
        simp [jointProb, hk0]
      rw [hsub, Finset.mul_sum]
      refine Finset.sum_congr rfl fun x _ ↦ ?_
      dsimp only [q]
      have h1 : 1 / (jointProb ch x z / marginalZ ch z) = marginalZ ch z / jointProb ch x z :=
        one_div_div _ _
      rw [h1]
      have h2 : marginalZ ch z * (jointProb ch x z / marginalZ ch z) = jointProb ch x z :=
        mul_div_cancel₀ _ (ne_of_gt hmz_pos)
      calc jointProb ch x z * log2 (marginalZ ch z / jointProb ch x z)
          = (marginalZ ch z * (jointProb ch x z / marginalZ ch z)) *
              log2 (marginalZ ch z / jointProb ch x z) := by rw [h2]
        _ = marginalZ ch z *
              ((jointProb ch x z / marginalZ ch z) *
                log2 (marginalZ ch z / jointProb ch x z)) := by ring
    have hF_card_pos : (0 : ℝ) < (F.card : ℝ) := by
      exact_mod_cast Finset.card_pos.mpr hF_ne
    have hcard_le : (F.card : ℝ) ≤ (2 : ℝ) ^ (n - (fixedCoords dec z).card) := by
      exact_mod_cast supportFiber_card_le_two_pow_sub_fixedCoords hzfi z
    have hfixed_le_n : (fixedCoords dec z).card ≤ n := by
      calc (fixedCoords dec z).card
          ≤ Fintype.card (Fin n) := Finset.card_le_univ _
        _ = n := Fintype.card_fin n
    have hlog2_card : log2 (F.card : ℝ) ≤ (n : ℝ) - ((fixedCoords dec z).card : ℝ) := by
      unfold log2
      have hln : Real.log (F.card : ℝ) ≤
          Real.log ((2 : ℝ) ^ (n - (fixedCoords dec z).card)) :=
        Real.log_le_log hF_card_pos hcard_le
      rw [Real.log_pow, Nat.cast_sub hfixed_le_n] at hln
      have hdiv : Real.log (F.card : ℝ) / Real.log 2 ≤
          (((n : ℝ) - ((fixedCoords dec z).card : ℝ)) * Real.log 2) / Real.log 2 :=
        div_le_div_of_nonneg_right hln log_two_pos.le
      rwa [mul_div_cancel_right₀ _ (ne_of_gt log_two_pos)] at hdiv
    have hcomb : ∑ x ∈ F, q x * log2 (1 / q x) ≤ (n : ℝ) - ((fixedCoords dec z).card : ℝ) :=
      le_trans hgibbs hlog2_card
    have hmul := mul_le_mul_of_nonneg_left hcomb hmz_pos.le
    rw [hcond_z]
    linarith

/-- **Theorem 2F(1) (Zero-False-Issuance No-Reread Coverage Tight Bound, Vol. I Eq. 4.1n &
Vol. III §C.7)**:
For `n ≥ 1` independent uniform history bits, any randomized or deterministic summary encoder `ch`
with mutual information `I(X; Z) ≤ M` and any zero-false-issuance decoder `dec` without external
reread has definite-answer probability bounded by `min 1 (M / n)`. -/
theorem thm2F_1_zero_false_issuance_coverage_bound {n : ℕ} (hn : 1 ≤ n)
    {Z : Type*} [Fintype Z] {ch : SummaryChannel n Z} {dec : BitDecoder n Z}
    (hzfi : IsZeroFalseIssuance ch dec) {M : ℝ} (hMI : mutualInfo ch ≤ M) :
    definiteAnswerProb ch dec ≤ min 1 (M / (n : ℝ)) := by
  have hn_pos : (0 : ℝ) < (n : ℝ) := by exact_mod_cast (show 0 < n by omega)
  rw [definiteAnswerProb_eq_expected_fixedCoords]
  refine le_min ?_ ?_
  · have hle_n :
        (∑ z : Z, marginalZ ch z * ((fixedCoords dec z).card : ℝ)) ≤ (n : ℝ) := by
      have hcard_le : ∀ z : Z, ((fixedCoords dec z).card : ℝ) ≤ (n : ℝ) := fun z ↦ by
        have hnat : (fixedCoords dec z).card ≤ n := by
          have h1 : (fixedCoords dec z).card ≤ Fintype.card (Fin n) := Finset.card_le_univ _
          rwa [Fintype.card_fin] at h1
        exact_mod_cast hnat
      calc ∑ z : Z, marginalZ ch z * ((fixedCoords dec z).card : ℝ)
          ≤ ∑ z : Z, marginalZ ch z * (n : ℝ) :=
            Finset.sum_le_sum fun z _ ↦
              mul_le_mul_of_nonneg_left (hcard_le z) (marginalZ_nonneg ch z)
        _ = (n : ℝ) := by rw [← Finset.sum_mul, sum_marginalZ ch, one_mul]
    calc ((1 : ℝ) / (n : ℝ)) * ∑ z : Z, marginalZ ch z * ((fixedCoords dec z).card : ℝ)
        ≤ ((1 : ℝ) / (n : ℝ)) * (n : ℝ) :=
          mul_le_mul_of_nonneg_left hle_n (by positivity)
      _ = 1 := one_div_mul_cancel (ne_of_gt hn_pos)
  · have hexp := le_trans (expected_fixedCoords_le_mutualInfo hzfi) hMI
    calc ((1 : ℝ) / (n : ℝ)) * ∑ z : Z, marginalZ ch z * ((fixedCoords dec z).card : ℝ)
        ≤ ((1 : ℝ) / (n : ℝ)) * M :=
          mul_le_mul_of_nonneg_left hexp (by positivity)
      _ = M / (n : ℝ) := by ring

/-- Bounded-codebook corollary of Theorem 2F(1): any randomized or deterministic summary encoder
into a finite codebook `Z` with `|Z| ≤ 2^M` (`M : ℕ`) automatically satisfies `I(X; Z) ≤ M` and
`definiteAnswerProb ≤ min 1 (M / n)`. -/
theorem thm2F_1_bounded_codebook_coverage_bound {n M : ℕ} (hn : 1 ≤ n)
    {Z : Type*} [Fintype Z] {ch : SummaryChannel n Z} {dec : BitDecoder n Z}
    (hzfi : IsZeroFalseIssuance ch dec) (hcard : Fintype.card Z ≤ 2 ^ M) :
    definiteAnswerProb ch dec ≤ min 1 ((M : ℝ) / (n : ℝ)) := by
  have hZ_ne : Nonempty Z := by
    let x₀ : BitHist n := fun _ ↦ false
    have hsum := ch.row_sum x₀
    by_contra hemp
    rw [not_nonempty_iff] at hemp
    have : (∑ z : Z, ch.kernel x₀ z) = 0 := Finset.sum_of_isEmpty _
    linarith
  have hZ_pos : (0 : ℝ) < (Fintype.card Z : ℝ) := by
    exact_mod_cast Fintype.card_pos
  have hcard_r : (Fintype.card Z : ℝ) ≤ (2 : ℝ) ^ M := by exact_mod_cast hcard
  have hlog2_le : log2 (Fintype.card Z : ℝ) ≤ (M : ℝ) := by
    unfold log2
    have hln : Real.log (Fintype.card Z : ℝ) ≤ Real.log ((2 : ℝ) ^ M) :=
      Real.log_le_log hZ_pos hcard_r
    rw [Real.log_pow] at hln
    have hdiv : Real.log (Fintype.card Z : ℝ) / Real.log 2 ≤
        ((M : ℝ) * Real.log 2) / Real.log 2 :=
      div_le_div_of_nonneg_right hln log_two_pos.le
    rwa [mul_div_cancel_right₀ _ (ne_of_gt log_two_pos)] at hdiv
  have hmi_ent := mutualInfo_le_entropyZ_le_log2_card ch
  exact thm2F_1_zero_false_issuance_coverage_bound hn hzfi
    (le_trans hmi_ent.1 (le_trans hmi_ent.2 hlog2_le))

/-- Deterministic `Fin K`-codebook specialization (`K ≤ 2^M`): any deterministic encoder
`enc : BitHist n → Fin K` and zero-false-issuance decoder `dec : Fin K → Fin n → Option Bool`
satisfies `definiteAnswerProb ≤ min 1 (M / n)`. -/
theorem thm2F_1_deterministic_fin_code_coverage_bound {n M K : ℕ} (hn : 1 ≤ n)
    (enc : BitHist n → Fin K) (dec : BitDecoder n (Fin K))
    (hzfi_det : ∀ x i b, dec (enc x) i = some b → x i = b)
    (hK : K ≤ 2 ^ M) :
    definiteAnswerProb (detSummaryChannel enc) dec ≤ min 1 ((M : ℝ) / (n : ℝ)) := by
  have hzfi : IsZeroFalseIssuance (detSummaryChannel enc) dec := by
    intro x z hkz i b hdec
    dsimp only [detSummaryChannel] at hkz
    split_ifs at hkz with henc
    · subst henc
      exact hzfi_det x i b hdec
    · linarith
  exact thm2F_1_bounded_codebook_coverage_bound hn hzfi (by simpa using hK)

/-- Expected task-loss lower bound under unit reward for correct answer and zero reward for abstain:
`expectedAbstainLoss ≥ 1 - min 1 (M / n)`. -/
theorem thm2F_1_expected_loss_lower_bound {n : ℕ} (hn : 1 ≤ n)
    {Z : Type*} [Fintype Z] {ch : SummaryChannel n Z} {dec : BitDecoder n Z}
    (hzfi : IsZeroFalseIssuance ch dec) {M : ℝ} (hMI : mutualInfo ch ≤ M) :
    1 - min 1 (M / (n : ℝ)) ≤ expectedAbstainLoss ch dec := by
  unfold expectedAbstainLoss
  linarith [thm2F_1_zero_false_issuance_coverage_bound hn hzfi hMI]

/-- Counterexample C63 prefix encoder: stores the first `M` bits `(X_1, ..., X_M)` (`M ≤ n`). -/
def c63PrefixEnc {n M : ℕ} (hMn : M ≤ n) (x : BitHist n) : BitHist M :=
  fun j ↦ x ⟨j.1, lt_of_lt_of_le j.2 hMn⟩

/-- Counterexample C63 prefix decoder: outputs `some z_i` for `i < M` and `none` for `i ≥ M`. -/
def c63PrefixDec (n M : ℕ) (z : BitHist M) (i : Fin n) : Option Bool :=
  if h : i.1 < M then some (z ⟨i.1, h⟩) else none

/-- **Counterexample C63 (Exact Attainment of `M / n` for all `0 ≤ M ≤ n`, Vol. I Eq. 4.1n &
Vol. III §C.7)**:
Storing the first `M` bits uses `2^M` summary codes (`I(X; Z) ≤ M`), satisfies zero-false-issuance,
and achieves exact definite-answer coverage `M / n = min 1 (M / n)`. -/
theorem c63_prefix_code_exact_attainment {n M : ℕ} (hn : 1 ≤ n) (hMn : M ≤ n) :
    let ch := detSummaryChannel (c63PrefixEnc hMn)
    let dec := c63PrefixDec n M
    Fintype.card (BitHist M) = 2 ^ M ∧
      mutualInfo ch ≤ (M : ℝ) ∧
      IsZeroFalseIssuance ch dec ∧
      definiteAnswerProb ch dec = (M : ℝ) / (n : ℝ) ∧
      definiteAnswerProb ch dec = min 1 ((M : ℝ) / (n : ℝ)) := by
  intro ch dec
  have hcard : Fintype.card (BitHist M) = 2 ^ M := card_bitHist M
  have hcard_r : (Fintype.card (BitHist M) : ℝ) = (2 : ℝ) ^ M := by exact_mod_cast hcard
  have hmi_le : mutualInfo ch ≤ (M : ℝ) := by
    have h12 := mutualInfo_le_entropyZ_le_log2_card ch
    have hlog : log2 (Fintype.card (BitHist M) : ℝ) = (M : ℝ) := by
      unfold log2
      rw [hcard_r, Real.log_pow, mul_div_cancel_right₀ _ (ne_of_gt log_two_pos)]
    linarith
  have hzfi : IsZeroFalseIssuance ch dec := by
    intro x z hkz i b hdec
    dsimp only [ch, detSummaryChannel] at hkz
    split_ifs at hkz with henc
    · subst henc
      dsimp only [dec, c63PrefixDec, c63PrefixEnc] at hdec
      by_cases hlt : i.1 < M
      · simp only [hlt, ↓reduceDIte, Option.some.injEq] at hdec
        have hfin : (⟨i.1, lt_of_lt_of_le hlt hMn⟩ : Fin n) = i := Fin.ext rfl
        rw [hfin] at hdec
        exact hdec
      · simp [hlt] at hdec
    · linarith
  have hfixed_card : ∀ z : BitHist M, (fixedCoords dec z).card = M := by
    intro z
    let emb : Fin M → Fin n := fun j ↦ ⟨j.1, lt_of_lt_of_le j.2 hMn⟩
    have heq : fixedCoords dec z = Finset.univ.image emb := by
      ext i
      simp only [fixedCoords, Finset.mem_filter, Finset.mem_univ, true_and, Finset.mem_image]
      dsimp only [dec, c63PrefixDec, emb]
      constructor
      · intro his
        split_ifs at his with hlt
        · exact ⟨⟨i.1, hlt⟩, Fin.ext rfl⟩
        · simp at his
      · rintro ⟨j, rfl⟩
        simp [j.2]
    have hinj : Function.Injective emb := fun j₁ j₂ h ↦
      Fin.ext (by simpa [emb] using congrArg (fun k : Fin n ↦ k.1) h)
    rw [heq, Finset.card_image_of_injective _ hinj, Finset.card_univ, Fintype.card_fin]
  have hn_pos : (0 : ℝ) < (n : ℝ) := by exact_mod_cast (show 0 < n by omega)
  have hprob : definiteAnswerProb ch dec = (M : ℝ) / (n : ℝ) := by
    rw [definiteAnswerProb_eq_expected_fixedCoords]
    simp_rw [hfixed_card, ← Finset.sum_mul, sum_marginalZ ch, one_mul]
    ring
  have hmin : (M : ℝ) / (n : ℝ) = min 1 ((M : ℝ) / (n : ℝ)) := by
    symm
    refine min_eq_right ?_
    have hMn_r : (M : ℝ) ≤ (n : ℝ) := by exact_mod_cast hMn
    exact (div_le_one hn_pos).mpr hMn_r
  exact ⟨hcard, hmi_le, hzfi, hprob, hprob.trans hmin⟩

/-- Counterexample C63 concrete `n = 3, M = 1` specialization (Vol. IV Table C63):
every 1-bit randomized or deterministic zero-false-issuance summary has definite-answer rate
`≤ 1 / 3`, and storing bit `0` attains `1 / 3` (expected loss `2 / 3`). -/
theorem c63_three_bit_one_bit_tight :
    (∀ (Z : Type) [Fintype Z] (ch : SummaryChannel 3 Z) (dec : BitDecoder 3 Z),
      IsZeroFalseIssuance ch dec → Fintype.card Z ≤ 2 →
      definiteAnswerProb ch dec ≤ (1 : ℝ) / 3) ∧
    definiteAnswerProb (detSummaryChannel (c63PrefixEnc (show 1 ≤ 3 by decide)))
      (c63PrefixDec 3 1) = (1 : ℝ) / 3 := by
  refine ⟨?_, ?_⟩
  · intro Z _ ch dec hzfi hcard
    have hb := thm2F_1_bounded_codebook_coverage_bound (M := 1) (by decide) hzfi (by simpa using hcard)
    have hmin : min (1 : ℝ) (((1 : ℕ) : ℝ) / ((3 : ℕ) : ℝ)) = (1 : ℝ) / 3 := by
      norm_num
    rwa [hmin] at hb
  · have hatt := c63_prefix_code_exact_attainment (n := 3) (M := 1) (by decide) (by decide)
    simpa using hatt.2.2.2.1

end Theorem2F1

/-! ## §2. Theorem 2F(2) & Counterexample C64: Actionability, Non-Transitivity/Non-Helly, & `k*` -/

section Theorem2F2

/-- Helper: membership in `Finset.inf'` of a family of `Finset`s is universal membership. -/
lemma mem_finset_inf' {α β : Type*} [DecidableEq β]
    (V : Finset α) (hV : V.Nonempty) (f : α → Finset β) (b : β) :
    b ∈ V.inf' hV f ↔ ∀ x ∈ V, b ∈ f x := by
  classical
  induction V using Finset.induction_on with
  | empty => exact absurd hV Finset.not_nonempty_empty
  | @insert a S ha ih =>
    by_cases hS : S.Nonempty
    · rw [Finset.inf'_insert hS, Finset.mem_inter, ih hS]
      simp only [Finset.mem_insert, forall_eq_or_imp]
    · rw [Finset.not_nonempty_iff_eq_empty] at hS
      subst hS
      simp

/-- Helper: attainment of `Finset.inf'` in a linearly ordered type. -/
lemma exists_mem_eq_finset_inf' {α β : Type*} [LinearOrder β]
    (A : Finset α) (hA : A.Nonempty) (g : α → β) :
    ∃ a ∈ A, A.inf' hA g = g a := by
  classical
  induction A using Finset.induction_on with
  | empty => exact absurd hA Finset.not_nonempty_empty
  | @insert x S hx ih =>
    by_cases hS : S.Nonempty
    · rw [Finset.inf'_insert hS]
      rcases ih hS with ⟨y, hy, hyeq⟩
      rcases le_total (g x) (S.inf' hS g) with hle | hge
      · exact ⟨x, Finset.mem_insert_self x S, inf_eq_left.mpr hle⟩
      · exact ⟨y, Finset.mem_insert_of_mem hy, (inf_eq_right.mpr hge).trans hyeq⟩
    · rw [Finset.not_nonempty_iff_eq_empty] at hS
      subst hS
      exact ⟨x, Finset.mem_singleton_self x, by simp⟩

/-- Benchmark regret `r_θ(a) := ℓ_θ(a) - min_{a' ∈ A} ℓ_θ(a')` (Vol. I §3.4 Theorem 2F(2)). -/
def benchmarkRegret {Θ Act : Type*} (A : Finset Act) (hA : A.Nonempty)
    (ℓ : Θ → Act → ℝ) (θ : Θ) (a : Act) : ℝ :=
  ℓ θ a - A.inf' hA (ℓ θ)

/-- `ε`-acceptable action set `A_ε(θ) = {a ∈ A : r_θ(a) ≤ ε}`. -/
noncomputable def epsAcceptable {Θ Act : Type*} (A : Finset Act) (r : Θ → Act → ℝ) (ε : ℝ) (θ : Θ) :
    Finset Act :=
  open Classical in
  A.filter fun a ↦ r θ a ≤ ε

/-- Minimax stopping regret `R_stop(V) = min_{a ∈ A} max_{θ ∈ V} r_θ(a)`. -/
def minimaxStopRegret {Θ Act : Type*}
    (V : Finset Θ) (hV : V.Nonempty) (A : Finset Act) (hA : A.Nonempty)
    (r : Θ → Act → ℝ) : ℝ :=
  A.inf' hA fun a ↦ V.sup' hV fun θ ↦ r θ a

/-- **Theorem 2F(2a) (Actionability without Unique Model Identification, Vol. I §3.4 &
Vol. III §C.7)**:
Exact three-way equivalence between existence of a deterministic `ε`-acceptable action across `V`,
nonemptiness of the intersection `⋂_{θ ∈ V} A_ε(θ)` (both `Finset` and `Set` forms), and
`minimaxStopRegret ≤ ε`. -/
theorem thm2F_2_actionability_iff {Θ Act : Type*} [DecidableEq Act]
    (V : Finset Θ) (hV : V.Nonempty) (A : Finset Act) (hA : A.Nonempty)
    (r : Θ → Act → ℝ) (ε : ℝ) :
    ((∃ a ∈ A, ∀ θ ∈ V, r θ a ≤ ε) ↔ (V.inf' hV (epsAcceptable A r ε)).Nonempty) ∧
    ((V.inf' hV (epsAcceptable A r ε)).Nonempty ↔
      (⋂ θ ∈ (V : Set Θ), (epsAcceptable A r ε θ : Set Act)).Nonempty) ∧
    ((∃ a ∈ A, ∀ θ ∈ V, r θ a ≤ ε) ↔ minimaxStopRegret V hV A hA r ≤ ε) := by
  refine ⟨⟨?_, ?_⟩, ⟨?_, ?_⟩, ⟨?_, ?_⟩⟩
  · rintro ⟨a, haA, hall⟩
    refine ⟨a, (mem_finset_inf' V hV (epsAcceptable A r ε) a).mpr fun θ hθ ↦ ?_⟩
    simp [epsAcceptable, haA, hall θ hθ]
  · rintro ⟨a, ha_inf⟩
    have hall := (mem_finset_inf' V hV (epsAcceptable A r ε) a).mp ha_inf
    rcases hV with ⟨θ₀, hθ₀⟩
    have ha0 := hall θ₀ hθ₀
    simp only [epsAcceptable, Finset.mem_filter] at ha0
    refine ⟨a, ha0.1, fun θ hθ ↦ ?_⟩
    have haθ := hall θ hθ
    simp only [epsAcceptable, Finset.mem_filter] at haθ
    exact haθ.2
  · rintro ⟨a, ha_inf⟩
    have hall := (mem_finset_inf' V hV (epsAcceptable A r ε) a).mp ha_inf
    exact ⟨a, Set.mem_iInter₂.mpr fun θ hθ ↦ Finset.mem_coe.mpr (hall θ hθ)⟩
  · rintro ⟨a, ha_set⟩
    refine ⟨a, (mem_finset_inf' V hV (epsAcceptable A r ε) a).mpr fun θ hθ ↦ ?_⟩
    exact Finset.mem_coe.mp (Set.mem_iInter₂.mp ha_set θ hθ)
  · rintro ⟨a, haA, hall⟩
    unfold minimaxStopRegret
    refine le_trans (Finset.inf'_le (fun a' ↦ V.sup' hV fun θ ↦ r θ a') haA) ?_
    exact Finset.sup'_le hV (fun θ ↦ r θ a) hall
  · intro hmin
    unfold minimaxStopRegret at hmin
    rcases exists_mem_eq_finset_inf' A hA (fun a' ↦ V.sup' hV fun θ ↦ r θ a') with ⟨a, haA, heq⟩
    refine ⟨a, haA, fun θ hθ ↦ ?_⟩
    have hsup : V.sup' hV (fun θ' ↦ r θ' a) ≤ ε := by linarith
    exact le_trans (Finset.le_sup' (fun θ' ↦ r θ' a) hθ) hsup

/-- Terminal randomized policy LP epigraph characterization (Vol. III §C.7(2)):
for any randomized action distribution `λ`, `max_{θ ∈ V} ∑_{a ∈ A} λ_a r_θ(a) ≤ ρ` iff every
`θ ∈ V` satisfies the linear constraint `∑_{a ∈ A} λ_a r_θ(a) ≤ ρ`. -/
theorem thm2F_2_randomized_terminal_lp_iff {Θ Act : Type*}
    (V : Finset Θ) (hV : V.Nonempty) (A : Finset Act)
    (r : Θ → Act → ℝ) (lam : Act → ℝ) (ρ : ℝ) :
    (V.sup' hV fun θ ↦ ∑ a ∈ A, lam a * r θ a) ≤ ρ ↔
      ∀ θ ∈ V, (∑ a ∈ A, lam a * r θ a) ≤ ρ :=
  Finset.sup'_le_iff hV fun θ ↦ ∑ a ∈ A, lam a * r θ a

/-- Counterexample C64(a) (Vol. IV Table C64(a)): two models `θ₀ ≠ θ₁` with differing suboptimal
payoffs `(1, 0)` vs `(1, 1 / 2)` (hence losses `(0, 1)` vs `(0, 1 / 2)`) share optimal action `0`
and merge at zero stopping regret (`minimaxStopRegret = 0`) without identifying `θ` or preserving
suboptimal action values. -/
theorem c64a_suboptimal_heterogeneity_zero_regret_merge :
    let V : Finset Bool := {false, true}
    let A : Finset Bool := {false, true}
    let hV : V.Nonempty := by decide
    let hA : A.Nonempty := by decide
    let loss : Bool → Bool → ℝ := fun θ a ↦
      match θ, a with
      | _, false => 0
      | false, true => 1
      | true, true => (1 : ℝ) / 2
    loss false true ≠ loss true true ∧
      minimaxStopRegret V hV A hA (benchmarkRegret A hA loss) = 0 := by
  intro V A hV hA loss
  refine ⟨by dsimp [loss]; norm_num, ?_⟩
  apply le_antisymm
  · have hmem : false ∈ A := by decide
    refine le_trans (Finset.inf'_le _ hmem) ?_
    refine Finset.sup'_le hV _ fun θ _ ↦ ?_
    have h0 : A.inf' hA (loss θ) = 0 := by
      apply le_antisymm
      · exact Finset.inf'_le _ hmem
      · refine (Finset.le_inf'_iff hA _).mpr fun a _ ↦ ?_
        cases θ <;> cases a <;> dsimp [loss] <;> norm_num
    dsimp [benchmarkRegret]
    rw [h0]
    cases θ <;> dsimp [loss] <;> linarith
  · unfold minimaxStopRegret
    rcases exists_mem_eq_finset_inf' A hA
      (fun a ↦ V.sup' hV fun θ ↦ benchmarkRegret A hA loss θ a) with ⟨a, _, ha_eq⟩
    rw [ha_eq]
    have hθ : false ∈ V := by decide
    refine le_trans ?_ (Finset.le_sup' (fun θ ↦ benchmarkRegret A hA loss θ a) hθ)
    dsimp [benchmarkRegret]
    have hle := Finset.inf'_le (loss false) (show a ∈ A by cases a <;> decide)
    linarith

/-- Binary action compatibility relation `C(s₁) ∩ C(s₂) ≠ ∅`. -/
def ActionCompat {S Act : Type*} (C : S → Set Act) (s₁ s₂ : S) : Prop :=
  (C s₁ ∩ C s₂).Nonempty

/-- Acceptable sets for C64 non-transitivity witness: `{0}, {0, 1}, {1}`. -/
def c64NonTransC : Fin 3 → Set (Fin 2)
  | ⟨0, _⟩ => {0}
  | ⟨1, _⟩ => {0, 1}
  | ⟨2, _⟩ => {1}

/-- Acceptable sets for C64 non-Helly witness: `{0, 1}, {1, 2}, {0, 2}`. -/
def c64NonHellyC : Fin 3 → Set (Fin 3)
  | ⟨0, _⟩ => {0, 1}
  | ⟨1, _⟩ => {1, 2}
  | ⟨2, _⟩ => {0, 2}

/-- **Counterexample C64(b) (Non-Transitivity and Non-Helly Property of Action Compatibility,
Vol. I §3.4 & Vol. III §C.7)**:
Binary compatibility `C(s) ∩ C(s') ≠ ∅` is neither transitive (`{a}, {a,b}, {b}`) nor satisfies
the Helly intersection property (`{a,b}, {b,c}, {a,c}` pairwise intersect with empty 3-way
intersection, so 1 message fails while 2 messages succeed). -/
theorem c64b_non_transitive_and_non_helly :
    (ActionCompat c64NonTransC 0 1 ∧
      ActionCompat c64NonTransC 1 2 ∧
      ¬ ActionCompat c64NonTransC 0 2 ∧
      ¬ (∀ s₁ s₂ s₃,
          ActionCompat c64NonTransC s₁ s₂ →
          ActionCompat c64NonTransC s₂ s₃ →
          ActionCompat c64NonTransC s₁ s₃)) ∧
    ((∀ i j : Fin 3, ActionCompat c64NonHellyC i j) ∧
      (⋂ i : Fin 3, c64NonHellyC i) = ∅ ∧
      ¬ (∃ (enc : Fin 3 → Fin 1) (dec : Fin 1 → Fin 3), ∀ s, dec (enc s) ∈ c64NonHellyC s) ∧
      (∃ (enc : Fin 3 → Fin 2) (dec : Fin 2 → Fin 3), ∀ s, dec (enc s) ∈ c64NonHellyC s)) := by
  refine ⟨⟨?_, ?_, ?_, ?_⟩, ⟨?_, ?_, ?_, ?_⟩⟩
  · exact ⟨0, by simp [c64NonTransC], by simp [c64NonTransC]⟩
  · exact ⟨1, by simp [c64NonTransC], by simp [c64NonTransC]⟩
  · rintro ⟨x, hx0, hx2⟩
    simp only [c64NonTransC, Set.mem_singleton_iff] at hx0 hx2
    omega
  · intro htr
    have h01 : ActionCompat c64NonTransC 0 1 := ⟨0, by simp [c64NonTransC]⟩
    have h12 : ActionCompat c64NonTransC 1 2 := ⟨1, by simp [c64NonTransC]⟩
    rcases htr 0 1 2 h01 h12 with ⟨x, hx0, hx2⟩
    simp only [c64NonTransC, Set.mem_singleton_iff] at hx0 hx2
    omega
  · intro i j
    match i, j with
    | ⟨0, _⟩, ⟨0, _⟩ => exact ⟨0, by simp [c64NonHellyC]⟩
    | ⟨0, _⟩, ⟨1, _⟩ => exact ⟨1, by simp [c64NonHellyC]⟩
    | ⟨0, _⟩, ⟨2, _⟩ => exact ⟨0, by simp [c64NonHellyC]⟩
    | ⟨1, _⟩, ⟨0, _⟩ => exact ⟨1, by simp [c64NonHellyC]⟩
    | ⟨1, _⟩, ⟨1, _⟩ => exact ⟨1, by simp [c64NonHellyC]⟩
    | ⟨1, _⟩, ⟨2, _⟩ => exact ⟨2, by simp [c64NonHellyC]⟩
    | ⟨2, _⟩, ⟨0, _⟩ => exact ⟨0, by simp [c64NonHellyC]⟩
    | ⟨2, _⟩, ⟨1, _⟩ => exact ⟨2, by simp [c64NonHellyC]⟩
    | ⟨2, _⟩, ⟨2, _⟩ => exact ⟨0, by simp [c64NonHellyC]⟩
    | ⟨_ + 3, hi⟩, _ => omega
    | _, ⟨_ + 3, hj⟩ => omega
  · ext x
    simp only [Set.mem_iInter, Set.mem_empty_iff_false, iff_false]
    intro hall
    have h0 := hall 0
    have h1 := hall 1
    have h2 := hall 2
    match x with
    | ⟨0, _⟩ => simp [c64NonHellyC] at h1
    | ⟨1, _⟩ => simp [c64NonHellyC] at h2
    | ⟨2, _⟩ => simp [c64NonHellyC] at h0
    | ⟨_ + 3, hx⟩ => omega
  · rintro ⟨enc, dec, hok⟩
    have he0 : enc 0 = 0 := Subsingleton.elim _ _
    have he1 : enc 1 = 0 := Subsingleton.elim _ _
    have he2 : enc 2 = 0 := Subsingleton.elim _ _
    have h0 := hok 0; rw [he0] at h0
    have h1 := hok 1; rw [he1] at h1
    have h2 := hok 2; rw [he2] at h2
    match hdec0 : dec 0 with
    | ⟨0, _⟩ => rw [hdec0] at h1; simp [c64NonHellyC] at h1
    | ⟨1, _⟩ => rw [hdec0] at h2; simp [c64NonHellyC] at h2
    | ⟨2, _⟩ => rw [hdec0] at h0; simp [c64NonHellyC] at h0
    | ⟨_ + 3, hd⟩ => omega
  · refine ⟨fun s ↦ if s = 1 then 1 else 0, fun m ↦ if m = 0 then 0 else 1, fun s ↦ ?_⟩
    match s with
    | ⟨0, _⟩ => simp [c64NonHellyC]
    | ⟨1, _⟩ => simp [c64NonHellyC]
    | ⟨2, _⟩ => simp [c64NonHellyC]
    | ⟨_ + 3, hs⟩ => omega

/-- Winning state set `W_a = {s ∈ S : a ∈ C(s)}` of action `a` (Vol. I Eq. 4.1o). -/
def winningSet {S Act : Type*} (C : S → Set Act) (a : Act) : Set S :=
  {s : S | a ∈ C s}

/-- **Theorem 2F(2b) (Zero-Error One-Shot Message Count ↔ Winning-Set Cover, Vol. I Eq. 4.1o &
Vol. III §C.7)**:
On any nonempty decision state space `S`, a `k`-message zero-error encoder-decoder
`(enc : S → Fin k, dec : Fin k → Act)` exists if and only if `S` is covered by the winning sets
`W_a` of at most `k` actions `A' ⊆ Act`. -/
theorem thm2F_2_one_shot_code_iff_set_cover {S Act : Type*} [Nonempty S] [DecidableEq Act]
    (C : S → Set Act) (k : ℕ) :
    (∃ (enc : S → Fin k) (dec : Fin k → Act), ∀ s : S, dec (enc s) ∈ C s) ↔
      (∃ A' : Finset Act, A'.card ≤ k ∧
        (⋃ a ∈ (A' : Set Act), winningSet C a) = Set.univ) := by
  constructor
  · rintro ⟨enc, dec, hok⟩
    refine ⟨Finset.univ.image dec, ?_, ?_⟩
    · calc (Finset.univ.image dec).card
          ≤ (Finset.univ : Finset (Fin k)).card := Finset.card_image_le
        _ = k := by simp
    · ext s
      simp only [Set.mem_iUnion, Finset.mem_coe, Finset.mem_image, Finset.mem_univ, true_and,
        Set.mem_univ, iff_true]
      exact ⟨dec (enc s), ⟨enc s, rfl⟩, hok s⟩
  · rintro ⟨A', hcard, hcov⟩
    have hs₀ : Nonempty S := inferInstance
    rcases hs₀ with ⟨s₀⟩
    have hs₀_mem : s₀ ∈ ⋃ a ∈ (A' : Set Act), winningSet C a := by
      rw [hcov]; trivial
    rcases Set.mem_iUnion₂.mp hs₀_mem with ⟨a₀, ha₀, _⟩
    have ha₀' : a₀ ∈ A' := Finset.mem_coe.mp ha₀
    let e : Fin A'.card ≃ ↥A' := A'.equivFin.symm
    let dec : Fin k → Act := fun m ↦
      if h : m.1 < A'.card then (e ⟨m.1, h⟩).1 else a₀
    have hex : ∀ s : S, ∃ a : ↥A', a.1 ∈ C s := by
      intro s
      have hs_mem : s ∈ ⋃ a ∈ (A' : Set Act), winningSet C a := by
        rw [hcov]; trivial
      rcases Set.mem_iUnion₂.mp hs_mem with ⟨a, haA', haC⟩
      exact ⟨⟨a, Finset.mem_coe.mp haA'⟩, haC⟩
    let enc : S → Fin k := fun s ↦
      let idx := e.symm (Classical.choose (hex s))
      ⟨idx.1, lt_of_lt_of_le idx.2 hcard⟩
    refine ⟨enc, dec, fun s ↦ ?_⟩
    have hchoose := Classical.choose_spec (hex s)
    let aSub := Classical.choose (hex s)
    have hlt : (e.symm aSub).1 < A'.card := (e.symm aSub).2
    have hdec_eq : dec (enc s) = aSub.1 := by
      dsimp only [dec, enc]
      split_ifs with hlt'
      · have hfin : (⟨(e.symm aSub).1, hlt'⟩ : Fin A'.card) = e.symm aSub := Fin.ext rfl
        rw [hfin, Equiv.apply_symm_apply]
      · exact absurd hlt hlt'
    rwa [hdec_eq]

lemma exists_winningSet_cover {S Act : Type*} [Fintype S] [DecidableEq Act]
    (C : S → Set Act) (hfeas : ∀ s : S, (C s).Nonempty) :
    ∃ k : ℕ, ∃ A' : Finset Act, A'.card ≤ k ∧
      (⋃ a ∈ (A' : Set Act), winningSet C a) = Set.univ := by
  let pick : S → Act := fun s ↦ Classical.choose (hfeas s)
  let A' : Finset Act := Finset.univ.image pick
  refine ⟨A'.card, A', le_rfl, ?_⟩
  ext s
  simp only [Set.mem_iUnion, Finset.mem_coe, Set.mem_univ, iff_true]
  exact ⟨pick s, Finset.mem_image_of_mem pick (Finset.mem_univ s), Classical.choose_spec (hfeas s)⟩

/-- Minimum set-cover number `k*` when every state in finite `S` has at least one acceptable action. -/
noncomputable def minSetCoverSize {S Act : Type*} [Fintype S] [Nonempty S] [DecidableEq Act]
    (C : S → Set Act) (hfeas : ∀ s : S, (C s).Nonempty) : ℕ :=
  open Classical in
  Nat.find (exists_winningSet_cover C hfeas)

/-- Exact equality `k_msg* = k*` (Vol. I Eq. 4.1o): `minSetCoverSize` is achievable by a zero-error
code and no `k < minSetCoverSize` message code exists. -/
theorem thm2F_2_min_message_count_eq_min_set_cover
    {S Act : Type*} [Fintype S] [Nonempty S] [DecidableEq Act]
    (C : S → Set Act) (hfeas : ∀ s : S, (C s).Nonempty) :
    let kStar := minSetCoverSize C hfeas
    (∃ (enc : S → Fin kStar) (dec : Fin kStar → Act), ∀ s : S, dec (enc s) ∈ C s) ∧
      (∀ k < kStar,
        ¬ ∃ (enc : S → Fin k) (dec : Fin k → Act), ∀ s : S, dec (enc s) ∈ C s) := by
  classical
  intro kStar
  have hspec := Nat.find_spec (exists_winningSet_cover C hfeas)
  refine ⟨?_, ?_⟩
  · exact (thm2F_2_one_shot_code_iff_set_cover C kStar).mpr hspec
  · intro k hk hcode
    exact Nat.find_min (exists_winningSet_cover C hfeas) hk
      ((thm2F_2_one_shot_code_iff_set_cover C k).mp hcode)

/-- Pre-query compression generalization of Eq. (4.1o) across a query family `Q`:
compressing `S` into `k` messages before query `q : Q` arrives is equivalent to covering `S` by at
most `k` query-response winning sets `W_d = {s | ∀ q, d q ∈ C_q s}`. -/
theorem thm2F_2_query_family_code_iff_response_cover
    {S Q Act : Type*} [Nonempty S] [Fintype Q] [DecidableEq Q] [DecidableEq Act]
    (Cq : Q → S → Set Act) (k : ℕ) :
    (∃ (enc : S → Fin k) (dec : Fin k → Q → Act), ∀ s : S, ∀ q : Q, dec (enc s) q ∈ Cq q s) ↔
      (∃ D' : Finset (Q → Act), D'.card ≤ k ∧
        (⋃ d ∈ (D' : Set (Q → Act)), {s : S | ∀ q : Q, d q ∈ Cq q s}) = Set.univ) :=
  thm2F_2_one_shot_code_iff_set_cover (Act := Q → Act) (fun s ↦ {d | ∀ q : Q, d q ∈ Cq q s}) k

end Theorem2F2

/-! ## §3. Theorem 2F(3) & Counterexample C65(a): Overlapping Simulation Cover & `2^d : 3^d` Separation -/

section Theorem2F3

/-- Validity of an update event sequence `w : List Ev` from concrete state `s` under partial event
domains `Dom : Ev → Set S` and transition maps `τ : Ev → S → S`. -/
def ValidUpdateSeq {S Ev : Type*} (Dom : Ev → Set S) (τ : Ev → S → S) :
    S → List Ev → Prop
  | _, [] => True
  | s, e :: w => s ∈ Dom e ∧ ValidUpdateSeq Dom τ (τ e s) w

/-- Multi-step concrete state evolution `τ_w(s)` along update sequence `w`. -/
def runUpdates {S Ev : Type*} (τ : Ev → S → S) : S → List Ev → S
  | s, [] => s
  | s, e :: w => runUpdates τ (τ e s) w

@[simp]
lemma runUpdates_nil {S Ev : Type*} (τ : Ev → S → S) (s : S) :
    runUpdates τ s [] = s := rfl

@[simp]
lemma runUpdates_cons {S Ev : Type*} (τ : Ev → S → S) (s : S) (e : Ev) (w : List Ev) :
    runUpdates τ s (e :: w) = runUpdates τ (τ e s) w := rfl

lemma runUpdates_append {S Ev : Type*} (τ : Ev → S → S) (s : S) (w₁ w₂ : List Ev) :
    runUpdates τ s (w₁ ++ w₂) = runUpdates τ (runUpdates τ s w₁) w₂ := by
  induction w₁ generalizing s with
  | nil => rfl
  | cons e w₁ ih => exact ih (τ e s)

lemma validUpdateSeq_append_singleton {S Ev : Type*}
    (Dom : Ev → Set S) (τ : Ev → S → S) (s : S) (w : List Ev) (e : Ev) :
    ValidUpdateSeq Dom τ s (w ++ [e]) ↔
      ValidUpdateSeq Dom τ s w ∧ runUpdates τ s w ∈ Dom e := by
  induction w generalizing s with
  | nil => simp [ValidUpdateSeq]
  | cons e₀ w ih =>
    simp only [List.cons_append, ValidUpdateSeq, runUpdates_cons]
    rw [ih (τ e₀ s)]
    exact and_assoc.symm

/-- `K`-state no-reread deterministic online summary automaton `([K], m₀, δ, dec)`
(Vol. I §3.4 Theorem 2F(3)). -/
structure OnlineSummaryAutomaton (S Ev Q Act : Type*) (K : ℕ) where
  init : S → Fin K
  step : Fin K → Ev → Fin K
  dec  : Fin K → Q → Act

/-- Multi-step summary transition `δ*(m, w)`. -/
def runSummary {Ev : Type*} {K : ℕ} (δ : Fin K → Ev → Fin K) : Fin K → List Ev → Fin K
  | m, [] => m
  | m, e :: w => runSummary δ (δ m e) w

@[simp]
lemma runSummary_nil {Ev : Type*} {K : ℕ} (δ : Fin K → Ev → Fin K) (m : Fin K) :
    runSummary δ m [] = m := rfl

@[simp]
lemma runSummary_cons {Ev : Type*} {K : ℕ} (δ : Fin K → Ev → Fin K)
    (m : Fin K) (e : Ev) (w : List Ev) :
    runSummary δ m (e :: w) = runSummary δ (δ m e) w := rfl

lemma runSummary_append_singleton {Ev : Type*} {K : ℕ} (δ : Fin K → Ev → Fin K)
    (m : Fin K) (w : List Ev) (e : Ev) :
    runSummary δ m (w ++ [e]) = δ (runSummary δ m w) e := by
  induction w generalizing m with
  | nil => rfl
  | cons e₀ w ih => exact ih (δ m e₀)

/-- Soundness of an online summary automaton across all valid update sequences `w ∈ Σ*` from `S₀`. -/
def IsValidSummaryAutomaton {S Ev Q Act : Type*} {K : ℕ}
    (S₀ : Set S) (Dom : Ev → Set S) (τ : Ev → S → S) (Cq : Q → S → Set Act)
    (aut : OnlineSummaryAutomaton S Ev Q Act K) : Prop :=
  ∀ s₀ ∈ S₀, ∀ w : List Ev, ValidUpdateSeq Dom τ s₀ w →
    ∀ q : Q, aut.dec (runSummary aut.step (aut.init s₀) w) q ∈ Cq q (runUpdates τ s₀ w)

/-- Overlapping relational simulation cover `(B_1, ..., B_K)` satisfying conditions (i)–(iii) of
Vol. I Eq. (4.1p). Blocks `B m` are allowed to overlap freely. -/
def IsOverlappingSimulationCover {S Ev Q Act : Type*} {K : ℕ}
    (S₀ : Set S) (Dom : Ev → Set S) (τ : Ev → S → S) (Cq : Q → S → Set Act)
    (B : Fin K → Set S) (m₀ : S → Fin K) (δ : Fin K → Ev → Fin K) : Prop :=
  (∀ s₀ ∈ S₀, s₀ ∈ B (m₀ s₀)) ∧
  (∀ m : Fin K, ∀ q : Q, (⋂ s ∈ B m, Cq q s).Nonempty) ∧
  (∀ m : Fin K, ∀ e : Ev,
    (τ e '' (B m ∩ Dom e)).Nonempty → τ e '' (B m ∩ Dom e) ⊆ B (δ m e))

/-- **Theorem 2F(3a) (Overlapping Relational Simulation Cover Characterization, Vol. I Eq. 4.1p &
Vol. III §C.7)**:
A `K`-state no-reread deterministic online summary automaton outputting acceptable actions after all
valid update sequences `w ∈ Σ*` exists if and only if there exists an overlapping subset cover
`(B_1, ..., B_K)` satisfying initial cover (i), common fiber action (ii), and pushforward simulation
closure (iii). -/
theorem thm2F_3_online_automaton_iff_simulation_cover {S Ev Q Act : Type*} (K : ℕ)
    (S₀ : Set S) (Dom : Ev → Set S) (τ : Ev → S → S) (Cq : Q → S → Set Act) :
    (∃ aut : OnlineSummaryAutomaton S Ev Q Act K,
      IsValidSummaryAutomaton S₀ Dom τ Cq aut) ↔
    (∃ (B : Fin K → Set S) (m₀ : S → Fin K) (δ : Fin K → Ev → Fin K),
      IsOverlappingSimulationCover S₀ Dom τ Cq B m₀ δ) := by
  constructor
  · rintro ⟨aut, hvalid⟩
    let B : Fin K → Set S := fun m ↦
      {s : S | ∃ s₀ ∈ S₀, ∃ w : List Ev,
        ValidUpdateSeq Dom τ s₀ w ∧
          runSummary aut.step (aut.init s₀) w = m ∧
          runUpdates τ s₀ w = s}
    refine ⟨B, aut.init, aut.step, ?_, ?_, ?_⟩
    · intro s₀ hs₀
      exact ⟨s₀, hs₀, [], trivial, rfl, rfl⟩
    · intro m q
      refine ⟨aut.dec m q, Set.mem_iInter₂.mpr fun s hs ↦ ?_⟩
      rcases hs with ⟨s₀, hs₀, w, hval, hm, rfl⟩
      rw [← hm]
      exact hvalid s₀ hs₀ w hval q
    · intro m e _ s' hs'
      rcases hs' with ⟨s, ⟨⟨s₀, hs₀, w, hval, hm, rfl⟩, hdom⟩, rfl⟩
      refine ⟨s₀, hs₀, w ++ [e], ?_, ?_, ?_⟩
      · exact (validUpdateSeq_append_singleton Dom τ s₀ w e).mpr ⟨hval, hdom⟩
      · rw [runSummary_append_singleton, hm]
      · rw [runUpdates_append]
        rfl
  · rintro ⟨B, m₀, δ, hinit, hact, hpush⟩
    let dec : Fin K → Q → Act := fun m q ↦ Classical.choose (hact m q)
    have hdec : ∀ m q, ∀ s ∈ B m, dec m q ∈ Cq q s := fun m q s hs ↦
      Set.mem_iInter₂.mp (Classical.choose_spec (hact m q)) s hs
    have hsim : ∀ (w : List Ev) (s : S) (m : Fin K),
        s ∈ B m → ValidUpdateSeq Dom τ s w → runUpdates τ s w ∈ B (runSummary δ m w) := by
      intro w
      induction w with
      | nil =>
        intro s m hs _
        exact hs
      | cons e w ih =>
        intro s m hs hval
        rcases hval with ⟨hdom, hval_rest⟩
        have himg_mem : τ e s ∈ τ e '' (B m ∩ Dom e) := ⟨s, ⟨hs, hdom⟩, rfl⟩
        have hstep_mem : τ e s ∈ B (δ m e) := hpush m e ⟨τ e s, himg_mem⟩ himg_mem
        exact ih (τ e s) (δ m e) hstep_mem hval_rest
    refine ⟨⟨m₀, δ, dec⟩, fun s₀ hs₀ w hval q ↦ ?_⟩
    exact hdec (runSummary δ (m₀ s₀) w) q (runUpdates τ s₀ w)
      (hsim w s₀ (m₀ s₀) (hinit s₀ hs₀) hval)

/-- Bounded-horizon `H` pullback merging criterion (Vol. I §3.4 below Eq. 4.1p):
an initial subset `B ⊆ S` can share a single summary response trajectory over all valid sequences
`w` of length `≤ H` without external reread iff every pushforward `τ_w(B)` has nonempty acceptable
action intersection. -/
theorem thm2F_3_bounded_horizon_merge_iff {S Ev Q Act : Type*} [Nonempty Act]
    (Dom : Ev → Set S) (τ : Ev → S → S) (Cq : Q → S → Set Act) (B : Set S) (H : ℕ) :
    (∃ plan : List Ev → Q → Act,
      ∀ w : List Ev, w.length ≤ H → ∀ s ∈ B, ValidUpdateSeq Dom τ s w →
        ∀ q : Q, plan w q ∈ Cq q (runUpdates τ s w)) ↔
    (∀ w : List Ev, w.length ≤ H → ∀ q : Q,
      (⋂ s' ∈ {runUpdates τ s w | (s ∈ B) (_ : ValidUpdateSeq Dom τ s w)}, Cq q s').Nonempty) := by
  constructor
  · rintro ⟨plan, hplan⟩ w hw q
    refine ⟨plan w q, Set.mem_iInter₂.mpr ?_⟩
    rintro s' ⟨s, hsB, hval, rfl⟩
    exact hplan w hw s hsB hval q
  · intro hall
    have hdef : Act := Classical.arbitrary Act
    let plan : List Ev → Q → Act := fun w q ↦
      if hw : w.length ≤ H then Classical.choose (hall w hw q) else hdef
    refine ⟨plan, fun w hw s hsB hval q ↦ ?_⟩
    simp only [plan, hw, ↓reduceDIte]
    have hspec := Classical.choose_spec (hall w hw q)
    exact Set.mem_iInter₂.mp hspec (runUpdates τ s w) ⟨s, hsB, hval, rfl⟩

/-! ### Counterexample C65(a): `2^d` Overlapping Simulation Cover vs `3^d` Disjoint Partition Congruence -/

/-- `d`-dimensional 3-level saturating ladder state space `{0, 1, 2}^d`. -/
abbrev LadderState (d : ℕ) : Type := Fin d → Fin 3

/-- `d`-dimensional binary action space `{false, true}^d` (`{a, b}^d`). -/
abbrev LadderAction (d : ℕ) : Type := Fin d → Bool

/-- `d`-dimensional binary summary code space `{false, true}^d` (`{1, 2}^d` in Vol. III §C.7). -/
abbrev LadderCode (d : ℕ) : Type := Fin d → Bool

theorem card_ladderState (d : ℕ) : Fintype.card (LadderState d) = 3 ^ d := by
  simp

theorem card_ladderCode (d : ℕ) : Fintype.card (LadderCode d) = 2 ^ d := by
  simp

/-- 1D acceptable action correspondence `C_1(0) = {false}`, `C_1(1) = {false, true}`,
`C_1(2) = {true}`. -/
def ladderAccept1 (z : Fin 3) : Set Bool :=
  if z.1 = 0 then {false}
  else if z.1 = 1 then {false, true}
  else {true}

/-- Product acceptable action correspondence on `LadderState d`. -/
def ladderAccept {d : ℕ} (x : LadderState d) : Set (LadderAction d) :=
  {act | ∀ i : Fin d, act i ∈ ladderAccept1 (x i)}

/-- Coordinatewise saturating shift events `e_{i, L}` and `e_{i, R}`. -/
inductive LadderEvent (d : ℕ) : Type
  | shiftLeft  (i : Fin d) : LadderEvent d
  | shiftRight (i : Fin d) : LadderEvent d
  deriving DecidableEq, Repr

/-- 1D saturating left shift `max(0, z - 1)` on `Fin 3`. -/
def satLeft (z : Fin 3) : Fin 3 :=
  if z.1 = 2 then 1 else 0

/-- 1D saturating right shift `min(2, z + 1)` on `Fin 3`. -/
def satRight (z : Fin 3) : Fin 3 :=
  if z.1 = 0 then 1 else 2

lemma satLeft_twice (z : Fin 3) : satLeft (satLeft z) = 0 := by
  match z with
  | ⟨0, _⟩ => rfl
  | ⟨1, _⟩ => rfl
  | ⟨2, _⟩ => rfl
  | ⟨_ + 3, hz⟩ => omega

/-- Transition map `τ_e` of the `d`-dimensional 3-level saturating ladder. -/
def ladderStep {d : ℕ} (e : LadderEvent d) (x : LadderState d) : LadderState d :=
  match e with
  | .shiftLeft i  => Function.update x i (satLeft (x i))
  | .shiftRight i => Function.update x i (satRight (x i))

/-- 1D overlapping intervals `J_false = {0, 1}` and `J_true = {1, 2}` sharing boundary state `1`. -/
def ladderInterval (b : Bool) : Set (Fin 3) :=
  match b with
  | false => {0, 1}
  | true  => {1, 2}

theorem ladderInterval_overlap :
    ladderInterval false ∩ ladderInterval true = {(1 : Fin 3)} := by
  ext z
  match z with
  | ⟨0, _⟩ => simp [ladderInterval]
  | ⟨1, _⟩ => simp [ladderInterval]
  | ⟨2, _⟩ => simp [ladderInterval]
  | ⟨_ + 3, hz⟩ => omega

/-- Overlapping simulation cover blocks `B_m = ∏_{i=1}^d J_{m_i}` (`2^d` blocks). -/
def ladderBlock {d : ℕ} (m : LadderCode d) : Set (LadderState d) :=
  {x | ∀ i : Fin d, x i ∈ ladderInterval (m i)}

/-- Initial summary code `m_{0,i}(0) = false, m_{0,i}(1) = false, m_{0,i}(2) = true`. -/
def ladderInitCode {d : ℕ} (x : LadderState d) : LadderCode d :=
  fun i ↦ decide (x i = 2)

/-- Deterministic `2^d`-state summary update `δ(m, e_{i,L}) = m[i ← false]`,
`δ(m, e_{i,R}) = m[i ← true]`. -/
def ladderCodeStep {d : ℕ} (m : LadderCode d) (e : LadderEvent d) : LadderCode d :=
  match e with
  | .shiftLeft i  => Function.update m i false
  | .shiftRight i => Function.update m i true

/-- **Counterexample C65(a), Part 1 (`2^d`-State Overlapping Simulation Cover Upper Bound,
Vol. I §3.4 & Vol. III §C.7)**:
`ladderBlock` (`2^d` states) satisfies initial cover (i), common fiber action (ii), and pushforward
simulation closure (iii) for all `d`, inducing a valid `Fin (2^d)`-state no-reread online summary
automaton over arbitrary-horizon update streams. -/
theorem c65a_overlapping_cover_two_pow_d (d : ℕ) :
    (∀ x : LadderState d, x ∈ ladderBlock (ladderInitCode x)) ∧
    (∀ m : LadderCode d, m ∈ ⋂ x ∈ ladderBlock m, ladderAccept x) ∧
    (∀ m : LadderCode d, ∀ e : LadderEvent d,
      ladderStep e '' ladderBlock m ⊆ ladderBlock (ladderCodeStep m e)) ∧
    (∃ aut : OnlineSummaryAutomaton (LadderState d) (LadderEvent d) Unit (LadderAction d) (2 ^ d),
      IsValidSummaryAutomaton Set.univ (fun _ ↦ Set.univ) ladderStep
        (fun _ ↦ ladderAccept) aut) := by
  have h1 : ∀ x : LadderState d, x ∈ ladderBlock (ladderInitCode x) := by
    intro x i
    dsimp only [ladderInitCode]
    match hxi : x i with
    | ⟨0, _⟩ => simp [ladderInterval]
    | ⟨1, _⟩ => simp [ladderInterval]
    | ⟨2, _⟩ => simp [ladderInterval]
    | ⟨_ + 3, hz⟩ => omega
  have h2 : ∀ m : LadderCode d, m ∈ ⋂ x ∈ ladderBlock m, ladderAccept x := by
    intro m
    refine Set.mem_iInter₂.mpr fun x hx i ↦ ?_
    have hxi := hx i
    cases hmi : m i
    · rw [hmi] at hxi
      rcases hxi with h0 | h1
      · rw [h0]; simp [ladderAccept1]
      · have h1' : x i = 1 := h1
        rw [h1']; simp [ladderAccept1]
    · rw [hmi] at hxi
      rcases hxi with h1 | h2'
      · rw [h1]; simp [ladderAccept1]
      · have h2'' : x i = 2 := h2'
        rw [h2'']; simp [ladderAccept1]
  have h3 : ∀ m : LadderCode d, ∀ e : LadderEvent d,
      ladderStep e '' ladderBlock m ⊆ ladderBlock (ladderCodeStep m e) := by
    rintro m (i | i) _ ⟨x, hx, rfl⟩ j
    · dsimp only [ladderStep, ladderCodeStep]
      by_cases hji : j = i
      · subst hji
        simp only [Function.update_self]
        match hxj : x j with
        | ⟨0, _⟩ => simp [satLeft, ladderInterval]
        | ⟨1, _⟩ => simp [satLeft, ladderInterval]
        | ⟨2, _⟩ => simp [satLeft, ladderInterval]
        | ⟨_ + 3, hz⟩ => omega
      · simp only [Function.update_of_ne hji]
        exact hx j
    · dsimp only [ladderStep, ladderCodeStep]
      by_cases hji : j = i
      · subst hji
        simp only [Function.update_self]
        match hxj : x j with
        | ⟨0, _⟩ => simp [satRight, ladderInterval]
        | ⟨1, _⟩ => simp [satRight, ladderInterval]
        | ⟨2, _⟩ => simp [satRight, ladderInterval]
        | ⟨_ + 3, hz⟩ => omega
      · simp only [Function.update_of_ne hji]
        exact hx j
  refine ⟨h1, h2, h3, ?_⟩
  let eqv : LadderCode d ≃ Fin (2 ^ d) :=
    (Fintype.equivFin (LadderCode d)).trans (finCongr (card_ladderCode d))
  refine (thm2F_3_online_automaton_iff_simulation_cover (2 ^ d)
    Set.univ (fun _ ↦ Set.univ) ladderStep (fun _ ↦ ladderAccept)).mpr ?_
  refine ⟨fun k ↦ ladderBlock (eqv.symm k), fun x ↦ eqv (ladderInitCode x),
    fun k e ↦ eqv (ladderCodeStep (eqv.symm k) e), ?_, ?_, ?_⟩
  · intro x _
    simpa using h1 x
  · intro k _
    exact ⟨eqv.symm k, h2 (eqv.symm k)⟩
  · intro k e _ y hy
    rcases hy with ⟨x, ⟨hx, _⟩, rfl⟩
    simpa using h3 (eqv.symm k) e ⟨x, hx, rfl⟩

/-- Update sequence applying `(e_{j, L})²` to each coordinate `j` in `coords` to zero it out. -/
def zeroCoordSeq {d : ℕ} : List (Fin d) → List (LadderEvent d)
  | [] => []
  | j :: js => .shiftLeft j :: .shiftLeft j :: zeroCoordSeq js

lemma runUpdates_zeroCoordSeq {d : ℕ} (coords : List (Fin d)) (x : LadderState d) (k : Fin d) :
    runUpdates ladderStep x (zeroCoordSeq coords) k = if k ∈ coords then 0 else x k := by
  induction coords generalizing x with
  | nil => simp [zeroCoordSeq]
  | cons j js ih =>
    simp only [zeroCoordSeq, runUpdates_cons]
    rw [ih]
    by_cases hkj : k ∈ js
    · simp [hkj]
    · simp only [hkj, ↓reduceIte, List.mem_cons, or_false]
      by_cases heq : k = j
      · subst heq
        simp [ladderStep, satLeft_twice]
      · simp [heq, ladderStep]

/-- 1D slice embedding `(0, ..., z, ..., 0)` placing `z : Fin 3` at coordinate `i` and `0` elsewhere. -/
def embed1DLadder {d : ℕ} (i : Fin d) (z : Fin 3) : LadderState d :=
  fun k ↦ if k = i then z else 0

lemma zero_other_coords_eq_embed1D {d : ℕ} (i : Fin d) (x : LadderState d) :
    runUpdates ladderStep x (zeroCoordSeq ((List.finRange d).filter (· ≠ i))) =
      embed1DLadder i (x i) := by
  funext k
  rw [runUpdates_zeroCoordSeq]
  have hmem : k ∈ (List.finRange d).filter (· ≠ i) ↔ k ≠ i := by
    simp [List.mem_finRange]
  by_cases hki : k = i
  · subst hki
    simp [embed1DLadder]
  · have hk_in : k ∈ (List.finRange d).filter (· ≠ i) := hmem.mpr hki
    simp only [hk_in, ↓reduceIte, embed1DLadder, hki]

lemma ladderStep_shiftLeft_embed1D {d : ℕ} (i : Fin d) (z : Fin 3) :
    ladderStep (.shiftLeft i) (embed1DLadder i z) = embed1DLadder i (satLeft z) := by
  funext k
  by_cases hki : k = i
  · subst hki; simp [ladderStep, embed1DLadder]
  · simp [ladderStep, embed1DLadder, hki]

lemma ladderStep_shiftRight_embed1D {d : ℕ} (i : Fin d) (z : Fin 3) :
    ladderStep (.shiftRight i) (embed1DLadder i z) = embed1DLadder i (satRight z) := by
  funext k
  by_cases hki : k = i
  · subst hki; simp [ladderStep, embed1DLadder]
  · simp [ladderStep, embed1DLadder, hki]

/-- **Counterexample C65(a), Part 2a (Every Valid Congruence Equivalence Relation Collapses to
Identity, Vol. III §C.7)**:
Any equivalence relation `rel` on `LadderState d` whose classes have pairwise compatible actions
and pushforward congruence under all `e_{i, L}, e_{i, R}` satisfies `rel x y ↔ x = y`. -/
theorem c65a_congruence_eq_diagonal {d : ℕ}
    (rel : LadderState d → LadderState d → Prop)
    (heqv : Equivalence rel)
    (hcompat : ∀ x y, rel x y → (ladderAccept x ∩ ladderAccept y).Nonempty)
    (hcong : ∀ e : LadderEvent d, ∀ x y, rel x y → rel (ladderStep e x) (ladderStep e y)) :
    ∀ x y : LadderState d, rel x y ↔ x = y := by
  have hcong_seq : ∀ (w : List (LadderEvent d)) {x y},
      rel x y → rel (runUpdates ladderStep x w) (runUpdates ladderStep y w) := by
    intro w
    induction w with
    | nil => intro x y h; exact h
    | cons e w ih => intro x y h; exact ih (hcong e x y h)
  have hnot_02 : ∀ i : Fin d, ¬ rel (embed1DLadder i 0) (embed1DLadder i 2) := by
    intro i h02
    rcases hcompat _ _ h02 with ⟨act, ha0, ha2⟩
    have hi0 := ha0 i
    have hi2 := ha2 i
    simp only [embed1DLadder, ↓reduceIte, ladderAccept1] at hi0 hi2
    have hf : act i = false := hi0
    have ht : act i = true := by simpa using hi2
    rw [hf] at ht
    exact Bool.false_ne_true ht
  have hnot_01 : ∀ i : Fin d, ¬ rel (embed1DLadder i 0) (embed1DLadder i 1) := by
    intro i h01
    have h12 := hcong (.shiftRight i) _ _ h01
    rw [ladderStep_shiftRight_embed1D, ladderStep_shiftRight_embed1D] at h12
    have h12' : rel (embed1DLadder i 1) (embed1DLadder i 2) := h12
    exact hnot_02 i (heqv.trans h01 h12')
  have hnot_12 : ∀ i : Fin d, ¬ rel (embed1DLadder i 1) (embed1DLadder i 2) := by
    intro i h12
    have h01 := hcong (.shiftLeft i) _ _ h12
    rw [ladderStep_shiftLeft_embed1D, ladderStep_shiftLeft_embed1D] at h01
    have h01' : rel (embed1DLadder i 0) (embed1DLadder i 1) := h01
    exact hnot_02 i (heqv.trans h01' h12)
  intro x y
  refine ⟨fun hxy ↦ ?_, fun hEq ↦ hEq ▸ heqv.refl x⟩
  funext i
  have hslice := hcong_seq (zeroCoordSeq ((List.finRange d).filter (· ≠ i))) hxy
  rw [zero_other_coords_eq_embed1D i x, zero_other_coords_eq_embed1D i y] at hslice
  match hxi : x i, hyi : y i with
  | ⟨0, _⟩, ⟨0, _⟩ => rfl
  | ⟨1, _⟩, ⟨1, _⟩ => rfl
  | ⟨2, _⟩, ⟨2, _⟩ => rfl
  | ⟨0, _⟩, ⟨1, _⟩ =>
    rw [hxi, hyi] at hslice
    exact False.elim (hnot_01 i hslice)
  | ⟨1, _⟩, ⟨0, _⟩ =>
    rw [hxi, hyi] at hslice
    exact False.elim (hnot_01 i (heqv.symm hslice))
  | ⟨0, _⟩, ⟨2, _⟩ =>
    rw [hxi, hyi] at hslice
    exact False.elim (hnot_02 i hslice)
  | ⟨2, _⟩, ⟨0, _⟩ =>
    rw [hxi, hyi] at hslice
    exact False.elim (hnot_02 i (heqv.symm hslice))
  | ⟨1, _⟩, ⟨2, _⟩ =>
    rw [hxi, hyi] at hslice
    exact False.elim (hnot_12 i hslice)
  | ⟨2, _⟩, ⟨1, _⟩ =>
    rw [hxi, hyi] at hslice
    exact False.elim (hnot_12 i (heqv.symm hslice))
  | ⟨_ + 3, ha⟩, _ => omega
  | _, ⟨_ + 3, hb⟩ => omega

/-- **Counterexample C65(a), Part 2b (`3^d` Lower Bound for Every Disjoint-Partition Congruence,
Vol. I §3.4 & Vol. III §C.7)**:
Every `K`-block disjoint partition `(P_1, ..., P_K)` of `LadderState d` whose nonempty blocks have
common acceptable actions and pushforward block congruence forces every nonempty block to be a
singleton and `3 ^ d ≤ K` (and for `d ≥ 1`, `2 ^ d < 3 ^ d`). -/
theorem c65a_disjoint_partition_three_pow_d_lower_bound (d K : ℕ)
    (P : Fin K → Set (LadderState d))
    (hcov : (⋃ m : Fin K, P m) = Set.univ)
    (hdisj : ∀ m₁ m₂ : Fin K, m₁ ≠ m₂ → Disjoint (P m₁) (P m₂))
    (hact : ∀ m : Fin K, (P m).Nonempty → (⋂ x ∈ P m, ladderAccept x).Nonempty)
    (hpush : ∀ m : Fin K, ∀ e : LadderEvent d, ∃ m' : Fin K, ladderStep e '' P m ⊆ P m') :
    (∀ m : Fin K, ∀ x ∈ P m, ∀ y ∈ P m, x = y) ∧
      3 ^ d ≤ K := by
  let rel : LadderState d → LadderState d → Prop := fun x y ↦ ∃ m : Fin K, x ∈ P m ∧ y ∈ P m
  have hex_blk : ∀ x : LadderState d, ∃ m : Fin K, x ∈ P m := by
    intro x
    have hx : x ∈ ⋃ m : Fin K, P m := by rw [hcov]; trivial
    exact Set.mem_iUnion.mp hx
  have heqv : Equivalence rel := {
    refl := fun x ↦ by
      rcases hex_blk x with ⟨m, hm⟩
      exact ⟨m, hm, hm⟩
    symm := by rintro x y ⟨m, hx, hy⟩; exact ⟨m, hy, hx⟩
    trans := by
      rintro x y z ⟨m₁, hx₁, hy₁⟩ ⟨m₂, hy₂, hz₂⟩
      have hm_eq : m₁ = m₂ := by
        by_contra hne
        exact Set.disjoint_left.mp (hdisj m₁ m₂ hne) hy₁ hy₂
      subst hm_eq
      exact ⟨m₁, hx₁, hz₂⟩
  }
  have hcompat : ∀ x y, rel x y → (ladderAccept x ∩ ladderAccept y).Nonempty := by
    rintro x y ⟨m, hx, hy⟩
    rcases hact m ⟨x, hx⟩ with ⟨act, hact_mem⟩
    exact ⟨act, Set.mem_iInter₂.mp hact_mem x hx, Set.mem_iInter₂.mp hact_mem y hy⟩
  have hcong : ∀ e : LadderEvent d, ∀ x y, rel x y → rel (ladderStep e x) (ladderStep e y) := by
    rintro e x y ⟨m, hx, hy⟩
    rcases hpush m e with ⟨m', hm'⟩
    exact ⟨m', hm' ⟨x, hx, rfl⟩, hm' ⟨y, hy, rfl⟩⟩
  have hdiag := c65a_congruence_eq_diagonal rel heqv hcompat hcong
  have hsing : ∀ m : Fin K, ∀ x ∈ P m, ∀ y ∈ P m, x = y := fun m x hx y hy ↦
    (hdiag x y).mp ⟨m, hx, hy⟩
  let idx : LadderState d → Fin K := fun x ↦ Classical.choose (hex_blk x)
  have hinj : Function.Injective idx := by
    intro x y hEq
    have hx : x ∈ P (idx x) := Classical.choose_spec (hex_blk x)
    have hy : y ∈ P (idx x) := hEq ▸ Classical.choose_spec (hex_blk y)
    exact hsing (idx x) x hx y hy
  have hcard : 3 ^ d ≤ K := by
    calc 3 ^ d
        = Fintype.card (LadderState d) := (card_ladderState d).symm
      _ ≤ Fintype.card (Fin K) := Fintype.card_le_of_injective idx hinj
      _ = K := Fintype.card_fin K
  exact ⟨hsing, hcard⟩

theorem c65a_exponential_gap_two_pow_lt_three_pow {d : ℕ} (hd : 1 ≤ d) :
    2 ^ d < 3 ^ d :=
  Nat.pow_lt_pow_left (by decide) (by omega)

end Theorem2F3

/-! ## §4. Theorem 2G(1) & Counterexamples C66(a)–(b): Reference-Count Boundary & Sealing Inclusion -/

section Theorem2G1

/-- Boolean existence queries depend solely on whether integer reference count `|S_act| ≥ 1`. -/
theorem thm2G_1_refcount_boolean_existence_iff {Src : Type*} (S_act : Finset Src) :
    S_act.Nonempty ↔ 1 ≤ S_act.card :=
  Finset.card_pos.symm

/-- **Counterexample C66(a) (Non-Idempotent Failure of Integer Reference Counts, Vol. I §3.4 &
Vol. III §C.7)**:
(1) Two sources of costs `1` and `100` start at count `2` with minimum proof cost `1` (feasible
under budget `10`); retracting source `0` drops count `2 → 1` while jumping minimum proof cost
`1 → 100` (infeasible under budget `10`), whereas retracting source `1` also yields count `1`
with minimum proof cost `1` — identical reference count `1` cannot determine minimum proof cost or
budget feasibility.
(2) `c` independent observations of likelihood ratio `2` yield posterior odds `2^c`, strictly
separating `c = 1` (`2`) from `c = 2` (`4`) and `2` independent sources from `1` repeated source. -/
theorem c66a_refcount_insufficient_for_min_cost_and_odds :
    let w : Fin 2 → ℕ := fun i ↦ if i.1 = 0 then 1 else 100
    let S_both : Finset (Fin 2) := {0, 1}
    let S_after_retract_cheap : Finset (Fin 2) := {1}
    let S_after_retract_costly : Finset (Fin 2) := {0}
    S_both.card = 2 ∧
      S_after_retract_cheap.card = 1 ∧
      S_after_retract_costly.card = 1 ∧
      S_both.inf' (by decide) w = 1 ∧
      S_after_retract_cheap.inf' (by decide) w = 100 ∧
      S_after_retract_costly.inf' (by decide) w = 1 ∧
      ¬ (∃ f : ℕ → ℕ,
          f S_after_retract_cheap.card = S_after_retract_cheap.inf' (by decide) w ∧
          f S_after_retract_costly.card = S_after_retract_costly.inf' (by decide) w) ∧
      ((2 : ℕ) ^ 1 ≠ (2 : ℕ) ^ 2) := by
  intro w S_both S_cheap S_costly
  refine ⟨by decide, by decide, by decide, by decide, by decide, by decide, ?_, by decide⟩
  rintro ⟨f, hf1, hf2⟩
  have hc1 : S_cheap.card = 1 := by decide
  have hc2 : S_costly.card = 1 := by decide
  have hv1 : S_cheap.inf' (by decide) w = 100 := by decide
  have hv2 : S_costly.inf' (by decide) w = 1 := by decide
  rw [hc1, hv1] at hf1
  rw [hc2, hv2] at hf2
  omega

/-- **Theorem 2G(1a) (Existential Separator Projection Law, Vol. I §3.4 & Vol. III §C.7)**:
When future constraint `F(s, y)` touches only the retained separator boundary `s` (disjoint from
sealed internal variable `i`), existential elimination commutes with conjunction. -/
theorem thm2G_1_existential_separator_projection {I S Y : Type*}
    (R : I → S → Prop) (F : S → Y → Prop) (s : S) (y : Y) :
    (∃ i : I, R i s ∧ F s y) ↔ ((∃ i : I, R i s) ∧ F s y) :=
  ⟨fun ⟨i, hR, hF⟩ ↦ ⟨⟨i, hR⟩, hF⟩, fun ⟨⟨i, hR⟩, hF⟩ ↦ ⟨i, hR, hF⟩⟩

/-- Boundary-only contract necessity: if a future constraint `G(i, s, y)` touches internal
variable `i`, projecting `∃ i, R i s` loses joint satisfiability. -/
theorem thm2G_1_internal_touch_breaks_projection :
    let R : Bool → Unit → Prop := fun i _ ↦ i = true
    let G : Bool → Unit → Unit → Prop := fun i _ _ ↦ i = false
    ((∃ i, R i ()) ∧ (∃ i, G i () ())) ∧ ¬ (∃ i, R i () ∧ G i () ()) := by
  refine ⟨⟨⟨true, rfl⟩, ⟨false, rfl⟩⟩, ?_⟩
  rintro ⟨i, rfl, h⟩
  simp at h

/-- **Theorem 2G(1b) (Shared-Cost Sealing Inclusion Criterion, Vol. I Eq. 4.1q & Vol. III §C.7)**:
Under strictly positive component weights `w_j > 0` on `J`, internal support `T_sup ⊆ J` has
incremental cost no worse than `S_sup ⊆ J` across all future already-paid sets `U ⊆ J` if and only
if `T_sup ⊆ S_sup`. -/
theorem thm2G_1_sealing_shared_cost_le_iff_subset {U : Type*} [DecidableEq U]
    {J T_sup S_sup : Finset U} {w : U → ℝ}
    (hw_pos : ∀ j ∈ J, 0 < w j) (hT : T_sup ⊆ J) (hS : S_sup ⊆ J) :
    (∀ V ⊆ J, setCost w (T_sup \ V) ≤ setCost w (S_sup \ V)) ↔ T_sup ⊆ S_sup := by
  constructor
  · intro hall u huT
    by_contra huS
    have hV := hall S_sup hS
    simp only [Finset.sdiff_self, setCost, Finset.sum_empty] at hV
    have hu_diff : u ∈ T_sup \ S_sup := Finset.mem_sdiff.mpr ⟨huT, huS⟩
    have hu_pos : 0 < w u := hw_pos u (hT huT)
    have hrest_nn : ∀ x ∈ T_sup \ S_sup, 0 ≤ w x := fun x hx ↦
      (hw_pos x (hT (Finset.mem_sdiff.mp hx).1)).le
    have hle_sum : w u ≤ ∑ x ∈ T_sup \ S_sup, w x :=
      Finset.single_le_sum hrest_nn hu_diff
    linarith
  · intro hTS V _
    have hsub : T_sup \ V ⊆ S_sup \ V := Finset.sdiff_subset_sdiff hTS Finset.Subset.rfl
    unfold setCost
    refine Finset.sum_le_sum_of_subset_of_nonneg hsub fun x hx _ ↦ ?_
    exact (hw_pos x (hS (Finset.mem_sdiff.mp hx).1)).le

/-- **Counterexample C66(b) (Scalar-Cheapest Support Sealing Loses Future Shared-Cost Optimality,
Vol. I Eq. 4.1q & Vol. IV Table C66(b))**:
Support `S_sup = {0}` (cost `1`) is strictly cheaper than `T_sup = {1}` (cost `2`) at `U = ∅`,
yet under future paid set `U = {1}`, incremental cost reverses (`c(T_sup \ U) = 0 < 1 = c(S_sup \ U)`). -/
theorem c66b_scalar_cheapest_sealing_reverses_under_reuse :
    let w : Fin 2 → ℝ := fun i ↦ if i.1 = 0 then 1 else 2
    let S_sup : Finset (Fin 2) := {0}
    let T_sup : Finset (Fin 2) := {1}
    let U_paid : Finset (Fin 2) := {1}
    setCost w S_sup < setCost w T_sup ∧
      setCost w (T_sup \ U_paid) < setCost w (S_sup \ U_paid) := by
  intro w S_sup T_sup U_paid
  have hS : setCost w S_sup = 1 := by simp [S_sup, setCost, w]
  have hT : setCost w T_sup = 2 := by simp [T_sup, setCost, w]
  have hTU : T_sup \ U_paid = ∅ := by decide
  have hSU : S_sup \ U_paid = {0} := by decide
  refine ⟨by linarith, ?_⟩
  rw [hTU, hSU]
  simp [setCost, w]

end Theorem2G1

/-! ## §5. Theorem 2G(2) & Counterexample C67: CEGAR Infinite Oscillation vs Dual-Zone Pinning -/

section Theorem2G2

/-- Valid `N`-step spurious-counterexample exclusion trace under monotone refinement
`A_{j+1} ⊆ A_j ∩ D_j` (covering both exact unforgetting `A_{j+1} = A_j ∩ D_j` and dual-zone pinned
partial cache recompression `A_{j+1} ⊆ A_j ∩ D_j`). -/
structure MonotoneCEGARTrace {W : Type*} [DecidableEq W]
    (Ω Q : Finset W) (N : ℕ) (A D : ℕ → Finset W) (ω : ℕ → W) : Prop where
  sound_step : ∀ j ≤ N, Ω ⊆ A j
  cand_mem   : ∀ j < N, ω j ∈ A j
  cand_not_Q : ∀ j < N, ω j ∉ Q
  clause_ok  : ∀ j < N, Ω ⊆ D j
  clause_exc : ∀ j < N, ω j ∉ D j
  shrink     : ∀ j < N, A (j + 1) ⊆ A j ∩ D j

/-- **Theorem 2G(2a) (Unforgetting Monotone CEGAR Potential Drop and Termination Bound,
Vol. I §3.4 & Vol. III §C.7)**:
Every monotone refinement trace `A_{j+1} ⊆ A_j ∩ D_j` strictly decreases `|A_j \ Ω|` at every step
and terminates in `N ≤ (A₀ \ Ω).card` spurious-exclusion steps. -/
theorem thm2G_2_unforgetting_cegar_termination_bound {W : Type*} [DecidableEq W]
    {Ω Q : Finset W} {N : ℕ} {A D : ℕ → Finset W} {ω : ℕ → W}
    (htr : MonotoneCEGARTrace Ω Q N A D ω) :
    (∀ j < N, (A (j + 1) \ Ω).card + 1 ≤ (A j \ Ω).card) ∧
      N ≤ (A 0 \ Ω).card := by
  have hdrop : ∀ j < N, (A (j + 1) \ Ω).card + 1 ≤ (A j \ Ω).card := by
    intro j hj
    have hw_not_Ω : ω j ∉ Ω := fun hmem ↦ htr.clause_exc j hj (htr.clause_ok j hj hmem)
    have hw_in : ω j ∈ A j \ Ω := Finset.mem_sdiff.mpr ⟨htr.cand_mem j hj, hw_not_Ω⟩
    have hw_out : ω j ∉ A (j + 1) \ Ω := by
      intro hmem
      have hAD := htr.shrink j hj (Finset.mem_sdiff.mp hmem).1
      exact htr.clause_exc j hj (Finset.mem_inter.mp hAD).2
    have hsub_ins : insert (ω j) (A (j + 1) \ Ω) ⊆ A j \ Ω := by
      intro x hx
      rcases Finset.mem_insert.mp hx with rfl | hx'
      · exact hw_in
      · rcases Finset.mem_sdiff.mp hx' with ⟨hxA, hxΩ⟩
        exact Finset.mem_sdiff.mpr ⟨(Finset.mem_inter.mp (htr.shrink j hj hxA)).1, hxΩ⟩
    have hcard := Finset.card_le_card hsub_ins
    rwa [Finset.card_insert_of_notMem hw_out] at hcard
  have hsum : ∀ k ≤ N, (A k \ Ω).card + k ≤ (A 0 \ Ω).card := by
    intro k
    induction k with
    | zero => intro _; omega
    | succ k ih =>
      intro hk
      have hprev := ih (by omega)
      have hstep := hdrop k (by omega)
      omega
  refine ⟨hdrop, ?_⟩
  have hN := hsum N le_rfl
  omega

/-- Exact unforgetting update `A_{j+1} = A_j ∩ D_j` automatically preserves `Ω ⊆ A_j` and obeys
the `(A 0 \ Ω).card` termination bound. -/
theorem thm2G_2_exact_intersection_cegar_bound {W : Type*} [DecidableEq W]
    {Ω Q : Finset W} {N : ℕ} {A D : ℕ → Finset W} {ω : ℕ → W}
    (h0 : Ω ⊆ A 0)
    (hcand : ∀ j < N, ω j ∈ A j ∧ ω j ∉ Q)
    (hclause : ∀ j < N, Ω ⊆ D j ∧ ω j ∉ D j)
    (hupd : ∀ j < N, A (j + 1) = A j ∩ D j) :
    (∀ j ≤ N, Ω ⊆ A j) ∧ N ≤ (A 0 \ Ω).card := by
  have hsound : ∀ j ≤ N, Ω ⊆ A j := by
    intro j
    induction j with
    | zero => intro _; exact h0
    | succ j ih =>
      intro hj
      rw [hupd j (by omega)]
      exact Finset.subset_inter (ih (by omega)) (hclause j (by omega)).1
  have htr : MonotoneCEGARTrace Ω Q N A D ω := {
    sound_step := hsound
    cand_mem := fun j hj ↦ (hcand j hj).1
    cand_not_Q := fun j hj ↦ (hcand j hj).2
    clause_ok := fun j hj ↦ (hclause j hj).1
    clause_exc := fun j hj ↦ (hclause j hj).2
    shrink := fun j hj ↦ by rw [hupd j hj]
  }
  exact ⟨hsound, (thm2G_2_unforgetting_cegar_termination_bound htr).2⟩

/-- **Theorem 2G(2b) (Dual-Zone Pinned No-Resurrection Law, Vol. I §3.4 & Vol. III §C.7)**:
Pinning each verified excluding clause inside an active-obligation pin kernel of capacity `M_pin`
(so `A_{j+1} ⊆ A_j ∩ D_j` and `N ≤ M_pin`) guarantees zero resurrection of any excluded spurious
world (`∀ i < j ≤ N, ω i ∉ A j`), pairwise distinct verified counterexamples (`ω i ≠ ω j`), and
termination in `≤ min((A₀ \ Ω).card, M_pin)` verification steps. -/
theorem thm2G_2_dual_zone_pinned_no_resurrection {W : Type*} [DecidableEq W]
    {Ω Q : Finset W} {N M_pin : ℕ} {A D : ℕ → Finset W} {ω : ℕ → W}
    (htr : MonotoneCEGARTrace Ω Q N A D ω) (hpin_cap : N ≤ M_pin) :
    (∀ i j, i < j → j ≤ N → ω i ∉ A j) ∧
      (∀ i j, i < j → j < N → ω i ≠ ω j) ∧
      N ≤ min (A 0 \ Ω).card M_pin := by
  have hanti : ∀ i j, i ≤ j → j ≤ N → A j ⊆ A i := by
    intro i j hij hjN
    induction j with
    | zero =>
      have hi0 : i = 0 := by omega
      subst hi0
      exact Finset.Subset.rfl
    | succ j ih =>
      by_cases hij' : i ≤ j
      · exact Finset.Subset.trans
          (Finset.Subset.trans (htr.shrink j (by omega)) Finset.inter_subset_left)
          (ih hij' (by omega))
      · have heq : i = j + 1 := by omega
        subst heq
        exact Finset.Subset.rfl
  have hno_res : ∀ i j, i < j → j ≤ N → ω i ∉ A j := by
    intro i j hij hjN hmem
    have hsub : A j ⊆ A (i + 1) := hanti (i + 1) j (by omega) hjN
    have hAD := htr.shrink i (by omega) (hsub hmem)
    exact htr.clause_exc i (by omega) (Finset.mem_inter.mp hAD).2
  have hnodup : ∀ i j, i < j → j < N → ω i ≠ ω j := by
    intro i j hij hjN hEq
    have hj_in : ω j ∈ A j := htr.cand_mem j hjN
    rw [← hEq] at hj_in
    exact hno_res i j hij (by omega) hj_in
  have hbound := (thm2G_2_unforgetting_cegar_termination_bound htr).2
  exact ⟨hno_res, hnodup, le_min hbound hpin_cap⟩

/-! ### Counterexample C67: 3-World 2-Source Unpinned 1-Clause Recompression Infinite Oscillation -/

/-- Three-world universe `Ω* = {0, 1, 2}` for Counterexample C67 (`w₀ = 0, w₁ = 1, w₂ = 2`). -/
abbrev C67World : Type := Fin 3

def c67Univ : Finset C67World := {0, 1, 2}
def c67Omega : Finset C67World := {0}
def c67TargetQ : Finset C67World := {0}
def c67ClauseD1 : Finset C67World := {0, 2}
def c67ClauseD2 : Finset C67World := {0, 1}

/-- Capacity-1 resident abstract domain `𝒜₁ = {Ω*, D₁, D₂}` (at most 1 resident clause). -/
def c67Domain1 : Finset (Finset C67World) :=
  {c67Univ, c67ClauseD1, c67ClauseD2}

/-- Capacity-1 unpinned recompression operator `γ_abs(α_1(A ∩ D))`: retains `A ∩ D` if representable
by `≤ 1` clause in `𝒜₁`, and otherwise evicts the older clause to retain the newly verified sound
clause `D`. -/
def c67Recompress1 (A D : Finset C67World) : Finset C67World :=
  if A ∩ D ∈ c67Domain1 then A ∩ D else D

/-- Unpinned 1-clause CEGAR step on C67: selects the first pending counterexample in `A \ Q`
(`1` if `1 ∈ A \ Q`, else `2` if `2 ∈ A \ Q`), reads the corresponding excluding source clause
(`D₁` for `1`, `D₂` for `2`), and applies `c67Recompress1`. -/
def c67UnpinnedStep (A : Finset C67World) : Finset C67World :=
  if (1 : C67World) ∈ A \ c67TargetQ then
    c67Recompress1 A c67ClauseD1
  else if (2 : C67World) ∈ A \ c67TargetQ then
    c67Recompress1 A c67ClauseD2
  else
    A

/-- Infinite trajectory `A_0, A_1, A_2, ...` of unpinned 1-clause CEGAR from `A_0 = Ω*`. -/
def c67Trace : ℕ → Finset C67World
  | 0 => c67Univ
  | j + 1 => c67UnpinnedStep (c67Trace j)

/-- **Counterexample C67 (Unpinned Recompression Infinite Resurrection Oscillation `R = ∞`,
Vol. I §3.4 & Vol. III §C.7)**:
Starting from `A_0 = {0, 1, 2}`, capacity-1 unpinned CEGAR enters the permanent 2-cycle
`A_{2k+1} = D₁ = {0, 2}`, `A_{2k+2} = D₂ = {0, 1}` for all `k : ℕ`, maintaining soundness
`Ω ⊆ A_j` yet infinitely resurrecting excluded spurious worlds `1` and `2` and never certifying
`A_j ⊆ Q`, whereas dual-zone pinning (`M_pin = 2`) certifies `D₁ ∩ D₂ = {0} ⊆ Q` in 2 steps. -/
theorem c67_unpinned_infinite_oscillation_and_pinned_fix :
    c67ClauseD1 ∩ c67ClauseD2 ∉ c67Domain1 ∧
      (∀ k : ℕ,
        c67Trace (2 * k + 1) = c67ClauseD1 ∧
        c67Trace (2 * k + 2) = c67ClauseD2) ∧
      (∀ k : ℕ,
        (1 : C67World) ∉ c67Trace (2 * k + 1) ∧
        (1 : C67World) ∈ c67Trace (2 * k + 2) ∧
        (2 : C67World) ∉ c67Trace (2 * k + 2) ∧
        (2 : C67World) ∈ c67Trace (2 * k + 3)) ∧
      (∀ j : ℕ, c67Omega ⊆ c67Trace j ∧ ¬ (c67Trace j ⊆ c67TargetQ)) ∧
      ((c67Univ ∩ c67ClauseD1) ∩ c67ClauseD2 ⊆ c67TargetQ) := by
  have hnot_dom : c67ClauseD1 ∩ c67ClauseD2 ∉ c67Domain1 := by decide
  have hstep0 : c67UnpinnedStep c67Univ = c67ClauseD1 := by decide
  have hstep1 : c67UnpinnedStep c67ClauseD1 = c67ClauseD2 := by decide
  have hstep2 : c67UnpinnedStep c67ClauseD2 = c67ClauseD1 := by decide
  have hosc : ∀ k : ℕ,
      c67Trace (2 * k + 1) = c67ClauseD1 ∧ c67Trace (2 * k + 2) = c67ClauseD2 := by
    intro k
    induction k with
    | zero =>
      refine ⟨?_, ?_⟩
      · change c67UnpinnedStep c67Univ = c67ClauseD1
        exact hstep0
      · change c67UnpinnedStep (c67Trace 1) = c67ClauseD2
        have h1 : c67Trace 1 = c67ClauseD1 := hstep0
        rw [h1, hstep1]
    | succ k ih =>
      have hodd : c67Trace (2 * (k + 1) + 1) = c67ClauseD1 := by
        have hidx : 2 * (k + 1) + 1 = (2 * k + 2) + 1 := by omega
        rw [hidx, c67Trace, ih.2, hstep2]
      have heven : c67Trace (2 * (k + 1) + 2) = c67ClauseD2 := by
        have hidx : 2 * (k + 1) + 2 = (2 * (k + 1) + 1) + 1 := by omega
        rw [hidx, c67Trace, hodd, hstep1]
      exact ⟨hodd, heven⟩
  refine ⟨hnot_dom, hosc, ?_, ?_, by decide⟩
  · intro k
    have hk := hosc k
    have hk1 := (hosc (k + 1)).1
    have hidx : 2 * (k + 1) + 1 = 2 * k + 3 := by omega
    rw [hidx] at hk1
    rw [hk.1, hk.2, hk1]
    exact ⟨by decide, by decide, by decide, by decide⟩
  · intro j
    by_cases hj0 : j = 0
    · subst hj0
      change c67Omega ⊆ c67Univ ∧ ¬ (c67Univ ⊆ c67TargetQ)
      exact ⟨by decide, by decide⟩
    · rcases Nat.even_or_odd (j - 1) with ⟨k, hk⟩ | ⟨k, hk⟩
      · have hj_eq : j = 2 * k + 1 := by omega
        rw [hj_eq, (hosc k).1]
        exact ⟨by decide, by decide⟩
      · have hj_eq : j = 2 * k + 2 := by omega
        rw [hj_eq, (hosc k).2]
        exact ⟨by decide, by decide⟩

end Theorem2G2

/-! ## §6. Theorem 2G(3): Provenance Pins, Hysteresis (4.1r), Competitive LRU (4.1s), & Piecewise `R*` -/

section Theorem2G3

/-! ### 2G(3a): Immutable Versioned Provenance-Pin Soundness & Single-Parse Bound -/

/-- **Theorem 2G(3a) (Immutable Versioned Provenance-Pin Soundness, Vol. I §3.4 & Vol. III §C.7)**:
An external ledger clause `(D_c, P_c)` certified from versioned source pins `P_c`
(`⋂_{s ∈ P_c} Γ(s) ⊆ D_c`) remains sound (`⋂_{s ∈ S_t} Γ(s) ⊆ D_c`) without rereading raw text
at every active source state `S_t` satisfying `P_c ⊆ S_t`. -/
theorem thm2G_3_provenance_pin_soundness {W SrcVer : Type*}
    (Γ : SrcVer → Set W) {P_c S_t : Set SrcVer} {D_c : Set W}
    (hcert : (⋂ s ∈ P_c, Γ s) ⊆ D_c) (hact : P_c ⊆ S_t) :
    (⋂ s ∈ S_t, Γ s) ⊆ D_c := by
  refine Set.Subset.trans ?_ hcert
  intro w hw
  exact Set.mem_iInter₂.mpr fun s hs ↦ Set.mem_iInter₂.mp hw s (hact hs)

/-- Deduplicating raw text parsing by immutable `(span, obligation)` key parses raw text only on
first encounter (`key ∉ parsed`), so total raw parses over any request list `reqs` never exceed the
number of distinct `(span, obligation)` pairs `reqs.toFinset.card`. -/
def countDedupRawParses {Key : Type*} [DecidableEq Key] :
    Finset Key → List Key → ℕ
  | _, [] => 0
  | seen, k :: ks =>
    if k ∈ seen then
      countDedupRawParses seen ks
    else
      1 + countDedupRawParses (insert k seen) ks

theorem thm2G_3_single_raw_parse_per_span_obligation {Key : Type*} [DecidableEq Key]
    (reqs : List Key) :
    countDedupRawParses ∅ reqs = reqs.toFinset.card := by
  have hgen : ∀ (l : List Key) (seen : Finset Key),
      countDedupRawParses seen l + seen.card = (seen ∪ l.toFinset).card := by
    intro l
    induction l with
    | nil =>
      intro seen
      simp [countDedupRawParses]
    | cons k ks ih =>
      intro seen
      dsimp only [countDedupRawParses]
      split_ifs with hmem
      · have hun : seen ∪ (k :: ks).toFinset = seen ∪ ks.toFinset := by
          ext x
          simp only [Finset.mem_union, List.toFinset_cons, Finset.mem_insert]
          constructor
          · rintro (hx | rfl | hx)
            · exact Or.inl hx
            · exact Or.inl hmem
            · exact Or.inr hx
          · rintro (hx | hx)
            · exact Or.inl hx
            · exact Or.inr (Or.inr hx)
        rw [hun, ih seen]
      · have hun : insert k seen ∪ ks.toFinset = seen ∪ (k :: ks).toFinset := by
          ext x
          simp only [Finset.mem_union, Finset.mem_insert, List.toFinset_cons]
          constructor
          · rintro ((rfl | hx) | hx)
            · exact Or.inr (Or.inl rfl)
            · exact Or.inl hx
            · exact Or.inr (Or.inr hx)
          · rintro (hx | rfl | hx)
            · exact Or.inl (Or.inr hx)
            · exact Or.inl (Or.inl rfl)
            · exact Or.inr hx
        have hins_card : (insert k seen).card = seen.card + 1 :=
          Finset.card_insert_of_notMem hmem
        have hstep := ih (insert k seen)
        rw [hun, hins_card] at hstep
        omega
  have h0 := hgen reqs ∅
  simpa using h0

/-! ### 2G(3b): Dual-Watermark Hysteresis Anti-Ping-Pong Bound (Eq. 4.1r) -/

/-- Events on the evictable resident cache under dual-watermark batch recompression. -/
inductive WatermarkEvent : Type
  | admitSlot  : WatermarkEvent
  | recompress (newOcc : ℕ) : WatermarkEvent
  deriving DecidableEq, Repr

/-- Validity of a dual-watermark execution trace starting at resident occupancy `occ`:
admissions increment occupancy by `1`, and recompression triggers only when `M_max ≤ occ` and
drops occupancy to `newOcc ≤ M_low`. -/
def ValidWatermarkTrace (M_low M_max : ℕ) : ℕ → List WatermarkEvent → Prop
  | _, [] => True
  | occ, .admitSlot :: es => ValidWatermarkTrace M_low M_max (occ + 1) es
  | occ, .recompress occ' :: es =>
      M_max ≤ occ ∧ occ' ≤ M_low ∧ ValidWatermarkTrace M_low M_max occ' es

/-- Total resident admissions `A_tot` in a watermark trace. -/
def numAdmissions : List WatermarkEvent → ℕ
  | [] => 0
  | .admitSlot :: es => 1 + numAdmissions es
  | .recompress _ :: es => numAdmissions es

/-- Total batch recompression rounds `N_comp` in a watermark trace. -/
def numRecompressions : List WatermarkEvent → ℕ
  | [] => 0
  | .admitSlot :: es => numRecompressions es
  | .recompress _ :: es => 1 + numRecompressions es

lemma watermark_recompressions_invariant {M_low M_max : ℕ} (h_lt : M_low < M_max)
    (es : List WatermarkEvent) :
    ∀ occ : ℕ, ValidWatermarkTrace M_low M_max occ es →
      1 ≤ numRecompressions es →
      M_max + (numRecompressions es - 1) * (M_max - M_low) ≤ occ + numAdmissions es := by
  induction es with
  | nil =>
    intro occ _ hpos
    simp [numRecompressions] at hpos
  | cons ev es ih =>
    intro occ hval hpos
    cases ev with
    | admitSlot =>
      dsimp only [ValidWatermarkTrace, numAdmissions, numRecompressions] at hval hpos ⊢
      have hsub := ih (occ + 1) hval hpos
      omega
    | recompress occ' =>
      rcases hval with ⟨htrig, hdrop, hrest⟩
      dsimp only [numAdmissions, numRecompressions] at hpos ⊢
      by_cases hrem : numRecompressions es = 0
      · rw [hrem]
        simp only [Nat.add_zero, Nat.sub_self, Nat.zero_mul]
        omega
      · have hrem_pos : 1 ≤ numRecompressions es := by omega
        have hsub := ih occ' hrest hrem_pos
        have hmul :
            (1 + numRecompressions es - 1) * (M_max - M_low) =
              (numRecompressions es - 1) * (M_max - M_low) + (M_max - M_low) := by
          have h1 : 1 + numRecompressions es - 1 = (numRecompressions es - 1) + 1 := by omega
          rw [h1, Nat.add_mul, Nat.one_mul]
        rw [hmul]
        omega

/-- **Theorem 2G(3b) (Dual-Watermark Hysteresis Bound, Vol. I Eq. 4.1r & Vol. III §C.7)**:
Starting from an empty evictable cache (`occ = 0`) with `M_low < M_max`:
1. Whenever `1 ≤ N_comp`, `M_low + N_comp * (M_max - M_low) ≤ A_tot`;
2. Whenever `A_tot < M_max` (in particular `A_tot < M_low`), `N_comp = 0`;
3. Unconditionally across all `A_tot : ℕ`,
   `N_comp ≤ ⌊((A_tot : ℝ) - M_low) / ((M_max : ℝ) - M_low)⌋₊`, and when `M_low ≤ A_tot`,
   `N_comp ≤ (A_tot - M_low) / (M_max - M_low)` (Eq. 4.1r with `θ M_max = M_max - M_low`). -/
theorem thm2G_3_dual_watermark_hysteresis_bound {M_low M_max : ℕ} (h_lt : M_low < M_max)
    {es : List WatermarkEvent} (hval : ValidWatermarkTrace M_low M_max 0 es) :
    let A_tot := numAdmissions es
    let N_comp := numRecompressions es
    (1 ≤ N_comp → M_low + N_comp * (M_max - M_low) ≤ A_tot) ∧
      (A_tot < M_max → N_comp = 0) ∧
      N_comp ≤ ⌊((A_tot : ℝ) - (M_low : ℝ)) / ((M_max : ℝ) - (M_low : ℝ))⌋₊ ∧
      (M_low ≤ A_tot →
        N_comp ≤ (A_tot - M_low) / (M_max - M_low) ∧
          N_comp ≤ ⌊((A_tot : ℝ) - (M_low : ℝ)) / ((M_max : ℝ) - (M_low : ℝ))⌋₊) := by
  intro A_tot N_comp
  dsimp only [A_tot, N_comp]
  have hmain : 1 ≤ numRecompressions es →
      M_low + numRecompressions es * (M_max - M_low) ≤ numAdmissions es := by
    intro hpos
    have hinv := watermark_recompressions_invariant h_lt es 0 hval hpos
    have hsplit : M_low + numRecompressions es * (M_max - M_low) =
        M_max + (numRecompressions es - 1) * (M_max - M_low) := by
      have hN : numRecompressions es = (numRecompressions es - 1) + 1 := by omega
      calc M_low + numRecompressions es * (M_max - M_low)
          = M_low + ((numRecompressions es - 1) + 1) * (M_max - M_low) := by rw [← hN]
        _ = M_low + (numRecompressions es - 1) * (M_max - M_low) + (M_max - M_low) := by
            rw [Nat.add_mul, Nat.one_mul]; omega
        _ = M_max + (numRecompressions es - 1) * (M_max - M_low) := by omega
    omega
  have hzero : numAdmissions es < M_max → numRecompressions es = 0 := by
    intro hlt_max
    by_contra hne
    have hpos : 1 ≤ numRecompressions es := by omega
    have hle := hmain hpos
    have hge_max : M_max ≤ M_low + numRecompressions es * (M_max - M_low) := by
      have h1 : M_max - M_low ≤ numRecompressions es * (M_max - M_low) :=
        Nat.le_mul_of_pos_left _ hpos
      omega
    omega
  have hfloor : numRecompressions es ≤
      ⌊((numAdmissions es : ℝ) - (M_low : ℝ)) / ((M_max : ℝ) - (M_low : ℝ))⌋₊ := by
    by_cases hN0 : numRecompressions es = 0
    · rw [hN0]; exact Nat.zero_le _
    · have hpos : 1 ≤ numRecompressions es := by omega
      have hle := hmain hpos
      have hle_tot : M_low ≤ numAdmissions es := by omega
      have hmul_nat : numRecompressions es * (M_max - M_low) ≤ numAdmissions es - M_low := by omega
      have hmul_r : ((numRecompressions es : ℝ)) * ((M_max : ℝ) - (M_low : ℝ)) ≤
          (numAdmissions es : ℝ) - (M_low : ℝ) := by
        have hc : ((numRecompressions es * (M_max - M_low) : ℕ) : ℝ) ≤
            ((numAdmissions es - M_low : ℕ) : ℝ) := by
          exact_mod_cast hmul_nat
        rwa [Nat.cast_mul, Nat.cast_sub h_lt.le, Nat.cast_sub hle_tot] at hc
      have hden_pos : (0 : ℝ) < (M_max : ℝ) - (M_low : ℝ) := by
        have : (M_low : ℝ) < (M_max : ℝ) := by exact_mod_cast h_lt
        linarith
      exact Nat.le_floor ((le_div_iff₀ hden_pos).mpr hmul_r)
  refine ⟨hmain, hzero, hfloor, fun _ ↦ ⟨?_, hfloor⟩⟩
  by_cases hN0 : numRecompressions es = 0
  · rw [hN0]; exact Nat.zero_le _
  · have hpos : 1 ≤ numRecompressions es := by omega
    have hle := hmain hpos
    have hmul : numRecompressions es * (M_max - M_low) ≤ numAdmissions es - M_low := by omega
    exact (Nat.le_div_iff_mul_le (by omega)).mpr hmul

/-! ### 2G(3c): Arbitrary-Retraction Competitive LRU Clause-Reload Bound (Eq. 4.1s) -/

/-- Interleaved stream of valid clause accesses and permanent versioned clause retractions. -/
inductive LedgerStreamEvent (Clause : Type*)
  | access  (c : Clause) : LedgerStreamEvent Clause
  | retract (invalidated : Finset Clause) : LedgerStreamEvent Clause
  deriving DecidableEq

/-- Stream validity under immutable versioned provenance pins: once a clause `c` is retracted, its
versioned provenance pin is permanently invalidated and `c` is never accessed again. -/
def ValidClauseStream {Clause : Type*} [DecidableEq Clause] :
    Finset Clause → List (LedgerStreamEvent Clause) → Prop
  | _, [] => True
  | rev, .access c :: es => c ∉ rev ∧ ValidClauseStream rev es
  | rev, .retract S_inv :: es => ValidClauseStream (rev ∪ S_inv) es

/-- Set of distinct clauses accessed along an event segment. -/
def accessedClauses {Clause : Type*} [DecidableEq Clause] :
    List (LedgerStreamEvent Clause) → Finset Clause
  | [] => ∅
  | .access c :: es => insert c (accessedClauses es)
  | .retract _ :: es => accessedClauses es

@[simp]
lemma accessedClauses_nil {Clause : Type*} [DecidableEq Clause] :
    accessedClauses ([] : List (LedgerStreamEvent Clause)) = ∅ := rfl

@[simp]
lemma accessedClauses_access {Clause : Type*} [DecidableEq Clause]
    (c : Clause) (es : List (LedgerStreamEvent Clause)) :
    accessedClauses (.access c :: es) = insert c (accessedClauses es) := rfl

@[simp]
lemma accessedClauses_retract {Clause : Type*} [DecidableEq Clause]
    (S_inv : Finset Clause) (es : List (LedgerStreamEvent Clause)) :
    accessedClauses (.retract S_inv :: es) = accessedClauses es := rfl

lemma accessedClauses_append {Clause : Type*} [DecidableEq Clause]
    (es₁ es₂ : List (LedgerStreamEvent Clause)) :
    accessedClauses (es₁ ++ es₂) = accessedClauses es₁ ∪ accessedClauses es₂ := by
  induction es₁ with
  | nil => simp
  | cons ev es₁ ih =>
    cases ev with
    | access c => simp [ih, Finset.insert_union]
    | retract S_inv => simp [ih]

/-- Single step of retraction-releasing `k`-slot LRU (`cache` ordered MRU-to-LRU), returning
`(nextCache, reloadsThisStep)`. Retractions immediately free invalidated slots at zero reload cost. -/
def lruStep {Clause : Type*} [DecidableEq Clause] (k : ℕ) (cache : List Clause)
    (ev : LedgerStreamEvent Clause) : List Clause × ℕ :=
  match ev with
  | .retract S_inv => (cache.filter fun x ↦ decide (x ∉ S_inv), 0)
  | .access c =>
    if c ∈ cache then
      (c :: cache.filter (· ≠ c), 0)
    else
      ((c :: cache).take k, 1)

/-- Cumulative external clause reloads of `k`-slot retraction-releasing LRU on `es`. -/
def lruLoads {Clause : Type*} [DecidableEq Clause] (k : ℕ) :
    List Clause → List (LedgerStreamEvent Clause) → ℕ
  | _, [] => 0
  | cache, ev :: es =>
    let step := lruStep k cache ev
    step.2 + lruLoads k step.1 es

/-- Final LRU cache list after running `es` from `cache`. -/
def lruRunCache {Clause : Type*} [DecidableEq Clause] (k : ℕ) :
    List Clause → List (LedgerStreamEvent Clause) → List Clause
  | cache, [] => cache
  | cache, ev :: es => lruRunCache k (lruStep k cache ev).1 es

lemma lruLoads_append {Clause : Type*} [DecidableEq Clause] (k : ℕ)
    (cache : List Clause) (es₁ es₂ : List (LedgerStreamEvent Clause)) :
    lruLoads k cache (es₁ ++ es₂) =
      lruLoads k cache es₁ + lruLoads k (lruRunCache k cache es₁) es₂ := by
  induction es₁ generalizing cache with
  | nil => simp [lruLoads, lruRunCache]
  | cons ev es₁ ih =>
    simp only [List.cons_append, lruLoads, lruRunCache]
    rw [ih (lruStep k cache ev).1, Nat.add_assoc]

lemma nodup_length_le_finset_card {α : Type*} [DecidableEq α]
    {l : List α} {S : Finset α} (hnd : l.Nodup) (hsub : ∀ y ∈ l, y ∈ S) :
    l.length ≤ S.card := by
  induction l generalizing S with
  | nil => exact Nat.zero_le _
  | cons a tl ih =>
    rcases List.nodup_cons.mp hnd with ⟨ha_not, hnd_tl⟩
    have haS : a ∈ S := hsub a List.mem_cons_self
    have htl_sub : ∀ y ∈ tl, y ∈ S.erase a := by
      intro y hy
      have hne : y ≠ a := fun hEq ↦ ha_not (hEq ▸ hy)
      exact Finset.mem_erase.mpr ⟨hne, hsub y (List.mem_cons_of_mem a hy)⟩
    have hle := ih hnd_tl htl_sub
    have hcard := Finset.card_erase_add_one haS
    simp only [List.length_cons]
    omega

lemma lruStep_preserves_wf {Clause : Type*} [DecidableEq Clause] {k : ℕ} (hk : 1 ≤ k)
    {cache : List Clause} (hnd : cache.Nodup) (hlen : cache.length ≤ k)
    (ev : LedgerStreamEvent Clause) :
    (lruStep k cache ev).1.Nodup ∧ (lruStep k cache ev).1.length ≤ k := by
  cases ev with
  | retract S_inv =>
    dsimp only [lruStep]
    exact ⟨hnd.filter _, le_trans (List.length_filter_le _ _) hlen⟩
  | access c =>
    dsimp only [lruStep]
    split_ifs with hmem
    · refine ⟨List.nodup_cons.mpr ⟨?_, hnd.filter _⟩, ?_⟩
      · simp
      · rcases List.append_of_mem hmem with ⟨l₁, l₂, rfl⟩
        have hlen_filt : (l₁ ++ c :: l₂).filter (· ≠ c) =
            l₁.filter (· ≠ c) ++ l₂.filter (· ≠ c) := by
          simp [List.filter_append]
        simp only [List.length_cons, hlen_filt, List.length_append] at hlen ⊢
        have h1 := List.length_filter_le (· ≠ c) l₁
        have h2 := List.length_filter_le (· ≠ c) l₂
        omega
    · have hnd' : (c :: cache).Nodup := List.nodup_cons.mpr ⟨hmem, hnd⟩
      have _ := hk
      exact ⟨hnd'.take, List.length_take_le k (c :: cache)⟩

lemma lruRunCache_preserves_wf {Clause : Type*} [DecidableEq Clause] {k : ℕ} (hk : 1 ≤ k)
    (es : List (LedgerStreamEvent Clause)) {cache : List Clause}
    (hnd : cache.Nodup) (hlen : cache.length ≤ k) :
    (lruRunCache k cache es).Nodup ∧ (lruRunCache k cache es).length ≤ k := by
  induction es generalizing cache with
  | nil => exact ⟨hnd, hlen⟩
  | cons ev es ih =>
    have hstep := lruStep_preserves_wf hk hnd hlen ev
    exact ih hstep.1 hstep.2

/-- MRU-prefix witness: `x` is currently resident in `cache`, and every clause ahead of `x`
(more recently used than `x`) belongs to the set `S` of other clauses accessed in the same phase. -/
def InCacheAheadOf {Clause : Type*} (S : Finset Clause) (x : Clause) (cache : List Clause) : Prop :=
  ∃ pre suf : List Clause, cache = pre ++ x :: suf ∧ ∀ y ∈ pre, y ∈ S

lemma inCacheAheadOf_mem {Clause : Type*} {S : Finset Clause} {x : Clause} {cache : List Clause}
    (h : InCacheAheadOf S x cache) : x ∈ cache := by
  rcases h with ⟨pre, suf, rfl, _⟩
  simp

lemma inCacheAheadOf_after_access_self {Clause : Type*} [DecidableEq Clause]
    {k : ℕ} (hk : 1 ≤ k) (S : Finset Clause) (x : Clause) (cache : List Clause) :
    InCacheAheadOf S x (lruStep k cache (.access x)).1 := by
  dsimp only [lruStep]
  split_ifs with hmem
  · exact ⟨[], cache.filter (· ≠ x), rfl, fun _ hy ↦ by simp at hy⟩
  · cases k with
    | zero => omega
    | succ k' =>
      exact ⟨[], cache.take k', rfl, fun _ hy ↦ by simp at hy⟩

lemma inCacheAheadOf_after_retract {Clause : Type*} [DecidableEq Clause]
    {k : ℕ} {S S_inv : Finset Clause} {x : Clause} {cache : List Clause}
    (hx_not : x ∉ S_inv) (hin : InCacheAheadOf S x cache) :
    InCacheAheadOf S x (lruStep k cache (.retract S_inv)).1 := by
  rcases hin with ⟨pre, suf, rfl, hpre⟩
  dsimp only [lruStep]
  refine ⟨pre.filter fun y ↦ decide (y ∉ S_inv), suf.filter fun y ↦ decide (y ∉ S_inv), ?_, ?_⟩
  · simp [List.filter_append, hx_not]
  · intro y hy
    exact hpre y (List.mem_of_mem_filter hy)

lemma list_take_append_of_length_le {α : Type*} {l₁ : List α} (l₂ : List α) {k : ℕ}
    (h : l₁.length ≤ k) :
    (l₁ ++ l₂).take k = l₁ ++ l₂.take (k - l₁.length) := by
  induction l₁ generalizing k with
  | nil => simp
  | cons a tl ih =>
    cases k with
    | zero => simp at h
    | succ k' =>
      simp only [List.length_cons, Nat.add_le_add_iff_right] at h
      simp [ih h]

lemma inCacheAheadOf_after_access_other {Clause : Type*} [DecidableEq Clause]
    {k : ℕ} {S : Finset Clause} {x c : Clause} {cache : List Clause}
    (hcard : S.card + 1 ≤ k) (hxS : x ∉ S) (hcS : c ∈ S)
    (hnd : cache.Nodup) (hin : InCacheAheadOf S x cache) :
    InCacheAheadOf S x (lruStep k cache (.access c)).1 := by
  have hcx : x ≠ c := fun hEq ↦ hxS (hEq ▸ hcS)
  rcases hin with ⟨pre, suf, rfl, hpre⟩
  dsimp only [lruStep]
  split_ifs with hmem
  · refine ⟨c :: pre.filter (· ≠ c), suf.filter (· ≠ c), ?_, ?_⟩
    · simp [List.filter_append, hcx]
    · intro y hy
      rcases List.mem_cons.mp hy with rfl | hy'
      · exact hcS
      · exact hpre y (List.mem_of_mem_filter hy')
  · have hnd_pre : pre.Nodup := (List.nodup_append.mp hnd).1
    have hpre_erase : ∀ y ∈ pre, y ∈ S.erase c := by
      intro y hy
      have hyc : y ≠ c := fun hEq ↦ hmem (by simp [← hEq, hy])
      exact Finset.mem_erase.mpr ⟨hyc, hpre y hy⟩
    have hpre_len : pre.length ≤ (S.erase c).card :=
      nodup_length_le_finset_card hnd_pre hpre_erase
    have herase_card : (S.erase c).card + 1 = S.card := Finset.card_erase_add_one hcS
    have hprefix_le : (c :: pre ++ [x]).length ≤ k := by
      simp only [List.length_cons, List.length_append, List.length_nil]
      omega
    have hassoc : c :: (pre ++ x :: suf) = (c :: pre ++ [x]) ++ suf := by
      simp
    rw [hassoc, list_take_append_of_length_le suf hprefix_le]
    refine ⟨c :: pre, suf.take (k - (c :: pre ++ [x]).length), by simp, ?_⟩
    intro y hy
    rcases List.mem_cons.mp hy with rfl | hy'
    · exact hcS
    · exact hpre y hy'

/-- Within any valid phase accessing at most `k` distinct clauses (`PhaseSet.card ≤ k`),
retraction-releasing LRU misses at most once per distinct accessed clause (`lruLoads ≤ k`). -/
theorem lruLoads_single_phase_le {Clause : Type*} [DecidableEq Clause]
    {k : ℕ} (hk : 1 ≤ k) {seg : List (LedgerStreamEvent Clause)}
    {rev : Finset Clause} (hval : ValidClauseStream rev seg)
    (hphase : (accessedClauses seg).card ≤ k)
    {cache : List Clause} (hnd : cache.Nodup) (hlen : cache.length ≤ k) :
    lruLoads k cache seg ≤ (accessedClauses seg).card := by
  let PSet := accessedClauses seg
  have hP_card : PSet.card ≤ k := hphase
  have hgen :
      ∀ (es : List (LedgerStreamEvent Clause)) (rv seen : Finset Clause) (ca : List Clause),
        ValidClauseStream rv es →
        accessedClauses es ⊆ PSet →
        seen ⊆ PSet →
        ca.Nodup →
        ca.length ≤ k →
        (∀ x ∈ seen, x ∈ rv ∨ InCacheAheadOf (PSet.erase x) x ca) →
        lruLoads k ca es + seen.card ≤ PSet.card := by
    intro es
    induction es with
    | nil =>
      intro rv seen ca _ _ hseen _ _ _
      simp only [lruLoads, Nat.zero_add]
      exact Finset.card_le_card hseen
    | cons ev es ih =>
      intro rv seen ca hv hsub hseen hca_nd hca_len hinv
      cases ev with
      | retract S_inv =>
        dsimp only [ValidClauseStream] at hv
        dsimp only [accessedClauses] at hsub
        have hwf := lruStep_preserves_wf hk hca_nd hca_len (.retract S_inv)
        have hinv' : ∀ x ∈ seen,
            x ∈ rv ∪ S_inv ∨ InCacheAheadOf (PSet.erase x) x (lruStep k ca (.retract S_inv)).1 := by
          intro x hx
          rcases hinv x hx with hx_rv | hx_ca
          · exact Or.inl (Finset.mem_union_left S_inv hx_rv)
          · by_cases hx_inv : x ∈ S_inv
            · exact Or.inl (Finset.mem_union_right rv hx_inv)
            · exact Or.inr (inCacheAheadOf_after_retract hx_inv hx_ca)
        have hstep := ih (rv ∪ S_inv) seen (lruStep k ca (.retract S_inv)).1
          hv hsub hseen hwf.1 hwf.2 hinv'
        simpa [lruLoads, lruStep] using hstep
      | access c =>
        rcases hv with ⟨hc_not_rv, hv_rest⟩
        have hc_P : c ∈ PSet := hsub (Finset.mem_insert_self c _)
        have hsub_rest : accessedClauses es ⊆ PSet :=
          Finset.Subset.trans (Finset.subset_insert c _) hsub
        have hwf := lruStep_preserves_wf hk hca_nd hca_len (.access c)
        have hinv_next : ∀ x ∈ insert c seen,
            x ∈ rv ∨ InCacheAheadOf (PSet.erase x) x (lruStep k ca (.access c)).1 := by
          intro x hx
          rcases Finset.mem_insert.mp hx with rfl | hx_seen
          · exact Or.inr (inCacheAheadOf_after_access_self hk (PSet.erase x) x ca)
          · by_cases hxc : x = c
            · subst hxc
              exact Or.inr (inCacheAheadOf_after_access_self hk (PSet.erase x) x ca)
            · rcases hinv x hx_seen with hx_rv | hx_ca
              · exact Or.inl hx_rv
              · have hx_P : x ∈ PSet := hseen hx_seen
                have herase_le : (PSet.erase x).card + 1 ≤ k := by
                  rw [Finset.card_erase_add_one hx_P]
                  exact hP_card
                have hc_er : c ∈ PSet.erase x := Finset.mem_erase.mpr ⟨Ne.symm hxc, hc_P⟩
                exact Or.inr (inCacheAheadOf_after_access_other herase_le
                  (Finset.notMem_erase x PSet) hc_er hca_nd hx_ca)
        by_cases hc_seen : c ∈ seen
        · rcases hinv c hc_seen with hc_rv | hc_in
          · exact absurd hc_rv hc_not_rv
          · have hc_mem : c ∈ ca := inCacheAheadOf_mem hc_in
            have hhit : (lruStep k ca (.access c)).2 = 0 := by
              simp [lruStep, hc_mem]
            have hins_eq : insert c seen = seen := Finset.insert_eq_of_mem hc_seen
            rw [hins_eq] at hinv_next
            have hstep := ih rv seen (lruStep k ca (.access c)).1
              hv_rest hsub_rest hseen hwf.1 hwf.2 hinv_next
            simp only [lruLoads, hhit, Nat.zero_add]
            exact hstep
        · have hseen' : insert c seen ⊆ PSet := Finset.insert_subset_iff.mpr ⟨hc_P, hseen⟩
          have hstep := ih rv (insert c seen) (lruStep k ca (.access c)).1
            hv_rest hsub_rest hseen' hwf.1 hwf.2 hinv_next
          have hcard_ins : (insert c seen).card = seen.card + 1 :=
            Finset.card_insert_of_notMem hc_seen
          have hstep_le1 : (lruStep k ca (.access c)).2 ≤ 1 := by
            dsimp only [lruStep]
            split_ifs <;> omega
          simp only [lruLoads]
          omega
  have h0 := hgen seg rev ∅ cache hval Finset.Subset.rfl (Finset.empty_subset _) hnd hlen
    (fun _ hx ↦ by simp at hx)
  simpa using h0

lemma validClauseStream_append {Clause : Type*} [DecidableEq Clause]
    (es₁ es₂ : List (LedgerStreamEvent Clause)) :
    ∀ rev : Finset Clause,
      ValidClauseStream rev (es₁ ++ es₂) →
      ValidClauseStream rev es₁ ∧ ∃ rev', ValidClauseStream rev' es₂ := by
  induction es₁ with
  | nil =>
    intro rev h
    exact ⟨trivial, rev, h⟩
  | cons ev es₁ ih =>
    intro rev h
    cases ev with
    | access c =>
      rcases h with ⟨hc, hrest⟩
      rcases ih rev hrest with ⟨h1, h2⟩
      exact ⟨⟨hc, h1⟩, h2⟩
    | retract S_inv =>
      rcases ih (rev ∪ S_inv) h with ⟨h1, h2⟩
      exact ⟨h1, h2⟩

/-- Valid execution of an arbitrary (possibly clairvoyant / prefetching) offline policy `OPT` of
capacity `k_opt` on `es`, starting from resident cache `C`, ending at `C_end`, and incurring `loads`
external clause reloads. Retractions invalidate `S_inv` and never supply free unrequested loads. -/
inductive ValidOfflineExec {Clause : Type*} [DecidableEq Clause] (k_opt : ℕ) :
    Finset Clause → List (LedgerStreamEvent Clause) → Finset Clause → ℕ → Prop
  | nil {C : Finset Clause} (hcap : C.card ≤ k_opt) :
      ValidOfflineExec k_opt C [] C 0
  | access {C C' C_end : Finset Clause} {c : Clause} {es : List (LedgerStreamEvent Clause)}
      {d loads_rest : ℕ}
      (hcap : C'.card ≤ k_opt) (hserve : c ∈ C') (hload : (C' \ C).card ≤ d)
      (hrest : ValidOfflineExec k_opt C' es C_end loads_rest) :
      ValidOfflineExec k_opt C (.access c :: es) C_end (d + loads_rest)
  | retract {C C' C_end S_inv : Finset Clause} {es : List (LedgerStreamEvent Clause)}
      {d loads_rest : ℕ}
      (hcap : C'.card ≤ k_opt) (hdisj : Disjoint C' S_inv)
      (hload : (C' \ (C \ S_inv)).card ≤ d)
      (hrest : ValidOfflineExec k_opt C' es C_end loads_rest) :
      ValidOfflineExec k_opt C (.retract S_inv :: es) C_end (d + loads_rest)

lemma ValidOfflineExec.end_card_le {Clause : Type*} [DecidableEq Clause] {k_opt : ℕ}
    {C C_end : Finset Clause} {es : List (LedgerStreamEvent Clause)} {loads : ℕ}
    (hexec : ValidOfflineExec k_opt C es C_end loads) :
    C_end.card ≤ k_opt := by
  induction hexec with
  | nil hcap => exact hcap
  | access _ _ _ _ ih => exact ih
  | retract _ _ _ _ ih => exact ih

lemma ValidOfflineExec.split_append {Clause : Type*} [DecidableEq Clause] {k_opt : ℕ}
    (es₁ es₂ : List (LedgerStreamEvent Clause)) :
    ∀ {C C_end : Finset Clause} {loads : ℕ},
      C.card ≤ k_opt →
      ValidOfflineExec k_opt C (es₁ ++ es₂) C_end loads →
      ∃ C_mid loads₁ loads₂,
        ValidOfflineExec k_opt C es₁ C_mid loads₁ ∧
        ValidOfflineExec k_opt C_mid es₂ C_end loads₂ ∧
        loads = loads₁ + loads₂ := by
  induction es₁ with
  | nil =>
    intro C C_end loads hC hexec
    exact ⟨C, 0, loads, .nil hC, hexec, (Nat.zero_add loads).symm⟩
  | cons ev es₁ ih =>
    intro C C_end loads _ hexec
    cases ev with
    | access c =>
      cases hexec with
      | access hcap hserve hload hrest =>
        rcases ih hcap hrest with ⟨C_mid, l₁, l₂, he₁, he₂, rfl⟩
        exact ⟨C_mid, _ + l₁, l₂, .access hcap hserve hload he₁, he₂, by omega⟩
    | retract S_inv =>
      cases hexec with
      | retract hcap hdisj hload hrest =>
        rcases ih hcap hrest with ⟨C_mid, l₁, l₂, he₁, he₂, rfl⟩
        exact ⟨C_mid, _ + l₁, l₂, .retract hcap hdisj hload he₁, he₂, by omega⟩

lemma ValidOfflineExec.mem_end_after_trailing_access {Clause : Type*} [DecidableEq Clause]
    {k_opt : ℕ} {C C_end : Finset Clause} {seg : List (LedgerStreamEvent Clause)}
    {x : Clause} {loads : ℕ} (hC : C.card ≤ k_opt)
    (hexec : ValidOfflineExec k_opt C (seg ++ [.access x]) C_end loads) :
    x ∈ C_end ∧ C_end.card ≤ k_opt := by
  rcases ValidOfflineExec.split_append seg [.access x] hC hexec with ⟨C_mid, _, l₂, _, he₂, _⟩
  generalize hl : ([LedgerStreamEvent.access x]) = l at he₂
  cases he₂ with
  | nil => simp at hl
  | retract => simp at hl
  | access hcap hserve _ hnil =>
    simp only [List.cons.injEq, LedgerStreamEvent.access.injEq] at hl
    rcases hl with ⟨rfl, hnil_eq⟩
    subst hnil_eq
    cases hnil with
    | nil _ => exact ⟨hserve, hcap⟩

/-- Universal offline interval lower bound: on any event segment `es`, if every clause in `D` is
accessed at least once during `es`, any valid offline execution starting from cache `C` must perform
at least `(D \ C).card` external reloads. -/
theorem opt_interval_loads_lower_bound {Clause : Type*} [DecidableEq Clause] {k_opt : ℕ}
    {C C_end : Finset Clause} {es : List (LedgerStreamEvent Clause)} {loads : ℕ}
    (hexec : ValidOfflineExec k_opt C es C_end loads)
    {D : Finset Clause} (hD : D ⊆ accessedClauses es) :
    (D \ C).card ≤ loads := by
  induction hexec generalizing D with
  | nil _ =>
    simp only [accessedClauses_nil, Finset.subset_empty] at hD
    subst hD
    simp
  | @access C C' C_end c es d loads_rest _ hserve hload _ ih =>
    have hD_er : D.erase c ⊆ accessedClauses es := by
      intro z hz
      rcases Finset.mem_erase.mp hz with ⟨hzc, hzD⟩
      rcases Finset.mem_insert.mp (hD hzD) with rfl | hzes
      · exact absurd rfl hzc
      · exact hzes
    have hih := ih hD_er
    have hEq_sdiff : D \ C' = (D.erase c) \ C' := by
      ext z
      simp only [Finset.mem_sdiff, Finset.mem_erase]
      refine ⟨fun ⟨hzD, hzC'⟩ ↦ ⟨⟨fun hEq ↦ hzC' (hEq ▸ hserve), hzD⟩, hzC'⟩,
        fun ⟨⟨_, hzD⟩, hzC'⟩ ↦ ⟨hzD, hzC'⟩⟩
    have htri : D \ C ⊆ (D \ C') ∪ (C' \ C) := by
      intro z hz
      rcases Finset.mem_sdiff.mp hz with ⟨hzD, hzC⟩
      by_cases hzC' : z ∈ C'
      · exact Finset.mem_union_right _ (Finset.mem_sdiff.mpr ⟨hzC', hzC⟩)
      · exact Finset.mem_union_left _ (Finset.mem_sdiff.mpr ⟨hzD, hzC'⟩)
    have hcard_tri : (D \ C).card ≤ (D \ C').card + (C' \ C).card :=
      le_trans (Finset.card_le_card htri) (Finset.card_union_le _ _)
    rw [hEq_sdiff] at hcard_tri
    omega
  | @retract C C' C_end S_inv es d loads_rest _ _ hload _ ih =>
    simp only [accessedClauses_retract] at hD
    have hih := ih hD
    have hsub_load : C' \ C ⊆ C' \ (C \ S_inv) :=
      Finset.sdiff_subset_sdiff Finset.Subset.rfl Finset.sdiff_subset
    have hload' : (C' \ C).card ≤ d := le_trans (Finset.card_le_card hsub_load) hload
    have htri : D \ C ⊆ (D \ C') ∪ (C' \ C) := by
      intro z hz
      rcases Finset.mem_sdiff.mp hz with ⟨hzD, hzC⟩
      by_cases hzC' : z ∈ C'
      · exact Finset.mem_union_right _ (Finset.mem_sdiff.mpr ⟨hzC', hzC⟩)
      · exact Finset.mem_union_left _ (Finset.mem_sdiff.mpr ⟨hzD, hzC'⟩)
    have hcard_tri : (D \ C).card ≤ (D \ C').card + (C' \ C).card :=
      le_trans (Finset.card_le_card htri) (Finset.card_union_le _ _)
    omega

/-- Non-vacuity of `ValidOfflineExec`: running `k_opt`-slot retraction-releasing LRU from `[]`
produces a valid `ValidOfflineExec k_opt ∅ stream` trace for every `stream` and `1 ≤ k_opt`. -/
theorem lru_satisfies_validOfflineExec {Clause : Type*} [DecidableEq Clause]
    {k_opt : ℕ} (hk : 1 ≤ k_opt) (stream : List (LedgerStreamEvent Clause)) :
    ValidOfflineExec k_opt ∅ stream
      (lruRunCache k_opt [] stream).toFinset (lruLoads k_opt [] stream) := by
  have hgen : ∀ (es : List (LedgerStreamEvent Clause)) (ca : List Clause),
      ca.Nodup → ca.length ≤ k_opt →
      ValidOfflineExec k_opt ca.toFinset es
        (lruRunCache k_opt ca es).toFinset (lruLoads k_opt ca es) := by
    intro es
    induction es with
    | nil =>
      intro ca hnd hlen
      have hcard : ca.toFinset.card ≤ k_opt := by
        have hle := nodup_length_le_finset_card hnd (fun _ hy ↦ List.mem_toFinset.mpr hy)
        have hle2 : ca.toFinset.card ≤ ca.length := List.toFinset_card_le ca
        omega
      exact .nil hcard
    | cons ev es ih =>
      intro ca hnd hlen
      have hwf := lruStep_preserves_wf hk hnd hlen ev
      have hcard' : (lruStep k_opt ca ev).1.toFinset.card ≤ k_opt :=
        le_trans (List.toFinset_card_le _) hwf.2
      cases ev with
      | retract S_inv =>
        refine .retract hcard' ?_ ?_ (ih (lruStep k_opt ca (.retract S_inv)).1 hwf.1 hwf.2)
        · rw [Finset.disjoint_left]
          intro x hx
          have hx' := List.mem_toFinset.mp hx
          dsimp only [lruStep] at hx'
          have hdec := (List.mem_filter.mp hx').2
          simpa using hdec
        · have hsub : (lruStep k_opt ca (.retract S_inv)).1.toFinset \ (ca.toFinset \ S_inv) = ∅ := by
            ext x
            simp only [Finset.mem_sdiff, List.mem_toFinset, Finset.notMem_empty, iff_false]
            rintro ⟨hx_f, hnot⟩
            dsimp only [lruStep] at hx_f
            rcases List.mem_filter.mp hx_f with ⟨hx_ca, hdec⟩
            exact hnot ⟨hx_ca, of_decide_eq_true hdec⟩
          rw [hsub]
          simp [lruStep]
      | access c =>
        refine .access hcard' ?_ ?_ (ih (lruStep k_opt ca (.access c)).1 hwf.1 hwf.2)
        · apply List.mem_toFinset.mpr
          dsimp only [lruStep]
          split_ifs with hmem
          · simp
          · cases k_opt with
            | zero => omega
            | succ k' => simp
        · dsimp only [lruStep]
          split_ifs with hmem
          · have hsub : (c :: ca.filter (· ≠ c)).toFinset \ ca.toFinset = ∅ := by
              ext x
              simp only [Finset.mem_sdiff, List.toFinset_cons, Finset.mem_insert,
                List.mem_toFinset, Finset.notMem_empty, iff_false]
              rintro ⟨rfl | hx_f, hnot⟩
              · exact hnot hmem
              · exact hnot (List.mem_of_mem_filter hx_f)
            rw [hsub]
            simp
          · have hsub : ((c :: ca).take k_opt).toFinset \ ca.toFinset ⊆ {c} := by
              intro x hx
              rcases Finset.mem_sdiff.mp hx with ⟨hx_t, hx_not⟩
              have hx_mem := List.mem_of_mem_take (List.mem_toFinset.mp hx_t)
              rcases List.mem_cons.mp hx_mem with rfl | hx_ca
              · exact Finset.mem_singleton_self x
              · exact absurd (List.mem_toFinset.mpr hx_ca) hx_not
            exact le_trans (Finset.card_le_card hsub) (by simp)
  simpa using hgen stream [] List.nodup_nil (Nat.zero_le k_opt)

/-- Splits an event stream at its very first `.access` event, separating any leading `.retract`
prefix `ret₀`. -/
def splitFirstAccess {Clause : Type*} :
    List (LedgerStreamEvent Clause) →
      Option (List (LedgerStreamEvent Clause) × Clause × List (LedgerStreamEvent Clause))
  | [] => none
  | .access c :: es => some ([], c, es)
  | .retract S_inv :: es =>
    match splitFirstAccess es with
    | none => none
    | some (ret₀, c, rest) => some (.retract S_inv :: ret₀, c, rest)

lemma splitFirstAccess_none {Clause : Type*} [DecidableEq Clause] (k : ℕ)
    (es : List (LedgerStreamEvent Clause)) (hnone : splitFirstAccess es = none) :
    lruLoads k [] es = 0 := by
  induction es with
  | nil => rfl
  | cons ev es ih =>
    cases ev with
    | access c => simp [splitFirstAccess] at hnone
    | retract S_inv =>
      dsimp only [splitFirstAccess] at hnone
      cases hsub : splitFirstAccess es with
      | none =>
        simpa [lruLoads, lruStep] using ih hsub
      | some val =>
        rw [hsub] at hnone
        simp at hnone

lemma splitFirstAccess_some {Clause : Type*} [DecidableEq Clause]
    (es : List (LedgerStreamEvent Clause))
    {ret₀ : List (LedgerStreamEvent Clause)} {x₁ : Clause}
    {after₁ : List (LedgerStreamEvent Clause)}
    (hsome : splitFirstAccess es = some (ret₀, x₁, after₁)) :
    es = ret₀ ++ (.access x₁ :: after₁) ∧ accessedClauses ret₀ = ∅ := by
  induction es generalizing ret₀ with
  | nil => simp [splitFirstAccess] at hsome
  | cons ev es ih =>
    cases ev with
    | access c =>
      simp only [splitFirstAccess, Option.some.injEq, Prod.mk.injEq] at hsome
      rcases hsome with ⟨rfl, rfl, rfl⟩
      exact ⟨rfl, rfl⟩
    | retract S_inv =>
      dsimp only [splitFirstAccess] at hsome
      cases hsub : splitFirstAccess es with
      | none => rw [hsub] at hsome; simp at hsome
      | some val =>
        rcases val with ⟨r₀, c₀, rest₀⟩
        rw [hsub] at hsome
        simp only [Option.some.injEq, Prod.mk.injEq] at hsome
        rcases hsome with ⟨rfl, rfl, rfl⟩
        rcases ih hsub with ⟨heq, hacc⟩
        exact ⟨by simp [heq], by simp [hacc]⟩

/-- Greedy `k`-distinct phase builder after initial access `x_cur`: accumulates events into the
current phase `mid_rev` until an access `c` would push the phase's distinct clause count past `k`,
at which point `c` starts the next phase `(c, mid_next)`. -/
def buildTailSpine {Clause : Type*} [DecidableEq Clause] (k : ℕ)
    (x_cur : Clause) (mid_rev : List (LedgerStreamEvent Clause)) (curSet : Finset Clause) :
    List (LedgerStreamEvent Clause) →
      List (LedgerStreamEvent Clause) × List (Clause × List (LedgerStreamEvent Clause))
  | [] => (mid_rev.reverse, [])
  | .retract S_inv :: rest =>
      buildTailSpine k x_cur (.retract S_inv :: mid_rev) curSet rest
  | .access c :: rest =>
      if (insert c curSet).card ≤ k then
        buildTailSpine k x_cur (.access c :: mid_rev) (insert c curSet) rest
      else
        let nxt := buildTailSpine k c [] {c} rest
        (mid_rev.reverse, (c, nxt.1) :: nxt.2)

/-- Flattens phases `[(x₂, mid₂), ..., (x_P, mid_P)]` as `(.access x₂ :: mid₂) ++ ...`. -/
def flattenTailPhases {Clause : Type*} :
    List (Clause × List (LedgerStreamEvent Clause)) → List (LedgerStreamEvent Clause)
  | [] => []
  | (x, mid) :: tl => (.access x :: mid) ++ flattenTailPhases tl

/-- Shifted-interval view of `(mid_cur :: [(x₂, mid₂), ..., (x_P, mid_P)])` matching the `OPT`
intervals `(mid₁ ++ [.access x₂]) ++ ... ++ (mid_{P-1} ++ [.access x_P]) ++ mid_P`. -/
def flattenShiftedIntervals {Clause : Type*} (mid_cur : List (LedgerStreamEvent Clause)) :
    List (Clause × List (LedgerStreamEvent Clause)) → List (LedgerStreamEvent Clause)
  | [] => mid_cur
  | (x_nxt, mid_nxt) :: tl =>
      (mid_cur ++ [.access x_nxt]) ++ flattenShiftedIntervals mid_nxt tl

lemma flattenShiftedIntervals_eq {Clause : Type*} (mid_cur : List (LedgerStreamEvent Clause))
    (tl : List (Clause × List (LedgerStreamEvent Clause))) :
    flattenShiftedIntervals mid_cur tl = mid_cur ++ flattenTailPhases tl := by
  induction tl generalizing mid_cur with
  | nil => simp [flattenShiftedIntervals, flattenTailPhases]
  | cons hd tl ih =>
    rcases hd with ⟨x_nxt, mid_nxt⟩
    simp only [flattenShiftedIntervals, flattenTailPhases]
    rw [ih mid_nxt]
    simp [List.append_assoc]

/-- Structural invariant of `buildTailSpine`: every phase has `≤ k` distinct accessed clauses,
every full phase `1 .. P - 1` has `= k` distinct accessed clauses, and the next phase's starter
clause `x_{r+1}` is distinct from all `k` clauses of phase `r`. -/
def PhaseSpineProps {Clause : Type*} [DecidableEq Clause] (k : ℕ)
    (x_cur : Clause) (mid_cur : List (LedgerStreamEvent Clause)) :
    List (Clause × List (LedgerStreamEvent Clause)) → Prop
  | [] => (insert x_cur (accessedClauses mid_cur)).card ≤ k
  | (x_nxt, mid_nxt) :: tl =>
      (insert x_cur (accessedClauses mid_cur)).card = k ∧
        x_nxt ∉ insert x_cur (accessedClauses mid_cur) ∧
        PhaseSpineProps k x_nxt mid_nxt tl

lemma accessedClauses_reverse {Clause : Type*} [DecidableEq Clause]
    (es : List (LedgerStreamEvent Clause)) :
    accessedClauses es.reverse = accessedClauses es := by
  induction es with
  | nil => rfl
  | cons ev es ih =>
    cases ev with
    | access c =>
      simp [accessedClauses_append, ih, Finset.union_comm]
    | retract S_inv =>
      simp [accessedClauses_append, ih]

lemma buildTailSpine_spec {Clause : Type*} [DecidableEq Clause] {k : ℕ} (hk : 1 ≤ k)
    (es : List (LedgerStreamEvent Clause)) :
    ∀ (x_cur : Clause) (mid_rev : List (LedgerStreamEvent Clause)) (curSet : Finset Clause),
      curSet = insert x_cur (accessedClauses mid_rev) →
      curSet.card ≤ k →
      let res := buildTailSpine k x_cur mid_rev curSet es
      mid_rev.reverse ++ es = res.1 ++ flattenTailPhases res.2 ∧
        PhaseSpineProps k x_cur res.1 res.2 := by
  induction es with
  | nil =>
    intro x_cur mid_rev curSet hset hcard
    dsimp only [buildTailSpine, flattenTailPhases, PhaseSpineProps]
    rw [accessedClauses_reverse, ← hset]
    exact ⟨by simp, hcard⟩
  | cons ev rest ih =>
    intro x_cur mid_rev curSet hset hcard
    cases ev with
    | retract S_inv =>
      dsimp only [buildTailSpine]
      have hset' : curSet = insert x_cur (accessedClauses (.retract S_inv :: mid_rev)) := hset
      have hrec := ih x_cur (.retract S_inv :: mid_rev) curSet hset' hcard
      refine ⟨?_, hrec.2⟩
      have hrev : (.retract S_inv :: mid_rev).reverse ++ rest =
          mid_rev.reverse ++ (.retract S_inv :: rest) := by simp
      rw [← hrev]
      exact hrec.1
    | access c =>
      dsimp only [buildTailSpine]
      split_ifs with hle
      · have hset' : insert c curSet = insert x_cur (accessedClauses (.access c :: mid_rev)) := by
          rw [hset, accessedClauses_access, Finset.insert_comm]
        have hrec := ih x_cur (.access c :: mid_rev) (insert c curSet) hset' hle
        refine ⟨?_, hrec.2⟩
        have hrev : (.access c :: mid_rev).reverse ++ rest =
            mid_rev.reverse ++ (.access c :: rest) := by simp
        rw [← hrev]
        exact hrec.1
      · have hc_not : c ∉ curSet := by
          intro hmem
          rw [Finset.insert_eq_of_mem hmem] at hle
          exact hle hcard
        have hcur_eq_k : curSet.card = k := by
          have hins : (insert c curSet).card = curSet.card + 1 :=
            Finset.card_insert_of_notMem hc_not
          omega
        have h1_le : ({c} : Finset Clause).card ≤ k := by simpa using hk
        have hrec := ih c [] {c} (by simp) h1_le
        dsimp only at hrec
        simp only [List.reverse_nil, List.nil_append] at hrec
        refine ⟨?_, ?_⟩
        · dsimp only [flattenTailPhases]
          rw [List.cons_append]
          exact congrArg (fun l ↦ mid_rev.reverse ++ (.access c :: l)) hrec.1
        · dsimp only [PhaseSpineProps]
          rw [accessedClauses_reverse, ← hset]
          exact ⟨hcur_eq_k, hc_not, hrec.2⟩

lemma lruLoads_tailPhases_le {Clause : Type*} [DecidableEq Clause] {k : ℕ} (hk : 1 ≤ k)
    (tl : List (Clause × List (LedgerStreamEvent Clause))) :
    ∀ (x_prev : Clause) (mid_prev : List (LedgerStreamEvent Clause))
      (rev : Finset Clause) (cache : List Clause),
      PhaseSpineProps k x_prev mid_prev tl →
      ValidClauseStream rev (flattenTailPhases tl) →
      cache.Nodup → cache.length ≤ k →
      lruLoads k cache (flattenTailPhases tl) ≤ tl.length * k := by
  induction tl with
  | nil =>
    intro _ _ _ _ _ _ _ _
    simp [flattenTailPhases, lruLoads]
  | cons hd tl ih =>
    rcases hd with ⟨x_cur, mid_cur⟩
    intro x_prev mid_prev rev cache hprops hval hnd hlen
    rcases hprops with ⟨_, _, hprops_cur⟩
    dsimp only [flattenTailPhases] at hval ⊢
    rcases validClauseStream_append (.access x_cur :: mid_cur) (flattenTailPhases tl) rev hval with
      ⟨hval1, rev', hval2⟩
    have hcard1 : (accessedClauses (.access x_cur :: mid_cur)).card ≤ k := by
      cases tl with
      | nil => exact hprops_cur
      | cons _ _ => exact le_of_eq hprops_cur.1
    rw [lruLoads_append]
    have hl1 : lruLoads k cache (.access x_cur :: mid_cur) ≤ k :=
      le_trans (lruLoads_single_phase_le hk hval1 hcard1 hnd hlen) hcard1
    have hwf1 := lruRunCache_preserves_wf hk (.access x_cur :: mid_cur) hnd hlen
    have hl2 := ih x_cur mid_cur rev' (lruRunCache k cache (.access x_cur :: mid_cur))
      hprops_cur hval2 hwf1.1 hwf1.2
    simp only [List.length_cons, Nat.add_mul, Nat.one_mul]
    omega

lemma opt_loads_shifted_intervals_ge {Clause : Type*} [DecidableEq Clause]
    {k k_opt : ℕ} (hk_opt1 : 1 ≤ k_opt) (hle : k_opt ≤ k)
    (tl : List (Clause × List (LedgerStreamEvent Clause))) :
    ∀ (x_cur : Clause) (mid_cur : List (LedgerStreamEvent Clause))
      (C C_end : Finset Clause) (loads : ℕ),
      PhaseSpineProps k x_cur mid_cur tl →
      x_cur ∈ C → C.card ≤ k_opt →
      ValidOfflineExec k_opt C (flattenShiftedIntervals mid_cur tl) C_end loads →
      tl.length * (k - k_opt + 1) ≤ loads := by
  induction tl with
  | nil =>
    intro _ _ _ _ _ _ _ _ _
    simp
  | cons hd tl ih =>
    rcases hd with ⟨x_nxt, mid_nxt⟩
    intro x_cur mid_cur C C_end loads hprops hxC hC_card hexec
    rcases hprops with ⟨hcard_k, hxnxt_not, hprops_nxt⟩
    dsimp only [flattenShiftedIntervals] at hexec
    rcases ValidOfflineExec.split_append (mid_cur ++ [.access x_nxt])
        (flattenShiftedIntervals mid_nxt tl) hC_card hexec with
      ⟨C_mid, l₁, l₂, he₁, he₂, rfl⟩
    have hmid_end := ValidOfflineExec.mem_end_after_trailing_access hC_card he₁
    let D : Finset Clause := insert x_nxt ((accessedClauses mid_cur).erase x_cur)
    have hD_sub : D ⊆ accessedClauses (mid_cur ++ [.access x_nxt]) := by
      rw [accessedClauses_append]
      intro z hz
      rcases Finset.mem_insert.mp hz with rfl | hz_er
      · exact Finset.mem_union_right _ (by simp)
      · exact Finset.mem_union_left _ (Finset.mem_of_mem_erase hz_er)
    have hx_not_D : x_cur ∉ D := by
      intro hmem
      rcases Finset.mem_insert.mp hmem with hEq | hz_er
      · exact hxnxt_not (hEq ▸ Finset.mem_insert_self x_cur _)
      · exact (Finset.mem_erase.mp hz_er).1 rfl
    have hD_card : D.card = k := by
      have her_eq : (accessedClauses mid_cur).erase x_cur =
          (insert x_cur (accessedClauses mid_cur)).erase x_cur := by
        simp [Finset.erase_insert_eq_erase]
      have her_card : ((accessedClauses mid_cur).erase x_cur).card = k - 1 := by
        rw [her_eq]
        have hadd := Finset.card_erase_add_one
          (Finset.mem_insert_self x_cur (accessedClauses mid_cur))
        omega
      have hxnxt_not_er : x_nxt ∉ (accessedClauses mid_cur).erase x_cur := fun hmem ↦
        hxnxt_not (Finset.mem_insert_of_mem (Finset.mem_of_mem_erase hmem))
      rw [Finset.card_insert_of_notMem hxnxt_not_er, her_card]
      omega
    have hinter_sub : D ∩ C ⊆ C.erase x_cur := by
      intro z hz
      rcases Finset.mem_inter.mp hz with ⟨hzD, hzC⟩
      have hzx : z ≠ x_cur := fun hEq ↦ hx_not_D (hEq ▸ hzD)
      exact Finset.mem_erase.mpr ⟨hzx, hzC⟩
    have hinter_card : (D ∩ C).card ≤ k_opt - 1 := by
      have hle_er := Finset.card_le_card hinter_sub
      have hadd := Finset.card_erase_add_one hxC
      omega
    have hsdiff_card : k - k_opt + 1 ≤ (D \ C).card := by
      have hadd := Finset.card_sdiff_add_card_inter D C
      omega
    have hl₁ : k - k_opt + 1 ≤ l₁ :=
      le_trans hsdiff_card (opt_interval_loads_lower_bound he₁ hD_sub)
    have hl₂ := ih x_nxt mid_nxt C_mid C_end l₂ hprops_nxt hmid_end.1 hmid_end.2 he₂
    simp only [List.length_cons, Nat.add_mul, Nat.one_mul]
    omega

/-- **Theorem 2G(3c), Discrete Phase Bounds (Vol. III §C.7)**:
On any non-empty-access valid interleaved access/retraction stream (`1 ≤ k_opt ≤ k`), greedy
`k`-distinct phase partitioning produces `P ≥ 1` phases such that:
`lruLoads k [] stream ≤ P * k` and `1 + (P - 1) * (k - k_opt + 1) ≤ optLoads`. -/
theorem thm2G_3_retraction_lru_phase_bounds {Clause : Type*} [DecidableEq Clause]
    {k k_opt : ℕ} (hk_opt1 : 1 ≤ k_opt) (hle : k_opt ≤ k)
    {stream : List (LedgerStreamEvent Clause)} (hval : ValidClauseStream ∅ stream)
    (hne : (accessedClauses stream).Nonempty) :
    ∃ P : ℕ, 1 ≤ P ∧
      lruLoads k [] stream ≤ P * k ∧
      ∀ (C_end : Finset Clause) (optLoads : ℕ),
        ValidOfflineExec k_opt ∅ stream C_end optLoads →
        1 + (P - 1) * (k - k_opt + 1) ≤ optLoads := by
  have hk : 1 ≤ k := le_trans hk_opt1 hle
  cases hsplit : splitFirstAccess stream with
  | none =>
    exfalso
    have hall : accessedClauses stream = ∅ := by
      clear hval hne
      induction stream with
      | nil => rfl
      | cons ev es ih =>
        cases ev with
        | access c => simp [splitFirstAccess] at hsplit
        | retract S_inv =>
          dsimp only [splitFirstAccess] at hsplit
          cases hs : splitFirstAccess es with
          | none => simpa using ih hs
          | some _ => rw [hs] at hsplit; simp at hsplit
    rw [hall] at hne
    exact Finset.not_nonempty_empty hne
  | some triple =>
    rcases triple with ⟨ret₀, x₁, after₁⟩
    rcases splitFirstAccess_some stream hsplit with ⟨hstream_eq, hret_empty⟩
    let spine := buildTailSpine k x₁ [] {x₁} after₁
    have hspine := buildTailSpine_spec hk after₁ x₁ [] {x₁} (by simp) (by simpa using hk)
    dsimp only at hspine
    simp only [List.reverse_nil, List.nil_append] at hspine
    let mid₁ := spine.1
    let tl := spine.2
    have hdecomp1 : stream = (ret₀ ++ (.access x₁ :: mid₁)) ++ flattenTailPhases tl := by
      rw [hstream_eq]
      have hcons : .access x₁ :: after₁ = (.access x₁ :: mid₁) ++ flattenTailPhases tl := by
        rw [List.cons_append, ← hspine.1]
      rw [hcons, List.append_assoc]
    refine ⟨tl.length + 1, by omega, ?_, ?_⟩
    · rw [hdecomp1] at hval ⊢
      rcases validClauseStream_append (ret₀ ++ (.access x₁ :: mid₁))
          (flattenTailPhases tl) ∅ hval with ⟨hv1, rev', hv2⟩
      have hcard1 : (accessedClauses (ret₀ ++ (.access x₁ :: mid₁))).card ≤ k := by
        rw [accessedClauses_append, hret_empty, Finset.empty_union, accessedClauses_access]
        exact (show ∀ l, PhaseSpineProps k x₁ mid₁ l →
            (insert x₁ (accessedClauses mid₁)).card ≤ k from
          fun | [], h => h | _ :: _, h => le_of_eq h.1) tl hspine.2
      rw [lruLoads_append]
      have hl1 : lruLoads k [] (ret₀ ++ (.access x₁ :: mid₁)) ≤ k :=
        le_trans (lruLoads_single_phase_le hk hv1 hcard1 List.nodup_nil (Nat.zero_le k)) hcard1
      have hwf1 := lruRunCache_preserves_wf hk (ret₀ ++ (.access x₁ :: mid₁))
        List.nodup_nil (Nat.zero_le k)
      have hl2 := lruLoads_tailPhases_le hk tl x₁ mid₁ rev'
        (lruRunCache k [] (ret₀ ++ (.access x₁ :: mid₁))) hspine.2 hv2 hwf1.1 hwf1.2
      rw [Nat.add_mul, Nat.one_mul]
      omega
    · intro C_end optLoads hexec
      have hdecomp2 : stream = (ret₀ ++ [.access x₁]) ++ flattenShiftedIntervals mid₁ tl := by
        rw [flattenShiftedIntervals_eq, hdecomp1]
        simp [List.append_assoc]
      rw [hdecomp2] at hexec
      have h0_card : (∅ : Finset Clause).card ≤ k_opt := by simp
      rcases ValidOfflineExec.split_append (ret₀ ++ [.access x₁])
          (flattenShiftedIntervals mid₁ tl) h0_card hexec with
        ⟨C₁, l_first, l_rest, he_first, he_rest, rfl⟩
      have hC₁ := ValidOfflineExec.mem_end_after_trailing_access h0_card he_first
      have hx₁_sub : ({x₁} : Finset Clause) ⊆ accessedClauses (ret₀ ++ [.access x₁]) := by
        rw [accessedClauses_append, hret_empty]
        simp
      have hl_first : 1 ≤ l_first := by
        have hb := opt_interval_loads_lower_bound he_first hx₁_sub
        simpa using hb
      have hl_rest := opt_loads_shifted_intervals_ge hk_opt1 hle tl x₁ mid₁ C₁ C_end l_rest
        hspine.2 hC₁.1 hC₁.2 he_rest
      simp only [Nat.add_sub_cancel]
      omega

/-- **Theorem 2G(3c) (Arbitrary-Retraction Competitive LRU Clause-Reload Bound, Vol. I Eq. 4.1s &
Vol. III §C.7)**:
On *any* valid interleaved sequence of clause accesses and permanent versioned clause retractions
(starting from empty caches, `1 ≤ k_opt ≤ k`), retraction-releasing `k`-slot LRU satisfies
`Loads(LRU, k) ≤ (k / (k - k_opt + 1)) * Loads(OPT, k_opt) + k` relative to *every* capacity-`k_opt`
offline policy `OPT`. -/
theorem thm2G_3_competitive_lru_clause_reload_bound {Clause : Type*} [DecidableEq Clause]
    {k k_opt : ℕ} (hk_opt1 : 1 ≤ k_opt) (hle : k_opt ≤ k)
    {stream : List (LedgerStreamEvent Clause)} (hval : ValidClauseStream ∅ stream)
    {C_end : Finset Clause} {optLoads : ℕ}
    (hopt : ValidOfflineExec k_opt ∅ stream C_end optLoads) :
    (lruLoads k [] stream : ℝ) ≤
      ((k : ℝ) / ((k : ℝ) - (k_opt : ℝ) + 1)) * (optLoads : ℝ) + (k : ℝ) := by
  have hd_nat_pos : 1 ≤ k - k_opt + 1 := by omega
  have hd_eq : ((k - k_opt + 1 : ℕ) : ℝ) = (k : ℝ) - (k_opt : ℝ) + 1 := by
    rw [Nat.cast_add, Nat.cast_sub hle, Nat.cast_one]
  have hd_pos : (0 : ℝ) < (k : ℝ) - (k_opt : ℝ) + 1 := by
    rw [← hd_eq]
    exact_mod_cast (show 0 < k - k_opt + 1 by omega)
  by_cases hne : (accessedClauses stream).Nonempty
  · rcases thm2G_3_retraction_lru_phase_bounds hk_opt1 hle hval hne with
      ⟨P, hP1, hlru_le, hopt_ge⟩
    have hopt_low := hopt_ge C_end optLoads hopt
    have hmul_le : (P - 1) * (k - k_opt + 1) ≤ optLoads := by omega
    have hmul_r : ((P - 1 : ℕ) : ℝ) * ((k : ℝ) - (k_opt : ℝ) + 1) ≤ (optLoads : ℝ) := by
      rw [← hd_eq]
      exact_mod_cast hmul_le
    have hP_div : ((P - 1 : ℕ) : ℝ) ≤ (optLoads : ℝ) / ((k : ℝ) - (k_opt : ℝ) + 1) :=
      (le_div_iff₀ hd_pos).mpr hmul_r
    have hlru_r : (lruLoads k [] stream : ℝ) ≤ ((P - 1 : ℕ) : ℝ) * (k : ℝ) + (k : ℝ) := by
      have hc : (lruLoads k [] stream : ℝ) ≤ ((P * k : ℕ) : ℝ) := by exact_mod_cast hlru_le
      have hP_split : ((P * k : ℕ) : ℝ) = ((P - 1 : ℕ) : ℝ) * (k : ℝ) + (k : ℝ) := by
        have h1 : P * k = (P - 1) * k + k := by
          have hp : P = (P - 1) + 1 := by omega
          calc P * k = ((P - 1) + 1) * k := by rw [← hp]
            _ = (P - 1) * k + k := by rw [Nat.add_mul, Nat.one_mul]
        rw [h1, Nat.cast_add, Nat.cast_mul]
      linarith
    have hmul_k : ((P - 1 : ℕ) : ℝ) * (k : ℝ) ≤
        ((optLoads : ℝ) / ((k : ℝ) - (k_opt : ℝ) + 1)) * (k : ℝ) :=
      mul_le_mul_of_nonneg_right hP_div (Nat.cast_nonneg k)
    have hrew : ((optLoads : ℝ) / ((k : ℝ) - (k_opt : ℝ) + 1)) * (k : ℝ) =
        ((k : ℝ) / ((k : ℝ) - (k_opt : ℝ) + 1)) * (optLoads : ℝ) := by ring
    linarith
  · rw [Finset.not_nonempty_iff_eq_empty] at hne
    have hnone : splitFirstAccess stream = none := by
      cases hs : splitFirstAccess stream with
      | none => rfl
      | some triple =>
        rcases triple with ⟨ret₀, x₁, after₁⟩
        rcases splitFirstAccess_some stream hs with ⟨heq, _⟩
        rw [heq, accessedClauses_append] at hne
        have : x₁ ∈ accessedClauses ret₀ ∪ accessedClauses (.access x₁ :: after₁) :=
          Finset.mem_union_right _ (Finset.mem_insert_self x₁ _)
        rw [hne] at this
        simp at this
    rw [splitFirstAccess_none k stream hnone]
    simp only [Nat.cast_zero]
    have hnn1 : (0 : ℝ) ≤ ((k : ℝ) / ((k : ℝ) - (k_opt : ℝ) + 1)) * (optLoads : ℝ) :=
      mul_nonneg (div_nonneg (Nat.cast_nonneg k) hd_pos.le) (Nat.cast_nonneg optLoads)
    have hnn2 : (0 : ℝ) ≤ (k : ℝ) := Nat.cast_nonneg k
    linarith

/-- `2`-competitiveness corollary at double-minus-one headroom `k = 2 * k_opt - 1` (`1 ≤ k_opt`,
Vol. I Eq. 4.1s): `Loads(LRU, 2 k_opt - 1) ≤ 2 * Loads(OPT, k_opt) + (2 k_opt - 1)`. -/
theorem thm2G_3_two_competitive_at_double_headroom {Clause : Type*} [DecidableEq Clause]
    {k_opt : ℕ} (hk_opt1 : 1 ≤ k_opt)
    {stream : List (LedgerStreamEvent Clause)} (hval : ValidClauseStream ∅ stream)
    {C_end : Finset Clause} {optLoads : ℕ}
    (hopt : ValidOfflineExec k_opt ∅ stream C_end optLoads) :
    let k := 2 * k_opt - 1
    (lruLoads k [] stream : ℝ) ≤ 2 * (optLoads : ℝ) + (k : ℝ) := by
  intro k
  have hle : k_opt ≤ k := by omega
  have hmain := thm2G_3_competitive_lru_clause_reload_bound hk_opt1 hle hval hopt
  have hk_r : (k : ℝ) = 2 * (k_opt : ℝ) - 1 := by
    have h2 : 1 ≤ 2 * k_opt := by omega
    dsimp only [k]
    rw [Nat.cast_sub h2, Nat.cast_mul]
    norm_num
  have hden : (k : ℝ) - (k_opt : ℝ) + 1 = (k_opt : ℝ) := by linarith
  have hkopt_pos : (0 : ℝ) < (k_opt : ℝ) := by exact_mod_cast hk_opt1
  have hratio : (k : ℝ) / ((k : ℝ) - (k_opt : ℝ) + 1) ≤ 2 := by
    rw [hden, div_le_iff₀ hkopt_pos]
    linarith
  have hprod : ((k : ℝ) / ((k : ℝ) - (k_opt : ℝ) + 1)) * (optLoads : ℝ) ≤ 2 * (optLoads : ℝ) :=
    mul_le_mul_of_nonneg_right hratio (Nat.cast_nonneg optLoads)
  linarith

/-! ### 2G(3d): Piecewise-Monotone Support Cache Recovery Bound `(R_ret + 1) * RStar τ ε` -/

/-- **Theorem 2G(3d) (Piecewise-Monotone Support Cache Recovery Bound, Vol. I §3.4 &
Vol. III §C.7)**:
Across `s ≤ R_ret + 1` monotone lifecycle segments created by at most `R_ret` monotonicity-breaking
or cache-invalidating source retractions, total lazy exact support recoveries under `C_τ`
(`0 < τ ≤ 1`, `ε > 0`) satisfy `∑_{i < s} R_i ≤ (R_ret + 1) * RStar τ ε`. -/
theorem thm2G_3_piecewise_monotone_support_recovery_bound {U : Type*} [DecidableEq U]
    {w : U → ℝ} (hw : ∀ u, 0 ≤ w u) {τ ε : ℝ} (hτ0 : 0 < τ) (hτ1 : τ ≤ 1) (hε : 0 < ε)
    {s R_ret : ℕ} (hseg : s ≤ R_ret + 1)
    {ℱ : Fin s → Finset (Finset U)} {T R : Fin s → ℕ}
    {V : Fin s → ℕ → Finset U}
    (hV_mono : ∀ i : Fin s, ∀ s₁ s₂, s₁ ≤ s₂ → s₂ ≤ T i → V i s₁ ⊆ V i s₂)
    {t : Fin s → ℕ → ℕ} {A_rec : Fin s → ℕ → Finset U}
    (hseq : ∀ i : Fin s,
      IsLazyExactRecoverySeq w τ ε (ℱ i) (T i) (V i) (R i) (t i) (A_rec i)) :
    ∑ i : Fin s, R i ≤ (R_ret + 1) * RStar τ ε := by
  have hper_seg : ∀ i : Fin s, R i ≤ RStar τ ε := fun i ↦
    thm4C_2_unconditional_upper_bound hw hτ0 hτ1 hε (hV_mono i) (hseq i)
  calc ∑ i : Fin s, R i
      ≤ ∑ _i : Fin s, RStar τ ε := Finset.sum_le_sum fun i _ ↦ hper_seg i
    _ = s * RStar τ ε := by simp
    _ ≤ (R_ret + 1) * RStar τ ε := Nat.mul_le_mul_right (RStar τ ε) hseg

end Theorem2G3

end AlayaFormal.OnlineState.SimulationCoverAndRecovery
