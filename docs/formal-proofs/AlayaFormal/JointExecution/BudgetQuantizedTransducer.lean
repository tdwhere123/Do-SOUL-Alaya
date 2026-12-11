module

public import Mathlib.Data.Rat.Floor
public import Mathlib.Data.Finset.Lattice.Fold
public import Mathlib.Data.Fintype.Pi
public import Mathlib.Data.Fintype.Sum
public import Mathlib.Data.Fintype.Prod
public import Mathlib.Data.Fintype.Powerset
public import Mathlib.Order.WithBot
public import Mathlib.Tactic

@[expose] public section

/-!
# Observation-consistent bounded execution and two-sided budget grids

Volume I §5.3, (8.7a)–(8.7d), Volume III §I.8(4), C81 and C82(b).
Every action, including discovery and exit, consumes one unit of the horizon.
Public configurations contain no remaining budget. A policy chooses an action
before receiving its outcome; it has no argument containing the hidden mode.
-/

namespace AlayaFormal.JointExecution.BudgetQuantized

open scoped BigOperators

abbrev InfoState (Z Θ : Type) := {x : Z × Finset Θ // x.2.Nonempty}

section BeliefUpdate

variable {Z Θ A Y : Type} [Fintype Θ] [DecidableEq Θ]

/-- The support equation prevents unsupported observations from creating beliefs. -/
structure PaidDiscoveryTransducer (Z Θ A Y : Type) [Fintype Θ] [DecidableEq Θ] where
  transition : Θ → Z → A → Y → Θ → Prop
  publicUpdate : Z → A → Y → Z
  support : InfoState Z Θ → A → Finset Y
  support_nonempty : ∀ x a, (support x a).Nonempty
  support_iff : ∀ x a y, y ∈ support x a ↔
    ∃ θ ∈ x.val.2, ∃ θ', transition θ x.val.1 a y θ'

noncomputable def updatedBelief (D : PaidDiscoveryTransducer Z Θ A Y)
    (x : InfoState Z Θ) (a : A) (y : Y) : Finset Θ := by
  classical
  exact Finset.univ.filter fun θ' ↦ ∃ θ ∈ x.val.2, D.transition θ x.val.1 a y θ'

theorem updatedBelief_nonempty (D : PaidDiscoveryTransducer Z Θ A Y)
    (x : InfoState Z Θ) (a : A) (y : Y) (hy : y ∈ D.support x a) :
    (updatedBelief D x a y).Nonempty := by
  classical
  obtain ⟨θ, hθ, θ', ht⟩ := (D.support_iff x a y).mp hy
  exact ⟨θ', Finset.mem_filter.mpr ⟨Finset.mem_univ _, θ, hθ, ht⟩⟩

/-- Equation (8.7a); the proof argument is only support membership. -/
noncomputable def unifiedUpdate (D : PaidDiscoveryTransducer Z Θ A Y)
    (x : InfoState Z Θ) (a : A) (y : Y) (hy : y ∈ D.support x a) : InfoState Z Θ :=
  ⟨(D.publicUpdate x.val.1 a y, updatedBelief D x a y),
    updatedBelief_nonempty D x a y hy⟩

theorem eq8_7a_unified_belief_config_update (D : PaidDiscoveryTransducer Z Θ A Y)
    (x : InfoState Z Θ) (a : A) (y : Y) (hy : y ∈ D.support x a) :
    (unifiedUpdate D x a y hy).val.1 = D.publicUpdate x.val.1 a y ∧
    ∀ θ', θ' ∈ (unifiedUpdate D x a y hy).val.2 ↔
      ∃ θ ∈ x.val.2, D.transition θ x.val.1 a y θ' := by
  classical
  exact ⟨rfl, fun θ' ↦ by simp [unifiedUpdate, updatedBelief]⟩

end BeliefUpdate

/-- Budget-separable execution data. The state has no budget argument. -/
structure ExecutionModel (X A Y : Type) (p : ℕ) where
  support : X → A → Finset Y
  support_nonempty : ∀ x a, (support x a).Nonempty
  next : X → A → Y → X
  enabled : X → A → Prop
  cost : X → A → Y → Fin p → ℚ
  cost_nonneg : ∀ x a y i, 0 ≤ cost x a y i
  peak : X → A → Y → ℚ
  capacity : ℚ
  terminal : X → Prop
  loss : X → ℚ

/-- Instantiation at the unified information state. The off-support totalization
is never inspected by legality, the frontier, or a budget table. -/
noncomputable def PaidDiscoveryTransducer.executionModel
    {Z Θ A Y : Type} [Fintype Θ] [DecidableEq Θ] {p : ℕ}
    (D : PaidDiscoveryTransducer Z Θ A Y)
    (enabled : InfoState Z Θ → A → Prop)
    (cost : InfoState Z Θ → A → Y → Fin p → ℚ)
    (cost_nonneg : ∀ x a y i, 0 ≤ cost x a y i)
    (peak : InfoState Z Θ → A → Y → ℚ) (capacity : ℚ)
    (terminal : InfoState Z Θ → Prop) (loss : InfoState Z Θ → ℚ) :
    ExecutionModel (InfoState Z Θ) A Y p := by
  classical
  exact {
    support := D.support
    support_nonempty := D.support_nonempty
    next := fun x a y ↦ if hy : y ∈ D.support x a then unifiedUpdate D x a y hy else x
    enabled := enabled
    cost := cost
    cost_nonneg := cost_nonneg
    peak := peak
    capacity := capacity
    terminal := terminal
    loss := loss }

/-- Finite observation trees, with early stopping and a counted action at every node. -/
def CausalPolicy (A Y : Type) : ℕ → Type
  | 0 => Unit
  | h + 1 => Unit ⊕ (A × (Y → CausalPolicy A Y h))

noncomputable instance {A Y : Type} [Fintype A] [Fintype Y] (h : ℕ) :
    Fintype (CausalPolicy A Y h) := by
  classical
  induction h with
  | zero => exact inferInstanceAs (Fintype Unit)
  | succ h ih =>
    letI : Fintype (CausalPolicy A Y h) := ih
    exact inferInstanceAs (Fintype (Unit ⊕ (A × (Y → CausalPolicy A Y h))))

def stopPolicy {A Y : Type} : (h : ℕ) → CausalPolicy A Y h
  | 0 => ()
  | _ + 1 => Sum.inl ()

abbrev ResourceLoss (p : ℕ) := (Fin p → ℚ) × ℚ

section Policies

variable {X A Y : Type} {p : ℕ} (E : ExecutionModel X A Y p)

/-- Stopping at zero is legal only at an actual terminal. Peak checks use physical units. -/
def Legal : (h : ℕ) → X → CausalPolicy A Y h → Prop
  | 0, x, _ => E.terminal x
  | _ + 1, x, Sum.inl _ => E.terminal x
  | h + 1, x, Sum.inr (a, k) =>
    ¬ E.terminal x ∧ E.enabled x a ∧
      ∀ y ∈ E.support x a, E.peak x a y ≤ E.capacity ∧ Legal h (E.next x a y) (k y)

/-- Exact worst resource and terminal loss, with arbitrary charges on the same execution tree. -/
noncomputable def policyPoint (d : X → A → Y → Fin p → ℚ) :
    (h : ℕ) → X → CausalPolicy A Y h → ResourceLoss p
  | 0, x, _ => (0, E.loss x)
  | _ + 1, x, Sum.inl _ => (0, E.loss x)
  | h + 1, x, Sum.inr (a, k) =>
    (fun i ↦ (E.support x a).sup' (E.support_nonempty x a)
      (fun y ↦ d x a y i + (policyPoint d h (E.next x a y) (k y)).1 i),
    (E.support x a).sup' (E.support_nonempty x a)
      (fun y ↦ (policyPoint d h (E.next x a y) (k y)).2))

theorem eq8_7b_policyPoint (h : ℕ) (x : X) (a : A)
    (k : Y → CausalPolicy A Y h) :
    policyPoint E E.cost (h + 1) x (Sum.inr (a, k)) =
      (fun i ↦ (E.support x a).sup' (E.support_nonempty x a)
        (fun y ↦ E.cost x a y i + (policyPoint E E.cost h (E.next x a y) (k y)).1 i),
      (E.support x a).sup' (E.support_nonempty x a)
        (fun y ↦ (policyPoint E E.cost h (E.next x a y) (k y)).2)) := rfl

theorem combine_mono (d : X → A → Y → Fin p → ℚ)
    (h : ℕ) (x : X) (a : A) (k k' : Y → CausalPolicy A Y h)
    (hk : ∀ y ∈ E.support x a,
      policyPoint E d h (E.next x a y) (k' y) ≤
        policyPoint E d h (E.next x a y) (k y)) :
    policyPoint E d (h + 1) x (Sum.inr (a, k')) ≤
      policyPoint E d (h + 1) x (Sum.inr (a, k)) := by
  dsimp only [policyPoint]
  constructor
  · intro i
    exact Finset.sup'_le (E.support_nonempty x a) _ fun y hy ↦
      (add_le_add le_rfl ((hk y hy).1 i)).trans (Finset.le_sup'
        (fun y ↦ d x a y i + (policyPoint E d h (E.next x a y) (k y)).1 i) hy)
  · exact Finset.sup'_le (E.support_nonempty x a) _ fun y hy ↦
      (hk y hy).2.trans (Finset.le_sup'
        (fun y ↦ (policyPoint E d h (E.next x a y) (k y)).2) hy)

theorem policy_loss_independent (d e : X → A → Y → Fin p → ℚ)
    (h : ℕ) (x : X) (π : CausalPolicy A Y h) :
    (policyPoint E d h x π).2 = (policyPoint E e h x π).2 := by
  induction h generalizing x with
  | zero => rfl
  | succ h ih =>
    cases π with
    | inl _ => rfl
    | inr ak =>
      dsimp only [policyPoint]
      congr 1
      funext y
      exact ih _ _

theorem policy_resource_scaled (d : X → A → Y → Fin p → ℚ)
    (δ : ℚ) (hδ : 0 ≤ δ) (h : ℕ) (x : X) (π : CausalPolicy A Y h) (i : Fin p) :
    (policyPoint E (fun x a y i ↦ δ * d x a y i) h x π).1 i =
      δ * (policyPoint E d h x π).1 i := by
  induction h generalizing x with
  | zero => simp [policyPoint]
  | succ h ih =>
    cases π with
    | inl _ => simp [policyPoint]
    | inr ak =>
      rcases ak with ⟨a, k⟩
      dsimp only [policyPoint]
      have he : (fun y ↦ δ * d x a y i +
          (policyPoint E (fun x a y i ↦ δ * d x a y i) h (E.next x a y) (k y)).1 i) =
          (fun y ↦ δ * (d x a y i + (policyPoint E d h (E.next x a y) (k y)).1 i)) := by
        funext y
        rw [ih]
        ring
      rw [he]
      apply le_antisymm
      · apply Finset.sup'_le (E.support_nonempty x a)
        intro y hy
        exact mul_le_mul_of_nonneg_left (Finset.le_sup'
          (fun y ↦ d x a y i + (policyPoint E d h (E.next x a y) (k y)).1 i) hy) hδ
      · obtain ⟨y, hy, hm⟩ := Finset.exists_mem_eq_sup' (E.support_nonempty x a)
          (fun y ↦ d x a y i + (policyPoint E d h (E.next x a y) (k y)).1 i)
        rw [hm]
        exact Finset.le_sup'
          (fun y ↦ δ * (d x a y i + (policyPoint E d h (E.next x a y) (k y)).1 i)) hy

end Policies

section Pareto

variable {P : Type} [PartialOrder P]

/-- Coordinatewise minimization, retaining equal points exactly once. -/
noncomputable def paretoPrune (s : Finset P) : Finset P := by
  classical
  exact s.filter fun v ↦ ∀ w ∈ s, w ≤ v → v ≤ w

theorem mem_paretoPrune {s : Finset P} {v : P} :
    v ∈ paretoPrune s ↔ v ∈ s ∧ ∀ w ∈ s, w ≤ v → v ≤ w := by
  classical
  simp [paretoPrune]

theorem paretoPrune_cover_below (s : Finset P) (v : P) (hv : ∃ w ∈ s, w ≤ v) :
    ∃ w ∈ paretoPrune s, w ≤ v := by
  classical
  induction s using Finset.induction_on generalizing v with
  | empty => simp at hv
  | @insert a s ha ih =>
    by_cases hs : ∃ w ∈ s, w ≤ v
    · obtain ⟨w, hw, hwv⟩ := ih v hs
      obtain ⟨hws, hmin⟩ := mem_paretoPrune.mp hw
      by_cases haw : a ≤ w
      · refine ⟨a, mem_paretoPrune.mpr ⟨Finset.mem_insert_self _ _, ?_⟩, haw.trans hwv⟩
        intro b hb hba
        rcases Finset.mem_insert.mp hb with rfl | hb
        · exact le_rfl
        · exact haw.trans (hmin b hb (hba.trans haw))
      · refine ⟨w, mem_paretoPrune.mpr ⟨Finset.mem_insert_of_mem hws, ?_⟩, hwv⟩
        intro b hb hbw
        rcases Finset.mem_insert.mp hb with rfl | hb
        · exact (haw hbw).elim
        · exact hmin b hb hbw
    · obtain ⟨w, hw, hwv⟩ := hv
      have hwa : w = a := by
        rcases Finset.mem_insert.mp hw with h | h
        · exact h
        · exact (hs ⟨w, h, hwv⟩).elim
      subst w
      refine ⟨a, mem_paretoPrune.mpr ⟨Finset.mem_insert_self _ _, ?_⟩, hwv⟩
      intro b hb hba
      rcases Finset.mem_insert.mp hb with rfl | hb
      · exact le_rfl
      · exact (hs ⟨b, hb, hba.trans hwv⟩).elim

theorem paretoPrune_cover (s : Finset P) (v : P) (hv : v ∈ s) :
    ∃ w ∈ paretoPrune s, w ≤ v :=
  paretoPrune_cover_below s v ⟨v, hv, le_rfl⟩

theorem paretoPrune_antichain (s : Finset P) {v w : P}
    (hv : v ∈ paretoPrune s) (hw : w ∈ paretoPrune s) (hne : v ≠ w) :
    ¬ v ≤ w ∧ ¬ w ≤ v := by
  obtain ⟨hvs, hvm⟩ := mem_paretoPrune.mp hv
  obtain ⟨hws, hwm⟩ := mem_paretoPrune.mp hw
  exact ⟨fun h ↦ hne (le_antisymm h (hwm v hvs h)),
    fun h ↦ hne (le_antisymm (hvm w hws h) h)⟩

end Pareto

section Frontier

variable {X A Y : Type} {p : ℕ} [Fintype A] [Fintype Y]
variable (E : ExecutionModel X A Y p)

noncomputable def legalPolicies (h : ℕ) (x : X) : Finset (CausalPolicy A Y h) := by
  classical
  exact Finset.univ.filter (Legal E h x)

/-- The finite candidate set combines only previously retained successor points.
The tree representation also fixes harmless off-support continuations. -/
noncomputable def frontier : (h : ℕ) → X → Finset (ResourceLoss p)
  | 0, x => paretoPrune ((legalPolicies E 0 x).image (policyPoint E E.cost 0 x))
  | h + 1, x => by
    classical
    exact paretoPrune (((legalPolicies E (h + 1) x).filter fun π ↦
      match π with
      | Sum.inl _ => True
      | Sum.inr (a, k) => ∀ y ∈ E.support x a,
        policyPoint E E.cost h (E.next x a y) (k y) ∈ frontier h (E.next x a y)).image
      (policyPoint E E.cost (h + 1) x))

theorem frontier_sound (h : ℕ) (x : X) (v : ResourceLoss p)
    (hv : v ∈ frontier E h x) :
    ∃ π, Legal E h x π ∧ policyPoint E E.cost h x π = v := by
  classical
  cases h with
  | zero =>
    obtain ⟨π, hπ, hp⟩ := Finset.mem_image.mp (mem_paretoPrune.mp hv).1
    exact ⟨π, (Finset.mem_filter.mp hπ).2, hp⟩
  | succ h =>
    obtain ⟨π, hπ, hp⟩ := Finset.mem_image.mp (mem_paretoPrune.mp hv).1
    exact ⟨π, (Finset.mem_filter.mp (Finset.mem_filter.mp hπ).1).2, hp⟩

theorem frontier_complete (h : ℕ) (x : X) (π : CausalPolicy A Y h)
    (hπ : Legal E h x π) :
    ∃ v ∈ frontier E h x, v ≤ policyPoint E E.cost h x π := by
  classical
  induction h generalizing x with
  | zero =>
    exact paretoPrune_cover _ _
      (Finset.mem_image.mpr ⟨π, Finset.mem_filter.mpr ⟨Finset.mem_univ _, hπ⟩, rfl⟩)
  | succ h ih =>
    suffices ∃ ρ, ρ ∈ (legalPolicies E (h + 1) x).filter (fun σ ↦
        match σ with
        | Sum.inl _ => True
        | Sum.inr (a, k) => ∀ y ∈ E.support x a,
          policyPoint E E.cost h (E.next x a y) (k y) ∈ frontier E h (E.next x a y)) ∧
        policyPoint E E.cost (h + 1) x ρ ≤ policyPoint E E.cost (h + 1) x π by
      obtain ⟨ρ, hρ, hle⟩ := this
      have hmem := Finset.mem_image_of_mem (policyPoint E E.cost (h + 1) x) hρ
      obtain ⟨v, hv, hvρ⟩ := paretoPrune_cover _ _ hmem
      exact ⟨v, hv, hvρ.trans hle⟩
    cases π with
    | inl u =>
      exact ⟨Sum.inl u, Finset.mem_filter.mpr
        ⟨Finset.mem_filter.mpr ⟨Finset.mem_univ _, hπ⟩, trivial⟩, le_rfl⟩
    | inr ak =>
      rcases ak with ⟨a, k⟩
      have branch : ∀ y, ∃ ρ : CausalPolicy A Y h,
          y ∈ E.support x a → Legal E h (E.next x a y) ρ ∧
          policyPoint E E.cost h (E.next x a y) ρ ∈ frontier E h (E.next x a y) ∧
          policyPoint E E.cost h (E.next x a y) ρ ≤
            policyPoint E E.cost h (E.next x a y) (k y) := by
        intro y
        by_cases hy : y ∈ E.support x a
        · obtain ⟨v, hv, hle⟩ := ih (E.next x a y) (k y) (hπ.2.2 y hy).2
          obtain ⟨ρ, hρ, he⟩ := frontier_sound E h (E.next x a y) v hv
          exact ⟨ρ, fun _ ↦ ⟨hρ, he ▸ hv, he ▸ hle⟩⟩
        · exact ⟨stopPolicy h, fun hy' ↦ (hy hy').elim⟩
      choose k' hk' using branch
      refine ⟨Sum.inr (a, k'), Finset.mem_filter.mpr ⟨?_, ?_⟩, ?_⟩
      · exact Finset.mem_filter.mpr ⟨Finset.mem_univ _, hπ.1, hπ.2.1,
          fun y hy ↦ ⟨(hπ.2.2 y hy).1, (hk' y hy).1⟩⟩
      · exact fun y hy ↦ (hk' y hy).2.1
      · exact combine_mono E E.cost h x a k k' fun y hy ↦ (hk' y hy).2.2

/-- J4: soundness, domination completeness, and pairwise Pareto incomparability. -/
theorem thmJ4_obs_consistent_exact_pareto_frontier (h : ℕ) (x : X) :
    (∀ v ∈ frontier E h x, ∃ π, Legal E h x π ∧ policyPoint E E.cost h x π = v) ∧
    (∀ π, Legal E h x π → ∃ v ∈ frontier E h x,
      (∀ i, v.1 i ≤ (policyPoint E E.cost h x π).1 i) ∧
        v.2 ≤ (policyPoint E E.cost h x π).2) ∧
    (∀ v ∈ frontier E h x, ∀ w ∈ frontier E h x, v ≠ w → ¬ v ≤ w ∧ ¬ w ≤ v) := by
  classical
  refine ⟨frontier_sound E h x, fun π hπ ↦ ?_, ?_⟩
  · obtain ⟨v, hv, hle⟩ := frontier_complete E h x π hπ
    exact ⟨v, hv, hle⟩
  · cases h with
    | zero => exact fun _ hv _ hw hne ↦ paretoPrune_antichain _ hv hw hne
    | succ h => exact fun _ hv _ hw hne ↦ paretoPrune_antichain _ hv hw hne

end Frontier

section FiniteOptimization

variable {P : Type} [DecidableEq P]

theorem finiteInf_attained (s : Finset P) (f : P → WithTop ℚ) (hs : s.Nonempty) :
    ∃ π ∈ s, s.inf f = f π := by
  classical
  induction s using Finset.induction_on with
  | empty => simp at hs
  | @insert a s ha ih =>
    by_cases hne : s.Nonempty
    · obtain ⟨π, hπ, he⟩ := ih hne
      by_cases hle : f a ≤ s.inf f
      · exact ⟨a, Finset.mem_insert_self _ _, by simp [Finset.inf_insert, inf_eq_left.mpr hle]⟩
      · exact ⟨π, Finset.mem_insert_of_mem hπ, by
          rw [Finset.inf_insert, inf_eq_right.mpr (le_of_not_ge hle), he]⟩
    · have hs0 : s = ∅ := Finset.not_nonempty_iff_eq_empty.mp hne
      subst s
      exact ⟨a, by simp, by simp⟩

end FiniteOptimization

section Values

variable {X A Y : Type} {p : ℕ} [Fintype A] [Fintype Y]
variable (E : ExecutionModel X A Y p)

/-- A finite minimization over executable observation trees. Empty means infeasible. -/
noncomputable def feasibleSet (h : ℕ) (x : X)
    (F : CausalPolicy A Y h → Prop) : Finset (CausalPolicy A Y h) := by
  classical
  exact (legalPolicies E h x).filter F

noncomputable def policyValue (h : ℕ) (x : X)
    (F : CausalPolicy A Y h → Prop) : WithTop ℚ :=
  (feasibleSet E h x F).inf fun π ↦ ((policyPoint E E.cost h x π).2 : WithTop ℚ)

theorem policyValue_le (h : ℕ) (x : X) (F : CausalPolicy A Y h → Prop)
    (π : CausalPolicy A Y h) (hπ : Legal E h x π) (hF : F π) :
    policyValue E h x F ≤ ((policyPoint E E.cost h x π).2 : WithTop ℚ) := by
  classical
  exact Finset.inf_le (Finset.mem_filter.mpr
    ⟨Finset.mem_filter.mpr ⟨Finset.mem_univ _, hπ⟩, hF⟩)

theorem le_policyValue (h : ℕ) (x : X) (F : CausalPolicy A Y h → Prop)
    (v : WithTop ℚ)
    (hv : ∀ π, Legal E h x π → F π → v ≤ ((policyPoint E E.cost h x π).2 : WithTop ℚ)) :
    v ≤ policyValue E h x F := by
  classical
  apply Finset.le_inf
  intro π hπ
  obtain ⟨hlegal, hF⟩ := Finset.mem_filter.mp hπ
  exact hv π (Finset.mem_filter.mp hlegal).2 hF

theorem policyValue_mono (h : ℕ) (x : X) (F G : CausalPolicy A Y h → Prop)
    (hFG : ∀ π, Legal E h x π → G π → F π) :
    policyValue E h x F ≤ policyValue E h x G :=
  le_policyValue E h x G _ fun π hπ hG ↦ policyValue_le E h x F π hπ (hFG π hπ hG)

theorem policyValue_attained (h : ℕ) (x : X) (F : CausalPolicy A Y h → Prop)
    (hv : policyValue E h x F < ⊤) :
    ∃ π, Legal E h x π ∧ F π ∧
      ((policyPoint E E.cost h x π).2 : WithTop ℚ) = policyValue E h x F := by
  classical
  have hs : (feasibleSet E h x F).Nonempty := by
    by_contra hn
    have he := Finset.not_nonempty_iff_eq_empty.mp hn
    simp [policyValue, he] at hv
  obtain ⟨π, hπ, he⟩ := finiteInf_attained (feasibleSet E h x F) _ hs
  obtain ⟨hlegal, hF⟩ := Finset.mem_filter.mp hπ
  exact ⟨π, (Finset.mem_filter.mp hlegal).2, hF, he.symm⟩

noncomputable def exactValue (h : ℕ) (x : X) (B : Fin p → ℚ) : WithTop ℚ :=
  policyValue E h x fun π ↦ ∀ i, (policyPoint E E.cost h x π).1 i ≤ B i

/-- Per-step guards are replayed along every supported observation branch. -/
def PolicyGuard (G : X → A → Y → Prop) :
    (h : ℕ) → X → CausalPolicy A Y h → Prop
  | 0, _, _ => True
  | _ + 1, _, Sum.inl _ => True
  | h + 1, x, Sum.inr (a, k) => ∀ y ∈ E.support x a,
    G x a y ∧ PolicyGuard G h (E.next x a y) (k y)

omit [Fintype A] [Fintype Y] in
theorem policyGuard_true (h : ℕ) (x : X) (π : CausalPolicy A Y h) :
    PolicyGuard E (fun _ _ _ ↦ True) h x π := by
  induction h generalizing x with
  | zero => trivial
  | succ h ih =>
    cases π with
    | inl _ => trivial
    | inr ak => exact fun y _ ↦ ⟨trivial, ih (E.next x ak.1 y) (ak.2 y)⟩

omit [Fintype A] [Fintype Y] in
theorem policy_resource_nonneg (d : X → A → Y → Fin p → ℚ)
    (hd : ∀ x a y i, 0 ≤ d x a y i)
    (h : ℕ) (x : X) (π : CausalPolicy A Y h) (i : Fin p) :
    0 ≤ (policyPoint E d h x π).1 i := by
  induction h generalizing x with
  | zero => exact le_rfl
  | succ h ih =>
    cases π with
    | inl u => exact le_rfl
    | inr ak =>
      rcases ak with ⟨a, k⟩
      obtain ⟨y, hy⟩ := E.support_nonempty x a
      exact (add_nonneg (hd x a y i) (ih (E.next x a y) (k y))).trans
        (Finset.le_sup' (fun y ↦ d x a y i +
          (policyPoint E d h (E.next x a y) (k y)).1 i) hy)

omit [Fintype A] [Fintype Y] in
theorem policy_resource_le_with_slack
    (d e : X → A → Y → Fin p → ℚ) (G : X → A → Y → Prop)
    (δ : Fin p → ℚ) (hδ : ∀ i, 0 ≤ δ i)
    (hstep : ∀ x a y, G x a y → ∀ i, d x a y i ≤ e x a y i + δ i)
    (h : ℕ) (x : X) (π : CausalPolicy A Y h)
    (hG : PolicyGuard E G h x π) (i : Fin p) :
    (policyPoint E d h x π).1 i ≤ (policyPoint E e h x π).1 i + h * δ i := by
  induction h generalizing x with
  | zero => simp [policyPoint]
  | succ h ih =>
    cases π with
    | inl u => simpa [policyPoint] using mul_nonneg (Nat.cast_nonneg (h + 1)) (hδ i)
    | inr ak =>
      rcases ak with ⟨a, k⟩
      dsimp only [policyPoint]
      apply Finset.sup'_le (E.support_nonempty x a)
      intro y hy
      have hc := hstep x a y (hG y hy).1 i
      have hr := ih (E.next x a y) (k y) (hG y hy).2
      have hm := Finset.le_sup' (fun y ↦ e x a y i +
        (policyPoint E e h (E.next x a y) (k y)).1 i) hy
      push_cast
      linarith

omit [Fintype A] [Fintype Y] in
theorem zero_guard_of_feasible (B : Fin p → ℚ)
    (h : ℕ) (x : X) (π : CausalPolicy A Y h)
    (hB : ∀ i, (policyPoint E E.cost h x π).1 i ≤ B i) :
    PolicyGuard E (fun x a y ↦ ∀ i, B i = 0 → E.cost x a y i = 0) h x π := by
  induction h generalizing x with
  | zero => trivial
  | succ h ih =>
    cases π with
    | inl u => trivial
    | inr ak =>
      rcases ak with ⟨a, k⟩
      intro y hy
      have hb (i : Fin p) : E.cost x a y i +
          (policyPoint E E.cost h (E.next x a y) (k y)).1 i ≤ B i :=
        (Finset.le_sup' _ hy).trans (hB i)
      have hn := policy_resource_nonneg E E.cost E.cost_nonneg h (E.next x a y) (k y)
      refine ⟨?_, ih _ _ (fun i ↦ ?_)⟩
      · intro i hi
        have hc := E.cost_nonneg x a y i
        have hci := hb i
        rw [hi] at hci
        exact le_antisymm (by linarith [hn i]) hc
      · linarith [hb i, E.cost_nonneg x a y i]

end Values

section Bellman

variable {X A Y : Type} {p : ℕ} [Fintype A] [Fintype Y]
variable (E : ExecutionModel X A Y p)

def budgetPredicate (d : X → A → Y → Fin p → ℚ) (G : X → A → Y → Prop)
    (h : ℕ) (x : X) (B : Fin p → ℚ) (π : CausalPolicy A Y h) : Prop :=
  PolicyGuard E G h x π ∧ ∀ i, (policyPoint E d h x π).1 i ≤ B i

noncomputable def budgetValue (d : X → A → Y → Fin p → ℚ) (G : X → A → Y → Prop)
    (h : ℕ) (x : X) (B : Fin p → ℚ) : WithTop ℚ :=
  policyValue E h x (budgetPredicate E d G h x B)

omit [Fintype A] [Fintype Y] in
theorem budgetPredicate_act_iff (d : X → A → Y → Fin p → ℚ)
    (G : X → A → Y → Prop) (h : ℕ) (x : X) (B : Fin p → ℚ)
    (a : A) (k : Y → CausalPolicy A Y h) :
    (Legal E (h + 1) x (Sum.inr (a, k)) ∧
      budgetPredicate E d G (h + 1) x B (Sum.inr (a, k))) ↔
    ¬ E.terminal x ∧ E.enabled x a ∧ ∀ y ∈ E.support x a,
      E.peak x a y ≤ E.capacity ∧ G x a y ∧
      Legal E h (E.next x a y) (k y) ∧
      budgetPredicate E d G h (E.next x a y) (fun i ↦ B i - d x a y i) (k y) := by
  constructor
  · rintro ⟨hlegal, hguard, hB⟩
    refine ⟨hlegal.1, hlegal.2.1, fun y hy ↦
      ⟨(hlegal.2.2 y hy).1, (hguard y hy).1, (hlegal.2.2 y hy).2,
        (hguard y hy).2, fun i ↦ ?_⟩⟩
    have hm := Finset.le_sup' (fun y ↦ d x a y i +
      (policyPoint E d h (E.next x a y) (k y)).1 i) hy
    have hb := hB i
    change (E.support x a).sup' (E.support_nonempty x a)
      (fun y ↦ d x a y i + (policyPoint E d h (E.next x a y) (k y)).1 i) ≤ B i at hb
    linarith
  · rintro ⟨hnt, hen, hb⟩
    refine ⟨⟨hnt, hen, fun y hy ↦ ⟨(hb y hy).1, (hb y hy).2.2.1⟩⟩,
      ⟨fun y hy ↦ ⟨(hb y hy).2.1, (hb y hy).2.2.2.1⟩, fun i ↦ ?_⟩⟩
    apply Finset.sup'_le (E.support_nonempty x a)
    intro y hy
    have hr := (hb y hy).2.2.2.2 i
    linarith

omit [Fintype A] [Fintype Y] in
theorem coe_policy_loss_act (h : ℕ) (x : X) (a : A) (k : Y → CausalPolicy A Y h) :
    ((policyPoint E E.cost (h + 1) x (Sum.inr (a, k))).2 : WithTop ℚ) =
      (E.support x a).sup' (E.support_nonempty x a)
        (fun y ↦ ((policyPoint E E.cost h (E.next x a y) (k y)).2 : WithTop ℚ)) := by
  obtain ⟨y, hy, he⟩ := Finset.exists_mem_eq_sup' (E.support_nonempty x a)
    (fun y ↦ (policyPoint E E.cost h (E.next x a y) (k y)).2)
  apply le_antisymm
  · change (↑((E.support x a).sup' (E.support_nonempty x a)
      (fun y ↦ (policyPoint E E.cost h (E.next x a y) (k y)).2)) : WithTop ℚ) ≤ _
    rw [he]
    exact Finset.le_sup'
      (fun y ↦ ((policyPoint E E.cost h (E.next x a y) (k y)).2 : WithTop ℚ)) hy
  · apply Finset.sup'_le (E.support_nonempty x a)
    intro v hv
    exact_mod_cast Finset.le_sup'
      (fun y ↦ (policyPoint E E.cost h (E.next x a y) (k y)).2) hv

/-- Root actions are selected before the maximum over observations. An unaffordable
branch has a negative remaining budget and hence an infeasible continuation. -/
noncomputable def bellmanAction (d : X → A → Y → Fin p → ℚ)
    (G : X → A → Y → Prop) (h : ℕ) (x : X) (B : Fin p → ℚ) (a : A) : WithTop ℚ := by
  classical
  exact if E.enabled x a ∧ ∀ y ∈ E.support x a, E.peak x a y ≤ E.capacity ∧ G x a y then
    (E.support x a).sup' (E.support_nonempty x a)
      (fun y ↦ budgetValue E d G h (E.next x a y) (fun i ↦ B i - d x a y i)) else ⊤

theorem budgetValue_bellman (d : X → A → Y → Fin p → ℚ)
    (G : X → A → Y → Prop) (h : ℕ) (x : X) (B : Fin p → ℚ)
    (hnt : ¬ E.terminal x) :
    budgetValue E d G (h + 1) x B = (Finset.univ : Finset A).inf
      (bellmanAction E d G h x B) := by
  classical
  apply le_antisymm
  · apply Finset.le_inf
    intro a _
    by_cases ha : E.enabled x a ∧ ∀ y ∈ E.support x a,
        E.peak x a y ≤ E.capacity ∧ G x a y
    · rw [bellmanAction, ite_eq_left ha]
      let m := (E.support x a).sup' (E.support_nonempty x a)
        (fun y ↦ budgetValue E d G h (E.next x a y) (fun i ↦ B i - d x a y i))
      by_cases hm : m < ⊤
      · have branches : ∀ y, ∃ π : CausalPolicy A Y h,
            y ∈ E.support x a → Legal E h (E.next x a y) π ∧
              budgetPredicate E d G h (E.next x a y) (fun i ↦ B i - d x a y i) π ∧
              ((policyPoint E E.cost h (E.next x a y) π).2 : WithTop ℚ) =
                budgetValue E d G h (E.next x a y) (fun i ↦ B i - d x a y i) := by
          intro y
          by_cases hy : y ∈ E.support x a
          · have hv : budgetValue E d G h (E.next x a y) (fun i ↦ B i - d x a y i) < ⊤ :=
              (Finset.le_sup' _ hy).trans_lt hm
            obtain ⟨π, hπ⟩ := policyValue_attained E h (E.next x a y) _ hv
            exact ⟨π, fun _ ↦ hπ⟩
          · exact ⟨stopPolicy h, fun hy' ↦ (hy hy').elim⟩
        choose k hk using branches
        have hπ := (budgetPredicate_act_iff E d G h x B a k).mpr
          ⟨hnt, ha.1, fun y hy ↦ ⟨(ha.2 y hy).1, (ha.2 y hy).2,
            (hk y hy).1, (hk y hy).2.1⟩⟩
        refine (policyValue_le E (h + 1) x _ (Sum.inr (a, k)) hπ.1 hπ.2).trans ?_
        rw [coe_policy_loss_act]
        apply Finset.sup'_le (E.support_nonempty x a)
        intro y hy
        rw [(hk y hy).2.2]
        exact Finset.le_sup'
          (fun y ↦ budgetValue E d G h (E.next x a y) (fun i ↦ B i - d x a y i)) hy
      · change _ ≤ m
        rw [eq_top_iff.mpr (le_of_not_gt hm)]
        exact le_top
    · simp [bellmanAction, ha]
  · apply le_policyValue E (h + 1) x
    intro π hπ hB
    cases π with
    | inl u => exact (hnt hπ).elim
    | inr ak =>
      rcases ak with ⟨a, k⟩
      have hs := (budgetPredicate_act_iff E d G h x B a k).mp ⟨hπ, hB⟩
      refine (Finset.inf_le (Finset.mem_univ a)).trans ?_
      have ha : E.enabled x a ∧ ∀ y ∈ E.support x a,
          E.peak x a y ≤ E.capacity ∧ G x a y :=
        ⟨hs.2.1, fun y hy ↦ ⟨(hs.2.2 y hy).1, (hs.2.2 y hy).2.1⟩⟩
      rw [bellmanAction, ite_eq_left ha, coe_policy_loss_act]
      apply Finset.sup'_le (E.support_nonempty x a)
      intro y hy
      exact (policyValue_le E h (E.next x a y) _ (k y)
        (hs.2.2 y hy).2.2.1 (hs.2.2 y hy).2.2.2).trans (Finset.le_sup'
          (fun y ↦ ((policyPoint E E.cost h (E.next x a y) (k y)).2 : WithTop ℚ)) hy)

theorem budgetValue_terminal (d : X → A → Y → Fin p → ℚ)
    (G : X → A → Y → Prop) (h : ℕ) (x : X) (B : Fin p → ℚ)
    (hx : E.terminal x) (hB : ∀ i, 0 ≤ B i) :
    budgetValue E d G h x B = (E.loss x : WithTop ℚ) := by
  apply le_antisymm
  · have hleg : Legal E h x (stopPolicy h) := by cases h <;> exact hx
    have hpred : budgetPredicate E d G h x B (stopPolicy h) := by
      cases h <;> exact ⟨trivial, hB⟩
    have he : ((policyPoint E E.cost h x (stopPolicy h)).2 : WithTop ℚ) = E.loss x := by
      cases h <;> rfl
    exact (policyValue_le E h x _ (stopPolicy h) hleg hpred).trans_eq he
  · apply le_policyValue
    intro π hπ _
    cases h with
    | zero => exact le_rfl
    | succ h =>
      cases π with
      | inl _ => exact le_rfl
      | inr ak => exact (hπ.1 hx).elim

theorem budgetValue_zero_nonterminal (d : X → A → Y → Fin p → ℚ)
    (G : X → A → Y → Prop) (x : X) (B : Fin p → ℚ) (hx : ¬ E.terminal x) :
    budgetValue E d G 0 x B = ⊤ := by
  classical
  have hs : legalPolicies E 0 x = ∅ := by
    ext π
    simp [legalPolicies, Legal, hx]
  simp [budgetValue, policyValue, feasibleSet, hs]

end Bellman

/-- Zero coordinates have zero mesh and zero cells; positive coordinates have a positive grid. -/
structure BudgetGrid (p : ℕ) where
  budget : Fin p → ℚ
  budget_nonneg : ∀ i, 0 ≤ budget i
  cells : Fin p → ℕ
  cells_pos : ∀ i, 0 < budget i → 1 ≤ cells i
  cells_zero : ∀ i, budget i = 0 → cells i = 0

def BudgetGrid.mesh {p : ℕ} (G : BudgetGrid p) (i : Fin p) : ℚ :=
  G.budget i / G.cells i

theorem BudgetGrid.mesh_nonneg {p : ℕ} (G : BudgetGrid p) (i : Fin p) :
    0 ≤ G.mesh i := div_nonneg (G.budget_nonneg i) (Nat.cast_nonneg _)

theorem BudgetGrid.mesh_pos {p : ℕ} (G : BudgetGrid p) (i : Fin p)
    (hi : 0 < G.budget i) : 0 < G.mesh i := by
  have hn : (0 : ℚ) < G.cells i := by exact_mod_cast G.cells_pos i hi
  exact div_pos hi hn

theorem BudgetGrid.mesh_eq_zero_iff {p : ℕ} (G : BudgetGrid p) (i : Fin p) :
    G.mesh i = 0 ↔ G.budget i = 0 := by
  constructor
  · intro hz
    by_contra hb
    exact (ne_of_gt (G.mesh_pos i (lt_of_le_of_ne (G.budget_nonneg i) (Ne.symm hb)))) hz
  · intro hb
    simp [BudgetGrid.mesh, hb]

theorem BudgetGrid.mesh_mul_cells {p : ℕ} (G : BudgetGrid p) (i : Fin p) :
    G.mesh i * G.cells i = G.budget i := by
  by_cases hb : G.budget i = 0
  · simp [BudgetGrid.mesh, hb]
  · have hn : (G.cells i : ℚ) ≠ 0 := ne_of_gt (by
      exact_mod_cast G.cells_pos i (lt_of_le_of_ne (G.budget_nonneg i) (Ne.symm hb)))
    exact div_mul_cancel₀ _ hn

def roundedLower (δ c : ℚ) : ℚ := if δ = 0 then 0 else δ * (⌊c / δ⌋ : ℤ)
def roundedUpper (δ c : ℚ) : ℚ := if δ = 0 then 0 else δ * (⌈c / δ⌉ : ℤ)

theorem rounding_step_bounds (δ c : ℚ) (hδ : 0 ≤ δ)
    (hz : δ = 0 → c = 0) :
    c - δ ≤ roundedLower δ c ∧ roundedLower δ c ≤ c ∧
      c ≤ roundedUpper δ c ∧ roundedUpper δ c ≤ c + δ := by
  by_cases he : δ = 0
  · simp [roundedLower, roundedUpper, he, hz he]
  · have hp : 0 < δ := lt_of_le_of_ne hδ (Ne.symm he)
    have hq : δ * (c / δ) = c := by field_simp
    have hfl := mul_le_mul_of_nonneg_left (Int.floor_le (c / δ)) hδ
    have hfr := mul_le_mul_of_nonneg_left (Int.lt_floor_add_one (c / δ)).le hδ
    have hcl := mul_le_mul_of_nonneg_left (Int.le_ceil (c / δ)) hδ
    have hcr := mul_le_mul_of_nonneg_left (Int.ceil_lt_add_one (c / δ)).le hδ
    dsimp only [roundedLower, roundedUpper]
    rw [ite_eq_right he, ite_eq_right he]
    exact ⟨by nlinarith, by nlinarith, by nlinarith, by nlinarith⟩

/-- Pathwise accumulation, including literal equality on zero-budget coordinates. -/
theorem pathwise_rounding_accumulation (δ : ℚ) (hδ : 0 ≤ δ)
    (cs : List ℚ) (H : ℕ) (hlen : cs.length ≤ H)
    (hz : δ = 0 → ∀ c ∈ cs, c = 0) :
    cs.sum - H * δ ≤ (cs.map (roundedLower δ)).sum ∧
    (cs.map (roundedLower δ)).sum ≤ cs.sum ∧
    cs.sum ≤ (cs.map (roundedUpper δ)).sum ∧
    (cs.map (roundedUpper δ)).sum ≤ cs.sum + H * δ ∧
    (δ = 0 → cs.sum = 0 ∧ (cs.map (roundedLower δ)).sum = 0 ∧
      (cs.map (roundedUpper δ)).sum = 0) := by
  have local_bounds : cs.sum - cs.length * δ ≤ (cs.map (roundedLower δ)).sum ∧
      (cs.map (roundedLower δ)).sum ≤ cs.sum ∧
      cs.sum ≤ (cs.map (roundedUpper δ)).sum ∧
      (cs.map (roundedUpper δ)).sum ≤ cs.sum + cs.length * δ := by
    clear hlen
    induction cs with
    | nil => simp
    | cons c cs ih =>
      have hc := rounding_step_bounds δ c hδ (fun he ↦ hz he c (by simp))
      have hi := ih (fun he v hv ↦ hz he v (by simp [hv]))
      simp only [List.map_cons, List.sum_cons, List.length_cons, Nat.cast_add, Nat.cast_one]
      exact ⟨by linarith [hi.1, hc.1], by linarith [hi.2.1, hc.2.1],
        by linarith [hi.2.2.1, hc.2.2.1], by linarith [hi.2.2.2, hc.2.2.2]⟩
  have hH : (cs.length : ℚ) * δ ≤ H * δ :=
    mul_le_mul_of_nonneg_right (by exact_mod_cast hlen) hδ
  refine ⟨by linarith [local_bounds.1], local_bounds.2.1, local_bounds.2.2.1,
    by linarith [local_bounds.2.2.2], ?_⟩
  intro he
  have hsum : cs.sum = 0 := List.sum_eq_zero (hz he)
  refine ⟨hsum, ?_, ?_⟩
  · have hlo := local_bounds.1
    have hhi := local_bounds.2.1
    rw [he, hsum] at hlo hhi
    rw [he]
    exact le_antisymm hhi (by simpa using hlo)
  · have hlo := local_bounds.2.2.1
    have hhi := local_bounds.2.2.2
    rw [he, hsum] at hlo hhi
    rw [he]
    exact le_antisymm (by simpa using hhi) hlo

section QuantizedValues

variable {X A Y : Type} {p : ℕ} [Fintype A] [Fintype Y]
variable (E : ExecutionModel X A Y p) (G : BudgetGrid p)

def zeroStep (x : X) (a : A) (y : Y) : Prop :=
  ∀ i, G.budget i = 0 → E.cost x a y i = 0

def lowerCharge (x : X) (a : A) (y : Y) (i : Fin p) : ℚ :=
  roundedLower (G.mesh i) (E.cost x a y i)

def upperCharge (x : X) (a : A) (y : Y) (i : Fin p) : ℚ :=
  roundedUpper (G.mesh i) (E.cost x a y i)

def gridFeasible (upper : Bool) (h : ℕ) (x : X) (b : Fin p → ℤ)
    (π : CausalPolicy A Y h) : Prop :=
  PolicyGuard E (zeroStep E G) h x π ∧ ∀ i,
    (policyPoint E (if upper then upperCharge E G else lowerCharge E G) h x π).1 i ≤
      G.mesh i * b i

noncomputable def Vupper (h : ℕ) (x : X) (b : Fin p → ℤ) : WithTop ℚ :=
  policyValue E h x (gridFeasible E G true h x b)

noncomputable def Vlower (h : ℕ) (x : X) (b : Fin p → ℤ) : WithTop ℚ :=
  policyValue E h x (gridFeasible E G false h x b)

omit [Fintype A] [Fintype Y] in
theorem quantized_policy_resource_bounds (h : ℕ) (x : X) (π : CausalPolicy A Y h)
    (hG : PolicyGuard E (zeroStep E G) h x π) (i : Fin p) :
    (policyPoint E E.cost h x π).1 i ≤
      (policyPoint E (lowerCharge E G) h x π).1 i + h * G.mesh i ∧
    (policyPoint E (lowerCharge E G) h x π).1 i ≤ (policyPoint E E.cost h x π).1 i ∧
    (policyPoint E E.cost h x π).1 i ≤ (policyPoint E (upperCharge E G) h x π).1 i ∧
    (policyPoint E (upperCharge E G) h x π).1 i ≤
      (policyPoint E E.cost h x π).1 i + h * G.mesh i := by
  have step (x : X) (a : A) (y : Y) (hz : zeroStep E G x a y) (i : Fin p) :=
    rounding_step_bounds (G.mesh i) (E.cost x a y i) (G.mesh_nonneg i)
      (fun he ↦ hz i ((G.mesh_eq_zero_iff i).mp he))
  refine ⟨policy_resource_le_with_slack E E.cost (lowerCharge E G) (zeroStep E G)
    G.mesh G.mesh_nonneg (fun x a y hz i ↦ by
      dsimp only [lowerCharge]
      linarith [(step x a y hz i).1]) h x π hG i,
    ?_, ?_, policy_resource_le_with_slack E (upperCharge E G) E.cost (zeroStep E G)
      G.mesh G.mesh_nonneg (fun x a y hz i ↦ (step x a y hz i).2.2.2) h x π hG i⟩
  · simpa using policy_resource_le_with_slack E (lowerCharge E G) E.cost (zeroStep E G)
      (fun _ ↦ 0) (fun _ ↦ le_rfl)
      (fun x a y hz i ↦ by simpa [lowerCharge] using (step x a y hz i).2.1) h x π hG i
  · simpa using policy_resource_le_with_slack E E.cost (upperCharge E G) (zeroStep E G)
      (fun _ ↦ 0) (fun _ ↦ le_rfl)
      (fun x a y hz i ↦ by simpa [upperCharge] using (step x a y hz i).2.2.1) h x π hG i

omit [Fintype A] [Fintype Y] in
theorem upper_replay_feasible (H : ℕ) (x : X) (π : CausalPolicy A Y H)
    (hπ : gridFeasible E G true H x (fun i ↦ G.cells i) π) :
    ∀ i, (policyPoint E E.cost H x π).1 i ≤ G.budget i := by
  intro i
  have hround := (quantized_policy_resource_bounds E G H x π hπ.1 i).2.2.1
  have hgrid := hπ.2 i
  simpa [G.mesh_mul_cells i] using hround.trans hgrid

omit [Fintype A] [Fintype Y] in
theorem lower_replay_feasible (H : ℕ) (x : X) (π : CausalPolicy A Y H)
    (hπ : gridFeasible E G false H x (fun i ↦ G.cells i) π) :
    ∀ i, (policyPoint E E.cost H x π).1 i ≤ G.budget i + H * G.mesh i := by
  intro i
  have hround := (quantized_policy_resource_bounds E G H x π hπ.1 i).1
  have hgrid := hπ.2 i
  simp only [Bool.false_eq_true, ite_false, Int.cast_natCast, G.mesh_mul_cells] at hgrid
  exact hround.trans (add_le_add hgrid le_rfl)

/-- J5's four inequalities. No positive-budget hypothesis discards zero coordinates. -/
theorem thmJ5_two_sided_budget_quantization_sandwich_and_slack (H : ℕ) (x : X) :
    Vlower E G H x (fun i ↦ G.cells i) ≤ exactValue E H x G.budget ∧
    exactValue E H x G.budget ≤ Vupper E G H x (fun i ↦ G.cells i) ∧
    ((∀ i, 0 ≤ G.budget i - H * G.mesh i) →
      Vupper E G H x (fun i ↦ G.cells i) ≤
        exactValue E H x (fun i ↦ G.budget i - H * G.mesh i)) ∧
    exactValue E H x (fun i ↦ G.budget i + H * G.mesh i) ≤
      Vlower E G H x (fun i ↦ G.cells i) := by
  refine ⟨?_, ?_, ?_, ?_⟩
  · apply policyValue_mono E H x
    intro π _ hB
    have hz := zero_guard_of_feasible E G.budget H x π hB
    refine ⟨hz, fun i ↦ ?_⟩
    have hr := (quantized_policy_resource_bounds E G H x π hz i).2.1.trans (hB i)
    simpa only [Bool.false_eq_true, ite_false, Int.cast_natCast, G.mesh_mul_cells] using hr
  · exact policyValue_mono E H x _ _ fun π _ hπ ↦ upper_replay_feasible E G H x π hπ
  · intro _
    apply policyValue_mono E H x
    intro π _ hB
    have hb (i : Fin p) : (policyPoint E E.cost H x π).1 i ≤ G.budget i :=
      (hB i).trans (sub_le_self _ (mul_nonneg (Nat.cast_nonneg _) (G.mesh_nonneg i)))
    have hz := zero_guard_of_feasible E G.budget H x π hb
    refine ⟨hz, fun i ↦ ?_⟩
    have hr := (quantized_policy_resource_bounds E G H x π hz i).2.2.2
    have ht : (policyPoint E (upperCharge E G) H x π).1 i ≤ G.budget i := by
      linarith [hB i]
    simpa only [ite_true, Int.cast_natCast, G.mesh_mul_cells] using ht
  · exact policyValue_mono E H x _ _ fun π _ hπ ↦ lower_replay_feasible E G H x π hπ

end QuantizedValues

section IntegerGridBellman

variable {X A Y : Type} {p : ℕ} [Fintype A] [Fintype Y]
variable (E : ExecutionModel X A Y p) (G : BudgetGrid p)

def gridUnits (upper : Bool) (x : X) (a : A) (y : Y) (i : Fin p) : ℤ :=
  if G.mesh i = 0 then 0 else
    if upper then ⌈E.cost x a y i / G.mesh i⌉ else ⌊E.cost x a y i / G.mesh i⌋

noncomputable def gridValue (upper : Bool) (h : ℕ) (x : X) (b : Fin p → ℤ) : WithTop ℚ :=
  policyValue E h x (gridFeasible E G upper h x b)

omit [Fintype A] [Fintype Y] in
theorem gridUnits_scaled (upper : Bool) (x : X) (a : A) (y : Y) (i : Fin p) :
    (if upper then upperCharge E G else lowerCharge E G) x a y i =
      G.mesh i * (gridUnits E G upper x a y i : ℚ) := by
  by_cases hz : G.mesh i = 0
  · cases upper <;> simp [upperCharge, lowerCharge, roundedUpper, roundedLower, gridUnits, hz]
  · cases upper <;> simp [upperCharge, lowerCharge, roundedUpper, roundedLower, gridUnits, hz]

attribute [local instance] Classical.propDecidable

/-- Equation (8.7c) on integer balances. The equivalent affordability form is
`bellmanAction_affordable`; negative physical residuals are infeasible at terminals too. -/
theorem eq8_7c_integer_grid_bellman (upper : Bool) (h : ℕ) (x : X) (b : Fin p → ℤ)
    (hnt : ¬ E.terminal x) :
    gridValue E G upper (h + 1) x b = (Finset.univ : Finset A).inf (fun a ↦
      if E.enabled x a ∧ ∀ y ∈ E.support x a,
          E.peak x a y ≤ E.capacity ∧ zeroStep E G x a y then
        (E.support x a).sup' (E.support_nonempty x a) (fun y ↦
          gridValue E G upper h (E.next x a y)
            (fun i ↦ b i - gridUnits E G upper x a y i)) else ⊤) := by
  classical
  change budgetValue E (if upper then upperCharge E G else lowerCharge E G)
    (zeroStep E G) (h + 1) x (fun i ↦ G.mesh i * b i) = _
  rw [budgetValue_bellman E _ _ h x _ hnt]
  apply Finset.inf_congr rfl
  intro a _
  rw [bellmanAction]
  split
  · congr 1
    funext y
    have hrem : (fun i ↦ G.mesh i * (b i : ℚ) -
        (if upper then upperCharge E G else lowerCharge E G) x a y i) =
        (fun i ↦ G.mesh i * ((b i - gridUnits E G upper x a y i : ℤ) : ℚ)) := by
      funext i
      rw [gridUnits_scaled, Int.cast_sub]
      ring
    rw [hrem]
    rfl
  · rfl

theorem gridValue_zero_nonterminal (upper : Bool) (x : X) (b : Fin p → ℤ)
    (hnt : ¬ E.terminal x) : gridValue E G upper 0 x b = ⊤ :=
  budgetValue_zero_nonterminal E _ _ _ _ hnt

theorem gridValue_terminal (upper : Bool) (h : ℕ) (x : X) (b : Fin p → ℤ)
    (ht : E.terminal x) (hb : ∀ i, 0 ≤ b i) :
    gridValue E G upper h x b = (E.loss x : WithTop ℚ) := by
  apply budgetValue_terminal E _ _ h x _ ht
  intro i
  exact mul_nonneg (G.mesh_nonneg i) (by exact_mod_cast hb i)

omit [Fintype A] [Fintype Y] in
theorem gridUnits_nonneg (upper : Bool) (x : X) (a : A) (y : Y) (i : Fin p) :
    0 ≤ gridUnits E G upper x a y i := by
  by_cases hz : G.mesh i = 0
  · simp [gridUnits, hz]
  · have hq : 0 ≤ E.cost x a y i / G.mesh i :=
      div_nonneg (E.cost_nonneg x a y i) (G.mesh_nonneg i)
    cases upper with
    | false => simpa [gridUnits, hz] using Int.floor_nonneg.mpr hq
    | true =>
      have hc : (0 : ℚ) ≤ (⌈E.cost x a y i / G.mesh i⌉ : ℤ) := hq.trans (Int.le_ceil _)
      exact_mod_cast (by simpa [gridUnits, hz] using hc :
        (0 : ℚ) ≤ (gridUnits E G true x a y i : ℤ))

omit [Fintype A] [Fintype Y] in
theorem integer_grid_balance_preserved (upper : Bool) (x : X) (a : A) (y : Y)
    (b : Fin p → ℤ) (hb : ∀ i, 0 ≤ b i ∧ b i ≤ G.cells i)
    (ha : ∀ i, gridUnits E G upper x a y i ≤ b i) :
    ∀ i, 0 ≤ b i - gridUnits E G upper x a y i ∧
      b i - gridUnits E G upper x a y i ≤ G.cells i := by
  intro i
  have hn := gridUnits_nonneg E G upper x a y i
  exact ⟨sub_nonneg.mpr (ha i), (sub_le_self _ hn).trans (hb i).2⟩

end IntegerGridBellman

section BudgetReplay

variable {X A Y : Type} {p : ℕ} (E : ExecutionModel X A Y p)

/-- Operational replay deducts the actual fee at each action and checks physical peak. -/
def ExecutableUnderBudget : (h : ℕ) → X → (Fin p → ℚ) → CausalPolicy A Y h → Prop
  | 0, x, B, _ => E.terminal x ∧ ∀ i, 0 ≤ B i
  | _ + 1, x, B, Sum.inl _ => E.terminal x ∧ ∀ i, 0 ≤ B i
  | h + 1, x, B, Sum.inr (a, k) => ¬ E.terminal x ∧ E.enabled x a ∧
    ∀ y ∈ E.support x a, E.peak x a y ≤ E.capacity ∧
      (∀ i, E.cost x a y i ≤ B i) ∧
      ExecutableUnderBudget h (E.next x a y) (fun i ↦ B i - E.cost x a y i) (k y)

theorem executable_of_resource_feasible (h : ℕ) (x : X) (B : Fin p → ℚ)
    (π : CausalPolicy A Y h) (hπ : Legal E h x π)
    (hB : ∀ i, (policyPoint E E.cost h x π).1 i ≤ B i) :
    ExecutableUnderBudget E h x B π := by
  induction h generalizing x B with
  | zero => exact ⟨hπ, hB⟩
  | succ h ih =>
    cases π with
    | inl _ => exact ⟨hπ, hB⟩
    | inr ak =>
      rcases ak with ⟨a, k⟩
      have hs := (budgetPredicate_act_iff E E.cost (fun _ _ _ ↦ True) h x B a k).mp
        ⟨hπ, policyGuard_true E (h + 1) x (Sum.inr (a, k)), hB⟩
      refine ⟨hs.1, hs.2.1, fun y hy ↦ ?_⟩
      obtain ⟨hp, _, hl, _, hr⟩ := hs.2.2 y hy
      refine ⟨hp, fun i ↦ ?_, ih (E.next x a y)
        (fun i ↦ B i - E.cost x a y i) (k y) hl hr⟩
      have hn := policy_resource_nonneg E E.cost E.cost_nonneg h (E.next x a y) (k y) i
      linarith [hr i]

end BudgetReplay

section PointerTable

variable {X A Y : Type} {p : ℕ} [Fintype A] [Fintype Y]
variable [LinearOrder A] [DecidableEq Y]
variable (E : ExecutionModel X A Y p) (G : BudgetGrid p)
variable [DecidablePred E.terminal] [∀ x, DecidablePred (E.enabled x)]

/-- These are executable model inputs; no decision procedure for policy trees is used. -/
def gridActionAdmissible (x : X) (a : A) : Prop :=
  E.enabled x a ∧ ∀ y ∈ E.support x a,
    E.peak x a y ≤ E.capacity ∧ ∀ i, G.budget i = 0 → E.cost x a y i = 0

instance (x : X) (a : A) : Decidable (gridActionAdmissible E G x a) :=
  inferInstanceAs (Decidable (E.enabled x a ∧ ∀ y ∈ E.support x a,
    E.peak x a y ≤ E.capacity ∧ ∀ i, G.budget i = 0 → E.cost x a y i = 0))

/-- Bottom-up integer-grid DP. Only the preceding horizon is read. Negative
physical balances fail even at terminals; a zero mesh ignores its integer coordinate. -/
def bellmanTable (upper : Bool) : ℕ → X → (Fin p → ℤ) → WithTop ℚ
  | 0, x, b => if E.terminal x ∧ ∀ i, 0 ≤ G.mesh i * (b i : ℚ) then E.loss x else ⊤
  | h + 1, x, b => if E.terminal x then
      if ∀ i, 0 ≤ G.mesh i * (b i : ℚ) then E.loss x else ⊤
    else (Finset.univ : Finset A).inf fun a ↦
      if gridActionAdmissible E G x a then
        (E.support x a).sup' (E.support_nonempty x a) fun y ↦
          bellmanTable upper h (E.next x a y)
            (fun i ↦ b i - gridUnits E G upper x a y i)
      else ⊤

def pointerActionValue (upper : Bool) (h : ℕ) (x : X) (b : Fin p → ℤ)
    (a : A) : WithTop ℚ :=
  if gridActionAdmissible E G x a then
    (E.support x a).sup' (E.support_nonempty x a) fun y ↦
      bellmanTable E G upper h (E.next x a y)
        (fun i ↦ b i - gridUnits E G upper x a y i)
  else ⊤

/-- A structural finite-list scan, with the first action winning ties. -/
def firstOptimalAction (f : A → WithTop ℚ) (v : WithTop ℚ) : List A → Option A
  | [] => none
  | a :: as => if f a = v ∧ v < ⊤ then some a else firstOptimalAction f v as

omit [Fintype A] [Fintype Y] [LinearOrder A] [DecidableEq Y]
    [DecidablePred E.terminal] [∀ x, DecidablePred (E.enabled x)] in
theorem firstOptimalAction_complete (f : A → WithTop ℚ) (v : WithTop ℚ)
    (as : List A) (hv : v < ⊤) (ha : ∃ a ∈ as, f a = v) :
    ∃ a, firstOptimalAction f v as = some a ∧ f a = v := by
  induction as with
  | nil => simp at ha
  | cons a as ih =>
    by_cases he : f a = v
    · exact ⟨a, by simp [firstOptimalAction, he, hv], he⟩
    · obtain ⟨b, hb, hbe⟩ := ha
      have hbas : b ∈ as := by
        rcases List.mem_cons.mp hb with hba | hbas
        · subst b
          exact (he hbe).elim
        · exact hbas
      obtain ⟨c, hc, hce⟩ := ih ⟨b, hbas, hbe⟩
      exact ⟨c, by simpa [firstOptimalAction, he] using hc, hce⟩

/-- The saved DP pointer contains one action, never a chosen full policy tree.
The fixed action order makes all ties deterministic. -/
def bellmanPointer (upper : Bool) : ℕ → X → (Fin p → ℤ) → Option A
  | 0, _, _ => none
  | h + 1, x, b => if E.terminal x then none else
      firstOptimalAction (pointerActionValue E G upper h x b)
        (bellmanTable E G upper (h + 1) x b) (Finset.univ.sort (· ≤ ·))

/-- An opaque saved-pointer table mapping `(remainingHorizon, state, gridBalance)`
to a stored action pointer. -/
abbrev SavedPointerTable (X A : Type) (p : ℕ) := ℕ → X → (Fin p → ℤ) → Option A

/-- Replay saved action pointers from `ptr` strictly by table lookup, without
evaluating Bellman values or scanning actions. Off-support children are harmless stops;
a failed supported child fails the decoder. -/
def decodeSavedPointers (upper : Bool) (ptr : SavedPointerTable X A p) :
    (h : ℕ) → X → (Fin p → ℤ) → Option (CausalPolicy A Y h)
  | 0, x, b => if E.terminal x ∧ ∀ i, 0 ≤ G.mesh i * (b i : ℚ)
      then some (stopPolicy 0) else none
  | h + 1, x, b => if E.terminal x then
      if ∀ i, 0 ≤ G.mesh i * (b i : ℚ) then some (stopPolicy (h + 1)) else none
    else match ptr (h + 1) x b with
      | none => none
      | some a =>
        let children := fun y ↦ decodeSavedPointers upper ptr h (E.next x a y)
          (fun i ↦ b i - gridUnits E G upper x a y i)
        if ∀ y ∈ E.support x a, (children y).isSome then
          some (Sum.inr (a, fun y ↦ (children y).getD (stopPolicy h)))
        else none

/-- Backward-compatible decoder reading the functional Bellman pointer table. -/
def decodePointerPolicy (upper : Bool) :
    (h : ℕ) → X → (Fin p → ℤ) → Option (CausalPolicy A Y h) :=
  decodeSavedPointers E G upper (bellmanPointer E G upper)

omit [LinearOrder A] [DecidableEq Y] [DecidablePred E.terminal]
    [∀ x, DecidablePred (E.enabled x)] in
theorem gridValue_negative (upper : Bool) (h : ℕ) (x : X) (b : Fin p → ℤ)
    (hb : ¬ ∀ i, 0 ≤ G.mesh i * (b i : ℚ)) : gridValue E G upper h x b = ⊤ := by
  classical
  push Not at hb
  obtain ⟨i, hi⟩ := hb
  apply top_le_iff.mp
  apply le_policyValue
  intro π _ hπ
  have hn := policy_resource_nonneg E (if upper then upperCharge E G else lowerCharge E G)
    (fun x a y i ↦ by
      rw [gridUnits_scaled]
      exact mul_nonneg (G.mesh_nonneg i) (by exact_mod_cast gridUnits_nonneg E G upper x a y i))
    h x π i
  exact (not_le_of_gt hi (hn.trans (hπ.2 i))).elim

omit [LinearOrder A] in
theorem bellmanTable_eq_gridValue (upper : Bool) (h : ℕ) (x : X) (b : Fin p → ℤ) :
    bellmanTable E G upper h x b = gridValue E G upper h x b := by
  induction h generalizing x b with
  | zero =>
    by_cases ht : E.terminal x
    · by_cases hb : ∀ i, 0 ≤ G.mesh i * (b i : ℚ)
      · rw [bellmanTable, ite_eq_left ⟨ht, hb⟩]
        change (E.loss x : WithTop ℚ) = budgetValue E
          (if upper then upperCharge E G else lowerCharge E G) (zeroStep E G) 0 x
          (fun i ↦ G.mesh i * (b i : ℚ))
        exact (budgetValue_terminal E _ _ 0 x _ ht hb).symm
      · simp [bellmanTable, hb, gridValue_negative E G upper 0 x b hb]
    · simp [bellmanTable, ht, gridValue_zero_nonterminal E G upper x b ht]
  | succ h ih =>
    by_cases ht : E.terminal x
    · by_cases hb : ∀ i, 0 ≤ G.mesh i * (b i : ℚ)
      · rw [bellmanTable, ite_eq_left ht, ite_eq_left hb]
        change (E.loss x : WithTop ℚ) = budgetValue E
          (if upper then upperCharge E G else lowerCharge E G) (zeroStep E G) (h + 1) x
          (fun i ↦ G.mesh i * (b i : ℚ))
        exact (budgetValue_terminal E _ _ (h + 1) x _ ht hb).symm
      · simp [bellmanTable, ht, hb, gridValue_negative E G upper (h + 1) x b hb]
    · rw [bellmanTable, ite_eq_right ht, eq8_7c_integer_grid_bellman E G upper h x b ht]
      simp_rw [ih]
      apply Finset.inf_congr rfl
      intro a _
      by_cases ha : gridActionAdmissible E G x a
      · have ha' : E.enabled x a ∧ ∀ y ∈ E.support x a,
            E.peak x a y ≤ E.capacity ∧ zeroStep E G x a y := ha
        rw [ite_eq_left ha, ite_eq_left ha']
      · have ha' : ¬ (E.enabled x a ∧ ∀ y ∈ E.support x a,
            E.peak x a y ≤ E.capacity ∧ zeroStep E G x a y) := ha
        rw [ite_eq_right ha, ite_eq_right ha']

theorem bellmanPointer_spec (upper : Bool) (h : ℕ) (x : X) (b : Fin p → ℤ)
    (ht : ¬ E.terminal x) (hv : bellmanTable E G upper (h + 1) x b < ⊤) :
    ∃ a, bellmanPointer E G upper (h + 1) x b = some a ∧
      gridActionAdmissible E G x a ∧
      (E.support x a).sup' (E.support_nonempty x a) (fun y ↦
        bellmanTable E G upper h (E.next x a y)
          (fun i ↦ b i - gridUnits E G upper x a y i)) =
        bellmanTable E G upper (h + 1) x b := by
  have he : bellmanTable E G upper (h + 1) x b =
      (Finset.univ : Finset A).inf (pointerActionValue E G upper h x b) := by
    rw [bellmanTable, ite_eq_right ht]
    rfl
  have hne : (Finset.univ : Finset A).Nonempty := by
    by_contra hn
    rw [he, Finset.not_nonempty_iff_eq_empty.mp hn] at hv
    simp at hv
  obtain ⟨a, _, ha⟩ := finiteInf_attained (Finset.univ : Finset A)
    (pointerActionValue E G upper h x b) hne
  obtain ⟨a, hp, ha⟩ := firstOptimalAction_complete
    (pointerActionValue E G upper h x b) _ (Finset.univ.sort (· ≤ ·)) hv
    ⟨a, by simp, ha.symm.trans he.symm⟩
  have had : gridActionAdmissible E G x a := by
    by_contra hn
    simp [pointerActionValue, hn] at ha
    exact (ne_of_lt hv) ha.symm
  exact ⟨a, by simpa [bellmanPointer, ht] using hp, had,
    by simpa [pointerActionValue, had] using ha⟩

/-- Contract satisfied by any saved pointer table populated for horizons `≤ H`
and reachable grid balances `0 ≤ b_i ≤ G.cells i`. -/
def ValidPointerTable (upper : Bool) (H : ℕ) (ptr : SavedPointerTable X A p) : Prop :=
  ∀ h < H, ∀ (x : X) (b : Fin p → ℤ),
    (∀ i, 0 ≤ b i ∧ b i ≤ G.cells i) →
    ¬ E.terminal x → bellmanTable E G upper (h + 1) x b < ⊤ →
    ∃ a, ptr (h + 1) x b = some a ∧
      gridActionAdmissible E G x a ∧
      (E.support x a).sup' (E.support_nonempty x a) (fun y ↦
        bellmanTable E G upper h (E.next x a y)
          (fun i ↦ b i - gridUnits E G upper x a y i)) =
        bellmanTable E G upper (h + 1) x b

theorem bellmanPointer_valid (upper : Bool) (H : ℕ) :
    ValidPointerTable E G upper H (bellmanPointer E G upper) :=
  fun h _ x b _ ht hv ↦ bellmanPointer_spec E G upper h x b ht hv

omit [LinearOrder A] in
private theorem child_balance_in_box (upper : Bool) (h : ℕ) (x : X) (a : A) (y : Y)
    (b : Fin p → ℤ) (hb : ∀ i, 0 ≤ b i ∧ b i ≤ G.cells i)
    (hvy : bellmanTable E G upper h (E.next x a y)
      (fun i ↦ b i - gridUnits E G upper x a y i) < ⊤) :
    ∀ i, 0 ≤ b i - gridUnits E G upper x a y i ∧
      b i - gridUnits E G upper x a y i ≤ G.cells i := by
  intro i
  have hgn := gridUnits_nonneg E G upper x a y i
  refine ⟨?_, by linarith [(hb i).2]⟩
  by_cases hm : G.mesh i = 0
  · simp [gridUnits, hm, (hb i).1]
  · have hpos : 0 < G.mesh i := lt_of_le_of_ne (G.mesh_nonneg i) (Ne.symm hm)
    have hall : ∀ j, 0 ≤ G.mesh j * ((b j - gridUnits E G upper x a y j : ℤ) : ℚ) := by
      by_contra hneg
      have htop := gridValue_negative E G upper h (E.next x a y)
        (fun j ↦ b j - gridUnits E G upper x a y j) hneg
      rw [← bellmanTable_eq_gridValue] at htop
      exact (ne_of_lt hvy) htop
    have hq : (0 : ℚ) ≤ (b i - gridUnits E G upper x a y i : ℤ) :=
      nonneg_of_mul_nonneg_right (hall i) hpos
    exact_mod_cast hq

omit [LinearOrder A] in
/-- Any valid saved pointer table decodes strictly by lookup to a legal,
grid-feasible policy with the exact Bellman value. -/
theorem decodeSavedPointers_sound (upper : Bool) (H : ℕ)
    (ptr : SavedPointerTable X A p) (hptr : ValidPointerTable E G upper H ptr)
    (h : ℕ) (hh : h ≤ H) (x : X) (b : Fin p → ℤ)
    (hbBox : ∀ i, 0 ≤ b i ∧ b i ≤ G.cells i)
    (hv : gridValue E G upper h x b < ⊤) :
    ∃ π, decodeSavedPointers E G upper ptr h x b = some π ∧ Legal E h x π ∧
      gridFeasible E G upper h x b π ∧
      ((policyPoint E E.cost h x π).2 : WithTop ℚ) = gridValue E G upper h x b := by
  have hv' : bellmanTable E G upper h x b < ⊤ :=
    (bellmanTable_eq_gridValue E G upper h x b).symm ▸ hv
  induction h generalizing x b with
  | zero =>
    have hc : E.terminal x ∧ ∀ i, 0 ≤ G.mesh i * (b i : ℚ) := by
      by_contra hn
      simp [bellmanTable, hn] at hv'
    refine ⟨stopPolicy 0, by simp [decodeSavedPointers, hc], hc.1, ⟨trivial, hc.2⟩, ?_⟩
    rw [← bellmanTable_eq_gridValue]
    simp [bellmanTable, hc, policyPoint]
  | succ h ih =>
    by_cases ht : E.terminal x
    · have hb : ∀ i, 0 ≤ G.mesh i * (b i : ℚ) := by
        by_contra hn
        simp [bellmanTable, ht, hn] at hv'
      refine ⟨stopPolicy (h + 1), by simp [decodeSavedPointers, ht, hb], ht,
        ⟨trivial, hb⟩, ?_⟩
      rw [← bellmanTable_eq_gridValue]
      simp [bellmanTable, ht, hb, policyPoint, stopPolicy]
    · obtain ⟨a, hp, had, ha⟩ := hptr h (Nat.lt_of_succ_le hh) x b hbBox ht hv'
      let children := fun y ↦ decodeSavedPointers E G upper ptr h (E.next x a y)
        (fun i ↦ b i - gridUnits E G upper x a y i)
      let k := fun y ↦ (children y).getD (stopPolicy h)
      have hc (y : Y) (hy : y ∈ E.support x a) :
          (children y).isSome ∧ Legal E h (E.next x a y) (k y) ∧
          gridFeasible E G upper h (E.next x a y)
            (fun i ↦ b i - gridUnits E G upper x a y i) (k y) ∧
          ((policyPoint E E.cost h (E.next x a y) (k y)).2 : WithTop ℚ) =
            gridValue E G upper h (E.next x a y)
              (fun i ↦ b i - gridUnits E G upper x a y i) := by
        have hvy_tbl : bellmanTable E G upper h (E.next x a y)
            (fun i ↦ b i - gridUnits E G upper x a y i) < ⊤ :=
          (Finset.le_sup' _ hy).trans_lt (ha ▸ hv')
        have hbox' := child_balance_in_box E G upper h x a y b hbBox hvy_tbl
        have hvy : gridValue E G upper h (E.next x a y)
            (fun i ↦ b i - gridUnits E G upper x a y i) < ⊤ :=
          (bellmanTable_eq_gridValue E G upper h _ _) ▸ hvy_tbl
        obtain ⟨π, he, hl, hg, hvπ⟩ := ih (Nat.le_of_succ_le hh) _ _ hbox' hvy hvy_tbl
        have hk : k y = π := by simp [k, children, he]
        exact ⟨by simp [children, he], hk.symm ▸ hl, hk.symm ▸ hg, hk.symm ▸ hvπ⟩
      have hrem (y : Y) : (fun i ↦ G.mesh i * (b i : ℚ) -
          (if upper then upperCharge E G else lowerCharge E G) x a y i) =
          (fun i ↦ G.mesh i * ((b i - gridUnits E G upper x a y i : ℤ) : ℚ)) := by
        funext i
        rw [gridUnits_scaled, Int.cast_sub]
        ring
      have hπ := (budgetPredicate_act_iff E
        (if upper then upperCharge E G else lowerCharge E G) (zeroStep E G)
        h x (fun i ↦ G.mesh i * (b i : ℚ)) a k).mpr
        ⟨ht, had.1, fun y hy ↦ ⟨(had.2 y hy).1, (had.2 y hy).2,
          (hc y hy).2.1, by rw [hrem y]; exact (hc y hy).2.2.1⟩⟩
      refine ⟨Sum.inr (a, k), ?_, hπ.1, hπ.2, ?_⟩
      · simp only [decodeSavedPointers, ite_eq_right ht, hp]
        rw [ite_eq_left (fun y hy ↦ (hc y hy).1)]
      · rw [coe_policy_loss_act, ← bellmanTable_eq_gridValue, ← ha]
        have he (y : Y) (hy : y ∈ E.support x a) :
            ((policyPoint E E.cost h (E.next x a y) (k y)).2 : WithTop ℚ) =
              bellmanTable E G upper h (E.next x a y)
                (fun i ↦ b i - gridUnits E G upper x a y i) :=
          (hc y hy).2.2.2.trans (bellmanTable_eq_gridValue E G upper h _ _).symm
        apply le_antisymm
        · apply Finset.sup'_le (E.support_nonempty x a)
          intro y hy
          rw [he y hy]
          exact Finset.le_sup' (fun y ↦ bellmanTable E G upper h (E.next x a y)
            (fun i ↦ b i - gridUnits E G upper x a y i)) hy
        · apply Finset.sup'_le (E.support_nonempty x a)
          intro y hy
          rw [← he y hy]
          exact Finset.le_sup' (fun y ↦
            ((policyPoint E E.cost h (E.next x a y) (k y)).2 : WithTop ℚ)) hy

omit [LinearOrder A] in
/-- Operational extraction from any valid saved pointer table: pure pointer lookup
produces a legal, executable policy for both upper and lower roundings. -/
theorem decodeSavedPointers_sound_and_executable (upper : Bool) (H : ℕ)
    (ptr : SavedPointerTable X A p) (hptr : ValidPointerTable E G upper H ptr) (x : X)
    (hv : gridValue E G upper H x (fun i ↦ G.cells i) < ⊤) :
    ∃ π, decodeSavedPointers E G upper ptr H x (fun i ↦ G.cells i) = some π ∧
      Legal E H x π ∧
      ExecutableUnderBudget E H x
        (fun i ↦ if upper then G.budget i else G.budget i + H * G.mesh i) π ∧
      ((policyPoint E E.cost H x π).2 : WithTop ℚ) =
        gridValue E G upper H x (fun i ↦ G.cells i) := by
  obtain ⟨π, he, hl, hg, hvπ⟩ := decodeSavedPointers_sound E G upper H ptr hptr H le_rfl x
    (fun i ↦ G.cells i) (fun i ↦ ⟨Int.natCast_nonneg _, le_rfl⟩) hv
  refine ⟨π, he, hl, executable_of_resource_feasible E H x _ π hl ?_, hvπ⟩
  cases upper with
  | false => exact lower_replay_feasible E G H x π hg
  | true => exact upper_replay_feasible E G H x π hg

/-- Finite DP entries decode to legal, grid-feasible policies with exactly the
saved value. The proof follows the decoder, not finite enumeration of policies. -/
theorem decodePointerPolicy_sound (upper : Bool) (h : ℕ) (x : X) (b : Fin p → ℤ)
    (hbBox : ∀ i, 0 ≤ b i ∧ b i ≤ G.cells i)
    (hv : gridValue E G upper h x b < ⊤) :
    ∃ π, decodePointerPolicy E G upper h x b = some π ∧ Legal E h x π ∧
      gridFeasible E G upper h x b π ∧
      ((policyPoint E E.cost h x π).2 : WithTop ℚ) = gridValue E G upper h x b :=
  decodeSavedPointers_sound E G upper h (bellmanPointer E G upper)
    (bellmanPointer_valid E G upper h) h le_rfl x b hbBox hv

/-- J5 operational extraction: every supported prefix checks the actual rational
fee and the exact physical peak. Lower rounding uses precisely the stated slack. -/
theorem decodePointerPolicy_sound_and_executable (upper : Bool) (H : ℕ) (x : X)
    (hv : gridValue E G upper H x (fun i ↦ G.cells i) < ⊤) :
    ∃ π, decodePointerPolicy E G upper H x (fun i ↦ G.cells i) = some π ∧
      Legal E H x π ∧
      ExecutableUnderBudget E H x
        (fun i ↦ if upper then G.budget i else G.budget i + H * G.mesh i) π ∧
      ((policyPoint E E.cost H x π).2 : WithTop ℚ) =
        gridValue E G upper H x (fun i ↦ G.cells i) :=
  decodeSavedPointers_sound_and_executable E G upper H (bellmanPointer E G upper)
    (bellmanPointer_valid E G upper H) x hv

/-- Bounded integer grid coordinates `0 ≤ b_i ≤ G.cells i`. -/
abbrev GridBalance {p : ℕ} (G : BudgetGrid p) := ∀ i : Fin p, Fin (G.cells i + 1)

def GridBalance.toInt {p : ℕ} {G : BudgetGrid p} (b : GridBalance G) : Fin p → ℤ :=
  fun i ↦ (b i : ℤ)

def GridBalance.ofInt {p : ℕ} (G : BudgetGrid p) (b : Fin p → ℤ) : Option (GridBalance G) :=
  if h : ∀ i : Fin p, 0 ≤ b i ∧ b i ≤ G.cells i then
    some fun i ↦ ⟨(b i).toNat, by have := h i; omega⟩
  else none

omit [Fintype A] [Fintype Y] [LinearOrder A] [DecidableEq Y]
    [DecidablePred E.terminal] [∀ x, DecidablePred (E.enabled x)] in
theorem GridBalance.ofInt_eq_some {p : ℕ} (G : BudgetGrid p) (b : Fin p → ℤ)
    (h : ∀ i, 0 ≤ b i ∧ b i ≤ G.cells i) :
    ∃ gb, GridBalance.ofInt G b = some gb ∧ gb.toInt = b := by
  refine ⟨fun i ↦ ⟨(b i).toNat, by have := h i; omega⟩, by simp [GridBalance.ofInt, h], ?_⟩
  funext i
  have := (h i).1
  simp only [GridBalance.toInt]
  omega

def allFinPi : ∀ {p : ℕ} (bound : Fin p → ℕ), List (∀ i : Fin p, Fin (bound i + 1))
  | 0, _ => [fun i ↦ Fin.elim0 i]
  | _ + 1, bound =>
    (List.finRange (bound 0 + 1)).flatMap fun head ↦
      (allFinPi (fun i ↦ bound i.succ)).map fun tail ↦ Fin.cons head tail

omit [Fintype A] [Fintype Y] [LinearOrder A] [DecidableEq Y]
    [DecidablePred E.terminal] [∀ x, DecidablePred (E.enabled x)] in
theorem mem_allFinPi {p : ℕ} (bound : Fin p → ℕ) (f : ∀ i : Fin p, Fin (bound i + 1)) :
    f ∈ allFinPi bound := by
  induction p with
  | zero =>
    simp only [allFinPi, List.mem_singleton]
    funext i
    exact i.elim0
  | succ p ih =>
    simp only [allFinPi, List.mem_flatMap, List.mem_map]
    refine ⟨f 0, List.mem_finRange _, fun i ↦ f i.succ, ih _ _, ?_⟩
    funext i
    exact Fin.cases rfl (fun _ ↦ rfl) i

def assocLookup {α β : Type} [DecidableEq α] (k : α) : List (α × β) → Option β
  | [] => none
  | (a, v) :: rest => if k = a then some v else assocLookup k rest

omit [Fintype A] [Fintype Y] [LinearOrder A] [DecidableEq Y]
    [DecidablePred E.terminal] [∀ x, DecidablePred (E.enabled x)] in
theorem assocLookup_map {α β : Type} [DecidableEq α]
    (xs : List α) (f : α → β) {k : α} (hk : k ∈ xs) :
    assocLookup k (xs.map fun a ↦ (a, f a)) = some (f k) := by
  induction xs with
  | nil => cases hk
  | cons a as ih =>
    simp only [List.map_cons, assocLookup]
    by_cases hka : k = a
    · subst hka; simp
    · simp only [ite_eq_right hka]
      exact ih (by
        rcases List.mem_cons.mp hk with rfl | h
        · exact (hka rfl).elim
        · exact h)

/-- Single-pass action scan computing both the minimum value and the minimizing action
pointer from precomputed successor table lookups. -/
def scanBestAction (f : A → WithTop ℚ) : List A → WithTop ℚ × Option A
  | [] => (⊤, none)
  | a :: as =>
    let v := f a
    let prev := scanBestAction f as
    if v ≤ prev.1 then
      if v < ⊤ then (v, some a) else (⊤, none)
    else prev

omit [Fintype A] [Fintype Y] [LinearOrder A] [DecidableEq Y]
    [DecidablePred E.terminal] [∀ x, DecidablePred (E.enabled x)] in
theorem scanBestAction_le (f : A → WithTop ℚ) (as : List A) {a : A} (ha : a ∈ as) :
    (scanBestAction f as).1 ≤ f a := by
  induction as with
  | nil => cases ha
  | cons b bs ih =>
    simp only [scanBestAction]
    rcases List.mem_cons.mp ha with rfl | hbs
    · split_ifs with hle hlt
      · exact le_rfl
      · have htop : f a = ⊤ := eq_top_iff.mpr (not_lt.mp hlt)
        rw [htop]
      · exact (not_le.mp hle).le
    · have hih := ih hbs
      split_ifs with hle hlt
      · exact hle.trans hih
      · have htop : f b = ⊤ := eq_top_iff.mpr (not_lt.mp hlt)
        rw [htop] at hle
        exact (top_le_iff.mp hle) ▸ hih
      · exact hih

omit [Fintype A] [Fintype Y] [LinearOrder A] [DecidableEq Y]
    [DecidablePred E.terminal] [∀ x, DecidablePred (E.enabled x)] in
theorem le_scanBestAction (f : A → WithTop ℚ) (as : List A) {v : WithTop ℚ}
    (hv : ∀ a ∈ as, v ≤ f a) : v ≤ (scanBestAction f as).1 := by
  induction as with
  | nil => simp [scanBestAction]
  | cons b bs ih =>
    simp only [scanBestAction]
    have hb := hv b (List.mem_cons_self ..)
    have hbs := ih fun a ha ↦ hv a (List.mem_cons_of_mem _ ha)
    split_ifs with hle hlt
    · exact hb
    · exact le_top
    · exact hbs

omit [Fintype A] [Fintype Y] [LinearOrder A] [DecidableEq Y]
    [DecidablePred E.terminal] [∀ x, DecidablePred (E.enabled x)] in
theorem scanBestAction_attained (f : A → WithTop ℚ) (as : List A)
    (hlt : (scanBestAction f as).1 < ⊤) :
    ∃ a ∈ as, (scanBestAction f as).2 = some a ∧ f a = (scanBestAction f as).1 := by
  induction as with
  | nil => simp [scanBestAction] at hlt
  | cons b bs ih =>
    simp only [scanBestAction] at hlt ⊢
    split_ifs at hlt ⊢ with hle hltb
    · exact ⟨b, List.mem_cons_self .., rfl, rfl⟩
    · simp at hlt
    · obtain ⟨a, ha, hp, hf⟩ := ih hlt
      exact ⟨a, List.mem_cons_of_mem _ ha, hp, hf⟩

/-- Concrete finite materialized DP table storing both value and action-pointer layers
for horizons `0 .. H`. Each layer `h + 1` is computed strictly from the saved layer `h`. -/
structure MaterializedDPTable (X A : Type) {p : ℕ} (G : BudgetGrid p) (H : ℕ) where
  values : Fin (H + 1) → List ((X × GridBalance G) × WithTop ℚ)
  pointers : Fin (H + 1) → List ((X × GridBalance G) × Option A)

def lookupSavedValue [DecidableEq X] (G : BudgetGrid p)
    (vals : List ((X × GridBalance G) × WithTop ℚ)) (x : X) (b : Fin p → ℤ) : WithTop ℚ :=
  match GridBalance.ofInt G b with
  | none => ⊤
  | some gb => (assocLookup (x, gb) vals).getD ⊤

/-- Single-pass bottom-up DP population storing concrete value and action-pointer tables. -/
def populateDPTable [DecidableEq X] (upper : Bool) (states : List X) :
    (H : ℕ) → MaterializedDPTable X A G H
  | 0 =>
    let cells := states.flatMap fun x ↦ (allFinPi G.cells).map fun gb ↦ (x, gb)
    let val0 := cells.map fun k ↦ (k, if E.terminal k.1 then (E.loss k.1 : WithTop ℚ) else ⊤)
    let ptr0 := cells.map fun k ↦ (k, (none : Option A))
    ⟨fun _ ↦ val0, fun _ ↦ ptr0⟩
  | H + 1 =>
    let prev := populateDPTable upper states H
    let prevVals := prev.values (Fin.last H)
    let cells := states.flatMap fun x ↦ (allFinPi G.cells).map fun gb ↦ (x, gb)
    let nextEntries := cells.map fun k ↦
      (k, if E.terminal k.1 then ((E.loss k.1 : WithTop ℚ), (none : Option A))
        else scanBestAction (fun a ↦
          if gridActionAdmissible E G k.1 a then
            (E.support k.1 a).sup' (E.support_nonempty k.1 a) fun y ↦
              lookupSavedValue G prevVals (E.next k.1 a y)
                (fun i ↦ (k.2 i : ℤ) - gridUnits E G upper k.1 a y i)
          else ⊤) (Finset.univ.sort (· ≤ ·)))
    let nextVals := nextEntries.map fun e ↦ (e.1, e.2.1)
    let nextPtrs := nextEntries.map fun e ↦ (e.1, e.2.2)
    ⟨Fin.snoc prev.values nextVals, Fin.snoc prev.pointers nextPtrs⟩

/-- Pure lookup adapter over a materialized DP table: reads only the saved `pointers`
layer without invoking Bellman value evaluation or action minimization. -/
def MaterializedDPTable.lookupPointer [DecidableEq X] {p : ℕ} {G : BudgetGrid p} {H : ℕ}
    (tbl : MaterializedDPTable X A G H) : SavedPointerTable X A p :=
  fun h x b ↦
    if hh : h ≤ H then
      match GridBalance.ofInt G b with
      | none => none
      | some gb => (assocLookup (x, gb) (tbl.pointers ⟨h, Nat.lt_succ_of_le hh⟩)).join
    else none

omit [Fintype A] [Fintype Y] [LinearOrder A] [DecidableEq Y]
    [DecidablePred E.terminal] [∀ x, DecidablePred (E.enabled x)] in
private theorem mem_state_balance_cells {states : List X} (hstates : ∀ x, x ∈ states)
    (x : X) (gb : GridBalance G) :
    (x, gb) ∈ states.flatMap (fun x ↦ (allFinPi G.cells).map fun gb ↦ (x, gb)) := by
  simp only [List.mem_flatMap, List.mem_map]
  exact ⟨x, hstates x, gb, mem_allFinPi G.cells gb, rfl⟩

omit [Fintype A] [Fintype Y] [LinearOrder A] [DecidableEq Y]
    [DecidablePred E.terminal] [∀ x, DecidablePred (E.enabled x)] in
private theorem gridBalance_mesh_nonneg (gb : GridBalance G) (i : Fin p) :
    0 ≤ G.mesh i * (gb.toInt i : ℚ) := by
  apply mul_nonneg (G.mesh_nonneg i)
  unfold GridBalance.toInt
  exact_mod_cast Nat.cast_nonneg (gb i).val

omit [LinearOrder A] in
private theorem lookupSavedValue_eq_bellman [DecidableEq X] (upper : Bool) (h : ℕ)
    (vals : List ((X × GridBalance G) × WithTop ℚ))
    (hvals : ∀ (x : X) (gb : GridBalance G),
      assocLookup (x, gb) vals = some (bellmanTable E G upper h x gb.toInt))
    (x : X) (a : A) (y : Y) (gb : GridBalance G) :
    lookupSavedValue G vals (E.next x a y)
      (fun i ↦ (gb i : ℤ) - gridUnits E G upper x a y i) =
    bellmanTable E G upper h (E.next x a y)
      (fun i ↦ gb.toInt i - gridUnits E G upper x a y i) := by
  let b' : Fin p → ℤ := fun i ↦ (gb i : ℤ) - gridUnits E G upper x a y i
  change lookupSavedValue G vals (E.next x a y) b' = bellmanTable E G upper h (E.next x a y) b'
  unfold lookupSavedValue
  cases hof : GridBalance.ofInt G b' with
  | some gb' =>
    have hbox : ∀ i, 0 ≤ b' i ∧ b' i ≤ G.cells i := by
      by_contra hneg
      simp [GridBalance.ofInt, hneg] at hof
    obtain ⟨gb'', hof'', hto⟩ := GridBalance.ofInt_eq_some G b' hbox
    have hgb : gb' = gb'' := Option.some.inj (hof.symm.trans hof'')
    subst hgb
    dsimp only
    rw [hvals, Option.getD_some, hto]
  | none =>
    have hneg : ¬ ∀ i, 0 ≤ b' i ∧ b' i ≤ G.cells i := by
      intro hbox
      obtain ⟨gb'', hof'', _⟩ := GridBalance.ofInt_eq_some G b' hbox
      rw [hof''] at hof
      cases hof
    push Not at hneg
    obtain ⟨i, hi⟩ := hneg
    have hle : b' i ≤ G.cells i := by
      dsimp only [b']
      have hgn := gridUnits_nonneg E G upper x a y i
      have hgb := Nat.lt_succ_iff.mp (gb i).isLt
      omega
    have hlt : b' i < 0 := by
      by_contra hnn
      exact (not_le_of_gt (hi (not_lt.mp hnn))) hle
    have hmnz : G.mesh i ≠ 0 := by
      intro hz
      have hgu : gridUnits E G upper x a y i = 0 := by simp [gridUnits, hz]
      have : 0 ≤ b' i := by dsimp only [b']; rw [hgu]; omega
      omega
    have hmp : 0 < G.mesh i := lt_of_le_of_ne (G.mesh_nonneg i) (Ne.symm hmnz)
    have hneg_phys : ¬ ∀ j, 0 ≤ G.mesh j * (b' j : ℚ) := by
      intro hall
      have hmul := hall i
      have hbneg : (b' i : ℚ) < 0 := by exact_mod_cast hlt
      exact (not_lt_of_ge hmul) (mul_neg_of_pos_of_neg hmp hbneg)
    rw [bellmanTable_eq_gridValue, gridValue_negative E G upper h _ b' hneg_phys]

theorem populateDPTable_spec [DecidableEq X] (upper : Bool) (states : List X)
    (hstates : ∀ x, x ∈ states) (H : ℕ) :
    (∀ (h : Fin (H + 1)) (x : X) (gb : GridBalance G),
      assocLookup (x, gb) ((populateDPTable E G upper states H).values h) =
        some (bellmanTable E G upper h.val x gb.toInt)) ∧
    ValidPointerTable E G upper H (populateDPTable E G upper states H).lookupPointer := by
  induction H with
  | zero =>
    refine ⟨fun h x gb ↦ ?_, fun h hh ↦ (Nat.not_lt_zero h hh).elim⟩
    have hz : h.val = 0 := Nat.lt_one_iff.mp h.isLt
    rw [hz]
    have hmem := mem_state_balance_cells G hstates x gb
    have hlu := assocLookup_map
      (states.flatMap fun x ↦ (allFinPi G.cells).map fun gb ↦ (x, gb))
      (fun k ↦ if E.terminal k.1 then (E.loss k.1 : WithTop ℚ) else ⊤) hmem
    simpa [populateDPTable, bellmanTable, gridBalance_mesh_nonneg G gb] using hlu
  | succ H ih =>
    obtain ⟨ihVals, ihValid⟩ := ih
    let prev := populateDPTable E G upper states H
    let cells := states.flatMap fun x ↦ (allFinPi G.cells).map fun gb ↦ (x, gb)
    let fcell : (X × GridBalance G) → WithTop ℚ × Option A := fun k ↦
      if E.terminal k.1 then ((E.loss k.1 : WithTop ℚ), (none : Option A))
      else scanBestAction (fun a ↦
        if gridActionAdmissible E G k.1 a then
          (E.support k.1 a).sup' (E.support_nonempty k.1 a) fun y ↦
            lookupSavedValue G (prev.values (Fin.last H)) (E.next k.1 a y)
              (fun i ↦ (k.2 i : ℤ) - gridUnits E G upper k.1 a y i)
        else ⊤) (Finset.univ.sort (· ≤ ·))
    have hprev_eq (x : X) (gb : GridBalance G) :
        assocLookup (x, gb) (prev.values (Fin.last H)) =
          some (bellmanTable E G upper H x gb.toInt) := ihVals (Fin.last H) x gb
    have haction_eq (x : X) (gb : GridBalance G) (a : A) :
        (if gridActionAdmissible E G x a then
          (E.support x a).sup' (E.support_nonempty x a) fun y ↦
            lookupSavedValue G (prev.values (Fin.last H)) (E.next x a y)
              (fun i ↦ (gb i : ℤ) - gridUnits E G upper x a y i)
        else ⊤) = pointerActionValue E G upper H x gb.toInt a := by
      unfold pointerActionValue
      by_cases ha : gridActionAdmissible E G x a
      · simp only [ite_eq_left ha]
        apply Finset.sup'_congr (E.support_nonempty x a) rfl
        intro y _
        exact lookupSavedValue_eq_bellman E G upper H (prev.values (Fin.last H)) hprev_eq x a y gb
      · simp only [ite_eq_right ha]
    have hscan_val (x : X) (gb : GridBalance G) (hnt : ¬ E.terminal x) :
        (fcell (x, gb)).1 = bellmanTable E G upper (H + 1) x gb.toInt := by
      have hf : (fcell (x, gb)).1 =
          (scanBestAction (pointerActionValue E G upper H x gb.toInt)
            (Finset.univ.sort (· ≤ ·))).1 := by
        simp only [fcell, ite_eq_right hnt]
        congr 2
        funext a
        exact haction_eq x gb a
      rw [hf, bellmanTable, ite_eq_right hnt]
      apply le_antisymm
      · apply Finset.le_inf
        intro a _
        exact scanBestAction_le _ _ ((Finset.mem_sort _).2 (Finset.mem_univ a))
      · apply le_scanBestAction
        intro a _
        exact Finset.inf_le (Finset.mem_univ a)
    have hnext_val (x : X) (gb : GridBalance G) :
        (fcell (x, gb)).1 = bellmanTable E G upper (H + 1) x gb.toInt := by
      by_cases ht : E.terminal x
      · simp [fcell, bellmanTable, ht, gridBalance_mesh_nonneg G gb]
      · exact hscan_val x gb ht
    have hvals_succ : ∀ (h : Fin (H + 2)) (x : X) (gb : GridBalance G),
        assocLookup (x, gb) ((populateDPTable E G upper states (H + 1)).values h) =
          some (bellmanTable E G upper h.val x gb.toInt) := by
      intro h x gb
      refine Fin.lastCases ?_ (fun i ↦ ?_) h
      · simp only [populateDPTable, Fin.snoc_last]
        change assocLookup (x, gb)
          ((cells.map fun k ↦ (k, fcell k)).map fun e ↦ (e.1, e.2.1)) = _
        rw [List.map_map]
        have hlu := assocLookup_map cells (fun k ↦ (fcell k).1)
          (mem_state_balance_cells G hstates x gb)
        simpa [Function.comp_def, hnext_val x gb] using hlu
      · simpa [populateDPTable, prev, Fin.snoc_castSucc] using ihVals i x gb
    refine ⟨hvals_succ, ?_⟩
    intro h hh x b hbBox hnt hlt
    obtain ⟨gb, hof, hto⟩ := GridBalance.ofInt_eq_some G b hbBox
    by_cases hltH : h < H
    · obtain ⟨a, hp, had, ha⟩ := ihValid h hltH x b hbBox hnt hlt
      refine ⟨a, ?_, had, ha⟩
      have hh' : h + 1 ≤ H + 1 := Nat.succ_le_of_lt hh
      have hhprev : h + 1 ≤ H := Nat.succ_le_of_lt hltH
      have hidx : (⟨h + 1, Nat.lt_succ_of_le hh'⟩ : Fin (H + 2)) =
          (⟨h + 1, Nat.lt_succ_of_le hhprev⟩ : Fin (H + 1)).castSucc := rfl
      have hlp : (populateDPTable E G upper states (H + 1)).lookupPointer (h + 1) x b =
          prev.lookupPointer (h + 1) x b := by
        simp only [MaterializedDPTable.lookupPointer, dite_eq_left hh', dite_eq_left hhprev, hof]
        rw [hidx]
        simp only [populateDPTable, prev, Fin.snoc_castSucc]
      rw [hlp]
      exact hp
    · have heq : h = H := by omega
      subst heq
      have hlt_scan : (scanBestAction (pointerActionValue E G upper h x gb.toInt)
          (Finset.univ.sort (· ≤ ·))).1 < ⊤ := by
        have hv1 : (fcell (x, gb)).1 =
            (scanBestAction (pointerActionValue E G upper h x gb.toInt)
              (Finset.univ.sort (· ≤ ·))).1 := by
          simp only [fcell, ite_eq_right hnt]
          congr 2
          funext a
          exact haction_eq x gb a
        rw [← hv1, hnext_val x gb, hto]
        exact hlt
      obtain ⟨a, _, hp_scan, ha_val⟩ := scanBestAction_attained _ _ hlt_scan
      have hfv : pointerActionValue E G upper h x b a = bellmanTable E G upper (h + 1) x b := by
        rw [← hto, ha_val]
        have hv1 : (fcell (x, gb)).1 =
            (scanBestAction (pointerActionValue E G upper h x gb.toInt)
              (Finset.univ.sort (· ≤ ·))).1 := by
          simp only [fcell, ite_eq_right hnt]
          congr 2
          funext a'
          exact haction_eq x gb a'
        rw [← hv1, hnext_val x gb]
      have had : gridActionAdmissible E G x a := by
        by_contra hn
        simp [pointerActionValue, hn] at hfv
        exact (ne_of_lt hlt) hfv.symm
      refine ⟨a, ?_, had, by simpa [pointerActionValue, had] using hfv⟩
      have hh' : h + 1 ≤ h + 1 := le_rfl
      simp only [MaterializedDPTable.lookupPointer, dite_eq_left hh', hof]
      have hlu_ptr : assocLookup (x, gb)
          ((populateDPTable E G upper states (h + 1)).pointers (Fin.last (h + 1))) =
            some (fcell (x, gb)).2 := by
        simp only [populateDPTable, Fin.snoc_last]
        change assocLookup (x, gb)
          ((cells.map fun k ↦ (k, fcell k)).map fun e ↦ (e.1, e.2.2)) = _
        rw [List.map_map]
        simpa [Function.comp_def] using assocLookup_map cells (fun k ↦ (fcell k).2)
          (mem_state_balance_cells G hstates x gb)
      have hidx : (⟨h + 1, Nat.lt_succ_of_le hh'⟩ : Fin (h + 2)) = Fin.last (h + 1) := rfl
      rw [hidx, hlu_ptr, Option.join_some]
      have hp2 : (fcell (x, gb)).2 =
          (scanBestAction (pointerActionValue E G upper h x gb.toInt)
            (Finset.univ.sort (· ≤ ·))).2 := by
        simp only [fcell, ite_eq_right hnt]
        congr 2
        funext a'
        exact haction_eq x gb a'
      rw [hp2, hp_scan]

/-- End-to-end J5 table-materialization and pure-lookup extraction: `populateDPTable`
computes value and pointer layers bottom-up once, and `decodeSavedPointers` reads
only the saved pointers to reconstruct a legal, executable optimal policy. -/
theorem decodeMaterializedDPTable_sound_and_executable [DecidableEq X]
    (upper : Bool) (states : List X) (hstates : ∀ x, x ∈ states) (H : ℕ) (x : X)
    (hv : gridValue E G upper H x (fun i ↦ G.cells i) < ⊤) :
    let tbl := populateDPTable E G upper states H
    ∃ π, decodeSavedPointers E G upper tbl.lookupPointer H x (fun i ↦ G.cells i) = some π ∧
      Legal E H x π ∧
      ExecutableUnderBudget E H x
        (fun i ↦ if upper then G.budget i else G.budget i + H * G.mesh i) π ∧
      ((policyPoint E E.cost H x π).2 : WithTop ℚ) =
        gridValue E G upper H x (fun i ↦ G.cells i) :=
  decodeSavedPointers_sound_and_executable E G upper H
    (populateDPTable E G upper states H).lookupPointer
    (populateDPTable_spec E G upper states hstates H).2 x hv

end PointerTable

section DyadicArithmetic

theorem two_pow_mod_three (j : ℕ) : 2 ^ j % 3 = 1 ∨ 2 ^ j % 3 = 2 := by
  induction j with
  | zero => norm_num
  | succ j ih =>
    rw [pow_succ, Nat.mul_mod]
    rcases ih with h | h <;> rw [h] <;> norm_num

theorem dyadic_cells_positive (j : ℕ) : 1 ≤ 2 ^ j :=
  Nat.succ_le_of_lt (pow_pos (by decide) j)

theorem ceil_thirds_sum_of_nonzero_remainder (n : ℕ)
    (hn : n % 3 = 1 ∨ n % 3 = 2) :
    ⌈(n : ℚ) / 3⌉ + ⌈(2 * n : ℚ) / 3⌉ = (n : ℤ) + 1 := by
  rcases hn with hn | hn
  · have he : n = 3 * (n / 3) + 1 := by omega
    generalize hqdef : n / 3 = q at he
    have hq : (n : ℚ) = 3 * (q : ℚ) + 1 := by exact_mod_cast he
    have h₁ : ⌈(n : ℚ) / 3⌉ = (q : ℤ) + 1 := by
      apply Int.ceil_eq_iff.mpr
      constructor <;> push_cast <;> linarith
    have h₂ : ⌈(2 * n : ℚ) / 3⌉ = 2 * (q : ℤ) + 1 := by
      apply Int.ceil_eq_iff.mpr
      constructor <;> push_cast <;> linarith
    rw [h₁, h₂]
    omega
  · have he : n = 3 * (n / 3) + 2 := by omega
    generalize hqdef : n / 3 = q at he
    have hq : (n : ℚ) = 3 * (q : ℚ) + 2 := by exact_mod_cast he
    have h₁ : ⌈(n : ℚ) / 3⌉ = (q : ℤ) + 1 := by
      apply Int.ceil_eq_iff.mpr
      constructor <;> push_cast <;> linarith
    have h₂ : ⌈(2 * n : ℚ) / 3⌉ = 2 * (q : ℤ) + 2 := by
      apply Int.ceil_eq_iff.mpr
      constructor <;> push_cast <;> linarith
    rw [h₁, h₂]
    omega

/-- C81: every dyadic refinement overspends by exactly one integer grid cell. -/
theorem c81_dyadic_grid_never_closes_thirds (j : ℕ) :
    ⌈(2 ^ j : ℚ) / 3⌉ + ⌈(2 ^ (j + 1) : ℚ) / 3⌉ = (2 ^ j : ℤ) + 1 ∧
    (2 ^ j : ℤ) < ⌈(2 ^ j : ℚ) / 3⌉ + ⌈(2 ^ (j + 1) : ℚ) / 3⌉ := by
  have h := ceil_thirds_sum_of_nonzero_remainder (2 ^ j) (two_pow_mod_three j)
  push_cast at h
  rw [pow_succ]
  constructor
  · simpa [mul_comm] using h
  · have he : ⌈(2 ^ j : ℚ) / 3⌉ + ⌈(2 ^ j * 2 : ℚ) / 3⌉ = (2 ^ j : ℤ) + 1 := by
      simpa [mul_comm] using h
    omega

end DyadicArithmetic

section ThirdsMachine

inductive ThirdsState | initial | paidThird | success | exited
  deriving DecidableEq

instance : Fintype ThirdsState where
  elems := {.initial, .paidThird, .success, .exited}
  complete := by intro x; cases x <;> simp

inductive ThirdsAction | pay_1_3 | pay_2_3 | exit
  deriving DecidableEq

instance : Fintype ThirdsAction where
  elems := {.pay_1_3, .pay_2_3, .exit}
  complete := by intro x; cases x <;> simp

def thirdsModel : ExecutionModel ThirdsState ThirdsAction Unit 1 where
  support := fun _ _ ↦ {()}
  support_nonempty := by intro x a; simp
  next := fun x a _ ↦ match x, a with
    | _, .exit => .exited
    | .initial, .pay_1_3 => .paidThird
    | .paidThird, .pay_2_3 => .success
    | _, _ => x
  enabled := fun x a ↦ match x, a with
    | .initial, .pay_1_3 | .paidThird, .pay_2_3 | .initial, .exit | .paidThird, .exit => True
    | _, _ => False
  cost := fun _ a _ _ ↦ match a with | .pay_1_3 => 1 / 3 | .pay_2_3 => 2 / 3 | .exit => 0
  cost_nonneg := by intro x a y i; cases a <;> norm_num
  peak := fun _ _ _ ↦ 0
  capacity := 1
  terminal := fun x ↦ x = .success ∨ x = .exited
  loss := fun x ↦ if x = .exited then 1 else 0

def thirdsSuccess : CausalPolicy ThirdsAction Unit 2 :=
  Sum.inr (.pay_1_3, fun _ ↦ Sum.inr (.pay_2_3, fun _ ↦ ()))

def thirdsExit : CausalPolicy ThirdsAction Unit 2 :=
  Sum.inr (.exit, fun _ ↦ Sum.inl ())

theorem thirds_success_and_exit_legal :
    Legal thirdsModel 2 .initial thirdsSuccess ∧ Legal thirdsModel 2 .initial thirdsExit := by
  norm_num [Legal, thirdsModel, thirdsSuccess, thirdsExit]

theorem policy_loss_nonneg {X A Y : Type} {p : ℕ} (E : ExecutionModel X A Y p)
    (hE : ∀ x, 0 ≤ E.loss x) (h : ℕ) (x : X) (π : CausalPolicy A Y h) :
    0 ≤ (policyPoint E E.cost h x π).2 := by
  induction h generalizing x with
  | zero => exact hE x
  | succ h ih =>
    cases π with
    | inl _ => exact hE x
    | inr ak =>
      obtain ⟨y, hy⟩ := E.support_nonempty x ak.1
      exact (ih (E.next x ak.1 y) (ak.2 y)).trans (Finset.le_sup'
        (fun y ↦ (policyPoint E E.cost h (E.next x ak.1 y) (ak.2 y)).2) hy)

theorem policyValue_nonneg {X A Y : Type} {p : ℕ} [Fintype A] [Fintype Y]
    (E : ExecutionModel X A Y p) (hE : ∀ x, 0 ≤ E.loss x)
    (h : ℕ) (x : X) (F : CausalPolicy A Y h → Prop) : 0 ≤ policyValue E h x F := by
  apply le_policyValue
  intro π _ _
  exact_mod_cast policy_loss_nonneg E hE h x π

/-- Every successful two-action tree must pay both fees, in their stated order. -/
theorem thirds_policy_cases (d : ThirdsState → ThirdsAction → Unit → Fin 1 → ℚ)
    (π : CausalPolicy ThirdsAction Unit 2) (hπ : Legal thirdsModel 2 .initial π) :
    (policyPoint thirdsModel d 2 .initial π).2 = 1 ∨
    ((policyPoint thirdsModel d 2 .initial π).2 = 0 ∧
      (policyPoint thirdsModel d 2 .initial π).1 =
        fun i ↦ d .initial .pay_1_3 () i + d .paidThird .pay_2_3 () i) := by
  cases π with
  | inl _ => simp [Legal, thirdsModel] at hπ
  | inr ak =>
    rcases ak with ⟨a, k⟩
    have hk := (hπ.2.2 () (by simp [thirdsModel])).2
    cases a with
    | pay_2_3 => simp [Legal, thirdsModel] at hπ
    | pay_1_3 =>
      cases he : k () with
      | inl _ => simp [he, Legal, thirdsModel] at hk
      | inr bk =>
        rcases bk with ⟨b, l⟩
        cases b with
        | pay_1_3 => simp [he, Legal, thirdsModel] at hk
        | pay_2_3 =>
          right
          simp [policyPoint, thirdsModel, he]
        | exit =>
          left
          simp [policyPoint, thirdsModel, he]
    | exit =>
      cases he : k () with
      | inl _ =>
        left
        simp [policyPoint, thirdsModel, he]
      | inr bk => simp [he, Legal, thirdsModel] at hk

def unitBudgetGrid (n : ℕ) (hn : 1 ≤ n) : BudgetGrid 1 where
  budget := fun _ ↦ 1
  budget_nonneg := by intro i; norm_num
  cells := fun _ ↦ n
  cells_pos := by intro i hi; exact hn
  cells_zero := by intro i hi; norm_num at hi

theorem thirds_exact_value : exactValue thirdsModel 2 .initial (fun _ ↦ 1) = 0 := by
  apply le_antisymm
  · have hp := policyValue_le thirdsModel 2 .initial
      (fun π ↦ ∀ i, (policyPoint thirdsModel thirdsModel.cost 2 .initial π).1 i ≤ 1)
      thirdsSuccess thirds_success_and_exit_legal.1
      (by norm_num [policyPoint, thirdsModel, thirdsSuccess])
    simpa [exactValue, policyPoint, thirdsModel, thirdsSuccess] using hp
  · exact policyValue_nonneg thirdsModel (by intro x; simp [thirdsModel]; split <;> norm_num) _ _ _

theorem thirds_lower_value (n : ℕ) (hn : 1 ≤ n) :
    Vlower thirdsModel (unitBudgetGrid n hn) 2 .initial (fun _ ↦ n) = 0 := by
  apply le_antisymm
  · have h := (thmJ5_two_sided_budget_quantization_sandwich_and_slack
      thirdsModel (unitBudgetGrid n hn) 2 .initial).1
    simpa [unitBudgetGrid, thirds_exact_value] using h
  · exact policyValue_nonneg thirdsModel (by intro x; simp [thirdsModel]; split <;> norm_num) _ _ _

theorem thirds_upper_exit_bound (n : ℕ) (hn : 1 ≤ n) :
    Vupper thirdsModel (unitBudgetGrid n hn) 2 .initial (fun _ ↦ n) ≤ 1 := by
  have hp := policyValue_le thirdsModel 2 .initial _ thirdsExit thirds_success_and_exit_legal.2
    (show gridFeasible thirdsModel (unitBudgetGrid n hn) true 2 .initial (fun _ ↦ n) thirdsExit from by
      constructor
      · simp [PolicyGuard, zeroStep, unitBudgetGrid, thirdsModel, thirdsExit]
      · intro i
        simpa [policyPoint, thirdsExit, thirdsModel, upperCharge, roundedUpper, unitBudgetGrid,
          BudgetGrid.mesh] using (show (0 : ℚ) ≤ (1 / n : ℚ) * n from
            mul_nonneg (div_nonneg (by norm_num) (Nat.cast_nonneg n)) (Nat.cast_nonneg n)))
  simpa [Vupper, policyPoint, thirdsExit, thirdsModel] using hp

theorem thirds_upper_dyadic_value (j : ℕ) :
    Vupper thirdsModel (unitBudgetGrid (2 ^ j) (dyadic_cells_positive j)) 2 .initial (fun _ ↦ 2 ^ j) = 1 := by
  let n := 2 ^ j
  have hn : (0 : ℚ) < n := by dsimp [n]; positivity
  have hne : (n : ℚ) ≠ 0 := ne_of_gt hn
  have hround := (c81_dyadic_grid_never_closes_thirds j).1
  have hr : (⌈(n : ℚ) / 3⌉ : ℚ) + (⌈(2 * n : ℚ) / 3⌉ : ℚ) = n + 1 := by
    exact_mod_cast (by simpa [n, pow_succ, mul_comm] using hround :
      ⌈(n : ℚ) / 3⌉ + ⌈(2 * n : ℚ) / 3⌉ = (n : ℤ) + 1)
  apply le_antisymm (thirds_upper_exit_bound _ _)
  apply le_policyValue thirdsModel 2 .initial
  intro π hπ hF
  rcases thirds_policy_cases (upperCharge thirdsModel
    (unitBudgetGrid n (by dsimp [n]; exact dyadic_cells_positive j))) π hπ with hl | ⟨_, hc⟩
  · have hsame := policy_loss_independent thirdsModel thirdsModel.cost
      (upperCharge thirdsModel (unitBudgetGrid n (by dsimp [n]; exact dyadic_cells_positive j))) 2 .initial π
    rw [hsame, hl]
    norm_num
  · have hb := hF.2 0
    change (policyPoint thirdsModel
      (upperCharge thirdsModel (unitBudgetGrid n (by dsimp [n]; exact dyadic_cells_positive j)))
      2 .initial π).1 0 ≤ (1 / (n : ℚ)) * n at hb
    rw [hc] at hb
    have he₁ : (1 / 3 : ℚ) / (1 / n) = n / 3 := by field_simp
    have he₂ : (2 / 3 : ℚ) / (1 / n) = 2 * n / 3 := by field_simp
    have hδne : (1 / (n : ℚ)) ≠ 0 := div_ne_zero one_ne_zero hne
    simp only [upperCharge, thirdsModel, unitBudgetGrid, BudgetGrid.mesh,
      roundedUpper, ite_eq_right hδne, he₁, he₂] at hb
    have hs : (1 / n : ℚ) * ((⌈(n : ℚ) / 3⌉ : ℚ) + (⌈(2 * n : ℚ) / 3⌉ : ℚ)) =
        (1 / n : ℚ) * (n + 1) := congrArg (fun t : ℚ ↦ (1 / n : ℚ) * t) hr
    have hcancel : (1 / n : ℚ) * n = 1 := by field_simp
    have hp : 0 < (1 / n : ℚ) := div_pos (by norm_num) hn
    exfalso
    nlinarith

theorem c81_dyadic_transducer_permanent_gap (j : ℕ) :
    Vlower thirdsModel (unitBudgetGrid (2 ^ j) (dyadic_cells_positive j)) 2 .initial (fun _ ↦ 2 ^ j) = 0 ∧
    exactValue thirdsModel 2 .initial (fun _ ↦ 1) = 0 ∧
    Vupper thirdsModel (unitBudgetGrid (2 ^ j) (dyadic_cells_positive j)) 2 .initial (fun _ ↦ 2 ^ j) = 1 :=
  ⟨thirds_lower_value _ _, thirds_exact_value, thirds_upper_dyadic_value j⟩

theorem c81_denominator_aligned_grid_closes :
    Vlower thirdsModel (unitBudgetGrid 3 (by norm_num)) 2 .initial (fun _ ↦ 3) = 0 ∧
    exactValue thirdsModel 2 .initial (fun _ ↦ 1) = 0 ∧
    Vupper thirdsModel (unitBudgetGrid 3 (by norm_num)) 2 .initial (fun _ ↦ 3) = 0 := by
  refine ⟨thirds_lower_value _ _, thirds_exact_value, le_antisymm ?_ ?_⟩
  · have hp := policyValue_le thirdsModel 2 .initial _ thirdsSuccess thirds_success_and_exit_legal.1
      (show gridFeasible thirdsModel (unitBudgetGrid 3 (by norm_num)) true 2 .initial
        (fun _ ↦ 3) thirdsSuccess from by
        norm_num [gridFeasible, PolicyGuard, zeroStep, unitBudgetGrid, thirdsModel,
          thirdsSuccess, policyPoint, upperCharge, roundedUpper, BudgetGrid.mesh])
    simpa [Vupper, policyPoint, thirdsModel, thirdsSuccess] using hp
  · exact policyValue_nonneg thirdsModel (by intro x; simp [thirdsModel]; split <;> norm_num) _ _ _

end ThirdsMachine

section ObservationConsistency

/-- A finite two-mode experiment: the selected action is compared with the revealed mode. -/
def modePeekingExample : ExecutionModel (Option (Bool × Bool)) Bool Bool 1 where
  support := fun _ _ ↦ {false, true}
  support_nonempty := by intro x a; simp
  next := fun _ a y ↦ some (a, y)
  enabled := fun x _ ↦ x = none
  cost := fun _ a y _ ↦ if a = y then 0 else 1
  cost_nonneg := by intro x a y i; split <;> norm_num
  peak := fun _ _ _ ↦ 1
  capacity := 1
  terminal := fun x ↦ x.isSome = true
  loss := fun x ↦ match x with | none => 0 | some (a, y) => if a = y then 0 else 1

def modePeekingRelation (θ : Bool) (_ : Option (Bool × Bool)) (_ : Bool)
    (y θ' : Bool) : Prop := y = θ ∧ θ' = θ

def modePeekingTransducer : PaidDiscoveryTransducer (Option (Bool × Bool)) Bool Bool Bool where
  transition := modePeekingRelation
  publicUpdate := fun _ a y ↦ some (a, y)
  support := fun x _ ↦ x.val.2
  support_nonempty := fun x _ ↦ x.property
  support_iff := by
    intro x a y
    constructor
    · intro hy
      exact ⟨y, hy, y, rfl, rfl⟩
    · rintro ⟨θ, hθ, θ', hy, _⟩
      simpa only [hy] using hθ

def modePeekingInitial : InfoState (Option (Bool × Bool)) Bool :=
  ⟨(none, {false, true}), by simp⟩

theorem modePeeking_initial_two_hidden_modes :
    modePeekingInitial.val.2.card = 2 ∧
      ∀ a, modePeekingTransducer.support modePeekingInitial a = {false, true} := by
  exact ⟨by decide, fun _ ↦ rfl⟩

theorem observation_consistency_clairvoyance_separation :
    (∀ θ : Bool, ∃ a : Bool, (if a = θ then (0 : ℚ) else 1) = 0) ∧
    (∀ a : Bool,
      policyPoint modePeekingExample modePeekingExample.cost 1 none
        (Sum.inr (a, fun _ ↦ ())) = ((fun _ ↦ 1), 1)) ∧
    (∀ a : Bool, ∃ θ : Bool, (0 : ℚ) < (if a = θ then 0 else 1)) := by
  refine ⟨fun θ ↦ ⟨θ, by simp⟩, ?_, ?_⟩
  · intro a
    cases a <;> ext i <;>
      norm_num [policyPoint, modePeekingExample, Finset.sup'_insert, Finset.sup'_singleton]
  · intro a
    exact ⟨!a, by cases a <;> norm_num⟩

theorem every_observation_consistent_policy_pays_the_separation
    (π : CausalPolicy Bool Bool 1) (hπ : Legal modePeekingExample 1 none π) :
    policyPoint modePeekingExample modePeekingExample.cost 1 none π = ((fun _ ↦ 1), 1) := by
  cases π with
  | inl _ => simp [Legal, modePeekingExample] at hπ
  | inr ak =>
    rcases ak with ⟨a, k⟩
    have hk : k = (fun _ ↦ ()) := by
      funext y
      exact @Subsingleton.elim Unit (by infer_instance) (k y) ()
    rw [hk]
    exact observation_consistency_clairvoyance_separation.2.1 a

end ObservationConsistency

section ManifestMachine

inductive ManifestPhase | q₀ | q₁ | q₂ | complete | exited
  deriving DecidableEq

instance : Fintype ManifestPhase where
  elems := {.q₀, .q₁, .q₂, .complete, .exited}
  complete := by intro x; cases x <;> simp

inductive ManifestAction | probe | build (root : Bool) | direct | cached | evict | exit
  deriving DecidableEq

instance : Fintype ManifestAction where
  elems := {.probe, .build false, .build true, .direct, .cached, .evict, .exit}
  complete := by intro x; cases x with | build r => cases r <;> simp | _ => simp

/-- A single cache slot enforces capacity one structurally. The unbounded paid
ledger records actual fees and imposes no action or horizon restriction. -/
structure ManifestState where
  phase : ManifestPhase
  cache : Option Bool
  known : Option Bool
  billed : ℕ
  deriving DecidableEq

def manifestInitial : ManifestState := ⟨.q₀, none, none, 0⟩

def manifestActions : List ManifestAction :=
  [.probe, .build false, .build true, .direct, .cached, .evict, .exit]

def manifestFee : ManifestAction → ℕ
  | .probe => 1
  | .build _ => 3
  | .direct => 2
  | .cached | .evict | .exit => 0

def manifestTerminal (x : ManifestState) : Bool :=
  x.phase == .complete || x.phase == .exited

def manifestEnabled (allowProbe allowExit : Bool) (x : ManifestState) (a : ManifestAction) : Bool :=
  !manifestTerminal x &&
    match a with
    | .probe => allowProbe && x.known.isNone
    | .build r => decide (x.cache ≠ some r)
    | .direct => true
    | .cached => x.cache.isSome && (x.phase == .q₀ || x.cache == x.known)
    | .evict => x.cache.isSome
    | .exit => allowExit

def manifestReveals (x : ManifestState) (a : ManifestAction) : Bool :=
  x.known.isNone && (a == .probe || (x.phase == .q₀ && (a == .direct || a == .cached)))

def manifestOutcomes (x : ManifestState) (a : ManifestAction) : List (Option Bool) :=
  if manifestReveals x a then [some false, some true] else [none]

def manifestAdvance : ManifestPhase → ManifestPhase
  | .q₀ => .q₁
  | .q₁ => .q₂
  | .q₂ => .complete
  | x => x

def manifestNext (x : ManifestState) (a : ManifestAction) (y : Option Bool) : ManifestState where
  phase := match a with
    | .direct | .cached => manifestAdvance x.phase
    | .exit => .exited
    | _ => x.phase
  cache := match a with | .build r => some r | .evict => none | _ => x.cache
  known := match y with | some r => some r | none => x.known
  billed := x.billed + manifestFee a

/-- The hidden root is persistent; probes and the first service reveal it. -/
def manifestTransition (θ : Bool) (x : ManifestState) (a : ManifestAction)
    (y : Option Bool) (θ' : Bool) : Prop :=
  θ' = θ ∧ (if manifestReveals x a then y = some θ else y = none)

def manifestPaidDiscovery : PaidDiscoveryTransducer ManifestState Bool ManifestAction (Option Bool) where
  transition := manifestTransition
  publicUpdate := manifestNext
  support := fun x a ↦ if manifestReveals x.val.1 a then x.val.2.image some else {none}
  support_nonempty := by
    intro x a
    split
    · exact x.property.image some
    · simp
  support_iff := by
    intro x a y
    by_cases hr : manifestReveals x.val.1 a = true
    · simp only [hr, ite_true, Finset.mem_image, manifestTransition]
      constructor
      · rintro ⟨θ, hθ, hy⟩
        exact ⟨θ, hθ, θ, rfl, hy.symm⟩
      · rintro ⟨θ, hθ, θ', _, hy⟩
        exact ⟨θ, hθ, hy.symm⟩
    · simp only [hr, Bool.false_eq_true, ite_false, Finset.mem_singleton, manifestTransition]
      constructor
      · intro hy
        obtain ⟨θ, hθ⟩ := x.property
        exact ⟨θ, hθ, θ, rfl, hy⟩
      · rintro ⟨θ, _, θ', _, hy⟩
        exact hy

def manifestInfoState (x : ManifestState) : InfoState ManifestState Bool :=
  ⟨(x, match x.known with | none => {false, true} | some r => {r}), by
    cases x.known <;> simp⟩

theorem manifest_info_support_eq (x : ManifestState) (a : ManifestAction) :
    manifestPaidDiscovery.support (manifestInfoState x) a = (manifestOutcomes x a).toFinset := by
  by_cases hr : manifestReveals x a = true
  · have hn : x.known = none := by
      cases he : x.known with
      | none => rfl
      | some r => simp [manifestReveals, he] at hr
    simp [manifestPaidDiscovery, manifestInfoState, manifestOutcomes, hr, hn]
  · simp [manifestPaidDiscovery, manifestInfoState, manifestOutcomes, hr]

/-- The concrete public-state DP is the unified belief/configuration transducer
on its canonical information states; no hidden-mode argument reaches the policy. -/
theorem manifest_unified_update_eq (x : ManifestState) (a : ManifestAction) (y : Option Bool)
    (hy : y ∈ manifestPaidDiscovery.support (manifestInfoState x) a) :
    unifiedUpdate manifestPaidDiscovery (manifestInfoState x) a y hy =
      manifestInfoState (manifestNext x a y) := by
  classical
  apply Subtype.ext
  apply Prod.ext
  · rfl
  · change updatedBelief manifestPaidDiscovery (manifestInfoState x) a y = _
    rw [manifest_info_support_eq] at hy
    by_cases hr : manifestReveals x a = true
    · have hn : x.known = none := by
        cases he : x.known with
        | none => rfl
        | some r => simp [manifestReveals, he] at hr
      have hys : y = some false ∨ y = some true := by simpa [manifestOutcomes, hr] using hy
      rcases hys with rfl | rfl <;> ext θ <;> cases θ <;>
        simp [updatedBelief, manifestPaidDiscovery, manifestTransition, manifestInfoState,
          manifestNext, hr, hn]
    · have hys : y = none := by simpa [manifestOutcomes, hr] using hy
      subst y
      ext θ
      simp [updatedBelief, manifestPaidDiscovery, manifestTransition, manifestInfoState,
        manifestNext, hr]

/-- The cost objective minimizes successful completion cost. The loss objective
additionally permits the explicit, counted exit with loss one. -/
def manifestModel (allowProbe costObjective : Bool) :
    ExecutionModel ManifestState ManifestAction (Option Bool) 1 where
  support := fun x a ↦ (manifestOutcomes x a).toFinset
  support_nonempty := by
    intro x a
    simp only [manifestOutcomes]
    split <;> simp
  next := manifestNext
  enabled := fun x a ↦ manifestEnabled allowProbe (!costObjective) x a = true
  cost := fun _ a _ _ ↦ manifestFee a
  cost_nonneg := by intro x a y i; exact Nat.cast_nonneg _
  peak := fun x a _ ↦ if a = .evict ∧ x.cache = none then 0 else 1
  capacity := 1
  terminal := fun x ↦ manifestTerminal x = true
  loss := fun x ↦ if costObjective then x.billed else if x.phase = .exited then 1 else 0

def manifestLoss (costObjective : Bool) (x : ManifestState) : WithTop ℚ :=
  if costObjective then (x.billed : ℚ) else if x.phase = .exited then 1 else 0

theorem manifestLoss_eq_model_loss (probe cost : Bool) (x : ManifestState) :
    manifestLoss cost x = ((manifestModel probe cost).loss x : WithTop ℚ) := by
  cases cost with
  | true => rfl
  | false =>
    by_cases he : x.phase = .exited <;> simp [manifestLoss, manifestModel, he]

def manifestMinList (xs : List (WithTop ℚ)) : WithTop ℚ := xs.foldr min ⊤
def manifestMaxList (xs : List (WithTop ℚ)) : WithTop ℚ := xs.foldr max 0

/-- An executable integer-budget Bellman table for the concrete finite machine.
`fees` changes only rounded accounting; transitions and physical capacity stay exact. -/
def manifestTable (allowProbe costObjective : Bool) (fees : ManifestAction → ℕ) :
    ℕ → ManifestState → ℕ → WithTop ℚ
  | 0, x, _ => if manifestTerminal x then manifestLoss costObjective x else ⊤
  | h + 1, x, b => if manifestTerminal x then manifestLoss costObjective x else
    manifestMinList (manifestActions.map fun a ↦
      if manifestEnabled allowProbe (!costObjective) x a && decide (fees a ≤ b) then
        manifestMaxList ((manifestOutcomes x a).map fun y ↦
          manifestTable allowProbe costObjective fees h (manifestNext x a y) (b - fees a))
      else ⊤)

/-- Exact minimax cost is the terminal paid ledger, with a redundant budget of 15. -/
def manifestMinimaxCost (allowProbe : Bool) (H : ℕ) : WithTop ℚ :=
  manifestTable allowProbe true manifestFee H manifestInitial 15

def manifestGridFees (upper : Bool) (n : ℕ) (a : ManifestAction) : ℕ :=
  if upper then ⌈((manifestFee a : ℚ) * n) / 4⌉₊ else ⌊((manifestFee a : ℚ) * n) / 4⌋₊

theorem budgetValue_negative {X A Y : Type} {p : ℕ} [Fintype A] [Fintype Y]
    (E : ExecutionModel X A Y p) (d : X → A → Y → Fin p → ℚ)
    (hd : ∀ x a y i, 0 ≤ d x a y i) (G : X → A → Y → Prop)
    (h : ℕ) (x : X) (B : Fin p → ℚ) (i : Fin p) (hB : B i < 0) :
    budgetValue E d G h x B = ⊤ := by
  apply top_le_iff.mp
  apply le_policyValue
  intro π _ hπ
  have hn := policy_resource_nonneg E d hd h x π i
  exact (not_le_of_gt hB (hn.trans (hπ.2 i))).elim

section AffordableActions

attribute [local instance] Classical.propDecidable

theorem bellmanAction_affordable {X A Y : Type} {p : ℕ} [Fintype A] [Fintype Y]
    (E : ExecutionModel X A Y p) (d : X → A → Y → Fin p → ℚ)
    (hd : ∀ x a y i, 0 ≤ d x a y i) (G : X → A → Y → Prop)
    (h : ℕ) (x : X) (B : Fin p → ℚ) (a : A) :
    bellmanAction E d G h x B a =
      if E.enabled x a ∧ ∀ y ∈ E.support x a,
          E.peak x a y ≤ E.capacity ∧ G x a y ∧ ∀ i, d x a y i ≤ B i then
        (E.support x a).sup' (E.support_nonempty x a)
          (fun y ↦ budgetValue E d G h (E.next x a y) (fun i ↦ B i - d x a y i)) else ⊤ := by
  classical
  by_cases ha : E.enabled x a ∧ ∀ y ∈ E.support x a, E.peak x a y ≤ E.capacity ∧ G x a y
  · rw [bellmanAction, ite_eq_left ha]
    by_cases hc : ∀ y ∈ E.support x a, ∀ i, d x a y i ≤ B i
    · rw [ite_eq_left ⟨ha.1, fun y hy ↦ ⟨(ha.2 y hy).1, (ha.2 y hy).2, hc y hy⟩⟩]
    · have hn : ¬ (E.enabled x a ∧ ∀ y ∈ E.support x a,
          E.peak x a y ≤ E.capacity ∧ G x a y ∧ ∀ i, d x a y i ≤ B i) := by
        intro ht
        exact hc fun y hy ↦ (ht.2 y hy).2.2
      rw [ite_eq_right hn]
      push Not at hc
      obtain ⟨y, hy, i, hi⟩ := hc
      have hz := budgetValue_negative E d hd G h (E.next x a y)
        (fun i ↦ B i - d x a y i) i (sub_neg.mpr hi)
      apply top_le_iff.mp
      rw [← hz]
      exact Finset.le_sup'
        (fun y ↦ budgetValue E d G h (E.next x a y) (fun i ↦ B i - d x a y i)) hy
  · have hn : ¬ (E.enabled x a ∧ ∀ y ∈ E.support x a,
        E.peak x a y ≤ E.capacity ∧ G x a y ∧ ∀ i, d x a y i ≤ B i) := by
      intro ht
      exact ha ⟨ht.1, fun y hy ↦ ⟨(ht.2 y hy).1, (ht.2 y hy).2.1⟩⟩
    simp only [bellmanAction, ite_eq_right ha, ite_eq_right hn]

end AffordableActions

theorem manifestMinList_eq_inf (f : ManifestAction → WithTop ℚ) :
    manifestMinList (manifestActions.map f) = (Finset.univ : Finset ManifestAction).inf f := by
  change _ = ({.probe, .build false, .build true, .direct, .cached, .evict, .exit} :
    Finset ManifestAction).inf f
  simp [manifestMinList, manifestActions, Finset.inf_insert]

theorem manifestMaxList_eq_sup (x : ManifestState) (a : ManifestAction)
    (f : Option Bool → WithTop ℚ) (hf : ∀ y ∈ (manifestOutcomes x a).toFinset, 0 ≤ f y) :
    manifestMaxList ((manifestOutcomes x a).map f) =
      ((manifestModel true false).support x a).sup'
        ((manifestModel true false).support_nonempty x a) f := by
  by_cases hr : manifestReveals x a = true
  · have ht : 0 ≤ f (some true) := hf _ (by simp [manifestOutcomes, hr])
    simp [manifestMaxList, manifestOutcomes, hr, manifestModel, max_eq_left ht]
  · have ht : 0 ≤ f none := hf _ (by simp [manifestOutcomes, hr])
    simp [manifestMaxList, manifestOutcomes, hr, manifestModel, max_eq_left ht]

theorem manifest_peak_safe (probe cost : Bool) (x : ManifestState)
    (a : ManifestAction) (y : Option Bool) :
    (manifestModel probe cost).peak x a y ≤ (manifestModel probe cost).capacity := by
  change (if a = .evict ∧ x.cache = none then (0 : ℚ) else 1) ≤ 1
  split <;> norm_num

theorem manifest_loss_nonneg (cost : Bool) (x : ManifestState) :
    0 ≤ (manifestModel true cost).loss x := by
  cases cost <;> dsimp only [manifestModel] <;> split_ifs <;> positivity

/-- The executable concrete table is the generic finite-policy optimum, rather
than an unrelated numerical recurrence. -/
theorem manifestTable_correct (probe cost : Bool) (fees : ManifestAction → ℕ)
    (h : ℕ) (x : ManifestState) (b : ℕ) :
    manifestTable probe cost fees h x b =
      budgetValue (manifestModel probe cost) (fun _ a _ _ ↦ (fees a : ℚ))
        (fun _ _ _ ↦ True) h x (fun _ ↦ (b : ℚ)) := by
  classical
  induction h generalizing x b with
  | zero =>
    by_cases hx : manifestTerminal x = true
    · rw [manifestTable, ite_eq_left hx,
        budgetValue_terminal _ _ _ _ _ _ hx (fun _ ↦ Nat.cast_nonneg b)]
      exact manifestLoss_eq_model_loss probe cost x
    · rw [manifestTable, ite_eq_right hx, budgetValue_zero_nonterminal _ _ _ _ _ hx]
  | succ h ih =>
    by_cases hx : manifestTerminal x = true
    · rw [manifestTable, ite_eq_left hx,
        budgetValue_terminal _ _ _ _ _ _ hx (fun _ ↦ Nat.cast_nonneg b)]
      exact manifestLoss_eq_model_loss probe cost x
    · rw [manifestTable, ite_eq_right hx, budgetValue_bellman _ _ _ _ _ _ hx]
      rw [← manifestMinList_eq_inf]
      apply congrArg manifestMinList
      apply List.map_congr_left
      intro a _
      rw [bellmanAction_affordable _ _ (fun _ a _ _ ↦ Nat.cast_nonneg (fees a))]
      have hcondition :
          ((manifestModel probe cost).enabled x a ∧
            ∀ y ∈ (manifestModel probe cost).support x a,
              (manifestModel probe cost).peak x a y ≤ (manifestModel probe cost).capacity ∧
              True ∧ ∀ _ : Fin 1, (fees a : ℚ) ≤ b) ↔
            manifestEnabled probe (!cost) x a = true ∧ fees a ≤ b := by
        constructor
        · intro ht
          obtain ⟨y, hy⟩ := (manifestModel probe cost).support_nonempty x a
          exact ⟨ht.1, by exact_mod_cast (ht.2 y hy).2.2 0⟩
        · rintro ⟨he, hf⟩
          exact ⟨he, fun y _ ↦ ⟨manifest_peak_safe probe cost x a y, trivial,
            fun _ ↦ by exact_mod_cast hf⟩⟩
      simp only [hcondition]
      by_cases ha : manifestEnabled probe (!cost) x a = true ∧ fees a ≤ b
      · have hrem : (fun _ : Fin 1 ↦ (b : ℚ) - fees a) =
            (fun _ : Fin 1 ↦ ((b - fees a : ℕ) : ℚ)) := by
          funext i
          exact (Nat.cast_sub ha.2).symm
        simp only [Bool.and_eq_true, decide_eq_true_eq, ha]
        rw [hrem]
        simp_rw [ih]
        apply manifestMaxList_eq_sup
        intro y _
        apply policyValue_nonneg
        intro z
        exact manifest_loss_nonneg cost z
      · simp only [Bool.and_eq_true, decide_eq_true_eq, ha, ite_false]

def manifestBudgetGrid (n : ℕ) (hn : 1 ≤ n) : BudgetGrid 1 where
  budget := fun _ ↦ 4
  budget_nonneg := by intro i; norm_num
  cells := fun _ ↦ n
  cells_pos := by intro i hi; exact hn
  cells_zero := by intro i hi; norm_num at hi

theorem manifestGrid_table_bridge (upper : Bool) (n : ℕ) (hn : 1 ≤ n)
    (fees : ManifestAction → ℕ)
    (hcharge : (if upper then upperCharge (manifestModel true false) (manifestBudgetGrid n hn)
        else lowerCharge (manifestModel true false) (manifestBudgetGrid n hn)) =
      fun _ a _ _ ↦ (manifestBudgetGrid n hn).mesh 0 * (fees a : ℚ))
    (h : ℕ) (x : ManifestState) :
    policyValue (manifestModel true false) h x
        (gridFeasible (manifestModel true false) (manifestBudgetGrid n hn) upper h x (fun _ ↦ n)) =
      manifestTable true false fees h x n := by
  let E := manifestModel true false
  let G := manifestBudgetGrid n hn
  have hδ : 0 < G.mesh 0 := G.mesh_pos 0 (by norm_num [G, manifestBudgetGrid])
  have hz : zeroStep E G = (fun _ _ _ ↦ True) := by
    funext x a y
    apply propext
    simp [zeroStep, G, manifestBudgetGrid]
  rw [manifestTable_correct]
  change policyValue E h x _ = policyValue E h x _
  congr 1
  funext π
  apply propext
  have hr (i : Fin 1) :
      (policyPoint E (if upper then upperCharge E G else lowerCharge E G) h x π).1 i =
        G.mesh 0 * (policyPoint E (fun _ a _ _ ↦ (fees a : ℚ)) h x π).1 i := by
    rw [hcharge]
    exact policy_resource_scaled E _ _ hδ.le h x π i
  have hmesh (i : Fin 1) : G.mesh i = G.mesh 0 := by congr 1; exact Subsingleton.elim _ _
  constructor
  · rintro ⟨_, hB⟩
    refine ⟨policyGuard_true E h x π, fun i ↦ ?_⟩
    have hb := hB i
    rw [hr i, hmesh i] at hb
    simp only [Int.cast_natCast] at hb
    by_contra hh
    have hp : 0 < G.mesh 0 *
        ((policyPoint E (fun _ a _ _ ↦ (fees a : ℚ)) h x π).1 i - n) :=
      mul_pos hδ (sub_pos.mpr (lt_of_not_ge hh))
    nlinarith
  · rintro ⟨_, hB⟩
    refine ⟨?_, fun i ↦ ?_⟩
    · rw [hz]
      exact policyGuard_true E h x π
    · rw [hr i, hmesh i]
      exact mul_le_mul_of_nonneg_left (hB i) hδ.le

theorem manifest_exact_table_bridge (probe cost : Bool) (h : ℕ) (x : ManifestState) (b : ℕ) :
    exactValue (manifestModel probe cost) h x (fun _ ↦ (b : ℚ)) =
      manifestTable probe cost manifestFee h x b := by
  rw [manifestTable_correct]
  change policyValue _ _ _ _ = policyValue _ _ _ _
  congr 1
  funext π
  apply propext
  exact ⟨fun hB ↦ ⟨policyGuard_true _ _ _ _, hB⟩, fun hB ↦ hB.2⟩

def manifestSevenFees (upper : Bool) (a : ManifestAction) : ℕ :=
  if upper then match a with | .probe => 2 | .build _ => 6 | .direct => 4 | _ => 0
  else match a with | .probe => 1 | .build _ => 5 | .direct => 3 | _ => 0

theorem manifest_grid_seven_fees (upper : Bool) :
    manifestGridFees upper 7 = manifestSevenFees upper := by
  cases upper <;> funext a <;> cases a <;>
    norm_num [manifestGridFees, manifestFee, manifestSevenFees] <;>
    first
    | exact (Nat.floor_eq_iff (by norm_num)).mpr (by norm_num)
    | exact (Nat.ceil_eq_iff (by decide)).mpr (by norm_num)

theorem manifest_grid_eight_fees (upper : Bool) :
    manifestGridFees upper 8 = (fun a ↦ 2 * manifestFee a) := by
  cases upper <;> funext a <;> cases a <;> norm_num [manifestGridFees, manifestFee]

theorem manifest_grid_seven_charge (upper : Bool) :
    (if upper then upperCharge (manifestModel true false) (manifestBudgetGrid 7 (by norm_num))
        else lowerCharge (manifestModel true false) (manifestBudgetGrid 7 (by norm_num))) =
      fun _ a _ _ ↦ (manifestBudgetGrid 7 (by norm_num)).mesh 0 * (manifestGridFees upper 7 a : ℚ) := by
  rw [manifest_grid_seven_fees]
  cases upper <;> funext x a y i <;> cases a <;>
    norm_num [upperCharge, lowerCharge, roundedUpper, roundedLower, manifestModel,
      manifestBudgetGrid, BudgetGrid.mesh, manifestFee, manifestSevenFees]

theorem manifest_grid_eight_charge (upper : Bool) :
    (if upper then upperCharge (manifestModel true false) (manifestBudgetGrid 8 (by norm_num))
        else lowerCharge (manifestModel true false) (manifestBudgetGrid 8 (by norm_num))) =
      fun _ a _ _ ↦ (manifestBudgetGrid 8 (by norm_num)).mesh 0 * (manifestGridFees upper 8 a : ℚ) := by
  rw [manifest_grid_eight_fees]
  cases upper <;> funext x a y i <;> cases a <;>
    norm_num [upperCharge, lowerCharge, roundedUpper, roundedLower, manifestModel,
      manifestBudgetGrid, BudgetGrid.mesh, manifestFee]

set_option maxRecDepth 100000 in
set_option maxHeartbeats 2000000 in
theorem c82b_two_root_manifest_minimax_separation :
    manifestMinimaxCost true 3 = 6 ∧ manifestMinimaxCost false 3 = 6 ∧
    manifestMinimaxCost true 4 = 5 ∧ manifestMinimaxCost false 4 = 5 ∧
    manifestMinimaxCost true 5 = 4 ∧ manifestMinimaxCost false 5 = 5 := by
  decide

set_option maxRecDepth 100000 in
set_option maxHeartbeats 2000000 in
theorem c82b_coarse_grid_gap_and_fine_grid_closure :
    manifestTable true false (manifestGridFees false 7) 5 manifestInitial 7 = 0 ∧
    manifestTable true false manifestFee 5 manifestInitial 4 = 0 ∧
    manifestTable true false (manifestGridFees true 7) 5 manifestInitial 7 = 1 ∧
    manifestTable true false (manifestGridFees false 8) 5 manifestInitial 8 = 0 ∧
    manifestTable true false (manifestGridFees true 8) 5 manifestInitial 8 = 0 ∧
    (⌈(7 / 4 : ℚ)⌉ + ⌈(21 / 4 : ℚ)⌉ = (8 : ℤ)) := by
  rw [manifest_grid_seven_fees, manifest_grid_seven_fees,
    manifest_grid_eight_fees, manifest_grid_eight_fees]
  exact ⟨by decide, by decide, by decide, by decide, by decide, by norm_num⟩

theorem c82b_generic_causal_policy_grid_values :
    Vlower (manifestModel true false) (manifestBudgetGrid 7 (by norm_num)) 5 manifestInitial (fun _ ↦ 7) = 0 ∧
    exactValue (manifestModel true false) 5 manifestInitial (fun _ ↦ 4) = 0 ∧
    Vupper (manifestModel true false) (manifestBudgetGrid 7 (by norm_num)) 5 manifestInitial (fun _ ↦ 7) = 1 ∧
    Vlower (manifestModel true false) (manifestBudgetGrid 8 (by norm_num)) 5 manifestInitial (fun _ ↦ 8) = 0 ∧
    Vupper (manifestModel true false) (manifestBudgetGrid 8 (by norm_num)) 5 manifestInitial (fun _ ↦ 8) = 0 := by
  have hc := c82b_coarse_grid_gap_and_fine_grid_closure
  refine ⟨?_, ?_, ?_, ?_, ?_⟩
  · exact (manifestGrid_table_bridge false 7 (by norm_num) _ (manifest_grid_seven_charge false)
      5 manifestInitial).trans hc.1
  · exact (manifest_exact_table_bridge true false 5 manifestInitial 4).trans hc.2.1
  · exact (manifestGrid_table_bridge true 7 (by norm_num) _ (manifest_grid_seven_charge true)
      5 manifestInitial).trans hc.2.2.1
  · exact (manifestGrid_table_bridge false 8 (by norm_num) _ (manifest_grid_eight_charge false)
      5 manifestInitial).trans hc.2.2.2.1
  · exact (manifestGrid_table_bridge true 8 (by norm_num) _ (manifest_grid_eight_charge true)
      5 manifestInitial).trans hc.2.2.2.2.1

theorem manifest_fee_le_three (a : ManifestAction) : manifestFee a ≤ 3 := by
  cases a <;> norm_num [manifestFee]

set_option maxHeartbeats 2000000 in
/-- The finite public paid ledger is the true accumulated cost on every legal tree. -/
theorem manifest_cost_loss_eq_resource (probe : Bool) (h : ℕ) (x : ManifestState)
    (π : CausalPolicy ManifestAction (Option Bool) h)
    (hπ : Legal (manifestModel probe true) h x π) :
    (policyPoint (manifestModel probe true) (manifestModel probe true).cost h x π).2 =
      (x.billed : ℚ) +
        (policyPoint (manifestModel probe true) (manifestModel probe true).cost h x π).1 0 := by
  let E := manifestModel probe true
  induction h generalizing x with
  | zero => simp [policyPoint, manifestModel]
  | succ h ih =>
    cases π with
    | inl _ => simp [policyPoint, manifestModel]
    | inr ak =>
      rcases ak with ⟨a, k⟩
      have hchild (y : Option Bool) (hy : y ∈ E.support x a) :
          (policyPoint E E.cost h (E.next x a y) (k y)).2 =
            (x.billed : ℚ) + (manifestFee a : ℚ) +
              (policyPoint E E.cost h (E.next x a y) (k y)).1 0 := by
        have hh := ih (E.next x a y) (k y) (hπ.2.2 y hy).2
        have hb : ((E.next x a y).billed : ℚ) =
            (x.billed : ℚ) + (manifestFee a : ℚ) := by
          dsimp only [E, manifestModel, manifestNext]
          exact Nat.cast_add _ _
        rw [hb] at hh
        exact hh
      change (E.support x a).sup' (E.support_nonempty x a)
          (fun y ↦ (policyPoint E E.cost h (E.next x a y) (k y)).2) =
        (x.billed : ℚ) + (E.support x a).sup' (E.support_nonempty x a)
          (fun y ↦ E.cost x a y 0 + (policyPoint E E.cost h (E.next x a y) (k y)).1 0)
      apply le_antisymm
      · apply Finset.sup'_le (E.support_nonempty x a)
        intro y hy
        rw [hchild y hy]
        have hm := Finset.le_sup'
          (fun y ↦ E.cost x a y 0 + (policyPoint E E.cost h (E.next x a y) (k y)).1 0) hy
        change (manifestFee a : ℚ) + _ ≤ _ at hm
        linarith only [hm]
      · obtain ⟨y, hy, hm⟩ := Finset.exists_mem_eq_sup' (E.support_nonempty x a)
          (fun y ↦ E.cost x a y 0 + (policyPoint E E.cost h (E.next x a y) (k y)).1 0)
        rw [hm]
        have hl := Finset.le_sup'
          (fun y ↦ (policyPoint E E.cost h (E.next x a y) (k y)).2) hy
        rw [hchild y hy] at hl
        change (x.billed : ℚ) + ((manifestFee a : ℚ) + _) ≤ _
        linarith only [hl]

theorem manifest_all_policy_cost_bound (probe cost : Bool) (h : ℕ) (x : ManifestState)
    (π : CausalPolicy ManifestAction (Option Bool) h) (i : Fin 1) :
    (policyPoint (manifestModel probe cost) (manifestModel probe cost).cost h x π).1 i ≤ h * 3 := by
  let E := manifestModel probe cost
  have hzero : (policyPoint E (fun _ _ _ _ ↦ 0) h x π).1 i = 0 := by
    simpa only [zero_mul] using policy_resource_scaled E E.cost 0 (by norm_num) h x π i
  have hb := policy_resource_le_with_slack E E.cost (fun _ _ _ _ ↦ 0)
    (fun _ _ _ ↦ True) (fun _ ↦ 3) (fun _ ↦ by norm_num)
    (fun _ a _ _ _ ↦ by
      change (manifestFee a : ℚ) ≤ 0 + 3
      exact_mod_cast manifest_fee_le_three a)
    h x π (policyGuard_true E h x π) i
  simpa only [hzero, zero_add] using hb

noncomputable def manifestResourceMinimax (probe : Bool) (H : ℕ) : WithTop ℚ :=
  (legalPolicies (manifestModel probe true) H manifestInitial).inf fun π ↦
    ((policyPoint (manifestModel probe true) (manifestModel probe true).cost H manifestInitial π).1 0 : WithTop ℚ)

/-- The concrete DP is the policy minimax at the three directly evaluated horizons;
the bookkeeping budget 15 bounds every policy fee at these horizons. -/
theorem manifestMinimaxCost_is_policy_minimax (probe : Bool) (H : ℕ) (hH : H ≤ 5) :
    manifestMinimaxCost probe H = manifestResourceMinimax probe H := by
  classical
  rw [manifestMinimaxCost, ← manifest_exact_table_bridge]
  norm_num only [Nat.cast_ofNat]
  have he : exactValue (manifestModel probe true) H manifestInitial (fun _ ↦ 15) =
      policyValue (manifestModel probe true) H manifestInitial (fun _ ↦ True) := by
    apply le_antisymm
    · apply policyValue_mono
      intro π _ _ i
      have hb := manifest_all_policy_cost_bound probe true H manifestInitial π i
      have hHq : (H : ℚ) ≤ 5 := by exact_mod_cast hH
      linarith
    · exact policyValue_mono _ _ _ _ _ fun _ _ _ ↦ trivial
  rw [he]
  simp only [policyValue, feasibleSet, Finset.filter_true]
  apply Finset.inf_congr rfl
  intro π hπ
  have hl := manifest_cost_loss_eq_resource probe H manifestInitial π (Finset.mem_filter.mp hπ).2
  simp only [manifestInitial, Nat.cast_zero, zero_add] at hl
  exact congrArg (fun v : ℚ ↦ (v : WithTop ℚ)) hl

theorem c82b_exact_deterministic_minimax_costs :
    manifestResourceMinimax true 3 = 6 ∧ manifestResourceMinimax false 3 = 6 ∧
    manifestResourceMinimax true 4 = 5 ∧ manifestResourceMinimax false 4 = 5 ∧
    manifestResourceMinimax true 5 = 4 ∧ manifestResourceMinimax false 5 = 5 := by
  obtain ⟨h₁, h₂, h₃, h₄, h₅, h₆⟩ := c82b_two_root_manifest_minimax_separation
  exact ⟨(manifestMinimaxCost_is_policy_minimax true 3 (by norm_num)).symm.trans h₁,
    (manifestMinimaxCost_is_policy_minimax false 3 (by norm_num)).symm.trans h₂,
    (manifestMinimaxCost_is_policy_minimax true 4 (by norm_num)).symm.trans h₃,
    (manifestMinimaxCost_is_policy_minimax false 4 (by norm_num)).symm.trans h₄,
    (manifestMinimaxCost_is_policy_minimax true 5 (by norm_num)).symm.trans h₅,
    (manifestMinimaxCost_is_policy_minimax false 5 (by norm_num)).symm.trans h₆⟩

/-- Early terminal stops embed a policy into any larger action horizon. -/
def extendPolicy {A Y : Type} (extra : ℕ) :
    (h : ℕ) → CausalPolicy A Y h → CausalPolicy A Y (extra + h)
  | 0, _ => stopPolicy extra
  | _ + 1, Sum.inl _ => Sum.inl ()
  | h + 1, Sum.inr (a, k) => Sum.inr (a, fun y ↦ extendPolicy extra h (k y))

theorem extendPolicy_legal {X A Y : Type} {p : ℕ} (E : ExecutionModel X A Y p)
    (extra h : ℕ) (x : X) (π : CausalPolicy A Y h) (hπ : Legal E h x π) :
    Legal E (extra + h) x (extendPolicy extra h π) := by
  induction h generalizing x with
  | zero => cases extra <;> exact hπ
  | succ h ih =>
    cases π with
    | inl _ => exact hπ
    | inr ak => exact ⟨hπ.1, hπ.2.1, fun y hy ↦
        ⟨(hπ.2.2 y hy).1, ih _ _ (hπ.2.2 y hy).2⟩⟩

theorem extendPolicy_point {X A Y : Type} {p : ℕ} (E : ExecutionModel X A Y p)
    (d : X → A → Y → Fin p → ℚ) (extra h : ℕ) (x : X) (π : CausalPolicy A Y h) :
    policyPoint E d (extra + h) x (extendPolicy extra h π) = policyPoint E d h x π := by
  induction h generalizing x with
  | zero => cases extra <;> rfl
  | succ h ih =>
    cases π with
    | inl _ => rfl
    | inr ak =>
      rcases ak with ⟨a, k⟩
      dsimp only [extendPolicy, policyPoint]
      exact congrArg (fun points : Y → ResourceLoss p ↦
        ((fun i ↦ (E.support x a).sup' (E.support_nonempty x a)
          (fun y ↦ d x a y i + (points y).1 i)),
          (E.support x a).sup' (E.support_nonempty x a) (fun y ↦ (points y).2)))
        (funext fun y ↦ ih (E.next x a y) (k y))

theorem manifestResourceMinimax_antitone {H K : ℕ} (hHK : H ≤ K) (probe : Bool) :
    manifestResourceMinimax probe K ≤ manifestResourceMinimax probe H := by
  classical
  obtain ⟨extra, rfl⟩ := Nat.exists_eq_add_of_le hHK
  rw [Nat.add_comm H extra]
  apply Finset.le_inf
  intro π hπ
  have hl := (Finset.mem_filter.mp hπ).2
  have he := extendPolicy_legal (manifestModel probe true) extra H manifestInitial π hl
  exact (Finset.inf_le (Finset.mem_filter.mpr ⟨Finset.mem_univ _, he⟩)).trans_eq
    (congrArg (fun v : ResourceLoss 1 ↦ (v.1 0 : WithTop ℚ))
      (extendPolicy_point (manifestModel probe true) (manifestModel probe true).cost
        extra H manifestInitial π))

/-- A horizon-independent adversarial remaining-cost certificate. It depends on
service progress and public cache/knowledge, never on a bounded paid counter. -/
def manifestPotential (probe : Bool) (x : ManifestState) : ℕ :=
  match x.phase with
  | .complete | .exited => 0
  | .q₂ => if x.cache.isSome && x.cache == x.known then 0 else 2
  | .q₁ => if x.known.isNone then 4 else if x.cache == x.known then 0 else 3
  | .q₀ => if x.known.isSome then (if x.cache == x.known then 0 else 3)
      else if x.cache.isSome then 3 else if probe then 4 else 5

set_option maxRecDepth 100000 in
set_option maxHeartbeats 2000000 in
theorem manifestPotential_finite_step :
    ∀ (probe : Bool) (phase : ManifestPhase) (cache known : Option Bool) (a : ManifestAction),
      let x : ManifestState := ⟨phase, cache, known, 0⟩
      manifestEnabled probe false x a = true →
        ∃ y ∈ (manifestOutcomes x a).toFinset,
          manifestPotential probe x ≤ manifestFee a + manifestPotential probe (manifestNext x a y) := by
  decide

theorem manifestPotential_step (probe : Bool) (x : ManifestState) (a : ManifestAction)
    (ha : manifestEnabled probe false x a = true) :
    ∃ y ∈ (manifestOutcomes x a).toFinset,
      manifestPotential probe x ≤ manifestFee a + manifestPotential probe (manifestNext x a y) := by
  rcases x with ⟨phase, cache, known, billed⟩
  exact manifestPotential_finite_step probe phase cache known a ha

theorem manifestPotential_terminal (probe : Bool) (x : ManifestState)
    (ht : manifestTerminal x = true) : manifestPotential probe x = 0 := by
  cases hp : x.phase <;> simp [manifestTerminal, hp] at ht <;> simp [manifestPotential, hp]

/-- The adversary preserves the potential lower bound along some supported child
at every action, for arbitrary horizons and arbitrarily large paid ledgers. -/
theorem manifestPotential_le_policy_resource (probe : Bool) (h : ℕ) (x : ManifestState)
    (π : CausalPolicy ManifestAction (Option Bool) h)
    (hπ : Legal (manifestModel probe true) h x π) :
    (manifestPotential probe x : ℚ) ≤
      (policyPoint (manifestModel probe true) (manifestModel probe true).cost h x π).1 0 := by
  induction h generalizing x with
  | zero => simp [policyPoint, manifestPotential_terminal probe x hπ]
  | succ h ih =>
    cases π with
    | inl _ => simp [policyPoint, manifestPotential_terminal probe x hπ]
    | inr ak =>
      rcases ak with ⟨a, k⟩
      obtain ⟨y, hy, hpot⟩ := manifestPotential_step probe x a hπ.2.1
      have hi := ih (manifestNext x a y) (k y) (hπ.2.2 y hy).2
      have hs := Finset.le_sup' (fun y ↦ (manifestFee a : ℚ) +
        (policyPoint (manifestModel probe true) (manifestModel probe true).cost
          h (manifestNext x a y) (k y)).1 0) hy
      have hq : (manifestPotential probe x : ℚ) ≤
          (manifestFee a : ℚ) + (manifestPotential probe (manifestNext x a y) : ℚ) := by
        exact_mod_cast hpot
      exact (hq.trans (add_le_add le_rfl hi)).trans hs

/-- C82(b), Vol. I §5.3: the exact 4/5 separation holds for every H ≥ 5.
The lower bound is an arbitrary-horizon invariant, independent of the H=5 table. -/
theorem c82b_exact_deterministic_minimax_all_horizons (H : ℕ) (hH : 5 ≤ H) :
    manifestResourceMinimax true H = 4 ∧ manifestResourceMinimax false H = 5 := by
  classical
  have hlo (probe : Bool) : (if probe then (4 : WithTop ℚ) else 5) ≤
      manifestResourceMinimax probe H := by
    apply Finset.le_inf
    intro π hπ
    have hp := manifestPotential_le_policy_resource probe H manifestInitial π
      (Finset.mem_filter.mp hπ).2
    cases probe <;> norm_num [manifestPotential, manifestInitial] at hp ⊢ <;>
      exact WithTop.coe_le_coe.mpr hp
  have hbase := c82b_exact_deterministic_minimax_costs
  constructor
  · apply le_antisymm
    · exact (manifestResourceMinimax_antitone hH true).trans_eq hbase.2.2.2.2.1
    · exact hlo true
  · apply le_antisymm
    · exact (manifestResourceMinimax_antitone hH false).trans_eq hbase.2.2.2.2.2
    · exact hlo false

theorem manifest_direct_service_never_creates_root (x : ManifestState) (y : Option Bool) :
    (manifestNext x .direct y).cache = x.cache := rfl

theorem manifest_build_replaces_other_root (probe exit : Bool) (x : ManifestState) (r : Bool)
    (h : manifestEnabled probe exit x (.build r) = true) :
    x.cache ≠ some r ∧ ∀ y, (manifestNext x (.build r) y).cache = some r := by
  simp only [manifestEnabled, Bool.and_eq_true, decide_eq_true_eq] at h
  exact ⟨h.2, fun _ ↦ rfl⟩

theorem manifest_q₀_reveals_hidden_root (x : ManifestState) (hphase : x.phase = .q₀)
    (hknown : x.known = none) :
    manifestOutcomes x .direct = [some false, some true] ∧
    ∀ r : Bool, (manifestNext x .direct (some r)).known = some r := by
  simp [manifestOutcomes, manifestReveals, hphase, hknown, manifestNext]

end ManifestMachine

section MixedBudgetWitness

def mixedBudgetTransducer : PaidDiscoveryTransducer Bool Unit Unit Unit where
  transition := fun _ _ _ _ _ ↦ True
  publicUpdate := fun _ _ _ ↦ true
  support := fun _ _ ↦ {()}
  support_nonempty := by intro x a; simp
  support_iff := by
    intro x a y
    constructor
    · intro _
      obtain ⟨θ, hθ⟩ := x.property
      exact ⟨θ, hθ, (), trivial⟩
    · intro _
      simp

def mixedBudgetModel : ExecutionModel Bool Unit Unit 2 where
  support := fun _ _ ↦ {()}
  support_nonempty := by intro x a; simp
  next := fun _ _ _ ↦ true
  enabled := fun _ _ ↦ True
  cost := fun _ _ _ i ↦ if i = 0 then 1 else 0
  cost_nonneg := by intro x a y i; split <;> norm_num
  peak := fun _ _ _ ↦ 1
  capacity := 1
  terminal := fun x ↦ x = true
  loss := fun _ ↦ 0

def mixedBudgetGrid : BudgetGrid 2 where
  budget := fun i ↦ if i = 0 then 1 else 0
  budget_nonneg := by intro i; split <;> norm_num
  cells := fun i ↦ if i = 0 then 1 else 0
  cells_pos := by intro i hi; split <;> simp_all
  cells_zero := by intro i hi; split <;> simp_all

theorem mixedBudget_witness_positive_and_zero :
    0 < mixedBudgetGrid.budget 0 ∧ mixedBudgetGrid.budget 1 = 0 ∧
    0 < mixedBudgetModel.cost false () () 0 ∧ mixedBudgetModel.cost false () () 1 = 0 ∧
    Legal mixedBudgetModel 1 false (Sum.inr ((), fun _ ↦ ())) ∧
    gridFeasible mixedBudgetModel mixedBudgetGrid true 1 false
      (fun i ↦ mixedBudgetGrid.cells i) (Sum.inr ((), fun _ ↦ ())) := by
  norm_num [mixedBudgetGrid, mixedBudgetModel, Legal, gridFeasible, PolicyGuard,
    zeroStep, policyPoint, upperCharge, roundedUpper, BudgetGrid.mesh]

/-- The same nontrivial two-dimensional machine instantiates both general theorems. -/
theorem mixedBudget_instantiates_J4_and_J5 :
    (∀ v ∈ frontier mixedBudgetModel 1 false, ∃ π,
      Legal mixedBudgetModel 1 false π ∧
        policyPoint mixedBudgetModel mixedBudgetModel.cost 1 false π = v) ∧
    Vlower mixedBudgetModel mixedBudgetGrid 1 false (fun i ↦ mixedBudgetGrid.cells i) ≤
      exactValue mixedBudgetModel 1 false mixedBudgetGrid.budget ∧
    exactValue mixedBudgetModel 1 false mixedBudgetGrid.budget ≤
      Vupper mixedBudgetModel mixedBudgetGrid 1 false (fun i ↦ mixedBudgetGrid.cells i) ∧
    exactValue mixedBudgetModel 1 false
        (fun i ↦ mixedBudgetGrid.budget i + mixedBudgetGrid.mesh i) ≤
      Vlower mixedBudgetModel mixedBudgetGrid 1 false (fun i ↦ mixedBudgetGrid.cells i) := by
  have h4 := thmJ4_obs_consistent_exact_pareto_frontier mixedBudgetModel 1 false
  have h5 := thmJ5_two_sided_budget_quantization_sandwich_and_slack
    mixedBudgetModel mixedBudgetGrid 1 false
  simpa using And.intro h4.1 (And.intro h5.1 (And.intro h5.2.1 h5.2.2.2))

theorem mixedBudget_frontier_completeness_and_antichain :
    (∀ π, Legal mixedBudgetModel 1 false π →
      ∃ v ∈ frontier mixedBudgetModel 1 false,
        v ≤ policyPoint mixedBudgetModel mixedBudgetModel.cost 1 false π) ∧
    (∀ v ∈ frontier mixedBudgetModel 1 false, ∀ w ∈ frontier mixedBudgetModel 1 false,
      v ≠ w → ¬ v ≤ w ∧ ¬ w ≤ v) := by
  exact ⟨frontier_complete mixedBudgetModel 1 false,
    (thmJ4_obs_consistent_exact_pareto_frontier mixedBudgetModel 1 false).2.2⟩

theorem mixedBudget_reduced_budget_slack :
    Vupper mixedBudgetModel mixedBudgetGrid 1 false (fun i ↦ mixedBudgetGrid.cells i) ≤
      exactValue mixedBudgetModel 1 false
        (fun i ↦ mixedBudgetGrid.budget i - mixedBudgetGrid.mesh i) := by
  have h := (thmJ5_two_sided_budget_quantization_sandwich_and_slack
    mixedBudgetModel mixedBudgetGrid 1 false).2.2.1
  simp only [Nat.cast_one, one_mul] at h
  apply h
  intro i
  fin_cases i <;> norm_num [mixedBudgetGrid, BudgetGrid.mesh]

end MixedBudgetWitness

end AlayaFormal.JointExecution.BudgetQuantized
