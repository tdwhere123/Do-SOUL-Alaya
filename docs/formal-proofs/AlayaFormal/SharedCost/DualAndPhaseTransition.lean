module

public import Mathlib.Analysis.SpecialFunctions.Log.Basic
public import Mathlib.Data.Finset.Powerset
public import Mathlib.Data.Finset.Lattice.Fold
public import Mathlib.Algebra.BigOperators.Group.Finset.Basic
public import Mathlib.Order.WithBot
public import Mathlib.MeasureTheory.Integral.Bochner.Set
public import Mathlib.Tactic.Linarith
public import Mathlib.Tactic.Ring

@[expose] public section

/-!
# Directed Log-Domination Geometry, Shared-Union Duality, and Hard-Budget Envelopes

Formalizes Volume I §0.3(2), §2.1–§2.2 (Theorem 3(1), Corollaries 3a–4a, Propositions 4.1–4.2)
and Volume III §I.4 (§D.1, §D.6), §I.6:
- **§0.3(2) Directed Log-Domination vs Truncated Weak Funk vs Symmetric Hilbert**:
  `directedLogDom`, explicit proofs that it can be strictly negative and lacks independent positive
  scale invariance, truncation `weakFunkDom = max 0 (directedLogDom ...)`, exact equivalence with
  `α`-`UR`, and bilateral scale invariance of `hilbertSymDom = directedLogDom p q + directedLogDom q p`.
- **Theorem 3(1)**: Downward-closed reuse family exact duality (Eq. 4.2), canonical weight-free
  worst-case reuse set `V* = B_sh \ A_sh` and componentwise domination criterion (Eq. 4.3), and
  exact future-cost identity (`ε = 0`) characterization.
- **Corollaries 3a & 4a**: Stateful encoder safe replacement, one-way dominance, and Counterexample C31(b).
- **Propositions 4.1 & 4.2(1)–(3)**: Tight `(1 + ρ)` single-representative bound, hard-budget
  boundary loss band (Eq. 4.5c), multi-dimensional feasible-event sandwich (Eq. 4.5e), and
  three-way telescoping failure decomposition (Eq. 4.5f).
-/

namespace AlayaFormal.SharedCost

/-! ## §0.3(2): Directed Log-Domination vs Weak Funk vs Symmetric Hilbert Projective Spread -/

section DirectedLogDomination

/-- Directed log-cost domination functional `ℓ_dom(Φ_A, Φ_B) = max_{v ∈ S} log(Φ_A(v) / Φ_B(v))`
on a nonempty finite context set `S` (Vol. I §0.3(2)). -/
noncomputable def directedLogDom {ι : Type*} (S : Finset ι) (hS : S.Nonempty)
    (Φ_A Φ_B : ι → ℝ) : ℝ :=
  S.sup' hS fun v ↦ Real.log (Φ_A v / Φ_B v)

/-- Non-negative weak Funk hemi-metric truncation `d_Funk^+(Φ_A, Φ_B) = max(0, ℓ_dom(Φ_A, Φ_B))`. -/
noncomputable def weakFunkDom {ι : Type*} (S : Finset ι) (hS : S.Nonempty)
    (Φ_A Φ_B : ι → ℝ) : ℝ :=
  max 0 (directedLogDom S hS Φ_A Φ_B)

/-- Symmetrized Hilbert projective spread `D_H(p, q) = ℓ_dom(p, q) + ℓ_dom(q, p)` (Vol. I Eq. 0.6). -/
noncomputable def hilbertSymDom {ι : Type*} (S : Finset ι) (hS : S.Nonempty)
    (p q : ι → ℝ) : ℝ :=
  directedLogDom S hS p q + directedLogDom S hS q p

theorem directedLogDom_self {ι : Type*} (S : Finset ι) (hS : S.Nonempty)
    {Φ : ι → ℝ} (hpos : ∀ v ∈ S, 0 < Φ v) :
    directedLogDom S hS Φ Φ = 0 := by
  apply le_antisymm
  · refine Finset.sup'_le hS _ fun v hv ↦ ?_
    rw [div_self (ne_of_gt (hpos v hv)), Real.log_one]
  · rcases hS with ⟨v₀, hv₀⟩
    have h0 : (0 : ℝ) = Real.log (Φ v₀ / Φ v₀) := by
      rw [div_self (ne_of_gt (hpos v₀ hv₀)), Real.log_one]
    rw [h0]
    exact Finset.le_sup' (fun v ↦ Real.log (Φ v / Φ v)) hv₀

theorem directedLogDom_triangle {ι : Type*} (S : Finset ι) (hS : S.Nonempty)
    {Φ_A Φ_B Φ_C : ι → ℝ}
    (hA : ∀ v ∈ S, 0 < Φ_A v) (hB : ∀ v ∈ S, 0 < Φ_B v) (hC : ∀ v ∈ S, 0 < Φ_C v) :
    directedLogDom S hS Φ_A Φ_C ≤
      directedLogDom S hS Φ_A Φ_B + directedLogDom S hS Φ_B Φ_C := by
  refine Finset.sup'_le hS _ fun v hv ↦ ?_
  have hprod : Φ_A v / Φ_C v = (Φ_A v / Φ_B v) * (Φ_B v / Φ_C v) := by
    field_simp [ne_of_gt (hB v hv), ne_of_gt (hC v hv)]
  rw [hprod, Real.log_mul (ne_of_gt (div_pos (hA v hv) (hB v hv)))
    (ne_of_gt (div_pos (hB v hv) (hC v hv)))]
  exact add_le_add
    (Finset.le_sup' (fun u ↦ Real.log (Φ_A u / Φ_B u)) hv)
    (Finset.le_sup' (fun u ↦ Real.log (Φ_B u / Φ_C u)) hv)

/-- Homogeneous logarithmic shift under independent positive rescalings `c₁, c₂ > 0`. -/
theorem directedLogDom_scale {ι : Type*} (S : Finset ι) (hS : S.Nonempty)
    {Φ_A Φ_B : ι → ℝ} (hA : ∀ v ∈ S, 0 < Φ_A v) (hB : ∀ v ∈ S, 0 < Φ_B v)
    {c₁ c₂ : ℝ} (hc₁ : 0 < c₁) (hc₂ : 0 < c₂) :
    directedLogDom S hS (fun v ↦ c₁ * Φ_A v) (fun v ↦ c₂ * Φ_B v) =
      directedLogDom S hS Φ_A Φ_B + Real.log (c₁ / c₂) := by
  have hpoint : ∀ v ∈ S,
      Real.log ((c₁ * Φ_A v) / (c₂ * Φ_B v)) =
        Real.log (Φ_A v / Φ_B v) + Real.log (c₁ / c₂) := by
    intro v hv
    have hrew : (c₁ * Φ_A v) / (c₂ * Φ_B v) = (Φ_A v / Φ_B v) * (c₁ / c₂) := by ring
    rw [hrew, Real.log_mul (ne_of_gt (div_pos (hA v hv) (hB v hv)))
      (ne_of_gt (div_pos hc₁ hc₂))]
  apply le_antisymm
  · refine Finset.sup'_le hS _ fun v hv ↦ ?_
    rw [hpoint v hv]
    have hsup : Real.log (Φ_A v / Φ_B v) ≤ directedLogDom S hS Φ_A Φ_B :=
      Finset.le_sup' (fun u ↦ Real.log (Φ_A u / Φ_B u)) hv
    linarith
  · rcases Finset.exists_mem_eq_sup' hS (fun u ↦ Real.log (Φ_A u / Φ_B u)) with ⟨v_max, hv_max, heq⟩
    change directedLogDom S hS Φ_A Φ_B = Real.log (Φ_A v_max / Φ_B v_max) at heq
    rw [heq, ← hpoint v_max hv_max]
    exact Finset.le_sup' (fun u ↦ Real.log ((c₁ * Φ_A u) / (c₂ * Φ_B u))) hv_max

/-- Separation from true metrics (1): `directedLogDom` takes strictly negative values whenever
`Φ_A` is strictly smaller than `Φ_B`. -/
theorem directedLogDom_can_be_negative :
    let S : Finset Unit := {()}
    let hS : S.Nonempty := Finset.singleton_nonempty ()
    directedLogDom S hS (fun _ ↦ (1 : ℝ)) (fun _ ↦ (2 : ℝ)) < 0 := by
  simp only [directedLogDom, Finset.sup'_singleton]
  exact Real.log_neg (by norm_num) (by norm_num)

/-- Separation from projective metrics (2): `directedLogDom` is NOT invariant under independent
positive scaling `c₁ ≠ 1` (`c₁ > 0`). -/
theorem directedLogDom_not_scale_invariant {c₁ : ℝ} (hc₁ : 0 < c₁) (hne : c₁ ≠ 1) :
    let S : Finset Unit := {()}
    let hS : S.Nonempty := Finset.singleton_nonempty ()
    directedLogDom S hS (fun _ ↦ c₁ * (1 : ℝ)) (fun _ ↦ (1 : ℝ)) ≠
      directedLogDom S hS (fun _ ↦ (1 : ℝ)) (fun _ ↦ (1 : ℝ)) := by
  intro S hS hEq
  dsimp only [S, directedLogDom] at hEq
  rw [Finset.sup'_singleton, Finset.sup'_singleton] at hEq
  simp only [mul_one, div_one, Real.log_one] at hEq
  have hc1_eq : c₁ = 1 := by
    have := congrArg Real.exp hEq
    rwa [Real.exp_log hc₁, Real.exp_zero] at this
  exact hne hc1_eq

/-- Exact equivalence between multiplicative `α`-domination (`α ≥ 1`) and `directedLogDom ≤ log α`
(as well as `weakFunkDom ≤ log α`). -/
theorem multiplicative_dom_iff_directedLogDom {ι : Type*} (S : Finset ι) (hS : S.Nonempty)
    {Φ_A Φ_B : ι → ℝ} (hA : ∀ v ∈ S, 0 < Φ_A v) (hB : ∀ v ∈ S, 0 < Φ_B v)
    {α : ℝ} (hα : 1 ≤ α) :
    ((∀ v ∈ S, Φ_A v ≤ α * Φ_B v) ↔ directedLogDom S hS Φ_A Φ_B ≤ Real.log α) ∧
      (weakFunkDom S hS Φ_A Φ_B ≤ Real.log α ↔ directedLogDom S hS Φ_A Φ_B ≤ Real.log α) := by
  have hα_pos : 0 < α := lt_of_lt_of_le zero_lt_one hα
  have hlogα_nn : 0 ≤ Real.log α := Real.log_nonneg hα
  refine ⟨⟨?_, ?_⟩, max_le_iff.trans ⟨fun h ↦ h.2, fun h ↦ ⟨hlogα_nn, h⟩⟩⟩
  · intro hdom
    refine Finset.sup'_le hS _ fun v hv ↦ ?_
    have hdiv : Φ_A v / Φ_B v ≤ α := (div_le_iff₀ (hB v hv)).mpr (hdom v hv)
    exact Real.log_le_log (div_pos (hA v hv) (hB v hv)) hdiv
  · intro hle v hv
    have hv_log : Real.log (Φ_A v / Φ_B v) ≤ Real.log α :=
      le_trans (Finset.le_sup' (fun u ↦ Real.log (Φ_A u / Φ_B u)) hv) hle
    have hdiv : Φ_A v / Φ_B v ≤ α :=
      (Real.log_le_log_iff (div_pos (hA v hv) (hB v hv)) hα_pos).mp hv_log
    exact (div_le_iff₀ (hB v hv)).mp hdiv

/-- Symmetrizing `directedLogDom` into `hilbertSymDom` restores non-negativity, symmetry, and
exact bilateral positive scale invariance `D_H(c₁ p, c₂ q) = D_H(p, q)` (Vol. I §0.3(3)). -/
theorem hilbertSymDom_nonneg_symm_and_scale_invariant {ι : Type*} (S : Finset ι) (hS : S.Nonempty)
    {p q : ι → ℝ} (hp : ∀ v ∈ S, 0 < p v) (hq : ∀ v ∈ S, 0 < q v)
    {c₁ c₂ : ℝ} (hc₁ : 0 < c₁) (hc₂ : 0 < c₂) :
    0 ≤ hilbertSymDom S hS p q ∧
      hilbertSymDom S hS p q = hilbertSymDom S hS q p ∧
      hilbertSymDom S hS (fun v ↦ c₁ * p v) (fun v ↦ c₂ * q v) = hilbertSymDom S hS p q := by
  refine ⟨?_, add_comm _ _, ?_⟩
  · have h0 := directedLogDom_self S hS hp
    have htri := directedLogDom_triangle S hS hp hq hp
    rw [h0] at htri
    exact htri
  · simp only [hilbertSymDom]
    rw [directedLogDom_scale S hS hp hq hc₁ hc₂, directedLogDom_scale S hS hq hp hc₂ hc₁]
    have hcancel : Real.log (c₁ / c₂) + Real.log (c₂ / c₁) = 0 := by
      rw [← Real.log_mul (ne_of_gt (div_pos hc₁ hc₂)) (ne_of_gt (div_pos hc₂ hc₁))]
      have h1 : (c₁ / c₂) * (c₂ / c₁) = 1 := by field_simp [ne_of_gt hc₁, ne_of_gt hc₂]
      rw [h1, Real.log_one]
    linarith

/-- The directed triangle inequalities add to the Hilbert pseudometric triangle inequality. -/
theorem hilbertSymDom_triangle {ι : Type*} (S : Finset ι) (hS : S.Nonempty)
    {p q r : ι → ℝ} (hp : ∀ v ∈ S, 0 < p v) (hq : ∀ v ∈ S, 0 < q v)
    (hr : ∀ v ∈ S, 0 < r v) :
    hilbertSymDom S hS p r ≤ hilbertSymDom S hS p q + hilbertSymDom S hS q r := by
  have hforward := directedLogDom_triangle S hS hp hq hr
  have hbackward := directedLogDom_triangle S hS hr hq hp
  unfold hilbertSymDom
  linarith

/-- Vol. I Eq. (0.6): Bilateral directed sum `hilbertSymDom` equals the max-minus-min log-ratio
projective spread `sup'_{x ∈ S} log(p x / q x) - inf'_{x ∈ S} log(p x / q x)`. -/
theorem hilbertSymDom_eq_sup_sub_inf {ι : Type*} (S : Finset ι) (hS : S.Nonempty)
    (p q : ι → ℝ) :
    hilbertSymDom S hS p q =
      S.sup' hS (fun x ↦ Real.log (p x / q x)) -
        S.inf' hS (fun x ↦ Real.log (p x / q x)) := by
  have hlog_swap : ∀ x : ι, Real.log (q x / p x) = -Real.log (p x / q x) := by
    intro x
    rw [← inv_div, Real.log_inv]
  have hsup_neg :
      S.sup' hS (fun x ↦ Real.log (q x / p x)) =
        -S.inf' hS (fun x ↦ Real.log (p x / q x)) := by
    apply le_antisymm
    · refine Finset.sup'_le hS _ fun x hx ↦ ?_
      rw [hlog_swap x]
      exact neg_le_neg (Finset.inf'_le (fun u ↦ Real.log (p u / q u)) hx)
    · rcases Finset.exists_mem_eq_inf' hS (fun u ↦ Real.log (p u / q u)) with ⟨x₀, hx₀, heq⟩
      rw [heq, ← hlog_swap x₀]
      exact Finset.le_sup' (fun u ↦ Real.log (q u / p u)) hx₀
  unfold hilbertSymDom directedLogDom
  rw [hsup_neg, ← sub_eq_add_neg]

/-- Lower-envelope cost profile `Φ_ℳ(v) = min_{A ∈ ℳ} Φ_A(v)` over a nonempty menu `ℳ`
(Vol. I §0.3(2)). -/
noncomputable def lowerEnvelope {Cand ι : Type*} (ℳ : Finset Cand) (hℳ : ℳ.Nonempty)
    (Φ : Cand → ι → ℝ) (v : ι) : ℝ :=
  ℳ.inf' hℳ fun A ↦ Φ A v

theorem lowerEnvelope_pos {Cand ι : Type*} {ℳ : Finset Cand} (hℳ : ℳ.Nonempty)
    {S : Finset ι} {Φ : Cand → ι → ℝ}
    (hpos : ∀ A ∈ ℳ, ∀ v ∈ S, 0 < Φ A v) :
    ∀ v ∈ S, 0 < lowerEnvelope ℳ hℳ Φ v := by
  intro v hv
  rcases Finset.exists_mem_eq_inf' hℳ (fun A ↦ Φ A v) with ⟨A₀, hA₀, heq⟩
  unfold lowerEnvelope
  rw [heq]
  exact hpos A₀ hA₀ v hv

/-- Menu-level `α`-`UR` equivalence on positive cost profiles (Vol. I §0.3(2)):
`ℛ ⊆ ℱ` achieves `α`-`UR` across `S` iff `ℛ` forms a `log α` directed domination net under
`directedLogDom` (and equivalently under `weakFunkDom`). -/
theorem menu_ur_iff_directedLogDom {Cand ι : Type*}
    (S : Finset ι) (hS : S.Nonempty)
    {ℱ ℛ : Finset Cand} (hsub : ℛ ⊆ ℱ)
    {Φ : Cand → ι → ℝ} (hpos : ∀ B ∈ ℱ, ∀ v ∈ S, 0 < Φ B v)
    {α : ℝ} (hα : 1 ≤ α) :
    ((∀ B ∈ ℱ, ∃ A ∈ ℛ, ∀ v ∈ S, Φ A v ≤ α * Φ B v) ↔
      (∀ B ∈ ℱ, ∃ A ∈ ℛ, directedLogDom S hS (Φ A) (Φ B) ≤ Real.log α)) ∧
    ((∀ B ∈ ℱ, ∃ A ∈ ℛ, ∀ v ∈ S, Φ A v ≤ α * Φ B v) ↔
      (∀ B ∈ ℱ, ∃ A ∈ ℛ, weakFunkDom S hS (Φ A) (Φ B) ≤ Real.log α)) := by
  refine ⟨⟨?_, ?_⟩, ⟨?_, ?_⟩⟩
  · intro hur B hB
    rcases hur B hB with ⟨A, hA, hdom⟩
    exact ⟨A, hA,
      (multiplicative_dom_iff_directedLogDom S hS (hpos A (hsub hA)) (hpos B hB) hα).1.mp hdom⟩
  · intro hnet B hB
    rcases hnet B hB with ⟨A, hA, hle⟩
    exact ⟨A, hA,
      (multiplicative_dom_iff_directedLogDom S hS (hpos A (hsub hA)) (hpos B hB) hα).1.mpr hle⟩
  · intro hur B hB
    rcases hur B hB with ⟨A, hA, hdom⟩
    have hm := multiplicative_dom_iff_directedLogDom S hS (hpos A (hsub hA)) (hpos B hB) hα
    exact ⟨A, hA, hm.2.mpr (hm.1.mp hdom)⟩
  · intro hnet B hB
    rcases hnet B hB with ⟨A, hA, hle⟩
    have hm := multiplicative_dom_iff_directedLogDom S hS (hpos A (hsub hA)) (hpos B hB) hα
    exact ⟨A, hA, hm.1.mpr (hm.2.mp hle)⟩

/-- Menu-level `α`-`OE` equivalence on positive cost profiles (Vol. I §0.3(2)):
`ℛ ⊆ ℱ` (`ℛ.Nonempty`) achieves `α`-`OE` across `S` iff its lower envelope `lowerEnvelope ℛ`
satisfies `directedLogDom S hS (lowerEnvelope ℛ) (lowerEnvelope ℱ) ≤ log α` (and equivalently
under `weakFunkDom`). -/
theorem menu_oe_iff_lowerEnvelope_directedLogDom {Cand ι : Type*}
    (S : Finset ι) (hS : S.Nonempty)
    {ℱ ℛ : Finset Cand} (hℛ : ℛ.Nonempty) (hsub : ℛ ⊆ ℱ)
    {Φ : Cand → ι → ℝ} (hpos : ∀ B ∈ ℱ, ∀ v ∈ S, 0 < Φ B v)
    {α : ℝ} (hα : 1 ≤ α) :
    let hℱ : ℱ.Nonempty := hℛ.mono hsub
    ((∀ v ∈ S, ∃ A ∈ ℛ, ∀ B ∈ ℱ, Φ A v ≤ α * Φ B v) ↔
      (∀ v ∈ S, lowerEnvelope ℛ hℛ Φ v ≤ α * lowerEnvelope ℱ hℱ Φ v)) ∧
    ((∀ v ∈ S, ∃ A ∈ ℛ, ∀ B ∈ ℱ, Φ A v ≤ α * Φ B v) ↔
      directedLogDom S hS (lowerEnvelope ℛ hℛ Φ) (lowerEnvelope ℱ hℱ Φ) ≤ Real.log α) ∧
    ((∀ v ∈ S, ∃ A ∈ ℛ, ∀ B ∈ ℱ, Φ A v ≤ α * Φ B v) ↔
      weakFunkDom S hS (lowerEnvelope ℛ hℛ Φ) (lowerEnvelope ℱ hℱ Φ) ≤ Real.log α) := by
  intro hℱ
  have h_env :
      (∀ v ∈ S, ∃ A ∈ ℛ, ∀ B ∈ ℱ, Φ A v ≤ α * Φ B v) ↔
        (∀ v ∈ S, lowerEnvelope ℛ hℛ Φ v ≤ α * lowerEnvelope ℱ hℱ Φ v) := by
    constructor
    · intro hoe v hv
      rcases hoe v hv with ⟨A, hA, hAB⟩
      rcases Finset.exists_mem_eq_inf' hℱ (fun B ↦ Φ B v) with ⟨B₀, hB₀, hminB⟩
      unfold lowerEnvelope
      rw [hminB]
      exact le_trans (Finset.inf'_le (fun A' ↦ Φ A' v) hA) (hAB B₀ hB₀)
    · intro henv v hv
      rcases Finset.exists_mem_eq_inf' hℛ (fun A ↦ Φ A v) with ⟨A₀, hA₀, hminA⟩
      refine ⟨A₀, hA₀, fun B hB ↦ ?_⟩
      have hle := henv v hv
      unfold lowerEnvelope at hle
      rw [hminA] at hle
      exact le_trans hle (mul_le_mul_of_nonneg_left
        (Finset.inf'_le (fun B' ↦ Φ B' v) hB) (le_trans zero_le_one hα))
  have hposℛ := lowerEnvelope_pos hℛ (fun A hA ↦ hpos A (hsub hA))
  have hposℱ := lowerEnvelope_pos hℱ hpos
  have hm := multiplicative_dom_iff_directedLogDom S hS hposℛ hposℱ hα
  exact ⟨h_env, h_env.trans hm.1, h_env.trans (hm.1.trans hm.2.symm)⟩

end DirectedLogDomination

/-! ## Theorem 3(1) & Corollaries 3a–4a: Downward-Closed Shared-Union Cost Duality -/

section Theorem3Duality

/-- Additive component union cost `c(S) = ∑_{u ∈ S} w_u`. -/
def setCost {U : Type*} (w : U → ℝ) (S : Finset U) : ℝ :=
  ∑ u ∈ S, w u

theorem setCost_mono {U : Type*} {w : U → ℝ} (hw : ∀ u, 0 ≤ w u) {A B : Finset U} (hAB : A ⊆ B) :
    setCost w A ≤ setCost w B :=
  Finset.sum_le_sum_of_subset_of_nonneg hAB fun u _ _ ↦ hw u

theorem setCost_nonneg {U : Type*} {w : U → ℝ} (hw : ∀ u, 0 ≤ w u) (A : Finset U) :
    0 ≤ setCost w A :=
  Finset.sum_nonneg fun u _ ↦ hw u

theorem setCost_union_add_inter {U : Type*} [DecidableEq U] (w : U → ℝ) (A B : Finset U) :
    setCost w (A ∪ B) + setCost w (A ∩ B) = setCost w A + setCost w B :=
  Finset.sum_union_inter

theorem setCost_sdiff_add_inter {U : Type*} [DecidableEq U] (w : U → ℝ) (A B : Finset U) :
    setCost w (A \ B) + setCost w (A ∩ B) = setCost w A := by
  have hdisj : Disjoint (A \ B) (A ∩ B) := Finset.disjoint_sdiff_inter A B
  have hunion : (A \ B) ∪ (A ∩ B) = A := Finset.sdiff_union_inter A B
  unfold setCost
  rw [← Finset.sum_union hdisj, hunion]

/-- Core union-difference identity underlying Theorem 3(1) (Vol. III §D.1). -/
theorem thm3_union_diff_identity {U : Type*} [DecidableEq U] (w : U → ℝ)
    (A B J V : Finset U) (hVJ : V ⊆ J) (α : ℝ) :
    let A_sh := A ∩ J
    let B_sh := B ∩ J
    setCost w (A ∪ V) - α * setCost w (B ∪ V) =
      (setCost w A - α * setCost w B) +
        setCost w (V ∩ (B_sh \ A_sh)) -
        α * setCost w (V ∩ (A_sh \ B_sh)) -
        (α - 1) * setCost w (V \ (A_sh ∪ B_sh)) := by
  intro A_sh B_sh
  have hAV : A ∪ V = A ∪ (V \ A_sh) := by
    ext u; simp only [A_sh, Finset.mem_union, Finset.mem_sdiff, Finset.mem_inter]
    exact ⟨fun h ↦ h.elim Or.inl fun hv ↦ by
        by_cases ha : u ∈ A
        · exact Or.inl ha
        · exact Or.inr ⟨hv, fun ⟨ha', _⟩ ↦ ha ha'⟩,
      fun h ↦ h.elim Or.inl fun hv ↦ Or.inr hv.1⟩
  have hBV : B ∪ V = B ∪ (V \ B_sh) := by
    ext u; simp only [B_sh, Finset.mem_union, Finset.mem_sdiff, Finset.mem_inter]
    exact ⟨fun h ↦ h.elim Or.inl fun hv ↦ by
        by_cases hb : u ∈ B
        · exact Or.inl hb
        · exact Or.inr ⟨hv, fun ⟨hb', _⟩ ↦ hb hb'⟩,
      fun h ↦ h.elim Or.inl fun hv ↦ Or.inr hv.1⟩
  have hdA : Disjoint A (V \ A_sh) := by
    rw [Finset.disjoint_left]
    intro u ha hv
    rw [Finset.mem_sdiff] at hv
    exact hv.2 (Finset.mem_inter.mpr ⟨ha, hVJ hv.1⟩)
  have hdB : Disjoint B (V \ B_sh) := by
    rw [Finset.disjoint_left]
    intro u hb hv
    rw [Finset.mem_sdiff] at hv
    exact hv.2 (Finset.mem_inter.mpr ⟨hb, hVJ hv.1⟩)
  have hVA_split : V \ A_sh = (V ∩ (B_sh \ A_sh)) ∪ (V \ (A_sh ∪ B_sh)) := by
    ext u; simp only [Finset.mem_sdiff, Finset.mem_union, Finset.mem_inter]; tauto
  have hVB_split : V \ B_sh = (V ∩ (A_sh \ B_sh)) ∪ (V \ (A_sh ∪ B_sh)) := by
    ext u; simp only [Finset.mem_sdiff, Finset.mem_union, Finset.mem_inter]; tauto
  have hdVA : Disjoint (V ∩ (B_sh \ A_sh)) (V \ (A_sh ∪ B_sh)) := by
    rw [Finset.disjoint_left]
    intro u h1 h2; simp only [Finset.mem_inter, Finset.mem_sdiff, Finset.mem_union] at h1 h2; tauto
  have hdVB : Disjoint (V ∩ (A_sh \ B_sh)) (V \ (A_sh ∪ B_sh)) := by
    rw [Finset.disjoint_left]
    intro u h1 h2; simp only [Finset.mem_inter, Finset.mem_sdiff, Finset.mem_union] at h1 h2; tauto
  have hcA : setCost w (A ∪ V) = setCost w A + setCost w (V ∩ (B_sh \ A_sh)) + setCost w (V \ (A_sh ∪ B_sh)) := by
    unfold setCost
    rw [hAV, Finset.sum_union hdA, hVA_split, Finset.sum_union hdVA, add_assoc]
  have hcB : setCost w (B ∪ V) = setCost w B + setCost w (V ∩ (A_sh \ B_sh)) + setCost w (V \ (A_sh ∪ B_sh)) := by
    unfold setCost
    rw [hBV, Finset.sum_union hdB, hVB_split, Finset.sum_union hdVB, add_assoc]
  rw [hcA, hcB]
  ring

/-- Theorem 3(1a) (Vol. I Eq. 4.2): Exact duality for any nonempty downward-closed reuse family `𝒱 ⊆ 2^J`. -/
theorem thm3_downward_closed_duality {U : Type*} [DecidableEq U]
    {w : U → ℝ} (hw : ∀ u, 0 ≤ w u)
    (A B J : Finset U) (𝒱 : Finset (Finset U)) (h𝒱_ne : 𝒱.Nonempty)
    (h𝒱_sub : ∀ V ∈ 𝒱, V ⊆ J)
    (h𝒱_down : ∀ V ∈ 𝒱, ∀ I ⊆ V, I ∈ 𝒱)
    (hsub_ne : (𝒱.filter (· ⊆ (B ∩ J) \ (A ∩ J))).Nonempty)
    {α : ℝ} (hα : 1 ≤ α) :
    𝒱.sup' h𝒱_ne (fun V ↦ setCost w (A ∪ V) - α * setCost w (B ∪ V)) =
      setCost w A - α * setCost w B +
        (𝒱.filter (· ⊆ (B ∩ J) \ (A ∩ J))).sup' hsub_ne (setCost w) := by
  let B_minus_A := (B ∩ J) \ (A ∩ J)
  let 𝒱_sub := 𝒱.filter (· ⊆ B_minus_A)
  apply le_antisymm
  · refine Finset.sup'_le h𝒱_ne _ fun V hV ↦ ?_
    rw [thm3_union_diff_identity w A B J V (h𝒱_sub V hV) α]
    let I := V ∩ B_minus_A
    have hI_mem : I ∈ 𝒱_sub := Finset.mem_filter.mpr
      ⟨h𝒱_down V hV I Finset.inter_subset_left, Finset.inter_subset_right⟩
    have hI_le : setCost w I ≤ 𝒱_sub.sup' hsub_ne (setCost w) :=
      Finset.le_sup' (setCost w) hI_mem
    have hnn1 : 0 ≤ α * setCost w (V ∩ ((A ∩ J) \ (B ∩ J))) :=
      mul_nonneg (le_trans zero_le_one hα) (setCost_nonneg hw _)
    have hnn2 : 0 ≤ (α - 1) * setCost w (V \ ((A ∩ J) ∪ (B ∩ J))) :=
      mul_nonneg (sub_nonneg.mpr hα) (setCost_nonneg hw _)
    linarith
  · rcases Finset.exists_mem_eq_sup' hsub_ne (setCost w) with ⟨I₀, hI₀, hmax⟩
    rcases Finset.mem_filter.mp hI₀ with ⟨hI₀_mem, hI₀_sub⟩
    rw [hmax]
    have heval := thm3_union_diff_identity w A B J I₀ (h𝒱_sub I₀ hI₀_mem) α
    have h1 : I₀ ∩ B_minus_A = I₀ := Finset.inter_eq_left.mpr hI₀_sub
    have h2 : I₀ ∩ ((A ∩ J) \ (B ∩ J)) = ∅ := by
      ext u; simp only [Finset.mem_inter, Finset.mem_sdiff, Finset.notMem_empty, iff_false]
      intro ⟨hu, _, hnb⟩
      have hba := hI₀_sub hu
      rw [Finset.mem_sdiff] at hba
      exact hnb (Finset.mem_inter.mp hba.1)
    have h3 : I₀ \ ((A ∩ J) ∪ (B ∩ J)) = ∅ := by
      ext u; simp only [Finset.mem_sdiff, Finset.mem_union, Finset.notMem_empty, iff_false]
      intro ⟨hu, hnab⟩
      have hba := hI₀_sub hu
      rw [Finset.mem_sdiff] at hba
      exact hnab (Or.inr hba.1)
    change setCost w A - α * setCost w B + setCost w I₀ ≤ _
    have hzero : setCost w (∅ : Finset U) = 0 := Finset.sum_empty
    have hExact : setCost w (A ∪ I₀) - α * setCost w (B ∪ I₀) =
        setCost w A - α * setCost w B + setCost w I₀ := by
      rw [heval, h1, h2, h3, hzero]
      ring
    rw [← hExact]
    exact Finset.le_sup' (fun V ↦ setCost w (A ∪ V) - α * setCost w (B ∪ V)) hI₀_mem

/-- Rank-bounded specialization of Eq. (4.2), with an attained maximizing reuse witness.
Intersecting an arbitrary downward-closed family with the rank constraint preserves
downward closure; nonemptiness of both restricted maxima follows from the empty set. -/
theorem thm3_rank_bounded_downward_closed_duality {U : Type*} [DecidableEq U]
    {w : U → ℝ} (hw : ∀ u, 0 ≤ w u) (A B J : Finset U)
    (𝒱 : Finset (Finset U)) (hne : 𝒱.Nonempty)
    (hsub : ∀ V ∈ 𝒱, V ⊆ J)
    (hdown : ∀ V ∈ 𝒱, ∀ I ⊆ V, I ∈ 𝒱)
    (ℓ : ℕ) {α : ℝ} (hα : 1 ≤ α) :
    ∃ I ∈ 𝒱, I.card ≤ ℓ ∧ I ⊆ (B ∩ J) \ (A ∩ J) ∧
      (∀ V ∈ 𝒱, V.card ≤ ℓ →
        setCost w (A ∪ V) - α * setCost w (B ∪ V) ≤
          setCost w A - α * setCost w B + setCost w I) ∧
      setCost w (A ∪ I) - α * setCost w (B ∪ I) =
        setCost w A - α * setCost w B + setCost w I := by
  classical
  let 𝒲 := 𝒱.filter fun V ↦ V.card ≤ ℓ
  have hempty : (∅ : Finset U) ∈ 𝒱 := by
    rcases hne with ⟨V, hV⟩
    exact hdown V hV ∅ (Finset.empty_subset _)
  have h𝒲 : 𝒲.Nonempty := ⟨∅, by simp [𝒲, hempty]⟩
  have h𝒲sub : ∀ V ∈ 𝒲, V ⊆ J := fun V hV ↦ hsub V (Finset.mem_filter.mp hV).1
  have h𝒲down : ∀ V ∈ 𝒲, ∀ I ⊆ V, I ∈ 𝒲 := by
    intro V hV I hIV
    rcases Finset.mem_filter.mp hV with ⟨hV, hcard⟩
    exact Finset.mem_filter.mpr ⟨hdown V hV I hIV, (Finset.card_le_card hIV).trans hcard⟩
  have hIne : (𝒲.filter (· ⊆ (B ∩ J) \ (A ∩ J))).Nonempty :=
    ⟨∅, by simp [𝒲, hempty]⟩
  have hdual := thm3_downward_closed_duality hw A B J 𝒲 h𝒲 h𝒲sub h𝒲down hIne hα
  rcases Finset.exists_mem_eq_sup' hIne (setCost w) with ⟨I, hI, hmax⟩
  rcases Finset.mem_filter.mp hI with ⟨hI𝒲, hIsub⟩
  rcases Finset.mem_filter.mp hI𝒲 with ⟨hI𝒱, hIcard⟩
  have hIB : I ⊆ B := fun u hu ↦ (Finset.mem_inter.mp (Finset.mem_sdiff.mp (hIsub hu)).1).1
  have hAI : Disjoint A I := by
    rw [Finset.disjoint_left]
    intro u huA huI
    have hu := Finset.mem_sdiff.mp (hIsub huI)
    exact hu.2 (Finset.mem_inter.mpr ⟨huA, (Finset.mem_inter.mp hu.1).2⟩)
  refine ⟨I, hI𝒱, hIcard, hIsub, ?_, ?_⟩
  · intro V hV hcard
    have hle := Finset.le_sup'
      (fun V ↦ setCost w (A ∪ V) - α * setCost w (B ∪ V))
      (Finset.mem_filter.mpr ⟨hV, hcard⟩ : V ∈ 𝒲)
    rwa [hdual, hmax] at hle
  · rw [Finset.union_eq_left.mpr hIB]
    have hcost : setCost w (A ∪ I) = setCost w A + setCost w I := Finset.sum_union hAI
    rw [hcost]
    ring

/-- A positive two-component instance has nonzero reuse excess even at rank one. -/
theorem thm3_rank_one_positive_witness :
    let w : Fin 2 → ℝ := fun _ ↦ 1
    let A : Finset (Fin 2) := {0}
    let B : Finset (Fin 2) := {1}
    let J : Finset (Fin 2) := Finset.univ
    (∀ u, 0 < w u) ∧
      ∃ I ∈ J.powerset, I.card ≤ 1 ∧ I ⊆ (B ∩ J) \ (A ∩ J) ∧
        0 < setCost w I ∧
        ∀ V ∈ J.powerset, V.card ≤ 1 →
          setCost w (A ∪ V) - setCost w (B ∪ V) ≤ setCost w I := by
  intro w A B J
  have h := thm3_rank_bounded_downward_closed_duality
    (w := w) (by intro u; norm_num [w]) A B J J.powerset
    (by simp [J]) (fun _ hv ↦ Finset.mem_powerset.mp hv)
    (fun _ hv _ hi ↦ Finset.mem_powerset.mpr (hi.trans (Finset.mem_powerset.mp hv)))
    1 (α := 1) le_rfl
  rcases h with ⟨I, hI, hcard, hsub, hbound, _⟩
  have hpos := hbound B (by simp [J]) (by simp [B])
  norm_num [setCost, w, A, B] at hpos
  refine ⟨by intro u; norm_num [w], I, hI, hcard, hsub, ?_, ?_⟩
  · exact Finset.sum_pos (fun u _ ↦ by norm_num [w]) hpos
  · intro V hV hVcard
    have hb := hbound V hV hVcard
    simpa [setCost, w, A, B] using hb

/-- Theorem 3(1b) (Vol. I Eq. 4.3): Canonical worst-case reuse set `V* = B_sh \ A_sh` on `2^J`
and exact componentwise `(1 + ε)`-domination equivalence. -/
theorem thm3_powerset_domination_iff {U : Type*} [DecidableEq U]
    {w : U → ℝ} (hw : ∀ u, 0 ≤ w u) (A B J : Finset U) {ε : ℝ} (hε : 0 ≤ ε) :
    let A_priv := A \ J
    let B_priv := B \ J
    let A_sh := A ∩ J
    let B_sh := B ∩ J
    let V_star := B_sh \ A_sh
    (∀ V ⊆ J, setCost w (A ∪ V) - (1 + ε) * setCost w (B ∪ V) ≤
      setCost w (A ∪ V_star) - (1 + ε) * setCost w (B ∪ V_star)) ∧
    ((∀ V ⊆ J, setCost w (A ∪ V) ≤ (1 + ε) * setCost w (B ∪ V)) ↔
      setCost w A_priv + setCost w (A_sh \ B_sh) ≤
        (1 + ε) * setCost w B_priv + ε * setCost w B_sh) := by
  intro A_priv B_priv A_sh B_sh V_star
  have hV_star_sub : V_star ⊆ J := Finset.Subset.trans Finset.sdiff_subset Finset.inter_subset_right
  have hAtVstar : setCost w (A ∪ V_star) - (1 + ε) * setCost w (B ∪ V_star) =
      setCost w A_priv + setCost w (A_sh \ B_sh) -
        ((1 + ε) * setCost w B_priv + ε * setCost w B_sh) := by
    have heval := thm3_union_diff_identity w A B J V_star hV_star_sub (1 + ε)
    have h1 : V_star ∩ (B_sh \ A_sh) = V_star := Finset.inter_self _
    have h2 : V_star ∩ (A_sh \ B_sh) = ∅ := by
      ext u; simp only [V_star, Finset.mem_inter, Finset.mem_sdiff, Finset.notMem_empty, iff_false]
      tauto
    have h3 : V_star \ (A_sh ∪ B_sh) = ∅ := by
      ext u; simp only [V_star, Finset.mem_sdiff, Finset.mem_union, Finset.notMem_empty, iff_false]
      tauto
    have hA_split : setCost w A = setCost w A_priv + setCost w (A_sh \ B_sh) + setCost w (A_sh ∩ B_sh) := by
      have h0 := setCost_sdiff_add_inter w A J
      have hsh := setCost_sdiff_add_inter w A_sh B_sh
      linarith
    have hB_split : setCost w B = setCost w B_priv + setCost w B_sh := by
      have h0 := setCost_sdiff_add_inter w B J
      linarith
    have hVs_split : setCost w V_star = setCost w B_sh - setCost w (A_sh ∩ B_sh) := by
      have hsh := setCost_sdiff_add_inter w B_sh A_sh
      have hcomm : B_sh ∩ A_sh = A_sh ∩ B_sh := Finset.inter_comm _ _
      rw [hcomm] at hsh
      linarith
    have hz : setCost w (∅ : Finset U) = 0 := Finset.sum_empty
    rw [heval, h1, h2, h3, hz, hA_split, hB_split, hVs_split]
    ring
  have hmax : ∀ V ⊆ J, setCost w (A ∪ V) - (1 + ε) * setCost w (B ∪ V) ≤
      setCost w (A ∪ V_star) - (1 + ε) * setCost w (B ∪ V_star) := by
    intro V hVJ
    have heval := thm3_union_diff_identity w A B J V hVJ (1 + ε)
    dsimp only at heval
    have heval' : setCost w (A ∪ V) - (1 + ε) * setCost w (B ∪ V) =
        setCost w A - (1 + ε) * setCost w B + setCost w (V ∩ V_star) -
          (1 + ε) * setCost w (V ∩ (A_sh \ B_sh)) - ε * setCost w (V \ (A_sh ∪ B_sh)) := by
      dsimp only [A_sh, B_sh, V_star]
      linarith [heval]
    have hle_Vstar : setCost w (V ∩ V_star) ≤ setCost w V_star :=
      setCost_mono hw Finset.inter_subset_right
    have hnn1 : 0 ≤ (1 + ε) * setCost w (V ∩ (A_sh \ B_sh)) :=
      mul_nonneg (by linarith) (setCost_nonneg hw _)
    have hnn2 : 0 ≤ ε * setCost w (V \ (A_sh ∪ B_sh)) :=
      mul_nonneg hε (setCost_nonneg hw _)
    have hA_split : setCost w A_priv + setCost w A_sh = setCost w A := setCost_sdiff_add_inter w A J
    have hsh : setCost w (A_sh \ B_sh) + setCost w (A_sh ∩ B_sh) = setCost w A_sh :=
      setCost_sdiff_add_inter w A_sh B_sh
    have hB_split : setCost w B_priv + setCost w B_sh = setCost w B := setCost_sdiff_add_inter w B J
    have hVs_split : setCost w V_star + setCost w (A_sh ∩ B_sh) = setCost w B_sh := by
      have h := setCost_sdiff_add_inter w B_sh A_sh
      rwa [Finset.inter_comm B_sh A_sh] at h
    have hB_mul : (1 + ε) * setCost w B = (1 + ε) * setCost w B_priv + setCost w B_sh + ε * setCost w B_sh := by
      rw [← hB_split]
      ring
    rw [hAtVstar, heval']
    linarith
  refine ⟨hmax, ⟨?_, ?_⟩⟩
  · intro hall
    have hspec := hall V_star hV_star_sub
    linarith
  · intro hineq V hVJ
    have hm := hmax V hVJ
    linarith

/-- Theorem 3(1c): Exact future-cost identity (`ε = 0` bidirectionally for all `V ⊆ J`) holds
if and only if `A ∩ J_+ = B ∩ J_+` and `c(A \ J) = c(B \ J)`. -/
theorem thm3_exact_future_cost_eq_iff {U : Type*} [DecidableEq U]
    {w : U → ℝ} (hw : ∀ u, 0 ≤ w u) (A B J : Finset U) :
    let J_pos := J.filter fun u ↦ 0 < w u
    (∀ V ⊆ J, setCost w (A ∪ V) = setCost w (B ∪ V)) ↔
      A ∩ J_pos = B ∩ J_pos ∧ setCost w (A \ J) = setCost w (B \ J) := by
  intro J_pos
  have hsum_sh : ∀ X : Finset U, setCost w (X ∩ J) = setCost w (X ∩ J_pos) := by
    intro X
    unfold setCost
    symm
    refine Finset.sum_subset (Finset.inter_subset_inter_left (Finset.filter_subset _ J)) ?_
    intro u huJ hnot
    simp only [J_pos, Finset.mem_inter, Finset.mem_filter] at huJ hnot
    push Not at hnot
    exact le_antisymm (hnot huJ.1 huJ.2) (hw u)
  constructor
  · intro hall
    have h0 : setCost w A = setCost w B := by
      simpa using hall ∅ (Finset.empty_subset J)
    have hJpos : A ∩ J_pos = B ∩ J_pos := by
      ext u
      simp only [J_pos, Finset.mem_inter, Finset.mem_filter]
      constructor
      · rintro ⟨huA, huJ, hwu⟩
        refine ⟨?_, huJ, hwu⟩
        by_contra huB
        have h1 := hall {u} (Finset.singleton_subset_iff.mpr huJ)
        have hAu : A ∪ {u} = A := Finset.union_eq_left.mpr (Finset.singleton_subset_iff.mpr huA)
        have hdBu : Disjoint B {u} := Finset.disjoint_singleton_right.mpr huB
        have hBu : setCost w (B ∪ {u}) = setCost w B + w u := by
          unfold setCost
          rw [Finset.sum_union hdBu, Finset.sum_singleton]
        rw [hAu, hBu] at h1
        linarith
      · rintro ⟨huB, huJ, hwu⟩
        refine ⟨?_, huJ, hwu⟩
        by_contra huA
        have h1 := hall {u} (Finset.singleton_subset_iff.mpr huJ)
        have hBu : B ∪ {u} = B := Finset.union_eq_left.mpr (Finset.singleton_subset_iff.mpr huB)
        have hdAu : Disjoint A {u} := Finset.disjoint_singleton_right.mpr huA
        have hAu : setCost w (A ∪ {u}) = setCost w A + w u := by
          unfold setCost
          rw [Finset.sum_union hdAu, Finset.sum_singleton]
        rw [hAu, hBu] at h1
        linarith
    refine ⟨hJpos, ?_⟩
    have hA_split := setCost_sdiff_add_inter w A J
    have hB_split := setCost_sdiff_add_inter w B J
    rw [hsum_sh A, hJpos] at hA_split
    rw [hsum_sh B] at hB_split
    linarith
  · rintro ⟨hJpos, hpriv⟩ V hVJ
    have hA_sh_diff : setCost w ((A ∩ J) \ (B ∩ J)) = 0 := by
      unfold setCost
      refine Finset.sum_eq_zero fun u hu ↦ ?_
      simp only [Finset.mem_sdiff, Finset.mem_inter] at hu
      by_contra hne
      have hpos : 0 < w u := lt_of_le_of_ne (hw u) (Ne.symm hne)
      have hmA : u ∈ A ∩ J_pos := Finset.mem_inter.mpr ⟨hu.1.1, Finset.mem_filter.mpr ⟨hu.1.2, hpos⟩⟩
      rw [hJpos] at hmA
      simp only [J_pos, Finset.mem_inter, Finset.mem_filter] at hmA
      exact hu.2 ⟨hmA.1, hmA.2.1⟩
    have hB_sh_diff : setCost w ((B ∩ J) \ (A ∩ J)) = 0 := by
      unfold setCost
      refine Finset.sum_eq_zero fun u hu ↦ ?_
      simp only [Finset.mem_sdiff, Finset.mem_inter] at hu
      by_contra hne
      have hpos : 0 < w u := lt_of_le_of_ne (hw u) (Ne.symm hne)
      have hmB : u ∈ B ∩ J_pos := Finset.mem_inter.mpr ⟨hu.1.1, Finset.mem_filter.mpr ⟨hu.1.2, hpos⟩⟩
      rw [← hJpos] at hmB
      simp only [J_pos, Finset.mem_inter, Finset.mem_filter] at hmB
      exact hu.2 ⟨hmB.1, hmB.2.1⟩
    have hAB := (thm3_powerset_domination_iff hw A B J (le_refl 0)).2.mpr (by linarith) V hVJ
    have hBA := (thm3_powerset_domination_iff hw B A J (le_refl 0)).2.mpr (by linarith) V hVJ
    linarith

/-- Corollaries 3a & 4a: One-way stateful encoder dominance preserves hard-budget feasibility and
certificate replayability, whereas `(1 + ε)` multiplicative approximation alone can breach a hard
budget threshold without slack re-admission (Counterexample C31(b): `10.1 ≤ 1.01 * 10` yet `10.1 > 10`). -/
theorem cor3a_4a_stateful_dominance_and_c31b {Cand Cont Dim : Type*}
    (ReplayOk : Cand → Cont → Prop)
    (encCost : Cand → Cont → Dim → ℝ) (budget : Dim → ℝ)
    {A B : Cand}
    (h_obl : ∀ v : Cont, ReplayOk B v → ReplayOk A v)
    (h_cost : ∀ v : Cont, ReplayOk B v → ∀ j : Dim, encCost A v j ≤ encCost B v j) :
    (∀ v : Cont, (ReplayOk B v ∧ ∀ j, encCost B v j ≤ budget j) →
      (ReplayOk A v ∧ ∀ j, encCost A v j ≤ budget j)) ∧
    ∃ (c_orig c_rep B_hard ε : ℝ),
      0 < ε ∧ c_rep ≤ (1 + ε) * c_orig ∧ c_orig ≤ B_hard ∧ B_hard < c_rep := by
  refine ⟨fun v ⟨hrep, hbud⟩ ↦ ⟨h_obl v hrep, fun j ↦ le_trans (h_cost v hrep j) (hbud j)⟩, ?_⟩
  exact ⟨10, 101 / 10, 10, 1 / 100, by norm_num, by norm_num, by norm_num, by norm_num⟩

/-- Corollary 4a with old-candidate budget-feasibility guard (Vol. I §2.2):
`A` only needs to preserve replay obligations and dominate `encCost` on continuations `v` that are
**budget-feasible for the old candidate `B`** (`∀ j, encCost B v j ≤ budget j`); over-budget
continuations where `B` already breaches `budget` need neither replay nor cost domination. -/
theorem cor4a_budget_guarded_stateful_dominance {Cand Cont Dim : Type*}
    (ReplayOk : Cand → Cont → Prop)
    (encCost : Cand → Cont → Dim → ℝ) (budget : Dim → ℝ)
    {A B : Cand}
    (h_obl : ∀ v : Cont, ReplayOk B v → (∀ j : Dim, encCost B v j ≤ budget j) → ReplayOk A v)
    (h_cost : ∀ v : Cont, ReplayOk B v → (∀ j : Dim, encCost B v j ≤ budget j) →
      ∀ j : Dim, encCost A v j ≤ encCost B v j) :
    (∀ v : Cont, (ReplayOk B v ∧ ∀ j, encCost B v j ≤ budget j) →
      (ReplayOk A v ∧ ∀ j, encCost A v j ≤ budget j)) ∧
    ∃ (cA cB : Bool → ℝ) (B_hard : ℝ),
      (∀ v : Bool, cB v ≤ B_hard → cA v ≤ cB v) ∧
      (cB false ≤ B_hard ∧ cA false ≤ B_hard) ∧
      (B_hard < cB true ∧ cB true < cA true) := by
  refine ⟨fun v ⟨hrep, hbud⟩ ↦
    ⟨h_obl v hrep hbud, fun j ↦ le_trans (h_cost v hrep hbud j) (hbud j)⟩, ?_⟩
  refine ⟨fun b ↦ if b then 20 else 8, fun b ↦ if b then 15 else 9, 10, ?_, ?_, ?_⟩
  · intro b hb
    cases b <;> dsimp at hb ⊢ <;> linarith
  · norm_num
  · norm_num

end Theorem3Duality

/-! ## Propositions 4.1 & 4.2: Shareable-Cost Ratio `(1 + ρ)` and Hard-Budget Boundary Decomposition -/

section Propositions41And42

/-- Proposition 4.1 (Vol. I Eq. 4.5b & Vol. III §D.6):
For a minimum-cost candidate `A_hat` (`c(A_hat) ≤ c(B)`) and shareable-cost ratio `ρ ∈ [0, 1]`
(`c(B ∩ J) ≤ ρ c(B)`), `c(A_hat ∪ V) ≤ (1 + ρ) c(B ∪ V)` for all `V ⊆ J`; moreover, for every
`ρ ∈ [0, 1]` and `δ ∈ [0, 1)`, there exists a two-candidate instance achieving ratio `1 + ρ - δ`
(strictly unique minimum representative for `δ > 0`, exact `1 + ρ` at `δ = 0`). -/
theorem prop4_1_shareable_ratio_tight :
    (∀ {U : Type*} [DecidableEq U] {w : U → ℝ} (_ : ∀ u, 0 ≤ w u)
      {A_hat B J V : Finset U} {ρ : ℝ} (_ : 0 ≤ ρ),
      V ⊆ J → setCost w A_hat ≤ setCost w B → setCost w (B ∩ J) ≤ ρ * setCost w B →
      setCost w (A_hat ∪ V) ≤ (1 + ρ) * setCost w (B ∪ V)) ∧
    (∀ (ρ δ : ℝ), 0 ≤ ρ → ρ ≤ 1 → 0 ≤ δ → δ < 1 →
      let w : Fin 3 → ℝ := fun i ↦ if i.val = 0 then 1 - δ else if i.val = 1 then 1 - ρ else ρ
      let J : Finset (Fin 3) := {2}
      let A : Finset (Fin 3) := {0}
      let B : Finset (Fin 3) := {1, 2}
      let V : Finset (Fin 3) := {2}
      (∀ u, 0 ≤ w u) ∧ setCost w A ≤ setCost w B ∧
        setCost w (B ∩ J) = ρ * setCost w B ∧
        setCost w (A ∪ V) / setCost w (B ∪ V) = 1 + ρ - δ) := by
  refine ⟨?_, ?_⟩
  · intro U _ w hw A_hat B J V ρ hρ hVJ hmin hshare
    have hA_un := setCost_union_add_inter w A_hat V
    have hB_un := setCost_union_add_inter w B V
    have hAV_nn : 0 ≤ setCost w (A_hat ∩ V) := setCost_nonneg hw _
    have hBV_le : setCost w (B ∩ V) ≤ setCost w (B ∩ J) :=
      setCost_mono hw (Finset.inter_subset_inter_left hVJ)
    have hB_le_un : setCost w B ≤ setCost w (B ∪ V) :=
      setCost_mono hw Finset.subset_union_left
    have hρB_le : ρ * setCost w B ≤ ρ * setCost w (B ∪ V) :=
      mul_le_mul_of_nonneg_left hB_le_un hρ
    linarith
  · intro ρ δ hρ0 hρ1 hδ0 hδ1 w J A B V
    have hw_nn : ∀ u : Fin 3, 0 ≤ w u := by
      intro u
      rcases u with ⟨v, hv⟩
      match v, hv with
      | 0, _ => dsimp [w]; linarith
      | 1, _ => dsimp [w]; linarith
      | 2, _ => dsimp [w]; linarith
      | n + 3, hv => omega
    have hcA : setCost w A = 1 - δ := by
      simp [setCost, A, w]
    have hcB : setCost w B = 1 := by
      have : ({1, 2} : Finset (Fin 3)) = insert 1 {2} := rfl
      rw [show B = insert (1 : Fin 3) {2} from rfl]
      unfold setCost
      rw [Finset.sum_insert (by decide), Finset.sum_singleton]
      dsimp [w]
      ring
    have hcBJ : setCost w (B ∩ J) = ρ := by
      have hBJ : B ∩ J = {2} := by decide
      rw [hBJ]
      simp [setCost, w]
    have hcAV : setCost w (A ∪ V) = (1 - δ) + ρ := by
      have hAV : A ∪ V = insert (0 : Fin 3) {2} := by decide
      rw [hAV]
      unfold setCost
      rw [Finset.sum_insert (by decide), Finset.sum_singleton]
      dsimp [w]
    have hcBV : setCost w (B ∪ V) = 1 := by
      have hBV : B ∪ V = B := by decide
      rw [hBV, hcB]
    refine ⟨hw_nn, by linarith, by rw [hcBJ, hcB]; ring, ?_⟩
    rw [hcAV, hcBV, div_one]
    ring

/-- Hard-budget feasibility indicator `1[c ≤ B]` valued in `ℝ`. -/
noncomputable def feasInd (c B : ℝ) : ℝ :=
  if c ≤ B then 1 else 0

/-- Proposition 4.2(1) (Vol. I Eq. 4.5c & Vol. III §D.6):
Pointwise hard-budget boundary feasibility loss bound and tightness construction. -/
theorem prop4_2_hard_budget_loss_band {c_star c_R B ε : ℝ}
    (_hB : 0 < B) (hε : 0 ≤ ε)
    (h_sandwich : c_star ≤ c_R ∧ c_R ≤ (1 + ε) * c_star) :
    0 ≤ feasInd c_star B - feasInd c_R B ∧
      feasInd c_star B - feasInd c_R B ≤
        (if B / (1 + ε) < c_star ∧ c_star ≤ B then (1 : ℝ) else 0) := by
  have h1ε_pos : 0 < 1 + ε := by linarith
  by_cases hcB : c_star ≤ B
  · by_cases hcR : c_R ≤ B
    · have hf1 : feasInd c_star B = 1 := by simp [feasInd, hcB]
      have hf2 : feasInd c_R B = 1 := by simp [feasInd, hcR]
      rw [hf1, hf2]
      split_ifs <;> constructor <;> norm_num
    · have hgt : B / (1 + ε) < c_star := by
        by_contra hle
        have hle' : c_star ≤ B / (1 + ε) := not_lt.mp hle
        have hmul : (1 + ε) * c_star ≤ B := by
          have := (le_div_iff₀ h1ε_pos).mp hle'
          linarith
        exact hcR (le_trans h_sandwich.2 hmul)
      have hf1 : feasInd c_star B = 1 := by simp [feasInd, hcB]
      have hf2 : feasInd c_R B = 0 := by simp [feasInd, hcR]
      have hband : B / (1 + ε) < c_star ∧ c_star ≤ B := ⟨hgt, hcB⟩
      rw [hf1, hf2]
      simp only [hband, and_self, ↓reduceIte]
      constructor <;> norm_num
  · have hcR : ¬ c_R ≤ B := fun h ↦ hcB (le_trans h_sandwich.1 h)
    have hf1 : feasInd c_star B = 0 := by simp [feasInd, hcB]
    have hf2 : feasInd c_R B = 0 := by simp [feasInd, hcR]
    rw [hf1, hf2]
    split_ifs <;> constructor <;> norm_num

/-- Proposition 4.2(1) tightness: for any `B > 0`, `ε > 0`, and `c₀ ∈ (B / (1 + ε), B]`, there
exists `c_R` with `c₀ ≤ c_R ≤ (1 + ε) c₀` such that `feasInd c₀ B - feasInd c_R B = 1`. -/
theorem prop4_2_hard_budget_loss_tight {B ε c₀ : ℝ}
    (hB : 0 < B) (hε : 0 < ε) (hlo : B / (1 + ε) < c₀) (hhi : c₀ ≤ B) :
    ∃ c_R : ℝ, c₀ ≤ c_R ∧ c_R ≤ (1 + ε) * c₀ ∧ feasInd c₀ B - feasInd c_R B = 1 := by
  have h1ε_pos : 0 < 1 + ε := by linarith
  have hc₀_pos : 0 < c₀ := lt_trans (div_pos hB h1ε_pos) hlo
  have hgt : B < (1 + ε) * c₀ := by
    have := (div_lt_iff₀ h1ε_pos).mp hlo
    linarith
  refine ⟨(1 + ε) * c₀, by nlinarith, le_rfl, ?_⟩
  have hf1 : feasInd c₀ B = 1 := by simp [feasInd, hhi]
  have hf2 : feasInd ((1 + ε) * c₀) B = 0 := by simp [feasInd, not_le_of_gt hgt]
  linarith

/-- Proposition 4.2(2) (Vol. I Eq. 4.5e): Multi-dimensional hard-budget feasible event sandwich. -/
theorem prop4_2_multidim_event_sandwich {Q P Dim : Type*}
    (ℱ ℛ : Q → Set P) (hsub : ∀ q, ℛ q ⊆ ℱ q)
    (cost : P → Dim → ℝ) (B ε : Dim → ℝ) (hε : ∀ j, 0 ≤ ε j)
    (hrep : ∀ q, ∀ p ∈ ℱ q, ∃ p_hat ∈ ℛ q, ∀ j, cost p_hat j ≤ (1 + ε j) * cost p j) :
    let E_F_scaled : Set Q := {q | ∃ p ∈ ℱ q, ∀ j, cost p j ≤ B j / (1 + ε j)}
    let E_R : Set Q := {q | ∃ p ∈ ℛ q, ∀ j, cost p j ≤ B j}
    let E_F : Set Q := {q | ∃ p ∈ ℱ q, ∀ j, cost p j ≤ B j}
    E_F_scaled ⊆ E_R ∧ E_R ⊆ E_F := by
  refine ⟨?_, ?_⟩
  · rintro q ⟨p, hpF, hpB⟩
    rcases hrep q p hpF with ⟨p_hat, hpR, hdom⟩
    refine ⟨p_hat, hpR, fun j ↦ ?_⟩
    have h1ε : 0 < 1 + ε j := by linarith [hε j]
    have hmul : (1 + ε j) * cost p j ≤ B j := by
      have := (le_div_iff₀ h1ε).mp (hpB j)
      linarith
    exact le_trans (hdom j) hmul
  · rintro q ⟨p, hpR, hpB⟩
    exact ⟨p, hsub q hpR, hpB⟩

/-- Proposition 4.2(3) (Vol. I Eq. 4.5f): Three-way non-negative telescoping failure decomposition
into pool miss + representative compression boundary + bounded search non-realization. -/
theorem prop4_2_three_way_decomposition {c_all c_pool c_R B S_R : ℝ}
    (hc_pool : c_all ≤ c_pool) (hc_R : c_pool ≤ c_R)
    (_hS_nn : 0 ≤ S_R) (hS_ub : S_R ≤ feasInd c_R B) :
    let loss_pool := feasInd c_all B - feasInd c_pool B
    let loss_comp := feasInd c_pool B - feasInd c_R B
    let loss_search := feasInd c_R B - S_R
    0 ≤ loss_pool ∧ 0 ≤ loss_comp ∧ 0 ≤ loss_search ∧
      feasInd c_all B - S_R = loss_pool + loss_comp + loss_search := by
  have hmono : ∀ {x y : ℝ}, x ≤ y → feasInd y B ≤ feasInd x B := by
    intro x y hxy
    unfold feasInd
    split_ifs with hy hx hx
    · linarith
    · exfalso; exact hx (le_trans hxy hy)
    · linarith
    · linarith
  have h1 := hmono hc_pool
  have h2 := hmono hc_R
  exact ⟨by linarith, by linarith, by linarith, by ring⟩

/-- Extended `WithTop ℝ` minimum package cost `c*(q) = min_{P ∈ ℳ} c(P)` with empty family mapped
to `⊤` (`+∞`, Vol. I Proposition 4.2). -/
noncomputable def minPkgCost {P : Type*} (cost : P → ℝ) (ℳ : Finset P) : WithTop ℝ :=
  if h : ℳ.Nonempty then ((ℳ.inf' h cost : ℝ) : WithTop ℝ) else ⊤

/-- Extended hard-budget feasibility indicator `1[c ≤ B]` on `WithTop ℝ` (`0` at `⊤`). -/
noncomputable def feasIndTop (c : WithTop ℝ) (B : ℝ) : ℝ := by
  classical
  exact if c ≤ (B : WithTop ℝ) then 1 else 0

/-- Extended hard-budget boundary band indicator `1[B / (1 + ε) < c ≤ B]` on `WithTop ℝ`. -/
noncomputable def boundaryBandTop (c : WithTop ℝ) (B ε : ℝ) : ℝ := by
  classical
  exact if ((B / (1 + ε) : ℝ) : WithTop ℝ) < c ∧ c ≤ (B : WithTop ℝ) then 1 else 0

theorem minPkgCost_anti {P : Type*} (cost : P → ℝ) {ℛ ℱ : Finset P} (hsub : ℛ ⊆ ℱ) :
    minPkgCost cost ℱ ≤ minPkgCost cost ℛ := by
  unfold minPkgCost
  by_cases hℛ : ℛ.Nonempty
  · have hℱ : ℱ.Nonempty := hℛ.mono hsub
    rw [dite_eq_left hℱ, dite_eq_left hℛ, WithTop.coe_le_coe]
    refine Finset.le_inf' hℛ _ fun p hp ↦ Finset.inf'_le cost (hsub hp)
  · rw [dite_eq_right hℛ]
    exact le_top

/-- Proposition 4.2(1) `WithTop ℝ` empty-family and feasibility-guarded loss bound:
Handles `c_star = ⊤` (`ℱ_q = ∅`) and `c_R = ⊤` (`ℛ_q = ∅`) uniformly, and only requires the
`(1 + ε)` approximation bound when `c_star` is finite AND budget-feasible (`x ≤ B`). -/
theorem prop4_2_withtop_hard_budget_loss_band {c_star c_R : WithTop ℝ} {B ε : ℝ}
    (hB : 0 < B) (hε : 0 ≤ ε)
    (hle : c_star ≤ c_R)
    (h_guarded_approx : ∀ x : ℝ, c_star = (x : WithTop ℝ) → x ≤ B →
      ∃ y : ℝ, c_R = (y : WithTop ℝ) ∧ y ≤ (1 + ε) * x) :
    0 ≤ feasIndTop c_star B - feasIndTop c_R B ∧
      feasIndTop c_star B - feasIndTop c_R B ≤ boundaryBandTop c_star B ε := by
  classical
  cases c_star with
  | top =>
    have hcR_top : c_R = ⊤ := top_le_iff.mp hle
    subst hcR_top
    simp [feasIndTop, boundaryBandTop]
  | coe x =>
    by_cases hxB : x ≤ B
    · rcases h_guarded_approx x rfl hxB with ⟨y, rfl, hy_ub⟩
      have hxy : x ≤ y := WithTop.coe_le_coe.mp hle
      have hfin := prop4_2_hard_budget_loss_band hB hε ⟨hxy, hy_ub⟩
      have hf1 : feasIndTop (x : WithTop ℝ) B = feasInd x B := by
        simp [feasIndTop, feasInd]
      have hf2 : feasIndTop (y : WithTop ℝ) B = feasInd y B := by
        simp [feasIndTop, feasInd]
      have hband : boundaryBandTop (x : WithTop ℝ) B ε =
          (if B / (1 + ε) < x ∧ x ≤ B then (1 : ℝ) else 0) := by
        simp [boundaryBandTop]
      rw [hf1, hf2, hband]
      exact hfin
    · have hnot_star : ¬ ((x : WithTop ℝ) ≤ (B : WithTop ℝ)) := by
        simpa using hxB
      have hnot_R : ¬ (c_R ≤ (B : WithTop ℝ)) := fun h ↦ hnot_star (le_trans hle h)
      have hf1 : feasIndTop (x : WithTop ℝ) B = 0 := by simp [feasIndTop, hnot_star]
      have hf2 : feasIndTop c_R B = 0 := by simp [feasIndTop, hnot_R]
      have hband : boundaryBandTop (x : WithTop ℝ) B ε = 0 := by
        simp [boundaryBandTop, hxB]
      rw [hf1, hf2, hband]
      norm_num

/-- Proposition 4.2(1), Eq. (4.5d): Finite task-distribution expectation bound for hard-budget
completion rate `Feas_ℱ(B) - Feas_ℛ(B) ≤ Pr_{q ~ D_Q}[B / (1 + ε) < c*(q) ≤ B]`, uniformly
supporting empty proof families (`ℱ_q = ∅` or `ℛ_q = ∅`) and feasibility-guarded approximation. -/
theorem prop4_2_task_dist_feasibility_loss_bound {Q P : Type*}
    (Q_support : Finset Q) (μ : Q → ℝ) (hμ_nn : ∀ q ∈ Q_support, 0 ≤ μ q)
    (ℱ ℛ : Q → Finset P) (hsub : ∀ q ∈ Q_support, ℛ q ⊆ ℱ q)
    (cost : P → ℝ) {B ε : ℝ} (hB : 0 < B) (hε : 0 ≤ ε)
    (h_rep : ∀ q ∈ Q_support, ∀ p ∈ ℱ q, cost p ≤ B →
      ∃ r ∈ ℛ q, cost r ≤ (1 + ε) * cost p) :
    let feasRate (ℳ : Q → Finset P) : ℝ :=
      ∑ q ∈ Q_support, μ q * feasIndTop (minPkgCost cost (ℳ q)) B
    let boundaryMass : ℝ :=
      ∑ q ∈ Q_support, μ q * boundaryBandTop (minPkgCost cost (ℱ q)) B ε
    (∀ q ∈ Q_support, minPkgCost cost (ℱ q) ≤ minPkgCost cost (ℛ q)) ∧
      0 ≤ feasRate ℱ - feasRate ℛ ∧
      feasRate ℱ - feasRate ℛ ≤ boundaryMass := by
  intro feasRate boundaryMass
  have hpoint : ∀ q ∈ Q_support,
      0 ≤ feasIndTop (minPkgCost cost (ℱ q)) B - feasIndTop (minPkgCost cost (ℛ q)) B ∧
        feasIndTop (minPkgCost cost (ℱ q)) B - feasIndTop (minPkgCost cost (ℛ q)) B ≤
          boundaryBandTop (minPkgCost cost (ℱ q)) B ε := by
    intro q hq
    refine prop4_2_withtop_hard_budget_loss_band hB hε (minPkgCost_anti cost (hsub q hq)) ?_
    intro x hx hxB
    unfold minPkgCost at hx
    by_cases hℱ_ne : (ℱ q).Nonempty
    · rw [dite_eq_left hℱ_ne] at hx
      have hx_eq : (ℱ q).inf' hℱ_ne cost = x := WithTop.coe_inj.mp hx
      rcases Finset.exists_mem_eq_inf' hℱ_ne cost with ⟨p₀, hp₀, hp₀_eq⟩
      have hp₀_cost : cost p₀ = x := hp₀_eq.symm.trans hx_eq
      rcases h_rep q hq p₀ hp₀ (hp₀_cost.le.trans hxB) with ⟨r₀, hr₀, hr₀_ub⟩
      have hℛ_ne : (ℛ q).Nonempty := ⟨r₀, hr₀⟩
      refine ⟨(ℛ q).inf' hℛ_ne cost, ?_, ?_⟩
      · simp [minPkgCost, hℛ_ne]
      · exact le_trans (Finset.inf'_le cost hr₀) (hp₀_cost ▸ hr₀_ub)
    · rw [dite_eq_right hℱ_ne] at hx
      exact (WithTop.top_ne_coe hx).elim
  have hdiff_sum :
      feasRate ℱ - feasRate ℛ =
        ∑ q ∈ Q_support,
          μ q * (feasIndTop (minPkgCost cost (ℱ q)) B - feasIndTop (minPkgCost cost (ℛ q)) B) := by
    dsimp [feasRate]
    rw [← Finset.sum_sub_distrib]
    refine Finset.sum_congr rfl fun q _ ↦ ?_
    ring
  refine ⟨fun q hq ↦ minPkgCost_anti cost (hsub q hq), ?_, ?_⟩
  · rw [hdiff_sum]
    exact Finset.sum_nonneg fun q hq ↦ mul_nonneg (hμ_nn q hq) (hpoint q hq).1
  · rw [hdiff_sum]
    exact Finset.sum_le_sum fun q hq ↦
      mul_le_mul_of_nonneg_left (hpoint q hq).2 (hμ_nn q hq)

/-- Eq. (4.5d) on an arbitrary measurable task space, including finite measures
and probability laws. Approximation is required only for feasible finite costs. -/
theorem prop4_2_measure_feasibility_loss_bound {Q : Type*} [MeasurableSpace Q]
    (μ : MeasureTheory.Measure Q) [MeasureTheory.IsFiniteMeasure μ]
    (c_F c_R : Q → WithTop ℝ) {B ε : ℝ} (hB : 0 < B) (hε : 0 ≤ ε)
    (hle : ∀ q, c_F q ≤ c_R q)
    (happrox : ∀ q (x : ℝ), c_F q = (x : WithTop ℝ) → x ≤ B →
      ∃ y : ℝ, c_R q = (y : WithTop ℝ) ∧ y ≤ (1 + ε) * x)
    (hF : MeasureTheory.Integrable (fun q ↦ feasIndTop (c_F q) B) μ)
    (hR : MeasureTheory.Integrable (fun q ↦ feasIndTop (c_R q) B) μ)
    (hband : MeasureTheory.Integrable (fun q ↦ boundaryBandTop (c_F q) B ε) μ) :
    0 ≤ (∫ q, feasIndTop (c_F q) B ∂μ) - (∫ q, feasIndTop (c_R q) B ∂μ) ∧
      (∫ q, feasIndTop (c_F q) B ∂μ) - (∫ q, feasIndTop (c_R q) B ∂μ) ≤
        ∫ q, boundaryBandTop (c_F q) B ε ∂μ := by
  have hp q := prop4_2_withtop_hard_budget_loss_band hB hε (hle q) (happrox q)
  rw [← MeasureTheory.integral_sub hF hR]
  exact ⟨MeasureTheory.integral_nonneg (fun q ↦ (hp q).1),
    MeasureTheory.integral_mono (hF.sub hR) hband (fun q ↦ (hp q).2)⟩

/-- The boundary integral is precisely the real measure of the finite-cost band. -/
theorem prop4_2_measure_boundary_mass {Q : Type*} [MeasurableSpace Q]
    (μ : MeasureTheory.Measure Q) [MeasureTheory.IsFiniteMeasure μ]
    (c_F : Q → WithTop ℝ) (B ε : ℝ)
    (hs : MeasurableSet {q | ∃ x : ℝ, c_F q = (x : WithTop ℝ) ∧
      B / (1 + ε) < x ∧ x ≤ B}) :
    (∫ q, boundaryBandTop (c_F q) B ε ∂μ) =
      μ.real {q | ∃ x : ℝ, c_F q = (x : WithTop ℝ) ∧ B / (1 + ε) < x ∧ x ≤ B} := by
  classical
  have heq : (fun q ↦ boundaryBandTop (c_F q) B ε) =
      {q | ∃ x : ℝ, c_F q = (x : WithTop ℝ) ∧ B / (1 + ε) < x ∧ x ≤ B}.indicator
        (fun _ ↦ (1 : ℝ)) := by
    funext q
    cases hc : c_F q with
    | top => simp [boundaryBandTop, hc, Set.indicator]
    | coe x => simp [boundaryBandTop, hc, Set.indicator]
  rw [heq, MeasureTheory.integral_indicator hs]
  simp

end Propositions41And42

end AlayaFormal.SharedCost

end
