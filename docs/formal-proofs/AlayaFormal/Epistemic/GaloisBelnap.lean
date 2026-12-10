module

public import Mathlib.Order.GaloisConnection.Basic
public import Mathlib.Order.FixedPoints
public import Mathlib.Data.Finset.Basic
public import Mathlib.Data.Finset.Lattice.Fold
public import Mathlib.Data.Set.Lattice.Bounded
public import Mathlib.Data.Set.Lattice.Disjoint
public import Mathlib.Data.Set.Lattice.Image
public import Mathlib.Data.Set.Lattice.Indexed
public import Mathlib.Data.Set.Lattice.Order

@[expose] public section

/-!
# Evidence-World Antitone Galois Semantics, Belnap `FOUR₂`, and Evolution Envelopes

Formalizes Volume I §0.3(1), §1.2–§1.4 and Volume III §I.1–§I.2, §I.6:
- Antitone Galois connection `(worldFiber, evidenceDual)` and Belnap `FOUR₂` 4-valued classification.
- **Proposition E1(1)–(2)**: Conservative completion-domain outer envelope, private-state boundary,
  and complete-lattice least-fixed-point (`OrderHom.lfp`) bidirectional sandwich with finite
  well-founded hypergraph derivation support, operator drift directionality, and Counterexample C34.
- **Proposition E2**: Finite well-founded derivation DAG certificate non-interference transfer across
  semantic version updates (`Disjoint Δ cert.dep`), replayability boundary, and Counterexample C33.
- **Lemma 2.1a & Corollary 1a**: Conservative certificate extension and open completion-domain
  answer invariance / count envelope sandwich.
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

/-- Belnap four-valued epistemic status `FOUR₂`. -/
inductive BelnapFour : Type
  | soundEntailment : BelnapFour   -- (T, F): ∅ ≠ W(E) ⊆ P
  | soundRefutation : BelnapFour   -- (F, T): ∅ ≠ W(E) ⊆ Pᶜ
  | underdetermined : BelnapFour   -- (F, F): W(E) ∩ P ≠ ∅ ∧ W(E) \ P ≠ ∅
  | conflict        : BelnapFour   -- (T, T): W(E) = ∅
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

/-- Four-valued modality pair `(□_E P, □_E Pᶜ)` mapped into `BelnapFour` (Vol. I Eq. 0.4). -/
noncomputable def epistemicStatus (R : U → Ω → Prop) (E : Set U) (P : Set Ω) : BelnapFour := by
  classical
  exact BelnapFour.ofBoolPair (decide (boxEv R E P), decide (boxEv R E Pᶜ))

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

/-- Finite well-founded acyclic derivation support for candidate lower bound `L` (Vol. I §1.2, Prop E1(2)):
every node `z` is either `⊥`, bounded by a live seed `sys.seed z`, or witnessed by an incoming hyperedge
whose premises all have strictly smaller topological rank `rk u < rk z`. -/
def WellFoundedSupported {Z α : Type*} [CompleteLattice α]
    (sys : HyperSystem Z α) (L : Z → α) : Prop :=
  ∃ rk : Z → ℕ, ∀ z : Z,
    L z ≤ sys.seed z ∨
      ∃ r ∈ sys.rules, r.head = z ∧ (∀ u ∈ r.prem, rk u < rk z) ∧
        L z ≤ r.cap ⊓ ⨅ u ∈ r.prem, L u

theorem wellFoundedSupported_le_lfp {Z α : Type*} [CompleteLattice α]
    {sys : HyperSystem Z α} {L : Z → α} (hwf : WellFoundedSupported sys L) :
    L ≤ OrderHom.lfp sys.toOrderHom := by
  rcases hwf with ⟨rk, hsupp⟩
  have h_by_rank : ∀ n : ℕ, ∀ z : Z, rk z = n → L z ≤ OrderHom.lfp sys.toOrderHom z := by
    intro n
    induction n using Nat.strong_induction_on with
    | ind n ih =>
      intro z hrz
      have hfp : sys.toOrderHom (OrderHom.lfp sys.toOrderHom) = OrderHom.lfp sys.toOrderHom :=
        OrderHom.map_lfp sys.toOrderHom
      rw [← hfp]
      rcases hsupp z with hseed | ⟨r, hr_mem, hr_head, hr_rk, hr_val⟩
      · exact le_trans hseed le_sup_left
      · have hprem : (⨅ u ∈ r.prem, L u) ≤ ⨅ u ∈ r.prem, OrderHom.lfp sys.toOrderHom u :=
          iInf₂_mono fun u hu ↦ ih (rk u) (hrz ▸ hr_rk u hu) u rfl
        have hrule : r.cap ⊓ (⨅ u ∈ r.prem, L u) ≤
            r.cap ⊓ (⨅ u ∈ r.prem, OrderHom.lfp sys.toOrderHom u) :=
          inf_le_inf_left r.cap hprem
        have hiSup : r.cap ⊓ (⨅ u ∈ r.prem, OrderHom.lfp sys.toOrderHom u) ≤
            ⨆ r' ∈ sys.rules, ⨆ (_ : r'.head = z),
              (r'.cap ⊓ ⨅ u ∈ r'.prem, OrderHom.lfp sys.toOrderHom u) :=
          le_iSup₂_of_le r hr_mem (le_iSup_of_le hr_head le_rfl)
        change L z ≤ sys.eval (OrderHom.lfp sys.toOrderHom) z
        exact le_trans hr_val (le_trans hrule (le_trans hiSup le_sup_right))
  exact fun z ↦ h_by_rank (rk z) z rfl

/-- Proposition E1(2): Bidirectional fixed-point sandwich `L_fp ≤ μΦ ≤ U_fp` on a complete lattice. -/
theorem propE1_lfp_sandwich {Z α : Type*} [CompleteLattice α]
    (sys : HyperSystem Z α) {L U : Z → α}
    (hL : WellFoundedSupported sys L) (hU : sys.toOrderHom U ≤ U) :
    L ≤ OrderHom.lfp sys.toOrderHom ∧ OrderHom.lfp sys.toOrderHom ≤ U :=
  ⟨wellFoundedSupported_le_lfp hL, OrderHom.lfp_le sys.toOrderHom hU⟩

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

/-- Counterexample C34: A 2-node mutual cycle `false ↔ true` with retracted seeds (`seed = False`)
admits a strict pre-fixed point `L = (True, True)` (`L ≤ Φ(L)`) that strictly exceeds `μΦ = (False, False)`,
demonstrating why `L ≤ Φ(L)` without well-founded acyclic grounding cannot certify a lower bound. -/
theorem c34_cycle_prefixed_exceeds_lfp :
    let sys : HyperSystem Bool Prop := {
      seed := fun _ ↦ False
      rules := [
        { prem := {false}, head := true, cap := True },
        { prem := {true}, head := false, cap := True }
      ]
    }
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
        le_iSup₂_of_le r₀ (by simp [sys, r₀]) le_rfl
      exact le_trans h0 (le_trans h1 (le_trans h2 le_sup_right))
    · have h0 : True ≤ r₁.cap ⊓ ⨅ u ∈ r₁.prem, L u := by simp [r₁, L]
      have h1 : r₁.cap ⊓ (⨅ u ∈ r₁.prem, L u) ≤
          ⨆ (_ : r₁.head = true), (r₁.cap ⊓ ⨅ u ∈ r₁.prem, L u) :=
        le_iSup_of_le (rfl : r₁.head = true) le_rfl
      have h2 : (⨆ (_ : r₁.head = true), (r₁.cap ⊓ ⨅ u ∈ r₁.prem, L u)) ≤
          ⨆ r ∈ sys.rules, ⨆ (_ : r.head = true), (r.cap ⊓ ⨅ u ∈ r.prem, L u) :=
        le_iSup₂_of_le r₁ (by simp [sys, r₁]) le_rfl
      exact le_trans h0 (le_trans h1 (le_trans h2 le_sup_right))
  have hpost_bot : sys.toOrderHom (fun _ ↦ False) ≤ (fun _ ↦ False) := by
    intro b
    change sys.eval (fun _ ↦ False) b ≤ False
    refine sup_le le_rfl ?_
    refine iSup₂_le fun r hr ↦ iSup_le fun _ ↦ ?_
    simp only [sys, List.mem_cons, List.not_mem_nil, or_false] at hr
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

end PropositionE1

/-! ## Proposition E2: Certificate Local Non-Interference Reuse and Scope-Key Boundary -/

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

/-- Counterexample C33: Omitting the scope/inventory key (`3 : Fin 4`) from a count-2 certificate's
dependency footprint allows `Disjoint Δ posOnlyDep` when record `2` is inserted (`Δ = {2, 3}`),
even though the exact count changes from `2` to `3`. Including the scope key triggers invalidation. -/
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
  · simp [V₁, fullCountCert, CertDAG.eval]; decide
  · simp [V₂, fullCountCert, CertDAG.eval]; decide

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

end Lemma21aAndCorollary1a

end AlayaFormal.Epistemic

end
