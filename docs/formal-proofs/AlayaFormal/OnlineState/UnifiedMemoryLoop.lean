module

public import Mathlib

@[expose] public section

/-!
# Constructive components of the unified memory loop

Finite models cover winning hypergraphs and cover/color separation; adaptive
probe trees and Kraft bounds; task-acceptance faithful slices, their tail,
expectation and geometric capacity bounds; first-moment adaptive stopping and
the clamped one-round obstruction; general parity-block operational rereads;
virtual-pending physical synchronization and primal-dual potential accounting;
stateful cube adversaries and capacity-one singleton streams; affine and
nonlinear recovery; external factor interfaces and parity-port witnesses;
encoder DAG optimality, exact one-state knapsack and height-ordered tabulation;
bundle deduplication and thresholded marginal pruning; claim/version scoped
epistemic transitions; finite wealth trees, likelihood ratios, detection bounds,
and misspecified closed-model witnesses; finite-action vector-budget planning
with five memory zones and protected exit; and menu-aware union execution with
revision boundaries and a competitive bound on the actual accumulated reads.

Mathematical boundaries remain explicit. Total primal-dual stream execution
uses positive atom weights and bytes; zero-weight tight insertion and finite
tight saturation are also proved, without extending the termination claim.
Epoch Kraft allocation is a finite-prefix result, not an unbounded path-space
birth process. S.14 gives an extensional active-set iteration/lfp identity, not
a theorem about a low-level index layout. Statistical rejection is distinct
from logical issuance, and virtual insertion is distinct from physical reads.
The constant one-third stopping factor needs its stated capacity regime; the
general first-moment factor stays positive whenever the slice capacity is less
than the completion threshold. All-pairs overlap subtraction fails for triple
overlap; prefix increments supply the unconditional deduplication identity.

One-file ownership follows the task's explicit boundary. The sections share
Mathlib dependencies and keep their hypotheses visible at each interface.
-/

namespace AlayaFormal.OnlineState

open scoped BigOperators

/-! ## Winning hypergraphs and the graph/cover separation -/

/-- Two distinct states are incompatible exactly when no action wins on both. -/
def umIncompatible {X A : Type*} (W : A → Set X) (x y : X) : Prop :=
  x ≠ y ∧ ¬ ∃ a, x ∈ W a ∧ y ∈ W a

def umColorable {X A : Type*} (W : A → Set X) (k : ℕ) : Prop :=
  ∃ c : X → Fin k, ∀ x y, umIncompatible W x y → c x ≠ c y

def umActionCover {X A : Type*} (W : A → Set X) (k : ℕ) : Prop :=
  ∃ a : Fin k → A, ∀ x, ∃ i, x ∈ W (a i)

theorem um_cover_induces_coloring {X A : Type*} {W : A → Set X} {k : ℕ}
    (h : umActionCover W k) : umColorable W k := by
  classical
  obtain ⟨a, ha⟩ := h
  choose c hc using ha
  refine ⟨c, ?_⟩
  intro x y hxy heq
  exact hxy.2 ⟨a (c x), hc x, by rw [heq]; exact hc y⟩

theorem um_clique_le_colors {X A : Type*} [DecidableEq X]
    {W : A → Set X} {s : Finset X} {k : ℕ}
    (hs : ∀ x ∈ s, ∀ y ∈ s, x ≠ y → umIncompatible W x y)
    (hc : umColorable W k) : s.card ≤ k := by
  obtain ⟨c, hc⟩ := hc
  have hinj : Function.Injective (fun x : {x // x ∈ s} => c x.1) := by
    intro x y h
    apply Subtype.ext
    by_contra hne
    exact hc x y (hs x x.2 y y.2 hne) h
  simpa using Fintype.card_le_of_injective _ hinj

/-- Minimum means least feasible number, not an arbitrary upper certificate. -/
def umLeastColorNumber {X A : Type*} (W : A → Set X) (n : ℕ) : Prop :=
  umColorable W n ∧ ∀ k, umColorable W k → n ≤ k

def umLeastCoverNumber {X A : Type*} (W : A → Set X) (n : ℕ) : Prop :=
  umActionCover W n ∧ ∀ k, umActionCover W k → n ≤ k

theorem um_chromatic_le_cover {X A : Type*} {W : A → Set X} {χ χcov : ℕ}
    (hc : umLeastColorNumber W χ) (hw : umLeastCoverNumber W χcov) : χ ≤ χcov :=
  hc.2 χcov (um_cover_induces_coloring hw.1)

def umSevenWins (a : Fin 12) : Finset (Fin 7) :=
  ![{2, 4}, {4, 1}, {1, 3}, {0, 5}, {5, 6}, {0, 6},
    {0, 2}, {5, 2}, {6, 2}, {0, 3}, {5, 3}, {6, 3}] a

def umSevenW (a : Fin 12) : Set (Fin 7) := ↑(umSevenWins a)

theorem um_seven_three_coloring : umColorable umSevenW 3 := by
  refine ⟨![0, 1, 0, 1, 2, 0, 0], ?_⟩
  unfold umIncompatible umSevenW
  decide

set_option maxRecDepth 100000 in
set_option maxHeartbeats 4000000 in
theorem um_seven_not_two_colorable : ¬ umColorable umSevenW 2 := by
  unfold umColorable umIncompatible umSevenW
  decide

theorem um_seven_chromatic_three : umLeastColorNumber umSevenW 3 := by
  refine ⟨um_seven_three_coloring, ?_⟩
  intro k hk
  by_contra hn
  have hk2 : k ≤ 2 := by omega
  obtain ⟨c, hc⟩ := hk
  apply um_seven_not_two_colorable
  refine ⟨fun x => ⟨(c x).val, lt_of_lt_of_le (c x).isLt hk2⟩, ?_⟩
  intro x y hxy heq
  exact hc x y hxy (Fin.ext (congrArg (fun i : Fin 2 => i.val) heq))

theorem um_seven_four_cover : umActionCover umSevenW 4 := by
  refine ⟨![0, 2, 3, 4], ?_⟩
  unfold umSevenW
  decide

set_option maxRecDepth 100000 in
set_option maxHeartbeats 4000000 in
theorem um_seven_not_three_cover : ¬ umActionCover umSevenW 3 := by
  unfold umActionCover umSevenW
  decide

theorem um_seven_cover_four : umLeastCoverNumber umSevenW 4 := by
  refine ⟨um_seven_four_cover, ?_⟩
  intro k hk
  by_contra hn
  have hk3 : k ≤ 3 := by omega
  obtain ⟨a, ha⟩ := hk
  apply um_seven_not_three_cover
  refine ⟨fun i => if h : i.val < k then a ⟨i.val, h⟩ else 0, ?_⟩
  intro x
  obtain ⟨i, hi⟩ := ha x
  refine ⟨⟨i.val, lt_of_lt_of_le i.isLt hk3⟩, ?_⟩
  simpa only [dite_eq_left i.isLt] using hi

set_option maxRecDepth 100000 in
set_option maxHeartbeats 4000000 in
theorem um_seven_clique_two :
    (∃ s : Finset (Fin 7), s.card = 2 ∧
      ∀ x ∈ s, ∀ y ∈ s, x ≠ y → umIncompatible umSevenW x y) ∧
    (∀ s : Finset (Fin 7),
      (∀ x ∈ s, ∀ y ∈ s, x ≠ y → umIncompatible umSevenW x y) → s.card ≤ 2) := by
  constructor
  · refine ⟨{0, 1}, by decide, ?_⟩
    unfold umIncompatible umSevenW
    decide
  · have h : ∀ s ∈ (Finset.univ : Finset (Fin 7)).powerset,
        (∀ x ∈ s, ∀ y ∈ s, x ≠ y → umIncompatible umSevenW x y) → s.card ≤ 2 := by
      unfold umIncompatible umSevenW
      decide
    intro s hs
    exact h s (by simp) hs

/-- One non-Helly task simultaneously has ω=2 < χ=3 < χ_cov=4. -/
theorem um_strict_seven_state_separation :
    umLeastColorNumber umSevenW 3 ∧ umLeastCoverNumber umSevenW 4 ∧
    (∃ s : Finset (Fin 7), s.card = 2 ∧
      ∀ x ∈ s, ∀ y ∈ s, x ≠ y → umIncompatible umSevenW x y) ∧
    (∀ s : Finset (Fin 7),
      (∀ x ∈ s, ∀ y ∈ s, x ≠ y → umIncompatible umSevenW x y) → s.card ≤ 2) :=
  ⟨um_seven_chromatic_three, um_seven_cover_four, um_seven_clique_two⟩

/-! ## Binary adaptive observation trees -/

inductive UMProbeTree (X A : Type*) where
  | leaf : A → UMProbeTree X A
  | probe : (X → Bool) → UMProbeTree X A → UMProbeTree X A → UMProbeTree X A

def umProbeDepth {X A : Type*} : UMProbeTree X A → ℕ
  | .leaf _ => 0
  | .probe _ l r => max (umProbeDepth l) (umProbeDepth r) + 1

def umProbeLeaves {X A : Type*} : UMProbeTree X A → ℕ
  | .leaf _ => 1
  | .probe _ l r => umProbeLeaves l + umProbeLeaves r

def umProbeEval {X A : Type*} : UMProbeTree X A → X → A
  | .leaf a, _ => a
  | .probe q l r, x => if q x then umProbeEval r x else umProbeEval l x

def umKraftMass {X A : Type*} : UMProbeTree X A → ℚ
  | .leaf _ => 1
  | .probe _ l r => (umKraftMass l + umKraftMass r) / 2

theorem um_binary_kraft {X A : Type*} (t : UMProbeTree X A) : umKraftMass t = 1 := by
  induction t with
  | leaf => rfl
  | probe _ _ _ ihl ihr => simp [umKraftMass, ihl, ihr]

theorem um_adaptive_leaf_bound {X A : Type*} (t : UMProbeTree X A) {B : ℕ}
    (h : umProbeDepth t ≤ B) : umProbeLeaves t ≤ 2 ^ B := by
  induction B generalizing t with
  | zero =>
      cases t with
      | leaf => simp [umProbeLeaves]
      | probe q l r => simp [umProbeDepth] at h
  | succ B ih =>
      cases t with
      | leaf =>
          simp only [umProbeLeaves]
          exact Nat.one_le_iff_ne_zero.mpr (pow_ne_zero _ (by decide))
      | probe q l r =>
          have hl : umProbeDepth l ≤ B := by
            have := le_max_left (umProbeDepth l) (umProbeDepth r)
            simp only [umProbeDepth] at h
            omega
          have hr : umProbeDepth r ≤ B := by
            have := le_max_right (umProbeDepth l) (umProbeDepth r)
            simp only [umProbeDepth] at h
            omega
          simp only [umProbeLeaves, pow_succ]
          have := ih l hl
          have := ih r hr
          omega

theorem um_memory_observation_leaf_bound {X A : Type*} (M B : ℕ)
    (forest : Fin (2 ^ M) → UMProbeTree X A)
    (h : ∀ z, umProbeDepth (forest z) ≤ B) :
    ∑ z, umProbeLeaves (forest z) ≤ 2 ^ (M + B) := by
  calc
    _ ≤ ∑ _z : Fin (2 ^ M), 2 ^ B :=
      Finset.sum_le_sum fun z _ => um_adaptive_leaf_bound (forest z) (h z)
    _ = _ := by simp [pow_add]

/-- Zero-observation sharp witness: encode the index of a winning action. -/
theorem um_zero_observation_cover_realization {X A : Type*} {W : A → Set X} {k : ℕ}
    (h : umActionCover W k) :
    ∃ (encode : X → Fin k) (forest : Fin k → UMProbeTree X A),
      (∀ z, umProbeDepth (forest z) = 0) ∧
      ∀ x, x ∈ W (umProbeEval (forest (encode x)) x) := by
  classical
  obtain ⟨a, ha⟩ := h
  choose encode he using ha
  exact ⟨encode, fun z => .leaf (a z), fun _ => rfl, he⟩

/-- C77(a): a blind pair of zero outputs always has exactly one correct coordinate.
The correct coordinate depends on the unknown bit, so it is not an I-Faith issuance. -/
theorem um_unlabelled_errors_zero_probe_escape (y : Bool) :
    ((if y = false then 1 else 0) + (if (!y) = false then 1 else 0) : ℕ) = 1 ∧
      ¬ (y = false ∧ (!y) = false) := by
  cases y <;> decide

theorem um_unlabelled_errors_many_pairs {t : ℕ} (y : Fin t → Bool) :
    ∑ i, ((if y i = false then 1 else 0) + (if (!(y i)) = false then 1 else 0) : ℕ) = t := by
  simp_rw [(um_unlabelled_errors_zero_probe_escape _).1]
  simp

def umTerminalActions {X A : Type*} [DecidableEq A] : UMProbeTree X A → Finset A
  | .leaf a => {a}
  | .probe _ l r => umTerminalActions l ∪ umTerminalActions r

theorem um_terminal_action_card {X A : Type*} [DecidableEq A] (t : UMProbeTree X A) :
    (umTerminalActions t).card ≤ umProbeLeaves t := by
  induction t with
  | leaf => simp [umTerminalActions, umProbeLeaves]
  | probe _ l r ihl ihr =>
      exact (Finset.card_union_le _ _).trans (Nat.add_le_add ihl ihr)

theorem um_eval_terminal_action {X A : Type*} [DecidableEq A]
    (t : UMProbeTree X A) (x : X) : umProbeEval t x ∈ umTerminalActions t := by
  induction t with
  | leaf => simp [umProbeEval, umTerminalActions]
  | probe q l r ihl ihr =>
      simp only [umProbeEval, umTerminalActions]
      split_ifs <;> simp_all

theorem um_cover_from_supported_output {X A : Type*} [DecidableEq A]
    (W : A → Set X) (out : X → A) (support : Finset A)
    (hs : ∀ x, out x ∈ support) (hw : ∀ x, x ∈ W (out x)) :
    umActionCover W support.card := by
  classical
  refine ⟨fun i => (support.equivFin.symm i).val, ?_⟩
  intro x
  refine ⟨support.equivFin ⟨out x, hs x⟩, ?_⟩
  simpa using hw x

/-- The universal zero-loss action-fiber bound, with fully adaptive binary probes. -/
theorem um_zero_loss_memory_observation {X A : Type*} [DecidableEq A]
    (M B : ℕ) (W : A → Set X) (encode : X → Fin (2 ^ M))
    (forest : Fin (2 ^ M) → UMProbeTree X A)
    (hdepth : ∀ z, umProbeDepth (forest z) ≤ B)
    (hcorrect : ∀ x, x ∈ W (umProbeEval (forest (encode x)) x))
    {χcov : ℕ} (hχ : umLeastCoverNumber W χcov) : χcov ≤ 2 ^ (M + B) := by
  classical
  let S := Finset.univ.biUnion (fun z => umTerminalActions (forest z))
  have hs : ∀ x, umProbeEval (forest (encode x)) x ∈ S := by
    intro x
    exact Finset.mem_biUnion.mpr ⟨encode x, Finset.mem_univ _, um_eval_terminal_action _ _⟩
  have hcard : S.card ≤ 2 ^ (M + B) := by
    calc
      _ ≤ ∑ z, (umTerminalActions (forest z)).card := Finset.card_biUnion_le
      _ ≤ ∑ z, umProbeLeaves (forest z) := Finset.sum_le_sum fun z _ => um_terminal_action_card _
      _ ≤ _ := um_memory_observation_leaf_bound M B forest hdepth
  exact (hχ.2 _ (um_cover_from_supported_output W _ S hs hcorrect)).trans hcard

theorem um_pow_two_covers (n : ℕ) : ∃ b : ℕ, n ≤ 2 ^ b := by
  refine ⟨n, ?_⟩
  induction n with
  | zero => norm_num
  | succ n ih =>
      have hp : 1 ≤ 2 ^ n := Nat.one_le_iff_ne_zero.mpr (pow_ne_zero _ (by decide))
      rw [pow_succ]
      omega

/-- Integer ceiling log₂, defined by its exact bit-capacity meaning. -/
noncomputable def umCeilLog2 (n : ℕ) : ℕ := Nat.find (um_pow_two_covers n)

theorem um_zero_loss_bit_tradeoff {X A : Type*} [DecidableEq A]
    (M B : ℕ) (W : A → Set X) (encode : X → Fin (2 ^ M))
    (forest : Fin (2 ^ M) → UMProbeTree X A)
    (hdepth : ∀ z, umProbeDepth (forest z) ≤ B)
    (hcorrect : ∀ x, x ∈ W (umProbeEval (forest (encode x)) x))
    {χcov : ℕ} (hχ : umLeastCoverNumber W χcov) : umCeilLog2 χcov ≤ M + B :=
  Nat.find_min' _ (um_zero_loss_memory_observation M B W encode forest hdepth hcorrect hχ)

structure UMFiniteLaw (X : Type*) [Fintype X] where
  weight : X → ℝ
  nonneg : ∀ x, 0 ≤ weight x
  total : ∑ x, weight x = 1

def umMass {X : Type*} [Fintype X] (μ : UMFiniteLaw X) (S : Finset X) : ℝ :=
  ∑ x ∈ S, μ.weight x

def umExpected {X : Type*} [Fintype X] (μ : UMFiniteLaw X) (f : X → ℝ) : ℝ :=
  ∑ x, μ.weight x * f x

theorem um_mass_nonnegative {X : Type*} [Fintype X] (μ : UMFiniteLaw X) (S : Finset X) :
    0 ≤ umMass μ S := Finset.sum_nonneg (fun x _ => μ.nonneg x)

theorem um_mass_mono {X : Type*} [Fintype X] (μ : UMFiniteLaw X)
    {S T : Finset X} (h : S ⊆ T) : umMass μ S ≤ umMass μ T :=
  Finset.sum_le_sum_of_subset_of_nonneg h (fun x _ _ => μ.nonneg x)

theorem um_mass_le_one {X : Type*} [Fintype X] (μ : UMFiniteLaw X) (S : Finset X) :
    umMass μ S ≤ 1 := by
  have h := um_mass_mono μ (Finset.subset_univ S)
  simpa [umMass, μ.total] using h

theorem um_mass_fiber_partition {X L : Type*} [Fintype X] [Fintype L] [DecidableEq L]
    (μ : UMFiniteLaw X) (G : Finset X) (label : X → L) :
    ∑ l, umMass μ (G.filter (fun x => label x = l)) = umMass μ G := by
  simp only [umMass, Finset.sum_filter]
  rw [Finset.sum_comm]
  simp

noncomputable def umWinUnion {X A : Type*} [Fintype X]
    (W : A → Set X) (S : Finset A) : Finset X := by
  classical
  exact Finset.univ.filter (fun x => ∃ a ∈ S, x ∈ W a)

noncomputable def umMaxCoverMass {X A : Type*} [Fintype X] [Fintype A]
    (μ : UMFiniteLaw X) (W : A → Set X) (k : ℕ) : ℝ := by
  classical
  exact (Finset.univ.powerset.filter (fun S : Finset A => S.card ≤ k)).sup'
    (by refine ⟨∅, ?_⟩; simp) (fun S => umMass μ (umWinUnion W S))

theorem um_win_mass_le_max {X A : Type*} [Fintype X] [Fintype A]
    (μ : UMFiniteLaw X) (W : A → Set X) (k : ℕ) (S : Finset A) (hk : S.card ≤ k) :
    umMass μ (umWinUnion W S) ≤ umMaxCoverMass μ W k := by
  classical
  exact Finset.le_sup' (fun S => umMass μ (umWinUnion W S)) (by simp [hk])

/-- Eq. 8.1b for an arbitrary supported output rule.  No correctness assumption
is made: inputs outside the union of its action wins incur the actual gap. -/
theorem um_rate_distortion_task_loss {X A : Type*} [Fintype X] [Fintype A]
    (μ : UMFiniteLaw X) (W : A → Set X) (out : X → A) (loss : X → A → ℝ)
    (S : Finset A) (k : ℕ) (hs : ∀ x, out x ∈ S) (hk : S.card ≤ k)
    {ε : ℝ} (hε : 0 ≤ ε) (hloss : ∀ x a, 0 ≤ loss x a)
    (hgap : ∀ x a, x ∉ W a → ε ≤ loss x a) :
    ε * (1 - umMaxCoverMass μ W k) ≤ umExpected μ (fun x => loss x (out x)) := by
  classical
  let U := umWinUnion W S
  have hpoint : ∀ x, ε * (if x ∈ U then 0 else 1) ≤ loss x (out x) := by
    intro x
    split_ifs with hx
    · simpa using hloss x (out x)
    · simp only [mul_one]
      apply hgap
      intro hwin
      apply hx
      exact Finset.mem_filter.mpr ⟨Finset.mem_univ _, out x, hs x, hwin⟩
  have hid : (∑ x, μ.weight x * (if x ∈ U then (0 : ℝ) else 1)) = 1 - umMass μ U := by
    have hp : ∀ x, μ.weight x * (if x ∈ U then (0 : ℝ) else 1) =
        μ.weight x - (if x ∈ U then μ.weight x else 0) := by
      intro x
      split_ifs <;> ring
    simp_rw [hp]
    rw [Finset.sum_sub_distrib, μ.total]
    simp [umMass]
  have hmax := um_win_mass_le_max μ W k S hk
  calc
    _ ≤ ε * (1 - umMass μ U) := mul_le_mul_of_nonneg_left (by linarith) hε
    _ = ∑ x, μ.weight x * (ε * (if x ∈ U then 0 else 1)) := by
      rw [← hid, Finset.mul_sum]
      apply Finset.sum_congr rfl
      intro x _
      ring
    _ ≤ _ := Finset.sum_le_sum fun x _ => mul_le_mul_of_nonneg_left (hpoint x) (μ.nonneg x)

theorem um_randomized_task_loss {X A R : Type*} [Fintype X] [Fintype A] [Fintype R]
    (μ : UMFiniteLaw X) (ν : UMFiniteLaw R) (W : A → Set X)
    (out : R → X → A) (loss : X → A → ℝ) (S : R → Finset A) (k : ℕ)
    (hs : ∀ r x, out r x ∈ S r) (hk : ∀ r, (S r).card ≤ k)
    {ε : ℝ} (hε : 0 ≤ ε) (hloss : ∀ x a, 0 ≤ loss x a)
    (hgap : ∀ x a, x ∉ W a → ε ≤ loss x a) :
    ε * (1 - umMaxCoverMass μ W k) ≤
      umExpected ν (fun r => umExpected μ (fun x => loss x (out r x))) := by
  have h := fun r => um_rate_distortion_task_loss μ W (out r) loss (S r) k
    (hs r) (hk r) hε hloss hgap
  calc
    _ = ∑ r, ν.weight r * (ε * (1 - umMaxCoverMass μ W k)) := by
      rw [← Finset.sum_mul, ν.total, one_mul]
    _ ≤ _ := Finset.sum_le_sum fun r _ => mul_le_mul_of_nonneg_left (h r) (ν.nonneg r)

/-! ## I-Faith simultaneous-success slice bound -/

def umLeafCylinder {X L : Type*} [Fintype X] [DecidableEq L]
    (tree : UMProbeTree X L) (leaf : L) : Finset X :=
  Finset.univ.filter (fun x => umProbeEval tree x = leaf)

def umAcceptMatchCylinder {X A : Type*} {K : ℕ}
    (C : Finset X) (accept : X → Fin K → A → Prop) [∀ x j a, Decidable (accept x j a)] (J : Finset (Fin K)) (a : Fin K → A) : Finset X :=
  C.filter (fun x => ∀ j ∈ J, accept x j (a j))

/-- All non-abstaining indices and their values are fixed by a leaf, before
testing whether they happen to be correct.  Distinct leaf labels represent
actual transcript cylinders, rather than unions of unrelated transcripts. -/
structure UMAcceptFaithSlice {X A L : Type*} [Fintype X] [DecidableEq X]
    [Fintype L] [DecidableEq L] (K M m : ℕ) (μ : UMFiniteLaw X) (G : Finset X)
    (accept : X → Fin K → A → Prop) [∀ x j a, Decidable (accept x j a)] (ρ : ℕ → ℝ) where
  encode : X → Fin (2 ^ M)
  forest : Fin (2 ^ M) → UMProbeTree X L
  issued : Fin (2 ^ M) → L → Finset (Fin K)
  values : Fin (2 ^ M) → L → Fin K → A
  depth : ∀ z, umProbeDepth (forest z) ≤ m
  distinct : ∀ z, (umTerminalActions (forest z)).card = umProbeLeaves (forest z)
  rate_nonneg : ∀ k, 0 ≤ ρ k
  faithful : ∀ x ∈ G, ∀ j ∈ issued (encode x) (umProbeEval (forest (encode x)) x),
    accept x j (values (encode x) (umProbeEval (forest (encode x)) x) j)
  uncertainty : ∀ z, umProbeDepth (forest z) ≤ m →
    (umTerminalActions (forest z)).card = umProbeLeaves (forest z) →
    ∀ leaf J a, J.Nonempty →
      umMass μ (umAcceptMatchCylinder (umLeafCylinder (forest z) leaf) accept J a) ≤
        ρ J.card * umMass μ (umLeafCylinder (forest z) leaf)

section AcceptFaithSlice

variable {X A L : Type*} [Fintype X] [DecidableEq X]
  [Fintype L] [DecidableEq L] {K M m : ℕ} {μ : UMFiniteLaw X} {G : Finset X}
  {accept : X → Fin K → A → Prop} [∀ x j a, Decidable (accept x j a)] {ρ : ℕ → ℝ}

def umAcceptSliceCount (S : UMAcceptFaithSlice (L := L) K M m μ G accept ρ) (x : X) : ℕ :=
  if x ∈ G then (S.issued (S.encode x) (umProbeEval (S.forest (S.encode x)) x)).card else 0

theorem um_accept_slice_count_le (S : UMAcceptFaithSlice (L := L) K M m μ G accept ρ) (x : X) :
    umAcceptSliceCount S x ≤ K := by
  unfold umAcceptSliceCount
  split_ifs
  · exact (Finset.card_le_card (Finset.subset_univ _)).trans_eq (by simp)
  · exact Nat.zero_le _

theorem um_accept_faithful_slice_tail (S : UMAcceptFaithSlice (L := L) K M m μ G accept ρ)
    (k : ℕ) (hk : 1 ≤ k) :
    umMass μ (Finset.univ.filter (fun x => k ≤ umAcceptSliceCount S x)) ≤
      min 1 ((2 ^ M : ℕ) * ρ k) := by
  classical
  let F := Finset.univ.filter (fun x => k ≤ umAcceptSliceCount S x)
  let label : X → Fin (2 ^ M) × L := fun x =>
    (S.encode x, umProbeEval (S.forest (S.encode x)) x)
  have hlocal : ∀ z l, umMass μ (F.filter (fun x => label x = (z, l))) ≤
      ρ k * umMass μ (umLeafCylinder (S.forest z) l) := by
    intro z l
    by_cases hsize : k ≤ (S.issued z l).card
    · obtain ⟨J, hJ, hcard⟩ := Finset.exists_subset_card_eq hsize
      have hJne : J.Nonempty := Finset.card_pos.mp (by omega)
      have hsub : F.filter (fun x => label x = (z, l)) ⊆
          umAcceptMatchCylinder (umLeafCylinder (S.forest z) l) accept J (S.values z l) := by
        intro x hx
        obtain ⟨hxF, he⟩ := Finset.mem_filter.mp hx
        have hz : S.encode x = z := congrArg Prod.fst he
        have hl : umProbeEval (S.forest z) x = l := by
          simpa only [label, hz] using congrArg Prod.snd he
        have hxG : x ∈ G := by
          by_contra hn
          have hxk := (Finset.mem_filter.mp hxF).2
          simp only [umAcceptSliceCount, ite_eq_right hn] at hxk
          omega
        apply Finset.mem_filter.mpr
        refine ⟨by simp [umLeafCylinder, hl], ?_⟩
        intro j hj
        have hj' : j ∈ S.issued (S.encode x) (umProbeEval (S.forest (S.encode x)) x) := by
          simpa only [hz, hl] using hJ hj
        simpa only [hz, hl] using S.faithful x hxG j hj'
      have hb := S.uncertainty z (S.depth z) (S.distinct z) l J (S.values z l) hJne
      rw [hcard] at hb
      exact (um_mass_mono μ hsub).trans hb
    · have hempty : F.filter (fun x => label x = (z, l)) = ∅ := by
        apply Finset.eq_empty_iff_forall_notMem.mpr
        intro x hx
        obtain ⟨hxF, he⟩ := Finset.mem_filter.mp hx
        have hz : S.encode x = z := congrArg Prod.fst he
        have hl : umProbeEval (S.forest z) x = l := by
          simpa only [label, hz] using congrArg Prod.snd he
        have hxk := (Finset.mem_filter.mp hxF).2
        unfold umAcceptSliceCount at hxk
        split_ifs at hxk
        · exact hsize (by simpa only [hz, hl] using hxk)
        · omega
      rw [hempty]
      simpa [umMass] using mul_nonneg (S.rate_nonneg k)
        (um_mass_nonnegative μ (umLeafCylinder (S.forest z) l))
  apply le_min (um_mass_le_one μ F)
  calc
    _ = ∑ zl, umMass μ (F.filter (fun x => label x = zl)) :=
      (um_mass_fiber_partition μ F label).symm
    _ ≤ ∑ z : Fin (2 ^ M), ∑ l : L, ρ k * umMass μ (umLeafCylinder (S.forest z) l) := by
      rw [Fintype.sum_prod_type]
      exact Finset.sum_le_sum fun z _ => Finset.sum_le_sum fun l _ => hlocal z l
    _ = ∑ _z : Fin (2 ^ M), ρ k := by
      apply Finset.sum_congr rfl
      intro z _
      rw [← Finset.mul_sum]
      have hp := um_mass_fiber_partition μ Finset.univ (umProbeEval (S.forest z))
      change (∑ l, umMass μ (umLeafCylinder (S.forest z) l)) = _ at hp
      rw [hp]
      simp [umMass, μ.total]
    _ = _ := by simp

theorem um_finite_count_tail_identity (K n : ℕ) (hn : n ≤ K) :
    (n : ℝ) = ∑ k ∈ Finset.range K, if k + 1 ≤ n then (1 : ℝ) else 0 := by
  induction K generalizing n with
  | zero =>
      have he : n = 0 := by omega
      subst n
      simp
  | succ K ih =>
      rw [Finset.sum_range_succ]
      by_cases he : n = K + 1
      · subst n
        have hs : (∑ k ∈ Finset.range K, if k + 1 ≤ K + 1 then (1 : ℝ) else 0) = K := by
          calc
            _ = ∑ _k ∈ Finset.range K, (1 : ℝ) := by
              apply Finset.sum_congr rfl
              intro k hk
              rw [ite_eq_left (by have := Finset.mem_range.mp hk; omega)]
            _ = _ := by simp
        rw [hs]
        simp
      · have hnK : n ≤ K := by omega
        rw [← ih n hnK]
        simp [show ¬ K + 1 ≤ n by omega]

noncomputable def umSliceCapacity (K M : ℕ) (ρ : ℕ → ℝ) : ℝ :=
  ∑ k ∈ Finset.range K, min 1 ((2 ^ M : ℕ) * ρ (k + 1))

theorem um_accept_faithful_slice_expected_capacity (S : UMAcceptFaithSlice (L := L) K M m μ G accept ρ) :
    umExpected μ (fun x => (umAcceptSliceCount S x : ℝ)) ≤ umSliceCapacity K M ρ := by
  classical
  have hid : umExpected μ (fun x => (umAcceptSliceCount S x : ℝ)) =
      ∑ k ∈ Finset.range K, umMass μ (Finset.univ.filter (fun x => k + 1 ≤ umAcceptSliceCount S x)) := by
    unfold umExpected
    simp_rw [um_finite_count_tail_identity K _ (um_accept_slice_count_le S _), Finset.mul_sum]
    rw [Finset.sum_comm]
    apply Finset.sum_congr rfl
    intro k _
    simp [umMass, Finset.sum_filter, mul_ite]
  rw [hid]
  exact Finset.sum_le_sum fun k _ => um_accept_faithful_slice_tail S (k + 1) (by omega)

/-- Eq. 8.1c on the actual finite sequence of certified m-probe slices.
Completion and zero false issuance hold simultaneously on G; the rate bound
was derived above from leaf-fixed indices and conditional uncertainty. -/
theorem um_accept_simultaneous_success_slice_bound (P Kabs : ℕ) (δ : ℝ)
    (slices : Fin (P / m + 1) → UMAcceptFaithSlice (L := L) K M m μ G accept ρ)
    (hsuccess : 1 - δ ≤ umMass μ G)
    (hcomplete : ∀ x ∈ G, Kabs ≤ ∑ e, umAcceptSliceCount (slices e) x) :
    (1 - δ) * (Kabs : ℝ) ≤ (P / m + 1 : ℕ) * umSliceCapacity K M ρ := by
  classical
  have hpoint : ∀ x, (if x ∈ G then (Kabs : ℝ) else 0) ≤
      ∑ e, (umAcceptSliceCount (slices e) x : ℝ) := by
    intro x
    by_cases hx : x ∈ G
    · rw [ite_eq_left hx]
      exact_mod_cast hcomplete x hx
    · rw [ite_eq_right hx]
      exact Finset.sum_nonneg (fun _ _ => Nat.cast_nonneg _)
  calc
    _ ≤ (Kabs : ℝ) * umMass μ G := by
      have h := mul_le_mul_of_nonneg_left hsuccess (Nat.cast_nonneg Kabs : (0 : ℝ) ≤ Kabs)
      nlinarith
    _ = ∑ x, μ.weight x * (if x ∈ G then (Kabs : ℝ) else 0) := by
      simp only [umMass, Finset.mul_sum]
      simp [mul_comm]
    _ ≤ ∑ x, μ.weight x * ∑ e, (umAcceptSliceCount (slices e) x : ℝ) :=
      Finset.sum_le_sum (fun x _ => mul_le_mul_of_nonneg_left (hpoint x) (μ.nonneg x))
    _ = ∑ e, umExpected μ (fun x => (umAcceptSliceCount (slices e) x : ℝ)) := by
      simp only [umExpected, Finset.mul_sum]
      rw [Finset.sum_comm]
    _ ≤ ∑ _e : Fin (P / m + 1), umSliceCapacity K M ρ :=
      Finset.sum_le_sum (fun e _ => um_accept_faithful_slice_expected_capacity (slices e))
    _ = _ := by simp

end AcceptFaithSlice

/-- Exact answers are the equality specialization of task acceptance. -/
def umMatchCylinder {X A : Type*} [DecidableEq A] {K : ℕ}
    (C : Finset X) (target : X → Fin K → A) (J : Finset (Fin K)) (a : Fin K → A) : Finset X :=
  umAcceptMatchCylinder C (fun x j a => target x j = a) J a

abbrev UMFaithSlice {X A L : Type*} [Fintype X] [DecidableEq X] [DecidableEq A]
    [Fintype L] [DecidableEq L] (K M m : ℕ) (μ : UMFiniteLaw X) (G : Finset X)
    (target : X → Fin K → A) (ρ : ℕ → ℝ) :=
  UMAcceptFaithSlice (L := L) K M m μ G (fun x j a => target x j = a) ρ

section ExactFaithSlice

variable {X A L : Type*} [Fintype X] [DecidableEq X] [DecidableEq A]
  [Fintype L] [DecidableEq L] {K M m : ℕ} {μ : UMFiniteLaw X} {G : Finset X}
  {target : X → Fin K → A} {ρ : ℕ → ℝ}

def umSliceCount (S : UMFaithSlice (L := L) K M m μ G target ρ) (x : X) : ℕ :=
  if x ∈ G then (S.issued (S.encode x) (umProbeEval (S.forest (S.encode x)) x)).card else 0

theorem um_slice_count_le (S : UMFaithSlice (L := L) K M m μ G target ρ) (x : X) :
    umSliceCount S x ≤ K := um_accept_slice_count_le S x

theorem um_faithful_slice_tail (S : UMFaithSlice (L := L) K M m μ G target ρ)
    (k : ℕ) (hk : 1 ≤ k) :
    umMass μ (Finset.univ.filter (fun x => k ≤ umSliceCount S x)) ≤
      min 1 ((2 ^ M : ℕ) * ρ k) := um_accept_faithful_slice_tail S k hk

theorem um_faithful_slice_expected_capacity (S : UMFaithSlice (L := L) K M m μ G target ρ) :
    umExpected μ (fun x => (umSliceCount S x : ℝ)) ≤ umSliceCapacity K M ρ :=
  um_accept_faithful_slice_expected_capacity S

theorem um_simultaneous_success_slice_bound (P Kabs : ℕ) (δ : ℝ)
    (slices : Fin (P / m + 1) → UMFaithSlice (L := L) K M m μ G target ρ)
    (hsuccess : 1 - δ ≤ umMass μ G)
    (hcomplete : ∀ x ∈ G, Kabs ≤ ∑ e, umSliceCount (slices e) x) :
    (1 - δ) * (Kabs : ℝ) ≤ (P / m + 1 : ℕ) * umSliceCapacity K M ρ :=
  um_accept_simultaneous_success_slice_bound P Kabs δ slices hsuccess hcomplete

end ExactFaithSlice

/-- Different exact targets share the same output at tolerance one. -/
theorem um_tolerance_shared_output_witness :
    false ≠ true ∧ (0 : ℤ) ≠ 2 ∧ |(0 : ℤ) - 1| ≤ 1 ∧ |(2 : ℤ) - 1| ≤ 1 := by
  norm_num

noncomputable def umFairBoolLaw : UMFiniteLaw Bool where
  weight := fun _ => 1 / 2
  nonneg := by intro _; norm_num
  total := by norm_num [Fintype.sum_bool]

noncomputable def umHonestProbeSlice :
    UMFaithSlice (L := Bool) 1 0 1 umFairBoolLaw Finset.univ (fun x _ => x) (fun _ => 1) where
  encode := fun _ => 0
  forest := fun _ => .probe id (.leaf false) (.leaf true)
  issued := fun _ _ => {0}
  values := fun _ l _ => l
  depth := by intro _; decide
  distinct := by intro _; decide
  rate_nonneg := by intro _; norm_num
  faithful := by intro x _ _ _; cases x <;> rfl
  uncertainty := by
    intro _z _ _ l J a _
    simpa [umAcceptMatchCylinder] using um_mass_mono umFairBoolLaw
      (Finset.filter_subset (fun x => ∀ j ∈ J, x = a j) (umLeafCylinder
        (.probe id (.leaf false) (.leaf true)) l))

theorem um_faithful_slice_positive_witness :
    umExpected umFairBoolLaw (fun x => (umSliceCount umHonestProbeSlice x : ℝ)) = 1 ∧
    umSliceCapacity 1 0 (fun _ => 1) = 1 ∧
    ∀ x : Bool, umSliceCount umHonestProbeSlice x = 1 := by
  norm_num [umExpected, umFairBoolLaw, umSliceCount, umHonestProbeSlice,
    umSliceCapacity, Fintype.sum_bool]

noncomputable def umToleranceSlice :
    UMAcceptFaithSlice (L := Unit) 1 0 0 umFairBoolLaw Finset.univ
      (fun x _ a => |(if x then (2 : ℤ) else 0) - a| ≤ 1) (fun _ => 1) where
  encode := fun _ => 0
  forest := fun _ => .leaf ()
  issued := fun _ _ => {0}
  values := fun _ _ _ => 1
  depth := by intro _; exact le_rfl
  distinct := by intro _; decide
  rate_nonneg := by intro _; norm_num
  faithful := by intro x _ _ _; cases x <;> norm_num
  uncertainty := by
    intro _z _ _ l J a _
    simpa [umAcceptMatchCylinder] using um_mass_mono umFairBoolLaw
      (Finset.filter_subset
        (fun x => ∀ j ∈ J, |(if x then (2 : ℤ) else 0) - a j| ≤ 1)
        (umLeafCylinder (.leaf ()) l))

theorem um_tolerance_slice_zero_probe :
    ∀ x : Bool, umAcceptSliceCount umToleranceSlice x = 1 := by
  intro x
  simp [umAcceptSliceCount, umToleranceSlice]

/-! ## Virtual-pending physical execution and atomic primal-dual accounting -/

def umVolume {U : Type*} (b : U → ℝ) (C : Finset U) : ℝ := ∑ u ∈ C, b u

theorem um_volume_mono {U : Type*} {b : U → ℝ} (hb : ∀ u, 0 ≤ b u)
    {C V : Finset U} (h : C ⊆ V) : umVolume b C ≤ umVolume b V :=
  Finset.sum_le_sum_of_subset_of_nonneg h (fun u _ _ => hb u)

/-- Every intermediate load prefix after eviction is a subset of the target.
Before eviction, intermediate states are subsets of the old cache. -/
theorem um_evict_before_read_hard_peak {U : Type*} [DecidableEq U]
    {b : U → ℝ} (hb : ∀ u, 0 ≤ b u) (C V : Finset U) {cap : ℝ}
    (hC : umVolume b C ≤ cap) (hV : umVolume b V ≤ cap) :
    (∀ E ⊆ C \ V, umVolume b (C \ E) ≤ cap) ∧
    (∀ L ⊆ V \ C, umVolume b ((C ∩ V) ∪ L) ≤ cap) ∧
    (C ∩ V) ∪ (V \ C) = V := by
  refine ⟨?_, ?_, ?_⟩
  · intro E _
    exact (um_volume_mono hb Finset.sdiff_subset).trans hC
  · intro L hL
    apply (um_volume_mono hb ?_).trans hV
    intro u hu
    rcases Finset.mem_union.mp hu with hu | hu
    · exact (Finset.mem_inter.mp hu).2
    · exact (Finset.mem_sdiff.mp (hL hu)).1
  · ext u
    simp only [Finset.mem_union, Finset.mem_inter, Finset.mem_sdiff]
    tauto

theorem um_actual_read_le_virtual {U : Type*} [DecidableEq U]
    {w : U → ℝ} (hw : ∀ u, 0 ≤ w u) (C V tight : Finset U)
    (h : V \ C ⊆ tight) : umVolume w (V \ C) ≤ umVolume w tight :=
  um_volume_mono hw h

theorem um_load_before_evict_overflow : (2 : ℚ) ≤ 4 ∧ (3 : ℚ) ≤ 4 ∧ (4 : ℚ) < 2 + 3 := by
  norm_num

noncomputable def umPDAlpha (m opt on : ℝ) : ℝ := m * opt / (on - m * opt)
noncomputable def umPDGamma (m opt on : ℝ) : ℝ := m * on / (on - m * opt)

theorem um_pd_coefficients {m opt on : ℝ} (hm : 0 < m) (ho : 0 < opt)
    (ha : m * opt < on) :
    0 < umPDAlpha m opt on ∧ 0 < umPDGamma m opt on ∧
    (umPDAlpha m opt on + 1) * m = umPDGamma m opt on ∧
    umPDGamma m opt on * opt = umPDAlpha m opt on * on := by
  have hd : 0 < on - m * opt := sub_pos.mpr ha
  have hon : 0 < on := lt_trans (mul_pos hm ho) ha
  dsimp [umPDAlpha, umPDGamma]
  refine ⟨div_pos (mul_pos hm ho) hd, div_pos (mul_pos hm hon) hd, ?_, ?_⟩
  · field_simp; ring
  · field_simp

/-- Per-atom potential, summable over the fixed physical universe. -/
def umPDCredit (α γ w r : ℝ) (resident offline : Bool) : ℝ :=
  (if offline then γ * (w - r) else 0) +
    (if resident then α * r else (α + 1) * r)

theorem um_pd_credit_nonnegative {α γ w r : ℝ} (hα : 0 ≤ α) (hγ : 0 ≤ γ)
    (hr : 0 ≤ r) (hw : r ≤ w) (v o : Bool) : 0 ≤ umPDCredit α γ w r v o := by
  have hwr : 0 ≤ w - r := sub_nonneg.mpr hw
  cases v <;> cases o <;> simp only [umPDCredit, Bool.false_eq_true, ↓reduceIte] <;>
    positivity

theorem um_pd_offline_load {α γ w r : ℝ} (hγ : 0 ≤ γ) (hr : 0 ≤ r) (v : Bool) :
    umPDCredit α γ w r v true - umPDCredit α γ w r v false ≤ γ * w := by
  cases v <;> simp only [umPDCredit, Bool.false_eq_true, ↓reduceIte] <;> nlinarith

theorem um_pd_offline_evict {α γ w r : ℝ} (hγ : 0 ≤ γ) (hw : r ≤ w) (v : Bool) :
    umPDCredit α γ w r v false - umPDCredit α γ w r v true ≤ 0 := by
  cases v <;> simp only [umPDCredit, Bool.false_eq_true, ↓reduceIte] <;> nlinarith

theorem um_pd_retract {α γ w r : ℝ} (hα : 0 ≤ α) (hγ : 0 ≤ γ)
    (hr : 0 ≤ r) (hw : r ≤ w) (v o : Bool) :
    umPDCredit α γ w 0 false false - umPDCredit α γ w r v o ≤ 0 := by
  have := um_pd_credit_nonnegative hα hγ hr hw v o
  simp only [umPDCredit, Bool.false_eq_true, ↓reduceIte, mul_zero, add_zero] at *
  linarith

theorem um_pd_raise_atom (α γ w r d : ℝ) (o : Bool) :
    umPDCredit α γ w (r + d) false o - umPDCredit α γ w r false o =
      (α + 1) * d - (if o then γ * d else 0) := by
  cases o <;> simp only [umPDCredit, Bool.false_eq_true, ↓reduceIte] <;> ring

theorem um_pd_tight_insertion (α γ w : ℝ) (o : Bool) :
    w + umPDCredit α γ w w true o - umPDCredit α γ w w false o = 0 := by
  cases o <;> simp only [umPDCredit, Bool.false_eq_true, ↓reduceIte] <;> ring

theorem um_pd_ghost_atom (α γ w r d : ℝ) (o : Bool) :
    umPDCredit α γ w (r - d) false o - umPDCredit α γ w r false o =
      (if o then γ * d else 0) - (α + 1) * d := by
  cases o <;> simp only [umPDCredit, Bool.false_eq_true, ↓reduceIte] <;> ring

theorem um_pd_trim_atom (α γ w r b d : ℝ) (o : Bool) :
    umPDCredit α γ w (r - d * b) true o - umPDCredit α γ w r true o =
      (if o then γ * d * b else 0) - α * d * b := by
  cases o <;> simp only [umPDCredit, Bool.false_eq_true, ↓reduceIte] <;> ring

/-- Summed water filling: at least one offline representative and at most m representatives. -/
theorem um_pd_water_fill {α γ d m n j : ℝ} (hd : 0 ≤ d) (hα : 0 ≤ α)
    (hγ : 0 ≤ γ) (hn : n ≤ m) (hj : 1 ≤ j) (hid : (α + 1) * m = γ) :
    (α + 1) * n * d - γ * j * d ≤ 0 := by
  have h₁ : (α + 1) * n ≤ γ := by nlinarith
  have h₂ : γ ≤ γ * j := by nlinarith
  have h := mul_nonpos_of_nonpos_of_nonneg (by linarith : (α + 1) * n - γ * j ≤ 0) hd
  nlinarith

theorem um_pd_ghost_cap {α γ d m k g o : ℝ} (hd : 0 < d) (hα : 0 ≤ α)
    (hγ : 0 ≤ γ) (ho : o ≤ k) (hg : m * k + 1 ≤ g)
    (hid : (α + 1) * m = γ) :
    γ * o * d - (α + 1) * g * d ≤ -(α + 1) * d := by
  have h₁ : γ * o ≤ γ * k := mul_le_mul_of_nonneg_left ho hγ
  have h₂ : (α + 1) * (m * k + 1) ≤ (α + 1) * g :=
    mul_le_mul_of_nonneg_left hg (by linarith)
  have h₃ : (α + 1) * (m * k + 1) = γ * k + (α + 1) := by rw [← hid]; ring
  have h₄ := mul_le_mul_of_nonneg_right (show γ * o - (α + 1) * g ≤ -(α + 1) by linarith) hd.le
  nlinarith

theorem um_pd_landlord_trim {α γ d opt on v o : ℝ}
    (hα : 0 < α) (hγ : 0 ≤ γ) (hd : 0 < d) (ho : o ≤ opt) (hv : on < v)
    (hid : γ * opt = α * on) : γ * o * d - α * v * d < 0 := by
  have h₁ : γ * o ≤ γ * opt := mul_le_mul_of_nonneg_left ho hγ
  have h₂ : α * on < α * v := mul_lt_mul_of_pos_left hv hα
  have := mul_neg_of_neg_of_pos (show γ * o - α * v < 0 by linarith) hd
  nlinarith

/-- Finite telescoping, used after deriving each atomic potential change.
This lemma is accounting only; it does not postulate correctness of an algorithm. -/
theorem um_potential_telescope (n : ℕ) (φ alg opt : ℕ → ℝ) (γ : ℝ)
    (hzero : φ 0 = 0) (hfinal : 0 ≤ φ n)
    (hatom : ∀ i < n, alg i + φ (i + 1) - φ i ≤ γ * opt i) :
    ∑ i ∈ Finset.range n, alg i ≤ γ * ∑ i ∈ Finset.range n, opt i := by
  have h : (∑ i ∈ Finset.range n, alg i) + φ n - φ 0 ≤
      γ * ∑ i ∈ Finset.range n, opt i := by
    clear hfinal
    induction n with
    | zero => simp
    | succ n ih =>
        have hi := ih (fun i hi => hatom i (by omega))
        have hn := hatom n (by omega)
        simp only [Finset.sum_range_succ] at *
        nlinarith
  rw [hzero] at h
  linarith

theorem um_pd_coefficients_witness :
    umPDAlpha 2 3 8 = 3 ∧ umPDGamma 2 3 8 = 8 ∧
    (3 + 1 : ℝ) * 2 = 8 ∧ (8 : ℝ) * 3 = 3 * 8 := by
  norm_num [umPDAlpha, umPDGamma]

/-! ## The guarded antipodal-cube construction -/

def umFreshMenu (t : ℕ) : Finset ℕ := {0, t + 1}

/-- Concrete zero-history deterministic tie breaking, used in C73(a). -/
def umMaxMenuSelection (menu : Finset ℕ) : ℕ := menu.sup id

def umMaxPolicyCache : ℕ → Finset ℕ
  | 0 => ∅
  | t + 1 => {umMaxMenuSelection (umFreshMenu t)}

def umMaxPolicyReads : ℕ → ℕ
  | 0 => 0
  | t + 1 => umMaxPolicyReads t +
      if umMaxMenuSelection (umFreshMenu t) ∈ umMaxPolicyCache t then 0 else 1

theorem um_max_menu_fresh_selection (t : ℕ) :
    umMaxMenuSelection (umFreshMenu t) = t + 1 := by
  simp [umMaxMenuSelection, umFreshMenu, Finset.sup_insert, Finset.sup_singleton]

theorem um_fresh_menu_misses_cache (t : ℕ) :
    Disjoint (umMaxPolicyCache t) (umFreshMenu t) := by
  cases t with
  | zero => simp [umMaxPolicyCache]
  | succ t =>
      change Disjoint {umMaxMenuSelection (umFreshMenu t)} (umFreshMenu (t + 1))
      rw [um_max_menu_fresh_selection]
      apply Finset.disjoint_left.mpr
      intro a ha hm
      have ha' : a = t + 1 := Finset.mem_singleton.mp ha
      subst a
      simp only [umFreshMenu, Finset.mem_insert, Finset.mem_singleton] at hm
      rcases hm with hm | hm <;> omega

theorem um_max_policy_reads_every_time (T : ℕ) : umMaxPolicyReads T = T := by
  induction T with
  | zero => rfl
  | succ T ih =>
      have hmiss : umMaxMenuSelection (umFreshMenu T) ∉ umMaxPolicyCache T := by
        intro hc
        have hm : umMaxMenuSelection (umFreshMenu T) ∈ umFreshMenu T := by
          rw [um_max_menu_fresh_selection]
          simp [umFreshMenu]
        exact Finset.disjoint_left.mp (um_fresh_menu_misses_cache T) hc hm
      simp [umMaxPolicyReads, ih, hmiss]

theorem um_zero_metadata_unbounded_witness (R : ℕ) :
    ∃ T, umMaxPolicyReads T > R ∧
      (∀ t < T, (0 : ℕ) ∈ umFreshMenu t) ∧ ({0} : Finset ℕ).card = 1 ∧
      ∀ t, (umMaxPolicyCache t).card ≤ 1 := by
  refine ⟨R + 1, by rw [um_max_policy_reads_every_time]; omega, ?_, by simp, ?_⟩
  · intro t _
    simp [umFreshMenu]
  · intro t
    cases t <;> simp [umMaxPolicyCache]

def umCubeCache {h : ℕ} (x : Fin h → Bool) : Finset (Fin h × Bool) :=
  Finset.univ.image (fun j => (j, x j))

def umAntipodalMenu {h : ℕ} (x : Fin h → Bool) : Finset (Fin h × Bool) :=
  umCubeCache (fun j => !(x j))

theorem um_cube_cache_membership {h : ℕ} (x : Fin h → Bool) (j : Fin h) (b : Bool) :
    (j, b) ∈ umCubeCache x ↔ b = x j := by
  simp [umCubeCache, eq_comm]

theorem um_cube_cache_card {h : ℕ} (x : Fin h → Bool) : (umCubeCache x).card = h := by
  rw [umCubeCache, Finset.card_image_of_injective]
  · simp
  · intro i j hij
    exact congrArg Prod.fst hij

theorem um_antipodal_online_miss {h : ℕ} (x : Fin h → Bool) :
    Disjoint (umCubeCache x) (umAntipodalMenu x) := by
  apply Finset.disjoint_left.mpr
  rintro ⟨j, b⟩ hc ha
  have hc' := (um_cube_cache_membership x j b).mp hc
  have ha' := (um_cube_cache_membership (fun j => !(x j)) j b).mp ha
  rw [hc'] at ha'
  cases hx : x j <;> simp [hx] at ha'

theorem um_antipodal_unique_excluded {h : ℕ} (x y : Fin h → Bool) :
    ¬ Disjoint (umCubeCache y) (umAntipodalMenu x) ↔ y ≠ x := by
  classical
  rw [Finset.not_disjoint_iff]
  constructor
  · rintro ⟨⟨j, b⟩, hy, hx⟩ heq
    subst y
    exact Finset.disjoint_left.mp (um_antipodal_online_miss x) hy hx
  · intro hne
    have hex : ∃ j, y j ≠ x j := by
      by_contra hh
      push Not at hh
      exact hne (funext hh)
    obtain ⟨j, hj⟩ := hex
    refine ⟨(j, y j), (um_cube_cache_membership y j _).mpr rfl, ?_⟩
    apply (um_cube_cache_membership (fun j => !(x j)) j _).mpr
    cases hy : y j <;> cases hx : x j <;> simp_all

theorem um_full_block_cache_is_cube {h : ℕ} (C : Finset (Fin h × Bool))
    (hcap : C.card ≤ h) (hhit : ∀ j, ∃ b, (j, b) ∈ C) :
    ∃ x : Fin h → Bool, C = umCubeCache x := by
  classical
  choose x hx using hhit
  refine ⟨x, Eq.symm (Finset.eq_of_subset_of_card_le ?_ ?_)⟩
  · rintro ⟨j, b⟩ hb
    have hb' := (um_cube_cache_membership x j b).mp hb
    simpa only [hb'] using hx j
  · simpa only [um_cube_cache_card] using hcap

theorem um_cube_candidate_count (h : ℕ) : Fintype.card (Fin h → Bool) = 2 ^ h := by simp

theorem um_antipodal_survivor_update {h : ℕ} (S : Finset (Fin h → Bool))
    (x : Fin h → Bool) :
    S.filter (fun y => ¬ Disjoint (umCubeCache y) (umAntipodalMenu x)) = S.erase x := by
  classical
  ext y
  simp [um_antipodal_unique_excluded, and_comm]

theorem um_antipodal_one_candidate_per_miss {h : ℕ}
    (S : Finset (Fin h → Bool)) (x : Fin h → Bool) :
    S.card ≤ (S.erase x).card + 1 := by
  classical
  have hincl : S ⊆ insert x (S.erase x) := by
    intro y hy
    by_cases he : y = x
    · simp [he]
    · simp [he, hy]
  exact (Finset.card_le_card hincl).trans (Finset.card_insert_le _ _)

/-- Both sizes are necessary: a block menu has size two, an antipodal menu size h. -/
theorem um_antipodal_menu_guard {h m : ℕ} (hm : max h 2 ≤ m) (x : Fin h → Bool) :
    (umAntipodalMenu x).card ≤ m ∧ 2 ≤ m := by
  have hh : h ≤ m := le_trans (le_max_left _ _) hm
  have ht : 2 ≤ m := le_trans (le_max_right _ _) hm
  exact ⟨by simpa [umAntipodalMenu, um_cube_cache_card] using hh, ht⟩

/-- Finite adversarial accounting: each miss eliminates at most one candidate.
After the first (non-eliminating) block miss, reducing 2^h candidates to one
therefore requires at least 2^h total misses. -/
theorem um_antipodal_exponential_load_accounting (h rounds : ℕ)
    (survivors : ℕ → ℕ) (hstart : survivors 0 = 2 ^ h)
    (hstep : ∀ i < rounds, survivors i ≤ survivors (i + 1) + 1)
    (hend : survivors rounds = 1) : 2 ^ h ≤ rounds + 1 := by
  have hall : ∀ n ≤ rounds, survivors 0 ≤ survivors n + n := by
    intro n hn
    induction n with
    | zero => omega
    | succ n ih =>
        have hi := ih (by omega)
        have hs := hstep n (by omega)
        omega
  have := hall rounds le_rfl
  omega

theorem um_singleton_unaugmented_guard_witness :
    (max 1 2 : ℕ) = 2 ∧ ¬ max 1 2 ≤ 1 ∧ (1 : ℚ) / 1 = 1 := by norm_num

/-! ## Nonlinear fiber reuse and external factor interfaces -/

/-- The decoder on reachable summaries needs no nonemptiness premise, including
the empty-history/empty-target case. -/
theorem um_nonlinear_reachable_fiber_iff {H Z Y : Type*} (σ : H → Z) (f : H → Y) :
    (∃ decode : Set.range σ → Y,
      ∀ h, decode ⟨σ h, ⟨h, rfl⟩⟩ = f h) ↔
      ∀ h h', σ h = σ h' → f h = f h' := by
  classical
  constructor
  · rintro ⟨decode, hd⟩ h h' he
    have hz : (⟨σ h, ⟨h, rfl⟩⟩ : Set.range σ) = ⟨σ h', ⟨h', rfl⟩⟩ := Subtype.ext he
    rw [← hd h, ← hd h', hz]
  · intro hf
    refine ⟨fun z => f (Classical.choose z.property), ?_⟩
    intro h
    exact hf _ _ (Classical.choose_spec (show ∃ h', σ h' = σ h from ⟨h, rfl⟩))

theorem um_nonlinear_fiber_iff {H Z Y : Type*} [Nonempty Y]
    (σ : H → Z) (f : H → Y) :
    (∃ decode : Z → Y, ∀ h, decode (σ h) = f h) ↔
      ∀ h h', σ h = σ h' → f h = f h' := by
  classical
  constructor
  · rintro ⟨decode, hd⟩ h h' he
    rw [← hd h, ← hd h', he]
  · intro hf
    let decode : Z → Y := fun z =>
      if hz : ∃ h, σ h = z then f (Classical.choose hz) else Classical.arbitrary Y
    refine ⟨decode, ?_⟩
    intro h
    have hz : ∃ h', σ h' = σ h := ⟨h, rfl⟩
    simp only [decode, dite_eq_left hz]
    exact hf _ _ (Classical.choose_spec hz)

theorem um_nonlinear_fiber_witness :
    (∃ decode : Bool → Bool, ∀ h : Bool × Bool, decode h.1 = h.1) ∧
    ¬ (∃ decode : Bool → Bool, ∀ h : Bool × Bool, decode h.1 = h.2) := by
  refine ⟨⟨id, fun _ => rfl⟩, ?_⟩
  rintro ⟨d, hd⟩
  have h0 := hd (false, false)
  have h1 := hd (false, true)
  simp only at h0 h1
  rw [h0] at h1
  cases h1

def umExternalMessage {E C : Type*} [Fintype E] (ext : E → C → ℝ) (c : C) : ℝ :=
  ∑ e, ext e c

theorem um_external_factor_partition {E C L : Type*} [Fintype E]
    (ext : E → C → ℝ) (loc : C → L → ℝ) (c : C) (l : L) :
    (∑ e, ext e c * loc c l) = umExternalMessage ext c * loc c l := by
  simp [umExternalMessage, Finset.sum_mul]

def umChainExternal (e u : Bool) : ℚ := if e = u then 2 else 1
def umChainInternal (u w : Bool) : ℚ := if u = w then 2 else 1
def umChainUpdated (u w : Bool) : ℚ := if u ≠ w then 2 else 1

def umChainWeight (u w : Bool) : ℚ :=
  (∑ e : Bool, umChainExternal e u) * umChainInternal u w * umChainUpdated u w

def umChainDoubleCounted (u w : Bool) : ℚ :=
  umChainWeight u w * umChainInternal u w

/-- C79(a), the E–U–W witness from Suite 14: the old marginal repeats ψ_in. -/
theorem um_old_cut_marginal_double_counts :
    ((umChainWeight false true + umChainWeight true false) /
      (∑ u : Bool, ∑ w : Bool, umChainWeight u w) = 1 / 2) ∧
    ((umChainDoubleCounted false true + umChainDoubleCounted true false) /
      (∑ u : Bool, ∑ w : Bool, umChainDoubleCounted u w) = 1 / 3) ∧
    (1 / 3 : ℚ) ≠ 1 / 2 := by
  norm_num [umChainWeight, umChainDoubleCounted, umChainExternal,
    umChainInternal, umChainUpdated, Fintype.sum_bool]

/-- Projective ratio brackets are preserved by every nonnegative local kernel.
Taking logs of the two brackets gives the Hilbert oscillation bound. -/
theorem um_local_kernel_ratio_brackets {C S : Type*} [Fintype C]
    (p q : C → ℝ) (K : C → S → ℝ) {lo hi : ℝ}
    (hK : ∀ c s, 0 ≤ K c s) (hl : ∀ c, lo * q c ≤ p c)
    (hu : ∀ c, p c ≤ hi * q c) (s : S) :
    lo * (∑ c, q c * K c s) ≤ ∑ c, p c * K c s ∧
      (∑ c, p c * K c s) ≤ hi * ∑ c, q c * K c s := by
  constructor
  · rw [Finset.mul_sum]
    apply Finset.sum_le_sum
    intro c _
    simpa only [mul_assoc] using mul_le_mul_of_nonneg_right (hl c) (hK c s)
  · rw [Finset.mul_sum]
    apply Finset.sum_le_sum
    intro c _
    simpa only [mul_assoc] using mul_le_mul_of_nonneg_right (hu c) (hK c s)

/-- Point-clamp factors separate any unequal joint boundary responses. -/
theorem um_joint_response_necessary {P : Type*} [Fintype P] [DecidableEq P]
    (a b : P → ℝ) :
    (∀ g : P → ℝ, (∀ x, 0 ≤ g x) → ∑ x, a x * g x = ∑ x, b x * g x) ↔ a = b := by
  constructor
  · intro h
    funext p
    have hp := h (fun x => if x = p then 1 else 0) (by intro x; split_ifs <;> norm_num)
    simpa using hp
  · intro hab g _
    rw [hab]

/-- Nonempty relations on N ports have 2^N-1 possibilities.  Point clamps make
their encodings injective, so N≥2 requires at least N fixed-length bits. -/
theorem um_nonempty_relation_bits {P : Type*} [Fintype P] [DecidableEq P]
    (bits : ℕ) (encode : Finset P → (Fin bits → Bool))
    (hinj : ∀ R S, R.Nonempty → S.Nonempty → encode R = encode S → R = S)
    (hN : 2 ≤ Fintype.card P) : Fintype.card P ≤ bits := by
  classical
  let relations : Finset (Finset P) := Finset.univ.powerset.erase ∅
  have hnonempty : ∀ R ∈ relations, R.Nonempty := by
    intro R hR
    exact Finset.nonempty_iff_ne_empty.mpr (Finset.mem_erase.mp hR).1
  have hi : Function.Injective (fun R : {R // R ∈ relations} => encode R.1) := by
    intro R S h
    exact Subtype.ext (hinj R S (hnonempty R R.2) (hnonempty S S.2) h)
  have hcard := Fintype.card_le_of_injective _ hi
  have hc : 2 ^ Fintype.card P - 1 ≤ 2 ^ bits := by
    simpa [relations] using hcard
  by_contra hn
  have hb : bits + 1 ≤ Fintype.card P := by omega
  have hp : 2 ^ (bits + 1) ≤ 2 ^ Fintype.card P := Nat.pow_le_pow_right (by decide) hb
  have hfour : 4 ≤ 2 ^ Fintype.card P := by
    simpa using (Nat.pow_le_pow_right (by decide : 0 < 2) hN)
  rw [pow_succ] at hp
  omega

theorem um_dary_exposed_port_bits (d k bits : ℕ)
    (encode : Finset (Fin k → Fin d) → (Fin bits → Bool))
    (hinj : ∀ R S, R.Nonempty → S.Nonempty → encode R = encode S → R = S)
    (h : 2 ≤ d ^ k) : d ^ k ≤ bits := by
  have hcard : Fintype.card (Fin k → Fin d) = d ^ k := by simp
  have hN : 2 ≤ Fintype.card (Fin k → Fin d) := by simpa only [hcard] using h
  simpa only [hcard] using um_nonempty_relation_bits bits encode hinj hN

theorem um_relation_bit_table_sharp_witness :
    let encode : Finset (Fin 2) → (Fin 2 → Bool) := fun R i => decide (i ∈ R)
    (∀ R S, R.Nonempty → S.Nonempty → encode R = encode S → R = S) ∧
      Fintype.card (Fin 2) = 2 := by decide

def umParityFour (x : Fin 4 → Bool) : Bool :=
  (x 0).xor ((x 1).xor ((x 2).xor (x 3)))

def umParityFourFiber (S : Finset (Fin 4)) (pattern : Fin 4 → Bool) (parity : Bool) :
    Finset (Fin 4 → Bool) :=
  Finset.univ.filter (fun x => umParityFour x = parity ∧ ∀ i ∈ S, x i = pattern i)

set_option maxRecDepth 100000 in
set_option maxHeartbeats 4000000 in
theorem um_parity_four_all_proper_marginals :
    ∀ S : Finset (Fin 4), S.card ≤ 3 → ∀ pattern : Fin 4 → Bool,
      (umParityFourFiber S pattern false).card = (umParityFourFiber S pattern true).card := by
  unfold umParityFourFiber
  decide

theorem um_parity_four_joint_separation :
    (∀ pattern : Fin 4 → Bool, (umParityFourFiber ∅ pattern false).card = 8 ∧
      (umParityFourFiber ∅ pattern true).card = 8) ∧
    (∀ x : Fin 4 → Bool, ¬ (umParityFour x = false ∧ umParityFour x = true)) := by
  unfold umParityFourFiber
  decide

def umBinaryParity {k : ℕ} (x : Fin k → ZMod 2) : ZMod 2 := ∑ i, x i

def umFlipPort {k : ℕ} (j : Fin k) (x : Fin k → ZMod 2) : Fin k → ZMod 2 :=
  Function.update x j (x j + 1)

theorem um_flip_port_involutive {k : ℕ} (j : Fin k) :
    Function.Involutive (umFlipPort j) := by
  intro x
  funext i
  by_cases hi : i = j
  · subst i
    simp [umFlipPort, add_assoc, show (1 + 1 : ZMod 2) = 0 by decide]
  · simp [umFlipPort, hi]

theorem um_flip_port_parity {k : ℕ} (j : Fin k) (x : Fin k → ZMod 2) :
    umBinaryParity (umFlipPort j x) = umBinaryParity x + 1 := by
  have hp : ∀ i, umFlipPort j x i = x i + (if i = j then 1 else 0) := by
    intro i
    by_cases hi : i = j
    · subst i; simp [umFlipPort]
    · simp [umFlipPort, hi]
  simp only [umBinaryParity, hp, Finset.sum_add_distrib]
  simp

def umParityPortFiber {k : ℕ} (S : Finset (Fin k)) (pattern : Fin k → ZMod 2)
    (parity : ZMod 2) : Finset (Fin k → ZMod 2) :=
  Finset.univ.filter (fun x => umBinaryParity x = parity ∧ ∀ i ∈ S, x i = pattern i)

theorem um_parity_unseen_port_bijection {k : ℕ} (S : Finset (Fin k))
    (pattern : Fin k → ZMod 2) (j : Fin k) (hj : j ∉ S) :
    (umParityPortFiber S pattern 0).card = (umParityPortFiber S pattern 1).card := by
  have hflip : ∀ (a : ZMod 2) (x : Fin k → ZMod 2), x ∈ umParityPortFiber S pattern a →
      umFlipPort j x ∈ umParityPortFiber S pattern (a + 1) := by
    intro a x hx
    obtain ⟨_, hp, hpat⟩ := Finset.mem_filter.mp hx
    apply Finset.mem_filter.mpr
    refine ⟨Finset.mem_univ _, ?_, ?_⟩
    · rw [um_flip_port_parity, hp]
    · intro i hi
      have hne : i ≠ j := by intro he; exact hj (he ▸ hi)
      simpa [umFlipPort, hne] using hpat i hi
  apply Finset.card_bij (fun x _ => umFlipPort j x)
  · intro x hx
    simpa using hflip 0 x hx
  · intro x _ y _ he
    exact (um_flip_port_involutive j).injective he
  · intro y hy
    refine ⟨umFlipPort j y, ?_, um_flip_port_involutive j y⟩
    simpa [show (1 + 1 : ZMod 2) = 0 by decide] using hflip 1 y hy

/-- C79(b) for every k: all proper marginals of the even and odd families agree. -/
theorem um_parity_all_proper_marginals {k : ℕ} (S : Finset (Fin k))
    (pattern : Fin k → ZMod 2) (hS : S.card < k) :
    (umParityPortFiber S pattern 0).card = (umParityPortFiber S pattern 1).card := by
  classical
  have hex : ∃ j, j ∉ S := by
    by_contra hn
    push Not at hn
    have he : S = Finset.univ := by ext i; simp [hn i]
    simp only [he, Finset.card_univ, Fintype.card_fin] at hS
    omega
  obtain ⟨j, hj⟩ := hex
  exact um_parity_unseen_port_bijection S pattern j hj

theorem um_parity_joint_query_separates {k : ℕ} (x : Fin k → ZMod 2) :
    ¬ (umBinaryParity x = 0 ∧ umBinaryParity x = 1) := by
  rintro ⟨h0, h1⟩
  have h : (0 : ZMod 2) = 1 := h0.symm.trans h1
  exact zero_ne_one h

/-- Union of k owner-to-root paths of at most H nonroot bags, plus the root. -/
theorem um_retained_tree_ancestor_bound {N I : Type*} [DecidableEq N]
    (owners : Finset I) (paths : I → Finset N) (root : N) (H : ℕ)
    (hp : ∀ i ∈ owners, (paths i).card ≤ H) :
    (insert root (owners.biUnion paths)).card ≤ owners.card * H + 1 := by
  calc
    _ ≤ (owners.biUnion paths).card + 1 := Finset.card_insert_le _ _
    _ ≤ (∑ i ∈ owners, (paths i).card) + 1 :=
      Nat.add_le_add_right (Finset.card_biUnion_le) 1
    _ ≤ (∑ _i ∈ owners, H) + 1 :=
      Nat.add_le_add_right (Finset.sum_le_sum hp) 1
    _ = _ := by simp [Nat.mul_comm]

/-! ## Stateful encoder product-DAG dynamic programming -/

/-- Byte costs include explicit closing edges.  Terminal acceptance is checked
in the encoder state, rather than treating every graph sink as a valid output. -/
structure UMEncoderDAG (V S E : Type*) where
  outgoing : V → Finset E
  source : E → V
  outgoing_exact : ∀ v e, e ∈ outgoing v ↔ source e = v
  target : E → V
  transition : S → E → S
  enabled : S → E → Bool
  bytes : S → E → ℕ
  reward : S → E → ℝ
  terminal : V → S → Bool
  height : V → ℕ
  decreases : ∀ v e, e ∈ outgoing v → height (target e) < height v

inductive UMEncoderRun {V S E : Type*} (D : UMEncoderDAG V S E) :
    V → S → ℕ → ℝ → ℕ → Prop where
  | done {v s b} : D.terminal v s = true → UMEncoderRun D v s b 0 0
  | take {v s b r n} (e : E) : e ∈ D.outgoing v → D.enabled s e = true → D.bytes s e ≤ b →
      UMEncoderRun D (D.target e) (D.transition s e) (b - D.bytes s e) r n →
        UMEncoderRun D v s b (D.reward s e + r) (n + 1)

noncomputable def umEncoderValue {V S E : Type*} (D : UMEncoderDAG V S E) :
    ℕ → V → S → ℕ → WithBot ℝ
  | 0, v, s, _b => if D.terminal v s then 0 else ⊥
  | fuel + 1, v, s, b =>
      max (if D.terminal v s then 0 else ⊥)
        ((D.outgoing v).sup (fun e => if D.enabled s e = true ∧ D.bytes s e ≤ b then
          (D.reward s e : WithBot ℝ) +
            umEncoderValue D fuel (D.target e) (D.transition s e) (b - D.bytes s e) else ⊥))

theorem um_encoder_run_length {V S E : Type*} {D : UMEncoderDAG V S E}
    {v s b r n} (hrun : UMEncoderRun D v s b r n) : n ≤ D.height v := by
  induction hrun with
  | done => omega
  | take e he _ _ _ ih =>
      have := D.decreases _ e he
      omega

theorem um_encoder_value_dominates_run {V S E : Type*} (D : UMEncoderDAG V S E)
    (fuel : ℕ) {v s b r n} (hrun : UMEncoderRun D v s b r n) (hn : n ≤ fuel) :
    (r : WithBot ℝ) ≤ umEncoderValue D fuel v s b := by
  induction fuel generalizing v s b r n with
  | zero =>
      cases hrun with
      | done ht => simp [umEncoderValue, ht]
      | take e he hg hc hr => omega
  | succ fuel ih =>
      cases hrun with
      | done ht =>
          exact (by simp [ht] : (0 : WithBot ℝ) ≤ if D.terminal v s then 0 else ⊥).trans
            (le_max_left _ _)
      | take e he hg hc hr =>
          have hi := ih hr (by omega)
          have ha := add_le_add_right hi (D.reward s e : WithBot ℝ)
          have hs := Finset.le_sup
            (f := fun e => if D.enabled s e = true ∧ D.bytes s e ≤ b then (D.reward s e : WithBot ℝ) +
              umEncoderValue D fuel (D.target e) (D.transition s e) (b - D.bytes s e) else ⊥) he
          have hs' : (D.reward s e : WithBot ℝ) +
              umEncoderValue D fuel (D.target e) (D.transition s e) (b - D.bytes s e) ≤
              (D.outgoing v).sup (fun e => if D.enabled s e = true ∧ D.bytes s e ≤ b then (D.reward s e : WithBot ℝ) +
                umEncoderValue D fuel (D.target e) (D.transition s e) (b - D.bytes s e) else ⊥) := by
            simpa only [ite_eq_left (And.intro hg hc)] using hs
          exact ha.trans (hs'.trans (le_max_right _ _))

theorem um_property_of_max {P : WithBot ℝ → Prop} {a b : WithBot ℝ}
    (ha : P a) (hb : P b) : P (max a b) := by
  rcases le_total a b with hab | hba
  · simpa only [max_eq_right hab] using hb
  · simpa only [max_eq_left hba] using ha

theorem um_property_of_finite_sup {E : Type*} (S : Finset E) (f : E → WithBot ℝ)
    {P : WithBot ℝ → Prop} (hbot : P ⊥) (hf : ∀ e ∈ S, P (f e)) : P (S.sup f) := by
  classical
  induction S using Finset.induction_on with
  | empty => simpa using hbot
  | @insert e S _ ih =>
      rw [Finset.sup_insert]
      exact um_property_of_max (hf e (by simp)) (ih (fun e he => hf e (by simp [he])))

/-- Every finite value is attained by a real accepted run.  Bottom is genuine
infeasibility; it is never confused with an accepted zero-reward run. -/
theorem um_encoder_value_attained {V S E : Type*} (D : UMEncoderDAG V S E)
    (fuel : ℕ) (v : V) (s : S) (b : ℕ) :
    umEncoderValue D fuel v s b = ⊥ ∨
      ∃ r n, n ≤ fuel ∧ UMEncoderRun D v s b r n ∧ umEncoderValue D fuel v s b = r := by
  induction fuel generalizing v s b with
  | zero =>
      by_cases ht : D.terminal v s = true
      · exact Or.inr ⟨0, 0, le_rfl, UMEncoderRun.done ht, by simp [umEncoderValue, ht]⟩
      · exact Or.inl (by simp [umEncoderValue, ht])
  | succ fuel ih =>
      let P : WithBot ℝ → Prop := fun value => value = ⊥ ∨
        ∃ r n, n ≤ fuel + 1 ∧ UMEncoderRun D v s b r n ∧ value = r
      have hbase : P (if D.terminal v s then 0 else ⊥) := by
        by_cases ht : D.terminal v s = true
        · exact Or.inr ⟨0, 0, Nat.zero_le _, UMEncoderRun.done ht, by simp [ht]⟩
        · exact Or.inl (by simp [ht])
      apply um_property_of_max hbase
      apply um_property_of_finite_sup _ _ (Or.inl rfl)
      intro e he
      by_cases hc : D.enabled s e = true ∧ D.bytes s e ≤ b
      · rcases ih (D.target e) (D.transition s e) (b - D.bytes s e) with hb | ⟨r, n, hn, hr, hv⟩
        · left
          simp [hc, hb]
        · right
          refine ⟨D.reward s e + r, n + 1, by omega, UMEncoderRun.take e he hc.1 hc.2 hr, ?_⟩
          simp [hc, hv]
      · left
        simp [hc]

/-- Product-DAG optimality over V×S×{0,…,B}.  The height bound covers every
accepted path, so the finite recurrence gives the exact optimum or infeasible. -/
theorem um_fst_product_dag_exact {V S E : Type*} (D : UMEncoderDAG V S E)
    (v : V) (s : S) (b : ℕ) :
    (umEncoderValue D (D.height v) v s b = ⊥ ↔
      ¬ ∃ r n, UMEncoderRun D v s b r n) ∧
    (∀ r n, UMEncoderRun D v s b r n →
      (r : WithBot ℝ) ≤ umEncoderValue D (D.height v) v s b) ∧
    (umEncoderValue D (D.height v) v s b ≠ ⊥ →
      ∃ r n, UMEncoderRun D v s b r n ∧ umEncoderValue D (D.height v) v s b = r) := by
  have hup := fun r n (h : UMEncoderRun D v s b r n) =>
    um_encoder_value_dominates_run D (D.height v) h (um_encoder_run_length h)
  have hatt := um_encoder_value_attained D (D.height v) v s b
  refine ⟨⟨?_, ?_⟩, hup, ?_⟩
  · intro hb ⟨r, n, hr⟩
    have hi := hup r n hr
    rw [hb] at hi
    exact not_le_of_gt (WithBot.bot_lt_coe r) hi
  · intro hn
    rcases hatt with hb | ⟨r, n, _, hr, _⟩
    · exact hb
    · exact (hn ⟨r, n, hr⟩).elim
  · intro hn
    rcases hatt with hb | ⟨r, n, _, hr, hv⟩
    · exact (hn hb).elim
    · exact ⟨r, n, hr, hv⟩

/-- Suite-14 encoder: first take emits four header bytes, later takes share the
header, and the closing edge charges its final byte.  False means closed. -/
def umHeaderSharingDAG : UMEncoderDAG (Fin 4) Bool (Fin 5) where
  outgoing := ![{0, 1}, {2, 3}, {4}, ∅]
  source := ![0, 0, 1, 1, 2]
  outgoing_exact := by decide
  target := ![1, 1, 2, 2, 3]
  transition := fun s e => if e = 4 then false else if e = 0 ∨ e = 2 then true else s
  enabled := fun _ _ => true
  bytes := fun s e => if e = 0 then (if s then 2 else 6)
    else if e = 2 then (if s then 3 else 7) else if e = 4 then (if s then 1 else 0) else 0
  reward := fun _ e => ![5, 0, 6, 0, 0] e
  terminal := fun v s => decide (v = 3) && !s
  height := fun v => 3 - v.val
  decreases := by
    intro v e he
    fin_cases v <;> fin_cases e <;> simp_all

theorem um_fst_header_sharing_witness :
    umEncoderValue umHeaderSharingDAG 3 0 false 6 = 0 ∧
    umEncoderValue umHeaderSharingDAG 3 0 false 9 = (6 : ℝ) ∧
    umEncoderValue umHeaderSharingDAG 3 0 false 10 = (11 : ℝ) := by
  norm_num [umEncoderValue, umHeaderSharingDAG, Finset.sup_insert, Finset.sup_singleton]
  constructor
  · change ((5 : ℝ) : WithBot ℝ) ≤ (6 : ℝ)
    exact WithBot.coe_le_coe.mpr (by norm_num)
  · change ((6 : ℝ) : WithBot ℝ) ≤ (11 : ℝ)
    exact WithBot.coe_le_coe.mpr (by norm_num)

/-- A path in the n-layer binary choice DAG: layer i has one skip edge and one
take edge, both directed to i+1.  Thus every bit vector is exactly one path. -/
abbrev UMKnapsackLayeredPath (n : ℕ) := Fin n → Bool

def umKnapsackPathBytes {n : ℕ} (w : Fin n → ℕ) (path : UMKnapsackLayeredPath n) : ℕ :=
  ∑ i, if path i then w i else 0

def umKnapsackPathReward {n : ℕ} (r : Fin n → ℝ) (path : UMKnapsackLayeredPath n) : ℝ :=
  ∑ i, if path i then r i else 0

/-- The objective- and budget-preserving 0–1 knapsack reduction to the one-state
layered encoder DAG. This proves the reduction without a complexity assumption. -/
theorem um_knapsack_subset_binary_path_reduction {n : ℕ}
    (w : Fin n → ℕ) (r : Fin n → ℝ) (B : ℕ) (R : ℝ) :
    (∃ selected : Finset (Fin n), (∑ i ∈ selected, w i) ≤ B ∧ R ≤ ∑ i ∈ selected, r i) ↔
    (∃ path : UMKnapsackLayeredPath n, umKnapsackPathBytes w path ≤ B ∧
      R ≤ umKnapsackPathReward r path) := by
  classical
  constructor
  · rintro ⟨selected, hb, hr⟩
    refine ⟨fun i => decide (i ∈ selected), ?_, ?_⟩
    · simpa [umKnapsackPathBytes] using hb
    · simpa [umKnapsackPathReward] using hr
  · rintro ⟨path, hb, hr⟩
    refine ⟨Finset.univ.filter (fun i => path i = true), ?_, ?_⟩
    · simpa [umKnapsackPathBytes, Finset.sum_filter] using hb
    · simpa [umKnapsackPathReward, Finset.sum_filter] using hr

/-- The actual one-state encoder: two edges at each item layer, no outgoing
edge at layer n, and termination only after every item has been considered. -/
def umKnapsackEncoderDAG {n : ℕ} (w : Fin n → ℕ) (r : Fin n → ℝ) :
    UMEncoderDAG (Fin (n + 1)) Unit (Fin n × Bool) where
  outgoing := fun v => Finset.univ.filter (fun e => e.1.val = v.val)
  source := fun e => e.1.castSucc
  outgoing_exact := by intro v e; simp [Fin.ext_iff]
  target := fun e => e.1.succ
  transition := fun _ _ => ()
  enabled := fun _ _ => true
  bytes := fun _ e => if e.2 then w e.1 else 0
  reward := fun _ e => if e.2 then r e.1 else 0
  terminal := fun v _ => decide (v.val = n)
  height := fun v => n - v.val
  decreases := by
    intro v e he
    have hv : e.1.val = v.val := (Finset.mem_filter.mp he).2
    have hi := e.1.isLt
    simp only [Fin.val_succ]
    omega

theorem um_encoder_value_stable {V S E : Type*} (D : UMEncoderDAG V S E)
    (fuel : ℕ) (v : V) (s : S) (b : ℕ) (hf : D.height v ≤ fuel) :
    umEncoderValue D fuel v s b = umEncoderValue D (D.height v) v s b := by
  apply le_antisymm
  · rcases um_encoder_value_attained D fuel v s b with hb | ⟨r, n, _, hr, he⟩
    · rw [hb]; exact bot_le
    · rw [he]
      exact um_encoder_value_dominates_run D _ hr (um_encoder_run_length hr)
  · rcases um_encoder_value_attained D (D.height v) v s b with hb | ⟨r, n, hn, hr, he⟩
    · rw [hb]; exact bot_le
    · rw [he]
      exact um_encoder_value_dominates_run D _ hr (hn.trans hf)

/-- Table pass h writes exactly the vertices of height h, retaining earlier
rows.  Every successor lookup therefore uses an already completed row. -/
noncomputable def umEncoderTable {V S E : Type*} (D : UMEncoderDAG V S E) (B : ℕ) :
    ℕ → V → S → Fin (B + 1) → WithBot ℝ
  | 0, v, s, _b => if D.height v = 0 then (if D.terminal v s then 0 else ⊥) else ⊥
  | h + 1, v, s, b =>
      if D.height v = h + 1 then
        max (if D.terminal v s then 0 else ⊥)
          ((D.outgoing v).sup (fun e => if D.enabled s e = true ∧ D.bytes s e ≤ b.val then
            (D.reward s e : WithBot ℝ) + umEncoderTable D B h (D.target e) (D.transition s e)
              ⟨b.val - D.bytes s e, lt_of_le_of_lt (Nat.sub_le _ _) b.isLt⟩ else ⊥))
      else umEncoderTable D B h v s b

theorem um_encoder_table_exact {V S E : Type*} (D : UMEncoderDAG V S E) (B h : ℕ)
    (v : V) (s : S) (b : Fin (B + 1)) (hv : D.height v ≤ h) :
    umEncoderTable D B h v s b = umEncoderValue D (D.height v) v s b.val := by
  induction h generalizing v s b with
  | zero =>
      have hz : D.height v = 0 := by omega
      simp [umEncoderTable, hz, umEncoderValue]
  | succ h ih =>
      by_cases he : D.height v = h + 1
      · rw [umEncoderTable, ite_eq_left he, he, umEncoderValue]
        congr 1
        apply Finset.sup_congr rfl
        intro e heout
        have htarget : D.height (D.target e) ≤ h := by
          have := D.decreases v e heout
          omega
        split_ifs with hc
        · rw [ih _ _ _ htarget,
            um_encoder_value_stable D h (D.target e) (D.transition s e)
              (b.val - D.bytes s e) htarget]
        · rfl
      · rw [umEncoderTable, ite_eq_right he]
        exact ih v s b (by omega)

/-- One visit for each outgoing edge, automaton state, and budget cell.  The
height schedule in umEncoderTable assigns each such visit to exactly one pass. -/
abbrev UMEncoderTabulatedVisit {V S E : Type*} (D : UMEncoderDAG V S E) (B : ℕ) :=
  (v : V) × {e // e ∈ D.outgoing v} × S × Fin (B + 1)

theorem um_encoder_tabulated_edge_visits {V S E : Type*} [Fintype V] [Fintype S]
    (D : UMEncoderDAG V S E) (B : ℕ) :
    Fintype.card (UMEncoderTabulatedVisit D B) =
      (∑ v, (D.outgoing v).card) * Fintype.card S * (B + 1) := by
  classical
  simp [UMEncoderTabulatedVisit, Fintype.card_sigma, Fintype.card_prod,
    ← Finset.sum_mul, Nat.mul_assoc]

theorem um_encoder_outgoing_edge_count {V S E : Type*} [Fintype V] [Fintype E]
    (D : UMEncoderDAG V S E) : (∑ v, (D.outgoing v).card) = Fintype.card E := by
  classical
  let equiv : ((v : V) × {e // e ∈ D.outgoing v}) ≃ E :=
    { toFun := fun x => x.2.val
      invFun := fun e => ⟨D.source e, ⟨e, (D.outgoing_exact _ _).mpr rfl⟩⟩
      left_inv := by
        rintro ⟨v, e, he⟩
        have hv := (D.outgoing_exact v e).mp he
        subst v
        rfl
      right_inv := fun _ => rfl }
  simpa [Fintype.card_sigma] using Fintype.card_congr equiv

theorem um_knapsack_tabulated_edge_visits {n : ℕ} (w : Fin n → ℕ) (r : Fin n → ℝ)
    (B : ℕ) : Fintype.card (UMEncoderTabulatedVisit (umKnapsackEncoderDAG w r) B) =
      2 * n * (B + 1) := by
  rw [um_encoder_tabulated_edge_visits, um_encoder_outgoing_edge_count]
  simp [Fintype.card_prod, Nat.mul_comm]

/-- Instrument the height passes of umEncoderTable: a cell evaluates every
outgoing transition exactly in its vertex's own pass, including failed guards. -/
def umEncoderTableEdgeCount {V S E : Type*} [Fintype V] [Fintype S]
    (D : UMEncoderDAG V S E) (B H : ℕ) : ℕ :=
  ∑ h ∈ Finset.range (H + 1), ∑ v : V,
    if D.height v = h then (D.outgoing v).card * Fintype.card S * (B + 1) else 0

theorem um_encoder_table_edge_count_exact {V S E : Type*} [Fintype V] [Fintype S]
    (D : UMEncoderDAG V S E) (B H : ℕ) (hH : ∀ v, D.height v ≤ H) :
    umEncoderTableEdgeCount D B H =
      (∑ v, (D.outgoing v).card) * Fintype.card S * (B + 1) := by
  classical
  unfold umEncoderTableEdgeCount
  rw [Finset.sum_comm]
  calc
    _ = ∑ v : V, (D.outgoing v).card * Fintype.card S * (B + 1) := by
      apply Finset.sum_congr rfl
      intro v _
      rw [Finset.sum_eq_single (D.height v)]
      · simp
      · intro h _ hne
        simp [Ne.symm hne]
      · intro hn
        exact (hn (Finset.mem_range.mpr (by have := hH v; omega))).elim
    _ = _ := by simp only [Finset.sum_mul]

theorem um_knapsack_table_edge_count {n : ℕ} (w : Fin n → ℕ) (r : Fin n → ℝ) (B : ℕ) :
    umEncoderTableEdgeCount (umKnapsackEncoderDAG w r) B n = 2 * n * (B + 1) := by
  rw [um_encoder_table_edge_count_exact _ _ _ (fun v => Nat.sub_le _ _),
    um_encoder_outgoing_edge_count]
  simp [Fintype.card_prod, Nat.mul_comm]

theorem um_knapsack_run_selected {n : ℕ} (w : Fin n → ℕ) (r : Fin n → ℝ)
    {v : Fin (n + 1)} {s : Unit} {B : ℕ} {R : ℝ} {l : ℕ}
    (run : UMEncoderRun (umKnapsackEncoderDAG w r) v s B R l) :
    ∃ selected : Finset (Fin n), (∀ i ∈ selected, v.val ≤ i.val) ∧
      (∑ i ∈ selected, w i) ≤ B ∧ R = ∑ i ∈ selected, r i := by
  induction run with
  | done => exact ⟨∅, by simp, by simp, by simp⟩
  | @take v s B R l e he _ hb _ ih =>
      obtain ⟨selected, ha, hc, hr⟩ := ih
      have hv : e.1.val = v.val := (Finset.mem_filter.mp he).2
      have hnot : e.1 ∉ selected := by
        intro hi
        have hh := ha e.1 hi
        change e.1.val + 1 ≤ e.1.val at hh
        omega
      cases hbit : e.2 with
      | false =>
          refine ⟨selected, fun i hi => ?_, ?_, ?_⟩
          · have hh := ha i hi; change e.1.val + 1 ≤ i.val at hh; omega
          · simpa [umKnapsackEncoderDAG, hbit] using hc
          · simpa [umKnapsackEncoderDAG, hbit] using hr
      | true =>
          refine ⟨insert e.1 selected, ?_, ?_, ?_⟩
          · intro i hi
            rcases Finset.mem_insert.mp hi with rfl | hi
            · omega
            · have hh := ha i hi; change e.1.val + 1 ≤ i.val at hh; omega
          · simp only [Finset.sum_insert hnot]
            have hb' : w e.1 ≤ B := by simpa [umKnapsackEncoderDAG, hbit] using hb
            have hc' : (∑ i ∈ selected, w i) ≤ B - w e.1 := by
              simpa [umKnapsackEncoderDAG, hbit] using hc
            omega
          · simp [umKnapsackEncoderDAG, hbit, Finset.sum_insert hnot, hr]

theorem um_knapsack_selected_run {n : ℕ} (w : Fin n → ℕ) (r : Fin n → ℝ)
    (fuel : ℕ) (v : Fin (n + 1)) {B : ℕ} (hv : n - v.val ≤ fuel)
    (selected : Finset (Fin n)) (ha : ∀ i ∈ selected, v.val ≤ i.val)
    (hc : (∑ i ∈ selected, w i) ≤ B) :
    ∃ l, UMEncoderRun (umKnapsackEncoderDAG w r) v () B (∑ i ∈ selected, r i) l := by
  classical
  induction fuel generalizing v selected B with
  | zero =>
      have ht : v.val = n := by have := v.isLt; omega
      have he : selected = ∅ := by
        apply Finset.eq_empty_iff_forall_notMem.mpr
        intro i hi
        have hh := ha i hi
        have := i.isLt
        omega
      subst selected
      refine ⟨0, ?_⟩
      simpa only [Finset.sum_empty] using
        (UMEncoderRun.done (D := umKnapsackEncoderDAG w r) (v := v) (s := ()) (b := B)
          (by simp [umKnapsackEncoderDAG, ht]))
  | succ fuel ih =>
      by_cases ht : v.val = n
      · have he : selected = ∅ := by
          apply Finset.eq_empty_iff_forall_notMem.mpr
          intro i hi
          have hh := ha i hi
          have := i.isLt
          omega
        subst selected
        refine ⟨0, ?_⟩
        simpa only [Finset.sum_empty] using
          (UMEncoderRun.done (D := umKnapsackEncoderDAG w r) (v := v) (s := ()) (b := B)
            (by simp [umKnapsackEncoderDAG, ht]))
      · let i : Fin n := ⟨v.val, by have := v.isLt; omega⟩
        let cost := if i ∈ selected then w i else 0
        let reward := if i ∈ selected then r i else 0
        have hw : (∑ j ∈ selected, w j) = cost + ∑ j ∈ selected.erase i, w j := by
          by_cases hi : i ∈ selected
          · have hh := Finset.sum_erase_add selected w hi
            dsimp [cost]; rw [ite_eq_left hi]; omega
          · simp [cost, hi]
        have hr : (∑ j ∈ selected, r j) = reward + ∑ j ∈ selected.erase i, r j := by
          by_cases hi : i ∈ selected
          · have hh := Finset.sum_erase_add selected r hi
            dsimp [reward]; rw [ite_eq_left hi]; linarith
          · simp [reward, hi]
        have hat : ∀ j ∈ selected.erase i, i.succ.val ≤ j.val := by
          intro j hj
          obtain ⟨hji, hjs⟩ := Finset.mem_erase.mp hj
          have hbound := ha j hjs
          have hne : j.val ≠ v.val := by intro h; exact hji (Fin.ext h)
          change v.val + 1 ≤ j.val
          omega
        have hcost : cost ≤ B := by omega
        have htail : (∑ j ∈ selected.erase i, w j) ≤ B - cost := by omega
        obtain ⟨l, run⟩ := ih i.succ (by change n - (v.val + 1) ≤ fuel; omega)
          (selected.erase i) hat htail
        refine ⟨l + 1, ?_⟩
        rw [hr]
        have step := UMEncoderRun.take (D := umKnapsackEncoderDAG w r)
          (v := v) (s := ()) (b := B) (i, decide (i ∈ selected))
          (by simp [umKnapsackEncoderDAG, i]) rfl
          (by simpa [umKnapsackEncoderDAG, cost] using hcost)
          (by simpa [umKnapsackEncoderDAG, cost] using run)
        simpa [umKnapsackEncoderDAG, reward] using step

noncomputable def umKnapsackValues {n : ℕ} (w : Fin n → ℕ) (r : Fin n → ℝ) (B : ℕ) :
    Finset (WithBot ℝ) :=
  ((Finset.univ.powerset.filter (fun selected => (∑ i ∈ selected, w i) ≤ B)).image
    (fun selected => ((∑ i ∈ selected, r i : ℝ) : WithBot ℝ)))

theorem um_knapsack_values_nonempty {n : ℕ} (w : Fin n → ℕ) (r : Fin n → ℝ) (B : ℕ) :
    (umKnapsackValues w r B).Nonempty := by
  classical
  refine ⟨0, Finset.mem_image.mpr ⟨∅, ?_, by simp⟩⟩
  simp

theorem um_knapsack_encoder_exact {n : ℕ} (w : Fin n → ℕ) (r : Fin n → ℝ) (B : ℕ) :
    umEncoderValue (umKnapsackEncoderDAG w r) n 0 () B =
      (umKnapsackValues w r B).max' (um_knapsack_values_nonempty w r B) := by
  classical
  apply le_antisymm
  · rcases um_encoder_value_attained (umKnapsackEncoderDAG w r) n 0 () B with
      hb | ⟨R, l, _, run, he⟩
    · rw [hb]; exact bot_le
    · obtain ⟨selected, _, hc, hr⟩ := um_knapsack_run_selected w r run
      rw [he, hr]
      apply Finset.le_max'
      exact Finset.mem_image.mpr ⟨selected, by simp [hc], rfl⟩
  · have hm := Finset.max'_mem (umKnapsackValues w r B) (um_knapsack_values_nonempty w r B)
    obtain ⟨selected, hs, he⟩ := Finset.mem_image.mp hm
    have hc := (Finset.mem_filter.mp hs).2
    obtain ⟨l, run⟩ := um_knapsack_selected_run w r n 0 (by simp) selected (by simp) hc
    rw [← he]
    apply um_encoder_value_dominates_run _ _ run
    simpa [umKnapsackEncoderDAG] using um_encoder_run_length run

/-! ## Honest runtime states and system interface contracts -/

inductive UMEpistemicState where
  | direct_attested
  | prior_entailed_under_K
  | refuted_presupposition
  | unverified_presupposition
  deriving DecidableEq

def umEpistemicTransition (direct prior counterexample activeScope : Bool) : UMEpistemicState :=
  if direct then .direct_attested
  else if prior then .prior_entailed_under_K
  else if counterexample || activeScope then .refuted_presupposition
  else .unverified_presupposition

/-- A checked scope exclusion is meaningful only for its claim and scope version. -/
structure UMScopeRefutationCert (ClaimId ScopeVer : Type*) where
  targetClaim : ClaimId
  scopeVersion : ScopeVer
  refutesPresupposition : Bool

def umScopeCertMatches {ClaimId ScopeVer : Type*} [DecidableEq ClaimId]
    [DecidableEq ScopeVer] (claim : ClaimId) (activeVer : ScopeVer)
    (cert? : Option (UMScopeRefutationCert ClaimId ScopeVer)) : Bool :=
  match cert? with
  | none => false
  | some cert => decide (cert.targetClaim = claim ∧ cert.scopeVersion = activeVer) &&
      cert.refutesPresupposition

def umScopedEpistemicTransition {ClaimId ScopeVer : Type*} [DecidableEq ClaimId]
    [DecidableEq ScopeVer] (claim : ClaimId) (activeVer : ScopeVer)
    (direct prior counterexample : Bool)
    (cert? : Option (UMScopeRefutationCert ClaimId ScopeVer)) : UMEpistemicState :=
  umEpistemicTransition direct prior counterexample (umScopeCertMatches claim activeVer cert?)

theorem um_scoped_epistemic_factorization {ClaimId ScopeVer : Type*}
    [DecidableEq ClaimId] [DecidableEq ScopeVer] (claim : ClaimId) (activeVer : ScopeVer)
    (direct prior counterexample : Bool)
    (cert? : Option (UMScopeRefutationCert ClaimId ScopeVer)) :
    umScopedEpistemicTransition claim activeVer direct prior counterexample cert? =
      umEpistemicTransition direct prior counterexample (umScopeCertMatches claim activeVer cert?) := rfl

theorem um_scoped_refutation_iff {ClaimId ScopeVer : Type*}
    [DecidableEq ClaimId] [DecidableEq ScopeVer] (claim : ClaimId) (activeVer : ScopeVer)
    (direct prior counterexample : Bool)
    (cert? : Option (UMScopeRefutationCert ClaimId ScopeVer)) :
    umScopedEpistemicTransition claim activeVer direct prior counterexample cert? =
        .refuted_presupposition ↔
      direct = false ∧ prior = false ∧ (counterexample = true ∨
        ∃ cert, cert? = some cert ∧ cert.targetClaim = claim ∧
          cert.scopeVersion = activeVer ∧ cert.refutesPresupposition = true) := by
  cases cert? with
  | none => cases direct <;> cases prior <;> cases counterexample <;>
      simp [umScopedEpistemicTransition, umEpistemicTransition, umScopeCertMatches]
  | some cert => cases direct <;> cases prior <;> cases counterexample <;>
      simp [umScopedEpistemicTransition, umEpistemicTransition, umScopeCertMatches,
        and_assoc]

theorem um_scoped_wrong_claim_miss {ClaimId ScopeVer : Type*}
    [DecidableEq ClaimId] [DecidableEq ScopeVer] (claim : ClaimId) (activeVer : ScopeVer)
    (cert : UMScopeRefutationCert ClaimId ScopeVer) (h : cert.targetClaim ≠ claim) :
    umScopedEpistemicTransition claim activeVer false false false (some cert) =
      .unverified_presupposition := by
  simp [umScopedEpistemicTransition, umScopeCertMatches, umEpistemicTransition, h]

theorem um_scoped_stale_version_miss {ClaimId ScopeVer : Type*}
    [DecidableEq ClaimId] [DecidableEq ScopeVer] (claim : ClaimId) (activeVer : ScopeVer)
    (cert : UMScopeRefutationCert ClaimId ScopeVer) (h : cert.scopeVersion ≠ activeVer) :
    umScopedEpistemicTransition claim activeVer false false false (some cert) =
      .unverified_presupposition := by
  simp [umScopedEpistemicTransition, umScopeCertMatches, umEpistemicTransition, h]

theorem um_retrieval_miss_zero_false_refutation :
    umEpistemicTransition false false false false = .unverified_presupposition := rfl

theorem um_refutation_requires_verified_gate (d p c s : Bool)
    (h : umEpistemicTransition d p c s = .refuted_presupposition) :
    c = true ∨ s = true := by
  cases d <;> cases p <;> cases c <;> cases s <;>
    simp_all [umEpistemicTransition]

theorem um_epistemic_four_states_witness :
    umEpistemicTransition true false false false = .direct_attested ∧
    umEpistemicTransition false true false false = .prior_entailed_under_K ∧
    umEpistemicTransition false false true false = .refuted_presupposition ∧
    umEpistemicTransition false false false false = .unverified_presupposition := by
  decide

/-- Claims enter the hard layer only through an independently checked physical anchor. -/
def umIssued {Span Claim : Type*} (anchors : Set Span) (checked : Span → Claim → Prop)
    (claim : Claim) : Prop := ∃ s ∈ anchors, checked s claim

theorem um_navigation_zero_false_issuance {Span Claim : Type*}
    (truth : Claim → Prop) (checked : Span → Claim → Prop)
    (physical : Set Span) (sound : ∀ s ∈ physical, ∀ c, checked s c → truth c)
    (navAnchors : Set Span) (grounded : navAnchors ⊆ physical) :
    ∀ c, umIssued navAnchors checked c → truth c := by
  rintro c ⟨s, hs, hc⟩
  exact sound s (grounded hs) c hc

theorem um_navigation_hallucination_witness (_generated : Bool) :
    ∀ c, umIssued ({true} : Set Bool) (fun s c => s = c) c → c = true := by
  intro c hc
  obtain ⟨s, hs, he⟩ := hc
  have hs' : s = true := hs
  exact he ▸ hs'

theorem um_two_hop_background_bound {N k pe pr ε : ℝ}
    (hk : 0 ≤ k) (hkN : k ≤ N)
    (he : 0 ≤ pe) (hr : 0 ≤ pr) (heε : pe ≤ ε) (hrε : pr ≤ ε) :
    pe * pr * (N - k) ≤ ε ^ 2 * N := by
  have hε : 0 ≤ ε := le_trans he heε
  have hp : pe * pr ≤ ε * ε := mul_le_mul heε hrε hr hε
  have h₁ := mul_le_mul_of_nonneg_right hp (sub_nonneg.mpr hkN)
  have h₂ := mul_le_mul_of_nonneg_left (show N - k ≤ N by linarith) (sq_nonneg ε)
  nlinarith

theorem um_two_hop_background_witness :
    (1 / 20 : ℚ) * 1600 = 80 ∧ (1 / 20 : ℚ) ^ 2 * 1600 = 4 := by norm_num

theorem um_closed_bundle_tail_pruning {α : ℕ → ℝ} {C : ℝ} {k m : ℕ}
    (hα : StrictAnti α) (hC : 0 < C) (hm : 0 < m) :
    C * α (k + m) < C * α k :=
  mul_lt_mul_of_pos_left (hα (by omega)) hC

theorem um_bundle_tail_pruning_witness :
    (90 / 100 : ℚ) * (64 / 100) < (90 / 100) * (94 / 100) := by norm_num

def umBundleUtility (C α L : ℕ → ℝ) (j : ℕ) : ℝ := C j * α j - L j

theorem um_thresholded_marginal_utility_drop (C α L : ℕ → ℝ) (j : ℕ)
    (h : (C (j + 1) - C j) * α (j + 1) <
      C j * (α j - α (j + 1)) + (L (j + 1) - L j)) :
    umBundleUtility C α L (j + 1) < umBundleUtility C α L j := by
  dsimp [umBundleUtility]
  nlinarith

theorem um_thresholded_bundle_tail_pruning (C α L : ℕ → ℝ) (k m : ℕ) (hm : 1 ≤ m)
    (h : ∀ j, k ≤ j → j < k + m →
      (C (j + 1) - C j) * α (j + 1) <
        C j * (α j - α (j + 1)) + (L (j + 1) - L j)) :
    umBundleUtility C α L (k + m) < umBundleUtility C α L k := by
  obtain ⟨n, rfl⟩ := Nat.exists_eq_succ_of_ne_zero (by omega : m ≠ 0)
  induction n with
  | zero => exact um_thresholded_marginal_utility_drop C α L k (h k (by omega) (by omega))
  | succ n ih =>
      exact (um_thresholded_marginal_utility_drop C α L (k + (n + 1))
        (h _ (by omega) (by omega))).trans
          (ih (by omega) (fun j hj hlast => h j hj (by omega)))

theorem um_constant_coverage_threshold (C α L : ℕ → ℝ) (j : ℕ)
    (hc : C (j + 1) = C j) (hp : 0 < C j)
    (ha : α (j + 1) < α j) (hl : L j ≤ L (j + 1)) :
    (C (j + 1) - C j) * α (j + 1) <
      C j * (α j - α (j + 1)) + (L (j + 1) - L j) := by
  rw [hc]
  have := mul_pos hp (sub_pos.mpr ha)
  nlinarith

theorem um_nonzero_coverage_tail_witness :
    (0 : ℚ) < 91 / 100 - 90 / 100 ∧
    (91 / 100 - 90 / 100 : ℚ) * (64 / 100) <
      (90 / 100) * (94 / 100 - 64 / 100) + (1 / 100 - 0) ∧
    (91 / 100 : ℚ) * (64 / 100) - 1 / 100 < (90 / 100) * (94 / 100) := by
  norm_num

theorem um_context_two_bundle_dedup {U : Type*} [DecidableEq U] (A B : Finset U) :
    (A ∪ B).card + (A ∩ B).card = A.card + B.card := Finset.card_union_add_card_inter A B

/-- Subtracting all pair intersections does not give a union upper bound. -/
theorem um_context_triple_overlap_obstruction :
    let A : Finset Unit := {()}
    ¬ ((A ∪ A ∪ A).card ≤ A.card + A.card + A.card -
      ((A ∩ A).card + (A ∩ A).card + (A ∩ A).card)) := by decide

def umBundlePrefix {U : Type*} [DecidableEq U] (bundle : ℕ → Finset U) : ℕ → Finset U
  | 0 => ∅
  | n + 1 => umBundlePrefix bundle n ∪ bundle n

theorem um_volume_union_increment {U : Type*} [DecidableEq U]
    (b : U → ℝ) (A B : Finset U) :
    umVolume b (A ∪ B) = umVolume b A + umVolume b (B \ A) := by
  have he : A ∪ B = A ∪ (B \ A) := by
    ext u
    simp only [Finset.mem_union, Finset.mem_sdiff]
    tauto
  have hd : Disjoint A (B \ A) :=
    Finset.disjoint_left.mpr (fun _ ha hb => (Finset.mem_sdiff.mp hb).2 ha)
  rw [he]
  exact Finset.sum_union hd

theorem um_volume_increment_split {U : Type*} [DecidableEq U]
    (b : U → ℝ) (A B : Finset U) :
    umVolume b (B \ A) = umVolume b B - umVolume b (B ∩ A) := by
  have he : B = (B \ A) ∪ (B ∩ A) := by
    ext u
    simp only [Finset.mem_union, Finset.mem_sdiff, Finset.mem_inter]
    tauto
  have hd : Disjoint (B \ A) (B ∩ A) := by
    apply Finset.disjoint_left.mpr
    intro u hu hv
    exact (Finset.mem_sdiff.mp hu).2 (Finset.mem_inter.mp hv).2
  have hsum : umVolume b B = umVolume b (B \ A) + umVolume b (B ∩ A) := by
    conv_lhs => rw [he]
    exact Finset.sum_union hd
  linarith

theorem um_bundle_in_prefix {U : Type*} [DecidableEq U] (bundle : ℕ → Finset U)
    {i n : ℕ} (hi : i < n) : bundle i ⊆ umBundlePrefix bundle n := by
  induction n with
  | zero => omega
  | succ n ih =>
      by_cases he : i = n
      · subst i
        exact Finset.subset_union_right
      · exact (ih (by omega)).trans Finset.subset_union_left

/-- Corrected S.12: exact disjoint prefix-increment accounting, with arbitrary
multiple overlap and arbitrary additive byte weights. -/
theorem um_context_prefix_dedup_exact {U : Type*} [DecidableEq U]
    (b : U → ℝ) (bundle : ℕ → Finset U) (r : ℕ) :
    umVolume b (umBundlePrefix bundle r) =
      ∑ j ∈ Finset.range r, umVolume b (bundle j \ umBundlePrefix bundle j) := by
  induction r with
  | zero => simp [umBundlePrefix, umVolume]
  | succ r ih =>
      rw [umBundlePrefix, um_volume_union_increment, ih, Finset.sum_range_succ]

/-- Every choice of a previous bundle gives a valid overlap discount.  Choosing
the largest preceding overlap yields the corrected manuscript's maximum form. -/
theorem um_context_prefix_overlap_discount {U : Type*} [DecidableEq U]
    (b : U → ℝ) (hb : ∀ u, 0 ≤ b u) (bundle : ℕ → Finset U)
    (r : ℕ) (previous : ℕ → ℕ) (hp : ∀ j, 0 < j → j < r → previous j < j) :
    umVolume b (umBundlePrefix bundle r) ≤
      (∑ j ∈ Finset.range r, umVolume b (bundle j)) -
        ∑ j ∈ Finset.range r, if j = 0 then 0 else umVolume b (bundle j ∩ bundle (previous j)) := by
  rw [um_context_prefix_dedup_exact, ← Finset.sum_sub_distrib]
  apply Finset.sum_le_sum
  intro j hj
  rw [um_volume_increment_split]
  by_cases he : j = 0
  · subst j
    simp [umBundlePrefix, umVolume]
  · rw [ite_eq_right he]
    have hsub : bundle j ∩ bundle (previous j) ⊆ bundle j ∩ umBundlePrefix bundle j := by
      intro u hu
      obtain ⟨h₁, h₂⟩ := Finset.mem_inter.mp hu
      exact Finset.mem_inter.mpr ⟨h₁, um_bundle_in_prefix bundle
        (hp j (by omega) (Finset.mem_range.mp hj)) h₂⟩
    have hm := um_volume_mono hb hsub
    linarith

theorem um_context_prefix_shared_head_witness :
    umVolume (fun _ : Unit => (1 : ℝ))
      (umBundlePrefix (fun _ => ({()} : Finset Unit)) 3) = 1 ∧
    (3 - (1 + 1) : ℝ) = 1 := by
  norm_num [umBundlePrefix, umVolume]

def umActiveOverlay {E : Type*} [DecidableEq E] (base tomb delta : Finset E) : Finset E :=
  (base \ tomb) ∪ delta

theorem um_snapshot_overlay_operator {E V : Type*} [DecidableEq E]
    (base tomb delta raw : Finset E) (hraw : raw = (base \ tomb) ∪ delta)
    (step : Finset E → V → V) : step (umActiveOverlay base tomb delta) = step raw := by
  rw [hraw]
  rfl

theorem um_snapshot_overlay_iterates {E V : Type*} [DecidableEq E]
    (base tomb delta raw : Finset E) (hraw : raw = (base \ tomb) ∪ delta)
    (step : Finset E → V → V) (n : ℕ) (v : V) :
    (step (umActiveOverlay base tomb delta))^[n] v = (step raw)^[n] v := by
  rw [um_snapshot_overlay_operator base tomb delta raw hraw step]

theorem um_snapshot_overlay_least_fixed_point {E V : Type*} [DecidableEq E]
    [CompleteLattice V] (base tomb delta raw : Finset E)
    (hraw : raw = (base \ tomb) ∪ delta) (step : Finset E → (V →o V)) :
    (step (umActiveOverlay base tomb delta)).lfp = (step raw).lfp := by rw [hraw]; rfl

/-! ## Finite-horizon Ville bound, derived from the conditional mean contract -/

inductive UMWealthTree (Y : Type*) where
  | leaf : ℝ → UMWealthTree Y
  | node : ℝ → (Y → ℝ) → (Y → UMWealthTree Y) → UMWealthTree Y

def umRootWealth {Y : Type*} : UMWealthTree Y → ℝ
  | .leaf z => z
  | .node z _ _ => z

/-- A finite probability tree with a nonnegative supermartingale wealth label.
The conditional mean condition is local, before observing the next outcome. -/
def umWealthValid {Y : Type*} [Fintype Y] : UMWealthTree Y → Prop
  | .leaf z => 0 ≤ z
  | .node z p child =>
      0 ≤ z ∧ (∀ y, 0 ≤ p y) ∧ (∑ y, p y) = 1 ∧
      (∑ y, p y * umRootWealth (child y)) ≤ z ∧ ∀ y, umWealthValid (child y)

/-- Probability of crossing at any time, including adaptive stopping. -/
noncomputable def umVilleCrossRisk {Y : Type*} [Fintype Y] (threshold : ℝ) : UMWealthTree Y → ℝ
  | .leaf z => if threshold ≤ z then 1 else 0
  | .node z p child => if threshold ≤ z then 1 else ∑ y, p y * umVilleCrossRisk threshold (child y)

theorem um_finite_horizon_ville {Y : Type*} [Fintype Y]
    (tree : UMWealthTree Y) (threshold : ℝ) (hv : umWealthValid tree) :
    threshold * umVilleCrossRisk threshold tree ≤ umRootWealth tree := by
  induction tree with
  | leaf z =>
      simp only [umWealthValid] at hv
      simp only [umVilleCrossRisk, umRootWealth]
      split_ifs with h
      · simpa using h
      · simpa using hv
  | node z p child ih =>
      rcases hv with ⟨hz, hp, _hsum, hmean, hc⟩
      simp only [umVilleCrossRisk, umRootWealth]
      split_ifs with h
      · simpa using h
      · calc
          threshold * (∑ y, p y * umVilleCrossRisk threshold (child y)) =
              ∑ y, p y * (threshold * umVilleCrossRisk threshold (child y)) := by
                rw [Finset.mul_sum]; apply Finset.sum_congr rfl; intro y _; ring
          _ ≤ ∑ y, p y * umRootWealth (child y) :=
            Finset.sum_le_sum fun y _ => mul_le_mul_of_nonneg_left (ih y (hc y)) (hp y)
          _ ≤ z := hmean

theorem um_ville_unit_initial_risk {Y : Type*} [Fintype Y]
    (tree : UMWealthTree Y) {threshold : ℝ} (hthreshold : 0 < threshold)
    (hv : umWealthValid tree) (hroot : umRootWealth tree = 1) :
    umVilleCrossRisk threshold tree ≤ 1 / threshold := by
  apply (le_div_iff₀ hthreshold).mpr
  have := um_finite_horizon_ville tree threshold hv
  rw [hroot] at this
  nlinarith

theorem um_predictable_likelihood_mean {Y : Type*} [Fintype Y]
    (p q : Y → ℝ) (hq : ∀ y, 0 ≤ q y) (hqsum : ∑ y, q y ≤ 1) :
    ∑ y, p y * (q y / p y) ≤ 1 := by
  apply le_trans (Finset.sum_le_sum fun y _ => ?_) hqsum
  by_cases h : p y = 0
  · simpa [h] using hq y
  · have hid : p y * (q y / p y) = q y := by field_simp
    rw [hid]

/-- Every likelihood ratio uses the same mechanism p across time.  The history
argument permits arbitrary predictable actions and stateful mechanism kernels. -/
noncomputable def umLikelihoodTree {Y : Type*}
    (p q : List Y → Y → ℝ) : ℕ → List Y → ℝ → UMWealthTree Y
  | 0, _history, z => .leaf z
  | n + 1, history, z => .node z (p history)
      (fun y => umLikelihoodTree p q n (history ++ [y]) (z * (q history y / p history y)))

theorem um_likelihood_tree_root {Y : Type*} (p q : List Y → Y → ℝ)
    (n : ℕ) (history : List Y) (z : ℝ) :
    umRootWealth (umLikelihoodTree p q n history z) = z := by cases n <;> rfl

theorem um_post_birth_likelihood_valid {Y : Type*} [Fintype Y]
    (p q : List Y → Y → ℝ)
    (hp : ∀ h y, 0 ≤ p h y) (hp1 : ∀ h, ∑ y, p h y = 1)
    (hq : ∀ h y, 0 ≤ q h y) (hq1 : ∀ h, ∑ y, q h y ≤ 1)
    (n : ℕ) (history : List Y) {z : ℝ} (hz : 0 ≤ z) :
    umWealthValid (umLikelihoodTree p q n history z) := by
  induction n generalizing history z with
  | zero => exact hz
  | succ n ih =>
      refine ⟨hz, hp history, hp1 history, ?_, ?_⟩
      · simp only [um_likelihood_tree_root]
        calc
          (∑ y, p history y * (z * (q history y / p history y))) =
              z * ∑ y, p history y * (q history y / p history y) := by
                rw [Finset.mul_sum]; apply Finset.sum_congr rfl; intro y _; ring
          _ ≤ z * 1 := mul_le_mul_of_nonneg_left
            (um_predictable_likelihood_mean (p history) (q history) (hq history) (hq1 history)) hz
          _ = z := mul_one z
      · intro y
        exact ih _ (mul_nonneg hz (div_nonneg (hq history y) (hp history y)))

theorem um_post_birth_anytime_risk {Y : Type*} [Fintype Y]
    (p q : List Y → Y → ℝ)
    (hp : ∀ h y, 0 ≤ p h y) (hp1 : ∀ h, ∑ y, p h y = 1)
    (hq : ∀ h y, 0 ≤ q h y) (hq1 : ∀ h, ∑ y, q h y ≤ 1)
    (n : ℕ) (birthHistory : List Y) {threshold : ℝ} (hthreshold : 0 < threshold) :
    umVilleCrossRisk threshold (umLikelihoodTree p q n birthHistory 1) ≤ 1 / threshold :=
  um_ville_unit_initial_risk _ hthreshold
    (um_post_birth_likelihood_valid p q hp hp1 hq hq1 n birthHistory (by norm_num))
    (um_likelihood_tree_root _ _ _ _ _)

noncomputable def umFairBetTree : UMWealthTree Bool :=
  .node 1 (fun _ => 1 / 2) (fun y => .leaf (if y then 2 else 0))

theorem um_ville_nonvacuous_fair_bet :
    umWealthValid umFairBetTree ∧ umRootWealth umFairBetTree = 1 ∧
      umVilleCrossRisk 2 umFairBetTree = 1 / 2 := by
  exact ⟨by norm_num [umFairBetTree, umWealthValid, umRootWealth,
    Fintype.sum_bool, Bool.forall_bool], rfl,
    by norm_num [umFairBetTree, umVilleCrossRisk, Fintype.sum_bool]⟩

/-- The family min need not be a supermartingale.  Rejection implies a crossing
of each fixed member, in particular the single member that is actually true. -/
theorem um_coherent_family_rejection {J : Type*} (wealth lower : J → ℝ) (jtrue : J)
    {threshold : ℝ} (hsound : ∀ j, lower j ≤ wealth j)
    (hreject : ∀ j, threshold ≤ lower j) : threshold ≤ wealth jtrue :=
  (hreject jtrue).trans (hsound jtrue)

theorem um_outward_log_interval_sound {e threshold L : ℝ} (he : 0 < e) (hthreshold : 0 < threshold)
    (hout : L ≤ Real.log e) (hreject : Real.log threshold ≤ L) : threshold ≤ e := by
  exact (Real.log_le_log_iff hthreshold he).mp (hreject.trans hout)

/-- Zero wealth has an explicit -∞ log state, rather than Mathlib's real log 0. -/
inductive UMRoundedLogState where
  | zeroWealth
  | finite : ℝ → UMRoundedLogState

def umRoundedLogSound (wealth : ℝ) : UMRoundedLogState → Prop
  | .zeroWealth => wealth = 0
  | .finite lower => 0 < wealth ∧ lower ≤ Real.log wealth

def umRoundedLogReject (threshold : ℝ) : UMRoundedLogState → Prop
  | .zeroWealth => False
  | .finite lower => Real.log threshold ≤ lower

theorem um_all_log_states_rejection_sound {wealth threshold : ℝ} (state : UMRoundedLogState)
    (hsound : umRoundedLogSound wealth state) (hthreshold : 0 < threshold)
    (hreject : umRoundedLogReject threshold state) : threshold ≤ wealth := by
  cases state with
  | zeroWealth => exact hreject.elim
  | finite lower => exact um_outward_log_interval_sound hsound.1 hthreshold hsound.2 hreject

theorem um_zero_wealth_never_rejects (threshold : ℝ) :
    umRoundedLogSound 0 .zeroWealth ∧ ¬ umRoundedLogReject threshold .zeroWealth := by
  exact ⟨rfl, id⟩

noncomputable def umEpochWeight : ℕ → ℝ
  | 0 => 1 / 2
  | t + 1 => 1 / (2 * (t + 1 : ℕ) * (t + 2 : ℕ))

theorem um_epoch_weight_positive (t : ℕ) : 0 < umEpochWeight t := by
  cases t <;> simp only [umEpochWeight] <;> positivity

theorem um_epoch_weight_partial_sum (T : ℕ) :
    ∑ t ∈ Finset.range (T + 1), umEpochWeight t = 1 - 1 / (2 * (T + 1 : ℕ)) := by
  induction T with
  | zero => norm_num [umEpochWeight]
  | succ T ih =>
      rw [Finset.sum_range_succ, ih]
      simp only [umEpochWeight, Nat.cast_add, Nat.cast_one, Nat.cast_ofNat]
      field_simp; ring

theorem um_epoch_weight_budget (T : ℕ) :
    ∑ t ∈ Finset.range (T + 1), umEpochWeight t < 1 := by
  rw [um_epoch_weight_partial_sum]
  have h : 0 < (1 : ℝ) / (2 * (T + 1 : ℕ)) := by positivity
  linarith

/-- A finite prefix-code/Kraft allocation across all epochs.  Each risk term can
be obtained from `um_post_birth_anytime_risk` with the allocated threshold.
This is a sum bound, and therefore also controls the probability of a union. -/
theorem um_epoch_kraft_risk_allocation {J : Type*} [Fintype J]
    (length : ℕ → J → ℕ) (risk : ℕ → J → ℝ) {δ : ℝ} (hδ : 0 ≤ δ)
    (kraft : ∀ t, ∑ j, (1 : ℝ) / 2 ^ length t j ≤ 1)
    (hrisk : ∀ t j, risk t j ≤ δ * umEpochWeight t * (1 / 2 ^ length t j)) (T : ℕ) :
    ∑ t ∈ Finset.range (T + 1), ∑ j, risk t j ≤ δ := by
  calc
    _ ≤ ∑ t ∈ Finset.range (T + 1), δ * umEpochWeight t := by
      apply Finset.sum_le_sum
      intro t _
      calc
        _ ≤ ∑ j, δ * umEpochWeight t * (1 / 2 ^ length t j) :=
          Finset.sum_le_sum fun j _ => hrisk t j
        _ = δ * umEpochWeight t * ∑ j, (1 / 2 ^ length t j) := by rw [Finset.mul_sum]
        _ ≤ δ * umEpochWeight t * 1 :=
          mul_le_mul_of_nonneg_left (kraft t) (mul_nonneg hδ (um_epoch_weight_positive t).le)
        _ = _ := mul_one _
    _ = δ * ∑ t ∈ Finset.range (T + 1), umEpochWeight t := by rw [Finset.mul_sum]
    _ ≤ δ * 1 := mul_le_mul_of_nonneg_left (um_epoch_weight_budget T).le hδ
    _ = δ := mul_one _

/-- C76: a post-hoc point mass assigned to the observed six-bit history rejects
the fair-coin null on every history, at a nominal risk of 1/20. -/
theorem um_pre_birth_double_dipping :
    (∀ _history : Fin 6 → Bool, (20 : ℚ) ≤ 1 / ((1 / 2 : ℚ) ^ 6)) ∧
    ((Finset.univ.filter (fun _history : Fin 6 → Bool =>
      (20 : ℚ) ≤ 1 / ((1 / 2 : ℚ) ^ 6))).card = 2 ^ 6) := by
  norm_num

def umBernoulliQuarter (θ y : Bool) : ℚ :=
  if θ = y then 3 / 4 else 1 / 4

theorem um_pointwise_envelope_factor (y : Bool) :
    (1 / 2 : ℚ) / max (umBernoulliQuarter false y) (umBernoulliQuarter true y) = 2 / 3 := by
  cases y <;> norm_num [umBernoulliQuarter]

theorem um_pointwise_envelope_never_rejects (n : ℕ) {threshold : ℚ} (h : 1 < threshold) :
    (2 / 3 : ℚ) ^ n < threshold := by
  have hn : (2 / 3 : ℚ) ^ n ≤ 1 := pow_le_one₀ (by norm_num) (by norm_num)
  exact hn.trans_lt h

theorem um_pointwise_envelope_collapse :
    Filter.Tendsto (fun n : ℕ => (2 / 3 : ℝ) ^ n) Filter.atTop (nhds 0) := by
  exact tendsto_pow_atTop_nhds_zero_of_lt_one (by norm_num) (by norm_num)

/-- The same two observations increase *both* coherent paths, while the
pointwise envelope decays.  The mechanism identity is retained across the pair. -/
theorem um_coherent_family_positive_witness :
    min (((1 / 2 : ℚ) / umBernoulliQuarter false false) *
        ((1 / 2 : ℚ) / umBernoulliQuarter false true))
      (((1 / 2 : ℚ) / umBernoulliQuarter true false) *
        ((1 / 2 : ℚ) / umBernoulliQuarter true true)) = 4 / 3 ∧
    (1 : ℚ) < 4 / 3 ∧ (2 / 3 : ℚ) ^ 2 < 1 := by
  norm_num [umBernoulliQuarter]

/-- A total decoder needs a nonempty target, or must be restricted to the image
of the summary.  This is the empty-domain edge of the fiber characterization. -/
theorem um_empty_domain_decoder_obstruction :
    (∀ h h' : Empty, (Empty.elim h : Unit) = Empty.elim h' →
      (Empty.elim h : Empty) = Empty.elim h') ∧ ¬ Nonempty (Unit → Empty) := by
  constructor
  · intro h
    exact h.elim
  · rintro ⟨decode⟩
    exact (decode ()).elim

/-! ## The guarded finite AND–OR recurrence -/

structure UMFinitePlanner (Z O Y : Type*) where
  terminal : Z → ℕ → Prop
  enabled : Z → O → Prop
  outcomes : Z → O → Finset Y
  next : Z → O → Y → Z
  cost : Z → O → Y → ℕ
  legal : Z → O → Y → Prop
  spaceOK : Z → O → Y → Prop

def umWinning {Z O Y : Type*} (P : UMFinitePlanner Z O Y) : ℕ → Z → ℕ → Prop
  | 0, z, b => P.terminal z b
  | r + 1, z, b => P.terminal z b ∨ ∃ o, P.enabled z o ∧
      (P.outcomes z o).Nonempty ∧ ∀ y ∈ P.outcomes z o,
        P.legal z o y ∧ P.spaceOK z o y ∧ P.cost z o y ≤ b ∧
        umWinning P r (P.next z o y) (b - P.cost z o y)

/-- A strategy is a finite tree of legal, nonempty, budgeted choices.
This inductive semantics is independent of the value recursion. -/
inductive UMCompletion {Z O Y : Type*} (P : UMFinitePlanner Z O Y) : ℕ → Z → ℕ → Prop where
  | done {r z b} : P.terminal z b → UMCompletion P r z b
  | act {r z b} (o : O) : P.enabled z o → (P.outcomes z o).Nonempty →
      (∀ y ∈ P.outcomes z o, P.legal z o y) →
      (∀ y ∈ P.outcomes z o, P.spaceOK z o y) →
      (∀ y ∈ P.outcomes z o, P.cost z o y ≤ b) →
      (∀ y ∈ P.outcomes z o, UMCompletion P r (P.next z o y) (b - P.cost z o y)) →
        UMCompletion P (r + 1) z b

theorem um_guarded_recursion_exact {Z O Y : Type*} (P : UMFinitePlanner Z O Y)
    (r : ℕ) (z : Z) (b : ℕ) : umWinning P r z b ↔ UMCompletion P r z b := by
  induction r generalizing z b with
  | zero =>
      constructor
      · exact UMCompletion.done
      · intro h
        cases h with
        | done ht => exact ht
  | succ r ih =>
      constructor
      · rintro (ht | ⟨o, he, hn, hall⟩)
        · exact UMCompletion.done ht
        · refine UMCompletion.act o he hn (fun y hy => (hall y hy).1)
            (fun y hy => (hall y hy).2.1) (fun y hy => (hall y hy).2.2.1) ?_
          intro y hy
          exact (ih _ _).mp (hall y hy).2.2.2
      · intro h
        cases h with
        | done ht => exact Or.inl ht
        | act o he hn hl hs hc hall =>
            right
            refine ⟨o, he, hn, ?_⟩
            intro y hy
            exact ⟨hl y hy, hs y hy, hc y hy, (ih _ _).mpr (hall y hy)⟩

theorem um_empty_outcomes_cannot_win {Z O Y : Type*} (P : UMFinitePlanner Z O Y)
    {r : ℕ} {z : Z} {b : ℕ} (ht : ¬ P.terminal z b)
    (h : ∀ o, P.enabled z o → P.outcomes z o = ∅) : ¬ umWinning P (r + 1) z b := by
  rintro (hterm | ⟨o, he, hn, _⟩)
  · exact ht hterm
  · rw [h o he] at hn
    exact Finset.not_nonempty_empty hn

structure UMMemoryZones where
  ctrl : ℕ
  pin : ℕ
  field : ℕ
  ghost : ℕ
  proof : ℕ
  deriving DecidableEq

def umResidentBytes (z : UMMemoryZones) : ℕ := z.ctrl + z.pin + z.field + z.ghost + z.proof

theorem um_five_zone_hard_memory (capacity used : UMMemoryZones) (maxBytes : ℕ)
    (hpartition : umResidentBytes capacity ≤ maxBytes)
    (hc : used.ctrl ≤ capacity.ctrl) (hp : used.pin ≤ capacity.pin)
    (hf : used.field ≤ capacity.field) (hg : used.ghost ≤ capacity.ghost)
    (hr : used.proof ≤ capacity.proof) : umResidentBytes used ≤ maxBytes := by
  dsimp [umResidentBytes] at *
  omega

theorem um_reserve_guard_safe {spent cost exit B : ℕ}
    (h : spent + cost + exit ≤ B) : spent + cost ≤ B ∧ spent + cost + exit ≤ B := by omega

theorem um_reserve_guard_preserved {spent cost exit B : ℕ}
    (h : spent + cost + exit ≤ B) : exit ≤ B - (spent + cost) := by omega

def umProbePlanner : UMFinitePlanner Bool Unit Bool where
  terminal := fun z _ => z = true
  enabled := fun z _ => z = false
  outcomes := fun _ _ => {true}
  next := fun _ _ y => y
  cost := fun _ _ _ => 1
  legal := fun _ _ y => y = true
  spaceOK := fun _ _ _ => (1 : ℕ) ≤ 32

theorem um_nonvacuous_completion_witness :
    umWinning umProbePlanner 1 false 1 ∧ UMCompletion umProbePlanner 1 false 1 ∧
    umResidentBytes ⟨4, 4, 6, 6, 12⟩ = 32 ∧ (0 + 1 + 1 : ℕ) ≤ 2 := by
  have hw : umWinning umProbePlanner 1 false 1 := by
    right
    refine ⟨(), rfl, by simp [umProbePlanner], ?_⟩
    intro y hy
    have he : y = true := by simpa [umProbePlanner] using hy
    subst y
    norm_num [umProbePlanner, umWinning]
  exact ⟨hw, (um_guarded_recursion_exact _ _ _ _).mp hw, rfl, by decide⟩

/-! ## Recovery on an affine belief family

The decoder in this section is an arbitrary function.  Linearity is a
conclusion about the target on the tangent space, not a decoder assumption.
The one-sided radial interior hypothesis suffices; convexity is unnecessary.
-/

def umDot {n : ℕ} (g : Fin n → ℝ) : (Fin n → ℝ) →ₗ[ℝ] ℝ where
  toFun p := ∑ i, p i * g i
  map_add' p q := by simp [add_mul, Finset.sum_add_distrib]
  map_smul' a p := by simp [Finset.mul_sum, mul_assoc]

theorem um_affine_recovery_iff {n r : ℕ}
    (B : (Fin n → ℝ) →ₗ[ℝ] (Fin r → ℝ))
    (L : Submodule ℝ (Fin n → ℝ)) (P : Set (Fin n → ℝ))
    (p₀ pstar g : Fin n → ℝ)
    (haff : ∀ p ∈ P, p - p₀ ∈ L) (hstar : pstar ∈ P)
    (hint : ∀ u ∈ L, ∃ ε : ℝ, 0 < ε ∧ pstar + ε • u ∈ P) :
    (∃ ψ : (Fin r → ℝ) → ℝ, ∀ p ∈ P, umDot g p = ψ (B p)) ↔
      ∀ u ∈ L ⊓ LinearMap.ker B, umDot g u = 0 := by
  classical
  constructor
  · rintro ⟨ψ, hψ⟩ u hu
    obtain ⟨ε, hε, hp⟩ := hint u hu.1
    have hBu : B u = 0 := hu.2
    have heq : B (pstar + ε • u) = B pstar := by simp [hBu]
    have he := hψ (pstar + ε • u) hp
    rw [heq, ← hψ pstar hstar, map_add, map_smul] at he
    have hm : ε * umDot g u = 0 := by simpa using (add_eq_left.mp he)
    exact (mul_eq_zero.mp hm).resolve_left (ne_of_gt hε)
  · intro hker
    have hf : ∀ p q : P, B p.val = B q.val → umDot g p.val = umDot g q.val := by
      intro p q he
      have hL : p.val - q.val ∈ L := by
        have hd := L.sub_mem (haff p p.property) (haff q q.property)
        simpa only [sub_sub_sub_cancel_right] using hd
      have hz := hker (p.val - q.val) ⟨hL, by simp [map_sub, he]⟩
      simpa only [map_sub, sub_eq_zero] using hz
    obtain ⟨ψ, hψ⟩ := (um_nonlinear_fiber_iff
      (fun p : P => B p.val) (fun p : P => umDot g p.val)).mpr hf
    exact ⟨ψ, fun p hp => (hψ ⟨p, hp⟩).symm⟩

/-- The finite-dimensional column-space plus orthogonal-complement criterion,
in the canonical dual representation: `B.dualMap` is the transpose and
`L.dualAnnihilator` is the dot-product orthogonal complement. -/
theorem um_affine_dual_criterion {n r : ℕ}
    (B : (Fin n → ℝ) →ₗ[ℝ] (Fin r → ℝ))
    (L : Submodule ℝ (Fin n → ℝ)) (g : Fin n → ℝ) :
    (∀ u ∈ L ⊓ LinearMap.ker B, umDot g u = 0) ↔
      umDot g ∈ LinearMap.range B.dualMap ⊔ L.dualAnnihilator := by
  rw [← Submodule.mem_dualAnnihilator, Subspace.dualAnnihilator_inf_eq,
    ← LinearMap.range_dualMap_eq_dualAnnihilator_ker, sup_comm]

theorem um_affine_arbitrary_decoder_dual_iff {n r : ℕ}
    (B : (Fin n → ℝ) →ₗ[ℝ] (Fin r → ℝ))
    (L : Submodule ℝ (Fin n → ℝ)) (P : Set (Fin n → ℝ))
    (p₀ pstar g : Fin n → ℝ)
    (haff : ∀ p ∈ P, p - p₀ ∈ L) (hstar : pstar ∈ P)
    (hint : ∀ u ∈ L, ∃ ε : ℝ, 0 < ε ∧ pstar + ε • u ∈ P) :
    (∃ ψ : (Fin r → ℝ) → ℝ, ∀ p ∈ P, umDot g p = ψ (B p)) ↔
      umDot g ∈ LinearMap.range B.dualMap ⊔ L.dualAnnihilator :=
  (um_affine_recovery_iff B L P p₀ pstar g haff hstar hint).trans
    (um_affine_dual_criterion B L g)

def umSimplexTangent (n : ℕ) : Submodule ℝ (Fin n → ℝ) :=
  LinearMap.ker (umDot (fun _ => 1))

/-- A proper, nonzero simplex tangent; the all-ones target is recoverable even
from a zero summary on the affine hyperplane of total mass one. -/
theorem um_simplex_affine_positive_witness :
    umSimplexTangent 2 ≠ ⊤ ∧ umSimplexTangent 2 ≠ ⊥ ∧
    (∃ ψ : (Fin 1 → ℝ) → ℝ,
      ∀ p : Fin 2 → ℝ, p - ![1, 0] ∈ umSimplexTangent 2 →
        umDot (fun _ => 1) p = ψ ((0 : (Fin 2 → ℝ) →ₗ[ℝ] (Fin 1 → ℝ)) p)) := by
  refine ⟨?_, ?_, ⟨fun _ => 1, ?_⟩⟩
  · intro h
    have hm : (![1, 0] : Fin 2 → ℝ) ∈ umSimplexTangent 2 := by rw [h]; trivial
    norm_num [umSimplexTangent, LinearMap.mem_ker, umDot, Fin.sum_univ_two] at hm
  · intro h
    have hm : (![1, -1] : Fin 2 → ℝ) ∈ umSimplexTangent 2 := by
      norm_num [umSimplexTangent, LinearMap.mem_ker, umDot, Fin.sum_univ_two]
    rw [h, Submodule.mem_bot] at hm
    have := congrFun hm 0
    norm_num at this
  · intro p hp
    change umDot (fun _ => 1) (p - ![1, 0]) = 0 at hp
    rw [map_sub] at hp
    norm_num [umDot, Fin.sum_univ_two] at hp ⊢
    linarith

/-! ## Conservative phase accounting and stopping-time accounting -/

/-- Separate pure overflow phases from initial/revision phases.  This is the
phase-count conclusion, with the positive charge per pure interval explicit.
It does not assume the desired competitive inequality. -/
theorem um_conservative_union_phase_bound
    {C_on Δ readOPT readUnion : ℝ} {pure revisions phases : ℕ}
    (hC : 0 ≤ C_on) (hΔ : 0 < Δ)
    (hcount : phases ≤ pure + (1 + revisions))
    (hon : readUnion ≤ C_on * (phases : ℝ))
    (hoff : (pure : ℝ) * Δ ≤ readOPT) :
    readUnion ≤ (C_on / Δ) * readOPT + C_on * (1 + (revisions : ℝ)) := by
  have hp : (pure : ℝ) ≤ readOPT / Δ := (le_div_iff₀ hΔ).mpr hoff
  have hc : (phases : ℝ) ≤ (pure : ℝ) + (1 + (revisions : ℝ)) := by
    exact_mod_cast hcount
  calc
    readUnion ≤ C_on * (phases : ℝ) := hon
    _ ≤ C_on * ((pure : ℝ) + (1 + (revisions : ℝ))) :=
      mul_le_mul_of_nonneg_left hc hC
    _ ≤ C_on * (readOPT / Δ + (1 + (revisions : ℝ))) :=
      mul_le_mul_of_nonneg_left (by linarith) hC
    _ = _ := by ring

/-- A single menu `{u}` is reloaded by the clear-on-revision algorithm while
the unchanged live atom can remain in OPT.  Revisions need not invalidate u. -/
theorem um_revision_reset_term_necessary (revisions : ℕ) :
    (revisions + 1 : ℝ) = 1 * (1 + (revisions : ℝ)) ∧
    (0 < revisions → (1 : ℝ) < revisions + 1) := by
  constructor
  · ring
  · intro h
    have : (0 : ℝ) < revisions := by exact_mod_cast h
    linarith

theorem um_finite_markov {X : Type*} [Fintype X] [DecidableEq X]
    (μ : UMFiniteLaw X) (f : X → ℝ) (hf : ∀ x, 0 ≤ f x) {a : ℝ} :
    a * umMass μ (Finset.univ.filter (fun x => a ≤ f x)) ≤ umExpected μ f := by
  classical
  have hp : ∀ x, μ.weight x * (if a ≤ f x then a else 0) ≤ μ.weight x * f x := by
    intro x
    apply mul_le_mul_of_nonneg_left _ (μ.nonneg x)
    split_ifs with h
    · exact h
    · exact hf x
  have hh := Finset.sum_le_sum (fun x (_hx : x ∈ (Finset.univ : Finset X)) => hp x)
  simpa [umMass, umExpected, Finset.sum_filter, Finset.mul_sum, mul_comm] using hh

/-- Variable-length stopping: if completion by R phases requires K outputs,
and the first R phases have expected output < 2K/3, then more than one third
of inputs need R full probe blocks. No fixed stopping length is assumed. -/
theorem um_adaptive_stopping_average {X : Type*} [Fintype X] [DecidableEq X]
    (μ : UMFiniteLaw X) (probes : X → ℕ) (issued : X → ℝ)
    {m R : ℕ} {K A : ℝ} (hK : 0 < K) (hm : 0 < m) (hR : 0 < R)
    (hi : ∀ x, 0 ≤ issued x)
    (hcomplete : ∀ x, probes x < m * R → K ≤ issued x)
    (hcapacity : umExpected μ issued ≤ R * A)
    (hsmall : (R : ℝ) * A < 2 * K / 3) :
    (m : ℝ) / 3 * R < umExpected μ (fun x => (probes x : ℝ)) := by
  classical
  let S := Finset.univ.filter (fun x => probes x < m * R)
  have hmass : K * umMass μ S < 2 * K / 3 := by
    have hmono : umMass μ S ≤ umMass μ (Finset.univ.filter (fun x => K ≤ issued x)) :=
      um_mass_mono μ (by intro x hx; simp only [S, Finset.mem_filter, Finset.mem_univ,
        true_and] at hx ⊢; exact hcomplete x hx)
    exact (mul_le_mul_of_nonneg_left hmono hK.le).trans_lt
      ((um_finite_markov μ issued hi).trans_lt (hcapacity.trans_lt hsmall))
  have hS : umMass μ S < 2 / 3 := by nlinarith
  have hp : ∀ x, (if x ∈ S then (0 : ℝ) else (m : ℝ) * R) ≤ probes x := by
    intro x
    split_ifs with hx
    · positivity
    · have hn : m * R ≤ probes x := by simpa [S, not_lt] using hx
      exact_mod_cast hn
  have hsum := Finset.sum_le_sum (fun x (_hx : x ∈ (Finset.univ : Finset X)) =>
    mul_le_mul_of_nonneg_left (hp x) (μ.nonneg x))
  have hid : (∑ x, μ.weight x * (if x ∈ S then (0 : ℝ) else (m : ℝ) * R)) =
      (m : ℝ) * R * (1 - umMass μ S) := by
    have hpoint : ∀ x, μ.weight x * (if x ∈ S then (0 : ℝ) else (m : ℝ) * R) =
        (m : ℝ) * R * μ.weight x -
          (m : ℝ) * R * (if x ∈ S then μ.weight x else 0) := by
      intro x; split_ifs <;> ring
    simp_rw [hpoint]
    rw [Finset.sum_sub_distrib, ← Finset.mul_sum, μ.total, ← Finset.mul_sum]
    simp [umMass]
    ring
  rw [hid] at hsum
  have hpos : (0 : ℝ) < (m : ℝ) * R := by positivity
  unfold umExpected
  nlinarith

/-- Exact first-moment stopping bound at an arbitrary probe cutoff.  A single
slice uses cutoff m and capacity A; r slices use cutoff m*r and capacity r*A. -/
theorem um_adaptive_stopping_first_moment {X : Type*} [Fintype X]
    (μ : UMFiniteLaw X) (probes : X → ℕ) (issued : X → ℝ)
    (cut : ℕ) {K A : ℝ} (hK : 0 < K)
    (hi : ∀ x, 0 ≤ issued x)
    (hcomplete : ∀ x, probes x < cut → K ≤ issued x)
    (hcapacity : umExpected μ issued ≤ A) :
    (cut : ℝ) * (1 - A / K) ≤ umExpected μ (fun x => (probes x : ℝ)) := by
  have hp : ∀ x, (cut : ℝ) * K ≤ K * (probes x : ℝ) + (cut : ℝ) * issued x := by
    intro x
    by_cases hx : probes x < cut
    · have hc := mul_le_mul_of_nonneg_left (hcomplete x hx) (Nat.cast_nonneg cut : (0 : ℝ) ≤ cut)
      have hn := mul_nonneg hK.le (Nat.cast_nonneg (probes x) : (0 : ℝ) ≤ probes x)
      linarith
    · have hc : (cut : ℝ) ≤ probes x := by exact_mod_cast Nat.le_of_not_gt hx
      have hn := mul_nonneg (Nat.cast_nonneg cut : (0 : ℝ) ≤ cut) (hi x)
      have hh := mul_le_mul_of_nonneg_left hc hK.le
      linarith
  have hs := Finset.sum_le_sum (fun x (_ : x ∈ (Finset.univ : Finset X)) =>
    mul_le_mul_of_nonneg_left (hp x) (μ.nonneg x))
  have he : (cut : ℝ) * K ≤ K * umExpected μ (fun x => (probes x : ℝ)) +
      (cut : ℝ) * umExpected μ issued := by
    calc
      _ = ∑ x, μ.weight x * ((cut : ℝ) * K) := by
        rw [← Finset.sum_mul, μ.total, one_mul]
      _ ≤ ∑ x, μ.weight x * (K * (probes x : ℝ) + (cut : ℝ) * issued x) := hs
      _ = _ := by
        simp only [umExpected, mul_add, Finset.sum_add_distrib, Finset.mul_sum]
        congr 1 <;> apply Finset.sum_congr rfl <;> intro x _ <;> ring
  have hc := mul_le_mul_of_nonneg_left hcapacity (Nat.cast_nonneg cut : (0 : ℝ) ≤ cut)
  have hd : A / K * K = A := div_mul_cancel₀ A (ne_of_gt hK)
  nlinarith

theorem um_adaptive_single_slice_positive {X : Type*} [Fintype X]
    (μ : UMFiniteLaw X) (probes : X → ℕ) (issued : X → ℝ)
    {m : ℕ} {K A : ℝ} (hK : 0 < K) (hm : 0 < m) (hA : A < K)
    (hi : ∀ x, 0 ≤ issued x)
    (hcomplete : ∀ x, probes x < m → K ≤ issued x)
    (hcapacity : umExpected μ issued ≤ A) :
    0 < (m : ℝ) * (1 - A / K) ∧
      (m : ℝ) * (1 - A / K) ≤ umExpected μ (fun x => (probes x : ℝ)) := by
  refine ⟨mul_pos (by exact_mod_cast hm) (sub_pos.mpr ((div_lt_one hK).mpr hA)),
    um_adaptive_stopping_first_moment μ probes issued m hK hi hcomplete hcapacity⟩

theorem um_adaptive_stopping_sharp_third {X : Type*} [Fintype X]
    (μ : UMFiniteLaw X) (probes : X → ℕ) (issued : X → ℝ)
    {m R : ℕ} {K A : ℝ} (hK : 0 < K)
    (hi : ∀ x, 0 ≤ issued x)
    (hcomplete : ∀ x, probes x < m * R → K ≤ issued x)
    (hcapacity : umExpected μ issued ≤ (R : ℝ) * A)
    (hsmall : (R : ℝ) * A ≤ (2 / 3 : ℝ) * K) :
    (m : ℝ) / 3 * R ≤ umExpected μ (fun x => (probes x : ℝ)) := by
  have hh := um_adaptive_stopping_first_moment μ probes issued (m * R) hK hi hcomplete hcapacity
  have hd : (R : ℝ) * A / K ≤ (2 / 3 : ℝ) := (div_le_iff₀ hK).mpr hsmall
  have hc := mul_le_mul_of_nonneg_left (show (1 / 3 : ℝ) ≤ 1 - R * A / K by linarith)
    (show (0 : ℝ) ≤ (m : ℝ) * R by positivity)
  rw [Nat.cast_mul] at hh
  nlinarith

noncomputable def umThreeQuarterLaw : UMFiniteLaw Bool where
  weight := fun x => if x then 1 / 4 else 3 / 4
  nonneg := by intro x; cases x <;> norm_num
  total := by norm_num [Fintype.sum_bool]

/-- The cutoff hypothesis refers to the actual certified slices available by
that cutoff.  It is the information needed to use an arbitrary number of
rounds, rather than silently assuming all future slices have already run. -/
theorem um_accept_slices_adaptive_first_moment
    {X A L : Type*} [Fintype X] [DecidableEq X]
    [Fintype L] [DecidableEq L] {K M m rounds : ℕ} (μ : UMFiniteLaw X)
    (accept : X → Fin K → A → Prop) [∀ x j a, Decidable (accept x j a)] (ρ : ℕ → ℝ)
    (slices : Fin rounds → UMAcceptFaithSlice (L := L) K M m μ Finset.univ accept ρ)
    (probes : X → ℕ) {Kabs A_cap : ℝ} (hK : 0 < Kabs)
    (hcap : umSliceCapacity K M ρ ≤ A_cap)
    (hcomplete : ∀ x, probes x < m * rounds →
      Kabs ≤ ∑ e, (umAcceptSliceCount (slices e) x : ℝ)) :
    ((m * rounds : ℕ) : ℝ) * (1 - (rounds : ℝ) * A_cap / Kabs) ≤
      umExpected μ (fun x => (probes x : ℝ)) := by
  let issued := fun x => ∑ e, (umAcceptSliceCount (slices e) x : ℝ)
  apply um_adaptive_stopping_first_moment μ probes issued (m * rounds) hK
    (fun x => Finset.sum_nonneg (fun _ _ => Nat.cast_nonneg _)) hcomplete
  calc
    umExpected μ issued = ∑ e, umExpected μ (fun x => (umAcceptSliceCount (slices e) x : ℝ)) := by
      unfold umExpected
      dsimp [issued]
      simp_rw [Finset.mul_sum]
      rw [Finset.sum_comm]
    _ ≤ ∑ _e : Fin rounds, A_cap := Finset.sum_le_sum
      (fun e _ => (um_accept_faithful_slice_expected_capacity (slices e)).trans hcap)
    _ = _ := by simp


/-! ## Global potential and explicitly generated atomic trajectories -/

structure UMPDState (U : Type*) where
  virtual : U → Bool
  offline : U → Bool
  credit : U → ℝ

def umPDZero {U : Type*} : UMPDState U := ⟨fun _ => false, fun _ => false, fun _ => 0⟩

@[ext] theorem um_pd_state_ext {U : Type*} {s t : UMPDState U}
    (hv : ∀ u, s.virtual u = t.virtual u) (ho : ∀ u, s.offline u = t.offline u)
    (hc : ∀ u, s.credit u = t.credit u) : s = t := by
  cases s
  cases t
  congr 1
  · exact funext hv
  · exact funext ho
  · exact funext hc

def umPDPotential {U : Type*} [Fintype U] (α γ : ℝ) (w : U → ℝ)
    (s : UMPDState U) : ℝ :=
  ∑ u, umPDCredit α γ (w u) (s.credit u) (s.virtual u) (s.offline u)

def umPDValid {U : Type*} (w : U → ℝ) (s : UMPDState U) : Prop :=
  ∀ u, 0 ≤ s.credit u ∧ s.credit u ≤ w u

def umPDSetAtom {U : Type*} [DecidableEq U] (s : UMPDState U)
    (u : U) (v o : Bool) (r : ℝ) : UMPDState U :=
  ⟨Function.update s.virtual u v, Function.update s.offline u o,
    Function.update s.credit u r⟩

theorem um_pd_global_nonnegative {U : Type*} [Fintype U]
    {α γ : ℝ} (hα : 0 ≤ α) (hγ : 0 ≤ γ) (w : U → ℝ)
    (s : UMPDState U) (hs : umPDValid w s) : 0 ≤ umPDPotential α γ w s :=
  Finset.sum_nonneg fun u _ =>
    um_pd_credit_nonnegative hα hγ (hs u).1 (hs u).2 _ _

theorem um_pd_global_zero {U : Type*} [Fintype U] (α γ : ℝ) (w : U → ℝ) :
    umPDPotential α γ w (umPDZero : UMPDState U) = 0 := by
  simp [umPDPotential, umPDZero, umPDCredit]

theorem um_pd_set_atom_change {U : Type*} [Fintype U] [DecidableEq U]
    (α γ : ℝ) (w : U → ℝ) (s : UMPDState U) (u : U) (v o : Bool) (r : ℝ) :
    umPDPotential α γ w (umPDSetAtom s u v o r) - umPDPotential α γ w s =
      umPDCredit α γ (w u) r v o -
        umPDCredit α γ (w u) (s.credit u) (s.virtual u) (s.offline u) := by
  rw [umPDPotential, umPDPotential, ← Finset.sum_sub_distrib]
  rw [Finset.sum_eq_single u]
  · simp [umPDSetAtom]
  · intro b _ hb
    simp [umPDSetAtom, hb]
  · simp

theorem um_pd_set_atom_valid {U : Type*} [DecidableEq U]
    {w : U → ℝ} {s : UMPDState U} (hs : umPDValid w s)
    (u : U) (v o : Bool) {r : ℝ} (hr : 0 ≤ r) (hrw : r ≤ w u) :
    umPDValid w (umPDSetAtom s u v o r) := by
  intro x
  by_cases hx : x = u
  · subst x; simpa [umPDSetAtom] using And.intro hr hrw
  · simpa [umPDSetAtom, hx] using hs x

/-- Single-atom transitions are generated by their actual state changes.
In particular no constructor assumes a potential inequality.  Batch water
filling and landlord operations remain governed by the aggregate lemmas above. -/
inductive UMPDAtomicStep {U : Type*} [DecidableEq U] (w : U → ℝ) :
    UMPDState U → UMPDState U → ℝ → ℝ → Prop where
  | offlineLoad (s : UMPDState U) (u : U) (h : s.offline u = false) :
      UMPDAtomicStep w s (umPDSetAtom s u (s.virtual u) true (s.credit u)) 0 (w u)
  | offlineEvict (s : UMPDState U) (u : U) (h : s.offline u = true) :
      UMPDAtomicStep w s (umPDSetAtom s u (s.virtual u) false (s.credit u)) 0 0
  | retract (s : UMPDState U) (u : U) :
      UMPDAtomicStep w s (umPDSetAtom s u false false 0) 0 0
  | tightInsert (s : UMPDState U) (u : U)
      (hv : s.virtual u = false) (hr : s.credit u = w u) :
      UMPDAtomicStep w s (umPDSetAtom s u true (s.offline u) (w u)) (w u) 0
  | singletonRaise (s : UMPDState U) (u : U) (d : ℝ)
      (hv : s.virtual u = false) (ho : s.offline u = true)
      (hd : 0 ≤ d) (hw : s.credit u + d ≤ w u) :
      UMPDAtomicStep w s (umPDSetAtom s u false true (s.credit u + d)) 0 0
  | zeroEvict (s : UMPDState U) (u : U)
      (hv : s.virtual u = true) (hr : s.credit u = 0) :
      UMPDAtomicStep w s (umPDSetAtom s u false (s.offline u) 0) 0 0

theorem um_pd_atomic_step_valid {U : Type*} [DecidableEq U]
    {w : U → ℝ} (hw : ∀ u, 0 ≤ w u) {s t : UMPDState U} {a o : ℝ}
    (hs : umPDValid w s) (h : UMPDAtomicStep w s t a o) : umPDValid w t := by
  cases h with
  | offlineLoad u _ => exact um_pd_set_atom_valid hs u _ _ (hs u).1 (hs u).2
  | offlineEvict u _ => exact um_pd_set_atom_valid hs u _ _ (hs u).1 (hs u).2
  | retract u => exact um_pd_set_atom_valid hs u _ _ le_rfl (hw u)
  | tightInsert u _ _ => exact um_pd_set_atom_valid hs u _ _ (hw u) le_rfl
  | singletonRaise u d _ _ hd hr =>
      exact um_pd_set_atom_valid hs u _ _ (add_nonneg (hs u).1 hd) hr
  | zeroEvict u _ _ => exact um_pd_set_atom_valid hs u _ _ le_rfl (hw u)

theorem um_pd_atomic_step_accounting {U : Type*} [Fintype U] [DecidableEq U]
    {α γ : ℝ} (hα : 0 ≤ α) (hγ : 0 ≤ γ) (hcoeff : α + 1 ≤ γ)
    {w : U → ℝ} {s t : UMPDState U} {a o : ℝ}
    (hs : umPDValid w s) (h : UMPDAtomicStep w s t a o) :
    a + umPDPotential α γ w t - umPDPotential α γ w s ≤ γ * o := by
  cases h with
  | offlineLoad u ho =>
      rename_i s
      have hh := um_pd_offline_load (α := α) (w := w u) hγ (hs u).1 (s.virtual u)
      rw [← ho, ← um_pd_set_atom_change α γ w s u] at hh
      simpa using hh
  | offlineEvict u ho =>
      rename_i s
      have hh := um_pd_offline_evict (α := α) hγ (hs u).2 (s.virtual u)
      rw [← ho, ← um_pd_set_atom_change α γ w s u] at hh
      simpa using hh
  | retract u =>
      rename_i s
      have hh := um_pd_retract hα hγ (hs u).1 (hs u).2 (s.virtual u) (s.offline u)
      rw [← um_pd_set_atom_change α γ w s u] at hh
      simpa using hh
  | tightInsert u hv hr =>
      rename_i s
      have hh := um_pd_tight_insertion α γ (w u) (s.offline u)
      have he := um_pd_set_atom_change α γ w s u true (s.offline u) (w u)
      rw [hv, hr] at he
      linarith
  | singletonRaise u d hv ho hd _hbound =>
      rename_i s
      have he := um_pd_set_atom_change α γ w s u false true (s.credit u + d)
      rw [hv, ho, um_pd_raise_atom] at he
      simp only [ite_true] at he
      have hh := mul_nonpos_of_nonpos_of_nonneg (sub_nonpos.mpr hcoeff) hd
      nlinarith
  | zeroEvict u hv hr =>
      rename_i s
      have he := um_pd_set_atom_change α γ w s u false (s.offline u) 0
      rw [hv, hr] at he
      cases ho : s.offline u <;> simp [umPDCredit, ho] at he <;> linarith

inductive UMPDRun {U : Type*} [DecidableEq U] (w : U → ℝ) :
    UMPDState U → UMPDState U → ℝ → ℝ → Prop where
  | nil (s : UMPDState U) : UMPDRun w s s 0 0
  | cons {s t v : UMPDState U} {a o A O : ℝ} :
      UMPDAtomicStep w s t a o → UMPDRun w t v A O → UMPDRun w s v (a + A) (o + O)

theorem um_pd_run_accounting {U : Type*} [Fintype U] [DecidableEq U]
    {α γ : ℝ} (hα : 0 ≤ α) (hγ : 0 ≤ γ) (hcoeff : α + 1 ≤ γ)
    {w : U → ℝ} (hw : ∀ u, 0 ≤ w u)
    {s t : UMPDState U} {A O : ℝ} (hs : umPDValid w s) (run : UMPDRun w s t A O) :
    umPDValid w t ∧ A + umPDPotential α γ w t - umPDPotential α γ w s ≤ γ * O := by
  induction run with
  | nil => exact ⟨hs, by simp⟩
  | @cons s t v a o A O step _ ih =>
      have ht := um_pd_atomic_step_valid hw hs step
      obtain ⟨hv, htail⟩ := ih ht
      have hhead := um_pd_atomic_step_accounting hα hγ hcoeff hs step
      exact ⟨hv, by nlinarith⟩

theorem um_pd_empty_start_competitive {U : Type*} [Fintype U] [DecidableEq U]
    {m opt on : ℝ} (hm : 1 ≤ m) (ho : 0 < opt) (hon : m * opt < on)
    {w : U → ℝ} (hw : ∀ u, 0 ≤ w u)
    {s : UMPDState U} {A O : ℝ} (run : UMPDRun w umPDZero s A O) :
    umPDValid w s ∧ 0 ≤ umPDPotential (umPDAlpha m opt on) (umPDGamma m opt on) w s ∧
      A ≤ umPDGamma m opt on * O := by
  obtain ⟨hα, hγ, hcoeff, _⟩ := um_pd_coefficients (by linarith) ho hon
  have hc : umPDAlpha m opt on + 1 ≤ umPDGamma m opt on := by
    rw [← hcoeff]
    nlinarith
  have hz : umPDValid w (umPDZero : UMPDState U) := fun u => ⟨le_rfl, hw u⟩
  obtain ⟨hs, ha⟩ := um_pd_run_accounting hα.le hγ.le hc hw hz run
  have hp := um_pd_global_nonnegative hα.le hγ.le w s hs
  rw [um_pd_global_zero] at ha
  exact ⟨hs, hp, by linarith⟩

/-- The exact physical sync formula from the manuscript, including arbitrary
eviction and load prefixes. Logical states may overflow before this boundary. -/
theorem um_virtual_pending_physical_sync {U : Type*} [DecidableEq U]
    (b w : U → ℝ) (hb : ∀ u, 0 ≤ b u) (hw : ∀ u, 0 ≤ w u)
    (C V tight : Finset U) {cap : ℝ}
    (hC : umVolume b C ≤ cap) (hV : umVolume b V ≤ cap) (hnew : V \ C ⊆ tight) :
    (C \ (C \ V)) ∪ (V \ C) = V ∧
    (∀ E ⊆ C \ V, umVolume b (C \ E) ≤ cap) ∧
    (∀ L ⊆ V \ C, umVolume b ((C ∩ V) ∪ L) ≤ cap) ∧
    umVolume w (V \ C) ≤ umVolume w tight := by
  obtain ⟨he, hl, heq⟩ := um_evict_before_read_hard_peak hb C V hC hV
  refine ⟨?_, he, hl, um_actual_read_le_virtual hw C V tight hnew⟩
  have hid : C \ (C \ V) = C ∩ V := by ext u; simp
  rw [hid, heq]

/-! ## Exponential slice capacities and adaptive stopping -/

theorem um_geometric_tail_bound {q : ℝ} (hq : 0 ≤ q) (hq1 : q < 1) (n : ℕ) :
    (∑ j ∈ Finset.range n, q ^ (j + 1)) ≤ q / (1 - q) := by
  have hid : (1 - q) * (∑ j ∈ Finset.range n, q ^ (j + 1)) = q - q ^ (n + 1) := by
    induction n with
    | zero => simp
    | succ n ih => rw [Finset.sum_range_succ, mul_add, ih, pow_succ]; ring
  apply (le_div_iff₀ (sub_pos.mpr hq1)).mpr
  have hp := pow_nonneg hq (n + 1)
  nlinarith

/-- A prefix exponential estimate alone says nothing about `ρ` after kmax.
This finite counterexample explains the explicit tail premise below. -/
theorem um_exponential_prefix_insufficient :
    umSliceCapacity 5 0 (fun k => if k ≤ 1 then 1 / 2 else 1) = 9 / 2 ∧
    (1 + 1 / ((2 : ℝ) - 1) + (5 - 1) * (1 / 2)) < 9 / 2 := by
  norm_num [umSliceCapacity, Finset.sum_range_succ]

theorem um_slice_geometric_capacity {K M kmax N : ℕ} (ρ : ℕ → ℝ) {q : ℝ}
    (hq : 0 ≤ q) (hq1 : q < 1) (hNK : N ≤ kmax) (hkK : kmax ≤ K)
    (hstart : (2 ^ M : ℕ) * q ^ N ≤ (1 : ℝ))
    (hprefix : ∀ k, 1 ≤ k → k ≤ kmax → ρ k ≤ q ^ k)
    (htail : ∀ k, kmax < k → k ≤ K → ρ k ≤ q ^ kmax) :
    umSliceCapacity K M ρ ≤ N + q / (1 - q) +
      (K - kmax : ℕ) * ((2 ^ M : ℕ) * q ^ kmax) := by
  have hNK' : N + (kmax - N) = kmax := Nat.add_sub_of_le hNK
  have hkK' : kmax + (K - kmax) = K := Nat.add_sub_of_le hkK
  have hp : ∑ k ∈ Finset.range N, min 1 ((2 ^ M : ℕ) * ρ (k + 1)) ≤ (N : ℝ) := by
    calc
      _ ≤ ∑ _k ∈ Finset.range N, (1 : ℝ) := Finset.sum_le_sum fun _ _ => min_le_left _ _
      _ = _ := by simp
  have hm : ∑ j ∈ Finset.range (kmax - N),
      min 1 ((2 ^ M : ℕ) * ρ (N + j + 1)) ≤ q / (1 - q) := by
    apply le_trans (Finset.sum_le_sum ?_) (um_geometric_tail_bound hq hq1 _)
    intro j hj
    have hjk : N + j + 1 ≤ kmax := by simp only [Finset.mem_range] at hj; omega
    calc
      _ ≤ (2 ^ M : ℕ) * ρ (N + j + 1) := min_le_right _ _
      _ ≤ (2 ^ M : ℕ) * q ^ (N + j + 1) :=
        mul_le_mul_of_nonneg_left (hprefix _ (by omega) hjk) (Nat.cast_nonneg _)
      _ = ((2 ^ M : ℕ) * q ^ N) * q ^ (j + 1) := by rw [show N + j + 1 = N + (j + 1) by omega, pow_add]; ring
      _ ≤ 1 * q ^ (j + 1) := mul_le_mul_of_nonneg_right hstart (pow_nonneg hq _)
      _ = _ := one_mul _
  have ht : ∑ j ∈ Finset.range (K - kmax),
      min 1 ((2 ^ M : ℕ) * ρ (kmax + j + 1)) ≤
      (K - kmax : ℕ) * ((2 ^ M : ℕ) * q ^ kmax) := by
    calc
      _ ≤ ∑ _j ∈ Finset.range (K - kmax), ((2 ^ M : ℕ) * q ^ kmax) := by
        apply Finset.sum_le_sum
        intro j hj
        have hjK : kmax + j + 1 ≤ K := by simp only [Finset.mem_range] at hj; omega
        exact (min_le_right _ _).trans (mul_le_mul_of_nonneg_left
          (htail _ (by omega) hjK) (Nat.cast_nonneg _))
      _ = _ := by simp
  calc
    umSliceCapacity K M ρ =
        (∑ k ∈ Finset.range N, min 1 ((2 ^ M : ℕ) * ρ (k + 1))) +
        (∑ j ∈ Finset.range (kmax - N), min 1 ((2 ^ M : ℕ) * ρ (N + j + 1))) +
        (∑ j ∈ Finset.range (K - kmax), min 1 ((2 ^ M : ℕ) * ρ (kmax + j + 1))) := by
      unfold umSliceCapacity
      conv_lhs =>
        rw [← hkK', Finset.sum_range_add]
        lhs
        rw [← hNK', Finset.sum_range_add]
    _ ≤ _ := add_le_add (add_le_add hp hm) ht

noncomputable def umClampedPhases (K A : ℝ) : ℕ := max 1 ⌊K / (2 * A)⌋₊

theorem um_accept_slice_geometric_capacity
    {X A L : Type*} [Fintype X] [DecidableEq X]
    [Fintype L] [DecidableEq L] {K M m kmax N : ℕ} {μ : UMFiniteLaw X}
    {G : Finset X} {accept : X → Fin K → A → Prop}
    [∀ x j a, Decidable (accept x j a)] (ρ : ℕ → ℝ)
    (S : UMAcceptFaithSlice (L := L) K M m μ G accept ρ) {q : ℝ}
    (hq : 0 ≤ q) (hq1 : q < 1) (hNK : N ≤ kmax) (hkK : kmax ≤ K)
    (hstart : (2 ^ M : ℕ) * q ^ N ≤ (1 : ℝ))
    (hprefix : ∀ k, 1 ≤ k → k ≤ kmax → ρ k ≤ q ^ k)
    (htail : ∀ k, kmax < k → k ≤ K → ρ k ≤ q ^ kmax) :
    umExpected μ (fun x => (umAcceptSliceCount S x : ℝ)) ≤ N + q / (1 - q) +
      (K - kmax : ℕ) * ((2 ^ M : ℕ) * q ^ kmax) :=
  (um_accept_faithful_slice_expected_capacity S).trans
    (um_slice_geometric_capacity ρ hq hq1 hNK hkK hstart hprefix htail)

theorem um_clamped_markov_factor {K A : ℝ} (hK : 0 < K) (hA : 0 < A) :
    1 - A / K ≤ (umClampedPhases K A : ℝ) * (1 - (umClampedPhases K A : ℝ) * A / K) := by
  by_cases hf : ⌊K / (2 * A)⌋₊ ≤ 1
  · simp [umClampedPhases, max_eq_left hf]
  · have hf1 : 1 ≤ ⌊K / (2 * A)⌋₊ := by omega
    simp only [umClampedPhases, max_eq_right hf1]
    let r : ℝ := ⌊K / (2 * A)⌋₊
    have hr : 1 ≤ r := by
      dsimp only [r]
      exact_mod_cast hf1
    have hfloor := Nat.floor_le (show 0 ≤ K / (2 * A) by positivity)
    have hRA : r * (2 * A) ≤ K := (le_div_iff₀ (show 0 < 2 * A by positivity)).mp hfloor
    have hA_le : A ≤ r * A := by nlinarith
    have hgap : 0 ≤ (r - 1) * (K - (r + 1) * A) :=
      mul_nonneg (by linarith) (by nlinarith)
    change 1 - A / K ≤ r * (1 - r * A / K)
    apply (mul_le_mul_iff_of_pos_right hK).mp
    have hleft : (1 - A / K) * K = K - A := by
      field_simp [ne_of_gt hK]
    have hright : (r * (1 - r * A / K)) * K = r * K - r * r * A := by
      field_simp [ne_of_gt hK]
    rw [hleft, hright]
    nlinarith

/-- General A<K stopping on the manuscript's clamped number of rounds, using
the same cumulative-capacity and completion hypotheses as the multi-round
bound. No additional one-slice completion premise is required. -/
theorem um_clamped_stopping_first_moment {X : Type*} [Fintype X]
    (μ : UMFiniteLaw X) (probes : X → ℕ) (issued : X → ℝ)
    {m : ℕ} {K A : ℝ} (hK : 0 < K) (hA : 0 < A) (hm : 0 < m) (hsmall : A < K)
    (hi : ∀ x, 0 ≤ issued x)
    (hcomplete : ∀ x, probes x < m * umClampedPhases K A → K ≤ issued x)
    (hcapacity : umExpected μ issued ≤ (umClampedPhases K A : ℝ) * A) :
    0 < (m : ℝ) * (1 - A / K) ∧
      (m : ℝ) * (1 - A / K) ≤ umExpected μ (fun x => (probes x : ℝ)) := by
  refine ⟨mul_pos (by exact_mod_cast hm) (sub_pos.mpr ((div_lt_one hK).mpr hsmall)), ?_⟩
  have hbound := um_adaptive_stopping_first_moment μ probes issued (m * umClampedPhases K A)
    hK hi hcomplete hcapacity
  have hfactor := mul_le_mul_of_nonneg_left (um_clamped_markov_factor hK hA)
    (Nat.cast_nonneg m : (0 : ℝ) ≤ m)
  rw [Nat.cast_mul] at hbound
  nlinarith

theorem um_clamped_phase_capacity {K A : ℝ} (hK : 0 < K) (hA : 0 < A)
    (hsmall : A < K / 3) :
    0 < umClampedPhases K A ∧ (umClampedPhases K A : ℝ) * A < 2 * K / 3 := by
  constructor
  · exact lt_of_lt_of_le (by omega : 0 < 1) (le_max_left _ _)
  · by_cases hf : ⌊K / (2 * A)⌋₊ ≤ 1
    · rw [umClampedPhases, max_eq_left hf]
      norm_num
      linarith
    · have hf' : 1 ≤ ⌊K / (2 * A)⌋₊ := by omega
      rw [umClampedPhases, max_eq_right hf']
      have hfloor := Nat.floor_le (show 0 ≤ K / (2 * A) by positivity)
      have hh := (le_div_iff₀ (show 0 < 2 * A by positivity)).mp hfloor
      nlinarith

theorem um_clamped_stopping_lower_bound {X : Type*} [Fintype X] [DecidableEq X]
    (μ : UMFiniteLaw X) (probes : X → ℕ) (issued : X → ℝ)
    {m : ℕ} {K A : ℝ} (hK : 0 < K) (hA : 0 < A) (hm : 0 < m)
    (hsmall : A < K / 3) (hi : ∀ x, 0 ≤ issued x)
    (hcomplete : ∀ x, probes x < m * umClampedPhases K A → K ≤ issued x)
    (hcapacity : umExpected μ issued ≤ umClampedPhases K A * A) :
    (m : ℝ) / 3 * umClampedPhases K A < umExpected μ (fun x => (probes x : ℝ)) := by
  obtain ⟨hR, hRA⟩ := um_clamped_phase_capacity hK hA hsmall
  exact um_adaptive_stopping_average μ probes issued hK hm hR hi hcomplete hcapacity hRA

theorem um_clamped_one_round_markov_obstruction (m : ℕ) (hm : 0 < m) :
    umClampedPhases 4 3 = 1 ∧
    umExpected umThreeQuarterLaw (fun x => if x then (0 : ℝ) else 4) = 3 ∧
    (∀ x : Bool, (if x then m else 0) < m → (4 : ℝ) ≤ if x then 0 else 4) ∧
    umExpected umThreeQuarterLaw (fun x => ((if x then m else 0 : ℕ) : ℝ)) = (m : ℝ) / 4 ∧
    (m : ℝ) / 4 < (m : ℝ) / 3 := by
  have hm' : (0 : ℝ) < m := by exact_mod_cast hm
  refine ⟨?_, ?_, ?_, ?_, by linarith⟩
  · norm_num [umClampedPhases]
  · norm_num [umExpected, umThreeQuarterLaw, Fintype.sum_bool]
  · intro x; cases x <;> simp
  · simp [umExpected, umThreeQuarterLaw]
    ring

/-! ## Open-world epistemic predicates

Logical inclusion, executable falsifying observations, a common safe action,
and observational identification have different quantified objects.  None of
these definitions uses a posterior over the planning catalogue as world truth.
-/

structure UMEpistemicProblem (W O A : Type*) where
  compatible : Set W
  claim : Set W
  catalogue : Set W
  observe : W → O
  wins : A → W → Prop

def umVerifiable {W O A : Type*} (E : UMEpistemicProblem W O A) : Prop :=
  E.compatible.Nonempty ∧ E.compatible ⊆ E.claim

def umFalsifiable {W O A : Type*} (E : UMEpistemicProblem W O A) : Prop :=
  ∃ w ∈ E.compatible, ∀ v ∈ E.catalogue, E.observe w ≠ E.observe v

def umActionable {W O A : Type*} (E : UMEpistemicProblem W O A) : Prop :=
  E.compatible.Nonempty ∧ ∃ a, ∀ w ∈ E.compatible, E.wins a w

def umIdentifiable {W O A : Type*} (E : UMEpistemicProblem W O A) : Prop :=
  E.compatible.Nonempty ∧ Set.InjOn E.observe E.compatible

def umEpistemicSeparationProblem (kind : Fin 4) :
    UMEpistemicProblem (Bool × Bool) Bool Unit where
  compatible := Set.univ
  claim := if kind = 0 then Set.univ else ∅
  catalogue := if kind = 1 then {w | w.1 = false} else Set.univ
  observe := if kind = 1 then Prod.fst else if kind = 3 then
    fun w => w.1 else fun _ => false
  wins := fun _ _ => kind = 2

/-- Identification uses a one-bit world here; the other three examples use a
two-bit world, so the first-coordinate experiment is genuinely nonidentifying. -/
def umIdentificationProblem : UMEpistemicProblem Bool Bool Unit where
  compatible := Set.univ
  claim := ∅
  catalogue := Set.univ
  observe := id
  wins := fun _ _ => False

theorem um_epistemic_verification_only :
    umVerifiable (umEpistemicSeparationProblem 0) ∧
    ¬ umFalsifiable (umEpistemicSeparationProblem 0) ∧
    ¬ umActionable (umEpistemicSeparationProblem 0) ∧
    ¬ umIdentifiable (umEpistemicSeparationProblem 0) := by
  simp [umVerifiable, umFalsifiable, umActionable, umIdentifiable,
    umEpistemicSeparationProblem, Set.Nonempty, Set.InjOn]

theorem um_epistemic_falsification_only :
    ¬ umVerifiable (umEpistemicSeparationProblem 1) ∧
    umFalsifiable (umEpistemicSeparationProblem 1) ∧
    ¬ umActionable (umEpistemicSeparationProblem 1) ∧
    ¬ umIdentifiable (umEpistemicSeparationProblem 1) := by
  simp [umVerifiable, umFalsifiable, umActionable, umIdentifiable,
    umEpistemicSeparationProblem, Set.Nonempty, Set.subset_def, Set.InjOn]

theorem um_epistemic_action_only :
    ¬ umVerifiable (umEpistemicSeparationProblem 2) ∧
    ¬ umFalsifiable (umEpistemicSeparationProblem 2) ∧
    umActionable (umEpistemicSeparationProblem 2) ∧
    ¬ umIdentifiable (umEpistemicSeparationProblem 2) := by
  simp [umVerifiable, umFalsifiable, umActionable, umIdentifiable,
    umEpistemicSeparationProblem, Set.Nonempty, Set.subset_def, Set.InjOn]

theorem um_epistemic_identification_only :
    ¬ umVerifiable umIdentificationProblem ∧ ¬ umFalsifiable umIdentificationProblem ∧
    ¬ umActionable umIdentificationProblem ∧ umIdentifiable umIdentificationProblem := by
  simp only [umVerifiable, umFalsifiable, umActionable, umIdentifiable, umIdentificationProblem,
    Set.Nonempty, Set.subset_def, Set.InjOn]
  decide

/-- The `x=5` certificate uses the actual compatible worlds even when every
catalogue mechanism predicts an even value. -/
theorem um_open_world_source_five :
    ({5} : Set ℕ).Nonempty ∧ ({5} : Set ℕ) ⊆ {x | x = 5} ∧
    Disjoint ({5} : Set ℕ) {x | Even x} := by
  refine ⟨⟨5, by simp⟩, by simp, ?_⟩
  rw [Set.disjoint_left]
  intro x hx he
  have hx' : x = 5 := by simpa using hx
  subst x
  norm_num at he

/-! ## Bounded-increment exponential moments and finite-family detection -/

open MeasureTheory ProbabilityTheory

/-- Hoeffding's range-width constant is c²/8, including negative λ. -/
theorem um_bounded_range_exponential_moment {Ω : Type*} [MeasurableSpace Ω]
    (μ : Measure Ω) [IsProbabilityMeasure μ] (X : Ω → ℝ) {a b lam : ℝ}
    (hX : AEMeasurable X μ) (hb : ∀ᵐ ω ∂μ, X ω ∈ Set.Icc a b)
    (hmean : ∫ ω, X ω ∂μ = 0) :
    (∫ ω, Real.exp (-lam * X ω) ∂μ) ≤ Real.exp (lam ^ 2 * (b - a) ^ 2 / 8) := by
  have hh := (hasSubgaussianMGF_of_mem_Icc_of_integral_eq_zero hX hb hmean).mgf_le (-lam)
  have hnorm : (‖b - a‖₊ : ℝ) = |b - a| := rfl
  simp only [mgf, NNReal.coe_pow, NNReal.coe_div, NNReal.coe_ofNat, hnorm,
    div_pow, sq_abs, neg_sq] at hh
  convert hh using 1
  congr 1
  ring

/-- The MGF is derived from bounded conditional mean-zero increments.  The
conditional mean is stated against the canonical conditional probability
kernel, so it also covers dependent and adaptively chosen increments. -/
theorem um_conditional_bounded_subgaussian {Ω : Type*} (m : MeasurableSpace Ω)
    {mΩ : MeasurableSpace Ω}
    [StandardBorelSpace Ω] (μ : Measure Ω) [IsProbabilityMeasure μ]
    (hm : m ≤ mΩ) (X : Ω → ℝ) {a b : ℝ}
    (hX : Measurable X) (hb : ∀ ω, X ω ∈ Set.Icc a b)
    (hmean : ∀ᵐ v ∂(μ.trim hm), ∫ ω, X ω ∂(condExpKernel μ m v) = 0) :
    HasCondSubgaussianMGF m hm X ((‖b - a‖₊ / 2) ^ 2) μ := by
  constructor
  · intro t
    rw [condExpKernel_comp_trim]
    exact integrable_exp_mul_of_mem_Icc hX.aemeasurable (Filter.Eventually.of_forall hb)
  · filter_upwards [hmean] with v hv
    exact (hasSubgaussianMGF_of_mem_Icc_of_integral_eq_zero hX.aemeasurable
      (Filter.Eventually.of_forall hb) hv).mgf_le

theorem um_adapted_sum_exponential_moment {Ω : Type*} {mΩ : MeasurableSpace Ω}
    [StandardBorelSpace Ω] (μ : Measure Ω) [IsProbabilityMeasure μ]
    (ℱ : Filtration ℕ mΩ) (D : ℕ → Ω → ℝ) (c : ℕ → NNReal)
    (hadapt : StronglyAdapted ℱ D) (hzero : HasSubgaussianMGF (D 0) (c 0) μ)
    (n : ℕ) (hcond : ∀ i < n - 1,
      HasCondSubgaussianMGF (ℱ i) (ℱ.le i) (D (i + 1)) (c (i + 1)) μ) (lam : ℝ) :
    (∫ ω, Real.exp (-lam * ∑ i ∈ Finset.range n, D i ω) ∂μ) ≤
      Real.exp ((∑ i ∈ Finset.range n, (c i : ℝ)) * lam ^ 2 / 2) := by
  have hh := (HasSubgaussianMGF.sum_of_hasCondSubgaussianMGF
    hadapt hzero n hcond).mgf_le (-lam)
  simpa only [mgf, NNReal.coe_sum, neg_sq] using hh

/-- Before substituting the square-root threshold, this form makes both the
Markov exponential tail and the finite-family union factor explicit. -/
theorem um_finite_family_detection_tail {Ω : Type*} [MeasurableSpace Ω]
    (μ : Measure Ω) [IsProbabilityMeasure μ] {J : ℕ}
    (S lower : Fin J → Ω → ℝ) (v : NNReal) {drift error x : ℝ}
    (hx : 0 ≤ x) (hsub : ∀ j, HasSubgaussianMGF (fun ω => -S j ω) v μ)
    (hbound : ∀ j ω, drift + S j ω - error ≤ lower j ω) :
    μ.real {ω | ∃ j, lower j ω < drift - x - error} ≤
      J * Real.exp (-x ^ 2 / (2 * (v : ℝ))) := by
  have hinc : {ω | ∃ j, lower j ω < drift - x - error} ⊆
      ⋃ j : Fin J, {ω | x ≤ -S j ω} := by
    rintro ω ⟨j, hj⟩
    exact Set.mem_iUnion.mpr ⟨j, by have := hbound j ω; dsimp; linarith⟩
  calc
    _ ≤ μ.real (⋃ j : Fin J, {ω | x ≤ -S j ω}) := measureReal_mono hinc
    _ ≤ ∑ j : Fin J, μ.real {ω | x ≤ -S j ω} := measureReal_iUnion_fintype_le _
    _ ≤ ∑ _j : Fin J, Real.exp (-x ^ 2 / (2 * (v : ℝ))) :=
      Finset.sum_le_sum fun j _ => (hsub j).measure_ge_le hx
    _ = _ := by simp

noncomputable def umGammaRemainder (K M kmax : ℕ) (γ : ℝ) : ℝ :=
  1 + 1 / ((2 : ℝ) ^ γ - 1) +
    (K - kmax : ℕ) * (2 : ℝ) ^ ((M : ℝ) - γ * kmax)

/-- The success concentration rate is nonincreasing by its supremum
definition.  For an arbitrary supplied upper envelope, that fact must be
stated; otherwise `um_exponential_prefix_insufficient` applies. -/
theorem um_gamma_exponential_capacity {K M kmax : ℕ} (ρ : ℕ → ℝ) {γ : ℝ}
    (hγ : 0 < γ) (hmax : kmax ≤ K) (hM : (M : ℝ) < γ * kmax)
    (hmono : Antitone ρ)
    (hrate : ∀ k, 1 ≤ k → k ≤ kmax → ρ k ≤ (2 : ℝ) ^ (-(γ * k))) :
    umSliceCapacity K M ρ ≤ (M : ℝ) / γ + umGammaRemainder K M kmax γ := by
  let q : ℝ := (2 : ℝ) ^ (-γ)
  let N : ℕ := ⌈(M : ℝ) / γ⌉₊
  have hq : 0 < q := Real.rpow_pos_of_pos (by norm_num) _
  have hq1 : q < 1 := Real.rpow_lt_one_of_one_lt_of_neg (by norm_num) (by linarith)
  have hN : (M : ℝ) / γ ≤ N := Nat.le_ceil _
  have hNbound : (N : ℝ) ≤ (M : ℝ) / γ + 1 :=
    (Nat.ceil_lt_add_one (show 0 ≤ (M : ℝ) / γ by positivity)).le
  have hNK : N ≤ kmax := Nat.ceil_le.mpr ((div_le_iff₀ hγ).mpr (by nlinarith))
  have hkpos : 1 ≤ kmax := by
    by_contra hh
    have hk : kmax = 0 := by omega
    simp only [hk, Nat.cast_zero, mul_zero] at hM
    exact (Nat.cast_nonneg M).not_gt hM
  have hpow (k : ℕ) : q ^ k = (2 : ℝ) ^ (-(γ * k)) := by
    dsimp [q]
    rw [← Real.rpow_natCast, ← Real.rpow_mul (by norm_num)]
    congr 1
    ring
  have hprod (k : ℕ) : (2 ^ M : ℕ) * q ^ k = (2 : ℝ) ^ ((M : ℝ) - γ * k) := by
    simp only [Nat.cast_pow, Nat.cast_ofNat]
    rw [← Real.rpow_natCast, hpow, ← Real.rpow_add (by norm_num)]
    congr 1
  have hstart : (2 ^ M : ℕ) * q ^ N ≤ (1 : ℝ) := by
    rw [hprod]
    have hh := (div_le_iff₀ hγ).mp hN
    calc
      _ ≤ (2 : ℝ) ^ (0 : ℝ) :=
        Real.rpow_le_rpow_of_exponent_le (by norm_num) (by nlinarith)
      _ = 1 := Real.rpow_zero _
  have hp : ∀ k, 1 ≤ k → k ≤ kmax → ρ k ≤ q ^ k := by
    intro k hk hk'
    rw [hpow]
    exact hrate k hk hk'
  have ht : ∀ k, kmax < k → k ≤ K → ρ k ≤ q ^ kmax := by
    intro k hk _
    exact (hmono hk.le).trans (hp kmax hkpos le_rfl)
  have hgeom := um_slice_geometric_capacity ρ hq.le hq1 hNK hmax hstart hp ht
  have hratio : q / (1 - q) = 1 / ((2 : ℝ) ^ γ - 1) := by
    have htpos := Real.one_lt_rpow (show (1 : ℝ) < 2 by norm_num) hγ
    dsimp [q]
    rw [Real.rpow_neg (by norm_num)]
    field_simp
  rw [hratio, hprod] at hgeom
  unfold umGammaRemainder
  linarith

theorem um_gamma_worst_case_probe_bound
    {X A L : Type*} [Fintype X] [DecidableEq X] [DecidableEq A]
    [Fintype L] [DecidableEq L] {K M m kmax : ℕ}
    {μ : UMFiniteLaw X} {G : Finset X} {target : X → Fin K → A} {ρ : ℕ → ℝ}
    (P Kabs : ℕ) (δ γ : ℝ)
    (slices : Fin (P / m + 1) → UMFaithSlice (L := L) K M m μ G target ρ)
    (hsuccess : 1 - δ ≤ umMass μ G)
    (hcomplete : ∀ x ∈ G, Kabs ≤ ∑ e, umSliceCount (slices e) x)
    (hγ : 0 < γ) (hmax : kmax ≤ K) (hM : (M : ℝ) < γ * kmax)
    (hmono : Antitone ρ)
    (hrate : ∀ k, 1 ≤ k → k ≤ kmax → ρ k ≤ (2 : ℝ) ^ (-(γ * k))) :
    (1 - δ) * Kabs ≤ (P / m + 1 : ℕ) *
      ((M : ℝ) / γ + umGammaRemainder K M kmax γ) :=
  (um_simultaneous_success_slice_bound P Kabs δ slices hsuccess hcomplete).trans
    (mul_le_mul_of_nonneg_left (um_gamma_exponential_capacity ρ hγ hmax hM hmono hrate)
      (Nat.cast_nonneg _))

theorem um_detection_eq_8_4c {Ω : Type*} [MeasurableSpace Ω]
    (μ : Measure Ω) [IsProbabilityMeasure μ] {J n : ℕ}
    (S lower : Fin J → Ω → ℝ) {b η κ regret error : ℝ}
    (hJ : 0 < J) (hn : 0 < n) (hb : 0 < b) (hη : 0 < η) (hηJ : η ≤ J)
    (hsub : ∀ j, HasSubgaussianMGF (fun ω => -S j ω)
      ⟨(n : ℝ) * b ^ 2, by positivity⟩ μ)
    (hbound : ∀ j ω, (n : ℝ) * κ - regret + S j ω - error ≤ lower j ω)
    (hmeasure : ∀ j, Measurable (lower j)) :
    1 - η ≤ μ.real {ω | ∀ j, (n : ℝ) * κ - regret -
      b * Real.sqrt (2 * n * Real.log ((J : ℝ) / η)) - error ≤ lower j ω} := by
  have hJr : (0 : ℝ) < J := by exact_mod_cast hJ
  have hnr : (0 : ℝ) < n := by exact_mod_cast hn
  have hratio : 0 < (J : ℝ) / η := div_pos hJr hη
  have hlog : 0 ≤ Real.log ((J : ℝ) / η) :=
    Real.log_nonneg ((one_le_div hη).mpr hηJ)
  let x := b * Real.sqrt (2 * n * Real.log ((J : ℝ) / η))
  have hx : 0 ≤ x := mul_nonneg hb.le (Real.sqrt_nonneg _)
  have hsquare : x ^ 2 = 2 * ((n : ℝ) * b ^ 2) * Real.log ((J : ℝ) / η) := by
    dsimp [x]
    rw [mul_pow, Real.sq_sqrt (by positivity)]
    ring
  have hexponent : -x ^ 2 / (2 * ((n : ℝ) * b ^ 2)) = -Real.log ((J : ℝ) / η) := by
    rw [hsquare]
    field_simp
  have htail := um_finite_family_detection_tail μ S lower
    ⟨(n : ℝ) * b ^ 2, by positivity⟩ hx hsub hbound
  change μ.real {ω | ∃ j, lower j ω < (n : ℝ) * κ - regret - x - error} ≤
    J * Real.exp (-x ^ 2 / (2 * ((n : ℝ) * b ^ 2))) at htail
  rw [hexponent, Real.exp_neg, Real.exp_log hratio] at htail
  have hfactor : (J : ℝ) * ((J : ℝ) / η)⁻¹ = η := by field_simp
  rw [hfactor] at htail
  let bad : Set Ω := {ω | ∃ j, lower j ω < (n : ℝ) * κ - regret - x - error}
  have hbad : MeasurableSet bad := by
    have heq : bad = ⋃ j : Fin J, {ω | lower j ω < (n : ℝ) * κ - regret - x - error} := by
      ext ω
      simp [bad]
    rw [heq]
    exact MeasurableSet.iUnion fun j => measurableSet_lt (hmeasure j) measurable_const
  have hcompl : badᶜ = {ω | ∀ j, (n : ℝ) * κ - regret - x - error ≤ lower j ω} := by
    ext ω
    simp [bad, not_lt]
  have hh := probReal_compl_eq_one_sub (μ := μ) hbad
  rw [hcompl] at hh
  change 1 - η ≤ μ.real {ω | ∀ j, (n : ℝ) * κ - regret - x - error ≤ lower j ω}
  linarith

/-- The C75 action losses are separated without using the catalogue posterior
as a bound on the loss of its unenumerated residual. -/
theorem um_misspecified_bayes_action_witness :
    |(3 / 5 : ℝ) - 1 / 10| = 1 / 2 ∧
    |(3 / 5 : ℝ) - 9 / 10| = 3 / 10 ∧
    (3 / 20 : ℝ) < 1 / 2 ∧ (3 / 20 : ℝ) < 3 / 10 ∧
    (3 / 5 : ℝ) ≠ 1 / 10 ∧ (3 / 5 : ℝ) ≠ 9 / 10 := by norm_num

/-- On three successes and two failures, posterior odds of 0.9 against 0.1
are multiplied by 9, despite both models being misspecified. -/
theorem um_wrong_model_posterior_odds_block :
    ((9 / 10 : ℝ) ^ 3 * (1 / 10) ^ 2) /
      ((1 / 10) ^ 3 * (9 / 10) ^ 2) = 9 := by norm_num

theorem um_wrong_model_closed_bayes_concentration :
    Filter.Tendsto (fun n : ℕ => 1 / (1 + (1 / 9 : ℝ) ^ n))
      Filter.atTop (nhds 1) := by
  have hpow : Filter.Tendsto (fun n : ℕ => (1 / 9 : ℝ) ^ n)
      Filter.atTop (nhds 0) :=
    tendsto_pow_atTop_nhds_zero_of_lt_one (by norm_num) (by norm_num)
  have hh := (tendsto_const_nhds (x := (1 : ℝ))).div (tendsto_const_nhds.add hpow)
    (by norm_num : (1 : ℝ) + 0 ≠ 0)
  change Filter.Tendsto (fun n : ℕ => 1 / (1 + (1 / 9 : ℝ) ^ n))
    Filter.atTop (nhds ((1 : ℝ) / (1 + 0))) at hh
  simpa only [add_zero, div_one] using hh

/-! ## The exact C74 game: K output blocks, B bits per block, M total bits

The manuscript does not claim `K*B - M` probes.  Storing M block parities
is permitted; the sharp threshold is `(K-M)*B`, with M<K.  Probe nodes below
read one archive coordinate, rather than an arbitrary Boolean oracle.
-/

inductive UMParityProbeTree (K B : ℕ) where
  | leaf : (Fin K → ZMod 2) → UMParityProbeTree K B
  | probe : (Fin K × Fin B) → UMParityProbeTree K B → UMParityProbeTree K B →
      UMParityProbeTree K B

def umParityProbeDepth {K B : ℕ} : UMParityProbeTree K B → ℕ
  | .leaf _ => 0
  | .probe _ l r => 1 + max (umParityProbeDepth l) (umParityProbeDepth r)

abbrev UMParityLeaves {K B : ℕ} : UMParityProbeTree K B → Type
  | .leaf _ => Unit
  | .probe _ l r => Sum (UMParityLeaves l) (UMParityLeaves r)

noncomputable instance umParityLeavesFintype {K B : ℕ} (t : UMParityProbeTree K B) :
    Fintype (UMParityLeaves t) := by
  induction t with
  | leaf => exact inferInstanceAs (Fintype Unit)
  | probe _ _ _ hl hr =>
      letI := hl
      letI := hr
      exact inferInstanceAs (Fintype (Sum _ _))

noncomputable instance umParityLeavesDecidableEq {K B : ℕ} (t : UMParityProbeTree K B) :
    DecidableEq (UMParityLeaves t) := Classical.decEq _

def umParityLeafEval {K B : ℕ} (t : UMParityProbeTree K B)
    (x : Fin K → Fin B → ZMod 2) : UMParityLeaves t :=
  match t with
  | .leaf _ => ()
  | .probe i l r => if x i.1 i.2 = 0 then .inl (umParityLeafEval l x) else .inr (umParityLeafEval r x)

def umParityLeafOutput {K B : ℕ} (t : UMParityProbeTree K B) :
    UMParityLeaves t → Fin K → ZMod 2 :=
  match t with
  | .leaf a => fun _ => a
  | .probe _ l r => Sum.elim (umParityLeafOutput l) (umParityLeafOutput r)

def umParityLeafTests {K B : ℕ} (t : UMParityProbeTree K B) :
    UMParityLeaves t → Finset (Fin K × Fin B) :=
  match t with
  | .leaf _ => fun _ => ∅
  | .probe i l r => Sum.elim (fun z => insert i (umParityLeafTests l z))
      (fun z => insert i (umParityLeafTests r z))

theorem um_parity_leaf_test_card {K B : ℕ} (t : UMParityProbeTree K B)
    (z : UMParityLeaves t) : (umParityLeafTests t z).card ≤ umParityProbeDepth t := by
  induction t with
  | leaf => simp [umParityLeafTests, umParityProbeDepth]
  | probe i l r hl hr =>
      cases z with
      | inl z =>
          exact (Finset.card_insert_le _ _).trans
            (by have := hl z; have := le_max_left (umParityProbeDepth l) (umParityProbeDepth r)
                change (umParityLeafTests l z).card + 1 ≤ 1 + max _ _; omega)
      | inr z =>
          exact (Finset.card_insert_le _ _).trans
            (by have := hr z; have := le_max_right (umParityProbeDepth l) (umParityProbeDepth r)
                change (umParityLeafTests r z).card + 1 ≤ 1 + max _ _; omega)

theorem um_parity_leaf_stable {K B : ℕ} (t : UMParityProbeTree K B)
    (z : UMParityLeaves t) (x y : Fin K → Fin B → ZMod 2)
    (hx : umParityLeafEval t x = z)
    (hagree : ∀ i ∈ umParityLeafTests t z, x i.1 i.2 = y i.1 i.2) :
    umParityLeafEval t y = z := by
  induction t with
  | leaf => cases z; rfl
  | probe i l r hl hr =>
      cases z with
      | inl z =>
          have hxi : x i.1 i.2 = 0 := by
            by_contra hh
            simp [umParityLeafEval, hh] at hx
          have hsub : umParityLeafEval l x = z := by
            have hx' := hx
            rw [umParityLeafEval, ite_eq_left hxi] at hx'
            exact Sum.inl.inj hx'
          have hyi : y i.1 i.2 = 0 := by
            rw [← hagree i (by simp [umParityLeafTests])]
            exact hxi
          rw [umParityLeafEval, ite_eq_left hyi]
          exact congrArg Sum.inl (hl z hsub
            (fun j hj => hagree j (by simp [umParityLeafTests, hj])))
      | inr z =>
          have hxi : x i.1 i.2 ≠ 0 := by
            intro hh
            simp [umParityLeafEval, hh] at hx
          have hsub : umParityLeafEval r x = z := by
            have hx' := hx
            rw [umParityLeafEval, ite_eq_right hxi] at hx'
            exact Sum.inr.inj hx'
          have hyi : y i.1 i.2 ≠ 0 := by
            rw [← hagree i (by simp [umParityLeafTests])]
            exact hxi
          rw [umParityLeafEval, ite_eq_right hyi]
          exact congrArg Sum.inr (hr z hsub
            (fun j hj => hagree j (by simp [umParityLeafTests, hj])))

def umIncompleteBlocks {K B : ℕ} (I : Finset (Fin K × Fin B)) : Finset (Fin K) :=
  Finset.univ.filter (fun b => ∃ j, (b, j) ∉ I)

theorem um_many_incomplete_blocks {K B M : ℕ} (I : Finset (Fin K × Fin B))
    (hsmall : I.card < (K - M) * B) : M + 1 ≤ (umIncompleteBlocks I).card := by
  classical
  let F := Finset.univ \ umIncompleteBlocks I
  have hincl : F.product (Finset.univ : Finset (Fin B)) ⊆ I := by
    intro i hi
    obtain ⟨hb, _⟩ := Finset.mem_product.mp hi
    have hb' : i.1 ∉ umIncompleteBlocks I := (Finset.mem_sdiff.mp hb).2
    simp only [umIncompleteBlocks, Finset.mem_filter, Finset.mem_univ, true_and,
      not_exists, not_not] at hb'
    exact hb' i.2
  have hcard : (K - (umIncompleteBlocks I).card) * B ≤ I.card := by
    simpa [F, Finset.card_sdiff_of_subset (Finset.subset_univ _)] using Finset.card_le_card hincl
  by_contra hn
  have hJM : (umIncompleteBlocks I).card ≤ M := by omega
  have hmul := Nat.mul_le_mul_right B (Nat.sub_le_sub_left hJM K)
  omega

def umBlockParity {K B : ℕ} (x : Fin K → Fin B → ZMod 2) : Fin K → ZMod 2 :=
  fun b => ∑ j, x b j

def umParityShift {K B : ℕ} (pivot : Fin K → Fin B) (δ : Fin K → ZMod 2)
    (x : Fin K → Fin B → ZMod 2) : Fin K → Fin B → ZMod 2 :=
  fun b j => x b j + if j = pivot b then δ b else 0

theorem um_parity_shift_value {K B : ℕ} (pivot : Fin K → Fin B) (δ : Fin K → ZMod 2)
    (x : Fin K → Fin B → ZMod 2) (b : Fin K) :
    umBlockParity (umParityShift pivot δ x) b = umBlockParity x b + δ b := by
  simp [umBlockParity, umParityShift, Finset.sum_add_distrib]

/-- Each incomplete block contributes an independent bit of conditional
uncertainty, even after choosing the resident encoder.  The proof embeds all
parity shifts of the successful fiber into the same transcript cylinder. -/
theorem um_parity_leaf_fiber_count {K B : ℕ} (hB : 0 < B)
    (t : UMParityProbeTree K B) (z : UMParityLeaves t) (a : Fin K → ZMod 2) :
    (2 ^ (umIncompleteBlocks (umParityLeafTests t z)).card) *
      (Finset.univ.filter (fun x : Fin K → Fin B → ZMod 2 =>
        umParityLeafEval t x = z ∧ umBlockParity x = a)).card ≤
      (Finset.univ.filter (fun x : Fin K → Fin B → ZMod 2 => umParityLeafEval t x = z)).card := by
  classical
  let J := umIncompleteBlocks (umParityLeafTests t z)
  have hp : ∀ b ∈ J, ∃ j, (b, j) ∉ umParityLeafTests t z := by
    intro b hb
    simpa [J, umIncompleteBlocks] using hb
  let pivot : Fin K → Fin B := fun b => if hb : b ∈ J then
    Classical.choose (hp b hb) else ⟨0, hB⟩
  have hpivot : ∀ b ∈ J, (b, pivot b) ∉ umParityLeafTests t z := by
    intro b hb
    simpa only [pivot, dite_eq_left hb] using Classical.choose_spec (hp b hb)
  let extend : ({b // b ∈ J} → ZMod 2) → Fin K → ZMod 2 := fun δ b =>
    if hb : b ∈ J then δ ⟨b, hb⟩ else 0
  let C := Finset.univ.filter (fun x : Fin K → Fin B → ZMod 2 => umParityLeafEval t x = z)
  let S := Finset.univ.filter (fun x : Fin K → Fin B → ZMod 2 =>
    umParityLeafEval t x = z ∧ umBlockParity x = a)
  let embed : ({x // x ∈ S} × ({b // b ∈ J} → ZMod 2)) → {x // x ∈ C} := fun p =>
    ⟨umParityShift pivot (extend p.2) p.1.val, by
      apply Finset.mem_filter.mpr
      refine ⟨Finset.mem_univ _, um_parity_leaf_stable t z p.1.val _
        (Finset.mem_filter.mp p.1.property).2.1 ?_⟩
      rintro ⟨b, j⟩ hi
      by_cases hb : b ∈ J
      · have hj : j ≠ pivot b := by intro he; exact hpivot b hb (he ▸ hi)
        simp [umParityShift, hj]
      · simp [umParityShift, extend, hb]⟩
  have hinj : Function.Injective embed := by
    rintro ⟨x, δ⟩ ⟨y, ε⟩ he
    have hval : umParityShift pivot (extend δ) x.val =
        umParityShift pivot (extend ε) y.val := congrArg Subtype.val he
    have hδ : δ = ε := by
      funext b
      have hh := congrArg (fun w => umBlockParity w b.val) hval
      rw [um_parity_shift_value, um_parity_shift_value,
        (Finset.mem_filter.mp x.property).2.2,
        (Finset.mem_filter.mp y.property).2.2] at hh
      have hh' := add_left_cancel hh
      simpa only [extend, dite_eq_left b.property] using hh'
    apply Prod.ext
    · apply Subtype.ext
      funext b j
      rw [hδ] at hval
      exact add_right_cancel (congrFun (congrFun hval b) j)
    · exact hδ
  have hc := Fintype.card_le_of_injective embed hinj
  simpa only [Fintype.card_prod, Fintype.card_fun, Fintype.card_coe, ZMod.card,
    mul_comm, J, S, C] using hc

def umParityTreeSuccess {K B : ℕ} (t : UMParityProbeTree K B) :
    Finset (Fin K → Fin B → ZMod 2) :=
  Finset.univ.filter (fun x => umBlockParity x = umParityLeafOutput t (umParityLeafEval t x))

theorem um_parity_tree_success_count {K B M : ℕ} (hB : 0 < B)
    (t : UMParityProbeTree K B) (hdepth : umParityProbeDepth t < (K - M) * B) :
    2 ^ (M + 1) * (umParityTreeSuccess t).card ≤
      Fintype.card (Fin K → Fin B → ZMod 2) := by
  classical
  let matched := fun z : UMParityLeaves t => Finset.univ.filter
    (fun x : Fin K → Fin B → ZMod 2 =>
      umParityLeafEval t x = z ∧ umBlockParity x = umParityLeafOutput t z)
  let cylinder := fun z : UMParityLeaves t => Finset.univ.filter
    (fun x : Fin K → Fin B → ZMod 2 => umParityLeafEval t x = z)
  have hm (z : UMParityLeaves t) :
      (umParityTreeSuccess t).filter (fun x => umParityLeafEval t x = z) = matched z := by
    ext x
    by_cases hx : umParityLeafEval t x = z
    · simp [umParityTreeSuccess, matched, hx]
    · simp [umParityTreeSuccess, matched, hx]
  have hsum : ∑ z : UMParityLeaves t, (matched z).card = (umParityTreeSuccess t).card := by
    simp_rw [← hm]
    simpa using Finset.sum_card_fiberwise_eq_card_filter (umParityTreeSuccess t)
      Finset.univ (umParityLeafEval t)
  have hpartition : ∑ z : UMParityLeaves t, (cylinder z).card =
      Fintype.card (Fin K → Fin B → ZMod 2) := by
    simpa [cylinder] using Finset.sum_card_fiberwise_eq_card_filter
      (Finset.univ : Finset (Fin K → Fin B → ZMod 2)) Finset.univ (umParityLeafEval t)
  calc
    _ = ∑ z : UMParityLeaves t, 2 ^ (M + 1) * (matched z).card := by
      rw [← Finset.mul_sum, hsum]
    _ ≤ ∑ z : UMParityLeaves t, (cylinder z).card := by
      apply Finset.sum_le_sum
      intro z _
      have htests : (umParityLeafTests t z).card < (K - M) * B :=
        (um_parity_leaf_test_card t z).trans_lt hdepth
      have hinc := um_many_incomplete_blocks (umParityLeafTests t z) htests
      have hpow : 2 ^ (M + 1) ≤ 2 ^ (umIncompleteBlocks (umParityLeafTests t z)).card := by
        gcongr
      exact (Nat.mul_le_mul_right (matched z).card hpow).trans
        (um_parity_leaf_fiber_count hB t z (umParityLeafOutput t z))
    _ = _ := hpartition

def umParityEncodedSuccess {K B M : ℕ}
    (encode : (Fin K → Fin B → ZMod 2) → Fin (2 ^ M))
    (forest : Fin (2 ^ M) → UMParityProbeTree K B) : Finset (Fin K → Fin B → ZMod 2) :=
  Finset.univ.filter (fun x => umBlockParity x =
    umParityLeafOutput (forest (encode x)) (umParityLeafEval (forest (encode x)) x))

theorem um_parity_short_probe_uniform_half_bound {K B M : ℕ} (hB : 0 < B)
    (encode : (Fin K → Fin B → ZMod 2) → Fin (2 ^ M))
    (forest : Fin (2 ^ M) → UMParityProbeTree K B)
    (hdepth : ∀ z, umParityProbeDepth (forest z) < (K - M) * B) :
    2 * (umParityEncodedSuccess encode forest).card ≤
      Fintype.card (Fin K → Fin B → ZMod 2) := by
  classical
  have hincl : umParityEncodedSuccess encode forest ⊆
      Finset.univ.biUnion (fun z => umParityTreeSuccess (forest z)) := by
    intro x hx
    apply Finset.mem_biUnion.mpr
    exact ⟨encode x, Finset.mem_univ _, by simpa [umParityTreeSuccess, umParityEncodedSuccess] using hx⟩
  have hunion : (umParityEncodedSuccess encode forest).card ≤
      ∑ z : Fin (2 ^ M), (umParityTreeSuccess (forest z)).card :=
    (Finset.card_le_card hincl).trans Finset.card_biUnion_le
  have hsum := Finset.sum_le_sum (fun z (_hz : z ∈ (Finset.univ : Finset (Fin (2 ^ M)))) =>
    um_parity_tree_success_count hB (forest z) (hdepth z))
  have hmul := Nat.mul_le_mul_left (2 ^ (M + 1)) hunion
  rw [Finset.mul_sum] at hmul
  have hh := hmul.trans hsum
  simp only [Finset.sum_const, Finset.card_univ, Fintype.card_fin, nsmul_eq_mul] at hh
  apply Nat.le_of_mul_le_mul_left _ (show 0 < (2 : ℕ) ^ M by positivity)
  calc
    2 ^ M * (2 * (umParityEncodedSuccess encode forest).card) =
        2 ^ (M + 1) * (umParityEncodedSuccess encode forest).card := by rw [pow_succ]; ring
    _ ≤ _ := hh

/-- C74 for any deterministic resident encoder and adaptive coordinate tree.
The strict cardinal inequality is exactly uniform accuracy greater than 1/2.
All M bits may depend on the entire archive, including its block parities. -/
theorem um_parity_block_reread_lower_bound {K B M P : ℕ}
    (encode : (Fin K → Fin B → ZMod 2) → Fin (2 ^ M))
    (forest : Fin (2 ^ M) → UMParityProbeTree K B)
    (hdepth : ∀ z, umParityProbeDepth (forest z) ≤ P)
    (haccuracy : Fintype.card (Fin K → Fin B → ZMod 2) <
      2 * (umParityEncodedSuccess encode forest).card) : (K - M) * B ≤ P := by
  by_contra hh
  have hsmall : P < (K - M) * B := by omega
  have hB : 0 < B := by nlinarith [Nat.zero_le (K - M), Nat.zero_le P]
  have hhalf := um_parity_short_probe_uniform_half_bound hB encode forest
    (fun z => (hdepth z).trans_lt hsmall)
  omega

theorem um_parity_block_zero_error_lower_bound {K B M P : ℕ}
    (encode : (Fin K → Fin B → ZMod 2) → Fin (2 ^ M))
    (forest : Fin (2 ^ M) → UMParityProbeTree K B)
    (hdepth : ∀ z, umParityProbeDepth (forest z) ≤ P)
    (hcorrect : ∀ x, umParityLeafOutput (forest (encode x))
      (umParityLeafEval (forest (encode x)) x) = umBlockParity x) : (K - M) * B ≤ P := by
  apply um_parity_block_reread_lower_bound encode forest hdepth
  have heq : umParityEncodedSuccess encode forest = Finset.univ := by
    ext x
    simp [umParityEncodedSuccess, (hcorrect x).symm]
  rw [heq, Finset.card_univ]
  have hpos : 0 < Fintype.card (Fin K → Fin B → ZMod 2) := Fintype.card_pos
  omega

theorem um_parity_history_replay_bound {K M T P : ℕ}
    (encode : (Fin K → Fin (T / K) → ZMod 2) → Fin (2 ^ M))
    (forest : Fin (2 ^ M) → UMParityProbeTree K (T / K))
    (hdepth : ∀ z, umParityProbeDepth (forest z) ≤ P)
    (hcorrect : ∀ x, umParityLeafOutput (forest (encode x))
      (umParityLeafEval (forest (encode x)) x) = umBlockParity x) :
    (K - M) * (T / K) ≤ P :=
  um_parity_block_zero_error_lower_bound encode forest hdepth hcorrect

/-- Storing the parity itself defeats the incorrect `K*B-M` formulation. -/
theorem um_fixed_parity_summary_zero_probe_witness :
    ∃ (encode : (Fin 2 → Fin 2 → ZMod 2) → (Fin 2 → ZMod 2))
      (decode : (Fin 2 → ZMod 2) → (Fin 2 → ZMod 2)),
      (∀ x, decode (encode x) = umBlockParity x) ∧
      Fintype.card (Fin 2 → ZMod 2) = 2 ^ 2 ∧ (0 : ℕ) < 2 * 2 - 2 := by
  exact ⟨umBlockParity, id, fun _ => rfl, by simp, by decide⟩

theorem um_pd_retraction_execution_positive_witness :
    ∃ s : UMPDState Bool, UMPDRun (fun _ => 1) umPDZero s 2 2 ∧
      s.virtual false = false ∧ s.virtual true = true ∧
      (∃ proof ∈ ({({true} : Finset Bool)} : Finset (Finset Bool)),
        ∀ u ∈ proof, s.virtual u = true) := by
  let s₀ : UMPDState Bool := umPDZero
  let s₁ := umPDSetAtom s₀ false false true 0
  let s₂ := umPDSetAtom s₁ false false true 1
  let s₃ := umPDSetAtom s₂ false true true 1
  let s₄ := umPDSetAtom s₃ false false false 0
  let s₅ := umPDSetAtom s₄ true false true 0
  let s₆ := umPDSetAtom s₅ true false true 1
  let s₇ := umPDSetAtom s₆ true true true 1
  have h₁ : UMPDAtomicStep (fun _ => 1) s₀ s₁ 0 1 :=
    UMPDAtomicStep.offlineLoad s₀ false rfl
  have h₂ : UMPDAtomicStep (fun _ => 1) s₁ s₂ 0 0 := by
    convert UMPDAtomicStep.singletonRaise (w := fun _ => 1) s₁ false 1 rfl rfl
      (by norm_num) (by norm_num [s₁, s₀, umPDZero, umPDSetAtom]) using 1
    norm_num [s₂, s₁, s₀, umPDZero, umPDSetAtom]
  have h₃ : UMPDAtomicStep (fun _ => 1) s₂ s₃ 1 0 :=
    UMPDAtomicStep.tightInsert s₂ false rfl rfl
  have h₄ : UMPDAtomicStep (fun _ => 1) s₃ s₄ 0 0 := UMPDAtomicStep.retract s₃ false
  have h₅ : UMPDAtomicStep (fun _ => 1) s₄ s₅ 0 1 :=
    UMPDAtomicStep.offlineLoad s₄ true rfl
  have h₆ : UMPDAtomicStep (fun _ => 1) s₅ s₆ 0 0 := by
    convert UMPDAtomicStep.singletonRaise (w := fun _ => 1) s₅ true 1 rfl rfl
      (by norm_num) (by norm_num [s₅, s₄, s₃, s₂, s₁, s₀, umPDZero, umPDSetAtom]) using 1
    norm_num [s₆, s₅, s₄, s₃, s₂, s₁, s₀, umPDZero, umPDSetAtom]
  have h₇ : UMPDAtomicStep (fun _ => 1) s₆ s₇ 1 0 :=
    UMPDAtomicStep.tightInsert s₆ true rfl rfl
  have hr := UMPDRun.cons h₁ (UMPDRun.cons h₂ (UMPDRun.cons h₃ (UMPDRun.cons h₄
    (UMPDRun.cons h₅ (UMPDRun.cons h₆ (UMPDRun.cons h₇ (UMPDRun.nil s₇)))))))
  norm_num at hr
  refine ⟨s₇, hr, ?_, rfl, {true}, by simp, ?_⟩
  · rfl
  · intro u hu
    have hu' : u = true := Finset.mem_singleton.mp hu
    subst u
    rfl

def umPDRead {U : Type*} [Fintype U] (w : U → ℝ) (s t : UMPDState U) : ℝ :=
  ∑ u, if s.virtual u = false ∧ t.virtual u = true then w u else 0

theorem um_pd_read_triangle {U : Type*} [Fintype U] (w : U → ℝ) (hw : ∀ u, 0 ≤ w u)
    (s t v : UMPDState U) : umPDRead w s v ≤ umPDRead w s t + umPDRead w t v := by
  have hp : ∀ u, (if s.virtual u = false ∧ v.virtual u = true then w u else 0) ≤
      (if s.virtual u = false ∧ t.virtual u = true then w u else 0) +
      (if t.virtual u = false ∧ v.virtual u = true then w u else 0) := by
    intro u
    cases hs : s.virtual u <;> cases ht : t.virtual u <;> cases hv : v.virtual u <;>
      simp [hw u]
  unfold umPDRead
  rw [← Finset.sum_add_distrib]
  exact Finset.sum_le_sum fun u _ => hp u

theorem um_pd_read_set_atom {U : Type*} [Fintype U] [DecidableEq U]
    (w : U → ℝ) (s : UMPDState U) (u : U) (v o : Bool) (r : ℝ) :
    umPDRead w s (umPDSetAtom s u v o r) =
      if s.virtual u = false ∧ v = true then w u else 0 := by
  unfold umPDRead
  rw [Finset.sum_eq_single u]
  · simp [umPDSetAtom]
  · intro j _ hj
    simp only [umPDSetAtom, Function.update_of_ne hj]
    cases s.virtual j <;> simp
  · simp

theorem um_pd_atomic_read_bound {U : Type*} [Fintype U] [DecidableEq U]
    {w : U → ℝ} {s t : UMPDState U} {a o : ℝ} (h : UMPDAtomicStep w s t a o) :
    umPDRead w s t ≤ a := by
  cases h with
  | offlineLoad u _ho =>
      rename_i s
      rw [um_pd_read_set_atom]
      cases s.virtual u <;> norm_num
  | offlineEvict u _ho =>
      rename_i s
      rw [um_pd_read_set_atom]
      cases s.virtual u <;> norm_num
  | retract u => simp [um_pd_read_set_atom]
  | tightInsert u hv _ => simp [um_pd_read_set_atom, hv]
  | singletonRaise u d _ _ _ _ => simp [um_pd_read_set_atom]
  | zeroEvict u _ _ => simp [um_pd_read_set_atom]

theorem um_pd_run_actual_le_virtual {U : Type*} [Fintype U] [DecidableEq U]
    {w : U → ℝ} (hw : ∀ u, 0 ≤ w u) {s t : UMPDState U} {A O : ℝ}
    (run : UMPDRun w s t A O) : umPDRead w s t ≤ A := by
  induction run with
  | nil s =>
      unfold umPDRead
      apply le_of_eq
      apply Finset.sum_eq_zero
      intro u _
      cases s.virtual u <;> simp
  | @cons s t v a o A O step _ ih =>
      exact (um_pd_read_triangle w hw s t v).trans
        (add_le_add (um_pd_atomic_read_bound step) ih)

def umPDVirtualSet {U : Type*} [Fintype U] (s : UMPDState U) : Finset U :=
  Finset.univ.filter (fun u => s.virtual u = true)

theorem um_pd_read_physical_difference {U : Type*} [Fintype U] [DecidableEq U]
    (w : U → ℝ) (s t : UMPDState U) :
    umPDRead w s t = umVolume w (umPDVirtualSet t \ umPDVirtualSet s) := by
  have heq : umPDVirtualSet t \ umPDVirtualSet s =
      Finset.univ.filter (fun u => s.virtual u = false ∧ t.virtual u = true) := by
    ext u
    cases hs : s.virtual u <;> cases ht : t.virtual u <;> simp [umPDVirtualSet, hs, ht]
  rw [heq, umVolume, Finset.sum_filter]
  rfl

/-- A completed atomic run can be synchronized with no physical overflow.
The endpoint conditions are physical capacity guards, not amortized-space
substitutes. The run bound was derived from actual transitions above. -/
theorem um_pd_run_physical_competitive {U : Type*} [Fintype U] [DecidableEq U]
    {m opt on : ℝ} (hm : 1 ≤ m) (ho : 0 < opt) (hon : m * opt < on)
    (b w : U → ℝ) (hb : ∀ u, 0 ≤ b u) (hw : ∀ u, 0 ≤ w u)
    {s : UMPDState U} {A O : ℝ} (run : UMPDRun w umPDZero s A O)
    (hcap : umVolume b (umPDVirtualSet s) ≤ on) :
    umVolume w (umPDVirtualSet s \ umPDVirtualSet umPDZero) ≤ A ∧
    A ≤ umPDGamma m opt on * O ∧
    (∀ E ⊆ umPDVirtualSet umPDZero \ umPDVirtualSet s,
      umVolume b (umPDVirtualSet umPDZero \ E) ≤ on) ∧
    (∀ L ⊆ umPDVirtualSet s \ umPDVirtualSet umPDZero,
      umVolume b ((umPDVirtualSet umPDZero ∩ umPDVirtualSet s) ∪ L) ≤ on) := by
  have hactual := um_pd_run_actual_le_virtual hw run
  rw [um_pd_read_physical_difference] at hactual
  have hcompetitive := (um_pd_empty_start_competitive hm ho hon hw run).2.2
  have hzero : umVolume b (umPDVirtualSet (umPDZero : UMPDState U)) ≤ on := by
    have hpos : 0 < on := lt_trans (mul_pos (by linarith) ho) hon
    simpa [umVolume, umPDVirtualSet, umPDZero] using hpos.le
  obtain ⟨he, hl, _⟩ := um_evict_before_read_hard_peak hb
    (umPDVirtualSet umPDZero) (umPDVirtualSet s) hzero hcap
  exact ⟨hactual, hcompetitive, he, hl⟩

/-- The adaptive average bound on actual certified slices.  Unused slices
after stopping may issue nothing; no constant stopping-time assumption enters.
The finite law may in particular be uniform on the archive cube. -/
theorem um_gamma_adaptive_probe_lower_bound
    {X A L : Type*} [Fintype X] [DecidableEq X] [DecidableEq A]
    [Fintype L] [DecidableEq L] {K M m kmax Kabs : ℕ}
    (μ : UMFiniteLaw X) (target : X → Fin K → A) (ρ : ℕ → ℝ) (γ : ℝ)
    (probes : X → ℕ)
    (slices : Fin (umClampedPhases (Kabs : ℝ)
      ((M : ℝ) / γ + umGammaRemainder K M kmax γ)) →
        UMFaithSlice (L := L) K M m μ Finset.univ target ρ)
    (hγ : 0 < γ) (hmax : kmax ≤ K) (hM : (M : ℝ) < γ * kmax)
    (hmono : Antitone ρ)
    (hrate : ∀ k, 1 ≤ k → k ≤ kmax → ρ k ≤ (2 : ℝ) ^ (-(γ * k)))
    (hm : 0 < m)
    (hsmall : (M : ℝ) / γ + umGammaRemainder K M kmax γ < (Kabs : ℝ) / 3)
    (hcomplete : ∀ x, probes x < m * umClampedPhases (Kabs : ℝ)
      ((M : ℝ) / γ + umGammaRemainder K M kmax γ) →
        Kabs ≤ ∑ e, umSliceCount (slices e) x) :
    (m : ℝ) / 3 * umClampedPhases (Kabs : ℝ)
      ((M : ℝ) / γ + umGammaRemainder K M kmax γ) <
        umExpected μ (fun x => (probes x : ℝ)) := by
  let capacity := (M : ℝ) / γ + umGammaRemainder K M kmax γ
  let issued := fun x => ∑ e, (umSliceCount (slices e) x : ℝ)
  have hpositive : 0 < capacity := by
    have hden : 0 < (2 : ℝ) ^ γ - 1 :=
      sub_pos.mpr (Real.one_lt_rpow (by norm_num) hγ)
    dsimp [capacity, umGammaRemainder]
    positivity
  have hK : (0 : ℝ) < Kabs := by change capacity < (Kabs : ℝ) / 3 at hsmall; linarith
  have hcap := um_gamma_exponential_capacity ρ hγ hmax hM hmono hrate
  have hbudget : umExpected μ issued ≤
      umClampedPhases (Kabs : ℝ) capacity * capacity := by
    calc
      _ = ∑ e, umExpected μ (fun x => (umSliceCount (slices e) x : ℝ)) := by
        unfold umExpected
        dsimp [issued]
        simp_rw [Finset.mul_sum]
        rw [Finset.sum_comm]
      _ ≤ ∑ _e : Fin (umClampedPhases (Kabs : ℝ) capacity), capacity := by
        apply Finset.sum_le_sum
        intro e _
        exact (um_faithful_slice_expected_capacity (slices e)).trans hcap
      _ = _ := by simp
  apply um_clamped_stopping_lower_bound μ probes issued hK hpositive hm hsmall
    (fun x => Finset.sum_nonneg fun e _ => Nat.cast_nonneg _) ?_ hbudget
  intro x hx
  have hh := hcomplete x hx
  change (Kabs : ℝ) ≤ ∑ e, (umSliceCount (slices e) x : ℝ)
  exact_mod_cast hh

noncomputable def umBernoulliKL (p q : ℝ) : ℝ :=
  p * Real.log (p / q) + (1 - p) * Real.log ((1 - p) / (1 - q))

theorem um_misspecified_bernoulli_KL_gap :
    umBernoulliKL (3 / 5) (1 / 10) - umBernoulliKL (3 / 5) (9 / 10) =
      (1 / 5 : ℝ) * Real.log 9 ∧
    umBernoulliKL (3 / 5) (9 / 10) < umBernoulliKL (3 / 5) (1 / 10) := by
  have hlog : 0 < Real.log (9 : ℝ) := Real.log_pos (by norm_num)
  have hgap : umBernoulliKL (3 / 5) (1 / 10) - umBernoulliKL (3 / 5) (9 / 10) =
      (1 / 5 : ℝ) * Real.log 9 := by
    unfold umBernoulliKL
    have hA : Real.log ((3 / 5 : ℝ) / (1 / 10)) =
        Real.log (3 / 5) - Real.log (1 / 10) := Real.log_div (by norm_num) (by norm_num)
    have hB : Real.log (((1 : ℝ) - 3 / 5) / (1 - 1 / 10)) =
        Real.log (1 - 3 / 5) - Real.log (1 - 1 / 10) := Real.log_div (by norm_num) (by norm_num)
    have hC : Real.log ((3 / 5 : ℝ) / (9 / 10)) =
        Real.log (3 / 5) - Real.log (9 / 10) := Real.log_div (by norm_num) (by norm_num)
    have hD : Real.log (((1 : ℝ) - 3 / 5) / (1 - 9 / 10)) =
        Real.log (1 - 3 / 5) - Real.log (1 - 9 / 10) := Real.log_div (by norm_num) (by norm_num)
    rw [hA, hB, hC, hD]
    have hd : Real.log (9 / 10 : ℝ) - Real.log (1 / 10 : ℝ) = Real.log 9 := by
      rw [← Real.log_div (by norm_num) (by norm_num)]
      norm_num
    norm_num only [show (1 : ℝ) - 3 / 5 = 2 / 5 by norm_num,
      show (1 : ℝ) - 1 / 10 = 9 / 10 by norm_num,
      show (1 : ℝ) - 9 / 10 = 1 / 10 by norm_num]
    linarith
  exact ⟨hgap, by nlinarith⟩

def umBernoulliIndicator {Ω : Type*} (Y : ℕ → Ω → Bool) (i : ℕ) (ω : Ω) : ℝ :=
  if Y i ω then 1 else 0

noncomputable def umClosedBernoulliLogOdds {Ω : Type*}
    (Y : ℕ → Ω → Bool) (priorLogOdds : ℝ) (n : ℕ) (ω : Ω) : ℝ :=
  priorLogOdds + (2 * ∑ i ∈ Finset.range n, umBernoulliIndicator Y i ω - n) * Real.log 9

/-- Each observed bit supplies the actual log likelihood ratio of the two
catalogue Bernoulli models. Thus the statistic below is Bayes log odds. -/
theorem um_closed_bayes_log_likelihood_increment (y : Bool) :
    Real.log ((if y then (9 / 10 : ℝ) else 1 / 10) /
      (if y then (1 / 10 : ℝ) else 9 / 10)) =
      (2 * (if y then (1 : ℝ) else 0) - 1) * Real.log 9 := by
  cases y
  · norm_num
    rw [show (1 / 9 : ℝ) = (9 : ℝ)⁻¹ by norm_num, Real.log_inv]
  · norm_num

/-- C75(b), an almost-sure Berk wrong-projection result.  The Boolean samples
are independent and identically distributed, with true success probability
3/5, whereas the closed catalogue contains only 1/10 and 9/10. Positive prior
odds are represented by an arbitrary finite initial log odds. -/
theorem um_misspecified_closed_bayes_ae {Ω : Type*} [MeasurableSpace Ω]
    (μ : Measure Ω) [IsProbabilityMeasure μ] (Y : ℕ → Ω → Bool)
    (hint : Integrable (umBernoulliIndicator Y 0) μ)
    (hindep : Pairwise (fun i j => IndepFun (umBernoulliIndicator Y i) (umBernoulliIndicator Y j) μ))
    (hident : ∀ i, IdentDistrib (umBernoulliIndicator Y i) (umBernoulliIndicator Y 0) μ μ)
    (hmean : ∫ ω, umBernoulliIndicator Y 0 ω ∂μ = 3 / 5) (priorLogOdds : ℝ) :
    ∀ᵐ ω ∂μ,
      Filter.Tendsto (fun n => umClosedBernoulliLogOdds Y priorLogOdds n ω)
        Filter.atTop Filter.atTop ∧
      Filter.Tendsto (fun n => 1 / (1 + Real.exp (-umClosedBernoulliLogOdds Y priorLogOdds n ω)))
        Filter.atTop (nhds 1) := by
  have hslln := strong_law_ae_real (umBernoulliIndicator Y) hint hindep hident
  rw [hmean] at hslln
  filter_upwards [hslln] with ω hω
  have hn : Filter.Tendsto (fun n : ℕ => (n : ℝ)) Filter.atTop Filter.atTop :=
    tendsto_natCast_atTop_atTop
  have hprior := hn.const_div_atTop priorLogOdds
  have hrate : Filter.Tendsto (fun n : ℕ => priorLogOdds / (n : ℝ) +
      (2 * ((∑ i ∈ Finset.range n, umBernoulliIndicator Y i ω) / n) - 1) * Real.log 9)
      Filter.atTop (nhds ((1 / 5 : ℝ) * Real.log 9)) := by
    convert hprior.add (((tendsto_const_nhds.mul hω).sub tendsto_const_nhds).mul_const (Real.log 9)) using 1
    norm_num
  have hpositive : 0 < (1 / 5 : ℝ) * Real.log 9 := by
    exact mul_pos (by norm_num) (Real.log_pos (by norm_num))
  have hdiverge := hn.atTop_mul_pos hpositive hrate
  have heq : (fun n : ℕ => (n : ℝ) * (priorLogOdds / (n : ℝ) +
      (2 * ((∑ i ∈ Finset.range n, umBernoulliIndicator Y i ω) / n) - 1) * Real.log 9)) =ᶠ[Filter.atTop]
      (fun n => umClosedBernoulliLogOdds Y priorLogOdds n ω) := by
    filter_upwards [Filter.eventually_ge_atTop (1 : ℕ)] with n hn'
    have hne : (n : ℝ) ≠ 0 := by exact_mod_cast (show n ≠ 0 by omega)
    unfold umClosedBernoulliLogOdds
    field_simp
  have hlog := hdiverge.congr' heq
  have hzero := Real.tendsto_exp_neg_atTop_nhds_zero.comp hlog
  have hpost := (tendsto_const_nhds (x := (1 : ℝ))).div
    ((tendsto_const_nhds (x := (1 : ℝ))).add hzero) (by norm_num : (1 : ℝ) + 0 ≠ 0)
  change Filter.Tendsto (fun n : ℕ =>
    1 / (1 + Real.exp (-umClosedBernoulliLogOdds Y priorLogOdds n ω)))
      Filter.atTop (nhds ((1 : ℝ) / (1 + 0))) at hpost
  exact ⟨hlog, by simpa only [add_zero, div_one] using hpost⟩

def umPDShift {U : Type*} [DecidableEq U] (s : UMPDState U)
    (D : Finset U) (δ : U → ℝ) : UMPDState U :=
  ⟨s.virtual, s.offline, fun u => if u ∈ D then s.credit u + δ u else s.credit u⟩

theorem um_pd_shift_valid {U : Type*} [DecidableEq U]
    {w : U → ℝ} {s : UMPDState U} (hs : umPDValid w s) (D : Finset U) (δ : U → ℝ)
    (hbound : ∀ u ∈ D, 0 ≤ s.credit u + δ u ∧ s.credit u + δ u ≤ w u) :
    umPDValid w (umPDShift s D δ) := by
  intro u
  by_cases hu : u ∈ D
  · simpa [umPDShift, hu] using hbound u hu
  · simpa [umPDShift, hu] using hs u

theorem um_pd_shift_change {U : Type*} [Fintype U] [DecidableEq U]
    (α γ : ℝ) (w : U → ℝ) (s : UMPDState U) (D : Finset U) (δ : U → ℝ) :
    umPDPotential α γ w (umPDShift s D δ) - umPDPotential α γ w s =
      ∑ u ∈ D, (umPDCredit α γ (w u) (s.credit u + δ u) (s.virtual u) (s.offline u) -
        umPDCredit α γ (w u) (s.credit u) (s.virtual u) (s.offline u)) := by
  rw [umPDPotential, umPDPotential, ← Finset.sum_sub_distrib]
  have hp : ∀ u, umPDCredit α γ (w u) ((umPDShift s D δ).credit u)
      ((umPDShift s D δ).virtual u) ((umPDShift s D δ).offline u) -
      umPDCredit α γ (w u) (s.credit u) (s.virtual u) (s.offline u) =
      if u ∈ D then
        umPDCredit α γ (w u) (s.credit u + δ u) (s.virtual u) (s.offline u) -
          umPDCredit α γ (w u) (s.credit u) (s.virtual u) (s.offline u) else 0 := by
    intro u
    by_cases hu : u ∈ D <;> simp [umPDShift, hu]
  simp_rw [hp]
  simp

theorem um_pd_nonresident_shift_change {U : Type*} [Fintype U] [DecidableEq U]
    (α γ : ℝ) (w : U → ℝ) (s : UMPDState U) (D : Finset U) (δ : U → ℝ)
    (hD : ∀ u ∈ D, s.virtual u = false) :
    umPDPotential α γ w (umPDShift s D δ) - umPDPotential α γ w s =
      (α + 1) * (∑ u ∈ D, δ u) - γ * (∑ u ∈ D.filter (fun u => s.offline u = true), δ u) := by
  rw [um_pd_shift_change]
  calc
    _ = ∑ u ∈ D, ((α + 1) * δ u - (if s.offline u then γ * δ u else 0)) := by
      apply Finset.sum_congr rfl
      intro u hu
      rw [hD u hu, um_pd_raise_atom]
    _ = _ := by simp [Finset.sum_sub_distrib, Finset.mul_sum, Finset.sum_filter, mul_ite]

theorem um_pd_resident_trim_change {U : Type*} [Fintype U] [DecidableEq U]
    (α γ d : ℝ) (b w : U → ℝ) (s : UMPDState U) :
    umPDPotential α γ w (umPDShift s (umPDVirtualSet s) (fun u => -d * b u)) -
      umPDPotential α γ w s =
      γ * umVolume b ((umPDVirtualSet s).filter (fun u => s.offline u = true)) * d -
        α * umVolume b (umPDVirtualSet s) * d := by
  rw [um_pd_shift_change]
  calc
    _ = ∑ u ∈ umPDVirtualSet s,
        ((if s.offline u then γ * d * b u else 0) - α * d * b u) := by
      apply Finset.sum_congr rfl
      intro u hu
      have hv : s.virtual u = true := (Finset.mem_filter.mp hu).2
      rw [hv]
      simpa only [sub_eq_add_neg, neg_mul] using
        um_pd_trim_atom α γ (w u) (s.credit u) (b u) d (s.offline u)
    _ = _ := by
      simp only [umVolume, Finset.sum_sub_distrib, Finset.sum_filter]
      simp_rw [show ∀ u, (if s.offline u then γ * d * b u else 0) =
        γ * d * (if s.offline u = true then b u else 0) by intro u; cases s.offline u <;> simp]
      rw [← Finset.mul_sum, ← Finset.mul_sum]
      ring

inductive UMPDProofStep {U : Type*} [Fintype U] [DecidableEq U]
    (b w : U → ℝ) (m k : ℕ) (opt on : ℝ) :
    UMPDState U → UMPDState U → ℝ → ℝ → Prop where
  | atom {s t : UMPDState U} {a o : ℝ} : UMPDAtomicStep w s t a o → UMPDProofStep b w m k opt on s t a o
  | waterFill (s : UMPDState U) (D : Finset U) (d : ℝ)
      (hD : ∀ u ∈ D, s.virtual u = false) (hcount : D.card ≤ m)
      (hhit : ∃ u ∈ D, s.offline u = true) (hd : 0 < d)
      (hbound : ∀ u ∈ D, s.credit u + d ≤ w u) :
      UMPDProofStep b w m k opt on s (umPDShift s D (fun _ => d)) 0 0
  | ghostCap (s : UMPDState U) (G : Finset U) (d : ℝ)
      (hG : ∀ u ∈ G, s.virtual u = false) (hcount : m * k + 1 ≤ G.card)
      (hoff : (G.filter (fun u => s.offline u = true)).card ≤ k) (hd : 0 < d)
      (hbound : ∀ u ∈ G, d ≤ s.credit u) :
      UMPDProofStep b w m k opt on s (umPDShift s G (fun _ => -d)) 0 0
  | landlordTrim (s : UMPDState U) (d : ℝ) (hd : 0 < d)
      (hover : on < umVolume b (umPDVirtualSet s))
      (hoff : umVolume b ((umPDVirtualSet s).filter (fun u => s.offline u = true)) ≤ opt)
      (hbound : ∀ u ∈ umPDVirtualSet s, d * b u ≤ s.credit u) :
      UMPDProofStep b w m k opt on s
        (umPDShift s (umPDVirtualSet s) (fun u => -d * b u)) 0 0

theorem um_pd_proof_step_valid {U : Type*} [Fintype U] [DecidableEq U]
    {b w : U → ℝ} (hb : ∀ u, 0 ≤ b u) (hw : ∀ u, 0 ≤ w u)
    {m k : ℕ} {opt on : ℝ} {s t : UMPDState U} {a o : ℝ}
    (hs : umPDValid w s) (step : UMPDProofStep b w m k opt on s t a o) : umPDValid w t := by
  cases step with
  | atom h => exact um_pd_atomic_step_valid hw hs h
  | waterFill D d _ _ _ hd hbound =>
      apply um_pd_shift_valid hs
      intro u hu
      exact ⟨add_nonneg (hs u).1 hd.le, hbound u hu⟩
  | ghostCap G d _ _ _ hd hbound =>
      apply um_pd_shift_valid hs
      intro u hu
      have hh := hbound u hu
      exact ⟨by linarith, by have := (hs u).2; linarith⟩
  | landlordTrim d hd _ _ hbound =>
      apply um_pd_shift_valid hs
      intro u hu
      have hh := hbound u hu
      have hn := mul_nonneg hd.le (hb u)
      exact ⟨by linarith, by have := (hs u).2; linarith⟩

theorem um_pd_proof_step_accounting {U : Type*} [Fintype U] [DecidableEq U]
    {b w : U → ℝ} {m k : ℕ} {opt on α γ : ℝ}
    (hm : 1 ≤ m) (hα : 0 < α) (hγ : 0 ≤ γ)
    (hcoeff : (α + 1) * m = γ) (hbalance : γ * opt = α * on)
    {s t : UMPDState U} {a o : ℝ} (hs : umPDValid w s)
    (step : UMPDProofStep b w m k opt on s t a o) :
    a + umPDPotential α γ w t - umPDPotential α γ w s ≤ γ * o := by
  cases step with
  | atom h =>
      apply um_pd_atomic_step_accounting hα.le hγ _ hs h
      have hmr : (1 : ℝ) ≤ m := by exact_mod_cast hm
      nlinarith
  | waterFill D d hD hcount hhit hd _hbound =>
      rename_i s
      have hJ : 1 ≤ (D.filter (fun u => s.offline u = true)).card := by
        rw [Nat.succ_le_iff, Finset.card_pos]
        obtain ⟨u, hu, ho⟩ := hhit
        exact ⟨u, Finset.mem_filter.mpr ⟨hu, ho⟩⟩
      have hn : (D.card : ℝ) ≤ m := by exact_mod_cast hcount
      have hj : (1 : ℝ) ≤ (D.filter (fun u => s.offline u = true)).card := by exact_mod_cast hJ
      have hh := um_pd_water_fill hd.le hα.le hγ hn hj hcoeff
      have he := um_pd_nonresident_shift_change α γ w s D (fun _ => d) hD
      simp only [Finset.sum_const, nsmul_eq_mul] at he
      nlinarith
  | ghostCap G d hG hcount hoff hd _hbound =>
      rename_i s
      have ho : ((G.filter (fun u => s.offline u = true)).card : ℝ) ≤ k := by exact_mod_cast hoff
      have hg : (m : ℝ) * k + 1 ≤ G.card := by exact_mod_cast hcount
      have hh := um_pd_ghost_cap hd hα.le hγ ho hg hcoeff
      have he := um_pd_nonresident_shift_change α γ w s G (fun _ => -d) hG
      simp only [Finset.sum_const, nsmul_eq_mul] at he
      have hneg : -(α + 1) * d ≤ 0 := by nlinarith
      nlinarith
  | landlordTrim d hd hover hoff _hbound =>
      rename_i s
      have hh := um_pd_landlord_trim hα hγ hd hoff hover hbalance
      have he := um_pd_resident_trim_change α γ d b w s
      nlinarith

inductive UMPDProofRun {U : Type*} [Fintype U] [DecidableEq U]
    (b w : U → ℝ) (m k : ℕ) (opt on : ℝ) :
    UMPDState U → UMPDState U → ℝ → ℝ → Prop where
  | nil (s : UMPDState U) : UMPDProofRun b w m k opt on s s 0 0
  | cons {s t v : UMPDState U} {a o A O : ℝ} :
      UMPDProofStep b w m k opt on s t a o → UMPDProofRun b w m k opt on t v A O →
        UMPDProofRun b w m k opt on s v (a + A) (o + O)

theorem um_pd_proof_run_accounting {U : Type*} [Fintype U] [DecidableEq U]
    {b w : U → ℝ} (hb : ∀ u, 0 ≤ b u) (hw : ∀ u, 0 ≤ w u)
    {m k : ℕ} {opt on α γ : ℝ} (hm : 1 ≤ m) (hα : 0 < α) (hγ : 0 ≤ γ)
    (hcoeff : (α + 1) * m = γ) (hbalance : γ * opt = α * on)
    {s t : UMPDState U} {A O : ℝ} (hs : umPDValid w s)
    (run : UMPDProofRun b w m k opt on s t A O) :
    umPDValid w t ∧ A + umPDPotential α γ w t - umPDPotential α γ w s ≤ γ * O := by
  induction run with
  | nil => exact ⟨hs, by simp⟩
  | cons step _ ih =>
      have ht := um_pd_proof_step_valid hb hw hs step
      obtain ⟨hv, hh⟩ := ih ht
      have hstep := um_pd_proof_step_accounting hm hα hγ hcoeff hbalance hs step
      exact ⟨hv, by nlinarith⟩

theorem um_pd_proof_step_actual_bound {U : Type*} [Fintype U] [DecidableEq U]
    {b w : U → ℝ} {m k : ℕ} {opt on : ℝ}
    {s t : UMPDState U} {a o : ℝ} (step : UMPDProofStep b w m k opt on s t a o) :
    umPDRead w s t ≤ a := by
  have hz (s : UMPDState U) (D : Finset U) (δ : U → ℝ) : umPDRead w s (umPDShift s D δ) = 0 := by
    unfold umPDRead
    apply Finset.sum_eq_zero
    intro u _
    cases hs : s.virtual u <;> simp [umPDShift, hs]
  cases step with
  | atom h => exact um_pd_atomic_read_bound h
  | waterFill => simp [hz]
  | ghostCap => simp [hz]
  | landlordTrim => simp [hz]

theorem um_pd_proof_run_actual_bound {U : Type*} [Fintype U] [DecidableEq U]
    {b w : U → ℝ} (hw : ∀ u, 0 ≤ w u) {m k : ℕ} {opt on : ℝ}
    {s t : UMPDState U} {A O : ℝ} (run : UMPDProofRun b w m k opt on s t A O) :
    umPDRead w s t ≤ A := by
  induction run with
  | nil s =>
      unfold umPDRead
      apply le_of_eq
      apply Finset.sum_eq_zero
      intro u _
      cases s.virtual u <;> simp
  | @cons s t v a o A O step _ ih =>
      exact (um_pd_read_triangle w hw s t v).trans
        (add_le_add (um_pd_proof_step_actual_bound step) ih)

/-- Global Eq. 8.2 assembled from the six genuine atomic operations.  Each
round's physical cache is held fixed during the logical run, then synchronized
by evicting the old-minus-new set before reading the new-minus-old set. -/
theorem um_pd_full_trajectory_bound {U : Type*} [Fintype U] [DecidableEq U]
    (b w : U → ℝ) (hb : ∀ u, 0 ≤ b u) (hw : ∀ u, 0 ≤ w u)
    (m k n : ℕ) (opt on : ℝ) (hm : 1 ≤ m) (ho : 0 < opt)
    (hon : (m : ℝ) * opt < on)
    (state : ℕ → UMPDState U) (virtualRead offlineRead : ℕ → ℝ)
    (hstart : state 0 = umPDZero)
    (htrace : ∀ i < n, UMPDProofRun b w m k opt on
      (state i) (state (i + 1)) (virtualRead i) (offlineRead i))
    (hcap : ∀ i ≤ n, umVolume b (umPDVirtualSet (state i)) ≤ on) :
    (∀ i ≤ n, umPDValid w (state i) ∧
      0 ≤ umPDPotential (umPDAlpha m opt on) (umPDGamma m opt on) w (state i)) ∧
    (∑ i ∈ Finset.range n, umVolume w
      (umPDVirtualSet (state (i + 1)) \ umPDVirtualSet (state i))) ≤
        ∑ i ∈ Finset.range n, virtualRead i ∧
    (∑ i ∈ Finset.range n, virtualRead i) ≤
      umPDGamma m opt on * ∑ i ∈ Finset.range n, offlineRead i ∧
    (∀ i < n,
      (∀ E ⊆ umPDVirtualSet (state i) \ umPDVirtualSet (state (i + 1)),
        umVolume b (umPDVirtualSet (state i) \ E) ≤ on) ∧
      (∀ L ⊆ umPDVirtualSet (state (i + 1)) \ umPDVirtualSet (state i),
        umVolume b ((umPDVirtualSet (state i) ∩ umPDVirtualSet (state (i + 1))) ∪ L) ≤ on)) := by
  have hmr : (1 : ℝ) ≤ m := by exact_mod_cast hm
  obtain ⟨hα, hγ, hcoeff, hbalance⟩ := um_pd_coefficients (by linarith) ho hon
  have hvalid : ∀ i ≤ n, umPDValid w (state i) := by
    intro i hi
    induction i with
    | zero => rw [hstart]; exact fun u => ⟨le_rfl, hw u⟩
    | succ i ih =>
        exact (um_pd_proof_run_accounting hb hw hm hα hγ.le hcoeff hbalance
          (ih (by omega)) (htrace i (by omega))).1
  have hnonneg : ∀ i ≤ n,
      0 ≤ umPDPotential (umPDAlpha m opt on) (umPDGamma m opt on) w (state i) :=
    fun i hi => um_pd_global_nonnegative hα.le hγ.le w _ (hvalid i hi)
  refine ⟨fun i hi => ⟨hvalid i hi, hnonneg i hi⟩, ?_, ?_, ?_⟩
  · apply Finset.sum_le_sum
    intro i hi
    rw [← um_pd_read_physical_difference]
    exact um_pd_proof_run_actual_bound hw (htrace i (Finset.mem_range.mp hi))
  · apply um_potential_telescope n
      (fun i => umPDPotential (umPDAlpha m opt on) (umPDGamma m opt on) w (state i))
      virtualRead offlineRead (umPDGamma m opt on)
    · rw [hstart, um_pd_global_zero]
    · exact hnonneg n le_rfl
    · intro i hi
      exact (um_pd_proof_run_accounting hb hw hm hα hγ.le hcoeff hbalance
        (hvalid i (by omega)) (htrace i hi)).2
  · intro i hi
    obtain ⟨he, hl, _⟩ := um_evict_before_read_hard_peak hb
      (umPDVirtualSet (state i)) (umPDVirtualSet (state (i + 1)))
      (hcap i (by omega)) (hcap (i + 1) (by omega))
    exact ⟨he, hl⟩

theorem um_menu_missing_representatives {U : Type*} [Fintype U] [DecidableEq U]
    (s : UMPDState U) (menu : Finset (Finset U)) {m : ℕ}
    (hcount : menu.card ≤ m)
    (hmiss : ∀ proof ∈ menu, ∃ u ∈ proof, s.virtual u = false)
    (hoff : ∃ proof ∈ menu, ∀ u ∈ proof, s.offline u = true) :
    ∃ D : Finset U, D.card ≤ m ∧
      (∀ u ∈ D, s.virtual u = false) ∧
      (∀ proof ∈ menu, ∃ u ∈ D, u ∈ proof) ∧
      ∃ u ∈ D, s.offline u = true := by
  classical
  let chooseRep : {proof // proof ∈ menu} → U :=
    fun p => Classical.choose (hmiss p.val p.property)
  have hrep (p : {proof // proof ∈ menu}) : chooseRep p ∈ p.val ∧ s.virtual (chooseRep p) = false :=
    Classical.choose_spec (hmiss p.val p.property)
  let D : Finset U := Finset.univ.image chooseRep
  refine ⟨D, ?_, ?_, ?_, ?_⟩
  · exact (Finset.card_image_le.trans (by simpa using hcount))
  · intro u hu
    obtain ⟨p, _, rfl⟩ := Finset.mem_image.mp hu
    exact (hrep p).2
  · intro proof hp
    exact ⟨chooseRep ⟨proof, hp⟩, Finset.mem_image.mpr ⟨⟨proof, hp⟩, Finset.mem_univ _, rfl⟩,
      (hrep ⟨proof, hp⟩).1⟩
  · obtain ⟨proof, hp, hO⟩ := hoff
    refine ⟨chooseRep ⟨proof, hp⟩,
      Finset.mem_image.mpr ⟨⟨proof, hp⟩, Finset.mem_univ _, rfl⟩, ?_⟩
    exact hO _ (hrep ⟨proof, hp⟩).1

/-- The actual minimum-slack choice exists, has positive size, preserves all
credit bounds, and makes an atom tight; no oracle step-size premise is used. -/
theorem um_pd_minimum_slack {U : Type*} [DecidableEq U]
    (w r : U → ℝ) (D : Finset U) (hD : D.Nonempty)
    (hslack : ∀ u ∈ D, r u < w u) :
    ∃ d : ℝ, 0 < d ∧ (∀ u ∈ D, r u + d ≤ w u) ∧ ∃ u ∈ D, r u + d = w u := by
  classical
  let S := D.image (fun u => w u - r u)
  have hS : S.Nonempty := hD.image _
  let d := S.min' hS
  have hdmem : d ∈ S := Finset.min'_mem _ _
  obtain ⟨u, hu, hud⟩ := Finset.mem_image.mp hdmem
  refine ⟨d, ?_, ?_, u, hu, ?_⟩
  · have hh := hslack u hu
    dsimp [d] at hud ⊢
    linarith
  · intro v hv
    have hh : d ≤ w v - r v := Finset.min'_le _ _ (Finset.mem_image.mpr ⟨v, hv, rfl⟩)
    linarith
  · linarith

theorem um_pd_menu_water_fill_exists {U : Type*} [Fintype U] [DecidableEq U]
    (b w : U → ℝ) (m k : ℕ) (opt on : ℝ) (s : UMPDState U)
    (menu : Finset (Finset U)) (hcount : menu.card ≤ m)
    (hmiss : ∀ proof ∈ menu, ∃ u ∈ proof, s.virtual u = false)
    (hoff : ∃ proof ∈ menu, ∀ u ∈ proof, s.offline u = true)
    (hslack : ∀ u, s.virtual u = false → s.credit u < w u) :
    ∃ (D : Finset U) (d : ℝ), UMPDProofStep b w m k opt on s
      (umPDShift s D (fun _ => d)) 0 0 ∧
      0 < d ∧ (∃ u ∈ D, (umPDShift s D (fun _ => d)).credit u = w u) := by
  obtain ⟨D, hDc, hDv, _, hDo⟩ := um_menu_missing_representatives s menu hcount hmiss hoff
  have hD : D.Nonempty := by obtain ⟨u, hu, _⟩ := hDo; exact ⟨u, hu⟩
  obtain ⟨d, hd, hbound, u, hu, htight⟩ :=
    um_pd_minimum_slack w s.credit D hD (fun v hv => hslack v (hDv v hv))
  exact ⟨D, d, UMPDProofStep.waterFill s D d hDv hDc hDo hd hbound, hd,
    u, hu, by simpa [umPDShift, hu] using htight⟩

/-- Every round containing at least one fixed positive-weight virtual insertion
uses positive accounting fuel.  This bounds all unfinished prefixes as well
as completed runs, and is the numerical outer-loop termination argument. -/
theorem um_pd_positive_round_count {n : ℕ} {wmin γ optRead : ℝ}
    (virtualRead : ℕ → ℝ) (hwmin : 0 < wmin)
    (hround : ∀ i < n, wmin ≤ virtualRead i)
    (hbound : (∑ i ∈ Finset.range n, virtualRead i) ≤ γ * optRead) :
    (n : ℝ) ≤ γ * optRead / wmin := by
  apply (le_div_iff₀ hwmin).mpr
  have hh := Finset.sum_le_sum (fun i hi => hround i (Finset.mem_range.mp hi))
  simp only [Finset.sum_const, Finset.card_range, nsmul_eq_mul] at hh
  exact hh.trans hbound

theorem um_pd_proof_run_append {U : Type*} [Fintype U] [DecidableEq U]
    {b w : U → ℝ} {m k : ℕ} {opt on : ℝ} {s t v : UMPDState U} {A O A' O' : ℝ}
    (left : UMPDProofRun b w m k opt on s t A O)
    (right : UMPDProofRun b w m k opt on t v A' O') :
    UMPDProofRun b w m k opt on s v (A + A') (O + O') := by
  induction left with
  | nil => simpa using right
  | cons step _ ih => simpa [add_assoc] using UMPDProofRun.cons step (ih right)

/-- Tight insertion works for zero weights as well: its potential drop pays
exactly for its read, including the zero-cost case. -/
theorem um_pd_tight_load_exact {U : Type*} [Fintype U] [DecidableEq U]
    (w : U → ℝ) (s : UMPDState U) (u : U) (α γ : ℝ)
    (hv : s.virtual u = false) (hr : s.credit u = w u) :
    w u + umPDPotential α γ w (umPDSetAtom s u true (s.offline u) (w u)) -
      umPDPotential α γ w s = 0 := by
  have he := um_pd_set_atom_change α γ w s u true (s.offline u) (w u)
  rw [hv, hr] at he
  have hh := um_pd_tight_insertion α γ (w u) (s.offline u)
  linarith

/-- Saturate a finite set before asking for a positive minimum slack.  Only
genuine tight-insertion operations are used; credit and offline state persist. -/
theorem um_pd_tight_saturation_exists {U : Type*} [Fintype U] [DecidableEq U]
    (b w : U → ℝ) (hw : ∀ u, 0 ≤ w u) (m k : ℕ) (opt on : ℝ)
    (D : Finset U) (s : UMPDState U) (hs : umPDValid w s) :
    ∃ t A, UMPDProofRun b w m k opt on s t A 0 ∧ umPDValid w t ∧
      t.credit = s.credit ∧ t.offline = s.offline ∧
      (∀ u, s.virtual u = true → t.virtual u = true) ∧
      ∀ u ∈ D, t.virtual u = false → t.credit u < w u := by
  classical
  induction D using Finset.induction_on with
  | empty => exact ⟨s, 0, .nil s, hs, rfl, rfl, fun _ h => h, by simp⟩
  | @insert u D _ ih =>
      obtain ⟨t, A, run, ht, hc, ho, hv, hD⟩ := ih
      by_cases hu : t.virtual u = false ∧ t.credit u = w u
      · let v := umPDSetAtom t u true (t.offline u) (w u)
        have hcv : v.credit = t.credit := by
          funext x
          by_cases hx : x = u
          · subst x; simp [v, umPDSetAtom, hu.2]
          · simp [v, umPDSetAtom, hx]
        have hov : v.offline = t.offline := by
          funext x
          by_cases hx : x = u <;> simp [v, umPDSetAtom, hx]
        have hvv : ∀ x, t.virtual x = true → v.virtual x = true := by
          intro x hx
          by_cases he : x = u <;> simp [v, umPDSetAtom, he, hx]
        have step : UMPDProofStep b w m k opt on t v (w u) 0 :=
          .atom (.tightInsert t u hu.1 hu.2)
        refine ⟨v, A + w u, ?_, um_pd_atomic_step_valid hw ht
          (.tightInsert t u hu.1 hu.2), hcv.trans hc, hov.trans ho,
          fun x hx => hvv x (hv x hx), ?_⟩
        · simpa using um_pd_proof_run_append run (UMPDProofRun.cons step (.nil v))
        · intro x hx hfalse
          have hxu : x ≠ u := by
            intro he; subst x; simp [v, umPDSetAtom] at hfalse
          have hxt : t.virtual x = false := by
            simpa [v, umPDSetAtom, hxu] using hfalse
          rw [hcv]
          exact hD x (Finset.mem_of_mem_insert_of_ne hx hxu) hxt
      · refine ⟨t, A, run, ht, hc, ho, hv, ?_⟩
        intro x hx hfalse
        rcases Finset.mem_insert.mp hx with hxu | hxD
        · subst x
          exact lt_of_le_of_ne (ht u).2 (fun he => hu ⟨hfalse, he⟩)
        · exact hD x hxD hfalse

/-- A feasible menu either becomes served during saturation, or has a covered
representative set with strictly positive slack and an attained tight endpoint. -/
theorem um_pd_menu_saturated_water_fill {U : Type*} [Fintype U] [DecidableEq U]
    (b w : U → ℝ) (hw : ∀ u, 0 ≤ w u) (m k : ℕ) (opt on : ℝ)
    (s : UMPDState U) (hs : umPDValid w s) (menu : Finset (Finset U))
    (hcount : menu.card ≤ m)
    (hoff : ∃ P ∈ menu, ∀ u ∈ P, s.offline u = true) :
    ∃ t A, UMPDProofRun b w m k opt on s t A 0 ∧ umPDValid w t ∧
      ((∃ P ∈ menu, ∀ u ∈ P, t.virtual u = true) ∨
        ∃ D d, (∀ P ∈ menu, ∃ u ∈ D, u ∈ P) ∧
          UMPDProofStep b w m k opt on t (umPDShift t D (fun _ => d)) 0 0 ∧
          0 < d ∧ ∃ u ∈ D, (umPDShift t D (fun _ => d)).credit u = w u) := by
  classical
  obtain ⟨t, A, run, ht, _hc, ho, _hv, hslack⟩ :=
    um_pd_tight_saturation_exists b w hw m k opt on Finset.univ s hs
  refine ⟨t, A, run, ht, ?_⟩
  by_cases served : ∃ P ∈ menu, ∀ u ∈ P, t.virtual u = true
  · exact Or.inl served
  · right
    have hmiss : ∀ P ∈ menu, ∃ u ∈ P, t.virtual u = false := by
      intro P hp
      by_contra hn
      push Not at hn
      exact served ⟨P, hp, fun u hu => Bool.eq_true_of_not_eq_false (hn u hu)⟩
    have hoff' : ∃ P ∈ menu, ∀ u ∈ P, t.offline u = true := by simpa [ho] using hoff
    obtain ⟨D, hDc, hDv, hcover, hDo⟩ :=
      um_menu_missing_representatives t menu hcount hmiss hoff'
    have hD : D.Nonempty := by obtain ⟨u, hu, _⟩ := hDo; exact ⟨u, hu⟩
    obtain ⟨d, hd, hbound, u, hu, he⟩ := um_pd_minimum_slack w t.credit D hD
      (fun u hu => hslack u (Finset.mem_univ _) (hDv u hu))
    exact ⟨D, d, hcover, .waterFill t D d hDv hDc hDo hd hbound, hd,
      u, hu, by simpa [umPDShift, hu] using he⟩

def umPDOfflineSet {U : Type*} [Fintype U] (s : UMPDState U) : Finset U :=
  Finset.univ.filter (fun u => s.offline u = true)

noncomputable def umPDGhostSet {U : Type*} [Fintype U] (s : UMPDState U) : Finset U :=
  Finset.univ.filter (fun u => s.virtual u = false ∧ 0 < s.credit u)

/-- Ghost trimming terminates by the number of positive absent credits. -/
theorem um_pd_restore_ghost_cap {U : Type*} [Fintype U] [DecidableEq U]
    (b w : U → ℝ) (hb : ∀ u, 0 ≤ b u) (hw : ∀ u, 0 ≤ w u)
    (m k : ℕ) (opt on : ℝ) (fuel : ℕ) (s : UMPDState U) (hs : umPDValid w s)
    (hsize : (umPDGhostSet s).card ≤ fuel) (hoff : (umPDOfflineSet s).card ≤ k) :
    ∃ t, UMPDProofRun b w m k opt on s t 0 0 ∧ umPDValid w t ∧
      t.virtual = s.virtual ∧ t.offline = s.offline ∧ (umPDGhostSet t).card ≤ m * k := by
  classical
  induction fuel generalizing s with
  | zero => exact ⟨s, .nil s, hs, rfl, rfl, by omega⟩
  | succ fuel ih =>
      by_cases small : (umPDGhostSet s).card ≤ m * k
      · exact ⟨s, .nil s, hs, rfl, rfl, small⟩
      · let G := umPDGhostSet s
        have hG : G.Nonempty := Finset.card_pos.mp (by change 0 < (umPDGhostSet s).card; omega)
        obtain ⟨d, hd, hbound, u, hu, he⟩ := um_pd_minimum_slack s.credit (fun _ => 0) G hG
          (fun v hv => (Finset.mem_filter.mp hv).2.2)
        have hcredit : s.credit u = d := by linarith
        have hcount : m * k + 1 ≤ G.card := by dsimp [G]; omega
        have hGv : ∀ v ∈ G, s.virtual v = false := fun v hv => (Finset.mem_filter.mp hv).2.1
        have hGo : (G.filter (fun v => s.offline v = true)).card ≤ k :=
          (Finset.card_le_card (by intro v hv; simpa [umPDOfflineSet] using (Finset.mem_filter.mp hv).2)).trans hoff
        let t := umPDShift s G (fun _ => -d)
        have step : UMPDProofStep b w m k opt on s t 0 0 :=
          .ghostCap s G d hGv hcount hGo hd (fun v hv => by simpa using hbound v hv)
        have ht := um_pd_proof_step_valid hb hw hs step
        have hsub : umPDGhostSet t ⊆ G := by
          intro v hv
          have hv' : s.virtual v = false ∧ 0 < t.credit v := by
            simpa [umPDGhostSet, t, umPDShift] using hv
          have hc : t.credit v ≤ s.credit v := by
            dsimp [t, umPDShift]
            split_ifs <;> linarith
          exact Finset.mem_filter.mpr ⟨Finset.mem_univ _, hv'.1, lt_of_lt_of_le hv'.2 hc⟩
        have hnot : u ∉ umPDGhostSet t := by
          simp [umPDGhostSet, t, umPDShift, hu, hcredit]
        have hsuberase : umPDGhostSet t ⊆ G.erase u := by
          intro v hv
          exact Finset.mem_erase.mpr ⟨fun heq => hnot (heq ▸ hv), hsub hv⟩
        have hsmaller : (umPDGhostSet t).card ≤ fuel := by
          have hc := Finset.card_le_card hsuberase
          rw [Finset.card_erase_of_mem hu] at hc
          have hp := Finset.card_pos.mpr hG
          change G.card ≤ fuel + 1 at hsize
          omega
        obtain ⟨v, run, hv, hvv, hvo, hvg⟩ := ih t ht hsmaller
          (by change (umPDOfflineSet s).card ≤ k; exact hoff)
        exact ⟨v, by simpa using UMPDProofRun.cons step run, hv, hvv, hvo, hvg⟩

theorem um_pd_zero_evict_effects {U : Type*} [Fintype U] [DecidableEq U]
    (s : UMPDState U) (u : U) (hv : s.virtual u = true) :
    umPDVirtualSet (umPDSetAtom s u false (s.offline u) 0) = (umPDVirtualSet s).erase u ∧
    umPDGhostSet (umPDSetAtom s u false (s.offline u) 0) = umPDGhostSet s ∧
    (umPDSetAtom s u false (s.offline u) 0).offline = s.offline := by
  classical
  refine ⟨?_, ?_, ?_⟩
  · ext v
    by_cases he : v = u <;> simp [umPDVirtualSet, umPDSetAtom, he]
  · ext v
    by_cases he : v = u
    · subst v; simp [umPDGhostSet, umPDSetAtom, hv]
    · simp [umPDGhostSet, umPDSetAtom, he]
  · funext v
    by_cases he : v = u <;> simp [umPDSetAtom, he]

/-- A landlord reduction first removes an existing zero-credit resident, or
chooses the least credit/byte ratio and creates one. Each reduction removes a
resident, so the restoration loop has a finite combinatorial measure. -/
theorem um_pd_capacity_reduction {U : Type*} [Fintype U] [DecidableEq U]
    (b w : U → ℝ) (hb : ∀ u, 0 < b u) (hw : ∀ u, 0 ≤ w u)
    (m k : ℕ) (opt on : ℝ) (hon : 0 ≤ on) (s : UMPDState U) (hs : umPDValid w s)
    (hoff : umVolume b (umPDOfflineSet s) ≤ opt) (hover : on < umVolume b (umPDVirtualSet s)) :
    ∃ t, UMPDProofRun b w m k opt on s t 0 0 ∧ umPDValid w t ∧ t.offline = s.offline ∧
      umPDGhostSet t = umPDGhostSet s ∧ (umPDVirtualSet t).card < (umPDVirtualSet s).card := by
  classical
  by_cases zero : ∃ u, s.virtual u = true ∧ s.credit u = 0
  · obtain ⟨u, hv, hr⟩ := zero
    let t := umPDSetAtom s u false (s.offline u) 0
    have step : UMPDProofStep b w m k opt on s t 0 0 := .atom (.zeroEvict s u hv hr)
    obtain ⟨hV, hG, hO⟩ := um_pd_zero_evict_effects s u hv
    refine ⟨t, by simpa using UMPDProofRun.cons step (.nil t),
      um_pd_atomic_step_valid hw hs (.zeroEvict s u hv hr), hO, hG, ?_⟩
    rw [hV, Finset.card_erase_of_mem (by simp [umPDVirtualSet, hv])]
    have hp : 0 < (umPDVirtualSet s).card := Finset.card_pos.mpr ⟨u, by simp [umPDVirtualSet, hv]⟩
    omega
  · let V := umPDVirtualSet s
    have hV : V.Nonempty := by
      by_contra hn
      have he : V = ∅ := Finset.not_nonempty_iff_eq_empty.mp hn
      have hz : umVolume b V = 0 := by simp [he, umVolume]
      change on < umVolume b V at hover
      linarith
    have hpositive : ∀ u ∈ V, 0 < s.credit u := by
      intro u hu
      have hv : s.virtual u = true := (Finset.mem_filter.mp hu).2
      have hne : s.credit u ≠ 0 := fun hr => zero ⟨u, hv, hr⟩
      exact lt_of_le_of_ne (hs u).1 (Ne.symm hne)
    obtain ⟨d, hd, hbound, u, hu, he⟩ := um_pd_minimum_slack
      (fun v => s.credit v / b v) (fun _ => 0) V hV
      (fun v hv => div_pos (hpositive v hv) (hb v))
    have hD : ∀ v ∈ V, d * b v ≤ s.credit v := by
      intro v hv
      exact (le_div_iff₀ (hb v)).mp (by simpa using hbound v hv)
    have htight : d * b u = s.credit u := by
      have he' : d = s.credit u / b u := by linarith
      rw [he']
      exact div_mul_cancel₀ _ (ne_of_gt (hb u))
    let t := umPDShift s V (fun v => -d * b v)
    have hOff : umVolume b (V.filter (fun v => s.offline v = true)) ≤ opt :=
      (um_volume_mono (fun v => (hb v).le) (by
        intro v hv
        simpa [umPDOfflineSet] using (Finset.mem_filter.mp hv).2)).trans hoff
    have trim : UMPDProofStep b w m k opt on s t 0 0 :=
      .landlordTrim s d hd hover hOff hD
    have ht := um_pd_proof_step_valid (fun v => (hb v).le) hw hs trim
    have htu : t.credit u = 0 := by
      dsimp [t, umPDShift]
      rw [ite_eq_left hu]
      linarith
    have huv : t.virtual u = true := (Finset.mem_filter.mp hu).2
    let z := umPDSetAtom t u false (t.offline u) 0
    have evict : UMPDProofStep b w m k opt on t z 0 0 := .atom (.zeroEvict t u huv htu)
    obtain ⟨hzV, hzG, hzO⟩ := um_pd_zero_evict_effects t u huv
    have htG : umPDGhostSet t = umPDGhostSet s := by
      ext v
      cases hv : s.virtual v <;> simp [umPDGhostSet, t, umPDShift, V, umPDVirtualSet, hv]
    refine ⟨z, by simpa using UMPDProofRun.cons trim (UMPDProofRun.cons evict (.nil z)),
      um_pd_atomic_step_valid hw ht (.zeroEvict t u huv htu), hzO, hzG.trans htG, ?_⟩
    rw [hzV]
    change (V.erase u).card < V.card
    rw [Finset.card_erase_of_mem hu]
    have hp := Finset.card_pos.mpr hV
    omega

theorem um_pd_restore_resident_capacity {U : Type*} [Fintype U] [DecidableEq U]
    (b w : U → ℝ) (hb : ∀ u, 0 < b u) (hw : ∀ u, 0 ≤ w u)
    (m k : ℕ) (opt on : ℝ) (hon : 0 ≤ on) (fuel : ℕ) (s : UMPDState U)
    (hs : umPDValid w s) (hsize : (umPDVirtualSet s).card ≤ fuel)
    (hoff : umVolume b (umPDOfflineSet s) ≤ opt) :
    ∃ t, UMPDProofRun b w m k opt on s t 0 0 ∧ umPDValid w t ∧ t.offline = s.offline ∧
      umPDGhostSet t = umPDGhostSet s ∧ umVolume b (umPDVirtualSet t) ≤ on := by
  classical
  induction fuel generalizing s with
  | zero =>
      have he : umPDVirtualSet s = ∅ := Finset.card_eq_zero.mp (by omega)
      exact ⟨s, .nil s, hs, rfl, rfl, by simpa [he, umVolume] using hon⟩
  | succ fuel ih =>
      by_cases small : umVolume b (umPDVirtualSet s) ≤ on
      · exact ⟨s, .nil s, hs, rfl, rfl, small⟩
      · obtain ⟨t, run, ht, htO, htG, htcard⟩ :=
          um_pd_capacity_reduction b w hb hw m k opt on hon s hs hoff (lt_of_not_ge small)
        obtain ⟨v, rest, hv, hvO, hvG, hcap⟩ := ih t ht (by omega) (by simpa [umPDOfflineSet, htO] using hoff)
        exact ⟨v, by simpa using um_pd_proof_run_append run rest, hv, hvO.trans htO,
          hvG.trans htG, hcap⟩

def umPDStable {U : Type*} [Fintype U] (b w : U → ℝ) (m k : ℕ) (on : ℝ)
    (s : UMPDState U) : Prop :=
  umPDValid w s ∧ umVolume b (umPDVirtualSet s) ≤ on ∧ (umPDGhostSet s).card ≤ m * k

theorem um_pd_normalize_state {U : Type*} [Fintype U] [DecidableEq U]
    (b w : U → ℝ) (hb : ∀ u, 0 < b u) (hw : ∀ u, 0 ≤ w u)
    (m k : ℕ) (opt on : ℝ) (hon : 0 ≤ on) (s : UMPDState U) (hs : umPDValid w s)
    (hoff : umVolume b (umPDOfflineSet s) ≤ opt) (hoffcard : (umPDOfflineSet s).card ≤ k) :
    ∃ t, UMPDProofRun b w m k opt on s t 0 0 ∧ umPDStable b w m k on t ∧ t.offline = s.offline := by
  obtain ⟨v, first, hv, hvO, _hvG, hcap⟩ := um_pd_restore_resident_capacity b w hb hw m k opt on hon
    (umPDVirtualSet s).card s hs le_rfl hoff
  obtain ⟨t, rest, ht, htV, htO, hghost⟩ := um_pd_restore_ghost_cap b w (fun u => (hb u).le) hw
    m k opt on (umPDGhostSet v).card v hv le_rfl (by simpa [umPDOfflineSet, hvO] using hoffcard)
  exact ⟨t, by simpa using um_pd_proof_run_append first rest,
    ⟨ht, by simpa [umPDVirtualSet, htV] using hcap, hghost⟩, htO.trans hvO⟩

/-- Every unfinished feasible menu admits a finite positive-read round,
including normalization of both capacity invariants after its tight load. -/
theorem um_pd_menu_progress {U : Type*} [Fintype U] [DecidableEq U]
    (b w : U → ℝ) (hb : ∀ u, 0 < b u) (hw : ∀ u, 0 ≤ w u)
    (m k : ℕ) (opt on wmin : ℝ) (hon : 0 ≤ on) (hweight : ∀ u, wmin ≤ w u)
    (s : UMPDState U) (hs : umPDValid w s)
    (hoffcap : umVolume b (umPDOfflineSet s) ≤ opt) (hoffcard : (umPDOfflineSet s).card ≤ k)
    (menu : Finset (Finset U)) (hcount : menu.card ≤ m)
    (hoff : ∃ P ∈ menu, ∀ u ∈ P, s.offline u = true)
    (miss : ¬ ∃ P ∈ menu, ∀ u ∈ P, s.virtual u = true) :
    ∃ t A, UMPDProofRun b w m k opt on s t A 0 ∧ umPDStable b w m k on t ∧
      t.offline = s.offline ∧ wmin ≤ A := by
  classical
  have hload : ∃ t A, UMPDProofRun b w m k opt on s t A 0 ∧ umPDValid w t ∧
      t.offline = s.offline ∧ wmin ≤ A := by
    by_cases tight : ∃ u, s.virtual u = false ∧ s.credit u = w u
    · obtain ⟨u, hv, hr⟩ := tight
      let t := umPDSetAtom s u true (s.offline u) (w u)
      have atom := UMPDAtomicStep.tightInsert s u hv hr
      have run : UMPDProofRun b w m k opt on s t (w u) 0 := by
        simpa using (UMPDProofRun.cons
          (UMPDProofStep.atom (b := b) (m := m) (k := k) (opt := opt) (on := on) atom) (.nil t))
      exact ⟨t, w u, run,
        um_pd_atomic_step_valid hw hs atom, by simp [t, umPDSetAtom], hweight u⟩
    · have hslack : ∀ u, s.virtual u = false → s.credit u < w u := by
        intro u hv
        exact lt_of_le_of_ne (hs u).2 (fun hr => tight ⟨u, hv, hr⟩)
      have hmiss : ∀ P ∈ menu, ∃ u ∈ P, s.virtual u = false := by
        intro P hP
        by_contra hn
        push Not at hn
        exact miss ⟨P, hP, fun u hu => Bool.eq_true_of_not_eq_false (hn u hu)⟩
      obtain ⟨D, hDc, hDv, _hcover, hDo⟩ := um_menu_missing_representatives s menu hcount hmiss hoff
      have hD : D.Nonempty := by obtain ⟨u, hu, _⟩ := hDo; exact ⟨u, hu⟩
      obtain ⟨d, hd, hbound, u, hu, he⟩ := um_pd_minimum_slack w s.credit D hD
        (fun v hv => hslack v (hDv v hv))
      let v := umPDShift s D (fun _ => d)
      have raise : UMPDProofStep b w m k opt on s v 0 0 :=
        .waterFill s D d hDv hDc hDo hd hbound
      have hv := um_pd_proof_step_valid (fun u => (hb u).le) hw hs raise
      have hvtight : v.credit u = w u := by simpa [v, umPDShift, hu] using he
      have hvabsent : v.virtual u = false := hDv u hu
      let t := umPDSetAtom v u true (v.offline u) (w u)
      have atom := UMPDAtomicStep.tightInsert v u hvabsent hvtight
      have run : UMPDProofRun b w m k opt on s t (w u) 0 := by
        simpa using (UMPDProofRun.cons raise (UMPDProofRun.cons
          (UMPDProofStep.atom (b := b) (m := m) (k := k) (opt := opt) (on := on) atom) (.nil t)))
      exact ⟨t, w u, run,
        um_pd_atomic_step_valid hw hv atom, by simp [t, v, umPDSetAtom, umPDShift], hweight u⟩
  obtain ⟨v, A, first, hv, hvO, hA⟩ := hload
  obtain ⟨t, rest, ht, htO⟩ := um_pd_normalize_state b w hb hw m k opt on hon v hv
    (by simpa [umPDOfflineSet, hvO] using hoffcap) (by simpa [umPDOfflineSet, hvO] using hoffcard)
  exact ⟨t, A, by simpa using um_pd_proof_run_append first rest, ht, htO.trans hvO, hA⟩

/-- Bounded positive-read prefixes force termination; no execution trace is
assumed. Capacity and ghost normalization are constructed by the lemmas above. -/
theorem um_pd_menu_service_with_min_weight {U : Type*} [Fintype U] [DecidableEq U]
    (b w : U → ℝ) (hb : ∀ u, 0 < b u) (hw : ∀ u, 0 ≤ w u)
    (m k : ℕ) (opt on wmin : ℝ) (hm : 1 ≤ m) (ho : 0 < opt) (hon : (m : ℝ) * opt < on)
    (hmin : 0 < wmin) (hweight : ∀ u, wmin ≤ w u)
    (s : UMPDState U) (hs : umPDStable b w m k on s)
    (hoffcap : umVolume b (umPDOfflineSet s) ≤ opt) (hoffcard : (umPDOfflineSet s).card ≤ k)
    (menu : Finset (Finset U)) (hcount : menu.card ≤ m)
    (hoff : ∃ P ∈ menu, ∀ u ∈ P, s.offline u = true) :
    ∃ t A, UMPDProofRun b w m k opt on s t A 0 ∧ umPDStable b w m k on t ∧
      t.offline = s.offline ∧ ∃ P ∈ menu, ∀ u ∈ P, t.virtual u = true := by
  classical
  have hmr : (1 : ℝ) ≤ m := by exact_mod_cast hm
  have hon0 : 0 ≤ on := by nlinarith
  obtain ⟨hα, hγ, hcoeff, hbalance⟩ := um_pd_coefficients (by linarith) ho hon
  by_contra hnot
  have hbuild : ∀ n : ℕ, ∃ t A, UMPDProofRun b w m k opt on s t A 0 ∧
      umPDStable b w m k on t ∧ t.offline = s.offline ∧ (n : ℝ) * wmin ≤ A := by
    intro n
    induction n with
    | zero => exact ⟨s, 0, .nil s, hs, rfl, by simp⟩
    | succ n ih =>
        obtain ⟨v, A, first, hv, hvO, hA⟩ := ih
        have hmiss : ¬ ∃ P ∈ menu, ∀ u ∈ P, v.virtual u = true :=
          fun h => hnot ⟨v, A, first, hv, hvO, h⟩
        obtain ⟨t, B, rest, ht, htO, hB⟩ := um_pd_menu_progress b w hb hw m k opt on wmin hon0
          hweight v hv.1 (by simpa [umPDOfflineSet, hvO] using hoffcap)
          (by simpa [umPDOfflineSet, hvO] using hoffcard) menu hcount (by simpa [hvO] using hoff) hmiss
        refine ⟨t, A + B, ?_, ht, htO.trans hvO, ?_⟩
        · simpa using um_pd_proof_run_append first rest
        · rw [Nat.cast_add, Nat.cast_one]; nlinarith
  obtain ⟨N, hN⟩ := exists_nat_gt (umPDPotential (umPDAlpha m opt on) (umPDGamma m opt on) w s / wmin)
  obtain ⟨t, A, run, ht, _htO, hA⟩ := hbuild N
  have haccount := (um_pd_proof_run_accounting (fun u => (hb u).le) hw hm hα hγ.le hcoeff hbalance hs.1 run).2
  have hnonneg := um_pd_global_nonnegative hα.le hγ.le w t ht.1
  have hlarge := (div_lt_iff₀ hmin).mp hN
  nlinarith

theorem um_pd_menu_service_exists {U : Type*} [Fintype U] [DecidableEq U]
    (b w : U → ℝ) (hb : ∀ u, 0 < b u) (hw : ∀ u, 0 < w u)
    (m k : ℕ) (opt on : ℝ) (hm : 1 ≤ m) (ho : 0 < opt) (hon : (m : ℝ) * opt < on)
    (s : UMPDState U) (hs : umPDStable b w m k on s)
    (hoffcap : umVolume b (umPDOfflineSet s) ≤ opt) (hoffcard : (umPDOfflineSet s).card ≤ k)
    (menu : Finset (Finset U)) (hcount : menu.card ≤ m)
    (hoff : ∃ P ∈ menu, ∀ u ∈ P, s.offline u = true) :
    ∃ t A, UMPDProofRun b w m k opt on s t A 0 ∧ umPDStable b w m k on t ∧
      t.offline = s.offline ∧ ∃ P ∈ menu, ∀ u ∈ P, t.virtual u = true := by
  classical
  by_cases served : ∃ P ∈ menu, ∀ u ∈ P, s.virtual u = true
  · exact ⟨s, 0, .nil s, hs, rfl, served⟩
  · have hoff' := hoff
    obtain ⟨P, hP, _⟩ := hoff
    have hPne : P.Nonempty := by
      by_contra hn
      have he := Finset.not_nonempty_iff_eq_empty.mp hn
      exact served ⟨P, hP, by simp [he]⟩
    obtain ⟨u, _⟩ := hPne
    obtain ⟨wmin, hmin, hbound, _⟩ := um_pd_minimum_slack w (fun _ => 0) Finset.univ
      ⟨u, Finset.mem_univ _⟩ (fun v _ => hw v)
    exact um_pd_menu_service_with_min_weight b w hb (fun u => (hw u).le) m k opt on wmin hm ho hon
      hmin (fun v => by simpa using hbound v (Finset.mem_univ _)) s hs hoffcap hoffcard menu hcount hoff'

theorem um_pd_offline_sync_atom {U : Type*} [Fintype U] [DecidableEq U]
    (b w : U → ℝ) (m k : ℕ) (opt on : ℝ) (s : UMPDState U) (u : U) (bit : Bool) :
    UMPDProofRun b w m k opt on s (umPDSetAtom s u (s.virtual u) bit (s.credit u)) 0
      (if s.offline u = false ∧ bit = true then w u else 0) := by
  cases ho : s.offline u <;> cases bit
  · have heq : umPDSetAtom s u (s.virtual u) false (s.credit u) = s := by
      ext v <;> by_cases hv : v = u <;> simp_all [umPDSetAtom]
    simpa [heq, ho] using (UMPDProofRun.nil (b := b) (w := w) (m := m) (k := k)
      (opt := opt) (on := on) s)
  · simpa [ho] using UMPDProofRun.cons (UMPDProofStep.atom
      (b := b) (m := m) (k := k) (opt := opt) (on := on) (UMPDAtomicStep.offlineLoad s u ho))
      (.nil (umPDSetAtom s u (s.virtual u) true (s.credit u)))
  · simpa [ho] using UMPDProofRun.cons (UMPDProofStep.atom
      (b := b) (m := m) (k := k) (opt := opt) (on := on) (UMPDAtomicStep.offlineEvict s u ho))
      (.nil (umPDSetAtom s u (s.virtual u) false (s.credit u)))
  · have heq : umPDSetAtom s u (s.virtual u) true (s.credit u) = s := by
      ext v <;> by_cases hv : v = u <;> simp_all [umPDSetAtom]
    simpa [heq, ho] using (UMPDProofRun.nil (b := b) (w := w) (m := m) (k := k)
      (opt := opt) (on := on) s)

theorem um_pd_offline_sync_finite {U : Type*} [Fintype U] [DecidableEq U]
    (b w : U → ℝ) (m k : ℕ) (opt on : ℝ) (s : UMPDState U)
    (target : U → Bool) (D : Finset U) :
    ∃ t, UMPDProofRun b w m k opt on s t 0
        (∑ u ∈ D, if s.offline u = false ∧ target u = true then w u else 0) ∧
      t.virtual = s.virtual ∧ t.credit = s.credit ∧
      ∀ u, t.offline u = if u ∈ D then target u else s.offline u := by
  classical
  induction D using Finset.induction_on with
  | empty => exact ⟨s, by simpa using UMPDProofRun.nil s, rfl, rfl, by simp⟩
  | @insert u D hu ih =>
      obtain ⟨v, first, hvV, hvC, hvO⟩ := ih
      let t := umPDSetAtom v u (v.virtual u) (target u) (v.credit u)
      have hvo : v.offline u = s.offline u := by simpa [hu] using hvO u
      refine ⟨t, ?_, ?_, ?_, ?_⟩
      · simpa [Finset.sum_insert hu, hvo, add_comm] using um_pd_proof_run_append first
          (um_pd_offline_sync_atom b w m k opt on v u (target u))
      · simpa [t, umPDSetAtom] using hvV
      · simpa [t, umPDSetAtom] using hvC
      · intro x
        by_cases hx : x = u
        · subst x; simp [t, umPDSetAtom]
        · simpa [t, umPDSetAtom, hx] using hvO x

theorem um_pd_offline_sync_run {U : Type*} [Fintype U] [DecidableEq U]
    (b w : U → ℝ) (_hw : ∀ u, 0 ≤ w u) (m k : ℕ) (opt on : ℝ)
    (s : UMPDState U) (hs : umPDStable b w m k on s) (target : Finset U) :
    ∃ t, UMPDProofRun b w m k opt on s t 0 (umVolume w (target \ umPDOfflineSet s)) ∧
      umPDStable b w m k on t ∧ umPDOfflineSet t = target := by
  classical
  obtain ⟨t, run, htV, htC, htO⟩ := um_pd_offline_sync_finite b w m k opt on s
    (fun u => decide (u ∈ target)) Finset.univ
  have hread : (∑ u : U, if s.offline u = false ∧ decide (u ∈ target) = true then w u else 0) =
      umVolume w (target \ umPDOfflineSet s) := by
    have he : target \ umPDOfflineSet s = Finset.univ.filter
        (fun u => s.offline u = false ∧ decide (u ∈ target) = true) := by
      ext u
      cases ho : s.offline u <;> simp [umPDOfflineSet, ho]
    rw [he, umVolume, Finset.sum_filter]
  have hvalid : umPDValid w t := by simpa only [umPDValid, htC] using hs.1
  refine ⟨t, by simpa only [hread] using run, ?_, ?_⟩
  · exact ⟨hvalid, by simpa [umPDVirtualSet, htV] using hs.2.1,
      by simpa [umPDGhostSet, htV, htC] using hs.2.2⟩
  · ext u
    simp [umPDOfflineSet, htO u]

def umPDRetractSet {U : Type*} [DecidableEq U] (s : UMPDState U) (dead : Finset U) : UMPDState U :=
  ⟨fun u => if u ∈ dead then false else s.virtual u,
    fun u => if u ∈ dead then false else s.offline u,
    fun u => if u ∈ dead then 0 else s.credit u⟩

theorem um_pd_retract_set_run {U : Type*} [Fintype U] [DecidableEq U]
    (b w : U → ℝ) (m k : ℕ) (opt on : ℝ) (s : UMPDState U) (dead : Finset U) :
    UMPDProofRun b w m k opt on s (umPDRetractSet s dead) 0 0 := by
  classical
  induction dead using Finset.induction_on with
  | empty => simpa [umPDRetractSet] using (UMPDProofRun.nil (b := b) (w := w) (m := m) (k := k)
      (opt := opt) (on := on) s)
  | @insert u dead _ ih =>
      have he : umPDSetAtom (umPDRetractSet s dead) u false false 0 = umPDRetractSet s (insert u dead) := by
        ext v <;> by_cases hv : v = u <;> simp [umPDSetAtom, umPDRetractSet, hv]
      have step := UMPDProofStep.atom (b := b) (m := m) (k := k) (opt := opt) (on := on)
        (UMPDAtomicStep.retract (w := w) (umPDRetractSet s dead) u)
      simpa [he] using um_pd_proof_run_append ih (UMPDProofRun.cons step (.nil _))

theorem um_pd_retract_set_stable {U : Type*} [Fintype U] [DecidableEq U]
    (b w : U → ℝ) (hb : ∀ u, 0 ≤ b u) (hw : ∀ u, 0 ≤ w u)
    (m k : ℕ) (on : ℝ) (s : UMPDState U) (hs : umPDStable b w m k on s) (dead : Finset U) :
    umPDStable b w m k on (umPDRetractSet s dead) ∧
      umPDOfflineSet (umPDRetractSet s dead) = umPDOfflineSet s \ dead := by
  classical
  have hV : umPDVirtualSet (umPDRetractSet s dead) ⊆ umPDVirtualSet s := by
    intro u hu
    by_cases hd : u ∈ dead
    · simp [umPDVirtualSet, umPDRetractSet, hd] at hu
    · simpa [umPDVirtualSet, umPDRetractSet, hd] using hu
  have hG : umPDGhostSet (umPDRetractSet s dead) ⊆ umPDGhostSet s := by
    intro u hu
    by_cases hd : u ∈ dead
    · simp [umPDGhostSet, umPDRetractSet, hd] at hu
    · simpa [umPDGhostSet, umPDRetractSet, hd] using hu
  refine ⟨⟨?_, (um_volume_mono hb hV).trans hs.2.1, (Finset.card_le_card hG).trans hs.2.2⟩, ?_⟩
  · intro u
    by_cases hd : u ∈ dead
    · simpa [umPDRetractSet, hd] using And.intro (le_rfl : (0 : ℝ) ≤ 0) (hw u)
    · simpa [umPDRetractSet, hd] using hs.1 u
  · ext u
    by_cases hd : u ∈ dead <;> simp [umPDOfflineSet, umPDRetractSet, hd]

structure UMUnionPhaseState (U : Type*) where
  cache : Finset U
  reads : ℝ

inductive UMMenuUnionEvent (U : Type*) where
  | menu (proofs : Finset (Finset U))
  | revision (dead : Finset U)

structure UMMenuUnionState (U : Type*) extends UMUnionPhaseState U where
  fresh : Bool
  pureResets : ℕ
  revisions : ℕ

def umMenuUnionZero {U : Type*} : UMMenuUnionState U :=
  ⟨⟨∅, 0⟩, true, 0, 0⟩

/-- A resident proof is a complete hit, even after a revision.  The next miss
after a revision starts a fresh phase; hits never purchase unused alternatives. -/
noncomputable def umMenuAwareUnionStep {U : Type*} [DecidableEq U]
    (b w : U → ℝ) (on : ℝ) (s : UMMenuUnionState U)
    (event : UMMenuUnionEvent U) : UMMenuUnionState U := by
  classical
  exact match event with
  | .revision dead =>
      ⟨⟨s.cache \ dead, s.reads⟩, true, s.pureResets, s.revisions + 1⟩
  | .menu menu =>
      if ∃ P ∈ menu, P ⊆ s.cache then s
      else
        let union := menu.biUnion id
        if s.fresh = true then
          ⟨⟨union, s.reads + umVolume w union⟩, false, s.pureResets, s.revisions⟩
        else if umVolume b (s.cache ∪ union) ≤ on then
          ⟨⟨s.cache ∪ union, s.reads + umVolume w (union \ s.cache)⟩,
            s.fresh, s.pureResets, s.revisions⟩
        else
          ⟨⟨union, s.reads + umVolume w union⟩, false, s.pureResets + 1, s.revisions⟩

noncomputable def umMenuAwareUnionRun {U : Type*} [DecidableEq U]
    (b w : U → ℝ) (on : ℝ) (events : List (UMMenuUnionEvent U)) : UMMenuUnionState U :=
  events.foldl (umMenuAwareUnionStep b w on) umMenuUnionZero

theorem um_menu_aware_hit_unchanged {U : Type*} [DecidableEq U]
    (b w : U → ℝ) (on : ℝ) (s : UMMenuUnionState U) (menu : Finset (Finset U))
    (hit : ∃ P ∈ menu, P ⊆ s.cache) :
    umMenuAwareUnionStep b w on s (.menu menu) = s := by
  classical
  simp [umMenuAwareUnionStep, hit]

theorem um_menu_aware_revision_boundary {U : Type*} [DecidableEq U]
    (b w : U → ℝ) (on : ℝ) (s : UMMenuUnionState U) (dead : Finset U) :
    (umMenuAwareUnionStep b w on s (.revision dead)).cache = s.cache \ dead ∧
    (umMenuAwareUnionStep b w on s (.revision dead)).reads = s.reads ∧
    (umMenuAwareUnionStep b w on s (.revision dead)).fresh = true := by
  exact ⟨rfl, rfl, rfl⟩

theorem um_menu_aware_step_capacity {U : Type*} [DecidableEq U]
    (b w : U → ℝ) (hb : ∀ u, 0 ≤ b u) (on : ℝ) (s : UMMenuUnionState U)
    (event : UMMenuUnionEvent U) (hs : umVolume b s.cache ≤ on)
    (hmenu : ∀ menu, event = .menu menu → umVolume b (menu.biUnion id) ≤ on) :
    umVolume b (umMenuAwareUnionStep b w on s event).cache ≤ on := by
  classical
  cases event with
  | revision dead => exact (um_volume_mono hb Finset.sdiff_subset).trans hs
  | menu menu =>
      simp only [umMenuAwareUnionStep]
      split_ifs with hit fresh fits
      · exact hs
      · exact hmenu menu rfl
      · exact fits
      · exact hmenu menu rfl

/-- A skipped-hit machine supplies a missing atom without any selector premise.
Every earlier resident prefix is disjoint from this singleton. -/
theorem um_menu_miss_selected_atom {U : Type*} [DecidableEq U]
    (cache offline : Finset U) (menu : Finset (Finset U))
    (miss : ¬ ∃ P ∈ menu, P ⊆ cache)
    (serve : ∃ P ∈ menu, P ⊆ offline) :
    ∃ u, u ∈ offline ∧ u ∈ menu.biUnion id ∧ u ∉ cache ∧
      ∀ residentPrefix ⊆ cache, Disjoint ({u} : Finset U) residentPrefix := by
  classical
  obtain ⟨P, hP, hO⟩ := serve
  have hn : ¬ P ⊆ cache := fun h => miss ⟨P, hP, h⟩
  obtain ⟨u, hu, hc⟩ := Finset.not_subset.mp hn
  exact ⟨u, hO hu, Finset.mem_biUnion.mpr ⟨P, hP, hu⟩, hc,
    fun residentPrefix hp => Finset.disjoint_singleton_left.mpr (fun h => hc (hp h))⟩

theorem um_menu_miss_density_from_min_weight {U : Type*} [DecidableEq U]
    (b w : U → ℝ) (hb : ∀ u, 0 ≤ b u) (cache offline : Finset U)
    (menu : Finset (Finset U)) {W wmin : ℝ} (hmin : 0 < wmin) (hW : 0 ≤ W)
    (hweight : ∀ u ∈ menu.biUnion id, wmin ≤ w u)
    (hbytes : umVolume b (menu.biUnion id) ≤ W)
    (miss : ¬ ∃ P ∈ menu, P ⊆ cache) (serve : ∃ P ∈ menu, P ⊆ offline) :
    ∃ u, u ∈ offline ∧ u ∉ cache ∧ u ∈ menu.biUnion id ∧
      umVolume b (menu.biUnion id \ cache) ≤ (W / wmin) * w u := by
  obtain ⟨u, ho, hu, hc, _⟩ := um_menu_miss_selected_atom cache offline menu miss serve
  refine ⟨u, ho, hc, hu, ?_⟩
  calc
    _ ≤ W := (um_volume_mono hb Finset.sdiff_subset).trans hbytes
    _ = (W / wmin) * wmin := (div_mul_cancel₀ W (ne_of_gt hmin)).symm
    _ ≤ _ := mul_le_mul_of_nonneg_left (hweight u hu) (div_nonneg hW hmin.le)

def umTwelveAlternativeMenus : List (Finset (Finset ℕ)) :=
  (List.range 12).map (fun t => {{0}, {t + 1}})

def umTwelveOfflineCache (t : ℕ) : Finset ℕ := if t = 0 then ∅ else {0}

theorem um_twelve_offline_trajectory :
    umTwelveOfflineCache 0 = ∅ ∧
    (∀ t, umVolume (fun _ : ℕ => (1 : ℝ)) (umTwelveOfflineCache t) ≤ 1) ∧
    (∀ t : ℕ, ∃ P ∈ ({{0}, {t + 1}} : Finset (Finset ℕ)), P ⊆ umTwelveOfflineCache (t + 1)) ∧
    (∑ t ∈ Finset.range 12, umVolume (fun _ : ℕ => (1 : ℝ))
      (umTwelveOfflineCache (t + 1) \ umTwelveOfflineCache t)) = 1 ∧
    (6 : ℝ) / ((6 - 2) / 2 - 1) * 1 + 6 * (1 + 0) = 12 := by
  refine ⟨rfl, ?_, ?_, ?_, by norm_num⟩
  · intro t
    by_cases ht : t = 0 <;> simp [umTwelveOfflineCache, ht, umVolume]
  · intro t
    exact ⟨{0}, by simp, by simp [umTwelveOfflineCache]⟩
  · norm_num [umTwelveOfflineCache, umVolume, Finset.sum_range_succ]

theorem um_menu_aware_twelve_hits_witness :
    (umMenuAwareUnionRun (fun _ : ℕ => 1) (fun _ => 1) 6
      (umTwelveAlternativeMenus.map UMMenuUnionEvent.menu)).reads = 2 := by
  norm_num [umMenuAwareUnionRun, umTwelveAlternativeMenus, List.range_succ,
    umMenuAwareUnionStep, umMenuUnionZero, umVolume, Finset.sum_insert]

noncomputable def umUnionPhaseStep {U : Type*} [DecidableEq U]
    (b w : U → ℝ) (cap : ℝ) (revision : Bool) (menuUnion : Finset U)
    (s : UMUnionPhaseState U) : UMUnionPhaseState U :=
  if revision = true ∨ cap < umVolume b (s.cache ∪ menuUnion) then
    ⟨menuUnion, s.reads + umVolume w menuUnion⟩ else
    ⟨s.cache ∪ menuUnion, s.reads + umVolume w (menuUnion \ s.cache)⟩

noncomputable def umRepeatedRevisionState : ℕ → UMUnionPhaseState Unit
  | 0 => ⟨{()}, 1⟩
  | n + 1 => umUnionPhaseStep (fun _ => 1) (fun _ => 1) 3 true {()}
      (umRepeatedRevisionState n)

theorem um_hit_loading_twelve_menus_obstruction :
    (umTwelveAlternativeMenus.foldl
      (fun s menu => umUnionPhaseStep (fun _ : ℕ => 1) (fun _ => 1) 6 false
        (menu.biUnion id) s) ⟨∅, 0⟩).reads = 15 ∧
    (2 : ℝ) ≤ 12 ∧ (12 : ℝ) < 15 := by
  norm_num [umTwelveAlternativeMenus, List.range_succ, umUnionPhaseStep,
    umVolume, Finset.sum_insert, Finset.sdiff_eq_filter, Finset.filter_insert, Finset.filter_singleton]

theorem um_revision_union_actual_reads (n : ℕ) :
    (umRepeatedRevisionState n).cache = {()} ∧
    (umRepeatedRevisionState n).reads = (n : ℝ) + 1 := by
  induction n with
  | zero => exact ⟨rfl, by norm_num [umRepeatedRevisionState]⟩
  | succ n ih =>
      simp [umRepeatedRevisionState, umUnionPhaseStep, umVolume, ih.2]

theorem um_revision_union_no_reset_term_counterexample :
    (umRepeatedRevisionState 6).reads = 7 ∧
    (3 : ℝ) / (((3 : ℝ) - 1) / 1 - 1) * 1 + 3 <
      (umRepeatedRevisionState 6).reads ∧
    umVolume (fun _ : Unit => (1 : ℝ)) ({()} : Finset Unit) ≤ 1 := by
  rw [(um_revision_union_actual_reads 6).2]
  norm_num [umVolume]

def umOfflineSeen {U : Type*} [DecidableEq U] (O : ℕ → Finset U) (n : ℕ) : Finset U :=
  O 0 ∪ umBundlePrefix (fun i => O (i + 1)) n

theorem um_offline_cache_in_seen {U : Type*} [DecidableEq U]
    (O : ℕ → Finset U) {i n : ℕ} (hi : i ≤ n) : O i ⊆ umOfflineSeen O n := by
  cases i with
  | zero => exact Finset.subset_union_left
  | succ i =>
      exact (um_bundle_in_prefix (fun j => O (j + 1)) (i := i) (n := n) (by omega)).trans
        Finset.subset_union_right

theorem um_offline_seen_read_budget {U : Type*} [DecidableEq U]
    (w : U → ℝ) (hw : ∀ u, 0 ≤ w u) (O : ℕ → Finset U) (n : ℕ) :
    umVolume w (umOfflineSeen O n) ≤ umVolume w (O 0) +
      ∑ i ∈ Finset.range n, umVolume w (O (i + 1) \ O i) := by
  induction n with
  | zero => simp [umOfflineSeen, umBundlePrefix]
  | succ n ih =>
      have heq : umOfflineSeen O (n + 1) = umOfflineSeen O n ∪ O (n + 1) := by
        simp [umOfflineSeen, umBundlePrefix, Finset.union_assoc]
      have hincl : O (n + 1) \ umOfflineSeen O n ⊆ O (n + 1) \ O n := by
        intro u hu
        obtain ⟨hnew, hold⟩ := Finset.mem_sdiff.mp hu
        exact Finset.mem_sdiff.mpr ⟨hnew, fun hh => hold (um_offline_cache_in_seen O le_rfl hh)⟩
      have hh := um_volume_mono hw hincl
      rw [heq, um_volume_union_increment, Finset.sum_range_succ]
      linarith

theorem um_disjoint_bundle_volume {U : Type*} [DecidableEq U]
    (w : U → ℝ) (selected : ℕ → Finset U) (n : ℕ)
    (hdisj : ∀ i < n, Disjoint (selected i) (umBundlePrefix selected i)) :
    (∑ i ∈ Finset.range n, umVolume w (selected i)) = umVolume w (umBundlePrefix selected n) := by
  rw [um_context_prefix_dedup_exact]
  apply Finset.sum_congr rfl
  intro i hi
  have heq : selected i \ umBundlePrefix selected i = selected i := by
    ext u
    simp only [Finset.mem_sdiff]
    constructor
    · exact And.left
    · intro hu
      exact ⟨hu, fun hp => Finset.disjoint_left.mp (hdisj i (Finset.mem_range.mp hi)) hu hp⟩
  rw [heq]

/-- OPT must pay for every selected atom not present at the phase start.
Disjoint arrival blocks ensure each selected atom is charged at most once;
arbitrary intervening offline evictions and reloads are permitted. -/
theorem um_union_phase_offline_charge {U : Type*} [DecidableEq U]
    (w : U → ℝ) (hw : ∀ u, 0 ≤ w u) (selected O : ℕ → Finset U) (n : ℕ)
    (hdisj : ∀ i < n, Disjoint (selected i) (umBundlePrefix selected i))
    (hserve : ∀ i < n, selected i ⊆ O (i + 1)) :
    (∑ i ∈ Finset.range n, umVolume w (selected i)) ≤ umVolume w (O 0) +
      ∑ i ∈ Finset.range n, umVolume w (O (i + 1) \ O i) := by
  rw [um_disjoint_bundle_volume w selected n hdisj]
  have hincl : umBundlePrefix selected n ⊆ umOfflineSeen O n := by
    have hall : ∀ r ≤ n, umBundlePrefix selected r ⊆ umOfflineSeen O n := by
      intro r hr
      induction r with
      | zero => simp [umBundlePrefix]
      | succ r ih =>
          rw [umBundlePrefix]
          exact Finset.union_subset (ih (by omega))
            ((hserve r (by omega)).trans (um_offline_cache_in_seen O (by omega)))
    exact hall n le_rfl
  exact (um_volume_mono hw hincl).trans (um_offline_seen_read_budget w hw O n)

/-- A pure interval's Δ charge is derived from overflow, κ, disjoint arrivals,
and an actual offline cache path, rather than assumed as a competitive bound. -/
theorem um_union_pure_interval_delta {U : Type*} [DecidableEq U]
    (b w : U → ℝ) (hw : ∀ u, 0 ≤ w u)
    (arrivals selected O : ℕ → Finset U) (n : ℕ) {on W κ Copt : ℝ}
    (hκ : 0 < κ)
    (hover : on - W < ∑ i ∈ Finset.range n, umVolume b (arrivals i))
    (hratio : ∀ i < n, umVolume b (arrivals i) ≤ κ * umVolume w (selected i))
    (hdisj : ∀ i < n, Disjoint (selected i) (umBundlePrefix selected i))
    (hserve : ∀ i < n, selected i ⊆ O (i + 1)) (hinit : umVolume w (O 0) ≤ Copt) :
    (on - W) / κ - Copt <
      ∑ i ∈ Finset.range n, umVolume w (O (i + 1) \ O i) := by
  have hbytes := Finset.sum_le_sum (fun i hi => hratio i (Finset.mem_range.mp hi))
  rw [← Finset.mul_sum] at hbytes
  have hselected := um_union_phase_offline_charge w hw selected O n hdisj hserve
  have hh : (on - W) / κ < Copt +
      ∑ i ∈ Finset.range n, umVolume w (O (i + 1) \ O i) := by
    apply (div_lt_iff₀ hκ).mpr
    nlinarith
  linarith

theorem um_union_phase_cost_cap {U : Type*} [DecidableEq U]
    (b w : U → ℝ) (arrivals : ℕ → Finset U) (n : ℕ) {on C_on : ℝ}
    (hdisj : ∀ i < n, Disjoint (arrivals i) (umBundlePrefix arrivals i))
    (hspace : umVolume b (umBundlePrefix arrivals n) ≤ on)
    (hcost : ∀ C : Finset U, umVolume b C ≤ on → umVolume w C ≤ C_on) :
    (∑ i ∈ Finset.range n, umVolume w (arrivals i)) ≤ C_on := by
  rw [um_disjoint_bundle_volume w arrivals n hdisj]
  exact hcost _ hspace

theorem um_block_archive_cube_card (K B : ℕ) :
    Fintype.card (Fin K → Fin B → ZMod 2) = 2 ^ (K * B) := by
  simp only [Fintype.card_fun, Fintype.card_fin, ZMod.card]
  rw [← pow_mul, Nat.mul_comm B K]

def umParityOneBitEncoder (x : Fin 2 → Fin 1 → ZMod 2) : Fin 2 :=
  if x 0 0 = 0 then 0 else 1

def umParityOneBitForest (z : Fin 2) : UMParityProbeTree 2 1 :=
  .probe (1, 0) (.leaf ![(z.val : ZMod 2), 0]) (.leaf ![(z.val : ZMod 2), 1])

theorem um_parity_reread_sharp_positive_witness :
    (∀ z, umParityProbeDepth (umParityOneBitForest z) = 1) ∧
    (∀ x : Fin 2 → Fin 1 → ZMod 2,
      umParityLeafOutput (umParityOneBitForest (umParityOneBitEncoder x))
        (umParityLeafEval (umParityOneBitForest (umParityOneBitEncoder x)) x) = umBlockParity x) ∧
    (2 - 1 : ℕ) * 1 = 1 := by
  refine ⟨?_, ?_, rfl⟩
  · intro z
    rfl
  · unfold umParityOneBitForest umParityOneBitEncoder umParityLeafOutput umParityLeafEval umBlockParity
    decide

/-- Eq. 8.4c directly from bounded, adapted, conditionally mean-zero
increments. The conditional MGF and the summed MGF are conclusions here. -/
theorem um_bounded_adapted_detection_eq_8_4c {Ω : Type*} {mΩ : MeasurableSpace Ω}
    [StandardBorelSpace Ω] (μ : Measure Ω) [IsProbabilityMeasure μ]
    (ℱ : Filtration ℕ mΩ) {J n : ℕ} (D : Fin J → ℕ → Ω → ℝ)
    (lower : Fin J → Ω → ℝ) {b η κ regret error : ℝ}
    (hJ : 0 < J) (hn : 0 < n) (hb : 0 < b) (hη : 0 < η) (hηJ : η ≤ J)
    (hadapt : ∀ j, StronglyAdapted ℱ (fun i ω => -D j i ω))
    (hmeas : ∀ j i, Measurable (D j i))
    (hbounded : ∀ j i ω, D j i ω ∈ Set.Icc (-b) b)
    (hmean : ∀ j, ∫ ω, D j 0 ω ∂μ = 0)
    (hcondmean : ∀ j i, i < n - 1 →
      ∀ᵐ v ∂(μ.trim (ℱ.le i)), ∫ ω, D j (i + 1) ω ∂(condExpKernel μ (ℱ i) v) = 0)
    (hbound : ∀ j ω, (n : ℝ) * κ - regret +
      (∑ i ∈ Finset.range n, D j i ω) - error ≤ lower j ω)
    (hlower : ∀ j, Measurable (lower j)) :
    1 - η ≤ μ.real {ω | ∀ j, (n : ℝ) * κ - regret -
      b * Real.sqrt (2 * n * Real.log ((J : ℝ) / η)) - error ≤ lower j ω} := by
  have hc : ((‖b - -b‖₊ / 2) ^ 2 : NNReal) = ⟨b ^ 2, sq_nonneg b⟩ := by
    ext
    change (|b - -b| / 2) ^ 2 = b ^ 2
    rw [abs_of_nonneg (by linarith : 0 ≤ b - -b)]
    ring
  have hneg : ∀ j i ω, -D j i ω ∈ Set.Icc (-b) b := by
    intro j i ω
    obtain ⟨hl, hr⟩ := hbounded j i ω
    exact ⟨by linarith, by linarith⟩
  have hzero : ∀ j, HasSubgaussianMGF (fun ω => -D j 0 ω) ⟨b ^ 2, sq_nonneg b⟩ μ := by
    intro j
    have hz : ∫ ω, -D j 0 ω ∂μ = 0 := by rw [integral_neg, hmean j, neg_zero]
    have hh := hasSubgaussianMGF_of_mem_Icc_of_integral_eq_zero
      (hmeas j 0).neg.aemeasurable (Filter.Eventually.of_forall (hneg j 0)) hz
    rw [hc] at hh
    exact hh
  have hconditional : ∀ j i, i < n - 1 →
      HasCondSubgaussianMGF (ℱ i) (ℱ.le i) (fun ω => -D j (i + 1) ω)
        ⟨b ^ 2, sq_nonneg b⟩ μ := by
    intro j i hi
    have hz : ∀ᵐ v ∂(μ.trim (ℱ.le i)),
        ∫ ω, -D j (i + 1) ω ∂(condExpKernel μ (ℱ i) v) = 0 := by
      filter_upwards [hcondmean j i hi] with v hv
      rw [integral_neg, hv, neg_zero]
    have hh := um_conditional_bounded_subgaussian (ℱ i) μ (ℱ.le i)
      (fun ω => -D j (i + 1) ω) (hmeas j (i + 1)).neg (hneg j (i + 1)) hz
    rw [hc] at hh
    exact hh
  have hsum : ∀ j, HasSubgaussianMGF
      (fun ω => -(∑ i ∈ Finset.range n, D j i ω)) ⟨(n : ℝ) * b ^ 2, by positivity⟩ μ := by
    intro j
    have hh := HasSubgaussianMGF.sum_of_hasCondSubgaussianMGF (μ := μ)
      (cY := fun _ => (⟨b ^ 2, sq_nonneg b⟩ : NNReal))
      (hadapt j) (hzero j) n (fun i hi => hconditional j i hi)
    have hh' : HasSubgaussianMGF (fun ω => -(∑ i ∈ Finset.range n, D j i ω))
        (∑ _i ∈ Finset.range n, (⟨b ^ 2, sq_nonneg b⟩ : NNReal)) μ :=
      hh.congr (Filter.Eventually.of_forall fun ω => by simp)
    have hvariance : (∑ _i ∈ Finset.range n, (⟨b ^ 2, sq_nonneg b⟩ : NNReal)) =
        ⟨(n : ℝ) * b ^ 2, by positivity⟩ := by
      ext
      simp
    exact Eq.mp (congrArg (fun v : NNReal =>
      HasSubgaussianMGF (fun ω => -(∑ i ∈ Finset.range n, D j i ω)) v μ) hvariance) hh'
  exact um_detection_eq_8_4c μ (fun j ω => ∑ i ∈ Finset.range n, D j i ω) lower
    hJ hn hb hη hηJ hsum hbound hlower

/-- Conservative menu-union bound on a finite phase decomposition.  The
inputs are physical arrival sets and offline cache paths.  Pure phases end
at an overflow; at most one initial phase plus one per revision is exempt
from their Δ charge. Both per-phase inequalities are derived above. -/
theorem um_conservative_union_algorithm_bound {U : Type*} [DecidableEq U]
    (b w : U → ℝ) (hw : ∀ u, 0 ≤ w u) (phases revisions : ℕ)
    (pure : Finset (Fin phases)) (length : Fin phases → ℕ)
    (arrivals selected O : Fin phases → ℕ → Finset U)
    {on W κ Copt C_on : ℝ} (hκ : 0 < κ) (hC : 0 ≤ C_on)
    (hΔ : 0 < (on - W) / κ - Copt)
    (hcount : phases ≤ pure.card + (1 + revisions))
    (hdisjoint : ∀ p i, i < length p →
      Disjoint (arrivals p i) (umBundlePrefix (arrivals p) i))
    (hspace : ∀ p, umVolume b (umBundlePrefix (arrivals p) (length p)) ≤ on)
    (hcost : ∀ C : Finset U, umVolume b C ≤ on → umVolume w C ≤ C_on)
    (hover : ∀ p ∈ pure, on - W <
      ∑ i ∈ Finset.range (length p), umVolume b (arrivals p i))
    (hratio : ∀ p ∈ pure, ∀ i < length p,
      umVolume b (arrivals p i) ≤ κ * umVolume w (selected p i))
    (hselected : ∀ p ∈ pure, ∀ i < length p,
      Disjoint (selected p i) (umBundlePrefix (selected p) i))
    (hserve : ∀ p ∈ pure, ∀ i < length p, selected p i ⊆ O p (i + 1))
    (hinit : ∀ p ∈ pure, umVolume w (O p 0) ≤ Copt) :
    (∑ p, ∑ i ∈ Finset.range (length p), umVolume w (arrivals p i)) ≤
      (C_on / ((on - W) / κ - Copt)) *
        (∑ p, ∑ i ∈ Finset.range (length p), umVolume w (O p (i + 1) \ O p i)) +
          C_on * (1 + (revisions : ℝ)) := by
  have hphase : ∀ p : Fin phases,
      (∑ i ∈ Finset.range (length p), umVolume w (arrivals p i)) ≤ C_on :=
    fun p => um_union_phase_cost_cap b w (arrivals p) (length p)
      (hdisjoint p) (hspace p) hcost
  have hon : (∑ p, ∑ i ∈ Finset.range (length p), umVolume w (arrivals p i)) ≤
      C_on * (phases : ℝ) := by
    have hh := Finset.sum_le_sum (fun p (_hp : p ∈ (Finset.univ : Finset (Fin phases))) => hphase p)
    simpa only [Finset.sum_const, Finset.card_univ, Fintype.card_fin, nsmul_eq_mul,
      mul_comm] using hh
  have hpure : (pure.card : ℝ) * ((on - W) / κ - Copt) ≤
      ∑ p, ∑ i ∈ Finset.range (length p), umVolume w (O p (i + 1) \ O p i) := by
    calc
      _ = ∑ _p ∈ pure, ((on - W) / κ - Copt) := by
        simp only [Finset.sum_const, nsmul_eq_mul]
      _ ≤ ∑ p ∈ pure, ∑ i ∈ Finset.range (length p), umVolume w (O p (i + 1) \ O p i) := by
        apply Finset.sum_le_sum
        intro p hp
        exact (um_union_pure_interval_delta b w hw (arrivals p) (selected p) (O p)
          (length p) hκ (hover p hp) (hratio p hp) (hselected p hp) (hserve p hp) (hinit p hp)).le
      _ ≤ _ := Finset.sum_le_sum_of_subset_of_nonneg (Finset.subset_univ _) (by
        intro p _ _
        exact Finset.sum_nonneg fun i _ => Finset.sum_nonneg fun u _ => hw u)
  exact um_conservative_union_phase_bound hC hΔ hcount hon hpure

theorem um_pd_batch_menu_retraction_positive_witness :
    ∃ first last : UMPDState Bool,
      UMPDProofRun (fun _ => 1) (fun _ => 1) 2 1 1 4 umPDZero first 2 1 ∧
      UMPDProofRun (fun _ => 1) (fun _ => 1) 2 1 1 4 first last 0 1 ∧
      first.virtual false = true ∧ first.virtual true = true ∧
      last.virtual false = false ∧ last.virtual true = true ∧
      (∃ proof ∈ ({({false} : Finset Bool), {true}} : Finset (Finset Bool)),
        ∀ u ∈ proof, first.virtual u = true) ∧
      (∃ proof ∈ ({({true} : Finset Bool)} : Finset (Finset Bool)),
        ∀ u ∈ proof, last.virtual u = true) := by
  let s₀ : UMPDState Bool := umPDZero
  let s₁ := umPDSetAtom s₀ false false true 0
  let s₂ := umPDShift s₁ Finset.univ (fun _ => 1)
  let s₃ := umPDSetAtom s₂ false true true 1
  let s₄ := umPDSetAtom s₃ true true false 1
  let s₅ := umPDSetAtom s₄ false false false 0
  let s₆ := umPDSetAtom s₅ true true true 1
  have h₁ : UMPDProofStep (fun _ => 1) (fun _ => 1) 2 1 1 4 s₀ s₁ 0 1 :=
    UMPDProofStep.atom (UMPDAtomicStep.offlineLoad s₀ false rfl)
  have h₂ : UMPDProofStep (fun _ => 1) (fun _ => 1) 2 1 1 4 s₁ s₂ 0 0 := by
    apply UMPDProofStep.waterFill s₁ Finset.univ 1
    · intro u _
      cases u <;> rfl
    · norm_num
    · exact ⟨false, Finset.mem_univ _, rfl⟩
    · norm_num
    · intro u _
      cases u <;> norm_num [s₁, s₀, umPDSetAtom, umPDZero]
  have h₃ : UMPDProofStep (fun _ => 1) (fun _ => 1) 2 1 1 4 s₂ s₃ 1 0 := by
    apply UMPDProofStep.atom
    apply UMPDAtomicStep.tightInsert s₂ false rfl
    norm_num [s₂, umPDShift, s₁, s₀, umPDSetAtom, umPDZero]
  have h₄ : UMPDProofStep (fun _ => 1) (fun _ => 1) 2 1 1 4 s₃ s₄ 1 0 := by
    have hh := UMPDAtomicStep.tightInsert (w := fun _ => 1) s₃ true rfl
      (by norm_num [s₃, s₂, umPDShift, s₁, s₀, umPDSetAtom, umPDZero])
    exact UMPDProofStep.atom hh
  have h₅ : UMPDProofStep (fun _ => 1) (fun _ => 1) 2 1 1 4 s₄ s₅ 0 0 :=
    UMPDProofStep.atom (UMPDAtomicStep.retract s₄ false)
  have h₆ : UMPDProofStep (fun _ => 1) (fun _ => 1) 2 1 1 4 s₅ s₆ 0 1 := by
    have hh := UMPDAtomicStep.offlineLoad (w := fun _ => 1) s₅ true rfl
    convert UMPDProofStep.atom (b := fun _ => 1) (m := 2) (k := 1) (opt := 1) (on := 4) hh using 1
    norm_num [s₆, s₅, s₄, s₃, s₂, umPDShift, s₁, s₀, umPDSetAtom, umPDZero]
  have hfirst := UMPDProofRun.cons h₁ (UMPDProofRun.cons h₂
    (UMPDProofRun.cons h₃ (UMPDProofRun.cons h₄ (UMPDProofRun.nil s₄))))
  have hlast := UMPDProofRun.cons h₅ (UMPDProofRun.cons h₆ (UMPDProofRun.nil s₆))
  norm_num at hfirst hlast
  refine ⟨s₄, s₆, hfirst, hlast, rfl, rfl, rfl, rfl, ?_, ?_⟩
  · refine ⟨{false}, by simp, ?_⟩
    intro u hu
    have hh : u = false := Finset.mem_singleton.mp hu
    subst u
    rfl
  · refine ⟨{true}, by simp, ?_⟩
    intro u hu
    have hh : u = true := Finset.mem_singleton.mp hu
    subst u
    rfl

def umParityTreeEval {K B : ℕ} : UMParityProbeTree K B →
    (Fin K → Fin B → ZMod 2) → (Fin K → ZMod 2)
  | .leaf a, _ => a
  | .probe i l r, x => if x i.1 i.2 = 0 then umParityTreeEval l x else umParityTreeEval r x

def umParityObservedProbes {K B : ℕ} : UMParityProbeTree K B →
    (Fin K → Fin B → ZMod 2) → ℕ
  | .leaf _, _ => 0
  | .probe i l r, x => 1 + if x i.1 i.2 = 0 then umParityObservedProbes l x else umParityObservedProbes r x

def umParityTruncate {K B : ℕ} : ℕ → UMParityProbeTree K B → UMParityProbeTree K B
  | _, .leaf a => .leaf a
  | 0, .probe _ _ _ => .leaf (fun _ => 0)
  | n + 1, .probe i l r => .probe i (umParityTruncate n l) (umParityTruncate n r)

theorem um_parity_leaf_output_eval {K B : ℕ} (t : UMParityProbeTree K B)
    (x : Fin K → Fin B → ZMod 2) :
    umParityLeafOutput t (umParityLeafEval t x) = umParityTreeEval t x := by
  induction t with
  | leaf => rfl
  | probe i l r hl hr =>
      by_cases hi : x i.1 i.2 = 0
      · simpa [umParityLeafEval, umParityLeafOutput, umParityTreeEval, hi] using hl
      · simpa [umParityLeafEval, umParityLeafOutput, umParityTreeEval, hi] using hr

theorem um_parity_truncate_depth {K B : ℕ} (P : ℕ) (t : UMParityProbeTree K B) :
    umParityProbeDepth (umParityTruncate P t) ≤ P := by
  induction P generalizing t with
  | zero => cases t <;> simp [umParityTruncate, umParityProbeDepth]
  | succ P ih =>
      cases t with
      | leaf => simp [umParityTruncate, umParityProbeDepth]
      | probe i l r =>
          simp only [umParityTruncate, umParityProbeDepth]
          have hl := ih l
          have hr := ih r
          omega

theorem um_parity_truncate_preserves_observed {K B : ℕ} (P : ℕ) (t : UMParityProbeTree K B)
    (x : Fin K → Fin B → ZMod 2) (hP : umParityObservedProbes t x ≤ P) :
    umParityTreeEval (umParityTruncate P t) x = umParityTreeEval t x := by
  induction P generalizing t with
  | zero =>
      cases t with
      | leaf => rfl
      | probe i l r =>
          simp only [umParityObservedProbes] at hP
          omega
  | succ P ih =>
      cases t with
      | leaf => rfl
      | probe i l r =>
          by_cases hi : x i.1 i.2 = 0
          · have hh : umParityObservedProbes l x ≤ P := by
              simp only [umParityObservedProbes, ite_eq_left hi] at hP
              omega
            simpa [umParityTruncate, umParityTreeEval, hi] using ih l hh
          · have hh : umParityObservedProbes r x ≤ P := by
              simp only [umParityObservedProbes, ite_eq_right hi] at hP
              omega
            simpa [umParityTruncate, umParityTreeEval, hi] using ih r hh

/-- Unreachable branches of a state-specific tree need not satisfy the probe
budget. Truncation supplies the forest-depth premise without changing any
actual encoded execution, so C74 also holds under the operational budget. -/
theorem um_parity_operational_reread_lower_bound {K B M P : ℕ}
    (encode : (Fin K → Fin B → ZMod 2) → Fin (2 ^ M))
    (forest : Fin (2 ^ M) → UMParityProbeTree K B)
    (hprobes : ∀ x, umParityObservedProbes (forest (encode x)) x ≤ P)
    (haccuracy : Fintype.card (Fin K → Fin B → ZMod 2) <
      2 * (umParityEncodedSuccess encode forest).card) : (K - M) * B ≤ P := by
  let bounded := fun z => umParityTruncate P (forest z)
  have heq : umParityEncodedSuccess encode bounded = umParityEncodedSuccess encode forest := by
    ext x
    simp only [umParityEncodedSuccess, Finset.mem_filter, Finset.mem_univ, true_and,
      um_parity_leaf_output_eval]
    rw [show umParityTreeEval (bounded (encode x)) x = umParityTreeEval (forest (encode x)) x from
      um_parity_truncate_preserves_observed P (forest (encode x)) x (hprobes x)]
  apply um_parity_block_reread_lower_bound encode bounded (fun z => um_parity_truncate_depth P (forest z))
  rw [heq]
  exact haccuracy

/-! ## Potentials for actual menu-union transitions -/

theorem um_volume_nonnegative {U : Type*} (w : U → ℝ) (hw : ∀ u, 0 ≤ w u)
    (C : Finset U) : 0 ≤ umVolume w C := Finset.sum_nonneg (fun u _ => hw u)

theorem um_volume_union_le {U : Type*} [DecidableEq U] (w : U → ℝ)
    (hw : ∀ u, 0 ≤ w u) (A B : Finset U) :
    umVolume w (A ∪ B) ≤ umVolume w A + umVolume w B := by
  rw [um_volume_union_increment]
  exact add_le_add le_rfl (um_volume_mono hw Finset.sdiff_subset)

theorem um_volume_difference_partition {U : Type*} [DecidableEq U]
    (w : U → ℝ) (A B : Finset U) :
    umVolume w (A \ B) + umVolume w (A ∩ B) = umVolume w A := by
  have hd : Disjoint (A \ B) (A ∩ B) := by
    apply Finset.disjoint_left.mpr
    intro u hu hv
    exact (Finset.mem_sdiff.mp hu).2 (Finset.mem_inter.mp hv).2
  have he : (A \ B) ∪ (A ∩ B) = A := by
    ext u
    simp only [Finset.mem_union, Finset.mem_sdiff, Finset.mem_inter]
    tauto
  simpa only [umVolume, he] using (Finset.sum_union hd (f := w)).symm

theorem um_offline_difference_read_bound {U : Type*} [DecidableEq U]
    (w : U → ℝ) (hw : ∀ u, 0 ≤ w u) (old next cache : Finset U) :
    umVolume w (next \ cache) ≤
      umVolume w (old \ cache) + umVolume w (next \ old) := by
  apply (um_volume_mono hw (show next \ cache ⊆ (old \ cache) ∪ (next \ old) from ?_)).trans
    (um_volume_union_le w hw _ _)
  intro u hu
  by_cases ho : u ∈ old
  · exact Finset.mem_union_left _ (Finset.mem_sdiff.mpr ⟨ho, (Finset.mem_sdiff.mp hu).2⟩)
  · exact Finset.mem_union_right _ (Finset.mem_sdiff.mpr ⟨(Finset.mem_sdiff.mp hu).1, ho⟩)

theorem um_menu_union_offline_drop {U : Type*} [DecidableEq U]
    (w : U → ℝ) (O cache union : Finset U) :
    umVolume w (O \ (cache ∪ union)) + umVolume w ((O ∩ union) \ cache) =
      umVolume w (O \ cache) := by
  have hd : Disjoint (O \ (cache ∪ union)) ((O ∩ union) \ cache) := by
    apply Finset.disjoint_left.mpr
    intro u hu hv
    exact (Finset.mem_sdiff.mp hu).2
      (Finset.mem_union_right _ (Finset.mem_inter.mp (Finset.mem_sdiff.mp hv).1).2)
  have he : (O \ (cache ∪ union)) ∪ ((O ∩ union) \ cache) = O \ cache := by
    ext u
    simp only [Finset.mem_union, Finset.mem_sdiff, Finset.mem_inter]
    tauto
  simpa only [umVolume, he] using (Finset.sum_union hd (f := w)).symm

noncomputable def umMenuPhasePotential {U : Type*} [DecidableEq U]
    (b w : U → ℝ) (κ Copt : ℝ) (s : UMMenuUnionState U) (O : Finset U) : ℝ :=
  if s.fresh = true then 0 else
    max 0 (umVolume b s.cache / κ + umVolume w (O \ s.cache) - Copt)

theorem um_menu_phase_potential_nonnegative {U : Type*} [DecidableEq U]
    (b w : U → ℝ) (κ Copt : ℝ) (s : UMMenuUnionState U) (O : Finset U) :
    0 ≤ umMenuPhasePotential b w κ Copt s O := by
  unfold umMenuPhasePotential
  split_ifs
  · exact le_rfl
  · exact le_max_left _ _

theorem um_menu_phase_offline_drift {U : Type*} [DecidableEq U]
    (b w : U → ℝ) (hw : ∀ u, 0 ≤ w u) (κ Copt : ℝ)
    (s : UMMenuUnionState U) (old next : Finset U) :
    umMenuPhasePotential b w κ Copt s next ≤
      umMenuPhasePotential b w κ Copt s old + umVolume w (next \ old) := by
  have hr := um_volume_nonnegative w hw (next \ old)
  unfold umMenuPhasePotential
  split_ifs
  · simpa using hr
  · apply max_le
    · exact add_nonneg (le_max_left _ _) hr
    · have hd := um_offline_difference_read_bound w hw old next s.cache
      have hm := le_max_right (0 : ℝ)
        (umVolume b s.cache / κ + umVolume w (old \ s.cache) - Copt)
      linarith

theorem um_menu_union_density_resets_potential {U : Type*} [DecidableEq U]
    (b w : U → ℝ) (hw : ∀ u, 0 ≤ w u) (cache O union : Finset U)
    {κ Copt : ℝ} (hκ : 0 < κ) (hO : umVolume w O ≤ Copt)
    (hdensity : umVolume b union ≤ κ * umVolume w ((O ∩ union) \ cache)) :
    umVolume b union / κ + umVolume w (O \ union) ≤ Copt := by
  have hm := um_volume_mono hw (show (O ∩ union) \ cache ⊆ O ∩ union from Finset.sdiff_subset)
  have hd : umVolume b union / κ ≤ umVolume w ((O ∩ union) \ cache) := by
    apply (div_le_iff₀ hκ).mpr
    nlinarith
  have hp := um_volume_difference_partition w O union
  linarith

/-- An overflow buys a full Δ charge from the preceding growing cache.  The
positive-part potential discards unfinished phases at revisions without an
extra offline-charge premise. -/
theorem um_menu_aware_step_offline_charge {U : Type*} [DecidableEq U]
    (b w : U → ℝ) (hb : ∀ u, 0 ≤ b u) (hw : ∀ u, 0 ≤ w u)
    (on W κ Copt : ℝ) (hκ : 0 < κ) (s : UMMenuUnionState U)
    (event : UMMenuUnionEvent U) (old next : Finset U) (hO : umVolume w next ≤ Copt)
    (hmenu : ∀ menu, event = .menu menu → umVolume b (menu.biUnion id) ≤ W ∧
      ((¬ ∃ P ∈ menu, P ⊆ s.cache) →
        umVolume b (menu.biUnion id) ≤ κ * umVolume w ((next ∩ menu.biUnion id) \ s.cache))) :
    ((umMenuAwareUnionStep b w on s event).pureResets : ℝ) * ((on - W) / κ - Copt) +
        umMenuPhasePotential b w κ Copt (umMenuAwareUnionStep b w on s event) next ≤
      (s.pureResets : ℝ) * ((on - W) / κ - Copt) +
        umMenuPhasePotential b w κ Copt s old + umVolume w (next \ old) := by
  classical
  have hr := um_volume_nonnegative w hw (next \ old)
  have hp := um_menu_phase_potential_nonnegative b w κ Copt s old
  have hd := um_menu_phase_offline_drift b w hw κ Copt s old next
  cases event with
  | revision dead =>
      simpa [umMenuAwareUnionStep, umMenuPhasePotential] using
        (show (s.pureResets : ℝ) * ((on - W) / κ - Copt) ≤
          (s.pureResets : ℝ) * ((on - W) / κ - Copt) +
            umMenuPhasePotential b w κ Copt s old + umVolume w (next \ old) by linarith)
  | menu menu =>
      by_cases hit : ∃ P ∈ menu, P ⊆ s.cache
      · rw [um_menu_aware_hit_unchanged b w on s menu hit]
        linarith
      · obtain ⟨hW, hdensity⟩ := hmenu menu rfl
        have hden := hdensity hit
        have hreset := um_menu_union_density_resets_potential b w hw s.cache next
          (menu.biUnion id) hκ hO hden
        have hzero : max 0 (umVolume b (menu.biUnion id) / κ +
            umVolume w (next \ menu.biUnion id) - Copt) = 0 :=
          max_eq_left (by linarith)
        by_cases fresh : s.fresh = true
        · simp [umMenuAwareUnionStep, hit, fresh, umMenuPhasePotential, hzero]
          linarith
        · have hpre : max 0 (umVolume b s.cache / κ + umVolume w (next \ s.cache) - Copt) ≤
              umMenuPhasePotential b w κ Copt s old + umVolume w (next \ old) := by
            calc
              _ = umMenuPhasePotential b w κ Copt s next := by simp [umMenuPhasePotential, fresh]
              _ ≤ _ := hd
          by_cases fits : umVolume b (s.cache ∪ menu.biUnion id) ≤ on
          · have hinc := (um_volume_mono hb
                (show menu.biUnion id \ s.cache ⊆ menu.biUnion id from Finset.sdiff_subset)).trans hden
            have hdiv : umVolume b (menu.biUnion id \ s.cache) / κ ≤
                umVolume w ((next ∩ menu.biUnion id) \ s.cache) := by
              apply (div_le_iff₀ hκ).mpr
              nlinarith
            have hB := um_volume_union_increment b s.cache (menu.biUnion id)
            have hdrop := um_menu_union_offline_drop w next s.cache (menu.biUnion id)
            have hpost : max 0 (umVolume b (s.cache ∪ menu.biUnion id) / κ +
                umVolume w (next \ (s.cache ∪ menu.biUnion id)) - Copt) ≤
                max 0 (umVolume b s.cache / κ + umVolume w (next \ s.cache) - Copt) := by
              apply max_le_max le_rfl
              rw [hB, add_div]
              linarith
            simpa [umMenuAwareUnionStep, hit, fresh, fits, umMenuPhasePotential] using
              (show (s.pureResets : ℝ) * ((on - W) / κ - Copt) +
                  max 0 (umVolume b (s.cache ∪ menu.biUnion id) / κ +
                    umVolume w (next \ (s.cache ∪ menu.biUnion id)) - Copt) ≤
                (s.pureResets : ℝ) * ((on - W) / κ - Copt) +
                  umMenuPhasePotential b w κ Copt s old + umVolume w (next \ old) by linarith)
          · have hover : on < umVolume b s.cache + umVolume b (menu.biUnion id) :=
              (lt_of_not_ge fits).trans_le (um_volume_union_le b hb _ _)
            have hcache : on - W ≤ umVolume b s.cache := by linarith
            have hdiv := div_le_div_of_nonneg_right hcache hκ.le
            have hn := um_volume_nonnegative w hw (next \ s.cache)
            have hm := le_max_right (0 : ℝ)
              (umVolume b s.cache / κ + umVolume w (next \ s.cache) - Copt)
            simpa [umMenuAwareUnionStep, hit, fresh, fits, umMenuPhasePotential, hzero,
              Nat.cast_add, Nat.cast_one, add_mul] using
              (show (s.pureResets : ℝ) * ((on - W) / κ - Copt) + ((on - W) / κ - Copt) ≤
                (s.pureResets : ℝ) * ((on - W) / κ - Copt) +
                  umMenuPhasePotential b w κ Copt s old + umVolume w (next \ old) by linarith)

noncomputable def umMenuPhasePaid {U : Type*} (w : U → ℝ) (s : UMMenuUnionState U) : ℝ :=
  if s.fresh = true then 0 else umVolume w s.cache

noncomputable def umMenuReadBank {U : Type*} (w : U → ℝ) (C_on : ℝ)
    (s : UMMenuUnionState U) : ℝ :=
  s.reads - umMenuPhasePaid w s - C_on * ((s.pureResets : ℝ) + s.revisions)

theorem um_menu_aware_step_read_bank {U : Type*} [DecidableEq U]
    (b w : U → ℝ) (on C_on : ℝ) (hC : 0 ≤ C_on)
    (hcost : ∀ C, umVolume b C ≤ on → umVolume w C ≤ C_on)
    (s : UMMenuUnionState U) (event : UMMenuUnionEvent U) (hs : umVolume b s.cache ≤ on) :
    umMenuReadBank w C_on (umMenuAwareUnionStep b w on s event) ≤ umMenuReadBank w C_on s := by
  classical
  have hc := hcost s.cache hs
  cases event with
  | revision dead =>
      by_cases fresh : s.fresh = true <;>
        simp [umMenuAwareUnionStep, umMenuReadBank, umMenuPhasePaid, fresh, Nat.cast_add] <;>
        nlinarith
  | menu menu =>
      by_cases hit : ∃ P ∈ menu, P ⊆ s.cache
      · rw [um_menu_aware_hit_unchanged b w on s menu hit]
      · by_cases fresh : s.fresh = true
        · simp [umMenuAwareUnionStep, hit, fresh, umMenuReadBank, umMenuPhasePaid]
        · by_cases fits : umVolume b (s.cache ∪ menu.biUnion id) ≤ on
          · have he := um_volume_union_increment w s.cache (menu.biUnion id)
            simp [umMenuAwareUnionStep, hit, fresh, fits, umMenuReadBank, umMenuPhasePaid]
            linarith
          · simp [umMenuAwareUnionStep, hit, fresh, fits, umMenuReadBank, umMenuPhasePaid,
              Nat.cast_add]
            nlinarith

noncomputable def umMenuAwareUnionPrefix {U : Type*} [DecidableEq U]
    (b w : U → ℝ) (on : ℝ) (events : ℕ → UMMenuUnionEvent U) : ℕ → UMMenuUnionState U
  | 0 => umMenuUnionZero
  | n + 1 => umMenuAwareUnionStep b w on (umMenuAwareUnionPrefix b w on events n) (events n)

theorem um_menu_prefix_eq_run {U : Type*} [DecidableEq U]
    (b w : U → ℝ) (on : ℝ) (events : ℕ → UMMenuUnionEvent U) (n : ℕ) :
    umMenuAwareUnionPrefix b w on events n =
      umMenuAwareUnionRun b w on ((List.range n).map events) := by
  induction n with
  | zero => rfl
  | succ n ih =>
      simpa [umMenuAwareUnionPrefix, umMenuAwareUnionRun, List.range_succ,
        List.foldl_append] using congrArg (fun s => umMenuAwareUnionStep b w on s (events n)) ih

/-- End-to-end bound on the executed stream.  Menu hits, revision boundaries,
selected missing atoms, distinct phase charges, and read accounting all come
from the machine; the premises concern only menu widths and an offline path. -/
theorem um_menu_aware_union_stream_bound {U : Type*} [DecidableEq U]
    (b w : U → ℝ) (hb : ∀ u, 0 ≤ b u) (hw : ∀ u, 0 ≤ w u)
    (on W κ Copt C_on : ℝ) (hon : 0 ≤ on) (hWon : W ≤ on)
    (hκ : 0 < κ) (hC : 0 ≤ C_on) (hΔ : 0 < (on - W) / κ - Copt)
    (hcost : ∀ C, umVolume b C ≤ on → umVolume w C ≤ C_on)
    (events : ℕ → UMMenuUnionEvent U) (T : ℕ) (O : ℕ → Finset U)
    (hO : ∀ i ≤ T, umVolume w (O i) ≤ Copt)
    (hmenu : ∀ i < T, ∀ menu, events i = .menu menu →
      umVolume b (menu.biUnion id) ≤ W ∧ (∃ P ∈ menu, P ⊆ O (i + 1)) ∧
        ∀ u ∈ menu.biUnion id, W ≤ κ * w u) :
    (umMenuAwareUnionRun b w on ((List.range T).map events)).reads ≤
      (C_on / ((on - W) / κ - Copt)) *
        (∑ i ∈ Finset.range T, umVolume w (O (i + 1) \ O i)) +
      C_on * (1 + ((umMenuAwareUnionRun b w on ((List.range T).map events)).revisions : ℝ)) := by
  classical
  let state := umMenuAwareUnionPrefix b w on events
  have hcap : ∀ n ≤ T, umVolume b (state n).cache ≤ on := by
    intro n hn
    induction n with
    | zero => simpa [state, umMenuAwareUnionPrefix, umMenuUnionZero, umVolume] using hon
    | succ n ih =>
        apply um_menu_aware_step_capacity b w hb on (state n) (events n) (ih (by omega))
        intro menu he
        exact ((hmenu n (by omega) menu he).1).trans hWon
  have hbank : ∀ n ≤ T, umMenuReadBank w C_on (state n) ≤ 0 := by
    intro n hn
    induction n with
    | zero => simp [state, umMenuAwareUnionPrefix, umMenuUnionZero, umMenuReadBank, umMenuPhasePaid]
    | succ n ih =>
        exact (um_menu_aware_step_read_bank b w on C_on hC hcost (state n) (events n)
          (hcap n (by omega))).trans (ih (by omega))
  have hcharge : ∀ n ≤ T, ((state n).pureResets : ℝ) * ((on - W) / κ - Copt) +
      umMenuPhasePotential b w κ Copt (state n) (O n) ≤
        ∑ i ∈ Finset.range n, umVolume w (O (i + 1) \ O i) := by
    intro n hn
    induction n with
    | zero => simp [state, umMenuAwareUnionPrefix, umMenuUnionZero, umMenuPhasePotential]
    | succ n ih =>
        have hstep := um_menu_aware_step_offline_charge b w hb hw on W κ Copt hκ
          (state n) (events n) (O n) (O (n + 1)) (hO _ (by omega)) ?_
        · rw [Finset.sum_range_succ]
          have hi := ih (by omega)
          change ((state (n + 1)).pureResets : ℝ) * ((on - W) / κ - Copt) +
            umMenuPhasePotential b w κ Copt (state (n + 1)) (O (n + 1)) ≤ _ at hstep
          linarith
        · intro menu he
          obtain ⟨hW, hserve, hscale⟩ := hmenu n (by omega) menu he
          refine ⟨hW, ?_⟩
          intro miss
          obtain ⟨u, ho, hu, hc, _⟩ := um_menu_miss_selected_atom (state n).cache (O (n + 1)) menu miss hserve
          have hsub : {u} ⊆ (O (n + 1) ∩ menu.biUnion id) \ (state n).cache := by
            simp only [Finset.singleton_subset_iff, Finset.mem_sdiff, Finset.mem_inter]
            exact ⟨⟨ho, hu⟩, hc⟩
          have hweight := um_volume_mono hw hsub
          simp only [umVolume, Finset.sum_singleton] at hweight
          exact hW.trans ((hscale u hu).trans (mul_le_mul_of_nonneg_left hweight hκ.le))
  have hoff : ((state T).pureResets : ℝ) ≤
      (∑ i ∈ Finset.range T, umVolume w (O (i + 1) \ O i)) / ((on - W) / κ - Copt) := by
    apply (le_div_iff₀ hΔ).mpr
    have hp := um_menu_phase_potential_nonnegative b w κ Copt (state T) (O T)
    have hh := hcharge T le_rfl
    linarith
  have hpaid : umMenuPhasePaid w (state T) ≤ C_on := by
    unfold umMenuPhasePaid
    split_ifs
    · exact hC
    · exact hcost _ (hcap T le_rfl)
  have hreads := hbank T le_rfl
  unfold umMenuReadBank at hreads
  rw [← um_menu_prefix_eq_run]
  change (state T).reads ≤ _
  calc
    _ ≤ C_on * (((state T).pureResets : ℝ) + (1 + (state T).revisions)) := by nlinarith
    _ ≤ C_on * ((∑ i ∈ Finset.range T, umVolume w (O (i + 1) \ O i)) /
        ((on - W) / κ - Copt) + (1 + (state T).revisions)) :=
      mul_le_mul_of_nonneg_left (add_le_add hoff le_rfl) hC
    _ = _ := by ring

/-! ## Constructed primal-dual execution of finite feasible streams -/

def umPDServesEvent {U : Type*} (s : UMPDState U) : UMMenuUnionEvent U → Prop
  | .menu menu => ∃ P ∈ menu, ∀ u ∈ P, s.virtual u = true
  | .revision _ => True

def umPDFeasibleEvent {U : Type*} (m : ℕ) (next : Finset U) : UMMenuUnionEvent U → Prop
  | .menu menu => menu.card ≤ m ∧ ∃ P ∈ menu, P ⊆ next
  | .revision dead => Disjoint next dead

theorem um_pd_feasible_event_step {U : Type*} [Fintype U] [DecidableEq U]
    (b w : U → ℝ) (hb : ∀ u, 0 < b u) (hw : ∀ u, 0 < w u)
    (m k : ℕ) (opt on : ℝ) (hm : 1 ≤ m) (ho : 0 < opt) (hon : (m : ℝ) * opt < on)
    (s : UMPDState U) (hs : umPDStable b w m k on s) (old next : Finset U)
    (hold : umPDOfflineSet s = old) (hcap : umVolume b next ≤ opt) (hcard : next.card ≤ k)
    (event : UMMenuUnionEvent U) (hfeasible : umPDFeasibleEvent m next event) :
    ∃ t A, UMPDProofRun b w m k opt on s t A (umVolume w (next \ old)) ∧
      umPDStable b w m k on t ∧ umPDOfflineSet t = next ∧ umPDServesEvent t event := by
  classical
  cases event with
  | menu menu =>
      obtain ⟨hcount, hserve⟩ := hfeasible
      obtain ⟨v, first, hv, hvO⟩ := um_pd_offline_sync_run b w (fun u => (hw u).le) m k opt on s hs next
      have hoff : ∃ P ∈ menu, ∀ u ∈ P, v.offline u = true := by
        obtain ⟨P, hP, hsub⟩ := hserve
        refine ⟨P, hP, fun u hu => ?_⟩
        have hh : u ∈ umPDOfflineSet v := by rw [hvO]; exact hsub hu
        exact (Finset.mem_filter.mp hh).2
      obtain ⟨t, A, rest, ht, _htO, hserved⟩ := um_pd_menu_service_exists b w hb hw m k opt on hm ho hon
        v hv (by simpa only [hvO] using hcap) (by simpa only [hvO] using hcard) menu hcount hoff
      refine ⟨t, A, ?_, ht, ?_, hserved⟩
      · simpa [hold] using um_pd_proof_run_append first rest
      · simpa [umPDOfflineSet, _htO] using hvO
  | revision dead =>
      obtain ⟨hv, hvO⟩ := um_pd_retract_set_stable b w (fun u => (hb u).le) (fun u => (hw u).le)
        m k on s hs dead
      obtain ⟨t, rest, ht, htO⟩ := um_pd_offline_sync_run b w (fun u => (hw u).le) m k opt on
        (umPDRetractSet s dead) hv next
      have hread : next \ (old \ dead) = next \ old := by
        ext u
        by_cases hn : u ∈ next
        · have hd : u ∉ dead := fun hd => Finset.disjoint_left.mp hfeasible hn hd
          simp [hn, hd]
        · simp [hn]
      refine ⟨t, 0, ?_, ht, htO, trivial⟩
      simpa [hvO, hold, hread] using
        (um_pd_proof_run_append (um_pd_retract_set_run b w m k opt on s dead) rest)

/-- Total constructive stream execution from the empty cache. The operation
traces are outputs, not premises. Each menu is served after finite restoration,
and every physical synchronization evicts before reading. -/
theorem um_pd_constructive_stream_execution {U : Type*} [Fintype U] [DecidableEq U]
    (b w : U → ℝ) (hb : ∀ u, 0 < b u) (hw : ∀ u, 0 < w u)
    (m k T : ℕ) (opt on : ℝ) (hm : 1 ≤ m) (ho : 0 < opt) (hon : (m : ℝ) * opt < on)
    (events : ℕ → UMMenuUnionEvent U) (O : ℕ → Finset U) (hstartO : O 0 = ∅)
    (hcapO : ∀ i ≤ T, umVolume b (O i) ≤ opt) (hcardO : ∀ i ≤ T, (O i).card ≤ k)
    (hfeasible : ∀ i < T, umPDFeasibleEvent m (O (i + 1)) (events i)) :
    ∃ (state : ℕ → UMPDState U) (cost : ℕ → ℝ), state 0 = umPDZero ∧
      (∀ i ≤ T, umPDStable b w m k on (state i) ∧ umPDOfflineSet (state i) = O i) ∧
      (∀ i < T, UMPDProofRun b w m k opt on (state i) (state (i + 1)) (cost i)
          (umVolume w (O (i + 1) \ O i)) ∧ umPDServesEvent (state (i + 1)) (events i)) ∧
      (∑ i ∈ Finset.range T, umVolume w
        (umPDVirtualSet (state (i + 1)) \ umPDVirtualSet (state i))) ≤
          umPDGamma m opt on * ∑ i ∈ Finset.range T, umVolume w (O (i + 1) \ O i) ∧
      (∀ i < T,
        (∀ E ⊆ umPDVirtualSet (state i) \ umPDVirtualSet (state (i + 1)),
          umVolume b (umPDVirtualSet (state i) \ E) ≤ on) ∧
        (∀ L ⊆ umPDVirtualSet (state (i + 1)) \ umPDVirtualSet (state i),
          umVolume b ((umPDVirtualSet (state i) ∩ umPDVirtualSet (state (i + 1))) ∪ L) ≤ on)) := by
  classical
  have hmr : (1 : ℝ) ≤ m := by exact_mod_cast hm
  have hon0 : 0 ≤ on := by nlinarith
  have hzero : umPDStable b w m k on (umPDZero : UMPDState U) := by
    refine ⟨fun u => ⟨le_rfl, (hw u).le⟩, ?_, ?_⟩
    · simpa [umPDVirtualSet, umPDZero, umVolume] using hon0
    · simp [umPDGhostSet, umPDZero]
  have construct : ∀ n ≤ T, ∃ (state : ℕ → UMPDState U) (cost : ℕ → ℝ), state 0 = umPDZero ∧
      (∀ i ≤ n, umPDStable b w m k on (state i) ∧ umPDOfflineSet (state i) = O i) ∧
      ∀ i < n, UMPDProofRun b w m k opt on (state i) (state (i + 1)) (cost i)
        (umVolume w (O (i + 1) \ O i)) ∧ umPDServesEvent (state (i + 1)) (events i) := by
    intro n hn
    induction n with
    | zero =>
        refine ⟨fun _ => umPDZero, fun _ => 0, rfl, ?_, by omega⟩
        intro i hi
        have he : i = 0 := by omega
        subst i
        exact ⟨hzero, by simp [umPDOfflineSet, umPDZero, hstartO]⟩
    | succ n ih =>
        obtain ⟨state, cost, hstart, hstate, htrace⟩ := ih (by omega)
        obtain ⟨t, A, run, ht, htO, hserved⟩ := um_pd_feasible_event_step b w hb hw m k opt on hm ho hon
          (state n) (hstate n le_rfl).1 (O n) (O (n + 1)) (hstate n le_rfl).2
          (hcapO _ (by omega)) (hcardO _ (by omega)) (events n) (hfeasible n (by omega))
        refine ⟨Function.update state (n + 1) t, Function.update cost n A, ?_, ?_, ?_⟩
        · simpa [Function.update, show (0 : ℕ) ≠ n + 1 by omega] using hstart
        · intro i hi
          by_cases he : i = n + 1
          · subst i; simpa using And.intro ht htO
          · simpa [Function.update, he] using hstate i (by omega)
        · intro i hi
          by_cases he : i = n
          · subst i
            simpa [Function.update, show n ≠ n + 1 by omega] using And.intro run hserved
          · have hprev : i ≠ n + 1 := by omega
            have hnext : i + 1 ≠ n + 1 := by omega
            simpa [Function.update, he, hprev, hnext] using htrace i (by omega)
  obtain ⟨state, cost, hstart, hstate, htrace⟩ := construct T le_rfl
  have full := um_pd_full_trajectory_bound b w (fun u => (hb u).le) (fun u => (hw u).le)
    m k T opt on hm ho hon state cost (fun i => umVolume w (O (i + 1) \ O i)) hstart
    (fun i hi => (htrace i hi).1) (fun i hi => (hstate i hi).1.2.1)
  exact ⟨state, cost, hstart, hstate, htrace, full.2.1.trans full.2.2.1, full.2.2.2⟩

/-! ## Stateful deterministic policies against the cube adversary -/

def umSingletonProofMenu {U : Type*} [DecidableEq U] (request : Finset U) : Finset (Finset U) :=
  request.image (fun u => {u})

structure UMStatefulMenuPolicy (h : ℕ) (State : Type*) where
  initState : State
  step : State → Finset (Fin h × Bool) → Finset (Finset (Fin h × Bool)) →
    State × Finset (Fin h × Bool)
  capacity : ∀ q C menu, (step q C menu).2.card ≤ h
  serves : ∀ q C menu, (∃ P ∈ menu, P.card ≤ h) → ∃ P ∈ menu, P ⊆ (step q C menu).2

noncomputable def umCubeAdversaryRequest {h : ℕ} (C : Finset (Fin h × Bool)) :
    Finset (Fin h × Bool) := by
  classical
  exact if missing : ∃ j : Fin h, ∀ b, (j, b) ∉ C then
    let j := Classical.choose missing
    {(j, false), (j, true)}
  else Finset.univ \ C

theorem um_cube_adversary_miss {h : ℕ} (C : Finset (Fin h × Bool)) :
    Disjoint C (umCubeAdversaryRequest C) := by
  classical
  unfold umCubeAdversaryRequest
  split_ifs with missing
  · have hm := Classical.choose_spec missing
    apply Finset.disjoint_left.mpr
    intro u hu hv
    rcases Finset.mem_insert.mp hv with rfl | hv
    · exact hm false hu
    · have he := Finset.mem_singleton.mp hv
      subst u
      exact hm true hu
  · apply Finset.disjoint_left.mpr
    intro u hu hv
    exact (Finset.mem_sdiff.mp hv).2 hu

theorem um_cube_adversary_nonempty {h : ℕ} (hh : 1 ≤ h)
    (C : Finset (Fin h × Bool)) (hcap : C.card ≤ h) :
    (umCubeAdversaryRequest C).Nonempty := by
  classical
  unfold umCubeAdversaryRequest
  split_ifs with missing
  · exact Finset.insert_nonempty _ _
  · have hblocks : ∀ j : Fin h, ∃ b, (j, b) ∈ C := by simpa only [not_exists, not_forall, not_not] using missing
    obtain ⟨x, rfl⟩ := um_full_block_cache_is_cube C hcap hblocks
    exact ⟨(⟨0, by omega⟩, !(x ⟨0, by omega⟩)), by
      simp [um_cube_cache_membership]⟩

theorem um_cube_adversary_candidate_loss {h : ℕ} (C : Finset (Fin h × Bool))
    (hcap : C.card ≤ h) (S : Finset (Fin h → Bool)) :
    S.card ≤ (S.filter (fun x => ¬ Disjoint (umCubeCache x) (umCubeAdversaryRequest C))).card + 1 := by
  classical
  unfold umCubeAdversaryRequest
  split_ifs with missing
  · have hall : ∀ x : Fin h → Bool,
        ¬ Disjoint (umCubeCache x)
          {(Classical.choose missing, false), (Classical.choose missing, true)} := by
      intro x
      apply Finset.not_disjoint_iff.mpr
      refine ⟨(Classical.choose missing, x (Classical.choose missing)), ?_, ?_⟩
      · exact (um_cube_cache_membership x _ _).mpr rfl
      · cases x (Classical.choose missing) <;> simp
    simpa only [Finset.filter_true_of_mem (fun x _ => hall x)] using Nat.le_succ S.card
  · have hblocks : ∀ j : Fin h, ∃ b, (j, b) ∈ C := by simpa only [not_exists, not_forall, not_not] using missing
    obtain ⟨x, rfl⟩ := um_full_block_cache_is_cube C hcap hblocks
    have he : Finset.univ \ umCubeCache x = umAntipodalMenu x := by
      ext u
      rcases u with ⟨j, b⟩
      simp only [Finset.mem_sdiff, Finset.mem_univ, true_and, um_cube_cache_membership,
        umAntipodalMenu]
      cases b <;> cases x j <;> decide
    rw [he, um_antipodal_survivor_update]
    exact um_antipodal_one_candidate_per_miss S x

theorem um_cube_adversary_menu_width {h m : ℕ} (hm : max h 2 ≤ m)
    (C : Finset (Fin h × Bool)) (hcap : C.card ≤ h) :
    (umSingletonProofMenu (umCubeAdversaryRequest C)).card ≤ m := by
  classical
  apply Finset.card_image_le.trans
  unfold umCubeAdversaryRequest
  split_ifs with missing
  · exact (Finset.card_insert_le _ _).trans (by simp; omega)
  · have hblocks : ∀ j : Fin h, ∃ b, (j, b) ∈ C := by simpa only [not_exists, not_forall, not_not] using missing
    obtain ⟨x, rfl⟩ := um_full_block_cache_is_cube C hcap hblocks
    rw [Finset.card_sdiff_of_subset (Finset.subset_univ _)]
    simp only [Finset.card_univ, Fintype.card_prod, Fintype.card_fin, Fintype.card_bool,
      um_cube_cache_card]
    omega

theorem um_cube_first_request_preserves_candidates {h : ℕ} (hh : 1 ≤ h)
    (S : Finset (Fin h → Bool)) :
    S.filter (fun x => ¬ Disjoint (umCubeCache x) (umCubeAdversaryRequest ∅)) = S := by
  classical
  have missing : ∃ j : Fin h, ∀ b, (j, b) ∉ (∅ : Finset (Fin h × Bool)) :=
    ⟨⟨0, by omega⟩, by simp⟩
  apply Finset.filter_true_of_mem
  intro x _
  simp only [umCubeAdversaryRequest, dite_eq_left missing]
  apply Finset.not_disjoint_iff.mpr
  refine ⟨(Classical.choose missing, x (Classical.choose missing)),
    (um_cube_cache_membership x _ _).mpr rfl, ?_⟩
  cases x (Classical.choose missing) <;> simp

structure UMCubePolicyState (h : ℕ) (State : Type*) where
  internal : State
  cache : Finset (Fin h × Bool)
  survivors : Finset (Fin h → Bool)
  loads : ℕ

noncomputable def umCubePolicyRun {h : ℕ} {State : Type*}
    (policy : UMStatefulMenuPolicy h State) : ℕ → UMCubePolicyState h State
  | 0 => ⟨policy.initState, ∅, Finset.univ, 0⟩
  | n + 1 =>
      let s := umCubePolicyRun policy n
      let request := umCubeAdversaryRequest s.cache
      let next := policy.step s.internal s.cache (umSingletonProofMenu request)
      ⟨next.1, next.2, s.survivors.filter (fun x => ¬ Disjoint (umCubeCache x) request),
        s.loads + (next.2 \ s.cache).card⟩

theorem um_cube_policy_capacity {h : ℕ} {State : Type*}
    (policy : UMStatefulMenuPolicy h State) (n : ℕ) : (umCubePolicyRun policy n).cache.card ≤ h := by
  cases n with
  | zero => simp [umCubePolicyRun]
  | succ n => exact policy.capacity _ _ _

theorem um_cube_policy_loads {h : ℕ} {State : Type*} (hh : 1 ≤ h)
    (policy : UMStatefulMenuPolicy h State) (n : ℕ) : n ≤ (umCubePolicyRun policy n).loads := by
  classical
  induction n with
  | zero => exact Nat.zero_le _
  | succ n ih =>
      let s := umCubePolicyRun policy n
      let request := umCubeAdversaryRequest s.cache
      let next := policy.step s.internal s.cache (umSingletonProofMenu request)
      obtain ⟨u, hu⟩ := um_cube_adversary_nonempty hh s.cache (um_cube_policy_capacity policy n)
      have hfeas : ∃ P ∈ umSingletonProofMenu request, P.card ≤ h :=
        ⟨{u}, Finset.mem_image.mpr ⟨u, hu, rfl⟩, by simpa using hh⟩
      obtain ⟨P, hP, hserve⟩ := policy.serves s.internal s.cache (umSingletonProofMenu request) hfeas
      obtain ⟨v, hv, rfl⟩ := Finset.mem_image.mp hP
      have hvc : v ∉ s.cache := fun hc => Finset.disjoint_left.mp
        (um_cube_adversary_miss s.cache) hc hv
      have hload : 1 ≤ (next.2 \ s.cache).card := by
        apply Finset.card_pos.mpr
        exact ⟨v, Finset.mem_sdiff.mpr ⟨hserve (Finset.mem_singleton_self _), hvc⟩⟩
      change n + 1 ≤ s.loads + (next.2 \ s.cache).card
      change n ≤ s.loads at ih
      omega

theorem um_cube_policy_survivor_count {h : ℕ} {State : Type*} (hh : 1 ≤ h)
    (policy : UMStatefulMenuPolicy h State) (n : ℕ) (hn : 1 ≤ n) :
    2 ^ h + 1 ≤ (umCubePolicyRun policy n).survivors.card + n := by
  induction n with
  | zero => omega
  | succ n ih =>
      by_cases hz : n = 0
      · subst n
        change 2 ^ h + 1 ≤ ((Finset.univ : Finset (Fin h → Bool)).filter
          (fun x => ¬ Disjoint (umCubeCache x) (umCubeAdversaryRequest ∅))).card + 1
        rw [um_cube_first_request_preserves_candidates hh, Finset.card_univ, um_cube_candidate_count]
      · have hi := ih (by omega)
        have hl := um_cube_adversary_candidate_loss (umCubePolicyRun policy n).cache
          (um_cube_policy_capacity policy n) (umCubePolicyRun policy n).survivors
        change 2 ^ h + 1 ≤
          ((umCubePolicyRun policy n).survivors.filter (fun x =>
            ¬ Disjoint (umCubeCache x) (umCubeAdversaryRequest (umCubePolicyRun policy n).cache))).card + (n + 1)
        omega

theorem um_cube_survivor_serves_prefix {h : ℕ} {State : Type*}
    (policy : UMStatefulMenuPolicy h State) (n : ℕ) (x : Fin h → Bool)
    (hx : x ∈ (umCubePolicyRun policy n).survivors) :
    ∀ i < n, ¬ Disjoint (umCubeCache x)
      (umCubeAdversaryRequest (umCubePolicyRun policy i).cache) := by
  induction n with
  | zero => intro i hi; omega
  | succ n ih =>
      obtain ⟨hxold, hlast⟩ := Finset.mem_filter.mp hx
      intro i hi
      by_cases he : i = n
      · simpa [he] using hlast
      · exact ih hxold i (by omega)

theorem um_cube_policy_no_early_single_survivor {h : ℕ} {State : Type*} (hh : 1 ≤ h)
    (policy : UMStatefulMenuPolicy h State) (n : ℕ) (hn : 1 ≤ n) (hstop : n < 2 ^ h) :
    2 ≤ (umCubePolicyRun policy n).survivors.card := by
  have := um_cube_policy_survivor_count hh policy n hn
  omega

/-- For any stateful deterministic policy, the generated 2^h-request prefix
has 2^h online loads and a surviving fixed capacity-h offline hitting set. -/
theorem um_stateful_cube_exponential_stream {h : ℕ} {State : Type*} (hh : 1 ≤ h)
    (policy : UMStatefulMenuPolicy h State) :
    ∃ x : Fin h → Bool, 2 ^ h ≤ (umCubePolicyRun policy (2 ^ h)).loads ∧
      (umCubeCache x).card = h ∧
      (∀ i < 2 ^ h, ∃ P ∈ umSingletonProofMenu
        (umCubeAdversaryRequest (umCubePolicyRun policy i).cache), P ⊆ umCubeCache x) ∧
      (∑ i ∈ Finset.range (2 ^ h),
        ((if i + 1 = 0 then ∅ else umCubeCache x) \
          (if i = 0 then ∅ else umCubeCache x)).card) = h := by
  classical
  have hpow : 1 ≤ 2 ^ h := by
    have hp : 0 < 2 ^ h := by positivity
    omega
  have hc := um_cube_policy_survivor_count hh policy (2 ^ h) hpow
  have hn : (umCubePolicyRun policy (2 ^ h)).survivors.Nonempty := Finset.card_pos.mp (by omega)
  obtain ⟨x, hx⟩ := hn
  refine ⟨x, um_cube_policy_loads hh policy _, um_cube_cache_card x, ?_, ?_⟩
  · intro i hi
    obtain ⟨u, hu, hr⟩ := Finset.not_disjoint_iff.mp (um_cube_survivor_serves_prefix policy _ x hx i hi)
    exact ⟨{u}, Finset.mem_image.mpr ⟨u, hr, rfl⟩, Finset.singleton_subset_iff.mpr hu⟩
  · rw [Finset.sum_eq_single 0]
    · simp [um_cube_cache_card]
    · intro i _ hi
      simp [hi]
    · intro hzero
      exact (hzero (Finset.mem_range.mpr (by omega))).elim

/-! ## Singleton streams at capacity one -/

def umSingletonStreamCache {U : Type*} {T : ℕ} (req : Fin T → U)
    (t : Fin (T + 1)) : Finset U :=
  if hz : t.val = 0 then ∅ else {req ⟨t.val - 1, by omega⟩}

def umSingletonStreamReads {U : Type*} [DecidableEq U] {T : ℕ}
    (w : U → ℝ) (req : Fin T → U) : ℝ :=
  ∑ t, umVolume w ({req t} \ umSingletonStreamCache req t.castSucc)

/-- Serving a singleton at capacity one forces the complete boundary cache.
This includes the empty start and permits arbitrary internal policy state. -/
theorem um_singleton_offline_cache_forced {U : Type*} [DecidableEq U] {T : ℕ}
    (req : Fin T → U) (O : Fin (T + 1) → Finset U) (hzero : O 0 = ∅)
    (hcap : ∀ t, (O t).card ≤ 1) (hserve : ∀ t, req t ∈ O t.succ) :
    ∀ t, O t = umSingletonStreamCache req t := by
  intro t
  by_cases hz : t.val = 0
  · have ht : t = 0 := Fin.ext hz
    simp [ht, hzero, umSingletonStreamCache]
  · let i : Fin T := ⟨t.val - 1, by omega⟩
    have ht : i.succ = t := Fin.ext (by dsimp [i]; omega)
    have hs : {req i} ⊆ O t := Finset.singleton_subset_iff.mpr (ht ▸ hserve i)
    have he : {req i} = O t := Finset.eq_of_subset_of_card_le hs (by simpa using hcap t)
    simpa [umSingletonStreamCache, hz, i] using he.symm

theorem um_singleton_stream_optimal_and_peak {U : Type*} [DecidableEq U] {T : ℕ}
    (w : U → ℝ) (req : Fin T → U) (O : Fin (T + 1) → Finset U)
    (hzero : O 0 = ∅) (hcap : ∀ t, (O t).card ≤ 1)
    (hserve : ∀ t, req t ∈ O t.succ) :
    umSingletonStreamReads w req =
      ∑ t : Fin T, umVolume w (O t.succ \ O t.castSucc) ∧
    (∀ t : Fin T,
      (∀ E ⊆ umSingletonStreamCache req t.castSucc \ {req t},
        umVolume (fun _ => (1 : ℝ)) (umSingletonStreamCache req t.castSucc \ E) ≤ 1) ∧
      (∀ L ⊆ {req t} \ umSingletonStreamCache req t.castSucc,
        umVolume (fun _ => (1 : ℝ))
          ((umSingletonStreamCache req t.castSucc ∩ {req t}) ∪ L) ≤ 1)) := by
  have hforced := um_singleton_offline_cache_forced req O hzero hcap hserve
  refine ⟨?_, ?_⟩
  · unfold umSingletonStreamReads
    apply Finset.sum_congr rfl
    intro t _
    rw [hforced t.succ, hforced t.castSucc]
    simp [umSingletonStreamCache]
  · intro t
    have hc : umVolume (fun _ : U => (1 : ℝ)) (umSingletonStreamCache req t.castSucc) ≤ 1 := by
      unfold umSingletonStreamCache
      split_ifs <;> simp [umVolume]
    obtain ⟨he, hl, _⟩ := um_evict_before_read_hard_peak (fun _ : U => (by norm_num : (0 : ℝ) ≤ 1))
      (umSingletonStreamCache req t.castSucc) {req t} hc (by simp [umVolume])
    exact ⟨he, hl⟩

/-! ## Constructible finite-action planning with vector budgets -/

def umZonesWithin (used cap : UMMemoryZones) : Prop :=
  used.ctrl ≤ cap.ctrl ∧ used.pin ≤ cap.pin ∧ used.field ≤ cap.field ∧
    used.ghost ≤ cap.ghost ∧ used.proof ≤ cap.proof

instance (used cap : UMMemoryZones) : Decidable (umZonesWithin used cap) :=
  inferInstanceAs (Decidable (_ ∧ _ ∧ _ ∧ _ ∧ _))

def umZoneBytes (z : UMMemoryZones) : Fin 5 → ℕ :=
  ![z.ctrl, z.pin, z.field, z.ghost, z.proof]

structure UMConstructibleSystem (Z O Y J : Type*) where
  actions : Z → Finset O
  terminal : Z → Bool
  enabled : Z → O → Bool
  outcomes : Z → O → Finset Y
  next : Z → O → Y → Z
  cost : Z → O → Y → J → ℕ
  legal : Z → O → Y → Bool
  zones : Z → UMMemoryZones
  changedZone : Z → O → Fin 5
  zoneCap : UMMemoryZones
  maxBytes : ℕ
  partition : umResidentBytes zoneCap ≤ maxBytes
  exitReserve : J → ℕ
  exitCost : Z → J → ℕ
  exitBound : ∀ z j, exitCost z j ≤ exitReserve j

def umConstructibleSafe {Z O Y J : Type*} [Fintype J]
    (P : UMConstructibleSystem Z O Y J) (z : Z) (spent B : J → ℕ) : Prop :=
  umZonesWithin (P.zones z) P.zoneCap ∧ ∀ j, spent j + P.exitReserve j ≤ B j

instance {Z O Y J : Type*} [Fintype J] (P : UMConstructibleSystem Z O Y J)
    (z : Z) (spent B : J → ℕ) : Decidable (umConstructibleSafe P z spent B) :=
  inferInstanceAs (Decidable (_ ∧ ∀ _j, _))

/-- Every outcome checks its own resource vector and zone partition.  A step
may alter only its named zone; another zone cannot subsidize an eviction. -/
def umConstructibleAdmitted {Z O Y J : Type*} [Fintype J]
    (P : UMConstructibleSystem Z O Y J) (z : Z) (spent B : J → ℕ) (o : O) (y : Y) : Bool :=
  P.legal z o y && decide (umZonesWithin (P.zones (P.next z o y)) P.zoneCap ∧
    (∀ j, spent j + P.cost z o y j + P.exitReserve j ≤ B j) ∧
    ∀ q, q ≠ P.changedZone z o →
      umZoneBytes (P.zones (P.next z o y)) q = umZoneBytes (P.zones z) q)

def umConstructibleWinBool {Z O Y J : Type*} [Fintype J]
    (P : UMConstructibleSystem Z O Y J) (B : J → ℕ) : ℕ → Z → (J → ℕ) → Bool
  | 0, z, spent => decide (umConstructibleSafe P z spent B) && P.terminal z
  | r + 1, z, spent => decide (umConstructibleSafe P z spent B) &&
      (P.terminal z || decide (∃ o ∈ P.actions z, P.enabled z o = true ∧
        (P.outcomes z o).Nonempty ∧ ∀ y ∈ P.outcomes z o,
          umConstructibleAdmitted P z spent B o y = true ∧
            umConstructibleWinBool P B r (P.next z o y) (fun j => spent j + P.cost z o y j) = true))

universe uZ uO uY uJ

inductive ConstructibleStrategyTree {Z : Type uZ} {O : Type uO} {Y : Type uY} {J : Type uJ}
    [Fintype J] (P : UMConstructibleSystem Z O Y J) (B : J → ℕ) :
    ℕ → Z → (J → ℕ) → Type (max uZ uO uY uJ) where
  | done {r z spent} : umConstructibleSafe P z spent B → P.terminal z = true →
      ConstructibleStrategyTree P B r z spent
  | act {r z spent} (o : O) : umConstructibleSafe P z spent B → o ∈ P.actions z →
      P.enabled z o = true → (P.outcomes z o).Nonempty →
      (∀ y ∈ P.outcomes z o, umConstructibleAdmitted P z spent B o y = true) →
      (∀ y ∈ P.outcomes z o,
        ConstructibleStrategyTree P B r (P.next z o y) (fun j => spent j + P.cost z o y j)) →
      ConstructibleStrategyTree P B (r + 1) z spent

theorem um_constructible_winning_exact {Z O Y J : Type*} [Fintype J]
    (P : UMConstructibleSystem Z O Y J) (B : J → ℕ) (r : ℕ) (z : Z) (spent : J → ℕ) :
    umConstructibleWinBool P B r z spent = true ↔
      Nonempty (ConstructibleStrategyTree P B r z spent) := by
  classical
  induction r generalizing z spent with
  | zero =>
      simp only [umConstructibleWinBool, Bool.and_eq_true, decide_eq_true_eq]
      constructor
      · rintro ⟨hs, ht⟩; exact ⟨.done hs ht⟩
      · rintro ⟨tree⟩; cases tree with
        | done hs ht => exact ⟨hs, ht⟩
  | succ r ih =>
      simp only [umConstructibleWinBool, Bool.and_eq_true, Bool.or_eq_true, decide_eq_true_eq]
      constructor
      · rintro ⟨hs, ht | ⟨o, ho, he, hn, hall⟩⟩
        · exact ⟨.done hs ht⟩
        · exact ⟨.act o hs ho he hn (fun y hy => (hall y hy).1)
            (fun y hy => Classical.choice ((ih _ _).mp (hall y hy).2))⟩
      · rintro ⟨tree⟩
        cases tree with
        | done hs ht => exact ⟨hs, Or.inl ht⟩
        | act o hs ho he hn ha hall =>
            exact ⟨hs, Or.inr ⟨o, ho, he, hn,
              fun y hy => ⟨ha y hy, (ih _ _).mpr ⟨hall y hy⟩⟩⟩⟩

theorem um_constructible_step_invariants {Z O Y J : Type*} [Fintype J]
    (P : UMConstructibleSystem Z O Y J) (z : Z) (spent B : J → ℕ) (o : O) (y : Y)
    (h : umConstructibleAdmitted P z spent B o y = true) :
    umConstructibleSafe P (P.next z o y) (fun j => spent j + P.cost z o y j) B ∧
    umResidentBytes (P.zones (P.next z o y)) ≤ P.maxBytes ∧
    (∀ q, q ≠ P.changedZone z o →
      umZoneBytes (P.zones (P.next z o y)) q = umZoneBytes (P.zones z) q) := by
  have hh : P.legal z o y = true ∧ decide (umZonesWithin (P.zones (P.next z o y)) P.zoneCap ∧
      (∀ j, spent j + P.cost z o y j + P.exitReserve j ≤ B j) ∧
      ∀ q, q ≠ P.changedZone z o →
        umZoneBytes (P.zones (P.next z o y)) q = umZoneBytes (P.zones z) q) = true := by
    simpa only [umConstructibleAdmitted, Bool.and_eq_true] using h
  have hg := of_decide_eq_true hh.2
  obtain ⟨hz, hb, hl⟩ := hg
  exact ⟨⟨hz, hb⟩, um_five_zone_hard_memory _ _ _ P.partition hz.1 hz.2.1
    hz.2.2.1 hz.2.2.2.1 hz.2.2.2.2, hl⟩

theorem um_constructible_protected_exit {Z O Y J : Type*} [Fintype J]
    (P : UMConstructibleSystem Z O Y J) (z : Z) (spent B : J → ℕ)
    (h : umConstructibleSafe P z spent B) :
    (∀ j, spent j + P.exitCost z j ≤ B j) ∧ umResidentBytes (P.zones z) ≤ P.maxBytes := by
  refine ⟨fun j => (Nat.add_le_add_left (P.exitBound z j) _).trans (h.2 j), ?_⟩
  exact um_five_zone_hard_memory _ _ _ P.partition h.1.1 h.1.2.1 h.1.2.2.1
    h.1.2.2.2.1 h.1.2.2.2.2

end AlayaFormal.OnlineState
