module

public import Mathlib.Basic.Real.Basic
public import Mathlib.Data.Finset.Basic
public import Mathlib.Data.Finset.Card
public import Mathlib.Data.Finset.Lattice.Fold
public import Mathlib.Data.Fintype.Basic
public import Mathlib.Data.Fintype.BigOperators
public import Mathlib.Data.Fintype.Card
public import Mathlib.Data.Fintype.Pi
public import Mathlib.Data.Fintype.Prod
public import Mathlib.Data.Fintype.Sigma
public import Mathlib.Data.Fintype.Powerset
public import Mathlib.Data.Matrix.Basic
public import Mathlib.Algebra.BigOperators.Group.Finset.Basic
public import Mathlib.Algebra.BigOperators.Ring.Finset
public import Mathlib.Algebra.Order.BigOperators.Group.Finset
public import Mathlib.LinearAlgebra.Dimension.Constructions
public import Mathlib.LinearAlgebra.Dimension.Free
public import Mathlib.LinearAlgebra.FiniteDimensional.Lemmas
public import Mathlib.LinearAlgebra.Matrix.Rank
public import Mathlib.LinearAlgebra.Matrix.ToLin
public import Mathlib.Tactic.Linarith
public import Mathlib.Tactic.Ring
public import Mathlib.Tactic.FieldSimp
public import Mathlib.Tactic.NormNum
public import Mathlib.Tactic.Positivity

@[expose] public section

/-!
# Memory–Decision Pullback Duality, Linear Predictive Closure, and Local Scope Dimension

Formalizes Volume I §3.3 (**Theorem 2D(1)–(3)**, Eqs. 4.1h–4.1k), Volume III Part I §C.5
complete proofs, and Volume IV Counterexamples **C57, C58, C59, C61**:

Scope: Theorem 2D(1)'s Jensen equality characterization uses finite-discrete history
laws (`[Fintype H]`), parallel to Corollary 2a in `LeftQuotient.lean`.
Theorems 2D(2)–(3) establish exact algebraic span, linear independence, the exact
dimension `∑ J ∈ C^↓, ∏ i ∈ J, (|D_i| - 1)`, and matrix pullback closure.
The sparse compiler bound `O(m r_C poly(d,k,h) q^{k+h})` and the ordered-product
tree runtime bounds remain manuscript-level algorithmic analyses.

- **Theorem 2D(1) & Counterexample C57 (Eq. 4.1h)**:
  Scalar optimal value inequivalence across two states with identical `V*(s; u) = V*(t; u)` for all
  terminal utilities `u` yet minimax merged regret `≥ 1/2` (`= 1` deterministic), fixed-task
  common-argmax mergeability on `(1, 0)` vs `(1, 1/2)`, Jensen compression decision loss `Δ(φ) ≥ 0`
  with exact zero-loss `↔` common fiber-optimal action characterization, and pure-observation
  `VOI ≥ 0`.
- **Theorem 2D(2) & Counterexamples C61, C58 (Eq. 4.1i)**:
  Linear predictive test closure `K e * B = B * M e`, recursive observation probability
  `q_e = (z_t ᵥ* M e) ⬝ᵥ c₁`, normalized posterior coordinate update, multi-step word readout,
  inductive finite adaptive policy-tree value sufficiency `V^π(p_t) = z_t ⬝ᵥ c_π`, exogenous
  slot deletion (`1/2`) vs endogenous adaptive action retention (`1`, C61), and `d`-parameter
  product posterior closure vs `2^d ≤ r` linear predictive factorization rank lower bound (C58).
- **Theorem 2D(3) & Counterexample C59 (Eqs. 4.1j–4.1k)**:
  Factored conditional-independence local scope pullback to `(S ∪ H).biUnion P`, anchored tensor
  basis exact cardinality `∑ J ∈ C_down, ∏ i ∈ J, (|D_i| - 1)` and linear independence via
  triangular evaluation on anchored points, and 2-bit cross-term generation `K_{obs_u1} v = u * v`.
-/

namespace AlayaFormal.OnlineState.MemoryDecisionPullback

noncomputable section

/-! ## §1. Theorem 2D(1): Scalar Optimal Value Inequivalence (C57) and Jensen Duality (Eq. 4.1h) -/

section Theorem2DPart1

/-- Two hidden states for Counterexample C57 and fixed-task common-argmax mergeability. -/
inductive C57State : Type
  | s : C57State
  | t : C57State
  deriving DecidableEq

/-- Two available actions `{a, b}` in Counterexample C57. -/
inductive C57Act : Type
  | a : C57Act
  | b : C57Act
  deriving DecidableEq

/-- Deterministic binary outcome in C57: `s` maps `(a, b) ↦ (false, true)` while `t` maps
`(a, b) ↦ (true, false)`. -/
def c57Outcome : C57State → C57Act → Bool
  | .s, .a => false
  | .s, .b => true
  | .t, .a => true
  | .t, .b => false

/-- State-conditional scalar optimal value `V*(st; u)` under terminal utility `u : Bool → ℝ`. -/
def c57OptVal (st : C57State) (u : Bool → ℝ) : ℝ :=
  max (u (c57Outcome st .a)) (u (c57Outcome st .b))

/-- Target indicator utility `u(false) = 0, u(true) = 1`. -/
def c57TargetUtil (b : Bool) : ℝ :=
  if b then 1 else 0

/-- Expected payoff under target utility when a merged summary picks `.a` with weight `lam`. -/
def c57MergedPayoff (st : C57State) (lam : ℝ) : ℝ :=
  lam * c57TargetUtil (c57Outcome st .a) + (1 - lam) * c57TargetUtil (c57Outcome st .b)

/-- Decision regret at `st` of a merged randomized action `(lam, 1 - lam)`. -/
def c57Regret (st : C57State) (lam : ℝ) : ℝ :=
  c57OptVal st c57TargetUtil - c57MergedPayoff st lam

/-- **Counterexample C57 (Scalar Optimal Value Equality)**: Both states `s` and `t` have the exact
same scalar optimal value `max (u false) (u true)` for *every* utility function `u : Bool → ℝ`. -/
theorem c57_scalar_opt_val_eq (u : Bool → ℝ) :
    c57OptVal .s u = max (u false) (u true) ∧
      c57OptVal .t u = max (u false) (u true) ∧
      c57OptVal .s u = c57OptVal .t u := by
  refine ⟨rfl, ?_, ?_⟩
  · simp [c57OptVal, c57Outcome, max_comm]
  · simp [c57OptVal, c57Outcome, max_comm]

/-- **Counterexample C57 (Minimax & Deterministic Merged Regret)**: Under `c57TargetUtil`,
the regrets on `s, t` are `lam` and `1 - lam`, so worst-case regret is `max lam (1 - lam) ≥ 1 / 2`
for every `lam : ℝ` (and `= 1` for deterministic policies `lam ∈ {0, 1}`). -/
theorem c57_merged_regret_bounds (lam : ℝ) :
    c57Regret .s lam = lam ∧
      c57Regret .t lam = 1 - lam ∧
      max (c57Regret .s lam) (c57Regret .t lam) = max lam (1 - lam) ∧
      (1 : ℝ) / 2 ≤ max lam (1 - lam) := by
  have hs : c57Regret .s lam = lam := by
    simp [c57Regret, c57OptVal, c57MergedPayoff, c57Outcome, c57TargetUtil]
  have ht : c57Regret .t lam = 1 - lam := by
    simp [c57Regret, c57OptVal, c57MergedPayoff, c57Outcome, c57TargetUtil]
  refine ⟨hs, ht, by rw [hs, ht], ?_⟩
  by_cases h : (1 : ℝ) / 2 ≤ lam
  · exact le_trans h (le_max_left lam (1 - lam))
  · have h' : (1 : ℝ) / 2 ≤ 1 - lam := by linarith
    exact le_trans h' (le_max_right lam (1 - lam))

theorem c57_deterministic_regret_eq_one {lam : ℝ} (hdet : lam = 0 ∨ lam = 1) :
    max (c57Regret .s lam) (c57Regret .t lam) = 1 := by
  have ⟨_, _, hmax, _⟩ := c57_merged_regret_bounds lam
  rw [hmax]
  rcases hdet with rfl | rfl <;> norm_num

/-- Fixed-task payoff table `(1, 0)` vs `(1, 1/2)` demonstrating the quantifier boundary:
suboptimal action values differ, yet sharing a common argmax `.a` allows zero-regret merging. -/
def fixedTaskPayoff : C57State → C57Act → ℝ
  | .s, .a => 1
  | .s, .b => 0
  | .t, .a => 1
  | .t, .b => 1 / 2

theorem fixedTask_common_argmax_zero_regret :
    fixedTaskPayoff .s .b ≠ fixedTaskPayoff .t .b ∧
      ∀ st : C57State,
        max (fixedTaskPayoff st .a) (fixedTaskPayoff st .b) - fixedTaskPayoff st .a = 0 := by
  refine ⟨by norm_num [fixedTaskPayoff], ?_⟩
  intro st
  cases st <;> norm_num [fixedTaskPayoff]

/-- Every nonempty finite set attains its `sup'` on `ℝ`. -/
private lemma exists_mem_eq_sup' {Act : Type*} (A : Finset Act) (hA : A.Nonempty) (g : Act → ℝ) :
    ∃ a ∈ A, A.sup' hA g = g a := by
  classical
  induction A using Finset.induction_on with
  | empty => exact absurd hA Finset.not_nonempty_empty
  | insert a t _ ih =>
    rcases t.eq_empty_or_nonempty with rfl | ht
    · exact ⟨a, Finset.mem_singleton_self a, by simp⟩
    · rcases ih ht with ⟨b, hb, hsup⟩
      have hins : (insert a t).sup' hA g = g a ⊔ t.sup' ht g := Finset.sup'_insert ht g
      rcases le_total (g a) (t.sup' ht g) with hle | hle
      · exact ⟨b, Finset.mem_insert_of_mem hb, by rw [hins, sup_eq_right.mpr hle, hsup]⟩
      · exact ⟨a, Finset.mem_insert_self a t, by rw [hins, sup_eq_left.mpr hle]⟩

/-- Optimal one-shot expected value functional `V(p) = max_{a ∈ A} ∑_i p_i r_{a,i}`. -/
def valueFn {n : ℕ} {Act : Type*} (A : Finset Act) (hA : A.Nonempty)
    (r : Act → Fin n → ℝ) (p : Fin n → ℝ) : ℝ :=
  A.sup' hA (fun a ↦ ∑ i : Fin n, p i * r a i)

/-- Summary fiber `{h : H | φ h = z}`. -/
def summaryFiber {H Z : Type*} [Fintype H] [DecidableEq Z] (φ : H → Z) (z : Z) : Finset H :=
  Finset.univ.filter (fun h ↦ φ h = z)

/-- Marginal probability mass of summary fiber `z`. -/
def fiberWeight {H Z : Type*} [Fintype H] [DecidableEq Z]
    (w : H → ℝ) (φ : H → Z) (z : Z) : ℝ :=
  ∑ h ∈ summaryFiber φ z, w h

/-- Tower conditional posterior `p_Z(z, i) = (∑_{φ h = z} w_h p_H(h, i)) / (∑_{φ h = z} w_h)`. -/
def fiberPosterior {n : ℕ} {H Z : Type*} [Fintype H] [DecidableEq Z]
    (w : H → ℝ) (p_H : H → Fin n → ℝ) (φ : H → Z) (z : Z) (i : Fin n) : ℝ :=
  (∑ h ∈ summaryFiber φ z, w h * p_H h i) / fiberWeight w φ z

/-- Jensen expected decision compression loss `Δ(φ) = E[V(p_H)] - E[V(p_Z)]` (Eq. 4.1h). -/
def compressionLoss {n : ℕ} {H Z Act : Type*} [Fintype H] [DecidableEq Z]
    (w : H → ℝ) (p_H : H → Fin n → ℝ) (A : Finset Act) (hA : A.Nonempty)
    (r : Act → Fin n → ℝ) (φ : H → Z) : ℝ :=
  (∑ h : H, w h * valueFn A hA r (p_H h)) -
    ∑ z ∈ (Finset.univ : Finset H).image φ,
      fiberWeight w φ z * valueFn A hA r (fiberPosterior w p_H φ z)

/-- Fiberwise decomposition of any sum over `H` along `Finset.univ.image φ`. -/
lemma sum_univ_eq_sum_image_fiber {H Z : Type*} [Fintype H] [DecidableEq Z]
    (φ : H → Z) (g : H → ℝ) :
    (∑ h : H, g h) =
      ∑ z ∈ (Finset.univ : Finset H).image φ, ∑ h ∈ summaryFiber φ z, g h := by
  classical
  have hdisj :
      Set.PairwiseDisjoint (↑((Finset.univ : Finset H).image φ) : Set Z) (summaryFiber φ) := by
    intro z₁ _ z₂ _ hne
    change Disjoint (summaryFiber φ z₁) (summaryFiber φ z₂)
    rw [Finset.disjoint_left]
    intro h hh₁ hh₂
    simp only [summaryFiber, Finset.mem_filter, Finset.mem_univ, true_and] at hh₁ hh₂
    exact hne (hh₁.symm.trans hh₂)
  have hunion : ((Finset.univ : Finset H).image φ).biUnion (summaryFiber φ) = Finset.univ := by
    ext h
    simp [summaryFiber]
  calc
    (∑ h : H, g h) = ∑ h ∈ ((Finset.univ : Finset H).image φ).biUnion (summaryFiber φ), g h := by
      rw [hunion]
    _ = ∑ z ∈ (Finset.univ : Finset H).image φ, ∑ h ∈ summaryFiber φ z, g h :=
      Finset.sum_biUnion hdisj

/-- Positive fiber mass for every realized summary `z ∈ univ.image φ`. -/
lemma fiberWeight_pos {H Z : Type*} [Fintype H] [DecidableEq Z]
    {w : H → ℝ} (hw_pos : ∀ h : H, 0 < w h) (φ : H → Z)
    {z : Z} (hz : z ∈ (Finset.univ : Finset H).image φ) :
    0 < fiberWeight w φ z := by
  rcases Finset.mem_image.mp hz with ⟨h₀, _, rfl⟩
  exact Finset.sum_pos (fun h _ ↦ hw_pos h)
    ⟨h₀, by simp [summaryFiber]⟩

/-- Tower linearity identity on a realized summary fiber for any fixed action `a`. -/
lemma fiberWeight_mul_expected_reward {n : ℕ} {H Z Act : Type*} [Fintype H] [DecidableEq Z]
    {w : H → ℝ} (hw_pos : ∀ h : H, 0 < w h) (p_H : H → Fin n → ℝ)
    (r : Act → Fin n → ℝ) (φ : H → Z) {z : Z}
    (hz : z ∈ (Finset.univ : Finset H).image φ) (a : Act) :
    fiberWeight w φ z * (∑ i : Fin n, fiberPosterior w p_H φ z i * r a i) =
      ∑ h ∈ summaryFiber φ z, w h * (∑ i : Fin n, p_H h i * r a i) := by
  have hW : fiberWeight w φ z ≠ 0 := ne_of_gt (fiberWeight_pos hw_pos φ hz)
  rw [Finset.mul_sum]
  have hcancel :
      ∀ i : Fin n,
        fiberWeight w φ z * (fiberPosterior w p_H φ z i * r a i) =
          ∑ h ∈ summaryFiber φ z, w h * (p_H h i * r a i) := by
    intro i
    unfold fiberPosterior
    have h1 :
        fiberWeight w φ z * ((∑ h ∈ summaryFiber φ z, w h * p_H h i) / fiberWeight w φ z * r a i) =
          (∑ h ∈ summaryFiber φ z, w h * p_H h i) * r a i := by
      rw [← mul_assoc, mul_div_cancel₀ _ hW]
    rw [h1, Finset.sum_mul]
    refine Finset.sum_congr rfl fun h _ ↦ ?_
    ring
  simp_rw [hcancel]
  rw [Finset.sum_comm]
  refine Finset.sum_congr rfl fun h _ ↦ ?_
  rw [← Finset.mul_sum]

/-- Fiber conditional Jensen inequality: conditional value exceeds summary value on each fiber. -/
lemma fiber_value_le_sum_history_value {n : ℕ} {H Z Act : Type*} [Fintype H] [DecidableEq Z]
    {w : H → ℝ} (hw_pos : ∀ h : H, 0 < w h) (p_H : H → Fin n → ℝ)
    (A : Finset Act) (hA : A.Nonempty) (r : Act → Fin n → ℝ) (φ : H → Z)
    {z : Z} (hz : z ∈ (Finset.univ : Finset H).image φ) :
    fiberWeight w φ z * valueFn A hA r (fiberPosterior w p_H φ z) ≤
      ∑ h ∈ summaryFiber φ z, w h * valueFn A hA r (p_H h) := by
  rcases exists_mem_eq_sup' A hA (fun a ↦ ∑ i : Fin n, fiberPosterior w p_H φ z i * r a i) with
    ⟨a_z, ha_z, hsup⟩
  change fiberWeight w φ z * A.sup' hA _ ≤ _
  rw [hsup, fiberWeight_mul_expected_reward hw_pos p_H r φ hz a_z]
  refine Finset.sum_le_sum fun h _ ↦ ?_
  exact mul_le_mul_of_nonneg_left
    (Finset.le_sup' (fun a ↦ ∑ i : Fin n, p_H h i * r a i) ha_z)
    (le_of_lt (hw_pos h))

/-- **Theorem 2D(1) (Jensen Compression Decision Loss Nonnegativity, Eq. 4.1h)**:
Expected decision loss `Δ(φ)` under any summary map `φ : H → Z` is nonnegative, and summary fiber
weights sum to `1`. -/
theorem jensen_compression_loss_nonneg {n : ℕ} {H Z Act : Type*} [Fintype H] [DecidableEq Z]
    {w : H → ℝ} (hw_pos : ∀ h : H, 0 < w h) (hw_sum : ∑ h : H, w h = 1)
    (p_H : H → Fin n → ℝ) (A : Finset Act) (hA : A.Nonempty)
    (r : Act → Fin n → ℝ) (φ : H → Z) :
    (∑ z ∈ (Finset.univ : Finset H).image φ, fiberWeight w φ z = 1) ∧
      0 ≤ compressionLoss w p_H A hA r φ := by
  refine ⟨?_, ?_⟩
  · unfold fiberWeight
    rw [← sum_univ_eq_sum_image_fiber φ w]
    exact hw_sum
  · unfold compressionLoss
    rw [sum_univ_eq_sum_image_fiber φ (fun h ↦ w h * valueFn A hA r (p_H h)),
      ← Finset.sum_sub_distrib]
    refine Finset.sum_nonneg fun z hz ↦ ?_
    linarith [fiber_value_le_sum_history_value hw_pos p_H A hA r φ hz]

/-- **Theorem 2D(1) (Exact Zero-Loss Common-Argmax Characterization, Eq. 4.1h)**:
`Δ(φ) = 0` iff for every realized summary `z ∈ univ.image φ`, there exists a single common action
`a_z ∈ A` simultaneously achieving `V(p_H h)` for all `h` in fiber `z`. -/
theorem jensen_compression_loss_eq_zero_iff {n : ℕ} {H Z Act : Type*} [Fintype H] [DecidableEq Z]
    {w : H → ℝ} (hw_pos : ∀ h : H, 0 < w h)
    (p_H : H → Fin n → ℝ) (A : Finset Act) (hA : A.Nonempty)
    (r : Act → Fin n → ℝ) (φ : H → Z) :
    compressionLoss w p_H A hA r φ = 0 ↔
      ∀ z ∈ (Finset.univ : Finset H).image φ,
        ∃ a_z ∈ A, ∀ h : H, φ h = z →
          valueFn A hA r (p_H h) = ∑ i : Fin n, p_H h i * r a_z i := by
  unfold compressionLoss
  rw [sum_univ_eq_sum_image_fiber φ (fun h ↦ w h * valueFn A hA r (p_H h)),
    ← Finset.sum_sub_distrib]
  have hfiber_nonneg :
      ∀ z ∈ (Finset.univ : Finset H).image φ,
        0 ≤ (∑ h ∈ summaryFiber φ z, w h * valueFn A hA r (p_H h)) -
          fiberWeight w φ z * valueFn A hA r (fiberPosterior w p_H φ z) := by
    intro z hz
    linarith [fiber_value_le_sum_history_value hw_pos p_H A hA r φ hz]
  rw [Finset.sum_eq_zero_iff_of_nonneg hfiber_nonneg]
  constructor
  · intro hzero z hz
    rcases exists_mem_eq_sup' A hA (fun a ↦ ∑ i : Fin n, fiberPosterior w p_H φ z i * r a i) with
      ⟨a_z, ha_z, hsup⟩
    refine ⟨a_z, ha_z, ?_⟩
    have hz_eq := hzero z hz
    change (∑ h ∈ summaryFiber φ z, w h * valueFn A hA r (p_H h)) -
        fiberWeight w φ z * A.sup' hA _ = 0 at hz_eq
    rw [hsup, fiberWeight_mul_expected_reward hw_pos p_H r φ hz a_z,
      ← Finset.sum_sub_distrib] at hz_eq
    have hterm_nonneg :
        ∀ h ∈ summaryFiber φ z,
          0 ≤ w h * valueFn A hA r (p_H h) - w h * (∑ i : Fin n, p_H h i * r a_z i) := by
      intro h _
      have hle : ∑ i : Fin n, p_H h i * r a_z i ≤ valueFn A hA r (p_H h) :=
        Finset.le_sup' (fun a ↦ ∑ i : Fin n, p_H h i * r a i) ha_z
      nlinarith [hw_pos h]
    rw [Finset.sum_eq_zero_iff_of_nonneg hterm_nonneg] at hz_eq
    intro h hφ
    have hh : h ∈ summaryFiber φ z := by simp [summaryFiber, hφ]
    have hterm := hz_eq h hh
    have hw_ne : w h ≠ 0 := ne_of_gt (hw_pos h)
    have hsub : w h * (valueFn A hA r (p_H h) - ∑ i : Fin n, p_H h i * r a_z i) = 0 := by
      linarith
    rcases mul_eq_zero.mp hsub with hbad | hdiff
    · exact absurd hbad hw_ne
    · linarith
  · intro hcommon z hz
    rcases hcommon z hz with ⟨a_z, ha_z, hopt⟩
    have hsum_eq :
        ∑ h ∈ summaryFiber φ z, w h * valueFn A hA r (p_H h) =
          fiberWeight w φ z * (∑ i : Fin n, fiberPosterior w p_H φ z i * r a_z i) := by
      rw [fiberWeight_mul_expected_reward hw_pos p_H r φ hz a_z]
      refine Finset.sum_congr rfl fun h hh ↦ ?_
      simp only [summaryFiber, Finset.mem_filter, Finset.mem_univ, true_and] at hh
      rw [hopt h hh]
    have hub :
        ∑ h ∈ summaryFiber φ z, w h * valueFn A hA r (p_H h) ≤
          fiberWeight w φ z * valueFn A hA r (fiberPosterior w p_H φ z) := by
      rw [hsum_eq]
      exact mul_le_mul_of_nonneg_left
        (Finset.le_sup' (fun a ↦ ∑ i : Fin n, fiberPosterior w p_H φ z i * r a i) ha_z)
        (le_of_lt (fiberWeight_pos hw_pos φ hz))
    have hlb := fiber_value_le_sum_history_value hw_pos p_H A hA r φ hz
    linarith

/-- Pure-observation Value of Information `VOI = ∑_y q_y V(p_y) - V(p)`. -/
def pureObsVOI {n : ℕ} {Y Act : Type*} [Fintype Y]
    (q : Y → ℝ) (p_Y : Y → Fin n → ℝ) (p : Fin n → ℝ)
    (A : Finset Act) (hA : A.Nonempty) (r : Act → Fin n → ℝ) : ℝ :=
  (∑ y : Y, q y * valueFn A hA r (p_Y y)) - valueFn A hA r p

/-- **Theorem 2D(1) (Pure-Observation VOI Nonnegativity)**:
By the same Jensen convexity gap, whenever `q ≥ 0` and `∑_y q_y p_Y(y) = p`, `VOI ≥ 0`. -/
theorem pureObs_voi_nonneg {n : ℕ} {Y Act : Type*} [Fintype Y]
    {q : Y → ℝ} (hq_nonneg : ∀ y : Y, 0 ≤ q y)
    (p_Y : Y → Fin n → ℝ) (p : Fin n → ℝ)
    (htotal : ∀ i : Fin n, ∑ y : Y, q y * p_Y y i = p i)
    (A : Finset Act) (hA : A.Nonempty) (r : Act → Fin n → ℝ) :
    0 ≤ pureObsVOI q p_Y p A hA r := by
  unfold pureObsVOI
  rcases exists_mem_eq_sup' A hA (fun a ↦ ∑ i : Fin n, p i * r a i) with ⟨a₀, ha₀, hsup⟩
  have hp_val :
      valueFn A hA r p = ∑ y : Y, q y * (∑ i : Fin n, p_Y y i * r a₀ i) := by
    change A.sup' hA _ = _
    rw [hsup]
    simp_rw [← htotal, Finset.sum_mul]
    rw [Finset.sum_comm]
    refine Finset.sum_congr rfl fun y _ ↦ ?_
    rw [Finset.mul_sum]
    refine Finset.sum_congr rfl fun i _ ↦ ?_
    ring
  rw [hp_val, ← Finset.sum_sub_distrib]
  refine Finset.sum_nonneg fun y _ ↦ ?_
  have hle : ∑ i : Fin n, p_Y y i * r a₀ i ≤ valueFn A hA r (p_Y y) :=
    Finset.le_sup' (fun a ↦ ∑ i : Fin n, p_Y y i * r a i) ha₀
  exact sub_nonneg.mpr (mul_le_mul_of_nonneg_left hle (hq_nonneg y))

/-- Tower linearity on any summary fiber with strictly positive total mass (`w ≥ 0`). -/
lemma fiberWeight_mul_expected_reward_of_pos {n : ℕ} {H Z Act : Type*} [Fintype H] [DecidableEq Z]
    (w : H → ℝ) (p_H : H → Fin n → ℝ)
    (r : Act → Fin n → ℝ) (φ : H → Z) {z : Z}
    (hz_pos : 0 < fiberWeight w φ z) (a : Act) :
    fiberWeight w φ z * (∑ i : Fin n, fiberPosterior w p_H φ z i * r a i) =
      ∑ h ∈ summaryFiber φ z, w h * (∑ i : Fin n, p_H h i * r a i) := by
  have hW : fiberWeight w φ z ≠ 0 := ne_of_gt hz_pos
  rw [Finset.mul_sum]
  have hcancel :
      ∀ i : Fin n,
        fiberWeight w φ z * (fiberPosterior w p_H φ z i * r a i) =
          ∑ h ∈ summaryFiber φ z, w h * (p_H h i * r a i) := by
    intro i
    unfold fiberPosterior
    have h1 :
        fiberWeight w φ z * ((∑ h ∈ summaryFiber φ z, w h * p_H h i) / fiberWeight w φ z * r a i) =
          (∑ h ∈ summaryFiber φ z, w h * p_H h i) * r a i := by
      rw [← mul_assoc, mul_div_cancel₀ _ hW]
    rw [h1, Finset.sum_mul]
    refine Finset.sum_congr rfl fun h _ ↦ by ring
  simp_rw [hcancel]
  rw [Finset.sum_comm]
  refine Finset.sum_congr rfl fun h _ ↦ ?_
  rw [← Finset.mul_sum]

/-- Fiber conditional Jensen inequality for general nonnegative history weights `w ≥ 0`. -/
lemma fiber_value_le_sum_history_value_of_nonneg {n : ℕ} {H Z Act : Type*}
    [Fintype H] [DecidableEq Z]
    {w : H → ℝ} (hw_nn : ∀ h : H, 0 ≤ w h) (p_H : H → Fin n → ℝ)
    (A : Finset Act) (hA : A.Nonempty) (r : Act → Fin n → ℝ) (φ : H → Z) (z : Z) :
    fiberWeight w φ z * valueFn A hA r (fiberPosterior w p_H φ z) ≤
      ∑ h ∈ summaryFiber φ z, w h * valueFn A hA r (p_H h) := by
  have hW_nn : 0 ≤ fiberWeight w φ z := Finset.sum_nonneg fun h _ ↦ hw_nn h
  rcases eq_or_lt_of_le hW_nn with hW0 | hW_pos
  · rw [← hW0, zero_mul]
    exact Finset.sum_nonneg fun h hh ↦ by
      have hw0 : w h = 0 → 0 ≤ w h * valueFn A hA r (p_H h) := fun h0 ↦ by rw [h0, zero_mul]
      have hall0 : ∀ h' ∈ summaryFiber φ z, w h' = 0 :=
        (Finset.sum_eq_zero_iff_of_nonneg (fun h' _ ↦ hw_nn h')).mp hW0.symm
      exact hw0 (hall0 h hh)
  · rcases exists_mem_eq_sup' A hA (fun a ↦ ∑ i : Fin n, fiberPosterior w p_H φ z i * r a i) with
      ⟨a_z, ha_z, hsup⟩
    change fiberWeight w φ z * A.sup' hA _ ≤ _
    rw [hsup, fiberWeight_mul_expected_reward_of_pos w p_H r φ hW_pos a_z]
    refine Finset.sum_le_sum fun h _ ↦ ?_
    exact mul_le_mul_of_nonneg_left
      (Finset.le_sup' (fun a ↦ ∑ i : Fin n, p_H h i * r a i) ha_z)
      (hw_nn h)

/-- **Theorem 2D(1) (Jensen Compression Loss Nonnegativity for Nonnegative Normalized Weights `w ≥ 0`)**:
Extends `jensen_compression_loss_nonneg` to arbitrary nonnegative normalized weights `w ≥ 0, ∑ w = 1`
allowing zero-probability histories and zero-mass summary fibers. -/
theorem jensen_compression_loss_nonneg_of_nonneg {n : ℕ} {H Z Act : Type*}
    [Fintype H] [DecidableEq Z]
    {w : H → ℝ} (hw_nn : ∀ h : H, 0 ≤ w h) (hw_sum : ∑ h : H, w h = 1)
    (p_H : H → Fin n → ℝ) (A : Finset Act) (hA : A.Nonempty)
    (r : Act → Fin n → ℝ) (φ : H → Z) :
    (∑ z ∈ (Finset.univ : Finset H).image φ, fiberWeight w φ z = 1) ∧
      0 ≤ compressionLoss w p_H A hA r φ := by
  refine ⟨?_, ?_⟩
  · unfold fiberWeight
    rw [← sum_univ_eq_sum_image_fiber φ w]
    exact hw_sum
  · unfold compressionLoss
    rw [sum_univ_eq_sum_image_fiber φ (fun h ↦ w h * valueFn A hA r (p_H h)),
      ← Finset.sum_sub_distrib]
    refine Finset.sum_nonneg fun z _ ↦ ?_
    linarith [fiber_value_le_sum_history_value_of_nonneg hw_nn p_H A hA r φ z]

/-- **Theorem 2D(1) (Exact Zero-Loss Characterization for Nonnegative Normalized Weights, Eq. 4.1h)**:
For any nonnegative normalized weights `w ≥ 0, ∑_h w_h = 1`, `Δ(φ) = 0` iff on every positive-mass
summary fiber (`0 < fiberWeight w φ z`), there exists a single common action `a_z ∈ A` that is
simultaneously optimal on every positive-mass history `h` (`0 < w h`) in that fiber. -/
theorem jensen_compression_loss_eq_zero_iff_of_nonneg {n : ℕ} {H Z Act : Type*}
    [Fintype H] [DecidableEq Z]
    {w : H → ℝ} (hw_nn : ∀ h : H, 0 ≤ w h) (_hw_sum : ∑ h : H, w h = 1)
    (p_H : H → Fin n → ℝ) (A : Finset Act) (hA : A.Nonempty)
    (r : Act → Fin n → ℝ) (φ : H → Z) :
    compressionLoss w p_H A hA r φ = 0 ↔
      ∀ z : Z, 0 < fiberWeight w φ z →
        ∃ a_z ∈ A, ∀ h : H, φ h = z → 0 < w h →
          valueFn A hA r (p_H h) = ∑ i : Fin n, p_H h i * r a_z i := by
  unfold compressionLoss
  rw [sum_univ_eq_sum_image_fiber φ (fun h ↦ w h * valueFn A hA r (p_H h)),
    ← Finset.sum_sub_distrib]
  have hfiber_nonneg :
      ∀ z ∈ (Finset.univ : Finset H).image φ,
        0 ≤ (∑ h ∈ summaryFiber φ z, w h * valueFn A hA r (p_H h)) -
          fiberWeight w φ z * valueFn A hA r (fiberPosterior w p_H φ z) := by
    intro z _
    linarith [fiber_value_le_sum_history_value_of_nonneg hw_nn p_H A hA r φ z]
  rw [Finset.sum_eq_zero_iff_of_nonneg hfiber_nonneg]
  constructor
  · intro hzero z hz_pos
    have hz_mem : z ∈ (Finset.univ : Finset H).image φ := by
      by_contra hnot
      have hemp : summaryFiber φ z = ∅ := by
        rw [Finset.eq_empty_iff_forall_notMem]
        intro h hh
        have hφ : φ h = z := (Finset.mem_filter.mp hh).2
        exact hnot (Finset.mem_image.mpr ⟨h, Finset.mem_univ h, hφ⟩)
      unfold fiberWeight at hz_pos
      rw [hemp, Finset.sum_empty] at hz_pos
      exact lt_irrefl 0 hz_pos
    rcases exists_mem_eq_sup' A hA (fun a ↦ ∑ i : Fin n, fiberPosterior w p_H φ z i * r a i) with
      ⟨a_z, ha_z, hsup⟩
    refine ⟨a_z, ha_z, ?_⟩
    have hz_eq := hzero z hz_mem
    change (∑ h ∈ summaryFiber φ z, w h * valueFn A hA r (p_H h)) -
        fiberWeight w φ z * A.sup' hA _ = 0 at hz_eq
    rw [hsup, fiberWeight_mul_expected_reward_of_pos w p_H r φ hz_pos a_z,
      ← Finset.sum_sub_distrib] at hz_eq
    have hterm_nn :
        ∀ h ∈ summaryFiber φ z,
          0 ≤ w h * valueFn A hA r (p_H h) - w h * (∑ i : Fin n, p_H h i * r a_z i) := by
      intro h _
      have hle : ∑ i : Fin n, p_H h i * r a_z i ≤ valueFn A hA r (p_H h) :=
        Finset.le_sup' (fun a ↦ ∑ i : Fin n, p_H h i * r a i) ha_z
      have hsub : 0 ≤ valueFn A hA r (p_H h) - ∑ i : Fin n, p_H h i * r a_z i := by linarith
      nlinarith [hw_nn h, hsub]
    rw [Finset.sum_eq_zero_iff_of_nonneg hterm_nn] at hz_eq
    intro h hφ hw_pos_h
    have hh : h ∈ summaryFiber φ z := by simp [summaryFiber, hφ]
    have hterm := hz_eq h hh
    have hsub : w h * (valueFn A hA r (p_H h) - ∑ i : Fin n, p_H h i * r a_z i) = 0 := by linarith
    rcases mul_eq_zero.mp hsub with hbad | hdiff
    · exact absurd hbad (ne_of_gt hw_pos_h)
    · linarith
  · intro hcommon z _
    have hW_nn : 0 ≤ fiberWeight w φ z := Finset.sum_nonneg fun h _ ↦ hw_nn h
    rcases eq_or_lt_of_le hW_nn with hW0 | hW_pos
    · have hall0 : ∀ h ∈ summaryFiber φ z, w h = 0 :=
        (Finset.sum_eq_zero_iff_of_nonneg (fun h _ ↦ hw_nn h)).mp hW0.symm
      have hsum0 : ∑ h ∈ summaryFiber φ z, w h * valueFn A hA r (p_H h) = 0 :=
        Finset.sum_eq_zero fun h hh ↦ by rw [hall0 h hh, zero_mul]
      rw [hsum0, ← hW0, zero_mul, sub_self]
    · rcases hcommon z hW_pos with ⟨a_z, ha_z, hopt⟩
      have hsum_eq :
          ∑ h ∈ summaryFiber φ z, w h * valueFn A hA r (p_H h) =
            fiberWeight w φ z * (∑ i : Fin n, fiberPosterior w p_H φ z i * r a_z i) := by
        rw [fiberWeight_mul_expected_reward_of_pos w p_H r φ hW_pos a_z]
        refine Finset.sum_congr rfl fun h hh ↦ ?_
        have hφ : φ h = z := (Finset.mem_filter.mp hh).2
        rcases eq_or_lt_of_le (hw_nn h) with hw0 | hw_pos_h
        · rw [← hw0, zero_mul, zero_mul]
        · rw [hopt h hφ hw_pos_h]
      have hub :
          ∑ h ∈ summaryFiber φ z, w h * valueFn A hA r (p_H h) ≤
            fiberWeight w φ z * valueFn A hA r (fiberPosterior w p_H φ z) := by
        rw [hsum_eq]
        exact mul_le_mul_of_nonneg_left
          (Finset.le_sup' (fun a ↦ ∑ i : Fin n, fiberPosterior w p_H φ z i * r a i) ha_z)
          (le_of_lt hW_pos)
      have hlb := fiber_value_le_sum_history_value_of_nonneg hw_nn p_H A hA r φ z
      linarith

end Theorem2DPart1

/-! ## §2. Theorem 2D(2): Linear Predictive Closure (Eq. 4.1i), Policy Trees, C61, and C58 -/

section Theorem2DPart2

private lemma vecMul_mul_eq {a b c : ℕ} (v : Fin a → ℝ)
    (P : Matrix (Fin a) (Fin b) ℝ) (Q : Matrix (Fin b) (Fin c) ℝ) :
    Matrix.vecMul (Matrix.vecMul v P) Q = Matrix.vecMul v (P * Q) := by
  ext k
  simp only [Matrix.vecMul, dotProduct, Matrix.mul_apply, Finset.sum_mul, Finset.mul_sum]
  rw [Finset.sum_comm]
  refine Finset.sum_congr rfl fun i _ ↦ Finset.sum_congr rfl fun j _ ↦ ?_
  ring

private lemma dotProduct_vecMul_eq {a b : ℕ} (v : Fin a → ℝ)
    (P : Matrix (Fin a) (Fin b) ℝ) (w : Fin b → ℝ) :
    dotProduct (Matrix.vecMul v P) w = dotProduct v (P.mulVec w) := by
  simp only [Matrix.vecMul, Matrix.mulVec, dotProduct, Finset.sum_mul, Finset.mul_sum]
  rw [Finset.sum_comm]
  refine Finset.sum_congr rfl fun i _ ↦ Finset.sum_congr rfl fun j _ ↦ ?_
  ring

private lemma smul_vecMul_eq {a b : ℕ} (s : ℝ) (v : Fin a → ℝ) (P : Matrix (Fin a) (Fin b) ℝ) :
    Matrix.vecMul (s • v) P = s • Matrix.vecMul v P := by
  ext j
  simp only [Matrix.vecMul, dotProduct, Pi.smul_apply, smul_eq_mul, Finset.mul_sum]
  refine Finset.sum_congr rfl fun i _ ↦ ?_
  ring

private lemma mulVec_mul_eq {a b c : ℕ} (P : Matrix (Fin a) (Fin b) ℝ)
    (Q : Matrix (Fin b) (Fin c) ℝ) (w : Fin c → ℝ) :
    (P * Q).mulVec w = P.mulVec (Q.mulVec w) := by
  ext i
  simp only [Matrix.mulVec, dotProduct, Matrix.mul_apply, Finset.sum_mul, Finset.mul_sum]
  rw [Finset.sum_comm]
  refine Finset.sum_congr rfl fun k _ ↦ Finset.sum_congr rfl fun j _ ↦ ?_
  ring

/-- Ordered word product `K_{e_1 ⋯ e_ℓ} = K_{e_1} * ⋯ * K_{e_ℓ}` over event sequences. -/
def wordKernel {m : ℕ} {Ev : Type*} (K : Ev → Matrix (Fin m) (Fin m) ℝ) :
    List Ev → Matrix (Fin m) (Fin m) ℝ
  | [] => 1
  | e :: w => K e * wordKernel K w

/-- Intertwining `K e * B = B * M e` lifts inductively to all event words `w ∈ Ev*`. -/
lemma wordKernel_intertwine {n r : ℕ} {Ev : Type*}
    (K : Ev → Matrix (Fin n) (Fin n) ℝ) (B : Matrix (Fin n) (Fin r) ℝ)
    (M : Ev → Matrix (Fin r) (Fin r) ℝ) (hKB : ∀ e : Ev, K e * B = B * M e)
    (w : List Ev) :
    wordKernel K w * B = B * wordKernel M w := by
  induction w with
  | nil => simp [wordKernel]
  | cons e w ih =>
    simp only [wordKernel]
    rw [Matrix.mul_assoc, ih, ← Matrix.mul_assoc, hKB e, Matrix.mul_assoc]

/-- **Theorem 2D(2) (Exact Linear Predictive Recursion & Word Readout, Eq. 4.1i)**:
For `z_t = p_t ᵥ* B`, event likelihood `q_e`, normalized posterior update `z_{t+1}`, and multi-step
word readout `(p_t ᵥ* K_word w) ⬝ᵥ f_j` are computed purely in `r`-dimensional coordinates. -/
theorem linear_predictive_closure_recursion {n r : ℕ} {Ev J : Type*}
    (K : Ev → Matrix (Fin n) (Fin n) ℝ) (B : Matrix (Fin n) (Fin r) ℝ)
    (M : Ev → Matrix (Fin r) (Fin r) ℝ) (hKB : ∀ e : Ev, K e * B = B * M e)
    (c₁ : Fin r → ℝ) (hc₁ : B.mulVec c₁ = 1)
    (f : J → Fin n → ℝ) (c_f : J → Fin r → ℝ) (hf : ∀ j : J, B.mulVec (c_f j) = f j)
    (p_t : Fin n → ℝ) :
    let z_t := Matrix.vecMul p_t B
    (∀ e : Ev,
      dotProduct (Matrix.vecMul p_t (K e)) 1 =
        dotProduct (Matrix.vecMul z_t (M e)) c₁) ∧
    (∀ (e : Ev) (q_e : ℝ),
      Matrix.vecMul ((1 / q_e) • Matrix.vecMul p_t (K e)) B =
        (1 / q_e) • Matrix.vecMul z_t (M e)) ∧
    (∀ (w : List Ev) (j : J),
      dotProduct (Matrix.vecMul p_t (wordKernel K w)) (f j) =
        dotProduct (Matrix.vecMul z_t (wordKernel M w)) (c_f j)) := by
  dsimp only
  refine ⟨?_, ?_, ?_⟩
  · intro e
    calc
      dotProduct (Matrix.vecMul p_t (K e)) 1
          = dotProduct (Matrix.vecMul p_t (K e)) (B.mulVec c₁) := by rw [hc₁]
      _ = dotProduct (Matrix.vecMul (Matrix.vecMul p_t (K e)) B) c₁ := by
            rw [← dotProduct_vecMul_eq]
      _ = dotProduct (Matrix.vecMul p_t (K e * B)) c₁ := by rw [vecMul_mul_eq]
      _ = dotProduct (Matrix.vecMul p_t (B * M e)) c₁ := by rw [hKB e]
      _ = dotProduct (Matrix.vecMul (Matrix.vecMul p_t B) (M e)) c₁ := by rw [← vecMul_mul_eq]
  · intro e q_e
    rw [smul_vecMul_eq, vecMul_mul_eq, hKB e, ← vecMul_mul_eq]
  · intro w j
    calc
      dotProduct (Matrix.vecMul p_t (wordKernel K w)) (f j)
          = dotProduct (Matrix.vecMul p_t (wordKernel K w)) (B.mulVec (c_f j)) := by rw [← hf j]
      _ = dotProduct (Matrix.vecMul (Matrix.vecMul p_t (wordKernel K w)) B) (c_f j) := by
            rw [← dotProduct_vecMul_eq]
      _ = dotProduct (Matrix.vecMul p_t (wordKernel K w * B)) (c_f j) := by rw [vecMul_mul_eq]
      _ = dotProduct (Matrix.vecMul p_t (B * wordKernel M w)) (c_f j) := by
            rw [wordKernel_intertwine K B M hKB w]
      _ = dotProduct (Matrix.vecMul (Matrix.vecMul p_t B) (wordKernel M w)) (c_f j) := by
            rw [← vecMul_mul_eq]

/-- Finite observation-adaptive policy tree branching on `Obs` with terminal leaves `Term`. -/
inductive PolicyTree (Act Obs Term : Type*) : Type _
  | leaf (u : Term) : PolicyTree Act Obs Term
  | node (a : Act) (next : Obs → PolicyTree Act Obs Term) : PolicyTree Act Obs Term

/-- State-space conditional value vector `v_π ∈ ℝ^n` of an adaptive policy tree `π`. -/
def policyValueVec {n : ℕ} {Act Obs Term : Type*} [Fintype Obs]
    (K_ao : Act → Obs → Matrix (Fin n) (Fin n) ℝ)
    (stepVec : Act → Fin n → ℝ) (termVec : Term → Fin n → ℝ) :
    PolicyTree Act Obs Term → (Fin n → ℝ)
  | .leaf u => termVec u
  | .node a next =>
      stepVec a + ∑ y : Obs, (K_ao a y).mulVec (policyValueVec K_ao stepVec termVec (next y))

/-- Reduced coordinate vector `c_π ∈ ℝ^r` compiled directly in the `r`-dimensional subspace. -/
def policyCoordVec {r : ℕ} {Act Obs Term : Type*} [Fintype Obs]
    (M_ao : Act → Obs → Matrix (Fin r) (Fin r) ℝ)
    (c_step : Act → Fin r → ℝ) (c_term : Term → Fin r → ℝ) :
    PolicyTree Act Obs Term → (Fin r → ℝ)
  | .leaf u => c_term u
  | .node a next =>
      c_step a + ∑ y : Obs, (M_ao a y).mulVec (policyCoordVec M_ao c_step c_term (next y))

private lemma mulVec_sum {a b : ℕ} {ι : Type*} (P : Matrix (Fin a) (Fin b) ℝ)
    (s : Finset ι) (g : ι → Fin b → ℝ) :
    P.mulVec (∑ y ∈ s, g y) = ∑ y ∈ s, P.mulVec (g y) := by
  classical
  induction s using Finset.induction_on with
  | empty =>
    ext i
    simp [Matrix.mulVec, dotProduct]
  | insert y t hy ih =>
    rw [Finset.sum_insert hy, Finset.sum_insert hy, ← ih]
    ext i
    simp [Matrix.mulVec, dotProduct, mul_add, Finset.sum_add_distrib]

private lemma mulVec_add_eq {a b : ℕ} (P : Matrix (Fin a) (Fin b) ℝ) (u v : Fin b → ℝ) :
    P.mulVec (u + v) = P.mulVec u + P.mulVec v := by
  ext i
  simp [Matrix.mulVec, dotProduct, mul_add, Finset.sum_add_distrib]

/-- **Theorem 2D(2) (Adaptive Policy-Tree Sufficiency)**:
Every finite adaptive policy tree `π` has `v_π = B c_π`, so `V^π(p_t) = z_t ⬝ᵥ c_π`. -/
theorem policyTree_value_eq_coord_dotProduct {n r : ℕ} {Act Obs Term : Type*} [Fintype Obs]
    (K_ao : Act → Obs → Matrix (Fin n) (Fin n) ℝ)
    (B : Matrix (Fin n) (Fin r) ℝ)
    (M_ao : Act → Obs → Matrix (Fin r) (Fin r) ℝ)
    (hKB : ∀ a y, K_ao a y * B = B * M_ao a y)
    (stepVec : Act → Fin n → ℝ) (c_step : Act → Fin r → ℝ)
    (hstep : ∀ a, B.mulVec (c_step a) = stepVec a)
    (termVec : Term → Fin n → ℝ) (c_term : Term → Fin r → ℝ)
    (hterm : ∀ u, B.mulVec (c_term u) = termVec u)
    (π : PolicyTree Act Obs Term) (p_t : Fin n → ℝ) :
    B.mulVec (policyCoordVec M_ao c_step c_term π) =
        policyValueVec K_ao stepVec termVec π ∧
      dotProduct p_t (policyValueVec K_ao stepVec termVec π) =
        dotProduct (Matrix.vecMul p_t B) (policyCoordVec M_ao c_step c_term π) := by
  have hvec :
      B.mulVec (policyCoordVec M_ao c_step c_term π) =
        policyValueVec K_ao stepVec termVec π := by
    induction π with
    | leaf u => exact hterm u
    | node a next ih =>
      simp only [policyCoordVec, policyValueVec]
      rw [mulVec_add_eq, hstep a, mulVec_sum]
      congr 1
      refine Finset.sum_congr rfl fun y _ ↦ ?_
      rw [← mulVec_mul_eq, ← hKB a y, mulVec_mul_eq, ih y]
  refine ⟨hvec, ?_⟩
  rw [← hvec, dotProduct_vecMul_eq]

/-- **Counterexample C61**: Uniform prior on `Fin 2`, perfect state-preserving observation `Y = X`,
followed by state-preserving action `A`. -/
def c61Prior : Fin 2 → ℝ := fun _ ↦ 1 / 2

def c61ObsKernel (y : Fin 2) : Matrix (Fin 2) (Fin 2) ℝ :=
  fun x x' ↦ if x = x' ∧ x = y then 1 else 0

def c61ExogActKernel (_a : Fin 2) : Matrix (Fin 2) (Fin 2) ℝ := 1

/-- Endogenous action kernel when `Y` is deleted from the log while retaining `A = a` chosen under
the known adaptive policy `A = Y`. -/
def c61EndogRetainedActKernel (a : Fin 2) : Matrix (Fin 2) (Fin 2) ℝ :=
  ∑ y : Fin 2, (if a = y then (1 : ℝ) else 0) • (c61ObsKernel y * c61ExogActKernel a)

/-- **Counterexample C61 (Exogenous Slot Deletion `1/2` vs Endogenous Adaptive Retention `1`)**:
Replacing the deleted measurement slot by its pure transition `M_0 + M_1` before exogenous action
`A = 1` yields posterior `1 / 2` on `X = 1`, whereas conditioning on the actual endogenous adaptive
policy `A = Y` yields posterior `1`. -/
theorem c61_exogenous_vs_endogenous_retraction :
    let u_exog :=
      Matrix.vecMul c61Prior ((c61ObsKernel 0 + c61ObsKernel 1) * c61ExogActKernel 1)
    let u_endog := Matrix.vecMul c61Prior (c61EndogRetainedActKernel 1)
    (c61ObsKernel 0 + c61ObsKernel 1 = (1 : Matrix (Fin 2) (Fin 2) ℝ)) ∧
      u_exog 1 / dotProduct u_exog 1 = (1 : ℝ) / 2 ∧
      u_endog 1 / dotProduct u_endog 1 = 1 ∧
      u_exog 1 / dotProduct u_exog 1 ≠ u_endog 1 / dotProduct u_endog 1 := by
  dsimp only
  have hsum : c61ObsKernel 0 + c61ObsKernel 1 = (1 : Matrix (Fin 2) (Fin 2) ℝ) := by
    ext i j
    fin_cases i <;> fin_cases j <;> simp [c61ObsKernel]
  have hexog :
      (Matrix.vecMul c61Prior ((c61ObsKernel 0 + c61ObsKernel 1) * c61ExogActKernel 1)) 1 /
        dotProduct
          (Matrix.vecMul c61Prior ((c61ObsKernel 0 + c61ObsKernel 1) * c61ExogActKernel 1)) 1 =
        (1 : ℝ) / 2 := by
    rw [hsum]
    simp [c61ExogActKernel, c61Prior, Matrix.vecMul, dotProduct, Fin.sum_univ_two]
    norm_num
  have hendog :
      (Matrix.vecMul c61Prior (c61EndogRetainedActKernel 1)) 1 /
        dotProduct (Matrix.vecMul c61Prior (c61EndogRetainedActKernel 1)) 1 = 1 := by
    simp [c61EndogRetainedActKernel, c61ObsKernel, c61ExogActKernel, c61Prior,
      Matrix.vecMul, dotProduct, Fin.sum_univ_two]
  exact ⟨hsum, hexog, hendog, by rw [hexog, hendog]; norm_num⟩

/-- `d`-parameter product distribution `∏_i θ_i^{x_i} (1 - θ_i)^{1 - x_i}` on `Fin d → Bool`. -/
def productDist {d : ℕ} (theta : Fin d → ℝ) (x : Fin d → Bool) : ℝ :=
  ∏ i : Fin d, (if x i then theta i else 1 - theta i)

/-- Updated `d`-marginal parameter vector after observing coordinate `k` equal to `b`. -/
def updateMarginal {d : ℕ} (theta : Fin d → ℝ) (k : Fin d) (b : Bool) : Fin d → ℝ :=
  Function.update theta k (if b then 1 else 0)

/-- Degenerate `d`-parameter vector placing point mass on assignment `y : Fin d → Bool`. -/
def pointMarginal {d : ℕ} (y : Fin d → Bool) : Fin d → ℝ :=
  fun i ↦ if y i then 1 else 0

/-- Exact verification test indicator `1[x = y]` on `Fin d → Bool`. -/
def verifyTest {d : ℕ} (y x : Fin d → Bool) : ℝ :=
  if x = y then 1 else 0

/-- **Counterexample C58 (Product Family Normalization & Exact `d`-Parameter Bayes Closure)**:
Observing coordinate `x k = b` preserves the `d`-parameter product family via `updateMarginal`. -/
theorem c58_product_family_closure {d : ℕ} (theta : Fin d → ℝ) (k : Fin d) (b : Bool) :
    (∑ x : Fin d → Bool, productDist theta x = 1) ∧
    (∑ x : Fin d → Bool, (if x k = b then productDist theta x else 0) =
      if b then theta k else 1 - theta k) ∧
    ((if b then theta k else 1 - theta k) ≠ 0 →
      ∀ x : Fin d → Bool,
        (if x k = b then productDist theta x else 0) /
            (if b then theta k else 1 - theta k) =
          productDist (updateMarginal theta k b) x) := by
  refine ⟨?_, ?_, ?_⟩
  · unfold productDist
    rw [← Fintype.prod_sum (fun (i : Fin d) (v : Bool) ↦ if v then theta i else 1 - theta i)]
    refine Finset.prod_eq_one fun i _ ↦ ?_
    simp
  · let g : Fin d → Bool → ℝ := fun i v ↦
      if i = k then (if v = b then (if v then theta i else 1 - theta i) else 0)
      else (if v then theta i else 1 - theta i)
    have hpt : ∀ x : Fin d → Bool,
        (if x k = b then productDist theta x else 0) = ∏ i : Fin d, g i (x i) := by
      intro x
      rw [← Finset.mul_prod_erase Finset.univ (fun i ↦ g i (x i)) (Finset.mem_univ k)]
      have herase :
          ∏ i ∈ Finset.univ.erase k, g i (x i) =
            ∏ i ∈ Finset.univ.erase k, (if x i then theta i else 1 - theta i) := by
        refine Finset.prod_congr rfl fun i hi ↦ ?_
        have hne : i ≠ k := (Finset.mem_erase.mp hi).1
        simp [g, hne]
      rw [herase]
      by_cases hxk : x k = b
      · have hgb : g k b = if b then theta k else 1 - theta k := by simp [g]
        simp only [hxk, ↓reduceIte, hgb]
        unfold productDist
        rw [← Finset.mul_prod_erase Finset.univ _ (Finset.mem_univ k), hxk]
      · have hgk : g k (x k) = 0 := by simp [g, hxk]
        simp [hxk, hgk]
    simp_rw [hpt]
    rw [← Fintype.prod_sum g]
    rw [← Finset.mul_prod_erase Finset.univ (fun i ↦ ∑ v : Bool, g i v) (Finset.mem_univ k)]
    have hrest : ∏ i ∈ Finset.univ.erase k, (∑ v : Bool, g i v) = 1 := by
      refine Finset.prod_eq_one fun i hi ↦ ?_
      have hne : i ≠ k := (Finset.mem_erase.mp hi).1
      simp [g, hne]
    rw [hrest, mul_one]
    cases b <;> simp [g]
  · intro hne x
    unfold productDist updateMarginal
    rw [← Finset.mul_prod_erase Finset.univ
      (fun i ↦ if x i then Function.update theta k (if b then 1 else 0) i
        else 1 - Function.update theta k (if b then 1 else 0) i)
      (Finset.mem_univ k)]
    have herase :
        ∏ i ∈ Finset.univ.erase k,
          (if x i then Function.update theta k (if b then 1 else 0) i
            else 1 - Function.update theta k (if b then 1 else 0) i) =
          ∏ i ∈ Finset.univ.erase k, (if x i then theta i else 1 - theta i) := by
      refine Finset.prod_congr rfl fun i hi ↦ ?_
      have hik : i ≠ k := (Finset.mem_erase.mp hi).1
      simp [Function.update, hik]
    rw [herase]
    by_cases hxk : x k = b
    · simp only [hxk, ↓reduceIte]
      rw [← Finset.mul_prod_erase Finset.univ
        (fun i ↦ if x i then theta i else 1 - theta i) (Finset.mem_univ k)]
      rw [hxk, mul_div_cancel_left₀ _ hne]
      cases b <;> simp
    · simp only [hxk, ↓reduceIte, zero_div]
      have hzero :
          (if x k then Function.update theta k (if b then 1 else 0) k
            else 1 - Function.update theta k (if b then 1 else 0) k) = 0 := by
        cases h1 : x k <;> cases b <;> simp_all
      rw [hzero, zero_mul]

/-- After observing all `d` coordinates equal to `y`, `productDist (pointMarginal y)` is the point
mass `1[x = y]`, so the posterior–test verification matrix is the `2^d × 2^d` identity matrix. -/
theorem c58_pointMarginal_verification_matrix (d : ℕ) :
    (∀ y x : Fin d → Bool, productDist (pointMarginal y) x = if x = y then 1 else 0) ∧
      (Matrix.of (fun x y : Fin d → Bool ↦
        dotProduct (productDist (pointMarginal x)) (verifyTest y)) =
        (1 : Matrix (Fin d → Bool) (Fin d → Bool) ℝ)) := by
  have hdirac : ∀ y x : Fin d → Bool, productDist (pointMarginal y) x = if x = y then 1 else 0 := by
    intro y x
    unfold productDist pointMarginal
    by_cases hxy : x = y
    · subst hxy
      simp only [↓reduceIte]
      refine Finset.prod_eq_one fun i _ ↦ ?_
      cases x i <;> simp
    · simp only [hxy, ↓reduceIte]
      have ⟨i₀, hi₀⟩ : ∃ i : Fin d, x i ≠ y i := Function.ne_iff.mp hxy
      refine Finset.prod_eq_zero (Finset.mem_univ i₀) ?_
      cases h1 : x i₀ <;> cases h2 : y i₀ <;> simp_all
  refine ⟨hdirac, ?_⟩
  ext x y
  simp only [Matrix.of_apply, dotProduct, verifyTest, hdirac x, Matrix.one_apply]
  by_cases h : x = y
  · subst h; simp
  · have h' : y ≠ x := Ne.symm h
    simp [h, h']

/-- **Counterexample C58 (`2^d ≤ r` Linear Predictive Factorization Lower Bound)**:
Any `r`-dimensional linear factorization `Z * C = 1` of the `2^d × 2^d` verification identity
matrix forces linear independence of the `2^d` rows of `Z` in `ℝ^r`, hence `2 ^ d ≤ r`. -/
theorem c58_linear_factorization_dim_lb {d r : ℕ}
    (Z : Matrix (Fin d → Bool) (Fin r) ℝ)
    (C : Matrix (Fin r) (Fin d → Bool) ℝ)
    (hZC : Z * C = (1 : Matrix (Fin d → Bool) (Fin d → Bool) ℝ)) :
    LinearIndependent ℝ (fun x : Fin d → Bool ↦ Z x) ∧ 2 ^ d ≤ r := by
  have hli : LinearIndependent ℝ (fun x : Fin d → Bool ↦ Z x) := by
    rw [Fintype.linearIndependent_iff]
    intro g hg y
    have hmul : ∑ k : Fin r, (∑ x : Fin d → Bool, g x * Z x k) * C k y = 0 := by
      refine Finset.sum_eq_zero fun k _ ↦ ?_
      have hgk : (∑ x : Fin d → Bool, g x • Z x) k = 0 := by rw [hg]; rfl
      simp only [Finset.sum_apply, Pi.smul_apply, smul_eq_mul] at hgk
      rw [hgk, zero_mul]
    have hlhs :
        ∑ k : Fin r, (∑ x : Fin d → Bool, g x * Z x k) * C k y = g y := by
      simp_rw [Finset.sum_mul]
      rw [Finset.sum_comm]
      have hstep :
          ∀ x : Fin d → Bool,
            ∑ k : Fin r, g x * Z x k * C k y = g x * (Z * C) x y := by
        intro x
        simp only [Matrix.mul_apply, Finset.mul_sum, mul_assoc]
      simp_rw [hstep, hZC, Matrix.one_apply]
      simp
    linarith
  refine ⟨hli, ?_⟩
  have hcard := hli.fintype_card_le_finrank
  rw [Module.finrank_fintype_fun_eq_card ℝ] at hcard
  simpa [Fintype.card_pi, Fintype.card_bool, Fintype.card_fin] using hcard

/-! ### Constructive Minimal `{K_e}`-Invariant Subspace Stabilization & Coordinate Extraction (Eq. 4.1i) -/

/-- Iterated linear pullback subspaces `V_0 = span(F₀)` and
`V_{k+1} = V_k ⊔ ⨆_e K_e(V_k)` on `Fin n → ℝ` (Theorem 2D(2), Vol. I §3.3, Vol. III §C.5). -/
def pullbackIterSubspace {n : ℕ} {Ev : Type*}
    (K : Ev → Matrix (Fin n) (Fin n) ℝ) (F₀ : Finset (Fin n → ℝ)) :
    ℕ → Submodule ℝ (Fin n → ℝ)
  | 0 => Submodule.span ℝ (F₀ : Set (Fin n → ℝ))
  | k + 1 =>
      pullbackIterSubspace K F₀ k ⊔
        ⨆ e : Ev, (pullbackIterSubspace K F₀ k).map (Matrix.mulVecLin (K e))

/-- Monotone ascending chain `V_k ≤ V_{k+1}`. -/
theorem pullbackIterSubspace_le_succ {n : ℕ} {Ev : Type*}
    (K : Ev → Matrix (Fin n) (Fin n) ℝ) (F₀ : Finset (Fin n → ℝ)) (k : ℕ) :
    pullbackIterSubspace K F₀ k ≤ pullbackIterSubspace K F₀ (k + 1) :=
  le_sup_left

theorem pullbackIterSubspace_mono {n : ℕ} {Ev : Type*}
    (K : Ev → Matrix (Fin n) (Fin n) ℝ) (F₀ : Finset (Fin n → ℝ)) :
    Monotone (pullbackIterSubspace K F₀) :=
  monotone_nat_of_le_succ (pullbackIterSubspace_le_succ K F₀)

/-- Once `V_{k+1} = V_k`, `V_k` is `{K_e}`-invariant and the chain stays constant for all `m ≥ k`. -/
theorem pullbackIterSubspace_invariant_and_const_of_eq {n : ℕ} {Ev : Type*}
    (K : Ev → Matrix (Fin n) (Fin n) ℝ) (F₀ : Finset (Fin n → ℝ)) {k : ℕ}
    (hst : pullbackIterSubspace K F₀ (k + 1) = pullbackIterSubspace K F₀ k) :
    (∀ (e : Ev), ∀ v ∈ pullbackIterSubspace K F₀ k,
      (K e).mulVec v ∈ pullbackIterSubspace K F₀ k) ∧
    (∀ m : ℕ, k ≤ m → pullbackIterSubspace K F₀ m = pullbackIterSubspace K F₀ k) := by
  have hinv : ∀ (e : Ev), ∀ v ∈ pullbackIterSubspace K F₀ k,
      (K e).mulVec v ∈ pullbackIterSubspace K F₀ k := by
    intro e v hv
    have hiSup_le :
        (⨆ e' : Ev, (pullbackIterSubspace K F₀ k).map (Matrix.mulVecLin (K e'))) ≤
          pullbackIterSubspace K F₀ k := by
      calc
        _ ≤ pullbackIterSubspace K F₀ k ⊔
              ⨆ e' : Ev, (pullbackIterSubspace K F₀ k).map (Matrix.mulVecLin (K e')) :=
          le_sup_right
        _ = pullbackIterSubspace K F₀ (k + 1) := rfl
        _ = pullbackIterSubspace K F₀ k := hst
    have hmap_le : (pullbackIterSubspace K F₀ k).map (Matrix.mulVecLin (K e)) ≤
        pullbackIterSubspace K F₀ k :=
      le_trans (le_iSup (fun e' : Ev ↦
        (pullbackIterSubspace K F₀ k).map (Matrix.mulVecLin (K e'))) e) hiSup_le
    exact hmap_le ⟨v, hv, rfl⟩
  refine ⟨hinv, ?_⟩
  intro m hkm
  induction m with
  | zero =>
    have hk0 : k = 0 := Nat.eq_zero_of_le_zero hkm
    subst hk0; rfl
  | succ m ih =>
    rcases Nat.of_le_succ hkm with hle | rfl
    · have hm : pullbackIterSubspace K F₀ m = pullbackIterSubspace K F₀ k := ih hle
      change pullbackIterSubspace K F₀ m ⊔
          (⨆ e : Ev, (pullbackIterSubspace K F₀ m).map (Matrix.mulVecLin (K e))) = _
      rw [hm]
      exact hst
    · rfl

/-- Finite-step dimension stabilization: `V_{k+1} = V_k` occurs at some
`k ≤ n - Module.finrank ℝ V_0`. -/
theorem pullbackIterSubspace_exists_stabilization {n : ℕ} {Ev : Type*}
    (K : Ev → Matrix (Fin n) (Fin n) ℝ) (F₀ : Finset (Fin n → ℝ)) :
    ∃ k ≤ n - Module.finrank ℝ (pullbackIterSubspace K F₀ 0),
      pullbackIterSubspace K F₀ (k + 1) = pullbackIterSubspace K F₀ k := by
  by_contra hno
  push Not at hno
  let B_steps := n - Module.finrank ℝ (pullbackIterSubspace K F₀ 0)
  have htop_dim : Module.finrank ℝ (Fin n → ℝ) = n := by
    simp [Module.finrank_fintype_fun_eq_card]
  have hV0_le : Module.finrank ℝ (pullbackIterSubspace K F₀ 0) ≤ n := by
    simpa [htop_dim] using Submodule.finrank_le (pullbackIterSubspace K F₀ 0)
  have hgrow : ∀ j ≤ B_steps + 1,
      Module.finrank ℝ (pullbackIterSubspace K F₀ 0) + j ≤
        Module.finrank ℝ (pullbackIterSubspace K F₀ j) := by
    intro j
    induction j with
    | zero => intro _; simp
    | succ j ih =>
      intro hj
      have hj_le : j ≤ B_steps := by omega
      have hne : pullbackIterSubspace K F₀ j ≠ pullbackIterSubspace K F₀ (j + 1) :=
        (hno j hj_le).symm
      have hlt : pullbackIterSubspace K F₀ j < pullbackIterSubspace K F₀ (j + 1) :=
        lt_of_le_of_ne (pullbackIterSubspace_le_succ K F₀ j) hne
      have hdim_lt :
          Module.finrank ℝ (pullbackIterSubspace K F₀ j) <
            Module.finrank ℝ (pullbackIterSubspace K F₀ (j + 1)) :=
        Submodule.finrank_lt_finrank_of_lt hlt
      have hprev := ih (by omega)
      omega
  have hfin_hi :
      Module.finrank ℝ (pullbackIterSubspace K F₀ (B_steps + 1)) ≤ n := by
    simpa [htop_dim] using Submodule.finrank_le (pullbackIterSubspace K F₀ (B_steps + 1))
  have hfin_lo := hgrow (B_steps + 1) le_rfl
  dsimp [B_steps] at hfin_lo hfin_hi
  omega

/-- Canonical stabilized minimal `{K_e}`-invariant pullback closure subspace
`V_cl = V_{n - finrank(V_0)}`. -/
def pullbackClosureSubspace {n : ℕ} {Ev : Type*}
    (K : Ev → Matrix (Fin n) (Fin n) ℝ) (F₀ : Finset (Fin n → ℝ)) :
    Submodule ℝ (Fin n → ℝ) :=
  pullbackIterSubspace K F₀ (n - Module.finrank ℝ (pullbackIterSubspace K F₀ 0))

/-- **Theorem 2D(2) (Stabilization & Unique Minimal `{K_e}`-Invariant Closure Subspace)**:
1. `V_cl = pullbackClosureSubspace K F₀` stabilizes in `k ≤ n - finrank(V_0)` steps (`V_{k+1} = V_k = V_cl`);
2. `F₀ ⊆ V_cl` and `V_cl` is `{K_e}`-invariant (`∀ e, ∀ v ∈ V_cl, (K e) *ᵥ v ∈ V_cl`);
3. `V_cl` is `≤` every `{K_e}`-invariant submodule containing `F₀` (and is the **unique** submodule
   with these three properties);
4. `V_cl = span { (wordKernel K w) *ᵥ f | w ∈ Ev*, f ∈ F₀ }`. -/
theorem pullbackClosureSubspace_unique_minimal {n : ℕ} {Ev : Type*}
    (K : Ev → Matrix (Fin n) (Fin n) ℝ) (F₀ : Finset (Fin n → ℝ)) :
    (∃ k ≤ n - Module.finrank ℝ (pullbackIterSubspace K F₀ 0),
      pullbackIterSubspace K F₀ (k + 1) = pullbackIterSubspace K F₀ k ∧
      pullbackClosureSubspace K F₀ = pullbackIterSubspace K F₀ k) ∧
    ((F₀ : Set (Fin n → ℝ)) ⊆ (pullbackClosureSubspace K F₀ : Set (Fin n → ℝ))) ∧
    (∀ (e : Ev), ∀ v ∈ pullbackClosureSubspace K F₀,
      (K e).mulVec v ∈ pullbackClosureSubspace K F₀) ∧
    (∀ W : Submodule ℝ (Fin n → ℝ),
      (F₀ : Set (Fin n → ℝ)) ⊆ (W : Set (Fin n → ℝ)) →
      (∀ (e : Ev), ∀ v ∈ W, (K e).mulVec v ∈ W) →
      pullbackClosureSubspace K F₀ ≤ W) ∧
    (∀ W : Submodule ℝ (Fin n → ℝ),
      (((F₀ : Set (Fin n → ℝ)) ⊆ (W : Set (Fin n → ℝ)) ∧
        (∀ (e : Ev), ∀ v ∈ W, (K e).mulVec v ∈ W) ∧
        (∀ W' : Submodule ℝ (Fin n → ℝ),
          (F₀ : Set (Fin n → ℝ)) ⊆ (W' : Set (Fin n → ℝ)) →
          (∀ (e : Ev), ∀ v ∈ W', (K e).mulVec v ∈ W') → W ≤ W')) ↔
        W = pullbackClosureSubspace K F₀)) ∧
    (pullbackClosureSubspace K F₀ =
      Submodule.span ℝ {g | ∃ (w : List Ev) (f : Fin n → ℝ),
        f ∈ F₀ ∧ g = (wordKernel K w).mulVec f}) := by
  rcases pullbackIterSubspace_exists_stabilization K F₀ with ⟨k₀, hk₀_le, hk₀_eq⟩
  rcases pullbackIterSubspace_invariant_and_const_of_eq K F₀ hk₀_eq with ⟨hinv_k₀, hconst_k₀⟩
  have hcl_eq : pullbackClosureSubspace K F₀ = pullbackIterSubspace K F₀ k₀ :=
    hconst_k₀ _ hk₀_le
  have hseed : (F₀ : Set (Fin n → ℝ)) ⊆ (pullbackClosureSubspace K F₀ : Set (Fin n → ℝ)) := by
    have h0_le : pullbackIterSubspace K F₀ 0 ≤ pullbackClosureSubspace K F₀ :=
      pullbackIterSubspace_mono K F₀ (Nat.zero_le _)
    exact Set.Subset.trans Submodule.subset_span h0_le
  have hinv : ∀ (e : Ev), ∀ v ∈ pullbackClosureSubspace K F₀,
      (K e).mulVec v ∈ pullbackClosureSubspace K F₀ := by
    rw [hcl_eq]
    exact hinv_k₀
  have hmin : ∀ W : Submodule ℝ (Fin n → ℝ),
      (F₀ : Set (Fin n → ℝ)) ⊆ (W : Set (Fin n → ℝ)) →
      (∀ (e : Ev), ∀ v ∈ W, (K e).mulVec v ∈ W) →
      pullbackClosureSubspace K F₀ ≤ W := by
    intro W hFW hKW
    have hall : ∀ m : ℕ, pullbackIterSubspace K F₀ m ≤ W := by
      intro m
      induction m with
      | zero => exact Submodule.span_le.mpr hFW
      | succ m ih =>
        refine sup_le ih (iSup_le fun e ↦ ?_)
        rintro _ ⟨v, hv, rfl⟩
        exact hKW e v (ih hv)
    exact hall _
  have huniq : ∀ W : Submodule ℝ (Fin n → ℝ),
      (((F₀ : Set (Fin n → ℝ)) ⊆ (W : Set (Fin n → ℝ)) ∧
        (∀ (e : Ev), ∀ v ∈ W, (K e).mulVec v ∈ W) ∧
        (∀ W' : Submodule ℝ (Fin n → ℝ),
          (F₀ : Set (Fin n → ℝ)) ⊆ (W' : Set (Fin n → ℝ)) →
          (∀ (e : Ev), ∀ v ∈ W', (K e).mulVec v ∈ W') → W ≤ W')) ↔
        W = pullbackClosureSubspace K F₀) := by
    intro W
    constructor
    · rintro ⟨hFW, hKW, hWmin⟩
      exact le_antisymm (hWmin _ hseed hinv) (hmin W hFW hKW)
    · rintro rfl
      exact ⟨hseed, hinv, hmin⟩
  have hword :
      pullbackClosureSubspace K F₀ =
        Submodule.span ℝ {g | ∃ (w : List Ev) (f : Fin n → ℝ),
          f ∈ F₀ ∧ g = (wordKernel K w).mulVec f} := by
    set W_word := Submodule.span ℝ {g | ∃ (w : List Ev) (f : Fin n → ℝ),
      f ∈ F₀ ∧ g = (wordKernel K w).mulVec f}
    apply le_antisymm
    · refine hmin W_word ?_ ?_
      · intro f hf
        refine Submodule.subset_span ⟨[], f, hf, ?_⟩
        simp [wordKernel]
      · intro e v hv
        have hmap : (Matrix.mulVecLin (K e)) v ∈ W_word := by
          refine Submodule.span_induction ?_ ?_ ?_ ?_ hv
          · rintro _ ⟨w, f, hf, rfl⟩
            refine Submodule.subset_span ⟨e :: w, f, hf, ?_⟩
            change (K e).mulVec ((wordKernel K w).mulVec f) =
              (K e * wordKernel K w).mulVec f
            rw [mulVec_mul_eq]
          · simp
          · intro x y _ _ hx hy
            rw [map_add]
            exact W_word.add_mem hx hy
          · intro c x _ hx
            rw [map_smul]
            exact W_word.smul_mem c hx
        exact hmap
    · rw [Submodule.span_le]
      rintro _ ⟨w, f, hf, rfl⟩
      induction w with
      | nil =>
        simpa [wordKernel] using hseed hf
      | cons e w ih =>
        change (K e * wordKernel K w).mulVec f ∈ pullbackClosureSubspace K F₀
        rw [mulVec_mul_eq]
        exact hinv e _ ih
  exact ⟨⟨k₀, hk₀_le, hk₀_eq, hcl_eq⟩, hseed, hinv, hmin, huniq, hword⟩

/-- Exact dimension `r = Module.finrank ℝ (pullbackClosureSubspace K F₀)` of the stabilized closure. -/
abbrev pullbackClosureDim {n : ℕ} {Ev : Type*}
    (K : Ev → Matrix (Fin n) (Fin n) ℝ) (F₀ : Finset (Fin n → ℝ)) : ℕ :=
  Module.finrank ℝ (pullbackClosureSubspace K F₀)

/-- Extracted `Fin r`-indexed basis of `pullbackClosureSubspace K F₀`. -/
def pullbackClosureBasis {n : ℕ} {Ev : Type*}
    (K : Ev → Matrix (Fin n) (Fin n) ℝ) (F₀ : Finset (Fin n → ℝ)) :
    Module.Basis (Fin (pullbackClosureDim K F₀)) ℝ (pullbackClosureSubspace K F₀) :=
  Module.finBasis ℝ (pullbackClosureSubspace K F₀)

/-- Basis matrix `B : Matrix (Fin n) (Fin r) ℝ` packing `pullbackClosureBasis K F₀` as columns. -/
def closureBasisMatrix {n : ℕ} {Ev : Type*}
    (K : Ev → Matrix (Fin n) (Fin n) ℝ) (F₀ : Finset (Fin n → ℝ)) :
    Matrix (Fin n) (Fin (pullbackClosureDim K F₀)) ℝ :=
  fun i j ↦ ((pullbackClosureBasis K F₀ j) : Fin n → ℝ) i

lemma closureBasisMatrix_mulVec_eq {n : ℕ} {Ev : Type*}
    (K : Ev → Matrix (Fin n) (Fin n) ℝ) (F₀ : Finset (Fin n → ℝ))
    (c : Fin (pullbackClosureDim K F₀) → ℝ) :
    (closureBasisMatrix K F₀).mulVec c =
      ((∑ j : Fin (pullbackClosureDim K F₀), c j • pullbackClosureBasis K F₀ j) : Fin n → ℝ) := by
  ext i
  simp [closureBasisMatrix, Matrix.mulVec, dotProduct, mul_comm]

/-- Full column rank (`Function.Injective B.mulVec`, `LinearIndependent ℝ Bᵀ`, and `B.rank = r`)
and exact column-space range `range(B.mulVecLin) = pullbackClosureSubspace K F₀`. -/
theorem closureBasisMatrix_full_column_rank {n : ℕ} {Ev : Type*}
    (K : Ev → Matrix (Fin n) (Fin n) ℝ) (F₀ : Finset (Fin n → ℝ)) :
    Function.Injective (closureBasisMatrix K F₀).mulVec ∧
      LinearIndependent ℝ (closureBasisMatrix K F₀).transpose ∧
      LinearMap.range (Matrix.mulVecLin (closureBasisMatrix K F₀)) =
        pullbackClosureSubspace K F₀ ∧
      (closureBasisMatrix K F₀).rank = pullbackClosureDim K F₀ := by
  set b := pullbackClosureBasis K F₀
  set B := closureBasisMatrix K F₀
  have hinj : Function.Injective B.mulVec := by
    intro c₁ c₂ heq
    rw [closureBasisMatrix_mulVec_eq, closureBasisMatrix_mulVec_eq] at heq
    have hsub :
        (∑ j, c₁ j • b j) = (∑ j, c₂ j • b j) := by
      apply Subtype.ext
      simpa only [Submodule.coe_sum, Submodule.coe_smul, b] using heq
    ext k
    have hrepr := congrArg (fun v ↦ (b.repr v) k) hsub
    simp [map_sum, map_smul, Finsupp.single_apply] at hrepr
    exact hrepr
  have hli : LinearIndependent ℝ B.transpose := by
    change LinearIndependent ℝ (fun j ↦ fun i ↦ B i j)
    rw [Fintype.linearIndependent_iff]
    intro c hc
    have h0 : B.mulVec c = B.mulVec 0 := by
      ext i
      have hi := congrFun hc i
      simp only [Finset.sum_apply, Pi.smul_apply, smul_eq_mul] at hi
      simp only [Matrix.mulVec, dotProduct, Pi.zero_apply, mul_zero, Finset.sum_const_zero]
      simpa [mul_comm] using hi
    exact congrFun (hinj h0)
  have hrange : LinearMap.range (Matrix.mulVecLin B) = pullbackClosureSubspace K F₀ := by
    ext v
    simp only [LinearMap.mem_range, Matrix.mulVecLin_apply]
    constructor
    · rintro ⟨c, rfl⟩
      rw [closureBasisMatrix_mulVec_eq]
      simpa only [Submodule.coe_sum, Submodule.coe_smul, b] using (∑ j, c j • b j).2
    · intro hv
      refine ⟨fun j ↦ (b.repr ⟨v, hv⟩) j, ?_⟩
      rw [closureBasisMatrix_mulVec_eq]
      have hsum : (∑ j, (b.repr ⟨v, hv⟩) j • b j) = ⟨v, hv⟩ := b.sum_repr ⟨v, hv⟩
      simpa only [Submodule.coe_sum, Submodule.coe_smul, b] using congrArg Subtype.val hsum
  have hrank : B.rank = pullbackClosureDim K F₀ := by
    rw [Matrix.rank, hrange]
  exact ⟨hinj, hli, hrange, hrank⟩

/-- Derived coordinate representation `c(v) ∈ ℝ^r` of any vector `v ∈ pullbackClosureSubspace K F₀`. -/
def closureCoordVec {n : ℕ} {Ev : Type*}
    (K : Ev → Matrix (Fin n) (Fin n) ℝ) (F₀ : Finset (Fin n → ℝ))
    (v : Fin n → ℝ) (hv : v ∈ pullbackClosureSubspace K F₀) :
    Fin (pullbackClosureDim K F₀) → ℝ :=
  fun j ↦ ((pullbackClosureBasis K F₀).repr ⟨v, hv⟩) j

lemma closureBasisMatrix_mulVec_coordVec {n : ℕ} {Ev : Type*}
    (K : Ev → Matrix (Fin n) (Fin n) ℝ) (F₀ : Finset (Fin n → ℝ))
    (v : Fin n → ℝ) (hv : v ∈ pullbackClosureSubspace K F₀) :
    (closureBasisMatrix K F₀).mulVec (closureCoordVec K F₀ v hv) = v := by
  rw [closureBasisMatrix_mulVec_eq]
  have hsum := (pullbackClosureBasis K F₀).sum_repr ⟨v, hv⟩
  simpa only [Submodule.coe_sum, Submodule.coe_smul, closureCoordVec] using
    congrArg Subtype.val hsum

/-- Derived reduced operator matrix `M_e ∈ ℝ^{r × r}` on `pullbackClosureSubspace K F₀`. -/
def closureCoordMatrix {n : ℕ} {Ev : Type*}
    (K : Ev → Matrix (Fin n) (Fin n) ℝ) (F₀ : Finset (Fin n → ℝ)) (e : Ev) :
    Matrix (Fin (pullbackClosureDim K F₀)) (Fin (pullbackClosureDim K F₀)) ℝ :=
  let hinv := (pullbackClosureSubspace_unique_minimal K F₀).2.2.1
  let b := pullbackClosureBasis K F₀
  fun l j ↦ closureCoordVec K F₀ ((K e).mulVec (b j).1) (hinv e (b j).1 (b j).2) l

/-- **Theorem 2D(2) (Derived Existence & Uniqueness of Coordinate Matrices `K e * B = B * M e`)**:
For every event `e : Ev`, `closureCoordMatrix K F₀ e` is the **unique** `r × r` matrix `M_e`
satisfying `K e * B = B * M_e`. -/
theorem existsUnique_closureCoordMatrix {n : ℕ} {Ev : Type*}
    (K : Ev → Matrix (Fin n) (Fin n) ℝ) (F₀ : Finset (Fin n → ℝ)) (e : Ev) :
    (K e * closureBasisMatrix K F₀ =
      closureBasisMatrix K F₀ * closureCoordMatrix K F₀ e) ∧
    (∃! M_e : Matrix (Fin (pullbackClosureDim K F₀)) (Fin (pullbackClosureDim K F₀)) ℝ,
      K e * closureBasisMatrix K F₀ = closureBasisMatrix K F₀ * M_e) := by
  set B := closureBasisMatrix K F₀
  set M_e := closureCoordMatrix K F₀ e
  have hinv := (pullbackClosureSubspace_unique_minimal K F₀).2.2.1
  have hinj := (closureBasisMatrix_full_column_rank K F₀).1
  have hKB : K e * B = B * M_e := by
    ext i j
    have hcol :
        (B.mulVec (fun l ↦ M_e l j)) i =
          ((K e).mulVec ((pullbackClosureBasis K F₀ j) : Fin n → ℝ)) i :=
      congrFun (closureBasisMatrix_mulVec_coordVec K F₀
        ((K e).mulVec (pullbackClosureBasis K F₀ j).1)
        (hinv e _ (pullbackClosureBasis K F₀ j).2)) i
    simpa only [Matrix.mul_apply, Matrix.mulVec, dotProduct, B, closureBasisMatrix] using hcol.symm
  refine ⟨hKB, ⟨M_e, hKB, fun M' hM' ↦ ?_⟩⟩
  have hBM : B * M' = B * M_e := hM'.symm.trans hKB
  have hcol_eq : ∀ j, (fun l ↦ M' l j) = (fun l ↦ M_e l j) := by
    intro j
    apply hinj
    ext i
    have hi := congrArg (fun A ↦ A i j) hBM
    simpa only [Matrix.mul_apply, Matrix.mulVec, dotProduct] using hi
  ext l j
  exact congrFun (hcol_eq j) l

/-- **Theorem 2D(2) (Constructive End-to-End Instantiated Posterior Coordinate Update, Eq. 4.1i)**:
Starting only from operators `K : Ev → Matrix (Fin n) (Fin n) ℝ` and seed set `F₀` containing `1`:
1. Extracts `B = closureBasisMatrix K F₀` (`rank B = r`) and unique `M = closureCoordMatrix K F₀`
   with `K e * B = B * M e`, plus unique `c₁` with `B *ᵥ c₁ = 1`;
2. At the **actual positive branch probability** `q_e = (p ᵥ* K e) ⬝ᵥ 1 > 0`, proves
   `q_e = (z_t ᵥ* M e) ⬝ᵥ c₁ > 0`, exact normalization `p_post ⬝ᵥ 1 = 1` of the Bayes posterior
   `p_post = (1 / q_e) • (p ᵥ* K e)`, and the instantiated posterior coordinate update
   `((p ᵥ* B) ᵥ* M e) / q_e = ((p ᵥ* K e) / q_e) ᵥ* B` (`z_{t+1} = (z_t ᵥ* M e) / (z_t ᵥ* M e ⬝ᵥ c₁)`). -/
theorem thm2D_2_constructive_closure_instantiated_posterior_update
    {n : ℕ} {Ev : Type*}
    (K : Ev → Matrix (Fin n) (Fin n) ℝ) (F₀ : Finset (Fin n → ℝ))
    (hone : (1 : Fin n → ℝ) ∈ F₀)
    (p : Fin n → ℝ) (e : Ev)
    (hq_pos : 0 < dotProduct (Matrix.vecMul p (K e)) 1) :
    let B := closureBasisMatrix K F₀
    let M := closureCoordMatrix K F₀
    let hseed := (pullbackClosureSubspace_unique_minimal K F₀).2.1
    let c₁ := closureCoordVec K F₀ 1 (hseed hone)
    let z := Matrix.vecMul p B
    let q_e := dotProduct (Matrix.vecMul p (K e)) 1
    let p_post : Fin n → ℝ := fun i ↦ (Matrix.vecMul p (K e)) i / q_e
    B.mulVec c₁ = 1 ∧
      q_e = dotProduct (Matrix.vecMul z (M e)) c₁ ∧
      0 < dotProduct (Matrix.vecMul z (M e)) c₁ ∧
      dotProduct p_post 1 = 1 ∧
      (fun j ↦ (Matrix.vecMul z (M e)) j / q_e) = Matrix.vecMul p_post B ∧
      (fun j ↦ (Matrix.vecMul z (M e)) j / dotProduct (Matrix.vecMul z (M e)) c₁) =
        Matrix.vecMul p_post B := by
  intro B M hseed c₁ z q_e p_post
  have hc₁ : B.mulVec c₁ = 1 := closureBasisMatrix_mulVec_coordVec K F₀ 1 (hseed hone)
  have hKB : ∀ e' : Ev, K e' * B = B * M e' :=
    fun e' ↦ (existsUnique_closureCoordMatrix K F₀ e').1
  have hrec := linear_predictive_closure_recursion K B M hKB c₁ hc₁
    (fun (f : {f // f ∈ F₀}) ↦ f.1)
    (fun f ↦ closureCoordVec K F₀ f.1 (hseed f.2))
    (fun f ↦ closureBasisMatrix_mulVec_coordVec K F₀ f.1 (hseed f.2))
    p
  have hqe_eq : q_e = dotProduct (Matrix.vecMul z (M e)) c₁ := hrec.1 e
  have hqe_ne : q_e ≠ 0 := ne_of_gt hq_pos
  have hpost_norm : dotProduct p_post 1 = 1 := by
    have hrew : dotProduct p_post 1 = (∑ i : Fin n, (Matrix.vecMul p (K e)) i) / q_e := by
      simp only [dotProduct, p_post, Pi.one_apply, mul_one, div_eq_mul_inv]
      rw [← Finset.sum_mul]
    have hq_sum : q_e = ∑ i : Fin n, (Matrix.vecMul p (K e)) i := by
      simp [q_e, dotProduct]
    rw [hrew, ← hq_sum, div_self hqe_ne]
  have hpost_smul : p_post = (1 / q_e) • Matrix.vecMul p (K e) := by
    ext i
    simp only [p_post, Pi.smul_apply, smul_eq_mul, div_eq_mul_inv]
    ring
  have hcoord_upd : (fun j ↦ (Matrix.vecMul z (M e)) j / q_e) = Matrix.vecMul p_post B := by
    rw [hpost_smul, hrec.2.1 e q_e]
    ext j
    simp only [Pi.smul_apply, smul_eq_mul, div_eq_mul_inv]
    ring
  refine ⟨hc₁, hqe_eq, hqe_eq ▸ hq_pos, hpost_norm, hcoord_upd, ?_⟩
  rw [← hqe_eq]
  exact hcoord_upd

/-! ### Counterexample C58 Constructive Upgrade: Single Fixed Interior Prior Reaching All `2^d` Point Masses -/

/-- Explicit list of all coordinates `[0, 1, ..., m - 1]` in `Fin m`. -/
def c58CoordList : (m : ℕ) → List (Fin m)
  | 0 => []
  | m + 1 => (0 : Fin (m + 1)) :: (c58CoordList m).map Fin.succ

lemma mem_c58CoordList {m : ℕ} (k : Fin m) : k ∈ c58CoordList m := by
  induction m with
  | zero => exact Fin.elim0 k
  | succ m ih =>
    refine Fin.cases ?_ (fun j ↦ ?_) k
    · exact List.mem_cons_self
    · exact List.mem_cons_of_mem _ (List.mem_map.mpr ⟨j, ih j, rfl⟩)

/-- Single-bit observation operator `K_{k, b}` on `(Fin d → Bool)`. -/
def c58ObsOp {d : ℕ} (ev : Fin d × Bool) : Matrix (Fin d → Bool) (Fin d → Bool) ℝ :=
  fun x x' ↦ if x = x' ∧ x ev.1 = ev.2 then 1 else 0

/-- Multi-step single-bit observation word operator on `(Fin d → Bool)`. -/
def c58WordOp {d : ℕ} : List (Fin d × Bool) → Matrix (Fin d → Bool) (Fin d → Bool) ℝ
  | [] => 1
  | ev :: w => c58ObsOp ev * c58WordOp w

/-- Length-`d` single-bit observation sequence reading every coordinate of `y : Fin d → Bool`. -/
def c58FullObsWord {d : ℕ} (y : Fin d → Bool) : List (Fin d × Bool) :=
  (c58CoordList d).map fun k ↦ (k, y k)

lemma c58WordOp_map_coords {d : ℕ} (y : Fin d → Bool) (L : List (Fin d)) :
    c58WordOp (L.map fun k ↦ (k, y k)) =
      fun x x' : Fin d → Bool ↦ if x = x' ∧ (∀ k ∈ L, x k = y k) then (1 : ℝ) else 0 := by
  induction L with
  | nil =>
    ext x x'
    simp [c58WordOp, Matrix.one_apply]
  | cons k₀ L ih =>
    ext x x'
    change (∑ z : Fin d → Bool, c58ObsOp (k₀, y k₀) x z *
      c58WordOp (L.map fun k ↦ (k, y k)) z x') = _
    simp only [ih, c58ObsOp]
    by_cases hxx' : x = x'
    · subst hxx'
      have hcollapse :
          (∑ z : Fin d → Bool,
            (if x = z ∧ x k₀ = y k₀ then (1 : ℝ) else 0) *
              (if z = x ∧ ∀ k ∈ L, z k = y k then 1 else 0)) =
          (if x k₀ = y k₀ then (1 : ℝ) else 0) *
            (if ∀ k ∈ L, x k = y k then 1 else 0) := by
        rw [← Finset.add_sum_erase Finset.univ _ (Finset.mem_univ x)]
        have herase :
            ∑ z ∈ Finset.univ.erase x,
              (if x = z ∧ x k₀ = y k₀ then (1 : ℝ) else 0) *
                (if z = x ∧ ∀ k ∈ L, z k = y k then 1 else 0) = 0 := by
          refine Finset.sum_eq_zero fun z hz ↦ ?_
          have hne : z ≠ x := (Finset.mem_erase.mp hz).1
          simp [hne]
        rw [herase, add_zero]
        simp
      rw [hcollapse]
      by_cases hk0 : x k₀ = y k₀ <;> by_cases hL : ∀ k ∈ L, x k = y k <;>
        simp [hk0, hL]
    · refine Eq.trans (Finset.sum_eq_zero fun z _ ↦ ?_) ?_
      · by_cases hxz : x = z
        · subst hxz
          simp [hxx']
        · simp [hxz]
      · simp [hxx']

lemma c58WordOp_fullObsWord {d : ℕ} (y : Fin d → Bool) :
    c58WordOp (c58FullObsWord y) =
      fun x x' : Fin d → Bool ↦ if x = y ∧ x' = y then (1 : ℝ) else 0 := by
  unfold c58FullObsWord
  rw [c58WordOp_map_coords]
  ext x x'
  have hiff : (x = x' ∧ ∀ k ∈ c58CoordList d, x k = y k) ↔ (x = y ∧ x' = y) := by
    constructor
    · rintro ⟨rfl, hall⟩
      have hxy : x = y := funext fun k ↦ hall k (mem_c58CoordList k)
      exact ⟨hxy, hxy⟩
    · rintro ⟨rfl, rfl⟩
      exact ⟨rfl, fun _ _ ↦ rfl⟩
  simp only [hiff]

/-- **Counterexample C58 (Single Fixed Strictly Interior Product Prior Reaching All `2^d` Point
Masses & Forcing `finrank V_cl = 2^d`)**:
Fix **one single** strictly interior parameter vector `theta₀ : Fin d → (0, 1)` and its product
prior `p₀ = productDist theta₀`:
1. Along single-bit observation sequence `c58FullObsWord y`, **every** assignment `y : Fin d → Bool`
   has strictly positive branch probability `q_y = p₀(y) > 0` from `p₀` and reaches the exact point
   mass `δ_y = productDist (pointMarginal y)`;
2. Pairing those `2^d` posteriors reached from the single prior `p₀` against the `2^d` future-check
   pullbacks `(c58WordOp (c58FullObsWord z)) *ᵥ 1` realizes the full `2^d × 2^d` identity matrix;
3. For any indexing `eqv : Fin (2 ^ d) ≃ (Fin d → Bool)`, the minimal `{K_{k,b}}`-invariant closure
   `pullbackClosureSubspace` containing `1` equals `⊤` and has `Module.finrank = 2 ^ d`. -/
theorem c58_single_interior_prior_reaches_all_diracs_and_finrank
    {d : ℕ} (theta₀ : Fin d → ℝ)
    (htheta₀ : ∀ i : Fin d, 0 < theta₀ i ∧ theta₀ i < 1)
    (eqv : Fin (2 ^ d) ≃ (Fin d → Bool))
    (F₀ : Finset (Fin (2 ^ d) → ℝ))
    (hone : (1 : Fin (2 ^ d) → ℝ) ∈ F₀) :
    let p₀ := productDist theta₀
    let q_branch : (Fin d → Bool) → ℝ := fun y ↦
      dotProduct (Matrix.vecMul p₀ (c58WordOp (c58FullObsWord y))) 1
    let p_reached : (Fin d → Bool) → (Fin d → Bool) → ℝ := fun y x ↦
      (Matrix.vecMul p₀ (c58WordOp (c58FullObsWord y))) x / q_branch y
    let futureCheck : (Fin d → Bool) → (Fin d → Bool) → ℝ := fun z ↦
      (c58WordOp (c58FullObsWord z)).mulVec 1
    let K_fin : (Fin d × Bool) → Matrix (Fin (2 ^ d)) (Fin (2 ^ d)) ℝ :=
      fun ev i j ↦ c58ObsOp ev (eqv i) (eqv j)
    (∀ y : Fin d → Bool,
      q_branch y = p₀ y ∧ 0 < q_branch y ∧ p_reached y = productDist (pointMarginal y)) ∧
    (Matrix.of (fun y z : Fin d → Bool ↦ dotProduct (p_reached y) (futureCheck z)) =
      (1 : Matrix (Fin d → Bool) (Fin d → Bool) ℝ)) ∧
    (pullbackClosureSubspace K_fin F₀ = ⊤ ∧
      Module.finrank ℝ (pullbackClosureSubspace K_fin F₀) = 2 ^ d) := by
  intro p₀ q_branch p_reached futureCheck K_fin
  have hp₀_pos : ∀ y : Fin d → Bool, 0 < p₀ y := by
    intro y
    unfold p₀ productDist
    refine Finset.prod_pos fun i _ ↦ ?_
    rcases htheta₀ i with ⟨h0, h1⟩
    cases y i
    · simp; linarith
    · simp [h0]
  have hvec_obs : ∀ y x : Fin d → Bool,
      (Matrix.vecMul p₀ (c58WordOp (c58FullObsWord y))) x = if x = y then p₀ y else 0 := by
    intro y x
    rw [c58WordOp_fullObsWord]
    simp only [Matrix.vecMul, dotProduct]
    by_cases hxy : x = y
    · subst hxy
      rw [← Finset.add_sum_erase Finset.univ _ (Finset.mem_univ x)]
      have herase :
          ∑ z ∈ Finset.univ.erase x, p₀ z * (if z = x ∧ x = x then (1 : ℝ) else 0) = 0 :=
        Finset.sum_eq_zero fun z hz ↦ by simp [(Finset.mem_erase.mp hz).1]
      rw [herase, add_zero]
      simp
    · refine Eq.trans (Finset.sum_eq_zero fun z _ ↦ ?_) (by simp [hxy])
      simp [hxy]
  have hq_eq : ∀ y : Fin d → Bool, q_branch y = p₀ y := by
    intro y
    dsimp [q_branch]
    simp only [dotProduct, hvec_obs y, Pi.one_apply, mul_one]
    simp
  have hreached : ∀ y : Fin d → Bool, p_reached y = productDist (pointMarginal y) := by
    intro y
    ext x
    dsimp [p_reached]
    rw [hvec_obs y x, hq_eq y, (c58_pointMarginal_verification_matrix d).1 y x]
    by_cases hxy : x = y
    · simp [hxy, div_self (ne_of_gt (hp₀_pos y))]
    · simp [hxy]
  have hcheck : ∀ z : Fin d → Bool, futureCheck z = verifyTest z := by
    intro z
    ext x
    dsimp [futureCheck]
    rw [c58WordOp_fullObsWord]
    simp only [Matrix.mulVec, dotProduct, Pi.one_apply, mul_one, verifyTest]
    by_cases hxz : x = z
    · subst hxz
      rw [← Finset.add_sum_erase Finset.univ _ (Finset.mem_univ x)]
      have herase :
          ∑ w ∈ Finset.univ.erase x, (if x = x ∧ w = x then (1 : ℝ) else 0) = 0 :=
        Finset.sum_eq_zero fun w hw ↦ by simp [(Finset.mem_erase.mp hw).1]
      rw [herase, add_zero]
      simp
    · refine Eq.trans (Finset.sum_eq_zero fun w _ ↦ ?_) (by simp [hxz])
      simp [hxz]
  have hmat :
      Matrix.of (fun y z : Fin d → Bool ↦ dotProduct (p_reached y) (futureCheck z)) =
        (1 : Matrix (Fin d → Bool) (Fin d → Bool) ℝ) := by
    simp_rw [hreached, hcheck]
    exact (c58_pointMarginal_verification_matrix d).2
  have hword_fin : ∀ (w : List (Fin d × Bool)) (i j : Fin (2 ^ d)),
      wordKernel K_fin w i j = c58WordOp w (eqv i) (eqv j) := by
    intro w
    induction w with
    | nil =>
      intro i j
      simp [wordKernel, c58WordOp, Matrix.one_apply, eqv.injective.eq_iff]
    | cons ev w ih =>
      intro i j
      change (∑ k : Fin (2 ^ d), K_fin ev i k * wordKernel K_fin w k j) =
        ∑ x : Fin d → Bool, c58ObsOp ev (eqv i) x * c58WordOp w x (eqv j)
      simp only [ih, K_fin]
      exact eqv.sum_comp (fun x ↦ c58ObsOp ev (eqv i) x * c58WordOp w x (eqv j))
  have hcl_top : pullbackClosureSubspace K_fin F₀ = ⊤ := by
    rw [eq_top_iff]
    intro g _
    have hbasis_mem : ∀ k : Fin (2 ^ d),
        (fun i : Fin (2 ^ d) ↦ if i = k then (1 : ℝ) else 0) ∈
          pullbackClosureSubspace K_fin F₀ := by
      intro k
      rcases pullbackClosureSubspace_unique_minimal K_fin F₀ with ⟨_, _, _, _, _, hword_span⟩
      rw [hword_span]
      refine Submodule.subset_span ⟨c58FullObsWord (eqv k), 1, hone, ?_⟩
      ext i
      have hmul :
          ((wordKernel K_fin (c58FullObsWord (eqv k))).mulVec 1) i =
            ((c58WordOp (c58FullObsWord (eqv k))).mulVec 1) (eqv i) := by
        simp only [Matrix.mulVec, dotProduct, Pi.one_apply, mul_one, hword_fin]
        exact eqv.sum_comp (fun x' ↦ c58WordOp (c58FullObsWord (eqv k)) (eqv i) x')
      rw [hmul]
      change (if i = k then (1 : ℝ) else 0) = futureCheck (eqv k) (eqv i)
      rw [hcheck (eqv k)]
      simp [verifyTest, eqv.injective.eq_iff]
    have hg_sum : g = ∑ k : Fin (2 ^ d), g k • (fun i : Fin (2 ^ d) ↦ if i = k then (1 : ℝ) else 0) := by
      ext i
      simp
    rw [hg_sum]
    exact Submodule.sum_mem _ fun k _ ↦ Submodule.smul_mem _ (g k) (hbasis_mem k)
  have hfinrank : Module.finrank ℝ (pullbackClosureSubspace K_fin F₀) = 2 ^ d := by
    rw [hcl_top, finrank_top, Module.finrank_fintype_fun_eq_card, Fintype.card_fin]
  exact ⟨fun y ↦ ⟨hq_eq y, (hq_eq y).symm ▸ hp₀_pos y, hreached y⟩, hmat, ⟨hcl_top, hfinrank⟩⟩

end Theorem2DPart2

/-! ## §3. Theorem 2D(3): Local Scope Pullback (Eq. 4.1j), Anchored Basis (Eq. 4.1k), and C59 -/

section Theorem2DPart3

/-- `g : (∀ i, D i) → ℝ` depends only on coordinates in `S ⊆ Fin d`. -/
def DependsOnlyOn {d : ℕ} {D : Fin d → Type*} (S : Finset (Fin d))
    (g : (∀ i : Fin d, D i) → ℝ) : Prop :=
  ∀ x y : (∀ i : Fin d, D i), (∀ i ∈ S, x i = y i) → g x = g y

lemma dependsOnlyOn_mono {d : ℕ} {D : Fin d → Type*} {S T : Finset (Fin d)}
    (hST : S ⊆ T) {g : (∀ i : Fin d, D i) → ℝ} (hg : DependsOnlyOn S g) :
    DependsOnlyOn T g :=
  fun x y hxy ↦ hg x y (fun i hi ↦ hxy i (hST hi))

/-- Factored conditional-independence transition kernel
`T(x, x') = ∏_{j=1}^d T_loc(j, x|_{P(j)}, x'_j)`. -/
def factoredTrans {d : ℕ} {D : Fin d → Type*} {P : Fin d → Finset (Fin d)}
    (T_loc : ∀ j : Fin d, (∀ i : P j, D i.1) → D j → ℝ)
    (x x' : ∀ i : Fin d, D i) : ℝ :=
  ∏ j : Fin d, T_loc j (fun i : P j ↦ x i.1) (x' j)

/-- Backward pullback `(K f)(x) = ∑_{x'} T(x, x') * ℓ(x') * f(x')`. -/
def localPullback {d : ℕ} {D : Fin d → Type*} [∀ i, Fintype (D i)]
    {P : Fin d → Finset (Fin d)}
    (T_loc : ∀ j : Fin d, (∀ i : P j, D i.1) → D j → ℝ)
    (ℓ f : (∀ i : Fin d, D i) → ℝ) (x : ∀ i : Fin d, D i) : ℝ :=
  ∑ x' : (∀ i : Fin d, D i), factoredTrans T_loc x x' * ℓ x' * f x'

/-- Parent pullback scope `L(S) = ⋃_{j ∈ S ∪ H} P(j)` (Eq. 4.1j). -/
def parentPullbackScope {d : ℕ} (P : Fin d → Finset (Fin d))
    (S H : Finset (Fin d)) : Finset (Fin d) :=
  (S ∪ H).biUnion P

/-- Bijection splitting global assignments `(∀ i, D i)` into coordinates inside `U` and `Uᶜ`. -/
def splitCoords {d : ℕ} {D : Fin d → Type*} (U : Finset (Fin d)) :
    (∀ i : Fin d, D i) ≃
      (∀ i : U, D i.1) × (∀ i : (Uᶜ : Finset (Fin d)), D i.1) where
  toFun x' := (fun i ↦ x' i.1, fun i ↦ x' i.1)
  invFun p i := if h : i ∈ U then p.1 ⟨i, h⟩ else p.2 ⟨i, Finset.mem_compl.mpr h⟩
  left_inv x' := by
    ext i
    by_cases h : i ∈ U <;> simp [h]
  right_inv p := by
    rcases p with ⟨p₁, p₂⟩
    apply Prod.ext
    · ext ⟨i, hi⟩; simp [hi]
    · ext ⟨i, hi⟩
      have hni : i ∉ U := Finset.mem_compl.mp hi
      simp [hni]

/-- Exact marginalization of `(S ∪ H)ᶜ` coordinates in `localPullback` for any fixed outside
padding `z_out`. -/
lemma localPullback_marginalize_outside {d : ℕ} {D : Fin d → Type*} [∀ i, Fintype (D i)]
    {P : Fin d → Finset (Fin d)}
    (T_loc : ∀ j : Fin d, (∀ i : P j, D i.1) → D j → ℝ)
    (hT_norm : ∀ (j : Fin d) (pa : ∀ i : P j, D i.1), ∑ v : D j, T_loc j pa v = 1)
    {H S : Finset (Fin d)} {ℓ f : (∀ i : Fin d, D i) → ℝ}
    (hℓ : DependsOnlyOn H ℓ) (hf : DependsOnlyOn S f)
    (z_out : ∀ i : ((S ∪ H)ᶜ : Finset (Fin d)), D i.1)
    (x : ∀ i : Fin d, D i) :
    localPullback T_loc ℓ f x =
      ∑ u_in : (∀ i : (S ∪ H : Finset (Fin d)), D i.1),
        (∏ j : (S ∪ H : Finset (Fin d)), T_loc j.1 (fun i : P j.1 ↦ x i.1) (u_in j)) *
          ℓ ((splitCoords (S ∪ H)).symm (u_in, z_out)) *
          f ((splitCoords (S ∪ H)).symm (u_in, z_out)) := by
  let U : Finset (Fin d) := S ∪ H
  unfold localPullback
  rw [← (splitCoords (D := D) U).symm.sum_comp]
  rw [Fintype.sum_prod_type]
  refine Finset.sum_congr rfl fun u_in _ ↦ ?_
  have hagree :
      ∀ u_out : (∀ i : (Uᶜ : Finset (Fin d)), D i.1),
        ∀ i ∈ U,
          (splitCoords U).symm (u_in, u_out) i = (splitCoords U).symm (u_in, z_out) i := by
    intro u_out i hi
    simp [splitCoords, hi]
  have hℓ_eq :
      ∀ u_out, ℓ ((splitCoords U).symm (u_in, u_out)) = ℓ ((splitCoords U).symm (u_in, z_out)) :=
    fun u_out ↦ hℓ _ _ (fun i hi ↦ hagree u_out i (Finset.mem_union_right S hi))
  have hf_eq :
      ∀ u_out, f ((splitCoords U).symm (u_in, u_out)) = f ((splitCoords U).symm (u_in, z_out)) :=
    fun u_out ↦ hf _ _ (fun i hi ↦ hagree u_out i (Finset.mem_union_left H hi))
  have hfact :
      ∀ u_out : (∀ i : (Uᶜ : Finset (Fin d)), D i.1),
        factoredTrans T_loc x ((splitCoords U).symm (u_in, u_out)) =
          (∏ j : U, T_loc j.1 (fun i : P j.1 ↦ x i.1) (u_in j)) *
            (∏ j : (Uᶜ : Finset (Fin d)), T_loc j.1 (fun i : P j.1 ↦ x i.1) (u_out j)) := by
    intro u_out
    unfold factoredTrans
    rw [← Finset.union_compl U, Finset.prod_union disjoint_compl_right]
    congr 1
    · rw [← Finset.prod_coe_sort U]
      refine Finset.prod_congr rfl fun ⟨j, hj⟩ _ ↦ ?_
      simp [splitCoords, hj]
    · rw [← Finset.prod_coe_sort Uᶜ]
      refine Finset.prod_congr rfl fun ⟨j, hj⟩ _ ↦ ?_
      have hnj : j ∉ U := Finset.mem_compl.mp hj
      simp [splitCoords, hnj]
  have hterm :
      ∀ u_out : (∀ i : (Uᶜ : Finset (Fin d)), D i.1),
        factoredTrans T_loc x ((splitCoords U).symm (u_in, u_out)) *
            ℓ ((splitCoords U).symm (u_in, u_out)) *
            f ((splitCoords U).symm (u_in, u_out)) =
          ((∏ j : U, T_loc j.1 (fun i : P j.1 ↦ x i.1) (u_in j)) *
              ℓ ((splitCoords U).symm (u_in, z_out)) *
              f ((splitCoords U).symm (u_in, z_out))) *
            (∏ j : (Uᶜ : Finset (Fin d)), T_loc j.1 (fun i : P j.1 ↦ x i.1) (u_out j)) := by
    intro u_out
    rw [hfact u_out, hℓ_eq u_out, hf_eq u_out]
    ring
  simp_rw [hterm, ← Finset.mul_sum]
  have hout_one :
      (∑ u_out : (∀ i : (Uᶜ : Finset (Fin d)), D i.1),
        ∏ j : (Uᶜ : Finset (Fin d)), T_loc j.1 (fun i : P j.1 ↦ x i.1) (u_out j)) = 1 := by
    rw [← Fintype.prod_sum
      (fun (j : (Uᶜ : Finset (Fin d))) (v : D j.1) ↦ T_loc j.1 (fun i : P j.1 ↦ x i.1) v)]
    exact Finset.prod_eq_one fun j _ ↦ hT_norm j.1 _
  rw [hout_one, mul_one]

/-- **Theorem 2D(3) (Local Scope Pullback Lemma, Eq. 4.1j)**:
If `ℓ` depends only on `H` and `f` depends only on `S`, then `(∑ x', T(x, x') * ℓ(x') * f(x'))`
depends only on parent coordinates `L = (S ∪ H).biUnion P`. -/
theorem local_scope_pullback_dependsOnlyOn {d : ℕ} {D : Fin d → Type*} [∀ i, Fintype (D i)]
    {P : Fin d → Finset (Fin d)}
    (T_loc : ∀ j : Fin d, (∀ i : P j, D i.1) → D j → ℝ)
    (hT_norm : ∀ (j : Fin d) (pa : ∀ i : P j, D i.1), ∑ v : D j, T_loc j pa v = 1)
    {H S : Finset (Fin d)} {ℓ f : (∀ i : Fin d, D i) → ℝ}
    (hℓ : DependsOnlyOn H ℓ) (hf : DependsOnlyOn S f) :
    DependsOnlyOn ((S ∪ H).biUnion P) (localPullback T_loc ℓ f) := by
  intro x y hxy
  let z_out : ∀ i : ((S ∪ H)ᶜ : Finset (Fin d)), D i.1 := fun i ↦ x i.1
  rw [localPullback_marginalize_outside T_loc hT_norm hℓ hf z_out x,
    localPullback_marginalize_outside T_loc hT_norm hℓ hf z_out y]
  refine Finset.sum_congr rfl fun u_in _ ↦ ?_
  have hprod :
      (∏ j : (S ∪ H : Finset (Fin d)), T_loc j.1 (fun i : P j.1 ↦ x i.1) (u_in j)) =
        ∏ j : (S ∪ H : Finset (Fin d)), T_loc j.1 (fun i : P j.1 ↦ y i.1) (u_in j) := by
    refine Finset.prod_congr rfl fun j _ ↦ ?_
    have hpa : (fun i : P j.1 ↦ x i.1) = (fun i : P j.1 ↦ y i.1) := by
      ext i
      exact hxy i.1 (Finset.mem_biUnion.mpr ⟨j.1, j.2, i.2⟩)
    rw [hpa]
  rw [hprod]

/-- Downward-closed scope family predicate `∀ J ∈ C_down, ∀ I ⊆ J, I ∈ C_down`. -/
def IsDownwardClosed {d : ℕ} (C_down : Finset (Finset (Fin d))) : Prop :=
  ∀ J ∈ C_down, ∀ I : Finset (Fin d), I ⊆ J → I ∈ C_down

/-- Index set of anchored tensor basis functions over scope family `C_down`:
`AnchoredIdx D z₀ C_down = Σ J : C_down, (∀ i : J.1, {v : D i.1 // v ≠ z₀ i.1})`. -/
abbrev AnchoredIdx {d : ℕ} (D : Fin d → Type*) (z₀ : ∀ i, D i)
    (C_down : Finset (Finset (Fin d))) : Type _ :=
  Σ J : C_down, (∀ i : J.1, {v : D i.1 // v ≠ z₀ i.1})

/-- Anchored tensor indicator basis function
`ψ ⟨J, α⟩ x = if ∀ i : J.1, x i.1 = (α i).1 then 1 else 0`. -/
def anchoredBasis {d : ℕ} {D : Fin d → Type*} [∀ i, DecidableEq (D i)]
    (z₀ : ∀ i, D i) (C_down : Finset (Finset (Fin d)))
    (idx : AnchoredIdx D z₀ C_down) (x : ∀ i : Fin d, D i) : ℝ :=
  if ∀ i : idx.1.1, x i.1 = (idx.2 i).1 then (1 : ℝ) else 0

lemma anchoredBasis_dependsOnlyOn {d : ℕ} {D : Fin d → Type*} [∀ i, DecidableEq (D i)]
    (z₀ : ∀ i, D i) (C_down : Finset (Finset (Fin d)))
    (idx : AnchoredIdx D z₀ C_down) :
    DependsOnlyOn idx.1.1 (anchoredBasis z₀ C_down idx) := by
  intro x y hxy
  unfold anchoredBasis
  have hiff : (∀ i : idx.1.1, x i.1 = (idx.2 i).1) ↔ (∀ i : idx.1.1, y i.1 = (idx.2 i).1) := by
    constructor <;> intro h i
    · rw [← hxy i.1 i.2, h i]
    · rw [hxy i.1 i.2, h i]
  by_cases hx : ∀ i : idx.1.1, x i.1 = (idx.2 i).1
  · have hy : ∀ i : idx.1.1, y i.1 = (idx.2 i).1 := hiff.mp hx
    simp only [hx, hy]
  · have hy : ¬ ∀ i : idx.1.1, y i.1 = (idx.2 i).1 := fun hy' ↦ hx (hiff.mpr hy')
    simp only [hx, hy]

private lemma card_ne_anchor {α : Type*} [Fintype α] [DecidableEq α] (a₀ : α) :
    Fintype.card {v : α // v ≠ a₀} = Fintype.card α - 1 := by
  rw [Fintype.card_subtype]
  have h : Finset.univ.filter (fun v : α ↦ v ≠ a₀) = Finset.univ.erase a₀ := by
    ext v
    simp
  rw [h, Finset.card_erase_of_mem (Finset.mem_univ a₀), Finset.card_univ]

/-- **Theorem 2D(3) (Anchored Tensor Basis Exact Dimension Formula, Eq. 4.1k)**:
For any scope family `C_down` (in particular any downward-closed scope family),
`Fintype.card (AnchoredIdx D z₀ C_down) = ∑ J ∈ C_down, ∏ i ∈ J, (|D_i| - 1)`. -/
theorem card_anchoredIdx {d : ℕ} (D : Fin d → Type*) [∀ i, Fintype (D i)] [∀ i, DecidableEq (D i)]
    (z₀ : ∀ i, D i) (C_down : Finset (Finset (Fin d))) :
    Fintype.card (AnchoredIdx D z₀ C_down) =
      ∑ J ∈ C_down, ∏ i ∈ J, (Fintype.card (D i) - 1) := by
  unfold AnchoredIdx
  rw [Fintype.card_sigma,
    Finset.sum_coe_sort C_down
      (fun J : Finset (Fin d) ↦ Fintype.card (∀ i : J, {v : D i.1 // v ≠ z₀ i.1}))]
  refine Finset.sum_congr rfl fun J _ ↦ ?_
  rw [Fintype.card_pi,
    Finset.prod_coe_sort J (fun i : Fin d ↦ Fintype.card {v : D i // v ≠ z₀ i})]
  refine Finset.prod_congr rfl fun i _ ↦ ?_
  exact card_ne_anchor (z₀ i)

/-- Anchored evaluation point matching `α` on `J` and defaulting to anchor `z₀` outside `J`. -/
def anchorPoint {d : ℕ} {D : Fin d → Type*} (z₀ : ∀ i, D i)
    {C_down : Finset (Finset (Fin d))} (idx : AnchoredIdx D z₀ C_down) (i : Fin d) : D i :=
  if h : i ∈ idx.1.1 then (idx.2 ⟨i, h⟩).1 else z₀ i

lemma anchoredBasis_eval_self {d : ℕ} {D : Fin d → Type*} [∀ i, DecidableEq (D i)]
    (z₀ : ∀ i, D i) (C_down : Finset (Finset (Fin d)))
    (idx : AnchoredIdx D z₀ C_down) :
    anchoredBasis z₀ C_down idx (anchorPoint z₀ idx) = 1 := by
  unfold anchoredBasis anchorPoint
  simp

/-- Strict triangular property on anchored points: if `ψ_{idx'}(anchorPoint idx) ≠ 0` and
`idx' ≠ idx`, then `idx'.1.1 ⊂ idx.1.1` and strictly `idx'.1.1.card < idx.1.1.card`. -/
lemma anchoredBasis_eval_lt_card_of_ne {d : ℕ} {D : Fin d → Type*} [∀ i, DecidableEq (D i)]
    (z₀ : ∀ i, D i) (C_down : Finset (Finset (Fin d)))
    {idx' idx : AnchoredIdx D z₀ C_down}
    (hne : idx' ≠ idx)
    (hval : anchoredBasis z₀ C_down idx' (anchorPoint z₀ idx) ≠ 0) :
    idx'.1.1.card < idx.1.1.card := by
  rcases idx' with ⟨J', α'⟩
  rcases idx with ⟨J, α⟩
  unfold anchoredBasis at hval
  have hmatch : ∀ i : J'.1, anchorPoint z₀ ⟨J, α⟩ i.1 = (α' i).1 := by
    by_contra hnot
    simp only [hnot, ↓reduceIte] at hval
    exact hval rfl
  have hsub : J'.1 ⊆ J.1 := by
    intro k hk
    have hm := hmatch ⟨k, hk⟩
    unfold anchorPoint at hm
    by_contra hnk
    simp only [hnk, ↓reduceDIte] at hm
    exact (α' ⟨k, hk⟩).2 hm.symm
  have hle : J'.1.card ≤ J.1.card := Finset.card_le_card hsub
  refine Nat.lt_of_le_of_ne hle fun hcard ↦ hne ?_
  have hJval : J'.1 = J.1 := Finset.eq_of_subset_of_card_le hsub (le_of_eq hcard.symm)
  have hJ : J' = J := Subtype.ext hJval
  subst hJ
  congr 1
  funext ⟨k, hk⟩
  apply Subtype.ext
  have hm := hmatch ⟨k, hk⟩
  unfold anchorPoint at hm
  simp only [hk, ↓reduceDIte] at hm
  exact hm.symm

/-- **Theorem 2D(3) (Anchored Tensor Basis Linear Independence & Span Dimension)**:
The anchored tensor functions `{ψ idx}` are linearly independent over `ℝ` (proved via triangular
Möbius evaluation on `anchorPoint z₀ idx`), so their span has exact dimension Eq. (4.1k). -/
theorem anchoredBasis_linearIndependent {d : ℕ} {D : Fin d → Type*}
    [∀ i, Fintype (D i)] [∀ i, DecidableEq (D i)]
    (z₀ : ∀ i, D i) (C_down : Finset (Finset (Fin d))) :
    LinearIndependent ℝ (anchoredBasis z₀ C_down) := by
  classical
  rw [Fintype.linearIndependent_iff]
  intro g hg
  suffices hstrong : ∀ (m : ℕ) (idx : AnchoredIdx D z₀ C_down), idx.1.1.card = m → g idx = 0 by
    exact fun idx ↦ hstrong idx.1.1.card idx rfl
  intro m
  induction m using Nat.strong_induction_on with
  | ind m ih =>
    intro idx hcard
    have heval : (∑ idx' : AnchoredIdx D z₀ C_down, g idx' • anchoredBasis z₀ C_down idx')
        (anchorPoint z₀ idx) = 0 := by
      rw [hg]; rfl
    simp only [Finset.sum_apply, Pi.smul_apply, smul_eq_mul] at heval
    rw [← Finset.add_sum_erase Finset.univ _ (Finset.mem_univ idx)] at heval
    rw [anchoredBasis_eval_self, mul_one] at heval
    have hrest :
        ∑ idx' ∈ Finset.univ.erase idx,
          g idx' * anchoredBasis z₀ C_down idx' (anchorPoint z₀ idx) = 0 := by
      refine Finset.sum_eq_zero fun idx' hmem ↦ ?_
      have hne : idx' ≠ idx := (Finset.mem_erase.mp hmem).1
      by_cases hval : anchoredBasis z₀ C_down idx' (anchorPoint z₀ idx) = 0
      · rw [hval, mul_zero]
      · have hlt : idx'.1.1.card < m := by
          rw [← hcard]
          exact anchoredBasis_eval_lt_card_of_ne z₀ C_down hne hval
        rw [ih idx'.1.1.card hlt idx' rfl, zero_mul]
    linarith

/-- Under a downward-closed family `C_down`, pulling back any basis function `ψ_{J, α}` yields a
function depending only on `(J ∪ H).biUnion P`, which stays inside `C_down` whenever `C_down` is
closed under `parentPullbackScope P · H` and downward-closed. -/
theorem anchoredBasis_pullback_in_closed_family {d : ℕ} {D : Fin d → Type*}
    [∀ i, Fintype (D i)] [∀ i, DecidableEq (D i)]
    {P : Fin d → Finset (Fin d)}
    (T_loc : ∀ j : Fin d, (∀ i : P j, D i.1) → D j → ℝ)
    (hT_norm : ∀ (j : Fin d) (pa : ∀ i : P j, D i.1), ∑ v : D j, T_loc j pa v = 1)
    {H : Finset (Fin d)} {ℓ : (∀ i : Fin d, D i) → ℝ} (hℓ : DependsOnlyOn H ℓ)
    (z₀ : ∀ i, D i) (C_down : Finset (Finset (Fin d)))
    (_hdown : IsDownwardClosed C_down)
    (hclosed : ∀ J ∈ C_down, (J ∪ H).biUnion P ∈ C_down)
    (idx : AnchoredIdx D z₀ C_down) :
    (idx.1.1 ∪ H).biUnion P ∈ C_down ∧
      DependsOnlyOn ((idx.1.1 ∪ H).biUnion P)
        (localPullback T_loc ℓ (anchoredBasis z₀ C_down idx)) :=
  ⟨hclosed idx.1.1 idx.1.2,
    local_scope_pullback_dependsOnlyOn T_loc hT_norm hℓ (anchoredBasis_dependsOnlyOn z₀ C_down idx)⟩

/-! ### Counterexample C59: 2-Bit Cross-Term `u * v` Generated by `K_{obs_u1} v = u * v` -/

/-- Constant-`1`, single-bit `u, v`, and joint cross-term `u * v` functions on `Fin 2 → Bool`. -/
def c59One (_x : Fin 2 → Bool) : ℝ := 1
def c59U (x : Fin 2 → Bool) : ℝ := if x 0 then 1 else 0
def c59V (x : Fin 2 → Bool) : ℝ := if x 1 then 1 else 0
def c59UV (x : Fin 2 → Bool) : ℝ := c59U x * c59V x

/-- Local state-preserving transition table `T_j(x'_j | x_j) = 1[x'_j = x_j]` on `Fin 2 → Bool`. -/
def c59IdTransLoc (j : Fin 2) (pa : ∀ _ : ({j} : Finset (Fin 2)), Bool) (val : Bool) : ℝ :=
  if val = pa ⟨j, Finset.mem_singleton_self j⟩ then 1 else 0

/-- Exact `u = 1` and `u = 0` observation pullback operators via `localPullback`. -/
def c59PullbackObsU1 (f : (Fin 2 → Bool) → ℝ) : (Fin 2 → Bool) → ℝ :=
  localPullback (P := fun j ↦ {j}) c59IdTransLoc c59U f

def c59PullbackObsU0 (f : (Fin 2 → Bool) → ℝ) : (Fin 2 → Bool) → ℝ :=
  localPullback (P := fun j ↦ {j}) c59IdTransLoc (fun x ↦ 1 - c59U x) f

lemma c59_idFactoredTrans_eq (x x' : Fin 2 → Bool) :
    factoredTrans (P := fun j ↦ {j}) c59IdTransLoc x x' = if x' = x then 1 else 0 := by
  unfold factoredTrans c59IdTransLoc
  rw [Fin.prod_univ_two]
  by_cases h : x' = x
  · subst h; simp
  · simp only [h, ↓reduceIte]
    have hnot : ¬ (x' 0 = x 0 ∧ x' 1 = x 1) := by
      intro ⟨h0, h1⟩
      apply h
      ext i
      fin_cases i
      · exact h0
      · exact h1
    by_cases h0 : x' 0 = x 0
    · have h1 : x' 1 ≠ x 1 := fun h1' ↦ hnot ⟨h0, h1'⟩
      simp [h0, h1]
    · simp [h0]

/-- Correlated vs anti-correlated distributions `p_+ = (δ_{00} + δ_{11})/2` and
`p_- = (δ_{10} + δ_{01})/2` sharing identical marginals `(1/2, 1/2)`. -/
def c59DistPlus (x : Fin 2 → Bool) : ℝ :=
  if x 0 = x 1 then 1 / 2 else 0

def c59DistMinus (x : Fin 2 → Bool) : ℝ :=
  if x 0 ≠ x 1 then 1 / 2 else 0

/-- **Counterexample C59 (Pullback Cross-Term `K_{obs_u1} v = u * v` & `2 → 4` Expansion)**:
1. `K_{obs_u1} v = u * v` and `K_{obs_u0} v = v - u * v`;
2. `u * v ∉ span{1, u, v}`, forcing expansion from additive marginals to the full 4D space;
3. `p_+` and `p_-` agree on `1, u, v` (`1, 1/2, 1/2`) yet diverge on `K_{obs_u1} v` (`1/2` vs `0`);
4. `card_anchoredIdx` expands from `2` on `{∅, {0}}` to `4` on `{∅, {0}, {1}, {0, 1}}`. -/
theorem c59_pullback_generates_crossterm_and_expands_dim :
    (c59PullbackObsU1 c59V = c59UV) ∧
    (∀ x : Fin 2 → Bool, c59PullbackObsU0 c59V x = c59V x - c59UV x) ∧
    (c59UV ∉ Submodule.span ℝ ({c59One, c59U, c59V} : Set ((Fin 2 → Bool) → ℝ))) ∧
    (dotProduct c59DistPlus c59U = 1 / 2 ∧ dotProduct c59DistMinus c59U = 1 / 2 ∧
      dotProduct c59DistPlus c59V = 1 / 2 ∧ dotProduct c59DistMinus c59V = 1 / 2 ∧
      dotProduct c59DistPlus (c59PullbackObsU1 c59V) = 1 / 2 ∧
      dotProduct c59DistMinus (c59PullbackObsU1 c59V) = 0) ∧
    (Fintype.card (AnchoredIdx (fun _ : Fin 2 ↦ Bool) (fun _ ↦ false) {∅, {0}}) = 2 ∧
      Fintype.card (AnchoredIdx (fun _ : Fin 2 ↦ Bool) (fun _ ↦ false) Finset.univ) = 4) := by
  have h1 : c59PullbackObsU1 c59V = c59UV := by
    ext x
    unfold c59PullbackObsU1 localPullback c59UV
    simp_rw [c59_idFactoredTrans_eq x]
    simp
  have h2 : ∀ x : Fin 2 → Bool, c59PullbackObsU0 c59V x = c59V x - c59UV x := by
    intro x
    unfold c59PullbackObsU0 localPullback c59UV
    simp_rw [c59_idFactoredTrans_eq x]
    simp
    ring
  have h3 : c59UV ∉ Submodule.span ℝ ({c59One, c59U, c59V} : Set ((Fin 2 → Bool) → ℝ)) := by
    let x00 : Fin 2 → Bool := fun _ ↦ false
    let x10 : Fin 2 → Bool := fun i ↦ i == 0
    let x01 : Fin 2 → Bool := fun i ↦ i == 1
    let x11 : Fin 2 → Bool := fun _ ↦ true
    let det : ((Fin 2 → Bool) → ℝ) →ₗ[ℝ] ℝ :=
      { toFun := fun g ↦ g x00 + g x11 - g x10 - g x01
        map_add' := fun g₁ g₂ ↦ by simp; ring
        map_smul' := fun c g ↦ by simp; ring }
    have hker : Submodule.span ℝ ({c59One, c59U, c59V} : Set ((Fin 2 → Bool) → ℝ)) ≤
        LinearMap.ker det := by
      rw [Submodule.span_le]
      intro g hg
      rcases hg with rfl | rfl | rfl
      · change det c59One = 0
        simp [det, c59One]
      · change det c59U = 0
        simp [det, c59U, x00, x10, x01, x11]
      · change det c59V = 0
        simp [det, c59V, x00, x10, x01, x11]
    intro hmem
    have hzero : det c59UV = 0 := hker hmem
    have hone : det c59UV = 1 := by
      simp [det, c59UV, c59U, c59V, x00, x10, x01, x11]
    linarith
  have henum :
      ∀ g : (Fin 2 → Bool) → ℝ,
        (∑ x : Fin 2 → Bool, g x) =
          g (fun _ ↦ false) + g (fun i ↦ i == 0) + g (fun i ↦ i == 1) + g (fun _ ↦ true) := by
    intro g
    let e : (Bool × Bool) ≃ (Fin 2 → Bool) :=
      { toFun := fun p i ↦ if i = 0 then p.1 else p.2
        invFun := fun x ↦ (x 0, x 1)
        left_inv := fun ⟨b0, b1⟩ ↦ by simp
        right_inv := fun x ↦ by
          ext i; fin_cases i <;> simp }
    rw [← e.sum_comp, Fintype.sum_prod_type]
    simp only [Fintype.sum_bool]
    have e00 : e (false, false) = (fun _ ↦ false) := by ext i; fin_cases i <;> rfl
    have e10 : e (true, false) = (fun i ↦ i == 0) := by ext i; fin_cases i <;> rfl
    have e01 : e (false, true) = (fun i ↦ i == 1) := by ext i; fin_cases i <;> rfl
    have e11 : e (true, true) = (fun _ ↦ true) := by ext i; fin_cases i <;> rfl
    rw [e00, e10, e01, e11]
    ring
  have h4 :
      dotProduct c59DistPlus c59U = 1 / 2 ∧ dotProduct c59DistMinus c59U = 1 / 2 ∧
        dotProduct c59DistPlus c59V = 1 / 2 ∧ dotProduct c59DistMinus c59V = 1 / 2 ∧
        dotProduct c59DistPlus (c59PullbackObsU1 c59V) = 1 / 2 ∧
        dotProduct c59DistMinus (c59PullbackObsU1 c59V) = 0 := by
    rw [h1]
    simp only [dotProduct, henum]
    simp [c59DistPlus, c59DistMinus, c59UV, c59U, c59V]
  have h5 :
      Fintype.card (AnchoredIdx (fun _ : Fin 2 ↦ Bool) (fun _ ↦ false) {∅, {0}}) = 2 ∧
        Fintype.card (AnchoredIdx (fun _ : Fin 2 ↦ Bool) (fun _ ↦ false) Finset.univ) = 4 := by
    refine ⟨?_, ?_⟩
    · rw [card_anchoredIdx]
      have hne : (∅ : Finset (Fin 2)) ≠ {0} := Finset.empty_ne_singleton 0
      rw [Finset.sum_pair hne]
      simp [Fintype.card_bool]
    · rw [card_anchoredIdx]
      have hcard_one : ∀ J : Finset (Fin 2), (∏ _i ∈ J, (Fintype.card Bool - 1)) = 1 := by
        intro J
        simp [Fintype.card_bool]
      simp_rw [hcard_one]
      simp
  exact ⟨h1, h2, h3, h4, h5⟩

/-! ### Anchored Tensor Basis Spanning via Möbius Telescoping, Exact `finrank`, and C59 `finrank` Jump -/

/-- Submodule `Fun(X_S)` of functions `(∀ i : Fin d, D i) → ℝ` depending only on scope `S ⊆ Fin d`. -/
def LocalScopeSubmodule {d : ℕ} (D : Fin d → Type*) (S : Finset (Fin d)) :
    Submodule ℝ ((∀ i : Fin d, D i) → ℝ) where
  carrier := {f | DependsOnlyOn S f}
  add_mem' {f g} hf hg x y hxy := by
    change f x + g x = f y + g y
    rw [hf x y hxy, hg x y hxy]
  zero_mem' _ _ _ := rfl
  smul_mem' c {f} hf x y hxy := by
    change c * f x = c * f y
    rw [hf x y hxy]

@[simp]
lemma mem_localScopeSubmodule_iff {d : ℕ} {D : Fin d → Type*} (S : Finset (Fin d))
    (f : (∀ i : Fin d, D i) → ℝ) :
    f ∈ LocalScopeSubmodule D S ↔ DependsOnlyOn S f := Iff.rfl

/-- Downward closure `𝒞↓ = {J | ∃ S ∈ 𝒞, J ⊆ S}` of any scope family `𝒞` (Eq. 4.1k). -/
def downwardClosure {d : ℕ} (C : Finset (Finset (Fin d))) : Finset (Finset (Fin d)) :=
  C.biUnion Finset.powerset

@[simp]
lemma mem_downwardClosure_iff {d : ℕ} (C : Finset (Finset (Fin d))) (J : Finset (Fin d)) :
    J ∈ downwardClosure C ↔ ∃ S ∈ C, J ⊆ S := by
  simp [downwardClosure]

lemma isDownwardClosed_downwardClosure {d : ℕ} (C : Finset (Finset (Fin d))) :
    IsDownwardClosed (downwardClosure C) := by
  intro J hJ I hIJ
  rcases (mem_downwardClosure_iff C J).mp hJ with ⟨S, hS, hJS⟩
  exact (mem_downwardClosure_iff C I).mpr ⟨S, hS, Finset.Subset.trans hIJ hJS⟩

lemma downwardClosure_eq_self {d : ℕ} {C : Finset (Finset (Fin d))}
    (hdown : IsDownwardClosed C) :
    downwardClosure C = C := by
  ext J
  rw [mem_downwardClosure_iff]
  exact ⟨fun ⟨S, hS, hJS⟩ ↦ hdown S hS J hJS, fun hJ ↦ ⟨J, hJ, Finset.Subset.refl J⟩⟩

/-- Alternating subset sum `∑_{W ⊆ E} (-1)^|W| = 1[E = ∅]` (elementary Finset inclusion-exclusion). -/
private lemma sum_powerset_neg_one_pow {α : Type*} [DecidableEq α] (E : Finset α) :
    (∑ W ∈ E.powerset, (-1 : ℝ) ^ W.card) = if E = ∅ then 1 else 0 := by
  induction E using Finset.induction_on with
  | empty => simp
  | insert a E ha ih =>
    have hpow : (insert a E).powerset = E.powerset ∪ E.powerset.image (insert a) := by
      ext W
      simp only [Finset.mem_powerset, Finset.mem_union, Finset.mem_image]
      constructor
      · intro hW
        by_cases haW : a ∈ W
        · right
          refine ⟨W.erase a, ?_, Finset.insert_erase haW⟩
          intro x hx
          rcases Finset.mem_erase.mp hx with ⟨hne, hxW⟩
          exact (Finset.mem_insert.mp (hW hxW)).resolve_left hne
        · left
          intro x hxW
          have hne : x ≠ a := fun hxa ↦ haW (hxa ▸ hxW)
          exact (Finset.mem_insert.mp (hW hxW)).resolve_left hne
      · rintro (hW | ⟨W', hW', rfl⟩)
        · exact Finset.Subset.trans hW (Finset.subset_insert a E)
        · exact Finset.insert_subset_insert a hW'
    have hdisj : Disjoint E.powerset (E.powerset.image (insert a)) := by
      rw [Finset.disjoint_left]
      intro W hW himg
      rcases Finset.mem_image.mp himg with ⟨W', _, hEq⟩
      have ha_in : a ∈ W := hEq ▸ Finset.mem_insert_self a W'
      exact ha (Finset.mem_powerset.mp hW ha_in)
    rw [hpow, Finset.sum_union hdisj]
    have himg :
        (∑ W ∈ E.powerset.image (insert a), (-1 : ℝ) ^ W.card) =
          -(∑ W ∈ E.powerset, (-1 : ℝ) ^ W.card) := by
      rw [Finset.sum_image]
      · rw [← Finset.sum_neg_distrib]
        refine Finset.sum_congr rfl fun W hW ↦ ?_
        have haW : a ∉ W := fun ha_in ↦ ha (Finset.mem_powerset.mp hW ha_in)
        rw [Finset.card_insert_of_notMem haW, pow_succ]
        ring
      · intro W₁ hW₁ W₂ hW₂ hEq
        have ha₁ : a ∉ W₁ := fun ha_in ↦ ha (Finset.mem_powerset.mp hW₁ ha_in)
        have ha₂ : a ∉ W₂ := fun ha_in ↦ ha (Finset.mem_powerset.mp hW₂ ha_in)
        have her := congrArg (fun S ↦ S.erase a) hEq
        rwa [Finset.erase_insert ha₁, Finset.erase_insert ha₂] at her
    rw [himg, add_neg_cancel]
    simp only [Finset.insert_ne_empty, ↓reduceIte]

/-- Subset Möbius telescoping identity `∑_{T ⊆ A} ∑_{U ⊆ T} (-1)^{|T| - |U|} g(U) = g(A)`. -/
private lemma mobius_powerset_telescope {α : Type*} [DecidableEq α]
    (A : Finset α) (g : Finset α → ℝ) :
    (∑ T ∈ A.powerset, ∑ U ∈ T.powerset, (-1 : ℝ) ^ (T.card - U.card) * g U) = g A := by
  have hinner : ∀ T ∈ A.powerset,
      (∑ U ∈ T.powerset, (-1 : ℝ) ^ (T.card - U.card) * g U) =
        ∑ U ∈ A.powerset, if U ⊆ T then (-1 : ℝ) ^ (T.card - U.card) * g U else 0 := by
    intro T hTA
    rw [← Finset.sum_filter]
    congr 1
    ext U
    simp only [Finset.mem_powerset, Finset.mem_filter]
    exact ⟨fun hUT ↦ ⟨Finset.Subset.trans hUT (Finset.mem_powerset.mp hTA), hUT⟩,
      fun ⟨_, hUT⟩ ↦ hUT⟩
  rw [Finset.sum_congr rfl hinner, Finset.sum_comm]
  have hfactor : ∀ U ∈ A.powerset,
      (∑ T ∈ A.powerset, if U ⊆ T then (-1 : ℝ) ^ (T.card - U.card) * g U else 0) =
        g U * ∑ W ∈ (A \ U).powerset, (-1 : ℝ) ^ W.card := by
    intro U hUA
    have hUA' : U ⊆ A := Finset.mem_powerset.mp hUA
    rw [← Finset.sum_filter]
    have hmul :
        (∑ T ∈ A.powerset.filter (fun T ↦ U ⊆ T), (-1 : ℝ) ^ (T.card - U.card) * g U) =
          g U * ∑ T ∈ A.powerset.filter (fun T ↦ U ⊆ T), (-1 : ℝ) ^ (T.card - U.card) := by
      rw [Finset.mul_sum]
      exact Finset.sum_congr rfl fun _ _ ↦ mul_comm _ _
    rw [hmul]
    congr 1
    refine Finset.sum_bij'
      (fun T _ ↦ T \ U)
      (fun W _ ↦ U ∪ W)
      (fun T hT ↦ ?_)
      (fun W hW ↦ ?_)
      (fun T hT ↦ ?_)
      (fun W hW ↦ ?_)
      (fun T hT ↦ ?_)
    · rw [Finset.mem_powerset]
      exact Finset.sdiff_subset_sdiff (Finset.mem_powerset.mp (Finset.mem_filter.mp hT).1)
        (Finset.Subset.refl U)
    · simp only [Finset.mem_filter, Finset.mem_powerset]
      exact ⟨Finset.union_subset hUA'
        (Finset.Subset.trans (Finset.mem_powerset.mp hW) Finset.sdiff_subset),
        Finset.subset_union_left⟩
    · exact Finset.union_sdiff_of_subset (Finset.mem_filter.mp hT).2
    · have hdisj : Disjoint U W :=
        Finset.disjoint_of_subset_right (Finset.mem_powerset.mp hW) disjoint_sdiff_self_right
      ext x
      simp only [Finset.mem_sdiff, Finset.mem_union]
      exact ⟨fun ⟨hx, hnotU⟩ ↦ hx.resolve_left hnotU,
        fun hxW ↦ ⟨Or.inr hxW, Finset.disjoint_left.mp hdisj.symm hxW⟩⟩
    · rw [Finset.card_sdiff_of_subset (Finset.mem_filter.mp hT).2]
  rw [Finset.sum_congr rfl hfactor]
  simp_rw [sum_powerset_neg_one_pow]
  rw [← Finset.add_sum_erase A.powerset _ (Finset.mem_powerset.mpr (Finset.Subset.refl A))]
  have hself : A \ A = ∅ := Finset.sdiff_self A
  rw [hself]
  simp only [↓reduceIte, mul_one]
  have herase :
      (∑ U ∈ A.powerset.erase A, g U * (if A \ U = ∅ then (1 : ℝ) else 0)) = 0 := by
    refine Finset.sum_eq_zero fun U hU ↦ ?_
    rcases Finset.mem_erase.mp hU with ⟨hne, hUA⟩
    have hne_emp : A \ U ≠ ∅ := by
      intro hemp
      have hAU : A ⊆ U := Finset.sdiff_eq_empty_iff_subset.mp hemp
      exact hne (Finset.Subset.antisymm (Finset.mem_powerset.mp hUA) hAU)
    simp only [hne_emp, ↓reduceIte, mul_zero]
  rw [herase, add_zero]

/-- Anchored restriction `anchorRestrict z₀ U x` keeping `x` on `U` and defaulting to `z₀` outside `U`. -/
def anchorRestrict {d : ℕ} {D : Fin d → Type*} (z₀ : ∀ i, D i)
    (U : Finset (Fin d)) (x : ∀ i, D i) (i : Fin d) : D i :=
  if i ∈ U then x i else z₀ i

/-- Explicit anchored Möbius coefficient expanding a scope-`S` local function `f` in `anchoredBasis`. -/
def anchoredMobiusCoeff {d : ℕ} {D : Fin d → Type*} [∀ i, DecidableEq (D i)]
    (z₀ : ∀ i, D i) {C_down : Finset (Finset (Fin d))}
    (S : Finset (Fin d)) (f : (∀ i : Fin d, D i) → ℝ)
    (idx : AnchoredIdx D z₀ C_down) : ℝ :=
  if idx.1.1 ⊆ S then
    ∑ U ∈ idx.1.1.powerset,
      (-1 : ℝ) ^ (idx.1.1.card - U.card) * f (anchorRestrict z₀ U (anchorPoint z₀ idx))
  else 0

/-- **Constructive Anchored Inclusion-Exclusion / Möbius Spanning Theorem**:
Every local function `f` depending only on scope `S` (`∀ T ⊆ S, T ∈ C_down`) expands **pointwise
identically** as `f = ∑ idx, anchoredMobiusCoeff z₀ S f idx • anchoredBasis z₀ C_down idx`,
and therefore belongs to `Submodule.span ℝ (Set.range (anchoredBasis z₀ C_down))`. -/
theorem mem_span_anchoredBasis_of_dependsOnlyOn {d : ℕ} {D : Fin d → Type*}
    [∀ i, Fintype (D i)] [∀ i, DecidableEq (D i)]
    (z₀ : ∀ i, D i) (C_down : Finset (Finset (Fin d)))
    {S : Finset (Fin d)} (hS_sub : ∀ T ⊆ S, T ∈ C_down)
    {f : (∀ i : Fin d, D i) → ℝ} (hf : DependsOnlyOn S f) :
    (f = ∑ idx : AnchoredIdx D z₀ C_down,
        anchoredMobiusCoeff z₀ S f idx • anchoredBasis z₀ C_down idx) ∧
    f ∈ Submodule.span ℝ (Set.range (anchoredBasis z₀ C_down)) := by
  have hexp :
      f = ∑ idx : AnchoredIdx D z₀ C_down,
        anchoredMobiusCoeff z₀ S f idx • anchoredBasis z₀ C_down idx := by
    ext x
    simp only [Finset.sum_apply, Pi.smul_apply, smul_eq_mul]
    let A : Finset (Fin d) := S.filter fun i ↦ x i ≠ z₀ i
    let activeIdxs : Finset (AnchoredIdx D z₀ C_down) :=
      Finset.univ.filter fun idx ↦
        idx.1.1 ⊆ S ∧ ∀ i : idx.1.1, x i.1 = (idx.2 i).1
    have hrestrict_sum :
        (∑ idx : AnchoredIdx D z₀ C_down,
          anchoredMobiusCoeff z₀ S f idx * anchoredBasis z₀ C_down idx x) =
        ∑ idx ∈ activeIdxs, anchoredMobiusCoeff z₀ S f idx := by
      rw [← Finset.sum_subset (Finset.subset_univ activeIdxs)]
      · refine Finset.sum_congr rfl fun idx hidx ↦ ?_
        have hmatch : ∀ i : idx.1.1, x i.1 = (idx.2 i).1 := (Finset.mem_filter.mp hidx).2.2
        have hb : anchoredBasis z₀ C_down idx x = 1 := by
          unfold anchoredBasis
          simp [hmatch]
        rw [hb, mul_one]
      · intro idx _ hnot
        simp only [activeIdxs, Finset.mem_filter, Finset.mem_univ, true_and, not_and] at hnot
        by_cases hsub : idx.1.1 ⊆ S
        · have hnomatch := hnot hsub
          have hb : anchoredBasis z₀ C_down idx x = 0 := by
            unfold anchoredBasis
            simp only [hnomatch, ↓reduceIte]
          rw [hb, mul_zero]
        · have hc : anchoredMobiusCoeff z₀ S f idx = 0 := by
            unfold anchoredMobiusCoeff
            simp only [hsub, ↓reduceIte]
          rw [hc, zero_mul]
    rw [hrestrict_sum]
    have hbij :
        (∑ idx ∈ activeIdxs, anchoredMobiusCoeff z₀ S f idx) =
        ∑ T ∈ A.powerset, ∑ U ∈ T.powerset,
          (-1 : ℝ) ^ (T.card - U.card) * f (anchorRestrict z₀ U x) := by
      refine Finset.sum_bij'
        (fun idx _ ↦ idx.1.1)
        (fun T hT ↦
          let hTA : T ⊆ A := Finset.mem_powerset.mp hT
          let hTS : T ⊆ S := Finset.Subset.trans hTA (Finset.filter_subset _ S)
          ⟨⟨T, hS_sub T hTS⟩, fun i ↦ ⟨x i.1, (Finset.mem_filter.mp (hTA i.2)).2⟩⟩)
        (fun idx hidx ↦ ?_)
        (fun T hT ↦ ?_)
        (fun idx hidx ↦ ?_)
        (fun _ _ ↦ rfl)
        (fun idx hidx ↦ ?_)
      · rcases (Finset.mem_filter.mp hidx).2 with ⟨hsub, hmatch⟩
        rw [Finset.mem_powerset]
        intro k hk
        refine Finset.mem_filter.mpr ⟨hsub hk, ?_⟩
        rw [hmatch ⟨k, hk⟩]
        exact (idx.2 ⟨k, hk⟩).2
      · simp only [activeIdxs, Finset.mem_filter, Finset.mem_univ, true_and]
        exact ⟨Finset.Subset.trans (Finset.mem_powerset.mp hT) (Finset.filter_subset _ S),
          by simp⟩
      · rcases idx with ⟨⟨J, hJ⟩, α⟩
        rcases (Finset.mem_filter.mp hidx).2 with ⟨_, hmatch⟩
        have hne (i : J) : x i.1 ≠ z₀ i.1 := by
          rw [hmatch i]
          exact (α i).2
        have heq : (fun i : J ↦ (⟨x i.1, hne i⟩ : {v : D i.1 // v ≠ z₀ i.1})) = α := by
          funext i
          apply Subtype.ext
          exact hmatch i
        exact congrArg (fun β : (i : J) → {v : D i.1 // v ≠ z₀ i.1} ↦
          (⟨⟨J, hJ⟩, β⟩ : AnchoredIdx D z₀ C_down)) heq
      · rcases (Finset.mem_filter.mp hidx).2 with ⟨hsub, hmatch⟩
        unfold anchoredMobiusCoeff
        simp only [hsub, ↓reduceIte]
        refine Finset.sum_congr rfl fun U hU ↦ ?_
        have hUT : U ⊆ idx.1.1 := Finset.mem_powerset.mp hU
        have hpt : anchorRestrict z₀ U (anchorPoint z₀ idx) = anchorRestrict z₀ U x := by
          ext k
          unfold anchorRestrict anchorPoint
          by_cases hkU : k ∈ U
          · have hkJ : k ∈ idx.1.1 := hUT hkU
            simp [hkU, hkJ, hmatch ⟨k, hkJ⟩]
          · simp [hkU]
        rw [hpt]
    rw [hbij, mobius_powerset_telescope]
    refine hf x (anchorRestrict z₀ A x) fun i hiS ↦ ?_
    unfold anchorRestrict
    by_cases hne : x i ≠ z₀ i
    · have hiA : i ∈ A := Finset.mem_filter.mpr ⟨hiS, hne⟩
      simp [hiA]
    · push Not at hne
      have hi_notA : i ∉ A := fun hiA ↦ (Finset.mem_filter.mp hiA).2 hne
      simp [hi_notA, hne]
  refine ⟨hexp, ?_⟩
  rw [hexp]
  exact Submodule.sum_mem _ fun idx _ ↦
    Submodule.smul_mem _ _ (Submodule.subset_span ⟨idx, rfl⟩)

/-- **Theorem 2D(3) (Exact Submodule Equality `span(anchoredBasis) = ⨆ S ∈ 𝒞, LocalScopeSubmodule S`)**:
Holds for any arbitrary scope family `𝒞` via `downwardClosure 𝒞`, and directly on `𝒞` itself
whenever `IsDownwardClosed 𝒞`. -/
theorem span_anchoredBasis_eq_iSup_localScope {d : ℕ} {D : Fin d → Type*}
    [∀ i, Fintype (D i)] [∀ i, DecidableEq (D i)]
    (z₀ : ∀ i, D i) (C : Finset (Finset (Fin d))) :
    Submodule.span ℝ (Set.range (anchoredBasis z₀ (downwardClosure C))) =
      ⨆ S ∈ C, LocalScopeSubmodule D S := by
  apply le_antisymm
  · rw [Submodule.span_le]
    rintro _ ⟨idx, rfl⟩
    rcases (mem_downwardClosure_iff C idx.1.1).mp idx.1.2 with ⟨S, hSC, hsub⟩
    have hmemS : anchoredBasis z₀ (downwardClosure C) idx ∈ LocalScopeSubmodule D S :=
      dependsOnlyOn_mono hsub (anchoredBasis_dependsOnlyOn z₀ (downwardClosure C) idx)
    exact Submodule.mem_iSup_of_mem S (Submodule.mem_iSup_of_mem hSC hmemS)
  · refine iSup_le fun S ↦ iSup_le fun hSC ↦ ?_
    intro f hf
    exact (mem_span_anchoredBasis_of_dependsOnlyOn z₀ (downwardClosure C)
      (fun T hTS ↦ (mem_downwardClosure_iff C T).mpr ⟨S, hSC, hTS⟩) hf).2

theorem span_anchoredBasis_eq_iSup_localScope_of_downwardClosed {d : ℕ} {D : Fin d → Type*}
    [∀ i, Fintype (D i)] [∀ i, DecidableEq (D i)]
    (z₀ : ∀ i, D i) {C_down : Finset (Finset (Fin d))} (hdown : IsDownwardClosed C_down) :
    Submodule.span ℝ (Set.range (anchoredBasis z₀ C_down)) =
      ⨆ S ∈ C_down, LocalScopeSubmodule D S := by
  have h := span_anchoredBasis_eq_iSup_localScope z₀ C_down
  rwa [downwardClosure_eq_self hdown] at h

/-- **Theorem 2D(3) (Exact `Module.finrank` Formula for `⨆ S ∈ 𝒞, LocalScopeSubmodule S`, Eq. 4.1k)**:
Combines `anchoredBasis_linearIndependent` with `span_anchoredBasis_eq_iSup_localScope` to prove
`Module.finrank ℝ (⨆ S ∈ 𝒞, LocalScopeSubmodule D S) = Fintype.card (AnchoredIdx D z₀ (downwardClosure 𝒞)) = ∑_{J ∈ 𝒞↓} ∏_{i ∈ J} (|D_i| - 1)`. -/
theorem finrank_iSup_localScope_eq_card_anchoredIdx {d : ℕ} (D : Fin d → Type*)
    [∀ i, Fintype (D i)] [∀ i, DecidableEq (D i)]
    (z₀ : ∀ i, D i) (C : Finset (Finset (Fin d))) :
    Module.finrank ℝ ↥(⨆ S ∈ C, LocalScopeSubmodule D S) =
        Fintype.card (AnchoredIdx D z₀ (downwardClosure C)) ∧
      Module.finrank ℝ ↥(⨆ S ∈ C, LocalScopeSubmodule D S) =
        ∑ J ∈ downwardClosure C, ∏ i ∈ J, (Fintype.card (D i) - 1) := by
  rw [← span_anchoredBasis_eq_iSup_localScope z₀ C]
  have hdim :
      Module.finrank ℝ (Submodule.span ℝ (Set.range (anchoredBasis z₀ (downwardClosure C)))) =
        Fintype.card (AnchoredIdx D z₀ (downwardClosure C)) :=
    finrank_span_eq_card (anchoredBasis_linearIndependent z₀ (downwardClosure C))
  exact ⟨hdim, hdim.trans (card_anchoredIdx D z₀ (downwardClosure C))⟩

theorem finrank_iSup_localScope_of_downwardClosed {d : ℕ} (D : Fin d → Type*)
    [∀ i, Fintype (D i)] [∀ i, DecidableEq (D i)]
    (z₀ : ∀ i, D i) {C_down : Finset (Finset (Fin d))} (hdown : IsDownwardClosed C_down) :
    Module.finrank ℝ ↥(⨆ S ∈ C_down, LocalScopeSubmodule D S) =
      Fintype.card (AnchoredIdx D z₀ C_down) := by
  have h := (finrank_iSup_localScope_eq_card_anchoredIdx D z₀ C_down).1
  rwa [downwardClosure_eq_self hdown] at h

/-- Matrix representation `(K_e)_{x, x'} = T(x, x') * ℓ(x')` of `localPullback` on `∀ i, D i`. -/
def localPullbackMatrix {d : ℕ} {D : Fin d → Type*} {P : Fin d → Finset (Fin d)}
    (T_loc : ∀ j : Fin d, (∀ i : P j, D i.1) → D j → ℝ)
    (ℓ : (∀ i : Fin d, D i) → ℝ) :
    Matrix (∀ i : Fin d, D i) (∀ i : Fin d, D i) ℝ :=
  fun x x' ↦ factoredTrans T_loc x x' * ℓ x'

lemma localPullbackMatrix_mulVec {d : ℕ} {D : Fin d → Type*} [∀ i, Fintype (D i)]
    {P : Fin d → Finset (Fin d)}
    (T_loc : ∀ j : Fin d, (∀ i : P j, D i.1) → D j → ℝ)
    (ℓ f : (∀ i : Fin d, D i) → ℝ) :
    (localPullbackMatrix T_loc ℓ).mulVec f = localPullback T_loc ℓ f := by
  ext x
  simp [localPullbackMatrix, localPullback, Matrix.mulVec, dotProduct]

/-- **Actual Submodule Membership & `V_cl ≤ ⨆ S ∈ 𝒞, LocalScopeSubmodule S` Dimension Bound**:
1. Whenever `𝒞` is closed under parent-scope pullbacks (`∀ e, ∀ S ∈ 𝒞, (S ∪ H e).biUnion (P e) ∈ downwardClosure 𝒞`),
   `f ∈ Submodule.span ℝ (Set.range anchoredBasis)` implies
   `(K_e) *ᵥ f ∈ Submodule.span ℝ (Set.range anchoredBasis)` (`= ⨆ S ∈ 𝒞, LocalScopeSubmodule D S`);
2. Transported along any state indexing `eqv : Fin n ≃ (∀ i : Fin d, D i)`, if every seed `f ∈ F₀`
   belongs to the local scope subspace, then `V_cl ≤ ⨆ S ∈ 𝒞, LocalScopeSubmodule D S` and
   `Module.finrank ℝ V_cl ≤ r_𝒞 = ∑_{J ∈ 𝒞↓} ∏_{i ∈ J} (|D_i| - 1)`. -/
theorem localScope_pullback_mem_span_and_finrank_closure_le
    {d n : ℕ} {Ev : Type*} {D : Fin d → Type*}
    [∀ i, Fintype (D i)] [∀ i, DecidableEq (D i)]
    (z₀ : ∀ i, D i) (C : Finset (Finset (Fin d)))
    (P : Ev → Fin d → Finset (Fin d))
    (T_loc : ∀ (e : Ev) (j : Fin d), (∀ i : P e j, D i.1) → D j → ℝ)
    (hT_norm : ∀ (e : Ev) (j : Fin d) (pa : ∀ i : P e j, D i.1), ∑ v : D j, T_loc e j pa v = 1)
    (H : Ev → Finset (Fin d))
    (ℓ : Ev → (∀ i : Fin d, D i) → ℝ)
    (hℓ : ∀ e : Ev, DependsOnlyOn (H e) (ℓ e))
    (hclosed : ∀ (e : Ev), ∀ S ∈ C, ((S ∪ H e).biUnion (P e)) ∈ downwardClosure C)
    (eqv : Fin n ≃ (∀ i : Fin d, D i))
    (K : Ev → Matrix (Fin n) (Fin n) ℝ)
    (hK : ∀ (e : Ev) (a b : Fin n),
      K e a b = localPullbackMatrix (T_loc e) (ℓ e) (eqv a) (eqv b))
    (F₀ : Finset (Fin n → ℝ))
    (hF₀ : ∀ f ∈ F₀, (fun x ↦ f (eqv.symm x)) ∈ ⨆ S ∈ C, LocalScopeSubmodule D S) :
    let spanBasis := Submodule.span ℝ (Set.range (anchoredBasis z₀ (downwardClosure C)))
    let linEqv : ((∀ i : Fin d, D i) → ℝ) ≃ₗ[ℝ] (Fin n → ℝ) :=
      LinearEquiv.funCongrLeft ℝ ℝ eqv
    (∀ (e : Ev), ∀ g ∈ spanBasis,
      (localPullbackMatrix (T_loc e) (ℓ e)).mulVec g ∈ spanBasis) ∧
    (pullbackClosureSubspace K F₀ ≤
      (⨆ S ∈ C, LocalScopeSubmodule D S).map linEqv.toLinearMap) ∧
    (Module.finrank ℝ (pullbackClosureSubspace K F₀) ≤
      Fintype.card (AnchoredIdx D z₀ (downwardClosure C))) ∧
    (Module.finrank ℝ (pullbackClosureSubspace K F₀) ≤
      ∑ J ∈ downwardClosure C, ∏ i ∈ J, (Fintype.card (D i) - 1)) := by
  intro spanBasis linEqv
  have hinv_prod : ∀ (e : Ev), ∀ g ∈ spanBasis,
      (localPullbackMatrix (T_loc e) (ℓ e)).mulVec g ∈ spanBasis := by
    intro e g hg
    have hlin_mem : (Matrix.mulVecLin (localPullbackMatrix (T_loc e) (ℓ e))) g ∈ spanBasis := by
      refine Submodule.span_induction ?_ (by simp)
        (fun x y _ _ hx hy ↦ by rw [map_add]; exact spanBasis.add_mem hx hy)
        (fun c x _ hx ↦ by rw [map_smul]; exact spanBasis.smul_mem c hx) hg
      rintro _ ⟨idx, rfl⟩
      change (localPullbackMatrix (T_loc e) (ℓ e)).mulVec
        (anchoredBasis z₀ (downwardClosure C) idx) ∈ spanBasis
      rw [localPullbackMatrix_mulVec]
      rcases (mem_downwardClosure_iff C idx.1.1).mp idx.1.2 with ⟨S, hSC, hJS⟩
      have hL_sub :
          ((idx.1.1 ∪ H e).biUnion (P e)) ⊆ ((S ∪ H e).biUnion (P e)) := by
        intro v hv
        rcases Finset.mem_biUnion.mp hv with ⟨j, hj, hvP⟩
        refine Finset.mem_biUnion.mpr ⟨j, ?_, hvP⟩
        rcases Finset.mem_union.mp hj with hjJ | hjH
        · exact Finset.mem_union_left _ (hJS hjJ)
        · exact Finset.mem_union_right _ hjH
      have hLS_mem : ((S ∪ H e).biUnion (P e)) ∈ downwardClosure C := hclosed e S hSC
      have hdown_dc := isDownwardClosed_downwardClosure C
      have hLJ_mem : ((idx.1.1 ∪ H e).biUnion (P e)) ∈ downwardClosure C :=
        hdown_dc _ hLS_mem _ hL_sub
      have hdep := local_scope_pullback_dependsOnlyOn (T_loc e) (hT_norm e) (hℓ e)
        (anchoredBasis_dependsOnlyOn z₀ (downwardClosure C) idx)
      exact (mem_span_anchoredBasis_of_dependsOnlyOn z₀ (downwardClosure C)
        (fun T hT ↦ hdown_dc _ hLJ_mem T hT) hdep).2
    exact hlin_mem
  let W_fin := (⨆ S ∈ C, LocalScopeSubmodule D S).map linEqv.toLinearMap
  have hspan_eq : spanBasis = ⨆ S ∈ C, LocalScopeSubmodule D S :=
    span_anchoredBasis_eq_iSup_localScope z₀ C
  have hcl_le : pullbackClosureSubspace K F₀ ≤ W_fin := by
    refine (pullbackClosureSubspace_unique_minimal K F₀).2.2.2.1 W_fin ?_ ?_
    · intro f hf
      refine ⟨fun x ↦ f (eqv.symm x), hF₀ f hf, ?_⟩
      ext a
      change f (eqv.symm (eqv a)) = f a
      rw [eqv.symm_apply_apply]
    · intro e v hv
      rcases hv with ⟨g, hg, rfl⟩
      rw [← hspan_eq] at hg
      have hg' : (localPullbackMatrix (T_loc e) (ℓ e)).mulVec g ∈
          ⨆ S ∈ C, LocalScopeSubmodule D S := by
        rw [← hspan_eq]
        exact hinv_prod e g hg
      refine ⟨(localPullbackMatrix (T_loc e) (ℓ e)).mulVec g, hg', ?_⟩
      ext a
      change (∑ x' : (∀ i, D i), localPullbackMatrix (T_loc e) (ℓ e) (eqv a) x' * g x') =
        ∑ b : Fin n, K e a b * g (eqv b)
      simp_rw [hK e a]
      exact (eqv.sum_comp (fun x' ↦ localPullbackMatrix (T_loc e) (ℓ e) (eqv a) x' * g x')).symm
  have hdim_le :
      Module.finrank ℝ (pullbackClosureSubspace K F₀) ≤
        Module.finrank ℝ ↥(⨆ S ∈ C, LocalScopeSubmodule D S) := by
    calc
      Module.finrank ℝ (pullbackClosureSubspace K F₀)
        ≤ Module.finrank ℝ W_fin := Submodule.finrank_mono hcl_le
      _ = Module.finrank ℝ ↥(⨆ S ∈ C, LocalScopeSubmodule D S) :=
          (Submodule.equivMapOfInjective linEqv.toLinearMap linEqv.injective
            (⨆ S ∈ C, LocalScopeSubmodule D S)).finrank_eq.symm
  rcases finrank_iSup_localScope_eq_card_anchoredIdx D z₀ C with ⟨hcard_eq, hsum_eq⟩
  exact ⟨hinv_prod, hcl_le, hcard_eq ▸ hdim_le, hsum_eq ▸ hdim_le⟩

/-! ### Counterexample C59 Constructive Upgrade: Actual `Module.finrank` Jump `2 → 4` -/

/-- Events `{obsU1, obsU0, flipU}` acting on bit `u` in Counterexample C59. -/
inductive C59Event : Type
  | obsU1 : C59Event
  | obsU0 : C59Event
  | flipU : C59Event
  deriving DecidableEq

/-- Pullback of flipping bit `u` (`x 0 ↦ !x 0`, `x 1 ↦ x 1`). -/
def c59PullbackFlipU (f : (Fin 2 → Bool) → ℝ) : (Fin 2 → Bool) → ℝ :=
  fun x ↦ f (fun i ↦ if i = 0 then !(x 0) else x 1)

/-- Explicit bijection `Fin 4 ≃ (Fin 2 → Bool)` for `pullbackClosureSubspace` verification in C59. -/
def c59StateEquiv : Fin 4 ≃ (Fin 2 → Bool) where
  toFun
    | ⟨0, _⟩ => fun _ ↦ false
    | ⟨1, _⟩ => fun i ↦ i == 0
    | ⟨2, _⟩ => fun i ↦ i == 1
    | ⟨3, _⟩ => fun _ ↦ true
  invFun x :=
    match x 0, x 1 with
    | false, false => 0
    | true,  false => 1
    | false, true  => 2
    | true,  true  => 3
  left_inv k := by fin_cases k <;> rfl
  right_inv x := by
    ext i
    fin_cases i <;> cases h0 : x 0 <;> cases h1 : x 1 <;> simp_all

/-- Explicit `4 × 4` transition-observation matrices for `{obsU1, obsU0, flipU}` in C59. -/
def c59Kernel : C59Event → Matrix (Fin 4) (Fin 4) ℝ
  | .obsU1 => fun a b ↦ if a = b ∧ (c59StateEquiv a) 0 = true then 1 else 0
  | .obsU0 => fun a b ↦ if a = b ∧ (c59StateEquiv a) 0 = false then 1 else 0
  | .flipU => fun a b ↦
      if c59StateEquiv b = (fun i ↦ if i = 0 then !((c59StateEquiv a) 0) else (c59StateEquiv a) 1)
      then 1 else 0

/-- **Counterexample C59 (Actual `Module.finrank` Jump from `2` to `4` under `u`-Observation/Flip)**:
1. `Module.finrank ℝ (span {1, u}) = 2`, and `{obsU1, obsU0, flipU}` leave `span {1, u}` invariant,
   so `Module.finrank ℝ (pullbackClosureSubspace c59Kernel {1, u}) = 2`;
2. `Module.finrank ℝ (span {1, u, v, u*v}) = 4`, and adding query `v` forces
   `pullbackClosureSubspace c59Kernel {1, u, v}` to expand from dimension `2` to the full `4`-dimensional
   space `Module.finrank ℝ (pullbackClosureSubspace c59Kernel {1, u, v}) = 4`! -/
theorem c59_finrank_jump_two_to_four :
    let V_u := Submodule.span ℝ ({c59One, c59U} : Set ((Fin 2 → Bool) → ℝ))
    let V_uv := Submodule.span ℝ ({c59One, c59U, c59V, c59UV} : Set ((Fin 2 → Bool) → ℝ))
    let f1 : Fin 4 → ℝ := c59One ∘ c59StateEquiv
    let fu : Fin 4 → ℝ := c59U ∘ c59StateEquiv
    let fv : Fin 4 → ℝ := c59V ∘ c59StateEquiv
    Module.finrank ℝ V_u = 2 ∧
      (∀ g ∈ V_u,
        c59PullbackObsU1 g ∈ V_u ∧ c59PullbackObsU0 g ∈ V_u ∧ c59PullbackFlipU g ∈ V_u) ∧
      Module.finrank ℝ (pullbackClosureSubspace c59Kernel {f1, fu}) = 2 ∧
      Module.finrank ℝ V_uv = 4 ∧
      Module.finrank ℝ (pullbackClosureSubspace c59Kernel {f1, fu, fv}) = 4 := by
  intro V_u V_uv f1 fu fv
  let z₀ : Fin 2 → Bool := fun _ ↦ false
  have hVu_eq : V_u = Submodule.span ℝ (Set.range (anchoredBasis z₀ {∅, {0}})) := by
    apply le_antisymm
    · rw [Submodule.span_le]
      rintro g (rfl | rfl)
      · let idx0 : AnchoredIdx (fun _ : Fin 2 ↦ Bool) z₀ {∅, {0}} :=
          ⟨⟨∅, by simp⟩, fun i ↦ Finset.notMem_empty i.1 i.2 |>.elim⟩
        have hEq : c59One = anchoredBasis z₀ {∅, {0}} idx0 := by
          ext x; simp [c59One, anchoredBasis, idx0]
        rw [hEq]
        exact Submodule.subset_span ⟨idx0, rfl⟩
      · let idxU : AnchoredIdx (fun _ : Fin 2 ↦ Bool) z₀ {∅, {0}} :=
          ⟨⟨{0}, by simp⟩, fun _ ↦ ⟨true, by simp [z₀]⟩⟩
        have hEq : c59U = anchoredBasis z₀ {∅, {0}} idxU := by
          ext x
          unfold c59U anchoredBasis
          dsimp [idxU]
          cases h : x 0 <;> simp [h]
        rw [hEq]
        exact Submodule.subset_span ⟨idxU, rfl⟩
    · rw [Submodule.span_le]
      rintro _ ⟨⟨⟨J, hJ⟩, α⟩, rfl⟩
      have hdep : DependsOnlyOn ({0} : Finset (Fin 2)) (anchoredBasis z₀ {∅, {0}} ⟨⟨J, hJ⟩, α⟩) := by
        have hsub : J ⊆ ({0} : Finset (Fin 2)) := by
          rcases Finset.mem_insert.mp hJ with rfl | hsingle
          · exact Finset.empty_subset _
          · rw [Finset.mem_singleton.mp hsingle]
        exact dependsOnlyOn_mono hsub
          (anchoredBasis_dependsOnlyOn z₀ {∅, {0}} ⟨⟨J, hJ⟩, α⟩)
      let psi := anchoredBasis z₀ {∅, {0}} ⟨⟨J, hJ⟩, α⟩
      have hlin : psi = psi (fun _ ↦ false) • c59One +
          (psi (fun _ ↦ true) - psi (fun _ ↦ false)) • c59U := by
        ext x
        simp only [Pi.add_apply, Pi.smul_apply, smul_eq_mul, c59One, c59U]
        cases hx0 : x 0
        · have heq := hdep x (fun _ ↦ false) (fun i hi ↦ by
            rw [Finset.mem_singleton.mp hi]; exact hx0)
          simpa [psi] using heq
        · have heq := hdep x (fun _ ↦ true) (fun i hi ↦ by
            rw [Finset.mem_singleton.mp hi]; exact hx0)
          simpa [psi] using heq
      change psi ∈ V_u
      rw [hlin]
      exact V_u.add_mem
        (V_u.smul_mem _ (Submodule.subset_span (Set.mem_insert _ _)))
        (V_u.smul_mem _ (Submodule.subset_span (Set.mem_insert_of_mem _ (Set.mem_singleton _))))
  have hdim_Vu : Module.finrank ℝ V_u = 2 := by
    rw [hVu_eq, finrank_span_eq_card (anchoredBasis_linearIndependent z₀ {∅, {0}})]
    exact c59_pullback_generates_crossterm_and_expands_dim.2.2.2.2.1
  have hVu_inv : ∀ g ∈ V_u,
      c59PullbackObsU1 g ∈ V_u ∧ c59PullbackObsU0 g ∈ V_u ∧ c59PullbackFlipU g ∈ V_u := by
    have hobs1 (g : (Fin 2 → Bool) → ℝ) (x : Fin 2 → Bool) :
        c59PullbackObsU1 g x = c59U x * g x := by
      unfold c59PullbackObsU1 localPullback
      simp_rw [c59_idFactoredTrans_eq x]
      simp
    have hobs0 (g : (Fin 2 → Bool) → ℝ) (x : Fin 2 → Bool) :
        c59PullbackObsU0 g x = (1 - c59U x) * g x := by
      unfold c59PullbackObsU0 localPullback
      simp_rw [c59_idFactoredTrans_eq x]
      simp
    have h1_u1 : c59PullbackObsU1 c59One = c59U := by
      ext x; rw [hobs1]; simp [c59One]
    have hu_u1 : c59PullbackObsU1 c59U = c59U := by
      ext x; rw [hobs1]; cases hx : x 0 <;> simp [c59U, hx]
    have h1_u0 : c59PullbackObsU0 c59One = c59One - c59U := by
      ext x; rw [hobs0]; simp [c59One]
    have hu_u0 : c59PullbackObsU0 c59U = 0 := by
      ext x; rw [hobs0]; cases hx : x 0 <;> simp [c59U, hx]
    have h1_fl : c59PullbackFlipU c59One = c59One := rfl
    have hu_fl : c59PullbackFlipU c59U = c59One - c59U := by
      ext x; unfold c59PullbackFlipU c59One c59U; cases hx : x 0 <;> simp [hx]
    have hm1 : c59One ∈ V_u := Submodule.subset_span (Set.mem_insert _ _)
    have hmu : c59U ∈ V_u :=
      Submodule.subset_span (Set.mem_insert_of_mem _ (Set.mem_singleton _))
    intro g hg
    refine Submodule.span_induction ?_ ?_ ?_ ?_ hg
    · rintro _ (rfl | rfl)
      · rw [h1_u1, h1_u0, h1_fl]
        exact ⟨hmu, V_u.sub_mem hm1 hmu, hm1⟩
      · rw [hu_u1, hu_u0, hu_fl]
        exact ⟨hmu, V_u.zero_mem, V_u.sub_mem hm1 hmu⟩
    · refine ⟨?_, ?_, ?_⟩
      · have : c59PullbackObsU1 0 = 0 := by ext x; simp [c59PullbackObsU1, localPullback]
        rw [this]; exact V_u.zero_mem
      · have : c59PullbackObsU0 0 = 0 := by ext x; simp [c59PullbackObsU0, localPullback]
        rw [this]; exact V_u.zero_mem
      · exact V_u.zero_mem
    · rintro x y _ _ ⟨hx1, hx0, hxf⟩ ⟨hy1, hy0, hyf⟩
      have ha1 : c59PullbackObsU1 (x + y) = c59PullbackObsU1 x + c59PullbackObsU1 y := by
        ext z; simp [c59PullbackObsU1, localPullback, mul_add, Finset.sum_add_distrib]
      have ha0 : c59PullbackObsU0 (x + y) = c59PullbackObsU0 x + c59PullbackObsU0 y := by
        ext z; simp [c59PullbackObsU0, localPullback, mul_add, Finset.sum_add_distrib]
      have haf : c59PullbackFlipU (x + y) = c59PullbackFlipU x + c59PullbackFlipU y := rfl
      rw [ha1, ha0, haf]
      exact ⟨V_u.add_mem hx1 hy1, V_u.add_mem hx0 hy0, V_u.add_mem hxf hyf⟩
    · rintro c x _ ⟨hx1, hx0, hxf⟩
      have hs1 : c59PullbackObsU1 (c • x) = c • c59PullbackObsU1 x := by
        ext z; simp [c59PullbackObsU1, localPullback, Finset.mul_sum, mul_left_comm, mul_assoc]
      have hs0 : c59PullbackObsU0 (c • x) = c • c59PullbackObsU0 x := by
        ext z; simp [c59PullbackObsU0, localPullback, Finset.mul_sum, mul_left_comm, mul_assoc]
      have hsf : c59PullbackFlipU (c • x) = c • c59PullbackFlipU x := rfl
      rw [hs1, hs0, hsf]
      exact ⟨V_u.smul_mem c hx1, V_u.smul_mem c hx0, V_u.smul_mem c hxf⟩
  let linEqv : ((Fin 2 → Bool) → ℝ) ≃ₗ[ℝ] (Fin 4 → ℝ) :=
    LinearEquiv.funCongrLeft ℝ ℝ c59StateEquiv
  have hker_act : ∀ (ev : C59Event) (g : (Fin 2 → Bool) → ℝ),
      (c59Kernel ev).mulVec (linEqv g) =
        linEqv (match ev with
          | .obsU1 => c59PullbackObsU1 g
          | .obsU0 => c59PullbackObsU0 g
          | .flipU => c59PullbackFlipU g) := by
    intro ev g
    ext a
    cases ev with
    | obsU1 =>
      change (∑ b : Fin 4, (if a = b ∧ (c59StateEquiv a) 0 = true then (1 : ℝ) else 0) *
          g (c59StateEquiv b)) = c59PullbackObsU1 g (c59StateEquiv a)
      unfold c59PullbackObsU1 localPullback
      simp_rw [c59_idFactoredTrans_eq (c59StateEquiv a)]
      rw [← Finset.add_sum_erase Finset.univ _ (Finset.mem_univ a)]
      have her1 : ∑ b ∈ Finset.univ.erase a,
          (if a = b ∧ (c59StateEquiv a) 0 = true then (1 : ℝ) else 0) *
            g (c59StateEquiv b) = 0 :=
        Finset.sum_eq_zero fun b hb ↦ by simp [(Ne.symm (Finset.mem_erase.mp hb).1)]
      rw [her1, add_zero]
      rw [← Finset.add_sum_erase Finset.univ _ (Finset.mem_univ (c59StateEquiv a))]
      have her2 : ∑ x' ∈ Finset.univ.erase (c59StateEquiv a),
          (if x' = c59StateEquiv a then (1 : ℝ) else 0) * c59U x' * g x' = 0 :=
        Finset.sum_eq_zero fun x' hx' ↦ by simp [(Finset.mem_erase.mp hx').1]
      rw [her2, add_zero]
      simp [c59U]
    | obsU0 =>
      change (∑ b : Fin 4, (if a = b ∧ (c59StateEquiv a) 0 = false then (1 : ℝ) else 0) *
          g (c59StateEquiv b)) = c59PullbackObsU0 g (c59StateEquiv a)
      unfold c59PullbackObsU0 localPullback
      simp_rw [c59_idFactoredTrans_eq (c59StateEquiv a)]
      rw [← Finset.add_sum_erase Finset.univ _ (Finset.mem_univ a)]
      have her1 : ∑ b ∈ Finset.univ.erase a,
          (if a = b ∧ (c59StateEquiv a) 0 = false then (1 : ℝ) else 0) *
            g (c59StateEquiv b) = 0 :=
        Finset.sum_eq_zero fun b hb ↦ by simp [(Ne.symm (Finset.mem_erase.mp hb).1)]
      rw [her1, add_zero]
      rw [← Finset.add_sum_erase Finset.univ _ (Finset.mem_univ (c59StateEquiv a))]
      have her2 : ∑ x' ∈ Finset.univ.erase (c59StateEquiv a),
          (if x' = c59StateEquiv a then (1 : ℝ) else 0) * (1 - c59U x') * g x' = 0 :=
        Finset.sum_eq_zero fun x' hx' ↦ by simp [(Finset.mem_erase.mp hx').1]
      rw [her2, add_zero]
      cases h0 : (c59StateEquiv a) 0 <;> simp [c59U, h0]
    | flipU =>
      let b_fl := c59StateEquiv.symm
        (fun i ↦ if i = 0 then !((c59StateEquiv a) 0) else (c59StateEquiv a) 1)
      change (∑ b : Fin 4,
          (if c59StateEquiv b =
              (fun i ↦ if i = 0 then !((c59StateEquiv a) 0) else (c59StateEquiv a) 1)
            then (1 : ℝ) else 0) * g (c59StateEquiv b)) =
        g (fun i ↦ if i = 0 then !((c59StateEquiv a) 0) else (c59StateEquiv a) 1)
      rw [← Finset.add_sum_erase Finset.univ _ (Finset.mem_univ b_fl)]
      have her : ∑ b ∈ Finset.univ.erase b_fl,
          (if c59StateEquiv b =
              (fun i ↦ if i = 0 then !((c59StateEquiv a) 0) else (c59StateEquiv a) 1)
            then (1 : ℝ) else 0) * g (c59StateEquiv b) = 0 := by
        refine Finset.sum_eq_zero fun b hb ↦ ?_
        have hne : b ≠ b_fl := (Finset.mem_erase.mp hb).1
        have hval_ne : c59StateEquiv b ≠
            (fun i ↦ if i = 0 then !((c59StateEquiv a) 0) else (c59StateEquiv a) 1) := by
          intro hEq
          apply hne
          dsimp [b_fl]
          rw [← hEq, c59StateEquiv.symm_apply_apply]
        simp [hval_ne]
      rw [her, add_zero]
      dsimp [b_fl]
      rw [c59StateEquiv.apply_symm_apply]
      simp
  have hcl_u_eq : pullbackClosureSubspace c59Kernel {f1, fu} = V_u.map linEqv.toLinearMap := by
    apply le_antisymm
    · refine (pullbackClosureSubspace_unique_minimal c59Kernel {f1, fu}).2.2.2.1 _ ?_ ?_
      · intro f hf
        rcases Finset.mem_insert.mp hf with rfl | hsingle
        · exact ⟨c59One, Submodule.subset_span (Set.mem_insert _ _), rfl⟩
        · rw [Finset.mem_singleton.mp hsingle]
          exact ⟨c59U, Submodule.subset_span (Set.mem_insert_of_mem _ (Set.mem_singleton _)), rfl⟩
      · rintro ev _ ⟨g, hg, rfl⟩
        change (c59Kernel ev).mulVec (linEqv g) ∈ V_u.map linEqv.toLinearMap
        rw [hker_act ev g]
        rcases hVu_inv g hg with ⟨h1, h0, hfl⟩
        cases ev
        · exact ⟨_, h1, rfl⟩
        · exact ⟨_, h0, rfl⟩
        · exact ⟨_, hfl, rfl⟩
    · rintro _ ⟨g, hg, rfl⟩
      change linEqv g ∈ pullbackClosureSubspace c59Kernel {f1, fu}
      have hseed := (pullbackClosureSubspace_unique_minimal c59Kernel {f1, fu}).2.1
      have hlin_mem : linEqv.toLinearMap g ∈ pullbackClosureSubspace c59Kernel {f1, fu} := by
        refine Submodule.span_induction ?_ (by simp)
          (fun x y _ _ hx hy ↦ by rw [map_add]; exact Submodule.add_mem _ hx hy)
          (fun c x _ hx ↦ by rw [map_smul]; exact Submodule.smul_mem _ c hx) hg
        rintro _ (rfl | rfl)
        · exact hseed (Finset.mem_insert_self _ _)
        · exact hseed (Finset.mem_insert_of_mem (Finset.mem_singleton_self _))
      exact hlin_mem
  have hdim_cl_u : Module.finrank ℝ (pullbackClosureSubspace c59Kernel {f1, fu}) = 2 := by
    rw [hcl_u_eq]
    exact (Submodule.equivMapOfInjective linEqv.toLinearMap linEqv.injective V_u).finrank_eq.symm.trans hdim_Vu
  have hVuv_top : V_uv = ⊤ := by
    rw [eq_top_iff]
    intro g _
    have hm1 : c59One ∈ V_uv := Submodule.subset_span (by simp)
    have hmu : c59U ∈ V_uv := Submodule.subset_span (by simp)
    have hmv : c59V ∈ V_uv := Submodule.subset_span (by simp)
    have hmuv : c59UV ∈ V_uv := Submodule.subset_span (by simp)
    let x00 : Fin 2 → Bool := fun _ ↦ false
    let x10 : Fin 2 → Bool := fun i ↦ i == 0
    let x01 : Fin 2 → Bool := fun i ↦ i == 1
    let x11 : Fin 2 → Bool := fun _ ↦ true
    have hexp_g : g =
        g x00 • c59One +
        (g x10 - g x00) • c59U +
        (g x01 - g x00) • c59V +
        (g x11 - g x10 - g x01 + g x00) • c59UV := by
      ext x
      have hx : x = x00 ∨ x = x10 ∨ x = x01 ∨ x = x11 := by
        rcases h0 : x 0 <;> rcases h1 : x 1
        · left; ext i; fin_cases i <;> simp [x00, h0, h1]
        · right; right; left; ext i; fin_cases i <;> simp [x01, h0, h1]
        · right; left; ext i; fin_cases i <;> simp [x10, h0, h1]
        · right; right; right; ext i; fin_cases i <;> simp [x11, h0, h1]
      rcases hx with rfl | rfl | rfl | rfl <;>
        simp [c59One, c59U, c59V, c59UV, x00, x10, x01, x11]; ring
    rw [hexp_g]
    exact V_uv.add_mem
      (V_uv.add_mem
        (V_uv.add_mem (V_uv.smul_mem _ hm1) (V_uv.smul_mem _ hmu))
        (V_uv.smul_mem _ hmv))
      (V_uv.smul_mem _ hmuv)
  have hdim_Vuv : Module.finrank ℝ V_uv = 4 := by
    rw [hVuv_top, finrank_top, Module.finrank_fintype_fun_eq_card]
    simp
  have hcl_uv_top : pullbackClosureSubspace c59Kernel {f1, fu, fv} = ⊤ := by
    rcases pullbackClosureSubspace_unique_minimal c59Kernel {f1, fu, fv} with
      ⟨_, hseed, hinv, _, _, _⟩
    have hf1 : linEqv c59One ∈ pullbackClosureSubspace c59Kernel {f1, fu, fv} :=
      hseed (by change f1 ∈ _; simp)
    have hfu : linEqv c59U ∈ pullbackClosureSubspace c59Kernel {f1, fu, fv} :=
      hseed (by change fu ∈ _; simp)
    have hfv : linEqv c59V ∈ pullbackClosureSubspace c59Kernel {f1, fu, fv} :=
      hseed (by change fv ∈ _; simp)
    have hfuv : linEqv c59UV ∈ pullbackClosureSubspace c59Kernel {f1, fu, fv} := by
      rw [← c59_pullback_generates_crossterm_and_expands_dim.1]
      have hact := hker_act .obsU1 c59V
      dsimp at hact
      rw [← hact]
      exact hinv .obsU1 _ hfv
    rw [eq_top_iff]
    intro y _
    have hy : linEqv.symm y ∈ V_uv := by rw [hVuv_top]; trivial
    have hmap_mem : linEqv.toLinearMap (linEqv.symm y) ∈
        pullbackClosureSubspace c59Kernel {f1, fu, fv} := by
      refine Submodule.span_induction ?_ (by simp)
        (fun a b _ _ ha hb ↦ by rw [map_add]; exact Submodule.add_mem _ ha hb)
        (fun c a _ ha ↦ by rw [map_smul]; exact Submodule.smul_mem _ c ha) hy
      rintro _ (rfl | rfl | rfl | rfl)
      · exact hf1
      · exact hfu
      · exact hfv
      · exact hfuv
    simpa using hmap_mem
  have hdim_cl_uv : Module.finrank ℝ (pullbackClosureSubspace c59Kernel {f1, fu, fv}) = 4 := by
    rw [hcl_uv_top, finrank_top, Module.finrank_fintype_fun_eq_card, Fintype.card_fin]
  exact ⟨hdim_Vu, hVu_inv, hdim_cl_u, hdim_Vuv, hdim_cl_uv⟩

end Theorem2DPart3

end

end AlayaFormal.OnlineState.MemoryDecisionPullback
