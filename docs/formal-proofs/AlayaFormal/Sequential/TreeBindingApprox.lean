module

public import AlayaFormal.Sequential.PersistentCostBridge

@[expose] public section

/-!
# Rooted-Tree Complementary Observation & Observable Binding Approximation (Theorem 7B(2)–(3))

Formalizes Volume I §4.1 (Theorem 7B(2)–(3), Eq. 6.6) and Volume III Part I §I.5 (§G.3(2)–(3)):
- **Theorem 7B(2)**:
  - Non-vacuous valid-schedule batch-to-permanent approximation transfer (`IsValidBatchSchedule n`
    enforced on both candidate and comparator schedules), plus `(4 * β_rat + γ_cost)` oracle form;
  - Genuine finite rooted-tree shared-component hierarchy `RootedTreeComponentInstance n V`
    (`root`, `parent`, `parent_root = none`, `parent v = some p` for `v ≠ root`, bounded-depth
    root-reaching chain with proved acyclicity, derived `ancestorSet`, and independent nondegenerate
    Bernoulli parameters `0 < p i < 1` inducing `bernoulliProductPrior`);
  - Zero-cost free-test preprocessing (`c({i}) = 0` tested first at `0` cost, stopping immediately
    on `true`) before invoking `HarrisNagarajanTanTreeBatchSpec` scoped strictly to positive-cost
    tests to conclude expected permanent cost `≤ Real.exp 1 * (5 + ε) * OPT_perm` (Eq. 6.6);
  - Explicit **1-test unit-cost fair-Bernoulli positive witness** (`n = 1`, `c({0}) = 1`, `p = 1/2`)
    proving `[]` is invalid, `OPT_batch = 1`, `OPT_perm = 1`, and `[{0}]` inhabits the `1`-approx
    `HarrisNagarajanTanTreeBatchSpec`.
- **Theorem 7B(3) & Counterexamples C46–C47**:
  - Certificate-valid adaptive binding policies `IsValidBindingPolicy mandatoryZ π`;
  - Step-0 hoisting `hoistZ` preserving certificate validity and exact pathwise `paidComponents`;
  - First-principles derivation (no scalar antecedents) of
    `OPT_perm_mandatory = b + ∑ z, probZ z * OPT_z z` and `∑ z, probZ z * OPT_z z ≤ OPT_perm_optional`,
    residual `RootedTreeComponentInstance` preservation under `w'_u = if u ∈ U_Z then 0 else w_u`,
    and end-to-end `e(5 + ε)` mandatory / `b + e(5 + ε)` optional bounds;
  - **Counterexample C46** (subadditivity collapse of general set cost `⌈|S| / 2⌉` after `{z}`);
  - **Counterexample C47** (`n = 1`, `X₁ ~ Bernoulli(1/2)` weight `1`, disjoint `Z` weight `M > 0`):
    every valid optional policy must distinguish `X₁ = true` from `X₁ = false` and pays `≥ 1`
    (`OPT_perm_optional = 1`), while every valid `Z`-first policy pays `M + 1 = b + OPT_perm_optional`.
-/

namespace AlayaFormal.Sequential

open scoped BigOperators

/-! ## Section 1: Non-Vacuous Valid-Schedule Batch-to-Permanent Approximation Transfer -/

/-- Theorem 7B(2a) Valid-Schedule Batch-to-Permanent Approximation Transfer:
If `Bs` is a valid batch schedule (`IsValidBatchSchedule n Bs`) that is `α`-approximate (`α ≥ 0`)
against EVERY valid batch schedule `IsValidBatchSchedule n Bs'`, then executing `Bs` under permanent
reuse (either flattened into permutation `permOfValidBatchSchedule hBs` or batch-by-batch via
`permBatchUnionCost`) achieves expected permanent cost `≤ (α * Real.exp 1) * OPT_perm C μ` under
ANY nonnegative joint prior `μ`. -/
theorem thm7B_2_batch_to_perm_transfer {n : ℕ}
    (C : MonotoneSubadditiveCost (Fin n))
    (μ : (Fin n → Bool) → ℝ) (hμ : ∀ X, 0 ≤ μ X)
    {Bs : List (Finset (Fin n))} (hBs : IsValidBatchSchedule n Bs)
    {α : ℝ} (hα : 0 ≤ α)
    (h_batch_approx : ∀ Bs' : List (Finset (Fin n)), IsValidBatchSchedule n Bs' →
      expectedBatchCost C μ Bs ≤ α * expectedBatchCost C μ Bs') :
    expectedPermCost C μ (permOfValidBatchSchedule hBs) ≤
      (α * Real.exp 1) * OPT_perm C μ ∧
    (∑ X : Fin n → Bool, μ X * permBatchUnionCost C Bs X) ≤
      (α * Real.exp 1) * OPT_perm C μ ∧
    ∀ π : Equiv.Perm (Fin n),
      expectedPermCost C μ (permOfValidBatchSchedule hBs) ≤
        (α * Real.exp 1) * expectedPermCost C μ π := by
  rcases exists_perm_eq_OPT_perm C μ with ⟨πStar, hπStar⟩
  obtain ⟨uStar, _, hGeomValid, huStar⟩ :=
    thm7B_1_exists_deterministic_e_batch_schedule C μ hμ πStar
  have h1 : expectedPermCost C μ (permOfValidBatchSchedule hBs) ≤
      ∑ X : Fin n → Bool, μ X * permBatchUnionCost C Bs X :=
    Finset.sum_le_sum fun X _ ↦
      mul_le_mul_of_nonneg_left (thm7B_1_valid_batch_to_perm_pathwise C hBs X).1 (hμ X)
  have h2 : (∑ X : Fin n → Bool, μ X * permBatchUnionCost C Bs X) ≤
      expectedBatchCost C μ Bs :=
    Finset.sum_le_sum fun X _ ↦
      mul_le_mul_of_nonneg_left (thm7B_1_valid_batch_to_perm_pathwise C hBs X).2 (hμ X)
  have h3 := h_batch_approx (geomSchedule C πStar (Real.exp 1) uStar) hGeomValid
  have h4 : α * expectedBatchCost C μ (geomSchedule C πStar (Real.exp 1) uStar) ≤
      (α * Real.exp 1) * OPT_perm C μ := by
    rw [hπStar] at huStar
    calc α * expectedBatchCost C μ (geomSchedule C πStar (Real.exp 1) uStar)
        ≤ α * (Real.exp 1 * OPT_perm C μ) := mul_le_mul_of_nonneg_left huStar hα
      _ = (α * Real.exp 1) * OPT_perm C μ := by ring
  have hopt1 : expectedPermCost C μ (permOfValidBatchSchedule hBs) ≤
      (α * Real.exp 1) * OPT_perm C μ := by linarith
  have hopt2 : (∑ X : Fin n → Bool, μ X * permBatchUnionCost C Bs X) ≤
      (α * Real.exp 1) * OPT_perm C μ := by linarith
  refine ⟨hopt1, hopt2, fun π ↦ hopt1.trans ?_⟩
  have hαe : 0 ≤ α * Real.exp 1 := mul_nonneg hα (le_of_lt (Real.exp_pos 1))
  exact mul_le_mul_of_nonneg_left (OPT_perm_le C μ π) hαe

/-- Oracle-factor specialization `e * (4 * β_rat + γ_cost) * OPT_perm` (Vol. I §4.1 Theorem 7B(2)). -/
theorem thm7B_2_oracle_factor_transfer {n : ℕ}
    (C : MonotoneSubadditiveCost (Fin n))
    (μ : (Fin n → Bool) → ℝ) (hμ : ∀ X, 0 ≤ μ X)
    {Bs : List (Finset (Fin n))} (hBs : IsValidBatchSchedule n Bs)
    {β_rat γ_cost : ℝ} (hβ : 0 ≤ β_rat) (hγ : 0 ≤ γ_cost)
    (h_oracle : ∀ Bs' : List (Finset (Fin n)), IsValidBatchSchedule n Bs' →
      expectedBatchCost C μ Bs ≤ (4 * β_rat + γ_cost) * expectedBatchCost C μ Bs') :
    expectedPermCost C μ (permOfValidBatchSchedule hBs) ≤
      (Real.exp 1 * (4 * β_rat + γ_cost)) * OPT_perm C μ := by
  have hα : 0 ≤ 4 * β_rat + γ_cost := by linarith
  have htr := (thm7B_2_batch_to_perm_transfer C μ hμ hBs hα h_oracle).1
  linarith

/-! ## Section 2: Genuine Rooted-Tree Hierarchy, Product Prior, & Free-Test Preprocessing -/

/-- `d`-step parent pointer walk in a tree (`parentHop parent 0 v = some v`). -/
def parentHop {V : Type*} (parent : V → Option V) : ℕ → V → Option V
  | 0, v => some v
  | d + 1, v => (parent v).bind (parentHop parent d)

/-- Root-directed ancestor chain of up to `d` parent steps from `v`. -/
def ancestorChainList {V : Type*} (parent : V → Option V) : ℕ → V → List V
  | 0, v => [v]
  | d + 1, v =>
    match parent v with
    | none => [v]
    | some pv => v :: ancestorChainList parent d pv

lemma parentHop_add {V : Type*} (parent : V → Option V) (a b : ℕ) (v : V) :
    parentHop parent (a + b) v = (parentHop parent a v).bind (parentHop parent b) := by
  induction a generalizing v with
  | zero => simp [parentHop]
  | succ a ih =>
    rw [Nat.succ_add]
    simp only [parentHop]
    cases parent v with
    | none => rfl
    | some pv => exact ih pv

lemma parentHop_root_pos_eq_none {V : Type*} {parent : V → Option V} {root : V}
    (hroot : parent root = none) {k : ℕ} (hk : 0 < k) :
    parentHop parent k root = none := by
  cases k with
  | zero => omega
  | succ _ => simp [parentHop, hroot]

/-- Genuine finite rooted-tree shared-component instance over vertex set `V` and `n` binary tests:
- Unique `root : V` with `parent root = none` and `parent v = some pv` for every `v ≠ root`;
- Bounded-depth root-reaching chain (`∀ v, ∃ d ≤ depthBound, parentHop parent d v = some root`),
  which provably rules out all parent cycles;
- Nonnegative vertex weights `weight : V → ℝ` (`0 ≤ weight v`) and terminal leaf assignments;
- Independent nondegenerate Bernoulli parameters `0 < prob i < 1` inducing `productPrior`. -/
structure RootedTreeComponentInstance (n : ℕ) (V : Type*) [Fintype V] [DecidableEq V] where
  root           : V
  parent         : V → Option V
  parent_root    : parent root = none
  parent_ne_root : ∀ v : V, v ≠ root → ∃ pv : V, parent v = some pv
  depthBound     : ℕ
  reaches_root   : ∀ v : V, ∃ d ≤ depthBound, parentHop parent d v = some root
  leafOf         : Fin n → V
  leaf_terminal  : ∀ (i : Fin n) (v : V), parent v ≠ some (leafOf i)
  weight         : V → ℝ
  weight_nonneg  : ∀ v : V, 0 ≤ weight v
  prob           : Fin n → ℝ
  prob_pos       : ∀ i : Fin n, 0 < prob i
  prob_lt_one    : ∀ i : Fin n, prob i < 1

/-- Acyclicity of the rooted tree: no vertex can return to itself in `k > 0` parent hops. -/
theorem RootedTreeComponentInstance.no_parent_cycle {n : ℕ} {V : Type*}
    [Fintype V] [DecidableEq V] (inst : RootedTreeComponentInstance n V)
    (v : V) {k : ℕ} (hk : 0 < k) :
    parentHop inst.parent k v ≠ some v := by
  intro hcyc
  obtain ⟨d, _, hd_root⟩ := inst.reaches_root v
  have hmul : ∀ m : ℕ, parentHop inst.parent (m * k) v = some v := fun m ↦ by
    induction m with
    | zero => simp [parentHop]
    | succ m ih =>
      have hadd : (m + 1) * k = k + m * k := by ring
      rw [hadd, parentHop_add, hcyc]
      exact ih
  have hge : d + 1 ≤ (d + 1) * k := Nat.le_mul_of_pos_right (d + 1) hk
  have hsplit : (d + 1) * k = d + ((d + 1) * k - d) := by omega
  have hrem_pos : 0 < (d + 1) * k - d := by omega
  have h1 := hmul (d + 1)
  rw [hsplit, parentHop_add, hd_root] at h1
  change parentHop inst.parent ((d + 1) * k - d) inst.root = some v at h1
  rw [parentHop_root_pos_eq_none inst.parent_root hrem_pos] at h1
  cases h1

/-- Root-to-vertex ancestor set derived canonically from the bounded-depth parent chain. -/
def RootedTreeComponentInstance.ancestorSet {n : ℕ} {V : Type*}
    [Fintype V] [DecidableEq V] (inst : RootedTreeComponentInstance n V) (v : V) : Finset V :=
  (ancestorChainList inst.parent inst.depthBound v).toFinset

theorem RootedTreeComponentInstance.self_and_root_mem_ancestorSet {n : ℕ} {V : Type*}
    [Fintype V] [DecidableEq V] (inst : RootedTreeComponentInstance n V) (v : V) :
    v ∈ inst.ancestorSet v ∧ inst.root ∈ inst.ancestorSet v := by
  have hself : v ∈ inst.ancestorSet v := by
    dsimp [RootedTreeComponentInstance.ancestorSet]
    cases inst.depthBound with
    | zero => simp [ancestorChainList]
    | succ _ =>
      simp only [ancestorChainList]
      cases inst.parent v <;> simp
  obtain ⟨k, hk_le, hk_root⟩ := inst.reaches_root v
  have hroot_mem : ∀ (steps bound : ℕ) (u : V),
      steps ≤ bound → parentHop inst.parent steps u = some inst.root →
      inst.root ∈ (ancestorChainList inst.parent bound u).toFinset := by
    intro steps
    induction steps with
    | zero =>
      intro bound u _ hu
      simp only [parentHop, Option.some.injEq] at hu
      subst hu
      cases bound <;> simp [ancestorChainList, inst.parent_root]
    | succ steps ih =>
      intro bound u hle hu
      cases bound with
      | zero => omega
      | succ b =>
        simp only [parentHop] at hu
        cases hp : inst.parent u with
        | none => rw [hp] at hu; cases hu
        | some pu =>
          rw [hp] at hu
          change parentHop inst.parent steps pu = some inst.root at hu
          simp only [ancestorChainList, hp, List.toFinset_cons, Finset.mem_insert]
          exact Or.inr (ih b pu (by omega) hu)
  exact ⟨hself, hroot_mem k inst.depthBound v hk_le hk_root⟩

/-- Component set `U_i` required by test `i : Fin n`: root-to-leaf ancestor path of `leafOf i`. -/
def RootedTreeComponentInstance.testComponents {n : ℕ} {V : Type*}
    [Fintype V] [DecidableEq V] (inst : RootedTreeComponentInstance n V) (i : Fin n) : Finset V :=
  inst.ancestorSet (inst.leafOf i)

/-- Induced monotone subadditive component-union cost of `inst`. -/
def RootedTreeComponentInstance.toCost {n : ℕ} {V : Type*}
    [Fintype V] [DecidableEq V] (inst : RootedTreeComponentInstance n V) :
    MonotoneSubadditiveCost (Fin n) :=
  unionComponentCost inst.testComponents inst.weight inst.weight_nonneg

/-- Independent Bernoulli product prior `∏_{i : Fin n} (p_i if X_i else 1 - p_i)` on `Fin n → Bool`. -/
def bernoulliProductPrior {n : ℕ} (p : Fin n → ℝ) (X : Fin n → Bool) : ℝ :=
  ∏ i : Fin n, if X i then p i else (1 - p i)

/-- Induced product prior of a `RootedTreeComponentInstance`. -/
def RootedTreeComponentInstance.productPrior {n : ℕ} {V : Type*}
    [Fintype V] [DecidableEq V] (inst : RootedTreeComponentInstance n V) :
    (Fin n → Bool) → ℝ :=
  bernoulliProductPrior inst.prob

theorem bernoulliProductPrior_pos {n : ℕ} {p : Fin n → ℝ}
    (hpos : ∀ i, 0 < p i) (hlt1 : ∀ i, p i < 1) (X : Fin n → Bool) :
    0 < bernoulliProductPrior p X := by
  dsimp [bernoulliProductPrior]
  refine Finset.prod_pos fun i _ ↦ ?_
  split_ifs
  · exact hpos i
  · linarith [hlt1 i]

theorem bernoulliProductPrior_nonneg {n : ℕ} {p : Fin n → ℝ}
    (hpos : ∀ i, 0 ≤ p i) (hle1 : ∀ i, p i ≤ 1) (X : Fin n → Bool) :
    0 ≤ bernoulliProductPrior p X := by
  dsimp [bernoulliProductPrior]
  refine Finset.prod_nonneg fun i _ ↦ ?_
  split_ifs
  · exact hpos i
  · linarith [hle1 i]

theorem bernoulliProductPrior_sum_eq_one {n : ℕ} (p : Fin n → ℝ) :
    (∑ X : Fin n → Bool, bernoulliProductPrior p X) = 1 := by
  induction n with
  | zero =>
    have hval : ∀ X : Fin 0 → Bool, bernoulliProductPrior p X = 1 := fun _ ↦ by
      simp [bernoulliProductPrior]
    simp [hval]
  | succ m ih =>
    let e : Bool × (Fin m → Bool) ≃ (Fin (m + 1) → Bool) := {
      toFun := fun bf ↦ Fin.cases bf.1 bf.2
      invFun := fun g ↦ (g 0, fun j ↦ g j.succ)
      left_inv := fun ⟨_, _⟩ ↦ by simp
      right_inv := fun g ↦ funext fun i ↦ Fin.cases rfl (fun _ ↦ rfl) i
    }
    rw [← e.sum_comp, Fintype.sum_prod_type, Fintype.sum_bool]
    have hsplit : ∀ (b : Bool) (Y : Fin m → Bool),
        bernoulliProductPrior p (e (b, Y)) =
          (if b then p 0 else 1 - p 0) * bernoulliProductPrior (fun j ↦ p j.succ) Y := by
      intro b Y
      dsimp [bernoulliProductPrior, e]
      rw [Fin.prod_univ_succ]
      cases b <;> rfl
    simp_rw [hsplit, ← Finset.mul_sum, ih]
    simp

/-- Zero-cost tests `{i : Fin n | C({i}) = 0}` eligible for free step-0 preprocessing. -/
noncomputable def RootedTreeComponentInstance.freeTests {n : ℕ} {V : Type*}
    [Fintype V] [DecidableEq V] (inst : RootedTreeComponentInstance n V) : Finset (Fin n) :=
  open Classical in
  Finset.univ.filter (fun i ↦ inst.toCost.cost {i} ≤ 0)

/-- Strictly positive singleton-cost tests `{i : Fin n | 0 < C({i})}`. -/
noncomputable def RootedTreeComponentInstance.posTests {n : ℕ} {V : Type*}
    [Fintype V] [DecidableEq V] (inst : RootedTreeComponentInstance n V) : Finset (Fin n) :=
  open Classical in
  Finset.univ.filter (fun i ↦ 0 < inst.toCost.cost {i})

lemma mem_freeTests_iff {n : ℕ} {V : Type*} [Fintype V] [DecidableEq V]
    (inst : RootedTreeComponentInstance n V) (i : Fin n) :
    i ∈ inst.freeTests ↔ inst.toCost.cost {i} = 0 := by
  classical
  dsimp [RootedTreeComponentInstance.freeTests]
  rw [Finset.mem_filter]
  exact ⟨fun h ↦ le_antisymm h.2 (inst.toCost.cost_nonneg {i}),
         fun h ↦ ⟨Finset.mem_univ i, le_of_eq h⟩⟩

lemma mem_posTests_iff {n : ℕ} {V : Type*} [Fintype V] [DecidableEq V]
    (inst : RootedTreeComponentInstance n V) (i : Fin n) :
    i ∈ inst.posTests ↔ 0 < inst.toCost.cost {i} := by
  classical
  simp [RootedTreeComponentInstance.posTests]

lemma cost_union_free_eq {α : Type*} [DecidableEq α]
    (C : MonotoneSubadditiveCost α) {F : Finset α} (hF : ∀ i ∈ F, C.cost {i} = 0) :
    C.cost F = 0 ∧
    (∀ A B : Finset α, B ⊆ F → C.cost (A ∪ B) = C.cost A) ∧
    (∀ S : Finset α, C.cost S = C.cost (S \ F)) := by
  have hF0 : C.cost F = 0 := by
    induction F using Finset.induction_on with
    | empty => exact C.cost_empty
    | @insert a s _ ih =>
      have h1 : C.cost (insert a s) ≤ C.cost {a} + C.cost s := by
        simpa using C.cost_subadd {a} s
      have ha0 : C.cost {a} = 0 := hF a (Finset.mem_insert_self a s)
      have hs0 : C.cost s = 0 := ih (fun i hi ↦ hF i (Finset.mem_insert_of_mem hi))
      linarith [C.cost_nonneg (insert a s)]
  have hunion : ∀ A B : Finset α, B ⊆ F → C.cost (A ∪ B) = C.cost A := fun A B hBF ↦ by
    have hB0 : C.cost B = 0 := le_antisymm ((C.cost_mono hBF).trans (le_of_eq hF0)) (C.cost_nonneg B)
    refine le_antisymm ?_ (C.cost_mono Finset.subset_union_left)
    linarith [C.cost_subadd A B]
  refine ⟨hF0, hunion, fun S ↦ ?_⟩
  have hsplit : (S \ F) ∪ (S ∩ F) = S := Finset.sdiff_union_inter S F
  have h := hunion (S \ F) (S ∩ F) Finset.inter_subset_right
  rwa [hsplit] at h

lemma orderedFinBatchList_card_length {n : ℕ} (S : Finset (Fin n)) :
    (orderedFinBatchList S).Nodup ∧
    (orderedFinBatchList S).toFinset = S ∧
    (orderedFinBatchList S).length = S.card := by
  have hnd : (orderedFinBatchList S).Nodup := (List.nodup_finRange n).filter _
  have hto : (orderedFinBatchList S).toFinset = S := by
    ext i; simp [mem_orderedFinBatchList]
  have hlen : (orderedFinBatchList S).length = S.card := by
    have hc := List.toFinset_card_of_nodup hnd
    rw [hto] at hc
    exact hc.symm
  exact ⟨hnd, hto, hlen⟩

/-- Canonical order-preserving embedding `Fin inst.posTests.card → Fin n` of positive-cost tests. -/
noncomputable def RootedTreeComponentInstance.posTestAt {n : ℕ} {V : Type*}
    [Fintype V] [DecidableEq V] (inst : RootedTreeComponentInstance n V)
    (j : Fin inst.posTests.card) : Fin n :=
  let L := orderedFinBatchList inst.posTests
  have hlen : L.length = inst.posTests.card := (orderedFinBatchList_card_length inst.posTests).2.2
  L[j.val]'(by rw [hlen]; exact j.isLt)

lemma posTestAt_injective_and_mem {n : ℕ} {V : Type*} [Fintype V] [DecidableEq V]
    (inst : RootedTreeComponentInstance n V) :
    Function.Injective inst.posTestAt ∧
    (∀ j : Fin inst.posTests.card, inst.posTestAt j ∈ inst.posTests) ∧
    (Finset.univ.image inst.posTestAt = inst.posTests) := by
  rcases orderedFinBatchList_card_length inst.posTests with ⟨hnd, _, _⟩
  have hinj : Function.Injective inst.posTestAt := fun j₁ j₂ heq ↦
    Fin.ext ((List.Nodup.getElem_inj_iff hnd).mp heq)
  have hmem : ∀ j : Fin inst.posTests.card, inst.posTestAt j ∈ inst.posTests := fun j ↦ by
    have hm : inst.posTestAt j ∈ orderedFinBatchList inst.posTests := List.getElem_mem _
    exact (mem_orderedFinBatchList inst.posTests _).mp hm
  refine ⟨hinj, hmem, ?_⟩
  have hsub : Finset.univ.image inst.posTestAt ⊆ inst.posTests := by
    intro i hi
    rcases Finset.mem_image.mp hi with ⟨j, _, rfl⟩
    exact hmem j
  exact Finset.eq_of_subset_of_card_le hsub
    (by rw [Finset.card_image_of_injective _ hinj, Finset.card_univ, Fintype.card_fin])

/-- Restricted rooted-tree instance on the `m = inst.posTests.card` strictly positive-cost tests. -/
noncomputable def RootedTreeComponentInstance.restrictToPosTests {n : ℕ} {V : Type*}
    [Fintype V] [DecidableEq V] (inst : RootedTreeComponentInstance n V) :
    RootedTreeComponentInstance inst.posTests.card V where
  root := inst.root
  parent := inst.parent
  parent_root := inst.parent_root
  parent_ne_root := inst.parent_ne_root
  depthBound := inst.depthBound
  reaches_root := inst.reaches_root
  leafOf := fun j ↦ inst.leafOf (inst.posTestAt j)
  leaf_terminal := fun j ↦ inst.leaf_terminal (inst.posTestAt j)
  weight := inst.weight
  weight_nonneg := inst.weight_nonneg
  prob := fun j ↦ inst.prob (inst.posTestAt j)
  prob_pos := fun j ↦ inst.prob_pos (inst.posTestAt j)
  prob_lt_one := fun j ↦ inst.prob_lt_one (inst.posTestAt j)

lemma restrictToPosTests_cost_eq_image {n : ℕ} {V : Type*} [Fintype V] [DecidableEq V]
    (inst : RootedTreeComponentInstance n V) (T : Finset (Fin inst.posTests.card)) :
    inst.restrictToPosTests.toCost.cost T = inst.toCost.cost (T.image inst.posTestAt) := by
  change (∑ u ∈ T.biUnion (fun j ↦ inst.testComponents (inst.posTestAt j)), inst.weight u) =
    ∑ u ∈ (T.image inst.posTestAt).biUnion inst.testComponents, inst.weight u
  congr 1
  ext v
  simp only [Finset.mem_biUnion, Finset.mem_image]
  constructor
  · rintro ⟨j, hj, hv⟩
    exact ⟨inst.posTestAt j, ⟨j, hj, rfl⟩, hv⟩
  · rintro ⟨_, ⟨j, hj, rfl⟩, hv⟩
    exact ⟨j, hj, hv⟩

theorem restrictToPosTests_pos_singleton_costs {n : ℕ} {V : Type*} [Fintype V] [DecidableEq V]
    (inst : RootedTreeComponentInstance n V) (j : Fin inst.posTests.card) :
    0 < inst.restrictToPosTests.toCost.cost {j} := by
  rw [restrictToPosTests_cost_eq_image, Finset.image_singleton]
  exact (mem_posTests_iff inst _).mp ((posTestAt_injective_and_mem inst).2.1 j)

/-- Scoped external specification of Harris–Nagarajan–Tan [R62, Theorem 1.1 & §3.2] `α`-approximate
tree batch-testing schedule (with `α = 5 + ε` for HNT and `α = 1` for exact witnesses):
- Explicitly restricted to positive-singleton-cost rooted-tree Bernoulli-product-prior instances
  (`∀ j, 0 < inst.toCost.cost {j}`);
- Requires `IsValidBatchSchedule m schedule` on the candidate schedule;
- Restricts the comparator quantifier strictly to `∀ Bs', IsValidBatchSchedule m Bs' → ...`
  (zero custom axioms!). -/
structure HarrisNagarajanTanTreeBatchSpec {m : ℕ} {V : Type*} [Fintype V] [DecidableEq V]
    (inst : RootedTreeComponentInstance m V) (α : ℝ) : Type where
  pos_singleton_costs : ∀ j : Fin m, 0 < inst.toCost.cost {j}
  alpha_ge_one        : 1 ≤ α
  schedule            : List (Finset (Fin m))
  schedule_valid      : IsValidBatchSchedule m schedule
  batch_approx        :
    ∀ Bs' : List (Finset (Fin m)), IsValidBatchSchedule m Bs' →
      expectedBatchCost inst.toCost inst.productPrior schedule ≤
        α * expectedBatchCost inst.toCost inst.productPrior Bs'

/-- Combined full batch schedule on `Fin n`: tests all zero-cost free tests `inst.freeTests` first
in a `0`-cost batch (stopping immediately if any `X i = true` is seen), followed by the lifted
positive-cost HNT schedule `posBs`. -/
noncomputable def preprocessFreeTestsSchedule {n : ℕ} {V : Type*} [Fintype V] [DecidableEq V]
    (inst : RootedTreeComponentInstance n V)
    (posBs : List (Finset (Fin inst.posTests.card))) : List (Finset (Fin n)) :=
  let lifted := mapBatchSchedule inst.posTestAt posBs
  if inst.freeTests.Nonempty then inst.freeTests :: lifted else lifted

theorem preprocessFreeTestsSchedule_valid {n : ℕ} {V : Type*} [Fintype V] [DecidableEq V]
    (inst : RootedTreeComponentInstance n V)
    {posBs : List (Finset (Fin inst.posTests.card))}
    (hpos : IsValidBatchSchedule inst.posTests.card posBs) :
    IsValidBatchSchedule n (preprocessFreeTestsSchedule inst posBs) := by
  rcases posTestAt_injective_and_mem inst with ⟨hinj, _, himg_pos⟩
  rcases hpos with ⟨hne, hpw, hcov⟩
  let lifted := mapBatchSchedule inst.posTestAt posBs
  have hlifted_ne : ∀ B ∈ lifted, B.Nonempty := by
    intro B hB
    rcases List.mem_map.mp hB with ⟨B₀, hB₀, rfl⟩
    exact (hne B₀ hB₀).image _
  have hlifted_pw : lifted.Pairwise Disjoint := by
    dsimp [lifted, mapBatchSchedule]
    rw [List.pairwise_map]
    refine hpw.imp fun {A B} hAB ↦ Finset.disjoint_left.mpr fun y hyA hyB ↦ ?_
    rcases Finset.mem_image.mp hyA with ⟨a, ha, rfl⟩
    rcases Finset.mem_image.mp hyB with ⟨b, hb, hba⟩
    exact Finset.disjoint_left.mp hAB ha (hinj hba.symm ▸ hb)
  have hlifted_cov : lifted.foldr (· ∪ ·) ∅ = inst.posTests := by
    have hfold_img : ∀ L : List (Finset (Fin inst.posTests.card)),
        (mapBatchSchedule inst.posTestAt L).foldr (· ∪ ·) ∅ =
          (L.foldr (· ∪ ·) (∅ : Finset (Fin inst.posTests.card))).image inst.posTestAt := fun L ↦ by
      induction L with
      | nil => simp [mapBatchSchedule]
      | cons B tl ih =>
        change B.image inst.posTestAt ∪ (mapBatchSchedule inst.posTestAt tl).foldr (· ∪ ·) ∅ =
          (B ∪ tl.foldr (· ∪ ·) ∅).image inst.posTestAt
        rw [Finset.image_union, ih]
    rw [foldl_union_empty_eq_foldr] at hcov
    rw [hfold_img, hcov, himg_pos]
  have hfree_disj_pos : Disjoint inst.freeTests inst.posTests := by
    refine Finset.disjoint_left.mpr fun i hif hip ↦ ?_
    have h0 := (mem_freeTests_iff inst i).mp hif
    have hgt := (mem_posTests_iff inst i).mp hip
    linarith
  have hfree_union_pos : inst.freeTests ∪ inst.posTests = Finset.univ := by
    ext i
    simp only [Finset.mem_union, mem_freeTests_iff, mem_posTests_iff, Finset.mem_univ, iff_true]
    rcases eq_or_lt_of_le (inst.toCost.cost_nonneg {i}) with h0 | hgt
    · exact Or.inl h0.symm
    · exact Or.inr hgt
  have hfree_disj_lifted : ∀ B ∈ lifted, Disjoint inst.freeTests B := by
    intro B hB
    have hB_sub : B ⊆ inst.posTests := by
      rw [← hlifted_cov]
      intro x hx
      exact (mem_foldr_union_iff lifted x).mpr ⟨B, hB, hx⟩
    exact Disjoint.mono_right hB_sub hfree_disj_pos
  dsimp [preprocessFreeTestsSchedule]
  by_cases hF : inst.freeTests.Nonempty
  · simp only [hF, ↓reduceIte]
    refine ⟨?_, List.pairwise_cons.mpr ⟨hfree_disj_lifted, hlifted_pw⟩, ?_⟩
    · intro B hB
      rcases List.mem_cons.mp hB with rfl | hB_tl
      · exact hF
      · exact hlifted_ne B hB_tl
    · rw [foldl_union_empty_eq_foldr, List.foldr_cons, hlifted_cov, hfree_union_pos]
  · simp only [hF, ↓reduceIte]
    have hF_emp : inst.freeTests = ∅ := Finset.not_nonempty_iff_eq_empty.mp hF
    rw [hF_emp, Finset.empty_union] at hfree_union_pos
    refine ⟨hlifted_ne, hlifted_pw, ?_⟩
    rw [foldl_union_empty_eq_foldr, hlifted_cov, hfree_union_pos]

/-- Theorem 7B(2b) Rooted-Tree Shared-Component `e(5 + ε)` Complementary Observation Guarantee
with Zero-Cost Free-Test Preprocessing (Vol. I Eq. 6.6 & Vol. III §G.3(2)):
Given ANY finite rooted-tree instance `inst : RootedTreeComponentInstance n V` (allowing arbitrary
zero-cost tests alongside positive-cost tests) and an HNT `(5 + ε)`-approximate batch schedule
scoped to `inst.restrictToPosTests` (`0 < ε`), preprocessing all `c({i}) = 0` free tests first
followed by `hnt.schedule` produces a valid schedule `fullSched` and flattened permutation `π_alg`
whose expected permanent cost under `inst.productPrior` is `≤ (Real.exp 1 * (5 + ε)) * OPT_perm`. -/
theorem thm7B_2_rooted_tree_e_five_plus_eps {n : ℕ} {V : Type*} [Fintype V] [DecidableEq V]
    (inst : RootedTreeComponentInstance n V) {ε : ℝ} (hε : 0 < ε)
    (hnt : HarrisNagarajanTanTreeBatchSpec inst.restrictToPosTests (5 + ε)) :
    let fullSched := preprocessFreeTestsSchedule inst hnt.schedule
    let hValid := preprocessFreeTestsSchedule_valid inst hnt.schedule_valid
    expectedPermCost inst.toCost inst.productPrior (permOfValidBatchSchedule hValid) ≤
      (Real.exp 1 * (5 + ε)) * OPT_perm inst.toCost inst.productPrior ∧
    (∑ X : Fin n → Bool, inst.productPrior X * permBatchUnionCost inst.toCost fullSched X) ≤
      (Real.exp 1 * (5 + ε)) * OPT_perm inst.toCost inst.productPrior := by
  classical
  intro fullSched hValid
  let F := inst.freeTests
  let P := inst.posTests
  let m := P.card
  let instPos := inst.restrictToPosTests
  rcases posTestAt_injective_and_mem inst with ⟨hinj, hmem_pos, himg_pos⟩
  rcases cost_union_free_eq inst.toCost (fun i hi ↦ (mem_freeTests_iff inst i).mp hi) with
    ⟨hF_cost0, hunion_free, hsdiff_free⟩
  have hF_disj_P : Disjoint F P := by
    refine Finset.disjoint_left.mpr fun i hif hip ↦ ?_
    linarith [(mem_freeTests_iff inst i).mp hif, (mem_posTests_iff inst i).mp hip]
  have hF_union_P : F ∪ P = Finset.univ := by
    ext i
    simp only [F, P, Finset.mem_union, mem_freeTests_iff, mem_posTests_iff, Finset.mem_univ,
      iff_true]
    rcases eq_or_lt_of_le (inst.toCost.cost_nonneg {i}) with h0 | hgt
    · exact Or.inl h0.symm
    · exact Or.inr hgt
  let posEquiv : Fin m ≃ {i : Fin n // i ∈ P} :=
    Equiv.ofBijective (fun j ↦ ⟨inst.posTestAt j, hmem_pos j⟩)
      ⟨fun j₁ j₂ h ↦ hinj (congrArg Subtype.val h), fun i ↦ by
        have hi : i.val ∈ Finset.univ.image inst.posTestAt := by
          rw [himg_pos]
          exact i.property
        obtain ⟨j, _, hj⟩ := Finset.mem_image.mp hi
        exact ⟨j, Subtype.ext hj⟩⟩
  let extFalse (Y : Fin m → Bool) : Fin n → Bool :=
    fun i ↦ if hi : i ∈ P then Y (posEquiv.symm ⟨i, hi⟩) else false
  have hext_pos : ∀ (Y : Fin m → Bool) (j : Fin m), extFalse Y (inst.posTestAt j) = Y j := by
    intro Y j
    have hsub : (⟨inst.posTestAt j, hmem_pos j⟩ : {i : Fin n // i ∈ P}) = posEquiv j := rfl
    have hjP : inst.posTestAt j ∈ P := hmem_pos j
    simp only [extFalse, hjP, ↓reduceDIte]
    rw [hsub, posEquiv.symm_apply_apply]
  have hext_free : ∀ (Y : Fin m → Bool) {i : Fin n}, i ∈ F → extFalse Y i = false := by
    intro Y i hiF
    have hinotP : i ∉ P := Finset.disjoint_left.mp hF_disj_P hiF
    simp [extFalse, hinotP]
  have hprior_pos : ∀ X : Fin n → Bool, 0 ≤ inst.productPrior X := fun X ↦
    le_of_lt (bernoulliProductPrior_pos inst.prob_pos inst.prob_lt_one X)
  have hprior_posInst : ∀ Y : Fin m → Bool, 0 ≤ instPos.productPrior Y := fun Y ↦
    le_of_lt (bernoulliProductPrior_pos instPos.prob_pos instPos.prob_lt_one Y)
  set qFree0 : ℝ := ∏ i ∈ F, (1 - inst.prob i)
  have hqFree0_pos : 0 < qFree0 :=
    Finset.prod_pos fun i _ ↦ by linarith [inst.prob_lt_one i]
  let allFreeFalse : Finset (Fin n → Bool) :=
    Finset.univ.filter (fun X : Fin n → Bool ↦ ∀ i ∈ F, X i = false)
  have hprior_factor : ∀ Y : Fin m → Bool,
      inst.productPrior (extFalse Y) = qFree0 * instPos.productPrior Y := by
    intro Y
    dsimp [RootedTreeComponentInstance.productPrior, bernoulliProductPrior]
    rw [← hF_union_P, Finset.prod_union hF_disj_P]
    congr 1
    · refine Finset.prod_congr rfl fun i hiF ↦ ?_
      simp [hext_free Y hiF]
    · rw [← Finset.prod_attach P]
      refine (Fintype.prod_equiv posEquiv
        (fun j ↦ if Y j then instPos.prob j else 1 - instPos.prob j)
        (fun x ↦ if extFalse Y x.1 then inst.prob x.1 else 1 - inst.prob x.1)
        fun j ↦ ?_).symm
      change (if Y j then inst.prob (inst.posTestAt j) else 1 - inst.prob (inst.posTestAt j)) =
        if extFalse Y (inst.posTestAt j) then inst.prob (inst.posTestAt j)
        else 1 - inst.prob (inst.posTestAt j)
      rw [hext_pos Y j]
  have hsum_allFreeFalse : ∀ g : (Fin n → Bool) → ℝ,
      (∑ X ∈ allFreeFalse, inst.productPrior X * g X) =
        qFree0 * ∑ Y : Fin m → Bool, instPos.productPrior Y * g (extFalse Y) := by
    intro g
    rw [Finset.mul_sum]
    symm
    refine Finset.sum_bij (fun Y _ ↦ extFalse Y)
      (fun Y _ ↦ Finset.mem_filter.mpr ⟨Finset.mem_univ _, fun i hiF ↦ hext_free Y hiF⟩)
      (fun Y₁ _ Y₂ _ hEq ↦ funext fun j ↦ by
        have := congrFun hEq (inst.posTestAt j)
        rwa [hext_pos Y₁ j, hext_pos Y₂ j] at this)
      (fun X hX ↦ by
        have hXF := (Finset.mem_filter.mp hX).2
        refine ⟨fun j ↦ X (inst.posTestAt j), Finset.mem_univ _, funext fun i ↦ ?_⟩
        by_cases hiP : i ∈ P
        · simp only [extFalse, hiP, ↓reduceDIte]
          have hval : inst.posTestAt (posEquiv.symm ⟨i, hiP⟩) = i :=
            congrArg Subtype.val (posEquiv.apply_symm_apply ⟨i, hiP⟩)
          rw [hval]
        · have hiF : i ∈ F := by
            have hmem : i ∈ F ∪ P := by rw [hF_union_P]; exact Finset.mem_univ i
            rcases Finset.mem_union.mp hmem with h1 | h2
            · exact h1
            · exact False.elim (hiP h2)
          simp [extFalse, hiP, hXF i hiF])
      (fun Y _ ↦ by rw [hprior_factor Y]; ring)
  -- Pathwise cost of `fullSched` outside and inside `allFreeFalse`
  have hfull_outside : ∀ X : Fin n → Bool, X ∉ allFreeFalse →
      permBatchUnionCost inst.toCost fullSched X = 0 := by
    intro X hXnot
    have hexF : ∃ i ∈ F, X i = true := by
      by_contra hno
      refine hXnot (Finset.mem_filter.mpr ⟨Finset.mem_univ _, fun i hiF ↦ ?_⟩)
      rw [Bool.eq_false_iff]; exact fun hXi ↦ hno ⟨i, hiF, hXi⟩
    rcases hexF with ⟨i₀, hi₀F, hi₀X⟩
    have hFne : F.Nonempty := ⟨i₀, hi₀F⟩
    have hfs : fullSched = F :: mapBatchSchedule inst.posTestAt hnt.schedule := by
      simp [fullSched, preprocessFreeTestsSchedule, F, hFne]
    rw [hfs]
    dsimp [permBatchUnionCost]
    rw [testedBatchPrefix_cons_pos ⟨i₀, hi₀F, hi₀X⟩]
    simpa using hF_cost0
  have hfull_inside : ∀ Y : Fin m → Bool,
      permBatchUnionCost inst.toCost fullSched (extFalse Y) =
        permBatchUnionCost instPos.toCost hnt.schedule Y := by
    intro Y
    have hmap_pref : ∀ L : List (Finset (Fin m)),
        ((testedBatchPrefix (extFalse Y) (mapBatchSchedule inst.posTestAt L)).foldr (· ∪ ·) ∅) =
          ((testedBatchPrefix Y L).foldr (· ∪ ·) (∅ : Finset (Fin m))).image inst.posTestAt := by
      intro L
      induction L with
      | nil => simp [mapBatchSchedule, testedBatchPrefix]
      | cons B tl ih =>
        simp only [mapBatchSchedule, List.map_cons]
        have hiff : (∃ i ∈ B.image inst.posTestAt, extFalse Y i = true) ↔
            (∃ j ∈ B, Y j = true) := by
          constructor
          · rintro ⟨i, hi, htrue⟩
            obtain ⟨j, hj, hji⟩ := Finset.mem_image.mp hi
            refine ⟨j, hj, ?_⟩
            rw [← hji, hext_pos Y j] at htrue
            exact htrue
          · rintro ⟨j, hj, hYj⟩
            refine ⟨inst.posTestAt j, Finset.mem_image.mpr ⟨j, hj, rfl⟩, ?_⟩
            rw [hext_pos Y j]
            exact hYj
        by_cases hB : ∃ j ∈ B, Y j = true
        · rw [testedBatchPrefix_cons_pos (hiff.mpr hB), testedBatchPrefix_cons_pos hB]
          simp
        · rw [testedBatchPrefix_cons_neg (mt hiff.mp hB), testedBatchPrefix_cons_neg hB]
          change B.image inst.posTestAt ∪
              (testedBatchPrefix (extFalse Y) (mapBatchSchedule inst.posTestAt tl)).foldr (· ∪ ·) ∅ =
            (B ∪ (testedBatchPrefix Y tl).foldr (· ∪ ·) ∅).image inst.posTestAt
          rw [Finset.image_union, ih]
    change permBatchUnionCost inst.toCost (preprocessFreeTestsSchedule inst hnt.schedule)
      (extFalse Y) = permBatchUnionCost instPos.toCost hnt.schedule Y
    unfold preprocessFreeTestsSchedule
    by_cases hFne : F.Nonempty
    · have hnoF : ¬ ∃ i ∈ F, extFalse Y i = true := by
        rintro ⟨i, hiF, htrue⟩; rw [hext_free Y hiF] at htrue; cases htrue
      simp only [show inst.freeTests = F from rfl, hFne, ↓reduceIte, permBatchUnionCost]
      rw [testedBatchPrefix_cons_neg hnoF, List.foldr_cons, Finset.union_comm,
          hunion_free _ F (Finset.Subset.refl F), hmap_pref, restrictToPosTests_cost_eq_image]
    · simp only [show inst.freeTests = F from rfl, hFne, ↓reduceIte, permBatchUnionCost]
      rw [hmap_pref, restrictToPosTests_cost_eq_image]
  -- Evaluate total expected union cost of `fullSched`
  have hfull_exp_eq :
      (∑ X : Fin n → Bool, inst.productPrior X * permBatchUnionCost inst.toCost fullSched X) =
        qFree0 * ∑ Y : Fin m → Bool,
          instPos.productPrior Y * permBatchUnionCost instPos.toCost hnt.schedule Y := by
    rw [← Finset.sum_filter_add_sum_filter_not Finset.univ (fun X : Fin n → Bool ↦ ∀ i ∈ F, X i = false)]
    have hcomp0 : (∑ X ∈ Finset.univ.filter (fun X : Fin n → Bool ↦ ¬ ∀ i ∈ F, X i = false),
        inst.productPrior X * permBatchUnionCost inst.toCost fullSched X) = 0 := by
      refine Finset.sum_eq_zero fun X hX ↦ ?_
      have hnot : X ∉ allFreeFalse := by
        intro hin
        exact (Finset.mem_filter.mp hX).2 (Finset.mem_filter.mp hin).2
      rw [hfull_outside X hnot, mul_zero]
    change (∑ X ∈ allFreeFalse, inst.productPrior X * permBatchUnionCost inst.toCost fullSched X) + _ = _
    rw [hcomp0, add_zero, hsum_allFreeFalse]
    congr 1
    exact Finset.sum_congr rfl fun Y _ ↦ by rw [hfull_inside Y]
  -- Lower bound ANY permutation `π*` on `inst` by a restricted permutation on `instPos`
  have hOPT_pos_le :
      qFree0 * OPT_perm instPos.toCost instPos.productPrior ≤
        OPT_perm inst.toCost inst.productPrior := by
    rcases exists_perm_eq_OPT_perm inst.toCost inst.productPrior with ⟨πStar, hπStar⟩
    rw [← hπStar]
    -- Restrict `πStar` to `P` via total `filterMap` (avoiding dependent `pmap` rewriting)
    let toPosIdx? (i : Fin n) : Option (Fin m) :=
      if hi : i ∈ P then some (posEquiv.symm ⟨i, hi⟩) else none
    let Lpos : List (Fin m) := ((List.finRange n).map πStar).filterMap toPosIdx?
    have hLpos_nd : Lpos.Nodup := by
      have hnd1 : ((List.finRange n).map πStar).Nodup :=
        (List.nodup_finRange n).map πStar.injective
      refine hnd1.filterMap ?_
      intro a b z ha hb
      by_cases haP : a ∈ P
      · by_cases hbP : b ∈ P
        · have hea : posEquiv.symm ⟨a, haP⟩ = z := by
            simpa [toPosIdx?, haP, eq_comm] using ha
          have heb : posEquiv.symm ⟨b, hbP⟩ = z := by
            simpa [toPosIdx?, hbP, eq_comm] using hb
          exact congrArg Subtype.val (posEquiv.symm.injective (hea.trans heb.symm))
        · simp [toPosIdx?, hbP] at hb
      · simp [toPosIdx?, haP] at ha
    have hLpos_cov : Lpos.toFinset = Finset.univ := by
      ext j
      simp only [Lpos, List.mem_toFinset, List.mem_filterMap, List.mem_map, List.mem_finRange,
        true_and, Finset.mem_univ, iff_true]
      refine ⟨inst.posTestAt j, ⟨πStar.symm (inst.posTestAt j), πStar.apply_symm_apply _⟩, ?_⟩
      have hjP : inst.posTestAt j ∈ P := hmem_pos j
      simp only [toPosIdx?, hjP, ↓reduceDIte, Option.some.injEq]
      exact posEquiv.symm_apply_apply j
    have hLpos_len : Lpos.length = m := by
      have hc := List.toFinset_card_of_nodup hLpos_nd
      rw [hLpos_cov, Finset.card_univ, Fintype.card_fin] at hc
      exact hc.symm
    let πPos : Equiv.Perm (Fin m) :=
      let f (j : Fin m) : Fin m := Lpos[j.val]'(by rw [hLpos_len]; exact j.isLt)
      Equiv.ofBijective f (Finite.injective_iff_bijective.mp fun j₁ j₂ heq ↦
        Fin.ext ((List.Nodup.getElem_inj_iff hLpos_nd).mp heq))
    have hmap_πPos : (List.finRange m).map πPos = Lpos :=
      List.ext_getElem (by simp [hLpos_len]) fun _ _ _ ↦ by simp [πPos]
    have hrestrict_cost : ∀ Y : Fin m → Bool,
        permOrderCost instPos.toCost πPos Y =
          permOrderCost inst.toCost πStar (extFalse Y) := by
      intro Y
      dsimp [permOrderCost, permListCost]
      rw [hmap_πPos, restrictToPosTests_cost_eq_image]
      rw [hsdiff_free ((testedPrefixList (extFalse Y) ((List.finRange n).map πStar)).toFinset)]
      congr 1
      have hpref_rel : ∀ L : List (Fin n),
          (testedPrefixList Y (L.filterMap toPosIdx?)).toFinset.image inst.posTestAt =
            (testedPrefixList (extFalse Y) L).toFinset \ F := by
        intro L
        induction L with
        | nil => simp [testedPrefixList]
        | cons a tl ih =>
          by_cases haP : a ∈ P
          · have haNotF : a ∉ F := fun haF ↦ Finset.disjoint_left.mp hF_disj_P haF haP
            let jₐ : Fin m := posEquiv.symm ⟨a, haP⟩
            have hjₐ_val : inst.posTestAt jₐ = a :=
              congrArg Subtype.val (posEquiv.apply_symm_apply ⟨a, haP⟩)
            have hto_a : toPosIdx? a = some jₐ := by simp [toPosIdx?, haP, jₐ]
            have hYa : extFalse Y a = Y jₐ := by simp [extFalse, haP, jₐ]
            simp only [List.filterMap_cons, hto_a, testedPrefixList, hYa]
            by_cases hYj : Y jₐ = true
            · simp only [hYj, ↓reduceIte, List.toFinset_cons, List.toFinset_nil,
                Finset.image_insert, Finset.image_empty, hjₐ_val]
              ext x
              simp only [Finset.mem_sdiff]
              constructor
              · intro hx
                refine ⟨hx, ?_⟩
                have hxa : x = a := by simpa using hx
                rw [hxa]
                exact haNotF
              · exact fun hx ↦ hx.1
            · have hYjf : Y jₐ = false := Bool.eq_false_iff.mpr hYj
              simp only [hYjf, Bool.false_eq_true, ↓reduceIte, List.toFinset_cons,
                Finset.image_insert, hjₐ_val]
              rw [ih]
              ext x; simp only [Finset.mem_insert, Finset.mem_sdiff]
              constructor
              · rintro (rfl | ⟨hx1, hx2⟩)
                · exact ⟨Or.inl rfl, haNotF⟩
                · exact ⟨Or.inr hx1, hx2⟩
              · rintro ⟨rfl | hx1, hx2⟩
                · exact Or.inl rfl
                · exact Or.inr ⟨hx1, hx2⟩
          · have haF : a ∈ F := by
              have hm : a ∈ F ∪ P := by rw [hF_union_P]; exact Finset.mem_univ a
              rcases Finset.mem_union.mp hm with h1 | h2
              · exact h1
              · exact False.elim (haP h2)
            have hto_a : toPosIdx? a = none := by simp [toPosIdx?, haP]
            have hYa : extFalse Y a = false := hext_free Y haF
            simp only [List.filterMap_cons, hto_a, testedPrefixList, hYa, Bool.false_eq_true,
              ↓reduceIte, List.toFinset_cons]
            rw [ih]
            ext x; simp only [Finset.mem_sdiff, Finset.mem_insert]
            constructor
            · intro ⟨hx1, hx2⟩; exact ⟨Or.inr hx1, hx2⟩
            · rintro ⟨rfl | hx1, hx2⟩
              · exact False.elim (hx2 haF)
              · exact ⟨hx1, hx2⟩
      exact hpref_rel ((List.finRange n).map πStar)
    calc qFree0 * OPT_perm instPos.toCost instPos.productPrior
        ≤ qFree0 * expectedPermCost instPos.toCost instPos.productPrior πPos :=
          mul_le_mul_of_nonneg_left (OPT_perm_le _ _ πPos) (le_of_lt hqFree0_pos)
      _ = qFree0 * ∑ Y : Fin m → Bool,
            instPos.productPrior Y * permOrderCost inst.toCost πStar (extFalse Y) := by
          dsimp [expectedPermCost]
          congr 1
          exact Finset.sum_congr rfl fun Y _ ↦ by rw [hrestrict_cost Y]
      _ = ∑ X ∈ allFreeFalse, inst.productPrior X * permOrderCost inst.toCost πStar X :=
          (hsum_allFreeFalse _).symm
      _ ≤ expectedPermCost inst.toCost inst.productPrior πStar := by
          dsimp [expectedPermCost]
          exact Finset.sum_le_sum_of_subset_of_nonneg (Finset.subset_univ _)
            (fun X _ _ ↦ mul_nonneg (hprior_pos X) (inst.toCost.cost_nonneg _))
  -- Apply `thm7B_2_batch_to_perm_transfer` to `hnt` on `instPos`
  have h5_nonneg : 0 ≤ 5 + ε := by linarith
  have hpos_tr := (thm7B_2_batch_to_perm_transfer instPos.toCost instPos.productPrior
    hprior_posInst hnt.schedule_valid h5_nonneg hnt.batch_approx).2.1
  have hunion_bound :
      (∑ X : Fin n → Bool, inst.productPrior X * permBatchUnionCost inst.toCost fullSched X) ≤
        (Real.exp 1 * (5 + ε)) * OPT_perm inst.toCost inst.productPrior := by
    rw [hfull_exp_eq]
    calc qFree0 * ∑ Y : Fin m → Bool,
            instPos.productPrior Y * permBatchUnionCost instPos.toCost hnt.schedule Y
        ≤ qFree0 * (((5 + ε) * Real.exp 1) * OPT_perm instPos.toCost instPos.productPrior) :=
          mul_le_mul_of_nonneg_left hpos_tr (le_of_lt hqFree0_pos)
      _ = (Real.exp 1 * (5 + ε)) * (qFree0 * OPT_perm instPos.toCost instPos.productPrior) := by ring
      _ ≤ (Real.exp 1 * (5 + ε)) * OPT_perm inst.toCost inst.productPrior :=
          mul_le_mul_of_nonneg_left hOPT_pos_le
            (mul_nonneg (le_of_lt (Real.exp_pos 1)) h5_nonneg)
  have hperm_le_union :
      expectedPermCost inst.toCost inst.productPrior (permOfValidBatchSchedule hValid) ≤
        ∑ X : Fin n → Bool, inst.productPrior X * permBatchUnionCost inst.toCost fullSched X :=
    Finset.sum_le_sum fun X _ ↦
      mul_le_mul_of_nonneg_left
        (thm7B_1_valid_batch_to_perm_pathwise inst.toCost hValid X).1 (hprior_pos X)
  exact ⟨hperm_le_union.trans hunion_bound, hunion_bound⟩

/-! ### 1-Test Unit-Cost Fair-Bernoulli Positive Witness (`n = 1`, `c({0}) = 1`, `p = 1/2`) -/

/-- Canonical 1-test unit-cost fair-Bernoulli rooted-tree instance (`n = 1`, `c({0}) = 1`, `p = 1/2`). -/
noncomputable def unitFairTreeInst : RootedTreeComponentInstance 1 Unit where
  root := ()
  parent := fun _ ↦ none
  parent_root := rfl
  parent_ne_root := fun v hv ↦ False.elim (hv (Subsingleton.elim v ()))
  depthBound := 0
  reaches_root := fun _ ↦ ⟨0, le_refl 0, rfl⟩
  leafOf := fun _ ↦ ()
  leaf_terminal := fun _ _ ↦ by simp
  weight := fun _ ↦ 1
  weight_nonneg := fun _ ↦ zero_le_one
  prob := fun _ ↦ 1 / 2
  prob_pos := fun _ ↦ by norm_num
  prob_lt_one := fun _ ↦ by norm_num

lemma unitFairTreeInst_singleton_cost :
    unitFairTreeInst.toCost.cost {(0 : Fin 1)} = 1 := by
  simp [unitFairTreeInst, RootedTreeComponentInstance.toCost, unionComponentCost,
    RootedTreeComponentInstance.testComponents, RootedTreeComponentInstance.ancestorSet,
    ancestorChainList]

lemma valid_schedule_fin_one_eq {Bs : List (Finset (Fin 1))}
    (hBs : IsValidBatchSchedule 1 Bs) : Bs = [{(0 : Fin 1)}] := by
  have hlen : Bs.length ≤ 1 := hBs.length_le
  have hne : Bs ≠ [] := fun hnil ↦ not_isValidBatchSchedule_nil Nat.one_pos (hnil ▸ hBs)
  cases Bs with
  | nil => exact False.elim (hne rfl)
  | cons B tl =>
    cases tl with
    | cons _ _ => simp at hlen
    | nil =>
      have hcov := hBs.2.2
      simp only [List.foldl_cons, List.foldl_nil, Finset.empty_union] at hcov
      have huniv : (Finset.univ : Finset (Fin 1)) = {0} := by
        ext i
        exact ⟨fun _ ↦ Finset.mem_singleton.mpr (Subsingleton.elim i 0),
          fun _ ↦ Finset.mem_univ i⟩
      exact congrArg (fun S : Finset (Fin 1) ↦ [S]) (hcov.trans huniv)

/-- Explicit `1`-approximate HNT witness `[ {0} ]` on `unitFairTreeInst`. -/
noncomputable def unitFairHNT1Witness : HarrisNagarajanTanTreeBatchSpec unitFairTreeInst 1 where
  pos_singleton_costs := fun j ↦ by
    rw [Subsingleton.elim j 0, unitFairTreeInst_singleton_cost]; norm_num
  alpha_ge_one := le_refl 1
  schedule := [{(0 : Fin 1)}]
  schedule_valid := by
    have huniv : ({(0 : Fin 1)} : Finset (Fin 1)) = Finset.univ := by
      ext i; simp [Subsingleton.elim i 0]
    rw [huniv]
    exact isValidBatchSchedule_singleton_univ Nat.one_pos
  batch_approx := fun Bs' hBs' ↦ by
    rw [valid_schedule_fin_one_eq hBs', one_mul]

/-- 1-Test Unit-Cost Fair-Bernoulli Non-Vacuity & Exact Witness Theorem:
On `unitFairTreeInst` (`n = 1`, `c({0}) = 1`, `p = 1/2`):
1. `[]` is invalid (`¬ IsValidBatchSchedule 1 []`);
2. Every valid batch schedule equals `[ {0} ]` and has expected batch cost `1`;
3. `OPT_batch = 1` and `OPT_perm = 1`;
4. `[ {0} ]` inhabits the `1`-approximate `HarrisNagarajanTanTreeBatchSpec unitFairTreeInst 1`. -/
theorem thm7B_2_one_test_fair_bernoulli_witness :
    unitFairTreeInst.toCost.cost {(0 : Fin 1)} = 1 ∧
    ¬ IsValidBatchSchedule 1 [] ∧
    (∀ Bs : List (Finset (Fin 1)), IsValidBatchSchedule 1 Bs →
      Bs = [{(0 : Fin 1)}] ∧
      expectedBatchCost unitFairTreeInst.toCost unitFairTreeInst.productPrior Bs = 1) ∧
    OPT_batch unitFairTreeInst.toCost unitFairTreeInst.productPrior = 1 ∧
    OPT_perm unitFairTreeInst.toCost unitFairTreeInst.productPrior = 1 ∧
    unitFairHNT1Witness.schedule = [{(0 : Fin 1)}] := by
  have hexp_sched :
      expectedBatchCost unitFairTreeInst.toCost unitFairTreeInst.productPrior [{(0 : Fin 1)}] = 1 := by
    have hcost_all : ∀ X : Fin 1 → Bool,
        batchScheduleCost unitFairTreeInst.toCost [{(0 : Fin 1)}] X = 1 := fun X ↦ by
      simp [batchScheduleCost, testedBatchPrefix, unitFairTreeInst_singleton_cost]
    dsimp [expectedBatchCost]
    simp_rw [hcost_all, mul_one]
    exact bernoulliProductPrior_sum_eq_one unitFairTreeInst.prob
  have hexp_perm : ∀ π : Equiv.Perm (Fin 1),
      expectedPermCost unitFairTreeInst.toCost unitFairTreeInst.productPrior π = 1 := fun π ↦ by
    have hπ : π = Equiv.refl (Fin 1) := Subsingleton.elim π (Equiv.refl (Fin 1))
    subst hπ
    have hcost_all : ∀ X : Fin 1 → Bool,
        permOrderCost unitFairTreeInst.toCost (Equiv.refl (Fin 1)) X = 1 := fun X ↦ by
      have hlr : List.finRange 1 = [(0 : Fin 1)] := rfl
      dsimp [permOrderCost, permListCost]
      rw [hlr, List.map_cons, List.map_nil]
      dsimp [testedPrefixList]
      cases X 0 <;> simp [unitFairTreeInst_singleton_cost]
    dsimp [expectedPermCost]
    simp_rw [hcost_all, mul_one]
    exact bernoulliProductPrior_sum_eq_one unitFairTreeInst.prob
  have hall_batch : ∀ Bs : List (Finset (Fin 1)), IsValidBatchSchedule 1 Bs →
      Bs = [{(0 : Fin 1)}] ∧
      expectedBatchCost unitFairTreeInst.toCost unitFairTreeInst.productPrior Bs = 1 := by
    intro Bs hBs
    have hEq := valid_schedule_fin_one_eq hBs
    exact ⟨hEq, by rw [hEq]; exact hexp_sched⟩
  have hopt_batch : OPT_batch unitFairTreeInst.toCost unitFairTreeInst.productPrior = 1 := by
    rcases exists_valid_schedule_eq_OPT_batch
      unitFairTreeInst.toCost unitFairTreeInst.productPrior with ⟨Bs, hBs, hEq⟩
    rw [← hEq, (hall_batch Bs hBs).2]
  have hopt_perm : OPT_perm unitFairTreeInst.toCost unitFairTreeInst.productPrior = 1 := by
    rcases exists_perm_eq_OPT_perm
      unitFairTreeInst.toCost unitFairTreeInst.productPrior with ⟨π, hEq⟩
    rw [← hEq, hexp_perm π]
  exact ⟨unitFairTreeInst_singleton_cost, not_isValidBatchSchedule_nil Nat.one_pos,
    hall_batch, hopt_batch, hopt_perm, rfl⟩

/-- A positive-cost, hypothesis-free invocation of the complete rooted-tree transfer, including
free-test preprocessing. The batch specification is inhabited by a finite optimal schedule;
this existence witness makes no polynomial-time claim about implementing the HNT algorithm. -/
theorem thm7B_2_positive_tree_end_to_end_witness :
    ∃ hnt : HarrisNagarajanTanTreeBatchSpec unitFairTreeInst.restrictToPosTests (5 + 1),
      0 < OPT_perm unitFairTreeInst.toCost unitFairTreeInst.productPrior ∧
      expectedPermCost unitFairTreeInst.toCost unitFairTreeInst.productPrior
        (permOfValidBatchSchedule
          (preprocessFreeTestsSchedule_valid unitFairTreeInst hnt.schedule_valid)) ≤
        (Real.exp 1 * (5 + 1)) *
          OPT_perm unitFairTreeInst.toCost unitFairTreeInst.productPrior := by
  let inst := unitFairTreeInst.restrictToPosTests
  obtain ⟨Bs, hBs, hEq⟩ := exists_valid_schedule_eq_OPT_batch inst.toCost inst.productPrior
  have hnn : ∀ X, 0 ≤ inst.productPrior X := fun X ↦
    le_of_lt (bernoulliProductPrior_pos inst.prob_pos inst.prob_lt_one X)
  let hnt : HarrisNagarajanTanTreeBatchSpec inst (5 + 1) := {
    pos_singleton_costs := restrictToPosTests_pos_singleton_costs unitFairTreeInst
    alpha_ge_one := by norm_num
    schedule := Bs
    schedule_valid := hBs
    batch_approx := fun Bs' hBs' ↦ by
      have hle : expectedBatchCost inst.toCost inst.productPrior Bs ≤
          expectedBatchCost inst.toCost inst.productPrior Bs' := by
        rw [hEq]
        exact OPT_batch_le inst.toCost inst.productPrior hBs'
      have hcost : 0 ≤ expectedBatchCost inst.toCost inst.productPrior Bs' :=
        Finset.sum_nonneg fun X _ ↦
          mul_nonneg (hnn X) (batchScheduleCost_nonneg inst.toCost Bs' X)
      linarith }
  refine ⟨hnt, ?_, (thm7B_2_rooted_tree_e_five_plus_eps unitFairTreeInst
    (show (0 : ℝ) < 1 by norm_num) hnt).1⟩
  rw [thm7B_2_one_test_fair_bernoulli_witness.2.2.2.2.1]
  norm_num

/-! ## Section 3: Certificate-Valid `BindingPolicy`, `hoistZ`, Derived Optima, and C46–C47 -/

/-- Adaptive permanent-reuse decision tree over `n` binary tests `Fin n` and finite binding
variable `ZVal`:
- `stop`: terminate and issue certificate from observed history;
- `obsZ k`: observe `Z = z` (needing component set `U_Z`), then continue with `k z`;
- `obsX i kF kT`: run test `i : Fin n` (needing `U i`), branching to `kF` on `false`, `kT` on `true`. -/
inductive BindingPolicy (n : ℕ) (ZVal : Type*) where
  | stop : BindingPolicy n ZVal
  | obsZ : (ZVal → BindingPolicy n ZVal) → BindingPolicy n ZVal
  | obsX : Fin n → BindingPolicy n ZVal → BindingPolicy n ZVal → BindingPolicy n ZVal

/-- Set of tests `i : Fin n` observed along the execution branch of `π` on world `(z, x)`. -/
def BindingPolicy.observedTests {n : ℕ} {ZVal : Type*}
    (z : ZVal) (x : Fin n → Bool) : BindingPolicy n ZVal → Finset (Fin n)
  | .stop => ∅
  | .obsZ k => (k z).observedTests z x
  | .obsX i kF kT => insert i (if x i then kT.observedTests z x else kF.observedTests z x)

/-- Whether the binding variable `Z` was observed along the branch of `π` on world `(z, x)`. -/
def BindingPolicy.observedZ {n : ℕ} {ZVal : Type*}
    (z : ZVal) (x : Fin n → Bool) : BindingPolicy n ZVal → Bool
  | .stop => false
  | .obsZ _ => true
  | .obsX i kF kT => if x i then kT.observedZ z x else kF.observedZ z x

/-- Physical component set paid along execution of `π` on world `(z, x)`. -/
def BindingPolicy.paidComponents {n : ℕ} {ZVal ι : Type*} [DecidableEq ι]
    (U_Z : Finset ι) (U : Fin n → Finset ι)
    (z : ZVal) (x : Fin n → Bool) : BindingPolicy n ZVal → Finset ι
  | .stop => ∅
  | .obsZ k => U_Z ∪ (k z).paidComponents U_Z U z x
  | .obsX i kF kT =>
    U i ∪ (if x i then kT.paidComponents U_Z U z x else kF.paidComponents U_Z U z x)

/-- Explicit certificate validity for `BindingPolicy n ZVal` (Vol. I §4.1 Theorem 7B(3)):
Along EVERY world `(z, x)` reaching `.stop`, the observed history must have either observed some
test `i` with `x i = true` OR observed all `n` tests `Finset.univ`, AND when `mandatoryZ = true`
must have observed `Z`. -/
def IsValidBindingPolicy {n : ℕ} {ZVal : Type*}
    (mandatoryZ : Bool) (π : BindingPolicy n ZVal) : Prop :=
  ∀ (z : ZVal) (x : Fin n → Bool),
    ((∃ i ∈ π.observedTests z x, x i = true) ∨ π.observedTests z x = Finset.univ) ∧
    (mandatoryZ = true → π.observedZ z x = true)

/-- The issued OR value is computed from the observed positive witnesses at a terminal history. -/
def BindingPolicy.certifiedValue {n : ℕ} {ZVal : Type*}
    (π : BindingPolicy n ZVal) (z : ZVal) (x : Fin n → Bool) : Bool :=
  decide (∃ i ∈ π.observedTests z x, x i = true)

/-- Every world consistent with a valid terminal history has the issued truth value.
This quantifies over all consistent worlds, independently of their prior probability. -/
theorem IsValidBindingPolicy.certifies_consistent_worlds {n : ℕ} {ZVal : Type*}
    {mandatoryZ : Bool} {π : BindingPolicy n ZVal}
    (hValid : IsValidBindingPolicy mandatoryZ π) (z : ZVal) (x y : Fin n → Bool)
    (hconsistent : ∀ i ∈ π.observedTests z x, y i = x i) :
    π.certifiedValue z x = decide (∃ i, y i = true) := by
  have hiff : (∃ i ∈ π.observedTests z x, x i = true) ↔ ∃ i, y i = true := by
    constructor
    · rintro ⟨i, hi, hxi⟩
      exact ⟨i, (hconsistent i hi).trans hxi⟩
    · intro hy
      rcases (hValid z x).1 with hpositive | hcover
      · exact hpositive
      · obtain ⟨i, hyi⟩ := hy
        have hi : i ∈ π.observedTests z x := by rw [hcover]; exact Finset.mem_univ i
        exact ⟨i, hi, (hconsistent i hi).symm.trans hyi⟩
  simp only [BindingPolicy.certifiedValue, hiff]

lemma paidComponents_eq_observed_union {n : ℕ} {ZVal ι : Type*} [DecidableEq ι]
    (U_Z : Finset ι) (U : Fin n → Finset ι)
    (z : ZVal) (x : Fin n → Bool) (π : BindingPolicy n ZVal) :
    π.paidComponents U_Z U z x =
      (if π.observedZ z x then U_Z else ∅) ∪ (π.observedTests z x).biUnion U := by
  induction π with
  | stop => simp [BindingPolicy.paidComponents, BindingPolicy.observedZ, BindingPolicy.observedTests]
  | obsZ k ih =>
    simp only [BindingPolicy.paidComponents, BindingPolicy.observedZ, BindingPolicy.observedTests,
      ↓reduceIte, ih z]
    cases (k z).observedZ z x <;> simp
  | obsX i kF kT ihF ihT =>
    simp only [BindingPolicy.paidComponents, BindingPolicy.observedZ, BindingPolicy.observedTests,
      Finset.biUnion_insert]
    by_cases hxi : x i = true
    · simp only [hxi, ↓reduceIte, ihT]
      ext u; simp only [Finset.mem_union]; tauto
    · have hxif : x i = false := Bool.eq_false_iff.mpr hxi
      simp only [hxif, Bool.false_eq_true, ↓reduceIte, ihF]
      ext u; simp only [Finset.mem_union]; tauto

/-- Specialize `π` after `Z = z` has been observed at step 0, skipping subsequent `obsZ` nodes. -/
def BindingPolicy.specializeZ {n : ℕ} {ZVal : Type*} (z : ZVal) :
    BindingPolicy n ZVal → BindingPolicy n ZVal
  | .stop => .stop
  | .obsZ k => (k z).specializeZ z
  | .obsX i kF kT => .obsX i (kF.specializeZ z) (kT.specializeZ z)

/-- Hoist observation of `Z` to the root (`obsZ (fun z ↦ π.specializeZ z)`). -/
def BindingPolicy.hoistZ {n : ℕ} {ZVal : Type*} (π : BindingPolicy n ZVal) :
    BindingPolicy n ZVal :=
  .obsZ (fun z ↦ π.specializeZ z)

lemma specializeZ_observedTests_eq {n : ℕ} {ZVal : Type*}
    (z : ZVal) (x : Fin n → Bool) (π : BindingPolicy n ZVal) :
    (π.specializeZ z).observedTests z x = π.observedTests z x := by
  induction π with
  | stop => rfl
  | obsZ k ih => exact ih z
  | obsX i kF kT ihF ihT =>
    simp only [BindingPolicy.specializeZ, BindingPolicy.observedTests]
    split_ifs <;> simp [ihT, ihF]

/-- Hoisting `Z` to the root preserves `IsValidBindingPolicy` (and upgrades any valid optional
policy to a valid mandatory-`Z` policy). -/
theorem hoistZ_preserves_isValidBindingPolicy {n : ℕ} {ZVal : Type*}
    {mandatoryZ : Bool} {π : BindingPolicy n ZVal}
    (hValid : IsValidBindingPolicy mandatoryZ π) :
    IsValidBindingPolicy mandatoryZ π.hoistZ ∧ IsValidBindingPolicy true π.hoistZ := by
  have htrue : IsValidBindingPolicy true π.hoistZ := fun z x ↦ by
    dsimp [BindingPolicy.hoistZ, BindingPolicy.observedTests, BindingPolicy.observedZ]
    rw [specializeZ_observedTests_eq z x π]
    exact ⟨(hValid z x).1, fun _ ↦ rfl⟩
  refine ⟨fun z x ↦ ⟨(htrue z x).1, fun _ ↦ rfl⟩, htrue⟩

/-- Theorem 7B(3a) Mandatory-`Z` First-Step Exchange Lemma (Vol. III §G.3(3)):
For EVERY certificate-valid mandatory-`Z` policy `π` (`IsValidBindingPolicy true π`), hoisting `Z`
to the root (`π.hoistZ`) preserves `IsValidBindingPolicy true` and collects the **exact same**
physical component set `paidComponents` on every world `(z, x)`. -/
theorem thm7B_3_mandatory_binding_exchange_eq {n : ℕ} {ZVal ι : Type*} [DecidableEq ι]
    (U_Z : Finset ι) (U : Fin n → Finset ι)
    {π : BindingPolicy n ZVal} (hValid : IsValidBindingPolicy true π) :
    IsValidBindingPolicy true π.hoistZ ∧
    ∀ (z : ZVal) (x : Fin n → Bool),
      π.hoistZ.paidComponents U_Z U z x = π.paidComponents U_Z U z x := by
  refine ⟨(hoistZ_preserves_isValidBindingPolicy hValid).2, fun z x ↦ ?_⟩
  rw [paidComponents_eq_observed_union, paidComponents_eq_observed_union]
  have hobsZ_hoist : π.hoistZ.observedZ z x = true := rfl
  have hobsZ_orig : π.observedZ z x = true := (hValid z x).2 rfl
  have hobsT : π.hoistZ.observedTests z x = π.observedTests z x :=
    specializeZ_observedTests_eq z x π
  rw [hobsZ_hoist, hobsZ_orig, hobsT]

/-- Residual `RootedTreeComponentInstance` after paying for `U_Z` (`w'_v = if v ∈ U_Z then 0 else w_v`)
and conditioning on `Z = z` with conditional Bernoulli parameters `condProb : Fin n → ℝ`.
Preserves the exact finite rooted-tree topology and derived `ancestorSet`! -/
def RootedTreeComponentInstance.residualWithCondProb {n : ℕ} {V : Type*}
    [Fintype V] [DecidableEq V]
    (inst : RootedTreeComponentInstance n V) (U_Z : Finset V)
    (condProb : Fin n → ℝ)
    (hpos : ∀ i : Fin n, 0 < condProb i)
    (hlt1 : ∀ i : Fin n, condProb i < 1) :
    RootedTreeComponentInstance n V where
  root := inst.root
  parent := inst.parent
  parent_root := inst.parent_root
  parent_ne_root := inst.parent_ne_root
  depthBound := inst.depthBound
  reaches_root := inst.reaches_root
  leafOf := inst.leafOf
  leaf_terminal := inst.leaf_terminal
  weight := fun v ↦ if v ∈ U_Z then 0 else inst.weight v
  weight_nonneg := fun v ↦ by split_ifs <;> [exact le_refl 0; exact inst.weight_nonneg v]
  prob := condProb
  prob_pos := hpos
  prob_lt_one := hlt1

/-- Residual `RootedTreeComponentInstance` zeroing `U_Z` while retaining default `inst.prob`
(its `.toCost` depends only on the tree topology and zeroed weights). -/
def RootedTreeComponentInstance.residualTree {n : ℕ} {V : Type*}
    [Fintype V] [DecidableEq V]
    (inst : RootedTreeComponentInstance n V) (U_Z : Finset V) :
    RootedTreeComponentInstance n V :=
  inst.residualWithCondProb U_Z inst.prob inst.prob_pos inst.prob_lt_one

/-- Theorem 7B(3b) Residual Component-Union Tree Preservation under Paid `U_Z` Zeroing:
`residualWithCondProb` preserves `RootedTreeComponentInstance` and `ancestorSet`, and decomposes
`∑_{v ∈ U_Z ∪ ⋃_{i ∈ S} U_i} w_v = (∑_{v ∈ U_Z} w_v) + resInst.toCost.cost S`. -/
theorem thm7B_3_residual_tree_zeroing_decomposition {n : ℕ} {V : Type*}
    [Fintype V] [DecidableEq V]
    (inst : RootedTreeComponentInstance n V) (U_Z : Finset V)
    (condProb : Fin n → ℝ) (hpos : ∀ i, 0 < condProb i) (hlt1 : ∀ i, condProb i < 1)
    (S : Finset (Fin n)) :
    let resInst := inst.residualWithCondProb U_Z condProb hpos hlt1
    resInst.ancestorSet = inst.ancestorSet ∧
    (∑ v ∈ U_Z ∪ S.biUnion inst.testComponents, inst.weight v) =
      (∑ v ∈ U_Z, inst.weight v) + resInst.toCost.cost S := by
  intro resInst
  refine ⟨rfl, ?_⟩
  set A := S.biUnion inst.testComponents
  have hsplit_union : U_Z ∪ A = U_Z ∪ (A \ U_Z) := (Finset.union_sdiff_self_eq_union).symm
  rw [hsplit_union, Finset.sum_union Finset.disjoint_sdiff]
  congr 1
  change (∑ v ∈ A \ U_Z, inst.weight v) = ∑ v ∈ A, (if v ∈ U_Z then 0 else inst.weight v)
  have hite : (∑ v ∈ A, (if v ∈ U_Z then 0 else inst.weight v)) =
      ∑ v ∈ A, (if v ∉ U_Z then inst.weight v else 0) := by
    refine Finset.sum_congr rfl (fun v _ ↦ ?_)
    by_cases hv : v ∈ U_Z <;> simp [hv]
  rw [hite, ← Finset.sum_filter (p := fun v ↦ v ∉ U_Z)]
  congr 1
  ext v
  simp [Finset.mem_sdiff]

/-- Project a `BindingPolicy` at fixed `z : ZVal` into an `X`-only `SeqTestPolicy n`. -/
def BindingPolicy.toSeqPolicyAt {n : ℕ} {ZVal : Type*} (z : ZVal) :
    BindingPolicy n ZVal → SeqTestPolicy n
  | .stop => .stop
  | .obsZ k => (k z).toSeqPolicyAt z
  | .obsX i kF kT => .test i (kF.toSeqPolicyAt z) (kT.toSeqPolicyAt z)

/-- Embed an `X`-only `SeqTestPolicy n` into a `Z`-ignoring `BindingPolicy n ZVal`. -/
def bindingPolicyOfSeq {n : ℕ} {ZVal : Type*} : SeqTestPolicy n → BindingPolicy n ZVal
  | .stop => .stop
  | .test i kF kT => .obsX i (bindingPolicyOfSeq kF) (bindingPolicyOfSeq kT)

lemma toSeqPolicyAt_testedSet_eq {n : ℕ} {ZVal : Type*}
    (z : ZVal) (x : Fin n → Bool) (π : BindingPolicy n ZVal) :
    (π.toSeqPolicyAt z).testedSet x = π.observedTests z x := by
  induction π with
  | stop => rfl
  | obsZ k ih => exact ih z
  | obsX i kF kT ihF ihT =>
    simp only [BindingPolicy.toSeqPolicyAt, SeqTestPolicy.testedSet, BindingPolicy.observedTests]
    split_ifs <;> simp [ihT, ihF]

lemma isValidSeqPolicy_toSeqPolicyAt {n : ℕ} {ZVal : Type*}
    {mandatoryZ : Bool} {π : BindingPolicy n ZVal}
    (hValid : IsValidBindingPolicy mandatoryZ π) (z : ZVal) :
    IsValidSeqPolicy (π.toSeqPolicyAt z) := fun x ↦ by
  rw [toSeqPolicyAt_testedSet_eq]
  exact (hValid z x).1

lemma bindingPolicyOfSeq_observed {n : ℕ} {ZVal : Type*}
    (τ : SeqTestPolicy n) (z : ZVal) (x : Fin n → Bool) :
    (bindingPolicyOfSeq (ZVal := ZVal) τ).observedTests z x = τ.testedSet x ∧
    (bindingPolicyOfSeq (ZVal := ZVal) τ).observedZ z x = false := by
  induction τ with
  | stop => exact ⟨rfl, rfl⟩
  | test i kF kT ihF ihT =>
    simp only [bindingPolicyOfSeq, BindingPolicy.observedTests, BindingPolicy.observedZ,
      SeqTestPolicy.testedSet]
    by_cases hxi : x i = true
    · simp [hxi, ihT.1, ihT.2]
    · have hxif : x i = false := Bool.eq_false_iff.mpr hxi
      simp [hxif, ihF.1, ihF.2]

/-- Expected permanent component-union cost of `π : BindingPolicy n ZVal` under marginal `probZ`
and conditional test distributions `condPriorX z`. -/
def expectedBindingPolicyCost {n : ℕ} {V ZVal : Type*}
    [Fintype V] [DecidableEq V] [Fintype ZVal]
    (inst : RootedTreeComponentInstance n V) (U_Z : Finset V)
    (probZ : ZVal → ℝ) (condPriorX : ZVal → (Fin n → Bool) → ℝ)
    (π : BindingPolicy n ZVal) : ℝ :=
  ∑ z : ZVal, probZ z * ∑ x : Fin n → Bool, condPriorX z x *
    (∑ v ∈ π.paidComponents U_Z inst.testComponents z x, inst.weight v)

/-- Optimal expected permanent cost over ALL valid mandatory-`Z` certificate policies. -/
noncomputable def OPT_perm_mandatory {n : ℕ} {V ZVal : Type*}
    [Fintype V] [DecidableEq V] [Fintype ZVal]
    (inst : RootedTreeComponentInstance n V) (U_Z : Finset V)
    (probZ : ZVal → ℝ) (condPriorX : ZVal → (Fin n → Bool) → ℝ) : ℝ :=
  sInf {c : ℝ | ∃ π : BindingPolicy n ZVal,
    IsValidBindingPolicy true π ∧ expectedBindingPolicyCost inst U_Z probZ condPriorX π = c}

/-- Optimal expected permanent cost over ALL valid optional-`Z` certificate policies. -/
noncomputable def OPT_perm_optional {n : ℕ} {V ZVal : Type*}
    [Fintype V] [DecidableEq V] [Fintype ZVal]
    (inst : RootedTreeComponentInstance n V) (U_Z : Finset V)
    (probZ : ZVal → ℝ) (condPriorX : ZVal → (Fin n → Bool) → ℝ) : ℝ :=
  sInf {c : ℝ | ∃ π : BindingPolicy n ZVal,
    IsValidBindingPolicy false π ∧ expectedBindingPolicyCost inst U_Z probZ condPriorX π = c}

/-- Per-`z` residual tree permanent optimum under conditional law `P(X | Z = z)` and zeroed `U_Z`. -/
noncomputable def OPT_z {n : ℕ} {V ZVal : Type*}
    [Fintype V] [DecidableEq V]
    (inst : RootedTreeComponentInstance n V) (U_Z : Finset V)
    (condPriorX : ZVal → (Fin n → Bool) → ℝ) (z : ZVal) : ℝ :=
  OPT_perm (inst.residualTree U_Z).toCost (condPriorX z)

/-- First-Principles Derivation of `OPT_perm_mandatory = b + ∑ z, probZ z * OPT_z z`
(Vol. III §G.3(3)): derived over all valid mandatory certificate-issuing `BindingPolicy` trees,
with explicit attainment by a step-0 `obsZ` policy. -/
theorem thm7B_3_derive_OPT_perm_mandatory {n : ℕ} {V ZVal : Type*}
    [Fintype V] [DecidableEq V] [Fintype ZVal]
    (inst : RootedTreeComponentInstance n V) (U_Z : Finset V)
    (probZ : ZVal → ℝ) (hpZ_nn : ∀ z, 0 ≤ probZ z) (hpZ_sum : (∑ z : ZVal, probZ z) = 1)
    (condPriorX : ZVal → (Fin n → Bool) → ℝ)
    (hcond_nn : ∀ z x, 0 ≤ condPriorX z x)
    (hcond_sum : ∀ z, (∑ x : Fin n → Bool, condPriorX z x) = 1) :
    let b := ∑ v ∈ U_Z, inst.weight v
    OPT_perm_mandatory inst U_Z probZ condPriorX =
      b + ∑ z : ZVal, probZ z * OPT_z inst U_Z condPriorX z := by
  intro b
  let target := b + ∑ z : ZVal, probZ z * OPT_z inst U_Z condPriorX z
  let S_mand : Set ℝ := {c : ℝ | ∃ π : BindingPolicy n ZVal,
    IsValidBindingPolicy true π ∧ expectedBindingPolicyCost inst U_Z probZ condPriorX π = c}
  -- 1. Lower bound: every valid mandatory policy costs ≥ `target`
  have hlb : ∀ c ∈ S_mand, target ≤ c := by
    rintro c ⟨π, hValid, rfl⟩
    have hper_z : ∀ z : ZVal,
        b + OPT_z inst U_Z condPriorX z ≤
          ∑ x : Fin n → Bool, condPriorX z x *
            (∑ v ∈ π.paidComponents U_Z inst.testComponents z x, inst.weight v) := by
      intro z
      have hseq_val : IsValidSeqPolicy (π.toSeqPolicyAt z) :=
        isValidSeqPolicy_toSeqPolicyAt hValid z
      have hopt_le := ((thm7B_1_adaptive_seq_policy_sufficiency (inst.residualTree U_Z).toCost).2
        (condPriorX z) (hcond_nn z)).1 (π.toSeqPolicyAt z) hseq_val
      have hrhs_eq :
          (∑ x : Fin n → Bool, condPriorX z x *
            (∑ v ∈ π.paidComponents U_Z inst.testComponents z x, inst.weight v)) =
          b + expectedSeqPolicyCost (inst.residualTree U_Z).toCost (condPriorX z)
            (π.toSeqPolicyAt z) := by
        have hpt : ∀ x : Fin n → Bool,
            (∑ v ∈ π.paidComponents U_Z inst.testComponents z x, inst.weight v) =
              b + (inst.residualTree U_Z).toCost.cost ((π.toSeqPolicyAt z).testedSet x) := by
          intro x
          rw [paidComponents_eq_observed_union, (hValid z x).2 rfl]
          simp only [↓reduceIte]
          rw [← toSeqPolicyAt_testedSet_eq]
          exact (thm7B_3_residual_tree_zeroing_decomposition inst U_Z
            inst.prob inst.prob_pos inst.prob_lt_one _).2
        simp_rw [hpt, mul_add, Finset.sum_add_distrib, ← Finset.sum_mul, hcond_sum z, one_mul]
        rfl
      rw [hrhs_eq]
      dsimp [OPT_z]
      linarith
    have hsum_le :
        (∑ z : ZVal, probZ z * (b + OPT_z inst U_Z condPriorX z)) ≤
          expectedBindingPolicyCost inst U_Z probZ condPriorX π :=
      Finset.sum_le_sum fun z _ ↦ mul_le_mul_of_nonneg_left (hper_z z) (hpZ_nn z)
    have hlhs_eq :
        (∑ z : ZVal, probZ z * (b + OPT_z inst U_Z condPriorX z)) = target := by
      simp_rw [mul_add, Finset.sum_add_distrib, ← Finset.sum_mul, hpZ_sum, one_mul]
      rfl
    rwa [hlhs_eq] at hsum_le
  -- 2. Exact attainment by an explicit `Z`-first policy `πStar`
  let σ (z : ZVal) : Equiv.Perm (Fin n) :=
    Classical.choose (exists_perm_eq_OPT_perm (inst.residualTree U_Z).toCost (condPriorX z))
  have hσ_eq : ∀ z : ZVal,
      expectedPermCost (inst.residualTree U_Z).toCost (condPriorX z) (σ z) =
        OPT_z inst U_Z condPriorX z := fun z ↦
    Classical.choose_spec (exists_perm_eq_OPT_perm (inst.residualTree U_Z).toCost (condPriorX z))
  let πStar : BindingPolicy n ZVal := .obsZ fun z ↦ bindingPolicyOfSeq (seqPolicyOfPerm (σ z))
  have hπStar_valid : IsValidBindingPolicy true πStar := by
    intro z x
    dsimp [πStar, BindingPolicy.observedTests, BindingPolicy.observedZ]
    rw [(bindingPolicyOfSeq_observed (seqPolicyOfPerm (σ z)) z x).1]
    exact ⟨(seqPolicyOfPerm_valid_and_cost (inst.residualTree U_Z).toCost (σ z)).1 x, fun _ ↦ rfl⟩
  have hπStar_cost : expectedBindingPolicyCost inst U_Z probZ condPriorX πStar = target := by
    dsimp [expectedBindingPolicyCost]
    have hper_z : ∀ z : ZVal,
        (∑ x : Fin n → Bool, condPriorX z x *
          (∑ v ∈ πStar.paidComponents U_Z inst.testComponents z x, inst.weight v)) =
        b + OPT_z inst U_Z condPriorX z := by
      intro z
      have hpt : ∀ x : Fin n → Bool,
          (∑ v ∈ πStar.paidComponents U_Z inst.testComponents z x, inst.weight v) =
            b + permOrderCost (inst.residualTree U_Z).toCost (σ z) x := by
        intro x
        rw [paidComponents_eq_observed_union]
        have hobsZ : πStar.observedZ z x = true := rfl
        have hobsT : πStar.observedTests z x = (seqPolicyOfPerm (σ z)).testedSet x :=
          (bindingPolicyOfSeq_observed (seqPolicyOfPerm (σ z)) z x).1
        rw [hobsZ]
        simp only [↓reduceIte]
        rw [hobsT]
        rw [(thm7B_3_residual_tree_zeroing_decomposition inst U_Z
          inst.prob inst.prob_pos inst.prob_lt_one _).2]
        exact congrArg (b + ·)
          ((seqPolicyOfPerm_valid_and_cost (inst.residualTree U_Z).toCost (σ z)).2 x)
      simp_rw [hpt, mul_add, Finset.sum_add_distrib, ← Finset.sum_mul, hcond_sum z, one_mul]
      change b + expectedPermCost (inst.residualTree U_Z).toCost (condPriorX z) (σ z) = _
      rw [hσ_eq z]
    simp_rw [hper_z, mul_add, Finset.sum_add_distrib, ← Finset.sum_mul, hpZ_sum, one_mul]
    rfl
  have hmem : target ∈ S_mand := ⟨πStar, hπStar_valid, hπStar_cost⟩
  exact le_antisymm (csInf_le ⟨target, hlb⟩ hmem) (le_csInf ⟨target, hmem⟩ hlb)

/-- The first-step upper bound for optional binding follows from inclusion of valid policy
classes. Mandatory binding has equality by `thm7B_3_derive_OPT_perm_mandatory`. -/
theorem thm7B_3_optional_first_step_opt_bound {n : ℕ} {V ZVal : Type*}
    [Fintype V] [DecidableEq V] [Fintype ZVal]
    (inst : RootedTreeComponentInstance n V) (U_Z : Finset V)
    (probZ : ZVal → ℝ) (hpZ_nn : ∀ z, 0 ≤ probZ z) (hpZ_sum : (∑ z : ZVal, probZ z) = 1)
    (condPriorX : ZVal → (Fin n → Bool) → ℝ)
    (hcond_nn : ∀ z x, 0 ≤ condPriorX z x)
    (hcond_sum : ∀ z, (∑ x : Fin n → Bool, condPriorX z x) = 1) :
    OPT_perm_optional inst U_Z probZ condPriorX ≤
      (∑ v ∈ U_Z, inst.weight v) + ∑ z : ZVal, probZ z * OPT_z inst U_Z condPriorX z := by
  let costs (mandatory : Bool) : Set ℝ := {c | ∃ π : BindingPolicy n ZVal,
    IsValidBindingPolicy mandatory π ∧ expectedBindingPolicyCost inst U_Z probZ condPriorX π = c}
  have hbounded : BddBelow (costs false) := by
    refine ⟨0, ?_⟩
    rintro c ⟨π, _, rfl⟩
    exact Finset.sum_nonneg fun z _ ↦ mul_nonneg (hpZ_nn z)
      (Finset.sum_nonneg fun x _ ↦ mul_nonneg (hcond_nn z x)
        (Finset.sum_nonneg fun v _ ↦ inst.weight_nonneg v))
  let π₀ : BindingPolicy n ZVal := bindingPolicyOfSeq (seqPolicyOfPerm (Equiv.refl (Fin n)))
  have hπ₀ : IsValidBindingPolicy false π₀ := by
    intro z x
    rw [(bindingPolicyOfSeq_observed _ z x).1]
    exact ⟨(seqPolicyOfPerm_valid_and_cost inst.toCost (Equiv.refl (Fin n))).1 x,
      fun h ↦ by cases h⟩
  have hne : (costs true).Nonempty :=
    ⟨_, π₀.hoistZ, (hoistZ_preserves_isValidBindingPolicy hπ₀).2, rfl⟩
  have hle : OPT_perm_optional inst U_Z probZ condPriorX ≤
      OPT_perm_mandatory inst U_Z probZ condPriorX := by
    change sInf (costs false) ≤ sInf (costs true)
    refine le_csInf hne ?_
    rintro c ⟨π, hValid, hcost⟩
    exact csInf_le hbounded ⟨π, fun z x ↦ ⟨(hValid z x).1, fun h ↦ by cases h⟩, hcost⟩
  rw [thm7B_3_derive_OPT_perm_mandatory inst U_Z probZ hpZ_nn hpZ_sum
    condPriorX hcond_nn hcond_sum] at hle
  exact hle

/-- First-Principles Derivation of `∑ z, probZ z * OPT_z z ≤ OPT_perm_optional`
(Vol. III §G.3(3)): simulating any valid optional policy after free `U_Z` zeroing incurs at most
its original paid component weight on every world `(z, x)`. -/
theorem thm7B_3_derive_sum_OPT_z_le_OPT_perm_optional {n : ℕ} {V ZVal : Type*}
    [Fintype V] [DecidableEq V] [Fintype ZVal]
    (inst : RootedTreeComponentInstance n V) (U_Z : Finset V)
    (probZ : ZVal → ℝ) (hpZ_nn : ∀ z, 0 ≤ probZ z)
    (condPriorX : ZVal → (Fin n → Bool) → ℝ)
    (hcond_nn : ∀ z x, 0 ≤ condPriorX z x) :
    (∑ z : ZVal, probZ z * OPT_z inst U_Z condPriorX z) ≤
      OPT_perm_optional inst U_Z probZ condPriorX := by
  let S_opt : Set ℝ := {c : ℝ | ∃ π : BindingPolicy n ZVal,
    IsValidBindingPolicy false π ∧ expectedBindingPolicyCost inst U_Z probZ condPriorX π = c}
  -- `S_opt` is nonempty via a simple deterministic permutation policy ignoring `Z`
  let π₀ : BindingPolicy n ZVal := bindingPolicyOfSeq (seqPolicyOfPerm (Equiv.refl (Fin n)))
  have hπ₀_valid : IsValidBindingPolicy false π₀ := by
    intro z x
    rw [(bindingPolicyOfSeq_observed _ z x).1]
    exact ⟨(seqPolicyOfPerm_valid_and_cost inst.toCost (Equiv.refl (Fin n))).1 x,
           fun h ↦ by cases h⟩
  have hne : S_opt.Nonempty := ⟨_, π₀, hπ₀_valid, rfl⟩
  refine le_csInf hne ?_
  rintro c ⟨π, hValid, rfl⟩
  apply Finset.sum_le_sum
  intro z _
  apply mul_le_mul_of_nonneg_left _ (hpZ_nn z)
  have hseq_val : IsValidSeqPolicy (π.toSeqPolicyAt z) :=
    isValidSeqPolicy_toSeqPolicyAt hValid z
  have hopt_le := ((thm7B_1_adaptive_seq_policy_sufficiency (inst.residualTree U_Z).toCost).2
    (condPriorX z) (hcond_nn z)).1 (π.toSeqPolicyAt z) hseq_val
  refine hopt_le.trans (Finset.sum_le_sum fun x _ ↦ mul_le_mul_of_nonneg_left ?_ (hcond_nn z x))
  rw [toSeqPolicyAt_testedSet_eq, paidComponents_eq_observed_union]
  dsimp [RootedTreeComponentInstance.residualTree,
    RootedTreeComponentInstance.residualWithCondProb, RootedTreeComponentInstance.toCost,
    unionComponentCost, RootedTreeComponentInstance.testComponents,
    RootedTreeComponentInstance.ancestorSet]
  set A := (π.observedTests z x).biUnion fun i ↦
    (ancestorChainList inst.parent inst.depthBound (inst.leafOf i)).toFinset
  have hpt_w : (∑ v ∈ A, if v ∈ U_Z then 0 else inst.weight v) ≤ ∑ v ∈ A, inst.weight v := by
    refine Finset.sum_le_sum fun v _ ↦ ?_
    split_ifs <;> [exact inst.weight_nonneg v; exact le_refl _]
  exact hpt_w.trans (Finset.sum_le_sum_of_subset_of_nonneg Finset.subset_union_right
    fun v _ _ ↦ inst.weight_nonneg v)

/-- Theorem 7B(3c) End-to-End Observable Binding `e(5 + ε)` & `b + e(5 + ε)` Approximation
(Vol. I §4.1 Theorem 7B(3) & Vol. III §G.3(3)):
Given a rooted-tree instance `inst`, binding component set `U_Z` (`b = ∑_{v ∈ U_Z} w_v`), marginal
`probZ`, conditional Bernoulli laws `0 < condProb z i < 1`, and conditional positive-cost HNT
`(5 + ε)`-approximate schedules on each residual tree `(inst.residualWithCondProb U_Z (condProb z)).restrictToPosTests`,
the `Z`-first algorithm policy `algPolicy` is certificate-valid for BOTH mandatory and optional `Z`
and satisfies (with zero scalar antecedents!):
1. **Mandatory binding**: `expectedCost ≤ (Real.exp 1 * (5 + ε)) * OPT_perm_mandatory`;
2. **Optional binding**: `expectedCost ≤ b + (Real.exp 1 * (5 + ε)) * OPT_perm_optional`. -/
theorem thm7B_3_observable_binding_e_five_plus_eps {n : ℕ} {V ZVal : Type*}
    [Fintype V] [DecidableEq V] [Fintype ZVal]
    (inst : RootedTreeComponentInstance n V) (U_Z : Finset V)
    (probZ : ZVal → ℝ) (hpZ_nn : ∀ z, 0 ≤ probZ z) (hpZ_sum : (∑ z : ZVal, probZ z) = 1)
    (condProb : ZVal → Fin n → ℝ)
    (hcond_pos : ∀ z i, 0 < condProb z i)
    (hcond_lt1 : ∀ z i, condProb z i < 1)
    {ε : ℝ} (hε : 0 < ε)
    (hnt : ∀ z : ZVal,
      HarrisNagarajanTanTreeBatchSpec
        ((inst.residualWithCondProb U_Z (condProb z) (hcond_pos z) (hcond_lt1 z)).restrictToPosTests)
        (5 + ε)) :
    let condPriorX (z : ZVal) := bernoulliProductPrior (condProb z)
    let resTree (z : ZVal) :=
      inst.residualWithCondProb U_Z (condProb z) (hcond_pos z) (hcond_lt1 z)
    let algPerm (z : ZVal) : Equiv.Perm (Fin n) :=
      permOfValidBatchSchedule
        (preprocessFreeTestsSchedule_valid (resTree z) (hnt z).schedule_valid)
    let algPolicy : BindingPolicy n ZVal :=
      .obsZ fun z ↦ bindingPolicyOfSeq (seqPolicyOfPerm (algPerm z))
    let b := ∑ v ∈ U_Z, inst.weight v
    IsValidBindingPolicy true algPolicy ∧
    IsValidBindingPolicy false algPolicy ∧
    expectedBindingPolicyCost inst U_Z probZ condPriorX algPolicy ≤
      (Real.exp 1 * (5 + ε)) * OPT_perm_mandatory inst U_Z probZ condPriorX ∧
    expectedBindingPolicyCost inst U_Z probZ condPriorX algPolicy ≤
      b + (Real.exp 1 * (5 + ε)) * OPT_perm_optional inst U_Z probZ condPriorX := by
  intro condPriorX resTree algPerm algPolicy b
  have hcond_nn : ∀ z x, 0 ≤ condPriorX z x := fun z x ↦
    le_of_lt (bernoulliProductPrior_pos (hcond_pos z) (hcond_lt1 z) x)
  have hcond_sum : ∀ z, (∑ x : Fin n → Bool, condPriorX z x) = 1 := fun z ↦
    bernoulliProductPrior_sum_eq_one (condProb z)
  have hval_true : IsValidBindingPolicy true algPolicy := by
    intro z x
    dsimp [algPolicy, BindingPolicy.observedTests, BindingPolicy.observedZ]
    rw [(bindingPolicyOfSeq_observed (seqPolicyOfPerm (algPerm z)) z x).1]
    exact ⟨(seqPolicyOfPerm_valid_and_cost inst.toCost (algPerm z)).1 x, fun _ ↦ rfl⟩
  have hval_false : IsValidBindingPolicy false algPolicy := fun z x ↦
    ⟨(hval_true z x).1, fun h ↦ by cases h⟩
  have hres_cost_eq : ∀ z : ZVal, (resTree z).toCost = (inst.residualTree U_Z).toCost := fun _ ↦ rfl
  let α := Real.exp 1 * (5 + ε)
  have hα_ge1 : 1 ≤ α := by
    have he1 : 1 ≤ Real.exp 1 := le_of_lt (Real.one_lt_exp_iff.mpr zero_lt_one)
    have h5 : 1 ≤ 5 + ε := by linarith
    nlinarith
  have hper_z_approx : ∀ z : ZVal,
      expectedPermCost (inst.residualTree U_Z).toCost (condPriorX z) (algPerm z) ≤
        α * OPT_z inst U_Z condPriorX z := by
    intro z
    have htr := (thm7B_2_rooted_tree_e_five_plus_eps (resTree z) hε (hnt z)).1
    rw [hres_cost_eq z] at htr
    exact htr
  have halg_cost_eq :
      expectedBindingPolicyCost inst U_Z probZ condPriorX algPolicy =
        b + ∑ z : ZVal, probZ z *
          expectedPermCost (inst.residualTree U_Z).toCost (condPriorX z) (algPerm z) := by
    dsimp [expectedBindingPolicyCost]
    have hper_z : ∀ z : ZVal,
        (∑ x : Fin n → Bool, condPriorX z x *
          (∑ v ∈ algPolicy.paidComponents U_Z inst.testComponents z x, inst.weight v)) =
        b + expectedPermCost (inst.residualTree U_Z).toCost (condPriorX z) (algPerm z) := by
      intro z
      have hpt : ∀ x : Fin n → Bool,
          (∑ v ∈ algPolicy.paidComponents U_Z inst.testComponents z x, inst.weight v) =
            b + permOrderCost (inst.residualTree U_Z).toCost (algPerm z) x := by
        intro x
        rw [paidComponents_eq_observed_union]
        have hobsZ : algPolicy.observedZ z x = true := rfl
        have hobsT : algPolicy.observedTests z x = (seqPolicyOfPerm (algPerm z)).testedSet x :=
          (bindingPolicyOfSeq_observed (seqPolicyOfPerm (algPerm z)) z x).1
        rw [hobsZ]
        simp only [↓reduceIte]
        rw [hobsT]
        rw [(thm7B_3_residual_tree_zeroing_decomposition inst U_Z
          inst.prob inst.prob_pos inst.prob_lt_one _).2]
        exact congrArg (b + ·)
          ((seqPolicyOfPerm_valid_and_cost (inst.residualTree U_Z).toCost (algPerm z)).2 x)
      simp_rw [hpt, mul_add, Finset.sum_add_distrib, ← Finset.sum_mul, hcond_sum z, one_mul]
      rfl
    simp_rw [hper_z, mul_add, Finset.sum_add_distrib, ← Finset.sum_mul, hpZ_sum, one_mul]
  have hsum_approx :
      (∑ z : ZVal, probZ z *
        expectedPermCost (inst.residualTree U_Z).toCost (condPriorX z) (algPerm z)) ≤
      α * ∑ z : ZVal, probZ z * OPT_z inst U_Z condPriorX z := by
    rw [Finset.mul_sum]
    refine Finset.sum_le_sum fun z _ ↦ ?_
    calc probZ z * expectedPermCost (inst.residualTree U_Z).toCost (condPriorX z) (algPerm z)
        ≤ probZ z * (α * OPT_z inst U_Z condPriorX z) :=
          mul_le_mul_of_nonneg_left (hper_z_approx z) (hpZ_nn z)
      _ = α * (probZ z * OPT_z inst U_Z condPriorX z) := by ring
  have hb_nonneg : 0 ≤ b := Finset.sum_nonneg fun v _ ↦ inst.weight_nonneg v
  have hb_le : b ≤ α * b := le_mul_of_one_le_left hb_nonneg hα_ge1
  have hmand_eq := thm7B_3_derive_OPT_perm_mandatory inst U_Z probZ hpZ_nn hpZ_sum
    condPriorX hcond_nn hcond_sum
  have hopt_le := thm7B_3_derive_sum_OPT_z_le_OPT_perm_optional inst U_Z probZ hpZ_nn
    condPriorX hcond_nn
  refine ⟨hval_true, hval_false, ?_, ?_⟩
  · rw [halg_cost_eq, hmand_eq]
    dsimp [b] at hb_le ⊢
    linarith
  · rw [halg_cost_eq]
    have hα_pos : 0 ≤ α := by linarith
    have hmul_opt := mul_le_mul_of_nonneg_left hopt_le hα_pos
    linarith

/-! ## Section 4: Counterexamples C46 and C47 (Structural Tightness of Theorem 7B(3)) -/

/-- Counterexample C46 (Vol. I §4.1 & Vol. III §G.3(3)):
On `Fin 3` (`0 = a, 1 = b, 2 = z`), the general set function `C(S) = ⌈|S| / 2⌉` is normalized,
nonnegative, monotone, and subadditive, YET after paying `{2}` (`C({2}) = 1`), its residual cost
`C_{z}(S) = C(S ∪ {2}) - C({2})` satisfies `C_{z}({0}) = 0`, `C_{z}({1}) = 0`, and
`C_{z}({0, 1}) = 1 > 0 + 0`, so subadditivity collapses outside component-union costs! -/
theorem counterexample_C46_general_subadditive_residual_fails :
    let cNat (S : Finset (Fin 3)) : ℕ := (S.card + 1) / 2
    let C : MonotoneSubadditiveCost (Fin 3) := {
      cost := fun S ↦ (cNat S : ℝ)
      cost_empty := by simp [cNat]
      cost_nonneg := fun _ ↦ Nat.cast_nonneg _
      cost_mono := fun {S T} hST ↦ by
        exact_mod_cast Nat.div_le_div_right (Nat.add_le_add_right (Finset.card_le_card hST) 1)
      cost_subadd := fun S T ↦ by
        have hcard : (S ∪ T).card ≤ S.card + T.card := Finset.card_union_le S T
        have hnat : ((S ∪ T).card + 1) / 2 ≤ (S.card + 1) / 2 + (T.card + 1) / 2 := by omega
        exact_mod_cast hnat
    }
    let resCost (S : Finset (Fin 3)) : ℝ := C.cost (S ∪ {2}) - C.cost {2}
    resCost {0} = 0 ∧ resCost {1} = 0 ∧ resCost ({0} ∪ {1}) = 1 ∧
      resCost ({0} ∪ {1}) > resCost {0} + resCost {1} := by
  intro cNat C resCost
  have hc2 : cNat {2} = 1 := by decide
  have hc02 : cNat ({0} ∪ {2}) = 1 := by decide
  have hc12 : cNat ({1} ∪ {2}) = 1 := by decide
  have hc012 : cNat (({0} ∪ {1}) ∪ {2}) = 2 := by decide
  change ((cNat ({0} ∪ {2}) : ℝ) - (cNat {2} : ℝ) = 0) ∧
    ((cNat ({1} ∪ {2}) : ℝ) - (cNat {2} : ℝ) = 0) ∧
    ((cNat (({0} ∪ {1}) ∪ {2}) : ℝ) - (cNat {2} : ℝ) = 1) ∧
    ((cNat (({0} ∪ {1}) ∪ {2}) : ℝ) - (cNat {2} : ℝ) >
      ((cNat ({0} ∪ {2}) : ℝ) - (cNat {2} : ℝ)) + ((cNat ({1} ∪ {2}) : ℝ) - (cNat {2} : ℝ)))
  rw [hc2, hc02, hc12, hc012]
  norm_num

/-- Rooted-tree instance for Counterexample C47 (`n = 1`, `X₁ ~ Bernoulli(1/2)`):
3-vertex star tree `Fin 3` (`0 = root` weight `0`, `1 = u₁` child of `0` weight `1` assigned to
`X₁`, `2 = u_Z` child of `0` weight `M > 0` assigned to `U_Z = {2}`). -/
noncomputable def c47TreeInst (M : ℝ) (hM : 0 < M) : RootedTreeComponentInstance 1 (Fin 3) where
  root := 0
  parent := fun v ↦ if v = 0 then none else some 0
  parent_root := rfl
  parent_ne_root := fun v hv ↦ ⟨0, by simp [hv]⟩
  depthBound := 1
  reaches_root := fun v ↦ by
    by_cases hv : v = 0
    · subst hv; exact ⟨0, by omega, rfl⟩
    · exact ⟨1, le_refl 1, by simp [parentHop, hv]⟩
  leafOf := fun _ ↦ 1
  leaf_terminal := fun _ v ↦ by by_cases hv : v = 0 <;> simp [hv]
  weight := fun v ↦ if v = 0 then 0 else if v = 1 then 1 else M
  weight_nonneg := fun v ↦ by
    split_ifs <;> linarith
  prob := fun _ ↦ 1 / 2
  prob_pos := fun _ ↦ by norm_num
  prob_lt_one := fun _ ↦ by norm_num

/-- Counterexample C47 (Vol. I §4.1 & Vol. III §G.3(3)):
On `c47TreeInst M hM` (`n = 1`, `X₁ ~ Bernoulli(1/2)` needing exclusive component `u₁ = 1` of
weight `1`, independent `Z : ZVal` needing disjoint component `u_Z = 2` of weight `b = M > 0`):
1. **Every** valid optional policy `π : BindingPolicy 1 ZVal` (`IsValidBindingPolicy false π`) must
   test `X₁` (`0 : Fin 1`) before stopping (`π.toSeqPolicyAt z ≠ .stop` and `(0 : Fin 1) ∈ π.observedTests z x`,
   distinguishing `X₁ = true` from `X₁ = false`), and hence has expected cost **`≥ 1`**;
2. Testing `X₁` alone (`directPolicy := .obsX 0 .stop .stop`) is valid and attains cost `1`, so
   **`OPT_perm_optional = 1`**;
3. **Every** valid `Z`-first policy (`π = .obsZ k` with `IsValidBindingPolicy false (.obsZ k)`)
   has expected cost **`≥ M + 1 = b + OPT_perm_optional`** (attained at `M + 1` by `forcedZPolicy`). -/
theorem counterexample_C47_optional_binding_additive_b_tight {ZVal : Type*} [Fintype ZVal]
    (M : ℝ) (hM : 0 < M)
    (probZ : ZVal → ℝ) (hpZ_nn : ∀ z, 0 ≤ probZ z) (hpZ_sum : (∑ z : ZVal, probZ z) = 1) :
    let inst := c47TreeInst M hM
    let U_Z : Finset (Fin 3) := {2}
    let condPriorX (_ : ZVal) := inst.productPrior
    let b := ∑ v ∈ U_Z, inst.weight v
    let directPolicy : BindingPolicy 1 ZVal := .obsX 0 .stop .stop
    let forcedZPolicy : BindingPolicy 1 ZVal := .obsZ (fun _ ↦ .obsX 0 .stop .stop)
    b = M ∧
    (∀ π : BindingPolicy 1 ZVal, IsValidBindingPolicy false π →
      (∀ (z : ZVal) (x : Fin 1 → Bool),
        π.toSeqPolicyAt z ≠ .stop ∧ (0 : Fin 1) ∈ π.observedTests z x) ∧
      1 ≤ expectedBindingPolicyCost inst U_Z probZ condPriorX π) ∧
    IsValidBindingPolicy false directPolicy ∧
    expectedBindingPolicyCost inst U_Z probZ condPriorX directPolicy = 1 ∧
    OPT_perm_optional inst U_Z probZ condPriorX = 1 ∧
    (∀ k : ZVal → BindingPolicy 1 ZVal, IsValidBindingPolicy false (.obsZ k) →
      M + 1 ≤ expectedBindingPolicyCost inst U_Z probZ condPriorX (.obsZ k)) ∧
    IsValidBindingPolicy true forcedZPolicy ∧
    expectedBindingPolicyCost inst U_Z probZ condPriorX forcedZPolicy = M + 1 ∧
    M + 1 = b + OPT_perm_optional inst U_Z probZ condPriorX := by
  intro inst U_Z condPriorX b directPolicy forcedZPolicy
  have hb_eq : b = M := by
    dsimp [b, U_Z, inst, c47TreeInst]
    simp
  have h1_in_test : (1 : Fin 3) ∈ inst.testComponents 0 :=
    (inst.self_and_root_mem_ancestorSet 1).1
  have htest0_eq : inst.testComponents 0 = {1, 0} := by
    dsimp [inst, c47TreeInst, RootedTreeComponentInstance.testComponents,
      RootedTreeComponentInstance.ancestorSet, ancestorChainList]
    decide
  have hprior_nn : ∀ x : Fin 1 → Bool, 0 ≤ inst.productPrior x := fun x ↦
    le_of_lt (bernoulliProductPrior_pos inst.prob_pos inst.prob_lt_one x)
  have hprior_sum : (∑ x : Fin 1 → Bool, inst.productPrior x) = 1 :=
    bernoulliProductPrior_sum_eq_one inst.prob
  -- Every valid optional policy must test `0 : Fin 1` on every `(z, x)`
  have hmust_test0 : ∀ (π : BindingPolicy 1 ZVal), IsValidBindingPolicy false π →
      ∀ (z : ZVal) (x : Fin 1 → Bool),
        π.toSeqPolicyAt z ≠ .stop ∧ (0 : Fin 1) ∈ π.observedTests z x := by
    intro π hValid z x
    have hmem0 : (0 : Fin 1) ∈ π.observedTests z x := by
      rcases (hValid z x).1 with ⟨i, hi, _⟩ | hall
      · rwa [Subsingleton.elim i 0] at hi
      · rw [hall]; exact Finset.mem_univ 0
    have hne_stop : π.toSeqPolicyAt z ≠ .stop := by
      intro hst
      have hset := toSeqPolicyAt_testedSet_eq z x π
      rw [hst] at hset
      dsimp [SeqTestPolicy.testedSet] at hset
      rw [← hset] at hmem0
      simp at hmem0
    exact ⟨hne_stop, hmem0⟩
  have hopt_lb : ∀ (π : BindingPolicy 1 ZVal), IsValidBindingPolicy false π →
      1 ≤ expectedBindingPolicyCost inst U_Z probZ condPriorX π := by
    intro π hValid
    have hpath_ge1 : ∀ (z : ZVal) (x : Fin 1 → Bool),
        1 ≤ ∑ v ∈ π.paidComponents U_Z inst.testComponents z x, inst.weight v := by
      intro z x
      have hmem0 := (hmust_test0 π hValid z x).2
      have h1_paid : (1 : Fin 3) ∈ π.paidComponents U_Z inst.testComponents z x := by
        rw [paidComponents_eq_observed_union]
        exact Finset.mem_union_right _ (Finset.mem_biUnion.mpr ⟨0, hmem0, h1_in_test⟩)
      have hw1 : inst.weight 1 = 1 := by simp [inst, c47TreeInst]
      rw [← hw1]
      exact Finset.single_le_sum (fun v _ ↦ inst.weight_nonneg v) h1_paid
    have hsum_x : ∀ z : ZVal,
        1 ≤ ∑ x : Fin 1 → Bool, condPriorX z x *
          (∑ v ∈ π.paidComponents U_Z inst.testComponents z x, inst.weight v) := fun z ↦ by
      calc (1 : ℝ) = ∑ x : Fin 1 → Bool, condPriorX z x * 1 := by
            simp_rw [mul_one]; exact hprior_sum.symm
        _ ≤ ∑ x : Fin 1 → Bool, condPriorX z x *
              (∑ v ∈ π.paidComponents U_Z inst.testComponents z x, inst.weight v) :=
            Finset.sum_le_sum fun x _ ↦ mul_le_mul_of_nonneg_left (hpath_ge1 z x) (hprior_nn x)
    calc (1 : ℝ) = ∑ z : ZVal, probZ z * 1 := by simp_rw [mul_one]; exact hpZ_sum.symm
      _ ≤ expectedBindingPolicyCost inst U_Z probZ condPriorX π :=
          Finset.sum_le_sum fun z _ ↦ mul_le_mul_of_nonneg_left (hsum_x z) (hpZ_nn z)
  have hdirect_valid : IsValidBindingPolicy false directPolicy := by
    intro _ x
    refine ⟨Or.inr ?_, fun h ↦ by cases h⟩
    dsimp [directPolicy, BindingPolicy.observedTests]
    split_ifs <;> (ext i; simp [Subsingleton.elim i 0])
  have hdirect_cost : expectedBindingPolicyCost inst U_Z probZ condPriorX directPolicy = 1 := by
    have hpath1 : ∀ (z : ZVal) (x : Fin 1 → Bool),
        (∑ v ∈ directPolicy.paidComponents U_Z inst.testComponents z x, inst.weight v) = 1 := by
      intro _ x
      dsimp [directPolicy, BindingPolicy.paidComponents]
      have hpaid : inst.testComponents 0 ∪ (if x 0 then ∅ else ∅) = {1, 0} := by
        split_ifs <;> simp [htest0_eq]
      rw [hpaid, Finset.sum_pair (by decide : (1 : Fin 3) ≠ 0)]
      simp [inst, c47TreeInst]
    dsimp [expectedBindingPolicyCost]
    simp only [condPriorX, hpath1, mul_one, hprior_sum, hpZ_sum]
  have hOPT_optional_eq : OPT_perm_optional inst U_Z probZ condPriorX = 1 := by
    let S_opt : Set ℝ := {c : ℝ | ∃ π : BindingPolicy 1 ZVal,
      IsValidBindingPolicy false π ∧ expectedBindingPolicyCost inst U_Z probZ condPriorX π = c}
    have hmem1 : (1 : ℝ) ∈ S_opt := ⟨directPolicy, hdirect_valid, hdirect_cost⟩
    have hlb1 : ∀ c ∈ S_opt, (1 : ℝ) ≤ c := by rintro c ⟨π, hV, rfl⟩; exact hopt_lb π hV
    exact le_antisymm (csInf_le ⟨1, hlb1⟩ hmem1) (le_csInf ⟨1, hmem1⟩ hlb1)
  have hZfirst_lb : ∀ k : ZVal → BindingPolicy 1 ZVal,
      IsValidBindingPolicy false (.obsZ k) →
      M + 1 ≤ expectedBindingPolicyCost inst U_Z probZ condPriorX (.obsZ k) := by
    intro k hValid
    have hpath_ge : ∀ (z : ZVal) (x : Fin 1 → Bool),
        M + 1 ≤ ∑ v ∈ (BindingPolicy.obsZ k).paidComponents U_Z inst.testComponents z x,
          inst.weight v := by
      intro z x
      have hmem0 := (hmust_test0 (.obsZ k) hValid z x).2
      have hsub21 : ({2, 1} : Finset (Fin 3)) ⊆
          (BindingPolicy.obsZ k).paidComponents U_Z inst.testComponents z x := by
        rw [paidComponents_eq_observed_union]
        have hobsZ : (BindingPolicy.obsZ k).observedZ z x = true := rfl
        rw [hobsZ]
        simp only [↓reduceIte]
        intro v hv
        rcases Finset.mem_insert.mp hv with rfl | hv1
        · exact Finset.mem_union_left _ (by simp [U_Z])
        · rw [Finset.mem_singleton.mp hv1]
          exact Finset.mem_union_right _ (Finset.mem_biUnion.mpr ⟨0, hmem0, h1_in_test⟩)
      have hsum21 : (∑ v ∈ ({2, 1} : Finset (Fin 3)), inst.weight v) = M + 1 := by
        rw [Finset.sum_pair (by decide : (2 : Fin 3) ≠ 1)]
        simp [inst, c47TreeInst]
      rw [← hsum21]
      exact Finset.sum_le_sum_of_subset_of_nonneg hsub21 fun v _ _ ↦ inst.weight_nonneg v
    have hsum_x : ∀ z : ZVal,
        M + 1 ≤ ∑ x : Fin 1 → Bool, condPriorX z x *
          (∑ v ∈ (BindingPolicy.obsZ k).paidComponents U_Z inst.testComponents z x, inst.weight v) :=
      fun z ↦ by
        calc M + 1 = ∑ x : Fin 1 → Bool, condPriorX z x * (M + 1) := by
              rw [← Finset.sum_mul, hprior_sum, one_mul]
          _ ≤ _ := Finset.sum_le_sum fun x _ ↦ mul_le_mul_of_nonneg_left (hpath_ge z x) (hprior_nn x)
    calc M + 1 = ∑ z : ZVal, probZ z * (M + 1) := by rw [← Finset.sum_mul, hpZ_sum, one_mul]
      _ ≤ expectedBindingPolicyCost inst U_Z probZ condPriorX (.obsZ k) :=
          Finset.sum_le_sum fun z _ ↦ mul_le_mul_of_nonneg_left (hsum_x z) (hpZ_nn z)
  have hforced_valid : IsValidBindingPolicy true forcedZPolicy := by
    intro _ x
    refine ⟨Or.inr ?_, fun _ ↦ rfl⟩
    dsimp [forcedZPolicy, BindingPolicy.observedTests]
    split_ifs <;> (ext i; simp [Subsingleton.elim i 0])
  have hforced_cost : expectedBindingPolicyCost inst U_Z probZ condPriorX forcedZPolicy = M + 1 := by
    have hpathM1 : ∀ (z : ZVal) (x : Fin 1 → Bool),
        (∑ v ∈ forcedZPolicy.paidComponents U_Z inst.testComponents z x, inst.weight v) = M + 1 := by
      intro z x
      have hpaid : forcedZPolicy.paidComponents U_Z inst.testComponents z x = {2, 1, 0} := by
        dsimp [forcedZPolicy, BindingPolicy.paidComponents, U_Z]
        split_ifs <;> simp [htest0_eq]
      rw [hpaid]
      have h2_not : (2 : Fin 3) ∉ ({1, 0} : Finset (Fin 3)) := by decide
      rw [Finset.sum_insert h2_not, Finset.sum_pair (by decide : (1 : Fin 3) ≠ 0)]
      simp [inst, c47TreeInst]
    dsimp [expectedBindingPolicyCost]
    simp only [condPriorX, hpathM1, ← Finset.sum_mul, hprior_sum, hpZ_sum, one_mul]
  exact ⟨hb_eq, fun π hV ↦ ⟨hmust_test0 π hV, hopt_lb π hV⟩,
    hdirect_valid, hdirect_cost, hOPT_optional_eq, hZfirst_lb,
    hforced_valid, hforced_cost, by rw [hb_eq, hOPT_optional_eq]⟩

end AlayaFormal.Sequential
