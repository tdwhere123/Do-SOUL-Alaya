module

public import Mathlib
public import AlayaFormal.JointExecution.ConstructiveDiscoveryAndFootprint
public import AlayaFormal.Stage4Reconstruction.OperationalConfidenceBridge

@[expose] public section

namespace AlayaFormal.Stage4Reconstruction.AnchoredInteractionDiscovery

open Finset AlayaFormal.JointExecution.ConstructiveDiscovery

/-! ## M6. Sparse interval postings

Internally the right endpoint is exclusive. At each level strip the two
unpaired boundary cells, then visit just the interval of complete pairs.
The public closed-endpoint form also covers the last key of the universe. -/

abbrev Block := ℕ × ℕ

/-- One word-model step emits the current cell and advances to its parent.
The level is absolute, so no previously emitted cell needs relabelling. -/
def pierceFrom : ℕ → ℕ → ℕ → List Block × ℕ
  | 0, level, w => ([(level, w)], 1)
  | d + 1, level, w =>
    let rest := pierceFrom d (level + 1) (w / 2)
    ((level, w) :: rest.1, rest.2 + 1)

def pierceBlocksMetered (d w : ℕ) := pierceFrom d 0 w

def pierceBlocks (d w : ℕ) := (pierceBlocksMetered d w).1

private theorem pierceFrom_work (d level w : ℕ) :
    (pierceFrom d level w).1.length = d + 1 ∧ (pierceFrom d level w).2 = d + 1 := by
  induction d generalizing level w with
  | zero => simp [pierceFrom]
  | succ d ih =>
    obtain ⟨len, work⟩ := ih (level + 1) (w / 2)
    simp [pierceFrom, len, work]

theorem pierceBlocksMetered_spec (d w : ℕ) :
    pierceBlocksMetered d w = (pierceBlocks d w, d + 1) :=
  Prod.ext rfl (pierceFrom_work d 0 w).2

@[simp] theorem pierceBlocks_length (d w : ℕ) : (pierceBlocks d w).length = d + 1 := by
  exact (pierceFrom_work d 0 w).1

private theorem pierceFrom_mem (d level w h p : ℕ) :
    (h, p) ∈ (pierceFrom d level w).1 ↔
      level ≤ h ∧ h - level ≤ d ∧ p = w / 2 ^ (h - level) := by
  induction d generalizing level w with
  | zero =>
    by_cases he : h = level
    · simp [pierceFrom, he]
    · simp only [pierceFrom, List.mem_singleton, Prod.mk.injEq]; omega
  | succ d ih =>
    simp only [pierceFrom, List.mem_cons, Prod.mk.injEq, ih]
    by_cases ht : level < h
    · rw [show h - level = h - (level + 1) + 1 by omega, pow_succ', Nat.div_div_eq_div_mul]
      omega
    · by_cases he : h = level
      · simp [he]
      · omega

theorem pierceBlocks_geometry (d w h p : ℕ) :
    (h, p) ∈ pierceBlocks d w ↔ h ≤ d ∧ p * 2 ^ h ≤ w ∧ w < (p + 1) * 2 ^ h := by
  rw [pierceBlocks, pierceBlocksMetered, pierceFrom_mem, Nat.sub_zero,
    ← Nat.le_div_iff_mul_le (by positivity : 0 < 2 ^ h),
    ← Nat.div_lt_iff_lt_mul (by positivity : 0 < 2 ^ h)]
  omega

/-- A boundary test costs one step whether it emits a cell or skips a paired
endpoint. An empty interval or the final root needs just one test. -/
def testBoundary (level endpoint cell : ℕ) (rest : List Block × ℕ) : List Block × ℕ :=
  (if endpoint % 2 = 1 then (level, cell) :: rest.1 else rest.1, rest.2 + 1)

def coverFrom : ℕ → ℕ → ℕ → ℕ → List Block × ℕ
  | 0, level, l, r => (if l < r then [(level, l)] else [], 1)
  | d + 1, level, l, r =>
    if l < r then
      let rest := coverFrom d (level + 1) ((l + 1) / 2) (r / 2)
      testBoundary level l l (testBoundary level r (r - 1) rest)
    else ([], 1)

def dyadicCoverOpen (d l r : ℕ) := (coverFrom d 0 l r).1

def dyadicCoverMetered (d l r : ℕ) := coverFrom d 0 l (r + 1)

def dyadicCover (d l r : ℕ) := dyadicCoverOpen d l (r + 1)

private theorem coverFrom_work (d level l r : ℕ) :
    (coverFrom d level l r).1.length ≤ (coverFrom d level l r).2 ∧
    (coverFrom d level l r).2 ≤ 2 * (d + 1) := by
  induction d generalizing level l r with
  | zero => simp only [coverFrom]; split <;> simp
  | succ d ih =>
    specialize ih (level + 1) ((l + 1) / 2) (r / 2)
    simp only [coverFrom, testBoundary]
    split_ifs <;> simp only [List.length_cons, List.length_nil] <;> omega

theorem dyadicCoverMetered_spec (d l r : ℕ) :
    (dyadicCoverMetered d l r).1 = dyadicCover d l r ∧
    (dyadicCoverMetered d l r).2 ≤ 2 * (d + 1) :=
  ⟨rfl, (coverFrom_work d 0 l (r + 1)).2⟩

theorem dyadicCoverOpen_length (d l r : ℕ) :
    (dyadicCoverOpen d l r).length ≤ 2 * (d + 1) := by
  obtain ⟨len, work⟩ := coverFrom_work d 0 l r
  exact len.trans work

theorem dyadicCover_length (d l r : ℕ) : (dyadicCover d l r).length ≤ 2 * (d + 1) :=
  dyadicCoverOpen_length ..

private theorem coverFrom_level (d level l r : ℕ) (b : Block)
    (hb : b ∈ (coverFrom d level l r).1) : level ≤ b.1 := by
  induction d generalizing level l r with
  | zero =>
    simp only [coverFrom] at hb
    split at hb <;> simp_all
  | succ d ih =>
    specialize ih (level + 1) ((l + 1) / 2) (r / 2)
    simp only [coverFrom, testBoundary] at hb
    split_ifs at hb <;> simp only [List.mem_cons, List.not_mem_nil] at hb <;> grind

private theorem boundary_hit (level endpoint cell : ℕ) (rest : List Block × ℕ) (xs : List Block) :
    (∃ b ∈ (testBoundary level endpoint cell rest).1, b ∈ xs) ↔
      endpoint % 2 = 1 ∧ (level, cell) ∈ xs ∨ ∃ b ∈ rest.1, b ∈ xs := by
  by_cases h : endpoint % 2 = 1 <;> simp [testBoundary, h, or_and_right, exists_or]

private theorem coverFrom_exact (d level l r w : ℕ) (hr : r ≤ 2 ^ d) :
    l ≤ w ∧ w < r ↔ ∃ b ∈ (coverFrom d level l r).1, b ∈ (pierceFrom d level w).1 := by
  induction d generalizing level l r w with
  | zero =>
    simp only [pow_zero] at hr
    simp only [coverFrom, pierceFrom]
    split <;> simp <;> omega
  | succ d ih =>
    rw [pow_succ] at hr
    by_cases h : l < r
    · have step := ih (level + 1) ((l + 1) / 2) (r / 2) (w / 2) (by omega)
      have skip : (level, w) ∉ (coverFrom d (level + 1) ((l + 1) / 2) (r / 2)).1 :=
        fun hm => Nat.not_succ_le_self level (coverFrom_level _ _ _ _ _ hm)
      have here (p : ℕ) : (level, p) ∈ (pierceFrom (d + 1) level w).1 ↔ p = w := by
        simp [pierceFrom_mem]
      simp only [coverFrom, ite_eq_left h, boundary_hit, here]
      simp only [pierceFrom, List.mem_cons, and_or_left, exists_or, exists_eq_right, skip,
        false_or, ← step]
      omega
    · rw [coverFrom, ite_eq_right h]
      exact iff_of_false (fun hm => h (lt_of_le_of_lt hm.1 hm.2)) (by simp)

theorem dyadicCoverOpen_exact (d l r w : ℕ) (hr : r ≤ 2 ^ d) :
    l ≤ w ∧ w < r ↔ ∃ b ∈ dyadicCoverOpen d l r, b ∈ pierceBlocks d w :=
  coverFrom_exact d 0 l r w hr

theorem dyadicCover_exact (d l r w : ℕ) (hr : r < 2 ^ d) :
    l ≤ w ∧ w ≤ r ↔ ∃ b ∈ dyadicCover d l r, b ∈ pierceBlocks d w := by
  rw [dyadicCover, ← dyadicCoverOpen_exact _ _ _ _ hr]
  omega

theorem active_guard_space (d : ℕ) (gs : List (ℕ × ℕ)) :
    (gs.flatMap fun g => dyadicCover d g.1 g.2).length ≤ 2 * (d + 1) * gs.length := by
  induction gs with
  | nil => simp
  | cons g gs ih =>
    simp only [List.flatMap_cons, List.length_append, List.length_cons]
    rw [Nat.mul_succ]
    have h := dyadicCover_length d g.1 g.2
    omega


/-! The work list contains one token per seed hit and per outgoing edge of
a visited vertex. The first pass propagates on the first token. In the Kahn
pass each seed hit is an edge from an already finished virtual source, so
the last token discharges exactly the last dirty prerequisite. -/

section Scheduling

variable {n : ℕ}

structure DAG (n : ℕ) where
  out : Fin n → List (Fin n)
  simple : ∀ i, (out i).Nodup
  rank : Fin n → ℕ
  earlier : ∀ u v, v ∈ out u → rank u < rank v

inductive Dirty (g : DAG n) (seeds : List (Fin n)) : Fin n → Prop
  | seed {v} : v ∈ seeds → Dirty g seeds v
  | step {u v} : Dirty g seeds u → v ∈ g.out u → Dirty g seeds v

structure Frontier (n : ℕ) where
  todo : List (Fin n)
  seen : Fin n → ℕ
  rev : List (Fin n)
  pops : ℕ

def pop (g : DAG n) (waitFor : Fin n → ℕ) (s : Frontier n) (v : Fin n) (vs : List (Fin n)) :
    Frontier n :=
  let counts := Function.update s.seen v (s.seen v + 1)
  if s.seen v = waitFor v then
    ⟨g.out v ++ vs, counts, v :: s.rev, s.pops + 1⟩
  else
    ⟨vs, counts, s.rev, s.pops + 1⟩

def drain (g : DAG n) (waitFor : Fin n → ℕ) : ℕ → Frontier n → Frontier n
  | 0, s => s
  | fuel + 1, s =>
    match s.todo with
    | [] => s
    | v :: vs => drain g waitFor fuel (pop g waitFor s v vs)

def traverseDAG (g : DAG n) (seeds : List (Fin n)) (waitFor : Fin n → ℕ) :=
  drain g waitFor (seeds.length + n * n) ⟨seeds, fun _ => 0, [], 0⟩

def edgeCount (g : DAG n) (D : Finset (Fin n)) := ∑ u ∈ D, (g.out u).length

def incoming (g : DAG n) (D : Finset (Fin n)) (v : Fin n) :=
  ∑ u ∈ D, (g.out u).count v

structure Balanced (g : DAG n) (seeds : List (Fin n)) (waitFor : Fin n → ℕ)
    (s : Frontier n) : Prop where
  unique : s.rev.Nodup
  fired : ∀ v, v ∈ s.rev ↔ waitFor v < s.seen v
  tokens : ∀ v, s.seen v + s.todo.count v = seeds.count v + incoming g s.rev.toFinset v
  work : s.pops + s.todo.length = seeds.length + edgeCount g s.rev.toFinset

variable {g : DAG n} {seeds : List (Fin n)} {waitFor : Fin n → ℕ} {s : Frontier n}

theorem Balanced.pop_step (h : Balanced g seeds waitFor s) {v : Fin n} {vs : List (Fin n)}
    (hs : s.todo = v :: vs) : Balanced g seeds waitFor (pop g waitFor s v vs) := by
  have hw := h.work
  rw [hs, List.length_cons] at hw
  have ht (u : Fin n) := h.tokens u
  simp only [hs, List.count_cons, beq_iff_eq] at ht
  unfold pop
  dsimp only
  split
  next he =>
    have hv : v ∉ s.rev := by rw [h.fired]; omega
    have hv' : v ∉ s.rev.toFinset := by simpa using hv
    refine ⟨List.nodup_cons.mpr ⟨hv, h.unique⟩, ?_, ?_, ?_⟩
    · intro u
      by_cases hu : u = v
      · subst u; simp [he]
      · simp [hu, h.fired]
    · intro u
      specialize ht u
      simp only [List.count_append, List.toFinset_cons, incoming, sum_insert hv']
      unfold incoming at ht
      by_cases hu : u = v
      · subst u; simp at ht ⊢; omega
      · simp [hu, Ne.symm hu] at ht ⊢; omega
    · simp only [List.length_append, List.toFinset_cons, edgeCount, sum_insert hv']
      unfold edgeCount at hw
      omega
  next he =>
    refine ⟨h.unique, ?_, ?_, by dsimp only; omega⟩
    · intro u
      by_cases hu : u = v
      · subst u; simp only [h.fired, Function.update_self]; omega
      · simp [hu, h.fired]
    · intro u
      specialize ht u
      by_cases hu : u = v
      · subst u; simp at ht ⊢; omega
      · simpa [hu, Ne.symm hu] using ht

theorem Balanced.limit (h : Balanced g seeds waitFor s) :
    s.pops + s.todo.length ≤ seeds.length + n * n := by
  rw [h.work]
  apply Nat.add_le_add_left
  calc
    edgeCount g s.rev.toFinset ≤ ∑ _u ∈ s.rev.toFinset, n := by
      apply sum_le_sum
      intro u _
      simpa [List.toFinset_card_of_nodup (g.simple u)] using
        (card_le_univ (g.out u).toFinset)
    _ ≤ n * n := by
      simp only [sum_const, smul_eq_mul]
      exact Nat.mul_le_mul_right _ (by simpa using card_le_univ s.rev.toFinset)

private theorem traversal_spec (g : DAG n) (seeds : List (Fin n)) (waitFor : Fin n → ℕ)
    (P : List (Fin n) → Prop) (initial : P [])
    (extend : ∀ (s : Frontier n) v vs, Balanced g seeds waitFor s → P s.rev →
      s.todo = v :: vs → s.seen v = waitFor v → P (v :: s.rev)) :
    let r := traverseDAG g seeds waitFor
    Balanced g seeds waitFor r ∧ r.todo = [] ∧ P r.rev := by
  suffices ∀ fuel (t : Frontier n), Balanced g seeds waitFor t → P t.rev →
      seeds.length + n * n ≤ t.pops + fuel →
      let r := drain g waitFor fuel t
      Balanced g seeds waitFor r ∧ r.todo = [] ∧ P r.rev by
    apply this _ _ _ initial (by simp)
    exact ⟨by simp, by simp, by simp [incoming], by simp [edgeCount]⟩
  intro fuel
  induction fuel with
  | zero =>
    intro t h hp hf
    have := h.limit
    exact ⟨h, List.length_eq_zero_iff.mp (by simp only [drain]; omega), hp⟩
  | succ fuel ih =>
    intro t h hp hf
    cases he : t.todo with
    | nil => simpa [drain, he] using (show Balanced g seeds waitFor t ∧ t.todo = [] ∧ P t.rev
        from ⟨h, he, hp⟩)
    | cons v vs =>
      simp only [drain, he]
      apply ih _ (h.pop_step he)
      · unfold pop
        dsimp only
        split
        · exact extend t v vs h hp he (by assumption)
        · exact hp
      · have e : (pop g waitFor t v vs).pops = t.pops + 1 := by
          simp [pop, apply_ite (Frontier.pops (n := n))]
        omega

theorem Balanced.reachable (h : Balanced g seeds waitFor s) (v : Fin n) (hv : v ∈ s.rev) :
    Dirty g seeds v := by
  induction v using (measure g.rank).wf.induction with
  | h v ih =>
    by_cases hm : v ∈ seeds
    · exact .seed hm
    by_cases he : ∃ u ∈ s.rev.toFinset, v ∈ g.out u
    · obtain ⟨u, hu, he⟩ := he
      exact .step (ih u (g.earlier u v he) (List.mem_toFinset.mp hu)) he
    have hz : incoming g s.rev.toFinset v = 0 := by
      apply sum_eq_zero
      intro u hu
      exact List.count_eq_zero_of_not_mem fun hh => he ⟨u, hu, hh⟩
    have ht := h.tokens v
    rw [hz, List.count_eq_zero_of_not_mem hm] at ht
    have := (h.fired v).mp hv
    omega

def collectDirty (g : DAG n) (seeds : List (Fin n)) :=
  traverseDAG g seeds (fun _ => 0)

def dirtySet (g : DAG n) (seeds : List (Fin n)) :=
  (collectDirty g seeds).rev.toFinset

theorem collect_spec (g : DAG n) (seeds : List (Fin n)) :
    let r := collectDirty g seeds
    Balanced g seeds (fun _ => 0) r ∧ r.todo = [] ∧
    ∀ v, r.seen v = seeds.count v + incoming g (dirtySet g seeds) v := by
  obtain ⟨h, he, _⟩ := traversal_spec g seeds (fun _ => 0) (fun _ => True)
    trivial (by intros; trivial)
  exact ⟨h, he, fun v => by simpa [he, dirtySet, collectDirty] using h.tokens v⟩

theorem mem_dirtySet (v : Fin n) : v ∈ dirtySet g seeds ↔ Dirty g seeds v := by
  obtain ⟨h, _, ht⟩ := collect_spec g seeds
  rw [dirtySet, List.mem_toFinset]
  refine ⟨h.reachable v, ?_⟩
  intro hd
  induction hd with
  | @seed v hv =>
    rw [h.fired, ht]
    exact Nat.add_pos_left (List.count_pos_iff.mpr hv) _
  | @step u v _ he ih =>
    rw [h.fired, ht]
    have hu : u ∈ dirtySet g seeds := List.mem_toFinset.mpr ih
    have hl : (g.out u).count v ≤ incoming g (dirtySet g seeds) v :=
      single_le_sum (f := fun j => (g.out j).count v) (fun _ _ => Nat.zero_le _) hu
    have := List.count_pos_iff.mpr he
    omega

def readyAfter (g : DAG n) (seeds : List (Fin n)) (v : Fin n) :=
  (collectDirty g seeds).seen v - 1

def kahn (g : DAG n) (seeds : List (Fin n)) :=
  traverseDAG g seeds (readyAfter g seeds)

/-- Reverse execution order. Each dirty predecessor must occur in the tail. -/
def Ordered (g : DAG n) (D : Finset (Fin n)) : List (Fin n) → Prop
  | [] => True
  | v :: vs => (∀ u ∈ D, v ∈ g.out u → u ∈ vs) ∧ Ordered g D vs

private theorem incoming_strict {A B : Finset (Fin n)} (hab : A ⊆ B)
    {u v : Fin n} (hu : u ∈ B) (ha : u ∉ A) (he : v ∈ g.out u) :
    incoming g A v < incoming g B v := by
  have h : insert u A ⊆ B := insert_subset hu hab
  have hl : incoming g (insert u A) v ≤ incoming g B v :=
    sum_le_sum_of_subset h
  unfold incoming at *
  rw [sum_insert ha] at hl
  have := List.count_pos_iff.mpr he
  omega

theorem kahn_spec (g : DAG n) (seeds : List (Fin n)) :
    let r := kahn g seeds
    r.rev.Nodup ∧ r.rev.toFinset = dirtySet g seeds ∧ Ordered g (dirtySet g seeds) r.rev ∧
      r.pops = seeds.length + edgeCount g (dirtySet g seeds) := by
  have ht := (collect_spec g seeds).2.2
  have sub (s : Frontier n) (h : Balanced g seeds (readyAfter g seeds) s) :
      s.rev.toFinset ⊆ dirtySet g seeds :=
    fun v hv => (mem_dirtySet v).mpr (h.reachable v (List.mem_toFinset.mp hv))
  have run : Balanced g seeds (readyAfter g seeds) (kahn g seeds) ∧
      (kahn g seeds).todo = [] ∧ Ordered g (dirtySet g seeds) (kahn g seeds).rev := by
    apply traversal_spec _ _ _ _ trivial
    intro t v vs h hp he ha
    refine ⟨fun u hu huv => ?_, hp⟩
    by_contra hn
    have lt := incoming_strict (sub t h) hu (by simpa using hn) huv
    have tok := h.tokens v
    rw [he, List.count_cons_self] at tok
    rw [readyAfter, ht] at ha
    omega
  obtain ⟨h, empty, ord⟩ := run
  have all : ∀ v, Dirty g seeds v → v ∈ (kahn g seeds).rev := by
    intro v
    induction v using (measure g.rank).wf.induction with
    | h v ih =>
      intro hd
      have eq : incoming g (kahn g seeds).rev.toFinset v = incoming g (dirtySet g seeds) v := by
        apply sum_subset (sub _ h)
        intro u hu hn
        apply List.count_eq_zero_of_not_mem
        intro he
        exact hn (List.mem_toFinset.mpr (ih u (g.earlier u v he) ((mem_dirtySet u).mp hu)))
      have tok := h.tokens v
      rw [empty, List.count_nil, Nat.add_zero, eq, ← ht] at tok
      have hv := (collect_spec g seeds).1.fired v
      have pos := hv.mp (List.mem_toFinset.mp ((mem_dirtySet v).mpr hd))
      rw [h.fired, readyAfter, tok]
      omega
  have seteq := Subset.antisymm (sub _ h) (fun v hv =>
    List.mem_toFinset.mpr (all v ((mem_dirtySet v).mp hv)))
  exact ⟨h.unique, seteq, ord, by simpa [empty, seteq] using h.work⟩

end Scheduling


section Reads

variable {d n : ℕ} {V O : Type}

inductive Key (d : ℕ) where
  | lookup (k : Fin (2 ^ d))
  | control (k : ℕ)
  | price (k : ℕ)
  deriving DecidableEq

inductive Read (d : ℕ) where
  | point (k : Key d)
  | guard (l r : Fin (2 ^ d))
  deriving DecidableEq

abbrev Handle (d : ℕ) := Sum (Key d) Block
abbrev Store (d : ℕ) (V : Type) := Key d → Option V
abbrev Summary (d : ℕ) (V : Type) :=
  (l r : Fin (2 ^ d)) → ({w : Fin (2 ^ d) // l ≤ w ∧ w ≤ r} → Option V) → Option V

def observe (agg : Summary d V) (e : Store d V) : Read d → Option V
  | .point k => e k
  | .guard l r => agg l r fun w => e (.lookup w.val)

def probes : Key d → List (Handle d)
  | .lookup w => .inl (.lookup w) :: (pierceBlocks d w).map Sum.inr
  | k => [.inl k]

def handles : Read d → List (Handle d)
  | .point k => [.inl k]
  | .guard l r => (dyadicCover d l r).map Sum.inr

abbrev Entry (d : ℕ) (V O : Type) := List (Read d × Option V) × O
abbrev Cache (d n : ℕ) (V O : Type) := Fin n → Entry d V O

def registered (t : Entry d V O) := t.1.flatMap fun p => handles p.1

/-- Attach the generated cells directly to the rest of the batch. Each handle
cons is charged in addition to the generator's own boundary or parent steps. -/
def prependBlocks (run : List Block × ℕ) (rest : List (Handle d) × ℕ) :=
  run.1.foldr (fun b acc => (Sum.inr b :: acc.1, acc.2 + 1)) (rest.1, rest.2 + run.2)

private theorem prependBlocks_spec (run : List Block × ℕ) (rest : List (Handle d) × ℕ) :
    prependBlocks run rest =
      (run.1.map Sum.inr ++ rest.1, rest.2 + run.2 + run.1.length) := by
  obtain ⟨bs, cost⟩ := run
  induction bs with
  | nil => simp [prependBlocks]
  | cons b bs ih =>
    simp only [prependBlocks, List.foldr_cons, List.map_cons, List.cons_append,
      List.length_cons, ← Nat.add_assoc] at ih ⊢
    rw [ih]

def probeBatch : List (Key d) → List (Handle d) × ℕ
  | [] => ([], 0)
  | k :: ks =>
    let tail := probeBatch ks
    let rest := match k with
      | .lookup w => prependBlocks (pierceBlocksMetered d w) tail
      | _ => tail
    (.inl k :: rest.1, rest.2 + 1)

theorem probeBatch_spec (ks : List (Key d)) :
    (probeBatch ks).1 = ks.flatMap probes ∧
    (probeBatch ks).2 + (probeBatch ks).1.length ≤ 5 * (d + 1) * ks.length := by
  induction ks with
  | nil => simp [probeBatch]
  | cons k ks ih =>
    rw [List.length_cons, Nat.mul_succ (5 * (d + 1))]
    obtain ⟨eq, work⟩ := ih
    rw [eq] at work
    cases k <;> simp only [probeBatch, prependBlocks_spec, pierceBlocksMetered_spec, eq,
      List.flatMap_cons, probes, List.cons_append, List.nil_append, List.length_cons,
      List.length_append, List.length_map, pierceBlocks_length, true_and] <;> omega

def registerReads : List (Read d × Option V) → List (Handle d) × ℕ
  | [] => ([], 0)
  | (.point k, _) :: xs =>
    let rest := registerReads xs
    (.inl k :: rest.1, rest.2 + 1)
  | (.guard l r, _) :: xs => prependBlocks (dyadicCoverMetered d l r) (registerReads xs)

def registeredMetered (t : Entry d V O) := registerReads t.1

/-- An index with bucket iterators. Both enumeration and membership updates are
charged in the abstract dictionary model of footprint_operation_bound. -/
structure Buckets (d n : ℕ) where
  members : PostingIndex (Handle d) (Fin n)
  enumerate : Handle d → List (Fin n)
  coherent : ∀ u k, u ∈ members k ↔ u ∈ enumerate k

def Sound (idx : Buckets d n) (c : Cache d n V O) :=
  ∀ v k, v ∈ idx.enumerate k ↔ k ∈ registered (c v)

def scan (idx : Buckets d n) : List (Handle d) → List (Fin n) × ℕ
  | [] => ([], 0)
  | k :: ks =>
    let t := scan idx ks
    (idx.enumerate k ++ t.1, 1 + (idx.enumerate k).length + t.2)

theorem scan_spec (idx : Buckets d n) (ks : List (Handle d)) :
    (scan idx ks).1 = ks.flatMap idx.enumerate ∧ (scan idx ks).2 = ks.length + (scan idx ks).1.length := by
  induction ks with
  | nil => simp [scan]
  | cons k ks ih =>
    simp only [scan, ih.2, List.flatMap_cons, List.length_append, List.length_cons]
    exact ⟨by rw [ih.1], by omega⟩

def distinctWrites (log : List (Key d)) :=
  countedFold (fun (s : Finset (Key d) × List (Key d)) k =>
    (if k ∈ s.1 then s else (insert k s.1, k :: s.2), 1)) (∅, []) log

theorem distinctWrites_spec (log : List (Key d)) :
    let r := distinctWrites log
    r.1.2.toFinset = log.toFinset ∧ r.1.2.Nodup ∧ r.2 = log.length := by
  let step (s : Finset (Key d) × List (Key d)) k : (Finset (Key d) × List (Key d)) × ℕ :=
    (if k ∈ s.1 then s else (insert k s.1, k :: s.2), 1)
  suffices ∀ (s : Finset (Key d)) (xs : List (Key d)), xs.toFinset = s → xs.Nodup →
      let r := countedFold step (s, xs) log
      r.1.2.toFinset = log.toFinset ∪ s ∧ r.1.2.Nodup ∧ r.2 = log.length by
    simpa [distinctWrites, step] using this ∅ [] rfl (by simp)
  induction log with
  | nil => simp [countedFold]; exact fun _ _ h k => ⟨h, k⟩
  | cons k ks ih =>
    intro s xs hx hn
    by_cases hk : k ∈ s
    · have he : insert k ks.toFinset ∪ s = ks.toFinset ∪ s := by
        ext j; simp; grind
      simpa [countedFold, step, hk, he, Nat.add_comm] using ih s xs hx hn
    · have h' : k ∉ xs := by simpa [← hx] using hk
      simpa [countedFold, step, hk, Nat.add_comm, insert_union, union_insert] using
        ih (insert k s) (k :: xs) (by simp [hx]) (List.nodup_cons.mpr ⟨h', hn⟩)

def seedScan (idx : Buckets d n) (log : List (Key d)) :=
  let w := distinctWrites log
  let batch := probeBatch w.1.2
  let r := scan idx batch.1
  (r.1, w.2 + batch.2 + r.2)

theorem seed_iff (idx : Buckets d n) (log : List (Key d)) (v : Fin n) :
    v ∈ (seedScan idx log).1 ↔ ∃ k ∈ log, ∃ h ∈ probes k, v ∈ idx.enumerate h := by
  have mem (k : Key d) : k ∈ (distinctWrites log).1.2 ↔ k ∈ log := by
    rw [← List.mem_toFinset, (distinctWrites_spec log).1, List.mem_toFinset]
  simp only [seedScan, (probeBatch_spec ..).1, (scan_spec ..).1, List.mem_flatMap, mem]
  grind

theorem negative_lookup_seed {idx : Buckets d n} {c : Cache d n V O} (hs : Sound idx c)
    (log : List (Key d)) (old new : Store d V)
    (hw : ∀ k ∉ log, new k = old k) (k : Fin (2 ^ d)) (x : V)
    (absent : old (.lookup k) = none) (inserted : new (.lookup k) = some x)
    (v : Fin n) (read : (.point (.lookup k), none) ∈ (c v).1) :
    v ∈ (seedScan idx log).1 := by
  have hk : Key.lookup k ∈ log := by
    by_contra h
    simpa [absent, inserted] using hw (.lookup k) h
  exact (seed_iff ..).mpr ⟨_, hk, .inl (.lookup k), by simp [probes],
    (hs v _).mpr (List.mem_flatMap.mpr ⟨_, read, by simp [handles]⟩)⟩

theorem untouched_reads {idx : Buckets d n} {c : Cache d n V O} (hs : Sound idx c)
    (agg : Summary d V) (log : List (Key d)) (old new : Store d V)
    (hw : ∀ k ∉ log, new k = old k) {v : Fin n} (clean : v ∉ (seedScan idx log).1)
    (r : Read d) (hr : r ∈ (c v).1.map Prod.fst) :
    observe agg new r = observe agg old r := by
  obtain ⟨p, hp, rfl⟩ := List.mem_map.mp hr
  have avoid (k : Key d) (hit : ∃ h ∈ probes k, h ∈ handles p.1) : new k = old k := by
    obtain ⟨h, hk, hh⟩ := hit
    exact hw k fun hm => clean ((seed_iff ..).mpr ⟨k, hm, h, hk,
      (hs v h).mpr (List.mem_flatMap.mpr ⟨p, hp, hh⟩)⟩)
  cases e : p.1 with
  | point k => exact avoid k ⟨.inl k, by cases k <;> simp [probes], by simp [e, handles]⟩
  | guard l r =>
    apply congrArg (agg l r)
    funext w
    obtain ⟨b, hb, hp'⟩ := (dyadicCover_exact d l r w.val r.isLt).mp w.property
    exact avoid (.lookup w.val) ⟨.inr b, by simp [probes, hp'], by simp [e, handles, hb]⟩

abbrev Program (g : DAG n) (d : ℕ) (V O : Type) :=
  (v : Fin n) → ({u : Fin n // v ∈ g.out u} → O) → QueryTree (Read d) (Option V) O

variable {g : DAG n}

def scratch (prog : Program g d V O) (env : Read d → Option V) (v : Fin n) : Entry d V O :=
  execute env (prog v fun u => (scratch prog env u.val).2)
termination_by g.rank v
decreasing_by exact g.earlier _ _ u.property

def runNode (prog : Program g d V O) (env : Read d → Option V) (c : Cache d n V O)
    (v : Fin n) := execute env (prog v fun u => (c u.val).2)

theorem non_dirty_frame (prog : Program g d V O) (agg : Summary d V) (old new : Store d V)
    (log : List (Key d)) (hw : ∀ k ∉ log, new k = old k) (idx : Buckets d n)
    (hs : Sound idx (scratch prog (observe agg old))) (v : Fin n)
    (clean : v ∉ dirtySet g (seedScan idx log).1) :
    scratch prog (observe agg new) v = scratch prog (observe agg old) v := by
  induction v using (measure g.rank).wf.induction with
  | h v ih =>
    have parents : (fun u : {u // v ∈ g.out u} => (scratch prog (observe agg new) u.val).2) =
        fun u => (scratch prog (observe agg old) u.val).2 := by
      funext u
      apply congrArg Prod.snd
      apply ih _ (g.earlier _ _ u.property)
      exact fun hu => clean ((mem_dirtySet _).mpr (.step ((mem_dirtySet _).mp hu) u.property))
    have hn : v ∉ (seedScan idx log).1 :=
      fun h => clean ((mem_dirtySet _).mpr (.seed h))
    conv => lhs; rw [scratch, parents]
    conv => rhs; rw [scratch]
    apply (deterministic_trace_frame _ _ _ _).1
    intro r hr
    apply untouched_reads hs agg log old new hw hn
    rw [scratch]
    exact List.mem_toFinset.mp hr


def pointCount (t : Entry d V O) := (t.1.filter fun p =>
  match p.1 with | .point _ => true | .guard .. => false).length

def guardCount (t : Entry d V O) := (t.1.filter fun p =>
  match p.1 with | .point _ => false | .guard .. => true).length

theorem registeredMetered_spec (t : Entry d V O) :
    (registeredMetered t).1 = registered t ∧
    (registeredMetered t).2 ≤ pointCount t + 4 * (d + 1) * guardCount t ∧
    (registered t).length ≤ pointCount t + 2 * (d + 1) * guardCount t := by
  obtain ⟨xs, o⟩ := t
  induction xs with
  | nil => simp [registeredMetered, registerReads, registered, pointCount, guardCount]
  | cons x xs ih =>
    obtain ⟨r, y⟩ := x
    simp only [registeredMetered, registered, handles, pointCount, guardCount] at ih
    cases r with
    | point k =>
      simp only [registeredMetered, registerReads, ih.1, registered, pointCount, guardCount,
        List.flatMap_cons, handles, List.cons_append, List.nil_append, List.length_cons,
        List.filter_cons, ↓reduceIte, Bool.false_eq_true, true_and]
      omega
    | guard l r =>
      have h := dyadicCover_length d l r
      obtain ⟨eq, work⟩ := dyadicCoverMetered_spec d l r
      simp only [registeredMetered, registerReads, prependBlocks_spec, eq, ih.1, registered,
        pointCount, guardCount, List.flatMap_cons, handles, List.length_append, List.length_cons,
        List.length_map, List.filter_cons, ↓reduceIte, Bool.false_eq_true, true_and]
      rw [Nat.mul_succ (4 * (d + 1)), Nat.mul_succ (2 * (d + 1))]
      omega

theorem registered_bound (t : Entry d V O) :
    (registered t).length ≤ pointCount t + 2 * (d + 1) * guardCount t :=
  (registeredMetered_spec t).2.2

structure Replay (d n : ℕ) (V O : Type) where
  cache : Cache d n V O
  index : PostingIndex (Handle d) (Fin n)
  cost : ℕ

/-- Replay the tail first. A trace stores the actual point and guard reads,
including duplicates. Repeated handle deletions are safe and billed as well. -/
def replay (prog : Program g d V O) (env : Read d → Option V) (old : Cache d n V O)
    (idx : Buckets d n) : List (Fin n) → Replay d n V O
  | [] => ⟨old, idx.members, 0⟩
  | v :: vs =>
    let prev := replay prog env old idx vs
    let row := runNode prog env prev.cache v
    let before := registeredMetered (old v)
    let after := registeredMetered row
    let del := editPostings false v prev.index before.1
    let add := editPostings true v del.1 after.1
    ⟨Function.update prev.cache v row, add.1,
      prev.cost + (1 + row.1.length + before.2 + after.2 + del.2 + add.2)⟩

def nodeWork (old fresh : Cache d n V O) (v : Fin n) :=
  1 + (fresh v).1.length + (registeredMetered (old v)).2 + (registeredMetered (fresh v)).2 +
    (registered (old v)).length + (registered (fresh v)).length

theorem replay_spec (prog : Program g d V O) (env : Read d → Option V) (old : Cache d n V O)
    (idx : Buckets d n) (hs : Sound idx old) (D : Finset (Fin n))
    (frame : ∀ v ∉ D, scratch prog env v = old v)
    (vs : List (Fin n)) (ord : Ordered g D vs) (nd : vs.Nodup) :
    let r := replay prog env old idx vs
    (∀ u, r.cache u = if u ∈ vs then scratch prog env u else old u) ∧
    (∀ u k, u ∈ r.index k ↔ k ∈ registered (r.cache u)) ∧
    r.cost = ∑ v ∈ vs.toFinset, nodeWork old (scratch prog env) v := by
  induction vs with
  | nil =>
    exact ⟨by simp [replay], fun u k => (idx.coherent u k).trans (hs u k),
      by simp [replay]⟩
  | cons v vs ih =>
    obtain ⟨hv, hn⟩ := List.nodup_cons.mp nd
    obtain ⟨parents, ho⟩ := ord
    obtain ⟨hc, hi, hw⟩ := ih ho hn
    have eq : runNode prog env (replay prog env old idx vs).cache v = scratch prog env v := by
      rw [runNode, scratch]
      apply congrArg (execute env)
      apply congrArg (prog v)
      funext u
      rw [hc]
      split
      · rfl
      · rw [frame _ (fun h => by exact (by assumption : u.val ∉ vs) (parents _ h u.property))]
    simp only [replay, eq, (registeredMetered_spec ..).1, (editPostings_spec ..).1,
      (editPostings_spec ..).2,
      List.toFinset_cons, sum_insert (show v ∉ vs.toFinset by simpa using hv), hw]
    refine ⟨?_, ?_, by rw [Nat.add_comm]; rfl⟩
    · intro u
      by_cases h : u = v <;> simp [h, hc]
    · intro u k
      by_cases h : u = v
      · subst u
        rw [Function.update_self, hi, hc, ite_eq_right hv]
        split_ifs <;> grind
      · simp [h, hi]

def recomputeDirtyKahn (prog : Program g d V O) (env : Read d → Option V)
    (old : Cache d n V O) (idx : Buckets d n) (log : List (Key d)) : Replay d n V O :=
  let scanRun := seedScan idx log
  let first := collectDirty g scanRun.1
  let second := traverseDAG g scanRun.1 (fun v => first.seen v - 1)
  let updated := replay prog env old idx second.rev
  { updated with cost := scanRun.2 + first.pops + second.pops + updated.cost }

theorem recomputeDirtyKahn_correct (prog : Program g d V O) (agg : Summary d V)
    (old new : Store d V) (log : List (Key d)) (hw : ∀ k ∉ log, new k = old k)
    (idx : Buckets d n) (hs : Sound idx (scratch prog (observe agg old))) :
    let r := recomputeDirtyKahn prog (observe agg new) (scratch prog (observe agg old)) idx log
    let seeds := (seedScan idx log).1
    let order := (kahn g seeds).rev
    order.Nodup ∧ (∀ v, v ∈ order ↔ Dirty g seeds v) ∧ Ordered g (dirtySet g seeds) order ∧
    r.cache = scratch prog (observe agg new) ∧
    ∀ u k, u ∈ r.index k ↔ k ∈ registered (scratch prog (observe agg new) u) := by
  let seeds := (seedScan idx log).1
  obtain ⟨hn, he, ho, _⟩ := kahn_spec g seeds
  have mem (v) : v ∈ (kahn g seeds).rev ↔ v ∈ dirtySet g seeds := by
    rw [← he, List.mem_toFinset]
  obtain ⟨hc, hi, _⟩ := replay_spec prog (observe agg new) _ _ hs _
    (non_dirty_frame prog agg old new log hw idx hs) _ ho hn
  have eq : (replay prog (observe agg new) (scratch prog (observe agg old)) idx
      (kahn g seeds).rev).cache = scratch prog (observe agg new) := by
    funext v
    simp only [hc, mem]
    split
    · rfl
    · exact (non_dirty_frame prog agg old new log hw idx hs _ (by assumption)).symm
  rw [eq] at hi
  exact ⟨hn, fun v => (mem v).trans (mem_dirtySet _), ho, eq, hi⟩

theorem seedScan_work (idx : Buckets d n) (log : List (Key d)) :
    (seedScan idx log).2 ≤ log.length + 5 * (d + 1) * log.toFinset.card +
      (seedScan idx log).1.length := by
  obtain ⟨he, hn, hw⟩ := distinctWrites_spec log
  have h := (probeBatch_spec (distinctWrites log).1.2).2
  rw [← List.toFinset_card_of_nodup hn, he] at h
  simp only [seedScan, (scan_spec ..).2, hw]
  omega

/-- Equation (8.4e). Each distinct lookup builds its path, constructs handles
and scans buckets. Both old and new traces pay for boundary tests, handle
construction and posting edits. Both scheduling passes pay per token. -/
theorem two_sided_footprint_bound (prog : Program g d V O) (agg : Summary d V)
    (old new : Store d V) (log : List (Key d)) (hw : ∀ k ∉ log, new k = old k)
    (idx : Buckets d n) (hs : Sound idx (scratch prog (observe agg old))) :
    let c := scratch prog (observe agg old)
    let f := scratch prog (observe agg new)
    let seeds := (seedScan idx log).1
    let D := dirtySet g seeds
    (recomputeDirtyKahn prog (observe agg new) c idx log).cost ≤
      log.length + 5 * (d + 1) * log.toFinset.card + 3 * seeds.length +
      2 * edgeCount g D + D.card + (∑ v ∈ D, (f v).1.length) +
      2 * (∑ v ∈ D, (pointCount (c v) + pointCount (f v))) +
      6 * (d + 1) * (∑ v ∈ D, (guardCount (c v) + guardCount (f v))) := by
  intro c f seeds D
  obtain ⟨hn, he, ho, h2⟩ := kahn_spec g seeds
  have h1 := (collect_spec g seeds).1.work
  rw [(collect_spec g seeds).2.1, List.length_nil, Nat.add_zero] at h1
  have h3 := (replay_spec prog (observe agg new) _ _ hs _
    (non_dirty_frame prog agg old new log hw idx hs) _ ho hn).2.2
  rw [he] at h3
  have upper : (∑ v ∈ D, nodeWork c f v) ≤
      ∑ v ∈ D, (1 + (f v).1.length + 2 * (pointCount (c v) + pointCount (f v)) +
        6 * (d + 1) * (guardCount (c v) + guardCount (f v))) := by
    apply sum_le_sum
    intro v _
    obtain ⟨_, a, b⟩ := registeredMetered_spec (c v)
    obtain ⟨_, e, h⟩ := registeredMetered_spec (f v)
    unfold nodeWork
    rw [Nat.mul_add (6 * (d + 1))]
    simp only [Nat.mul_assoc] at a b e h ⊢
    omega
  simp only [sum_add_distrib, sum_const, smul_eq_mul, mul_one, ← Finset.mul_sum] at upper
  change (seedScan idx log).2 + (collectDirty g seeds).pops + (kahn g seeds).pops +
    (replay prog (observe agg new) c idx (kahn g seeds).rev).cost ≤ _
  rw [h1, h2, h3]
  simp only [sum_add_distrib]
  have h0 := seedScan_work idx log
  dsimp only [D, seeds, c, f, dirtySet] at *
  omega

def diamond : DAG 3 where
  out i := if i = 0 then [2, 1] else if i = 1 then [2] else []
  simple := by decide
  rank := Fin.val
  earlier := by decide

/-- FIFO with the erroneous rule of scheduling immediately on first visit. -/
def firstArrival (g : DAG n) : ℕ → List (Fin n) → List (Fin n) → List (Fin n)
  | 0, _, _ => []
  | _ + 1, _, [] => []
  | fuel + 1, seen, v :: queue =>
    if v ∈ seen then firstArrival g fuel seen queue
    else v :: firstArrival g fuel (v :: seen) (queue ++ g.out v)

/-- The direct edge 0 → 2 arrives before the longer path 0 → 1 → 2.
The node sums its two inputs. The old cache is all zero, the new root is one. -/
def diamondStep (c : Fin 3 → ℕ) (v : Fin 3) :=
  Function.update c v (if v = 0 then 1 else if v = 1 then c 0 else c 0 + c 1)

theorem diamond_first_arrival_failure :
    let old : Fin 3 → ℕ := fun _ => 0
    let early := firstArrival diamond 4 [] [0]
    let ready := (kahn diamond [0]).rev.reverse
    let bfs := early.foldl diamondStep old
    let topo := ready.foldl diamondStep old
    early = [0, 2, 1] ∧ ready = [0, 1, 2] ∧
    bfs 1 = 1 ∧ bfs 2 = 1 ∧ topo 2 = 2 ∧ bfs 2 ≠ topo 2 := by decide +kernel

end Reads


/-! ## M7. An in-place, multi-valued local transform

The index type below can be the subtype of any local scope. A grid is an
enumeration of just that table, independent of the other factor domains. -/

section Transform

variable {I : Type} [DecidableEq I] {D : I → Type}

abbrev RowOf (D : I → Type) := (i : I) → D i
abbrev Table (D : I → Type) := RowOf D → ℚ

def projAnchor (a : RowOf D) (i : I) (x : RowOf D) := Function.update x i (a i)

def diffOp (a : RowOf D) (i : I) (f : Table D) (x : RowOf D) :=
  f x - f (projAnchor a i x)

def mask (a x : RowOf D) (S : Finset I) : RowOf D := fun i => if i ∈ S then x i else a i

def coefficient (a : RowOf D) (f : Table D) (S : Finset I) (x : RowOf D) :=
  mobius (fun U => f (mask a x U)) S

theorem coefficient_vanishes (a : RowOf D) (f : Table D) (S : Finset I) (x : RowOf D)
    (hz : ∃ i ∈ S, x i = a i) : coefficient a f S x = 0 := by
  obtain ⟨i, hi, hx⟩ := hz
  unfold coefficient
  rw [← insert_erase hi, mobius_insert _ _ (notMem_erase _ _)]
  apply sub_eq_zero.mpr
  apply mobius_congr
  intro U _
  apply congrArg f
  funext j
  by_cases h : j = i
  · subst j; simp [mask, hx]
  · simp [mask, h]

variable [Fintype I]

theorem anchored_reconstruction (a : RowOf D) (f : Table D) (x : RowOf D) :
    f x = ∑ S : Finset I, coefficient a f S x := by
  have hm : mask a x univ = x := by funext i; simp [mask]
  simpa [zeta, coefficient, hm] using
    (zeta_mobius (fun U => f (mask a x U)) univ).symm

structure Grid (D : I → Type) where
  rows : List (RowOf D)
  nodup : rows.Nodup
  full : ∀ x, x ∈ rows

variable [∀ i, DecidableEq (D i)]

def writeCell (a : RowOf D) (i : I) (T : Table D) (z : RowOf D) : Table D × ℕ :=
  if z i = a i then (T, 0)
  else
    let value := diffOp a i T z
    (fun w => if w = z then value else T w, 1)

def passRun (a : RowOf D) (grid : Grid D) (i : I) (T : Table D) :=
  countedFold (writeCell a i) T grid.rows

def inplacePass (a : RowOf D) (grid : Grid D) (i : I) (T : Table D) := (passRun a grid i T).1

def inplaceSweep (a : RowOf D) (grid : Grid D) (order : List I) (T : Table D) :=
  countedFold (fun t i => passRun a grid i t) T order

private theorem cells_spec (a : RowOf D) (i : I) (xs : List (RowOf D)) (hn : xs.Nodup)
    (T : Table D) :
    let r := countedFold (writeCell a i) T xs
    (∀ z, r.1 z = if z ∈ xs ∧ z i ≠ a i then diffOp a i T z else T z) ∧
      r.2 = (xs.filter fun z => z i ≠ a i).length := by
  induction xs generalizing T with
  | nil => simp [countedFold]
  | cons x xs ih =>
    obtain ⟨hx, hn⟩ := List.nodup_cons.mp hn
    by_cases he : x i = a i
    · obtain ⟨hv, hw⟩ := ih hn T
      simp only [countedFold, writeCell, zero_add, hw, List.filter_cons,
        ne_eq, he, not_true_eq_false, decide_false, Bool.false_eq_true, ↓reduceIte, and_true]
      intro z
      by_cases hz : z = x <;> simp [hz, hv, he]
    · let t : Table D := fun w => if w = x then diffOp a i T x else T w
      obtain ⟨hv, hw⟩ := ih hn t
      change (∀ z, (countedFold (writeCell a i) (writeCell a i T x).1 xs).1 z = _) ∧ _
      simp only [countedFold, show writeCell a i T x = (t, 1) by simp [writeCell, he, t],
        hw, List.filter_cons, decide_eq_true_eq, ite_eq_left he, List.length_cons]
      refine ⟨?_, by omega⟩
      intro z
      rw [hv]
      by_cases hz : z = x
      · subst z; simp [hx, he, t]
      · have hne : projAnchor a i z ≠ x := by
          intro h
          exact he (by rw [← h]; simp [projAnchor])
        simp [hz, diffOp, t, hne]

theorem inplacePass_apply (a : RowOf D) (grid : Grid D) (i : I) (T : Table D) (z : RowOf D) :
    inplacePass a grid i T z = if z i = a i then T z else diffOp a i T z := by
  simpa [inplacePass, passRun, grid.full, ite_not] using (cells_spec a i _ grid.nodup T).1 z

theorem inplacePass_commute (a : RowOf D) (grid : Grid D) (i j : I) (T : Table D) :
    inplacePass a grid i (inplacePass a grid j T) =
      inplacePass a grid j (inplacePass a grid i T) := by
  by_cases hij : i = j
  · rw [hij]
  have eq (z : RowOf D) : projAnchor a j (projAnchor a i z) =
      projAnchor a i (projAnchor a j z) := by
    funext k
    by_cases hi : k = i
    · subst k; simp [projAnchor, hij]
    by_cases hj : k = j
    · subst k; simp [projAnchor, Ne.symm hij]
    simp [projAnchor, hi, hj]
  funext z
  have ji : projAnchor a j z i = z i := by simp [projAnchor, hij]
  have ij : projAnchor a i z j = z j := by simp [projAnchor, Ne.symm hij]
  simp only [inplacePass_apply, diffOp, ji, ij, eq]
  split_ifs <;> ring

theorem inplaceSweep_perm (a : RowOf D) (grid : Grid D) {xs ys : List I} (h : xs.Perm ys)
    (T : Table D) : (inplaceSweep a grid xs T).1 = (inplaceSweep a grid ys T).1 := by
  induction h generalizing T with
  | nil => rfl
  | cons i _ ih => exact ih (inplacePass a grid i T)
  | swap i j l =>
    change (inplaceSweep a grid l (inplacePass a grid i (inplacePass a grid j T))).1 =
      (inplaceSweep a grid l (inplacePass a grid j (inplacePass a grid i T))).1
    rw [inplacePass_commute]
  | trans _ _ h₁ h₂ => exact (h₁ T).trans (h₂ T)

def mixed (a x : RowOf D) (T : Table D) (S : Finset I) :=
  mobius (fun U => T (fun j => if j ∈ S ∧ j ∉ U then a j else x j)) S

omit [Fintype I] [∀ i, DecidableEq (D i)] in
private theorem mixed_insert (a x : RowOf D) (T : Table D) (S : Finset I) (i : I) (hi : i ∉ S) :
    mixed a x T (insert i S) = mixed a x (diffOp a i T) S := by
  unfold mixed
  rw [mobius_insert _ _ hi]
  simp only [diffOp, mobius_sub]
  congr 1
  · apply mobius_congr
    intro U _
    apply congrArg T
    funext j
    by_cases hj : j = i <;> simp [hj, hi]
  · apply mobius_congr
    intro U hU
    apply congrArg T
    funext j
    have hu : i ∉ U := fun h => hi (hU h)
    by_cases hj : j = i
    · subst j; simp [projAnchor, hu]
    · simp [projAnchor, hj]

def active (a x : RowOf D) (S : Finset I) := S.filter fun i => x i ≠ a i

theorem sweep_mixed (a : RowOf D) (grid : Grid D) (order : List I) (hn : order.Nodup)
    (T : Table D) (x : RowOf D) :
    (inplaceSweep a grid order T).1 x = mixed a x T (active a x order.toFinset) := by
  induction order generalizing T with
  | nil => simp [inplaceSweep, countedFold, active, mixed, mobius]
  | cons i is ih =>
    obtain ⟨hi, hn⟩ := List.nodup_cons.mp hn
    change (inplaceSweep a grid is (inplacePass a grid i T)).1 x = _
    rw [ih hn, List.toFinset_cons, active, active, filter_insert]
    have h : i ∉ is.toFinset.filter (fun j => x j ≠ a j) := by simp [hi]
    by_cases he : x i = a i
    · rw [ite_eq_right (not_not.mpr he)]
      apply mobius_congr
      intro U _
      rw [inplacePass_apply]
      simp [h, he]
    · rw [ite_eq_left he, mixed_insert _ _ _ _ _ h]
      apply mobius_congr
      intro U _
      rw [inplacePass_apply]
      simp [h, he]

theorem inplaceSweep_coefficient (a : RowOf D) (grid : Grid D) (order : List I)
    (hn : order.Nodup) (hall : order.toFinset = univ) (T : Table D) (x : RowOf D) :
    (inplaceSweep a grid order T).1 x = coefficient a T (active a x univ) x := by
  rw [sweep_mixed _ _ _ hn, hall]
  apply mobius_congr
  intro U hU
  apply congrArg T
  funext j
  by_cases hj : j ∈ U
  · simp [mask, hj]
  · by_cases hx : x j = a j <;> simp [mask, active, hx, hj]

def readCoeff (a : RowOf D) (transformed : Table D) (S : Finset I) (x : RowOf D) :=
  if ∃ i ∈ S, x i = a i then 0 else transformed (mask a x S)

theorem readCoeff_spec (a : RowOf D) (grid : Grid D) (order : List I)
    (hn : order.Nodup) (hall : order.toFinset = univ) (T : Table D) (S : Finset I) (x : RowOf D) :
    readCoeff a (inplaceSweep a grid order T).1 S x = coefficient a T S x := by
  unfold readCoeff
  split
  next h => exact (coefficient_vanishes _ _ _ _ h).symm
  next h =>
    have he : active a (mask a x S) univ = S := by
      ext i
      by_cases hi : i ∈ S
      · have hx : x i ≠ a i := fun e => h ⟨i, hi, e⟩
        simp [active, mask, hi, hx]
      · simp [active, mask, hi]
    rw [inplaceSweep_coefficient _ _ _ hn hall, he]
    apply mobius_congr
    intro U hU
    apply congrArg T
    funext i
    by_cases hi : i ∈ U
    · simp [mask, hi, hU hi]
    · simp [mask, hi]

theorem inplaceSweep_reconstruction (a : RowOf D) (grid : Grid D) (order : List I)
    (hn : order.Nodup) (hall : order.toFinset = univ) (T : Table D) (x : RowOf D) :
    T x = ∑ S : Finset I, readCoeff a (inplaceSweep a grid order T).1 S x := by
  simp_rw [readCoeff_spec a grid order hn hall]
  exact anchored_reconstruction a T x


variable [∀ i, Fintype (D i)]

def cellCount (D : I → Type) [∀ i, Fintype (D i)] := ∏ i, Fintype.card (D i)

theorem passRun_work (a : RowOf D) (grid : Grid D) (i : I) (T : Table D) :
    (passRun a grid i T).2 =
      cellCount D * (Fintype.card (D i) - 1) / Fintype.card (D i) ∧
    (passRun a grid i T).2 ≤ cellCount D := by
  let dom (j : I) := if j = i then univ.erase (a j) else (univ : Finset (D j))
  let cells := grid.rows.filter fun z => z i ≠ a i
  have hc : cells.toFinset = Fintype.piFinset dom := by
    ext z
    simp only [cells, List.mem_toFinset, List.mem_filter, grid.full, true_and,
      decide_eq_true_eq, Fintype.mem_piFinset]
    constructor
    · intro hz j
      by_cases hj : j = i
      · subst j; simp [dom, hz]
      · simp [dom, hj]
    · intro h; simpa [dom] using h i
  have he : (passRun a grid i T).2 = cells.toFinset.card := by
    rw [List.toFinset_card_of_nodup (grid.nodup.filter _)]
    exact (cells_spec a i _ grid.nodup T).2
  rw [he]
  refine ⟨?_, (card_le_univ _).trans_eq (by unfold RowOf cellCount; rw [Fintype.card_pi])⟩
  rw [hc, Fintype.card_piFinset, ← mul_prod_erase _ _ (mem_univ i)]
  have hp : (∏ j ∈ univ.erase i, (dom j).card) =
      ∏ j ∈ univ.erase i, Fintype.card (D j) := by
    apply prod_congr rfl
    intro j hj
    simp [dom, (mem_erase.mp hj).1]
  have pos : 0 < Fintype.card (D i) := Fintype.card_pos_iff.mpr ⟨a i⟩
  rw [hp, cellCount, ← mul_prod_erase _ (fun j => Fintype.card (D j)) (mem_univ i)]
  simp only [dom, ↓reduceIte, card_erase_of_mem (mem_univ _), card_univ, Nat.mul_assoc,
    Nat.mul_div_cancel_left _ pos]
  exact Nat.mul_comm _ _

theorem inplaceSweep_subtractions (a : RowOf D) (grid : Grid D) (order : List I)
    (hn : order.Nodup) (hall : order.toFinset = univ) (T : Table D) :
    (inplaceSweep a grid order T).2 =
      ∑ i, cellCount D * (Fintype.card (D i) - 1) / Fintype.card (D i) ∧
    (inplaceSweep a grid order T).2 ≤ Fintype.card I * cellCount D := by
  let cost (i : I) := cellCount D * (Fintype.card (D i) - 1) / Fintype.card (D i)
  have total (xs : List I) (hd : xs.Nodup) (t : Table D) :
      (inplaceSweep a grid xs t).2 = ∑ i ∈ xs.toFinset, cost i := by
    induction xs generalizing t with
    | nil => simp [inplaceSweep, countedFold]
    | cons i is ih =>
      obtain ⟨hi, hn'⟩ := List.nodup_cons.mp hd
      change (passRun a grid i t).2 + (inplaceSweep a grid is (inplacePass a grid i t)).2 = _
      rw [(passRun_work ..).1, ih hn', List.toFinset_cons,
        sum_insert (by simpa using hi : i ∉ is.toFinset)]
  rw [total order hn, hall]
  refine ⟨rfl, ?_⟩
  calc
    ∑ i, cost i ≤ ∑ _i : I, cellCount D := by
      apply sum_le_sum
      intro i _
      exact (passRun_work a grid i T).1.ge.trans (passRun_work a grid i T).2
    _ = _ := by simp

/-- A single dense buffer is threaded through all coordinates. The proof
below relates every vector mutation (including its counter) to the logical
cell assignment above. Row addressing has no rational arithmetic. -/
abbrev Buffer (grid : Grid D) := Vector ℚ grid.rows.length

def address (grid : Grid D) (z : RowOf D) : Fin grid.rows.length :=
  ⟨grid.rows.idxOf z, List.idxOf_lt_length_iff.mpr (grid.full z)⟩

def loadTable (grid : Grid D) (T : Table D) : Buffer grid :=
  Vector.ofFn fun j => T grid.rows[j.val]

def viewTable (grid : Grid D) (v : Buffer grid) (z : RowOf D) :=
  v[(address grid z).val]

omit [DecidableEq I] [∀ i, Fintype (D i)] in
theorem view_load (grid : Grid D) (T : Table D) : viewTable grid (loadTable grid T) = T := by
  funext z
  simp [viewTable, loadTable, address, List.getElem_idxOf]

def writeBuffer (a : RowOf D) (grid : Grid D) (i : I) (v : Buffer grid) (z : RowOf D) :
    Buffer grid × ℕ :=
  if z i = a i then (v, 0)
  else
    let value := diffOp a i (viewTable grid v) z
    (v.set (address grid z).val value (address grid z).isLt, 1)

def sweepBuffer (a : RowOf D) (grid : Grid D) (order : List I) (T : Table D) :=
  let r := countedFold (fun v i => countedFold (writeBuffer a grid i) v grid.rows)
    (loadTable grid T) order
  (viewTable grid r.1, r.2)

private theorem projectFold {A B J : Type} (view : A → B)
    (step : A → J → A × ℕ) (spec : B → J → B × ℕ)
    (agree : ∀ v j, Prod.map view id (step v j) = spec (view v) j)
    (v : A) (js : List J) :
    Prod.map view id (countedFold step v js) = countedFold spec (view v) js := by
  induction js generalizing v with
  | nil => rfl
  | cons j js ih =>
    simp only [countedFold, ← agree]
    have he := ih (step v j).1
    have fst := congrArg Prod.fst he
    have snd := congrArg Prod.snd he
    exact Prod.ext fst (congrArg (fun n => (step v j).2 + n) snd)

omit [∀ i, Fintype (D i)] in
theorem sweepBuffer_eq (a : RowOf D) (grid : Grid D) (order : List I) (T : Table D) :
    sweepBuffer a grid order T = inplaceSweep a grid order T := by
  have addr (x y : RowOf D) : (address grid x).val = (address grid y).val ↔ x = y := by
    constructor
    · intro he
      have h := congrArg (fun j : Fin grid.rows.length => grid.rows[j.val])
        (show address grid x = address grid y from Fin.ext he)
      simpa [address, List.getElem_idxOf] using h
    · exact fun h => congrArg (fun z => (address grid z).val) h
  have one (i : I) (v : Buffer grid) (z : RowOf D) :
      Prod.map (viewTable grid) id (writeBuffer a grid i v z) =
        writeCell a i (viewTable grid v) z := by
    by_cases he : z i = a i
    · simp [writeBuffer, writeCell, he]
    · simp only [writeBuffer, writeCell, ite_eq_right he, Prod.map, id_eq, Prod.mk.injEq, and_true]
      funext w
      simp [viewTable, Vector.getElem_set, addr, eq_comm]
  have many (v : Buffer grid) (i : I) :=
    projectFold (viewTable grid) (writeBuffer a grid i) (writeCell a i) (one i) v grid.rows
  have h := projectFold (viewTable grid)
    (fun v i => countedFold (writeBuffer a grid i) v grid.rows)
    (fun t i => passRun a grid i t) many (loadTable grid T) order
  rw [view_load] at h
  exact h

end Transform


section Factors

variable {I J : Type} [DecidableEq I] [DecidableEq J] {D : I → Type}

/-- A local index can be the subtype of a scope, or its numbered columns
with an explicit injection. Neither representation pads the table. -/
def restrictTo (e : J ↪ I) (x : RowOf D) : RowOf (fun j => D (e j)) := fun j => x (e j)

def liftTable (e : J ↪ I) (t : Table (fun j => D (e j))) : Table D := fun x => t (restrictTo e x)

private theorem mobius_map (e : J ↪ I) (f : Finset I → ℚ) (s : Finset J) :
    mobius f (s.map e) = mobius (fun U => f (U.map e)) s := by
  induction s using Finset.induction_on generalizing f with
  | empty => simp [mobius]
  | @insert i s hi ih =>
    rw [map_insert, mobius_insert _ _ (by simpa using hi : e i ∉ s.map e),
      mobius_insert _ _ hi, ih, ih f]
    simp only [map_insert]

theorem local_coefficient (e : J ↪ I) (a x : RowOf D) (t : Table (fun j => D (e j)))
    (s : Finset J) :
    coefficient a (liftTable e t) (s.map e) x =
      coefficient (restrictTo e a) t s (restrictTo e x) := by
  unfold coefficient
  rw [mobius_map]
  apply mobius_congr
  intro U _
  apply congrArg t
  funext j
  simp [mask, restrictTo]

variable [Fintype J]

def pullScope (e : J ↪ I) (S : Finset I) : Finset J := univ.filter fun j => e j ∈ S

omit [DecidableEq J] in
theorem outside_scope_zero (e : J ↪ I) (a x : RowOf D) (t : Table (fun j => D (e j)))
    (S : Finset I) (h : (pullScope e S).map e ≠ S) :
    coefficient a (liftTable e t) S x = 0 := by
  have hn : ¬ S ⊆ univ.map e := by
    intro hs
    apply h
    ext i
    constructor
    · intro hi
      obtain ⟨j, hj, rfl⟩ := mem_map.mp hi
      exact (mem_filter.mp hj).2
    · intro hi
      obtain ⟨j, _, rfl⟩ := mem_map.mp (hs hi)
      exact mem_map.mpr ⟨j, mem_filter.mpr ⟨mem_univ _, hi⟩, rfl⟩
  refine Eq.trans ?_ (mobius_local_zero _ (fun U => liftTable e t (mask a x U)) hn)
  apply mobius_congr
  intro U _
  apply congrArg t
  funext j
  simp [restrictTo, mask]

variable [∀ i, DecidableEq (D i)]

def scatter (e : J ↪ I) (a : RowOf D) (swept : Table (fun j => D (e j)))
    (S : Finset I) (x : RowOf D) : ℚ :=
  let s := pullScope e S
  if s.map e = S then readCoeff (restrictTo e a) swept s (restrictTo e x) else 0

theorem scatter_spec (e : J ↪ I) (a : RowOf D) (t : Table (fun j => D (e j)))
    (grid : Grid (fun j => D (e j))) (order : List J) (hn : order.Nodup)
    (hall : order.toFinset = univ) (S : Finset I) (x : RowOf D) :
    scatter e a (inplaceSweep (restrictTo e a) grid order t).1 S x =
      coefficient a (liftTable e t) S x := by
  unfold scatter
  dsimp only
  split
  next he =>
    rw [readCoeff_spec _ _ _ hn hall, ← local_coefficient, he]
  next he => exact (outside_scope_zero e a x t S he).symm

/-- One precomputed transform per factor. Only projection and lookup are
needed when reading a particular canonical key. -/
structure Factor (D : I → Type) where
  arity : ℕ
  col : Fin arity ↪ I
  data : Table (fun j => D (col j))
  grid : Grid (fun j => D (col j))

def transform (a : RowOf D) (b : Factor D) :=
  let table := sweepBuffer (restrictTo b.col a) b.grid (List.finRange b.arity) b.data
  scatter b.col a table.1

def aggregate {E : Type} [Fintype E] (a : RowOf D) (b : E → Factor D) (S : Finset I)
    (x : RowOf D) := ∑ e, transform a (b e) S x

def totalFactors {E : Type} [Fintype E] (b : E → Factor D) : Table D :=
  fun x => ∑ e, liftTable (b e).col (b e).data x

theorem sum_before_zero {E : Type} [Fintype E] (a : RowOf D) (b : E → Factor D)
    (S : Finset I) (x : RowOf D) :
    aggregate a b S x = coefficient a (totalFactors b) S x := by
  unfold aggregate coefficient totalFactors
  rw [mobius_sum univ (fun e U => liftTable (b e).col (b e).data (mask a x U))]
  apply sum_congr rfl
  intro e _
  unfold transform
  rw [sweepBuffer_eq]
  exact scatter_spec _ _ _ _ _ (List.nodup_finRange _) (by ext; simp) S x

end Factors


/-! ## Connected components and interface-free partitions

Partitions are labelled by arbitrary finite types. Only occupied labels count,
so relabelling cannot add empty tables or change the refinement order. -/

section Components

variable {I B C : Type} [Fintype I] [DecidableEq I] [DecidableEq B] [DecidableEq C]
  {D : I → Type}

def blocks (p : I → B) := (univ.image p).image (block p)

def Refines (p : I → B) (q : I → C) := ∀ i j, p i = p j → q i = q j

theorem refines_blocks {p : I → B} {q : I → C} (h : Refines p q) :
    ∀ U ∈ blocks p, ∃ V ∈ blocks q, U ⊆ V := by
  intro U hu
  obtain ⟨b, hb, rfl⟩ := mem_image.mp hu
  obtain ⟨i, _, rfl⟩ := mem_image.mp hb
  refine ⟨block q (q i), mem_image_of_mem _ (mem_image_of_mem _ (mem_univ _)), ?_⟩
  intro j hj
  exact mem_filter.mpr ⟨mem_univ _, h j i (mem_filter.mp hj).2⟩

theorem blocks_unique {p : I → B} {q : I → C} (h : Refines p q) (k : Refines q p) :
    blocks p = blocks q := by
  have eq (i : I) : block p (p i) = block q (q i) := by
    ext j
    simp only [block, mem_filter, mem_univ, true_and]
    exact ⟨h j i, k j i⟩
  simp only [blocks, image_image, Function.comp_def, eq]

def InterfaceFree (p : I → B) (f : Table D) :=
  ∃ (c : ℚ) (g : B → Table D),
    (∀ b x y, (∀ i, p i = b → x i = y i) → g b x = g b y) ∧
    ∀ x, f x = c + ∑ b ∈ univ.image p, g b x

def Hyperedge (a : RowOf D) (f : Table D) (S : Finset I) :=
  2 ≤ S.card ∧ ∃ x, coefficient a f S x ≠ 0

theorem additive_iff_edges (p : I → B) (a : RowOf D) (f : Table D) :
    InterfaceFree p f ↔ ∀ S, Hyperedge a f S → InBlock p S := by
  classical
  constructor
  · rintro ⟨c, g, localG, expr⟩ S ⟨hs, x, hx⟩
    by_contra cross
    apply hx
    have factor (U : Finset I) : f (mask a x U) =
        c + ∑ b ∈ univ.image p, g b (mask a x (U ∩ block p b)) := by
      rw [expr]
      congr 1
      apply sum_congr rfl
      intro b _
      apply localG
      intro i hi
      simp [mask, block, hi]
    change mobius (fun U => f (mask a x U)) S = 0
    rw [funext factor, mobius_add, mobius_sum (univ.image p)
      (fun b U => g b (mask a x (U ∩ block p b)))]
    have hem : ¬ S ⊆ (∅ : Finset I) := by
      intro hh
      have := card_le_card hh
      rw [card_empty] at this
      omega
    rw [mobius_local_zero ∅ (fun _ => c) hem, zero_add]
    apply sum_eq_zero
    intro b _
    apply mobius_local_zero (block p b) (fun U => g b (mask a x U))
    intro hb
    exact cross fun i hi j hj =>
      ((mem_filter.mp (hb hi)).2).trans (mem_filter.mp (hb hj)).2.symm
  · intro within
    let g (b : B) (x : RowOf D) := ∑ S : Finset I,
      if S.Nonempty ∧ S ⊆ block p b then coefficient a f S x else 0
    refine ⟨f a, g, ?_, ?_⟩
    · intro b x y hxy
      apply sum_congr rfl
      intro S _
      split
      next hs =>
        apply mobius_congr
        intro U hu
        apply congrArg f
        funext i
        by_cases hi : i ∈ U
        · simp [mask, hi, hxy i (mem_filter.mp (hs.2 (hu hi))).2]
        · simp [mask, hi]
      · rfl
    · intro x
      rw [anchored_reconstruction a f x]
      unfold g
      rw [sum_comm (s := univ.image p)]
      rw [← add_sum_erase _ _ (mem_univ (∅ : Finset I)),
        ← add_sum_erase (univ : Finset (Finset I)) (fun S =>
          ∑ b ∈ univ.image p, if S.Nonempty ∧ S ⊆ block p b then coefficient a f S x else 0)
          (mem_univ ∅)]
      have hm : mask a x ∅ = a := by funext i; simp [mask]
      have hc : coefficient a f ∅ x = f a := by simp [coefficient, mobius, hm]
      simp only [hc, Finset.not_nonempty_empty, false_and, ↓reduceIte, sum_const_zero, zero_add]
      congr 1
      apply sum_congr rfl
      intro S hs
      have ne := nonempty_iff_ne_empty.mpr (mem_erase.mp hs).1
      obtain ⟨i, hi⟩ := ne
      by_cases hz : coefficient a f S x = 0
      · simp [hz]
      have loc : InBlock p S := if h : 2 ≤ S.card then within S ⟨h, x, hz⟩
        else small_inBlock p (by omega)
      have sub : S ⊆ block p (p i) := fun j hj => mem_filter.mpr ⟨mem_univ _, loc j hj i hi⟩
      rw [sum_eq_single_of_mem (p i) (mem_image_of_mem _ (mem_univ i))]
      · simp [sub, show S.Nonempty from ⟨i, hi⟩]
      · intro b _ hb
        exact ite_eq_right fun h => hb (mem_filter.mp (h.2 hi)).2.symm

/-- Union by relabelling one component. The fold computes the equivalence
closure of the pair list, including all isolated coordinates. -/
def link (p : I → I) (ij : I × I) (k : I) :=
  if p k = p ij.2 then p ij.1 else p k

def joinAll (edges : List (I × I)) := edges.foldl link id

omit [Fintype I] [DecidableEq B] in
theorem joinAll_spec (edges : List (I × I)) (q : I → B) :
    Refines (joinAll edges) q ↔ ∀ e ∈ edges, q e.1 = q e.2 := by
  suffices ∀ p : I → I, Refines (edges.foldl link p) q ↔
      Refines p q ∧ ∀ e ∈ edges, q e.1 = q e.2 by
    have h : Refines (id : I → I) q := fun _ _ eq => congrArg q eq
    simpa only [joinAll, h, true_and] using this id
  induction edges with
  | nil => simp
  | cons e es ih =>
    intro p
    rw [List.foldl_cons, ih]
    have step : Refines (link p e) q ↔ Refines p q ∧ q e.1 = q e.2 := by
      constructor
      · intro h
        exact ⟨fun i j eq => h i j (by simp [link, eq]), h e.1 e.2 (by simp [link])⟩
      · rintro ⟨h, he⟩ i j eq
        unfold link at eq
        split_ifs at eq <;> unfold Refines at h <;> grind
    simp only [step, List.forall_mem_cons, and_assoc]

variable {n : ℕ}

def pairList (E : Finset (Finset (Fin n))) :=
  ((List.finRange n).flatMap fun i => (List.finRange n).map fun j => (i, j)).filter
    fun e => ∃ S ∈ E, e.1 ∈ S ∧ e.2 ∈ S

def connected (E : Finset (Finset (Fin n))) := joinAll (pairList E)

omit [DecidableEq B] in
theorem connected_spec (E : Finset (Finset (Fin n))) (q : Fin n → B) :
    Refines (connected E) q ↔ ∀ S ∈ E, InBlock q S := by
  have mem (i j : Fin n) : (i, j) ∈ pairList E ↔ ∃ S ∈ E, i ∈ S ∧ j ∈ S := by
    simp [pairList]
  rw [connected, joinAll_spec]
  constructor
  · exact fun h S hs i hi j hj => h (i, j) ((mem i j).mpr ⟨S, hs, hi, hj⟩)
  · rintro h ⟨i, j⟩ he
    obtain ⟨S, hs, hi, hj⟩ := (mem i j).mp he
    exact h S hs i hi j hj

variable {X : Fin n → Type}

theorem unique_finest (a : RowOf X) (f : Table X) (E : Finset (Finset (Fin n)))
    (spec : ∀ S, S ∈ E ↔ Hyperedge a f S) :
    InterfaceFree (connected E) f ∧
    (∀ {B : Type} [DecidableEq B] (q : Fin n → B), InterfaceFree q f → Refines (connected E) q) ∧
    ∀ q : Fin n → Fin n, InterfaceFree q f → Refines q (connected E) →
      blocks q = blocks (connected E) := by
  have iffQ {A : Type} [DecidableEq A] (q : Fin n → A) :
      InterfaceFree q f ↔ Refines (connected E) q := by
    rw [additive_iff_edges q a, connected_spec]
    simp_rw [spec]
  exact ⟨(iffQ _).mpr (fun _ _ h => h), fun q h => (iffQ q).mp h,
    fun q h k => blocks_unique k ((iffQ q).mp h)⟩

end Components


section Size

variable {I B C : Type} [Fintype I] [DecidableEq I] [DecidableEq B] [DecidableEq C]

theorem merge_table_inequality {u v : ℕ} (hu : 2 ≤ u) (hv : 2 ≤ v) : u + v ≤ u * v := by
  nlinarith

theorem binary_tie : 2 + 2 = (2 : ℕ) * 2 := rfl

theorem binary_tie_iff {u v : ℕ} (hu : 2 ≤ u) (hv : 2 ≤ v) :
    u + v = u * v ↔ u = 2 ∧ v = 2 := by
  constructor
  · intro he
    have h₁ := Nat.mul_le_mul_right v hu
    have h₂ := Nat.mul_le_mul_left u hv
    have eq : u = v := by omega
    subst v
    constructor <;> nlinarith
  · rintro ⟨rfl, rfl⟩
    exact binary_tie

theorem merge_table_strict {u v : ℕ} (hu : 2 ≤ u) (hv : 2 ≤ v)
    (hne : ¬ (u = 2 ∧ v = 2)) : u + v < u * v :=
  lt_of_le_of_ne (merge_table_inequality hu hv) (mt (binary_tie_iff hu hv).mp hne)

private theorem two_le_product {A : Type} (s : Finset A) (k : A → ℕ)
    (hne : s.Nonempty) (hk : ∀ i ∈ s, 2 ≤ k i) : 2 ≤ ∏ i ∈ s, k i := by
  calc
    2 = 2 ^ 1 := by simp
    _ ≤ 2 ^ s.card := Nat.pow_le_pow_right (by decide) (card_pos.mpr hne)
    _ = ∏ _i ∈ s, 2 := by simp
    _ ≤ _ := prod_le_prod hk

private theorem sum_le_product {A : Type} [DecidableEq A] (s : Finset A) (k : A → ℕ)
    (hk : ∀ i ∈ s, 2 ≤ k i) : ∑ i ∈ s, k i ≤ ∏ i ∈ s, k i := by
  induction s using Finset.induction_on with
  | empty => simp
  | @insert i s hi ih =>
    rw [sum_insert hi, prod_insert hi]
    by_cases h : s.Nonempty
    · have hs : ∀ j ∈ s, 2 ≤ k j := fun j hj => hk j (mem_insert_of_mem hj)
      exact (Nat.add_le_add_left (ih hs) _).trans
        (merge_table_inequality (hk i (mem_insert_self ..)) (two_le_product _ _ h hs))
    · simp [not_nonempty_iff_eq_empty.mp h]

def blockTableSize (p : I → B) (k : I → ℕ) :=
  ∑ b ∈ univ.image p, ∏ i ∈ block p b, k i

omit [DecidableEq I] in
theorem table_size_mono {p : I → B} {q : I → C} (h : Refines p q)
    (k : I → ℕ) (hk : ∀ i, 2 ≤ k i) :
    blockTableSize p k ≤ blockTableSize q k := by
  classical
  let w (b : B) := ∏ i ∈ block p b, k i
  have regroup : blockTableSize p k = ∑ c ∈ univ.image q, ∑ b ∈ (block q c).image p, w b := by
    have expand (c : C) : (block q c).image p =
        (univ.image p).filter fun b => b ∈ (block q c).image p := by
      ext b
      simp only [mem_filter, iff_and_self]
      intro hb
      obtain ⟨i, _, rfl⟩ := mem_image.mp hb
      exact mem_image_of_mem _ (mem_univ i)
    conv =>
      rhs
      arg 2
      ext c
      rw [expand, sum_filter]
    rw [sum_comm]
    apply sum_congr rfl
    intro b hb
    obtain ⟨i, _, rfl⟩ := mem_image.mp hb
    rw [sum_eq_single_of_mem (q i) (mem_image_of_mem _ (mem_univ i))]
    · exact (ite_eq_left (mem_image_of_mem p
        (show i ∈ block q (q i) from mem_filter.mpr ⟨mem_univ _, rfl⟩))).symm
    · intro c _ hc
      apply ite_eq_right
      intro hm
      obtain ⟨j, hj, he⟩ := mem_image.mp hm
      exact hc (((mem_filter.mp hj).2).symm.trans (h j i he))
  rw [regroup]
  apply sum_le_sum
  intro c _
  refine (sum_le_product _ w ?_).trans_eq ?_
  · intro b hb
    obtain ⟨i, _, rfl⟩ := mem_image.mp hb
    exact two_le_product _ _ ⟨i, mem_filter.mpr ⟨mem_univ _, rfl⟩⟩ (fun j _ => hk j)
  · have eq (b : B) (hb : b ∈ (block q c).image p) :
        block p b = (block q c).filter fun i => p i = b := by
      obtain ⟨j, hj, rfl⟩ := mem_image.mp hb
      ext i
      simp only [block, mem_filter, mem_univ, true_and]
      exact ⟨fun he => ⟨(h i j he).trans (mem_filter.mp hj).2, he⟩, And.right⟩
    calc
      ∏ b ∈ (block q c).image p, w b =
          ∏ b ∈ (block q c).image p, ∏ i ∈ (block q c).filter (fun i => p i = b), k i := by
        apply prod_congr rfl
        intro b hb
        unfold w
        rw [eq b hb]
      _ = _ := prod_fiberwise_of_maps_to (fun i hi => mem_image_of_mem p hi) k

theorem minimum_block_tables {n : ℕ} {X : Fin n → Type} [∀ i, Fintype (X i)]
    (a : RowOf X) (f : Table X) (E : Finset (Finset (Fin n)))
    (spec : ∀ S, S ∈ E ↔ Hyperedge a f S) (hk : ∀ i, 2 ≤ Fintype.card (X i))
    (q : Fin n → B) (hq : InterfaceFree q f) :
    blockTableSize (connected E) (fun i => Fintype.card (X i)) ≤
      blockTableSize q (fun i => Fintype.card (X i)) :=
  table_size_mono ((unique_finest a f E spec).2.1 q hq) _ hk

end Size


/-! ## M8. Truncation and task regret -/

section Truncation

variable {I B : Type} [Fintype I] [DecidableEq I] {D : I → Type}

open Classical in
noncomputable def kept (p : I → B) (a : RowOf D) (f : Table D) (x : RowOf D) :=
  ∑ S ∈ (univ : Finset (Finset I)).filter (InBlock p), coefficient a f S x

variable [∀ i, Fintype (D i)] [∀ i, DecidableEq (D i)]

def coeffSup (a : RowOf D) (f : Table D) (S : Finset I) :=
  (univ : Finset (RowOf D)).sup' ⟨a, mem_univ _⟩ fun x => |coefficient a f S x|

open Classical in
noncomputable def crossBlockSum (p : I → B) (Γ : Finset I → ℚ) :=
  ∑ S ∈ (univ : Finset (Finset I)).filter (fun S => ¬ InBlock p S), Γ S

noncomputable def delta (p : I → B) (a : RowOf D) (f : Table D) :=
  crossBlockSum p (coeffSup a f)

omit [∀ i, DecidableEq (D i)] in
theorem truncation_bound (p : I → B) (a : RowOf D) (f : Table D) (x : RowOf D) :
    |f x - kept p a f x| ≤ delta p a f := by
  classical
  have e := sum_filter_add_sum_filter_not (univ : Finset (Finset I)) (InBlock p)
    (fun S => coefficient a f S x)
  rw [anchored_reconstruction a f x, ← e, kept, add_sub_cancel_left]
  apply (Finset.abs_sum_le_sum_abs ..).trans
  apply sum_le_sum
  intro S _
  exact le_sup' (fun z => |coefficient a f S z|) (mem_univ x)

omit [∀ i, DecidableEq (D i)] in
theorem truncation_estimate_bound (p : I → B) (a : RowOf D) (f est : Table D)
    (eKept : ℚ) (fit : ∀ x, |kept p a f x - est x| ≤ eKept) (x : RowOf D) :
    |f x - est x| ≤ delta p a f + eKept :=
  (abs_sub_le _ (kept p a f x) _).trans (add_le_add (truncation_bound p a f x) (fit x))

/-- Complete trajectory distributions. The same feasible (visibility-respecting)
policy type, paths and weights are used throughout both comparisons. -/
structure Task (P Ω : Type) [Fintype Ω] (H : ℕ) (D : I → Type) where
  path : P → Ω → Fin H → RowOf D
  weight : P → Ω → ℚ
  nonneg : ∀ p ω, 0 ≤ weight p ω
  normalized : ∀ p, ∑ ω, weight p ω = 1

variable {P Ω : Type} [Fintype Ω] {H : ℕ}

def policyLoss (t : Task P Ω H D) (f : Table D) (p : P) :=
  ∑ ω, t.weight p ω * ∑ h, f (t.path p ω h)

omit [Fintype I] [DecidableEq I] [∀ i, Fintype (D i)] [∀ i, DecidableEq (D i)] in
theorem loss_stability (t : Task P Ω H D) (f g : Table D) (p : P) (b : ℚ)
    (bound : ∀ x, |f x - g x| ≤ b) :
    |policyLoss t f p - policyLoss t g p| ≤ H * b := by
  unfold policyLoss
  rw [← sum_sub_distrib]
  apply (Finset.abs_sum_le_sum_abs ..).trans
  calc
    _ ≤ ∑ ω, t.weight p ω * (H * b) := by
      apply sum_le_sum
      intro ω _
      rw [← mul_sub, abs_mul, abs_of_nonneg (t.nonneg p ω), ← sum_sub_distrib]
      apply mul_le_mul_of_nonneg_left _ (t.nonneg p ω)
      apply (Finset.abs_sum_le_sum_abs ..).trans
      simpa using (sum_le_sum (s := (univ : Finset (Fin H)))
        (fun h _ => bound (t.path p ω h)))
    _ = _ := by rw [← sum_mul, t.normalized, one_mul]

omit [∀ i, DecidableEq (D i)] in
theorem truncation_task_regret (t : Task P Ω H D) (p : I → B) (a : RowOf D) (f est : Table D)
    (eKept ζ : ℚ) (fit : ∀ x, |kept p a f x - est x| ≤ eKept)
    (chosen : P) (near : ∀ q, policyLoss t est chosen ≤ policyLoss t est q + ζ) (q : P) :
    policyLoss t f chosen - policyLoss t f q ≤ ζ + 2 * H * (delta p a f + eKept) := by
  have all := truncation_estimate_bound p a f est eKept fit
  have h₁ := (abs_le.mp (loss_stability t f est chosen _ all)).2
  have h₂ := (abs_le.mp (loss_stability t f est q _ all)).1
  linarith [near q]

open AlayaFormal.Stage4Reconstruction.OperationalConfidenceBridge in
omit [∀ i, DecidableEq (D i)] in
/-- Uniform inequalities express both envelopes without assuming the confidence
region is finite or that either supremum over kernels is attained. -/
theorem truncation_confidence_envelope_regret {A K : ℕ} (C : Set (Kernel A K))
    {truth : Kernel A K} (covered : truth ∈ C) (t : Task P Ω H D)
    (p : I → B) (a : RowOf D) (f : Kernel A K → Table D) (est : Table D)
    (Γ : Finset I → ℚ) (eKept ζ : ℚ)
    (envelope : ∀ k ∈ C, ∀ S, ¬ InBlock p S → ∀ z, |coefficient a (f k) S z| ≤ Γ S)
    (fit : ∀ k ∈ C, ∀ x, |kept p a (f k) x - est x| ≤ eKept)
    (chosen : P) (near : ∀ q, policyLoss t est chosen ≤ policyLoss t est q + ζ) :
    (∀ x, |f truth x - est x| ≤ crossBlockSum p Γ + eKept) ∧
    ∀ q, policyLoss t (f truth) chosen - policyLoss t (f truth) q ≤
      ζ + 2 * H * (crossBlockSum p Γ + eKept) := by
  have hd : delta p a (f truth) ≤ crossBlockSum p Γ := by
    classical
    unfold delta crossBlockSum
    apply sum_le_sum
    intro S hs
    apply Finset.sup'_le
    exact fun z _ => envelope truth covered S (mem_filter.mp hs).2 z
  have bound := add_le_add_left hd eKept
  constructor
  · exact fun x => (truncation_estimate_bound p a (f truth) est eKept
      (fit truth covered) x).trans bound
  · intro q
    apply (truncation_task_regret t p a (f truth) est eKept ζ (fit truth covered) chosen near q).trans
    exact add_le_add_right (mul_le_mul_of_nonneg_left bound (by positivity)) _

/-- With one coordinate every term is kept. A reversed estimate still
selects the strictly worse action even at horizon one. -/
def oneStep : Task Bool Unit 1 (fun _ : Fin 1 => Bool) where
  path p _ _ _ := p
  weight _ _ := 1
  nonneg _ _ := by decide
  normalized _ := by simp

theorem omitting_kept_error_fails :
    let a : Fin 1 → Bool := fun _ => false
    let f : Table (fun _ : Fin 1 => Bool) := fun x => if x 0 then 1 else 0
    let est : Table (fun _ : Fin 1 => Bool) := fun x => 1 - f x
    (∀ q, policyLoss oneStep est true ≤ policyLoss oneStep est q) ∧
    (∀ x, |kept id a f x - est x| ≤ 1) ∧
    policyLoss oneStep f true - policyLoss oneStep f false > 0 + 2 * 1 * delta id a f := by
  classical
  intro a f est
  have loc (S : Finset (Fin 1)) : InBlock id S := fun _ _ _ _ => Subsingleton.elim _ _
  have zero : delta id a f = 0 := by simp [delta, crossBlockSum, loc]
  refine ⟨?_, ?_, ?_⟩
  · intro q; cases q <;> norm_num [policyLoss, oneStep, est, f]
  · intro x
    have eq : kept id a f x = f x := by
      simpa [kept, loc] using (anchored_reconstruction a f x).symm
    rw [eq]
    cases h : x 0 <;> norm_num [est, f, h]
  · norm_num [zero, policyLoss, f, oneStep]

end Truncation

section TransitionReplacement

open AlayaFormal.Stage4Reconstruction.OperationalConfidenceBridge

variable {A K : ℕ} {I : Type} {D : I → Type}

/-- The two cost tables read the same history, action and outcome, and share
the terminal loss. Only the true interpreter needs a P3 range certificate. -/
noncomputable def tableInterpreter (row : History A K → Fin A → Fin K → RowOf D)
    (terminal : History A K → ℝ) (f : Table D) : Interpreter A K where
  step h a y := f (row h a y)
  terminal := terminal

theorem table_value_stability (row : History A K → Fin A → Fin K → RowOf D)
    (terminal : History A K → ℝ) (f est : Table D) (b : ℚ)
    (bound : ∀ x, |f x - est x| ≤ b) {q : Kernel A K} (hq : ∀ a, Simplex (q a))
    (π : Selector A K) (H : ℕ) (h : History A K) :
    |value (tableInterpreter row terminal f) q π H h -
      value (tableInterpreter row terminal est) q π H h| ≤ H * (b : ℝ) := by
  induction H generalizing h with
  | zero => simp [value, tableInterpreter]
  | succ t ih =>
    rw [value, value, ← sum_sub_distrib]
    apply (Finset.abs_sum_le_sum_abs ..).trans
    calc
      _ ≤ ∑ y, q (π h) y * ((↑(t + 1) : ℝ) * b) := by
        apply sum_le_sum
        intro y _
        rw [← mul_sub, abs_mul, abs_of_nonneg ((hq _).1 y)]
        apply mul_le_mul_of_nonneg_left _ ((hq _).1 y)
        rw [add_sub_add_comm]
        apply (abs_add_le ..).trans
        have step : |(tableInterpreter row terminal f).step h (π h) y -
            (tableInterpreter row terminal est).step h (π h) y| ≤ (b : ℝ) := by
          simp only [tableInterpreter]
          exact_mod_cast bound (row h (π h) y)
        apply (add_le_add step (ih ((π h, y) :: h))).trans
        push_cast
        apply le_of_eq
        ring
      _ = _ := by rw [← sum_mul, (hq _).2, one_mul]

/-- Transfer near-optimality to the true cost under the estimated kernel first.
P3 then replaces that kernel with sensitivity D_H on the same safe policies. -/
theorem truncation_and_transition_replacement_regret {B : Type} [Fintype I] [DecidableEq I]
    [∀ i, Fintype (D i)] (part : I → B) (a : RowOf D) (f est : Table D)
    (eKept : ℚ) (fit : ∀ x, |kept part a f x - est x| ≤ eKept)
    (row : History A K → Fin A → Fin K → RowOf D) (terminal : History A K → ℝ)
    {u cap r ζ : ℝ} (hi : Bounded (tableInterpreter row terminal f) u cap)
    {p q : Kernel A K} (hp : ∀ i, Simplex (p i)) (hq : ∀ i, Simplex (q i))
    (htv : ∀ i, l1 (p i) (q i) / 2 ≤ r) (H : ℕ)
    (safe : Finset (Selector A K)) {π : Selector A K} (hs : π ∈ safe)
    (near : ∀ σ ∈ safe, value (tableInterpreter row terminal est) q π H [] ≤
      value (tableInterpreter row terminal est) q σ H [] + ζ) :
    value (tableInterpreter row terminal f) p π H [] -
      safe.inf' ⟨π, hs⟩ (fun σ => value (tableInterpreter row terminal f) p σ H []) ≤
        ζ + 2 * H * (↑(delta part a f + eKept) : ℝ) + 2 * sensitivity H u cap * r := by
  have stable (σ : Selector A K) := table_value_stability row terminal f est _
    (truncation_estimate_bound part a f est eKept fit) hq σ H []
  apply p3_sampling_execution_bridge_regret hi hp hq htv H safe hs
  intro σ hσ
  linarith [near σ hσ, (abs_le.mp (stable π)).2, (abs_le.mp (stable σ)).1]

end TransitionReplacement


section Discovery

variable {n m : ℕ} {X : Fin n → Type} [∀ i, DecidableEq (X i)]

def pad (a : RowOf X) {k : ℕ} (e : Fin k ↪ Fin n) (z : RowOf (fun j => X (e j))) :=
  (List.finRange k).foldr (fun j acc => Function.update acc (e j) (z j)) a

omit [∀ i, DecidableEq (X i)] in
theorem pad_mask (a x : RowOf X) {k : ℕ} (e : Fin k ↪ Fin n) (S : Finset (Fin n))
    (hs : S ⊆ univ.map e) :
    pad a e (restrictTo e (mask a x S)) = mask a x S := by
  funext i
  have general (js : List (Fin k)) :
      (js.foldr (fun j acc => Function.update acc (e j) (mask a x S (e j))) a) i =
        if ∃ j ∈ js, e j = i then mask a x S i else a i := by
    induction js with
    | nil => simp
    | cons j js ih =>
      by_cases h : i = e j
      · subst i; simp
      · simp [Function.update_of_ne h, ih, Ne.symm h, or_and_right, exists_or]
  unfold pad restrictTo
  rw [general]
  split
  · rfl
  next hn =>
    have h : i ∉ S := fun hi => by
      obtain ⟨j, _, he⟩ := mem_map.mp (hs hi)
      exact hn ⟨j, by simp, he⟩
    simp [mask, h]

def candidateRows (a : RowOf X) (b : Fin m → Factor X) :=
  (List.finRange m).flatMap fun j => (b j).grid.rows.map (pad a (b j).col)

/-- Only rows of local tables supply keys. No global product enumeration.
For a candidate support, test the sum at the single padded row. -/
def discoverEdges (a : RowOf X) (b : Fin m → Factor X) :=
  let tables := materialize (Equiv.refl (Fin m)) (fun j => transform a (b j))
  let coeff := fun S x => ∑ j, tables j S x
  ((candidateRows a b).filter (fun x =>
    let S := active a x univ
    2 ≤ S.card ∧ coeff S x ≠ 0)).toFinset.image fun x => active a x univ

theorem discoverEdges_spec (a : RowOf X) (b : Fin m → Factor X) (S : Finset (Fin n)) :
    S ∈ discoverEdges a b ↔ Hyperedge a (totalFactors b) S := by
  have sumEq (U : Finset (Fin n)) (y : RowOf X) :
      (∑ j, transform a (b j) U y) = coefficient a (totalFactors b) U y := sum_before_zero a b U y
  simp only [discoverEdges, materialize_apply, mem_image, List.mem_toFinset, List.mem_filter, decide_eq_true_eq,
    sumEq]
  constructor
  · rintro ⟨x, ⟨_, h, hx⟩, rfl⟩
    exact ⟨h, x, hx⟩
  · rintro ⟨hs, x, hx⟩
    have he : ∃ j, S ⊆ univ.map (b j).col := by
      by_contra! miss
      apply hx
      unfold coefficient totalFactors
      rw [mobius_sum univ (fun j U => liftTable (b j).col (b j).data (mask a x U))]
      apply sum_eq_zero
      intro j _
      apply outside_scope_zero
      intro eq
      apply miss j
      rw [← eq]
      intro i hi
      obtain ⟨u, _, rfl⟩ := mem_map.mp hi
      exact mem_map.mpr ⟨u, mem_univ _, rfl⟩
    obtain ⟨j, hj⟩ := he
    have ha : active a (mask a x S) univ = S := by
      ext i
      by_cases hi : i ∈ S
      · have hne : x i ≠ a i := fun e => hx (coefficient_vanishes _ _ _ _ ⟨i, hi, e⟩)
        simp [active, mask, hi, hne]
      · simp [active, mask, hi]
    have eq : coefficient a (totalFactors b) S (mask a x S) =
        coefficient a (totalFactors b) S x := by
      apply mobius_congr
      intro U hU
      apply congrArg (totalFactors b)
      funext i
      by_cases hi : i ∈ U
      · simp [mask, hi, hU hi]
      · simp [mask, hi]
    refine ⟨mask a x S, ⟨?_, by rw [ha, eq]; exact ⟨hs, hx⟩⟩, ha⟩
    exact List.mem_flatMap.mpr ⟨j, by simp,
      List.mem_map.mpr ⟨_, (b j).grid.full _, pad_mask a x (b j).col S hj⟩⟩

theorem discovery_finest (a : RowOf X) (b : Fin m → Factor X) :
    let p := connected (discoverEdges a b)
    InterfaceFree p (totalFactors b) ∧
    ∀ {B : Type} [DecidableEq B] (q : Fin n → B), InterfaceFree q (totalFactors b) → Refines p q := by
  have h := unique_finest a (totalFactors b) _ (discoverEdges_spec a b)
  exact ⟨h.1, h.2.1⟩

end Discovery


section Witnesses

abbrev Bit := Fin 2
abbrev Binary := fun _ : Fin 2 => Bit
abbrev MixedDomain := fun i : Fin 3 => Fin (if i = 2 then 3 else 2)

def firstPair : Fin 2 ↪ Fin 3 := ⟨fun i => i.castSucc, by
  intro i j h
  exact Fin.ext (congrArg (fun k : Fin 3 => k.val) h)⟩

def lastPair : Fin 2 ↪ Fin 3 := ⟨Fin.succ, by
  intro i j h
  exact Fin.ext (Nat.succ.inj (congrArg Fin.val h))⟩

def pairRow {D : Fin 2 → Type} (x : D 0) (y : D 1) : RowOf D :=
  fun i => Fin.cases x (fun j => Fin.cases y (fun k => Fin.elim0 k) j) i

def binaryGrid : Grid Binary where
  rows := [pairRow 0 0, pairRow 0 1, pairRow 1 0, pairRow 1 1]
  nodup := by decide +kernel
  full := by decide +kernel

def xyGrid : Grid (fun j => MixedDomain (firstPair j)) where
  rows := [pairRow 0 0, pairRow 0 1, pairRow 1 0, pairRow 1 1]
  nodup := by decide +kernel
  full := by decide +kernel

def yzGrid : Grid (fun j => MixedDomain (lastPair j)) where
  rows := [pairRow 0 0, pairRow 0 1, pairRow 0 2, pairRow 1 0, pairRow 1 1, pairRow 1 2]
  nodup := by decide +kernel
  full := by decide +kernel

def g₁ (x y : Bit) : ℚ := x.val * (y.val : ℚ)
def g₂ (x y : Bit) : ℚ := (x.val : ℚ) + y.val - g₁ x y

def mixedFactors (i : Fin 3) : Factor MixedDomain :=
  if i = 0 then ⟨2, firstPair, fun z => g₁ (z 0) (z 1), xyGrid⟩
  else if i = 1 then ⟨2, firstPair, fun z => g₂ (z 0) (z 1), xyGrid⟩
  else ⟨2, lastPair, fun z => 2 * ((z 0).val : ℚ) * (z 1).val, yzGrid⟩

def origin : RowOf MixedDomain := fun _ => ⟨0, by split <;> decide⟩

set_option maxHeartbeats 3000000 in
set_option maxRecDepth 8192 in
theorem mixed_domain_discovery :
    let edges := discoverEdges origin mixedFactors
    let p := connected edges
    edges = {{1, 2}} ∧ blocks p = {{0}, {1, 2}} ∧
    InterfaceFree p (totalFactors mixedFactors) ∧
    ∀ q : Fin 3 → Fin 3, InterfaceFree q (totalFactors mixedFactors) → Refines p q := by
  intro edges p
  have he : discoverEdges origin mixedFactors = {{1, 2}} := by decide +kernel
  have hf := discovery_finest origin mixedFactors
  refine ⟨he, ?_, hf.1, fun q => hf.2 q⟩
  unfold p edges
  rw [he]
  decide +kernel

def binaryTransform (g : Bit → Bit → ℚ) :=
  (inplaceSweep (fun _ => 0) binaryGrid [0, 1] (fun z => g (z 0) (z 1))).1

def binarySum (z : RowOf Binary) := g₁ (z 0) (z 1) + g₂ (z 0) (z 1)

set_option maxHeartbeats 1000000 in
theorem c97a_nonnegative_factors_cancel_interaction :
    (∀ x y, 0 ≤ g₁ x y ∧ 0 ≤ g₂ x y) ∧
    binaryTransform g₁ (fun _ => 1) = 1 ∧ binaryTransform g₂ (fun _ => 1) = -1 ∧
    (∀ z, binarySum z = ((z 0).val : ℚ) + (z 1).val) ∧
    (∀ z, coefficient (fun _ => 0) binarySum {0, 1} z = 0) ∧
    InterfaceFree id binarySum ∧ blocks (id : Fin 2 → Fin 2) = {{0}, {1}} := by
  have eq (z : RowOf Binary) : binarySum z = ((z 0).val : ℚ) + (z 1).val := by
    unfold binarySum g₂
    ring
  have h : InterfaceFree id binarySum := by
    refine ⟨0, fun i z => ((z i).val : ℚ), ?_, ?_⟩
    · intro b x y hx; dsimp only; rw [hx b rfl]
    · intro x; simp [eq, Fin.sum_univ_two]
  refine ⟨by decide +kernel, by decide +kernel, by decide +kernel, eq, ?_, h, by decide +kernel⟩
  intro z
  by_contra hn
  have loc := (additive_iff_edges id (fun _ => 0) binarySum).mp h {0, 1}
    ⟨by decide, z, hn⟩
  exact (by decide : (0 : Fin 2) ≠ 1) (loc 0 (by simp) 1 (by simp))

abbrev Triple := Bit × Bit × Bit

def evenParity : Finset Triple := {(0,0,0), (0,1,1), (1,0,1), (1,1,0)}

def parityCost (z : Triple) : ℕ := z.1.val + z.2.1.val + z.2.2.val

theorem c97b_pairwise_full_even_parity_non_rectangular :
    evenParity.card = 4 ∧ evenParity.card < Fintype.card Triple ∧ Fintype.card Triple = 8 ∧
    evenParity.image (fun z => (z.1, z.2.1)) = univ ∧
    evenParity.image (fun z => (z.1, z.2.2)) = univ ∧ evenParity.image Prod.snd = univ ∧
    (univ : Finset (Bit × Bit)).card = 4 ∧
    (∃ f g h : Bit → ℕ, ∀ z, parityCost z = f z.1 + g z.2.1 + h z.2.2) ∧
    evenParity ≠ (evenParity.image Prod.fst) ×ˢ
      ((evenParity.image (fun z => z.2.1)) ×ˢ (evenParity.image (fun z => z.2.2))) := by
  refine ⟨by decide, by decide, by decide, by decide, by decide, by decide, by decide,
    ⟨Fin.val, Fin.val, Fin.val, fun _ => rfl⟩, by decide⟩

end Witnesses

end AlayaFormal.Stage4Reconstruction.AnchoredInteractionDiscovery
