module

public import AlayaFormal.SharedCost.DualAndPhaseTransition
public import Mathlib.Analysis.SpecialFunctions.Pow.Real
public import Mathlib.Algebra.BigOperators.Ring.Finset
public import Mathlib.Data.Fintype.BigOperators
public import Mathlib.Data.Nat.Choose.Basic

@[expose] public section

/-!
# Shared-Source Representative Compression: Phase Transition, `UR`/`OE` Separation, and Bucketing

Formalizes Volume I §2.2 (Theorem 4(1)–(3)) and Volume III §I.4 (§D.3–§D.5):
- **Theorem 4(1)**: Unbounded reuse `α = 2` single-representative upper bound, 2D failure witness
  (Counterexample C21), exact equivalence of `(2 - δ)`-`UR` and `(2 - δ)`-`OE` on `[s]^r` with
  Hamming covering codes, exact generating function identity `∑_y 2^{matches(x,y)} = (s + 1)^r`,
  and explicit exponential lower bound `|ℛ| ≥ (4 / e)^{δ r / 2}` (Eq. 4.5).
- **Theorem 4(2)**: Fixed reuse rank `|V| ≤ ℓ` (`ℓ ≥ 1`, exact `α = 1`) exponential separation:
  `|ℱ'_UR| ≤ 2^k` upper bound, matching `2^k` lower bound at `ℓ = 1` with private slacks, pure-shared
  unit-weight `C(k, ⌊k/2⌋)` lower bound at `ℓ = 1`, and tight polynomial `OE` bounds
  `|ℱ'_OE| ≤ ∑_{i=0}^{min(k,ℓ)} C(k, i)` and `≥ C(k, ℓ)`.
- **Theorem 4(3)**: Fixed reuse rank `|V| ≤ ℓ` and positive slack `α = 1 + ε` (`ε > 0`)
  multi-dimensional joint heavy-item and `c_{j,min}` geometric bucketing `(1 + ε)`-`UR` collapse.
-/

namespace AlayaFormal.SharedCost

/-! ## Theorem 4(1): Unbounded Reuse `α = 2` Phase Transition and Hamming Covering Lower Bound -/

section Theorem4Part1

/-- Theorem 4(1a): For any nonempty finite support family, a single minimum-cost candidate `A_hat`
simultaneously achieves `α = 2` `UR` (and hence `α = 2` `OE`) across all `V ⊆ J`. -/
theorem thm4_1_alpha_two_single_rep {U : Type*} [DecidableEq U]
    {w : U → ℝ} (hw : ∀ u, 0 ≤ w u) {A_hat B V : Finset U}
    (hmin : setCost w A_hat ≤ setCost w B) :
    setCost w (A_hat ∪ V) ≤ 2 * setCost w (B ∪ V) := by
  have hun := setCost_union_add_inter w A_hat V
  have hinter_nn : 0 ≤ setCost w (A_hat ∩ V) := setCost_nonneg hw _
  have hB_le : setCost w B ≤ setCost w (B ∪ V) := setCost_mono hw Finset.subset_union_left
  have hV_le : setCost w V ≤ setCost w (B ∪ V) := setCost_mono hw Finset.subset_union_right
  linarith

/-- Counterexample C21: The single-representative `α = 2` property fails for `d_cost = 2` vector costs. -/
theorem c21_two_dim_no_single_two_approx :
    let cA : Fin 2 → ℝ := fun j ↦ if j.val = 0 then 1 else 10
    let cB : Fin 2 → ℝ := fun j ↦ if j.val = 0 then 10 else 1
    ¬ ((∀ j, cA j ≤ 2 * cB j) ∨ (∀ j, cB j ≤ 2 * cA j)) := by
  intro cA cB
  rintro (hA | hB)
  · have := hA 1; dsimp [cA, cB] at this; norm_num at this
  · have := hB 0; dsimp [cA, cB] at this; norm_num at this

/-- Number of matching block coordinates `|{q | y_q = x_q}|` between words `x, y ∈ [s]^r`. -/
def hammingMatches {r s : ℕ} (x y : Fin r → Fin s) : ℕ :=
  (Finset.univ.filter fun q : Fin r ↦ y q = x q).card

/-- Disjoint-block subset embedding `wordSet(x) = {(q, x_q) : q ∈ Fin r} ⊆ Fin r × Fin s`. -/
def wordSet {r s : ℕ} (x : Fin r → Fin s) : Finset (Fin r × Fin s) :=
  Finset.univ.image fun q : Fin r ↦ (q, x q)

theorem wordSet_card {r s : ℕ} (x : Fin r → Fin s) :
    (wordSet x).card = r := by
  unfold wordSet
  have hinj : Set.InjOn (fun q : Fin r ↦ (q, x q)) ↑(Finset.univ : Finset (Fin r)) :=
    fun _ _ _ _ h ↦ (Prod.mk.inj h).1
  rw [Finset.card_image_of_injOn hinj, Finset.card_univ, Fintype.card_fin]

theorem wordSet_inter_card {r s : ℕ} (x y : Fin r → Fin s) :
    (wordSet x ∩ wordSet y).card = hammingMatches x y := by
  have heq : wordSet x ∩ wordSet y =
      (Finset.univ.filter fun q : Fin r ↦ y q = x q).image (fun q ↦ (q, x q)) := by
    ext ⟨q, a⟩
    simp only [wordSet, Finset.mem_inter, Finset.mem_image, Finset.mem_univ, true_and,
      Finset.mem_filter, Prod.mk.injEq]
    constructor
    · rintro ⟨⟨q₁, hq₁, ha₁⟩, ⟨q₂, hq₂, hy⟩⟩
      have hq12 : q₁ = q₂ := hq₁.trans hq₂.symm
      exact ⟨q₁, by rw [hq12, hy, ← hq12, ha₁], hq₁, ha₁⟩
    · rintro ⟨q₁, hy, rfl, rfl⟩
      exact ⟨⟨q₁, rfl, rfl⟩, ⟨q₁, rfl, hy⟩⟩
  rw [heq]
  have hinj : Set.InjOn (fun q : Fin r ↦ (q, x q))
      ↑(Finset.univ.filter fun q : Fin r ↦ y q = x q) :=
    fun _ _ _ _ h ↦ (Prod.mk.inj h).1
  exact Finset.card_image_of_injOn hinj

theorem wordSet_union_card {r s : ℕ} (x y : Fin r → Fin s) :
    (wordSet x ∪ wordSet y).card + hammingMatches x y = 2 * r := by
  have hun := Finset.card_union_add_card_inter (wordSet x) (wordSet y)
  rw [wordSet_card, wordSet_card, wordSet_inter_card] at hun
  omega

/-- Exact equivalence on `[s]^r` between `(2 - δ)`-`OE` (testing at `V = wordSet y`), `(2 - δ)`-`UR`
across all `V ⊆ Fin r × Fin s`, and Hamming match covering `|(wordSet x ∩ wordSet y)| ≥ δ r`. -/
theorem thm4_1_block_ur_oe_hamming_equiv {r s : ℕ} {δ : ℝ} (_hδ0 : 0 < δ) (hδ1 : δ ≤ 1)
    (ℛ : Finset (Fin r → Fin s)) :
    ((∀ y : Fin r → Fin s, ∃ x ∈ ℛ,
        ∀ V : Finset (Fin r × Fin s),
          ((wordSet x ∪ V).card : ℝ) ≤ (2 - δ) * ((wordSet y ∪ V).card : ℝ)) ↔
      (∀ y : Fin r → Fin s, ∃ x ∈ ℛ, δ * (r : ℝ) ≤ (hammingMatches x y : ℝ))) ∧
    ((∀ y : Fin r → Fin s, ∃ x ∈ ℛ,
        ((wordSet x ∪ wordSet y).card : ℝ) ≤ (2 - δ) * (r : ℝ)) ↔
      (∀ y : Fin r → Fin s, ∃ x ∈ ℛ, δ * (r : ℝ) ≤ (hammingMatches x y : ℝ))) := by
  have h_pair : ∀ x y : Fin r → Fin s,
      (((wordSet x ∪ wordSet y).card : ℝ) ≤ (2 - δ) * (r : ℝ)) ↔
        δ * (r : ℝ) ≤ (hammingMatches x y : ℝ) := by
    intro x y
    have hun : ((wordSet x ∪ wordSet y).card : ℝ) + (hammingMatches x y : ℝ) = 2 * (r : ℝ) := by
      exact_mod_cast wordSet_union_card x y
    constructor <;> intro h <;> linarith
  refine ⟨⟨?_, ?_⟩, ⟨fun h y ↦ ?_, fun h y ↦ ?_⟩⟩
  · intro hur y
    rcases hur y with ⟨x, hx, hdom⟩
    have hspec := hdom (wordSet y)
    rw [Finset.union_idempotent, wordSet_card] at hspec
    exact ⟨x, hx, (h_pair x y).mp hspec⟩
  · intro hcov y
    rcases hcov y with ⟨x, hx, hmatch⟩
    refine ⟨x, hx, fun V ↦ ?_⟩
    have hsub_u : wordSet x ∪ V ⊆ (wordSet y ∪ V) ∪ (wordSet x \ wordSet y) := by
      intro u hu
      simp only [Finset.mem_union, Finset.mem_sdiff] at hu ⊢
      by_cases hy : u ∈ wordSet y <;> tauto
    have hcard_u : ((wordSet x ∪ V).card : ℝ) ≤
        ((wordSet y ∪ V).card : ℝ) + ((wordSet x \ wordSet y).card : ℝ) := by
      have h1 := le_trans (Finset.card_le_card hsub_u) (Finset.card_union_le _ _)
      exact_mod_cast h1
    have hsdiff : ((wordSet x \ wordSet y).card : ℝ) + (hammingMatches x y : ℝ) = (r : ℝ) := by
      have hs := Finset.card_sdiff_add_card_inter (wordSet x) (wordSet y)
      rw [wordSet_inter_card, wordSet_card] at hs
      exact_mod_cast hs
    have hr_le : (r : ℝ) ≤ ((wordSet y ∪ V).card : ℝ) := by
      have h2 : r ≤ (wordSet y ∪ V).card :=
        calc r = (wordSet y).card := (wordSet_card y).symm
          _ ≤ (wordSet y ∪ V).card := Finset.card_le_card Finset.subset_union_left
      exact_mod_cast h2
    have h1mδ : 0 ≤ 1 - δ := by linarith
    have hmul : (1 - δ) * (r : ℝ) ≤ (1 - δ) * ((wordSet y ∪ V).card : ℝ) :=
      mul_le_mul_of_nonneg_left hr_le h1mδ
    linarith
  · rcases h y with ⟨x, hx, hle⟩
    exact ⟨x, hx, (h_pair x y).mp hle⟩
  · rcases h y with ⟨x, hx, hge⟩
    exact ⟨x, hx, (h_pair x y).mpr hge⟩

/-- Exact finite generating function identity `∑_{y ∈ [s]^r} 2^{matches(x, y)} = (s + 1)^r`
(Vol. I Eq. 4.5i & Vol. III §D.7). -/
theorem generating_fn_hammingMatches {r s : ℕ} (x : Fin r → Fin s) :
    (∑ y : Fin r → Fin s, (2 : ℕ) ^ hammingMatches x y) = (s + 1) ^ r := by
  have hterm : ∀ y : Fin r → Fin s,
      (2 : ℕ) ^ hammingMatches x y = ∏ q : Fin r, (1 + if y q = x q then (1 : ℕ) else 0) := by
    intro y
    have hrew : (fun q : Fin r ↦ (1 : ℕ) + if y q = x q then 1 else 0) =
        (fun q : Fin r ↦ if y q = x q then (2 : ℕ) else 1) := by
      funext q; split_ifs <;> rfl
    rw [hrew, Finset.prod_ite, Finset.prod_const, Finset.prod_const_one, mul_one]
    rfl
  simp_rw [hterm]
  rw [← Fintype.prod_sum (fun (q : Fin r) (a : Fin s) ↦ (1 : ℕ) + if a = x q then 1 else 0)]
  have dinner : ∀ q : Fin r,
      (∑ a : Fin s, (1 + if a = x q then (1 : ℕ) else 0)) = s + 1 := by
    intro q
    have h1 : (∑ a : Fin s, if a = x q then (1 : ℕ) else 0) = 1 := by
      rw [Finset.sum_ite, Finset.sum_const_zero, add_zero, Finset.sum_const, smul_eq_mul, mul_one]
      have hflt : (Finset.univ.filter fun a : Fin s ↦ a = x q) = {x q} := by
        ext a; simp only [Finset.mem_filter, Finset.mem_univ, true_and, Finset.mem_singleton]
      rw [hflt, Finset.card_singleton]
    rw [Finset.sum_add_distrib, Finset.sum_const, Finset.card_univ, Fintype.card_fin, smul_eq_mul,
      mul_one, h1]
  simp_rw [dinner]
  rw [Finset.prod_const, Finset.card_univ, Fintype.card_fin]

/-- Exact integer covering lower bound `s^r * 2^m ≤ |ℛ| * (s + 1)^r` for any `m`-match cover `ℛ ⊆ [s]^r`. -/
theorem hamming_cover_nat_lower_bound {r s m : ℕ} (ℛ : Finset (Fin r → Fin s))
    (hcov : ∀ y : Fin r → Fin s, ∃ x ∈ ℛ, m ≤ hammingMatches x y) :
    s ^ r * 2 ^ m ≤ ℛ.card * (s + 1) ^ r := by
  let ball (x : Fin r → Fin s) : Finset (Fin r → Fin s) :=
    Finset.univ.filter fun y ↦ m ≤ hammingMatches x y
  have hball_bound : ∀ x : Fin r → Fin s, (ball x).card * 2 ^ m ≤ (s + 1) ^ r := by
    intro x
    calc (ball x).card * 2 ^ m
        = ∑ _y ∈ ball x, 2 ^ m := by rw [Finset.sum_const, smul_eq_mul]
      _ ≤ ∑ y ∈ ball x, 2 ^ hammingMatches x y := by
          refine Finset.sum_le_sum fun y hy ↦ ?_
          exact Nat.pow_le_pow_right (by norm_num) (Finset.mem_filter.mp hy).2
      _ ≤ ∑ y : Fin r → Fin s, 2 ^ hammingMatches x y :=
          Finset.sum_le_univ_sum_of_nonneg fun _ ↦ Nat.zero_le _
      _ = (s + 1) ^ r := generating_fn_hammingMatches x
  have huniv_sub : (Finset.univ : Finset (Fin r → Fin s)) ⊆ ℛ.biUnion ball := by
    intro y _
    rcases hcov y with ⟨x, hx, hm⟩
    exact Finset.mem_biUnion.mpr ⟨x, hx, Finset.mem_filter.mpr ⟨Finset.mem_univ y, hm⟩⟩
  have hsr : s ^ r ≤ ∑ x ∈ ℛ, (ball x).card := by
    have hcard_univ : (Finset.univ : Finset (Fin r → Fin s)).card = s ^ r := by
      simp [Finset.card_univ]
    rw [← hcard_univ]
    exact le_trans (Finset.card_le_card huniv_sub) Finset.card_biUnion_le
  calc s ^ r * 2 ^ m
      ≤ (∑ x ∈ ℛ, (ball x).card) * 2 ^ m := Nat.mul_le_mul_right _ hsr
    _ = ∑ x ∈ ℛ, (ball x).card * 2 ^ m := Finset.sum_mul _ _ _
    _ ≤ ∑ _x ∈ ℛ, (s + 1) ^ r := Finset.sum_le_sum fun x _ ↦ hball_bound x
    _ = ℛ.card * (s + 1) ^ r := by rw [Finset.sum_const, smul_eq_mul]

/-- Theorem 4(1b) & Theorem 4A(2) analytical exponential bound (Vol. I Eqs. 4.5 & 4.5i):
Whenever `1 ≤ s`, `2 / ζ ≤ s` (`ζ > 0`), `ζ * r ≤ m`, and `ℛ` covers `[s]^r` within `m` matches,
`|ℛ| ≥ (4 / e)^{ζ r / 2}`. -/
theorem hamming_cover_exp_lower_bound {r s m : ℕ} {ζ : ℝ}
    (hs : 1 ≤ s) (hζ : 0 < ζ) (hs_ge : 2 / ζ ≤ (s : ℝ)) (hm : ζ * (r : ℝ) ≤ (m : ℝ))
    (ℛ : Finset (Fin r → Fin s))
    (hcov : ∀ y : Fin r → Fin s, ∃ x ∈ ℛ, m ≤ hammingMatches x y) :
    (4 / Real.exp 1) ^ (ζ * (r : ℝ) / 2) ≤ (ℛ.card : ℝ) := by
  have hs_pos : (0 : ℝ) < (s : ℝ) := by positivity
  have hnat : ((s : ℝ) ^ r) * ((2 : ℝ) ^ m) ≤ (ℛ.card : ℝ) * (((s : ℝ) + 1) ^ r) := by
    exact_mod_cast hamming_cover_nat_lower_bound ℛ hcov
  have h1_over_s : 1 / (s : ℝ) ≤ ζ / 2 := by
    have hmul : 2 ≤ (s : ℝ) * ζ := (div_le_iff₀ hζ).mp hs_ge
    rw [div_le_div_iff₀ hs_pos (by norm_num : (0 : ℝ) < 2)]
    linarith
  have h_base_le : ((s : ℝ) + 1) / (s : ℝ) ≤ Real.exp (ζ / 2) := by
    have hsplit : ((s : ℝ) + 1) / (s : ℝ) = 1 + 1 / (s : ℝ) := by field_simp
    rw [hsplit]
    exact le_trans (by linarith) (Real.add_one_le_exp (ζ / 2))
  have h_pow_exp : (((s : ℝ) + 1) / (s : ℝ)) ^ r ≤ (Real.exp 1) ^ (ζ * (r : ℝ) / 2) := by
    have hp : (((s : ℝ) + 1) / (s : ℝ)) ^ r ≤ (Real.exp (ζ / 2)) ^ r :=
      pow_le_pow_left₀ (by positivity) h_base_le r
    have hexp_mul : (Real.exp (ζ / 2)) ^ r = Real.exp (ζ * (r : ℝ) / 2) := by
      rw [← Real.exp_nat_mul]
      congr 1; ring
    rw [hexp_mul, ← Real.exp_one_rpow] at hp
    exact hp
  have h_pow4 : (4 : ℝ) ^ (ζ * (r : ℝ) / 2) ≤ (2 : ℝ) ^ m := by
    have h4_eq : (4 : ℝ) ^ (ζ * (r : ℝ) / 2) = (2 : ℝ) ^ (ζ * (r : ℝ)) := by
      have h4 : (4 : ℝ) = (2 : ℝ) ^ (2 : ℝ) := by norm_num
      rw [h4, ← Real.rpow_mul (by norm_num)]
      congr 1; ring
    rw [h4_eq, ← Real.rpow_natCast (2 : ℝ) m]
    exact Real.rpow_le_rpow_of_exponent_le (by norm_num) hm
  have hdiv_ineq : (2 : ℝ) ^ m ≤ (ℛ.card : ℝ) * (((s : ℝ) + 1) / (s : ℝ)) ^ r := by
    rw [div_pow]
    have hsr_pos : (0 : ℝ) < (s : ℝ) ^ r := pow_pos hs_pos r
    rw [mul_div_assoc', le_div_iff₀ hsr_pos]
    linarith
  have h_comb : (4 : ℝ) ^ (ζ * (r : ℝ) / 2) ≤
      (ℛ.card : ℝ) * (Real.exp 1) ^ (ζ * (r : ℝ) / 2) := by
    calc (4 : ℝ) ^ (ζ * (r : ℝ) / 2)
        ≤ (2 : ℝ) ^ m := h_pow4
      _ ≤ (ℛ.card : ℝ) * (((s : ℝ) + 1) / (s : ℝ)) ^ r := hdiv_ineq
      _ ≤ (ℛ.card : ℝ) * (Real.exp 1) ^ (ζ * (r : ℝ) / 2) :=
          mul_le_mul_of_nonneg_left h_pow_exp (Nat.cast_nonneg _)
  have hexp_pos : (0 : ℝ) < (Real.exp 1) ^ (ζ * (r : ℝ) / 2) :=
    Real.rpow_pos_of_pos (Real.exp_pos 1) _
  rw [Real.div_rpow (by norm_num) (le_of_lt (Real.exp_pos 1)), div_le_iff₀ hexp_pos]
  exact h_comb

end Theorem4Part1

/-! ## Theorem 4(2): Fixed Reuse Rank `|V| ≤ ℓ` Exponential `UR` vs Polynomial `OE` Separation -/

section Theorem4Part2

/-- Theorem 4(2a), `2^k` Exact `UR` Upper Bound:
Partitioning `ℱ` by positive-weight shared trace `S = B ∩ J_+` (`|J_+| = k`) and retaining one
minimum-cost representative per nonempty trace yields an exact `α = 1` `UR` subfamily of size `≤ 2^k`. -/
theorem thm4_2_exact_ur_upper_bound {U : Type*} [DecidableEq U]
    {w : U → ℝ} (hw : ∀ u, 0 ≤ w u) (ℱ : Finset (Finset U)) (J : Finset U) :
    let J_pos := J.filter fun u ↦ 0 < w u
    ∃ ℱ' ⊆ ℱ, ℱ'.card ≤ 2 ^ J_pos.card ∧
      ∀ B ∈ ℱ, ∃ A ∈ ℱ', ∀ V ⊆ J, setCost w (A ∪ V) ≤ setCost w (B ∪ V) := by
  intro J_pos
  classical
  let traces : Finset (Finset U) := ℱ.image (· ∩ J_pos)
  have htr_sub : traces ⊆ J_pos.powerset := by
    intro S hS
    rcases Finset.mem_image.mp hS with ⟨B, _, rfl⟩
    exact Finset.mem_powerset.mpr Finset.inter_subset_right
  have hex_rep : ∀ S ∈ traces, ∃ A ∈ ℱ, A ∩ J_pos = S ∧
      ∀ B ∈ ℱ, B ∩ J_pos = S → setCost w A ≤ setCost w B := by
    intro S hS
    let bucket := ℱ.filter fun B ↦ B ∩ J_pos = S
    have hb_ne : bucket.Nonempty := by
      rcases Finset.mem_image.mp hS with ⟨B, hB, rfl⟩
      exact ⟨B, Finset.mem_filter.mpr ⟨hB, rfl⟩⟩
    rcases Finset.exists_min_image bucket (setCost w) hb_ne with ⟨A, hA, hmin⟩
    rcases Finset.mem_filter.mp hA with ⟨hAF, hAS⟩
    exact ⟨A, hAF, hAS, fun B hBF hBS ↦ hmin B (Finset.mem_filter.mpr ⟨hBF, hBS⟩)⟩
  choose rep hrep_mem hrep_trace hrep_min using hex_rep
  let ℱ' : Finset (Finset U) := traces.attach.image fun x ↦ rep x.1 x.2
  refine ⟨ℱ', ?_, ?_, ?_⟩
  · intro A hA
    rcases Finset.mem_image.mp hA with ⟨⟨S, hS⟩, _, rfl⟩
    exact hrep_mem S hS
  · calc ℱ'.card
        ≤ traces.attach.card := Finset.card_image_le
      _ = traces.card := Finset.card_attach
      _ ≤ J_pos.powerset.card := Finset.card_le_card htr_sub
      _ = 2 ^ J_pos.card := Finset.card_powerset J_pos
  · intro B hB
    let S := B ∩ J_pos
    have hS : S ∈ traces := Finset.mem_image_of_mem _ hB
    let A := rep S hS
    have hA_in : A ∈ ℱ' :=
      Finset.mem_image_of_mem (fun x : {x // x ∈ traces} ↦ rep x.1 x.2) (Finset.mem_attach _ ⟨S, hS⟩)
    refine ⟨A, hA_in, fun V hVJ ↦ ?_⟩
    have hsh_eq : ∀ X : Finset U, setCost w (X ∩ V) = setCost w ((X ∩ J_pos) ∩ V) := by
      intro X
      unfold setCost
      symm
      refine Finset.sum_subset (fun u hu ↦ by
        simp only [Finset.mem_inter] at hu ⊢; exact ⟨hu.1.1, hu.2⟩) ?_
      intro u huV hnot
      rw [Finset.mem_inter] at huV
      by_contra hne
      have hp : 0 < w u := lt_of_le_of_ne (hw u) (Ne.symm hne)
      exact hnot (Finset.mem_inter.mpr ⟨Finset.mem_inter.mpr ⟨huV.1,
        Finset.mem_filter.mpr ⟨hVJ huV.2, hp⟩⟩, huV.2⟩)
    have hA_un := setCost_union_add_inter w A V
    have hB_un := setCost_union_add_inter w B V
    have hinter_eq : setCost w (A ∩ V) = setCost w (B ∩ V) := by
      rw [hsh_eq A, hsh_eq B, hrep_trace S hS]
    have hA_le_B : setCost w A ≤ setCost w B := hrep_min S hS B hB rfl
    linarith

/-- Theorem 4(2a), Matching `2^k` Lower Bound at Rank `ℓ = 1` (with Private Cost Slacks):
Assigning each `S ⊆ Fin k` standalone cost `k + |S|/(k + 1)` and rank-1 union cost
`k + |S|/(k + 1) + |V \ S|` forces every exact `α = 1` `UR` subset `ℛ` at `|V| ≤ 1` to have `|ℛ| = 2^k`. -/
theorem thm4_2_exact_ur_pow_two_lower_bound (k : ℕ)
    (ℛ : Finset (Finset (Fin k)))
    (hur : ∀ S : Finset (Fin k), ∃ S' ∈ ℛ,
      ∀ V : Finset (Fin k), V.card ≤ 1 →
        (k : ℝ) + (S'.card : ℝ) / ((k : ℝ) + 1) + ((V \ S').card : ℝ) ≤
          (k : ℝ) + (S.card : ℝ) / ((k : ℝ) + 1) + ((V \ S).card : ℝ)) :
    ℛ.card = 2 ^ k := by
  have hall_mem : ∀ S : Finset (Fin k), S ∈ ℛ := by
    intro S
    rcases hur S with ⟨S', hS', hdom⟩
    have h0 := hdom ∅ (by simp)
    simp only [Finset.empty_sdiff, Finset.card_empty, CharP.cast_eq_zero, add_zero] at h0
    have hk1_pos : (0 : ℝ) < (k : ℝ) + 1 := by positivity
    have hcard_le_real : (S'.card : ℝ) ≤ (S.card : ℝ) := by
      have : (S'.card : ℝ) / ((k : ℝ) + 1) ≤ (S.card : ℝ) / ((k : ℝ) + 1) := by linarith
      exact (div_le_div_iff_of_pos_right hk1_pos).mp this
    have hcard_le : S'.card ≤ S.card := by exact_mod_cast hcard_le_real
    have hsub : S ⊆ S' := by
      intro u huS
      by_contra huS'
      have h1 := hdom {u} (Finset.card_singleton u).le
      have hdiff1 : ({u} \ S').card = 1 := by
        have : {u} \ S' = {u} := Finset.sdiff_eq_self_of_disjoint
          (Finset.disjoint_singleton_left.mpr huS')
        rw [this, Finset.card_singleton]
      have hdiff2 : ({u} \ S).card = 0 := by
        have : {u} \ S = ∅ := Finset.sdiff_eq_empty_iff_subset.mpr
          (Finset.singleton_subset_iff.mpr huS)
        rw [this, Finset.card_empty]
      rw [hdiff1, hdiff2] at h1
      simp only [Nat.cast_one, CharP.cast_eq_zero, add_zero] at h1
      have hS_le_k : (S.card : ℝ) ≤ (k : ℝ) := by
        have : S.card ≤ k := by simpa using S.card_le_univ
        exact_mod_cast this
      have hfrac_lt : (S.card : ℝ) / ((k : ℝ) + 1) < 1 := by
        rw [div_lt_one hk1_pos]; linarith
      have hnn : (0 : ℝ) ≤ (S'.card : ℝ) / ((k : ℝ) + 1) := by positivity
      linarith
    have heq : S' = S := (Finset.eq_of_subset_of_card_le hsub hcard_le).symm
    exact heq ▸ hS'
  have hEq : ℛ = Finset.univ := Finset.eq_univ_iff_forall.mpr hall_mem
  rw [hEq, Finset.card_univ, Fintype.card_finset, Fintype.card_fin]

/-- Theorem 4(2a), Pure-Shared Unit-Weight Lower Bound at Rank `ℓ = 1`:
On `ℱ = powersetCard m (Finset.univ : Finset (Fin k))` (in particular `m = k / 2`), any exact
`α = 1` `UR` subset `ℛ ⊆ ℱ` at `|V| ≤ 1` must retain all `C(k, m)` candidates. -/
theorem thm4_2_pure_shared_uniform_lower_bound (k m : ℕ)
    {ℛ : Finset (Finset (Fin k))}
    (hsub : ℛ ⊆ (Finset.univ : Finset (Fin k)).powersetCard m)
    (hur : ∀ B ∈ (Finset.univ : Finset (Fin k)).powersetCard m, ∃ A ∈ ℛ,
      ∀ V : Finset (Fin k), V.card ≤ 1 → (A ∪ V).card ≤ (B ∪ V).card) :
    ℛ.card = k.choose m := by
  have hEq : ℛ = (Finset.univ : Finset (Fin k)).powersetCard m := by
    refine Finset.Subset.antisymm hsub fun B hB ↦ ?_
    rcases hur B hB with ⟨A, hA, hdom⟩
    have hcardA : A.card = m := (Finset.mem_powersetCard.mp (hsub hA)).2
    have hcardB : B.card = m := (Finset.mem_powersetCard.mp hB).2
    have hBA : B ⊆ A := by
      intro u huB
      by_contra huA
      have h1 := hdom {u} (Finset.card_singleton u).le
      have hAu : (A ∪ {u}).card = m + 1 := by
        rw [Finset.union_comm, ← Finset.insert_eq, Finset.card_insert_of_notMem huA, hcardA]
      have hBu : (B ∪ {u}).card = m := by
        rw [Finset.union_eq_left.mpr (Finset.singleton_subset_iff.mpr huB), hcardB]
      omega
    have hAB_eq : A = B := (Finset.eq_of_subset_of_card_le hBA (by omega)).symm
    exact hAB_eq ▸ hA
  rw [hEq, Finset.card_powersetCard, Finset.card_univ, Fintype.card_fin]

/-- Helper lemma: cardinality of `{V ⊆ J_+ : |V| ≤ ℓ}` equals `∑_{i=0}^{min(|J_+|, ℓ)} C(|J_+|, i)`. -/
theorem card_powerset_le {U : Type*} [DecidableEq U] (J_pos : Finset U) (ℓ : ℕ) :
    (J_pos.powerset.filter fun V ↦ V.card ≤ ℓ).card =
      ∑ i ∈ Finset.range (min J_pos.card ℓ + 1), J_pos.card.choose i := by
  have hbi : (J_pos.powerset.filter fun V ↦ V.card ≤ ℓ) =
      (Finset.range (min J_pos.card ℓ + 1)).biUnion (fun i ↦ J_pos.powersetCard i) := by
    ext V
    simp only [Finset.mem_filter, Finset.mem_powerset, Finset.mem_biUnion,
      Finset.mem_range, Finset.mem_powersetCard]
    constructor
    · rintro ⟨hsub, hle⟩
      have hle_J : V.card ≤ J_pos.card := Finset.card_le_card hsub
      exact ⟨V.card, Nat.lt_succ_of_le (le_min hle_J hle), hsub, rfl⟩
    · rintro ⟨i, hi, hsub, rfl⟩
      exact ⟨hsub, le_trans (Nat.le_of_lt_succ hi) (min_le_right _ _)⟩
  have hpdisj : (↑(Finset.range (min J_pos.card ℓ + 1)) : Set ℕ).PairwiseDisjoint
      (fun i ↦ J_pos.powersetCard i) := by
    intro i _ j _ hij
    change Disjoint (J_pos.powersetCard i) (J_pos.powersetCard j)
    rw [Finset.disjoint_left]
    intro V hVi hVj
    exact hij ((Finset.mem_powersetCard.mp hVi).2.symm.trans (Finset.mem_powersetCard.mp hVj).2)
  rw [hbi, Finset.card_biUnion hpdisj]
  exact Finset.sum_congr rfl fun i _ ↦ Finset.card_powersetCard i J_pos

/-- Theorem 4(2b), Polynomial `OE` Upper Bound and Matching `C(k, ℓ)` Lower Bound:
For any fixed reuse rank `ℓ`, an exact `α = 1` `OE` subfamily exists of size
`≤ ∑_{i=0}^{min(k, ℓ)} C(k, i)`, while on `powersetCard ℓ (Fin k)` (`ℓ ≤ k`) any exact `OE`
subfamily requires at least `C(k, ℓ)` representatives. -/
theorem thm4_2_exact_oe_polynomial_tight :
    (∀ {U : Type*} [DecidableEq U] {w : U → ℝ} (_ : ∀ u, 0 ≤ w u)
      (ℱ : Finset (Finset U)) (_ : ℱ.Nonempty) (J : Finset U) (ℓ : ℕ),
      let J_pos := J.filter fun u ↦ 0 < w u
      ∃ ℱ' ⊆ ℱ, ℱ'.Nonempty ∧
        ℱ'.card ≤ ∑ i ∈ Finset.range (min J_pos.card ℓ + 1), J_pos.card.choose i ∧
        ∀ V ⊆ J, V.card ≤ ℓ →
          ∃ A ∈ ℱ', ∀ B ∈ ℱ, setCost w (A ∪ V) ≤ setCost w (B ∪ V)) ∧
    (∀ (k ℓ : ℕ) (_hℓk : ℓ ≤ k) (ℛ : Finset (Finset (Fin k))),
      ℛ ⊆ (Finset.univ : Finset (Fin k)).powersetCard ℓ →
      (∀ V : Finset (Fin k), V.card ≤ ℓ →
        ∃ A ∈ ℛ, ∀ B ∈ (Finset.univ : Finset (Fin k)).powersetCard ℓ,
          (A ∪ V).card ≤ (B ∪ V).card) →
      ℛ.card = k.choose ℓ) := by
  refine ⟨?_, ?_⟩
  · intro U _ w hw ℱ hℱ J ℓ J_pos
    classical
    let ctxs := J_pos.powerset.filter fun V ↦ V.card ≤ ℓ
    have hctx_ne : ctxs.Nonempty :=
      ⟨∅, Finset.mem_filter.mpr ⟨Finset.mem_powerset.mpr (Finset.empty_subset _), Nat.zero_le _⟩⟩
    have hex_min : ∀ V₀ ∈ ctxs, ∃ A ∈ ℱ, ∀ B ∈ ℱ, setCost w (A ∪ V₀) ≤ setCost w (B ∪ V₀) :=
      fun V₀ _ ↦ Finset.exists_min_image ℱ (fun B ↦ setCost w (B ∪ V₀)) hℱ
    choose best hbest_mem hbest_min using hex_min
    let ℱ' := ctxs.attach.image fun x ↦ best x.1 x.2
    refine ⟨ℱ', ?_, ?_, ?_, ?_⟩
    · intro A hA
      rcases Finset.mem_image.mp hA with ⟨⟨V₀, hV₀⟩, _, rfl⟩
      exact hbest_mem V₀ hV₀
    · rcases hctx_ne with ⟨V₀, hV₀⟩
      exact ⟨best V₀ hV₀, Finset.mem_image_of_mem _ (Finset.mem_attach _ ⟨V₀, hV₀⟩)⟩
    · calc ℱ'.card
          ≤ ctxs.attach.card := Finset.card_image_le
        _ = ctxs.card := Finset.card_attach
        _ = ∑ i ∈ Finset.range (min J_pos.card ℓ + 1), J_pos.card.choose i :=
            card_powerset_le J_pos ℓ
    · intro V hVJ hVℓ
      let V_pos := V ∩ J_pos
      have hVp_mem : V_pos ∈ ctxs := Finset.mem_filter.mpr
        ⟨Finset.mem_powerset.mpr Finset.inter_subset_right,
          le_trans (Finset.card_le_card Finset.inter_subset_left) hVℓ⟩
      have hshift : ∀ X : Finset U,
          setCost w (X ∪ V) = setCost w (X ∪ V_pos) + setCost w (V \ J_pos) := by
        intro X
        have hXV_eq : setCost w (X ∪ V) = setCost w (X ∪ V_pos ∪ (V \ J_pos)) := by
          congr 1; ext u
          simp only [V_pos, Finset.mem_union, Finset.mem_inter, Finset.mem_sdiff]
          by_cases hu : u ∈ J_pos <;> tauto
        rw [hXV_eq]
        have hun := setCost_union_add_inter w (X ∪ V_pos) (V \ J_pos)
        have hz : setCost w ((X ∪ V_pos) ∩ (V \ J_pos)) = 0 := by
          unfold setCost
          refine Finset.sum_eq_zero fun u hu ↦ ?_
          simp only [V_pos, J_pos, Finset.mem_inter, Finset.mem_union, Finset.mem_sdiff,
            Finset.mem_filter] at hu
          have hJ : u ∈ J := hVJ hu.2.1
          have hnotpos : ¬ 0 < w u := fun hp ↦ hu.2.2 ⟨hJ, hp⟩
          linarith [hw u]
        linarith
      refine ⟨best V_pos hVp_mem,
        Finset.mem_image_of_mem (fun x : {x // x ∈ ctxs} ↦ best x.1 x.2)
          (Finset.mem_attach _ ⟨V_pos, hVp_mem⟩), fun B hB ↦ ?_⟩
      rw [hshift, hshift]
      linarith [hbest_min V_pos hVp_mem B hB]
  · intro k ℓ _ ℛ hsub hoe
    have hEq : ℛ = (Finset.univ : Finset (Fin k)).powersetCard ℓ := by
      refine Finset.Subset.antisymm hsub fun B hB ↦ ?_
      have hcardB : B.card = ℓ := (Finset.mem_powersetCard.mp hB).2
      rcases hoe B hcardB.le with ⟨A, hA, hmin⟩
      have hcardA : A.card = ℓ := (Finset.mem_powersetCard.mp (hsub hA)).2
      have hle := hmin B hB
      rw [Finset.union_idempotent, hcardB] at hle
      have hB_sub_AU : B ⊆ A ∪ B := Finset.subset_union_right
      have hA_sub_AU : A ⊆ A ∪ B := Finset.subset_union_left
      have hle' : (A ∪ B).card ≤ A.card := by rw [hcardA]; exact hle
      have hAU_eq_A : A = A ∪ B := Finset.eq_of_subset_of_card_le hA_sub_AU hle'
      have hBA : B ⊆ A := hAU_eq_A.symm ▸ hB_sub_AU
      have hAB_eq : A = B := (Finset.eq_of_subset_of_card_le hBA (by omega)).symm
      exact hAB_eq ▸ hA
    rw [hEq, Finset.card_powersetCard, Finset.card_univ, Fintype.card_fin]

end Theorem4Part2

/-! ## Theorem 4(3): Multi-Dimensional Vector `(1 + ε)`-`UR` Heavy-Item & Geometric Bucketing -/

section Theorem4Part3

/-- Heavy shared-component subset in dimension `j` with threshold `(η / ℓ) * c_j(B)`. -/
noncomputable def heavySharedSet {U : Type*} [DecidableEq U] (w : U → ℝ) (J : Finset U)
    (η : ℝ) (ℓ : ℕ) (B : Finset U) : Finset U := by
  classical
  exact (B ∩ J).filter fun u ↦ (η / (ℓ : ℝ)) * setCost w B < w u

/-- Heavy-item cardinality bound (Vol. III §D.5): when `c(B) > 0`, `η > 0`, `ℓ ≥ 1`, any `m : ℕ`
with `1 ≤ (m : ℝ) * (η / ℓ)` strictly bounds `(heavySharedSet w J η ℓ B).card < m`. -/
theorem heavySharedSet_card_lt {U : Type*} [DecidableEq U]
    {w : U → ℝ} (hw : ∀ u, 0 ≤ w u) (J B : Finset U)
    {η : ℝ} (hη : 0 < η) {ℓ m : ℕ} (hℓ : 1 ≤ ℓ)
    (hB_pos : 0 < setCost w B) (hm : 1 ≤ (m : ℝ) * (η / (ℓ : ℝ))) :
    (heavySharedSet w J η ℓ B).card < m := by
  classical
  by_contra hge
  push Not at hge
  let H := heavySharedSet w J η ℓ B
  have hH_mem : ∀ u ∈ H, u ∈ B ∩ J ∧ (η / (ℓ : ℝ)) * setCost w B < w u := by
    intro u hu
    simpa [H, heavySharedSet] using hu
  have hH_ne : H.Nonempty := by
    have hm_pos : 0 < m := by
      by_contra hm0
      have : m = 0 := by omega
      subst this; norm_num at hm
    exact Finset.card_pos.mp (lt_of_lt_of_le hm_pos hge)
  have hsum_gt : (H.card : ℝ) * ((η / (ℓ : ℝ)) * setCost w B) < ∑ u ∈ H, w u := by
    have : ∑ _u ∈ H, ((η / (ℓ : ℝ)) * setCost w B) < ∑ u ∈ H, w u :=
      Finset.sum_lt_sum_of_nonempty hH_ne fun u hu ↦ (hH_mem u hu).2
    simpa [Finset.sum_const, nsmul_eq_mul] using this
  have hH_sub_B : H ⊆ B := fun u hu ↦ (Finset.mem_inter.mp (hH_mem u hu).1).1
  have hsum_le : (∑ u ∈ H, w u) ≤ setCost w B := setCost_mono hw hH_sub_B
  have hm_le_H : (m : ℝ) ≤ (H.card : ℝ) := by exact_mod_cast hge
  have hℓ_pos : (0 : ℝ) < (ℓ : ℝ) := by positivity
  have htheta_pos : 0 < (η / (ℓ : ℝ)) * setCost w B := by positivity
  have h1 : (m : ℝ) * ((η / (ℓ : ℝ)) * setCost w B) ≤
      (H.card : ℝ) * ((η / (ℓ : ℝ)) * setCost w B) :=
    mul_le_mul_of_nonneg_right hm_le_H htheta_pos.le
  have h2 : setCost w B ≤ (m : ℝ) * ((η / (ℓ : ℝ)) * setCost w B) := by
    calc setCost w B = 1 * setCost w B := (one_mul _).symm
      _ ≤ ((m : ℝ) * (η / (ℓ : ℝ))) * setCost w B :=
          mul_le_mul_of_nonneg_right hm hB_pos.le
      _ = (m : ℝ) * ((η / (ℓ : ℝ)) * setCost w B) := by ring
  linarith

/-- Theorem 4(3) core per-dimension `(1 + ε)`-`UR` domination lemma (Vol. III §D.5):
If candidate `A` matches `B`'s heavy shared set (`η = ε / 2`) and geometric cost bucket
(`(c B = 0 ∧ c A = 0) ∨ (0 < c B ∧ c A ≤ (1 + η) c B)`), then `c(A ∪ V) ≤ (1 + ε) c(B ∪ V)`
for every `V ⊆ J` with `|V| ≤ ℓ` (hence joint bucketing across `j = 1..d_cost` achieves
componentwise `(1 + ε)`-`UR` simultaneously in all dimensions!). -/
theorem thm4_3_joint_bucket_ur_domination {U : Type*} [DecidableEq U]
    {w : U → ℝ} (hw : ∀ u, 0 ≤ w u) {J A B V : Finset U}
    {ε : ℝ} (hε : 0 < ε) {ℓ : ℕ} (hℓ : 1 ≤ ℓ)
    (hVJ : V ⊆ J) (hVℓ : V.card ≤ ℓ)
    (h_heavy : heavySharedSet w J (ε / 2) ℓ A = heavySharedSet w J (ε / 2) ℓ B)
    (h_bucket : (setCost w B = 0 ∧ setCost w A = 0) ∨
      (0 < setCost w B ∧ setCost w A ≤ (1 + ε / 2) * setCost w B)) :
    setCost w (A ∪ V) ≤ (1 + ε) * setCost w (B ∪ V) := by
  rcases h_bucket with ⟨hB0, hA0⟩ | ⟨hB_pos, hA_le⟩
  · have hAV : setCost w (A ∪ V) = setCost w V := by
      have hun := setCost_union_add_inter w A V
      have hinter_le : setCost w (A ∩ V) ≤ setCost w A := setCost_mono hw Finset.inter_subset_left
      have hinter_nn : 0 ≤ setCost w (A ∩ V) := setCost_nonneg hw _
      linarith
    have hBV : setCost w (B ∪ V) = setCost w V := by
      have hun := setCost_union_add_inter w B V
      have hinter_le : setCost w (B ∩ V) ≤ setCost w B := setCost_mono hw Finset.inter_subset_left
      have hinter_nn : 0 ≤ setCost w (B ∩ V) := setCost_nonneg hw _
      linarith
    rw [hAV, hBV]
    have hV_nn : 0 ≤ setCost w V := setCost_nonneg hw V
    nlinarith
  · let η := ε / 2
    have hlight : ∀ u ∈ (B \ A) ∩ V, w u ≤ (η / (ℓ : ℝ)) * setCost w B := by
      intro u hu
      simp only [Finset.mem_inter, Finset.mem_sdiff] at hu
      rcases hu with ⟨⟨huB, huA⟩, huV⟩
      by_contra hgt
      push Not at hgt
      have huHB : u ∈ heavySharedSet w J η ℓ B := by
        unfold heavySharedSet
        classical
        exact Finset.mem_filter.mpr ⟨Finset.mem_inter.mpr ⟨huB, hVJ huV⟩, hgt⟩
      rw [← h_heavy] at huHB
      have huA' : u ∈ A ∩ J := by
        unfold heavySharedSet at huHB
        classical
        exact (Finset.mem_filter.mp huHB).1
      exact huA (Finset.mem_inter.mp huA').1
    have hdiff_bound : setCost w ((B \ A) ∩ V) ≤ η * setCost w B := by
      calc setCost w ((B \ A) ∩ V)
          ≤ ∑ _u ∈ (B \ A) ∩ V, ((η / (ℓ : ℝ)) * setCost w B) :=
            Finset.sum_le_sum hlight
        _ = (((B \ A) ∩ V).card : ℝ) * ((η / (ℓ : ℝ)) * setCost w B) := by
            rw [Finset.sum_const, nsmul_eq_mul]
        _ ≤ (ℓ : ℝ) * ((η / (ℓ : ℝ)) * setCost w B) := by
            have hc : (((B \ A) ∩ V).card : ℝ) ≤ (ℓ : ℝ) := by
              have : ((B \ A) ∩ V).card ≤ ℓ :=
                le_trans (Finset.card_le_card Finset.inter_subset_right) hVℓ
              exact_mod_cast this
            exact mul_le_mul_of_nonneg_right hc (by positivity)
        _ = η * setCost w B := by
            have hℓ_ne : (ℓ : ℝ) ≠ 0 := by positivity
            field_simp [hℓ_ne]
    have hA_un := setCost_union_add_inter w A V
    have hB_un := setCost_union_add_inter w B V
    have hBV_split : setCost w (B ∩ V) = setCost w ((B \ A) ∩ V) + setCost w ((A ∩ B) ∩ V) := by
      have hd : Disjoint ((B \ A) ∩ V) ((A ∩ B) ∩ V) := by
        rw [Finset.disjoint_left]
        intro u h1 h2; simp only [Finset.mem_inter, Finset.mem_sdiff] at h1 h2; tauto
      have hu : ((B \ A) ∩ V) ∪ ((A ∩ B) ∩ V) = B ∩ V := by
        ext u; simp only [Finset.mem_union, Finset.mem_inter, Finset.mem_sdiff]
        by_cases ha : u ∈ A <;> tauto
      unfold setCost
      rw [← Finset.sum_union hd, hu]
    have hAB_le_AV : setCost w ((A ∩ B) ∩ V) ≤ setCost w (A ∩ V) :=
      setCost_mono hw (Finset.inter_subset_inter_right Finset.inter_subset_left)
    have hB_le_BU : setCost w B ≤ setCost w (B ∪ V) :=
      setCost_mono hw Finset.subset_union_left
    have hεB_le : ε * setCost w B ≤ ε * setCost w (B ∪ V) :=
      mul_le_mul_of_nonneg_left hB_le_BU hε.le
    dsimp only [η] at hdiff_bound
    linarith

end Theorem4Part3

end AlayaFormal.SharedCost

end
