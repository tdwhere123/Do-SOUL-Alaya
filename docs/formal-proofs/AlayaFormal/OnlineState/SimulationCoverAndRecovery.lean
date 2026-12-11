module

public import AlayaFormal.SharedCost.DynamicSupportCache
public import Mathlib.Analysis.SpecialFunctions.ExpDeriv
public import Mathlib.Data.Fintype.Pi
public import Mathlib.Data.Fintype.Powerset
public import Mathlib.Data.Fintype.Sigma
public import Mathlib.Data.Fintype.Card
public import Mathlib.Data.Finset.Card
public import Mathlib.Data.Finset.Lattice.Fold
public import Mathlib.Data.Nat.Log
public import Mathlib.Order.Interval.Finset.Nat
public import Mathlib.Tactic.Linarith
public import Mathlib.Tactic.FieldSimp
public import Mathlib.Tactic.Ring
public import Mathlib.Tactic.Positivity
public import Mathlib.Tactic.FunProp

@[expose] public section

/-!
# Dynamic Task-Sufficient Overlapping Simulation Covers and Anti-Oscillation Competitive Recovery

Formalizes Volume I §3.4 (**Theorem 2F(1)–(3)** and **Theorem 2G(1)–(3)**, Eqs. 4.1n–4.1s),
Volume III Part I §C.7 complete proofs, and Volume IV Counterexamples **C63, C64, C65(a),
C66(a)–(b), C67, C70(a)–(c), C71(a)**:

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
  probability-simplex randomized terminal LP epigraph equivalence (`IsSimplexDist`, rejecting
  `lam ≡ 0`) and exact attainment of optimal simplex weights on nonempty finite `A, V`,
  suboptimal-value mergeability (C64(a)), non-transitivity (`{a}, {a,b}, {b}`) and non-Helly
  property (`{a,b}, {b,c}, {a,c}`) of binary action compatibility (C64(b)), and exact equivalence
  between `k`-message zero-error one-shot codes and `k`-action winning-set covers (`k*`, Eq. 4.1o,
  plus pre-query response-family cover).
- **Theorem 2F(3) & Counterexamples C65(a), C70(a)–(c) (Eq. 4.1p)**:
  Given-controller reachable-domain relational simulation `↔` over partial transitions
  `τ : E → S → Option S` (Eq. 4.1p) and existential-decoder corollary, Counterexamples C70(a)–(c)
  (wrong given decoder, unreachable state outside `S_reach`, and parity toggle unfolded word-tree
  `∑_{j=0}^H |Σ|^j` vs `K = 1` impossibility), `{0, 2}^d` corner lower bound `K_cov ≥ 2^d` and
  exact minimum equality `K_cov = 2^d` vs `K_part = 3^d` on `{0, 1, 2}^d`, `K_cov ≤ K_part ≤ K_resp`
  with `K_part = 1 < 2^d = K_resp` suboptimal-loss separation family, and fixed-width register
  bit-width identity `Nat.clog 2 (2^d) = d` vs `Nat.clog 2 (3^d) = ⌈d log₂ 3⌉₊`.
- **Theorem 2G(1)–(3) & Counterexamples C66(a)–(b), C67, C71(a) (Eqs. 4.1q–4.1s)**:
  - **2G(1)**: Boolean existence sufficiency vs non-idempotent cost jump `1 → 100`, explicit
    Bayesian same-count (`c = 2`) independent-vs-duplicate provenance posterior-odds separation
    (`4` vs `2`, C66(a)), existential separator projection law, and shared-cost sealing inclusion
    equivalence `(∀ U ⊆ J, c(T \ U) ≤ c(S \ U)) ↔ T ⊆ S` under `w > 0` (Eq. 4.1q + C66(b)).
  - **2G(2)**: Unforgetting CEGAR termination in `≤ (A₀ \ Ω).card` steps, `3`-world `2`-source
    unpinned 1-clause recompression infinite oscillation `A_{2k+1} = D₁, A_{2k+2} = D₂` (`R = ∞`,
    C67), and explicit Dual-Zone Pinned CEGAR transition machine proving no-resurrection, valid
    three-outcome termination, `N_exclude ≤ min((A₀ \ Ω).card, M_pin)`, and
    `N_verify ≤ min((A₀ \ Ω).card, M_pin) + 1` with tight `+ 1` witness `A₀ = Ω = {w}, Q = ∅`.
  - **2G(3)**: Contract-revision transfer criterion and failure witness, capacity-respecting
    dual-watermark transition machine enforcing occupancy `≤ M_max` and deriving Eq. (4.1r),
    cumulative-revocation strict offline cache semantics `ValidStrictOfflineExec`, Counterexample
    C71(a) (`7 > 6` without `+ E`), extended competitive LRU reload bound with `+ E` extra live
    deletions `(onLoads : ℚ) ≤ (k / (k - k_opt + 1)) * optLoads + k + E` (Eq. 4.1s) and `E = 0`
    physical-isolation corollary, and structured fixed-`(ℱ, c)` + monotone-`V_t` segmented support
    recovery bound alongside `DynamicSupportCache` projective-drift bridge.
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

/-- Probability-simplex constraint `λ ∈ Δ_A` over a finite action set `A`:
nonnegative weights summing to `1` (Vol. I §3.4 Theorem 2F(2)). -/
def IsSimplexDist {Act : Type*} (A : Finset Act) (lam : Act → ℝ) : Prop :=
  (∀ a ∈ A, 0 ≤ lam a) ∧ ∑ a ∈ A, lam a = 1

/-- `IsSimplexDist` strictly rejects the degenerate all-zero weight vector `lam ≡ 0`. -/
theorem not_isSimplexDist_zero {Act : Type*} (A : Finset Act) :
    ¬ IsSimplexDist A (fun _ ↦ 0) := by
  rintro ⟨_, hsum⟩
  simp at hsum

/-- Point-mass (Dirac) simplex distribution putting weight `1` on action `a₀`. -/
def diracSimplexDist {Act : Type*} [DecidableEq Act] (a₀ : Act) (a : Act) : ℝ :=
  if a = a₀ then 1 else 0

theorem isSimplexDist_dirac {Act : Type*} [DecidableEq Act]
    {A : Finset Act} {a₀ : Act} (ha₀ : a₀ ∈ A) :
    IsSimplexDist A (diracSimplexDist a₀) := by
  refine ⟨fun a _ ↦ by dsimp [diracSimplexDist]; split_ifs <;> norm_num, ?_⟩
  simp [diracSimplexDist, ha₀]

theorem exists_isSimplexDist_iff_nonempty {Act : Type*} (A : Finset Act) :
    (∃ lam, IsSimplexDist A lam) ↔ A.Nonempty := by
  constructor
  · rintro ⟨lam, _, hsum⟩
    by_contra hemp
    rw [Finset.not_nonempty_iff_eq_empty] at hemp
    subst hemp
    simp at hsum
  · rintro ⟨a₀, ha₀⟩
    classical
    exact ⟨diracSimplexDist a₀, isSimplexDist_dirac ha₀⟩

/-- **Theorem 2F(2a-Simplex) (Simplex-Constrained Randomized Stopping LP Epigraph & Zero-Rejection,
Vol. I §3.4 & Vol. III §C.7)**:
1. A randomized action policy `λ ∈ Δ_A` achieves worst-case expected regret `≤ ρ` across `V` iff
   `λ` satisfies the finite LP system `∀ a ∈ A, 0 ≤ λ_a`, `∑_{a ∈ A} λ_a = 1`, and
   `∀ θ ∈ V, ∑_{a ∈ A} λ_a r_θ(a) ≤ ρ`;
2. Every simplex distribution preserves uniform lower bounds `c ≤ r_{θ₀}(a)` across `a ∈ A`
   (preventing the unconstrained `λ ≡ 0` collapse to `0` when `r ≡ 1`). -/
theorem thm2F_2_simplex_randomized_lp_epigraph_iff {Θ Act : Type*}
    (V : Finset Θ) (hV : V.Nonempty) (A : Finset Act)
    (r : Θ → Act → ℝ) (ρ : ℝ) :
    ((∀ lam : Act → ℝ,
        (IsSimplexDist A lam ∧ (V.sup' hV fun θ ↦ ∑ a ∈ A, lam a * r θ a) ≤ ρ) ↔
          ((∀ a ∈ A, 0 ≤ lam a) ∧ (∑ a ∈ A, lam a = 1) ∧
            ∀ θ ∈ V, (∑ a ∈ A, lam a * r θ a) ≤ ρ)) ∧
      ((∃ lam : Act → ℝ,
          IsSimplexDist A lam ∧ (V.sup' hV fun θ ↦ ∑ a ∈ A, lam a * r θ a) ≤ ρ) ↔
        (∃ lam : Act → ℝ,
          (∀ a ∈ A, 0 ≤ lam a) ∧ (∑ a ∈ A, lam a = 1) ∧
            ∀ θ ∈ V, (∑ a ∈ A, lam a * r θ a) ≤ ρ)) ∧
      (∀ {θ₀ : Θ} {c : ℝ} {lam : Act → ℝ},
        θ₀ ∈ V → (∀ a ∈ A, c ≤ r θ₀ a) → IsSimplexDist A lam →
        c ≤ (V.sup' hV fun θ ↦ ∑ a ∈ A, lam a * r θ a))) := by
  refine ⟨fun lam ↦ ?_, ?_, ?_⟩
  · unfold IsSimplexDist
    rw [thm2F_2_randomized_terminal_lp_iff V hV A r lam ρ, and_assoc]
  · constructor
    · rintro ⟨lam, ⟨hnn, hsum⟩, hsup⟩
      exact ⟨lam, hnn, hsum, (thm2F_2_randomized_terminal_lp_iff V hV A r lam ρ).mp hsup⟩
    · rintro ⟨lam, hnn, hsum, hall⟩
      exact ⟨lam, ⟨hnn, hsum⟩, (thm2F_2_randomized_terminal_lp_iff V hV A r lam ρ).mpr hall⟩
  · intro θ₀ c lam hθ₀ hlow ⟨hnn, hsum⟩
    have hc_eq : c = ∑ a ∈ A, lam a * c := by
      rw [← Finset.sum_mul, hsum, one_mul]
    have hle_θ₀ : c ≤ ∑ a ∈ A, lam a * r θ₀ a := by
      rw [hc_eq]
      exact Finset.sum_le_sum fun a ha ↦ mul_le_mul_of_nonneg_left (hlow a ha) (hnn a ha)
    exact le_trans hle_θ₀ (Finset.le_sup' (fun θ ↦ ∑ a ∈ A, lam a * r θ a) hθ₀)

lemma continuous_finset_sup' {Θ X : Type*} [TopologicalSpace X]
    (V : Finset Θ) (hV : V.Nonempty) (F : Θ → X → ℝ)
    (hcont : ∀ θ ∈ V, Continuous (F θ)) :
    Continuous (fun x ↦ V.sup' hV fun θ ↦ F θ x) := by
  classical
  induction V using Finset.induction_on with
  | empty => exact absurd hV Finset.not_nonempty_empty
  | @insert θ₀ S _ ih =>
    by_cases hS : S.Nonempty
    · simp_rw [Finset.sup'_insert hS]
      exact (hcont θ₀ (Finset.mem_insert_self θ₀ S)).sup
        (ih hS fun θ hθ ↦ hcont θ (Finset.mem_insert_of_mem hθ))
    · rw [Finset.not_nonempty_iff_eq_empty] at hS
      subst hS
      change Continuous (F θ₀)
      exact hcont θ₀ (Finset.mem_singleton_self θ₀)

/-- **Theorem 2F(2a-Attainment) (Existence and Attainment of Optimal Simplex Stopping Weights &
Finite LP Value Equivalence, Vol. I §3.4 & Vol. III §C.7)**:
On any nonempty finite candidate set `V` and nonempty finite action set `A`, there exists an optimal
simplex distribution `lam_star ∈ Δ_A` minimizing `max_{θ ∈ V} ∑_{a ∈ A} λ_a r_θ(a)` over `Δ_A`,
bounded above by deterministic `minimaxStopRegret V hV A hA r`, and characterizing the exact
optimal value of the finite LP across all thresholds `ρ : ℝ`. -/
theorem thm2F_2_simplex_optimal_weights_attainment {Θ Act : Type*}
    (V : Finset Θ) (hV : V.Nonempty) (A : Finset Act) (hA : A.Nonempty)
    (r : Θ → Act → ℝ) :
    ∃ lam_star : Act → ℝ,
      IsSimplexDist A lam_star ∧
      (∀ lam : Act → ℝ, IsSimplexDist A lam →
        (V.sup' hV fun θ ↦ ∑ a ∈ A, lam_star a * r θ a) ≤
          (V.sup' hV fun θ ↦ ∑ a ∈ A, lam a * r θ a)) ∧
      (V.sup' hV fun θ ↦ ∑ a ∈ A, lam_star a * r θ a) ≤ minimaxStopRegret V hV A hA r ∧
      (∀ ρ : ℝ,
        (V.sup' hV fun θ ↦ ∑ a ∈ A, lam_star a * r θ a) ≤ ρ ↔
          ∃ lam : Act → ℝ,
            (∀ a ∈ A, 0 ≤ lam a) ∧ (∑ a ∈ A, lam a = 1) ∧
              ∀ θ ∈ V, (∑ a ∈ A, lam a * r θ a) ≤ ρ) := by
  classical
  have huniv_att : (Finset.univ : Finset ↥A) = A.attach := by
    ext x; simp
  let Box : Set (↥A → ℝ) := Set.pi Set.univ (fun _ ↦ Set.Icc (0 : ℝ) 1)
  let Hyp : Set (↥A → ℝ) := {u : ↥A → ℝ | ∑ a : ↥A, u a = 1}
  let Δ : Set (↥A → ℝ) := Box ∩ Hyp
  have hBox_comp : IsCompact Box := isCompact_univ_pi fun _ ↦ isCompact_Icc
  have hHyp_closed : IsClosed Hyp :=
    isClosed_eq (by fun_prop : Continuous (fun u : ↥A → ℝ ↦ ∑ a : ↥A, u a)) continuous_const
  have hΔ_comp : IsCompact Δ := hBox_comp.inter_right hHyp_closed
  rcases hA with ⟨a₀, ha₀⟩
  let x₀ : ↥A := ⟨a₀, ha₀⟩
  let u₀ : ↥A → ℝ := fun x ↦ if x = x₀ then 1 else 0
  have hu₀_mem : u₀ ∈ Δ := by
    refine ⟨fun x _ ↦ ?_, ?_⟩
    · dsimp [u₀]; split_ifs <;> norm_num
    · change (∑ x : ↥A, if x = x₀ then (1 : ℝ) else 0) = 1
      simp
  let obj : (↥A → ℝ) → ℝ := fun u ↦ V.sup' hV fun θ ↦ ∑ x : ↥A, u x * r θ x.1
  have hobj_cont : Continuous obj :=
    continuous_finset_sup' V hV (fun θ (u : ↥A → ℝ) ↦ ∑ x : ↥A, u x * r θ x.1)
      (fun _ _ ↦ by fun_prop)
  rcases hΔ_comp.exists_isMinOn ⟨u₀, hu₀_mem⟩ hobj_cont.continuousOn with
    ⟨u_star, hu_star_mem, hu_star_min⟩
  let lam_star : Act → ℝ := fun a ↦ if ha : a ∈ A then u_star ⟨a, ha⟩ else 0
  have hsum_star_eq : ∀ f : Act → ℝ,
      (∑ x : ↥A, u_star x * f x.1) = ∑ a ∈ A, lam_star a * f a := by
    intro f
    rw [huniv_att, ← Finset.sum_attach A (fun a ↦ lam_star a * f a)]
    refine Finset.sum_congr rfl fun x _ ↦ ?_
    simp [lam_star, x.2]
  have hlam_star_simp : IsSimplexDist A lam_star := by
    refine ⟨fun a ha ↦ ?_, ?_⟩
    · dsimp [lam_star]
      rw [dite_eq_left ha]
      exact (hu_star_mem.1 ⟨a, ha⟩ trivial).1
    · have h1 := hsum_star_eq (fun _ ↦ 1)
      simp only [mul_one] at h1
      rw [← h1]
      exact hu_star_mem.2
  have hobj_star : obj u_star = V.sup' hV fun θ ↦ ∑ a ∈ A, lam_star a * r θ a := by
    exact congrArg (fun g : Θ → ℝ ↦ V.sup' hV g) (funext fun θ ↦ hsum_star_eq (r θ))
  have hmin_all : ∀ lam : Act → ℝ, IsSimplexDist A lam →
      (V.sup' hV fun θ ↦ ∑ a ∈ A, lam_star a * r θ a) ≤
        (V.sup' hV fun θ ↦ ∑ a ∈ A, lam a * r θ a) := by
    intro lam ⟨hnn, hsum⟩
    let u : ↥A → ℝ := fun x ↦ lam x.1
    have hu_sum : (∑ x : ↥A, u x) = ∑ a ∈ A, lam a := by
      rw [huniv_att, Finset.sum_attach A lam]
    have hu_mem : u ∈ Δ := by
      refine ⟨fun x _ ↦ ⟨hnn x.1 x.2, ?_⟩, hu_sum.trans hsum⟩
      calc lam x.1
          ≤ ∑ a ∈ A, lam a := Finset.single_le_sum (fun a ha ↦ hnn a ha) x.2
        _ = 1 := hsum
    have hle := isMinOn_iff.mp hu_star_min u hu_mem
    have hobj_u : obj u = V.sup' hV fun θ ↦ ∑ a ∈ A, lam a * r θ a := by
      have hpt : ∀ θ : Θ, (∑ x : ↥A, lam x.1 * r θ x.1) = ∑ a ∈ A, lam a * r θ a := fun θ ↦ by
        rw [huniv_att, Finset.sum_attach A (fun a ↦ lam a * r θ a)]
      exact congrArg (fun g : Θ → ℝ ↦ V.sup' hV g) (funext hpt)
    rwa [hobj_star, hobj_u] at hle
  refine ⟨lam_star, hlam_star_simp, hmin_all, ?_, ?_⟩
  · unfold minimaxStopRegret
    rcases exists_mem_eq_finset_inf' A ⟨a₀, ha₀⟩ (fun a ↦ V.sup' hV fun θ ↦ r θ a) with
      ⟨a_best, ha_best, hbest_eq⟩
    rw [hbest_eq]
    have hdir := hmin_all (diracSimplexDist a_best) (isSimplexDist_dirac ha_best)
    have hdir_val :
        (V.sup' hV fun θ ↦ ∑ a ∈ A, diracSimplexDist a_best a * r θ a) =
          V.sup' hV fun θ ↦ r θ a_best := by
      have hpt : ∀ θ : Θ, (∑ a ∈ A, diracSimplexDist a_best a * r θ a) = r θ a_best := fun θ ↦ by
        simp [diracSimplexDist, ha_best]
      simp_rw [hpt]
    rwa [hdir_val] at hdir
  · intro ρ
    rw [← (thm2F_2_simplex_randomized_lp_epigraph_iff V hV A r ρ).2.1]
    constructor
    · intro hle
      exact ⟨lam_star, hlam_star_simp, hle⟩
    · rintro ⟨lam, hsimp, hle⟩
      exact le_trans (hmin_all lam hsimp) hle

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

/-! ### Given-Controller Reachable-Domain Relational Simulation (Eq. 4.1p) & Counterexamples C70(a)–(c) -/

/-- Multi-step concrete evolution along an update word `w : List E` under partial transitions
`τ : E → S → Option S`. Returns `some s'` iff every step in `w` is legal (`τ e s ≠ none`). -/
def runPartialUpdates {S E : Type*} (τ : E → S → Option S) : S → List E → Option S
  | s, [] => some s
  | s, e :: w =>
    match τ e s with
    | none => none
    | some s' => runPartialUpdates τ s' w

@[simp]
lemma runPartialUpdates_nil {S E : Type*} (τ : E → S → Option S) (s : S) :
    runPartialUpdates τ s [] = some s := rfl

lemma runPartialUpdates_append {S E : Type*} (τ : E → S → Option S)
    (s : S) (w₁ w₂ : List E) :
    runPartialUpdates τ s (w₁ ++ w₂) =
      match runPartialUpdates τ s w₁ with
      | none => none
      | some s₁ => runPartialUpdates τ s₁ w₂ := by
  induction w₁ generalizing s with
  | nil => rfl
  | cons e w₁ ih =>
    dsimp only [List.cons_append, runPartialUpdates]
    cases τ e s with
    | none => rfl
    | some s' => exact ih s'

/-- Reachable concrete state domain `S_reach ⊆ S` from initial states `S₀` under legal finite update
sequences of `τ : E → S → Option S` (Vol. I §3.4 Theorem 2F(3), Eq. 4.1p). -/
def reachableDomain {S E : Type*} (S₀ : Set S) (τ : E → S → Option S) : Set S :=
  {s : S | ∃ s₀ ∈ S₀, ∃ w : List E, runPartialUpdates τ s₀ w = some s}

lemma mem_reachableDomain_of_init {S E : Type*} {S₀ : Set S} {τ : E → S → Option S}
    {s₀ : S} (hs₀ : s₀ ∈ S₀) :
    s₀ ∈ reachableDomain S₀ τ :=
  ⟨s₀, hs₀, [], rfl⟩

lemma reachableDomain_step_closed {S E : Type*} {S₀ : Set S} {τ : E → S → Option S}
    {s s' : S} {e : E} (hs : s ∈ reachableDomain S₀ τ) (hstep : τ e s = some s') :
    s' ∈ reachableDomain S₀ τ := by
  rcases hs with ⟨s₀, hs₀, w, hw⟩
  refine ⟨s₀, hs₀, w ++ [e], ?_⟩
  rw [runPartialUpdates_append, hw]
  dsimp only [runPartialUpdates]
  rw [hstep]

/-- Given deterministic `K`-state no-reread partial online controller
`𝒞 = (K, m₀ : S → Fin K, δ : Fin K → E → Option (Fin K), d : Fin K → Q → Act)`
(Vol. I §3.4 Eq. 4.1p). -/
structure PartialOnlineController (S E Q Act : Type*) (K : ℕ) where
  m₀ : S → Fin K
  δ  : Fin K → E → Option (Fin K)
  d  : Fin K → Q → Act

/-- Multi-step partial controller transition `δ*(m, w)`. -/
def runPartialController {E : Type*} {K : ℕ} (δ : Fin K → E → Option (Fin K)) :
    Fin K → List E → Option (Fin K)
  | m, [] => some m
  | m, e :: w =>
    match δ m e with
    | none => none
    | some m' => runPartialController δ m' w

@[simp]
lemma runPartialController_nil {E : Type*} {K : ℕ} (δ : Fin K → E → Option (Fin K)) (m : Fin K) :
    runPartialController δ m [] = some m := rfl

lemma runPartialController_append {E : Type*} {K : ℕ} (δ : Fin K → E → Option (Fin K))
    (m : Fin K) (w₁ w₂ : List E) :
    runPartialController δ m (w₁ ++ w₂) =
      match runPartialController δ m w₁ with
      | none => none
      | some m₁ => runPartialController δ m₁ w₂ := by
  induction w₁ generalizing m with
  | nil => rfl
  | cons e w₁ ih =>
    dsimp only [List.cons_append, runPartialController]
    cases δ m e with
    | none => rfl
    | some m' => exact ih m'

/-- Operational validity of a given partial controller `𝒞`: along every legal finite update sequence
`w` from `s₀ ∈ S₀` reaching concrete state `s`, `𝒞` transitions without undefinedness to some
summary code `m` whose decoded action `𝒞.d m q` lies in `C_q q s` for every query `q : Q`. -/
def IsValidPartialController {S E Q Act : Type*} {K : ℕ}
    (S₀ : Set S) (τ : E → S → Option S) (C_q : Q → S → Set Act)
    (𝒞 : PartialOnlineController S E Q Act K) : Prop :=
  ∀ s₀ ∈ S₀, ∀ (w : List E) (s : S),
    runPartialUpdates τ s₀ w = some s →
    ∃ m : Fin K,
      runPartialController 𝒞.δ (𝒞.m₀ s₀) w = some m ∧
      ∀ q : Q, 𝒞.d m q ∈ C_q q s

/-- Bounded-horizon `H` operational validity of a given partial controller `𝒞`. -/
def IsHorizonValidPartialController {S E Q Act : Type*} {K : ℕ} (H : ℕ)
    (S₀ : Set S) (τ : E → S → Option S) (C_q : Q → S → Set Act)
    (𝒞 : PartialOnlineController S E Q Act K) : Prop :=
  ∀ s₀ ∈ S₀, ∀ (w : List E) (s : S),
    w.length ≤ H →
    runPartialUpdates τ s₀ w = some s →
    ∃ m : Fin K,
      runPartialController 𝒞.δ (𝒞.m₀ s₀) w = some m ∧
      ∀ q : Q, 𝒞.d m q ∈ C_q q s

/-- Reachable-domain relational simulation predicate `ℛ ⊆ S_reach × Fin K` for a **given**
controller `𝒞 = (K, m₀, δ, d)` (Vol. I Eq. 4.1p (i)–(iii)). -/
def IsGivenControllerReachableSim {S E Q Act : Type*} {K : ℕ}
    (S_reach S₀ : Set S) (τ : E → S → Option S) (C_q : Q → S → Set Act)
    (𝒞 : PartialOnlineController S E Q Act K) (ℛ : S → Fin K → Prop) : Prop :=
  (∀ s m, ℛ s m → s ∈ S_reach) ∧
  (∀ s ∈ S₀, ℛ s (𝒞.m₀ s)) ∧
  (∀ m q, ∀ s, ℛ s m → 𝒞.d m q ∈ C_q q s) ∧
  (∀ s m e s', ℛ s m → τ e s = some s' → ∃ m', 𝒞.δ m e = some m' ∧ ℛ s' m')

/-- Equivalence of pointwise condition (ii) and block-intersection membership
`d(m, q) ∈ ⋂_{s ∈ B_m} C_q(s)` where `B_m = {s | ℛ s m}`. -/
theorem given_decoder_lands_in_iInter_iff {S Q Act : Type*} {K : ℕ}
    (C_q : Q → S → Set Act) (d : Fin K → Q → Act) (ℛ : S → Fin K → Prop) :
    (∀ m q, ∀ s, ℛ s m → d m q ∈ C_q q s) ↔
      (∀ m q, d m q ∈ ⋂ s ∈ {s : S | ℛ s m}, C_q q s) := by
  constructor
  · intro h m q
    exact Set.mem_iInter₂.mpr fun s hs ↦ h m q s hs
  · intro h m q s hs
    exact Set.mem_iInter₂.mp (h m q) s hs

/-- **Theorem 2F(3a-Given) (Given-Controller Reachable-Domain Relational Simulation Iff,
Vol. I Eq. 4.1p & Vol. III §C.7)**:
For any partial transition system `(S₀, τ)` with reachable domain `S_reach` (`reachableDomain S₀ τ ⊆ S_reach`,
in particular `S_reach = reachableDomain S₀ τ`), a **given** deterministic partial controller
`𝒞 = (K, m₀, δ, d)` is valid and outputs an acceptable action on every legal finite update sequence
from `S₀` and every query `q : Q` **if and only if** there exists a simulation relation
`ℛ : S → Fin K → Prop` supported on `S_reach` satisfying initial cover (i), given-decoder
intersection landing (ii), and partial update pushforward closure (iii). -/
theorem thm2F_3_given_controller_reachable_sim_iff_of_subset {S E Q Act : Type*} {K : ℕ}
    (S₀ S_reach : Set S) (τ : E → S → Option S) (C_q : Q → S → Set Act)
    (hreach : reachableDomain S₀ τ ⊆ S_reach)
    (𝒞 : PartialOnlineController S E Q Act K) :
    IsValidPartialController S₀ τ C_q 𝒞 ↔
      ∃ ℛ : S → Fin K → Prop, IsGivenControllerReachableSim S_reach S₀ τ C_q 𝒞 ℛ := by
  constructor
  · intro hvalid
    let ℛ : S → Fin K → Prop := fun s m ↦
      ∃ s₀ ∈ S₀, ∃ w : List E,
        runPartialUpdates τ s₀ w = some s ∧
        runPartialController 𝒞.δ (𝒞.m₀ s₀) w = some m
    refine ⟨ℛ, ?_, ?_, ?_, ?_⟩
    · rintro s _ ⟨s₀, hs₀, w, hrun_s, _⟩
      exact hreach ⟨s₀, hs₀, w, hrun_s⟩
    · intro s₀ hs₀
      exact ⟨s₀, hs₀, [], rfl, rfl⟩
    · rintro m q s ⟨s₀, hs₀, w, hrun_s, hrun_m⟩
      rcases hvalid s₀ hs₀ w s hrun_s with ⟨m_val, hm_val, hdec⟩
      rw [hrun_m] at hm_val
      cases hm_val
      exact hdec q
    · rintro s m e s' ⟨s₀, hs₀, w, hrun_s, hrun_m⟩ hstep
      have hrun_s' : runPartialUpdates τ s₀ (w ++ [e]) = some s' := by
        rw [runPartialUpdates_append, hrun_s]
        dsimp only [runPartialUpdates]
        rw [hstep]
      rcases hvalid s₀ hs₀ (w ++ [e]) s' hrun_s' with ⟨m', hm_ext, _⟩
      rw [runPartialController_append, hrun_m] at hm_ext
      dsimp only [runPartialController] at hm_ext
      cases hδ : 𝒞.δ m e with
      | none =>
        rw [hδ] at hm_ext
        simp at hm_ext
      | some m_nxt =>
        rw [hδ] at hm_ext
        simp only [Option.some.injEq] at hm_ext
        subst hm_ext
        refine ⟨m_nxt, rfl, s₀, hs₀, w ++ [e], hrun_s', ?_⟩
        rw [runPartialController_append, hrun_m]
        dsimp only [runPartialController]
        rw [hδ]
  · rintro ⟨ℛ, _, hinit, hdec, hpush⟩
    have hsim : ∀ (w : List E) (s s_end : S) (m : Fin K),
        ℛ s m → runPartialUpdates τ s w = some s_end →
        ∃ m_end : Fin K, runPartialController 𝒞.δ m w = some m_end ∧ ℛ s_end m_end := by
      intro w
      induction w with
      | nil =>
        intro s s_end m hR hrun
        simp only [runPartialUpdates_nil, Option.some.injEq] at hrun
        subst hrun
        exact ⟨m, rfl, hR⟩
      | cons e w ih =>
        intro s s_end m hR hrun
        dsimp only [runPartialUpdates] at hrun
        cases hstep : τ e s with
        | none =>
          rw [hstep] at hrun
          simp at hrun
        | some s' =>
          rw [hstep] at hrun
          rcases hpush s m e s' hR hstep with ⟨m', hδ, hR'⟩
          rcases ih s' s_end m' hR' hrun with ⟨m_end, hctrl, hR_end⟩
          refine ⟨m_end, ?_, hR_end⟩
          dsimp only [runPartialController]
          rw [hδ]
          exact hctrl
    intro s₀ hs₀ w s hrun
    rcases hsim w s₀ s (𝒞.m₀ s₀) (hinit s₀ hs₀) hrun with ⟨m, hctrl, hR_end⟩
    exact ⟨m, hctrl, fun q ↦ hdec m q s hR_end⟩

/-- Exact reachable-domain specialization (`S_reach = reachableDomain S₀ τ`) of Eq. (4.1p). -/
theorem thm2F_3_given_controller_reachable_sim_iff {S E Q Act : Type*} {K : ℕ}
    (S₀ : Set S) (τ : E → S → Option S) (C_q : Q → S → Set Act)
    (𝒞 : PartialOnlineController S E Q Act K) :
    IsValidPartialController S₀ τ C_q 𝒞 ↔
      ∃ ℛ : S → Fin K → Prop,
        IsGivenControllerReachableSim (reachableDomain S₀ τ) S₀ τ C_q 𝒞 ℛ :=
  thm2F_3_given_controller_reachable_sim_iff_of_subset S₀ (reachableDomain S₀ τ) τ C_q
    Set.Subset.rfl 𝒞

/-- **Theorem 2F(3a-ExistentialDecoder) (Existential-Decoder Reachable-Domain Simulation Corollary,
Vol. I §3.4 below Eq. 4.1p & Vol. III §C.7)**:
Given `(K, m₀, δ)` (with `[Nonempty Act]`), there exists a decoder `d : Fin K → Q → Act` making
`(K, m₀, δ, d)` valid iff there exists `ℛ ⊆ S_reach × Fin K` satisfying initial cover (i),
pushforward closure (iii), and nonempty acceptable-action intersection on every inhabited block
`{s | ℛ s m}`. -/
theorem thm2F_3_existential_decoder_reachable_sim_iff {S E Q Act : Type*} [Nonempty Act] {K : ℕ}
    (S₀ : Set S) (τ : E → S → Option S) (C_q : Q → S → Set Act)
    (m₀ : S → Fin K) (δ : Fin K → E → Option (Fin K)) :
    (∃ d : Fin K → Q → Act, IsValidPartialController S₀ τ C_q ⟨m₀, δ, d⟩) ↔
      (∃ ℛ : S → Fin K → Prop,
        (∀ s m, ℛ s m → s ∈ reachableDomain S₀ τ) ∧
        (∀ s ∈ S₀, ℛ s (m₀ s)) ∧
        (∀ m q, (∃ s, ℛ s m) → (⋂ s ∈ {s : S | ℛ s m}, C_q q s).Nonempty) ∧
        (∀ s m e s', ℛ s m → τ e s = some s' → ∃ m', δ m e = some m' ∧ ℛ s' m')) := by
  constructor
  · rintro ⟨d, hvalid⟩
    rcases (thm2F_3_given_controller_reachable_sim_iff S₀ τ C_q ⟨m₀, δ, d⟩).mp hvalid with
      ⟨ℛ, hsup, hinit, hdec, hpush⟩
    refine ⟨ℛ, hsup, hinit, fun m q _ ↦ ?_, hpush⟩
    exact ⟨d m q, Set.mem_iInter₂.mpr fun s hs ↦ hdec m q s hs⟩
  · rintro ⟨ℛ, hsup, hinit, hact, hpush⟩
    classical
    let d_def : Act := Classical.arbitrary Act
    let d : Fin K → Q → Act := fun m q ↦
      if hex : ∃ s, ℛ s m then Classical.choose (hact m q hex) else d_def
    refine ⟨d, (thm2F_3_given_controller_reachable_sim_iff S₀ τ C_q ⟨m₀, δ, d⟩).mpr ?_⟩
    refine ⟨ℛ, hsup, hinit, fun m q s hR ↦ ?_, hpush⟩
    have hex : ∃ s', ℛ s' m := ⟨s, hR⟩
    dsimp only [d]
    rw [dite_eq_left hex]
    exact Set.mem_iInter₂.mp (Classical.choose_spec (hact m q hex)) s hR

/-- **Counterexample C70(a) (Given Wrong Decoder Fails Despite Nonempty Intersection,
Vol. I §3.4 & Vol. IV Table C70(a))**:
On single state `S = S₀ = {()}` with `C_q(()) = {false}` and `B_0 = {()}`, initial cover, nonempty
block action intersection, pushforward closure, and existential-decoder validity all hold, yet the
**given** controller with wrong decoder `d(0, q) = true ≠ false` fails operational validity. -/
theorem c70a_given_wrong_decoder_fails :
    let S₀ : Set Unit := {()}
    let τ : Unit → Unit → Option Unit := fun _ _ ↦ some ()
    let C_q : Unit → Unit → Set Bool := fun _ _ ↦ {false}
    let ℛ : Unit → Fin 1 → Prop := fun _ _ ↦ True
    let 𝒞_wrong : PartialOnlineController Unit Unit Unit Bool 1 :=
      ⟨fun _ ↦ 0, fun _ _ ↦ some 0, fun _ _ ↦ true⟩
    (∀ s m, ℛ s m → s ∈ reachableDomain S₀ τ) ∧
      (∀ s ∈ S₀, ℛ s (𝒞_wrong.m₀ s)) ∧
      (∀ m q, (⋂ s ∈ {s : Unit | ℛ s m}, C_q q s).Nonempty) ∧
      (∀ s m e s', ℛ s m → τ e s = some s' → ∃ m', 𝒞_wrong.δ m e = some m' ∧ ℛ s' m') ∧
      (∃ d_good, IsValidPartialController S₀ τ C_q ⟨𝒞_wrong.m₀, 𝒞_wrong.δ, d_good⟩) ∧
      ¬ IsValidPartialController S₀ τ C_q 𝒞_wrong := by
  intro S₀ τ C_q ℛ 𝒞_wrong
  refine ⟨?_, ?_, ?_, ?_, ?_, ?_⟩
  · intro _ _ _
    exact ⟨(), Set.mem_singleton (), [], rfl⟩
  · intro _ _; trivial
  · intro _ _
    exact ⟨false, Set.mem_iInter₂.mpr fun _ _ ↦ Set.mem_singleton false⟩
  · intro _ _ _ _ _ _
    exact ⟨0, rfl, trivial⟩
  · refine ⟨fun _ _ ↦ false, ?_⟩
    intro s₀ _ w s hrun
    clear hrun
    have hw : runPartialController 𝒞_wrong.δ 0 w = some 0 := by
      induction w with
      | nil => rfl
      | cons _ w ih => exact ih
    exact ⟨0, hw, fun _ ↦ Set.mem_singleton false⟩
  · intro hval
    rcases hval () (Set.mem_singleton ()) [] () rfl with ⟨m, _, hdec⟩
    have hm : m = 0 := Subsingleton.elim m 0
    subst hm
    have hbad := hdec ()
    simp [𝒞_wrong, C_q] at hbad

/-- **Counterexample C70(b) (Unreachable Incompatible State Outside `S_reach`,
Vol. I §3.4 & Vol. IV Table C70(b))**:
On `S = {false, true}` with `S₀ = {false}`, identity transitions (`true` unreachable),
`C_q(false) = {false}` and `C_q(true) = {true}`:
1. `reachableDomain S₀ τ = {false}` (`true ∉ S_reach`);
2. The `1`-state controller constantly outputting `false` is valid on all legal runs and admits a
   simulation relation `ℛ` on `S_reach = {false}`;
3. Yet no `1`-block relation covering all of `S` has nonempty acceptable-action intersection. -/
theorem c70b_unreachable_state_separation :
    let S₀ : Set Bool := {false}
    let τ : Unit → Bool → Option Bool := fun _ s ↦ some s
    let C_q : Unit → Bool → Set Bool := fun _ s ↦ {s}
    let 𝒞₁ : PartialOnlineController Bool Unit Unit Bool 1 :=
      ⟨fun _ ↦ 0, fun _ _ ↦ some 0, fun _ _ ↦ false⟩
    reachableDomain S₀ τ = {false} ∧
      true ∉ reachableDomain S₀ τ ∧
      IsValidPartialController S₀ τ C_q 𝒞₁ ∧
      (∃ ℛ : Bool → Fin 1 → Prop,
        IsGivenControllerReachableSim (reachableDomain S₀ τ) S₀ τ C_q 𝒞₁ ℛ) ∧
      (∀ ℛ_all : Bool → Fin 1 → Prop,
        (∀ s : Bool, ℛ_all s 0) →
        (⋂ s ∈ {s : Bool | ℛ_all s 0}, C_q () s) = ∅) := by
  intro S₀ τ C_q 𝒞₁
  have hrun_id : ∀ (s : Bool) (w : List Unit), runPartialUpdates τ s w = some s := by
    intro s w
    induction w with
    | nil => rfl
    | cons _ w ih => exact ih
  have hctrl_id : ∀ w : List Unit, runPartialController 𝒞₁.δ 0 w = some 0 := by
    intro w
    induction w with
    | nil => rfl
    | cons _ w ih => exact ih
  have hreach_eq : reachableDomain S₀ τ = {false} := by
    ext s
    simp only [reachableDomain, S₀, Set.mem_ofPred_eq, Set.mem_singleton_iff]
    constructor
    · rintro ⟨s₀, rfl, w, hw⟩
      rw [hrun_id false w] at hw
      cases hw
      rfl
    · rintro rfl
      exact ⟨false, rfl, [], rfl⟩
  have hvalid : IsValidPartialController S₀ τ C_q 𝒞₁ := by
    intro s₀ hs₀ w s hw
    rw [Set.mem_singleton_iff] at hs₀
    subst hs₀
    rw [hrun_id false w] at hw
    cases hw
    exact ⟨0, hctrl_id w, fun _ ↦ Set.mem_singleton false⟩
  refine ⟨hreach_eq, by simp [hreach_eq], hvalid,
    (thm2F_3_given_controller_reachable_sim_iff S₀ τ C_q 𝒞₁).mp hvalid, ?_⟩
  intro ℛ_all hall
  ext act
  simp only [Set.mem_iInter, Set.mem_ofPred_eq, Set.mem_empty_iff_false, iff_false]
  intro hmem
  have hf : act = false := hmem false (hall false)
  have ht : act = true := hmem true (hall true)
  rw [hf] at ht
  exact Bool.false_ne_true ht

/-- Parity toggle transition on `Bool` over an alphabet `Fin σ`: every event flips `!s`. -/
def c70cToggleStep {σ : ℕ} (_ : Fin σ) (s : Bool) : Option Bool :=
  some (!s)

lemma runPartialUpdates_c70cToggleStep {σ : ℕ} (s : Bool) (w : List (Fin σ)) :
    runPartialUpdates c70cToggleStep s w =
      some (if w.length % 2 = 0 then s else !s) := by
  induction w generalizing s with
  | nil => simp
  | cons _ w ih =>
    dsimp only [runPartialUpdates, c70cToggleStep]
    rw [ih (!s)]
    congr 1
    simp only [List.length_cons]
    by_cases hev : w.length % 2 = 0
    · have hodd : (w.length + 1) % 2 ≠ 0 := by omega
      simp [hev, hodd]
    · have heven : (w.length + 1) % 2 = 0 := by omega
      simp [hev, heven]

/-- Unfolded word-tree state type for alphabet `Fin σ` and horizon `H`: pairs `(j, f)` with
`j ≤ H` (`j : Fin (H + 1)`) and word `f : Fin j.1 → Fin σ`. -/
abbrev WordTreeCode (σ H : ℕ) : Type :=
  Σ j : Fin (H + 1), (Fin j.1 → Fin σ)

theorem card_wordTreeCode (σ H : ℕ) :
    Fintype.card (WordTreeCode σ H) = ∑ j ∈ Finset.range (H + 1), σ ^ j := by
  rw [Fintype.card_sigma]
  have hpt : ∀ j : Fin (H + 1), Fintype.card (Fin j.1 → Fin σ) = σ ^ j.1 := fun j ↦ by
    simp
  simp_rw [hpt]
  exact Fin.sum_univ_eq_sum_range (fun j ↦ σ ^ j) (H + 1)

/-- Append an event only when the resulting word remains within horizon `H`. -/
def wordTreeStep {σ H : ℕ} : WordTreeCode σ H → Fin σ → Option (WordTreeCode σ H)
  | ⟨⟨j, _⟩, f⟩, e =>
    if hlt : j + 1 < H + 1 then
      some ⟨⟨j + 1, hlt⟩, fun k ↦ if hk : k.1 < j then f ⟨k.1, hk⟩ else e⟩
    else none

/-- Horizon-`H` unfolded word-tree controller of exact size `∑_{j=0}^H σ^j` for the parity toggle
system over alphabet `Fin σ`. -/
noncomputable def c70cWordTreeController (σ H : ℕ) :
    PartialOnlineController Bool (Fin σ) Unit Bool (∑ j ∈ Finset.range (H + 1), σ ^ j) :=
  let eqv : WordTreeCode σ H ≃ Fin (∑ j ∈ Finset.range (H + 1), σ ^ j) :=
    (Fintype.equivFin (WordTreeCode σ H)).trans (finCongr (card_wordTreeCode σ H))
  let initCode : WordTreeCode σ H := ⟨⟨0, Nat.zero_lt_succ H⟩, Fin.elim0⟩
  { m₀ := fun _ ↦ eqv initCode
    δ  := fun m e ↦ (wordTreeStep (eqv.symm m) e).map eqv
    d  := fun m _ ↦ decide ((eqv.symm m).1.1 % 2 = 1) }

/-- **Counterexample C70(c) (2-State Parity Toggle: Singleton Word Pushforwards &
`∑_{j=0}^H |Σ|^j` Unfolded Word-Tree Controller vs `K = 1` Impossibility,
Vol. I §3.4 & Vol. IV Table C70(c))**:
For every alphabet size `σ ≥ 1` and horizon `H ≥ 1` on the 2-state parity toggle from `S₀ = {false}`:
1. Every word `w ∈ (Fin σ)*` has a singleton pushforward `{decide (w.length % 2 = 1)}` and hence
   nonempty per-word acceptable-action intersection;
2. The unfolded word-tree controller with `∑_{j=0}^H σ^j` states is valid on all words of length
   `≤ H`;
3. Yet NO `K = 1` controller is valid on horizon `H` (nor over all words). -/
theorem c70c_parity_toggle_unfolded_word_tree_vs_k1 {σ H : ℕ} (hσ : 1 ≤ σ) (hH : 1 ≤ H) :
    let S₀ : Set Bool := {false}
    let C_q : Unit → Bool → Set Bool := fun _ s ↦ {s}
    (∀ w : List (Fin σ),
      {s' : Bool | ∃ s₀ ∈ S₀, runPartialUpdates c70cToggleStep s₀ w = some s'} =
        {decide (w.length % 2 = 1)} ∧
      (⋂ s' ∈ {s' : Bool | ∃ s₀ ∈ S₀, runPartialUpdates c70cToggleStep s₀ w = some s'},
        C_q () s').Nonempty) ∧
    IsHorizonValidPartialController H S₀ c70cToggleStep C_q (c70cWordTreeController σ H) ∧
    (¬ ∃ 𝒞 : PartialOnlineController Bool (Fin σ) Unit Bool 1,
      IsHorizonValidPartialController H S₀ c70cToggleStep C_q 𝒞) ∧
    (¬ ∃ 𝒞 : PartialOnlineController Bool (Fin σ) Unit Bool 1,
      IsValidPartialController S₀ c70cToggleStep C_q 𝒞) := by
  intro S₀ C_q
  have hpush_sing : ∀ w : List (Fin σ),
      {s' : Bool | ∃ s₀ ∈ S₀, runPartialUpdates c70cToggleStep s₀ w = some s'} =
        {decide (w.length % 2 = 1)} := by
    intro w
    ext s'
    simp only [S₀, Set.mem_ofPred_eq, Set.mem_singleton_iff, exists_eq_left]
    rw [runPartialUpdates_c70cToggleStep false w, Option.some.injEq]
    by_cases hev : w.length % 2 = 0
    · simp [hev, eq_comm]
    · have h1 : w.length % 2 = 1 := by omega
      simp [h1, eq_comm]
  have htree_ok :
      IsHorizonValidPartialController H S₀ c70cToggleStep C_q (c70cWordTreeController σ H) := by
    let eqv : WordTreeCode σ H ≃ Fin (∑ j ∈ Finset.range (H + 1), σ ^ j) :=
      (Fintype.equivFin (WordTreeCode σ H)).trans (finCongr (card_wordTreeCode σ H))
    have htrack : ∀ (w : List (Fin σ)) (code : WordTreeCode σ H),
        code.1.1 + w.length ≤ H →
        ∃ code_end : WordTreeCode σ H,
          runPartialController (c70cWordTreeController σ H).δ (eqv code) w = some (eqv code_end) ∧
          code_end.1.1 = code.1.1 + w.length := by
      intro w
      induction w with
      | nil =>
        intro code _
        exact ⟨code, rfl, by simp⟩
      | cons e w ih =>
        intro code hlen
        rcases code with ⟨⟨j, hj⟩, f⟩
        dsimp only at hlen
        simp only [List.length_cons] at hlen
        have hlt : j + 1 < H + 1 := by omega
        let code' : WordTreeCode σ H :=
          ⟨⟨j + 1, hlt⟩, fun k ↦ if hk : k.1 < j then f ⟨k.1, hk⟩ else e⟩
        have hδ : (c70cWordTreeController σ H).δ (eqv ⟨⟨j, hj⟩, f⟩) e = some (eqv code') := by
          change (wordTreeStep (eqv.symm (eqv ⟨⟨j, hj⟩, f⟩)) e).map eqv = some (eqv code')
          rw [Equiv.symm_apply_apply]
          simp [wordTreeStep, hlt, code']
        have hlen' : code'.1.1 + w.length ≤ H := by
          dsimp only [code']
          omega
        rcases ih code' hlen' with ⟨code_end, hrun, hsum⟩
        refine ⟨code_end, ?_, ?_⟩
        · dsimp only [runPartialController]
          rw [hδ]
          exact hrun
        · dsimp only [code'] at hsum
          simp only [List.length_cons]
          omega
    intro s₀ hs₀ w s hw_len hrun_s
    rw [Set.mem_singleton_iff] at hs₀
    subst hs₀
    rw [runPartialUpdates_c70cToggleStep false w, Option.some.injEq] at hrun_s
    let initCode : WordTreeCode σ H := ⟨⟨0, Nat.zero_lt_succ H⟩, Fin.elim0⟩
    have h0_eq : (c70cWordTreeController σ H).m₀ false = eqv initCode := rfl
    rcases htrack w initCode (by simpa [initCode] using hw_len) with ⟨code_end, hctrl, hlen_eq⟩
    dsimp only [initCode] at hlen_eq
    rw [Nat.zero_add] at hlen_eq
    refine ⟨eqv code_end, ?_, ?_⟩
    · rw [h0_eq]
      exact hctrl
    · intro _
      have hd_eq : (c70cWordTreeController σ H).d (eqv code_end) () =
          decide (code_end.1.1 % 2 = 1) := by
        change decide ((eqv.symm (eqv code_end)).1.1 % 2 = 1) = decide (code_end.1.1 % 2 = 1)
        rw [Equiv.symm_apply_apply]
      rw [hd_eq, hlen_eq, ← hrun_s]
      by_cases hev : w.length % 2 = 0
      · simp [C_q, hev]
      · have h1 : w.length % 2 = 1 := by omega
        simp [C_q, h1]
  have hno_k1_hor :
      ¬ ∃ 𝒞 : PartialOnlineController Bool (Fin σ) Unit Bool 1,
        IsHorizonValidPartialController H S₀ c70cToggleStep C_q 𝒞 := by
    rintro ⟨𝒞, hval⟩
    have h0 := hval false (Set.mem_singleton false) [] false (Nat.zero_le H) rfl
    rcases h0 with ⟨m0, _, hdec0⟩
    have hm0 : m0 = 0 := Subsingleton.elim m0 0
    subst hm0
    have hd0 : 𝒞.d 0 () = false := hdec0 ()
    let e₀ : Fin σ := ⟨0, hσ⟩
    have h1 := hval false (Set.mem_singleton false) [e₀] true (by simpa using hH) rfl
    rcases h1 with ⟨m1, _, hdec1⟩
    have hm1 : m1 = 0 := Subsingleton.elim m1 0
    subst hm1
    have hd1 : 𝒞.d 0 () = true := hdec1 ()
    rw [hd0] at hd1
    exact Bool.false_ne_true hd1
  refine ⟨fun w ↦ ⟨hpush_sing w, ?_⟩, htree_ok, hno_k1_hor, ?_⟩
  · rw [hpush_sing w]
    exact ⟨decide (w.length % 2 = 1),
      Set.mem_iInter₂.mpr fun s' hs' ↦ by
        rw [Set.mem_singleton_iff] at hs'
        subst hs'
        exact Set.mem_singleton _⟩
  · rintro ⟨𝒞, hfull⟩
    exact hno_k1_hor ⟨𝒞, fun s₀ hs₀ w s _ hrun ↦ hfull s₀ hs₀ w s hrun⟩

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
  deriving DecidableEq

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

/-! ### Exact `K_cov = 2^d` Corner Lower Bound, `K_part = 1 < 2^d = K_resp`, and Register Bit-Width -/

/-- `{0, 2}^d` corner-state embedding into `LadderState d = Fin d → Fin 3`. -/
def cornerLadder {d : ℕ} (c : LadderAction d) : LadderState d :=
  fun i ↦ if c i then 2 else 0

lemma cornerLadder_unique_accept {d : ℕ} (c act : LadderAction d) :
    act ∈ ladderAccept (cornerLadder c) ↔ act = c := by
  constructor
  · intro hact
    funext i
    have hi := hact i
    dsimp only [cornerLadder] at hi
    cases hci : c i
    · rw [hci] at hi
      simpa [ladderAccept1] using hi
    · rw [hci] at hi
      simpa [ladderAccept1] using hi
  · intro hEq
    subst act
    intro i
    dsimp only [cornerLadder]
    cases c i <;> simp [ladderAccept1]

/-- **Counterexample C65(a), Part 3 (`{0, 2}^d` Corner Lower Bound `K_cov ≥ 2^d`,
Vol. I §3.4 & Vol. III §C.7)**:
Because the `2^d` corners `{0, 2}^d` have pairwise distinct singleton acceptable-action sets:
1. Any `K`-block overlapping cover `B : Fin K → Set (LadderState d)` covering `{0, 2}^d` whose
   inhabited blocks have nonempty acceptable-action intersections satisfies `2 ^ d ≤ K`;
2. Every valid `K`-state `OnlineSummaryAutomaton` and every valid `K`-state
   `PartialOnlineController` on `LadderState d` satisfies `2 ^ d ≤ K`. -/
theorem c65a_corner_lower_bound_two_pow_d (d K : ℕ) :
    ((∀ B : Fin K → Set (LadderState d),
        (∀ c : LadderAction d, ∃ m : Fin K, cornerLadder c ∈ B m) →
        (∀ m : Fin K, (B m).Nonempty → (⋂ x ∈ B m, ladderAccept x).Nonempty) →
        2 ^ d ≤ K) ∧
      (∀ aut : OnlineSummaryAutomaton (LadderState d) (LadderEvent d) Unit (LadderAction d) K,
        IsValidSummaryAutomaton Set.univ (fun _ ↦ Set.univ) ladderStep (fun _ ↦ ladderAccept) aut →
        2 ^ d ≤ K) ∧
      (∀ 𝒞 : PartialOnlineController (LadderState d) (LadderEvent d) Unit (LadderAction d) K,
        IsValidPartialController Set.univ (fun e x ↦ some (ladderStep e x))
          (fun _ ↦ ladderAccept) 𝒞 →
        2 ^ d ≤ K)) := by
  have hcov_lb :
      ∀ B : Fin K → Set (LadderState d),
        (∀ c : LadderAction d, ∃ m : Fin K, cornerLadder c ∈ B m) →
        (∀ m : Fin K, (B m).Nonempty → (⋂ x ∈ B m, ladderAccept x).Nonempty) →
        2 ^ d ≤ K := by
    intro B hcov hact
    let pick : LadderAction d → Fin K := fun c ↦ Classical.choose (hcov c)
    have hinj : Function.Injective pick := by
      intro c₁ c₂ hEq
      have h1 : cornerLadder c₁ ∈ B (pick c₁) := Classical.choose_spec (hcov c₁)
      have h2 : cornerLadder c₂ ∈ B (pick c₁) := hEq ▸ Classical.choose_spec (hcov c₂)
      rcases hact (pick c₁) ⟨cornerLadder c₁, h1⟩ with ⟨act, hact_mem⟩
      have ha1 := (cornerLadder_unique_accept c₁ act).mp (Set.mem_iInter₂.mp hact_mem _ h1)
      have ha2 := (cornerLadder_unique_accept c₂ act).mp (Set.mem_iInter₂.mp hact_mem _ h2)
      exact ha1.symm.trans ha2
    calc 2 ^ d
        = Fintype.card (LadderAction d) := by simp
      _ ≤ Fintype.card (Fin K) := Fintype.card_le_of_injective pick hinj
      _ = K := Fintype.card_fin K
  refine ⟨hcov_lb, ?_, ?_⟩
  · intro aut hval
    have hinj : Function.Injective (fun c : LadderAction d ↦ aut.init (cornerLadder c)) := by
      intro c₁ c₂ hEq
      have ha1 := (cornerLadder_unique_accept c₁ (aut.dec (aut.init (cornerLadder c₁)) ())).mp
        (hval (cornerLadder c₁) trivial [] trivial ())
      have ha2 := (cornerLadder_unique_accept c₂ (aut.dec (aut.init (cornerLadder c₂)) ())).mp
        (hval (cornerLadder c₂) trivial [] trivial ())
      dsimp only at hEq
      rw [hEq] at ha1
      exact ha1.symm.trans ha2
    calc 2 ^ d
        = Fintype.card (LadderAction d) := by simp
      _ ≤ Fintype.card (Fin K) := Fintype.card_le_of_injective _ hinj
      _ = K := Fintype.card_fin K
  · intro 𝒞 hval
    have hinj : Function.Injective (fun c : LadderAction d ↦ 𝒞.m₀ (cornerLadder c)) := by
      intro c₁ c₂ hEq
      rcases hval (cornerLadder c₁) trivial [] (cornerLadder c₁) rfl with ⟨m₁, hm₁, hd₁⟩
      rcases hval (cornerLadder c₂) trivial [] (cornerLadder c₂) rfl with ⟨m₂, hm₂, hd₂⟩
      simp only [runPartialController_nil, Option.some.injEq] at hm₁ hm₂
      subst hm₁; subst hm₂
      have ha1 := (cornerLadder_unique_accept c₁ (𝒞.d (𝒞.m₀ (cornerLadder c₁)) ())).mp (hd₁ ())
      have ha2 := (cornerLadder_unique_accept c₂ (𝒞.d (𝒞.m₀ (cornerLadder c₂)) ())).mp (hd₂ ())
      dsimp only at hEq
      rw [hEq] at ha1
      exact ha1.symm.trans ha2
    calc 2 ^ d
        = Fintype.card (LadderAction d) := by simp
      _ ≤ Fintype.card (Fin K) := Fintype.card_le_of_injective _ hinj
      _ = K := Fintype.card_fin K

lemma exists_valid_ladder_controller (d : ℕ) :
    ∃ K : ℕ, ∃ 𝒞 : PartialOnlineController (LadderState d) (LadderEvent d) Unit (LadderAction d) K,
      IsValidPartialController Set.univ (fun e x ↦ some (ladderStep e x))
        (fun _ ↦ ladderAccept) 𝒞 := by
  rcases (c65a_overlapping_cover_two_pow_d d).2.2.2 with ⟨aut, hval⟩
  refine ⟨2 ^ d, ⟨aut.init, fun m e ↦ some (aut.step m e), aut.dec⟩, ?_⟩
  have hrun_eq : ∀ (w : List (LadderEvent d)) (x : LadderState d) (m : Fin (2 ^ d)),
      runPartialUpdates (fun e y ↦ some (ladderStep e y)) x w = some (runUpdates ladderStep x w) ∧
      runPartialController (fun k e ↦ some (aut.step k e)) m w =
        some (runSummary aut.step m w) ∧
      ValidUpdateSeq (fun _ ↦ Set.univ) ladderStep x w := by
    intro w
    induction w with
    | nil =>
      intro x m
      exact ⟨rfl, rfl, trivial⟩
    | cons e w ih =>
      intro x m
      rcases ih (ladderStep e x) (aut.step m e) with ⟨h1, h2, h3⟩
      exact ⟨h1, h2, trivial, h3⟩
  intro s₀ hs₀ w s hrun
  rcases hrun_eq w s₀ (aut.init s₀) with ⟨hs_eq, hm_eq, hval_w⟩
  rw [hs_eq, Option.some.injEq] at hrun
  subst hrun
  exact ⟨runSummary aut.step (aut.init s₀) w, hm_eq, fun q ↦ hval s₀ hs₀ w hval_w q⟩

/-- Valid `K`-block disjoint-partition congruence predicate on `(S, τ, C_q)`. -/
def IsDisjointPartitionCongruence {S E Q Act : Type*} (K : ℕ)
    (τ : E → S → S) (C_q : Q → S → Set Act) (P : Fin K → Set S) : Prop :=
  (⋃ m : Fin K, P m) = Set.univ ∧
  (∀ m₁ m₂ : Fin K, m₁ ≠ m₂ → Disjoint (P m₁) (P m₂)) ∧
  (∀ m : Fin K, ∀ q : Q, (P m).Nonempty → (⋂ x ∈ P m, C_q q x).Nonempty) ∧
  (∀ m : Fin K, ∀ e : E, ∃ m' : Fin K, τ e '' P m ⊆ P m')

lemma exists_valid_ladder_partition (d : ℕ) :
    ∃ K : ℕ, ∃ P : Fin K → Set (LadderState d),
      IsDisjointPartitionCongruence K ladderStep (fun _ : Unit ↦ ladderAccept) P := by
  let eqv : LadderState d ≃ Fin (3 ^ d) :=
    (Fintype.equivFin (LadderState d)).trans (finCongr (card_ladderState d))
  refine ⟨3 ^ d, fun m ↦ {eqv.symm m}, ?_, ?_, ?_, ?_⟩
  · ext x
    simp only [Set.mem_iUnion, Set.mem_singleton_iff, Set.mem_univ, iff_true]
    exact ⟨eqv x, (Equiv.symm_apply_apply eqv x).symm⟩
  · intro m₁ m₂ hne
    rw [Set.disjoint_singleton]
    intro hEq
    exact hne (eqv.symm.injective hEq)
  · intro m _ _
    refine ⟨fun i ↦ decide ((eqv.symm m) i = 2), Set.mem_iInter₂.mpr fun x hx i ↦ ?_⟩
    rw [Set.mem_singleton_iff] at hx
    subst hx
    match (eqv.symm m) i with
    | ⟨0, _⟩ => simp [ladderAccept1]
    | ⟨1, _⟩ => simp [ladderAccept1]
    | ⟨2, _⟩ => simp [ladderAccept1]
    | ⟨_ + 3, hz⟩ => omega
  · intro m e
    refine ⟨eqv (ladderStep e (eqv.symm m)), ?_⟩
    rintro y ⟨x, hx, rfl⟩
    rw [Set.mem_singleton_iff] at hx ⊢
    subst hx
    exact (Equiv.symm_apply_apply eqv _).symm

/-- Exact minimum state count `K_cov` of a valid overlapping controller on `LadderState d`. -/
noncomputable def minLadderCovStates (d : ℕ) : ℕ :=
  open Classical in
  Nat.find (exists_valid_ladder_controller d)

/-- Exact minimum block count `K_part` of a valid disjoint-partition congruence on `LadderState d`. -/
noncomputable def minLadderPartStates (d : ℕ) : ℕ :=
  open Classical in
  Nat.find (exists_valid_ladder_partition d)

/-- **Counterexample C65(a), Part 4 (Exact Minimum Equalities `K_cov = 2^d` and `K_part = 3^d`,
Vol. I §3.4 & Vol. III §C.7)**:
On `{0, 1, 2}^d`, the exact minimum valid overlapping controller size is `K_cov = 2^d` and the
exact minimum valid disjoint-partition congruence size is `K_part = 3^d`. -/
theorem c65a_exact_min_cov_and_part_states (d : ℕ) :
    minLadderCovStates d = 2 ^ d ∧ minLadderPartStates d = 3 ^ d := by
  classical
  refine ⟨le_antisymm ?_ ?_, le_antisymm ?_ ?_⟩
  · exact Nat.find_min' (exists_valid_ladder_controller d)
      (let ⟨_, ⟨aut, hval⟩⟩ := (c65a_overlapping_cover_two_pow_d d).2.2
       by
         have hex := exists_valid_ladder_controller d
         -- Witness at `K = 2^d` directly:
         let _ := hex
         refine ⟨⟨aut.init, fun m e ↦ some (aut.step m e), aut.dec⟩, ?_⟩
         have hrun_eq : ∀ (w : List (LadderEvent d)) (x : LadderState d) (m : Fin (2 ^ d)),
             runPartialUpdates (fun e y ↦ some (ladderStep e y)) x w =
               some (runUpdates ladderStep x w) ∧
             runPartialController (fun k e ↦ some (aut.step k e)) m w =
               some (runSummary aut.step m w) ∧
             ValidUpdateSeq (fun _ ↦ Set.univ) ladderStep x w := by
           intro w
           induction w with
           | nil => intro _ _; exact ⟨rfl, rfl, trivial⟩
           | cons e w ih =>
             intro x m
             rcases ih (ladderStep e x) (aut.step m e) with ⟨h1, h2, h3⟩
             exact ⟨h1, h2, trivial, h3⟩
         intro s₀ hs₀ w s hrun
         rcases hrun_eq w s₀ (aut.init s₀) with ⟨hs_eq, hm_eq, hval_w⟩
         rw [hs_eq, Option.some.injEq] at hrun
         subst hrun
         exact ⟨runSummary aut.step (aut.init s₀) w, hm_eq, fun q ↦ hval s₀ hs₀ w hval_w q⟩)
  · rcases Nat.find_spec (exists_valid_ladder_controller d) with ⟨𝒞, hval⟩
    exact (c65a_corner_lower_bound_two_pow_d d (minLadderCovStates d)).2.2 𝒞 hval
  · have hwit : ∃ P : Fin (3 ^ d) → Set (LadderState d),
        IsDisjointPartitionCongruence (3 ^ d) ladderStep (fun _ : Unit ↦ ladderAccept) P := by
      let eqv : LadderState d ≃ Fin (3 ^ d) :=
        (Fintype.equivFin (LadderState d)).trans (finCongr (card_ladderState d))
      refine ⟨fun m ↦ {eqv.symm m}, ?_, ?_, ?_, ?_⟩
      · ext x
        simp only [Set.mem_iUnion, Set.mem_singleton_iff, Set.mem_univ, iff_true]
        exact ⟨eqv x, (Equiv.symm_apply_apply eqv x).symm⟩
      · intro m₁ m₂ hne
        rw [Set.disjoint_singleton]
        intro hEq
        exact hne (eqv.symm.injective hEq)
      · intro m _ _
        refine ⟨fun i ↦ decide ((eqv.symm m) i = 2), Set.mem_iInter₂.mpr fun x hx i ↦ ?_⟩
        rw [Set.mem_singleton_iff] at hx
        subst hx
        match (eqv.symm m) i with
        | ⟨0, _⟩ => simp [ladderAccept1]
        | ⟨1, _⟩ => simp [ladderAccept1]
        | ⟨2, _⟩ => simp [ladderAccept1]
        | ⟨_ + 3, hz⟩ => omega
      · intro m e
        refine ⟨eqv (ladderStep e (eqv.symm m)), ?_⟩
        rintro y ⟨x, hx, rfl⟩
        rw [Set.mem_singleton_iff] at hx ⊢
        subst hx
        exact (Equiv.symm_apply_apply eqv _).symm
    exact Nat.find_min' (exists_valid_ladder_partition d) hwit
  · rcases Nat.find_spec (exists_valid_ladder_partition d) with ⟨P, hcov, hdisj, hact, hpush⟩
    exact (c65a_disjoint_partition_three_pow_d_lower_bound d (minLadderPartStates d) P
      hcov hdisj (fun m hne ↦ hact m () hne) hpush).2

/-- Continuation-closed full action-value response partition congruence: disjoint blocks covering
`Set.univ` that are congruent under `τ` and preserve all action losses `loss s a` within each block. -/
def IsValueResponsePartition {S E Act : Type*} (K : ℕ)
    (τ : E → S → S) (loss : S → Act → ℝ) (P : Fin K → Set S) : Prop :=
  (⋃ m : Fin K, P m) = Set.univ ∧
  (∀ m₁ m₂ : Fin K, m₁ ≠ m₂ → Disjoint (P m₁) (P m₂)) ∧
  (∀ m : Fin K, ∀ x ∈ P m, ∀ y ∈ P m, ∀ a : Act, loss x a = loss y a) ∧
  (∀ m : Fin K, ∀ e : E, ∃ m' : Fin K, τ e '' P m ⊆ P m')

/-- General hierarchy `K_cov ≤ K_part ≤ K_resp` (Vol. I §3.4 Theorem 2F(3)):
1. Every valid `K`-block disjoint-partition congruence induces a valid `K`-state overlapping
   partial controller (`K_cov ≤ K_part`);
2. Every `K`-block continuation-closed full action-value response partition congruence is a valid
   `K`-block disjoint-partition congruence for `ε`-acceptable actions (`K_part ≤ K_resp`). -/
theorem thm2F_3_hierarchy_cov_le_part_le_resp {S E Q Act : Type*} [Nonempty Act] (K : ℕ)
    (τ : E → S → S) :
    ((∀ (C_q : Q → S → Set Act) (P : Fin K → Set S),
        IsDisjointPartitionCongruence K τ C_q P →
        ∃ 𝒞 : PartialOnlineController S E Q Act K,
          IsValidPartialController Set.univ (fun e s ↦ some (τ e s)) C_q 𝒞) ∧
      (∀ (A : Finset Act) (hA : A.Nonempty) (loss : Q → S → Act → ℝ) (ε : ℝ),
        (∀ q : Q, ∀ s : S, ∃ a ∈ A, benchmarkRegret A hA (loss q) s a ≤ ε) →
        ∀ P : Fin K → Set S,
          ((⋃ m : Fin K, P m) = Set.univ ∧
            (∀ m₁ m₂ : Fin K, m₁ ≠ m₂ → Disjoint (P m₁) (P m₂)) ∧
            (∀ m : Fin K, ∀ x ∈ P m, ∀ y ∈ P m, ∀ q : Q, ∀ a : Act, loss q x a = loss q y a) ∧
            (∀ m : Fin K, ∀ e : E, ∃ m' : Fin K, τ e '' P m ⊆ P m')) →
          IsDisjointPartitionCongruence K τ
            (fun q s ↦ (epsAcceptable A (benchmarkRegret A hA (loss q)) ε s : Set Act)) P)) := by
  classical
  refine ⟨?_, ?_⟩
  · rintro C_q P ⟨hcov, _, hact, hpush⟩
    have hex_m : ∀ s : S, ∃ m : Fin K, s ∈ P m := fun s ↦
      Set.mem_iUnion.mp (by rw [hcov]; trivial)
    let m₀ : S → Fin K := fun s ↦ Classical.choose (hex_m s)
    let δ : Fin K → E → Option (Fin K) := fun m e ↦ some (Classical.choose (hpush m e))
    have hex_d : ∃ d : Fin K → Q → Act,
        IsValidPartialController Set.univ (fun e s ↦ some (τ e s)) C_q ⟨m₀, δ, d⟩ := by
      refine (thm2F_3_existential_decoder_reachable_sim_iff
        Set.univ (fun e s ↦ some (τ e s)) C_q m₀ δ).mpr ?_
      refine ⟨fun s m ↦ s ∈ P m, ?_, ?_, ?_, ?_⟩
      · intro s _ _
        exact mem_reachableDomain_of_init (Set.mem_univ s)
      · intro s _
        exact Classical.choose_spec (hex_m s)
      · intro m q ⟨s, hs⟩
        exact hact m q ⟨s, hs⟩
      · intro s m e s' hs hstep
        simp only [Option.some.injEq] at hstep
        subst hstep
        exact ⟨Classical.choose (hpush m e), rfl,
          Classical.choose_spec (hpush m e) ⟨s, hs, rfl⟩⟩
    rcases hex_d with ⟨d, hd⟩
    exact ⟨⟨m₀, δ, d⟩, hd⟩
  · rintro A hA loss ε hfeas P ⟨hcov, hdisj, hval_eq, hpush⟩
    refine ⟨hcov, hdisj, ?_, hpush⟩
    intro m q ⟨s₀, hs₀⟩
    rcases hfeas q s₀ with ⟨a₀, ha₀A, ha₀_reg⟩
    refine ⟨a₀, Set.mem_iInter₂.mpr fun s hs ↦ ?_⟩
    have hloss_eq : loss q s = loss q s₀ := by
      funext a
      exact (hval_eq m s₀ hs₀ s hs q a).symm
    have hreg_eq : benchmarkRegret A hA (loss q) s a₀ = benchmarkRegret A hA (loss q) s₀ a₀ := by
      unfold benchmarkRegret
      rw [hloss_eq]
    simp only [Finset.mem_coe, epsAcceptable, Finset.mem_filter]
    exact ⟨ha₀A, by linarith⟩

/-- Eq. (4.1p)'s hierarchy on the exact reachable domain of a partial transition
system. Undefined transitions impose no image constraint. Empty blocks are allowed. -/
theorem thm2F_3_partial_reachable_hierarchy_cov_le_part_le_resp
    {S E Q Act : Type*} [Nonempty Act] (K : ℕ) (hK : 0 < K)
    (S₀ : Set S) (τ : E → S → Option S) :
    (∀ (C_q : Q → S → Set Act) (P : Fin K → Set S),
      (⋃ m, P m) = reachableDomain S₀ τ →
      (∀ m q, (P m).Nonempty → (⋂ s ∈ P m, C_q q s).Nonempty) →
      (∀ m e, ∃ m', {s' | ∃ s ∈ P m ∩ reachableDomain S₀ τ, τ e s = some s'} ⊆ P m') →
      ∃ 𝒞 : PartialOnlineController S E Q Act K, IsValidPartialController S₀ τ C_q 𝒞) ∧
    (∀ (A : Finset Act) (hA : A.Nonempty) (loss : Q → S → Act → ℝ) (ε : ℝ)
      (P : Fin K → Set S),
      (∀ q s, s ∈ reachableDomain S₀ τ →
        ∃ a ∈ A, benchmarkRegret A hA (loss q) s a ≤ ε) →
      (⋃ m, P m) = reachableDomain S₀ τ →
      (∀ m, ∀ x ∈ P m, ∀ y ∈ P m, ∀ q a, loss q x a = loss q y a) →
      ∀ m q, (P m).Nonempty →
        (⋂ s ∈ P m, (epsAcceptable A (benchmarkRegret A hA (loss q)) ε s : Set Act)).Nonempty) := by
  classical
  refine ⟨?_, ?_⟩
  · intro C_q P hcov hact hpush
    have hblock m : P m ⊆ reachableDomain S₀ τ := by
      intro s hs
      rw [← hcov]
      exact Set.mem_iUnion.mpr ⟨m, hs⟩
    have hchoose s (hs : s ∈ reachableDomain S₀ τ) : ∃ m, s ∈ P m :=
      Set.mem_iUnion.mp (hcov.symm ▸ hs)
    let init : S → Fin K := fun s ↦ if hs : s ∈ reachableDomain S₀ τ then
        Classical.choose (hchoose s hs) else ⟨0, hK⟩
    let step : Fin K → E → Option (Fin K) := fun m e ↦ some (Classical.choose (hpush m e))
    obtain ⟨dec, hdec⟩ := (thm2F_3_existential_decoder_reachable_sim_iff S₀ τ C_q init step).mpr
        ⟨fun s m ↦ s ∈ P m, fun s m hs ↦ hblock m hs,
          (by
            intro s hs
            have hr : s ∈ reachableDomain S₀ τ := mem_reachableDomain_of_init hs
            simpa [init, hr] using Classical.choose_spec (hchoose s hr)),
          fun m q hs ↦ hact m q hs,
          (by
            intro s m e s' hs hstep
            exact ⟨Classical.choose (hpush m e), rfl,
              Classical.choose_spec (hpush m e) ⟨s, ⟨hs, hblock m hs⟩, hstep⟩⟩)⟩
    exact ⟨⟨init, step, dec⟩, hdec⟩
  · intro A hA loss ε P hfeas hcov hval m q hne
    rcases hne with ⟨s₀, hs₀⟩
    have hr : s₀ ∈ reachableDomain S₀ τ := by
      rw [← hcov]
      exact Set.mem_iUnion.mpr ⟨m, hs₀⟩
    rcases hfeas q s₀ hr with ⟨a, ha, hreg⟩
    refine ⟨a, Set.mem_iInter₂.mpr fun s hs ↦ ?_⟩
    have heq : loss q s = loss q s₀ := funext fun a' ↦ hval m s hs s₀ hs₀ q a'
    simp only [Finset.mem_coe, epsAcceptable, Finset.mem_filter]
    exact ⟨ha, by simpa [benchmarkRegret, heq] using hreg⟩

/-- Suboptimal-loss separation family of size `2^d`: `2^d` states under identity transition sharing
unique `0`-loss optimal action `false` (`a`) and pairwise distinct suboptimal action `true` (`b`)
losses `(1 / 2)^(s + 1) ∈ (0, 1/2]` (Vol. I §3.4 & Vol. III §C.7). -/
noncomputable def respSepLoss (d : ℕ) (s : Fin (2 ^ d)) (act : Bool) : ℝ :=
  match act with
  | false => 0
  | true  => ((1 : ℝ) / 2) ^ (s.1 + 1)

/-- **Theorem 2F(3b) (`K_part = 1 < 2^d = K_resp` Suboptimal-Response Separation Family,
Vol. I §3.4 & Vol. III §C.7)**:
On `Fin (2^d)` with identity transitions and `respSepLoss d`:
1. Every state has unique `0`-loss optimal action `{false}`, so the `1`-block partition `{Set.univ}`
   is a valid disjoint-partition congruence (`K_part = 1`);
2. Distinct states have strictly distinct suboptimal losses `respSepLoss d s true`, forcing every
   `K`-block value-response congruence partition to have singleton nonempty blocks and `2 ^ d ≤ K`
   (attained at `K = 2 ^ d`, so `K_part = 1 < 2 ^ d = K_resp` for all `d ≥ 1`). -/
theorem thm2F_3_value_response_separation_one_lt_two_pow_d (d : ℕ) :
    let accept0 : Unit → Fin (2 ^ d) → Set Bool :=
      fun _ s ↦ {act | respSepLoss d s act = 0}
    (∀ s : Fin (2 ^ d), accept0 () s = {false}) ∧
      IsDisjointPartitionCongruence 1 (fun (_ : Unit) (s : Fin (2 ^ d)) ↦ s)
        accept0 (fun _ ↦ Set.univ) ∧
      IsValueResponsePartition (2 ^ d) (fun (_ : Unit) (s : Fin (2 ^ d)) ↦ s)
        (respSepLoss d) (fun m ↦ {m}) ∧
      (∀ (K : ℕ) (P : Fin K → Set (Fin (2 ^ d))),
        IsValueResponsePartition K (fun (_ : Unit) (s : Fin (2 ^ d)) ↦ s) (respSepLoss d) P →
        2 ^ d ≤ K) ∧
      (1 ≤ d → 1 < 2 ^ d) := by
  intro accept0
  have hacc_eq : ∀ s : Fin (2 ^ d), accept0 () s = {false} := by
    intro s
    ext act
    cases act with
    | false => simp [accept0, respSepLoss]
    | true =>
      simp only [accept0, Set.mem_ofPred_eq, respSepLoss, Set.mem_singleton_iff,
        Bool.true_eq_false, iff_false]
      have hpos : (0 : ℝ) < ((1 : ℝ) / 2) ^ (s.1 + 1) := by positivity
      exact ne_of_gt hpos
  have hpart1 :
      IsDisjointPartitionCongruence 1 (fun (_ : Unit) (s : Fin (2 ^ d)) ↦ s)
        accept0 (fun _ ↦ Set.univ) := by
    refine ⟨?_, ?_, ?_, ?_⟩
    · ext s; simp
    · intro m₁ m₂ hne
      exact absurd (Subsingleton.elim m₁ m₂) hne
    · intro _ _ _
      refine ⟨false, Set.mem_iInter₂.mpr fun s _ ↦ ?_⟩
      rw [hacc_eq s]
      exact Set.mem_singleton false
    · intro _ _
      exact ⟨0, fun _ _ ↦ trivial⟩
  have hresp_att :
      IsValueResponsePartition (2 ^ d) (fun (_ : Unit) (s : Fin (2 ^ d)) ↦ s)
        (respSepLoss d) (fun m ↦ {m}) := by
    refine ⟨?_, ?_, ?_, ?_⟩
    · ext s; simp
    · intro m₁ m₂ hne
      rw [Set.disjoint_singleton]
      exact hne
    · intro m x hx y hy a
      rw [Set.mem_singleton_iff] at hx hy
      rw [hx, hy]
    · intro m _
      refine ⟨m, ?_⟩
      rintro y ⟨x, hx, rfl⟩
      exact hx
  have hinj_loss : Function.Injective (fun s : Fin (2 ^ d) ↦ respSepLoss d s true) := by
    have hstrict_anti : ∀ {a b : ℕ}, a < b →
        (((1 : ℝ) / 2) ^ (b + 1)) < (((1 : ℝ) / 2) ^ (a + 1)) := by
      intro a b hab
      exact pow_lt_pow_right_of_lt_one₀ (by norm_num) (by norm_num) (by omega)
    intro s₁ s₂ hEq
    dsimp only [respSepLoss] at hEq
    by_contra hne
    have hval_ne : s₁.1 ≠ s₂.1 := fun h ↦ hne (Fin.ext h)
    rcases lt_trichotomy s₁.1 s₂.1 with hlt | hEq' | hgt
    · exact ne_of_gt (hstrict_anti hlt) hEq
    · exact hval_ne hEq'
    · exact ne_of_lt (hstrict_anti hgt) hEq
  have hresp_lb :
      ∀ (K : ℕ) (P : Fin K → Set (Fin (2 ^ d))),
        IsValueResponsePartition K (fun (_ : Unit) (s : Fin (2 ^ d)) ↦ s) (respSepLoss d) P →
        2 ^ d ≤ K := by
    rintro K P ⟨hcov, _, hloss_eq, _⟩
    have hex_m : ∀ s : Fin (2 ^ d), ∃ m : Fin K, s ∈ P m := fun s ↦
      Set.mem_iUnion.mp (by rw [hcov]; trivial)
    let pick : Fin (2 ^ d) → Fin K := fun s ↦ Classical.choose (hex_m s)
    have hinj : Function.Injective pick := by
      intro s₁ s₂ hEq
      have h1 : s₁ ∈ P (pick s₁) := Classical.choose_spec (hex_m s₁)
      have h2 : s₂ ∈ P (pick s₁) := hEq ▸ Classical.choose_spec (hex_m s₂)
      exact hinj_loss (hloss_eq (pick s₁) s₁ h1 s₂ h2 true)
    calc 2 ^ d
        = Fintype.card (Fin (2 ^ d)) := (Fintype.card_fin (2 ^ d)).symm
      _ ≤ Fintype.card (Fin K) := Fintype.card_le_of_injective pick hinj
      _ = K := Fintype.card_fin K
  refine ⟨hacc_eq, hpart1, hresp_att, hresp_lb, fun hd ↦ ?_⟩
  calc 1 = 2 ^ 0 := rfl
    _ < 2 ^ d := Nat.pow_lt_pow_right (by decide) (by omega)

/-- **Theorem 2F(3c) (Fixed-Width Register Bit-Width Identity: `Nat.clog 2 (2^d) = d` vs
`Nat.clog 2 (3^d) = ⌈d log₂ 3⌉₊`, Vol. I §3.4 & Vol. III §C.7)**:
While automaton state counts exhibit the exponential `(3/2)^d` separation `2^d` vs `3^d`,
fixed-width binary state registers use `Nat.clog 2 (2^d) = d` bits vs
`Nat.clog 2 (3^d) = ⌈(d : ℝ) * log2 3⌉₊` bits (linear constant-ratio separation
`d < Nat.clog 2 (3^d) ≤ 2 * d` for all `d ≥ 1`). -/
theorem c65a_register_bitwidth_clog_relation (d : ℕ) :
    Nat.clog 2 (2 ^ d) = d ∧
      Nat.clog 2 (3 ^ d) = ⌈(d : ℝ) * log2 3⌉₊ ∧
      (1 ≤ d → d < Nat.clog 2 (3 ^ d)) ∧
      Nat.clog 2 (3 ^ d) ≤ 2 * d := by
  have hclog2 : Nat.clog 2 (2 ^ d) = d := Nat.clog_pow 2 d one_lt_two
  have hclog3_le_2d : Nat.clog 2 (3 ^ d) ≤ 2 * d := by
    rw [Nat.clog_le_iff_le_pow one_lt_two, Nat.pow_mul]
    exact Nat.pow_le_pow_left (by decide) d
  have hclog3_gt_d : 1 ≤ d → d < Nat.clog 2 (3 ^ d) := by
    intro hd
    rw [Nat.lt_clog_iff_pow_lt one_lt_two]
    exact c65a_exponential_gap_two_pow_lt_three_pow hd
  have hclog3_eq : Nat.clog 2 (3 ^ d) = ⌈(d : ℝ) * log2 3⌉₊ := by
    by_cases hd0 : d = 0
    · subst hd0
      simp
    · have hd1 : 1 ≤ d := by omega
      let k := Nat.clog 2 (3 ^ d)
      have hk_pos : 0 < k := lt_trans (Nat.pos_of_ne_zero hd0) (hclog3_gt_d hd1)
      have h3_le : 3 ^ d ≤ 2 ^ k := (Nat.clog_le_iff_le_pow one_lt_two).mp le_rfl
      have h2_lt : 2 ^ (k - 1) < 3 ^ d :=
        (Nat.lt_clog_iff_pow_lt one_lt_two).mp (Nat.sub_lt hk_pos Nat.one_pos)
      have h3_pos : (0 : ℝ) < (3 : ℝ) ^ d := by positivity
      have h2km1_pos : (0 : ℝ) < (2 : ℝ) ^ (k - 1) := by positivity
      apply le_antisymm
      · have h2_lt_r : (2 : ℝ) ^ (k - 1) < (3 : ℝ) ^ d := by exact_mod_cast h2_lt
        have hln_lt := Real.log_lt_log h2km1_pos h2_lt_r
        rw [Real.log_pow, Real.log_pow] at hln_lt
        have hdiv_lt : ((k - 1 : ℕ) : ℝ) < (d : ℝ) * log2 3 := by
          unfold log2
          have h1 := (div_lt_div_iff_of_pos_right log_two_pos).mpr hln_lt
          rw [mul_div_cancel_right₀ _ (ne_of_gt log_two_pos)] at h1
          linarith [show (d : ℝ) * Real.log 3 / Real.log 2 =
            (d : ℝ) * (Real.log 3 / Real.log 2) by ring]
        have hceil_ge : (k - 1) + 1 ≤ ⌈(d : ℝ) * log2 3⌉₊ := succ_le_ceil_of_lt hdiv_lt
        omega
      · apply Nat.ceil_le.mpr
        have h3_le_r : (3 : ℝ) ^ d ≤ (2 : ℝ) ^ k := by exact_mod_cast h3_le
        have hln_le := Real.log_le_log h3_pos h3_le_r
        rw [Real.log_pow, Real.log_pow] at hln_le
        unfold log2
        have h1 := div_le_div_of_nonneg_right hln_le log_two_pos.le
        rw [mul_div_cancel_right₀ _ (ne_of_gt log_two_pos)] at h1
        linarith [show (d : ℝ) * Real.log 3 / Real.log 2 =
          (d : ℝ) * (Real.log 3 / Real.log 2) by ring]
  exact ⟨hclog2, hclog3_eq, hclog3_gt_d, hclog3_le_2d⟩

end Theorem2F3

/-! ## §4. Theorem 2G(1) & Counterexamples C66(a)–(b): Reference-Count Boundary & Sealing Inclusion -/

section Theorem2G1

/-- Exact factorization through integer counts is constancy on equal-count fibers. -/
theorem thm2G_1_factors_through_count_iff {S A : Type*} [Nonempty A]
    (c : S → ℕ) (q : S → A) :
    (∃ f : ℕ → A, q = f ∘ c) ↔ ∀ s t, c s = c t → q s = q t := by
  classical
  constructor
  · rintro ⟨f, rfl⟩ s t h
    simp [h]
  · intro h
    let f : ℕ → A := fun n ↦ if hn : ∃ s, c s = n then
      q (Classical.choose hn) else Classical.arbitrary A
    refine ⟨f, funext fun s ↦ ?_⟩
    have hs : ∃ t, c t = c s := ⟨s, rfl⟩
    simpa [f, hs] using h s (Classical.choose hs) (Classical.choose_spec hs).symm

/-- Boolean existence retains the zero fiber and merges every positive count. -/
theorem thm2G_1_factors_through_existence_iff {S A : Type*} [Nonempty A]
    (c : S → ℕ) (q : S → A) :
    (∃ f : Bool → A, q = fun s ↦ f (decide (0 < c s))) ↔
      (∀ s t, c s = 0 → c t = 0 → q s = q t) ∧
      (∀ s t, 0 < c s → 0 < c t → q s = q t) := by
  classical
  constructor
  · rintro ⟨f, rfl⟩
    exact ⟨fun s t hs ht ↦ by simp [hs, ht], fun s t hs ht ↦ by simp [hs, ht]⟩
  · rintro ⟨hz, hp⟩
    let f : Bool → A := fun b ↦ if hb : ∃ s, decide (0 < c s) = b then
      q (Classical.choose hb) else Classical.arbitrary A
    refine ⟨f, funext fun s ↦ ?_⟩
    have hs : ∃ t, decide (0 < c t) = decide (0 < c s) := ⟨s, rfl⟩
    have ht := Classical.choose_spec hs
    dsimp only [f]
    rw [dite_eq_left hs]
    by_cases hc : 0 < c s
    · exact hp s (Classical.choose hs) hc (by simpa [hc] using ht)
    · apply hz s (Classical.choose hs) (by omega)
      have : ¬ 0 < c (Classical.choose hs) := by simpa [hc] using ht
      omega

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

/-- Uniform prior `Pr(H = h) = 1 / 2` (`1 : 1` prior odds) for Counterexample C66(a). -/
noncomputable def c66aPriorProb (_ : Bool) : ℝ :=
  (1 : ℝ) / 2

/-- Base binary sensor likelihood `Pr(X_i = b | H = h)` with positive-report likelihood ratio
`(2 / 3) / (1 / 3) = 2 : 1` for Counterexample C66(a). -/
noncomputable def c66aSensorProb (h b : Bool) : ℝ :=
  match h, b with
  | true, true   => (2 : ℝ) / 3
  | true, false  => (1 : ℝ) / 3
  | false, true  => (1 : ℝ) / 3
  | false, false => (2 : ℝ) / 3

/-- Normalized joint probability `Pr(H = h, X_0 = x_0, X_1 = x_1)` over two conditionally
independent sensors given `H = h`. -/
noncomputable def c66aJointProb (h x₀ x₁ : Bool) : ℝ :=
  c66aPriorProb h * c66aSensorProb h x₀ * c66aSensorProb h x₁

/-- Source-attributed binary report `(srcId, reportedBit)` (`srcId = false` for source `0`,
`srcId = true` for source `1`). -/
abbrev C66aReport : Type := Bool × Bool

/-- Positive citation count `c` of an observation history (number of `reportedBit = true` entries). -/
def c66aPosCitationCount (hist : List C66aReport) : ℕ :=
  (hist.filter fun r ↦ r.2).length

/-- Consistency of latent sensor realizations `(x₀, x₁)` with source-attributed report history. -/
def c66aConsistent (x₀ x₁ : Bool) (hist : List C66aReport) : Bool :=
  hist.all fun r ↦ ((if r.1 then x₁ else x₀) == r.2)

/-- Exact joint probability `Pr(H = h ∧ hist)` marginalized over latent sensor realizations. -/
noncomputable def c66aHistoryJointProb (h : Bool) (hist : List C66aReport) : ℝ :=
  ∑ x₀ : Bool, ∑ x₁ : Bool,
    if c66aConsistent x₀ x₁ hist then c66aJointProb h x₀ x₁ else 0

/-- Exact Bayesian posterior odds `Pr(H = true | hist) / Pr(H = false | hist)`. -/
noncomputable def c66aPosteriorOdds (hist : List C66aReport) : ℝ :=
  c66aHistoryJointProb true hist / c66aHistoryJointProb false hist

/-- History A: two conditionally independent positive citations from distinct sources `0` and `1`. -/
def c66aHistIndep : List C66aReport :=
  [(false, true), (true, true)]

/-- History B: two verbatim duplicate positive citations quoting the single source `0`. -/
def c66aHistDup : List C66aReport :=
  [(false, true), (false, true)]

/-- **Counterexample C66(a), Part 2 (Same-Count Provenance Posterior-Odds Separation,
Vol. I §3.4 & Vol. IV Table C66(a))**:
Under uniform prior odds `1 : 1` and normalized base sensor likelihood ratio `2 : 1`:
1. `c66aJointProb` is a valid normalized joint probability distribution (`∑_{h, x₀, x₁} = 1`);
2. History A (two independent sources) and History B (two verbatim duplicate reports of one source)
   have the **exact same positive citation count `c = 2`**;
3. Yet History A has true Bayesian posterior odds `4` while History B has true Bayesian posterior
   odds `2`, so **no count-only decoder `g : ℕ → ℝ` can simultaneously output the true posterior
   odds on both histories**. -/
theorem c66a_same_count_provenance_odds_separation :
    (∀ h x₀ x₁ : Bool, 0 ≤ c66aJointProb h x₀ x₁) ∧
      (∑ h : Bool, ∑ x₀ : Bool, ∑ x₁ : Bool, c66aJointProb h x₀ x₁) = 1 ∧
      c66aPriorProb true / c66aPriorProb false = 1 ∧
      c66aSensorProb true true / c66aSensorProb false true = 2 ∧
      c66aPosCitationCount c66aHistIndep = 2 ∧
      c66aPosCitationCount c66aHistDup = 2 ∧
      c66aPosteriorOdds c66aHistIndep = 4 ∧
      c66aPosteriorOdds c66aHistDup = 2 ∧
      ¬ (∃ g : ℕ → ℝ,
          g (c66aPosCitationCount c66aHistIndep) = c66aPosteriorOdds c66aHistIndep ∧
          g (c66aPosCitationCount c66aHistDup) = c66aPosteriorOdds c66aHistDup) := by
  have hnn : ∀ h x₀ x₁ : Bool, 0 ≤ c66aJointProb h x₀ x₁ := by
    intro h x₀ x₁
    cases h <;> cases x₀ <;> cases x₁ <;>
      dsimp [c66aJointProb, c66aPriorProb, c66aSensorProb] <;> norm_num
  have hnorm : (∑ h : Bool, ∑ x₀ : Bool, ∑ x₁ : Bool, c66aJointProb h x₀ x₁) = 1 := by
    simp [c66aJointProb, c66aPriorProb, c66aSensorProb]
    norm_num
  have hprior : c66aPriorProb true / c66aPriorProb false = 1 := by
    dsimp [c66aPriorProb]; norm_num
  have hlr : c66aSensorProb true true / c66aSensorProb false true = 2 := by
    dsimp [c66aSensorProb]; norm_num
  have hcA : c66aPosCitationCount c66aHistIndep = 2 := by decide
  have hcB : c66aPosCitationCount c66aHistDup = 2 := by decide
  have hoddsA : c66aPosteriorOdds c66aHistIndep = 4 := by
    simp [c66aPosteriorOdds, c66aHistoryJointProb, c66aConsistent,
      c66aHistIndep, c66aJointProb, c66aPriorProb, c66aSensorProb]
    norm_num
  have hoddsB : c66aPosteriorOdds c66aHistDup = 2 := by
    simp [c66aPosteriorOdds, c66aHistoryJointProb, c66aConsistent,
      c66aHistDup, c66aJointProb, c66aPriorProb, c66aSensorProb]
    norm_num
  refine ⟨hnn, hnorm, hprior, hlr, hcA, hcB, hoddsA, hoddsB, ?_⟩
  rintro ⟨g, hgA, hgB⟩
  rw [hcA, hoddsA] at hgA
  rw [hcB, hoddsB] at hgB
  linarith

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

/-! ### Explicit Dual-Zone Pinned CEGAR Transition Machine & `N_exclude` vs `N_verify` Separation -/

/-- Paid verifier response on a candidate counterexample `ω ∈ A \ Q` (Vol. I §3.4 Theorem 2G(2)). -/
inductive CEGARVerifyReply (W : Type*)
  | trueCounterexample (ω : W) : CEGARVerifyReply W
  | excludeClause      (D : Finset W) : CEGARVerifyReply W
  deriving DecidableEq

/-- Explicit terminal outcomes of the Dual-Zone Pinned CEGAR state machine. -/
inductive PinnedCEGAROutcome (W : Type*)
  | certified            : PinnedCEGAROutcome W
  | refuted              (ω : W) : PinnedCEGAROutcome W
  | pinCapacityExhausted : PinnedCEGAROutcome W
  deriving DecidableEq

/-- Effective sound outer envelope `A₀ ∩ ⋂_{D ∈ pins} D` formed by frozen initial base envelope
`A₀` and the pinned active-obligation clause list `pins`. -/
def pinnedEnvelope {W : Type*} [DecidableEq W]
    (A₀ : Finset W) (pins : List (Finset W)) : Finset W :=
  pins.foldr (fun D acc ↦ acc ∩ D) A₀

@[simp]
lemma pinnedEnvelope_nil {W : Type*} [DecidableEq W] (A₀ : Finset W) :
    pinnedEnvelope A₀ [] = A₀ := rfl

@[simp]
lemma pinnedEnvelope_cons {W : Type*} [DecidableEq W]
    (A₀ D : Finset W) (pins : List (Finset W)) :
    pinnedEnvelope A₀ (D :: pins) = pinnedEnvelope A₀ pins ∩ D := rfl

/-- Soundness contract of the paid counterexample verifier against true compatible world set `Ω`
and target property `Q`. -/
def SoundCEGARVerifier {W : Type*} [DecidableEq W] (Ω Q : Finset W)
    (verify : W → CEGARVerifyReply W) : Prop :=
  ∀ ω : W, ω ∉ Q →
    match verify ω with
    | .trueCounterexample ω' => ω' ∈ Ω \ Q
    | .excludeClause D => Ω ⊆ D ∧ ω ∉ D

/-- Validity of a candidate counterexample selector picking `ω ∈ A \ Q` whenever `¬ (A ⊆ Q)`. -/
def ValidCEGARSelector {W : Type*} [DecidableEq W] (Q : Finset W)
    (pick : (A : Finset W) → ¬ (A ⊆ Q) → W) : Prop :=
  ∀ (A : Finset W) (h : ¬ (A ⊆ Q)), pick A h ∈ A \ Q

/-- Canonical candidate counterexample selector on any `[DecidableEq W]`. -/
noncomputable def canonicalCEGARSelector {W : Type*} [DecidableEq W] (Q : Finset W)
    (A : Finset W) (h : ¬ (A ⊆ Q)) : W :=
  open Classical in
  (Finset.sdiff_nonempty.mpr h).choose

lemma validCEGARSelector_canonical {W : Type*} [DecidableEq W] (Q : Finset W) :
    ValidCEGARSelector Q (canonicalCEGARSelector Q) := by
  intro A h
  classical
  exact (Finset.sdiff_nonempty.mpr h).choose_spec

/-- Dual-Zone Pinned CEGAR machine state preserving frozen base envelope `A₀`, pinned clause array
`pins` of capacity `M_pin`, terminal status, spurious-exclusion counter `nExclude`, and paid
verifier-call counter `nVerify`. -/
structure PinnedCEGARState (W : Type*) where
  A₀       : Finset W
  pins     : List (Finset W)
  status   : Option (PinnedCEGAROutcome W)
  nExclude : ℕ
  nVerify  : ℕ
  deriving DecidableEq

/-- Initial Dual-Zone Pinned CEGAR machine state at base envelope `A₀` with empty pin kernel `[]`. -/
def initPinnedCEGARState {W : Type*} (A₀ : Finset W) : PinnedCEGARState W :=
  { A₀ := A₀, pins := [], status := none, nExclude := 0, nVerify := 0 }

/-- Single transition step of the Dual-Zone Pinned CEGAR machine with pin capacity `M_pin`. -/
def pinnedCEGARStep {W : Type*} [DecidableEq W]
    (Q : Finset W) (M_pin : ℕ)
    (pick : (A : Finset W) → ¬ (A ⊆ Q) → W)
    (verify : W → CEGARVerifyReply W)
    (st : PinnedCEGARState W) : PinnedCEGARState W :=
  match st.status with
  | some _ => st
  | none =>
    let A := pinnedEnvelope st.A₀ st.pins
    if hcert : A ⊆ Q then
      { st with status := some .certified }
    else if _hcap : st.pins.length < M_pin then
      let ω := pick A hcert
      match verify ω with
      | .trueCounterexample ω' =>
          { st with status := some (.refuted ω'), nVerify := st.nVerify + 1 }
      | .excludeClause D =>
          { st with
            pins := D :: st.pins
            nExclude := st.nExclude + 1
            nVerify := st.nVerify + 1 }
    else
      { st with status := some .pinCapacityExhausted }

/-- Step-indexed trajectory `j ↦ st_j` of the Dual-Zone Pinned CEGAR machine from `A₀`. -/
def pinnedCEGARTrace {W : Type*} [DecidableEq W]
    (A₀ Q : Finset W) (M_pin : ℕ)
    (pick : (A : Finset W) → ¬ (A ⊆ Q) → W)
    (verify : W → CEGARVerifyReply W) : ℕ → PinnedCEGARState W
  | 0 => initPinnedCEGARState A₀
  | j + 1 => pinnedCEGARStep Q M_pin pick verify (pinnedCEGARTrace A₀ Q M_pin pick verify j)

lemma pinnedCEGARTrace_master_invariant {W : Type*} [DecidableEq W]
    {Ω A₀ Q : Finset W} (h0 : Ω ⊆ A₀) (M_pin : ℕ)
    {pick : (A : Finset W) → ¬ (A ⊆ Q) → W} (hpick : ValidCEGARSelector Q pick)
    {verify : W → CEGARVerifyReply W} (hver : SoundCEGARVerifier Ω Q verify) :
    ∀ j : ℕ,
      let st := pinnedCEGARTrace A₀ Q M_pin pick verify j
      let st_nxt := pinnedCEGARTrace A₀ Q M_pin pick verify (j + 1)
      let A := pinnedEnvelope A₀ st.pins
      st.A₀ = A₀ ∧
      Ω ⊆ A ∧
      pinnedEnvelope A₀ st_nxt.pins ⊆ A ∧
      st.pins.length = st.nExclude ∧
      st.nExclude ≤ M_pin ∧
      (A \ Ω).card + st.nExclude ≤ (A₀ \ Ω).card ∧
      match st.status with
      | none => st.nVerify = st.nExclude ∧ j = st.nExclude
      | some .certified => st.nVerify = st.nExclude ∧ A ⊆ Q
      | some (.refuted ω) => st.nVerify = st.nExclude + 1 ∧ ω ∈ Ω \ Q
      | some .pinCapacityExhausted =>
          st.nVerify = st.nExclude ∧ st.pins.length = M_pin ∧ ¬ (A ⊆ Q) := by
  have hstep_sub : ∀ st : PinnedCEGARState W,
      pinnedEnvelope A₀ (pinnedCEGARStep Q M_pin pick verify st).pins ⊆
        pinnedEnvelope A₀ st.pins := by
    intro st
    dsimp only [pinnedCEGARStep]
    cases st.status with
    | some _ => exact Finset.Subset.rfl
    | none =>
      dsimp only
      split_ifs with hcert _
      · exact Finset.Subset.rfl
      · cases verify (pick (pinnedEnvelope st.A₀ st.pins) hcert) with
        | trueCounterexample _ => exact Finset.Subset.rfl
        | excludeClause D =>
          dsimp only [pinnedEnvelope_cons]
          exact Finset.inter_subset_left
      · exact Finset.Subset.rfl
  have htrace_sub : ∀ j : ℕ,
      pinnedEnvelope A₀ (pinnedCEGARTrace A₀ Q M_pin pick verify (j + 1)).pins ⊆
        pinnedEnvelope A₀ (pinnedCEGARTrace A₀ Q M_pin pick verify j).pins :=
    fun j ↦ hstep_sub (pinnedCEGARTrace A₀ Q M_pin pick verify j)
  intro j
  induction j with
  | zero =>
    have hsub0 : pinnedEnvelope A₀ (pinnedCEGARTrace A₀ Q M_pin pick verify 1).pins ⊆
        pinnedEnvelope A₀ [] :=
      hstep_sub (initPinnedCEGARState A₀)
    exact ⟨rfl, h0, hsub0, rfl, Nat.zero_le M_pin, le_rfl, rfl, rfl⟩
  | succ j ih =>
    rcases ih with ⟨hA₀, hΩ, _, hlen, hexc_cap, hpot, hstat⟩
    let st := pinnedCEGARTrace A₀ Q M_pin pick verify j
    change st.A₀ = A₀ at hA₀
    change Ω ⊆ pinnedEnvelope A₀ st.pins at hΩ
    change st.pins.length = st.nExclude at hlen
    change st.nExclude ≤ M_pin at hexc_cap
    change (pinnedEnvelope A₀ st.pins \ Ω).card + st.nExclude ≤ (A₀ \ Ω).card at hpot
    change (match st.status with
      | none => st.nVerify = st.nExclude ∧ j = st.nExclude
      | some .certified => st.nVerify = st.nExclude ∧ pinnedEnvelope A₀ st.pins ⊆ Q
      | some (.refuted ω) => st.nVerify = st.nExclude + 1 ∧ ω ∈ Ω \ Q
      | some .pinCapacityExhausted => st.nVerify = st.nExclude ∧
          st.pins.length = M_pin ∧ ¬ (pinnedEnvelope A₀ st.pins ⊆ Q)) at hstat
    have hnxt_eq : pinnedCEGARTrace A₀ Q M_pin pick verify (j + 1) =
        pinnedCEGARStep Q M_pin pick verify st := rfl
    cases hst_status : st.status with
    | some out =>
      rw [hst_status] at hstat
      have hfix : pinnedCEGARStep Q M_pin pick verify st = st := by
        dsimp only [pinnedCEGARStep]
        rw [hst_status]
      have hfix2 : pinnedCEGARTrace A₀ Q M_pin pick verify (j + 2) = st := by
        change pinnedCEGARStep Q M_pin pick verify
          (pinnedCEGARStep Q M_pin pick verify st) = st
        rw [hfix, hfix]
      rw [hnxt_eq, hfix, hfix2]
      refine ⟨hA₀, hΩ, Finset.Subset.rfl, hlen, hexc_cap, hpot, ?_⟩
      rw [hst_status]
      cases out <;> exact hstat
    | none =>
      rw [hst_status] at hstat
      rcases hstat with ⟨hv_eq_e, hj_eq_e⟩
      let A := pinnedEnvelope A₀ st.pins
      change (A \ Ω).card + st.nExclude ≤ (A₀ \ Ω).card at hpot
      have hA_eq : pinnedEnvelope st.A₀ st.pins = A := by rw [hA₀]
      have hstep_def : pinnedCEGARStep Q M_pin pick verify st =
          (if hcert : pinnedEnvelope st.A₀ st.pins ⊆ Q then
            { st with status := some .certified }
          else if _hcap : st.pins.length < M_pin then
            match verify (pick (pinnedEnvelope st.A₀ st.pins) hcert) with
            | .trueCounterexample ω' =>
                { st with status := some (.refuted ω'), nVerify := st.nVerify + 1 }
            | .excludeClause D =>
                { st with
                  pins := D :: st.pins
                  nExclude := st.nExclude + 1
                  nVerify := st.nVerify + 1 }
          else
            { st with status := some .pinCapacityExhausted }) := by
        simp only [pinnedCEGARStep, hst_status]
      by_cases hcert : pinnedEnvelope st.A₀ st.pins ⊆ Q
      · have hst1 : pinnedCEGARTrace A₀ Q M_pin pick verify (j + 1) =
            { st with status := some .certified } := by
          rw [hnxt_eq, hstep_def, dite_eq_left hcert]
        have hst2_sub := htrace_sub (j + 1)
        rw [hst1] at hst2_sub ⊢
        refine ⟨hA₀, hΩ, hst2_sub, hlen, hexc_cap, hpot, hv_eq_e, ?_⟩
        rwa [hA_eq] at hcert
      · by_cases hcap : st.pins.length < M_pin
        · let ω := pick (pinnedEnvelope st.A₀ st.pins) hcert
          have hω_mem : ω ∈ A \ Q := by
            have hm := hpick (pinnedEnvelope st.A₀ st.pins) hcert
            change ω ∈ pinnedEnvelope st.A₀ st.pins \ Q at hm
            rwa [hA_eq] at hm
          rcases Finset.mem_sdiff.mp hω_mem with ⟨hωA, hω_notQ⟩
          have hv_sound := hver ω hω_notQ
          cases hrep : verify ω with
          | trueCounterexample ω' =>
            rw [hrep] at hv_sound
            have hst1 : pinnedCEGARTrace A₀ Q M_pin pick verify (j + 1) =
                { st with status := some (.refuted ω'), nVerify := st.nVerify + 1 } := by
              rw [hnxt_eq, hstep_def, dite_eq_right hcert, dite_eq_left hcap]
              change (match verify ω with
                | .trueCounterexample ω'' => _
                | .excludeClause D => _) = _
              rw [hrep]
            have hst2_sub := htrace_sub (j + 1)
            rw [hst1] at hst2_sub ⊢
            exact ⟨hA₀, hΩ, hst2_sub, hlen, hexc_cap, hpot,
              by change st.nVerify + 1 = st.nExclude + 1; omega, hv_sound⟩
          | excludeClause D =>
            rw [hrep] at hv_sound
            rcases hv_sound with ⟨hΩD, hω_notD⟩
            have hst1 : pinnedCEGARTrace A₀ Q M_pin pick verify (j + 1) =
                { st with
                  pins := D :: st.pins
                  nExclude := st.nExclude + 1
                  nVerify := st.nVerify + 1 } := by
              rw [hnxt_eq, hstep_def, dite_eq_right hcert, dite_eq_left hcap]
              change (match verify ω with
                | .trueCounterexample ω'' => _
                | .excludeClause D' => _) = _
              rw [hrep]
            have hst2_sub := htrace_sub (j + 1)
            have hω_notΩ : ω ∉ Ω := fun hm ↦ hω_notD (hΩD hm)
            have hω_in_diff : ω ∈ A \ Ω := Finset.mem_sdiff.mpr ⟨hωA, hω_notΩ⟩
            have hω_out_nxt : ω ∉ (A ∩ D) \ Ω := by
              intro hm
              exact hω_notD (Finset.mem_inter.mp (Finset.mem_sdiff.mp hm).1).2
            have hins_sub : insert ω ((A ∩ D) \ Ω) ⊆ A \ Ω := by
              intro x hx
              rcases Finset.mem_insert.mp hx with rfl | hx'
              · exact hω_in_diff
              · rcases Finset.mem_sdiff.mp hx' with ⟨hxAD, hxΩ⟩
                exact Finset.mem_sdiff.mpr ⟨(Finset.mem_inter.mp hxAD).1, hxΩ⟩
            have hdrop : ((A ∩ D) \ Ω).card + 1 ≤ (A \ Ω).card := by
              have hc := Finset.card_le_card hins_sub
              rwa [Finset.card_insert_of_notMem hω_out_nxt] at hc
            rw [hst1] at hst2_sub ⊢
            dsimp only [pinnedEnvelope_cons]
            simp only [hst_status]
            refine ⟨hA₀, Finset.subset_inter hΩ hΩD, hst2_sub, ?_, ?_, ?_, ?_, ?_⟩
            · simp [hlen]
            · omega
            · change ((A ∩ D) \ Ω).card + (st.nExclude + 1) ≤ (A₀ \ Ω).card
              omega
            · omega
            · omega
        · have hst1 : pinnedCEGARTrace A₀ Q M_pin pick verify (j + 1) =
              { st with status := some .pinCapacityExhausted } := by
            rw [hnxt_eq, hstep_def, dite_eq_right hcert, dite_eq_right hcap]
          have hst2_sub := htrace_sub (j + 1)
          rw [hst1] at hst2_sub ⊢
          have hlen_eq_cap : st.pins.length = M_pin := by omega
          refine ⟨hA₀, hΩ, hst2_sub, hlen, hexc_cap, hpot, hv_eq_e, hlen_eq_cap, ?_⟩
          rwa [hA_eq] at hcert

/-- **Theorem 2G(2c) (Dual-Zone Pinned CEGAR Machine No-Resurrection, Termination, and
`N_exclude` vs `N_verify` Separation Bounds, Vol. I §3.4 & Vol. III §C.7)**:
Starting from `initPinnedCEGARState A₀` (`Ω ⊆ A₀`) over finite world universe `[Fintype W]` with pin
capacity `M_pin` (WITHOUT assuming `N ≤ M_pin` externally):
1. **No resurrection**: `A_{j+1} ⊆ A_j` and `Ω ⊆ A_j` at every step `j`, so excluded spurious
   worlds never re-enter `A_{j'}` for any `j' ≥ j`;
2. **Valid three-outcome termination**: by step `T_end = min((A₀ \ Ω).card, M_pin) + 1`, the
   machine terminates at `some out` satisfying `.certified → A ⊆ Q`, `.refuted ω → ω ∈ Ω \ Q`,
   or `.pinCapacityExhausted → pins.length = M_pin ∧ ¬ (A ⊆ Q)`;
3. **Exclusion vs verification counts**: at every step `j` (including termination),
   `nExclude ≤ min((A₀ \ Ω).card, M_pin)` (and `≤ Fintype.card W`) and
   `nVerify ≤ min((A₀ \ Ω).card, M_pin) + 1`. -/
theorem thm2G_2_pinned_cegar_machine_bounds {W : Type*} [Fintype W] [DecidableEq W]
    {Ω A₀ Q : Finset W} (h0 : Ω ⊆ A₀) (M_pin : ℕ)
    {pick : (A : Finset W) → ¬ (A ⊆ Q) → W} (hpick : ValidCEGARSelector Q pick)
    {verify : W → CEGARVerifyReply W} (hver : SoundCEGARVerifier Ω Q verify) :
    let trace := pinnedCEGARTrace A₀ Q M_pin pick verify
    let T_end := min (A₀ \ Ω).card M_pin + 1
    (∀ j : ℕ,
      Ω ⊆ pinnedEnvelope A₀ (trace j).pins ∧
      pinnedEnvelope A₀ (trace (j + 1)).pins ⊆ pinnedEnvelope A₀ (trace j).pins ∧
      pinnedEnvelope A₀ (trace j).pins ⊆ Finset.univ) ∧
    (∀ i j : ℕ, i ≤ j → ∀ w : W,
      w ∉ pinnedEnvelope A₀ (trace i).pins → w ∉ pinnedEnvelope A₀ (trace j).pins) ∧
    (∀ j : ℕ,
      (trace j).nExclude ≤ min (A₀ \ Ω).card M_pin ∧
      (trace j).nVerify ≤ min (A₀ \ Ω).card M_pin + 1) ∧
    (∃ out : PinnedCEGAROutcome W,
      (trace T_end).status = some out ∧
      (match out with
        | .certified => pinnedEnvelope A₀ (trace T_end).pins ⊆ Q
        | .refuted ω => ω ∈ Ω \ Q
        | .pinCapacityExhausted =>
            (trace T_end).pins.length = M_pin ∧
              ¬ (pinnedEnvelope A₀ (trace T_end).pins ⊆ Q))) := by
  intro trace T_end
  have hinv := pinnedCEGARTrace_master_invariant h0 M_pin hpick hver
  dsimp only [trace] at *
  have hanti : ∀ i j : ℕ, i ≤ j →
      pinnedEnvelope A₀ (trace j).pins ⊆ pinnedEnvelope A₀ (trace i).pins := by
    intro i j hij
    induction j with
    | zero =>
      have hi0 : i = 0 := by omega
      subst hi0
      exact Finset.Subset.rfl
    | succ j ih =>
      by_cases hij' : i ≤ j
      · exact Finset.Subset.trans (hinv j).2.2.1 (ih hij')
      · have heq : i = j + 1 := by omega
        subst heq
        exact Finset.Subset.rfl
  have hcounts : ∀ j : ℕ,
      (trace j).nExclude ≤ min (A₀ \ Ω).card M_pin ∧
      (trace j).nVerify ≤ min (A₀ \ Ω).card M_pin + 1 := by
    intro j
    rcases hinv j with ⟨_, _, _, _, hexc_cap, hpot, hstat⟩
    have hexc_min : (trace j).nExclude ≤ min (A₀ \ Ω).card M_pin :=
      by
        change (pinnedCEGARTrace A₀ Q M_pin pick verify j).nExclude ≤
          min (A₀ \ Ω).card M_pin
        exact le_min (by omega) hexc_cap
    refine ⟨hexc_min, ?_⟩
    dsimp only [trace] at hexc_min ⊢
    cases hs : (trace j).status with
    | none =>
      rw [hs] at hstat
      dsimp only at hstat
      omega
    | some out =>
      rw [hs] at hstat
      cases out <;> dsimp only at hstat <;> omega
  refine ⟨fun j ↦ ⟨(hinv j).2.1, (hinv j).2.2.1, Finset.subset_univ _⟩,
    fun i j hij w hw hmem ↦ hw (hanti i j hij hmem),
    hcounts, ?_⟩
  have hT_inv := hinv T_end
  have hT_cnt := (hcounts T_end).1
  cases hs : (trace T_end).status with
  | none =>
    exfalso
    have hstat := hT_inv.2.2.2.2.2.2
    rw [hs] at hstat
    dsimp only at hstat
    dsimp only [trace, T_end] at hstat hT_cnt
    omega
  | some out =>
    refine ⟨out, rfl, ?_⟩
    have hstat := hT_inv.2.2.2.2.2.2
    rw [hs] at hstat
    cases out with
    | certified => exact hstat.2
    | refuted ω => exact hstat.2
    | pinCapacityExhausted => exact ⟨hstat.2.1, hstat.2.2⟩

/-- **Theorem 2G(2c-Tight) (Tight `+ 1` Verification Separation Witness `A₀ = Ω = {w}, Q = ∅`,
Vol. I §3.4 & Vol. III §C.7)**:
When `A₀ = Ω = {()}` and `Q = ∅` (`1 ≤ M_pin`), zero spurious worlds exist (`(A₀ \ Ω).card = 0`),
yet confirming the true counterexample `() ∈ Ω \ Q` requires `1` paid verifier call, achieving
`N_exclude = 0 = min((A₀ \ Ω).card, M_pin)` and `N_verify = 1 = min((A₀ \ Ω).card, M_pin) + 1`. -/
theorem thm2G_2_pinned_cegar_verify_plus_one_tight {M_pin : ℕ} (hM : 1 ≤ M_pin) :
    let A₀ : Finset Unit := {()}
    let Ω : Finset Unit := {()}
    let Q : Finset Unit := ∅
    let pick : (A : Finset Unit) → ¬ (A ⊆ Q) → Unit := fun _ _ ↦ ()
    let verify : Unit → CEGARVerifyReply Unit := fun _ ↦ .trueCounterexample ()
    let st₁ := pinnedCEGARTrace A₀ Q M_pin pick verify 1
    ValidCEGARSelector Q pick ∧
      SoundCEGARVerifier Ω Q verify ∧
      (A₀ \ Ω).card = 0 ∧
      st₁.status = some (.refuted ()) ∧
      st₁.nExclude = 0 ∧
      st₁.nVerify = 1 ∧
      st₁.nExclude = min (A₀ \ Ω).card M_pin ∧
      st₁.nVerify = min (A₀ \ Ω).card M_pin + 1 := by
  intro A₀ Ω Q pick verify st₁
  have hpick : ValidCEGARSelector Q pick := by
    intro A hnot
    rcases Finset.sdiff_nonempty.mpr hnot with ⟨u, hu⟩
    exact (Subsingleton.elim u (pick A hnot)) ▸ hu
  have hver : SoundCEGARVerifier Ω Q verify := by
    intro _ _
    change () ∈ Ω \ Q
    decide
  have hcap0 : 0 < M_pin := by omega
  have hst₁ : st₁ =
      { A₀ := A₀, pins := [], status := some (.refuted ()), nExclude := 0, nVerify := 1 } := by
    change pinnedCEGARStep Q M_pin pick verify (initPinnedCEGARState A₀) = _
    simp [pinnedCEGARStep, initPinnedCEGARState, pinnedEnvelope, A₀, Q, verify, hcap0]
  have hdiff0 : (A₀ \ Ω).card = 0 := by decide
  have hmin0 : min (A₀ \ Ω).card M_pin = 0 := by rw [hdiff0]; simp
  rw [hst₁, hmin0]
  exact ⟨hpick, hver, hdiff0, rfl, rfl, rfl, rfl, rfl⟩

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

/-- Paid source reads along the actual unpinned trajectory: every unresolved step selects a false
world and reads its excluding source, exactly as in `c67UnpinnedStep`. -/
def c67UnpinnedPaidLoads (T : ℕ) : ℕ :=
  ∑ j ∈ Finset.range T, if c67Trace j ⊆ c67TargetQ then 0 else 1

def c67PinnedPick (A : Finset C67World) (_ : ¬ (A ⊆ c67TargetQ)) : C67World :=
  if (1 : C67World) ∈ A then 1 else 2

def c67PinnedVerify (w : C67World) : CEGARVerifyReply C67World :=
  if w = 1 then .excludeClause c67ClauseD1 else .excludeClause c67ClauseD2

/-- C67 paid-read separation on concrete executions: every `T`-step unpinned prefix pays `T`
reads, whereas the sound two-slot pinned machine excludes both false worlds using two reads and
then certifies. Neither result assumes a reload-count bound as a hypothesis. -/
theorem c67_unpinned_T_loads_vs_two_pinned (T : ℕ) :
    let pinned := pinnedCEGARTrace c67Univ c67TargetQ 2 c67PinnedPick c67PinnedVerify
    c67UnpinnedPaidLoads T = T ∧
    ValidCEGARSelector c67TargetQ c67PinnedPick ∧
    SoundCEGARVerifier c67Omega c67TargetQ c67PinnedVerify ∧
    (pinned 3).nExclude = 2 ∧
    (pinned 3).nVerify = 2 ∧
    (pinned 3).status = some .certified := by
  intro pinned
  refine ⟨?_, ?_, ?_, by decide, by decide, by decide⟩
  · unfold c67UnpinnedPaidLoads
    calc (∑ j ∈ Finset.range T, if c67Trace j ⊆ c67TargetQ then 0 else 1)
        = ∑ _j ∈ Finset.range T, (1 : ℕ) := by
          apply Finset.sum_congr rfl
          intro j _
          rw [ite_eq_right (c67_unpinned_infinite_oscillation_and_pinned_fix.2.2.2.1 j).2]
      _ = T := by simp
  · intro A hnot
    rcases Finset.sdiff_nonempty.mpr hnot with ⟨w, hw⟩
    rcases Finset.mem_sdiff.mp hw with ⟨hwA, hwQ⟩
    unfold c67PinnedPick
    split_ifs with h1
    · exact Finset.mem_sdiff.mpr ⟨h1, by decide⟩
    · fin_cases w
      · exact False.elim (hwQ (by decide))
      · exact False.elim (h1 hwA)
      · exact Finset.mem_sdiff.mpr ⟨hwA, by decide⟩
  · intro w hw
    fin_cases w
    · exact False.elim (hw (by decide))
    · change c67Omega ⊆ c67ClauseD1 ∧ (1 : C67World) ∉ c67ClauseD1
      decide
    · change c67Omega ⊆ c67ClauseD2 ∧ (2 : C67World) ∉ c67ClauseD2
      decide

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

/-- **Theorem 2G(3a-Transfer) (Contract-Revision Soundness Transfer Criterion,
Vol. I §3.4 & Vol. III §C.7)**:
When the interpretation contract evolves from `K₀` to `K₁` while active sources `S_t` retain pin
set `P_c` (`Ω_{K₁}(S_t) ⊆ Γ_{K₁}(P_c)`), a clause `D_c` certified under `K₀`
(`Γ_{K₀}(P_c) ⊆ D_c`) transfers without raw re-parsing whenever the new interpretation shrinks
on `P_c` (`Γ_{K₁}(P_c) ⊆ Γ_{K₀}(P_c)`). -/
theorem thm2G_3_contract_revision_transfer {W : Type*}
    {Ω_K1_St Γ_K1_Pc Γ_K0_Pc D_c : Set W}
    (h_pin : Ω_K1_St ⊆ Γ_K1_Pc)
    (h_shrink : Γ_K1_Pc ⊆ Γ_K0_Pc)
    (h_cert : Γ_K0_Pc ⊆ D_c) :
    Ω_K1_St ⊆ D_c :=
  Set.Subset.trans h_pin (Set.Subset.trans h_shrink h_cert)

/-- Contract-indexed pin world-set envelope `Γ_K(P) = ⋂_{s ∈ P} γ(K, s)`. -/
def contractPinEnvelope {Contract SrcVer W : Type*}
    (γ : Contract → SrcVer → Set W) (K : Contract) (P : Set SrcVer) : Set W :=
  ⋂ s ∈ P, γ K s

/-- Shrinkage is necessary and sufficient for transfer of every certified clause. -/
theorem thm2G_3_all_clauses_transfer_iff {W : Type*} (Γ₀ Γ₁ : Set W) :
    Γ₁ ⊆ Γ₀ ↔ ∀ D : Set W, Γ₀ ⊆ D → Γ₁ ⊆ D := by
  constructor
  · exact fun h _ hD ↦ h.trans hD
  · intro h
    exact h Γ₀ Set.Subset.rfl

/-- A fixed clause can survive revision without shrinkage of the pin envelope. -/
theorem thm2G_3_fixed_clause_shrinkage_not_necessary :
    let Γ₀ : Set (Fin 3) := {0}
    let Γ₁ : Set (Fin 3) := {1}
    let D : Set (Fin 3) := {0, 1}
    Γ₀ ⊆ D ∧ Γ₁ ⊆ D ∧ ¬ Γ₁ ⊆ Γ₀ := by
  intro Γ₀ Γ₁ D
  refine ⟨by simp [Γ₀, D], by simp [Γ₁, D], ?_⟩
  intro h
  have := h (show (1 : Fin 3) ∈ Γ₁ by simp [Γ₁])
  simp [Γ₀] at this

/-- Instantiated contract-revision pin transfer: `P_c ⊆ S_t` together with
`Γ_{K₁}(P_c) ⊆ Γ_{K₀}(P_c)` and `Γ_{K₀}(P_c) ⊆ D_c` implies `Ω_{K₁}(S_t) ⊆ D_c`. -/
theorem thm2G_3_contract_revision_pin_soundness {Contract SrcVer W : Type*}
    (γ : Contract → SrcVer → Set W) (K₀ K₁ : Contract)
    {P_c S_t : Set SrcVer} {D_c : Set W}
    (hact : P_c ⊆ S_t)
    (hshrink : contractPinEnvelope γ K₁ P_c ⊆ contractPinEnvelope γ K₀ P_c)
    (hcert : contractPinEnvelope γ K₀ P_c ⊆ D_c) :
    contractPinEnvelope γ K₁ S_t ⊆ D_c := by
  refine thm2G_3_contract_revision_transfer ?_ hshrink hcert
  intro w hw
  exact Set.mem_iInter₂.mpr fun s hs ↦ Set.mem_iInter₂.mp hw s (hact hs)

/-- **Theorem 2G(3a-Failure) (Contract-Revision Failure Witness without `Γ_{K₁}(P_c) ⊆ Γ_{K₀}(P_c)`,
Vol. I §3.4 & Vol. III §C.7)**:
Even when pinned source `r = ()` survives un-retracted (`P_c = S_t = {()}`) and
`Γ_{K₀}(P_c) = {0} = D_c`, revising the interpretation contract to `Γ_{K₁}(r) = {1}` breaks
clause soundness (`Ω_{K₁}(S_t) = {1} ⊈ D_c`). -/
theorem thm2G_3_contract_revision_failure_witness :
    let γ : Bool → Unit → Set (Fin 2) := fun K _ ↦ if K then {1} else {0}
    let P_c : Set Unit := {()}
    let S_t : Set Unit := {()}
    let D_c : Set (Fin 2) := {0}
    P_c ⊆ S_t ∧
      () ∈ S_t ∧
      contractPinEnvelope γ false P_c = D_c ∧
      contractPinEnvelope γ true P_c = {1} ∧
      ¬ (contractPinEnvelope γ true S_t ⊆ D_c) := by
  intro γ P_c S_t D_c
  refine ⟨Set.Subset.rfl, Set.mem_singleton (), ?_, ?_, ?_⟩
  · ext w; simp [contractPinEnvelope, γ, P_c, D_c]
  · ext w; simp [contractPinEnvelope, γ, P_c]
  · intro hsub
    have h1 : (1 : Fin 2) ∈ contractPinEnvelope γ true S_t := by
      simp [contractPinEnvelope, γ, S_t]
    have h0 := hsub h1
    simp [D_c] at h0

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
  deriving DecidableEq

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

/-- Concrete capacity-respecting dual-watermark machine state enforcing resident occupancy
`occ ≤ M_max` at every step (Vol. I Eq. 4.1r). -/
structure CapacityWatermarkState where
  occ    : ℕ
  nAdmit : ℕ
  nComp  : ℕ
  deriving DecidableEq

/-- Empty initial state of the capacity-respecting watermark machine. -/
def initCapacityWatermarkState : CapacityWatermarkState :=
  { occ := 0, nAdmit := 0, nComp := 0 }

/-- Single admission step of the capacity-respecting watermark machine (`M_low < M_max`):
admitting one item raises transient occupancy to `st.occ + 1 ≤ M_max`, and **immediately upon
hitting `M_max`** triggers batch compaction down to `min target M_low ≤ M_low < M_max`. -/
def capacityWatermarkAdmit (M_low M_max target : ℕ)
    (st : CapacityWatermarkState) : CapacityWatermarkState :=
  if M_max ≤ st.occ + 1 then
    { occ := min target M_low, nAdmit := st.nAdmit + 1, nComp := st.nComp + 1 }
  else
    { occ := st.occ + 1, nAdmit := st.nAdmit + 1, nComp := st.nComp }

/-- Multi-step execution of the capacity-respecting watermark machine over a sequence of post-compaction
target occupancies `targets` (one admission per entry). -/
def runCapacityWatermark (M_low M_max : ℕ) :
    CapacityWatermarkState → List ℕ → CapacityWatermarkState
  | st, [] => st
  | st, target :: ts =>
      runCapacityWatermark M_low M_max (capacityWatermarkAdmit M_low M_max target st) ts

/-- Emitted `WatermarkEvent` trace of `runCapacityWatermark`. -/
def capacityWatermarkTraceEvents (M_low M_max : ℕ) :
    ℕ → List ℕ → List WatermarkEvent
  | _, [] => []
  | occ, target :: ts =>
    if M_max ≤ occ + 1 then
      .admitSlot :: .recompress (min target M_low) ::
        capacityWatermarkTraceEvents M_low M_max (min target M_low) ts
    else
      .admitSlot :: capacityWatermarkTraceEvents M_low M_max (occ + 1) ts

lemma runCapacityWatermark_bridge {M_low M_max : ℕ} (h_lt : M_low < M_max)
    (targets : List ℕ) :
    ∀ st : CapacityWatermarkState,
      st.occ < M_max →
      let st_end := runCapacityWatermark M_low M_max st targets
      let tr := capacityWatermarkTraceEvents M_low M_max st.occ targets
      st_end.occ < M_max ∧
      st_end.nAdmit = st.nAdmit + numAdmissions tr ∧
      st_end.nComp = st.nComp + numRecompressions tr ∧
      numAdmissions tr = targets.length ∧
      ValidWatermarkTrace M_low M_max st.occ tr := by
  induction targets with
  | nil =>
    intro st hocc
    exact ⟨hocc, by simp [runCapacityWatermark, capacityWatermarkTraceEvents, numAdmissions],
      by simp [runCapacityWatermark, capacityWatermarkTraceEvents, numRecompressions],
      rfl, trivial⟩
  | cons target ts ih =>
    intro st hocc
    dsimp only [runCapacityWatermark, capacityWatermarkTraceEvents, capacityWatermarkAdmit]
    split_ifs with hhit
    · have hmin_lt : min target M_low < M_max :=
        lt_of_le_of_lt (Nat.min_le_right target M_low) h_lt
      rcases ih { occ := min target M_low, nAdmit := st.nAdmit + 1, nComp := st.nComp + 1 } hmin_lt
        with ⟨hend_occ, hadm, hcmp, hlen, hval⟩
      dsimp only at hadm hcmp hlen hval
      dsimp only [numAdmissions, numRecompressions, ValidWatermarkTrace, List.length_cons]
      refine ⟨hend_occ, by omega, by omega, by omega,
        hhit, Nat.min_le_right target M_low, hval⟩
    · have hocc1_lt : st.occ + 1 < M_max := by omega
      rcases ih { occ := st.occ + 1, nAdmit := st.nAdmit + 1, nComp := st.nComp } hocc1_lt
        with ⟨hend_occ, hadm, hcmp, hlen, hval⟩
      dsimp only at hadm hcmp hlen hval
      dsimp only [numAdmissions, numRecompressions, ValidWatermarkTrace, List.length_cons]
      exact ⟨hend_occ, by omega, by omega, by omega, hval⟩

/-- **Theorem 2G(3b-Machine) (Capacity-Respecting Watermark Transition Machine & Eq. 4.1r,
Vol. I Eq. 4.1r & Vol. III §C.7)**:
For `M_low < M_max`, running `runCapacityWatermark` from `initCapacityWatermarkState`:
1. **Strict capacity enforcement**: at every step `k ≤ targets.length`, post-step occupancy
   satisfies `occ < M_max` (`occ ≤ M_max`) and transient pre-compaction peak satisfies
   `occ + 1 ≤ M_max`;
2. **Derived Eq. (4.1r) bound**: `nAdmit = targets.length`, `nAdmit < M_max → nComp = 0`,
   `nComp ≤ ⌊((nAdmit : ℝ) - M_low) / ((M_max : ℝ) - M_low)⌋₊`, and when `M_low ≤ nAdmit`,
   `nComp ≤ (nAdmit - M_low) / (M_max - M_low)`;
3. **Exact attainment**: compacting to exact `M_low` on `A_tot ≥ M_low` admissions achieves
   `nComp = (A_tot - M_low) / (M_max - M_low)`. -/
theorem thm2G_3_capacity_watermark_machine_eq_4_1r {M_low M_max : ℕ} (h_lt : M_low < M_max)
    (targets : List ℕ) :
    let st := runCapacityWatermark M_low M_max initCapacityWatermarkState targets
    (∀ k ≤ targets.length,
      let st_k := runCapacityWatermark M_low M_max initCapacityWatermarkState (targets.take k)
      st_k.occ < M_max ∧ st_k.occ ≤ M_max ∧ st_k.occ + 1 ≤ M_max) ∧
    st.nAdmit = targets.length ∧
    (1 ≤ st.nComp → M_low + st.nComp * (M_max - M_low) ≤ st.nAdmit) ∧
    (st.nAdmit < M_max → st.nComp = 0) ∧
    st.nComp ≤ ⌊((st.nAdmit : ℝ) - (M_low : ℝ)) / ((M_max : ℝ) - (M_low : ℝ))⌋₊ ∧
    (M_low ≤ st.nAdmit → st.nComp ≤ (st.nAdmit - M_low) / (M_max - M_low)) ∧
    (∀ A_tot : ℕ, M_low ≤ A_tot →
      (runCapacityWatermark M_low M_max initCapacityWatermarkState
        (List.replicate A_tot M_low)).nComp = (A_tot - M_low) / (M_max - M_low)) := by
  intro st
  have h0_lt : initCapacityWatermarkState.occ < M_max := by
    dsimp [initCapacityWatermarkState]; omega
  have hcap_all : ∀ k ≤ targets.length,
      let st_k := runCapacityWatermark M_low M_max initCapacityWatermarkState (targets.take k)
      st_k.occ < M_max ∧ st_k.occ ≤ M_max ∧ st_k.occ + 1 ≤ M_max := by
    intro k _
    have hb := (runCapacityWatermark_bridge h_lt (targets.take k) initCapacityWatermarkState h0_lt).1
    exact ⟨hb, hb.le, by omega⟩
  rcases runCapacityWatermark_bridge h_lt targets initCapacityWatermarkState h0_lt with
    ⟨_, hadm, hcmp, hlen, hval⟩
  dsimp only [initCapacityWatermarkState] at hadm hcmp hval
  rw [Nat.zero_add] at hadm hcmp
  have hbnd := thm2G_3_dual_watermark_hysteresis_bound h_lt hval
  dsimp only at hbnd
  change st.nAdmit = _ at hadm
  change st.nComp = _ at hcmp
  rw [← hadm, ← hcmp] at hbnd
  refine ⟨hcap_all, hadm.trans hlen, hbnd.1, hbnd.2.1, hbnd.2.2.1, fun hle ↦ (hbnd.2.2.2 hle).1, ?_⟩
  have hrep_app : ∀ (n : ℕ) (s : CapacityWatermarkState),
      runCapacityWatermark M_low M_max s (List.replicate (n + 1) M_low) =
        capacityWatermarkAdmit M_low M_max M_low
          (runCapacityWatermark M_low M_max s (List.replicate n M_low)) := by
    intro n
    induction n with
    | zero =>
      intro s
      rfl
    | succ n ih =>
      intro s
      change runCapacityWatermark M_low M_max
        (capacityWatermarkAdmit M_low M_max M_low s) (List.replicate (n + 1) M_low) = _
      rw [ih (capacityWatermarkAdmit M_low M_max M_low s)]
      rfl
  have hpre : ∀ j ≤ M_low,
      let sj := runCapacityWatermark M_low M_max initCapacityWatermarkState (List.replicate j M_low)
      sj.occ = j ∧ sj.nComp = 0 := by
    intro j
    induction j with
    | zero =>
      intro _
      exact ⟨rfl, rfl⟩
    | succ j ih =>
      intro hj
      rw [hrep_app j initCapacityWatermarkState]
      rcases ih (by omega) with ⟨hocc_j, hcmp_j⟩
      have hnot_hit : ¬ (M_max ≤ j + 1) := by omega
      dsimp only [capacityWatermarkAdmit]
      rw [hocc_j, hcmp_j, ite_eq_right hnot_hit]
      exact ⟨rfl, rfl⟩
  let Δ := M_max - M_low
  have hΔ_pos : 0 < Δ := Nat.sub_pos_of_lt h_lt
  have hpost : ∀ m : ℕ,
      let sm := runCapacityWatermark M_low M_max initCapacityWatermarkState
        (List.replicate (M_low + m) M_low)
      sm.occ = M_low + m % Δ ∧ sm.nComp = m / Δ := by
    intro m
    induction m with
    | zero =>
      have hp := hpre M_low le_rfl
      simp [Nat.zero_mod, Nat.zero_div, hp.1, hp.2]
    | succ m ih =>
      have hidx : M_low + (m + 1) = (M_low + m) + 1 := by omega
      rw [hidx, hrep_app (M_low + m) initCapacityWatermarkState]
      rcases ih with ⟨hocc_m, hcmp_m⟩
      have hmod_lt : m % Δ < Δ := Nat.mod_lt m hΔ_pos
      have hdiv_mod : Δ * (m / Δ) + m % Δ = m := Nat.div_add_mod m Δ
      dsimp only [capacityWatermarkAdmit]
      rw [hocc_m, hcmp_m]
      by_cases hhit : M_max ≤ M_low + m % Δ + 1
      · have hrem_eq : m % Δ + 1 = Δ := by omega
        have hm1 : m + 1 = (m / Δ + 1) * Δ := by
          calc m + 1 = Δ * (m / Δ) + (m % Δ + 1) := by omega
            _ = Δ * (m / Δ) + Δ := by rw [hrem_eq]
            _ = (m / Δ + 1) * Δ := by ring
        rw [ite_eq_left hhit, Nat.min_self, hm1,
          Nat.mul_mod_left (m / Δ + 1) Δ,
          Nat.mul_div_cancel (m / Δ + 1) hΔ_pos]
        exact ⟨by simp, rfl⟩
      · have hrem_lt : m % Δ + 1 < Δ := by omega
        have hm1 : m + 1 = (m % Δ + 1) + Δ * (m / Δ) := by omega
        have hmod1 : (m + 1) % Δ = m % Δ + 1 := by
          rw [hm1, Nat.add_mul_mod_self_left, Nat.mod_eq_of_lt hrem_lt]
        have hdiv1 : (m + 1) / Δ = m / Δ := by
          rw [hm1, Nat.add_mul_div_left _ _ hΔ_pos,
            Nat.div_eq_of_lt hrem_lt, Nat.zero_add]
        rw [ite_eq_right hhit, hmod1, hdiv1]
        exact ⟨by change M_low + m % Δ + 1 = M_low + (m % Δ + 1); omega, rfl⟩
  intro A_tot hle
  have hsplit : A_tot = M_low + (A_tot - M_low) := by omega
  have hp := (hpost (A_tot - M_low)).2
  rwa [← hsplit] at hp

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
            · exact Or.inr (inCacheAheadOf_after_retract (k := k) hx_inv hx_ca)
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

/-! ### 2G(3c-Strict & +E): Cumulative-Revocation `ValidStrictOfflineExec`, Counterexample C71(a),
and Competitive LRU with `+ E` Extra Live Deletions (Eq. 4.1s) -/

/-- Exact cumulative-revocation offline cache execution of capacity `k_opt`: carries the cumulative
revoked set `rev` (`Rev_t`), enforcing `Disjoint C' rev` (`cache_t ∩ Rev_t = ∅`) at every step so
an offline policy can neither retain nor prefetch any already-retracted clause. -/
inductive ValidStrictOfflineExec {Clause : Type*} [DecidableEq Clause] (k_opt : ℕ) :
    Finset Clause → Finset Clause → List (LedgerStreamEvent Clause) → Finset Clause → ℕ → Prop
  | nil {rev C : Finset Clause} (hcap : C.card ≤ k_opt) (hdisj : Disjoint C rev) :
      ValidStrictOfflineExec k_opt rev C [] C 0
  | access {rev C C' C_end : Finset Clause} {c : Clause} {es : List (LedgerStreamEvent Clause)}
      {d loads_rest : ℕ}
      (hcap : C'.card ≤ k_opt) (hdisj : Disjoint C' rev) (hserve : c ∈ C')
      (hload : (C' \ C).card ≤ d)
      (hrest : ValidStrictOfflineExec k_opt rev C' es C_end loads_rest) :
      ValidStrictOfflineExec k_opt rev C (.access c :: es) C_end (d + loads_rest)
  | retract {rev C C' C_end S_inv : Finset Clause} {es : List (LedgerStreamEvent Clause)}
      {d loads_rest : ℕ}
      (hcap : C'.card ≤ k_opt) (hdisj : Disjoint C' (rev ∪ S_inv))
      (hload : (C' \ (C \ S_inv)).card ≤ d)
      (hrest : ValidStrictOfflineExec k_opt (rev ∪ S_inv) C' es C_end loads_rest) :
      ValidStrictOfflineExec k_opt rev C (.retract S_inv :: es) C_end (d + loads_rest)

/-- Every cumulative-revocation `ValidStrictOfflineExec` trace is a `ValidOfflineExec` trace. -/
theorem ValidStrictOfflineExec.toValidOfflineExec {Clause : Type*} [DecidableEq Clause]
    {k_opt : ℕ} {rev C C_end : Finset Clause} {es : List (LedgerStreamEvent Clause)} {loads : ℕ}
    (hexec : ValidStrictOfflineExec k_opt rev C es C_end loads) :
    ValidOfflineExec k_opt C es C_end loads := by
  induction hexec with
  | nil hcap _ => exact .nil hcap
  | access hcap _ hserve hload _ ih => exact .access hcap hserve hload ih
  | retract hcap hdisj hload _ ih =>
    exact .retract hcap (Finset.disjoint_of_subset_right Finset.subset_union_right hdisj) hload ih

/-- Non-vacuity of `ValidStrictOfflineExec`: on every valid clause stream `ValidClauseStream ∅ stream`,
retraction-releasing `k_opt`-slot LRU satisfies `ValidStrictOfflineExec`. -/
theorem lru_satisfies_validStrictOfflineExec {Clause : Type*} [DecidableEq Clause]
    {k_opt : ℕ} (hk : 1 ≤ k_opt) {stream : List (LedgerStreamEvent Clause)}
    (hval : ValidClauseStream ∅ stream) :
    ValidStrictOfflineExec k_opt ∅ ∅ stream
      (lruRunCache k_opt [] stream).toFinset (lruLoads k_opt [] stream) := by
  have hgen : ∀ (es : List (LedgerStreamEvent Clause)) (rev : Finset Clause) (ca : List Clause),
      ValidClauseStream rev es →
      ca.Nodup → ca.length ≤ k_opt → Disjoint ca.toFinset rev →
      ValidStrictOfflineExec k_opt rev ca.toFinset es
        (lruRunCache k_opt ca es).toFinset (lruLoads k_opt ca es) := by
    intro es
    induction es with
    | nil =>
      intro rev ca _ _ hlen hdisj
      exact .nil (le_trans (List.toFinset_card_le ca) hlen) hdisj
    | cons ev es ih =>
      intro rev ca hv hnd hlen hdisj
      have hwf := lruStep_preserves_wf hk hnd hlen ev
      have hcard' : (lruStep k_opt ca ev).1.toFinset.card ≤ k_opt :=
        le_trans (List.toFinset_card_le _) hwf.2
      cases ev with
      | retract S_inv =>
        dsimp only [ValidClauseStream] at hv
        have hdisj' : Disjoint (lruStep k_opt ca (.retract S_inv)).1.toFinset (rev ∪ S_inv) := by
          rw [Finset.disjoint_left]
          intro x hx
          have hx' := List.mem_toFinset.mp hx
          dsimp only [lruStep] at hx'
          rcases List.mem_filter.mp hx' with ⟨hx_ca, hdec⟩
          have hnot_inv : x ∉ S_inv := of_decide_eq_true hdec
          have hnot_rev : x ∉ rev :=
            Finset.disjoint_left.mp hdisj (List.mem_toFinset.mpr hx_ca)
          intro hun
          rcases Finset.mem_union.mp hun with hr | hi
          · exact hnot_rev hr
          · exact hnot_inv hi
        have hload0 : ((lruStep k_opt ca (.retract S_inv)).1.toFinset \
            (ca.toFinset \ S_inv)).card ≤ (lruStep k_opt ca (.retract S_inv)).2 := by
          have hsub : (lruStep k_opt ca (.retract S_inv)).1.toFinset \
              (ca.toFinset \ S_inv) = ∅ := by
            ext x
            simp only [Finset.mem_sdiff, List.mem_toFinset, Finset.notMem_empty, iff_false]
            rintro ⟨hx_f, hnot⟩
            dsimp only [lruStep] at hx_f
            rcases List.mem_filter.mp hx_f with ⟨hx_ca, hdec⟩
            exact hnot ⟨hx_ca, of_decide_eq_true hdec⟩
          rw [hsub]
          simp [lruStep]
        exact .retract hcard' hdisj' hload0
          (ih (rev ∪ S_inv) (lruStep k_opt ca (.retract S_inv)).1 hv hwf.1 hwf.2 hdisj')
      | access c =>
        rcases hv with ⟨hc_not_rev, hv_rest⟩
        have hdisj' : Disjoint (lruStep k_opt ca (.access c)).1.toFinset rev := by
          rw [Finset.disjoint_left]
          intro x hx
          have hx' := List.mem_toFinset.mp hx
          dsimp only [lruStep] at hx'
          split_ifs at hx' with hmem
          · rcases List.mem_cons.mp hx' with rfl | hxf
            · exact hc_not_rev
            · exact Finset.disjoint_left.mp hdisj
                (List.mem_toFinset.mpr (List.mem_of_mem_filter hxf))
          · rcases List.mem_cons.mp (List.mem_of_mem_take hx') with rfl | hx_ca
            · exact hc_not_rev
            · exact Finset.disjoint_left.mp hdisj (List.mem_toFinset.mpr hx_ca)
        have hserve : c ∈ (lruStep k_opt ca (.access c)).1.toFinset := by
          apply List.mem_toFinset.mpr
          dsimp only [lruStep]
          split_ifs
          · simp
          · cases k_opt with
            | zero => omega
            | succ _ => simp
        have hload : ((lruStep k_opt ca (.access c)).1.toFinset \ ca.toFinset).card ≤
            (lruStep k_opt ca (.access c)).2 := by
          dsimp only [lruStep]
          split_ifs with hmem
          · have hsub : (c :: ca.filter (· ≠ c)).toFinset \ ca.toFinset = ∅ := by
              ext x
              simp only [Finset.mem_sdiff, List.toFinset_cons, Finset.mem_insert,
                List.mem_toFinset, Finset.notMem_empty, iff_false]
              rintro ⟨rfl | hx_f, hnot⟩
              · exact hnot hmem
              · exact hnot (List.mem_of_mem_filter hx_f)
            rw [hsub]; simp
          · have hsub : ((c :: ca).take k_opt).toFinset \ ca.toFinset ⊆ {c} := by
              intro x hx
              rcases Finset.mem_sdiff.mp hx with ⟨hx_t, hx_not⟩
              rcases List.mem_cons.mp (List.mem_of_mem_take (List.mem_toFinset.mp hx_t)) with
                rfl | hx_ca
              · exact Finset.mem_singleton_self x
              · exact absurd (List.mem_toFinset.mpr hx_ca) hx_not
            exact le_trans (Finset.card_le_card hsub) (by simp)
        exact .access hcard' hdisj' hserve hload
          (ih rev (lruStep k_opt ca (.access c)).1 hv_rest hwf.1 hwf.2 hdisj')
  simpa using hgen stream ∅ [] hval List.nodup_nil (Nat.zero_le k_opt) (by simp)

/-- Competitive pure-LRU upper bound against any cumulative-revocation `ValidStrictOfflineExec`
offline policy. -/
theorem thm2G_3_competitive_lru_strict_offline_bound {Clause : Type*} [DecidableEq Clause]
    {k k_opt : ℕ} (hk_opt1 : 1 ≤ k_opt) (hle : k_opt ≤ k)
    {stream : List (LedgerStreamEvent Clause)} (hval : ValidClauseStream ∅ stream)
    {C_end : Finset Clause} {optLoads : ℕ}
    (hopt : ValidStrictOfflineExec k_opt ∅ ∅ stream C_end optLoads) :
    (lruLoads k [] stream : ℝ) ≤
      ((k : ℝ) / ((k : ℝ) - (k_opt : ℝ) + 1)) * (optLoads : ℝ) + (k : ℝ) :=
  thm2G_3_competitive_lru_clause_reload_bound hk_opt1 hle hval hopt.toValidOfflineExec

/-- Extended ledger event stream allowing interleaved demand-paging accesses, permanent versioned
clause retractions, and online `.extraLiveDrop p` coarsening/hysteresis evictions of currently
resident live pages (Vol. I Eq. 4.1s & Vol. III §C.7). -/
inductive ExtendedLedgerEvent (Clause : Type*)
  | access        (c : Clause) : ExtendedLedgerEvent Clause
  | retract       (invalidated : Finset Clause) : ExtendedLedgerEvent Clause
  | extraLiveDrop (p : Clause) : ExtendedLedgerEvent Clause
  deriving DecidableEq

/-- Underlying demand-paging and retraction stream obtained by erasing online-only `.extraLiveDrop`
events (used to evaluate offline comparator `OPT(k_opt)`). -/
def stripExtraDrops {Clause : Type*} :
    List (ExtendedLedgerEvent Clause) → List (LedgerStreamEvent Clause)
  | [] => []
  | .access c :: es => .access c :: stripExtraDrops es
  | .retract S_inv :: es => .retract S_inv :: stripExtraDrops es
  | .extraLiveDrop _ :: es => stripExtraDrops es

@[simp]
lemma stripExtraDrops_nil {Clause : Type*} :
    stripExtraDrops ([] : List (ExtendedLedgerEvent Clause)) = [] := rfl

lemma stripExtraDrops_append {Clause : Type*}
    (es₁ es₂ : List (ExtendedLedgerEvent Clause)) :
    stripExtraDrops (es₁ ++ es₂) = stripExtraDrops es₁ ++ stripExtraDrops es₂ := by
  induction es₁ with
  | nil => rfl
  | cons ev es₁ ih =>
    cases ev <;> simp [stripExtraDrops, ih]

lemma stripExtraDrops_reverse {Clause : Type*}
    (es : List (ExtendedLedgerEvent Clause)) :
    stripExtraDrops es.reverse = (stripExtraDrops es).reverse := by
  induction es with
  | nil => rfl
  | cons ev es ih =>
    cases ev <;> simp [stripExtraDrops, stripExtraDrops_append, ih]

/-- Canonical embedding of a pure access/retraction stream (`E = 0`, physical isolation between
hysteresis zone and LRU clause cache) into `ExtendedLedgerEvent`. -/
def embedPureLedgerStream {Clause : Type*} :
    List (LedgerStreamEvent Clause) → List (ExtendedLedgerEvent Clause)
  | [] => []
  | .access c :: es => .access c :: embedPureLedgerStream es
  | .retract S_inv :: es => .retract S_inv :: embedPureLedgerStream es

lemma stripExtraDrops_embedPure {Clause : Type*}
    (stream : List (LedgerStreamEvent Clause)) :
    stripExtraDrops (embedPureLedgerStream stream) = stream := by
  induction stream with
  | nil => rfl
  | cons ev es ih =>
    cases ev <;> simp [embedPureLedgerStream, stripExtraDrops, ih]

/-- Validity of an extended stream under immutable provenance pins: retracted clauses are never
subsequently accessed. -/
def ValidExtendedClauseStream {Clause : Type*} [DecidableEq Clause] :
    Finset Clause → List (ExtendedLedgerEvent Clause) → Prop
  | _, [] => True
  | rev, .access c :: es => c ∉ rev ∧ ValidExtendedClauseStream rev es
  | rev, .retract S_inv :: es => ValidExtendedClauseStream (rev ∪ S_inv) es
  | rev, .extraLiveDrop _ :: es => ValidExtendedClauseStream rev es

lemma validExtendedClauseStream_iff_strip {Clause : Type*} [DecidableEq Clause]
    (rev : Finset Clause) (es : List (ExtendedLedgerEvent Clause)) :
    ValidExtendedClauseStream rev es ↔ ValidClauseStream rev (stripExtraDrops es) := by
  induction es generalizing rev with
  | nil => rfl
  | cons ev es ih =>
    cases ev with
    | access c =>
      dsimp only [ValidExtendedClauseStream, stripExtraDrops, ValidClauseStream]
      rw [ih rev]
    | retract S_inv =>
      dsimp only [ValidExtendedClauseStream, stripExtraDrops, ValidClauseStream]
      exact ih (rev ∪ S_inv)
    | extraLiveDrop _ =>
      dsimp only [ValidExtendedClauseStream, stripExtraDrops]
      exact ih rev

lemma validExtendedClauseStream_append {Clause : Type*} [DecidableEq Clause]
    (es₁ es₂ : List (ExtendedLedgerEvent Clause)) :
    ∀ rev : Finset Clause,
      ValidExtendedClauseStream rev (es₁ ++ es₂) →
      ValidExtendedClauseStream rev es₁ ∧ ∃ rev', ValidExtendedClauseStream rev' es₂ := by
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
      exact ih (rev ∪ S_inv) h
    | extraLiveDrop _ =>
      exact ih rev h

/-- Single step of `k`-slot retraction-releasing LRU extended with `.extraLiveDrop p`, returning
`(nextCache, reloadsThisStep, extraResidentDropsThisStep)`.
`.extraLiveDrop p` deletes `p` if currently resident (`p ∈ cache`), preserving relative MRU-to-LRU
recency order of all remaining resident pages, performing zero free prefetches, and incrementing
`E` by `1` iff an actual resident removal occurred. -/
def lruExtStep {Clause : Type*} [DecidableEq Clause] (k : ℕ) (cache : List Clause)
    (ev : ExtendedLedgerEvent Clause) : List Clause × ℕ × ℕ :=
  match ev with
  | .retract S_inv => (cache.filter fun x ↦ decide (x ∉ S_inv), 0, 0)
  | .access c =>
    if c ∈ cache then
      (c :: cache.filter (· ≠ c), 0, 0)
    else
      ((c :: cache).take k, 1, 0)
  | .extraLiveDrop p =>
    if p ∈ cache then
      (cache.filter (· ≠ p), 0, 1)
    else
      (cache, 0, 0)

/-- Cumulative external clause reloads `onLoads` of extended `k`-slot LRU on `es`. -/
def lruExtLoads {Clause : Type*} [DecidableEq Clause] (k : ℕ) :
    List Clause → List (ExtendedLedgerEvent Clause) → ℕ
  | _, [] => 0
  | cache, ev :: es =>
    let step := lruExtStep k cache ev
    step.2.1 + lruExtLoads k step.1 es

/-- Cumulative actual resident removals `E` caused by `.extraLiveDrop` events along `es`. -/
def lruExtDrops {Clause : Type*} [DecidableEq Clause] (k : ℕ) :
    List Clause → List (ExtendedLedgerEvent Clause) → ℕ
  | _, [] => 0
  | cache, ev :: es =>
    let step := lruExtStep k cache ev
    step.2.2 + lruExtDrops k step.1 es

/-- Final resident cache list after running extended `k`-slot LRU on `es`. -/
def lruExtRunCache {Clause : Type*} [DecidableEq Clause] (k : ℕ) :
    List Clause → List (ExtendedLedgerEvent Clause) → List Clause
  | cache, [] => cache
  | cache, ev :: es => lruExtRunCache k (lruExtStep k cache ev).1 es

lemma lruExtLoads_append {Clause : Type*} [DecidableEq Clause] (k : ℕ)
    (cache : List Clause) (es₁ es₂ : List (ExtendedLedgerEvent Clause)) :
    lruExtLoads k cache (es₁ ++ es₂) =
      lruExtLoads k cache es₁ + lruExtLoads k (lruExtRunCache k cache es₁) es₂ := by
  induction es₁ generalizing cache with
  | nil => simp [lruExtLoads, lruExtRunCache]
  | cons ev es₁ ih =>
    simp only [List.cons_append, lruExtLoads, lruExtRunCache]
    rw [ih (lruExtStep k cache ev).1, Nat.add_assoc]

lemma lruExtDrops_append {Clause : Type*} [DecidableEq Clause] (k : ℕ)
    (cache : List Clause) (es₁ es₂ : List (ExtendedLedgerEvent Clause)) :
    lruExtDrops k cache (es₁ ++ es₂) =
      lruExtDrops k cache es₁ + lruExtDrops k (lruExtRunCache k cache es₁) es₂ := by
  induction es₁ generalizing cache with
  | nil => simp [lruExtDrops, lruExtRunCache]
  | cons ev es₁ ih =>
    simp only [List.cons_append, lruExtDrops, lruExtRunCache]
    rw [ih (lruExtStep k cache ev).1, Nat.add_assoc]

lemma lruExt_embedPure_eq {Clause : Type*} [DecidableEq Clause] (k : ℕ)
    (stream : List (LedgerStreamEvent Clause)) :
    ∀ cache : List Clause,
      lruExtLoads k cache (embedPureLedgerStream stream) = lruLoads k cache stream ∧
      lruExtDrops k cache (embedPureLedgerStream stream) = 0 ∧
      lruExtRunCache k cache (embedPureLedgerStream stream) = lruRunCache k cache stream := by
  induction stream with
  | nil =>
    intro cache
    exact ⟨rfl, rfl, rfl⟩
  | cons ev es ih =>
    intro cache
    cases ev with
    | access c =>
      have hcache_eq : (lruExtStep k cache (.access c)).1 = (lruStep k cache (.access c)).1 := by
        dsimp [lruExtStep, lruStep]; split_ifs <;> rfl
      have hload_eq : (lruExtStep k cache (.access c)).2.1 = (lruStep k cache (.access c)).2 := by
        dsimp [lruExtStep, lruStep]; split_ifs <;> rfl
      have hdrop_eq : (lruExtStep k cache (.access c)).2.2 = 0 := by
        dsimp [lruExtStep]; split_ifs <;> rfl
      rcases ih (lruStep k cache (.access c)).1 with ⟨h1, h2, h3⟩
      dsimp only [embedPureLedgerStream, lruExtLoads, lruExtDrops, lruExtRunCache,
        lruLoads, lruRunCache]
      rw [hcache_eq, hload_eq, hdrop_eq, h1, h2, h3]
      exact ⟨rfl, rfl, rfl⟩
    | retract S_inv =>
      rcases ih (lruStep k cache (.retract S_inv)).1 with ⟨h1, h2, h3⟩
      dsimp only [embedPureLedgerStream, lruExtLoads, lruExtDrops, lruExtRunCache,
        lruLoads, lruRunCache, lruExtStep, lruStep] at h1 h2 h3 ⊢
      rw [h1, h2, h3]
      exact ⟨rfl, rfl, rfl⟩

lemma lruExtStep_preserves_wf {Clause : Type*} [DecidableEq Clause] {k : ℕ} (hk : 1 ≤ k)
    {cache : List Clause} (hnd : cache.Nodup) (hlen : cache.length ≤ k)
    (ev : ExtendedLedgerEvent Clause) :
    (lruExtStep k cache ev).1.Nodup ∧ (lruExtStep k cache ev).1.length ≤ k := by
  cases ev with
  | retract S_inv =>
    exact lruStep_preserves_wf hk hnd hlen (.retract S_inv)
  | access c =>
    have hwf := lruStep_preserves_wf hk hnd hlen (.access c)
    have heq : (lruExtStep k cache (.access c)).1 = (lruStep k cache (.access c)).1 := by
      dsimp [lruExtStep, lruStep]; split_ifs <;> rfl
    rwa [heq]
  | extraLiveDrop p =>
    dsimp only [lruExtStep]
    split_ifs
    · exact ⟨hnd.filter _, le_trans (List.length_filter_le _ _) hlen⟩
    · exact ⟨hnd, hlen⟩

lemma lruExtRunCache_preserves_wf {Clause : Type*} [DecidableEq Clause] {k : ℕ} (hk : 1 ≤ k)
    (es : List (ExtendedLedgerEvent Clause)) {cache : List Clause}
    (hnd : cache.Nodup) (hlen : cache.length ≤ k) :
    (lruExtRunCache k cache es).Nodup ∧ (lruExtRunCache k cache es).length ≤ k := by
  induction es generalizing cache with
  | nil => exact ⟨hnd, hlen⟩
  | cons ev es ih =>
    have hstep := lruExtStep_preserves_wf hk hnd hlen ev
    exact ih hstep.1 hstep.2

lemma inCacheAheadOf_after_filter_ne {Clause : Type*} [DecidableEq Clause]
    {S : Finset Clause} {x p : Clause} {cache : List Clause}
    (hxp : x ≠ p) (hin : InCacheAheadOf S x cache) :
    InCacheAheadOf S x (cache.filter (· ≠ p)) := by
  rcases hin with ⟨pre, suf, rfl, hpre⟩
  refine ⟨pre.filter (· ≠ p), suf.filter (· ≠ p), ?_, ?_⟩
  · simp [List.filter_append, hxp]
  · intro y hy
    exact hpre y (List.mem_of_mem_filter hy)

/-- **1-to-1 Intra-Phase Extra-Drop Charging Lemma (Vol. III §C.7)**:
Within any valid phase `seg` accessing at most `k` distinct clauses (`PSet.card ≤ k`), every
second-or-later miss of a clause `x ∈ PSet` requires an intervening resident `.extraLiveDrop x`,
so `lruExtLoads k cache seg ≤ PSet.card + lruExtDrops k cache seg`. -/
theorem lruExtLoads_single_phase_le_add_drops {Clause : Type*} [DecidableEq Clause]
    {k : ℕ} (hk : 1 ≤ k) {seg : List (ExtendedLedgerEvent Clause)}
    {rev : Finset Clause} (hval : ValidExtendedClauseStream rev seg)
    (hphase : (accessedClauses (stripExtraDrops seg)).card ≤ k)
    {cache : List Clause} (hnd : cache.Nodup) (hlen : cache.length ≤ k) :
    lruExtLoads k cache seg ≤
      (accessedClauses (stripExtraDrops seg)).card + lruExtDrops k cache seg := by
  let PSet := accessedClauses (stripExtraDrops seg)
  have hP_card : PSet.card ≤ k := hphase
  have hgen :
      ∀ (es : List (ExtendedLedgerEvent Clause)) (rv active : Finset Clause) (ca : List Clause),
        ValidExtendedClauseStream rv es →
        accessedClauses (stripExtraDrops es) ⊆ PSet →
        active ⊆ PSet →
        ca.Nodup →
        ca.length ≤ k →
        (∀ x ∈ active, x ∈ rv ∨ InCacheAheadOf (PSet.erase x) x ca) →
        lruExtLoads k ca es + active.card ≤ PSet.card + lruExtDrops k ca es := by
    intro es
    induction es with
    | nil =>
      intro rv active ca _ _ hact _ _ _
      simp only [lruExtLoads, lruExtDrops, Nat.zero_add, Nat.add_zero]
      exact Finset.card_le_card hact
    | cons ev es ih =>
      intro rv active ca hv hsub hact hca_nd hca_len hinv
      have hwf := lruExtStep_preserves_wf hk hca_nd hca_len ev
      cases ev with
      | retract S_inv =>
        dsimp only [ValidExtendedClauseStream] at hv
        dsimp only [stripExtraDrops, accessedClauses] at hsub
        have hinv' : ∀ x ∈ active,
            x ∈ rv ∪ S_inv ∨
              InCacheAheadOf (PSet.erase x) x (lruExtStep k ca (.retract S_inv)).1 := by
          intro x hx
          rcases hinv x hx with hx_rv | hx_ca
          · exact Or.inl (Finset.mem_union_left S_inv hx_rv)
          · by_cases hx_inv : x ∈ S_inv
            · exact Or.inl (Finset.mem_union_right rv hx_inv)
            · exact Or.inr (inCacheAheadOf_after_retract (k := k) hx_inv hx_ca)
        have hstep := ih (rv ∪ S_inv) active (lruExtStep k ca (.retract S_inv)).1
          hv hsub hact hwf.1 hwf.2 hinv'
        simpa [lruExtLoads, lruExtDrops, lruExtStep] using hstep
      | extraLiveDrop p =>
        dsimp only [ValidExtendedClauseStream] at hv
        dsimp only [stripExtraDrops] at hsub
        by_cases hp_mem : p ∈ ca
        · have hstep_eq : lruExtStep k ca (.extraLiveDrop p) =
              (ca.filter (· ≠ p), 0, 1) := by
            simp [lruExtStep, hp_mem]
          have hact' : active.erase p ⊆ PSet :=
            Finset.Subset.trans (Finset.erase_subset p active) hact
          have hinv' : ∀ x ∈ active.erase p,
              x ∈ rv ∨ InCacheAheadOf (PSet.erase x) x (ca.filter (· ≠ p)) := by
            intro x hx
            rcases Finset.mem_erase.mp hx with ⟨hxp, hx_act⟩
            rcases hinv x hx_act with hx_rv | hx_ca
            · exact Or.inl hx_rv
            · exact Or.inr (inCacheAheadOf_after_filter_ne hxp hx_ca)
          have hwf_f : (ca.filter (· ≠ p)).Nodup ∧ (ca.filter (· ≠ p)).length ≤ k := by
            rw [hstep_eq] at hwf
            exact hwf
          have hrec := ih rv (active.erase p) (ca.filter (· ≠ p))
            hv hsub hact' hwf_f.1 hwf_f.2 hinv'
          have herase_card : active.card ≤ (active.erase p).card + 1 := by
            by_cases hp_act : p ∈ active
            · have hadd := Finset.card_erase_add_one hp_act
              omega
            · rw [Finset.erase_eq_of_notMem hp_act]
              omega
          simp only [lruExtLoads, lruExtDrops, hstep_eq, Nat.zero_add]
          omega
        · have hstep_eq : lruExtStep k ca (.extraLiveDrop p) = (ca, 0, 0) := by
            simp [lruExtStep, hp_mem]
          have hrec := ih rv active ca hv hsub hact hca_nd hca_len hinv
          simp only [lruExtLoads, lruExtDrops, hstep_eq, Nat.zero_add]
          exact hrec
      | access c =>
        rcases hv with ⟨hc_not_rv, hv_rest⟩
        dsimp only [stripExtraDrops, accessedClauses] at hsub
        have hc_P : c ∈ PSet := hsub (Finset.mem_insert_self c _)
        have hsub_rest : accessedClauses (stripExtraDrops es) ⊆ PSet :=
          Finset.Subset.trans (Finset.subset_insert c _) hsub
        have hca_eq : (lruExtStep k ca (.access c)).1 = (lruStep k ca (.access c)).1 := by
          dsimp [lruExtStep, lruStep]; split_ifs <;> rfl
        have hdrop0 : (lruExtStep k ca (.access c)).2.2 = 0 := by
          dsimp [lruExtStep]; split_ifs <;> rfl
        have hinv_next : ∀ x ∈ insert c active,
            x ∈ rv ∨ InCacheAheadOf (PSet.erase x) x (lruExtStep k ca (.access c)).1 := by
          rw [hca_eq]
          intro x hx
          rcases Finset.mem_insert.mp hx with rfl | hx_act
          · exact Or.inr (inCacheAheadOf_after_access_self hk (PSet.erase x) x ca)
          · by_cases hxc : x = c
            · subst hxc
              exact Or.inr (inCacheAheadOf_after_access_self hk (PSet.erase x) x ca)
            · rcases hinv x hx_act with hx_rv | hx_ca
              · exact Or.inl hx_rv
              · have hx_P : x ∈ PSet := hact hx_act
                have herase_le : (PSet.erase x).card + 1 ≤ k := by
                  rw [Finset.card_erase_add_one hx_P]
                  exact hP_card
                have hc_er : c ∈ PSet.erase x := Finset.mem_erase.mpr ⟨Ne.symm hxc, hc_P⟩
                exact Or.inr (inCacheAheadOf_after_access_other herase_le
                  (Finset.notMem_erase x PSet) hc_er hca_nd hx_ca)
        by_cases hc_act : c ∈ active
        · rcases hinv c hc_act with hc_rv | hc_in
          · exact absurd hc_rv hc_not_rv
          · have hc_mem : c ∈ ca := inCacheAheadOf_mem hc_in
            have hhit : (lruExtStep k ca (.access c)).2.1 = 0 := by
              simp [lruExtStep, hc_mem]
            have hins_eq : insert c active = active := Finset.insert_eq_of_mem hc_act
            rw [hins_eq] at hinv_next
            have hrec := ih rv active (lruExtStep k ca (.access c)).1
              hv_rest hsub_rest hact hwf.1 hwf.2 hinv_next
            simp only [lruExtLoads, lruExtDrops, hhit, hdrop0, Nat.zero_add]
            exact hrec
        · have hact' : insert c active ⊆ PSet := Finset.insert_subset_iff.mpr ⟨hc_P, hact⟩
          have hrec := ih rv (insert c active) (lruExtStep k ca (.access c)).1
            hv_rest hsub_rest hact' hwf.1 hwf.2 hinv_next
          have hcard_ins : (insert c active).card = active.card + 1 :=
            Finset.card_insert_of_notMem hc_act
          have hstep_le1 : (lruExtStep k ca (.access c)).2.1 ≤ 1 := by
            dsimp only [lruExtStep]; split_ifs <;> norm_num
          simp only [lruExtLoads, lruExtDrops, hdrop0, Nat.zero_add]
          omega
  have h0 := hgen seg rev ∅ cache hval Finset.Subset.rfl (Finset.empty_subset _) hnd hlen
    (fun _ hx ↦ by simp at hx)
  simpa using h0

/-- Splits an extended event stream at its first `.access` event. -/
def extSplitFirstAccess {Clause : Type*} :
    List (ExtendedLedgerEvent Clause) →
      Option (List (ExtendedLedgerEvent Clause) × Clause × List (ExtendedLedgerEvent Clause))
  | [] => none
  | .access c :: es => some ([], c, es)
  | .retract S_inv :: es =>
    match extSplitFirstAccess es with
    | none => none
    | some (ret₀, c, rest) => some (.retract S_inv :: ret₀, c, rest)
  | .extraLiveDrop p :: es =>
    match extSplitFirstAccess es with
    | none => none
    | some (ret₀, c, rest) => some (.extraLiveDrop p :: ret₀, c, rest)

lemma extSplitFirstAccess_none {Clause : Type*} [DecidableEq Clause] (k : ℕ)
    (es : List (ExtendedLedgerEvent Clause)) (hnone : extSplitFirstAccess es = none) :
    lruExtLoads k [] es = 0 := by
  have hgen : ∀ (l : List (ExtendedLedgerEvent Clause)) (ca : List Clause),
      extSplitFirstAccess l = none → lruExtLoads k ca l = 0 := by
    intro l
    induction l with
    | nil => intro _ _; rfl
    | cons ev rest ih =>
      intro ca hn
      cases ev with
      | access c => simp [extSplitFirstAccess] at hn
      | retract S_inv =>
        dsimp only [extSplitFirstAccess] at hn
        cases hs : extSplitFirstAccess rest with
        | none =>
          dsimp only [lruExtLoads, lruExtStep]
          rw [Nat.zero_add]
          exact ih _ hs
        | some _ => rw [hs] at hn; simp at hn
      | extraLiveDrop p =>
        dsimp only [extSplitFirstAccess] at hn
        cases hs : extSplitFirstAccess rest with
        | none =>
          have h0 : (lruExtStep k ca (.extraLiveDrop p)).2.1 = 0 := by
            dsimp [lruExtStep]; split_ifs <;> rfl
          dsimp only [lruExtLoads]
          rw [h0, Nat.zero_add]
          exact ih _ hs
        | some _ => rw [hs] at hn; simp at hn
  exact hgen es [] hnone

lemma extSplitFirstAccess_some {Clause : Type*} [DecidableEq Clause]
    (es : List (ExtendedLedgerEvent Clause))
    {ret₀ : List (ExtendedLedgerEvent Clause)} {x₁ : Clause}
    {after₁ : List (ExtendedLedgerEvent Clause)}
    (hsome : extSplitFirstAccess es = some (ret₀, x₁, after₁)) :
    es = ret₀ ++ (.access x₁ :: after₁) ∧ accessedClauses (stripExtraDrops ret₀) = ∅ := by
  induction es generalizing ret₀ with
  | nil => simp [extSplitFirstAccess] at hsome
  | cons ev es ih =>
    cases ev with
    | access c =>
      simp only [extSplitFirstAccess, Option.some.injEq, Prod.mk.injEq] at hsome
      rcases hsome with ⟨rfl, rfl, rfl⟩
      exact ⟨rfl, rfl⟩
    | retract S_inv =>
      dsimp only [extSplitFirstAccess] at hsome
      cases hsub : extSplitFirstAccess es with
      | none => rw [hsub] at hsome; simp at hsome
      | some val =>
        rcases val with ⟨r₀, c₀, rest₀⟩
        rw [hsub] at hsome
        simp only [Option.some.injEq, Prod.mk.injEq] at hsome
        rcases hsome with ⟨rfl, rfl, rfl⟩
        rcases ih hsub with ⟨heq, hacc⟩
        exact ⟨by simp [heq], by simp [stripExtraDrops, hacc]⟩
    | extraLiveDrop p =>
      dsimp only [extSplitFirstAccess] at hsome
      cases hsub : extSplitFirstAccess es with
      | none => rw [hsub] at hsome; simp at hsome
      | some val =>
        rcases val with ⟨r₀, c₀, rest₀⟩
        rw [hsub] at hsome
        simp only [Option.some.injEq, Prod.mk.injEq] at hsome
        rcases hsome with ⟨rfl, rfl, rfl⟩
        rcases ih hsub with ⟨heq, hacc⟩
        exact ⟨by simp [heq], by simp [stripExtraDrops, hacc]⟩

/-- Greedy `k`-distinct phase builder on extended streams. -/
def extBuildTailSpine {Clause : Type*} [DecidableEq Clause] (k : ℕ)
    (x_cur : Clause) (mid_rev : List (ExtendedLedgerEvent Clause)) (curSet : Finset Clause) :
    List (ExtendedLedgerEvent Clause) →
      List (ExtendedLedgerEvent Clause) × List (Clause × List (ExtendedLedgerEvent Clause))
  | [] => (mid_rev.reverse, [])
  | .retract S_inv :: rest =>
      extBuildTailSpine k x_cur (.retract S_inv :: mid_rev) curSet rest
  | .extraLiveDrop p :: rest =>
      extBuildTailSpine k x_cur (.extraLiveDrop p :: mid_rev) curSet rest
  | .access c :: rest =>
      if (insert c curSet).card ≤ k then
        extBuildTailSpine k x_cur (.access c :: mid_rev) (insert c curSet) rest
      else
        let nxt := extBuildTailSpine k c [] {c} rest
        (mid_rev.reverse, (c, nxt.1) :: nxt.2)

/-- Flattens extended tail phases `[(x₂, mid₂), ..., (x_P, mid_P)]`. -/
def extFlattenTailPhases {Clause : Type*} :
    List (Clause × List (ExtendedLedgerEvent Clause)) → List (ExtendedLedgerEvent Clause)
  | [] => []
  | (x, mid) :: tl => (.access x :: mid) ++ extFlattenTailPhases tl

/-- Projects extended tail phases to pure demand/retraction tail phases. -/
def stripTailPhases {Clause : Type*} :
    List (Clause × List (ExtendedLedgerEvent Clause)) →
      List (Clause × List (LedgerStreamEvent Clause))
  | [] => []
  | (x, mid) :: tl => (x, stripExtraDrops mid) :: stripTailPhases tl

lemma stripExtraDrops_extFlattenTailPhases {Clause : Type*}
    (tl : List (Clause × List (ExtendedLedgerEvent Clause))) :
    stripExtraDrops (extFlattenTailPhases tl) = flattenTailPhases (stripTailPhases tl) := by
  induction tl with
  | nil => rfl
  | cons hd tl ih =>
    rcases hd with ⟨x, mid⟩
    simp [extFlattenTailPhases, stripTailPhases, flattenTailPhases,
      stripExtraDrops_append, stripExtraDrops, ih]

@[simp]
lemma stripTailPhases_length {Clause : Type*}
    (tl : List (Clause × List (ExtendedLedgerEvent Clause))) :
    (stripTailPhases tl).length = tl.length := by
  induction tl with
  | nil => rfl
  | cons _ tl ih => simp [stripTailPhases, ih]

lemma extBuildTailSpine_spec {Clause : Type*} [DecidableEq Clause] {k : ℕ} (hk : 1 ≤ k)
    (es : List (ExtendedLedgerEvent Clause)) :
    ∀ (x_cur : Clause) (mid_rev : List (ExtendedLedgerEvent Clause)) (curSet : Finset Clause),
      curSet = insert x_cur (accessedClauses (stripExtraDrops mid_rev)) →
      curSet.card ≤ k →
      let res := extBuildTailSpine k x_cur mid_rev curSet es
      mid_rev.reverse ++ es = res.1 ++ extFlattenTailPhases res.2 ∧
        PhaseSpineProps k x_cur (stripExtraDrops res.1) (stripTailPhases res.2) := by
  induction es with
  | nil =>
    intro x_cur mid_rev curSet hset hcard
    dsimp only [extBuildTailSpine, extFlattenTailPhases, stripTailPhases, PhaseSpineProps]
    rw [stripExtraDrops_reverse, accessedClauses_reverse, ← hset]
    exact ⟨by simp, hcard⟩
  | cons ev rest ih =>
    intro x_cur mid_rev curSet hset hcard
    cases ev with
    | retract S_inv =>
      dsimp only [extBuildTailSpine]
      have hset' : curSet =
          insert x_cur (accessedClauses (stripExtraDrops (.retract S_inv :: mid_rev))) := hset
      have hrec := ih x_cur (.retract S_inv :: mid_rev) curSet hset' hcard
      refine ⟨?_, hrec.2⟩
      have hrev : (.retract S_inv :: mid_rev).reverse ++ rest =
          mid_rev.reverse ++ (.retract S_inv :: rest) := by simp
      rw [← hrev]
      exact hrec.1
    | extraLiveDrop p =>
      dsimp only [extBuildTailSpine]
      have hset' : curSet =
          insert x_cur (accessedClauses (stripExtraDrops (.extraLiveDrop p :: mid_rev))) := hset
      have hrec := ih x_cur (.extraLiveDrop p :: mid_rev) curSet hset' hcard
      refine ⟨?_, hrec.2⟩
      have hrev : (.extraLiveDrop p :: mid_rev).reverse ++ rest =
          mid_rev.reverse ++ (.extraLiveDrop p :: rest) := by simp
      rw [← hrev]
      exact hrec.1
    | access c =>
      dsimp only [extBuildTailSpine]
      split_ifs with hle
      · have hset' : insert c curSet =
            insert x_cur (accessedClauses (stripExtraDrops (.access c :: mid_rev))) := by
          rw [hset]
          dsimp only [stripExtraDrops, accessedClauses]
          rw [Finset.insert_comm]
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
        · dsimp only [extFlattenTailPhases]
          rw [List.cons_append]
          exact congrArg (fun l ↦ mid_rev.reverse ++ (.access c :: l)) hrec.1
        · dsimp only [stripTailPhases, PhaseSpineProps]
          rw [stripExtraDrops_reverse, accessedClauses_reverse, ← hset]
          exact ⟨hcur_eq_k, hc_not, hrec.2⟩

lemma lruExtLoads_tailPhases_le {Clause : Type*} [DecidableEq Clause] {k : ℕ} (hk : 1 ≤ k)
    (tl : List (Clause × List (ExtendedLedgerEvent Clause))) :
    ∀ (x_prev : Clause) (mid_prev : List (LedgerStreamEvent Clause))
      (rev : Finset Clause) (cache : List Clause),
      PhaseSpineProps k x_prev mid_prev (stripTailPhases tl) →
      ValidExtendedClauseStream rev (extFlattenTailPhases tl) →
      cache.Nodup → cache.length ≤ k →
      lruExtLoads k cache (extFlattenTailPhases tl) ≤
        tl.length * k + lruExtDrops k cache (extFlattenTailPhases tl) := by
  induction tl with
  | nil =>
    intro _ _ _ _ _ _ _ _
    simp [extFlattenTailPhases, lruExtLoads, lruExtDrops]
  | cons hd tl ih =>
    rcases hd with ⟨x_cur, mid_cur⟩
    intro x_prev mid_prev rev cache hprops hval hnd hlen
    dsimp only [stripTailPhases, PhaseSpineProps] at hprops
    rcases hprops with ⟨_, _, hprops_cur⟩
    dsimp only [extFlattenTailPhases] at hval ⊢
    rcases validExtendedClauseStream_append (.access x_cur :: mid_cur)
        (extFlattenTailPhases tl) rev hval with ⟨hval1, rev', hval2⟩
    have hcard1 : (accessedClauses (stripExtraDrops (.access x_cur :: mid_cur))).card ≤ k := by
      dsimp only [stripExtraDrops, accessedClauses]
      cases htl : stripTailPhases tl with
      | nil =>
        rw [htl] at hprops_cur
        exact hprops_cur
      | cons _ _ =>
        rw [htl] at hprops_cur
        exact le_of_eq hprops_cur.1
    rw [lruExtLoads_append, lruExtDrops_append]
    have hl1 : lruExtLoads k cache (.access x_cur :: mid_cur) ≤
        k + lruExtDrops k cache (.access x_cur :: mid_cur) := by
      have hb := lruExtLoads_single_phase_le_add_drops hk hval1 hcard1 hnd hlen
      omega
    have hwf1 := lruExtRunCache_preserves_wf hk (.access x_cur :: mid_cur) hnd hlen
    have hl2 := ih x_cur (stripExtraDrops mid_cur) rev'
      (lruExtRunCache k cache (.access x_cur :: mid_cur))
      hprops_cur hval2 hwf1.1 hwf1.2
    simp only [List.length_cons, Nat.add_mul, Nat.one_mul]
    omega

/-- **Theorem 2G(3c-+E), Discrete Phase Bounds with Extra Live Deletions `E` (Vol. III §C.7)**:
On any non-empty-access valid extended stream (`1 ≤ k_opt ≤ k`), greedy `k`-distinct phase
partitioning produces `P ≥ 1` phases such that `onLoads ≤ (P - 1) * k + k + E` and
`1 + (P - 1) * (k - k_opt + 1) ≤ optLoads`. -/
theorem thm2G_3_extended_lru_phase_bounds {Clause : Type*} [DecidableEq Clause]
    {k k_opt : ℕ} (hk_opt1 : 1 ≤ k_opt) (hle : k_opt ≤ k)
    {stream : List (ExtendedLedgerEvent Clause)} (hval : ValidExtendedClauseStream ∅ stream)
    (hne : (accessedClauses (stripExtraDrops stream)).Nonempty) :
    ∃ P : ℕ, 1 ≤ P ∧
      lruExtLoads k [] stream ≤ (P - 1) * k + k + lruExtDrops k [] stream ∧
      ∀ (C_end : Finset Clause) (optLoads : ℕ),
        ValidOfflineExec k_opt ∅ (stripExtraDrops stream) C_end optLoads →
        1 + (P - 1) * (k - k_opt + 1) ≤ optLoads := by
  have hk : 1 ≤ k := le_trans hk_opt1 hle
  cases hsplit : extSplitFirstAccess stream with
  | none =>
    exfalso
    have hall : accessedClauses (stripExtraDrops stream) = ∅ := by
      clear hval hne
      induction stream with
      | nil => rfl
      | cons ev es ih =>
        cases ev with
        | access c => simp [extSplitFirstAccess] at hsplit
        | retract S_inv =>
          dsimp only [extSplitFirstAccess] at hsplit
          cases hs : extSplitFirstAccess es with
          | none => simpa [stripExtraDrops] using ih hs
          | some _ => rw [hs] at hsplit; simp at hsplit
        | extraLiveDrop p =>
          dsimp only [extSplitFirstAccess] at hsplit
          cases hs : extSplitFirstAccess es with
          | none => simpa [stripExtraDrops] using ih hs
          | some _ => rw [hs] at hsplit; simp at hsplit
    rw [hall] at hne
    exact Finset.not_nonempty_empty hne
  | some triple =>
    rcases triple with ⟨ret₀, x₁, after₁⟩
    rcases extSplitFirstAccess_some stream hsplit with ⟨hstream_eq, hret_empty⟩
    let spine := extBuildTailSpine k x₁ [] {x₁} after₁
    have hspine := extBuildTailSpine_spec hk after₁ x₁ [] {x₁} (by simp) (by simpa using hk)
    dsimp only at hspine
    simp only [List.reverse_nil, List.nil_append] at hspine
    let mid₁ := spine.1
    let tl := spine.2
    have hdecomp1 : stream = (ret₀ ++ (.access x₁ :: mid₁)) ++ extFlattenTailPhases tl := by
      rw [hstream_eq]
      have hcons : .access x₁ :: after₁ = (.access x₁ :: mid₁) ++ extFlattenTailPhases tl := by
        rw [List.cons_append, ← hspine.1]
      rw [hcons, List.append_assoc]
    refine ⟨tl.length + 1, by omega, ?_, ?_⟩
    · simp only [Nat.add_sub_cancel]
      rw [hdecomp1] at hval ⊢
      rcases validExtendedClauseStream_append (ret₀ ++ (.access x₁ :: mid₁))
          (extFlattenTailPhases tl) ∅ hval with ⟨hv1, rev', hv2⟩
      have hcard1 :
          (accessedClauses (stripExtraDrops (ret₀ ++ (.access x₁ :: mid₁)))).card ≤ k := by
        rw [stripExtraDrops_append, accessedClauses_append, hret_empty, Finset.empty_union]
        dsimp only [stripExtraDrops, accessedClauses]
        exact (show ∀ l, PhaseSpineProps k x₁ (stripExtraDrops mid₁) l →
            (insert x₁ (accessedClauses (stripExtraDrops mid₁))).card ≤ k from
          fun | [], h => h | _ :: _, h => le_of_eq h.1) (stripTailPhases tl) hspine.2
      rw [lruExtLoads_append, lruExtDrops_append]
      have hl1 : lruExtLoads k [] (ret₀ ++ (.access x₁ :: mid₁)) ≤
          k + lruExtDrops k [] (ret₀ ++ (.access x₁ :: mid₁)) := by
        have hb := lruExtLoads_single_phase_le_add_drops hk hv1 hcard1 List.nodup_nil
          (Nat.zero_le k)
        omega
      have hwf1 := lruExtRunCache_preserves_wf hk (ret₀ ++ (.access x₁ :: mid₁))
        List.nodup_nil (Nat.zero_le k)
      have hl2 := lruExtLoads_tailPhases_le hk tl x₁ (stripExtraDrops mid₁) rev'
        (lruExtRunCache k [] (ret₀ ++ (.access x₁ :: mid₁))) hspine.2 hv2 hwf1.1 hwf1.2
      omega
    · intro C_end optLoads hexec
      have hdecomp_strip : stripExtraDrops stream =
          (stripExtraDrops ret₀ ++ [.access x₁]) ++
            flattenShiftedIntervals (stripExtraDrops mid₁) (stripTailPhases tl) := by
        rw [flattenShiftedIntervals_eq, hdecomp1, stripExtraDrops_append, stripExtraDrops_append,
          stripExtraDrops_extFlattenTailPhases]
        dsimp only [stripExtraDrops]
        simp [List.append_assoc]
      rw [hdecomp_strip] at hexec
      have h0_card : (∅ : Finset Clause).card ≤ k_opt := by simp
      rcases ValidOfflineExec.split_append (stripExtraDrops ret₀ ++ [.access x₁])
          (flattenShiftedIntervals (stripExtraDrops mid₁) (stripTailPhases tl)) h0_card hexec with
        ⟨C₁, l_first, l_rest, he_first, he_rest, rfl⟩
      have hC₁ := ValidOfflineExec.mem_end_after_trailing_access h0_card he_first
      have hx₁_sub : ({x₁} : Finset Clause) ⊆
          accessedClauses (stripExtraDrops ret₀ ++ [.access x₁]) := by
        rw [accessedClauses_append, hret_empty]
        simp
      have hl_first : 1 ≤ l_first := by
        have hb := opt_interval_loads_lower_bound he_first hx₁_sub
        simpa using hb
      have hl_rest := opt_loads_shifted_intervals_ge hk_opt1 hle (stripTailPhases tl)
        x₁ (stripExtraDrops mid₁) C₁ C_end l_rest hspine.2 hC₁.1 hC₁.2 he_rest
      rw [stripTailPhases_length] at hl_rest
      simp only [Nat.add_sub_cancel]
      omega

/-- **Theorem 2G(3c-+E) (Competitive LRU Clause-Reload Bound with `+ E` Extra Live Deletions,
Vol. I Eq. 4.1s & Vol. III §C.7)**:
On any valid interleaved stream of clause accesses, permanent retractions, and online
`.extraLiveDrop` resident live-page deletions (`1 ≤ k_opt ≤ k`, `onLoads = lruExtLoads k [] stream`,
`E = lruExtDrops k [] stream`), relative to *every* capacity-`k_opt` offline execution (`ValidOfflineExec`
or `ValidStrictOfflineExec`):
`(onLoads : ℚ) ≤ ((k : ℚ) / (k - k_opt + 1 : ℚ)) * (optLoads : ℚ) + k + E`. -/
theorem thm2G_3_competitive_lru_with_extra_live_drops_rat {Clause : Type*} [DecidableEq Clause]
    {k k_opt : ℕ} (hk_opt1 : 1 ≤ k_opt) (hle : k_opt ≤ k)
    {stream : List (ExtendedLedgerEvent Clause)} (hval : ValidExtendedClauseStream ∅ stream)
    {C_end : Finset Clause} {optLoads : ℕ}
    (hopt : ValidOfflineExec k_opt ∅ (stripExtraDrops stream) C_end optLoads) :
    let onLoads := lruExtLoads k [] stream
    let E := lruExtDrops k [] stream
    (onLoads : ℚ) ≤
      ((k : ℚ) / ((k : ℚ) - (k_opt : ℚ) + 1)) * (optLoads : ℚ) + (k : ℚ) + (E : ℚ) := by
  intro onLoads E
  have hd_eq : ((k - k_opt + 1 : ℕ) : ℚ) = (k : ℚ) - (k_opt : ℚ) + 1 := by
    rw [Nat.cast_add, Nat.cast_sub hle, Nat.cast_one]
  have hd_pos : (0 : ℚ) < (k : ℚ) - (k_opt : ℚ) + 1 := by
    rw [← hd_eq]
    exact_mod_cast (show 0 < k - k_opt + 1 by omega)
  by_cases hne : (accessedClauses (stripExtraDrops stream)).Nonempty
  · rcases thm2G_3_extended_lru_phase_bounds hk_opt1 hle hval hne with
      ⟨P, _, hon_le, hopt_ge⟩
    have hopt_low := hopt_ge C_end optLoads hopt
    have hmul_le : (P - 1) * (k - k_opt + 1) ≤ optLoads := by omega
    have hmul_q : ((P - 1 : ℕ) : ℚ) * ((k : ℚ) - (k_opt : ℚ) + 1) ≤ (optLoads : ℚ) := by
      rw [← hd_eq]
      exact_mod_cast hmul_le
    have hP_div : ((P - 1 : ℕ) : ℚ) ≤ (optLoads : ℚ) / ((k : ℚ) - (k_opt : ℚ) + 1) :=
      (le_div_iff₀ hd_pos).mpr hmul_q
    have hon_q : (onLoads : ℚ) ≤ ((P - 1 : ℕ) : ℚ) * (k : ℚ) + (k : ℚ) + (E : ℚ) := by
      have hc : (onLoads : ℚ) ≤ (((P - 1) * k + k + E : ℕ) : ℚ) := by exact_mod_cast hon_le
      simpa [Nat.cast_add, Nat.cast_mul, add_assoc] using hc
    have hmul_k : ((P - 1 : ℕ) : ℚ) * (k : ℚ) ≤
        ((optLoads : ℚ) / ((k : ℚ) - (k_opt : ℚ) + 1)) * (k : ℚ) :=
      mul_le_mul_of_nonneg_right hP_div (Nat.cast_nonneg k)
    have hrew : ((optLoads : ℚ) / ((k : ℚ) - (k_opt : ℚ) + 1)) * (k : ℚ) =
        ((k : ℚ) / ((k : ℚ) - (k_opt : ℚ) + 1)) * (optLoads : ℚ) := by ring
    linarith
  · rw [Finset.not_nonempty_iff_eq_empty] at hne
    have hnone : extSplitFirstAccess stream = none := by
      cases hs : extSplitFirstAccess stream with
      | none => rfl
      | some triple =>
        rcases triple with ⟨ret₀, x₁, after₁⟩
        rcases extSplitFirstAccess_some stream hs with ⟨heq, _⟩
        rw [heq, stripExtraDrops_append, accessedClauses_append] at hne
        have : x₁ ∈ accessedClauses (stripExtraDrops ret₀) ∪
            accessedClauses (stripExtraDrops (.access x₁ :: after₁)) :=
          Finset.mem_union_right _ (Finset.mem_insert_self x₁ _)
        rw [hne] at this
        simp at this
    have hon0 : onLoads = 0 := extSplitFirstAccess_none k stream hnone
    rw [hon0]
    simp only [Nat.cast_zero]
    have hnn1 : (0 : ℚ) ≤ ((k : ℚ) / ((k : ℚ) - (k_opt : ℚ) + 1)) * (optLoads : ℚ) :=
      mul_nonneg (div_nonneg (Nat.cast_nonneg k) hd_pos.le) (Nat.cast_nonneg optLoads)
    have hnn2 : (0 : ℚ) ≤ (k : ℚ) + (E : ℚ) := by positivity
    linarith

/-- Strict cumulative-revocation specialization of Eq. (4.1s) over `ℚ`. -/
theorem thm2G_3_competitive_lru_with_extra_live_drops_strict_rat {Clause : Type*}
    [DecidableEq Clause] {k k_opt : ℕ} (hk_opt1 : 1 ≤ k_opt) (hle : k_opt ≤ k)
    {stream : List (ExtendedLedgerEvent Clause)} (hval : ValidExtendedClauseStream ∅ stream)
    {C_end : Finset Clause} {optLoads : ℕ}
    (hopt : ValidStrictOfflineExec k_opt ∅ ∅ (stripExtraDrops stream) C_end optLoads) :
    let onLoads := lruExtLoads k [] stream
    let E := lruExtDrops k [] stream
    (onLoads : ℚ) ≤
      ((k : ℚ) / ((k : ℚ) - (k_opt : ℚ) + 1)) * (optLoads : ℚ) + (k : ℚ) + (E : ℚ) :=
  thm2G_3_competitive_lru_with_extra_live_drops_rat hk_opt1 hle hval hopt.toValidOfflineExec

/-- Physical-isolation (`E = 0`) pure-LRU corollary over `ℚ`, derived immediately from
`thm2G_3_competitive_lru_with_extra_live_drops_rat` via `embedPureLedgerStream`. -/
theorem thm2G_3_physical_isolation_pure_lru_rat_corollary {Clause : Type*} [DecidableEq Clause]
    {k k_opt : ℕ} (hk_opt1 : 1 ≤ k_opt) (hle : k_opt ≤ k)
    {stream : List (LedgerStreamEvent Clause)} (hval : ValidClauseStream ∅ stream)
    {C_end : Finset Clause} {optLoads : ℕ}
    (hopt : ValidOfflineExec k_opt ∅ stream C_end optLoads) :
    (lruLoads k [] stream : ℚ) ≤
      ((k : ℚ) / ((k : ℚ) - (k_opt : ℚ) + 1)) * (optLoads : ℚ) + (k : ℚ) := by
  have hext_val : ValidExtendedClauseStream ∅ (embedPureLedgerStream stream) := by
    rw [validExtendedClauseStream_iff_strip, stripExtraDrops_embedPure]
    exact hval
  have hopt_ext : ValidOfflineExec k_opt ∅
      (stripExtraDrops (embedPureLedgerStream stream)) C_end optLoads := by
    rwa [stripExtraDrops_embedPure]
  have hb := thm2G_3_competitive_lru_with_extra_live_drops_rat hk_opt1 hle hext_val hopt_ext
  dsimp only at hb
  rcases lruExt_embedPure_eq k stream [] with ⟨hloads, hdrops, _⟩
  rw [hloads, hdrops] at hb
  simpa using hb

/-- Extended `7`-access `[A, B, A, B, A, B, A]` stream for Counterexample C71(a) (`false = A`,
`true = B`, zero retractions) where same-cache `(1, 2)` hysteresis drops the oldest resident live
page back to occupancy `1` whenever occupancy hits `2`. -/
def c71aExtStream : List (ExtendedLedgerEvent Bool) :=
  [.access false,
   .access true, .extraLiveDrop false,
   .access false, .extraLiveDrop true,
   .access true, .extraLiveDrop false,
   .access false, .extraLiveDrop true,
   .access true, .extraLiveDrop false,
   .access false]

/-- **Counterexample C71(a) (Same-Cache `(1, 2)` Hysteresis Breaks `E = 0` Pure-LRU Bound,
Restored by `+ E`, Vol. I Eq. 4.1s & Vol. IV Table C71(a))**:
At `k = k_opt = 2` on `[A, B, A, B, A, B, A]` (`7` steps, zero retractions):
1. Same-cache `(1, 2)` hysteresis pays `onLoads = 7` loads and `E = 5` live resident deletions;
2. `OPT(2)` (attained by pure `2`-slot LRU under `ValidStrictOfflineExec`) pays `optLoads = 2` loads;
3. Without `+ E`, `7 > ((2 : ℚ) / (2 - 2 + 1)) * 2 + 2 = 6` strictly violates the `E = 0` bound;
4. Including `+ E` (`E = 5`) restores Eq. (4.1s): `7 ≤ 6 + 5 = 11`. -/
theorem c71a_same_cache_hysteresis_breaks_pure_lru_bound :
    let demandStream := stripExtraDrops c71aExtStream
    let onLoads := lruExtLoads 2 [] c71aExtStream
    let E := lruExtDrops 2 [] c71aExtStream
    let optLoads := lruLoads 2 [] demandStream
    ValidExtendedClauseStream ∅ c71aExtStream ∧
      demandStream.length = 7 ∧
      onLoads = 7 ∧
      E = 5 ∧
      optLoads = 2 ∧
      ValidStrictOfflineExec 2 ∅ ∅ demandStream
        (lruRunCache 2 [] demandStream).toFinset optLoads ∧
      (((2 : ℚ) / ((2 : ℚ) - (2 : ℚ) + 1)) * (optLoads : ℚ) + (2 : ℚ) = 6) ∧
      ((onLoads : ℚ) > ((2 : ℚ) / ((2 : ℚ) - (2 : ℚ) + 1)) * (optLoads : ℚ) + (2 : ℚ)) ∧
      ((onLoads : ℚ) ≤
        ((2 : ℚ) / ((2 : ℚ) - (2 : ℚ) + 1)) * (optLoads : ℚ) + (2 : ℚ) + (E : ℚ)) := by
  intro demandStream onLoads E optLoads
  have hval_ext : ValidExtendedClauseStream ∅ c71aExtStream := by
    simp [ValidExtendedClauseStream, c71aExtStream]
  have hval_dem : ValidClauseStream ∅ demandStream :=
    (validExtendedClauseStream_iff_strip ∅ c71aExtStream).mp hval_ext
  have hlen7 : demandStream.length = 7 := by decide
  have hon7 : onLoads = 7 := by decide
  have hE5 : E = 5 := by decide
  have hopt2 : optLoads = 2 := by decide
  have hstrict : ValidStrictOfflineExec 2 ∅ ∅ demandStream
      (lruRunCache 2 [] demandStream).toFinset optLoads :=
    lru_satisfies_validStrictOfflineExec (by decide) hval_dem
  refine ⟨hval_ext, hlen7, hon7, hE5, hopt2, hstrict, ?_, ?_, ?_⟩
  · rw [hopt2]; norm_num
  · rw [hon7, hopt2]; norm_num
  · rw [hon7, hopt2, hE5]; norm_num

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

/-- Intra-segment structured support-cache trajectory predicate requiring that within the segment
`0 .. T_seg`, both the feasible support family `ℱ_traj t ≡ ℱ_fixed` and nonnegative component cost
vector `c_traj t ≡ c_fixed` remain constant while paid sets `V_traj` grow monotonically
(Vol. I §3.4 Theorem 2G(3) & Vol. III §C.7). -/
structure IsStructuredFixedSegmentRun {U : Type*} [DecidableEq U]
    (τ ε : ℝ) (T_seg : ℕ)
    (c_traj : ℕ → U → ℝ)
    (ℱ_traj : ℕ → Finset (Finset U))
    (V_traj : ℕ → Finset U)
    (R_seg : ℕ) (t_rec : ℕ → ℕ) (A_rec : ℕ → Finset U) : Prop where
  fixed_cost   : ∃ c_fixed : U → ℝ, (∀ u, 0 ≤ c_fixed u) ∧ ∀ t ≤ T_seg, c_traj t = c_fixed
  fixed_family : ∃ ℱ_fixed : Finset (Finset U), ∀ t ≤ T_seg, ℱ_traj t = ℱ_fixed
  mono_paid    : ∀ t₁ t₂, t₁ ≤ t₂ → t₂ ≤ T_seg → V_traj t₁ ⊆ V_traj t₂
  one_le_R     : 1 ≤ R_seg
  t_zero       : t_rec 0 = 0
  t_strict     : ∀ k, k + 1 < R_seg → t_rec k < t_rec (k + 1)
  t_le_T       : ∀ k, k < R_seg → t_rec k ≤ T_seg
  minimizer    : ∀ k, k < R_seg →
    IsParamMinimizer (c_traj (t_rec k)) τ (ℱ_traj (t_rec k)) (V_traj (t_rec k)) (A_rec k)
  trigger      : ∀ k, k + 1 < R_seg →
    (1 + ε) * paramCost (c_traj (t_rec (k + 1))) τ (A_rec (k + 1)) (V_traj (t_rec (k + 1))) <
      paramCost (c_traj (t_rec (k + 1))) τ (A_rec k) (V_traj (t_rec (k + 1)))

/-- **Theorem 2G(3d-Structured) (Structured Fixed-`(ℱ, c)` + Monotone-`V_t` Segmented Support
Recovery Bound, Vol. I §3.4 & Vol. III §C.7)**:
When `E_seg` non-monotone / candidate-family-change / cost-change events partition the timeline into
`s ≤ E_seg + 1` segments, and within each segment `(ℱ_t, c_t)` is fixed while `V_t` is monotone
non-decreasing, each segment incurs at most `RStar τ ε` recoveries and total recoveries satisfy
`∑_{i < s} R_i ≤ (E_seg + 1) * RStar τ ε`. -/
theorem thm2G_3_structured_fixed_family_cost_segmented_recovery_bound {U : Type*} [DecidableEq U]
    {τ ε : ℝ} (hτ0 : 0 < τ) (hτ1 : τ ≤ 1) (hε : 0 < ε)
    {s E_seg : ℕ} (hseg : s ≤ E_seg + 1)
    {T R : Fin s → ℕ}
    {c_traj : Fin s → ℕ → U → ℝ}
    {ℱ_traj : Fin s → ℕ → Finset (Finset U)}
    {V_traj : Fin s → ℕ → Finset U}
    {t_rec : Fin s → ℕ → ℕ}
    {A_rec : Fin s → ℕ → Finset U}
    (hruns : ∀ i : Fin s,
      IsStructuredFixedSegmentRun τ ε (T i) (c_traj i) (ℱ_traj i) (V_traj i)
        (R i) (t_rec i) (A_rec i)) :
    (∀ i : Fin s, R i ≤ RStar τ ε) ∧
      ∑ i : Fin s, R i ≤ (E_seg + 1) * RStar τ ε := by
  have hper_seg : ∀ i : Fin s, R i ≤ RStar τ ε := by
    intro i
    have hr := hruns i
    rcases hr.fixed_cost with ⟨c_fix, hc_nn, hc_eq⟩
    rcases hr.fixed_family with ⟨ℱ_fix, hℱ_eq⟩
    have hseq : IsLazyExactRecoverySeq c_fix τ ε ℱ_fix (T i) (V_traj i)
        (R i) (t_rec i) (A_rec i) := {
      one_le_R := hr.one_le_R
      t_zero := hr.t_zero
      t_strict := hr.t_strict
      t_le_T := hr.t_le_T
      minimizer := fun k hk ↦ by
        have ht := hr.t_le_T k hk
        have hm := hr.minimizer k hk
        rwa [hc_eq (t_rec i k) ht, hℱ_eq (t_rec i k) ht] at hm
      trigger := fun k hk ↦ by
        have ht := hr.t_le_T (k + 1) hk
        have htr := hr.trigger k hk
        rwa [hc_eq (t_rec i (k + 1)) ht] at htr
    }
    exact thm4C_2_unconditional_upper_bound hc_nn hτ0 hτ1 hε hr.mono_paid hseq
  refine ⟨hper_seg, ?_⟩
  calc ∑ i : Fin s, R i
      ≤ ∑ _i : Fin s, RStar τ ε := Finset.sum_le_sum fun i _ ↦ hper_seg i
    _ = s * RStar τ ε := by simp
    _ ≤ (E_seg + 1) * RStar τ ε := Nat.mul_le_mul_right (RStar τ ε) hseg

/-- **Theorem 2G(3d-VaryingBridge) (DynamicSupportCache Drift Bridge & Necessity of Fixed
Intra-Segment `ℱ`, Vol. I §3.4 & Vol. IV Table C69(a))**:
1. **Varying-objective bridge to `DynamicSupportCache`**: When positive support objectives
   `f_t(A) > 0` vary within a segment over candidate pool `𝒳`, lazy `(1 + ε)`-triggered exact
   recoveries are bounded by `1 + ⌊(∑_{s=1}^T projectiveDrift 𝒳 h𝒳 f s) / log(1 + ε)⌋₊`
   (`AlayaFormal.SharedCost.thm4C_1_projective_drift_lazy_recovery_bound`);
2. **Necessity of fixed intra-segment `ℱ` (C69(a))**: Even with `E_seg = 0` retractions (`s = 1`),
   `V_t ≡ ∅` (monotone!), fixed weights `c(k) = (1/3)^k`, and `τ = 1, ε = 1`, allowing `ℱ_t` to
   expand by one cheaper singleton `{t}` per step forces a recovery trigger at **every** step
   `0 .. T` (`R = T + 1 > (0 + 1) * RStar 1 1` at `T = RStar 1 1`). -/
theorem thm2G_3_varying_family_drift_bridge_and_c69a_necessity :
    ((∀ {U : Type} (𝒳 : Finset (Finset U)) (h𝒳 : 𝒳.Nonempty)
        {f : ℕ → Finset U → ℝ} {T R : ℕ} (_hf : ∀ s ≤ T, ∀ A ∈ 𝒳, 0 < f s A)
        {ε : ℝ} (_hε : 0 < ε) {t : ℕ → ℕ} {A_rec : ℕ → Finset U},
        t 0 = 0 →
        (∀ k, k + 1 < R → t k < t (k + 1)) →
        (∀ k, k < R → t k ≤ T) →
        (∀ k, k < R → A_rec k ∈ 𝒳) →
        (∀ k, k < R → ∀ A ∈ 𝒳, f (t k) (A_rec k) ≤ f (t k) A) →
        (∀ k, k + 1 < R → (1 + ε) * f (t (k + 1)) (A_rec (k + 1)) < f (t (k + 1)) (A_rec k)) →
        R ≤ 1 + ⌊(∑ s ∈ Finset.Icc 1 T, projectiveDrift 𝒳 h𝒳 f s) / Real.log (1 + ε)⌋₊) ∧
      (let T := RStar 1 1
       let c : ℕ → ℝ := fun k ↦ ((1 : ℝ) / 3) ^ k
       let ℱ_t : ℕ → Finset (Finset ℕ) := fun t ↦ (Finset.range (t + 1)).image fun k ↦ {k}
       let V_t : ℕ → Finset ℕ := fun _ ↦ ∅
       let A_rec : ℕ → Finset ℕ := fun k ↦ {k}
       (∀ t₁ t₂, t₁ ≤ t₂ → V_t t₁ ⊆ V_t t₂) ∧
       (∀ k ≤ T, IsParamMinimizer c 1 (ℱ_t k) (V_t k) (A_rec k)) ∧
       (∀ k < T,
         (1 + (1 : ℝ)) * paramCost c 1 (A_rec (k + 1)) (V_t (k + 1)) <
           paramCost c 1 (A_rec k) (V_t (k + 1))) ∧
       (0 + 1) * RStar 1 1 < T + 1)) := by
  refine ⟨?_, ?_⟩
  · intro U 𝒳 h𝒳 f T R hf ε hε t A_rec ht0 ht_str ht_le hmem hmin htrig
    have hα : (1 : ℝ) < 1 + ε := by linarith
    have hb := (thm4C_1_projective_drift_lazy_recovery_bound 𝒳 h𝒳 hf
      (β := 1) (α := 1 + ε) le_rfl hα ht0 ht_str ht_le hmem
      (fun k hk A hA ↦ by simpa using hmin k hk A hA)
      (fun k hk ↦ ⟨A_rec (k + 1), hmem (k + 1) hk, htrig k hk⟩)).2
    rwa [div_one] at hb
  · intro T c ℱ_t V_t A_rec
    have hpc : ∀ k : ℕ, paramCost c 1 {k} ∅ = ((1 : ℝ) / 3) ^ k := by
      intro k
      unfold paramCost
      simp [setCost, c]
    refine ⟨fun _ _ _ ↦ Finset.Subset.rfl, ?_, ?_, by dsimp [T]; omega⟩
    · intro k _
      refine ⟨Finset.mem_image.mpr ⟨k, Finset.mem_range.mpr (by omega), rfl⟩, ?_⟩
      intro B hB
      rcases Finset.mem_image.mp hB with ⟨j, hj_range, rfl⟩
      have hjk : j ≤ k := by rw [Finset.mem_range] at hj_range; omega
      dsimp only [V_t, A_rec]
      rw [hpc k, hpc j]
      exact pow_le_pow_of_le_one (by norm_num) (by norm_num) hjk
    · intro k _
      dsimp only [V_t, A_rec]
      rw [hpc (k + 1), hpc k, pow_succ]
      have hpos : (0 : ℝ) < ((1 : ℝ) / 3) ^ k := by positivity
      linarith

end Theorem2G3

/-! ## Pinned Issuance Under Soft Eviction

These safety consequences complement the canonical C66 reference-count and sealing examples;
they do not rename C66(a) or C66(b), which have different statements in Volume IV. -/

/-- The logical envelope belongs to the pinned zone. The soft zone can cache arbitrary navigation
or utility data, but does not supply premises for a universal issuance certificate. -/
structure DualZoneIssuanceState (W Soft : Type*) where
  pin : Set W
  soft : List Soft

/-- A nonempty pinned envelope certifies the universal target. -/
def CanIssueFromPins {W Soft : Type*} (st : DualZoneIssuanceState W Soft) (Q : Set W) : Prop :=
  st.pin.Nonempty ∧ st.pin ⊆ Q

/-- Arbitrary soft replacement includes every drop, eviction, and reordering of the soft zone. -/
def replaceSoftZone {W Soft : Type*} (st : DualZoneIssuanceState W Soft)
    (soft' : List Soft) : DualZoneIssuanceState W Soft :=
  { st with soft := soft' }

/-- Soft eviction preserves both the issuance decision and its zero-false-issuance meaning.
Soundness is a logical containment of all compatible worlds, independent of their probabilities. -/
theorem thm2G_1_dual_zone_soft_eviction_zero_false_issuance {W Soft : Type*}
    {Ω Q : Set W} (hΩ : Ω.Nonempty) (st : DualZoneIssuanceState W Soft)
    (hsound : Ω ⊆ st.pin) (soft' : List Soft) :
    (replaceSoftZone st soft').pin.Nonempty ∧
    Ω ⊆ (replaceSoftZone st soft').pin ∧
    (CanIssueFromPins (replaceSoftZone st soft') Q ↔ CanIssueFromPins st Q) ∧
    (CanIssueFromPins (replaceSoftZone st soft') Q → Ω ⊆ Q) := by
  refine ⟨hΩ.mono hsound, hsound, Iff.rfl, ?_⟩
  intro hissue
  exact hsound.trans hissue.2

/-- Positive issuance survives complete soft-zone erasure with a genuinely excluded false world. -/
theorem dual_zone_soft_eviction_positive_witness :
    let st : DualZoneIssuanceState Bool ℕ := { pin := {false}, soft := [1, 2, 3] }
    CanIssueFromPins st {false} ∧
    CanIssueFromPins (replaceSoftZone st []) {false} ∧
    (replaceSoftZone st []).soft = [] ∧
    true ∉ (replaceSoftZone st []).pin := by
  refine ⟨⟨⟨false, rfl⟩, Set.Subset.rfl⟩, ⟨⟨false, rfl⟩, Set.Subset.rfl⟩, rfl, ?_⟩
  simp [replaceSoftZone]

/-- Actual one-slot LRU evicts a cold logical constraint when a soft entry is loaded. The resulting
envelope resurrects the false world, so the old issuance certificate cannot be reused. LRU alone
does not issue an answer; false issuance additionally requires this unsound certificate reuse. -/
theorem single_pool_lru_cold_constraint_resurrection :
    let Γ : Bool → Set Bool := fun c ↦ if c then Set.univ else {false}
    let envelope : List Bool → Set Bool := fun keys ↦ {w | ∀ c ∈ keys, w ∈ Γ c}
    let next := (lruStep 1 [false] (.access true)).1
    next = [true] ∧
    envelope [false] ⊆ ({false} : Set Bool) ∧
    true ∉ envelope [false] ∧
    true ∈ envelope next ∧
    ¬ envelope next ⊆ ({false} : Set Bool) := by
  intro Γ envelope next
  simp [envelope, Γ, next, lruStep, Set.subset_def]

/-- For every positive tolerance below one, a normalized full-support distribution passes the
`1 - δ` target-probability threshold while a false compatible world remains strictly positive. -/
theorem numerical_threshold_does_not_certify_universal_target {δ : ℝ}
    (hδ0 : 0 < δ) (hδ1 : δ < 1) :
    let p : Bool → ℝ := fun w ↦ if w then δ / 2 else 1 - δ / 2
    let Q : Finset Bool := {false}
    IsSimplexDist Finset.univ p ∧
    (∀ w : Bool, 0 < p w) ∧
    1 - δ ≤ ∑ w ∈ Q, p w ∧
    ∃ w ∈ (Finset.univ : Finset Bool), w ∉ Q ∧ 0 < p w := by
  intro p Q
  have hpos : ∀ w : Bool, 0 < p w := by
    intro w
    cases w <;> dsimp [p] <;> linarith
  refine ⟨⟨fun w _ ↦ (hpos w).le, ?_⟩, hpos, ?_, true, Finset.mem_univ _, by decide, hpos true⟩
  · simp [p]
  · simp only [Q, Finset.sum_singleton]
    dsimp [p]
    linarith

end AlayaFormal.OnlineState.SimulationCoverAndRecovery
