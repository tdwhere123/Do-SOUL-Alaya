module

public import Mathlib.Order.GaloisConnection.Basic
public import Mathlib.Order.FixedPoints
public import Mathlib.Data.Finset.Basic
public import Mathlib.Data.Finset.Card
public import Mathlib.Data.Finset.Lattice.Fold
public import Mathlib.Data.Fintype.Card
public import Mathlib.Data.Set.Lattice.Bounded
public import Mathlib.Data.Set.Lattice.Disjoint
public import Mathlib.Data.Set.Lattice.Image
public import Mathlib.Data.Set.Lattice.Indexed
public import Mathlib.Data.Set.Lattice.Order

@[expose] public section

/-!
# Evidence-World Antitone Galois Semantics, Belnap `FOUR₂` Bilattice, and Evolution Envelopes

Formalizes Volume I §0.3(1), §1.2–§1.4 and Volume III §I.1–§I.2, §I.6:
- Antitone Galois connection `(worldFiber, evidenceDual)` and Belnap `FOUR₂` bilattice with both
  the **truth order** `≤_t` (`false ≤_t none, both ≤_t true`) and **knowledge/information order**
  `≤_k` (`none ≤_k false, true ≤_k both`), plus full order/lattice isomorphisms to the twisted and
  product orders on `Bool × Bool`.
- **Proposition E1(1)–(2)**: Conservative completion-domain outer envelope, private-state boundary,
  explicit finite acyclic derivation trees `DerivTree` and lifted supported witnesses `L' ≥ L`
  (accepting under-reported intermediate nodes), complete-lattice least-fixed-point (`OrderHom.lfp`)
  bidirectional sandwich, operator drift directionality, and the full before-and-after seed
  retraction pair for **Counterexample C34**.
- **Proposition E2**: Finite derivation `CertDAG` bound to versioned world-claim semantics and an
  independent current-payload physical replay & authorization contract, footprint non-interference,
  and **Counterexample C33** derived from actual finite record inventories `{a, b}` vs `{a, b, c}`
  together with the unaffected positive-only certificate.
- **Lemma 2.1a & Corollary 1a**: Conservative replayable certificate extension, open completion-domain
  answer invariance, and the exact two-part **Corollary 1a** distinction separating exact-`k`
  exclusion under `∃ w, count w > k` from two-completion count non-uniqueness (`|count '' C_D| ≥ 2`).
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
  exact ⟨fun h u hu ω hω ↦ h hω u hu, fun h ω hω u hu ↦ h hu ω hω⟩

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

/-- Belnap four-valued epistemic status `FOUR₂`:
- `soundEntailment` ("true", `(T, F)`): `∅ ≠ W(E) ⊆ P`
- `soundRefutation` ("false", `(F, T)`): `∅ ≠ W(E) ⊆ Pᶜ`
- `underdetermined` ("none", `(F, F)`): `W(E) ∩ P ≠ ∅ ∧ W(E) \ P ≠ ∅`
- `conflict` ("both", `(T, T)`): `W(E) = ∅` -/
inductive BelnapFour : Type
  | soundEntailment : BelnapFour
  | soundRefutation : BelnapFour
  | underdetermined : BelnapFour
  | conflict        : BelnapFour
  deriving DecidableEq, Repr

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

/-! ### Bilattice Partial Orders on Belnap `FOUR₂` and `Bool × Bool` Isomorphisms -/

/-- Knowledge/information partial order `≤_k` on `BelnapFour`:
`none (underdetermined) ≤_k false (soundRefutation), true (soundEntailment) ≤_k both (conflict)`. -/
def BelnapFour.leKnowledge (x y : BelnapFour) : Prop :=
  x.toBoolPair.1 ≤ y.toBoolPair.1 ∧ x.toBoolPair.2 ≤ y.toBoolPair.2

instance (x y : BelnapFour) : Decidable (BelnapFour.leKnowledge x y) :=
  inferInstanceAs (Decidable (x.toBoolPair.1 ≤ y.toBoolPair.1 ∧ x.toBoolPair.2 ≤ y.toBoolPair.2))

/-- Knowledge meet `⊓_k` (consensus / shared information). -/
def BelnapFour.infKnowledge (x y : BelnapFour) : BelnapFour :=
  BelnapFour.ofBoolPair (x.toBoolPair.1 && y.toBoolPair.1, x.toBoolPair.2 && y.toBoolPair.2)

/-- Knowledge join `⊔_k` (gullibility / pooled information). -/
def BelnapFour.supKnowledge (x y : BelnapFour) : BelnapFour :=
  BelnapFour.ofBoolPair (x.toBoolPair.1 || y.toBoolPair.1, x.toBoolPair.2 || y.toBoolPair.2)

/-- Truth partial order `≤_t` on `BelnapFour`:
`false (soundRefutation) ≤_t none (underdetermined), both (conflict) ≤_t true (soundEntailment)`. -/
def BelnapFour.leTruth (x y : BelnapFour) : Prop :=
  x.toBoolPair.1 ≤ y.toBoolPair.1 ∧ y.toBoolPair.2 ≤ x.toBoolPair.2

instance (x y : BelnapFour) : Decidable (BelnapFour.leTruth x y) :=
  inferInstanceAs (Decidable (x.toBoolPair.1 ≤ y.toBoolPair.1 ∧ y.toBoolPair.2 ≤ x.toBoolPair.2))

/-- Truth meet `⊓_t` (logical conjunction in `FOUR₂`). -/
def BelnapFour.infTruth (x y : BelnapFour) : BelnapFour :=
  BelnapFour.ofBoolPair (x.toBoolPair.1 && y.toBoolPair.1, x.toBoolPair.2 || y.toBoolPair.2)

/-- Truth join `⊔_t` (logical disjunction in `FOUR₂`). -/
def BelnapFour.supTruth (x y : BelnapFour) : BelnapFour :=
  BelnapFour.ofBoolPair (x.toBoolPair.1 || y.toBoolPair.1, x.toBoolPair.2 && y.toBoolPair.2)

/-- Hasse diagram verification for both bilattice orders on `BelnapFour`. -/
theorem BelnapFour.bilattice_hasse_relations :
    (∀ v : BelnapFour, BelnapFour.leKnowledge .underdetermined v ∧
      BelnapFour.leKnowledge v .conflict) ∧
    ¬ BelnapFour.leKnowledge .soundRefutation .soundEntailment ∧
    ¬ BelnapFour.leKnowledge .soundEntailment .soundRefutation ∧
    BelnapFour.infKnowledge .soundRefutation .soundEntailment = .underdetermined ∧
    BelnapFour.supKnowledge .soundRefutation .soundEntailment = .conflict ∧
    (∀ v : BelnapFour, BelnapFour.leTruth .soundRefutation v ∧
      BelnapFour.leTruth v .soundEntailment) ∧
    ¬ BelnapFour.leTruth .underdetermined .conflict ∧
    ¬ BelnapFour.leTruth .conflict .underdetermined ∧
    BelnapFour.infTruth .underdetermined .conflict = .soundRefutation ∧
    BelnapFour.supTruth .underdetermined .conflict = .soundEntailment := by
  refine ⟨fun v ↦ by cases v <;> decide, by decide, by decide, rfl, rfl,
    fun v ↦ by cases v <;> decide, by decide, by decide, rfl, rfl⟩

/-- Type wrapper equipping `BelnapFour` with the knowledge/information lattice `≤_k`. -/
structure BelnapKnowledge where
  val : BelnapFour
  deriving DecidableEq, Repr

/-- Type wrapper equipping `BelnapFour` with the truth lattice `≤_t`. -/
structure BelnapTruth where
  val : BelnapFour
  deriving DecidableEq, Repr

/-- Twisted product order `(a₁, a₂) ≤_t (b₁, b₂) :↔ a₁ ≤ b₁ ∧ b₂ ≤ a₂` on `Bool × Bool`. -/
structure TwistedBoolPair where
  pair : Bool × Bool
  deriving DecidableEq, Repr

def TwistedBoolPair.toDualProd (p : TwistedBoolPair) : Bool × OrderDual Bool :=
  (p.pair.1, OrderDual.toDual p.pair.2)

def TwistedBoolPair.ofDualProd (q : Bool × OrderDual Bool) : TwistedBoolPair :=
  ⟨(q.1, OrderDual.ofDual q.2)⟩

instance : Lattice BelnapKnowledge where
  le x y := BelnapFour.leKnowledge x.val y.val
  le_refl x := ⟨le_rfl, le_rfl⟩
  le_trans _ _ _ h₁ h₂ := ⟨le_trans h₁.1 h₂.1, le_trans h₁.2 h₂.2⟩
  le_antisymm x y h₁ h₂ := by
    rcases x with ⟨vx⟩; rcases y with ⟨vy⟩
    have hp : vx.toBoolPair = vy.toBoolPair :=
      Prod.ext (le_antisymm h₁.1 h₂.1) (le_antisymm h₁.2 h₂.2)
    have hv := congrArg BelnapFour.ofBoolPair hp
    rw [BelnapFour.ofBoolPair_toBoolPair, BelnapFour.ofBoolPair_toBoolPair] at hv
    exact congrArg BelnapKnowledge.mk hv
  inf x y := ⟨BelnapFour.infKnowledge x.val y.val⟩
  inf_le_left x y := by rcases x with ⟨vx⟩; rcases y with ⟨vy⟩; cases vx <;> cases vy <;> decide
  inf_le_right x y := by rcases x with ⟨vx⟩; rcases y with ⟨vy⟩; cases vx <;> cases vy <;> decide
  le_inf x y z := by
    rcases x with ⟨vx⟩; rcases y with ⟨vy⟩; rcases z with ⟨vz⟩
    cases vx <;> cases vy <;> cases vz <;> decide
  sup x y := ⟨BelnapFour.supKnowledge x.val y.val⟩
  le_sup_left x y := by rcases x with ⟨vx⟩; rcases y with ⟨vy⟩; cases vx <;> cases vy <;> decide
  le_sup_right x y := by rcases x with ⟨vx⟩; rcases y with ⟨vy⟩; cases vx <;> cases vy <;> decide
  sup_le x y z := by
    rcases x with ⟨vx⟩; rcases y with ⟨vy⟩; rcases z with ⟨vz⟩
    cases vx <;> cases vy <;> cases vz <;> decide

instance : Lattice BelnapTruth where
  le x y := BelnapFour.leTruth x.val y.val
  le_refl x := ⟨le_rfl, le_rfl⟩
  le_trans _ _ _ h₁ h₂ := ⟨le_trans h₁.1 h₂.1, le_trans h₂.2 h₁.2⟩
  le_antisymm x y h₁ h₂ := by
    rcases x with ⟨vx⟩; rcases y with ⟨vy⟩
    have hp : vx.toBoolPair = vy.toBoolPair :=
      Prod.ext (le_antisymm h₁.1 h₂.1) (le_antisymm h₂.2 h₁.2)
    have hv := congrArg BelnapFour.ofBoolPair hp
    rw [BelnapFour.ofBoolPair_toBoolPair, BelnapFour.ofBoolPair_toBoolPair] at hv
    exact congrArg BelnapTruth.mk hv
  inf x y := ⟨BelnapFour.infTruth x.val y.val⟩
  inf_le_left x y := by rcases x with ⟨vx⟩; rcases y with ⟨vy⟩; cases vx <;> cases vy <;> decide
  inf_le_right x y := by rcases x with ⟨vx⟩; rcases y with ⟨vy⟩; cases vx <;> cases vy <;> decide
  le_inf x y z := by
    rcases x with ⟨vx⟩; rcases y with ⟨vy⟩; rcases z with ⟨vz⟩
    cases vx <;> cases vy <;> cases vz <;> decide
  sup x y := ⟨BelnapFour.supTruth x.val y.val⟩
  le_sup_left x y := by rcases x with ⟨vx⟩; rcases y with ⟨vy⟩; cases vx <;> cases vy <;> decide
  le_sup_right x y := by rcases x with ⟨vx⟩; rcases y with ⟨vy⟩; cases vx <;> cases vy <;> decide
  sup_le x y z := by
    rcases x with ⟨vx⟩; rcases y with ⟨vy⟩; rcases z with ⟨vz⟩
    cases vx <;> cases vy <;> cases vz <;> decide

instance : Lattice TwistedBoolPair where
  le p q := p.pair.1 ≤ q.pair.1 ∧ q.pair.2 ≤ p.pair.2
  le_refl _ := ⟨le_rfl, le_rfl⟩
  le_trans _ _ _ h₁ h₂ := ⟨le_trans h₁.1 h₂.1, le_trans h₂.2 h₁.2⟩
  le_antisymm p q h₁ h₂ := by
    rcases p with ⟨⟨p₁, p₂⟩⟩; rcases q with ⟨⟨q₁, q₂⟩⟩
    exact congrArg TwistedBoolPair.mk (Prod.ext (le_antisymm h₁.1 h₂.1) (le_antisymm h₂.2 h₁.2))
  inf p q := ⟨(p.pair.1 && q.pair.1, p.pair.2 || q.pair.2)⟩
  inf_le_left p q := by
    rcases p with ⟨⟨b₁, b₂⟩⟩; rcases q with ⟨⟨c₁, c₂⟩⟩
    cases b₁ <;> cases b₂ <;> cases c₁ <;> cases c₂ <;> decide
  inf_le_right p q := by
    rcases p with ⟨⟨b₁, b₂⟩⟩; rcases q with ⟨⟨c₁, c₂⟩⟩
    cases b₁ <;> cases b₂ <;> cases c₁ <;> cases c₂ <;> decide
  le_inf p q r := by
    rcases p with ⟨⟨a₁, a₂⟩⟩; rcases q with ⟨⟨b₁, b₂⟩⟩; rcases r with ⟨⟨c₁, c₂⟩⟩
    cases a₁ <;> cases a₂ <;> cases b₁ <;> cases b₂ <;> cases c₁ <;> cases c₂ <;> decide
  sup p q := ⟨(p.pair.1 || q.pair.1, p.pair.2 && q.pair.2)⟩
  le_sup_left p q := by
    rcases p with ⟨⟨b₁, b₂⟩⟩; rcases q with ⟨⟨c₁, c₂⟩⟩
    cases b₁ <;> cases b₂ <;> cases c₁ <;> cases c₂ <;> decide
  le_sup_right p q := by
    rcases p with ⟨⟨b₁, b₂⟩⟩; rcases q with ⟨⟨c₁, c₂⟩⟩
    cases b₁ <;> cases b₂ <;> cases c₁ <;> cases c₂ <;> decide
  sup_le p q r := by
    rcases p with ⟨⟨a₁, a₂⟩⟩; rcases q with ⟨⟨b₁, b₂⟩⟩; rcases r with ⟨⟨c₁, c₂⟩⟩
    cases a₁ <;> cases a₂ <;> cases b₁ <;> cases b₂ <;> cases c₁ <;> cases c₂ <;> decide

/-- Order isomorphism `(FOUR₂, ≤_k) ≃o Bool × Bool` for the knowledge/information order. -/
def BelnapFour.knowledgeOrderIso : BelnapKnowledge ≃o Bool × Bool where
  toFun x := x.val.toBoolPair
  invFun p := ⟨BelnapFour.ofBoolPair p⟩
  left_inv x := congrArg BelnapKnowledge.mk (BelnapFour.ofBoolPair_toBoolPair x.val)
  right_inv p := BelnapFour.toBoolPair_ofBoolPair p
  map_rel_iff' := Iff.rfl

/-- Order isomorphism `(FOUR₂, ≤_t) ≃o TwistedBoolPair` for the truth order on `Bool × Bool`. -/
def BelnapFour.truthOrderIso : BelnapTruth ≃o TwistedBoolPair where
  toFun x := ⟨x.val.toBoolPair⟩
  invFun p := ⟨BelnapFour.ofBoolPair p.pair⟩
  left_inv x := congrArg BelnapTruth.mk (BelnapFour.ofBoolPair_toBoolPair x.val)
  right_inv p := congrArg TwistedBoolPair.mk (BelnapFour.toBoolPair_ofBoolPair p.pair)
  map_rel_iff' := Iff.rfl

/-- Order isomorphism `(FOUR₂, ≤_t) ≃o Bool × OrderDual Bool` for the truth order. -/
def BelnapFour.truthDualProdOrderIso : BelnapTruth ≃o Bool × OrderDual Bool where
  toFun x := (x.val.toBoolPair.1, OrderDual.toDual x.val.toBoolPair.2)
  invFun q := ⟨BelnapFour.ofBoolPair (q.1, OrderDual.ofDual q.2)⟩
  left_inv x := congrArg BelnapTruth.mk (BelnapFour.ofBoolPair_toBoolPair x.val)
  right_inv q := by
    rcases q with ⟨b₁, b₂⟩
    have h := BelnapFour.toBoolPair_ofBoolPair (b₁, OrderDual.ofDual b₂)
    exact Prod.ext (congrArg Prod.fst h) (congrArg OrderDual.toDual (congrArg Prod.snd h))
  map_rel_iff' := Iff.rfl

/-- `toBoolPair` / `ofBoolPair` preserves meet and join across **both** Belnap bilattice orders. -/
theorem BelnapFour.bilattice_orderIso_preserves_meet_join :
    (∀ x y : BelnapKnowledge,
      BelnapFour.knowledgeOrderIso (x ⊓ y) =
        BelnapFour.knowledgeOrderIso x ⊓ BelnapFour.knowledgeOrderIso y ∧
      BelnapFour.knowledgeOrderIso (x ⊔ y) =
        BelnapFour.knowledgeOrderIso x ⊔ BelnapFour.knowledgeOrderIso y) ∧
    (∀ x y : BelnapTruth,
      BelnapFour.truthOrderIso (x ⊓ y) =
        BelnapFour.truthOrderIso x ⊓ BelnapFour.truthOrderIso y ∧
      BelnapFour.truthOrderIso (x ⊔ y) =
        BelnapFour.truthOrderIso x ⊔ BelnapFour.truthOrderIso y) ∧
    (∀ u v : BelnapFour,
      (u.infKnowledge v).toBoolPair =
        (u.toBoolPair.1 && v.toBoolPair.1, u.toBoolPair.2 && v.toBoolPair.2) ∧
      (u.supKnowledge v).toBoolPair =
        (u.toBoolPair.1 || v.toBoolPair.1, u.toBoolPair.2 || v.toBoolPair.2) ∧
      (u.infTruth v).toBoolPair =
        (u.toBoolPair.1 && v.toBoolPair.1, u.toBoolPair.2 || v.toBoolPair.2) ∧
      (u.supTruth v).toBoolPair =
        (u.toBoolPair.1 || v.toBoolPair.1, u.toBoolPair.2 && v.toBoolPair.2)) := by
  refine ⟨fun x y ↦ ⟨OrderIso.map_inf _ x y, OrderIso.map_sup _ x y⟩,
    fun x y ↦ ⟨OrderIso.map_inf _ x y, OrderIso.map_sup _ x y⟩, fun u v ↦ ?_⟩
  simp [BelnapFour.infKnowledge, BelnapFour.supKnowledge, BelnapFour.infTruth,
    BelnapFour.supTruth, BelnapFour.toBoolPair_ofBoolPair]

/-- Four-valued modality pair `(□_E P, □_E Pᶜ)` mapped into `BelnapFour` (Vol. I Eq. 0.4). -/
noncomputable def epistemicStatus (R : U → Ω → Prop) (E : Set U) (P : Set Ω) : BelnapFour := by
  classical
  exact BelnapFour.ofBoolPair (decide (boxEv R E P), decide (boxEv R E Pᶜ))

/-- Adding evidence `E₁ ⊆ E₂` shrinks `W(E₂) ⊆ W(E₁)` and is **monotone in the knowledge order `≤_k`**. -/
theorem epistemicStatus_monotone_knowledge (R : U → Ω → Prop) {E₁ E₂ : Set U}
    (hE : E₁ ⊆ E₂) (P : Set Ω) :
    BelnapFour.leKnowledge (epistemicStatus R E₁ P) (epistemicStatus R E₂ P) := by
  classical
  have hW : worldFiber R E₂ ⊆ worldFiber R E₁ := fun _ hω u hu ↦ hω u (hE hu)
  unfold BelnapFour.leKnowledge epistemicStatus boxEv
  rw [BelnapFour.toBoolPair_ofBoolPair, BelnapFour.toBoolPair_ofBoolPair]
  constructor
  · by_cases h : worldFiber R E₁ ⊆ P
    · simp [decide_eq_true h, decide_eq_true (Set.Subset.trans hW h)]
    · simp [decide_eq_false h]
  · by_cases h : worldFiber R E₁ ⊆ Pᶜ
    · simp [decide_eq_true h, decide_eq_true (Set.Subset.trans hW h)]
    · simp [decide_eq_false h]

/-- Conflict-gated issuance `(T, F)` holds iff `∅ ≠ W(E) ⊆ P` (Vol. I §0.3(1)). -/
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
    exact hnotc (hemp ▸ Set.empty_subset _)
  · rintro ⟨⟨ω, hω⟩, hsub⟩
    have hnotc : ¬ (worldFiber R E ⊆ Pᶜ) := fun hc ↦ (hc hω) (hsub hω)
    rw [decide_eq_true hsub, decide_eq_false hnotc]
    rfl

/-- Sound refutation `(F, T)` holds iff `∅ ≠ W(E) ⊆ Pᶜ`. -/
theorem epistemicStatus_eq_soundRefutation_iff (R : U → Ω → Prop) (E : Set U) (P : Set Ω) :
    epistemicStatus R E P = .soundRefutation ↔
      (worldFiber R E).Nonempty ∧ worldFiber R E ⊆ Pᶜ := by
  classical
  unfold epistemicStatus boxEv
  constructor
  · intro h
    have hp := congrArg BelnapFour.toBoolPair h
    rw [BelnapFour.toBoolPair_ofBoolPair] at hp
    simp only [BelnapFour.toBoolPair, Prod.mk.injEq, decide_eq_true_eq,
      decide_eq_false_iff_not] at hp
    rcases hp with ⟨hnotp, hsubc⟩
    refine ⟨?_, hsubc⟩
    by_contra hemp
    rw [Set.not_nonempty_iff_eq_empty] at hemp
    exact hnotp (hemp ▸ Set.empty_subset _)
  · rintro ⟨⟨ω, hω⟩, hsubc⟩
    have hnotp : ¬ (worldFiber R E ⊆ P) := fun hp ↦ (hsubc hω) (hp hω)
    rw [decide_eq_false hnotp, decide_eq_true hsubc]
    rfl

/-- Conflict status `(T, T)` holds iff `W(E) = ∅`. -/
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
    exact fun hω ↦ (hsubc hω) (hsub hω)
  · intro hemp
    rw [decide_eq_true (hemp ▸ Set.empty_subset P), decide_eq_true (hemp ▸ Set.empty_subset Pᶜ)]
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

/-- Monotone soundness chain: acquisition faithfulness + `I-Faith` + entailment implies `ω_true ∈ P`. -/
theorem faithful_chain_soundness {ω_true : Ω} {W_sys W_ev P : Set Ω}
    (h_acq : ω_true ∈ W_sys) (h_ifaith : W_sys ⊆ W_ev) (h_entail : W_ev ⊆ P) :
    ω_true ∈ P :=
  h_entail (h_ifaith h_acq)

/-- Atomic concretization retains possible coordinate values, not their joint correlations. -/
def atomicEnvelope {ι : Type*} (W : Set (ι → Bool)) : Set (ι → Bool) :=
  {w | ∀ i, w i ∈ (fun v ↦ v i) '' W}

theorem semantic_carrier_subset_atomic_envelope {ι : Type*} (W : Set (ι → Bool)) :
    W ⊆ atomicEnvelope W :=
  fun w hw _i ↦ ⟨w, hw, rfl⟩

/-- Concrete Boolean values permitted by a terminal Eq. (0.4) status. -/
def gammaAtom : BelnapFour → Set Bool
  | .soundEntailment => {true}
  | .soundRefutation => {false}
  | .underdetermined => Set.univ
  | .conflict => ∅

/-- Sound outer envelope explicitly through `γ_atom(𝒱_W(P_i))`, rather than merely
through an unrelated abstract marginal table. -/
theorem semantic_carrier_subset_belnap_outer_envelope {ι : Type*} (W : Set (ι → Bool)) :
    W ⊆ {w | ∀ i, w i ∈ gammaAtom
      (epistemicStatus (fun (_ : Unit) v ↦ v ∈ W) {()} {v | v i = true})} := by
  intro w hw i
  have hfiber : worldFiber (fun (_ : Unit) v ↦ v ∈ W) {()} = W := by
    ext v
    simp [worldFiber]
  generalize hs : epistemicStatus (fun (_ : Unit) v ↦ v ∈ W) {()} {v | v i = true} = s
  cases s with
  | soundEntailment =>
    have h := (epistemicStatus_eq_soundEntailment_iff _ _ _).mp hs
    rw [hfiber] at h
    exact h.2 hw
  | soundRefutation =>
    have h := (epistemicStatus_eq_soundRefutation_iff _ _ _).mp hs
    rw [hfiber] at h
    have hn : w i ≠ true := h.2 hw
    simpa [gammaAtom] using Bool.eq_false_of_not_eq_true hn
  | underdetermined => trivial
  | conflict =>
    have h := (epistemicStatus_eq_conflict_iff _ _ _).mp hs
    rw [hfiber] at h
    exact (h ▸ hw : w ∈ (∅ : Set (ι → Bool))).elim

/-- The two correlated two-bit carriers in §0.3(1), C79(b). -/
def anticorrelatedWorlds : Set (Bool × Bool) := {(true, false), (false, true)}
def correlatedWorlds : Set (Bool × Bool) := {(false, false), (true, true)}

/-- Exact outcome sets: identical atomic marginals, different compound disjunctions.
`{false,true}` is contingency (sometimes called "Both" in a powerset carrier), NOT the
Belnap empty-fiber `conflict` constructor. Eq. (0.4) classifies it as `underdetermined`. -/
theorem semantic_carrier_not_determined_by_atomic_outcomes :
    Prod.fst '' anticorrelatedWorlds = {false, true} ∧
    Prod.snd '' anticorrelatedWorlds = {false, true} ∧
    Prod.fst '' correlatedWorlds = {false, true} ∧
    Prod.snd '' correlatedWorlds = {false, true} ∧
    (fun w : Bool × Bool ↦ w.1 || w.2) '' anticorrelatedWorlds = {true} ∧
    (fun w : Bool × Bool ↦ w.1 || w.2) '' correlatedWorlds = {false, true} := by
  simp [anticorrelatedWorlds, correlatedWorlds, Set.image_insert_eq,
    Set.image_singleton, Set.pair_comm]

/-- The same atomic FOUR₂ assignment cannot determine a compound FOUR₂ assignment. -/
theorem semantic_carrier_not_belnap_homomorphism :
    let R : Set (Bool × Bool) → Unit → Bool × Bool → Prop := fun W _ w ↦ w ∈ W
    (∀ P ∈ ({ {w | w.1 = true}, {w | w.2 = true} } : Set (Set (Bool × Bool))),
      epistemicStatus (R anticorrelatedWorlds) {()} P = .underdetermined ∧
      epistemicStatus (R correlatedWorlds) {()} P = .underdetermined) ∧
    epistemicStatus (R anticorrelatedWorlds) {()} {w | w.1 || w.2 = true} =
      .soundEntailment ∧
    epistemicStatus (R correlatedWorlds) {()} {w | w.1 || w.2 = true} =
      .underdetermined := by
  dsimp only
  have hfiber (W : Set (Bool × Bool)) :
      worldFiber (fun (_ : Unit) w ↦ w ∈ W) {()} = W := by
    ext w
    simp [worldFiber]
  refine ⟨?_, ?_, ?_⟩
  · intro P hP
    rcases hP with rfl | rfl <;>
      rw [epistemicStatus_eq_underdetermined_iff,
        epistemicStatus_eq_underdetermined_iff, hfiber, hfiber]
    · exact ⟨⟨⟨(true, false), by simp [anticorrelatedWorlds], rfl⟩,
        ⟨(false, true), by simp [anticorrelatedWorlds], by decide⟩⟩,
        ⟨⟨(true, true), by simp [correlatedWorlds], rfl⟩,
        ⟨(false, false), by simp [correlatedWorlds], by decide⟩⟩⟩
    · exact ⟨⟨⟨(false, true), by simp [anticorrelatedWorlds], rfl⟩,
        ⟨(true, false), by simp [anticorrelatedWorlds], by decide⟩⟩,
        ⟨⟨(true, true), by simp [correlatedWorlds], rfl⟩,
        ⟨(false, false), by simp [correlatedWorlds], by decide⟩⟩⟩
  · rw [epistemicStatus_eq_soundEntailment_iff, hfiber]
    refine ⟨⟨(true, false), by simp [anticorrelatedWorlds]⟩, ?_⟩
    rintro w (rfl | rfl) <;> rfl
  · rw [epistemicStatus_eq_underdetermined_iff, hfiber]
    exact ⟨⟨(true, true), by simp [correlatedWorlds], rfl⟩,
      ⟨(false, false), by simp [correlatedWorlds], by decide⟩⟩

end GaloisAndBelnap

/-! ## Proposition E1: Conservative Completion-Domain Outer Envelope and LFP Sandwich -/

section PropositionE1

/-- Proposition E1(1): Conservative completion-domain and answer outer envelope (Vol. I Eq. 1.5). -/
theorem propE1_outer_envelope_soundness {X Y : Type*}
    {x_true : X} {C_D γ_abs : Set X} {A : X → Y} {A_hat : Set Y}
    (h_true : x_true ∈ C_D) (h_sub : C_D ⊆ γ_abs) (h_img : A '' γ_abs ⊆ A_hat) :
    A x_true ∈ A_hat :=
  h_img ⟨x_true, h_sub h_true, rfl⟩

/-- Proposition E1(1), singleton specialization: when `A_hat = {y}`, the payload completion domain
uniquely entails `y` (`A '' C_D = {y}`). -/
theorem propE1_singleton_envelope_unique {X Y : Type*}
    {x_true : X} {C_D γ_abs : Set X} {A : X → Y} {y : Y}
    (h_true : x_true ∈ C_D) (h_sub : C_D ⊆ γ_abs) (h_img : A '' γ_abs ⊆ {y}) :
    A '' C_D = {y} ∧ A x_true = y := by
  have hy : A x_true = y := Set.mem_singleton_iff.mp
    (propE1_outer_envelope_soundness h_true h_sub h_img)
  refine ⟨Set.Subset.antisymm ?_ ?_, hy⟩
  · exact Set.Subset.trans (Set.image_mono h_sub) h_img
  · rw [Set.singleton_subset_iff]
    exact ⟨x_true, h_true, hy⟩

/-- Proposition E1(1), payload vs private-state boundary witness: if private internal summary `γ_abs`
uses undelivered observations so `C_D ⊆ γ_abs` fails, `A '' γ_abs = {y}` does NOT imply `A '' C_D = {y}`. -/
theorem propE1_private_state_without_containment_unsound :
    ∃ (C_D γ_abs : Set Bool) (y : Bool),
      γ_abs.Nonempty ∧ id '' γ_abs = {y} ∧ ¬ (id '' C_D ⊆ {y}) := by
  refine ⟨Set.univ, {false}, false, Set.singleton_nonempty false, Set.image_id {false}, ?_⟩
  rw [Set.image_id]
  intro h
  have ht : true ∈ ({false} : Set Bool) := h (Set.mem_univ true)
  exact Bool.noConfusion (Set.mem_singleton_iff.mp ht)

/-- Grounded bottleneck hyperedge `prem xrightarrow{cap} head` on state space `Z` and lattice `α`. -/
structure HyperRule (Z α : Type*) where
  prem : Finset Z
  head : Z
  cap  : α

/-- Monotone bottleneck hypergraph derivation system on `[CompleteLattice α]`. -/
structure HyperSystem (Z α : Type*) where
  seed  : Z → α
  rules : List (HyperRule Z α)

/-- One-step synchronous bottleneck evaluation `Φ(v)(z) = seed(z) ⊔ ⨆_{r ∈ rules, r.head = z} (cap_r ⊓ ⨅_{u ∈ prem_r} v(u))`. -/
def HyperSystem.eval {Z α : Type*} [CompleteLattice α] (sys : HyperSystem Z α)
    (v : Z → α) (z : Z) : α :=
  sys.seed z ⊔ ⨆ r ∈ sys.rules, ⨆ (_ : r.head = z), (r.cap ⊓ ⨅ u ∈ r.prem, v u)

/-- Bundled monotone operator `Φ : (Z → α) →o (Z → α)` of `HyperSystem`. -/
def HyperSystem.toOrderHom {Z α : Type*} [CompleteLattice α] (sys : HyperSystem Z α) :
    (Z → α) →o (Z → α) where
  toFun := sys.eval
  monotone' _ _ hv z := by
    refine sup_le_sup le_rfl ?_
    refine iSup₂_mono fun r _ ↦ iSup_mono fun _ ↦ inf_le_inf_left r.cap ?_
    exact iInf₂_mono fun u _ ↦ hv u

/-- Explicit finite well-founded acyclic derivation tree over `sys : HyperSystem Z α`
(Vol. I §1.2, Prop E1(2); Vol. III §I.1). Rule firing evaluates actual derived premise trees
`(sub u hu).val`, so under-reporting an intermediate node `L(p) = ⊥` in a candidate lower bound `L`
never rejects a valid finite derivation. -/
inductive DerivTree {Z α : Type*} (sys : HyperSystem Z α) : Z → Type _
  | bot (z : Z) : DerivTree sys z
  | seed (z : Z) : DerivTree sys z
  | join {z : Z} (left right : DerivTree sys z) : DerivTree sys z
  | rule (r : HyperRule Z α) (hr : r ∈ sys.rules)
      (sub : ∀ u ∈ r.prem, DerivTree sys u) : DerivTree sys r.head

/-- Actual lattice value derived at the root of finite acyclic derivation tree `t`. -/
def DerivTree.val {Z α : Type*} [CompleteLattice α] {sys : HyperSystem Z α} :
    {z : Z} → DerivTree sys z → α
  | _, .bot _ => ⊥
  | _, .seed z => sys.seed z
  | _, .join t₁ t₂ => t₁.val ⊔ t₂.val
  | _, .rule r _ sub => r.cap ⊓ ⨅ u, ⨅ (hu : u ∈ r.prem), (sub u hu).val

/-- Every finite acyclic derivation tree certifies a value bounded by `OrderHom.lfp sys.toOrderHom`. -/
theorem DerivTree.val_le_lfp {Z α : Type*} [CompleteLattice α] {sys : HyperSystem Z α}
    {z : Z} (t : DerivTree sys z) :
    t.val ≤ OrderHom.lfp sys.toOrderHom z := by
  induction t with
  | bot _ => exact bot_le
  | seed z =>
    have hfp : sys.toOrderHom (OrderHom.lfp sys.toOrderHom) = OrderHom.lfp sys.toOrderHom :=
      OrderHom.map_lfp sys.toOrderHom
    rw [← hfp]
    exact le_sup_left
  | join _ _ ih₁ ih₂ => exact sup_le ih₁ ih₂
  | rule r hr _ ih =>
    have hfp : sys.toOrderHom (OrderHom.lfp sys.toOrderHom) = OrderHom.lfp sys.toOrderHom :=
      OrderHom.map_lfp sys.toOrderHom
    rw [← hfp]
    have hprem : (⨅ u, ⨅ (hu : u ∈ r.prem), _) ≤ ⨅ u ∈ r.prem, OrderHom.lfp sys.toOrderHom u :=
      iInf_mono fun u ↦ iInf_mono fun hu ↦ ih u hu
    have hrule := inf_le_inf_left r.cap hprem
    have hiSup : r.cap ⊓ (⨅ u ∈ r.prem, OrderHom.lfp sys.toOrderHom u) ≤
        ⨆ r' ∈ sys.rules, ⨆ (_ : r'.head = r.head),
          (r'.cap ⊓ ⨅ u ∈ r'.prem, OrderHom.lfp sys.toOrderHom u) :=
      le_iSup₂_of_le r hr (le_iSup_of_le rfl le_rfl)
    exact le_trans hrule (le_trans hiSup le_sup_right)

/-- Rank-grounded acyclic witness valuation `L'` (where every node is bounded by `sys.seed` or by
an incoming rule evaluated on the derived witness valuation `L'` at strictly lower rank). -/
def WellFoundedWitness {Z α : Type*} [CompleteLattice α]
    (sys : HyperSystem Z α) (L' : Z → α) : Prop :=
  ∃ rk : Z → ℕ, ∀ z : Z,
    L' z ≤ sys.seed z ∨
      ∃ r ∈ sys.rules, r.head = z ∧ (∀ u ∈ r.prem, rk u < rk z) ∧
        L' z ≤ r.cap ⊓ ⨅ u ∈ r.prem, L' u

/-- Candidate lower-bound valuation `L` is well-founded supported if every coordinate `L z` is
witnessed by an explicit finite acyclic derivation tree `t : DerivTree sys z` (`L z ≤ t.val`). -/
def WellFoundedSupported {Z α : Type*} [CompleteLattice α]
    (sys : HyperSystem Z α) (L : Z → α) : Prop :=
  ∀ z : Z, ∃ t : DerivTree sys z, L z ≤ t.val

/-- Every lifted rank-grounded witness `L' ≥ L` constructs explicit finite acyclic derivation trees,
establishing `WellFoundedSupported sys L`. -/
theorem wellFoundedSupported_of_lifted_witness {Z α : Type*} [CompleteLattice α]
    {sys : HyperSystem Z α} {L L' : Z → α}
    (hLL' : L ≤ L') (hw : WellFoundedWitness sys L') :
    WellFoundedSupported sys L := by
  rcases hw with ⟨rk, hsupp⟩
  have htree : ∀ n : ℕ, ∀ z : Z, rk z = n → ∃ t : DerivTree sys z, L' z ≤ t.val := by
    intro n
    induction n using Nat.strong_induction_on with
    | ind n ih =>
      intro z hrz
      rcases hsupp z with hseed | ⟨r, hr_mem, hr_head, hr_rk, hr_val⟩
      · exact ⟨.seed z, hseed⟩
      · subst hr_head
        have hex : ∀ u (hu : u ∈ r.prem), ∃ t : DerivTree sys u, L' u ≤ t.val :=
          fun u hu ↦ ih (rk u) (hrz ▸ hr_rk u hu) u rfl
        let sub : ∀ u ∈ r.prem, DerivTree sys u := fun u hu ↦ Classical.choose (hex u hu)
        refine ⟨.rule r hr_mem sub, le_trans hr_val (inf_le_inf_left r.cap ?_)⟩
        exact iInf_mono fun u ↦ iInf_mono fun hu ↦ Classical.choose_spec (hex u hu)
  intro z
  rcases htree (rk z) z rfl with ⟨t, ht⟩
  exact ⟨t, le_trans (hLL' z) ht⟩

theorem wellFoundedSupported_le_lfp {Z α : Type*} [CompleteLattice α]
    {sys : HyperSystem Z α} {L : Z → α} (hwf : WellFoundedSupported sys L) :
    L ≤ OrderHom.lfp sys.toOrderHom := by
  intro z
  rcases hwf z with ⟨t, ht⟩
  exact le_trans ht t.val_le_lfp

/-- Proposition E1(2): Bidirectional fixed-point sandwich `L_fp ≤ μΦ ≤ U_fp` on a complete lattice. -/
theorem propE1_lfp_sandwich {Z α : Type*} [CompleteLattice α]
    (sys : HyperSystem Z α) {L U : Z → α}
    (hL : WellFoundedSupported sys L) (hU : sys.toOrderHom U ≤ U) :
    L ≤ OrderHom.lfp sys.toOrderHom ∧ OrderHom.lfp sys.toOrderHom ≤ U :=
  ⟨wellFoundedSupported_le_lfp hL, OrderHom.lfp_le sys.toOrderHom hU⟩

/-- Under-reported intermediate node acceptance (Astra P1 regression check for Prop E1(2)):
In the Boolean Horn system (`Prop`) with seed `p` (`false`), rule `p → q` (`false → true`), and
candidate lower bound `L(p) = False, L(q) = True` (`L(p) = 0, L(q) = 1`), `L` is accepted by
`WellFoundedSupported` (both directly via `DerivTree` and via lifted witness `L' = (True, True) ≥ L`)
and satisfies `L ≤ lfp Φ`, even though evaluating rule premises directly on the un-lifted `L`
fails at `q`. -/
theorem propE1_underreported_intermediate_supported :
    let sys : HyperSystem Bool Prop := {
      seed := fun b ↦ if b = false then True else False
      rules := [{ prem := {false}, head := true, cap := True }]
    }
    let L : Bool → Prop := fun b ↦ if b = true then True else False
    let L' : Bool → Prop := fun _ ↦ True
    L ≤ L' ∧
      WellFoundedWitness sys L' ∧
      WellFoundedSupported sys L ∧
      L ≤ OrderHom.lfp sys.toOrderHom ∧
      ¬ (L true ≤ sys.seed true ∨
        ∃ r ∈ sys.rules, r.head = true ∧ L true ≤ r.cap ⊓ ⨅ u ∈ r.prem, L u) := by
  intro sys L L'
  have hLL' : L ≤ L' := fun _ _ ↦ trivial
  have hw : WellFoundedWitness sys L' := by
    refine ⟨fun b ↦ if b then 1 else 0, fun b ↦ ?_⟩
    cases b
    · left; exact fun _ ↦ trivial
    · right
      refine ⟨{ prem := {false}, head := true, cap := True }, by simp [sys], rfl, ?_, ?_⟩
      · intro u hu
        rcases Finset.mem_singleton.mp hu with rfl
        decide
      · simp [L']
  have hwf : WellFoundedSupported sys L := wellFoundedSupported_of_lifted_witness hLL' hw
  refine ⟨hLL', hw, hwf, wellFoundedSupported_le_lfp hwf, ?_⟩
  rintro (hseed | ⟨r, hr_mem, _, hval⟩)
  · exact hseed trivial
  · simp only [sys, List.mem_singleton] at hr_mem
    subst hr_mem
    have hf : False := (le_trans hval (le_trans inf_le_right
      (iInf₂_le false (Finset.mem_singleton_self false)))) trivial
    exact hf

/-- Proposition E1(2), monotone operator drift directionality:
downward drift `Φ' ≤ Φ` preserves post-fixed upper bounds; upward drift `Φ ≤ Φ'` preserves
well-founded lower bounds through `μΦ ≤ μΦ'`. -/
theorem propE1_drift_directionality {α : Type*} [CompleteLattice α]
    {Φ Φ' : α →o α} {L U : α}
    (hL : L ≤ OrderHom.lfp Φ) (hU : Φ U ≤ U) :
    (Φ' ≤ Φ → OrderHom.lfp Φ' ≤ U) ∧ (Φ ≤ Φ' → L ≤ OrderHom.lfp Φ') := by
  constructor
  · intro hle
    exact OrderHom.lfp_le Φ' (le_trans (hle U) hU)
  · intro hle
    exact le_trans hL (OrderHom.lfp.monotone hle)

/-- Pre-retraction system for **Counterexample C34** (Vol. IV §3): external seed on `p` (`false`)
plus mutual cycle `p → q` and `q → p`. -/
def c34SysBefore : HyperSystem Bool Prop where
  seed b := if b = false then True else False
  rules := [
    { prem := {false}, head := true, cap := True },
    { prem := {true}, head := false, cap := True }
  ]

/-- Post-retraction system for **Counterexample C34**: external seed on `p` is retracted, leaving
only the mutual cycle `p ↔ q`. -/
def c34SysAfter : HyperSystem Bool Prop where
  seed _ := False
  rules := [
    { prem := {false}, head := true, cap := True },
    { prem := {true}, head := false, cap := True }
  ]

/-- Counterexample C34 (post-retraction core): A 2-node mutual cycle `false ↔ true` with retracted
seeds (`seed = False`) admits a pre-fixed point `L = (True, True)` (`L ≤ Φ'(L)`) that strictly
exceeds `μΦ' = (False, False)`, demonstrating why `L ≤ Φ'(L)` without well-founded acyclic grounding
cannot certify a lower bound. -/
theorem c34_cycle_prefixed_exceeds_lfp :
    let sys := c34SysAfter
    let L : Bool → Prop := fun _ ↦ True
    L ≤ sys.toOrderHom L ∧ OrderHom.lfp sys.toOrderHom = (fun _ ↦ False) ∧
      ¬ (L ≤ OrderHom.lfp sys.toOrderHom) := by
  intro sys L
  let r₀ : HyperRule Bool Prop := { prem := {true}, head := false, cap := True }
  let r₁ : HyperRule Bool Prop := { prem := {false}, head := true, cap := True }
  have hpre : L ≤ sys.toOrderHom L := by
    intro b
    change True ≤ sys.eval L b
    cases b
    · have h0 : True ≤ r₀.cap ⊓ ⨅ u ∈ r₀.prem, L u := by simp [r₀, L]
      have h1 : r₀.cap ⊓ (⨅ u ∈ r₀.prem, L u) ≤
          ⨆ (_ : r₀.head = false), (r₀.cap ⊓ ⨅ u ∈ r₀.prem, L u) :=
        le_iSup_of_le (rfl : r₀.head = false) le_rfl
      have h2 : (⨆ (_ : r₀.head = false), (r₀.cap ⊓ ⨅ u ∈ r₀.prem, L u)) ≤
          ⨆ r ∈ sys.rules, ⨆ (_ : r.head = false), (r.cap ⊓ ⨅ u ∈ r.prem, L u) :=
        le_iSup₂_of_le r₀ (by simp [sys, c34SysAfter, r₀]) le_rfl
      exact le_trans h0 (le_trans h1 (le_trans h2 le_sup_right))
    · have h0 : True ≤ r₁.cap ⊓ ⨅ u ∈ r₁.prem, L u := by simp [r₁, L]
      have h1 : r₁.cap ⊓ (⨅ u ∈ r₁.prem, L u) ≤
          ⨆ (_ : r₁.head = true), (r₁.cap ⊓ ⨅ u ∈ r₁.prem, L u) :=
        le_iSup_of_le (rfl : r₁.head = true) le_rfl
      have h2 : (⨆ (_ : r₁.head = true), (r₁.cap ⊓ ⨅ u ∈ r₁.prem, L u)) ≤
          ⨆ r ∈ sys.rules, ⨆ (_ : r.head = true), (r.cap ⊓ ⨅ u ∈ r.prem, L u) :=
        le_iSup₂_of_le r₁ (by simp [sys, c34SysAfter, r₁]) le_rfl
      exact le_trans h0 (le_trans h1 (le_trans h2 le_sup_right))
  have hpost_bot : sys.toOrderHom (fun _ ↦ False) ≤ (fun _ ↦ False) := by
    intro b
    change sys.eval (fun _ ↦ False) b ≤ False
    refine sup_le le_rfl ?_
    refine iSup₂_le fun r hr ↦ iSup_le fun _ ↦ ?_
    simp only [sys, c34SysAfter, List.mem_cons, List.not_mem_nil, or_false] at hr
    rcases hr with rfl | rfl
    · exact le_trans inf_le_right (iInf₂_le false (Finset.mem_singleton_self false))
    · exact le_trans inf_le_right (iInf₂_le true (Finset.mem_singleton_self true))
  have hlfp_le : OrderHom.lfp sys.toOrderHom ≤ (fun _ ↦ False) :=
    OrderHom.lfp_le sys.toOrderHom hpost_bot
  have hlfp_eq : OrderHom.lfp sys.toOrderHom = (fun _ ↦ False) := by
    funext b
    exact propext ⟨hlfp_le b, False.elim⟩
  refine ⟨hpre, hlfp_eq, ?_⟩
  rw [hlfp_eq]
  intro hbad
  exact hbad false trivial

/-- Full Before-and-After Seed Retraction Pair for **Counterexample C34** (Vol. IV §3):
1. Before retraction (`c34SysBefore`), `L = {p, q}` IS well-founded supported (via acyclic tree
   `seed(p) ⊢ q`) and equals `lfp Φ = {p, q}`.
2. Retracting external seed `p` yields downward operator drift `Φ' ≤ Φ` (`c34SysAfter`): the old
   valuation `L = {p, q}` STILL satisfies `Φ'(L) = L` (`L ≤ Φ'(L)`), yet `lfp Φ' = ∅`, `L` loses
   `WellFoundedSupported`, and `¬ (L ≤ lfp Φ')`. -/
theorem c34_before_after_seed_retraction :
    let L : Bool → Prop := fun _ ↦ True
    WellFoundedSupported c34SysBefore L ∧
      OrderHom.lfp c34SysBefore.toOrderHom = L ∧
      c34SysAfter.toOrderHom ≤ c34SysBefore.toOrderHom ∧
      c34SysAfter.toOrderHom L = L ∧
      OrderHom.lfp c34SysAfter.toOrderHom = (fun _ ↦ False) ∧
      ¬ WellFoundedSupported c34SysAfter L ∧
      ¬ (L ≤ OrderHom.lfp c34SysAfter.toOrderHom) := by
  intro L
  have hwf_before : WellFoundedSupported c34SysBefore L := by
    intro b
    cases b
    · exact ⟨.seed false, by simp [L, c34SysBefore, DerivTree.val]⟩
    · let r₁ : HyperRule Bool Prop := { prem := {false}, head := true, cap := True }
      have hr₁ : r₁ ∈ c34SysBefore.rules := by simp [c34SysBefore, r₁]
      refine ⟨.rule r₁ hr₁ (fun u _ ↦ .seed u), ?_⟩
      simp only [L, DerivTree.val, r₁]
      refine le_inf le_rfl (le_iInf fun u ↦ le_iInf fun hu ↦ ?_)
      rcases Finset.mem_singleton.mp hu with rfl
      simp [c34SysBefore]
  have hlfp_before : OrderHom.lfp c34SysBefore.toOrderHom = L := by
    have hle := wellFoundedSupported_le_lfp hwf_before
    funext b
    exact propext ⟨fun _ ↦ trivial, hle b⟩
  have hdrift : c34SysAfter.toOrderHom ≤ c34SysBefore.toOrderHom := by
    intro v b
    refine sup_le_sup ?_ le_rfl
    change False ≤ c34SysBefore.seed b
    exact False.elim
  have hafter := c34_cycle_prefixed_exceeds_lfp
  have hfix_after : c34SysAfter.toOrderHom L = L := by
    funext b
    exact propext ⟨fun _ ↦ trivial, hafter.1 b⟩
  have hnot_wf_after : ¬ WellFoundedSupported c34SysAfter L :=
    fun hwf ↦ hafter.2.2 (wellFoundedSupported_le_lfp hwf)
  exact ⟨hwf_before, hlfp_before, hdrift, hfix_after, hafter.2.1, hnot_wf_after, hafter.2.2⟩

end PropositionE1

/-! ## Proposition E2: Certificate Local Non-Interference Reuse, Claim Semantics, and C33 -/

section PropositionE2

/-- Well-founded derivation DAG / formula certificate over semantic key space `K` and values `Val`.
Leaves bind positive source premises as well as scope/inventory closure keys. -/
inductive CertDAG (K Val : Type*) : Type _
  | leaf (key : K) (check : Val → Bool) : CertDAG K Val
  | conj (ruleKey : K) (ruleCheck : Val → Bool) (children : List (CertDAG K Val)) : CertDAG K Val
  | disj (ruleKey : K) (ruleCheck : Val → Bool) (children : List (CertDAG K Val)) : CertDAG K Val

/-- Complete semantic dependency footprint `Dep(c)` including rule, positive, and scope closure keys. -/
def CertDAG.dep {K Val : Type*} [DecidableEq K] : CertDAG K Val → Finset K
  | .leaf k _ => {k}
  | .conj rk _ cs => insert rk (cs.foldr (fun c acc ↦ c.dep ∪ acc) ∅)
  | .disj rk _ cs => insert rk (cs.foldr (fun c acc ↦ c.dep ∪ acc) ∅)

/-- Semantic evaluation of certificate `c` under versioned key valuation `V : K → Val`. -/
def CertDAG.eval {K Val : Type*} (V : K → Val) : CertDAG K Val → Bool
  | .leaf k chk => chk (V k)
  | .conj rk rchk cs => rchk (V rk) && cs.foldr (fun c acc ↦ c.eval V && acc) true
  | .disj rk rchk cs => rchk (V rk) && cs.foldr (fun c acc ↦ c.eval V || acc) false

mutual
  theorem eval_eq_of_agree_on_dep {K Val : Type*} [DecidableEq K]
      (c : CertDAG K Val) {V₁ V₂ : K → Val}
      (hagree : ∀ k ∈ c.dep, V₁ k = V₂ k) :
      c.eval V₁ = c.eval V₂ := by
    match c with
    | .leaf k chk =>
      simp only [CertDAG.dep] at hagree
      simp only [CertDAG.eval]
      rw [hagree k (Finset.mem_singleton_self k)]
    | .conj rk rchk cs =>
      simp only [CertDAG.dep] at hagree
      simp only [CertDAG.eval]
      rw [hagree rk (Finset.mem_insert_self rk _)]
      congr 1
      exact evalListConj_eq cs fun k hk ↦ hagree k (Finset.mem_insert_of_mem hk)
    | .disj rk rchk cs =>
      simp only [CertDAG.dep] at hagree
      simp only [CertDAG.eval]
      rw [hagree rk (Finset.mem_insert_self rk _)]
      congr 1
      exact evalListDisj_eq cs fun k hk ↦ hagree k (Finset.mem_insert_of_mem hk)

  theorem evalListConj_eq {K Val : Type*} [DecidableEq K]
      (cs : List (CertDAG K Val)) {V₁ V₂ : K → Val}
      (hagree : ∀ k ∈ cs.foldr (fun c acc ↦ c.dep ∪ acc) ∅, V₁ k = V₂ k) :
      cs.foldr (fun c acc ↦ c.eval V₁ && acc) true =
        cs.foldr (fun c acc ↦ c.eval V₂ && acc) true := by
    match cs with
    | [] => rfl
    | c :: rest =>
      simp only [List.foldr_cons]
      have hc := eval_eq_of_agree_on_dep c fun k hk ↦
        hagree k (Finset.mem_union_left _ hk)
      have hrest := evalListConj_eq rest fun k hk ↦
        hagree k (Finset.mem_union_right _ hk)
      rw [hc, hrest]

  theorem evalListDisj_eq {K Val : Type*} [DecidableEq K]
      (cs : List (CertDAG K Val)) {V₁ V₂ : K → Val}
      (hagree : ∀ k ∈ cs.foldr (fun c acc ↦ c.dep ∪ acc) ∅, V₁ k = V₂ k) :
      cs.foldr (fun c acc ↦ c.eval V₁ || acc) false =
        cs.foldr (fun c acc ↦ c.eval V₂ || acc) false := by
    match cs with
    | [] => rfl
    | c :: rest =>
      simp only [List.foldr_cons]
      have hc := eval_eq_of_agree_on_dep c fun k hk ↦
        hagree k (Finset.mem_union_left _ hk)
      have hrest := evalListDisj_eq rest fun k hk ↦
        hagree k (Finset.mem_union_right _ hk)
      rw [hc, hrest]
end

/-- Proposition E2 (Vol. I Eq. 1.6): If `Δ` covers all semantic keys that changed between `ν` and `ν'`
and `Disjoint Δ (Dep c)`, then `c`'s semantic validity transfers losslessly to `ν'`. -/
theorem propE2_certificate_noninterference {K Val : Type*} [DecidableEq K]
    (c : CertDAG K Val) {V₁ V₂ : K → Val} {Δ : Finset K}
    (hΔ : ∀ k, V₁ k ≠ V₂ k → k ∈ Δ)
    (hdisj : Disjoint Δ c.dep) :
    c.eval V₁ = c.eval V₂ := by
  apply eval_eq_of_agree_on_dep
  intro k hk
  by_contra hne
  exact Finset.disjoint_left.mp hdisj (hΔ k hne) hk

/-- Versioned world-claim semantics binding `CertDAG` leaf and rule checks to compatible worlds `W`:
`keyWorld k v` is the world constraint asserted by key `k` taking versioned value `v`, while
`leafClaim`, `conjClaim`, and `disjClaim` interpret certificate nodes as world-level claims. -/
structure VersionedCertSemantics (K Val W : Type*) where
  keyWorld : K → Val → Set W
  leafClaim : K → (Val → Bool) → Set W
  conjClaim : K → (Val → Bool) → List (Set W) → Set W
  disjClaim : K → (Val → Bool) → List (Set W) → Set W
  leaf_sound : ∀ k chk v, chk v = true → keyWorld k v ⊆ leafClaim k chk
  conj_sound : ∀ rk rchk v Ps, rchk v = true →
    (keyWorld rk v ∩ {w | ∀ P ∈ Ps, w ∈ P}) ⊆ conjClaim rk rchk Ps
  disj_sound : ∀ rk rchk v Ps, rchk v = true →
    (keyWorld rk v ∩ {w | ∃ P ∈ Ps, w ∈ P}) ⊆ disjClaim rk rchk Ps

mutual
  /-- World-level target claim certified by `c : CertDAG K Val` under `M`. -/
  def CertDAG.claim {K Val W : Type*} (M : VersionedCertSemantics K Val W) :
      CertDAG K Val → Set W
    | .leaf k chk => M.leafClaim k chk
    | .conj rk rchk cs => M.conjClaim rk rchk (CertDAG.claimList M cs)
    | .disj rk rchk cs => M.disjClaim rk rchk (CertDAG.claimList M cs)

  def CertDAG.claimList {K Val W : Type*} (M : VersionedCertSemantics K Val W) :
      List (CertDAG K Val) → List (Set W)
    | [] => []
    | c :: rest => c.claim M :: CertDAG.claimList M rest
end

mutual
  /-- Semantic soundness of `CertDAG`: if versioned world domain `Ω_V` respects `V` on `c.dep` and
  `c.eval V = true`, then `Ω_V ⊆ c.claim M`. -/
  theorem CertDAG.eval_sound {K Val W : Type*} [DecidableEq K]
      (M : VersionedCertSemantics K Val W) (c : CertDAG K Val)
      {V : K → Val} {Ω_V : Set W}
      (hΩ : ∀ k ∈ c.dep, Ω_V ⊆ M.keyWorld k (V k))
      (heval : c.eval V = true) :
      Ω_V ⊆ c.claim M := by
    match c with
    | .leaf k chk =>
      simp only [CertDAG.dep] at hΩ
      simp only [CertDAG.eval, CertDAG.claim] at heval ⊢
      exact Set.Subset.trans (hΩ k (Finset.mem_singleton_self k)) (M.leaf_sound k chk (V k) heval)
    | .conj rk rchk cs =>
      simp only [CertDAG.dep] at hΩ
      simp only [CertDAG.eval, Bool.and_eq_true, CertDAG.claim] at heval ⊢
      have hrk : Ω_V ⊆ M.keyWorld rk (V rk) := hΩ rk (Finset.mem_insert_self rk _)
      have hcs := CertDAG.evalListConj_sound M cs
        (fun k hk ↦ hΩ k (Finset.mem_insert_of_mem hk)) heval.2
      exact fun w hw ↦ M.conj_sound rk rchk (V rk) _ heval.1 ⟨hrk hw, hcs hw⟩
    | .disj rk rchk cs =>
      simp only [CertDAG.dep] at hΩ
      simp only [CertDAG.eval, Bool.and_eq_true, CertDAG.claim] at heval ⊢
      have hrk : Ω_V ⊆ M.keyWorld rk (V rk) := hΩ rk (Finset.mem_insert_self rk _)
      have hcs := CertDAG.evalListDisj_sound M cs
        (fun k hk ↦ hΩ k (Finset.mem_insert_of_mem hk)) heval.2
      exact fun w hw ↦ M.disj_sound rk rchk (V rk) _ heval.1 ⟨hrk hw, hcs hw⟩

  theorem CertDAG.evalListConj_sound {K Val W : Type*} [DecidableEq K]
      (M : VersionedCertSemantics K Val W) (cs : List (CertDAG K Val))
      {V : K → Val} {Ω_V : Set W}
      (hΩ : ∀ k ∈ cs.foldr (fun c acc ↦ c.dep ∪ acc) ∅, Ω_V ⊆ M.keyWorld k (V k))
      (heval : cs.foldr (fun c acc ↦ c.eval V && acc) true = true) :
      Ω_V ⊆ {w | ∀ P ∈ CertDAG.claimList M cs, w ∈ P} := by
    match cs with
    | [] => intro _ _ _ hP; simp [CertDAG.claimList] at hP
    | c :: rest =>
      simp only [List.foldr_cons, Bool.and_eq_true] at heval
      have hc := CertDAG.eval_sound M c (fun k hk ↦ hΩ k (Finset.mem_union_left _ hk)) heval.1
      have hrest := CertDAG.evalListConj_sound M rest
        (fun k hk ↦ hΩ k (Finset.mem_union_right _ hk)) heval.2
      intro w hw P hP
      simp only [CertDAG.claimList, List.mem_cons] at hP
      rcases hP with rfl | htl
      · exact hc hw
      · exact hrest hw P htl

  theorem CertDAG.evalListDisj_sound {K Val W : Type*} [DecidableEq K]
      (M : VersionedCertSemantics K Val W) (cs : List (CertDAG K Val))
      {V : K → Val} {Ω_V : Set W}
      (hΩ : ∀ k ∈ cs.foldr (fun c acc ↦ c.dep ∪ acc) ∅, Ω_V ⊆ M.keyWorld k (V k))
      (heval : cs.foldr (fun c acc ↦ c.eval V || acc) false = true) :
      Ω_V ⊆ {w | ∃ P ∈ CertDAG.claimList M cs, w ∈ P} := by
    match cs with
    | [] => simp at heval
    | c :: rest =>
      simp only [List.foldr_cons, Bool.or_eq_true] at heval
      rcases heval with hc_ev | hrest_ev
      · have hc := CertDAG.eval_sound M c (fun k hk ↦ hΩ k (Finset.mem_union_left _ hk)) hc_ev
        exact fun w hw ↦ ⟨c.claim M, by simp [CertDAG.claimList], hc hw⟩
      · have hrest := CertDAG.evalListDisj_sound M rest
          (fun k hk ↦ hΩ k (Finset.mem_union_right _ hk)) hrest_ev
        intro w hw
        rcases hrest hw with ⟨P, hP, hwP⟩
        exact ⟨P, by simp [CertDAG.claimList, hP], hwP⟩
end

/-- Current-payload physical replay and authorization contract (Vol. III §I.1, Prop E2(2)):
every dependency key in `c.dep` must retain active authorization and be physically replayable from
the currently delivered payload `D`. -/
structure CertReplayAuthContract (K Payload Auth : Type*) where
  authorized : Auth → K → Prop
  spanReplayable : Payload → K → Prop

def CertDAG.ReplayableAuthorized {K Val Payload Auth : Type*} [DecidableEq K]
    (contract : CertReplayAuthContract K Payload Auth)
    (D : Payload) (auth : Auth) (c : CertDAG K Val) : Prop :=
  ∀ k ∈ c.dep, contract.authorized auth k ∧ contract.spanReplayable D k

/-- Full Proposition E2 certificate issuance predicate combining non-conflict, versioned `CertDAG`
evaluation, and current-payload physical replay + authorization. -/
def CertDAG.ValidForIssuance {K Val W Payload Auth : Type*} [DecidableEq K]
    (contract : CertReplayAuthContract K Payload Auth)
    (V : K → Val) (Ω_V : Set W) (D : Payload) (auth : Auth) (c : CertDAG K Val) : Prop :=
  Ω_V.Nonempty ∧ c.eval V = true ∧ c.ReplayableAuthorized contract D auth

/-- Proposition E2(1)–(2) Full Soundness, Semantic Transfer, and Replay/Authorization Gate:
1. If `c` is valid at `V₁` and `Disjoint Δ c.dep` (`Δ` covering `V₁ ≠ V₂`), then once current payload
   `D₂` and authorization `auth₂` satisfy `ReplayableAuthorized`, `c` remains valid at `V₂` and
   soundly entails `Ω_V₂ ⊆ c.claim M`.
2. Conversely, physical span eviction or authorization revocation on `D₂` blocks `ValidForIssuance`
   even when `Δ = ∅` (`V₁ = V₂` and `Disjoint Δ c.dep`). -/
theorem propE2_versioned_soundness_and_replay_gate {K Val W Payload Auth : Type*} [DecidableEq K]
    (M : VersionedCertSemantics K Val W)
    (contract : CertReplayAuthContract K Payload Auth)
    (c : CertDAG K Val) {V₁ V₂ : K → Val} {Δ : Finset K}
    {Ω_V₂ : Set W} {D₂ : Payload} {auth₂ : Auth}
    (heval₁ : c.eval V₁ = true)
    (hΔ : ∀ k, V₁ k ≠ V₂ k → k ∈ Δ)
    (hdisj : Disjoint Δ c.dep)
    (hΩ₂ : ∀ k ∈ c.dep, Ω_V₂ ⊆ M.keyWorld k (V₂ k))
    (hnonempty₂ : Ω_V₂.Nonempty)
    (hreplay₂ : c.ReplayableAuthorized contract D₂ auth₂) :
    c.ValidForIssuance contract V₂ Ω_V₂ D₂ auth₂ ∧ Ω_V₂ ⊆ c.claim M := by
  have heval₂ : c.eval V₂ = true :=
    (propE2_certificate_noninterference c hΔ hdisj).symm.trans heval₁
  exact ⟨⟨hnonempty₂, heval₂, hreplay₂⟩, c.eval_sound M hΩ₂ heval₂⟩

theorem propE2_evicted_span_blocks_issuance_despite_disjoint_delta :
    let contract : CertReplayAuthContract Bool (Finset Bool) Bool := {
      authorized := fun auth _ ↦ auth = true
      spanReplayable := fun D k ↦ k ∈ D
    }
    let V : Bool → Bool := fun _ ↦ true
    let c : CertDAG Bool Bool := .leaf false id
    let Δ : Finset Bool := ∅
    Disjoint Δ c.dep ∧
      c.ValidForIssuance contract V ({true} : Set Bool) {false} true ∧
      ¬ c.ValidForIssuance contract V ({true} : Set Bool) (∅ : Finset Bool) true ∧
      ¬ c.ValidForIssuance contract V ({true} : Set Bool) {false} false := by
  intro contract V c Δ
  refine ⟨Finset.disjoint_empty_left _, ⟨⟨true, rfl⟩, by simp [V, c, CertDAG.eval], ?_⟩, ?_, ?_⟩
  · intro k hk
    simp only [c, CertDAG.dep, Finset.mem_singleton] at hk
    subst hk
    exact ⟨rfl, Finset.mem_singleton_self false⟩
  · rintro ⟨_, _, hrep⟩
    have hm : false ∈ c.dep := by simp [c, CertDAG.dep]
    exact Finset.notMem_empty false (hrep false hm).2
  · rintro ⟨_, _, hrep⟩
    have hm : false ∈ c.dep := by simp [c, CertDAG.dep]
    exact Bool.noConfusion (hrep false hm).1

/-- Counterexample C33 (legacy index form preserved for backward compatibility). -/
theorem c33_missing_scope_key_breaks_count_reuse :
    let V₁ : Fin 4 → ℕ := fun i ↦ if i.val = 0 ∨ i.val = 1 then 1 else if i.val = 2 then 0 else 2
    let V₂ : Fin 4 → ℕ := fun i ↦ if i.val = 0 ∨ i.val = 1 ∨ i.val = 2 then 1 else 3
    let Δ : Finset (Fin 4) := {2, 3}
    let posOnlyDep : Finset (Fin 4) := {0, 1}
    let fullCountCert : CertDAG (Fin 4) ℕ :=
      .conj 3 (· == 2) [.leaf 0 (· == 1), .leaf 1 (· == 1)]
    (∀ k, V₁ k ≠ V₂ k → k ∈ Δ) ∧
      Disjoint Δ posOnlyDep ∧
      ¬ Disjoint Δ fullCountCert.dep ∧
      fullCountCert.eval V₁ = true ∧
      fullCountCert.eval V₂ = false := by
  intro V₁ V₂ Δ posOnlyDep fullCountCert
  refine ⟨?_, by decide, ?_, ?_, ?_⟩
  · intro k hk
    rcases k with ⟨v, hv⟩
    match v, hv with
    | 0, _ => exfalso; exact hk rfl
    | 1, _ => exfalso; exact hk rfl
    | 2, _ => simp [Δ]
    | 3, _ => simp [Δ]
    | n + 4, hv => omega
  · simp [Δ, fullCountCert, CertDAG.dep]
  · simp [V₁, fullCountCert, CertDAG.eval]
  · simp [V₂, fullCountCert, CertDAG.eval]

/-- Explicit record universe `{a, b, c}` for **Counterexample C33** (Vol. IV §3). -/
inductive C33Record : Type
  | a | b | c
  deriving DecidableEq, Repr

/-- Typed semantic keys for **Counterexample C33**: positive record pins vs. scope inventory closure. -/
inductive C33Key : Type
  | pin (r : C33Record) : C33Key
  | scopeClosure        : C33Key
  deriving DecidableEq, Repr

/-- Valuation derived **directly from an actual finite record inventory** `inv : Finset C33Record`:
pin keys evaluate membership `r ∈ inv` (`1` vs `0`), while `scopeClosure` evaluates `inv.card`. -/
def c33InventoryValuation (inv : Finset C33Record) : C33Key → ℕ
  | .pin r => if r ∈ inv then 1 else 0
  | .scopeClosure => inv.card

/-- Counterexample C33 from Actual Finite Record Sets `{a, b}` vs `{a, b, c}` (Vol. IV §3):
- Inventory counts `2` (`inv₁ = {a, b}`) and `3` (`inv₂ = {a, b, c}`) arise directly as `inv.card`.
- Exact-count certificate `exactCountTwoCert` includes `.scopeClosure`, so `Δ = {.pin .c, .scopeClosure}`
  intersects `exactCountTwoCert.dep` and invalidates count `2` when `c` arrives (`inv₂.card = 3`),
  whereas omitting `.scopeClosure` (`{.pin .a, .pin .b}`) misses `Δ`.
- Meanwhile, the positive-only existential certificate `existsACert` ("at least `a` exists") has
  `Disjoint Δ existsACert.dep` and losslessly transfers to `inv₂` by `propE2_certificate_noninterference`. -/
theorem c33_finite_inventory_counts_and_positive_cert_reuse :
    let inv₁ : Finset C33Record := {.a, .b}
    let inv₂ : Finset C33Record := {.a, .b, .c}
    let V₁ := c33InventoryValuation inv₁
    let V₂ := c33InventoryValuation inv₂
    let Δ : Finset C33Key := {.pin .c, .scopeClosure}
    let posPinsOnly : Finset C33Key := {.pin .a, .pin .b}
    let exactCountTwoCert : CertDAG C33Key ℕ :=
      .conj .scopeClosure (· == 2) [.leaf (.pin .a) (· == 1), .leaf (.pin .b) (· == 1)]
    let existsACert : CertDAG C33Key ℕ := .leaf (.pin .a) (· == 1)
    inv₁.card = 2 ∧
      inv₂.card = 3 ∧
      (∀ k : C33Key, V₁ k ≠ V₂ k → k ∈ Δ) ∧
      Disjoint Δ posPinsOnly ∧
      ¬ Disjoint Δ exactCountTwoCert.dep ∧
      exactCountTwoCert.eval V₁ = true ∧
      exactCountTwoCert.eval V₂ = false ∧
      Disjoint Δ existsACert.dep ∧
      existsACert.eval V₁ = true ∧
      existsACert.eval V₂ = true ∧
      C33Record.a ∈ inv₂ := by
  intro inv₁ inv₂ V₁ V₂ Δ posPinsOnly exactCountTwoCert existsACert
  have hΔ : ∀ k : C33Key, V₁ k ≠ V₂ k → k ∈ Δ := by
    intro k hk
    cases k with
    | pin r =>
      cases r
      · exfalso; exact hk (by decide)
      · exfalso; exact hk (by decide)
      · simp [Δ]
    | scopeClosure => simp [Δ]
  have hdisjA : Disjoint Δ existsACert.dep := by simp [Δ, existsACert, CertDAG.dep]
  have hexists₁ : existsACert.eval V₁ = true := by
    simp [V₁, inv₁, existsACert, CertDAG.eval, c33InventoryValuation]
  have hexists₂ : existsACert.eval V₂ = true :=
    (propE2_certificate_noninterference existsACert hΔ hdisjA).symm.trans hexists₁
  have hnot_disj : ¬ Disjoint Δ exactCountTwoCert.dep := by
    simp [Δ, exactCountTwoCert, CertDAG.dep]
  have hev₁ : exactCountTwoCert.eval V₁ = true := by
    simp [V₁, inv₁, exactCountTwoCert, CertDAG.eval, c33InventoryValuation]
  have hev₂ : exactCountTwoCert.eval V₂ = false := by
    simp [V₂, inv₂, exactCountTwoCert, CertDAG.eval, c33InventoryValuation]
  exact ⟨by decide, by decide, hΔ, by decide, hnot_disj, hev₁, hev₂,
    hdisjA, hexists₁, hexists₂, by decide⟩

end PropositionE2

/-! ## Lemma 2.1a & Corollary 1a: Conservative Extension and Open Completion-Domain Invariance -/

section Lemma21aAndCorollary1a

/-- Lemma 2.1a: Attaching a replayable certificate `C` already entailed by `W_D` preserves `W_D`
(`W_D ∩ C = W_D`), and a feasible guard `G` (`(W_D ∩ G).Nonempty`) with constant operator value `v`
on `W_D ∩ G` conservatively entails the guarded implication `G ⇒ (f = v)` across all of `W_D`. -/
theorem lemma2_1a_conservative_extension {W Val : Type*}
    {W_D G : Set W} {f : W → Val} {v : Val}
    (h_feas : (W_D ∩ G).Nonempty)
    (h_const : ∀ w ∈ W_D ∩ G, f w = v) :
    let C := {w : W | w ∈ G → f w = v}
    W_D ∩ C = W_D ∧ (W_D ∩ G).Nonempty ∧ ∀ w ∈ W_D, w ∈ G → f w = v := by
  have hsub : W_D ⊆ {w : W | w ∈ G → f w = v} := fun w hw hg ↦ h_const w ⟨hw, hg⟩
  exact ⟨Set.inter_eq_self_of_subset_left hsub, h_feas, fun w hw hg ↦ h_const w ⟨hw, hg⟩⟩

/-- Lemma 2.1a bound directly to replayable `CertDAG` world claims (Vol. III §B.1):
when `c : CertDAG K Val` is valid for issuance on `(V, W_D, D, auth)`, adjoining `c`'s semantic
constraint `c.claim M` leaves the compatible world domain unchanged (`W_D ∩ c.claim M = W_D`). -/
theorem lemma2_1a_certDAG_extension_preserves_domain {K Val W Payload Auth : Type*} [DecidableEq K]
    (M : VersionedCertSemantics K Val W)
    (contract : CertReplayAuthContract K Payload Auth)
    (c : CertDAG K Val) {V : K → Val} {W_D : Set W} {D : Payload} {auth : Auth}
    (hW : ∀ k ∈ c.dep, W_D ⊆ M.keyWorld k (V k))
    (hvalid : c.ValidForIssuance contract V W_D D auth) :
    W_D ∩ c.claim M = W_D ∧ c.ReplayableAuthorized contract D auth :=
  ⟨Set.inter_eq_self_of_subset_left (c.eval_sound M hW hvalid.2.1), hvalid.2.2⟩

/-- Corollary 1a: Open completion domain `C(D) = C₀ ∩ ⋂_{i ∈ I_acc} Γ_i` (allowing infinite `C₀`).
If every accepted constraint covers `x_true` and unobserved records are not turned into exclusions,
then `x_true ∈ C(D)`, and semantic answer uniqueness holds iff `A '' C(D) = {y}`. -/
theorem cor1a_open_completion_invariance {X Y ι : Type*}
    {C₀ : Set X} {I_acc : Set ι} {Γ : ι → Set X} {x_true : X} {A : X → Y}
    (h₀ : x_true ∈ C₀)
    (h_acc : ∀ i ∈ I_acc, x_true ∈ Γ i) :
    let C_D := C₀ ∩ ⋂ i ∈ I_acc, Γ i
    x_true ∈ C_D ∧ ∀ y : Y, (∀ x ∈ C_D, A x = y) ↔ A '' C_D = {y} := by
  intro C_D
  have hmem : x_true ∈ C_D := ⟨h₀, Set.mem_iInter₂.mpr h_acc⟩
  refine ⟨hmem, fun y ↦ ⟨?_, ?_⟩⟩
  · intro hall
    refine Set.Subset.antisymm ?_ ?_
    · rintro _ ⟨x, hx, rfl⟩
      exact Set.mem_singleton_iff.mpr (hall x hx)
    · rw [Set.singleton_subset_iff]
      exact ⟨x_true, hmem, hall x_true hmem⟩
  · intro himg x hx
    have : A x ∈ ({y} : Set Y) := himg ▸ ⟨x, hx, rfl⟩
    exact Set.mem_singleton_iff.mp this

/-- Corollary 1a, count envelope sandwich: `k` verified distinct witnesses yield `[k, +∞)`,
and combining with an independent upper-bound certificate `count ≤ k` uniquely determines `{k}`,
whereas existence of any completion with `count > k` precludes exact-count issuance. -/
theorem cor1a_count_envelope_and_upper_bound {X : Type*}
    {C_D : Set X} {count : X → ℕ} {x_true : X} {k : ℕ}
    (h_true : x_true ∈ C_D)
    (h_lb : ∀ x ∈ C_D, k ≤ count x) :
    ((∀ x ∈ C_D, count x ≤ k) → count '' C_D = {k}) ∧
      ((∃ x' ∈ C_D, k < count x') → ¬ (count '' C_D).Subsingleton ∨ count x_true > k) := by
  constructor
  · intro h_ub
    refine Set.Subset.antisymm ?_ ?_
    · rintro _ ⟨x, hx, rfl⟩
      exact Set.mem_singleton_iff.mpr (le_antisymm (h_ub x hx) (h_lb x hx))
    · rw [Set.singleton_subset_iff]
      exact ⟨x_true, h_true, le_antisymm (h_ub x_true h_true) (h_lb x_true h_true)⟩
  · rintro ⟨x', hx', hgt⟩
    by_cases htr : count x_true = k
    · left
      intro hsub
      have heq : count x' = count x_true := hsub ⟨x', hx', rfl⟩ ⟨x_true, h_true, rfl⟩
      omega
    · right
      have hge := h_lb x_true h_true
      omega

/-- Exact Two-Part **Corollary 1a** Count-Issuance vs. Count-Non-Uniqueness Distinction:
- **(a) Exact-`k` exclusion:** Existence of a compatible completion `x' ∈ C_D` with `count x' > k`
  unconditionally rules out soundly issuing exact count `k` (`¬ (∀ x ∈ C_D, count x = k)` and
  `count '' C_D ≠ {k}`).
- **(b) Exact non-uniqueness (`|count '' C_D| ≥ 2`):** `¬ (count '' C_D).Subsingleton` holds **if
  and only if** there exist **two** compatible completions `x₁, x₂ ∈ C_D` with distinct counts
  `count x₁ ≠ count x₂`.
- **(c) Singleton separation witness:** On `C_D = {w}` with `count w = k + 1`, both `∀ x ∈ C_D,
  k ≤ count x` and `∃ x' ∈ C_D, k < count x'` hold, yet `count '' C_D = {k + 1}` IS a singleton
  (`Subsingleton`), proving why `∃ x', count x' > k` alone rules out issuing `k` without implying
  count non-uniqueness unless a second completion with a distinct count (e.g., `k`) also exists. -/
theorem cor1a_exact_count_exclusion_vs_nonuniqueness {X : Type*}
    (C_D : Set X) (count : X → ℕ) (k : ℕ) :
    ((∃ x' ∈ C_D, k < count x') →
      ¬ (∀ x ∈ C_D, count x = k) ∧ count '' C_D ≠ {k}) ∧
    (¬ (count '' C_D).Subsingleton ↔
      ∃ x₁ ∈ C_D, ∃ x₂ ∈ C_D, count x₁ ≠ count x₂) := by
  refine ⟨?_, ?_⟩
  · rintro ⟨x', hx', hgt⟩
    refine ⟨fun hall ↦ Nat.ne_of_gt hgt (hall x' hx'), fun himg ↦ ?_⟩
    have hmem : count x' ∈ ({k} : Set ℕ) := himg ▸ ⟨x', hx', rfl⟩
    exact Nat.ne_of_gt hgt (Set.mem_singleton_iff.mp hmem)
  · constructor
    · intro hnot
      by_contra hno
      refine hnot fun c₁ hc₁ c₂ hc₂ ↦ ?_
      rcases hc₁ with ⟨x₁, hx₁, rfl⟩
      rcases hc₂ with ⟨x₂, hx₂, rfl⟩
      exact Classical.byContradiction fun hne ↦ hno ⟨x₁, hx₁, x₂, hx₂, hne⟩
    · rintro ⟨x₁, hx₁, x₂, hx₂, hne⟩ hsub
      exact hne (hsub ⟨x₁, hx₁, rfl⟩ ⟨x₂, hx₂, rfl⟩)

theorem cor1a_singleton_gt_k_unique_witness (k : ℕ) :
    let C_D : Set Unit := {()}
    let count : Unit → ℕ := fun _ ↦ k + 1
    (∀ x ∈ C_D, k ≤ count x) ∧
      (∃ x' ∈ C_D, k < count x') ∧
      count '' C_D ≠ {k} ∧
      count '' C_D = {k + 1} ∧
      (count '' C_D).Subsingleton := by
  intro C_D count
  refine ⟨fun _ _ ↦ Nat.le_succ k, ⟨(), rfl, Nat.lt_succ_self k⟩, ?_, Set.image_singleton, ?_⟩
  · rw [Set.image_singleton]
    intro h
    have : k + 1 ∈ ({k} : Set ℕ) := h ▸ Set.mem_singleton (k + 1)
    exact Nat.succ_ne_self k (Set.mem_singleton_iff.mp this)
  · rintro _ ⟨⟨⟩, _, rfl⟩ _ ⟨⟨⟩, _, rfl⟩
    rfl

end Lemma21aAndCorollary1a

end AlayaFormal.Epistemic

end
