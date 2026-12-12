module

public import Mathlib

@[expose] public section

namespace AlayaFormal.Stage4Reconstruction.ClosureInvestment

/-!
Finite prerequisite closure investment over a linearly ordered field. The executable
certificates specialize the same selector to ℚ. A horizon T uses only rounds
0,...,T-1 and states 0,...,T. The physical initial state is empty, including when
the inclusion-maximal zero-price minimizer contains free units.
-/

open Finset

variable {U : Type*}

def IsIdeal (prereq : U → Finset U) (S : Finset U) : Prop :=
  ∀ u ∈ S, prereq u ⊆ S

instance [Fintype U] [DecidableEq U] (prereq : U → Finset U) (S : Finset U) :
    Decidable (IsIdeal prereq S) :=
  inferInstanceAs (Decidable (∀ u ∈ S, prereq u ⊆ S))

@[simp] theorem empty_isIdeal (p : U → Finset U) : IsIdeal p ∅ := by
  simp [IsIdeal]

theorem union_isIdeal [DecidableEq U] {p : U → Finset U} {X Y : Finset U}
    (hX : IsIdeal p X) (hY : IsIdeal p Y) : IsIdeal p (X ∪ Y) := by
  intro u hu v hv
  rcases mem_union.mp hu with hu | hu
  · exact mem_union_left _ (hX u hu hv)
  · exact mem_union_right _ (hY u hu hv)

theorem inter_isIdeal [DecidableEq U] {p : U → Finset U} {X Y : Finset U}
    (hX : IsIdeal p X) (hY : IsIdeal p Y) : IsIdeal p (X ∩ Y) := by
  intro u hu v hv
  exact mem_inter.mpr ⟨hX u (mem_inter.mp hu).1 hv, hY u (mem_inter.mp hu).2 hv⟩

theorem biUnion_isIdeal [DecidableEq U] {ι : Type*} {p : U → Finset U} (s : Finset ι)
    (R : ι → Finset U) (h : ∀ i ∈ s, IsIdeal p (R i)) :
    IsIdeal p (s.biUnion R) := by
  intro u hu v hv
  obtain ⟨i, hi, hui⟩ := mem_biUnion.mp hu
  exact mem_biUnion.mpr ⟨i, hi, h i hi u hui hv⟩

section Costs

variable {K : Type} [Field K]

def price (w : U → K) (S : Finset U) : K := ∑ u ∈ S, w u

@[simp] theorem price_empty (w : U → K) : price w ∅ = 0 := by simp [price]

theorem price_modular [DecidableEq U] (w : U → K) (X Y : Finset U) :
    price w (X ∪ Y) + price w (X ∩ Y) = price w X + price w Y := by
  exact sum_union_inter

theorem price_nonneg [LinearOrder K] [IsStrictOrderedRing K]
    {w : U → K} (hw : ∀ u, 0 ≤ w u) (S : Finset U) :
    0 ≤ price w S := sum_nonneg (fun u _ => hw u)

theorem price_mono [LinearOrder K] [IsStrictOrderedRing K]
    {w : U → K} (hw : ∀ u, 0 ≤ w u) {X Y : Finset U}
    (h : X ⊆ Y) : price w X ≤ price w Y :=
  sum_le_sum_of_subset_of_nonneg h (fun u _ _ => hw u)

theorem price_add (a b : U → K) (S : Finset U) :
    price (fun u => a u + b u) S = price a S + price b S := by
  exact sum_add_distrib

theorem price_sdiff_inter [DecidableEq U] (w : U → K) (X Y : Finset U) :
    price w (X \ Y) + price w (X ∩ Y) = price w X := by
  have h : Disjoint (X \ Y) (X ∩ Y) := by
    apply disjoint_left.mpr
    intro u hu hv
    exact (mem_sdiff.mp hu).2 (mem_inter.mp hv).2
  unfold price
  rw [← sum_union h]
  congr 1
  ext u
  simp only [mem_union, mem_sdiff, mem_inter]
  tauto

/-- Install and terminal teardown are both part of the modular investment. -/
def b (install teardown : U → K) : Finset U → K :=
  price (fun u => install u + teardown u)

@[simp] theorem b_empty (install teardown : U → K) : b install teardown ∅ = 0 :=
  price_empty _

theorem b_modular [DecidableEq U] (install teardown : U → K) (X Y : Finset U) :
    b install teardown (X ∪ Y) + b install teardown (X ∩ Y) =
      b install teardown X + b install teardown Y := price_modular _ X Y

theorem b_monotone [LinearOrder K] [IsStrictOrderedRing K]
    {install teardown : U → K} (hi : ∀ u, 0 ≤ install u)
    (hd : ∀ u, 0 ≤ teardown u) : Monotone (b install teardown) :=
  fun _ _ h => price_mono (fun u => add_nonneg (hi u) (hd u)) h

section Order

variable [LinearOrder K]

def SubmodularOnIdeals [DecidableEq U] (p : U → Finset U) (g : Finset U → K) : Prop :=
  ∀ X Y, IsIdeal p X → IsIdeal p Y → g (X ∪ Y) + g (X ∩ Y) ≤ g X + g Y

def AntitoneOnIdeals (p : U → Finset U) (g : Finset U → K) : Prop :=
  ∀ X Y, IsIdeal p X → IsIdeal p Y → X ⊆ Y → g Y ≤ g X

instance [Fintype U] [DecidableEq U] (p : U → Finset U) (g : Finset U → K) :
    Decidable (SubmodularOnIdeals p g) :=
  inferInstanceAs (Decidable (∀ X Y, IsIdeal p X → IsIdeal p Y →
    g (X ∪ Y) + g (X ∩ Y) ≤ g X + g Y))

instance [Fintype U] [DecidableEq U] (p : U → Finset U) (g : Finset U → K) :
    Decidable (AntitoneOnIdeals p g) :=
  inferInstanceAs (Decidable (∀ X Y, IsIdeal p X → IsIdeal p Y → X ⊆ Y → g Y ≤ g X))

section FiniteOptimization

variable [Fintype U] [DecidableEq U]

def ideals (p : U → Finset U) : Finset (Finset U) :=
  univ.filter (IsIdeal p)

@[simp] theorem mem_ideals (p : U → Finset U) (S : Finset U) :
    S ∈ ideals p ↔ IsIdeal p S := by simp [ideals]

theorem ideals_nonempty (p : U → Finset U) : (ideals p).Nonempty :=
  ⟨∅, (mem_ideals p ∅).mpr (empty_isIdeal p)⟩

/-- Exhaustive finite minimization, with no choice in the executable selector. -/
def minimizers (p : U → Finset U) (g : Finset U → K) : Finset (Finset U) :=
  (ideals p).filter (fun S => ∀ R ∈ ideals p, g S ≤ g R)

omit [Field K] in
@[simp] theorem mem_minimizers (p : U → Finset U) (g : Finset U → K) (S : Finset U) :
    S ∈ minimizers p g ↔ IsIdeal p S ∧ ∀ R, IsIdeal p R → g S ≤ g R := by
  simp [minimizers]

omit [Field K] in
theorem minimizers_nonempty (p : U → Finset U) (g : Finset U → K) :
    (minimizers p g).Nonempty := by
  obtain ⟨S, hS, hm⟩ := (ideals p).exists_min_image g (ideals_nonempty p)
  exact ⟨S, (mem_minimizers p g S).mpr ⟨(mem_ideals p S).mp hS,
    fun R hR => hm R ((mem_ideals p R).mpr hR)⟩⟩

def maximalMinimizer (p : U → Finset U) (g : Finset U → K) : Finset U :=
  (minimizers p g).biUnion id

variable [IsStrictOrderedRing K]

theorem minimizers_union {p : U → Finset U} {g : Finset U → K}
    (hg : SubmodularOnIdeals p g) {X Y : Finset U}
    (hX : X ∈ minimizers p g) (hY : Y ∈ minimizers p g) :
    X ∪ Y ∈ minimizers p g := by
  obtain ⟨hXi, hXm⟩ := (mem_minimizers p g X).mp hX
  obtain ⟨hYi, hYm⟩ := (mem_minimizers p g Y).mp hY
  refine (mem_minimizers p g _).mpr ⟨union_isIdeal hXi hYi, ?_⟩
  intro R hR
  have hsub := hg X Y hXi hYi
  have hi := hXm (X ∩ Y) (inter_isIdeal hXi hYi)
  have hr := hYm R hR
  linarith

theorem maximalMinimizer_mem {p : U → Finset U} {g : Finset U → K}
    (hg : SubmodularOnIdeals p g) : maximalMinimizer p g ∈ minimizers p g := by
  have aux : ∀ (s : Finset (Finset U)), s.Nonempty →
      (∀ X ∈ s, X ∈ minimizers p g) → s.biUnion id ∈ minimizers p g := by
    intro s
    induction s using Finset.induction_on with
    | empty => simp
    | @insert X s hXs ih =>
      intro _ hs
      by_cases he : s.Nonempty
      · rw [biUnion_insert]
        exact minimizers_union hg (hs X (mem_insert_self _ _))
          (ih he (fun Y hY => hs Y (mem_insert_of_mem hY)))
      · have hz : s = ∅ := not_nonempty_iff_eq_empty.mp he
        subst s
        simpa using hs X (mem_singleton_self X)
  exact aux _ (minimizers_nonempty p g) (fun _ h => h)

theorem maximalMinimizer_isIdeal {p : U → Finset U} {g : Finset U → K}
    (hg : SubmodularOnIdeals p g) : IsIdeal p (maximalMinimizer p g) :=
  ((mem_minimizers p g _).mp (maximalMinimizer_mem hg)).1

theorem maximalMinimizer_le {p : U → Finset U} {g : Finset U → K}
    (hg : SubmodularOnIdeals p g) {S : Finset U} (hS : IsIdeal p S) :
    g (maximalMinimizer p g) ≤ g S :=
  ((mem_minimizers p g _).mp (maximalMinimizer_mem hg)).2 S hS

theorem maximalMinimizer_greatest {p : U → Finset U} {g : Finset U → K}
    (hg : SubmodularOnIdeals p g) {S : Finset U} (hS : IsIdeal p S)
    (heq : g S = g (maximalMinimizer p g)) : S ⊆ maximalMinimizer p g := by
  have hm : S ∈ minimizers p g := (mem_minimizers p g S).mpr
    ⟨hS, fun R hR => heq ▸ maximalMinimizer_le hg hR⟩
  intro u hu
  exact mem_biUnion.mpr ⟨S, hm, hu⟩

theorem maximalMinimizer_unique {p : U → Finset U} {g : Finset U → K}
    (hg : SubmodularOnIdeals p g) {S : Finset U} (hS : IsIdeal p S)
    (hm : ∀ R, IsIdeal p R → g S ≤ g R)
    (hmax : ∀ R, IsIdeal p R → g R = g S → R ⊆ S) :
    S = maximalMinimizer p g := by
  have he : g S = g (maximalMinimizer p g) :=
    le_antisymm (hm _ (maximalMinimizer_isIdeal hg)) (maximalMinimizer_le hg hS)
  exact Subset.antisymm (maximalMinimizer_greatest hg hS he)
    (hmax _ (maximalMinimizer_isIdeal hg) he.symm)

end FiniteOptimization

end Order

def F (w : U → K) (f : ℕ → Finset U → K) (t : ℕ) (S : Finset U) : K :=
  price w S + ∑ r ∈ range t, f r S

@[simp] theorem F_zero (w : U → K) (f : ℕ → Finset U → K) (S : Finset U) :
    F w f 0 S = price w S := by simp [F]

theorem F_succ (w : U → K) (f : ℕ → Finset U → K) (t : ℕ) (S : Finset U) :
    F w f (t + 1) S = F w f t S + f t S := by
  simp only [F, sum_range_succ]
  ring

theorem F_submodular [LinearOrder K] [IsStrictOrderedRing K] [DecidableEq U]
    {p : U → Finset U} (w : U → K) {f : ℕ → Finset U → K}
    (hf : ∀ t, SubmodularOnIdeals p (f t)) (t : ℕ) :
    SubmodularOnIdeals p (F w f t) := by
  intro X Y hX hY
  have hs := sum_le_sum (fun r (_ : r ∈ range t) => hf r X Y hX hY)
  have hb := price_modular w X Y
  simp only [sum_add_distrib] at hs
  unfold F
  linarith

structure Model (U : Type*) [Fintype U] [DecidableEq U] (K : Type := ℚ)
    [Field K] [LinearOrder K] where
  prereq : U → Finset U
  install : U → K
  teardown : U → K
  install_nonneg : ∀ u, 0 ≤ install u
  teardown_nonneg : ∀ u, 0 ≤ teardown u
  service : ℕ → Finset U → K
  service_nonneg : ∀ t S, IsIdeal prereq S → 0 ≤ service t S
  service_antitone : ∀ t, AntitoneOnIdeals prereq (service t)
  service_submodular : ∀ t, SubmodularOnIdeals prereq (service t)

namespace Model

variable [LinearOrder K] [IsStrictOrderedRing K] [Fintype U] [DecidableEq U] (M : Model U K)

def weight : U → K := fun u => M.install u + M.teardown u

theorem weight_nonneg (u : U) : 0 ≤ M.weight u :=
  add_nonneg (M.install_nonneg u) (M.teardown_nonneg u)

def envelope (t : ℕ) : Finset U → K := F M.weight M.service t

def selected (t : ℕ) : Finset U := maximalMinimizer M.prereq (M.envelope t)

def value (t : ℕ) : K := M.envelope t (M.selected t)

theorem envelope_submodular (t : ℕ) : SubmodularOnIdeals M.prereq (M.envelope t) :=
  F_submodular M.weight M.service_submodular t

theorem selected_isIdeal (t : ℕ) : IsIdeal M.prereq (M.selected t) :=
  maximalMinimizer_isIdeal (M.envelope_submodular t)

theorem value_le (t : ℕ) {S : Finset U} (hS : IsIdeal M.prereq S) :
    M.value t ≤ M.envelope t S := maximalMinimizer_le (M.envelope_submodular t) hS

theorem selected_greatest (t : ℕ) {S : Finset U} (hS : IsIdeal M.prereq S)
    (he : M.envelope t S = M.value t) : S ⊆ M.selected t :=
  maximalMinimizer_greatest (M.envelope_submodular t) hS he

@[simp] theorem value_zero : M.value 0 = 0 := by
  apply le_antisymm
  · simpa [envelope, F, price] using M.value_le 0 (empty_isIdeal M.prereq)
  · simpa [value, envelope] using price_nonneg M.weight_nonneg (M.selected 0)

theorem r1_monotone_installation_step (t : ℕ) : M.selected t ⊆ M.selected (t + 1) := by
  let X := M.selected t
  let Y := M.selected (t + 1)
  have hX := M.selected_isIdeal t
  have hY := M.selected_isIdeal (t + 1)
  have hU := union_isIdeal hX hY
  have hI := inter_isIdeal hX hY
  have hsub := M.envelope_submodular t X Y hX hY
  have hmin := M.value_le t hI
  have hservice := M.service_antitone t Y (X ∪ Y) hY hU subset_union_right
  have he : M.envelope (t + 1) (X ∪ Y) = M.value (t + 1) := by
    apply le_antisymm
    · change F M.weight M.service (t + 1) (X ∪ Y) ≤
        F M.weight M.service (t + 1) Y
      rw [F_succ, F_succ]
      change M.envelope t (X ∪ Y) + M.service t (X ∪ Y) ≤
        M.envelope t Y + M.service t Y
      change M.envelope t X ≤ M.envelope t (X ∩ Y) at hmin
      linarith
    · exact M.value_le (t + 1) hU
  exact subset_trans subset_union_left (M.selected_greatest (t + 1) hU he)

theorem r1_monotone_installation : Monotone M.selected := by
  exact monotone_nat_of_le_succ M.r1_monotone_installation_step

theorem service_le_value_increment (t : ℕ) :
    M.service t (M.selected (t + 1)) ≤ M.value (t + 1) - M.value t := by
  have h := M.value_le t (M.selected_isIdeal (t + 1))
  have he := F_succ M.weight M.service t (M.selected (t + 1))
  change M.value (t + 1) = M.envelope t (M.selected (t + 1)) +
    M.service t (M.selected (t + 1)) at he
  linarith

theorem service_sum_le_value (T : ℕ) :
    (∑ t ∈ range T, M.service t (M.selected (t + 1))) ≤ M.value T := by
  induction T with
  | zero => simp
  | succ T ih =>
    rw [sum_range_succ]
    have h := M.service_le_value_increment T
    linarith

def algCost (T : ℕ) : K :=
  price M.weight (M.selected T) + ∑ t ∈ range T, M.service t (M.selected (t + 1))

theorem r1_two_competitive_strengthened (T : ℕ) :
    M.algCost T ≤ 2 * M.value T - ∑ t ∈ range T, M.service t (M.selected T) := by
  have h := M.service_sum_le_value T
  have he : M.value T = price M.weight (M.selected T) +
      ∑ t ∈ range T, M.service t (M.selected T) := rfl
  unfold algCost
  linarith

theorem r1_two_competitive (T : ℕ) : M.algCost T ≤ 2 * M.value T := by
  have h := M.r1_two_competitive_strengthened T
  have hn : 0 ≤ ∑ t ∈ range T, M.service t (M.selected T) :=
    sum_nonneg (fun t _ => M.service_nonneg t _ (M.selected_isIdeal T))
  linarith

end Model

/-! Transition accounting is independent of submodularity and prerequisites. -/

section Transitions

variable [DecidableEq U]

def visitedUnion (R : ℕ → Finset U) (T : ℕ) : Finset U :=
  (range (T + 1)).biUnion R

@[simp] theorem visitedUnion_zero (R : ℕ → Finset U) : visitedUnion R 0 = R 0 := by
  simp [visitedUnion]

theorem visitedUnion_succ (R : ℕ → Finset U) (T : ℕ) :
    visitedUnion R (T + 1) = visitedUnion R T ∪ R (T + 1) := by
  simp only [visitedUnion, range_add_one, biUnion_insert]
  exact union_comm _ _

theorem state_subset_visitedUnion (R : ℕ → Finset U) {t T : ℕ} (ht : t ≤ T) :
    R t ⊆ visitedUnion R T := by
  intro u hu
  exact mem_biUnion.mpr ⟨t, mem_range.mpr (by omega), hu⟩

theorem visitedUnion_isIdeal {p : U → Finset U} (R : ℕ → Finset U) (T : ℕ)
    (h : ∀ t, t ≤ T → IsIdeal p (R t)) : IsIdeal p (visitedUnion R T) :=
  biUnion_isIdeal _ _ (fun t ht => h t (Nat.lt_succ_iff.mp (mem_range.mp ht)))

def addedCost (w : U → K) (R : ℕ → Finset U) (T : ℕ) : K :=
  ∑ t ∈ range T, price w (R (t + 1) \ R t)

def removedCost (w : U → K) (R : ℕ → Finset U) (T : ℕ) : K :=
  ∑ t ∈ range T, price w (R t \ R (t + 1))

theorem transition_balance (w : U → K) (X Y : Finset U) :
    price w (Y \ X) + price w X = price w Y + price w (X \ Y) := by
  have hX := price_sdiff_inter w X Y
  have hY := price_sdiff_inter w Y X
  rw [inter_comm Y X] at hY
  linear_combination hY - hX

theorem trajectory_balance (w : U → K) (R : ℕ → Finset U) (T : ℕ) :
    addedCost w R T + price w (R 0) = removedCost w R T + price w (R T) := by
  induction T with
  | zero => simp [addedCost, removedCost]
  | succ T ih =>
    have h := transition_balance w (R T) (R (T + 1))
    simp only [addedCost, removedCost, sum_range_succ] at *
    linear_combination ih + h

theorem price_union_sdiff (w : U → K) (X Y : Finset U) :
    price w (X ∪ Y) = price w X + price w (Y \ X) := by
  have h := price_modular w X Y
  have hY := price_sdiff_inter w Y X
  rw [inter_comm Y X] at hY
  linear_combination h - hY

theorem visited_price_le_added [LinearOrder K] [IsStrictOrderedRing K]
    {w : U → K} (hw : ∀ u, 0 ≤ w u)
    (R : ℕ → Finset U) (T : ℕ) :
    price w (visitedUnion R T) ≤ price w (R 0) + addedCost w R T := by
  induction T with
  | zero => simp [addedCost]
  | succ T ih =>
    rw [visitedUnion_succ, price_union_sdiff]
    have hsubset : R (T + 1) \ visitedUnion R T ⊆ R (T + 1) \ R T := by
      intro u hu
      obtain ⟨hu, hn⟩ := mem_sdiff.mp hu
      exact mem_sdiff.mpr ⟨hu, fun ht => hn (state_subset_visitedUnion R le_rfl ht)⟩
    have hm := price_mono hw hsubset
    simp only [addedCost, sum_range_succ] at *
    linarith

/-- Each visited unit has a genuine install edge, even for arbitrary churn. -/
theorem visited_has_install (R : ℕ → Finset U) (h0 : R 0 = ∅)
    (T : ℕ) {u : U} (hu : u ∈ visitedUnion R T) :
    ∃ t < T, u ∈ R (t + 1) \ R t := by
  induction T with
  | zero => simp [h0] at hu
  | succ T ih =>
    rw [visitedUnion_succ] at hu
    rcases mem_union.mp hu with hprev | hlast
    · obtain ⟨t, ht, hm⟩ := ih hprev
      exact ⟨t, by omega, hm⟩
    · by_cases hprev : u ∈ R T
      · obtain ⟨t, ht, hm⟩ := ih (state_subset_visitedUnion R le_rfl hprev)
        exact ⟨t, by omega, hm⟩
      · exact ⟨T, by omega, mem_sdiff.mpr ⟨hlast, hprev⟩⟩

/-- Every visit is eventually charged at a removal edge or at forced teardown. -/
theorem visited_has_teardown (R : ℕ → Finset U) (T : ℕ) {u : U}
    (hu : u ∈ visitedUnion R T) :
    (∃ t < T, u ∈ R t \ R (t + 1)) ∨ u ∈ R T := by
  induction T with
  | zero => exact Or.inr (by simpa using hu)
  | succ T ih =>
    rw [visitedUnion_succ] at hu
    rcases mem_union.mp hu with hprev | hlast
    · rcases ih hprev with ⟨t, ht, hm⟩ | hm
      · exact Or.inl ⟨t, by omega, hm⟩
      · by_cases hn : u ∈ R (T + 1)
        · exact Or.inr hn
        · exact Or.inl ⟨T, by omega, mem_sdiff.mpr ⟨hm, hn⟩⟩
    · exact Or.inr hlast

def ValidTrajectory (p : U → Finset U) (R : ℕ → Finset U) (T : ℕ) : Prop :=
  R 0 = ∅ ∧ ∀ t, t ≤ T → IsIdeal p (R t)

def offlineCost (install teardown : U → K) (f : ℕ → Finset U → K)
    (R : ℕ → Finset U) (T : ℕ) : K :=
  addedCost install R T + removedCost teardown R T + price teardown (R T) +
    ∑ t ∈ range T, f t (R (t + 1))

theorem offlineCost_ge_envelope [LinearOrder K] [IsStrictOrderedRing K] {p : U → Finset U}
    {install teardown : U → K} (hi : ∀ u, 0 ≤ install u)
    (hd : ∀ u, 0 ≤ teardown u) {f : ℕ → Finset U → K}
    (ha : ∀ t, AntitoneOnIdeals p (f t)) (R : ℕ → Finset U) (T : ℕ)
    (hR : ValidTrajectory p R T) :
    F (fun u => install u + teardown u) f T (visitedUnion R T) ≤
      offlineCost install teardown f R T := by
  have hI := visited_price_le_added hi R T
  have hD := visited_price_le_added hd R T
  have hbal := trajectory_balance teardown R T
  simp only [hR.1, price_empty, zero_add, add_zero] at hI hD hbal
  have hU := visitedUnion_isIdeal R T hR.2
  have hs : (∑ t ∈ range T, f t (visitedUnion R T)) ≤
      ∑ t ∈ range T, f t (R (t + 1)) := by
    apply sum_le_sum
    intro t ht
    have ht' : t + 1 ≤ T := Nat.succ_le_iff.mpr (mem_range.mp ht)
    exact ha t _ _ (hR.2 _ ht') hU (state_subset_visitedUnion R ht')
  unfold F offlineCost
  rw [price_add]
  linarith

def staticTrajectory (S : Finset U) (t : ℕ) : Finset U := if t = 0 then ∅ else S

omit [DecidableEq U] in
theorem staticTrajectory_valid {p : U → Finset U} {S : Finset U}
    (hS : IsIdeal p S) (T : ℕ) : ValidTrajectory p (staticTrajectory S) T := by
  refine ⟨by simp [staticTrajectory], ?_⟩
  intro t _
  by_cases ht : t = 0
  · simp [staticTrajectory, ht]
  · simpa [staticTrajectory, ht] using hS

theorem monotone_addedCost (w : U → K) (R : ℕ → Finset U)
    (hR : Monotone R) (T : ℕ) :
    addedCost w R T + price w (R 0) = price w (R T) := by
  have hzero : removedCost w R T = 0 := by
    apply sum_eq_zero
    intro t _
    rw [sdiff_eq_empty_iff_subset.mpr (hR (by omega)), price_empty]
  simpa [hzero] using trajectory_balance w R T

theorem monotone_offlineCost (install teardown : U → K)
    (f : ℕ → Finset U → K) (R : ℕ → Finset U) (T : ℕ)
    (hR : Monotone R) (h0 : R 0 = ∅) :
    offlineCost install teardown f R T =
      F (fun u => install u + teardown u) (fun t _ => f t (R (t + 1))) T (R T) := by
  have hi := monotone_addedCost install R hR T
  have hd := trajectory_balance teardown R T
  have ha := monotone_addedCost teardown R hR T
  simp only [h0, price_empty, add_zero] at hi hd ha
  unfold offlineCost F
  rw [price_add]
  linear_combination hi + ha - hd

omit [DecidableEq U] in
theorem staticTrajectory_monotone (S : Finset U) : Monotone (staticTrajectory S) := by
  intro x y hxy
  by_cases hx : x = 0
  · simp [staticTrajectory, hx]
  · have hy : y ≠ 0 := by omega
    simp [staticTrajectory, hx, hy]

theorem staticTrajectory_cost (install teardown : U → K)
    (f : ℕ → Finset U → K) (S : Finset U) {T : ℕ} (hT : 0 < T) :
    offlineCost install teardown f (staticTrajectory S) T =
      F (fun u => install u + teardown u) f T S := by
  rw [monotone_offlineCost install teardown f _ T (staticTrajectory_monotone S)
    (by simp [staticTrajectory])]
  simp [F, staticTrajectory, Nat.ne_of_gt hT]

namespace Model

variable [LinearOrder K] [IsStrictOrderedRing K] [Fintype U] (M : Model U K)

theorem r1_offline_opt_eq_static_envelope (T : ℕ) :
    (∀ R, ValidTrajectory M.prereq R T →
      M.value T ≤ M.envelope T (visitedUnion R T) ∧
      M.envelope T (visitedUnion R T) ≤ offlineCost M.install M.teardown M.service R T) ∧
    ∃ R, ValidTrajectory M.prereq R T ∧
      offlineCost M.install M.teardown M.service R T = M.value T := by
  constructor
  · intro R hR
    exact ⟨M.value_le T (visitedUnion_isIdeal R T hR.2),
      offlineCost_ge_envelope M.install_nonneg M.teardown_nonneg
        M.service_antitone R T hR⟩
  · refine ⟨staticTrajectory (M.selected T), staticTrajectory_valid (M.selected_isIdeal T) T, ?_⟩
    by_cases hT : T = 0
    · simp [hT, offlineCost, addedCost, removedCost, staticTrajectory]
    · exact staticTrajectory_cost _ _ _ _ (Nat.pos_of_ne_zero hT)

/-- Physical empty start; all subsequent states are the online maximal minimizers. -/
def onlineTrajectory (t : ℕ) : Finset U := if t = 0 then ∅ else M.selected t

theorem onlineTrajectory_monotone : Monotone M.onlineTrajectory := by
  intro x y hxy
  by_cases hx : x = 0
  · simp [onlineTrajectory, hx]
  · have hy : y ≠ 0 := by omega
    simpa [onlineTrajectory, hx, hy] using M.r1_monotone_installation hxy

theorem onlineTrajectory_valid (T : ℕ) : ValidTrajectory M.prereq M.onlineTrajectory T := by
  refine ⟨by simp [onlineTrajectory], ?_⟩
  intro t _
  by_cases ht : t = 0
  · simp [onlineTrajectory, ht]
  · simpa [onlineTrajectory, ht] using M.selected_isIdeal t

theorem online_no_midstream_teardown (t : ℕ) :
    M.onlineTrajectory t \ M.onlineTrajectory (t + 1) = ∅ :=
  sdiff_eq_empty_iff_subset.mpr (M.onlineTrajectory_monotone (by omega))

theorem online_install_unique {s t : ℕ} {u : U}
    (hs : u ∈ M.onlineTrajectory (s + 1) \ M.onlineTrajectory s)
    (ht : u ∈ M.onlineTrajectory (t + 1) \ M.onlineTrajectory t) : s = t := by
  by_contra hne
  rcases lt_or_gt_of_ne hne with hst | hts
  · exact (mem_sdiff.mp ht).2
      (M.onlineTrajectory_monotone (by omega) (mem_sdiff.mp hs).1)
  · exact (mem_sdiff.mp hs).2
      (M.onlineTrajectory_monotone (by omega) (mem_sdiff.mp ht).1)

theorem algCost_eq_moving_cost (T : ℕ) :
    M.algCost T = offlineCost M.install M.teardown M.service M.onlineTrajectory T := by
  rw [monotone_offlineCost _ _ _ _ _ M.onlineTrajectory_monotone
    (by simp [onlineTrajectory])]
  by_cases hT : T = 0
  · subst T
    have hzero := M.value_zero
    simpa [algCost, F, envelope, value, onlineTrajectory] using hzero
  · simp [algCost, F, onlineTrajectory, hT]
    rfl

theorem r1_two_competitive_against_moving (T : ℕ) (R : ℕ → Finset U)
    (hR : ValidTrajectory M.prereq R T) :
    M.algCost T ≤ 2 * offlineCost M.install M.teardown M.service R T := by
  obtain ⟨hV, hF⟩ := (M.r1_offline_opt_eq_static_envelope T).1 R hR
  have h := M.r1_two_competitive T
  linarith

end Model

theorem r6_empty_reset_intersection_tax (install teardown : U → K) (S R : Finset U) :
    (price teardown S + price install R) -
      (price teardown (S \ R) + price install (R \ S)) = b install teardown (S ∩ R) := by
  have hd := price_sdiff_inter teardown S R
  have hi := price_sdiff_inter install R S
  rw [inter_comm R S] at hi
  unfold b
  rw [price_add]
  linear_combination -hd - hi

/-! R4 compares frozen upper surrogates with a possibly nonsubmodular reality. -/

theorem r4_frozen_surrogate_two_rho_bound [LinearOrder K] [IsStrictOrderedRing K]
    [Fintype U] (M : Model U K)
    (install teardown : U → K) (f : ℕ → Finset U → K)
    (hi : ∀ u, 0 ≤ install u) (hd : ∀ u, 0 ≤ teardown u)
    (hf : ∀ t S, IsIdeal M.prereq S → 0 ≤ f t S)
    (ha : ∀ t, AntitoneOnIdeals M.prereq (f t))
    (ρ : K) (hρ : 1 ≤ ρ) (ε : ℕ → K)
    (hε : ∀ t, 0 ≤ ε t)
    (hprice : ∀ u, install u + teardown u ≤ M.weight u ∧
      M.weight u ≤ ρ * (install u + teardown u))
    (hsurrogate : ∀ t S, IsIdeal M.prereq S →
      f t S ≤ M.service t S ∧ M.service t S ≤ f t S + ε t)
    (T : ℕ) (R : ℕ → Finset U) (hR : ValidTrajectory M.prereq R T) :
    price (fun u => install u + teardown u) (M.selected T) +
        (∑ t ∈ range T, f t (M.selected (t + 1))) ≤
      2 * ρ * offlineCost install teardown f R T + 2 * ∑ t ∈ range T, ε t := by
  let W := visitedUnion R T
  have hW : IsIdeal M.prereq W := visitedUnion_isIdeal R T hR.2
  have hcost : price (fun u => install u + teardown u) (M.selected T) +
      (∑ t ∈ range T, f t (M.selected (t + 1))) ≤ M.algCost T := by
    apply add_le_add
    · exact sum_le_sum (fun u _ => (hprice u).1)
    · exact sum_le_sum (fun t _ => (hsurrogate t _ (M.selected_isIdeal (t + 1))).1)
  have hp : price M.weight W ≤ ρ * price (fun u => install u + teardown u) W := by
    calc
      price M.weight W ≤ ∑ u ∈ W, ρ * (install u + teardown u) :=
        sum_le_sum (fun u _ => (hprice u).2)
      _ = _ := by simp [price, mul_sum]
  have hs : (∑ t ∈ range T, M.service t W) ≤
      (∑ t ∈ range T, f t W) + ∑ t ∈ range T, ε t := by
    simpa only [sum_add_distrib] using
      sum_le_sum (fun t (_ : t ∈ range T) => (hsurrogate t W hW).2)
  have hn : 0 ≤ ∑ t ∈ range T, f t W := sum_nonneg (fun t _ => hf t W hW)
  have heps : 0 ≤ ∑ t ∈ range T, ε t := sum_nonneg (fun t _ => hε t)
  have hscale : (∑ t ∈ range T, f t W) ≤ ρ * ∑ t ∈ range T, f t W := by
    nlinarith
  have hV := M.value_le T hW
  have hreal := offlineCost_ge_envelope hi hd ha R T hR
  have hmul := mul_le_mul_of_nonneg_left hreal (show 0 ≤ ρ by linarith)
  have hbound := M.r1_two_competitive T
  change M.value T ≤ price M.weight W + ∑ t ∈ range T, M.service t W at hV
  change ρ * (price (fun u => install u + teardown u) W +
    ∑ t ∈ range T, f t W) ≤ ρ * offlineCost install teardown f R T at hmul
  linarith

/-- R4 over real prices. The proxy needs both shape conditions for R1. The true
service only needs nonnegativity and antitonicity on feasible states. -/
theorem r4_frozen_surrogate_two_rho_bound_real [Fintype U] (p : U → Finset U)
    (install teardown proxyWeight : U → ℝ) (f proxy : ℕ → Finset U → ℝ)
    (hi : ∀ u, 0 ≤ install u) (hd : ∀ u, 0 ≤ teardown u)
    (hf : ∀ t S, IsIdeal p S → 0 ≤ f t S)
    (ha : ∀ t, AntitoneOnIdeals p (f t))
    (hproxyAnti : ∀ t, AntitoneOnIdeals p (proxy t))
    (hproxySub : ∀ t, SubmodularOnIdeals p (proxy t))
    (ρ : ℝ) (hρ : 1 ≤ ρ) (ε : ℕ → ℝ) (hε : ∀ t, 0 ≤ ε t)
    (hprice : ∀ u, install u + teardown u ≤ proxyWeight u ∧
      proxyWeight u ≤ ρ * (install u + teardown u))
    (hsurrogate : ∀ t S, IsIdeal p S → f t S ≤ proxy t S ∧ proxy t S ≤ f t S + ε t)
    (T : ℕ) (R : ℕ → Finset U) (hR : ValidTrajectory p R T) :
    let S := fun t => maximalMinimizer p (F proxyWeight proxy t)
    price (fun u => install u + teardown u) (S T) + (∑ t ∈ range T, f t (S (t + 1))) ≤
      2 * ρ * offlineCost install teardown f R T + 2 * ∑ t ∈ range T, ε t := by
  -- Only the combined investment enters the surrogate selector.
  let M : Model U ℝ := {
    prereq := p
    install := proxyWeight
    teardown := fun _ => 0
    install_nonneg := fun u => (add_nonneg (hi u) (hd u)).trans (hprice u).1
    teardown_nonneg := fun _ => le_rfl
    service := proxy
    service_nonneg := fun t S hS => (hf t S hS).trans (hsurrogate t S hS).1
    service_antitone := hproxyAnti
    service_submodular := hproxySub }
  have hw : M.weight = proxyWeight := funext fun u => add_zero (proxyWeight u)
  have h := r4_frozen_surrogate_two_rho_bound M install teardown f hi hd hf ha ρ hρ ε hε
    (by rw [hw]; exact hprice) hsurrogate T R hR
  unfold Model.selected Model.envelope at h
  rw [hw] at h
  exact h

end Transitions

/-- With one free unit and true service zero, a submodular proxy within ε = 1
can make the greatest minimizer shrink. These are selector states, before the
physical initial state is set to ∅. -/
theorem r4_non_antitone_proxy_breaks_monotone_selection :
    let p : Fin 1 → Finset (Fin 1) := fun _ => ∅
    let f : Finset (Fin 1) → ℚ := fun _ => 0
    let proxy : Finset (Fin 1) → ℚ := fun S => if 0 ∈ S then 1 else 0
    let selected := fun t => maximalMinimizer p (F (fun _ => 0) (fun _ => proxy) t)
    AntitoneOnIdeals p f ∧ SubmodularOnIdeals p proxy ∧
    (∀ S, IsIdeal p S → 0 ≤ f S ∧ f S ≤ proxy S ∧ proxy S ≤ f S + 1) ∧
    ¬ AntitoneOnIdeals p proxy ∧
    selected 0 = {0} ∧ selected 1 = ∅ ∧ ¬ (selected 0 ⊆ selected 1) := by
  decide +kernel

section Normalization

variable [Fintype U] [DecidableEq U] [LinearOrder K]

/-- Taking the least proxy value on subideals is total since ∅ is always feasible. -/
def antitoneEnvelope (p : U → Finset U) (g : Finset U → K) (S : Finset U) : K :=
  (((ideals p).filter (· ⊆ S)).image g).min'
    ⟨g ∅, mem_image.mpr ⟨∅, mem_filter.mpr
      ⟨(mem_ideals p ∅).mpr (empty_isIdeal p), empty_subset _⟩, rfl⟩⟩

omit [Field K] in
theorem antitoneEnvelope_attained (p : U → Finset U) (g : Finset U → K) (S : Finset U) :
    ∃ T, IsIdeal p T ∧ T ⊆ S ∧ g T = antitoneEnvelope p g S := by
  have hm : antitoneEnvelope p g S ∈ ((ideals p).filter (· ⊆ S)).image g := min'_mem _ _
  obtain ⟨T, hT, he⟩ := mem_image.mp hm
  obtain ⟨hi, hs⟩ := mem_filter.mp hT
  exact ⟨T, (mem_ideals p T).mp hi, hs, he⟩

omit [Field K] in
theorem antitoneEnvelope_le {p : U → Finset U} (g : Finset U → K) {T S : Finset U}
    (hT : IsIdeal p T) (hTS : T ⊆ S) : antitoneEnvelope p g S ≤ g T :=
  min'_le _ _ (mem_image.mpr ⟨T, mem_filter.mpr ⟨(mem_ideals p T).mpr hT, hTS⟩, rfl⟩)

omit [Field K] in
theorem antitoneEnvelope_antitone (p : U → Finset U) (g : Finset U → K) :
    AntitoneOnIdeals p (antitoneEnvelope p g) := by
  intro X Y _ _ hXY
  obtain ⟨T, hi, hs, he⟩ := antitoneEnvelope_attained p g X
  exact (antitoneEnvelope_le g hi (subset_trans hs hXY)).trans_eq he

theorem antitoneEnvelope_sandwich {p : U → Finset U} {f g : Finset U → K} {ε : K}
    (ha : AntitoneOnIdeals p f)
    (hg : ∀ S, IsIdeal p S → f S ≤ g S ∧ g S ≤ f S + ε)
    (S : Finset U) (hS : IsIdeal p S) :
    f S ≤ antitoneEnvelope p g S ∧ antitoneEnvelope p g S ≤ f S + ε := by
  obtain ⟨T, hi, hs, he⟩ := antitoneEnvelope_attained p g S
  exact ⟨((ha T S hi hS hs).trans (hg T hi).1).trans_eq he,
    (antitoneEnvelope_le g hS (Subset.refl S)).trans (hg S hS).2⟩

/-- The union and intersection of attaining subideals are feasible competitors
for the two corresponding envelope terms. No antitonicity of g is needed. -/
theorem antitoneEnvelope_submodular [IsStrictOrderedRing K]
    {p : U → Finset U} {g : Finset U → K} (hg : SubmodularOnIdeals p g) :
    SubmodularOnIdeals p (antitoneEnvelope p g) := by
  intro X Y _ _
  obtain ⟨A, ha, hAX, ea⟩ := antitoneEnvelope_attained p g X
  obtain ⟨B, hb, hBY, eb⟩ := antitoneEnvelope_attained p g Y
  have hu : A ∪ B ⊆ X ∪ Y := union_subset
    (subset_trans hAX subset_union_left) (subset_trans hBY subset_union_right)
  have hi : A ∩ B ⊆ X ∩ Y := fun _ h =>
    mem_inter.mpr ⟨hAX (mem_inter.mp h).1, hBY (mem_inter.mp h).2⟩
  rw [← ea, ← eb]
  exact (add_le_add (antitoneEnvelope_le g (union_isIdeal ha hb) hu)
    (antitoneEnvelope_le g (inter_isIdeal ha hb) hi)).trans (hg A B ha hb)

end Normalization

def extendService {T : ℕ} (f : Fin T → Finset U → K) (t : ℕ) (S : Finset U) : K :=
  if h : t < T then f ⟨t, h⟩ S else 0

@[simp] theorem extendService_at {T : ℕ} (f : Fin T → Finset U → K)
    (t : Fin T) (S : Finset U) : extendService f t.val S = f t S := by
  simp [extendService, t.isLt]

/-- The finite-indexed envelope requested by the runtime-facing horizon API. -/
def finiteEnvelope {T : ℕ} (w : U → K) (f : Fin T → Finset U → K)
    (t : Fin (T + 1)) (S : Finset U) : K :=
  price w S + ∑ r : Fin t.val, f (Fin.castLE (Nat.le_of_lt_succ t.isLt) r) S

theorem finiteEnvelope_eq_F {T : ℕ} (w : U → K) (f : Fin T → Finset U → K)
    (t : Fin (T + 1)) (S : Finset U) :
    finiteEnvelope w f t S = F w (extendService f) t.val S := by
  unfold finiteEnvelope F
  rw [← Fin.sum_univ_eq_sum_range (fun r => extendService f r S) t.val]
  congr 1
  apply sum_congr rfl
  intro r _
  have hr : r.val < T := lt_of_lt_of_le r.isLt (Nat.le_of_lt_succ t.isLt)
  simp only [extendService, dite_eq_left hr]
  rfl

/-- Pad a finite moving trajectory by its terminal state; no extra costs enter
the horizon. This bridges the finite API to the induction-oriented accounting. -/
def extendTrajectory {T : ℕ} (R : Fin (T + 1) → Finset U) (t : ℕ) : Finset U :=
  R ⟨min t T, Nat.lt_succ_of_le (Nat.min_le_right t T)⟩

@[simp] theorem extendTrajectory_at {T : ℕ} (R : Fin (T + 1) → Finset U)
    (t : Fin (T + 1)) : extendTrajectory R t.val = R t := by
  simp [extendTrajectory, Nat.min_eq_left (Nat.le_of_lt_succ t.isLt)]

theorem finiteTrajectory_valid {T : ℕ} {p : U → Finset U}
    (R : Fin (T + 1) → Finset U) (h0 : R 0 = ∅)
    (hR : ∀ t, IsIdeal p (R t)) : ValidTrajectory p (extendTrajectory R) T := by
  refine ⟨?_, ?_⟩
  · simpa [extendTrajectory] using h0
  · intro t _
    exact hR _

def finiteOfflineCost [DecidableEq U] {T : ℕ} (install teardown : U → K)
    (f : Fin T → Finset U → K) (R : Fin (T + 1) → Finset U) : K :=
  offlineCost install teardown (extendService f) (extendTrajectory R) T

end Costs

/-! Finite, executable inputs and independent optimality certificates. -/

structure R1Input (n T : ℕ) where
  prereq : Fin n → Finset (Fin n)
  install : Fin n → ℚ
  teardown : Fin n → ℚ
  service : Fin T → Finset (Fin n) → ℚ

namespace R1Input

variable {n T : ℕ} (I : R1Input n T)

def weight (u : Fin n) : ℚ := I.install u + I.teardown u

def Valid : Prop :=
  (∀ u, 0 ≤ I.install u ∧ 0 ≤ I.teardown u) ∧
  (∀ t S, IsIdeal I.prereq S → 0 ≤ I.service t S) ∧
  (∀ t, AntitoneOnIdeals I.prereq (I.service t)) ∧
  (∀ t, SubmodularOnIdeals I.prereq (I.service t))

instance : Decidable I.Valid := by unfold Valid AntitoneOnIdeals SubmodularOnIdeals; infer_instance

def toModel (h : I.Valid) : Model (Fin n) where
  prereq := I.prereq
  install := I.install
  teardown := I.teardown
  install_nonneg u := (h.1 u).1
  teardown_nonneg u := (h.1 u).2
  service := extendService I.service
  service_nonneg t S hS := by
    unfold extendService
    split
    · exact h.2.1 _ S hS
    · exact le_rfl
  service_antitone t := by
    intro X Y hX hY hXY
    unfold extendService
    split
    · exact h.2.2.1 _ X Y hX hY hXY
    · exact le_rfl
  service_submodular t := by
    intro X Y hX hY
    unfold extendService
    split
    · exact h.2.2.2 _ X Y hX hY
    · norm_num

theorem finite_offline_lower_bound (hI : I.Valid)
    (R : Fin (T + 1) → Finset (Fin n)) (h0 : R 0 = ∅)
    (hR : ∀ t, IsIdeal I.prereq (R t)) :
    (I.toModel hI).value T ≤ finiteOfflineCost I.install I.teardown I.service R := by
  obtain ⟨hV, hF⟩ := ((I.toModel hI).r1_offline_opt_eq_static_envelope T).1
    (extendTrajectory R) (finiteTrajectory_valid R h0 hR)
  exact hV.trans hF

end R1Input

structure R1Certificate (n T : ℕ) where
  state : Fin (T + 1) → Finset (Fin n)

def buildR1Certificate {n T : ℕ} (I : R1Input n T) : R1Certificate n T where
  state t := maximalMinimizer I.prereq (F I.weight (extendService I.service) t.val)

/-- Casting each price and service to ℝ preserves all ties, hence also the
greatest minimizer computed by the rational certificate builder. -/
theorem buildR1Certificate_state_real {n T : ℕ} (I : R1Input n T) (t : Fin (T + 1)) :
    (buildR1Certificate I).state t = maximalMinimizer I.prereq
      (F (fun u => (I.install u : ℝ) + (I.teardown u : ℝ))
        (fun r S => Rat.cast (extendService I.service r S)) t.val) := by
  have hcast (S : Finset (Fin n)) :
      F (fun u => (I.install u : ℝ) + (I.teardown u : ℝ))
          (fun r R => Rat.cast (extendService I.service r R)) t.val S =
        Rat.cast (F I.weight (extendService I.service) t.val S) := by
    simp [F, price, R1Input.weight]
  apply congrArg (fun s : Finset (Finset (Fin n)) => s.biUnion id)
  ext S
  simp only [mem_minimizers, hcast, Rat.cast_le]

/-- Verify the mathematical optimality/maximality conditions, not builder equality. -/
def verifyR1Certificate {n T : ℕ} (I : R1Input n T) (C : R1Certificate n T) : Bool :=
  decide (I.Valid ∧ ∀ t : Fin (T + 1),
    IsIdeal I.prereq (C.state t) ∧
    (∀ S, IsIdeal I.prereq S →
      F I.weight (extendService I.service) t.val (C.state t) ≤
        F I.weight (extendService I.service) t.val S) ∧
    (∀ S, IsIdeal I.prereq S →
      F I.weight (extendService I.service) t.val S =
        F I.weight (extendService I.service) t.val (C.state t) → S ⊆ C.state t))

theorem buildR1Certificate_verified {n T : ℕ} (I : R1Input n T) (hI : I.Valid) :
    verifyR1Certificate I (buildR1Certificate I) = true := by
  apply decide_eq_true
  refine ⟨hI, ?_⟩
  intro t
  have hg := (I.toModel hI).envelope_submodular t.val
  exact ⟨maximalMinimizer_isIdeal hg, fun _ hS => maximalMinimizer_le hg hS,
    fun _ hS he => maximalMinimizer_greatest hg hS he⟩

theorem verifyR1Certificate_sound {n T : ℕ} (I : R1Input n T) (C : R1Certificate n T)
    (h : verifyR1Certificate I C = true) :
    ∃ hI : I.Valid,
      (∀ t, C.state t = (I.toModel hI).selected t.val) ∧
      (I.toModel hI).algCost T ≤ 2 * (I.toModel hI).value T := by
  have hv := of_decide_eq_true h
  obtain ⟨hI, hc⟩ := hv
  refine ⟨hI, ?_, (I.toModel hI).r1_two_competitive T⟩
  intro t
  obtain ⟨hi, hm, hx⟩ := hc t
  exact maximalMinimizer_unique ((I.toModel hI).envelope_submodular t.val) hi hm hx

def verifySubmodular {n : ℕ} (p : Fin n → Finset (Fin n))
    (g : Finset (Fin n) → ℚ) : Bool := decide (SubmodularOnIdeals p g)

/-! A two-unit prerequisite chain, with positive install and teardown prices. -/

def chainPrereq (u : Fin 2) : Finset (Fin 2) := if u = 1 then {0} else ∅

def chainService (S : Finset (Fin 2)) : ℚ := if 1 ∈ S then 0 else 1

def chainModel : Model (Fin 2) where
  prereq := chainPrereq
  install _ := 1 / 2
  teardown _ := 1 / 2
  install_nonneg _ := by norm_num
  teardown_nonneg _ := by norm_num
  service _ := chainService
  service_nonneg _ := by decide +kernel
  service_antitone _ := by decide +kernel
  service_submodular _ := by decide +kernel

def positiveInput : R1Input 2 3 where
  prereq := chainPrereq
  install _ := 1 / 2
  teardown _ := 1 / 2
  service _ := chainService

theorem positiveInput_valid : positiveInput.Valid := by decide +kernel

theorem positive_certificate_accepts :
    verifyR1Certificate positiveInput (buildR1Certificate positiveInput) = true := by decide +kernel

theorem positive_certificate_two_competitive :
    (positiveInput.toModel positiveInput_valid).algCost 3 ≤
      2 * (positiveInput.toModel positiveInput_valid).value 3 :=
  (positiveInput.toModel positiveInput_valid).r1_two_competitive 3

theorem positive_witness_nondegenerate :
    chainPrereq 1 = {0} ∧ chainPrereq 0 = ∅ ∧
      (∀ u, 0 < positiveInput.install u ∧ 0 < positiveInput.teardown u) ∧
      (buildR1Certificate positiveInput).state ⟨1, by omega⟩ = ∅ ∧
      (buildR1Certificate positiveInput).state ⟨2, by omega⟩ = univ := by decide +kernel

def invalidCertificate : R1Certificate 2 3 where state _ := ∅

theorem invalid_certificate_rejected : verifyR1Certificate positiveInput invalidCertificate = false := by
  decide +kernel

/-- Delay installation only at the tie. At prefix 3 the empty state is strictly worse. -/
def maximalityOnlyInvalidCertificate : R1Certificate 2 3 where
  state t := if t = 2 then ∅ else (buildR1Certificate positiveInput).state t

theorem maximality_only_invalid_certificate_optimal :
    positiveInput.Valid ∧ Monotone maximalityOnlyInvalidCertificate.state ∧
    (∀ t : Fin 4, maximalityOnlyInvalidCertificate.state t ∈
      minimizers positiveInput.prereq
        (F positiveInput.weight (extendService positiveInput.service) t.val)) ∧
    (∀ t : Fin 4, t ≠ 2 → maximalityOnlyInvalidCertificate.state t =
      (buildR1Certificate positiveInput).state t) ∧
    maximalityOnlyInvalidCertificate.state 2 ⊂ (buildR1Certificate positiveInput).state 2 ∧
    F positiveInput.weight (extendService positiveInput.service) 2
        ((buildR1Certificate positiveInput).state 2) =
      F positiveInput.weight (extendService positiveInput.service) 2
        (maximalityOnlyInvalidCertificate.state 2) := by
  refine ⟨positiveInput_valid, ?_, ?_, ?_, ?_, ?_⟩
  · change ∀ a b : Fin 4, a ≤ b →
      maximalityOnlyInvalidCertificate.state a ⊆ maximalityOnlyInvalidCertificate.state b
    decide +kernel
  · decide +kernel
  · intro t ht
    simp [maximalityOnlyInvalidCertificate, ht]
  · decide +kernel
  · decide +kernel

theorem maximality_only_invalid_certificate_rejected :
    verifyR1Certificate positiveInput maximalityOnlyInvalidCertificate = false := by
  decide +kernel

theorem chain_selected_zero : chainModel.selected 0 = ∅ := by decide +kernel

theorem chain_selected_one : chainModel.selected 1 = ∅ := by decide +kernel

theorem chain_selected_two : chainModel.selected 2 = univ := by decide +kernel

theorem chain_selected_of_two_le {T : ℕ} (hT : 2 ≤ T) : chainModel.selected T = univ := by
  apply Subset.antisymm (subset_univ _)
  rw [← chain_selected_two]
  exact chainModel.r1_monotone_installation hT

theorem chain_value_of_two_le {T : ℕ} (hT : 2 ≤ T) : chainModel.value T = 2 := by
  unfold Model.value Model.envelope F
  rw [chain_selected_of_two_le hT]
  have hp : price chainModel.weight univ = 2 := by decide +kernel
  rw [hp]
  have hz : ∀ t, chainModel.service t univ = 0 := by intro t; rfl
  simp only [hz, sum_const_zero, add_zero]

theorem chain_algCost_add_two (n : ℕ) : chainModel.algCost (n + 2) = 3 := by
  induction n with
  | zero => decide +kernel
  | succ n ih =>
    have hS : chainModel.selected (n + 2) = univ := chain_selected_of_two_le (by omega)
    have hS' : chainModel.selected (n + 1 + 2) = univ := chain_selected_of_two_le (by omega)
    have hs : chainModel.service (n + 2) (chainModel.selected (n + 2 + 1)) = 0 := by
      rw [chain_selected_of_two_le (by omega)]
      rfl
    unfold Model.algCost at *
    rw [hS] at ih
    rw [hS', show n + 1 + 2 = (n + 2) + 1 by omega, sum_range_succ, hs]
    linarith

/-- The adjacent rule only upgrades after a strictly positive adjacent saving. -/
def adjacentLeaseState : ℕ → Finset (Fin 2)
  | 0 => ∅
  | t + 1 => if 0 < chainService (adjacentLeaseState t) - chainService {0}
      then {0} else adjacentLeaseState t

theorem adjacentLeaseState_empty (t : ℕ) : adjacentLeaseState t = ∅ := by
  induction t with
  | zero => rfl
  | succ t ih => simp [adjacentLeaseState, ih, chainService]

def adjacentLeaseCost (T : ℕ) : ℚ :=
  ∑ t ∈ range T, chainService (adjacentLeaseState (t + 1))

/-- Under pre-service selection the exact R1 cost is 3. The manuscript's
`1+1+2=4` charges round 2 before using its already-selected minimizer. Its
2-competitive upper bound remains true, but that asserted equality does not. -/
theorem c94a_zero_intermediate_gain_stalls_adjacent_lease (T : ℕ) (hT : 2 ≤ T) :
    chainService ∅ - chainService {0} = 0 ∧
    adjacentLeaseState T = ∅ ∧ adjacentLeaseCost T = (T : ℚ) ∧
    chainModel.value T = 2 ∧ chainModel.selected 2 = univ ∧
    chainModel.algCost T = 3 ∧ chainModel.algCost T ≤ 2 * chainModel.value T := by
  have hn : T = (T - 2) + 2 := by omega
  refine ⟨by decide +kernel, adjacentLeaseState_empty T, ?_, chain_value_of_two_le hT,
    chain_selected_two, ?_, chainModel.r1_two_competitive T⟩
  · simp [adjacentLeaseCost, adjacentLeaseState_empty, chainService]
  · rw [hn]
    exact chain_algCost_add_two _

def independentPrereq (_ : Fin 2) : Finset (Fin 2) := ∅

def orDemand (S : Finset (Fin 2)) : ℚ := if 0 ∉ S ∧ 1 ∉ S then 1 else 0

theorem c94b_or_demand_not_submodular :
    orDemand ({0} : Finset (Fin 2)) + orDemand {1} = 0 ∧
    orDemand (({0} : Finset (Fin 2)) ∪ {1}) +
      orDemand (({0} : Finset (Fin 2)) ∩ {1}) = 1 ∧
    ¬ SubmodularOnIdeals independentPrereq orDemand ∧
    verifySubmodular independentPrereq orDemand = false := by decide +kernel

theorem c94b_hard_capacity_breaks_union_feasibility :
    IsIdeal independentPrereq ({0} : Finset (Fin 2)) ∧
    IsIdeal independentPrereq ({1} : Finset (Fin 2)) ∧
    ({0} : Finset (Fin 2)).card ≤ 1 ∧ ({1} : Finset (Fin 2)).card ≤ 1 ∧
    (({0} : Finset (Fin 2)) ∪ {1}).card = 2 ∧
    ¬ (({0} : Finset (Fin 2)) ∪ {1}).card ≤ 1 := by decide +kernel

end AlayaFormal.Stage4Reconstruction.ClosureInvestment
