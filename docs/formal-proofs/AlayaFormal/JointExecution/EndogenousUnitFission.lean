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

variable {p : ℕ} {E : CausalExecModel p} {n m k : ℕ}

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
  (E.support x a, fun y => P.cls (E.successor x a y))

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
  Prod.ext rfl (funext fun y => d.commutes (E.successor x a y))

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
    exact E.support_nonempty x _
  successor b t y := (response P b t).2 y
  cost b t y i := P.minimum b (fun x => E.cost x t.val.1 y i)
  cost_nonneg _ _ _ _ := P.le_min (fun x _ => E.cost_nonneg x _ _ _)
  peak b t y := P.minimum b (fun x => E.peak x t.val.1 y)
  terminal b := decide (∃ x : E.X, P.cls x = b ∧ E.terminal x = true)
  loss b := P.minimum b E.loss
  loss_nonneg _ := P.le_min (fun x _ => E.loss_nonneg x)
  horizon := E.horizon

def partition_simulation_from_concrete (P : PartitionQuotient E.X n) :
    SimulationRelaxMorphism E (quotientExec E P) where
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
  terminal x hx := ⟨decide_eq_true ⟨x, rfl, hx⟩, P.min_le _ rfl⟩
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
  cost b t y _ i := d.minimum_le b (fun x => E.cost x t.val.1 y i)
  peak b t y _ := d.minimum_le b (fun x => E.peak x t.val.1 y)
  terminal b h := by
    change decide (∃ x : E.X, Q.cls x = b ∧ E.terminal x = true) = true at h
    obtain ⟨x, hx, ht⟩ := of_decide_eq_true h
    exact ⟨decide_eq_true ⟨x, by rw [← d.commutes, hx], ht⟩, d.minimum_le _ _⟩
  horizon := le_rfl

theorem refinement_value_chain {Q : PartitionQuotient E.X m} {P : PartitionQuotient E.X n}
    (d : Q.Projection P) {B : Resource p} {M : ℕ} (c : FullResourceController E B M) :
    VRel (quotientExec E P) B M ≤ VRel (quotientExec E Q) B M ∧
    VRel (quotientExec E Q) B M ≤ VRel E B M ∧ VRel E B M ≤ VTot E B M := by
  let f := partition_simulation_from_concrete Q
  exact ⟨(refinement_simulation_between_partitions d).value_le (f.controller c.strip),
    f.value_le c.strip, optimistic_control_free_le_total c⟩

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

def BehavioralFeature.test (P : PartitionQuotient E.X n) : BehavioralFeature E n → E.X → Bool
  | .terminal, x => E.terminal x
  | .loss t, x => decide (E.loss x ≤ t)
  | .support a y, x => decide (y ∈ E.support x a)
  | .cost a y i t, x => decide (E.cost x a y i ≤ t)
  | .peak a y t, x => decide (E.peak x a y ≤ t)
  | .successor a y b, x => decide (P.cls (E.successor x a y) = b)

/-- Equality of latent labels presents a finite-index equivalence relation. Its
presentation occurs in the proof of the bound only, never in the fission input. -/
structure BehaviorCongruence (E : CausalExecModel p) (k : ℕ) extends PartitionQuotient E.X k where
  terminal_eq : ∀ {x z}, cls x = cls z → E.terminal x = E.terminal z
  loss_eq : ∀ {x z}, cls x = cls z → E.loss x = E.loss z
  support_eq : ∀ {x z}, cls x = cls z → ∀ a, E.support x a = E.support z a
  cost_eq : ∀ {x z}, cls x = cls z → ∀ a y i, E.cost x a y i = E.cost z a y i
  peak_eq : ∀ {x z}, cls x = cls z → ∀ a y, E.peak x a y = E.peak z a y
  successor_eq : ∀ {x z}, cls x = cls z → ∀ a y, cls (E.successor x a y) = cls (E.successor z a y)

def Coarsens {X : Type} (P : PartitionQuotient X n) (Q : PartitionQuotient X m) : Prop :=
  ∀ ⦃x z⦄, Q.cls x = Q.cls z → P.cls x = P.cls z

theorem behavioral_test_invariant (P : PartitionQuotient E.X n) (C : BehaviorCongruence E k)
    (hc : Coarsens P C.toPartitionQuotient) (f : BehavioralFeature E n)
    {x z : E.X} (h : C.cls x = C.cls z) : f.test P x = f.test P z := by
  cases f with
  | terminal => exact C.terminal_eq h
  | loss t => simp only [BehavioralFeature.test, C.loss_eq h]
  | support a y => simp only [BehavioralFeature.test, C.support_eq h]
  | cost a y i t => simp only [BehavioralFeature.test, C.cost_eq h]
  | peak a y t => simp only [BehavioralFeature.test, C.peak_eq h]
  | successor a y b => simp only [BehavioralFeature.test, hc (C.successor_eq h a y)]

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
      Prod.ext (C.support_eq h a) (funext fun y => hc (C.successor_eq h a y))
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
    (path : FissionSegment E P Q) {B : Resource p} {M : ℕ} (c : FullResourceController E B M) :
    VRel (quotientExec E P) B M ≤ VRel (quotientExec E Q) B M := by
  induction path with
  | refl => exact le_rfl
  | step prior s ih => exact ih.trans (refinement_value_chain (localProjection s.conflict) c).1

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
  | .inr (.inl ()) => .loss (E.loss z)
  | .inr (.inr (.inl (a,y))) => .support a y
  | .inr (.inr (.inr (.inl (a,y,i)))) => .cost a y i (E.cost z a y i)
  | .inr (.inr (.inr (.inr (.inl (a,y))))) => .peak a y (E.peak z a y)
  | .inr (.inr (.inr (.inr (.inr (a,y))))) => .successor a y (P.cls (E.successor z a y))

def featureAt (P : PartitionQuotient E.X n) (x z : E.X) (j : Bool × Column E) :=
  observation P (if j.1 then x else z) j.2

def separators (P : PartitionQuotient E.X n) (x z : E.X) : Finset (Bool × Column E) :=
  Finset.univ.filter fun j => (featureAt P x z j).test P x ≠ (featureAt P x z j).test P z

theorem observed_thresholds {α : Type} [LinearOrder α] {x z : α}
    (hx : decide (x ≤ x) = decide (z ≤ x)) (hz : decide (x ≤ z) = decide (z ≤ z)) :
    x = z := le_antisymm (of_decide_eq_true (hz.trans (decide_eq_true le_rfl)))
      (of_decide_eq_true (hx.symm.trans (decide_eq_true le_rfl)))

theorem complete (P : PartitionQuotient E.X n) (x z : E.X)
    (empty : ¬ (separators P x z).Nonempty) (f : BehavioralFeature E n) :
    f.test P x = f.test P z := by
  have agree (j : Bool × Column E) : (featureAt P x z j).test P x = (featureAt P x z j).test P z := by
    by_contra ne
    exact empty ⟨j, Finset.mem_filter.mpr ⟨Finset.mem_univ _, ne⟩⟩
  cases f with
  | terminal => exact agree (true, .inl ())
  | support a y => exact agree (true, .inr (.inr (.inl (a,y))))
  | loss t =>
    have e : E.loss x = E.loss z := observed_thresholds
      (agree (true, .inr (.inl ()))) (agree (false, .inr (.inl ())))
    simp only [BehavioralFeature.test, e]
  | cost a y i t =>
    let j : Column E := .inr (.inr (.inr (.inl (a,y,i))))
    have e : E.cost x a y i = E.cost z a y i :=
      observed_thresholds (agree (true,j)) (agree (false,j))
    simp only [BehavioralFeature.test, e]
  | peak a y t =>
    let j : Column E := .inr (.inr (.inr (.inr (.inl (a,y)))))
    have e : E.peak x a y = E.peak z a y :=
      observed_thresholds (agree (true,j)) (agree (false,j))
    simp only [BehavioralFeature.test, e]
  | successor a y b =>
    let j : Column E := .inr (.inr (.inr (.inr (.inr (a,y)))))
    have e : P.cls (E.successor x a y) = P.cls (E.successor z a y) :=
      of_decide_eq_true ((agree (false,j)).trans (decide_eq_true rfl))
    simp only [BehavioralFeature.test, e]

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

theorem thresholds_equal {α : Type} [LinearOrder α] {x z : α}
    (h : ∀ t, decide (x ≤ t) = decide (z ≤ t)) : x = z := by
  apply le_antisymm
  · exact of_decide_eq_true ((h z).trans (decide_eq_true (le_refl z)))
  · exact of_decide_eq_true ((h x).symm.trans (decide_eq_true (le_refl x)))

def stableCongruence (P : PartitionQuotient E.X n) (hs : BehaviorStable P) :
    BehaviorCongruence E n where
  toPartitionQuotient := P
  terminal_eq h := hs _ .terminal _ _ h rfl
  loss_eq h := thresholds_equal fun t => hs _ (.loss t) _ _ h rfl
  peak_eq h a y := thresholds_equal fun t => hs _ (.peak a y t) _ _ h rfl
  cost_eq h a y i := thresholds_equal fun t => hs _ (.cost a y i t) _ _ h rfl
  support_eq h a := by
    ext y
    exact decide_eq_decide.mp (hs _ (.support a y) _ _ h rfl)
  successor_eq h a y := of_decide_eq_true ((hs _ (.successor a y _) _ _ h rfl).trans
    (decide_eq_true rfl))

namespace ExactCellReplay

variable (P : PartitionQuotient E.X n)

def AgreesAt (x : E.X) : Prop :=
  ∀ z, P.cls z = P.cls x → ∀ f : BehavioralFeature E n, f.test P z = f.test P x

theorem stable_agrees (hs : BehaviorStable P) (x : E.X) : AgreesAt P x :=
  fun z hz f => hs _ f z x hz rfl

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
    have e : E.terminal z = E.terminal x := hs z hz .terminal
    rw [e, ht] at h
    contradiction

theorem view_eq (x : E.X) (hs : AgreesAt P x) (t : Move P) :
    response P (P.cls x) t = observe P x t.val.1 := by
  obtain ⟨z, hz, he⟩ := realized P (P.cls x) t
  rw [← he]
  apply Prod.ext
  · exact Finset.ext fun y => decide_eq_decide.mp (hs z hz (.support _ y))
  · exact funext fun y => of_decide_eq_true ((hs z hz (.successor _ y _)).trans (decide_eq_true rfl))

theorem cost_eq (x : E.X) (hs : AgreesAt P x) (a : Move P) (y : E.Y) (i : Fin p) :
    (quotientExec E P).cost (P.cls x) a y i = E.cost x a.val.1 y i :=
  minimum_eq P _ x fun z h => thresholds_equal fun t => hs z h (.cost _ _ _ t)

theorem peak_eq (x : E.X) (hs : AgreesAt P x) (a : Move P) (y : E.Y) :
    (quotientExec E P).peak (P.cls x) a y = E.peak x a.val.1 y :=
  minimum_eq P _ x fun z h => thresholds_equal fun t => hs z h (.peak _ _ t)

theorem loss_eq (x : E.X) (hs : AgreesAt P x) : (quotientExec E P).loss (P.cls x) = E.loss x :=
  minimum_eq P _ x fun z h => thresholds_equal fun t => hs z h (.loss t)

def replay : (t : CausalPolicy (quotientExec E P)) → LiftAttempt (quotientExec E P) E t
  | .halt => .halt
  | .act t next => .act t.val.1 (fun y => y) (fun y => replay (next y))

def closure : LiftClosure (quotientExec E P) E :=
  ⟨fun b x => decide (P.cls x = b), fun _ _ => true⟩

def visited : CausalPolicy (quotientExec E P) → E.X → Finset E.X
  | .halt, x => {x}
  | .act a next, x => insert x ((E.support x a.val.1).biUnion
      (fun y => visited (next y) (E.successor x a.val.1 y)))

theorem checked_on_replay (t : CausalPolicy (quotientExec E P))
    (x : E.X) (h : ℕ) (legal : t.Legal (P.cls x) h)
    (uniform : ∀ z ∈ visited P t x, AgreesAt P z) :
    (replay P t).Checks (closure P) (P.cls x) x := by
  induction t generalizing x h with
  | halt =>
    have hs := uniform x (Finset.mem_singleton_self _)
    exact ⟨by simp [closure], rfl, (terminal_eq P x hs).symm.trans legal, (loss_eq P x hs).symm.le⟩
  | act a next ih =>
    cases h with
    | zero => exact False.elim legal
    | succ h =>
      have hs := uniform x (Finset.mem_insert_self _ _)
      refine ⟨⟨by simp [closure], rfl, trivial⟩, ?_⟩
      intro y hy
      have hv := view_eq P x hs a
      have hy' : y ∈ (quotientExec E P).support (P.cls x) a := by
        change y ∈ (response P (P.cls x) a).1
        rwa [hv]
      have hn : (quotientExec E P).successor (P.cls x) a y = P.cls (E.successor x a.val.1 y) :=
        congrFun (congrArg Prod.snd hv) y
      refine ⟨⟨hy', (peak_eq P x hs a y).symm.le, fun i => (cost_eq P x hs a y i).symm.le⟩, ?_⟩
      change (replay P (next y)).Checks _ ((quotientExec E P).successor _ _ _) _
      rw [hn]
      exact ih y _ h (hn ▸ legal y hy') fun z hz => uniform z
        (Finset.mem_insert_of_mem (Finset.mem_biUnion.mpr ⟨y, hy, hz⟩))

theorem checked (hs : BehaviorStable P) (t : CausalPolicy (quotientExec E P))
    (x : E.X) (h : ℕ) (legal : t.Legal (P.cls x) h) :
    (replay P t).Checks (closure P) (P.cls x) x :=
  checked_on_replay P t x h legal fun z _ => stable_agrees P hs z

def maxPeak (E : CausalExecModel p) : ℕ :=
  finiteMax (Finset.univ : Finset (E.X × E.A × E.Y)) (fun z => E.peak z.1 z.2.1 z.2.2)

def macroCompression (hs : BehaviorStable P) : MacroCompressionMorphism (quotientExec E P) E where
  represents b x := P.cls x = b
  initial := rfl
  span := 1
  peakBound := maxPeak E
  fragment _ _ t := .act t.val.1 (fun y => .exit y)
  fragment_verified b x t hb := by
    subst b
    intro y hy
    have hv := view_eq P x (stable_agrees P hs x) t
    refine ⟨le_finiteMax _ (fun z : E.X × E.A × E.Y => E.peak z.1 z.2.1 z.2.2)
      (Finset.mem_univ (x, t.val.1, y)), ?_⟩
    refine ⟨?_, (congrFun (congrArg Prod.snd hv) y).symm, le_rfl, ?_⟩
    · change y ∈ (response P (P.cls x) t).1
      rwa [hv]
    · intro i; simpa using (cost_eq P x (stable_agrees P hs x) t y i).symm.le
  terminal b x hb ht := by
    subst b
    exact ⟨(terminal_eq P x (stable_agrees P hs x)).symm.trans ht, (loss_eq P x (stable_agrees P hs x)).symm.le⟩
  horizon := by simp

end ExactCellReplay

theorem congruence_stabilization_exact_VRel (P : PartitionQuotient E.X n)
    (stable : ¬ Nonempty (EndogenousSplit P)) {B : Resource p} {M : ℕ}
    (c : RelaxedController E B M) :
    (∃ f : MacroCompressionMorphism (quotientExec E P) E, f.span = 1) ∧
    VRel (quotientExec E P) B M = VRel E B M := by
  have hs := (stable_iff_no_endogenous_split P).2 stable
  refine ⟨⟨ExactCellReplay.macroCompression P hs, rfl⟩,
    le_antisymm ((partition_simulation_from_concrete P).value_le c) ?_⟩
  let F := quotientExec E P
  let cf := (partition_simulation_from_concrete P).controller c
  apply le_csInf (s := relaxedLosses F B M) ⟨_, cf, rfl⟩
  rintro u ⟨d, rfl⟩
  let a := ExactCellReplay.replay P d.policy
  have checks := ExactCellReplay.checked P hs d.policy E.initial E.horizon d.legal
  let lifted := a.controller (ExactCellReplay.closure P) d checks le_rfl
  have bound := (a.checked_sound _ _ _ _ d.legal checks).2.2.2
  exact le_trans (csInf_le (relaxed_bdd E B M) ⟨lifted.strip, rfl⟩) (by exact_mod_cast bound)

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
  intro z hz other same f
  exact ReplaySeparation.complete P other z (fun hit => no ⟨z, hz, other, same, hit⟩) f

/-- Corrected J8(3) supplies a reachable replay cell and a finite separating
column when an exact optimal lower value survives attempted incumbent tightening. -/
theorem gap_localizes_fission (P : PartitionQuotient E.X n) {B : Resource p} {M : ℕ}
    (c : RelaxedController (quotientExec E P) B M) (L U ε : ℝ)
    (optimal : (c.policy.worstLoss (P.cls E.initial) : ℝ) = L) (lower : L ≤ VTot E B M)
    (upper : L ≤ U) (epsilon : 0 ≤ ε)
    (gap : ε < (ExactCellReplay.replay P c.policy).tightenedUpper (ExactCellReplay.closure P) U - L) :
    ∃ z ∈ ExactCellReplay.visited P c.policy E.initial, ∃ other, P.cls other = P.cls z ∧
      (ReplaySeparation.separators P other z).Nonempty := by
  apply failed_replay_has_endogenous_split P c.policy E.initial E.horizon c.legal
  intro checked
  have eqn := (ExactCellReplay.replay P c.policy).faithful_lift_closes_gap
    (ExactCellReplay.closure P) c checked le_rfl L U optimal lower upper
  rw [eqn] at gap
  linarith

/-! ## Computing the bound published by a refinement chunk

Threshold feasibility recurses on the remaining horizon, debits the actual
branch cost, and checks every supported peak. Only observed loss values need
be tested. The finite computation may be expensive; the chunk's quote accounts
for performing it. No semantic optimum is an input to the decision procedure.
-/

namespace FiniteCellValue

def canHalt (E : CausalExecModel p) (x : E.X) (b : Resource p) (u : ℚ) : Bool :=
  decide (E.terminal x = true ∧ (∀ i, 0 ≤ b i) ∧ E.loss x ≤ u)

def feasible (E : CausalExecModel p) (M : ℕ) (u : ℚ) : ℕ → E.X → Resource p → Bool
  | 0, x, b => canHalt E x b u
  | h + 1, x, b => canHalt E x b u || decide (∃ a : E.A, ∀ y ∈ E.support x a,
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
    · rintro (stop | ⟨a, ha⟩)
      · exact ⟨.halt, (halt_iff E M _ u x b).1 stop⟩
      · let next (y : E.Y) : CausalPolicy E :=
          if hy : y ∈ E.support x a then Classical.choose ((ih _ _).1 (ha y hy).2) else .halt
        refine ⟨.act a next, MacroTree.act_from_children E x a next h M b u ?_⟩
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
        refine ⟨a, fun y hy => ?_⟩
        have mem := (CausalPolicy.branch_memory x a next y hy).trans ht.2.2.1
        refine ⟨(le_max_left _ _).trans mem, (ih _ _).2 ⟨next y, ht.1 y hy, fun i => ?_,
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
    ∃ u : ℚ, solve E B M = some u ∧ (u : ℝ) = VRel E B M := by
  let S := levels E B M
  have ne : S.Nonempty := ⟨_, own_level c⟩
  let u := S.min' ne
  have hu : u ∈ levels E B M := Finset.min'_mem _ _
  obtain ⟨t, ht⟩ := (feasible_iff E M _ _ _ _).1 (Finset.mem_filter.mp hu).2
  let d : RelaxedController E B M := ⟨t, ht.1, ht.2.1, ht.2.2.1⟩
  refine ⟨u, by exact dite_eq_left ne, le_antisymm ?_ ?_⟩
  · apply le_csInf (s := relaxedLosses E B M) ⟨_, c, rfl⟩
    rintro v ⟨d', rfl⟩
    exact_mod_cast Finset.min'_le S _ (own_level d')
  · exact le_trans (csInf_le (relaxed_bdd E B M) ⟨d, rfl⟩) (by exact_mod_cast ht.2.2.2)

end FiniteCellValue

/-! ## Paid refinement chunks and maximal runs -/

/-- Pricing includes the tail check and a verified planning-phase memory bound. -/
structure FissionQuote (p M : ℕ) where
  work : Resource p
  tailCheck : Resource p
  cap : Resource p
  work_nonneg : ∀ i, 0 ≤ work i
  tail_nonneg : ∀ i, 0 ≤ tailCheck i
  within_cap : ∀ i, work i + tailCheck i ≤ cap i
  peak : ℕ
  peak_fits : peak ≤ M

def FissionQuote.Fits {M : ℕ} (q : FissionQuote p M) (B abort : Resource p)
    (s : ChunkState E) : Prop :=
  ∀ i, s.paid i + q.cap i + rKeep (s.incumbent.node s.incumbent.root).reserve abort i ≤ B i

def FissionQuote.admit {M : ℕ} (q : FissionQuote p M) {B abort : Resource p}
    {s : ChunkState E} (h : q.Fits B abort s) : ChunkAdmission E B abort M s :=
  ⟨q.work, q.tailCheck, q.cap, q.work_nonneg, q.tail_nonneg, q.within_cap, h, q.peak, q.peak_fits⟩

structure FissionPricing (E : CausalExecModel p) (M : ℕ) where
  quote : ∀ {n : ℕ} (P : PartitionQuotient E.X n), ChunkState E → EndogenousSplit P → FissionQuote p M

variable {B abort : Resource p} {M Mctrl : ℕ}

def plannerFeasible (J : ChunkedPlanner E B abort M Mctrl) : FullResourceController E B M := by
  have inv := J.initial_invariant
  have h := inv.2.2 J.initial_live
  exact certifiedAlgorithm J.initial.incumbent h.1 J.initial.paid Mctrl 0 inv.1
    (fun i => le_trans (add_le_add le_rfl (le_max_left _ _)) (inv.2.1 i)) h.2.1 (Nat.zero_le _)

noncomputable def fissionLower {P : PartitionQuotient E.X n} (w : EndogenousSplit P)
    (B : Resource p) (M : ℕ) := VRel (quotientExec E w.next) B M

theorem fissionLower_computed {P : PartitionQuotient E.X n} (w : EndogenousSplit P)
    (c : RelaxedController E B M) :
    ∃ u : ℚ, FiniteCellValue.solve (quotientExec E w.next) B M = some u ∧
      (u : ℝ) = fissionLower w B M :=
  FiniteCellValue.solve_exact ((partition_simulation_from_concrete w.next).controller c)

theorem fissionLower_valid {P : PartitionQuotient E.X n} (w : EndogenousSplit P)
    (c : FullResourceController E B M) : fissionLower w B M ≤ VTot E B M :=
  le_trans ((partition_simulation_from_concrete w.next).value_le c.strip)
    (optimistic_control_free_le_total c)

/-- The published bound is the value of this very split. Both incumbent choices
charge the same quoted work and use J7's atomic incumbent replacement rules. -/
inductive FissionChunkStep (price : FissionPricing E M) (B abort : Resource p) (Mctrl : ℕ)
    (ε : ℝ) {P : PartitionQuotient E.X n} (s : ChunkState E) (w : EndogenousSplit P) :
    ChunkState E → Prop
  | retain (gap : ε < s.upper - s.lower) (fit : (price.quote P s w).Fits B abort s) :
      FissionChunkStep price B abort Mctrl ε s w
        ⟨((price.quote P s w).admit fit).nextPaid, s.incumbent, max s.lower (fissionLower w B M), true⟩
  | replace (gap : ε < s.upper - s.lower) (fit : (price.quote P s w).Fits B abort s)
      (d : PolicyDAG E) (verified : verifyPolicyDAG d = true)
      (reserve : ∀ i, ((price.quote P s w).admit fit).nextPaid i +
        rKeep (d.node d.root).reserve abort i ≤ B i)
      (memory : d.memoryBound + Mctrl ≤ M) (switchPeak : ℕ) (switch_guard : switchPeak ≤ M)
      (improves : ((d.node d.root).upper : ℝ) ≤ s.upper) :
      FissionChunkStep price B abort Mctrl ε s w
        ⟨((price.quote P s w).admit fit).nextPaid, d, max s.lower (fissionLower w B M), true⟩

variable {price : FissionPricing E M} {ε : ℝ}

theorem FissionChunkStep.transition {P : PartitionQuotient E.X n} {s t : ChunkState E}
    {w : EndogenousSplit P} (h : FissionChunkStep price B abort Mctrl ε s w t)
    (live : s.contractValid = true) (c : FullResourceController E B M) :
    ChunkTransition E B abort M Mctrl s t ∧ t.contractValid = true ∧
    t.lower = max s.lower (fissionLower w B M) := by
  cases h with
  | retain _ fit =>
    exact ⟨.retain _ live _ _ (fissionLower_valid w c), rfl, rfl⟩
  | replace _ fit d v r m sp sg i =>
    exact ⟨.replace _ live _ d v r m sp sg i _ (fissionLower_valid w c), rfl, rfl⟩

inductive FissionChunkRun {E : CausalExecModel p} {B abort : Resource p} {M Mctrl : ℕ}
    (J : ChunkedPlanner E B abort M Mctrl) (price : FissionPricing E M)
    (ε : ℝ) : ℕ → {n : ℕ} → PartitionQuotient E.X n → ChunkState E → Prop
  | start (published : J.initial.lower = VRel (quotientExec E (.one E.initial)) B M) :
      FissionChunkRun J price ε 0 (.one E.initial) J.initial
  | advance {r n} {P : PartitionQuotient E.X n} {s t : ChunkState E}
      (prior : FissionChunkRun J price ε r P s) (w : EndogenousSplit P)
      (step : FissionChunkStep price B abort Mctrl ε s w t) :
      FissionChunkRun J price ε (r+1) w.next t

variable {J : ChunkedPlanner E B abort M Mctrl} {r : ℕ}

theorem FissionChunkRun.checkpoint {P : PartitionQuotient E.X n} {s : ChunkState E}
    (run : FissionChunkRun J price ε r P s) :
    ChunkRun J r s ∧ FissionTrace E r P ∧ ChunkInvariant E B abort M Mctrl s ∧
    s.contractValid = true ∧ s.lower = VRel (quotientExec E P) B M ∧
    J.initial.lower ≤ s.lower ∧ s.upper ≤ J.initial.upper := by
  induction run with
  | start h => exact ⟨.start, .start, J.initial_invariant, J.initial_live, h, le_rfl, le_rfl⟩
  | advance prior w step ih =>
    obtain ⟨run, trace, inv, live, exactLo, lo, hi⟩ := ih
    obtain ⟨edge, live', pubBound⟩ := step.transition live (plannerFeasible J)
    have mono := (refinement_value_chain (localProjection w.conflict) (plannerFeasible J)).1
    have bounds := chunk_bounds_monotone edge
    refine ⟨.advance run edge, .step trace w, chunk_invariant_preserved inv edge,
      live', ?_, lo.trans bounds.1, bounds.2.trans hi⟩
    rw [pubBound, exactLo]
    exact max_eq_right mono

def FissionMaximal (price : FissionPricing E M) (B abort : Resource p) (Mctrl : ℕ) (ε : ℝ)
    (P : PartitionQuotient E.X n) (s : ChunkState E) : Prop :=
  ¬ ∃ (w : EndogenousSplit P) (t : ChunkState E), FissionChunkStep price B abort Mctrl ε s w t

/-- At a maximal checkpoint a remaining effective split can be blocked only by
its quoted reservation. A stable quotient gives exact control-free value even
when the current paid incumbent has a loose upper certificate. -/
theorem thmOP1B_endogenous_fission_anytime_convergence {P : PartitionQuotient E.X n}
    {s : ChunkState E} (run : FissionChunkRun J price ε r P s) (C : BehaviorCongruence E k) :
    ChunkInvariant E B abort M Mctrl s ∧ ChunkRun J r s ∧
    n = 1 + r ∧ n ≤ k ∧ r ≤ k - 1 ∧
    (∀ i, s.paid i + s.incumbent.executable.resource E.initial i ≤ B i) ∧
    s.incumbent.executable.memory E.initial + Mctrl ≤ M ∧ (∀ i, s.paid i + abort i ≤ B i) ∧
    J.initial.lower ≤ s.lower ∧ s.lower ≤ VTot E B M ∧ VTot E B M ≤ s.upper ∧
    s.upper ≤ J.initial.upper ∧
    (FissionMaximal price B abort Mctrl ε P s →
      (s.upper - s.lower ≤ ε ∧
        (s.incumbent.executable.worstLoss E.initial : ℝ) ≤ VTot E B M + ε) ∨
      (BehaviorStable P ∧ VRel (quotientExec E P) B M = VRel E B M) ∨
      (Nonempty (EndogenousSplit P) ∧ ∀ w : EndogenousSplit P, ¬ (price.quote P s w).Fits B abort s)) := by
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
    exact ⟨closed, by linarith⟩
  · right
    by_cases has : Nonempty (EndogenousSplit P)
    · exact Or.inr ⟨has, fun w fit => maximal ⟨w, _, .retain (lt_of_not_ge closed) fit⟩⟩
    · exact Or.inl ⟨(stable_iff_no_endogenous_split P).2 has,
        (congruence_stabilization_exact_VRel P has (plannerFeasible J).strip).2⟩

/-- Bounded extension from any live prefix. Each admitted continuation consumes
one unit of latent index slack. This proves existence of a maximal checkpoint
even if several different paid next steps are available. -/
theorem fission_run_reaches_maximal (C : BehaviorCongruence E k) {n r : ℕ}
    {P : PartitionQuotient E.X n} {s : ChunkState E} (run : FissionChunkRun J price ε r P s) :
    ∃ (r' n' : ℕ) (Q : PartitionQuotient E.X n') (t : ChunkState E),
      FissionChunkRun J price ε r' Q t ∧ r ≤ r' ∧ r' ≤ k - 1 ∧
      s.lower ≤ t.lower ∧ t.upper ≤ s.upper ∧ FissionMaximal price B abort Mctrl ε Q t := by
  classical
  by_cases stop : FissionMaximal price B abort Mctrl ε P s
  · exact ⟨r, n, P, s, run, le_rfl,
      (endogenous_fission_linear_size_and_step_bound run.checkpoint.2.1 C).2.2.2, le_rfl, le_rfl, stop⟩
  · obtain ⟨w, u, step⟩ := not_not.mp (show ¬ ¬ ∃ (w : EndogenousSplit P) (t : ChunkState E), FissionChunkStep price B abort Mctrl ε s w t from stop)
    have next := FissionChunkRun.advance run w step
    have bound := (endogenous_fission_linear_size_and_step_bound next.checkpoint.2.1 C).2.2.1
    have mono := chunk_bounds_monotone (step.transition run.checkpoint.2.2.2.1 (plannerFeasible J)).1
    obtain ⟨r', n', Q, t, path, hr, hk, hl, hu, done⟩ := fission_run_reaches_maximal C next
    exact ⟨r', n', Q, t, path, by omega, hk, mono.1.trans hl, hu.trans mono.2, done⟩
termination_by k - n
decreasing_by omega

/-! ## Three observable classes with arbitrarily many irrelevant metadata bits -/

namespace FissionWitness

abbrev Point (bits : ℕ) := Fin 3 × (Fin bits → Bool)

def point (bits : ℕ) (j : Fin 3) : Point bits := (j, fun _ => false)

abbrev model (bits : ℕ) : CausalExecModel 1 where
  X := Point bits
  A := Unit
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
  successor _ _ _ := point bits 1
  cost _ _ _ _ := 1
  cost_nonneg _ _ _ _ := by norm_num
  peak x _ _ := x.1.val
  terminal _ := true
  loss x := x.1.val
  loss_nonneg _ := Nat.cast_nonneg _
  horizon := 1

def congruence (bits : ℕ) : BehaviorCongruence (model bits) 3 where
  cls := Prod.fst
  rep := point bits
  section_eq _ := rfl
  terminal_eq _ := rfl
  loss_eq h := congrArg (fun j : Fin 3 => (j.val : ℚ)) h
  support_eq _ _ := rfl
  cost_eq _ _ _ _ := rfl
  peak_eq h _ _ := congrArg (fun j : Fin 3 => j.val) h
  successor_eq _ _ _ := rfl

abbrev coarse (bits : ℕ) := PartitionQuotient.one (model bits).initial

def first (bits : ℕ) : EndogenousSplit (E := model bits) (coarse bits) where
  block := 0
  feature := .loss 0
  conflict := ⟨point bits 0, point bits 2, rfl, rfl, rfl, rfl⟩

def second (bits : ℕ) : EndogenousSplit (first bits).next where
  block := 0
  feature := .peak () () 1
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

def haltController (F : CausalExecModel 1) (ht : F.terminal F.initial = true) :
    RelaxedController F budget 1 where
  policy := .halt
  legal := ht
  budget _ := by norm_num [CausalPolicy.resource, budget]
  memory := Nat.zero_le _

theorem halt_value_le (F : CausalExecModel 1) (ht : F.terminal F.initial = true) :
    VRel F budget 1 ≤ (F.loss F.initial : ℝ) :=
  csInf_le (relaxed_bdd F budget 1) ⟨haltController F ht, rfl⟩

theorem forced_halt_value (F : CausalExecModel 1) (ht : F.terminal F.initial = true)
    (blocked : ∀ a, ∃ y ∈ F.support F.initial a, 1 < F.peak F.initial a y) :
    VRel F budget 1 = (F.loss F.initial : ℝ) := by
  refine le_antisymm (halt_value_le F ht) (le_csInf (s := relaxedLosses F budget 1)
    ⟨_, haltController F ht, rfl⟩ ?_)
  rintro u ⟨c, rfl⟩
  have hm := c.memory
  cases ht' : c.policy with
  | halt => rfl
  | act a next =>
    rw [ht'] at hm
    obtain ⟨y, hy, hpeak⟩ := blocked a
    exact False.elim ((not_le.mpr hpeak) ((le_max_left _ _).trans
      ((CausalPolicy.branch_memory F.initial a next y hy).trans hm)))

theorem concrete_value (bits : ℕ) : VRel (model bits) budget 1 = 2 :=
  (forced_halt_value (model bits) rfl (fun _ => ⟨(), Finset.mem_singleton_self _, by change 1 < 2; decide⟩)).trans (by norm_num [model, point])

theorem quotient_terminal {bits n : ℕ} (P : PartitionQuotient (Point bits) n) :
    (quotientExec (model bits) P).terminal (P.cls (point bits 2)) = true :=
  decide_eq_true ⟨point bits 2, rfl, rfl⟩

theorem coarse_value (bits : ℕ) : VRel (quotientExec (model bits) (coarse bits)) budget 1 = 0 := by
  let F := quotientExec (model bits) (coarse bits)
  have z : F.loss F.initial ≤ 0 :=
    (coarse bits).min_le (model bits).loss (x := point bits 0) rfl
  exact le_antisymm ((halt_value_le F (quotient_terminal _)).trans (by exact_mod_cast z))
    (zero_lower_bound (haltController F (quotient_terminal _)))

/-- The one-cell optimum may halt with quoted loss zero. Replaying that
certificate at the true initial point gives loss two and exposes the first cut. -/
theorem coarse_halt_conflict (bits : ℕ) :
    let P := coarse bits
    let t : CausalPolicy (quotientExec (model bits) P) := .halt
    t.Legal (P.cls (point bits 2)) 1 ∧ t.worstLoss (P.cls (point bits 2)) = 0 ∧
    ¬ (ExactCellReplay.replay P t).Checks (ExactCellReplay.closure P) (P.cls (point bits 2)) (point bits 2) := by
  let P := coarse bits
  have e : (quotientExec (model bits) P).loss (P.cls (point bits 2)) = 0 :=
    le_antisymm (P.min_le (model bits).loss (x := point bits 0) rfl)
      ((quotientExec (model bits) P).loss_nonneg _)
  refine ⟨quotient_terminal _, e, fun h => ?_⟩
  have bad : (2 : ℚ) ≤ (quotientExec (model bits) P).loss (P.cls (point bits 2)) := h.2.2.2
  rw [e] at bad
  norm_num at bad

theorem first_cell_positive (bits : ℕ) (x : Point bits)
    (hx : (first bits).next.cls x = (first bits).next.cls (point bits 2)) : 1 ≤ x.1.val := by
  rcases x with ⟨j, metadata⟩
  fin_cases j
  · exact False.elim ((by decide : (1 : Fin 2) ≠ 0) hx)
  · change 1 ≤ 1; decide
  · change 1 ≤ 2; decide

abbrev middleModel (bits : ℕ) := quotientExec (model bits) (first bits).next

theorem middle_loss (bits : ℕ) : (middleModel bits).loss (middleModel bits).initial = 1 := by
  let P := (first bits).next
  apply le_antisymm (P.min_le (model bits).loss (x := point bits 1) rfl)
  apply P.le_min
  intro x hx
  change (1 : ℚ) ≤ (x.1.val : ℚ)
  exact_mod_cast first_cell_positive bits x hx

theorem middle_loop (bits : ℕ) (a : (middleModel bits).A) (y : Unit) :
    (middleModel bits).successor (middleModel bits).initial a y = (middleModel bits).initial := by
  obtain ⟨x, _, hx⟩ := realized (first bits).next (middleModel bits).initial a
  exact (congrFun (congrArg Prod.snd hx) y).symm

theorem middle_policy_loss (bits : ℕ) (t : CausalPolicy (middleModel bits)) :
    t.worstLoss (middleModel bits).initial = 1 := by
  let F := middleModel bits
  induction t with
  | halt => exact middle_loss bits
  | act a next ih =>
    change finiteMax _ _ = 1
    have e : (fun y => (next y).worstLoss (F.successor F.initial a y)) = fun _ => (1 : ℚ) :=
      funext fun y => (congrArg (next y).worstLoss (middle_loop bits a y)).trans (ih y)
    rw [e]
    exact finiteMax_const _ (F.support_nonempty _ _) _ (by norm_num)

theorem first_value (bits : ℕ) : VRel (middleModel bits) budget 1 = 1 := by
  let F := middleModel bits
  have loss := middle_loss bits
  have up := halt_value_le F (quotient_terminal _)
  change VRel F budget 1 ≤ (F.loss F.initial : ℝ) at up
  rw [loss] at up
  refine le_antisymm (by simpa using up) (le_csInf (s := relaxedLosses F budget 1)
    ⟨_, haltController F (quotient_terminal _), rfl⟩ ?_)
  rintro u ⟨c, rfl⟩
  rw [middle_policy_loss bits c.policy]
  norm_num

/-- The first block admits a one-step optimum whose quoted peak fits. Replaying
the same visible edge from the actual initial state exceeds the memory budget.
The second fission uses exactly this peak guard. -/
theorem middle_peak_conflict (bits : ℕ) :
    let P := (first bits).next
    let a := ofState (E := model bits) P (point bits 1) ()
    let t : CausalPolicy (middleModel bits) := .act a (fun _ => .halt)
    t.Legal (middleModel bits).initial 1 ∧ t.memory (middleModel bits).initial ≤ 1 ∧
    t.worstLoss (middleModel bits).initial = 1 ∧
    ¬ (ExactCellReplay.replay P t).Checks (ExactCellReplay.closure P) (middleModel bits).initial (point bits 2) := by
  dsimp only
  let P := (first bits).next
  let a := ofState (E := model bits) P (point bits 1) ()
  have pk : (middleModel bits).peak (middleModel bits).initial a () ≤ 1 :=
    P.min_le (fun x => (model bits).peak x () ()) (x := point bits 1) rfl
  refine ⟨fun y _ => ?_, (finiteMax_le _ _ _).2 ⟨by decide, ?_⟩, ?_, ?_⟩
  · rw [middle_loop]
    exact quotient_terminal _
  · intro y _
    exact max_le pk (Nat.zero_le _)
  · exact middle_policy_loss bits (.act a (fun _ => .halt))
  · intro checked
    have he := (checked.2 () (Finset.mem_singleton_self _)).1.2.1
    change 2 ≤ (middleModel bits).peak (middleModel bits).initial a () at he
    omega

theorem final_value (bits : ℕ) : VRel (quotientExec (model bits) (second bits).next) budget 1 = 2 :=
  (congruence_stabilization_exact_VRel _ ((stable_iff_no_endogenous_split _).1 (final_stable bits))
    (haltController _ rfl)).2.trans (concrete_value bits)

/-- Two certificates for the same executable exit. The initial bound 5 is loose;
the second replacement verifies its exact loss 2. -/
def exitDAG (bits : ℕ) (tight : Bool) : PolicyDAG (model bits) where
  size := 1
  root := 0
  node _ := ⟨point bits 2, 0, 0, if tight then 2 else 5, none, fun _ => 0⟩
  memoryBound := 0

theorem exit_verified (bits : ℕ) (tight : Bool) : verifyPolicyDAG (exitDAG bits tight) = true := by
  apply ((exitDAG bits tight).verify_iff).2
  refine ⟨rfl, fun v => ?_⟩
  change (∀ _ : Fin 1, (0 : ℚ) ≤ 0) ∧ (0 : ℚ) ≤ (if tight then 2 else 5) ∧
    (0 : ℕ) ≤ 1 ∧ true = true ∧ (0 : Resource 1) = 0 ∧ (2 : ℚ) ≤ (if tight then 2 else 5)
  cases tight <;> norm_num

theorem total_value (bits : ℕ) : VTot (model bits) budget 1 = 2 := by
  let d := exitDAG bits true
  have budgetFits (i : Fin 1) : 1 + (d.node d.root).reserve i ≤ budget i := by
    change (1 : ℚ) + 0 ≤ 10
    norm_num
  have memoryFits : d.memoryBound + 1 ≤ 1 := le_rfl
  let c : FullResourceController (model bits) budget 1 :=
    certifiedAlgorithm d (exit_verified _ _) (fun _ => 1) 1 1 (by intro i; norm_num)
      budgetFits memoryFits le_rfl
  have lo := optimistic_control_free_le_total c
  rw [concrete_value] at lo
  have hi := thmJ6_full_resource_certified_gap d (exit_verified _ _) (fun _ => 1) 1 1
    (by intro i; norm_num) budgetFits memoryFits le_rfl (VRel (model bits) budget 1) 0 le_rfl
  have hu := hi.2.1.trans hi.2.2.1
  change VTot (model bits) budget 1 ≤ ((2 : ℚ) : ℝ) at hu
  exact le_antisymm (by simpa using hu) lo

def initial (bits : ℕ) : ChunkState (model bits) := ⟨fun _ => 1, exitDAG bits false, 0, true⟩

def planner (bits : ℕ) : ChunkedPlanner (model bits) budget abortCost 1 1 where
  abort_nonneg _ := by norm_num [abortCost]
  initial := initial bits
  Pinit := fun _ => 1
  initial_paid_le _ := le_rfl
  initialization_reservation _ := by change (1 : ℚ) + max 0 3 ≤ 10; norm_num
  initial_live := rfl
  initial_invariant := by
    refine ⟨fun i => by norm_num [initial], fun i => ?_, fun _ => ?_⟩
    · change (1 : ℚ) + max 0 3 ≤ 10
      norm_num
    · rw [total_value]
      exact ⟨exit_verified _ _, le_rfl, by change (0 : ℝ) ≤ 2; norm_num, by change (2 : ℝ) ≤ (5 : ℚ); norm_num⟩

def priceFor (bits : ℕ) : FissionPricing (model bits) 1 where
  quote _ _ _ := ⟨fun _ => 1, fun _ => 1, fun _ => 2, by intro i; norm_num, by intro i; norm_num,
    by intro i; norm_num, 1, le_rfl⟩

def middle (bits : ℕ) : ChunkState (model bits) := ⟨fun _ => 3, exitDAG bits false, 1, true⟩
def finalState (bits : ℕ) : ChunkState (model bits) := ⟨fun _ => 5, exitDAG bits true, 2, true⟩

theorem two_paid_splits (bits : ℕ) :
    FissionChunkRun (planner bits) (priceFor bits) 0 2 (second bits).next (finalState bits) := by
  have start : FissionChunkRun (planner bits) (priceFor bits) 0 0 (coarse bits) (initial bits) :=
    .start (coarse_value bits).symm
  have f₁ : ((priceFor bits).quote _ (initial bits) (first bits)).Fits budget abortCost (initial bits) := by
    intro i; change (1 : ℚ) + 2 + max 0 3 ≤ 10; norm_num
  have s₁ := FissionChunkStep.retain (price := priceFor bits) (Mctrl := 1) (ε := 0)
    (s := initial bits) (w := first bits) (by change (0 : ℝ) < ((5 : ℚ) : ℝ) - 0; norm_num) f₁
  have q₁ : fissionLower (first bits) budget 1 = 1 := first_value bits
  rw [q₁] at s₁
  have mid : FissionChunkRun (planner bits) (priceFor bits) 0 1 (first bits).next (middle bits) := by
    apply FissionChunkRun.advance start (first bits)
    convert s₁ using 1
    norm_num [middle, initial, FissionQuote.admit, ChunkAdmission.nextPaid, priceFor]
    funext i
    change (3 : ℚ) = 1 + (1 + 1)
    norm_num
  have f₂ : ((priceFor bits).quote _ (middle bits) (second bits)).Fits budget abortCost (middle bits) := by
    intro i; change (3 : ℚ) + 2 + max 0 3 ≤ 10; norm_num
  have s₂ := FissionChunkStep.replace (price := priceFor bits) (Mctrl := 1) (ε := 0)
    (s := middle bits) (w := second bits) (by change (0 : ℝ) < ((5 : ℚ) : ℝ) - 1; norm_num) f₂
    (exitDAG bits true) (exit_verified _ _)
    (by intro i; change (3 : ℚ) + (1 + 1) + max 0 3 ≤ 10; norm_num)
    le_rfl 1 le_rfl (by change ((2 : ℚ) : ℝ) ≤ (5 : ℚ); norm_num)
  have q₂ : fissionLower (second bits) budget 1 = 2 := final_value bits
  rw [q₂] at s₂
  apply FissionChunkRun.advance mid (second bits)
  convert s₂ using 1
  norm_num [finalState, middle, FissionQuote.admit, ChunkAdmission.nextPaid, priceFor]
  funext i
  change (5 : ℚ) = 3 + (1 + 1)
  norm_num

end FissionWitness

open FissionWitness in
theorem op1b_exponential_irrelevant_avoidance_witness (bits : ℕ) :
    Fintype.card (model bits).X = 3 * 2 ^ bits ∧
    Nonempty (BehaviorCongruence (model bits) 3) ∧
    (∀ k, BehaviorCongruence (model bits) k → 3 ≤ k) ∧
    VRel (quotientExec (model bits) (coarse bits)) budget 1 = 0 ∧
    (initial bits).upper = 5 ∧ VRel (quotientExec (model bits) (first bits).next) budget 1 = 1 ∧
    BehaviorStable (second bits).next ∧
    VRel (quotientExec (model bits) (second bits).next) budget 1 = 2 ∧
    VRel (model bits) budget 1 = 2 ∧ VTot (model bits) budget 1 = 2 ∧
    (finalState bits).lower = 2 ∧ (finalState bits).upper = 2 ∧
    FissionChunkRun (planner bits) (priceFor bits) 0 2 (second bits).next (finalState bits) ∧
    ChunkRun (planner bits) 2 (finalState bits) ∧
    ChunkInvariant (model bits) budget abortCost 1 1 (finalState bits) := by
  have run := two_paid_splits bits
  exact ⟨by simp [model, Point, Fintype.card_prod], ⟨congruence bits⟩,
    fun _ => three_classes_necessary bits, coarse_value bits, by change ((5 : ℚ) : ℝ) = 5; norm_num, first_value bits,
    final_stable bits, final_value bits, concrete_value bits, total_value bits, rfl,
    by change ((2 : ℚ) : ℝ) = 2; norm_num, run, run.checkpoint.1, run.checkpoint.2.2.1⟩

#print axioms partition_simulation_from_concrete
#print axioms refinement_simulation_between_partitions
#print axioms localCellSplit_card_exact
#print axioms endogenous_split_preserves_congruence_coarsening
#print axioms endogenous_fission_linear_size_and_step_bound
#print axioms quotient_menu_card_bound
#print axioms FissionSegment.value_mono
#print axioms congruence_stabilization_exact_VRel
#print axioms FiniteCellValue.solve_exact
#print axioms gap_localizes_fission
#print axioms ReplaySeparation.discovery_exact
#print axioms fission_run_reaches_maximal
#print axioms thmOP1B_endogenous_fission_anytime_convergence
#print axioms FissionWitness.coarse_halt_conflict
#print axioms FissionWitness.middle_peak_conflict
#print axioms op1b_exponential_irrelevant_avoidance_witness

end AlayaFormal.JointExecution
