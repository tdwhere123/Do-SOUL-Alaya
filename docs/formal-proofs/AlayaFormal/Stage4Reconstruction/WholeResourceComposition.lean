module

public import AlayaFormal.Stage4Reconstruction.MeteredIncrementalClosureFlow
public import AlayaFormal.Stage4Reconstruction.OperationalConfidenceBridge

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

The bit example isolates the order of the two quantifiers. The general
recursion below uses the actual scopes and separators of an epoch tree. -/

abbrev Bit := Fin 2

def mismatch (a x : Bit) : ℚ := if a ≠ x then 1 else 0

theorem u1_mixed_quantifier_noncommutativity :
    (Finset.univ.inf' Finset.univ_nonempty fun a : Bit =>
      Finset.univ.sup' Finset.univ_nonempty (mismatch a)) = 1 ∧
    (Finset.univ.sup' Finset.univ_nonempty fun x : Bit =>
      Finset.univ.inf' Finset.univ_nonempty (fun a => mismatch a x)) = 0 ∧
    (1 : ℚ) ≠ 0 := by decide

section Causal

variable {E : ℕ} {W : Fin E → Type} {Var : Type} (D : Epochs W Var)

/-- Boundary k is just before epoch k. The same assignment is passed across
the bridge, including when the separator has several different domains. -/
def boundary (k : Fin (E+1)) : Finset Var :=
  if h : k.val < E then D.prev ⟨k.val, h⟩ else ∅

theorem boundary_in (e : Fin E) : boundary D e.castSucc = D.prev e := by
  simp [boundary]

theorem boundary_out (e : Fin E) : boundary D e.succ = D.next e := by
  unfold boundary
  split
  · exact (D.agree e _ rfl).symm
  · rename_i he
    rw [Fin.val_succ] at he
    exact (D.last e (by omega)).symm

theorem boundary_start : boundary D 0 = ∅ := by
  unfold boundary
  split
  · exact D.first _ rfl
  · rfl

theorem boundary_end : boundary D (Fin.last E) = ∅ := by simp [boundary]

abbrev Assignment (Dom : Var → Type*) (S : Finset Var) := (v : ↥S) → Dom v.val

/-- A factor can inspect only variables in its declared scope `C` across incoming
boundary, local action variables, local observation variables, and outgoing boundary. -/
abbrev View (Dom : Var → Type*) (S C : Finset Var) :=
  (v : {v // v ∈ C ∧ v ∈ S}) → Dom v.val

structure Chain where
  Dom : Var → Type*
  ActDom : Var → Type*
  ObsDom : Var → Type*
  Sep : Fin (E+1) → Type*
  finite : ∀ k, Fintype (Sep k)
  decEq : ∀ k, DecidableEq (Sep k)
  decode : ∀ k, Sep k ≃ Assignment Dom (boundary D k)
  Res : Type*
  Act : Fin E → Type*
  Obs : Fin E → Type*
  actVars : Fin E → Finset Var
  obsVars : Fin E → Finset Var
  decodeAct : ∀ e, Act e → Assignment ActDom (actVars e)
  decodeObs : ∀ e, Obs e → Assignment ObsDom (obsVars e)
  legal : ∀ e, Sep e.castSucc → Res → Finset (Act e)
  moves : ∀ e s b, (legal e s b).Nonempty
  replies : ∀ e, Sep e.castSucc → Res → Act e → Finset (Obs e)
  branches : ∀ e s b a, (replies e s b a).Nonempty
  update : ∀ e, Sep e.castSucc → Res → Act e → Obs e → Sep e.succ × Res
  persist : ∀ e s b a o, a ∈ legal e s b → o ∈ replies e s b a →
    ∀ v (hi : v ∈ boundary D e.castSucc) (ho : v ∈ boundary D e.succ),
      decode e.castSucc s ⟨v, hi⟩ = decode e.succ (update e s b a o).1 ⟨v, ho⟩
  factor : ∀ e (C : ↥(D.factors e)), View Dom (boundary D e.castSucc) C.val →
    View ActDom (actVars e) C.val → View ObsDom (obsVars e) C.val →
    View Dom (boundary D e.succ) C.val → ℚ

variable {D} (L : Chain D)

/-- Empty separators have exactly one assignment, up to the chosen encoding. -/
def emptyBoundary (k : Fin (E+1)) (h : boundary D k = ∅) : L.Sep k ≃ PUnit.{1} where
  toFun := fun _ => .unit
  invFun := fun _ => (L.decode k).symm fun v =>
    False.elim (by have hv := v.property; simp [h] at hv)
  left_inv := by
    intro s
    apply (L.decode k).injective
    rw [Equiv.apply_symm_apply]
    funext v
    have hv := v.property
    simp [h] at hv
  right_inv := fun _ => rfl

def initialSep : L.Sep 0 := (emptyBoundary L 0 (boundary_start D)).symm .unit

abbrev Past := List ((e : Fin E) × L.Act e × L.Obs e)
abbrev CausalPolicy := ∀ e (s : L.Sep e.castSucc) (b : L.Res),
  Past L → ↥(L.legal e s b)
abbrev Message (k : Fin (E+1)) := L.Sep k → L.Res → ℚ

def factorEval (e : Fin E) (C : ↥(D.factors e)) (s : L.Sep e.castSucc)
    (a : L.Act e) (o : L.Obs e) (t : L.Sep e.succ) : ℚ :=
  L.factor e C
    (fun v => L.decode e.castSucc s ⟨v.val, v.property.2⟩)
    (fun v => L.decodeAct e a ⟨v.val, v.property.2⟩)
    (fun v => L.decodeObs e o ⟨v.val, v.property.2⟩)
    (fun v => L.decode e.succ t ⟨v.val, v.property.2⟩)

theorem u1_factor_out_of_scope_invariant (e : Fin E) (C : ↥(D.factors e))
    (s : L.Sep e.castSucc) (t : L.Sep e.succ)
    (a₁ a₂ : L.Act e) (o₁ o₂ : L.Obs e)
    (ha : ∀ v (_ : v ∈ C.val) (hva : v ∈ L.actVars e),
      L.decodeAct e a₁ ⟨v, hva⟩ = L.decodeAct e a₂ ⟨v, hva⟩)
    (ho : ∀ v (_ : v ∈ C.val) (hvo : v ∈ L.obsVars e),
      L.decodeObs e o₁ ⟨v, hvo⟩ = L.decodeObs e o₂ ⟨v, hvo⟩) :
    factorEval L e C s a₁ o₁ t = factorEval L e C s a₂ o₂ t := by
  unfold factorEval
  congr 1
  · funext v; exact ha v.val v.property.1 v.property.2
  · funext v; exact ho v.val v.property.1 v.property.2

def stageLoss (e : Fin E) (s : L.Sep e.castSucc) (a : L.Act e) (o : L.Obs e)
    (t : L.Sep e.succ) : ℚ :=
  ∑ C : ↥(D.factors e), factorEval L e C s a o t

def moveValue (e : Fin E) (tail : Message L e.succ) (s : L.Sep e.castSucc)
    (b : L.Res) (a : L.Act e) : ℚ :=
  (L.replies e s b a).sup' (L.branches e s b a) fun o =>
    let t := L.update e s b a o
    stageLoss L e s a o t.1 + tail t.1 t.2

def backward : ∀ k, Message L k :=
  Fin.reverseInduction (motive := Message L) (fun _ _ => 0) fun e tail s b =>
    (L.legal e s b).inf' (L.moves e s b) (moveValue L e tail s b)

/-- Evaluate the complete observation tree for one policy. Each policy sees
its own past actions and observations, and chooses before the next reveal. -/
def policyLoss (π : CausalPolicy L) : ∀ k, L.Sep k → L.Res → Past L → ℚ :=
  Fin.reverseInduction (motive := fun k => L.Sep k → L.Res → Past L → ℚ)
    (fun _ _ _ => 0) fun e tail s b h =>
    let a := (π e s b h).val
    (L.replies e s b a).sup' (L.branches e s b a) fun o =>
      let t := L.update e s b a o
      stageLoss L e s a o t.1 + tail t.1 t.2 (⟨e, a, o⟩ :: h)

theorem attainingMove (e : Fin E) (s : L.Sep e.castSucc) (b : L.Res) :
    ∃ a ∈ L.legal e s b,
      backward L e.castSucc s b = moveValue L e (backward L e.succ) s b a := by
  rw [backward, Fin.reverseInduction_castSucc]
  exact Finset.exists_mem_eq_inf' (L.moves e s b) _

noncomputable def extractPolicy : CausalPolicy L :=
  fun e s b _ => ⟨(attainingMove L e s b).choose, (attainingMove L e s b).choose_spec.1⟩

theorem u1_spliced_causal_dp_exact (k : Fin (E+1)) (s : L.Sep k) (b : L.Res) (h : Past L) :
    policyLoss L (extractPolicy L) k s b h = backward L k s b ∧
    IsLeast (Set.range (fun π => policyLoss L π k s b h)) (backward L k s b) := by
  induction k using Fin.reverseInduction generalizing b h with
  | last =>
    simp only [policyLoss, backward, Fin.reverseInduction_last]
    exact ⟨trivial, ⟨extractPolicy L, rfl⟩, by rintro _ ⟨π, rfl⟩; exact le_rfl⟩
  | cast e ih =>
    have attains : policyLoss L (extractPolicy L) e.castSucc s b h =
        backward L e.castSucc s b := by
      rw [policyLoss, Fin.reverseInduction_castSucc, (attainingMove L e s b).choose_spec.2]
      have next := fun t r g => (ih t r g).1
      unfold policyLoss at next
      simp only [moveValue, next]
      rfl
    refine ⟨attains, ⟨extractPolicy L, attains⟩, ?_⟩
    rintro _ ⟨π, rfl⟩
    change backward L e.castSucc s b ≤ policyLoss L π e.castSucc s b h
    rw [backward, Fin.reverseInduction_castSucc, policyLoss, Fin.reverseInduction_castSucc]
    apply le_trans (Finset.inf'_le _ (π e s b h).property)
    unfold moveValue
    apply Finset.sup'_le
    intro o ho
    apply le_trans _ (Finset.le_sup' _ ho)
    exact add_le_add le_rfl ((ih _ _ (⟨e, (π e s b h).val, o⟩ :: h)).2.2 ⟨π, rfl⟩)

/-- The message on the empty entry separator is the optimum over all legal
history-dependent policies for the factors of the spliced decomposition. -/
theorem u1_epochs_spliced_causal_dp_exact (D : Epochs W Var) (L : Chain D) (b : L.Res) :
    IsTree (splicedTree D) ∧
    (∀ v, ConnectedOn (splicedTree D) (fun z => v ∈ splicedBag D z)) ∧
    (∀ e, boundary D e.castSucc ⊆ splicedBag D ⟨e, D.entry e⟩ ∧
      boundary D e.succ ⊆ splicedBag D ⟨e, D.exit e⟩ ∧
      ∀ C ∈ D.factors e, ∃ u : W e, C ⊆ splicedBag D ⟨e, u⟩) ∧
    Nonempty (L.Sep (Fin.last E) ≃ PUnit.{1}) ∧
    policyLoss L (extractPolicy L) 0 (initialSep L) b [] = backward L 0 (initialSep L) b ∧
    IsLeast (Set.range (fun π => policyLoss L π 0 (initialSep L) b []))
      (backward L 0 (initialSep L) b) := by
  refine ⟨u1_spliced_isTree D, u1_spliced_global_rip D, ?_,
    ⟨emptyBoundary L _ (boundary_end D)⟩, u1_spliced_causal_dp_exact L _ _ _ _⟩
  intro e
  rw [boundary_in, boundary_out]
  exact ⟨D.entryCovers e, D.exitCovers e, u1_spliced_factor_coverage D e⟩

end Causal

/-- Two singleton bags share one variable. Its value is revealed in epoch
zero and must be matched by an affordable action in epoch one. -/
def savingsEpochs : Epochs (E := 2) (fun _ => Unit) Unit where
  positive := by decide
  finite := fun _ => inferInstance
  graph := fun _ _ _ => False
  tree := fun _ => ⟨⟨()⟩, by rintro ⟨⟩ ⟨⟩ h _; exact .here h, fun _ _ h => h.elim⟩
  bag := fun _ _ => {()}
  entry := fun _ => ()
  exit := fun _ => ()
  prev := fun e => if e.val = 0 then ∅ else {()}
  next := fun e => if e.val = 0 then {()} else ∅
  first := by simp
  last := by intro e h; simp [show e.val ≠ 0 by omega]
  agree := by intro i j h; simp [show i.val = 0 by omega, show j.val ≠ 0 by omega]
  entryCovers := by intro e; split <;> simp
  exitCovers := by intro e; split <;> simp
  factors := fun _ => {{()}}
  covers := by simp
  rip := by rintro _ _ ⟨⟩ ⟨⟩ h _; exact .here h
  contiguous := by
    intro i j _ _ v _ _ e _ _
    simp [show e.val = 0 by omega]

def savingsChain (d : ℕ) : Chain savingsEpochs where
  Dom := fun _ => Fin (d+1)
  ActDom := fun _ => ℕ
  ObsDom := fun _ => Fin (d+1)
  Sep := fun k => Assignment (fun _ => Fin (d+1)) (boundary savingsEpochs k)
  finite := fun _ => inferInstance
  decEq := fun _ => inferInstance
  decode := fun _ => Equiv.refl _
  Res := ℕ
  Act := fun _ => ℕ
  Obs := fun _ => Fin (d+1)
  actVars := fun _ => {()}
  obsVars := fun _ => {()}
  decodeAct := fun _ a _ => a
  decodeObs := fun _ o _ => o
  legal := fun _ _ b => Finset.range (b+1)
  moves := fun _ _ _ => ⟨0, Finset.mem_range.mpr (Nat.succ_pos _)⟩
  replies := fun _ _ _ _ => Finset.univ
  branches := fun _ _ _ _ => Finset.univ_nonempty
  update := fun _ _ b a o => (fun _ => o, b - a)
  persist := by
    intro e s b a o _ _ v hi ho
    have pre := (boundary_in savingsEpochs e) ▸ hi
    have post := (boundary_out savingsEpochs e) ▸ ho
    fin_cases e <;> simp [savingsEpochs] at pre post
  factor := fun e C s a _ _ =>
    if h : () ∈ C.val ∧ () ∈ boundary savingsEpochs e.castSucc then
      if ha : () ∈ C.val ∧ () ∈ ({()} : Finset Unit) then
        if a ⟨(), ha⟩ = (s ⟨(), h⟩).val then 0 else 1
      else 0
    else if ha : () ∈ C.val ∧ () ∈ ({()} : Finset Unit) then
      a ⟨(), ha⟩
    else 0

theorem u1_two_epoch_savings :
    let L := savingsChain 1
    backward L 1 (fun _ => 1) (0 : ℕ) = 1 ∧ backward L 1 (fun _ => 1) (1 : ℕ) = 0 ∧
    backward L 0 (initialSep L) (1 : ℕ) = 0 ∧
    policyLoss L (extractPolicy L) 0 (initialSep L) (1 : ℕ) [] = 0 := by
  intro L
  rw [(u1_epochs_spliced_causal_dp_exact savingsEpochs L (1 : ℕ)).2.2.2.2.1]
  unfold L
  decide +kernel

theorem u1_ternary_separator :
    let L := savingsChain 2
    letI := L.finite 1
    Fintype.card (L.Sep 1) = 3 ∧
    backward L 1 (fun _ => 2) (1 : ℕ) = 1 ∧ backward L 1 (fun _ => 2) (2 : ℕ) = 0 ∧
    backward L 0 (initialSep L) (2 : ℕ) = 0 ∧
    policyLoss L (extractPolicy L) 0 (initialSep L) (2 : ℕ) [] = 0 := by
  intro L
  rw [(u1_epochs_spliced_causal_dp_exact savingsEpochs L (2 : ℕ)).2.2.2.2.1]
  unfold L
  decide +kernel

/-- Concrete single-epoch two-variable witness: internal variables `false, true : Bool`,
factor declared on `{false}` only; varying the out-of-scope action/observation coordinate
`true` cannot change the factor cost. -/
def localScopeEpochs : Epochs (E := 1) (fun _ => Unit) Bool where
  positive := by decide
  finite := fun _ => inferInstance
  graph := fun _ _ _ => False
  tree := fun _ => ⟨⟨()⟩, by rintro ⟨⟩ ⟨⟩ h _; exact .here h, fun _ _ h => h.elim⟩
  bag := fun _ _ => {false, true}
  entry := fun _ => ()
  exit := fun _ => ()
  prev := fun _ => ∅
  next := fun _ => ∅
  first := by simp
  last := by simp
  agree := by intro i j h; omega
  entryCovers := by simp
  exitCovers := by simp
  factors := fun _ => {{false}}
  covers := by simp
  rip := by rintro _ _ ⟨⟩ ⟨⟩ h _; exact .here h
  contiguous := by intro i j hi; omega

def localScopeChain : Chain localScopeEpochs where
  Dom := fun _ => Bool
  ActDom := fun _ => Bool
  ObsDom := fun _ => Bool
  Sep := fun k => Assignment (fun _ => Bool) (boundary localScopeEpochs k)
  finite := fun _ => inferInstance
  decEq := fun _ => inferInstance
  decode := fun _ => Equiv.refl _
  Res := Unit
  Act := fun _ => Bool × Bool
  Obs := fun _ => Bool × Bool
  actVars := fun _ => {false, true}
  obsVars := fun _ => {false, true}
  decodeAct := fun _ a v => if v.val then a.2 else a.1
  decodeObs := fun _ o v => if v.val then o.2 else o.1
  legal := fun _ _ _ => Finset.univ
  moves := fun _ _ _ => Finset.univ_nonempty
  replies := fun _ _ _ _ => Finset.univ
  branches := fun _ _ _ _ => Finset.univ_nonempty
  update := fun _ _ _ _ _ => (fun v => False.elim (by have hv := v.property; simp [boundary, localScopeEpochs] at hv), ())
  persist := by
    intro e s b a o _ _ v hi
    have hpre := (boundary_in localScopeEpochs e) ▸ hi
    simp [localScopeEpochs] at hpre
  factor := fun _ C _ a o _ =>
    if h : false ∈ C.val ∧ false ∈ ({false, true} : Finset Bool) then
      if a ⟨false, h⟩ = o ⟨false, h⟩ then 0 else 1
    else 0

theorem u1_out_of_scope_local_var_witness :
    let C : ↥(localScopeEpochs.factors 0) := ⟨{false}, by simp [localScopeEpochs]⟩
    let s0 := initialSep localScopeChain
    let t0 : localScopeChain.Sep 1 := (emptyBoundary localScopeChain 1 (boundary_end localScopeEpochs)).symm .unit
    ∀ (x ox y₁ y₂ oy₁ oy₂ : Bool),
      factorEval localScopeChain 0 C s0 (x, y₁) (ox, oy₁) t0 =
      factorEval localScopeChain 0 C s0 (x, y₂) (ox, oy₂) t0 := by
  intro C s0 t0 x ox y₁ y₂ oy₁ oy₂
  apply u1_factor_out_of_scope_invariant
  · intro v hvc hva
    have hv : v = false := by simpa [C] using hvc
    subst hv; rfl
  · intro v hvc hvo
    have hv : v = false := by simpa [C] using hvc
    subst hv; rfl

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


/-! ## C2(b). Payable empirical issuance and absolute task acceptance -/

noncomputable section Issuance

open OperationalConfidenceBridge Finset
open scoped Classical

variable {A K : ℕ}

structure Planner (A K : ℕ) where
  I : Interpreter A K
  H : ℕ
  u : ℝ
  B : ℝ
  bound : Bounded I u B
  safe : Finset (Selector A K)
  hs : safe.Nonempty
  ε : ℝ
  accuracy : 0 < ε
  δ : ℝ
  confidence : δ ∈ Set.Ioc 0 1
  τ : ℝ
  drawPrice : ℝ
  planningCost : ℝ
  execBudget : ℝ
  prices : 0 ≤ drawPrice ∧ 0 ≤ planningCost ∧ 0 ≤ execBudget
  B₀ : ℝ

def observedKernel (h : History A K) : Kernel A K := fun a => empirical (samplesOf a h)

def taskGate (upper τ : ℝ) : Bool := decide (upper ≤ τ)

namespace Planner

variable (L : Planner A K)

def required := perArm A K L.δ (sensitivity L.H L.u L.B) (L.ε - 0)

def samplingCost (m : ℕ) := (A * m : ℕ) * L.drawPrice

def Payable (m : ℕ) : Prop :=
  L.samplingCost m + L.planningCost + L.execBudget ≤ L.B₀

def candidate (h : History A K) : Selector A K :=
  empiricalPolicy L.I L.H L.safe L.hs (observedKernel h)

def loss (p : Kernel A K) (π : Selector A K) := value L.I p π L.H []

def upper (m : ℕ) (h : History A K) :=
  L.loss (observedKernel h) (L.candidate h) + sensitivity L.H L.u L.B * radius A K L.δ m

/-- The gate sees only the quote, observed counts and empirical certificate. -/
def issue (m : ℕ) (h : History A K) : Option (Selector A K × ℝ) :=
  if L.Payable m ∧ L.required ≤ m ∧ (∀ a, (samplesOf a h).length = m) ∧
      taskGate (L.upper m h) L.τ = true then some (L.candidate h, L.upper m h)
  else none

def IssuedOptimum (p : Kernel A K) (h : History A K) : Prop :=
  let q := observedKernel h
  let π := L.candidate h
  π ∈ L.safe ∧ L.loss q π = L.safe.inf' L.hs (L.loss q) ∧
    L.loss p π - L.safe.inf' L.hs (L.loss p) ≤ L.ε

def Certified (p : Kernel A K) (m : ℕ) (h : History A K) : Prop :=
  let π := L.candidate h
  let U := L.upper m h
  (∀ a, (samplesOf a h).length = m) ∧ InRegion L.δ h p ∧
    π ∈ L.safe ∧ L.loss (observedKernel h) π = L.safe.inf' L.hs (L.loss (observedKernel h)) ∧
    L.loss p π ≤ L.safe.inf' L.hs (L.loss p) + L.ε ∧ L.loss p π ≤ U ∧
    (L.issue m h = some (π, U) ↔ U ≤ L.τ) ∧
    (U ≤ L.τ → L.loss p π ≤ L.τ) ∧ (L.τ < U → L.issue m h = none)

theorem required_pos (hA : 1 ≤ A) (hK : 1 ≤ K) : 0 < L.required := by
  have ha : 1 ≤ sampleFactor (sensitivity L.H L.u L.B) (L.ε - 0) := le_max_left _ _
  have hs : 1 ≤ sampleScale A K L.δ :=
    le_add_of_nonneg_of_le (Real.log_nonneg ((one_le_div L.confidence.1).mpr
      (L.confidence.2.trans (by exact_mod_cast hA)))) (by exact_mod_cast hK)
  have hx : 1 < 4 * sampleFactor (sensitivity L.H L.u L.B) (L.ε - 0) *
      sampleScale A K L.δ := by nlinarith
  exact Nat.ceil_pos.mpr (mul_pos (zero_lt_one.trans hx) (Real.log_pos hx))

end Planner

/-- Additional balanced samples do not increase the P4 radius. The secant
bound for log gives log(1+m)/m ≤ log(1+n)/n for m ≥ n > 0. -/
private theorem radius_antitone {δ : ℝ} (hA : 1 ≤ A) (hd : δ ∈ Set.Ioc 0 1)
    {n m : ℕ} (hn : 0 < n) (hm : n ≤ m) : radius A K δ m ≤ radius A K δ n := by
  have hn' : 1 ≤ (n : ℝ) := by exact_mod_cast hn
  have hmn : (n : ℝ) ≤ m := by exact_mod_cast hm
  have hlog := Real.log_nonneg ((one_le_div hd.1).mpr (hd.2.trans
    (show (1 : ℝ) ≤ A by exact_mod_cast hA)))
  have lo : (n : ℝ) / (n+1) ≤ Real.log (n+1 : ℝ) := by
    have h := Real.log_le_sub_one_of_pos (by positivity : 0 < ((n : ℝ) + 1)⁻¹)
    rw [Real.log_inv] at h
    rw [show (n : ℝ) / (n+1) = 1 - ((n : ℝ)+1)⁻¹ by field_simp; ring]
    linarith
  have hi : Real.log (m+1 : ℝ) - Real.log (n+1 : ℝ) ≤ ((m : ℝ)-n)/(n+1) := by
    rw [← Real.log_div (by positivity) (by positivity)]
    apply (Real.log_le_sub_one_of_pos (by positivity)).trans_eq
    field_simp
    ring
  have cross : (n : ℝ) * Real.log (m+1 : ℝ) ≤ m * Real.log (n+1 : ℝ) := by
    have l := mul_le_mul_of_nonneg_left lo (sub_nonneg.mpr hmn)
    have u := mul_le_mul_of_nonneg_left hi (Nat.cast_nonneg n)
    rw [← mul_div_assoc, mul_comm ((m : ℝ) - n)] at l
    rw [← mul_div_assoc] at u
    linarith
  unfold radius
  apply Real.sqrt_le_sqrt
  rw [max_eq_right (hn'.trans hmn), max_eq_right hn', div_le_div_iff₀
    (by have := hn'.trans hmn; positivity) (by positivity)]
  linarith only [mul_le_mul_of_nonneg_left hmn hlog,
    mul_le_mul_of_nonneg_left cross (Nat.cast_nonneg (K-1) (α := ℝ))]

/-- Transport the common confidence event along the actual fillArm tree.
The invariant counts outstanding draws. At each leaf every arm is full. -/
private theorem balanced_confidence {p : Kernel A K} (hp : ∀ a, Simplex (p a))
    (b : Fin A) (hK : 1 ≤ K) {δ : ℝ} (hd : 0 < δ) (m : ℕ) (F : History A K → Prop)
    (sound : ∀ h, (∀ a, (samplesOf a h).length = m) → InRegion δ h p → F h) :
    1 - δ ≤ prob p (fillArm b m) (A*m) F := by
  apply (p1_common_confidence hK hp (fillArm b m) (A*m) hd).trans
  let G := EveryPrefix (fun h => InRegion δ h p)
  suffices step : ∀ (t : ℕ) (h : History A K), (∀ a, (samplesOf a h).length ≤ m) →
      (∑ a, (m - (samplesOf a h).length)) = t →
      treeMean p (fillArm b m) (fun g => eventValue (G g)) t h ≤
      treeMean p (fillArm b m) (fun g => eventValue (F g)) t h from
    step _ [] (by simp [samplesOf]) (by simp [samplesOf])
  intro t
  induction t with
  | zero =>
    intro h le debt
    have count (a) : (samplesOf a h).length = m := by
      have hzero := (sum_eq_zero_iff_of_nonneg (fun i _ => Nat.zero_le
        (m - (samplesOf i h).length))).mp debt a (mem_univ a)
      exact (le a).antisymm (Nat.sub_eq_zero_iff_le.mp hzero)
    by_cases hg : G h
    · have hf := sound h count ((everyPrefix_iff _ _).mp hg 0 (Nat.zero_le _))
      simp [treeMean, eventValue, hg, hf]
    · simp only [treeMean, eventValue, ite_eq_right hg]
      split <;> norm_num
  | succ t ih =>
    intro h le debt
    have short : ∃ a, (samplesOf a h).length < m := by
      by_contra! full
      have eq a := (le a).antisymm (full a)
      simp [eq] at debt
    let a := fillArm b m h
    have ha : (samplesOf a h).length < m := by
      unfold a fillArm
      rw [dite_eq_left short]
      exact Classical.choose_spec short
    rw [treeMean, treeMean]
    refine sum_le_sum fun y _ => mul_le_mul_of_nonneg_left (ih ((a,y)::h) ?_ ?_) ((hp _).1 y)
    · intro i
      rw [samplesOf]
      split
      · subst i; exact ha
      · exact le i
    · have dec (i : Fin A) :
          m - (samplesOf i h).length =
          (m - (samplesOf i ((a,y)::h)).length) + if i = a then 1 else 0 := by
        rw [samplesOf]
        split
        · subst i; simp only [List.length_cons]; omega
        · simp
      simp_rw [dec] at debt
      rw [sum_add_distrib, sum_ite_eq', ite_eq_left (mem_univ a)] at debt
      exact Nat.succ.inj debt

/-- Pointwise form on the common confidence event. The same empirical
minimizer receives both the P4 regret guarantee and the one-sided P3 bound. -/
theorem c2b_near_optimal_vs_absolute_threshold (L : Planner A K) {p : Kernel A K}
    (hp : ∀ a, Simplex (p a)) (hA : 1 ≤ A) (hK : 1 ≤ K) (m : ℕ)
    (enough : L.required ≤ m) (pay : L.Payable m) (h : History A K)
    (count : ∀ a, (samplesOf a h).length = m) (good : InRegion L.δ h p) :
    L.Certified p m h := by
  let q := observedKernel h
  let π := L.candidate h
  have hn a : 0 < (samplesOf a h).length := (L.required_pos hA hK).trans_le
    (enough.trans_eq (count a).symm)
  have hq : ∀ a, Simplex (q a) := fun a => empirical_simplex (hn a)
  have conf (a) : l1 (p a) (q a) ≤ 2 * radius A K L.δ m := by
    have ha := (good a).2 (hn a)
    rw [count a] at ha
    exact ha
  have tv a : l1 (p a) (q a) / 2 ≤ radius A K L.δ m :=
    (div_le_iff₀ (by norm_num : (0 : ℝ) < 2)).mpr ((conf a).trans_eq (mul_comm _ _))
  have best : π ∈ L.safe ∧ L.safe.inf' L.hs (L.loss q) = L.loss q π :=
    Classical.choose_spec (exists_mem_eq_inf' L.hs (L.loss q))
  have near := p4_sample_complexity_regret_le_eps hA hK L.confidence.1 L.confidence.2
    (le_refl 0) L.accuracy L.bound L.H hp hq
    (fun a => (conf a).trans (mul_le_mul_of_nonneg_left
      (radius_antitone hA L.confidence (L.required_pos hA hK) enough) (by norm_num)))
    L.safe best.1 (fun σ hσ => by
      rw [add_zero]
      exact best.2.ge.trans (inf'_le (L.loss q) hσ))
  have sound : L.loss p π ≤ L.upper m h := by
    have hu := (abs_le.mp (SamplingExecutionBridge L.bound hp hq tv π L.H [])).2
    exact (sub_le_iff_le_add'.mp hu)
  refine ⟨count, good, best.1, best.2.symm, sub_le_iff_le_add'.mp near, sound, ?_,
    sound.trans, ?_⟩
  · simp [Planner.issue, pay, enough, count, taskGate]
  · intro reject
    simp [Planner.issue, taskGate, not_le.mpr reject]

/-- P4 gives the nominal issuance guarantee at the first payable sample
count. For any larger paid experiment, prove the joint guarantee on its
single common confidence event. No intersection of marginal bounds is used. -/
theorem c2b_p4_composed_issuance_and_threshold (L : Planner A K) {p : Kernel A K}
    (hp : ∀ a, Simplex (p a)) (b : Fin A) (hK : 1 ≤ K)
    (m : ℕ) (enough : L.required ≤ m) (pay : L.Payable m) :
    L.Payable L.required ∧
    1 - L.δ ≤ prob p (fillArm b L.required) (A * L.required) (L.IssuedOptimum p) ∧
    1 - L.δ ≤ prob p (fillArm b m) (A * m) (L.Certified p m) := by
  refine ⟨?_, p4_nonempty_safe_empirical_issuance b hK L.confidence.1 L.confidence.2
    (le_refl 0) L.accuracy L.bound L.H hp L.safe L.hs, ?_⟩
  · apply le_trans _ pay
    exact add_le_add_left (add_le_add_left (mul_le_mul_of_nonneg_right
      (by exact_mod_cast Nat.mul_le_mul_left A enough) L.prices.1) _) _
  · exact balanced_confidence hp b hK L.confidence.1 m _
      (c2b_near_optimal_vs_absolute_threshold L hp ((Nat.zero_le b.val).trans_lt b.isLt)
        hK m enough pay)

def poorRisk (a : Bit) : ℝ := if a = 0 then 4 / 5 else 1

/-- Two safe constant policies, one deterministic outcome per arm. The quote
covers both arms at the required count, planning and execution. -/
def poorPlanner : Planner 2 1 where
  I := ⟨fun _ a _ => poorRisk a, fun _ => 0⟩
  H := 1
  u := 1
  B := 0
  bound := by
    refine ⟨zero_le_one, le_rfl, ?_, fun _ => ⟨le_rfl, le_rfl⟩⟩
    intro h a y
    change poorRisk a ∈ Set.Icc (0 : ℝ) 1
    unfold poorRisk
    split <;> norm_num
  safe := {fun _ => 0, fun _ => 1}
  hs := ⟨fun _ => 0, mem_insert_self _ _⟩
  ε := 1 / 4
  accuracy := by norm_num
  δ := 1 / 2
  confidence := by norm_num
  τ := 1 / 5
  drawPrice := 1
  planningCost := 1
  execBudget := 1
  prices := by norm_num
  B₀ := ↑(2 * perArm 2 1 (1/2) (sensitivity 1 1 0) (1/4 - 0) : ℕ) + 1 + 1

def pairedSamples : ℕ → History 2 1
  | 0 => []
  | n+1 => (0,0) :: (1,0) :: pairedSamples n

theorem c2b_zero_optimal_still_rejected :
    let L := poorPlanner
    let p : Kernel 2 1 := fun _ _ => 1
    let m := L.required
    let h := pairedSamples m
    let π := L.candidate h
    L.Payable m ∧ (∀ a, (samplesOf a h).length = m) ∧ InRegion L.δ h p ∧
    π ∈ L.safe ∧ (∀ σ ∈ L.safe, 4 / 5 ≤ L.loss p σ) ∧
    L.loss p π = L.safe.inf' L.hs (L.loss p) + 0 ∧ L.loss p π = 4 / 5 ∧
    L.τ = 1 / 5 ∧ L.τ < L.upper m h ∧ taskGate (L.upper m h) L.τ = false ∧
    L.issue m h = none := by
  intro L p m h π
  have paired (n : ℕ) (a : Bit) : (samplesOf a (pairedSamples n)).length = n := by
    induction n with
    | zero => rfl
    | succ n ih => fin_cases a <;> simpa [pairedSamples, samplesOf] using ih
  have count (a : Bit) : (samplesOf a h).length = m := paired m a
  have hp (a) : Simplex (p a) := by simp [Simplex, p]
  have exactKernel : observedKernel h = p := by
    funext a y
    have hs := (empirical_simplex (show 0 < (samplesOf a h).length by
      rw [count]; exact L.required_pos (by decide) le_rfl)).2
    simpa [observedKernel, p, Subsingleton.elim y (0 : Fin 1)] using hs
  have good : InRegion L.δ h p := by
    intro a
    refine ⟨hp a, fun _ => ?_⟩
    change l1 (p a) (observedKernel h a) ≤ _
    rw [exactKernel]
    simp [l1, radius]
    positivity
  have pay : L.Payable m := by
    unfold Planner.Payable Planner.samplingCost
    change (↑(2 * m : ℕ) : ℝ) * 1 + 1 + 1 ≤ ↑(2 * m : ℕ) + 1 + 1
    rw [mul_one]
  obtain ⟨_, _, mem, best, _, upper, _, _, reject⟩ :=
    c2b_near_optimal_vs_absolute_threshold L hp (by decide) le_rfl m le_rfl pay h count good
  rw [exactKernel] at best
  have risk (σ : Selector 2 1) : L.loss p σ = poorRisk (σ []) := by
    simp [L, Planner.loss, poorPlanner, value, p]
  have floorRisk (σ : Selector 2 1) : 4 / 5 ≤ L.loss p σ := by
    rw [risk, poorRisk]
    split <;> norm_num
  have optimal : L.loss p π = 4 / 5 := by
    refine le_antisymm (best.le.trans ?_) (floorRisk π)
    apply (inf'_le (L.loss p) (show (fun _ => 0) ∈ L.safe from mem_insert_self _ _)).trans
    rw [risk]
    simp [poorRisk]
  have fails : L.τ < L.upper m h := lt_of_lt_of_le (by
    change (1 : ℝ) / 5 < L.loss p π
    rw [optimal]
    norm_num) upper
  exact ⟨pay, count, good, mem, fun σ _ => floorRisk σ, by rw [add_zero]; exact best,
    optimal, rfl, fails, by simp [taskGate, not_le.mpr fails], reject fails⟩

end Issuance

/-! ## C2(c). Common-risk comparison -/

section Risk

variable {Policy : Type} (J : Policy → ℚ)

def value (S : Finset Policy) (h : S.Nonempty) : ℚ := S.inf' h J

private theorem valueAntitone {S T : Finset Policy} (hS : S.Nonempty) (hT : T.Nonempty)
    (sub : S ⊆ T) : value J T hT ≤ value J S hS := by
  obtain ⟨a, ha, he⟩ := Finset.exists_mem_eq_inf' hS J
  unfold value
  rw [he]
  exact Finset.inf'_le J (sub ha)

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

noncomputable section EpochLedger

open MeteredIncrementalClosureFlow

/-- Each restart has its own indexed network, comparator and probe plan. The
rounds may be correlated across epochs through the common sample point. -/
structure ResourceEpoch (Ω : Type) (A : ℕ) where
  m : ℕ
  n : ℕ
  net : Network m n
  idx : Index net
  T : ℕ
  rounds : Ω → ℕ → Round m n
  R : Finset (Fin n)
  ideal : IsIdeal net R
  plan : ProbePlan A
  β : ℝ
  α : ℝ
  preparation : ℝ
  other : ℝ
  nonneg : 0 ≤ β
  pricing : 13 * β ≤ α
  base : ∀ ω i, i < T → 0 ≤ (rounds ω i).fee

variable {Ω : Type} {A E : ℕ}

namespace ResourceEpoch

variable (x : ResourceEpoch Ω A)

def Good (ω : Ω) : Prop :=
  (∀ i < x.T, Upper x.net (x.rounds ω i)) ∧
  ProbeCertificate x.plan (fun t => (x.rounds ω (t-1)).error) x.T

def spent (ω : Ω) : ℝ :=
  allCost x.net x.idx (x.rounds ω) x.T x.β x.preparation (totalProbeCost x.plan x.T) x.other

def deployment (ω : Ω) : ℝ :=
  2 * comparator x.net (x.rounds ω) x.T x.R + 2 * (x.T : ℝ) * x.m / x.net.q +
    x.α * ((x.net.q : ℝ) * MeteredIncrementalClosureFlow.P x.net + 1) *
      MeteredIncrementalClosureFlow.G x.net x.idx +
    (x.preparation + x.β * (x.T * (1 + 5 * (x.m : ℝ)))) + x.other

def probeAndError (ω : Ω) : ℝ :=
  totalProbeCost x.plan x.T + 2 * ∑ t ∈ Finset.Icc 1 x.T, (x.rounds ω (t-1)).error

/-- Both coefficients come from arm prices, sampling intensities, error
weights and the summable verification tail in the R7 plan. -/
def remainder : ℝ :=
  probeCap x.plan * (x.T : ℝ) ^ ((2 : ℝ) / 3) *
    Real.sqrt (Real.log (A * (x.T : ℝ) / x.plan.δ)) + probeConstant x.plan

theorem bounds {ω : Ω} (h : x.Good ω) :
    x.spent ω ≤ x.deployment ω + x.remainder ∧ x.probeAndError ω ≤ x.remainder := by
  refine ⟨?_, r7_sublinear_probe_and_stat_remainder x.plan x.T _ h.2⟩
  apply (r7_full_resource_ledger_with_sublinear_probes x.net x.idx (x.rounds ω)
    x.plan x.T x.R x.ideal h.1 (x.base ω) h.2 x.β x.α x.preparation x.other
    x.nonneg x.pricing).trans_eq
  unfold deployment remainder logBudget
  ac_rfl

end ResourceEpoch

/-- No independence is required. The union is exactly the failure of the
simultaneous surrogate and probe certificates. The same δₑ prices the log
and bounds that epoch's failure probability. -/
theorem c2c_epoch_ledger_from_r7 [MeasurableSpace Ω] (μ : Measure Ω) [IsProbabilityMeasure μ]
    (x : Fin E → ResourceEpoch Ω A) (δ : ℝ)
    (risk : ∀ e, μ.real {ω | ¬ (x e).Good ω} ≤ (x e).plan.δ)
    (total : ∑ e, (x e).plan.δ ≤ δ) :
    μ.real (⋃ e, {ω | ¬ (x e).Good ω}) ≤ ∑ e, (x e).plan.δ ∧
    (∑ e, (x e).plan.δ) ≤ δ ∧
    ∀ ω, (∀ e, (x e).Good ω) →
      (∑ e, (x e).spent ω) ≤ (∑ e, (x e).deployment ω) +
        ∑ e, (probeCap (x e).plan * ((x e).T : ℝ) ^ ((2 : ℝ) / 3) *
          Real.sqrt (Real.log (A * ((x e).T : ℝ) / (x e).plan.δ)) + probeConstant (x e).plan) ∧
      (∑ e, (x e).probeAndError ω) ≤ ∑ e, (x e).remainder := by
  refine ⟨(measureReal_iUnion_fintype_le (μ := μ) _).trans
    (Finset.sum_le_sum fun e _ => risk e), total, ?_⟩
  intro ω good
  rw [← Finset.sum_add_distrib]
  exact ⟨Finset.sum_le_sum fun e _ => ((x e).bounds (good e)).1,
    Finset.sum_le_sum fun e _ => ((x e).bounds (good e)).2⟩

theorem c2c_epoch_ledger [MeasurableSpace Ω] (μ : Measure Ω) [IsProbabilityMeasure μ]
    (x : Fin E → ResourceEpoch Ω A) (δ : ℝ)
    (risk : ∀ e, μ.real {ω | ¬ (x e).Good ω} ≤ (x e).plan.δ)
    (total : ∑ e, (x e).plan.δ ≤ δ) :
    μ.real (⋃ e, {ω | ¬ (x e).Good ω}) ≤ δ ∧
    μ.real {ω | (∑ e, (x e).spent ω) >
      (∑ e, (x e).deployment ω) + ∑ e, (x e).remainder} ≤ δ := by
  obtain ⟨hu, ht, simultaneous⟩ := c2c_epoch_ledger_from_r7 μ x δ risk total
  refine ⟨hu.trans ht, (measureReal_mono ?_).trans (hu.trans ht)⟩
  intro ω hω
  by_contra hout
  exact not_lt_of_ge (simultaneous ω (fun e => Classical.byContradiction fun he =>
    hout (Set.mem_iUnion.mpr ⟨e, he⟩))).1 hω

/-- A fresh stream and a fresh arm counter for every single-round epoch.
Zero demand isolates the restart effect even with no deployment loss. -/
def resetEpoch (T : ℕ) (c : ℝ) (hc : 0 < c) : ResourceEpoch Unit 1 where
  m := 1
  n := 1
  net := singletonNet 1
  idx := completeIndex _
  T := 1
  rounds := fun _ _ => ⟨0, fun _ => 0, fun _ => 0, 0, fun _ => le_rfl⟩
  R := ∅
  ideal := by simp [IsIdeal]
  plan := {
    arms := le_rfl
    δ := 1 / (2 * ((T : ℝ) + 1))
    confidence := ⟨by positivity, by rw [div_lt_one (by positivity)]; linarith [Nat.cast_nonneg (α := ℝ) T]⟩
    price := fun _ => c
    κ := fun _ => 1
    B := fun _ => 0
    χ₀ := 0
    χ := fun _ => 0
    prices := fun _ => hc.le
    sampling := fun _ => zero_lt_one
    weights := fun _ => le_rfl
    tail := le_rfl }
  β := 1
  α := 13
  preparation := 0
  other := 0
  nonneg := zero_le_one
  pricing := by norm_num
  base := fun _ _ _ => le_rfl

def resetExpenditure (c : ℝ) (hc : 0 < c) (T : ℕ) : ℝ :=
  ∑ _ : Fin T, (resetEpoch T c hc).spent ()

theorem c2c_frequent_resets_execution_witness (c : ℝ) (hc : 0 < c) (T : ℕ) :
    let x := resetEpoch T c hc
    x.T = 1 ∧ x.Good () ∧ (∑ _ : Fin T, x.plan.δ) ≤ 1 / 2 ∧
    probes x.plan 0 0 = 0 ∧ probes x.plan 0 1 = 1 ∧ totalProbeCost x.plan x.T = c ∧
    c * T ≤ resetExpenditure c hc T := by
  intro x
  have probe : totalProbeCost x.plan x.T = c := by
    simp [x, resetEpoch, totalProbeCost, probes]
  refine ⟨rfl, ?_, ?_, ?_, ?_, probe, ?_⟩
  · simp [x, resetEpoch, ResourceEpoch.Good, Upper, proxy, ProbeCertificate]
    intro S _
    rw [Finset.sum_eq_zero (fun i _ => by
      by_cases covered : (singletonNet 1).C i ⊆ S
      · exact ite_eq_left covered
      · exact ite_eq_right covered)]
    exact ⟨le_rfl, le_rfl⟩
  · simp only [x, resetEpoch, Finset.sum_const, Finset.card_univ, Fintype.card_fin, nsmul_eq_mul]
    rw [← mul_div_assoc, div_le_div_iff₀ (by positivity) (by norm_num)]
    linarith
  · simp [x, resetEpoch, probes, Real.zero_rpow (by norm_num : (2 : ℝ) / 3 ≠ 0)]
  · simp [x, resetEpoch, probes]
  · have paid : c ≤ x.spent () := by
      unfold ResourceEpoch.spent allCost
      rw [probe]
      have actual : 0 ≤ actualCost x.net x.idx (x.rounds ()) x.T := by
        unfold actualCost
        exact add_nonneg (by unfold installedPrice; positivity)
          (Finset.sum_nonneg fun _ _ => le_rfl)
      exact (le_add_of_nonneg_left (add_nonneg (add_nonneg actual
        (mul_nonneg x.nonneg (Nat.cast_nonneg _))) (le_refl 0))).trans
          (le_add_of_nonneg_right (le_refl 0))
    calc
      c * T = ∑ _ : Fin T, c := by simp [mul_comm]
      _ ≤ _ := Finset.sum_le_sum fun _ _ => paid

theorem c2c_frequent_resets_linear (c : ℝ) (hc : 0 < c) :
    (∀ T : ℕ, c * T ≤ resetExpenditure c hc T) ∧
    ¬ Asymptotics.IsLittleO Filter.atTop (resetExpenditure c hc) (fun T : ℕ => (T : ℝ)) := by
  have lower := fun T => (c2c_frequent_resets_execution_witness c hc T).2.2.2.2.2.2
  refine ⟨lower, ?_⟩
  intro small
  obtain ⟨T, hT, bound⟩ := ((Filter.eventually_gt_atTop (0 : ℕ)).and
    (small.bound (show 0 < c / 2 by positivity))).exists
  simp only [Real.norm_eq_abs, abs_of_nonneg (Nat.cast_nonneg T : (0 : ℝ) ≤ T)] at bound
  have pos : 0 < c * (T : ℝ) := by positivity
  linarith [(lower T).trans ((le_abs_self _).trans bound)]

end EpochLedger

end AlayaFormal.Stage4Reconstruction.WholeResourceComposition
