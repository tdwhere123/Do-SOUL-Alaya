module

public import Mathlib.Order.GaloisConnection.Basic
public import Mathlib.Data.Set.Lattice.Bounded
public import Mathlib.Data.Set.Lattice.Disjoint
public import Mathlib.Data.Set.Lattice.Image
public import Mathlib.Data.Set.Lattice.Indexed
public import Mathlib.Data.Set.Lattice.Order

@[expose] public section

/-!
# Evidence-World Antitone Galois Semantics and Belnap Four-Valued Classification

Formalizes Volume I §0.3(1) (Equations 0.3–0.4):
- Antitone Galois connection `(worldFiber, evidenceDual)` between `(Set U, ⊆)` and `(Set Ω, ⊇)`.
- Modal necessity operator `boxEv` and four-valued epistemic classification `epistemicValue`
  isomorphic to `Bool × Bool` (`FOUR₂`), with conflict-gated sound issuance `(true, false)`.
- Monotone soundness chain combining acquisition faithfulness and payload faithfulness (`I-Faith`).
-/

namespace AlayaFormal.Epistemic

section GaloisAndBelnap

variable {U Ω : Type*}

/-- Compatible world fiber `W(E) = {ω | ∀ u ∈ E, R u ω}` (Vol. I Eq. 0.3). -/
def worldFiber (R : U → Ω → Prop) (E : Set U) : Set Ω :=
  {ω | ∀ u ∈ E, R u ω}

/-- Dual universal evidence operator `E*(S) = {u | ∀ ω ∈ S, R u ω}` (Vol. I Eq. 0.3). -/
def evidenceDual (R : U → Ω → Prop) (S : Set Ω) : Set U :=
  {u | ∀ ω ∈ S, R u ω}

/-- `(worldFiber R, evidenceDual R)` forms an antitone Galois connection between `Set U` and `Set Ω`,
expressed via `OrderDual (Set Ω)` as a Mathlib `GaloisConnection`. -/
theorem worldFiber_galoisConnection (R : U → Ω → Prop) :
    GaloisConnection (fun E : Set U ↦ OrderDual.toDual (worldFiber R E))
      (fun S : OrderDual (Set Ω) ↦ evidenceDual R (OrderDual.ofDual S)) := by
  intro E S
  change worldFiber R E ⊇ OrderDual.ofDual S ↔ E ⊆ evidenceDual R (OrderDual.ofDual S)
  constructor
  · intro h u hu ω hω
    exact h hω u hu
  · intro h ω hω u hu
    exact h hu ω hω

/-- Explicit antitone adjunction equivalence `E ⊆ E*(S) ↔ S ⊆ W(E)` (Vol. I Eq. 0.3). -/
theorem subset_evidenceDual_iff_subset_worldFiber (R : U → Ω → Prop) (E : Set U) (S : Set Ω) :
    E ⊆ evidenceDual R S ↔ S ⊆ worldFiber R E :=
  (worldFiber_galoisConnection R E (OrderDual.toDual S)).symm

/-- Union of evidence maps to intersection of compatible world fibers `W(E₁ ∪ E₂) = W(E₁) ∩ W(E₂)`. -/
theorem worldFiber_union (R : U → Ω → Prop) (E₁ E₂ : Set U) :
    worldFiber R (E₁ ∪ E₂) = worldFiber R E₁ ∩ worldFiber R E₂ := by
  ext ω
  simp only [worldFiber, Set.mem_union, Set.mem_ofPred_eq, Set.mem_inter_iff]
  exact ⟨fun h ↦ ⟨fun u hu ↦ h u (Or.inl hu), fun u hu ↦ h u (Or.inr hu)⟩,
    fun ⟨h₁, h₂⟩ u hu ↦ hu.elim (h₁ u) (h₂ u)⟩

/-- Evidential necessity modality `□_E P :↔ W(E) ⊆ P`. -/
def boxEv (R : U → Ω → Prop) (E : Set U) (P : Set Ω) : Prop :=
  worldFiber R E ⊆ P

/-- Belnap four-valued epistemic status `FOUR₂`. -/
inductive BelnapFour : Type
  | soundEntailment : BelnapFour   -- (T, F): ∅ ≠ W(E) ⊆ P
  | soundRefutation : BelnapFour   -- (F, T): ∅ ≠ W(E) ⊆ Pᶜ
  | underdetermined : BelnapFour   -- (F, F): W(E) ∩ P ≠ ∅ ∧ W(E) \ P ≠ ∅
  | conflict        : BelnapFour   -- (T, T): W(E) = ∅
  deriving DecidableEq, Repr

/-- Exact equivalence between `BelnapFour` and Boolean modality pairs `Bool × Bool`. -/
def BelnapFour.toBoolPair : BelnapFour → Bool × Bool
  | .soundEntailment => (true, false)
  | .soundRefutation => (false, true)
  | .underdetermined => (false, false)
  | .conflict        => (true, true)

def BelnapFour.ofBoolPair : Bool × Bool → BelnapFour
  | (true, false)  => .soundEntailment
  | (false, true)  => .soundRefutation
  | (false, false) => .underdetermined
  | (true, true)   => .conflict

theorem BelnapFour.ofBoolPair_toBoolPair (v : BelnapFour) :
    BelnapFour.ofBoolPair v.toBoolPair = v := by
  cases v <;> rfl

theorem BelnapFour.toBoolPair_ofBoolPair (p : Bool × Bool) :
    (BelnapFour.ofBoolPair p).toBoolPair = p := by
  rcases p with ⟨b₁, b₂⟩
  cases b₁ <;> cases b₂ <;> rfl

/-- Propositional four-valued modality pair `(□_E P, □_E Pᶜ)` evaluated via classical decidability
into `BelnapFour` (Vol. I Eq. 0.4). -/
noncomputable def epistemicStatus (R : U → Ω → Prop) (E : Set U) (P : Set Ω) : BelnapFour := by
  classical
  exact BelnapFour.ofBoolPair (decide (boxEv R E P), decide (boxEv R E Pᶜ))

/-- Conflict-gated issuance (`soundEntailment`, i.e. `(T, F)`) holds if and only if
the compatible world fiber is nonempty and contained in `P` (Vol. I §0.3(1)). -/
theorem epistemicStatus_eq_soundEntailment_iff (R : U → Ω → Prop) (E : Set U) (P : Set Ω) :
    epistemicStatus R E P = .soundEntailment ↔
      (worldFiber R E).Nonempty ∧ worldFiber R E ⊆ P := by
  classical
  unfold epistemicStatus boxEv
  constructor
  · intro h
    have hp := congrArg BelnapFour.toBoolPair h
    rw [BelnapFour.toBoolPair_ofBoolPair] at hp
    simp only [BelnapFour.toBoolPair, Prod.mk.injEq, decide_eq_true_eq,
      decide_eq_false_iff_not] at hp
    rcases hp with ⟨hsub, hnotc⟩
    refine ⟨?_, hsub⟩
    by_contra hemp
    rw [Set.not_nonempty_iff_eq_empty] at hemp
    apply hnotc
    rw [hemp]
    exact Set.empty_subset _
  · rintro ⟨⟨ω, hω⟩, hsub⟩
    have hnotc : ¬ (worldFiber R E ⊆ Pᶜ) := fun hc ↦ (hc hω) (hsub hω)
    have hb₁ : decide (worldFiber R E ⊆ P) = true := decide_eq_true hsub
    have hb₂ : decide (worldFiber R E ⊆ Pᶜ) = false := decide_eq_false hnotc
    rw [hb₁, hb₂]
    rfl

/-- Conflict status `(T, T)` holds if and only if `W(E) = ∅` (vacuous dual entailment). -/
theorem epistemicStatus_eq_conflict_iff (R : U → Ω → Prop) (E : Set U) (P : Set Ω) :
    epistemicStatus R E P = .conflict ↔ worldFiber R E = ∅ := by
  classical
  unfold epistemicStatus boxEv
  constructor
  · intro h
    have hp := congrArg BelnapFour.toBoolPair h
    rw [BelnapFour.toBoolPair_ofBoolPair] at hp
    simp only [BelnapFour.toBoolPair, Prod.mk.injEq, decide_eq_true_eq] at hp
    rcases hp with ⟨hsub, hsubc⟩
    ext ω
    simp only [Set.mem_empty_iff_false, iff_false]
    intro hω
    exact (hsubc hω) (hsub hω)
  · intro hemp
    have hb₁ : decide (worldFiber R E ⊆ P) = true :=
      decide_eq_true (hemp ▸ Set.empty_subset P)
    have hb₂ : decide (worldFiber R E ⊆ Pᶜ) = true :=
      decide_eq_true (hemp ▸ Set.empty_subset Pᶜ)
    rw [hb₁, hb₂]
    rfl

/-- Underdetermined status `(F, F)` holds iff `W(E)` intersects both `P` and `Pᶜ`. -/
theorem epistemicStatus_eq_underdetermined_iff (R : U → Ω → Prop) (E : Set U) (P : Set Ω) :
    epistemicStatus R E P = .underdetermined ↔
      (worldFiber R E ∩ P).Nonempty ∧ (worldFiber R E \ P).Nonempty := by
  classical
  unfold epistemicStatus boxEv
  constructor
  · intro h
    have hp := congrArg BelnapFour.toBoolPair h
    rw [BelnapFour.toBoolPair_ofBoolPair] at hp
    simp only [BelnapFour.toBoolPair, Prod.mk.injEq, decide_eq_false_iff_not] at hp
    rcases hp with ⟨hnotP, hnotPc⟩
    rw [Set.not_subset] at hnotP hnotPc
    rcases hnotP with ⟨ω₁, hω₁, hnP₁⟩
    rcases hnotPc with ⟨ω₂, hω₂, hnPc₂⟩
    rw [Set.mem_compl_iff, Classical.not_not] at hnPc₂
    exact ⟨⟨ω₂, hω₂, hnPc₂⟩, ⟨ω₁, hω₁, hnP₁⟩⟩
  · rintro ⟨⟨ω₁, hω₁, hP₁⟩, ⟨ω₂, hω₂, hnP₂⟩⟩
    have hnotP : ¬ (worldFiber R E ⊆ P) := fun h ↦ hnP₂ (h hω₂)
    have hnotPc : ¬ (worldFiber R E ⊆ Pᶜ) := fun h ↦ (h hω₁) hP₁
    rw [decide_eq_false hnotP, decide_eq_false hnotPc]
    rfl

/-- Acquisition faithfulness `ω_true ∈ W_sys` + Payload faithfulness (`I-Faith`, `W_sys ⊆ W_ev`)
+Payload entailment `W_ev ⊆ P` implies world soundness `ω_true ∈ P` (Vol. I §0.3(1)). -/
theorem faithful_chain_soundness {ω_true : Ω} {W_sys W_ev P : Set Ω}
    (h_acq : ω_true ∈ W_sys) (h_ifaith : W_sys ⊆ W_ev) (h_entail : W_ev ⊆ P) :
    ω_true ∈ P :=
  h_entail (h_ifaith h_acq)

end GaloisAndBelnap

end AlayaFormal.Epistemic

end
