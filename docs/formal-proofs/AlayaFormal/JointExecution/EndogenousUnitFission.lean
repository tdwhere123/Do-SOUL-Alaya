module

public import AlayaFormal.JointExecution.FullResourceCertifiedPlanning
public import Mathlib.Data.Finset.Max

@[expose] public section

/-!
# Local endogenous refinement of finite causal execution models

A block is a nonempty fiber with an explicit representative. Quotient actions retain
only realized visible response profiles. Minima may mix different states, but a
profile never mixes branches from different actions. At stability both sources of
optimism disappear. The cardinality bounds concern quotient states; constructing
the finite observations can still require scanning the concrete snapshot.
-/

namespace AlayaFormal.JointExecution

variable {p : ℕ} {E : CausalExecModel p} {n m k : ℕ} {floor : ControlFloor p}

/-- Total model fields at terminal nodes and outside support are padding. Canonical
padding makes even the *encoded* action menu insensitive to those fields. -/
abbrev observableExec (E : CausalExecModel p) : CausalExecModel p := { E with
  support := fun x a => if E.terminal x then Finset.univ else E.support x a
  support_nonempty := fun x a => by
    obtain ⟨y, hy⟩ := E.support_nonempty x a
    split <;> exact ⟨y, by first | exact Finset.mem_univ _ | exact hy⟩
  successor := fun x a y => if E.terminal x = false ∧ y ∈ E.support x a then
      E.successor x a y else x
  cost := fun x a y => if E.terminal x = false ∧ y ∈ E.support x a then E.cost x a y else 0
  cost_nonneg := fun x a y i => by split <;> first | exact E.cost_nonneg _ _ _ _ | exact le_rfl
  peak := fun x a y => if E.terminal x = false ∧ y ∈ E.support x a then E.peak x a y else 0 }

/-- A mixed cell may halt before a concrete policy reaches a leaf. Such a halt
publishes zero. On an entirely terminal fiber the usual minimum is sound. -/
def haltPrice (E : CausalExecModel p) (x : E.X) : ℚ := if E.terminal x then E.loss x else 0

theorem haltPrice_nonneg (E : CausalExecModel p) (x : E.X) : 0 ≤ haltPrice E x := by
  unfold haltPrice
  split <;> first | exact E.loss_nonneg _ | exact le_rfl

structure PartitionQuotient (X : Type) (n : ℕ) where
  cls : X → Fin n
  rep : Fin n → X
  section_eq : ∀ b, cls (rep b) = b

namespace PartitionQuotient

variable {X : Type} (P : PartitionQuotient X n)

def one (x : X) : PartitionQuotient X 1 where
  cls _ := 0
  rep _ := x
  section_eq _ := Subsingleton.elim _ _

def fiber [Fintype X] (b : Fin n) : Finset X := Finset.univ.filter (fun x => P.cls x = b)

@[simp] theorem mem_fiber [Fintype X] (b : Fin n) (x : X) :
    x ∈ P.fiber b ↔ P.cls x = b := by simp [fiber]

theorem fiber_nonempty [Fintype X] (b : Fin n) : (P.fiber b).Nonempty :=
  ⟨P.rep b, (P.mem_fiber _ _).2 (P.section_eq b)⟩

def minimum [Fintype X] {α : Type} [LinearOrder α] (b : Fin n) (f : X → α) : α :=
  (P.fiber b).inf' (P.fiber_nonempty b) f

theorem min_le [Fintype X] {α : Type} [LinearOrder α] (f : X → α)
    {b : Fin n} {x : X} (hx : P.cls x = b) : P.minimum b f ≤ f x :=
  Finset.inf'_le _ ((P.mem_fiber _ _).2 hx)

theorem le_min [Fintype X] {α : Type} [LinearOrder α] {c : α} {b : Fin n}
    {f : X → α} (h : ∀ x, P.cls x = b → c ≤ f x) : c ≤ P.minimum b f :=
  Finset.le_inf' _ _ (fun x hx => h x ((P.mem_fiber _ _).1 hx))

structure Projection (Q : PartitionQuotient X m) (P : PartitionQuotient X n) where
  map : Fin m → Fin n
  commutes : ∀ x, map (Q.cls x) = P.cls x

theorem Projection.minimum_le [Fintype X] {Q : PartitionQuotient X m}
    {P : PartitionQuotient X n} (d : Projection Q P) {α : Type} [LinearOrder α]
    (b : Fin m) (f : X → α) : P.minimum (d.map b) f ≤ Q.minimum b f :=
  Q.le_min fun x hx => P.min_le _ (by rw [← d.commutes, hx])

end PartitionQuotient

namespace CellResponse

abbrev View (E : CausalExecModel p) (n : ℕ) := Finset E.Y × (E.Y → Fin n)

def observe (P : PartitionQuotient E.X n) (x : E.X) (a : E.A) : View E n :=
((observableExec E).support x a, fun y => P.cls ((observableExec E).successor x a y))

/-- Finite image, so the menu contains only action profiles observed on the snapshot. -/
def menu (P : PartitionQuotient E.X n) : Finset (E.A × View E n) :=
  (Finset.univ : Finset (E.X × E.A)).image (fun z => (z.2, observe P z.1 z.2))

abbrev Move (P : PartitionQuotient E.X n) := ↥(menu P)

def ofState (P : PartitionQuotient E.X n) (x : E.X) (a : E.A) : Move P :=
  ⟨(a, observe P x a), Finset.mem_image.mpr ⟨(x, a), Finset.mem_univ _, rfl⟩⟩

def enabled (P : PartitionQuotient E.X n) (b : Fin n) (a : E.A) (v : View E n) :=
  ∃ x : E.X, P.cls x = b ∧ observe P x a = v

instance (P : PartitionQuotient E.X n) (b : Fin n) (a : E.A) (v : View E n) :
    Decidable (enabled P b a v) := by unfold enabled; infer_instance

def response (P : PartitionQuotient E.X n) (b : Fin n) (t : Move P) : View E n :=
  if enabled P b t.val.1 t.val.2 then t.val.2 else observe P (P.rep b) t.val.1

theorem realized (P : PartitionQuotient E.X n) (b : Fin n) (t : Move P) :
    enabled P b t.val.1 (response P b t) := by
  unfold response
  split
  · assumption
  · exact ⟨P.rep b, P.section_eq b, rfl⟩

@[simp] theorem response_ofState (P : PartitionQuotient E.X n) (x : E.X) (a : E.A) :
    response P (P.cls x) (ofState P x a) = observe P x a :=
  ite_eq_left ⟨x, rfl, rfl⟩

def push (d : Fin m → Fin n) (v : View E m) : View E n := (v.1, d ∘ v.2)

theorem push_observe {Q : PartitionQuotient E.X m} {P : PartitionQuotient E.X n}
    (d : Q.Projection P) (x : E.X) (a : E.A) :
    push d.map (observe Q x a) = observe P x a :=
  Prod.ext rfl (funext fun y => d.commutes ((observableExec E).successor x a y))

def projectMove {Q : PartitionQuotient E.X m} {P : PartitionQuotient E.X n}
    (d : Q.Projection P) (b : Fin m) (t : Move Q) : Move P :=
  ⟨(t.val.1, push d.map (response Q b t)), by
    obtain ⟨x, _, hx⟩ := realized Q b t
    exact Finset.mem_image.mpr ⟨(x, t.val.1), Finset.mem_univ _,
      Prod.ext rfl (by rw [← hx, push_observe])⟩⟩

theorem response_project {Q : PartitionQuotient E.X m} {P : PartitionQuotient E.X n}
    (d : Q.Projection P) (b : Fin m) (t : Move Q) :
    response P (d.map b) (projectMove d b t) = push d.map (response Q b t) := by
  apply ite_eq_left
  obtain ⟨x, hb, hx⟩ := realized Q b t
  exact ⟨x, by rw [← d.commutes, hb], by change observe P x _ = push _ _; rw [← hx, push_observe]; rfl⟩

end CellResponse

open CellResponse

abbrev quotientExec (E : CausalExecModel p) (P : PartitionQuotient E.X n) : CausalExecModel p where
  X := Fin n
  A := Move P
  Y := E.Y
  finiteX := inferInstance
  finiteA := inferInstance
  finiteY := E.finiteY
  eqX := inferInstance
  eqA := inferInstance
  eqY := E.eqY
  initial := P.cls E.initial
  support b t := (response P b t).1
  support_nonempty b t := by
    obtain ⟨x, _, hx⟩ := realized P b t
    rw [← hx]
    exact (observableExec E).support_nonempty x _
  successor b t y := (response P b t).2 y
  cost b t y i := P.minimum b (fun x => (observableExec E).cost x t.val.1 y i)
  cost_nonneg _ _ _ _ := P.le_min (fun x _ => (observableExec E).cost_nonneg x _ _ _)
  peak b t y := P.minimum b (fun x => (observableExec E).peak x t.val.1 y)
  terminal b := decide (∃ x : E.X, P.cls x = b ∧ E.terminal x = true)
  loss b := P.minimum b (haltPrice E)
  loss_nonneg _ := P.le_min (fun x _ => haltPrice_nonneg E x)
  horizon := E.horizon

def partition_simulation_from_concrete (P : PartitionQuotient E.X n) :
    SimulationRelaxMorphism (observableExec E) (quotientExec E P) where
  stateMap := P.cls
  initial := rfl
  action := ofState P
  branch _ _ y := y
  support x a y hy := by
    change y ∈ (response P (P.cls x) (ofState P x a)).1 at hy
    rwa [response_ofState] at hy
  successor x a y _ := by
    exact (congrFun (congrArg Prod.snd (response_ofState P x a)) y).symm
  cost _ _ _ _ _ := P.min_le _ rfl
  peak _ _ _ _ := P.min_le _ rfl
  terminal x hx := by
    change E.terminal x = true at hx
    refine ⟨decide_eq_true ⟨x, rfl, hx⟩, ?_⟩
    exact (P.min_le (haltPrice E) (x := x) rfl).trans_eq (by simp [haltPrice, hx])
  earlyStop x hx _ t _ _ := by
    change E.terminal x = false at hx
    have h := P.min_le (haltPrice E) (x := x) rfl
    exact (by simpa [haltPrice, hx] using h : P.minimum (P.cls x) (haltPrice E) ≤ 0).trans
      (t.worstLoss_nonneg _)
  horizon := le_rfl

def refinement_simulation_between_partitions {Q : PartitionQuotient E.X m}
    {P : PartitionQuotient E.X n} (d : Q.Projection P) :
    SimulationRelaxMorphism (quotientExec E Q) (quotientExec E P) where
  stateMap := d.map
  initial := d.commutes E.initial
  action := projectMove d
  branch _ _ y := y
  support b t y hy := by
    change y ∈ (response P (d.map b) (projectMove d b t)).1 at hy
    rwa [response_project] at hy
  successor b t y _ := by
    exact (congrFun (congrArg Prod.snd (response_project d b t)) y).symm
  cost b t y _ i := d.minimum_le b (fun x => (observableExec E).cost x t.val.1 y i)
  peak b t y _ := d.minimum_le b (fun x => (observableExec E).peak x t.val.1 y)
  terminal b h := by
    change decide (∃ x : E.X, Q.cls x = b ∧ E.terminal x = true) = true at h
    obtain ⟨x, hx, ht⟩ := of_decide_eq_true h
    exact ⟨decide_eq_true ⟨x, by rw [← d.commutes, hx], ht⟩, d.minimum_le _ _⟩
  earlyStop b hb _ t _ _ := by
    let x := Q.rep b
    have hx : Q.cls x = b := Q.section_eq _
    have off : E.terminal x = false := by
      cases e : E.terminal x
      · rfl
      · have on : (quotientExec E Q).terminal b = true := decide_eq_true ⟨x, hx, e⟩
        exact Bool.noConfusion (on.symm.trans hb)
    have h := P.min_le (haltPrice E) (x := x) (b := d.map b) (by rw [← d.commutes, hx])
    exact (by simpa [haltPrice, off] using h : P.minimum (d.map b) (haltPrice E) ≤ 0).trans
      (t.worstLoss_nonneg _)
  horizon := le_rfl

/-! ## Computing the bound published by a refinement chunk

Threshold feasibility recurses on the remaining horizon, debits the actual
branch cost, and checks every supported peak. Only observed loss values need
be tested. This decision procedure has no operation-count bound in the chunk bill.
-/

namespace FiniteCellValue

def canHalt (E : CausalExecModel p) (x : E.X) (b : Resource p) (u : ℚ) : Bool :=
  decide (E.terminal x = true ∧ (∀ i, 0 ≤ b i) ∧ E.loss x ≤ u)

def feasible (E : CausalExecModel p) (M : ℕ) (u : ℚ) : ℕ → E.X → Resource p → Bool
  | 0, x, b => canHalt E x b u
  | h + 1, x, b => canHalt E x b u || decide (E.terminal x = false ∧ ∃ a : E.A, ∀ y ∈ E.support x a,
      E.peak x a y ≤ M ∧ feasible E M u h (E.successor x a y) (b - E.cost x a y) = true)

theorem halt_iff (E : CausalExecModel p) (M h : ℕ) (u : ℚ) (x : E.X) (b : Resource p) :
    canHalt E x b u = true ↔ Certified E .halt x h b M u := by
  simp [canHalt, Certified, CausalPolicy.Legal, CausalPolicy.resource, CausalPolicy.memory,
    CausalPolicy.worstLoss]

theorem feasible_iff (E : CausalExecModel p) (M : ℕ) (u : ℚ) (h : ℕ) (x : E.X) (b : Resource p) :
    feasible E M u h x b = true ↔ ∃ t, Certified E t x h b M u := by
  induction h generalizing x b with
  | zero =>
    constructor
    · exact fun hv => ⟨.halt, (halt_iff E M 0 u x b).1 hv⟩
    · rintro ⟨t, ht⟩
      cases t with
      | halt => exact (halt_iff E M 0 u x b).2 ht
      | act => exact False.elim ht.1
  | succ h ih =>
    simp only [feasible, Bool.or_eq_true, decide_eq_true_eq]
    constructor
    · rintro (stop | ⟨active, a, ha⟩)
      · exact ⟨.halt, (halt_iff E M _ u x b).1 stop⟩
      · let next (y : E.Y) : CausalPolicy E :=
          if hy : y ∈ E.support x a then Classical.choose ((ih _ _).1 (ha y hy).2) else .halt
        refine ⟨.act a next, MacroTree.act_from_children E x a next h M b u active ?_⟩
        intro y hy
        have ch : Certified E (next y) (E.successor x a y) h (b - E.cost x a y) M u := by
          simpa only [next, dite_eq_left hy] using Classical.choose_spec ((ih _ _).1 (ha y hy).2)
        refine ⟨ch.1, fun i => ?_, (ha y hy).1, ch.2.2.1, ch.2.2.2⟩
        have hb := ch.2.1 i
        change _ ≤ b i - E.cost x a y i at hb
        linarith
    · rintro ⟨t, ht⟩
      cases t with
      | halt => exact Or.inl ((halt_iff E M _ u x b).2 ht)
      | act a next =>
        right
        refine ⟨ht.1.1, a, fun y hy => ?_⟩
        have mem := (CausalPolicy.branch_memory x a next y hy).trans ht.2.2.1
        refine ⟨(le_max_left _ _).trans mem, (ih _ _).2 ⟨next y, ht.1.2 y hy, fun i => ?_,
          (le_max_right _ _).trans mem, (CausalPolicy.branch_loss x a next y hy).trans ht.2.2.2⟩⟩
        have hb := (CausalPolicy.branch_resource x a next y hy i).trans (ht.2.1 i)
        change _ ≤ b i - E.cost x a y i
        linarith

theorem leaf_loss (t : CausalPolicy E) (x : E.X) : ∃ z, t.worstLoss x = E.loss z := by
  induction t generalizing x with
  | halt => exact ⟨x, rfl⟩
  | act a next ih =>
    let f := fun y => (next y).worstLoss (E.successor x a y)
    let values := (E.support x a).image f
    have ne : values.Nonempty := (E.support_nonempty x a).image f
    obtain ⟨y, hy, he⟩ := Finset.mem_image.mp (Finset.max'_mem values ne)
    obtain ⟨z,hz⟩ := ih y (E.successor x a y)
    refine ⟨z, Eq.trans ?_ hz⟩
    change finiteMax (E.support x a) f = f y
    apply le_antisymm _ (le_finiteMax _ _ hy)
    apply (finiteMax_le _ _ _).2
    refine ⟨(next y).worstLoss_nonneg _, fun w hw => ?_⟩
    rw [he]
    exact Finset.le_max' values _ (Finset.mem_image_of_mem f hw)

def levels (E : CausalExecModel p) (B : Resource p) (M : ℕ) : Finset ℚ :=
  (Finset.univ.image E.loss).filter fun u => feasible E M u E.horizon E.initial B = true

theorem own_level {B : Resource p} {M : ℕ} (c : RelaxedController E B M) :
    c.policy.worstLoss E.initial ∈ levels E B M := by
  obtain ⟨z, hz⟩ := leaf_loss c.policy E.initial
  exact Finset.mem_filter.mpr ⟨Finset.mem_image.mpr ⟨z, Finset.mem_univ _, hz.symm⟩,
    (feasible_iff E M _ _ _ _).2 ⟨c.policy, c.legal, c.budget, c.memory, le_rfl⟩⟩

def solve (E : CausalExecModel p) (B : Resource p) (M : ℕ) : Option ℚ :=
  if h : (levels E B M).Nonempty then some ((levels E B M).min' h) else none

theorem solve_exact {B : Resource p} {M : ℕ} (c : RelaxedController E B M) :
    ∃ u : ℚ, solve E B M = some u ∧ ((u : ℝ) : EReal) = VRel E B M := by
  let S := levels E B M
  have ne : S.Nonempty := ⟨_, own_level c⟩
  let u := S.min' ne
  have hu : u ∈ levels E B M := Finset.min'_mem _ _
  obtain ⟨t, ht⟩ := (feasible_iff E M _ _ _ _).1 (Finset.mem_filter.mp hu).2
  let d : RelaxedController E B M := ⟨t, ht.1, ht.2.1, ht.2.2.1⟩
  refine ⟨u, by exact dite_eq_left ne, le_antisymm ?_ ?_⟩
  · apply le_iInf
    intro d'
    exact EReal.coe_le_coe_iff.mpr (Rat.cast_le.mpr (Finset.min'_le S _ (own_level d')))
  · exact (VRel_le_loss d).trans (EReal.coe_le_coe_iff.mpr (Rat.cast_le.mpr ht.2.2.2))

theorem exists_optimal_controller {B : Resource p} {M : ℕ} (c : RelaxedController E B M) :
    ∃ d : RelaxedController E B M, ((d.policy.worstLoss E.initial : ℝ) : EReal) = VRel E B M := by
  let S := levels E B M
  have ne : S.Nonempty := ⟨_, own_level c⟩
  let u := S.min' ne
  have hu : u ∈ levels E B M := Finset.min'_mem _ _
  obtain ⟨t, ht⟩ := (feasible_iff E M _ _ _ _).1 (Finset.mem_filter.mp hu).2
  let d : RelaxedController E B M := ⟨t, ht.1, ht.2.1, ht.2.2.1⟩
  refine ⟨d, le_antisymm ?_ (VRel_le_loss d)⟩
  calc
    ((d.policy.worstLoss E.initial : ℝ) : EReal) ≤ ((u : ℝ) : EReal) :=
      EReal.coe_le_coe_iff.mpr (Rat.cast_le.mpr ht.2.2.2)
    _ ≤ VRel E B M := by
      apply le_iInf
      intro d'
      exact EReal.coe_le_coe_iff.mpr (Rat.cast_le.mpr (Finset.min'_le S _ (own_level d')))

/-- Terminal padding and impossible branches never enter threshold feasibility. -/
theorem observable_feasible (E : CausalExecModel p) (M : ℕ) (u : ℚ) (h : ℕ)
    (x : E.X) (b : Resource p) :
    feasible (observableExec E) M u h x b = feasible E M u h x b := by
  induction h generalizing x b with
  | zero => rfl
  | succ h ih =>
    simp only [feasible]
    apply congrArg (fun v => canHalt E x b u || v)
    apply decide_eq_decide.mpr
    constructor <;> rintro ⟨ht, a, ha⟩ <;> refine ⟨ht, a, fun y hy => ?_⟩
    · change E.terminal x = false at ht
      have hy' : y ∈ (observableExec E).support x a := by simpa [observableExec, ht] using hy
      simpa only [ih, observableExec, ht, hy, and_self, ite_true] using ha y hy'
    · have hy' : y ∈ E.support x a := by simpa [observableExec, ht] using hy
      simpa only [ih, observableExec, ht, hy', and_self, ite_true] using ha y hy'

theorem observable_controller {B : Resource p} {M : ℕ} (c : RelaxedController E B M) :
    ∃ d : RelaxedController (observableExec E) B M, d.policy.worstLoss E.initial ≤ c.policy.worstLoss E.initial := by
  have hc := (feasible_iff E M (c.policy.worstLoss E.initial) _ _ _).2
    ⟨c.policy, c.legal, c.budget, c.memory, le_rfl⟩
  rw [← observable_feasible] at hc
  obtain ⟨t, legal, budget, mem, loss⟩ := (feasible_iff _ _ _ _ _ _).1 hc
  exact ⟨⟨t, legal, budget, mem⟩, loss⟩

theorem observable_value_le {B : Resource p} {M : ℕ} : VRel (observableExec E) B M ≤ VRel E B M := by
  apply le_iInf
  intro c
  obtain ⟨d, loss⟩ := observable_controller c
  exact (VRel_le_loss d).trans (by exact_mod_cast loss)

end FiniteCellValue

theorem quotient_value_le (P : PartitionQuotient E.X n) {B : Resource p} {M : ℕ} :
    VRel (quotientExec E P) B M ≤ VRel E B M :=
  (partition_simulation_from_concrete P).value_le.trans FiniteCellValue.observable_value_le

theorem refinement_value_chain {Q : PartitionQuotient E.X m} {P : PartitionQuotient E.X n}
    (d : Q.Projection P) {B : Resource p} {M : ℕ} (floor : ControlFloor p) :
    VRel (quotientExec E P) B M ≤ VRel (quotientExec E Q) B M ∧
    VRel (quotientExec E Q) B M ≤ VRel E B M ∧ VRel E B M ≤ VTot E floor B M :=
  ⟨(refinement_simulation_between_partitions d).value_le, quotient_value_le Q,
    optimistic_control_free_le_total⟩

/-! ## Local binary fission -/

structure CellConflict {X : Type} (P : PartitionQuotient X n) (b : Fin n) (φ : X → Bool) where
  yes : X
  no : X
  yes_cell : P.cls yes = b
  no_cell : P.cls no = b
  yes_test : φ yes = true
  no_test : φ no = false

def localClass {X : Type} (P : PartitionQuotient X n) (b : Fin n) (φ : X → Bool)
    (x : X) : Fin (n + 1) :=
  if P.cls x = b ∧ φ x = true then Fin.last n else (P.cls x).castSucc

def localCellSplit {X : Type} (P : PartitionQuotient X n) (b : Fin n) (φ : X → Bool)
    (w : CellConflict P b φ) : PartitionQuotient X (n + 1) where
  cls := localClass P b φ
  rep := Fin.lastCases w.yes (fun j => if j = b then w.no else P.rep j)
  section_eq := by
    intro j
    refine Fin.lastCases ?_ (fun i => ?_) j
    · simp [localClass, w.yes_cell, w.yes_test]
    · by_cases h : i = b
      · subst i; simp [localClass, w.no_cell, w.no_test]
      · simp [localClass, h, P.section_eq]

def localProjection {X : Type} {P : PartitionQuotient X n} {b : Fin n} {φ : X → Bool}
    (w : CellConflict P b φ) : (localCellSplit P b φ w).Projection P where
  map := Fin.lastCases b id
  commutes x := by
    change Fin.lastCases b id (localClass P b φ x) = P.cls x
    unfold localClass
    split
    · rename_i h; simpa using h.1.symm
    · simp

theorem localCellSplit_card_exact {X : Type} {P : PartitionQuotient X n} {b : Fin n}
    {φ : X → Bool} (w : CellConflict P b φ) :
    Fintype.card (Fin (n + 1)) = n + 1 ∧
    (∀ x, (localProjection w).map ((localCellSplit P b φ w).cls x) = P.cls x) ∧
    (∀ x, P.cls x ≠ b → (localCellSplit P b φ w).cls x = (P.cls x).castSucc) ∧
    (∀ x, (localCellSplit P b φ w).cls x = Fin.last n ↔ P.cls x = b ∧ φ x = true) ∧
    (∀ x, (localCellSplit P b φ w).cls x = b.castSucc ↔ P.cls x = b ∧ φ x = false) := by
  refine ⟨Fintype.card_fin _, (localProjection w).commutes, ?_, ?_, ?_⟩
  · intro x hx; simp [localCellSplit, localClass, hx]
  · intro x; by_cases h : P.cls x = b <;> cases hf : φ x <;>
      simp [localCellSplit, localClass, h, hf]
  · intro x; by_cases h : P.cls x = b <;> cases hf : φ x <;>
      simp [localCellSplit, localClass, h, hf, Ne.symm (Fin.castSucc_ne_last b)]

/-- An observed feature with a finite menu of sufficient thresholds: it suffices to
compare with the loss, cost or peak at one of the two replay states. -/
inductive BehavioralFeature (E : CausalExecModel p) (n : ℕ)
  | terminal
  | loss (threshold : ℚ)
  | support (a : E.A) (y : E.Y)
  | cost (a : E.A) (y : E.Y) (i : Fin p) (threshold : ℚ)
  | peak (a : E.A) (y : E.Y) (threshold : ℕ)
  | successor (a : E.A) (y : E.Y) (block : Fin n)

abbrev Supported (E : CausalExecModel p) (x : E.X) (a : E.A) (y : E.Y) :=
  E.terminal x = false ∧ y ∈ E.support x a

def BehavioralFeature.test (P : PartitionQuotient E.X n) : BehavioralFeature E n → E.X → Bool
  | .terminal, x => E.terminal x
  | .loss t, x => decide (E.terminal x = true ∧ E.loss x ≤ t)
  | .support a y, x => decide (Supported E x a y)
  | .cost a y i t, x => decide (Supported E x a y ∧ E.cost x a y i ≤ t)
  | .peak a y t, x => decide (Supported E x a y ∧ E.peak x a y ≤ t)
  | .successor a y b, x => decide (Supported E x a y ∧ P.cls (E.successor x a y) = b)

/-- The observable data for a pair of states, with successors read through P. -/
structure ObservableAgreement (P : PartitionQuotient E.X n) (x z : E.X) : Prop where
  terminal_eq : E.terminal x = E.terminal z
  loss_eq : E.terminal x = true → E.loss x = E.loss z
  support_eq : E.terminal x = false → ∀ a, E.support x a = E.support z a
  cost_eq : ∀ a y, Supported E x a y → E.cost x a y = E.cost z a y
  peak_eq : ∀ a y, Supported E x a y → E.peak x a y = E.peak z a y
  successor_eq : ∀ a y, Supported E x a y → P.cls (E.successor x a y) = P.cls (E.successor z a y)

structure BehaviorCongruence (E : CausalExecModel p) (k : ℕ) extends PartitionQuotient E.X k where
  agrees : ∀ {x z}, cls x = cls z → ObservableAgreement toPartitionQuotient x z

def Coarsens {X : Type} (P : PartitionQuotient X n) (Q : PartitionQuotient X m) : Prop :=
  ∀ ⦃x z⦄, Q.cls x = Q.cls z → P.cls x = P.cls z

namespace ObservableAgreement

variable {P : PartitionQuotient E.X n} {x z : E.X}

theorem supported (h : ObservableAgreement P x z) (a : E.A) (y : E.Y) :
    Supported E x a y ↔ Supported E z a y := by
  cases ht : E.terminal x <;> simp [Supported, ← h.terminal_eq, ht, h.support_eq]

theorem test_eq (h : ObservableAgreement P x z) (f : BehavioralFeature E n) :
    f.test P x = f.test P z := by
  cases f with
  | terminal => exact h.terminal_eq
  | loss t =>
    cases ht : E.terminal x <;> simp [BehavioralFeature.test, ← h.terminal_eq, ht, h.loss_eq]
  | support a y => exact decide_eq_decide.mpr (h.supported a y)
  | cost a y i t =>
    by_cases hy : Supported E x a y
    · simp [BehavioralFeature.test, ← h.supported, hy, h.cost_eq a y hy]
    · simp [BehavioralFeature.test, ← h.supported, hy]
  | peak a y t =>
    by_cases hy : Supported E x a y
    · simp [BehavioralFeature.test, ← h.supported, hy, h.peak_eq a y hy]
    · simp [BehavioralFeature.test, ← h.supported, hy]
  | successor a y b =>
    by_cases hy : Supported E x a y
    · simp [BehavioralFeature.test, ← h.supported, hy, h.successor_eq a y hy]
    · simp [BehavioralFeature.test, ← h.supported, hy]

theorem view (h : ObservableAgreement P x z) (same : P.cls x = P.cls z) (a : E.A) :
    observe P x a = observe P z a := by
  apply Prod.ext
  · cases ht : E.terminal x <;> simp [observe, ← h.terminal_eq, ht, h.support_eq]
  · funext y
    change P.cls (if Supported E x a y then _ else _) = P.cls (if Supported E z a y then _ else _)
    by_cases hy : Supported E x a y
    · rw [ite_eq_left hy, ite_eq_left ((h.supported _ _).1 hy)]
      exact h.successor_eq _ _ hy
    · rw [ite_eq_right hy, ite_eq_right (hy ∘ (h.supported _ _).2)]
      exact same

end ObservableAgreement

theorem BehaviorCongruence.coarsened (C : BehaviorCongruence E k)
    {P : PartitionQuotient E.X n} (hc : Coarsens P C.toPartitionQuotient)
    {x z : E.X} (h : C.cls x = C.cls z) : ObservableAgreement P x z :=
  ⟨(C.agrees h).terminal_eq, (C.agrees h).loss_eq, (C.agrees h).support_eq,
    (C.agrees h).cost_eq, (C.agrees h).peak_eq, fun a y hy => hc ((C.agrees h).successor_eq a y hy)⟩

theorem behavioral_test_invariant (P : PartitionQuotient E.X n) (C : BehaviorCongruence E k)
    (hc : Coarsens P C.toPartitionQuotient) (f : BehavioralFeature E n)
    {x z : E.X} (h : C.cls x = C.cls z) : f.test P x = f.test P z :=
  (C.coarsened hc h).test_eq f

structure EndogenousSplit (P : PartitionQuotient E.X n) where
  block : Fin n
  feature : BehavioralFeature E n
  conflict : CellConflict P block (feature.test P)

def EndogenousSplit.next {P : PartitionQuotient E.X n} (s : EndogenousSplit P) :=
  localCellSplit P s.block (s.feature.test P) s.conflict

theorem endogenous_split_preserves_congruence_coarsening {P : PartitionQuotient E.X n}
    (s : EndogenousSplit P) (C : BehaviorCongruence E k) (hc : Coarsens P C.toPartitionQuotient) :
    Coarsens s.next C.toPartitionQuotient := by
  intro x z h
  change localClass _ _ _ x = localClass _ _ _ z
  simp only [localClass, hc h, behavioral_test_invariant P C hc s.feature h]

theorem coarsening_block_count_le_congruence_index {X : Type} (P : PartitionQuotient X n)
    (Q : PartitionQuotient X k) (hc : Coarsens P Q) : n ≤ k := by
  have surj : Function.Surjective (fun j => P.cls (Q.rep j)) := by
    intro b
    exact ⟨Q.cls (P.rep b), (hc (Q.section_eq _)).trans (P.section_eq b)⟩
  simpa using Fintype.card_le_of_surjective _ surj

/-- Deduplication of actual response profiles also bounds the action menu.
Irrelevant metadata cannot reappear as a hidden representative tag on actions. -/
theorem quotient_menu_card_bound (P : PartitionQuotient E.X n) (C : BehaviorCongruence E k)
    (hc : Coarsens P C.toPartitionQuotient) :
    Fintype.card (Move P) ≤ k * Fintype.card E.A := by
  let encode (pair : Fin k × E.A) := ofState P (C.rep pair.1) pair.2
  have onto : Function.Surjective encode := by
    intro t
    obtain ⟨⟨x,a⟩, _, hx⟩ := Finset.mem_image.mp t.property
    refine ⟨(C.cls x,a), Subtype.ext ?_⟩
    change (a, observe P (C.rep (C.cls x)) a) = t.val
    have h := C.section_eq (C.cls x)
    have views : observe P (C.rep (C.cls x)) a = observe P x a :=
      (C.coarsened hc h).view (hc h) a
    exact (congrArg (fun v : View E n => (a, v)) views).trans hx
  simpa [Fintype.card_prod] using Fintype.card_le_of_surjective encode onto

inductive FissionTrace (E : CausalExecModel p) :
    ℕ → {n : ℕ} → PartitionQuotient E.X n → Prop
  | start : FissionTrace E 0 (PartitionQuotient.one E.initial)
  | step {r n} {P : PartitionQuotient E.X n} (prior : FissionTrace E r P)
      (s : EndogenousSplit P) : FissionTrace E (r + 1) s.next

theorem endogenous_fission_linear_size_and_step_bound {r : ℕ} {P : PartitionQuotient E.X n}
    (t : FissionTrace E r P) (C : BehaviorCongruence E k) :
    Coarsens P C.toPartitionQuotient ∧ n = 1 + r ∧ n ≤ k ∧ r ≤ k - 1 := by
  induction t with
  | start =>
    have h : Coarsens (PartitionQuotient.one E.initial) C.toPartitionQuotient :=
      by intro x z _; rfl
    exact ⟨h, rfl, coarsening_block_count_le_congruence_index _ _ h, Nat.zero_le _⟩
  | step prior s ih =>
    have h := endogenous_split_preserves_congruence_coarsening s C ih.1
    have bound := coarsening_block_count_le_congruence_index _ _ h
    obtain ⟨_, eqn, _⟩ := ih
    exact ⟨h, by omega, bound, by omega⟩

/-- Transitive closure compares any two checkpoints of a fission trace, including
nonconsecutive checkpoints. Each adjacent edge is the local projection. -/
inductive FissionSegment (E : CausalExecModel p) {n : ℕ} (P : PartitionQuotient E.X n) :
    {m : ℕ} → PartitionQuotient E.X m → Prop
  | refl : FissionSegment E P P
  | step {m : ℕ} {Q : PartitionQuotient E.X m} (prior : FissionSegment E P Q)
      (s : EndogenousSplit Q) : FissionSegment E P s.next

theorem FissionSegment.value_mono {P : PartitionQuotient E.X n} {Q : PartitionQuotient E.X m}
    (path : FissionSegment E P Q) {B : Resource p} {M : ℕ} :
    VRel (quotientExec E P) B M ≤ VRel (quotientExec E Q) B M := by
  induction path with
  | refl => exact le_rfl
  | step prior s ih => exact ih.trans (refinement_simulation_between_partitions (localProjection s.conflict)).value_le

theorem FissionTrace.segment {r : ℕ} {P : PartitionQuotient E.X n} (trace : FissionTrace E r P) :
    FissionSegment E (.one E.initial) P := by
  induction trace with
  | start => exact .refl
  | step _ s ih => exact .step ih s

/-! ## Finite counterexample discovery

A pair of replay states supplies its own thresholds and successor labels. The
table below has two orientations for numeric observations and only finitely many
action, outcome and resource-coordinate columns. Its result is executable.
-/

namespace ReplaySeparation

abbrev Column (E : CausalExecModel p) :=
  Unit ⊕ Unit ⊕ (E.A × E.Y) ⊕ (E.A × E.Y × Fin p) ⊕ (E.A × E.Y) ⊕ (E.A × E.Y)

def observation (P : PartitionQuotient E.X n) (z : E.X) : Column E → BehavioralFeature E n
  | .inl () => .terminal
  | .inr (.inl ()) => if E.terminal z then .loss (E.loss z) else .terminal
  | .inr (.inr (.inl (a,y))) => .support a y
  | .inr (.inr (.inr (.inl (a,y,i)))) =>
    if Supported E z a y then .cost a y i (E.cost z a y i) else .support a y
  | .inr (.inr (.inr (.inr (.inl (a,y))))) =>
    if Supported E z a y then .peak a y (E.peak z a y) else .support a y
  | .inr (.inr (.inr (.inr (.inr (a,y))))) =>
    if Supported E z a y then .successor a y (P.cls (E.successor z a y)) else .support a y

def featureAt (P : PartitionQuotient E.X n) (x z : E.X) (j : Bool × Column E) :=
  observation P (if j.1 then x else z) j.2

def separators (P : PartitionQuotient E.X n) (x z : E.X) : Finset (Bool × Column E) :=
  Finset.univ.filter fun j => (featureAt P x z j).test P x ≠ (featureAt P x z j).test P z

theorem observed_thresholds {α : Type} [LinearOrder α] {x z : α}
    (hx : decide (x ≤ x) = decide (z ≤ x)) (hz : decide (x ≤ z) = decide (z ≤ z)) :
    x = z := le_antisymm (of_decide_eq_true (hz.trans (decide_eq_true le_rfl)))
      (of_decide_eq_true (hx.symm.trans (decide_eq_true le_rfl)))

theorem observed_agreement (P : PartitionQuotient E.X n) (x z : E.X)
    (agree : ∀ j, (featureAt P x z j).test P x = (featureAt P x z j).test P z) :
    ObservableAgreement P x z := by
  have ht : E.terminal x = E.terminal z := agree (true, .inl ())
  have hs (a : E.A) (y : E.Y) : Supported E x a y ↔ Supported E z a y :=
    decide_eq_decide.mp (agree (true, .inr (.inr (.inl (a,y)))))
  refine ⟨ht, ?_, ?_, ?_, ?_, ?_⟩
  · intro hx
    have hz := ht.symm.trans hx
    apply observed_thresholds <;>
      first | simpa [featureAt, observation, BehavioralFeature.test, hx, hz] using
                agree (true, .inr (.inl ()))
            | simpa [featureAt, observation, BehavioralFeature.test, hx, hz] using
                agree (false, .inr (.inl ()))
  · intro hx a
    ext y
    simpa [Supported, hx, ht.symm.trans hx] using hs a y
  · intro a y hx
    have hz := (hs a y).1 hx
    funext i
    let j : Column E := .inr (.inr (.inr (.inl (a,y,i))))
    apply observed_thresholds
    · simpa [featureAt, observation, BehavioralFeature.test, j, Supported, hx.1, hx.2, hz.1, hz.2] using agree (true,j)
    · simpa [featureAt, observation, BehavioralFeature.test, j, Supported, hx.1, hx.2, hz.1, hz.2] using agree (false,j)
  · intro a y hx
    have hz := (hs a y).1 hx
    let j : Column E := .inr (.inr (.inr (.inr (.inl (a,y)))))
    apply observed_thresholds
    · simpa [featureAt, observation, BehavioralFeature.test, j, Supported, hx.1, hx.2, hz.1, hz.2] using agree (true,j)
    · simpa [featureAt, observation, BehavioralFeature.test, j, Supported, hx.1, hx.2, hz.1, hz.2] using agree (false,j)
  · intro a y hx
    have hz := (hs a y).1 hx
    let j : Column E := .inr (.inr (.inr (.inr (.inr (a,y)))))
    simpa [featureAt, observation, BehavioralFeature.test, j, Supported, hx.1, hx.2, hz.1, hz.2] using agree (false,j)

theorem complete (P : PartitionQuotient E.X n) (x z : E.X)
    (empty : ¬ (separators P x z).Nonempty) (f : BehavioralFeature E n) :
    f.test P x = f.test P z := by
  apply ObservableAgreement.test_eq _ f
  apply observed_agreement
  intro j
  by_contra ne
  exact empty ⟨j, Finset.mem_filter.mpr ⟨Finset.mem_univ _, ne⟩⟩

def splitAt (P : PartitionQuotient E.X n) (x z : E.X) (same : P.cls x = P.cls z)
    (j : Bool × Column E) (hit : j ∈ separators P x z) : EndogenousSplit P := by
  let f := featureAt P x z j
  have ne : f.test P x ≠ f.test P z := (Finset.mem_filter.mp hit).2
  cases hx : f.test P x <;> cases hz : f.test P z
  · exact False.elim (ne (hx.trans hz.symm))
  · exact ⟨P.cls z, f, z, x, rfl, same, hz, hx⟩
  · exact ⟨P.cls z, f, x, z, same, rfl, hx, hz⟩
  · exact False.elim (ne (hx.trans hz.symm))

def conflictingPairs (P : PartitionQuotient E.X n) : Finset (E.X × E.X) :=
  Finset.univ.filter fun z => P.cls z.1 = P.cls z.2 ∧ (separators P z.1 z.2).Nonempty

theorem discovery_exact (P : PartitionQuotient E.X n) :
    (conflictingPairs P).Nonempty ↔ Nonempty (EndogenousSplit P) := by
  constructor
  · rintro ⟨⟨x,z⟩, hit⟩
    obtain ⟨same, j, hj⟩ := (Finset.mem_filter.mp hit).2
    exact ⟨splitAt P x z same j hj⟩
  · rintro ⟨s⟩
    let w := s.conflict
    refine ⟨(w.yes,w.no), Finset.mem_filter.mpr ⟨Finset.mem_univ _, w.yes_cell.trans w.no_cell.symm, ?_⟩⟩
    by_contra no
    have e := complete P w.yes w.no no s.feature
    rw [w.yes_test, w.no_test] at e
    contradiction

end ReplaySeparation

/-! ## Stability and exact replay -/

def CellStable (P : PartitionQuotient E.X n) (b : Fin n) : Prop :=
  ∀ (f : BehavioralFeature E n) (x z : E.X), P.cls x = b → P.cls z = b →
    f.test P x = f.test P z

def BehaviorStable (P : PartitionQuotient E.X n) : Prop := ∀ b, CellStable P b

theorem stable_iff_no_endogenous_split (P : PartitionQuotient E.X n) :
    BehaviorStable P ↔ ¬ Nonempty (EndogenousSplit P) := by
  constructor
  · rintro h ⟨s⟩
    have eqn := h _ s.feature _ _ s.conflict.yes_cell s.conflict.no_cell
    rw [s.conflict.yes_test, s.conflict.no_test] at eqn
    contradiction
  · intro h b f x z hx hz
    cases ex : f.test P x <;> cases ez : f.test P z
    · rfl
    · exact False.elim (h ⟨⟨b, f, z, x, hz, hx, ez, ex⟩⟩)
    · exact False.elim (h ⟨⟨b, f, x, z, hx, hz, ex, ez⟩⟩)
    · rfl

def stableCongruence (P : PartitionQuotient E.X n) (hs : BehaviorStable P) :
    BehaviorCongruence E n where
  toPartitionQuotient := P
  agrees h := ReplaySeparation.observed_agreement _ _ _ fun _ => hs _ _ _ _ h rfl

namespace ExactCellReplay

variable (P : PartitionQuotient E.X n)

def AgreesAt (x : E.X) : Prop :=
  ∀ z, P.cls z = P.cls x → ObservableAgreement P z x

theorem stable_agrees (hs : BehaviorStable P) (x : E.X) : AgreesAt P x :=
  fun _ hz => (stableCongruence P hs).agrees hz

theorem minimum_eq {α : Type} [LinearOrder α] (f : E.X → α) (x : E.X)
    (constant : ∀ z, P.cls z = P.cls x → f z = f x) : P.minimum (P.cls x) f = f x :=
  le_antisymm (P.min_le _ rfl) (P.le_min fun z h => (constant z h).symm.le)

theorem terminal_eq (x : E.X) (hs : AgreesAt P x) :
    (quotientExec E P).terminal (P.cls x) = E.terminal x := by
  change decide (∃ z : E.X, P.cls z = P.cls x ∧ E.terminal z = true) = _
  cases ht : E.terminal x with
  | true => exact decide_eq_true ⟨x, rfl, ht⟩
  | false =>
    apply decide_eq_false
    rintro ⟨z, hz, h⟩
    have e := (hs z hz).terminal_eq
    rw [e, ht] at h
    contradiction

theorem view_eq (x : E.X) (hs : AgreesAt P x) (t : Move P) :
    response P (P.cls x) t = observe P x t.val.1 := by
  obtain ⟨z, hz, he⟩ := realized P (P.cls x) t
  exact he.symm.trans ((hs z hz).view hz _)

theorem cost_eq (x : E.X) (hs : AgreesAt P x) (a : Move P) (y : E.Y)
    (hy : Supported E x a.val.1 y) (i : Fin p) :
    (quotientExec E P).cost (P.cls x) a y i = E.cost x a.val.1 y i :=
  by
    change P.minimum _ (fun z => (observableExec E).cost z a.val.1 y i) = _
    rw [minimum_eq P _ x]
    · simp [hy.1, hy.2]
    · intro z h
      have hz := ((hs z h).supported _ _).2 hy
      simp [hy.1, hy.2, hz.1, hz.2, (hs z h).cost_eq _ _ hz]

theorem peak_eq (x : E.X) (hs : AgreesAt P x) (a : Move P) (y : E.Y)
    (hy : Supported E x a.val.1 y) :
    (quotientExec E P).peak (P.cls x) a y = E.peak x a.val.1 y :=
  by
    change P.minimum _ (fun z => (observableExec E).peak z a.val.1 y) = _
    rw [minimum_eq P _ x]
    · simp [hy.1, hy.2]
    · intro z h
      have hz := ((hs z h).supported _ _).2 hy
      simp [hy.1, hy.2, hz.1, hz.2, (hs z h).peak_eq _ _ hz]

theorem loss_eq (x : E.X) (hs : AgreesAt P x) (ht : E.terminal x = true) :
    (quotientExec E P).loss (P.cls x) = E.loss x := by
  change P.minimum _ (haltPrice E) = _
  rw [minimum_eq P _ x]
  · simp [haltPrice, ht]
  · intro z h
    have hz := (hs z h).terminal_eq.trans ht
    simp [haltPrice, hz, ht, (hs z h).loss_eq hz]

def replay : (t : CausalPolicy (quotientExec E P)) → LiftAttempt (quotientExec E P) E t
  | .halt => .halt
  | .act t next => .act t.val.1 (fun y => y) (fun y => replay (next y))

def closure : LiftClosure (quotientExec E P) E (zeroFloor p) :=
  ⟨fun b x => decide (P.cls x = b), fun _ _ => true⟩

def visited : CausalPolicy (quotientExec E P) → E.X → Finset E.X
  | .halt, x => {x}
  | .act a next, x => insert x (if E.terminal x then ∅ else
      (E.support x a.val.1).biUnion (fun y => visited (next y) (E.successor x a.val.1 y)))

theorem checked_on_replay (t : CausalPolicy (quotientExec E P))
    (x : E.X) (h : ℕ) (legal : t.Legal (P.cls x) h)
    (uniform : ∀ z ∈ visited P t x, AgreesAt P z) :
    (replay P t).Checks (closure P) (P.cls x) x := by
  induction t generalizing x h with
  | halt =>
    have hs := uniform x (Finset.mem_singleton_self _)
    have ht := (terminal_eq P x hs).symm.trans legal
    exact ⟨by simp [closure], rfl, ht, (loss_eq P x hs ht).symm.le⟩
  | act a next ih =>
    cases h with
    | zero => exact False.elim legal
    | succ h =>
      have hs := uniform x (Finset.mem_insert_self _ _)
      have active := (terminal_eq P x hs).symm.trans legal.1
      refine ⟨⟨by simp [closure], rfl, active⟩, ?_⟩
      intro y hy
      have hv := view_eq P x hs a
      have hy' : y ∈ (quotientExec E P).support (P.cls x) a := by
        change y ∈ (response P (P.cls x) a).1
        simpa [hv, observe, observableExec, active] using hy
      have hn : (quotientExec E P).successor (P.cls x) a y = P.cls (E.successor x a.val.1 y) :=
        by simpa [observe, observableExec, active, hy] using congrFun (congrArg Prod.snd hv) y
      refine ⟨⟨hy', (peak_eq P x hs a y ⟨active, hy⟩).symm.le,
        fun i => (cost_eq P x hs a y ⟨active, hy⟩ i).symm.le⟩, ?_⟩
      change (replay P (next y)).Checks _ ((quotientExec E P).successor _ _ _) _
      rw [hn]
      apply ih y _ h (hn ▸ legal.2 y hy')
      intro z hz
      apply uniform z
      apply Finset.mem_insert_of_mem
      simpa only [active, Bool.false_eq_true, ite_false] using
        (Finset.mem_biUnion.mpr ⟨y, hy, hz⟩ :
          z ∈ (E.support x a.val.1).biUnion (fun v => visited P (next v) (E.successor x a.val.1 v)))

theorem checked (hs : BehaviorStable P) (t : CausalPolicy (quotientExec E P))
    (x : E.X) (h : ℕ) (legal : t.Legal (P.cls x) h) :
    (replay P t).Checks (closure P) (P.cls x) x :=
  checked_on_replay P t x h legal fun z _ => stable_agrees P hs z

def maxPeak (E : CausalExecModel p) : ℕ :=
  finiteMax (Finset.univ : Finset (E.X × E.A × E.Y)) (fun z => (observableExec E).peak z.1 z.2.1 z.2.2)

def macroCompression (hs : BehaviorStable P) : MacroCompressionMorphism (quotientExec E P) E where
  represents b x := P.cls x = b
  initial := rfl
  span := 1
  peakBound := maxPeak E
  fragment _ _ t := .act t.val.1 (fun y => .exit y)
  fragment_verified b x t hb ht := by
    subst b
    have active := (terminal_eq P x (stable_agrees P hs x)).symm.trans ht
    refine ⟨active, ?_⟩
    intro y hy
    have hv := view_eq P x (stable_agrees P hs x) t
    have peak := le_finiteMax _ (fun z : E.X × E.A × E.Y => (observableExec E).peak z.1 z.2.1 z.2.2)
      (Finset.mem_univ (x, t.val.1, y))
    refine ⟨?_, ?_⟩
    · change (observableExec E).peak x t.val.1 y ≤ maxPeak E at peak
      simpa only [observableExec, active, hy, and_self, ite_true] using peak
    refine ⟨?_, ?_, le_rfl, ?_⟩
    · change y ∈ (response P (P.cls x) t).1
      simpa [hv, observe, observableExec, active] using hy
    · simpa [observe, observableExec, active, hy] using (congrFun (congrArg Prod.snd hv) y).symm
    · intro i; simpa using (cost_eq P x (stable_agrees P hs x) t y ⟨active,hy⟩ i).symm.le
  terminal b x hb ht := by
    subst b
    have on := (terminal_eq P x (stable_agrees P hs x)).symm.trans ht
    exact ⟨on, (loss_eq P x (stable_agrees P hs x) on).symm.le⟩
  horizon := by simp

end ExactCellReplay

theorem congruence_stabilization_exact_VRel (P : PartitionQuotient E.X n)
    (stable : ¬ Nonempty (EndogenousSplit P)) {B : Resource p} {M : ℕ} :
    (∃ f : MacroCompressionMorphism (quotientExec E P) E, f.span = 1) ∧
    VRel (quotientExec E P) B M = VRel E B M := by
  have hs := (stable_iff_no_endogenous_split P).2 stable
  refine ⟨⟨ExactCellReplay.macroCompression P hs, rfl⟩, le_antisymm (quotient_value_le P) ?_⟩
  apply le_iInf
  intro d
  let a := ExactCellReplay.replay P d.policy
  have checks := ExactCellReplay.checked P hs d.policy E.initial E.horizon d.legal
  let lifted := a.controller (ExactCellReplay.closure P) d checks le_rfl
    (a.fits_zero_of_checked _ d checks)
  have bound := (a.checked_sound _ _ _ _ d.legal checks).2.2.2
  exact (VRel_le_loss lifted.strip).trans (by exact_mod_cast bound)

/-- An actual failed replay of a legal tree exposes a behavioral distinction.
The caller supplies a tree, not a latent partition or predicate oracle. -/
theorem failed_replay_has_endogenous_split (P : PartitionQuotient E.X n)
    (t : CausalPolicy (quotientExec E P)) (x : E.X) (h : ℕ) (legal : t.Legal (P.cls x) h)
    (failed : ¬ (ExactCellReplay.replay P t).Checks (ExactCellReplay.closure P) (P.cls x) x) :
    ∃ z ∈ ExactCellReplay.visited P t x, ∃ other, P.cls other = P.cls z ∧
      (ReplaySeparation.separators P other z).Nonempty := by
  by_contra no
  apply failed
  apply ExactCellReplay.checked_on_replay P t x h legal
  intro z hz other same
  apply ReplaySeparation.observed_agreement
  intro j
  exact ReplaySeparation.complete P other z (fun hit => no ⟨z, hz, other, same, hit⟩) _

/-- Corrected J8(3) supplies a reachable replay cell and a finite separating
column when an exact optimal lower value survives attempted incumbent tightening. -/
theorem gap_localizes_fission (P : PartitionQuotient E.X n) {B : Resource p} {M : ℕ}
    (c : RelaxedController (quotientExec E P) B M) (L U ε : ℝ)
    (optimal : (c.policy.worstLoss (P.cls E.initial) : ℝ) = L) (lower : L ≤ VTot E (zeroFloor p) B M)
    (upper : L ≤ U) (epsilon : 0 ≤ ε)
    (gap : ε < (ExactCellReplay.replay P c.policy).tightenedUpper (ExactCellReplay.closure P) B M U - L) :
    ∃ z ∈ ExactCellReplay.visited P c.policy E.initial, ∃ other, P.cls other = P.cls z ∧
      (ReplaySeparation.separators P other z).Nonempty := by
  apply failed_replay_has_endogenous_split P c.policy E.initial E.horizon c.legal
  intro checked
  have eqn := (ExactCellReplay.replay P c.policy).faithful_lift_closes_gap
    (ExactCellReplay.closure P) c checked le_rfl
    ((ExactCellReplay.replay P c.policy).fits_zero_of_checked _ c checked) L U optimal lower upper
  rw [eqn] at gap
  linarith

/-! ## Paid refinement chunks and maximal runs -/

/-- Caller-verified J7 chunk bill. Admission reserves the declared resource cap,
abort reserve and coexisting resident footprints. Concrete snapshot scans and
the operation count of the finite solver depend on the representation. -/
structure ChunkQuote (p : ℕ) where
  work : Resource p
  tailCheck : Resource p
  cap : Resource p
  work_nonneg : ∀ i, 0 ≤ work i
  tail_nonneg : ∀ i, 0 ≤ tailCheck i
  within_cap : ∀ i, work i + tailCheck i ≤ cap i
  workspaceFootprint : ℕ

def ChunkQuote.Fits (q : ChunkQuote p) (B abort : Resource p) (M Mctrl : ℕ)
    (s : ChunkState E) : Prop :=
  (∀ i, s.paid i + q.cap i + rKeep (s.incumbent.node s.incumbent.root).reserve abort i ≤ B i) ∧
    s.incumbent.footprint + q.workspaceFootprint + Mctrl ≤ M

def ChunkQuote.admit (q : ChunkQuote p) {B abort : Resource p} {M Mctrl : ℕ}
    {s : ChunkState E} (h : q.Fits B abort M Mctrl s) : ChunkAdmission E B abort M Mctrl s :=
  ⟨q.work, q.tailCheck, q.cap, q.work_nonneg, q.tail_nonneg, q.within_cap, h.1,
    q.workspaceFootprint, _, le_rfl, h.2⟩

structure FissionPricing (E : CausalExecModel p) where
  quote : ∀ {n : ℕ} (P : PartitionQuotient E.X n), ChunkState E → EndogenousSplit P → ChunkQuote p

variable {B abort : Resource p} {M Mctrl : ℕ}

def plannerFeasible (J : ChunkedPlanner E floor B abort M Mctrl) : FullResourceController E floor B M :=
  certifiedAlgorithm J.incumbent J.verified J.Pinit Mctrl J.planningPeak J.covers
    (fun i => (add_le_add le_rfl (le_max_left _ _)).trans (J.initialization_reservation i))
    J.memory J.initialization_usage J.planning

noncomputable def fissionLower {P : PartitionQuotient E.X n} (w : EndogenousSplit P)
    (B : Resource p) (M : ℕ) : ℝ := (VRel (quotientExec E w.next) B M).toReal

theorem fissionLower_computed {P : PartitionQuotient E.X n} (w : EndogenousSplit P)
    (c : RelaxedController E B M) :
    ∃ u : ℚ, FiniteCellValue.solve (quotientExec E w.next) B M = some u ∧
      (u : ℝ) = fissionLower w B M ∧ ((u : ℝ) : EReal) = VRel (quotientExec E w.next) B M := by
  obtain ⟨d, _⟩ := FiniteCellValue.observable_controller c
  obtain ⟨u, hs, hv⟩ := FiniteCellValue.solve_exact ((partition_simulation_from_concrete w.next).controller d)
  exact ⟨u, hs, by simp [fissionLower, ← hv], hv⟩

theorem fissionLower_exact {P : PartitionQuotient E.X n} (w : EndogenousSplit P)
    (c : RelaxedController E B M) : (fissionLower w B M : EReal) = VRel (quotientExec E w.next) B M := by
  obtain ⟨u, _, hu, hv⟩ := fissionLower_computed w c
  rwa [← hu]

/-- The selected column disagrees at the failed node: either a direct repair of the
violated check (removing invalid halt, uncovered support, wrong covered successor, or
cutting at a separating threshold `τ` that restores the numeric bound) or an intermediate
refinement separating nonterminal/unsupported contamination that prevents a single-step
numeric cut. Descent follows supported, covered, aligned edges of the same replay. -/
inductive ReplayCause {P : PartitionQuotient E.X n} (w : EndogenousSplit P) :
    CausalPolicy (quotientExec E P) → E.X → Prop
  | halt {x} (cell : P.cls x = w.block)
      (mismatch :
        (E.terminal x = false ∧ w.feature = .terminal ∧
          (quotientExec E w.next).terminal (w.next.cls x) = false) ∨
        (E.terminal x = true ∧ (quotientExec E P).loss (P.cls x) < E.loss x ∧
          ((w.feature = .terminal ∧ ∀ z, w.next.cls z = w.next.cls x → E.terminal z = true) ∨
           (∃ τ : ℚ, (quotientExec E P).loss (P.cls x) ≤ τ ∧ τ < E.loss x ∧
             w.feature = .loss τ ∧
             E.loss x ≤ (quotientExec E w.next).loss (w.next.cls x))))) : ReplayCause w .halt x
  | edge {x : E.X} {a : Move P} {next : E.Y → CausalPolicy (quotientExec E P)} {y : E.Y}
      (cell : P.cls x = w.block) (supported : Supported E x a.val.1 y)
      (mismatch :
        (y ∉ (quotientExec E P).support (P.cls x) a ∧ w.feature = .support a.val.1 y ∧
          ∀ b : Move w.next, b.val.1 = a.val.1 → y ∈ (quotientExec E w.next).support (w.next.cls x) b) ∨
        ((quotientExec E P).peak (P.cls x) a y < E.peak x a.val.1 y ∧
          ((w.feature = .support a.val.1 y ∧
              ∀ z, w.next.cls z = w.next.cls x → Supported E z a.val.1 y) ∨
           (∃ τ : ℕ, (quotientExec E P).peak (P.cls x) a y ≤ τ ∧ τ < E.peak x a.val.1 y ∧
             w.feature = .peak a.val.1 y τ ∧
             E.peak x a.val.1 y ≤ (quotientExec E w.next).peak (w.next.cls x) (ofState w.next x a.val.1) y))) ∨
        (∃ i, (quotientExec E P).cost (P.cls x) a y i < E.cost x a.val.1 y i ∧
          ((w.feature = .support a.val.1 y ∧
              ∀ z, w.next.cls z = w.next.cls x → Supported E z a.val.1 y) ∨
           (∃ τ : ℚ, (quotientExec E P).cost (P.cls x) a y i ≤ τ ∧ τ < E.cost x a.val.1 y i ∧
             w.feature = .cost a.val.1 y i τ ∧
             E.cost x a.val.1 y i ≤
               (quotientExec E w.next).cost (w.next.cls x) (ofState w.next x a.val.1) y i))) ∨
        (y ∈ (quotientExec E P).support (P.cls x) a ∧
          let b := (quotientExec E P).successor (P.cls x) a y
          b ≠ P.cls (E.successor x a.val.1 y) ∧
            ((w.feature = .successor a.val.1 y (P.cls (E.successor x a.val.1 y)) ∧
                ∀ z, w.next.cls z = w.next.cls x →
                  Supported E z a.val.1 y ∧ P.cls (E.successor z a.val.1 y) = P.cls (E.successor x a.val.1 y)) ∨
             (w.feature = .successor a.val.1 y b ∧
                ∀ c : Move w.next, c.val.1 = a.val.1 → y ∈ (quotientExec E w.next).support (w.next.cls x) c →
                  (quotientExec E w.next).successor (w.next.cls x) c y = w.next.cls (E.successor x a.val.1 y))))) :
      ReplayCause w (.act a next) x
  | child {x : E.X} {a : Move P} {next : E.Y → CausalPolicy (quotientExec E P)} {y : E.Y}
      (supported : Supported E x a.val.1 y) (covered : y ∈ (quotientExec E P).support (P.cls x) a)
      (aligned : (quotientExec E P).successor (P.cls x) a y = P.cls (E.successor x a.val.1 y))
      (cause : ReplayCause w (next y) (E.successor x a.val.1 y)) : ReplayCause w (.act a next) x

/-- Completeness of replay attribution: every failed replay of a legal quotient policy
possesses an endogenous split satisfying `ReplayCause`. -/
theorem failed_replay_has_replay_cause (P : PartitionQuotient E.X n)
    (t : CausalPolicy (quotientExec E P)) (x : E.X) (h : ℕ) (legal : t.Legal (P.cls x) h)
    (failed : ¬ (ExactCellReplay.replay P t).Checks (ExactCellReplay.closure P) (P.cls x) x) :
    ∃ w : EndogenousSplit P, ReplayCause w t x := by
  classical
  induction t generalizing x h with
  | halt =>
    obtain ⟨z₀, hz₀, hz₀t⟩ := of_decide_eq_true (show (quotientExec E P).terminal (P.cls x) = true from legal)
    by_cases hxt : E.terminal x = true
    · have hloss : (quotientExec E P).loss (P.cls x) < E.loss x := by
        by_contra hle
        exact failed ⟨by simp [ExactCellReplay.closure], rfl, hxt, not_lt.mp hle⟩
      by_cases hnt : ∃ z₁, P.cls z₁ = P.cls x ∧ E.terminal z₁ = false
      · obtain ⟨z₁, hz₁, hz₁f⟩ := hnt
        let w : EndogenousSplit P := ⟨P.cls x, .terminal, ⟨x, z₁, rfl, hz₁, hxt, hz₁f⟩⟩
        refine ⟨w, .halt rfl (Or.inr ⟨hxt, hloss, Or.inl ⟨rfl, fun z hz => ?_⟩⟩)⟩
        have hxlast : w.next.cls x = Fin.last n :=
          (localCellSplit_card_exact w.conflict).2.2.2.1 x |>.mpr ⟨rfl, hxt⟩
        have hzlast : w.next.cls z = Fin.last n := hz.trans hxlast
        exact ((localCellSplit_card_exact w.conflict).2.2.2.1 z |>.mp hzlast).2
      · push Not at hnt
        have hallt : ∀ z, P.cls z = P.cls x → E.terminal z = true := fun z hz => by
          cases hzt : E.terminal z
          · exact False.elim (hnt z hz hzt)
          · rfl
        obtain ⟨zmin, hzmin_mem, hzmin_eq⟩ :=
          Finset.exists_mem_eq_inf' (P.fiber_nonempty (P.cls x)) (haltPrice E)
        have hzmin : P.cls zmin = P.cls x := (P.mem_fiber _ _).1 hzmin_mem
        have hzmin_t : E.terminal zmin = true := hallt zmin hzmin
        have hzmin_loss : E.loss zmin = (quotientExec E P).loss (P.cls x) := by
          change E.loss zmin = P.minimum (P.cls x) (haltPrice E)
          rw [PartitionQuotient.minimum, hzmin_eq]
          simp [haltPrice, hzmin_t]
        let S : Finset E.X := (P.fiber (P.cls x)).filter (fun z => E.loss z < E.loss x)
        have hS : S.Nonempty := ⟨zmin, Finset.mem_filter.mpr ⟨hzmin_mem, hzmin_loss.symm ▸ hloss⟩⟩
        let τ : ℚ := S.sup' hS E.loss
        have hlo_le : (quotientExec E P).loss (P.cls x) ≤ τ :=
          hzmin_loss ▸ Finset.le_sup' E.loss (Finset.mem_filter.mpr ⟨hzmin_mem, hzmin_loss.symm ▸ hloss⟩)
        have hτ_lt : τ < E.loss x :=
          (Finset.sup'_lt_iff hS).2 fun z hz => (Finset.mem_filter.mp hz).2
        have hyes : (BehavioralFeature.loss τ).test P zmin = true :=
          decide_eq_true ⟨hzmin_t, hzmin_loss.symm ▸ hlo_le⟩
        have hno : (BehavioralFeature.loss τ).test P x = false :=
          decide_eq_false (fun h => not_lt.mpr h.2 hτ_lt)
        let w : EndogenousSplit P := ⟨P.cls x, .loss τ, ⟨zmin, x, hzmin, rfl, hyes, hno⟩⟩
        refine ⟨w, .halt rfl (Or.inr ⟨hxt, hloss, Or.inr ⟨τ, hlo_le, hτ_lt, rfl, ?_⟩⟩)⟩
        apply w.next.le_min
        intro z hz
        have hxcast : w.next.cls x = (P.cls x).castSucc :=
          (localCellSplit_card_exact w.conflict).2.2.2.2 x |>.mpr ⟨rfl, hno⟩
        have hzpair := (localCellSplit_card_exact w.conflict).2.2.2.2 z |>.mp (hz.trans hxcast)
        have hzt : E.terminal z = true := hallt z hzpair.1
        have hgt : τ < E.loss z := by
          by_contra hle
          have htr : (BehavioralFeature.loss τ).test P z = true :=
            decide_eq_true ⟨hzt, not_lt.mp hle⟩
          exact Bool.noConfusion (htr.symm.trans hzpair.2)
        have hxle : E.loss x ≤ E.loss z := by
          by_contra hlt
          have hmem : z ∈ S := Finset.mem_filter.mpr ⟨(P.mem_fiber _ _).2 hzpair.1, not_le.mp hlt⟩
          exact not_le_of_gt hgt (Finset.le_sup' E.loss hmem)
        simpa [haltPrice, hzt] using hxle
    · have hxf : E.terminal x = false := by cases hx : E.terminal x <;> simp_all
      let w : EndogenousSplit P := ⟨P.cls x, .terminal, ⟨z₀, x, hz₀, rfl, hz₀t, hxf⟩⟩
      refine ⟨w, .halt rfl (Or.inl ⟨hxf, rfl, ?_⟩)⟩
      apply decide_eq_false
      rintro ⟨z, hz, hzt⟩
      have hxcast : w.next.cls x = (P.cls x).castSucc :=
        (localCellSplit_card_exact w.conflict).2.2.2.2 x |>.mpr ⟨rfl, hxf⟩
      have hzpair := (localCellSplit_card_exact w.conflict).2.2.2.2 z |>.mp (hz.trans hxcast)
      exact Bool.noConfusion (hzt.symm.trans hzpair.2)
  | act a next ih =>
    cases h with
    | zero => exact False.elim legal
    | succ h =>
      have hallf : ∀ z, P.cls z = P.cls x → E.terminal z = false := by
        intro z hz
        cases hzt : E.terminal z
        · rfl
        · have ht : (quotientExec E P).terminal (P.cls x) = true := decide_eq_true ⟨z, hz, hzt⟩
          exact Bool.noConfusion (ht.symm.trans legal.1)
      have hxf : E.terminal x = false := hallf x rfl
      have hbad : ∃ y ∈ E.support x a.val.1,
          ¬ ((y ∈ (quotientExec E P).support (P.cls x) a ∧
              E.peak x a.val.1 y ≤ (quotientExec E P).peak (P.cls x) a y ∧
              ∀ i, E.cost x a.val.1 y i ≤ (quotientExec E P).cost (P.cls x) a y i) ∧
            (ExactCellReplay.replay P (next y)).Checks (ExactCellReplay.closure P)
              ((quotientExec E P).successor (P.cls x) a y) (E.successor x a.val.1 y)) := by
        by_contra hall
        push Not at hall
        exact failed ⟨⟨by simp [ExactCellReplay.closure], rfl, hxf⟩, hall⟩
      obtain ⟨y, hy, hfail⟩ := hbad
      have hsupx : Supported E x a.val.1 y := ⟨hxf, hy⟩
      by_cases hcov : y ∈ (quotientExec E P).support (P.cls x) a
      · by_cases hpeak : E.peak x a.val.1 y ≤ (quotientExec E P).peak (P.cls x) a y
        · by_cases hcost : ∀ i, E.cost x a.val.1 y i ≤ (quotientExec E P).cost (P.cls x) a y i
          · by_cases halign : (quotientExec E P).successor (P.cls x) a y = P.cls (E.successor x a.val.1 y)
            · have hchild_fail : ¬ (ExactCellReplay.replay P (next y)).Checks (ExactCellReplay.closure P)
                  (P.cls (E.successor x a.val.1 y)) (E.successor x a.val.1 y) := by
                intro hok
                exact hfail ⟨⟨hcov, hpeak, hcost⟩, halign ▸ hok⟩
              obtain ⟨w, hcw⟩ := ih y (E.successor x a.val.1 y) h (halign ▸ legal.2 y hcov) hchild_fail
              exact ⟨w, .child hsupx hcov halign hcw⟩
            · obtain ⟨z₀, hz₀, hobs⟩ := realized P (P.cls x) a
              have hz₀f : E.terminal z₀ = false := hallf z₀ hz₀
              have hz₀y : y ∈ E.support z₀ a.val.1 := by
                have h1 : y ∈ (observe P z₀ a.val.1).1 := by
                  change y ∈ (response P (P.cls x) a).1 at hcov
                  rwa [← hobs] at hcov
                simpa [observe, observableExec, hz₀f] using h1
              have hz₀s : P.cls (E.successor z₀ a.val.1 y) = (quotientExec E P).successor (P.cls x) a y := by
                have h2 := congrFun (congrArg Prod.snd hobs) y
                simpa [observe, observableExec, hz₀f, hz₀y] using h2
              let bx := P.cls (E.successor x a.val.1 y)
              have hyes : (BehavioralFeature.successor a.val.1 y bx).test P x = true :=
                decide_eq_true ⟨hsupx, rfl⟩
              have hno : (BehavioralFeature.successor a.val.1 y bx).test P z₀ = false :=
                decide_eq_false (fun h => halign (hz₀s.symm.trans h.2))
              let w : EndogenousSplit P := ⟨P.cls x, .successor a.val.1 y bx, ⟨x, z₀, rfl, hz₀, hyes, hno⟩⟩
              refine ⟨w, .edge rfl hsupx (Or.inr (Or.inr (Or.inr ⟨hcov, halign, Or.inl ⟨rfl, fun z hz => ?_⟩⟩)))⟩
              have hxlast : w.next.cls x = Fin.last n :=
                (localCellSplit_card_exact w.conflict).2.2.2.1 x |>.mpr ⟨rfl, hyes⟩
              have hzlast := (localCellSplit_card_exact w.conflict).2.2.2.1 z |>.mp (hz.trans hxlast)
              exact of_decide_eq_true hzlast.2
          · push Not at hcost
            obtain ⟨i, hci⟩ := hcost
            by_cases hunsup : ∃ z₁, P.cls z₁ = P.cls x ∧ ¬ Supported E z₁ a.val.1 y
            · obtain ⟨z₁, hz₁, hz₁u⟩ := hunsup
              have hyes : (BehavioralFeature.support a.val.1 y).test P x = true := decide_eq_true hsupx
              have hno : (BehavioralFeature.support a.val.1 y).test P z₁ = false := decide_eq_false hz₁u
              let w : EndogenousSplit P := ⟨P.cls x, .support a.val.1 y, ⟨x, z₁, rfl, hz₁, hyes, hno⟩⟩
              refine ⟨w, .edge rfl hsupx (Or.inr (Or.inr (Or.inl ⟨i, hci, Or.inl ⟨rfl, fun z hz => ?_⟩⟩)))⟩
              have hxlast : w.next.cls x = Fin.last n :=
                (localCellSplit_card_exact w.conflict).2.2.2.1 x |>.mpr ⟨rfl, hyes⟩
              have hzlast := (localCellSplit_card_exact w.conflict).2.2.2.1 z |>.mp (hz.trans hxlast)
              exact of_decide_eq_true hzlast.2
            · push Not at hunsup
              obtain ⟨zmin, hzmin_mem, hzmin_eq⟩ :=
                Finset.exists_mem_eq_inf' (P.fiber_nonempty (P.cls x))
                  (fun z => (observableExec E).cost z a.val.1 y i)
              have hzmin : P.cls zmin = P.cls x := (P.mem_fiber _ _).1 hzmin_mem
              have hzmin_sup : Supported E zmin a.val.1 y := hunsup zmin hzmin
              have hzmin_cost : E.cost zmin a.val.1 y i = (quotientExec E P).cost (P.cls x) a y i := by
                change E.cost zmin a.val.1 y i = P.minimum (P.cls x) (fun z => (observableExec E).cost z a.val.1 y i)
                rw [PartitionQuotient.minimum, hzmin_eq]
                simp [hzmin_sup.1, hzmin_sup.2]
              let S : Finset E.X := (P.fiber (P.cls x)).filter (fun z => E.cost z a.val.1 y i < E.cost x a.val.1 y i)
              have hS : S.Nonempty := ⟨zmin, Finset.mem_filter.mpr ⟨hzmin_mem, hzmin_cost.symm ▸ hci⟩⟩
              let τ : ℚ := S.sup' hS (fun z => E.cost z a.val.1 y i)
              have hlo_le : (quotientExec E P).cost (P.cls x) a y i ≤ τ :=
                hzmin_cost ▸ Finset.le_sup' (fun z => E.cost z a.val.1 y i)
                  (Finset.mem_filter.mpr ⟨hzmin_mem, hzmin_cost.symm ▸ hci⟩)
              have hτ_lt : τ < E.cost x a.val.1 y i :=
                (Finset.sup'_lt_iff hS).2 fun z hz => (Finset.mem_filter.mp hz).2
              have hyes : (BehavioralFeature.cost a.val.1 y i τ).test P zmin = true :=
                decide_eq_true ⟨hzmin_sup, hzmin_cost.symm ▸ hlo_le⟩
              have hno : (BehavioralFeature.cost a.val.1 y i τ).test P x = false :=
                decide_eq_false (fun h => not_lt.mpr h.2 hτ_lt)
              let w : EndogenousSplit P := ⟨P.cls x, .cost a.val.1 y i τ, ⟨zmin, x, hzmin, rfl, hyes, hno⟩⟩
              refine ⟨w, .edge rfl hsupx (Or.inr (Or.inr (Or.inl ⟨i, hci, Or.inr ⟨τ, hlo_le, hτ_lt, rfl, ?_⟩⟩)))⟩
              apply w.next.le_min
              intro z hz
              have hxcast : w.next.cls x = (P.cls x).castSucc :=
                (localCellSplit_card_exact w.conflict).2.2.2.2 x |>.mpr ⟨rfl, hno⟩
              have hzpair := (localCellSplit_card_exact w.conflict).2.2.2.2 z |>.mp (hz.trans hxcast)
              have hzsup : Supported E z a.val.1 y := hunsup z hzpair.1
              have hgt : τ < E.cost z a.val.1 y i := by
                by_contra hle
                have htr : (BehavioralFeature.cost a.val.1 y i τ).test P z = true :=
                  decide_eq_true ⟨hzsup, not_lt.mp hle⟩
                exact Bool.noConfusion (htr.symm.trans hzpair.2)
              have hxle : E.cost x a.val.1 y i ≤ E.cost z a.val.1 y i := by
                by_contra hlt
                have hmem : z ∈ S := Finset.mem_filter.mpr ⟨(P.mem_fiber _ _).2 hzpair.1, not_le.mp hlt⟩
                exact not_le_of_gt hgt (Finset.le_sup' (fun z => E.cost z a.val.1 y i) hmem)
              change E.cost x a.val.1 y i ≤ (observableExec E).cost z a.val.1 y i
              simpa [observableExec, hzsup.1, hzsup.2] using hxle
        · have hpk : (quotientExec E P).peak (P.cls x) a y < E.peak x a.val.1 y := not_le.mp hpeak
          by_cases hunsup : ∃ z₁, P.cls z₁ = P.cls x ∧ ¬ Supported E z₁ a.val.1 y
          · obtain ⟨z₁, hz₁, hz₁u⟩ := hunsup
            have hyes : (BehavioralFeature.support a.val.1 y).test P x = true := decide_eq_true hsupx
            have hno : (BehavioralFeature.support a.val.1 y).test P z₁ = false := decide_eq_false hz₁u
            let w : EndogenousSplit P := ⟨P.cls x, .support a.val.1 y, ⟨x, z₁, rfl, hz₁, hyes, hno⟩⟩
            refine ⟨w, .edge rfl hsupx (Or.inr (Or.inl ⟨hpk, Or.inl ⟨rfl, fun z hz => ?_⟩⟩))⟩
            have hxlast : w.next.cls x = Fin.last n :=
              (localCellSplit_card_exact w.conflict).2.2.2.1 x |>.mpr ⟨rfl, hyes⟩
            have hzlast := (localCellSplit_card_exact w.conflict).2.2.2.1 z |>.mp (hz.trans hxlast)
            exact of_decide_eq_true hzlast.2
          · push Not at hunsup
            obtain ⟨zmin, hzmin_mem, hzmin_eq⟩ :=
              Finset.exists_mem_eq_inf' (P.fiber_nonempty (P.cls x))
                (fun z => (observableExec E).peak z a.val.1 y)
            have hzmin : P.cls zmin = P.cls x := (P.mem_fiber _ _).1 hzmin_mem
            have hzmin_sup : Supported E zmin a.val.1 y := hunsup zmin hzmin
            have hzmin_peak : E.peak zmin a.val.1 y = (quotientExec E P).peak (P.cls x) a y := by
              change E.peak zmin a.val.1 y = P.minimum (P.cls x) (fun z => (observableExec E).peak z a.val.1 y)
              rw [PartitionQuotient.minimum, hzmin_eq]
              simp [hzmin_sup.1, hzmin_sup.2]
            let τ : ℕ := E.peak x a.val.1 y - 1
            have hlo_le : (quotientExec E P).peak (P.cls x) a y ≤ τ := by omega
            have hτ_lt : τ < E.peak x a.val.1 y := by omega
            have hyes : (BehavioralFeature.peak a.val.1 y τ).test P zmin = true :=
              decide_eq_true ⟨hzmin_sup, hzmin_peak.symm ▸ hlo_le⟩
            have hno : (BehavioralFeature.peak a.val.1 y τ).test P x = false :=
              decide_eq_false (fun h => not_lt.mpr h.2 hτ_lt)
            let w : EndogenousSplit P := ⟨P.cls x, .peak a.val.1 y τ, ⟨zmin, x, hzmin, rfl, hyes, hno⟩⟩
            refine ⟨w, .edge rfl hsupx (Or.inr (Or.inl ⟨hpk, Or.inr ⟨τ, hlo_le, hτ_lt, rfl, ?_⟩⟩))⟩
            apply w.next.le_min
            intro z hz
            have hxcast : w.next.cls x = (P.cls x).castSucc :=
              (localCellSplit_card_exact w.conflict).2.2.2.2 x |>.mpr ⟨rfl, hno⟩
            have hzpair := (localCellSplit_card_exact w.conflict).2.2.2.2 z |>.mp (hz.trans hxcast)
            have hzsup : Supported E z a.val.1 y := hunsup z hzpair.1
            have hgt : τ < E.peak z a.val.1 y := by
              by_contra hle
              have htr : (BehavioralFeature.peak a.val.1 y τ).test P z = true :=
                decide_eq_true ⟨hzsup, not_lt.mp hle⟩
              exact Bool.noConfusion (htr.symm.trans hzpair.2)
            have hxle : E.peak x a.val.1 y ≤ E.peak z a.val.1 y := by omega
            change E.peak x a.val.1 y ≤ (observableExec E).peak z a.val.1 y
            simpa [observableExec, hzsup.1, hzsup.2] using hxle
      · obtain ⟨z₀, hz₀, hobs⟩ := realized P (P.cls x) a
        have hz₀f : E.terminal z₀ = false := hallf z₀ hz₀
        have hz₀u : ¬ Supported E z₀ a.val.1 y := by
          intro hsup
          apply hcov
          change y ∈ (response P (P.cls x) a).1
          rw [← hobs]
          simpa [observe, observableExec, hz₀f] using hsup.2
        have hyes : (BehavioralFeature.support a.val.1 y).test P x = true := decide_eq_true hsupx
        have hno : (BehavioralFeature.support a.val.1 y).test P z₀ = false := decide_eq_false hz₀u
        let w : EndogenousSplit P := ⟨P.cls x, .support a.val.1 y, ⟨x, z₀, rfl, hz₀, hyes, hno⟩⟩
        refine ⟨w, .edge rfl hsupx (Or.inl ⟨hcov, rfl, fun b hb => ?_⟩)⟩
        obtain ⟨z, hz, hobs'⟩ := realized w.next (w.next.cls x) b
        have hxlast : w.next.cls x = Fin.last n :=
          (localCellSplit_card_exact w.conflict).2.2.2.1 x |>.mpr ⟨rfl, hyes⟩
        have hzlast := (localCellSplit_card_exact w.conflict).2.2.2.1 z |>.mp (hz.trans hxlast)
        have hzsup : Supported E z a.val.1 y := of_decide_eq_true hzlast.2
        change y ∈ (response w.next (w.next.cls x) b).1
        rw [← hobs', hb]
        simpa [observe, observableExec, hzsup.1] using hzsup.2

def ReplayFailureWitness {P : PartitionQuotient E.X n} (w : EndogenousSplit P)
    (B : Resource p) (M : ℕ) : Prop :=
  ∃ c : RelaxedController (quotientExec E P) B M,
    ((c.policy.worstLoss (P.cls E.initial) : ℝ) : EReal) = VRel (quotientExec E P) B M ∧
    ¬ ((ExactCellReplay.replay P c.policy).Checks (ExactCellReplay.closure P) (P.cls E.initial) E.initial) ∧
    ReplayCause w c.policy E.initial

/-- Every paid step carries its own optimal replay failure and identifying split as
data, preserving the transition choice and replacement witness. -/
inductive FissionChunkStep (price : FissionPricing E) (floor : ControlFloor p)
    (B abort : Resource p) (M Mctrl : ℕ) (ε : ℝ) {P : PartitionQuotient E.X n}
    (s : ChunkState E) (w : EndogenousSplit P) : ChunkState E → Type
  | retain (failure : ReplayFailureWitness w B M) (gap : ε < s.upper - s.lower)
      (fit : (price.quote P s w).Fits B abort M Mctrl s) :
      FissionChunkStep price floor B abort M Mctrl ε s w
        ⟨((price.quote P s w).admit fit).nextPaid, s.incumbent, max s.lower (fissionLower w B M), true⟩
  | replace (failure : ReplayFailureWitness w B M) (gap : ε < s.upper - s.lower)
      (fit : (price.quote P s w).Fits B abort M Mctrl s)
      (d : PolicyDAG E) (verified : verifyPolicyDAG d = true)
      (reserve : ∀ i, ((price.quote P s w).admit fit).nextPaid i +
        rKeep (d.node d.root).reserve abort i ≤ B i)
      (memory : d.memoryBound + Mctrl ≤ M) (switchOverhead switchPeak : ℕ)
      (switch_usage : s.incumbent.footprint + d.footprint + Mctrl + switchOverhead ≤ switchPeak)
      (switch_floor : floor.minPlanningPeak ≤ switchPeak) (switch_guard : switchPeak ≤ M)
      (improves : ((d.node d.root).upper : ℝ) ≤ s.upper) :
      FissionChunkStep price floor B abort M Mctrl ε s w
        ⟨((price.quote P s w).admit fit).nextPaid, d, max s.lower (fissionLower w B M), true⟩

variable {price : FissionPricing E} {ε : ℝ}

theorem FissionChunkStep.attribution {P : PartitionQuotient E.X n} {s t : ChunkState E}
    {w : EndogenousSplit P} (step : FissionChunkStep price floor B abort M Mctrl ε s w t) :
    ReplayFailureWitness w B M := by cases step <;> assumption

theorem FissionChunkStep.transition {P : PartitionQuotient E.X n} {s t : ChunkState E}
    {w : EndogenousSplit P} (step : FissionChunkStep price floor B abort M Mctrl ε s w t)
    (live : s.contractValid = true) (c : FullResourceController E floor B M) :
    ChunkTransition E floor B abort M Mctrl s t ∧ t.contractValid = true ∧
    t.lower = max s.lower (fissionLower w B M) := by
  have valid : fissionLower w B M ≤ VTot E floor B M := (fissionLower_exact w c.strip).le.trans
    ((quotient_value_le _).trans optimistic_control_free_le_total)
  cases step with
  | retain _ _ fit => exact ⟨.retain _ live _ _ valid, rfl, rfl⟩
  | replace _ _ fit d v r m o sp usage fl sg i =>
    exact ⟨.replace _ live _ d v r m o sp usage fl sg i _ valid, rfl, rfl⟩

/-- Concrete data-carrying run of paid endogenous fission chunks, retaining the exact
sequence of splits and intermediate states (not erased by proof irrelevance). -/
inductive FissionChunkRun {E : CausalExecModel p} {B abort : Resource p} {M Mctrl : ℕ}
    (J : ChunkedPlanner E floor B abort M Mctrl) (price : FissionPricing E)
    (ε : ℝ) : ℕ → {n : ℕ} → PartitionQuotient E.X n → ChunkState E → Type
  | start (published : (J.initial.lower : EReal) = VRel (quotientExec E (.one E.initial)) B M) :
      FissionChunkRun J price ε 0 (.one E.initial) J.initial
  | advance {r n} {P : PartitionQuotient E.X n} {s t : ChunkState E}
      (prior : FissionChunkRun J price ε r P s) (w : EndogenousSplit P)
      (step : FissionChunkStep price floor B abort M Mctrl ε s w t) :
      FissionChunkRun J price ε (r+1) w.next t

variable {J : ChunkedPlanner E floor B abort M Mctrl} {r : ℕ}

def FissionChunkRun.historyStates :
    {r n : ℕ} → {P : PartitionQuotient E.X n} → {s : ChunkState E} →
    FissionChunkRun J price ε r P s → List (ChunkState E)
  | _, _, _, _, .start _ => [J.initial]
  | _, _, _, t, .advance prior _ _ => prior.historyStates ++ [t]

theorem FissionChunkRun.checkpoint {P : PartitionQuotient E.X n} {s : ChunkState E}
    (run : FissionChunkRun J price ε r P s) :
    ChunkRun J r s ∧ FissionTrace E r P ∧ ChunkInvariant E floor B abort M Mctrl s ∧
    s.contractValid = true ∧ (s.lower : EReal) = VRel (quotientExec E P) B M ∧
    J.initial.lower ≤ s.lower ∧ s.upper ≤ J.initial.upper := by
  induction run with
  | start h => exact ⟨.start, .start, J.initial_invariant, J.initial_live, h, le_rfl, le_rfl⟩
  | advance prior w step ih =>
    obtain ⟨run, trace, inv, live, exactLo, lo, hi⟩ := ih
    obtain ⟨edge, live', pubBound⟩ := step.transition live (plannerFeasible J)
    have mono := (refinement_value_chain (localProjection w.conflict) floor (B := B) (M := M)).1
    have bounds := chunk_bounds_monotone edge
    refine ⟨.advance run edge, .step trace w, chunk_invariant_preserved J.covers.2.1 inv edge,
      live', ?_, lo.trans bounds.1, bounds.2.trans hi⟩
    have eqv := fissionLower_exact w (plannerFeasible J).strip
    have hm := EReal.coe_le_coe_iff.mp
      (exactLo.le.trans (mono.trans eqv.ge))
    rw [pubBound, max_eq_right hm]
    exact eqv

def FissionMaximal (price : FissionPricing E) (floor : ControlFloor p) (B abort : Resource p) (M Mctrl : ℕ) (ε : ℝ)
    (P : PartitionQuotient E.X n) (s : ChunkState E) : Prop :=
  ¬ ∃ (w : EndogenousSplit P) (t : ChunkState E), Nonempty (FissionChunkStep price floor B abort M Mctrl ε s w t)

theorem no_paid_step_of_clean_optimal_replays {P : PartitionQuotient E.X n} (s : ChunkState E)
    (clean : ∀ c : RelaxedController (quotientExec E P) B M,
      ((c.policy.worstLoss (P.cls E.initial) : ℝ) : EReal) = VRel (quotientExec E P) B M →
      (ExactCellReplay.replay P c.policy).Checks (ExactCellReplay.closure P) (P.cls E.initial) E.initial) :
    FissionMaximal price floor B abort M Mctrl ε P s := by
  rintro ⟨w, t, ⟨step⟩⟩
  obtain ⟨c, opt, failed, _⟩ := step.attribution
  exact failed (clean c opt)

theorem no_paid_step_of_stability {P : PartitionQuotient E.X n} (s : ChunkState E)
    (hs : BehaviorStable P) : FissionMaximal price floor B abort M Mctrl ε P s :=
  no_paid_step_of_clean_optimal_replays s fun c _ =>
    ExactCellReplay.checked P hs c.policy E.initial E.horizon c.legal

/-- Complete four-way maximality characterization: at any maximal checkpoint either
the gap closes to `ε`, the quotient stabilizes globally, every optimal quotient replay
already lifts faithfully (so `VRel(quotient) = VRel(E)` with zero relaxation gap), or
there exists an explicitly witnessed failed optimal replay whose repairing split is
blocked by J7 reservation. -/
theorem thmOP1B_endogenous_fission_anytime_convergence {P : PartitionQuotient E.X n}
    {s : ChunkState E} (run : FissionChunkRun J price ε r P s) (C : BehaviorCongruence E k) :
    ChunkInvariant E floor B abort M Mctrl s ∧ ChunkRun J r s ∧
    n = 1 + r ∧ n ≤ k ∧ r ≤ k - 1 ∧
    (∀ i, s.paid i + s.incumbent.executable.resource E.initial i ≤ B i) ∧
    s.incumbent.executable.memory E.initial + Mctrl ≤ M ∧ (∀ i, s.paid i + abort i ≤ B i) ∧
    J.initial.lower ≤ s.lower ∧ s.lower ≤ VTot E floor B M ∧ VTot E floor B M ≤ s.upper ∧
    s.upper ≤ J.initial.upper ∧
    (FissionMaximal price floor B abort M Mctrl ε P s →
      (s.upper - s.lower ≤ ε ∧
        (s.incumbent.executable.worstLoss E.initial : ℝ) ≤ VTot E floor B M + ε) ∨
      (BehaviorStable P ∧ VRel (quotientExec E P) B M = VRel E B M) ∨
      ((∀ c : RelaxedController (quotientExec E P) B M,
          ((c.policy.worstLoss (P.cls E.initial) : ℝ) : EReal) = VRel (quotientExec E P) B M →
          (ExactCellReplay.replay P c.policy).Checks (ExactCellReplay.closure P) (P.cls E.initial) E.initial) ∧
        VRel (quotientExec E P) B M = VRel E B M) ∨
      (∃ w : EndogenousSplit P, ReplayFailureWitness w B M ∧
        ∀ w' : EndogenousSplit P, ReplayFailureWitness w' B M → ¬ (price.quote P s w').Fits B abort M Mctrl s)) := by
  classical
  obtain ⟨core, trace, inv, live, _, lo, hi⟩ := run.checkpoint
  obtain ⟨_, size, bound, steps⟩ := endogenous_fission_linear_size_and_step_bound trace C
  obtain ⟨safe, valid, _⟩ := thmJ7_chunked_anytime_exit_and_monotonicity J core
  obtain ⟨pay, mem, lower, upper⟩ := valid live
  refine ⟨inv, core, size, bound, steps, pay, mem, safe, lo, lower, upper, hi, ?_⟩
  intro maximal
  by_cases closed : s.upper - s.lower ≤ ε
  · left
    have h : (s.incumbent.executable.worstLoss E.initial : ℝ) ≤ s.upper := by
      unfold ChunkState.upper
      exact_mod_cast (s.incumbent.verified_executable (inv.2.2 live).1).2.2.2
    have hl : (s.incumbent.executable.worstLoss E.initial : ℝ) ≤ s.lower + ε := by linarith
    exact ⟨closed, (EReal.coe_le_coe_iff.mpr hl).trans
      (by rw [EReal.coe_add]; exact add_le_add lower le_rfl)⟩
  · right
    by_cases has : Nonempty (EndogenousSplit P)
    · right
      by_cases hclean : ∀ c : RelaxedController (quotientExec E P) B M,
          ((c.policy.worstLoss (P.cls E.initial) : ℝ) : EReal) = VRel (quotientExec E P) B M →
          (ExactCellReplay.replay P c.policy).Checks (ExactCellReplay.closure P) (P.cls E.initial) E.initial
      · left
        refine ⟨hclean, le_antisymm (quotient_value_le P) ?_⟩
        obtain ⟨d_obs, _⟩ := FiniteCellValue.observable_controller (plannerFeasible J).strip
        obtain ⟨c_opt, hopt⟩ := FiniteCellValue.exists_optimal_controller
          ((partition_simulation_from_concrete P).controller d_obs)
        have hchk := hclean c_opt hopt
        let a := ExactCellReplay.replay P c_opt.policy
        let lifted := a.controller (ExactCellReplay.closure P) c_opt hchk le_rfl
          (a.fits_zero_of_checked _ c_opt hchk)
        have hbound := (a.checked_sound _ _ _ _ c_opt.legal hchk).2.2.2
        exact ((VRel_le_loss lifted.strip).trans
          (EReal.coe_le_coe_iff.mpr (Rat.cast_le.mpr hbound))).trans hopt.le
      · right
        push Not at hclean
        obtain ⟨c_opt, hopt, hfailed⟩ := hclean
        obtain ⟨w, hcause⟩ := failed_replay_has_replay_cause P c_opt.policy E.initial E.horizon c_opt.legal hfailed
        exact ⟨w, ⟨c_opt, hopt, hfailed, hcause⟩, fun w' failure fit =>
          maximal ⟨w', _, ⟨.retain failure (lt_of_not_ge closed) fit⟩⟩⟩
    · exact Or.inl ⟨(stable_iff_no_endogenous_split P).2 has,
        (congruence_stabilization_exact_VRel P has).2⟩

/-- A suffix records only paid transitions extending a specific concrete prefix run. -/
inductive FissionChunkRun.Extends :
    {r n : ℕ} → {P : PartitionQuotient E.X n} → {s : ChunkState E} →
    FissionChunkRun J price ε r P s →
    {r' n' : ℕ} → {Q : PartitionQuotient E.X n'} → {t : ChunkState E} →
    FissionChunkRun J price ε r' Q t → Prop
  | refl {r n : ℕ} {P : PartitionQuotient E.X n} {s : ChunkState E}
      (run : FissionChunkRun J price ε r P s) : Extends run run
  | cons {r n n' r' : ℕ} {P : PartitionQuotient E.X n} {Q : PartitionQuotient E.X n'}
      {s u t : ChunkState E} {run : FissionChunkRun J price ε r P s} (w : EndogenousSplit P)
      (step : FissionChunkStep price floor B abort M Mctrl ε s w u)
      {last : FissionChunkRun J price ε r' Q t}
      (tail : Extends (.advance run w step) last) : Extends run last

theorem FissionChunkRun.Extends.prefix_history
    {r n r' n' : ℕ} {P : PartitionQuotient E.X n} {Q : PartitionQuotient E.X n'}
    {s t : ChunkState E} {run : FissionChunkRun J price ε r P s}
    {last : FissionChunkRun J price ε r' Q t} (h : run.Extends last) :
    run.historyStates <+: last.historyStates := by
  induction h with
  | refl _ => exact List.prefix_refl _
  | cons _ _ _ ih => exact (List.prefix_append _ _).trans ih

/-- Bounded extension from any live prefix. Each admitted continuation consumes
one unit of latent index slack and preserves the exact prefix history as data. -/
theorem fission_run_reaches_maximal (C : BehaviorCongruence E k) {n r : ℕ}
    {P : PartitionQuotient E.X n} {s : ChunkState E} (run : FissionChunkRun J price ε r P s) :
    ∃ (r' n' : ℕ) (Q : PartitionQuotient E.X n') (t : ChunkState E)
      (last : FissionChunkRun J price ε r' Q t),
      run.Extends last ∧ run.historyStates <+: last.historyStates ∧ r ≤ r' ∧ r' ≤ k - 1 ∧
      s.lower ≤ t.lower ∧ t.upper ≤ s.upper ∧ FissionMaximal price floor B abort M Mctrl ε Q t := by
  classical
  by_cases stop : FissionMaximal price floor B abort M Mctrl ε P s
  · exact ⟨r, n, P, s, run, .refl run, List.prefix_refl _, le_rfl,
      (endogenous_fission_linear_size_and_step_bound run.checkpoint.2.1 C).2.2.2, le_rfl, le_rfl, stop⟩
  · obtain ⟨w, u, ⟨step⟩⟩ := not_not.mp
      (show ¬ ¬ ∃ (w : EndogenousSplit P) (t : ChunkState E),
        Nonempty (FissionChunkStep price floor B abort M Mctrl ε s w t) from stop)
    let next := FissionChunkRun.advance run w step
    have bound := (endogenous_fission_linear_size_and_step_bound next.checkpoint.2.1 C).2.2.1
    have mono := chunk_bounds_monotone (step.transition run.checkpoint.2.2.2.1 (plannerFeasible J)).1
    obtain ⟨r', n', Q, t, path, suffix, _, hr, hk, hl, hu, done⟩ := fission_run_reaches_maximal C next
    have hext : run.Extends path := .cons w step suffix
    exact ⟨r', n', Q, t, path, hext, hext.prefix_history, by omega, hk, mono.1.trans hl, hu.trans mono.2, done⟩
termination_by k - n
decreasing_by omega

/-! ## Three observable classes with arbitrarily many irrelevant metadata bits -/

namespace FissionWitness

abbrev Point (bits : ℕ) := Fin 3 × (Fin bits → Bool)

def point (bits : ℕ) (j : Fin 3) : Point bits := (j, fun _ => false)

abbrev model (bits : ℕ) : CausalExecModel 1 where
  X := Point bits
  A := Bool
  Y := Unit
  finiteX := inferInstance
  finiteA := inferInstance
  finiteY := inferInstance
  eqX := inferInstance
  eqA := inferInstance
  eqY := inferInstance
  initial := point bits 2
  support _ _ := {()}
  support_nonempty _ _ := Finset.singleton_nonempty _
  successor _ _ _ := point bits 0
  cost _ _ _ _ := 1
  cost_nonneg _ _ _ _ := by norm_num
  peak x a _ := if a || decide (x.1 ≠ 2) then 1 else 6
  terminal x := decide (x.1 = 0)
  loss _ := 2
  loss_nonneg _ := by norm_num
  horizon := 1

def congruence (bits : ℕ) : BehaviorCongruence (model bits) 3 where
  cls := Prod.fst
  rep := point bits
  section_eq _ := rfl
  agrees h := ⟨congrArg (fun j : Fin 3 => decide (j = 0)) h, fun _ => rfl,
    fun _ _ => rfl, fun _ _ _ => rfl,
    fun a _ _ => congrArg (fun j : Fin 3 => if a || decide (j ≠ 2) then 1 else 6) h,
    fun _ _ _ => rfl⟩

abbrev coarse (bits : ℕ) := PartitionQuotient.one (model bits).initial

def first (bits : ℕ) : EndogenousSplit (E := model bits) (coarse bits) where
  block := 0
  feature := .terminal
  conflict := ⟨point bits 0, point bits 2, rfl, rfl, rfl, rfl⟩

def second (bits : ℕ) : EndogenousSplit (first bits).next where
  block := 0
  feature := .peak false () 1
  conflict := ⟨point bits 1, point bits 2, rfl, rfl, rfl, rfl⟩

theorem three_classes_necessary (bits : ℕ) (C : BehaviorCongruence (model bits) k) : 3 ≤ k :=
  (endogenous_fission_linear_size_and_step_bound
    (.step (.step .start (first bits)) (second bits)) C).2.2.1

theorem final_stable (bits : ℕ) : BehaviorStable (second bits).next := by
  apply (stable_iff_no_endogenous_split _).2
  rintro ⟨s⟩
  have trace := FissionTrace.step (.step (.step .start (first bits)) (second bits)) s
  have cards := (endogenous_fission_linear_size_and_step_bound trace (congruence bits)).2.2.1
  omega

def budget : Resource 1 := fun _ => 10
def abortCost : Resource 1 := fun _ => 3

/-- The safe action reaches the unique terminal class in one step. -/
def exitDAG (bits : ℕ) (tight : Bool) : PolicyDAG (model bits) where
  size := 2
  root := 1
  memoryBound := 1
  node v := if v = 0 then ⟨point bits 0, 0, 0, 2, none, fun _ => 0⟩
    else ⟨point bits 2, 1, fun _ => 1, if tight then 2 else 5, some true, fun _ => 0⟩

theorem exit_verified (bits : ℕ) (tight : Bool) : verifyPolicyDAG (exitDAG bits tight) = true := by
  apply ((exitDAG bits tight).verify_iff).2
  refine ⟨rfl, fun v => ?_⟩
  fin_cases v <;> cases tight <;> simp [PolicyDAG.NodeValid, exitDAG, model, point]
  decide

def controller (bits : ℕ) : FullResourceController (model bits) (zeroFloor 1) budget 5 :=
  certifiedAlgorithm (exitDAG bits true) (exit_verified _ _) (fun _ => 1) 1 3
    (by decide) (by intro i; change (1 : ℚ) + 1 ≤ 10; norm_num) (by change 1 + 1 ≤ 5; decide)
    (by change 2 + 1 ≤ 3; decide) (by decide)

theorem concrete_value (bits : ℕ) : VRel (model bits) budget 5 = (2 : ℝ) := by
  have loss (t : CausalPolicy (model bits)) : t.worstLoss (point bits 2) = 2 := by
    obtain ⟨z, hz⟩ := FiniteCellValue.leaf_loss t (point bits 2)
    exact hz
  refine le_antisymm ?_ (le_iInf fun c => ?_)
  · have hi := VRel_le_loss (controller bits).strip
    change _ ≤ (((controller bits).strip.policy.worstLoss (point bits 2) : ℝ) : EReal) at hi
    rw [loss] at hi
    simpa using hi
  · change ((2 : ℝ) : EReal) ≤ (((c.policy.worstLoss (point bits 2)) : ℝ) : EReal)
    rw [loss]
    norm_num

theorem total_value (bits : ℕ) : VTot (model bits) (zeroFloor 1) budget 5 = (2 : ℝ) := by
  have hi := VTot_le_loss (controller bits)
  obtain ⟨z, eqn⟩ := FiniteCellValue.leaf_loss (controller bits).policy (model bits).initial
  change _ = 2 at eqn
  rw [eqn] at hi
  exact le_antisymm (by simpa using hi) ((concrete_value bits).ge.trans optimistic_control_free_le_total)

abbrev coarseModel (bits : ℕ) := quotientExec (model bits) (coarse bits)

theorem coarse_terminal (bits : ℕ) : (coarseModel bits).terminal (coarseModel bits).initial = true :=
  decide_eq_true ⟨point bits 0, rfl, rfl⟩

theorem coarse_loss (bits : ℕ) : (coarseModel bits).loss (coarseModel bits).initial = 0 :=
  le_antisymm ((coarse bits).min_le (haltPrice (model bits)) (x := point bits 2) rfl)
    ((coarseModel bits).loss_nonneg _)

def coarseHalt (bits : ℕ) : RelaxedController (coarseModel bits) budget 5 :=
  ⟨.halt, coarse_terminal bits, fun _ => by change (0 : ℚ) ≤ 10; norm_num, Nat.zero_le _⟩

theorem coarse_value (bits : ℕ) : VRel (coarseModel bits) budget 5 = 0 := by
  have hi := VRel_le_loss (coarseHalt bits)
  change _ ≤ (((coarseModel bits).loss (coarseModel bits).initial : ℝ) : EReal) at hi
  rw [coarse_loss] at hi
  exact le_antisymm (by simpa using hi) zero_lower_bound

abbrev middleModel (bits : ℕ) := quotientExec (model bits) (first bits).next

theorem first_class_terminal {bits : ℕ} {x z : Point bits}
    (h : (first bits).next.cls x = (first bits).next.cls z) :
    (model bits).terminal x = (model bits).terminal z := by
  change (if _ ∧ (model bits).terminal x = true then Fin.last 1 else (0 : Fin 1).castSucc) =
    (if _ ∧ (model bits).terminal z = true then Fin.last 1 else (0 : Fin 1).castSucc) at h
  cases hx : (model bits).terminal x <;> cases hz : (model bits).terminal z <;>
    simp_all [first, coarse, PartitionQuotient.one]

theorem middle_active (bits : ℕ) : (middleModel bits).terminal (middleModel bits).initial = false := by
  apply decide_eq_false
  rintro ⟨x, hx, ht⟩
  have eqn := first_class_terminal (bits := bits) (z := point bits 2) hx
  change _ = false at eqn
  exact Bool.noConfusion (ht.symm.trans eqn)

theorem coarse_halt_conflict (bits : ℕ) : ReplayFailureWitness (first bits) budget 5 := by
  refine ⟨coarseHalt bits, ?_, ?_, .halt rfl (Or.inl ⟨rfl, rfl, middle_active bits⟩)⟩
  · change (((coarseModel bits).loss (coarseModel bits).initial : ℝ) : EReal) = _
    rw [coarse_loss, coarse_value]
    norm_num
  · intro h
    have bad : false = true := h.2.2.1
    contradiction

theorem middle_terminal_loss (bits : ℕ) (b : Fin 2) (ht : (middleModel bits).terminal b = true) :
    (middleModel bits).loss b = 2 := by
  obtain ⟨x, hx, on⟩ := of_decide_eq_true ht
  subst b
  change (first bits).next.minimum _ (haltPrice (model bits)) = 2
  rw [ExactCellReplay.minimum_eq _ _ x]
  · exact ite_eq_left on
  · intro z hz
    have on' := (first_class_terminal hz).trans on
    exact (ite_eq_left on').trans (ite_eq_left on).symm

theorem legal_leaf_lower (F : CausalExecModel p) (u : ℚ)
    (leaf : ∀ x, F.terminal x = true → u ≤ F.loss x) (t : CausalPolicy F)
    (x : F.X) (h : ℕ) (legal : t.Legal x h) : u ≤ t.worstLoss x := by
  induction t generalizing x h with
  | halt => exact leaf x legal
  | act a next ih =>
    cases h with
    | zero => exact False.elim legal
    | succ h =>
      obtain ⟨y, hy⟩ := F.support_nonempty x a
      exact (ih y _ h (legal.2 y hy)).trans (CausalPolicy.branch_loss x a next y hy)

theorem first_value (bits : ℕ) : VRel (middleModel bits) budget 5 = (2 : ℝ) := by
  refine le_antisymm ((quotient_value_le _).trans (concrete_value bits).le) (le_iInf fun c => ?_)
  have h := legal_leaf_lower (middleModel bits) 2 (fun b ht => (middle_terminal_loss bits b ht).ge)
    c.policy _ _ c.legal
  exact_mod_cast h

abbrev riskyMove (bits : ℕ) : (middleModel bits).A :=
  ofState (E := model bits) (first bits).next (point bits 2) false

theorem middle_peak (bits : ℕ) : (middleModel bits).peak (middleModel bits).initial (riskyMove bits) () = 1 := by
  let P := (first bits).next
  change P.minimum _ (fun x => (observableExec (model bits)).peak x false ()) = 1
  apply le_antisymm (P.min_le _ (x := point bits 1) rfl)
  apply P.le_min
  intro x hx
  have active : (model bits).terminal x = false := first_class_terminal (z := point bits 2) hx
  have hy : () ∈ (model bits).support x false := Finset.mem_singleton_self _
  change 1 ≤ (if (model bits).terminal x = false ∧ () ∈ (model bits).support x false
    then (model bits).peak x false () else 0)
  rw [ite_eq_left ⟨active, hy⟩]
  change 1 ≤ if false || decide (x.1 ≠ 2) then 1 else 6
  split <;> decide

theorem middle_successor (bits : ℕ) (y : Unit) :
    (middleModel bits).successor (middleModel bits).initial (riskyMove bits) y =
      (first bits).next.cls (point bits 0) := by
  cases y
  exact (congrFun (congrArg Prod.snd (response_ofState (E := model bits) (first bits).next
    (point bits 2) false)) ()).trans rfl

def middleAttempt (bits : ℕ) : RelaxedController (middleModel bits) budget 5 where
  policy := .act (riskyMove bits) (fun _ => .halt)
  legal := ⟨middle_active bits, fun y _ => by
    change (middleModel bits).terminal _ = true
    rw [middle_successor]
    exact decide_eq_true ⟨point bits 0, rfl, rfl⟩⟩
  budget i := by
    apply (finiteMax_le _ _ _).2
    refine ⟨by norm_num [budget], fun y _ => ?_⟩
    have le := (first bits).next.min_le (fun z => (observableExec (model bits)).cost z false y i)
      (x := point bits 2) rfl
    cases y
    change _ ≤ (1 : ℚ) at le
    change _ + 0 ≤ (10 : ℚ)
    linarith
  memory := by
    apply (finiteMax_le _ _ _).2
    refine ⟨by decide, fun y _ => ?_⟩
    cases y
    exact max_le ((middle_peak bits).le.trans (by decide)) (by decide : 0 ≤ 5)

/-- The lower bound is already exact here. This optimal quotient policy still
fails on its supported edge, and its actual peak threshold identifies the cut. -/
theorem middle_peak_conflict (bits : ℕ) : ReplayFailureWitness (second bits) budget 5 := by
  let F := middleModel bits
  let c := middleAttempt bits
  have leaf (y : Unit) : F.loss (F.successor F.initial (riskyMove bits) y) = 2 := by
    rw [middle_successor]
    apply middle_terminal_loss
    exact decide_eq_true ⟨point bits 0, rfl, rfl⟩
  refine ⟨c, ?_, ?_, ?_⟩
  · have eqn : c.policy.worstLoss F.initial = 2 := by
      change finiteMax _ (fun y => F.loss (F.successor F.initial (riskyMove bits) y)) = 2
      simp only [leaf]
      exact finiteMax_const _ (F.support_nonempty _ _) _ (by norm_num)
    rw [eqn, first_value]
    norm_num
  · intro checked
    have bad := (checked.2 () (Finset.mem_singleton_self _)).1.2.1
    change 6 ≤ (middleModel bits).peak _ (riskyMove bits) () at bad
    rw [middle_peak] at bad
    omega
  · apply ReplayCause.edge (y := ()) rfl ⟨rfl, Finset.mem_singleton_self _⟩
    right; left
    refine ⟨?_, Or.inr ⟨1, ?_, by change 1 < 6; decide, rfl, ?_⟩⟩
    · change (middleModel bits).peak (middleModel bits).initial (riskyMove bits) () < 6
      rw [middle_peak]; decide
    · change (middleModel bits).peak (middleModel bits).initial (riskyMove bits) () ≤ 1
      rw [middle_peak]
    · let Q := (second bits).next
      exact (ExactCellReplay.peak_eq Q (point bits 2) (ExactCellReplay.stable_agrees Q (final_stable bits) _)
        (ofState Q (point bits 2) false) () ⟨rfl, Finset.mem_singleton_self _⟩).ge

theorem final_value (bits : ℕ) : VRel (quotientExec (model bits) (second bits).next) budget 5 = (2 : ℝ) :=
  (congruence_stabilization_exact_VRel _ ((stable_iff_no_endogenous_split _).1 (final_stable bits))).2.trans
    (concrete_value bits)

def planner (bits : ℕ) : ChunkedPlanner (model bits) (zeroFloor 1) budget abortCost 5 1 :=
  .mkFromInit (by intro i; norm_num [abortCost]) (fun _ => 1) (exitDAG bits false) 0 3
    (by decide) (by intro i; change (1 : ℚ) + max 1 3 ≤ 10; norm_num)
    (exit_verified _ _) (by change 1 + 1 ≤ 5; decide) (by change 2 + 1 ≤ 3; decide) (by decide)
    (by rw [total_value]; norm_num)

/-- A constant caller-supplied bill for these two J7 admissions. Concrete scan
and quotient solver operation counts are outside this parametric witness. -/
def priceFor (bits : ℕ) : FissionPricing (model bits) where
  quote _ _ _ := ⟨fun _ => 1, fun _ => 1, fun _ => 2, by intro i; norm_num,
    by intro i; norm_num, by intro i; norm_num, 1⟩

abbrev initial (bits : ℕ) := (planner bits).initial
def middle (bits : ℕ) : ChunkState (model bits) := ⟨fun _ => 3, exitDAG bits false, 2, true⟩
def finalState (bits : ℕ) : ChunkState (model bits) := ⟨fun _ => 5, exitDAG bits true, 2, true⟩

noncomputable def two_paid_splits (bits : ℕ) :
    FissionChunkRun (planner bits) (priceFor bits) 0 2 (second bits).next (finalState bits) :=
  let start : FissionChunkRun (planner bits) (priceFor bits) 0 0 (coarse bits) (initial bits) :=
    .start (by rw [coarse_value]; norm_num [initial, planner, ChunkedPlanner.initial])
  have f₁ : ((priceFor bits).quote _ (initial bits) (first bits)).Fits budget abortCost 5 1 (initial bits) :=
    ⟨fun _ => by change (1 : ℚ) + 2 + max 1 3 ≤ 10; norm_num, by change 2 + 1 + 1 ≤ 5; decide⟩
  let s₁Raw := FissionChunkStep.retain (price := priceFor bits) (floor := zeroFloor 1) (ε := 0)
    (s := initial bits) (w := first bits) (coarse_halt_conflict bits)
    (by change (0 : ℝ) < ((5 : ℚ) : ℝ) - 0; norm_num) f₁
  have hmidEq :
      (⟨(((priceFor bits).quote _ (initial bits) (first bits)).admit f₁).nextPaid,
        (initial bits).incumbent, max (initial bits).lower (fissionLower (first bits) budget 5), true⟩ :
        ChunkState (model bits)) = middle bits := by
    have q₁ : fissionLower (first bits) budget 5 = 2 := by
      change (VRel (middleModel bits) budget 5).toReal = 2
      rw [first_value]; norm_num
    rw [q₁]
    simp only [middle, initial, ChunkedPlanner.initial, planner, ChunkQuote.admit, priceFor,
      ChunkState.mk.injEq, and_true, true_and]
    refine ⟨?_, by norm_num⟩
    funext i
    change (1 : ℚ) + (1 + 1) = 3
    norm_num
  let mid : FissionChunkRun (planner bits) (priceFor bits) 0 1 (first bits).next (middle bits) :=
    FissionChunkRun.advance start (first bits) (hmidEq ▸ s₁Raw)
  have f₂ : ((priceFor bits).quote _ (middle bits) (second bits)).Fits budget abortCost 5 1 (middle bits) :=
    ⟨fun _ => by change (3 : ℚ) + 2 + max 1 3 ≤ 10; norm_num, by change 2 + 1 + 1 ≤ 5; decide⟩
  let s₂Raw := FissionChunkStep.replace (price := priceFor bits) (floor := zeroFloor 1) (ε := 0)
    (s := middle bits) (w := second bits) (middle_peak_conflict bits)
    (by change (0 : ℝ) < ((5 : ℚ) : ℝ) - 2; norm_num) f₂
    (exitDAG bits true) (exit_verified _ _)
    (by intro i; change (3 : ℚ) + (1 + 1) + max 1 3 ≤ 10; norm_num)
    (by change 1 + 1 ≤ 5; decide) 0 5 (by change 2 + 2 + 1 + 0 ≤ 5; decide)
    (by decide) (by decide) (by change ((2 : ℚ) : ℝ) ≤ (5 : ℚ); norm_num)
  have hfinEq :
      (⟨(((priceFor bits).quote _ (middle bits) (second bits)).admit f₂).nextPaid,
        exitDAG bits true, max (middle bits).lower (fissionLower (second bits) budget 5), true⟩ :
        ChunkState (model bits)) = finalState bits := by
    have q₂ : fissionLower (second bits) budget 5 = 2 := by
      unfold fissionLower; rw [final_value]; norm_num
    rw [q₂]
    simp only [finalState, middle, ChunkQuote.admit, priceFor,
      ChunkState.mk.injEq, and_true, true_and]
    refine ⟨?_, by norm_num⟩
    funext i
    change (3 : ℚ) + (1 + 1) = 5
    norm_num
  FissionChunkRun.advance mid (second bits) (hfinEq ▸ s₂Raw)

/-- Concrete three-loss terminal cell `{0, 1, 2}` starting at loss `2`: splitting at
the observed middle threshold `.loss 1` repairs the failed optimal halt replay,
whereas cutting at the old minimum `.loss 0` leaves `{1, 2}` merged and fails repair. -/
abbrev threeLossModel : CausalExecModel 1 where
  X := Fin 3
  A := Unit
  Y := Unit
  finiteX := inferInstance
  finiteA := inferInstance
  finiteY := inferInstance
  eqX := inferInstance
  eqA := inferInstance
  eqY := inferInstance
  initial := 2
  support _ _ := {()}
  support_nonempty _ _ := Finset.singleton_nonempty _
  successor x _ _ := x
  cost _ _ _ _ := 0
  cost_nonneg _ _ _ _ := le_rfl
  peak _ _ _ := 0
  terminal _ := true
  loss x := (x.val : ℚ)
  loss_nonneg _ := Nat.cast_nonneg _
  horizon := 0

def threeLossCoarse : PartitionQuotient threeLossModel.X 1 := PartitionQuotient.one 2

def threeLossMidSplit : EndogenousSplit (E := threeLossModel) threeLossCoarse where
  block := 0
  feature := .loss 1
  conflict := ⟨0, 2, rfl, rfl, by decide, by decide⟩

def threeLossMinSplit : EndogenousSplit (E := threeLossModel) threeLossCoarse where
  block := 0
  feature := .loss 0
  conflict := ⟨0, 2, rfl, rfl, by decide, by decide⟩

theorem three_loss_cell_middle_threshold_repaired :
    ReplayFailureWitness threeLossMidSplit budget 5 ∧
    ¬ ReplayCause threeLossMinSplit .halt (2 : Fin 3) := by
  have hq0 : (quotientExec threeLossModel threeLossCoarse).loss 0 = 0 := by
    apply le_antisymm
    · exact threeLossCoarse.min_le (haltPrice threeLossModel) (x := (0 : Fin 3)) rfl
    · exact (quotientExec threeLossModel threeLossCoarse).loss_nonneg 0
  have hval : VRel (quotientExec threeLossModel threeLossCoarse) budget 5 = 0 := by
    let c : RelaxedController (quotientExec threeLossModel threeLossCoarse) budget 5 :=
      ⟨.halt, decide_eq_true ⟨2, rfl, rfl⟩, fun _ => by change (0 : ℚ) ≤ 10; norm_num, Nat.zero_le _⟩
    have hi := VRel_le_loss c
    change _ ≤ (((quotientExec threeLossModel threeLossCoarse).loss 0 : ℝ) : EReal) at hi
    rw [hq0] at hi
    exact le_antisymm (by simpa using hi) zero_lower_bound
  refine ⟨?_, ?_⟩
  · let c : RelaxedController (quotientExec threeLossModel threeLossCoarse) budget 5 :=
      ⟨.halt, decide_eq_true ⟨2, rfl, rfl⟩, fun _ => by change (0 : ℚ) ≤ 10; norm_num, Nat.zero_le _⟩
    refine ⟨c, ?_, ?_, .halt rfl (Or.inr ⟨rfl, ?_, Or.inr ⟨1, ?_, by decide, rfl, ?_⟩⟩)⟩
    · change (((quotientExec threeLossModel threeLossCoarse).loss 0 : ℝ) : EReal) = _
      rw [hq0, hval]; norm_num
    · intro hchk
      have hle : (2 : ℚ) ≤ (quotientExec threeLossModel threeLossCoarse).loss 0 := hchk.2.2.2
      rw [hq0] at hle
      norm_num at hle
    · change (quotientExec threeLossModel threeLossCoarse).loss 0 < 2
      rw [hq0]; decide
    · change (quotientExec threeLossModel threeLossCoarse).loss 0 ≤ 1
      rw [hq0]; decide
    · change (2 : ℚ) ≤ threeLossMidSplit.next.minimum (threeLossMidSplit.next.cls 2) (haltPrice threeLossModel)
      apply threeLossMidSplit.next.le_min
      intro z hz
      fin_cases z
      · exfalso; exact absurd hz (by decide)
      · exfalso; exact absurd hz (by decide)
      · decide
  · intro hc
    cases hc with
    | halt _ hm =>
      rcases hm with ⟨hnt, _, _⟩ | ⟨_, _, ⟨hfeat, _⟩ | ⟨τ, _, hτlt, hfeat, hrep⟩⟩
      · exact Bool.noConfusion hnt
      · cases hfeat
      · have hτ0 : τ = 0 := BehavioralFeature.loss.inj hfeat.symm
        subst hτ0
        have hle1 : (quotientExec threeLossModel threeLossMinSplit.next).loss
            (threeLossMinSplit.next.cls 2) ≤ 1 :=
          threeLossMinSplit.next.min_le (haltPrice threeLossModel) (x := (1 : Fin 3)) (by decide)
        have h21 : (2 : ℚ) ≤ 1 := hrep.trans hle1
        norm_num at h21

end FissionWitness

open FissionWitness in
theorem op1b_exponential_irrelevant_avoidance_witness (bits : ℕ) :
    Fintype.card (model bits).X = 3 * 2 ^ bits ∧
    Nonempty (BehaviorCongruence (model bits) 3) ∧
    (∀ k, BehaviorCongruence (model bits) k → 3 ≤ k) ∧
    VRel (quotientExec (model bits) (coarse bits)) budget 5 = 0 ∧
    (initial bits).upper = 5 ∧ VRel (quotientExec (model bits) (first bits).next) budget 5 = (2 : ℝ) ∧
    BehaviorStable (second bits).next ∧
    VRel (quotientExec (model bits) (second bits).next) budget 5 = (2 : ℝ) ∧
    VRel (model bits) budget 5 = (2 : ℝ) ∧ VTot (model bits) (zeroFloor 1) budget 5 = (2 : ℝ) ∧
    (finalState bits).lower = 2 ∧ (finalState bits).upper = 2 ∧
    (∃ run : FissionChunkRun (planner bits) (priceFor bits) 0 2 (second bits).next (finalState bits),
      run.historyStates = [initial bits, middle bits, finalState bits]) ∧
    ChunkRun (planner bits) 2 (finalState bits) ∧
    ChunkInvariant (model bits) (zeroFloor 1) budget abortCost 5 1 (finalState bits) := by
  let run := two_paid_splits bits
  exact ⟨by simp [model, Point, Fintype.card_prod], ⟨congruence bits⟩,
    fun _ => three_classes_necessary bits, coarse_value bits, by change ((5 : ℚ) : ℝ) = 5; norm_num, first_value bits,
    final_stable bits, final_value bits, concrete_value bits, total_value bits, rfl,
    by change ((2 : ℚ) : ℝ) = 2; norm_num, ⟨run, rfl⟩, run.checkpoint.1, run.checkpoint.2.2.1⟩

end AlayaFormal.JointExecution
