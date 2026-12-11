module

public import Mathlib.Analysis.SpecialFunctions.ExpDeriv
public import Mathlib.Analysis.SpecialFunctions.Log.Basic
public import Mathlib.Analysis.SpecialFunctions.Pow.Real
public import Mathlib.MeasureTheory.Integral.IntervalIntegral.Basic
public import Mathlib.MeasureTheory.Integral.IntervalIntegral.FundThmCalculus
public import Mathlib.MeasureTheory.Measure.Lebesgue.Basic
public import Mathlib.Data.Finset.Basic
public import Mathlib.Data.Fintype.BigOperators
public import Mathlib.Data.Fintype.Perm
public import Mathlib.Data.Fintype.Pi
public import Mathlib.Data.Fintype.Powerset
public import Mathlib.Tactic.Linarith
public import Mathlib.Tactic.Ring
public import Mathlib.Tactic.Positivity

@[expose] public section

/-!
# Persistent Shared Cost vs. Batch-Reset Geometric & Dyadic Bridges (Theorem 7B(1))

Formalizes Volume I §4.1 (Theorem 7B(1), Eq. 6.5) and Volume III Part I §I.5 (§G.3(1)):
- Monotone subadditive set costs, permutation pullback, and nonnegative shared-component union costs;
- Non-vacuous valid batch schedules `IsValidBatchSchedule n Bs` (nonempty, pairwise disjoint,
  covering `Finset.univ`), proof that `¬ IsValidBatchSchedule n []` for `0 < n`, finite enumeration
  `validBatchSchedules n`, and constructive flattening of every valid batch schedule to a genuine
  permutation `π : Equiv.Perm (Fin n)` with pathwise cost `permOrderCost C π X ≤ batchScheduleCost`;
- Arbitrary-order `OPT_perm` over all `π : Equiv.Perm (Fin n)`, deterministic permutation
  sufficiency among all valid adaptive sequential complementary-certificate policies (`SeqTestPolicy`),
  and `OPT_batch` over all `IsValidBatchSchedule n Bs`;
- Filtered log-uniform geometric batching `geomSchedule C π r u` returning `IsValidBatchSchedule n`,
  direct measurability/integrability and integral bound
  `∫ u in (0 : ℝ)..1, batchScheduleCost C (geomSchedule C π (Real.exp 1) u) X ≤ Real.exp 1 * permOrderCost C π X`,
  deterministic shift existence, and `OPT_perm ≤ OPT_batch ≤ Real.exp 1 * OPT_perm` (Eq. 6.5);
- Filtered deterministic dyadic prefix-doubling batching `dyadicSchedule C π` returning
  `IsValidBatchSchedule n`, plus an executable rational `ℚ`-valued construction `dyadicScheduleRat`
  (`c : Finset (Fin n) → ℚ`) proving `= 0` when `x = 0` and `< 4 * x` when `x > 0`.
(Theorem 7B(2)–(3) and Counterexamples C46–C47 are formalized in `TreeBindingApprox.lean`;
cohesive measure-theoretic, permutation-sufficiency, and dyadic invariants account for >500 lines.)
-/

namespace AlayaFormal.Sequential

open scoped BigOperators

/-! ## Section 1: Monotone Subadditive Set Costs and Shared-Component Union Costs -/

/-- A nonnegative, normalized (`C ∅ = 0`), monotone, subadditive cost function on finite test sets. -/
structure MonotoneSubadditiveCost (α : Type*) [DecidableEq α] where
  cost : Finset α → ℝ
  cost_empty : cost ∅ = 0
  cost_nonneg : ∀ S, 0 ≤ cost S
  cost_mono : ∀ {S T}, S ⊆ T → cost S ≤ cost T
  cost_subadd : ∀ S T, cost (S ∪ T) ≤ cost S + cost T

/-- Pullback of a monotone subadditive cost function along any map `f : β → α`. -/
def MonotoneSubadditiveCost.pullback {α β : Type*} [DecidableEq α] [DecidableEq β]
    (C : MonotoneSubadditiveCost α) (f : β → α) : MonotoneSubadditiveCost β where
  cost S := C.cost (S.image f)
  cost_empty := by simp [C.cost_empty]
  cost_nonneg S := C.cost_nonneg (S.image f)
  cost_mono hST := C.cost_mono (Finset.image_subset_image hST)
  cost_subadd S T := by
    rw [Finset.image_union]
    exact C.cost_subadd (S.image f) (T.image f)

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

/-! ## Section 2: Complementary Certificate Semantics & Valid Batch Schedules -/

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

/-- Permanent-reuse cost incurred along ordered test list `L` on outcome vector `X`. -/
def permListCost {α : Type*} [DecidableEq α]
    (C : MonotoneSubadditiveCost α) (L : List α) (X : α → Bool) : ℝ :=
  C.cost (testedPrefixList X L).toFinset

/-- Permanent-reuse cost along an arbitrary test permutation `π : Equiv.Perm (Fin n)` on `X`. -/
def permOrderCost {n : ℕ} (C : MonotoneSubadditiveCost (Fin n))
    (π : Equiv.Perm (Fin n)) (X : Fin n → Bool) : ℝ :=
  permListCost C ((List.finRange n).map π) X

/-- Batch-reset cost incurred along ordered batch schedule `Bs` on outcome vector `X`. -/
def batchScheduleCost {α : Type*} [DecidableEq α]
    (C : MonotoneSubadditiveCost α) (Bs : List (Finset α)) (X : α → Bool) : ℝ :=
  ((testedBatchPrefix X Bs).map C.cost).sum

/-- Permanent-reuse cost when executing a batch schedule `Bs` without resetting paid components. -/
def permBatchUnionCost {α : Type*} [DecidableEq α]
    (C : MonotoneSubadditiveCost α) (Bs : List (Finset α)) (X : α → Bool) : ℝ :=
  C.cost ((testedBatchPrefix X Bs).foldr (· ∪ ·) ∅)

/-- Expected permanent-reuse cost of permutation `π` under prior `μ`. -/
def expectedPermCost {n : ℕ} (C : MonotoneSubadditiveCost (Fin n))
    (μ : (Fin n → Bool) → ℝ) (π : Equiv.Perm (Fin n)) : ℝ :=
  ∑ X : Fin n → Bool, μ X * permOrderCost C π X

/-- Expected batch-reset cost of batch schedule `Bs` under prior `μ`. -/
def expectedBatchCost {n : ℕ} (C : MonotoneSubadditiveCost (Fin n))
    (μ : (Fin n → Bool) → ℝ) (Bs : List (Finset (Fin n))) : ℝ :=
  ∑ X : Fin n → Bool, μ X * batchScheduleCost C Bs X

/-- Transport a list of batches along `f : α → β`. -/
def mapBatchSchedule {α β : Type*} [DecidableEq β]
    (f : α → β) (Bs : List (Finset α)) : List (Finset β) :=
  Bs.map (fun B ↦ B.image f)

lemma testedPrefixList_map {α β : Type*} (f : β → α) (X : α → Bool) (L : List β) :
    testedPrefixList X (L.map f) = (testedPrefixList (X ∘ f) L).map f := by
  induction L with
  | nil => rfl
  | cons b tl ih =>
    simp only [List.map_cons, testedPrefixList, Function.comp_apply]
    split_ifs <;> simp [ih]

lemma permOrderCost_eq_pullback {n : ℕ} (C : MonotoneSubadditiveCost (Fin n))
    (π : Equiv.Perm (Fin n)) (X : Fin n → Bool) :
    permOrderCost C π X = permListCost (C.pullback π) (List.finRange n) (X ∘ π) := by
  dsimp [permOrderCost, permListCost, MonotoneSubadditiveCost.pullback]
  rw [testedPrefixList_map]
  congr 1
  ext i
  simp

lemma batchScheduleCost_mapBatchSchedule {α β : Type*} [DecidableEq α] [DecidableEq β]
    (C : MonotoneSubadditiveCost α) (f : β → α) (Bs : List (Finset β)) (X : α → Bool) :
    batchScheduleCost C (mapBatchSchedule f Bs) X =
      batchScheduleCost (C.pullback f) Bs (X ∘ f) := by
  induction Bs with
  | nil => rfl
  | cons B tl ih =>
    have hiff : (∃ i ∈ B.image f, X i = true) ↔ (∃ j ∈ B, (X ∘ f) j = true) := by
      simp [Finset.mem_image]
    simp only [mapBatchSchedule, List.map_cons]
    by_cases hB : ∃ j ∈ B, (X ∘ f) j = true
    · rw [batchScheduleCost, testedBatchPrefix_cons_pos (hiff.mpr hB),
          batchScheduleCost, testedBatchPrefix_cons_pos hB]
      rfl
    · rw [batchScheduleCost, testedBatchPrefix_cons_neg (mt hiff.mp hB),
          batchScheduleCost, testedBatchPrefix_cons_neg hB]
      simp only [List.map_cons, List.sum_cons]
      exact congrArg (C.cost (B.image f) + ·) ih

/-- Valid batch schedule on `Fin n`: every batch is nonempty, batches are pairwise disjoint,
and their union covers `Finset.univ` (Vol. I §4.1 Theorem 7B & Vol. III §G.3). -/
def IsValidBatchSchedule (n : ℕ) (Bs : List (Finset (Fin n))) : Prop :=
  (∀ B ∈ Bs, B.Nonempty) ∧
  Bs.Pairwise Disjoint ∧
  Bs.foldl (· ∪ ·) ∅ = Finset.univ

lemma foldl_union_eq_union_foldr {α : Type*} [DecidableEq α]
    (L : List (Finset α)) (S : Finset α) :
    L.foldl (· ∪ ·) S = S ∪ L.foldr (· ∪ ·) ∅ := by
  induction L generalizing S with
  | nil => simp
  | cons B tl ih =>
    simp only [List.foldl_cons, List.foldr_cons]
    rw [ih (S ∪ B), Finset.union_assoc]

lemma foldl_union_empty_eq_foldr {α : Type*} [DecidableEq α] (L : List (Finset α)) :
    L.foldl (· ∪ ·) ∅ = L.foldr (· ∪ ·) ∅ := by
  rw [foldl_union_eq_union_foldr, Finset.empty_union]

lemma mem_foldr_union_iff {α : Type*} [DecidableEq α] (L : List (Finset α)) (x : α) :
    x ∈ L.foldr (· ∪ ·) ∅ ↔ ∃ B ∈ L, x ∈ B := by
  induction L with
  | nil => simp
  | cons B tl ih => simp [Finset.mem_union, ih]

/-- Non-vacuity of `IsValidBatchSchedule`: for `0 < n`, the empty schedule `[]` is INVALID,
preventing degenerate zero-cost collapse of batch comparators. -/
theorem not_isValidBatchSchedule_nil {n : ℕ} (hn : 0 < n) :
    ¬ IsValidBatchSchedule n [] := by
  rintro ⟨_, _, hcov⟩
  have hmem : (⟨0, hn⟩ : Fin n) ∈ (Finset.univ : Finset (Fin n)) := Finset.mem_univ _
  rw [← hcov] at hmem
  simp at hmem

lemma isValidBatchSchedule_zero_nil : IsValidBatchSchedule 0 [] := by
  refine ⟨by simp, List.Pairwise.nil, ?_⟩
  ext i; exact Fin.elim0 i

lemma isValidBatchSchedule_singleton_univ {n : ℕ} (hn : 0 < n) :
    IsValidBatchSchedule n [Finset.univ] := by
  refine ⟨fun B hB ↦ ?_, List.pairwise_singleton _ _, by simp⟩
  rw [List.mem_singleton.mp hB]
  exact ⟨⟨0, hn⟩, Finset.mem_univ _⟩

lemma IsValidBatchSchedule.map_perm {n : ℕ} {Bs : List (Finset (Fin n))}
    (hBs : IsValidBatchSchedule n Bs) (π : Equiv.Perm (Fin n)) :
    IsValidBatchSchedule n (mapBatchSchedule π Bs) := by
  rcases hBs with ⟨hne, hpw, hcov⟩
  refine ⟨?_, ?_, ?_⟩
  · intro B hB
    rcases List.mem_map.mp hB with ⟨B₀, hB₀, rfl⟩
    exact (hne B₀ hB₀).image π
  · dsimp [mapBatchSchedule]
    rw [List.pairwise_map]
    refine hpw.imp fun {A B} hAB ↦ Finset.disjoint_left.mpr fun y hyA hyB ↦ ?_
    rcases Finset.mem_image.mp hyA with ⟨a, ha, rfl⟩
    rcases Finset.mem_image.mp hyB with ⟨b, hb, hba⟩
    exact Finset.disjoint_left.mp hAB ha (π.injective hba.symm ▸ hb)
  · rw [foldl_union_empty_eq_foldr] at hcov ⊢
    have hfold_img : ∀ L : List (Finset (Fin n)),
        (mapBatchSchedule π L).foldr (· ∪ ·) ∅ =
          (L.foldr (· ∪ ·) (∅ : Finset (Fin n))).image π := fun L ↦ by
      induction L with
      | nil => simp [mapBatchSchedule]
      | cons B tl ih =>
        change B.image π ∪ (mapBatchSchedule π tl).foldr (· ∪ ·) ∅ =
          (B ∪ tl.foldr (· ∪ ·) ∅).image π
        rw [Finset.image_union, ih]
    rw [hfold_img, hcov]
    ext y
    constructor
    · intro _; exact Finset.mem_univ y
    · intro _
      exact Finset.mem_image.mpr ⟨π.symm y, Finset.mem_univ _, π.apply_symm_apply y⟩

lemma IsValidBatchSchedule.length_le {n : ℕ} {Bs : List (Finset (Fin n))}
    (hBs : IsValidBatchSchedule n Bs) : Bs.length ≤ n := by
  rcases hBs with ⟨hne, hpw, hcov⟩
  suffices hcard : ∀ L : List (Finset (Fin n)),
      (∀ B ∈ L, B.Nonempty) → L.Pairwise Disjoint →
      L.length ≤ (L.foldr (· ∪ ·) (∅ : Finset (Fin n))).card by
    have h1 := hcard Bs hne hpw
    rw [← foldl_union_empty_eq_foldr, hcov, Finset.card_univ, Fintype.card_fin] at h1
    exact h1
  intro L
  induction L with
  | nil => simp
  | cons B tl ih =>
    intro hneL hpwL
    rcases List.pairwise_cons.mp hpwL with ⟨hB_tl, hpw_tl⟩
    have hB_pos : 1 ≤ B.card := Finset.card_pos.mpr (hneL B List.mem_cons_self)
    have hdisj : Disjoint B (tl.foldr (· ∪ ·) ∅) := by
      refine Finset.disjoint_left.mpr fun x hxB hxUnion ↦ ?_
      obtain ⟨D, hD, hxD⟩ := (mem_foldr_union_iff tl x).mp hxUnion
      exact Finset.disjoint_left.mp (hB_tl D hD) hxB hxD
    simp only [List.length_cons, List.foldr_cons, Finset.card_union_of_disjoint hdisj]
    have hrec := ih (fun C hC ↦ hneL C (List.mem_cons_of_mem _ hC)) hpw_tl
    omega

/-- Explicit finite set of all valid batch schedules on `Fin n` (bounded by length `≤ n`). -/
noncomputable def validBatchSchedules (n : ℕ) : Finset (List (Finset (Fin n))) :=
  open Classical in
  ((Finset.range (n + 1)).biUnion fun k ↦
    (Finset.univ : Finset (Fin k → Finset (Fin n))).image List.ofFn).filter
    (IsValidBatchSchedule n)

theorem mem_validBatchSchedules {n : ℕ} {Bs : List (Finset (Fin n))} :
    Bs ∈ validBatchSchedules n ↔ IsValidBatchSchedule n Bs := by
  classical
  dsimp [validBatchSchedules]
  rw [Finset.mem_filter]
  refine ⟨fun h ↦ h.2, fun hBs ↦ ⟨?_, hBs⟩⟩
  rw [Finset.mem_biUnion]
  refine ⟨Bs.length, Finset.mem_range.mpr (Nat.lt_succ_of_le hBs.length_le), ?_⟩
  rw [Finset.mem_image]
  refine ⟨fun i : Fin Bs.length ↦ Bs[i.val]'i.isLt, Finset.mem_univ _, ?_⟩
  exact List.ext_getElem (by simp) (fun i _ _ ↦ by simp)

theorem validBatchSchedules_nonempty (n : ℕ) : (validBatchSchedules n).Nonempty := by
  rcases Nat.eq_zero_or_pos n with rfl | hn
  · exact ⟨[], mem_validBatchSchedules.mpr isValidBatchSchedule_zero_nil⟩
  · exact ⟨[Finset.univ], mem_validBatchSchedules.mpr (isValidBatchSchedule_singleton_univ hn)⟩

/-! ## Section 3: Constructive Batch Flattening to `Equiv.Perm (Fin n)` & Pathwise Inequality -/

lemma cost_foldr_union_le_sum {α : Type*} [DecidableEq α]
    (C : MonotoneSubadditiveCost α) (L : List (Finset α)) :
    C.cost (L.foldr (· ∪ ·) ∅) ≤ (L.map C.cost).sum := by
  induction L with
  | nil => simp [C.cost_empty]
  | cons B tl ih =>
    simp only [List.foldr_cons, List.map_cons, List.sum_cons]
    linarith [C.cost_subadd B (tl.foldr (· ∪ ·) ∅)]

lemma testedPrefixList_flatMap_subset_batchUnion_gen {α : Type*} [DecidableEq α]
    (toL : Finset α → List α) (htoL : ∀ (B : Finset α) (x : α), x ∈ toL B ↔ x ∈ B)
    (X : α → Bool) (Bs : List (Finset α)) :
    (testedPrefixList X (Bs.flatMap toL)).toFinset ⊆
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
        · by_cases hany : tl.any X = true <;> simp [hany]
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
    have hstep := hpref_sub (toL B) (tl.flatMap toL)
    have htoFin : (toL B).toFinset = B := by ext u; simp [htoL B u]
    by_cases hB : ∃ i ∈ B, X i = true
    · have hany : (toL B).any X = true := by
        rw [List.any_eq_true]
        rcases hB with ⟨i, hiB, hiX⟩
        exact ⟨i, (htoL B i).mpr hiB, hiX⟩
      have hdec : decide (∃ i ∈ B, X i = true) = true := decide_eq_true hB
      rw [hdec]; simp only [↓reduceIte, List.foldr_cons, List.foldr_nil, Finset.union_empty]
      simp only [hany, ↓reduceIte, htoFin] at hstep
      exact hstep
    · have hany : (toL B).any X = false := by
        rw [Bool.eq_false_iff]; intro h; rw [List.any_eq_true] at h
        rcases h with ⟨i, hiB, hiX⟩; exact hB ⟨i, (htoL B i).mp hiB, hiX⟩
      have hdec : decide (∃ i ∈ B, X i = true) = false := decide_eq_false hB
      rw [hdec]; simp only [Bool.false_eq_true, ↓reduceIte, List.foldr_cons]
      simp only [hany, Bool.false_eq_true, ↓reduceIte, htoFin] at hstep
      intro u hu
      rcases Finset.mem_union.mp (hstep hu) with hB_mem | htl
      · exact Finset.mem_union_left _ hB_mem
      · exact Finset.mem_union_right _ (ih htl)

/-- Canonical ascending list representation of `B : Finset (Fin n)`. -/
def orderedFinBatchList {n : ℕ} (B : Finset (Fin n)) : List (Fin n) :=
  (List.finRange n).filter (· ∈ B)

/-- Computable flattening of a batch schedule `Bs` on `Fin n` into an ordered list of tests. -/
def flattenBatchSchedule {n : ℕ} (Bs : List (Finset (Fin n))) : List (Fin n) :=
  Bs.flatMap orderedFinBatchList

lemma mem_orderedFinBatchList {n : ℕ} (B : Finset (Fin n)) (i : Fin n) :
    i ∈ orderedFinBatchList B ↔ i ∈ B := by
  simp [orderedFinBatchList, List.mem_finRange]

lemma flattenBatchSchedule_nodup_and_length {n : ℕ} {Bs : List (Finset (Fin n))}
    (hBs : IsValidBatchSchedule n Bs) :
    (flattenBatchSchedule Bs).Nodup ∧ (flattenBatchSchedule Bs).length = n := by
  rcases hBs with ⟨hne, hpw, hcov⟩
  have hnd : (flattenBatchSchedule Bs).Nodup := by
    dsimp [flattenBatchSchedule]
    clear hcov hne
    induction Bs with
    | nil => exact List.nodup_nil
    | cons B tl ih =>
      rcases List.pairwise_cons.mp hpw with ⟨hB_tl, hpw_tl⟩
      rw [List.flatMap_cons, List.nodup_append]
      refine ⟨(List.nodup_finRange n).filter _, ih hpw_tl, fun x hxB y hy hxy ↦ ?_⟩
      subst y
      rw [mem_orderedFinBatchList] at hxB
      rw [List.mem_flatMap] at hy
      rcases hy with ⟨C, hC_tl, hxC⟩
      rw [mem_orderedFinBatchList] at hxC
      exact Finset.disjoint_left.mp (hB_tl C hC_tl) hxB hxC
  have htoFin : (flattenBatchSchedule Bs).toFinset = Finset.univ := by
    ext i
    simp only [List.mem_toFinset, Finset.mem_univ, iff_true, flattenBatchSchedule,
      List.mem_flatMap, mem_orderedFinBatchList]
    rw [← mem_foldr_union_iff, ← foldl_union_empty_eq_foldr, hcov]
    exact Finset.mem_univ i
  have hlen : (flattenBatchSchedule Bs).length = n := by
    have hc := List.toFinset_card_of_nodup hnd
    rw [htoFin, Finset.card_univ, Fintype.card_fin] at hc
    exact hc.symm
  exact ⟨hnd, hlen⟩

/-- Constructive permutation `π : Equiv.Perm (Fin n)` obtained by flattening a valid batch schedule. -/
noncomputable def permOfValidBatchSchedule {n : ℕ} {Bs : List (Finset (Fin n))}
    (hBs : IsValidBatchSchedule n Bs) : Equiv.Perm (Fin n) :=
  let hnd_len := flattenBatchSchedule_nodup_and_length hBs
  let f (j : Fin n) : Fin n := (flattenBatchSchedule Bs)[j.val]'(by rw [hnd_len.2]; exact j.isLt)
  have hf_inj : Function.Injective f := fun j₁ j₂ heq ↦
    Fin.ext ((List.Nodup.getElem_inj_iff hnd_len.1).mp heq)
  Equiv.ofBijective f (Finite.injective_iff_bijective.mp hf_inj)

lemma map_finRange_permOfValidBatchSchedule {n : ℕ} {Bs : List (Finset (Fin n))}
    (hBs : IsValidBatchSchedule n Bs) :
    (List.finRange n).map (permOfValidBatchSchedule hBs) = flattenBatchSchedule Bs := by
  have hlen := (flattenBatchSchedule_nodup_and_length hBs).2
  refine List.ext_getElem (by simp [hlen]) fun _ _ _ ↦ ?_
  simp [permOfValidBatchSchedule]

/-- Theorem 7B(1) Left Inequality (General List Flattening Pathwise Form). -/
theorem thm7B_1_perm_le_batch_pathwise {α : Type*} [DecidableEq α]
    (C : MonotoneSubadditiveCost α) (Bs : List (Finset α)) (X : α → Bool) :
    permListCost C (Bs.flatMap Finset.toList) X ≤ permBatchUnionCost C Bs X ∧
    permBatchUnionCost C Bs X ≤ batchScheduleCost C Bs X :=
  ⟨C.cost_mono (testedPrefixList_flatMap_subset_batchUnion_gen
      Finset.toList (fun _ _ ↦ Finset.mem_toList) X Bs),
   cost_foldr_union_le_sum C (testedBatchPrefix X Bs)⟩

/-- Theorem 7B(1) Valid-Schedule Permutation Flattening (Pathwise):
Every valid batch schedule `Bs` flattens to a genuine permutation `permOfValidBatchSchedule hBs`
whose pathwise permanent-reuse cost is `≤ permBatchUnionCost C Bs X ≤ batchScheduleCost C Bs X`. -/
theorem thm7B_1_valid_batch_to_perm_pathwise {n : ℕ}
    (C : MonotoneSubadditiveCost (Fin n)) {Bs : List (Finset (Fin n))}
    (hBs : IsValidBatchSchedule n Bs) (X : Fin n → Bool) :
    permOrderCost C (permOfValidBatchSchedule hBs) X ≤ permBatchUnionCost C Bs X ∧
    permBatchUnionCost C Bs X ≤ batchScheduleCost C Bs X := by
  refine ⟨?_, cost_foldr_union_le_sum C (testedBatchPrefix X Bs)⟩
  dsimp [permOrderCost]
  rw [map_finRange_permOfValidBatchSchedule hBs]
  exact C.cost_mono (testedPrefixList_flatMap_subset_batchUnion_gen
    orderedFinBatchList mem_orderedFinBatchList X Bs)

/-- Expected-cost `permOrderCost ≤ batchScheduleCost` for any valid batch schedule under any
nonnegative joint prior `μ`. -/
theorem thm7B_1_perm_le_batch_expected {n : ℕ}
    (C : MonotoneSubadditiveCost (Fin n)) (μ : (Fin n → Bool) → ℝ) (hμ : ∀ X, 0 ≤ μ X)
    {Bs : List (Finset (Fin n))} (hBs : IsValidBatchSchedule n Bs) :
    expectedPermCost C μ (permOfValidBatchSchedule hBs) ≤ expectedBatchCost C μ Bs := by
  apply Finset.sum_le_sum
  intro X _
  have h := thm7B_1_valid_batch_to_perm_pathwise C hBs X
  exact mul_le_mul_of_nonneg_left (h.1.trans h.2) (hμ X)

/-! ## Section 4: `OPT_perm`, `OPT_batch`, and Adaptive Sequential Policy Sufficiency -/

/-- Optimal expected permanent-reuse cost across all test permutations `π : Equiv.Perm (Fin n)`. -/
noncomputable def OPT_perm {n : ℕ}
    (C : MonotoneSubadditiveCost (Fin n)) (μ : (Fin n → Bool) → ℝ) : ℝ :=
  (Finset.univ : Finset (Equiv.Perm (Fin n))).inf' Finset.univ_nonempty (expectedPermCost C μ)

/-- Optimal expected batch-reset cost across all valid batch schedules `IsValidBatchSchedule n Bs`. -/
noncomputable def OPT_batch {n : ℕ}
    (C : MonotoneSubadditiveCost (Fin n)) (μ : (Fin n → Bool) → ℝ) : ℝ :=
  (validBatchSchedules n).inf' (validBatchSchedules_nonempty n) (expectedBatchCost C μ)

theorem OPT_perm_le {n : ℕ} (C : MonotoneSubadditiveCost (Fin n))
    (μ : (Fin n → Bool) → ℝ) (π : Equiv.Perm (Fin n)) :
    OPT_perm C μ ≤ expectedPermCost C μ π :=
  Finset.inf'_le (expectedPermCost C μ) (Finset.mem_univ π)

theorem exists_perm_eq_OPT_perm {n : ℕ} (C : MonotoneSubadditiveCost (Fin n))
    (μ : (Fin n → Bool) → ℝ) :
    ∃ π : Equiv.Perm (Fin n), expectedPermCost C μ π = OPT_perm C μ := by
  rcases Finset.exists_mem_eq_inf' Finset.univ_nonempty (expectedPermCost C μ) with ⟨π, _, hπ⟩
  exact ⟨π, hπ.symm⟩

theorem OPT_perm_nonneg {n : ℕ} (C : MonotoneSubadditiveCost (Fin n))
    (μ : (Fin n → Bool) → ℝ) (hμ : ∀ X, 0 ≤ μ X) :
    0 ≤ OPT_perm C μ := by
  rcases exists_perm_eq_OPT_perm C μ with ⟨π, hπ⟩
  rw [← hπ]
  exact Finset.sum_nonneg fun X _ ↦ mul_nonneg (hμ X) (C.cost_nonneg _)

theorem OPT_batch_le {n : ℕ} (C : MonotoneSubadditiveCost (Fin n))
    (μ : (Fin n → Bool) → ℝ) {Bs : List (Finset (Fin n))} (hBs : IsValidBatchSchedule n Bs) :
    OPT_batch C μ ≤ expectedBatchCost C μ Bs :=
  Finset.inf'_le (expectedBatchCost C μ) (mem_validBatchSchedules.mpr hBs)

theorem exists_valid_schedule_eq_OPT_batch {n : ℕ} (C : MonotoneSubadditiveCost (Fin n))
    (μ : (Fin n → Bool) → ℝ) :
    ∃ Bs : List (Finset (Fin n)),
      IsValidBatchSchedule n Bs ∧ expectedBatchCost C μ Bs = OPT_batch C μ := by
  rcases Finset.exists_mem_eq_inf' (validBatchSchedules_nonempty n) (expectedBatchCost C μ) with
    ⟨Bs, hmem, hEq⟩
  exact ⟨Bs, mem_validBatchSchedules.mp hmem, hEq.symm⟩

theorem OPT_perm_le_OPT_batch {n : ℕ} (C : MonotoneSubadditiveCost (Fin n))
    (μ : (Fin n → Bool) → ℝ) (hμ : ∀ X, 0 ≤ μ X) :
    OPT_perm C μ ≤ OPT_batch C μ := by
  rcases exists_valid_schedule_eq_OPT_batch C μ with ⟨Bs, hBs, hEq⟩
  rw [← hEq]
  exact (OPT_perm_le C μ (permOfValidBatchSchedule hBs)).trans
    (thm7B_1_perm_le_batch_expected C μ hμ hBs)

/-- General adaptive sequential decision tree over `Fin n` binary tests. -/
inductive SeqTestPolicy (n : ℕ) where
  | stop : SeqTestPolicy n
  | test (i : Fin n) (onFalse onTrue : SeqTestPolicy n) : SeqTestPolicy n

/-- Set of tests actually executed by adaptive policy `τ` on outcome vector `X`. -/
def SeqTestPolicy.testedSet {n : ℕ} (X : Fin n → Bool) : SeqTestPolicy n → Finset (Fin n)
  | .stop => ∅
  | .test i kF kT => insert i (if X i then kT.testedSet X else kF.testedSet X)

/-- Complementary OR / all-zero certificate validity for adaptive sequential policies (Vol. III §G.3):
on every world `X`, the executed tests contain a positive witness `X i = true` or cover `Finset.univ`. -/
def IsValidSeqPolicy {n : ℕ} (τ : SeqTestPolicy n) : Prop :=
  ∀ X : Fin n → Bool,
    (∃ i ∈ τ.testedSet X, X i = true) ∨ τ.testedSet X = Finset.univ

/-- Expected permanent-reuse cost of an adaptive sequential policy `τ` under prior `μ`. -/
def expectedSeqPolicyCost {n : ℕ} (C : MonotoneSubadditiveCost (Fin n))
    (μ : (Fin n → Bool) → ℝ) (τ : SeqTestPolicy n) : ℝ :=
  ∑ X : Fin n → Bool, μ X * C.cost (τ.testedSet X)

/-- Canonical adaptive sequential policy executing an ordered list `L` and stopping on first `true`. -/
def seqPolicyOfList {n : ℕ} : List (Fin n) → SeqTestPolicy n
  | [] => .stop
  | i :: tl => .test i (seqPolicyOfList tl) .stop

/-- Canonical adaptive sequential policy executing permutation `π : Equiv.Perm (Fin n)`. -/
def seqPolicyOfPerm {n : ℕ} (π : Equiv.Perm (Fin n)) : SeqTestPolicy n :=
  seqPolicyOfList ((List.finRange n).map π)

lemma seqPolicyOfList_testedSet {n : ℕ} (L : List (Fin n)) (X : Fin n → Bool) :
    (seqPolicyOfList L).testedSet X = (testedPrefixList X L).toFinset := by
  induction L with
  | nil => rfl
  | cons i tl ih =>
    simp only [seqPolicyOfList, SeqTestPolicy.testedSet, testedPrefixList]
    by_cases hXi : X i = true
    · simp [hXi]
    · have hXif : X i = false := Bool.eq_false_iff.mpr hXi
      simp [hXif, ih]

theorem seqPolicyOfPerm_valid_and_cost {n : ℕ} (C : MonotoneSubadditiveCost (Fin n))
    (π : Equiv.Perm (Fin n)) :
    IsValidSeqPolicy (seqPolicyOfPerm π) ∧
    ∀ X : Fin n → Bool, C.cost ((seqPolicyOfPerm π).testedSet X) = permOrderCost C π X := by
  have hset : ∀ X : Fin n → Bool,
      (seqPolicyOfPerm π).testedSet X = (testedPrefixList X ((List.finRange n).map π)).toFinset :=
    seqPolicyOfList_testedSet ((List.finRange n).map π)
  refine ⟨fun X ↦ ?_, fun X ↦ congrArg C.cost (hset X)⟩
  rw [hset X]
  have hcov : ∀ L : List (Fin n),
      (∃ i ∈ (testedPrefixList X L).toFinset, X i = true) ∨
        (testedPrefixList X L).toFinset = L.toFinset := fun L ↦ by
    induction L with
    | nil => exact Or.inr rfl
    | cons a tl ih =>
      simp only [testedPrefixList]
      by_cases hXa : X a = true
      · exact Or.inl ⟨a, by simp [hXa], hXa⟩
      · have hXaf : X a = false := Bool.eq_false_iff.mpr hXa
        simp only [hXaf, Bool.false_eq_true, ↓reduceIte, List.toFinset_cons]
        rcases ih with ⟨i, hi, hiX⟩ | hall
        · exact Or.inl ⟨i, Finset.mem_insert_of_mem hi, hiX⟩
        · exact Or.inr (congrArg (insert a) hall)
  rcases hcov ((List.finRange n).map π) with hpos | hall
  · exact Or.inl hpos
  · right
    rw [hall]
    ext i
    simp only [List.mem_toFinset, List.mem_map, List.mem_finRange, true_and, Finset.mem_univ,
      iff_true]
    exact ⟨π.symm i, π.apply_symm_apply i⟩

def rawFalseSpine {n : ℕ} : SeqTestPolicy n → List (Fin n)
  | .stop => []
  | .test i kF _ => i :: rawFalseSpine kF

lemma rawFalseSpine_testedSet_all_false {n : ℕ} (τ : SeqTestPolicy n) :
    (rawFalseSpine τ).toFinset = τ.testedSet (fun _ ↦ false) := by
  induction τ with
  | stop => rfl
  | test i kF _ ih _ => simp [rawFalseSpine, SeqTestPolicy.testedSet, ih]

def leftDedupFrom {α : Type*} [DecidableEq α] (seen : Finset α) : List α → List α
  | [] => []
  | a :: tl => if a ∈ seen then leftDedupFrom seen tl else a :: leftDedupFrom (insert a seen) tl

lemma leftDedupFrom_mem_and_nodup {α : Type*} [DecidableEq α]
    (L : List α) (seen : Finset α) :
    (∀ x ∈ leftDedupFrom seen L, x ∉ seen) ∧
    (leftDedupFrom seen L).Nodup ∧
    seen ∪ (leftDedupFrom seen L).toFinset = seen ∪ L.toFinset := by
  induction L generalizing seen with
  | nil => simp [leftDedupFrom]
  | cons a tl ih =>
    simp only [leftDedupFrom]
    by_cases ha : a ∈ seen
    · simp only [ha, ↓reduceIte, List.toFinset_cons]
      rcases ih seen with ⟨hnot, hnd, hunion⟩
      refine ⟨hnot, hnd, ?_⟩
      rw [hunion]
      ext x
      have hxa : x = a → x ∈ seen := by rintro rfl; exact ha
      simp only [Finset.mem_union, Finset.mem_insert]
      tauto
    · simp only [ha, ↓reduceIte, List.toFinset_cons]
      rcases ih (insert a seen) with ⟨hnot, hnd, hunion⟩
      refine ⟨?_, ?_, ?_⟩
      · intro x hx
        rcases List.mem_cons.mp hx with rfl | hxtl
        · exact ha
        · exact fun hxs ↦ hnot x hxtl (Finset.mem_insert_of_mem hxs)
      · refine List.nodup_cons.mpr ⟨fun hatl ↦ hnot a hatl (Finset.mem_insert_self a seen), hnd⟩
      · ext x
        have hmem := Finset.ext_iff.mp hunion x
        simp only [Finset.mem_union, Finset.mem_insert] at hmem ⊢
        tauto

private lemma leftDedupFrom_testedPrefix_eq {α : Type*} [DecidableEq α]
    (X : α → Bool) (L : List α) (seen : Finset α) (hseen : ∀ s ∈ seen, X s = false) :
    seen ∪ (testedPrefixList X (leftDedupFrom seen L)).toFinset =
      seen ∪ (testedPrefixList X L).toFinset := by
  induction L generalizing seen with
  | nil => simp [leftDedupFrom, testedPrefixList]
  | cons a tl ih =>
    simp only [leftDedupFrom]
    by_cases ha : a ∈ seen
    · have hXa : X a = false := hseen a ha
      simp only [ha, ↓reduceIte, testedPrefixList, hXa, Bool.false_eq_true, List.toFinset_cons]
      rw [ih seen hseen]
      ext x
      have hxa : x = a → x ∈ seen := by rintro rfl; exact ha
      simp only [Finset.mem_union, Finset.mem_insert]
      tauto
    · simp only [ha, ↓reduceIte, testedPrefixList]
      by_cases hXa : X a = true
      · simp [hXa]
      · have hXaf : X a = false := Bool.eq_false_iff.mpr hXa
        simp only [hXaf, Bool.false_eq_true, ↓reduceIte, List.toFinset_cons]
        have hseen' : ∀ s ∈ insert a seen, X s = false := fun s hs ↦ by
          rcases Finset.mem_insert.mp hs with rfl | hss
          · exact hXaf
          · exact hseen s hss
        have hrec := ih (insert a seen) hseen'
        ext x
        have hmem := Finset.ext_iff.mp hrec x
        simp only [Finset.mem_union, Finset.mem_insert] at hmem ⊢
        tauto

/-- All-zero trajectory permutation extraction (Vol. III §G.3): along the all-false branch,
every valid adaptive sequential policy `τ` reveals a complete duplicate-free permutation of `Fin n`. -/
noncomputable def extractPermFromSeqPolicy {n : ℕ} {τ : SeqTestPolicy n}
    (hτ : IsValidSeqPolicy τ) : Equiv.Perm (Fin n) :=
  let L₀ := leftDedupFrom ∅ (rawFalseSpine τ)
  have hprops := leftDedupFrom_mem_and_nodup (rawFalseSpine τ) ∅
  have hspine_all0 := rawFalseSpine_testedSet_all_false τ
  have hcov : L₀.toFinset = Finset.univ := by
    have hu := hprops.2.2
    simp only [Finset.empty_union, hspine_all0] at hu
    rw [hu]
    rcases hτ (fun _ ↦ false) with ⟨_, _, hfalse⟩ | hall
    · cases hfalse
    · exact hall
  have hlen : L₀.length = n := by
    have hc := List.toFinset_card_of_nodup hprops.2.1
    rw [hcov, Finset.card_univ, Fintype.card_fin] at hc
    exact hc.symm
  let f (j : Fin n) : Fin n := L₀[j.val]'(by rw [hlen]; exact j.isLt)
  have hf_inj : Function.Injective f := fun j₁ j₂ heq ↦
    Fin.ext ((List.Nodup.getElem_inj_iff hprops.2.1).mp heq)
  Equiv.ofBijective f (Finite.injective_iff_bijective.mp hf_inj)

/-- Deterministic Permutation Sufficiency (Vol. III §G.3 Model Check):
1. Extracting the all-zero spine of ANY valid adaptive sequential policy `τ` produces a permutation
   `π_τ : Equiv.Perm (Fin n)` with **pathwise** `permOrderCost C π_τ X ≤ C.cost (τ.testedSet X)`
   for every outcome vector `X : Fin n → Bool`;
2. Consequently, `OPT_perm C μ` equals the exact minimum expected permanent-reuse cost across ALL
   valid adaptive sequential complementary-certificate policies under ANY nonnegative joint prior `μ`. -/
theorem thm7B_1_adaptive_seq_policy_sufficiency {n : ℕ}
    (C : MonotoneSubadditiveCost (Fin n)) :
    (∀ (τ : SeqTestPolicy n) (hτ : IsValidSeqPolicy τ) (X : Fin n → Bool),
      permOrderCost C (extractPermFromSeqPolicy hτ) X ≤ C.cost (τ.testedSet X)) ∧
    (∀ (μ : (Fin n → Bool) → ℝ), (∀ X, 0 ≤ μ X) →
      (∀ τ : SeqTestPolicy n, IsValidSeqPolicy τ → OPT_perm C μ ≤ expectedSeqPolicyCost C μ τ) ∧
      (∃ τ : SeqTestPolicy n, IsValidSeqPolicy τ ∧ expectedSeqPolicyCost C μ τ = OPT_perm C μ)) := by
  have hpath : ∀ (τ : SeqTestPolicy n) (hτ : IsValidSeqPolicy τ) (X : Fin n → Bool),
      permOrderCost C (extractPermFromSeqPolicy hτ) X ≤ C.cost (τ.testedSet X) := by
    intro τ hτ X
    let L₀ := leftDedupFrom ∅ (rawFalseSpine τ)
    have hmap : (List.finRange n).map (extractPermFromSeqPolicy hτ) = L₀ := by
      have hprops := leftDedupFrom_mem_and_nodup (rawFalseSpine τ) ∅
      have hspine_all0 := rawFalseSpine_testedSet_all_false τ
      have hcov : L₀.toFinset = Finset.univ := by
        have hu := hprops.2.2
        simp only [Finset.empty_union, hspine_all0] at hu
        rw [hu]
        rcases hτ (fun _ ↦ false) with ⟨_, _, hfalse⟩ | hall
        · cases hfalse
        · exact hall
      have hlen : L₀.length = n := by
        have hc := List.toFinset_card_of_nodup hprops.2.1
        rw [hcov, Finset.card_univ, Fintype.card_fin] at hc
        exact hc.symm
      refine List.ext_getElem (by simp [hlen]) fun k _ _ ↦ ?_
      simp [extractPermFromSeqPolicy, L₀]
    dsimp [permOrderCost, permListCost]
    rw [hmap]
    have hdedup := leftDedupFrom_testedPrefix_eq X (rawFalseSpine τ) ∅ (by simp)
    simp only [Finset.empty_union] at hdedup
    rw [hdedup]
    have hsub_spine : ∀ σ : SeqTestPolicy n,
        (testedPrefixList X (rawFalseSpine σ)).toFinset ⊆ σ.testedSet X := fun σ ↦ by
      induction σ with
      | stop => simp [rawFalseSpine, testedPrefixList, SeqTestPolicy.testedSet]
      | test i kF _ ih =>
        simp only [rawFalseSpine, testedPrefixList, SeqTestPolicy.testedSet]
        by_cases hXi : X i = true
        · simp [hXi]
        · have hXif' : X i = false := Bool.eq_false_iff.mpr hXi
          simp only [hXif', Bool.false_eq_true, ↓reduceIte, List.toFinset_cons]
          exact Finset.insert_subset_insert i ih
    exact C.cost_mono (hsub_spine τ)
  refine ⟨hpath, fun μ hμ ↦ ⟨fun τ hτ ↦ ?_, ?_⟩⟩
  · refine (OPT_perm_le C μ (extractPermFromSeqPolicy hτ)).trans ?_
    exact Finset.sum_le_sum fun X _ ↦ mul_le_mul_of_nonneg_left (hpath τ hτ X) (hμ X)
  · rcases exists_perm_eq_OPT_perm C μ with ⟨π, hπ⟩
    rcases seqPolicyOfPerm_valid_and_cost C π with ⟨hval, hcost⟩
    refine ⟨seqPolicyOfPerm π, hval, ?_⟩
    rw [← hπ]
    dsimp [expectedSeqPolicyCost, expectedPermCost]
    exact Finset.sum_congr rfl fun X _ ↦ by rw [hcost X]

/-! ## Section 5: Pathwise Randomized Log-Uniform Geometric `e`-Bridge (Eq. 6.5) -/

/-- Prefix subset `P_k = {0, ..., k}` of `Fin (m + 1)`. -/
def finPrefix {m : ℕ} (k : Fin (m + 1)) : Finset (Fin (m + 1)) :=
  Finset.univ.filter (fun i ↦ i ≤ k)

/-- Stopping index `i* ∈ Fin (m + 1)` on outcome vector `X`: minimum `i` with `X i = true`, or `last`. -/
def stopFinIndex {m : ℕ} (X : Fin (m + 1) → Bool) : Fin (m + 1) :=
  let S := Finset.univ.filter (fun i : Fin (m + 1) ↦ X i = true)
  if h : S.Nonempty then S.min' h else Fin.last m

lemma stopFinIndex_spec {m : ℕ} {X : Fin (m + 1) → Bool}
    (hex : ∃ i : Fin (m + 1), X i = true) :
    X (stopFinIndex X) = true := by
  rcases hex with ⟨i₀, hi₀⟩
  have hne : (Finset.univ.filter (fun i : Fin (m + 1) ↦ X i = true)).Nonempty :=
    ⟨i₀, Finset.mem_filter.mpr ⟨Finset.mem_univ _, hi₀⟩⟩
  have heq : stopFinIndex X = (Finset.univ.filter (fun i : Fin (m + 1) ↦ X i = true)).min' hne := by
    simp [stopFinIndex, hne]
  rw [heq]
  exact (Finset.mem_filter.mp (Finset.min'_mem _ hne)).2

lemma stopFinIndex_le {m : ℕ} {X : Fin (m + 1) → Bool} {j : Fin (m + 1)} (hj : X j = true) :
    stopFinIndex X ≤ j := by
  have hj_mem : j ∈ Finset.univ.filter (fun i : Fin (m + 1) ↦ X i = true) :=
    Finset.mem_filter.mpr ⟨Finset.mem_univ _, hj⟩
  have hne : (Finset.univ.filter (fun i : Fin (m + 1) ↦ X i = true)).Nonempty := ⟨j, hj_mem⟩
  have heq : stopFinIndex X = (Finset.univ.filter (fun i : Fin (m + 1) ↦ X i = true)).min' hne := by
    simp [stopFinIndex, hne]
  rw [heq]
  exact Finset.min'_le _ j hj_mem

lemma stopFinIndex_of_all_false {m : ℕ} {X : Fin (m + 1) → Bool}
    (hno : ¬ ∃ i : Fin (m + 1), X i = true) :
    stopFinIndex X = Fin.last m := by
  have hnot_ne : ¬ (Finset.univ.filter (fun i : Fin (m + 1) ↦ X i = true)).Nonempty := by
    rintro ⟨i, hi⟩
    exact hno ⟨i, (Finset.mem_filter.mp hi).2⟩
  simp [stopFinIndex, hnot_ne]

lemma testedPrefixList_finRange_eq_finPrefix {m : ℕ} (Y : Fin (m + 1) → Bool) :
    (testedPrefixList Y (List.finRange (m + 1))).toFinset = finPrefix (stopFinIndex Y) := by
  have hmem_iff : ∀ (L : List (Fin (m + 1))), L.Pairwise (· < ·) →
      ∀ a : Fin (m + 1), a ∈ testedPrefixList Y L ↔ a ∈ L ∧ ∀ b ∈ L, b < a → Y b = false := by
    intro L
    induction L with
    | nil => simp [testedPrefixList]
    | cons x tl ih =>
      intro hpw a
      rcases List.pairwise_cons.mp hpw with ⟨hx_lt, hpw_tl⟩
      simp only [testedPrefixList]
      by_cases hYx : Y x = true
      · simp only [hYx, ↓reduceIte, List.mem_cons, List.not_mem_nil, or_false]
        refine ⟨fun hax ↦ ?_, fun ⟨hmem, hprev⟩ ↦ ?_⟩
        · subst hax
          refine ⟨Or.inl rfl, fun b hb hbx ↦ ?_⟩
          rcases hb with rfl | hbtl
          · exact False.elim (lt_irrefl _ hbx)
          · exact False.elim (lt_asymm (hx_lt b hbtl) hbx)
        · rcases hmem with hax | hatl
          · exact hax
          · have hfalse := hprev x (Or.inl rfl) (hx_lt a hatl)
            rw [hYx] at hfalse; cases hfalse
      · have hYxf : Y x = false := Bool.eq_false_iff.mpr hYx
        simp only [hYxf, Bool.false_eq_true, ↓reduceIte, List.mem_cons]
        rw [ih hpw_tl a]
        constructor
        · rintro (rfl | ⟨hatl, hprev⟩)
          · refine ⟨Or.inl rfl, fun b hb hbx ↦ ?_⟩
            rcases hb with rfl | hbtl
            · exact False.elim (lt_irrefl _ hbx)
            · exact False.elim (lt_asymm (hx_lt b hbtl) hbx)
          · refine ⟨Or.inr hatl, fun b hb hba ↦ ?_⟩
            rcases hb with rfl | hbtl
            · exact hYxf
            · exact hprev b hbtl hba
        · rintro ⟨rfl | hatl, hprev⟩
          · exact Or.inl rfl
          · exact Or.inr ⟨hatl, fun b hbtl hba ↦ hprev b (Or.inr hbtl) hba⟩
  have hpw_fin : (List.finRange (m + 1)).Pairwise (· < ·) := by
    rw [List.pairwise_iff_getElem]
    intro i j _ _ hij
    simpa using hij
  ext j
  simp only [List.mem_toFinset, hmem_iff _ hpw_fin j, List.mem_finRange, true_and,
    finPrefix, Finset.mem_filter, Finset.mem_univ, true_implies]
  constructor
  · intro hprev
    by_contra hnot_le
    have hlt : stopFinIndex Y < j := lt_of_not_ge hnot_le
    by_cases hex : ∃ i : Fin (m + 1), Y i = true
    · have htrue := stopFinIndex_spec hex
      have hfalse := hprev (stopFinIndex Y) hlt
      rw [htrue] at hfalse; cases hfalse
    · rw [stopFinIndex_of_all_false hex] at hlt
      exact not_le_of_gt hlt (Fin.le_last j)
  · intro hj_le b hbj
    rw [Bool.eq_false_iff]
    intro hb_true
    exact not_le_of_gt (lt_of_lt_of_le hbj hj_le) (stopFinIndex_le hb_true)

lemma permListCost_finRange_eq_finPrefix {m : ℕ}
    (C : MonotoneSubadditiveCost (Fin (m + 1))) (Y : Fin (m + 1) → Bool) :
    permListCost C (List.finRange (m + 1)) Y = C.cost (finPrefix (stopFinIndex Y)) := by
  dsimp [permListCost]
  rw [testedPrefixList_finRange_eq_finPrefix]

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
  · exact List.Nodup.map (fun _ _ h ↦ by omega) List.nodup_range

lemma intRangeList_pairwise (lo hi : ℤ) : (intRangeList lo hi).Pairwise (· ≤ ·) := by
  dsimp [intRangeList]
  split_ifs
  · exact List.Pairwise.nil
  · rw [List.pairwise_map]
    exact List.Pairwise.imp (fun {_ _} hab ↦ by omega) List.pairwise_lt_range

lemma mem_intRangeList {lo hi k : ℤ} : k ∈ intRangeList lo hi ↔ lo ≤ k ∧ k ≤ hi := by
  dsimp [intRangeList]
  split_ifs with hlt
  · simp only [List.not_mem_nil, false_iff]; omega
  · simp only [List.mem_map, List.mem_range]
    exact ⟨fun ⟨d, hd, hEq⟩ ↦ by omega, fun ⟨h1, h2⟩ ↦ ⟨(k - lo).toNat, by omega, by omega⟩⟩

/-- Profile-driven filtered geometric batch builder on `Fin (m + 1)`: filters out empty intermediate
integer levels so every emitted batch is strictly nonempty (`IsValidBatchSchedule`). -/
noncomputable def geomBatchesFromProfile {m : ℕ}
    (C : MonotoneSubadditiveCost (Fin (m + 1))) (prof : Fin (m + 1) → ℤ) :
    List (Finset (Fin (m + 1))) :=
  open Classical in
  let x : Fin (m + 1) → ℝ := fun i ↦ C.cost (finPrefix i)
  let zeroBatch : Finset (Fin (m + 1)) := Finset.univ.filter (fun i ↦ x i ≤ 0)
  let posIdx : Finset (Fin (m + 1)) := Finset.univ.filter (fun i ↦ 0 < x i)
  let levels : Finset ℤ := posIdx.image prof
  let sortedLevels : List ℤ :=
    if hne : levels.Nonempty then intRangeList (levels.min' hne) (levels.max' hne) else []
  let activeLevels : List ℤ := sortedLevels.filter (fun k ↦ decide (k ∈ levels))
  let posBatches := activeLevels.map (fun k ↦ posIdx.filter (fun i ↦ prof i = k))
  if zeroBatch.Nonempty then zeroBatch :: posBatches else posBatches

/-- Filtered log-uniform geometric batch schedule on `Fin (m + 1)` in canonical order. -/
noncomputable def geomBatchesFin {m : ℕ}
    (C : MonotoneSubadditiveCost (Fin (m + 1))) (r u : ℝ) : List (Finset (Fin (m + 1))) :=
  geomBatchesFromProfile C (fun i ↦ geomLevel (C.cost (finPrefix i)) r u)

/-- Filtered log-uniform geometric batch schedule on `Fin n` transported along any permutation
`π : Equiv.Perm (Fin n)`. -/
noncomputable def geomSchedule {n : ℕ}
    (C : MonotoneSubadditiveCost (Fin n)) (π : Equiv.Perm (Fin n)) (r u : ℝ) :
    List (Finset (Fin n)) :=
  match n with
  | 0 => []
  | _ + 1 => mapBatchSchedule π (geomBatchesFin (C.pullback π) r u)

lemma geomBatchesFromProfile_valid {m : ℕ}
    (C : MonotoneSubadditiveCost (Fin (m + 1))) (prof : Fin (m + 1) → ℤ) :
    IsValidBatchSchedule (m + 1) (geomBatchesFromProfile C prof) := by
  classical
  let x : Fin (m + 1) → ℝ := fun i ↦ C.cost (finPrefix i)
  let zeroBatch : Finset (Fin (m + 1)) := Finset.univ.filter (fun i ↦ x i ≤ 0)
  let posIdx : Finset (Fin (m + 1)) := Finset.univ.filter (fun i ↦ 0 < x i)
  let levels : Finset ℤ := posIdx.image prof
  let sortedLevels : List ℤ :=
    if hne : levels.Nonempty then intRangeList (levels.min' hne) (levels.max' hne) else []
  let activeLevels : List ℤ := sortedLevels.filter (fun k ↦ decide (k ∈ levels))
  let batchOf (k : ℤ) : Finset (Fin (m + 1)) := posIdx.filter (fun i ↦ prof i = k)
  have hact_nd : activeLevels.Nodup := by
    dsimp [activeLevels, sortedLevels]
    split_ifs
    · exact (intRangeList_nodup _ _).filter _
    · exact List.nodup_nil
  have hpos_ne : ∀ B ∈ activeLevels.map batchOf, B.Nonempty := by
    intro B hB
    rcases List.mem_map.mp hB with ⟨k, hk, rfl⟩
    have hk_lvl : k ∈ levels := of_decide_eq_true (List.mem_filter.mp hk).2
    rcases Finset.mem_image.mp hk_lvl with ⟨i, hi, hik⟩
    exact ⟨i, Finset.mem_filter.mpr ⟨hi, hik⟩⟩
  have hpos_pw : (activeLevels.map batchOf).Pairwise Disjoint := by
    suffices hpw_gen : ∀ L : List ℤ, L.Nodup → (L.map batchOf).Pairwise Disjoint from
      hpw_gen activeLevels hact_nd
    intro L
    induction L with
    | nil => intro _; exact List.Pairwise.nil
    | cons k tl ih =>
      intro hndL
      rcases List.nodup_cons.mp hndL with ⟨hk_not, hnd_tl⟩
      rw [List.map_cons]
      refine List.pairwise_cons.mpr ⟨fun B hB ↦ ?_, ih hnd_tl⟩
      rcases List.mem_map.mp hB with ⟨k', hk', rfl⟩
      refine Finset.disjoint_left.mpr fun i hi1 hi2 ↦ ?_
      have h1 : prof i = k := (Finset.mem_filter.mp hi1).2
      have h2 : prof i = k' := (Finset.mem_filter.mp hi2).2
      exact hk_not (h1 ▸ h2 ▸ hk')
  have hzero_disj : ∀ B ∈ activeLevels.map batchOf, Disjoint zeroBatch B := by
    intro B hB
    rcases List.mem_map.mp hB with ⟨k, _, rfl⟩
    refine Finset.disjoint_left.mpr fun i hiz hip ↦ ?_
    have hle : x i ≤ 0 := (Finset.mem_filter.mp hiz).2
    have hgt : 0 < x i := (Finset.mem_filter.mp (Finset.mem_filter.mp hip).1).2
    linarith
  have hpos_cov : (activeLevels.map batchOf).foldr (· ∪ ·) ∅ = posIdx := by
    ext i
    rw [mem_foldr_union_iff]
    simp only [List.mem_map]
    constructor
    · rintro ⟨_, ⟨k, _, rfl⟩, hiB⟩
      exact (Finset.mem_filter.mp hiB).1
    · intro hi_pos
      have hk_lvl : prof i ∈ levels := Finset.mem_image_of_mem prof hi_pos
      have hne_lvl : levels.Nonempty := ⟨prof i, hk_lvl⟩
      have hk_sort : prof i ∈ sortedLevels := by
        dsimp [sortedLevels]; simp only [hne_lvl, ↓reduceDIte]
        exact mem_intRangeList.mpr ⟨Finset.min'_le _ _ hk_lvl, Finset.le_max' _ _ hk_lvl⟩
      have hk_act : prof i ∈ activeLevels :=
        List.mem_filter.mpr ⟨hk_sort, decide_eq_true hk_lvl⟩
      exact ⟨batchOf (prof i), ⟨prof i, hk_act, rfl⟩, Finset.mem_filter.mpr ⟨hi_pos, rfl⟩⟩
  by_cases hzne : zeroBatch.Nonempty
  · have hgb : geomBatchesFromProfile C prof = zeroBatch :: activeLevels.map batchOf := by
      simp [geomBatchesFromProfile, zeroBatch, posIdx, levels, sortedLevels, activeLevels,
        batchOf, x, hzne]
    rw [hgb]
    refine ⟨?_, List.pairwise_cons.mpr ⟨hzero_disj, hpos_pw⟩, ?_⟩
    · intro B hB
      rcases List.mem_cons.mp hB with rfl | hB_tl
      · exact hzne
      · exact hpos_ne B hB_tl
    · rw [foldl_union_empty_eq_foldr, List.foldr_cons, hpos_cov]
      ext i
      simp only [Finset.mem_union, zeroBatch, posIdx, Finset.mem_filter, Finset.mem_univ,
        true_and, iff_true]
      exact le_or_gt (x i) 0
  · have hgb : geomBatchesFromProfile C prof = activeLevels.map batchOf := by
      simp [geomBatchesFromProfile, zeroBatch, posIdx, levels, sortedLevels, activeLevels,
        batchOf, x, hzne]
    rw [hgb]
    have hzero_emp : zeroBatch = ∅ := Finset.not_nonempty_iff_eq_empty.mp hzne
    refine ⟨hpos_ne, hpos_pw, ?_⟩
    rw [foldl_union_empty_eq_foldr, hpos_cov]
    ext i
    simp only [posIdx, Finset.mem_filter, Finset.mem_univ, true_and, iff_true]
    by_contra hnot_pos
    have hiz : i ∈ zeroBatch := Finset.mem_filter.mpr ⟨Finset.mem_univ _, not_lt.mp hnot_pos⟩
    rw [hzero_emp] at hiz; simp at hiz

theorem geomSchedule_valid {n : ℕ}
    (C : MonotoneSubadditiveCost (Fin n)) (π : Equiv.Perm (Fin n)) (r u : ℝ) :
    IsValidBatchSchedule n (geomSchedule C π r u) := by
  cases n with
  | zero => exact isValidBatchSchedule_zero_nil
  | succ m => exact (geomBatchesFromProfile_valid (C.pullback π) _).map_perm π

lemma finPrefix_mono {m : ℕ} {i j : Fin (m + 1)} (hij : i ≤ j) :
    finPrefix i ⊆ finPrefix j := fun _ ha ↦
  Finset.mem_filter.mpr ⟨Finset.mem_univ _, le_trans (Finset.mem_filter.mp ha).2 hij⟩

lemma geomLevel_mono {x₁ x₂ r : ℝ} (hx₁ : 0 < x₁) (h12 : x₁ ≤ x₂) (hr : 1 < r) (u : ℝ) :
    geomLevel x₁ r u ≤ geomLevel x₂ r u := by
  have hlogr : 0 < Real.log r := Real.log_pos hr
  have hdiv := div_le_div_of_nonneg_right (Real.log_le_log hx₁ h12) (le_of_lt hlogr)
  exact Int.ceil_mono (by linarith)

lemma cost_zeroBatch_eq_zero {m : ℕ} (C : MonotoneSubadditiveCost (Fin (m + 1))) :
    C.cost (Finset.univ.filter (fun i : Fin (m + 1) ↦ C.cost (finPrefix i) ≤ 0)) = 0 := by
  set Z := Finset.univ.filter (fun i : Fin (m + 1) ↦ C.cost (finPrefix i) ≤ 0)
  by_cases hne : Z.Nonempty
  · let mx := Z.max' hne
    have hm_cost : C.cost (finPrefix mx) ≤ 0 := (Finset.mem_filter.mp (Finset.max'_mem Z hne)).2
    have hsub : Z ⊆ finPrefix mx := fun i hi ↦
      Finset.mem_filter.mpr ⟨Finset.mem_univ _, Finset.le_max' Z i hi⟩
    linarith [C.cost_mono hsub, C.cost_nonneg Z]
  · rw [Finset.not_nonempty_iff_eq_empty.mp hne, C.cost_empty]

lemma cost_levelBatch_le {m : ℕ} (C : MonotoneSubadditiveCost (Fin (m + 1)))
    {r : ℝ} (hr : 1 < r) (u : ℝ) (k : ℤ) :
    let posIdx := Finset.univ.filter (fun i : Fin (m + 1) ↦ 0 < C.cost (finPrefix i))
    C.cost (posIdx.filter (fun i ↦ geomLevel (C.cost (finPrefix i)) r u = k)) ≤
      r ^ ((k : ℝ) + u) := by
  intro posIdx
  have hr_pos : 0 < r := by linarith
  set B := posIdx.filter (fun i ↦ geomLevel (C.cost (finPrefix i)) r u = k)
  by_cases hne : B.Nonempty
  · let mx := B.max' hne
    have hm_mem : mx ∈ B := Finset.max'_mem B hne
    have hm_pos : 0 < C.cost (finPrefix mx) := (Finset.mem_filter.mp (Finset.mem_filter.mp hm_mem).1).2
    have hm_lvl : geomLevel (C.cost (finPrefix mx)) r u = k := (Finset.mem_filter.mp hm_mem).2
    have hsub : B ⊆ finPrefix mx := fun i hi ↦
      Finset.mem_filter.mpr ⟨Finset.mem_univ _, Finset.le_max' B i hi⟩
    have hlogr_ne : Real.log r ≠ 0 := ne_of_gt (Real.log_pos hr)
    have hceil : Real.log (C.cost (finPrefix mx)) / Real.log r - u ≤ (k : ℝ) := by
      rw [← hm_lvl]; exact Int.le_ceil _
    calc C.cost B
        ≤ C.cost (finPrefix mx) := C.cost_mono hsub
      _ = r ^ (Real.log (C.cost (finPrefix mx)) / Real.log r) := by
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
    obtain ⟨d, hd⟩ : ∃ d : ℕ, K - kmin = (d : ℤ) := Int.eq_ofNat_of_zero_le (by omega)
    have hsub : S ⊆ (Finset.range (d + 1)).image (fun j : ℕ ↦ K - (j : ℤ)) := by
      intro k hk
      have hk1 : kmin ≤ k := Finset.min'_le S k hk
      have hk2 : k ≤ K := hS k hk
      obtain ⟨j, hj⟩ : ∃ j : ℕ, K - k = (j : ℤ) := Int.eq_ofNat_of_zero_le (by omega)
      exact Finset.mem_image.mpr ⟨j, Finset.mem_range.mpr (by omega), by omega⟩
    have hinj : ∀ a ∈ Finset.range (d + 1), ∀ b ∈ Finset.range (d + 1),
        K - (a : ℤ) = K - (b : ℤ) → a = b := fun _ _ _ _ h ↦ by omega
    calc (∑ k ∈ S, r ^ ((k : ℝ) + u))
        ≤ ∑ k ∈ (Finset.range (d + 1)).image (fun j : ℕ ↦ K - (j : ℤ)), r ^ ((k : ℝ) + u) :=
          Finset.sum_le_sum_of_subset_of_nonneg hsub (fun _ _ _ ↦ Real.rpow_nonneg (le_of_lt hr_pos) _)
      _ = ∑ j ∈ Finset.range (d + 1), r ^ (((K - (j : ℤ) : ℤ) : ℝ) + u) := Finset.sum_image hinj
      _ = r ^ ((K : ℝ) + u) * ∑ j ∈ Finset.range (d + 1), (r⁻¹) ^ j := by
          rw [Finset.mul_sum]
          refine Finset.sum_congr rfl (fun j _ ↦ ?_)
          have hexp : ((K - (j : ℤ) : ℤ) : ℝ) + u = ((K : ℝ) + u) + (-(j : ℝ)) := by push_cast; ring
          rw [hexp, Real.rpow_add hr_pos, Real.rpow_neg (le_of_lt hr_pos), Real.rpow_natCast, inv_pow]
      _ ≤ r ^ ((K : ℝ) + u) * (r / (r - 1)) := by
          apply mul_le_mul_of_nonneg_left _ (Real.rpow_nonneg (le_of_lt hr_pos) _)
          have hinv_lt : r⁻¹ < 1 := inv_lt_one_of_one_lt₀ hr
          rw [geom_sum_eq (ne_of_lt hinv_lt)]
          have hpow_pos : 0 < (r⁻¹) ^ (d + 1) := pow_pos (inv_pos.mpr hr_pos) _
          have h1 : ((r⁻¹) ^ (d + 1) - 1) / (r⁻¹ - 1) = (1 - (r⁻¹) ^ (d + 1)) / (1 - r⁻¹) := by
            rw [← neg_sub (1 : ℝ) ((r⁻¹) ^ (d + 1)), ← neg_sub (1 : ℝ) r⁻¹, neg_div_neg_eq]
          have hle1 : (1 - (r⁻¹) ^ (d + 1)) / (1 - r⁻¹) ≤ 1 / (1 - r⁻¹) :=
            div_le_div_of_nonneg_right (by linarith) (by linarith)
          have heq : 1 / (1 - r⁻¹) = r / (r - 1) := by field_simp [ne_of_gt hr_pos, ne_of_gt hr1_pos]
          linarith
      _ = (r / (r - 1)) * r ^ ((K : ℝ) + u) := mul_comm _ _
  · rw [Finset.not_nonempty_iff_eq_empty.mp hne, Finset.sum_empty]
    exact mul_nonneg (div_nonneg (le_of_lt hr_pos) (le_of_lt hr1_pos))
      (Real.rpow_nonneg (le_of_lt hr_pos) _)

/-- Pathwise deterministic shift bound for `geomBatchesFin C r u`. -/
theorem geomBatchesFin_cost_le_threshold {m : ℕ}
    (C : MonotoneSubadditiveCost (Fin (m + 1))) {r : ℝ} (hr : 1 < r) (u : ℝ)
    (X : Fin (m + 1) → Bool) :
    batchScheduleCost C (geomBatchesFin C r u) X ≤
      (r / (r - 1)) * geomStopThreshold (C.cost (finPrefix (stopFinIndex X))) r u := by
  classical
  let x : Fin (m + 1) → ℝ := fun i ↦ C.cost (finPrefix i)
  let zeroBatch : Finset (Fin (m + 1)) := Finset.univ.filter (fun i ↦ x i ≤ 0)
  let posIdx : Finset (Fin (m + 1)) := Finset.univ.filter (fun i ↦ 0 < x i)
  let levels : Finset ℤ := posIdx.image (fun i ↦ geomLevel (x i) r u)
  let sortedLevels : List ℤ :=
    if hne : levels.Nonempty then intRangeList (levels.min' hne) (levels.max' hne) else []
  let activeLevels : List ℤ := sortedLevels.filter (fun k ↦ decide (k ∈ levels))
  let batchOf (k : ℤ) : Finset (Fin (m + 1)) := posIdx.filter (fun i ↦ geomLevel (x i) r u = k)
  let iStar := stopFinIndex X
  have hzero_cost : C.cost zeroBatch = 0 := cost_zeroBatch_eq_zero C
  have hact_nd : activeLevels.Nodup := by
    dsimp [activeLevels, sortedLevels]; split_ifs
    · exact (intRangeList_nodup _ _).filter _
    · exact List.nodup_nil
  have hact_pw : activeLevels.Pairwise (· ≤ ·) := by
    dsimp [activeLevels, sortedLevels]; split_ifs
    · exact (intRangeList_pairwise _ _).filter _
    · exact List.Pairwise.nil
  change batchScheduleCost C (geomBatchesFin C r u) X ≤
    (r / (r - 1)) * geomStopThreshold (x iStar) r u
  by_cases hx0 : x iStar ≤ 0
  · simp only [geomStopThreshold, hx0, ↓reduceIte, mul_zero]
    have hiStar_zero : iStar ∈ zeroBatch := Finset.mem_filter.mpr ⟨Finset.mem_univ _, hx0⟩
    have hzero_ne : zeroBatch.Nonempty := ⟨iStar, hiStar_zero⟩
    have hgb : geomBatchesFin C r u = zeroBatch :: activeLevels.map batchOf := by
      simp [geomBatchesFin, geomBatchesFromProfile, zeroBatch, posIdx, levels, sortedLevels,
        activeLevels, batchOf, x, hzero_ne]
    rw [hgb]
    by_cases hex : ∃ i : Fin (m + 1), X i = true
    · have hiStar_true : X iStar = true := stopFinIndex_spec hex
      have hex_z : ∃ i ∈ zeroBatch, X i = true := ⟨iStar, hiStar_zero, hiStar_true⟩
      simp [batchScheduleCost, testedBatchPrefix, hex_z, hzero_cost]
    · have hiStar_last : iStar = Fin.last m := stopFinIndex_of_all_false hex
      have hnot_levels : ¬ levels.Nonempty := by
        rintro ⟨k, hk⟩
        rcases Finset.mem_image.mp hk with ⟨i, hi, _⟩
        have hle_last : i ≤ iStar := by rw [hiStar_last]; exact Fin.le_last i
        have hile : x i ≤ x iStar := C.cost_mono (finPrefix_mono hle_last)
        linarith [(Finset.mem_filter.mp hi).2]
      have hact_empty : activeLevels = [] := by
        dsimp [activeLevels, sortedLevels]; simp [hnot_levels]
      have hnot_z : ¬ ∃ i ∈ zeroBatch, X i = true := fun ⟨i, _, hi⟩ ↦ hex ⟨i, hi⟩
      simp [batchScheduleCost, testedBatchPrefix, hnot_z, hact_empty, hzero_cost]
  · have hxStar_pos : 0 < C.cost (finPrefix iStar) := not_le.mp hx0
    simp only [geomStopThreshold, hx0, ↓reduceIte]
    set K := geomLevel (x iStar) r u
    have hiStar_pos : iStar ∈ posIdx := Finset.mem_filter.mpr ⟨Finset.mem_univ _, hxStar_pos⟩
    have hK_in_levels : K ∈ levels := Finset.mem_image.mpr ⟨iStar, hiStar_pos, rfl⟩
    have hlevels_ne : levels.Nonempty := ⟨K, hK_in_levels⟩
    have hK_in_act : K ∈ activeLevels := by
      refine List.mem_filter.mpr ⟨?_, decide_eq_true hK_in_levels⟩
      dsimp [sortedLevels]; simp only [hlevels_ne, ↓reduceDIte]
      exact mem_intRangeList.mpr ⟨Finset.min'_le _ _ hK_in_levels, Finset.le_max' _ _ hK_in_levels⟩
    have h_stop_or_all : (K ∈ activeLevels ∧ decide (∃ i ∈ batchOf K, X i = true) = true) ∨
        (∀ k ∈ activeLevels, k ≤ K) := by
      by_cases hex : ∃ i : Fin (m + 1), X i = true
      · left
        refine ⟨hK_in_act, decide_eq_true ⟨iStar, ?_, stopFinIndex_spec hex⟩⟩
        exact Finset.mem_filter.mpr ⟨hiStar_pos, rfl⟩
      · right
        have hiStar_last : iStar = Fin.last m := stopFinIndex_of_all_false hex
        have hmax_le : levels.max' hlevels_ne ≤ K := by
          apply Finset.max'_le
          intro k hk
          rcases Finset.mem_image.mp hk with ⟨i, hi_pos, rfl⟩
          have hle_last : i ≤ iStar := by rw [hiStar_last]; exact Fin.le_last i
          exact geomLevel_mono (Finset.mem_filter.mp hi_pos).2
            (C.cost_mono (finPrefix_mono hle_last)) hr u
        intro k hk
        have hk_sort := (List.mem_filter.mp hk).1
        dsimp [sortedLevels] at hk_sort; simp only [hlevels_ne, ↓reduceDIte] at hk_sort
        exact le_trans (mem_intRangeList.mp hk_sort).2 hmax_le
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
          · rintro ⟨rfl | h2, hzK⟩
            · exact Or.inl rfl
            · exact Or.inr ⟨h2, hzK⟩
          · rintro (rfl | ⟨h2, hzK⟩)
            · exact ⟨Or.inl rfl, hk₀_le_K⟩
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
    have hpos_sum : ((testedBatchPrefix X (activeLevels.map batchOf)).map C.cost).sum ≤
        (r / (r - 1)) * r ^ ((K : ℝ) + u) :=
      (hL activeLevels hact_nd hact_pw h_stop_or_all).trans
        (sum_sorted_geom_levels_le hr u K _ (fun _ hk ↦ (Finset.mem_filter.mp hk).2))
    by_cases hzero_ne : zeroBatch.Nonempty
    · have hgb : geomBatchesFin C r u = zeroBatch :: activeLevels.map batchOf := by
        simp [geomBatchesFin, geomBatchesFromProfile, zeroBatch, posIdx, levels, sortedLevels,
          activeLevels, batchOf, x, hzero_ne]
      have hnot_z : ¬ ∃ i ∈ zeroBatch, X i = true := by
        rintro ⟨j, hj_mem, hj_true⟩
        have hj_zero : x j ≤ 0 := (Finset.mem_filter.mp hj_mem).2
        have hi_le_j : iStar ≤ j := stopFinIndex_le hj_true
        linarith [C.cost_mono (finPrefix_mono hi_le_j)]
      rw [hgb]; dsimp [batchScheduleCost]
      rw [testedBatchPrefix_cons_neg hnot_z]
      simp only [List.map_cons, List.sum_cons]
      linarith
    · have hgb : geomBatchesFin C r u = activeLevels.map batchOf := by
        simp [geomBatchesFin, geomBatchesFromProfile, zeroBatch, posIdx, levels, sortedLevels,
          activeLevels, batchOf, x, hzero_ne]
      rw [hgb]
      exact hpos_sum

/-- Pathwise deterministic shift bound for `geomSchedule C π r u` along ANY `π : Equiv.Perm (Fin n)`. -/
theorem geomSchedule_cost_le_threshold {n : ℕ}
    (C : MonotoneSubadditiveCost (Fin n)) (π : Equiv.Perm (Fin n)) {r : ℝ} (hr : 1 < r) (u : ℝ)
    (X : Fin n → Bool) :
    batchScheduleCost C (geomSchedule C π r u) X ≤
      (r / (r - 1)) * geomStopThreshold (permOrderCost C π X) r u := by
  cases n with
  | zero =>
    have h0 : permOrderCost C π X = 0 := by simp [permOrderCost, permListCost, testedPrefixList, C.cost_empty]
    simp [geomSchedule, batchScheduleCost, testedBatchPrefix, geomStopThreshold, h0]
  | succ m =>
    dsimp [geomSchedule]
    rw [batchScheduleCost_mapBatchSchedule, permOrderCost_eq_pullback,
        permListCost_finRange_eq_finPrefix]
    exact geomBatchesFin_cost_le_threshold (C.pullback π) hr u (X ∘ π)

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

lemma batchScheduleCost_nonneg {α : Type*} [DecidableEq α]
    (C : MonotoneSubadditiveCost α) (Bs : List (Finset α)) (X : α → Bool) :
    0 ≤ batchScheduleCost C Bs X := by
  dsimp [batchScheduleCost]
  exact List.sum_nonneg (by intro c hc; rcases List.mem_map.mp hc with ⟨B, _, rfl⟩; exact C.cost_nonneg B)

/-- Direct measurability and `IntervalIntegrable` of the actual batch cost
`u ↦ batchScheduleCost C (geomSchedule C π r u) X` on `[0, 1]`, decomposing `[0, 1]` into finitely
many Borel half-open level-profile cells. -/
theorem intervalIntegrable_geomSchedule_actualCost {n : ℕ}
    (C : MonotoneSubadditiveCost (Fin n)) (π : Equiv.Perm (Fin n)) {r : ℝ} (hr : 1 < r)
    (X : Fin n → Bool) :
    IntervalIntegrable (fun u ↦ batchScheduleCost C (geomSchedule C π r u) X)
      MeasureTheory.volume 0 1 := by
  classical
  cases n with
  | zero =>
    have h0 : (fun u : ℝ ↦ batchScheduleCost C (geomSchedule C π r u) X) = fun _ ↦ 0 := by
      ext u; simp [geomSchedule, batchScheduleCost, testedBatchPrefix]
    rw [h0]; exact intervalIntegrable_const
  | succ m =>
    let C' := C.pullback π
    let Y := X ∘ π
    have hrew : (fun u : ℝ ↦ batchScheduleCost C (geomSchedule C π r u) X) =
        fun u : ℝ ↦ batchScheduleCost C' (geomBatchesFin C' r u) Y := by
      ext u; exact batchScheduleCost_mapBatchSchedule C π (geomBatchesFin C' r u) X
    rw [hrew]
    let y (i : Fin (m + 1)) : ℝ := Real.log (C'.cost (finPrefix i)) / Real.log r
    let candLevels (i : Fin (m + 1)) : Finset ℤ := (intRangeList ⌈y i - 1⌉ ⌈y i⌉).toFinset
    let candProfiles : Finset (Fin (m + 1) → ℤ) := Fintype.piFinset candLevels
    let cell (p : Fin (m + 1) → ℤ) : Set ℝ :=
      ⋂ i : Fin (m + 1), Set.Ico (y i - (p i : ℝ)) (y i - (p i : ℝ) + 1)
    let valOf (p : Fin (m + 1) → ℤ) : ℝ :=
      batchScheduleCost C' (geomBatchesFromProfile C' p) Y
    let gStep (u : ℝ) : ℝ := ∑ p ∈ candProfiles, (cell p).indicator (fun _ ↦ valOf p) u
    have hcell_meas : ∀ p : Fin (m + 1) → ℤ, MeasurableSet (cell p) := fun p ↦
      MeasurableSet.iInter fun _ ↦ measurableSet_Ico
    have hg_meas : Measurable gStep :=
      candProfiles.measurable_sum fun p _ ↦ measurable_const.indicator (hcell_meas p)
    have hcell_iff : ∀ (u : ℝ) (p : Fin (m + 1) → ℤ),
        u ∈ cell p ↔ (fun i ↦ geomLevel (C'.cost (finPrefix i)) r u) = p := by
      intro u p
      rw [Set.mem_iInter, funext_iff]
      refine forall_congr' fun i ↦ ?_
      change u ∈ Set.Ico (y i - (p i : ℝ)) (y i - (p i : ℝ) + 1) ↔ ⌈y i - u⌉ = p i
      rw [Int.ceil_eq_iff, Set.mem_Ico]
      constructor <;> (intro h; constructor <;> linarith)
    have hg_eq_on : ∀ u ∈ Set.Ioc (0 : ℝ) 1,
        gStep u = batchScheduleCost C' (geomBatchesFin C' r u) Y := by
      intro u hu
      let p₀ : Fin (m + 1) → ℤ := fun i ↦ geomLevel (C'.cost (finPrefix i)) r u
      have hp₀_mem : p₀ ∈ candProfiles := by
        rw [Fintype.mem_piFinset]
        intro i
        dsimp [candLevels, p₀, geomLevel]
        rw [List.mem_toFinset, mem_intRangeList]
        exact ⟨Int.ceil_mono (by linarith [hu.2]), Int.ceil_mono (by linarith [hu.1])⟩
      dsimp [gStep]
      rw [Finset.sum_eq_single p₀]
      · have hu_cell : u ∈ cell p₀ := (hcell_iff u p₀).mpr rfl
        rw [Set.indicator_of_mem hu_cell]
        rfl
      · intro p _ hp_ne
        have hu_not : u ∉ cell p := fun hmem ↦ hp_ne ((hcell_iff u p).mp hmem).symm
        exact Set.indicator_of_notMem hu_not _
      · intro hnot; exact False.elim (hnot hp₀_mem)
    let μIoc := MeasureTheory.volume.restrict (Set.Ioc (0 : ℝ) 1)
    have hae_meas : MeasureTheory.AEStronglyMeasurable
        (fun u ↦ batchScheduleCost C' (geomBatchesFin C' r u) Y) μIoc := by
      refine hg_meas.aestronglyMeasurable.congr ?_
      change ∀ᵐ u ∂(MeasureTheory.volume.restrict (Set.Ioc (0 : ℝ) 1)),
        gStep u = batchScheduleCost C' (geomBatchesFin C' r u) Y
      rw [MeasureTheory.ae_restrict_iff' measurableSet_Ioc]
      exact Filter.Eventually.of_forall hg_eq_on
    have henv_int : IntervalIntegrable
        (fun u ↦ (r / (r - 1)) * geomStopThreshold (C'.cost (finPrefix (stopFinIndex Y))) r u)
        MeasureTheory.volume 0 1 :=
      (intervalIntegrable_and_integral_geomStopThreshold (C'.cost_nonneg _) hr).1
    rw [intervalIntegrable_iff_integrableOn_Ioc_of_le zero_le_one] at henv_int ⊢
    refine henv_int.mono' hae_meas (Filter.Eventually.of_forall fun u ↦ ?_)
    rw [Real.norm_of_nonneg (batchScheduleCost_nonneg C' _ Y)]
    exact geomBatchesFin_cost_le_threshold C' hr u Y

/-- Theorem 7B(1) Pathwise Randomized Geometric `e`-Bridge (Eq. 6.5):
For ANY permutation `π : Equiv.Perm (Fin n)` and ANY outcome vector `X : Fin n → Bool`,
`geomSchedule C π (Real.exp 1) u` is a valid batch schedule, its actual batch cost is integrable
over `u ∈ [0, 1]`, and `∫ u in (0 : ℝ)..1, actualBatchCost ≤ Real.exp 1 * permOrderCost C π X`. -/
theorem thm7B_1_pathwise_e_bridge {n : ℕ}
    (C : MonotoneSubadditiveCost (Fin n)) (π : Equiv.Perm (Fin n)) (X : Fin n → Bool) :
    let e := Real.exp 1
    (∀ u : ℝ, IsValidBatchSchedule n (geomSchedule C π e u)) ∧
    IntervalIntegrable (fun u ↦ batchScheduleCost C (geomSchedule C π e u) X)
      MeasureTheory.volume 0 1 ∧
    (∫ u in (0 : ℝ)..1, batchScheduleCost C (geomSchedule C π e u) X) ≤
      e * permOrderCost C π X := by
  intro e
  have he_gt1 : 1 < e := Real.one_lt_exp_iff.mpr zero_lt_one
  have hint_actual := intervalIntegrable_geomSchedule_actualCost C π he_gt1 X
  have hx : 0 ≤ permOrderCost C π X := C.cost_nonneg _
  rcases intervalIntegrable_and_integral_geomStopThreshold hx he_gt1 with ⟨hint_env, heval_env⟩
  refine ⟨fun u ↦ geomSchedule_valid C π e u, hint_actual, ?_⟩
  have hmono := intervalIntegral.integral_mono_on zero_le_one hint_actual hint_env
    (fun u _ ↦ geomSchedule_cost_le_threshold C π he_gt1 u X)
  rw [heval_env] at hmono
  simpa [e, Real.log_exp] using hmono

/-- The geometric bridge also preserves the zero-cost branch pointwise, before averaging.
The positive-cost branch retains the actual integrable exponential-threshold bound. -/
theorem thm7B_1_geometric_zero_positive_dichotomy {n : ℕ}
    (C : MonotoneSubadditiveCost (Fin n)) (π : Equiv.Perm (Fin n)) (X : Fin n → Bool) :
    (permOrderCost C π X = 0 → ∀ u : ℝ,
      batchScheduleCost C (geomSchedule C π (Real.exp 1) u) X = 0) ∧
    (0 < permOrderCost C π X →
      IntervalIntegrable (fun u ↦ batchScheduleCost C (geomSchedule C π (Real.exp 1) u) X)
        MeasureTheory.volume 0 1 ∧
      (∫ u in (0 : ℝ)..1, batchScheduleCost C (geomSchedule C π (Real.exp 1) u) X) ≤
        Real.exp 1 * permOrderCost C π X) := by
  refine ⟨fun hzero u ↦ le_antisymm ?_ (batchScheduleCost_nonneg C _ X),
    fun _ ↦ (thm7B_1_pathwise_e_bridge C π X).2⟩
  have hbound := geomSchedule_cost_le_threshold C π
    (Real.one_lt_exp_iff.mpr zero_lt_one) u X
  simpa [hzero, geomStopThreshold] using hbound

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

/-- Theorem 7B(1) Deterministic Shift Existence along ANY permutation `π : Equiv.Perm (Fin n)`
under ANY nonnegative joint prior `μ` on `{0, 1}^n` (requiring ZERO independence). -/
theorem thm7B_1_exists_deterministic_e_batch_schedule {n : ℕ}
    (C : MonotoneSubadditiveCost (Fin n))
    (μ : (Fin n → Bool) → ℝ) (hμ : ∀ X, 0 ≤ μ X)
    (π : Equiv.Perm (Fin n)) :
    ∃ uStar ∈ Set.Ico (0 : ℝ) 1,
      IsValidBatchSchedule n (geomSchedule C π (Real.exp 1) uStar) ∧
      expectedBatchCost C μ (geomSchedule C π (Real.exp 1) uStar) ≤
        Real.exp 1 * expectedPermCost C μ π := by
  let e := Real.exp 1
  let term (X : Fin n → Bool) (u : ℝ) : ℝ :=
    μ X * batchScheduleCost C (geomSchedule C π e u) X
  let actualExp (u : ℝ) : ℝ := ∑ X : Fin n → Bool, term X u
  have hint_term : ∀ X ∈ (Finset.univ : Finset (Fin n → Bool)),
      IntervalIntegrable (term X) MeasureTheory.volume 0 1 := fun X _ ↦
    ((thm7B_1_pathwise_e_bridge C π X).2.1).const_mul (μ X)
  rcases intervalIntegral_finset_sum Finset.univ term hint_term with ⟨hint_exp, hsum_int⟩
  set target := e * expectedPermCost C μ π
  have hint_le : (∫ u in (0 : ℝ)..1, actualExp u) ≤ target := by
    change (∫ u in (0 : ℝ)..1, ∑ X : Fin n → Bool, term X u) ≤
      e * ∑ X : Fin n → Bool, μ X * permOrderCost C π X
    rw [hsum_int, Finset.mul_sum]
    apply Finset.sum_le_sum
    intro X _
    dsimp [term]
    rw [intervalIntegral.integral_const_mul]
    have hX := (thm7B_1_pathwise_e_bridge C π X).2.2
    calc μ X * (∫ u in (0 : ℝ)..1, batchScheduleCost C (geomSchedule C π e u) X)
        ≤ μ X * (e * permOrderCost C π X) := mul_le_mul_of_nonneg_left hX (hμ X)
      _ = e * (μ X * permOrderCost C π X) := by ring
  by_contra hnone
  push Not at hnone
  have hpoint_gt : ∀ u ∈ Set.Ico (0 : ℝ) 1, target < actualExp u := fun u hu ↦
    hnone u hu (geomSchedule_valid C π e u)
  have hsub_int : IntervalIntegrable (fun u ↦ actualExp u - target) MeasureTheory.volume 0 1 :=
    hint_exp.sub intervalIntegrable_const
  have hsub_nonpos : (∫ u in (0 : ℝ)..1, (actualExp u - target)) ≤ 0 := by
    rw [intervalIntegral.integral_sub hint_exp intervalIntegrable_const]
    simp only [intervalIntegral.integral_const, sub_zero, one_smul]
    linarith
  have hae_ne1 : ∀ᵐ u ∂MeasureTheory.volume, u ≠ (1 : ℝ) := by
    rw [MeasureTheory.ae_iff]
    have : {u : ℝ | ¬ u ≠ (1 : ℝ)} = ({1} : Set ℝ) := by ext u; simp
    rw [this]; exact MeasureTheory.measure_singleton 1
  have hae_pos : ∀ᵐ u ∂(MeasureTheory.volume.restrict (Set.Ioc (0 : ℝ) 1)),
      0 < actualExp u - target := by
    rw [MeasureTheory.ae_restrict_iff' measurableSet_Ioc]
    filter_upwards [hae_ne1] with u hu1 hu_mem
    linarith [hpoint_gt u ⟨le_of_lt hu_mem.1, lt_of_le_of_ne hu_mem.2 hu1⟩]
  have hint_on := (intervalIntegrable_iff_integrableOn_Ioc_of_le zero_le_one).mp hsub_int
  have hmeas_pos : 0 < MeasureTheory.volume (Set.Ioc (0 : ℝ) 1) := by simp [Real.volume_Ioc]
  have hint_gt0 : 0 < ∫ u in Set.Ioc (0 : ℝ) 1, (actualExp u - target) := by
    rw [MeasureTheory.integral_pos_iff_support_of_nonneg_ae
      (hae_pos.mono (fun _ h ↦ le_of_lt h)) hint_on]
    rw [MeasureTheory.Measure.restrict_apply' measurableSet_Ioc]
    have hsupp_ae : (Set.Ioc (0 : ℝ) 1 : Set ℝ) ≤ᵐ[MeasureTheory.volume]
        Function.support (fun u ↦ actualExp u - target) ∩ Set.Ioc (0 : ℝ) 1 := by
      filter_upwards [hae_ne1] with u hu1 hu_mem
      refine ⟨Function.mem_support.mpr ?_, hu_mem⟩
      linarith [hpoint_gt u ⟨le_of_lt hu_mem.1, lt_of_le_of_ne hu_mem.2 hu1⟩]
    exact lt_of_lt_of_le hmeas_pos (MeasureTheory.measure_mono_ae hsupp_ae)
  rw [intervalIntegral.integral_of_le zero_le_one] at hsub_nonpos
  linarith

/-- Theorem 7B(1) Master Inequality (Vol. I Eq. 6.5):
`OPT_perm C μ ≤ OPT_batch C μ ∧ OPT_batch C μ ≤ Real.exp 1 * OPT_perm C μ` under ANY nonnegative
joint prior `μ` on `{0, 1}^n` (over arbitrary test permutations and non-vacuous valid batch schedules). -/
theorem thm7B_1_opt_perm_batch_e_bounds {n : ℕ}
    (C : MonotoneSubadditiveCost (Fin n))
    (μ : (Fin n → Bool) → ℝ) (hμ : ∀ X, 0 ≤ μ X) :
    OPT_perm C μ ≤ OPT_batch C μ ∧
    OPT_batch C μ ≤ Real.exp 1 * OPT_perm C μ := by
  refine ⟨OPT_perm_le_OPT_batch C μ hμ, ?_⟩
  rcases exists_perm_eq_OPT_perm C μ with ⟨πStar, hπStar⟩
  obtain ⟨uStar, _, hValid, hCost⟩ := thm7B_1_exists_deterministic_e_batch_schedule C μ hμ πStar
  rw [← hπStar]
  exact (OPT_batch_le C μ hValid).trans hCost

/-! ## Section 6: Deterministic Dyadic Prefix-Doubling `4`-Bridge & Executable Rational `ℚ` Version -/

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

/-- Deterministic dyadic prefix-doubling batch schedule on `Fin (m + 1)` in canonical order. -/
noncomputable def dyadicBatchesFin {m : ℕ}
    (C : MonotoneSubadditiveCost (Fin (m + 1))) : List (Finset (Fin (m + 1))) :=
  open Classical in
  let xNat (k : ℕ) : ℝ := if hk : k < m + 1 then C.cost (finPrefix ⟨k, hk⟩) else 0
  let zeroBatch : Finset (Fin (m + 1)) := Finset.univ.filter (fun i ↦ C.cost (finPrefix i) ≤ 0)
  let ranges := dyadicRangesAux (m + 1) xNat (m + 1) zeroBatch.card
  let posBatches := ranges.map
    (fun p ↦ Finset.univ.filter (fun i : Fin (m + 1) ↦ p.1 ≤ i.val ∧ i.val ≤ p.2))
  if zeroBatch.Nonempty then zeroBatch :: posBatches else posBatches

/-- Deterministic dyadic prefix-doubling batch schedule on `Fin n` along ANY `π : Equiv.Perm (Fin n)`. -/
noncomputable def dyadicSchedule {n : ℕ}
    (C : MonotoneSubadditiveCost (Fin n)) (π : Equiv.Perm (Fin n)) :
    List (Finset (Fin n)) :=
  match n with
  | 0 => []
  | _ + 1 => mapBatchSchedule π (dyadicBatchesFin (C.pullback π))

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

private def execRangesAux {m : ℕ} (X : Fin (m + 1) → Bool)
    (batchSet : ℕ × ℕ → Finset (Fin (m + 1))) : List (ℕ × ℕ) → List (ℕ × ℕ)
  | [] => []
  | p :: tl => if decide (∃ i ∈ batchSet p, X i = true) then [p] else p :: execRangesAux X batchSet tl

private lemma execRangesAux_cons_pos {m : ℕ} {X : Fin (m + 1) → Bool}
    {batchSet : ℕ × ℕ → Finset (Fin (m + 1))} {p : ℕ × ℕ} {tl : List (ℕ × ℕ)}
    (h : ∃ i ∈ batchSet p, X i = true) :
    execRangesAux X batchSet (p :: tl) = [p] := by
  rw [execRangesAux.eq_2]; simp [h]

private lemma execRangesAux_cons_neg {m : ℕ} {X : Fin (m + 1) → Bool}
    {batchSet : ℕ × ℕ → Finset (Fin (m + 1))} {p : ℕ × ℕ} {tl : List (ℕ × ℕ)}
    (h : ¬ ∃ i ∈ batchSet p, X i = true) :
    execRangesAux X batchSet (p :: tl) = p :: execRangesAux X batchSet tl := by
  rw [execRangesAux.eq_2]; simp [h]

private lemma zeroBatch_prefix_iff {m : ℕ} (C : MonotoneSubadditiveCost (Fin (m + 1))) :
    let zeroBatch := Finset.univ.filter (fun i : Fin (m + 1) ↦ C.cost (finPrefix i) ≤ 0)
    ∀ i : Fin (m + 1), i ∈ zeroBatch ↔ i.val < zeroBatch.card := by
  intro zeroBatch
  have hdown : ∀ (i j : Fin (m + 1)), j ∈ zeroBatch → i ≤ j → i ∈ zeroBatch := fun i j hj hij ↦
    Finset.mem_filter.mpr ⟨Finset.mem_univ _,
      le_trans (C.cost_mono (finPrefix_mono hij)) (Finset.mem_filter.mp hj).2⟩
  intro i; constructor
  · intro hi
    have hsub : Finset.univ.filter (fun j : Fin (m + 1) ↦ j ≤ i) ⊆ zeroBatch :=
      fun j hj ↦ hdown j i hi (Finset.mem_filter.mp hj).2
    have hcard_le := Finset.card_le_card hsub
    have hpref_card : (Finset.univ.filter (fun j : Fin (m + 1) ↦ j ≤ i)).card = i.val + 1 := by
      have hbij : Finset.univ.filter (fun j : Fin (m + 1) ↦ j ≤ i) =
          (Finset.range (i.val + 1)).attach.image
            (fun k ↦ ⟨k.1, Nat.lt_of_lt_of_le (Finset.mem_range.mp k.2) i.isLt⟩) := by
        ext j; simp only [Finset.mem_filter, Finset.mem_univ, true_and, Finset.mem_image,
          Finset.mem_attach, Subtype.exists, Finset.mem_range]
        exact ⟨fun hji ↦ ⟨j.val, Nat.lt_succ_of_le hji, Fin.ext rfl⟩,
               fun ⟨k, hk, hjk⟩ ↦ by subst hjk; exact Nat.le_of_lt_succ hk⟩
      rw [hbij, Finset.card_image_of_injective _ (fun a b h ↦ Subtype.ext (congrArg Fin.val h))]
      simp
    omega
  · intro hilt
    by_contra hinot
    have hsub : zeroBatch ⊆ Finset.univ.filter (fun j : Fin (m + 1) ↦ j.val < i.val) := by
      intro j hj; simp only [Finset.mem_filter, Finset.mem_univ, true_and]
      by_contra hge; exact hinot (hdown i j hj (Nat.le_of_not_lt hge))
    have hcard_le := Finset.card_le_card hsub
    have hlt_card : (Finset.univ.filter (fun j : Fin (m + 1) ↦ j.val < i.val)).card = i.val := by
      have hbij : Finset.univ.filter (fun j : Fin (m + 1) ↦ j.val < i.val) =
          (Finset.range i.val).attach.image
            (fun k ↦ ⟨k.1, Nat.lt_trans (Finset.mem_range.mp k.2) i.isLt⟩) := by
        ext j; simp only [Finset.mem_filter, Finset.mem_univ, true_and, Finset.mem_image,
          Finset.mem_attach, Subtype.exists, Finset.mem_range]
        exact ⟨fun hji ↦ ⟨j.val, hji, Fin.ext rfl⟩, fun ⟨k, hk, hjk⟩ ↦ by subst hjk; exact hk⟩
      rw [hbij, Finset.card_image_of_injective _ (fun a b h ↦ Subtype.ext (congrArg Fin.val h))]
      simp
    omega

private lemma dyadicRangesAux_invariants (N : ℕ) (xNat : ℕ → ℝ) (fuel idx : ℕ)
    (hfuel : N - idx ≤ fuel) (hpos_from : ∀ k, idx ≤ k → k < N → 0 < xNat k) :
    let rs := dyadicRangesAux N xNat fuel idx
    (∀ p ∈ rs, idx ≤ p.1 ∧ p.1 ≤ p.2 ∧ p.2 < N ∧ 0 < xNat p.1 ∧ xNat p.2 ≤ 2 * xNat p.1) ∧
    (∀ k, idx ≤ k → k < N → ∃ p ∈ rs, p.1 ≤ k ∧ k ≤ p.2) ∧
    (rs.Pairwise (fun p q ↦ p.2 < q.1 ∧ 2 * xNat p.1 < xNat q.1)) := by
  classical
  induction fuel generalizing idx with
  | zero =>
    simp only [dyadicRangesAux]
    exact ⟨by simp, fun k hk1 hk2 ↦ by omega, List.Pairwise.nil⟩
  | succ fuel ih =>
    by_cases hge : idx ≥ N
    · simp only [dyadicRangesAux, hge, ↓reduceIte]
      exact ⟨by simp, fun k hk1 hk2 ↦ by omega, List.Pairwise.nil⟩
    · have hlt : idx < N := Nat.lt_of_not_ge hge
      have hstep_eq : dyadicRangesAux N xNat (fuel + 1) idx =
          let b := xNat idx
          let hi := ((List.range (N - idx)).filter (fun d ↦ decide (xNat (idx + d) ≤ 2 * b))).getLast?.getD 0
          (idx, idx + hi) :: dyadicRangesAux N xNat fuel (idx + hi + 1) := by
        simp [dyadicRangesAux, hge]
      rw [hstep_eq]
      set b := xNat idx
      have hb_pos : 0 < b := hpos_from idx (le_refl _) hlt
      set Lflt := (List.range (N - idx)).filter (fun d ↦ decide (xNat (idx + d) ≤ 2 * b))
      have h0_mem : 0 ∈ Lflt := List.mem_filter.mpr ⟨List.mem_range.mpr (by omega),
        decide_eq_true (by rw [Nat.add_zero]; linarith)⟩
      have hL_ne : Lflt ≠ [] := List.ne_nil_of_mem h0_mem
      set hi := Lflt.getLast?.getD 0
      have hhi_last : hi = Lflt.getLast hL_ne := by
        simp [hi, List.getLast?_eq_some_getLast hL_ne]
      have hhi_mem : hi ∈ Lflt := hhi_last ▸ List.getLast_mem hL_ne
      rcases List.mem_filter.mp hhi_mem with ⟨hhi_rng, hhi_le⟩
      have hhi_lt : hi < N - idx := List.mem_range.mp hhi_rng
      have hhi_cost : xNat (idx + hi) ≤ 2 * b := of_decide_eq_true hhi_le
      set mx := idx + hi
      have hm_lt : mx < N := by omega
      have h_next_gt : ∀ k, mx < k → k < N → 2 * b < xNat k := by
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
      rcases ih (mx + 1) (by omega) (fun k hk1 hk2 ↦ hpos_from k (by omega) hk2) with
        ⟨hrec_mem, hrec_cov, hrec_pw⟩
      refine ⟨?_, ?_, List.pairwise_cons.mpr ⟨fun q hq ↦ ?_, hrec_pw⟩⟩
      · intro p hp
        rcases List.mem_cons.mp hp with rfl | hp_tl
        · exact ⟨le_refl _, by omega, hm_lt, hb_pos, hhi_cost⟩
        · rcases hrec_mem p hp_tl with ⟨h1, h2, h3, h4, h5⟩
          exact ⟨by omega, h2, h3, h4, h5⟩
      · intro k hk1 hk2
        by_cases hkm : k ≤ mx
        · exact ⟨(idx, mx), List.mem_cons_self, hk1, hkm⟩
        · obtain ⟨p, hp_mem, hp1, hp2⟩ := hrec_cov k (by omega) hk2
          exact ⟨p, List.mem_cons_of_mem _ hp_mem, hp1, hp2⟩
      · rcases hrec_mem q hq with ⟨hq1, _, hq3, _, _⟩
        have hmq : mx < q.1 := by omega
        exact ⟨hmq, h_next_gt q.1 hmq (by omega)⟩

lemma dyadicBatchesFin_valid {m : ℕ} (C : MonotoneSubadditiveCost (Fin (m + 1))) :
    IsValidBatchSchedule (m + 1) (dyadicBatchesFin C) := by
  classical
  let xNat (k : ℕ) : ℝ := if hk : k < m + 1 then C.cost (finPrefix ⟨k, hk⟩) else 0
  let zeroBatch : Finset (Fin (m + 1)) := Finset.univ.filter (fun i ↦ C.cost (finPrefix i) ≤ 0)
  have hzero_prefix := zeroBatch_prefix_iff C
  let startIdx := zeroBatch.card
  have hpos_after_zero : ∀ k, startIdx ≤ k → k < m + 1 → 0 < xNat k := by
    intro k hk1 hk2
    have hnot_zero : (⟨k, hk2⟩ : Fin (m + 1)) ∉ zeroBatch := by
      rw [hzero_prefix]; change ¬ (k < startIdx); omega
    have hnot_le : ¬ (C.cost (finPrefix ⟨k, hk2⟩) ≤ 0) := fun h ↦
      hnot_zero (Finset.mem_filter.mpr ⟨Finset.mem_univ _, h⟩)
    simp only [xNat, hk2, ↓reduceDIte]
    exact not_le.mp hnot_le
  rcases dyadicRangesAux_invariants (m + 1) xNat (m + 1) startIdx (by omega) hpos_after_zero with
    ⟨hrs_mem, hrs_cov, hrs_pw⟩
  set rs := dyadicRangesAux (m + 1) xNat (m + 1) startIdx
  let batchSet (p : ℕ × ℕ) : Finset (Fin (m + 1)) :=
    Finset.univ.filter (fun i : Fin (m + 1) ↦ p.1 ≤ i.val ∧ i.val ≤ p.2)
  have hpos_ne : ∀ B ∈ rs.map batchSet, B.Nonempty := by
    intro B hB
    rcases List.mem_map.mp hB with ⟨p, hp, rfl⟩
    rcases hrs_mem p hp with ⟨_, hp12, hp2_lt, _, _⟩
    exact ⟨⟨p.1, Nat.lt_of_le_of_lt hp12 hp2_lt⟩,
      Finset.mem_filter.mpr ⟨Finset.mem_univ _, le_refl _, hp12⟩⟩
  have hpos_pw : (rs.map batchSet).Pairwise Disjoint := by
    rw [List.pairwise_map]
    refine hrs_pw.imp fun {p q} hpq ↦ Finset.disjoint_left.mpr fun i hip hiq ↦ ?_
    have h1 := (Finset.mem_filter.mp hip).2.2
    have h2 := (Finset.mem_filter.mp hiq).2.1
    have hlt := hpq.1
    omega
  have hzero_disj : ∀ B ∈ rs.map batchSet, Disjoint zeroBatch B := by
    intro B hB
    rcases List.mem_map.mp hB with ⟨p, hp, rfl⟩
    have hsp := (hrs_mem p hp).1
    refine Finset.disjoint_left.mpr fun i hiz hip ↦ ?_
    have hlt : i.val < startIdx := (hzero_prefix i).mp hiz
    have hge : p.1 ≤ i.val := (Finset.mem_filter.mp hip).2.1
    omega
  by_cases hzne : zeroBatch.Nonempty
  · have hdb : dyadicBatchesFin C = zeroBatch :: rs.map batchSet := by
      change (if zeroBatch.Nonempty then zeroBatch :: rs.map batchSet else rs.map batchSet) = _
      rw [ite_eq_left_iff.mpr (fun h ↦ False.elim (h hzne))]
    rw [hdb]
    refine ⟨?_, List.pairwise_cons.mpr ⟨hzero_disj, hpos_pw⟩, ?_⟩
    · intro B hB
      rcases List.mem_cons.mp hB with rfl | hB_tl
      · exact hzne
      · exact hpos_ne B hB_tl
    · rw [foldl_union_empty_eq_foldr, List.foldr_cons]
      ext i
      simp only [Finset.mem_union, mem_foldr_union_iff, List.mem_map, Finset.mem_univ, iff_true]
      by_cases hilt : i.val < startIdx
      · exact Or.inl ((hzero_prefix i).mpr hilt)
      · obtain ⟨p, hp, hp1, hp2⟩ := hrs_cov i.val (by omega) i.isLt
        exact Or.inr ⟨batchSet p, ⟨p, hp, rfl⟩, Finset.mem_filter.mpr ⟨Finset.mem_univ _, hp1, hp2⟩⟩
  · have hdb : dyadicBatchesFin C = rs.map batchSet := by
      change (if zeroBatch.Nonempty then zeroBatch :: rs.map batchSet else rs.map batchSet) = _
      rw [ite_eq_right_iff.mpr (fun h ↦ False.elim (hzne h))]
    rw [hdb]
    have hcard0 : startIdx = 0 := Finset.card_eq_zero.mpr (Finset.not_nonempty_iff_eq_empty.mp hzne)
    refine ⟨hpos_ne, hpos_pw, ?_⟩
    rw [foldl_union_empty_eq_foldr]
    ext i
    simp only [mem_foldr_union_iff, List.mem_map, Finset.mem_univ, iff_true]
    obtain ⟨p, hp, hp1, hp2⟩ := hrs_cov i.val (by omega) i.isLt
    exact ⟨batchSet p, ⟨p, hp, rfl⟩, Finset.mem_filter.mpr ⟨Finset.mem_univ _, hp1, hp2⟩⟩

theorem dyadicSchedule_valid {n : ℕ}
    (C : MonotoneSubadditiveCost (Fin n)) (π : Equiv.Perm (Fin n)) :
    IsValidBatchSchedule n (dyadicSchedule C π) := by
  cases n with
  | zero => exact isValidBatchSchedule_zero_nil
  | succ m => exact (dyadicBatchesFin_valid (C.pullback π)).map_perm π

private lemma dyadicBatchesFin_dichotomy_canonical {m : ℕ}
    (C : MonotoneSubadditiveCost (Fin (m + 1))) (X : Fin (m + 1) → Bool) :
    let xStar := C.cost (finPrefix (stopFinIndex X))
    (xStar = 0 → batchScheduleCost C (dyadicBatchesFin C) X = 0) ∧
    (0 < xStar → batchScheduleCost C (dyadicBatchesFin C) X < 4 * xStar) ∧
    batchScheduleCost C (dyadicBatchesFin C) X ≤ 4 * xStar := by
  classical
  intro xStar
  let x : Fin (m + 1) → ℝ := fun i ↦ C.cost (finPrefix i)
  let xNat (k : ℕ) : ℝ := if hk : k < m + 1 then C.cost (finPrefix ⟨k, hk⟩) else 0
  let zeroBatch : Finset (Fin (m + 1)) := Finset.univ.filter (fun i ↦ x i ≤ 0)
  have hzero_cost : C.cost zeroBatch = 0 := cost_zeroBatch_eq_zero C
  have hzero_prefix : ∀ i : Fin (m + 1), i ∈ zeroBatch ↔ i.val < zeroBatch.card :=
    zeroBatch_prefix_iff C
  let batchSet (p : ℕ × ℕ) : Finset (Fin (m + 1)) :=
    Finset.univ.filter (fun i : Fin (m + 1) ↦ p.1 ≤ i.val ∧ i.val ≤ p.2)
  have hbatchSet_cost : ∀ (p : ℕ × ℕ) (hp2 : p.2 < m + 1), C.cost (batchSet p) ≤ xNat p.2 := by
    intro p hp2; simp only [xNat, hp2, ↓reduceDIte]
    exact C.cost_mono (fun i hi ↦ Finset.mem_filter.mpr ⟨Finset.mem_univ _, (Finset.mem_filter.mp hi).2.2⟩)
  let startIdx := zeroBatch.card
  have hpos_after_zero : ∀ k, startIdx ≤ k → k < m + 1 → 0 < xNat k := by
    intro k hk1 hk2
    have hnot_zero : (⟨k, hk2⟩ : Fin (m + 1)) ∉ zeroBatch := by
      rw [hzero_prefix]; change ¬ (k < startIdx); omega
    have hnot_le : ¬ (x ⟨k, hk2⟩ ≤ 0) := fun h ↦
      hnot_zero (Finset.mem_filter.mpr ⟨Finset.mem_univ _, h⟩)
    simp only [xNat, hk2, ↓reduceDIte]
    exact not_le.mp hnot_le
  rcases dyadicRangesAux_invariants (m + 1) xNat (m + 1) startIdx (by omega) hpos_after_zero with
    ⟨hrs_mem, hrs_cov, hrs_pw⟩
  set rs := dyadicRangesAux (m + 1) xNat (m + 1) startIdx
  let iStar := stopFinIndex X
  have h_branch_zero : xStar = 0 → batchScheduleCost C (dyadicBatchesFin C) X = 0 := by
    intro hx0_eq
    have hiStar_zero : iStar ∈ zeroBatch := Finset.mem_filter.mpr ⟨Finset.mem_univ _, le_of_eq hx0_eq⟩
    have hzero_ne : zeroBatch.Nonempty := ⟨iStar, hiStar_zero⟩
    have hdb : dyadicBatchesFin C = zeroBatch :: rs.map batchSet := by
      change (if zeroBatch.Nonempty then zeroBatch :: rs.map batchSet else rs.map batchSet) = _
      rw [ite_eq_left_iff.mpr (fun h ↦ False.elim (h hzero_ne))]
    rw [hdb]
    by_cases hex : ∃ i : Fin (m + 1), X i = true
    · have hex_z : ∃ i ∈ zeroBatch, X i = true := ⟨iStar, hiStar_zero, stopFinIndex_spec hex⟩
      dsimp [batchScheduleCost]
      rw [testedBatchPrefix_cons_pos hex_z]; simp [hzero_cost]
    · have hiStar_last : iStar = Fin.last m := stopFinIndex_of_all_false hex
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
  have h_branch_pos : 0 < xStar →
      batchScheduleCost C (dyadicBatchesFin C) X < 4 * xStar := by
    intro hx_pos
    have hiStar_not_zero : iStar ∉ zeroBatch := fun hmem ↦ by
      have : x iStar ≤ 0 := (Finset.mem_filter.mp hmem).2
      dsimp [xStar, x, iStar] at hx_pos this; linarith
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
        (∀ q ∈ L, q.1 ≤ q.2 ∧ q.2 < m + 1) →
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
            have hno_true : ¬ ∃ i : Fin (m + 1), X i = true := by
              intro hex
              have hi_in_p : iStar ∈ batchSet pStar :=
                Finset.mem_filter.mpr ⟨Finset.mem_univ _, hpStar_lo, hpStar_hi⟩
              exact hsp ⟨iStar, hi_in_p, stopFinIndex_spec hex⟩
            have hiStar_last : iStar = Fin.last m := stopFinIndex_of_all_false hno_true
            refine ⟨by rw [heq_exec]; simp, fun hne ↦ ?_⟩
            set qLast := (execRanges (pStar :: tl)).getLast hne
            have hlast_mem : qLast ∈ pStar :: tl := hexec_sub (pStar :: tl) qLast (List.getLast_mem hne)
            rcases hbnd qLast hlast_mem with ⟨h1, h2⟩
            have hi_val : iStar.val = m := by rw [hiStar_last]; rfl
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
    have hlt4 := dyadic_positive_batches_strict_lt_four ps xStar hps_ne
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
        have hp1_lt : (es.getLast hes_ne).1 < m + 1 :=
          Nat.lt_of_le_of_lt (hrs_mem _ hp_mem).2.1 (hrs_mem _ hp_mem).2.2.1
        have hle_iStar : (es.getLast hes_ne).1 ≤ iStar.val := hes_last hes_ne
        simp only [xNat, hp1_lt, ↓reduceDIte]
        exact C.cost_mono (finPrefix_mono hle_iStar))
    have hsum_eq : (ps.map Prod.snd).sum = ((es.map batchSet).map C.cost).sum := by
      dsimp [ps]; rw [List.map_map, List.map_map]; rfl
    linarith
  refine ⟨h_branch_zero, h_branch_pos, ?_⟩
  by_cases h0 : xStar ≤ 0
  · have heq0 : xStar = 0 := le_antisymm h0 (C.cost_nonneg _)
    rw [h_branch_zero heq0, heq0]; linarith
  · exact le_of_lt (h_branch_pos (not_le.mp h0))

/-- Theorem 7B(1c) Deterministic Dyadic `4`-Bridge with Exact Zero-Cost Dichotomy along ANY
`π : Equiv.Perm (Fin n)`:
- `IsValidBatchSchedule n (dyadicSchedule C π)`;
- `permOrderCost C π X = 0 → batchScheduleCost C (dyadicSchedule C π) X = 0`;
- `0 < permOrderCost C π X → batchScheduleCost C (dyadicSchedule C π) X < 4 * permOrderCost C π X`;
- Globally `batchScheduleCost C (dyadicSchedule C π) X ≤ 4 * permOrderCost C π X`. -/
theorem thm7B_1_dyadic_four_bridge_dichotomy {n : ℕ}
    (C : MonotoneSubadditiveCost (Fin n)) (π : Equiv.Perm (Fin n)) (X : Fin n → Bool) :
    IsValidBatchSchedule n (dyadicSchedule C π) ∧
    (permOrderCost C π X = 0 → batchScheduleCost C (dyadicSchedule C π) X = 0) ∧
    (0 < permOrderCost C π X →
      batchScheduleCost C (dyadicSchedule C π) X < 4 * permOrderCost C π X) ∧
    batchScheduleCost C (dyadicSchedule C π) X ≤ 4 * permOrderCost C π X := by
  refine ⟨dyadicSchedule_valid C π, ?_⟩
  cases n with
  | zero =>
    have h0 : permOrderCost C π X = 0 := by
      simp [permOrderCost, permListCost, testedPrefixList, C.cost_empty]
    simp [dyadicSchedule, batchScheduleCost, testedBatchPrefix, h0]
  | succ m =>
    dsimp [dyadicSchedule]
    rw [batchScheduleCost_mapBatchSchedule, permOrderCost_eq_pullback,
        permListCost_finRange_eq_finPrefix]
    exact dyadicBatchesFin_dichotomy_canonical (C.pullback π) (X ∘ π)

/-- Theorem 7B(1c) Expected `OPT_batch ≤ 4 * OPT_perm` and `4 * f`-Approximation Transfer from
any valid adaptive sequential policy `τ` via all-zero trajectory extraction + dyadic batching. -/
theorem thm7B_1_dyadic_opt_and_approx_transfer {n : ℕ}
    (C : MonotoneSubadditiveCost (Fin n))
    (μ : (Fin n → Bool) → ℝ) (hμ : ∀ X, 0 ≤ μ X) :
    OPT_batch C μ ≤ 4 * OPT_perm C μ ∧
    ∀ (τ : SeqTestPolicy n) (hτ : IsValidSeqPolicy τ) {f : ℝ},
      expectedSeqPolicyCost C μ τ ≤ f * OPT_perm C μ →
      let Bs := dyadicSchedule C (extractPermFromSeqPolicy hτ)
      IsValidBatchSchedule n Bs ∧
      expectedBatchCost C μ Bs ≤ (4 * f) * OPT_perm C μ := by
  have hexp_le : ∀ π : Equiv.Perm (Fin n),
      expectedBatchCost C μ (dyadicSchedule C π) ≤ 4 * expectedPermCost C μ π := fun π ↦ by
    dsimp [expectedBatchCost, expectedPermCost]
    rw [Finset.mul_sum]
    refine Finset.sum_le_sum fun X _ ↦ ?_
    have h := (thm7B_1_dyadic_four_bridge_dichotomy C π X).2.2.2
    calc μ X * batchScheduleCost C (dyadicSchedule C π) X
        ≤ μ X * (4 * permOrderCost C π X) := mul_le_mul_of_nonneg_left h (hμ X)
      _ = 4 * (μ X * permOrderCost C π X) := by ring
  refine ⟨?_, fun τ hτ f hf ↦ ?_⟩
  · rcases exists_perm_eq_OPT_perm C μ with ⟨πStar, hπStar⟩
    rw [← hπStar]
    exact (OPT_batch_le C μ (dyadicSchedule_valid C πStar)).trans (hexp_le πStar)
  · let π_τ := extractPermFromSeqPolicy hτ
    refine ⟨dyadicSchedule_valid C π_τ, ?_⟩
    have h1 := hexp_le π_τ
    have h2 : expectedPermCost C μ π_τ ≤ expectedSeqPolicyCost C μ τ :=
      Finset.sum_le_sum fun X _ ↦
        mul_le_mul_of_nonneg_left ((thm7B_1_adaptive_seq_policy_sufficiency C).1 τ hτ X) (hμ X)
    linarith

/-- Computable / executable rational (`ℚ`-valued) dyadic range builder (zero `noncomputable`). -/
def dyadicRangesRatAux (N : ℕ) (x : ℕ → ℚ) : ℕ → ℕ → List (ℕ × ℕ)
  | 0, _ => []
  | fuel + 1, idx =>
    if idx ≥ N then []
    else
      let b := x idx
      let hi := ((List.range (N - idx)).filter (fun d ↦ decide (x (idx + d) ≤ 2 * b))).getLast?.getD 0
      let m := idx + hi
      (idx, m) :: dyadicRangesRatAux N x fuel (m + 1)

/-- Computable rational dyadic prefix-doubling batch schedule on `Fin (m + 1)` in canonical order. -/
def dyadicBatchesRatFin {m : ℕ} (c : Finset (Fin (m + 1)) → ℚ) : List (Finset (Fin (m + 1))) :=
  let xNat (k : ℕ) : ℚ := if hk : k < m + 1 then c (finPrefix ⟨k, hk⟩) else 0
  let zeroBatch : Finset (Fin (m + 1)) := Finset.univ.filter (fun i ↦ c (finPrefix i) ≤ 0)
  let ranges := dyadicRangesRatAux (m + 1) xNat (m + 1) zeroBatch.card
  let posBatches := ranges.map
    (fun p ↦ Finset.univ.filter (fun i : Fin (m + 1) ↦ p.1 ≤ i.val ∧ i.val ≤ p.2))
  if zeroBatch.Nonempty then zeroBatch :: posBatches else posBatches

/-- Executable rational `ℚ`-valued dyadic prefix-doubling batch schedule on `Fin n` along ANY
permutation `π : Equiv.Perm (Fin n)` (`c : Finset (Fin n) → ℚ`). -/
def dyadicScheduleRat {n : ℕ} (c : Finset (Fin n) → ℚ) (π : Equiv.Perm (Fin n)) :
    List (Finset (Fin n)) :=
  match n with
  | 0 => []
  | _ + 1 => mapBatchSchedule π (dyadicBatchesRatFin (fun S ↦ c (S.image π)))

/-- Executable rational permanent-reuse cost along permutation `π` on outcome vector `X`. -/
def permOrderCostRat {n : ℕ} (c : Finset (Fin n) → ℚ)
    (π : Equiv.Perm (Fin n)) (X : Fin n → Bool) : ℚ :=
  c (testedPrefixList X ((List.finRange n).map π)).toFinset

/-- Executable rational batch-reset cost along batch schedule `Bs` on outcome vector `X`. -/
def batchScheduleCostRat {n : ℕ} (c : Finset (Fin n) → ℚ)
    (Bs : List (Finset (Fin n))) (X : Fin n → Bool) : ℚ :=
  ((testedBatchPrefix X Bs).map c).sum

private lemma dyadicRangesRatAux_eq_real (N : ℕ) (x : ℕ → ℚ) (fuel idx : ℕ) :
    dyadicRangesRatAux N x fuel idx = dyadicRangesAux N (fun k ↦ (x k : ℝ)) fuel idx := by
  open Classical in
  induction fuel generalizing idx with
  | zero => rfl
  | succ fuel ih =>
    by_cases hge : idx ≥ N
    · simp [dyadicRangesRatAux, dyadicRangesAux, hge]
    · simp only [dyadicRangesRatAux, dyadicRangesAux, hge, ↓reduceIte]
      have hflt : ∀ inst : (d : ℕ) → Decidable ((x (idx + d) : ℝ) ≤ 2 * (x idx : ℝ)),
          (List.range (N - idx)).filter (fun d ↦ decide (x (idx + d) ≤ 2 * x idx)) =
            (List.range (N - idx)).filter
              (fun d ↦ @decide ((x (idx + d) : ℝ) ≤ 2 * (x idx : ℝ)) (inst d)) := by
        intro inst
        refine List.filter_congr fun d _ ↦ decide_eq_decide.mpr ?_
        exact_mod_cast Iff.rfl
      rw [hflt _, ih]

/-- Theorem 7B(1c-ℚ) Executable Pure-Rational `ℚ`-Valued Dyadic `4`-Bridge:
For any monotone subadditive rational cost `c : Finset (Fin n) → ℚ` and any permutation
`π : Equiv.Perm (Fin n)`, the computable schedule `dyadicScheduleRat c π` satisfies
`IsValidBatchSchedule n`, exact zero-cost preservation (`x = 0 → batchCost = 0`), strict `4`-bound
on positive cost (`0 < x → batchCost < 4 * x`), and global `batchCost ≤ 4 * x`. -/
theorem thm7B_1_executable_rational_dyadic_four_bridge {n : ℕ}
    (c : Finset (Fin n) → ℚ)
    (hc_empty : c ∅ = 0)
    (hc_nonneg : ∀ S, 0 ≤ c S)
    (hc_mono : ∀ {S T}, S ⊆ T → c S ≤ c T)
    (hc_subadd : ∀ S T, c (S ∪ T) ≤ c S + c T)
    (π : Equiv.Perm (Fin n)) (X : Fin n → Bool) :
    IsValidBatchSchedule n (dyadicScheduleRat c π) ∧
    (permOrderCostRat c π X = 0 → batchScheduleCostRat c (dyadicScheduleRat c π) X = 0) ∧
    (0 < permOrderCostRat c π X →
      batchScheduleCostRat c (dyadicScheduleRat c π) X < 4 * permOrderCostRat c π X) ∧
    batchScheduleCostRat c (dyadicScheduleRat c π) X ≤ 4 * permOrderCostRat c π X := by
  let Cr : MonotoneSubadditiveCost (Fin n) := {
    cost := fun S ↦ (c S : ℝ)
    cost_empty := by exact_mod_cast hc_empty
    cost_nonneg := fun S ↦ by exact_mod_cast hc_nonneg S
    cost_mono := fun hST ↦ by exact_mod_cast hc_mono hST
    cost_subadd := fun S T ↦ by exact_mod_cast hc_subadd S T
  }
  have hsched_eq : dyadicScheduleRat c π = dyadicSchedule Cr π := by
    cases n with
    | zero => rfl
    | succ m =>
      dsimp [dyadicScheduleRat, dyadicSchedule, dyadicBatchesRatFin, dyadicBatchesFin,
        MonotoneSubadditiveCost.pullback, Cr]
      have hzero_eq : ∀ inst : DecidablePred (fun i : Fin (m + 1) ↦ ((c ((finPrefix i).image π) : ℝ) ≤ 0)),
          (Finset.univ.filter fun i : Fin (m + 1) ↦ c ((finPrefix i).image π) ≤ 0) =
            @Finset.filter (Fin (m + 1)) (fun i ↦ ((c ((finPrefix i).image π) : ℝ) ≤ 0))
              inst Finset.univ := by
        intro inst
        ext i; simp only [Finset.mem_filter, Finset.mem_univ, true_and]
        exact_mod_cast Iff.rfl
      have hxNat_eq : (fun k : ℕ ↦ ((if hk : k < m + 1 then c ((finPrefix ⟨k, hk⟩).image π) else 0 : ℚ) : ℝ)) =
          (fun k : ℕ ↦ if hk : k < m + 1 then (c ((finPrefix ⟨k, hk⟩).image π) : ℝ) else 0) := by
        ext k; split_ifs <;> simp
      rw [hzero_eq _, dyadicRangesRatAux_eq_real, hxNat_eq]
  have hperm_cast : (permOrderCostRat c π X : ℝ) = permOrderCost Cr π X := rfl
  have hbatch_cast : ∀ Bs : List (Finset (Fin n)),
      (batchScheduleCostRat c Bs X : ℝ) = batchScheduleCost Cr Bs X := fun Bs ↦ by
    dsimp [batchScheduleCostRat, batchScheduleCost, Cr]
    induction testedBatchPrefix X Bs with
    | nil => simp
    | cons B tl ih => simp [ih]
  rcases thm7B_1_dyadic_four_bridge_dichotomy Cr π X with ⟨hval, hzero, hpos, hle⟩
  rw [← hsched_eq] at hval hzero hpos hle
  refine ⟨hval, fun hx0 ↦ ?_, fun hx_pos ↦ ?_, ?_⟩
  · have h1 : permOrderCost Cr π X = 0 := by rw [← hperm_cast, hx0]; simp
    have h2 := hzero h1
    rw [← hbatch_cast] at h2
    exact_mod_cast h2
  · have h1 : 0 < permOrderCost Cr π X := by rw [← hperm_cast]; exact_mod_cast hx_pos
    have h2 := hpos h1
    rw [← hbatch_cast, ← hperm_cast] at h2
    exact_mod_cast h2
  · rw [← hbatch_cast, ← hperm_cast] at hle
    exact_mod_cast hle

end AlayaFormal.Sequential
