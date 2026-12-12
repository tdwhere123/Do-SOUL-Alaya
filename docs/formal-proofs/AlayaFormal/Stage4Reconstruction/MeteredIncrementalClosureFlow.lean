module

public import Mathlib

@[expose] public section

namespace AlayaFormal.Stage4Reconstruction.MeteredIncrementalClosureFlow

/-!
Volume III §8.4. The cut, residual search, flow update, stream fold and ledger below
share the same executable capacities. Work is counted in graph primitives (indexed
lookups, incidence inspections and vertex updates), not Lean evaluation steps.
FIFO searches share predecessor tails. Online integer augmentations have a unit
supply limit, so their count equals the increase in value. The separate static
solver sends the bottleneck and charges progress to directed residual edges.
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


/-! ### FIFO search specification. Each vertex expands its incoming list at most once. -/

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
    ⟨insert x s.seen, Function.update s.route x p, rest ++ next,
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
      rw [or_comm] at h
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
        refine ⟨x :: p, List.mem_append_right _ (List.mem_map.mpr ⟨u, ?_, rfl⟩)⟩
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
      · exact .inr ⟨q,List.mem_append_left _ hq⟩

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

/-! The FIFO invariant fixes the discovery distance. The abstract list order is
refined below by two stacks, with one reversal per batch of enqueued jobs. -/

def QueuedWithin (s : Search α) (u : α) (d : ℕ) :=
  (u ∈ s.seen ∧ (s.route u).length ≤ d) ∨ ∃ q, (u,q) ∈ s.todo ∧ q.length ≤ d

structure Layers (s : Search α) : Prop where
  ordered : s.todo.Pairwise (fun i j => i.2.length ≤ j.2.length)
  span : ∀ i ∈ s.todo, ∀ j ∈ s.todo, i.2.length ≤ j.2.length + 1
  earlier : ∀ u ∈ s.seen, ∀ j ∈ s.todo, (s.route u).length ≤ j.2.length
  source : QueuedWithin s z 0
  links : ∀ u ∈ s.seen, ∀ v, r v u → QueuedWithin s v ((s.route u).length+1)

omit [Fintype α] in
theorem expand_layers (covers : ∀ u v, r u v → u ∈ adj v)
    {s : Search α} (hs : Layers r z s) {x p rest} (ht : s.todo = (x,p) :: rest) :
    Layers r z (expand adj r s x p rest) := by
  have first : (x,p) ∈ s.todo := by rw [ht]; simp
  have old (j) (h : j ∈ rest) : j ∈ s.todo := ht ▸ List.mem_cons_of_mem _ h
  have ord := hs.ordered
  rw [ht,List.pairwise_cons] at ord
  have lo (j) (h : j ∈ rest) : p.length ≤ j.2.length := ord.1 j h
  have hi (j) (h : j ∈ rest) : j.2.length ≤ p.length + 1 :=
    hs.span j (old j h) _ first
  unfold expand
  split
  next hx =>
    have carry (v d) (h : QueuedWithin s v d) :
        QueuedWithin {s with todo := rest,work := s.work+1} v d := by
      rcases h with h | ⟨q,hq,le⟩
      · exact .inl h
      rw [ht,List.mem_cons] at hq
      rcases hq with e | hq
      · cases e
        exact .inl ⟨hx,(hs.earlier _ hx _ first).trans le⟩
      · exact .inr ⟨q,hq,le⟩
    exact ⟨ord.2,fun i hi' j hj => hs.span i (old _ hi') j (old _ hj),
      fun u hu j hj => hs.earlier u hu j (old _ hj),carry _ _ hs.source,
      fun u hu v hv => carry _ _ (hs.links u hu v hv)⟩
  next hx =>
    let next := ((adj x).filter fun u => decide (r u x)).map fun u => (u,x :: p)
    let t : Search α := ⟨insert x s.seen,Function.update s.route x p,rest ++ next,
      s.work + 1 + (adj x).length⟩
    have depth (j) (hj : j ∈ next) : j.2.length = p.length+1 := by
      obtain ⟨u,_,rfl⟩ := List.mem_map.mp hj
      rfl
    have band (j) (hj : j ∈ t.todo) : p.length ≤ j.2.length ∧ j.2.length ≤ p.length+1 := by
      rcases List.mem_append.mp hj with h | h
      · exact ⟨lo j h,hi j h⟩
      · rw [depth j h]; omega
    have fixed (u) (hu : u ∈ s.seen) : t.route u = s.route u :=
      Function.update_of_ne (show u ≠ x by rintro rfl; contradiction) _ _
    have assigned : t.route x = p := Function.update_self ..
    have carry (v d) (h : QueuedWithin s v d) : QueuedWithin t v d := by
      rcases h with ⟨hv,le⟩ | ⟨q,hq,le⟩
      · exact .inl ⟨mem_insert_of_mem hv,by rwa [fixed v hv]⟩
      rw [ht,List.mem_cons] at hq
      rcases hq with e | hq
      · cases e
        exact .inl ⟨mem_insert_self _ _,by rwa [assigned]⟩
      · exact .inr ⟨q,List.mem_append_left _ hq,le⟩
    change Layers r z t
    refine ⟨?_,?_,?_,carry _ _ hs.source,?_⟩
    · apply List.pairwise_append.mpr
      refine ⟨ord.2,?_,fun i h j hj => (hi i h).trans_eq (depth j hj).symm⟩
      unfold next
      rw [List.pairwise_map]
      exact List.pairwise_of_forall fun _ _ => le_rfl
    · intro i h j hj
      exact (band i h).2.trans (Nat.add_le_add_right (band j hj).1 _)
    · intro u hu j hj
      apply le_trans _ (band j hj).1
      rcases mem_insert.mp hu with rfl | h
      · rw [assigned]
      · rw [fixed u h]; exact hs.earlier _ h _ first
    · intro u hu v hv
      rcases mem_insert.mp hu with rfl | h
      · rw [assigned]
        right
        exact ⟨u :: p,List.mem_append_right _ (List.mem_map.mpr
          ⟨v,by simp [covers _ _ hv,hv],rfl⟩),le_rfl⟩
      · rw [fixed u h]; exact carry _ _ (hs.links _ h _ hv)

omit [Fintype α] in
theorem dfs_layers (covers : ∀ u v, r u v → u ∈ adj v)
    {s : Search α} (hs : Layers r z s) (k : ℕ) : Layers r z (dfs adj r k s) := by
  induction k generalizing s with
  | zero => exact hs
  | succ k ih =>
    rw [dfs]
    cases ht : s.todo with
    | nil => exact hs
    | cons j rest => exact ih (expand_layers adj r z covers hs ht)

theorem search_layers (covers : ∀ u v, r u v → u ∈ adj v) :
    let s := search adj r z
    (s.route z).length = 0 ∧
    (∀ u ∈ s.seen, ∀ v, r v u → (s.route v).length ≤ (s.route u).length+1) ∧
    s.seen.card ≤ s.work := by
  let start : Search α := ⟨∅, fun _ => [], [(z, [])], 0⟩
  have hs : Sound r z start := by
    constructor
    · simp [start]
    · intro x p h
      simp [start] at h
      obtain ⟨rfl,rfl⟩ := h
      exact ⟨.done, by simp⟩
    · simp [start]
  have hl : Layers r z start := by constructor <;> simp [start,QueuedWithin]
  have finished := (dfs_spec adj r z covers hs
    (show mass adj start ≤ 1 + 2 * edges adj by simp [mass,start,edges])).2.1
  have layers : Layers r z (search adj r z) := dfs_layers adj r z covers hl _
  have seen {v d} (h : QueuedWithin (search adj r z) v d) :
      ((search adj r z).route v).length ≤ d := by
    rcases h with h | ⟨q,hq,_⟩
    · exact h.2
    · change (search adj r z).todo = [] at finished
      simp [finished] at hq
  refine ⟨Nat.eq_zero_of_le_zero (seen layers.source),
    fun u hu v hv => seen (layers.links u hu v hv),?_⟩
  suffices ∀ (k : ℕ) (s : Search α), s.seen.card ≤ s.work →
      (dfs adj r k s).seen.card ≤ (dfs adj r k s).work from this _ start (by simp [start])
  intro k s h
  induction k generalizing s with
  | zero => exact h
  | succ k ih =>
    rw [dfs]
    cases ht : s.todo with
    | nil => exact h
    | cons j rest =>
      apply ih
      unfold expand
      split
      · exact h.trans (Nat.le_succ _)
      next hx => simp only [card_insert_of_notMem hx]; omega

end DFS


def N (m n : ℕ) := m + n + 2
def Node.toFin : V → Fin (N m n)
  | src => ⟨m+n, by unfold N; omega⟩
  | snk => ⟨m+n+1, by unfold N; omega⟩
  | dem e => ⟨e.val, by unfold N; omega⟩
  | unit u => ⟨m+u.val, by unfold N; omega⟩

theorem Node.toFin_injective : Function.Injective (Node.toFin (m := m) (n := n)) := by
  intro x y h
  have hv := congrArg Fin.val h
  cases x <;> cases y <;> simp [Node.toFin] at hv ⊢ <;> omega

def Node.ofFin (i : Fin (N m n)) : V :=
  if h : i.val < m then dem ⟨_,h⟩
  else if k : i.val < m + n then unit ⟨i.val-m,by omega⟩
  else if i.val = m+n then src else snk

@[simp] theorem Node.ofFin_toFin (x : V) : Node.ofFin x.toFin = x := by
  cases x <;> simp [Node.toFin,Node.ofFin]
  omega

/-- One-time input preparation. The table stores fixed arc capacities, including
the prerequisite and support tests. The source row comes from cumulative demand. -/
def fixedCap : Vector (Vector ℕ (N m n)) (N m n) :=
  Vector.ofFn fun i => Vector.ofFn fun j => cap a 0 (Node.ofFin i) (Node.ofFin j)

/-- An indexed graph includes both orientations, even for dormant source arcs.
The index is fixed for the whole stream. Its construction belongs to input work. -/
structure Index where
  incDemands : Vector (List (Fin m)) n
  inc_exact : ∀ u e, e ∈ incDemands.get u ↔ u ∈ a.C e
  inc_once : ∀ u, (incDemands.get u).Nodup
  rows : Vector (List V) (N m n)
  covers : ∀ x y, 0 < cap a (fun _ => 1) x y ∨ 0 < cap a (fun _ => 1) y x →
    x ∈ rows.get y.toFin
  capacities : Vector (Vector ℕ (N m n)) (N m n) := fixedCap a
  correct : capacities = fixedCap a := by rfl
  supplyBound : ℕ := a.q * P a
  supply_eq : supplyBound = a.q * P a := by rfl
  arcCount : ℕ := edges (fun v : V => rows.get v.toFin)
  size_eq : arcCount = edges (fun v : V => rows.get v.toFin) := by rfl
  blank : Vector (Option (List V)) (N m n) := Vector.replicate _ none
  empty_eq : blank = Vector.replicate _ none := by rfl

def Index.adj {a : Network m n} (idx : Index a) (x : V) := idx.rows.get x.toFin

variable (idx : Index a)
def G := N m n + edges idx.adj

def indexedCap (D : Demand) (x y : V) : ℕ :=
  match x,y with
  | src,dem e => D e
  | _,_ => (idx.capacities.get x.toFin).get y.toFin

theorem indexedCap_eq (D : Demand) : indexedCap a idx D = cap a D := by
  funext x y
  cases x <;> cases y <;> simp only [indexedCap,idx.correct,fixedCap,Vector.get_ofFn,
    Node.ofFin_toFin] <;> rfl

def put {α : Type} {k : ℕ} (v : Vector α k) (i : Fin k) (x : α) : Vector α k :=
  v.set i.val x i.isLt

@[simp] theorem get_put {α : Type} {k : ℕ} (v : Vector α k) (i j : Fin k) (x : α) :
    (put v i x).get j = if j = i then x else v.get j := by
  change (v.set i.val x i.isLt)[j.val] = if j = i then x else v[j.val]
  simp [Vector.getElem_set, Fin.ext_iff, eq_comm]

abbrev FlowTable (m n : ℕ) := Vector (Vector ℤ (N m n)) (N m n)
local notation "Tab" => FlowTable m n

def emptyTable : Tab := Vector.replicate _ (Vector.replicate _ 0)
def readFlow (w : Tab) : Flow := fun x y => (w.get x.toFin).get y.toFin

@[simp] theorem read_empty : readFlow (emptyTable : Tab) = 0 := by
  funext x y
  simp [readFlow,emptyTable]

/-! Concrete BFS. The empty array is shared by all searches. Unvisited cells
contain no path. A stored path is a shared tail in predecessor order. -/

structure QueueState (m n : ℕ) where
  visited : Vector (Option (List (Node m n))) (N m n)
  front : List (Node m n × List (Node m n))
  back : List (Node m n × List (Node m n))
  work : ℕ

local notation "Qs" => QueueState m n
def QueueState.view (s : Qs) : Search V :=
  ⟨univ.filter (fun x => (s.visited.get x.toFin).isSome),
    fun x => (s.visited.get x.toFin).getD [],s.front ++ s.back.reverse,s.work⟩

section FIFO
variable (adj : Node m n → List (Node m n)) (r : Node m n → Node m n → Prop) [DecidableRel r]

def enqueue (s : Qs) (x : V) (p : List V) : Qs :=
  if (s.visited.get x.toFin).isSome then {s with work := s.work+1}
  else
    let next := ((adj x).filter fun u => decide (r u x)).map fun u => (u,x :: p)
    ⟨put s.visited x.toFin (some p),s.front,next.reverse ++ s.back,
      s.work+1+(adj x).length⟩

theorem enqueue_view (s : Qs) (x : V) (p : List V) :
    (enqueue adj r s x p).view = expand adj r s.view x p s.view.todo := by
  simp only [enqueue,expand,QueueState.view,mem_filter,mem_univ,true_and]
  split
  · rfl
  · simp only [List.reverse_append,List.reverse_reverse,List.append_assoc]
    congr 1
    · ext u
      by_cases hu : u = x
      · subst u; simp
      · simp [Node.toFin_injective.eq_iff,hu]
    · funext u
      by_cases hu : u = x
      · subst u; simp
      · simp [Node.toFin_injective.eq_iff,hu]

def fifo : ℕ → Qs → Qs
  | 0, s => s
  | k+1, s =>
    match s.front with
    | (x,p) :: rest => fifo k (enqueue adj r {s with front := rest} x p)
    | [] => match s.back.reverse with
      | [] => s
      | (x,p) :: rest => fifo k (enqueue adj r {s with front := rest,back := []} x p)

theorem fifo_refines (k : ℕ) (s : Qs) :
    (fifo adj r k s).view = dfs adj r k s.view := by
  induction k generalizing s with
  | zero => rfl
  | succ k ih =>
    rw [fifo,dfs]
    cases hf : s.front with
    | cons j rest =>
      obtain ⟨x,p⟩ := j
      simp only [ih,enqueue_view]
      simp only [QueueState.view,hf,List.cons_append]
      rfl
    | nil =>
      cases hb : s.back.reverse with
      | nil => simp [QueueState.view,hf,hb]
      | cons j rest =>
        obtain ⟨x,p⟩ := j
        simp only [ih,enqueue_view]
        simp only [QueueState.view,hf,hb,List.nil_append,List.reverse_nil,
          List.append_nil]
        rfl

def bfs (z : V) : Qs :=
  fifo adj r (1+2*edges adj) ⟨Vector.replicate _ none,[(z,[])],[],0⟩

theorem bfs_view (z : V) : (bfs adj r z).view = search adj r z := by
  rw [bfs,fifo_refines,search]
  simp [QueueState.view]

end FIFO

def indexedBFS (r : V → V → Prop) [DecidableRel r] (z : V) : Qs :=
  fifo idx.adj r (1+2*idx.arcCount) ⟨idx.blank,[(z,[])],[],0⟩

theorem indexedBFS_view (r : V → V → Prop) [DecidableRel r] (z : V) :
    (indexedBFS a idx r z).view = search idx.adj r z := by
  rw [indexedBFS,idx.size_eq,idx.empty_eq]
  exact bfs_view _ _ _


def addCell (w : Tab) (x y : V) (d : ℤ) : Tab :=
  let row := w.get x.toFin
  put w x.toFin (put row y.toFin (row.get y.toFin + d))

theorem read_addCell (w : Tab) (x y u v : V) (d : ℤ) :
    readFlow (addCell w x y d) u v =
      readFlow w u v + if u = x ∧ v = y then d else 0 := by
  by_cases hu : u = x
  · subst u
    by_cases hv : v = y
    · subst v; simp [addCell,readFlow]
    · simp [addCell,readFlow,hv,Node.toFin_injective.eq_iff]
  · simp [addCell,readFlow,hu,Node.toFin_injective.eq_iff]

def augmentTable (w : Tab) (d : ℤ) : V → List V → Tab
  | _, [] => w
  | x, y :: ys => addCell (addCell (augmentTable w d y ys) x y d) y x (-d)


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

def sinkBFS (D : Demand) (f : Flow) :=
  indexedBFS a idx (positive (indexedCap a idx D) f) snk

def reverseSinkReachable (D : Demand) (f : Flow) := (sinkBFS a idx D f).view

theorem reverse_view (D : Demand) (f : Flow) :
    reverseSinkReachable a idx D f = search idx.adj (positive (cap a D) f) snk := by
  unfold reverseSinkReachable sinkBFS
  rw [indexedBFS_view,indexedCap_eq]

def computeSinkReachable (D : Demand) (f : Flow) :=
  (reverseSinkReachable a idx D f).seen

theorem computeSinkReachable_iff {D : Demand} {f : Flow} (hf : IsValidFlow (cap a D) f)
    (x : V) : x ∈ computeSinkReachable a idx D f ↔ CanReachSnk (cap a D) f x := by
  rw [computeSinkReachable,reverse_view]
  exact (search_spec _ _ snk (covers_residual a idx hf)).1 x

def findAugmentingPath (D : Demand) (f : Flow) : Option (List V) × ℕ :=
  let s := sinkBFS a idx D f
  (s.visited.get (src : V).toFin,s.work)

theorem find_view (D : Demand) (f : Flow) :
    findAugmentingPath a idx D f =
    let s := reverseSinkReachable a idx D f
    (if src ∈ s.seen then some (s.route src) else none,s.work) := by
  simp only [findAugmentingPath,reverseSinkReachable,QueueState.view,mem_filter,mem_univ,true_and]
  cases (sinkBFS a idx D f).visited.get (src : V).toFin <;> rfl

theorem find_spec {D : Demand} {f : Flow} (hf : IsValidFlow (cap a D) f) :
    let found := findAugmentingPath a idx D f
    found.2 ≤ 2 * G a idx ∧
      match found.1 with
      | none => ¬ CanReachSnk (cap a D) f src
      | some p => Path (positive (cap a D) f) snk src p ∧
          (src :: p).Nodup ∧ p.length ≤ G a idx := by
  obtain ⟨reach,ok,bound⟩ := search_spec _ _ snk (covers_residual a idx hf)
  rw [find_view,reverse_view]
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
  table : FlowTable m n
  augs : ℕ
  work : ℕ

def Solver.flow (t : Solver m n) := readFlow t.table

theorem read_augment_unit (w : Tab) (x : V) (p : List V) :
    readFlow (augmentTable w 1 x p) = augmentAlongPath (readFlow w) x p := by
  induction p generalizing x with
  | nil => rfl
  | cons y ys ih =>
    funext u v
    rw [augmentTable, read_addCell, read_addCell, ih, augmentAlongPath]
    unfold push
    split_ifs <;> omega

def solve (D : Demand) : ℕ → Tab → Solver m n
  | 0, f => ⟨f,0,0⟩
  | k+1, f =>
    let (path,w) := findAugmentingPath a idx D (readFlow f)
    match path with
    | none => ⟨f,0,w⟩
    | some p =>
      let t := solve D k (augmentTable f 1 src p)
      ⟨t.table,t.augs+1,t.work+w+4*p.length⟩

def augmentToMaxFlow (D : Demand) (f : Tab) :=
  solve a idx D (idx.supplyBound - (flowVal (readFlow f)).toNat + 1) f

theorem solve_spec {D : Demand} {k : ℕ} {f : Tab} (hf : IsValidFlow (cap a D) (readFlow f))
    (fuel : (a.q * P a : ℕ) < flowVal (readFlow f) + (k : ℤ)) :
    let t := solve a idx D k f
    IsValidFlow (cap a D) t.flow ∧ ¬ CanReachSnk (cap a D) t.flow src ∧
      flowVal t.flow = flowVal (readFlow f) + t.augs ∧ t.work ≤ (6 * t.augs + 2) * G a idx := by
  induction k generalizing f with
  | zero => have := flow_bound a hf; omega
  | succ k ih =>
    have hs := find_spec a idx hf
    rw [solve]
    cases he : findAugmentingPath a idx D (readFlow f) with
    | mk opt w =>
      rw [he] at hs
      cases opt with
      | none =>
        exact ⟨hf, hs.2, by simp [Solver.flow], by simpa using hs.1⟩
      | some p =>
        obtain ⟨bound,path,nd,len⟩ := hs
        obtain ⟨valid,inc⟩ := augment_valid hf path nd
        rw [← read_augment_unit] at valid inc
        obtain ⟨ok,done,eq,work⟩ := ih valid (by omega)
        refine ⟨ok,done,?_,?_⟩
        · simp only [Solver.flow] at eq ⊢
          omega
        · dsimp only
          rw [show ∀ i : ℕ, 6 * (i+1) + 2 = 6*i + 2 + 6 by intro; omega, add_mul]
          omega

theorem augmentToMaxFlow_spec {D : Demand} {f : Tab} (hf : IsValidFlow (cap a D) (readFlow f))
    (nonneg : 0 ≤ flowVal (readFlow f)) :
    let t := augmentToMaxFlow a idx D f
    IsValidFlow (cap a D) t.flow ∧ ¬ CanReachSnk (cap a D) t.flow src ∧
      flowVal t.flow = flowVal (readFlow f) + t.augs ∧ t.work ≤ (6 * t.augs + 2) * G a idx :=
  solve_spec a idx hf (by rw [idx.supply_eq]; omega)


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


theorem zero_flow (c : Capacity) : IsValidFlow c 0 := by
  constructor <;> simp [divAt]

theorem GreatestIdeal.unique {D : Demand} {R S : Units}
    (hr : GreatestIdeal a D R) (hs : GreatestIdeal a D S) : R = S :=
  Subset.antisymm ((hs.2 R hr.1).2 (hr.2 S hs.1).1) ((hr.2 S hs.1).2 (hs.2 R hr.1).1)

/-! ### Shortest residual paths and capacity-independent augmentation

A path returned by a source BFS is stored backwards. Distance N denotes
unreachability. Distances, critical-edge credits and their sum occur only
in proofs, never as an oracle or a stopping test. -/

section EdmondsKarp
variable (D : Fin m → ℕ)
local notation "c₀" => cap a D

def predArc (c : Capacity) (f : Flow) (v u : V) := positive c f u v
instance (c : Capacity) (f : Flow) : DecidableRel (predArc c f) :=
  fun v u => inferInstanceAs (Decidable (positive c f u v))

theorem covers_forward {f : Flow} (hf : IsValidFlow c₀ f) :
    ∀ v u, predArc c₀ f v u → v ∈ idx.adj u := by
  intro v u h
  have pos (i j) (hp : 0 < cap a D i j) : 0 < cap a (fun _ => 1) i j := by
    cases i <;> cases j <;> first | exact hp | exact Nat.zero_lt_one
  apply idx.covers
  unfold predArc positive resCap at h
  have := hf.le v u
  have := hf.skew u v
  rcases show 0 < c₀ v u ∨ 0 < c₀ u v by omega with h' | h'
  · exact .inl (pos _ _ h')
  · exact .inr (pos _ _ h')

def sourceBFS (f : Flow) := indexedBFS a idx (predArc (indexedCap a idx D) f) src

theorem source_view (f : Flow) :
    (sourceBFS a idx D f).view = search idx.adj (predArc c₀ f) src := by
  rw [sourceBFS,indexedBFS_view,indexedCap_eq]

def predecessorPath (f : Flow) (x : V) := (sourceBFS a idx D f).visited.get x.toFin
def dist_s (f : Flow) (x : V) := ((predecessorPath a idx D f x).map List.length).getD (N m n)

structure Distances (c : Capacity) (f : Flow) (d : V → ℕ) : Prop where
  start : d src = 0
  triangle : ∀ u v, positive c f u v → d v ≤ d u + 1
  bound : ∀ v, d v ≤ N m n
  witness : ∀ v, d v < N m n → ∃ p, Path (predArc c f) src v p ∧ p.length = d v

theorem Distances.lower {c : Capacity} {f : Flow} {d : V → ℕ} (hd : Distances c f d)
    {v : V} {p : List V} (hp : Path (predArc c f) src v p) : d v ≤ p.length := by
  induction hp with
  | done => exact hd.start.le
  | step h _ ih => exact (hd.triangle _ _ h).trans (Nat.succ_le_succ ih)

theorem source_bfs_spec {f : Flow} (hf : IsValidFlow c₀ f) :
    let s := sourceBFS a idx D f
    let d := dist_s a idx D f
    Distances c₀ f d ∧ s.work ≤ 1 + 2 * edges idx.adj ∧
    ∀ v, match predecessorPath a idx D f v with
      | none => ¬ Reaches (predArc c₀ f) src v
      | some p => Path (predArc c₀ f) src v p ∧ (v :: p).Nodup ∧
          d v = p.length ∧ p.length < N m n ∧ p.length < s.work := by
  let s := sourceBFS a idx D f
  let d := dist_s a idx D f
  obtain ⟨reach,paths,budget⟩ := search_spec _ _ src (covers_forward a idx D hf)
  obtain ⟨root,tri,size⟩ := search_layers _ _ src (covers_forward a idx D hf)
  rw [← source_view] at reach paths budget root tri size
  have mem (v) : v ∈ s.view.seen ↔ (predecessorPath a idx D f v).isSome := by
    simp [s,QueueState.view,predecessorPath]
  have len (v) (hv : v ∈ s.view.seen) :
      d v = (s.view.route v).length ∧ d v < N m n ∧ d v < s.work := by
    have nd : (v :: s.view.route v).Nodup := (paths _ hv).2
    have le := List.Nodup.length_le_card nd
    rw [List.length_cons,node_count] at le
    have allseen : ∀ x ∈ v :: s.view.route v, x ∈ s.view.seen := by
      have sub {x p} (h : Path (predArc c₀ f) src x p) :
          ∀ y ∈ x :: p, y ∈ s.view.seen := by
        induction h with
        | done =>
          intro y hy
          simp at hy
          subst y; exact (reach _).mpr .done
        | step he hp ih =>
          intro y hy
          rcases List.mem_cons.mp hy with rfl | h
          · exact (reach _).mpr (.step he (Path.reach _ _ hp))
          · exact ih _ h
      exact sub (paths _ hv).1
    have small := card_le_card (show (v :: s.view.route v).toFinset ⊆ s.view.seen from
      fun x hx => allseen x (List.mem_toFinset.mp hx))
    rw [List.toFinset_card_of_nodup nd,List.length_cons] at small
    have eq : d v = (s.view.route v).length := by
      change ((predecessorPath a idx D f v).map List.length).getD _ =
        ((predecessorPath a idx D f v).getD []).length
      have := (mem v).mp hv
      cases e : predecessorPath a idx D f v <;> simp [e] at this ⊢
    exact ⟨eq,eq.trans_lt le,eq.trans_lt (small.trans size)⟩
  have absent (v) (hv : v ∉ s.view.seen) : d v = N m n := by
    rw [mem] at hv
    unfold d dist_s
    cases e : predecessorPath a idx D f v <;> simp [e] at hv ⊢
  have bound (v) : d v ≤ N m n := by
    by_cases h : v ∈ s.view.seen
    · exact (len v h).2.1.le
    · exact (absent v h).le
  refine ⟨⟨(len _ ((reach _).mpr .done)).1.trans root,?_,bound,?_⟩,budget,?_⟩
  · intro u v h
    by_cases hu : u ∈ s.view.seen
    · have hv := (reach v).mpr (.step h ((reach _).mp hu))
      change d v ≤ d u + 1
      rw [(len _ hv).1,(len _ hu).1]; exact tri _ hu _ h
    · exact (bound v).trans ((absent u hu).symm.le.trans (Nat.le_succ _))
  · intro v h
    have hv : v ∈ s.view.seen := by
      by_contra hn
      exact (Nat.ne_of_lt h) (absent _ hn)
    exact ⟨_,(paths _ hv).1,(len _ hv).1.symm⟩
  · intro v
    cases e : predecessorPath a idx D f v with
    | none => exact fun hr => by simpa [e] using (mem _).mp ((reach _).mpr hr)
    | some p =>
      have hv := (mem v).mpr (by simp [e])
      have ep : s.view.route v = p := by
        change (predecessorPath a idx D f v).getD [] = p
        rw [e]; rfl
      have hpath := paths _ hv
      change Path _ _ _ (s.view.route v) ∧ (v :: s.view.route v).Nodup at hpath
      rw [ep] at hpath
      obtain ⟨eq,le,b⟩ := len _ hv
      rw [ep] at eq
      exact ⟨hpath.1,hpath.2,eq,eq ▸ le,eq ▸ b⟩

inductive Uses : V → List V → V → V → Prop
  | head {x y p} : Uses x (y :: p) y x
  | tail {x y p u v} : Uses y p u v → Uses x (y :: p) u v

def bottleneck (c : Capacity) (f : Flow) : V → List V → ℤ
  | _, [] => 0
  | x, y :: p => if p.isEmpty then resCap c f y x
    else min (resCap c f y x) (bottleneck c f y p)

variable {c : Node m n → Node m n → ℕ} {f g : Node m n → Node m n → ℤ}
  {d e : Node m n → ℕ} {x : Node m n} {p : List (Node m n)}

theorem bottleneck_spec (hp : Path (predArc c f) src x p) (hne : p ≠ []) :
    let b := bottleneck c f x p
    0 < b ∧ (∀ u v, Uses x p u v → b ≤ resCap c f u v) ∧
    ∃ u v, Uses x p u v ∧ b = resCap c f u v := by
  induction hp with
  | done => contradiction
  | @step x y p h _ ih =>
    change 0 < resCap c f y x at h
    rw [bottleneck]
    by_cases hn : p = []
    · subst p
      simp only [List.isEmpty_nil,ite_true]
      refine ⟨h,?_,y,x,.head,rfl⟩
      intro u v hu
      cases hu with
      | head => exact le_rfl
      | tail h' => cases h'
    · obtain ⟨pos,le,u,v,edge,eq⟩ := ih hn
      simp only [List.isEmpty_iff,hn,ite_false]
      refine ⟨lt_min h pos,?_,?_⟩
      · intro i j hij
        cases hij with
        | head => exact min_le_left _ _
        | tail h' => exact (min_le_right _ _).trans (le i j h')
      · rcases le_total (resCap c f y x) (bottleneck c f y p) with h' | h'
        · exact ⟨y,x,.head,min_eq_left h'⟩
        · exact ⟨u,v,.tail edge,(min_eq_right h').trans eq⟩

theorem shortest_used (hd : Distances c f d) (hp : Path (predArc c f) src x p)
    (he : d x = p.length) {u v} (h : Uses x p u v) :
    d v = d u + 1 ∧ d v ≤ d x ∧ positive c f u v := by
  induction hp with
  | done => cases h
  | @step x y p edge tail ih =>
    have lt := hd.lower tail
    have tri := hd.triangle y x edge
    rw [List.length_cons] at he
    cases h with
    | head => exact ⟨by omega,le_rfl,edge⟩
    | tail h' =>
      obtain ⟨eq,le,hp⟩ := ih (by omega) h'
      exact ⟨eq,by omega,hp⟩

theorem Uses.mem {u v : V} (h : Uses x p u v) : u ∈ x :: p ∧ v ∈ x :: p := by
  induction h with
  | head => simp
  | tail _ ih => exact ⟨List.mem_cons_of_mem _ ih.1,List.mem_cons_of_mem _ ih.2⟩

theorem table_effect (w : Tab) (b : ℤ) (x : V) (p : List V) (nd : (x :: p).Nodup)
    (u v : V) :
    let g := readFlow (augmentTable w (-b) x p)
    (Uses x p u v ∧ g u v = readFlow w u v + b) ∨
    (Uses x p v u ∧ g u v = readFlow w u v - b) ∨
    (¬ Uses x p u v ∧ ¬ Uses x p v u ∧ g u v = readFlow w u v) := by
  induction p generalizing x with
  | nil => exact .inr (.inr ⟨(by intro h; cases h),(by intro h; cases h),rfl⟩)
  | cons y p ih =>
    obtain ⟨fresh,tail⟩ := List.nodup_cons.mp nd
    have xy : x ≠ y := by rintro rfl; simp at fresh
    have old := ih y tail
    simp only [augmentTable,read_addCell,neg_neg]
    by_cases h : u = y ∧ v = x
    · obtain ⟨rfl,rfl⟩ := h
      left
      refine ⟨.head,?_⟩
      rcases old with ⟨h',_⟩ | ⟨h',_⟩ | ⟨_,_,eq⟩
      · exact False.elim (fresh h'.mem.2)
      · exact False.elim (fresh h'.mem.1)
      · simp [eq,xy]
    by_cases k : u = x ∧ v = y
    · obtain ⟨rfl,rfl⟩ := k
      right; left
      refine ⟨.head,?_⟩
      rcases old with ⟨h',_⟩ | ⟨h',_⟩ | ⟨_,_,eq⟩
      · exact False.elim (fresh h'.mem.1)
      · exact False.elim (fresh h'.mem.2)
      · simp [eq,xy,sub_eq_add_neg]
    simp only [h,k,ite_false,add_zero]
    rcases old with ⟨hu,eq⟩ | ⟨hv,eq⟩ | ⟨hu,hv,eq⟩
    · exact .inl ⟨.tail hu,eq⟩
    · exact .inr (.inl ⟨.tail hv,eq⟩)
    · refine .inr (.inr ⟨?_,?_,eq⟩)
      · intro e
        cases e with
        | head => exact h ⟨rfl,rfl⟩
        | tail e' => exact hu e'
      · intro e
        cases e with
        | head => exact k ⟨rfl,rfl⟩
        | tail e' => exact hv e'

theorem table_conservation (w : Tab) (b : ℤ) (hp : Path (predArc c f) src x p) :
    let g := readFlow (augmentTable w (-b) x p)
    (∀ u v, g u v + g v u = readFlow w u v + readFlow w v u) ∧
    (∀ u, divAt g u = divAt (readFlow w) u + (if u = src then b else 0) -
      (if u = x then b else 0)) := by
  induction hp with
  | done => simp [augmentTable]
  | @step x y p _ _ ih =>
    obtain ⟨sk,div⟩ := ih
    constructor
    · intro u v
      simp only [augmentTable,read_addCell,and_comm (a := v = y),and_comm (a := v = x)]
      have := sk u v
      split_ifs <;> omega
    · intro u
      have cell (t : Tab) (i j : V) (z : ℤ) :
          divAt (readFlow (addCell t i j z)) u =
          divAt (readFlow t) u + if u = i then z else 0 := by
        simp only [divAt,read_addCell,sum_add_distrib]
        by_cases h : u = i <;> simp [h]
      rw [augmentTable,cell,cell,div]
      split_ifs <;> omega

/-- An increase of a signed entry is use in its forward direction. A decrease
is use of the reverse arc, even when both original capacities were positive. -/
structure Augmentation (c : Capacity) (f g : Flow) (d : V → ℕ) : Prop where
  valid : IsValidFlow c g
  used : ∀ u v, f u v < g u v → positive c f u v ∧ d v = d u + 1 ∧ d v < N m n
  reverse : ∀ u v, g u v < f u v → f v u < g v u
  critical : ∃ u v, positive c f u v ∧ ¬ positive c g u v

theorem shortest_augmentation {w : Tab} (hf : IsValidFlow c (readFlow w))
    (hd : Distances c (readFlow w) d) (hp : Path (predArc c (readFlow w)) src snk p)
    (nd : (snk :: p).Nodup) (he : d snk = p.length) (hlt : p.length < N m n) :
    Augmentation c (readFlow w)
      (readFlow (augmentTable w (-(bottleneck c (readFlow w) snk p)) snk p)) d := by
  let b := bottleneck c (readFlow w) snk p
  let g := readFlow (augmentTable w (-b) snk p)
  have ne : p ≠ [] := by rintro rfl; cases hp
  obtain ⟨pos,le,i,j,used,eq⟩ := bottleneck_spec hp ne
  change 0 < b at pos
  obtain ⟨sk,div⟩ := table_conservation w b hp
  have skew (u v : V) : g u v = -g v u := by
    have h : g u v + g v u = _ := sk u v
    rw [hf.skew u v] at h; omega
  refine ⟨⟨?_,skew,?_⟩,?_,?_,?_⟩
  · intro u v
    have h := hf.le u v
    rcases table_effect w b snk p nd u v with ⟨arc,inc⟩ | ⟨_,dec⟩ | ⟨_,_,same⟩
    · have ht : b ≤ resCap c (readFlow w) u v := le u v arc
      unfold resCap at ht
      exact inc.le.trans (by omega)
    · exact dec.le.trans (by omega)
    · exact same.le.trans h
  · intro u hs hz
    rw [div,hf.conservation _ hs hz]; simp [hs,hz]
  · intro u v h
    change readFlow w u v < g u v at h
    have eff := table_effect w b snk p nd u v
    change (_ ∧ g u v = _) ∨ (_ ∧ g u v = _) ∨ (_ ∧ _ ∧ g u v = _) at eff
    rcases eff with ⟨arc,_⟩ | ⟨_,dec⟩ | ⟨_,_,same⟩
    · obtain ⟨step,lim,edge⟩ := shortest_used hd hp he arc
      exact ⟨edge,step,lim.trans_lt (he.trans_lt hlt)⟩
    · omega
    · omega
  · intro u v h
    change g u v < readFlow w u v at h
    rw [skew u v,hf.skew u v] at h
    exact neg_lt_neg_iff.mp h
  · obtain ⟨ij,_,edge⟩ := shortest_used hd hp he used
    refine ⟨i,j,edge,?_⟩
    rcases table_effect w b snk p nd i j with ⟨_,inc⟩ | ⟨arc,_⟩ | ⟨h,_,_⟩
    · change b = resCap c (readFlow w) i j at eq
      unfold positive resCap
      unfold resCap at eq
      rw [inc]
      omega
    · have := (shortest_used hd hp he arc).1
      omega
    · contradiction

theorem bfs_distance_monotone (hd : Distances c f d) (he : Distances c g e)
    (step : Augmentation c f g d) (v : V) : d v ≤ e v := by
  by_cases h : e v < N m n
  · obtain ⟨p,path,eq⟩ := he.witness v h
    rw [← eq]
    clear h eq
    induction path with
    | done => exact hd.start.le
    | @step v u p arc _ ih =>
      rw [List.length_cons]
      by_cases old : positive c f u v
      · exact (hd.triangle _ _ old).trans (Nat.succ_le_succ ih)
      · have rev : g u v < f u v := by
          unfold predArc positive resCap at arc
          unfold positive resCap at old
          omega
        have := (step.used _ _ (step.reverse u v rev)).2.1
        omega
  · exact (hd.bound v).trans (by omega)

def Critical (c : Capacity) (f g : Flow) (u v : V) :=
  positive c f u v ∧ ¬ positive c g u v

theorem critical_level (step : Augmentation c f g d) {u v : V} (h : Critical c f g u v) :
    d v = d u + 1 ∧ d v < N m n := by
  apply (step.used u v _).2
  unfold Critical positive resCap at h
  omega

/-- Finite histories carry the distance labels of their actual residual networks. -/
inductive Run (c : Capacity) : Flow → (V → ℕ) → Flow → (V → ℕ) → Prop
  | refl {f : Flow} {d : V → ℕ} : Run c f d f d
  | cons {f g k : Flow} {d e l : V → ℕ} : Distances c f d → Distances c g e → Augmentation c f g d →
      Run c g e k l → Run c f d k l

theorem Run.mono (run : Run c f d g e) (u : V) : d u ≤ e u := by
  induction run with
  | refl => exact le_rfl
  | cons hd he h _ ih => exact (bfs_distance_monotone hd he h u).trans ih

theorem Run.reopened {u v : V} (run : Run c f d g e)
    (closed : ¬ positive c f u v) (opened : positive c g u v) :
    ∃ h k l r, Run c f d h l ∧ Augmentation c h k l ∧ Run c k r g e ∧
      h v u < k v u ∧ d v + 1 ≤ e u := by
  induction run with
  | refl => contradiction
  | @cons x y z a' b' c' ha hb step tail ih =>
    by_cases yes : positive c y u v
    · have rev := step.reverse u v (by unfold positive resCap at yes closed; omega)
      have use := (step.used _ _ rev).2.1
      exact ⟨x,y,a',b',.refl,step,tail,rev,use.symm.le.trans
        ((bfs_distance_monotone ha hb step u).trans (tail.mono u))⟩
    · obtain ⟨h,k,l,r,pre,aug,post,rev,le⟩ := ih yes opened
      exact ⟨h,k,l,r,.cons ha hb step pre,aug,post,rev,
        (Nat.succ_le_succ (bfs_distance_monotone ha hb step v)).trans le⟩

theorem critical_edge_distance_increases_by_two {u v : V} {k j : Flow} {l : V → ℕ}
    (hd : Distances c f d) (he : Distances c g e) (step : Augmentation c f g d)
    (first : Critical c f g u v) (later : Run c g e k l)
    (again : Critical c k j u v) :
    d u + 2 ≤ l u ∧
      ∃ h t b r, Run c g e h b ∧ Augmentation c h t b ∧ Run c t r k l ∧ h v u < t v u := by
  obtain ⟨h,t,b,r,pre,aug,post,rev,le⟩ := later.reopened first.2 again.1
  have := bfs_distance_monotone hd he step v
  have := (critical_level step first).1
  exact ⟨by omega,h,t,b,r,pre,aug,post,rev⟩

/-- Each arc has at most ⌊N/2⌋ credits. While saturated the next possible
level is controlled by its head, since reopening requires reverse use. -/
def credit (c : Capacity) (f : Flow) (d : V → ℕ) (u v : V) :=
  min (N m n / 2) (if positive c f u v then d u / 2 else (d v + 1) / 2)

instance (c : Capacity) (f g : Flow) (u v : V) : Decidable (Critical c f g u v) :=
  inferInstanceAs (Decidable (positive c f u v ∧ ¬ positive c g u v))

theorem credit_step (hd : Distances c f d) (he : Distances c g e)
    (step : Augmentation c f g d) (u v : V) :
    credit c f d u v + (if Critical c f g u v then 1 else 0) ≤ credit c g e u v := by
  have hu := bfs_distance_monotone hd he step u
  have hv := bfs_distance_monotone hd he step v
  by_cases old : positive c f u v <;> by_cases new : positive c g u v
  · simp only [credit,Critical,old,new,ite_true,not_true_eq_false,and_false,ite_false]; omega
  · obtain ⟨eq,lt⟩ := critical_level step (u := u) (v := v) ⟨old,new⟩
    simp [credit,Critical,old,new]; omega
  · have rev := step.reverse u v (by unfold positive resCap at old new; omega)
    have := (step.used _ _ rev).2.1
    simp [credit,Critical,old,new]; omega
  · simp [credit,Critical,old,new]; omega

def potential (f : Flow) := ∑ v, ∑ u ∈ (idx.adj v).toFinset,
  credit c₀ f (dist_s a idx D f) u v

theorem potential_bound (f : Flow) :
    potential a idx D f ≤ N m n / 2 * edges idx.adj := by
  unfold edges potential
  rw [mul_sum]
  apply sum_le_sum
  intro v _
  calc
    _ ≤ ∑ _u ∈ (idx.adj v).toFinset, N m n / 2 := sum_le_sum fun _ _ => min_le_left _ _
    _ = N m n / 2 * (idx.adj v).toFinset.card := by rw [sum_const,smul_eq_mul,mul_comm]
    _ ≤ _ := Nat.mul_le_mul_left _ (List.toFinset_card_le _)

theorem potential_step (hf : IsValidFlow c₀ f)
    (step : Augmentation c₀ f g (dist_s a idx D f)) :
    potential a idx D f < potential a idx D g := by
  have inc := credit_step (source_bfs_spec a idx D hf).1
    (source_bfs_spec a idx D step.valid).1 step
  have le (u v) := (Nat.le_add_right _ _).trans (inc u v)
  obtain ⟨u,v,old,new⟩ := step.critical
  have strict := inc u v
  rw [ite_eq_left (show Critical c₀ f g u v from ⟨old,new⟩)] at strict
  exact sum_lt_sum (fun j _ => sum_le_sum fun i _ => le i j)
    ⟨v,mem_univ _,sum_lt_sum (fun i _ => le i v)
      ⟨u,List.mem_toFinset.mpr (covers_residual a idx hf _ _ old),strict⟩⟩

/-- Proof-only trace. The executable solver stores neither histories nor counters
per edge. A hit counts an actual transition from positive residual to zero. -/
inductive EKTrace (a : Network m n) (idx : Index a) (D : Fin m → ℕ) :
    Flow → Flow → ℕ → (V → V → ℕ) → Prop
  | done {f : Flow} : EKTrace a idx D f f 0 (fun _ _ => 0)
  | more {f g k : Flow} {t : ℕ} {hits : V → V → ℕ} : IsValidFlow (cap a D) f →
      Augmentation (cap a D) f g (dist_s a idx D f) → EKTrace a idx D g k t hits →
      EKTrace a idx D f k (t+1) (fun u v => hits u v + if Critical (cap a D) f g u v then 1 else 0)

theorem critical_edge_count {t : ℕ} {hits : V → V → ℕ} (trace : EKTrace a idx D f g t hits)
    (u v : V) : hits u v ≤ N m n / 2 := by
  suffices credit c₀ f (dist_s a idx D f) u v + hits u v ≤
      credit c₀ g (dist_s a idx D g) u v from
    (Nat.le_add_left _ _).trans (this.trans (min_le_left _ _))
  induction trace with
  | done => simp
  | more hf step _ ih =>
    have h := credit_step (source_bfs_spec a idx D hf).1
      (source_bfs_spec a idx D step.valid).1 step u v
    dsimp only
    omega

theorem no_forward_path {c : Capacity} {f : Flow}
    (h : ¬ Reaches (predArc c f) src snk) : ¬ CanReachSnk c f src := by
  intro hs
  apply h
  suffices ∀ x, CanReachSnk c f x → Reaches (predArc c f) src x →
      Reaches (predArc c f) src snk from this _ hs .done
  intro x hr
  induction hr with
  | done => exact id
  | step he _ ih => exact fun hx => ih (.step he hx)

/-- Directed incidence count, including both residual orientations. -/
def residualSlots := edges idx.adj

def ekLoop : ℕ → Tab → Solver m n
  | 0, w => ⟨w,0,0⟩
  | k+1, w =>
    let s := sourceBFS a idx D (readFlow w)
    match s.visited.get (snk : V).toFin with
    | none => ⟨w,0,s.work⟩
    | some path =>
      let b := bottleneck (indexedCap a idx D) (readFlow w) snk path
      let result := ekLoop k (augmentTable w (-b) snk path)
      ⟨result.table,result.augs+1,result.work + s.work + 5*path.length⟩

def edmondsKarpMaxFlow := ekLoop a idx D (N m n / 2 * idx.arcCount + 1) emptyTable

theorem edmondsKarpMaxFlow_eq : edmondsKarpMaxFlow a idx D =
    ekLoop a idx D (N m n / 2 * residualSlots a idx + 1) emptyTable := by
  rw [edmondsKarpMaxFlow,idx.size_eq]
  rfl

theorem ekLoop_spec {w : Tab} (hf : IsValidFlow c₀ (readFlow w)) (k : ℕ)
    (fuel : N m n / 2 * residualSlots a idx < potential a idx D (readFlow w) + k) :
    let t := ekLoop a idx D k w
    IsValidFlow c₀ t.flow ∧ ¬ CanReachSnk c₀ t.flow src ∧
    (∃ hits, EKTrace a idx D (readFlow w) t.flow t.augs hits) ∧
    potential a idx D (readFlow w) + t.augs ≤ N m n / 2 * residualSlots a idx ∧
    t.work ≤ (6*t.augs + 1) * (1 + 2 * residualSlots a idx) := by
  induction k generalizing w with
  | zero =>
    exact False.elim (Nat.not_lt_of_ge (potential_bound a idx D (readFlow w)) fuel)
  | succ k ih =>
    obtain ⟨hd,costed,paths⟩ := source_bfs_spec a idx D hf
    specialize paths snk
    rw [ekLoop,indexedCap_eq]
    unfold predecessorPath at paths
    cases he : (sourceBFS a idx D (readFlow w)).visited.get (snk : V).toFin with
    | none =>
      rw [he] at paths
      exact ⟨hf,no_forward_path paths,⟨_,.done⟩,potential_bound a idx D _,
        by simpa [residualSlots] using costed⟩
    | some p =>
      rw [he] at paths
      obtain ⟨hp,nd,eq,lt,short⟩ := paths
      have step := shortest_augmentation hf hd hp nd eq lt
      have progress := potential_step a idx D hf step
      obtain ⟨ok,done,⟨hits,trace⟩,len,work⟩ := ih step.valid (by omega)
      refine ⟨ok,done,⟨_,.more hf step trace⟩,?_,?_⟩
      · dsimp only; omega
      · dsimp only
        rw [show ∀ i : ℕ, 6*(i+1)+1 = 6*i+1+6 by intro; omega,add_mul]
        unfold residualSlots at *
        omega

theorem r3_edmonds_karp_indexed_bound :
    let t := edmondsKarpMaxFlow a idx D
    let X := (computeSinkReachable a idx D t.flow)ᶜ
    IsValidFlow c₀ t.flow ∧ ¬ CanReachSnk c₀ t.flow src ∧
    (∀ g, IsValidFlow c₀ g → flowVal g ≤ flowVal t.flow) ∧
    GreatestCut c₀ X ∧ GreatestIdeal a D (units X) ∧
    (∀ R, GreatestIdeal a D R → R = units X) ∧
    (∃ hits, EKTrace a idx D 0 t.flow t.augs hits ∧ ∀ u v, hits u v ≤ N m n / 2) ∧
    t.augs ≤ N m n / 2 * residualSlots a idx ∧
    t.work ≤ 21 * N m n * (residualSlots a idx)^2 + 1 := by
  rw [edmondsKarpMaxFlow_eq]
  let t := ekLoop a idx D (N m n / 2 * residualSlots a idx + 1) emptyTable
  have hz : IsValidFlow c₀ (readFlow (emptyTable : Tab)) := by rw [read_empty]; exact zero_flow _
  obtain ⟨hf,hn,⟨hits,trace⟩,len,work⟩ :=
    ekLoop_spec a idx D hz (N m n / 2 * residualSlots a idx + 1) (by omega)
  obtain ⟨_,cut,best⟩ := r3_residual_sink_complement_maximal_mincut hf hn
    (X := (computeSinkReachable a idx D t.flow)ᶜ)
    (fun x => mem_compl.trans (not_congr (computeSinkReachable_iff a idx hf x)))
  have hi := greatest_ideal a cut
  rw [read_empty] at trace
  have lim : t.augs ≤ N m n * residualSlots a idx :=
    (Nat.le_add_left _ _).trans (len.trans (Nat.mul_le_mul_right _ (Nat.div_le_self _ _)))
  refine ⟨hf,hn,best,cut,hi,fun _ h => GreatestIdeal.unique a h hi,
    ⟨hits,trace,critical_edge_count a idx D trace⟩,(Nat.le_add_left _ _).trans len,work.trans ?_⟩
  change (6 * t.augs + 1) * (1 + 2 * residualSlots a idx) ≤ _
  have big : 2 ≤ N m n := by unfold N; omega
  by_cases h : residualSlots a idx = 0
  · rw [h] at lim ⊢; simp [Nat.eq_zero_of_le_zero (by simpa using lim : t.augs ≤ 0)]
  · have lower : 1 ≤ residualSlots a idx := by omega
    have a1 := Nat.mul_le_mul_left (N m n * residualSlots a idx) lower
    have a2 := Nat.mul_le_mul_right (residualSlots a idx) big
    have a3 := Nat.mul_le_mul_right (residualSlots a idx) lim
    nlinarith only [a1,a2,a3,lim]

end EdmondsKarp

/-! ### Stream interpreter

A covered round reads the stored count and grows only the capacity vector.
Only new installations visit incidence lists, including free initial installs.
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

/-- A charged visit reads an incidence and its count, then writes the predecessor. -/
structure Counts (m : ℕ) where
  data : Vector ℕ m
  visits : ℕ

def deduct (c : Counts m) (e : Fin m) : Counts m :=
  ⟨put c.data e (c.data.get e - 1), c.visits + 1⟩

theorem deduct_row (l : List (Fin m)) (hl : l.Nodup) (c : Counts m) :
    let d := l.foldl deduct c
    d.visits = c.visits + l.length ∧
    ∀ e, d.data.get e = c.data.get e - if e ∈ l then 1 else 0 := by
  induction l generalizing c with
  | nil => simp
  | cons i l ih =>
    obtain ⟨h,nd⟩ := List.nodup_cons.mp hl
    obtain ⟨eq,get⟩ := ih nd (deduct c i)
    rw [List.foldl_cons]
    refine ⟨by rw [eq]; simp only [deduct,List.length_cons]; omega,fun e => ?_⟩
    rw [get]
    by_cases he : e = i
    · subst e; simp [deduct,h]
    · simp [deduct,he]

def installUnit (c : Counts m) (u : Fin n) := (idx.incDemands.get u).foldl deduct c

def Counts.Exact (c : Counts m) (S : Units) :=
  c.data.get = missing a S ∧ c.visits + (∑ e, missing a S e) = supportSize a

theorem installUnit_exact {c : Counts m} {S : Units} (hc : Counts.Exact a c S)
    {u : Fin n} (hu : u ∉ S) : Counts.Exact a (installUnit a idx c u) (insert u S) := by
  have h (e : Fin m) :
      missing a (insert u S) e + (if u ∈ a.C e then 1 else 0) = missing a S e := by
    have eq : a.C e \ insert u S = (a.C e \ S).erase u := by
      ext; simp [and_assoc,and_comm]
    unfold missing
    rw [eq]
    by_cases he : u ∈ a.C e
    · rw [ite_eq_left he,card_erase_add_one (mem_sdiff.mpr ⟨he,hu⟩)]
    · simp [he]
  obtain ⟨len,get⟩ := deduct_row _ (idx.inc_once u) c
  constructor
  · funext e
    simp only [installUnit,get,idx.inc_exact,hc.1]
    have := h e
    omega
  · have eq : (∑ e : Fin m, if u ∈ a.C e then 1 else 0 : ℕ) =
        (idx.incDemands.get u).length := by
      rw [sum_boole,Nat.cast_id,← List.toFinset_card_of_nodup (idx.inc_once u)]
      congr 1
      ext; simp [idx.inc_exact]
    have total := sum_congr (s₁ := univ) rfl fun e _ => h e
    rw [sum_add_distrib,eq] at total
    rw [installUnit,len]
    rw [add_assoc,add_comm (idx.incDemands.get u).length,total]
    exact hc.2

def newUnits (S R : Units) := (List.finRange n).filter fun u => decide (u ∈ R \ S)

theorem install_exact {S R : Units} (sub : S ⊆ R) {c : Counts m} (hc : Counts.Exact a c S) :
    Counts.Exact a ((newUnits S R).foldl (installUnit a idx) c) R := by
  have loop (l : List (Fin n)) (nd : l.Nodup) (disj : ∀ u ∈ l, u ∉ S) :
      Counts.Exact a (l.foldl (installUnit a idx) c) (S ∪ l.toFinset) := by
    clear sub
    induction l generalizing c S with
    | nil => simpa using hc
    | cons u us ih =>
      obtain ⟨fresh,tail⟩ := List.nodup_cons.mp nd
      rw [List.foldl_cons,List.toFinset_cons,union_insert,← insert_union]
      exact ih (installUnit_exact a idx hc (disj _ (by simp))) tail
        (fun v hv => by simp [disj v (by simp [hv]),show v ≠ u by rintro rfl; contradiction])
  have eq : S ∪ (newUnits S R).toFinset = R := by
    ext u
    simp [newUnits]
    exact ⟨fun h => h.elim (fun h' => sub h') And.left, fun h => or_iff_not_imp_left.mpr
      (fun h' => ⟨h,h'⟩)⟩
  have endLoop := loop (newUnits S R) ((List.nodup_finRange n).filter _) (by simp [newUnits])
  rwa [eq] at endLoop

structure State (m n : ℕ) where
  cumDemand : Vector ℕ m
  table : FlowTable m n
  sinkPaths : Vector (Option (List (Node m n))) (N m n)
  counts : Counts m
  triggers : ℕ
  totalAugs : ℕ
  graphWork : ℕ
  roundOverhead : ℕ

local notation "St" => State m n

def State.X (s : St) := univ.filter fun x : V => (s.sinkPaths.get x.toFin).isNone
def State.S_cur (s : St) := univ.filter fun u : Fin n =>
  (s.sinkPaths.get (unit u : V).toFin).isNone
def State.D (s : St) := s.cumDemand.get
def State.flow (s : St) := readFlow s.table
def State.missing (s : St) := s.counts.data.get
def State.missingUpdateWork (s : St) := 3 * s.counts.visits
def State.work (s : St) := s.graphWork + s.missingUpdateWork + s.roundOverhead
def State.capacity (s : St) := cap a s.D
def Trigger (s : St) (z : Demand) := ∃ e, 0 < z e ∧ 0 < s.missing e
def arriving (z : Demand) := (List.finRange m).filter (fun e => decide (0 < z e))

/-- The positive list is duplicate-free. The trigger reads only indexed counts
for those entries. The second pass writes each cumulative capacity once. -/
def triggerTest (s : St) (z : Demand) := (arriving z).any fun e => decide (0 < s.counts.data.get e)

theorem triggerTest_iff (s : St) (z : Demand) : triggerTest s z ↔ Trigger s z := by
  simp [triggerTest,arriving,Trigger,State.missing]

instance (s : St) (z : Demand) : Decidable (Trigger s z) :=
  decidable_of_iff _ (triggerTest_iff s z)

theorem arriving_reads (z : Demand) (e : Fin m) :
    (arriving z).count e = if 0 < z e then 1 else 0 := by
  split
  next h =>
    have nd : (arriving z).Nodup := (List.nodup_finRange m).filter _
    exact List.count_eq_one_of_mem nd (by simp [arriving,h])
  next h =>
    have hn : e ∉ arriving z := by simp [arriving,h]
    exact List.count_eq_zero_of_not_mem hn

def addedUnits (old fresh : Vector (Option (List V)) (N m n)) :=
  (List.finRange n).filter fun u =>
    (fresh.get (unit u : V).toFin).isNone && (old.get (unit u : V).toFin).isSome

theorem addedUnits_eq (s t : St) : addedUnits s.sinkPaths t.sinkPaths = newUnits s.S_cur t.S_cur := by
  unfold addedUnits newUnits
  congr 1
  funext u
  simp [State.S_cur]
  cases s.sinkPaths.get (unit u : V).toFin <;> cases t.sinkPaths.get (unit u : V).toFin <;> simp

def refresh (s : St) : St :=
  let r := sinkBFS a idx s.D s.flow
  {s with
    sinkPaths := r.visited,
    counts := (addedUnits s.sinkPaths r.visited).foldl (installUnit a idx) s.counts,
    graphWork := s.graphWork + r.work + 3 * N m n}

def initial : St :=
  ⟨Vector.replicate _ 0,emptyTable,Vector.replicate _ (some []),⟨Vector.ofFn fun e => (a.C e).card,0⟩,
    0,0,3*N m n + supportSize a,0⟩

def initState : St := refresh a idx (initial a)

/-- Dense input accounting per slot: two inspections of z (trigger and addition),
one count read at most, one old capacity read and one new capacity write. -/
def advance (s : St) (z : Demand) : St :=
  {s with cumDemand := Vector.ofFn (s.D + z), roundOverhead := s.roundOverhead + 1 + 5*m}

@[simp] theorem advance_D (s : St) (z : Demand) : (advance s z).D = s.D + z := by
  funext e
  simp [advance,State.D]

def recompute (s : St) : St :=
  let t := augmentToMaxFlow a idx s.D s.table
  refresh a idx {s with
    table := t.table, triggers := s.triggers + 1,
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
    (stepState a idx s z).D = s.D + z := by unfold stepState; split <;> exact advance_D s z

structure Optimal (s : St) : Prop where
  valid : IsValidFlow (cap a s.D) s.flow
  tight : flowVal s.flow = (cutCap (cap a s.D) s.X : ℤ)
  best : GreatestCut (cap a s.D) s.X
  installed : s.S_cur = units s.X
  counts : s.missing = missing a s.S_cur
  charged : s.counts.visits + (∑ e, missing a s.S_cur e) = supportSize a

theorem Optimal.ideal {s : St} (h : Optimal a s) : GreatestIdeal a s.D s.S_cur :=
  h.installed.symm ▸ greatest_ideal a h.best

theorem Optimal.exact {s : St} (h : Optimal a s) :
    flowVal s.flow = (cost a s.D s.S_cur : ℤ) := by
  have he := (r2_min_cut_reduction a h.best.1 0).2.1
  simp only [zero_add] at he
  rw [h.tight, h.installed, he]

theorem refresh_spec {s : St} (hf : IsValidFlow (cap a s.D) s.flow)
    (hn : ¬ CanReachSnk (cap a s.D) s.flow src)
    (counts : Counts.Exact a s.counts s.S_cur)
    (growth : ∀ R, GreatestIdeal a s.D R → s.S_cur ⊆ R) :
    Optimal a (refresh a idx s) ∧
      (refresh a idx s).graphWork ≤ s.graphWork + 4 * G a idx := by
  have hx : ∀ x, x ∈ (refresh a idx s).X ↔ ¬ CanReachSnk (cap a s.D) s.flow x := by
    intro x
    rw [← computeSinkReachable_iff a idx hf]
    rw [State.X,mem_filter,computeSinkReachable,reverseSinkReachable,QueueState.view]
    simp only [mem_filter,mem_univ,true_and,refresh]
    cases (sinkBFS a idx s.D s.flow).visited.get x.toFin <;> simp
  obtain ⟨eq,hmax,_⟩ := r3_residual_sink_complement_maximal_mincut hf hn hx
  have installed : (refresh a idx s).S_cur = units (refresh a idx s).X := by
    ext; simp [State.S_cur,State.X]
  have hi := greatest_ideal a hmax
  rw [← installed] at hi
  have hc := install_exact a idx (growth _ hi) counts
  rw [← addedUnits_eq] at hc
  refine ⟨⟨hf,eq,hmax,installed,hc.1,hc.2⟩,?_⟩
  have w := (search_spec _ _ snk (covers_residual a idx hf)).2.2
  rw [← reverse_view] at w
  change (sinkBFS a idx s.D s.flow).work ≤ _ at w
  simp only [refresh,G]
  have : 2 ≤ N m n := by unfold N; omega
  omega

theorem Optimal.maximum {s : St} (h : Optimal a s) (f : Flow)
    (hf : IsValidFlow (cap a s.D) f) : flowVal f ≤ flowVal s.flow :=
  (weak_duality hf h.best.1.1).trans h.tight.ge

/-- The algorithm supplies existence for arbitrary cumulative inputs, including
the empty graph. No minimizer enumeration or max-flow oracle is needed. -/
theorem r3_executable_solution (D : Demand) :
    let f := (augmentToMaxFlow a idx D emptyTable).flow
    let X := (computeSinkReachable a idx D f)ᶜ
    IsValidFlow (cap a D) f ∧ flowVal f = (cutCap (cap a D) X : ℤ) ∧
      GreatestCut (cap a D) X ∧ GreatestIdeal a D (units X) := by
  obtain ⟨hf,hn,_⟩ := augmentToMaxFlow_spec a idx (D := D) (f := emptyTable) (by rw [read_empty]; exact zero_flow _)
    (by simp [flowVal,divAt])
  obtain ⟨eq,cut,_⟩ := r3_residual_sink_complement_maximal_mincut hf hn
    (X := (computeSinkReachable a idx D (augmentToMaxFlow a idx D emptyTable).flow)ᶜ)
    (fun x => mem_compl.trans (not_congr (computeSinkReachable_iff a idx hf x)))
  exact ⟨hf,eq,cut,greatest_ideal a cut⟩

@[simp] theorem initial_D : (initial a).D = 0 := by
  funext e; simp [State.D,initial]

@[simp] theorem initial_flow : (initial a).flow = 0 := read_empty

@[simp] theorem initial_units : (initial a).S_cur = ∅ := by
  simp [State.S_cur,initial]

theorem init_spec :
    Optimal a (initState a idx) ∧ (initState a idx).graphWork ≤ 8 * G a idx := by
  have hn : ¬ CanReachSnk (cap a (initial a).D) (initial a).flow src := by
    rw [initial_D,initial_flow]
    intro h
    cases h with
    | @step _ y e _ => cases y <;> simp [positive,resCap,cap] at e
  have hc : Counts.Exact a (initial a).counts (initial a).S_cur := by
    rw [initial_units]
    constructor
    · funext e; simp [initial,missing]
    · simp [initial,missing,supportSize]
  obtain ⟨ok,b⟩ := refresh_spec a idx (by rw [initial_flow]; exact zero_flow _) hn hc
    (fun _ _ => by rw [initial_units]; exact empty_subset _)
  have row := row_bound a idx
  have ng : N m n ≤ G a idx := Nat.le_add_right _ _
  refine ⟨ok,b.trans ?_⟩
  change 3 * N m n + supportSize a + 4 * G a idx ≤ _
  omega

/-- Free vertices can be installed together exactly when their prerequisites
are free too. Without that condition the greatest zero-price ideal is used. -/
theorem init_maximal_free :
    GreatestIdeal a 0 (initState a idx).S_cur ∧
    ∀ R, IsIdeal a R → (∀ u ∈ R, a.b u = 0) → R ⊆ (initState a idx).S_cur := by
  have hi : GreatestIdeal a 0 (initState a idx).S_cur := by
    have h := (init_spec a idx).1.ideal a
    change GreatestIdeal a (initial a).D _ at h
    rwa [initial_D] at h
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
  refine ⟨rfl,⟨?_,?_,?_,hs.installed,hs.counts,hs.charged⟩⟩
  · rw [advance_D]; exact grow_valid a z hs.valid
  · rw [advance_D]; exact hs.tight.trans (congrArg Nat.cast eq.symm)
  · rw [advance_D]; exact hmax

theorem step_triggered {s : St} {z : Demand} (hs : Optimal a s) (h : Trigger s z) :
    let s' := stepState a idx s z
    let t := augmentToMaxFlow a idx (s.D+z) s.table
    Optimal a s' ∧ flowVal s'.flow = flowVal s.flow + t.augs ∧
      1 ≤ t.augs ∧ s'.triggers = s.triggers + 1 ∧ s'.totalAugs = s.totalAugs + t.augs ∧
      s'.graphWork ≤ s.graphWork + (6*t.augs + 7) * G a idx := by
  rw [stepState, ite_eq_left h]
  let t := augmentToMaxFlow a idx (advance s z).D s.table
  let pre := {advance s z with
    table := t.table, triggers := s.triggers + 1,
    totalAugs := s.totalAugs + t.augs, graphWork := s.graphWork + N m n + t.work}
  have hd : pre.D = s.D + z := advance_D s z
  have hvalid : IsValidFlow (cap a (advance s z).D) (readFlow s.table) := by
    rw [advance_D]; exact grow_valid a z hs.valid
  obtain ⟨hf,hn,inc,bound⟩ := augmentToMaxFlow_spec a idx hvalid
    (by change 0 ≤ flowVal s.flow; rw [hs.tight]; positivity)
  obtain ⟨ok,work⟩ := refresh_spec a idx (s := pre) hf hn ⟨hs.counts,hs.charged⟩
    (fun R hr => monotone_ideal a (hs.ideal a) (by rw [hd] at hr; exact hr))
  rw [← advance_D]
  refine ⟨ok,inc,?_,rfl,rfl,?_⟩
  · obtain ⟨e,he,hm⟩ := h
    rw [hs.counts, hs.installed] at hm
    have grew := uncovered_increases_every_cut a hs.best he
      (fun hsub => (Nat.ne_of_gt hm) ((missing_zero a _ _).mpr hsub)) ok.best.1.1
    have eq : flowVal t.flow = (cutCap (cap a pre.D) (refresh a idx pre).X : ℤ) := ok.tight
    rw [hd] at eq
    change flowVal t.flow = flowVal s.flow + t.augs at inc
    have := hs.tight
    change 1 ≤ t.augs
    omega
  · apply work.trans
    change t.work ≤ (6 * t.augs + 2) * G a idx at bound
    change s.graphWork + N m n + t.work + 4 * G a idx ≤ s.graphWork + (6 * t.augs + 7) * G a idx
    have ng : N m n ≤ G a idx := Nat.le_add_right _ _
    rw [show 6 * t.augs + 7 = 6 * t.augs + 2 + 5 by omega, add_mul]
    omega

theorem run_invariants (zs : List (Fin m → ℕ)) :
    let s := runStream a idx zs
    Optimal a s ∧ flowVal s.flow = (s.totalAugs : ℤ) ∧ s.triggers ≤ s.totalAugs ∧
      s.roundOverhead = zs.length * (1 + 5*m) ∧
      s.graphWork ≤ (13 * s.totalAugs + 8) * G a idx := by
  induction zs using List.reverseRecOn with
  | nil =>
    refine ⟨(init_spec a idx).1,?_,Nat.le_refl _,by rw [List.length_nil,zero_mul]; rfl,?_⟩
    · change flowVal (readFlow (emptyTable : Tab)) = ((0 : ℕ) : ℤ)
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
        change (runStream a idx zs).roundOverhead + 1 + 5*m = _
        omega
      · rw [au]
        apply work.trans
        have mul (i j : ℕ) (hj : 1 ≤ j) :
            (13*i+8)*G a idx + (6*j+7)*G a idx ≤ (13*(i+j)+8)*G a idx := by
          rw [← add_mul]
          exact Nat.mul_le_mul_right _ (by omega)
        have := mul (runStream a idx zs).totalAugs _ pos
        omega
    · obtain ⟨same,ok⟩ := step_covered a idx hs h
      refine ⟨ok,?_⟩
      rw [same]
      refine ⟨eq,le,?_,?_⟩
      · simp only [advance]; omega
      · exact bound

theorem cumulative_demand (zs : List (Fin m → ℕ)) : (runStream a idx zs).D = zs.sum := by
  induction zs using List.reverseRecOn with
  | nil => exact initial_D a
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

theorem r7_distinct_installations (zs later : List (Fin m → ℕ)) (z w : Demand) :
    let s := runStream a idx zs
    let t := runStream a idx (zs ++ [z])
    let p := runStream a idx ((zs ++ [z]) ++ later)
    let q := runStream a idx (((zs ++ [z]) ++ later) ++ [w])
    Disjoint (t.S_cur \ s.S_cur) (q.S_cur \ p.S_cur) := by
  have growth : (runStream a idx (zs ++ [z])).S_cur ⊆
      (runStream a idx ((zs ++ [z]) ++ later)).S_cur := by
    induction later using List.reverseRecOn with
    | nil => simp
    | append_singleton l y ih =>
      rw [← List.append_assoc]
      exact ih.trans (r7_monotone_and_exact_maximal a idx _ y).1
  exact disjoint_left.mpr fun _ hu hv => (mem_sdiff.mp hv).2 (growth (mem_sdiff.mp hu).1)

theorem r7_indexed_invariants (zs : List (Fin m → ℕ)) :
    let s := runStream a idx zs
    (∀ e, s.counts.data.get e = (a.C e \ s.S_cur).card) ∧
    s.cumDemand.get = zs.sum ∧ IsValidFlow (cap a zs.sum) (readFlow s.table) ∧
    s.counts.visits + (∑ e, (a.C e \ s.S_cur).card) = supportSize a ∧
    s.counts.visits ≤ supportSize a := by
  have hs := (run_invariants a idx zs).1
  have hd := cumulative_demand a idx zs
  refine ⟨congrFun hs.counts,hd,?_,hs.charged,?_⟩
  · rw [← hd]; exact hs.valid
  · exact (Nat.le_add_right _ _).trans hs.charged.le

theorem r7_covered_indexed_round {s : St} {z : Demand} (hs : Optimal a s)
    (h : ¬ Trigger s z) :
    let t := stepState a idx s z
    t.table = s.table ∧ t.counts = s.counts ∧ t.graphWork = s.graphWork ∧
    (∀ e, t.cumDemand.get e = s.cumDemand.get e + z e) ∧
    t.work = s.work + 1 + 5*m := by
  rw [(step_covered a idx hs h).1]
  exact ⟨rfl,rfl,rfl,congrFun (advance_D s z),by simp [State.work,State.missingUpdateWork,advance,add_assoc]⟩

theorem graph_work_bound (zs : List (Fin m → ℕ)) :
    let s := runStream a idx zs
    s.graphWork + s.missingUpdateWork ≤ 13 * ((a.q * P a + 1) * G a idx) := by
  obtain ⟨_,_,_,_,w⟩ := run_invariants a idx zs
  have h := (r7_triggers_and_augs_le_qP a idx zs).2
  have mul := Nat.mul_le_mul_right (G a idx)
    (show 13 * (runStream a idx zs).totalAugs + 8 + 3 ≤ 13 * (a.q * P a + 1) by omega)
  have row := row_bound a idx
  have visits := (r7_indexed_invariants a idx zs).2.2.2.2
  rw [add_mul] at mul
  rw [← mul_assoc]
  unfold State.missingUpdateWork
  omega

theorem r7_metered_work_bound (zs : List (Fin m → ℕ)) :
    let s := runStream a idx zs
    s.graphWork + s.missingUpdateWork + s.roundOverhead ≤
      13 * (zs.length + (a.q * P a + 1) * G a idx + inputWork m zs.length + supportSize a) := by
  have oh := (run_invariants a idx zs).2.2.2.1
  have graph := graph_work_bound a idx zs
  rw [mul_add,mul_one,mul_left_comm zs.length 5] at oh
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


section Physical
/-! ### Physical trajectories

The entry and exit tariffs sum to the unit's price. Deployment 0 is charged
from the empty set, each later move pays both set differences, and the last
deployment is dismantled. Prefix flows need only be feasible. -/

structure Tariffs where
  enter : Fin n → ℕ
  leave : Fin n → ℕ
  split : ∀ u, enter u + leave u = a.b u

variable (rates : Tariffs a) (z : ℕ → Fin m → ℕ) (S : ℕ → Finset (Fin n))

def moves (T : ℕ) :=
  (∑ u ∈ S 0, rates.enter u) +
    (∑ t ∈ range T, ((∑ u ∈ S (t+1) \ S t, rates.enter u) +
      ∑ u ∈ S t \ S (t+1), rates.leave u)) + ∑ u ∈ S T, rates.leave u

def footprint : ℕ → Units
  | 0 => S 0
  | t+1 => footprint t ∪ S (t+1)

theorem footprint_mem {i T : ℕ} (hi : i ≤ T) : S i ⊆ footprint S T := by
  induction T with
  | zero => rw [Nat.eq_zero_of_le_zero hi]; exact Subset.rfl
  | succ t ih =>
    rw [footprint]
    rcases Nat.eq_or_lt_of_le hi with rfl | lt
    · exact subset_union_right
    · exact (ih (by omega)).trans subset_union_left

theorem moves_succ (t : ℕ) :
    moves a rates S (t+1) = moves a rates S t + ∑ u ∈ S (t+1) \ S t, a.b u := by
  have split (X Y : Units) :
      (∑ u ∈ X \ Y, rates.leave u) + (∑ u ∈ X ∩ Y, rates.leave u) =
        ∑ u ∈ X, rates.leave u := by
    have eq : X \ (X ∩ Y) = X \ Y := by ext; simp
    rw [← eq]
    exact sum_sdiff inter_subset_left
  have h := split (S (t+1)) (S t)
  rw [inter_comm] at h
  have k := split (S t) (S (t+1))
  unfold moves
  rw [sum_range_succ,← show (∑ u ∈ S (t+1) \ S t, rates.enter u) +
      (∑ u ∈ S (t+1) \ S t, rates.leave u) = ∑ u ∈ S (t+1) \ S t, a.b u by
    rw [← sum_add_distrib]; exact sum_congr rfl fun u _ => rates.split u]
  omega

theorem moves_zero : moves a rates S 0 = ∑ u ∈ S 0, a.b u := by
  simp only [moves,range_zero,sum_empty,add_zero,← sum_add_distrib,rates.split]

theorem moves_mono (T : ℕ) (mono : Monotone S) :
    moves a rates S T = (∑ u ∈ S T, a.b u) ∧
      ∀ t < T, S t \ S (t+1) = ∅ := by
  refine ⟨?_,fun t _ => sdiff_eq_empty_iff_subset.mpr (mono (Nat.le_succ t))⟩
  induction T with
  | zero => exact moves_zero a rates S
  | succ t ih =>
    rw [moves_succ,ih,add_comm]
    exact sum_sdiff (mono (Nat.le_succ t))

theorem footprint_price (T : ℕ) : (∑ u ∈ footprint S T, a.b u) ≤ moves a rates S T := by
  induction T with
  | zero => exact (moves_zero a rates S).ge
  | succ t ih =>
    rw [moves_succ,footprint,← sum_sdiff (show footprint S t ⊆ footprint S t ∪ S (t+1)
      from subset_union_left) (f := a.b),add_comm]
    refine Nat.add_le_add ih (sum_le_sum_of_subset ?_)
    intro u hu
    obtain ⟨inU,out⟩ := mem_sdiff.mp hu
    exact mem_sdiff.mpr ⟨(mem_union.mp inU).resolve_left out,
      fun h => out (footprint_mem S (le_refl t) h)⟩

def prefixDemand : ℕ → Fin m → ℕ
  | 0 => 0
  | t+1 => prefixDemand t + z (t+1)

def physicalCost (T : ℕ) : ℚ :=
  moves a rates S T + ∑ t ∈ range T, (rent a (z (t+1)) (S (t+1)) : ℚ) / a.q

def movingOfflineCost (T : ℕ) := physicalCost a rates z S T

def pausedDemand (truncate : Bool) (t : ℕ) :=
  if truncate then clipped a (prefixDemand z t) else prefixDemand z t

def restoredGap (truncate : Bool) (f : ℕ → Flow) (t : ℕ) :=
  pausedGap a (pausedDemand a z truncate t) (S t) (f t) 0 +
    if truncate then (excess a (prefixDemand z t) (S t) : ℚ) / a.q else 0

theorem restoredGap_eq (truncate : Bool) (f : ℕ → Flow) (t : ℕ) :
    restoredGap a z S truncate f t = pausedGap a (prefixDemand z t) (S t) (f t) 0 := by
  cases truncate
  · simp [restoredGap,pausedDemand]
  · exact (r7_saturated_truncation_preserves_mincut_and_restores_paused_gap a _ _ _ _).2.2


theorem initial_price_div (R : Units) :
    (cost a (prefixDemand z 0) R : ℚ) / a.q = ((∑ u ∈ R, a.b u : ℕ) : ℚ) := by
  have hq : (a.q : ℚ) ≠ 0 := by exact_mod_cast a.positive.ne'
  simp [prefixDemand,cost,price,rent,← mul_sum,hq]

theorem prefix_cost_split (T : ℕ) (R : Units) :
    (cost a (prefixDemand z T) R : ℚ) / a.q =
    ((∑ u ∈ R, a.b u : ℕ) : ℚ) + ∑ t ∈ range T, (rent a (z (t+1)) R : ℚ) / a.q := by
  induction T with
  | zero => rw [initial_price_div]; simp
  | succ t ih => rw [prefixDemand,cost_add,Nat.cast_add,add_div,ih,sum_range_succ,add_assoc]

theorem footprint_lower (T : ℕ) :
    (cost a (prefixDemand z T) (footprint S T) : ℚ) / a.q ≤ movingOfflineCost a rates z S T := by
  rw [prefix_cost_split]
  refine add_le_add (by exact_mod_cast footprint_price a rates S T) (sum_le_sum ?_)
  intro t ht
  apply div_le_div_of_nonneg_right _ (by positivity)
  apply Nat.cast_le.mpr
  apply sum_le_sum
  intro e _
  by_cases h : a.C e ⊆ S (t+1)
  · simp [h,h.trans (footprint_mem S (Nat.succ_le_of_lt (mem_range.mp ht)))]
  · rw [ite_eq_right h]; split <;> simp

theorem physical_paused_bound (T : ℕ) (truncate : Bool) (φ : ℕ → Flow)
    (mono : Monotone S) (legal : ∀ t, IsIdeal a (S t))
    (feasible : ∀ t, IsValidFlow (cap a (pausedDemand a z truncate t)) (φ t))
    (R : ℕ → Units) (offline : ∀ t ≤ T, IsIdeal a (R t)) :
    (∀ t < T, S t \ S (t+1) = ∅) ∧ (∀ t, 0 ≤ restoredGap a z S truncate φ t) ∧
    physicalCost a rates z S T ≤ 2 * movingOfflineCost a rates z R T +
      restoredGap a z S truncate φ T +
      ∑ t ∈ range T, restoredGap a z S truncate φ (t+1) := by
  have valid (t : ℕ) : IsValidFlow (cap a (prefixDemand z t)) (φ t) := by
    have h := feasible t
    refine ⟨fun x y => (h.le x y).trans (Int.ofNat_le.mpr (cap_mono a ?_ x y)),
      h.skew,h.conservation⟩
    intro e; cases truncate <;> simp [pausedDemand,clipped]
  have start : 0 ≤ (flowVal (φ 0) : ℚ) / a.q := by
    apply div_nonneg _ (by positivity)
    suffices 0 ≤ flowVal (φ 0) by exact_mod_cast this
    unfold flowVal divAt
    apply sum_nonneg
    intro y _
    rw [(valid 0).skew]
    exact neg_nonneg.mpr ((valid 0).le y src |>.trans (by cases y <;> simp [cap]))
  have unionLegal (k : ℕ) (hk : k ≤ T) : IsIdeal a (footprint R k) := by
    induction k with
    | zero => exact offline 0 hk
    | succ k ih => exact ideal_union a (ih (by omega)) (offline _ hk)
  obtain ⟨gap,bound⟩ := r5_paused_primal_dual_gap a T S
    (fun U => ((∑ u ∈ U, a.b u : ℕ) : ℚ))
    (fun t U => (rent a (z t) U : ℚ) / a.q)
    (fun t U => (cost a (prefixDemand z t) U : ℚ) / a.q)
    (fun t => (flowVal (φ t) : ℚ) / a.q)
    _ (unionLegal T le_rfl) legal (initial_price_div a z)
    (by intro t U; rw [prefixDemand,cost_add,Nat.cast_add,add_div])
    (by intros; positivity) start
    (fun t U hu => by simpa only [zero_add] using paused_flow_lower_bound a (valid t) hu 0)
  simp only [restoredGap_eq,pausedGap,zero_add]
  refine ⟨(moves_mono a rates S T mono).2,gap,?_⟩
  rw [physicalCost,(moves_mono a rates S T mono).1]
  exact bound.trans (add_le_add_left (add_le_add_left
    (mul_le_mul_of_nonneg_left (footprint_lower a rates z R T) (by norm_num)) _) _)

/-- Only the actual prefixes through T need data or certificates. After T the
proof holds the last state fixed and extends the flow by the zero flow. -/
theorem r5_physical_paused_trajectory_bound (T : ℕ) (truncate : Bool) (φ : ℕ → Flow)
    (mono : ∀ t < T, S t ⊆ S (t+1)) (legal : ∀ t ≤ T, IsIdeal a (S t))
    (feasible : ∀ t ≤ T, IsValidFlow (cap a (pausedDemand a z truncate t)) (φ t))
    (R : ℕ → Units) (offline : ∀ t ≤ T, IsIdeal a (R t)) :
    (∀ t < T, S t \ S (t+1) = ∅) ∧ (∀ t ≤ T, 0 ≤ restoredGap a z S truncate φ t) ∧
    physicalCost a rates z S T ≤ 2 * movingOfflineCost a rates z R T +
      restoredGap a z S truncate φ T +
      ∑ t ∈ range T, restoredGap a z S truncate φ (t+1) := by
  let U := fun i => S (min i T)
  let ψ := fun i => if i ≤ T then φ i else 0
  have hu (i) (hi : i ≤ T) : U i = S i := by simp [U,min_eq_left hi]
  have monotone : Monotone U := by
    apply monotone_nat_of_le_succ
    intro i
    by_cases hi : i < T
    · rw [hu i hi.le,hu (i+1) hi]
      exact mono i hi
    · simp [U,min_eq_right (show T ≤ i by omega),min_eq_right (show T ≤ i+1 by omega)]
  have valid (i) : IsValidFlow (cap a (pausedDemand a z truncate i)) (ψ i) := by
    unfold ψ
    split
    · exact feasible i ‹_›
    · exact zero_flow _
  obtain ⟨_,gap,bound⟩ := physical_paused_bound a rates z U T truncate ψ monotone
    (fun _ => legal _ (min_le_right _ _)) valid R offline
  have restore (i) (hi : i ≤ T) :
      restoredGap a z U truncate ψ i = restoredGap a z S truncate φ i := by
    simp only [restoredGap,hu i hi,ψ,hi,ite_true]
  have movesEq : moves a rates U T = moves a rates S T := by
    unfold moves
    rw [hu 0 (Nat.zero_le _),hu T le_rfl]
    congr 2
    apply sum_congr rfl
    intro i hi
    rw [hu i (mem_range.mp hi).le,hu (i+1) (mem_range.mp hi)]
  have costEq : physicalCost a rates z U T = physicalCost a rates z S T := by
    rw [physicalCost,physicalCost,movesEq]
    congr 1
    exact sum_congr rfl fun i hi => by rw [hu (i+1) (mem_range.mp hi)]
  have summed := sum_congr (s₁ := range T) rfl fun i hi => restore (i+1) (mem_range.mp hi)
  rw [costEq,restore _ le_rfl,summed] at bound
  exact ⟨fun i hi => sdiff_eq_empty_iff_subset.mpr (mono i hi),
    fun i hi => (gap i).trans_eq (restore i hi),bound⟩

end Physical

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
    change _ = (cost a (initial a).D S : ℝ) / a.q + _
    rw [initial_D]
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

/-- β prices one inspected slot. α prices up to thirteen slots, absorbing the
explicit constant in the graph bound. Dense input overhead is priced separately. -/
def allCost (T : ℕ) (β preparation probe other : ℝ) :=
  actualCost a idx rs T + β * (runStream a idx (history a rs T)).work +
    preparation + probe + other

theorem r7_full_resource_ledger (T : ℕ) (R : Units) (hr : IsIdeal a R)
    (cert : ∀ i < T, Upper a (rs i)) (base : ∀ i < T, 0 ≤ (rs i).fee)
    (β α preparation probe other : ℝ) (nonneg : 0 ≤ β) (pricing : 13 * β ≤ α) :
    let C_input := preparation + β * (T * (1 + 5 * (m : ℝ)))
    allCost a idx rs T β preparation probe other ≤
      2 * comparator a rs T R + 2 * (∑ i ∈ range T, (rs i).error) +
      2 * T * m / (a.q : ℝ) + α * (a.q * (P a : ℝ) + 1) * G a idx +
      C_input + probe + other := by
  let s := runStream a idx (history a rs T)
  have hw : s.work ≤ 13 * ((a.q * P a + 1) * G a idx) + T * (1 + 5*m) := by
    have oh := (run_invariants a idx (history a rs T)).2.2.2.1
    rw [history_length] at oh
    exact Nat.add_le_add (graph_work_bound a idx _) oh.le
  have hw' : (s.work : ℝ) ≤ 13 * ((a.q * (P a : ℝ) + 1) * G a idx) + T * (1 + 5 * (m : ℝ)) :=
    by exact_mod_cast hw
  have g := mul_le_mul_of_nonneg_right pricing
    (show (0 : ℝ) ≤ (a.q * (P a : ℝ) + 1) * G a idx by positivity)
  have costed := mul_le_mul_of_nonneg_left hw' nonneg
  dsimp only [allCost]
  dsimp only [s] at costed
  linarith [surrogate_bound a idx rs T R hr cert base]

/-! ### Scheduled statistical probes (Volume III §§8.4, 9.9) -/

theorem sum_rounds (f : ℕ → ℝ) (T : ℕ) :
    ∑ t ∈ Icc 1 T, f t = ∑ i ∈ range T, f (i+1) := by
  rw [show Icc 1 T = Ico 1 (T+1) by ext; simp, sum_Ico_eq_sum_range]
  simp [add_comm]

theorem harmonic_verification_tail (T : ℕ) :
    ∑ t ∈ Icc 1 T, (1 : ℝ) / ((t : ℝ) * (t + 1)) ≤ 1 := by
  let g (i : ℕ) : ℝ := -(1 / ((i : ℝ) + 1))
  rw [sum_rounds]
  have h (i : ℕ) : (1 : ℝ) / ((↑(i+1 : ℕ) : ℝ) * (↑(i+1 : ℕ) + 1)) =
      g (i+1) - g i := by
    unfold g
    push_cast
    field_simp
    ring
  simp_rw [h]
  rw [sum_range_sub]
  unfold g
  have : (0 : ℝ) ≤ 1 / ((T : ℝ) + 1) := by positivity
  push_cast
  linarith

def third (x : ℝ) := x ^ ((1 : ℝ) / 3)

theorem third_pow {x : ℝ} (hx : 0 ≤ x) :
    third x ^ 3 = x ∧ third x ^ 2 = x ^ ((2 : ℝ)/3) := by
  unfold third
  constructor <;> rw [← Real.rpow_mul_natCast hx] <;> norm_num

theorem third_step (t : ℕ) :
    (↑(t+1 : ℕ) : ℝ) ^ (-(1 : ℝ)/3) ≤
      3 / 2 * ((↑(t+1 : ℕ) : ℝ) ^ ((2 : ℝ)/3) - (t : ℝ) ^ ((2 : ℝ)/3)) := by
  let x := third (↑(t+1 : ℕ))
  let y := third t
  have xp : 0 < x := by unfold x third; positivity
  have yp : 0 ≤ y := by unfold y third; positivity
  have le : y ≤ x := Real.rpow_le_rpow (by positivity) (by push_cast; linarith) (by norm_num)
  obtain ⟨hx,ex⟩ := third_pow (show 0 ≤ (↑(t+1 : ℕ) : ℝ) by positivity)
  obtain ⟨hy,ey⟩ := third_pow (show 0 ≤ (t : ℝ) by positivity)
  rw [neg_div,Real.rpow_neg (by positivity),← ex,← ey,← one_div]
  change 1 / x ≤ 3 / 2 * (x^2-y^2)
  rw [div_le_iff₀ xp]
  have h : x^3 - y^3 = 1 := by rw [show x^3 = _ from hx,show y^3 = _ from hy]; push_cast; ring
  linarith only [h,mul_nonneg (sq_nonneg (x-y)) (show 0 ≤ x + 2*y by positivity)]

theorem sum_negative_third (T : ℕ) :
    ∑ t ∈ Icc 1 T, (t : ℝ) ^ (-(1 : ℝ) / 3) ≤
      (3 / 2 : ℝ) * (T : ℝ) ^ ((2 : ℝ) / 3) := by
  rw [sum_rounds]
  have h := sum_le_sum (s := range T) fun i _ => third_step i
  rw [← mul_sum,sum_range_sub (fun i : ℕ => (i : ℝ) ^ ((2 : ℝ)/3))] at h
  simpa [Real.zero_rpow (show (2 : ℝ)/3 ≠ 0 by norm_num)] using h

structure ProbePlan (A : ℕ) where
  arms : 1 ≤ A
  δ : ℝ
  confidence : δ ∈ Set.Ioo 0 1
  price : Fin A → ℝ
  κ : Fin A → ℝ
  B : Fin A → ℝ
  χ₀ : ℝ
  χ : ℕ → ℝ
  prices : ∀ i, 0 ≤ price i
  sampling : ∀ i, 0 < κ i
  weights : ∀ i, 0 ≤ B i
  tail : 0 ≤ χ₀

variable {A : ℕ} (p : ProbePlan A)

def probes (i : Fin A) (t : ℕ) := ⌈p.κ i * (t : ℝ) ^ ((2 : ℝ)/3)⌉₊
def logBudget (T : ℕ) := Real.log ((A * (T : ℝ)) / p.δ)
def totalProbeCost (T : ℕ) := ∑ i, p.price i * (probes p i T : ℝ)
def probeSlope := ∑ i, p.price i * p.κ i
def errorSlope := ∑ i, p.B i / Real.sqrt (p.κ i)
def probeCap := probeSlope p / Real.sqrt (Real.log 2) + 3 * errorSlope p
def probeConstant := (∑ i, p.price i) + probeSlope p + 2 * p.χ₀

def ProbeCertificate (ε : ℕ → ℝ) (T : ℕ) := ∀ t ∈ Icc 1 T,
  ε t ≤ (∑ i, p.B i * Real.sqrt (logBudget p T / (probes p i t : ℝ))) + p.χ t ∧
  p.χ t ≤ p.χ₀ / ((t : ℝ) * (t + 1))

theorem probes_monotone (i : Fin A) : Monotone (probes p i) := by
  intro s t h
  exact Nat.ceil_mono (mul_le_mul_of_nonneg_left
    (Real.rpow_le_rpow (by positivity) (by exact_mod_cast h) (by norm_num)) (p.sampling i).le)

theorem probe_increments (T : ℕ) :
    ∑ i, ∑ t ∈ Icc 1 T, p.price i * ((probes p i t - probes p i (t-1) : ℕ) : ℝ) =
      totalProbeCost p T := by
  apply sum_congr rfl
  intro i _
  rw [sum_rounds,← mul_sum]
  simp only [Nat.add_sub_cancel,Nat.cast_sub (probes_monotone p i (Nat.le_succ _))]
  rw [sum_range_sub (fun t => (probes p i t : ℝ))]
  simp [probes,Real.zero_rpow (show (2 : ℝ)/3 ≠ 0 by norm_num)]

theorem probe_bill_bound (T : ℕ) :
    totalProbeCost p T ≤ probeSlope p * (T : ℝ) ^ ((2 : ℝ)/3) + ∑ i, p.price i := by
  unfold totalProbeCost probeSlope
  rw [sum_mul,← sum_add_distrib]
  apply sum_le_sum
  intro i _
  have h := mul_le_mul_of_nonneg_left (Nat.ceil_lt_add_one
    (mul_nonneg (p.sampling i).le (show 0 ≤ (T : ℝ) ^ ((2 : ℝ)/3) by positivity))).le
    (p.prices i)
  unfold probes
  linarith

theorem arm_error_bound (i : Fin A) (T t : ℕ) (ht : 0 < t) :
    p.B i * Real.sqrt (logBudget p T / (probes p i t : ℝ)) ≤
      p.B i / Real.sqrt (p.κ i) * Real.sqrt (logBudget p T) * (t : ℝ) ^ (-(1 : ℝ)/3) := by
  have hk := p.sampling i
  have ht' : 0 < (t : ℝ) := by exact_mod_cast ht
  have hN : p.κ i * (t : ℝ) ^ ((2 : ℝ)/3) ≤ (probes p i t : ℝ) := Nat.le_ceil _
  have hlog : 0 ≤ logBudget p T := by
    by_cases hz : T = 0
    · simp [logBudget,hz]
    apply Real.log_nonneg
    rw [le_div_iff₀ p.confidence.1,one_mul]
    exact p.confidence.2.le.trans (one_le_mul_of_one_le_of_one_le
      (by exact_mod_cast p.arms) (by exact_mod_cast Nat.one_le_iff_ne_zero.mpr hz))
  rw [Real.sqrt_div hlog]
  have h := div_le_div_of_nonneg_left (Real.sqrt_nonneg (logBudget p T))
    (Real.sqrt_pos.mpr (show 0 < p.κ i * (t : ℝ) ^ ((2 : ℝ)/3) by positivity))
    (Real.sqrt_le_sqrt hN)
  apply (mul_le_mul_of_nonneg_left h (p.weights i)).trans_eq
  rw [Real.sqrt_mul hk.le,← (third_pow ht'.le).2,Real.sqrt_sq
    (show 0 ≤ third t by unfold third; positivity),neg_div,Real.rpow_neg ht'.le]
  unfold third
  simp only [div_eq_mul_inv,mul_inv_rev]
  ring

theorem statistical_sum_bound (T : ℕ) (ε : ℕ → ℝ) (h : ProbeCertificate p ε T) :
    ∑ t ∈ Icc 1 T, ε t ≤ errorSlope p * Real.sqrt (logBudget p T) *
      (3 / 2 * (T : ℝ) ^ ((2 : ℝ)/3)) + p.χ₀ := by
  have he : 0 ≤ errorSlope p := sum_nonneg fun i _ => div_nonneg (p.weights i) (Real.sqrt_nonneg _)
  have hb := mul_le_mul_of_nonneg_left (harmonic_verification_tail T) p.tail
  rw [mul_one] at hb
  have ht := mul_le_mul_of_nonneg_left (sum_negative_third T)
    (show 0 ≤ errorSlope p * Real.sqrt (logBudget p T) by positivity)
  refine le_trans ?_ (add_le_add ht hb)
  rw [mul_sum,mul_sum,← sum_add_distrib]
  apply sum_le_sum
  intro t hmem
  obtain ⟨e,chi⟩ := h t hmem
  apply e.trans
  apply add_le_add
  · unfold errorSlope
    rw [sum_mul,sum_mul]
    exact sum_le_sum fun i _ => arm_error_bound p i T t (mem_Icc.mp hmem).1
  · rwa [mul_one_div]

theorem probe_scale (T : ℕ) :
    probeSlope p * (T : ℝ) ^ ((2 : ℝ)/3) ≤
    probeSlope p / Real.sqrt (Real.log 2) * (T : ℝ) ^ ((2 : ℝ)/3) *
      Real.sqrt (logBudget p T) + probeSlope p := by
  have hs : 0 ≤ probeSlope p := sum_nonneg fun i _ => mul_nonneg (p.prices i) (p.sampling i).le
  by_cases ht : 2 ≤ T
  · have hlog : Real.log 2 ≤ logBudget p T := by
      apply Real.log_le_log (by norm_num)
      rw [le_div_iff₀ p.confidence.1]
      have hA : (1 : ℝ) ≤ A := by exact_mod_cast p.arms
      have hT : (2 : ℝ) ≤ T := by exact_mod_cast ht
      nlinarith [p.confidence.2]
    have pos := Real.sqrt_pos.mpr (Real.log_pos (show (1 : ℝ) < 2 by norm_num))
    apply le_add_of_le_of_nonneg _ hs
    calc
      _ = probeSlope p / Real.sqrt (Real.log 2) * (T : ℝ) ^ ((2 : ℝ)/3) *
          Real.sqrt (Real.log 2) := by field_simp
      _ ≤ _ := mul_le_mul_of_nonneg_left (Real.sqrt_le_sqrt hlog) (by positivity)
  · have small : (T : ℝ) ^ ((2 : ℝ)/3) ≤ 1 := by
      simpa using Real.rpow_le_rpow (show (0 : ℝ) ≤ (T : ℝ) by positivity)
        (show (T : ℝ) ≤ 1 by exact_mod_cast show T ≤ 1 by omega)
        (show (0 : ℝ) ≤ 2/3 by norm_num)
    exact (mul_le_of_le_one_right hs small).trans (le_add_of_nonneg_left (by positivity))

theorem r7_sublinear_probe_and_stat_remainder (T : ℕ) (ε : ℕ → ℝ)
    (h : ProbeCertificate p ε T) :
    totalProbeCost p T + 2 * (∑ t ∈ Icc 1 T, ε t) ≤
      probeCap p * (T : ℝ) ^ ((2 : ℝ)/3) * Real.sqrt (logBudget p T) + probeConstant p := by
  unfold probeCap probeConstant
  linarith only [probe_bill_bound p T,probe_scale p T,statistical_sum_bound p T ε h]

theorem r7_full_resource_ledger_with_sublinear_probes (T : ℕ) (R : Units) (hr : IsIdeal a R)
    (cert : ∀ i < T, Upper a (rs i)) (base : ∀ i < T, 0 ≤ (rs i).fee)
    (stat : ProbeCertificate p (fun t => (rs (t-1)).error) T)
    (β α preparation other : ℝ) (nonneg : 0 ≤ β) (pricing : 13 * β ≤ α) :
    allCost a idx rs T β preparation (totalProbeCost p T) other ≤
      2 * comparator a rs T R + 2 * T * m / (a.q : ℝ) +
      α * (a.q * (P a : ℝ) + 1) * G a idx +
      (preparation + β * (T * (1 + 5 * (m : ℝ)))) +
      probeCap p * (T : ℝ) ^ ((2 : ℝ)/3) * Real.sqrt (logBudget p T) +
      probeConstant p + other := by
  have bound := r7_sublinear_probe_and_stat_remainder p T _ stat
  rw [sum_rounds] at bound
  simp only [Nat.add_sub_cancel] at bound
  have ledger := r7_full_resource_ledger a idx rs T R hr cert base β α preparation
    (totalProbeCost p T) other nonneg pricing
  dsimp only at ledger
  linarith only [ledger,bound]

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
  incDemands := Vector.ofFn fun u => (List.finRange m).filter fun e => decide (u ∈ a.C e)
  inc_exact := by simp
  inc_once := by
    intro u
    rw [Vector.get_ofFn]
    exact (List.nodup_finRange m).filter _
  rows := Vector.replicate _ (src :: snk :: ((List.finRange m).map dem ++ (List.finRange n).map unit))
  covers := by
    intro x _ _
    cases x <;> simp

/-- Count original directed arcs once, before adjoining residual reverses.
The fixed graph retains the m source arcs even at zero cumulative demand. -/
def M_g := ∑ v : V, ∑ u : V, if 0 < cap a (fun _ => 1) u v then 1 else 0

def sparseRow (v : V) : List V :=
  let nodes := src :: snk :: ((List.finRange m).map dem ++ (List.finRange n).map unit)
  (nodes.filter fun u => decide
    (0 < cap a (fun _ => 1) u v ∨ 0 < cap a (fun _ => 1) v u)).dedup

theorem sparseRow_iff (u v : V) : u ∈ sparseRow a v ↔
    0 < cap a (fun _ => 1) u v ∨ 0 < cap a (fun _ => 1) v u := by
  cases u <;> simp [sparseRow]

def sparseIndex : Index a where
  incDemands := (completeIndex a).incDemands
  inc_exact := (completeIndex a).inc_exact
  inc_once := (completeIndex a).inc_once
  rows := Vector.ofFn fun i => sparseRow a (Node.ofFin i)
  covers := by
    intro x y h
    rw [Vector.get_ofFn,Node.ofFin_toFin]
    exact (sparseRow_iff a _ _).mpr h

theorem sparse_index_size : residualSlots a (sparseIndex a) ≤ 2 * M_g a := by
  let w (u v : V) := if 0 < cap a (fun _ => 1) u v then 1 else 0
  have row (v : V) : ((sparseIndex a).adj v).length ≤ ∑ u, (w u v + w v u) := by
    have eq : (sparseIndex a).adj v = sparseRow a v := by
      simp [Index.adj,sparseIndex]
    have nd : (sparseRow a v).Nodup := List.nodup_dedup _
    rw [eq,← List.toFinset_card_of_nodup nd]
    have seteq : (sparseRow a v).toFinset = univ.filter (fun u =>
        0 < cap a (fun _ => 1) u v ∨ 0 < cap a (fun _ => 1) v u) := by
      ext; simp [sparseRow_iff]
    have ones (l : Finset V) : l.card = ∑ _x ∈ l, (1 : ℕ) := by simp
    rw [seteq,ones,sum_filter]
    apply sum_le_sum
    intro u _
    unfold w
    split_ifs <;> omega
  have h := sum_le_sum (s := univ) fun v _ => row v
  simp only [sum_add_distrib] at h
  have swap : (∑ v, ∑ u, w v u) = ∑ v, ∑ u, w u v := sum_comm
  rw [swap,← two_mul] at h
  exact h

theorem r3_edmonds_karp_poly_bound (D : Demand) :
    let idx := sparseIndex a
    let t := edmondsKarpMaxFlow a idx D
    let r := reverseSinkReachable a idx D t.flow
    IsValidFlow (cap a D) t.flow ∧ ¬ CanReachSnk (cap a D) t.flow src ∧
    (∀ g, IsValidFlow (cap a D) g → flowVal g ≤ flowVal t.flow) ∧
    GreatestCut (cap a D) r.seenᶜ ∧ GreatestIdeal a D (units r.seenᶜ) ∧
    (∀ R, GreatestIdeal a D R → R = units r.seenᶜ) ∧
    (∃ hits, EKTrace a idx D 0 t.flow t.augs hits ∧ ∀ u v, hits u v ≤ N m n / 2) ∧
    t.augs ≤ N m n * M_g a ∧
    t.work + r.work ≤ 90 * N m n * (M_g a)^2 + 2 := by
  let i := sparseIndex a
  obtain ⟨hf,hn,best,cut,hi,unique,trace,len,work⟩ := r3_edmonds_karp_indexed_bound a i D
  have size : residualSlots a i ≤ 2 * M_g a := sparse_index_size a
  refine ⟨hf,hn,best,cut,hi,unique,trace,len.trans ?_,?_⟩
  · exact (Nat.mul_le_mul_left _ size).trans (by
      rw [← mul_assoc]
      exact Nat.mul_le_mul_right _ (by omega))
  · have reverse := (search_spec _ _ snk (covers_residual a i hf)).2.2
    rw [← reverse_view] at reverse
    apply (Nat.add_le_add work reverse).trans
    change 21 * N m n * (residualSlots a i)^2 + 1 + (1 + 2 * residualSlots a i) ≤ _
    have sq := Nat.mul_le_mul_left (N m n) (Nat.mul_le_mul size size)
    have ng : 2 ≤ N m n := by unfold N; omega
    have ge := Nat.mul_le_mul_right ((M_g a)^2) ng
    have self : M_g a ≤ (M_g a)^2 := by nlinarith
    nlinarith only [sq,ge,self,size]

def singletonNet (b : ℕ) : Network 1 1 :=
  ⟨fun _ => b, fun _ => ∅, fun _ => {0}, 1, by decide⟩

set_option maxRecDepth 16384 in
set_option maxHeartbeats 3200000 in
theorem r3_bottleneck_witness :
    let b := singletonNet 1000000
    let t := edmondsKarpMaxFlow b (sparseIndex b) (fun _ => 1000000)
    t.augs = 1 ∧ flowVal t.flow = 1000000 := by
  decide +kernel

def tiedFlow : Node 1 1 → Node 1 1 → ℤ :=
  augmentAlongPath 0 src [dem 0,unit 0,snk]

def forwardSourceReachable (D : Demand) (f : Flow) :=
  (sourceBFS a idx D f).view.seen

theorem forward_iff {D : Demand} {f : Flow} (hf : IsValidFlow (cap a D) f) (x : V) :
    x ∈ forwardSourceReachable a idx D f ↔
      Reaches (fun u v => positive (cap a D) f v u) src x := by
  rw [forwardSourceReachable,source_view]
  exact (search_spec _ _ src (covers_forward a idx D hf)).1 x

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

def badStart : State 1 1 := initial (singletonNet 0)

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

