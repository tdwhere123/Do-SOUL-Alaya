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
public import Mathlib.LinearAlgebra.Matrix.Rank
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

end Theorem2DPart3

end

end AlayaFormal.OnlineState.MemoryDecisionPullback
