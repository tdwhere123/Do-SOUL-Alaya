module

public import Mathlib

@[expose] public section

namespace AlayaFormal.Stage4Reconstruction.WholeResourceComposition

/-! ## Induced connectivity and the edge-cut characterization of a tree

An edge generator lists each undirected edge in either orientation. Paths may
traverse it both ways. Acyclicity means every edge is a bridge, witnessed by a
cut crossed by that edge alone. In particular loops cannot satisfy the cut. -/

abbrev Graph (V : Type) := V → V → Prop

inductive PathIn {V : Type} (G : Graph V) (P : V → Prop) : V → V → Prop
  | here {u} : P u → PathIn G P u u
  | edge {u v} : P u → P v → G u v → PathIn G P u v
  | reverse {u v} : PathIn G P u v → PathIn G P v u
  | join {u v w} : PathIn G P u v → PathIn G P v w → PathIn G P u w

variable {U V : Type} {G : Graph V} {P : V → Prop}

theorem PathIn.map {H : Graph U} {Q : U → Prop} (f : V → U)
    (adj : ∀ a b, G a b → H (f a) (f b)) (mem : ∀ a, P a → Q (f a))
    {a b} (h : PathIn G P a b) : PathIn H Q (f a) (f b) := by
  induction h with
  | here ha => exact .here (mem _ ha)
  | edge ha hb e => exact .edge (mem _ ha) (mem _ hb) (adj _ _ e)
  | reverse _ ih => exact ih.reverse
  | join _ _ ih ij => exact ih.join ij

theorem PathIn.constant {a b} (h : PathIn G P a b) (cut : V → Prop)
    (closed : ∀ u v, P u → P v → G u v → (cut u ↔ cut v)) : cut a ↔ cut b := by
  induction h with
  | here => exact Iff.rfl
  | edge ha hb e => exact closed _ _ ha hb e
  | reverse _ ih => exact ih.symm
  | join _ _ ih ij => exact ih.trans ij

/-- For absent variables RIP is pairwise and empty. Birth hosts additionally
require an actual vertex. -/
def ConnectedOn (G : Graph V) (P : V → Prop) : Prop :=
  ∀ a b, P a → P b → PathIn G P a b

def Acyclic (G : Graph V) : Prop :=
  ∀ x y, G x y → ∃ cut : V → Prop, cut x ∧ ¬ cut y ∧
    ∀ a b, G a b → (cut a ↔ cut b) ∨ (a = x ∧ b = y) ∨ (a = y ∧ b = x)

structure IsTree (G : Graph V) : Prop where
  inhabited : Nonempty V
  connected : ConnectedOn G (fun _ => True)
  acyclic : Acyclic G

/-! ## U1. Boundary bags on a finite chain of epochs -/

section Windows

variable {E : ℕ} {W : Fin E → Type} {Var : Type}

structure Epochs (W : Fin E → Type) (Var : Type) where
  positive : 1 ≤ E
  finite : ∀ e, Fintype (W e)
  graph : ∀ e, Graph (W e)
  tree : ∀ e, IsTree (graph e)
  bag : ∀ e, W e → Finset Var
  entry : ∀ e, W e
  exit : ∀ e, W e
  prev : Fin E → Finset Var
  next : Fin E → Finset Var
  first : ∀ e, e.val = 0 → prev e = ∅
  last : ∀ e, e.val + 1 = E → next e = ∅
  agree : ∀ i j : Fin E, i.val + 1 = j.val → next i = prev j
  entryCovers : ∀ e, prev e ⊆ bag e (entry e)
  exitCovers : ∀ e, next e ⊆ bag e (exit e)
  factors : Fin E → Finset (Finset Var)
  covers : ∀ e C, C ∈ factors e → ∃ u, C ⊆ bag e u
  rip : ∀ e v, ConnectedOn (graph e) (fun u => v ∈ bag e u)
  contiguous : ∀ i j (a : W i) (b : W j) v, v ∈ bag i a → v ∈ bag j b →
    ∀ e : Fin E, i.val ≤ e.val → e.val < j.val → v ∈ next e

variable (D : Epochs W Var)

inductive splicedTree : Sigma W → Sigma W → Prop
  | inside (e) (a b : W e) : D.graph e a b → splicedTree ⟨e, a⟩ ⟨e, b⟩
  | bridge (i j : Fin E) : i.val + 1 = j.val →
      splicedTree ⟨i, D.exit i⟩ ⟨j, D.entry j⟩

def splicedBag (z : Sigma W) := D.bag z.1 z.2

private theorem walkForward (Q : Sigma W → Prop)
    (within : ∀ i, ConnectedOn (D.graph i) (fun a => Q ⟨i, a⟩))
    (across : ∀ i j (a : W i) (b : W j), Q ⟨i, a⟩ → Q ⟨j, b⟩ → i.val < j.val →
      ∀ k : Fin E, i.val + 1 = k.val → Q ⟨i, D.exit i⟩ ∧ Q ⟨k, D.entry k⟩)
    (n : ℕ) (i j : Fin E) (a : W i) (b : W j) (ha : Q ⟨i, a⟩) (hb : Q ⟨j, b⟩)
    (gap : i.val + n = j.val) : PathIn (splicedTree D) Q ⟨i, a⟩ ⟨j, b⟩ := by
  have liftLocal (e) (x y : W e) (hx : Q ⟨e, x⟩) (hy : Q ⟨e, y⟩) :
      PathIn (splicedTree D) Q ⟨e, x⟩ ⟨e, y⟩ :=
    (within e x y hx hy).map (Sigma.mk e) (splicedTree.inside e) (fun _ h => h)
  induction n generalizing i a with
  | zero =>
    have he : i = j := Fin.ext gap
    subst j
    exact liftLocal i a b ha hb
  | succ n ih =>
    let k : Fin E := ⟨i.val + 1, by omega⟩
    obtain ⟨hx, hy⟩ := across i j a b ha hb (by omega) k rfl
    exact (liftLocal i a _ ha hx).join
      ((PathIn.edge hx hy (.bridge i k rfl)).join (ih k _ hy (by dsimp [k]; omega)))

private theorem spliceConnected (Q : Sigma W → Prop)
    (within : ∀ i, ConnectedOn (D.graph i) (fun a => Q ⟨i, a⟩))
    (across : ∀ i j (a : W i) (b : W j), Q ⟨i, a⟩ → Q ⟨j, b⟩ → i.val < j.val →
      ∀ k : Fin E, i.val + 1 = k.val → Q ⟨i, D.exit i⟩ ∧ Q ⟨k, D.entry k⟩) :
    ConnectedOn (splicedTree D) Q := by
  rintro ⟨i, a⟩ ⟨j, b⟩ ha hb
  rcases le_total i.val j.val with hij | hji
  · exact walkForward D Q within across (j.val - i.val) i j a b ha hb (by omega)
  · exact (walkForward D Q within across (i.val - j.val) j i b a hb ha (by omega)).reverse

/-- Extend the two colors of a local cut constantly to the left and right,
using the color at the endpoint to which each side attaches. -/
private def extendCut (e : Fin E) (c : W e → Prop) (z : Sigma W) : Prop :=
  if h : z.1 = e then c (h ▸ z.2)
  else if z.1.val < e.val then c (D.entry e) else c (D.exit e)

private theorem insideCut (e : Fin E) (x y : W e) (h : D.graph e x y) :
    ∃ cut : Sigma W → Prop, cut ⟨e, x⟩ ∧ ¬ cut ⟨e, y⟩ ∧
      ∀ a b, splicedTree D a b → (cut a ↔ cut b) ∨
        (a = ⟨e, x⟩ ∧ b = ⟨e, y⟩) ∨ (a = ⟨e, y⟩ ∧ b = ⟨e, x⟩) := by
  obtain ⟨c, hx, hy, hc⟩ := (D.tree e).acyclic x y h
  refine ⟨extendCut D e c, by simpa [extendCut] using hx, by simpa [extendCut] using hy, ?_⟩
  intro a b hab
  cases hab with
  | inside i u v huv =>
    by_cases hi : i = e
    · subst i
      rcases hc u v huv with hsame | ⟨rfl, rfl⟩ | ⟨rfl, rfl⟩
      · exact .inl (by simpa [extendCut] using hsame)
      · exact .inr (.inl ⟨rfl, rfl⟩)
      · exact .inr (.inr ⟨rfl, rfl⟩)
    · left
      simp [extendCut, hi]
  | bridge i j hij =>
    left
    by_cases hi : i = e
    · subst i
      simp [extendCut, show j ≠ e by omega, show ¬ j.val < e.val by omega]
    by_cases hj : j = e
    · subst j
      simp [extendCut, hi, show i.val < e.val by omega]
    simp [extendCut, hi, hj, show i.val < e.val ↔ j.val < e.val by omega]

theorem u1_spliced_isTree : IsTree (splicedTree D) := by
  let first : Fin E := ⟨0, D.positive⟩
  refine ⟨⟨⟨first, D.entry first⟩⟩, ?_, ?_⟩
  · exact spliceConnected D _ (fun i => (D.tree i).connected)
      (fun _ _ _ _ _ _ _ _ _ => ⟨trivial, trivial⟩)
  intro x y h
  cases h with
  | inside e a b hab => exact insideCut D e a b hab
  | bridge i j hij =>
    refine ⟨fun z => z.1.val ≤ i.val, le_rfl, by dsimp; omega, ?_⟩
    intro a b hab
    cases hab with
    | inside => exact .inl Iff.rfl
    | bridge k l hkl =>
      by_cases hki : k = i
      · subst k
        have hlj : l = j := by omega
        subst l
        exact .inr (.inl ⟨rfl, rfl⟩)
      · left
        dsimp
        omega

theorem u1_spliced_factor_coverage (e : Fin E) (C : Finset Var) (h : C ∈ D.factors e) :
    ∃ u : W e, C ⊆ splicedBag D ⟨e, u⟩ := D.covers e C h

theorem u1_spliced_global_rip (v : Var) :
    ConnectedOn (splicedTree D) (fun z => v ∈ splicedBag D z) := by
  apply spliceConnected D _ (fun i => D.rip i v)
  intro i j a b ha hb hij k hk
  have h := D.contiguous i j a b v ha hb i le_rfl hij
  exact ⟨D.exitCovers i h, D.entryCovers k (D.agree i k hk ▸ h)⟩

theorem u1_max_bag_table_product_invariant (domSize : Var → ℕ) (K₀ : ℕ)
    (bound : ∀ e, letI := D.finite e;
                  Finset.univ.sup (fun u : W e => ∏ v ∈ D.bag e u, domSize v) ≤ K₀) :
    letI := D.finite
    Finset.univ.sup (fun z : Sigma W => ∏ v ∈ splicedBag D z, domSize v) ≤ K₀ := by
  let := D.finite
  apply Finset.sup_le
  rintro ⟨e, u⟩ _
  exact (Finset.le_sup (f := fun a : W e => ∏ v ∈ D.bag e a, domSize v)
    (Finset.mem_univ u)).trans (bound e)

end Windows

/-! ## U1. Causal order and complete backward messages

A visible state is a binary separator assignment and a natural residual budget.
The action consumes any affordable integral amount. Only after that choice does
the environment reveal a bit. Policies may remember every preceding bit.
The horizon index counts down and permits different data at every epoch. -/

abbrev Bit := Fin 2

def mismatch (a x : Bit) : ℚ := if a ≠ x then 1 else 0

theorem u1_mixed_quantifier_noncommutativity :
    (Finset.univ.inf' Finset.univ_nonempty fun a : Bit =>
      Finset.univ.sup' Finset.univ_nonempty (mismatch a)) = 1 ∧
    (Finset.univ.sup' Finset.univ_nonempty fun x : Bit =>
      Finset.univ.inf' Finset.univ_nonempty (fun a => mismatch a x)) = 0 ∧
    (1 : ℚ) ≠ 0 := by decide

structure Chain where
  update : ℕ → Bit → ℕ → Bit → Bit
  loss : ℕ → Bit → ℕ → Bit → ℚ
  terminal : Bit → ℕ → ℚ

abbrev CausalPolicy := ℕ → Bit → (b : ℕ) → List Bit → Fin (b + 1)
abbrev Message := Bit → ℕ → ℚ

def moveValue (D : Chain) (n : ℕ) (tail : Message) (s : Bit) (b : ℕ)
    (a : Fin (b + 1)) : ℚ :=
  Finset.univ.sup' Finset.univ_nonempty fun x =>
    D.loss n s a.val x + tail (D.update n s a.val x) (b - a.val)

def backward (D : Chain) : ℕ → Message
  | 0 => D.terminal
  | n + 1 => fun s b =>
      Finset.univ.inf' Finset.univ_nonempty (moveValue D n (backward D n) s b)

/-- Forward evaluation of one fixed policy against all observation branches.
The history is extended separately in the two subtrees. -/
def policyLoss (D : Chain) (π : CausalPolicy) : ℕ → Bit → ℕ → List Bit → ℚ
  | 0, s, b, _ => D.terminal s b
  | n + 1, s, b, h =>
      let a := π n s b h
      Finset.univ.sup' Finset.univ_nonempty fun x =>
        D.loss n s a.val x +
          policyLoss D π n (D.update n s a.val x) (b - a.val) (x :: h)

theorem attainingMove (D : Chain) (n : ℕ) (s : Bit) (b : ℕ) :
    ∃ a, backward D (n + 1) s b = moveValue D n (backward D n) s b a := by
  obtain ⟨a, _, ha⟩ := Finset.exists_mem_eq_inf' Finset.univ_nonempty
    (moveValue D n (backward D n) s b)
  exact ⟨a, ha⟩

noncomputable def extractPolicy (D : Chain) : CausalPolicy :=
  fun n s b _ => (attainingMove D n s b).choose

theorem u1_spliced_causal_dp_exact (D : Chain) (N : ℕ) (s : Bit) (b : ℕ) (h : List Bit) :
    policyLoss D (extractPolicy D) N s b h = backward D N s b ∧
    IsLeast (Set.range (fun π => policyLoss D π N s b h)) (backward D N s b) := by
  induction N generalizing s b h with
  | zero => exact ⟨rfl, ⟨extractPolicy D, rfl⟩, by rintro _ ⟨π, rfl⟩; exact le_rfl⟩
  | succ n ih =>
    have exactLoss : policyLoss D (extractPolicy D) (n + 1) s b h =
        backward D (n + 1) s b := by
      rw [policyLoss, (attainingMove D n s b).choose_spec]
      simp only [moveValue, extractPolicy, fun s b h => (ih s b h).1]
    refine ⟨exactLoss, ⟨extractPolicy D, exactLoss⟩, ?_⟩
    rintro _ ⟨π, rfl⟩
    let a := π n s b h
    change backward D (n + 1) s b ≤ policyLoss D π (n + 1) s b h
    rw [backward, policyLoss]
    apply le_trans (Finset.inf'_le _ (Finset.mem_univ a))
    unfold moveValue
    apply Finset.sup'_le
    intro x hx
    apply le_trans _ (Finset.le_sup' _ hx)
    exact add_le_add le_rfl ((ih _ _ (x :: h)).2.2 ⟨π, rfl⟩)

/-- A unit can be saved in epoch one to match the newly revealed bit in
epoch two. The same boundary bit has different values at budgets zero and one. -/
def savingsChain : Chain where
  update := fun _ _ _ x => x
  loss := fun n s a _ => if n = 0 then (if a = s.val then 0 else 1) else a
  terminal := fun _ _ => 0

theorem u1_two_epoch_savings :
    backward savingsChain 1 1 0 = 1 ∧ backward savingsChain 1 1 1 = 0 ∧
    backward savingsChain 2 0 1 = 0 ∧
    policyLoss savingsChain (extractPolicy savingsChain) 2 0 1 [] = 0 := by
  rw [(u1_spliced_causal_dp_exact savingsChain 2 0 1 []).1]
  decide +kernel

/-! ## U2. Host-anchored expansion over arbitrary active sets -/

section Anchors

variable {Var F : Type} [Fintype V] [DecidableEq V]

def IsConnectedSubgraph (G : Graph V) (S : Finset V) : Prop :=
  ConnectedOn G (fun u => u ∈ S)

variable [DecidableEq Var] (B₀ : V → Finset Var) (C : F → Finset Var)
  (K : F → Finset V) (live : Var → Prop)

def T₀ (v : Var) : Finset V := Finset.univ.filter (fun u => v ∈ B₀ u)

def BaseHostValid (G : Graph V) (B₀ : V → Finset Var) (live : Var → Prop) : Prop :=
  ∀ v, live v → (T₀ B₀ v).Nonempty ∧ IsConnectedSubgraph G (T₀ B₀ v)

def Anchored (G : Graph V) (B₀ : V → Finset Var) (live : Var → Prop)
    (C : F → Finset Var) (K : F → Finset V) (f : F) : Prop :=
  IsConnectedSubgraph G (K f) ∧
    ∀ v ∈ C f, live v ∧ (K f ∩ T₀ B₀ v).Nonempty

def currentBag (A : Finset F) (u : V) : Finset Var :=
  B₀ u ∪ (A.filter (fun f => u ∈ K f)).biUnion C

def occSet (A : Finset F) (v : Var) : Finset V :=
  Finset.univ.filter (fun u => v ∈ currentBag B₀ C K A u)

theorem u2_occurrence_formula (A : Finset F) (v : Var) :
    occSet B₀ C K A v = T₀ B₀ v ∪ (A.filter (fun f => v ∈ C f)).biUnion K := by
  ext u
  simp only [occSet, currentBag, T₀, Finset.mem_filter, Finset.mem_univ, Finset.mem_union,
    Finset.mem_biUnion, true_and]
  grind

omit [Fintype V] in
private theorem anchoredUnion (core : Finset V) (hc : IsConnectedSubgraph G core)
    (A : Finset F) (ha : ∀ f ∈ A, IsConnectedSubgraph G (K f) ∧ (K f ∩ core).Nonempty) :
    IsConnectedSubgraph G (core ∪ A.biUnion K) := by
  let P := fun u => u ∈ core ∪ A.biUnion K
  have toCore (u : V) (hu : P u) : ∃ w ∈ core, PathIn G P u w := by
    rcases Finset.mem_union.mp hu with h | h
    · exact ⟨u, h, .here hu⟩
    obtain ⟨f, hf, huf⟩ := Finset.mem_biUnion.mp h
    obtain ⟨hk, w, hw⟩ := ha f hf
    obtain ⟨hwf, hwc⟩ := Finset.mem_inter.mp hw
    exact ⟨w, hwc, (hk u w huf hwf).map id (fun _ _ e => e)
      (fun _ hx => Finset.mem_union.mpr (.inr (Finset.mem_biUnion.mpr ⟨f, hf, hx⟩)))⟩
  intro a b ha' hb'
  obtain ⟨u, hu, pa⟩ := toCore a ha'
  obtain ⟨v, hv, pb⟩ := toCore b hb'
  have pc : PathIn G P u v :=
    (hc u v hu hv).map id (fun _ _ e => e) (fun _ hx => Finset.mem_union.mpr (.inl hx))
  exact (pa.join pc).join pb.reverse

theorem u2_base_host_anchored_rip_all_subsets
    (base : BaseHostValid G B₀ live) (A : Finset F)
    (valid : ∀ f ∈ A, Anchored G B₀ live C K f) (v : Var) (hv : live v) :
    (occSet B₀ C K A v).Nonempty ∧ IsConnectedSubgraph G (occSet B₀ C K A v) := by
  rw [u2_occurrence_formula]
  obtain ⟨⟨u, hu⟩, hc⟩ := base v hv
  refine ⟨⟨u, Finset.mem_union.mpr (.inl hu)⟩, anchoredUnion K _ hc _ ?_⟩
  intro f hf
  obtain ⟨ha, hfv⟩ := Finset.mem_filter.mp hf
  exact ⟨(valid f ha).1, ((valid f ha).2 v hfv).2⟩

inductive Edit (F : Type)
  | add (f : F)
  | retract (f : F)

variable [DecidableEq F]

def applyEdit (A : Finset F) : Edit F → Finset F
  | .add f => insert f A
  | .retract f => A.erase f

/-- All histories over a certified pool, including every prefix and repeated
operations. The final bag family factors through the final active set. -/
theorem u2_order_independent (base : BaseHostValid G B₀ live)
    (pool : ∀ f, Anchored G B₀ live C K f) (start : Finset F) (history : List (Edit F))
    (v : Var) (hv : live v) :
    (∀ A ∈ history.scanl applyEdit start, (occSet B₀ C K A v).Nonempty ∧
      IsConnectedSubgraph G (occSet B₀ C K A v)) ∧
    ∀ other : List (Edit F), history.foldl applyEdit start = other.foldl applyEdit start →
      currentBag B₀ C K (history.foldl applyEdit start) =
        currentBag B₀ C K (other.foldl applyEdit start) := by
  refine ⟨fun A _ => u2_base_host_anchored_rip_all_subsets B₀ C K live base A
    (fun f _ => pool f) v hv, ?_⟩
  intro other he
  rw [he]

end Anchors


/-! ## C93. Retraction on the path 0–1–2–3 -/

def path4 : Graph (Fin 4) := fun u v => u.val + 1 = v.val

private theorem intervalConnected (P : Fin 4 → Prop)
    (convex : ∀ a b c, a ≤ b → b ≤ c → P a → P c → P b) :
    ConnectedOn path4 P := by
  have forward (n : ℕ) (a c : Fin 4) (ha : P a) (hc : P c) (h : a.val + n = c.val) :
      PathIn path4 P a c := by
    induction n generalizing a with
    | zero =>
      have he : a = c := Fin.ext h
      subst c
      exact .here ha
    | succ n ih =>
      let b : Fin 4 := ⟨a.val + 1, by omega⟩
      have hb := convex a b c (by change a.val ≤ a.val + 1; omega)
        (by change a.val + 1 ≤ c.val; omega) ha hc
      exact (PathIn.edge ha hb (show path4 a b from rfl)).join (ih b hb (by dsimp [b]; omega))
  intro a c ha hc
  rcases le_total a c with h | h
  · exact forward (c.val - a.val) a c ha hc (by omega)
  · exact (forward (a.val - c.val) c a hc ha (by omega)).reverse

theorem path4_tree : IsTree path4 := by
  refine ⟨inferInstance, intervalConnected _ (by intros; trivial), ?_⟩
  intro x y hxy
  unfold path4 at hxy
  refine ⟨fun z => z.val ≤ x.val, le_rfl, by dsimp; omega, ?_⟩
  intro a b hab
  unfold path4 at hab
  dsimp
  omega

def host4 (u : Fin 4) : Finset Unit := if u = 0 then {()} else ∅
def scope4 (_ : Fin 3) : Finset Unit := {()}
def pool4 : Fin 3 → Finset (Fin 4) := ![{0, 1, 2}, {0, 1, 2, 3}, {0, 1}]
def piggyback : Finset (Fin 4) := {2, 3}

theorem c93_unanchored_retraction_breaks_rip :
    T₀ host4 () = {0} ∧
    IsTree path4 ∧ IsConnectedSubgraph path4 piggyback ∧
    (piggyback ∩ pool4 0).Nonempty ∧ piggyback ∩ T₀ host4 () = ∅ ∧
    ({0} ∪ pool4 0 ∪ piggyback : Finset (Fin 4)) = {0, 1, 2, 3} ∧
    IsConnectedSubgraph path4 ({0} ∪ pool4 0 ∪ piggyback) ∧
    ({0} ∪ piggyback : Finset (Fin 4)) = {0, 2, 3} ∧
    ¬ IsConnectedSubgraph path4 ({0} ∪ piggyback) ∧
    (Finset.univ : Finset (Fin 3)).powerset.card = 8 ∧
    ∀ A : Finset (Fin 3), (occSet host4 scope4 pool4 A ()).Nonempty ∧
      IsConnectedSubgraph path4 (occSet host4 scope4 pool4 A ()) := by
  refine ⟨by decide, path4_tree, intervalConnected _ (by decide), by decide, by decide,
    by decide, intervalConnected _ (by decide), by decide, ?_, by decide, ?_⟩
  · intro hc
    have h := (hc 0 2 (by decide) (by decide)).constant (fun u => u = 0)
      (by unfold path4; decide)
    exact absurd (h.mp rfl) (by decide)
  · have base : BaseHostValid path4 host4 (fun _ => True) := by
      rintro ⟨⟩ _
      exact ⟨by decide, intervalConnected _ (by decide)⟩
    have valid : ∀ f, Anchored path4 host4 (fun _ => True) scope4 pool4 f := by
      intro f
      fin_cases f <;> exact ⟨intervalConnected _ (by decide), by decide⟩
    intro A
    exact u2_base_host_anchored_rip_all_subsets host4 scope4 pool4 _ base A
      (fun f _ => valid f) () trivial


/-! ## Q1. Attribution-free restart fuel -/

section Restart

variable {K : ℕ} (ρ : ℚ) (w : Fin K → ℚ)

/-- Natural floor truncates an integer floor at zero. -/
def stageAlloc (r : ℕ) (j : Fin K) : ℕ := ⌊ρ * w j * 2 ^ r⌋₊

def totalFuel (r : ℕ) : ℕ :=
  ∑ t ∈ Finset.range (r + 1), ∑ j, stageAlloc ρ w t j

private theorem stageBound (hp : 0 < ρ) (hw : ∀ j, 0 < w j)
    (hs : ∑ j, w j ≤ 1) (r : ℕ) :
    ((∑ j, stageAlloc ρ w r j : ℕ) : ℚ) ≤ ρ * 2 ^ r := by
  push_cast
  calc
    _ ≤ ∑ j, ρ * w j * 2 ^ r := by
      apply Finset.sum_le_sum
      intro j _
      exact Nat.floor_le (mul_nonneg (mul_nonneg hp.le (hw j).le) (by positivity))
    _ = ρ * (∑ j, w j) * 2 ^ r := by rw [Finset.mul_sum, Finset.sum_mul]
    _ ≤ ρ * 2 ^ r := by
      have hpool : ρ * (∑ j, w j) ≤ ρ := by simpa using mul_le_mul_of_nonneg_left hs hp.le
      exact mul_le_mul_of_nonneg_right hpool (by positivity)

private theorem cumulativeBound (hp : 0 < ρ) (hw : ∀ j, 0 < w j)
    (hs : ∑ j, w j ≤ 1) (r : ℕ) :
    (totalFuel ρ w r : ℚ) ≤ ρ * (2 ^ (r + 1) - 1) := by
  unfold totalFuel
  induction r with
  | zero => simpa [show (2 : ℚ) - 1 = 1 by norm_num] using stageBound ρ w hp hw hs 0
  | succ r ih =>
    rw [Finset.sum_range_succ, Nat.cast_add, pow_succ _ (r + 1)]
    linarith [stageBound ρ w hp hw hs (r + 1)]

/-- The designated protocol supplies a witness that the finite menu is
nonempty. Charge every allocation of the successful stage, even after the
certificate could already have been returned. -/
theorem q1_doubling_restart_fuel_bound (hp : 0 < ρ) (hρ : ρ ≤ 1)
    (hw : ∀ j, 0 < w j) (hs : ∑ j, w j ≤ 1) (i : Fin K) (p : ℕ) (h : 1 ≤ p) :
    ∃ r, p ≤ stageAlloc ρ w r i ∧ (∀ t < r, stageAlloc ρ w t i < p) ∧
      (totalFuel ρ w r : ℚ) < 4 * p / w i ∧ (totalFuel ρ w r : ℚ) < 4 * p / (ρ * w i) := by
  have hi := hw i
  have hpos := mul_pos hp hi
  have hwi : w i ≤ 1 :=
    (Finset.single_le_sum (s := Finset.univ) (f := w) (fun j _ => (hw j).le)
      (Finset.mem_univ i)).trans hs
  have hshare : ρ * w i ≤ w i := by simpa using mul_le_mul_of_nonneg_right hρ hi.le
  have hreach : ∃ t, p ≤ stageAlloc ρ w t i := by
    obtain ⟨t, ht⟩ := pow_unbounded_of_one_lt ((p : ℚ) / (ρ * w i)) (by norm_num : (1 : ℚ) < 2)
    refine ⟨t, Nat.le_floor ?_⟩
    rw [mul_comm (ρ * w i)]
    exact ((div_lt_iff₀ hpos).mp ht).le
  let r := Nat.find hreach
  have earlier (t : ℕ) (ht : t < r) : stageAlloc ρ w t i < p :=
    lt_of_not_ge (Nat.find_min hreach ht)
  have scale : ρ * w i * 2 ^ (r + 1) < 4 * p := by
    cases hr : r with
    | zero =>
      have hcast : (1 : ℚ) ≤ p := by exact_mod_cast h
      norm_num
      linarith
    | succ t =>
      have prev : ρ * w i * 2 ^ t < p :=
        lt_of_not_ge (fun hprev => (earlier t (by omega)).not_ge (Nat.le_floor hprev))
      rw [pow_succ, pow_succ]
      linarith
  have tight : (totalFuel ρ w r : ℚ) < 4 * p / w i := by
    apply (lt_div_iff₀ hi).mpr
    have spent := mul_le_mul_of_nonneg_right (cumulativeBound ρ w hp hw hs r) hi.le
    linarith
  exact ⟨r, Nat.find_spec hreach, earlier, tight,
    tight.trans_le (div_le_div_of_nonneg_left (by positivity) hpos hshare)⟩

end Restart


/-! ## Q1. Static shared proof certificates

A marked atom has an OR choice of rules. Each rule consumes all its premises.
The finite derivations below witness grounding, but the certificate and cost
use one bit per atom and rule even when several derivations reuse them.
Equation (8.2) allows surplus enabled rules with unmarked heads. These rules
still need grounded inputs and are charged, without asserting their heads. -/

section Certificates

variable {nV nR : ℕ}

structure RuleBase (nV nR : ℕ) where
  head : Fin nR → Fin nV
  prem : Fin nR → Finset (Fin nV)
  earlier : ∀ r, ∀ p ∈ prem r, p < head r

variable (R : RuleBase nV nR) (goal : Fin nV) (y : Fin nV → Bool) (x : Fin nR → Bool)

def binaryConstraints : Prop :=
  y goal = true ∧
    (∀ r, ∀ p ∈ R.prem r, x r = true → y p = true) ∧
    ∀ v, y v = true → ∃ r, R.head r = v ∧ x r = true

instance : Decidable (binaryConstraints R goal y x) := by
  unfold binaryConstraints
  infer_instance

def verifySharedProofDag : Bool := decide (binaryConstraints R goal y x)

inductive Grounded : Fin nV → Prop
  | fire (r : Fin nR) : x r = true → y (R.head r) = true →
      (∀ p ∈ R.prem r, Grounded p) → Grounded (R.head r)

def SharedProofDag : Prop :=
  Grounded R y x goal ∧
    (∀ v, y v = true → Grounded R y x v) ∧
    ∀ r, x r = true → ∀ p ∈ R.prem r, Grounded R y x p

theorem Grounded.marked {v} (h : Grounded R y x v) : y v = true := by
  cases h with
  | fire _ _ hy _ => exact hy

theorem q1_acyclic_or_and_shared_proof_dag_equiv :
    binaryConstraints R goal y x ↔ SharedProofDag R goal y x := by
  constructor
  · rintro ⟨hg, inputs, support⟩
    have derive (v : Fin nV) : y v = true → Grounded R y x v := by
      induction v using WellFoundedLT.induction with
      | ind v ih =>
        intro hv
        obtain ⟨r, rfl, hr⟩ := support v hv
        exact .fire r hr hv (fun p hp => ih p (R.earlier r p hp) (inputs r p hp hr))
    exact ⟨derive goal hg, derive, fun r hr p hp => derive p (inputs r p hp hr)⟩
  · rintro ⟨hg, derive, inputs⟩
    refine ⟨hg.marked, fun r p hp hr => (inputs r hr p hp).marked, ?_⟩
    intro v hv
    cases derive v hv with
    | fire r hr _ _ => exact ⟨r, rfl, hr⟩

theorem verifySharedProofDag_correct :
    verifySharedProofDag R goal y x = true ↔ SharedProofDag R goal y x := by
  rw [verifySharedProofDag, decide_eq_true_eq, q1_acyclic_or_and_shared_proof_dag_equiv]

def dagCost (atoms : Fin nV → ℚ) (rules : Fin nR → ℚ) : ℚ :=
  (∑ v, if y v then atoms v else 0) + ∑ r, if x r then rules r else 0

/-- Equality of attainable cost sets preserves the minimum and infeasibility. -/
theorem q1_shared_costs (atoms : Fin nV → ℚ) (rules : Fin nR → ℚ) :
    {c | ∃ y x, binaryConstraints R goal y x ∧ dagCost y x atoms rules = c} =
    {c | ∃ y x, SharedProofDag R goal y x ∧ dagCost y x atoms rules = c} := by
  simp only [q1_acyclic_or_and_shared_proof_dag_equiv]

def diamond : RuleBase 4 4 where
  head := id
  prem := ![∅, {0}, {0}, {1, 2}]
  earlier := by decide

theorem q1_shared_premise_witness :
    0 ∈ diamond.prem 1 ∧ 0 ∈ diamond.prem 2 ∧
    verifySharedProofDag diamond 3 (fun _ => true) (fun _ => true) = true ∧
    dagCost (nV := 4) (nR := 4) (fun _ => true) (fun _ => true) (fun _ => 1) (fun _ => 1) = 8 ∧
    verifySharedProofDag diamond 3 ![false, true, true, true] (fun _ => true) = false ∧
    verifySharedProofDag diamond 3 (fun _ => true) ![false, true, true, true] = false := by
  exact ⟨by decide, by decide, by decide, by norm_num [dagCost], by decide, by decide⟩

end Certificates


/-! ## C2(a). Atomic reservations on every feedback path

The incumbent is an executable fallback. A new one replaces it only after
both hard tests pass. Finishing pays the incumbent and takes its peak into
account, including on a refused migration. The feedback function may select
any next quote at each step, without a statistical premise. -/

structure Incumbent where
  id : ℕ
  cost : ℚ
  peak : ℚ
  costNonneg : 0 ≤ cost
  peakNonneg : 0 ≤ peak

structure Chunk where
  chunkCost : ℚ
  migrateCost : ℚ
  coexist : ℚ
  next : Incumbent
  chunkNonneg : 0 ≤ chunkCost
  migrateNonneg : 0 ≤ migrateCost
  coexistNonneg : 0 ≤ coexist

structure Machine where
  spent : ℚ
  peak : ℚ
  incumbent : Incumbent

structure Outcome where
  total : ℚ
  peak : ℚ
  delivered : ℕ
  steps : ℕ

def initial (i : Incumbent) : Machine := ⟨0, 0, i⟩

def advance (s : Machine) (c : Chunk) : Machine :=
  ⟨s.spent + c.chunkCost + c.migrateCost, max s.peak c.coexist, c.next⟩

def reserve (B M : ℚ) (s : Machine) (c : Chunk) : Bool :=
  decide (s.spent + c.chunkCost + c.migrateCost + c.next.cost ≤ B ∧
    max c.coexist c.next.peak ≤ M)

def finish (s : Machine) : Outcome :=
  ⟨s.spent + s.incumbent.cost, max s.peak s.incumbent.peak, s.incumbent.id, 0⟩

abbrev Feedback := ℕ → Machine → Option Chunk

def runChunks (B M : ℚ) (feedback : Feedback) : ℕ → Machine → Outcome
  | 0, s => finish s
  | remainingSteps + 1, s =>
    match feedback remainingSteps s with
    | none => finish s
    | some c =>
      if reserve B M s c then
        let later := runChunks B M feedback remainingSteps (advance s c)
        { later with steps := later.steps + 1 }
      else finish s

def Reserved (B M : ℚ) (s : Machine) : Prop :=
  s.spent + s.incumbent.cost ≤ B ∧ s.peak ≤ M ∧ s.incumbent.peak ≤ M

private theorem runSafe (B M : ℚ) (feedback : Feedback) (n : ℕ) (s : Machine)
    (h : Reserved B M s) :
    let r := runChunks B M feedback n s
    r.total ≤ B ∧ r.peak ≤ M ∧ r.steps ≤ n := by
  have stop (t : Machine) (ht : Reserved B M t) (k : ℕ) :
      (finish t).total ≤ B ∧ (finish t).peak ≤ M ∧ (finish t).steps ≤ k :=
    ⟨ht.1, max_le ht.2.1 ht.2.2, Nat.zero_le _⟩
  induction n generalizing s with
  | zero => exact stop s h 0
  | succ n ih =>
    rw [runChunks]
    cases hc : feedback n s with
    | none => exact stop s h _
    | some c =>
      by_cases hgate : reserve B M s c = true
      · simp only [hgate, ↓reduceIte]
        obtain ⟨hbudget, hpeak⟩ := of_decide_eq_true hgate
        have safe : Reserved B M (advance s c) :=
          ⟨hbudget, max_le h.2.1 (max_le_iff.mp hpeak).1, (max_le_iff.mp hpeak).2⟩
        obtain ⟨hcost, hm, hn⟩ := ih (advance s c) safe
        exact ⟨hcost, hm, Nat.succ_le_succ hn⟩
      · simp only [hgate]
        exact stop s h _

theorem c2a_pathwise_hard_budget_and_peak_safe (B₀ M : ℚ) (i : Incumbent)
    (afford : i.cost ≤ B₀) (fits : i.peak ≤ M) (feedback : Feedback) (Nmax : ℕ) :
    let r := runChunks B₀ M feedback Nmax (initial i)
    0 ≤ B₀ ∧ r.total ≤ B₀ ∧ r.peak ≤ M ∧ r.steps ≤ Nmax := by
  exact ⟨i.costNonneg.trans afford, runSafe B₀ M feedback Nmax (initial i)
    ⟨by simpa [initial] using afford, i.peakNonneg.trans fits, fits⟩⟩

def freeChunk (i : Incumbent) : Chunk := ⟨0, 0, 0, i, le_rfl, le_rfl, le_rfl⟩

/-- Without a step clock, arbitrarily many admitted transitions preserve the
same state and residual. With the clock, exactly the prescribed count runs. -/
theorem c2a_zero_cost_steps (i : Incumbent) (B M : ℚ)
    (afford : i.cost ≤ B) (fits : i.peak ≤ M) (n : ℕ) :
    let s := initial i
    let c := freeChunk i
    let repeated := (fun t => advance t c)^[n] s
    reserve B M repeated c = true ∧ repeated = s ∧ B - repeated.spent = B - s.spent ∧
      (runChunks B M (fun _ _ => some c) n s).steps = n := by
  have same : advance (initial i) (freeChunk i) = initial i := by
    simp [advance, initial, freeChunk]
  have ok : reserve B M (initial i) (freeChunk i) = true := by
    simp [reserve, initial, freeChunk, afford, fits, i.peakNonneg.trans fits]
  have stay : (fun t => advance t (freeChunk i))^[n] (initial i) = initial i :=
    Function.iterate_fixed same n
  have count : (runChunks B M (fun _ _ => some (freeChunk i)) n (initial i)).steps = n := by
    clear stay
    induction n with
    | zero => rfl
    | succ n ih => simp [runChunks, ok, same, ih]
  exact ⟨stay.symm ▸ ok, stay, by rw [stay], count⟩


/-! ## C2(b,c). Task acceptance and common-risk comparison -/

section Risk

variable {Policy : Type} (J : Policy → ℚ)

def value (S : Finset Policy) (h : S.Nonempty) : ℚ := S.inf' h J

private theorem valueAntitone {S T : Finset Policy} (hS : S.Nonempty) (hT : T.Nonempty)
    (sub : S ⊆ T) : value J T hT ≤ value J S hS := by
  obtain ⟨a, ha, he⟩ := Finset.exists_mem_eq_inf' hS J
  unfold value
  rw [he]
  exact Finset.inf'_le J (sub ha)

def taskGate (loss τ : ℚ) : Bool := decide (loss ≤ τ)

theorem c2b_near_optimal_vs_absolute_threshold (safe : Finset Policy) (hs : safe.Nonempty)
    (π : Policy) (ε τ : ℚ) (near : J π ≤ value J safe hs + ε) :
    (taskGate (J π) τ = true ↔ J π ≤ min (value J safe hs + ε) τ) ∧
    (value J safe hs + ε ≤ τ → taskGate (J π) τ = true) := by
  simp only [taskGate, decide_eq_true_eq, le_min_iff]
  exact ⟨⟨fun h => ⟨near, h⟩, And.right⟩, fun h => near.trans h⟩

def poorRisk (a : Bit) : ℚ := if a = 0 then 4 / 5 else 1

theorem c2b_zero_optimal_still_rejected :
    (∀ a, (4 : ℚ) / 5 ≤ poorRisk a) ∧
    poorRisk 0 = value poorRisk Finset.univ Finset.univ_nonempty + 0 ∧
    poorRisk 0 > 1 / 5 ∧ taskGate (poorRisk 0) (1 / 5) = false := by decide +kernel

def reprGap (work exec : Finset Policy) (hw : work.Nonempty) (he : exec.Nonempty) : ℚ :=
  value J work hw - value J exec he

def budgetGap (exec full : Finset Policy) (he : exec.Nonempty) (hf : full.Nonempty) : ℚ :=
  value J exec he - value J full hf

theorem c2c_two_residual_exact_decomposition (work exec full : Finset Policy)
    (hw : work.Nonempty) (he : exec.Nonempty) (hf : full.Nonempty)
    (we : work ⊆ exec) (ef : exec ⊆ full)
    (π : Policy) (ε : ℚ) (near : J π ≤ value J work hw + ε) :
    let Δrepr := reprGap J work exec hw he
    let Δbudget := budgetGap J exec full he hf
    0 ≤ Δrepr ∧ 0 ≤ Δbudget ∧
    J π - value J full hf = (J π - value J work hw) + Δrepr + Δbudget ∧
    J π - value J full hf ≤ ε + Δrepr + Δbudget ∧
    (J π - value J full hf = ε + Δrepr + Δbudget ↔ J π = value J work hw + ε) := by
  dsimp only [reprGap, budgetGap]
  refine ⟨sub_nonneg.mpr (valueAntitone J hw he we),
    sub_nonneg.mpr (valueAntitone J he hf ef), by ring, by linarith, ?_⟩
  constructor <;> intro h <;> linarith

def indexedLoss (a : Fin 4) : ℚ := a.val

theorem c2c_strictly_positive_witness :
    let work : Finset (Fin 4) := {2, 3}
    let exec : Finset (Fin 4) := {1, 2, 3}
    let full : Finset (Fin 4) := Finset.univ
    let ε := indexedLoss 3 - value indexedLoss work (by simp [work])
    let Δrepr := reprGap indexedLoss work exec (by simp [work]) (by simp [exec])
    let Δbudget := budgetGap indexedLoss exec full (by simp [exec]) (by simp [full])
    3 ∈ work ∧ work ⊆ exec ∧ exec ⊆ full ∧
    value indexedLoss work (by simp [work]) = 2 ∧ value indexedLoss exec (by simp [exec]) = 1 ∧
    value indexedLoss full (by simp [full]) = 0 ∧
    ε = 1 ∧ Δrepr = 1 ∧ Δbudget = 1 ∧ 0 < ε ∧ 0 < Δrepr ∧ 0 < Δbudget ∧
    indexedLoss 3 - value indexedLoss full (by simp [full]) = ε + Δrepr + Δbudget := by
  decide +kernel

end Risk

/-! ## C2(c). Simultaneous risk and the additive epoch ledger -/

open MeasureTheory

noncomputable def samplingRate (t : ℕ) : ℝ := (t : ℝ) ^ ((2 : ℝ) / 3)

/-- The multiplier may include the per-epoch logarithmic confidence term.
No independence across restarts is needed. -/
theorem c2c_epoch_ledger {E : ℕ} {Ω : Type} [MeasurableSpace Ω]
    (μ : Measure Ω) [IsProbabilityMeasure μ] (bad : Fin E → Set Ω)
    (δe : Fin E → ℝ) (δ : ℝ) (risk : ∀ e, μ.real (bad e) ≤ δe e) (total : ∑ e, δe e ≤ δ)
    (T : Fin E → ℕ) (factor : Fin E → ℝ) (charge : Fin E → Ω → ℝ)
    (localBound : ∀ e ω, ω ∉ bad e → charge e ω ≤ samplingRate (T e) * factor e) :
    μ.real (⋃ e, bad e) ≤ δ ∧
    μ.real {ω | ∑ e, charge e ω > ∑ e, samplingRate (T e) * factor e} ≤ δ := by
  have union : μ.real (⋃ e, bad e) ≤ δ :=
    (measureReal_iUnion_fintype_le (μ := μ) bad).trans
      ((Finset.sum_le_sum (fun e _ => risk e)).trans total)
  refine ⟨union, le_trans (measureReal_mono ?_) union⟩
  intro ω hω
  by_contra hout
  exact not_lt_of_ge (Finset.sum_le_sum (fun e _ =>
    localBound e ω (fun he => hout (Set.mem_iUnion.mpr ⟨e, he⟩)))) hω

theorem c2c_frequent_resets_linear :
    (∀ T : ℕ, (∑ _ : Fin T, samplingRate 1) = (T : ℝ)) ∧
    ¬ ∃ N : ℕ, ∀ T ≥ N, (∑ _ : Fin T, samplingRate 1) ≤ (T : ℝ) / 2 := by
  have h (T : ℕ) : (∑ _ : Fin T, samplingRate 1) = (T : ℝ) := by simp [samplingRate]
  refine ⟨h, ?_⟩
  rintro ⟨N, hn⟩
  have hh := hn (N + 1) (by omega)
  rw [h] at hh
  have hp : 0 < ((N + 1 : ℕ) : ℝ) := by positivity
  linarith

end AlayaFormal.Stage4Reconstruction.WholeResourceComposition
