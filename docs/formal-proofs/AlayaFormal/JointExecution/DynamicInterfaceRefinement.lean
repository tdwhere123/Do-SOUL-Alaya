module

public import Mathlib.Algebra.Group.Fin.Basic
public import Mathlib.Data.Nat.Log
public import Mathlib.Data.Fintype.Pi
public import Mathlib.Tactic

@[expose] public section

/-!
# Dynamic interface refinement (Volume III §§4.1–4.2)

Block names are natural numbers. Equality of partitions means equality of their
fibers, so uniqueness does not depend on tie breaking or on fresh-name allocation.
The transition system uses finite-set dictionary and bucket operations as primitives.
The complexity statements count those operations, independently of their realization
by ordered maps, persistent vectors, or linked member lists.
-/

namespace AlayaFormal.JointExecution.DynamicInterface

open Finset
open scoped Classical BigOperators

noncomputable section

abbrev Cell (n m : Nat) := Fin n × Fin m
abbrev Key (n m : Nat) := Fin n × Option (Fin m)
abbrev Signature (m : Nat) (O : Type*) := O × (Fin m → Nat)

variable {n m : Nat} {O : Type*}

def fiber {X B : Type*} [Fintype X] (f : X → B) (b : B) : Finset X :=
  univ.filter fun x => f x = b

@[simp] theorem mem_fiber {X B : Type*} [Fintype X] {f : X → B} {b : B} {x : X} :
    x ∈ fiber f b ↔ f x = b := by simp [fiber]

def labels (b : Fin n → Nat) := univ.image b

structure State (n m : Nat) (O : Type*) where
  target : Cell n m → Fin n
  output : Fin n → O
  block : Fin n → Nat
  cachedO : Fin n → O
  cachedB : Cell n m → Nat
  pred : Fin n → Finset (Cell n m)
  queue : Finset (Key n m)
  ceiling : Nat
  bounded : ∀ x, block x ≤ ceiling

namespace State

variable (s : State n m O)

def sig (x : Fin n) : Signature m O := (s.cachedO x, fun a => s.cachedB (x,a))

def bucket (t : Nat) (z : Signature m O) : Finset (Fin n) :=
  (fiber s.block t).filter fun x => s.sig x = z

def keys (t : Nat) := (fiber s.block t).image s.sig

def dirty := (labels s.block).filter fun t => ∃ z ∈ s.keys t, ∃ w ∈ s.keys t, z ≠ w

/-- Off-queue coordinates are current. Queued values can already be current. -/
def Valid : Prop :=
  (∀ y e, e ∈ s.pred y ↔ s.target e = y) ∧
  (∀ x, (x, none) ∉ s.queue → s.cachedO x = s.output x) ∧
  ∀ e : Cell n m, (e.1, some e.2) ∉ s.queue → s.cachedB e = s.block (s.target e)

def initial (f : Cell n m → Fin n) (o : Fin n → O) (b : Fin n → Nat) : State n m O :=
  ⟨f, o, b, o, fun e => b (f e), fiber f, ∅, ∑ x, b x,
    fun x => Finset.single_le_sum (fun _ _ => Nat.zero_le _) (mem_univ x)⟩

theorem initial_valid (f : Cell n m → Fin n) (o : Fin n → O) (b : Fin n → Nat) :
    (initial f o b).Valid := ⟨fun _ _ => mem_fiber, fun _ _ => rfl, fun _ _ => rfl⟩

def writeOutput (x : Fin n) (v : O) : State n m O :=
  { s with output := Function.update s.output x v, queue := insert (x,none) s.queue }

def writeEdge (e : Cell n m) (v : Fin n) : State n m O :=
  { s with target := Function.update s.target e v
           pred := fun y => if v = y then insert e (s.pred y)
             else if s.target e = y then (s.pred y).erase e else s.pred y
           queue := insert (e.1,some e.2) s.queue }

theorem writeOutput_valid (h : s.Valid) (x : Fin n) (v : O) : (s.writeOutput x v).Valid := by
  obtain ⟨hp, ho, hb⟩ := h
  refine ⟨hp, ?_, ?_⟩
  · intro y hy
    simp [writeOutput] at hy
    simpa [writeOutput, Function.update, hy.1] using ho y hy.2
  · intro e he
    apply hb
    simpa [writeOutput] using he

theorem writeEdge_valid (h : s.Valid) (e : Cell n m) (v : Fin n) : (s.writeEdge e v).Valid := by
  obtain ⟨hp, ho, hb⟩ := h
  refine ⟨?_, ?_, ?_⟩
  · intro y i
    by_cases hi : i = e <;> by_cases hv : v = y <;> by_cases he : s.target e = y <;>
      simp_all [writeEdge, Function.update]
  · intro x hx
    apply ho
    simpa [writeEdge] using hx
  · rintro ⟨i,a⟩ hi
    simp [writeEdge] at hi
    have hd : (i,a) ≠ e := by rintro rfl; exact hi.1 rfl rfl
    simpa [writeEdge, Function.update, hd] using hb (i,a) hi.2

def pop (k : Key n m) : State n m O :=
  match k with
  | (x,none) => { s with cachedO := Function.update s.cachedO x (s.output x)
                         queue := s.queue.erase (x,none) }
  | (x,some a) => { s with cachedB := Function.update s.cachedB (x,a) (s.block (s.target (x,a)))
                           queue := s.queue.erase (x,some a) }

theorem pop_valid (h : s.Valid) (k : Key n m) : (s.pop k).Valid := by
  obtain ⟨hp, ho, hb⟩ := h
  obtain ⟨x, _ | a⟩ := k
  · refine ⟨hp, ?_, ?_⟩
    · intro y hy
      by_cases he : y = x
      · subst y; simp [pop]
      · simpa [pop, Function.update, he] using ho y (by simpa [pop, he] using hy)
    · intro e he
      apply hb
      simpa [pop] using he
  · refine ⟨hp, ?_, ?_⟩
    · intro y hy
      apply ho
      simpa [pop] using hy
    · rintro ⟨y,b⟩ hy
      by_cases he : (y,b) = (x,a)
      · obtain ⟨rfl,rfl⟩ := Prod.mk.inj he; simp [pop]
      · have hd : (y,some b) ≠ (x,some a) := by simpa using he
        simpa [pop, Function.update, he] using hb (y,b) (by simpa [pop, hd] using hy)

theorem quiescent_signature_current (h : s.Valid) (hq : s.queue = ∅) (x : Fin n) :
    s.sig x = (s.output x, fun a => s.block (s.target (x,a))) := by
  exact Prod.ext (h.2.1 x (by simp [hq])) (funext fun a => h.2.2 (x,a) (by simp [hq]))

/-- Choose any maximum, including either side of a tie. -/
structure Split (s : State n m O) where
  id : Nat
  keep : Signature m O
  dirty_id : id ∈ s.dirty
  present : keep ∈ s.keys id
  largest : ∀ z ∈ s.keys id, (s.bucket id z).card ≤ (s.bucket id keep).card

theorem dirty_intro {t : Nat} {x y : Fin n} (hx : s.block x = t) (hy : s.block y = t)
    (h : s.sig x ≠ s.sig y) : t ∈ s.dirty := mem_filter.mpr
  ⟨mem_image.mpr ⟨x,mem_univ _,hx⟩,s.sig x,mem_image.mpr ⟨x,mem_fiber.mpr hx,rfl⟩,
    s.sig y,mem_image.mpr ⟨y,mem_fiber.mpr hy,rfl⟩,h⟩

theorem chooseSplit {t : Nat} (h : t ∈ s.dirty) : ∃ p : Split s, p.id = t := by
  have hn : (s.keys t).Nonempty := by
    obtain ⟨z,hz,_⟩ := (mem_filter.mp h).2
    exact ⟨z,hz⟩
  obtain ⟨k,hk,hm⟩ := Finset.exists_max_image (s.keys t) (fun z => (s.bucket t z).card) hn
  exact ⟨⟨t,k,h,hk,hm⟩, rfl⟩

theorem key_of {x : Fin n} {t : Nat} (h : s.block x = t) : s.sig x ∈ s.keys t :=
  mem_image.mpr ⟨x, mem_fiber.mpr h, rfl⟩

theorem key_witness {z : Signature m O} {t : Nat} (h : z ∈ s.keys t) :
    ∃ x, s.block x = t ∧ s.sig x = z := by
  obtain ⟨x,hx,rfl⟩ := mem_image.mp h
  exact ⟨x,mem_fiber.mp hx,rfl⟩

/-- A fresh ID is chosen per nonretained key. The finite allocator below gives
distinct names by using one representative per realized signature. -/
def representative (t : Nat) (z : Signature m O) : Nat :=
  if h : (s.bucket t z).Nonempty then (Classical.choose h).val else n

theorem representative_le (t : Nat) (z : Signature m O) : s.representative t z ≤ n := by
  unfold representative
  split
  · exact (Fin.isLt _).le
  · rfl

theorem representative_inj (t : Nat) (x y : Fin n) (hx : s.block x = t) (hy : s.block y = t)
    (h : s.representative t (s.sig x) = s.representative t (s.sig y)) : s.sig x = s.sig y := by
  have hx' : (s.bucket t (s.sig x)).Nonempty := ⟨x,mem_filter.mpr ⟨mem_fiber.mpr hx,rfl⟩⟩
  have hy' : (s.bucket t (s.sig y)).Nonempty := ⟨y,mem_filter.mpr ⟨mem_fiber.mpr hy,rfl⟩⟩
  simp only [representative,dite_eq_left hx',dite_eq_left hy'] at h
  exact (mem_filter.mp (Classical.choose_spec hx')).2.symm.trans
    ((congrArg s.sig (Fin.ext h)).trans (mem_filter.mp (Classical.choose_spec hy')).2)

namespace Split
variable {s : State n m O} (p : Split s)

def moves (x : Fin n) : Prop := s.block x = p.id ∧ s.sig x ≠ p.keep

def renamed (x : Fin n) : Nat :=
  if p.moves x then s.ceiling + 1 + s.representative p.id (s.sig x) else s.block x

theorem fresh {x : Fin n} (h : p.moves x) (y : Fin n) : s.block y < p.renamed x := by
  have hy := s.bounded y
  simp only [renamed, ite_eq_left h]
  omega

theorem changed (x : Fin n) : p.renamed x ≠ s.block x ↔ p.moves x := by
  by_cases h : p.moves x
  · exact iff_of_true (ne_of_gt (p.fresh h x)) h
  · simp [renamed,h]

theorem same (x y : Fin n) : p.renamed x = p.renamed y ↔
    s.block x = s.block y ∧ (s.block x = p.id → s.sig x = s.sig y) := by
  by_cases hx : p.moves x <;> by_cases hy : p.moves y
  · simp only [renamed, ite_eq_left hx, ite_eq_left hy, Nat.add_left_cancel_iff]
    exact ⟨fun h => ⟨hx.1.trans hy.1.symm, fun _ => s.representative_inj p.id x y hx.1 hy.1 h⟩,
      fun h => congrArg (s.representative p.id) (h.2 hx.1)⟩
  · have hn := p.fresh hx y
    rw [show p.renamed y = s.block y by simp [renamed,hy]]
    constructor
    · omega
    · rintro ⟨hb,hs⟩
      exact (hy ⟨hb ▸ hx.1, (hs hx.1) ▸ hx.2⟩).elim
  · have hn := p.fresh hy x
    rw [show p.renamed x = s.block x by simp [renamed,hx]]
    constructor
    · omega
    · rintro ⟨hb,hs⟩
      have ht := hb.trans hy.1
      exact (hx ⟨ht, (hs ht).symm ▸ hy.2⟩).elim
  · simp only [renamed, ite_eq_right hx, ite_eq_right hy, iff_self_and]
    intro hb ht
    have h₁ : s.sig x = p.keep := by by_contra h; exact hx ⟨ht,h⟩
    have h₂ : s.sig y = p.keep := by by_contra h; exact hy ⟨hb ▸ ht,h⟩
    exact h₁.trans h₂.symm

/-- Enumerate nonretained keys, then their member lists; the retained member
list is never an input to either traversal. -/
def moved := ((s.keys p.id).erase p.keep).biUnion (s.bucket p.id)

@[simp] theorem mem_moved (x : Fin n) : x ∈ p.moved ↔ p.moves x := by
  constructor
  · intro hx
    obtain ⟨z,hz,hx⟩ := mem_biUnion.mp hx
    obtain ⟨hb,hs⟩ := mem_filter.mp hx
    exact ⟨mem_fiber.mp hb, hs ▸ (mem_erase.mp hz).1⟩
  · rintro ⟨ht,hk⟩
    exact mem_biUnion.mpr ⟨s.sig x,mem_erase.mpr ⟨hk,s.key_of ht⟩,
      mem_filter.mpr ⟨mem_fiber.mpr ht,rfl⟩⟩

def edgeKeys (es : Finset (Cell n m)) : Finset (Key n m) :=
  es.image fun e => (e.1,some e.2)

def incoming := p.moved.biUnion s.pred

def applySplit : State n m O :=
  { s with block := p.renamed, queue := s.queue ∪ edgeKeys p.incoming
           ceiling := s.ceiling + 1 + n
           bounded := fun x => by
             unfold renamed
             split
             · exact Nat.add_le_add_left (s.representative_le _ _) _
             · have h := s.bounded x; omega }

theorem apply_valid (h : s.Valid) : p.applySplit.Valid := by
  refine ⟨h.1, ?_, ?_⟩
  · intro x hx
    exact h.2.1 x (fun hm => hx (mem_union_left _ hm))
  · intro e he
    have ho := h.2.2 e (fun hm => he (mem_union_left _ hm))
    have hn : ¬ p.moves (s.target e) := by
      intro hm
      apply he
      exact mem_union_right _ (mem_image.mpr ⟨e, mem_biUnion.mpr
        ⟨s.target e,(p.mem_moved _).mpr hm,(h.1 _ _).mpr rfl⟩,rfl⟩)
    simpa [applySplit,renamed,hn] using ho

theorem labels_grow : labels s.block ⊂ labels p.renamed := by
  have keepWitness := s.key_witness p.present
  obtain ⟨r,hr,hk⟩ := keepWitness
  have hr' : ¬ p.moves r := fun h => h.2 hk
  refine Finset.ssubset_iff_subset_ne.mpr ⟨?_, ?_⟩
  · intro t ht
    obtain ⟨x,_,rfl⟩ := mem_image.mp ht
    by_cases hx : p.moves x
    · exact mem_image.mpr ⟨r,mem_univ _,by simp [renamed,hr',hr,hx.1]⟩
    · exact mem_image.mpr ⟨x,mem_univ _,by simp [renamed,hx]⟩
  · obtain ⟨z,hz,w,hw,hzw⟩ := (mem_filter.mp p.dirty_id).2
    have hh : ∃ k ∈ s.keys p.id, k ≠ p.keep := by
      by_cases h : z = p.keep
      · exact ⟨w,hw,fun he => hzw (h.trans he.symm)⟩
      · exact ⟨z,hz,h⟩
    obtain ⟨k,hh,hne⟩ := hh
    obtain ⟨x,hb,hs⟩ := s.key_witness hh
    have hm : p.moves x := ⟨hb,hs ▸ hne⟩
    intro he
    have hi : p.renamed x ∈ labels s.block := he ▸ mem_image.mpr ⟨x,mem_univ _,rfl⟩
    obtain ⟨y,_,hy⟩ := mem_image.mp hi
    exact (ne_of_lt (p.fresh hm y)) hy

end Split
end State


def Refines (fine coarse : Fin n → Nat) := ∀ ⦃x y⦄, fine x = fine y → coarse x = coarse y

def Stable (f : Cell n m → Fin n) (o : Fin n → O) (b : Fin n → Nat) :=
  ∀ ⦃x y⦄, b x = b y → o x = o y ∧ ∀ a, b (f (x,a)) = b (f (y,a))

def Coarsest (f : Cell n m → Fin n) (o : Fin n → O) (prev b : Fin n → Nat) :=
  Stable f o b ∧ Refines b prev ∧ ∀ q, Stable f o q → Refines q prev → Refines q b

theorem coarsest_unique {f : Cell n m → Fin n} {o : Fin n → O} {prev b c : Fin n → Nat}
    (hb : Coarsest f o prev b) (hc : Coarsest f o prev c) (x y : Fin n) :
    b x = b y ↔ c x = c y := ⟨fun h => hc.2.2 _ hb.1 hb.2.1 h, fun h => hb.2.2 _ hc.1 hc.2.1 h⟩

namespace State
variable (s : State n m O)

theorem stable_at_stop (h : s.Valid) (hq : s.queue = ∅) (hd : s.dirty = ∅) :
    Stable s.target s.output s.block := by
  intro x y hxy
  have hs : s.sig x = s.sig y := by
    by_contra hne
    have ht : s.block x ∈ s.dirty := mem_filter.mpr
      ⟨mem_image.mpr ⟨x,mem_univ _,rfl⟩,s.sig x,s.key_of rfl,s.sig y,s.key_of hxy.symm,hne⟩
    simp [hd] at ht
  rw [s.quiescent_signature_current h hq, s.quiescent_signature_current h hq] at hs
  exact ⟨congrArg Prod.fst hs, fun a => congrArg (fun z : Signature m O => z.2 a) hs⟩

theorem pop_tables (k : Key n m) : (s.pop k).target = s.target ∧ (s.pop k).output = s.output ∧
    (s.pop k).block = s.block ∧ (s.pop k).queue = s.queue.erase k := by
  obtain ⟨x,_ | a⟩ := k <;> exact ⟨rfl,rfl,rfl,rfl⟩

theorem labels_le (b : Fin n → Nat) : (labels b).card ≤ n :=
  Finset.card_image_le.trans (by simp)

/-- One fixed-version execution. External rewrites are complete before this relation starts. -/
inductive Run : State n m O → State n m O → Nat → Prop where
  | done (s : State n m O) : Run s s 0
  | drain {s t : State n m O} {j : Nat} (k) (hk : k ∈ s.queue) (tail : Run (s.pop k) t j) : Run s t j
  | split {s t : State n m O} {j : Nat} (barrier : s.queue = ∅) (p : Split s) (tail : Run p.applySplit t j) :
      Run s t (j+1)

theorem Run.split_count {s t : State n m O} {j} (run : Run s t j) :
    j + (labels s.block).card ≤ (labels t.block).card := by
  induction run with
  | done => simp
  | drain k _ _ ih => simpa [(pop_tables _ k).2.2.1] using ih
  | split _ p _ ih =>
    have hg := Finset.card_lt_card p.labels_grow
    change _ + (labels p.renamed).card ≤ _ at ih
    omega

theorem split_count_bound {s t : State n m O} {j} (hn : 0 < n) (r : Run s t j) : j ≤ n-1 := by
  have hx : s.block ⟨0,hn⟩ ∈ labels s.block := mem_image.mpr ⟨_,mem_univ _,rfl⟩
  have hpos := Finset.card_pos.mpr ⟨_,hx⟩
  have hb := labels_le t.block
  have hc := r.split_count
  omega

def rank := (n - (labels s.block).card) * (Fintype.card (Key n m) + 1) + s.queue.card


theorem rank_split (p : Split s) : p.applySplit.rank < s.rank := by
  have hg := Finset.card_lt_card p.labels_grow
  have hb := labels_le p.renamed
  have hlt : n - (labels p.renamed).card + 1 ≤ n - (labels s.block).card := by omega
  have hm := Nat.mul_le_mul_right (Fintype.card (Key n m) + 1) hlt
  have hcap := Finset.card_le_univ p.applySplit.queue
  simp only [rank,Split.applySplit] at *
  rw [Nat.add_mul] at hm
  omega

theorem rank_pop (k : Key n m) (hk : k ∈ s.queue) : (s.pop k).rank < s.rank := by
  simp only [rank,(s.pop_tables k).2.2.1,(s.pop_tables k).2.2.2]
  exact Nat.add_lt_add_left (Finset.card_erase_lt_of_mem hk) _


theorem barrier_terminates (s : State n m O) : ∃ t j, Run s t j ∧ t.queue = ∅ ∧ t.dirty = ∅ := by
  by_cases hq : s.queue = ∅
  · by_cases hd : s.dirty = ∅
    · exact ⟨s,0,.done s,hq,hd⟩
    · obtain ⟨i,hi⟩ := Finset.nonempty_iff_ne_empty.mpr hd
      obtain ⟨p,_⟩ := s.chooseSplit hi
      have hdec := s.rank_split p
      obtain ⟨t,j,hr,ht,hz⟩ := barrier_terminates p.applySplit
      exact ⟨t,j+1,.split hq p hr,ht,hz⟩
  · obtain ⟨k,hk⟩ := Finset.nonempty_iff_ne_empty.mpr hq
    have hdec := s.rank_pop k hk
    obtain ⟨t,j,hr,ht,hz⟩ := barrier_terminates (s.pop k)
    exact ⟨t,j,.drain k hk hr,ht,hz⟩
termination_by s.rank

theorem Run.fixed_tables {s t : State n m O} {j} (r : Run s t j) :
    t.target = s.target ∧ t.output = s.output := by
  induction r with
  | done => exact ⟨rfl,rfl⟩
  | drain k _ _ ih =>
    exact ⟨ih.1.trans (pop_tables _ k).1, ih.2.trans (pop_tables _ k).2.1⟩
  | split _ _ _ ih => exact ih

theorem Run.valid_end {s t : State n m O} {j} (r : Run s t j) (h : s.Valid) : t.Valid := by
  induction r with
  | done => exact h
  | drain k _ _ ih => exact ih (pop_valid _ h k)
  | split _ p _ ih => exact ih (p.apply_valid h)

theorem Run.refines_start {s t : State n m O} {j} (r : Run s t j) : Refines t.block s.block := by
  induction r with
  | done => exact fun ⦃_ _⦄ h => h
  | drain k _ _ ih => simpa [(pop_tables _ k).2.2.1] using ih
  | split _ p _ ih => exact fun ⦃_ _⦄ h => ((p.same _ _).mp (ih h)).1

theorem Run.protects {s t : State n m O} {j} (r : Run s t j) (h : s.Valid)
    (q : Fin n → Nat) (hs : Stable s.target s.output q) (hr : Refines q s.block) :
    Refines q t.block := by
  induction r with
  | done => exact hr
  | @drain u _ _ k _ _ ih =>
    have ht := pop_tables u k
    exact ih (pop_valid _ h k) (by simpa [ht.1,ht.2.1] using hs) (by simpa [ht.2.2.1] using hr)
  | @split s _ _ hq p _ ih =>
    apply ih (p.apply_valid h) hs
    intro x y hxy
    apply (p.same x y).mpr
    refine ⟨hr hxy, fun _ => ?_⟩
    rw [s.quiescent_signature_current h hq, s.quiescent_signature_current h hq]
    exact Prod.ext (hs hxy).1 (funext fun a => hr ((hs hxy).2 a))

theorem barrier_refinement_coarsest_above_previous {s t : State n m O} {j} (run : Run s t j)
    (h : s.Valid) (hq : t.queue = ∅) (hd : t.dirty = ∅) :
    Coarsest s.target s.output s.block t.block := by
  have st := t.stable_at_stop (run.valid_end h) hq hd
  rw [run.fixed_tables.1,run.fixed_tables.2] at st
  exact ⟨st,run.refines_start,fun q hs hr => run.protects h q hs hr⟩

end State

def size (b : Fin n → Nat) (x : Fin n) := (fiber b (b x)).card

def level (b : Fin n → Nat) (x : Fin n) := Nat.log 2 (size b x)

theorem size_pos (b : Fin n → Nat) (x : Fin n) : 0 < size b x :=
  Finset.card_pos.mpr ⟨x,mem_fiber.mpr rfl⟩

theorem size_le (b : Fin n → Nat) (x : Fin n) : size b x ≤ n := by
  simpa [size] using Finset.card_le_univ (fiber b (b x))

theorem level_le (b : Fin n → Nat) (x : Fin n) : level b x ≤ Nat.log 2 n :=
  Nat.log_mono_right (size_le b x)

theorem level_mono {b c : Fin n → Nat} (h : Refines b c) (x : Fin n) :
    level b x ≤ level c x :=
  Nat.log_mono_right (Finset.card_le_card fun _ hy => mem_fiber.mpr (h (mem_fiber.mp hy)))

namespace State.Split
variable {s : State n m O} (p : State.Split s)

theorem block_size_halves_on_id_change (x : Fin n) (hm : p.renamed x ≠ s.block x) :
    2 * size p.renamed x ≤ size s.block x := by
  have hx := (p.changed x).mp hm
  have hs : fiber p.renamed (p.renamed x) ⊆ s.bucket p.id (s.sig x) := by
    intro y hy
    obtain ⟨hb,hk⟩ := (p.same y x).mp (mem_fiber.mp hy)
    exact mem_filter.mpr ⟨mem_fiber.mpr (hb.trans hx.1),hk (hb.trans hx.1)⟩
  have hd : Disjoint (s.bucket p.id (s.sig x)) (s.bucket p.id p.keep) := by
    apply Finset.disjoint_left.mpr
    intro y hy hz
    exact hx.2 ((mem_filter.mp hy).2.symm.trans (mem_filter.mp hz).2)
  have hsub : s.bucket p.id (s.sig x) ∪ s.bucket p.id p.keep ⊆ fiber s.block (s.block x) := by
    intro y hy
    rw [hx.1]
    exact (mem_union.mp hy).elim (fun h => (mem_filter.mp h).1) (fun h => (mem_filter.mp h).1)
  have hsum := Finset.card_le_card hsub
  rw [Finset.card_union_of_disjoint hd] at hsum
  have ha := Finset.card_le_card hs
  have hl := p.largest _ (s.key_of hx.1)
  unfold size
  omega

def ticket (x : Fin n) := if x ∈ p.moved then 1 else 0

theorem level_drop (x : Fin n) :
    level p.renamed x + p.ticket x ≤ level s.block x := by
  by_cases hm : p.moves x
  · have hh := p.block_size_halves_on_id_change x ((p.changed x).mpr hm)
    have hlog := Nat.log_mono_right (b := 2) hh
    rw [Nat.mul_comm, Nat.log_mul_base (by decide) (Nat.ne_of_gt (size_pos p.renamed x))] at hlog
    simpa [level,ticket,hm] using hlog
  · simpa [ticket,hm] using level_mono (b := p.renamed) (c := s.block)
      (fun ⦃_ _⦄ h => ((p.same _ _).mp h).1) x

theorem metadata_paid : (s.keys p.id).card - 1 ≤ p.moved.card := by
  have sub : (s.keys p.id).erase p.keep ⊆ p.moved.image s.sig := by
    intro k hk
    obtain ⟨x,hx,hs⟩ := s.key_witness (mem_erase.mp hk).2
    exact mem_image.mpr ⟨x,(p.mem_moved x).mpr ⟨hx, hs ▸ (mem_erase.mp hk).1⟩,hs⟩
  have h := (Finset.card_le_card sub).trans Finset.card_image_le
  simpa [Finset.card_erase_of_mem p.present] using h

end State.Split

/-- Cellwise form of the weighted sum. It also exposes exactly which summand a
rewrite changes. -/
def statePotential (b : Fin n → Nat) := ∑ x, level b x
def edgePotential (b : Fin n → Nat) (f : Cell n m → Fin n) := ∑ e, level b (f e)
def potential (s : State n m O) := statePotential s.block + edgePotential s.block s.target
abbrev edges (n m : Nat) := Fintype.card (Cell n m)

theorem potential_weighted (s : State n m O) (h : s.Valid) :
    potential s = ∑ x, (1 + (s.pred x).card) * level s.block x := by
  have hf (x : Fin n) : s.pred x = fiber s.target x := by ext e; simp [h.1]
  have he : edgePotential s.block s.target =
      ∑ x, (s.pred x).card * level s.block x := by
    unfold edgePotential
    rw [← Finset.sum_fiberwise univ s.target (fun e => level s.block (s.target e))]
    apply sum_congr rfl
    intro x _
    rw [hf]
    calc
      _ = ∑ _e ∈ fiber s.target x, level s.block x := by
        apply sum_congr (by ext e; simp [fiber])
        intro e hh
        rw [show s.target e = x by simpa using hh]
      _ = _ := by simp
  simp [potential,statePotential,he,add_mul,Finset.sum_add_distrib]

theorem statePotential_le (b : Fin n → Nat) : statePotential b ≤ n * Nat.log 2 n := by
  simpa [statePotential] using sum_le_sum (s := (univ : Finset (Fin n)))
    (fun x _ => level_le b x)

theorem edgePotential_le (b : Fin n → Nat) (f : Cell n m → Fin n) :
    edgePotential b f ≤ edges n m * Nat.log 2 n := by
  simpa [edgePotential] using sum_le_sum (s := (univ : Finset (Cell n m)))
    (fun e _ => level_le b (f e))

theorem potential_bounds (s : State n m O) :
    0 ≤ potential s ∧ potential s ≤ (n + edges n m) * Nat.log 2 n := by
  refine ⟨Nat.zero_le _, ?_⟩
  simpa [potential,add_mul] using Nat.add_le_add (statePotential_le s.block) (edgePotential_le s.block s.target)

theorem edge_rewrite_exact (s : State n m O) (e : Cell n m) (v : Fin n) :
    edgePotential s.block (s.writeEdge e v).target + level s.block (s.target e) =
    edgePotential s.block s.target + level s.block v := by
  unfold edgePotential
  rw [← Finset.sum_erase_add univ _ (mem_univ e),
    ← Finset.sum_erase_add univ (fun i => level s.block (s.target i)) (mem_univ e)]
  have eqs : (∑ i ∈ univ.erase e, level s.block ((s.writeEdge e v).target i)) =
      ∑ i ∈ univ.erase e, level s.block (s.target i) := by
    apply sum_congr rfl
    intro i hi
    simp [State.writeEdge,Function.update,(mem_erase.mp hi).1]
  rw [eqs]
  simp [State.writeEdge,Nat.add_right_comm]

theorem edge_rewrite_potential_exact (s : State n m O) (e : Cell n m) (v : Fin n) :
    potential (s.writeEdge e v) + level s.block (s.target e) =
    potential s + level s.block v := by
  have h := edge_rewrite_exact s e v
  change statePotential s.block + edgePotential s.block (s.writeEdge e v).target + _ =
    statePotential s.block + edgePotential s.block s.target + _
  omega

theorem edge_rewrite_increase (s : State n m O) (e : Cell n m) (v : Fin n) :
    edgePotential s.block (s.writeEdge e v).target ≤ edgePotential s.block s.target + Nat.log 2 n := by
  have h := edge_rewrite_exact s e v
  have hh := level_le s.block v
  omega

theorem output_rewrite_exact (s : State n m O) (x : Fin n) (v : O) :
    potential (s.writeOutput x v) = potential s := rfl

namespace State.Split
variable {s : State n m O} (p : State.Split s)

theorem incoming_eq (h : s.Valid) :
    p.incoming = univ.filter fun e => s.target e ∈ p.moved := by
  ext e
  simp only [incoming,mem_biUnion,h.1,mem_filter,mem_univ,true_and]
  constructor
  · rintro ⟨y,hy,hey⟩; exact hey ▸ hy
  · intro he; exact ⟨_,he,rfl⟩

theorem incoming_weight (h : s.Valid) :
    p.incoming.card = ∑ x ∈ p.moved, (s.pred x).card := by
  have hh : ∀ x ∈ p.moved, ∀ y ∈ p.moved, x ≠ y → Disjoint (s.pred x) (s.pred y) := by
    intro x _ y _ hn
    exact Finset.disjoint_left.mpr fun e hx hy => hn (((h.1 x e).mp hx).symm.trans ((h.1 y e).mp hy))
  exact Finset.card_biUnion (fun x hx y hy hxy => hh x hx y hy hxy)

theorem stateCharge : statePotential p.renamed + p.moved.card ≤ statePotential s.block := by
  have hh := sum_le_sum (s := univ) (fun x _ => p.level_drop x)
  have hi : ∑ x, p.ticket x = p.moved.card := by
    simp [ticket]
    congr 1
    ext x
    simp
  simpa [statePotential,Finset.sum_add_distrib,hi] using hh

theorem edgeCharge (h : s.Valid) :
    edgePotential p.renamed s.target + p.incoming.card ≤ edgePotential s.block s.target := by
  have hh := sum_le_sum (s := univ) (fun e _ => p.level_drop (s.target e))
  have hi : ∑ e, p.ticket (s.target e) = p.incoming.card := by
    rw [p.incoming_eq h]
    simp [ticket]
  simpa [edgePotential,Finset.sum_add_distrib,hi] using hh

theorem weighted_refinement_potential_drop (h : s.Valid) :
    potential p.applySplit + (p.moved.card + p.incoming.card) ≤ potential s ∧
    p.moved.card + p.incoming.card = ∑ x ∈ p.moved, (1 + (s.pred x).card) := by
  constructor
  · have hs := p.stateCharge
    have he := p.edgeCharge h
    change statePotential p.renamed + edgePotential p.renamed s.target + _ ≤
      statePotential s.block + edgePotential s.block s.target
    omega
  · simp [p.incoming_weight h,Finset.sum_add_distrib]

theorem metadata_le : (s.keys p.id).card ≤ 2 * p.moved.card := by
  have hn : ∃ z ∈ s.keys p.id, z ≠ p.keep := by
    obtain ⟨z,hz,w,hw,hwz⟩ := (mem_filter.mp p.dirty_id).2
    by_cases he : z = p.keep
    · exact ⟨w,hw,fun hh => hwz (he.trans hh.symm)⟩
    · exact ⟨z,hz,he⟩
  obtain ⟨z,hz,hne⟩ := hn
  obtain ⟨x,hb,hs⟩ := s.key_witness hz
  have hm := Finset.card_pos.mpr ⟨x,(p.mem_moved x).mpr ⟨hb,hs ▸ hne⟩⟩
  have hh := p.metadata_paid
  omega
end State.Split

/-- Coarsening has a stable input and output at the same semantic version. The
migration receipt lists primitive operations charged separately by the caller. -/
inductive MigrationOp where
  | construct | verify | synchronize
  | relabel (state oldBlock newBlock : Nat)
  | installState (state : Nat) | installCell (source action : Nat)
  deriving DecidableEq

structure Coarsening (s : State n m O) where
  block : Fin n → Nat
  stopped : s.queue = ∅ ∧ s.dirty = ∅
  pureMerge : Refines s.block block
  checked : Stable s.target s.output block
  extraWork : List MigrationOp

def Coarsening.receipt {s : State n m O} (c : Coarsening s) : List MigrationOp :=
  ((univ : Finset (Fin n)).filter fun x => s.block x ≠ c.block x).toList.map
    (fun x => .relabel x.val (s.block x) (c.block x)) ++ c.extraWork

theorem Coarsening.changed_recorded {s : State n m O} (c : Coarsening s) (x : Fin n)
    (changed : s.block x ≠ c.block x) :
    .relabel x.val (s.block x) (c.block x) ∈ c.receipt := by
  apply List.mem_append_left
  exact List.mem_map.mpr ⟨x, by simpa using changed, rfl⟩

def Coarsening.finish {s : State n m O} (c : Coarsening s) :=
  State.initial s.target s.output c.block

/-- Full synchronization installs one state/bucket record per state and one cache/reverse-index
record per cell, in addition to the merge-specific construction and verification receipt. -/
def Coarsening.rebuildReceipt {s : State n m O} (c : Coarsening s) : List MigrationOp :=
  c.receipt ++ (univ : Finset (Fin n)).toList.map (fun x => .installState x.val) ++
    (univ : Finset (Cell n m)).toList.map (fun e => .installCell e.1.val e.2.val)

theorem Coarsening.rebuild_length {s : State n m O} (c : Coarsening s) :
    c.rebuildReceipt.length = c.receipt.length + n + edges n m := by simp [rebuildReceipt,Nat.add_assoc]

def Coarsening.credit {s : State n m O} (c : Coarsening s) := potential c.finish - potential s

theorem coarsening_jump {s : State n m O} (c : Coarsening s) :
    potential c.finish = potential s + c.credit := by
  have hs := sum_le_sum (s := univ) (fun x _ => level_mono c.pureMerge x)
  have he := sum_le_sum (s := univ) (fun e _ => level_mono c.pureMerge (s.target e))
  have hh : potential s ≤ potential c.finish := Nat.add_le_add hs he
  unfold Coarsening.credit
  omega

/-- Trace alphabet for maintenance. A split is guarded even in a stream with
rewrites. The correctness theorem uses a fixed-version run between rewrites. -/
inductive Action (s : State n m O) where
  | edge (e : Cell n m) (v : Fin n)
  | output (x : Fin n) (v : O)
  | pop (k : Key n m) (queued : k ∈ s.queue)
  | split (p : State.Split s) (empty : s.queue = ∅)
  | merge (c : Coarsening s)

namespace Action
variable {s : State n m O}

def next : Action s → State n m O
  | .edge e v => s.writeEdge e v
  | .output x v => s.writeOutput x v
  | .pop k _ => s.pop k
  | .split p _ => p.applySplit
  | .merge c => c.finish

theorem valid (a : Action s) (h : s.Valid) : a.next.Valid := by
  cases a with
  | edge e v => exact s.writeEdge_valid h e v
  | output x v => exact s.writeOutput_valid h x v
  | pop k _ => exact s.pop_valid h k
  | split p _ => exact p.apply_valid h
  | merge c => exact State.initial_valid _ _ _

def moves : Action s → Nat | .split p _ => p.moved.card | _ => 0
def visits : Action s → Nat | .split p _ => p.incoming.card | _ => 0
def metadata : Action s → Nat | .split p _ => (s.keys p.id).card | _ => 0
def rewrites : Action s → Nat | .edge .. => 1 | _ => 0
def outputs : Action s → Nat | .output .. => 1 | _ => 0
def edgePops : Action s → Nat | .pop (_,some _) _ => 1 | _ => 0
def obsPops : Action s → Nat | .pop (_,none) _ => 1 | _ => 0
def credit : Action s → Nat | .merge c => c.credit | _ => 0
def migration : Action s → Nat | .merge c => c.rebuildReceipt.length | _ => 0
def merges : Action s → Nat | .merge _ => 1 | _ => 0
def stateMove (x : Fin n) : Action s → Nat | .split p _ => p.ticket x | _ => 0
def edgeVisit (e : Cell n m) : Action s → Nat
  | .split p _ => if e ∈ p.incoming then 1 else 0
  | _ => 0

theorem split_debit (a : Action s) (h : s.Valid) :
    potential a.next + (a.moves + a.visits) ≤ potential s + (a.rewrites * Nat.log 2 n + a.credit) := by
  cases a with
  | split p _ => simpa [next,moves,visits,rewrites,credit] using (p.weighted_refinement_potential_drop h).1
  | edge e v =>
    simpa [next,moves,visits,rewrites,credit,potential,Nat.add_assoc,State.writeEdge] using
      Nat.add_le_add_left (edge_rewrite_increase s e v) (statePotential s.block)
  | output x v => simp [next,moves,visits,rewrites,credit,output_rewrite_exact]
  | pop k _ => simp [next,moves,visits,rewrites,credit,potential,(s.pop_tables k).1,(s.pop_tables k).2.2.1]
  | merge c => simp [next,moves,visits,rewrites,credit,coarsening_jump c]

end Action

inductive Stream : State n m O → State n m O → Type _ where
  | nil (s : State n m O) : Stream s s
  | cons {s t : State n m O} (a : Action s) (tail : Stream a.next t) : Stream s t

namespace Stream
variable {s t : State n m O}

def count (meter : {u : State n m O} → Action u → Nat) : {s t : State n m O} → Stream s t → Nat
  | _,_,.nil _ => 0
  | _,_,.cons a tail => meter a + count meter tail

/-- Telescoping finite, nonnegative instrumented steps. -/
theorem telescope (tr : Stream s t) (hv : s.Valid)
    (pot : State n m O → Nat) (debit supply : {u : State n m O} → Action u → Nat)
    (step : ∀ {u} (a : Action u), u.Valid → pot a.next + debit a ≤ pot u + supply a) :
    pot t + tr.count debit ≤ pot s + tr.count supply := by
  induction tr with
  | nil => simp [count]
  | cons a _ ih =>
    have h := step a hv
    have k := ih (a.valid hv)
    simp only [count]
    omega

theorem count_add (tr : Stream s t) (f g : {u : State n m O} → Action u → Nat) :
    tr.count (fun a => f a + g a) = tr.count f + tr.count g := by
  induction tr with
  | nil => rfl
  | cons _ _ ih => simp only [count,ih]; omega

theorem count_mul (tr : Stream s t) (f : {u : State n m O} → Action u → Nat) (k : Nat) :
    tr.count (fun a => f a * k) = tr.count f * k := by
  induction tr with
  | nil => simp [count]
  | cons _ _ ih => simp [count,ih,add_mul]

theorem coarsening_potential_ledger (tr : Stream s t) (hv : s.Valid) :
    tr.count Action.moves + tr.count Action.visits ≤
      (n + edges n m + tr.count Action.rewrites) * Nat.log 2 n + tr.count Action.credit := by
  have h := tr.telescope hv potential (fun a => a.moves + a.visits)
    (fun a => a.rewrites * Nat.log 2 n + a.credit) (fun a => a.split_debit)
  rw [count_add,count_add,count_mul] at h
  have hh := (potential_bounds s).2
  rw [Nat.add_mul (n + _) _]
  omega


theorem noMergeTel (tr : Stream s t) (hv : s.Valid) (hn : tr.count Action.merges = 0)
    (pot : State n m O → Nat) (debit supply : {u : State n m O} → Action u → Nat)
    (step : ∀ {u} (a : Action u), u.Valid → a.merges = 0 → pot a.next + debit a ≤ pot u + supply a) :
    pot t + tr.count debit ≤ pot s + tr.count supply := by
  induction tr with
  | nil => simp [count]
  | cons a _ ih =>
    obtain ⟨ha,ht⟩ := Nat.add_eq_zero_iff.mp hn
    have h := step a hv ha
    have k := ih (a.valid hv) ht
    simp only [count]
    omega

theorem count_zero (tr : Stream s t) : tr.count (fun _ => 0) = 0 := by
  induction tr <;> simp [count, *]

theorem count_mono (tr : Stream s t) (f g : {u : State n m O} → Action u → Nat)
    (h : ∀ {u} (a : Action u), f a ≤ g a) : tr.count f ≤ tr.count g := by
  induction tr with
  | nil => rfl
  | cons a _ ih => exact Nat.add_le_add (h a) ih

theorem state_lifetime (tr : Stream s t) (hv : s.Valid) (hm : tr.count Action.merges = 0) (x : Fin n) :
    tr.count (Action.stateMove x) ≤ Nat.log 2 n := by
  have hh := tr.noMergeTel hv hm (fun u => level u.block x) (Action.stateMove x) (fun _ => 0) (by
    intro u a _ h
    cases a with
    | split p _ => exact (p.level_drop x).trans (Nat.le_add_right _ _)
    | pop k _ => simp [Action.next,Action.stateMove,(u.pop_tables k).2.2.1]
    | merge _ => simp [Action.merges] at h
    | edge _ _ => rfl
    | output _ _ => rfl)
  rw [count_zero] at hh
  have hb := level_le s.block x
  omega

/-- The interval of one edge incarnation contains no rewrite of that cell.
Other cells may be overwritten arbitrarily during the interval. -/
def writesCell (e : Cell n m) {u : State n m O} : Action u → Nat
  | .edge i _ => if e = i then 1 else 0
  | _ => 0

theorem edge_incarnation_scan_bound (tr : Stream s t) (hv : s.Valid) (hm : tr.count Action.merges = 0)
    (e : Cell n m) (alive : tr.count (writesCell e) = 0) :
    tr.count (Action.edgeVisit e) ≤ Nat.log 2 n := by
  have per : ∀ {s t : State n m O} (r : Stream s t), s.Valid → r.count Action.merges = 0 →
      r.count (writesCell e) = 0 → ∀ x, s.target e = x →
      r.count (Action.edgeVisit e) = r.count (Action.stateMove x) := by
    intro u v r
    induction r with
    | nil => simp [count]
    | @cons u _ a tail ih =>
      intro h hm hw x hx
      obtain ⟨ha,ht⟩ := Nat.add_eq_zero_iff.mp hm
      obtain ⟨he,hr⟩ := Nat.add_eq_zero_iff.mp hw
      have stableTarget : a.next.target e = x := by
        cases a with
        | edge i v =>
          have hn : e ≠ i := by rintro rfl; simp [writesCell] at he
          simpa [Action.next,State.writeEdge,Function.update,hn] using hx
        | pop k _ => simpa [Action.next,(u.pop_tables k).1] using hx
        | output _ _ | split _ _ | merge _ => exact hx
      have hd : a.edgeVisit e = a.stateMove x := by
        cases a with
        | split p _ => simp [Action.edgeVisit,Action.stateMove,State.Split.ticket,p.incoming_eq h,hx]
        | edge _ _ | pop _ _ | output _ _ | merge _ => rfl
      simp only [count,hd,ih (a.valid h) ht hr x stableTarget]
  rw [per tr hv hm alive _ rfl]
  exact tr.state_lifetime hv hm _


/-- Each overwrite closes exactly one lifetime for its cell and opens its
successor. The initial generation exists even when the action count is zero
for that cell. -/
abbrev Incarnation (tr : Stream s t) := (e : Cell n m) × Fin (tr.count (writesCell e) + 1)

theorem incarnation_count (tr : Stream s t) :
    Fintype.card (Incarnation tr) = edges n m + tr.count Action.rewrites := by
  have hs : ∑ e, tr.count (writesCell e) = tr.count Action.rewrites := by
    induction tr with
    | nil => simp [count]
    | cons a tail ih =>
      simp only [count,Finset.sum_add_distrib,ih]
      congr 1
      cases a <;> simp [writesCell,Action.rewrites]
  simp [Incarnation,Fintype.card_sigma,Finset.sum_add_distrib,hs,Nat.add_comm]

theorem total_moves (tr : Stream s t) (hv : s.Valid) (hm : tr.count Action.merges = 0) :
    tr.count Action.moves ≤ n * Nat.log 2 n := by
  have hh := tr.noMergeTel hv hm (fun u => statePotential u.block) Action.moves (fun _ => 0) (by
    intro u a _ h
    cases a with
    | split p _ => simpa [Action.next,Action.moves,State.Split.applySplit] using p.stateCharge
    | pop k _ => simp [Action.next,Action.moves,(u.pop_tables k).2.2.1]
    | merge _ => simp [Action.merges] at h
    | edge _ _ => rfl
    | output _ _ => rfl)
  rw [count_zero] at hh
  have hb := statePotential_le s.block
  omega

theorem total_incoming (tr : Stream s t) (hv : s.Valid) (hm : tr.count Action.merges = 0) :
    tr.count Action.visits ≤ (edges n m + tr.count Action.rewrites) * Nat.log 2 n := by
  have hh := tr.noMergeTel hv hm (fun u => edgePotential u.block u.target) Action.visits
    (fun a => a.rewrites * Nat.log 2 n) (by
    intro u a h hn
    cases a with
    | split p _ => simpa [Action.next,Action.rewrites,Action.visits,State.Split.applySplit] using p.edgeCharge h
    | edge e v => simpa [Action.next,Action.rewrites,Action.visits,State.writeEdge] using edge_rewrite_increase u e v
    | pop k _ => simp [Action.next,Action.visits,Action.rewrites,(u.pop_tables k).1,(u.pop_tables k).2.2.1]
    | merge _ => simp [Action.merges] at hn
    | output _ _ => simp [Action.next,Action.visits,Action.rewrites,State.writeOutput])
  rw [count_mul] at hh
  have hb := edgePotential_le s.block s.target
  rw [Nat.add_mul]
  omega

end Stream

def pendingE (q : Finset (Key n m)) : Finset (Cell n m) :=
  univ.filter fun e => (e.1,some e.2) ∈ q
def pendingO (q : Finset (Key n m)) : Finset (Fin n) :=
  univ.filter fun x => (x,none) ∈ q

@[simp] theorem pendingE_obs (q : Finset (Key n m)) (x : Fin n) :
    pendingE (insert (x,none) q) = pendingE q := by ext; simp [pendingE]

@[simp] theorem pendingO_obs (q : Finset (Key n m)) (x : Fin n) :
    pendingO (insert (x,none) q) = insert x (pendingO q) := by ext; simp [pendingO]

@[simp] theorem pendingE_edge (q : Finset (Key n m)) (e : Cell n m) :
    pendingE (insert (e.1,some e.2) q) = insert e (pendingE q) := by
  ext i; simp [pendingE,Prod.ext_iff]

@[simp] theorem pendingO_edge (q : Finset (Key n m)) (e : Cell n m) :
    pendingO (insert (e.1,some e.2) q) = pendingO q := by ext; simp [pendingO]

@[simp] theorem pendingE_popO (q : Finset (Key n m)) (x : Fin n) :
    pendingE (q.erase (x,none)) = pendingE q := by ext; simp [pendingE]

@[simp] theorem pendingO_popO (q : Finset (Key n m)) (x : Fin n) :
    pendingO (q.erase (x,none)) = (pendingO q).erase x := by ext; simp [pendingO]

@[simp] theorem pendingE_popE (q : Finset (Key n m)) (e : Cell n m) :
    pendingE (q.erase (e.1,some e.2)) = (pendingE q).erase e := by
  ext i; simp [pendingE,Prod.ext_iff]

@[simp] theorem pendingO_popE (q : Finset (Key n m)) (e : Cell n m) :
    pendingO (q.erase (e.1,some e.2)) = pendingO q := by ext; simp [pendingO]

@[simp] theorem pendingE_keys (es : Finset (Cell n m)) : pendingE (State.Split.edgeKeys es) = es := by
  ext ⟨x,a⟩
  simp [pendingE,State.Split.edgeKeys]

@[simp] theorem pendingO_keys (es : Finset (Cell n m)) : pendingO (State.Split.edgeKeys es) = ∅ := by
  ext x
  simp [pendingO,State.Split.edgeKeys]

theorem queue_balance {s : State n m O} (a : Action s) :
    (pendingE a.next.queue).card + a.edgePops ≤ (pendingE s.queue).card + (a.rewrites + a.visits) ∧
    (pendingO a.next.queue).card + a.obsPops ≤ (pendingO s.queue).card + a.outputs := by
  cases a with
  | edge e v =>
    simpa [Action.next,State.writeEdge,Action.edgePops,Action.obsPops,Action.rewrites,Action.visits,
      Action.outputs] using Finset.card_insert_le e (pendingE s.queue)
  | output x v =>
    simpa [Action.next,State.writeOutput,Action.edgePops,Action.obsPops,Action.rewrites,Action.visits,
      Action.outputs] using Finset.card_insert_le x (pendingO s.queue)
  | pop k hk =>
    obtain ⟨x,_ | a⟩ := k
    · have hx : x ∈ pendingO s.queue := mem_filter.mpr ⟨mem_univ _,hk⟩
      simp [Action.next,State.pop,Action.edgePops,Action.obsPops,Action.rewrites,Action.visits,
        Action.outputs,Finset.card_erase_add_one hx]
    · have hx : (x,a) ∈ pendingE s.queue := mem_filter.mpr ⟨mem_univ _,hk⟩
      simp [Action.next,State.pop,Action.edgePops,Action.obsPops,Action.rewrites,Action.visits,
        Action.outputs,pendingE_popE s.queue (x,a), pendingO_popE s.queue (x,a),Finset.card_erase_add_one hx]
  | split p hq =>
    simp [Action.next,State.Split.applySplit,hq,Action.edgePops,Action.obsPops,Action.rewrites,
      Action.visits,Action.outputs,pendingE,pendingO,State.Split.edgeKeys]
  | merge c =>
    simp [Action.next,Coarsening.finish,State.initial,pendingE,pendingO,Action.edgePops,
      Action.obsPops,Action.rewrites,Action.visits,Action.outputs]

namespace Stream
variable {s t : State n m O}

theorem processed_events (tr : Stream s t) (hv : s.Valid) :
    tr.count Action.edgePops ≤ edges n m + tr.count Action.rewrites + tr.count Action.visits ∧
    tr.count Action.obsPops ≤ n + tr.count Action.outputs := by
  have he := tr.telescope hv (fun u => (pendingE u.queue).card) Action.edgePops
    (fun a => a.rewrites + a.visits) (fun a _ => (queue_balance a).1)
  have ho := tr.telescope hv (fun u => (pendingO u.queue).card) Action.obsPops
    Action.outputs (fun a _ => (queue_balance a).2)
  rw [count_add] at he
  have h₁ : (pendingE s.queue).card ≤ edges n m := Finset.card_le_univ _
  have h₂ : (pendingO s.queue).card ≤ n := by simpa using Finset.card_le_univ (pendingO s.queue)
  omega

theorem processed_edge_bound (tr : Stream s t) (hv : s.Valid) (hm : tr.count Action.merges = 0) :
    tr.count Action.edgePops ≤ (edges n m + tr.count Action.rewrites) * (1 + Nat.log 2 n) := by
  have h := (tr.processed_events hv).1
  have hh := tr.total_incoming hv hm
  rw [Nat.mul_add,Nat.mul_one]
  omega

theorem credit_zero (tr : Stream s t) (hv : s.Valid) (hm : tr.count Action.merges = 0) :
    tr.count Action.credit = 0 := by
  induction tr with
  | nil => rfl
  | cons a tail ih =>
    obtain ⟨ha,ht⟩ := Nat.add_eq_zero_iff.mp hm
    have hz : a.credit = 0 := by cases a <;> simp_all [Action.credit,Action.merges]
    simp [count,hz,ih (a.valid hv) ht]
end Stream


namespace Cycle

open scoped Fin.NatCast

variable {n : Nat} [NeZero n]

def successor (e : Cell n 1) : Fin n := e.1 + 1
def oneBlock (_ : Fin n) : Nat := 0

/-- One coalesced output coordinate per edited state, all against the original
zero-output cache and the unchanged single block. -/
def batch (xs : Finset (Fin n)) : State n 1 Bool :=
  { State.initial successor (fun _ => false) oneBlock with
    output := fun x => decide (x ∈ xs)
    queue := xs.image fun x => (x,none) }

theorem empty_batch : (batch ∅ : State n 1 Bool) = State.initial successor (fun _ => false) oneBlock := by
  simp [batch,State.initial]

theorem batch_insert (xs : Finset (Fin n)) (x : Fin n) :
    batch (insert x xs) = (batch xs).writeOutput x true := by
  have he : (fun y => decide (y ∈ insert x xs)) =
      Function.update (fun y => decide (y ∈ xs)) x true := by
    funext y
    by_cases h : y = x <;> simp [h,Function.update]
  simp only [batch,State.writeOutput,he,Finset.image_insert]

theorem batch_valid (xs : Finset (Fin n)) : (batch xs).Valid := by
  induction xs using Finset.induction_on with
  | empty => rw [empty_batch]; exact State.initial_valid _ _ _
  | insert x xs _ ih => rw [batch_insert]; exact State.writeOutput_valid _ ih _ _

def first : State n 1 Bool := (batch univ).pop (0,none)

theorem first_dirty (hn : 2 ≤ n) : 0 ∈ (first (n := n)).dirty := by
  let y : Fin n := ⟨1,by omega⟩
  have hy : y ≠ 0 := by intro h; have hh := congrArg Fin.val h; simp [y] at hh
  have hz : (first (n := n)).block (0 : Fin n) = 0 := rfl
  have hw : (first (n := n)).block y = 0 := rfl
  apply first.dirty_intro hz hw
  intro h
  have hh := congrArg Prod.fst h
  simp [first,State.pop,batch,State.sig,State.initial,Function.update,hy] at hh

theorem stable_separating_zero {b : Fin n → Nat} {o : Fin n → Bool}
    (hs : Stable successor o b) (sep : ∀ x, b x = b 0 → x = 0) : Function.Injective b := by
  have addNat : ∀ (k : Nat) (x y : Fin n), b x = b y → b (x + (k : Fin n)) = b (y + (k : Fin n)) := by
    intro k
    induction k with
    | zero => simp
    | succ k ih =>
      intro x y h
      have hnext := (hs (ih x y h)).2 (0 : Fin 1)
      simpa [successor,Nat.cast_succ,add_assoc] using hnext
  intro x y he
  have hz := addNat (-y).val x y he
  have hc : (((-y).val : Nat) : Fin n) = -y := by simp
  rw [hc,add_neg_cancel] at hz
  have heq := sep _ hz
  exact add_right_cancel (b := -y) (by simpa using heq.trans (add_neg_cancel y).symm)

theorem barrier_keeps_block {t : State n 1 Bool} {j}
    (r : State.Run (batch univ) t j) (q : t.queue = ∅) (d : t.dirty = ∅) :
    j = 0 ∧ ∀ x y, t.block x = t.block y := by
  have hs : Stable (batch (univ : Finset (Fin n))).target (batch univ).output oneBlock := by
    intro x y _
    simp [batch,State.initial,oneBlock]
  have hc := State.barrier_refinement_coarsest_above_previous r (batch_valid _) q d
  have hsame : ∀ x y, t.block x = t.block y := fun x y => hc.2.2 oneBlock hs
    (fun ⦃_ _⦄ _ => rfl) (x := x) (y := y) rfl
  have ht : labels t.block ⊆ {t.block 0} := by
    intro i hi
    obtain ⟨x,_,rfl⟩ := mem_image.mp hi
    exact mem_singleton.mpr (hsame x 0)
  have hl := Finset.card_le_card ht
  simp only [Finset.card_singleton] at hl
  have hpos : 0 < (labels (batch (univ : Finset (Fin n))).block).card :=
    Finset.card_pos.mpr ⟨_,mem_image.mpr ⟨0,mem_univ _,rfl⟩⟩
  have hh := r.split_count
  exact ⟨by omega,hsame⟩

/-- The first premature split already isolates zero. After this single breach,
even resuming the ordinary guarded algorithm forces all predecessor distinctions
around the cycle. This does not depend on the maximum-bucket tie at two states. -/
theorem c85a_unbarriered_false_refinement (hn : 2 ≤ n) :
    (∃ t j, State.Run (batch (univ : Finset (Fin n))) t j ∧ t.queue = ∅ ∧ t.dirty = ∅ ∧
      j = 0 ∧ ∀ x y, t.block x = t.block y) ∧
    (∃ (p : State.Split (first (n := n))) (t : State n 1 Bool) (j : Nat),
      (first (n := n)).queue ≠ ∅ ∧ State.Run p.applySplit t j ∧ t.queue = ∅ ∧ t.dirty = ∅ ∧
      Function.Injective t.block) := by
  constructor
  · obtain ⟨t,j,r,hq,hd⟩ := State.barrier_terminates (batch (univ : Finset (Fin n)))
    exact ⟨t,j,r,hq,hd,barrier_keeps_block r hq hd⟩
  · obtain ⟨p,hp⟩ := State.chooseSplit first (first_dirty hn)
    have hv : (first (n := n)).Valid := State.pop_valid _ (batch_valid _) _
    obtain ⟨t,j,r,hq,hd⟩ := State.barrier_terminates p.applySplit
    have hc := State.barrier_refinement_coarsest_above_previous r (p.apply_valid hv) hq hd
    let y : Fin n := ⟨1,by omega⟩
    have hy : y ≠ 0 := by intro h; have hh := congrArg Fin.val h; simp [y] at hh
    have hqne : (first (n := n)).queue ≠ ∅ := by
      apply Finset.nonempty_iff_ne_empty.mp
      exact ⟨(y,none),by simp [first,batch,State.pop,hy]⟩
    refine ⟨p,t,j,hqne,r,hq,hd,stable_separating_zero hc.1 ?_⟩
    intro x hx
    have hsig := ((p.same x 0).mp (hc.2.1 hx)).2 (by rw [hp]; rfl)
    by_contra h
    have hh := congrArg Prod.fst hsig
    simp [first,State.pop,batch,State.sig,State.initial,Function.update,h] at hh

end Cycle


theorem dirty_empty_of_uniform (s : State n m O)
    (h : ∀ x y, s.block x = s.block y → s.sig x = s.sig y) : s.dirty = ∅ := by
  apply Finset.eq_empty_iff_forall_notMem.mpr
  intro t ht
  obtain ⟨k,hk,w,hw,hn⟩ := (mem_filter.mp ht).2
  obtain ⟨x,hx,hs⟩ := s.key_witness hk
  obtain ⟨y,hy,hr⟩ := s.key_witness hw
  exact hn (hs.symm.trans ((h x y (hx.trans hy.symm)).trans hr))

theorem Coarsening.finish_stopped {s : State n m O} (c : Coarsening s) :
    c.finish.queue = ∅ ∧ c.finish.dirty = ∅ := by
  refine ⟨rfl,dirty_empty_of_uniform _ ?_⟩
  intro x y h
  exact Prod.ext (c.checked h).1 (funext fun a => (c.checked h).2 a)

namespace Example

def start : State 2 1 Bool := State.initial Cycle.successor (fun _ => false) Fin.val

def batchZero := (start.writeOutput 0 true).pop (0,none)
def batchOne := (batchZero.writeOutput 1 true).pop (1,none)

theorem batches_stopped : (batchZero.queue = ∅ ∧ batchZero.dirty = ∅) ∧
    (batchOne.queue = ∅ ∧ batchOne.dirty = ∅) := by
  have dz := dirty_empty_of_uniform batchZero (fun x y h => congrArg _ (Fin.ext (show x.val = y.val from h)))
  have do' := dirty_empty_of_uniform batchOne (fun x y h => congrArg _ (Fin.ext (show x.val = y.val from h)))
  exact ⟨⟨by simp [batchZero,State.pop,State.writeOutput,start,State.initial],dz⟩,
    ⟨by simp [batchOne,batchZero,State.pop,State.writeOutput,start,State.initial],do'⟩⟩

def merge : Coarsening batchOne where
  block := Cycle.oneBlock
  stopped := batches_stopped.2
  pureMerge := fun ⦃_ _⦄ _ => rfl
  checked := by
    intro x y _
    fin_cases x <;> fin_cases y <;> decide
  extraWork := [.construct,.verify,.synchronize]

def twoBatches : Stream start merge.finish :=
  .cons (.output 0 true) (.cons (.pop (0,none) (by simp [Action.next,State.writeOutput]))
    (.cons (.output 1 true) (.cons (.pop (1,none) (by simp [Action.next,State.writeOutput]))
    (.cons (.merge merge) (.nil _)))))

theorem singleton_size {b : Fin n → Nat} (hi : Function.Injective b) (x : Fin n) : size b x = 1 := by
  have he : fiber b (b x) = {x} := by ext y; simp [hi.eq_iff]
  simp [size,he]

theorem multi_batch_coarsening_witness :
    twoBatches.count Action.outputs = 2 ∧ twoBatches.count Action.obsPops = 2 ∧
    twoBatches.count Action.merges = 1 ∧ twoBatches.count Action.credit = 4 ∧
    twoBatches.count Action.migration = 8 ∧ potential batchOne = 0 ∧ potential merge.finish = 4 := by
  have hs (x : Fin 2) : level batchOne.block x = 0 := by
    rw [level,singleton_size (b := batchOne.block) (fun _ _ h => Fin.ext h)]
    decide
  have hc (x : Fin 2) : level merge.finish.block x = 1 := by
    change Nat.log 2 (size (fun _ : Fin 2 => 0) x) = 1
    simp [size,fiber]; decide
  have hz : potential batchOne = 0 := by simp [potential,statePotential,edgePotential,hs]
  have hp : potential merge.finish = 4 := by simp [potential,statePotential,edgePotential,hc]
  refine ⟨rfl,rfl,rfl,?_,?_,hz,hp⟩
  swap
  · simp only [twoBatches,Stream.count,Action.migration,Nat.zero_add,Nat.add_zero]
    change merge.rebuildReceipt.length = 8
    rw [merge.rebuild_length]
    have changed : ((univ : Finset (Fin 2)).filter fun x =>
        batchOne.block x ≠ merge.block x) = {1} := by
      ext x
      fin_cases x <;> decide
    rw [Coarsening.receipt, changed]
    simp [merge, edges]
  simp only [twoBatches,Stream.count,Action.credit,Nat.zero_add,Nat.add_zero]
  change potential merge.finish - potential batchOne = 4
  rw [hz,hp]

end Example

namespace State

@[simp] theorem mem_bucket (s : State n m O) (x : Fin n) (t : Nat) (z : Signature m O) :
    x ∈ s.bucket t z ↔ s.block x = t ∧ s.sig x = z := by simp [bucket]

theorem mem_keys_iff (s : State n m O) (t : Nat) (z : Signature m O) :
    z ∈ s.keys t ↔ (s.bucket t z).Nonempty := by
  constructor
  · intro h
    obtain ⟨x,hb,hs⟩ := s.key_witness h
    exact ⟨x,(s.mem_bucket _ _ _).mpr ⟨hb,hs⟩⟩
  · rintro ⟨x,hx⟩
    obtain ⟨hb,hs⟩ := (s.mem_bucket _ _ _).mp hx
    exact hs ▸ s.key_of hb

theorem mem_dirty_iff (s : State n m O) (t : Nat) : t ∈ s.dirty ↔ 1 < (s.keys t).card := by
  rw [dirty,mem_filter,Finset.one_lt_card]
  constructor
  · exact And.right
  · intro h
    obtain ⟨x,hx,y,hy,hn⟩ := h
    obtain ⟨u,hu,_⟩ := s.key_witness hx
    exact ⟨mem_image.mpr ⟨u,mem_univ _,hu⟩,x,hx,y,hy,hn⟩

theorem pop_other_sig (s : State n m O) (k : Key n m) (x : Fin n) (hne : x ≠ k.1) :
    (s.pop k).sig x = s.sig x := by
  obtain ⟨y,_ | a⟩ := k
  · simp [pop,sig,Function.update,show x ≠ y from hne]
  · refine Prod.ext ?_ ?_
    · rfl
    funext b
    simp [pop,sig,Function.update,show x ≠ y from hne]

/-- Materialized lookup tables. Their invariants say what is stored; all work
bounds are proved from transitions outside this record. -/
structure Directory (s : State n m O) where
  members : Nat → Signature m O → Finset (Fin n)
  headers : Nat → Finset (Signature m O)
  dirtyIds : Finset Nat
  sizes : Nat → Signature m O → Nat
  sizes_ok : ∀ t z, sizes t z = (members t z).card
  members_ok : ∀ t z, members t z = s.bucket t z
  headers_ok : ∀ t, headers t = s.keys t
  dirty_ok : dirtyIds = s.dirty

def Directory.load (s : State n m O) : Directory s :=
  ⟨s.bucket,s.keys,s.dirty,fun t z => (s.bucket t z).card,fun _ _ => rfl,fun _ _ => rfl,fun _ => rfl,rfl⟩

namespace Directory
variable {s : State n m O} (d : Directory s)

/-- An external rewrite only changes semantics, the reverse index and the queue. -/
def carry {v : State n m O} (hb : v.block = s.block) (hs : v.sig = s.sig) : Directory v :=
  ⟨d.members,d.headers,d.dirtyIds,d.sizes,d.sizes_ok,
   fun t z => by rw [d.members_ok]; simp [bucket,hb,hs],
   fun t => by rw [d.headers_ok]; simp [keys,hb,hs],
   by rw [d.dirty_ok]; ext t; simp [mem_dirty_iff,keys,hb,hs]⟩

/-- A coordinate pop removes one list node and reinserts it by its new signature.
Only its source block's header and dirty bit can change. -/
def popIndex (k : Key n m) : Directory (s.pop k) := by
  let x := k.1
  let t := s.block x
  let old := s.sig x
  let newKey := (s.pop k).sig x
  let row (i : Nat) (z : Signature m O) :=
    if i = t then
      let rest := if z = old then (d.members i z).erase x else d.members i z
      if z = newKey then insert x rest else rest
    else d.members i z
  have row_ok (i : Nat) (z : Signature m O) : row i z = (s.pop k).bucket i z := by
    ext y
    have hu : y ≠ x → (s.pop k).sig y = s.sig y := s.pop_other_sig k y
    dsimp only [row]
    split_ifs <;> simp only [mem_insert,mem_erase,d.members_ok,mem_bucket,(s.pop_tables k).2.2.1] <;>
      dsimp only [t,old,newKey] at * <;> grind
  have inOld : x ∈ d.members t old := by rw [d.members_ok,mem_bucket]; exact ⟨rfl,rfl⟩
  let sizes (i : Nat) (z : Signature m O) := if i = t then
      (d.sizes i z - (if z = old then 1 else 0)) + (if z = newKey then 1 else 0)
    else d.sizes i z
  have sizes_ok (i : Nat) (z : Signature m O) : sizes i z = (row i z).card := by
    by_cases hi : i = t
    · subst i
      let rest := if z = old then (d.members t z).erase x else d.members t z
      have hr : rest.card = d.sizes t z - (if z = old then 1 else 0) := by
        by_cases ho : z = old
        · subst z; simp [rest,d.sizes_ok,Finset.card_erase_of_mem inOld]
        · simp [rest,ho,d.sizes_ok]
      have hx : x ∉ rest := by
        by_cases ho : z = old
        · simp [rest,ho]
        · simp only [rest,ite_eq_right ho,d.members_ok,mem_bucket]
          exact fun h => ho h.2.symm
      simp only [sizes,row,↓reduceIte]
      change _ = (if z = newKey then insert x rest else rest).card
      rw [← hr]
      by_cases hn : z = newKey
      · simp only [ite_eq_left hn,Finset.card_insert_of_notMem hx]
      · simp only [ite_eq_right hn,Nat.add_zero]
    · simp [row,sizes,hi,d.sizes_ok]
  let heads := Function.update d.headers t
    (insert newKey (if 1 < d.sizes t old then d.headers t else (d.headers t).erase old))
  have remains : (1 < d.sizes t old) ↔ ((d.members t old).erase x).Nonempty := by
    rw [← Finset.card_pos,Finset.card_erase_of_mem inOld,d.sizes_ok]
    omega
  have heads_ok (i : Nat) : heads i = (s.pop k).keys i := by
    ext z
    rw [(s.pop k).mem_keys_iff,← row_ok]
    by_cases hi : i = t
    · subst i
      by_cases hn : z = newKey
      · subst z; simp [heads,row]
      · by_cases ho : z = old
        · subst z
          have hd : old ∈ d.headers t := by rw [d.headers_ok]; exact s.key_of rfl
          by_cases hr : ((d.members t old).erase x).Nonempty <;>
            simp [heads,row,hn,remains,hr,hd]
        · have hh : z ∈ d.headers t ↔ (d.members t z).Nonempty := by
            rw [d.headers_ok,d.members_ok,s.mem_keys_iff]
          by_cases hr : ((d.members t old).erase x).Nonempty <;> simp [heads,row,hn,ho,remains,hr,hh]
    · simp [heads,hi,row,d.headers_ok,d.members_ok,s.mem_keys_iff]
  refine ⟨row,heads,if 1 < (heads t).card then insert t d.dirtyIds else d.dirtyIds.erase t,
    sizes,sizes_ok,row_ok,heads_ok,?_⟩
  ext i
  rw [mem_dirty_iff,← heads_ok]
  by_cases hi : i = t
  · subst i; by_cases h : 1 < (heads t).card <;> simp [h]
  · have he : heads i = s.keys i := by simp [heads,hi,d.headers_ok]
    by_cases h : 1 < (heads t).card <;> simp [h,hi,he,d.dirty_ok,mem_dirty_iff]

/-- Build an inverse allocation dictionary by visiting each moved header once. -/
def groupHeaders {K : Type*} (name : K → Nat) : List K → (Nat → Finset K) × Nat
  | [] => (fun _ => ∅, 0)
  | z :: zs =>
    let tail := groupHeaders name zs
    (Function.update tail.1 (name z) (insert z (tail.1 (name z))), tail.2 + 1)

theorem groupHeaders_count {K : Type*} (name : K → Nat) (zs : List K) :
    (groupHeaders name zs).2 = zs.length := by
  induction zs with
  | nil => rfl
  | cons z zs ih => simp [groupHeaders, ih]

theorem mem_groupHeaders {K : Type*} (name : K → Nat) (zs : List K) (i : Nat) (z : K) :
    z ∈ (groupHeaders name zs).1 i ↔ z ∈ zs ∧ name z = i := by
  induction zs with
  | nil => simp [groupHeaders]
  | cons k ks ih =>
    change z ∈ Function.update (groupHeaders name ks).1 (name k)
      (insert k ((groupHeaders name ks).1 (name k))) i ↔ _
    by_cases h : i = name k
    · subst i
      simp only [Function.update_self,mem_insert,List.mem_cons,ih]
      aesop
    · simp [Function.update,h,ih]
      aesop

/-- Materialized member list head supplies one fresh name for a whole bucket. -/
def allocate (p : Split s) (z : Signature m O) :=
  s.ceiling + 1 + if h : (d.members p.id z).Nonempty then (Classical.choose h).val else n

theorem allocate_eq (p : Split s) (z : Signature m O) :
    d.allocate p z = s.ceiling + 1 + s.representative p.id z := by
  simp [allocate,representative,d.members_ok]

def splitIndex (p : Split s) : Directory p.applySplit × Nat := by
  let others := (d.headers p.id).erase p.keep
  let name := d.allocate p
  have fresh (z : Signature m O) (x : Fin n) : s.block x < name z := by
    have h := s.bounded x
    rw [show name z = _ from d.allocate_eq p z]
    omega
  have movedKey (z : Signature m O) : z ∈ others ↔ z ∈ s.keys p.id ∧ z ≠ p.keep := by
    simp [others,d.headers_ok,and_comm]
  let row (i : Nat) (z : Signature m O) :=
    if z ∈ others then Function.update (Function.update (fun j => d.members j z) p.id ∅)
      (name z) (d.members p.id z) i else d.members i z
  have row_ok (i : Nat) (z : Signature m O) : row i z = p.applySplit.bucket i z := by
    ext x
    rw [mem_bucket]
    change x ∈ row i z ↔ p.renamed x = i ∧ s.sig x = z
    have hr : p.renamed x = (if s.block x = p.id ∧ s.sig x ≠ p.keep then name (s.sig x) else s.block x) := by
      unfold Split.renamed
      by_cases hm : p.moves x
      · rw [ite_eq_left hm,ite_eq_left (show s.block x = p.id ∧ s.sig x ≠ p.keep from hm)]
        exact (d.allocate_eq _ _).symm
      · rw [ite_eq_right hm,ite_eq_right (show ¬(s.block x = p.id ∧ s.sig x ≠ p.keep) from hm)]
    have hm : s.block x = p.id → s.sig x ≠ p.keep → s.sig x ∈ others :=
      fun hb hn => (movedKey _).mpr ⟨s.key_of hb,hn⟩
    have hk : z ∈ others → z ≠ p.keep := fun h => ((movedKey _).mp h).2
    have hf := ne_of_lt (fresh z x)
    rw [hr]
    simp only [row,Function.update_apply]
    split_ifs <;> simp only [d.members_ok,mem_bucket,Finset.notMem_empty] <;> grind
  let grouped := groupHeaders name others.toList
  let heads := fun i => Function.update d.headers p.id {p.keep} i ∪ grouped.1 i
  have id_fresh (z : Signature m O) : p.id < name z := by
    obtain ⟨x,hx,_⟩ := s.key_witness p.present
    exact hx ▸ fresh z x
  have heads_ok (i : Nat) : heads i = p.applySplit.keys i := by
    ext z
    rw [p.applySplit.mem_keys_iff,← row_ok]
    have oldPresent (j : Nat) : z ∈ d.headers j ↔ (d.members j z).Nonempty := by
      rw [d.headers_ok,d.members_ok,s.mem_keys_iff]
    simp only [heads,grouped,mem_union,mem_groupHeaders,Finset.mem_toList]
    by_cases hk : z ∈ others
    · have hz := (movedKey z).mp hk
      have hp : (d.members p.id z).Nonempty := (oldPresent _).mp (d.headers_ok _ ▸ hz.1)
      by_cases hf : i = name z
      · subst i; simp [row,hk,hp]
      · by_cases ho : i = p.id
        · subst i; simp [row,hk,hf,Ne.symm hf,hz.2]
        · simp [row,hk,hf,Ne.symm hf,ho,oldPresent]
    · have ho : z ∈ d.headers p.id ↔ z = p.keep := by
        rw [d.headers_ok]
        constructor
        · intro h; by_contra hn; exact hk ((movedKey z).mpr ⟨h,hn⟩)
        · rintro rfl; exact p.present
      by_cases hi : i = p.id
      · subst i; simpa [row,hk,← oldPresent] using ho.symm
      · simp [row,hk,hi,oldPresent]
  let sizes (i : Nat) (z : Signature m O) :=
    if z ∈ others then Function.update (Function.update (fun j => d.sizes j z) p.id 0)
      (name z) (d.sizes p.id z) i else d.sizes i z
  have sizes_ok (i : Nat) (z : Signature m O) : sizes i z = (row i z).card := by
    simp only [sizes,row,Function.update_apply,d.sizes_ok]
    split_ifs <;> rfl
  refine (⟨row,heads,d.dirtyIds.erase p.id,sizes,sizes_ok,row_ok,heads_ok,?_⟩, grouped.2)
  ext i
  rw [mem_erase,d.dirty_ok,mem_dirty_iff,mem_dirty_iff,← heads_ok]
  have uniqueName {z w : Signature m O} (hz : z ∈ others) (hw : w ∈ others)
      (he : name z = name w) : z = w := by
    obtain ⟨x,hx,rfl⟩ := s.key_witness ((movedKey _).mp hz).1
    obtain ⟨y,hy,rfl⟩ := s.key_witness ((movedKey _).mp hw).1
    simp only [name,allocate_eq,Nat.add_left_cancel_iff] at he
    exact s.representative_inj _ x y hx hy he
  by_cases hi : i = p.id
  · subst i
    have he : (groupHeaders name others.toList).1 p.id = ∅ := by
      ext z
      simp [mem_groupHeaders,ne_of_gt (id_fresh z)]
    simp [heads,grouped,he]
  · by_cases alloc : ∃ z ∈ others, name z = i
    · obtain ⟨z,hz,rfl⟩ := alloc
      have oldEmpty : s.keys (name z) = ∅ := by
        apply eq_empty_iff_forall_notMem.mpr
        intro w hw
        obtain ⟨x,hx,_⟩ := s.key_witness hw
        exact (ne_of_lt (fresh z x)) hx
      have he : (groupHeaders name others.toList).1 (name z) = {z} := by
        ext w
        simp only [mem_groupHeaders,Finset.mem_toList,mem_singleton]
        exact ⟨fun h => uniqueName h.1 hz h.2,fun h => h.symm ▸ ⟨hz,rfl⟩⟩
      simp [heads,grouped,Function.update,hi,he,oldEmpty,d.headers_ok]
    · have he : (groupHeaders name others.toList).1 i = ∅ := by
        ext z
        simpa [mem_groupHeaders] using (show ¬ (z ∈ others ∧ name z = i) from fun h => alloc ⟨z,h⟩)
      simp [heads,grouped,Function.update,hi,he,d.headers_ok]


def writes (p : Split s) : List (Fin n × Nat) :=
  ((d.headers p.id).erase p.keep).toList.flatMap fun z =>
    let id := d.allocate p z
    (d.members p.id z).toList.map fun x => (x,id)

theorem writes_iff (p : Split s) (x : Fin n) (i : Nat) :
    (x,i) ∈ d.writes p ↔ p.moves x ∧ i = p.renamed x := by
  simp only [writes,List.mem_flatMap,Finset.mem_toList,List.mem_map]
  constructor
  · rintro ⟨z,hz,y,hy,he⟩
    obtain ⟨rfl,rfl⟩ := Prod.mk.inj he
    rw [d.members_ok,mem_bucket] at hy
    have hm : p.moves y := ⟨hy.1,fun h => (mem_erase.mp hz).1 (hy.2.symm.trans h)⟩
    exact ⟨hm,by simp [Split.renamed,hm,allocate_eq,hy.2]⟩
  · rintro ⟨hm,rfl⟩
    refine ⟨s.sig x,mem_erase.mpr ⟨hm.2,by rw [d.headers_ok]; exact s.key_of hm.1⟩,x,?_,?_⟩
    · rw [d.members_ok,mem_bucket]; exact ⟨hm.1,rfl⟩
    · simp [allocate_eq,Split.renamed,hm]

theorem writes_count (p : Split s) : (d.writes p).length = p.moved.card := by
  have hd : ∀ z ∈ (s.keys p.id).erase p.keep, ∀ k ∈ (s.keys p.id).erase p.keep, z ≠ k →
      Disjoint (s.bucket p.id z) (s.bucket p.id k) := by
    intro z _ k _ hn
    exact disjoint_left.mpr fun x hx hy => hn (((s.mem_bucket _ _ _).mp hx).2.symm.trans
      ((s.mem_bucket _ _ _).mp hy).2)
  simp [writes,d.headers_ok,d.members_ok,Split.moved,Finset.card_biUnion hd,List.length_flatMap]

def install (old : Fin n → Nat) (edits : List (Fin n × Nat)) : Fin n → Nat :=
  edits.foldr (fun e tail => Function.update tail e.1 e.2) old

theorem install_spec (old newB : Fin n → Nat) (edits : List (Fin n × Nat)) (x : Fin n)
    (ok : ∀ i, (x,i) ∈ edits → i = newB x) :
    install old edits x = if ∃ i, (x,i) ∈ edits then newB x else old x := by
  induction edits with
  | nil => simp [install]
  | cons e tail ih =>
    obtain ⟨y,j⟩ := e
    change Function.update (install old tail) y j x = _
    by_cases h : x = y
    · subst y
      have hh := ok j (by simp)
      simp [hh]
    · simp [Function.update,h,ih (fun i hi => ok i (List.mem_cons_of_mem _ hi))]

def installSplit (p : Split s) := install s.block (d.writes p)

theorem installSplit_eq (p : Split s) : d.installSplit p = p.renamed := by
  funext x
  rw [installSplit,install_spec s.block p.renamed _ x (fun i hi => ((d.writes_iff p x i).mp hi).2)]
  by_cases h : p.moves x
  · have hex : ∃ i, (x,i) ∈ d.writes p := ⟨_,(d.writes_iff p x _).mpr ⟨h,rfl⟩⟩
    simp [hex]
  · have hn : ¬ ∃ i, (x,i) ∈ d.writes p := fun ⟨i,hi⟩ => h (((d.writes_iff p x i).mp hi).1)
    simp [hn,Split.renamed,h]

/-- Incoming lists are read only after installation, once per moved member. -/
def wake (p : Split s) := ((d.headers p.id).erase p.keep).biUnion fun z =>
  (d.members p.id z).biUnion s.pred

theorem wake_eq (p : Split s) : d.wake p = p.incoming := by
  ext e
  simp only [wake,Split.incoming,Split.moved,mem_biUnion,d.headers_ok,d.members_ok]
  aesop

def splitState (p : Split s) : State n m O × (Nat × Nat) :=
  let edits := d.writes p
  let wakes := d.wake p
  let installed : State n m O :=
    { s with block := install s.block edits, queue := s.queue ∪ Split.edgeKeys wakes
             ceiling := s.ceiling + 1 + n
             bounded := fun x => by
               change d.installSplit p x ≤ _
               rw [installSplit_eq]; exact p.applySplit.bounded x }
  (installed, edits.length, wakes.card)

theorem splitState_eq (p : Split s) : (d.splitState p).1 = p.applySplit := by
  have writes : install s.block (d.writes p) = p.renamed := d.installSplit_eq p
  simp [splitState, writes, wake_eq, Split.applySplit]

/-- Each header contributes one stored-size read. The running winner carries its
size, so subsequent comparisons can reuse it. -/
def largestHeader {K : Type*} (f : K → Nat) (first : K) : (rest : List K) →
    {best : K × Nat // best.2 = f best.1 ∧ best.1 ∈ first :: rest ∧
      ∀ z ∈ first :: rest, f z ≤ best.2} × Nat
  | [] => (⟨(first,f first), by simp⟩, 1)
  | a :: rest =>
    let tail := largestHeader f a rest
    let score := f first
    if h : tail.1.val.2 ≤ score then
      (⟨(first,score), rfl, List.mem_cons_self .., by
        intro z hz
        rcases List.mem_cons.mp hz with rfl | hz
        · exact le_rfl
        · exact (tail.1.property.2.2 z hz).trans h⟩, tail.2 + 1)
    else
      (⟨tail.1.val, tail.1.property.1, List.mem_cons_of_mem _ tail.1.property.2.1, by
        intro z hz
        rcases List.mem_cons.mp hz with rfl | hz
        · exact le_of_lt (lt_of_not_ge h)
        · exact tail.1.property.2.2 z hz⟩, tail.2 + 1)

theorem largestHeader_count {K : Type*} (f : K → Nat) (a : K) (rest : List K) :
    (largestHeader f a rest).2 = (a :: rest).length := by
  induction rest generalizing a with
  | nil => rfl
  | cons k ks ih => simp only [largestHeader]; split <;> simp [ih]

def select (t : Nat) (ht : t ∈ d.dirtyIds) :
    {p : Split s // p.id = t} × Nat := by
  have dirty : t ∈ s.dirty := d.dirty_ok ▸ ht
  have nonempty : (d.headers t).Nonempty := by
    rw [← Finset.card_pos, d.headers_ok]
    exact Nat.zero_lt_of_lt ((s.mem_dirty_iff t).mp dirty)
  match h : (d.headers t).toList with
  | [] => exact False.elim (nonempty.ne_empty (by simpa using h))
  | k :: ks =>
    let picked := largestHeader (d.sizes t) k ks
    let winner := picked.1.val.1
    have present : winner ∈ d.headers t := Finset.mem_toList.mp (h ▸ picked.1.property.2.1)
    have maximal : ∀ z ∈ d.headers t, d.sizes t z ≤ d.sizes t winner := by
      intro z hz
      exact (picked.1.property.2.2 z (h ▸ Finset.mem_toList.mpr hz)).trans_eq picked.1.property.1
    exact (⟨⟨t,winner,dirty,d.headers_ok t ▸ present,by
      simpa only [d.headers_ok, d.sizes_ok, d.members_ok] using maximal⟩,rfl⟩,picked.2)

theorem select_count (t : Nat) (ht : t ∈ d.dirtyIds) :
    (d.select t ht).2 = (d.headers t).card := by
  have pos : 1 < (d.headers t).card := by
    rw [d.headers_ok]; exact (s.mem_dirty_iff t).mp (d.dirty_ok ▸ ht)
  unfold select
  split
  · rename_i h
    have hz := congrArg List.length h
    simp only [Finset.length_toList, List.length_nil] at hz
    omega
  · rename_i k ks h
    change (largestHeader (d.sizes t) k ks).2 = _
    rw [largestHeader_count, ← h, Finset.length_toList]

theorem splitIndex_count (p : Split s) :
    (d.splitIndex p).2 = ((d.headers p.id).erase p.keep).card := by
  change (groupHeaders _ _).2 = _
  rw [groupHeaders_count, Finset.length_toList]

end Directory
end State

/-- Operational state with materialized headers, member lists and dirty set. -/
structure Alg_BarrierRefine (n m : Nat) (O : Type*) where
  state : State n m O
  directory : State.Directory state

/-- A split request names only a dirty block. The indexed machine chooses which
bucket retains the old ID, installs the writes, and queues its incoming edges. -/
inductive Command {s : State n m O} (d : State.Directory s) where
  | edge (e : Cell n m) (v : Fin n)
  | output (x : Fin n) (v : O)
  | pop (k : Key n m) (queued : k ∈ s.queue)
  | split (t : Nat) (dirty : t ∈ d.dirtyIds) (barrier : s.queue = ∅)
  | merge (c : Coarsening s)

structure StepWork where
  selected : Nat := 0
  grouped : Nat := 0
  written : Nat := 0
  woken : Nat := 0
  other : Nat := 0

def StepWork.total (w : StepWork) := w.selected + w.grouped + w.written + w.woken + w.other

structure StepResult (s : State n m O) where
  action : Action s
  installed : State n m O
  projects : installed = action.next
  directory : State.Directory installed
  work : StepWork

def Alg_BarrierRefine.step (machine : Alg_BarrierRefine n m O) :
    Command machine.directory → StepResult machine.state
  | .edge e v => ⟨.edge e v, _, rfl, machine.directory.carry rfl rfl, {other := 1}⟩
  | .output x v => ⟨.output x v, _, rfl, machine.directory.carry rfl rfl, {other := 1}⟩
  | .pop k hk => ⟨.pop k hk, _, rfl, machine.directory.popIndex k, {other := 1}⟩
  | .merge c => ⟨.merge c, _, rfl, State.Directory.load c.finish, {}⟩
  | .split t ht barrier =>
    let d := machine.directory
    let chosen := d.select t ht
    let p := chosen.1.val
    let groups := d.splitIndex p
    let installed := d.splitState p
    ⟨.split p barrier, installed.1, d.splitState_eq p,
      Eq.mpr (congrArg State.Directory (d.splitState_eq p)) groups.1,
      ⟨chosen.2, groups.2, installed.2.1, installed.2.2, 0⟩⟩

def StepResult.prepend {s t : State n m O} (result : StepResult s)
    (tail : Stream result.installed t) : Stream s t :=
  .cons result.action (result.projects ▸ tail)

theorem StepResult.count_prepend {s t : State n m O} (result : StepResult s)
    (tail : Stream result.installed t) (f : {u : State n m O} → Action u → Nat) :
    (result.prepend tail).count f = f result.action + tail.count f := by
  cases result with
  | mk a u eq dir w => subst u; rfl

def Action.stepBudget {s : State n m O} (a : Action s) :=
  a.rewrites + a.outputs + a.edgePops + a.obsPops + a.moves * 4 + a.visits

theorem indexed_step_projects (machine : Alg_BarrierRefine n m O) (cmd : Command machine.directory) :
    (machine.step cmd).work.total ≤ (machine.step cmd).action.stepBudget := by
  cases cmd with
  | edge | output | merge => rfl
  | pop k _ => obtain ⟨x, _ | a⟩ := k <;> rfl
  | split t ht hq =>
    let d := machine.directory
    let p := (d.select t ht).1.val
    have hid : p.id = t := (d.select t ht).1.property
    change (d.select t ht).2 + (d.splitIndex p).2 + (d.writes p).length + (d.wake p).card + 0 ≤
      0 + 0 + 0 + 0 + p.moved.card * 4 + p.incoming.card
    rw [d.select_count, d.splitIndex_count, d.writes_count, d.wake_eq, ← hid, d.headers_ok]
    rw [Finset.card_erase_of_mem p.present]
    have selected := p.metadata_le
    have grouped := p.metadata_paid
    omega

inductive IndexedTrace : {s : State n m O} → State.Directory s → State n m O → Type _ where
  | done {s} (d : State.Directory s) : IndexedTrace d s
  | cons {s t} {d : State.Directory s} (cmd : Command d)
      (tail : IndexedTrace ((Alg_BarrierRefine.mk s d).step cmd).directory t) : IndexedTrace d t

namespace IndexedTrace

variable {s t : State n m O} {d : State.Directory s}

def stream : {s t : State n m O} → {d : State.Directory s} → IndexedTrace d t → Stream s t
  | _, _, _, .done _ => .nil _
  | _, _, _, .cons cmd tail => ((Alg_BarrierRefine.mk _ _).step cmd).prepend (stream tail)

def work : {s t : State n m O} → {d : State.Directory s} → IndexedTrace d t → Nat
  | _, _, _, .done _ => 0
  | _, _, _, .cons cmd tail => ((Alg_BarrierRefine.mk _ _).step cmd).work.total + work tail

def finish : {s t : State n m O} → {d : State.Directory s} → IndexedTrace d t → State.Directory t
  | _, _, _, .done d => d
  | _, _, _, .cons _ tail => finish tail

theorem count_cons {s t : State n m O} {d : State.Directory s} (cmd : Command d)
    (tail : IndexedTrace ((Alg_BarrierRefine.mk s d).step cmd).directory t)
    (f : {u : State n m O} → Action u → Nat) :
    (.cons cmd tail : IndexedTrace d t).stream.count f =
      f ((Alg_BarrierRefine.mk s d).step cmd).action + tail.stream.count f :=
  StepResult.count_prepend _ _ _

theorem work_bound (run : IndexedTrace d t) : run.work ≤ run.stream.count Action.stepBudget := by
  induction run with
  | done => rfl
  | @cons s t d cmd tail ih =>
    rw [count_cons]
    exact Nat.add_le_add (indexed_step_projects ⟨s,d⟩ cmd) ih

end IndexedTrace

namespace Stream

variable {s t : State n m O} {d : State.Directory s}

/-- The selection scan visits at most two headers per moved state. Each moved
header is grouped once and each moved state receives one ID write. -/
theorem lifecycle_total_work (run : IndexedTrace d t) (hv : s.Valid) (input : Nat) :
    n + edges n m + run.work + run.stream.count Action.migration + input ≤
      4 * ((n + edges n m + run.stream.count Action.rewrites) * (1 + Nat.log 2 n) +
      run.stream.count Action.outputs + run.stream.count Action.credit) +
      run.stream.count Action.migration + input := by
  have budget := run.work_bound
  have expanded (tr : Stream s t) : tr.count Action.stepBudget =
      tr.count Action.rewrites + tr.count Action.outputs + tr.count Action.edgePops +
      tr.count Action.obsPops + tr.count Action.moves * 4 + tr.count Action.visits := by
    change tr.count (fun a => a.rewrites + a.outputs + a.edgePops + a.obsPops +
      a.moves * 4 + a.visits) = _
    simp only [count_add, count_mul]
  rw [expanded] at budget
  have ledger := run.stream.coarsening_potential_ledger hv
  obtain ⟨pops,obs⟩ := run.stream.processed_events hv
  rw [Nat.mul_add (n + edges n m + run.stream.count Action.rewrites), Nat.mul_one]
  omega

theorem dynamic_refinement_total_work (run : IndexedTrace d t) (hv : s.Valid)
    (hm : run.stream.count Action.merges = 0) :
    n + edges n m + run.work ≤ 4 * ((n + edges n m + run.stream.count Action.rewrites) *
      (1 + Nat.log 2 n) + run.stream.count Action.outputs) := by
  have h := lifecycle_total_work run hv 0
  simpa [run.stream.credit_zero hv hm] using h

end Stream


/-- Drain pending keys first. At a barrier, pass the dirty ID to the actual
selection fold. The returned stream therefore follows its concrete tie choices. -/
theorem indexed_settle (s : State n m O) (d : State.Directory s) :
    ∃ (t : State n m O) (run : IndexedTrace d t) (j : Nat),
      State.Run s t j ∧ t.queue = ∅ ∧ t.dirty = ∅ ∧
      run.stream.count Action.merges = 0 ∧ run.stream.count Action.rewrites = 0 ∧
      run.stream.count Action.outputs = 0 := by
  by_cases hq : s.queue = ∅
  · by_cases hd : d.dirtyIds = ∅
    · exact ⟨s,.done d,0,.done s,hq,d.dirty_ok.symm.trans hd,rfl,rfl,rfl⟩
    · obtain ⟨id, ht⟩ := Finset.nonempty_iff_ne_empty.mpr hd
      let cmd := Command.split id ht hq
      let res := (Alg_BarrierRefine.mk s d).step cmd
      let p := (d.select id ht).1.val
      have decrease : res.installed.rank < s.rank := by rw [res.projects]; exact s.rank_split p
      obtain ⟨t,tail,j,hr,stop,clean,hm,he,ho⟩ := indexed_settle res.installed res.directory
      have validTail : State.Run p.applySplit t j := by
        have eq : res.installed = p.applySplit := res.projects
        rw [← eq]; exact hr
      refine ⟨t,.cons cmd tail,j+1,.split hq p validTail,stop,clean,?_,?_,?_⟩ <;>
        rw [IndexedTrace.count_cons] <;> simp only [hm,he,ho,Nat.add_zero] <;> rfl
  · obtain ⟨k,hk⟩ := Finset.nonempty_iff_ne_empty.mpr hq
    let cmd : Command d := .pop k hk
    let res := (Alg_BarrierRefine.mk s d).step cmd
    have decrease : res.installed.rank < s.rank := s.rank_pop k hk
    obtain ⟨t,tail,j,hr,stop,clean,hm,he,ho⟩ := indexed_settle res.installed res.directory
    refine ⟨t,.cons cmd tail,j,.drain k hk hr,stop,clean,?_,?_,?_⟩ <;>
      rw [IndexedTrace.count_cons] <;> simp only [hm,he,ho,Nat.add_zero] <;> rfl
termination_by s.rank

theorem indexed_barrier_result (machine : Alg_BarrierRefine n m O) (h : machine.state.Valid)
    (hn : 0 < n) : ∃ (t : State n m O) (run : IndexedTrace machine.directory t) (j : Nat),
    State.Run machine.state t j ∧ run.finish.dirtyIds = ∅ ∧ t.queue = ∅ ∧ j ≤ n - 1 ∧
    Coarsest machine.state.target machine.state.output machine.state.block t.block ∧
    n + edges n m + run.work ≤ 4 * ((n + edges n m) * (1 + Nat.log 2 n)) := by
  obtain ⟨t,run,j,hr,hq,hd,hm,he,ho⟩ := indexed_settle machine.state machine.directory
  exact ⟨t,run,j,hr,run.finish.dirty_ok.trans hd,hq,State.split_count_bound hn hr,
    State.barrier_refinement_coarsest_above_previous hr h hq hd,
    by simpa [he,ho] using Stream.dynamic_refinement_total_work run h hm⟩

export State (quiescent_signature_current barrier_refinement_coarsest_above_previous)
export State.Split (block_size_halves_on_id_change weighted_refinement_potential_drop)
export Cycle (c85a_unbarriered_false_refinement)
export Stream (edge_incarnation_scan_bound coarsening_potential_ledger dynamic_refinement_total_work
  lifecycle_total_work)

end
end AlayaFormal.JointExecution.DynamicInterface
