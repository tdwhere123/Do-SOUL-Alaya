module

public import AlayaFormal.SharedCost.RepresentativeBounds

@[expose] public section

/-!
# Parameterized Shared-Cost Cone `C_τ`, Phase Transition `1 + 1/τ`, and Oracle Lifting

Formalizes Volume I §2.2 (Lemma 4.0, Theorem 4A(1)–(3), Theorem 4B(1)) and Volume III §D.7:
- **Lemma 4.0**: Division-free bilinear cost remainder identity (Eq. 4.5g) and term-by-term
  non-negativity across all `ρ, τ ∈ [0, 1]` including degenerate `c(B) = 0` and `(τ = 0, ρ = 1)`.
- **Theorem 4A(1)**: Tight single-representative ratio `K(ρ, τ) = (1 + τ ρ) / (1 - (1 - τ) ρ)`
  (Eq. 4.5h), specialization to `1 + ρ` (`τ = 1`) and `1 / (1 - ρ)` (`τ = 0`), and tightness witness.
- **Theorem 4A(2)**: Continuous phase transition curve `α*(τ) = 1 + 1 / τ` (`0 < τ ≤ 1`) with
  exponential lower bound `(4 / e)^{ζ r / 2}` (Eq. 4.5i), quantifier-order separation from
  two-stage robust `K`-adaptability, and `τ = 0` positive-private-floor incompressibility (C42).
- **Theorem 4A(3)**: Exact supremum ratio `1 + min(ℓ, |B \ A|) / (m - (1 - τ) ℓ)` on `m`-uniform
  families across the entire `(τ, ℓ)` plane (Eq. 4.5j), proved with both upper bound and attainment.
- **Theorem 4B(1) & Counterexample C43(a)**: Forced-inclusion `β`-approximate Oracle lifting with
  `ρ`-shrunk inclusion order (Eqs. 4.5k–4.5l) and private-slack amplification tightness
  (`B \ A ≠ ∅` while shared difference `(B \ A) ∩ J = ∅`).
-/

namespace AlayaFormal.SharedCost

/-! ## Lemma 4.0 & Theorem 4A(1): Division-Free Slack Identity and Tight Single-Rep Ratio `K(ρ, τ)` -/

section Lemma40AndTheorem4A1

/-- Ring-valued additive cost, without a field or order assumption. -/
def setCostRing {U R : Type*} [CommRing R] (w : U → R) (S : Finset U) : R :=
  ∑ u ∈ S, w u

def paramCostRing {U R : Type*} [DecidableEq U] [CommRing R]
    (w : U → R) (τ : R) (A V : Finset U) : R :=
  setCostRing w (A \ V) + τ * setCostRing w V

def effDenomRing {R : Type*} [CommRing R] (ρ τ : R) : R := 1 - (1 - τ) * ρ

/-- Eq. (4.5g) is a polynomial identity over every commutative ring. -/
theorem lemma4_0_commRing_slack_identity {U R : Type*} [DecidableEq U] [CommRing R]
    (w : U → R) (A B V : Finset U) (ρ τ : R) :
    (1 + τ * ρ) * paramCostRing w τ B V - effDenomRing ρ τ * paramCostRing w τ A V =
      effDenomRing ρ τ * ((setCostRing w B - setCostRing w A) + setCostRing w (A ∩ V)) +
        (ρ * setCostRing w B - setCostRing w (B ∩ V)) +
        τ * ρ * (setCostRing w V - setCostRing w (B ∩ V)) := by
  have split (X : Finset U) :
      setCostRing w (X \ V) + setCostRing w (X ∩ V) = setCostRing w X := by
    unfold setCostRing
    rw [← Finset.sum_union (Finset.disjoint_sdiff_inter X V), Finset.sdiff_union_inter]
  have hA := split A
  have hB := split B
  unfold paramCostRing effDenomRing
  rw [show setCostRing w (A \ V) = setCostRing w A - setCostRing w (A ∩ V) by
    exact eq_sub_iff_add_eq.mpr hA,
    show setCostRing w (B \ V) = setCostRing w B - setCostRing w (B ∩ V) by
    exact eq_sub_iff_add_eq.mpr hB]
  ring

/-- Ordered-ring domination, all three nonnegative remainders, and exact equality.
No positive denominator or division is needed, including degenerate corners. -/
theorem lemma4_0_orderedRing_domination_and_eq_iff {U R : Type*} [DecidableEq U]
    [CommRing R] [LinearOrder R] [IsStrictOrderedRing R]
    {w : U → R} (hw : ∀ u, 0 ≤ w u) {A B J V : Finset U} {ρ τ : R}
    (hρ0 : 0 ≤ ρ) (hρ1 : ρ ≤ 1) (hτ0 : 0 ≤ τ)
    (hVJ : V ⊆ J) (hAB : setCostRing w A ≤ setCostRing w B)
    (hshare : setCostRing w (B ∩ J) ≤ ρ * setCostRing w B) :
    let t₁ := effDenomRing ρ τ * ((setCostRing w B - setCostRing w A) + setCostRing w (A ∩ V))
    let t₂ := ρ * setCostRing w B - setCostRing w (B ∩ V)
    let t₃ := τ * ρ * (setCostRing w V - setCostRing w (B ∩ V))
    0 ≤ t₁ ∧ 0 ≤ t₂ ∧ 0 ≤ t₃ ∧
      effDenomRing ρ τ * paramCostRing w τ A V ≤ (1 + τ * ρ) * paramCostRing w τ B V ∧
      ((1 + τ * ρ) * paramCostRing w τ B V = effDenomRing ρ τ * paramCostRing w τ A V ↔
        t₁ = 0 ∧ t₂ = 0 ∧ t₃ = 0) := by
  intro t₁ t₂ t₃
  have mono {X Y : Finset U} (hXY : X ⊆ Y) : setCostRing w X ≤ setCostRing w Y :=
    Finset.sum_le_sum_of_subset_of_nonneg hXY fun u _ _ ↦ hw u
  have hd : 0 ≤ effDenomRing ρ τ := by
    rw [show effDenomRing ρ τ = (1 - ρ) + τ * ρ by unfold effDenomRing; ring]
    exact add_nonneg (sub_nonneg.mpr hρ1) (mul_nonneg hτ0 hρ0)
  have hi : 0 ≤ setCostRing w (A ∩ V) := Finset.sum_nonneg fun u _ ↦ hw u
  have h₁ : 0 ≤ t₁ := mul_nonneg hd (add_nonneg (sub_nonneg.mpr hAB) hi)
  have h₂ : 0 ≤ t₂ := sub_nonneg.mpr ((mono (Finset.inter_subset_inter_left hVJ)).trans hshare)
  have h₃ : 0 ≤ t₃ := mul_nonneg (mul_nonneg hτ0 hρ0)
    (sub_nonneg.mpr (mono Finset.inter_subset_right))
  have hid := lemma4_0_commRing_slack_identity w A B V ρ τ
  change _ = t₁ + t₂ + t₃ at hid
  refine ⟨h₁, h₂, h₃, by linarith, ?_⟩
  constructor
  · intro heq
    exact ⟨by linarith, by linarith, by linarith⟩
  · rintro ⟨h1, h2, h3⟩
    rw [h1, h2, h3] at hid
    linarith

/-- In the strictly positive interior the vanishing remainders have componentwise form. -/
theorem lemma4_0_orderedRing_eq_components {U R : Type*} [DecidableEq U]
    [CommRing R] [LinearOrder R] [IsStrictOrderedRing R]
    {w : U → R} (hw : ∀ u, 0 ≤ w u) {A B J V : Finset U} {ρ τ : R}
    (hρ0 : 0 ≤ ρ) (hρ1 : ρ ≤ 1) (hτ0 : 0 ≤ τ)
    (hVJ : V ⊆ J) (hAB : setCostRing w A ≤ setCostRing w B)
    (hshare : setCostRing w (B ∩ J) ≤ ρ * setCostRing w B)
    (hd : 0 < effDenomRing ρ τ) (ht : 0 < τ * ρ) :
    (1 + τ * ρ) * paramCostRing w τ B V = effDenomRing ρ τ * paramCostRing w τ A V ↔
      setCostRing w A = setCostRing w B ∧ setCostRing w (A ∩ V) = 0 ∧
      setCostRing w (B ∩ V) = ρ * setCostRing w B ∧
      setCostRing w V = setCostRing w (B ∩ V) := by
  have hi : 0 ≤ setCostRing w (A ∩ V) := Finset.sum_nonneg fun u _ ↦ hw u
  rw [(lemma4_0_orderedRing_domination_and_eq_iff hw hρ0 hρ1 hτ0 hVJ hAB hshare).2.2.2.2]
  simp only [mul_eq_zero, ne_of_gt hd, ne_of_gt ht, false_or]
  constructor
  · rintro ⟨h1, h2, h3⟩
    exact ⟨by linarith, by linarith, by linarith, by linarith⟩
  · rintro ⟨h1, h2, h3, h4⟩
    exact ⟨by rw [h1, h2]; ring, by rw [h3]; ring, by rw [h4]; ring⟩

/-- Parameterized context-coupled cost `C_τ(A, V) = c(A \ V) + τ c(V)` (Vol. I Eq. 0.5). -/
def paramCost {U : Type*} [DecidableEq U] (w : U → ℝ) (τ : ℝ) (A V : Finset U) : ℝ :=
  setCost w (A \ V) + τ * setCost w V

/-- Effective denominator `d_{ρ,τ} = 1 - (1 - τ) ρ` (Vol. I Lemma 4.0). -/
def effDenom (ρ τ : ℝ) : ℝ :=
  1 - (1 - τ) * ρ

/-- Tight single-representative ratio `K(ρ, τ) = (1 + τ ρ) / (1 - (1 - τ) ρ)` (Vol. I Eq. 4.5h). -/
noncomputable def tightRatioK (ρ τ : ℝ) : ℝ :=
  (1 + τ * ρ) / effDenom ρ τ

theorem paramCost_eq_sub_inter {U : Type*} [DecidableEq U] (w : U → ℝ) (τ : ℝ) (A V : Finset U) :
    paramCost w τ A V = setCost w A - setCost w (A ∩ V) + τ * setCost w V := by
  unfold paramCost
  have hs := setCost_sdiff_add_inter w A V
  linarith

/-- Lemma 4.0 (Vol. I Eq. 4.5g & Vol. III §D.7): Exact division-free bilinear cost remainder identity. -/
theorem lemma4_0_division_free_slack_identity {U : Type*} [DecidableEq U]
    (w : U → ℝ) (A B V : Finset U) (ρ τ : ℝ) :
    (1 + τ * ρ) * paramCost w τ B V - effDenom ρ τ * paramCost w τ A V =
      effDenom ρ τ * ((setCost w B - setCost w A) + setCost w (A ∩ V)) +
        (ρ * setCost w B - setCost w (B ∩ V)) +
        τ * ρ * (setCost w V - setCost w (B ∩ V)) := by
  rw [paramCost_eq_sub_inter, paramCost_eq_sub_inter]
  unfold effDenom
  ring

/-- Lemma 4.0, Term-by-Term Non-Negativity: holds across ALL `ρ, τ ∈ [0, 1]` without excluding
`c(B) = 0` or the `(τ = 0, ρ = 1)` corner. -/
theorem lemma4_0_division_free_domination {U : Type*} [DecidableEq U]
    {w : U → ℝ} (hw : ∀ u, 0 ≤ w u) {A B J V : Finset U} {ρ τ : ℝ}
    (hρ0 : 0 ≤ ρ) (hρ1 : ρ ≤ 1) (hτ0 : 0 ≤ τ) (_hτ1 : τ ≤ 1)
    (hVJ : V ⊆ J) (hAB : setCost w A ≤ setCost w B)
    (hshare : setCost w (B ∩ J) ≤ ρ * setCost w B) :
    effDenom ρ τ * paramCost w τ A V ≤ (1 + τ * ρ) * paramCost w τ B V := by
  have hd_nn : 0 ≤ effDenom ρ τ := by
    have : effDenom ρ τ = (1 - ρ) + τ * ρ := by unfold effDenom; ring
    rw [this]; nlinarith
  have ht1 : 0 ≤ effDenom ρ τ * ((setCost w B - setCost w A) + setCost w (A ∩ V)) := by
    refine mul_nonneg hd_nn ?_
    have := setCost_nonneg hw (A ∩ V)
    linarith
  have ht2 : 0 ≤ ρ * setCost w B - setCost w (B ∩ V) := by
    have hBV : setCost w (B ∩ V) ≤ setCost w (B ∩ J) :=
      setCost_mono hw (Finset.inter_subset_inter_left hVJ)
    linarith
  have ht3 : 0 ≤ τ * ρ * (setCost w V - setCost w (B ∩ V)) := by
    have hBV : setCost w (B ∩ V) ≤ setCost w V := setCost_mono hw Finset.inter_subset_right
    have hτρ : 0 ≤ τ * ρ := mul_nonneg hτ0 hρ0
    exact mul_nonneg hτρ (by linarith)
  have hid := lemma4_0_division_free_slack_identity w A B V ρ τ
  linarith

/-- Theorem 4A(1) (Vol. I Eq. 4.5h): Whenever `d_{ρ,τ} > 0`, a single minimum-cost representative
`A_hat` simultaneously achieves `K(ρ, τ)`-`UR` (and `K(ρ, τ)`-`OE`) across all `V ⊆ J`,
specializing to `1 + ρ` at `τ = 1` and `1 / (1 - ρ)` at `τ = 0` (`ρ < 1`), and is tight. -/
theorem thm4A_1_tight_single_rep_K :
    (∀ {U : Type*} [DecidableEq U] {w : U → ℝ} (_ : ∀ u, 0 ≤ w u)
      {A_hat B J V : Finset U} {ρ τ : ℝ},
      0 ≤ ρ → ρ ≤ 1 → 0 ≤ τ → τ ≤ 1 → 0 < effDenom ρ τ →
      V ⊆ J → setCost w A_hat ≤ setCost w B → setCost w (B ∩ J) ≤ ρ * setCost w B →
      paramCost w τ A_hat V ≤ tightRatioK ρ τ * paramCost w τ B V) ∧
    (∀ ρ : ℝ, tightRatioK ρ 1 = 1 + ρ) ∧
    (∀ ρ : ℝ, ρ < 1 → tightRatioK ρ 0 = 1 / (1 - ρ)) ∧
    (∀ (ρ τ d : ℝ), 0 ≤ ρ → ρ ≤ 1 → 0 ≤ τ → τ ≤ 1 → 0 < effDenom ρ τ → 0 ≤ d → d < 1 →
      let w : Fin 3 → ℝ := fun i ↦ if i.val = 0 then 1 - d else if i.val = 1 then 1 - ρ else ρ
      let A : Finset (Fin 3) := {0}
      let B : Finset (Fin 3) := {1, 2}
      let V : Finset (Fin 3) := {2}
      setCost w A ≤ setCost w B ∧
        paramCost w τ A V / paramCost w τ B V = tightRatioK ρ τ - d / effDenom ρ τ) := by
  refine ⟨?_, ?_, ?_, ?_⟩
  · intro U _ w hw A_hat B J V ρ τ hρ0 hρ1 hτ0 hτ1 hd Vsub hmin hsh
    have hdom := lemma4_0_division_free_domination hw hρ0 hρ1 hτ0 hτ1 Vsub hmin hsh
    unfold tightRatioK
    rw [div_mul_eq_mul_div, le_div_iff₀ hd, mul_comm]
    exact hdom
  · intro ρ; unfold tightRatioK effDenom; ring
  · intro ρ _; unfold tightRatioK effDenom; ring
  · intro ρ τ d _ _ _ _ hd _ _ w A B V
    have hcA : setCost w A = 1 - d := by simp [setCost, A, w]
    have hcB : setCost w B = 1 := by
      rw [show B = insert (1 : Fin 3) {2} from rfl]
      unfold setCost
      rw [Finset.sum_insert (by decide), Finset.sum_singleton]
      dsimp [w]; ring
    have hpA : paramCost w τ A V = (1 - d) + τ * ρ := by
      have hdiff : A \ V = {0} := by decide
      rw [paramCost, hdiff]
      simp [setCost, V, w]
    have hpB : paramCost w τ B V = effDenom ρ τ := by
      have hdiff : B \ V = {1} := by decide
      rw [paramCost, hdiff]
      simp only [setCost, Finset.sum_singleton, V]
      dsimp [w, effDenom]; ring
    refine ⟨by linarith, ?_⟩
    rw [hpA, hpB]
    unfold tightRatioK
    have hd_ne : effDenom ρ τ ≠ 0 := ne_of_gt hd
    field_simp [hd_ne]
    ring

end Lemma40AndTheorem4A1

/-! ## Theorem 4A(2)–(3): Phase Transition `1 + 1/τ`, `τ = 0` Incompressibility, and Uniform `(τ, ℓ)` Identity -/

section Theorem4A2And3

/-- Theorem 4A(2a) (Vol. I Eq. 4.5i): For `0 < τ ≤ 1`, a single representative achieves `(1 + 1/τ)`-`UR`;
for any `1 ≤ α < 1 + 1/τ` (`ζ = 1 - τ(α - 1) > 0`), both `α`-`OE` and `α`-`UR` on `[s]^r`
(`r ≥ 1`, `s ≥ 2 / ζ`) force `|ℛ| ≥ (4 / e)^{ζ r / 2}`. -/
theorem thm4A_2_continuous_phase_transition :
    (∀ {U : Type*} [DecidableEq U] {w : U → ℝ} (_ : ∀ u, 0 ≤ w u)
      {A_hat B V : Finset U} {τ : ℝ},
      0 < τ → τ ≤ 1 → setCost w A_hat ≤ setCost w B →
      paramCost w τ A_hat V ≤ (1 + 1 / τ) * paramCost w τ B V) ∧
    (∀ {r s : ℕ} {τ α : ℝ} (_ : 0 < τ) (_ : τ ≤ 1) (_ : 1 ≤ α)
      (_ : α < 1 + 1 / τ) (_ : 1 ≤ s),
      let ζ := 1 - τ * (α - 1)
      2 / ζ ≤ (s : ℝ) →
      ∀ ℛ : Finset (Fin r → Fin s),
        (∀ y : Fin r → Fin s, ∃ x ∈ ℛ,
          paramCost (fun _ : Fin r × Fin s ↦ (1 : ℝ)) τ (wordSet x) (wordSet y) ≤
            α * paramCost (fun _ : Fin r × Fin s ↦ (1 : ℝ)) τ (wordSet y) (wordSet y)) →
        (4 / Real.exp 1) ^ (ζ * (r : ℝ) / 2) ≤ (ℛ.card : ℝ)) := by
  refine ⟨?_, ?_⟩
  · intro U _ w hw A_hat B V τ hτ0 hτ1 hmin
    have hsh : setCost w (B ∩ (B ∪ V)) ≤ 1 * setCost w B := by
      rw [one_mul]
      exact setCost_mono hw Finset.inter_subset_left
    have hd : 0 < effDenom 1 τ := by unfold effDenom; linarith
    have hK := thm4A_1_tight_single_rep_K.1 hw zero_le_one le_rfl hτ0.le hτ1 hd
      Finset.subset_union_right hmin hsh
    have hK_eq : tightRatioK 1 τ = 1 + 1 / τ := by
      unfold tightRatioK effDenom
      field_simp [ne_of_gt hτ0]
      ring
    rwa [hK_eq] at hK
  · intro r s τ α hτ0 _ hα1 hα_lt hs ζ hs_ge ℛ hoe
    have hζ_pos : 0 < ζ := by
      have : α - 1 < 1 / τ := by linarith
      have : τ * (α - 1) < 1 := by
        have hm := (lt_div_iff₀ hτ0).mp this
        linarith
      dsimp [ζ]; linarith
    let w1 : Fin r × Fin s → ℝ := fun _ ↦ 1
    have hcost1 : ∀ S : Finset (Fin r × Fin s), setCost w1 S = (S.card : ℝ) := by
      intro S; simp [setCost, w1]
    let m : ℕ := Nat.ceil (ζ * (r : ℝ))
    have hm_ge : ζ * (r : ℝ) ≤ (m : ℝ) := Nat.le_ceil _
    refine hamming_cover_exp_lower_bound hs hζ_pos hs_ge hm_ge ℛ fun y ↦ ?_
    rcases hoe y with ⟨x, hx, hle⟩
    have hpy : paramCost w1 τ (wordSet y) (wordSet y) = τ * (r : ℝ) := by
      rw [paramCost_eq_sub_inter, Finset.inter_self, hcost1, wordSet_card]
      ring
    have hpx : paramCost w1 τ (wordSet x) (wordSet y) =
        (r : ℝ) - (hammingMatches x y : ℝ) + τ * (r : ℝ) := by
      rw [paramCost_eq_sub_inter, hcost1, hcost1, hcost1, wordSet_card, wordSet_card,
        wordSet_inter_card]
    rw [hpx, hpy] at hle
    have hmatch_real : ζ * (r : ℝ) ≤ (hammingMatches x y : ℝ) := by
      dsimp [ζ]; nlinarith
    exact ⟨x, hx, Nat.ceil_le.mpr hmatch_real⟩

/-- Quantifier-order separation (Vol. I Theorem 4A(2), Remark on [R64]):
For two-stage robust `K`-adaptability (`τ = 1`, `∀ B ∈ ℱ, B ⊆ J`), the worst-context minimax cost
`max_{V ⊆ J} min_{B ∈ ℱ} c(B ∪ V)` equals `c(J)` and is preserved **exactly** (`α = 1`) by ANY
single representative `{A₀} ⊆ ℱ`, whereas pointwise `OE` requires `2^{Ω(k)}` for `α < 2`. -/
theorem thm4A_2_robust_k_adaptability_single_rep {U : Type*} [DecidableEq U]
    {w : U → ℝ} (hw : ∀ u, 0 ≤ w u) {A₀ J : Finset U} (hA₀ : A₀ ⊆ J) :
    (∀ V ⊆ J, setCost w (A₀ ∪ V) ≤ setCost w J) ∧ setCost w (A₀ ∪ J) = setCost w J := by
  refine ⟨fun V hVJ ↦ setCost_mono hw (Finset.union_subset hA₀ hVJ), ?_⟩
  rw [Finset.union_eq_right.mpr hA₀]

/-- Counterexample C42 (Vol. I Theorem 4A(2) & Vol. III §D.7):
At `τ = 0` (pure incremental cost), even when every candidate `x ∈ [s]^r` carries a strictly
positive non-shareable private floor `η > 0` (`η * (α - 1) < 1`, eliminating zero-denominator
degeneracy so all context costs are `≥ η > 0`), any `α`-`OE` subfamily `ℛ` must retain ALL `s^r` supports. -/
theorem c42_tau_zero_positive_private_floor_incompressible {r s : ℕ} {α η : ℝ}
    (_hα : 1 ≤ α) (hη_pos : 0 < η) (hη_small : η * (α - 1) < 1)
    (ℛ : Finset (Fin r → Fin s))
    (hoe : ∀ y : Fin r → Fin s, ∃ x ∈ ℛ,
      η + ((wordSet x \ wordSet y).card : ℝ) ≤ α * η) :
    (∀ (x : Fin r → Fin s) (V : Finset (Fin r × Fin s)),
      0 < η + ((wordSet x \ V).card : ℝ)) ∧
    ℛ.card = s ^ r := by
  refine ⟨fun x V ↦ by positivity, ?_⟩
  have hall : ∀ y : Fin r → Fin s, y ∈ ℛ := by
    intro y
    rcases hoe y with ⟨x, hx, hle⟩
    have hsdiff_lt : ((wordSet x \ wordSet y).card : ℝ) < 1 := by linarith
    have hsdiff_zero : (wordSet x \ wordSet y).card = 0 := by
      have : (wordSet x \ wordSet y).card < 1 := by exact_mod_cast hsdiff_lt
      omega
    have hsub : wordSet x ⊆ wordSet y := Finset.sdiff_eq_empty_iff_subset.mp
      (Finset.card_eq_zero.mp hsdiff_zero)
    have hxy : x = y := by
      funext q
      have hmem : (q, x q) ∈ wordSet y := hsub (Finset.mem_image_of_mem _ (Finset.mem_univ q))
      rcases Finset.mem_image.mp hmem with ⟨q', _, hpair⟩
      rcases Prod.mk.inj hpair with ⟨rfl, hval⟩
      exact hval.symm
    exact hxy ▸ hx
  have hEq : ℛ = Finset.univ := Finset.eq_univ_iff_forall.mpr hall
  rw [hEq, Finset.card_univ, Fintype.card_fun, Fintype.card_fin, Fintype.card_fin]

/-- Theorem 4A(3) (Vol. I Eq. 4.5j & Vol. III §D.7):
On any `m`-uniform family (`A, B ⊆ J`, `|A| = |B| = m`, `1 ≤ ℓ ≤ m`, `m - (1 - τ) ℓ > 0`, `τ ∈ [0, 1]`),
the worst-case ratio `C_τ(A, V) / C_τ(B, V)` over `V ⊆ J, |V| ≤ ℓ` is bounded above by AND
attains `1 + min(ℓ, |B \ A|) / (m - (1 - τ) ℓ)`. -/
theorem thm4A_3_uniform_family_supremum_identity {U : Type*} [DecidableEq U]
    {J A B : Finset U} {m ℓ : ℕ} {τ : ℝ}
    (_hAJ : A ⊆ J) (hBJ : B ⊆ J) (hAm : A.card = m) (hBm : B.card = m)
    (_hℓ1 : 1 ≤ ℓ) (hℓm : ℓ ≤ m) (hτ0 : 0 ≤ τ) (hτ1 : τ ≤ 1)
    (hdenom : 0 < (m : ℝ) - (1 - τ) * (ℓ : ℝ)) :
    let w1 : U → ℝ := fun _ ↦ 1
    let qNat : ℕ := min ℓ (B \ A).card
    let target := 1 + (qNat : ℝ) / ((m : ℝ) - (1 - τ) * (ℓ : ℝ))
    (∀ V ⊆ J, V.card ≤ ℓ →
      0 < paramCost w1 τ B V ∧ paramCost w1 τ A V / paramCost w1 τ B V ≤ target) ∧
    (∃ V_star ⊆ J, V_star.card ≤ ℓ ∧
      paramCost w1 τ A V_star / paramCost w1 τ B V_star = target) := by
  intro w1 qNat target
  have hcost1 : ∀ S : Finset U, setCost w1 S = (S.card : ℝ) := fun S ↦ by simp [setCost, w1]
  refine ⟨?_, ?_⟩
  · intro V _ hVℓ
    have hBV_le_ℓ : ((B ∩ V).card : ℝ) ≤ (ℓ : ℝ) := by
      have : (B ∩ V).card ≤ ℓ := le_trans (Finset.card_le_card Finset.inter_subset_right) hVℓ
      exact_mod_cast this
    have hV_split : (V.card : ℝ) = ((B ∩ V).card : ℝ) + ((V \ B).card : ℝ) := by
      have hs := Finset.card_sdiff_add_card_inter V B
      rw [Finset.inter_comm, add_comm] at hs
      exact_mod_cast hs.symm
    have hpB_eq : paramCost w1 τ B V =
        (m : ℝ) - (1 - τ) * ((B ∩ V).card : ℝ) + τ * ((V \ B).card : ℝ) := by
      rw [paramCost_eq_sub_inter]
      simp_rw [hcost1]
      rw [hBm, hV_split]
      ring
    have hpB_ge : (m : ℝ) - (1 - τ) * (ℓ : ℝ) ≤ paramCost w1 τ B V := by
      rw [hpB_eq]
      have h1mτ : 0 ≤ 1 - τ := by linarith
      have hmul : (1 - τ) * ((B ∩ V).card : ℝ) ≤ (1 - τ) * (ℓ : ℝ) :=
        mul_le_mul_of_nonneg_left hBV_le_ℓ h1mτ
      have hVB_nn : 0 ≤ τ * ((V \ B).card : ℝ) := mul_nonneg hτ0 (Nat.cast_nonneg _)
      linarith
    have hpB_pos : 0 < paramCost w1 τ B V := lt_of_lt_of_le hdenom hpB_ge
    refine ⟨hpB_pos, ?_⟩
    have hdiff_eq : paramCost w1 τ A V - paramCost w1 τ B V =
        ((B ∩ V).card : ℝ) - ((A ∩ V).card : ℝ) := by
      rw [paramCost_eq_sub_inter, paramCost_eq_sub_inter]
      simp_rw [hcost1]
      rw [hAm, hBm]
      ring
    have hBV_sub : B ∩ V ⊆ ((B \ A) ∩ V) ∪ (A ∩ V) := by
      intro u hu
      simp only [Finset.mem_inter, Finset.mem_union, Finset.mem_sdiff] at hu ⊢
      by_cases ha : u ∈ A <;> tauto
    have hdiff_le_min : ((B ∩ V).card : ℝ) - ((A ∩ V).card : ℝ) ≤ (qNat : ℝ) := by
      have hc1 : (B ∩ V).card ≤ ((B \ A) ∩ V).card + (A ∩ V).card :=
        le_trans (Finset.card_le_card hBV_sub) (Finset.card_union_le _ _)
      have hc2 : ((B \ A) ∩ V).card ≤ qNat := le_min
        (le_trans (Finset.card_le_card Finset.inter_subset_right) hVℓ)
        (Finset.card_le_card Finset.inter_subset_left)
      have hc_nat : (B ∩ V).card ≤ qNat + (A ∩ V).card := le_trans hc1 (by omega)
      have hc_real : ((B ∩ V).card : ℝ) ≤ (qNat : ℝ) + ((A ∩ V).card : ℝ) := by
        exact_mod_cast hc_nat
      linarith
    have hratio : paramCost w1 τ A V / paramCost w1 τ B V =
        1 + (paramCost w1 τ A V - paramCost w1 τ B V) / paramCost w1 τ B V := by
      field_simp [ne_of_gt hpB_pos]; ring
    rw [hratio, hdiff_eq]
    dsimp [target]
    have hmin_nn : (0 : ℝ) ≤ (qNat : ℝ) := Nat.cast_nonneg qNat
    have hfrac : (((B ∩ V).card : ℝ) - ((A ∩ V).card : ℝ)) / paramCost w1 τ B V ≤
        (qNat : ℝ) / ((m : ℝ) - (1 - τ) * (ℓ : ℝ)) := by
      calc (((B ∩ V).card : ℝ) - ((A ∩ V).card : ℝ)) / paramCost w1 τ B V
          ≤ (qNat : ℝ) / paramCost w1 τ B V :=
            div_le_div_of_nonneg_right hdiff_le_min hpB_pos.le
        _ ≤ (qNat : ℝ) / ((m : ℝ) - (1 - τ) * (ℓ : ℝ)) :=
            div_le_div_of_nonneg_left hmin_nn hdenom hpB_ge
    linarith
  · have hq_le_BA : qNat ≤ (B \ A).card := min_le_right _ _
    have hBA_add_AB : (B \ A).card + (A ∩ B).card = m := by
      have hs := Finset.card_sdiff_add_card_inter B A
      rwa [Finset.inter_comm, hBm] at hs
    have hrem_le_AB : ℓ - qNat ≤ (A ∩ B).card := by omega
    rcases Finset.exists_subset_card_eq hq_le_BA with ⟨V₁, hV₁_sub, hV₁_card⟩
    rcases Finset.exists_subset_card_eq hrem_le_AB with ⟨V₂, hV₂_sub, hV₂_card⟩
    let V_star := V₁ ∪ V₂
    have hdisj12 : Disjoint V₁ V₂ := by
      rw [Finset.disjoint_left]
      intro u h1 h2
      have h1' := hV₁_sub h1
      have h2' := hV₂_sub h2
      rw [Finset.mem_sdiff] at h1'
      rw [Finset.mem_inter] at h2'
      exact h1'.2 h2'.1
    have hVs_sub_B : V_star ⊆ B := Finset.union_subset
      (Finset.Subset.trans hV₁_sub Finset.sdiff_subset)
      (Finset.Subset.trans hV₂_sub Finset.inter_subset_right)
    have hVs_card : V_star.card = ℓ := by
      have hq_le_ℓ : qNat ≤ ℓ := min_le_left _ _
      rw [Finset.card_union_of_disjoint hdisj12, hV₁_card, hV₂_card]
      omega
    have hAVs : A ∩ V_star = V₂ := by
      ext u
      simp only [V_star, Finset.mem_inter, Finset.mem_union]
      constructor
      · rintro ⟨huA, hu1 | hu2⟩
        · exfalso; exact (Finset.mem_sdiff.mp (hV₁_sub hu1)).2 huA
        · exact hu2
      · intro hu2
        exact ⟨(Finset.mem_inter.mp (hV₂_sub hu2)).1, Or.inr hu2⟩
    have hBVs : B ∩ V_star = V_star := Finset.inter_eq_right.mpr hVs_sub_B
    refine ⟨V_star, Finset.Subset.trans hVs_sub_B hBJ, hVs_card.le, ?_⟩
    have hpB : paramCost w1 τ B V_star = (m : ℝ) - (1 - τ) * (ℓ : ℝ) := by
      rw [paramCost_eq_sub_inter, hBVs]
      simp_rw [hcost1]
      rw [hBm, hVs_card]
      ring
    have hpA : paramCost w1 τ A V_star =
        ((m : ℝ) - (1 - τ) * (ℓ : ℝ)) + (qNat : ℝ) := by
      have hq_le_ℓ : qNat ≤ ℓ := min_le_left _ _
      have hV2_real : (V₂.card : ℝ) = (ℓ : ℝ) - (qNat : ℝ) := by
        rw [hV₂_card, Nat.cast_sub hq_le_ℓ]
      rw [paramCost_eq_sub_inter, hAVs]
      simp_rw [hcost1]
      rw [hAm, hVs_card, hV2_real]
      ring
    rw [hpA, hpB]
    dsimp [target]
    field_simp [ne_of_gt hdenom]

/-- Full parameterized `α`-`UR` predicate under `C_τ` on `blockHittingFamily r s` across ALL `V ⊆ J`. -/
def IsParamBlockURSubfamily (r s : ℕ) (τ α : ℝ)
    (ℛ : Finset (Finset (Fin r × Fin s))) : Prop :=
  ℛ ⊆ blockHittingFamily r s ∧
    ∀ B ∈ blockHittingFamily r s, ∃ A ∈ ℛ, ∀ V : Finset (Fin r × Fin s),
      paramCost (fun _ ↦ (1 : ℝ)) τ A V ≤ α * paramCost (fun _ ↦ (1 : ℝ)) τ B V

/-- Full parameterized `α`-`OE` predicate under `C_τ` on `blockHittingFamily r s` across ALL `V ⊆ J`. -/
def IsParamBlockOESubfamily (r s : ℕ) (τ α : ℝ)
    (ℛ : Finset (Finset (Fin r × Fin s))) : Prop :=
  ℛ ⊆ blockHittingFamily r s ∧
    ∀ V : Finset (Fin r × Fin s), ∃ A ∈ ℛ, ∀ B ∈ blockHittingFamily r s,
      paramCost (fun _ ↦ (1 : ℝ)) τ A V ≤ α * paramCost (fun _ ↦ (1 : ℝ)) τ B V

/-- Parameterized diagonal context-test predicate (`V = wordSet y`) under `C_τ`. -/
def IsParamBlockDiagSubfamily (r s : ℕ) (τ α : ℝ)
    (ℛ : Finset (Finset (Fin r × Fin s))) : Prop :=
  ℛ ⊆ blockHittingFamily r s ∧
    ∀ y : Fin r → Fin s, ∃ A ∈ ℛ,
      paramCost (fun _ ↦ (1 : ℝ)) τ A (wordSet y) ≤ α * (τ * (r : ℝ))

/-- Theorem 4A(2) Full `UR ↔ OE ↔ Diagonal ↔ Hamming Cover` Equivalence for `0 < τ ≤ 1`
(Vol. I Eq. 4.5i & Vol. III §D.7(2)):
Across all upward-closed block-hitting subfamilies `ℛ ⊆ blockHittingFamily r s`, parameterized
`α`-`UR`, `α`-`OE` (over arbitrary `V ⊆ J`), and diagonal tests `V = wordSet y` are equivalent,
and on minimal transversal subfamilies `𝒞.image wordSet` coincide with `(1 - τ(α - 1)) r`
Hamming match covers. -/
theorem thm4A_2_upward_closed_param_ur_oe_hamming_equiv {r s : ℕ} (hs : 1 ≤ s)
    {τ α : ℝ} (hτ0 : 0 < τ) (hτ1 : τ ≤ 1) (hα1 : 1 ≤ α) (_hα_ub : α < 1 + 1 / τ) :
    let ζ := 1 - τ * (α - 1)
    (∀ ℛ : Finset (Finset (Fin r × Fin s)),
      (IsParamBlockURSubfamily r s τ α ℛ ↔ IsParamBlockOESubfamily r s τ α ℛ) ∧
      (IsParamBlockOESubfamily r s τ α ℛ ↔ IsParamBlockDiagSubfamily r s τ α ℛ)) ∧
    (∀ 𝒞 : Finset (Fin r → Fin s),
      (IsParamBlockURSubfamily r s τ α (𝒞.image wordSet) ↔
        IsHammingMatchCover r s (ζ * (r : ℝ)) 𝒞) ∧
      (IsParamBlockOESubfamily r s τ α (𝒞.image wordSet) ↔
        IsHammingMatchCover r s (ζ * (r : ℝ)) 𝒞) ∧
      (IsParamBlockDiagSubfamily r s τ α (𝒞.image wordSet) ↔
        IsHammingMatchCover r s (ζ * (r : ℝ)) 𝒞)) ∧
    (∀ (ℛ : Finset (Finset (Fin r × Fin s))) (hoe : IsParamBlockOESubfamily r s τ α ℛ),
      IsHammingMatchCover r s (ζ * (r : ℝ)) (thinSubfamily ℛ hoe.1) ∧
        (thinSubfamily ℛ hoe.1).card ≤ ℛ.card) := by
  intro ζ
  let w1 : Fin r × Fin s → ℝ := fun _ ↦ 1
  have hcost1 : ∀ S : Finset (Fin r × Fin s), setCost w1 S = (S.card : ℝ) :=
    fun S ↦ by simp [setCost, w1]
  have hfam_ne : (blockHittingFamily r s).Nonempty :=
    ⟨wordSet (fun _ ↦ ⟨0, hs⟩), wordSet_mem_blockHittingFamily _⟩
  have h_diag_to_ur : ∀ ℛ : Finset (Finset (Fin r × Fin s)),
      IsParamBlockDiagSubfamily r s τ α ℛ → IsParamBlockURSubfamily r s τ α ℛ := by
    rintro ℛ ⟨hsub, hdiag⟩
    refine ⟨hsub, fun B hB ↦ ?_⟩
    let y := thinWord B hB
    have hyB : wordSet y ⊆ B := wordSet_thinWord_subset hB
    rcases hdiag y with ⟨A, hA, hAy⟩
    refine ⟨A, hA, fun V ↦ ?_⟩
    have hpAy : paramCost w1 τ A (wordSet y) = ((A \ wordSet y).card : ℝ) + τ * (r : ℝ) := by
      unfold paramCost
      rw [hcost1, hcost1, wordSet_card]
    have hsdiff_le : ((A \ wordSet y).card : ℝ) ≤ (α - 1) * (τ * (r : ℝ)) := by
      change paramCost w1 τ A (wordSet y) ≤ _ at hAy
      rw [hpAy] at hAy
      nlinarith
    have hAV_sub : A \ V ⊆ (wordSet y \ V) ∪ (A \ wordSet y) := by
      intro u hu
      simp only [Finset.mem_sdiff, Finset.mem_union] at hu ⊢
      by_cases hy : u ∈ wordSet y <;> tauto
    have hAV_card : ((A \ V).card : ℝ) ≤
        ((wordSet y \ V).card : ℝ) + ((A \ wordSet y).card : ℝ) := by
      exact_mod_cast le_trans (Finset.card_le_card hAV_sub) (Finset.card_union_le _ _)
    have hpA_le : paramCost w1 τ A V ≤
        paramCost w1 τ (wordSet y) V + ((A \ wordSet y).card : ℝ) := by
      unfold paramCost
      rw [hcost1, hcost1, hcost1]
      linarith
    have hτr_le : τ * (r : ℝ) ≤ paramCost w1 τ (wordSet y) V := by
      unfold paramCost
      rw [hcost1, hcost1]
      have hpart : ((wordSet y \ V).card : ℝ) + ((wordSet y ∩ V).card : ℝ) = (r : ℝ) := by
        have hs := Finset.card_sdiff_add_card_inter (wordSet y) V
        rw [wordSet_card] at hs
        exact_mod_cast hs
      have hinter_le : ((wordSet y ∩ V).card : ℝ) ≤ (V.card : ℝ) := by
        exact_mod_cast Finset.card_le_card Finset.inter_subset_right
      have hsd_nn : (0 : ℝ) ≤ ((wordSet y \ V).card : ℝ) := Nat.cast_nonneg _
      nlinarith
    have hpy_le_pB : paramCost w1 τ (wordSet y) V ≤ paramCost w1 τ B V := by
      unfold paramCost
      have hsub_sd : wordSet y \ V ⊆ B \ V := Finset.sdiff_subset_sdiff hyB le_rfl
      linarith [setCost_mono (fun _ ↦ zero_le_one) hsub_sd]
    have hα_nn : 0 ≤ α := le_trans zero_le_one hα1
    have hαm1_nn : 0 ≤ α - 1 := sub_nonneg.mpr hα1
    have hm1 : (α - 1) * (τ * (r : ℝ)) ≤ (α - 1) * paramCost w1 τ (wordSet y) V :=
      mul_le_mul_of_nonneg_left hτr_le hαm1_nn
    have hm2 : α * paramCost w1 τ (wordSet y) V ≤ α * paramCost w1 τ B V :=
      mul_le_mul_of_nonneg_left hpy_le_pB hα_nn
    change paramCost w1 τ A V ≤ α * paramCost w1 τ B V
    linarith
  have h_ur_to_oe : ∀ ℛ : Finset (Finset (Fin r × Fin s)),
      IsParamBlockURSubfamily r s τ α ℛ → IsParamBlockOESubfamily r s τ α ℛ := by
    rintro ℛ ⟨hsub, hur⟩
    refine ⟨hsub, fun V ↦ ?_⟩
    rcases Finset.exists_min_image (blockHittingFamily r s)
      (fun B ↦ paramCost w1 τ B V) hfam_ne with ⟨B₀, hB₀, hmin⟩
    rcases hur B₀ hB₀ with ⟨A, hA, hdom⟩
    refine ⟨A, hA, fun B hB ↦ ?_⟩
    exact le_trans (hdom V) (mul_le_mul_of_nonneg_left (hmin B hB) (le_trans zero_le_one hα1))
  have h_oe_to_diag : ∀ ℛ : Finset (Finset (Fin r × Fin s)),
      IsParamBlockOESubfamily r s τ α ℛ → IsParamBlockDiagSubfamily r s τ α ℛ := by
    rintro ℛ ⟨hsub, hoe⟩
    refine ⟨hsub, fun y ↦ ?_⟩
    rcases hoe (wordSet y) with ⟨A, hA, hmin⟩
    refine ⟨A, hA, ?_⟩
    have h := hmin (wordSet y) (wordSet_mem_blockHittingFamily y)
    have hpy : paramCost w1 τ (wordSet y) (wordSet y) = τ * (r : ℝ) := by
      unfold paramCost
      rw [Finset.sdiff_self, hcost1, hcost1, Finset.card_empty, wordSet_card]
      ring
    change paramCost w1 τ A (wordSet y) ≤ _ at h ⊢
    rwa [hpy] at h
  have h_all3 : ∀ ℛ : Finset (Finset (Fin r × Fin s)),
      (IsParamBlockURSubfamily r s τ α ℛ ↔ IsParamBlockOESubfamily r s τ α ℛ) ∧
      (IsParamBlockOESubfamily r s τ α ℛ ↔ IsParamBlockDiagSubfamily r s τ α ℛ) := by
    intro ℛ
    exact ⟨⟨h_ur_to_oe ℛ, fun h ↦ h_diag_to_ur ℛ (h_oe_to_diag ℛ h)⟩,
      ⟨h_oe_to_diag ℛ, fun h ↦ h_ur_to_oe ℛ (h_diag_to_ur ℛ h)⟩⟩
  have h_word_iff : ∀ x y : Fin r → Fin s,
      paramCost w1 τ (wordSet x) (wordSet y) ≤ α * (τ * (r : ℝ)) ↔
        ζ * (r : ℝ) ≤ (hammingMatches x y : ℝ) := by
    intro x y
    have hpx : paramCost w1 τ (wordSet x) (wordSet y) =
        (r : ℝ) - (hammingMatches x y : ℝ) + τ * (r : ℝ) := by
      rw [paramCost_eq_sub_inter, hcost1, hcost1, hcost1, wordSet_card, wordSet_card,
        wordSet_inter_card]
    rw [hpx]
    dsimp [ζ]
    constructor <;> intro h <;> nlinarith
  refine ⟨h_all3, fun 𝒞 ↦ ?_, fun ℛ hoe ↦ ?_⟩
  · have hC_sub : 𝒞.image wordSet ⊆ blockHittingFamily r s := by
      intro X hX
      rcases Finset.mem_image.mp hX with ⟨x, _, rfl⟩
      exact wordSet_mem_blockHittingFamily x
    have h_diag_ham : IsParamBlockDiagSubfamily r s τ α (𝒞.image wordSet) ↔
        IsHammingMatchCover r s (ζ * (r : ℝ)) 𝒞 := by
      constructor
      · rintro ⟨_, hdiag⟩ y
        rcases hdiag y with ⟨A, hA, hle⟩
        rcases Finset.mem_image.mp hA with ⟨x, hx, rfl⟩
        exact ⟨x, hx, (h_word_iff x y).mp hle⟩
      · intro hcov
        refine ⟨hC_sub, fun y ↦ ?_⟩
        rcases hcov y with ⟨x, hx, hge⟩
        exact ⟨wordSet x, Finset.mem_image_of_mem _ hx, (h_word_iff x y).mpr hge⟩
    exact ⟨(h_all3 _).1.trans ((h_all3 _).2.trans h_diag_ham),
      (h_all3 _).2.trans h_diag_ham, h_diag_ham⟩
  · refine ⟨fun y ↦ ?_, (thinSubfamily_card_and_cost_mono hoe.1).1⟩
    rcases (h_oe_to_diag ℛ hoe).2 y with ⟨A, hA, hAy⟩
    let x := thinWord A (hoe.1 hA)
    have hx_mem : x ∈ thinSubfamily ℛ hoe.1 :=
      Finset.mem_image_of_mem (fun z : {z // z ∈ ℛ} ↦ thinWord z.1 (hoe.1 z.2))
        (Finset.mem_attach _ ⟨A, hA⟩)
    have hmono_x : paramCost w1 τ (wordSet x) (wordSet y) ≤ paramCost w1 τ A (wordSet y) := by
      unfold paramCost
      have hsd : wordSet x \ wordSet y ⊆ A \ wordSet y :=
        Finset.sdiff_subset_sdiff (wordSet_thinWord_subset (hoe.1 hA)) le_rfl
      linarith [setCost_mono (fun _ ↦ zero_le_one) hsd]
    exact ⟨x, hx_mem, (h_word_iff x y).mp (le_trans hmono_x hAy)⟩

/-- Exact minimum-size equality `min |ℛ_UR| = min |ℛ_OE| = min |𝒞_Hamming|` under `C_τ`
(`0 < τ ≤ 1`, `1 ≤ α < 1 + 1 / τ`) on upward-closed block-hitting supports (Vol. I Eq. 4.5i). -/
theorem thm4A_2_min_param_ur_eq_min_oe_eq_min_hamming {r s : ℕ} (hs : 1 ≤ s)
    {τ α : ℝ} (hτ0 : 0 < τ) (hτ1 : τ ≤ 1) (hα1 : 1 ≤ α) (hα_ub : α < 1 + 1 / τ) :
    let ζ := 1 - τ * (α - 1)
    let h_univ_cov : IsHammingMatchCover r s (ζ * (r : ℝ)) Finset.univ := fun y ↦ by
      refine ⟨y, Finset.mem_univ y, ?_⟩
      have hself : hammingMatches y y = r := by simp [hammingMatches]
      rw [hself]
      have hζ_le1 : ζ ≤ 1 := by
        dsimp [ζ]
        have : 0 ≤ τ * (α - 1) := mul_nonneg hτ0.le (sub_nonneg.mpr hα1)
        linarith
      nlinarith
    let hex_ham : ∃ k : ℕ, ∃ 𝒞 : Finset (Fin r → Fin s),
        IsHammingMatchCover r s (ζ * (r : ℝ)) 𝒞 ∧ 𝒞.card ≤ k :=
      ⟨(Finset.univ : Finset (Fin r → Fin s)).card, Finset.univ, h_univ_cov, le_rfl⟩
    let hex_ur : ∃ k : ℕ, ∃ ℛ : Finset (Finset (Fin r × Fin s)),
        IsParamBlockURSubfamily r s τ α ℛ ∧ ℛ.card ≤ k :=
      ⟨(Finset.univ.image (wordSet (r := r) (s := s))).card, Finset.univ.image wordSet,
        ((thm4A_2_upward_closed_param_ur_oe_hamming_equiv hs hτ0 hτ1 hα1 hα_ub).2.1
          Finset.univ).1.mpr h_univ_cov, le_rfl⟩
    let hex_oe : ∃ k : ℕ, ∃ ℛ : Finset (Finset (Fin r × Fin s)),
        IsParamBlockOESubfamily r s τ α ℛ ∧ ℛ.card ≤ k :=
      ⟨(Finset.univ.image (wordSet (r := r) (s := s))).card, Finset.univ.image wordSet,
        ((thm4A_2_upward_closed_param_ur_oe_hamming_equiv hs hτ0 hτ1 hα1 hα_ub).2.1
          Finset.univ).2.1.mpr h_univ_cov, le_rfl⟩
    let minUR := @Nat.find _ (Classical.decPred _) hex_ur
    let minOE := @Nat.find _ (Classical.decPred _) hex_oe
    let minHam := @Nat.find _ (Classical.decPred _) hex_ham
    minUR = minOE ∧ minOE = minHam ∧
      (2 / ζ ≤ (s : ℝ) → (4 / Real.exp 1) ^ (ζ * (r : ℝ) / 2) ≤ (minOE : ℝ)) := by
  intro ζ h_univ_cov hex_ham hex_ur hex_oe minUR minOE minHam
  have heq_pred := thm4A_2_upward_closed_param_ur_oe_hamming_equiv
    (r := r) (s := s) hs hτ0 hτ1 hα1 hα_ub
  have hur_le_oe : minUR ≤ minOE := by
    rcases @Nat.find_spec _ (Classical.decPred _) hex_oe with ⟨ℛ, hoe, hcard⟩
    exact @Nat.find_min' _ (Classical.decPred _) hex_ur _ ⟨ℛ, (heq_pred.1 ℛ).1.mpr hoe, hcard⟩
  have hoe_le_ham : minOE ≤ minHam := by
    rcases @Nat.find_spec _ (Classical.decPred _) hex_ham with ⟨𝒞, hcov, hcard⟩
    refine @Nat.find_min' _ (Classical.decPred _) hex_oe _
      ⟨𝒞.image wordSet, (heq_pred.2.1 𝒞).2.1.mpr hcov, ?_⟩
    exact le_trans Finset.card_image_le hcard
  have hham_le_ur : minHam ≤ minUR := by
    rcases @Nat.find_spec _ (Classical.decPred _) hex_ur with ⟨ℛ, hur, hcard⟩
    have hoe : IsParamBlockOESubfamily r s τ α ℛ := (heq_pred.1 ℛ).1.mp hur
    have hthin := heq_pred.2.2 ℛ hoe
    exact @Nat.find_min' _ (Classical.decPred _) hex_ham _
      ⟨thinSubfamily ℛ hoe.1, hthin.1, le_trans hthin.2 hcard⟩
  have h1 : minUR = minOE := by omega
  have h2 : minOE = minHam := by omega
  refine ⟨h1, h2, fun hs_ge ↦ ?_⟩
  rw [h2]
  have hζ_pos : 0 < ζ := by
    have hlt : α - 1 < 1 / τ := by linarith
    have hmul : (α - 1) * τ < 1 := (lt_div_iff₀ hτ0).mp hlt
    dsimp [ζ]; linarith
  rcases @Nat.find_spec _ (Classical.decPred _) hex_ham with ⟨𝒞, hcov, hcard⟩
  let m := Nat.ceil (ζ * (r : ℝ))
  have hm_ge : ζ * (r : ℝ) ≤ (m : ℝ) := Nat.le_ceil _
  have hcov_nat : ∀ y : Fin r → Fin s, ∃ x ∈ 𝒞, m ≤ hammingMatches x y := by
    intro y
    rcases hcov y with ⟨x, hx, hge⟩
    exact ⟨x, hx, Nat.ceil_le.mpr hge⟩
  have hexp := hamming_cover_exp_lower_bound hs hζ_pos hs_ge hm_ge 𝒞 hcov_nat
  exact le_trans hexp (by exact_mod_cast hcard)

/-- Disjoint physical universe `(Fin r × Fin s) ⊕ (Fin r → Fin s)` for Counterexample C42,
combining shared block components with a dedicated private component `Sum.inr y` per word `y`. -/
abbrev C42Univ (r s : ℕ) := (Fin r × Fin s) ⊕ (Fin r → Fin s)

/-- Shared interface `J = image Sum.inl univ` in `C42Univ r s`. -/
def c42SharedJ (r s : ℕ) : Finset (C42Univ r s) :=
  Finset.univ.image Sum.inl

/-- Nonnegative physical weights for Counterexample C42: `1` on shared block items, strictly
positive floor `η > 0` on each dedicated private component `Sum.inr y`. -/
def c42Weight {r s : ℕ} (η : ℝ) : C42Univ r s → ℝ
  | Sum.inl _ => 1
  | Sum.inr _ => η

/-- Physical candidate support `B_y = (wordSet y).image Sum.inl ∪ {Sum.inr y}` in `C42Univ r s`. -/
def c42Cand {r s : ℕ} (y : Fin r → Fin s) : Finset (C42Univ r s) :=
  (wordSet y).image Sum.inl ∪ {Sum.inr y}

/-- Full `s^r`-candidate family `{B_y : y ∈ [s]^r}` for Counterexample C42. -/
def c42Family (r s : ℕ) : Finset (Finset (C42Univ r s)) :=
  Finset.univ.image c42Cand

/-- Counterexample C42 Physical Realization (`τ = 0` positive private floor `η > 0`, Vol. III §D.7):
Realizes C42 with actual disjoint physical private components in `C42Univ r s` and strictly
positive weights `c42Weight η > 0` (`c42Weight η ≥ 0`), proving:
1. Every candidate `B ∈ c42Family r s` and context `V ⊆ c42SharedJ r s` has strictly positive
   incremental cost `paramCost (c42Weight η) 0 B V ≥ η > 0`,
2. Yet ANY `α`-`OE` (and hence any `α`-`UR`) subfamily `ℛ ⊆ c42Family r s` across `V ⊆ c42SharedJ r s`
   must retain ALL `|ℛ| = s^r` candidates! -/
theorem c42_physical_tau_zero_incompressible {r s : ℕ} {α η : ℝ}
    (hα : 1 ≤ α) (hη_pos : 0 < η) (hη_small : η * (α - 1) < 1) :
    (∀ u : C42Univ r s, 0 ≤ c42Weight η u ∧ 0 < c42Weight η u) ∧
    (c42Family r s).card = s ^ r ∧
    (∀ (y : Fin r → Fin s) (V_sh : Finset (Fin r × Fin s)),
      paramCost (c42Weight η) 0 (c42Cand y) (V_sh.image Sum.inl) =
        η + ((wordSet y \ V_sh).card : ℝ)) ∧
    (∀ B ∈ c42Family r s, ∀ V ⊆ c42SharedJ r s,
      η ≤ paramCost (c42Weight η) 0 B V) ∧
    (∀ ℛ ⊆ c42Family r s,
      (∀ V ⊆ c42SharedJ r s, ∃ A ∈ ℛ, ∀ B ∈ c42Family r s,
        paramCost (c42Weight η) 0 A V ≤ α * paramCost (c42Weight η) 0 B V) →
      ℛ.card = s ^ r) := by
  have hw_pos : ∀ u : C42Univ r s, 0 ≤ c42Weight η u ∧ 0 < c42Weight η u := by
    rintro (u | y) <;> simp [c42Weight, hη_pos, hη_pos.le]
  have hinj_inl : Function.Injective (Sum.inl : Fin r × Fin s → C42Univ r s) := Sum.inl_injective
  have hinj_cand : Function.Injective (c42Cand (r := r) (s := s)) := by
    intro y₁ y₂ hEq
    have hmem : (Sum.inr y₁ : C42Univ r s) ∈ c42Cand y₂ :=
      hEq ▸ Finset.mem_union_right _ (Finset.mem_singleton_self _)
    simp only [c42Cand, Finset.mem_union, Finset.mem_image, reduceCtorEq, and_false,
      exists_false, Finset.mem_singleton, Sum.inr.injEq, false_or] at hmem
    exact hmem
  have hF_card : (c42Family r s).card = s ^ r := by
    unfold c42Family
    rw [Finset.card_image_of_injective _ hinj_cand, Finset.card_univ, Fintype.card_fun,
      Fintype.card_fin, Fintype.card_fin]
  have heval : ∀ (y : Fin r → Fin s) (V_sh : Finset (Fin r × Fin s)),
      paramCost (c42Weight η) 0 (c42Cand y) (V_sh.image Sum.inl) =
        η + ((wordSet y \ V_sh).card : ℝ) := by
    intro y V_sh
    have hs_eq : c42Cand y \ V_sh.image Sum.inl =
        (wordSet y \ V_sh).image Sum.inl ∪ {Sum.inr y} := by
      unfold c42Cand
      ext (u | z)
      · simp only [Finset.mem_sdiff, Finset.mem_union, Finset.mem_image, Sum.inl.injEq,
          exists_eq_right, Finset.mem_singleton, reduceCtorEq, or_false]
      · simp only [Finset.mem_sdiff, Finset.mem_union, Finset.mem_image, reduceCtorEq, and_false,
          exists_false, Finset.mem_singleton, Sum.inr.injEq, false_or, not_false_eq_true, and_true]
    have hd_s : Disjoint ((wordSet y \ V_sh).image Sum.inl)
        ({Sum.inr y} : Finset (C42Univ r s)) := by
      rw [Finset.disjoint_singleton_right]
      simp
    unfold paramCost
    rw [zero_mul, add_zero, hs_eq]
    unfold setCost
    rw [Finset.sum_union hd_s, Finset.sum_singleton,
      Finset.sum_image (fun a _ b _ h ↦ hinj_inl h)]
    simp [c42Weight, add_comm]
  have hfloor : ∀ B ∈ c42Family r s, ∀ V ⊆ c42SharedJ r s,
      η ≤ paramCost (c42Weight η) 0 B V := by
    intro B hB V hVJ
    rcases Finset.mem_image.mp hB with ⟨y, _, rfl⟩
    let V_sh : Finset (Fin r × Fin s) := Finset.univ.filter fun u ↦ Sum.inl u ∈ V
    have hV_eq : V = V_sh.image Sum.inl := by
      ext x
      constructor
      · intro hx
        rcases Finset.mem_image.mp (hVJ hx) with ⟨u, _, rfl⟩
        exact Finset.mem_image.mpr ⟨u, Finset.mem_filter.mpr ⟨Finset.mem_univ u, hx⟩, rfl⟩
      · intro hx
        rcases Finset.mem_image.mp hx with ⟨u, hu, rfl⟩
        exact (Finset.mem_filter.mp hu).2
    rw [hV_eq, heval y V_sh]
    have hnn : (0 : ℝ) ≤ ((wordSet y \ V_sh).card : ℝ) := Nat.cast_nonneg _
    linarith
  refine ⟨hw_pos, hF_card, heval, hfloor, fun ℛ hsub hoe ↦ ?_⟩
  let ℛ_idx : Finset (Fin r → Fin s) := Finset.univ.filter fun y ↦ c42Cand y ∈ ℛ
  have hℛ_eq : ℛ = ℛ_idx.image c42Cand := by
    ext A
    simp only [ℛ_idx, Finset.mem_image, Finset.mem_filter, Finset.mem_univ, true_and]
    constructor
    · intro hA
      rcases Finset.mem_image.mp (hsub hA) with ⟨y, _, rfl⟩
      exact ⟨y, hA, rfl⟩
    · rintro ⟨y, hy, rfl⟩
      exact hy
  have hcard_eq : ℛ.card = ℛ_idx.card := by
    rw [hℛ_eq, Finset.card_image_of_injective _ hinj_cand]
  rw [hcard_eq]
  refine (c42_tau_zero_positive_private_floor_incompressible hα hη_pos hη_small ℛ_idx ?_).2
  intro y
  have hV_sub : (wordSet y).image Sum.inl ⊆ c42SharedJ r s :=
    Finset.image_subset_image (Finset.subset_univ _)
  rcases hoe ((wordSet y).image Sum.inl) hV_sub with ⟨A, hA, hmin⟩
  rcases Finset.mem_image.mp (hsub hA) with ⟨x, _, rfl⟩
  have hBy_mem : c42Cand y ∈ c42Family r s :=
    Finset.mem_image_of_mem _ (Finset.mem_univ y)
  have hle := hmin (c42Cand y) hBy_mem
  rw [heval x (wordSet y), heval y (wordSet y), Finset.sdiff_self, Finset.card_empty] at hle
  simp only [CharP.cast_eq_zero, add_zero] at hle
  exact ⟨x, Finset.mem_filter.mpr ⟨Finset.mem_univ x, hA⟩, hle⟩

end Theorem4A2And3

/-! ## Theorem 4B(1) & Counterexample C43(a): Forced-Inclusion `β`-Oracle Lifting -/

section Theorem4B1

/-- Theorem 4B(1) (Vol. I Eqs. 4.5k–4.5l & Vol. III §D.7):
Given any support `B` (`c(B ∩ J) ≤ ρ c(B)`), either `ε d_{ρ,τ} ≥ ρ` (`H_B = ∅`, `|H_B| = 0`)
or `0 < ε d_{ρ,τ} < ρ` (`H_B = {u ∈ B ∩ J_+ : w_u > (ε d_{ρ,τ} / ℓ) c(B)}`, satisfying
`(|H_B| : ℝ) * (ε d_{ρ,τ}) < ρ * ℓ` when `c(B) > 0`), and ANY `β`-approximate forced-inclusion
oracle candidate `A ⊇ H_B` with `c(A) ≤ β c(B)` (`β ≥ 1`) satisfies
`C_τ(A, V) ≤ (1 + (β - 1) / d_{ρ,τ} + ε) C_τ(B, V)` across all `V ⊆ J` with `|V ∩ J_+| ≤ ℓ`. -/
theorem thm4B_1_forced_inclusion_oracle_lifting {U : Type*} [DecidableEq U]
    {w : U → ℝ} (hw : ∀ u, 0 ≤ w u) {J B : Finset U}
    {ρ τ β ε : ℝ} {ℓ : ℕ}
    (_hρ0 : 0 ≤ ρ) (_hρ1 : ρ ≤ 1) (hτ0 : 0 ≤ τ) (hτ1 : τ ≤ 1)
    (hd_pos : 0 < effDenom ρ τ) (hβ : 1 ≤ β) (hε : 0 < ε) (hℓ : 1 ≤ ℓ)
    (hshare : setCost w (B ∩ J) ≤ ρ * setCost w B) :
    let J_pos := J.filter fun u ↦ 0 < w u
    ∃ H_B ⊆ B ∩ J_pos,
      (ρ ≤ ε * effDenom ρ τ → H_B = ∅) ∧
      (ε * effDenom ρ τ < ρ → (H_B.card : ℝ) * (ε * effDenom ρ τ) < ρ * (ℓ : ℝ)) ∧
      ∀ A : Finset U, H_B ⊆ A → setCost w A ≤ β * setCost w B →
        ∀ V ⊆ J, (V ∩ J_pos).card ≤ ℓ →
          paramCost w τ A V ≤ (1 + (β - 1) / effDenom ρ τ + ε) * paramCost w τ B V := by
  intro J_pos
  classical
  by_cases hB0 : setCost w B = 0
  · refine ⟨∅, Finset.empty_subset _, fun _ ↦ rfl, fun hlt ↦ ?_, fun A _ hA_le V _ _ ↦ ?_⟩
    · simp only [Finset.card_empty, CharP.cast_eq_zero, zero_mul]
      have hρ_pos : 0 < ρ := lt_trans (mul_pos hε hd_pos) hlt
      have hℓ_pos : (0 : ℝ) < (ℓ : ℝ) := by positivity
      exact mul_pos hρ_pos hℓ_pos
    · rw [hB0, mul_zero] at hA_le
      have hA0 : setCost w A = 0 := le_antisymm hA_le (setCost_nonneg hw A)
      have hAV0 : setCost w (A ∩ V) = 0 := le_antisymm
        (le_trans (setCost_mono hw Finset.inter_subset_left) (le_of_eq hA0))
        (setCost_nonneg hw _)
      have hBV0 : setCost w (B ∩ V) = 0 := le_antisymm
        (le_trans (setCost_mono hw Finset.inter_subset_left) (le_of_eq hB0))
        (setCost_nonneg hw _)
      have hpA : paramCost w τ A V = τ * setCost w V := by
        rw [paramCost_eq_sub_inter, hA0, hAV0]; ring
      have hpB : paramCost w τ B V = τ * setCost w V := by
        rw [paramCost_eq_sub_inter, hB0, hBV0]; ring
      rw [hpA, hpB]
      have hτV_nn : 0 ≤ τ * setCost w V := mul_nonneg hτ0 (setCost_nonneg hw V)
      have hextra_nn : 0 ≤ (β - 1) / effDenom ρ τ + ε :=
        add_nonneg (div_nonneg (by linarith) hd_pos.le) hε.le
      nlinarith
  · have hB_pos : 0 < setCost w B := lt_of_le_of_ne (setCost_nonneg hw B) (Ne.symm hB0)
    have hpB_lower : ∀ V ⊆ J, effDenom ρ τ * setCost w B ≤ paramCost w τ B V := by
      intro V hVJ
      rw [paramCost_eq_sub_inter]
      have hBV_le_V : setCost w (B ∩ V) ≤ setCost w V := setCost_mono hw Finset.inter_subset_right
      have hBV_le_BJ : setCost w (B ∩ V) ≤ setCost w (B ∩ J) :=
        setCost_mono hw (Finset.inter_subset_inter_left hVJ)
      have h1mτ : 0 ≤ 1 - τ := by linarith
      have hτ_diff : 0 ≤ τ * (setCost w V - setCost w (B ∩ V)) := mul_nonneg hτ0 (by linarith)
      have h1mτ_mul : (1 - τ) * setCost w (B ∩ V) ≤ (1 - τ) * (ρ * setCost w B) :=
        mul_le_mul_of_nonneg_left (le_trans hBV_le_BJ hshare) h1mτ
      unfold effDenom
      linarith
    by_cases hregime : ρ ≤ ε * effDenom ρ τ
    · refine ⟨∅, Finset.empty_subset _, fun _ ↦ rfl, fun hlt ↦ (not_lt_of_ge hregime hlt).elim, ?_⟩
      intro A _ hA_le V hVJ _
      have hpB_ge := hpB_lower V hVJ
      have hpB_pos : 0 < paramCost w τ B V := lt_of_lt_of_le (mul_pos hd_pos hB_pos) hpB_ge
      have hBV_le : setCost w (B ∩ V) ≤ ε * effDenom ρ τ * setCost w B := by
        calc setCost w (B ∩ V) ≤ setCost w (B ∩ J) :=
              setCost_mono hw (Finset.inter_subset_inter_left hVJ)
          _ ≤ ρ * setCost w B := hshare
          _ ≤ (ε * effDenom ρ τ) * setCost w B := mul_le_mul_of_nonneg_right hregime hB_pos.le
      have hAV_nn : 0 ≤ setCost w (A ∩ V) := setCost_nonneg hw _
      have hdiff : paramCost w τ A V - paramCost w τ B V ≤
          ((β - 1) + ε * effDenom ρ τ) * setCost w B := by
        rw [paramCost_eq_sub_inter, paramCost_eq_sub_inter]
        nlinarith
      have hscale : ((β - 1) + ε * effDenom ρ τ) * setCost w B ≤
          ((β - 1) / effDenom ρ τ + ε) * paramCost w τ B V := by
        have hcoeff : (β - 1) + ε * effDenom ρ τ =
            ((β - 1) / effDenom ρ τ + ε) * effDenom ρ τ := by
          field_simp [ne_of_gt hd_pos]
        rw [hcoeff, mul_assoc]
        exact mul_le_mul_of_nonneg_left hpB_ge
          (add_nonneg (div_nonneg (by linarith) hd_pos.le) hε.le)
      linarith
    · push Not at hregime
      let θ := (ε * effDenom ρ τ) / (ℓ : ℝ)
      have hℓ_pos : (0 : ℝ) < (ℓ : ℝ) := by positivity
      have hθ_pos : 0 < θ := div_pos (mul_pos hε hd_pos) hℓ_pos
      let H_B := (B ∩ J_pos).filter fun u ↦ θ * setCost w B < w u
      have hHB_card : (H_B.card : ℝ) * (ε * effDenom ρ τ) < ρ * (ℓ : ℝ) := by
        by_contra hge
        push Not at hge
        have hHB_ne : H_B.Nonempty := by
          have hρℓ_pos : 0 < ρ * (ℓ : ℝ) := mul_pos (lt_trans (mul_pos hε hd_pos) hregime) hℓ_pos
          have hcard_pos : (0 : ℝ) < (H_B.card : ℝ) := by
            by_contra hc0
            have : (H_B.card : ℝ) = 0 := le_antisymm (not_lt.mp hc0) (Nat.cast_nonneg _)
            rw [this, zero_mul] at hge
            linarith
          exact Finset.card_pos.mp (by exact_mod_cast hcard_pos)
        have hsum_gt : (H_B.card : ℝ) * (θ * setCost w B) < ∑ u ∈ H_B, w u := by
          have : ∑ _u ∈ H_B, (θ * setCost w B) < ∑ u ∈ H_B, w u :=
            Finset.sum_lt_sum_of_nonempty hHB_ne fun u hu ↦ (Finset.mem_filter.mp hu).2
          simpa [Finset.sum_const, nsmul_eq_mul] using this
        have hHB_sub_BJ : H_B ⊆ B ∩ J := Finset.Subset.trans (Finset.filter_subset _ _)
          (Finset.inter_subset_inter_left (Finset.filter_subset _ J))
        have hsum_le : (∑ u ∈ H_B, w u) ≤ ρ * setCost w B :=
          le_trans (setCost_mono hw hHB_sub_BJ) hshare
        have hmul_ge : ρ * setCost w B ≤ (H_B.card : ℝ) * (θ * setCost w B) := by
          have h1 : ρ ≤ (H_B.card : ℝ) * θ := by
            dsimp [θ]
            rw [mul_div_assoc', le_div_iff₀ hℓ_pos]
            exact hge
          calc ρ * setCost w B ≤ ((H_B.card : ℝ) * θ) * setCost w B :=
                mul_le_mul_of_nonneg_right h1 hB_pos.le
            _ = (H_B.card : ℝ) * (θ * setCost w B) := by ring
        linarith
      refine ⟨H_B, Finset.filter_subset _ _, fun hle ↦ (not_lt_of_ge hle hregime).elim,
        fun _ ↦ hHB_card, ?_⟩
      intro A hHB_sub_A hA_le V hVJ hVJpos_card
      have hpB_ge := hpB_lower V hVJ
      have hrem_le : setCost w ((B \ A) ∩ V) ≤ ε * effDenom ρ τ * setCost w B := by
        have hzero_outside : setCost w ((B \ A) ∩ V) = setCost w (((B \ A) ∩ J_pos) ∩ (V ∩ J_pos)) := by
          unfold setCost
          symm
          refine Finset.sum_subset (fun u hu ↦ by
            simp only [Finset.mem_inter] at hu ⊢; exact ⟨hu.1.1, hu.2.1⟩) ?_
          intro u huV hnot
          rw [Finset.mem_inter] at huV
          by_contra hne
          have hp : 0 < w u := lt_of_le_of_ne (hw u) (Ne.symm hne)
          have huJp : u ∈ J_pos := Finset.mem_filter.mpr ⟨hVJ huV.2, hp⟩
          exact hnot (Finset.mem_inter.mpr ⟨Finset.mem_inter.mpr ⟨huV.1, huJp⟩,
            Finset.mem_inter.mpr ⟨huV.2, huJp⟩⟩)
        rw [hzero_outside]
        have hlight : ∀ u ∈ ((B \ A) ∩ J_pos) ∩ (V ∩ J_pos), w u ≤ θ * setCost w B := by
          intro u hu
          simp only [Finset.mem_inter, Finset.mem_sdiff] at hu
          by_contra hgt
          push Not at hgt
          have huHB : u ∈ H_B :=
            Finset.mem_filter.mpr ⟨Finset.mem_inter.mpr ⟨hu.1.1.1, hu.1.2⟩, hgt⟩
          exact hu.1.1.2 (hHB_sub_A huHB)
        calc setCost w (((B \ A) ∩ J_pos) ∩ (V ∩ J_pos))
            ≤ ∑ _u ∈ ((B \ A) ∩ J_pos) ∩ (V ∩ J_pos), (θ * setCost w B) :=
              Finset.sum_le_sum hlight
          _ = ((((B \ A) ∩ J_pos) ∩ (V ∩ J_pos)).card : ℝ) * (θ * setCost w B) := by
              rw [Finset.sum_const, nsmul_eq_mul]
          _ ≤ (ℓ : ℝ) * (θ * setCost w B) := by
              have hc : ((((B \ A) ∩ J_pos) ∩ (V ∩ J_pos)).card : ℝ) ≤ (ℓ : ℝ) := by
                have : (((B \ A) ∩ J_pos) ∩ (V ∩ J_pos)).card ≤ ℓ :=
                  le_trans (Finset.card_le_card Finset.inter_subset_right) hVJpos_card
                exact_mod_cast this
              exact mul_le_mul_of_nonneg_right hc (mul_nonneg hθ_pos.le hB_pos.le)
          _ = ε * effDenom ρ τ * setCost w B := by
              dsimp [θ]
              have hℓ_ne : (ℓ : ℝ) ≠ 0 := ne_of_gt hℓ_pos
              field_simp [hℓ_ne]
      have hBV_split : setCost w (B ∩ V) ≤ setCost w ((B \ A) ∩ V) + setCost w (A ∩ V) := by
        have hsub : B ∩ V ⊆ ((B \ A) ∩ V) ∪ (A ∩ V) := by
          intro u hu; simp only [Finset.mem_inter, Finset.mem_union, Finset.mem_sdiff] at hu ⊢
          by_cases ha : u ∈ A <;> tauto
        have hd : Disjoint ((B \ A) ∩ V) (A ∩ V) := by
          rw [Finset.disjoint_left]
          intro u h1 h2; simp only [Finset.mem_inter, Finset.mem_sdiff] at h1 h2; exact h1.1.2 h2.1
        calc setCost w (B ∩ V) ≤ setCost w (((B \ A) ∩ V) ∪ (A ∩ V)) := setCost_mono hw hsub
          _ = setCost w ((B \ A) ∩ V) + setCost w (A ∩ V) := by
              unfold setCost; exact Finset.sum_union hd
      have hdiff : paramCost w τ A V - paramCost w τ B V ≤
          ((β - 1) + ε * effDenom ρ τ) * setCost w B := by
        rw [paramCost_eq_sub_inter, paramCost_eq_sub_inter]
        nlinarith
      have hscale : ((β - 1) + ε * effDenom ρ τ) * setCost w B ≤
          ((β - 1) / effDenom ρ τ + ε) * paramCost w τ B V := by
        have hcoeff : (β - 1) + ε * effDenom ρ τ =
            ((β - 1) / effDenom ρ τ + ε) * effDenom ρ τ := by
          field_simp [ne_of_gt hd_pos]
        rw [hcoeff, mul_assoc]
        exact mul_le_mul_of_nonneg_left hpB_ge
          (add_nonneg (div_nonneg (by linarith) hd_pos.le) hε.le)
      linarith

/-- Counterexample C43(a) (Vol. I Theorem 4B(1) & Vol. III §D.7):
For `ρ ∈ (0, 1)`, `τ ∈ [0, 1)`, and `β > 1`, two candidates `A = {u_priv_A, u_sh}` and
`B = {u_priv_B, u_sh}` have distinct private components (`B \ A = {u_priv_B} ≠ ∅`) while their
shared difference is empty (`(B \ A) ∩ J = ∅`), satisfy `c(B) = 1`, `c(A) = β`, and achieve the
exact amplified cost ratio `C_τ(A, {u_sh}) / C_τ(B, {u_sh}) = 1 + (β - 1) / d_{ρ,τ} > β`. -/
theorem c43a_private_slack_amplification_tight {ρ τ β : ℝ}
    (hρ0 : 0 < ρ) (hρ1 : ρ < 1) (hτ0 : 0 ≤ τ) (hτ1 : τ < 1) (hβ : 1 < β) :
    let w : Fin 3 → ℝ := fun i ↦ if i.val = 0 then β - ρ else if i.val = 1 then 1 - ρ else ρ
    let J : Finset (Fin 3) := {2}
    let A : Finset (Fin 3) := {0, 2}
    let B : Finset (Fin 3) := {1, 2}
    let V : Finset (Fin 3) := {2}
    B \ A ≠ ∅ ∧ (B \ A) ∩ J = ∅ ∧
      setCost w B = 1 ∧ setCost w A = β ∧ setCost w (B ∩ J) = ρ * setCost w B ∧
      paramCost w τ A V / paramCost w τ B V = 1 + (β - 1) / effDenom ρ τ ∧
      β < 1 + (β - 1) / effDenom ρ τ := by
  intro w J A B V
  have hd_pos : 0 < effDenom ρ τ := by
    have : effDenom ρ τ = (1 - ρ) + τ * ρ := by unfold effDenom; ring
    rw [this]; nlinarith
  have hd_lt1 : effDenom ρ τ < 1 := by
    have : 1 - effDenom ρ τ = (1 - τ) * ρ := by unfold effDenom; ring
    nlinarith
  have hcB : setCost w B = 1 := by
    rw [show B = insert (1 : Fin 3) {2} from rfl]
    unfold setCost
    rw [Finset.sum_insert (by decide), Finset.sum_singleton]
    dsimp [w]; ring
  have hcA : setCost w A = β := by
    rw [show A = insert (0 : Fin 3) {2} from rfl]
    unfold setCost
    rw [Finset.sum_insert (by decide), Finset.sum_singleton]
    dsimp [w]; ring
  have hcBJ : setCost w (B ∩ J) = ρ := by
    have hBJ : B ∩ J = {2} := by decide
    rw [hBJ]; simp [setCost, w]
  have hpA : paramCost w τ A V = (β - ρ) + τ * ρ := by
    have hdiff : A \ V = {0} := by decide
    rw [paramCost, hdiff]; simp [setCost, V, w]
  have hpB : paramCost w τ B V = effDenom ρ τ := by
    have hdiff : B \ V = {1} := by decide
    rw [paramCost, hdiff]; simp only [setCost, Finset.sum_singleton, V]
    dsimp [w, effDenom]; ring
  refine ⟨by decide, by decide, hcB, hcA, by rw [hcBJ, hcB]; ring, ?_, ?_⟩
  · rw [hpA, hpB]
    have hd_ne : effDenom ρ τ ≠ 0 := ne_of_gt hd_pos
    field_simp [hd_ne]
    unfold effDenom; ring
  · have hdiv_gt : β - 1 < (β - 1) / effDenom ρ τ := by
      rw [lt_div_iff₀ hd_pos]
      nlinarith
    linarith

/-- Forced-inclusion candidate subfamily `ℱ_H = {B ∈ ℱ | H ⊆ B}` (Vol. I Theorem 4B(1)). -/
def forcedSubfamily {U : Type*} [DecidableEq U]
    (ℱ : Finset (Finset U)) (H : Finset U) : Finset (Finset U) :=
  ℱ.filter fun B ↦ H ⊆ B

/-- Heavy-subset enumeration menu `ℋ_h = {H ⊆ J | |H| ≤ h}` (Vol. I Eq. 4.5k). -/
def heavySubsetMenu {U : Type*} [DecidableEq U]
    (J : Finset U) (h : ℕ) : Finset (Finset U) :=
  J.powerset.filter fun H ↦ H.card ≤ h

/-- Exact binomial cardinality `|ℋ_h| = ∑_{i=0}^h C(k, i)` whenever `|J| = k` and `h ≤ k`. -/
theorem heavySubsetMenu_card {U : Type*} [DecidableEq U]
    (J : Finset U) {k h : ℕ} (hJk : J.card = k) (hhk : h ≤ k) :
    (heavySubsetMenu J h).card = ∑ i ∈ Finset.range (h + 1), k.choose i := by
  unfold heavySubsetMenu
  rw [card_powerset_le J h, hJk, Nat.min_eq_right hhk]

/-- Forced-inclusion `β`-approximation oracle on `(ℱ, w)` (Vol. I Theorem 4B(1)):
maps every `H` with nonempty `forcedSubfamily ℱ H` to a feasible candidate `A_H ∈ ℱ_H` satisfying
`c(A_H) ≤ β * c(B)` for all `B ∈ ℱ_H`. -/
structure ForcedInclusionOracle {U : Type*} [DecidableEq U]
    (ℱ : Finset (Finset U)) (w : U → ℝ) (β : ℝ) where
  select : ∀ (H : Finset U), (forcedSubfamily ℱ H).Nonempty → Finset U
  select_mem : ∀ (H : Finset U) (hne : (forcedSubfamily ℱ H).Nonempty),
    select H hne ∈ forcedSubfamily ℱ H
  select_approx : ∀ (H : Finset U) (hne : (forcedSubfamily ℱ H).Nonempty),
    ∀ B ∈ forcedSubfamily ℱ H, setCost w (select H hne) ≤ β * setCost w B

/-- Total option-valued oracle interface returning `some (O.select H hne)` when `ℱ_H ≠ ∅` and
`none` when `ℱ_H = ∅`. -/
noncomputable def ForcedInclusionOracle.query {U : Type*} [DecidableEq U]
    {ℱ : Finset (Finset U)} {w : U → ℝ} {β : ℝ}
    (O : ForcedInclusionOracle ℱ w β) (H : Finset U) : Option (Finset U) :=
  if hne : (forcedSubfamily ℱ H).Nonempty then some (O.select H hne) else none

/-- Active heavy-subset queries `{H ∈ ℋ_h | ℱ_H ≠ ∅}` at which the oracle returns `some A_H`. -/
def activeHeavyMenus {U : Type*} [DecidableEq U]
    (ℱ : Finset (Finset U)) (J : Finset U) (h : ℕ) : Finset (Finset U) :=
  (heavySubsetMenu J h).filter fun H ↦ (forcedSubfamily ℱ H).Nonempty

/-- Membership in the active query domain supplies the oracle's feasibility guard. -/
theorem activeHeavyMenus_nonempty {U : Type*} [DecidableEq U]
    (ℱ : Finset (Finset U)) (J : Finset U) (h : ℕ) {H : Finset U}
    (hH : H ∈ activeHeavyMenus ℱ J h) : (forcedSubfamily ℱ H).Nonempty := by
  change H ∈ (heavySubsetMenu J h).filter (fun H ↦ (forcedSubfamily ℱ H).Nonempty) at hH
  have hguard : H ∈ heavySubsetMenu J h ∧ (forcedSubfamily ℱ H).Nonempty :=
    Finset.mem_filter.mp hH
  exact hguard.2

/-- Global representative subfamily `ℛ ⊆ ℱ` constructed by querying `O` across `H ∈ ℋ_h`
(invoking `O.select` on each active `H ∈ activeHeavyMenus ℱ J h`, i.e., `filterMap O.query` over `ℋ_h`). -/
noncomputable def oracleLiftedMenu {U : Type*} [DecidableEq U]
    {ℱ : Finset (Finset U)} {w : U → ℝ} {β : ℝ}
    (O : ForcedInclusionOracle ℱ w β) (J : Finset U) (h : ℕ) : Finset (Finset U) :=
  (activeHeavyMenus ℱ J h).attach.image fun x ↦
    O.select x.1 (activeHeavyMenus_nonempty ℱ J h x.2)

theorem mem_oracleLiftedMenu_iff_query {U : Type*} [DecidableEq U]
    {ℱ : Finset (Finset U)} {w : U → ℝ} {β : ℝ}
    (O : ForcedInclusionOracle ℱ w β) (J : Finset U) (h : ℕ) (A : Finset U) :
    A ∈ oracleLiftedMenu O J h ↔ ∃ H ∈ heavySubsetMenu J h, O.query H = some A := by
  unfold oracleLiftedMenu ForcedInclusionOracle.query
  constructor
  · intro hA
    rcases Finset.mem_image.mp hA with ⟨⟨H, hH⟩, _, rfl⟩
    rcases Finset.mem_filter.mp hH with ⟨hH_menu, hne⟩
    exact ⟨H, hH_menu, by simp [hne]⟩
  · rintro ⟨H, hH_menu, hq⟩
    by_cases hne : (forcedSubfamily ℱ H).Nonempty
    · simp only [hne, ↓reduceDIte, Option.some.injEq] at hq
      subst hq
      have hH_act : H ∈ activeHeavyMenus ℱ J h := Finset.mem_filter.mpr ⟨hH_menu, hne⟩
      exact Finset.mem_image_of_mem
        (fun x : {x // x ∈ activeHeavyMenus ℱ J h} ↦ O.select x.1 (activeHeavyMenus_nonempty ℱ J h x.2))
        (Finset.mem_attach _ ⟨H, hH_act⟩)
    · simp [hne] at hq

/-- Shareable-ratio-shrunk forced-inclusion order `h(ρ, τ, ℓ, ε)` (Vol. I Eq. 4.5k). -/
noncomputable def forcedInclusionOrder (k : ℕ) (ρ τ : ℝ) (ℓ : ℕ) (ε : ℝ) : ℕ :=
  if ρ ≤ ε * effDenom ρ τ then
    0
  else
    min k (Nat.ceil ((ρ * (ℓ : ℝ)) / (ε * effDenom ρ τ)) - 1)

theorem forcedInclusionOrder_le (k : ℕ) (ρ τ : ℝ) (ℓ : ℕ) (ε : ℝ) :
    forcedInclusionOrder k ρ τ ℓ ε ≤ k := by
  unfold forcedInclusionOrder
  split_ifs
  · exact Nat.zero_le k
  · exact Nat.min_le_left _ _

/-- Canonical exact (`β = 1`) forced-inclusion oracle choosing a minimum-cost candidate in `ℱ_H`. -/
noncomputable def exactMinForcedOracle {U : Type*} [DecidableEq U]
    (ℱ : Finset (Finset U)) (w : U → ℝ) : ForcedInclusionOracle ℱ w 1 where
  select H hne := Classical.choose (Finset.exists_min_image (forcedSubfamily ℱ H) (setCost w) hne)
  select_mem H hne :=
    (Classical.choose_spec (Finset.exists_min_image (forcedSubfamily ℱ H) (setCost w) hne)).1
  select_approx H hne B hB := by
    rw [one_mul]
    exact (Classical.choose_spec
      (Finset.exists_min_image (forcedSubfamily ℱ H) (setCost w) hne)).2 B hB

/-- Explicit recursive query execution, including infeasible queries.  The cost counter
counts each total oracle invocation, not merely the successful, distinct outputs. -/
noncomputable def runForcedOracleQueries {U : Type*} [DecidableEq U]
    {ℱ : Finset (Finset U)} {w : U → ℝ} {β : ℝ}
    (O : ForcedInclusionOracle ℱ w β) : List (Finset U) → Finset (Finset U) × ℕ
  | [] => (∅, 0)
  | H :: rest =>
      let answer := O.query H
      let tail := runForcedOracleQueries O rest
      ((match answer with | none => tail.1 | some A => insert A tail.1), tail.2 + 1)

theorem runForcedOracleQueries_calls {U : Type*} [DecidableEq U]
    {ℱ : Finset (Finset U)} {w : U → ℝ} {β : ℝ}
    (O : ForcedInclusionOracle ℱ w β) (queries : List (Finset U)) :
    (runForcedOracleQueries O queries).2 = queries.length := by
  induction queries with
  | nil => rfl
  | cons H rest ih => simpa only [runForcedOracleQueries, List.length_cons] using congrArg (· + 1) ih

theorem mem_runForcedOracleQueries {U : Type*} [DecidableEq U]
    {ℱ : Finset (Finset U)} {w : U → ℝ} {β : ℝ}
    (O : ForcedInclusionOracle ℱ w β) (queries : List (Finset U)) (A : Finset U) :
    A ∈ (runForcedOracleQueries O queries).1 ↔ ∃ H ∈ queries, O.query H = some A := by
  induction queries with
  | nil => simp [runForcedOracleQueries]
  | cons H rest ih =>
      cases hq : O.query H with
      | none => simp [runForcedOracleQueries, hq, ih]
      | some B => simp [runForcedOracleQueries, hq, ih, eq_comm]

/-- Running the depth-`h` forced-inclusion enumeration produces exactly the logical
representative menu, with exactly the binomial number of total oracle invocations. -/
theorem recursive_forced_inclusion_menu_and_calls {U : Type*} [DecidableEq U]
    {ℱ : Finset (Finset U)} {w : U → ℝ} {β : ℝ}
    (O : ForcedInclusionOracle ℱ w β) (J : Finset U) {h : ℕ} (hh : h ≤ J.card) :
    (runForcedOracleQueries O (heavySubsetMenu J h).toList).1 = oracleLiftedMenu O J h ∧
      (runForcedOracleQueries O (heavySubsetMenu J h).toList).2 =
        ∑ i ∈ Finset.range (h + 1), J.card.choose i := by
  refine ⟨?_, ?_⟩
  · ext A
    rw [mem_runForcedOracleQueries, mem_oracleLiftedMenu_iff_query]
    simp
  · rw [runForcedOracleQueries_calls, Finset.length_toList]
    exact heavySubsetMenu_card J rfl hh

/-- Theorem 4B(1) Global Oracle-Lifted Menu & Binomial Bound (Vol. I Eqs. 4.5k–4.5l & Vol. III §D.7):
Given `ℱ : Finset (Finset U)`, `J : Finset U` (`|J| = k`), `O : ForcedInclusionOracle ℱ w β`,
and `h := forcedInclusionOrder k ρ τ ℓ ε`, the global representative subfamily
`ℛ := oracleLiftedMenu O J h` invokes `O` at most `|ℋ_h| = ∑_{i=0}^h C(k, i)` times, satisfies
`ℛ ⊆ ℱ` and `|ℛ| ≤ ∑_{i=0}^h C(k, i)`, and achieves uniform `(1 + (β - 1) / d_{ρ,τ} + ε)`-`UR`
(and `OE` whenever `ℱ` is nonempty) across all `V ⊆ J` with `|V ∩ J_+| ≤ ℓ` (hence all `|V| ≤ ℓ`). -/
theorem thm4B_1_global_oracle_lifted_menu {U : Type*} [DecidableEq U]
    {w : U → ℝ} (hw : ∀ u, 0 ≤ w u)
    (ℱ : Finset (Finset U)) (J : Finset U) {k ℓ : ℕ} (hJk : J.card = k) (hℓ : 1 ≤ ℓ)
    {ρ τ β ε : ℝ}
    (hρ0 : 0 ≤ ρ) (hρ1 : ρ ≤ 1) (hτ0 : 0 ≤ τ) (hτ1 : τ ≤ 1)
    (hd_pos : 0 < effDenom ρ τ) (hβ : 1 ≤ β) (hε : 0 < ε)
    (hshare : ∀ B ∈ ℱ, setCost w (B ∩ J) ≤ ρ * setCost w B)
    (O : ForcedInclusionOracle ℱ w β) :
    let J_pos := J.filter fun u ↦ 0 < w u
    let h := forcedInclusionOrder k ρ τ ℓ ε
    let ℛ := oracleLiftedMenu O J h
    let α_lift := 1 + (β - 1) / effDenom ρ τ + ε
    h ≤ k ∧
    (heavySubsetMenu J h).card = ∑ i ∈ Finset.range (h + 1), k.choose i ∧
    (activeHeavyMenus ℱ J h).card ≤ (heavySubsetMenu J h).card ∧
    ℛ ⊆ ℱ ∧
    ℛ.card ≤ ∑ i ∈ Finset.range (h + 1), k.choose i ∧
    (∀ B ∈ ℱ, ∃ A ∈ ℛ, ∀ V ⊆ J, (V ∩ J_pos).card ≤ ℓ →
      paramCost w τ A V ≤ α_lift * paramCost w τ B V) ∧
    (ℱ.Nonempty → ℛ.Nonempty ∧
      ∀ V ⊆ J, (V ∩ J_pos).card ≤ ℓ →
        ∃ A ∈ ℛ, ∀ B ∈ ℱ, paramCost w τ A V ≤ α_lift * paramCost w τ B V) := by
  intro J_pos h ℛ α_lift
  have hhk : h ≤ k := forcedInclusionOrder_le k ρ τ ℓ ε
  have hmenu_card : (heavySubsetMenu J h).card = ∑ i ∈ Finset.range (h + 1), k.choose i :=
    heavySubsetMenu_card J hJk hhk
  have hact_le : (activeHeavyMenus ℱ J h).card ≤ (heavySubsetMenu J h).card :=
    Finset.card_filter_le _ _
  have hℛ_sub : ℛ ⊆ ℱ := by
    intro A hA
    rcases Finset.mem_image.mp hA with ⟨⟨H, hH⟩, _, rfl⟩
    exact (Finset.mem_filter.mp (O.select_mem H (activeHeavyMenus_nonempty ℱ J h hH))).1
  have hℛ_card : ℛ.card ≤ ∑ i ∈ Finset.range (h + 1), k.choose i := by
    calc ℛ.card
        ≤ (activeHeavyMenus ℱ J h).attach.card := Finset.card_image_le
      _ = (activeHeavyMenus ℱ J h).card := Finset.card_attach
      _ ≤ (heavySubsetMenu J h).card := hact_le
      _ = ∑ i ∈ Finset.range (h + 1), k.choose i := hmenu_card
  have h_ur : ∀ B ∈ ℱ, ∃ A ∈ ℛ, ∀ V ⊆ J, (V ∩ J_pos).card ≤ ℓ →
      paramCost w τ A V ≤ α_lift * paramCost w τ B V := by
    intro B hB
    rcases thm4B_1_forced_inclusion_oracle_lifting hw hρ0 hρ1 hτ0 hτ1 hd_pos hβ hε hℓ
      (hshare B hB) with ⟨H_B, hHB_sub, hreg_lo, hreg_hi, hdom⟩
    have hHB_B : H_B ⊆ B := Finset.Subset.trans hHB_sub Finset.inter_subset_left
    have hHB_J : H_B ⊆ J := Finset.Subset.trans hHB_sub
      (Finset.Subset.trans Finset.inter_subset_right (Finset.filter_subset _ J))
    have hHB_card_k : H_B.card ≤ k := hJk ▸ Finset.card_le_card hHB_J
    have hHB_card_h : H_B.card ≤ h := by
      dsimp [h]
      unfold forcedInclusionOrder
      by_cases hreg : ρ ≤ ε * effDenom ρ τ
      · simp only [hreg, ↓reduceIte]
        rw [hreg_lo hreg, Finset.card_empty]
      · simp only [hreg, ↓reduceIte]
        push Not at hreg
        have hlt_prod := hreg_hi hreg
        have hden_pos : 0 < ε * effDenom ρ τ := mul_pos hε hd_pos
        have hdiv_lt : (H_B.card : ℝ) < (ρ * (ℓ : ℝ)) / (ε * effDenom ρ τ) :=
          (lt_div_iff₀ hden_pos).mpr hlt_prod
        let c_ceil := Nat.ceil ((ρ * (ℓ : ℝ)) / (ε * effDenom ρ τ))
        have hlt_ceil_real : (H_B.card : ℝ) < (c_ceil : ℝ) :=
          lt_of_lt_of_le hdiv_lt (Nat.le_ceil _)
        have hlt_ceil : H_B.card < c_ceil := by exact_mod_cast hlt_ceil_real
        exact le_min hHB_card_k (by omega)
    have hB_in_FH : B ∈ forcedSubfamily ℱ H_B := Finset.mem_filter.mpr ⟨hB, hHB_B⟩
    have hFH_ne : (forcedSubfamily ℱ H_B).Nonempty := ⟨B, hB_in_FH⟩
    have hHB_menu : H_B ∈ heavySubsetMenu J h :=
      Finset.mem_filter.mpr ⟨Finset.mem_powerset.mpr hHB_J, hHB_card_h⟩
    have hHB_act : H_B ∈ activeHeavyMenus ℱ J h :=
      Finset.mem_filter.mpr ⟨hHB_menu, hFH_ne⟩
    let A := O.select H_B hFH_ne
    have hA_in_ℛ : A ∈ ℛ :=
      Finset.mem_image_of_mem
        (fun x : {x // x ∈ activeHeavyMenus ℱ J h} ↦ O.select x.1 (activeHeavyMenus_nonempty ℱ J h x.2))
        (Finset.mem_attach _ ⟨H_B, hHB_act⟩)
    have hHB_A : H_B ⊆ A := (Finset.mem_filter.mp (O.select_mem H_B hFH_ne)).2
    have hA_approx : setCost w A ≤ β * setCost w B := O.select_approx H_B hFH_ne B hB_in_FH
    exact ⟨A, hA_in_ℛ, hdom A hHB_A hA_approx⟩
  refine ⟨hhk, hmenu_card, hact_le, hℛ_sub, hℛ_card, h_ur, fun hℱ_ne ↦ ?_⟩
  have hℛ_ne : ℛ.Nonempty := by
    rcases hℱ_ne with ⟨B₀, hB₀⟩
    rcases h_ur B₀ hB₀ with ⟨A₀, hA₀, _⟩
    exact ⟨A₀, hA₀⟩
  refine ⟨hℛ_ne, fun V hVJ hVℓ ↦ ?_⟩
  rcases Finset.exists_min_image ℱ (fun B ↦ paramCost w τ B V) hℱ_ne with ⟨B_min, hB_min, hmin⟩
  rcases h_ur B_min hB_min with ⟨A, hA, hdom⟩
  have hα_nn : 0 ≤ α_lift := by
    dsimp [α_lift]
    have h1 : 0 ≤ (β - 1) / effDenom ρ τ := div_nonneg (by linarith) hd_pos.le
    linarith
  exact ⟨A, hA, fun B hB ↦
    le_trans (hdom V hVJ hVℓ) (mul_le_mul_of_nonneg_left (hmin B hB) hα_nn)⟩

/-- Explicit valid `β`-approximate `ForcedInclusionOracle` on the two-candidate family
`{{0, 2}, {1, 2}}` of Counterexample C43(a): selects `{0, 2}` whenever `{0, 2}` is feasible for `H`
(which holds for ALL `H ⊆ J = {2}`!), and falls back to `{1, 2}` otherwise. -/
noncomputable def c43aForcedOracle {ρ β : ℝ} (hβ : 1 < β) :
    ForcedInclusionOracle ({{0, 2}, {1, 2}} : Finset (Finset (Fin 3)))
      (fun i : Fin 3 ↦ if i.val = 0 then β - ρ else if i.val = 1 then 1 - ρ else ρ) β where
  select H _ := if H ⊆ ({0, 2} : Finset (Fin 3)) then {0, 2} else {1, 2}
  select_mem H hne := by
    by_cases hsubA : H ⊆ ({0, 2} : Finset (Fin 3))
    · simp only [hsubA, ↓reduceIte]
      exact Finset.mem_filter.mpr ⟨by simp, hsubA⟩
    · simp only [hsubA, ↓reduceIte]
      rcases hne with ⟨Y, hY⟩
      rcases Finset.mem_filter.mp hY with ⟨hYF, hHY⟩
      simp only [Finset.mem_insert, Finset.mem_singleton] at hYF
      rcases hYF with rfl | rfl
      · exact (hsubA hHY).elim
      · exact hY
  select_approx H _ X hX := by
    let w : Fin 3 → ℝ := fun i ↦ if i.val = 0 then β - ρ else if i.val = 1 then 1 - ρ else ρ
    have hcA : setCost w ({0, 2} : Finset (Fin 3)) = β := by
      rw [show ({0, 2} : Finset (Fin 3)) = insert (0 : Fin 3) {2} from rfl]
      unfold setCost
      rw [Finset.sum_insert (by decide), Finset.sum_singleton]
      dsimp [w]; ring
    have hcB : setCost w ({1, 2} : Finset (Fin 3)) = 1 := by
      rw [show ({1, 2} : Finset (Fin 3)) = insert (1 : Fin 3) {2} from rfl]
      unfold setCost
      rw [Finset.sum_insert (by decide), Finset.sum_singleton]
      dsimp [w]; ring
    rcases Finset.mem_filter.mp hX with ⟨hXF, _⟩
    simp only [Finset.mem_insert, Finset.mem_singleton] at hXF
    change setCost w (if H ⊆ ({0, 2} : Finset (Fin 3)) then {0, 2} else {1, 2}) ≤ β * setCost w X
    by_cases hsubA : H ⊆ ({0, 2} : Finset (Fin 3)) <;>
      simp only [hsubA, ↓reduceIte] <;>
      rcases hXF with rfl | rfl <;>
      simp only [hcA, hcB] <;> nlinarith

/-- Counterexample C43(a) Oracle-Menu Tightness Theorem:
Instantiating `thm4B_1_global_oracle_lifted_menu` with the valid `ForcedInclusionOracle`
`c43aForcedOracle` on `ℱ = {A, B}` (`B \ A ≠ ∅`, `(B \ A) ∩ J = ∅`, `w > 0`) produces the lifted
menu `oracleLiftedMenu = {A}` even at full inclusion order `h = |J| = 1`, attaining the exact
amplified ratio `1 + (β - 1) / d_{ρ,τ} > β` at `V = {2} ⊆ J`. -/
theorem c43a_forced_oracle_menu_amplification {ρ τ β : ℝ}
    (hρ0 : 0 < ρ) (hρ1 : ρ < 1) (hτ0 : 0 ≤ τ) (hτ1 : τ < 1) (hβ : 1 < β) :
    let w : Fin 3 → ℝ := fun i ↦ if i.val = 0 then β - ρ else if i.val = 1 then 1 - ρ else ρ
    let J : Finset (Fin 3) := {2}
    let A : Finset (Fin 3) := {0, 2}
    let B : Finset (Fin 3) := {1, 2}
    let ℱ : Finset (Finset (Fin 3)) := {A, B}
    let O : ForcedInclusionOracle ℱ w β := c43aForcedOracle hβ
    (∀ u : Fin 3, 0 < w u) ∧
    B \ A ≠ ∅ ∧ (B \ A) ∩ J = ∅ ∧
    oracleLiftedMenu O J 1 = {A} ∧
    paramCost w τ A J / paramCost w τ B J = 1 + (β - 1) / effDenom ρ τ ∧
    β < 1 + (β - 1) / effDenom ρ τ := by
  intro w J A B ℱ O
  have hw_pos : ∀ u : Fin 3, 0 < w u := by
    intro u
    rcases u with ⟨v, hv⟩
    match v, hv with
    | 0, _ => dsimp [w]; linarith
    | 1, _ => dsimp [w]; linarith
    | 2, _ => dsimp [w]; linarith
    | n + 3, hv => omega
  have htight := c43a_private_slack_amplification_tight hρ0 hρ1 hτ0 hτ1 hβ
  have hmenu_eq : oracleLiftedMenu O J 1 = {A} := by
    ext X
    rw [mem_oracleLiftedMenu_iff_query, Finset.mem_singleton]
    constructor
    · rintro ⟨H, hH, hq⟩
      have hHJ : H ⊆ ({2} : Finset (Fin 3)) :=
        Finset.mem_powerset.mp (Finset.mem_filter.mp hH).1
      have hHA : H ⊆ A := Finset.Subset.trans hHJ (by decide)
      have hA_in : A ∈ forcedSubfamily ℱ H :=
        Finset.mem_filter.mpr ⟨by simp [ℱ, A], hHA⟩
      have hne : (forcedSubfamily ℱ H).Nonempty := ⟨A, hA_in⟩
      unfold ForcedInclusionOracle.query at hq
      simp only [hne, ↓reduceDIte, Option.some.injEq] at hq
      rw [← hq]
      simp [O, c43aForcedOracle, hHA, A]
    · rintro rfl
      have hJ_menu : J ∈ heavySubsetMenu J 1 := by
        simp [heavySubsetMenu, J]
      have hJA : J ⊆ A := by decide
      have hne : (forcedSubfamily ℱ J).Nonempty :=
        ⟨A, Finset.mem_filter.mpr ⟨by simp [ℱ, A], hJA⟩⟩
      refine ⟨J, hJ_menu, ?_⟩
      unfold ForcedInclusionOracle.query
      simp only [hne, ↓reduceDIte, Option.some.injEq]
      simp [O, c43aForcedOracle, hJA, A]
  exact ⟨hw_pos, htight.1, htight.2.1, hmenu_eq, htight.2.2.2.2.2.1, htight.2.2.2.2.2.2⟩

/-- An exact forced-inclusion oracle cannot recover a more expensive candidate if the
cheaper candidate contains the entire shared interface.  Increasing the shared-inclusion
depth cannot distinguish private components.  This is why C43(a) concerns approximate
oracle slack, rather than failure of a depth-zero exact oracle repaired at depth one. -/
theorem exact_oracle_private_dominance {U : Type*} [DecidableEq U]
    {w : U → ℝ} {A B J : Finset U} (hJB : J ⊆ B)
    (hcost : setCost w B < setCost w A)
    (O : ForcedInclusionOracle ({A, B} : Finset (Finset U)) w 1) (h : ℕ) :
    oracleLiftedMenu O J h = {B} := by
  have hquery : ∀ H ⊆ J, O.query H = some B := by
    intro H hHJ
    have hB : B ∈ forcedSubfamily ({A, B} : Finset (Finset U)) H :=
      Finset.mem_filter.mpr ⟨by simp, hHJ.trans hJB⟩
    have hne : (forcedSubfamily ({A, B} : Finset (Finset U)) H).Nonempty := ⟨B, hB⟩
    have hmem := (Finset.mem_filter.mp (O.select_mem H hne)).1
    have hmin := O.select_approx H hne B hB
    simp only [one_mul] at hmin
    have hsel : O.select H hne = B := by
      simp only [Finset.mem_insert, Finset.mem_singleton] at hmem
      rcases hmem with ha | hb
      · rw [ha] at hmin
        exact (not_le_of_gt hcost hmin).elim
      · exact hb
    simp [ForcedInclusionOracle.query, hne, hsel]
  ext X
  rw [mem_oracleLiftedMenu_iff_query, Finset.mem_singleton]
  constructor
  · rintro ⟨H, hH, hx⟩
    rw [hquery H (Finset.mem_powerset.mp (Finset.mem_filter.mp hH).1)] at hx
    exact (Option.some.inj hx).symm
  · rintro rfl
    exact ⟨∅, by simp [heavySubsetMenu], hquery ∅ (Finset.empty_subset _)⟩

/-- In the actual C43(a) instance, every exact oracle produces the cheaper `B` at
every inclusion depth.  The shared sets coincide although the private parts differ. -/
theorem c43a_exact_oracle_all_depths {ρ β : ℝ} (hβ : 1 < β) (h : ℕ) :
    let w : Fin 3 → ℝ := fun i ↦ if i.val = 0 then β - ρ else if i.val = 1 then 1 - ρ else ρ
    let A : Finset (Fin 3) := {0, 2}
    let B : Finset (Fin 3) := {1, 2}
    let J : Finset (Fin 3) := {2}
    A ∩ J = B ∩ J ∧ B \ A ≠ ∅ ∧
      ∀ O : ForcedInclusionOracle ({A, B} : Finset (Finset (Fin 3))) w 1,
        oracleLiftedMenu O J h = {B} := by
  intro w A B J
  refine ⟨by decide, by decide, fun O ↦ ?_⟩
  apply exact_oracle_private_dominance (by decide : J ⊆ B) _ O h
  have hcA : setCost w A = β := by
    simp [setCost, A, w]
  have hcB : setCost w B = 1 := by
    simp [setCost, B, w]
  rwa [hcA, hcB]

/-- Multiplicative approximation respects a hard capacity when the original optimum has
the corresponding slack.  Approximation alone does not supply this guard (C31(b)). -/
theorem cor4a_approximate_representative_capacity {U : Type*} [DecidableEq U]
    (w : U → ℝ) (ℛ : Finset (Finset U)) (B_star V : Finset U) (ε B_cap : ℝ)
    (hrep : ∃ A ∈ ℛ,
      setCost w (A ∪ V) ≤ (1 + ε) * setCost w (B_star ∪ V))
    (hguard : (1 + ε) * setCost w (B_star ∪ V) ≤ B_cap) :
    ∃ A ∈ ℛ, setCost w (A ∪ V) ≤ B_cap := by
  rcases hrep with ⟨A, hA, hcost⟩
  exact ⟨A, hA, hcost.trans hguard⟩

/-- The finite-distribution form of envelope approximation: one representative for each
candidate, uniform over contexts, implies the expected minimum-cost inequality.  The
probability masses are arbitrary nonnegative reals summing to one, not a uniform sample. -/
theorem prop4_2_expected_paramCost_minimum {U : Type*} [DecidableEq U]
    (w : U → ℝ) (τ α : ℝ)
    (ℱ ℛ : Finset (Finset U)) (hℱ : ℱ.Nonempty) (hℛ : ℛ.Nonempty)
    (contexts : Finset (Finset U)) (p : Finset U → ℝ)
    (hp : ∀ V ∈ contexts, 0 ≤ p V) (_hmass : ∑ V ∈ contexts, p V = 1)
    (hrep : ∀ B ∈ ℱ, ∃ A ∈ ℛ, ∀ V ∈ contexts,
      paramCost w τ A V ≤ α * paramCost w τ B V) :
    (∑ V ∈ contexts, p V * ℛ.inf' hℛ (fun A ↦ paramCost w τ A V)) ≤
      α * ∑ V ∈ contexts, p V * ℱ.inf' hℱ (fun B ↦ paramCost w τ B V) := by
  rw [Finset.mul_sum]
  apply Finset.sum_le_sum
  intro V hV
  rcases Finset.exists_mem_eq_inf' hℱ (fun B ↦ paramCost w τ B V) with ⟨B, hB, hmin⟩
  rcases hrep B hB with ⟨A, hA, hdom⟩
  have hpoint : ℛ.inf' hℛ (fun A ↦ paramCost w τ A V) ≤
      α * ℱ.inf' hℱ (fun B ↦ paramCost w τ B V) := by
    rw [hmin]
    exact (Finset.inf'_le (fun A ↦ paramCost w τ A V) hA).trans (hdom V hV)
  calc p V * ℛ.inf' hℛ (fun A ↦ paramCost w τ A V)
      ≤ p V * (α * ℱ.inf' hℱ (fun B ↦ paramCost w τ B V)) :=
        mul_le_mul_of_nonneg_left hpoint (hp V hV)
    _ = α * (p V * ℱ.inf' hℱ (fun B ↦ paramCost w τ B V)) := by ring

/-- Only strictly positive shared weights affect costs or forced-inclusion queries. -/
noncomputable def posWeightShareable {U : Type*} [DecidableEq U] (w : U → ℝ) (J : Finset U) : Finset U :=
  J.filter fun u ↦ 0 < w u

/-- Truncated insertion enumeration: the recursive menu is computed once and only
subsets with room for one more element are extended. No powerset is constructed. -/
def boundedSubsetsList {U : Type*} [DecidableEq U] : List U → ℕ → Finset (Finset U)
  | [], _ => {∅}
  | a :: rest, h =>
      let menu := boundedSubsetsList rest h
      menu ∪ (menu.filter fun H ↦ H.card < h).image (insert a)

noncomputable def boundedSubsetsOf {U : Type*} [DecidableEq U] (S : Finset U) (h : ℕ) : Finset (Finset U) :=
  boundedSubsetsList S.toList h

theorem mem_boundedSubsetsList {U : Type*} [DecidableEq U]
    (xs : List U) (h : ℕ) (H : Finset U) :
    H ∈ boundedSubsetsList xs h ↔ H ⊆ xs.toFinset ∧ H.card ≤ h := by
  induction xs generalizing H with
  | nil =>
    simp [boundedSubsetsList]
    rintro rfl
    simp
  | cons a xs ih =>
    simp only [boundedSubsetsList, Finset.mem_union, Finset.mem_image, Finset.mem_filter]
    constructor
    · rintro (hH | ⟨G, ⟨hG, hGh⟩, rfl⟩)
      · exact ⟨(ih H).mp hH |>.1.trans (by simp), (ih H).mp hH |>.2⟩
      · refine ⟨?_, (Finset.card_insert_le a G).trans (by omega)⟩
        simpa using Finset.insert_subset_insert a ((ih G).mp hG).1
    · rintro ⟨hH, hcard⟩
      by_cases ha : a ∈ H
      · right
        refine ⟨H.erase a, ⟨(ih _).mpr ⟨?_, ?_⟩, ?_⟩, Finset.insert_erase ha⟩
        · intro u hu
          have hm := hH (Finset.mem_of_mem_erase hu)
          simpa [Finset.mem_erase.mp hu |>.1] using hm
        · exact (Finset.card_erase_le).trans hcard
        · have hc := Finset.card_erase_of_mem ha
          have hp := Finset.card_pos.mpr ⟨a, ha⟩
          omega
      · left
        apply (ih H).mpr
        refine ⟨?_, hcard⟩
        intro u hu
        have hm := hH hu
        have hua : u ≠ a := fun heq ↦ ha (heq ▸ hu)
        simpa [hua] using hm

theorem boundedSubsetsOf_eq_heavySubsetMenu {U : Type*} [DecidableEq U]
    (S : Finset U) (h : ℕ) : boundedSubsetsOf S h = heavySubsetMenu S h := by
  ext H
  simp [boundedSubsetsOf, mem_boundedSubsetsList, heavySubsetMenu]

theorem boundedSubsetsOf_card {U : Type*} [DecidableEq U]
    (S : Finset U) {h : ℕ} (hh : h ≤ S.card) :
    (boundedSubsetsOf S h).card = ∑ i ∈ Finset.range (h + 1), S.card.choose i := by
  rw [boundedSubsetsOf_eq_heavySubsetMenu]
  exact heavySubsetMenu_card S rfl hh

theorem setCost_inter_posWeightShareable {U : Type*} [DecidableEq U]
    {w : U → ℝ} (hw : ∀ u, 0 ≤ w u) (B J : Finset U) :
    setCost w (B ∩ posWeightShareable w J) = setCost w (B ∩ J) := by
  apply Finset.sum_subset
  · exact Finset.inter_subset_inter_left (Finset.filter_subset _ _)
  · intro u hu hnot
    have hzero : ¬ 0 < w u := by
      intro hp
      exact hnot (Finset.mem_inter.mpr ⟨(Finset.mem_inter.mp hu).1,
        Finset.mem_filter.mpr ⟨(Finset.mem_inter.mp hu).2, hp⟩⟩)
    exact le_antisymm (le_of_not_gt hzero) (hw u)

theorem paramCost_inter_posWeightShareable {U : Type*} [DecidableEq U]
    {w : U → ℝ} (hw : ∀ u, 0 ≤ w u) (τ : ℝ) (X : Finset U) {V J : Finset U}
    (hVJ : V ⊆ J) :
    paramCost w τ X (V ∩ posWeightShareable w J) = paramCost w τ X V := by
  have hV : setCost w (V ∩ posWeightShareable w J) = setCost w V := by
    rw [setCost_inter_posWeightShareable hw, Finset.inter_eq_left.mpr hVJ]
  have hX : setCost w (X ∩ (V ∩ posWeightShareable w J)) = setCost w (X ∩ V) := by
    rw [← Finset.inter_assoc, setCost_inter_posWeightShareable hw]
    rw [Finset.inter_eq_left.mpr (Finset.inter_subset_right.trans hVJ)]
  rw [paramCost_eq_sub_inter, paramCost_eq_sub_inter, hV, hX]

/-- Positive-weight enumeration has exact `k_+` call count and the original UR/OE
guarantees for contexts containing arbitrarily many zero-weight shared elements. -/
theorem thm4B_1_positive_shareable_oracle_lifted_menu {U : Type*} [DecidableEq U]
    {w : U → ℝ} (hw : ∀ u, 0 ≤ w u)
    (ℱ : Finset (Finset U)) (J : Finset U) {ℓ : ℕ} (hℓ : 1 ≤ ℓ)
    {ρ τ β ε : ℝ} (hρ0 : 0 ≤ ρ) (hρ1 : ρ ≤ 1) (hτ0 : 0 ≤ τ) (hτ1 : τ ≤ 1)
    (hd : 0 < effDenom ρ τ) (hβ : 1 ≤ β) (hε : 0 < ε)
    (hshare : ∀ B ∈ ℱ, setCost w (B ∩ J) ≤ ρ * setCost w B)
    (O : ForcedInclusionOracle ℱ w β) :
    let J_pos := posWeightShareable w J
    let k_pos := J_pos.card
    let h_pos := forcedInclusionOrder k_pos ρ τ ℓ ε
    let run := runForcedOracleQueries O (boundedSubsetsOf J_pos h_pos).toList
    let α := 1 + (β - 1) / effDenom ρ τ + ε
    run.2 = ∑ i ∈ Finset.range (h_pos + 1), k_pos.choose i ∧ run.1 ⊆ ℱ ∧
      (∀ B ∈ ℱ, ∃ A ∈ run.1, ∀ V ⊆ J, (V ∩ J_pos).card ≤ ℓ →
        paramCost w τ A V ≤ α * paramCost w τ B V) ∧
      (ℱ.Nonempty → run.1.Nonempty ∧ ∀ V ⊆ J, (V ∩ J_pos).card ≤ ℓ →
        ∃ A ∈ run.1, ∀ B ∈ ℱ, paramCost w τ A V ≤ α * paramCost w τ B V) := by
  intro J_pos k_pos h_pos run α
  have hfilter : (J_pos.filter fun u ↦ 0 < w u) = J_pos := by
    ext u
    simp [J_pos, posWeightShareable]
  have hp := thm4B_1_global_oracle_lifted_menu hw ℱ J_pos rfl hℓ
    hρ0 hρ1 hτ0 hτ1 hd hβ hε
    (fun B hB ↦ by
      rw [setCost_inter_posWeightShareable hw]
      exact hshare B hB) O
  have hrun := recursive_forced_inclusion_menu_and_calls O J_pos
    (forcedInclusionOrder_le k_pos ρ τ ℓ ε)
  have heq : run.1 = oracleLiftedMenu O J_pos h_pos := by
    simpa [run, boundedSubsetsOf_eq_heavySubsetMenu] using hrun.1
  refine ⟨by simpa [run, boundedSubsetsOf_eq_heavySubsetMenu] using hrun.2,
    heq.symm ▸ hp.2.2.2.1, ?_, ?_⟩
  · intro B hB
    rcases hp.2.2.2.2.2.1 B hB with ⟨A, hA, hdom⟩
    refine ⟨A, heq.symm ▸ hA, fun V hVJ hVℓ ↦ ?_⟩
    have hc := hdom (V ∩ J_pos) Finset.inter_subset_right
      (by simpa [hfilter, Finset.inter_assoc] using hVℓ)
    change paramCost w τ A (V ∩ posWeightShareable w J) ≤
      α * paramCost w τ B (V ∩ posWeightShareable w J) at hc
    simpa only [paramCost_inter_posWeightShareable hw τ A hVJ,
      paramCost_inter_posWeightShareable hw τ B hVJ] using hc
  · intro hne
    rcases hp.2.2.2.2.2.2 hne with ⟨hrne, hoe⟩
    refine ⟨heq.symm ▸ hrne, fun V hVJ hVℓ ↦ ?_⟩
    rcases hoe (V ∩ J_pos) Finset.inter_subset_right
      (by simpa [hfilter, Finset.inter_assoc] using hVℓ) with ⟨A, hA, hdom⟩
    refine ⟨A, heq.symm ▸ hA, fun B hB ↦ ?_⟩
    have hc := hdom B hB
    change paramCost w τ A (V ∩ posWeightShareable w J) ≤
      α * paramCost w τ B (V ∩ posWeightShareable w J) at hc
    simpa only [paramCost_inter_posWeightShareable hw τ A hVJ,
      paramCost_inter_posWeightShareable hw τ B hVJ] using hc

/-- Arbitrary zero-weight padding leaves only two possible queries. -/
theorem positive_shareable_zero_padding_calls (N : ℕ) (ρ τ ε : ℝ) (ℓ : ℕ) :
    let w : Option (Fin N) → ℝ := fun u ↦ if u.isNone then 1 else 0
    let J : Finset (Option (Fin N)) := Finset.univ
    let O := exactMinForcedOracle ({J} : Finset (Finset (Option (Fin N)))) w
    let J_pos := posWeightShareable w J
    J_pos = {none} ∧
      (runForcedOracleQueries O
        (boundedSubsetsOf J_pos (forcedInclusionOrder J_pos.card ρ τ ℓ ε)).toList).2 ≤ 2 := by
  intro w J O J_pos
  have heq : J_pos = {none} := by
    ext u
    cases u <;> simp [J_pos, posWeightShareable, J, w]
  refine ⟨heq, ?_⟩
  rw [runForcedOracleQueries_calls, Finset.length_toList, boundedSubsetsOf_eq_heavySubsetMenu]
  calc (heavySubsetMenu J_pos _).card ≤ J_pos.powerset.card := Finset.card_filter_le _ _
    _ = 2 := by simp [heq]

end Theorem4B1

end AlayaFormal.SharedCost

end
