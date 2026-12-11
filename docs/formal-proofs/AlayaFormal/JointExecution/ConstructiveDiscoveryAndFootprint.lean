module

public import Mathlib

@[expose] public section

namespace AlayaFormal.JointExecution.ConstructiveDiscovery

open Finset
open scoped BigOperators

section Footprint

variable {X Y K V O I : Type*}

def valueCount [DecidableEq Y] (C : Finset X) (test : X → Y) (v : Y) :=
  (C.filter fun x => test x = v).card

theorem bucket_conflict_iff_two_values [DecidableEq Y] (C : Finset X) (test : X → Y) :
    (∃ u v, u ≠ v ∧ 0 < valueCount C test u ∧ 0 < valueCount C test v) ↔
      ∃ x ∈ C, ∃ y ∈ C, test x ≠ test y := by
  simp only [valueCount, Finset.card_pos, Finset.filter_nonempty_iff]
  constructor
  · rintro ⟨u, v, huv, ⟨x, hx, rfl⟩, y, hy, rfl⟩
    exact ⟨x, hx, y, hy, huv⟩
  · rintro ⟨x, hx, y, hy, h⟩
    exact ⟨_, _, h, ⟨_, hx, rfl⟩, _, hy, rfl⟩

/-- Keys include the predicates used for range reads and existence guards.
An absent result is an ordinary observable answer (e.g. in an Option-valued environment). -/
inductive QueryTree (K V O : Type*) where
  | done (out : O)
  | read (key : K) (next : V → QueryTree K V O)

abbrev Env (K V : Type*) := K → V

def execute (E : Env K V) : QueryTree K V O → List (K × V) × O
  | .done o => ([], o)
  | .read k next =>
    let value := E k
    let tail := execute E (next value)
    ((k, value) :: tail.1, tail.2)

def footprint [DecidableEq K] (t : QueryTree K V O) (E : Env K V) : Finset K :=
  ((execute E t).1.map Prod.fst).toFinset

theorem deterministic_trace_frame [DecidableEq K] (t : QueryTree K V O) (E E' : Env K V)
    (h : ∀ k ∈ footprint t E, E' k = E k) :
    execute E' t = execute E t ∧ footprint t E' = footprint t E := by
  suffices he : execute E' t = execute E t by exact ⟨he, by simp [footprint, he]⟩
  induction t with
  | done o => rfl
  | read k next ih =>
    have hk : E' k = E k := h k (by simp [footprint, execute])
    have ht := ih (E k) (fun j hj => h j (by simpa [footprint, execute] using
      (Or.inr hj : j = k ∨ j ∈ footprint (next (E k)) E)))
    simp only [execute, hk, ht]

def inverseReads [DecidableEq K] (tasks : Finset I) (t : I → QueryTree K V O)
    (E : Env K V) (k : K) := tasks.filter fun i => k ∈ footprint (t i) E

def affected [DecidableEq K] [DecidableEq I] (tasks : Finset I) (t : I → QueryTree K V O)
    (E : Env K V) (W : Finset K) := W.biUnion (inverseReads tasks t E)

theorem changed_output_mem_affected [DecidableEq K] [DecidableEq I]
    (tasks : Finset I) (t : I → QueryTree K V O) (E E' : Env K V) (W : Finset K)
    (hw : ∀ k ∉ W, E' k = E k) {i : I} (hi : i ∈ tasks)
    (hc : (execute E' (t i)).2 ≠ (execute E (t i)).2) : i ∈ affected tasks t E W := by
  by_contra h
  apply hc
  apply congrArg Prod.snd
  apply (deterministic_trace_frame (t i) E E' _).1
  intro k hk
  apply hw
  intro hkw
  exact h (Finset.mem_biUnion.mpr ⟨k, hkw, Finset.mem_filter.mpr ⟨hi, hk⟩⟩)

end Footprint

section BlackBox

variable {X : Type*} [Fintype X] [DecidableEq X]

def spike (z : X) (x : X) := decide (x = z)

omit [Fintype X] in
theorem unseen_spike (t : QueryTree X Bool Bool) {z : X}
    (h : z ∉ footprint t (fun _ => false)) :
    execute (spike z) t = execute (fun _ => false) t := by
  apply (deterministic_trace_frame t _ _ _).1
  intro k hk
  have hn : k ≠ z := fun e => h (e ▸ hk)
  simp [spike, hn]

theorem deterministic_spike_lower_bound (t : QueryTree X Bool Bool)
    (h : (execute (fun _ => false) t).1.length < Fintype.card X) :
    (execute (fun _ => false) t).2 = true ∨ ∃ z, (execute (spike z) t).2 = false := by
  have hc : (footprint t (fun _ => false)).card < (Finset.univ : Finset X).card := by
    simpa [footprint] using lt_of_le_of_lt
      (List.toFinset_card_le ((execute (fun _ => false) t).1.map Prod.fst))
      (by simpa using h : ((execute (fun _ => false) t).1.map Prod.fst).length < Fintype.card X)
  obtain ⟨z, _, hz⟩ := Finset.exists_mem_notMem_of_card_lt_card hc
  cases hb : (execute (fun _ => false) t).2 with
  | false => exact Or.inr ⟨z, by rw [unseen_spike t hz, hb]⟩
  | true => exact Or.inl rfl

def accepts (t : QueryTree X Bool Bool) (E : Env X Bool) : ℝ :=
  if (execute E t).2 then 1 else 0

theorem randomized_spike_lower_bound {I : Type*} [Fintype I]
    (trees : I → QueryTree X Bool Bool) (p : I → ℝ) (hp : ∀ i, 0 ≤ p i)
    (hmass : ∑ i, p i = 1) (q : ℕ)
    (hq : ∀ i, (execute (fun _ => false) (trees i)).1.length ≤ q)
    (δ : ℝ) (hz : (∑ i, p i * accepts (trees i) (fun _ => false)) ≤ δ)
    (hs : ∀ z : X, 1 - δ ≤ ∑ i, p i * accepts (trees i) (spike z)) :
    (1 - 2 * δ) * Fintype.card X ≤ q := by
  classical
  let seen (i : I) := footprint (trees i) (fun _ => false)
  have size (i : I) : (seen i).card ≤ q := by
    exact (List.toFinset_card_le _).trans (by simpa using hq i)
  have one (i : I) (z : X) : accepts (trees i) (spike z) ≤
      (if z ∈ seen i then (1 : ℝ) else 0) + accepts (trees i) (fun _ => false) := by
    by_cases h : z ∈ seen i
    · simp only [h, ite_true, accepts]
      split <;> split <;> norm_num
    · simp [h, accepts, unseen_spike (trees i) h]
  have allRows : (∑ z : X, ∑ i, p i * accepts (trees i) (spike z)) ≤
      (q : ℝ) + Fintype.card X * ∑ i, p i * accepts (trees i) (fun _ => false) := by
    rw [Finset.sum_comm]
    calc
      _ ≤ ∑ i, p i * (∑ z : X,
          ((if z ∈ seen i then (1 : ℝ) else 0) + accepts (trees i) (fun _ => false))) := by
        apply Finset.sum_le_sum
        intro i _
        rw [Finset.mul_sum]
        exact Finset.sum_le_sum fun z _ => mul_le_mul_of_nonneg_left (one i z) (hp i)
      _ ≤ ∑ i, p i * ((q : ℝ) + Fintype.card X * accepts (trees i) (fun _ => false)) := by
        apply Finset.sum_le_sum
        intro i _
        apply mul_le_mul_of_nonneg_left _ (hp i)
        rw [Finset.sum_add_distrib]
        simp only [Finset.sum_boole, Finset.filter_mem_eq_inter, Finset.univ_inter,
          Finset.sum_const, Finset.card_univ, nsmul_eq_mul]
        gcongr
        exact_mod_cast size i
      _ = _ := by
        simp only [mul_add, Finset.sum_add_distrib, ← Finset.sum_mul, hmass, one_mul,
          Finset.mul_sum]
        congr 1
        apply Finset.sum_congr rfl
        intro i _
        ring
  have lower := Finset.sum_le_sum (s := (Finset.univ : Finset X)) (fun z _ => hs z)
  simp only [Finset.sum_const, Finset.card_univ, nsmul_eq_mul] at lower
  have upper := mul_le_mul_of_nonneg_left hz (Nat.cast_nonneg (α := ℝ) (Fintype.card X))
  linarith

theorem blackbox_spike_query_lower_bounds {m : ℕ} {I : Type*} [Fintype I]
    (trees : I → QueryTree (Fin m → Bool) Bool Bool) (p : I → ℝ) (hp : ∀ i, 0 ≤ p i)
    (hmass : ∑ i, p i = 1) (q : ℕ)
    (hq : ∀ i, (execute (fun _ => false) (trees i)).1.length ≤ q)
    (δ : ℝ) (hz : (∑ i, p i * accepts (trees i) (fun _ => false)) ≤ δ)
    (hs : ∀ z, 1 - δ ≤ ∑ i, p i * accepts (trees i) (spike z)) :
    (1 - 2 * δ) * (2 : ℝ)^m ≤ q := by
  simpa using randomized_spike_lower_bound trees p hp hmass q hq δ hz hs

end BlackBox

section Expansion

variable {J : Type*}

def zeta (b : Finset J → ℚ) (S : Finset J) := ∑ T ∈ S.powerset, b T

def mobius (f : Finset J → ℚ) (S : Finset J) : ℚ :=
  ∑ T ∈ S.powerset, (-1 : ℚ) ^ (S.card - T.card) * f T

theorem mobius_congr {f g : Finset J → ℚ} {S : Finset J}
    (h : ∀ T ⊆ S, f T = g T) : mobius f S = mobius g S := by
  exact Finset.sum_congr rfl fun T ht => by rw [h T (Finset.mem_powerset.mp ht)]

theorem mobius_add (f g : Finset J → ℚ) (S : Finset J) :
    mobius (fun T => f T + g T) S = mobius f S + mobius g S := by
  simp [mobius, mul_add, Finset.sum_add_distrib]

theorem mobius_sub (f g : Finset J → ℚ) (S : Finset J) :
    mobius (fun T => f T - g T) S = mobius f S - mobius g S := by
  simp [mobius, mul_sub, Finset.sum_sub_distrib]

variable [DecidableEq J]

/-- Deleting or inserting the distinguished coordinate pairs the opposite signs. -/
theorem mobius_insert (f : Finset J → ℚ) (S : Finset J) {i : J} (hi : i ∉ S) :
    mobius f (insert i S) = mobius (fun T => f (insert i T)) S - mobius f S := by
  unfold mobius
  rw [Finset.sum_powerset_insert hi, Finset.card_insert_of_notMem hi]
  have leftSum : (∑ T ∈ S.powerset, (-1 : ℚ) ^ (S.card + 1 - T.card) * f T) =
      -(∑ T ∈ S.powerset, (-1 : ℚ) ^ (S.card - T.card) * f T) := by
    rw [← Finset.sum_neg_distrib]
    apply Finset.sum_congr rfl
    intro T ht
    have hle := Finset.card_le_card (Finset.mem_powerset.mp ht)
    rw [show S.card + 1 - T.card = S.card - T.card + 1 by omega, pow_succ]
    ring
  rw [leftSum, sub_eq_neg_add]
  congr 1
  apply Finset.sum_congr rfl
  intro T ht
  have hit : i ∉ T := fun h => hi (Finset.mem_powerset.mp ht h)
  simp [hit]

theorem zeta_mobius (f : Finset J → ℚ) (S : Finset J) : zeta (mobius f) S = f S := by
  induction S using Finset.induction_on generalizing f with
  | empty => simp [zeta, mobius]
  | @insert i S hi ih =>
    rw [zeta, Finset.sum_powerset_insert hi]
    have h : (∑ T ∈ S.powerset, mobius f (insert i T)) =
        zeta (mobius (fun T => f (insert i T))) S - zeta (mobius f) S := by
      simp only [zeta, ← Finset.sum_sub_distrib]
      exact Finset.sum_congr rfl fun T ht =>
        mobius_insert f T (fun h => hi (Finset.mem_powerset.mp ht h))
    rw [h, ih]
    change zeta (mobius f) S + (f (insert i S) - zeta (mobius f) S) = _
    ring

theorem mobius_zeta (b : Finset J → ℚ) (S : Finset J) : mobius (zeta b) S = b S := by
  induction S using Finset.induction_on generalizing b with
  | empty => simp [mobius, zeta]
  | @insert i S hi ih =>
    rw [mobius_insert _ S hi, ← mobius_sub]
    calc
      _ = mobius (zeta (fun T => b (insert i T))) S := by
        apply mobius_congr
        intro T ht
        simp [zeta, Finset.sum_powerset_insert (fun h => hi (ht h))]
      _ = _ := ih _

def anchor (T : Finset J) (j : J) := decide (j ∈ T)

def support [Fintype J] (x : J → Bool) : Finset J := Finset.univ.filter fun j => x j

theorem anchor_support [Fintype J] (x : J → Bool) : anchor (support x) = x := by
  funext j
  simp [anchor, support]

theorem support_anchor [Fintype J] (T : Finset J) : support (anchor T) = T := by
  ext j
  simp [anchor, support]

def coeff (f : (J → Bool) → ℚ) (S : Finset J) := mobius (fun T => f (anchor T)) S

theorem anchored_mobius_expansion_unique [Fintype J] (f : (J → Bool) → ℚ) :
    (∀ x, f x = zeta (coeff f) (support x)) ∧
    (∀ b, (∀ x, f x = zeta b (support x)) → b = coeff f) := by
  constructor
  · intro x
    exact (congrArg f (anchor_support x).symm).trans
      (zeta_mobius (fun T => f (anchor T)) (support x)).symm
  · intro b hb
    funext S
    rw [← mobius_zeta b S]
    exact mobius_congr fun T _ => by simpa [support_anchor] using (hb (anchor T)).symm

def DegreeLE (f : (J → Bool) → ℚ) (w : ℕ) := ∀ S : Finset J, w < S.card → coeff f S = 0

def recovered (w : ℕ) (readAnchor : (T : Finset J) → T.card ≤ w → ℚ) (S : Finset J) : ℚ :=
  if hs : S.card ≤ w then
    ∑ t ∈ S.powerset.attach, (-1 : ℚ)^(S.card - t.val.card) *
      readAnchor t.val ((Finset.card_le_card (Finset.mem_powerset.mp t.property)).trans hs)
  else 0

theorem bounded_query_recovery (w : ℕ) (f : (J → Bool) → ℚ) (h : DegreeLE f w) :
    recovered w (fun T _ => f (anchor T)) = coeff f := by
  funext S
  by_cases hs : S.card ≤ w
  · simp only [recovered, hs, ↓reduceDIte, coeff, mobius]
    exact Finset.sum_attach _ (fun T => (-1 : ℚ) ^ (S.card - T.card) * f (anchor T))
  · simp [recovered, hs, h S (by omega)]

/-- One direct signed accumulation per subset of a target scope.
The layer enumeration supplies one cached oracle value per anchor. -/
theorem anchored_recovery_operation_counts (m w : ℕ) :
    let U : Finset (Fin m) := Finset.univ
    (∑ j ∈ Finset.range (min w m + 1), (U.powersetCard j).card) =
        ∑ j ∈ Finset.range (min w m + 1), m.choose j ∧
    (∑ j ∈ Finset.range (min w m + 1), ∑ S ∈ U.powersetCard j, S.powerset.card) =
        ∑ j ∈ Finset.range (min w m + 1), m.choose j * 2^j := by
  dsimp only
  constructor
  · simp [Finset.card_powersetCard]
  · apply Finset.sum_congr rfl
    intro j _
    simp only [Finset.card_powerset]
    calc
      _ = ∑ _S ∈ (Finset.univ : Finset (Fin m)).powersetCard j, 2^j :=
        Finset.sum_congr rfl fun S h => by rw [(Finset.mem_powersetCard.mp h).2]
      _ = _ := by simp [Finset.card_powersetCard]

def toggle (i : J) (T : Finset J) := if i ∈ T then T.erase i else insert i T

theorem toggle_involution (i : J) (T : Finset J) :
    toggle i (toggle i T) = T ∧ toggle i T ≠ T := by
  by_cases hi : i ∈ T
  · simp [toggle, hi, Finset.insert_erase hi, Finset.erase_ne_self.mpr hi]
  · simp [toggle, hi, Finset.insert_ne_self.mpr hi]

theorem mobius_local_zero (C : Finset J) (g : Finset J → ℚ) {S : Finset J}
    (h : ¬ S ⊆ C) : mobius (fun T => g (T ∩ C)) S = 0 := by
  obtain ⟨i, hi, hc⟩ := Finset.not_subset.mp h
  rw [← Finset.insert_erase hi, mobius_insert _ _ (Finset.notMem_erase _ _)]
  apply sub_eq_zero.mpr
  apply mobius_congr
  intro T _
  have eq : insert i T ∩ C = T ∩ C := by ext j; simp; grind
  rw [eq]

theorem local_table_update_coeff_support (f : Finset J → ℚ) (C : Finset J)
    (g : Finset J → ℚ) (S : Finset J) :
    mobius (fun T => f T + g (T ∩ C)) S - mobius f S =
      if S ⊆ C then mobius g S else 0 := by
  rw [mobius_add, add_sub_cancel_left]
  split_ifs with h
  · exact mobius_congr fun T ht => by rw [Finset.inter_eq_left.mpr (ht.trans h)]
  · exact mobius_local_zero C g h

/-- Local input tables receive only the assignment restricted to their declared coordinates. -/
structure ScopedTable (m w : ℕ) where
  scope : Finset (Fin m)
  arity : scope.card ≤ w
  table : (scope → Bool) → ℚ

def compile {m w : ℕ} : List (ScopedTable m w) → (Fin m → Bool) → ℚ
  | [], _ => 0
  | t :: ts, x => t.table (fun j => x j.val) + compile ts x

theorem certified_local_syntax_implies_degree_bound {m w : ℕ} (ts : List (ScopedTable m w)) :
    DegreeLE (compile ts) w := by
  intro S hs
  induction ts with
  | nil => simp [coeff, mobius, compile]
  | cons t ts ih =>
    change mobius (fun T => t.table (fun j => anchor T j.val) + compile ts (anchor T)) S = 0
    rw [mobius_add, show mobius (fun T => compile ts (anchor T)) S = 0 from ih, add_zero]
    let g (T : Finset (Fin m)) := t.table (fun j => anchor T j.val)
    have eq (T : Finset (Fin m)) : g T = g (T ∩ t.scope) := by
      apply congrArg t.table
      funext j
      simp [anchor, j.property]
    exact (mobius_congr (fun T _ => eq T)).trans (mobius_local_zero t.scope g
      (fun h => (Nat.not_le_of_gt hs) ((Finset.card_le_card h).trans t.arity)))

end Expansion

section Partitions

variable {J B : Type*} [Fintype J] [DecidableEq J] [Fintype B] [DecidableEq B]

def block (p : J → B) (b : B) := Finset.univ.filter fun j => p j = b

def Additive (p : J → B) (f : Finset J → ℚ) :=
  ∃ (c : ℚ) (g : B → Finset J → ℚ), ∀ U, f U = c + ∑ b, g b (U ∩ block p b)

def InBlock (p : J → B) (S : Finset J) := ∀ i ∈ S, ∀ j ∈ S, p i = p j

omit [Fintype J] [DecidableEq J] [Fintype B] [DecidableEq B] in
theorem small_inBlock (p : J → B) {S : Finset J} (h : S.card ≤ 1) : InBlock p S := by
  intro i hi j hj
  exact congrArg p (Finset.card_le_one.mp h i hi j hj)

omit [Fintype J] [DecidableEq J] in
theorem mobius_sum {A : Type*} (s : Finset A) (g : A → Finset J → ℚ) (S : Finset J) :
    mobius (fun T => ∑ a ∈ s, g a T) S = ∑ a ∈ s, mobius (g a) S := by
  simp only [mobius, Finset.mul_sum]
  rw [Finset.sum_comm]

theorem additive_partition_iff_coeff_scopes (p : J → B) (f : Finset J → ℚ) :
    Additive p f ↔ ∀ S, 2 ≤ S.card → mobius f S ≠ 0 → InBlock p S := by
  classical
  constructor
  · rintro ⟨c, g, hg⟩ S hS hn
    by_contra hcross
    apply hn
    rw [show f = _ from funext hg, mobius_add, mobius_sum]
    have hem : ¬ S ⊆ (∅ : Finset J) := by
      intro h
      have hc : S.card ≤ 0 := by simpa only [Finset.card_empty] using Finset.card_le_card h
      omega
    have hc := mobius_local_zero (∅ : Finset J) (fun _ => c) hem
    rw [hc, zero_add]
    apply Finset.sum_eq_zero
    intro b _
    apply mobius_local_zero
    intro h
    apply hcross
    intro i hi j hj
    exact ((Finset.mem_filter.mp (h hi)).2).trans (Finset.mem_filter.mp (h hj)).2.symm
  · intro h
    let owner (S : Finset J) := if hn : S.Nonempty then some (p hn.choose) else none
    let g (b : B) (U : Finset J) := ∑ S ∈ U.powerset, if owner S = some b then mobius f S else 0
    refine ⟨mobius f ∅, g, fun U => ?_⟩
    have distribute (b : B) : g b (U ∩ block p b) =
        ∑ S ∈ U.powerset, if owner S = some b then mobius f S else 0 := by
      apply Finset.sum_subset (Finset.powerset_mono.mpr Finset.inter_subset_left)
      intro S hsu hmissing
      split_ifs with hb
      · by_contra hn
        have hs : S.Nonempty := by
          by_contra! he
          simp [he, owner] at hb
        have hb' : p hs.choose = b := by simpa [owner, hs] using hb
        have hin : InBlock p S := if h2 : 2 ≤ S.card then h S h2 hn else small_inBlock p (by omega)
        apply hmissing
        apply Finset.mem_powerset.mpr
        intro j hj
        exact Finset.mem_inter.mpr ⟨Finset.mem_powerset.mp hsu hj,
          Finset.mem_filter.mpr ⟨Finset.mem_univ _, (hin j hj _ hs.choose_spec).trans hb'⟩⟩
      · rfl
    simp_rw [distribute]
    rw [Finset.sum_comm, ← zeta_mobius f U]
    change (∑ S ∈ U.powerset, mobius f S) = _
    rw [← Finset.add_sum_erase _ _ (Finset.empty_mem_powerset U)]
    congr 1
    rw [← Finset.add_sum_erase _ _ (Finset.empty_mem_powerset U)]
    simp only [owner, Finset.not_nonempty_empty, ↓reduceDIte, reduceCtorEq, ↓reduceIte,
      Finset.sum_const_zero, zero_add]
    apply Finset.sum_congr rfl
    intro S hS
    have hs := Finset.nonempty_iff_ne_empty.mpr (Finset.mem_erase.mp hS).1
    simp [owner, hs]

def supportEdge (f : Finset J → ℚ) (i j : J) : Prop :=
  ∃ S, 2 ≤ S.card ∧ mobius f S ≠ 0 ∧ i ∈ S ∧ j ∈ S

def components (f : Finset J → ℚ) : Setoid J := Relation.EqvGen.setoid (supportEdge f)

noncomputable def componentLabel (f : Finset J → ℚ) (i : J) : Quotient (components f) :=
  Quotient.mk _ i

theorem component_partition_finest (f : Finset J → ℚ) (p : J → B) :
    Additive p f ↔ ∀ i j, (components f).r i j → p i = p j := by
  rw [additive_partition_iff_coeff_scopes]
  constructor
  · intro h i j hij
    induction hij with
    | rel i j he => obtain ⟨S, hs, hn, hi, hj⟩ := he; exact h S hs hn i hi j hj
    | refl => rfl
    | symm _ _ _ ih => exact ih.symm
    | trans _ _ _ _ _ hab hbc => exact hab.trans hbc
  · intro h S hs hn i hi j hj
    exact h i j (.rel _ _ ⟨S, hs, hn, hi, hj⟩)

theorem components_additive (f : Finset J → ℚ) [Fintype (Quotient (components f))]
    [DecidableEq (Quotient (components f))] : Additive (componentLabel f) f := by
  exact (component_partition_finest f _).2 fun _ _ h => Quotient.sound h

theorem nonnegative_shift (p : J → B) (c : ℚ) (g : B → Finset J → ℚ)
    (f : Finset J → ℚ) (hg : ∀ U, f U = c + ∑ b, g b (U ∩ block p b))
    (hf : ∀ U, 0 ≤ f U) :
    ∃ c' : ℚ, 0 ≤ c' ∧ (∃ U, f U = c') ∧ (∀ U, c' ≤ f U) ∧
      ∃ h : B → Finset J → ℚ, (∀ b U, 0 ≤ h b U) ∧
        ∀ U, f U = c' + ∑ b, h b (U ∩ block p b) := by
  classical
  have ex (b : B) := Finset.exists_min_image (Finset.univ : Finset (Finset J))
    (fun U => g b (U ∩ block p b)) Finset.univ_nonempty
  choose u _ hu using ex
  let μ (b : B) := g b (u b ∩ block p b)
  let U₀ := Finset.univ.filter fun j => j ∈ u (p j)
  have heq (b : B) : U₀ ∩ block p b = u b ∩ block p b := by
    ext j
    simp only [U₀, block, Finset.mem_inter, Finset.mem_filter, Finset.mem_univ, true_and]
    grind
  have hat : f U₀ = c + ∑ b, μ b := by rw [hg]; simp_rw [heq]; rfl
  have lower (U : Finset J) : f U₀ ≤ f U := by
    rw [hat, hg]
    exact add_le_add_right (Finset.sum_le_sum fun b _ => hu b U (Finset.mem_univ _)) _
  refine ⟨f U₀, hf _, ⟨_, rfl⟩, lower, fun b U => g b (U ∩ block p b) - μ b,
    fun b U => sub_nonneg.mpr (hu b U (Finset.mem_univ _)), fun U => ?_⟩
  rw [hat, hg U, Finset.sum_sub_distrib]
  simp only [Finset.inter_assoc, Finset.inter_self]
  ring

end Partitions

section Relations

variable {m : ℕ} {Y : Fin m → Type*}

abbrev Row (Y : Fin m → Type*) := (j : Fin m) → Y j

def restrictRow (A : Finset (Fin m)) (r : Row Y) (j : A) := r j.val

noncomputable def projection (R : Finset (Row Y)) (A : Finset (Fin m)) :
    Finset ((j : A) → Y j.val) := by
  classical
  exact R.image (restrictRow A)

def splice (A : Finset (Fin m)) (x y : Row Y) : Row Y := fun j => if j ∈ A then x j else y j

def Factor (R : Finset (Row Y)) (A : Finset (Fin m)) :=
  ∀ x ∈ R, ∀ y ∈ R, splice A x y ∈ R

def Cartesian {B : Type*} [DecidableEq B] (R : Finset (Row Y)) (p : Fin m → B) :=
  ∀ x : Row Y, (∀ b, restrictRow (block p b) x ∈ projection R (block p b)) → x ∈ R

theorem projection_mem_iff (R : Finset (Row Y)) (A : Finset (Fin m)) (u : (j : A) → Y j.val) :
    u ∈ projection R A ↔ ∃ r ∈ R, restrictRow A r = u := by
  classical
  exact Finset.mem_image

theorem cartesian_partition_iff_projection_card_product {B : Type*} [Fintype B] [DecidableEq B]
    (R : Finset (Row Y)) (p : Fin m → B) :
    Cartesian R p ↔ R.card = ∏ b, (projection R (block p b)).card := by
  classical
  let d (r : R) (b : B) : projection R (block p b) :=
    ⟨restrictRow _ r.val, (projection_mem_iff ..).mpr ⟨_, r.property, rfl⟩⟩
  have mem (j : Fin m) : j ∈ block p (p j) := by simp [block]
  have inj : Function.Injective d := by
    intro r s h
    apply Subtype.ext
    funext j
    exact congrFun (congrArg Subtype.val (congrFun h (p j))) ⟨j, mem j⟩
  have onto : Cartesian R p ↔ Function.Surjective d := by
    constructor
    · intro hc u
      let x : Row Y := fun j => (u (p j)).val ⟨j, mem j⟩
      have hr (b : B) : restrictRow (block p b) x = (u b).val := by
        funext j
        obtain ⟨k, hk⟩ := j
        have e := (Finset.mem_filter.mp hk).2
        subst b
        rfl
      exact ⟨⟨x, hc x fun b => (hr b).symm ▸ (u b).property⟩,
        funext fun b => Subtype.ext (hr b)⟩
    · intro hs x hx
      obtain ⟨r, hr⟩ := hs (fun b => ⟨_, hx b⟩)
      have e : r.val = x := by
        funext j
        exact congrFun (congrArg Subtype.val (congrFun hr (p j))) ⟨j, mem j⟩
      exact e ▸ r.property
  rw [onto]
  have sizes : Fintype.card ((b : B) → projection R (block p b)) =
      ∏ b, (projection R (block p b)).card := by simp [Fintype.card_pi]
  constructor
  · intro h
    simpa only [Fintype.card_coe, sizes] using Fintype.card_congr (Equiv.ofBijective d ⟨inj, h⟩)
  · intro h
    by_contra hn
    have := Fintype.card_lt_of_injective_not_surjective d inj hn
    simp only [Fintype.card_coe, sizes, h, lt_self_iff_false] at this

theorem factor_univ (R : Finset (Row Y)) : Factor R Finset.univ := by
  intro x hx y _
  have e : splice Finset.univ x y = x := by funext j; simp [splice]
  exact e.symm ▸ hx

theorem factor_inter {R : Finset (Row Y)} {A B : Finset (Fin m)} (ha : Factor R A)
    (hb : Factor R B) : Factor R (A ∩ B) := by
  intro x hx y hy
  have e : splice (A ∩ B) x y = splice A (splice B x y) y := by
    funext j
    by_cases a : j ∈ A <;> by_cases b : j ∈ B <;> simp [splice, a, b]
  rw [e]
  exact ha _ (hb _ hx _ hy) _ hy

theorem factor_compl {R : Finset (Row Y)} {A : Finset (Fin m)} (h : Factor R A) :
    Factor R Aᶜ := by
  intro x hx y hy
  have e : splice Aᶜ x y = splice A y x := by
    funext j
    by_cases hj : j ∈ A <;> simp [splice, hj]
  exact e ▸ h y hy x hx

theorem cartesian_iff_block_factors {B : Type*} [Fintype B] [DecidableEq B]
    {R : Finset (Row Y)} (hr : R.Nonempty) (p : Fin m → B) :
    Cartesian R p ↔ ∀ b, Factor R (block p b) := by
  classical
  constructor
  · intro hc b x hx y hy
    apply hc
    intro c
    apply (projection_mem_iff ..).2
    by_cases e : c = b
    · subst c
      exact ⟨x, hx, by funext j; simp [restrictRow, splice, j.property]⟩
    · refine ⟨y, hy, ?_⟩
      funext j
      have h : j.val ∉ block p b := by
        have hj := (Finset.mem_filter.mp j.property).2
        simp [block, hj, e]
      simp [restrictRow, splice, h]
  · intro h x hx
    have assemble (s : Finset B) : ∃ r ∈ R, ∀ j, p j ∈ s → r j = x j := by
      induction s using Finset.induction_on with
      | empty => exact ⟨hr.choose, hr.choose_spec, by simp⟩
      | @insert b s _ ih =>
        obtain ⟨r, hr', hmatch⟩ := ih
        obtain ⟨v, hv, he⟩ := (projection_mem_iff ..).mp (hx b)
        refine ⟨_, h b v hv r hr', fun j hj => ?_⟩
        by_cases e : p j = b
        · have hmem : j ∈ block p b := by simp [block, e]
          simpa [splice, hmem, restrictRow] using congrFun he ⟨j, hmem⟩
        · have hm := hmatch j ((Finset.mem_insert.mp hj).resolve_left e)
          simpa [splice, block, e] using hm
    obtain ⟨r, hr', hh⟩ := assemble Finset.univ
    exact (funext (fun j => hh j (Finset.mem_univ _))) ▸ hr'

theorem cartesian_common_refinement {B D : Type*} [Fintype B] [Fintype D]
    [DecidableEq B] [DecidableEq D] {R : Finset (Row Y)} (hr : R.Nonempty)
    (p : Fin m → B) (q : Fin m → D) (hp : Cartesian R p) (hq : Cartesian R q) :
    Cartesian R (fun j => (p j, q j)) := by
  apply (cartesian_iff_block_factors hr _).2
  rintro ⟨b, d⟩
  have e : block (fun j => (p j, q j)) (b, d) = block p b ∩ block q d := by
    ext j
    simp [block]
  rw [e]
  exact factor_inter ((cartesian_iff_block_factors hr p).1 hp b)
    ((cartesian_iff_block_factors hr q).1 hq d)

def slice (R : Finset (Row Y)) (i : Fin m) [DecidableEq (Y i)] (v : Y i) :=
  R.filter fun r => r i = v

theorem least_frequent_small_half (R : Finset (Row Y)) (i : Fin m) [DecidableEq (Y i)]
    (v u : Y i) (hv : (slice R i v).Nonempty) (hu : (slice R i u).Nonempty) (hne : v ≠ u)
    (hmin : ∀ w, (slice R i w).Nonempty → (slice R i v).card ≤ (slice R i w).card) :
    0 < (slice R i v).card ∧ (slice R i v).card ≤ R.card / 2 := by
  classical
  have hd : Disjoint (slice R i v) (slice R i u) := by
    simp only [Finset.disjoint_left, slice, Finset.mem_filter]
    grind
  have hsub : slice R i v ∪ slice R i u ⊆ R := by
    simp only [slice, Finset.union_subset_iff]
    exact ⟨Finset.filter_subset _ _, Finset.filter_subset _ _⟩
  have hle := Finset.card_le_card hsub
  rw [Finset.card_union_of_disjoint hd] at hle
  exact ⟨Finset.card_pos.mpr hv, by have := hmin u hu; omega⟩

theorem small_half_factor_criterion (R : Finset (Row Y)) (i : Fin m) [DecidableEq (Y i)]
    (v : Y i) (A : Finset (Fin m)) (hi : i ∉ A)
    (hq : (slice R i v).Nonempty) (hs : (R.filter fun r => r i ≠ v).Nonempty) :
    Factor R A ↔ Factor (slice R i v) A ∧ Factor (R.filter fun r => r i ≠ v) A ∧
      projection (slice R i v) A = projection (R.filter fun r => r i ≠ v) A := by
  classical
  let Q := slice R i v
  let S := R.filter fun r => r i ≠ v
  have restrict_left (x y : Row Y) : restrictRow A (splice A x y) = restrictRow A x := by
    funext j
    simp [restrictRow, splice, j.property]
  constructor
  · intro h
    have liftQ (x : Row Y) (hx : x ∈ R) (y : Row Y) (hy : y ∈ Q) : splice A x y ∈ Q :=
      Finset.mem_filter.mpr ⟨h _ hx _ (Finset.mem_filter.mp hy).1, by
        simpa [splice, hi] using (Finset.mem_filter.mp hy).2⟩
    have liftS (x : Row Y) (hx : x ∈ R) (y : Row Y) (hy : y ∈ S) : splice A x y ∈ S :=
      Finset.mem_filter.mpr ⟨h _ hx _ (Finset.mem_filter.mp hy).1, by
        simpa [splice, hi] using (Finset.mem_filter.mp hy).2⟩
    refine ⟨fun x hx => liftQ x (Finset.mem_filter.mp hx).1,
      fun x hx => liftS x (Finset.mem_filter.mp hx).1, ?_⟩
    ext u
    simp only [projection_mem_iff]
    constructor
    · rintro ⟨x, hx, rfl⟩
      exact ⟨_, liftS x (Finset.mem_filter.mp hx).1 _ hs.choose_spec, restrict_left ..⟩
    · rintro ⟨x, hx, rfl⟩
      exact ⟨_, liftQ x (Finset.mem_filter.mp hx).1 _ hq.choose_spec, restrict_left ..⟩
  · rintro ⟨hQ, hS, he⟩ x hx y hy
    have hp : restrictRow A x ∈ projection Q A ∧ restrictRow A x ∈ projection S A := by
      by_cases e : x i = v
      · have hh := (projection_mem_iff Q A _).2 ⟨x, Finset.mem_filter.mpr ⟨hx, e⟩, rfl⟩
        exact ⟨hh, he ▸ hh⟩
      · have hh := (projection_mem_iff S A _).2 ⟨x, Finset.mem_filter.mpr ⟨hx, e⟩, rfl⟩
        exact ⟨he.symm ▸ hh, hh⟩
    have mix (r : Row Y) (e : restrictRow A r = restrictRow A x) :
        splice A r y = splice A x y := by
      funext j
      by_cases hj : j ∈ A
      · simpa [splice, hj, restrictRow] using congrFun e ⟨j, hj⟩
      · simp [splice, hj]
    by_cases hyi : y i = v
    · obtain ⟨r, hr, e⟩ := (projection_mem_iff ..).1 hp.1
      rw [← mix r e]
      exact (Finset.mem_filter.mp (hQ _ hr _ (Finset.mem_filter.mpr ⟨hy, hyi⟩))).1
    · obtain ⟨r, hr, e⟩ := (projection_mem_iff ..).1 hp.2
      rw [← mix r e]
      exact (Finset.mem_filter.mp (hS _ hr _ (Finset.mem_filter.mpr ⟨hy, hyi⟩))).1

end Relations

section Parity

variable {m : ℕ}

/-- XOR of the bits is the parity of the cardinality of their support. -/
def evenRelation (m : ℕ) : Finset (Fin m → Bool) :=
  Finset.univ.filter fun x => (support x).card % 2 = 0

def completeParity (j : Fin m) (S : Finset (Fin m)) :=
  if S.card % 2 = 0 then S else insert j S

theorem completeParity_even {j : Fin m} {S : Finset (Fin m)} (hj : j ∉ S) :
    anchor (completeParity j S) ∈ evenRelation m := by
  simp only [evenRelation, Finset.mem_filter, Finset.mem_univ, true_and, support_anchor]
  unfold completeParity
  split_ifs with h
  · exact h
  · rw [Finset.card_insert_of_notMem hj]
    omega

theorem parity_card (j : Fin m) : (evenRelation m).card = 2^(m-1) := by
  classical
  let U := (Finset.univ : Finset (Fin m)).erase j
  let f (S : Finset (Fin m)) := anchor (completeParity j S)
  have hj {S : Finset (Fin m)} (h : S ∈ U.powerset) : j ∉ S := fun e =>
    Finset.notMem_erase j _ (Finset.mem_powerset.mp h e)
  have erase (S : Finset (Fin m)) (h : S ∈ U.powerset) : (support (f S)).erase j = S := by
    rw [show support (f S) = completeParity j S from support_anchor _]
    unfold completeParity
    split <;> simp [hj h]
  have eq : evenRelation m = U.powerset.image f := by
    ext x
    constructor
    · intro hx
      let S := (support x).erase j
      have heven := (Finset.mem_filter.mp hx).2
      have he : completeParity j S = support x := by
        by_cases h : j ∈ support x
        · have hn : S.card % 2 ≠ 0 := by
            have hh := Finset.card_erase_add_one h
            change ((support x).erase j).card % 2 ≠ 0
            omega
          simp [completeParity, hn, S, Finset.insert_erase h]
        · simp [completeParity, S, Finset.erase_eq_of_notMem h, heven]
      exact Finset.mem_image.mpr ⟨S, Finset.mem_powerset.mpr
        (Finset.erase_subset_erase j (Finset.subset_univ _)), by simp [f, he, anchor_support]⟩
    · rintro h
      obtain ⟨S, hs, rfl⟩ := Finset.mem_image.mp h
      exact completeParity_even (hj hs)
  rw [eq, Finset.card_image_of_injOn, Finset.card_powerset]
  · simp [U, Finset.card_erase_of_mem]
  · intro S hs T ht e
    exact (erase S hs).symm.trans ((congrArg (fun x => (support x).erase j) e).trans (erase T ht))

theorem parity_proper_projection {A : Finset (Fin m)} {j : Fin m} (hj : j ∉ A) :
    projection (evenRelation m) A = Finset.univ := by
  classical
  apply Finset.eq_univ_of_forall
  intro a
  let T := A.attach.filter fun k => a k
  let S : Finset (Fin m) := T.image Subtype.val
  have hS : S ⊆ A := by
    intro i hi
    obtain ⟨t, _, rfl⟩ := Finset.mem_image.mp hi
    exact t.property
  apply (projection_mem_iff ..).2
  refine ⟨_, completeParity_even (fun h => hj (hS h)), ?_⟩
  funext t
  have hne : t.val ≠ j := fun e => hj (e ▸ t.property)
  have hs : t.val ∈ S ↔ a t = true := by simp [S, T]
  by_cases h : S.card % 2 = 0
  · simp [restrictRow, anchor, completeParity, h, hs]
  · simp [restrictRow, anchor, completeParity, h, hne, hs]

theorem c86a_even_parity_indivisible (hm : 3 ≤ m) :
    (evenRelation m).card = 2^(m-1) ∧
    (∀ A : Finset (Fin m), A ≠ Finset.univ →
      (projection (evenRelation m) A).card = 2^A.card) ∧
    ∀ A : Finset (Fin m), A.Nonempty → A ≠ Finset.univ → ¬ Factor (evenRelation m) A := by
  refine ⟨parity_card ⟨0, by omega⟩, ?_, ?_⟩
  · intro A ha
    obtain ⟨j, hj⟩ : ∃ j, j ∉ A := by simpa only [not_forall] using mt Finset.eq_univ_of_forall ha
    rw [parity_proper_projection hj]
    simp
  · intro A ha hproper h
    obtain ⟨j, hj⟩ := ha
    obtain ⟨k, hk⟩ : ∃ k, k ∉ A := by simpa only [not_forall] using mt Finset.eq_univ_of_forall hproper
    have hne : j ≠ k := fun e => hk (e ▸ hj)
    have full : anchor {j, k} ∈ evenRelation m := by simp [evenRelation, support_anchor, hne]
    have empty : anchor (∅ : Finset (Fin m)) ∈ evenRelation m := by simp [evenRelation, support_anchor]
    have mixed := h _ full _ empty
    have eq : splice A (anchor {j,k}) (anchor ∅) = anchor {j} := by
      funext t
      by_cases e : t = j <;> by_cases d : t = k <;> simp_all [splice, anchor]
    rw [eq] at mixed
    simp [evenRelation, support_anchor] at mixed

end Parity

section Quadratic

/-- The unordered two-element subsets enumerate exactly the monomials indexed by i < j. -/
def completeQuadratic {m : ℕ} (S : Finset (Fin m)) : ℚ := (S.powersetCard 2).card

theorem quadratic_coeff {m : ℕ} (S : Finset (Fin m)) :
    mobius completeQuadratic S = if S.card = 2 then 1 else 0 := by
  let b (U : Finset (Fin m)) : ℚ := if U.card = 2 then 1 else 0
  have e : completeQuadratic = zeta b := by
    funext U
    simp [completeQuadratic, zeta, b, Finset.powersetCard_eq_filter]
  rw [e]
  exact mobius_zeta b S

open Classical in
theorem c86b_quadratic_complete_graph_high_treewidth {m : ℕ} (hm : 2 ≤ m) :
    (∀ S : Finset (Fin m), 2 < S.card → mobius completeQuadratic S = 0) ∧
    (∀ i j : Fin m, i ≠ j → mobius completeQuadratic {i,j} = 1) ∧
    (∀ i j : Fin m, (components completeQuadratic).r i j) ∧
    (∀ order : Fin m ≃ Fin m, ∃ v : Fin m,
      (Finset.univ.filter fun u => order v < order u ∧ supportEdge completeQuadratic v u).card =
        m - 1) := by
  have edge (i j : Fin m) (hn : i ≠ j) : supportEdge completeQuadratic i j := by
    refine ⟨{i,j}, by simp [hn], by simp [quadratic_coeff, hn], by simp, by simp⟩
  refine ⟨fun S hs => by simp [quadratic_coeff, Nat.ne_of_gt hs], fun i j hn => by
    simp [quadratic_coeff, hn], fun i j => ?_, fun order => ?_⟩
  · by_cases h : i = j
    · subst j; exact .refl _
    · exact .rel i j (edge _ _ h)
  · let z : Fin m := ⟨0, by omega⟩
    let v := order.symm z
    refine ⟨v, ?_⟩
    have hv : order v = z := order.apply_symm_apply _
    have eq : (Finset.univ.filter fun u => order v < order u ∧ supportEdge completeQuadratic v u)
        = Finset.univ.erase v := by
      ext u
      simp only [Finset.mem_filter, Finset.mem_univ, true_and, Finset.mem_erase, and_true]
      constructor
      · intro h e; subst u; exact (lt_irrefl _ h.1)
      · intro h
        have hne : order u ≠ z := fun e => h (order.injective (e.trans hv.symm))
        exact ⟨by rw [hv]; exact Nat.pos_of_ne_zero (fun e => hne (Fin.ext e)), edge _ _ h.symm⟩
    rw [eq, Finset.card_erase_of_mem (Finset.mem_univ _)]
    simp

theorem cancelling_quadratics :
    let onePair (U : Finset (Fin 2)) : ℚ := if (Finset.univ : Finset (Fin 2)) ⊆ U then 1 else 0
    let total := fun U => onePair U + (1 - onePair U)
    mobius total Finset.univ = 0 ∧ Additive id total := by
  dsimp only
  have h (U : Finset (Fin 2)) : (if (Finset.univ : Finset (Fin 2)) ⊆ U then (1:ℚ) else 0) +
      (1 - (if (Finset.univ : Finset (Fin 2)) ⊆ U then (1:ℚ) else 0)) = 1 := by ring
  simp_rw [h]
  constructor
  · exact mobius_local_zero (∅ : Finset (Fin 2)) (fun _ => 1) (by decide)
  · exact ⟨1, fun _ _ => 0, by simp⟩

end Quadratic

section Transform

variable {J : Type*} [DecidableEq J]

def differenceStep (i : J) (a : Finset J → ℚ) (S : Finset J) :=
  if i ∈ S then a S - a (S.erase i) else a S

/-- With coordinates P processed, only the choices on S minus P are still summed. -/
def remainingSum (P : Finset J) (b : Finset J → ℚ) (S : Finset J) :=
  ∑ T ∈ (S \ P).powerset, b ((S ∩ P) ∪ T)

theorem differenceStep_remaining (P : Finset J) (b : Finset J → ℚ) {i : J} (hi : i ∉ P)
    (S : Finset J) : differenceStep i (remainingSum P b) S = remainingSum (insert i P) b S := by
  by_cases hs : i ∈ S
  · let D := S \ insert i P
    have d₁ : S \ P = insert i D := by ext j; simp [D]; grind
    have d₂ : S.erase i \ P = D := by ext j; simp [D]; grind
    have a₁ : S.erase i ∩ P = S ∩ P := by ext j; simp; grind
    have a₂ : S ∩ insert i P = insert i (S ∩ P) := by ext j; simp; grind
    have hn : i ∉ D := by simp [D]
    simp only [differenceStep, hs, ↓reduceIte, remainingSum, d₁, d₂, a₁, a₂,
      Finset.sum_powerset_insert hn]
    change _ = ∑ T ∈ D.powerset, b (insert i (S ∩ P) ∪ T)
    simp [Finset.insert_union, Finset.union_insert]
  · have d : S \ insert i P = S \ P := by ext j; simp; grind
    have a : S ∩ insert i P = S ∩ P := by ext j; simp; grind
    simp [differenceStep, hs, remainingSum, d, a]

/-- Materialize all cells before exposing the next lookup function. Indexing and allocation
are distinct from the rational operations counted below. -/
def materialize {n : ℕ} {A B : Type*} (e : A ≃ Fin n) (f : A → B) : A → B :=
  let data := Vector.ofFn (fun j => f (e.symm j))
  fun a => data[(e a).val]'(e a).isLt

theorem materialize_apply {n : ℕ} {A B : Type*} (e : A ≃ Fin n) (f : A → B) (a : A) :
    materialize e f a = f a := by simp [materialize]

abbrev Cell (C : Finset J) := {S : Finset J // S ∈ C.powerset}

def countedFold {A B : Type*} (step : A → B → A × ℕ) (start : A) : List B → A × ℕ
  | [] => (start, 0)
  | x :: xs =>
    let first := step start x
    let rest := countedFold step first.1 xs
    (rest.1, first.2 + rest.2)

theorem countedFold_value {A B : Type*} (step : A → B → A × ℕ) (a : A) (xs : List B) :
    (countedFold step a xs).1 = xs.foldl (fun acc i => (step acc i).1) a := by
  induction xs generalizing a with
  | nil => rfl
  | cons x xs ih => exact ih _

theorem countedFold_work {A B : Type*} (step : A → B → A × ℕ) (cost : B → ℕ)
    (meter : ∀ acc i, (step acc i).2 = cost i) (a : A) (xs : List B) :
    (countedFold step a xs).2 = (xs.map cost).sum := by
  induction xs generalizing a with
  | nil => rfl
  | cons x xs ih => simp [countedFold, meter, ih]

theorem countedFold_unit {A B : Type*} (step : A → B → A) (a : A) (xs : List B) :
    (countedFold (fun acc i => (step acc i, 1)) a xs).2 = xs.length := by
  induction xs generalizing a with
  | nil => rfl
  | cons x xs ih => simp [countedFold, ih, Nat.add_comm]

def cachedPass {C : Finset J} {n : ℕ} (e : Cell C ≃ Fin n) (i : J) (a : Cell C → ℚ) :
    (Cell C → ℚ) × ℕ :=
  let cells := materialize e fun S => if i ∈ S.val then (a S -
    a ⟨S.val.erase i, Finset.mem_powerset.mpr
      ((Finset.erase_subset _ _).trans (Finset.mem_powerset.mp S.property))⟩, 1) else (a S, 0)
  (fun S => (cells S).1, ∑ S ∈ C.powerset.attach, (cells S).2)

def fastTransformRun {C : Finset J} {n : ℕ} (e : Cell C ≃ Fin n) (order : List J)
    (g : Finset J → ℚ) := countedFold (fun a i => cachedPass e i a)
      (materialize e fun S => g S.val) order

def fastTransform {C : Finset J} {n : ℕ} (e : Cell C ≃ Fin n) (order : List J)
    (g : Finset J → ℚ) : Cell C → ℚ := (fastTransformRun e order g).1

theorem fast_transform_correct {C : Finset J} {n : ℕ} (e : Cell C ≃ Fin n)
    (order : List J) (hn : order.Nodup) (hc : order.toFinset = C) (g : Finset J → ℚ)
    (S : Cell C) : fastTransform e order g S = mobius g S.val := by
  let b := mobius g
  have go (l : List J) (P : Finset J) (a : Cell C → ℚ) (hl : l.Nodup)
      (hd : ∀ i ∈ l, i ∉ P) (ha : ∀ u : Cell C, a u = remainingSum P b u.val) :
      ∀ u : Cell C, l.foldl (fun acc i => (cachedPass e i acc).1) a u =
        remainingSum (P ∪ l.toFinset) b u.val := by
    induction l generalizing P a with
    | nil => simpa using ha
    | cons i l ih =>
      have hn' := List.nodup_cons.mp hl
      have hi := hd i (by simp)
      have next (u : Cell C) : (cachedPass e i a).1 u = remainingSum (insert i P) b u.val := by
        rw [← differenceStep_remaining P b hi]
        by_cases h : i ∈ u.val <;> simp [cachedPass, materialize_apply, differenceStep, h, ha]
      intro u
      rw [List.foldl_cons, ih (insert i P) _ hn'.2 (by
        intro j hj
        simp only [Finset.mem_insert, not_or]
        exact ⟨fun h => hn'.1 (h ▸ hj), hd j (by simp [hj])⟩) next]
      simp [Finset.insert_union, Finset.union_insert]
  have start (u : Cell C) : materialize e (fun v : Cell C => g v.val) u =
      remainingSum ∅ b u.val := by
    rw [materialize_apply]
    simpa [remainingSum, b, zeta] using (zeta_mobius g u.val).symm
  have result := go order ∅ _ hn (by simp) start S
  simpa [fastTransform, fastTransformRun, countedFold_value, hc, remainingSum, Finset.mem_powerset.mp S.property,
    Finset.sdiff_eq_empty_iff_subset.mpr (Finset.mem_powerset.mp S.property),
    Finset.inter_eq_left.mpr (Finset.mem_powerset.mp S.property), b] using result

def passSubtractions (C : Finset J) (i : J) : ℕ :=
  ∑ S ∈ C.powerset, if i ∈ S then 1 else 0

theorem cachedPass_work {C : Finset J} {n : ℕ} (e : Cell C ≃ Fin n) (i : J) (a : Cell C → ℚ) :
    (cachedPass e i a).2 = passSubtractions C i := by
  unfold cachedPass passSubtractions
  simp only [materialize_apply, apply_ite Prod.snd]
  exact Finset.sum_attach C.powerset (fun S => if i ∈ S then (1 : ℕ) else 0)

theorem fast_transform_operation_count {C : Finset J} {n : ℕ} (e : Cell C ≃ Fin n)
    (g : Finset J → ℚ) (order : List J) (hn : order.Nodup)
    (hc : order.toFinset = C) :
    (fastTransformRun e order g).2 = C.card * 2^(C.card-1) ∧
      C.card * 2^(C.card-1) ≤ C.card * 2^C.card := by
  have one (i : J) (hi : i ∈ C) : passSubtractions C i = 2^(C.card-1) := by
    let D := C.erase i
    have hd : i ∉ D := Finset.notMem_erase i C
    have e : insert i D = C := Finset.insert_erase hi
    unfold passSubtractions
    conv_lhs => rw [← e, Finset.sum_powerset_insert hd]
    have hz : (∑ s ∈ D.powerset, if i ∈ s then 1 else 0) = 0 := by
      apply Finset.sum_eq_zero
      intro s hs
      simp [show i ∉ s from fun h => hd (Finset.mem_powerset.mp hs h)]
    simp [hz, D, Finset.card_erase_of_mem hi]
  have len : order.length = C.card := by rw [← hc, List.toFinset_card_of_nodup hn]
  have mapEq : order.map (passSubtractions C) = order.map (fun _ => 2^(C.card-1)) := by
    apply List.map_congr_left
    intro i hi
    exact one i (hc ▸ List.mem_toFinset.mpr hi)
  constructor
  · rw [fastTransformRun, countedFold_work _ (passSubtractions C) (fun acc i => cachedPass_work e i acc)]
    simp [mapEq, len, List.map_const']
  · gcongr
    omega

end Transform

section PrimeFactors

variable {m : ℕ} {Y : Fin m → Type*}

/-- The class of j under all rectangular cuts. Complements make membership symmetric. -/
noncomputable def atom (R : Finset (Row Y)) (j : Fin m) : Finset (Fin m) := by
  classical
  exact Finset.univ.filter fun k => ∀ A, Factor R A → j ∈ A → k ∈ A

theorem mem_atom {R : Finset (Row Y)} {i j : Fin m} :
    i ∈ atom R j ↔ ∀ A, Factor R A → j ∈ A → i ∈ A := by
  classical
  simp [atom]

theorem own_atom (R : Finset (Row Y)) (j : Fin m) : j ∈ atom R j :=
  mem_atom.mpr fun _ _ h => h

theorem atom_factor (R : Finset (Row Y)) (j : Fin m) : Factor R (atom R j) := by
  classical
  let eligible := (Finset.univ : Finset (Finset (Fin m))).filter fun A => Factor R A ∧ j ∈ A
  let cap (s : Finset (Finset (Fin m))) := Finset.univ.filter fun k => ∀ A ∈ s, k ∈ A
  have go (s : Finset (Finset (Fin m))) (hs : s ⊆ eligible) : Factor R (cap s) := by
    induction s using Finset.induction_on with
    | empty => simpa [cap] using factor_univ R
    | @insert A t _ ih =>
      have ha := (Finset.mem_filter.mp (hs (Finset.mem_insert_self ..))).2.1
      have ht := ih (Finset.insert_subset_iff.mp hs).2
      have e : cap (insert A t) = A ∩ cap t := by ext k; simp [cap]
      exact e ▸ factor_inter ha ht
  have e : cap eligible = atom R j := by ext k; simp [cap, eligible, mem_atom, and_imp]
  exact e ▸ go eligible (Finset.Subset.refl _)

theorem atom_le {R : Finset (Row Y)} {j : Fin m} {A : Finset (Fin m)}
    (h : Factor R A) (hj : j ∈ A) : atom R j ⊆ A := fun _ hk => mem_atom.mp hk A h hj

theorem atom_symm {R : Finset (Row Y)} {i j : Fin m} (h : i ∈ atom R j) : j ∈ atom R i := by
  apply mem_atom.mpr
  intro A ha hi
  by_contra hj
  exact (Finset.mem_compl.mp (mem_atom.mp h Aᶜ (factor_compl ha) (Finset.mem_compl.mpr hj))) hi

theorem atom_eq_iff {R : Finset (Row Y)} {i j : Fin m} : atom R i = atom R j ↔ i ∈ atom R j := by
  constructor
  · intro h; rw [← h]; exact own_atom ..
  · intro h
    exact Finset.Subset.antisymm (atom_le (atom_factor R j) h) (atom_le (atom_factor R i) (atom_symm h))

theorem atom_label_cartesian {R : Finset (Row Y)} (hr : R.Nonempty) : Cartesian R (atom R) := by
  apply (cartesian_iff_block_factors hr _).2
  intro A
  by_cases h : ∃ j, atom R j = A
  · obtain ⟨j, rfl⟩ := h
    have e : block (atom R) (atom R j) = atom R j := by ext k; simp [block, atom_eq_iff]
    rw [e]
    exact atom_factor R j
  · have e : block (atom R) A = ∅ := by
      ext j
      simp [block, show atom R j ≠ A from fun e => h ⟨_, e⟩]
    rw [e]
    simpa using factor_compl (factor_univ R)

theorem atom_refines {B : Type*} [Fintype B] [DecidableEq B] {R : Finset (Row Y)}
    (hr : R.Nonempty) (p : Fin m → B) (hp : Cartesian R p) {i j : Fin m}
    (h : atom R i = atom R j) : p i = p j := by
  have hf := (cartesian_iff_block_factors hr p).1 hp (p j)
  exact (Finset.mem_filter.mp (atom_le hf (by simp [block]) (atom_eq_iff.mp h))).2

/-- A rectangular cut inside a surviving factor lifts from the slice by copying its
coordinates into a fixed small-slice row and pasting the result back into the old row. -/
theorem lift_inside_factor (R : Finset (Row Y)) (i : Fin m) [DecidableEq (Y i)]
    (v : Y i) (A B : Finset (Fin m)) (hAB : A ⊆ B) (hi : i ∉ B)
    (hb : Factor R B) (hQ : (slice R i v).Nonempty) (ha : Factor (slice R i v) A) :
    Factor R A := by
  obtain ⟨z, hz⟩ := hQ
  have put (r : Row Y) (hr : r ∈ R) : splice B r z ∈ slice R i v :=
    Finset.mem_filter.mpr ⟨hb _ hr _ (Finset.mem_filter.mp hz).1,
      by simpa [splice, hi] using (Finset.mem_filter.mp hz).2⟩
  intro x hx y hy
  have h := ha _ (put x hx) _ (put y hy)
  have e : splice B (splice A (splice B x z) (splice B y z)) y = splice A x y := by
    funext j
    by_cases hj : j ∈ A
    · simp [splice, hj, hAB hj]
    · by_cases hB : j ∈ B <;> simp [splice, hj, hB]
  exact e ▸ hb _ (Finset.mem_filter.mp h).1 _ hy

theorem surviving_atom (R : Finset (Row Y)) (i j : Fin m) [DecidableEq (Y i)]
    (v : Y i) (hq : (slice R i v).Nonempty) (hs : (R.filter fun r => r i ≠ v).Nonempty)
    (hi : i ∉ atom R j) : atom (slice R i v) j = atom R j := by
  let B := atom R j
  let A := atom (slice R i v) j
  have hb := atom_factor R j
  have hbq := ((small_half_factor_criterion R i v B hi hq hs).1 hb).1
  have hab : A ⊆ B := atom_le hbq (own_atom R j)
  exact Finset.Subset.antisymm hab (atom_le
    (lift_inside_factor R i v A B hab hi hb hq (atom_factor _ j)) (own_atom _ j))

/-- The certificate on the other slice uses distinct projection counts and equality
of the projected factor values. -/
def indicatorPartition (A : Finset (Fin m)) (j : Fin m) := decide (j ∈ A)

theorem indicator_blocks (A : Finset (Fin m)) :
    block (indicatorPartition A) true = A ∧ block (indicatorPartition A) false = Aᶜ := by
  constructor <;> ext j <;> simp [block, indicatorPartition]

theorem binary_card_test {R : Finset (Row Y)} (hr : R.Nonempty) (A : Finset (Fin m)) :
    Factor R A ↔ R.card = (projection R A).card * (projection R Aᶜ).card := by
  have e : Cartesian R (indicatorPartition A) ↔ Factor R A := by
    rw [cartesian_iff_block_factors hr]
    constructor
    · intro h; simpa only [(indicator_blocks A).1] using h true
    · intro h b
      cases b with
      | false => simpa only [(indicator_blocks A).2] using factor_compl h
      | true => simpa only [(indicator_blocks A).1] using h
  rw [← e, cartesian_partition_iff_projection_card_product, Fintype.prod_bool]
  change (R.card = (projection R (block (indicatorPartition A) true)).card *
    (projection R (block (indicatorPartition A) false)).card) ↔ _
  rw [(indicator_blocks A).1, (indicator_blocks A).2]

noncomputable def acceptBlock (R : Finset (Row Y)) (i : Fin m) [DecidableEq (Y i)] (v : Y i)
    (A : Finset (Fin m)) : Bool := by
  classical
  let S := R.filter fun r => r i ≠ v
  exact decide (i ∉ A ∧ S.card = (projection S A).card * (projection S Aᶜ).card ∧
    projection (slice R i v) A = projection S A)

theorem accepted_iff (R : Finset (Row Y)) (i : Fin m) [DecidableEq (Y i)] (v : Y i)
    (A : Finset (Fin m)) (ha : Factor (slice R i v) A) (hq : (slice R i v).Nonempty)
    (hs : (R.filter fun r => r i ≠ v).Nonempty) :
    acceptBlock R i v A = true ↔ i ∉ A ∧ Factor R A := by
  classical
  simp only [acceptBlock, decide_eq_true_eq, ← binary_card_test hs]
  constructor
  · rintro ⟨hi, h₁, h₂⟩
    exact ⟨hi, (small_half_factor_criterion R i v A hi hq hs).2 ⟨ha, h₁, h₂⟩⟩
  · rintro ⟨hi, h⟩
    exact ⟨hi, ((small_half_factor_criterion R i v A hi hq hs).1 h).2⟩

noncomputable def rebuild (R : Finset (Row Y)) (i : Fin m) [DecidableEq (Y i)] (v : Y i)
    (q : Fin m → Finset (Fin m)) : Fin m → Finset (Fin m) :=
  let blocks := Finset.univ.image q
  let kept := blocks.filter fun a => acceptBlock R i v a = true
  let residual := (kept.biUnion id)ᶜ
  fun j => if q j ∈ kept then q j else residual

theorem rebuild_correct (R : Finset (Row Y)) (i : Fin m) [DecidableEq (Y i)] (v : Y i)
    (hq : (slice R i v).Nonempty) (hs : (R.filter fun r => r i ≠ v).Nonempty) :
    rebuild R i v (atom (slice R i v)) = atom R := by
  classical
  let q := atom (slice R i v)
  let kept := (Finset.univ.image q).filter fun a => acceptBlock R i v a = true
  have good (j : Fin m) : q j ∈ kept ↔ i ∉ atom R j := by
    have hf := accepted_iff R i v (q j) (atom_factor _ j) hq hs
    constructor
    · intro h
      obtain ⟨hi, hh⟩ := hf.1 (Finset.mem_filter.mp h).2
      exact fun e => hi (atom_le hh (own_atom _ j) e)
    · intro hi
      have e := surviving_atom R i j v hq hs hi
      exact Finset.mem_filter.mpr ⟨Finset.mem_image.mpr ⟨j, Finset.mem_univ _, rfl⟩,
        hf.2 (by rw [show q j = atom R j from e]; exact ⟨hi, atom_factor R j⟩)⟩
  have covered (j : Fin m) : j ∈ kept.biUnion id ↔ q j ∈ kept := by
    constructor
    · intro h
      obtain ⟨A, hA, hmem⟩ := Finset.mem_biUnion.mp h
      obtain ⟨k, _, hk⟩ := Finset.mem_image.mp (Finset.mem_filter.mp hA).1
      subst A
      rw [show q j = q k from atom_eq_iff.mpr hmem]
      exact hA
    · intro h
      exact Finset.mem_biUnion.mpr ⟨q j, h, own_atom ..⟩
  funext j
  change (if q j ∈ kept then q j else (kept.biUnion id)ᶜ) = _
  split_ifs with h
  · exact surviving_atom R i j v hq hs ((good j).mp h)
  · have hij : i ∈ atom R j := by by_contra hn; exact h ((good j).2 hn)
    rw [← atom_eq_iff.mpr hij]
    ext k
    simp only [Finset.mem_compl, covered, good, not_not]
    exact ⟨atom_symm, atom_symm⟩

end PrimeFactors

section Factorization

variable {m : ℕ} {Y : Fin m → Type*} [∀ i, LinearOrder (Y i)]

def columnValues (R : Finset (Row Y)) (i : Fin m) := R.image (fun r => r i)

def varying (R : Finset (Row Y)) := Finset.univ.filter fun i => 1 < (columnValues R i).card

theorem slice_nonempty_iff (R : Finset (Row Y)) (i : Fin m) (v : Y i) :
    (slice R i v).Nonempty ↔ v ∈ columnValues R i := by
  simp [slice, columnValues, Finset.filter_nonempty_iff]

theorem singleton_atoms_of_constant (R : Finset (Row Y)) (h : ¬ (varying R).Nonempty) :
    (fun j => {j}) = atom R := by
  classical
  funext j
  apply Finset.Subset.antisymm (Finset.singleton_subset_iff.mpr (own_atom R j))
  apply atom_le _ (Finset.mem_singleton_self _)
  intro x hx y hy
  have hc : (columnValues R j).card ≤ 1 := by
    by_contra! hh
    exact h ⟨j, Finset.mem_filter.mpr ⟨Finset.mem_univ _, hh⟩⟩
  have eq := Finset.card_le_one.mp hc (x j) (Finset.mem_image.mpr ⟨x, hx, rfl⟩)
    (y j) (Finset.mem_image.mpr ⟨y, hy, rfl⟩)
  have e : splice {j} x y = y := by
    funext k
    by_cases hk : k = j
    · subst k; simpa [splice] using eq
    · simp [splice, hk]
  exact e.symm ▸ hy

omit [∀ i, LinearOrder (Y i)] in
/-- Blocks are represented by the actual set of coordinates, making uniqueness independent
of any block name. A Cartesian labeling p is admissible exactly when it coarsens the output. -/
theorem atom_partition_universal (R : Finset (Row Y)) (hr : R.Nonempty) :
    Cartesian R (atom R) ∧
    ∀ (B : Type) [Fintype B] [DecidableEq B] (p : Fin m → B), Cartesian R p ↔
      ∀ i j, atom R i = atom R j → p i = p j := by
  refine ⟨atom_label_cartesian hr, fun B _ _ p => ⟨fun h i j => atom_refines hr p h, ?_⟩⟩
  intro h x hx
  apply atom_label_cartesian hr x
  intro A
  by_cases he : ∃ j, atom R j = A
  · obtain ⟨j, rfl⟩ := he
    obtain ⟨r, hr', e⟩ := (projection_mem_iff ..).mp (hx (p j))
    apply (projection_mem_iff ..).2
    refine ⟨r, hr', ?_⟩
    funext k
    have hk := (Finset.mem_filter.mp k.property).2
    have hm : k.val ∈ block p (p j) := Finset.mem_filter.mpr ⟨Finset.mem_univ _, h _ _ hk⟩
    exact congrFun e ⟨k.val, hm⟩
  · apply (projection_mem_iff ..).2
    refine ⟨hr.choose, hr.choose_spec, ?_⟩
    funext k
    exact False.elim (he ⟨k.val, (Finset.mem_filter.mp k.property).2⟩)

/-- Geometric comparison bound, with n' the actual selected slice size. The
per-level charge is parameterized by the comparison backend's constant. -/
def comparisonEnvelope (c m n : ℕ) := c * m^2 * n * Nat.log 2 (2*n)

end Factorization

section SpikeSemantics

variable {m : ℕ}

def spikeCost (z : Fin m → Bool) (x : Fin m → Bool) : ℚ := if x = z then 1 else 0

def flipBit (i : Fin m) (x : Fin m → Bool) (j : Fin m) := if i = j then !(x j) else x j

theorem flipBit_ne (i : Fin m) (x : Fin m → Bool) : flipBit i x ≠ x := by
  intro h
  have e := congrFun h i
  cases hxi : x i <;> simp [flipBit, hxi] at e

/-- The rectangle changes one bit on each side of the proposed cut. Restriction
equalities identify the four corners even when all the other coordinates agree. -/
theorem spike_mixed_difference (z : Fin m → Bool) (A : Finset (Fin m)) (i j : Fin m)
    (hi : i ∈ A) (hj : j ∉ A) :
    let w := flipBit i (flipBit j z)
    splice A w z = flipBit i z ∧ splice A z w = flipBit j z ∧
      spikeCost z z + spikeCost z w - spikeCost z (splice A w z) - spikeCost z (splice A z w) = 1 := by
  let w := flipBit i (flipBit j z)
  have hn : i ≠ j := fun e => hj (e ▸ hi)
  have h₁ : splice A w z = flipBit i z := by
    funext k
    by_cases ha : k ∈ A
    · have hne : j ≠ k := fun e => hj (e.symm ▸ ha)
      simp [splice, w, flipBit, ha, hne]
    · have hne : i ≠ k := fun e => ha (e ▸ hi)
      simp [splice, flipBit, ha, hne]
  have h₂ : splice A z w = flipBit j z := by
    funext k
    by_cases ha : k ∈ A
    · have hne : j ≠ k := fun e => hj (e.symm ▸ ha)
      simp [splice, flipBit, ha, hne]
    · have hne : i ≠ k := fun e => ha (e ▸ hi)
      simp [splice, w, flipBit, ha, hne]
  have hw : w ≠ z := by
    intro e
    have he := congrFun e i
    cases hx : z i <;> simp [w, flipBit, hn.symm, hx] at he
  refine ⟨h₁, h₂, ?_⟩
  change spikeCost z z + spikeCost z w - spikeCost z (splice A w z) - spikeCost z (splice A z w) = 1
  simp [h₁, h₂, spikeCost, hw, flipBit_ne]

theorem spikeCoeff_full (z : Fin m → Bool) :
    coeff (spikeCost z) Finset.univ = (-1 : ℚ)^(m - (support z).card) := by
  have eq (T : Finset (Fin m)) : anchor T = z ↔ T = support z := by
    constructor
    · intro h
      simpa only [support_anchor] using congrArg support h
    · rintro rfl
      exact anchor_support z
  simp [coeff, mobius, spikeCost, eq, mul_ite]

theorem spike_separability_iff {B : Type*} [Fintype B] [DecidableEq B]
    (hm : 2 ≤ m) (p : Fin m → B) (z : Fin m → Bool) :
    Additive p (fun T => spikeCost z (anchor T)) ↔ ∀ i j, p i = p j := by
  rw [additive_partition_iff_coeff_scopes]
  constructor
  · intro h i j
    have hn : coeff (spikeCost z) Finset.univ ≠ 0 := by rw [spikeCoeff_full]; positivity
    exact h Finset.univ (by simpa using hm) hn i (Finset.mem_univ _) j (Finset.mem_univ _)
  · intro h S _ _ i _ j _
    exact h i j

theorem zero_singleton_separability (m : ℕ) :
    Additive (id : Fin m → Fin m) (fun _ => 0) := ⟨0, fun _ _ => 0, by simp⟩

end SpikeSemantics

section Cancellation

variable {J : Type*} [DecidableEq J]

theorem toggle_pair_cancels (C S T : Finset J) (i : J) (hs : i ∈ S) (hc : i ∉ C)
    (ht : T ⊆ S) (g : Finset J → ℚ) :
    toggle i T ⊆ S ∧ toggle i T ∩ C = T ∩ C ∧
    (-1 : ℚ)^(S.card - T.card) * g (T ∩ C) +
      (-1 : ℚ)^(S.card - (toggle i T).card) * g (toggle i T ∩ C) = 0 := by
  have same : toggle i T ∩ C = T ∩ C := by
    ext j
    by_cases e : i ∈ T <;> simp [toggle, e] <;> grind
  refine ⟨?_, same, ?_⟩
  · by_cases h : i ∈ T
    · simpa [toggle, h] using (Finset.erase_subset i T).trans ht
    · simpa [toggle, h] using Finset.insert_subset_iff.mpr ⟨hs, ht⟩
  · rw [same]
    by_cases h : i ∈ T
    · have hlen := Finset.card_erase_add_one h
      have hle := Finset.card_le_card ht
      simp only [toggle, h, ↓reduceIte]
      rw [show S.card - (T.erase i).card = (S.card - T.card) + 1 by omega, pow_succ]
      ring
    · have hle := Finset.card_le_card (Finset.insert_subset_iff.mpr ⟨hs, ht⟩)
      rw [Finset.card_insert_of_notMem h] at hle
      simp only [toggle, h, ↓reduceIte, Finset.card_insert_of_notMem h]
      rw [show S.card - T.card = (S.card - (T.card+1)) + 1 by omega, pow_succ]
      ring

/-- The materialized transform returns the change in the global coefficient. Only
local cells are allocated. The linear index can be any enumeration of the powerset. -/
theorem fast_local_rewrite {C : Finset J} {n : ℕ} (e : Cell C ≃ Fin n) (order : List J)
    (hn : order.Nodup) (hc : order.toFinset = C) (g f : Finset J → ℚ) (S : Cell C) :
    fastTransform e order g S =
      mobius (fun T => f T + g (T ∩ C)) S.val - mobius f S.val := by
  rw [fast_transform_correct e order hn hc, local_table_update_coeff_support,
    ite_eq_left (Finset.mem_powerset.mp S.property)]

end Cancellation

section Sorting

variable {α : Type*}

/-- The second output increments at the branch which actually compares two heads. -/
def countedMerge (le : α → α → Bool) : List α → List α → List α × ℕ
  | [], ys => (ys, 0)
  | xs, [] => (xs, 0)
  | x :: xs, y :: ys =>
    if le x y then
      let r := countedMerge le xs (y :: ys)
      (x :: r.1, r.2 + 1)
    else
      let r := countedMerge le (x :: xs) ys
      (y :: r.1, r.2 + 1)
termination_by xs ys => xs.length + ys.length

theorem countedMerge_spec (le : α → α → Bool) (xs ys : List α) :
    (countedMerge le xs ys).1 = xs.merge ys le ∧
      (countedMerge le xs ys).2 ≤ xs.length + ys.length := by
  induction xs generalizing ys with
  | nil => simp [countedMerge]
  | cons x xs ih =>
    induction ys with
    | nil => simp [countedMerge]
    | cons y ys jh =>
      rw [countedMerge, List.cons_merge_cons]
      split_ifs
      · have h := ih (y :: ys)
        exact ⟨congrArg (x :: ·) h.1, by simp only [List.length_cons] at *; omega⟩
      · exact ⟨congrArg (y :: ·) jh.1, by simp only [List.length_cons] at *; omega⟩

def countedSort (le : α → α → Bool) : ℕ → List α → List α × ℕ
  | 0, xs => (xs, 0)
  | d+1, xs =>
    let cut := (xs.length + 1)/2
    let a := countedSort le d (xs.take cut)
    let b := countedSort le d (xs.drop cut)
    let merged := countedMerge le a.1 b.1
    (merged.1, a.2 + b.2 + merged.2)

theorem countedSort_spec (le : α → α → Bool) (depth : ℕ) (xs : List α)
    (h : xs.length ≤ 2^depth) :
    (countedSort le depth xs).1 = xs.mergeSort le ∧
      (countedSort le depth xs).2 ≤ depth * xs.length := by
  induction depth generalizing xs with
  | zero =>
    match xs with
    | [] => simp [countedSort]
    | [x] => simp [countedSort]
    | x :: y :: tail => simp at h
  | succ d ih =>
    let cut := (xs.length+1)/2
    let l := xs.take cut
    let r := xs.drop cut
    have lenL : l.length = (xs.length+1)/2 := by simp [l, cut]; omega
    have lenR : r.length = xs.length - (xs.length+1)/2 := by simp [r, cut]
    rw [pow_succ] at h
    have hl := ih l (by rw [lenL]; omega)
    have hr := ih r (by rw [lenR]; omega)
    have hm := countedMerge_spec le (countedSort le d l).1 (countedSort le d r).1
    rw [hl.1, hr.1, List.length_mergeSort, List.length_mergeSort] at hm
    have splitEq : l ++ r = xs := List.take_append_drop ..
    have hab : l.length + r.length = xs.length := by rw [← List.length_append, splitEq]
    have sorted := List.mergeSort_append (le := le) l r (by omega) (by omega)
    rw [splitEq] at sorted
    change (countedMerge le (countedSort le d l).1 (countedSort le d r).1).1 = _ ∧
      (countedSort le d l).2 + (countedSort le d r).2 +
      (countedMerge le (countedSort le d l).1 (countedSort le d r).1).2 ≤ _
    rw [hl.1, hr.1]
    refine ⟨hm.1.trans sorted.symm, ?_⟩
    have hc := Nat.add_le_add hl.2 hr.2
    rw [← Nat.mul_add, hab] at hc
    rw [Nat.succ_mul]
    omega

theorem sort_coordinate_comparisons (le : α → α → Bool) (xs : List α) (w : ℕ) :
    let result := countedSort le (Nat.log 2 (2*xs.length)) xs
    result.1 = xs.mergeSort le ∧ w * result.2 ≤ w * xs.length * Nat.log 2 (2*xs.length) := by
  have h : xs.length ≤ 2^(Nat.log 2 (2*xs.length)) := by
    by_cases hz : xs.length = 0
    · simp [hz]
    · rw [Nat.mul_comm 2, Nat.log_mul_base (by decide) hz]
      exact Nat.le_of_lt (Nat.lt_pow_succ_log_self (by decide) _)
  obtain ⟨he, hn⟩ := countedSort_spec le _ xs h
  exact ⟨he, (Nat.mul_le_mul_left w hn).trans_eq (by ac_rfl)⟩

end Sorting

section SortedTables

variable {α : Type*} [LinearOrder α]

/-- One adjacent comparison per remaining input element, maintaining the open run.
The head value and positive multiplicity belong to the run already in progress. -/
def packFrom (x : α) (n : ℕ) : List α → List (α × ℕ)
  | [] => [(x,n)]
  | y :: ys => if x = y then packFrom x (n+1) ys else (x,n) :: packFrom y 1 ys

def pack (xs : List α) : List (α × ℕ) :=
  match xs with
  | [] => []
  | x :: tail => packFrom x 1 tail

theorem packFrom_keys (x : α) (n : ℕ) (xs : List α) :
    (packFrom x n xs).map Prod.fst = xs.destutter' (· ≠ ·) x := by
  induction xs generalizing x n with
  | nil => rfl
  | cons y ys ih =>
    by_cases h : x = y <;> simp [packFrom, h, ih]

theorem pack_keys (xs : List α) :
    (pack xs).map Prod.fst = xs.destutter (· ≠ ·) := by
  cases xs with
  | nil => rfl
  | cons x xs => exact packFrom_keys x 1 xs

def weight (v : α) (runs : List (α × ℕ)) :=
  (runs.map fun a => if a.1 = v then a.2 else 0).sum

theorem packFrom_weight (v x : α) (n : ℕ) (xs : List α) :
    weight v (packFrom x n xs) = (if x = v then n else 0) + xs.count v := by
  induction xs generalizing x n with
  | nil => simp [weight, packFrom]
  | cons y ys ih =>
    by_cases h : x = y <;> by_cases hx : x = v <;> by_cases hy : y = v <;>
      simp_all [packFrom, weight, Nat.add_comm, Nat.add_left_comm]

theorem pack_weight (v : α) (xs : List α) : weight v (pack xs) = xs.count v := by
  cases xs with
  | nil => rfl
  | cons x xs =>
    rw [pack, packFrom_weight, List.count_cons]
    by_cases h : x = v <;> simp [h, Nat.add_comm]

theorem weight_at_run {v : α} {k : ℕ} (runs : List (α × ℕ))
    (h : (runs.map Prod.fst).Nodup) (hm : (v,k) ∈ runs) : weight v runs = k := by
  induction runs with
  | nil => simp at hm
  | cons a runs ih =>
    have hn := List.nodup_cons.mp (by simpa only [List.map_cons] using h)
    rcases List.mem_cons.mp hm with e | ht
    · subst a
      have hz : weight v runs = 0 := by
        unfold weight
        apply List.sum_eq_zero
        intro u hu
        obtain ⟨a, ha, rfl⟩ := List.mem_map.mp hu
        have ne : a.1 ≠ v := fun e => hn.1 (List.mem_map.mpr ⟨a, ha, e⟩)
        simp [ne]
      simpa [weight] using congrArg (k + ·) hz
    · have ne : a.1 ≠ v := fun e => hn.1 (List.mem_map.mpr ⟨(v,k), ht, e.symm⟩)
      simpa [weight, ne] using ih hn.2 ht

def sortedRuns (xs : List α) : List (α × ℕ) × ℕ :=
  let sorted := countedSort (fun x y : α => decide (x ≤ y)) (Nat.log 2 (2*xs.length)) xs
  (pack sorted.1, sorted.2 + (sorted.1.length - 1))

theorem sortedRuns_spec (xs : List α) :
    let r := sortedRuns xs
    (r.1.map Prod.fst).Nodup ∧ (r.1.map Prod.fst).Pairwise (· ≤ ·) ∧
    (∀ v, v ∈ r.1.map Prod.fst ↔ v ∈ xs) ∧
    (∀ v k, (v,k) ∈ r.1 → k = xs.count v) ∧
    r.2 ≤ xs.length * Nat.log 2 (2*xs.length) + xs.length := by
  let le := fun x y : α => decide (x ≤ y)
  obtain ⟨he,hc⟩ := sort_coordinate_comparisons le xs 1
  simp only [one_mul] at hc
  have hs : (xs.mergeSort le).Pairwise (· ≤ ·) := List.pairwise_mergeSort' _ _
  have keys : (pack (xs.mergeSort le)).map Prod.fst = (xs.mergeSort le).dedup :=
    (pack_keys _).trans hs.destutter_eq_dedup
  dsimp only [sortedRuns]
  simp only [le] at he hc
  rw [he, List.length_mergeSort]

  refine ⟨?_, ?_, ?_, ?_, ?_⟩
  · rw [keys]; exact List.nodup_dedup _
  · rw [keys]; exact hs.sublist (List.dedup_sublist _)
  · intro v; rw [keys]; simp
  · intro v k h
    rw [← (List.mergeSort_perm xs le).count_eq v, ← pack_weight]
    exact (weight_at_run _ (by rw [keys]; exact List.nodup_dedup _) h).symm
  · omega

end SortedTables

section ComparisonBackend

variable {m : ℕ} {Y : Fin m → Type*} [∀ i, LinearOrder (Y i)]

def sortScanBudget (n : ℕ) := n * Nat.log 2 (2*n) + n

theorem sortScanBudget_mono : Monotone sortScanBudget := by
  intro a b h
  exact Nat.add_le_add (Nat.mul_le_mul h (Nat.log_mono_right (Nat.mul_le_mul_left 2 h))) h

theorem sorted_key_card {α : Type*} [LinearOrder α] (xs : List α) :
    (sortedRuns xs).1.length = xs.toFinset.card := by
  let keys := (sortedRuns xs).1.map Prod.fst
  have h := sortedRuns_spec xs
  have e : keys.toFinset = xs.toFinset := by ext v; simpa [keys] using h.2.2.1 v
  rw [← e, List.toFinset_card_of_nodup h.1, List.length_map]

/-- Full coordinate scan and a single comparison at the least differing index. -/
def tupleCompare {J : Type*} [Fintype J] [LinearOrder J] {Z : J → Type*}
    [∀ j, LinearOrder (Z j)] (x y : (j : J) → Z j) : Ordering :=
  let diff := Finset.univ.filter fun j => x j ≠ y j
  if h : diff.Nonempty then compare (x (diff.min' h)) (y (diff.min' h)) else .eq

theorem tupleCompare_correct {J : Type*} [Fintype J] [LinearOrder J] [WellFoundedLT J]
    {Z : J → Type*} [∀ j, LinearOrder (Z j)] (x y : (j : J) → Z j) :
    tupleCompare x y = compare (toLex x) (toLex y) := by
  unfold tupleCompare
  dsimp only
  split_ifs with hn
  · let D := Finset.univ.filter fun j => x j ≠ y j
    let i := D.min' hn
    have hne : x i ≠ y i := (Finset.mem_filter.mp (D.min'_mem hn)).2
    have same (j : J) (hj : j < i) : x j = y j := by
      by_contra h
      exact (not_le_of_gt hj) (D.min'_le _ (Finset.mem_filter.mpr ⟨Finset.mem_univ _, h⟩))
    rcases lt_or_gt_of_ne hne with h | h
    · exact (compare_lt_iff_lt.mpr h).trans (compare_lt_iff_lt.mpr
        (show toLex x < toLex y from ⟨i,same,h⟩)).symm
    · exact (compare_gt_iff_gt.mpr h).trans (compare_gt_iff_gt.mpr
        (show toLex y < toLex x from ⟨i,fun j hj => (same j hj).symm,h⟩)).symm
  · have e : x = y := by
      funext j
      by_contra hj
      exact hn ⟨j, Finset.mem_filter.mpr ⟨Finset.mem_univ _, hj⟩⟩
    exact (compare_eq_iff_eq.mpr (congrArg toLex e)).symm

@[instance_reducible] noncomputable def projectedOrder {J : Type*} [Fintype J] [LinearOrder J]
    [WellFoundedLT J] (Z : J → Type*) [∀ j, LinearOrder (Z j)] :
    LinearOrder (Lex ((j : J) → Z j)) := by
  let K := Lex ((j : J) → Z j)
  let ord : LinearOrder K := Pi.Lex.linearOrder
  let leD : DecidableLE K := fun x y => decidable_of_iff (tupleCompare (ofLex x) (ofLex y) ≠ .gt)
    (by rw [tupleCompare_correct]; exact compare_le_iff_le)
  let eqD : DecidableEq K := fun x y => decidable_of_iff (tupleCompare (ofLex x) (ofLex y) = .eq)
    (by rw [tupleCompare_correct]; exact compare_eq_iff_eq)
  exact { ord with
    toDecidableLE := leD
    toDecidableEq := eqD
    min_def := by rw [Subsingleton.elim leD ord.toDecidableLE]; exact ord.min_def
    max_def := by rw [Subsingleton.elim leD ord.toDecidableLE]; exact ord.max_def
    compare_eq_compareOfLessAndEq := by
      rw [Subsingleton.elim eqD ord.toDecidableEq]; exact ord.compare_eq_compareOfLessAndEq }

/-- A sorted projection computes both its distinct cardinality and its comparator charge.
Lexicographic projected keys contain exactly A.card value coordinates. -/
noncomputable def projectionJob (R : Finset (Row Y)) (A : Finset (Fin m)) : ℕ × ℕ :=
  letI := projectedOrder (fun j : A => Y j.val)
  let keys := R.toList.map (fun r => toLex (restrictRow A r))
  let runs := sortedRuns keys
  (runs.1.length, 2 * A.card * runs.2)

theorem projectionJob_spec (R : Finset (Row Y)) (A : Finset (Fin m)) :
    (projectionJob R A).1 = (projection R A).card ∧
      (projectionJob R A).2 ≤ 2 * m * sortScanBudget R.card := by
  let _ := projectedOrder (fun j : A => Y j.val)
  let keys := R.toList.map (fun r => toLex (restrictRow A r))
  have len : keys.length = R.card := by simp [keys]
  refine ⟨?_, ?_⟩
  · change (sortedRuns keys).1.length = _
    rw [sorted_key_card]
    calc
      _ = ((projection R A).image toLex).card := by
        apply congrArg Finset.card
        ext u
        simp [keys, projection, Finset.mem_image]
      _ = _ := Finset.card_image_of_injective _ toLex.injective
  · have h := (sortedRuns_spec keys).2.2.2.2
    rw [len] at h
    exact Nat.mul_le_mul (Nat.mul_le_mul_left 2 (by simpa using A.card_le_univ)) h

noncomputable def columnJob (R : Finset (Row Y)) (i : Fin m) :=
  sortedRuns (R.toList.map fun r => r i)

theorem columnJob_spec (R : Finset (Row Y)) (i : Fin m) :
    (columnJob R i).1.length = (columnValues R i).card ∧
    (∀ v ∈ columnValues R i, ∃ k, (v,k) ∈ (columnJob R i).1) ∧
    (∀ v k, (v,k) ∈ (columnJob R i).1 → (slice R i v).Nonempty ∧ (slice R i v).card = k) ∧
    (columnJob R i).2 ≤ sortScanBudget R.card := by
  let xs := R.toList.map fun r => r i
  have hs := sortedRuns_spec xs
  have keys : xs.toFinset = columnValues R i := by ext v; simp [xs, columnValues]
  refine ⟨(sorted_key_card xs).trans (congrArg Finset.card keys), ?_, ?_, ?_⟩
  · intro v hv
    have h := (hs.2.2.1 v).2 (by simpa [← keys] using hv)
    obtain ⟨⟨u,k⟩, hm, rfl⟩ := List.mem_map.mp h
    exact ⟨k, hm⟩
  · intro v k hk
    have hv := (hs.2.2.1 v).1 (List.mem_map.mpr ⟨(v,k), hk, rfl⟩)
    refine ⟨(slice_nonempty_iff ..).2 (by simpa [← keys] using hv), ?_⟩
    rw [hs.2.2.2.1 v k hk]
    have cnt : ∀ l : List (Row Y), (l.map fun r => r i).count v =
        (l.filter fun r => decide (r i = v)).length := by
      intro l
      induction l with
      | nil => simp
      | cons r l ih =>
        by_cases h : r i = v <;> simp [h, ih]
    let f := (R.toList.filter fun r => decide (r i = v))
    have he : f.toFinset = slice R i v := by ext r; simp [f, slice]
    rw [← he, List.toFinset_card_of_nodup (R.nodup_toList.filter _), cnt]
  · simpa [columnJob, xs, sortScanBudget] using hs.2.2.2.2

/-- Materialize one histogram per column. Pick the first varying coordinate and its
least-frequent observed value (ties follow the sorted order). -/
noncomputable def histogramSplit (R : Finset (Row Y)) : Option (Σ i, Y i) × ℕ :=
  let data : Vector (ℕ × Option (Σ i, Y i) × ℕ) m := Vector.ofFn fun i =>
    let job := columnJob R i
    (job.1.length, (job.1.argmin Prod.snd).map (fun r => ⟨i,r.1⟩), job.2)
  let cols := Finset.univ.filter fun i : Fin m => 1 < data[i.val].1
  let cost := ∑ i : Fin m, data[i.val].2.2
  if h : cols.Nonempty then
    (data[(cols.min' h).val].2.1, cost)
  else (none, cost)

theorem histogramSplit_spec (R : Finset (Row Y)) :
    (histogramSplit R).2 ≤ m * sortScanBudget R.card ∧
    (match (histogramSplit R).1 with
    | none => ¬ (varying R).Nonempty
    | some ⟨i,v⟩ => (slice R i v).Nonempty ∧ (R.filter fun r => r i ≠ v).Nonempty ∧
        (slice R i v).card ≤ R.card / 2) := by
  classical
  have eq : (Finset.univ.filter fun i : Fin m => 1 < (columnJob R i).1.length) = varying R := by
    ext i
    simp [varying, (columnJob_spec R i).1]
  have cost : (∑ i : Fin m, (columnJob R i).2) ≤ m * sortScanBudget R.card := by
    simpa using Finset.sum_le_sum (s := Finset.univ) (fun i _ => (columnJob_spec R i).2.2.2)
  simp only [histogramSplit, Vector.getElem_ofFn, Fin.eta, eq]
  split_ifs with h
  · refine ⟨cost, ?_⟩
    let i := (varying R).min' h
    have hi := (Finset.mem_filter.mp ((varying R).min'_mem h)).2
    obtain ⟨hl, hvalues, hcounts, _⟩ := columnJob_spec R i
    have existsRun : ((columnJob R i).1.argmin Prod.snd).isSome := by
      by_contra! hn
      have hz : (columnJob R i).1 = [] := (List.argmin_eq_none (f := (Prod.snd : Y i × ℕ → ℕ))).mp
        (by simpa using hn)
      rw [hz] at hl
      change 1 < (columnValues R i).card at hi
      simp at hl
      omega
    obtain ⟨⟨v,k⟩, hv⟩ := Option.isSome_iff_exists.mp existsRun
    simp only [show ((columnJob R ((varying R).min' h)).1.argmin Prod.snd) = some (v,k) from hv,
      Option.map_some]
    have hmem := List.argmin_mem (f := Prod.snd) (show (v,k) ∈ _ from hv)
    obtain ⟨hq, hk⟩ := hcounts v k hmem
    obtain ⟨u, hu, hne⟩ := Finset.exists_mem_ne (s := columnValues R i) hi v
    obtain ⟨x,hx,hxu⟩ := Finset.mem_image.mp hu
    refine ⟨hq, ⟨x, Finset.mem_filter.mpr ⟨hx,hxu ▸ hne⟩⟩, ?_⟩
    apply (least_frequent_small_half R i v u hq ((slice_nonempty_iff ..).2 hu) hne.symm _).2
    intro w hw
    obtain ⟨l,hw'⟩ := hvalues w ((slice_nonempty_iff ..).1 hw)
    rw [hk, (hcounts _ _ hw').2]
    exact List.le_of_mem_argmin hw' (show (v,k) ∈ _ from hv)
  · exact ⟨cost,h⟩

end ComparisonBackend

section MeasuredFactorization

variable {m : ℕ} {Y : Fin m → Type*} [∀ i, LinearOrder (Y i)]

theorem projection_union (Q S : Finset (Row Y)) (A : Finset (Fin m)) :
    projection (Q ∪ S) A = projection Q A ∪ projection S A := by
  classical
  ext t
  simp only [projection_mem_iff, Finset.mem_union]
  grind

theorem projection_agreement_by_counts (Q S : Finset (Row Y)) (A : Finset (Fin m)) :
    projection Q A = projection S A ↔
    (projection Q A).card = (projection (Q ∪ S) A).card ∧
    (projection S A).card = (projection (Q ∪ S) A).card := by
  rw [projection_union]
  constructor
  · intro h
    simp [h]
  · rintro ⟨h₁,h₂⟩
    exact (Finset.eq_of_subset_of_card_le Finset.subset_union_left h₁.ge).trans
      (Finset.eq_of_subset_of_card_le Finset.subset_union_right h₂.ge).symm

/-- Test the common factor by four distinct projection counts. The union test compares
finite cardinalities, so no additional tuple comparisons are needed for set equality. -/
noncomputable def factorJob (R Q S : Finset (Row Y)) (i : Fin m) (A : Finset (Fin m)) :
    Bool × ℕ :=
  let sa := projectionJob S A
  let sb := projectionJob S Aᶜ
  let qa := projectionJob Q A
  let ra := projectionJob R A
  (decide (i ∉ A ∧ S.card = sa.1 * sb.1 ∧ qa.1 = ra.1 ∧ sa.1 = ra.1),
    sa.2 + sb.2 + qa.2 + ra.2)

theorem factorJob_spec (R : Finset (Row Y)) (i : Fin m) (v : Y i) (A : Finset (Fin m)) :
    let Q := slice R i v
    let S := R.filter fun r => r i ≠ v
    (factorJob R Q S i A).1 = acceptBlock R i v A ∧
      (factorJob R Q S i A).2 ≤ 8 * m * sortScanBudget R.card := by
  classical
  let Q := slice R i v
  let S := R.filter fun r => r i ≠ v
  have e : Q ∪ S = R := by ext r; simp [Q, S, slice]; grind
  have hc := projection_agreement_by_counts Q S A
  rw [e] at hc
  change (factorJob R Q S i A).1 = _ ∧ (factorJob R Q S i A).2 ≤ _
  obtain ⟨ea,ha⟩ := projectionJob_spec S A
  obtain ⟨eb,hb⟩ := projectionJob_spec S Aᶜ
  obtain ⟨ec,hh⟩ := projectionJob_spec Q A
  obtain ⟨ed,hd⟩ := projectionJob_spec R A
  constructor
  · apply Bool.eq_iff_iff.mpr
    simp only [factorJob, ea, eb, ec, ed, ← hc, acceptBlock, decide_eq_true_eq]
    dsimp only [Q,S]
    congr! 3
  · have hS := sortScanBudget_mono (Finset.card_filter_le R (fun r : Row Y => r i ≠ v))
    have hQ := sortScanBudget_mono (Finset.card_filter_le R (fun r : Row Y => r i = v))
    change sortScanBudget S.card ≤ _ at hS
    change sortScanBudget Q.card ≤ _ at hQ
    dsimp only [factorJob]
    calc
      _ ≤ 2*m*sortScanBudget S.card + 2*m*sortScanBudget S.card +
          2*m*sortScanBudget Q.card + 2*m*sortScanBudget R.card := by omega
      _ ≤ 2*m*sortScanBudget R.card + 2*m*sortScanBudget R.card +
          2*m*sortScanBudget R.card + 2*m*sortScanBudget R.card := by gcongr
      _ = _ := by ring

noncomputable def checkedBlocks (R Q S : Finset (Row Y)) (i : Fin m)
    (q : Fin m → Finset (Fin m)) : (Fin m → Finset (Fin m)) × ℕ :=
  let keys := (Finset.univ.image q).toList
  let jobs := keys.map fun A => (A, factorJob R Q S i A)
  let kept := ((jobs.filter fun a => a.2.1).map Prod.fst).toFinset
  let residual := (kept.biUnion id)ᶜ
  (fun j => if q j ∈ kept then q j else residual, (jobs.map fun a => a.2.2).sum)

theorem checkedBlocks_spec (R : Finset (Row Y)) (i : Fin m) (v : Y i)
    (q : Fin m → Finset (Fin m)) :
    let Q := slice R i v
    let S := R.filter fun r => r i ≠ v
    (checkedBlocks R Q S i q).1 = rebuild R i v q ∧
      (checkedBlocks R Q S i q).2 ≤ m * (8*m*sortScanBudget R.card) := by
  classical
  let Q := slice R i v
  let S := R.filter fun r => r i ≠ v
  let keys := (Finset.univ.image q).toList
  let jobs := keys.map fun A => (A, factorJob R Q S i A)
  have he : ((jobs.filter fun a => a.2.1).map Prod.fst).toFinset =
      (Finset.univ.image q).filter fun a => acceptBlock R i v a = true := by
    ext A
    simp [jobs, keys, Q, S]
    constructor
    · rintro ⟨a,rfl,ha⟩
      exact ⟨⟨a,rfl⟩,(factorJob_spec R i v (q a)).1 ▸ ha⟩
    · rintro ⟨⟨a,rfl⟩,ha⟩
      exact ⟨a,rfl,by rw [(factorJob_spec R i v (q a)).1]; exact ha⟩
  refine ⟨?_, ?_⟩
  · unfold checkedBlocks rebuild
    dsimp only
    rw [he]
  · have bound (l : List (Finset (Fin m))) :
        (l.map (fun A => (factorJob R Q S i A).2)).sum ≤ l.length * (8*m*sortScanBudget R.card) := by
      induction l with
      | nil => simp
      | cons A l ih =>
        simpa [Nat.succ_mul, Nat.add_comm] using Nat.add_le_add (factorJob_spec R i v A).2 ih
    change (jobs.map (fun a => a.2.2)).sum ≤ _
    simp only [jobs, List.map_map, Function.comp_def]
    exact (bound keys).trans (Nat.mul_le_mul_right _ (by
      change (Finset.univ.image q).toList.length ≤ m
      simpa using Finset.card_image_le (s := Finset.univ) (f := q)))

/-- The instruction count tracks comparisons of row-coordinate values. Arithmetic on
counts, set operations on column names, and materialization of projected rows are separate. -/
noncomputable def countedFactorize : ℕ → Finset (Row Y) → (Fin m → Finset (Fin m)) × ℕ
  | 0, _ => (fun j => {j}, 0)
  | fuel+1, R =>
    let split := histogramSplit R
    match split.1 with
    | none => (fun j => {j}, split.2)
    | some ⟨i,v⟩ =>
      let Q := slice R i v
      let S := R.filter fun r => r i ≠ v
      let child := countedFactorize fuel Q
      let out := checkedBlocks R Q S i child.1
      (out.1, split.2 + 2*R.card + child.2 + out.2)

theorem half_envelope {c m q n : ℕ} (h : q ≤ n/2) :
    2 * comparisonEnvelope c m q ≤ comparisonEnvelope c m n := by
  have hh : 2*q ≤ n := by omega
  unfold comparisonEnvelope
  calc
    _ = c*m^2*(2*q)*Nat.log 2 (2*q) := by ring
    _ ≤ _ := Nat.mul_le_mul (Nat.mul_le_mul_left _ hh)
      (Nat.log_mono_right (by omega))

theorem per_level_bound (m n : ℕ) (hn : 0 < n) :
    m * sortScanBudget n ≤ comparisonEnvelope 20 m n ∧
    (0 < m → m*sortScanBudget n + 2*n + m*(8*m*sortScanBudget n) ≤ comparisonEnvelope 20 m n) := by
  let L := Nat.log 2 (2*n)
  have hL : 1 ≤ L := by
    dsimp [L]
    rw [Nat.mul_comm 2, Nat.log_mul_base (by decide) (by omega)]
    omega
  have nle : n ≤ n*L := by simpa using Nat.mul_le_mul_left n hL
  have b : sortScanBudget n ≤ 2*(n*L) := by dsimp [sortScanBudget,L] at *; omega
  have hmn : m * (n*L) ≤ m^2*(n*L) := Nat.mul_le_mul_right _ (by
    by_cases h : m = 0
    · simp [h]
    · rw [pow_two]; simpa using Nat.mul_le_mul_left m (by omega : 1 ≤ m))
  constructor
  · calc
      _ ≤ m * (2*(n*L)) := Nat.mul_le_mul_left _ b
      _ = 2*(m*(n*L)) := by ring
      _ ≤ 20*(m^2*(n*L)) := Nat.mul_le_mul (by decide) hmn
      _ = _ := by unfold comparisonEnvelope; dsimp [L]; ring
  · intro hm
    have hn' : n*L ≤ m*(n*L) := by simpa using Nat.mul_le_mul_right (n*L) hm
    calc
      _ ≤ m*(2*(n*L)) + 2*n + m*(8*m*(2*(n*L))) := by gcongr
      _ = 2*(m*(n*L)) + 2*n + 16*(m^2*(n*L)) := by ring
      _ ≤ 20*(m^2*(n*L)) := by omega
      _ = _ := by unfold comparisonEnvelope; dsimp [L]; ring

theorem counted_factorization_correct (fuel : ℕ) (R : Finset (Row Y)) (hr : R.Nonempty)
    (hf : R.card ≤ fuel) :
    (countedFactorize fuel R).1 = atom R ∧
      (countedFactorize fuel R).2 ≤ 2 * comparisonEnvelope 20 m R.card := by
  induction fuel generalizing R with
  | zero => have := Finset.card_pos.mpr hr; omega
  | succ fuel ih =>
    have hs := histogramSplit_spec R
    have localBound := per_level_bound m R.card (Finset.card_pos.mpr hr)
    rw [countedFactorize]
    cases he : (histogramSplit R).1 with
    | none =>
      simp only [he] at hs
      exact ⟨singleton_atoms_of_constant R hs.2, by dsimp only; omega⟩
    | some s =>
      obtain ⟨i,v⟩ := s
      simp only [he] at hs
      let Q := slice R i v
      have dec : Q.card ≤ fuel := by have := hs.2.2.2; change (slice R i v).card ≤ fuel; omega
      obtain ⟨hchild, cchild⟩ := ih Q hs.2.1 dec
      have hj := checkedBlocks_spec R i v (countedFactorize fuel Q).1
      refine ⟨hj.1.trans (by rw [hchild]; exact rebuild_correct _ _ _ hs.2.1 hs.2.2.1), ?_⟩
      have hh := half_envelope (c := 20) (m := m) hs.2.2.2
      have per := localBound.2 (Nat.zero_lt_of_lt i.isLt)
      have bound := hj.2
      dsimp only at bound ⊢
      dsimp only [Q] at cchild bound
      omega

/-- One small-half recursion returns the unique finest Cartesian partition (up to
renaming of blocks) and a concrete comparison budget, with c = 20 in Eq. (5.1b). -/
theorem prime_relation_factorization_correct (R : Finset (Row Y)) (hr : R.Nonempty) :
    let result := countedFactorize R.card R
    Cartesian R result.1 ∧
    (∀ (B : Type) [Fintype B] [DecidableEq B] (p : Fin m → B), Cartesian R p ↔
      ∀ i j, result.1 i = result.1 j → p i = p j) ∧
    result.2 ≤ 2 * (20 * m^2 * R.card * Nat.log 2 (2*R.card)) := by
  obtain ⟨h,cost⟩ := counted_factorization_correct R.card R hr le_rfl
  dsimp only
  rw [h]
  exact ⟨(atom_partition_universal R hr).1, (atom_partition_universal R hr).2, cost⟩

end MeasuredFactorization

section QueryTable

variable {J : Type*} [Fintype J] [DecidableEq J]

def monomial (x : J → Bool) (S : Finset J) : ℚ :=
  ∏ j ∈ S, if x j then 1 else 0

theorem monomial_indicator (x : J → Bool) (S : Finset J) :
    monomial x S = if S ⊆ support x then 1 else 0 := by
  by_cases h : S ⊆ support x
  · rw [ite_eq_left h]
    apply Finset.prod_eq_one
    intro j hj
    simp [(Finset.mem_filter.mp (h hj)).2]
  · rw [ite_eq_right h]
    obtain ⟨j,hj,h₀⟩ := Finset.not_subset.mp h
    apply Finset.prod_eq_zero hj
    have e : x j = false := by simpa [support] using h₀
    simp [e]

theorem multilinear_evaluation (b : Finset J → ℚ) (x : J → Bool) :
    (∑ S, b S * monomial x S) = zeta b (support x) := by
  simp_rw [monomial_indicator]
  simp only [mul_ite, mul_one, mul_zero, ← Finset.sum_filter]
  have e : (Finset.univ.filter fun S : Finset J => S ⊆ support x) = (support x).powerset := by
    ext S; simp
  rw [e]; rfl

def validAnchors (m w : ℕ) := (Finset.univ : Finset (Finset (Fin m))).filter fun T => T.card ≤ w

theorem validAnchors_card (m w : ℕ) :
    (validAnchors m w).card = ∑ j ∈ Finset.range (min w m + 1), m.choose j := by
  let U := (Finset.univ : Finset (Fin m))
  let range := Finset.range (min w m + 1)
  have e : validAnchors m w = range.biUnion (fun j => U.powersetCard j) := by
    ext T
    simp only [validAnchors, Finset.mem_filter, Finset.mem_univ, true_and, Finset.mem_biUnion,
      Finset.mem_powersetCard, U, Finset.subset_univ, range, Finset.mem_range]
    have h : T.card ≤ m := by simpa using T.card_le_univ
    constructor
    · intro hw; exact ⟨T.card,by omega, rfl⟩
    · rintro ⟨k,hk,rfl⟩; omega
  rw [e, Finset.card_biUnion (fun _ _ _ _ h => Finset.disjoint_powersetCard_of_ne h U U)]
  simp [U, range, Finset.card_powersetCard]

def accumulate (S : Finset J) (readValue : Finset J → ℚ) (acc : ℚ) (T : Finset J) :=
  if Even (S.card - T.card) then acc + readValue T else acc - readValue T

omit [Fintype J] [DecidableEq J] in
theorem signed_accumulation (S : Finset J) (readValue : Finset J → ℚ) (keys : List (Finset J))
    (acc : ℚ) : keys.foldl (accumulate S readValue) acc =
      acc + (keys.map fun T => (-1 : ℚ)^(S.card-T.card) * readValue T).sum := by
  induction keys generalizing acc with
  | nil => simp
  | cons T ts ih =>
    rw [List.foldl_cons, ih]
    by_cases he : Even (S.card - T.card)
    · simp [accumulate, he, he.neg_one_pow, add_assoc]
    · have ho := Nat.not_even_iff_odd.mp he
      simp [accumulate, he, ho.neg_one_pow, sub_eq_add_neg, add_assoc]

/-- The buffer receives one oracle answer per low-order anchor. Each fold step then
performs exactly one rational addition or subtraction against a buffered answer. -/
noncomputable def cachedRecovery {m w n : ℕ} (e : {S // S ∈ validAnchors m w} ≃ Fin n)
    (f : (Fin m → Bool) → ℚ) : Finset (Fin m) → ℚ × ℕ :=
  let table := materialize e fun S => f (anchor S.val)
  let lookup (T : Finset (Fin m)) := if h : T.card ≤ w then
    table ⟨T,Finset.mem_filter.mpr ⟨Finset.mem_univ _,h⟩⟩ else 0
  fun S => if S.card ≤ w then
    countedFold (fun acc T => (accumulate S lookup acc T, 1)) 0 S.powerset.toList else (0, 0)

theorem cachedRecovery_spec {m w n : ℕ} (e : {S // S ∈ validAnchors m w} ≃ Fin n)
    (f : (Fin m → Bool) → ℚ) (h : DegreeLE f w) :
    (∀ S, (cachedRecovery e f S).1 = coeff f S) ∧
    (∀ S, (cachedRecovery e f S).2 = if S.card ≤ w then 2 ^ S.card else 0) ∧
    n = ∑ j ∈ Finset.range (min w m + 1), m.choose j := by
  refine ⟨?_, ?_, ?_⟩
  · intro S
    by_cases hs : S.card ≤ w
    · simp only [cachedRecovery, hs, ↓reduceIte, countedFold_value, signed_accumulation, zero_add,
        Finset.sum_map_toList, coeff, mobius]
      apply Finset.sum_congr rfl
      intro T ht
      have hw := (Finset.card_le_card (Finset.mem_powerset.mp ht)).trans hs
      simp [hw,materialize_apply]
    · simp [cachedRecovery, hs, h S (by omega)]
  · intro S
    by_cases hs : S.card ≤ w
    · simp [cachedRecovery, hs, countedFold_unit]
    · simp [cachedRecovery, hs]
  · have hn := Fintype.card_congr e
    simp only [Fintype.card_coe, Fintype.card_fin] at hn
    exact hn.symm.trans (validAnchors_card m w)

end QueryTable

section AllRandomizedTrees

variable {X : Type*}

def queryDepth : QueryTree X Bool Bool → ℕ
  | .done _ => 0
  | .read _ next => max (queryDepth (next false)) (queryDepth (next true)) + 1

theorem queries_le_depth (t : QueryTree X Bool Bool) (E : Env X Bool) :
    (execute E t).1.length ≤ queryDepth t := by
  induction t with
  | done o => simp [execute, queryDepth]
  | read k next ih =>
    cases hk : E k with
    | false => simpa [execute, hk, queryDepth] using
        (ih false).trans (Nat.le_max_left (queryDepth (next false)) (queryDepth (next true)))
    | true => simpa [execute, hk, queryDepth] using
        (ih true).trans (Nat.le_max_right (queryDepth (next false)) (queryDepth (next true)))

noncomputable def depthMenu [Fintype X] : ℕ → Finset (QueryTree X Bool Bool) := by
  classical
  exact fun n => Nat.rec {QueryTree.done false, QueryTree.done true}
    (fun _ old => {QueryTree.done false, QueryTree.done true} ∪
      ((Finset.univ : Finset X) ×ˢ (old ×ˢ old)).image
        (fun entry => QueryTree.read entry.1 (fun ans => if ans then entry.2.2 else entry.2.1))) n

theorem depthMenu_complete [Fintype X] (q : ℕ) (t : QueryTree X Bool Bool) :
    t ∈ depthMenu q ↔ queryDepth t ≤ q := by
  classical
  induction q generalizing t with
  | zero =>
    cases t with
    | done b => cases b <;> simp [depthMenu, queryDepth]
    | read k next => simp [depthMenu, queryDepth]
  | succ q ih =>
    change t ∈ ({QueryTree.done false, QueryTree.done true} ∪
      ((Finset.univ : Finset X) ×ˢ (depthMenu q ×ˢ depthMenu q)).image
      (fun entry => QueryTree.read entry.1 (fun ans => if ans then entry.2.2 else entry.2.1))) ↔ _
    cases t with
    | done b => cases b <;> simp [queryDepth]
    | read k next =>
      simp only [Finset.mem_union, Finset.mem_insert, Finset.mem_singleton, reduceCtorEq,
        or_self, false_or, Finset.mem_image, queryDepth, Nat.add_le_add_iff_right, max_le_iff]
      constructor
      · rintro ⟨⟨j,a,b⟩, h, e⟩
        cases e
        exact ⟨(ih _).1 (Finset.mem_product.mp (Finset.mem_product.mp h).2).1,
          (ih _).1 (Finset.mem_product.mp (Finset.mem_product.mp h).2).2⟩
      · rintro ⟨ha,hb⟩
        refine ⟨(k,next false,next true), Finset.mem_product.mpr ⟨Finset.mem_univ _,
          Finset.mem_product.mpr ⟨(ih _).2 ha,(ih _).2 hb⟩⟩, ?_⟩
        congr 1
        funext b
        cases b <;> rfl

/-- The finite menu contains every binary-answer tree of depth at most q. Therefore
arbitrary real weights on this menu range over all laws on depth-bounded trees. -/
theorem all_depth_bounded_laws (m q : ℕ)
    (p : (depthMenu (X := Fin m → Bool) q) → ℝ) (hp : ∀ t, 0 ≤ p t) (h1 : ∑ t, p t = 1)
    (δ : ℝ) (h0 : (∑ t, p t * accepts t.val (fun _ => false)) ≤ δ)
    (hz : ∀ z, 1 - δ ≤ ∑ t, p t * accepts t.val (spike z)) :
    (1 - 2*δ) * (2 : ℝ)^m ≤ q := by
  apply blackbox_spike_query_lower_bounds (fun t => t.val) p hp h1 q _ δ h0 hz
  intro t
  exact (queries_le_depth _ _).trans ((depthMenu_complete _ _).1 t.property)

end AllRandomizedTrees

section CliqueWidth

open Classical in
noncomputable def laterNeighbors {m : ℕ} (order : Fin m ≃ Fin m) (v : Fin m) :=
  Finset.univ.filter fun u => order v < order u ∧ supportEdge completeQuadratic v u

/-- On the complete graph every remaining pair already touches, so elimination
adds no adjacency. The induced width of an order is the maximum later-neighbor count. -/
noncomputable def cliqueWidth {m : ℕ} (order : Fin m ≃ Fin m) :=
  Finset.univ.sup fun v => (laterNeighbors order v).card

theorem every_clique_elimination_order_width {m : ℕ} (hm : 2 ≤ m) (order : Fin m ≃ Fin m) :
    cliqueWidth order = m - 1 := by
  classical
  obtain ⟨v,hv⟩ := (c86b_quadratic_complete_graph_high_treewidth hm).2.2.2 order
  apply Nat.le_antisymm
  · apply Finset.sup_le
    intro u _
    have hs : laterNeighbors order u ⊆ Finset.univ.erase u := by
      intro t ht
      have hlt := (Finset.mem_filter.mp ht).2.1
      exact Finset.mem_erase.mpr ⟨fun e => (e ▸ lt_irrefl _ : ¬order u < order t) hlt,
        Finset.mem_univ _⟩
    simpa [Finset.card_erase_of_mem] using Finset.card_le_card hs
  · rw [← hv]
    exact Finset.le_sup (f := fun u => (laterNeighbors order u).card) (Finset.mem_univ _)

theorem complete_graph_treewidth {m : ℕ} (hm : 2 ≤ m) :
    IsLeast (Set.range (@cliqueWidth m)) (m-1) := by
  refine ⟨⟨Equiv.refl _, every_clique_elimination_order_width hm _⟩, ?_⟩
  rintro _ ⟨o,rfl⟩
  rw [every_clique_elimination_order_width hm]

theorem quadratic_degree_bound (m : ℕ) : DegreeLE (fun x : Fin m → Bool =>
    completeQuadratic (support x)) 2 := by
  intro S h
  simpa [coeff, support_anchor] using
    (quadratic_coeff S).trans (ite_eq_right (Nat.ne_of_gt h))

end CliqueWidth

open scoped symmDiff in
theorem toggle_eq_symmDiff_singleton {J : Type*} [DecidableEq J] (T : Finset J) (i : J) :
    toggle i T = T ∆ {i} := by
  ext j
  by_cases h : i ∈ T <;> simp [toggle, h, Finset.mem_symmDiff] <;> grind

theorem spike_cost_reply {m : ℕ} (z x : Fin m → Bool) :
    spikeCost z x = if spike z x then 1 else 0 := by simp [spikeCost, spike]

section InvalidationProgram

variable {K I V O X : Type*} [DecidableEq K] [DecidableEq I]

abbrev PostingIndex (K I : Type*) := K → Finset I

def IndexSound (tasks : Finset I) (idx : PostingIndex K I) (reads : I → Finset K) : Prop :=
  ∀ i k, i ∈ idx k ↔ i ∈ tasks ∧ k ∈ reads i

def visitPosting (seen : Finset I) : List I → Finset I × ℕ
  | [] => (seen, 0)
  | i :: rest =>
    let visited := visitPosting (insert i seen) rest
    (visited.1, visited.2 + 1)

theorem visitPosting_spec (seen : Finset I) (posting : List I) :
    visitPosting seen posting = (posting.toFinset ∪ seen, posting.length) := by
  induction posting generalizing seen with
  | nil => simp [visitPosting]
  | cons i rest ih => simp [visitPosting, ih, Finset.union_insert]

/-- Each written key performs a dictionary lookup and enumerates its posting.
The affected tasks are deduplicated before replay. -/
noncomputable def scanPostings (idx : PostingIndex K I) : List K → Finset I × ℕ
  | [] => (∅, 0)
  | k :: ks =>
    let posting := idx k
    let rest := scanPostings idx ks
    let visits := visitPosting rest.1 posting.toList
    (visits.1, 1 + visits.2 + rest.2)

theorem scanPostings_spec (idx : PostingIndex K I) (keys : List K) :
    (scanPostings idx keys).1 = keys.toFinset.biUnion idx ∧
    (scanPostings idx keys).2 = (keys.map fun k => 1 + (idx k).card).sum := by
  classical
  induction keys with
  | nil => simp [scanPostings]
  | cons k ks ih => simp [scanPostings, visitPosting_spec, ih.1, ih.2]

/-- One abstract posting mutation per key. Both the post-state and the bill are
returned by the same run, even when deleting the last task at a key. -/
def editPostings (add : Bool) (i : I) (idx : PostingIndex K I) :
    List K → PostingIndex K I × ℕ
  | [] => (idx, 0)
  | k :: ks =>
    let rest := editPostings add i idx ks
    let posting := rest.1 k
    (Function.update rest.1 k (if add then insert i posting else posting.erase i), rest.2 + 1)

theorem editPostings_spec (add : Bool) (i : I) (idx : PostingIndex K I) (keys : List K) :
    (∀ j k, j ∈ (editPostings add i idx keys).1 k ↔
      if j = i ∧ k ∈ keys then add = true else j ∈ idx k) ∧
    (editPostings add i idx keys).2 = keys.length := by
  induction keys with
  | nil => simp [editPostings]
  | cons key ks ih =>
    refine ⟨?_, by simp [editPostings, ih.2]⟩
    intro j k
    by_cases hk : k = key <;> by_cases hj : j = i <;> cases add <;>
      simp [editPostings, Function.update, hk, hj, ih.1]

noncomputable def refreshTasks (idx : PostingIndex K I) (old : I → Finset K)
    (trees : I → QueryTree K V O) (E' : Env K V) : List I → PostingIndex K I × ℕ
  | [] => (idx, 0)
  | i :: rest =>
    let tail := refreshTasks idx old trees E' rest
    let reads := (execute E' (trees i)).1
    let removed := editPostings false i tail.1 (old i).toList
    let inserted := editPostings true i removed.1 (reads.map Prod.fst).toFinset.toList
    (inserted.1, reads.length + removed.2 + inserted.2 + tail.2)

theorem refreshTasks_spec (idx : PostingIndex K I) (old : I → Finset K)
    (trees : I → QueryTree K V O) (E' : Env K V) (affectedTasks : List I) :
    (∀ j k, j ∈ (refreshTasks idx old trees E' affectedTasks).1 k ↔
      (j ∈ affectedTasks ∧ k ∈ footprint (trees j) E') ∨
      (j ∈ idx k ∧ ¬(j ∈ affectedTasks ∧ k ∈ old j))) ∧
    (refreshTasks idx old trees E' affectedTasks).2 =
      (affectedTasks.map fun i => (execute E' (trees i)).1.length +
        (old i).card + (footprint (trees i) E').card).sum := by
  induction affectedTasks with
  | nil => simp [refreshTasks]
  | cons i rest ih =>
    constructor
    · intro j k
      simp only [refreshTasks, (editPostings_spec ..).1, Finset.mem_toList,
        List.mem_cons, ih.1, footprint]
      split_ifs <;> grind
    · simp only [refreshTasks, (editPostings_spec ..).2, Finset.length_toList,
        ih.2, List.map_cons, List.sum_cons, footprint]

structure InvalidationResult (K I X : Type*) where
  index : PostingIndex K I
  operations : ℕ
  emitted : List X

/-- Lookups and membership writes cost one abstract dictionary operation each.
Input witnesses are emitted once after all affected verifiers have been rerun. -/
noncomputable def applyInvalidation (idx : PostingIndex K I) (old : I → Finset K)
    (trees : I → QueryTree K V O) (E' : Env K V) (W : Finset K) (witnesses : List X) :
    InvalidationResult K I X :=
  let scan := scanPostings idx W.toList
  let refreshed := refreshTasks idx old trees E' scan.1.toList
  ⟨refreshed.1, scan.2 + refreshed.2 + witnesses.length, witnesses⟩

theorem invalidation_action_count (idx : PostingIndex K I) (old : I → Finset K)
    (trees : I → QueryTree K V O) (E' : Env K V) (W : Finset K) (witnesses : List X) :
    (applyInvalidation idx old trees E' W witnesses).operations = W.card + (∑ k ∈ W, (idx k).card) +
      (∑ i ∈ W.biUnion idx, ((execute E' (trees i)).1.length +
        (old i).card + (footprint (trees i) E').card)) + witnesses.length := by
  simp [applyInvalidation, (scanPostings_spec ..).1, (scanPostings_spec ..).2,
    (refreshTasks_spec ..).2, Finset.sum_add_distrib]

theorem footprint_operation_bound (tasks : Finset I) (trees : I → QueryTree K V O)
    (E E' : Env K V) (W : Finset K) (witnesses : List X)
    (idx : PostingIndex K I) (old : I → Finset K) (sound : IndexSound tasks idx old)
    (prev : ∀ i ∈ tasks, old i = footprint (trees i) E)
    (frame : ∀ k ∉ W, E' k = E k) :
    let run := applyInvalidation idx old trees E' W witnesses
    IndexSound tasks run.index (fun i => footprint (trees i) E') ∧ run.emitted = witnesses ∧
    run.operations = W.card + (∑ k ∈ W, (idx k).card) +
      (∑ i ∈ W.biUnion idx, ((execute E' (trees i)).1.length +
        (old i).card + (footprint (trees i) E').card)) + witnesses.length := by
  refine ⟨?_, rfl, invalidation_action_count ..⟩
  intro i k
  simp only [applyInvalidation, (scanPostings_spec ..).1, Finset.toList_toFinset,
    (refreshTasks_spec ..).1, Finset.mem_toList, sound i k]
  by_cases ha : i ∈ W.biUnion idx
  · obtain ⟨key, _, hi⟩ := Finset.mem_biUnion.mp ha
    have reg := ((sound i key).mp hi).1
    simp [ha, reg]
  · by_cases reg : i ∈ tasks
    · have keep : footprint (trees i) E' = old i := by
        rw [prev i reg]
        apply (deterministic_trace_frame (trees i) E E' _).2
        intro key hk
        apply frame
        exact fun hw => ha (Finset.mem_biUnion.mpr ⟨key,hw,(sound i key).mpr
          ⟨reg,(prev i reg).symm ▸ hk⟩⟩)
      simp [ha, reg, keep]
    · simp [ha, reg]

end InvalidationProgram

end AlayaFormal.JointExecution.ConstructiveDiscovery
