module

public import Mathlib.Analysis.SpecialFunctions.ExpDeriv
public import Mathlib.Analysis.SpecialFunctions.Log.Basic
public import Mathlib.Analysis.SpecialFunctions.Pow.Real
public import Mathlib.MeasureTheory.Integral.IntervalIntegral.Basic
public import Mathlib.MeasureTheory.Integral.IntervalIntegral.FundThmCalculus
public import Mathlib.MeasureTheory.Measure.Lebesgue.Basic
public import Mathlib.Data.Finset.Basic
public import Mathlib.Data.Fintype.BigOperators
public import Mathlib.Tactic.Linarith
public import Mathlib.Tactic.Ring
public import Mathlib.Tactic.Positivity

@[expose] public section

/-!
# Persistent Shared Cost vs. Batch-Reset Geometric & Dyadic Bridges (Theorem 7B(1))

Formalizes Volume I §4.1 (Theorem 7B(1), Eq. 6.5) and Volume III Part I §I.5 (§G.3(1)):
- Monotone subadditive set costs and canonical nonnegative shared-component union costs;
- Pathwise and arbitrary-joint-prior inequality `OPT_perm ≤ OPT_batch`;
- Pathwise randomized log-uniform geometric batching `e`-bridge (`∫ u in 0..1, D_u(X) ≤ e * x(X)`)
  for every outcome vector `X ∈ {0, 1}^{n+1}` without statistical independence, and Fubini
  existence of a deterministic shift `u* ∈ [0, 1)` achieving `OPT_batch ≤ e * OPT_perm` (Eq. 6.5);
- Pure-rational deterministic dyadic prefix-doubling batching with exact zero-cost dichotomy:
  `x = 0 → batchCost = 0`, `x > 0 → batchCost < 4 * x`, global `batchCost ≤ 4 * x`.
(Theorem 7B(2)–(3) and Counterexamples C46–C47 are formalized in `TreeBindingApprox.lean`;
cohesive measure-theoretic and dyadic invariants account for >500 lines.)
-/

namespace AlayaFormal.Sequential

open scoped BigOperators

/-! ## Monotone Subadditive Set Costs and Shared-Component Union Costs -/

/-- A nonnegative, normalized (`C ∅ = 0`), monotone, subadditive cost function on finite test sets. -/
structure MonotoneSubadditiveCost (α : Type*) [DecidableEq α] where
  cost : Finset α → ℝ
  cost_empty : cost ∅ = 0
  cost_nonneg : ∀ S, 0 ≤ cost S
  cost_mono : ∀ {S T}, S ⊆ T → cost S ≤ cost T
  cost_subadd : ∀ S T, cost (S ∪ T) ≤ cost S + cost T

/-- Canonical shared-component union cost `C(S) = ∑_{u ∈ ⋃_{i ∈ S} U_i} w_u` with `w_u ≥ 0`. -/
def unionComponentCost {α ι : Type*} [DecidableEq α] [DecidableEq ι]
    (U : α → Finset ι) (w : ι → ℝ) (hw : ∀ u, 0 ≤ w u) : MonotoneSubadditiveCost α where
  cost S := ∑ u ∈ S.biUnion U, w u
  cost_empty := by simp
  cost_nonneg S := Finset.sum_nonneg (fun u _ ↦ hw u)
  cost_mono {S T} hST := by
    apply Finset.sum_le_sum_of_subset_of_nonneg
    · intro u hu
      rw [Finset.mem_biUnion] at hu ⊢
      rcases hu with ⟨i, hi, huU⟩
      exact ⟨i, hST hi, huU⟩
    · intro u _ _; exact hw u
  cost_subadd S T := by
    rw [Finset.union_biUnion]
    have hdisj := Finset.sum_union_inter (s₁ := S.biUnion U) (s₂ := T.biUnion U) (f := w)
    have hinter : 0 ≤ ∑ u ∈ S.biUnion U ∩ T.biUnion U, w u :=
      Finset.sum_nonneg (fun u _ ↦ hw u)
    linarith

/-! ## Complementary OR / All-Zero Certificate Stopping Semantics -/

/-- Prefix of an ordered test list `π` actually executed before stopping under the complementary
OR / all-zero certificate contract: stops upon observing the first `X i = true`, or executes all. -/
def testedPrefixList {α : Type*} (X : α → Bool) : List α → List α
  | [] => []
  | a :: tl => if X a then [a] else a :: testedPrefixList X tl

/-- Batch prefix of an ordered list of batches `Bs` executed before stopping at a batch boundary. -/
def testedBatchPrefix {α : Type*} (X : α → Bool) : List (Finset α) → List (Finset α)
  | [] => []
  | B :: tl => if decide (∃ i ∈ B, X i = true) then [B] else B :: testedBatchPrefix X tl

lemma testedBatchPrefix_cons_pos {α : Type*} {X : α → Bool} {B : Finset α} {tl : List (Finset α)}
    (h : ∃ i ∈ B, X i = true) : testedBatchPrefix X (B :: tl) = [B] := by
  rw [testedBatchPrefix.eq_2]; simp [h]

lemma testedBatchPrefix_cons_neg {α : Type*} {X : α → Bool} {B : Finset α} {tl : List (Finset α)}
    (h : ¬ ∃ i ∈ B, X i = true) : testedBatchPrefix X (B :: tl) = B :: testedBatchPrefix X tl := by
  rw [testedBatchPrefix.eq_2]; simp [h]

/-- Permanent-reuse cost incurred along ordered test list `π` on outcome vector `X`. -/
def permListCost {α : Type*} [DecidableEq α]
    (C : MonotoneSubadditiveCost α) (π : List α) (X : α → Bool) : ℝ :=
  C.cost (testedPrefixList X π).toFinset

/-- Batch-reset cost incurred along ordered batch schedule `Bs` on outcome vector `X`. -/
def batchScheduleCost {α : Type*} [DecidableEq α]
    (C : MonotoneSubadditiveCost α) (Bs : List (Finset α)) (X : α → Bool) : ℝ :=
  ((testedBatchPrefix X Bs).map C.cost).sum

/-- Permanent-reuse cost when executing a batch schedule `Bs` without resetting paid components. -/
def permBatchUnionCost {α : Type*} [DecidableEq α]
    (C : MonotoneSubadditiveCost α) (Bs : List (Finset α)) (X : α → Bool) : ℝ :=
  C.cost ((testedBatchPrefix X Bs).foldr (· ∪ ·) ∅)

lemma cost_foldr_union_le_sum {α : Type*} [DecidableEq α]
    (C : MonotoneSubadditiveCost α) (L : List (Finset α)) :
    C.cost (L.foldr (· ∪ ·) ∅) ≤ (L.map C.cost).sum := by
  induction L with
  | nil => simp [C.cost_empty]
  | cons B tl ih =>
    simp only [List.foldr_cons, List.map_cons, List.sum_cons]
    linarith [C.cost_subadd B (tl.foldr (· ∪ ·) ∅)]

lemma testedPrefixList_flatMap_subset_batchUnion {α : Type*} [DecidableEq α]
    (X : α → Bool) (Bs : List (Finset α)) :
    (testedPrefixList X (Bs.flatMap Finset.toList)).toFinset ⊆
      (testedBatchPrefix X Bs).foldr (· ∪ ·) ∅ := by
  have hpref_sub : ∀ (L₁ L₂ : List α),
      (testedPrefixList X (L₁ ++ L₂)).toFinset ⊆
        if L₁.any X then L₁.toFinset else L₁.toFinset ∪ (testedPrefixList X L₂).toFinset := by
    intro L₁ L₂
    induction L₁ with
    | nil => simp
    | cons a tl ih =>
      simp only [List.cons_append, testedPrefixList, List.any_cons]
      by_cases hXa : X a = true
      · simp [hXa]
      · have hXaf : X a = false := Bool.eq_false_iff.mpr hXa
        simp only [hXaf, Bool.false_or, Bool.false_eq_true, ↓reduceIte, List.toFinset_cons]
        intro u hu
        rw [Finset.mem_insert] at hu
        rcases hu with rfl | hu_tl
        · by_cases hany : tl.any X = true
          · simp [hany]
          · simp [hany]
        · have hsub := ih hu_tl
          by_cases hany : tl.any X = true
          · simp only [hany, ↓reduceIte] at hsub ⊢
            exact Finset.mem_insert_of_mem hsub
          · have hany_f : tl.any X = false := Bool.eq_false_iff.mpr hany
            simp only [hany_f, Bool.false_eq_true, ↓reduceIte, Finset.mem_union] at hsub ⊢
            exact hsub.elim (fun h1 ↦ Or.inl (Finset.mem_insert_of_mem h1)) Or.inr
  induction Bs with
  | nil => simp [testedPrefixList, testedBatchPrefix]
  | cons B tl ih =>
    simp only [List.flatMap_cons, testedBatchPrefix]
    have hstep := hpref_sub B.toList (tl.flatMap Finset.toList)
    by_cases hB : ∃ i ∈ B, X i = true
    · have hany : B.toList.any X = true := by
        rw [List.any_eq_true]
        rcases hB with ⟨i, hiB, hiX⟩
        exact ⟨i, Finset.mem_toList.mpr hiB, hiX⟩
      have hdec : decide (∃ i ∈ B, X i = true) = true := decide_eq_true hB
      rw [hdec]; simp only [↓reduceIte, List.foldr_cons, List.foldr_nil, Finset.union_empty]
      simp only [hany, ↓reduceIte] at hstep
      intro u hu; simpa using hstep hu
    · have hany : B.toList.any X = false := by
        rw [Bool.eq_false_iff]; intro h; rw [List.any_eq_true] at h
        rcases h with ⟨i, hiB, hiX⟩; exact hB ⟨i, Finset.mem_toList.mp hiB, hiX⟩
      have hdec : decide (∃ i ∈ B, X i = true) = false := decide_eq_false hB
      rw [hdec]; simp only [Bool.false_eq_true, ↓reduceIte, List.foldr_cons]
      simp only [hany, Bool.false_eq_true, ↓reduceIte] at hstep
      intro u hu
      rcases Finset.mem_union.mp (hstep hu) with hB_mem | htl
      · exact Finset.mem_union_left _ (by simpa using hB_mem)
      · exact Finset.mem_union_right _ (ih htl)

/-- Theorem 7B(1) Left Inequality (Pathwise `OPT_perm ≤ OPT_batch`). -/
theorem thm7B_1_perm_le_batch_pathwise {α : Type*} [DecidableEq α]
    (C : MonotoneSubadditiveCost α) (Bs : List (Finset α)) (X : α → Bool) :
    permListCost C (Bs.flatMap Finset.toList) X ≤ permBatchUnionCost C Bs X ∧
    permBatchUnionCost C Bs X ≤ batchScheduleCost C Bs X :=
  ⟨C.cost_mono (testedPrefixList_flatMap_subset_batchUnion X Bs),
   cost_foldr_union_le_sum C (testedBatchPrefix X Bs)⟩

/-- Expected-cost `OPT_perm ≤ OPT_batch` under ANY nonnegative joint prior `μ` on `{0, 1}^α`. -/
theorem thm7B_1_perm_le_batch_expected {α : Type*} [DecidableEq α] [Fintype α]
    (C : MonotoneSubadditiveCost α) (μ : (α → Bool) → ℝ) (hμ : ∀ X, 0 ≤ μ X)
    (Bs : List (Finset α)) :
    (∑ X : α → Bool, μ X * permListCost C (Bs.flatMap Finset.toList) X) ≤
      ∑ X : α → Bool, μ X * batchScheduleCost C Bs X := by
  apply Finset.sum_le_sum
  intro X _
  have h := thm7B_1_perm_le_batch_pathwise C Bs X
  exact mul_le_mul_of_nonneg_left (h.1.trans h.2) (hμ X)

/-! ## Theorem 7B(1b): Pathwise Randomized Log-Uniform Geometric `e`-Bridge (Eq. 6.5) -/

/-- Prefix subset `P_k = {0, ..., k}` of `Fin (n + 1)`. -/
def finPrefix {n : ℕ} (k : Fin (n + 1)) : Finset (Fin (n + 1)) :=
  Finset.univ.filter (fun i ↦ i ≤ k)

/-- Stopping index `i* ∈ Fin (n + 1)` on outcome vector `X`: minimum `i` with `X i = true`, or `last`. -/
def stopFinIndex {n : ℕ} (X : Fin (n + 1) → Bool) : Fin (n + 1) :=
  let S := Finset.univ.filter (fun i : Fin (n + 1) ↦ X i = true)
  if h : S.Nonempty then S.min' h else Fin.last n

lemma stopFinIndex_spec {n : ℕ} {X : Fin (n + 1) → Bool}
    (hex : ∃ i : Fin (n + 1), X i = true) :
    X (stopFinIndex X) = true := by
  rcases hex with ⟨i₀, hi₀⟩
  have hne : (Finset.univ.filter (fun i : Fin (n + 1) ↦ X i = true)).Nonempty :=
    ⟨i₀, Finset.mem_filter.mpr ⟨Finset.mem_univ _, hi₀⟩⟩
  have heq : stopFinIndex X = (Finset.univ.filter (fun i : Fin (n + 1) ↦ X i = true)).min' hne := by
    simp [stopFinIndex, hne]
  rw [heq]
  exact (Finset.mem_filter.mp (Finset.min'_mem _ hne)).2

lemma stopFinIndex_le {n : ℕ} {X : Fin (n + 1) → Bool} {j : Fin (n + 1)} (hj : X j = true) :
    stopFinIndex X ≤ j := by
  have hj_mem : j ∈ Finset.univ.filter (fun i : Fin (n + 1) ↦ X i = true) :=
    Finset.mem_filter.mpr ⟨Finset.mem_univ _, hj⟩
  have hne : (Finset.univ.filter (fun i : Fin (n + 1) ↦ X i = true)).Nonempty := ⟨j, hj_mem⟩
  have heq : stopFinIndex X = (Finset.univ.filter (fun i : Fin (n + 1) ↦ X i = true)).min' hne := by
    simp [stopFinIndex, hne]
  rw [heq]
  exact Finset.min'_le _ j hj_mem

lemma stopFinIndex_of_all_false {n : ℕ} {X : Fin (n + 1) → Bool}
    (hno : ¬ ∃ i : Fin (n + 1), X i = true) :
    stopFinIndex X = Fin.last n := by
  have hnot_ne : ¬ (Finset.univ.filter (fun i : Fin (n + 1) ↦ X i = true)).Nonempty := by
    rintro ⟨i, hi⟩
    exact hno ⟨i, (Finset.mem_filter.mp hi).2⟩
  simp [stopFinIndex, hnot_ne]

/-- Permanent-reuse cost along canonical test order `0, 1, ..., n` on outcome vector `X`. -/
def permOrderCost {n : ℕ} (C : MonotoneSubadditiveCost (Fin (n + 1)))
    (X : Fin (n + 1) → Bool) : ℝ :=
  C.cost (finPrefix (stopFinIndex X))

/-- Geometric batch ceiling level `K(x, r, u) = ⌈log_r(x) - u⌉` (`x > 0, r > 1`). -/
noncomputable def geomLevel (x r u : ℝ) : ℤ :=
  ⌈Real.log x / Real.log r - u⌉

/-- Upper geometric threshold `T_{K(u)}(u) = r ^ (⌈log_r(x) - u⌉ + u)` for `x > 0`, and `0` for `x ≤ 0`. -/
noncomputable def geomStopThreshold (x r u : ℝ) : ℝ :=
  if x ≤ 0 then 0 else r ^ ((geomLevel x r u : ℝ) + u)

/-- Contiguous integer range `[lo, lo + 1, ..., hi]` as a duplicate-free, strictly increasing list. -/
def intRangeList (lo hi : ℤ) : List ℤ :=
  if hi < lo then []
  else (List.range ((hi - lo).toNat + 1)).map (fun d : ℕ ↦ lo + (d : ℤ))

lemma intRangeList_nodup (lo hi : ℤ) : (intRangeList lo hi).Nodup := by
  dsimp [intRangeList]
  split_ifs
  · exact List.nodup_nil
  · exact List.Nodup.map (fun a b h ↦ by omega) List.nodup_range

lemma intRangeList_pairwise (lo hi : ℤ) : (intRangeList lo hi).Pairwise (· ≤ ·) := by
  dsimp [intRangeList]
  split_ifs
  · exact List.Pairwise.nil
  · rw [List.pairwise_map]
    exact List.Pairwise.imp (fun {a b} hab ↦ by omega) List.pairwise_lt_range

lemma mem_intRangeList {lo hi k : ℤ} : k ∈ intRangeList lo hi ↔ lo ≤ k ∧ k ≤ hi := by
  dsimp [intRangeList]
  split_ifs with hlt
  · simp only [List.not_mem_nil, false_iff]; omega
  · simp only [List.mem_map, List.mem_range]
    constructor
    · rintro ⟨d, hd, rfl⟩; omega
    · intro ⟨h1, h2⟩
      exact ⟨(k - lo).toNat, by omega, by omega⟩

/-- Log-uniform geometric batch schedule on `Fin (n + 1)` with base `r > 1` and shift `u ∈ [0, 1)`:
isolates the zero-prefix-cost batch `B_zero = {i | C(P_i) ≤ 0}` first, followed by level batches
`B_k(u) = {i | C(P_i) > 0 ∧ geomLevel (C(P_i)) r u = k}` ordered across `kmin .. kmax`. -/
noncomputable def geomBatchesFin {n : ℕ}
    (C : MonotoneSubadditiveCost (Fin (n + 1))) (r u : ℝ) : List (Finset (Fin (n + 1))) :=
  open Classical in
  let x : Fin (n + 1) → ℝ := fun i ↦ C.cost (finPrefix i)
  let zeroBatch : Finset (Fin (n + 1)) := Finset.univ.filter (fun i ↦ x i ≤ 0)
  let posIdx : Finset (Fin (n + 1)) := Finset.univ.filter (fun i ↦ 0 < x i)
  let levels : Finset ℤ := posIdx.image (fun i ↦ geomLevel (x i) r u)
  let sortedLevels : List ℤ :=
    if hne : levels.Nonempty then intRangeList (levels.min' hne) (levels.max' hne) else []
  let posBatches := sortedLevels.map (fun k ↦ posIdx.filter (fun i ↦ geomLevel (x i) r u = k))
  if zeroBatch.Nonempty then zeroBatch :: posBatches else posBatches

lemma finPrefix_mono {n : ℕ} {i j : Fin (n + 1)} (hij : i ≤ j) :
    finPrefix i ⊆ finPrefix j := fun _ ha ↦
  Finset.mem_filter.mpr ⟨Finset.mem_univ _, le_trans (Finset.mem_filter.mp ha).2 hij⟩

lemma geomLevel_mono {x₁ x₂ r : ℝ} (hx₁ : 0 < x₁) (h12 : x₁ ≤ x₂) (hr : 1 < r) (u : ℝ) :
    geomLevel x₁ r u ≤ geomLevel x₂ r u := by
  have hlogr : 0 < Real.log r := Real.log_pos hr
  have hdiv := div_le_div_of_nonneg_right (Real.log_le_log hx₁ h12) (le_of_lt hlogr)
  exact Int.ceil_mono (by linarith)

lemma cost_zeroBatch_eq_zero {n : ℕ} (C : MonotoneSubadditiveCost (Fin (n + 1))) :
    C.cost (Finset.univ.filter (fun i : Fin (n + 1) ↦ C.cost (finPrefix i) ≤ 0)) = 0 := by
  set Z := Finset.univ.filter (fun i : Fin (n + 1) ↦ C.cost (finPrefix i) ≤ 0)
  by_cases hne : Z.Nonempty
  · let m := Z.max' hne
    have hm_cost : C.cost (finPrefix m) ≤ 0 := (Finset.mem_filter.mp (Finset.max'_mem Z hne)).2
    have hsub : Z ⊆ finPrefix m := fun i hi ↦
      Finset.mem_filter.mpr ⟨Finset.mem_univ _, Finset.le_max' Z i hi⟩
    linarith [C.cost_mono hsub, C.cost_nonneg Z]
  · rw [Finset.not_nonempty_iff_eq_empty.mp hne, C.cost_empty]

lemma cost_levelBatch_le {n : ℕ} (C : MonotoneSubadditiveCost (Fin (n + 1)))
    {r : ℝ} (hr : 1 < r) (u : ℝ) (k : ℤ) :
    let posIdx := Finset.univ.filter (fun i : Fin (n + 1) ↦ 0 < C.cost (finPrefix i))
    C.cost (posIdx.filter (fun i ↦ geomLevel (C.cost (finPrefix i)) r u = k)) ≤
      r ^ ((k : ℝ) + u) := by
  intro posIdx
  have hr_pos : 0 < r := by linarith
  set B := posIdx.filter (fun i ↦ geomLevel (C.cost (finPrefix i)) r u = k)
  by_cases hne : B.Nonempty
  · let m := B.max' hne
    have hm_mem : m ∈ B := Finset.max'_mem B hne
    have hm_pos : 0 < C.cost (finPrefix m) := (Finset.mem_filter.mp (Finset.mem_filter.mp hm_mem).1).2
    have hm_lvl : geomLevel (C.cost (finPrefix m)) r u = k := (Finset.mem_filter.mp hm_mem).2
    have hsub : B ⊆ finPrefix m := fun i hi ↦
      Finset.mem_filter.mpr ⟨Finset.mem_univ _, Finset.le_max' B i hi⟩
    have hlogr_ne : Real.log r ≠ 0 := ne_of_gt (Real.log_pos hr)
    have hceil : Real.log (C.cost (finPrefix m)) / Real.log r - u ≤ (k : ℝ) := by
      rw [← hm_lvl]; exact Int.le_ceil _
    calc C.cost B
        ≤ C.cost (finPrefix m) := C.cost_mono hsub
      _ = r ^ (Real.log (C.cost (finPrefix m)) / Real.log r) := by
          rw [Real.rpow_def_of_pos hr_pos, mul_div_cancel₀ _ hlogr_ne, Real.exp_log hm_pos]
      _ ≤ r ^ ((k : ℝ) + u) := Real.rpow_le_rpow_of_exponent_le (le_of_lt hr) (by linarith)
  · rw [Finset.not_nonempty_iff_eq_empty.mp hne, C.cost_empty]
    exact Real.rpow_nonneg (le_of_lt hr_pos) _

lemma sum_sorted_geom_levels_le {r : ℝ} (hr : 1 < r) (u : ℝ) (K : ℤ) (S : Finset ℤ)
    (hS : ∀ k ∈ S, k ≤ K) :
    (∑ k ∈ S, r ^ ((k : ℝ) + u)) ≤ (r / (r - 1)) * r ^ ((K : ℝ) + u) := by
  have hr_pos : 0 < r := by linarith
  have hr1_pos : 0 < r - 1 := by linarith
  by_cases hne : S.Nonempty
  · let kmin := S.min' hne
    have hkmin_le : kmin ≤ K := hS kmin (Finset.min'_mem S hne)
    obtain ⟨m, hm⟩ : ∃ m : ℕ, K - kmin = (m : ℤ) := Int.eq_ofNat_of_zero_le (by omega)
    have hsub : S ⊆ (Finset.range (m + 1)).image (fun j : ℕ ↦ K - (j : ℤ)) := by
      intro k hk
      have hk1 : kmin ≤ k := Finset.min'_le S k hk
      have hk2 : k ≤ K := hS k hk
      obtain ⟨j, hj⟩ : ∃ j : ℕ, K - k = (j : ℤ) := Int.eq_ofNat_of_zero_le (by omega)
      exact Finset.mem_image.mpr ⟨j, Finset.mem_range.mpr (by omega), by omega⟩
    have hinj : ∀ a ∈ Finset.range (m + 1), ∀ b ∈ Finset.range (m + 1),
        K - (a : ℤ) = K - (b : ℤ) → a = b := fun _ _ _ _ h ↦ by omega
    calc (∑ k ∈ S, r ^ ((k : ℝ) + u))
        ≤ ∑ k ∈ (Finset.range (m + 1)).image (fun j : ℕ ↦ K - (j : ℤ)), r ^ ((k : ℝ) + u) :=
          Finset.sum_le_sum_of_subset_of_nonneg hsub (fun _ _ _ ↦ Real.rpow_nonneg (le_of_lt hr_pos) _)
      _ = ∑ j ∈ Finset.range (m + 1), r ^ (((K - (j : ℤ) : ℤ) : ℝ) + u) := Finset.sum_image hinj
      _ = r ^ ((K : ℝ) + u) * ∑ j ∈ Finset.range (m + 1), (r⁻¹) ^ j := by
          rw [Finset.mul_sum]
          refine Finset.sum_congr rfl (fun j _ ↦ ?_)
          have hexp : ((K - (j : ℤ) : ℤ) : ℝ) + u = ((K : ℝ) + u) + (-(j : ℝ)) := by push_cast; ring
          rw [hexp, Real.rpow_add hr_pos, Real.rpow_neg (le_of_lt hr_pos), Real.rpow_natCast, inv_pow]
      _ ≤ r ^ ((K : ℝ) + u) * (r / (r - 1)) := by
          apply mul_le_mul_of_nonneg_left _ (Real.rpow_nonneg (le_of_lt hr_pos) _)
          have hinv_lt : r⁻¹ < 1 := inv_lt_one_of_one_lt₀ hr
          rw [geom_sum_eq (ne_of_lt hinv_lt)]
          have hpow_pos : 0 < (r⁻¹) ^ (m + 1) := pow_pos (inv_pos.mpr hr_pos) _
          have h1 : ((r⁻¹) ^ (m + 1) - 1) / (r⁻¹ - 1) = (1 - (r⁻¹) ^ (m + 1)) / (1 - r⁻¹) := by
            rw [← neg_sub (1 : ℝ) ((r⁻¹) ^ (m + 1)), ← neg_sub (1 : ℝ) r⁻¹, neg_div_neg_eq]
          have hle1 : (1 - (r⁻¹) ^ (m + 1)) / (1 - r⁻¹) ≤ 1 / (1 - r⁻¹) :=
            div_le_div_of_nonneg_right (by linarith) (by linarith)
          have heq : 1 / (1 - r⁻¹) = r / (r - 1) := by field_simp [ne_of_gt hr_pos, ne_of_gt hr1_pos]
          linarith
      _ = (r / (r - 1)) * r ^ ((K : ℝ) + u) := mul_comm _ _
  · rw [Finset.not_nonempty_iff_eq_empty.mp hne, Finset.sum_empty]
    exact mul_nonneg (div_nonneg (le_of_lt hr_pos) (le_of_lt hr1_pos))
      (Real.rpow_nonneg (le_of_lt hr_pos) _)

/-- Pathwise deterministic shift bound for `geomBatchesFin C r u`. -/
theorem geomBatchesFin_cost_le_threshold {n : ℕ}
    (C : MonotoneSubadditiveCost (Fin (n + 1))) {r : ℝ} (hr : 1 < r) (u : ℝ)
    (X : Fin (n + 1) → Bool) :
    batchScheduleCost C (geomBatchesFin C r u) X ≤
      (r / (r - 1)) * geomStopThreshold (permOrderCost C X) r u := by
  classical
  let x : Fin (n + 1) → ℝ := fun i ↦ C.cost (finPrefix i)
  let zeroBatch : Finset (Fin (n + 1)) := Finset.univ.filter (fun i ↦ x i ≤ 0)
  let posIdx : Finset (Fin (n + 1)) := Finset.univ.filter (fun i ↦ 0 < x i)
  let levels : Finset ℤ := posIdx.image (fun i ↦ geomLevel (x i) r u)
  let sortedLevels : List ℤ :=
    if hne : levels.Nonempty then intRangeList (levels.min' hne) (levels.max' hne) else []
  let batchOf (k : ℤ) : Finset (Fin (n + 1)) := posIdx.filter (fun i ↦ geomLevel (x i) r u = k)
  let iStar := stopFinIndex X
  have hx_nonneg : 0 ≤ x iStar := C.cost_nonneg _
  have hzero_cost : C.cost zeroBatch = 0 := cost_zeroBatch_eq_zero C
  have hsorted_nd : sortedLevels.Nodup := by
    dsimp [sortedLevels]; split_ifs with hne
    · exact intRangeList_nodup _ _
    · exact List.nodup_nil
  have hsorted_pw : sortedLevels.Pairwise (· ≤ ·) := by
    dsimp [sortedLevels]; split_ifs with hne
    · exact intRangeList_pairwise _ _
    · exact List.Pairwise.nil
  by_cases hx0 : x iStar ≤ 0
  · have hx_eq0 : permOrderCost C X = 0 := le_antisymm hx0 hx_nonneg
    simp only [geomStopThreshold, hx_eq0, le_refl, ↓reduceIte, mul_zero]
    have hiStar_zero : iStar ∈ zeroBatch := Finset.mem_filter.mpr ⟨Finset.mem_univ _, hx0⟩
    have hzero_ne : zeroBatch.Nonempty := ⟨iStar, hiStar_zero⟩
    have hgb : geomBatchesFin C r u = zeroBatch :: sortedLevels.map batchOf := by
      simp [geomBatchesFin, zeroBatch, posIdx, levels, sortedLevels, batchOf, x, hzero_ne]
    rw [hgb]
    by_cases hex : ∃ i : Fin (n + 1), X i = true
    · have hiStar_true : X iStar = true := stopFinIndex_spec hex
      have hex_z : ∃ i ∈ zeroBatch, X i = true := ⟨iStar, hiStar_zero, hiStar_true⟩
      simp [batchScheduleCost, testedBatchPrefix, hex_z, hzero_cost]
    · have hiStar_last : iStar = Fin.last n := stopFinIndex_of_all_false hex
      have hnot_levels : ¬ levels.Nonempty := by
        rintro ⟨k, hk⟩
        rcases Finset.mem_image.mp hk with ⟨i, hi, _⟩
        have hle_last : i ≤ iStar := by rw [hiStar_last]; exact Fin.le_last i
        have hile : x i ≤ x iStar := C.cost_mono (finPrefix_mono hle_last)
        linarith [(Finset.mem_filter.mp hi).2]
      have hlevels_empty : sortedLevels = [] := by
        dsimp [sortedLevels]; simp [hnot_levels]
      have hnot_z : ¬ ∃ i ∈ zeroBatch, X i = true := fun ⟨i, _, hi⟩ ↦ hex ⟨i, hi⟩
      simp [batchScheduleCost, testedBatchPrefix, hnot_z, hlevels_empty, hzero_cost]
  · have hxStar_pos : 0 < permOrderCost C X := not_le.mp hx0
    simp only [geomStopThreshold, not_le.mpr hxStar_pos, ↓reduceIte]
    set K := geomLevel (permOrderCost C X) r u
    have hiStar_pos : iStar ∈ posIdx := Finset.mem_filter.mpr ⟨Finset.mem_univ _, hxStar_pos⟩
    have hK_in_levels : K ∈ levels := Finset.mem_image.mpr ⟨iStar, hiStar_pos, rfl⟩
    have hlevels_ne : levels.Nonempty := ⟨K, hK_in_levels⟩
    have hK_in_sorted : K ∈ sortedLevels := by
      dsimp [sortedLevels]; simp only [hlevels_ne, ↓reduceDIte]
      exact mem_intRangeList.mpr ⟨Finset.min'_le _ _ hK_in_levels, Finset.le_max' _ _ hK_in_levels⟩
    have h_stop_or_all : (K ∈ sortedLevels ∧ decide (∃ i ∈ batchOf K, X i = true) = true) ∨
        (∀ k ∈ sortedLevels, k ≤ K) := by
      by_cases hex : ∃ i : Fin (n + 1), X i = true
      · left
        refine ⟨hK_in_sorted, decide_eq_true ⟨iStar, ?_, stopFinIndex_spec hex⟩⟩
        exact Finset.mem_filter.mpr ⟨hiStar_pos, rfl⟩
      · right
        have hiStar_last : iStar = Fin.last n := stopFinIndex_of_all_false hex
        have hmax_le : levels.max' hlevels_ne ≤ K := by
          apply Finset.max'_le
          intro k hk
          rcases Finset.mem_image.mp hk with ⟨i, hi_pos, rfl⟩
          have hle_last : i ≤ iStar := by rw [hiStar_last]; exact Fin.le_last i
          exact geomLevel_mono (Finset.mem_filter.mp hi_pos).2
            (C.cost_mono (finPrefix_mono hle_last)) hr u
        intro k hk
        dsimp [sortedLevels] at hk; simp only [hlevels_ne, ↓reduceDIte] at hk
        exact le_trans (mem_intRangeList.mp hk).2 hmax_le
    have hL : ∀ (L : List ℤ), L.Nodup → L.Pairwise (· ≤ ·) →
        ((K ∈ L ∧ decide (∃ i ∈ batchOf K, X i = true) = true) ∨ (∀ k ∈ L, k ≤ K)) →
        ((testedBatchPrefix X (L.map batchOf)).map C.cost).sum ≤
          ∑ k ∈ L.toFinset.filter (· ≤ K), r ^ ((k : ℝ) + u) := by
      intro L
      induction L with
      | nil => intro _ _ _; simp [testedBatchPrefix]
      | cons k₀ tl ih =>
        intro hnd hpw hcond
        rcases List.nodup_cons.mp hnd with ⟨hk₀_not_tl, hnd_tl⟩
        rcases List.pairwise_cons.mp hpw with ⟨hk₀_le_tl, hpw_tl⟩
        have hk₀_le_K : k₀ ≤ K := by
          rcases hcond with ⟨hK_mem, _⟩ | hall
          · rcases List.mem_cons.mp hK_mem with rfl | hK_tl
            · exact le_refl _
            · exact hk₀_le_tl K hK_tl
          · exact hall k₀ List.mem_cons_self
        have hk₀_not_fin : k₀ ∉ tl.toFinset.filter (· ≤ K) := fun hmem ↦
          hk₀_not_tl (List.mem_toFinset.mp (Finset.mem_filter.mp hmem).1)
        have hfin_insert : (k₀ :: tl).toFinset.filter (· ≤ K) =
            insert k₀ (tl.toFinset.filter (· ≤ K)) := by
          ext z; simp only [List.toFinset_cons, Finset.mem_filter, Finset.mem_insert]
          constructor
          · rintro ⟨h1 | h2, hzK⟩
            · exact Or.inl h1
            · exact Or.inr ⟨h2, hzK⟩
          · rintro (h1 | ⟨h2, hzK⟩)
            · subst h1; exact ⟨Or.inl rfl, hk₀_le_K⟩
            · exact ⟨Or.inr h2, hzK⟩
        simp only [List.map_cons]
        rw [hfin_insert, Finset.sum_insert hk₀_not_fin]
        have hcost_k₀ := cost_levelBatch_le C hr u k₀
        by_cases hex₀ : ∃ i ∈ batchOf k₀, X i = true
        · rw [testedBatchPrefix_cons_pos hex₀]
          simp only [List.map_cons, List.map_nil, List.sum_cons, List.sum_nil, add_zero]
          have hrest : 0 ≤ ∑ k ∈ tl.toFinset.filter (· ≤ K), r ^ ((k : ℝ) + u) :=
            Finset.sum_nonneg (fun _ _ ↦ Real.rpow_nonneg (by linarith) _)
          linarith
        · rw [testedBatchPrefix_cons_neg hex₀]
          simp only [List.map_cons, List.sum_cons]
          have hdec₀ : decide (∃ i ∈ batchOf k₀, X i = true) = false := decide_eq_false hex₀
          have hcond_tl : (K ∈ tl ∧ decide (∃ i ∈ batchOf K, X i = true) = true) ∨ (∀ k ∈ tl, k ≤ K) := by
            rcases hcond with ⟨hK_mem, hK_any⟩ | hall
            · rcases List.mem_cons.mp hK_mem with rfl | hK_tl
              · rw [hdec₀] at hK_any; cases hK_any
              · exact Or.inl ⟨hK_tl, hK_any⟩
            · exact Or.inr (fun k hk ↦ hall k (List.mem_cons_of_mem _ hk))
          linarith [ih hnd_tl hpw_tl hcond_tl]
    have hpos_sum : ((testedBatchPrefix X (sortedLevels.map batchOf)).map C.cost).sum ≤
        (r / (r - 1)) * r ^ ((K : ℝ) + u) :=
      (hL sortedLevels hsorted_nd hsorted_pw h_stop_or_all).trans
        (sum_sorted_geom_levels_le hr u K _ (fun _ hk ↦ (Finset.mem_filter.mp hk).2))
    by_cases hzero_ne : zeroBatch.Nonempty
    · have hgb : geomBatchesFin C r u = zeroBatch :: sortedLevels.map batchOf := by
        simp [geomBatchesFin, zeroBatch, posIdx, levels, sortedLevels, batchOf, x, hzero_ne]
      have hnot_z : ¬ ∃ i ∈ zeroBatch, X i = true := by
        rintro ⟨j, hj_mem, hj_true⟩
        have hj_zero : x j ≤ 0 := (Finset.mem_filter.mp hj_mem).2
        have hi_le_j : iStar ≤ j := stopFinIndex_le hj_true
        linarith [C.cost_mono (finPrefix_mono hi_le_j)]
      rw [hgb]; dsimp [batchScheduleCost]
      rw [testedBatchPrefix_cons_neg hnot_z]
      simp only [List.map_cons, List.sum_cons]
      linarith
    · have hgb : geomBatchesFin C r u = sortedLevels.map batchOf := by
        simp [geomBatchesFin, zeroBatch, posIdx, levels, sortedLevels, batchOf, x, hzero_ne]
      rw [hgb]
      exact hpos_sum

/-- Shared integrability and exact shift-averaging integral for `geomStopThreshold x r`. -/
theorem intervalIntegrable_and_integral_geomStopThreshold {x r : ℝ} (hx : 0 ≤ x) (hr : 1 < r) :
    IntervalIntegrable (fun u ↦ (r / (r - 1)) * geomStopThreshold x r u) MeasureTheory.volume 0 1 ∧
    (∫ u in (0 : ℝ)..1, (r / (r - 1)) * geomStopThreshold x r u) = (r / Real.log r) * x := by
  by_cases hx0 : x ≤ 0
  · have hxeq : x = 0 := le_antisymm hx0 hx
    have hfn : (fun u : ℝ ↦ (r / (r - 1)) * geomStopThreshold x r u) = fun _ ↦ 0 := by
      ext u; simp [geomStopThreshold, hxeq]
    rw [hfn, hxeq, mul_zero]
    exact ⟨intervalIntegrable_const, by simp⟩
  · have hx_pos : 0 < x := not_le.mp hx0
    have hr_pos : 0 < r := by linarith
    have hlogr_ne : Real.log r ≠ 0 := ne_of_gt (Real.log_pos hr)
    have hr1_ne : r - 1 ≠ 0 := by linarith
    have hnot_le : ¬ (x ≤ 0) := not_le.mpr hx_pos
    set y := Real.log x / Real.log r with hy_def
    set m : ℤ := ⌊y⌋
    set θ : ℝ := y - (m : ℝ) with hθ_def
    have hθ0 : 0 ≤ θ := sub_nonneg.mpr (Int.floor_le y)
    have hθ1 : θ < 1 := sub_lt_iff_lt_add'.mpr (Int.lt_floor_add_one y)
    have hx_rpow : x = r ^ y := by
      rw [hy_def, Real.rpow_def_of_pos hr_pos, mul_div_cancel₀ _ hlogr_ne, Real.exp_log hx_pos]
    let f : ℝ → ℝ := fun u ↦ (r / (r - 1)) * geomStopThreshold x r u
    let gL : ℝ → ℝ := fun u ↦ (r / (r - 1)) * x * Real.exp (Real.log r * (1 - θ + u))
    let gR : ℝ → ℝ := fun u ↦ (r / (r - 1)) * x * Real.exp (Real.log r * (u - θ))
    have hae_ne : ∀ c : ℝ, ∀ᵐ u ∂MeasureTheory.volume, u ≠ c := fun c ↦ by
      rw [MeasureTheory.ae_iff]
      have : {u : ℝ | ¬ u ≠ c} = ({c} : Set ℝ) := by ext u; simp
      rw [this]
      exact MeasureTheory.measure_singleton c
    have hae_L : ∀ᵐ u ∂MeasureTheory.volume, u ∈ Set.uIoc (0 : ℝ) θ → f u = gL u := by
      filter_upwards [hae_ne θ] with u hu_ne hu_mem
      rw [Set.uIoc_of_le hθ0] at hu_mem
      have hu0 : 0 < u := hu_mem.1
      have huθ : u < θ := lt_of_le_of_ne hu_mem.2 hu_ne
      have hceil : ⌈y - u⌉ = m + 1 := Int.ceil_eq_iff.mpr
        ⟨by push_cast; linarith, by push_cast; linarith⟩
      change (r / (r - 1)) * geomStopThreshold x r u =
        (r / (r - 1)) * x * Real.exp (Real.log r * (1 - θ + u))
      simp only [geomStopThreshold, hnot_le, ↓reduceIte, geomLevel, hy_def.symm, hceil]
      have hexp : ((m + 1 : ℤ) : ℝ) + u = y + (1 - θ + u) := by push_cast; rw [hθ_def]; ring
      rw [hexp, Real.rpow_add hr_pos, ← hx_rpow, Real.rpow_def_of_pos hr_pos]; ring
    have hae_R : ∀ᵐ u ∂MeasureTheory.volume, u ∈ Set.uIoc θ (1 : ℝ) → f u = gR u := by
      filter_upwards [hae_ne 1] with u hu_ne hu_mem
      rw [Set.uIoc_of_le (le_of_lt hθ1)] at hu_mem
      have huθ : θ < u := hu_mem.1
      have hu1 : u < 1 := lt_of_le_of_ne hu_mem.2 hu_ne
      have hceil : ⌈y - u⌉ = m := Int.ceil_eq_iff.mpr
        ⟨by linarith, by linarith⟩
      change (r / (r - 1)) * geomStopThreshold x r u =
        (r / (r - 1)) * x * Real.exp (Real.log r * (u - θ))
      simp only [geomStopThreshold, hnot_le, ↓reduceIte, geomLevel, hy_def.symm, hceil]
      have hexp : (m : ℝ) + u = y + (u - θ) := by rw [hθ_def]; ring
      rw [hexp, Real.rpow_add hr_pos, ← hx_rpow, Real.rpow_def_of_pos hr_pos]; ring
    have hcont_aff : ∀ b : ℝ,
        Continuous (fun u : ℝ ↦ (r / (r - 1)) * x * Real.exp (Real.log r * (b + u))) := fun b ↦
      continuous_const.mul (Real.continuous_exp.comp (continuous_const.mul (continuous_const.add continuous_id)))
    have hint_gL : IntervalIntegrable gL MeasureTheory.volume 0 θ := (hcont_aff (1 - θ)).intervalIntegrable 0 θ
    have hint_gR : IntervalIntegrable gR MeasureTheory.volume θ 1 := by
      have hrew : gR = fun u : ℝ ↦ (r / (r - 1)) * x * Real.exp (Real.log r * (-θ + u)) := by
        ext u; change (r / (r - 1)) * x * Real.exp (Real.log r * (u - θ)) = _; ring_nf
      rw [hrew]; exact (hcont_aff (-θ)).intervalIntegrable θ 1
    have hint_fL : IntervalIntegrable f MeasureTheory.volume 0 θ :=
      hint_gL.congr_ae ((MeasureTheory.ae_restrict_iff' measurableSet_uIoc).mpr
        (by filter_upwards [hae_L] with u hu hmem; exact (hu hmem).symm))
    have hint_fR : IntervalIntegrable f MeasureTheory.volume θ 1 :=
      hint_gR.congr_ae ((MeasureTheory.ae_restrict_iff' measurableSet_uIoc).mpr
        (by filter_upwards [hae_R] with u hu hmem; exact (hu hmem).symm))
    have hint_f : IntervalIntegrable f MeasureTheory.volume 0 1 := hint_fL.trans hint_fR
    refine ⟨hint_f, ?_⟩
    have hsplit := (intervalIntegral.integral_add_adjacent_intervals hint_fL hint_fR).symm
    have heval_exp : ∀ (b p q : ℝ),
        (∫ u in p..q, (r / (r - 1)) * x * Real.exp (Real.log r * (b + u))) =
          ((r / (r - 1)) * x / Real.log r) *
            (Real.exp (Real.log r * (b + q)) - Real.exp (Real.log r * (b + p))) := by
      intro b p q
      let F : ℝ → ℝ := fun u ↦ ((r / (r - 1)) * x / Real.log r) * Real.exp (Real.log r * (b + u))
      have hderiv : ∀ u ∈ Set.uIcc p q,
          HasDerivAt F ((r / (r - 1)) * x * Real.exp (Real.log r * (b + u))) u := by
        intro u _
        have hd1 : HasDerivAt (fun t : ℝ ↦ Real.log r * (b + t)) (Real.log r) u := by
          simpa using ((hasDerivAt_id u).const_add b).const_mul (Real.log r)
        convert hd1.exp.const_mul ((r / (r - 1)) * x / Real.log r) using 1
        field_simp [hlogr_ne]
      rw [intervalIntegral.integral_eq_sub_of_hasDerivAt hderiv ((hcont_aff b).intervalIntegrable p q)]
      ring
    have hL_val : (∫ u in (0 : ℝ)..θ, f u) =
        ((r / (r - 1)) * x / Real.log r) * (r - Real.exp (Real.log r * (1 - θ))) := by
      rw [intervalIntegral.integral_congr_ae hae_L]
      change (∫ u in (0 : ℝ)..θ, (r / (r - 1)) * x * Real.exp (Real.log r * (1 - θ + u))) = _
      rw [heval_exp (1 - θ) 0 θ]
      have h1 : 1 - θ + θ = 1 := by ring
      have h2 : 1 - θ + 0 = 1 - θ := by ring
      rw [h1, h2, mul_one, Real.exp_log hr_pos]
    have hR_val : (∫ u in θ..1, f u) =
        ((r / (r - 1)) * x / Real.log r) * (Real.exp (Real.log r * (1 - θ)) - 1) := by
      rw [intervalIntegral.integral_congr_ae hae_R]
      change (∫ u in θ..1, (r / (r - 1)) * x * Real.exp (Real.log r * (u - θ))) = _
      have hrew : (fun u : ℝ ↦ (r / (r - 1)) * x * Real.exp (Real.log r * (u - θ))) =
          (fun u : ℝ ↦ (r / (r - 1)) * x * Real.exp (Real.log r * (-θ + u))) := by ext u; ring_nf
      rw [hrew, heval_exp (-θ) θ 1]
      have h1 : -θ + 1 = 1 - θ := by ring
      have h2 : -θ + θ = 0 := by ring
      rw [h1, h2, mul_zero, Real.exp_zero]
    change (∫ u in (0 : ℝ)..1, f u) = _
    rw [hsplit, hL_val, hR_val]
    field_simp [hr1_ne, hlogr_ne]; ring

/-- Theorem 7B(1) Pathwise Randomized Geometric `e`-Bridge (Eq. 6.5). -/
theorem thm7B_1_pathwise_e_bridge {n : ℕ}
    (C : MonotoneSubadditiveCost (Fin (n + 1))) (X : Fin (n + 1) → Bool) :
    let e := Real.exp 1
    (∀ u : ℝ, batchScheduleCost C (geomBatchesFin C e u) X ≤
      (e / (e - 1)) * geomStopThreshold (permOrderCost C X) e u) ∧
    (∫ u in (0 : ℝ)..1, (e / (e - 1)) * geomStopThreshold (permOrderCost C X) e u) =
      e * permOrderCost C X := by
  intro e
  have he_gt1 : 1 < e := Real.one_lt_exp_iff.mpr zero_lt_one
  refine ⟨fun u ↦ geomBatchesFin_cost_le_threshold C he_gt1 u X, ?_⟩
  have hx : 0 ≤ permOrderCost C X := C.cost_nonneg _
  rw [(intervalIntegrable_and_integral_geomStopThreshold hx he_gt1).2]
  simp [e, Real.log_exp]

private lemma intervalIntegral_finset_sum {ι : Type*} [DecidableEq ι]
    (S : Finset ι) (g : ι → ℝ → ℝ)
    (hg : ∀ i ∈ S, IntervalIntegrable (g i) MeasureTheory.volume 0 1) :
    IntervalIntegrable (fun u ↦ ∑ i ∈ S, g i u) MeasureTheory.volume 0 1 ∧
    (∫ u in (0 : ℝ)..1, ∑ i ∈ S, g i u) = ∑ i ∈ S, ∫ u in (0 : ℝ)..1, g i u := by
  induction S using Finset.induction_on with
  | empty => simp [intervalIntegrable_const]
  | @insert a s ha ih =>
    have hga : IntervalIntegrable (g a) MeasureTheory.volume 0 1 := hg a (Finset.mem_insert_self a s)
    have hgs := ih (fun i hi ↦ hg i (Finset.mem_insert_of_mem hi))
    have hrew : (fun u ↦ ∑ i ∈ insert a s, g i u) = fun u ↦ g a u + ∑ i ∈ s, g i u := by
      ext u; exact Finset.sum_insert ha
    rw [hrew, Finset.sum_insert ha]
    exact ⟨hga.add hgs.1, intervalIntegral.integral_add hga hgs.1 ▸ congrArg (_ + ·) hgs.2⟩

/-- Theorem 7B(1) Deterministic Shift Existence (`OPT_batch ≤ e * OPT_perm`, Eq. 6.5) under
ANY nonnegative joint prior `μ` on `{0, 1}^{n+1}` (requiring ZERO independence). -/
theorem thm7B_1_exists_deterministic_e_batch_schedule {n : ℕ}
    (C : MonotoneSubadditiveCost (Fin (n + 1)))
    (μ : (Fin (n + 1) → Bool) → ℝ) (hμ : ∀ X, 0 ≤ μ X) :
    ∃ uStar ∈ Set.Ico (0 : ℝ) 1,
      (∑ X : Fin (n + 1) → Bool,
          μ X * batchScheduleCost C (geomBatchesFin C (Real.exp 1) uStar) X) ≤
        Real.exp 1 * (∑ X : Fin (n + 1) → Bool, μ X * permOrderCost C X) := by
  let e := Real.exp 1
  have he_gt1 : 1 < e := Real.one_lt_exp_iff.mpr zero_lt_one
  let term (X : Fin (n + 1) → Bool) (u : ℝ) : ℝ :=
    μ X * ((e / (e - 1)) * geomStopThreshold (permOrderCost C X) e u)
  let env (u : ℝ) : ℝ := ∑ X : Fin (n + 1) → Bool, term X u
  have hint_term : ∀ X ∈ (Finset.univ : Finset (Fin (n + 1) → Bool)),
      IntervalIntegrable (term X) MeasureTheory.volume 0 1 := fun X _ ↦
    ((intervalIntegrable_and_integral_geomStopThreshold (C.cost_nonneg _) he_gt1).1).const_mul (μ X)
  rcases intervalIntegral_finset_sum Finset.univ term hint_term with ⟨hint_env, hsum_int⟩
  have hint_eq : (∫ u in (0 : ℝ)..1, env u) =
      e * (∑ X : Fin (n + 1) → Bool, μ X * permOrderCost C X) := by
    change (∫ u in (0 : ℝ)..1, ∑ X : Fin (n + 1) → Bool, term X u) = _
    rw [hsum_int, Finset.mul_sum]
    refine Finset.sum_congr rfl (fun X _ ↦ ?_)
    dsimp [term]
    rw [intervalIntegral.integral_const_mul, (thm7B_1_pathwise_e_bridge C X).2]; ring
  by_contra hnone
  push Not at hnone
  set target := e * (∑ X : Fin (n + 1) → Bool, μ X * permOrderCost C X)
  have hpoint_gt : ∀ u ∈ Set.Ico (0 : ℝ) 1, target < env u := fun u hu ↦
    lt_of_lt_of_le (hnone u hu) (Finset.sum_le_sum fun X _ ↦
      mul_le_mul_of_nonneg_left ((thm7B_1_pathwise_e_bridge C X).1 u) (hμ X))
  have hsub_int : IntervalIntegrable (fun u ↦ env u - target) MeasureTheory.volume 0 1 :=
    hint_env.sub intervalIntegrable_const
  have hsub_zero : (∫ u in (0 : ℝ)..1, (env u - target)) = 0 := by
    rw [intervalIntegral.integral_sub hint_env intervalIntegrable_const, hint_eq]; simp
  have hae_ne1 : ∀ᵐ u ∂MeasureTheory.volume, u ≠ (1 : ℝ) := by
    rw [MeasureTheory.ae_iff]
    have : {u : ℝ | ¬ u ≠ (1 : ℝ)} = ({1} : Set ℝ) := by ext u; simp
    rw [this]; exact MeasureTheory.measure_singleton 1
  have hae_pos : ∀ᵐ u ∂(MeasureTheory.volume.restrict (Set.Ioc (0 : ℝ) 1)),
      0 < env u - target := by
    rw [MeasureTheory.ae_restrict_iff' measurableSet_Ioc]
    filter_upwards [hae_ne1] with u hu1 hu_mem
    linarith [hpoint_gt u ⟨le_of_lt hu_mem.1, lt_of_le_of_ne hu_mem.2 hu1⟩]
  have hint_on := (intervalIntegrable_iff_integrableOn_Ioc_of_le zero_le_one).mp hsub_int
  have hmeas_pos : 0 < MeasureTheory.volume (Set.Ioc (0 : ℝ) 1) := by simp [Real.volume_Ioc]
  have hint_gt0 : 0 < ∫ u in Set.Ioc (0 : ℝ) 1, (env u - target) := by
    rw [MeasureTheory.integral_pos_iff_support_of_nonneg_ae
      (hae_pos.mono (fun _ h ↦ le_of_lt h)) hint_on]
    rw [MeasureTheory.Measure.restrict_apply' measurableSet_Ioc]
    have hsupp_ae : (Set.Ioc (0 : ℝ) 1 : Set ℝ) ≤ᵐ[MeasureTheory.volume]
        Function.support (fun u ↦ env u - target) ∩ Set.Ioc (0 : ℝ) 1 := by
      filter_upwards [hae_ne1] with u hu1 hu_mem
      refine ⟨Function.mem_support.mpr ?_, hu_mem⟩
      linarith [hpoint_gt u ⟨le_of_lt hu_mem.1, lt_of_le_of_ne hu_mem.2 hu1⟩]
    exact lt_of_lt_of_le hmeas_pos (MeasureTheory.measure_mono_ae hsupp_ae)
  rw [intervalIntegral.integral_of_le zero_le_one] at hsub_zero
  linarith

/-! ## Theorem 7B(1c): Pure-Rational Deterministic Dyadic Prefix-Doubling `4`-Bridge -/

/-- Partitions positive-prefix-cost indices `[idx, ..., N-1]` into dyadic doubling ranges `[i_j, m_j]`. -/
noncomputable def dyadicRangesAux (N : ℕ) (x : ℕ → ℝ) : ℕ → ℕ → List (ℕ × ℕ)
  | 0, _ => []
  | fuel + 1, idx =>
    open Classical in
    if idx ≥ N then []
    else
      let b := x idx
      let hi := ((List.range (N - idx)).filter (fun d ↦ decide (x (idx + d) ≤ 2 * b))).getLast?.getD 0
      let m := idx + hi
      (idx, m) :: dyadicRangesAux N x fuel (m + 1)

/-- Pure-rational deterministic dyadic prefix-doubling batch schedule on `Fin (n + 1)`. -/
noncomputable def dyadicBatchesFin {n : ℕ}
    (C : MonotoneSubadditiveCost (Fin (n + 1))) : List (Finset (Fin (n + 1))) :=
  open Classical in
  let xNat (k : ℕ) : ℝ := if hk : k < n + 1 then C.cost (finPrefix ⟨k, hk⟩) else 0
  let zeroBatch : Finset (Fin (n + 1)) := Finset.univ.filter (fun i ↦ C.cost (finPrefix i) ≤ 0)
  let ranges := dyadicRangesAux (n + 1) xNat (n + 1) zeroBatch.card
  let posBatches := ranges.map (fun p ↦ Finset.univ.filter (fun i : Fin (n + 1) ↦ p.1 ≤ i.val ∧ i.val ≤ p.2))
  if zeroBatch.Nonempty then zeroBatch :: posBatches else posBatches

/-- Core dyadic doubling strict geometric inequality: given pairs `(b_k, c_k)` with `b_0 > 0`,
`c_k ≤ 2 * b_k`, `2 * b_k < b_{k+1}`, and `b_{last} ≤ x`, we have `∑ c_k < 4 * x`. -/
theorem dyadic_positive_batches_strict_lt_four
    (ps : List (ℝ × ℝ)) (x : ℝ) (hne : ps ≠ [])
    (hpos : ∀ p ∈ ps, 0 < p.1 ∧ p.2 ≤ 2 * p.1)
    (hdouble : ps.Pairwise (fun p q ↦ 2 * p.1 < q.1))
    (hlast : (ps.getLast hne).1 ≤ x) :
    (ps.map Prod.snd).sum < 4 * x := by
  cases ps with
  | nil => exact False.elim (hne rfl)
  | cons p₀ tl =>
    have hp₀ : 0 < p₀.1 ∧ p₀.2 ≤ 2 * p₀.1 := hpos p₀ List.mem_cons_self
    cases tl with
    | nil =>
      simp only [List.getLast_singleton] at hlast
      simp only [List.map_cons, List.map_nil, List.sum_cons, List.sum_nil, add_zero]; linarith
    | cons p₁ tl' =>
      rcases List.pairwise_cons.mp hdouble with ⟨hp₀_lt, hpw_tl⟩
      have hp01 : 2 * p₀.1 < p₁.1 := hp₀_lt p₁ List.mem_cons_self
      suffices hacc : ∀ (acc : ℝ) (L : List (ℝ × ℝ)) (hL : L ≠ []),
          0 < acc →
          (∀ q ∈ L, 0 < q.1 ∧ q.2 ≤ 2 * q.1) →
          2 * acc ≤ (L.head hL).1 →
          L.Pairwise (fun p q ↦ 2 * p.1 < q.1) →
          (L.map Prod.snd).sum + 4 * acc ≤ 4 * (L.getLast hL).1 by
        have htail := hacc p₀.1 (p₁ :: tl') (by simp) hp₀.1
          (fun q hq ↦ hpos q (List.mem_cons_of_mem _ hq))
          (by simpa using le_of_lt hp01) hpw_tl
        have hlast_eq : (p₀ :: p₁ :: tl').getLast hne = (p₁ :: tl').getLast (by simp) :=
          List.getLast_cons (by simp)
        rw [hlast_eq] at hlast
        simp only [List.map_cons, List.sum_cons] at htail ⊢; linarith
      intro acc L
      induction L generalizing acc with
      | nil => intro hL; exact False.elim (hL rfl)
      | cons q ql ih =>
        intro hL hacc_pos hposL h2acc hpwL
        simp only [List.head_cons] at h2acc
        have hq : 0 < q.1 ∧ q.2 ≤ 2 * q.1 := hposL q List.mem_cons_self
        cases ql with
        | nil =>
          simp only [List.map_cons, List.map_nil, List.sum_cons, List.sum_nil, add_zero,
            List.getLast_singleton]; linarith
        | cons q₂ ql' =>
          rcases List.pairwise_cons.mp hpwL with ⟨hq_lt, hpw_ql⟩
          have hq12 : 2 * q.1 < q₂.1 := hq_lt q₂ List.mem_cons_self
          have hrec := ih q.1 (by simp) hq.1
            (fun r hr ↦ hposL r (List.mem_cons_of_mem _ hr))
            (by simpa using le_of_lt hq12) hpw_ql
          have hlast_eq : (q :: q₂ :: ql').getLast hL = (q₂ :: ql').getLast (by simp) :=
            List.getLast_cons (by simp)
          rw [hlast_eq]; simp only [List.map_cons, List.sum_cons] at hrec ⊢; linarith

private def execRangesAux {n : ℕ} (X : Fin (n + 1) → Bool)
    (batchSet : ℕ × ℕ → Finset (Fin (n + 1))) : List (ℕ × ℕ) → List (ℕ × ℕ)
  | [] => []
  | p :: tl => if decide (∃ i ∈ batchSet p, X i = true) then [p] else p :: execRangesAux X batchSet tl

private lemma execRangesAux_cons_pos {n : ℕ} {X : Fin (n + 1) → Bool}
    {batchSet : ℕ × ℕ → Finset (Fin (n + 1))} {p : ℕ × ℕ} {tl : List (ℕ × ℕ)}
    (h : ∃ i ∈ batchSet p, X i = true) :
    execRangesAux X batchSet (p :: tl) = [p] := by
  rw [execRangesAux.eq_2]; simp [h]

private lemma execRangesAux_cons_neg {n : ℕ} {X : Fin (n + 1) → Bool}
    {batchSet : ℕ × ℕ → Finset (Fin (n + 1))} {p : ℕ × ℕ} {tl : List (ℕ × ℕ)}
    (h : ¬ ∃ i ∈ batchSet p, X i = true) :
    execRangesAux X batchSet (p :: tl) = p :: execRangesAux X batchSet tl := by
  rw [execRangesAux.eq_2]; simp [h]

/-- Theorem 7B(1c) Pure-Rational Deterministic `4`-Bridge with Exact Zero-Cost Dichotomy:
- `permOrderCost C X = 0 → batchScheduleCost C (dyadicBatchesFin C) X = 0`;
- `0 < permOrderCost C X → batchScheduleCost C (dyadicBatchesFin C) X < 4 * permOrderCost C X`;
- Across ALL trajectories: `batchScheduleCost C (dyadicBatchesFin C) X ≤ 4 * permOrderCost C X`. -/
theorem thm7B_1_dyadic_four_bridge_dichotomy {n : ℕ}
    (C : MonotoneSubadditiveCost (Fin (n + 1))) (X : Fin (n + 1) → Bool) :
    (permOrderCost C X = 0 → batchScheduleCost C (dyadicBatchesFin C) X = 0) ∧
    (0 < permOrderCost C X → batchScheduleCost C (dyadicBatchesFin C) X < 4 * permOrderCost C X) ∧
    batchScheduleCost C (dyadicBatchesFin C) X ≤ 4 * permOrderCost C X := by
  classical
  let x : Fin (n + 1) → ℝ := fun i ↦ C.cost (finPrefix i)
  let xNat (k : ℕ) : ℝ := if hk : k < n + 1 then C.cost (finPrefix ⟨k, hk⟩) else 0
  let zeroBatch : Finset (Fin (n + 1)) := Finset.univ.filter (fun i ↦ x i ≤ 0)
  have hzero_cost : C.cost zeroBatch = 0 := cost_zeroBatch_eq_zero C
  have hzero_prefix : ∀ i : Fin (n + 1), i ∈ zeroBatch ↔ i.val < zeroBatch.card := by
    have hdown : ∀ (i j : Fin (n + 1)), j ∈ zeroBatch → i ≤ j → i ∈ zeroBatch := fun i j hj hij ↦
      Finset.mem_filter.mpr ⟨Finset.mem_univ _, le_trans (C.cost_mono (finPrefix_mono hij)) (Finset.mem_filter.mp hj).2⟩
    intro i; constructor
    · intro hi
      have hsub : Finset.univ.filter (fun j : Fin (n + 1) ↦ j ≤ i) ⊆ zeroBatch :=
        fun j hj ↦ hdown j i hi (Finset.mem_filter.mp hj).2
      have hcard_le := Finset.card_le_card hsub
      have hpref_card : (Finset.univ.filter (fun j : Fin (n + 1) ↦ j ≤ i)).card = i.val + 1 := by
        have hbij : Finset.univ.filter (fun j : Fin (n + 1) ↦ j ≤ i) =
            (Finset.range (i.val + 1)).attach.image
              (fun k ↦ ⟨k.1, Nat.lt_of_lt_of_le (Finset.mem_range.mp k.2) i.isLt⟩) := by
          ext j; simp only [Finset.mem_filter, Finset.mem_univ, true_and, Finset.mem_image,
            Finset.mem_attach, Subtype.exists, Finset.mem_range]
          exact ⟨fun hji ↦ ⟨j.val, Nat.lt_succ_of_le hji, Fin.ext rfl⟩,
                 fun ⟨k, hk, hjk⟩ ↦ by subst hjk; exact Nat.le_of_lt_succ hk⟩
        rw [hbij, Finset.card_image_of_injective _ (fun a b h ↦ Subtype.ext (congrArg Fin.val h))]; simp
      omega
    · intro hilt
      by_contra hinot
      have hsub : zeroBatch ⊆ Finset.univ.filter (fun j : Fin (n + 1) ↦ j.val < i.val) := by
        intro j hj; simp only [Finset.mem_filter, Finset.mem_univ, true_and]
        by_contra hge; exact hinot (hdown i j hj (Nat.le_of_not_lt hge))
      have hcard_le := Finset.card_le_card hsub
      have hlt_card : (Finset.univ.filter (fun j : Fin (n + 1) ↦ j.val < i.val)).card = i.val := by
        have hbij : Finset.univ.filter (fun j : Fin (n + 1) ↦ j.val < i.val) =
            (Finset.range i.val).attach.image
              (fun k ↦ ⟨k.1, Nat.lt_trans (Finset.mem_range.mp k.2) i.isLt⟩) := by
          ext j; simp only [Finset.mem_filter, Finset.mem_univ, true_and, Finset.mem_image,
            Finset.mem_attach, Subtype.exists, Finset.mem_range]
          exact ⟨fun hji ↦ ⟨j.val, hji, Fin.ext rfl⟩, fun ⟨k, hk, hjk⟩ ↦ by subst hjk; exact hk⟩
        rw [hbij, Finset.card_image_of_injective _ (fun a b h ↦ Subtype.ext (congrArg Fin.val h))]; simp
      omega
  let batchSet (p : ℕ × ℕ) : Finset (Fin (n + 1)) :=
    Finset.univ.filter (fun i : Fin (n + 1) ↦ p.1 ≤ i.val ∧ i.val ≤ p.2)
  have hbatchSet_cost : ∀ (p : ℕ × ℕ) (hp2 : p.2 < n + 1), C.cost (batchSet p) ≤ xNat p.2 := by
    intro p hp2; simp only [xNat, hp2, ↓reduceDIte]
    exact C.cost_mono (fun i hi ↦ Finset.mem_filter.mpr ⟨Finset.mem_univ _, (Finset.mem_filter.mp hi).2.2⟩)
  have haux_inv : ∀ (fuel idx : ℕ),
      n + 1 - idx ≤ fuel →
      (∀ k, idx ≤ k → k < n + 1 → 0 < xNat k) →
      let rs := dyadicRangesAux (n + 1) xNat fuel idx
      (∀ p ∈ rs, idx ≤ p.1 ∧ p.1 ≤ p.2 ∧ p.2 < n + 1 ∧ 0 < xNat p.1 ∧ xNat p.2 ≤ 2 * xNat p.1) ∧
      (∀ k, idx ≤ k → k < n + 1 → ∃ p ∈ rs, p.1 ≤ k ∧ k ≤ p.2) ∧
      (rs.Pairwise (fun p q ↦ p.2 < q.1 ∧ 2 * xNat p.1 < xNat q.1)) := by
    intro fuel
    induction fuel with
    | zero =>
      intro idx hfuel _
      simp only [dyadicRangesAux]
      exact ⟨by simp, fun k hk1 hk2 ↦ by omega, List.Pairwise.nil⟩
    | succ fuel ih =>
      intro idx hfuel hpos_from
      by_cases hge : idx ≥ n + 1
      · simp only [dyadicRangesAux, hge, ↓reduceIte]
        exact ⟨by simp, fun k hk1 hk2 ↦ by omega, List.Pairwise.nil⟩
      · have hlt : idx < n + 1 := Nat.lt_of_not_ge hge
        have hstep_eq : dyadicRangesAux (n + 1) xNat (fuel + 1) idx =
            let b := xNat idx
            let hi := ((List.range (n + 1 - idx)).filter (fun d ↦ decide (xNat (idx + d) ≤ 2 * b))).getLast?.getD 0
            (idx, idx + hi) :: dyadicRangesAux (n + 1) xNat fuel (idx + hi + 1) := by
          simp [dyadicRangesAux, hge]
        rw [hstep_eq]
        set b := xNat idx
        have hb_pos : 0 < b := hpos_from idx (le_refl _) hlt
        set Lflt := (List.range (n + 1 - idx)).filter (fun d ↦ decide (xNat (idx + d) ≤ 2 * b))
        have h0_mem : 0 ∈ Lflt := List.mem_filter.mpr ⟨List.mem_range.mpr (by omega),
          decide_eq_true (by rw [Nat.add_zero]; linarith)⟩
        have hL_ne : Lflt ≠ [] := List.ne_nil_of_mem h0_mem
        set hi := Lflt.getLast?.getD 0
        have hhi_last : hi = Lflt.getLast hL_ne := by
          simp [hi, List.getLast?_eq_some_getLast hL_ne]
        have hhi_mem : hi ∈ Lflt := hhi_last ▸ List.getLast_mem hL_ne
        rcases List.mem_filter.mp hhi_mem with ⟨hhi_rng, hhi_le⟩
        have hhi_lt : hi < n + 1 - idx := List.mem_range.mp hhi_rng
        have hhi_cost : xNat (idx + hi) ≤ 2 * b := of_decide_eq_true hhi_le
        set m := idx + hi
        have hm_lt : m < n + 1 := by omega
        have h_next_gt : ∀ k, m < k → k < n + 1 → 2 * b < xNat k := by
          intro k hmk hk_lt
          by_contra hnot_gt
          let d := k - idx
          have hd_mem : d ∈ Lflt := List.mem_filter.mpr ⟨List.mem_range.mpr (by omega),
            decide_eq_true (by
              have h1 : idx + d = k := by omega
              rw [h1]; exact not_lt.mp hnot_gt)⟩
          have hsorted_flt : Lflt.Pairwise (· < ·) := List.Pairwise.filter _ List.pairwise_lt_range
          obtain ⟨i_d, hi_d_lt, hget_d⟩ := List.getElem_of_mem hd_mem
          have hlast_idx := List.getLast_eq_getElem hL_ne
          by_cases heq_i : i_d = Lflt.length - 1
          · have : d = hi := by rw [hhi_last, hlast_idx, ← hget_d]; simp [heq_i]
            omega
          · have hlt_p := List.pairwise_iff_getElem.mp hsorted_flt i_d (Lflt.length - 1)
              hi_d_lt (Nat.sub_lt (List.length_pos_iff.mpr hL_ne) Nat.one_pos) (by omega)
            rw [hget_d, ← hlast_idx, ← hhi_last] at hlt_p
            omega
        rcases ih (m + 1) (by omega) (fun k hk1 hk2 ↦ hpos_from k (by omega) hk2) with
          ⟨hrec_mem, hrec_cov, hrec_pw⟩
        refine ⟨?_, ?_, List.pairwise_cons.mpr ⟨fun q hq ↦ ?_, hrec_pw⟩⟩
        · intro p hp
          rcases List.mem_cons.mp hp with rfl | hp_tl
          · exact ⟨le_refl _, by omega, hm_lt, hb_pos, hhi_cost⟩
          · rcases hrec_mem p hp_tl with ⟨h1, h2, h3, h4, h5⟩
            exact ⟨by omega, h2, h3, h4, h5⟩
        · intro k hk1 hk2
          by_cases hkm : k ≤ m
          · exact ⟨(idx, m), List.mem_cons_self, hk1, hkm⟩
          · obtain ⟨p, hp_mem, hp1, hp2⟩ := hrec_cov k (by omega) hk2
            exact ⟨p, List.mem_cons_of_mem _ hp_mem, hp1, hp2⟩
        · rcases hrec_mem q hq with ⟨hq1, _, hq3, _, _⟩
          have hmq : m < q.1 := by omega
          exact ⟨hmq, h_next_gt q.1 hmq (by omega)⟩
  let startIdx := zeroBatch.card
  have hpos_after_zero : ∀ k, startIdx ≤ k → k < n + 1 → 0 < xNat k := by
    intro k hk1 hk2
    have hnot_zero : (⟨k, hk2⟩ : Fin (n + 1)) ∉ zeroBatch := by
      rw [hzero_prefix]; change ¬ (k < startIdx); omega
    have hnot_le : ¬ (x ⟨k, hk2⟩ ≤ 0) := fun h ↦ hnot_zero (Finset.mem_filter.mpr ⟨Finset.mem_univ _, h⟩)
    simp only [xNat, hk2, ↓reduceDIte]
    exact not_le.mp hnot_le
  rcases haux_inv (n + 1) startIdx (by omega) hpos_after_zero with ⟨hrs_mem, hrs_cov, hrs_pw⟩
  set rs := dyadicRangesAux (n + 1) xNat (n + 1) startIdx
  let iStar := stopFinIndex X
  have h_branch_zero : permOrderCost C X = 0 → batchScheduleCost C (dyadicBatchesFin C) X = 0 := by
    intro hx0_eq
    have hxStar0 : x iStar = 0 := hx0_eq
    have hiStar_zero : iStar ∈ zeroBatch := Finset.mem_filter.mpr ⟨Finset.mem_univ _, le_of_eq hxStar0⟩
    have hzero_ne : zeroBatch.Nonempty := ⟨iStar, hiStar_zero⟩
    have hdb : dyadicBatchesFin C = zeroBatch :: rs.map batchSet := by
      change (if zeroBatch.Nonempty then zeroBatch :: rs.map batchSet else rs.map batchSet) = _
      rw [ite_eq_left_iff.mpr (fun h ↦ False.elim (h hzero_ne))]
    rw [hdb]
    by_cases hex : ∃ i : Fin (n + 1), X i = true
    · have hex_z : ∃ i ∈ zeroBatch, X i = true := ⟨iStar, hiStar_zero, stopFinIndex_spec hex⟩
      dsimp [batchScheduleCost]
      rw [testedBatchPrefix_cons_pos hex_z]; simp [hzero_cost]
    · have hiStar_last : iStar = Fin.last n := stopFinIndex_of_all_false hex
      have hall : zeroBatch = Finset.univ := by
        ext i; simp only [Finset.mem_univ, iff_true]
        have hle_last : i ≤ iStar := by rw [hiStar_last]; exact Fin.le_last i
        have hile : x i ≤ x iStar := C.cost_mono (finPrefix_mono hle_last)
        exact Finset.mem_filter.mpr ⟨Finset.mem_univ _, by linarith⟩
      have hrs_nil : rs = [] := by
        dsimp [rs, startIdx]; rw [hall]; simp [dyadicRangesAux]
      have hnot_z : ¬ ∃ i ∈ zeroBatch, X i = true := fun ⟨i, _, hi⟩ ↦ hex ⟨i, hi⟩
      dsimp [batchScheduleCost]
      rw [testedBatchPrefix_cons_neg hnot_z, hrs_nil]; simp [testedBatchPrefix, hzero_cost]
  have h_branch_pos : 0 < permOrderCost C X →
      batchScheduleCost C (dyadicBatchesFin C) X < 4 * permOrderCost C X := by
    intro hx_pos
    have hiStar_not_zero : iStar ∉ zeroBatch := fun hmem ↦ by
      have : x iStar ≤ 0 := (Finset.mem_filter.mp hmem).2
      dsimp [permOrderCost, x, iStar] at hx_pos this; linarith
    have hiStar_ge_start : startIdx ≤ iStar.val := by
      have := mt (hzero_prefix iStar).mpr hiStar_not_zero; omega
    have hnot_zero_true : ¬ ∃ i ∈ zeroBatch, X i = true := by
      rintro ⟨j, hj_mem, hj_true⟩
      have hj_lt : j.val < startIdx := (hzero_prefix j).mp hj_mem
      have hi_le_j : iStar ≤ j := stopFinIndex_le hj_true
      have : iStar.val ≤ j.val := hi_le_j
      omega
    have hcost_red : batchScheduleCost C (dyadicBatchesFin C) X =
        ((testedBatchPrefix X (rs.map batchSet)).map C.cost).sum := by
      by_cases hzne : zeroBatch.Nonempty
      · have hdb : dyadicBatchesFin C = zeroBatch :: rs.map batchSet := by
          change (if zeroBatch.Nonempty then zeroBatch :: rs.map batchSet else rs.map batchSet) = _
          rw [ite_eq_left_iff.mpr (fun h ↦ False.elim (h hzne))]
        rw [hdb]; dsimp [batchScheduleCost]
        rw [testedBatchPrefix_cons_neg hnot_zero_true]; simp [hzero_cost]
      · have hdb : dyadicBatchesFin C = rs.map batchSet := by
          change (if zeroBatch.Nonempty then zeroBatch :: rs.map batchSet else rs.map batchSet) = _
          rw [ite_eq_right_iff.mpr (fun h ↦ False.elim (hzne h))]
        rw [hdb]; rfl
    rw [hcost_red]
    obtain ⟨pStar, hpStar_mem, hpStar_lo, hpStar_hi⟩ :=
      hrs_cov iStar.val hiStar_ge_start iStar.isLt
    let execRanges := execRangesAux X batchSet
    have hexec_map : ∀ L : List (ℕ × ℕ),
        testedBatchPrefix X (L.map batchSet) = (execRanges L).map batchSet := by
      intro L; induction L with
      | nil => rfl
      | cons p tl ih =>
        simp only [List.map_cons]
        by_cases hsp : ∃ i ∈ batchSet p, X i = true
        · rw [testedBatchPrefix_cons_pos hsp]
          change [batchSet p] = (execRangesAux X batchSet (p :: tl)).map batchSet
          rw [execRangesAux_cons_pos hsp]; rfl
        · rw [testedBatchPrefix_cons_neg hsp]
          change batchSet p :: testedBatchPrefix X (tl.map batchSet) =
            (execRangesAux X batchSet (p :: tl)).map batchSet
          rw [execRangesAux_cons_neg hsp, ih]; rfl
    rw [hexec_map]
    have hexec_sub : ∀ (L : List (ℕ × ℕ)) (q : ℕ × ℕ), q ∈ execRanges L → q ∈ L := by
      intro L; induction L with
      | nil => intro _ h; simp [execRanges, execRangesAux] at h
      | cons p tl ih =>
        intro q hq; change q ∈ execRangesAux X batchSet (p :: tl) at hq
        by_cases hsp : ∃ i ∈ batchSet p, X i = true
        · rw [execRangesAux_cons_pos hsp, List.mem_singleton] at hq
          rw [hq]; exact List.mem_cons_self
        · rw [execRangesAux_cons_neg hsp, List.mem_cons] at hq
          rcases hq with rfl | hq_tl
          · exact List.mem_cons_self
          · exact List.mem_cons_of_mem _ (ih q hq_tl)
    have hexec_sublist : ∀ L : List (ℕ × ℕ), (execRanges L).Sublist L := by
      intro L; induction L with
      | nil => exact List.Sublist.slnil
      | cons p tl ih =>
        change (execRangesAux X batchSet (p :: tl)).Sublist (p :: tl)
        by_cases hsp : ∃ i ∈ batchSet p, X i = true
        · rw [execRangesAux_cons_pos hsp]; exact List.Sublist.cons_cons p (List.nil_sublist tl)
        · rw [execRangesAux_cons_neg hsp]; exact List.Sublist.cons_cons p ih
    have h_ind : ∀ (L : List (ℕ × ℕ)),
        (∀ q ∈ L, q.1 ≤ q.2 ∧ q.2 < n + 1) →
        L.Pairwise (fun p q ↦ p.2 < q.1 ∧ 2 * xNat p.1 < xNat q.1) →
        pStar ∈ L →
        execRanges L ≠ [] ∧
          ∀ hne : execRanges L ≠ [], ((execRanges L).getLast hne).1 ≤ iStar.val := by
      intro L; induction L with
      | nil => intro _ _ hmem; simp at hmem
      | cons p tl ih =>
        intro hbnd hpw hmem
        rcases List.pairwise_cons.mp hpw with ⟨hp_lt_tl, hpw_tl⟩
        by_cases hsp : ∃ i ∈ batchSet p, X i = true
        · have heq_exec : execRanges (p :: tl) = [p] := execRangesAux_cons_pos hsp
          refine ⟨by rw [heq_exec]; simp, fun hne ↦ ?_⟩
          have hlast_p : (execRanges (p :: tl)).getLast hne = p := by simp [heq_exec]
          rw [hlast_p]
          rcases List.mem_cons.mp hmem with h_eq | hp_tl
          · subst h_eq; exact hpStar_lo
          · have := (hp_lt_tl pStar hp_tl).1
            have hp12 := (hbnd p List.mem_cons_self).1
            omega
        · have heq_exec : execRanges (p :: tl) = p :: execRanges tl := execRangesAux_cons_neg hsp
          rcases List.mem_cons.mp hmem with h_eq | hp_tl
          · subst h_eq
            have hno_true : ¬ ∃ i : Fin (n + 1), X i = true := by
              intro hex
              have hi_in_p : iStar ∈ batchSet pStar :=
                Finset.mem_filter.mpr ⟨Finset.mem_univ _, hpStar_lo, hpStar_hi⟩
              exact hsp ⟨iStar, hi_in_p, stopFinIndex_spec hex⟩
            have hiStar_last : iStar = Fin.last n := stopFinIndex_of_all_false hno_true
            refine ⟨by rw [heq_exec]; simp, fun hne ↦ ?_⟩
            set qLast := (execRanges (pStar :: tl)).getLast hne
            have hlast_mem : qLast ∈ pStar :: tl := hexec_sub (pStar :: tl) qLast (List.getLast_mem hne)
            rcases hbnd qLast hlast_mem with ⟨h1, h2⟩
            have hi_val : iStar.val = n := by rw [hiStar_last]; rfl
            omega
          · have hrec := ih (fun q hq ↦ hbnd q (List.mem_cons_of_mem _ hq)) hpw_tl hp_tl
            refine ⟨by rw [heq_exec]; simp, fun hne ↦ ?_⟩
            have hlast_eq : (execRanges (p :: tl)).getLast hne = (execRanges tl).getLast hrec.1 := by
              simp [heq_exec, List.getLast_cons hrec.1]
            rw [hlast_eq]
            exact hrec.2 hrec.1
    rcases h_ind rs (fun q hq ↦ ⟨(hrs_mem q hq).2.1, (hrs_mem q hq).2.2.1⟩) hrs_pw hpStar_mem with
      ⟨hes_ne, hes_last⟩
    set es := execRanges rs
    let ps : List (ℝ × ℝ) := es.map (fun p ↦ (xNat p.1, C.cost (batchSet p)))
    have hps_ne : ps ≠ [] := by simp [ps, hes_ne]
    have hes_pw : es.Pairwise (fun p q ↦ p.2 < q.1 ∧ 2 * xNat p.1 < xNat q.1) :=
      List.Pairwise.sublist (hexec_sublist rs) hrs_pw
    have hlt4 := dyadic_positive_batches_strict_lt_four ps (permOrderCost C X) hps_ne
      (fun pair hpair ↦ by
        rcases List.mem_map.mp hpair with ⟨p, hp_es, rfl⟩
        rcases hrs_mem p (hexec_sub rs p hp_es) with ⟨_, _, hp2_lt, hpos1, hle2⟩
        exact ⟨hpos1, (hbatchSet_cost p hp2_lt).trans hle2⟩)
      (by
        rw [List.pairwise_map]
        exact List.Pairwise.imp (fun h ↦ h.2) hes_pw)
      (by
        have hlast_map : ps.getLast hps_ne =
            ((fun p ↦ (xNat p.1, C.cost (batchSet p))) (es.getLast hes_ne)) :=
          List.getLast_map hps_ne
        rw [hlast_map]
        have hp_mem : es.getLast hes_ne ∈ rs := hexec_sub rs _ (List.getLast_mem hes_ne)
        have hp1_lt : (es.getLast hes_ne).1 < n + 1 :=
          Nat.lt_of_le_of_lt (hrs_mem _ hp_mem).2.1 (hrs_mem _ hp_mem).2.2.1
        have hle_iStar : (es.getLast hes_ne).1 ≤ iStar.val := hes_last hes_ne
        simp only [xNat, hp1_lt, ↓reduceDIte]
        exact C.cost_mono (finPrefix_mono hle_iStar))
    have hsum_eq : (ps.map Prod.snd).sum = ((es.map batchSet).map C.cost).sum := by
      dsimp [ps]
      rw [List.map_map, List.map_map]
      rfl
    linarith
  refine ⟨h_branch_zero, h_branch_pos, ?_⟩
  by_cases h0 : permOrderCost C X ≤ 0
  · have heq0 : permOrderCost C X = 0 := le_antisymm h0 (C.cost_nonneg _)
    rw [h_branch_zero heq0, heq0]; linarith
  · exact le_of_lt (h_branch_pos (not_le.mp h0))

end AlayaFormal.Sequential
