module

public import Mathlib

@[expose] public section

namespace AlayaFormal.Stage4Reconstruction.MeteredIncrementalClosureFlow

/-!
Volume III §8.4. The cut, residual search, flow update, stream fold and ledger below
share the same executable capacities. Work is counted in graph primitives (indexed
lookups, incidence inspections and vertex updates), not Lean evaluation steps.
The search uses a stack of shared path tails. Integer augmentations have a unit
supply limit, so their count, even on a wide path, equals the increase in value.
-/

open Finset

inductive Node (m n : ℕ)
  | src
  | dem (e : Fin m)
  | unit (u : Fin n)
  | snk
  deriving DecidableEq, Fintype

open Node
variable {m n : ℕ}
local notation "V" => Node m n
local notation "Units" => Finset (Fin n)
local notation "Demand" => Fin m → ℕ
local notation "Capacity" => V → V → ℕ
local notation "Flow" => V → V → ℤ

theorem sum_nodes {R : Type} [AddCommMonoid R] (f : V → R) :
    ∑ v, f v = f src + (f snk + ((∑ e, f (dem e)) + ∑ u, f (unit u))) := by
  let iso : Option (Option (Fin m ⊕ Fin n)) ≃ V :=
    { toFun := fun
        | none => src
        | some none => snk
        | some (some (.inl e)) => dem e
        | some (some (.inr u)) => unit u
      invFun := fun
        | src => none
        | snk => some none
        | dem e => some (some (.inl e))
        | unit u => some (some (.inr u))
      left_inv := by rintro (_ | _ | (_ | _)) <;> rfl
      right_inv := by rintro (_ | _ | _ | _) <;> rfl }
  rw [← Equiv.sum_comp iso f, Fintype.sum_option, Fintype.sum_option,
    Fintype.sum_sum_type]
  rfl

structure Network (m n : ℕ) where
  b : Fin n → ℕ
  prereq : Fin n → Finset (Fin n)
  C : Fin m → Finset (Fin n)
  q : ℕ
  positive : 0 < q

variable (a : Network m n)

def P := ∑ u, a.b u
def H := a.q * P a + 1
def IsIdeal (S : Units) := ∀ u ∈ S, a.prereq u ⊆ S
def price (S : Units) := ∑ u ∈ S, a.q * a.b u
def rent (D : Demand) (S : Units) := ∑ e, if a.C e ⊆ S then 0 else D e
def cost (D : Demand) (S : Units) := price a S + rent a D S

def cap (D : Demand) : Capacity
  | src, dem e => D e
  | dem e, unit u => if u ∈ a.C e then H a else 0
  | unit u, unit p => if p ∈ a.prereq u then H a else 0
  | unit u, snk => a.q * a.b u
  | _, _ => 0

def IsSZCut (X : Finset V) := src ∈ X ∧ snk ∉ X
def cutCap (c : Capacity) (X : Finset V) := ∑ u ∈ X, ∑ v ∈ Xᶜ, c u v
def units (X : Finset V) : Units := univ.filter fun u => unit u ∈ X
def canonicalCut (S : Units) : Finset V :=
  univ.filter fun v => (match v with
    | src => true
    | snk => false
    | dem e => decide (a.C e ⊆ S)
    | unit u => decide (u ∈ S)) = true

@[simp] theorem mem_units {X : Finset V} {u : Fin n} : u ∈ units X ↔ unit u ∈ X := by
  simp [units]

@[simp] theorem units_canonical (S : Units) : units (canonicalCut a S) = S := by
  ext
  simp [canonicalCut]

theorem canonical_sz (S : Units) : IsSZCut (canonicalCut a S) := by
  simp [IsSZCut, canonicalCut]

theorem edge_le_cut {c : Capacity} {X : Finset V} {x y : V}
    (hx : x ∈ X) (hy : y ∉ X) : c x y ≤ cutCap c X :=
  (single_le_sum (f := c x) (fun _ _ => Nat.zero_le _) (mem_compl.mpr hy)).trans
    (single_le_sum (f := fun i => ∑ j ∈ Xᶜ, c i j) (fun _ _ => Nat.zero_le _) hx)

def Closed (X : Finset V) :=
  IsIdeal a (units X) ∧ ∀ e, dem e ∈ X → a.C e ⊆ units X

theorem r2_no_forced_arc {D : Demand} {X : Finset V}
    (h : cutCap (cap a D) X < H a) :
    (∀ x ∈ X, ∀ y ∉ X, cap a D x y < H a) ∧ Closed a X := by
  have hxy : ∀ x ∈ X, ∀ y ∉ X, cap a D x y < H a :=
    fun _ hx _ hy => lt_of_le_of_lt (edge_le_cut hx hy) h
  refine ⟨hxy, ?_, ?_⟩
  · intro u hu v hv
    apply mem_units.mpr
    by_contra hn
    simpa [cap, hv] using hxy _ (mem_units.mp hu) _ hn
  · intro e he u hu
    apply mem_units.mpr
    by_contra hn
    simpa [cap, hu] using hxy _ he _ hn

theorem cut_closed_eq (D : Demand) {X : Finset V} (hx : IsSZCut X) (hc : Closed a X) :
    cutCap (cap a D) X = price a (units X) + ∑ e, if dem e ∈ X then 0 else D e := by
  have row (x : V) :
      (∑ y ∈ Xᶜ, cap a D x y) = ∑ y, if y ∈ X then 0 else cap a D x y := by
    have hf : Xᶜ = univ.filter fun y => y ∉ X := by ext; simp
    rw [hf, sum_filter]
    simp only [ite_not]
  have hu (u : Fin n) (h : unit u ∈ X) :
      (∑ y ∈ Xᶜ, cap a D (unit u) y) = a.q * a.b u := by
    have z (p : Fin n) :
        (if unit p ∈ X then 0 else cap a D (unit u) (unit p)) = 0 := by
      by_cases hp : p ∈ a.prereq u
      · exact ite_eq_left (mem_units.mp (hc.1 u (mem_units.mpr h) hp))
      · simp [cap, hp]
    rw [row, sum_nodes]
    simp only [z, hx.1, hx.2, ite_true, ite_false]
    simp [cap]
  have he (e : Fin m) (h : dem e ∈ X) : (∑ y ∈ Xᶜ, cap a D (dem e) y) = 0 := by
    apply sum_eq_zero
    intro y hy
    cases y with
    | unit u =>
      have hn : u ∉ a.C e := fun hmem => mem_compl.mp hy (mem_units.mp (hc.2 e h hmem))
      simp [cap, hn]
    | _ => rfl
  have hs : (∑ y ∈ Xᶜ, cap a D src y) = ∑ e, if dem e ∈ X then 0 else D e := by
    rw [row, sum_nodes]
    simp [cap]
  have ue (u : Fin n) :
      (if unit u ∈ X then ∑ y ∈ Xᶜ, cap a D (unit u) y else 0) =
        if unit u ∈ X then a.q * a.b u else 0 := by
    split
    · exact hu u ‹_›
    · rfl
  have de (e : Fin m) :
      (if dem e ∈ X then ∑ y ∈ Xᶜ, cap a D (dem e) y else 0) = 0 := by
    split
    · exact he e ‹_›
    · rfl
  unfold cutCap
  conv_lhs =>
    enter [1]
    rw [show X = univ.filter (· ∈ X) by ext; simp]
  rw [sum_filter]
  simp only [sum_nodes, hx.1, hx.2, ite_true, ite_false, hs, ue, de, sum_const_zero,
    zero_add, price, units, sum_filter]
  exact add_comm _ _

theorem r2_canonical (D : Demand) {S : Units} (hi : IsIdeal a S) :
    cutCap (cap a D) (canonicalCut a S) = cost a D S := by
  have hc : Closed a (canonicalCut a S) := by
    unfold Closed
    rw [units_canonical]
    exact ⟨hi, by simp [canonicalCut]⟩
  rw [cut_closed_eq a D (canonical_sz a S) hc, units_canonical]
  simp [canonicalCut, cost, rent]

theorem r2_full_cut (D : Demand) :
    cutCap (cap a D) (canonicalCut a univ) = a.q * P a ∧ a.q * P a < H a := by
  rw [r2_canonical a D (fun _ _ => subset_univ _)]
  simp [cost, rent, price, P, H, mul_sum]

theorem r2_lower {D : Demand} {X : Finset V} (hx : IsSZCut X)
    (h : cutCap (cap a D) X < H a) :
    IsIdeal a (units X) ∧ cost a D (units X) ≤ cutCap (cap a D) X := by
  have hc := (r2_no_forced_arc a h).2
  rw [cut_closed_eq a D hx hc]
  refine ⟨hc.1, Nat.add_le_add_left (sum_le_sum ?_) _⟩
  intro e _
  by_cases he : dem e ∈ X
  · simp [he, hc.2 e he]
  · rw [ite_eq_right he]; split <;> simp

def MinCut (c : Capacity) (X : Finset V) :=
  IsSZCut X ∧ ∀ Y, IsSZCut Y → cutCap c X ≤ cutCap c Y
def GreatestCut (c : Capacity) (X : Finset V) :=
  MinCut c X ∧ ∀ Y, MinCut c Y → Y ⊆ X
def GreatestIdeal (D : Demand) (S : Units) :=
  IsIdeal a S ∧ ∀ R, IsIdeal a R →
    cost a D S ≤ cost a D R ∧ (cost a D R ≤ cost a D S → R ⊆ S)

theorem r2_min_cut_reduction {D : Demand} {X : Finset V}
    (h : MinCut (cap a D) X) (A : ℕ) :
    IsIdeal a (units X) ∧ A + cutCap (cap a D) X = A + cost a D (units X) ∧
      ∀ S, IsIdeal a S → A + cutCap (cap a D) X ≤ A + cost a D S := by
  have small := h.2 _ (canonical_sz a univ)
  rw [(r2_full_cut a D).1] at small
  obtain ⟨hi, hl⟩ := r2_lower a h.1 (small.trans_lt (r2_full_cut a D).2)
  have best (S) (hs : IsIdeal a S) : cutCap (cap a D) X ≤ cost a D S := by
    rw [← r2_canonical a D hs]
    exact h.2 _ (canonical_sz a S)
  exact ⟨hi, congrArg (A + ·) (le_antisymm (best _ hi) hl),
    fun S hs => Nat.add_le_add_left (best S hs) _⟩

theorem greatest_ideal {D : Demand} {X : Finset V} (h : GreatestCut (cap a D) X) :
    GreatestIdeal a D (units X) := by
  obtain ⟨hi, eq, best⟩ := r2_min_cut_reduction a h.1 0
  simp only [zero_add] at eq best
  refine ⟨hi, fun R hr => ⟨eq ▸ best R hr, fun hle => ?_⟩⟩
  have hR : MinCut (cap a D) (canonicalCut a R) := by
    refine ⟨canonical_sz a R, fun Y hy => ?_⟩
    rw [r2_canonical a D hr]
    rw [← eq] at hle
    exact hle.trans (h.1.2 Y hy)
  have hsub := h.2 _ hR
  intro u hu
  exact mem_units.mpr (hsub (by simp [canonicalCut, hu]))


/-! ### Flow duality and residual closure -/

def divAt (f : Flow) (x : V) := ∑ y, f x y
def flowVal (f : Flow) := divAt f src
def resCap (c : Capacity) (f : Flow) (x y : V) : ℤ := c x y - f x y

structure IsValidFlow (c : Capacity) (f : Flow) : Prop where
  le : ∀ x y, f x y ≤ (c x y : ℤ)
  skew : ∀ x y, f x y = -f y x
  conservation : ∀ x, x ≠ src → x ≠ snk → divAt f x = 0

theorem cross_sum {c : Capacity} {f : Flow} (hf : IsValidFlow c f)
    {X : Finset V} (hx : IsSZCut X) :
    flowVal f = ∑ x ∈ X, ∑ y ∈ Xᶜ, f x y := by
  have cancel : (∑ x ∈ X, ∑ y ∈ X, f x y) = 0 := by
    have he : (∑ x ∈ X, ∑ y ∈ X, f x y) = -(∑ x ∈ X, ∑ y ∈ X, f x y) := by
      conv_lhs => rw [sum_comm]
      rw [← sum_neg_distrib]
      apply sum_congr rfl
      intro y _
      rw [← sum_neg_distrib]
      exact sum_congr rfl fun x _ => hf.skew x y
    omega
  have one : (∑ x ∈ X, divAt f x) = flowVal f := by
    unfold flowVal
    apply sum_eq_single_of_mem src hx.1
    intro x h hx'
    exact hf.conservation _ hx' (by rintro rfl; exact hx.2 h)
  rw [← one, ← zero_add (∑ x ∈ X, ∑ y ∈ Xᶜ, f x y), ← cancel, ← sum_add_distrib]
  exact sum_congr rfl fun x _ => (sum_add_sum_compl X (f x)).symm

theorem weak_duality {c : Capacity} {f : Flow} (hf : IsValidFlow c f)
    {X : Finset V} (hx : IsSZCut X) : flowVal f ≤ (cutCap c X : ℤ) := by
  rw [cross_sum hf hx, cutCap]
  push_cast
  exact sum_le_sum fun x _ => sum_le_sum fun y _ => hf.le x y

theorem tight_iff {c : Capacity} {f : Flow} (hf : IsValidFlow c f)
    {X : Finset V} (hx : IsSZCut X) :
    flowVal f = (cutCap c X : ℤ) ↔
      ∀ x ∈ X, ∀ y ∉ X, ¬ 0 < resCap c f x y := by
  rw [cross_sum hf hx, cutCap]
  push_cast
  rw [sum_eq_sum_iff_of_le (fun x _ => sum_le_sum fun y _ => hf.le x y)]
  simp only [sum_eq_sum_iff_of_le (fun y _ => hf.le _ y), mem_compl, resCap,
    not_lt, sub_nonpos]
  exact ⟨fun h x hx' y hy => (h x hx' y hy).ge,
    fun h x hx' y hy => le_antisymm (hf.le _ _) (h x hx' y hy)⟩

inductive Reaches {α : Type} (r : α → α → Prop) (z : α) : α → Prop
  | done : Reaches r z z
  | step {x y} : r x y → Reaches r z y → Reaches r z x

def positive (c : Capacity) (f : Flow) (x y : V) := 0 < resCap c f x y
instance (c : Capacity) (f : Flow) (x y : V) : Decidable (positive c f x y) :=
  inferInstanceAs (Decidable (0 < resCap c f x y))
def CanReachSnk (c : Capacity) (f : Flow) := Reaches (positive c f) snk

theorem r3_residual_sink_complement_maximal_mincut {c : Capacity} {f : Flow}
    (hf : IsValidFlow c f) (hn : ¬ CanReachSnk c f src)
    {X : Finset V} (hX : ∀ x, x ∈ X ↔ ¬ CanReachSnk c f x) :
    flowVal f = (cutCap c X : ℤ) ∧ GreatestCut c X ∧
      ∀ g, IsValidFlow c g → flowVal g ≤ flowVal f := by
  have hx : IsSZCut X := ⟨(hX _).mpr hn, fun h => (hX _).mp h .done⟩
  have eq : flowVal f = (cutCap c X : ℤ) := by
    apply (tight_iff hf hx).mpr
    intro x h y hy r
    exact (hX x).mp h (.step r (Classical.byContradiction fun h' => hy ((hX y).mpr h')))
  have hmin : MinCut c X := by
    refine ⟨hx, fun Y hy => ?_⟩
    have := weak_duality hf hy
    omega
  refine ⟨eq, ⟨hmin, ?_⟩, fun g hg => (weak_duality hg hx).trans eq.ge⟩
  intro Y hy x h
  have te : flowVal f = (cutCap c Y : ℤ) := by
    have := hy.2 X hx
    have := weak_duality hf hy.1
    omega
  apply (hX x).mpr
  intro reach
  induction reach with
  | done => exact hy.1.2 h
  | @step x y r _ ih =>
    apply ih
    by_contra hn'
    exact (tight_iff hf hy.1).mp te x h y hn' r


/-! ### Metered stack search. Each vertex expands its incoming list at most once. -/

section DFS

variable {α : Type} [DecidableEq α] [Fintype α]
variable (adj : α → List α) (r : α → α → Prop) [DecidableRel r] (z : α)

inductive Path (edge : α → α → Prop) (target : α) : α → List α → Prop
  | done : Path edge target target []
  | step {x y p} : edge x y → Path edge target y p → Path edge target x (y :: p)

omit [DecidableEq α] [Fintype α] [DecidableRel r] in
theorem Path.reach {x : α} {p : List α} (h : Path r z x p) : Reaches r z x := by
  induction h with
  | done => exact .done
  | step e _ ih => exact .step e ih

structure Search (α : Type) where
  seen : Finset α
  route : α → List α
  todo : List (α × List α)
  work : ℕ

def expand (s : Search α) (x : α) (p : List α) (rest : List (α × List α)) : Search α :=
  if x ∈ s.seen then {s with todo := rest, work := s.work + 1}
  else
    let next := ((adj x).filter fun u => decide (r u x)).map fun u => (u, x :: p)
    ⟨insert x s.seen, Function.update s.route x p, next ++ rest,
      s.work + 1 + (adj x).length⟩

def dfs : ℕ → Search α → Search α
  | 0, s => s
  | k+1, s => match s.todo with
    | [] => s
    | (x,p) :: rest => dfs k (expand adj r s x p rest)

def mass (s : Search α) :=
  s.todo.length + 2 * (∑ x ∈ s.seenᶜ, (adj x).length)

def edges := ∑ x, (adj x).length

def search : Search α :=
  dfs adj r (1 + 2 * edges adj) ⟨∅, fun _ => [], [(z, [])], 0⟩

structure Sound (s : Search α) : Prop where
  path : ∀ x ∈ s.seen, Path r z x (s.route x) ∧ (x :: s.route x).Nodup
  jobs : ∀ x p, (x,p) ∈ s.todo → Path r z x p ∧ p.Nodup ∧ ∀ y ∈ p, y ∈ s.seen
  frontier : ∀ u, u = z ∨ (∃ v ∈ s.seen, r u v) → u ∈ s.seen ∨ ∃ p, (u,p) ∈ s.todo

omit [Fintype α] in
theorem expand_sound (covers : ∀ u v, r u v → u ∈ adj v)
    {s : Search α} (hs : Sound r z s) {x p rest} (ht : s.todo = (x,p) :: rest) :
    Sound r z (expand adj r s x p rest) := by
  have carry (u) (h : u = z ∨ ∃ v ∈ s.seen, r u v) :
      u = x ∨ u ∈ s.seen ∨ ∃ q, (u,q) ∈ rest := by
    rcases hs.frontier u h with h' | ⟨q,hq⟩
    · exact .inr (.inl h')
    rw [ht, List.mem_cons] at hq
    rcases hq with e | e
    · exact .inl (congrArg Prod.fst e)
    · exact .inr (.inr ⟨q,e⟩)
  have sub (u q) (h : (u,q) ∈ rest) := hs.jobs u q (ht ▸ List.mem_cons_of_mem _ h)
  unfold expand
  split
  next hx =>
    refine ⟨hs.path, sub, fun u h => ?_⟩
    rcases carry u h with rfl | h'
    · exact .inl hx
    · exact h'
  next hx =>
    obtain ⟨path,nd,inside⟩ := hs.jobs x p (by rw [ht]; simp)
    have simple : (x :: p).Nodup := List.nodup_cons.mpr ⟨fun h => hx (inside x h), nd⟩
    constructor
    · intro u hu
      change u ∈ insert x s.seen at hu
      change Path r z u (Function.update s.route x p u) ∧ _
      rcases mem_insert.mp hu with rfl | h
      · simpa using And.intro path simple
      · have neq : u ≠ x := by rintro rfl; contradiction
        simpa [Function.update_of_ne neq] using hs.path u h
    · intro u q h
      simp only [List.mem_append, List.mem_map, List.mem_filter, decide_eq_true_eq,
        Prod.mk.injEq] at h
      rcases h with ⟨v,⟨_,e⟩,rfl,rfl⟩ | h
      · refine ⟨.step e path, simple, ?_⟩
        intro y hy
        exact mem_insert.mpr ((List.mem_cons.mp hy).imp_right (inside y))
      obtain ⟨pa,ns,ins⟩ := sub _ _ h
      exact ⟨pa,ns,fun y hy => mem_insert_of_mem (ins y hy)⟩
    · intro u h
      change u = z ∨ (∃ v ∈ insert x s.seen, r u v) at h
      by_cases e : r u x
      · right
        refine ⟨x :: p, List.mem_append_left _ (List.mem_map.mpr ⟨u, ?_, rfl⟩)⟩
        simp [covers u x e, e]
      have old : u = z ∨ ∃ v ∈ s.seen, r u v := by
        rcases h with h | ⟨v,hv,ev⟩
        · exact .inl h
        rcases mem_insert.mp hv with rfl | hv'
        · contradiction
        · exact .inr ⟨v,hv',ev⟩
      rcases carry u old with h' | h' | ⟨q,hq⟩
      · exact .inl (mem_insert.mpr (.inl h'))
      · exact .inl (mem_insert_of_mem h')
      · exact .inr ⟨q,List.mem_append_right _ hq⟩

theorem expand_mass {s : Search α} {x p rest} (ht : s.todo = (x,p) :: rest) :
    let t := expand adj r s x p rest
    mass adj t < mass adj s ∧ t.work + mass adj t ≤ s.work + mass adj s := by
  dsimp only [expand]
  split
  · simp only [mass, ht, List.length_cons]; omega
  next hx =>
    have he : s.seenᶜ = insert x (insert x s.seen)ᶜ := by
      ext y
      by_cases h : y = x <;> simp [h, hx]
    have hl := List.length_filter_le (fun u => decide (r u x)) (adj x)
    simp only [mass, ht, List.length_cons, List.length_append, List.length_map]
    rw [he, sum_insert (by simp)]
    omega

theorem dfs_spec (covers : ∀ u v, r u v → u ∈ adj v)
    {k : ℕ} {s : Search α} (hs : Sound r z s) (hk : mass adj s ≤ k) :
    Sound r z (dfs adj r k s) ∧ (dfs adj r k s).todo = [] ∧
      (dfs adj r k s).work ≤ s.work + mass adj s := by
  induction k generalizing s with
  | zero =>
    exact ⟨hs, List.length_eq_zero_iff.mp (by rw [dfs]; unfold mass at hk; omega), Nat.le_add_right _ _⟩
  | succ k ih =>
    rw [dfs]
    cases ht : s.todo with
    | nil => exact ⟨hs, ht, Nat.le_add_right _ _⟩
    | cons j rest =>
      obtain ⟨x,p⟩ := j
      obtain ⟨lt,le⟩ := expand_mass adj r ht
      obtain ⟨ok,empty,bound⟩ := ih (expand_sound adj r z covers hs ht) (by omega)
      exact ⟨ok,empty,bound.trans le⟩

theorem search_spec (covers : ∀ u v, r u v → u ∈ adj v) :
    let s := search adj r z
    (∀ x, x ∈ s.seen ↔ Reaches r z x) ∧
    (∀ x ∈ s.seen, Path r z x (s.route x) ∧ (x :: s.route x).Nodup) ∧
    s.work ≤ 1 + 2 * edges adj := by
  let start : Search α := ⟨∅, fun _ => [], [(z, [])], 0⟩
  have hs : Sound r z start := by
    constructor
    · simp [start]
    · intro x p h
      simp [start] at h
      obtain ⟨rfl,rfl⟩ := h
      exact ⟨.done, by simp⟩
    · simp [start]
  have he : mass adj start = 1 + 2 * edges adj := by simp [mass, start, edges]
  obtain ⟨ok,empty,bound⟩ := dfs_spec adj r z covers hs he.le
  refine ⟨fun x => ⟨fun h => Path.reach r z (ok.path x h).1, ?_⟩, ok.path, ?_⟩
  · have close (u) (h : u = z ∨ ∃ v ∈ (search adj r z).seen, r u v) :
        u ∈ (search adj r z).seen := by
      rcases ok.frontier u h with yes | ⟨q,hq⟩
      · exact yes
      · simp [empty] at hq
    intro h
    induction h with
    | done => exact close _ (.inl rfl)
    | step e _ ih => exact close _ (.inr ⟨_,ih,e⟩)
  · rwa [he, show start.work = 0 from rfl, zero_add] at bound

end DFS


/-- An indexed graph includes both orientations, even for dormant source arcs.
The index is fixed for the whole stream. Its construction belongs to input work. -/
structure Index where
  adj : V → List V
  covers : ∀ x y, 0 < cap a (fun _ => 1) x y ∨ 0 < cap a (fun _ => 1) y x → x ∈ adj y

variable (idx : Index a)
def N (m n : ℕ) := m + n + 2
def G := N m n + edges idx.adj

theorem node_count : Fintype.card V = N m n := by
  have h := sum_nodes (m := m) (n := n) (fun _ => (1 : ℕ))
  simp at h
  unfold N
  omega

theorem covers_residual {D : Demand} {f : Flow} (hf : IsValidFlow (cap a D) f) :
    ∀ x y, positive (cap a D) f x y → x ∈ idx.adj y := by
  have pos (x y) (h : 0 < cap a D x y) : 0 < cap a (fun _ => 1) x y := by
    cases x <;> cases y <;> first | exact h | exact Nat.zero_lt_one
  intro x y h
  apply idx.covers
  unfold positive resCap at h
  have := hf.le y x
  have := hf.skew x y
  rcases show 0 < cap a D x y ∨ 0 < cap a D y x by omega with h' | h'
  · exact .inl (pos _ _ h')
  · exact .inr (pos _ _ h')

def reverseSinkReachable (D : Demand) (f : Flow) :=
  search idx.adj (positive (cap a D) f) snk

def computeSinkReachable (D : Demand) (f : Flow) :=
  (reverseSinkReachable a idx D f).seen

theorem computeSinkReachable_iff {D : Demand} {f : Flow} (hf : IsValidFlow (cap a D) f)
    (x : V) : x ∈ computeSinkReachable a idx D f ↔ CanReachSnk (cap a D) f x :=
  (search_spec _ _ snk (covers_residual a idx hf)).1 x

def findAugmentingPath (D : Demand) (f : Flow) : Option (List V) × ℕ :=
  let s := reverseSinkReachable a idx D f
  (if src ∈ s.seen then some (s.route src) else none, s.work)

theorem find_spec {D : Demand} {f : Flow} (hf : IsValidFlow (cap a D) f) :
    let found := findAugmentingPath a idx D f
    found.2 ≤ 2 * G a idx ∧
      match found.1 with
      | none => ¬ CanReachSnk (cap a D) f src
      | some p => Path (positive (cap a D) f) snk src p ∧
          (src :: p).Nodup ∧ p.length ≤ G a idx := by
  obtain ⟨reach,ok,bound⟩ := search_spec _ _ snk (covers_residual a idx hf)
  unfold findAugmentingPath reverseSinkReachable
  refine ⟨by dsimp only; unfold G N; omega, ?_⟩
  dsimp only
  by_cases h : src ∈ (search idx.adj (positive (cap a D) f) snk).seen
  · rw [ite_eq_left h]
    obtain ⟨path,nd⟩ := ok _ h
    have len := List.Nodup.length_le_card nd
    rw [node_count, List.length_cons] at len
    exact ⟨path,nd,(Nat.le_succ _).trans (len.trans (Nat.le_add_right _ _))⟩
  · rw [ite_eq_right h]
    exact fun hr => h ((reach _).mpr hr)

/-- One signed edge update. A one-unit supply cap limits the integral bottleneck. -/
def push (f : Flow) (x y : V) : Flow := fun u v =>
  f u v + (if u = x ∧ v = y then 1 else 0) - (if u = y ∧ v = x then 1 else 0)

def augmentAlongPath (f : Flow) : V → List V → Flow
  | _, [] => f
  | x, y :: ys => push (augmentAlongPath f y ys) x y

theorem push_div (f : Flow) (x y u : V) :
    divAt (push f x y) u = divAt f u + (if u = x then 1 else 0) -
      (if u = y then 1 else 0) := by
  unfold divAt push
  rw [sum_sub_distrib, sum_add_distrib]
  have one (i j : V) : (∑ v, if u = i ∧ v = j then (1 : ℤ) else 0) =
      if u = i then 1 else 0 := by
    by_cases h : u = i <;> simp [h]
  rw [one,one]

theorem augment_spec {c : Capacity} {f : Flow} (hf : IsValidFlow c f)
    {x : V} {p : List V} (path : Path (positive c f) snk x p) (nd : (x :: p).Nodup) :
    let g := augmentAlongPath f x p
    (∀ u v, g u v ≤ (c u v : ℤ)) ∧ (∀ u v, g u v = -g v u) ∧
    (∀ u, divAt g u = divAt f u + (if u = x then 1 else 0) - (if u = snk then 1 else 0)) ∧
    (∀ u ∉ x :: p, ∀ v, g u v = f u v) := by
  induction path with
  | done => exact ⟨hf.le,hf.skew,by simp [augmentAlongPath],by simp [augmentAlongPath]⟩
  | @step x y p e _ ih =>
    obtain ⟨fresh,tail⟩ := List.nodup_cons.mp nd
    obtain ⟨le,sk,div,off⟩ := ih tail
    simp only [augmentAlongPath]
    refine ⟨?_,?_,?_,?_⟩
    · intro u v
      have h := le u v
      unfold push
      split
      next hxy =>
        obtain ⟨rfl,rfl⟩ := hxy
        rw [off _ fresh]
        unfold positive resCap at e
        split <;> omega
      next => split <;> omega
    · intro u v
      have h := sk u v
      unfold push
      simp only [and_comm (a := v = x), and_comm (a := v = y)]
      omega
    · intro u
      rw [push_div, div]
      omega
    · intro u hu v
      simp only [List.mem_cons, not_or] at hu
      simp [push,hu.1,hu.2.1,off u (by simp [hu.2.1,hu.2.2])]

theorem augment_valid {c : Capacity} {f : Flow} (hf : IsValidFlow c f)
    {p : List V} (path : Path (positive c f) snk src p) (nd : (src :: p).Nodup) :
    IsValidFlow c (augmentAlongPath f src p) ∧
      flowVal (augmentAlongPath f src p) = flowVal f + 1 := by
  obtain ⟨le,sk,div,_⟩ := augment_spec hf path nd
  refine ⟨⟨le,sk,fun u hs hz => ?_⟩, ?_⟩
  · rw [div, hf.conservation u hs hz]
    simp [hs,hz]
  · unfold flowVal
    rw [div]
    simp

theorem flow_bound {D : Demand} {f : Flow} (hf : IsValidFlow (cap a D) f) :
    flowVal f ≤ (a.q * P a : ℕ) := by
  have h := weak_duality hf (canonical_sz a univ)
  rwa [(r2_full_cut a D).1] at h

structure Solver (m n : ℕ) where
  flow : Node m n → Node m n → ℤ
  augs : ℕ
  work : ℕ

def solve (D : Demand) : ℕ → Flow → Solver m n
  | 0, f => ⟨f,0,0⟩
  | k+1, f =>
    let (path,w) := findAugmentingPath a idx D f
    match path with
    | none => ⟨f,0,w⟩
    | some p =>
      let t := solve D k (augmentAlongPath f src p)
      ⟨t.flow,t.augs+1,t.work+w+p.length⟩

def augmentToMaxFlow (D : Demand) (f : Flow) :=
  solve a idx D (a.q * P a - (flowVal f).toNat + 1) f

theorem solve_spec {D : Demand} {k : ℕ} {f : Flow} (hf : IsValidFlow (cap a D) f)
    (fuel : (a.q * P a : ℕ) < flowVal f + (k : ℤ)) :
    let t := solve a idx D k f
    IsValidFlow (cap a D) t.flow ∧ ¬ CanReachSnk (cap a D) t.flow src ∧
      flowVal t.flow = flowVal f + t.augs ∧ t.work ≤ (3 * t.augs + 2) * G a idx := by
  induction k generalizing f with
  | zero => have := flow_bound a hf; omega
  | succ k ih =>
    have hs := find_spec a idx hf
    rw [solve]
    cases he : findAugmentingPath a idx D f with
    | mk opt w =>
      rw [he] at hs
      cases opt with
      | none =>
        exact ⟨hf, hs.2, by simp, by simpa using hs.1⟩
      | some p =>
        obtain ⟨bound,path,nd,len⟩ := hs
        obtain ⟨valid,inc⟩ := augment_valid hf path nd
        obtain ⟨ok,done,eq,work⟩ := ih valid (by omega)
        refine ⟨ok,done,?_,?_⟩
        · dsimp only
          omega
        · dsimp only
          rw [show ∀ i : ℕ, 3 * (i+1) + 2 = 3*i + 2 + 3 by intro; omega, add_mul]
          omega

theorem augmentToMaxFlow_spec {D : Demand} {f : Flow} (hf : IsValidFlow (cap a D) f)
    (nonneg : 0 ≤ flowVal f) :
    let t := augmentToMaxFlow a idx D f
    IsValidFlow (cap a D) t.flow ∧ ¬ CanReachSnk (cap a D) t.flow src ∧
      flowVal t.flow = flowVal f + t.augs ∧ t.work ≤ (3 * t.augs + 2) * G a idx :=
  solve_spec a idx hf (by omega)


/-! ### Comparative statics and the two trigger branches -/

theorem ideal_union {S R : Units} (h : IsIdeal a S) (k : IsIdeal a R) :
    IsIdeal a (S ∪ R) := by
  intro u hu
  rcases mem_union.mp hu with h' | h'
  · exact (h u h').trans subset_union_left
  · exact (k u h').trans subset_union_right

theorem cost_add (D z : Demand) (S : Units) :
    cost a (D + z) S = cost a D S + rent a z S := by
  unfold cost rent
  rw [add_assoc, ← sum_add_distrib]
  congr 1
  apply sum_congr rfl
  intro e _
  split <;> simp

theorem cost_submod (D : Demand) (S R : Units) :
    cost a D (S ∪ R) + cost a D (S ∩ R) ≤ cost a D S + cost a D R := by
  have hp : price a (S ∪ R) + price a (S ∩ R) = price a S + price a R :=
    sum_union_inter
  have hr : rent a D (S ∪ R) + rent a D (S ∩ R) ≤ rent a D S + rent a D R := by
    unfold rent
    rw [← sum_add_distrib, ← sum_add_distrib]
    apply sum_le_sum
    intro e _
    by_cases hs : a.C e ⊆ S
    · by_cases ht : a.C e ⊆ R
      · simp [hs.trans (subset_union_left (s₂ := R)), subset_inter hs ht, hs, ht]
      · simp [hs.trans (subset_union_left (s₂ := R)), hs, ht]
    · by_cases ht : a.C e ⊆ R
      · simp [ht.trans (subset_union_right (s₁ := S)), hs, ht]
      · simp only [hs, ht, ite_false]; split_ifs <;> omega
  unfold cost
  omega

theorem monotone_ideal {D z : Demand} {S R : Units}
    (hs : GreatestIdeal a D S) (hr : GreatestIdeal a (D + z) R) : S ⊆ R := by
  have hi : IsIdeal a (S ∩ R) := by
    intro u hu
    exact subset_inter (hs.1 u (mem_inter.mp hu).1) (hr.1 u (mem_inter.mp hu).2)
  have inner := (hs.2 _ hi).1
  have sub := cost_submod a D S R
  have rentle : rent a z (S ∪ R) ≤ rent a z R := by
    apply sum_le_sum
    intro e _
    by_cases h : a.C e ⊆ R
    · simp [h,h.trans (show R ⊆ S ∪ R from subset_union_right)]
    · rw [ite_eq_right h]; split <;> simp
  apply (show S ⊆ S ∪ R from subset_union_left).trans
  apply (hr.2 _ (ideal_union a hs.1 hr.1)).2
  rw [cost_add, cost_add]
  omega

theorem cap_mono {D E : Demand} (h : ∀ e, D e ≤ E e) (x y : V) :
    cap a D x y ≤ cap a E x y := by
  cases x <;> cases y <;> first | exact le_rfl | exact h _

theorem cut_mono {D E : Demand} (h : ∀ e, D e ≤ E e) (X : Finset V) :
    cutCap (cap a D) X ≤ cutCap (cap a E) X :=
  sum_le_sum fun x _ => sum_le_sum fun y _ => cap_mono a h x y

theorem grow_valid {D : Demand} (z : Demand) {f : Flow} (hf : IsValidFlow (cap a D) f) :
    IsValidFlow (cap a (D+z)) f :=
  ⟨fun x y => (hf.le x y).trans (Int.ofNat_le.mpr
    (cap_mono a (D := D) (E := D+z) (fun _ => Nat.le_add_right _ _) x y)),
    hf.skew,hf.conservation⟩

theorem min_closed {D : Demand} {X : Finset V} (h : MinCut (cap a D) X) : Closed a X := by
  have he := h.2 _ (canonical_sz a univ)
  rw [(r2_full_cut a D).1] at he
  exact (r2_no_forced_arc a (he.trans_lt (r2_full_cut a D).2)).2

theorem min_increment {D : Demand} {X : Finset V} (h : MinCut (cap a D) X) (z : Demand) :
    cutCap (cap a (D+z)) X =
      cutCap (cap a D) X + ∑ e, if dem e ∈ X then 0 else z e := by
  rw [cut_closed_eq a _ h.1 (min_closed a h), cut_closed_eq a D h.1 (min_closed a h),
    add_assoc, ← sum_add_distrib]
  congr 1
  apply sum_congr rfl
  intro e _
  split <;> simp

theorem uncovered_increases_every_cut {D z : Demand} {X : Finset V}
    (h : GreatestCut (cap a D) X) {e : Fin m} (he : 0 < z e) (hu : ¬ a.C e ⊆ units X)
    {Y : Finset V} (hy : IsSZCut Y) :
    cutCap (cap a D) X + 1 ≤ cutCap (cap a (D+z)) Y := by
  have low := h.1.2 Y hy
  by_cases eq : cutCap (cap a D) Y ≤ cutCap (cap a D) X
  · have old : MinCut (cap a D) Y := ⟨hy,fun W hw => eq.trans (h.1.2 W hw)⟩
    have no : dem e ∉ Y := fun h' => hu ((min_closed a h.1).2 e (h.2 Y old h'))
    have bound := single_le_sum (f := fun i => if dem i ∈ Y then 0 else z i)
      (fun _ _ => Nat.zero_le _) (mem_univ e)
    rw [ite_eq_right no] at bound
    rw [min_increment a old]
    omega
  · have := cut_mono a (D := D) (E := D+z) (fun _ => Nat.le_add_right _ _) Y
    omega


theorem covered_preserves_cut {D z : Demand} {X : Finset V}
    (h : GreatestCut (cap a D) X) (covered : ∀ e, 0 < z e → a.C e ⊆ units X) :
    cutCap (cap a (D+z)) X = cutCap (cap a D) X ∧ GreatestCut (cap a (D+z)) X := by
  obtain ⟨hi,eq,_⟩ := r2_min_cut_reduction a h.1 0
  simp only [zero_add] at eq
  have yes (e : Fin m) (he : 0 < z e) : dem e ∈ X := by
    have hcan : MinCut (cap a D) (canonicalCut a (units X)) := by
      refine ⟨canonical_sz a _, fun Y hy => ?_⟩
      rw [r2_canonical a D hi, ← eq]
      exact h.1.2 Y hy
    exact h.2 _ hcan (by simp [canonicalCut,covered e he])
  have same : cutCap (cap a (D+z)) X = cutCap (cap a D) X := by
    rw [min_increment a h.1]
    have hz : (∑ e, if dem e ∈ X then 0 else z e) = 0 := by
      apply sum_eq_zero
      intro e _
      by_cases h0 : 0 < z e
      · simp [yes e h0]
      · simp [Nat.eq_zero_of_not_pos h0]
    rw [hz, add_zero]
  have mono := cut_mono a (D := D) (E := D+z) (fun _ => Nat.le_add_right _ _)
  refine ⟨same, ⟨h.1.1,fun Y hy => same.le.trans ((h.1.2 Y hy).trans (mono Y))⟩, ?_⟩
  intro Y hy
  apply h.2
  exact ⟨hy.1,fun W hw => (mono Y).trans ((hy.2 X h.1.1).trans (same.le.trans (h.1.2 W hw)))⟩


/-! ### Stream interpreter

A round supplies a dense input vector (charge one input inspection per slot).
On a refresh we rescan the support rows. Those inspections are charged even
for unchanged rows and are covered by the indexed residual graph size.
-/

def missing (S : Units) (e : Fin m) := (a.C e \ S).card
def supportSize := ∑ e, (a.C e).card

theorem missing_zero (S : Units) (e : Fin m) :
    missing a S e = 0 ↔ a.C e ⊆ S := by simp [missing]

theorem row_bound : m + supportSize a ≤ G a idx := by
  have row (e : Fin m) : (a.C e).card ≤ (idx.adj (dem e)).length := by
    have sub : (a.C e).image (Node.unit (m := m)) ⊆ (idx.adj (dem e)).toFinset := by
      intro x hx
      obtain ⟨u,hu,rfl⟩ := mem_image.mp hx
      apply List.mem_toFinset.mpr
      apply idx.covers
      right
      simp [cap,hu,H]
    have h := (card_le_card sub).trans (List.toFinset_card_le _)
    rwa [card_image_of_injective _ (by intros x y hxy; exact Node.unit.inj hxy)] at h
  have h := sum_le_sum (s := univ) fun e _ => row e
  unfold G N edges supportSize
  rw [sum_nodes]
  omega

structure State (m n : ℕ) where
  D : Fin m → ℕ
  flow : Node m n → Node m n → ℤ
  X : Finset (Node m n)
  S_cur : Finset (Fin n)
  missing : Fin m → ℕ
  triggers : ℕ
  totalAugs : ℕ
  graphWork : ℕ
  missingUpdateWork : ℕ
  roundOverhead : ℕ

local notation "St" => State m n

def State.work (s : St) := s.graphWork + s.missingUpdateWork + s.roundOverhead
def State.capacity (s : St) := cap a s.D
def Trigger (s : St) (z : Demand) := ∃ e, 0 < z e ∧ 0 < s.missing e
instance (s : St) (z : Demand) : Decidable (Trigger s z) :=
  inferInstanceAs (Decidable (∃ e, 0 < z e ∧ 0 < s.missing e))

def refresh (s : St) : St :=
  let r := reverseSinkReachable a idx s.D s.flow
  let X := r.seenᶜ
  let S := units X
  {s with
    X := X, S_cur := S, missing := missing a S,
    graphWork := s.graphWork + r.work + N m n,
    missingUpdateWork := s.missingUpdateWork + m + supportSize a}

def initState : St :=
  refresh a idx ⟨0,0,∅,∅,0,0,0,0,0,0⟩

def advance (s : St) (z : Demand) : St :=
  {s with D := s.D + z, roundOverhead := s.roundOverhead + 1 + m}

def recompute (s : St) : St :=
  let t := augmentToMaxFlow a idx s.D s.flow
  refresh a idx {s with
    flow := t.flow, triggers := s.triggers + 1,
    totalAugs := s.totalAugs + t.augs, graphWork := s.graphWork + N m n + t.work}

def stepState (s : St) (z : Demand) : St :=
  if Trigger s z then recompute a idx (advance s z) else advance s z

def runStream (zs : List (Fin m → ℕ)) : St :=
  zs.foldl (stepState a idx) (initState a idx)

@[simp] theorem run_nil : runStream a idx [] = initState a idx := rfl
@[simp] theorem run_snoc (zs : List (Fin m → ℕ)) (z : Demand) :
    runStream a idx (zs ++ [z]) = stepState a idx (runStream a idx zs) z := by
  simp [runStream]

@[simp] theorem step_demand (s : St) (z : Demand) :
    (stepState a idx s z).D = s.D + z := by unfold stepState; split <;> rfl

structure Optimal (s : St) : Prop where
  valid : IsValidFlow (cap a s.D) s.flow
  tight : flowVal s.flow = (cutCap (cap a s.D) s.X : ℤ)
  best : GreatestCut (cap a s.D) s.X
  installed : s.S_cur = units s.X
  counts : s.missing = missing a s.S_cur

theorem Optimal.ideal {s : St} (h : Optimal a s) : GreatestIdeal a s.D s.S_cur :=
  h.installed.symm ▸ greatest_ideal a h.best

theorem Optimal.exact {s : St} (h : Optimal a s) :
    flowVal s.flow = (cost a s.D s.S_cur : ℤ) := by
  have he := (r2_min_cut_reduction a h.best.1 0).2.1
  simp only [zero_add] at he
  rw [h.tight, h.installed, he]

theorem refresh_spec {s : St} (hf : IsValidFlow (cap a s.D) s.flow)
    (hn : ¬ CanReachSnk (cap a s.D) s.flow src) :
    Optimal a (refresh a idx s) ∧
      (refresh a idx s).work ≤ s.work + 4 * G a idx := by
  have hx : ∀ x, x ∈ (refresh a idx s).X ↔ ¬ CanReachSnk (cap a s.D) s.flow x := by
    intro x
    exact mem_compl.trans (not_congr (computeSinkReachable_iff a idx hf x))
  obtain ⟨eq,hmax,_⟩ := r3_residual_sink_complement_maximal_mincut hf hn hx
  refine ⟨⟨hf,eq,hmax,rfl,rfl⟩,?_⟩
  have w := (search_spec _ _ snk (covers_residual a idx hf)).2.2
  have row := row_bound a idx
  simp only [State.work,refresh,reverseSinkReachable]
  unfold G N at *
  omega

theorem zero_flow (c : Capacity) : IsValidFlow c 0 := by
  constructor <;> simp [divAt]

theorem Optimal.maximum {s : St} (h : Optimal a s) (f : Flow)
    (hf : IsValidFlow (cap a s.D) f) : flowVal f ≤ flowVal s.flow :=
  (weak_duality hf h.best.1.1).trans h.tight.ge

theorem GreatestIdeal.unique {D : Demand} {R S : Units}
    (hr : GreatestIdeal a D R) (hs : GreatestIdeal a D S) : R = S :=
  Subset.antisymm ((hs.2 R hr.1).2 (hr.2 S hs.1).1) ((hr.2 S hs.1).2 (hs.2 R hr.1).1)

/-- The algorithm supplies existence for arbitrary cumulative inputs, including
the empty graph. No minimizer enumeration or max-flow oracle is needed. -/
theorem r3_executable_solution (D : Demand) :
    let f := (augmentToMaxFlow a idx D 0).flow
    let X := (computeSinkReachable a idx D f)ᶜ
    IsValidFlow (cap a D) f ∧ flowVal f = (cutCap (cap a D) X : ℤ) ∧
      GreatestCut (cap a D) X ∧ GreatestIdeal a D (units X) := by
  obtain ⟨hf,hn,_⟩ := augmentToMaxFlow_spec a idx (D := D) (zero_flow _)
    (by simp [flowVal,divAt])
  obtain ⟨eq,cut,_⟩ := r3_residual_sink_complement_maximal_mincut hf hn
    (X := (computeSinkReachable a idx D (augmentToMaxFlow a idx D 0).flow)ᶜ)
    (fun x => mem_compl.trans (not_congr (computeSinkReachable_iff a idx hf x)))
  exact ⟨hf,eq,cut,greatest_ideal a cut⟩

theorem init_spec :
    Optimal a (initState a idx) ∧ (initState a idx).work ≤ 4 * G a idx := by
  let s : St := ⟨0,0,∅,∅,0,0,0,0,0,0⟩
  have hn : ¬ CanReachSnk (cap a s.D) s.flow src := by
    intro h
    cases h with
    | @step _ y e _ => cases y <;> simp [positive,resCap,cap,s] at e
  have h := refresh_spec a idx (s := s) (zero_flow _) hn
  rwa [show s.work = 0 from rfl, zero_add] at h

/-- Free vertices can be installed together exactly when their prerequisites
are free too. Without that condition the greatest zero-price ideal is used. -/
theorem init_maximal_free :
    GreatestIdeal a 0 (initState a idx).S_cur ∧
    ∀ R, IsIdeal a R → (∀ u ∈ R, a.b u = 0) → R ⊆ (initState a idx).S_cur := by
  have hi : GreatestIdeal a 0 (initState a idx).S_cur := (init_spec a idx).1.ideal a
  refine ⟨hi, fun R hr hz => (hi.2 R hr).2 ?_⟩
  have h : price a R = 0 := sum_eq_zero fun u hu => by rw [hz u hu, mul_zero]
  simp [cost,h,rent]

theorem step_covered {s : St} {z : Demand} (hs : Optimal a s) (h : ¬ Trigger s z) :
    stepState a idx s z = advance s z ∧ Optimal a (stepState a idx s z) := by
  have hc (e) (he : 0 < z e) : a.C e ⊆ units s.X := by
    rw [← hs.installed, ← missing_zero, ← hs.counts]
    exact Nat.eq_zero_of_not_pos fun hp => h ⟨e,he,hp⟩
  obtain ⟨eq,hmax⟩ := covered_preserves_cut a hs.best hc
  rw [stepState, ite_eq_right h]
  exact ⟨rfl,⟨grow_valid a z hs.valid, hs.tight.trans (congrArg Nat.cast eq.symm),
    hmax,hs.installed,hs.counts⟩⟩

theorem step_triggered {s : St} {z : Demand} (hs : Optimal a s) (h : Trigger s z) :
    let s' := stepState a idx s z
    let t := augmentToMaxFlow a idx (s.D+z) s.flow
    Optimal a s' ∧ flowVal s'.flow = flowVal s.flow + t.augs ∧
      1 ≤ t.augs ∧ s'.triggers = s.triggers + 1 ∧ s'.totalAugs = s.totalAugs + t.augs ∧
      s'.work ≤ s.work + 1 + m + (3*t.augs + 7) * G a idx := by
  rw [stepState, ite_eq_left h]
  let t := augmentToMaxFlow a idx (s.D+z) s.flow
  let pre := {advance s z with
    flow := t.flow, triggers := s.triggers + 1,
    totalAugs := s.totalAugs + t.augs, graphWork := s.graphWork + N m n + t.work}
  obtain ⟨hf,hn,inc,bound⟩ := augmentToMaxFlow_spec a idx (grow_valid a z hs.valid)
    (by rw [hs.tight]; positivity)
  obtain ⟨ok,work⟩ := refresh_spec a idx (s := pre) hf hn
  refine ⟨ok,inc,?_,rfl,rfl,?_⟩
  · obtain ⟨e,he,hm⟩ := h
    rw [hs.counts, hs.installed] at hm
    have grew := uncovered_increases_every_cut a hs.best he
      (fun hsub => (Nat.ne_of_gt hm) ((missing_zero a _ _).mpr hsub)) ok.best.1.1
    have eq : flowVal t.flow = (cutCap (cap a (s.D+z)) (refresh a idx pre).X : ℤ) := ok.tight
    change flowVal t.flow = flowVal s.flow + t.augs at inc
    have := hs.tight
    change 1 ≤ t.augs
    omega
  · apply work.trans
    change t.work ≤ (3 * t.augs + 2) * G a idx at bound
    change pre.work + 4 * G a idx ≤ s.work + 1 + m + (3 * t.augs + 7) * G a idx
    have ng : N m n ≤ G a idx := Nat.le_add_right _ _
    simp only [pre,State.work,advance]
    rw [show 3 * t.augs + 7 = 3 * t.augs + 2 + 5 by omega, add_mul]
    omega


theorem run_invariants (zs : List (Fin m → ℕ)) :
    let s := runStream a idx zs
    Optimal a s ∧ flowVal s.flow = (s.totalAugs : ℤ) ∧ s.triggers ≤ s.totalAugs ∧
      s.roundOverhead = zs.length * (1 + m) ∧
      s.work ≤ zs.length * (1 + m) + (10 * s.totalAugs + 4) * G a idx := by
  induction zs using List.reverseRecOn with
  | nil =>
    refine ⟨(init_spec a idx).1,?_,Nat.le_refl _,by rw [List.length_nil,zero_mul]; rfl,?_⟩
    · change flowVal (0 : Flow) = ((0 : ℕ) : ℤ)
      simp [flowVal,divAt]
    · simpa only [List.length_nil, zero_mul, mul_zero, zero_add, run_nil,
        show (initState a idx).totalAugs = 0 from rfl] using (init_spec a idx).2
  | append_singleton zs z ih =>
    obtain ⟨hs,eq,le,oh,bound⟩ := ih
    rw [run_snoc,List.length_append,List.length_singleton,add_mul,one_mul]
    by_cases h : Trigger (runStream a idx zs) z
    · obtain ⟨ok,inc,pos,tr,au,work⟩ := step_triggered a idx hs h
      refine ⟨ok,?_,?_,?_,?_⟩
      · rw [inc,eq,au,Nat.cast_add]
      · rw [tr,au]; omega
      · rw [stepState,ite_eq_left h]
        change (runStream a idx zs).roundOverhead + 1 + m = _
        omega
      · rw [au]
        apply work.trans
        have mul (i j : ℕ) (hj : 1 ≤ j) :
            (10*i+4)*G a idx + (3*j+7)*G a idx ≤ (10*(i+j)+4)*G a idx := by
          rw [← add_mul]
          exact Nat.mul_le_mul_right _ (by omega)
        have := mul (runStream a idx zs).totalAugs _ pos
        omega
    · obtain ⟨same,ok⟩ := step_covered a idx hs h
      refine ⟨ok,?_⟩
      rw [same]
      refine ⟨eq,le,?_,?_⟩
      · simp only [advance]; omega
      · simp only [advance,State.work] at *
        omega

theorem cumulative_demand (zs : List (Fin m → ℕ)) : (runStream a idx zs).D = zs.sum := by
  induction zs using List.reverseRecOn with
  | nil => rfl
  | append_singleton zs z ih => simp [step_demand,ih]

theorem r7_triggers_and_augs_le_qP (zs : List (Fin m → ℕ)) :
    let s := runStream a idx zs
    s.triggers ≤ s.totalAugs ∧ s.totalAugs ≤ a.q * P a := by
  obtain ⟨hs,eq,le,_⟩ := run_invariants a idx zs
  have := flow_bound a hs.valid
  exact ⟨le,by omega⟩

theorem r7_monotone_and_exact_maximal (zs : List (Fin m → ℕ)) (z : Demand) :
    let s := runStream a idx zs
    let t := runStream a idx (zs ++ [z])
    s.S_cur ⊆ t.S_cur ∧ GreatestIdeal a s.D s.S_cur ∧ GreatestIdeal a t.D t.S_cur := by
  have h := (run_invariants a idx zs).1.ideal a
  have k := (run_invariants a idx (zs ++ [z])).1.ideal a
  refine ⟨?_,h,k⟩
  rw [run_snoc,step_demand] at k
  rw [run_snoc]
  exact monotone_ideal a h k

def inputWork (m T : ℕ) := T * m

theorem graph_work_bound (zs : List (Fin m → ℕ)) :
    let s := runStream a idx zs
    s.graphWork + s.missingUpdateWork ≤ 10 * ((a.q * P a + 1) * G a idx) := by
  obtain ⟨_,_,_,oh,w⟩ := run_invariants a idx zs
  have h := (r7_triggers_and_augs_le_qP a idx zs).2
  have mul := Nat.mul_le_mul_right (G a idx)
    (show 10 * (runStream a idx zs).totalAugs + 4 ≤ 10 * (a.q * P a + 1) by omega)
  unfold State.work at w
  rw [← mul_assoc]
  omega

theorem r7_metered_work_bound (zs : List (Fin m → ℕ)) :
    let s := runStream a idx zs
    s.graphWork + s.missingUpdateWork + s.roundOverhead ≤
      10 * (zs.length + (a.q * P a + 1) * G a idx + inputWork m zs.length + supportSize a) := by
  have oh := (run_invariants a idx zs).2.2.2.1
  have graph := graph_work_bound a idx zs
  rw [mul_add,mul_one] at oh
  unfold inputWork
  omega

/-! ### Paused certificates (R5) and exact restoration of the saturation tail -/

/-- Time indices start at zero. The certificate works for any feasible rational
lower bounds, including base fee plus a feasible flow divided by its grid. -/
theorem r5_paused_primal_dual_gap (T : ℕ) (S : ℕ → Units)
    (b : Units → ℚ) (f F : ℕ → Units → ℚ) (L : ℕ → ℚ)
    (R : Units) (hR : IsIdeal a R)
    (valid : ∀ t, IsIdeal a (S t))
    (initial : ∀ U, F 0 U = b U)
    (recurrence : ∀ t U, F (t+1) U = F t U + f (t+1) U)
    (nonneg : ∀ t U, IsIdeal a U → 0 ≤ f (t+1) U)
    (start : 0 ≤ L 0)
    (dual : ∀ t U, IsIdeal a U → L t ≤ F t U) :
    let gap := fun t => F t (S t) - L t
    (∀ t, 0 ≤ gap t) ∧
    b (S T) + ∑ t ∈ range T, f (t+1) (S (t+1)) ≤
      2 * F T R + gap T + ∑ t ∈ range T, gap (t+1) := by
  let gap := fun t => F t (S t) - L t
  refine ⟨fun t => sub_nonneg.mpr (dual t _ (valid t)),?_⟩
  have pay (k : ℕ) : (∑ t ∈ range k, f (t+1) (S (t+1))) ≤
      L k + ∑ t ∈ range k, gap (t+1) := by
    induction k with
    | zero => simpa using start
    | succ k ih =>
      rw [sum_range_succ,sum_range_succ]
      have h : f (k+1) (S (k+1)) ≤ L (k+1) - L k + gap (k+1) := by
        unfold gap
        rw [recurrence]
        linarith [dual k _ (valid (k+1))]
      linarith
  have endpoint (k : ℕ) : b (S T) ≤ F k (S T) := by
    induction k with
    | zero => rw [initial]
    | succ k ih =>
      rw [recurrence]
      exact ih.trans (le_add_of_nonneg_right (nonneg _ _ (valid T)))
  change _ ≤ 2 * F T R + gap T + ∑ t ∈ range T, gap (t+1)
  have endgap : F T (S T) = L T + gap T := by unfold gap; ring
  linarith [dual T R hR, pay T, endpoint T]


def clipped (D : Demand) : Demand := fun e => min (D e) (H a)

theorem small_cut_unchanged (D : Demand) {X : Finset V} (hx : IsSZCut X)
    (small : cutCap (cap a (clipped a D)) X ≤ a.q * P a) :
    cutCap (cap a (clipped a D)) X = cutCap (cap a D) X := by
  have h : cutCap (cap a (clipped a D)) X < H a := Nat.lt_succ_of_le small
  obtain ⟨safe,closed⟩ := r2_no_forced_arc a h
  rw [cut_closed_eq a _ hx closed, cut_closed_eq a D hx closed]
  congr 1
  apply sum_congr rfl
  intro e _
  split
  · rfl
  next he =>
    have h' : min (D e) (H a) < H a := safe src hx.1 (dem e) he
    unfold clipped
    omega

theorem clipped_min_iff (D : Demand) (X : Finset V) :
    MinCut (cap a (clipped a D)) X ↔ MinCut (cap a D) X := by
  have mono := cut_mono a (D := clipped a D) (E := D) (fun e => min_le_left _ _)
  constructor
  · intro h
    have small := h.2 _ (canonical_sz a univ)
    rw [(r2_full_cut a _).1] at small
    refine ⟨h.1, fun Y hy => ?_⟩
    rw [← small_cut_unchanged a D h.1 small]
    exact (h.2 Y hy).trans (mono Y)
  · intro h
    refine ⟨h.1, fun Y hy => (mono X).trans ?_⟩
    by_cases small : cutCap (cap a (clipped a D)) Y ≤ a.q * P a
    · rw [small_cut_unchanged a D hy small]
      exact h.2 Y hy
    · have le := h.2 _ (canonical_sz a univ)
      rw [(r2_full_cut a D).1] at le
      omega

def excess (D : Demand) (S : Units) :=
  ∑ e, if a.C e ⊆ S then 0 else D e - H a

def pausedGap (D : Demand) (S : Units) (f : Flow) (A : ℚ) :=
  (A + (cost a D S : ℚ) / a.q) - (A + (flowVal f : ℚ) / a.q)

theorem paused_flow_lower_bound {D : Demand} {f : Flow} (hf : IsValidFlow (cap a D) f)
    {S : Units} (hs : IsIdeal a S) (A : ℚ) :
    A + (flowVal f : ℚ) / a.q ≤ A + (cost a D S : ℚ) / a.q := by
  have weak := weak_duality hf (canonical_sz a S)
  rw [r2_canonical a D hs] at weak
  exact add_le_add_right (div_le_div_of_nonneg_right (by exact_mod_cast weak) (by positivity)) _

theorem r7_saturated_truncation_preserves_mincut_and_restores_paused_gap
    (D : Demand) (S : Units) (f : Flow) (A : ℚ) :
    (∀ X, IsSZCut X →
      (cutCap (cap a D) X ≤ a.q * P a ∨ cutCap (cap a (clipped a D)) X ≤ a.q * P a) →
      cutCap (cap a (clipped a D)) X = cutCap (cap a D) X) ∧
    (∀ X, GreatestCut (cap a (clipped a D)) X ↔ GreatestCut (cap a D) X) ∧
    pausedGap a (clipped a D) S f A + (excess a D S : ℚ) / a.q = pausedGap a D S f A := by
  refine ⟨fun X hx h => small_cut_unchanged a D hx ?_, ?_, ?_⟩
  · exact h.elim (fun le => (cut_mono a (D := clipped a D) (E := D)
      (fun e => min_le_left _ _) X).trans le) id
  · simp only [GreatestCut,clipped_min_iff,iff_self,implies_true]
  · have hc : cost a D S = cost a (clipped a D) S + excess a D S := by
      unfold cost rent excess
      rw [add_assoc, ← sum_add_distrib]
      congr 1
      apply sum_congr rfl
      intro e _
      unfold clipped
      split <;> omega
    unfold pausedGap
    rw [hc,Nat.cast_add,add_div]
    ring


/-! ### Ceiling grid and priced ledger

The comparator may be any fixed feasible ideal, in particular the optimal
offline union in R4. Every estimate is indexed by its arrival time.
-/

structure Round (m n : ℕ) where
  fee : ℝ
  d : Fin m → ℝ
  truth : Finset (Fin n) → ℝ
  error : ℝ
  nonneg : ∀ e, 0 ≤ d e

noncomputable section

def quantize (r : Round m n) : Demand := fun e => ⌈(a.q : ℝ) * r.d e⌉₊

def proxy (r : Round m n) (S : Units) : ℝ :=
  r.fee + ∑ e, if a.C e ⊆ S then 0 else r.d e

def billed (r : Round m n) (S : Units) : ℝ :=
  r.fee + (rent a (quantize a r) S : ℝ) / a.q

def Upper (r : Round m n) := ∀ S, IsIdeal a S →
  r.truth S ≤ proxy a r S ∧ proxy a r S ≤ r.truth S + r.error

theorem rounding (r : Round m n) (S : Units) :
    proxy a r S ≤ billed a r S ∧ billed a r S ≤ proxy a r S + (m : ℝ) / a.q := by
  have qpos : (0 : ℝ) < a.q := by exact_mod_cast a.positive
  have line (e : Fin m) :
      let lo := if a.C e ⊆ S then 0 else r.d e
      let hi := ((if a.C e ⊆ S then 0 else quantize a r e : ℕ) : ℝ) / a.q
      lo ≤ hi ∧ hi ≤ lo + 1 / a.q := by
    by_cases h : a.C e ⊆ S
    · simp [h]
    simp only [h,ite_false,quantize]
    constructor
    · rw [le_div_iff₀ qpos,mul_comm]
      exact Nat.le_ceil _
    · rw [div_le_iff₀ qpos,add_mul,div_mul_cancel₀ _ qpos.ne',mul_comm (r.d e)]
      exact (Nat.ceil_lt_add_one (mul_nonneg qpos.le (r.nonneg e))).le
  unfold proxy billed rent
  rw [Nat.cast_sum,Finset.sum_div]
  constructor
  · exact add_le_add_right (sum_le_sum fun e _ => (line e).1) _
  · rw [add_assoc]
    apply add_le_add_right
    have h := sum_le_sum (s := univ) fun e _ => (line e).2
    rw [sum_add_distrib,sum_const,card_univ,Fintype.card_fin,nsmul_eq_mul,mul_one_div] at h
    exact h

variable (rs : ℕ → Round m n)

def history : ℕ → List (Fin m → ℕ)
  | 0 => []
  | t+1 => history t ++ [quantize a (rs t)]

@[simp] theorem history_length (T : ℕ) : (history a rs T).length = T := by
  induction T with
  | zero => rfl
  | succ t ih => simp [history,ih]

def deployed (t : ℕ) := (runStream a idx (history a rs t)).S_cur
def installedPrice (S : Units) : ℝ := (price a S : ℝ) / a.q

theorem prefix_bill (t : ℕ) (S : Units) :
    installedPrice a S + ∑ i ∈ range t, billed a (rs i) S =
      (cost a (runStream a idx (history a rs t)).D S : ℝ) / a.q +
        ∑ i ∈ range t, (rs i).fee := by
  induction t with
  | zero =>
    change _ = (cost a 0 S : ℝ) / a.q + _
    simp [installedPrice, cost,rent]
  | succ t ih =>
    rw [sum_range_succ,sum_range_succ,← add_assoc,ih,history,run_snoc,step_demand,
      cost_add,Nat.cast_add,add_div,billed]
    ring

def envelope (t : ℕ) (S : Units) :=
  installedPrice a S + ∑ i ∈ range t, billed a (rs i) S

theorem prefix_optimal (t : ℕ) :
    IsIdeal a (deployed a idx rs t) ∧
    ∀ R, IsIdeal a R → envelope a rs t (deployed a idx rs t) ≤ envelope a rs t R := by
  have h := (run_invariants a idx (history a rs t)).1.ideal a
  refine ⟨h.1,fun R hr => ?_⟩
  unfold envelope
  rw [prefix_bill a idx,prefix_bill a idx]
  exact add_le_add_left (div_le_div_of_nonneg_right
    (by exact_mod_cast (h.2 R hr).1) (by positivity)) _

theorem summed_bills (T : ℕ) :
    (∑ i ∈ range T, billed a (rs i) (deployed a idx rs (i+1))) ≤
      envelope a rs T (deployed a idx rs T) := by
  induction T with
  | zero => simp [envelope,installedPrice]; positivity
  | succ t ih =>
    rw [sum_range_succ]
    have h := (prefix_optimal a idx rs t).2 _ (prefix_optimal a idx rs (t+1)).1
    unfold envelope at *
    rw [sum_range_succ,← add_assoc]
    exact add_le_add_left (ih.trans h) _


def actualCost (T : ℕ) :=
  installedPrice a (deployed a idx rs T) +
    ∑ i ∈ range T, (rs i).truth (deployed a idx rs (i+1))

def comparator (T : ℕ) (R : Units) :=
  installedPrice a R + ∑ i ∈ range T, (rs i).truth R

theorem surrogate_bound (T : ℕ) (R : Units) (hr : IsIdeal a R)
    (cert : ∀ i < T, Upper a (rs i)) (base : ∀ i < T, 0 ≤ (rs i).fee) :
    actualCost a idx rs T ≤ 2 * comparator a rs T R +
      2 * (∑ i ∈ range T, (rs i).error) + 2 * T * m / (a.q : ℝ) := by
  let S := deployed a idx rs
  have pay : (∑ i ∈ range T, (rs i).truth (S (i+1))) ≤ envelope a rs T (S T) := by
    apply le_trans _ (summed_bills a idx rs T)
    exact sum_le_sum fun i hi => (cert i (mem_range.mp hi) _ (prefix_optimal a idx rs _).1).1.trans
      (rounding a _ _).1
  have installed : installedPrice a (S T) ≤ envelope a rs T (S T) := by
    apply le_add_of_nonneg_right
    apply sum_nonneg
    intro i hi
    unfold billed
    exact add_nonneg (base i (mem_range.mp hi)) (by positivity)
  have compare := (prefix_optimal a idx rs T).2 R hr
  have inflation : (∑ i ∈ range T, billed a (rs i) R) ≤
      ∑ i ∈ range T, ((rs i).truth R + (rs i).error + (m : ℝ) / a.q) :=
    sum_le_sum fun i hi => (rounding a _ _).2.trans (add_le_add_left
      (cert i (mem_range.mp hi) R hr).2 _)
  rw [sum_add_distrib,sum_add_distrib,sum_const,card_range,nsmul_eq_mul] at inflation
  unfold actualCost comparator
  change envelope a rs T (S T) ≤ installedPrice a R + ∑ i ∈ range T, billed a (rs i) R at compare
  dsimp only [S] at *
  rw [show 2 * (T : ℝ) * m / a.q = 2 * (T * ((m : ℝ) / a.q)) by ring]
  linarith

/-- β prices one inspected slot. α prices up to ten slots, absorbing the
explicit constant in the graph bound. Dense input overhead is priced separately. -/
def allCost (T : ℕ) (β preparation probe other : ℝ) :=
  actualCost a idx rs T + β * (runStream a idx (history a rs T)).work +
    preparation + probe + other

theorem r7_full_resource_ledger (T : ℕ) (R : Units) (hr : IsIdeal a R)
    (cert : ∀ i < T, Upper a (rs i)) (base : ∀ i < T, 0 ≤ (rs i).fee)
    (β α preparation probe other : ℝ) (nonneg : 0 ≤ β) (pricing : 10 * β ≤ α) :
    let C_input := preparation + β * (T * (1 + (m : ℝ)))
    allCost a idx rs T β preparation probe other ≤
      2 * comparator a rs T R + 2 * (∑ i ∈ range T, (rs i).error) +
      2 * T * m / (a.q : ℝ) + α * (a.q * (P a : ℝ) + 1) * G a idx +
      C_input + probe + other := by
  let s := runStream a idx (history a rs T)
  have hw : s.work ≤ 10 * ((a.q * P a + 1) * G a idx) + T * (1 + m) := by
    have oh := (run_invariants a idx (history a rs T)).2.2.2.1
    rw [history_length] at oh
    exact Nat.add_le_add (graph_work_bound a idx _) oh.le
  have hw' : (s.work : ℝ) ≤ 10 * ((a.q * (P a : ℝ) + 1) * G a idx) + T * (1 + (m : ℝ)) :=
    by exact_mod_cast hw
  have g := mul_le_mul_of_nonneg_right pricing
    (show (0 : ℝ) ≤ (a.q * (P a : ℝ) + 1) * G a idx by positivity)
  have costed := mul_le_mul_of_nonneg_left hw' nonneg
  dsimp only [allCost]
  dsimp only [s] at costed
  linarith [surrogate_bound a idx rs T R hr cert base]

def balance (x y : ℝ) : ℕ := max 1 ⌈Real.sqrt (x/y)⌉₊

theorem balance_bound {x y : ℝ} (hx : 0 ≤ x) (hy : 0 < y) :
    x / (balance x y : ℝ) + (balance x y : ℝ) * y ≤ 2 * Real.sqrt (x*y) + y := by
  let w := Real.sqrt (x/y)
  have hw : 0 ≤ w := Real.sqrt_nonneg _
  have pos : (0 : ℝ) < balance x y := by unfold balance; positivity
  have lo : w ≤ (balance x y : ℝ) :=
    (Nat.le_ceil w).trans (by exact_mod_cast (le_max_right (1 : ℕ) ⌈w⌉₊))
  have hi : (balance x y : ℝ) ≤ w + 1 := by
    unfold balance
    rw [Nat.cast_max,Nat.cast_one,max_le_iff]
    exact ⟨by linarith, (Nat.ceil_lt_add_one hw).le⟩
  have sqw : w^2 * y = x := by
    rw [show w^2 = x/y from Real.sq_sqrt (div_nonneg hx hy.le),div_mul_cancel₀ _ hy.ne']
  have root : Real.sqrt (x*y) = w*y := by
    rw [show x*y = (w*y)^2 by rw [mul_pow, sq y, ← mul_assoc, sqw],
      Real.sqrt_sq (mul_nonneg hw hy.le)]
  have left : x / (balance x y : ℝ) ≤ w*y := by
    rw [div_le_iff₀ pos]
    calc
      x = w*y*w := by linarith
      _ ≤ _ := mul_le_mul_of_nonneg_left lo (mul_nonneg hw hy.le)
  rw [root]
  linarith [mul_le_mul_of_nonneg_right hi hy.le]

theorem r7_balancing_choice (T : ℕ) (α : ℝ) (hy : 0 < α * P a * G a idx) :
    let q := balance (2 * T * m) (α * P a * G a idx)
    2 * T * m / (q : ℝ) + α * q * P a * G a idx ≤
      2 * Real.sqrt (2 * T * m * (α * P a * G a idx)) + α * P a * G a idx := by
  dsimp only
  linarith [balance_bound (show (0 : ℝ) ≤ 2 * T * m by positivity) hy]

end


/-! ### Finite executable witnesses

The tiny fixtures supply complete incidence lists. The main theorems accept
arbitrary sparse indexed lists and count each entry, including duplicates.
-/

def completeIndex : Index a where
  adj := fun _ => src :: snk :: ((List.finRange m).map dem ++ (List.finRange n).map unit)
  covers := by
    intro x _ _
    cases x <;> simp

def singletonNet (b : ℕ) : Network 1 1 :=
  ⟨fun _ => b, fun _ => ∅, fun _ => {0}, 1, by decide⟩

def tiedFlow : Node 1 1 → Node 1 1 → ℤ :=
  augmentAlongPath 0 src [dem 0,unit 0,snk]

def forwardSourceReachable (D : Demand) (f : Flow) :=
  (search idx.adj (fun x y => positive (cap a D) f y x) src).seen

theorem forward_iff {D : Demand} {f : Flow} (hf : IsValidFlow (cap a D) f) (x : V) :
    x ∈ forwardSourceReachable a idx D f ↔
      Reaches (fun u v => positive (cap a D) f v u) src x := by
  have cover (u v) (h : positive (cap a D) f v u) : u ∈ idx.adj v := by
    have pos (i j) (hp : 0 < cap a D i j) : 0 < cap a (fun _ => 1) i j := by
      cases i <;> cases j <;> first | exact hp | exact Nat.zero_lt_one
    apply idx.covers
    unfold positive resCap at h
    have := hf.le u v
    have := hf.skew v u
    rcases show 0 < cap a D u v ∨ 0 < cap a D v u by omega with h' | h'
    · exact .inl (pos _ _ h')
    · exact .inr (pos _ _ h')
  exact (search_spec idx.adj (fun u v => positive (cap a D) f v u) src cover).1 x

set_option maxRecDepth 8192 in
set_option maxHeartbeats 1600000 in
theorem r3_forward_source_reach_vs_reverse_sink_complement :
    let b := singletonNet 1
    let i := completeIndex b
    let c := cap b 1
    let fromSource := forwardSourceReachable b i 1 tiedFlow
    let maximal := (computeSinkReachable b i 1 tiedFlow)ᶜ
    IsValidFlow c tiedFlow ∧ flowVal tiedFlow = 1 ∧ MinCut c fromSource ∧
      GreatestCut c maximal ∧ units fromSource = ∅ ∧ units maximal = {0} ∧
      units fromSource ≠ units maximal := by
  let b := singletonNet 1
  let i := completeIndex b
  let c := cap b 1
  have path : Path (positive c 0) snk src [dem 0,unit 0,snk] :=
    .step (by decide +kernel) (.step (by decide +kernel) (.step (by decide +kernel) .done))
  have hf : IsValidFlow c tiedFlow :=
    (augment_valid (zero_flow c) path (by decide +kernel)).1
  have hn : ¬ CanReachSnk c tiedFlow src := by
    rw [← computeSinkReachable_iff b i hf]
    decide +kernel
  have dual := r3_residual_sink_complement_maximal_mincut hf hn
    (X := (computeSinkReachable b i 1 tiedFlow)ᶜ)
    (fun x => mem_compl.trans (not_congr (computeSinkReachable_iff b i hf x)))
  have val : flowVal tiedFlow = 1 := by decide +kernel
  refine ⟨hf,val,⟨?_,?_⟩,dual.2.1,?_⟩
  · unfold IsSZCut
    decide +kernel
  · intro Y hy
    have h := weak_duality hf hy
    have e : cutCap c (forwardSourceReachable b i 1 tiedFlow) = 1 := by decide +kernel
    rw [val] at h
    have one : 1 ≤ cutCap c Y := by exact_mod_cast h
    exact e.le.trans one
  · decide +kernel

set_option maxRecDepth 8192 in
theorem c98a_truncated_capacity_hides_paused_gap :
    let b := singletonNet 1
    let D := (fun _ : Fin 1 => 100)
    let trueGap := pausedGap b D ∅ 0 0
    let shortGap := pausedGap b (clipped b D) ∅ 0 0
    H b = 2 ∧ shortGap = 2 ∧ trueGap = 100 ∧ excess b D ∅ = 98 ∧
      shortGap + 98 = trueGap := by
  decide +kernel

def badStart : State 1 1 := ⟨0,0,∅,∅,missing (singletonNet 0) ∅,0,0,0,0,0⟩

set_option maxRecDepth 8192 in
set_option maxHeartbeats 1600000 in
theorem c98b_uninitialized_free_unit_breaks_trigger_bound :
    let b := singletonNet 0
    let i := completeIndex b
    let t := stepState b i badStart 1
    (initState b i).S_cur = {0} ∧ (runStream b i [1]).triggers = 0 ∧
      badStart.missing 0 = 1 ∧ flowVal badStart.flow = 0 ∧ flowVal t.flow = 0 ∧
      t.totalAugs = 0 ∧ t.triggers = 1 ∧ b.q * P b = 0 ∧ b.q * P b < t.triggers := by
  decide +kernel

def freeAndPaid : Network 2 2 :=
  ⟨fun u => u.val, fun u => if u = 0 then ∅ else {0},
    fun e => if e = 0 then {0} else {0,1}, 2, by decide⟩

def coveredRound (e : Fin 2) := if e = 0 then 1 else 0
def paidRound (e : Fin 2) := if e = 1 then 3 else 0

set_option maxRecDepth 16384 in
set_option maxHeartbeats 3200000 in
theorem r7_executable_witness :
    let b := freeAndPaid
    let i := completeIndex b
    let s := initState b i
    let t := runStream b i [coveredRound]
    let u := runStream b i [coveredRound,paidRound]
    let v := runStream b i [coveredRound,paidRound,paidRound]
    s.S_cur = {0} ∧ t.triggers = 0 ∧ t.graphWork = s.graphWork ∧
    u.S_cur = {0,1} ∧ u.triggers = 1 ∧ u.totalAugs = 2 ∧ v.graphWork = u.graphWork ∧
    1 ≤ v.triggers ∧ v.triggers ≤ v.totalAugs ∧ v.totalAugs ≤ b.q * P b ∧
    GreatestIdeal b v.D v.S_cur := by
  refine ⟨?_,?_,?_,?_,?_,?_,?_,?_,?_,?_,
    (run_invariants freeAndPaid (completeIndex freeAndPaid)
      [coveredRound,paidRound,paidRound]).1.ideal freeAndPaid⟩ <;> decide +kernel

end AlayaFormal.Stage4Reconstruction.MeteredIncrementalClosureFlow

