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

end Theorem4B1

end AlayaFormal.SharedCost

end
