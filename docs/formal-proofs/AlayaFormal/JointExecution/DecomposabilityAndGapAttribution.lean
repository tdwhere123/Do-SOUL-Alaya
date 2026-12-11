module

public import AlayaFormal.JointExecution.DirectedConfigTaskSystem
public import AlayaFormal.JointExecution.FullResourceCertifiedPlanning

/-! # Exact decomposition, repair and attribution

Independent factors retain all `∏ j, k j` coordinate-distinguishable configurations.
Separate fixed-width registers occupy `∑ j, Nat.clog 2 (k j)` bits. In the additive
solver, `∑ j, k j` counts state-table entries per layer.
-/

@[expose] public section

namespace AlayaFormal.JointExecution

open scoped BigOperators

abbrev ProdState {m : ℕ} (X : Fin m → Type*) := (j : Fin m) → X j

section Representation

variable {m : ℕ} (X : Fin m → Type*) [∀ j, Fintype (X j)]

/-- The code uses precisely the valid local indices, including for non-power-of-two alphabets. -/
noncomputable def factorIndexCode :
    ProdState X ≃ ((j : Fin m) → Fin (Fintype.card (X j))) :=
  Equiv.piCongrRight fun j => Fintype.equivFin (X j)

def factorBitWidth := ∑ j, Nat.clog 2 (Fintype.card (X j))

/-- Cartesian state count, per-layer local table width, and lossless coordinate indexing. -/
theorem independent_factors_full_state_count_vs_factored_repr :
    Fintype.card (ProdState X) = ∏ j, Fintype.card (X j) ∧
    Fintype.card (Σ j, X j) = ∑ j, Fintype.card (X j) ∧
    Function.Bijective (factorIndexCode X) ∧
    (∀ x y : ProdState X, x ≠ y → ∃ j, x j ≠ y j) :=
  ⟨Fintype.card_pi, Fintype.card_sigma, (factorIndexCode X).bijective, by
    intro x y h
    by_contra! hn
    exact h (funext hn)⟩

theorem independent_binary_coordinates (n : ℕ) :
    Fintype.card (ProdState (fun _ : Fin n => Bool)) = 2 ^ n ∧
    factorBitWidth (fun _ : Fin n => Bool) = n ∧
    ∀ x y : Fin n → Bool, x ≠ y → ∃ j, x j ≠ y j := by
  refine ⟨by simp [ProdState], ?_,
    (independent_factors_full_state_count_vs_factored_repr (fun _ : Fin n => Bool)).2.2.2⟩
  simp [factorBitWidth, show Nat.clog 2 2 = 1 by decide]

/-- The fixed-width code embeds the valid indices into binary registers. Unused bit patterns
are permitted, and decoding on the image recovers each coordinate. -/
noncomputable def factorRegisterCode :
    ProdState X ↪ ((j : Fin m) → Fin (2 ^ Nat.clog 2 (Fintype.card (X j)))) where
  toFun x j := ⟨(factorIndexCode X x j).val, lt_of_lt_of_le (factorIndexCode X x j).isLt
    (Nat.le_pow_clog (by decide : 1 < 2) _)⟩
  inj' := by
    intro x y eq
    apply (factorIndexCode X).injective
    funext j
    exact Fin.ext (congrArg (fun z : Fin (2 ^ Nat.clog 2 (Fintype.card (X j))) => z.val) (congrFun eq j))

/-- For a positive number of inhabited factors, independent fixed-width registers avoid
joint packing at a cost of strictly fewer than one rounding bit per factor on average. -/
theorem factorBitWidth_rounding [∀ j, Nonempty (X j)] (hm : 0 < m) :
    let packed := Nat.clog 2 (∏ j, Fintype.card (X j))
    packed ≤ factorBitWidth X ∧ factorBitWidth X < packed + m := by
  let k := fun j => Fintype.card (X j)
  let w := fun j => Nat.clog 2 (k j)
  have localUpper (j) : 2 ^ w j < 2 * k j := by
    have hk : 0 < k j := Fintype.card_pos
    cases h : w j with
    | zero => simp only [pow_zero]; omega
    | succ n =>
      have hlt : n < Nat.clog 2 (k j) := by change n < w j; omega
      have := (Nat.lt_clog_iff_pow_lt one_lt_two).mp hlt
      rw [pow_succ]
      omega
  have bounds (s : Finset (Fin m)) :
      (∏ j ∈ s, k j) ≤ 2 ^ (∑ j ∈ s, w j) ∧
      (s.Nonempty → 2 ^ (∑ j ∈ s, w j) < 2 ^ s.card * ∏ j ∈ s, k j) := by
    induction s using Finset.induction_on with
    | empty => simp
    | @insert i s hi ih =>
      have hu : 2 ^ (∑ j ∈ s, w j) ≤ 2 ^ s.card * ∏ j ∈ s, k j := by
        rcases s.eq_empty_or_nonempty with rfl | hn
        · simp
        · exact (ih.2 hn).le
      simp only [Finset.prod_insert hi, Finset.sum_insert hi, Finset.card_insert_of_notMem hi,
        pow_add, pow_succ]
      refine ⟨Nat.mul_le_mul (Nat.le_pow_clog one_lt_two _) ih.1, fun _ => ?_⟩
      calc
        _ < (2 * k i) * 2 ^ (∑ j ∈ s, w j) :=
          Nat.mul_lt_mul_of_pos_right (localUpper i) (by positivity)
        _ ≤ (2 * k i) * (2 ^ s.card * ∏ j ∈ s, k j) := Nat.mul_le_mul_left _ hu
        _ = _ := by ring
  have hn : (Finset.univ : Finset (Fin m)).Nonempty := ⟨⟨0, hm⟩, Finset.mem_univ _⟩
  obtain ⟨lo, hi⟩ := bounds Finset.univ
  change Nat.clog 2 (∏ j, k j) ≤ (∑ j, w j) ∧ (∑ j, w j) < Nat.clog 2 (∏ j, k j) + m
  refine ⟨(Nat.clog_le_iff_le_pow one_lt_two).2 lo, ?_⟩
  have strict : 2 ^ (∑ j, w j) < 2 ^ (Nat.clog 2 (∏ j, k j) + m) := by
    rw [pow_add, mul_comm]
    exact (by simpa using hi hn : 2 ^ (∑ j, w j) < 2 ^ m * ∏ j, k j).trans_le
      (Nat.mul_le_mul_left _ (Nat.le_pow_clog one_lt_two _))
  exact lt_of_not_ge fun h => strict.not_ge (Nat.pow_le_pow_right (by decide) h)

end Representation

section AdditiveSolver

variable {m : ℕ} {X : Fin m → Type*}

def ExactAdditiveFactorability (d : DirectedDistance (ProdState X))
    (e : ∀ j, DirectedDistance (X j)) (f : ℕ → ProdState X → ℝ)
    (g : ℕ → (j : Fin m) → X j → ℝ) : Prop :=
  (∀ x y, d.d x y = ∑ j, (e j).d (x j) (y j)) ∧ (∀ t x, f t x = ∑ j, g t j (x j))

/-- Pointwise one-step cost additivity with both endpoints pinned characterizes additive
movement and service. The diagonal isolates service. Free-endpoint minimization is a
separate consequence in `exact_additive_bellman`. -/
theorem exact_solver_decomposability_iff (d : DirectedDistance (ProdState X))
    (e : ∀ j, DirectedDistance (X j)) (f : ℕ → ProdState X → ℝ)
    (g : ℕ → (j : Fin m) → X j → ℝ) :
    ExactAdditiveFactorability d e f g ↔ ∀ t x y,
      d.d x y + f t y = ∑ j, ((e j).d (x j) (y j) + g t j (y j)) := by
  constructor
  · rintro ⟨hd, hf⟩ t x y
    rw [hd, hf, Finset.sum_add_distrib]
  · intro h
    have hf (t : ℕ) (x : ProdState X) : f t x = ∑ j, g t j (x j) := by
      simpa only [d.self, DirectedDistance.self, zero_add] using h t x x
    refine ⟨fun x y => ?_, hf⟩
    have hxy := h 0 x y
    rw [Finset.sum_add_distrib, hf] at hxy
    linarith

/-- Minima commute with independent finite products because local minimizers assemble. -/
theorem finiteMin_product_sum {J : Type*} [Fintype J] [DecidableEq J] {Y : J → Type*}
    [∀ j, Fintype (Y j)] [∀ j, Nonempty (Y j)] (g : (j : J) → Y j → ℝ) :
    finiteMin (fun x : (j : J) → Y j => ∑ j, g j (x j)) = ∑ j, finiteMin (g j) := by
  classical
  apply le_antisymm
  · exact finiteMin_le _ (fun j => finiteArgmin (g j))
  · exact le_finiteMin _ fun x => Finset.sum_le_sum fun j _ => finiteMin_le _ (x j)

/-- The backward Bellman table, with an arbitrary starting task index. -/
noncomputable def factorDP {Y : Type*} [Fintype Y] [Nonempty Y]
    (d : DirectedDistance Y) (f : ℕ → Y → ℝ) : ℕ → ℕ → Y → ℝ
  | 0, _, _ => 0
  | n + 1, t, x => finiteMin fun y => d.d x y + f t y + factorDP d f n (t+1) y

theorem exact_additive_bellman [∀ j, Fintype (X j)] [∀ j, Nonempty (X j)]
    (d : DirectedDistance (ProdState X)) (e : ∀ j, DirectedDistance (X j))
    (f : ℕ → ProdState X → ℝ) (g : ℕ → (j : Fin m) → X j → ℝ)
    (h : ExactAdditiveFactorability d e f g) (n t : ℕ) (x : ProdState X) :
    factorDP d f n t x = ∑ j, factorDP (e j) (fun u => g u j) n t (x j) := by
  classical
  induction n generalizing t x with
  | zero => simp [factorDP]
  | succ n ih =>
    simp only [factorDP]
    rw [← finiteMin_product_sum]
    congr 1
    funext y
    rw [h.1, h.2, ih, Finset.sum_add_distrib, Finset.sum_add_distrib]

/-- Full product of implementation catalogs, including infeasible-at-a-state tasks. -/
def productService (a : (j : Fin m) → ServiceTask (X j)) : ServiceTask (ProdState X) where
  Implementation := (j : Fin m) → (a j).Implementation
  finiteImplementation := inferInstance
  nonemptyImplementation := inferInstance
  location i j := (a j).location (i j)
  cost i := ∑ j, (a j).cost (i j)
  cost_nonneg i := Finset.sum_nonneg fun j _ => (a j).cost_nonneg (i j)

variable (a : (j : Fin m) → ℕ → ServiceTask (X j))

def assemblePlan : (n : ℕ) → ((j : Fin m) → CatalogPlan (a j) n) →
    CatalogPlan (fun t => productService (fun j => a j t)) n
  | 0, _ => PUnit.unit
  | n+1, p => (assemblePlan n (fun j => (p j).1), fun j => (p j).2)

theorem assemblePlan_surjective (n : ℕ) : Function.Surjective (assemblePlan a n) := by
  induction n with
  | zero => intro p; exact ⟨fun _ => PUnit.unit, by cases p; rfl⟩
  | succ n ih =>
    rintro ⟨q, i⟩
    obtain ⟨p, rfl⟩ := ih q
    exact ⟨fun j => (p j, i j), rfl⟩

theorem assemblePlan_endpoint (x : ProdState X) (n : ℕ) (p : (j : Fin m) → CatalogPlan (a j) n) :
    (assemblePlan a n p).endpoint x = fun j => (p j).endpoint (x j) := by
  cases n <;> rfl

theorem assemblePlan_cost (e : (j : Fin m) → X j → X j → ℝ)
    (x : ProdState X) (n : ℕ) (p : (j : Fin m) → CatalogPlan (a j) n) :
    (assemblePlan a n p).cost (fun y z => ∑ j, e j (y j) (z j)) x =
      ∑ j, (p j).cost (e j) (x j) := by
  induction n with
  | zero => simp [CatalogPlan.cost]
  | succ n ih =>
    let q : (j : Fin m) → CatalogPlan (a j) n := fun j => (p j).1
    let z : ProdState X := fun j => (a j n).location (p j).2
    change (assemblePlan a n q).cost _ x +
      (∑ j, e j ((assemblePlan a n q).endpoint x j) (z j)) + (∑ j, (a j n).cost (p j).2) =
      ∑ j, ((q j).cost (e j) (x j) + e j ((q j).endpoint (x j)) (z j) + (a j n).cost (p j).2)
    rw [ih q, assemblePlan_endpoint a x n q, Finset.sum_add_distrib, Finset.sum_add_distrib]

variable {a}

/-- Product WFA physically executes the assembled support plan. Its comparator minimizes over
the unrestricted global product catalog. The two cardinals count entries in one table layer. -/
theorem factorable_system_exact_additive_dp_and_wfa
    {C : Fin m → Type*} [∀ j, Fintype (C j)] [∀ j, Nonempty (C j)]
    (d : ∀ j, DirectedDistance (C j)) (x : (j : Fin m) → (d j).ZeroQuotient)
    (tasks : (j : Fin m) → ℕ → ServiceTask (d j).ZeroQuotient) (n : ℕ) :
    let k := fun j => (Fintype.card (d j).ZeroQuotient : ℝ)
    let jointCost := fun p : CatalogPlan (fun t => productService (fun j => tasks j t)) n =>
      p.cost (fun y z => ∑ j, (d j).quotientDistance (y j) (z j)) x
    finiteMin jointCost = (∑ j, (d j).directedOpt (x j) (tasks j) n) ∧
    jointCost (assemblePlan tasks n (fun j => (d j).quotientMetric.algorithmPlan (x j) (tasks j) n))
      ≤ ∑ j, (k j * (2 * k j - 1) * (d j).directedOpt (x j) (tasks j) n +
          (k j - 1) * (2 * k j + 3) * (d j).diameter) ∧
    Fintype.card ((j : Fin m) → (d j).ZeroQuotient) = ∏ j, Fintype.card (d j).ZeroQuotient ∧
    Fintype.card (Σ j, (d j).ZeroQuotient) = ∑ j, Fintype.card (d j).ZeroQuotient := by
  classical
  dsimp only
  refine ⟨le_antisymm ?_ ?_, ?_, Fintype.card_pi, Fintype.card_sigma⟩
  · let p := fun j => finiteArgmin (fun q : CatalogPlan (tasks j) n =>
        q.cost (d j).quotientDistance (x j))
    exact (finiteMin_le _ (assemblePlan tasks n p)).trans_eq
      (assemblePlan_cost tasks (fun j => (d j).quotientDistance) x n p)
  · apply le_finiteMin
    intro p
    obtain ⟨q, rfl⟩ := assemblePlan_surjective tasks n p
    rw [assemblePlan_cost]
    exact Finset.sum_le_sum fun j _ => finiteMin_le _ (q j)
  · rw [assemblePlan_cost]
    exact Finset.sum_le_sum fun j _ =>
      (d j).thmJ3_support_wfa_directed_competitive_bound (x j) (tasks j) n

/-- Taking the largest local coefficient is valid because every local optimum is nonnegative. -/
theorem local_competitive_envelope {J : Type*} [Fintype J]
    (q opt overhead : J → ℝ) (K : ℝ) (bound : ∀ j, q j ≤ K) (pos : ∀ j, 0 ≤ opt j) :
    (∑ j, (q j * opt j + overhead j)) ≤ K * (∑ j, opt j) + ∑ j, overhead j := by
  rw [Finset.sum_add_distrib, Finset.mul_sum]
  exact add_le_add_left (Finset.sum_le_sum fun j _ => mul_le_mul_of_nonneg_right (bound j) (pos j)) _

/-- The unrestricted joint comparator has coefficient `max_j k_j (2 k_j - 1)`, with
the local diameter overheads summed. The maximum is the sharp uniform envelope of the
local coefficients for arbitrary nonnegative local comparator costs. -/
theorem factored_wfa_global_rate
    {C : Fin m → Type*} [∀ j, Fintype (C j)] [∀ j, Nonempty (C j)]
    (d : ∀ j, DirectedDistance (C j)) (x : (j : Fin m) → (d j).ZeroQuotient)
    (tasks : (j : Fin m) → ℕ → ServiceTask (d j).ZeroQuotient) (n : ℕ) :
    let k := fun j => (Fintype.card (d j).ZeroQuotient : ℝ)
    let rate := fun j => k j * (2*k j-1)
    let overhead := fun j => (k j-1) * (2*k j+3) * (d j).diameter
    let cost := fun p : CatalogPlan (fun t => productService (fun j => tasks j t)) n =>
      p.cost (fun y z => ∑ j, (d j).quotientDistance (y j) (z j)) x
    cost (assemblePlan tasks n (fun j => (d j).quotientMetric.algorithmPlan (x j) (tasks j) n)) ≤
      finiteMax Finset.univ rate * finiteMin cost + ∑ j, overhead j := by
  dsimp only
  obtain ⟨opt, alg, _⟩ := factorable_system_exact_additive_dp_and_wfa d x tasks n
  rw [opt]
  apply alg.trans
  apply local_competitive_envelope
  · let k := fun j => (Fintype.card (d j).ZeroQuotient : ℝ)
    exact fun j => le_finiteMax Finset.univ (fun i => k i * (2*k i-1)) (Finset.mem_univ j)
  · intro j
    apply le_finiteMin
    exact fun p => CatalogPlan.cost_nonneg (d j).quotientDirectedDistance (x j) p

/-- When physical states are already separated by the directed zero relation, even the
local WFA quotient map is lossless on the original Cartesian carrier. -/
noncomputable def separatedProductQuotient (d : ∀ j, DirectedDistance (X j))
    (separates : ∀ j x y, (d j).zeroSetoid.r x y → x = y) :
    ProdState X ≃ ((j : Fin m) → (d j).ZeroQuotient) :=
  Equiv.piCongrRight fun j => Equiv.ofBijective (Quotient.mk (d j).zeroSetoid)
    ⟨fun _ _ eq => separates j _ _ (Quotient.exact eq), Quotient.mk_surjective⟩

end AdditiveSolver

section Coupling

def residentPeak (x : Bool × Bool) : ℕ := x.1.toNat + x.2.toNat

def missCost (b : Bool) : ℝ := if b then 0 else 1

def conjunctionCharge (x : Bool × Bool) : ℝ := if x.1 && x.2 then 1 else 0

private theorem min_at {Y : Type*} [Fintype Y] [Nonempty Y] (f : Y → ℝ)
    (y : Y) (v : ℝ) (attained : f y = v) (lower : ∀ z, v ≤ f z) : finiteMin f = v :=
  le_antisymm ((finiteMin_le f y).trans_eq attained) (le_finiteMin f lower)

instance : Nonempty {x : Bool × Bool // residentPeak x ≤ 1} := ⟨⟨(false, false), by decide⟩⟩

/-- A one-step system with free independent coordinate moves and one unit of miss loss
per absent item. Capacity and a new joint charge independently invalidate the old solver. -/
theorem decomposability_breakdown_witnesses :
    Fintype.card (Bool × Bool) = 4 ∧ finiteMin missCost + finiteMin missCost = 0 ∧
    finiteMin (fun x : {x : Bool × Bool // residentPeak x ≤ 1} =>
      missCost x.val.1 + missCost x.val.2) = 1 ∧
    finiteMin (fun x : Bool × Bool => missCost x.1 + missCost x.2 + conjunctionCharge x) = 1 ∧
    ¬ ∃ g h : Bool → ℝ, ∀ x : Bool × Bool, conjunctionCharge x = g x.1 + h x.2 := by
  have h0 : finiteMin missCost = 0 := min_at _ true _ (by simp [missCost])
    (by intro b; cases b <;> norm_num [missCost])
  refine ⟨by decide, by rw [h0]; norm_num, ?_, ?_, ?_⟩
  · apply min_at _ ⟨(true, false), by decide⟩ _ (by norm_num [missCost])
    rintro ⟨⟨b, c⟩, h⟩
    cases b <;> cases c <;> norm_num [missCost]
    exact False.elim ((by decide : ¬ residentPeak (true,true) ≤ 1) h)
  · apply min_at _ (true, true) _ (by norm_num [missCost, conjunctionCharge])
    rintro ⟨b, c⟩
    cases b <;> cases c <;> norm_num [missCost, conjunctionCharge]
  · rintro ⟨g, h, eq⟩
    have a := eq (false, false)
    have b := eq (false, true)
    have c := eq (true, false)
    have e := eq (true, true)
    norm_num [conjunctionCharge] at a b c e
    linarith

end Coupling

section PartitionRepair

variable {J : Type*} [Fintype J] [DecidableEq J]

/-- Disjoint blocks cover the coordinate set. -/
structure FactorPartition (J : Type*) [Fintype J] [DecidableEq J] where
  blocks : Finset (Finset J)
  nonempty : ∀ b ∈ blocks, b.Nonempty
  disjoint : Set.PairwiseDisjoint (blocks : Set (Finset J)) id
  cover : blocks.biUnion id = Finset.univ

def minimalFactorMerge (S : Finset J) : Finset (Finset J) :=
  insert S (Sᶜ.image fun j => {j})

theorem minimalFactorMerge_valid (S : Finset J) (hne : S.Nonempty) :
    ∃ P : FactorPartition J, P.blocks = minimalFactorMerge S := by
  classical
  refine ⟨⟨_, ?_, ?_, ?_⟩, rfl⟩
  · intro b hb
    rcases Finset.mem_insert.mp hb with rfl | h
    · exact hne
    · obtain ⟨j, _, rfl⟩ := Finset.mem_image.mp h
      exact Finset.singleton_nonempty _
  · intro b hb c hc hbc
    change Disjoint b c
    rw [Finset.disjoint_left]
    intro j hj hk
    rcases Finset.mem_insert.mp hb with rfl | h
    · rcases Finset.mem_insert.mp hc with eq | h'
      · exact hbc eq.symm
      · obtain ⟨i, hi, rfl⟩ := Finset.mem_image.mp h'
        exact (Finset.mem_compl.mp hi) ((Finset.mem_singleton.mp hk) ▸ hj)
    · obtain ⟨i, hi, rfl⟩ := Finset.mem_image.mp h
      obtain rfl := Finset.mem_singleton.mp hj
      rcases Finset.mem_insert.mp hc with rfl | h'
      · exact (Finset.mem_compl.mp hi) hk
      · obtain ⟨v, _, rfl⟩ := Finset.mem_image.mp h'
        exact hbc (by rw [Finset.mem_singleton.mp hk])
  · ext j
    simp only [Finset.mem_biUnion, id_eq, Finset.mem_univ, iff_true]
    by_cases h : j ∈ S
    · exact ⟨S, Finset.mem_insert_self .., h⟩
    · exact ⟨{j}, Finset.mem_insert_of_mem (Finset.mem_image.mpr
        ⟨j, Finset.mem_compl.mpr h, rfl⟩), Finset.mem_singleton_self _⟩

def partitionTableCost (k : J → ℕ) (P : Finset (Finset J)) : ℕ := ∑ b ∈ P, ∏ j ∈ b, k j

def mergeCost (k : J → ℕ) (S : Finset J) : ℕ := (∏ j ∈ S, k j) + ∑ j ∈ Sᶜ, k j

theorem minimalFactorMerge_cost (k : J → ℕ) (S : Finset J) :
    partitionTableCost k (minimalFactorMerge S) = mergeCost k S := by
  classical
  have h : S ∉ Sᶜ.image (fun j => {j}) := by
    rintro hs
    obtain ⟨j, hj, eq⟩ := Finset.mem_image.mp hs
    exact (Finset.mem_compl.mp hj) (eq ▸ Finset.mem_singleton_self j)
  rw [partitionTableCost, minimalFactorMerge, Finset.sum_insert h, Finset.sum_image]
  · simp [mergeCost]
  · intro i _ j _ eq
    simpa using eq

omit [Fintype J] in
private theorem product_ge_two (k : J → ℕ) (hk : ∀ j, 2 ≤ k j)
    (b : Finset J) (h : b.Nonempty) : 2 ≤ ∏ j ∈ b, k j := by
  obtain ⟨i, hi⟩ := h
  have hp : 0 < ∏ j ∈ b.erase i, k j := Finset.prod_pos fun j _ => by have := hk j; omega
  rw [← Finset.mul_prod_erase b k hi]
  exact (hk i).trans (Nat.le_mul_of_pos_right _ hp)

omit [Fintype J] in
private theorem growing_block_cost (k : J → ℕ) (hk : ∀ j, 2 ≤ k j)
    (a : ℕ) (ha : 2 ≤ a) (b : Finset J) :
    a + (∑ j ∈ b, k j) ≤ a * ∏ j ∈ b, k j := by
  induction b using Finset.induction_on with
  | empty => simp
  | @insert j b hj ih =>
    rw [Finset.sum_insert hj, Finset.prod_insert hj]
    have hp : 0 < ∏ i ∈ b, k i := Finset.prod_pos fun i _ => by have := hk i; omega
    have hab : 2 ≤ a * ∏ i ∈ b, k i := ha.trans (Nat.le_mul_of_pos_right _ hp)
    have hmul := Nat.mul_le_mul (show 1 ≤ k j - 1 by have := hk j; omega)
      (show 1 ≤ a * (∏ i ∈ b, k i) - 1 by omega)
    zify [show 1 ≤ k j by have := hk j; omega, show 1 ≤ a * (∏ i ∈ b, k i) by omega] at hmul ih ⊢
    nlinarith

omit [Fintype J] in
private theorem sum_le_block_cost (k : J → ℕ) (hk : ∀ j, 2 ≤ k j) (b : Finset J)
    (h : b.Nonempty) : ∑ j ∈ b, k j ≤ ∏ j ∈ b, k j := by
  obtain ⟨j, hj⟩ := h
  rw [← Finset.add_sum_erase b k hj, ← Finset.mul_prod_erase b k hj]
  exact growing_block_cost k hk _ (hk j) _

/-- An exact minimum among partitions whose blocks contain the irreducible hyperedge.
Binary singleton pairs outside the hyperedge can tie. -/
theorem minimalFactorMerge_optimal_among_partitions (k : J → ℕ) (hk : ∀ j, 2 ≤ k j)
    (S : Finset J) (hS : S.Nonempty) (P : FactorPartition J) (Q : Finset J)
    (hQ : Q ∈ P.blocks) (sub : S ⊆ Q) :
    mergeCost k S ≤ partitionTableCost k P.blocks := by
  classical
  let w := fun j => if j ∈ S then 0 else k j
  have outside (b : Finset J) : (∑ j ∈ b, w j) = ∑ j ∈ b \ S, k j := by
    rw [Finset.sdiff_eq_filter, Finset.sum_filter]
    simp [w]
  have bound (b : Finset J) (hb : b ∈ P.blocks) :
      (if b = Q then ∏ j ∈ S, k j else 0) + (∑ j ∈ b, w j) ≤ ∏ j ∈ b, k j := by
    by_cases eq : b = Q
    · subst b
      rw [ite_eq_left rfl, outside, ← Finset.prod_sdiff sub]
      simpa only [mul_comm] using growing_block_cost k hk _ (product_ge_two k hk S hS) (Q \ S)
    · rw [ite_eq_right eq, zero_add]
      exact (Finset.sum_le_sum (fun j _ => show w j ≤ k j by dsimp [w]; split <;> omega)).trans
        (sum_le_block_cost k hk b (P.nonempty b hb))
  have union : (∑ b ∈ P.blocks, ∑ j ∈ b, w j) = ∑ j, w j := by
    calc
      _ = ∑ j ∈ P.blocks.biUnion id, w j := (Finset.sum_biUnion P.disjoint).symm
      _ = _ := by rw [P.cover]
  have total := Finset.sum_le_sum bound
  rw [Finset.sum_add_distrib, union, outside] at total
  simpa [mergeCost, partitionTableCost, hQ, Finset.compl_eq_univ_sdiff] using total

/-- Adding an untouched factor to a block with joint alphabet larger than two costs strictly
more than retaining its singleton. Two binary singletons exhibit the boundary tie. -/
theorem adjoining_factor_strict {a b : ℕ} (ha : 2 < a) (hb : 2 ≤ b) : a + b < a * b := by
  obtain ⟨x, hx⟩ := Nat.exists_eq_add_of_le (show 3 ≤ a by omega)
  obtain ⟨y, hy⟩ := Nat.exists_eq_add_of_le hb
  rw [hx, hy]
  nlinarith

theorem enlarging_irreducible_block_costs_more (k : J → ℕ) (hk : ∀ j, 2 ≤ k j)
    (S : Finset J) (hs : 2 ≤ S.card) (j : J) (hj : j ∉ S) :
    mergeCost k S < mergeCost k (insert j S) := by
  have hp : 2 ^ S.card ≤ ∏ i ∈ S, k i := by
    simpa using (Finset.prod_le_prod (s := S) (f := fun _ => 2) (g := k) (fun i _ => hk i))
  have hfour := (Nat.pow_le_pow_right (by decide : 0 < 2) hs).trans hp
  have strict := adjoining_factor_strict (a := ∏ i ∈ S, k i) (b := k j) (by omega) (hk j)
  have compl : (insert j S)ᶜ = Sᶜ.erase j := by ext i; simp
  simp only [mergeCost, Finset.prod_insert hj, compl]
  rw [← Finset.add_sum_erase Sᶜ k (Finset.mem_compl.mpr hj), Nat.mul_comm (k j)]
  omega

/-- Four configurations that cancel in each local block must cancel in the global sum. -/
theorem block_rectangle_identity {X : J → Type*} (P : FactorPartition J)
    (cost : (b : Finset J) → ((j : b) → X j) → ℝ) (x y u v : (j : J) → X j)
    (swap : ∀ b ∈ P.blocks,
      ((∀ j ∈ b, x j = u j) ∧ (∀ j ∈ b, y j = v j)) ∨
      ((∀ j ∈ b, x j = v j) ∧ (∀ j ∈ b, y j = u j))) :
    let f := fun z : (j : J) → X j => ∑ b ∈ P.blocks, cost b (fun j => z j)
    f x + f y = f u + f v := by
  dsimp only
  rw [← Finset.sum_add_distrib, ← Finset.sum_add_distrib]
  apply Finset.sum_congr rfl
  intro b hb
  rcases swap b hb with ⟨h, h'⟩ | ⟨h, h'⟩ <;>
    rw [show (fun j : b => x j) = _ from funext (fun j => h j j.2),
      show (fun j : b => y j) = _ from funext (fun j => h' j j.2)]
  exact add_comm ..

/-- A cut of the irreducible edge admits four attainable corners with nonzero mixed
difference. The pairing is uniform on either side of the cut. -/
def IrreducibleCoupling {X : J → Type*} (S : Finset J) (f : ((j : J) → X j) → ℝ) : Prop :=
  ∀ b : Finset J, (S ∩ b).Nonempty → ¬ S ⊆ b →
    ∃ x y u v, (∀ j ∈ b, x j = u j ∧ y j = v j) ∧
      (∀ j ∉ b, x j = v j ∧ y j = u j) ∧ f x + f y ≠ f u + f v

theorem irreducible_edge_requires_joint_block {X : J → Type*} (S : Finset J) (hs : S.Nonempty)
    (f : ((j : J) → X j) → ℝ) (edge : IrreducibleCoupling S f) (P : FactorPartition J)
    (cost : (b : Finset J) → ((j : b) → X j) → ℝ)
    (exactCost : ∀ x, f x = ∑ b ∈ P.blocks, cost b (fun j => x j)) :
    ∃ b ∈ P.blocks, S ⊆ b := by
  classical
  obtain ⟨j, hj⟩ := hs
  have hj' : j ∈ P.blocks.biUnion id := P.cover ▸ Finset.mem_univ _
  obtain ⟨b, hb, hbj⟩ := Finset.mem_biUnion.mp hj'
  refine ⟨b, hb, ?_⟩
  by_contra splitEdge
  obtain ⟨x,y,u,v, inside, outside, mixed⟩ := edge b ⟨j, Finset.mem_inter.mpr ⟨hj,hbj⟩⟩ splitEdge
  apply mixed
  simp only [exactCost]
  apply block_rectangle_identity P cost
  intro c hc
  by_cases eq : c = b
  · subst c
    exact Or.inl ⟨fun i hi => (inside i hi).1, fun i hi => (inside i hi).2⟩
  · have dis : Disjoint c b := P.disjoint hc hb eq
    have out (i : J) (hi : i ∈ c) : i ∉ b := Finset.disjoint_left.mp dis hi
    exact Or.inr ⟨fun i hi => (outside i (out i hi)).1, fun i hi => (outside i (out i hi)).2⟩

end PartitionRepair

section InterfaceRepair

variable {J : Type*} [Fintype J] [DecidableEq J]

def interfaceCost (k r : J → ℕ) (S : Finset J) : ℕ :=
  (∏ j ∈ S, r j) * (∑ j ∈ S, k j) + ∑ j ∈ Sᶜ, k j

def minCostRepair (k r : J → ℕ) (S : Finset J) := min (mergeCost k S) (interfaceCost k r S)

/-- Fix one coordinate and let the context range over all other coordinates.
Distinct interaction rows form the smallest exact local alphabet. Any sufficient interface
maps onto it, and a row itself answers each context by evaluation. -/
theorem minimum_exact_interface_alphabet {Y Context I : Type*} (row : Y → Context → ℝ)
    (φ : Y → I) (onto : Function.Surjective φ) (decode : I → Context → ℝ)
    (sufficient : ∀ y c, row y c = decode (φ y) c)
    [Fintype I] [Fintype (Set.range row)] :
    Fintype.card (Set.range row) ≤ Fintype.card I ∧
    ∃ encode : Y → Set.range row, Function.Surjective encode ∧
      ∀ y c, row y c = (encode y).val c := by
  classical
  let reduce := fun i : I => (⟨row (onto i).choose, _, rfl⟩ : Set.range row)
  have comm (y : Y) : (reduce (φ y)).val = row y := by
    funext c
    change row (onto (φ y)).choose c = row y c
    rw [sufficient, (onto (φ y)).choose_spec, ← sufficient y c]
  have sur : Function.Surjective reduce := by
    rintro ⟨_, y, rfl⟩
    exact ⟨φ y, Subtype.ext (comm y)⟩
  refine ⟨Fintype.card_le_of_surjective reduce sur, (fun y => ⟨row y, y, rfl⟩), ?_, fun _ _ => rfl⟩
  rintro ⟨_, y, rfl⟩
  exact ⟨y, rfl⟩

abbrev Boundary {S : Finset J} (I : S → Type*) := (j : S) → I j

variable {X : J → Type*} [∀ j, Fintype (X j)] [∀ j, Nonempty (X j)]
    (S : Finset J) {I : S → Type*} [∀ j, Fintype (I j)] [∀ j, Nonempty (I j)]
    (φ : (j : S) → X j → I j) (onto : ∀ j, Function.Surjective (φ j))
    (g : (j : J) → X j → ℝ) (charge : Boundary I → ℝ)

abbrev InterfaceFiber (j : S) (i : I j) := {x : X j // φ j x = i}

noncomputable def conditionedMin (j : S) (i : I j) : ℝ := by
  classical
  letI : Nonempty (InterfaceFiber S φ j i) := ⟨⟨(onto j i).choose, (onto j i).choose_spec⟩⟩
  exact finiteMin fun x : InterfaceFiber S φ j i => g j x.val

/-- The local alternatives may themselves be entire trajectories. A recurring interaction
requires its whole boundary history in the interface; one scalar per factor need not suffice. -/
noncomputable def interfaceConditioningRepair : ℝ :=
  finiteMin (fun i : Boundary I => charge i + ∑ j : S, conditionedMin S φ onto g j (i j)) +
    ∑ j : ↥(Sᶜ), finiteMin (g j)

theorem interfaceRepair_exact :
    finiteMin (fun x : (j : J) → X j =>
      (charge (fun j => φ j (x j)) + ∑ j : S, g j (x j)) + ∑ j : ↥(Sᶜ), g j (x j)) =
      interfaceConditioningRepair S φ onto g charge := by
  classical
  let fiber (j : S) (i : I j) : Nonempty (InterfaceFiber S φ j i) := ⟨⟨(onto j i).choose, (onto j i).choose_spec⟩⟩
  let F := fun i : Boundary I => charge i + ∑ j : S, conditionedMin S φ onto g j (i j)
  let i := finiteArgmin F
  let inner := fun j : S =>
    finiteArgmin (fun z : InterfaceFiber S φ j (i j) => g j z.val)
  let outer := fun j : ↥(Sᶜ) => finiteArgmin (g j)
  let x := fun j : J => if hj : j ∈ S then (inner ⟨j, hj⟩).val
    else outer ⟨j, Finset.mem_compl.mpr hj⟩
  have hin (j : S) : x j = (inner j).val := dite_eq_left j.2
  have hout (j : ↥(Sᶜ)) : x j = outer j := dite_eq_right (Finset.mem_compl.mp j.2)
  have hcut : (fun j : S => φ j (x j)) = i := funext fun j => (congrArg (φ j) (hin j)).trans (inner j).2
  apply le_antisymm
  · apply (finiteMin_le _ x).trans_eq
    rw [hcut]
    simp only [hin, hout]
    rfl
  · apply le_finiteMin
    intro y
    let b : Boundary I := fun j => φ j (y j)
    apply add_le_add
    · refine (finiteMin_le F b).trans (add_le_add le_rfl ?_)
      exact Finset.sum_le_sum fun j _ =>
        finiteMin_le (fun z : InterfaceFiber S φ j (b j) => g j z.val) ⟨y j, rfl⟩
    · exact Finset.sum_le_sum fun j _ => finiteMin_le _ (y j)

/-- An arbitrary coupling on the merged block is optimized in a single joint table.
Retaining the entire block as the interface leaves each conditioned fiber a singleton. -/
theorem minimalFactorMerge_exact (edge : ((j : S) → X j) → ℝ) :
    finiteMin (fun x : (j : J) → X j =>
      (edge (fun j => x j) + ∑ j : S, g j (x j)) + ∑ j : ↥(Sᶜ), g j (x j)) =
    finiteMin (fun z : (j : S) → X j => edge z + ∑ j : S, g j (z j)) +
      ∑ j : ↥(Sᶜ), finiteMin (g j) := by
  classical
  let full := fun j : S => @id (X j)
  have sur (j : S) : Function.Surjective (full j) := Function.surjective_id
  have singleton (j : S) (i : X j) : conditionedMin S full sur g j i = g j i := by
    let inhabited : Nonempty (InterfaceFiber S full j i) := ⟨⟨i, rfl⟩⟩
    let best := finiteArgmin (fun y : InterfaceFiber S full j i => g j y.val)
    exact congrArg (g j) (show best.val = i from best.property)
  calc
    _ = interfaceConditioningRepair S full sur g edge := interfaceRepair_exact S full sur g edge
    _ = _ := by unfold interfaceConditioningRepair; simp_rw [singleton]

/-- Grouping coordinates and then conditioning partitions the state space into disjoint
fibers. The inverse reinstates the full original state, including the non-interface bits. -/
def mergeStateEquiv {Y : J → Type*} :
    ((j : J) → Y j) ≃ (((j : S) → Y j) × ((j : ↥(Sᶜ)) → Y j)) where
  toFun x := (fun j => x j, fun j => x j)
  invFun p j := if h : j ∈ S then p.1 ⟨j,h⟩ else p.2 ⟨j, Finset.mem_compl.mpr h⟩
  left_inv x := by funext j; dsimp only; split <;> rfl
  right_inv p := by
    apply Prod.ext
    · funext j
      exact dite_eq_left j.2
    · funext j
      exact dite_eq_right (Finset.mem_compl.mp j.2)

def boundaryFiberEquiv :
    ((j : J) → X j) ≃ (Σ i : Boundary I, {x : (j : J) → X j // (fun j : S => φ j (x j)) = i}) :=
  (Equiv.sigmaFiberEquiv (fun x : (j : J) → X j => (fun j : S => φ j (x j)))).symm

theorem minCostRepair_isLeast (k r : J → ℕ) :
    IsLeast {mergeCost k S, interfaceCost k r S} (minCostRepair k r S) := by
  unfold minCostRepair
  rcases le_total (mergeCost k S) (interfaceCost k r S) with h | h
  · simp [IsLeast, lowerBounds, h]
  · simp [IsLeast, lowerBounds, h]

/-- A concrete interaction attains the 192-slot repair with an irreducible three-factor scope.
Every cut has the all-zero/all-one rectangle; only the zero test on each eight-state factor
is exposed. A one-state summary for any touched coordinate loses the all-zero test. -/
def allZeroCharge (x : Fin 3 → Fin 8) : ℝ := if ∀ j, x j = 0 then 1 else 0

theorem three_factor_interface_instance :
    IrreducibleCoupling Finset.univ allZeroCharge ∧
    (∀ x : Fin 3 → Fin 8, allZeroCharge x =
      (if ∀ j, decide (x j = 0) = true then 1 else 0)) ∧
    (∀ j : Fin 3, ∃ x y : Fin 3 → Fin 8, (∀ a, a ≠ j → x a = y a) ∧ allZeroCharge x ≠ allZeroCharge y) := by
  classical
  refine ⟨?_, by simp [allZeroCharge], ?_⟩
  · intro b inside outside
    obtain ⟨j, hj⟩ := inside
    have hj' := (Finset.mem_inter.mp hj).2
    obtain ⟨k, _, hk⟩ := Finset.not_subset.mp outside
    let u : Fin 3 → Fin 8 := fun a => if a ∈ b then 0 else 1
    let v : Fin 3 → Fin 8 := fun a => if a ∈ b then 1 else 0
    refine ⟨fun _ => 0, fun _ => 1, u, v, fun a ha => by simp [u,v,ha],
      fun a ha => by simp [u,v,ha], ?_⟩
    have hu : ¬ ∀ a, u a = 0 := fun h => by simpa [u, hk] using h k
    have hv : ¬ ∀ a, v a = 0 := fun h => by simpa [v, hj'] using h j
    norm_num [allZeroCharge, hu, hv]
  · intro j
    let y : Fin 3 → Fin 8 := fun a => if a = j then 1 else 0
    have hy : ¬ ∀ a, y a = 0 := fun h => by simpa [y] using h j
    exact ⟨fun _ => 0, y, fun a ha => by simp [y,ha], by simp [allZeroCharge, hy]⟩

end InterfaceRepair

namespace ThreeFactor

abbrev X (_ : Fin 3) := Fin 8
abbrev I (_ : Fin 3) := Bool
abbrev scope : Finset (Fin 3) := Finset.univ
def encode (j : scope) (x : X j) : I j := decide (x = 0)

theorem onto (j : scope) : Function.Surjective (encode j) := by
  intro bit
  cases bit
  · exact ⟨1, rfl⟩
  · exact ⟨0, rfl⟩

def boundaryCharge (bits : (j : scope) → I j) : ℝ := if ∀ j, bits j = true then 1 else 0

def edge (z : (j : scope) → X j) : ℝ := boundaryCharge (fun j => encode j (z j))

theorem edge_eq (x : ProdState X) : edge (fun j => x j) = allZeroCharge x := by
  simp [edge, boundaryCharge, encode, allZeroCharge, scope]

def AdditiveOn (P : FactorPartition (Fin 3)) : Prop :=
  ∃ table : (b : Finset (Fin 3)) → ((j : b) → X j) → ℝ,
    ∀ x : ProdState X, allZeroCharge x = ∑ b ∈ P.blocks, table b (fun j => x j)

end ThreeFactor

open ThreeFactor in
/-- Static one-step minimization with arbitrary local costs and an all-zero coupled charge.
Every additive partition needs the full block. Its minimum dense table size is 512.
Conditioning on one bit per coordinate evaluates the same minimum using 192 entries. -/
theorem three_factor_repair_end_to_end_witness (g : (j : Fin 3) → X j → ℝ) :
    let k := fun j => Fintype.card (X j)
    let r := fun j => Fintype.card (I j)
    let full := finiteMin (fun x : ProdState X => allZeroCharge x + ∑ j : scope, g j (x j))
    (∀ P, AdditiveOn P → scope ∈ P.blocks) ∧
    IsLeast {n | ∃ P, AdditiveOn P ∧ partitionTableCost k P.blocks = n} (mergeCost k scope) ∧
    full = finiteMin (fun z : (j : scope) → X j => edge z + ∑ j : scope, g j (z j)) ∧
    full = interfaceConditioningRepair scope encode onto g boundaryCharge ∧
    Fintype.card (ProdState X) = mergeCost k scope ∧
    interfaceCost k r scope = 192 ∧ interfaceCost k r scope < mergeCost k scope ∧
    mergeCost k scope = 512 := by
  let k := fun j => Fintype.card (X j)
  have joint (P) (h : AdditiveOn P) : ∃ b ∈ P.blocks, scope ⊆ b := by
    obtain ⟨table, ht⟩ := h
    exact irreducible_edge_requires_joint_block scope Finset.univ_nonempty allZeroCharge
      three_factor_interface_instance.1 P table ht
  refine ⟨fun P h => ?_, ⟨?_, ?_⟩, ?_, ?_, ?_, by decide, by decide, by decide⟩
  · obtain ⟨b, hb, hsub⟩ := joint P h
    rwa [Finset.Subset.antisymm hsub (Finset.subset_univ b)]
  · obtain ⟨P, hP⟩ := minimalFactorMerge_valid scope Finset.univ_nonempty
    refine ⟨P, ⟨fun b z => if ∀ j : b, z j = 0 then 1 else 0, fun x => ?_⟩, ?_⟩
    · have singleton : P.blocks = {scope} := hP.trans (by decide)
      rw [singleton, Finset.sum_singleton]
      simp [allZeroCharge, scope]
    · rw [hP, minimalFactorMerge_cost]
  · rintro n ⟨P, h, rfl⟩
    obtain ⟨b, hb, hsub⟩ := joint P h
    exact minimalFactorMerge_optimal_among_partitions k (fun _ => by change 2 ≤ 8; decide) scope
      Finset.univ_nonempty P b hb hsub
  · have outer : (∑ j : ↥(scopeᶜ), finiteMin (g j)) = 0 := Finset.sum_eq_zero
      (fun j _ => False.elim (Finset.mem_compl.mp j.2 (Finset.mem_univ _)))
    have h := minimalFactorMerge_exact scope g edge
    rw [outer, add_zero] at h
    simpa [edge_eq, scope] using h
  · have h := interfaceRepair_exact scope encode onto g boundaryCharge
    change finiteMin (fun x : ProdState X => (edge (fun j => x j) + _) + _) = _ at h
    simpa [edge_eq, scope] using h
  · rw [Fintype.card_pi]
    decide

private theorem linear_binomial_lower (r n : ℕ) :
    (n+1)*r^n + r^(n+1) ≤ (r+1)^(n+1) := by
  induction n with
  | zero => simp [Nat.add_comm]
  | succ n ih =>
    calc
      _ ≤ ((n+1)*r^n + r^(n+1)) * (r+1) := by simp only [pow_succ]; ring_nf; omega
      _ ≤ _ := by simpa only [pow_succ (r+1) (n+1)] using Nat.mul_le_mul_right (r+1) ih

/-- For every fixed multiplicative margin, the dense interface allocation eventually wins.
The two families have costs r^s * s*k and k^s respectively. -/
theorem interfaceCost_asymptotic_separation (r k : ℕ) (hrk : r < k) (C : ℕ) :
    ∃ N : ℕ, ∀ s ≥ N, C * (r^s * (s*k)) < k^s := by
  by_cases hz : r = 0
  · subst r
    refine ⟨1, fun s hs => ?_⟩
    simpa [zero_pow (by omega : s ≠ 0)] using (Nat.pow_pos (by omega : 0 < k) : 0 < k^s)
  let a := 2*C*k*r^2
  refine ⟨2*(a+1), fun s hs => ?_⟩
  let b := s-(a+2)
  have eq : s = (a+1)+(b+1) := by dsimp [b]; omega
  have size : s ≤ 2*(b+1) := by omega
  have small : C*k*r^2*s < (a+1)*(b+1) := calc
    _ ≤ C*k*r^2*(2*(b+1)) := Nat.mul_le_mul_left _ size
    _ = a*(b+1) := by dsimp [a]; ring
    _ < _ := Nat.mul_lt_mul_of_pos_right (Nat.lt_succ_self a) (Nat.succ_pos b)
  have lin (n : ℕ) : (n+1)*r^n ≤ k^(n+1) :=
    (Nat.le_add_right _ _).trans ((linear_binomial_lower r n).trans (Nat.pow_le_pow_left hrk _))
  calc
    _ = (C*k*r^2*s)*(r^a*r^b) := by
      rw [eq, pow_add]
      simp only [pow_succ]
      ring
    _ < ((a+1)*(b+1))*(r^a*r^b) := Nat.mul_lt_mul_of_pos_right small (by positivity)
    _ = ((a+1)*r^a)*((b+1)*r^b) := by ring
    _ ≤ k^(a+1)*k^(b+1) := Nat.mul_le_mul (lin a) (lin b)
    _ = _ := by rw [← pow_add, ← eq]

section GapAttribution

variable {p : ℕ} {A E F : CausalExecModel p}

/-- Real differences along the finite certified chain. The two endpoint differences
measure incumbent-certificate and lower-certificate slack respectively. -/
structure GapAttribution where
  incumbentSlack : ℝ
  plan : ℝ
  compression : ℝ
  relaxation : ℝ
  lowerSlack : ℝ

/-- These real differences are interpreted under the finite bounds established by J8. -/
noncomputable def gapAttribution (A E F : CausalExecModel p) (B P : Resource p)
    (M ctrl : ℕ) (U L : ℝ) : GapAttribution :=
  let residual := (VRel A (B-P) (M-ctrl)).toReal
  let abstractValue := (VRel A B M).toReal
  let physical := (VRel E B M).toReal
  let relaxed := (VRel F B M).toReal
  ⟨U - residual, residual - abstractValue, abstractValue - physical, physical - relaxed, relaxed - L⟩

/-- The finite interval brackets the full-resource optimum at the stated control floor. -/
structure CertifiedGap (E : CausalExecModel p) (C : ControlFloor p) (B : Resource p) (M : ℕ)
    (U L : ℝ) (δ : GapAttribution) : Prop where
  sum_eq : U - L = δ.incumbentSlack + δ.plan + δ.compression + δ.relaxation + δ.lowerSlack
  nonneg : 0 ≤ δ.incumbentSlack ∧ 0 ≤ δ.plan ∧ 0 ≤ δ.compression ∧
    0 ≤ δ.relaxation ∧ 0 ≤ δ.lowerSlack
  interval : L ≤ VTot E C B M ∧ VTot E C B M ≤ U

theorem relaxedValue_budget_mono {B b : Resource p} {M m : ℕ}
    (hb : b ≤ B) (hm : m ≤ M) : VRel A B M ≤ VRel A b m := by
  apply le_iInf
  intro c
  exact VRel_le_loss (⟨c.policy, c.legal, fun i => (c.budget i).trans (hb i),
    c.memory.trans hm⟩ : RelaxedController A B M)

/-- Expansion must fit the concrete peak even when comparing control-free values. -/
theorem MacroCompressionMorphism.relaxedValue_le (ι : MacroCompressionMorphism A E)
    {B : Resource p} {M : ℕ} (peak : ι.peakBound ≤ M) : VRel E B M ≤ VRel A B M := by
  apply le_iInf
  intro c
  have hs := ι.expand_sound c.policy A.initial E.initial A.horizon B
    (c.policy.worstLoss A.initial) ι.initial c.legal c.budget le_rfl
  let expanded : RelaxedController E B M :=
    ⟨_, PolicyDAG.legal_mono _ _ hs.1 ι.horizon, hs.2.1, hs.2.2.1.trans peak⟩
  exact (VRel_le_loss expanded).trans (by exact_mod_cast hs.2.2.2)

private theorem finite_value {v : EReal} {L U : ℝ} (lo : (L : EReal) ≤ v) (hi : v ≤ U) :
    (v.toReal : EReal) = v := by
  apply EReal.coe_toReal <;> rintro rfl <;> simp_all

/-- Five nonnegative differences between finite comparators. An executable DAG and covered
control bill bound the residual abstract value, compression transports its upper bound,
and simulation transports the relaxed lower bound. The first and last differences are
incumbent-certificate slack and lower-certificate slack for the supplied endpoints. -/
theorem thmJ8_five_way_gap_attribution (π : SimulationRelaxMorphism E F)
    (ι : MacroCompressionMorphism A E) (C : ControlFloor p) {B : Resource p} {M : ℕ}
    (P : Resource p) (ctrl planningPeak : ℕ) (d : PolicyDAG A) (verified : verifyPolicyDAG d = true)
    (paid : C.Covered P ctrl planningPeak) (budget : ∀ i, P i + (d.node d.root).reserve i ≤ B i)
    (abstractPeak : d.memoryBound + ctrl ≤ M) (physicalPeak : ι.peakBound + ctrl ≤ M)
    (planning : planningPeak ≤ M) (U L : ℝ) (upper : ((d.node d.root).upper : ℝ) ≤ U)
    (lower : L ≤ VRel F B M) :
    CertifiedGap E C B M U L (gapAttribution A E F B P M ctrl U L) := by
  have hv := d.verified_executable verified
  let small : RelaxedController A (B-P) (M-ctrl) := {
    policy := d.executable
    legal := hv.1
    budget := fun i => by change _ ≤ B i - P i; linarith [hv.2.1 i, budget i]
    memory := by have := hv.2.2.1; omega }
  have cert : VRel A (B-P) (M-ctrl) ≤ (U : EReal) := (VRel_le_loss small).trans
    (EReal.coe_le_coe_iff.mpr (le_trans (by exact_mod_cast hv.2.2.2) upper))
  have plan := relaxedValue_budget_mono (A := A)
    (show B-P ≤ B from fun i => sub_le_self _ ((C.minPaid_nonneg i).trans (paid.1 i)))
    (Nat.sub_le M ctrl)
  have comp := ι.relaxedValue_le (B := B) (by omega : ι.peakBound ≤ M)
  have relax := π.value_le (B := B) (M := M)
  have f := finite_value lower (relax.trans (comp.trans (plan.trans cert)))
  have e := finite_value (lower.trans relax) (comp.trans (plan.trans cert))
  have a := finite_value ((lower.trans relax).trans comp) (plan.trans cert)
  have s := finite_value (((lower.trans relax).trans comp).trans plan) cert
  obtain ⟨_, _, _, _, total⟩ := ι.upper_bound d verified P ctrl planningPeak paid budget physicalPeak planning
  refine ⟨by dsimp [gapAttribution]; ring, ?_,
    (lower.trans relax).trans optimistic_control_free_le_total, total.trans (EReal.coe_le_coe_iff.mpr upper)⟩
  change 0 ≤ U - _ ∧ 0 ≤ _ - _ ∧ 0 ≤ _ - _ ∧ 0 ≤ _ - _ ∧ 0 ≤ _ - L
  simp only [sub_nonneg, ← EReal.coe_le_coe_iff, s, a, e, f]
  exact ⟨cert, plan, comp, relax, lower⟩

/-- A finite entry of the downward budget-grid Bellman table supplies L. Its lower
certificate slack is exactly the budget-grid quantization gap at the relaxed model. -/
theorem thmJ8_five_way_attribution_with_grid_quantizer (π : SimulationRelaxMorphism E F)
    (ι : MacroCompressionMorphism A E) (C : ControlFloor p) {B : Resource p} {M : ℕ}
    (P : Resource p) (ctrl planningPeak : ℕ) (d : PolicyDAG A) (verified : verifyPolicyDAG d = true)
    (paid : C.Covered P ctrl planningPeak) (budget : ∀ i, P i + (d.node d.root).reserve i ≤ B i)
    (abstractPeak : d.memoryBound + ctrl ≤ M) (physicalPeak : ι.peakBound + ctrl ≤ M)
    (planning : planningPeak ≤ M) (U : ℝ) (upper : ((d.node d.root).upper : ℝ) ≤ U)
    (n : Fin p → ℕ) (L : ℚ) (entry : downwardGridLower F B n M = L) :
    CertifiedGap E C B M U L (gapAttribution A E F B P M ctrl U L) :=
  thmJ8_five_way_gap_attribution π ι C P ctrl planningPeak d verified paid budget abstractPeak
    physicalPeak planning U L upper (downwardGridLower_le_VRel entry)

/-- A factor-through refinement cannot raise a closed, feasible relaxation bound. -/
theorem no_split_benefit_when_delta_relax_zero {R : CausalExecModel p}
    (fine : SimulationRelaxMorphism E R) (coarse : SimulationRelaxMorphism R F)
    {B : Resource p} {M : ℕ} (w : RelaxedController E B M)
    (closed : (VRel E B M).toReal - (VRel F B M).toReal = 0) : VRel R B M = VRel F B M := by
  have hi := VRel_le_loss w
  have lo : ((0 : ℝ) : EReal) ≤ VRel F B M := by simpa using (zero_lower_bound (E := F) (B := B) (M := M))
  have chain := (coarse.value_le (B := B) (M := M)).trans fine.value_le
  have same := congrArg (fun x : ℝ => (x : EReal)) (sub_eq_zero.mp closed)
  rw [finite_value (lo.trans chain) hi, finite_value lo (chain.trans hi)] at same
  exact le_antisymm (fine.value_le.trans_eq same) coarse.value_le

/-- Strict relaxation headroom is exactly the remainder after the other four certified
differences. A particular refinement still needs its own strict improvement witness. -/
theorem certified_structural_split_trigger {C : ControlFloor p} {B : Resource p} {M : ℕ}
    {U L : ℝ} {δ : GapAttribution} (cert : CertifiedGap E C B M U L δ) :
    0 < δ.relaxation ↔ δ.incumbentSlack + δ.plan + δ.compression + δ.lowerSlack < U-L := by
  constructor <;> intro h <;> linarith [cert.sum_eq]

def GapWitness.planningFloor : ControlFloor 1 := ⟨fun _ => 17 / 2, fun _ => by norm_num, 0, 0⟩

open FiniteWitness GapWitness in
/-- Each positive width of three is certified by J8 with zero relaxation headroom.
The four causes are a loose incumbent, compulsory planning spend, pruning the good action,
and one-cell downward quantization at budget 3/2. Refining that grid to three cells
closes the interval for the same DAG, budget and control floor. -/
theorem four_false_split_counterexamples :
    let isolated := fun (A : CausalExecModel 1) (C : ControlFloor 1) (B P : Resource 1)
        (δ : GapAttribution) =>
      gapAttribution A model model B P 5 0 5 2 = δ ∧ CertifiedGap model C B 5 5 2 δ
    isolated model (zeroFloor 1) budget 0 ⟨3,0,0,0,0⟩ ∧
    isolated model planningFloor budget (fun _ => 17 / 2) ⟨0,3,0,0,0⟩ ∧
    isolated pruned (zeroFloor 1) budget 0 ⟨0,0,3,0,0⟩ ∧
    isolated model (zeroFloor 1) fractionalBudget 0 ⟨0,0,0,0,3⟩ ∧
    downwardGridLower model fractionalBudget (fun _ => 1) 5 = (2 : ℚ) ∧ (0 : ℝ) < 5 - 2 ∧
    downwardGridLower model fractionalBudget (fun _ => 3) 5 = (5 : ℚ) ∧
    CertifiedGap model (zeroFloor 1) fractionalBudget 5 5 5 ⟨0,0,0,0,0⟩ := by
  dsimp only
  have lower := value_exact.1.ge
  have search := thmJ8_five_way_gap_attribution identityRelaxation identityCompression
    (zeroFloor 1) (B := budget) (M := 5) 0 0 0 (dag false) (dag_verified false)
    (by decide) (by decide +kernel) (by decide) (by decide) (by decide) 5 2 (by norm_num [dag]) lower
  have plan := thmJ8_five_way_gap_attribution identityRelaxation identityCompression
    planningFloor (B := budget) (M := 5) (fun _ => 17 / 2) 0 0 (dag false) (dag_verified false)
    (by decide +kernel) (by decide +kernel) (by decide) (by decide) (by decide) 5 2 (by norm_num [dag]) lower
  have comp := thmJ8_five_way_gap_attribution identityRelaxation pruneCompression
    (zeroFloor 1) (B := budget) (M := 5) 0 0 0 prunedDAG pruned_dag_verified
    (by decide) (by decide +kernel) (by decide) (by decide) (by decide) 5 2 (by norm_num [prunedDAG, dag]) lower
  have coarse := loose_bounds_do_not_force_failed_lifting.2.2.2.1
  have fine : downwardGridLower model fractionalBudget (fun _ => 3) 5 = (5 : ℚ) := by decide +kernel
  have closed := thmJ8_five_way_gap_attribution identityRelaxation identityCompression
    (zeroFloor 1) (B := fractionalBudget) (M := 5) 0 0 0 (dag false) (dag_verified false)
    (by decide) (by decide +kernel) (by decide) (by decide) (by decide) 5 5 (by norm_num [dag])
    (by exact_mod_cast downwardGridLower_le_VRel fine)
  have quant := thmJ8_five_way_attribution_with_grid_quantizer identityRelaxation identityCompression
    (zeroFloor 1) (B := fractionalBudget) (M := 5) 0 0 0 (dag false) (dag_verified false)
    (by decide) (by decide +kernel) (by decide) (by decide) (by decide) 5 (by norm_num [dag])
    (fun _ => 1) 2 coarse
  have residual : budget - (fun _ => 17 / 2) = fractionalBudget := by
    funext i
    norm_num [Pi.sub_apply, budget, fractionalBudget]
  norm_num [gapAttribution, residual, value_exact.1, fractional_value, pruned_value_exact]
    at search plan comp quant closed
  refine ⟨⟨?_, search⟩, ⟨?_, plan⟩, ⟨?_, comp⟩, ⟨?_, quant⟩,
    coarse, by norm_num, fine, closed⟩ <;>
    norm_num [gapAttribution, residual, value_exact.1, fractional_value, pruned_value_exact]

end GapAttribution

section Observations

variable {H T O : Type*}

/-- Two histories have the same observable profile for every available test. -/
def behaviorSetoid (obs : H → T → O) : Setoid H := Setoid.ker obs

theorem behaviorSetoid_iff (obs : H → T → O) (h k : H) :
    (behaviorSetoid obs).r h k ↔ ∀ t, obs h t = obs k t := ⟨congrFun, funext⟩

abbrev BehaviorImage (obs : H → T → O) := Set.range obs

def profile (obs : H → T → O) (h : H) : BehaviorImage obs := ⟨obs h, h, rfl⟩

noncomputable def behaviorQuotientEquiv (obs : H → T → O) :
    Quotient (behaviorSetoid obs) ≃ BehaviorImage obs := by
  let f : Quotient (behaviorSetoid obs) → BehaviorImage obs :=
    Quotient.lift (profile obs) (fun _ _ h => Subtype.ext h)
  exact Equiv.ofBijective f ⟨by
    intro q r
    induction q using Quotient.inductionOn with | _ h =>
      induction r using Quotient.inductionOn with | _ k =>
        intro eq
        exact Quotient.sound (congrArg Subtype.val eq), by
    rintro ⟨_, h, rfl⟩
    exact ⟨Quotient.mk _ h, rfl⟩⟩

theorem profile_surjective (obs : H → T → O) : Function.Surjective (profile obs) := by
  rintro ⟨_, h, rfl⟩
  exact ⟨h, rfl⟩

variable {T₁ T₂ A B : Type*} (obs : H → T₁ ⊕ T₂ → O)

def testProfileLeft (h : H) (t : T₁) := obs h (.inl t)
def testProfileRight (h : H) (t : T₂) := obs h (.inr t)

/-- The criterion for candidate observable projections. The reverse fiber inclusions below
exclude hidden distinctions inside an observable class. For canonical profiles they are free. -/
def FiberInvariant {Z K : Type*} (π : H → Z) (read : H → K → O) : Prop :=
  ∀ h k, π h = π k → ∀ t, read h t = read k t

def Rectangular (left : H → A) (right : H → B) : Prop :=
  Function.Surjective fun h => (left h, right h)

def ExactBehaviorFactors (left : H → A) (right : H → B) : Prop :=
  ∃ (e : BehaviorImage obs ≃ A × B) (readL : A → T₁ → O) (readR : B → T₂ → O),
    (∀ h, e (profile obs h) = (left h, right h)) ∧
    (∀ h t, obs h (.inl t) = readL (left h) t) ∧ (∀ h t, obs h (.inr t) = readR (right h) t)

theorem observable_factor_criterion (left : H → A) (right : H → B)
    (realL : Function.Surjective left) (realR : Function.Surjective right)
    (classL : ∀ h k, testProfileLeft obs h = testProfileLeft obs k → left h = left k)
    (classR : ∀ h k, testProfileRight obs h = testProfileRight obs k → right h = right k) :
    ExactBehaviorFactors obs left right ↔
    FiberInvariant left (testProfileLeft obs) ∧ FiberInvariant right (testProfileRight obs) ∧
    Rectangular left right := by
  classical
  constructor
  · rintro ⟨e, l, r, he, hl, hr⟩
    refine ⟨fun h k eq t => (hl h t).trans ((congrFun (congrArg l eq) t).trans (hl k t).symm),
      fun h k eq t => (hr h t).trans ((congrFun (congrArg r eq) t).trans (hr k t).symm), ?_⟩
    intro v
    obtain ⟨⟨_, h, rfl⟩, hv⟩ := e.surjective v
    exact ⟨h, (he h).symm.trans hv⟩
  · rintro ⟨hl, hr, rect⟩
    let rep := fun q : BehaviorImage obs => q.property.choose
    have repr (q : BehaviorImage obs) : obs (rep q) = q.val := q.property.choose_spec
    let project := fun q : BehaviorImage obs => (left (rep q), right (rep q))
    have hp (h : H) : project (profile obs h) = (left h, right h) := by
      have heq := repr (profile obs h)
      exact Prod.ext (classL _ _ (funext fun t => congrFun heq (.inl t)))
        (classR _ _ (funext fun t => congrFun heq (.inr t)))
    have inj : Function.Injective project := by
      intro q s eq
      apply Subtype.ext
      rw [← repr q, ← repr s]
      funext t
      cases t with
      | inl t => exact hl _ _ (congrArg Prod.fst eq) t
      | inr t => exact hr _ _ (congrArg Prod.snd eq) t
    have sur : Function.Surjective project := fun v => by
      obtain ⟨h, hh⟩ := rect v
      exact ⟨profile obs h, (hp h).trans hh⟩
    refine ⟨Equiv.ofBijective project ⟨inj,sur⟩,
      (fun a t => obs (realL a).choose (.inl t)), (fun b t => obs (realR b).choose (.inr t)),
      hp, fun h t => hl h _ (realL _).choose_spec.symm t,
      fun h t => hr h _ (realR _).choose_spec.symm t⟩

/-- Given a candidate split of the tests, raw left and right outcome profiles construct
the coordinates. Every coordinate value is realized, including when H is empty. -/
theorem intrinsic_behavioral_factorization :
    let l := profile (testProfileLeft obs)
    let r := profile (testProfileRight obs)
    ExactBehaviorFactors obs l r ↔ ∀ h k : H, ∃ z : H,
      (∀ t, obs z (.inl t) = obs h (.inl t)) ∧ (∀ t, obs z (.inr t) = obs k (.inr t)) := by
  dsimp only
  rw [observable_factor_criterion obs (profile (testProfileLeft obs)) (profile (testProfileRight obs))
    (profile_surjective _) (profile_surjective _) (fun _ _ eq => Subtype.ext eq)
    (fun _ _ eq => Subtype.ext eq)]
  constructor
  · rintro ⟨_, _, rect⟩ h k
    obtain ⟨z, eq⟩ := rect (profile (testProfileLeft obs) h, profile (testProfileRight obs) k)
    exact ⟨z, congrFun (congrArg Subtype.val (congrArg Prod.fst eq)),
      congrFun (congrArg Subtype.val (congrArg Prod.snd eq))⟩
  · intro swap
    refine ⟨fun _ _ eq => congrFun (congrArg Subtype.val eq),
      fun _ _ eq => congrFun (congrArg Subtype.val eq), ?_⟩
    rintro ⟨⟨_, h, rfl⟩, ⟨_, k, rfl⟩⟩
    obtain ⟨z, hl, hr⟩ := swap h k
    exact ⟨z, Prod.ext (Subtype.ext (funext hl)) (Subtype.ext (funext hr))⟩

abbrev BehaviorQuotient (read : H → T → O) := Quotient (behaviorSetoid read)

def restrictTests (read : H → T → O) (S : Finset T) (h : H) (t : S) := read h t

/-- The quotient equivalence must send each history to its two actual restricted classes. -/
def ExactTestSplit [Fintype T] [DecidableEq T] (read : H → T → O) (S : Finset T) : Prop :=
  ∃ e : BehaviorQuotient read ≃
      BehaviorQuotient (restrictTests read S) × BehaviorQuotient (restrictTests read Sᶜ),
    ∀ h, e (Quotient.mk _ h) = (Quotient.mk _ h, Quotient.mk _ h)

private theorem restricted_class_nontrivial (read : H → T → O) :
    Nontrivial (BehaviorQuotient read) ↔ ∃ h k t, read h t ≠ read k t := by
  classical
  constructor
  · rintro ⟨⟨a, b, ne⟩⟩
    obtain ⟨h, rfl⟩ := Quotient.mk_surjective a
    obtain ⟨k, rfl⟩ := Quotient.mk_surjective b
    by_contra! all
    exact ne (Quotient.sound (funext (all h k)))
  · rintro ⟨h, k, t, ne⟩
    exact ⟨⟨Quotient.mk _ h, Quotient.mk _ k, fun eq => ne (congrFun (Quotient.exact eq) t)⟩⟩

private theorem exactTestSplit_iff [Fintype T] [DecidableEq T] (read : H → T → O) (S : Finset T) :
    ExactTestSplit read S ↔ ∀ h k, ∃ z,
      (∀ t : S, read z t = read h t) ∧ (∀ t : ↥(Sᶜ), read z t = read k t) := by
  let pair := fun h : H => (Quotient.mk (behaviorSetoid (restrictTests read S)) h,
    Quotient.mk (behaviorSetoid (restrictTests read Sᶜ)) h)
  let split : BehaviorQuotient read → _ := Quotient.lift pair (by
    intro h k eq
    exact Prod.ext (Quotient.sound (funext fun t => congrFun eq t.val))
      (Quotient.sound (funext fun t => congrFun eq t.val)))
  constructor
  · rintro ⟨e, he⟩ h k
    obtain ⟨q, hq⟩ := e.surjective ((pair h).1, (pair k).2)
    obtain ⟨z, rfl⟩ := Quotient.mk_surjective q
    rw [he] at hq
    exact ⟨z, congrFun (Quotient.exact (congrArg Prod.fst hq)),
      congrFun (Quotient.exact (congrArg Prod.snd hq))⟩
  · intro paste
    have inj : Function.Injective split := by
      intro a b
      refine Quotient.inductionOn₂ a b ?_
      intro h k eq
      change pair h = pair k at eq
      apply Quotient.sound
      apply funext
      intro t
      by_cases ht : t ∈ S
      · exact congrFun (Quotient.exact (congrArg Prod.fst eq)) ⟨t, ht⟩
      · exact congrFun (Quotient.exact (congrArg Prod.snd eq)) ⟨t, Finset.mem_compl.mpr ht⟩
    have sur : Function.Surjective split := by
      rintro ⟨a,b⟩
      obtain ⟨h, rfl⟩ := Quotient.mk_surjective a
      obtain ⟨k, rfl⟩ := Quotient.mk_surjective b
      obtain ⟨z, hl, hr⟩ := paste h k
      exact ⟨Quotient.mk _ z, Prod.ext (Quotient.sound (funext hl)) (Quotient.sound (funext hr))⟩
    exact ⟨Equiv.ofBijective split ⟨inj, sur⟩, fun _ => rfl⟩

/-- Starting with one finite test set, a proper bipartition gives two nontrivial quotient
factors precisely when both sides distinguish histories and all mixed profiles occur. -/
theorem undifferentiated_test_set_nontrivial_factorization_iff [Fintype T] [DecidableEq T]
    (read : H → T → O) :
    (∃ S : Finset T, S.Nonempty ∧ Sᶜ.Nonempty ∧
      Nontrivial (BehaviorQuotient (restrictTests read S)) ∧
      Nontrivial (BehaviorQuotient (restrictTests read Sᶜ)) ∧ ExactTestSplit read S) ↔
    ∃ S : Finset T, S.Nonempty ∧ Sᶜ.Nonempty ∧
      (∃ (h k : H) (t : S), read h t ≠ read k t) ∧ (∃ (h k : H) (t : ↥(Sᶜ)), read h t ≠ read k t) ∧
      ∀ h k, ∃ z, (∀ t : S, read z t = read h t) ∧ (∀ t : ↥(Sᶜ), read z t = read k t) := by
  simp only [restricted_class_nontrivial, exactTestSplit_iff, restrictTests]

/-- Four Boolean histories realize the product of two distinct two-profile factors. -/
theorem two_boolean_tests_nontrivial_factorization :
    let read := fun (h : Bool → Bool) (t : Bool) => h t
    ∃ S : Finset Bool, S.Nonempty ∧ Sᶜ.Nonempty ∧
      Nontrivial (BehaviorQuotient (restrictTests read S)) ∧
      Nontrivial (BehaviorQuotient (restrictTests read Sᶜ)) ∧ ExactTestSplit read S := by
  apply (undifferentiated_test_set_nontrivial_factorization_iff _).2
  let S : Finset Bool := {false}
  refine ⟨S, ⟨false, by decide⟩, ⟨true, by decide⟩,
    ⟨fun _ => false, fun _ => true, ⟨false, by decide⟩, by decide⟩,
    ⟨fun _ => false, fun _ => true, ⟨true, by decide⟩, by decide⟩, ?_⟩
  intro h k
  exact ⟨fun t => if t ∈ S then h t else k t, fun t => ite_eq_left t.2,
    fun t => ite_eq_right (Finset.mem_compl.mp t.2)⟩

/-- Identical raw traces cannot recover two different required semantic names. -/
theorem zero_interaction_ontology_impossibility {Ω Trace Name : Type*}
    (trace : Ω → Trace) (semanticName : Ω → Name) (a b : Ω)
    (different : semanticName a ≠ semanticName b) (same : trace a = trace b) :
    ¬ ∃ decode : Trace → Name, decode (trace a) = semanticName a ∧ decode (trace b) = semanticName b := by
  rintro ⟨decode, ha, hb⟩
  exact different (ha.symm.trans ((congrArg decode same).trans hb))

end Observations

end AlayaFormal.JointExecution
