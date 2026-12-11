module

public import AlayaFormal.SharedCost.DualAndPhaseTransition
public import Mathlib.Analysis.SpecialFunctions.Pow.Real
public import Mathlib.Algebra.BigOperators.Ring.Finset
public import Mathlib.Data.Fintype.BigOperators
public import Mathlib.Data.Fintype.Pi
public import Mathlib.Data.Nat.Choose.Basic
public import Mathlib.Tactic.FinCases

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

/-- Physical 2D weight realization for Counterexample C21(a) (`U = Fin 2`, `J = ∅`):
singleton candidates `{0}` and `{1}` carry 2D cost vectors `(1, K)` and `(K, 1)`. -/
def c21Weight (K : ℝ) (j : Fin 2) (u : Fin 2) : ℝ :=
  if j = u then 1 else K

/-- Candidate family `ℱ = {{0}, {1}}` of singleton physical supports for Counterexample C21(a). -/
def c21Family : Finset (Finset (Fin 2)) :=
  {{0}, {1}}

/-- Counterexample C21(a) Physical Realization (`K > 2`, catalog `K = 100`, `J = ∅`):
On singleton physical supports `{{0}, {1}}` with empty shared interface `J = ∅` and nonnegative
weights `c21Weight K ≥ 0`, no single-representative subfamily `ℛ ⊆ c21Family` (`|ℛ| ≤ 1`) can
achieve `α`-vector-`UR` for any `α < K` (in particular failing `α = 2` whenever `K > 2`, and
worsening at least one dimension by factor `100` at the catalog witness `K = 100`). -/
theorem c21a_physical_singleton_no_single_rep {K α : ℝ} (hK : 2 < K) (hα : α < K) :
    (∀ j u : Fin 2, 0 ≤ c21Weight K j u) ∧
    (setCost (c21Weight K 0) {0} = 1 ∧ setCost (c21Weight K 1) {0} = K ∧
      setCost (c21Weight K 0) {1} = K ∧ setCost (c21Weight K 1) {1} = 1) ∧
    (¬ ∃ ℛ ⊆ c21Family, ℛ.card ≤ 1 ∧
      ∀ B ∈ c21Family, ∃ A ∈ ℛ, ∀ j : Fin 2, ∀ V ⊆ (∅ : Finset (Fin 2)),
        setCost (c21Weight K j) (A ∪ V) ≤ α * setCost (c21Weight K j) (B ∪ V)) ∧
    (∀ A ∈ c21Family, ∃ B ∈ c21Family, ∃ j : Fin 2,
      setCost (c21Weight 100 j) A = 100 * setCost (c21Weight 100 j) B) := by
  have hw_nn : ∀ j u : Fin 2, 0 ≤ c21Weight K j u := by
    intro j u; unfold c21Weight; split_ifs <;> linarith
  have hc00 : setCost (c21Weight K 0) {0} = 1 := by simp [setCost, c21Weight]
  have hc10 : setCost (c21Weight K 1) {0} = K := by simp [setCost, c21Weight]
  have hc01 : setCost (c21Weight K 0) {1} = K := by simp [setCost, c21Weight]
  have hc11 : setCost (c21Weight K 1) {1} = 1 := by simp [setCost, c21Weight]
  refine ⟨hw_nn, ⟨hc00, hc10, hc01, hc11⟩, ?_, ?_⟩
  · rintro ⟨ℛ, hsub, hcard, hur⟩
    have hm0 : ({0} : Finset (Fin 2)) ∈ c21Family := by simp [c21Family]
    have hm1 : ({1} : Finset (Fin 2)) ∈ c21Family := by simp [c21Family]
    rcases hur {0} hm0 with ⟨A₀, hA₀, hdom₀⟩
    rcases hur {1} hm1 with ⟨A₁, hA₁, hdom₁⟩
    have hEq : A₀ = A₁ := Finset.card_le_one.mp hcard A₀ hA₀ A₁ hA₁
    subst hEq
    have hA₀_fam := hsub hA₀
    simp only [c21Family, Finset.mem_insert, Finset.mem_singleton] at hA₀_fam
    rcases hA₀_fam with rfl | rfl
    · have h := hdom₁ 1 ∅ (Finset.empty_subset _)
      simp only [Finset.union_empty, hc10, hc11, mul_one] at h
      linarith
    · have h := hdom₀ 0 ∅ (Finset.empty_subset _)
      simp only [Finset.union_empty, hc01, hc00, mul_one] at h
      linarith
  · intro A hA
    simp only [c21Family, Finset.mem_insert, Finset.mem_singleton] at hA
    rcases hA with rfl | rfl
    · refine ⟨{1}, by simp [c21Family], 1, ?_⟩
      simp [setCost, c21Weight]
    · refine ⟨{0}, by simp [c21Family], 0, ?_⟩
      simp [setCost, c21Weight]

/-- Upward-closed block-hitting support family `ℱ = {X ⊆ Fin r × Fin s | ∀ q, ∃ a, (q, a) ∈ X}`
representing all satisfying supports of `ψ = ⋀_{q=1}^r ⋁_{a=1}^s x_{q,a}` (Vol. I Theorem 4(1) &
Vol. III §D.3). -/
def blockHittingFamily (r s : ℕ) : Finset (Finset (Fin r × Fin s)) :=
  (Finset.univ : Finset (Fin r × Fin s)).powerset.filter fun X ↦
    ∀ q : Fin r, ∃ a : Fin s, (q, a) ∈ X

theorem wordSet_injective {r s : ℕ} :
    Function.Injective (wordSet (r := r) (s := s)) := by
  intro x y hxy
  funext q
  have hmem : (q, x q) ∈ wordSet y := hxy ▸ Finset.mem_image_of_mem _ (Finset.mem_univ q)
  rcases Finset.mem_image.mp hmem with ⟨q', _, hpair⟩
  rcases Prod.mk.inj hpair with ⟨rfl, hval⟩
  exact hval.symm

theorem wordSet_mem_blockHittingFamily {r s : ℕ} (x : Fin r → Fin s) :
    wordSet x ∈ blockHittingFamily r s := by
  refine Finset.mem_filter.mpr ⟨Finset.mem_powerset.mpr (Finset.subset_univ _), fun q ↦ ?_⟩
  exact ⟨x q, Finset.mem_image_of_mem _ (Finset.mem_univ q)⟩

/-- Transversal thinning map choosing one coordinate witness `a_q` per block `q` inside any
block-hitting support `X ∈ blockHittingFamily r s` (Vol. III §D.3). -/
noncomputable def thinWord {r s : ℕ} (X : Finset (Fin r × Fin s))
    (hX : X ∈ blockHittingFamily r s) : Fin r → Fin s :=
  fun q ↦ Classical.choose ((Finset.mem_filter.mp hX).2 q)

theorem wordSet_thinWord_subset {r s : ℕ} {X : Finset (Fin r × Fin s)}
    (hX : X ∈ blockHittingFamily r s) :
    wordSet (thinWord X hX) ⊆ X := by
  intro u hu
  rcases Finset.mem_image.mp hu with ⟨q, _, rfl⟩
  exact Classical.choose_spec ((Finset.mem_filter.mp hX).2 q)

/-- Transversal thinning of a representative subfamily `ℛ ⊆ blockHittingFamily r s` into minimal
transversal words `Finset (Fin r → Fin s)` without increasing cost or cardinality. -/
noncomputable def thinSubfamily {r s : ℕ} (ℛ : Finset (Finset (Fin r × Fin s)))
    (hℛ : ℛ ⊆ blockHittingFamily r s) : Finset (Fin r → Fin s) :=
  ℛ.attach.image fun A ↦ thinWord A.1 (hℛ A.2)

theorem thinSubfamily_card_and_cost_mono {r s : ℕ}
    {ℛ : Finset (Finset (Fin r × Fin s))} (hℛ : ℛ ⊆ blockHittingFamily r s) :
    (thinSubfamily ℛ hℛ).card ≤ ℛ.card ∧
    (((thinSubfamily ℛ hℛ).image wordSet).card = (thinSubfamily ℛ hℛ).card) ∧
    ((thinSubfamily ℛ hℛ).image wordSet ⊆ blockHittingFamily r s) ∧
    (∀ A ∈ ℛ, ∃ x ∈ thinSubfamily ℛ hℛ, wordSet x ⊆ A ∧
      ∀ (w : Fin r × Fin s → ℝ), (∀ u, 0 ≤ w u) → ∀ V : Finset (Fin r × Fin s),
        setCost w (wordSet x ∪ V) ≤ setCost w (A ∪ V) ∧
        setCost w (wordSet x \ V) ≤ setCost w (A \ V)) := by
  refine ⟨?_, Finset.card_image_of_injective _ wordSet_injective, ?_, ?_⟩
  · calc (thinSubfamily ℛ hℛ).card
        ≤ ℛ.attach.card := Finset.card_image_le
      _ = ℛ.card := Finset.card_attach
  · intro X hX
    rcases Finset.mem_image.mp hX with ⟨x, _, rfl⟩
    exact wordSet_mem_blockHittingFamily x
  · intro A hA
    refine ⟨thinWord A (hℛ hA),
      Finset.mem_image_of_mem (fun z : {z // z ∈ ℛ} ↦ thinWord z.1 (hℛ z.2))
        (Finset.mem_attach _ ⟨A, hA⟩),
      wordSet_thinWord_subset (hℛ hA), fun w hw V ↦ ⟨?_, ?_⟩⟩
    · exact setCost_mono hw (Finset.union_subset_union_left (wordSet_thinWord_subset (hℛ hA)))
    · exact setCost_mono hw (Finset.sdiff_subset_sdiff (wordSet_thinWord_subset (hℛ hA)) le_rfl)

/-- Full `α`-`UR` predicate on the upward-closed block-hitting support family across ALL `V ⊆ J`. -/
def IsBlockURSubfamily (r s : ℕ) (α : ℝ) (ℛ : Finset (Finset (Fin r × Fin s))) : Prop :=
  ℛ ⊆ blockHittingFamily r s ∧
    ∀ B ∈ blockHittingFamily r s, ∃ A ∈ ℛ, ∀ V : Finset (Fin r × Fin s),
      ((A ∪ V).card : ℝ) ≤ α * ((B ∪ V).card : ℝ)

/-- Full `α`-`OE` predicate on the upward-closed block-hitting support family across ALL `V ⊆ J`. -/
def IsBlockOESubfamily (r s : ℕ) (α : ℝ) (ℛ : Finset (Finset (Fin r × Fin s))) : Prop :=
  ℛ ⊆ blockHittingFamily r s ∧
    ∀ V : Finset (Fin r × Fin s), ∃ A ∈ ℛ, ∀ B ∈ blockHittingFamily r s,
      ((A ∪ V).card : ℝ) ≤ α * ((B ∪ V).card : ℝ)

/-- Diagonal context-test predicate (`V = wordSet y` for `y ∈ [s]^r`) on `ℛ ⊆ blockHittingFamily r s`. -/
def IsBlockDiagSubfamily (r s : ℕ) (α : ℝ) (ℛ : Finset (Finset (Fin r × Fin s))) : Prop :=
  ℛ ⊆ blockHittingFamily r s ∧
    ∀ y : Fin r → Fin s, ∃ A ∈ ℛ, ((A ∪ wordSet y).card : ℝ) ≤ α * (r : ℝ)

/-- Hamming match-covering code predicate on `[s]^r` (`matches(x, y) ≥ threshold`). -/
def IsHammingMatchCover (r s : ℕ) (threshold : ℝ) (𝒞 : Finset (Fin r → Fin s)) : Prop :=
  ∀ y : Fin r → Fin s, ∃ x ∈ 𝒞, threshold ≤ (hammingMatches x y : ℝ)

/-- Theorem 4(1) Full 4-Way Equivalence on Upward-Closed Block-Hitting Supports (Vol. III §D.3):
For `1 ≤ s` and `0 < δ ≤ 1` (`α = 2 - δ`):
1. Across **arbitrary** subfamilies `ℛ ⊆ blockHittingFamily r s` and **arbitrary** contexts `V ⊆ J`,
   `IsBlockURSubfamily`, `IsBlockOESubfamily`, and `IsBlockDiagSubfamily` are all equivalent!
2. On minimal transversal subfamilies `𝒞.image wordSet` (`𝒞 : Finset (Fin r → Fin s)`), all three
   are equivalent to `IsHammingMatchCover r s (δ * r) 𝒞` (4-way equivalence).
3. Transversal thinning maps any `OE` (or `UR`) subfamily `ℛ` to a Hamming match cover of size `≤ |ℛ|`. -/
theorem thm4_1_upward_closed_ur_oe_hamming_full_equiv {r s : ℕ} (hs : 1 ≤ s)
    {δ : ℝ} (_hδ0 : 0 < δ) (hδ1 : δ ≤ 1) :
    (∀ ℛ : Finset (Finset (Fin r × Fin s)),
      (IsBlockURSubfamily r s (2 - δ) ℛ ↔ IsBlockOESubfamily r s (2 - δ) ℛ) ∧
      (IsBlockOESubfamily r s (2 - δ) ℛ ↔ IsBlockDiagSubfamily r s (2 - δ) ℛ)) ∧
    (∀ 𝒞 : Finset (Fin r → Fin s),
      (IsBlockURSubfamily r s (2 - δ) (𝒞.image wordSet) ↔
        IsHammingMatchCover r s (δ * (r : ℝ)) 𝒞) ∧
      (IsBlockOESubfamily r s (2 - δ) (𝒞.image wordSet) ↔
        IsHammingMatchCover r s (δ * (r : ℝ)) 𝒞) ∧
      (IsBlockDiagSubfamily r s (2 - δ) (𝒞.image wordSet) ↔
        IsHammingMatchCover r s (δ * (r : ℝ)) 𝒞)) ∧
    (∀ (ℛ : Finset (Finset (Fin r × Fin s))) (hoe : IsBlockOESubfamily r s (2 - δ) ℛ),
      IsHammingMatchCover r s (δ * (r : ℝ)) (thinSubfamily ℛ hoe.1) ∧
        (thinSubfamily ℛ hoe.1).card ≤ ℛ.card) := by
  have hfam_ne : (blockHittingFamily r s).Nonempty :=
    ⟨wordSet (fun _ ↦ ⟨0, hs⟩), wordSet_mem_blockHittingFamily _⟩
  have h_diag_to_ur : ∀ ℛ : Finset (Finset (Fin r × Fin s)),
      IsBlockDiagSubfamily r s (2 - δ) ℛ → IsBlockURSubfamily r s (2 - δ) ℛ := by
    rintro ℛ ⟨hsub, hdiag⟩
    refine ⟨hsub, fun B hB ↦ ?_⟩
    let y := thinWord B hB
    have hyB : wordSet y ⊆ B := wordSet_thinWord_subset hB
    rcases hdiag y with ⟨A, hA, hAy⟩
    refine ⟨A, hA, fun V ↦ ?_⟩
    have hun_eq : (A ∪ wordSet y).card = (A \ wordSet y).card + r := by
      have hsdiff := Finset.card_sdiff_add_card_inter A (wordSet y)
      have hunion := Finset.card_union_add_card_inter A (wordSet y)
      rw [wordSet_card] at hunion
      omega
    have hsdiff_le : ((A \ wordSet y).card : ℝ) ≤ (1 - δ) * (r : ℝ) := by
      have hun_real : ((A ∪ wordSet y).card : ℝ) = ((A \ wordSet y).card : ℝ) + (r : ℝ) := by
        exact_mod_cast hun_eq
      linarith
    have hcov_u : A ∪ V ⊆ (wordSet y ∪ V) ∪ (A \ wordSet y) := by
      intro u hu
      simp only [Finset.mem_union, Finset.mem_sdiff] at hu ⊢
      by_cases hy : u ∈ wordSet y <;> tauto
    have hcard_u : ((A ∪ V).card : ℝ) ≤
        ((wordSet y ∪ V).card : ℝ) + ((A \ wordSet y).card : ℝ) := by
      exact_mod_cast le_trans (Finset.card_le_card hcov_u) (Finset.card_union_le _ _)
    have hr_le_yV : (r : ℝ) ≤ ((wordSet y ∪ V).card : ℝ) := by
      have : r ≤ (wordSet y ∪ V).card := by
        simpa only [wordSet_card] using Finset.card_le_card
          (show wordSet y ⊆ wordSet y ∪ V from Finset.subset_union_left)
      exact_mod_cast this
    have hyV_le_BV : ((wordSet y ∪ V).card : ℝ) ≤ ((B ∪ V).card : ℝ) := by
      exact_mod_cast Finset.card_le_card (Finset.union_subset_union_left hyB)
    have h1mδ : 0 ≤ 1 - δ := by linarith
    have h2mδ : 0 ≤ 2 - δ := by linarith
    have hm1 : (1 - δ) * (r : ℝ) ≤ (1 - δ) * ((wordSet y ∪ V).card : ℝ) :=
      mul_le_mul_of_nonneg_left hr_le_yV h1mδ
    have hm2 : (2 - δ) * ((wordSet y ∪ V).card : ℝ) ≤ (2 - δ) * ((B ∪ V).card : ℝ) :=
      mul_le_mul_of_nonneg_left hyV_le_BV h2mδ
    linarith
  have h_ur_to_oe : ∀ ℛ : Finset (Finset (Fin r × Fin s)),
      IsBlockURSubfamily r s (2 - δ) ℛ → IsBlockOESubfamily r s (2 - δ) ℛ := by
    rintro ℛ ⟨hsub, hur⟩
    refine ⟨hsub, fun V ↦ ?_⟩
    rcases Finset.exists_min_image (blockHittingFamily r s) (fun B ↦ (B ∪ V).card) hfam_ne with
      ⟨B₀, hB₀, hmin⟩
    rcases hur B₀ hB₀ with ⟨A, hA, hdom⟩
    refine ⟨A, hA, fun B hB ↦ ?_⟩
    have hle_B : ((B₀ ∪ V).card : ℝ) ≤ ((B ∪ V).card : ℝ) := by
      exact_mod_cast hmin B hB
    have h2mδ : 0 ≤ 2 - δ := by linarith
    exact le_trans (hdom V) (mul_le_mul_of_nonneg_left hle_B h2mδ)
  have h_oe_to_diag : ∀ ℛ : Finset (Finset (Fin r × Fin s)),
      IsBlockOESubfamily r s (2 - δ) ℛ → IsBlockDiagSubfamily r s (2 - δ) ℛ := by
    rintro ℛ ⟨hsub, hoe⟩
    refine ⟨hsub, fun y ↦ ?_⟩
    rcases hoe (wordSet y) with ⟨A, hA, hmin⟩
    refine ⟨A, hA, ?_⟩
    have h := hmin (wordSet y) (wordSet_mem_blockHittingFamily y)
    rwa [Finset.union_idempotent, wordSet_card] at h
  have h_all3 : ∀ ℛ : Finset (Finset (Fin r × Fin s)),
      (IsBlockURSubfamily r s (2 - δ) ℛ ↔ IsBlockOESubfamily r s (2 - δ) ℛ) ∧
      (IsBlockOESubfamily r s (2 - δ) ℛ ↔ IsBlockDiagSubfamily r s (2 - δ) ℛ) := by
    intro ℛ
    exact ⟨⟨h_ur_to_oe ℛ, fun h ↦ h_diag_to_ur ℛ (h_oe_to_diag ℛ h)⟩,
      ⟨h_oe_to_diag ℛ, fun h ↦ h_ur_to_oe ℛ (h_diag_to_ur ℛ h)⟩⟩
  refine ⟨h_all3, fun 𝒞 ↦ ?_, fun ℛ hoe ↦ ?_⟩
  · have hC_sub : 𝒞.image wordSet ⊆ blockHittingFamily r s := by
      intro X hX
      rcases Finset.mem_image.mp hX with ⟨x, _, rfl⟩
      exact wordSet_mem_blockHittingFamily x
    have h_diag_ham : IsBlockDiagSubfamily r s (2 - δ) (𝒞.image wordSet) ↔
        IsHammingMatchCover r s (δ * (r : ℝ)) 𝒞 := by
      constructor
      · rintro ⟨_, hdiag⟩ y
        rcases hdiag y with ⟨A, hA, hle⟩
        rcases Finset.mem_image.mp hA with ⟨x, hx, rfl⟩
        have hun : ((wordSet x ∪ wordSet y).card : ℝ) + (hammingMatches x y : ℝ) = 2 * (r : ℝ) := by
          exact_mod_cast wordSet_union_card x y
        exact ⟨x, hx, by linarith⟩
      · intro hcov
        refine ⟨hC_sub, fun y ↦ ?_⟩
        rcases hcov y with ⟨x, hx, hge⟩
        have hun : ((wordSet x ∪ wordSet y).card : ℝ) + (hammingMatches x y : ℝ) = 2 * (r : ℝ) := by
          exact_mod_cast wordSet_union_card x y
        exact ⟨wordSet x, Finset.mem_image_of_mem _ hx, by linarith⟩
    exact ⟨(h_all3 _).1.trans ((h_all3 _).2.trans h_diag_ham),
      (h_all3 _).2.trans h_diag_ham, h_diag_ham⟩
  · refine ⟨fun y ↦ ?_, (thinSubfamily_card_and_cost_mono hoe.1).1⟩
    rcases (h_oe_to_diag ℛ hoe).2 y with ⟨A, hA, hAy⟩
    let x := thinWord A (hoe.1 hA)
    have hx_mem : x ∈ thinSubfamily ℛ hoe.1 :=
      Finset.mem_image_of_mem (fun z : {z // z ∈ ℛ} ↦ thinWord z.1 (hoe.1 z.2))
        (Finset.mem_attach _ ⟨A, hA⟩)
    have hsub_u : (wordSet x ∪ wordSet y).card ≤ (A ∪ wordSet y).card :=
      Finset.card_le_card (Finset.union_subset_union_left (wordSet_thinWord_subset (hoe.1 hA)))
    have hxy_le : ((wordSet x ∪ wordSet y).card : ℝ) ≤ (2 - δ) * (r : ℝ) :=
      le_trans (by exact_mod_cast hsub_u) hAy
    have hun : ((wordSet x ∪ wordSet y).card : ℝ) + (hammingMatches x y : ℝ) = 2 * (r : ℝ) := by
      exact_mod_cast wordSet_union_card x y
    exact ⟨x, hx_mem, by linarith⟩

/-- Exact equality of minimum `(2 - δ)`-`UR` size, minimum `(2 - δ)`-`OE` size, and minimum
Hamming covering code size on `blockHittingFamily r s`, plus the exponential `(4 / e)^{δ r / 2}`
lower bound on `OE` (and `UR`) across arbitrary upward-closed supports (Vol. I Eq. 4.5). -/
theorem thm4_1_min_ur_eq_min_oe_eq_min_hamming {r s : ℕ} (hs : 1 ≤ s)
    {δ : ℝ} (hδ0 : 0 < δ) (hδ1 : δ ≤ 1) :
    let h_univ_cov : IsHammingMatchCover r s (δ * (r : ℝ)) Finset.univ := fun y ↦ by
      refine ⟨y, Finset.mem_univ y, ?_⟩
      have hself : hammingMatches y y = r := by
        simp [hammingMatches]
      rw [hself]
      nlinarith
    let hex_ham : ∃ k : ℕ, ∃ 𝒞 : Finset (Fin r → Fin s),
        IsHammingMatchCover r s (δ * (r : ℝ)) 𝒞 ∧ 𝒞.card ≤ k :=
      ⟨(Finset.univ : Finset (Fin r → Fin s)).card, Finset.univ, h_univ_cov, le_rfl⟩
    let hex_ur : ∃ k : ℕ, ∃ ℛ : Finset (Finset (Fin r × Fin s)),
        IsBlockURSubfamily r s (2 - δ) ℛ ∧ ℛ.card ≤ k :=
      ⟨(Finset.univ.image (wordSet (r := r) (s := s))).card, Finset.univ.image wordSet,
        ((thm4_1_upward_closed_ur_oe_hamming_full_equiv hs hδ0 hδ1).2.1 Finset.univ).1.mpr
          h_univ_cov, le_rfl⟩
    let hex_oe : ∃ k : ℕ, ∃ ℛ : Finset (Finset (Fin r × Fin s)),
        IsBlockOESubfamily r s (2 - δ) ℛ ∧ ℛ.card ≤ k :=
      ⟨(Finset.univ.image (wordSet (r := r) (s := s))).card, Finset.univ.image wordSet,
        ((thm4_1_upward_closed_ur_oe_hamming_full_equiv hs hδ0 hδ1).2.1 Finset.univ).2.1.mpr
          h_univ_cov, le_rfl⟩
    let minUR := @Nat.find _ (Classical.decPred _) hex_ur
    let minOE := @Nat.find _ (Classical.decPred _) hex_oe
    let minHam := @Nat.find _ (Classical.decPred _) hex_ham
    minUR = minOE ∧ minOE = minHam ∧
      (2 / δ ≤ (s : ℝ) → (4 / Real.exp 1) ^ (δ * (r : ℝ) / 2) ≤ (minOE : ℝ)) := by
  intro h_univ_cov hex_ham hex_ur hex_oe minUR minOE minHam
  have heq_pred := thm4_1_upward_closed_ur_oe_hamming_full_equiv (r := r) (s := s) hs hδ0 hδ1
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
    have hoe : IsBlockOESubfamily r s (2 - δ) ℛ := (heq_pred.1 ℛ).1.mp hur
    have hthin := heq_pred.2.2 ℛ hoe
    exact @Nat.find_min' _ (Classical.decPred _) hex_ham _
      ⟨thinSubfamily ℛ hoe.1, hthin.1, le_trans hthin.2 hcard⟩
  have h1 : minUR = minOE := by omega
  have h2 : minOE = minHam := by omega
  refine ⟨h1, h2, fun hs_ge ↦ ?_⟩
  rw [h2]
  rcases @Nat.find_spec _ (Classical.decPred _) hex_ham with ⟨𝒞, hcov, hcard⟩
  let m := Nat.ceil (δ * (r : ℝ))
  have hm_ge : δ * (r : ℝ) ≤ (m : ℝ) := Nat.le_ceil _
  have hcov_nat : ∀ y : Fin r → Fin s, ∃ x ∈ 𝒞, m ≤ hammingMatches x y := by
    intro y
    rcases hcov y with ⟨x, hx, hge⟩
    exact ⟨x, hx, Nat.ceil_le.mpr hge⟩
  have hexp := hamming_cover_exp_lower_bound hs hδ0 hs_ge hm_ge 𝒞 hcov_nat
  exact le_trans hexp (by exact_mod_cast hcard)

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

/-- Disjoint physical universe `Fin k ⊕ Finset (Fin k)` (`Shared ⊕ PrivateIdx`) realizing
Theorem 4(2)'s `2^k` lower-bound family with actual physical private components. -/
abbrev Thm42Univ (k : ℕ) := Fin k ⊕ Finset (Fin k)

/-- Shared interface `J = image Sum.inl univ` of cardinality `k` inside `Thm42Univ k`. -/
def thm42SharedJ (k : ℕ) : Finset (Thm42Univ k) :=
  Finset.univ.image Sum.inl

/-- Nonnegative physical component weights for Theorem 4(2) (`1` on shared items,
`(k - |S|) + |S| / (k + 1) ≥ 0` on the dedicated private component `Sum.inr S`). -/
noncomputable def thm42Weight (k : ℕ) : Thm42Univ k → ℝ
  | Sum.inl _ => 1
  | Sum.inr S => ((k : ℝ) - (S.card : ℝ)) + (S.card : ℝ) / ((k : ℝ) + 1)

/-- Physical candidate support `B_S = (S.image Sum.inl) ∪ {Sum.inr S}` for `S ⊆ Fin k`. -/
def thm42Cand (k : ℕ) (S : Finset (Fin k)) : Finset (Thm42Univ k) :=
  S.image Sum.inl ∪ {Sum.inr S}

/-- Full `2^k`-candidate family `{B_S : S ⊆ Fin k}` in `Thm42Univ k`. -/
def thm42Family (k : ℕ) : Finset (Finset (Thm42Univ k)) :=
  Finset.univ.image (thm42Cand k)

/-- Theorem 4(2a) Physical Private-Component Realization (Vol. III §D.4):
Realizes the `2^k` exact `UR` lower bound at reuse rank `ℓ = 1` with actual disjoint physical
private components `U = Fin k ⊕ Finset (Fin k)` and nonnegative weights `thm42Weight k ≥ 0`,
evaluating `setCost` on both `A ∪ V` and `A \ V` to the exact formula and proving `|ℛ| = 2^k`. -/
theorem thm4_2_physical_private_pow_two_lower_bound (k : ℕ) :
    (∀ u : Thm42Univ k, 0 ≤ thm42Weight k u) ∧
    (thm42SharedJ k).card = k ∧
    (thm42Family k).card = 2 ^ k ∧
    (∀ S V_sh : Finset (Fin k),
      setCost (thm42Weight k) (thm42Cand k S ∪ V_sh.image Sum.inl) =
        (k : ℝ) + (S.card : ℝ) / ((k : ℝ) + 1) + ((V_sh \ S).card : ℝ) ∧
      setCost (thm42Weight k) (thm42Cand k S \ V_sh.image Sum.inl) =
        ((S \ V_sh).card : ℝ) + (((k : ℝ) - (S.card : ℝ)) + (S.card : ℝ) / ((k : ℝ) + 1))) ∧
    (∀ ℛ ⊆ thm42Family k,
      (∀ B ∈ thm42Family k, ∃ A ∈ ℛ, ∀ V ⊆ thm42SharedJ k, V.card ≤ 1 →
        setCost (thm42Weight k) (A \ V) ≤ setCost (thm42Weight k) (B \ V)) →
      ℛ.card = 2 ^ k) ∧
    (∀ ℛ ⊆ thm42Family k,
      (∀ B ∈ thm42Family k, ∃ A ∈ ℛ, ∀ V ⊆ thm42SharedJ k, V.card ≤ 1 →
        setCost (thm42Weight k) (A ∪ V) ≤ setCost (thm42Weight k) (B ∪ V)) →
      ℛ.card = 2 ^ k) := by
  have hw_nn : ∀ u : Thm42Univ k, 0 ≤ thm42Weight k u := by
    rintro (i | S)
    · simp [thm42Weight]
    · simp only [thm42Weight]
      have hS_le : (S.card : ℝ) ≤ (k : ℝ) := by
        have : S.card ≤ k := by simpa using S.card_le_univ
        exact_mod_cast this
      have hdiv_nn : (0 : ℝ) ≤ (S.card : ℝ) / ((k : ℝ) + 1) := by positivity
      linarith
  have hinj_inl : Function.Injective (Sum.inl : Fin k → Thm42Univ k) := Sum.inl_injective
  have hinj_cand : Function.Injective (thm42Cand k) := by
    intro S₁ S₂ hEq
    have hmem : (Sum.inr S₁ : Thm42Univ k) ∈ thm42Cand k S₂ :=
      hEq ▸ Finset.mem_union_right _ (Finset.mem_singleton_self _)
    simp only [thm42Cand, Finset.mem_union, Finset.mem_image, reduceCtorEq, and_false,
      exists_false, Finset.mem_singleton, Sum.inr.injEq, false_or] at hmem
    exact hmem
  have hJ_card : (thm42SharedJ k).card = k := by
    unfold thm42SharedJ
    rw [Finset.card_image_of_injective _ hinj_inl, Finset.card_univ, Fintype.card_fin]
  have hF_card : (thm42Family k).card = 2 ^ k := by
    unfold thm42Family
    rw [Finset.card_image_of_injective _ hinj_cand, Finset.card_univ, Fintype.card_finset,
      Fintype.card_fin]
  have hcost_inl : ∀ X : Finset (Fin k),
      setCost (thm42Weight k) (X.image Sum.inl) = (X.card : ℝ) := by
    intro X
    unfold setCost
    rw [Finset.sum_image (fun a _ b _ h ↦ hinj_inl h)]
    simp [thm42Weight]
  have heval : ∀ S V_sh : Finset (Fin k),
      setCost (thm42Weight k) (thm42Cand k S ∪ V_sh.image Sum.inl) =
        (k : ℝ) + (S.card : ℝ) / ((k : ℝ) + 1) + ((V_sh \ S).card : ℝ) ∧
      setCost (thm42Weight k) (thm42Cand k S \ V_sh.image Sum.inl) =
        ((S \ V_sh).card : ℝ) + (((k : ℝ) - (S.card : ℝ)) + (S.card : ℝ) / ((k : ℝ) + 1)) := by
    intro S V_sh
    have hu_eq : thm42Cand k S ∪ V_sh.image Sum.inl =
        (S ∪ V_sh).image Sum.inl ∪ {Sum.inr S} := by
      unfold thm42Cand
      rw [Finset.image_union]
      ext u; simp only [Finset.mem_union]; tauto
    have hd_u : Disjoint ((S ∪ V_sh).image Sum.inl) ({Sum.inr S} : Finset (Thm42Univ k)) := by
      rw [Finset.disjoint_singleton_right]
      simp
    have hs_eq : thm42Cand k S \ V_sh.image Sum.inl =
        (S \ V_sh).image Sum.inl ∪ {Sum.inr S} := by
      unfold thm42Cand
      ext (i | T)
      · simp only [Finset.mem_sdiff, Finset.mem_union, Finset.mem_image, Sum.inl.injEq,
          exists_eq_right, Finset.mem_singleton, reduceCtorEq, or_false]
      · simp only [Finset.mem_sdiff, Finset.mem_union, Finset.mem_image, reduceCtorEq, and_false,
          exists_false, Finset.mem_singleton, Sum.inr.injEq, false_or, not_false_eq_true, and_true]
    have hd_s : Disjoint ((S \ V_sh).image Sum.inl) ({Sum.inr S} : Finset (Thm42Univ k)) := by
      rw [Finset.disjoint_singleton_right]
      simp
    have hcard_u : ((S ∪ V_sh).card : ℝ) = (S.card : ℝ) + ((V_sh \ S).card : ℝ) := by
      have hd_sv : Disjoint S (V_sh \ S) := Finset.disjoint_sdiff
      have hsv : S ∪ (V_sh \ S) = S ∪ V_sh := Finset.union_sdiff_self_eq_union
      have hc := Finset.card_union_of_disjoint hd_sv
      rw [hsv] at hc
      exact_mod_cast hc
    constructor
    · rw [hu_eq]
      have hsum : setCost (thm42Weight k) ((S ∪ V_sh).image Sum.inl ∪ {Sum.inr S}) =
          setCost (thm42Weight k) ((S ∪ V_sh).image Sum.inl) + thm42Weight k (Sum.inr S) := by
        unfold setCost
        rw [Finset.sum_union hd_u, Finset.sum_singleton]
      rw [hsum, hcost_inl, hcard_u]
      dsimp [thm42Weight]
      ring
    · rw [hs_eq]
      have hsum : setCost (thm42Weight k) ((S \ V_sh).image Sum.inl ∪ {Sum.inr S}) =
          setCost (thm42Weight k) ((S \ V_sh).image Sum.inl) + thm42Weight k (Sum.inr S) := by
        unfold setCost
        rw [Finset.sum_union hd_s, Finset.sum_singleton]
      rw [hsum, hcost_inl]
      dsimp [thm42Weight]
  have hsdiff_iff_union : ∀ A B V : Finset (Thm42Univ k),
      setCost (thm42Weight k) (A \ V) ≤ setCost (thm42Weight k) (B \ V) ↔
        setCost (thm42Weight k) (A ∪ V) ≤ setCost (thm42Weight k) (B ∪ V) := by
    intro A B V
    have hA : setCost (thm42Weight k) (A ∪ V) =
        setCost (thm42Weight k) (A \ V) + setCost (thm42Weight k) V := by
      have hs := setCost_sdiff_add_inter (thm42Weight k) A V
      have hu := setCost_union_add_inter (thm42Weight k) A V
      linarith
    have hB : setCost (thm42Weight k) (B ∪ V) =
        setCost (thm42Weight k) (B \ V) + setCost (thm42Weight k) V := by
      have hs := setCost_sdiff_add_inter (thm42Weight k) B V
      have hu := setCost_union_add_inter (thm42Weight k) B V
      linarith
    rw [hA, hB]
    constructor <;> intro h <;> linarith
  have hmain_union : ∀ ℛ ⊆ thm42Family k,
      (∀ B ∈ thm42Family k, ∃ A ∈ ℛ, ∀ V ⊆ thm42SharedJ k, V.card ≤ 1 →
        setCost (thm42Weight k) (A ∪ V) ≤ setCost (thm42Weight k) (B ∪ V)) →
      ℛ.card = 2 ^ k := by
    intro ℛ hsub hur
    let ℛ_idx : Finset (Finset (Fin k)) := Finset.univ.filter fun S ↦ thm42Cand k S ∈ ℛ
    have hℛ_eq : ℛ = ℛ_idx.image (thm42Cand k) := by
      ext A
      simp only [ℛ_idx, Finset.mem_image, Finset.mem_filter, Finset.mem_univ, true_and]
      constructor
      · intro hA
        rcases Finset.mem_image.mp (hsub hA) with ⟨S, _, rfl⟩
        exact ⟨S, hA, rfl⟩
      · rintro ⟨S, hS, rfl⟩
        exact hS
    have hcard_eq : ℛ.card = ℛ_idx.card := by
      rw [hℛ_eq, Finset.card_image_of_injective _ hinj_cand]
    rw [hcard_eq]
    refine thm4_2_exact_ur_pow_two_lower_bound k ℛ_idx fun S ↦ ?_
    have hB_mem : thm42Cand k S ∈ thm42Family k :=
      Finset.mem_image_of_mem _ (Finset.mem_univ S)
    rcases hur (thm42Cand k S) hB_mem with ⟨A, hA, hdom⟩
    rcases Finset.mem_image.mp (hsub hA) with ⟨S', _, rfl⟩
    refine ⟨S', Finset.mem_filter.mpr ⟨Finset.mem_univ S', hA⟩, fun V_sh hVsh ↦ ?_⟩
    have hV_sub : V_sh.image Sum.inl ⊆ thm42SharedJ k :=
      Finset.image_subset_image (Finset.subset_univ _)
    have hV_card : (V_sh.image (Sum.inl : Fin k → Thm42Univ k)).card ≤ 1 := by
      rwa [Finset.card_image_of_injective _ hinj_inl]
    have h := hdom (V_sh.image Sum.inl) hV_sub hV_card
    rwa [(heval S' V_sh).1, (heval S V_sh).1] at h
  refine ⟨hw_nn, hJ_card, hF_card, heval, fun ℛ hsub hur ↦ ?_, hmain_union⟩
  refine hmain_union ℛ hsub fun B hB ↦ ?_
  rcases hur B hB with ⟨A, hA, hdom⟩
  exact ⟨A, hA, fun V hVJ hV1 ↦ (hsdiff_iff_union A B V).mp (hdom V hVJ hV1)⟩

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
            exact mul_le_mul_of_nonneg_right hc (mul_nonneg (by positivity) hB_pos.le)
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

/-- Positive-weight shared subset `J_{+,j} = {u ∈ J | 0 < w_j(u)}` (Vol. I Theorem 4(3)). -/
noncomputable def posSharedSet {U : Type*} (wj : U → ℝ) (J : Finset U) : Finset U := by
  classical
  exact J.filter fun u ↦ 0 < wj u

/-- Subfamily of strictly positive-cost candidates `{A ∈ ℱ | 0 < c_j(A)}` in dimension `j`. -/
noncomputable def posCandSubfamily {U : Type*} (wj : U → ℝ)
    (ℱ : Finset (Finset U)) : Finset (Finset U) := by
  classical
  exact ℱ.filter fun A ↦ 0 < setCost wj A

/-- Minimum strictly positive candidate cost `c_{j,min} = min {c_j(A) | A ∈ ℱ ∧ 0 < c_j(A)}`
(returning `0` in the all-zero-candidate case, Vol. I Theorem 4(3) & Vol. III §D.5). -/
noncomputable def minPosCandCost {U : Type*} (wj : U → ℝ)
    (ℱ : Finset (Finset U)) : ℝ :=
  if h : (posCandSubfamily wj ℱ).Nonempty then
    (posCandSubfamily wj ℱ).inf' h (setCost wj)
  else
    0

/-- Maximum candidate cost `W_j = max_{B ∈ ℱ} c_j(B)` (`0` when no positive candidate exists). -/
noncomputable def maxPosCandCost {U : Type*} (wj : U → ℝ)
    (ℱ : Finset (Finset U)) : ℝ :=
  if h : (posCandSubfamily wj ℱ).Nonempty then
    (posCandSubfamily wj ℱ).sup' h (setCost wj)
  else
    0

/-- Number of positive geometric buckets `L_j^+ = 1 + ⌊log_{1 + ε/2}(W_j / c_{j,min})⌋`
(`0` in the all-zero-candidate case). -/
noncomputable def numPosGeomBuckets {U : Type*} (wj : U → ℝ)
    (ℱ : Finset (Finset U)) (ε : ℝ) : ℕ :=
  if (posCandSubfamily wj ℱ).Nonempty then
    1 + Nat.floor (Real.log (maxPosCandCost wj ℱ / minPosCandCost wj ℱ) / Real.log (1 + ε / 2))
  else
    0

/-- Geometric cost-bucket index: `0` when `c_j(A) ≤ 0` (`c_j(A) = 0`), else `1 + ⌊log_{1+ε/2}(c_j(A)/c_{j,min})⌋`
taking values in `1 .. numPosGeomBuckets wj ℱ ε` (Vol. III §D.5). -/
noncomputable def geomCostBucketIdx {U : Type*} (wj : U → ℝ)
    (ℱ : Finset (Finset U)) (ε : ℝ) (A : Finset U) : ℕ := by
  classical
  exact if 0 < setCost wj A then
    1 + Nat.floor (Real.log (setCost wj A / minPosCandCost wj ℱ) / Real.log (1 + ε / 2))
  else
    0

/-- Joint `d`-dimensional heavy-subset + geometric-cost-bucket signature `Sig(A)` (Vol. III §D.5). -/
noncomputable def jointBucketSig {U : Type*} [DecidableEq U] {d : ℕ}
    (w : Fin d → U → ℝ) (ℱ : Finset (Finset U)) (J : Finset U) (ε : ℝ) (ℓ : ℕ)
    (A : Finset U) : Fin d → Finset U × ℕ :=
  fun j ↦ (heavySharedSet (w j) J (ε / 2) ℓ A, geomCostBucketIdx (w j) ℱ ε A)

/-- Explicit constructive representative subfamily `ℛ ⊆ ℱ` selecting one feasible candidate per
occupied joint signature `sig ∈ ℱ.image jointBucketSig` (Vol. III §D.5). -/
noncomputable def jointBucketRepFamily {U : Type*} [DecidableEq U] {d : ℕ}
    (w : Fin d → U → ℝ) (ℱ : Finset (Finset U)) (J : Finset U) (ε : ℝ) (ℓ : ℕ) :
    Finset (Finset U) := by
  classical
  let sigFn := jointBucketSig w ℱ J ε ℓ
  let occupied := ℱ.image sigFn
  exact occupied.attach.image fun s ↦ Classical.choose (Finset.mem_image.mp s.2)

/-- Per-dimension state count upper bound `N_j` matching Vol. I Theorem 4(3):
`1` when `W_j = 0` (all-zero dimension), and
`1[∃ B ∈ ℱ : c_j(B) = 0] + L_j^+ * ∑_{i=0}^{min(k_j, ⌈2ℓ/ε⌉ - 1)} C(k_j, i)` when `W_j > 0`. -/
noncomputable def dimBucketBound {U : Type*} (wj : U → ℝ)
    (ℱ : Finset (Finset U)) (J : Finset U) (ε : ℝ) (ℓ : ℕ) : ℕ := by
  classical
  let k_j := (posSharedSet wj J).card
  let h_j := min k_j (Nat.ceil (2 * (ℓ : ℝ) / ε) - 1)
  let heavyCount := ∑ i ∈ Finset.range (h_j + 1), k_j.choose i
  let hasZero : ℕ := if (ℱ.filter fun B ↦ setCost wj B = 0).Nonempty then 1 else 0
  exact if (posCandSubfamily wj ℱ).Nonempty then
    hasZero + numPosGeomBuckets wj ℱ ε * heavyCount
  else
    1

theorem same_geomCostBucketIdx_dom {U : Type*}
    {wj : U → ℝ} (hw : ∀ u, 0 ≤ wj u) {ℱ : Finset (Finset U)}
    {ε : ℝ} (hε : 0 < ε) {A B : Finset U} (hA : A ∈ ℱ) (hB : B ∈ ℱ)
    (heq : geomCostBucketIdx wj ℱ ε A = geomCostBucketIdx wj ℱ ε B) :
    (setCost wj B = 0 ∧ setCost wj A = 0) ∨
      (0 < setCost wj B ∧ setCost wj A ≤ (1 + ε / 2) * setCost wj B) := by
  classical
  by_cases hB_pos : 0 < setCost wj B
  · have hA_pos : 0 < setCost wj A := by
      by_contra hnA
      have hidxA : geomCostBucketIdx wj ℱ ε A = 0 := by simp [geomCostBucketIdx, hnA]
      have hidxB : 1 ≤ geomCostBucketIdx wj ℱ ε B := by simp [geomCostBucketIdx, hB_pos]
      omega
    have hA_mem : A ∈ posCandSubfamily wj ℱ := by
      simp [posCandSubfamily, hA, hA_pos]
    have hB_mem : B ∈ posCandSubfamily wj ℱ := by
      simp [posCandSubfamily, hB, hB_pos]
    have hne : (posCandSubfamily wj ℱ).Nonempty := ⟨B, hB_mem⟩
    let c_min := minPosCandCost wj ℱ
    have hcmin_eq : c_min = (posCandSubfamily wj ℱ).inf' hne (setCost wj) := by
      simp [c_min, minPosCandCost, hne]
    have hcmin_pos : 0 < c_min := by
      rcases Finset.exists_mem_eq_inf' hne (setCost wj) with ⟨X₀, hX₀, hminX⟩
      rw [hcmin_eq, hminX]
      have hX₀' : X₀ ∈ ℱ ∧ 0 < setCost wj X₀ := by simpa [posCandSubfamily] using hX₀
      exact hX₀'.2
    have hcmin_le_B : c_min ≤ setCost wj B := by
      rw [hcmin_eq]; exact Finset.inf'_le (setCost wj) hB_mem
    let η := ε / 2
    have hη : 0 < η := by dsimp [η]; linarith
    let L_base := Real.log (1 + η)
    have hL_pos : 0 < L_base := Real.log_pos (by linarith)
    let rA := Real.log (setCost wj A / c_min) / L_base
    let rB := Real.log (setCost wj B / c_min) / L_base
    have hfl_eq : Nat.floor rA = Nat.floor rB := by
      have h1 : geomCostBucketIdx wj ℱ ε A = 1 + Nat.floor rA := by
        simp [geomCostBucketIdx, hA_pos, rA, c_min, L_base, η]
      have h2 : geomCostBucketIdx wj ℱ ε B = 1 + Nat.floor rB := by
        simp [geomCostBucketIdx, hB_pos, rB, c_min, L_base, η]
      omega
    have hrB_nn : 0 ≤ rB := by
      refine div_nonneg (Real.log_nonneg ?_) hL_pos.le
      exact (one_le_div hcmin_pos).mpr hcmin_le_B
    have hrB_ge : ((Nat.floor rB : ℕ) : ℝ) ≤ rB := Nat.floor_le hrB_nn
    have hrA_lt : rA < ((Nat.floor rA : ℕ) : ℝ) + 1 := Nat.lt_floor_add_one rA
    have hr_diff : rA < rB + 1 := by
      rw [hfl_eq] at hrA_lt
      linarith
    have hlog_lt : Real.log (setCost wj A / c_min) <
        Real.log ((setCost wj B / c_min) * (1 + η)) := by
      have hrw : rB + 1 = (Real.log (setCost wj B / c_min) + L_base) / L_base := by
        dsimp [rB]
        rw [add_div, div_self (ne_of_gt hL_pos)]
      rw [hrw] at hr_diff
      have hmul_L : Real.log (setCost wj A / c_min) <
          Real.log (setCost wj B / c_min) + L_base := by
        have h1 := (div_lt_div_iff_of_pos_right hL_pos).mp hr_diff
        exact h1
      rwa [← Real.log_mul (ne_of_gt (div_pos hB_pos hcmin_pos)) (ne_of_gt (by linarith))] at hmul_L
    have hdiv_lt : setCost wj A / c_min < (setCost wj B / c_min) * (1 + η) :=
      (Real.log_lt_log_iff (div_pos hA_pos hcmin_pos)
        (mul_pos (div_pos hB_pos hcmin_pos) (by linarith))).mp hlog_lt
    have hcost_lt : setCost wj A < (1 + η) * setCost wj B := by
      have hrw2 : (setCost wj B / c_min) * (1 + η) = ((1 + η) * setCost wj B) / c_min := by ring
      rw [hrw2, div_lt_div_iff_of_pos_right hcmin_pos] at hdiv_lt
      exact hdiv_lt
    exact Or.inr ⟨hB_pos, le_of_lt hcost_lt⟩
  · have hB0 : setCost wj B = 0 := le_antisymm (not_lt.mp hB_pos) (setCost_nonneg hw B)
    have hA_not_pos : ¬ (0 < setCost wj A) := by
      intro hAp
      have hidxA : 1 ≤ geomCostBucketIdx wj ℱ ε A := by simp [geomCostBucketIdx, hAp]
      have hidxB : geomCostBucketIdx wj ℱ ε B = 0 := by simp [geomCostBucketIdx, hB_pos]
      omega
    have hA0 : setCost wj A = 0 := le_antisymm (not_lt.mp hA_not_pos) (setCost_nonneg hw A)
    exact Or.inl ⟨hB0, hA0⟩

/-- Theorem 4(3) Constructive Multidimensional Joint-Bucket Representative Theorem
(Vol. I §2.2 Theorem 4(3) & Vol. III §D.5):
For any finite support family `ℱ : Finset (Finset U)`, shared interface `J : Finset U`, `d`
nonnegative weight functions `w : Fin d → U → ℝ`, reuse rank `ℓ ≥ 1`, and slack `ε > 0`, the
explicitly constructed representative subfamily `ℛ := jointBucketRepFamily w ℱ J ε ℓ` satisfies:
1. `ℛ ⊆ ℱ` (and `ℛ.Nonempty` whenever `ℱ.Nonempty`),
2. **Simultaneous multidimensional `(1 + ε)`-vector-`UR`**: for every `B ∈ ℱ`, there exists
   `A ∈ ℛ` such that across ALL dimensions `j : Fin d` and ALL reuse sets `V ⊆ J` (`|V| ≤ ℓ`),
   `c_j(A ∪ V) ≤ (1 + ε) c_j(B ∪ V)` (and `c_j(A \ V) ≤ c_j(B \ V) + ε c_j(B)`),
3. **Explicit XP product cardinality bound**: `|ℛ| ≤ ∏_{j=1}^d N_j` (`dimBucketBound`). -/
theorem thm4_3_constructive_multidim_joint_bucketing {U : Type*} [DecidableEq U] {d : ℕ}
    {w : Fin d → U → ℝ} (hw : ∀ j u, 0 ≤ w j u)
    (ℱ : Finset (Finset U)) (J : Finset U)
    {ε : ℝ} (hε : 0 < ε) {ℓ : ℕ} (hℓ : 1 ≤ ℓ) :
    let ℛ := jointBucketRepFamily w ℱ J ε ℓ
    ℛ ⊆ ℱ ∧
    (ℱ.Nonempty → ℛ.Nonempty) ∧
    (∀ B ∈ ℱ, ∃ A ∈ ℛ, ∀ j : Fin d, ∀ V ⊆ J, V.card ≤ ℓ →
      setCost (w j) (A ∪ V) ≤ (1 + ε) * setCost (w j) (B ∪ V) ∧
      setCost (w j) (A \ V) ≤ setCost (w j) (B \ V) + ε * setCost (w j) B) ∧
    ℛ.card ≤ ∏ j : Fin d, dimBucketBound (w j) ℱ J ε ℓ := by
  classical
  intro ℛ
  let sigFn := jointBucketSig w ℱ J ε ℓ
  let occupied := ℱ.image sigFn
  have hℛ_sub : ℛ ⊆ ℱ := by
    intro A hA
    rcases Finset.mem_image.mp hA with ⟨s, _, rfl⟩
    exact (Classical.choose_spec (Finset.mem_image.mp s.2)).1
  have hℛ_ne : ℱ.Nonempty → ℛ.Nonempty := by
    rintro ⟨B₀, hB₀⟩
    have hs₀ : sigFn B₀ ∈ occupied := Finset.mem_image_of_mem sigFn hB₀
    exact ⟨Classical.choose (Finset.mem_image.mp hs₀),
      Finset.mem_image_of_mem _ (Finset.mem_attach _ ⟨sigFn B₀, hs₀⟩)⟩
  have h_ur : ∀ B ∈ ℱ, ∃ A ∈ ℛ, ∀ j : Fin d, ∀ V ⊆ J, V.card ≤ ℓ →
      setCost (w j) (A ∪ V) ≤ (1 + ε) * setCost (w j) (B ∪ V) ∧
      setCost (w j) (A \ V) ≤ setCost (w j) (B \ V) + ε * setCost (w j) B := by
    intro B hB
    have hsB : sigFn B ∈ occupied := Finset.mem_image_of_mem sigFn hB
    let A := Classical.choose (Finset.mem_image.mp hsB)
    have hA_spec := Classical.choose_spec (Finset.mem_image.mp hsB)
    have hA_in_ℛ : A ∈ ℛ :=
      Finset.mem_image_of_mem (fun s : {s // s ∈ occupied} ↦
        Classical.choose (Finset.mem_image.mp s.2)) (Finset.mem_attach _ ⟨sigFn B, hsB⟩)
    refine ⟨A, hA_in_ℛ, fun j V hVJ hVℓ ↦ ?_⟩
    have hsig_j := congrFun hA_spec.2 j
    dsimp [sigFn, jointBucketSig] at hsig_j
    rcases Prod.mk.inj hsig_j with ⟨h_heavy, h_idx⟩
    have h_bkt := same_geomCostBucketIdx_dom (hw j) hε hA_spec.1 hB h_idx
    have hun_dom := thm4_3_joint_bucket_ur_domination (hw j) hε hℓ hVJ hVℓ h_heavy h_bkt
    refine ⟨hun_dom, ?_⟩
    rcases h_bkt with ⟨hB0, hA0⟩ | ⟨hB_pos, hA_le⟩
    · have hAs : setCost (w j) (A \ V) ≤ setCost (w j) A := setCost_mono (hw j) Finset.sdiff_subset
      have hBs_nn : 0 ≤ setCost (w j) (B \ V) := setCost_nonneg (hw j) _
      change setCost (w j) A = 0 at hA0
      rw [hA0] at hAs
      rw [hB0, mul_zero, add_zero]
      exact hAs.trans hBs_nn
    · let η := ε / 2
      have hlight : ∀ u ∈ (B \ A) ∩ V, w j u ≤ (η / (ℓ : ℝ)) * setCost (w j) B := by
        intro u hu
        simp only [Finset.mem_inter, Finset.mem_sdiff] at hu
        rcases hu with ⟨⟨huB, huA⟩, huV⟩
        by_contra hgt
        push Not at hgt
        have huHB : u ∈ heavySharedSet (w j) J η ℓ B := by
          unfold heavySharedSet
          exact Finset.mem_filter.mpr ⟨Finset.mem_inter.mpr ⟨huB, hVJ huV⟩, hgt⟩
        rw [← h_heavy] at huHB
        have huA' : u ∈ A ∩ J := by
          unfold heavySharedSet at huHB
          exact (Finset.mem_filter.mp huHB).1
        exact huA (Finset.mem_inter.mp huA').1
      have hdiff_bound : setCost (w j) ((B \ A) ∩ V) ≤ η * setCost (w j) B := by
        calc setCost (w j) ((B \ A) ∩ V)
            ≤ ∑ _u ∈ (B \ A) ∩ V, ((η / (ℓ : ℝ)) * setCost (w j) B) := Finset.sum_le_sum hlight
          _ = (((B \ A) ∩ V).card : ℝ) * ((η / (ℓ : ℝ)) * setCost (w j) B) := by
              rw [Finset.sum_const, nsmul_eq_mul]
          _ ≤ (ℓ : ℝ) * ((η / (ℓ : ℝ)) * setCost (w j) B) := by
              have hc : (((B \ A) ∩ V).card : ℝ) ≤ (ℓ : ℝ) := by
                have : ((B \ A) ∩ V).card ≤ ℓ :=
                  le_trans (Finset.card_le_card Finset.inter_subset_right) hVℓ
                exact_mod_cast this
              exact mul_le_mul_of_nonneg_right hc (mul_nonneg (by positivity) hB_pos.le)
          _ = η * setCost (w j) B := by
              have hℓ_ne : (ℓ : ℝ) ≠ 0 := by positivity
              field_simp [hℓ_ne]
      have hA_sd := setCost_sdiff_add_inter (w j) A V
      have hB_sd := setCost_sdiff_add_inter (w j) B V
      have hBV_le : setCost (w j) (B ∩ V) ≤ setCost (w j) ((B \ A) ∩ V) + setCost (w j) (A ∩ V) := by
        have hsub : B ∩ V ⊆ ((B \ A) ∩ V) ∪ (A ∩ V) := by
          intro u hu; simp only [Finset.mem_inter, Finset.mem_union, Finset.mem_sdiff] at hu ⊢
          by_cases ha : u ∈ A <;> tauto
        have hd : Disjoint ((B \ A) ∩ V) (A ∩ V) := by
          rw [Finset.disjoint_left]
          intro u h1 h2; simp only [Finset.mem_inter, Finset.mem_sdiff] at h1 h2; exact h1.1.2 h2.1
        calc setCost (w j) (B ∩ V) ≤ setCost (w j) (((B \ A) ∩ V) ∪ (A ∩ V)) :=
              setCost_mono (hw j) hsub
          _ = setCost (w j) ((B \ A) ∩ V) + setCost (w j) (A ∩ V) := by
              unfold setCost; exact Finset.sum_union hd
      dsimp only [η] at hdiff_bound
      linarith
  -- Product cardinality bound via `Fintype.piFinset` over per-dimension valid signature menus
  let dimMenu (j : Fin d) : Finset (Finset U × ℕ) :=
    let J_pos := posSharedSet (w j) J
    let m_cap := Nat.ceil (2 * (ℓ : ℝ) / ε) - 1
    let heavyMenu := J_pos.powerset.filter fun H ↦ H.card ≤ m_cap
    let bucketRange := (Finset.range (numPosGeomBuckets (w j) ℱ ε)).image (· + 1)
    let zeroMenu : Finset (Finset U × ℕ) :=
      if (ℱ.filter fun B ↦ setCost (w j) B = 0).Nonempty then {(∅, 0)} else ∅
    if (posCandSubfamily (w j) ℱ).Nonempty then
      zeroMenu ∪ (bucketRange ×ˢ heavyMenu).image Prod.swap
    else
      {(∅, 0)}
  have hmenu_card : ∀ j : Fin d, (dimMenu j).card = dimBucketBound (w j) ℱ J ε ℓ := by
    intro j
    dsimp [dimMenu]
    unfold dimBucketBound
    by_cases hpos : (posCandSubfamily (w j) ℱ).Nonempty
    · simp only [hpos, ↓reduceIte]
      let J_pos := posSharedSet (w j) J
      let m_cap := Nat.ceil (2 * (ℓ : ℝ) / ε) - 1
      let heavyMenu := J_pos.powerset.filter fun H ↦ H.card ≤ m_cap
      let bucketRange := (Finset.range (numPosGeomBuckets (w j) ℱ ε)).image (· + 1)
      let zeroMenu : Finset (Finset U × ℕ) :=
        if (ℱ.filter fun B ↦ setCost (w j) B = 0).Nonempty then {(∅, 0)} else ∅
      have hdisj : Disjoint zeroMenu ((bucketRange ×ˢ heavyMenu).image Prod.swap) := by
        rw [Finset.disjoint_left]
        intro p hpz hpp
        rcases Finset.mem_image.mp hpp with ⟨⟨b, H⟩, hprod, rfl⟩
        rcases Finset.mem_product.mp hprod with ⟨hb, _⟩
        rcases Finset.mem_image.mp hb with ⟨idx, _, rfl⟩
        by_cases hz : (ℱ.filter fun B ↦ setCost (w j) B = 0).Nonempty
        · simp only [zeroMenu, hz, ↓reduceIte, Finset.mem_singleton, Prod.swap, Prod.mk.injEq] at hpz
          omega
        · simp [zeroMenu, hz] at hpz
      have hzero_card : zeroMenu.card =
          if (ℱ.filter fun B ↦ setCost (w j) B = 0).Nonempty then 1 else 0 := by
        dsimp [zeroMenu]
        split_ifs <;> simp
      have hswap_inj : Function.Injective (Prod.swap : ℕ × Finset U → Finset U × ℕ) :=
        Prod.swap_injective
      have hbkt_card : bucketRange.card = numPosGeomBuckets (w j) ℱ ε := by
        dsimp [bucketRange]
        rw [Finset.card_image_of_injective _ Nat.succ_injective, Finset.card_range]
      have hheavy_card : heavyMenu.card =
          ∑ i ∈ Finset.range (min J_pos.card m_cap + 1), J_pos.card.choose i :=
        card_powerset_le J_pos m_cap
      change (zeroMenu ∪ (bucketRange ×ˢ heavyMenu).image Prod.swap).card = _
      rw [Finset.card_union_of_disjoint hdisj, Finset.card_image_of_injective _ hswap_inj,
        Finset.card_product, hzero_card, hbkt_card, hheavy_card]
    · simp [hpos]
  have hocc_sub : occupied ⊆ Fintype.piFinset dimMenu := by
    intro sig hsig
    rcases Finset.mem_image.mp hsig with ⟨A, hA, rfl⟩
    rw [Fintype.mem_piFinset]
    intro j
    dsimp [sigFn, jointBucketSig, dimMenu]
    have hzero_heavy : setCost (w j) A = 0 → heavySharedSet (w j) J (ε / 2) ℓ A = ∅ := by
      intro hA0
      ext u
      simp only [heavySharedSet, Finset.notMem_empty, iff_false, Finset.mem_filter, Finset.mem_inter]
      rintro ⟨⟨huA, _⟩, hgt⟩
      rw [hA0, mul_zero] at hgt
      have hle : w j u ≤ setCost (w j) A :=
        Finset.single_le_sum (fun x _ ↦ hw j x) huA
      linarith
    by_cases hpos : (posCandSubfamily (w j) ℱ).Nonempty
    · simp only [hpos, ↓reduceIte, Finset.mem_union]
      by_cases hA_pos : 0 < setCost (w j) A
      · refine Or.inr ?_
        rw [Finset.mem_image]
        refine ⟨(geomCostBucketIdx (w j) ℱ ε A, heavySharedSet (w j) J (ε / 2) ℓ A),
          Finset.mem_product.mpr ⟨?_, ?_⟩, rfl⟩
        · -- Bucket index lies in `1 .. numPosGeomBuckets`
          have hA_mem_pos : A ∈ posCandSubfamily (w j) ℱ := by
            simp [posCandSubfamily, hA, hA_pos]
          have hcmin_eq : minPosCandCost (w j) ℱ =
              (posCandSubfamily (w j) ℱ).inf' hpos (setCost (w j)) := by
            simp [minPosCandCost, hpos]
          have hcmax_eq : maxPosCandCost (w j) ℱ =
              (posCandSubfamily (w j) ℱ).sup' hpos (setCost (w j)) := by
            simp [maxPosCandCost, hpos]
          have hcmin_pos : 0 < minPosCandCost (w j) ℱ := by
            rcases Finset.exists_mem_eq_inf' hpos (setCost (w j)) with ⟨X₀, hX₀, hminX⟩
            rw [hcmin_eq, hminX]
            have hX₀' : X₀ ∈ ℱ ∧ 0 < setCost (w j) X₀ := by simpa [posCandSubfamily] using hX₀
            exact hX₀'.2
          have hA_le_W : setCost (w j) A ≤ maxPosCandCost (w j) ℱ := by
            rw [hcmax_eq]; exact Finset.le_sup' (setCost (w j)) hA_mem_pos
          have hL_pos : 0 < Real.log (1 + ε / 2) := Real.log_pos (by linarith)
          have hratio_le : setCost (w j) A / minPosCandCost (w j) ℱ ≤
              maxPosCandCost (w j) ℱ / minPosCandCost (w j) ℱ :=
            div_le_div_of_nonneg_right hA_le_W hcmin_pos.le
          have hlog_le :
              Real.log (setCost (w j) A / minPosCandCost (w j) ℱ) / Real.log (1 + ε / 2) ≤
                Real.log (maxPosCandCost (w j) ℱ / minPosCandCost (w j) ℱ) / Real.log (1 + ε / 2) :=
            div_le_div_of_nonneg_right
              (Real.log_le_log (div_pos hA_pos hcmin_pos) hratio_le) hL_pos.le
          have hfl_le :
              Nat.floor (Real.log (setCost (w j) A / minPosCandCost (w j) ℱ) /
                Real.log (1 + ε / 2)) < numPosGeomBuckets (w j) ℱ ε := by
            have hmono := Nat.floor_mono hlog_le
            simp only [numPosGeomBuckets, hpos, ↓reduceIte]
            omega
          rw [Finset.mem_image]
          refine ⟨Nat.floor (Real.log (setCost (w j) A / minPosCandCost (w j) ℱ) /
            Real.log (1 + ε / 2)), Finset.mem_range.mpr hfl_le, ?_⟩
          simp [geomCostBucketIdx, hA_pos, Nat.add_comm]
        · -- Heavy shared set lies in `J_pos` with card `≤ ⌈2ℓ/ε⌉ - 1`
          refine Finset.mem_filter.mpr ⟨Finset.mem_powerset.mpr ?_, ?_⟩
          · intro u hu
            unfold heavySharedSet at hu
            rcases Finset.mem_filter.mp hu with ⟨huAJ, hgt⟩
            refine Finset.mem_filter.mpr ⟨(Finset.mem_inter.mp huAJ).2, ?_⟩
            have hthresh_pos : 0 < ((ε / 2) / (ℓ : ℝ)) * setCost (w j) A := by positivity
            linarith
          · let m_ceil := Nat.ceil (2 * (ℓ : ℝ) / ε)
            have hm_pos : 1 ≤ m_ceil := by
              have hq_pos : 0 < 2 * (ℓ : ℝ) / ε := by positivity
              exact Nat.one_le_iff_ne_zero.mpr (Nat.ceil_pos.mpr hq_pos).ne'
            have hm_prod : 1 ≤ (m_ceil : ℝ) * ((ε / 2) / (ℓ : ℝ)) := by
              have hge : 2 * (ℓ : ℝ) / ε ≤ (m_ceil : ℝ) := Nat.le_ceil _
              have hfac_pos : 0 < (ε / 2) / (ℓ : ℝ) := by positivity
              have h1 : (2 * (ℓ : ℝ) / ε) * ((ε / 2) / (ℓ : ℝ)) ≤
                  (m_ceil : ℝ) * ((ε / 2) / (ℓ : ℝ)) :=
                mul_le_mul_of_nonneg_right hge hfac_pos.le
              have hℓ_ne : (ℓ : ℝ) ≠ 0 := by positivity
              have hε_ne : ε ≠ 0 := ne_of_gt hε
              have hid : (2 * (ℓ : ℝ) / ε) * ((ε / 2) / (ℓ : ℝ)) = 1 := by
                field_simp [hℓ_ne, hε_ne]
              linarith
            change (heavySharedSet (w j) J (ε / 2) ℓ A).card ≤ Nat.ceil (2 * (ℓ : ℝ) / ε) - 1
            have hlt := heavySharedSet_card_lt (hw j) J A (by linarith : 0 < ε / 2) hℓ hA_pos hm_prod
            omega
      · refine Or.inl ?_
        have hA0 : setCost (w j) A = 0 := le_antisymm (not_lt.mp hA_pos) (setCost_nonneg (hw j) A)
        have hz_ne : (ℱ.filter fun B ↦ setCost (w j) B = 0).Nonempty :=
          ⟨A, Finset.mem_filter.mpr ⟨hA, hA0⟩⟩
        have hidx0 : geomCostBucketIdx (w j) ℱ ε A = 0 := by simp [geomCostBucketIdx, hA_pos]
        rw [hzero_heavy hA0, hidx0]
        simp [hz_ne]
    · simp only [hpos, ↓reduceIte, Finset.mem_singleton, Prod.mk.injEq]
      have hA_not_pos : ¬ (0 < setCost (w j) A) := fun hp ↦
        hpos ⟨A, Finset.mem_filter.mpr ⟨hA, hp⟩⟩
      have hA0 : setCost (w j) A = 0 := le_antisymm (not_lt.mp hA_not_pos) (setCost_nonneg (hw j) A)
      exact ⟨hzero_heavy hA0, by simp [geomCostBucketIdx, hA_not_pos]⟩
  have hcard_bound : ℛ.card ≤ ∏ j : Fin d, dimBucketBound (w j) ℱ J ε ℓ := by
    calc ℛ.card
        ≤ occupied.attach.card := Finset.card_image_le
      _ = occupied.card := Finset.card_attach
      _ ≤ (Fintype.piFinset dimMenu).card := Finset.card_le_card hocc_sub
      _ = ∏ j : Fin d, (dimMenu j).card := Fintype.card_piFinset dimMenu
      _ = ∏ j : Fin d, dimBucketBound (w j) ℱ J ε ℓ :=
          Finset.prod_congr rfl fun j _ ↦ hmenu_card j
  exact ⟨hℛ_sub, hℛ_ne, h_ur, hcard_bound⟩

/-- An eight-candidate, two-dimensional positive-weight instance of the actual joint
construction.  Every hypothesis of the product-bound and uniform-trajectory theorem is
discharged; the representative is the defined family, not an assumed pairwise substitute. -/
theorem constructive_joint_bucket_positive_witness :
    let w : Fin 2 → Fin 3 → ℝ := fun j u ↦
      if j.val = 0 then (u.val + 1 : ℕ) else (3 - u.val : ℕ)
    let J : Finset (Fin 3) := Finset.univ
    let ℱ := J.powerset
    let ℛ := jointBucketRepFamily w ℱ J 1 1
    ℱ.card = 8 ∧ (∀ j u, 0 < w j u) ∧ ℛ ⊆ ℱ ∧ ℛ.Nonempty ∧
      ℛ.card ≤ ∏ j : Fin 2, dimBucketBound (w j) ℱ J 1 1 ∧
      ∀ B ∈ ℱ, ∃ A ∈ ℛ, ∀ j : Fin 2, ∀ V ⊆ J, V.card ≤ 1 →
        setCost (w j) (A ∪ V) ≤ 2 * setCost (w j) (B ∪ V) := by
  intro w J ℱ ℛ
  have hw : ∀ j u, 0 < w j u := by
    intro j u
    fin_cases j <;> fin_cases u <;> norm_num [w]
  have h := thm4_3_constructive_multidim_joint_bucketing
    (fun j u ↦ (hw j u).le) ℱ J (by norm_num : (0 : ℝ) < 1) (by decide : 1 ≤ 1)
  refine ⟨by simp [ℱ, J], hw, h.1,
    h.2.1 ⟨∅, Finset.mem_powerset.mpr (Finset.empty_subset _)⟩, h.2.2.2, ?_⟩
  intro B hB
  rcases h.2.2.1 B hB with ⟨A, hA, hdom⟩
  refine ⟨A, hA, fun j V hV hcard ↦ ?_⟩
  have hle := (hdom j V hV hcard).1
  norm_num at hle
  exact hle

/-- A zero-cost candidate gives exact singleton replacement, even when the other candidates
have positive cost and the future reuse set has arbitrary rank. -/
theorem zero_cost_candidate_exact_singleton {U : Type*} [DecidableEq U]
    {w : U → ℝ} (hw : ∀ u, 0 ≤ w u) {ℱ : Finset (Finset U)}
    {A : Finset U} (hA : A ∈ ℱ) (hzero : setCost w A = 0) :
    ({A} : Finset (Finset U)) ⊆ ℱ ∧ ({A} : Finset (Finset U)).card = 1 ∧
      ∀ B ∈ ℱ, ∀ V : Finset U, setCost w (A ∪ V) ≤ setCost w (B ∪ V) := by
  refine ⟨Finset.singleton_subset_iff.mpr hA, Finset.card_singleton A, ?_⟩
  intro B _ V
  have hunion := setCost_union_add_inter w A V
  have hinter := setCost_nonneg hw (A ∩ V)
  have hmono := setCost_mono hw (Finset.subset_union_right : V ⊆ B ∪ V)
  linarith

end Theorem4Part3

end AlayaFormal.SharedCost

end
