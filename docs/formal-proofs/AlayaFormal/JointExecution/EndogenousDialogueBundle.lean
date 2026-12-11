module

public import AlayaFormal.JointExecution.ExecutableSemanticKernel
public import AlayaFormal.OnlineState.UnifiedMemoryLoop

@[expose] public section

/-!
# Endogenous dialogue units and anchored delivery (J9, J10, S.16)

The six sections share the anchored-bundle contract and remain in this single file under the
task's explicit ownership restriction. Extraction is navigation; J1 remains the authority for
conditional semantic soundness. Neither a source replay nor a derived holder tag asserts world
truth. The actual-world results explicitly assume the disclosed conditions hold in that world.

Attention is the stated probabilistic model, not a claim about arbitrary readers. Verification
work counts checks in a frozen generation; it is not a wall-clock or data-layout theorem.
-/

namespace AlayaFormal.JointExecution.DialogueBundle

open scoped BigOperators
open AlayaFormal.OnlineState

noncomputable section ReferentialClosure

variable {U Slot Session : Type*} [Fintype U] [DecidableEq U]

/-- The finite powerset keeps Finset's existing order, union and intersection. -/
local instance finitePowersetLattice : CompleteLattice (Finset U) := by
  classical
  exact {
    (inferInstance : Lattice (Finset U)), (inferInstance : BoundedOrder (Finset U)) with
    sSup := fun A => Finset.univ.filter (fun u => ∃ X ∈ A, u ∈ X)
    sInf := fun A => Finset.univ.filter (fun u => ∀ X ∈ A, u ∈ X)
    isLUB_sSup := by
      intro A
      constructor
      · intro X hX u hu
        exact Finset.mem_filter.mpr ⟨Finset.mem_univ u, X, hX, hu⟩
      · intro X hX u hu
        obtain ⟨Y, hY, hy⟩ := (Finset.mem_filter.mp hu).2
        exact hX hY hy
    isGLB_sInf := by
      intro A
      constructor
      · intro X hX u hu
        exact (Finset.mem_filter.mp hu).2 X hX
      · intro X hX u hu
        exact Finset.mem_filter.mpr ⟨Finset.mem_univ u, fun _ hY => hX hY hu⟩ }

/-- Only required slots generate dependencies; byte length is deliberately absent. -/
def slotStep (req : U → Finset Slot) (resolve : U → Slot → Finset U) (u : U) :
    Finset U →o Finset U where
  toFun X := {u} ∪ X.biUnion (fun v => (req v).biUnion (resolve v))
  monotone' := by
    intro X Y h v hv
    simp only [Finset.mem_union, Finset.mem_singleton, Finset.mem_biUnion] at hv ⊢
    rcases hv with hroot | ⟨w, hw, s, hs, hr⟩
    · exact Or.inl hroot
    · exact Or.inr ⟨w, h hw, s, hs, hr⟩

noncomputable def referentialClosure (req : U → Finset Slot)
    (resolve : U → Slot → Finset U) (u : U) : Finset U := (slotStep req resolve u).lfp

theorem slot_root_mem (req : U → Finset Slot) (resolve : U → Slot → Finset U) (u : U) :
    u ∈ referentialClosure req resolve u := by
  rw [referentialClosure, ← (slotStep req resolve u).map_lfp]
  exact Finset.mem_union_left _ (Finset.mem_singleton_self u)

theorem slot_closure_closed (req : U → Finset Slot) (resolve : U → Slot → Finset U)
    (u v : U) (hv : v ∈ referentialClosure req resolve u) (s : Slot) (hs : s ∈ req v) :
    resolve v s ⊆ referentialClosure req resolve u := by
  intro w hw
  rw [referentialClosure, ← (slotStep req resolve u).map_lfp]
  exact Finset.mem_union_right _ (Finset.mem_biUnion.mpr
    ⟨v, hv, Finset.mem_biUnion.mpr ⟨s, hs, hw⟩⟩)

theorem slot_closure_least (req : U → Finset Slot) (resolve : U → Slot → Finset U)
    (u : U) (X : Finset U) (hu : u ∈ X)
    (closed : ∀ v ∈ X, ∀ s ∈ req v, resolve v s ⊆ X) :
    referentialClosure req resolve u ⊆ X := by
  unfold referentialClosure
  apply (slotStep req resolve u).lfp_le
  intro v hv
  simp only [slotStep, OrderHom.coe_mk, Finset.mem_union, Finset.mem_singleton,
    Finset.mem_biUnion] at hv
  rcases hv with h | ⟨w, hw, s, hs, hr⟩
  · exact h ▸ hu
  · exact closed w hw s hs hr

omit [Fintype U] in
/-- An increasing finite-set walk stabilizes by the cardinality of its containing session.
The proof counts every strict enlargement; no convergence bound is stored in an input object. -/
theorem finite_session_iteration_stabilizes (F : Finset U →o Finset U) (S : Finset U)
    (inside : ∀ n, F^[n] ∅ ⊆ S) : F^[S.card] ∅ = F (F^[S.card] ∅) := by
  have inc : ∀ n, F^[n] ∅ ⊆ F^[n + 1] ∅ := by
    intro n
    induction n with
    | zero => simp
    | succ n ih => simpa only [Function.iterate_succ_apply'] using F.monotone ih
  have grow : ∀ n, F^[n] ∅ ≠ F^[n + 1] ∅ → n + 1 ≤ (F^[n + 1] ∅).card := by
    intro n
    induction n with
    | zero =>
        intro h
        have hc := Finset.card_lt_card (Finset.ssubset_iff_subset_ne.mpr ⟨inc 0, h⟩)
        simpa using hc
    | succ n ih =>
        intro h
        have prev : F^[n] ∅ ≠ F^[n + 1] ∅ := by
          intro he
          apply h
          simpa only [Function.iterate_succ_apply'] using congrArg F he
        have hc := Finset.card_lt_card (Finset.ssubset_iff_subset_ne.mpr ⟨inc (n + 1), h⟩)
        have hn := ih prev
        omega
  have stable : F^[S.card] ∅ = F^[S.card + 1] ∅ := by
    by_contra h
    have hg := grow S.card h
    have hu := Finset.card_le_card (inside (S.card + 1))
    omega
  simpa only [Function.iterate_succ_apply'] using stable

/-- J9(1): convergence, the unique least closed set, and exactly zero extra bytes for a
self-sufficient utterance. Session locality is checked on resolver edges. -/
theorem slot_referential_closure_lfp_zero_inflation
    (req : U → Finset Slot) (resolve : U → Slot → Finset U) (sess : U → Session)
    [DecidableEq Session] (locality : ∀ v s w, w ∈ resolve v s → sess w = sess v)
    (bytes : U → ℕ) (_positive : ∀ u, 0 < bytes u) (u : U) :
    let S := Finset.univ.filter (fun v => sess v = sess u)
    (slotStep req resolve u)^[S.card] ∅ = referentialClosure req resolve u ∧
    (∃! X : Finset U, u ∈ X ∧
      (∀ v ∈ X, ∀ s ∈ req v, resolve v s ⊆ X) ∧
      ∀ Y : Finset U, u ∈ Y →
        (∀ v ∈ Y, ∀ s ∈ req v, resolve v s ⊆ Y) → X ⊆ Y) ∧
    (req u = ∅ → referentialClosure req resolve u = {u} ∧
      (∑ v ∈ referentialClosure req resolve u \ {u}, bytes v) = 0) := by
  dsimp only
  let F := slotStep req resolve u
  let S := Finset.univ.filter (fun v => sess v = sess u)
  have inside : ∀ n, F^[n] ∅ ⊆ S := by
    intro n
    induction n with
    | zero => simp
    | succ n ih =>
        intro v hv
        rw [Function.iterate_succ_apply'] at hv
        simp only [F, slotStep, OrderHom.coe_mk, Finset.mem_union,
          Finset.mem_singleton, Finset.mem_biUnion] at hv
        apply Finset.mem_filter.mpr
        refine ⟨Finset.mem_univ _, ?_⟩
        rcases hv with he | ⟨w, hw, s, _, hr⟩
        · exact congrArg sess he
        · exact (locality w s v hr).trans (Finset.mem_filter.mp (ih hw)).2
  have stable := finite_session_iteration_stabilizes F S inside
  have leastIter : ∀ n, F^[n] ∅ ⊆ F.lfp := by
    intro n
    induction n with
    | zero => simp
    | succ n ih =>
        simpa only [Function.iterate_succ_apply', F.map_lfp] using F.monotone ih
  have eq : F^[S.card] ∅ = referentialClosure req resolve u := by
    apply le_antisymm (leastIter _)
    exact F.lfp_le stable.symm.le
  refine ⟨eq, ?_, ?_⟩
  · refine ⟨referentialClosure req resolve u,
      ⟨slot_root_mem req resolve u, slot_closure_closed req resolve u,
        slot_closure_least req resolve u⟩, ?_⟩
    intro X hX
    exact le_antisymm (hX.2.2 _ (slot_root_mem req resolve u)
      (slot_closure_closed req resolve u))
      (slot_closure_least req resolve u X hX.1 hX.2.1)
  · intro empty
    have he : referentialClosure req resolve u = {u} := by
      apply le_antisymm
      · apply slot_closure_least req resolve u {u} (by simp)
        intro v hv s hs
        have hv' : v = u := Finset.mem_singleton.mp hv
        subst v
        simp [empty] at hs
      · exact Finset.singleton_subset_iff.mpr (slot_root_mem req resolve u)
    exact ⟨he, by simp [he]⟩

omit [Fintype U] [DecidableEq U] in
/-- Every link of an antecedent walk is necessary in any closed set containing its root.
For unique resolvers this specializes to the unique antecedent chain. -/
theorem unique_antecedent_chain_minimality (req : U → Finset Slot)
    (resolve : U → Slot → Finset U) (a : ℕ → U) (n : ℕ)
    (links : ∀ i < n, ∃ s ∈ req (a i), resolve (a i) s = {a (i + 1)})
    (X : Finset U) (root : a 0 ∈ X)
    (closed : ∀ v ∈ X, ∀ s ∈ req v, resolve v s ⊆ X) :
    ∀ i ≤ n, a i ∈ X := by
  intro i hi
  induction i with
  | zero => exact root
  | succ i ih =>
      obtain ⟨s, hs, he⟩ := links i (by omega)
      apply closed (a i) (ih (by omega)) s hs
      simp [he]

end ReferentialClosure

/-- Prefix admission stops before the first whole unit exceeding the remaining page. -/
def packPrefix {A : Type*} (cost : A → ℕ) : ℕ → List A → List A
  | _, [] => []
  | B, a :: rest => if cost a ≤ B then a :: packPrefix cost (B - cost a) rest else []

def c83SeedBytes (i : Fin 5) : ℕ := if i = 4 then 200 else 150
def c83SlotUnit (i : Fin 5) : Finset (Fin 16) :=
  if i = 4 then {4, 5} else {⟨i.val, by omega⟩}
def c83SlotCost (i : Fin 5) : ℕ := c83SeedBytes i + if i = 4 then 150 else 0
def c83ThresholdCost (i : Fin 5) : ℕ :=
  c83SeedBytes i + if c83SeedBytes i ≤ 256 then 300 else 0

def c83RequiredSlots (u : Fin 16) : Finset Unit := if u = 4 then {()} else ∅
def c83Resolver (u : Fin 16) (_slot : Unit) : Finset (Fin 16) := if u = 4 then {5} else ∅
def c83UtteranceBytes (u : Fin 16) : ℕ := if u = 4 then 200 else 150

/-- Ten distinct background turns make the blind +300 byte charge actual physical bytes,
without double counting overlaps. IDs 0--4 are seeds and ID 5 is the sole antecedent. -/
def c83ThresholdUnit (i : Fin 5) : Finset (Fin 16) :=
  {⟨i.val, by omega⟩, ⟨6 + 2 * i.val, by omega⟩, ⟨7 + 2 * i.val, by omega⟩}

theorem c83_threshold_cost_is_physical (i : Fin 5) :
    c83SeedBytes i ≤ 256 ∧
    c83ThresholdCost i = ∑ u ∈ c83ThresholdUnit i, c83UtteranceBytes u := by
  fin_cases i <;> decide

theorem c83_slot_units_are_actual_closures (i : Fin 5) :
    referentialClosure c83RequiredSlots c83Resolver (⟨i.val, by omega⟩ : Fin 16) =
      c83SlotUnit i ∧
    c83SlotCost i = ∑ u ∈ c83SlotUnit i, c83UtteranceBytes u := by
  have antecedent : (5 : Fin 16) ∈ referentialClosure c83RequiredSlots c83Resolver 4 :=
    slot_closure_closed c83RequiredSlots c83Resolver 4 4
      (slot_root_mem c83RequiredSlots c83Resolver 4) () (by decide) (by decide)
  constructor
  · have root := slot_root_mem c83RequiredSlots c83Resolver (⟨i.val, by omega⟩ : Fin 16)
    fin_cases i <;> apply le_antisymm
    all_goals first
      | exact slot_closure_least c83RequiredSlots c83Resolver _ _ (by decide) (by decide)
      | intro u hu; fin_cases u <;> simp_all [c83SlotUnit]
  · fin_cases i <;> decide

theorem c83a_byte_threshold_crowds_out_gold :
    let seeds : List (Fin 5) := [0, 1, 2, 3, 4]
    packPrefix c83SlotCost 1000 seeds = seeds ∧
    (seeds.map c83SlotCost).sum = 950 ∧ 950 ≤ (1000 : ℕ) ∧
    packPrefix c83ThresholdCost 1000 seeds = [0, 1] ∧
    ([0, 1].map c83ThresholdCost).sum = 900 ∧
    (∑ u ∈ seeds.toFinset.biUnion c83SlotUnit, c83UtteranceBytes u) = 950 ∧
    (∑ u ∈ ([0, 1] : List (Fin 5)).toFinset.biUnion c83ThresholdUnit,
      c83UtteranceBytes u) = 900 ∧
    ({0, 4, 5} : Finset (Fin 16)) ⊆
      seeds.toFinset.biUnion c83SlotUnit ∧
    (4 : Fin 16) ∉ ([0, 1] : List (Fin 5)).toFinset.biUnion c83ThresholdUnit := by
  decide

section AnchoredFormation

inductive Modality | fact | plan | discussed | quoted
  deriving DecidableEq

structure EventInterval where
  lo : ℕ
  hi : ℕ
  ordered : lo ≤ hi

/-- Holder and speaker have independent types and fields. Nonempty physical anchoring is
an admission invariant, not a stored semantic soundness conclusion. -/
structure AnchoredAssertion (Holder Speaker FnSlot AccSlot Value Span : Type*) where
  holder : Holder
  speaker : Speaker
  slot : FnSlot ⊕ AccSlot
  value : Value
  modality : Modality
  interval : EventInterval
  spans : Finset Span
  nonempty : spans.Nonempty

structure AnchoredBundle (Span Label : Type*) where
  anchors : Finset Span
  navigation : Set Label

def formAnchoredBundle {H P F C V Span Label : Type*} [DecidableEq Span]
    (assertions : Finset (AnchoredAssertion H P F C V Span))
    (arbitraryExtractedLabels : Set Label) : AnchoredBundle Span Label :=
  ⟨assertions.biUnion AnchoredAssertion.spans, arbitraryExtractedLabels⟩

theorem formed_bundle_has_nonempty_physical_anchors {H P F C V Span Label : Type*}
    [DecidableEq Span] (assertions : Finset (AnchoredAssertion H P F C V Span))
    (labels : Set Label) (nonempty : assertions.Nonempty) :
    (formAnchoredBundle assertions labels).anchors.Nonempty := by
  obtain ⟨r, hr⟩ := nonempty
  obtain ⟨s, hs⟩ := r.nonempty
  exact ⟨s, Finset.mem_biUnion.mpr ⟨r, hr, hs⟩⟩

def evidenceWorlds {World Span Label : Type*} (K : Set World) (Γ : Span → Set World)
    (bundle : AnchoredBundle Span Label) : Set World :=
  K ∩ {w | ∀ s ∈ bundle.anchors, w ∈ Γ s}

theorem derived_labels_do_not_shrink_worlds {World Span Label : Type*}
    (K : Set World) (Γ : Span → Set World) (anchors : Finset Span)
    (arbitraryHallucinations arbitraryOmissions : Set Label) :
    evidenceWorlds K Γ ⟨anchors, arbitraryHallucinations⟩ =
      evidenceWorlds K Γ ⟨anchors, arbitraryOmissions⟩ := rfl

/-- J9(2) uses the actual J1 verifier, its semantic-rule check, and admissibility of the
actual world under every disclosed condition. Arbitrary labels cannot add hard axioms. -/
theorem anchored_span_replay_preserves_faithfulness
    {σ : KernelSignature} {rules : RuleSet σ} {Span Label : Type*}
    (d : DeclaredSemantics σ) (ctx : IssuanceContext σ)
    (graph : Span → ProofDAG σ rules) (target : Span → RealityAssertion σ)
    (output : Span → CertifiedOutput σ) (bundle : AnchoredBundle Span Label)
    (valid : RulesSemanticallyValid d rules)
    (checked : ∀ s ∈ bundle.anchors, verifyIssuance d ctx (graph s) (target s) (output s) = true)
    (K : Set (Fin d.count)) (ωtrue : Fin d.count) (inK : ωtrue ∈ K)
    (actual : ∀ s ∈ bundle.anchors, Admissible d (graph s) (output s) ωtrue) :
    ωtrue ∈ evidenceWorlds K (fun s => {w | Satisfies d w (target s).statement}) bundle ∧
    (@ite ℕ (ωtrue ∈ evidenceWorlds K
      (fun s => {w | Satisfies d w (target s).statement}) bundle)
      (Classical.propDecidable _) 0 1) = (0 : ℕ) := by
  classical
  have faithful : ωtrue ∈ evidenceWorlds K
      (fun s => {w | Satisfies d w (target s).statement}) bundle := by
    refine ⟨inK, ?_⟩
    intro s hs
    exact (thmJ1_conditional_issuance_soundness d ctx (graph s) (target s) (output s)
      valid (checked s hs)).1 ωtrue (actual s hs)
  exact ⟨faithful, ite_eq_left faithful⟩

/-- The product is the two-premise background model; no independence claim is inferred
from marginal error rates. The shared S.13 authority proves the numerical bound. -/
theorem holder_slot_hyperedge_background_bound {N k εFP pHolder pSlot : ℝ}
    (hk : 0 ≤ k) (hkN : k ≤ N) (hh : 0 ≤ pHolder) (hs : 0 ≤ pSlot)
    (hhε : pHolder ≤ εFP) (hsε : pSlot ≤ εFP) :
    pHolder * pSlot * (N - k) ≤ εFP ^ 2 * N :=
  um_two_hop_background_bound hk hkN hh hs hhε hsε

end AnchoredFormation

section Evolution

variable {A : Type*} [DecidableEq A]

noncomputable def activeFrontier (S : Finset A) (supersedes : A → A → Prop) : Finset A := by
  classical
  exact S.filter (fun r => ¬ ∃ r' ∈ S, supersedes r' r)

/-- Finite acyclic-walk proof: remove one vertex, follow a path from it to the remaining
source, and splice any proposed predecessor into that path. Returning to itself is forbidden. -/
theorem finite_acyclic_source (R : A → A → Prop)
    (acyclic : ∀ a, ¬ Relation.TransGen R a a) (S : Finset A) (hn : S.Nonempty) :
    ∃ a ∈ S, ∀ b ∈ S, ¬ Relation.TransGen R b a := by
  classical
  induction S using Finset.induction_on with
  | empty => simp at hn
  | @insert a S ha ih =>
      by_cases hs : S.Nonempty
      · obtain ⟨b, hb, source⟩ := ih hs
        by_cases edge : Relation.TransGen R a b
        · refine ⟨a, by simp, ?_⟩
          intro c hc path
          rcases Finset.mem_insert.mp hc with he | hc
          · subst c; exact acyclic a path
          · exact source c hc (path.trans edge)
        · refine ⟨b, by simp [hb], ?_⟩
          intro c hc path
          rcases Finset.mem_insert.mp hc with he | hc
          · subst c; exact edge path
          · exact source c hc path
      · have empty : S = ∅ := Finset.not_nonempty_iff_eq_empty.mp hs
        subst S
        exact ⟨a, by simp, by simpa using acyclic a⟩

theorem supersedes_dag_active_frontier_nonempty_unique_iff
    (S : Finset A) (supersedes : A → A → Prop)
    (acyclic : ∀ r, ¬ Relation.TransGen supersedes r r) :
    (S.Nonempty → (activeFrontier S supersedes).Nonempty) ∧
    ((activeFrontier S supersedes).card = 1 ↔
      ∃! r, r ∈ S ∧ ∀ r' ∈ S, ¬ supersedes r' r) := by
  classical
  constructor
  · intro hn
    obtain ⟨r, hr, source⟩ := finite_acyclic_source supersedes acyclic S hn
    refine ⟨r, Finset.mem_filter.mpr ⟨hr, ?_⟩⟩
    rintro ⟨r', hr', edge⟩
    exact source r' hr' (.single edge)
  · have membership : ∀ r, r ∈ activeFrontier S supersedes ↔
        r ∈ S ∧ ∀ r' ∈ S, ¬ supersedes r' r := by
      intro r
      simp [activeFrontier]
    constructor
    · intro one
      obtain ⟨r, he⟩ := Finset.card_eq_one.mp one
      refine ⟨r, (membership r).mp (by simp [he]), ?_⟩
      intro r' hr'
      have mem := (membership r').mpr hr'
      simpa [he] using mem
    · rintro ⟨r, hr, unique⟩
      apply Finset.card_eq_one.mpr
      refine ⟨r, ?_⟩
      ext r'
      rw [membership, Finset.mem_singleton]
      exact ⟨fun h => unique r' h, fun h => h ▸ hr⟩

noncomputable def completedFacts {H P F C V Span : Type*}
    (S : Finset (AnchoredAssertion H P F C V Span)) (tq : ℕ) :
    Finset (AnchoredAssertion H P F C V Span) := by
  classical
  exact S.filter (fun r => r.modality = .fact ∧ r.interval.hi ≤ tq)

theorem completed_facts_exclude_other_modalities {H P F C V Span : Type*}
    (S : Finset (AnchoredAssertion H P F C V Span)) (tq : ℕ) :
    ∀ r ∈ completedFacts S tq,
      r.modality ≠ .plan ∧ r.modality ≠ .discussed ∧ r.modality ≠ .quoted ∧ r.interval.hi ≤ tq := by
  classical
  intro r hr
  obtain ⟨_, hm, ht⟩ := Finset.mem_filter.mp hr
  simp [hm, ht]

theorem completed_fact_frontier_retains_eligibility {H P F C V Span : Type*}
    (S : Finset (AnchoredAssertion H P F C V Span)) (tq : ℕ)
    (supersedes : AnchoredAssertion H P F C V Span → AnchoredAssertion H P F C V Span → Prop)
    (acyclic : ∀ r, ¬ Relation.TransGen supersedes r r)
    (nonempty : (completedFacts S tq).Nonempty) :
    ∃ r ∈ activeFrontier (completedFacts S tq) supersedes,
      r ∈ S ∧ r.modality = .fact ∧ r.interval.hi ≤ tq := by
  classical
  obtain ⟨r, hr⟩ :=
    (supersedes_dag_active_frontier_nonempty_unique_iff (completedFacts S tq) supersedes acyclic).1
      nonempty
  exact ⟨r, hr, Finset.mem_filter.mp (Finset.mem_filter.mp hr).1⟩

inductive City | Chicago | Evanston
  deriving DecidableEq

def cityInterval : City → ℕ × ℕ
  | .Chicago => (10, 20)
  | .Evanston => (15, 25)

/-- Both policies query the same interval rows and supersession relation. -/
theorem c83b_overlapping_intervals_preserve_branch :
    let rows : Finset City := {.Chicago, .Evanston}
    let active := activeFrontier (rows.filter fun c =>
      (cityInterval c).1 ≤ 18 ∧ 18 ≤ (cityInterval c).2) (fun _ _ => False)
    let completed := activeFrontier (rows.filter fun c => (cityInterval c).2 ≤ 18)
      (fun _ _ => False)
    active = {.Chicago, .Evanston} ∧ active.card = 2 ∧
    completed = ∅ ∧ completed.card = 0 := by
  classical
  let rows : Finset City := {.Chicago, .Evanston}
  have active : rows.filter (fun c => (cityInterval c).1 ≤ 18 ∧ 18 ≤ (cityInterval c).2) = rows := by
    ext c
    cases c <;> decide
  have completed : rows.filter (fun c => (cityInterval c).2 ≤ 18) = ∅ := by
    ext c
    cases c <;> decide
  dsimp only
  rw [active, completed]
  simp [activeFrontier, rows]

theorem accumulative_quotient_cardinality_lower_bound {Instance : Type*}
    (equiv : Setoid Instance) [DecidableEq (Quotient equiv)] (d : ℕ)
    (classes : Fin d → Quotient equiv) (distinct : Function.Injective classes)
    (actual : Finset (Quotient equiv)) (attested : ∀ i, classes i ∈ actual) :
    d ≤ actual.card := by
  have sub : Finset.univ.image classes ⊆ actual := by
    intro q hq
    obtain ⟨i, _, rfl⟩ := Finset.mem_image.mp hq
    exact attested i
  have hc : (Finset.univ.image classes).card = d := by
    rw [Finset.card_image_of_injective _ distinct]
    simp
  simpa [hc] using Finset.card_le_card sub

theorem accumulative_quotient_cardinality_exact_with_scope {Instance Claim Version : Type*}
    (equiv : Setoid Instance) [DecidableEq (Quotient equiv)] (d : ℕ)
    (classes : Fin d → Quotient equiv) (distinct : Function.Injective classes)
    (actual : Claim → Version → Finset (Quotient equiv)) (claim : Claim) (version : Version)
    (attested : ∀ i, classes i ∈ actual claim version)
    (cert : UMScopeRefutationCert Claim Version)
    (matching : cert.targetClaim = claim ∧ cert.scopeVersion = version ∧
      cert.refutesPresupposition = true)
    (checkedCoverage : cert.refutesPresupposition = true →
      ∀ q ∈ actual cert.targetClaim cert.scopeVersion, ∃ i, classes i = q) :
    (actual claim version).card = d := by
  have covers := checkedCoverage matching.2.2
  rw [matching.1, matching.2.1] at covers
  have he : actual claim version = Finset.univ.image classes := by
    ext q
    simp only [Finset.mem_image, Finset.mem_univ, true_and]
    exact ⟨covers q, fun ⟨i, he⟩ => he ▸ attested i⟩
  rw [he, Finset.card_image_of_injective _ distinct]
  simp

end Evolution

section Attention

private theorem unit_power_le_one {x : ℝ} (hx : 0 ≤ x) (h1 : x ≤ 1) (n : ℕ) :
    x ^ n ≤ 1 := by
  induction n with
  | zero => simp
  | succ n ih =>
      rw [pow_succ]
      exact (mul_le_mul ih h1 hx (by norm_num)).trans (by norm_num)

private theorem positive_power_strict {a b : ℝ} (ha : 0 ≤ a) (hab : a < b)
    {m : ℕ} (hm : 1 ≤ m) : a ^ m < b ^ m := by
  obtain ⟨n, rfl⟩ : ∃ n, m = n + 1 := ⟨m - 1, by omega⟩
  have hp : a ^ n ≤ b ^ n := by gcongr
  rw [pow_succ, pow_succ]
  exact (mul_le_mul_of_nonneg_right hp ha).trans_lt
    (mul_lt_mul_of_pos_left hab (pow_pos (ha.trans_lt hab) _))

theorem anchored_bundle_bounded_attention_dominance
    (α : ℕ → ℝ) (antitone : Antitone α) (range : ∀ k, 0 < α k ∧ α k ≤ 1)
    (m keff kraw stale : ℕ) (hm : 1 ≤ m) (hk : keff ≤ kraw)
    (γ : ℝ) (hγ : 0 ≤ γ) (hγ1 : γ < 1) :
    α kraw ^ m * (1 - γ) ^ stale ≤ α keff ^ m ∧
    ((α kraw < α keff ∨ (1 ≤ stale ∧ 0 < γ)) →
      α kraw ^ m * (1 - γ) ^ stale < α keff ^ m) := by
  have hraw := range kraw
  have hab := antitone hk
  have hq : 0 ≤ 1 - γ := by linarith
  have hq1 : 1 - γ ≤ 1 := by linarith
  have hpow : α kraw ^ m ≤ α keff ^ m := by
    gcongr
    exact hraw.1.le
  have discount := unit_power_le_one hq hq1 stale
  have weak : α kraw ^ m * (1 - γ) ^ stale ≤ α kraw ^ m := by
    simpa using mul_le_mul_of_nonneg_left discount (pow_nonneg hraw.1.le m)
  refine ⟨weak.trans hpow, ?_⟩
  rintro (hstrict | ⟨hstale, hpositive⟩)
  · exact weak.trans_lt (positive_power_strict hraw.1.le hstrict hm)
  · obtain ⟨n, he⟩ : ∃ n, stale = n + 1 := ⟨stale - 1, by omega⟩
    have hdiscount : (1 - γ) ^ stale < 1 := by
      rw [he, pow_succ]
      have hn := unit_power_le_one hq hq1 n
      calc
        (1 - γ) ^ n * (1 - γ) ≤ 1 * (1 - γ) := mul_le_mul_of_nonneg_right hn hq
        _ < 1 := by linarith
    have strict : α kraw ^ m * (1 - γ) ^ stale < α kraw ^ m := by
      simpa using mul_lt_mul_of_pos_left hdiscount (pow_pos hraw.1 m)
    exact strict.trans_le hpow

noncomputable def c84Alpha (k : ℕ) : ℝ :=
  if k ≤ 6 then 1 else 1 / (1 + ((k : ℝ) - 6) / 50)

theorem c84a_full_gold_visible_flat_collapse_vs_bundle :
    let gold : Finset (Fin 48) := {0, 1, 2, 3, 4, 5}
    gold ⊆ Finset.univ ∧ gold.card = 6 ∧ (Finset.univ : Finset (Fin 48)).card = 48 ∧
    (∑ _ ∈ gold, (200 : ℕ)) + 400 = 1600 ∧
    (∑ _ : Fin 48, (200 : ℕ)) = 9600 ∧
    c84Alpha 48 = (100 / 184 : ℝ) ∧ c84Alpha 6 = 1 ∧
    c84Alpha 48 ^ 4 * (1 - 35 / 100) ^ 2 = (100 / 184 : ℝ) ^ 4 * (65 / 100) ^ 2 ∧
    (368 / 10000 : ℝ) < (100 / 184 : ℝ) ^ 4 * (65 / 100) ^ 2 ∧
    (100 / 184 : ℝ) ^ 4 * (65 / 100) ^ 2 < 369 / 10000 ∧
    (100 / 184 : ℝ) ^ 4 * (65 / 100) ^ 2 < 37 / 1000 ∧
    c84Alpha 6 ^ 4 * (1 - 35 / 100) ^ 0 = 1 ∧
    400 + 1200 = (1600 : ℕ) ∧ 1600 < (9600 : ℕ) ∧ 9600 - 1600 = (8000 : ℕ) := by
  norm_num [c84Alpha]

end Attention

section EpistemicGate

inductive EpistemicState
  | direct_attested | refuted_presupposition | unverified_presupposition | model_conflict
  deriving DecidableEq

/-- Empty compatibility is model conflict. Refutation requires every compatible world
to falsify the presupposition; direct issuance requires universal definedness and one answer. -/
noncomputable def epistemicGate {World Answer : Type*} (Ω : Set World)
    (pre : World → Prop) (answer : World → Answer) : EpistemicState := by
  classical
  exact if Ω.Nonempty then
    if ∀ w ∈ Ω, ¬ pre w then .refuted_presupposition
    else if (∀ w ∈ Ω, pre w) ∧ (∃ a, ∀ w ∈ Ω, answer w = a) then .direct_attested
    else .unverified_presupposition
  else .model_conflict

theorem empty_compatibility_is_model_conflict {World Answer : Type*}
    (pre : World → Prop) (answer : World → Answer) :
    epistemicGate ∅ pre answer = .model_conflict := by simp [epistemicGate]

theorem polar_vs_wh_presupposition_dichotomy {World Holder Value Answer : Type*}
    (Ω : Set World) (nonempty : Ω.Nonempty) (R : World → Holder → Value → Prop)
    (hq : Holder) (v0 : Value) (whAnswer : World → Answer)
    (exclusion : ∀ w ∈ Ω, ¬ ∃ x, R w hq x) :
    epistemicGate Ω (fun w => ∃ x, R w hq x) whAnswer = .refuted_presupposition ∧
    epistemicGate Ω (fun _ => True) (fun w => @decide (R w hq v0) (Classical.propDecidable _)) =
      .direct_attested ∧
    (∃! a : Bool, ∀ w ∈ Ω, @decide (R w hq v0) (Classical.propDecidable _) = a) ∧
    (∀ w ∈ Ω, @decide (R w hq v0) (Classical.propDecidable _) = false) := by
  classical
  have no : ∀ w ∈ Ω, decide (R w hq v0) = false := by
    intro w hw
    simp only [decide_eq_false_iff_not]
    exact fun h => exclusion w hw ⟨v0, h⟩
  have notRefuted : ¬ ∀ w ∈ Ω, ¬ True := by
    obtain ⟨w, hw⟩ := nonempty
    exact fun h => h w hw trivial
  have direct : (∀ w ∈ Ω, True) ∧ (∃ a : Bool, ∀ w ∈ Ω, decide (R w hq v0) = a) :=
    ⟨by simp, false, no⟩
  refine ⟨?_, ?_, ?_, no⟩
  · rw [epistemicGate, ite_eq_left nonempty, ite_eq_left exclusion]
  · rw [epistemicGate, ite_eq_left nonempty, ite_eq_right notRefuted, ite_eq_left direct]
  · refine ⟨false, no, ?_⟩
    intro a ha
    obtain ⟨w, hw⟩ := nonempty
    exact (ha w hw).symm.trans (no w hw)

private theorem mixed_presupposition_is_unverified {World Answer : Type*}
    (Ω : Set World) (pre : World → Prop) (answer : World → Answer)
    (w0 w1 : World) (h0 : w0 ∈ Ω) (h1 : w1 ∈ Ω) (p0 : ¬ pre w0) (p1 : pre w1) :
    epistemicGate Ω pre answer = .unverified_presupposition := by
  have hn : Ω.Nonempty := ⟨w0, h0⟩
  have nr : ¬ ∀ w ∈ Ω, ¬ pre w := fun h => h w1 h1 p1
  have nd : ¬ ((∀ w ∈ Ω, pre w) ∧ ∃ a, ∀ w ∈ Ω, answer w = a) :=
    fun h => p0 (h.1 w0 h0)
  simp [epistemicGate, hn, nr, nd]

theorem open_domain_other_holder_does_not_answer {World Holder Value Answer : Type*}
    (Ω : Set World) (R : World → Holder → Value → Prop) (hq other : Holder)
    (_different : other ≠ hq) (v0 : Value) (whAnswer : World → Answer)
    (_otherAttested : ∀ w ∈ Ω, R w other v0)
    (w0 w1 : World) (h0 : w0 ∈ Ω) (h1 : w1 ∈ Ω)
    (noAsked : ¬ ∃ x, R w0 hq x) (yesAsked : R w1 hq v0) :
    epistemicGate Ω (fun w => ∃ x, R w hq x) whAnswer = .unverified_presupposition ∧
    epistemicGate Ω (fun _ => True)
      (fun w => @decide (R w hq v0) (Classical.propDecidable _)) = .unverified_presupposition := by
  classical
  refine ⟨mixed_presupposition_is_unverified Ω _ whAnswer w0 w1 h0 h1 noAsked ⟨v0, yesAsked⟩, ?_⟩
  have no0 : ¬ R w0 hq v0 := fun h => noAsked ⟨v0, h⟩
  have differentAnswers : ¬ ∃ a : Bool, ∀ w ∈ Ω, decide (R w hq v0) = a := by
    rintro ⟨a, ha⟩
    have e0 := ha w0 h0
    have e1 := ha w1 h1
    simp [no0] at e0
    simp [yesAsked] at e1
    exact Bool.false_ne_true (e0.symm.trans e1)
  have nr : ¬ ∀ w ∈ Ω, ¬ True := fun h => h w0 h0 trivial
  have nd : ¬ ((∀ w ∈ Ω, True) ∧ ∃ a : Bool, ∀ w ∈ Ω, decide (R w hq v0) = a) :=
    fun h => differentAnswers h.2
  rw [epistemicGate, ite_eq_left (show Ω.Nonempty from ⟨w0, h0⟩),
    ite_eq_right nr, ite_eq_right nd]

inductive Maker | Caroline | friend
  deriving DecidableEq

def madeBowl (w : Bool) (h : Maker) (_bowl : Unit) : Prop :=
  h = .friend ∨ (h = .Caroline ∧ w = true)

/-- Without exclusivity both worlds attest the friend's bowl; adding the verified
exclusive-maker constraint removes exactly the Caroline-making world. -/
theorem c84b_caroline_bowl_friend :
    (∀ w : Bool, madeBowl w .friend ()) ∧
    epistemicGate ({false} : Set Bool) (fun w => ∃ x, madeBowl w .Caroline x)
      (fun _ => ()) = .refuted_presupposition ∧
    epistemicGate ({false} : Set Bool) (fun _ => True)
      (fun w => @decide (madeBowl w .Caroline ()) (Classical.propDecidable _)) = .direct_attested ∧
    epistemicGate (Set.univ : Set Bool) (fun w => ∃ x, madeBowl w .Caroline x)
      (fun _ => ()) = .unverified_presupposition ∧
    epistemicGate (Set.univ : Set Bool) (fun _ => True)
      (fun w => @decide (madeBowl w .Caroline ()) (Classical.propDecidable _)) =
        .unverified_presupposition := by
  classical
  have polar := polar_vs_wh_presupposition_dichotomy ({false} : Set Bool)
    (by simp) madeBowl Maker.Caroline () (fun _ => ()) (by simp [madeBowl])
  have openWorld := open_domain_other_holder_does_not_answer (Set.univ : Set Bool)
    madeBowl Maker.Caroline Maker.friend (by decide) () (fun _ => ())
    (by simp [madeBowl]) false true (by simp) (by simp)
    (by simp [madeBowl]) (by simp [madeBowl])
  exact ⟨by simp [madeBowl], polar.1, polar.2.1, openWorld.1, openWorld.2⟩

/-- Scope refutation is reused from S.12--S.15; a wrong holder/claim or stale version
cannot manufacture the counterexample required by the world-based gate above. -/
theorem scoped_refutation_uses_existing_authority {Claim Version : Type*}
    [DecidableEq Claim] [DecidableEq Version] (claim : Claim) (version : Version)
    (cert : Option (UMScopeRefutationCert Claim Version)) :
    umScopedEpistemicTransition claim version false false false cert = .refuted_presupposition ↔
      ∃ c, cert = some c ∧ c.targetClaim = claim ∧ c.scopeVersion = version ∧
        c.refutesPresupposition = true := by
  simpa using um_scoped_refutation_iff claim version false false false cert

end EpistemicGate

section ColumnarSnapshot

variable {U Edge : Type*} [DecidableEq U]

structure CompiledRow (U Edge : Type*) where
  eligible : Bool
  referential : Finset U
  slotHyperedges : Finset Edge

structure ColumnarSnapshot (U Edge : Type*) where
  generation : ℕ
  base : Finset U
  columns : U → CompiledRow U Edge

def compileSnapshot (g : ℕ) (base : Finset U) (P : U → Bool)
    (Dref : U → Finset U) (hyperedges : U → Finset Edge) : ColumnarSnapshot U Edge :=
  ⟨g, base, fun u => ⟨P u, Dref u, hyperedges u⟩⟩

inductive VerificationAction (U : Type*) | generationStamp (g : ℕ) | verifyRow (u : U)

abbrev RowLookup (U Edge : Type*) := U → Option (CompiledRow U Edge)

/-- The row read and the trace entry originate in the same installation step. -/
def installRows (verify : U → CompiledRow U Edge) (base : RowLookup U Edge) :
    List U → RowLookup U Edge × List (VerificationAction U)
  | [] => (base, [])
  | u :: us =>
    let rest := installRows verify base us
    let row := verify u
    (Function.update rest.1 u (some row), .verifyRow u :: rest.2)

theorem installRows_spec (verify : U → CompiledRow U Edge) (base : RowLookup U Edge)
    (rows : List U) :
    (installRows verify base rows).1 = (fun u => if u ∈ rows then some (verify u) else base u) ∧
    (installRows verify base rows).2 = rows.map VerificationAction.verifyRow := by
  induction rows with
  | nil => simp [installRows]
  | cons u us ih =>
    refine ⟨?_, by simp [installRows, ih.2]⟩
    funext x
    by_cases h : x = u <;> simp [installRows, Function.update, ih.1, h]

def ColumnarSnapshot.baseLookup (snap : ColumnarSnapshot U Edge) (tomb : Finset U) : RowLookup U Edge :=
  fun u => if u ∈ snap.base ∧ u ∉ tomb then some (snap.columns u) else none

/-- Check the stamp once before exposing any column. The delta overwrites even a
tombstoned base row, and the installed table shares the verified delta reads. -/
noncomputable def overlayLookup (expected : ℕ) (snap : ColumnarSnapshot U Edge) (tomb delta : Finset U)
    (verify : U → CompiledRow U Edge) : Option (RowLookup U Edge) × List (VerificationAction U) :=
  if snap.generation = expected then
    let installed := installRows verify (snap.baseLookup tomb) delta.toList
    (some installed.1, .generationStamp snap.generation :: installed.2)
  else (none, [.generationStamp snap.generation])

theorem overlay_stale_generation (expected : ℕ) (snap : ColumnarSnapshot U Edge)
    (tomb delta : Finset U) (verify : U → CompiledRow U Edge) (stale : snap.generation ≠ expected) :
    overlayLookup expected snap tomb delta verify = (none, [.generationStamp snap.generation]) := by
  simp [overlayLookup, stale]

def recomputeLookup (base tomb delta : Finset U) (frozen fresh : U → CompiledRow U Edge) :
    RowLookup U Edge := fun u =>
  if u ∈ (base \ tomb) ∪ delta then some (if u ∈ delta then fresh u else frozen u) else none

/-- Both dependency columns contribute successors. A missing or ineligible row
cannot enter the closure, even when a predecessor names its ID. -/
def columnStep (lookup : RowLookup U Edge) (seeds : Finset U) (targets : Edge → Finset U) :
    Set U →o Set U where
  toFun reached := {v | (∃ row, lookup v = some row ∧ row.eligible = true) ∧
    (v ∈ seeds ∨ ∃ u ∈ reached, ∃ row, lookup u = some row ∧
      (v ∈ row.referential ∨ ∃ e ∈ row.slotHyperedges, v ∈ targets e))}
  monotone' := by
    rintro X Y h v ⟨eligible, root | ⟨u,hu,row,read,edge⟩⟩
    · exact ⟨eligible, Or.inl root⟩
    · exact ⟨eligible, Or.inr ⟨u,h hu,row,read,edge⟩⟩

/-- With both IDs present and eligible, losing the only dependency column
changes reachability. Either column can independently carry that dependency. -/
theorem missing_column_changes_closure :
    let table (ref edge : Bool) : RowLookup Bool Unit := fun u =>
      some ⟨true, if !u && ref then {true} else ∅, if !u && edge then {()} else ∅⟩
    let F := fun ref edge => columnStep (table ref edge) {false} (fun _ => {true})
    true ∈ (F true false).lfp ∧ true ∈ (F false true).lfp ∧ true ∉ (F false false).lfp := by
  intro table F
  have root (r e : Bool) : false ∈ (F r e).lfp := by
    rw [← (F r e).map_lfp]
    exact ⟨⟨_, rfl, rfl⟩, Or.inl (by simp)⟩
  constructor
  · rw [← (F true false).map_lfp]
    exact ⟨⟨_, rfl, rfl⟩, Or.inr ⟨false, root _ _, _, rfl, Or.inl (by decide)⟩⟩
  constructor
  · rw [← (F false true).map_lfp]
    exact ⟨⟨_, rfl, rfl⟩, Or.inr ⟨false, root _ _, _, rfl, Or.inr ⟨(), by decide, by decide⟩⟩⟩
  · have closed : (F false false).lfp ⊆ ({false} : Set Bool) := by
      apply (F false false).lfp_le
      rintro u ⟨_, seed | ⟨v, _, row, hr, edge⟩⟩
      · simpa using seed
      · simp [table] at hr
        subst row
        simp at edge
    intro h
    exact Bool.noConfusion (closed h : true = false)

def verificationWork (Cverify : ℕ) : List (VerificationAction U) → ℕ
  | [] => 0
  | .generationStamp _ :: rest => 1 + verificationWork Cverify rest
  | .verifyRow _ :: rest => Cverify + verificationWork Cverify rest

omit [DecidableEq U] in
theorem verification_row_trace_cost (Cverify : ℕ) (rows : List U) :
    verificationWork Cverify (rows.map VerificationAction.verifyRow) = rows.length * Cverify := by
  induction rows with
  | nil => simp [verificationWork]
  | cons u rest ih => simp [verificationWork, ih, Nat.add_mul, Nat.add_comm]

/-- The published lookup, least fixed point, and verification bill all come from
one generation-checked run. Fresh delta rows may differ from the base columns. -/
theorem columnar_snapshot_overlay_homomorphism
    (g : ℕ) (base tomb delta seeds : Finset U) (P : U → Bool) (Dref : U → Finset U)
    (hyperedges : U → Finset Edge) (fresh : U → CompiledRow U Edge)
    (targets : Edge → Finset U) (Cverify : ℕ) :
    let snap := compileSnapshot g base P Dref hyperedges
    let run := overlayLookup g snap tomb delta fresh
    let merged := recomputeLookup base tomb delta snap.columns fresh
    ∃ table, run.1 = some table ∧ (∀ u, table u = merged u) ∧
      (columnStep table seeds targets).lfp = (columnStep merged seeds targets).lfp ∧
      verificationWork Cverify run.2 = 1 + delta.card * Cverify ∧
      verificationWork Cverify (installRows snap.columns (fun _ => none) base.toList).2 =
        base.card * Cverify := by
  dsimp only
  let snap := compileSnapshot g base P Dref hyperedges
  let baseRows := snap.baseLookup tomb
  let installed := installRows fresh baseRows delta.toList
  have spec := installRows_spec fresh baseRows delta.toList
  have eq : installed.1 = recomputeLookup base tomb delta snap.columns fresh := by
    rw [show installed.1 = _ from spec.1]
    funext u
    by_cases hd : u ∈ delta <;> by_cases hb : u ∈ base <;> by_cases ht : u ∈ tomb <;>
      simp [baseRows, ColumnarSnapshot.baseLookup, snap, compileSnapshot, recomputeLookup, hd, hb, ht]
  have checked : overlayLookup g snap tomb delta fresh =
      (some installed.1, .generationStamp g :: installed.2) := by
    rw [overlayLookup, ite_eq_left (show snap.generation = g from rfl)]
    rfl
  refine ⟨installed.1, congrArg Prod.fst checked,
    congrFun eq, ?_, ?_, ?_⟩
  · rw [eq]
  · rw [checked]
    change verificationWork Cverify (.generationStamp g :: installed.2) = _
    simp [verificationWork, show installed.2 = _ from spec.2, verification_row_trace_cost]
  · rw [(installRows_spec _ _ _).2, verification_row_trace_cost, Finset.length_toList]

end ColumnarSnapshot

end AlayaFormal.JointExecution.DialogueBundle
