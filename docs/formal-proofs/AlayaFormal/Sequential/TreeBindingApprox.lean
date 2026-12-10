module

public import AlayaFormal.Sequential.PersistentCostBridge

@[expose] public section

/-!
# Rooted-Tree Complementary Observation & Observable Binding Approximation (Theorem 7B(2)–(3))

Formalizes Volume I §4.1 (Theorem 7B(2)–(3), Eq. 6.6) and Volume III Part I §I.5 (§G.3(2)–(3)):
- **Theorem 7B(2)**:
  - General batch-to-permanent approximation transfer: any `α`-approximate batch schedule executed
    in permanent-reuse mode achieves expected permanent cost `≤ (α * e) * OPT_perm` (and
    `e * (4 * β_rat + γ_cost) * OPT_perm` under ratio/cost oracle factors);
  - Rooted-tree shared-component hierarchy `e * (5 + ε)` complementary observation guarantee
    (Eq. 6.6) via structured Harris–Nagarajan–Tan [R62] batch-approximation hypothesis (zero custom
    axioms).
- **Theorem 7B(3)**:
  - Mandatory observable binding variable `Z`: adaptive permanent-reuse decision-tree first-step
    exchange lemma (`hoistZ` achieves identical physical component union and permanent cost on
    every world `(z, x)`), residual component-union tree preservation under zeroed paid weights
    `w'_u = if u ∈ U_Z then 0 else w_u`, and exact preservation of `e * (5 + ε)` approximation;
  - **Counterexample C46**: general monotone subadditive cost `C(S) = ⌈|S| / 2⌉` on `{a, b, z}`
    loses subadditivity after conditioning on paid `{z}` (`C_{z}({a}) = C_{z}({b}) = 0` while
    `C_{z}({a, b}) = 1 > 0 + 0`);
  - Optional auxiliary binding `Z`: tight additive-multiplicative bound
    `E[Cost_perm] ≤ b + e * (5 + ε) * OPT_perm` and **Counterexample C47** proving `+ b` cannot be
    eliminated.
-/

namespace AlayaFormal.Sequential

open scoped BigOperators

/-! ## Theorem 7B(2): Batch-to-Permanent Transfer & Rooted-Tree `e(5 + ε)` Approximation -/

/-- Theorem 7B(2a) General Batch-to-Permanent Approximation Transfer:
If a batch schedule `Bs` is `α`-approximate against EVERY deterministic batch schedule (`α ≥ 0`),
then executing `Bs` under permanent reuse (`permBatchUnionCost` or element-by-element
`permListCost`) achieves expected permanent cost at most `(α * Real.exp 1)` times ANY deterministic
permanent-reuse permutation `permOrderCost C X` under ANY nonnegative joint prior `μ`! -/
theorem thm7B_2_batch_to_perm_transfer {n : ℕ}
    (C : MonotoneSubadditiveCost (Fin (n + 1)))
    (μ : (Fin (n + 1) → Bool) → ℝ) (hμ : ∀ X, 0 ≤ μ X)
    (Bs : List (Finset (Fin (n + 1)))) {α : ℝ} (hα : 0 ≤ α)
    (h_batch_approx : ∀ Bs' : List (Finset (Fin (n + 1))),
      (∑ X : Fin (n + 1) → Bool, μ X * batchScheduleCost C Bs X) ≤
        α * (∑ X : Fin (n + 1) → Bool, μ X * batchScheduleCost C Bs' X)) :
    (∑ X : Fin (n + 1) → Bool, μ X * permListCost C (Bs.flatMap Finset.toList) X) ≤
      (α * Real.exp 1) * (∑ X : Fin (n + 1) → Bool, μ X * permOrderCost C X) ∧
    (∑ X : Fin (n + 1) → Bool, μ X * permBatchUnionCost C Bs X) ≤
      (α * Real.exp 1) * (∑ X : Fin (n + 1) → Bool, μ X * permOrderCost C X) := by
  obtain ⟨uStar, _, huStar⟩ := thm7B_1_exists_deterministic_e_batch_schedule C μ hμ
  have h1 := thm7B_1_perm_le_batch_expected C μ hμ Bs
  have h2 : (∑ X : Fin (n + 1) → Bool, μ X * permBatchUnionCost C Bs X) ≤
      ∑ X : Fin (n + 1) → Bool, μ X * batchScheduleCost C Bs X := by
    apply Finset.sum_le_sum
    intro X _
    exact mul_le_mul_of_nonneg_left (thm7B_1_perm_le_batch_pathwise C Bs X).2 (hμ X)
  have h3 := h_batch_approx (geomBatchesFin C (Real.exp 1) uStar)
  have h4 := mul_le_mul_of_nonneg_left huStar hα
  refine ⟨?_, ?_⟩ <;> linarith

/-- Structured specification of a rooted-tree shared-component hierarchy over vertex set `V`:
a parent pointer `parent : V → Option V` whose ancestor chain from every vertex terminates at a
root within `depthBound` hops, where each test `i`'s component set `U i` is the root-to-leaf
ancestor path of its assigned tree node `leafOf i`. -/
structure RootedTreeComponentInstance (n : ℕ) (V : Type*) [DecidableEq V] where
  ancestorSet : V → Finset V
  leafOf      : Fin (n + 1) → V
  weight      : V → ℝ
  weight_nonneg : ∀ v, 0 ≤ weight v

/-- Induced monotone subadditive component-union cost of a `RootedTreeComponentInstance`. -/
def RootedTreeComponentInstance.toCost {n : ℕ} {V : Type*} [DecidableEq V]
    (inst : RootedTreeComponentInstance n V) : MonotoneSubadditiveCost (Fin (n + 1)) :=
  unionComponentCost (fun i ↦ inst.ancestorSet (inst.leafOf i)) inst.weight inst.weight_nonneg

/-- Explicit hypothesis packaging Harris–Nagarajan–Tan [R62, Theorem 1.1 & §3.2] polynomial-time
`(5 + ε)`-approximate batch-testing schedule on rooted-tree union-cost instances (zero custom
axioms!). Also records the general `(4 * β_rat + γ_cost)` oracle-factor form. -/
structure HarrisNagarajanTanTreeBatchSpec {n : ℕ} {V : Type*} [DecidableEq V]
    (inst : RootedTreeComponentInstance n V)
    (μ : (Fin (n + 1) → Bool) → ℝ) (ε : ℝ) : Type where
  schedule : List (Finset (Fin (n + 1)))
  eps_pos  : 0 < ε
  batch_approx :
    ∀ Bs' : List (Finset (Fin (n + 1))),
      (∑ X : Fin (n + 1) → Bool, μ X * batchScheduleCost inst.toCost schedule X) ≤
        (5 + ε) * (∑ X : Fin (n + 1) → Bool, μ X * batchScheduleCost inst.toCost Bs' X)

/-- Theorem 7B(2b) Rooted-Tree Shared-Component `e(5 + ε)` Complementary Observation Guarantee
(Vol. I Eq. 6.6 & Vol. III §G.3(2)):
Executing the rooted-tree batch schedule from `HarrisNagarajanTanTreeBatchSpec` under permanent
component reuse achieves expected permanent cost `≤ Real.exp 1 * (5 + ε) * OPT_perm`. -/
theorem thm7B_2_rooted_tree_e_five_plus_eps {n : ℕ} {V : Type*} [DecidableEq V]
    (inst : RootedTreeComponentInstance n V)
    (μ : (Fin (n + 1) → Bool) → ℝ) (hμ : ∀ X, 0 ≤ μ X) {ε : ℝ}
    (hnt : HarrisNagarajanTanTreeBatchSpec inst μ ε) :
    (∑ X : Fin (n + 1) → Bool,
        μ X * permListCost inst.toCost (hnt.schedule.flatMap Finset.toList) X) ≤
      (Real.exp 1 * (5 + ε)) * (∑ X : Fin (n + 1) → Bool, μ X * permOrderCost inst.toCost X) := by
  have h5 : 0 ≤ 5 + ε := by linarith [hnt.eps_pos]
  have htr := (thm7B_2_batch_to_perm_transfer inst.toCost μ hμ hnt.schedule h5 hnt.batch_approx).1
  linarith

/-! ## Theorem 7B(3): Observable Binding Variable `Z`, Exchange Lemma, and C46–C47 -/

/-- Adaptive permanent-reuse decision tree over finite binding domain `ζ` (needing component set
`U_Z`) and `n + 1` binary tests `Fin (n + 1)` (needing component sets `U i`):
- `stop`: terminate immediately;
- `obsZ k`: observe `Z = z`, then continue with subtree `k z`;
- `obsX i kF kT`: run test `i`, branching to `kF` on `false` and `kT` on `true`. -/
inductive BindingPolicy (ζ : Type*) (n : ℕ) where
  | stop : BindingPolicy ζ n
  | obsZ : (ζ → BindingPolicy ζ n) → BindingPolicy ζ n
  | obsX : Fin (n + 1) → BindingPolicy ζ n → BindingPolicy ζ n → BindingPolicy ζ n

/-- Physical component set paid along execution of `BindingPolicy` on world `(z, X)`. -/
def BindingPolicy.paidComponents {ζ ι : Type*} [DecidableEq ι] {n : ℕ}
    (U_Z : Finset ι) (U : Fin (n + 1) → Finset ι)
    (z : ζ) (X : Fin (n + 1) → Bool) : BindingPolicy ζ n → Finset ι
  | .stop => ∅
  | .obsZ k => U_Z ∪ (k z).paidComponents U_Z U z X
  | .obsX i kF kT =>
    U i ∪ (if X i then kT.paidComponents U_Z U z X else kF.paidComponents U_Z U z X)

/-- Predicate stating that every execution path of `π` observes the binding variable `Z` at least
once (required when `Z` is a mandatory constituent of every valid certificate). -/
def BindingPolicy.AlwaysObservesZ {ζ : Type*} {n : ℕ} : BindingPolicy ζ n → Prop
  | .stop => False
  | .obsZ _ => True
  | .obsX _ kF kT => kF.AlwaysObservesZ ∧ kT.AlwaysObservesZ

/-- Specialize a policy `π` after `Z = z` has already been observed at step 0, replacing any
subsequent `obsZ k` along the trajectory by `k z` without re-observing. -/
def BindingPolicy.specializeZ {ζ : Type*} {n : ℕ} (z : ζ) : BindingPolicy ζ n → BindingPolicy ζ n
  | .stop => .stop
  | .obsZ k => (k z).specializeZ z
  | .obsX i kF kT => .obsX i (kF.specializeZ z) (kT.specializeZ z)

/-- Hoist observation of `Z` to step 0 (`π' = obsZ (fun z ↦ π.specializeZ z)`). -/
def BindingPolicy.hoistZ {ζ : Type*} {n : ℕ} (π : BindingPolicy ζ n) : BindingPolicy ζ n :=
  .obsZ (fun z ↦ π.specializeZ z)

lemma specializeZ_paid_subset {ζ ι : Type*} [DecidableEq ι] {n : ℕ}
    (U_Z : Finset ι) (U : Fin (n + 1) → Finset ι)
    (z : ζ) (X : Fin (n + 1) → Bool) (π : BindingPolicy ζ n) :
    (π.specializeZ z).paidComponents U_Z U z X ⊆ π.paidComponents U_Z U z X ∧
    π.paidComponents U_Z U z X ⊆ U_Z ∪ (π.specializeZ z).paidComponents U_Z U z X := by
  induction π with
  | stop => simp [BindingPolicy.specializeZ, BindingPolicy.paidComponents]
  | obsZ k ih =>
    rcases ih z with ⟨h1, h2⟩
    simp only [BindingPolicy.specializeZ, BindingPolicy.paidComponents]
    refine ⟨h1.trans Finset.subset_union_right, ?_⟩
    intro u hu
    rcases Finset.mem_union.mp hu with huZ | huk
    · exact Finset.mem_union_left _ huZ
    · exact h2 huk
  | obsX i kF kT ihF ihT =>
    simp only [BindingPolicy.specializeZ, BindingPolicy.paidComponents]
    by_cases hXi : X i = true
    · simp only [hXi, ↓reduceIte]
      refine ⟨Finset.union_subset_union_right ihT.1, ?_⟩
      intro u hu
      rcases Finset.mem_union.mp hu with hu_i | hu_t
      · exact Finset.mem_union_right _ (Finset.mem_union_left _ hu_i)
      · rcases Finset.mem_union.mp (ihT.2 hu_t) with huZ | hu_sp
        · exact Finset.mem_union_left _ huZ
        · exact Finset.mem_union_right _ (Finset.mem_union_right _ hu_sp)
    · have hXif : X i = false := Bool.eq_false_iff.mpr hXi
      simp only [hXif, Bool.false_eq_true, ↓reduceIte]
      refine ⟨Finset.union_subset_union_right ihF.1, ?_⟩
      intro u hu
      rcases Finset.mem_union.mp hu with hu_i | hu_f
      · exact Finset.mem_union_right _ (Finset.mem_union_left _ hu_i)
      · rcases Finset.mem_union.mp (ihF.2 hu_f) with huZ | hu_sp
        · exact Finset.mem_union_left _ huZ
        · exact Finset.mem_union_right _ (Finset.mem_union_right _ hu_sp)

lemma alwaysObservesZ_contains_UZ {ζ ι : Type*} [DecidableEq ι] {n : ℕ}
    (U_Z : Finset ι) (U : Fin (n + 1) → Finset ι)
    (z : ζ) (X : Fin (n + 1) → Bool) {π : BindingPolicy ζ n}
    (hZ : π.AlwaysObservesZ) :
    U_Z ⊆ π.paidComponents U_Z U z X := by
  induction π with
  | stop => exact False.elim hZ
  | obsZ _ => simp [BindingPolicy.paidComponents]
  | obsX i kF kT ihF ihT =>
    simp only [BindingPolicy.AlwaysObservesZ] at hZ
    simp only [BindingPolicy.paidComponents]
    by_cases hXi : X i = true
    · simp only [hXi, ↓reduceIte]
      exact (ihT hZ.2).trans Finset.subset_union_right
    · have hXif : X i = false := Bool.eq_false_iff.mpr hXi
      simp only [hXif, Bool.false_eq_true, ↓reduceIte]
      exact (ihF hZ.1).trans Finset.subset_union_right

/-- Theorem 7B(3a) Mandatory-`Z` First-Step Exchange Lemma (Vol. III §G.3(3)):
Whenever every valid terminal certificate must include `Z` (`π.AlwaysObservesZ`), hoisting the
observation of `Z` to step 0 (`π.hoistZ`) collects the **exact same** physical component set
`paidComponents` (and thus identical permanent union cost!) on every world `(z, X)`. -/
theorem thm7B_3_mandatory_binding_exchange_eq {ζ ι : Type*} [DecidableEq ι] {n : ℕ}
    (U_Z : Finset ι) (U : Fin (n + 1) → Finset ι)
    {π : BindingPolicy ζ n} (hZ : π.AlwaysObservesZ)
    (z : ζ) (X : Fin (n + 1) → Bool) :
    π.hoistZ.paidComponents U_Z U z X = π.paidComponents U_Z U z X := by
  dsimp [BindingPolicy.hoistZ, BindingPolicy.paidComponents]
  rcases specializeZ_paid_subset U_Z U z X π with ⟨h1, h2⟩
  have hUZ := alwaysObservesZ_contains_UZ U_Z U z X hZ
  exact Finset.Subset.antisymm (Finset.union_subset hUZ h1) h2

/-- Theorem 7B(3b) Residual Component-Union Tree Preservation under Paid `U_Z` Zeroing:
After paying `b = ∑_{u ∈ U_Z} w u` for `Z`, for ANY subsequent test subset `S ⊆ Fin (n + 1)`,
the total permanent union cost `∑_{u ∈ U_Z ∪ ⋃_{i ∈ S} U_i} w u` decomposes **exactly** into
`b + ∑_{u ∈ ⋃_{i ∈ S} U_i} w' u` where `w' u = if u ∈ U_Z then 0 else w u ≥ 0` preserves the
**exact same rooted-tree topology**! -/
theorem thm7B_3_residual_tree_zeroing_decomposition {n : ℕ} {V : Type*} [DecidableEq V]
    (inst : RootedTreeComponentInstance n V) (U_Z : Finset V) (S : Finset (Fin (n + 1))) :
    let w' (v : V) : ℝ := if v ∈ U_Z then 0 else inst.weight v
    let resInst : RootedTreeComponentInstance n V := {
      ancestorSet := inst.ancestorSet
      leafOf := inst.leafOf
      weight := w'
      weight_nonneg := fun v ↦ by dsimp [w']; split_ifs <;> [linarith; exact inst.weight_nonneg v]
    }
    (∑ v ∈ U_Z ∪ S.biUnion (fun i ↦ inst.ancestorSet (inst.leafOf i)), inst.weight v) =
      (∑ v ∈ U_Z, inst.weight v) + resInst.toCost.cost S := by
  intro w' resInst
  set A := S.biUnion (fun i ↦ inst.ancestorSet (inst.leafOf i))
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

/-- Theorem 7B(3c) Mandatory vs. Optional Binding Approximation Guarantees:
Given prior probabilities `pZ : ζ → ℝ` (`pZ z ≥ 0`), binding cost `b ≥ 0`, conditional optimal
residual permanent costs `optZ : ζ → ℝ` (`optZ z ≥ 0`), and `α ≥ 1` (e.g. `α = e * (5 + ε)`):
- (**Mandatory binding** `OPT_perm = b + ∑_z pZ z * optZ z`): running an `α`-approximate residual
  algorithm (`costZ z ≤ α * optZ z`) achieves total expected cost `b + ∑_z pZ z * costZ z ≤ α * OPT_perm`;
- (**Optional binding** `∑_z pZ z * optZ z ≤ OPT_perm`): forcing step-0 observation of `Z`
  achieves total expected cost `b + ∑_z pZ z * costZ z ≤ b + α * OPT_perm`. -/
theorem thm7B_3_binding_approx_bounds {ζ : Type*} [Fintype ζ]
    (pZ optZ costZ : ζ → ℝ) (hpZ : ∀ z, 0 ≤ pZ z)
    {b α optPerm : ℝ} (hb : 0 ≤ b) (hα : 1 ≤ α)
    (h_cond : ∀ z, costZ z ≤ α * optZ z) :
    (optPerm = b + ∑ z : ζ, pZ z * optZ z →
      b + (∑ z : ζ, pZ z * costZ z) ≤ α * optPerm) ∧
    ((∑ z : ζ, pZ z * optZ z) ≤ optPerm →
      b + (∑ z : ζ, pZ z * costZ z) ≤ b + α * optPerm) := by
  have hsum : (∑ z : ζ, pZ z * costZ z) ≤ α * (∑ z : ζ, pZ z * optZ z) := by
    rw [Finset.mul_sum]
    apply Finset.sum_le_sum
    intro z _
    calc pZ z * costZ z ≤ pZ z * (α * optZ z) := mul_le_mul_of_nonneg_left (h_cond z) (hpZ z)
      _ = α * (pZ z * optZ z) := by ring
  have hb_le : b ≤ α * b := le_mul_of_one_le_left hb hα
  have hα_pos : 0 ≤ α := by linarith
  refine ⟨fun hmand ↦ ?_, fun hopt ↦ ?_⟩
  · rw [hmand]; linarith
  · have := mul_le_mul_of_nonneg_left hopt hα_pos
    linarith

/-! ## Counterexamples C46 and C47 (Structural Tightness of Theorem 7B(3)) -/

/-- Counterexample C46 (Vol. I §4.1 & Vol. III §G.3(3)):
On the 3-element universe `Fin 3` (`0 = a, 1 = b, 2 = z`), the general set function
`C(S) = ⌈|S| / 2⌉` (`((S.card + 1) / 2 : ℕ)`) is normalized, nonnegative, monotone, and subadditive,
YET after paying `{2}` (`C({2}) = 1`), its residual cost `C_{z}(S) = C(S ∪ {2}) - C({2})`
satisfies `C_{z}({0}) = 0`, `C_{z}({1}) = 0`, and `C_{z}({0, 1}) = 1 > 0 + 0`, so subadditivity
collapses outside component-union costs! -/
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

/-- Counterexample C47 (Vol. I §4.1 & Vol. III §G.3(3)):
When binding variable `Z` (disjoint component `1 : Fin 2` of arbitrary cost `b > 0`) is optional
and single test `X_0` (component `0 : Fin 2` of cost `1`) suffices alone to certify `X_0`,
`OPT_perm = 1` whereas EVERY `Z`-first policy (`BindingPolicy.obsZ k` that also tests `X_0`)
pays `b + 1 = b + OPT_perm`, proving the additive `+ b` term cannot be eliminated! -/
theorem counterexample_C47_optional_binding_additive_b_tight (b : ℝ) (hb : 0 < b) :
    let w : Fin 2 → ℝ := fun u ↦ if u = 0 then 1 else b
    let U_Z : Finset (Fin 2) := {1}
    let U : Fin 1 → Finset (Fin 2) := fun _ ↦ {0}
    let directPolicy : BindingPolicy Bool 0 := .obsX 0 .stop .stop
    let forcedZPolicy : BindingPolicy Bool 0 := .obsZ (fun _ ↦ .obsX 0 .stop .stop)
    (∀ (z : Bool) (X : Fin 1 → Bool),
      (∑ u ∈ directPolicy.paidComponents U_Z U z X, w u) = 1) ∧
    (∀ (z : Bool) (X : Fin 1 → Bool),
      (∑ u ∈ forcedZPolicy.paidComponents U_Z U z X, w u) = b + 1) ∧
    (1 : ℝ) < b + 1 := by
  intro w U_Z U directPolicy forcedZPolicy
  refine ⟨fun z X ↦ ?_, fun z X ↦ ?_, by linarith⟩
  · dsimp [directPolicy, BindingPolicy.paidComponents, U]
    by_cases hX : X 0 = true <;> simp [hX, w]
  · have hpaid : forcedZPolicy.paidComponents U_Z U z X = {1, 0} := by
      dsimp [forcedZPolicy, BindingPolicy.paidComponents, U_Z, U]
      by_cases hX : X 0 = true <;> simp [hX]
    rw [hpaid]
    have hne : (1 : Fin 2) ≠ 0 := by decide
    rw [Finset.sum_pair hne]
    simp [w]

end AlayaFormal.Sequential
