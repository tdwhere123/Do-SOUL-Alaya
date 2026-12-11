module

public import Mathlib.Analysis.SpecialFunctions.ExpDeriv
public import Mathlib.Analysis.SpecialFunctions.Log.Basic
public import Mathlib.Analysis.SpecialFunctions.Trigonometric.Basic
public import Mathlib.MeasureTheory.Integral.IntervalIntegral.Basic
public import Mathlib.MeasureTheory.Integral.IntervalIntegral.FundThmCalculus
public import Mathlib.MeasureTheory.Measure.Lebesgue.Basic
public import Mathlib.Data.Finset.Basic
public import Mathlib.Data.Finset.Card
public import Mathlib.Data.Finset.Lattice.Fold
public import Mathlib.Data.Fintype.BigOperators
public import Mathlib.Data.Fintype.Card
public import Mathlib.Data.Fintype.Pi
public import Mathlib.Data.Fintype.Pigeonhole
public import Mathlib.Algebra.Order.Floor.Ring
public import Mathlib.Algebra.Order.Floor.Semiring
public import Mathlib.Tactic.Linarith
public import Mathlib.Tactic.Ring
public import Mathlib.Tactic.FieldSimp
public import Mathlib.Tactic.Positivity

@[expose] public section

/-!
# Exact Safety Interface × Hilbert Projective Log-Quantization, Approximate DP, and State Lower Bounds

Formalizes Volume I §3.1 (**Theorem 2B(1)–(3)**, Eq. 4.1a–4.1c) and Volume III Part I §I.3 / §C.3
(including **Counterexamples C44 and C45**):

1. **Hilbert Projective Metric `D_H`, Total Variation `d_TV`, Bayes Non-Expansiveness, C44, and
   Exact TV–Hilbert Contraction**:
   - `IsSupportedProb`, `hilbertDist`, `tvDist`, non-negativity, symmetry, triangle inequality on
     common support, bilateral positive scale invariance, and exact Bayes update non-expansiveness
     on shrunk support `S' = {ω ∈ S | 0 < L ω}` (zero rare-event amplification).
   - **Counterexample C44**: direct `d_TV` quantization suffers rare-observation posterior flip
     from arbitrarily small `d - d²` prior TV error to `2 / (3 - d) > 2 / 3` vs
     `2d / (1 + 2d - d²) → 0` posterior and `(1 + d) / (3 - d) > 1 / 3` conditional Bayes regret,
     while `D_H(p, q) = log((1 + d) / d) → +∞` flags the discrepancy at `t = 0`.
   - **Exact TV–Hilbert contraction inequality**: `d_TV(p, q) ≤ tanh(D_H(p, q) / 4)` proved via the
     elementary polynomial sum-of-squares identity
     `m (s - 1)² - (s² m - 1)(1 - m) = (s m - 1)² ≥ 0` (`s = exp(D_H / 2)`), plus `tanh x ≤ x`
     for `0 ≤ x`.
2. **Theorem 2B(1) (`Q_η` Log-Grid Quantization, Trajectory Bounds Eq. 4.1a, and Reachable State
   Count Eq. 4.1b)**:
   - Shifted log-grid quantization operator `logQuantize` (`Q_η`), support invariance, single-step
     error bound `D_H(r, Q_η(r)) ≤ η`, trajectory recursion bounds `D_H(p_t, p̂_t) ≤ (t + 1) η` and
     `d_TV(p_t, p̂_t) ≤ tanh((t + 1) η / 4)` (Eq. 4.1a), and reachable statistical state-count
     bound `(M + 1)^N - M^N` (Eq. 4.1b).
3. **Theorem 2B(2) (Approximate Dynamic Programming & Hard Safety Zero-Slack, Eq. 4.1c — Both
   Models)**:
   - One-step predictive kernel TV contraction `d_TV(P(· | p, κ, a), P(· | p̂, κ, a)) ≤ d_TV(p, p̂)`,
     pathwise hard-budget and certificate zero-slack admissibility governed exclusively by exact
     interface `κ_t`, full-history optimality equivalence of backward Bellman recursion, and
     performance bounds for **both** the base interface-terminal model (`r(κ_H) ∈ [0, 1]`,
     `α_H = 0`, Eq. 4.1c, with `η = 4 ε / (H (H + 1))` tuning) and the extended posterior-driven
     terminal decision model (`a_H ∈ A_term(κ_H)`, `r(ω, κ_H, a_H) ∈ [0, 1]`, `α_H = δ_H`).
4. **Theorem 2B(3) & Counterexample C45 (Two-World Free-External-Clock State Lower Bound and
   Infinite-Horizon Impossibility)**:
   - In the symmetric binary observation model (`W ∈ {0, 1}` uniform, `p ∈ (1/2, 1)`), any
     deterministic summary automaton with per-layer state bound `|Q_t| ≤ M` on odd horizon
     `H = 2m + 1 ≥ 2M + 1` (even freely reading external clock `t` and using randomized terminal
     guesses `γ : Q_H → [0, 1]`) admits a positive-probability length-`H` history with conditional
     Bayes regret `≥ (2p - 1) / 2` (`≥ 2p - 1` for deterministic guesses `γ ∈ {0, 1}`), implying
     strict incompatibility of infinite horizon, fixed finite state bound `M`, and worst-history
     conditional regret `< (2p - 1) / 2`.

Module cohesion note: all four sections share `IsSupportedProb`, `hilbertDist`, `tvDist`,
`shrunkSupport`, `bayesUpdate`, `logQuantize`, and `tanh` contraction lemmas to close Theorem 2B
end-to-end within one self-contained domain module.
-/

namespace AlayaFormal.OnlineState

/-! ## Section 1: Hilbert Projective Metric `D_H`, Total Variation `d_TV`, C44, and Contraction -/

section HilbertAndTotalVariation

/-- Probability distribution supported strictly on a finite set `S : Finset Ω`:
strictly positive on `S`, zero outside `S`, and summing to `1` on `S`. -/
structure IsSupportedProb {Ω : Type*} (S : Finset Ω) (p : Ω → ℝ) : Prop where
  pos_on : ∀ ω ∈ S, 0 < p ω
  zero_off : ∀ ω, ω ∉ S → p ω = 0
  sum_eq_one : ∑ ω ∈ S, p ω = 1

theorem IsSupportedProb.nonempty {Ω : Type*} {S : Finset Ω} {p : Ω → ℝ}
    (hp : IsSupportedProb S p) : S.Nonempty := by
  by_contra hemp
  rw [Finset.not_nonempty_iff_eq_empty] at hemp
  have h1 := hp.sum_eq_one
  rw [hemp, Finset.sum_empty] at h1
  norm_num at h1

theorem IsSupportedProb.nonneg_on {Ω : Type*} {S : Finset Ω} {p : Ω → ℝ}
    (hp : IsSupportedProb S p) : ∀ ω ∈ S, 0 ≤ p ω :=
  fun ω hω ↦ le_of_lt (hp.pos_on ω hω)

/-- Hilbert projective metric `D_H(p, q) = max_{ω ∈ S} log(p ω / q ω) - min_{ω ∈ S} log(p ω / q ω)`
on a finite nonempty support `S` (Vol. I Eq. 0.6, §3.1). -/
noncomputable def hilbertDist {Ω : Type*} (S : Finset Ω) (hS : S.Nonempty)
    (p q : Ω → ℝ) : ℝ :=
  S.sup' hS (fun ω ↦ Real.log (p ω / q ω)) - S.inf' hS (fun ω ↦ Real.log (p ω / q ω))

/-- Half-`L¹` total variation distance `d_TV(p, q) = (1 / 2) * ∑_{ω ∈ S} |p ω - q ω|`
on finite support `S` (Vol. I §3.1). -/
noncomputable def tvDist {Ω : Type*} (S : Finset Ω) (p q : Ω → ℝ) : ℝ :=
  (1 / 2 : ℝ) * ∑ ω ∈ S, |p ω - q ω|

/-- Exact pairwise log-ratio difference characterization of `hilbertDist S hS p q ≤ D`. -/
theorem hilbertDist_le_iff {Ω : Type*} (S : Finset Ω) (hS : S.Nonempty)
    (p q : Ω → ℝ) (D : ℝ) :
    hilbertDist S hS p q ≤ D ↔
      ∀ ω₁ ∈ S, ∀ ω₂ ∈ S,
        Real.log (p ω₁ / q ω₁) - Real.log (p ω₂ / q ω₂) ≤ D := by
  unfold hilbertDist
  rw [sub_le_iff_le_add', Finset.sup'_le_iff]
  constructor
  · intro h ω₁ hω₁ ω₂ hω₂
    have h1 : Real.log (p ω₁ / q ω₁) - D ≤ S.inf' hS (fun ω ↦ Real.log (p ω / q ω)) := by
      linarith [h ω₁ hω₁]
    have h2 : S.inf' hS (fun ω ↦ Real.log (p ω / q ω)) ≤ Real.log (p ω₂ / q ω₂) :=
      Finset.inf'_le (fun ω ↦ Real.log (p ω / q ω)) hω₂
    linarith
  · intro h ω₁ hω₁
    suffices Real.log (p ω₁ / q ω₁) - D ≤ S.inf' hS (fun ω ↦ Real.log (p ω / q ω)) by linarith
    rw [Finset.le_inf'_iff]
    intro ω₂ hω₂
    linarith [h ω₁ hω₁ ω₂ hω₂]

theorem sub_log_le_hilbertDist {Ω : Type*} (S : Finset Ω) (hS : S.Nonempty)
    (p q : Ω → ℝ) {ω₁ ω₂ : Ω} (hω₁ : ω₁ ∈ S) (hω₂ : ω₂ ∈ S) :
    Real.log (p ω₁ / q ω₁) - Real.log (p ω₂ / q ω₂) ≤ hilbertDist S hS p q :=
  (hilbertDist_le_iff S hS p q (hilbertDist S hS p q)).mp le_rfl ω₁ hω₁ ω₂ hω₂

/-- `hilbertDist` is always non-negative. -/
theorem hilbertDist_nonneg {Ω : Type*} (S : Finset Ω) (hS : S.Nonempty) (p q : Ω → ℝ) :
    0 ≤ hilbertDist S hS p q := by
  rcases hS with ⟨ω₀, hω₀⟩
  have h := sub_log_le_hilbertDist S ⟨ω₀, hω₀⟩ p q hω₀ hω₀
  linarith

/-- `hilbertDist S hS p p = 0` for positive `p` on `S`. -/
theorem hilbertDist_self {Ω : Type*} (S : Finset Ω) (hS : S.Nonempty)
    {p : Ω → ℝ} (hp : ∀ ω ∈ S, 0 < p ω) :
    hilbertDist S hS p p = 0 := by
  apply le_antisymm _ (hilbertDist_nonneg S hS p p)
  rw [hilbertDist_le_iff]
  intro ω₁ hω₁ ω₂ hω₂
  rw [div_self (ne_of_gt (hp ω₁ hω₁)), div_self (ne_of_gt (hp ω₂ hω₂)), sub_self]

/-- Symmetry `D_H(p, q) = D_H(q, p)` on `S`. -/
theorem hilbertDist_symm {Ω : Type*} (S : Finset Ω) (hS : S.Nonempty) (p q : Ω → ℝ) :
    hilbertDist S hS p q = hilbertDist S hS q p := by
  have hflip : ∀ ω ∈ S, Real.log (q ω / p ω) = -Real.log (p ω / q ω) := by
    intro ω hω
    have hinv : q ω / p ω = (p ω / q ω)⁻¹ := (inv_div (p ω) (q ω)).symm
    rw [hinv, Real.log_inv]
  apply le_antisymm
  · rw [hilbertDist_le_iff]
    intro ω₁ hω₁ ω₂ hω₂
    have hbound := sub_log_le_hilbertDist S hS q p hω₂ hω₁
    rw [hflip ω₂ hω₂, hflip ω₁ hω₁] at hbound
    linarith
  · rw [hilbertDist_le_iff]
    intro ω₁ hω₁ ω₂ hω₂
    have hbound := sub_log_le_hilbertDist S hS p q hω₂ hω₁
    rw [hflip ω₁ hω₁, hflip ω₂ hω₂]
    linarith

/-- Triangle inequality `D_H(p, r) ≤ D_H(p, q) + D_H(q, r)` on common support `S`. -/
theorem hilbertDist_triangle {Ω : Type*} (S : Finset Ω) (hS : S.Nonempty)
    {p q r : Ω → ℝ}
    (hp : ∀ ω ∈ S, 0 < p ω) (hq : ∀ ω ∈ S, 0 < q ω) (hr : ∀ ω ∈ S, 0 < r ω) :
    hilbertDist S hS p r ≤ hilbertDist S hS p q + hilbertDist S hS q r := by
  rw [hilbertDist_le_iff]
  intro ω₁ hω₁ ω₂ hω₂
  have hsplit : ∀ ω ∈ S,
      Real.log (p ω / r ω) = Real.log (p ω / q ω) + Real.log (q ω / r ω) := by
    intro ω hω
    have hmul : p ω / r ω = (p ω / q ω) * (q ω / r ω) := by
      field_simp [ne_of_gt (hq ω hω), ne_of_gt (hr ω hω)]
    rw [hmul, Real.log_mul (ne_of_gt (div_pos (hp ω hω) (hq ω hω)))
      (ne_of_gt (div_pos (hq ω hω) (hr ω hω)))]
  rw [hsplit ω₁ hω₁, hsplit ω₂ hω₂]
  have h1 := sub_log_le_hilbertDist S hS p q hω₁ hω₂
  have h2 := sub_log_le_hilbertDist S hS q r hω₁ hω₂
  linarith

/-- Bilateral positive scale invariance `D_H(c₁ p, c₂ q) = D_H(p, q)` for `c₁, c₂ > 0`. -/
theorem hilbertDist_scale_invariant {Ω : Type*} (S : Finset Ω) (hS : S.Nonempty)
    {p q : Ω → ℝ} (hp : ∀ ω ∈ S, 0 < p ω) (hq : ∀ ω ∈ S, 0 < q ω)
    {c₁ c₂ : ℝ} (hc₁ : 0 < c₁) (hc₂ : 0 < c₂) :
    hilbertDist S hS (fun ω ↦ c₁ * p ω) (fun ω ↦ c₂ * q ω) = hilbertDist S hS p q := by
  have hshift : ∀ ω ∈ S,
      Real.log ((c₁ * p ω) / (c₂ * q ω)) = Real.log (p ω / q ω) + Real.log (c₁ / c₂) := by
    intro ω hω
    have hmul : (c₁ * p ω) / (c₂ * q ω) = (p ω / q ω) * (c₁ / c₂) := by ring
    rw [hmul, Real.log_mul (ne_of_gt (div_pos (hp ω hω) (hq ω hω)))
      (ne_of_gt (div_pos hc₁ hc₂))]
  apply le_antisymm
  · rw [hilbertDist_le_iff]
    intro ω₁ hω₁ ω₂ hω₂
    rw [hshift ω₁ hω₁, hshift ω₂ hω₂]
    linarith [sub_log_le_hilbertDist S hS p q hω₁ hω₂]
  · rw [hilbertDist_le_iff]
    intro ω₁ hω₁ ω₂ hω₂
    have h := sub_log_le_hilbertDist S hS (fun ω ↦ c₁ * p ω) (fun ω ↦ c₂ * q ω) hω₁ hω₂
    rw [hshift ω₁ hω₁, hshift ω₂ hω₂] at h
    linarith

/-- Shrunk support after observing likelihood `L : Ω → ℝ`: `S' = {ω ∈ S | 0 < L ω}`. -/
noncomputable def shrunkSupport {Ω : Type*} (S : Finset Ω) (L : Ω → ℝ) : Finset Ω :=
  S.filter (fun ω ↦ 0 < L ω)

/-- Bayes posterior update of prior `p` supported on `S` under likelihood `L`:
normalizes `p(ω) * L(ω)` over `S' = shrunkSupport S L` and assigns `0` where `L(ω) ≤ 0`. -/
noncomputable def bayesUpdate {Ω : Type*} (S : Finset Ω) (p L : Ω → ℝ) : Ω → ℝ :=
  let S' := shrunkSupport S L
  let Z := ∑ ω' ∈ S', p ω' * L ω'
  fun ω ↦ if 0 < L ω then (p ω * L ω) / Z else 0

/-- Under a supported distribution `p` on `S` and non-negative likelihood `L`, positive marginal
observation probability `0 < ∑_{ω ∈ S} p(ω) L(ω)` is equivalent to `(shrunkSupport S L).Nonempty`. -/
theorem shrunkSupport_nonempty_iff_pos_obsProb {Ω : Type*} {S : Finset Ω} {p L : Ω → ℝ}
    (hp : IsSupportedProb S p) (hL : ∀ ω ∈ S, 0 ≤ L ω) :
    (shrunkSupport S L).Nonempty ↔ 0 < ∑ ω ∈ S, p ω * L ω := by
  constructor
  · rintro ⟨ω₀, hω₀⟩
    rcases Finset.mem_filter.mp hω₀ with ⟨hω₀S, hL₀⟩
    have hterm : 0 < p ω₀ * L ω₀ := mul_pos (hp.pos_on ω₀ hω₀S) hL₀
    have hle : p ω₀ * L ω₀ ≤ ∑ ω ∈ S, p ω * L ω :=
      Finset.single_le_sum (fun ω hω ↦ mul_nonneg (hp.nonneg_on ω hω) (hL ω hω)) hω₀S
    exact lt_of_lt_of_le hterm hle
  · intro hpos
    by_contra hemp
    rw [Finset.not_nonempty_iff_eq_empty] at hemp
    have hzero : ∑ ω ∈ S, p ω * L ω = 0 := by
      apply Finset.sum_eq_zero
      intro ω hω
      have hnot : ¬ (0 < L ω) := by
        intro hLw
        have hmem : ω ∈ shrunkSupport S L := Finset.mem_filter.mpr ⟨hω, hLw⟩
        rw [hemp] at hmem
        exact Finset.notMem_empty ω hmem
      have hLw0 : L ω = 0 := le_antisymm (not_lt.mp hnot) (hL ω hω)
      rw [hLw0, mul_zero]
    linarith

/-- Bayes update preserves exact normalized support on `S' = shrunkSupport S L`. -/
theorem bayesUpdate_isSupportedProb {Ω : Type*} {S : Finset Ω} {p L : Ω → ℝ}
    (hp : IsSupportedProb S p) (hS' : (shrunkSupport S L).Nonempty) :
    IsSupportedProb (shrunkSupport S L) (bayesUpdate S p L) := by
  set S' := shrunkSupport S L
  set Z := ∑ ω' ∈ S', p ω' * L ω'
  have hZ_pos : 0 < Z := by
    apply Finset.sum_pos (fun ω hω ↦ ?_) hS'
    rcases Finset.mem_filter.mp hω with ⟨hωS, hLw⟩
    exact mul_pos (hp.pos_on ω hωS) hLw
  refine ⟨?_, ?_, ?_⟩
  · intro ω hω
    rcases Finset.mem_filter.mp hω with ⟨hωS, hLw⟩
    simp only [bayesUpdate, hLw, ↓reduceIte]
    exact div_pos (mul_pos (hp.pos_on ω hωS) hLw) hZ_pos
  · intro ω hω
    simp only [bayesUpdate]
    by_cases hLw : 0 < L ω
    · have hnotS : ω ∉ S := fun hωS ↦ hω (Finset.mem_filter.mpr ⟨hωS, hLw⟩)
      simp [hLw, hp.zero_off ω hnotS]
    · simp [hLw]
  · have hcongr : ∑ ω ∈ S', bayesUpdate S p L ω = ∑ ω ∈ S', (p ω * L ω) / Z := by
      apply Finset.sum_congr rfl
      intro ω hω
      have hLw : 0 < L ω := (Finset.mem_filter.mp hω).2
      simp only [bayesUpdate, hLw, ↓reduceIte]
      rfl
    rw [hcongr, ← Finset.sum_div]
    exact div_self (ne_of_gt hZ_pos)

/-- **Exact Bayes update non-expansiveness**: on any positive-probability observation's shrunk
support `S' = {ω ∈ S | 0 < L ω}`, `D_H(Bayes(p, L), Bayes(q, L)) ≤ D_H(p, q)` with zero
rare-event amplification (Vol. I §3.1, Vol. III §C.3). -/
theorem hilbertDist_bayesUpdate_le {Ω : Type*} (S : Finset Ω) (hS : S.Nonempty)
    {p q L : Ω → ℝ} (hp : ∀ ω ∈ S, 0 < p ω) (hq : ∀ ω ∈ S, 0 < q ω)
    (hS' : (shrunkSupport S L).Nonempty) :
    hilbertDist (shrunkSupport S L) hS' (bayesUpdate S p L) (bayesUpdate S q L) ≤
      hilbertDist S hS p q := by
  set S' := shrunkSupport S L
  set Zp := ∑ ω' ∈ S', p ω' * L ω'
  set Zq := ∑ ω' ∈ S', q ω' * L ω'
  have hZp_pos : 0 < Zp :=
    Finset.sum_pos (fun ω hω ↦ mul_pos (hp ω (Finset.mem_filter.mp hω).1)
      (Finset.mem_filter.mp hω).2) hS'
  have hZq_pos : 0 < Zq :=
    Finset.sum_pos (fun ω hω ↦ mul_pos (hq ω (Finset.mem_filter.mp hω).1)
      (Finset.mem_filter.mp hω).2) hS'
  have hratio : ∀ ω ∈ S',
      Real.log (bayesUpdate S p L ω / bayesUpdate S q L ω) =
        Real.log (p ω / q ω) + Real.log (Zq / Zp) := by
    intro ω hω
    rcases Finset.mem_filter.mp hω with ⟨hωS, hLw⟩
    have hbp : bayesUpdate S p L ω = (p ω * L ω) / Zp := by
      simp only [bayesUpdate, hLw, ↓reduceIte]; rfl
    have hbq : bayesUpdate S q L ω = (q ω * L ω) / Zq := by
      simp only [bayesUpdate, hLw, ↓reduceIte]; rfl
    rw [hbp, hbq]
    have hcancel : ((p ω * L ω) / Zp) / ((q ω * L ω) / Zq) = (p ω / q ω) * (Zq / Zp) := by
      field_simp [ne_of_gt hLw, ne_of_gt hZp_pos, ne_of_gt hZq_pos, ne_of_gt (hq ω hωS)]
    rw [hcancel, Real.log_mul (ne_of_gt (div_pos (hp ω hωS) (hq ω hωS)))
      (ne_of_gt (div_pos hZq_pos hZp_pos))]
  rw [hilbertDist_le_iff]
  intro ω₁ hω₁ ω₂ hω₂
  rw [hratio ω₁ hω₁, hratio ω₂ hω₂]
  have hω₁S : ω₁ ∈ S := (Finset.mem_filter.mp hω₁).1
  have hω₂S : ω₂ ∈ S := (Finset.mem_filter.mp hω₂).1
  linarith [sub_log_le_hilbertDist S hS p q hω₁S hω₂S]

/-- When all likelihoods on `S` are strictly positive (`S' = S`), Bayes updating is an exact
`D_H`-isometry. -/
theorem hilbertDist_bayesUpdate_eq_of_pos {Ω : Type*} (S : Finset Ω) (hS : S.Nonempty)
    {p q L : Ω → ℝ} (hp : ∀ ω ∈ S, 0 < p ω) (hq : ∀ ω ∈ S, 0 < q ω)
    (hL : ∀ ω ∈ S, 0 < L ω) :
    hilbertDist S hS (bayesUpdate S p L) (bayesUpdate S q L) = hilbertDist S hS p q := by
  have hS'_eq : shrunkSupport S L = S :=
    Finset.filter_true_of_mem (fun ω hω ↦ hL ω hω)
  set Zp := ∑ ω' ∈ shrunkSupport S L, p ω' * L ω'
  set Zq := ∑ ω' ∈ shrunkSupport S L, q ω' * L ω'
  have hZp_pos : 0 < Zp := by
    dsimp only [Zp]; rw [hS'_eq]
    exact Finset.sum_pos (fun ω hω ↦ mul_pos (hp ω hω) (hL ω hω)) hS
  have hZq_pos : 0 < Zq := by
    dsimp only [Zq]; rw [hS'_eq]
    exact Finset.sum_pos (fun ω hω ↦ mul_pos (hq ω hω) (hL ω hω)) hS
  apply le_antisymm
  · have hle := hilbertDist_bayesUpdate_le S hS hp hq (hS'_eq.symm ▸ hS)
    simpa [hS'_eq] using hle
  · rw [hilbertDist_le_iff]
    intro ω₁ hω₁ ω₂ hω₂
    have hratio : ∀ ω ∈ S,
        Real.log (bayesUpdate S p L ω / bayesUpdate S q L ω) =
          Real.log (p ω / q ω) + Real.log (Zq / Zp) := by
      intro ω hω
      have hLw := hL ω hω
      have hbp : bayesUpdate S p L ω = (p ω * L ω) / Zp := by
        simp only [bayesUpdate, hLw, ↓reduceIte]; rfl
      have hbq : bayesUpdate S q L ω = (q ω * L ω) / Zq := by
        simp only [bayesUpdate, hLw, ↓reduceIte]; rfl
      rw [hbp, hbq]
      have hcancel : ((p ω * L ω) / Zp) / ((q ω * L ω) / Zq) = (p ω / q ω) * (Zq / Zp) := by
        field_simp [ne_of_gt hLw, ne_of_gt hZp_pos, ne_of_gt hZq_pos, ne_of_gt (hq ω hω)]
      rw [hcancel, Real.log_mul (ne_of_gt (div_pos (hp ω hω) (hq ω hω)))
        (ne_of_gt (div_pos hZq_pos hZp_pos))]
    have h := sub_log_le_hilbertDist S hS (bayesUpdate S p L) (bayesUpdate S q L) hω₁ hω₂
    rw [hratio ω₁ hω₁, hratio ω₂ hω₂] at h
    linarith

/-! ### Counterexample C44: Direct `d_TV` Quantization Rare-Event Posterior Flip -/

/-- C44 true prior `p = (1 - d, d)` on `Bool` (`false` = world 0, `true` = world 1). -/
def c44PriorP (d : ℝ) : Bool → ℝ
  | false => 1 - d
  | true  => d

/-- C44 approximate prior `q = (1 - d², d²)` on `Bool`. -/
def c44PriorQ (d : ℝ) : Bool → ℝ
  | false => 1 - d ^ 2
  | true  => d ^ 2

/-- C44 rare legal observation likelihood `Pr(E | 0) = d / 2`, `Pr(E | 1) = 1`. -/
noncomputable def c44RareLik (d : ℝ) : Bool → ℝ
  | false => d / 2
  | true  => 1

/-- **Counterexample C44 (Algebraic Identity & Regret Bound, Vol. I §3.1, Vol. III §C.3)**:
For every `d ∈ (0, 1/4)`, `p = (1 - d, d)` and `q = (1 - d², d²)` satisfy:
- `d_TV(p, q) = d - d²` (`→ 0` as `d → 0⁺`), whereas `D_H(p, q) = log((1 + d) / d)` (`→ +∞`);
- after observing rare event `E` with `L = (d / 2, 1)`, true posterior is
  `p(1 | E) = 2 / (3 - d) > 2 / 3` (optimal guess `1`), while approximate posterior flips to
  `q(1 | E) = 2d / (1 + 2d - d²) < 2d < 1 / 2` (inducing suboptimal guess `0`);
- the conditional Bayes regret under true posterior `p(· | E)` is `(1 + d) / (3 - d) > 1 / 3`. -/
theorem c44_rare_event_posterior_flip {d : ℝ} (hd0 : 0 < d) (hd1 : d < 1 / 4) :
    let S : Finset Bool := Finset.univ
    let hS : S.Nonempty := Finset.univ_nonempty
    let pPost := bayesUpdate S (c44PriorP d) (c44RareLik d)
    let qPost := bayesUpdate S (c44PriorQ d) (c44RareLik d)
    IsSupportedProb S (c44PriorP d) ∧
      IsSupportedProb S (c44PriorQ d) ∧
      tvDist S (c44PriorP d) (c44PriorQ d) = d - d ^ 2 ∧
      hilbertDist S hS (c44PriorP d) (c44PriorQ d) = Real.log ((1 + d) / d) ∧
      pPost true = 2 / (3 - d) ∧
      2 / 3 < pPost true ∧
      qPost true = 2 * d / (1 + 2 * d - d ^ 2) ∧
      qPost true < 2 * d ∧
      pPost true - (1 - pPost true) = (1 + d) / (3 - d) ∧
      1 / 3 < pPost true - (1 - pPost true) := by
  have hd_sq_lt : d ^ 2 < d := by nlinarith
  have hd_sq_pos : 0 < d ^ 2 := sq_pos_of_pos hd0
  have hS_shrunk : shrunkSupport (Finset.univ : Finset Bool) (c44RareLik d) = Finset.univ := by
    apply Finset.filter_true_of_mem
    intro b _
    cases b
    · dsimp only [c44RareLik]; linarith
    · dsimp only [c44RareLik]; norm_num
  have hp_prob : IsSupportedProb (Finset.univ : Finset Bool) (c44PriorP d) := by
    refine ⟨?_, fun b hb ↦ absurd (Finset.mem_univ b) hb, ?_⟩
    · intro b _
      cases b
      · dsimp only [c44PriorP]; linarith
      · dsimp only [c44PriorP]; linarith
    · simp [c44PriorP]
  have hq_prob : IsSupportedProb (Finset.univ : Finset Bool) (c44PriorQ d) := by
    refine ⟨?_, fun b hb ↦ absurd (Finset.mem_univ b) hb, ?_⟩
    · intro b _
      cases b
      · dsimp only [c44PriorQ]; nlinarith
      · dsimp only [c44PriorQ]; nlinarith
    · simp [c44PriorQ]
  have htv : tvDist Finset.univ (c44PriorP d) (c44PriorQ d) = d - d ^ 2 := by
    simp only [tvDist, Fintype.sum_bool, c44PriorP, c44PriorQ]
    have h1 : |d - d ^ 2| = d - d ^ 2 := abs_of_nonneg (by linarith)
    have h2 : |(1 - d) - (1 - d ^ 2)| = d - d ^ 2 := by
      have : (1 - d) - (1 - d ^ 2) = -(d - d ^ 2) := by ring
      rw [this, abs_neg, h1]
    rw [h1, h2]
    ring
  have hdh : hilbertDist Finset.univ Finset.univ_nonempty (c44PriorP d) (c44PriorQ d) =
      Real.log ((1 + d) / d) := by
    have h_univ : (Finset.univ : Finset Bool) = {true, false} := by
      ext b; cases b <;> simp
    have hrt : c44PriorP d true / c44PriorQ d true = 1 / d := by
      simp only [c44PriorP, c44PriorQ]; field_simp [ne_of_gt hd0]
    have hrf : c44PriorP d false / c44PriorQ d false = 1 / (1 + d) := by
      simp only [c44PriorP, c44PriorQ]
      have h1 : 1 - d ≠ 0 := by linarith
      have h2 : 1 + d ≠ 0 := by linarith
      have hfac : 1 - d ^ 2 = (1 - d) * (1 + d) := by ring
      rw [hfac]; field_simp [h1, h2]
    have hle_rf_rt : Real.log (1 / (1 + d)) ≤ Real.log (1 / d) := by
      apply Real.log_le_log (by positivity)
      exact one_div_le_one_div_of_le hd0 (by linarith)
    unfold hilbertDist
    conv_lhs =>
      arg 1; simp only [h_univ, Finset.sup'_insert, Finset.singleton_nonempty,
        Finset.sup'_singleton, hrt, hrf]
    conv_lhs =>
      arg 2; simp only [h_univ, Finset.inf'_insert, Finset.singleton_nonempty,
        Finset.inf'_singleton, hrt, hrf]
    rw [max_eq_left hle_rf_rt, min_eq_right hle_rf_rt]
    rw [← Real.log_div (by positivity) (by positivity)]
    congr 1
    field_simp [ne_of_gt hd0, show 1 + d ≠ 0 by linarith]
  have hp_post : bayesUpdate Finset.univ (c44PriorP d) (c44RareLik d) true = 2 / (3 - d) := by
    simp only [bayesUpdate, hS_shrunk, Fintype.sum_bool, c44PriorP, c44RareLik]
    have h1 : (0 : ℝ) < 1 := zero_lt_one
    simp only [h1, ↓reduceIte]
    have hden : 3 - d ≠ 0 := by linarith
    have hden2 : d * 1 + (1 - d) * (d / 2) ≠ 0 := by nlinarith
    rw [div_eq_div_iff hden2 hden]
    ring
  have hq_post : bayesUpdate Finset.univ (c44PriorQ d) (c44RareLik d) true =
      2 * d / (1 + 2 * d - d ^ 2) := by
    simp only [bayesUpdate, hS_shrunk, Fintype.sum_bool, c44PriorQ, c44RareLik]
    have h1 : (0 : ℝ) < 1 := zero_lt_one
    simp only [h1, ↓reduceIte]
    have hden : 1 + 2 * d - d ^ 2 ≠ 0 := by nlinarith
    have hden2 : d ^ 2 * 1 + (1 - d ^ 2) * (d / 2) ≠ 0 := by nlinarith
    rw [div_eq_div_iff hden2 hden]
    ring
  have hp_gt : 2 / 3 < 2 / (3 - d) := by
    rw [div_lt_div_iff₀ (by norm_num) (by linarith)]
    linarith
  have hq_lt : 2 * d / (1 + 2 * d - d ^ 2) < 2 * d := by
    rw [div_lt_iff₀ (by nlinarith)]
    nlinarith
  have hreg_eq : 2 / (3 - d) - (1 - 2 / (3 - d)) = (1 + d) / (3 - d) := by
    field_simp [show 3 - d ≠ 0 by linarith]; ring
  have hreg_gt : 1 / 3 < (1 + d) / (3 - d) := by
    rw [div_lt_div_iff₀ (by norm_num) (by linarith)]
    linarith
  refine ⟨hp_prob, hq_prob, htv, hdh, hp_post, ?_, hq_post, ?_, ?_, ?_⟩
  · rw [hp_post]; exact hp_gt
  · rw [hq_post]; exact hq_lt
  · rw [hp_post]; exact hreg_eq
  · rw [hp_post, hreg_eq]; exact hreg_gt

/-- **Counterexample C44 (`ε`-Quantified Form)**: For arbitrarily small initial TV error `ε > 0`,
there exists `d ∈ (0, 1/4)` with `d_TV(p, q) < ε`, approximate posterior `q(1 | E) < ε`, true
posterior `p(1 | E) > 2 / 3`, and conditional Bayes regret in `(1 / 3, 1 / 3 + ε)`. -/
theorem c44_arbitrarily_small_tv_amplifies {ε : ℝ} (hε : 0 < ε) :
    ∃ d : ℝ, 0 < d ∧ d < 1 / 4 ∧
      tvDist Finset.univ (c44PriorP d) (c44PriorQ d) < ε ∧
      2 / 3 < bayesUpdate Finset.univ (c44PriorP d) (c44RareLik d) true ∧
      bayesUpdate Finset.univ (c44PriorQ d) (c44RareLik d) true < ε ∧
      1 / 3 < bayesUpdate Finset.univ (c44PriorP d) (c44RareLik d) true -
        (1 - bayesUpdate Finset.univ (c44PriorP d) (c44RareLik d) true) ∧
      bayesUpdate Finset.univ (c44PriorP d) (c44RareLik d) true -
        (1 - bayesUpdate Finset.univ (c44PriorP d) (c44RareLik d) true) < 1 / 3 + ε := by
  let d : ℝ := min (1 / 8) (ε / 3)
  have hd0 : 0 < d := lt_min (by norm_num) (by linarith)
  have hd_le1 : d ≤ 1 / 8 := min_le_left _ _
  have hd_le2 : d ≤ ε / 3 := min_le_right _ _
  have hd1 : d < 1 / 4 := lt_of_le_of_lt hd_le1 (by norm_num)
  rcases c44_rare_event_posterior_flip hd0 hd1 with
    ⟨_, _, htv, _, _, hp_gt, _, hq_lt, hreg_eq, hreg_gt⟩
  refine ⟨d, hd0, hd1, ?_, hp_gt, ?_, hreg_gt, ?_⟩
  · rw [htv]; nlinarith [sq_pos_of_pos hd0]
  · linarith
  · rw [hreg_eq]
    rw [div_lt_iff₀ (by linarith)]
    nlinarith

/-! ### Hyperbolic Tangent Properties and Exact TV–Hilbert Contraction Inequality -/

/-- Exponential rational form `tanh x = (exp(2x) - 1) / (exp(2x) + 1)`. -/
theorem tanh_eq_exp_sub_div_exp_add (x : ℝ) :
    Real.tanh x = (Real.exp (2 * x) - 1) / (Real.exp (2 * x) + 1) := by
  rw [Real.tanh_eq_sinh_div_cosh, Real.sinh_eq, Real.cosh_eq]
  have hexp_pos : 0 < Real.exp x := Real.exp_pos x
  have hexp_neg_pos : 0 < Real.exp (-x) := Real.exp_pos (-x)
  have h2x : Real.exp (2 * x) = Real.exp x * Real.exp x := by
    rw [← Real.exp_add]; ring_nf
  have hprod : Real.exp x * Real.exp (-x) = 1 := by
    rw [← Real.exp_add, add_neg_cancel, Real.exp_zero]
  have hden1 : (Real.exp x + Real.exp (-x)) / 2 ≠ 0 := by linarith
  have hden2 : Real.exp (2 * x) + 1 ≠ 0 := by linarith [Real.exp_pos (2 * x)]
  rw [div_eq_div_iff hden1 hden2, h2x]
  calc ((Real.exp x - Real.exp (-x)) / 2) * (Real.exp x * Real.exp x + 1)
      = ((Real.exp x - Real.exp (-x)) / 2) *
          (Real.exp x * Real.exp x + Real.exp x * Real.exp (-x)) := by rw [hprod]
    _ = (Real.exp x * Real.exp x - Real.exp x * Real.exp (-x)) *
          ((Real.exp x + Real.exp (-x)) / 2) := by ring
    _ = (Real.exp x * Real.exp x - 1) * ((Real.exp x + Real.exp (-x)) / 2) := by rw [hprod]

/-- `Real.tanh` is monotone increasing on `ℝ`. -/
theorem tanh_monotone : Monotone Real.tanh := by
  intro x y hxy
  have hrew : ∀ t : ℝ, Real.tanh t = 1 - 2 / (Real.exp (2 * t) + 1) := by
    intro t
    rw [tanh_eq_exp_sub_div_exp_add]
    have hden : Real.exp (2 * t) + 1 ≠ 0 := by linarith [Real.exp_pos (2 * t)]
    field_simp [hden]; ring
  rw [hrew x, hrew y]
  have hexp : Real.exp (2 * x) ≤ Real.exp (2 * y) :=
    Real.exp_le_exp.mpr (by linarith)
  have hpos_x : 0 < Real.exp (2 * x) + 1 := by linarith [Real.exp_pos (2 * x)]
  have hdiv : 2 / (Real.exp (2 * y) + 1) ≤ 2 / (Real.exp (2 * x) + 1) :=
    div_le_div_of_nonneg_left (by norm_num) hpos_x (by linarith)
  linarith

theorem tanh_nonneg_of_nonneg {x : ℝ} (hx : 0 ≤ x) : 0 ≤ Real.tanh x := by
  rw [tanh_eq_exp_sub_div_exp_add]
  apply div_nonneg
  · linarith [Real.one_le_exp (show (0 : ℝ) ≤ 2 * x by linarith)]
  · linarith [Real.exp_pos (2 * x)]

theorem tanh_lt_one (x : ℝ) : Real.tanh x < 1 := by
  rw [tanh_eq_exp_sub_div_exp_add]
  rw [div_lt_one (by linarith [Real.exp_pos (2 * x)])]
  linarith

/-- Linear upper bound `Real.tanh x ≤ x` for all `0 ≤ x`. -/
theorem tanh_le_self_of_nonneg {x : ℝ} (hx : 0 ≤ x) : Real.tanh x ≤ x := by
  let F : ℝ → ℝ := fun t ↦ t * (Real.exp t + Real.exp (-t)) - (Real.exp t - Real.exp (-t))
  let f : ℝ → ℝ := fun t ↦ t * (Real.exp t - Real.exp (-t))
  have hF0 : F 0 = 0 := by
    dsimp only [F]
    rw [neg_zero]
    ring
  have hderiv : ∀ t ∈ Set.uIcc 0 x, HasDerivAt F (f t) t := by
    intro t _
    have hd_pos : HasDerivAt Real.exp (Real.exp t) t := Real.hasDerivAt_exp t
    have hd_neg : HasDerivAt (fun u : ℝ ↦ Real.exp (-u)) (-Real.exp (-t)) t := by
      simpa using (hasDerivAt_id t).neg.exp
    have hdF := ((hasDerivAt_id t).mul (hd_pos.add hd_neg)).sub (hd_pos.sub hd_neg)
    have hF_eq : (id * (Real.exp + fun u ↦ Real.exp (-u)) -
        (Real.exp - fun u ↦ Real.exp (-u))) = F := rfl
    have hf_eq : 1 * (Real.exp + fun u ↦ Real.exp (-u)) t +
        id t * (Real.exp t + -Real.exp (-t)) - (Real.exp t - -Real.exp (-t)) = f t := by
      change 1 * (Real.exp t + Real.exp (-t)) + t * (Real.exp t + -Real.exp (-t)) -
        (Real.exp t - -Real.exp (-t)) = t * (Real.exp t - Real.exp (-t))
      ring
    rwa [hF_eq, hf_eq] at hdF
  have hcont_f : Continuous f :=
    continuous_id.mul (Real.continuous_exp.sub (Real.continuous_exp.comp continuous_neg))
  have hint := intervalIntegral.integral_eq_sub_of_hasDerivAt hderiv (hcont_f.intervalIntegrable 0 x)
  rw [hF0, sub_zero] at hint
  have hint_nn : 0 ≤ ∫ t in (0 : ℝ)..x, f t := by
    apply intervalIntegral.integral_nonneg hx
    intro t ht
    have ht0 : 0 ≤ t := ht.1
    have hexp_le : Real.exp (-t) ≤ Real.exp t := Real.exp_le_exp.mpr (by linarith)
    exact mul_nonneg ht0 (sub_nonneg.mpr hexp_le)
  have hFx_nn : 0 ≤ F x := by linarith
  rw [Real.tanh_eq_sinh_div_cosh, Real.sinh_eq, Real.cosh_eq]
  have hcosh_pos : 0 < (Real.exp x + Real.exp (-x)) / 2 := by
    linarith [Real.exp_pos x, Real.exp_pos (-x)]
  rw [div_le_iff₀ hcosh_pos]
  dsimp only [F] at hFx_nn
  linarith

/-- **Exact TV–Hilbert Contraction Inequality (Vol. I §3.1, Vol. III §C.3, [R60, Thm 5.1])**:
For any probability distributions `p, q` supported on nonempty finite set `S`,
`d_TV(p, q) ≤ tanh(D_H(p, q) / 4)`.
Proved algebraically without square roots via `s = exp(D_H / 2)` and the sum-of-squares identity
`m (s - 1)² - (s² m - 1)(1 - m) = (s m - 1)² ≥ 0`. -/
theorem tvDist_le_tanh_hilbertDist_div_four {Ω : Type*} (S : Finset Ω) (hS : S.Nonempty)
    {p q : Ω → ℝ} (hp : IsSupportedProb S p) (hq : IsSupportedProb S q) :
    tvDist S p q ≤ Real.tanh (hilbertDist S hS p q / 4) := by
  set D := hilbertDist S hS p q
  have hD_nn : 0 ≤ D := hilbertDist_nonneg S hS p q
  set s := Real.exp (D / 2)
  have hs_ge_one : 1 ≤ s := Real.one_le_exp (by linarith)
  have hs_pos : 0 < s := Real.exp_pos (D / 2)
  have hs_sq : s ^ 2 = Real.exp D := by
    dsimp only [s]
    rw [sq, ← Real.exp_add]
    ring_nf
  have htanh : Real.tanh (D / 4) = (s - 1) / (s + 1) := by
    rw [tanh_eq_exp_sub_div_exp_add]
    have h2 : 2 * (D / 4) = D / 2 := by ring
    rw [h2]
  set μ := S.inf' hS (fun ω ↦ Real.log (p ω / q ω))
  have hsup_eq : S.sup' hS (fun ω ↦ Real.log (p ω / q ω)) = μ + D := by
    dsimp only [D, μ, hilbertDist]; ring
  set m := Real.exp μ
  have hm_pos : 0 < m := Real.exp_pos μ
  have hpoint_low : ∀ ω ∈ S, m * q ω ≤ p ω := by
    intro ω hω
    have hq_pos := hq.pos_on ω hω
    have hp_pos := hp.pos_on ω hω
    have hinf : μ ≤ Real.log (p ω / q ω) :=
      Finset.inf'_le (fun u ↦ Real.log (p u / q u)) hω
    have hexp : m ≤ p ω / q ω := by
      have := Real.exp_le_exp.mpr hinf
      rwa [Real.exp_log (div_pos hp_pos hq_pos)] at this
    exact (le_div_iff₀ hq_pos).mp hexp
  have hpoint_high : ∀ ω ∈ S, p ω ≤ s ^ 2 * m * q ω := by
    intro ω hω
    have hq_pos := hq.pos_on ω hω
    have hp_pos := hp.pos_on ω hω
    have hsup : Real.log (p ω / q ω) ≤ μ + D := by
      rw [← hsup_eq]
      exact Finset.le_sup' (fun u ↦ Real.log (p u / q u)) hω
    have hexp : p ω / q ω ≤ s ^ 2 * m := by
      have := Real.exp_le_exp.mpr hsup
      rw [Real.exp_log (div_pos hp_pos hq_pos), Real.exp_add, ← hs_sq] at this
      linarith
    exact (div_le_iff₀ hq_pos).mp hexp
  have hm_le_one : m ≤ 1 := by
    have hsum := Finset.sum_le_sum hpoint_low
    rw [← Finset.mul_sum, hq.sum_eq_one, hp.sum_eq_one, mul_one] at hsum
    exact hsum
  have hs2m_ge_one : 1 ≤ s ^ 2 * m := by
    have hsum := Finset.sum_le_sum hpoint_high
    rw [← Finset.mul_sum, hq.sum_eq_one, hp.sum_eq_one, mul_one] at hsum
    exact hsum
  set S_pos := S.filter (fun ω ↦ q ω ≤ p ω)
  set S_neg := S.filter (fun ω ↦ ¬ (q ω ≤ p ω))
  set P_pos := ∑ ω ∈ S_pos, p ω
  set Q_pos := ∑ ω ∈ S_pos, q ω
  set P_neg := ∑ ω ∈ S_neg, p ω
  set Q_neg := ∑ ω ∈ S_neg, q ω
  have hP_split : P_pos + P_neg = 1 := by
    rw [← hp.sum_eq_one]
    exact Finset.sum_filter_add_sum_filter_not S (fun ω ↦ q ω ≤ p ω) p
  have hQ_split : Q_pos + Q_neg = 1 := by
    rw [← hq.sum_eq_one]
    exact Finset.sum_filter_add_sum_filter_not S (fun ω ↦ q ω ≤ p ω) q
  have htv_eq : tvDist S p q = P_pos - Q_pos := by
    unfold tvDist
    rw [← Finset.sum_filter_add_sum_filter_not S (fun ω ↦ q ω ≤ p ω) (fun ω ↦ |p ω - q ω|)]
    have hpos_sum : ∑ ω ∈ S_pos, |p ω - q ω| = P_pos - Q_pos := by
      rw [← Finset.sum_sub_distrib]
      apply Finset.sum_congr rfl
      intro ω hω
      have hqp : q ω ≤ p ω := (Finset.mem_filter.mp hω).2
      exact abs_of_nonneg (sub_nonneg.mpr hqp)
    have hneg_sum : ∑ ω ∈ S_neg, |p ω - q ω| = Q_neg - P_neg := by
      rw [← Finset.sum_sub_distrib]
      apply Finset.sum_congr rfl
      intro ω hω
      have hqp : p ω ≤ q ω := le_of_not_ge (Finset.mem_filter.mp hω).2
      rw [abs_of_nonpos (sub_nonpos.mpr hqp)]
      ring
    rw [hpos_sum, hneg_sum]
    linarith
  have hbound1 : P_pos - Q_pos ≤ (s ^ 2 * m - 1) * Q_pos := by
    have hsum : P_pos ≤ s ^ 2 * m * Q_pos := by
      calc P_pos ≤ ∑ ω ∈ S_pos, (s ^ 2 * m * q ω) :=
            Finset.sum_le_sum (fun ω hω ↦ hpoint_high ω (Finset.mem_filter.mp hω).1)
        _ = s ^ 2 * m * Q_pos := (Finset.mul_sum S_pos q (s ^ 2 * m)).symm
    linarith
  have hbound2 : P_pos - Q_pos ≤ (1 - m) * (1 - Q_pos) := by
    have hsum : m * Q_neg ≤ P_neg := by
      calc m * Q_neg = ∑ ω ∈ S_neg, (m * q ω) := Finset.mul_sum S_neg q m
        _ ≤ P_neg := Finset.sum_le_sum (fun ω hω ↦ hpoint_low ω (Finset.mem_filter.mp hω).1)
    nlinarith
  rw [htv_eq, htanh]
  by_cases hs1 : s = 1
  · have hm1 : m = 1 := by
      rw [hs1] at hs2m_ge_one
      linarith
    have hQ_pos_le : Q_pos ≤ 1 := by
      have hQ_neg_nn : 0 ≤ Q_neg :=
        Finset.sum_nonneg (fun ω hω ↦ hq.nonneg_on ω (Finset.mem_filter.mp hω).1)
      linarith
    rw [hs1]
    rw [hm1] at hbound2
    linarith
  · have hs_gt_one : 1 < s := lt_of_le_of_ne hs_ge_one (Ne.symm hs1)
    have hw1 : 0 ≤ 1 - m := by linarith
    have hw2 : 0 ≤ s ^ 2 * m - 1 := by linarith
    have hcomb : m * (s - 1) * (s + 1) * (P_pos - Q_pos) ≤ (s ^ 2 * m - 1) * (1 - m) := by
      have h1 := mul_le_mul_of_nonneg_left hbound1 hw1
      have h2 := mul_le_mul_of_nonneg_left hbound2 hw2
      nlinarith
    have hsos : m * (s - 1) ^ 2 - (s ^ 2 * m - 1) * (1 - m) = (s * m - 1) ^ 2 := by ring
    have hprod_le : (s ^ 2 * m - 1) * (1 - m) ≤ m * (s - 1) ^ 2 := by
      nlinarith [sq_nonneg (s * m - 1), hsos]
    have hchain : (m * (s - 1)) * ((s + 1) * (P_pos - Q_pos)) ≤ (m * (s - 1)) * (s - 1) := by
      nlinarith
    have hms_pos : 0 < m * (s - 1) := mul_pos hm_pos (by linarith)
    have hstep : (s + 1) * (P_pos - Q_pos) ≤ s - 1 :=
      le_of_mul_le_mul_left hchain hms_pos
    rw [le_div_iff₀ (by linarith)]
    linarith

end HilbertAndTotalVariation

/-! ## Section 2: Theorem 2B(1) — Log-Quantization Operator `Q_η`, Trajectory Recursion, and State Count -/

section LogQuantizationAndTrajectory

/-- Unshifted integer log-grid index `k(ω) = ⌊log p(ω) / η + 1 / 2⌋` (round-half-up). -/
noncomputable def rawLogCode {Ω : Type*} (η : ℝ) (p : Ω → ℝ) (ω : Ω) : ℤ :=
  ⌊Real.log (p ω) / η + 1 / 2⌋

/-- Shifted non-negative integer log-grid code `k(ω) - min_{ω' ∈ S} k(ω')` on nonempty `S`. -/
noncomputable def shiftedLogCode {Ω : Type*} (S : Finset Ω) (hS : S.Nonempty)
    (η : ℝ) (p : Ω → ℝ) (ω : Ω) : ℤ :=
  rawLogCode η p ω - S.inf' hS (rawLogCode η p)

/-- Projective log-grid quantization operator `Q_η` (`logQuantize`):
preserves zero outside `S`, rounds `log p(ω)` on `S` to `η ℤ` via `⌊log p(ω) / η + 1/2⌋ * η`,
subtracts the rounded minimum on `S`, and applies `softmax` over `S` (Vol. I §3.1). -/
noncomputable def logQuantize {Ω : Type*} [DecidableEq Ω] (S : Finset Ω)
    (η : ℝ) (p : Ω → ℝ) : Ω → ℝ :=
  if hS : S.Nonempty then
    let kShift := shiftedLogCode S hS η p
    let w : Ω → ℝ := fun ω ↦ Real.exp ((kShift ω : ℝ) * η)
    let Z : ℝ := ∑ ω' ∈ S, w ω'
    fun ω ↦ if ω ∈ S then w ω / Z else 0
  else
    fun _ ↦ 0

/-- Round-half-up grid error bound `|(⌊x / η + 1/2⌋ : ℝ) * η - x| ≤ η / 2` for `η > 0`. -/
theorem rawLogCode_round_err {Ω : Type*} {η : ℝ} (hη : 0 < η) {p : Ω → ℝ} {ω : Ω} :
    -(η / 2) ≤ (rawLogCode η p ω : ℝ) * η - Real.log (p ω) ∧
      (rawLogCode η p ω : ℝ) * η - Real.log (p ω) ≤ η / 2 := by
  have hle : (rawLogCode η p ω : ℝ) ≤ Real.log (p ω) / η + 1 / 2 :=
    Int.floor_le (Real.log (p ω) / η + 1 / 2)
  have hlt : Real.log (p ω) / η + 1 / 2 < (rawLogCode η p ω : ℝ) + 1 :=
    Int.lt_floor_add_one (Real.log (p ω) / η + 1 / 2)
  constructor
  · have h1 : -(1 / 2) < (rawLogCode η p ω : ℝ) - Real.log (p ω) / η := by linarith
    have h2 := mul_lt_mul_of_pos_right h1 hη
    rw [sub_mul, div_mul_cancel₀ _ (ne_of_gt hη)] at h2
    linarith
  · have h1 : (rawLogCode η p ω : ℝ) - Real.log (p ω) / η ≤ 1 / 2 := by linarith
    have h2 := mul_le_mul_of_nonneg_right h1 (le_of_lt hη)
    rw [sub_mul, div_mul_cancel₀ _ (ne_of_gt hη)] at h2
    linarith

/-- Shifted codes on nonempty `S` are non-negative and attain `0` at least once on `S`. -/
theorem shiftedLogCode_nonneg_and_exists_zero {Ω : Type*} (S : Finset Ω) (hS : S.Nonempty)
    (η : ℝ) (p : Ω → ℝ) :
    (∀ ω ∈ S, 0 ≤ shiftedLogCode S hS η p ω) ∧
      (∃ ω₀ ∈ S, shiftedLogCode S hS η p ω₀ = 0) := by
  refine ⟨?_, ?_⟩
  · intro ω hω
    unfold shiftedLogCode
    exact sub_nonneg.mpr (Finset.inf'_le (rawLogCode η p) hω)
  · rcases Finset.exists_mem_eq_inf' hS (rawLogCode η p) with ⟨ω₀, hω₀, heq⟩
    refine ⟨ω₀, hω₀, ?_⟩
    unfold shiftedLogCode
    omega

/-- **Support invariance of `Q_η`**: for any nonempty `S`, `logQuantize S η p` is a valid
probability distribution strictly supported on `S` (`supp(Q_η(p)) = S`). -/
theorem logQuantize_isSupportedProb {Ω : Type*} [DecidableEq Ω] (S : Finset Ω) (hS : S.Nonempty)
    (η : ℝ) (p : Ω → ℝ) :
    IsSupportedProb S (logQuantize S η p) := by
  set w : Ω → ℝ := fun ω ↦ Real.exp ((shiftedLogCode S hS η p ω : ℝ) * η)
  set Z : ℝ := ∑ ω' ∈ S, w ω'
  have hZ_pos : 0 < Z := Finset.sum_pos (fun ω _ ↦ Real.exp_pos _) hS
  refine ⟨?_, ?_, ?_⟩
  · intro ω hω
    simp only [logQuantize, hS, ↓reduceDIte, hω, ↓reduceIte]
    exact div_pos (Real.exp_pos _) hZ_pos
  · intro ω hω
    simp [logQuantize, hS, hω]
  · have hcongr : ∑ ω ∈ S, logQuantize S η p ω = ∑ ω ∈ S, w ω / Z := by
      apply Finset.sum_congr rfl
      intro ω hω
      simp [logQuantize, hS, hω, w, Z]
    rw [hcongr, ← Finset.sum_div]
    exact div_self (ne_of_gt hZ_pos)

/-- Exact support identity `{ω ∈ S | 0 < Q_η(p)(ω)} = S` and pointwise characterization. -/
theorem logQuantize_pos_iff_mem {Ω : Type*} [DecidableEq Ω] (S : Finset Ω) (hS : S.Nonempty)
    (η : ℝ) (p : Ω → ℝ) (ω : Ω) :
    0 < logQuantize S η p ω ↔ ω ∈ S := by
  have hprob := logQuantize_isSupportedProb S hS η p
  constructor
  · intro hpos
    by_contra hnot
    rw [hprob.zero_off ω hnot] at hpos
    exact lt_irrefl 0 hpos
  · exact hprob.pos_on ω

/-- **Single-step quantization bound**: `D_H(r, Q_η(r)) ≤ η` for any positive `r` on `S` and `η > 0`
(Vol. III §C.3). -/
theorem hilbertDist_logQuantize_le {Ω : Type*} [DecidableEq Ω] (S : Finset Ω) (hS : S.Nonempty)
    {η : ℝ} (hη : 0 < η) {r : Ω → ℝ} (hr : ∀ ω ∈ S, 0 < r ω) :
    hilbertDist S hS r (logQuantize S η r) ≤ η := by
  set kMin := S.inf' hS (rawLogCode η r)
  set w : Ω → ℝ := fun ω ↦ Real.exp ((shiftedLogCode S hS η r ω : ℝ) * η)
  set Z : ℝ := ∑ ω' ∈ S, w ω'
  have hZ_pos : 0 < Z := Finset.sum_pos (fun ω _ ↦ Real.exp_pos _) hS
  have hlog_ratio : ∀ ω ∈ S,
      Real.log (r ω / logQuantize S η r ω) =
        -((rawLogCode η r ω : ℝ) * η - Real.log (r ω)) + ((kMin : ℝ) * η + Real.log Z) := by
    intro ω hω
    have hq_eq : logQuantize S η r ω = w ω / Z := by
      simp [logQuantize, hS, hω, w, Z]
    rw [hq_eq, Real.log_div (ne_of_gt (hr ω hω)) (ne_of_gt (div_pos (Real.exp_pos _) hZ_pos)),
      Real.log_div (ne_of_gt (Real.exp_pos _)) (ne_of_gt hZ_pos), Real.log_exp]
    dsimp only [w, shiftedLogCode, kMin]
    push_cast
    ring
  rw [hilbertDist_le_iff]
  intro ω₁ hω₁ ω₂ hω₂
  rw [hlog_ratio ω₁ hω₁, hlog_ratio ω₂ hω₂]
  have herr₁ := rawLogCode_round_err hη (p := r) (ω := ω₁)
  have herr₂ := rawLogCode_round_err hη (p := r) (ω := ω₂)
  linarith

/-- Active support `S_t` after `t` sequential likelihood updates `LSeq 0, ..., LSeq (t - 1)`. -/
noncomputable def trajSupport {Ω : Type*} (S₀ : Finset Ω) (LSeq : ℕ → Ω → ℝ) : ℕ → Finset Ω
  | 0 => S₀
  | t + 1 => shrunkSupport (trajSupport S₀ LSeq t) (LSeq t)

/-- Exact Bayesian posterior `p_t` along likelihood sequence `LSeq`. -/
noncomputable def exactTrajPosterior {Ω : Type*} (S₀ : Finset Ω) (p₀ : Ω → ℝ)
    (LSeq : ℕ → Ω → ℝ) : ℕ → Ω → ℝ
  | 0 => p₀
  | t + 1 => bayesUpdate (trajSupport S₀ LSeq t) (exactTrajPosterior S₀ p₀ LSeq t) (LSeq t)

/-- Recursively log-quantized posterior `p̂_t` along likelihood sequence `LSeq`:
`p̂_0 = Q_η(p_0)` and `p̂_{t+1} = Q_η(Bayes(p̂_t, L_t))` (Vol. I §3.1). -/
noncomputable def quantTrajPosterior {Ω : Type*} [DecidableEq Ω] (S₀ : Finset Ω) (η : ℝ)
    (p₀ : Ω → ℝ) (LSeq : ℕ → Ω → ℝ) : ℕ → Ω → ℝ
  | 0 => logQuantize S₀ η p₀
  | t + 1 =>
    let S_t := trajSupport S₀ LSeq t
    let S_next := shrunkSupport S_t (LSeq t)
    logQuantize S_next η (bayesUpdate S_t (quantTrajPosterior S₀ η p₀ LSeq t) (LSeq t))

theorem trajSupport_nonempty_of_succ {Ω : Type*} {S₀ : Finset Ω} {LSeq : ℕ → Ω → ℝ} {t : ℕ}
    (h : (trajSupport S₀ LSeq (t + 1)).Nonempty) :
    (trajSupport S₀ LSeq t).Nonempty :=
  h.mono (Finset.filter_subset _ _)

/-- **Theorem 2B(1) Trajectory Recursion Bound (Vol. I Eq. 4.1a, Vol. III §C.3)**:
Along any positive-probability length-`t` observation trajectory (`(trajSupport S₀ LSeq t).Nonempty`),
`p_t` and `p̂_t` share exact support `S_t`, and satisfy:
`D_H(p_t, p̂_t) ≤ (t + 1) * η` and `d_TV(p_t, p̂_t) ≤ tanh(((t + 1) * η) / 4)`. -/
theorem thm2b_part1_trajectory_bounds {Ω : Type*} [DecidableEq Ω]
    {S₀ : Finset Ω} {p₀ : Ω → ℝ} (hp₀ : IsSupportedProb S₀ p₀)
    {η : ℝ} (hη : 0 < η) (LSeq : ℕ → Ω → ℝ) (t : ℕ)
    (hSt : (trajSupport S₀ LSeq t).Nonempty) :
    let S_t := trajSupport S₀ LSeq t
    let p_t := exactTrajPosterior S₀ p₀ LSeq t
    let pHat_t := quantTrajPosterior S₀ η p₀ LSeq t
    IsSupportedProb S_t p_t ∧
      IsSupportedProb S_t pHat_t ∧
      hilbertDist S_t hSt p_t pHat_t ≤ ((t : ℝ) + 1) * η ∧
      tvDist S_t p_t pHat_t ≤ Real.tanh ((((t : ℝ) + 1) * η) / 4) := by
  have hmain : ∀ n : ℕ, ∀ hn : (trajSupport S₀ LSeq n).Nonempty,
      IsSupportedProb (trajSupport S₀ LSeq n) (exactTrajPosterior S₀ p₀ LSeq n) ∧
        IsSupportedProb (trajSupport S₀ LSeq n) (quantTrajPosterior S₀ η p₀ LSeq n) ∧
        hilbertDist (trajSupport S₀ LSeq n) hn (exactTrajPosterior S₀ p₀ LSeq n)
          (quantTrajPosterior S₀ η p₀ LSeq n) ≤ ((n : ℝ) + 1) * η := by
    intro n
    induction n with
    | zero =>
      intro h0
      refine ⟨hp₀, logQuantize_isSupportedProb S₀ h0 η p₀, ?_⟩
      simpa [trajSupport, exactTrajPosterior, quantTrajPosterior] using
        hilbertDist_logQuantize_le S₀ h0 hη hp₀.pos_on
    | succ m ih =>
      intro hm1
      have hm : (trajSupport S₀ LSeq m).Nonempty := trajSupport_nonempty_of_succ hm1
      rcases ih hm with ⟨hp_m, hq_m, hdh_m⟩
      set S_m := trajSupport S₀ LSeq m
      set S_next := trajSupport S₀ LSeq (m + 1)
      set p_next := exactTrajPosterior S₀ p₀ LSeq (m + 1)
      set q_raw := bayesUpdate S_m (quantTrajPosterior S₀ η p₀ LSeq m) (LSeq m)
      set q_next := quantTrajPosterior S₀ η p₀ LSeq (m + 1)
      have hp_next : IsSupportedProb S_next p_next := bayesUpdate_isSupportedProb hp_m hm1
      have hq_raw : IsSupportedProb S_next q_raw := bayesUpdate_isSupportedProb hq_m hm1
      have hq_next : IsSupportedProb S_next q_next :=
        logQuantize_isSupportedProb S_next hm1 η q_raw
      have hnonexp : hilbertDist S_next hm1 p_next q_raw ≤
          hilbertDist S_m hm (exactTrajPosterior S₀ p₀ LSeq m)
            (quantTrajPosterior S₀ η p₀ LSeq m) :=
        hilbertDist_bayesUpdate_le S_m hm hp_m.pos_on hq_m.pos_on hm1
      have hquant : hilbertDist S_next hm1 q_raw q_next ≤ η :=
        hilbertDist_logQuantize_le S_next hm1 hη hq_raw.pos_on
      have htri : hilbertDist S_next hm1 p_next q_next ≤
          hilbertDist S_next hm1 p_next q_raw + hilbertDist S_next hm1 q_raw q_next :=
        hilbertDist_triangle S_next hm1 hp_next.pos_on hq_raw.pos_on hq_next.pos_on
      refine ⟨hp_next, hq_next, ?_⟩
      push_cast
      linarith
  rcases hmain t hSt with ⟨hp_t, hq_t, hdh_t⟩
  refine ⟨hp_t, hq_t, hdh_t, ?_⟩
  calc tvDist (trajSupport S₀ LSeq t) (exactTrajPosterior S₀ p₀ LSeq t)
        (quantTrajPosterior S₀ η p₀ LSeq t)
      ≤ Real.tanh (hilbertDist (trajSupport S₀ LSeq t) hSt
          (exactTrajPosterior S₀ p₀ LSeq t) (quantTrajPosterior S₀ η p₀ LSeq t) / 4) :=
        tvDist_le_tanh_hilbertDist_div_four _ hSt hp_t hq_t
    _ ≤ Real.tanh ((((t : ℝ) + 1) * η) / 4) :=
        tanh_monotone (by linarith)

/-! ### Reachable Statistical State-Count Bound (Eq. 4.1b): `(M + 1)^N - M^N` -/

/-- Shifted log-grid size parameter `M = 1 + ⌊(R₀ + H * L + (H + 1) * η) / η⌋₊` (Vol. I Eq. 4.1b). -/
noncomputable def statGridCap (R₀ L η : ℝ) (H : ℕ) : ℕ :=
  1 + ⌊(R₀ + (H : ℝ) * L + ((H : ℝ) + 1) * η) / η⌋₊

/-- Exact cardinality of `{c : Ω → Fin (M + 1) | ∃ ω, c ω = 0}`:
codes assigning each world `ω ∈ Ω` (`|Ω| = N`) either an active shifted level in `{0, ..., M - 1}`
or an `absent` symbol (`M`), with at least one active minimum level `0`, have exact count
`(M + 1)^N - M^N` (Vol. I Eq. 4.1b, Vol. III §C.3). -/
theorem card_validStatCodes_fintype (Ω : Type*) [Fintype Ω] [DecidableEq Ω] (M : ℕ) :
    (Finset.univ.filter (fun c : Ω → Fin (M + 1) ↦ ∃ ω : Ω, c ω = 0)).card =
      (M + 1) ^ Fintype.card Ω - M ^ Fintype.card Ω := by
  set valid := Finset.univ.filter (fun c : Ω → Fin (M + 1) ↦ ∃ ω : Ω, c ω = 0)
  set noZero := Finset.univ.filter (fun c : Ω → Fin (M + 1) ↦ ¬ ∃ ω : Ω, c ω = 0)
  have hpart : valid.card + noZero.card = (M + 1) ^ Fintype.card Ω := by
    rw [Finset.card_filter_add_card_filter_not, Finset.card_univ, Fintype.card_fun,
      Fintype.card_fin]
  have hnoZero : noZero.card = M ^ Fintype.card Ω := by
    have hbij : (Finset.univ : Finset (Ω → Fin M)).card = noZero.card := by
      refine Finset.card_bij (fun (g : Ω → Fin M) _ ω ↦ (g ω).succ) ?_ ?_ ?_
      · intro g _
        refine Finset.mem_filter.mpr ⟨Finset.mem_univ _, ?_⟩
        rintro ⟨ω, hω⟩
        exact Fin.succ_ne_zero (g ω) hω
      · intro g₁ _ g₂ _ heq
        funext ω
        exact Fin.succ_inj.mp (congrFun heq ω)
      · intro c hc
        have hall : ∀ ω : Ω, c ω ≠ 0 := by
          intro ω h0
          exact (Finset.mem_filter.mp hc).2 ⟨ω, h0⟩
        refine ⟨fun ω ↦ (c ω).pred (hall ω), Finset.mem_univ _, ?_⟩
        funext ω
        exact Fin.succ_pred (c ω) (hall ω)
    rw [← hbij, Finset.card_univ, Fintype.card_fun, Fintype.card_fin]
  omega

/-- Canonical `Fin N` specialization: `{c : Fin N → Fin (M + 1) | ∃ i, c i = 0}` has exact
cardinality `(M + 1)^N - M^N`. -/
theorem card_validStatCodes_fin (N M : ℕ) :
    (Finset.univ.filter (fun c : Fin N → Fin (M + 1) ↦ ∃ i : Fin N, c i = 0)).card =
      (M + 1) ^ N - M ^ N := by
  calc (Finset.univ.filter (fun c : Fin N → Fin (M + 1) ↦ ∃ i : Fin N, c i = 0)).card
      = (M + 1) ^ Fintype.card (Fin N) - M ^ Fintype.card (Fin N) := by
        rw [← card_validStatCodes_fintype (Fin N) M]
        exact congrArg (fun d ↦ (@Finset.filter (Fin N → Fin (M + 1))
          (fun c ↦ ∃ i : Fin N, c i = 0) d Finset.univ).card) (Subsingleton.elim _ _)
    _ = (M + 1) ^ N - M ^ N := by rw [Fintype.card_fin]

/-- Decodes a statistical grid code `c : Ω → Fin (M + 1)` (where `c ω < M` encodes shifted log-grid
level `(c ω : ℝ) * η` on `S` and `c ω = M` encodes `absent` outside `S`) back into `(S, p̂)`. -/
noncomputable def decodeStatCode {Ω : Type*} [Fintype Ω] [DecidableEq Ω]
    (M : ℕ) (η : ℝ) (c : Ω → Fin (M + 1)) : Finset Ω × (Ω → ℝ) :=
  let S := Finset.univ.filter (fun ω : Ω ↦ (c ω).val < M)
  let w : Ω → ℝ := fun ω ↦ Real.exp (((c ω).val : ℝ) * η)
  let Z : ℝ := ∑ ω' ∈ S, w ω'
  (S, fun ω ↦ if ω ∈ S then w ω / Z else 0)

/-- Exact posterior log-ratio spread bound along a trajectory: if initial log-spread is `≤ R₀`
and each active step log-likelihood ratio is `≤ L`, then `log(p_t(ω₁) / p_t(ω₂)) ≤ R₀ + t * L`. -/
theorem exactTrajPosterior_log_spread_le {Ω : Type*}
    {S₀ : Finset Ω} {p₀ : Ω → ℝ} (hp₀ : IsSupportedProb S₀ p₀)
    {R₀ L : ℝ} (hR₀ : ∀ ω₁ ∈ S₀, ∀ ω₂ ∈ S₀, Real.log (p₀ ω₁ / p₀ ω₂) ≤ R₀)
    (LSeq : ℕ → Ω → ℝ) (t : ℕ)
    (hL : ∀ s < t, ∀ ω₁ ∈ trajSupport S₀ LSeq s, ∀ ω₂ ∈ trajSupport S₀ LSeq s,
      0 < LSeq s ω₁ → 0 < LSeq s ω₂ → Real.log (LSeq s ω₁ / LSeq s ω₂) ≤ L) :
    ∀ ω₁ ∈ trajSupport S₀ LSeq t, ∀ ω₂ ∈ trajSupport S₀ LSeq t,
      Real.log (exactTrajPosterior S₀ p₀ LSeq t ω₁ / exactTrajPosterior S₀ p₀ LSeq t ω₂) ≤
        R₀ + (t : ℝ) * L := by
  induction t with
  | zero =>
    intro ω₁ hω₁ ω₂ hω₂
    simpa [trajSupport, exactTrajPosterior] using hR₀ ω₁ hω₁ ω₂ hω₂
  | succ m ih =>
    intro ω₁ hω₁ ω₂ hω₂
    have hm1 : (trajSupport S₀ LSeq (m + 1)).Nonempty := ⟨ω₁, hω₁⟩
    rcases Finset.mem_filter.mp hω₁ with ⟨hω₁S, hL₁⟩
    rcases Finset.mem_filter.mp hω₂ with ⟨hω₂S, hL₂⟩
    have hp_m : ∀ s ≤ m, (trajSupport S₀ LSeq s).Nonempty →
        IsSupportedProb (trajSupport S₀ LSeq s) (exactTrajPosterior S₀ p₀ LSeq s) := by
      intro s
      induction s with
      | zero => intro _ _; exact hp₀
      | succ k ihk =>
        intro hk hne
        exact bayesUpdate_isSupportedProb (ihk (Nat.le_of_succ_le hk)
          (trajSupport_nonempty_of_succ hne)) hne
    have hprob_m := hp_m m le_rfl ⟨ω₁, hω₁S⟩
    set Z := ∑ ω' ∈ shrunkSupport (trajSupport S₀ LSeq m) (LSeq m),
      exactTrajPosterior S₀ p₀ LSeq m ω' * LSeq m ω'
    have hZ_pos : 0 < Z :=
      Finset.sum_pos (fun ω hω ↦ mul_pos (hprob_m.pos_on ω (Finset.mem_filter.mp hω).1)
        (Finset.mem_filter.mp hω).2) hm1
    have hval₁ : exactTrajPosterior S₀ p₀ LSeq (m + 1) ω₁ =
        (exactTrajPosterior S₀ p₀ LSeq m ω₁ * LSeq m ω₁) / Z := by
      simp [exactTrajPosterior, bayesUpdate, hL₁, Z]
    have hval₂ : exactTrajPosterior S₀ p₀ LSeq (m + 1) ω₂ =
        (exactTrajPosterior S₀ p₀ LSeq m ω₂ * LSeq m ω₂) / Z := by
      simp [exactTrajPosterior, bayesUpdate, hL₂, Z]
    rw [hval₁, hval₂]
    have hcancel : ((exactTrajPosterior S₀ p₀ LSeq m ω₁ * LSeq m ω₁) / Z) /
        ((exactTrajPosterior S₀ p₀ LSeq m ω₂ * LSeq m ω₂) / Z) =
        (exactTrajPosterior S₀ p₀ LSeq m ω₁ / exactTrajPosterior S₀ p₀ LSeq m ω₂) *
          (LSeq m ω₁ / LSeq m ω₂) := by
      field_simp [ne_of_gt hZ_pos, ne_of_gt hL₂, ne_of_gt (hprob_m.pos_on ω₂ hω₂S)]
    rw [hcancel, Real.log_mul
      (ne_of_gt (div_pos (hprob_m.pos_on ω₁ hω₁S) (hprob_m.pos_on ω₂ hω₂S)))
      (ne_of_gt (div_pos hL₁ hL₂))]
    have hprev := ih (fun s hs ↦ hL s (Nat.lt_succ_of_lt hs)) ω₁ hω₁S ω₂ hω₂S
    have hstep := hL m (Nat.lt_succ_self m) ω₁ hω₁S ω₂ hω₂S hL₁ hL₂
    push_cast
    linarith

/-- Every reachable `(S_t, p̂_t)` at step `t ≤ H` under prior spread `R₀` and step log-likelihood
spread `L` is uniquely encoded by a valid code `c : Ω → Fin (M + 1)` with `∃ ω, c ω = 0`, where
`M = statGridCap R₀ L η H = 1 + ⌊(R₀ + H * L + (H + 1) * η) / η⌋₊` (Vol. III §C.3). -/
theorem thm2b_part1_traj_encoded_in_statGrid {Ω : Type*} [Fintype Ω] [DecidableEq Ω]
    {S₀ : Finset Ω} {p₀ : Ω → ℝ} (hp₀ : IsSupportedProb S₀ p₀)
    {R₀ L η : ℝ} (hR₀_nn : 0 ≤ R₀) (hL_nn : 0 ≤ L) (hη : 0 < η)
    (hR₀ : ∀ ω₁ ∈ S₀, ∀ ω₂ ∈ S₀, Real.log (p₀ ω₁ / p₀ ω₂) ≤ R₀)
    (LSeq : ℕ → Ω → ℝ) {t H : ℕ} (htH : t ≤ H)
    (hL : ∀ s < t, ∀ ω₁ ∈ trajSupport S₀ LSeq s, ∀ ω₂ ∈ trajSupport S₀ LSeq s,
      0 < LSeq s ω₁ → 0 < LSeq s ω₂ → Real.log (LSeq s ω₁ / LSeq s ω₂) ≤ L)
    (hSt : (trajSupport S₀ LSeq t).Nonempty) :
    ∃ c ∈ Finset.univ.filter (fun c : Ω → Fin (statGridCap R₀ L η H + 1) ↦ ∃ ω : Ω, c ω = 0),
      decodeStatCode (statGridCap R₀ L η H) η c =
        (trajSupport S₀ LSeq t, quantTrajPosterior S₀ η p₀ LSeq t) := by
  set S_t := trajSupport S₀ LSeq t
  set p_t := exactTrajPosterior S₀ p₀ LSeq t
  set pHat_t := quantTrajPosterior S₀ η p₀ LSeq t
  set M := statGridCap R₀ L η H
  rcases thm2b_part1_trajectory_bounds hp₀ hη LSeq t hSt with ⟨hp_t, hq_t, hdh_t, _⟩
  have hspread_p := exactTrajPosterior_log_spread_le hp₀ hR₀ LSeq t hL
  -- Extract the underlying pre-quantized vector `r_t` such that `pHat_t = logQuantize S_t η r_t`.
  have hex_r : ∃ r_t : Ω → ℝ, pHat_t = logQuantize S_t η r_t := by
    cases t with
    | zero => exact ⟨p₀, rfl⟩
    | succ m =>
      exact ⟨bayesUpdate (trajSupport S₀ LSeq m) (quantTrajPosterior S₀ η p₀ LSeq m) (LSeq m), rfl⟩
  rcases hex_r with ⟨r_t, hr_eq⟩
  set kShift := shiftedLogCode S_t hSt η r_t
  rcases shiftedLogCode_nonneg_and_exists_zero S_t hSt η r_t with ⟨hk_nn, ⟨ω₀, hω₀S, hk₀⟩⟩
  set w : Ω → ℝ := fun ω ↦ Real.exp ((kShift ω : ℝ) * η)
  set Z : ℝ := ∑ ω' ∈ S_t, w ω'
  have hZ_pos : 0 < Z := Finset.sum_pos (fun ω _ ↦ Real.exp_pos _) hSt
  have hk_lt_M : ∀ ω ∈ S_t, (kShift ω).toNat < M := by
    intro ω hω
    have hpHat_ω : pHat_t ω = w ω / Z := by
      rw [hr_eq]; simp [logQuantize, hSt, hω, kShift, w, Z]
    have hpHat_₀ : pHat_t ω₀ = w ω₀ / Z := by
      rw [hr_eq]; simp [logQuantize, hSt, hω₀S, kShift, w, Z]
    have hlog_q : Real.log (pHat_t ω / pHat_t ω₀) = (kShift ω : ℝ) * η := by
      rw [hpHat_ω, hpHat_₀]
      have hdiv : (w ω / Z) / (w ω₀ / Z) = w ω / w ω₀ := by
        field_simp [ne_of_gt hZ_pos, ne_of_gt (Real.exp_pos _)]
      rw [hdiv, Real.log_div (ne_of_gt (Real.exp_pos _)) (ne_of_gt (Real.exp_pos _))]
      have hk₀_shift : kShift ω₀ = 0 := hk₀
      simp only [Real.log_exp, hk₀_shift, Int.cast_zero, zero_mul, sub_zero]
    have hdecomp : Real.log (pHat_t ω / pHat_t ω₀) =
        Real.log (p_t ω / p_t ω₀) +
          (Real.log (p_t ω₀ / pHat_t ω₀) - Real.log (p_t ω / pHat_t ω)) := by
      rw [Real.log_div (ne_of_gt (hq_t.pos_on ω hω)) (ne_of_gt (hq_t.pos_on ω₀ hω₀S)),
        Real.log_div (ne_of_gt (hp_t.pos_on ω hω)) (ne_of_gt (hp_t.pos_on ω₀ hω₀S)),
        Real.log_div (ne_of_gt (hp_t.pos_on ω₀ hω₀S)) (ne_of_gt (hq_t.pos_on ω₀ hω₀S)),
        Real.log_div (ne_of_gt (hp_t.pos_on ω hω)) (ne_of_gt (hq_t.pos_on ω hω))]
      ring
    have hdh_pair := sub_log_le_hilbertDist S_t hSt p_t pHat_t hω₀S hω
    have ht_le_H : (t : ℝ) ≤ (H : ℝ) := Nat.cast_le.mpr htH
    have hnum_le : (kShift ω : ℝ) * η ≤ R₀ + (H : ℝ) * L + ((H : ℝ) + 1) * η := by
      have h1 := hspread_p ω hω ω₀ hω₀S
      nlinarith
    have hdiv_le : (kShift ω : ℝ) ≤ (R₀ + (H : ℝ) * L + ((H : ℝ) + 1) * η) / η :=
      (le_div_iff₀ hη).mpr hnum_le
    have hnat_cast : (((kShift ω).toNat : ℕ) : ℝ) = (kShift ω : ℝ) := by
      have h_int : (((kShift ω).toNat : ℕ) : ℤ) = kShift ω := Int.toNat_of_nonneg (hk_nn ω hω)
      exact_mod_cast h_int
    have hbound_nn : 0 ≤ (R₀ + (H : ℝ) * L + ((H : ℝ) + 1) * η) / η := by positivity
    have hfloor : (kShift ω).toNat ≤ ⌊(R₀ + (H : ℝ) * L + ((H : ℝ) + 1) * η) / η⌋₊ :=
      Nat.le_floor (hnat_cast ▸ hdiv_le)
    dsimp only [M, statGridCap]
    omega
  let c : Ω → Fin (M + 1) := fun ω ↦
    if hω : ω ∈ S_t then
      ⟨(kShift ω).toNat, Nat.lt_succ_of_lt (hk_lt_M ω hω)⟩
    else
      ⟨M, Nat.lt_succ_self M⟩
  refine ⟨c, ?_, ?_⟩
  · refine Finset.mem_filter.mpr ⟨Finset.mem_univ c, ⟨ω₀, ?_⟩⟩
    have hk₀_shift : kShift ω₀ = 0 := hk₀
    apply Fin.ext
    simp [c, hω₀S, hk₀_shift]
  · unfold decodeStatCode
    have hS_rec : Finset.univ.filter (fun ω : Ω ↦ (c ω).val < M) = S_t := by
      ext ω
      simp only [Finset.mem_filter, Finset.mem_univ, true_and]
      by_cases hω : ω ∈ S_t
      · simp [c, hω, hk_lt_M ω hω]
      · simp [c, hω]
    refine Prod.ext hS_rec (funext fun ω ↦ ?_)
    simp only [hS_rec]
    have hw_congr : ∀ u ∈ S_t, Real.exp (((c u).val : ℝ) * η) = w u := by
      intro u hu
      have h_int : (((kShift u).toNat : ℕ) : ℤ) = kShift u := Int.toNat_of_nonneg (hk_nn u hu)
      have h_real : (((c u).val : ℕ) : ℝ) = (kShift u : ℝ) := by
        simp only [c, hu, ↓reduceDIte]
        exact_mod_cast h_int
      simp only [w, h_real]
    have hZ_eq : (∑ ω' ∈ S_t, Real.exp (((c ω').val : ℝ) * η)) = Z :=
      Finset.sum_congr rfl hw_congr
    by_cases hω : ω ∈ S_t
    · simp only [hω, ↓reduceIte, hw_congr ω hω, hZ_eq, hr_eq]
      simp [logQuantize, hSt, hω, kShift, w, Z]
    · simp only [hω, ↓reduceIte, hr_eq]
      simp [logQuantize, hSt, hω]

/-- **Theorem 2B(1) Reachable Statistical State-Count Bound (Vol. I Eq. 4.1b)**:
Any finite family `(z_i)_{i ∈ ι}` of distinct statistical states `(S_i, p̂_i)` reachable within
horizon `H` under initial log-spread `≤ R₀` and step log-likelihood spread `≤ L` has cardinality
at most `(M + 1)^|Ω| - M^|Ω|`, where `M = statGridCap R₀ L η H`. -/
theorem thm2b_part1_reachable_stat_card_le {Ω ι : Type*} [Fintype Ω] [DecidableEq Ω] [Fintype ι]
    {R₀ L η : ℝ} {H : ℕ} (z : ι → Finset Ω × (Ω → ℝ)) (hinj : Function.Injective z)
    (hreach : ∀ i : ι,
      ∃ c ∈ Finset.univ.filter (fun c : Ω → Fin (statGridCap R₀ L η H + 1) ↦ ∃ ω : Ω, c ω = 0),
        decodeStatCode (statGridCap R₀ L η H) η c = z i) :
    Fintype.card ι ≤
      (statGridCap R₀ L η H + 1) ^ Fintype.card Ω - (statGridCap R₀ L η H) ^ Fintype.card Ω := by
  set M := statGridCap R₀ L η H
  set valid := Finset.univ.filter (fun c : Ω → Fin (M + 1) ↦ ∃ ω : Ω, c ω = 0)
  let enc : ι → Ω → Fin (M + 1) := fun i ↦ Classical.choose (hreach i)
  have henc_mem : ∀ i : ι, enc i ∈ valid := fun i ↦ (Classical.choose_spec (hreach i)).1
  have henc_dec : ∀ i : ι, decodeStatCode M η (enc i) = z i :=
    fun i ↦ (Classical.choose_spec (hreach i)).2
  have henc_inj : Function.Injective enc := by
    intro i₁ i₂ heq
    apply hinj
    rw [← henc_dec i₁, ← henc_dec i₂, heq]
  have hcard_le : (Finset.univ : Finset ι).card ≤ valid.card :=
    Finset.card_le_card_of_injOn enc (fun i _ ↦ henc_mem i) (fun _ _ _ _ h ↦ henc_inj h)
  rw [Finset.card_univ] at hcard_le
  exact hcard_le.trans (le_of_eq (card_validStatCodes_fintype Ω M))

end LogQuantizationAndTrajectory

/-! ## Section 3: Theorem 2B(2) — Approximate Dynamic Programming & Hard Safety Zero-Slack -/

section ApproximateDPAndHardSafety

/-- Finite-horizon partially observable control model with an exact visible safety interface `K`
(Vol. I §3.1 Theorem 2B, Vol. III §C.3):
- `admAct κ` is the nonempty finite set of admissible actions at exact interface `κ`
  (governing hard budget non-overspend and certificate issuance legality).
- `stepInterface κ a y` is the deterministic exact interface transition `F(κ, a, y)`.
- `obsKernel ω κ a y` is the observation likelihood `L(y | ω, κ, a) ≥ 0` summing to `1` over `Y`. -/
structure ExactInterfacePOMDP (Ω K Act Y : Type*) [Fintype Y] where
  admAct : K → Finset Act
  admAct_nonempty : ∀ κ : K, (admAct κ).Nonempty
  stepInterface : K → Act → Y → K
  obsKernel : Ω → K → Act → Y → ℝ
  obsKernel_nonneg : ∀ ω κ a y, 0 ≤ obsKernel ω κ a y
  obsKernel_sum_one : ∀ ω κ a, (∑ y : Y, obsKernel ω κ a y) = 1

/-- One-step predictive observation distribution `P(y | S, p, κ, a) = ∑_{ω ∈ S} p(ω) L(y | ω, κ, a)`. -/
noncomputable def predObsDist {Ω K Act Y : Type*} [Fintype Y]
    (M : ExactInterfacePOMDP Ω K Act Y) (S : Finset Ω) (p : Ω → ℝ) (κ : K) (a : Act) (y : Y) : ℝ :=
  ∑ ω ∈ S, p ω * M.obsKernel ω κ a y

theorem predObsDist_nonneg {Ω K Act Y : Type*} [Fintype Y]
    (M : ExactInterfacePOMDP Ω K Act Y) {S : Finset Ω} {p : Ω → ℝ}
    (hp : ∀ ω ∈ S, 0 ≤ p ω) (κ : K) (a : Act) (y : Y) :
    0 ≤ predObsDist M S p κ a y :=
  Finset.sum_nonneg (fun ω hω ↦ mul_nonneg (hp ω hω) (M.obsKernel_nonneg ω κ a y))

theorem predObsDist_sum_eq {Ω K Act Y : Type*} [Fintype Y]
    (M : ExactInterfacePOMDP Ω K Act Y) (S : Finset Ω) (p : Ω → ℝ) (κ : K) (a : Act) :
    (∑ y : Y, predObsDist M S p κ a y) = ∑ ω ∈ S, p ω := by
  unfold predObsDist
  rw [Finset.sum_comm]
  apply Finset.sum_congr rfl
  intro ω _
  rw [← Finset.mul_sum, M.obsKernel_sum_one, mul_one]

/-- **One-step predictive kernel TV contraction**:
`d_TV(P(· | p, κ, a), P(· | p̂, κ, a)) ≤ d_TV(p, p̂)` (Vol. III §C.3(2)). -/
theorem predObsDist_tvDist_le {Ω K Act Y : Type*} [Fintype Y]
    (M : ExactInterfacePOMDP Ω K Act Y) (S : Finset Ω) (p q : Ω → ℝ) (κ : K) (a : Act) :
    tvDist Finset.univ (predObsDist M S p κ a) (predObsDist M S q κ a) ≤ tvDist S p q := by
  unfold tvDist predObsDist
  apply mul_le_mul_of_nonneg_left _ (by norm_num)
  calc ∑ y : Y, |(∑ ω ∈ S, p ω * M.obsKernel ω κ a y) - ∑ ω ∈ S, q ω * M.obsKernel ω κ a y|
      = ∑ y : Y, |∑ ω ∈ S, (p ω - q ω) * M.obsKernel ω κ a y| := by
        apply Finset.sum_congr rfl
        intro y _
        rw [← Finset.sum_sub_distrib]
        congr 1; apply Finset.sum_congr rfl; intro ω _; ring
    _ ≤ ∑ y : Y, ∑ ω ∈ S, |p ω - q ω| * M.obsKernel ω κ a y := by
        apply Finset.sum_le_sum
        intro y _
        calc |∑ ω ∈ S, (p ω - q ω) * M.obsKernel ω κ a y|
            ≤ ∑ ω ∈ S, |(p ω - q ω) * M.obsKernel ω κ a y| := Finset.abs_sum_le_sum_abs _ _
          _ = ∑ ω ∈ S, |p ω - q ω| * M.obsKernel ω κ a y := by
              apply Finset.sum_congr rfl
              intro ω _
              rw [abs_mul, abs_of_nonneg (M.obsKernel_nonneg ω κ a y)]
    _ = ∑ ω ∈ S, |p ω - q ω| := by
        rw [Finset.sum_comm]
        apply Finset.sum_congr rfl
        intro ω _
        rw [← Finset.mul_sum, M.obsKernel_sum_one, mul_one]

/-- Centered `[0, 1]`-bounded expectation difference bound `|E_P[f] - E_Q[f]| ≤ d_TV(P, Q)`
whenever `∑ P = ∑ Q` and `f ∈ [0, 1]` on `S` (Vol. III §C.3(2)). -/
theorem abs_expectation_sub_le_tvDist {α : Type*} (S : Finset α) {P Q f : α → ℝ}
    (hsum : ∑ x ∈ S, P x = ∑ x ∈ S, Q x)
    (hf0 : ∀ x ∈ S, 0 ≤ f x) (hf1 : ∀ x ∈ S, f x ≤ 1) :
    |(∑ x ∈ S, P x * f x) - ∑ x ∈ S, Q x * f x| ≤ tvDist S P Q := by
  have hcenter : (∑ x ∈ S, P x * f x) - ∑ x ∈ S, Q x * f x =
      ∑ x ∈ S, (P x - Q x) * (f x - 1 / 2) := by
    have hdiff_zero : ∑ x ∈ S, (P x - Q x) * (1 / 2 : ℝ) = 0 := by
      rw [← Finset.sum_mul, Finset.sum_sub_distrib, hsum, sub_self, zero_mul]
    calc (∑ x ∈ S, P x * f x) - ∑ x ∈ S, Q x * f x
        = (∑ x ∈ S, (P x - Q x) * f x) - ∑ x ∈ S, (P x - Q x) * (1 / 2 : ℝ) := by
          rw [hdiff_zero, sub_zero, ← Finset.sum_sub_distrib]
          apply Finset.sum_congr rfl; intro x _; ring
      _ = ∑ x ∈ S, (P x - Q x) * (f x - 1 / 2) := by
          rw [← Finset.sum_sub_distrib]
          apply Finset.sum_congr rfl; intro x _; ring
  rw [hcenter]
  calc |∑ x ∈ S, (P x - Q x) * (f x - 1 / 2)|
      ≤ ∑ x ∈ S, |(P x - Q x) * (f x - 1 / 2)| := Finset.abs_sum_le_sum_abs _ _
    _ ≤ ∑ x ∈ S, |P x - Q x| * (1 / 2 : ℝ) := by
        apply Finset.sum_le_sum
        intro x hx
        rw [abs_mul]
        apply mul_le_mul_of_nonneg_left _ (abs_nonneg _)
        rw [abs_le]
        exact ⟨by linarith [hf0 x hx], by linarith [hf1 x hx]⟩
    _ = tvDist S P Q := by
        unfold tvDist
        rw [← Finset.sum_mul]
        ring

/-- Finite-supremum Lipschitz bound `|sup' f - sup' g| ≤ B` when `∀ a ∈ A, |f a - g a| ≤ B`. -/
theorem abs_sup'_sub_sup'_le {α : Type*} (A : Finset α) (hA : A.Nonempty)
    {f g : α → ℝ} {B : ℝ} (hB : ∀ a ∈ A, |f a - g a| ≤ B) :
    |A.sup' hA f - A.sup' hA g| ≤ B := by
  rw [abs_le]
  constructor
  · have hle : A.sup' hA g ≤ A.sup' hA f + B := by
      rw [Finset.sup'_le_iff]
      intro a ha
      have h1 : g a - f a ≤ B := by linarith [(abs_le.mp (hB a ha)).1]
      have h2 : f a ≤ A.sup' hA f := Finset.le_sup' f ha
      linarith
    linarith
  · have hle : A.sup' hA f ≤ A.sup' hA g + B := by
      rw [Finset.sup'_le_iff]
      intro a ha
      have h1 : f a - g a ≤ B := (abs_le.mp (hB a ha)).2
      have h2 : g a ≤ A.sup' hA g := Finset.le_sup' g ha
      linarith
    linarith

/-- Step TV error budget `δ_t(η) = tanh(((t + 1) * η) / 4)` (Vol. I Eq. 4.1a, 4.1c). -/
noncomputable def stepTanhBudget (η : ℝ) (t : ℕ) : ℝ :=
  Real.tanh ((((t : ℝ) + 1) * η) / 4)

/-- Closed-form quadratic envelope `2 * ∑_{t=0}^{K-1} tanh(((t + 1) * η) / 4) ≤ η * K * (K + 1) / 4`
for `0 ≤ η`. -/
theorem two_mul_sum_stepTanhBudget_le {η : ℝ} (hη : 0 ≤ η) (K : ℕ) :
    2 * ∑ t ∈ Finset.range K, stepTanhBudget η t ≤ η * (K : ℝ) * ((K : ℝ) + 1) / 4 := by
  have hsum_nat : ∀ n : ℕ, 2 * ∑ t ∈ Finset.range n, ((t : ℝ) + 1) = (n : ℝ) * ((n : ℝ) + 1) := by
    intro n
    induction n with
    | zero => simp
    | succ m ih =>
      rw [Finset.sum_range_succ, mul_add, ih]
      push_cast
      ring
  have hterm_le : ∑ t ∈ Finset.range K, stepTanhBudget η t ≤
      ∑ t ∈ Finset.range K, ((((t : ℝ) + 1) * η) / 4) := by
    apply Finset.sum_le_sum
    intro t _
    exact tanh_le_self_of_nonneg (by positivity)
  calc 2 * ∑ t ∈ Finset.range K, stepTanhBudget η t
      ≤ 2 * ∑ t ∈ Finset.range K, ((((t : ℝ) + 1) * η) / 4) := by linarith
    _ = (η / 4) * (2 * ∑ t ∈ Finset.range K, ((t : ℝ) + 1)) := by
        have hpull : ∑ t ∈ Finset.range K, ((((t : ℝ) + 1) * η) / 4) =
            (∑ t ∈ Finset.range K, ((t : ℝ) + 1)) * (η / 4) := by
          rw [Finset.sum_mul]
          apply Finset.sum_congr rfl; intro t _; ring
        rw [hpull]; ring
    _ = η * (K : ℝ) * ((K : ℝ) + 1) / 4 := by
        rw [hsum_nat K]; ring

/-! ### Generalized Full-History Policy Tree (Covers Both Base and Extended Terminal Models) -/

/-- Full-history-dependent policy tree over `rem` remaining control transitions followed by a
terminal decision `a_term : TermAct` (`TermAct = Unit` for the base interface-terminal model). -/
inductive ExtHistPolicy (Act TermAct Y : Type*) : ℕ → Type _
  | terminal (aTerm : TermAct) : ExtHistPolicy Act TermAct Y 0
  | step {rem : ℕ} (a : Act) (cont : Y → ExtHistPolicy Act TermAct Y rem) :
      ExtHistPolicy Act TermAct Y (rem + 1)

/-- Pathwise hard-budget and certificate zero-slack admissibility: along EVERY observation
trajectory (including zero-probability outcomes!), every internal action lies in `M.admAct κ_t`
and the terminal action lies in `admTermAct κ_H`. -/
def ExtHistPolicy.AllPathsAdmissible {Ω K Act TermAct Y : Type*} [Fintype Y]
    (M : ExactInterfacePOMDP Ω K Act Y) (admTermAct : K → Finset TermAct) :
    ∀ {rem : ℕ}, K → ExtHistPolicy Act TermAct Y rem → Prop
  | 0, κ, .terminal aTerm => aTerm ∈ admTermAct κ
  | _ + 1, κ, .step a cont =>
      a ∈ M.admAct κ ∧ ∀ y : Y, AllPathsAdmissible M admTermAct (M.stepInterface κ a y) (cont y)

/-- Terminal interface `κ_H` reached along a realized observation path `ys : Fin rem → Y`. -/
def ExtHistPolicy.execTerminalInterface {Ω K Act TermAct Y : Type*} [Fintype Y]
    (M : ExactInterfacePOMDP Ω K Act Y) :
    ∀ {rem : ℕ}, K → ExtHistPolicy Act TermAct Y rem → (Fin rem → Y) → K
  | 0, κ, .terminal _, _ => κ
  | _ + 1, κ, .step a cont, ys =>
      execTerminalInterface M (M.stepInterface κ a (ys 0)) (cont (ys 0)) (fun i ↦ ys i.succ)

/-- **Pathwise Hard-Safety Invariant Preservation**: any exact interface invariant `Inv : K → Prop`
(such as non-negative remaining budget and valid certificate ledger) preserved by admissible
transitions holds at the terminal interface of EVERY realized trajectory `ys` with zero slack. -/
theorem ExtHistPolicy.allPathsAdmissible_preserves_invariant
    {Ω K Act TermAct Y : Type*} [Fintype Y]
    (M : ExactInterfacePOMDP Ω K Act Y) (admTermAct : K → Finset TermAct)
    {Inv : K → Prop}
    (hstep : ∀ κ a y, Inv κ → a ∈ M.admAct κ → Inv (M.stepInterface κ a y))
    {rem : ℕ} {κ₀ : K} {π : ExtHistPolicy Act TermAct Y rem}
    (hInv₀ : Inv κ₀) (hadm : π.AllPathsAdmissible M admTermAct κ₀)
    (ys : Fin rem → Y) :
    Inv (π.execTerminalInterface M κ₀ ys) := by
  induction π generalizing κ₀ with
  | terminal _ => exact hInv₀
  | step a cont ih =>
    rcases hadm with ⟨ha, hcont⟩
    exact ih (ys 0) (hstep κ₀ a (ys 0) hInv₀ ha) (hcont (ys 0)) (fun i : Fin _ ↦ ys i.succ)

/-- True expected terminal utility of history policy `π` conditioned on hidden world `ω`. -/
noncomputable def extWorldPolicyVal {Ω K Act TermAct Y : Type*} [Fintype Y]
    (M : ExactInterfacePOMDP Ω K Act Y) (rTerm : Ω → K → TermAct → ℝ) (ω : Ω) :
    ∀ {rem : ℕ}, K → ExtHistPolicy Act TermAct Y rem → ℝ
  | 0, κ, .terminal aTerm => rTerm ω κ aTerm
  | _ + 1, κ, .step a cont =>
      ∑ y : Y, M.obsKernel ω κ a y * extWorldPolicyVal M rTerm ω (M.stepInterface κ a y) (cont y)

/-- True prior-expected terminal utility `V^π = ∑_{ω ∈ S} p(ω) V^π(ω)` of history policy `π`. -/
noncomputable def extExpectedPolicyVal {Ω K Act TermAct Y : Type*} [Fintype Y]
    (M : ExactInterfacePOMDP Ω K Act Y) (rTerm : Ω → K → TermAct → ℝ)
    (S : Finset Ω) (p : Ω → ℝ) {rem : ℕ} (κ : K) (π : ExtHistPolicy Act TermAct Y rem) : ℝ :=
  ∑ ω ∈ S, p ω * extWorldPolicyVal M rTerm ω κ π

/-- Exact Bayes filtering recursion for `extExpectedPolicyVal` on a one-step policy `.step a cont`. -/
theorem extExpectedPolicyVal_step {Ω K Act TermAct Y : Type*} [Fintype Y]
    (M : ExactInterfacePOMDP Ω K Act Y) (rTerm : Ω → K → TermAct → ℝ)
    {S : Finset Ω} {p : Ω → ℝ} (hp : IsSupportedProb S p) {rem : ℕ} (κ : K)
    (a : Act) (cont : Y → ExtHistPolicy Act TermAct Y rem) :
    extExpectedPolicyVal M rTerm S p κ (.step a cont) =
      ∑ y : Y, predObsDist M S p κ a y *
        extExpectedPolicyVal M rTerm (shrunkSupport S (fun ω ↦ M.obsKernel ω κ a y))
          (bayesUpdate S p (fun ω ↦ M.obsKernel ω κ a y))
          (M.stepInterface κ a y) (cont y) := by
  calc extExpectedPolicyVal M rTerm S p κ (.step a cont)
      = ∑ ω ∈ S, p ω * ∑ y : Y, M.obsKernel ω κ a y *
          extWorldPolicyVal M rTerm ω (M.stepInterface κ a y) (cont y) := rfl
    _ = ∑ y : Y, ∑ ω ∈ S, (p ω * M.obsKernel ω κ a y) *
          extWorldPolicyVal M rTerm ω (M.stepInterface κ a y) (cont y) := by
        simp_rw [Finset.mul_sum, mul_assoc]
        exact Finset.sum_comm
    _ = ∑ y : Y, predObsDist M S p κ a y *
          extExpectedPolicyVal M rTerm (shrunkSupport S (fun ω ↦ M.obsKernel ω κ a y))
            (bayesUpdate S p (fun ω ↦ M.obsKernel ω κ a y))
            (M.stepInterface κ a y) (cont y) := by
        apply Finset.sum_congr rfl
        intro y _
        set Ly : Ω → ℝ := fun ω ↦ M.obsKernel ω κ a y
        set S' := shrunkSupport S Ly
        set V : Ω → ℝ := fun ω ↦ extWorldPolicyVal M rTerm ω (M.stepInterface κ a y) (cont y)
        change ∑ ω ∈ S, (p ω * Ly ω) * V ω = predObsDist M S p κ a y *
          ∑ ω ∈ S', bayesUpdate S p Ly ω * V ω
        have hrestrict : ∑ ω ∈ S, (p ω * Ly ω) * V ω = ∑ ω ∈ S', (p ω * Ly ω) * V ω := by
          rw [← Finset.sum_filter_add_sum_filter_not S (fun ω ↦ 0 < Ly ω)]
          have hzero : ∑ ω ∈ S.filter (fun ω ↦ ¬ 0 < Ly ω), (p ω * Ly ω) * V ω = 0 := by
            apply Finset.sum_eq_zero
            intro ω hω
            have hLy0 : Ly ω = 0 :=
              le_antisymm (not_lt.mp (Finset.mem_filter.mp hω).2) (M.obsKernel_nonneg ω κ a y)
            simp [hLy0]
          dsimp only [S', shrunkSupport]
          linarith
        have hPy : predObsDist M S p κ a y = ∑ ω ∈ S', p ω * Ly ω := by
          unfold predObsDist
          rw [← Finset.sum_filter_add_sum_filter_not S (fun ω ↦ 0 < Ly ω)]
          have hzero : ∑ ω ∈ S.filter (fun ω ↦ ¬ 0 < Ly ω), p ω * Ly ω = 0 := by
            apply Finset.sum_eq_zero
            intro ω hω
            have hLy0 : Ly ω = 0 :=
              le_antisymm (not_lt.mp (Finset.mem_filter.mp hω).2) (M.obsKernel_nonneg ω κ a y)
            simp [hLy0]
          dsimp only [S', shrunkSupport]
          linarith
        rw [hrestrict]
        by_cases hS' : S'.Nonempty
        · have hPy_pos : 0 < predObsDist M S p κ a y := by
            rw [hPy]
            refine Finset.sum_pos (fun ω hω ↦ ?_) hS'
            rcases Finset.mem_filter.mp hω with ⟨hωS, hLw⟩
            exact mul_pos (hp.pos_on ω hωS) hLw
          rw [Finset.mul_sum]
          apply Finset.sum_congr rfl
          intro ω hω
          have hLw : 0 < Ly ω := (Finset.mem_filter.mp hω).2
          have hb : bayesUpdate S p Ly ω = (p ω * Ly ω) / predObsDist M S p κ a y := by
            simp only [bayesUpdate, hLw, ↓reduceIte, ← hPy, S', Ly]
          rw [hb, ← mul_assoc, mul_div_cancel₀ _ (ne_of_gt hPy_pos)]
        · rw [Finset.not_nonempty_iff_eq_empty] at hS'
          simp [hPy, hS']

/-- Exact Bellman optimal value `V_rem*(κ, S, p)` for the generalized model. -/
noncomputable def extTrueOptVal {Ω K Act TermAct Y : Type*} [Fintype Y]
    (M : ExactInterfacePOMDP Ω K Act Y)
    (admTermAct : K → Finset TermAct) (hTerm : ∀ κ, (admTermAct κ).Nonempty)
    (rTerm : Ω → K → TermAct → ℝ) :
    ℕ → K → Finset Ω → (Ω → ℝ) → ℝ
  | 0, κ, S, p =>
      (admTermAct κ).sup' (hTerm κ) (fun aTerm ↦ ∑ ω ∈ S, p ω * rTerm ω κ aTerm)
  | rem + 1, κ, S, p =>
      (M.admAct κ).sup' (M.admAct_nonempty κ) (fun a ↦
        ∑ y : Y, predObsDist M S p κ a y *
          extTrueOptVal M admTermAct hTerm rTerm rem (M.stepInterface κ a y)
            (shrunkSupport S (fun ω ↦ M.obsKernel ω κ a y))
            (bayesUpdate S p (fun ω ↦ M.obsKernel ω κ a y)))

/-- Exact Bellman optimal history policy achieving `extTrueOptVal`. -/
noncomputable def extTrueOptPolicy {Ω K Act TermAct Y : Type*} [Fintype Y]
    (M : ExactInterfacePOMDP Ω K Act Y)
    (admTermAct : K → Finset TermAct) (hTerm : ∀ κ, (admTermAct κ).Nonempty)
    (rTerm : Ω → K → TermAct → ℝ) :
    ∀ (rem : ℕ), K → Finset Ω → (Ω → ℝ) → ExtHistPolicy Act TermAct Y rem
  | 0, κ, S, p =>
      .terminal (Classical.choose (Finset.exists_mem_eq_sup' (hTerm κ)
        (fun aTerm ↦ ∑ ω ∈ S, p ω * rTerm ω κ aTerm)))
  | rem + 1, κ, S, p =>
      let Q : Act → ℝ := fun a ↦
        ∑ y : Y, predObsDist M S p κ a y *
          extTrueOptVal M admTermAct hTerm rTerm rem (M.stepInterface κ a y)
            (shrunkSupport S (fun ω ↦ M.obsKernel ω κ a y))
            (bayesUpdate S p (fun ω ↦ M.obsKernel ω κ a y))
      let aStar := Classical.choose (Finset.exists_mem_eq_sup' (M.admAct_nonempty κ) Q)
      .step aStar (fun y ↦
        extTrueOptPolicy M admTermAct hTerm rTerm rem (M.stepInterface κ aStar y)
          (shrunkSupport S (fun ω ↦ M.obsKernel ω κ aStar y))
          (bayesUpdate S p (fun ω ↦ M.obsKernel ω κ aStar y)))

/-- Approximate DP optimal value `V̂_rem*(κ, S, p̂)` planned using `Q_η`-quantized beliefs. -/
noncomputable def extApproxOptVal {Ω K Act TermAct Y : Type*} [DecidableEq Ω] [Fintype Y]
    (M : ExactInterfacePOMDP Ω K Act Y)
    (admTermAct : K → Finset TermAct) (hTerm : ∀ κ, (admTermAct κ).Nonempty)
    (rTerm : Ω → K → TermAct → ℝ) (η : ℝ) :
    ℕ → K → Finset Ω → (Ω → ℝ) → ℝ
  | 0, κ, S, pHat =>
      (admTermAct κ).sup' (hTerm κ) (fun aTerm ↦ ∑ ω ∈ S, pHat ω * rTerm ω κ aTerm)
  | rem + 1, κ, S, pHat =>
      (M.admAct κ).sup' (M.admAct_nonempty κ) (fun a ↦
        ∑ y : Y, predObsDist M S pHat κ a y *
          let Ly := fun ω ↦ M.obsKernel ω κ a y
          let S' := shrunkSupport S Ly
          extApproxOptVal M admTermAct hTerm rTerm η rem (M.stepInterface κ a y)
            S' (logQuantize S' η (bayesUpdate S pHat Ly)))

/-- Approximate DP induced execution policy `π̂` planned from `Q_η`-quantized beliefs. -/
noncomputable def extApproxInducedPolicy {Ω K Act TermAct Y : Type*} [DecidableEq Ω] [Fintype Y]
    (M : ExactInterfacePOMDP Ω K Act Y)
    (admTermAct : K → Finset TermAct) (hTerm : ∀ κ, (admTermAct κ).Nonempty)
    (rTerm : Ω → K → TermAct → ℝ) (η : ℝ) :
    ∀ (rem : ℕ), K → Finset Ω → (Ω → ℝ) → ExtHistPolicy Act TermAct Y rem
  | 0, κ, S, pHat =>
      .terminal (Classical.choose (Finset.exists_mem_eq_sup' (hTerm κ)
        (fun aTerm ↦ ∑ ω ∈ S, pHat ω * rTerm ω κ aTerm)))
  | rem + 1, κ, S, pHat =>
      let QHat : Act → ℝ := fun a ↦
        ∑ y : Y, predObsDist M S pHat κ a y *
          let Ly := fun ω ↦ M.obsKernel ω κ a y
          let S' := shrunkSupport S Ly
          extApproxOptVal M admTermAct hTerm rTerm η rem (M.stepInterface κ a y)
            S' (logQuantize S' η (bayesUpdate S pHat Ly))
      let aHat := Classical.choose (Finset.exists_mem_eq_sup' (M.admAct_nonempty κ) QHat)
      .step aHat (fun y ↦
        let Ly := fun ω ↦ M.obsKernel ω κ aHat y
        let S' := shrunkSupport S Ly
        extApproxInducedPolicy M admTermAct hTerm rTerm η rem (M.stepInterface κ aHat y)
          S' (logQuantize S' η (bayesUpdate S pHat Ly)))

/-- `extApproxInducedPolicy` (`π̂`) is pathwise admissible along EVERY observation trajectory. -/
theorem extApproxInducedPolicy_allPathsAdmissible
    {Ω K Act TermAct Y : Type*} [DecidableEq Ω] [Fintype Y]
    (M : ExactInterfacePOMDP Ω K Act Y)
    (admTermAct : K → Finset TermAct) (hTerm : ∀ κ, (admTermAct κ).Nonempty)
    (rTerm : Ω → K → TermAct → ℝ) (η : ℝ)
    (rem : ℕ) (κ : K) (S : Finset Ω) (pHat : Ω → ℝ) :
    (extApproxInducedPolicy M admTermAct hTerm rTerm η rem κ S pHat).AllPathsAdmissible
      M admTermAct κ := by
  induction rem generalizing κ S pHat with
  | zero =>
    exact (Classical.choose_spec (Finset.exists_mem_eq_sup' (hTerm κ)
      (fun aTerm ↦ ∑ ω ∈ S, pHat ω * rTerm ω κ aTerm))).1
  | succ m ih =>
    refine ⟨(Classical.choose_spec (Finset.exists_mem_eq_sup' (M.admAct_nonempty κ) _)).1, ?_⟩
    intro y
    exact ih _ _ _

/-- `extTrueOptPolicy` (`π*`) is pathwise admissible along EVERY observation trajectory. -/
theorem extTrueOptPolicy_allPathsAdmissible
    {Ω K Act TermAct Y : Type*} [Fintype Y]
    (M : ExactInterfacePOMDP Ω K Act Y)
    (admTermAct : K → Finset TermAct) (hTerm : ∀ κ, (admTermAct κ).Nonempty)
    (rTerm : Ω → K → TermAct → ℝ)
    (rem : ℕ) (κ : K) (S : Finset Ω) (p : Ω → ℝ) :
    (extTrueOptPolicy M admTermAct hTerm rTerm rem κ S p).AllPathsAdmissible
      M admTermAct κ := by
  induction rem generalizing κ S p with
  | zero =>
    exact (Classical.choose_spec (Finset.exists_mem_eq_sup' (hTerm κ)
      (fun aTerm ↦ ∑ ω ∈ S, p ω * rTerm ω κ aTerm))).1
  | succ m ih =>
    refine ⟨(Classical.choose_spec (Finset.exists_mem_eq_sup' (M.admAct_nonempty κ) _)).1, ?_⟩
    intro y
    exact ih _ _ _

/-- Full-history Bellman optimality: every pathwise-admissible policy has true expected utility
`≤ extTrueOptVal`, and `extTrueOptPolicy` attains `extTrueOptVal` with equality. -/
theorem extTrueOptVal_optimal {Ω K Act TermAct Y : Type*} [Fintype Y]
    (M : ExactInterfacePOMDP Ω K Act Y)
    (admTermAct : K → Finset TermAct) (hTerm : ∀ κ, (admTermAct κ).Nonempty)
    (rTerm : Ω → K → TermAct → ℝ)
    {rem : ℕ} {κ : K} {S : Finset Ω} {p : Ω → ℝ} (hp : IsSupportedProb S p) :
    (∀ π : ExtHistPolicy Act TermAct Y rem,
      π.AllPathsAdmissible M admTermAct κ →
        extExpectedPolicyVal M rTerm S p κ π ≤
          extTrueOptVal M admTermAct hTerm rTerm rem κ S p) ∧
      extExpectedPolicyVal M rTerm S p κ
        (extTrueOptPolicy M admTermAct hTerm rTerm rem κ S p) =
        extTrueOptVal M admTermAct hTerm rTerm rem κ S p := by
  induction rem generalizing κ S p with
  | zero =>
    refine ⟨?_, ?_⟩
    · intro π hadm
      cases π with
      | terminal aTerm =>
        exact Finset.le_sup' (fun a ↦ ∑ ω ∈ S, p ω * rTerm ω κ a) hadm
    · exact (Classical.choose_spec (Finset.exists_mem_eq_sup' (hTerm κ)
        (fun aTerm ↦ ∑ ω ∈ S, p ω * rTerm ω κ aTerm))).2.symm
  | succ m ih =>
    refine ⟨?_, ?_⟩
    · intro π hadm
      cases π with
      | step a cont =>
        rcases hadm with ⟨ha, hcont⟩
        rw [extExpectedPolicyVal_step M rTerm hp κ a cont]
        refine le_trans ?_ (Finset.le_sup' (f := fun act ↦
          ∑ y : Y, predObsDist M S p κ act y *
            extTrueOptVal M admTermAct hTerm rTerm m (M.stepInterface κ act y)
              (shrunkSupport S (fun ω ↦ M.obsKernel ω κ act y))
              (bayesUpdate S p (fun ω ↦ M.obsKernel ω κ act y))) ha)
        apply Finset.sum_le_sum
        intro y _
        set Ly := fun ω ↦ M.obsKernel ω κ a y
        by_cases hS' : (shrunkSupport S Ly).Nonempty
        · have hp' := bayesUpdate_isSupportedProb hp hS'
          exact mul_le_mul_of_nonneg_left ((ih hp').1 (cont y) (hcont y))
            (predObsDist_nonneg M hp.nonneg_on κ a y)
        · have hPy0 : predObsDist M S p κ a y = 0 := by
            by_contra hne
            have hpos : 0 < predObsDist M S p κ a y :=
              lt_of_le_of_ne (predObsDist_nonneg M hp.nonneg_on κ a y) (Ne.symm hne)
            exact hS' ((shrunkSupport_nonempty_iff_pos_obsProb hp
              (fun ω _ ↦ M.obsKernel_nonneg ω κ a y)).mpr hpos)
          simp [hPy0]
    · simp only [extTrueOptPolicy]
      set Q : Act → ℝ := fun a ↦
        ∑ y : Y, predObsDist M S p κ a y *
          extTrueOptVal M admTermAct hTerm rTerm m (M.stepInterface κ a y)
            (shrunkSupport S (fun ω ↦ M.obsKernel ω κ a y))
            (bayesUpdate S p (fun ω ↦ M.obsKernel ω κ a y))
      set aStar := Classical.choose (Finset.exists_mem_eq_sup' (M.admAct_nonempty κ) Q)
      have haStar_eq : Q aStar = extTrueOptVal M admTermAct hTerm rTerm (m + 1) κ S p :=
        (Classical.choose_spec (Finset.exists_mem_eq_sup' (M.admAct_nonempty κ) Q)).2.symm
      rw [extExpectedPolicyVal_step M rTerm hp κ aStar _, ← haStar_eq]
      apply Finset.sum_congr rfl
      intro y _
      set Ly := fun ω ↦ M.obsKernel ω κ aStar y
      by_cases hS' : (shrunkSupport S Ly).Nonempty
      · have hp' := bayesUpdate_isSupportedProb hp hS'
        rw [(ih hp').2]
      · have hPy0 : predObsDist M S p κ aStar y = 0 := by
          by_contra hne
          have hpos : 0 < predObsDist M S p κ aStar y :=
            lt_of_le_of_ne (predObsDist_nonneg M hp.nonneg_on κ aStar y) (Ne.symm hne)
          exact hS' ((shrunkSupport_nonempty_iff_pos_obsProb hp
            (fun ω _ ↦ M.obsKernel_nonneg ω κ aStar y)).mpr hpos)
        simp [hPy0]

/-- Boundedness `[0, 1]` of `extApproxOptVal` for any sub-probability vector `pHat` on `S`. -/
theorem extApproxOptVal_bounds {Ω K Act TermAct Y : Type*} [DecidableEq Ω] [Fintype Y]
    (M : ExactInterfacePOMDP Ω K Act Y)
    (admTermAct : K → Finset TermAct) (hTerm : ∀ κ, (admTermAct κ).Nonempty)
    {rTerm : Ω → K → TermAct → ℝ}
    (hr0 : ∀ ω κ aTerm, 0 ≤ rTerm ω κ aTerm) (hr1 : ∀ ω κ aTerm, rTerm ω κ aTerm ≤ 1)
    (η : ℝ) (rem : ℕ) (κ : K) (S : Finset Ω) {pHat : Ω → ℝ}
    (hp_nn : ∀ ω ∈ S, 0 ≤ pHat ω) (hp_sum : ∑ ω ∈ S, pHat ω ≤ 1) :
    0 ≤ extApproxOptVal M admTermAct hTerm rTerm η rem κ S pHat ∧
      extApproxOptVal M admTermAct hTerm rTerm η rem κ S pHat ≤ 1 := by
  induction rem generalizing κ S pHat with
  | zero =>
    simp only [extApproxOptVal]
    constructor
    · rcases hTerm κ with ⟨a₀, ha₀⟩
      refine le_trans ?_ (Finset.le_sup' (f := fun aTerm ↦ ∑ ω ∈ S, pHat ω * rTerm ω κ aTerm) ha₀)
      exact Finset.sum_nonneg (fun ω hω ↦ mul_nonneg (hp_nn ω hω) (hr0 ω κ a₀))
    · refine Finset.sup'_le (hTerm κ) _ fun aTerm _ ↦ ?_
      calc ∑ ω ∈ S, pHat ω * rTerm ω κ aTerm
          ≤ ∑ ω ∈ S, pHat ω * 1 :=
            Finset.sum_le_sum (fun ω hω ↦ mul_le_mul_of_nonneg_left (hr1 ω κ aTerm) (hp_nn ω hω))
        _ ≤ 1 := by simpa using hp_sum
  | succ m ih =>
    have hchild : ∀ a y,
        0 ≤ extApproxOptVal M admTermAct hTerm rTerm η m (M.stepInterface κ a y)
              (shrunkSupport S (fun ω ↦ M.obsKernel ω κ a y))
              (logQuantize (shrunkSupport S (fun ω ↦ M.obsKernel ω κ a y)) η
                (bayesUpdate S pHat (fun ω ↦ M.obsKernel ω κ a y))) ∧
          extApproxOptVal M admTermAct hTerm rTerm η m (M.stepInterface κ a y)
              (shrunkSupport S (fun ω ↦ M.obsKernel ω κ a y))
              (logQuantize (shrunkSupport S (fun ω ↦ M.obsKernel ω κ a y)) η
                (bayesUpdate S pHat (fun ω ↦ M.obsKernel ω κ a y))) ≤ 1 := by
      intro a y
      by_cases hS' : (shrunkSupport S (fun ω ↦ M.obsKernel ω κ a y)).Nonempty
      · have hq := logQuantize_isSupportedProb _ hS' η
          (bayesUpdate S pHat (fun ω ↦ M.obsKernel ω κ a y))
        exact ih _ _ hq.nonneg_on (le_of_eq hq.sum_eq_one)
      · rw [Finset.not_nonempty_iff_eq_empty] at hS'
        rw [hS']
        exact ih _ ∅ (fun _ h ↦ absurd h (Finset.notMem_empty _)) (by simp)
    simp only [extApproxOptVal]
    constructor
    · rcases M.admAct_nonempty κ with ⟨a₀, ha₀⟩
      refine le_trans ?_ (Finset.le_sup' (f := fun a ↦
        ∑ y : Y, predObsDist M S pHat κ a y *
          extApproxOptVal M admTermAct hTerm rTerm η m (M.stepInterface κ a y)
            (shrunkSupport S (fun ω ↦ M.obsKernel ω κ a y))
            (logQuantize (shrunkSupport S (fun ω ↦ M.obsKernel ω κ a y)) η
              (bayesUpdate S pHat (fun ω ↦ M.obsKernel ω κ a y)))) ha₀)
      exact Finset.sum_nonneg (fun y _ ↦ mul_nonneg (predObsDist_nonneg M hp_nn κ a₀ y)
        (hchild a₀ y).1)
    · refine Finset.sup'_le (M.admAct_nonempty κ) _ fun a _ ↦ ?_
      calc ∑ y : Y, predObsDist M S pHat κ a y *
            extApproxOptVal M admTermAct hTerm rTerm η m (M.stepInterface κ a y)
              (shrunkSupport S (fun ω ↦ M.obsKernel ω κ a y))
              (logQuantize (shrunkSupport S (fun ω ↦ M.obsKernel ω κ a y)) η
                (bayesUpdate S pHat (fun ω ↦ M.obsKernel ω κ a y)))
          ≤ ∑ y : Y, predObsDist M S pHat κ a y * 1 :=
            Finset.sum_le_sum (fun y _ ↦ mul_le_mul_of_nonneg_left (hchild a y).2
              (predObsDist_nonneg M hp_nn κ a y))
        _ ≤ 1 := by
            simp only [mul_one, predObsDist_sum_eq]
            exact hp_sum

/--Boundedness `[0, 1]` of `extExpectedPolicyVal` for any policy `π` when `rTerm ∈ [0, 1]`. -/
theorem extExpectedPolicyVal_bounds {Ω K Act TermAct Y : Type*} [Fintype Y]
    (M : ExactInterfacePOMDP Ω K Act Y)
    {rTerm : Ω → K → TermAct → ℝ}
    (hr0 : ∀ ω κ aTerm, 0 ≤ rTerm ω κ aTerm) (hr1 : ∀ ω κ aTerm, rTerm ω κ aTerm ≤ 1)
    {S : Finset Ω} {p : Ω → ℝ} (hp : IsSupportedProb S p)
    {rem : ℕ} (κ : K) (π : ExtHistPolicy Act TermAct Y rem) :
    0 ≤ extExpectedPolicyVal M rTerm S p κ π ∧ extExpectedPolicyVal M rTerm S p κ π ≤ 1 := by
  have hworld : ∀ {r : ℕ} (κ' : K) (π' : ExtHistPolicy Act TermAct Y r) (ω : Ω),
      0 ≤ extWorldPolicyVal M rTerm ω κ' π' ∧ extWorldPolicyVal M rTerm ω κ' π' ≤ 1 := by
    intro r κ' π' ω
    induction π' generalizing κ' with
    | terminal aTerm => exact ⟨hr0 ω κ' aTerm, hr1 ω κ' aTerm⟩
    | step a cont ih =>
      constructor
      · exact Finset.sum_nonneg (fun y _ ↦ mul_nonneg (M.obsKernel_nonneg ω κ' a y)
          (ih y (M.stepInterface κ' a y)).1)
      · calc ∑ y : Y, M.obsKernel ω κ' a y *
              extWorldPolicyVal M rTerm ω (M.stepInterface κ' a y) (cont y)
            ≤ ∑ y : Y, M.obsKernel ω κ' a y * 1 :=
              Finset.sum_le_sum (fun y _ ↦ mul_le_mul_of_nonneg_left
                (ih y (M.stepInterface κ' a y)).2 (M.obsKernel_nonneg ω κ' a y))
          _ = 1 := by simp [M.obsKernel_sum_one]
  constructor
  · exact Finset.sum_nonneg (fun ω hω ↦ mul_nonneg (hp.nonneg_on ω hω) (hworld κ π ω).1)
  · calc ∑ ω ∈ S, p ω * extWorldPolicyVal M rTerm ω κ π
        ≤ ∑ ω ∈ S, p ω * 1 :=
          Finset.sum_le_sum (fun ω hω ↦ mul_le_mul_of_nonneg_left (hworld κ π ω).2
            (hp.nonneg_on ω hω))
      _ = 1 := by simp [hp.sum_eq_one]

/-- Shared backward Bellman induction lemma parameterized by terminal error schedule `αTerm : ℕ → ℝ`
(`αTerm _ = 0` for base `κ_H`-only utility, `αTerm tEnd = δ_{tEnd}` for posterior-driven terminal
decisions; Vol. III §C.3(2)). -/
theorem backward_bellman_approx_bounds {Ω K Act TermAct Y : Type*} [DecidableEq Ω] [Fintype Y]
    (M : ExactInterfacePOMDP Ω K Act Y)
    (admTermAct : K → Finset TermAct) (hTerm : ∀ κ, (admTermAct κ).Nonempty)
    {rTerm : Ω → K → TermAct → ℝ}
    (hr0 : ∀ ω κ aTerm, 0 ≤ rTerm ω κ aTerm) (hr1 : ∀ ω κ aTerm, rTerm ω κ aTerm ≤ 1)
    {η : ℝ} {αTerm : ℕ → ℝ} (hη : 0 < η)
    (hTermErr : ∀ (tEnd : ℕ) (κEnd : K) (SEnd : Finset Ω) (hSEnd : SEnd.Nonempty)
      (pEnd pHatEnd : Ω → ℝ),
      IsSupportedProb SEnd pEnd → IsSupportedProb SEnd pHatEnd →
      hilbertDist SEnd hSEnd pEnd pHatEnd ≤ ((tEnd : ℝ) + 1) * η →
      |extTrueOptVal M admTermAct hTerm rTerm 0 κEnd SEnd pEnd -
          extApproxOptVal M admTermAct hTerm rTerm η 0 κEnd SEnd pHatEnd| ≤ αTerm tEnd ∧
        |extExpectedPolicyVal M rTerm SEnd pEnd κEnd
            (extApproxInducedPolicy M admTermAct hTerm rTerm η 0 κEnd SEnd pHatEnd) -
          extApproxOptVal M admTermAct hTerm rTerm η 0 κEnd SEnd pHatEnd| ≤ αTerm tEnd) :
    ∀ (rem t : ℕ) (κ : K) (S : Finset Ω) (hS : S.Nonempty) (p pHat : Ω → ℝ),
      IsSupportedProb S p → IsSupportedProb S pHat →
      hilbertDist S hS p pHat ≤ ((t : ℝ) + 1) * η →
      |extTrueOptVal M admTermAct hTerm rTerm rem κ S p -
          extApproxOptVal M admTermAct hTerm rTerm η rem κ S pHat| ≤
        (∑ s ∈ Finset.range rem, stepTanhBudget η (t + s)) + αTerm (t + rem) ∧
      |extExpectedPolicyVal M rTerm S p κ
          (extApproxInducedPolicy M admTermAct hTerm rTerm η rem κ S pHat) -
          extApproxOptVal M admTermAct hTerm rTerm η rem κ S pHat| ≤
        (∑ s ∈ Finset.range rem, stepTanhBudget η (t + s)) + αTerm (t + rem) := by
  intro rem
  induction rem with
  | zero =>
    intro t κ S hS p pHat hp hpHat hdh
    simpa using hTermErr t κ S hS p pHat hp hpHat hdh
  | succ m ih =>
    intro t κ S hS p pHat hp hpHat hdh
    have htv_step : tvDist S p pHat ≤ stepTanhBudget η t := by
      calc tvDist S p pHat
          ≤ Real.tanh (hilbertDist S hS p pHat / 4) :=
            tvDist_le_tanh_hilbertDist_div_four S hS hp hpHat
        _ ≤ stepTanhBudget η t := tanh_monotone (by linarith)
    set αNext := (∑ s ∈ Finset.range m, stepTanhBudget η (t + 1 + s)) + αTerm (t + 1 + m)
    have hsum_shift : stepTanhBudget η t + αNext =
        (∑ s ∈ Finset.range (m + 1), stepTanhBudget η (t + s)) + αTerm (t + (m + 1)) := by
      dsimp only [αNext]
      rw [Finset.sum_range_succ']
      have hcongr : ∑ k ∈ Finset.range m, stepTanhBudget η (t + 1 + k) =
          ∑ k ∈ Finset.range m, stepTanhBudget η (t + (k + 1)) := by
        apply Finset.sum_congr rfl
        intro k _
        have : t + 1 + k = t + (k + 1) := by omega
        rw [this]
      have hend : t + 1 + m = t + (m + 1) := by omega
      rw [hcongr, hend, add_zero t]
      ring
    -- Step Q-value error bound for every admissible action `a ∈ M.admAct κ`.
    have hact_err : ∀ a : Act,
        let fHat : Y → ℝ := fun y ↦
          let Ly := fun ω ↦ M.obsKernel ω κ a y
          let S' := shrunkSupport S Ly
          extApproxOptVal M admTermAct hTerm rTerm η m (M.stepInterface κ a y)
            S' (logQuantize S' η (bayesUpdate S pHat Ly))
        |(∑ y : Y, predObsDist M S p κ a y *
            extTrueOptVal M admTermAct hTerm rTerm m (M.stepInterface κ a y)
              (shrunkSupport S (fun ω ↦ M.obsKernel ω κ a y))
              (bayesUpdate S p (fun ω ↦ M.obsKernel ω κ a y))) -
          (∑ y : Y, predObsDist M S pHat κ a y * fHat y)| ≤
          stepTanhBudget η t + αNext ∧
        |(∑ y : Y, predObsDist M S p κ a y *
            extExpectedPolicyVal M rTerm
              (shrunkSupport S (fun ω ↦ M.obsKernel ω κ a y))
              (bayesUpdate S p (fun ω ↦ M.obsKernel ω κ a y))
              (M.stepInterface κ a y)
              (let Ly := fun ω ↦ M.obsKernel ω κ a y
               let S' := shrunkSupport S Ly
               extApproxInducedPolicy M admTermAct hTerm rTerm η m (M.stepInterface κ a y)
                 S' (logQuantize S' η (bayesUpdate S pHat Ly)))) -
          (∑ y : Y, predObsDist M S pHat κ a y * fHat y)| ≤
          stepTanhBudget η t + αNext := by
      intro a
      set fHat : Y → ℝ := fun y ↦
        let Ly := fun ω ↦ M.obsKernel ω κ a y
        let S' := shrunkSupport S Ly
        extApproxOptVal M admTermAct hTerm rTerm η m (M.stepInterface κ a y)
          S' (logQuantize S' η (bayesUpdate S pHat Ly))
      have hfHat_bounds : ∀ y : Y, 0 ≤ fHat y ∧ fHat y ≤ 1 := by
        intro y
        by_cases hS' : (shrunkSupport S (fun ω ↦ M.obsKernel ω κ a y)).Nonempty
        · have hq := logQuantize_isSupportedProb _ hS' η
            (bayesUpdate S pHat (fun ω ↦ M.obsKernel ω κ a y))
          exact extApproxOptVal_bounds M admTermAct hTerm hr0 hr1 η m _ _ hq.nonneg_on
            (le_of_eq hq.sum_eq_one)
        · rw [Finset.not_nonempty_iff_eq_empty] at hS'
          dsimp only [fHat]
          rw [hS']
          exact extApproxOptVal_bounds M admTermAct hTerm hr0 hr1 η m _ ∅
            (fun _ h ↦ absurd h (Finset.notMem_empty _)) (by simp)
      have hker_diff : |(∑ y : Y, predObsDist M S p κ a y * fHat y) -
          ∑ y : Y, predObsDist M S pHat κ a y * fHat y| ≤ stepTanhBudget η t := by
        calc |(∑ y : Y, predObsDist M S p κ a y * fHat y) -
              ∑ y : Y, predObsDist M S pHat κ a y * fHat y|
            ≤ tvDist Finset.univ (predObsDist M S p κ a) (predObsDist M S pHat κ a) := by
              apply abs_expectation_sub_le_tvDist Finset.univ
              · rw [predObsDist_sum_eq, predObsDist_sum_eq, hp.sum_eq_one, hpHat.sum_eq_one]
              · exact fun y _ ↦ (hfHat_bounds y).1
              · exact fun y _ ↦ (hfHat_bounds y).2
          _ ≤ tvDist S p pHat := predObsDist_tvDist_le M S p pHat κ a
          _ ≤ stepTanhBudget η t := htv_step
      have hchild_ih : ∀ y : Y,
          let Ly := fun ω ↦ M.obsKernel ω κ a y
          let S' := shrunkSupport S Ly
          predObsDist M S p κ a y *
              |extTrueOptVal M admTermAct hTerm rTerm m (M.stepInterface κ a y)
                  S' (bayesUpdate S p Ly) - fHat y| ≤
            predObsDist M S p κ a y * αNext ∧
          predObsDist M S p κ a y *
              |extExpectedPolicyVal M rTerm S' (bayesUpdate S p Ly) (M.stepInterface κ a y)
                  (extApproxInducedPolicy M admTermAct hTerm rTerm η m (M.stepInterface κ a y)
                    S' (logQuantize S' η (bayesUpdate S pHat Ly))) - fHat y| ≤
            predObsDist M S p κ a y * αNext := by
        intro y
        set Ly := fun ω ↦ M.obsKernel ω κ a y
        set S' := shrunkSupport S Ly
        by_cases hS' : S'.Nonempty
        · have hp' := bayesUpdate_isSupportedProb hp hS'
          have hqRaw := bayesUpdate_isSupportedProb hpHat hS'
          have hq' := logQuantize_isSupportedProb S' hS' η (bayesUpdate S pHat Ly)
          have hdh_next : hilbertDist S' hS' (bayesUpdate S p Ly)
              (logQuantize S' η (bayesUpdate S pHat Ly)) ≤ (((t + 1 : ℕ) : ℝ) + 1) * η := by
            have h1 := hilbertDist_bayesUpdate_le S hS hp.pos_on hpHat.pos_on hS'
            have h2 := hilbertDist_logQuantize_le S' hS' hη hqRaw.pos_on
            have h3 := hilbertDist_triangle S' hS' hp'.pos_on hqRaw.pos_on hq'.pos_on
            push_cast
            linarith
          rcases ih (t + 1) (M.stepInterface κ a y) S' hS' _ _ hp' hq' hdh_next with ⟨hi1, hi2⟩
          exact ⟨mul_le_mul_of_nonneg_left hi1 (predObsDist_nonneg M hp.nonneg_on κ a y),
            mul_le_mul_of_nonneg_left hi2 (predObsDist_nonneg M hp.nonneg_on κ a y)⟩
        · have hPy0 : predObsDist M S p κ a y = 0 := by
            by_contra hne
            have hpos : 0 < predObsDist M S p κ a y :=
              lt_of_le_of_ne (predObsDist_nonneg M hp.nonneg_on κ a y) (Ne.symm hne)
            exact hS' ((shrunkSupport_nonempty_iff_pos_obsProb hp
              (fun ω _ ↦ M.obsKernel_nonneg ω κ a y)).mpr hpos)
          simp [hPy0]
      have hP_sum_one : ∑ y : Y, predObsDist M S p κ a y = 1 := by
        rw [predObsDist_sum_eq, hp.sum_eq_one]
      have htri_sum : ∀ g : Y → ℝ,
          (∀ y : Y, predObsDist M S p κ a y * |g y - fHat y| ≤ predObsDist M S p κ a y * αNext) →
          |(∑ y : Y, predObsDist M S p κ a y * g y) -
              ∑ y : Y, predObsDist M S pHat κ a y * fHat y| ≤
            stepTanhBudget η t + αNext := by
        intro g hg
        have h1 : |(∑ y : Y, predObsDist M S p κ a y * g y) -
            ∑ y : Y, predObsDist M S p κ a y * fHat y| ≤ αNext := by
          calc |(∑ y : Y, predObsDist M S p κ a y * g y) -
                ∑ y : Y, predObsDist M S p κ a y * fHat y|
              = |∑ y : Y, predObsDist M S p κ a y * (g y - fHat y)| := by
                rw [← Finset.sum_sub_distrib]
                congr 1; apply Finset.sum_congr rfl; intro y _; ring
            _ ≤ ∑ y : Y, |predObsDist M S p κ a y * (g y - fHat y)| :=
                Finset.abs_sum_le_sum_abs _ _
            _ = ∑ y : Y, predObsDist M S p κ a y * |g y - fHat y| := by
                apply Finset.sum_congr rfl
                intro y _
                rw [abs_mul, abs_of_nonneg (predObsDist_nonneg M hp.nonneg_on κ a y)]
            _ ≤ ∑ y : Y, predObsDist M S p κ a y * αNext := Finset.sum_le_sum (fun y _ ↦ hg y)
            _ = αNext := by rw [← Finset.sum_mul, hP_sum_one, one_mul]
        calc |(∑ y : Y, predObsDist M S p κ a y * g y) -
              ∑ y : Y, predObsDist M S pHat κ a y * fHat y|
            = |((∑ y : Y, predObsDist M S p κ a y * g y) -
                  ∑ y : Y, predObsDist M S p κ a y * fHat y) +
                ((∑ y : Y, predObsDist M S p κ a y * fHat y) -
                  ∑ y : Y, predObsDist M S pHat κ a y * fHat y)| := by ring_nf
          _ ≤ |(∑ y : Y, predObsDist M S p κ a y * g y) -
                ∑ y : Y, predObsDist M S p κ a y * fHat y| +
              |(∑ y : Y, predObsDist M S p κ a y * fHat y) -
                ∑ y : Y, predObsDist M S pHat κ a y * fHat y| := abs_add_le _ _
          _ ≤ stepTanhBudget η t + αNext := by linarith
      exact ⟨htri_sum _ (fun y ↦ (hchild_ih y).1), htri_sum _ (fun y ↦ (hchild_ih y).2)⟩
    rw [← hsum_shift]
    constructor
    · exact abs_sup'_sub_sup'_le (M.admAct κ) (M.admAct_nonempty κ) (fun a _ ↦ (hact_err a).1)
    · simp only [extApproxInducedPolicy]
      set QHat : Act → ℝ := fun a ↦
        ∑ y : Y, predObsDist M S pHat κ a y *
          let Ly := fun ω ↦ M.obsKernel ω κ a y
          let S' := shrunkSupport S Ly
          extApproxOptVal M admTermAct hTerm rTerm η m (M.stepInterface κ a y)
            S' (logQuantize S' η (bayesUpdate S pHat Ly))
      set aHat := Classical.choose (Finset.exists_mem_eq_sup' (M.admAct_nonempty κ) QHat)
      have haHat_eq : extApproxOptVal M admTermAct hTerm rTerm η (m + 1) κ S pHat = QHat aHat :=
        (Classical.choose_spec (Finset.exists_mem_eq_sup' (M.admAct_nonempty κ) QHat)).2
      rw [extExpectedPolicyVal_step M rTerm hp κ aHat _, haHat_eq]
      exact (hact_err aHat).2

/-! ### Model A: Base Interface-Terminal Model (`r(κ_H) ∈ [0, 1]`, `α_H = 0`, Eq. 4.1c) -/

/-- Base model history policy (`TermAct = Unit`, terminal utility `r(κ_H)` depends only on `κ_H`). -/
abbrev BaseHistPolicy (Act Y : Type*) (rem : ℕ) := ExtHistPolicy Act Unit Y rem

/-- Base model full-history optimal expected terminal utility `V*` over horizon `H`. -/
noncomputable def baseTrueOptVal {Ω K Act Y : Type*} [Fintype Y]
    (M : ExactInterfacePOMDP Ω K Act Y) (rBase : K → ℝ)
    (H : ℕ) (κ₀ : K) (S₀ : Finset Ω) (p₀ : Ω → ℝ) : ℝ :=
  extTrueOptVal M (fun _ ↦ {()}) (fun _ ↦ Finset.singleton_nonempty ())
    (fun _ κ _ ↦ rBase κ) H κ₀ S₀ p₀

/-- Base model quantized-belief DP execution policy `π̂` starting from `p̂_0 = Q_η(p_0)`. -/
noncomputable def baseApproxPolicy {Ω K Act Y : Type*} [DecidableEq Ω] [Fintype Y]
    (M : ExactInterfacePOMDP Ω K Act Y) (rBase : K → ℝ) (η : ℝ)
    (H : ℕ) (κ₀ : K) (S₀ : Finset Ω) (p₀ : Ω → ℝ) : BaseHistPolicy Act Y H :=
  extApproxInducedPolicy M (fun _ ↦ {()}) (fun _ ↦ Finset.singleton_nonempty ())
    (fun _ κ _ ↦ rBase κ) η H κ₀ S₀ (logQuantize S₀ η p₀)

/-- Base model true expected terminal utility `V^π` of a history policy `π`. -/
noncomputable def baseExpectedPolicyVal {Ω K Act Y : Type*} [Fintype Y]
    (M : ExactInterfacePOMDP Ω K Act Y) (rBase : K → ℝ)
    (S₀ : Finset Ω) (p₀ : Ω → ℝ) {H : ℕ} (κ₀ : K) (π : BaseHistPolicy Act Y H) : ℝ :=
  extExpectedPolicyVal M (fun _ κ _ ↦ rBase κ) S₀ p₀ κ₀ π

/-- **Theorem 2B(2) Base Interface-Terminal DP Performance & Zero-Slack Safety (Vol. I Eq. 4.1c)**:
For terminal utility `rBase : K → [0, 1]` governed solely by exact terminal interface `κ_H`:
1. `π̂ = baseApproxPolicy` satisfies pathwise hard-budget and certificate admissibility along EVERY
   trajectory;
2. `V* = baseTrueOptVal` dominates every pathwise-admissible history policy and is attained;
3. `0 ≤ V* - V^{π̂} ≤ min 1 (2 * ∑_{t=0}^{H-1} tanh(((t + 1) * η) / 4)) ≤ min 1 (η * H * (H + 1) / 4)`. -/
theorem thm2b_part2_base_dp_regret {Ω K Act Y : Type*} [DecidableEq Ω] [Fintype Y]
    (M : ExactInterfacePOMDP Ω K Act Y) {rBase : K → ℝ}
    (hr0 : ∀ κ, 0 ≤ rBase κ) (hr1 : ∀ κ, rBase κ ≤ 1)
    {S₀ : Finset Ω} {p₀ : Ω → ℝ} (hp₀ : IsSupportedProb S₀ p₀)
    {η : ℝ} (hη : 0 < η) (H : ℕ) (κ₀ : K) :
    let admTerm : K → Finset Unit := fun _ ↦ {()}
    let πHat := baseApproxPolicy M rBase η H κ₀ S₀ p₀
    let VStar := baseTrueOptVal M rBase H κ₀ S₀ p₀
    let VPiHat := baseExpectedPolicyVal M rBase S₀ p₀ κ₀ πHat
    πHat.AllPathsAdmissible M admTerm κ₀ ∧
      (∀ π : BaseHistPolicy Act Y H, π.AllPathsAdmissible M admTerm κ₀ →
        baseExpectedPolicyVal M rBase S₀ p₀ κ₀ π ≤ VStar) ∧
      0 ≤ VStar - VPiHat ∧
      VStar - VPiHat ≤
        min 1 (2 * ∑ t ∈ Finset.range H, Real.tanh ((((t : ℝ) + 1) * η) / 4)) ∧
      min 1 (2 * ∑ t ∈ Finset.range H, Real.tanh ((((t : ℝ) + 1) * η) / 4)) ≤
        min 1 (η * (H : ℝ) * ((H : ℝ) + 1) / 4) := by
  let admTerm : K → Finset Unit := fun _ ↦ {()}
  let hTerm : ∀ κ : K, (admTerm κ).Nonempty := fun _ ↦ Finset.singleton_nonempty ()
  let rTerm : Ω → K → Unit → ℝ := fun _ κ _ ↦ rBase κ
  have hS₀ : S₀.Nonempty := hp₀.nonempty
  have hpHat₀ : IsSupportedProb S₀ (logQuantize S₀ η p₀) :=
    logQuantize_isSupportedProb S₀ hS₀ η p₀
  have hdh₀ : hilbertDist S₀ hS₀ p₀ (logQuantize S₀ η p₀) ≤ (((0 : ℕ) : ℝ) + 1) * η := by
    push_cast
    linarith [hilbertDist_logQuantize_le S₀ hS₀ hη hp₀.pos_on]
  have hadm_piHat : (baseApproxPolicy M rBase η H κ₀ S₀ p₀).AllPathsAdmissible M admTerm κ₀ :=
    extApproxInducedPolicy_allPathsAdmissible M admTerm hTerm rTerm η H κ₀ S₀ _
  have hopt := extTrueOptVal_optimal M admTerm hTerm rTerm (rem := H) (κ := κ₀) hp₀
  have hterm_zero : ∀ (tEnd : ℕ) (κEnd : K) (SEnd : Finset Ω) (hSEnd : SEnd.Nonempty)
      (pEnd pHatEnd : Ω → ℝ),
      IsSupportedProb SEnd pEnd → IsSupportedProb SEnd pHatEnd →
      hilbertDist SEnd hSEnd pEnd pHatEnd ≤ ((tEnd : ℝ) + 1) * η →
      |extTrueOptVal M admTerm hTerm rTerm 0 κEnd SEnd pEnd -
          extApproxOptVal M admTerm hTerm rTerm η 0 κEnd SEnd pHatEnd| ≤ (fun _ : ℕ ↦ (0 : ℝ)) tEnd ∧
        |extExpectedPolicyVal M rTerm SEnd pEnd κEnd
            (extApproxInducedPolicy M admTerm hTerm rTerm η 0 κEnd SEnd pHatEnd) -
          extApproxOptVal M admTerm hTerm rTerm η 0 κEnd SEnd pHatEnd| ≤ (fun _ : ℕ ↦ (0 : ℝ)) tEnd := by
    intro _ κEnd SEnd _ pEnd pHatEnd hpE hpHatE _
    have hv1 : extTrueOptVal M admTerm hTerm rTerm 0 κEnd SEnd pEnd = rBase κEnd := by
      simp [extTrueOptVal, admTerm, rTerm, ← Finset.sum_mul, hpE.sum_eq_one]
    have hv2 : extApproxOptVal M admTerm hTerm rTerm η 0 κEnd SEnd pHatEnd = rBase κEnd := by
      simp [extApproxOptVal, admTerm, rTerm, ← Finset.sum_mul, hpHatE.sum_eq_one]
    have hv3 : extExpectedPolicyVal M rTerm SEnd pEnd κEnd
        (extApproxInducedPolicy M admTerm hTerm rTerm η 0 κEnd SEnd pHatEnd) = rBase κEnd := by
      simp [extExpectedPolicyVal, extApproxInducedPolicy, extWorldPolicyVal, rTerm,
        ← Finset.sum_mul, hpE.sum_eq_one]
    rw [hv1, hv2, hv3, sub_self, abs_zero]
    exact ⟨le_rfl, le_rfl⟩
  rcases backward_bellman_approx_bounds M admTerm hTerm
      (fun _ κ _ ↦ hr0 κ) (fun _ κ _ ↦ hr1 κ) (αTerm := fun _ ↦ 0) hη hterm_zero
      H 0 κ₀ S₀ hS₀ p₀ (logQuantize S₀ η p₀) hp₀ hpHat₀ hdh₀ with ⟨herr_star, herr_pi⟩
  simp only [Nat.zero_add, add_zero] at herr_star herr_pi
  have hv_le_star : baseExpectedPolicyVal M rBase S₀ p₀ κ₀
      (baseApproxPolicy M rBase η H κ₀ S₀ p₀) ≤ baseTrueOptVal M rBase H κ₀ S₀ p₀ :=
    hopt.1 _ hadm_piHat
  have hstar_bounds : 0 ≤ baseTrueOptVal M rBase H κ₀ S₀ p₀ ∧
      baseTrueOptVal M rBase H κ₀ S₀ p₀ ≤ 1 := by
    unfold baseTrueOptVal
    rw [← hopt.2]
    exact extExpectedPolicyVal_bounds M (fun _ κ _ ↦ hr0 κ) (fun _ κ _ ↦ hr1 κ) hp₀ κ₀ _
  have hpi_bounds : 0 ≤ baseExpectedPolicyVal M rBase S₀ p₀ κ₀
      (baseApproxPolicy M rBase η H κ₀ S₀ p₀) ∧
      baseExpectedPolicyVal M rBase S₀ p₀ κ₀
        (baseApproxPolicy M rBase η H κ₀ S₀ p₀) ≤ 1 :=
    extExpectedPolicyVal_bounds M (fun _ κ _ ↦ hr0 κ) (fun _ κ _ ↦ hr1 κ) hp₀ κ₀ _
  have hdiff_2sum : baseTrueOptVal M rBase H κ₀ S₀ p₀ -
      baseExpectedPolicyVal M rBase S₀ p₀ κ₀ (baseApproxPolicy M rBase η H κ₀ S₀ p₀) ≤
      2 * ∑ t ∈ Finset.range H, stepTanhBudget η t := by
    unfold baseTrueOptVal baseExpectedPolicyVal baseApproxPolicy
    have h1 := (abs_le.mp herr_star).2
    have h2 := (abs_le.mp herr_pi).1
    linarith
  have hquad := two_mul_sum_stepTanhBudget_le (le_of_lt hη) H
  refine ⟨hadm_piHat, hopt.1, by linarith, ?_, ?_⟩
  · exact le_min (by linarith) hdiff_2sum
  · exact min_le_min_left 1 hquad

/-- **Grid-Size Tuning Corollary (`η = 4 ε / (H (H + 1))` ⟹ `V* - V^{π̂} ≤ ε`, Vol. I §3.1)**:
For `H ≥ 1` and any `ε > 0`, choosing `η = 4 * ε / (H * (H + 1))` guarantees `0 < η` and
`0 ≤ V* - V^{π̂} ≤ ε`. -/
theorem thm2b_part2_base_epsilon_tuning {Ω K Act Y : Type*} [DecidableEq Ω] [Fintype Y]
    (M : ExactInterfacePOMDP Ω K Act Y) {rBase : K → ℝ}
    (hr0 : ∀ κ, 0 ≤ rBase κ) (hr1 : ∀ κ, rBase κ ≤ 1)
    {S₀ : Finset Ω} {p₀ : Ω → ℝ} (hp₀ : IsSupportedProb S₀ p₀)
    {H : ℕ} (hH : 0 < H) {ε : ℝ} (hε : 0 < ε) (κ₀ : K) :
    let η := 4 * ε / ((H : ℝ) * ((H : ℝ) + 1))
    let VStar := baseTrueOptVal M rBase H κ₀ S₀ p₀
    let VPiHat := baseExpectedPolicyVal M rBase S₀ p₀ κ₀ (baseApproxPolicy M rBase η H κ₀ S₀ p₀)
    0 < η ∧ 0 ≤ VStar - VPiHat ∧ VStar - VPiHat ≤ ε := by
  have hH_pos : (0 : ℝ) < (H : ℝ) := Nat.cast_pos.mpr hH
  have hden_pos : (0 : ℝ) < (H : ℝ) * ((H : ℝ) + 1) := by positivity
  let η : ℝ := 4 * ε / ((H : ℝ) * ((H : ℝ) + 1))
  have hη : 0 < η := div_pos (by linarith) hden_pos
  rcases thm2b_part2_base_dp_regret M hr0 hr1 hp₀ hη H κ₀ with
    ⟨_, _, hnn, hle_min, hmin_quad⟩
  refine ⟨hη, hnn, ?_⟩
  have hle_quad : baseTrueOptVal M rBase H κ₀ S₀ p₀ -
      baseExpectedPolicyVal M rBase S₀ p₀ κ₀ (baseApproxPolicy M rBase η H κ₀ S₀ p₀) ≤
      η * (H : ℝ) * ((H : ℝ) + 1) / 4 :=
    le_trans (le_trans hle_min hmin_quad) (min_le_right _ _)
  have hcancel : η * (H : ℝ) * ((H : ℝ) + 1) / 4 = ε := by
    dsimp only [η]
    field_simp [ne_of_gt hden_pos]
  linarith

/-! ### Model B: Extended Posterior-Driven Terminal Decision Model (`α_H = δ_H`) -/

/-- **Theorem 2B(2) Extended Posterior-Driven Terminal Decision Model (Vol. I §3.1, Vol. III §C.3)**:
When at terminal stage `t = H` the controller also selects `a_H ∈ admTermAct κ_H` based on
posterior `p̂_H` with hidden-world-dependent utility `rTerm(ω, κ_H, a_H) ∈ [0, 1]`, the terminal
induction base shifts from `α_H = 0` to `α_H = δ_H`, yielding:
`0 ≤ V_ext* - V_ext^{π̂} ≤ min 1 (2 * ∑_{t=0}^{H} tanh(((t + 1) * η) / 4)) ≤ min 1 (η * (H + 1) * (H + 2) / 4)`
while preserving pathwise hard-budget and terminal action admissibility with zero slack. -/
theorem thm2b_part2_extended_dp_regret {Ω K Act TermAct Y : Type*} [DecidableEq Ω] [Fintype Y]
    (M : ExactInterfacePOMDP Ω K Act Y)
    (admTermAct : K → Finset TermAct) (hTerm : ∀ κ, (admTermAct κ).Nonempty)
    {rTerm : Ω → K → TermAct → ℝ}
    (hr0 : ∀ ω κ aTerm, 0 ≤ rTerm ω κ aTerm) (hr1 : ∀ ω κ aTerm, rTerm ω κ aTerm ≤ 1)
    {S₀ : Finset Ω} {p₀ : Ω → ℝ} (hp₀ : IsSupportedProb S₀ p₀)
    {η : ℝ} (hη : 0 < η) (H : ℕ) (κ₀ : K) :
    let πHat := extApproxInducedPolicy M admTermAct hTerm rTerm η H κ₀ S₀ (logQuantize S₀ η p₀)
    let VStar := extTrueOptVal M admTermAct hTerm rTerm H κ₀ S₀ p₀
    let VPiHat := extExpectedPolicyVal M rTerm S₀ p₀ κ₀ πHat
    πHat.AllPathsAdmissible M admTermAct κ₀ ∧
      (∀ π : ExtHistPolicy Act TermAct Y H, π.AllPathsAdmissible M admTermAct κ₀ →
        extExpectedPolicyVal M rTerm S₀ p₀ κ₀ π ≤ VStar) ∧
      0 ≤ VStar - VPiHat ∧
      VStar - VPiHat ≤
        min 1 (2 * ∑ t ∈ Finset.range (H + 1), Real.tanh ((((t : ℝ) + 1) * η) / 4)) ∧
      min 1 (2 * ∑ t ∈ Finset.range (H + 1), Real.tanh ((((t : ℝ) + 1) * η) / 4)) ≤
        min 1 (η * ((H : ℝ) + 1) * ((H : ℝ) + 2) / 4) := by
  have hS₀ : S₀.Nonempty := hp₀.nonempty
  have hpHat₀ : IsSupportedProb S₀ (logQuantize S₀ η p₀) :=
    logQuantize_isSupportedProb S₀ hS₀ η p₀
  have hdh₀ : hilbertDist S₀ hS₀ p₀ (logQuantize S₀ η p₀) ≤ (((0 : ℕ) : ℝ) + 1) * η := by
    push_cast
    linarith [hilbertDist_logQuantize_le S₀ hS₀ hη hp₀.pos_on]
  set πHat := extApproxInducedPolicy M admTermAct hTerm rTerm η H κ₀ S₀ (logQuantize S₀ η p₀)
  have hadm_piHat : πHat.AllPathsAdmissible M admTermAct κ₀ :=
    extApproxInducedPolicy_allPathsAdmissible M admTermAct hTerm rTerm η H κ₀ S₀ _
  have hopt := extTrueOptVal_optimal M admTermAct hTerm rTerm (rem := H) (κ := κ₀) hp₀
  have hterm_delta : ∀ (tEnd : ℕ) (κEnd : K) (SEnd : Finset Ω) (hSEnd : SEnd.Nonempty)
      (pEnd pHatEnd : Ω → ℝ),
      IsSupportedProb SEnd pEnd → IsSupportedProb SEnd pHatEnd →
      hilbertDist SEnd hSEnd pEnd pHatEnd ≤ ((tEnd : ℝ) + 1) * η →
      |extTrueOptVal M admTermAct hTerm rTerm 0 κEnd SEnd pEnd -
          extApproxOptVal M admTermAct hTerm rTerm η 0 κEnd SEnd pHatEnd| ≤
        stepTanhBudget η tEnd ∧
        |extExpectedPolicyVal M rTerm SEnd pEnd κEnd
            (extApproxInducedPolicy M admTermAct hTerm rTerm η 0 κEnd SEnd pHatEnd) -
          extApproxOptVal M admTermAct hTerm rTerm η 0 κEnd SEnd pHatEnd| ≤
        stepTanhBudget η tEnd := by
    intro tEnd κEnd SEnd hSEnd pEnd pHatEnd hpE hpHatE hdhE
    have htvE : tvDist SEnd pEnd pHatEnd ≤ stepTanhBudget η tEnd := by
      calc tvDist SEnd pEnd pHatEnd
          ≤ Real.tanh (hilbertDist SEnd hSEnd pEnd pHatEnd / 4) :=
            tvDist_le_tanh_hilbertDist_div_four SEnd hSEnd hpE hpHatE
        _ ≤ stepTanhBudget η tEnd := tanh_monotone (by linarith)
    have hactE : ∀ aTerm : TermAct,
        |(∑ ω ∈ SEnd, pEnd ω * rTerm ω κEnd aTerm) -
            ∑ ω ∈ SEnd, pHatEnd ω * rTerm ω κEnd aTerm| ≤
          stepTanhBudget η tEnd := by
      intro aTerm
      exact le_trans (abs_expectation_sub_le_tvDist SEnd
        (hpE.sum_eq_one.trans hpHatE.sum_eq_one.symm)
        (fun ω _ ↦ hr0 ω κEnd aTerm) (fun ω _ ↦ hr1 ω κEnd aTerm)) htvE
    refine ⟨abs_sup'_sub_sup'_le (admTermAct κEnd) (hTerm κEnd) (fun a _ ↦ hactE a), ?_⟩
    simp only [extApproxInducedPolicy, extExpectedPolicyVal, extWorldPolicyVal]
    set aHat := Classical.choose (Finset.exists_mem_eq_sup' (hTerm κEnd)
      (fun aTerm ↦ ∑ ω ∈ SEnd, pHatEnd ω * rTerm ω κEnd aTerm))
    have haHat_eq : extApproxOptVal M admTermAct hTerm rTerm η 0 κEnd SEnd pHatEnd =
        ∑ ω ∈ SEnd, pHatEnd ω * rTerm ω κEnd aHat :=
      (Classical.choose_spec (Finset.exists_mem_eq_sup' (hTerm κEnd)
        (fun aTerm ↦ ∑ ω ∈ SEnd, pHatEnd ω * rTerm ω κEnd aTerm))).2
    rw [haHat_eq]
    exact hactE aHat
  rcases backward_bellman_approx_bounds M admTermAct hTerm hr0 hr1
      (αTerm := stepTanhBudget η) hη hterm_delta
      H 0 κ₀ S₀ hS₀ p₀ (logQuantize S₀ η p₀) hp₀ hpHat₀ hdh₀ with ⟨herr_star, herr_pi⟩
  have hsum_eq : (∑ s ∈ Finset.range H, stepTanhBudget η (0 + s)) + stepTanhBudget η (0 + H) =
      ∑ t ∈ Finset.range (H + 1), stepTanhBudget η t := by
    rw [← Finset.sum_range_succ]
    apply Finset.sum_congr rfl
    intro s _
    rw [Nat.zero_add]
  rw [hsum_eq] at herr_star herr_pi
  have hv_le_star : extExpectedPolicyVal M rTerm S₀ p₀ κ₀ πHat ≤
      extTrueOptVal M admTermAct hTerm rTerm H κ₀ S₀ p₀ :=
    hopt.1 πHat hadm_piHat
  have hstar_bounds : 0 ≤ extTrueOptVal M admTermAct hTerm rTerm H κ₀ S₀ p₀ ∧
      extTrueOptVal M admTermAct hTerm rTerm H κ₀ S₀ p₀ ≤ 1 := by
    rw [← hopt.2]
    exact extExpectedPolicyVal_bounds M hr0 hr1 hp₀ κ₀ _
  have hpi_bounds : 0 ≤ extExpectedPolicyVal M rTerm S₀ p₀ κ₀ πHat ∧
      extExpectedPolicyVal M rTerm S₀ p₀ κ₀ πHat ≤ 1 :=
    extExpectedPolicyVal_bounds M hr0 hr1 hp₀ κ₀ πHat
  have hdiff_2sum : extTrueOptVal M admTermAct hTerm rTerm H κ₀ S₀ p₀ -
      extExpectedPolicyVal M rTerm S₀ p₀ κ₀ πHat ≤
      2 * ∑ t ∈ Finset.range (H + 1), stepTanhBudget η t := by
    have h1 := (abs_le.mp herr_star).2
    have h2 := (abs_le.mp herr_pi).1
    linarith
  have hquad := two_mul_sum_stepTanhBudget_le (le_of_lt hη) (H + 1)
  have hquad' : 2 * ∑ t ∈ Finset.range (H + 1), stepTanhBudget η t ≤
      η * ((H : ℝ) + 1) * ((H : ℝ) + 2) / 4 := by
    have heq : η * ((H + 1 : ℕ) : ℝ) * (((H + 1 : ℕ) : ℝ) + 1) / 4 =
        η * ((H : ℝ) + 1) * ((H : ℝ) + 2) / 4 := by
      push_cast; ring
    linarith
  refine ⟨hadm_piHat, hopt.1, by linarith, ?_, ?_⟩
  · exact le_min (by linarith) hdiff_2sum
  · exact min_le_min_left 1 hquad'

end ApproximateDPAndHardSafety

/-! ## Section 4: Theorem 2B(3) & Counterexample C45 — Free-Clock State Lower Bound -/

section ClockedTwoWorldLowerBound

/-- Number of `true` (`a`) observations in a length-`H` binary history `h : Fin H → Bool`. -/
def countTrue {H : ℕ} (h : Fin H → Bool) : ℕ :=
  (Finset.univ.filter (fun t : Fin H ↦ h t = true)).card

/-- Number of `false` (`b`) observations in a length-`H` binary history `h : Fin H → Bool`. -/
def countFalse {H : ℕ} (h : Fin H → Bool) : ℕ :=
  (Finset.univ.filter (fun t : Fin H ↦ h t = false)).card

theorem countTrue_add_countFalse {H : ℕ} (h : Fin H → Bool) :
    countTrue h + countFalse h = H := by
  unfold countTrue countFalse
  have heq : (Finset.univ.filter (fun t : Fin H ↦ h t = false)) =
      Finset.univ.filter (fun t : Fin H ↦ ¬ (h t = true)) := by
    ext t; simp
  rw [heq, Finset.card_filter_add_card_filter_not, Finset.card_univ, Fintype.card_fin]

/-- Conditional likelihood `Pr(h | W = 1) = p^{#a(h)} (1 - p)^{#b(h)}` in the two-world symmetric
binary observation model (`Pr(a | W = 1) = Pr(b | W = 0) = p`). -/
def likTrue {H : ℕ} (p : ℝ) (h : Fin H → Bool) : ℝ :=
  p ^ countTrue h * (1 - p) ^ countFalse h

/-- Conditional likelihood `Pr(h | W = 0) = (1 - p)^{#a(h)} p^{#b(h)}`. -/
def likFalse {H : ℕ} (p : ℝ) (h : Fin H → Bool) : ℝ :=
  (1 - p) ^ countTrue h * p ^ countFalse h

/-- Marginal observation probability `Pr(h) = (1 / 2) Pr(h | W = 0) + (1 / 2) Pr(h | W = 1)`
under uniform prior on `W ∈ {0, 1}`. -/
noncomputable def histProb {H : ℕ} (p : ℝ) (h : Fin H → Bool) : ℝ :=
  (1 / 2 : ℝ) * likFalse p h + (1 / 2 : ℝ) * likTrue p h

theorem histProb_pos {H : ℕ} {p : ℝ} (hp0 : 0 < p) (hp1 : p < 1) (h : Fin H → Bool) :
    0 < histProb p h := by
  unfold histProb likFalse likTrue
  have h1mp : 0 < 1 - p := by linarith
  positivity

/-- Exact posterior `Pr(W = 1 | h) = Pr(h | W = 1) / (Pr(h | W = 0) + Pr(h | W = 1))`. -/
noncomputable def postTrue {H : ℕ} (p : ℝ) (h : Fin H → Bool) : ℝ :=
  likTrue p h / (likFalse p h + likTrue p h)

/-- Conditional Bayes optimal 0-1 world-guessing accuracy `max(Pr(W = 1 | h), 1 - Pr(W = 1 | h))`. -/
noncomputable def condBayesOptAcc {H : ℕ} (p : ℝ) (h : Fin H → Bool) : ℝ :=
  max (postTrue p h) (1 - postTrue p h)

/-- Conditional expected 0-1 accuracy of a randomized guess `γ = Pr(guess W = 1) ∈ [0, 1]`. -/
noncomputable def condBayesGuessAcc {H : ℕ} (p : ℝ) (h : Fin H → Bool) (γ : ℝ) : ℝ :=
  γ * postTrue p h + (1 - γ) * (1 - postTrue p h)

/-- Conditional Bayes regret of randomized guess `γ` on history `h` relative to the exact posterior
Bayes-optimal decision (Vol. I §3.1 Theorem 2B(3), Vol. III §C.3(3)). -/
noncomputable def condBayesRegret {H : ℕ} (p : ℝ) (h : Fin H → Bool) (γ : ℝ) : ℝ :=
  condBayesOptAcc p h - condBayesGuessAcc p h γ

/-- Deterministic online summary automaton on horizon `H` that freely reads the exact external
clock `t` at every transition `step t : State t → Bool → State (t + 1)` and outputs a randomized
terminal guess `guess : State H → [0, 1]` (Vol. I §3.1 Theorem 2B(3), Counterexample C45). -/
structure ClockedBinaryAutomaton.{u} (H : ℕ) where
  State : ℕ → Type u
  fintypeState : ∀ t : ℕ, Fintype (State t)
  init : State 0
  step : ∀ t : ℕ, State t → Bool → State (t + 1)
  guess : State H → ℝ
  guess_nonneg : ∀ q : State H, 0 ≤ guess q
  guess_le_one : ∀ q : State H, guess q ≤ 1

attribute [instance] ClockedBinaryAutomaton.fintypeState

/-- Clocked state reached at step `t` when driven by an infinite observation stream `stream : ℕ → Bool`. -/
def runClockedStream {State : ℕ → Type*} (init : State 0)
    (step : ∀ t : ℕ, State t → Bool → State (t + 1)) (stream : ℕ → Bool) :
    ∀ t : ℕ, State t
  | 0 => init
  | t + 1 => step t (runClockedStream init step stream t) (stream t)

/-- Extending a finite length-`H` history `h : Fin H → Bool` to `ℕ → Bool`. -/
def extendFinHist {H : ℕ} (h : Fin H → Bool) (t : ℕ) : Bool :=
  if ht : t < H then h ⟨t, ht⟩ else false

/-- Terminal state `q_H ∈ A.State H` reached by `A` on finite history `h : Fin H → Bool`. -/
def ClockedBinaryAutomaton.eval {H : ℕ} (A : ClockedBinaryAutomaton H) (h : Fin H → Bool) :
    A.State H :=
  runClockedStream A.init A.step (extendFinHist h) H

/-- Prefix congruence: two streams agreeing on `[0, t)` reach the same state at clock `t`. -/
theorem runClockedStream_congr_prefix {State : ℕ → Type*} (init : State 0)
    (step : ∀ t : ℕ, State t → Bool → State (t + 1)) {s₁ s₂ : ℕ → Bool} {t : ℕ}
    (heq : ∀ k < t, s₁ k = s₂ k) :
    runClockedStream init step s₁ t = runClockedStream init step s₂ t := by
  induction t with
  | zero => rfl
  | succ m ih =>
    simp only [runClockedStream]
    rw [ih (fun k hk ↦ heq k (Nat.lt_succ_of_lt hk)), heq m (Nat.lt_succ_self m)]

/-- Suffix merge congruence: if two streams collide in `State m` at clock `m` and observe identical
symbols on `[m, t)`, deterministic clocked transitions keep them merged in `State t`. -/
theorem runClockedStream_merge_suffix {State : ℕ → Type*} (init : State 0)
    (step : ∀ t : ℕ, State t → Bool → State (t + 1)) {s₁ s₂ : ℕ → Bool} {m t : ℕ}
    (hm_le : m ≤ t)
    (hmerge : runClockedStream init step s₁ m = runClockedStream init step s₂ m)
    (hsuff : ∀ k, m ≤ k → k < t → s₁ k = s₂ k) :
    runClockedStream init step s₁ t = runClockedStream init step s₂ t := by
  induction t with
  | zero =>
    have hm0 : m = 0 := Nat.eq_zero_of_le_zero hm_le
    subst hm0
    exact hmerge
  | succ n ih =>
    rcases Nat.of_le_succ hm_le with hle | heq
    · simp only [runClockedStream]
      rw [ih hle (fun k hmk hkn ↦ hsuff k hmk (Nat.lt_succ_of_lt hkn)),
        hsuff n hle (Nat.lt_succ_self n)]
    · subst heq
      exact hmerge

/-- C45 prefix-and-balancing-suffix observation family on odd horizon `2m + 1`:
- during prefix `t < m`: emits `a` (`true`) for `t < idx` and `b` (`false`) for `idx ≤ t < m`
  (`a^{idx} b^{m - idx}`);
- during suffix `m ≤ t < 2m + 1`: emits `a^{m - j} b^{j + 1}` independently of `idx`. -/
def c45Hist (m j idx : ℕ) (t : Fin (2 * m + 1)) : Bool :=
  decide (t.val < idx ∨ (m ≤ t.val ∧ t.val < m + (m - j)))

theorem countTrue_c45Hist {m j idx : ℕ} (hj : j ≤ m) (hidx : idx ≤ m) :
    countTrue (c45Hist m j idx) = idx + (m - j) := by
  unfold countTrue c45Hist
  have hbij : (Finset.univ : Finset (Fin (idx + (m - j)))).card =
      (Finset.univ.filter (fun t : Fin (2 * m + 1) ↦
        decide (t.val < idx ∨ (m ≤ t.val ∧ t.val < m + (m - j))) = true)).card := by
    refine Finset.card_bij
      (fun (u : Fin (idx + (m - j))) _ ↦
        if u.val < idx then
          ⟨u.val, by omega⟩
        else
          ⟨m + (u.val - idx), by omega⟩)
      ?_ ?_ ?_
    · intro u _
      simp only [Finset.mem_filter, Finset.mem_univ, true_and, decide_eq_true_eq]
      by_cases hu : u.val < idx
      · simp [hu]
      · simp only [hu, ↓reduceIte]; right; omega
    · intro u₁ _ u₂ _ heq
      have hval := congrArg Fin.val heq
      apply Fin.ext
      by_cases h1 : u₁.val < idx <;> by_cases h2 : u₂.val < idx <;>
        simp only [h1, h2, ↓reduceIte] at hval <;> omega
    · intro t ht
      simp only [Finset.mem_filter, Finset.mem_univ, true_and, decide_eq_true_eq] at ht
      by_cases hlt : t.val < idx
      · refine ⟨⟨t.val, by omega⟩, Finset.mem_univ _, ?_⟩
        apply Fin.ext
        simp [hlt]
      · have hge : m ≤ t.val ∧ t.val < m + (m - j) := by
          rcases ht with h1 | h2
          · exact absurd h1 hlt
          · exact h2
        refine ⟨⟨idx + (t.val - m), by omega⟩, Finset.mem_univ _, ?_⟩
        apply Fin.ext
        have hnot : ¬ (idx + (t.val - m) < idx) := by omega
        simp only [hnot, ↓reduceIte]
        omega
  rw [← hbij, Finset.card_univ, Fintype.card_fin]

/-- Posterior and conditional regret on the `Δ = -1` balanced history (`#a = m`, `#b = m + 1`):
`Pr(W = 1 | h₁) = 1 - p < 1 / 2` and `condBayesRegret p h₁ γ = (2p - 1) * γ`. -/
theorem condBayesRegret_of_neg_one_discrepancy {m : ℕ} {p γ : ℝ}
    (hp_half : 1 / 2 < p) (hp1 : p < 1) {h : Fin (2 * m + 1) → Bool}
    (hna : countTrue h = m) :
    postTrue p h = 1 - p ∧ condBayesRegret p h γ = (2 * p - 1) * γ := by
  have hp0 : 0 < p := by linarith
  have h1mp : 0 < 1 - p := by linarith
  have hnb : countFalse h = m + 1 := by
    have hsum := countTrue_add_countFalse h
    omega
  have hpost : postTrue p h = 1 - p := by
    unfold postTrue likTrue likFalse
    rw [hna, hnb]
    set C := p ^ m * (1 - p) ^ m
    have hC_pos : 0 < C := by positivity
    have ht : p ^ m * (1 - p) ^ (m + 1) = (1 - p) * C := by
      dsimp only [C]; rw [pow_succ]; ring
    have hf : (1 - p) ^ m * p ^ (m + 1) = p * C := by
      dsimp only [C]; rw [pow_succ]; ring
    rw [ht, hf]
    have hden : p * C + (1 - p) * C = C := by ring
    rw [hden, mul_div_cancel_right₀ _ (ne_of_gt hC_pos)]
  refine ⟨hpost, ?_⟩
  unfold condBayesRegret condBayesOptAcc condBayesGuessAcc
  rw [hpost]
  have hmax : max (1 - p) (1 - (1 - p)) = p := by
    have hsub : 1 - (1 - p) = p := by ring
    rw [hsub]
    exact max_eq_right (by linarith)
  rw [hmax]
  ring

/-- Posterior and conditional regret on a positive odd discrepancy history
(`#a = m + d`, `#b = m + 1 - d`, `1 ≤ d ≤ m`, so `Δ = #a - #b = 2d - 1 ≥ 1`):
`Pr(W = 1 | h₂) ≥ p > 1 / 2` and `condBayesRegret p h₂ γ ≥ (2p - 1) * (1 - γ)` for `γ ≤ 1`. -/
theorem condBayesRegret_of_pos_odd_discrepancy {m d : ℕ} (hd1 : 1 ≤ d) (hdm : d ≤ m)
    {p γ : ℝ} (hp_half : 1 / 2 < p) (hp1 : p < 1) (hγ1 : γ ≤ 1)
    {h : Fin (2 * m + 1) → Bool} (hna : countTrue h = m + d) :
    p ≤ postTrue p h ∧ (2 * p - 1) * (1 - γ) ≤ condBayesRegret p h γ := by
  have hp0 : 0 < p := by linarith
  have h1mp : 0 < 1 - p := by linarith
  have hnb : countFalse h = m + 1 - d := by
    have hsum := countTrue_add_countFalse h
    omega
  have hexp_split : m + d = (m + 1 - d) + (2 * (d - 1) + 1) := by omega
  have hpost_ge : p ≤ postTrue p h := by
    unfold postTrue likTrue likFalse
    rw [hna, hnb, hexp_split]
    set nb := m + 1 - d
    set k := 2 * (d - 1)
    set C := p ^ nb * (1 - p) ^ nb
    have hC_pos : 0 < C := by positivity
    have ht : p ^ (nb + (k + 1)) * (1 - p) ^ nb = p ^ (k + 1) * C := by
      dsimp only [C]; rw [pow_add]; ring
    have hf : (1 - p) ^ (nb + (k + 1)) * p ^ nb = (1 - p) ^ (k + 1) * C := by
      dsimp only [C]; rw [pow_add]; ring
    rw [ht, hf]
    have hden_pos : 0 < (1 - p) ^ (k + 1) * C + p ^ (k + 1) * C := by positivity
    rw [le_div_iff₀ hden_pos]
    have hpow_le : (1 - p) ^ k ≤ p ^ k :=
      pow_le_pow_left₀ (le_of_lt h1mp) (by linarith) k
    have hcore : p * (1 - p) ^ (k + 1) ≤ (1 - p) * p ^ (k + 1) := by
      rw [pow_succ, pow_succ]
      have h1 : p * ((1 - p) ^ k * (1 - p)) = (p * (1 - p)) * (1 - p) ^ k := by ring
      have h2 : (1 - p) * (p ^ k * p) = (p * (1 - p)) * p ^ k := by ring
      rw [h1, h2]
      exact mul_le_mul_of_nonneg_left hpow_le (by positivity)
    have hlin : p * ((1 - p) ^ (k + 1) * C + p ^ (k + 1) * C) - p ^ (k + 1) * C =
        (p * (1 - p) ^ (k + 1) - (1 - p) * p ^ (k + 1)) * C := by ring
    nlinarith
  refine ⟨hpost_ge, ?_⟩
  unfold condBayesRegret condBayesOptAcc condBayesGuessAcc
  have hmax : max (postTrue p h) (1 - postTrue p h) = postTrue p h :=
    max_eq_left (by linarith)
  rw [hmax]
  have hreg_eq : postTrue p h - (γ * postTrue p h + (1 - γ) * (1 - postTrue p h)) =
      (2 * postTrue p h - 1) * (1 - γ) := by ring
  rw [hreg_eq]
  exact mul_le_mul_of_nonneg_right (by linarith) (by linarith)

/-- **Theorem 2B(3) & Counterexample C45: Two-World Free-External-Clock Finite-Horizon State Lower
Bound (Vol. I §3.1, Vol. III §C.3(3))**:
In the two-world symmetric binary observation model (`W ∈ {0, 1}` uniform prior, `p ∈ (1/2, 1)`),
for any odd horizon `H = 2m + 1 ≥ 2M + 1` and ANY deterministic clocked summary automaton `A`
with per-layer state cardinality `|A.State t| ≤ M` (even freely reading exact external clock `t`
and using randomized terminal guesses `A.guess : A.State H → [0, 1]`):
1. There exists a positive-probability length-`H` history `h` whose conditional Bayes regret is
   at least `(2p - 1) / 2`;
2. If terminal guesses are deterministic (`A.guess q ∈ {0, 1}`), there exists a positive-probability
   length-`H` history `h` whose conditional Bayes regret is at least `2p - 1`. -/
theorem thm2b_part3_c45_clocked_state_lower_bound {H m M : ℕ}
    (hH : H = 2 * m + 1) (hHM : 2 * M + 1 ≤ H)
    {p : ℝ} (hp_half : 1 / 2 < p) (hp1 : p < 1)
    (A : ClockedBinaryAutomaton H)
    (hcard : ∀ t ≤ H, Fintype.card (A.State t) ≤ M) :
    (∃ h : Fin H → Bool, 0 < histProb p h ∧
      (2 * p - 1) / 2 ≤ condBayesRegret p h (A.guess (A.eval h))) ∧
    ((∀ q : A.State H, A.guess q = 0 ∨ A.guess q = 1) →
      ∃ h : Fin H → Bool, 0 < histProb p h ∧
        2 * p - 1 ≤ condBayesRegret p h (A.guess (A.eval h))) := by
  subst hH
  have hp0 : 0 < p := by linarith
  have hm_ge_M : M ≤ m := by omega
  have hm_le_H : m ≤ 2 * m + 1 := by omega
  -- Define the `m + 1 > M` prefix streams `a^idx b^{m - idx}` reaching clock `m`.
  let prefStream : Fin (m + 1) → ℕ → Bool := fun idx t ↦ decide (t < idx.val)
  have hlt_card : Fintype.card (A.State m) < Fintype.card (Fin (m + 1)) := by
    rw [Fintype.card_fin]
    exact Nat.lt_succ_of_le (le_trans (hcard m hm_le_H) hm_ge_M)
  rcases Fintype.exists_ne_map_eq_of_card_lt
      (fun idx : Fin (m + 1) ↦ runClockedStream A.init A.step (prefStream idx) m) hlt_card
    with ⟨idx₁, idx₂, hne, hcol_raw⟩
  -- Order the colliding pair as `j < k ≤ m`.
  have hex_ordered : ∃ j k : ℕ, j < k ∧ k ≤ m ∧
      runClockedStream A.init A.step (fun t ↦ decide (t < j)) m =
        runClockedStream A.init A.step (fun t ↦ decide (t < k)) m := by
    rcases lt_or_gt_of_ne (Fin.val_ne_of_ne hne) with hlt | hgt
    · exact ⟨idx₁.val, idx₂.val, hlt, Nat.le_of_lt_succ idx₂.isLt, hcol_raw⟩
    · exact ⟨idx₂.val, idx₁.val, hgt, Nat.le_of_lt_succ idx₁.isLt, hcol_raw.symm⟩
  rcases hex_ordered with ⟨j, k, hjk, hkm, hcol⟩
  have hjm : j ≤ m := Nat.le_of_lt (lt_of_lt_of_le hjk hkm)
  -- Construct the two length-`2m + 1` histories sharing balancing suffix `a^{m - j} b^{j + 1}`.
  let h₁ : Fin (2 * m + 1) → Bool := c45Hist m j j
  let h₂ : Fin (2 * m + 1) → Bool := c45Hist m j k
  -- Both reach the exact same terminal state `A.eval h₁ = A.eval h₂` at clock `2m + 1`.
  have heval_eq : A.eval h₁ = A.eval h₂ := by
    unfold ClockedBinaryAutomaton.eval
    have hp₁ : runClockedStream A.init A.step (extendFinHist h₁) m =
        runClockedStream A.init A.step (fun t ↦ decide (t < j)) m := by
      apply runClockedStream_congr_prefix
      intro t ht
      have htH : t < 2 * m + 1 := by omega
      simp only [extendFinHist, htH, ↓reduceDIte, h₁, c45Hist]
      have hnot : ¬ (m ≤ t) := by omega
      simp [hnot]
    have hp₂ : runClockedStream A.init A.step (extendFinHist h₂) m =
        runClockedStream A.init A.step (fun t ↦ decide (t < k)) m := by
      apply runClockedStream_congr_prefix
      intro t ht
      have htH : t < 2 * m + 1 := by omega
      simp only [extendFinHist, htH, ↓reduceDIte, h₂, c45Hist]
      have hnot : ¬ (m ≤ t) := by omega
      simp [hnot]
    apply runClockedStream_merge_suffix A.init A.step hm_le_H (hp₁.trans (hcol.trans hp₂.symm))
    intro t hmt htH
    simp only [extendFinHist, htH, ↓reduceDIte, h₁, h₂, c45Hist]
    have hnj : ¬ (t < j) := by omega
    have hnk : ¬ (t < k) := by omega
    simp [hnj, hnk]
  set qEnd := A.eval h₁
  set γ := A.guess qEnd
  have hγ0 : 0 ≤ γ := A.guess_nonneg qEnd
  have hγ1 : γ ≤ 1 := A.guess_le_one qEnd
  have hna₁ : countTrue h₁ = m := by
    have hc := countTrue_c45Hist hjm hjm
    change countTrue h₁ = j + (m - j) at hc
    omega
  have hna₂ : countTrue h₂ = m + (k - j) := by
    have hc := countTrue_c45Hist hjm hkm
    change countTrue h₂ = k + (m - j) at hc
    omega
  have hreg₁ : condBayesRegret p h₁ γ = (2 * p - 1) * γ :=
    (condBayesRegret_of_neg_one_discrepancy hp_half hp1 hna₁).2
  have hreg₂ : (2 * p - 1) * (1 - γ) ≤ condBayesRegret p h₂ γ :=
    (condBayesRegret_of_pos_odd_discrepancy (by omega) (by omega) hp_half hp1 hγ1 hna₂).2
  constructor
  · by_cases hhalf : 1 / 2 ≤ γ
    · refine ⟨h₁, histProb_pos hp0 hp1 h₁, ?_⟩
      change (2 * p - 1) / 2 ≤ condBayesRegret p h₁ γ
      rw [hreg₁]
      nlinarith
    · refine ⟨h₂, histProb_pos hp0 hp1 h₂, ?_⟩
      rw [← heval_eq]
      change (2 * p - 1) / 2 ≤ condBayesRegret p h₂ γ
      nlinarith
  · intro hdet
    rcases hdet qEnd with hγ_zero | hγ_one
    · refine ⟨h₂, histProb_pos hp0 hp1 h₂, ?_⟩
      rw [← heval_eq]
      change 2 * p - 1 ≤ condBayesRegret p h₂ γ
      have h0 : γ = 0 := hγ_zero
      rw [h0] at hreg₂ ⊢
      linarith
    · refine ⟨h₁, histProb_pos hp0 hp1 h₁, ?_⟩
      change 2 * p - 1 ≤ condBayesRegret p h₁ γ
      have h1 : γ = 1 := hγ_one
      rw [hreg₁, h1, mul_one]

/-- Infinite-horizon clocked summary machine with randomized guesses at every horizon `t : ℕ`. -/
structure InfiniteClockedBinaryAutomaton.{u} where
  State : ℕ → Type u
  fintypeState : ∀ t : ℕ, Fintype (State t)
  init : State 0
  step : ∀ t : ℕ, State t → Bool → State (t + 1)
  guess : ∀ t : ℕ, State t → ℝ
  guess_nonneg : ∀ (t : ℕ) (q : State t), 0 ≤ guess t q
  guess_le_one : ∀ (t : ℕ) (q : State t), guess t q ≤ 1

attribute [instance] InfiniteClockedBinaryAutomaton.fintypeState

/-- Restrict an `InfiniteClockedBinaryAutomaton` to finite horizon `H`. -/
def InfiniteClockedBinaryAutomaton.atHorizon (A : InfiniteClockedBinaryAutomaton) (H : ℕ) :
    ClockedBinaryAutomaton H where
  State := A.State
  fintypeState := A.fintypeState
  init := A.init
  step := A.step
  guess := A.guess H
  guess_nonneg := A.guess_nonneg H
  guess_le_one := A.guess_le_one H

/-- **Theorem 2B(3) Infinite-Horizon Impossibility Corollary (Vol. I §3.1, Counterexample C45)**:
On a static unknown binary world (`p ∈ (1/2, 1)`), infinite horizon, any fixed finite per-layer
state bound `M`, and worst-history conditional Bayes regret `≤ ε` with `ε < (2p - 1) / 2` are
strictly incompatible — even when the online machine freely reads the exact external clock `t`
and uses randomized terminal decisions. -/
theorem thm2b_part3_infinite_horizon_impossibility
    {p ε : ℝ} (hp_half : 1 / 2 < p) (hp1 : p < 1) (hε : ε < (2 * p - 1) / 2)
    (M : ℕ) (A : InfiniteClockedBinaryAutomaton)
    (hcard : ∀ t : ℕ, Fintype.card (A.State t) ≤ M) :
    ¬ (∀ (H : ℕ) (h : Fin H → Bool),
        0 < histProb p h →
          condBayesRegret p h (A.guess H ((A.atHorizon H).eval h)) ≤ ε) := by
  intro hall
  let H := 2 * M + 1
  rcases (thm2b_part3_c45_clocked_state_lower_bound (m := M) rfl le_rfl hp_half hp1
      (A.atHorizon H) (fun t _ ↦ hcard t)).1 with ⟨h, hpos, hge⟩
  have hle := hall H h hpos
  change condBayesRegret p h ((A.atHorizon H).guess ((A.atHorizon H).eval h)) ≤ ε at hle
  linarith

/-! ### Constructive Clocked Binary Count Machine & Matching `Θ(H)` Upper-and-Lower Bound -/

/-- Explicit clocked binary count machine over horizon `H`:
- Layer `t` has `t + 1` states `Fin (t + 1)` tracking `#a ∈ {0, ..., t}` (maximum layer cardinality
  `H + 1` across `0 ≤ t ≤ H`);
- Terminal deterministic majority rule outputs `1` iff `H < 2 * #a` (and `0` otherwise). -/
def clockedBinaryCountMachine (H : ℕ) : ClockedBinaryAutomaton H where
  State t := Fin (t + 1)
  fintypeState _ := inferInstance
  init := ⟨0, Nat.zero_lt_one⟩
  step _ c obs := if obs then ⟨c.val + 1, by omega⟩ else ⟨c.val, by omega⟩
  guess c := if H < 2 * c.val then 1 else 0
  guess_nonneg c := by split_ifs <;> norm_num
  guess_le_one c := by split_ifs <;> norm_num

theorem clockedBinaryCountMachine_layer_card (H t : ℕ) :
    Fintype.card ((clockedBinaryCountMachine H).State t) = t + 1 :=
  Fintype.card_fin (t + 1)

theorem clockedBinaryCountMachine_max_layer_card (H : ℕ) :
    (∀ t ≤ H, Fintype.card ((clockedBinaryCountMachine H).State t) ≤ H + 1) ∧
    Fintype.card ((clockedBinaryCountMachine H).State H) = H + 1 :=
  ⟨fun t ht ↦ by rw [clockedBinaryCountMachine_layer_card]; omega,
   clockedBinaryCountMachine_layer_card H H⟩

theorem runClockedStream_countMachine_eq_range_filter (H : ℕ) (stream : ℕ → Bool) (t : ℕ) :
    (runClockedStream (clockedBinaryCountMachine H).init
      (clockedBinaryCountMachine H).step stream t).val =
    ((Finset.range t).filter (fun k ↦ stream k = true)).card := by
  induction t with
  | zero => rfl
  | succ s ih =>
    dsimp only [clockedBinaryCountMachine] at ih
    have hrange : Finset.range (s + 1) = insert s (Finset.range s) := by
      ext k
      simp only [Finset.mem_range, Finset.mem_insert]
      omega
    have hs_not : s ∉ Finset.range s := by simp
    simp only [runClockedStream, clockedBinaryCountMachine]
    cases hs : stream s
    · simp only [Bool.false_eq_true, ↓reduceIte, ih, hrange, Finset.filter_insert, hs]
    · simp only [↓reduceIte, ih, hrange, Finset.filter_insert, hs]
      rw [Finset.card_insert_of_notMem (fun hmem ↦ hs_not (Finset.mem_filter.mp hmem).1)]

/-- At horizon `H`, `clockedBinaryCountMachine H` evaluates to the exact `#a` count `countTrue h`. -/
theorem clockedBinaryCountMachine_eval_val {H : ℕ} (h : Fin H → Bool) :
    ((clockedBinaryCountMachine H).eval h).val = countTrue h := by
  unfold ClockedBinaryAutomaton.eval countTrue
  rw [runClockedStream_countMachine_eq_range_filter]
  refine Finset.card_bij
    (fun (k : ℕ) hk ↦ (⟨k, Finset.mem_range.mp (Finset.mem_filter.mp hk).1⟩ : Fin H))
    (fun k hk ↦ ?_)
    (fun k₁ _ k₂ _ heq ↦ congrArg Fin.val heq)
    (fun i hi ↦ ⟨i.val, ?_, Fin.ext rfl⟩)
  · rcases Finset.mem_filter.mp hk with ⟨hk_r, hk_t⟩
    have hlt : k < H := Finset.mem_range.mp hk_r
    simp only [extendFinHist, hlt, ↓reduceDIte] at hk_t
    exact Finset.mem_filter.mpr ⟨Finset.mem_univ _, hk_t⟩
  · have hi_t : h i = true := (Finset.mem_filter.mp hi).2
    refine Finset.mem_filter.mpr ⟨Finset.mem_range.mpr i.isLt, ?_⟩
    simp [extendFinHist, i.isLt, hi_t]

/-- **Bayes-Optimal Zero Conditional Regret of `clockedBinaryCountMachine`**:
For every `p ∈ (1/2, 1)`, every horizon `H : ℕ`, and **every** observation history `h : Fin H → Bool`,
`clockedBinaryCountMachine H` makes a deterministic terminal decision `∈ {0, 1}` achieving exact
zero conditional Bayes regret `condBayesRegret p h (guess (eval h)) = 0`! -/
theorem clockedBinaryCountMachine_zero_regret {H : ℕ} {p : ℝ}
    (hp_half : 1 / 2 < p) (hp1 : p < 1) (h : Fin H → Bool) :
    ((clockedBinaryCountMachine H).guess ((clockedBinaryCountMachine H).eval h) = 0 ∨
      (clockedBinaryCountMachine H).guess ((clockedBinaryCountMachine H).eval h) = 1) ∧
    condBayesRegret p h
      ((clockedBinaryCountMachine H).guess ((clockedBinaryCountMachine H).eval h)) = 0 := by
  have hp0 : 0 < p := by linarith
  have h1mp : 0 < 1 - p := by linarith
  have hdet :
      (clockedBinaryCountMachine H).guess ((clockedBinaryCountMachine H).eval h) = 0 ∨
      (clockedBinaryCountMachine H).guess ((clockedBinaryCountMachine H).eval h) = 1 := by
    simp only [clockedBinaryCountMachine]
    split_ifs <;> [exact Or.inr rfl; exact Or.inl rfl]
  refine ⟨hdet, ?_⟩
  have heval := clockedBinaryCountMachine_eval_val h
  set na := countTrue h
  set nb := countFalse h
  have hsum_ab : na + nb = H := countTrue_add_countFalse h
  have hden_pos : 0 < likFalse p h + likTrue p h := by
    unfold likFalse likTrue
    positivity
  have hone_sub_post : 1 - postTrue p h = likFalse p h / (likFalse p h + likTrue p h) := by
    unfold postTrue
    field_simp [ne_of_gt hden_pos]
    ring
  have hpow_strict : ∀ {k : ℕ}, 1 ≤ k → (1 - p) ^ k < p ^ k := by
    intro k hk
    have hsplit : k = (k - 1) + 1 := by omega
    rw [hsplit, pow_succ, pow_succ]
    have hbase_le : (1 - p) ^ (k - 1) ≤ p ^ (k - 1) :=
      pow_le_pow_left₀ (le_of_lt h1mp) (by linarith) (k - 1)
    have hpk_pos : 0 < p ^ (k - 1) := pow_pos hp0 (k - 1)
    calc
      (1 - p) ^ (k - 1) * (1 - p)
        ≤ p ^ (k - 1) * (1 - p) := mul_le_mul_of_nonneg_right hbase_le (le_of_lt h1mp)
      _ < p ^ (k - 1) * p := mul_lt_mul_of_pos_left (by linarith) hpk_pos
  have hguess_eq :
      (clockedBinaryCountMachine H).guess ((clockedBinaryCountMachine H).eval h) =
        if H < 2 * na then 1 else 0 := by
    change (if H < 2 * ((clockedBinaryCountMachine H).eval h).val then (1 : ℝ) else 0) = _
    rw [heval]
  rw [hguess_eq]
  rcases lt_trichotomy H (2 * na) with hgt | htie | hlt
  · simp only [hgt, ↓reduceIte]
    have hnb_lt : nb < na := by omega
    have hna_split : na = nb + (na - nb) := by omega
    have hk1 : 1 ≤ na - nb := by omega
    have hlik_lt : likFalse p h < likTrue p h := by
      unfold likFalse likTrue
      change (1 - p) ^ na * p ^ nb < p ^ na * (1 - p) ^ nb
      rw [hna_split, pow_add, pow_add]
      have hC_pos : 0 < p ^ nb * (1 - p) ^ nb := by positivity
      calc
        ((1 - p) ^ nb * (1 - p) ^ (na - nb)) * p ^ nb
          = (1 - p) ^ (na - nb) * (p ^ nb * (1 - p) ^ nb) := by ring
        _ < p ^ (na - nb) * (p ^ nb * (1 - p) ^ nb) :=
            mul_lt_mul_of_pos_right (hpow_strict hk1) hC_pos
        _ = (p ^ nb * p ^ (na - nb)) * (1 - p) ^ nb := by ring
    have hpost_gt : 1 - postTrue p h < postTrue p h := by
      rw [hone_sub_post]
      unfold postTrue
      exact div_lt_div_of_pos_right hlik_lt hden_pos
    unfold condBayesRegret condBayesOptAcc condBayesGuessAcc
    rw [max_eq_left (le_of_lt hpost_gt)]
    ring
  · have hnot : ¬ (H < 2 * na) := by omega
    simp only [hnot, ↓reduceIte]
    have hnb_eq : nb = na := by omega
    have hlik_eq : likFalse p h = likTrue p h := by
      unfold likFalse likTrue
      change (1 - p) ^ na * p ^ nb = p ^ na * (1 - p) ^ nb
      rw [hnb_eq, mul_comm]
    have hpost_eq : 1 - postTrue p h = postTrue p h := by
      rw [hone_sub_post]
      unfold postTrue
      rw [hlik_eq]
    unfold condBayesRegret condBayesOptAcc condBayesGuessAcc
    rw [max_eq_right (le_of_eq hpost_eq.symm)]
    ring
  · have hnot : ¬ (H < 2 * na) := by omega
    simp only [hnot, ↓reduceIte]
    have hna_lt : na < nb := by omega
    have hnb_split : nb = na + (nb - na) := by omega
    have hk1 : 1 ≤ nb - na := by omega
    have hlik_lt : likTrue p h < likFalse p h := by
      unfold likTrue likFalse
      change p ^ na * (1 - p) ^ nb < (1 - p) ^ na * p ^ nb
      rw [hnb_split, pow_add, pow_add]
      have hC_pos : 0 < p ^ na * (1 - p) ^ na := by positivity
      calc
        p ^ na * ((1 - p) ^ na * (1 - p) ^ (nb - na))
          = (1 - p) ^ (nb - na) * (p ^ na * (1 - p) ^ na) := by ring
        _ < p ^ (nb - na) * (p ^ na * (1 - p) ^ na) :=
            mul_lt_mul_of_pos_right (hpow_strict hk1) hC_pos
        _ = (1 - p) ^ na * (p ^ na * p ^ (nb - na)) := by ring
    have hpost_lt : postTrue p h < 1 - postTrue p h := by
      rw [hone_sub_post]
      unfold postTrue
      exact div_lt_div_of_pos_right hlik_lt hden_pos
    unfold condBayesRegret condBayesOptAcc condBayesGuessAcc
    rw [max_eq_right (le_of_lt hpost_lt)]
    ring

/-- **Theorem 2B(3) Exact Matching `Θ(H)` State Upper-and-Lower Bound (Count Machine + C45)**:
Pairs the constructive `clockedBinaryCountMachine H` (`t + 1` states at step `t ≤ H`, maximum layer
cardinality `H + 1`, deterministic majority rule achieving `0` conditional Bayes regret on **every**
history) with the C45 lower bound on odd horizons `H = 2m + 1` (any clocked machine with per-layer
state bound `M` achieving conditional regret `< (2p - 1) / 2` on all positive-probability histories
must satisfy `H + 1 ≤ 2 * M`, and `< 2p - 1` deterministically also forces `H + 1 ≤ 2 * M`). -/
theorem thm2b_part3_clocked_count_matching_bounds {H m : ℕ} (hH : H = 2 * m + 1)
    {p : ℝ} (hp_half : 1 / 2 < p) (hp1 : p < 1) :
    ((∀ t ≤ H,
        Fintype.card ((clockedBinaryCountMachine H).State t) = t + 1 ∧
        Fintype.card ((clockedBinaryCountMachine H).State t) ≤ H + 1) ∧
      Fintype.card ((clockedBinaryCountMachine H).State H) = H + 1 ∧
      (∀ h : Fin H → Bool,
        condBayesRegret p h
          ((clockedBinaryCountMachine H).guess ((clockedBinaryCountMachine H).eval h)) = 0)) ∧
    (∀ (M : ℕ) (A : ClockedBinaryAutomaton H),
      (∀ t ≤ H, Fintype.card (A.State t) ≤ M) →
      (∀ h : Fin H → Bool, 0 < histProb p h →
        condBayesRegret p h (A.guess (A.eval h)) < (2 * p - 1) / 2) →
      H + 1 ≤ 2 * M) := by
  refine ⟨⟨fun t ht ↦ ⟨clockedBinaryCountMachine_layer_card H t,
    (clockedBinaryCountMachine_max_layer_card H).1 t ht⟩,
    (clockedBinaryCountMachine_max_layer_card H).2,
    fun h ↦ (clockedBinaryCountMachine_zero_regret hp_half hp1 h).2⟩, ?_⟩
  intro M A hcard hsmall
  by_contra hlt
  have hHM : 2 * M + 1 ≤ H := by omega
  rcases (thm2b_part3_c45_clocked_state_lower_bound hH hHM hp_half hp1 A hcard).1 with
    ⟨h, hpos, hge⟩
  have hlt_reg := hsmall h hpos
  linarith

end ClockedTwoWorldLowerBound

end AlayaFormal.OnlineState
