module

public import AlayaFormal.SharedCost.ParameterizedCone
public import AlayaFormal.OnlineState.HilbertQuantization
public import Mathlib.Analysis.SpecialFunctions.ExpDeriv
public import Mathlib.Data.Fintype.Pi
public import Mathlib.Data.Fintype.Prod
public import Mathlib.Data.Fintype.Sum
public import Mathlib.Data.Fintype.Powerset
public import Mathlib.Data.Fintype.Card
public import Mathlib.Order.Interval.Finset.Nat
public import Mathlib.Algebra.Order.Floor.Ring
public import Mathlib.Algebra.Order.Floor.Semiring
public import Mathlib.Tactic.Linarith
public import Mathlib.Tactic.FieldSimp
public import Mathlib.Tactic.Ring
public import Mathlib.Tactic.Positivity

@[expose] public section

/-!
# Dynamic Factorized Online State: Revocable Lower Bounds and Horizon-Free Projective Belief

Formalizes Volume I §3.2 (Proposition 2.1(1)–(3), Theorem 2C(1)–(2), Eqs. 4.1d–4.1g) and
Volume III §I.3 / §C.4 together with Counterexamples C49(a)–(b) and C52:
- **Proposition 2.1(1)**: Treewidth-0 independent ternary slots (`3^n` pairwise distinguishability
  under single-literal universal queries).
- **Proposition 2.1(2) & Counterexamples C49(a)–(b)**: Dynamic paid-ledger `2^k` lower bound across
  all `τ ∈ [0, 1]`, non-Markovianity of root feasible summaries under retraction (C49(a)), and
  separation between zero numerical probability and logical exclusion (C49(b)).
- **Proposition 2.1(3)**: Treewidth-1 star implication system `n + 1` materialized bit flips on
  single root evidence insertion and retraction.
- **Theorem 2C(1) & Counterexample C52**: Orthogonal `(zeroCount : U → ℕ, logPot : U → ℝ)` factor
  slots with lossless zero-likelihood insertion/retraction vs catastrophic overwrite error `> 1 - ε`
  (C52), exact support invariance, shift-invariant oscillation, telescoping sum
  `∑_{s=1}^t 1/(s(s+1)) = 1 - 1/(t+1)`, and horizon-free adaptive step sizes `δ_t = Γ/(2 q_t t(t+1))`
  guaranteeing `D_H(p_t, p̂_t) ≤ Γ(1 - 1/(2(t+1))) < Γ` and `d_TV(p_t, p̂_t) ≤ tanh(Γ/4)` for all `t`.
- **Theorem 2C(2)**: `1`-non-expansiveness of `log-sum-exp` marginalization, max-shifted tail
  truncation at `T_v = log(max 4 (4 K_v / η_v))` keeping the max entry alive with log error in
  `[-η_v/2, 0]` plus `η_v/4` grid rounding (`≤ (3/4) η_v < 2 η_v`), and structural induction over
  `ContractionTree` yielding step-count-independent projective error `≤ Γ + 2 ζ` and marginal/query
  TV error `≤ tanh((Γ + 2 ζ)/4)`.
-/

namespace AlayaFormal.OnlineState

/-! ## §1. Proposition 2.1(1): Treewidth-0 Independent Ternary Slots (`3^n` Lower Bound) -/

section Prop21Part1

/-- Ternary state of an independent Boolean variable slot under revocable unary evidence. -/
inductive SlotState : Type
  | none       : SlotState
  | forceTrue  : SlotState
  | forceFalse : SlotState
  deriving DecidableEq, Repr

instance : Fintype SlotState where
  elems := {.none, .forceTrue, .forceFalse}
  complete x := by cases x <;> simp

theorem card_slotState : Fintype.card SlotState = 3 := rfl

/-- Total number of `n`-slot ternary configurations is `3^n`. -/
theorem card_slotConfigs (n : ℕ) : Fintype.card (Fin n → SlotState) = 3 ^ n := by
  simp [card_slotState]

/-- Local compatibility of a Boolean assignment `b` with ternary slot state `s`. -/
def slotCompat (s : SlotState) (b : Bool) : Prop :=
  match s with
  | .none       => True
  | .forceTrue  => b = true
  | .forceFalse => b = false

/-- Compatible world fiber `Ω(σ) ⊆ (Fin n → Bool)` of slot configuration `σ`. -/
def compatWorlds {n : ℕ} (σ : Fin n → SlotState) : Set (Fin n → Bool) :=
  {w | ∀ i : Fin n, slotCompat (σ i) (w i)}

/-- Canonical witness assignment compatible with any conflict-free ternary configuration `σ`. -/
def canonicalSlotWorld {n : ℕ} (σ : Fin n → SlotState) (i : Fin n) : Bool :=
  match σ i with
  | .forceFalse => false
  | _           => true

theorem canonicalSlotWorld_mem_compatWorlds {n : ℕ} (σ : Fin n → SlotState) :
    canonicalSlotWorld σ ∈ compatWorlds σ := by
  intro i
  unfold canonicalSlotWorld slotCompat
  cases σ i <;> trivial

/-- Proposition 2.1(1a): Every ternary slot configuration induces a nonempty compatible world set. -/
theorem prop2_1_1_compatWorlds_nonempty {n : ℕ} (σ : Fin n → SlotState) :
    (compatWorlds σ).Nonempty :=
  ⟨canonicalSlotWorld σ, canonicalSlotWorld_mem_compatWorlds σ⟩

/-- Single-literal universal entailment query `∀ w ∈ Ω(σ), w i = b`. -/
def singleLiteralUnivQuery {n : ℕ} (σ : Fin n → SlotState) (i : Fin n) (b : Bool) : Prop :=
  ∀ w ∈ compatWorlds σ, w i = b

theorem singleLiteralUnivQuery_true_iff {n : ℕ} (σ : Fin n → SlotState) (i : Fin n) :
    singleLiteralUnivQuery σ i true ↔ σ i = .forceTrue := by
  constructor
  · intro h
    by_contra hne
    let w : Fin n → Bool := fun j ↦ if j = i then false else canonicalSlotWorld σ j
    have hw : w ∈ compatWorlds σ := by
      intro j
      by_cases hji : j = i
      · subst hji
        simp only [w, ↓reduceIte]
        rcases hσ : σ j with _ | _ | _
        · trivial
        · exact absurd hσ hne
        · rfl
      · simp only [w, hji, ↓reduceIte]
        exact canonicalSlotWorld_mem_compatWorlds σ j
    have hwi := h w hw
    simp only [w, ↓reduceIte] at hwi
    exact Bool.false_ne_true hwi
  · intro hσ w hw
    have hi := hw i
    rw [hσ] at hi
    exact hi

theorem singleLiteralUnivQuery_false_iff {n : ℕ} (σ : Fin n → SlotState) (i : Fin n) :
    singleLiteralUnivQuery σ i false ↔ σ i = .forceFalse := by
  constructor
  · intro h
    by_contra hne
    let w : Fin n → Bool := fun j ↦ if j = i then true else canonicalSlotWorld σ j
    have hw : w ∈ compatWorlds σ := by
      intro j
      by_cases hji : j = i
      · subst hji
        simp only [w, ↓reduceIte]
        rcases hσ : σ j with _ | _ | _
        · trivial
        · rfl
        · exact absurd hσ hne
      · simp only [w, hji, ↓reduceIte]
        exact canonicalSlotWorld_mem_compatWorlds σ j
    have hwi := h w hw
    simp only [w, ↓reduceIte] at hwi
    exact Bool.noConfusion hwi
  · intro hσ w hw
    have hi := hw i
    rw [hσ] at hi
    exact hi

/-- Proposition 2.1(1b): Any two distinct configurations `σ₁ ≠ σ₂` are separated by a
single-literal universal query `∀ w ∈ compatWorlds σ, w i = b`. -/
theorem prop2_1_1_pairwise_separated {n : ℕ} {σ₁ σ₂ : Fin n → SlotState} (hne : σ₁ ≠ σ₂) :
    ∃ (i : Fin n) (b : Bool),
      ¬ (singleLiteralUnivQuery σ₁ i b ↔ singleLiteralUnivQuery σ₂ i b) := by
  have ⟨i, hi⟩ : ∃ i, σ₁ i ≠ σ₂ i := Function.ne_iff.mp hne
  by_cases h1 : σ₁ i = .forceTrue
  · refine ⟨i, true, ?_⟩
    rw [singleLiteralUnivQuery_true_iff, singleLiteralUnivQuery_true_iff]
    intro hiff
    exact hi (h1.trans (hiff.mp h1).symm)
  · by_cases h2 : σ₂ i = .forceTrue
    · refine ⟨i, true, ?_⟩
      rw [singleLiteralUnivQuery_true_iff, singleLiteralUnivQuery_true_iff]
      intro hiff
      exact h1 (hiff.mpr h2)
    · refine ⟨i, false, ?_⟩
      rw [singleLiteralUnivQuery_false_iff, singleLiteralUnivQuery_false_iff]
      intro hiff
      rcases hs1 : σ₁ i with _ | _ | _ <;> rcases hs2 : σ₂ i with _ | _ | _
      all_goals simp_all

/-- Proposition 2.1(1c): Any state summary `enc : (Fin n → SlotState) → Q` from which single-literal
universal queries can be answered is injective, forcing `3^n ≤ Fintype.card Q`. -/
theorem prop2_1_1_summary_injective_and_card_lower_bound {n : ℕ} {Q : Type*} [Fintype Q]
    (enc : (Fin n → SlotState) → Q)
    (dec : Q → Fin n → Bool → Prop)
    (hcorrect : ∀ σ i b, dec (enc σ) i b ↔ singleLiteralUnivQuery σ i b) :
    Function.Injective enc ∧ 3 ^ n ≤ Fintype.card Q := by
  have hinj : Function.Injective enc := by
    intro σ₁ σ₂ heq
    by_contra hne
    rcases prop2_1_1_pairwise_separated hne with ⟨i, b, hsep⟩
    apply hsep
    rw [← hcorrect σ₁ i b, ← hcorrect σ₂ i b, heq]
  refine ⟨hinj, ?_⟩
  calc
    3 ^ n = Fintype.card (Fin n → SlotState) := (card_slotConfigs n).symm
    _ ≤ Fintype.card Q := Fintype.card_le_of_injective enc hinj

end Prop21Part1

/-! ## §2. Proposition 2.1(2) & Counterexamples C49(a)–(b): Paid Ledger & Retraction Boundaries -/

section Prop21Part2

/-- Universe of `k` unit-weight shared elements (`some i`) plus one `1/2`-weight private element (`none`). -/
noncomputable def paidLedgerWeight (k : ℕ) : Option (Fin k) → ℝ
  | some _ => 1
  | none   => 1 / 2

/-- Embeds a paid shared-component subset `V ⊆ Fin k` into `Option (Fin k)`. -/
def embedPaidSet {k : ℕ} (V : Finset (Fin k)) : Finset (Option (Fin k)) :=
  V.map ⟨Option.some, Option.some_injective (Fin k)⟩

@[simp]
theorem mem_embedPaidSet_some {k : ℕ} (V : Finset (Fin k)) (i : Fin k) :
    some i ∈ embedPaidSet V ↔ i ∈ V := by
  simp [embedPaidSet]

@[simp]
theorem not_mem_embedPaidSet_none {k : ℕ} (V : Finset (Fin k)) :
    none ∉ embedPaidSet V := by
  simp [embedPaidSet]

/-- Proposition 2.1(2a): For every `τ ∈ [0, 1]`, comparing singleton candidate `{i}` against private
baseline `{p₀}` under `C_τ(·, V)` satisfies `C_τ({i}, V) < C_τ({p₀}, V) ↔ i ∈ V`. -/
theorem prop2_1_2_paid_ledger_strict_cmp_iff {k : ℕ} (τ : ℝ)
    (_hτ : τ ∈ Set.Icc (0 : ℝ) 1) (V : Finset (Fin k)) (i : Fin k) :
    AlayaFormal.SharedCost.paramCost (paidLedgerWeight k) τ {some i} (embedPaidSet V) <
      AlayaFormal.SharedCost.paramCost (paidLedgerWeight k) τ {none} (embedPaidSet V) ↔
      i ∈ V := by
  unfold AlayaFormal.SharedCost.paramCost AlayaFormal.SharedCost.setCost
  have hnone : ({none} : Finset (Option (Fin k))) \ embedPaidSet V = {none} := by
    rw [Finset.sdiff_eq_self_iff_disjoint]
    exact Finset.disjoint_singleton_left.mpr (not_mem_embedPaidSet_none V)
  rw [hnone, Finset.sum_singleton]
  simp only [paidLedgerWeight]
  by_cases hi : i ∈ V
  · have hsome : ({some i} : Finset (Option (Fin k))) \ embedPaidSet V = ∅ := by
      rw [Finset.sdiff_eq_empty_iff_subset, Finset.singleton_subset_iff, mem_embedPaidSet_some]
      exact hi
    rw [hsome, Finset.sum_empty]
    exact ⟨fun _ ↦ hi, fun _ ↦ by linarith⟩
  · have hsome : ({some i} : Finset (Option (Fin k))) \ embedPaidSet V = {some i} := by
      rw [Finset.sdiff_eq_self_iff_disjoint]
      rw [Finset.disjoint_singleton_left, mem_embedPaidSet_some]
      exact hi
    rw [hsome, Finset.sum_singleton]
    exact ⟨fun hlt ↦ absurd (by linarith : ¬ ((1 : ℝ) + τ * _ < 1 / 2 + τ * _)) (not_not.mpr hlt),
      fun hmem ↦ absurd hmem hi⟩

/-- Proposition 2.1(2a, Lower Bound): Any paid-ledger summary `enc : Finset (Fin k) → Q` answering
strict `C_τ` pairwise comparisons for any `τ ∈ [0, 1]` is injective, forcing `2^k ≤ Fintype.card Q`. -/
theorem prop2_1_2_paid_ledger_injective_and_card_lower_bound {k : ℕ} {Q : Type*} [Fintype Q]
    (τ : ℝ) (hτ : τ ∈ Set.Icc (0 : ℝ) 1)
    (enc : Finset (Fin k) → Q)
    (dec : Q → Fin k → Prop)
    (hcorrect : ∀ V i, dec (enc V) i ↔
      AlayaFormal.SharedCost.paramCost (paidLedgerWeight k) τ {some i} (embedPaidSet V) <
        AlayaFormal.SharedCost.paramCost (paidLedgerWeight k) τ {none} (embedPaidSet V)) :
    Function.Injective enc ∧ 2 ^ k ≤ Fintype.card Q := by
  have hinj : Function.Injective enc := by
    intro V₁ V₂ heq
    ext i
    rw [← prop2_1_2_paid_ledger_strict_cmp_iff τ hτ V₁ i,
      ← prop2_1_2_paid_ledger_strict_cmp_iff τ hτ V₂ i,
      ← hcorrect V₁ i, ← hcorrect V₂ i, heq]
  refine ⟨hinj, ?_⟩
  calc
    2 ^ k = Fintype.card (Finset (Fin k)) := by simp
    _ ≤ Fintype.card Q := Fintype.card_le_of_injective enc hinj

/-- Tagged evidence identifiers for Counterexample C49(a). -/
inductive C49EvId : Type
  | e1 : C49EvId
  | e2 : C49EvId
  | e3 : C49EvId
  deriving DecidableEq, Repr

/-- Required Boolean value imposed by each tagged evidence item in C49(a). -/
def c49RequiredVal : C49EvId → Bool
  | .e1 => false
  | .e2 => true
  | .e3 => true

/-- Root feasible Boolean summary `M_root(H) = {y ∈ Bool | ∀ e ∈ H, y = val(e)}`. -/
def rootFeasibleTable (H : Finset C49EvId) : Finset Bool :=
  Finset.univ.filter fun y : Bool ↦ ∀ e ∈ H, y = c49RequiredVal e

def c49History1 : Finset C49EvId := {.e1, .e2}
def c49History2 : Finset C49EvId := {.e1, .e2, .e3}

/-- Root feasible table IS compositional under monotonic constraint union `M_root(H_a ∪ H_b) = M_root(H_a) ∩ M_root(H_b)`. -/
theorem rootFeasibleTable_union (Ha Hb : Finset C49EvId) :
    rootFeasibleTable (Ha ∪ Hb) = rootFeasibleTable Ha ∩ rootFeasibleTable Hb := by
  ext y
  simp only [rootFeasibleTable, Finset.mem_filter, Finset.mem_univ, true_and,
    Finset.mem_union, Finset.mem_inter]
  exact ⟨fun h ↦ ⟨fun e he ↦ h e (Or.inl he), fun e he ↦ h e (Or.inr he)⟩,
    fun ⟨h1, h2⟩ e he ↦ he.elim (h1 e) (h2 e)⟩

/-- Counterexample C49(a) (Proposition 2.1(2b)): `H₁ = {e₁, e₂}` and `H₂ = {e₁, e₂, e₃}` induce the
exact same empty root feasible table `M_root(H₁) = M_root(H₂) = ∅`, yet retracting `e₂` yields
`M_root(H₁ \ {e₂}) = {false} ≠ ∅` whereas `M_root(H₂ \ {e₂}) = ∅`. Consequently, no Markovian
retraction operator on `M_root` alone can exist. -/
theorem counterexample_C49a_root_retraction_non_markov :
    rootFeasibleTable c49History1 = ∅ ∧
      rootFeasibleTable c49History2 = ∅ ∧
      rootFeasibleTable (c49History1.erase .e2) = {false} ∧
      rootFeasibleTable (c49History2.erase .e2) = ∅ ∧
      ¬ ∃ (retractOp : Finset Bool → C49EvId → Finset Bool),
          ∀ H e, retractOp (rootFeasibleTable H) e = rootFeasibleTable (H.erase e) := by
  have h1 : rootFeasibleTable c49History1 = ∅ := by decide
  have h2 : rootFeasibleTable c49History2 = ∅ := by decide
  have h1_ret : rootFeasibleTable (c49History1.erase .e2) = {false} := by decide
  have h2_ret : rootFeasibleTable (c49History2.erase .e2) = ∅ := by decide
  refine ⟨h1, h2, h1_ret, h2_ret, ?_⟩
  rintro ⟨retractOp, hop⟩
  have heq : rootFeasibleTable (c49History1.erase .e2) =
      rootFeasibleTable (c49History2.erase .e2) := by
    rw [← hop c49History1 .e2, ← hop c49History2 .e2, h1, h2]
  rw [h1_ret, h2_ret] at heq
  exact Finset.singleton_ne_empty false heq

/-- Logical prior `Ω₀ = {false, true}` for Counterexample C49(b). -/
def c49bLogicalPrior : Finset Bool := Finset.univ

/-- Degenerate probability prior `p₀ = (1, 0)` on `Ω₀` for Counterexample C49(b). -/
def c49bProbPrior : Bool → ℝ
  | false => 1
  | true  => 0

/-- Target query `Q(false) = true, Q(true) = false` for Counterexample C49(b). -/
def c49bQuery : Bool → Bool
  | false => true
  | true  => false

/-- Counterexample C49(b) (Proposition 2.1(2c)): Full probability `∑_{Q ω = true} p₀(ω) = 1` and
`p₀(true) = 0` do NOT imply logical exclusion of `ω = true` or universal logical validity
`∀ ω ∈ Ω₀, Q(ω) = true`. -/
theorem counterexample_C49b_zero_prob_not_logical_exclusion :
    (∀ ω : Bool, 0 ≤ c49bProbPrior ω) ∧
      (∑ ω ∈ c49bLogicalPrior, c49bProbPrior ω) = 1 ∧
      (∑ ω ∈ c49bLogicalPrior.filter (fun ω ↦ c49bQuery ω = true), c49bProbPrior ω) = 1 ∧
      c49bProbPrior true = 0 ∧
      true ∈ c49bLogicalPrior ∧
      ¬ (∀ ω ∈ c49bLogicalPrior, c49bQuery ω = true) := by
  refine ⟨?_, ?_, ?_, rfl, Finset.mem_univ true, ?_⟩
  · intro ω; cases ω <;> norm_num [c49bProbPrior]
  · simp [c49bLogicalPrior, c49bProbPrior]
  · have hfilt : c49bLogicalPrior.filter (fun ω ↦ c49bQuery ω = true) = {false} := by decide
    rw [hfilt, Finset.sum_singleton]
    rfl
  · intro hall
    have ht := hall true (Finset.mem_univ true)
    exact Bool.false_ne_true ht

end Prop21Part2

/-! ## §3. Proposition 2.1(3): Treewidth-1 Star Implication Graph `n + 1` Materialized Bit Flips -/

section Prop21Part3

/-- Feasible world set of the `n`-leaf treewidth-1 star implication system `y₀ ⇒ y_i` (`1 ≤ i ≤ n`). -/
def starImplicationWorlds (n : ℕ) : Set (Fin (n + 1) → Bool) :=
  {w | ∀ i : Fin n, w 0 = true → w i.succ = true}

/-- Active compatible worlds of the star system under optional root evidence `w 0 = true`. -/
def starActiveWorlds (n : ℕ) (rootForced : Bool) : Set (Fin (n + 1) → Bool) :=
  {w | w ∈ starImplicationWorlds n ∧ (rootForced = true → w 0 = true)}

/-- Materialized must-be-true Boolean flag for variable `v : Fin (n + 1)`. -/
noncomputable def starMustBeTrue (n : ℕ) (rootForced : Bool) (v : Fin (n + 1)) : Bool := by
  classical
  exact decide (∀ w ∈ starActiveWorlds n rootForced, w v = true)

/-- Hamming distance (number of flipped materialized bits) between two `m`-bit state vectors. -/
def boolVecHamming {m : ℕ} (u₁ u₂ : Fin m → Bool) : ℕ :=
  (Finset.univ.filter fun v : Fin m ↦ u₁ v ≠ u₂ v).card

theorem starActiveWorlds_nonempty (n : ℕ) (rootForced : Bool) :
    (starActiveWorlds n rootForced).Nonempty := by
  refine ⟨fun _ ↦ true, ?_⟩
  exact ⟨fun _ _ ↦ rfl, fun _ ↦ rfl⟩

theorem starMustBeTrue_false (n : ℕ) (v : Fin (n + 1)) :
    starMustBeTrue n false v = false := by
  classical
  unfold starMustBeTrue
  rw [decide_eq_false_iff_not]
  intro hall
  have hz : (fun _ : Fin (n + 1) ↦ false) ∈ starActiveWorlds n false := by
    refine ⟨fun _ h0 ↦ Bool.noConfusion h0, fun hrf ↦ Bool.noConfusion hrf⟩
  exact Bool.false_ne_true (hall _ hz)

theorem starMustBeTrue_true (n : ℕ) (v : Fin (n + 1)) :
    starMustBeTrue n true v = true := by
  classical
  unfold starMustBeTrue
  rw [decide_eq_true_eq]
  intro w ⟨hstar, hroot⟩
  have hw0 : w 0 = true := hroot rfl
  refine Fin.cases hw0 (fun i ↦ hstar i hw0) v

/-- Proposition 2.1(3): On the `n`-leaf treewidth-1 star implication graph, all `n + 1` materialized
must-be-true flags are `false` with no root evidence; inserting `w 0 = true` flips all `n + 1`
flags to `true` (Hamming distance `n + 1`); retracting `w 0 = true` flips all `n + 1` flags back
to `false` (Hamming distance `n + 1`). -/
theorem prop2_1_3_star_materialized_flips (n : ℕ) :
    (∀ v : Fin (n + 1), starMustBeTrue n false v = false) ∧
      (∀ v : Fin (n + 1), starMustBeTrue n true v = true) ∧
      boolVecHamming (starMustBeTrue n false) (starMustBeTrue n true) = n + 1 ∧
      boolVecHamming (starMustBeTrue n true) (starMustBeTrue n false) = n + 1 := by
  refine ⟨starMustBeTrue_false n, starMustBeTrue_true n, ?_, ?_⟩
  · unfold boolVecHamming
    have hfilt : (Finset.univ.filter fun v : Fin (n + 1) ↦
        starMustBeTrue n false v ≠ starMustBeTrue n true v) = Finset.univ := by
      ext v
      simp [starMustBeTrue_false, starMustBeTrue_true]
    rw [hfilt, Finset.card_univ, Fintype.card_fin]
  · unfold boolVecHamming
    have hfilt : (Finset.univ.filter fun v : Fin (n + 1) ↦
        starMustBeTrue n true v ≠ starMustBeTrue n false v) = Finset.univ := by
      ext v
      simp [starMustBeTrue_false, starMustBeTrue_true]
    rw [hfilt, Finset.card_univ, Fintype.card_fin]

end Prop21Part3

/-- A lazy star representation stores the single root-evidence slot. The background implication
graph is fixed; reading any materialized flag derives it from that slot. -/
theorem prop2_1_3_star_lazy_vs_materialized_writes (n : ℕ) :
    boolVecHamming (starMustBeTrue n false) (starMustBeTrue n true) = n + 1 ∧
      boolVecHamming (starMustBeTrue n true) (starMustBeTrue n false) = n + 1 ∧
      boolVecHamming (fun _ : Fin 1 ↦ false) (fun _ ↦ true) = 1 ∧
      boolVecHamming (fun _ : Fin 1 ↦ true) (fun _ ↦ false) = 1 := by
  obtain ⟨_, _, hins, hret⟩ := prop2_1_3_star_materialized_flips n
  exact ⟨hins, hret, by simp [boolVecHamming], by simp [boolVecHamming]⟩

/-! ## §4A. Oscillation, Grid Rounding, TV–Hilbert Contraction, and Counterexample C52 -/

section OscillationAndContraction

/-- Oscillation `osc_S(f) = max_{u ∈ S} f(u) - min_{u ∈ S} f(u)` on a nonempty finite set `S`. -/
noncomputable def tableOscOn {U : Type*} (S : Finset U) (hS : S.Nonempty) (f : U → ℝ) : ℝ :=
  S.sup' hS f - S.inf' hS f

theorem tableOscOn_le_iff {U : Type*} (S : Finset U) (hS : S.Nonempty) (f : U → ℝ) (B : ℝ) :
    tableOscOn S hS f ≤ B ↔ ∀ u₁ ∈ S, ∀ u₂ ∈ S, f u₁ - f u₂ ≤ B := by
  unfold tableOscOn
  constructor
  · intro hle u₁ hu₁ u₂ hu₂
    have hsup : f u₁ ≤ S.sup' hS f := Finset.le_sup' f hu₁
    have hinf : S.inf' hS f ≤ f u₂ := Finset.inf'_le f hu₂
    linarith
  · intro hpair
    have hsup : S.sup' hS f ≤ B + S.inf' hS f := by
      refine Finset.sup'_le hS f fun u₁ hu₁ ↦ ?_
      have hinf : f u₁ - B ≤ S.inf' hS f := by
        refine Finset.le_inf' hS f fun u₂ hu₂ ↦ ?_
        linarith [hpair u₁ hu₁ u₂ hu₂]
      linarith
    linarith

theorem tableOscOn_nonneg {U : Type*} (S : Finset U) (hS : S.Nonempty) (f : U → ℝ) :
    0 ≤ tableOscOn S hS f := by
  rcases hS with ⟨u₀, hu₀⟩
  have h1 : f u₀ ≤ S.sup' ⟨u₀, hu₀⟩ f := Finset.le_sup' f hu₀
  have h2 : S.inf' ⟨u₀, hu₀⟩ f ≤ f u₀ := Finset.inf'_le f hu₀
  unfold tableOscOn
  linarith

theorem diff_le_tableOscOn {U : Type*} (S : Finset U) (hS : S.Nonempty) (f : U → ℝ)
    {u₁ u₂ : U} (hu₁ : u₁ ∈ S) (hu₂ : u₂ ∈ S) :
    f u₁ - f u₂ ≤ tableOscOn S hS f :=
  (tableOscOn_le_iff S hS f (tableOscOn S hS f)).mp le_rfl u₁ hu₁ u₂ hu₂

/-- Shift invariance of table oscillation `osc(f - c) = osc(f)` (Vol. III §C.4). -/
theorem tableOscOn_sub_const {U : Type*} (S : Finset U) (hS : S.Nonempty) (f : U → ℝ) (c : ℝ) :
    tableOscOn S hS (fun u ↦ f u - c) = tableOscOn S hS f := by
  apply le_antisymm
  · rw [tableOscOn_le_iff]
    intro u₁ hu₁ u₂ hu₂
    have h := diff_le_tableOscOn S hS f hu₁ hu₂
    linarith
  · rw [tableOscOn_le_iff]
    intro u₁ hu₁ u₂ hu₂
    have h := diff_le_tableOscOn S hS (fun u ↦ f u - c) hu₁ hu₂
    linarith

theorem tableOscOn_add_const {U : Type*} (S : Finset U) (hS : S.Nonempty) (f : U → ℝ) (c : ℝ) :
    tableOscOn S hS (fun u ↦ f u + c) = tableOscOn S hS f := by
  have h : (fun u ↦ f u + c) = (fun u ↦ f u - (-c)) := by ext u; ring
  rw [h, tableOscOn_sub_const]

theorem tableOscOn_add_le {U : Type*} (S : Finset U) (hS : S.Nonempty) (f g : U → ℝ) :
    tableOscOn S hS (fun u ↦ f u + g u) ≤ tableOscOn S hS f + tableOscOn S hS g := by
  rw [tableOscOn_le_iff]
  intro u₁ hu₁ u₂ hu₂
  have hf := diff_le_tableOscOn S hS f hu₁ hu₂
  have hg := diff_le_tableOscOn S hS g hu₁ hu₂
  linarith

theorem tableOscOn_of_bdd_interval {U : Type*} (S : Finset U) (hS : S.Nonempty)
    {f : U → ℝ} {a b : ℝ} (hbdd : ∀ u ∈ S, a ≤ f u ∧ f u ≤ b) :
    tableOscOn S hS f ≤ b - a := by
  rw [tableOscOn_le_iff]
  intro u₁ hu₁ u₂ hu₂
  have h1 := (hbdd u₁ hu₁).2
  have h2 := (hbdd u₂ hu₂).1
  linarith

/-- A uniform absolute bound `L` implies oscillation at most `2 L`, connecting the two common
increment conventions without assuming that the increments are nonnegative. -/
theorem tableOscOn_le_two_mul_of_abs_le {U : Type*} (S : Finset U) (hS : S.Nonempty)
    {f : U → ℝ} {L : ℝ} (h : ∀ u ∈ S, |f u| ≤ L) :
    tableOscOn S hS f ≤ 2 * L := by
  have hbdd : ∀ u ∈ S, -L ≤ f u ∧ f u ≤ L := fun u hu ↦ abs_le.mp (h u hu)
  have hosc := tableOscOn_of_bdd_interval S hS hbdd
  linarith

/-- Deterministic nearest-grid rounding to `δ ℤ` (`δ > 0`) with half-up tie breaking. -/
noncomputable def roundToGrid (δ : ℝ) (v : ℝ) : ℝ :=
  δ * (⌊v / δ + 1 / 2⌋ : ℝ)

theorem abs_roundToGrid_sub_le {δ : ℝ} (hδ : 0 < δ) (v : ℝ) :
    |roundToGrid δ v - v| ≤ δ / 2 := by
  unfold roundToGrid
  have hle : (⌊v / δ + 1 / 2⌋ : ℝ) ≤ v / δ + 1 / 2 := Int.floor_le (v / δ + 1 / 2)
  have hlt : v / δ + 1 / 2 < (⌊v / δ + 1 / 2⌋ : ℝ) + 1 := Int.lt_floor_add_one (v / δ + 1 / 2)
  have hup : δ * (⌊v / δ + 1 / 2⌋ : ℝ) - v ≤ δ / 2 := by
    have hm := mul_le_mul_of_nonneg_left hle (le_of_lt hδ)
    have hdiv : δ * (v / δ + 1 / 2) = v + δ / 2 := by field_simp [ne_of_gt hδ]
    linarith
  have hlo : -(δ / 2) ≤ δ * (⌊v / δ + 1 / 2⌋ : ℝ) - v := by
    have hm := mul_lt_mul_of_pos_left hlt hδ
    have hdiv : δ * (v / δ + 1 / 2) = v + δ / 2 := by field_simp [ne_of_gt hδ]
    linarith
  exact abs_le.mpr ⟨hlo, hup⟩

/-- Grid rounding to `δ ℤ` followed by minimum-zeroing shift `q(u) - min_{w ∈ S} q(w)`. -/
noncomputable def quantizeZeroMin {U : Type*} (S : Finset U) (hS : S.Nonempty)
    (δ : ℝ) (f : U → ℝ) (u : U) : ℝ :=
  roundToGrid δ (f u) - S.inf' hS (fun w ↦ roundToGrid δ (f w))

theorem tableOscOn_quantizeZeroMin_sub_le {U : Type*} (S : Finset U) (hS : S.Nonempty)
    {δ : ℝ} (hδ : 0 < δ) (f : U → ℝ) :
    tableOscOn S hS (fun u ↦ quantizeZeroMin S hS δ f u - f u) ≤ δ := by
  let c := S.inf' hS (fun w ↦ roundToGrid δ (f w))
  have hrew : (fun u ↦ quantizeZeroMin S hS δ f u - f u) =
      (fun u ↦ (roundToGrid δ (f u) - f u) - c) := by
    ext u; unfold quantizeZeroMin; ring
  rw [hrew, tableOscOn_sub_const]
  calc
    tableOscOn S hS (fun u ↦ roundToGrid δ (f u) - f u)
      ≤ δ / 2 - -(δ / 2) :=
        tableOscOn_of_bdd_interval S hS (a := -(δ / 2)) (b := δ / 2) fun u _ ↦
          abs_le.mp (abs_roundToGrid_sub_le hδ (f u))
    _ = δ := by ring

/-- Half-`L¹` total variation distance `d_TV(p, q) = (1/2) ∑_x |p(x) - q(x)|` over `[Fintype X]`. -/
noncomputable def globalTvDist {X : Type*} [Fintype X] (p q : X → ℝ) : ℝ :=
  (1 / 2 : ℝ) * ∑ x : X, |p x - q x|

theorem tanh_quarter_eq_exp_half (D : ℝ) :
    Real.tanh (D / 4) = (Real.exp (D / 2) - 1) / (Real.exp (D / 2) + 1) := by
  rw [Real.tanh_eq_sinh_div_cosh, Real.sinh_eq, Real.cosh_eq]
  set e := Real.exp (D / 4)
  have he_pos : 0 < e := Real.exp_pos (D / 4)
  have he_ne : e ≠ 0 := ne_of_gt he_pos
  have hneg : Real.exp (-(D / 4)) = e⁻¹ := Real.exp_neg (D / 4)
  have hsq : e * e = Real.exp (D / 2) := by
    dsimp [e]
    rw [← Real.exp_add]
    ring_nf
  rw [hneg, ← hsq]
  have hden_pos : 0 < e * e + 1 := by positivity
  field_simp [he_ne, ne_of_gt hden_pos]

/-- Fundamental TV–Hilbert projective contraction inequality (Vol. III §C.3 / [R60]):
for any two probability distributions `p, q` sharing nonempty support `S` with
`D_H(p, q) ≤ D`, we have `d_TV(p, q) ≤ tanh(D / 4)`. -/
theorem tvDist_le_tanh_quarter_of_hilbert_le {X : Type*} [Fintype X] [DecidableEq X]
    (S : Finset X) (hS : S.Nonempty) {p q : X → ℝ}
    (hp_pos : ∀ x ∈ S, 0 < p x) (hp_zero : ∀ x ∉ S, p x = 0) (hp_sum : ∑ x : X, p x = 1)
    (hq_pos : ∀ x ∈ S, 0 < q x) (hq_zero : ∀ x ∉ S, q x = 0) (hq_sum : ∑ x : X, q x = 1)
    {D : ℝ} (hD : AlayaFormal.SharedCost.hilbertSymDom S hS p q ≤ D) :
    globalTvDist p q ≤ Real.tanh (D / 4) := by
  have hD_nn : 0 ≤ D := le_trans
    (AlayaFormal.SharedCost.hilbertSymDom_nonneg_symm_and_scale_invariant
      S hS hp_pos hq_pos zero_lt_one zero_lt_one).1 hD
  have hp_S : ∑ x ∈ S, p x = 1 := by
    rw [← hp_sum]
    exact Finset.sum_subset (Finset.subset_univ S) fun x _ hx ↦ hp_zero x hx
  have hq_S : ∑ x ∈ S, q x = 1 := by
    rw [← hq_sum]
    exact Finset.sum_subset (Finset.subset_univ S) fun x _ hx ↦ hq_zero x hx
  have htv_S : globalTvDist p q = (1 / 2 : ℝ) * ∑ x ∈ S, |p x - q x| := by
    unfold globalTvDist
    congr 1
    symm
    exact Finset.sum_subset (Finset.subset_univ S) fun x _ hx ↦ by
      rw [hp_zero x hx, hq_zero x hx, sub_self, abs_zero]
  let S_pos := S.filter fun x ↦ q x ≤ p x
  let S_neg := S.filter fun x ↦ ¬ (q x ≤ p x)
  let P_pos := ∑ x ∈ S_pos, p x
  let Q_pos := ∑ x ∈ S_pos, q x
  have hp_split : P_pos + ∑ x ∈ S_neg, p x = 1 := by
    dsimp [P_pos, S_pos, S_neg]
    rw [Finset.sum_filter_add_sum_filter_not, hp_S]
  have hq_split : Q_pos + ∑ x ∈ S_neg, q x = 1 := by
    dsimp [Q_pos, S_pos, S_neg]
    rw [Finset.sum_filter_add_sum_filter_not, hq_S]
  have htv_eq : globalTvDist p q = P_pos - Q_pos := by
    rw [htv_S]
    have habs_split : (∑ x ∈ S, |p x - q x|) =
        (∑ x ∈ S_pos, |p x - q x|) + ∑ x ∈ S_neg, |p x - q x| := by
      dsimp [S_pos, S_neg]
      exact (Finset.sum_filter_add_sum_filter_not S (fun x ↦ q x ≤ p x) _).symm
    have hpos_abs : ∑ x ∈ S_pos, |p x - q x| = P_pos - Q_pos := by
      rw [← Finset.sum_sub_distrib]
      refine Finset.sum_congr rfl fun x hx ↦ abs_of_nonneg ?_
      have hqx : q x ≤ p x := (Finset.mem_filter.mp hx).2
      linarith
    have hneg_abs : ∑ x ∈ S_neg, |p x - q x| = (∑ x ∈ S_neg, q x) - ∑ x ∈ S_neg, p x := by
      rw [← Finset.sum_sub_distrib]
      refine Finset.sum_congr rfl fun x hx ↦ ?_
      have hqx : ¬ (q x ≤ p x) := (Finset.mem_filter.mp hx).2
      rw [abs_of_nonpos (by linarith)]
      ring
    rw [habs_split, hpos_abs, hneg_abs]
    linarith
  let L_pq := AlayaFormal.SharedCost.directedLogDom S hS p q
  let L_qp := AlayaFormal.SharedCost.directedLogDom S hS q p
  let M := Real.exp L_pq
  let m := (Real.exp L_qp)⁻¹
  have hm_pos : 0 < m := inv_pos.mpr (Real.exp_pos L_qp)
  have hM_bound : ∀ x ∈ S, p x ≤ M * q x := by
    intro x hx
    have hlog : Real.log (p x / q x) ≤ L_pq :=
      Finset.le_sup' (fun u ↦ Real.log (p u / q u)) hx
    have hdiv : p x / q x ≤ M := by
      rw [← Real.exp_log (div_pos (hp_pos x hx) (hq_pos x hx))]
      exact Real.exp_le_exp.mpr hlog
    exact (div_le_iff₀ (hq_pos x hx)).mp hdiv
  have hm_bound : ∀ x ∈ S, m * q x ≤ p x := by
    intro x hx
    have hlog : Real.log (q x / p x) ≤ L_qp :=
      Finset.le_sup' (fun u ↦ Real.log (q u / p u)) hx
    have hdiv : q x / p x ≤ Real.exp L_qp := by
      rw [← Real.exp_log (div_pos (hq_pos x hx) (hp_pos x hx))]
      exact Real.exp_le_exp.mpr hlog
    have hmul : q x ≤ Real.exp L_qp * p x := (div_le_iff₀ (hp_pos x hx)).mp hdiv
    have hinv := mul_le_mul_of_nonneg_left hmul (le_of_lt hm_pos)
    dsimp [m] at hinv ⊢
    rwa [inv_mul_cancel_left₀ (ne_of_gt (Real.exp_pos L_qp))] at hinv
  let t := Real.exp (D / 2)
  have ht_ge1 : 1 ≤ t := Real.one_le_exp (by linarith)
  have hMt : M ≤ t * t * m := by
    have hexp_le : Real.exp (L_pq + L_qp) ≤ Real.exp D :=
      Real.exp_le_exp.mpr hD
    have htt : t * t = Real.exp D := by
      dsimp [t]
      rw [← Real.exp_add]
      ring_nf
    rw [Real.exp_add, ← htt] at hexp_le
    have hmul := mul_le_mul_of_nonneg_right hexp_le (le_of_lt hm_pos)
    dsimp [M, m] at hmul ⊢
    rwa [mul_inv_cancel_right₀ (ne_of_gt (Real.exp_pos L_qp))] at hmul
  have hpx_t : ∀ x ∈ S, p x ≤ t * t * m * q x := fun x hx ↦
    le_trans (hM_bound x hx) (mul_le_mul_of_nonneg_right hMt (le_of_lt (hq_pos x hx)))
  have h1_le_ttm : 1 ≤ t * t * m := by
    calc
      (1 : ℝ) = ∑ x ∈ S, p x := hp_S.symm
      _ ≤ ∑ x ∈ S, (t * t * m * q x) := Finset.sum_le_sum hpx_t
      _ = t * t * m * ∑ x ∈ S, q x := (Finset.mul_sum S q (t * t * m)).symm
      _ = t * t * m := by rw [hq_S, mul_one]
  have hm_le_1 : m ≤ 1 := by
    calc
      m = m * ∑ x ∈ S, q x := by rw [hq_S, mul_one]
      _ = ∑ x ∈ S, (m * q x) := Finset.mul_sum S q m
      _ ≤ ∑ x ∈ S, p x := Finset.sum_le_sum hm_bound
      _ = 1 := hp_S
  have hA : P_pos ≤ t * t * m * Q_pos := by
    calc
      P_pos ≤ ∑ x ∈ S_pos, (t * t * m * q x) :=
        Finset.sum_le_sum fun x hx ↦ hpx_t x (Finset.mem_filter.mp hx).1
      _ = t * t * m * Q_pos := (Finset.mul_sum S_pos q (t * t * m)).symm
  have hB : m * (1 - Q_pos) ≤ 1 - P_pos := by
    have hneg_sum : m * ∑ x ∈ S_neg, q x ≤ ∑ x ∈ S_neg, p x := by
      rw [Finset.mul_sum]
      exact Finset.sum_le_sum fun x hx ↦ hm_bound x (Finset.mem_filter.mp hx).1
    have hq_neg : ∑ x ∈ S_neg, q x = 1 - Q_pos := by linarith [hq_split]
    rw [hq_neg] at hneg_sum
    linarith [hp_split, hneg_sum]
  rw [htv_eq, tanh_quarter_eq_exp_half]
  change P_pos - Q_pos ≤ (t - 1) / (t + 1)
  rw [le_div_iff₀ (by linarith : 0 < t + 1)]
  rcases eq_or_lt_of_le ht_ge1 with ht_eq | ht_gt
  · rw [← ht_eq] at h1_le_ttm hA ⊢
    have hm_eq : m = 1 := by linarith
    rw [hm_eq] at hA
    linarith
  · have hcomb1 : (1 - m) * P_pos ≤ (1 - m) * (t * t * m * Q_pos) :=
      mul_le_mul_of_nonneg_left hA (by linarith)
    have hcomb2 : (t * t * m - 1) * P_pos ≤ (t * t * m - 1) * (1 - m + m * Q_pos) :=
      mul_le_mul_of_nonneg_left (by linarith) (by linarith)
    have hid :
        (t - 1) * m * (t - 1) - (t - 1) * m * ((P_pos - Q_pos) * (t + 1)) =
          (t * m - 1) ^ 2 +
            ((1 - m) * (t * t * m * Q_pos) - (1 - m) * P_pos) +
            ((t * t * m - 1) * (1 - m + m * Q_pos) - (t * t * m - 1) * P_pos) := by
      ring
    have hprod : (t - 1) * m * ((P_pos - Q_pos) * (t + 1)) ≤ (t - 1) * m * (t - 1) := by
      linarith [hid, sq_nonneg (t * m - 1), hcomb1, hcomb2]
    exact le_of_mul_le_mul_left hprod (mul_pos (by linarith) hm_pos)

/-- Direct corollary `d_TV(p, q) ≤ tanh(D_H(p, q) / 4)`. -/
theorem tvDist_le_tanh_quarter_hilbert {X : Type*} [Fintype X] [DecidableEq X]
    (S : Finset X) (hS : S.Nonempty) {p q : X → ℝ}
    (hp_pos : ∀ x ∈ S, 0 < p x) (hp_zero : ∀ x ∉ S, p x = 0) (hp_sum : ∑ x : X, p x = 1)
    (hq_pos : ∀ x ∈ S, 0 < q x) (hq_zero : ∀ x ∉ S, q x = 0) (hq_sum : ∑ x : X, q x = 1) :
    globalTvDist p q ≤ Real.tanh (AlayaFormal.SharedCost.hilbertSymDom S hS p q / 4) :=
  tvDist_le_tanh_quarter_of_hilbert_le S hS hp_pos hp_zero hp_sum hq_pos hq_zero hq_sum le_rfl

/-- Dynamic local factor slot `(zeroCount : U → ℕ, logPot : U → ℝ)` separating structural zero-count
masks from underlying finite real log-potentials (Theorem 2C). -/
structure FactorSlot (U : Type*) where
  zeroCount : U → ℕ
  logPot    : U → ℝ

/-- Insert a zero-likelihood observation on branches satisfying `isZero`: increments `zeroCount`
without overwriting `logPot`. -/
def FactorSlot.insertZeroMask {U : Type*} (slot : FactorSlot U) (isZero : U → Bool) :
    FactorSlot U where
  zeroCount u := if isZero u then slot.zeroCount u + 1 else slot.zeroCount u
  logPot := slot.logPot

/-- Retract a zero-likelihood observation on branches satisfying `isZero`: decrements `zeroCount`
while preserving `logPot` untouched. -/
def FactorSlot.retractZeroMask {U : Type*} (slot : FactorSlot U) (isZero : U → Bool) :
    FactorSlot U where
  zeroCount u := if isZero u then slot.zeroCount u - 1 else slot.zeroCount u
  logPot := slot.logPot

/-- Lossless exact recovery of `(zeroCount, logPot)` after inserting and retracting any zero-mask. -/
theorem FactorSlot.retract_insertZeroMask {U : Type*} (slot : FactorSlot U) (isZero : U → Bool) :
    (slot.insertZeroMask isZero).retractZeroMask isZero = slot := by
  cases slot
  simp only [FactorSlot.insertZeroMask, FactorSlot.retractZeroMask, FactorSlot.mk.injEq, and_true]
  ext u
  cases isZero u <;> simp

/-- Normalized posterior induced by a single factor slot on finite domain `U` (uniform base prior). -/
noncomputable def slotPosterior {U : Type*} [Fintype U] (slot : FactorSlot U) (u : U) : ℝ :=
  let w := fun v : U ↦ if slot.zeroCount v = 0 then Real.exp (slot.logPot v) else 0
  w u / ∑ v : U, w v

/-- Naive destructive zero-likelihood overwrite-and-retract on `u = true`: overwrites `logPot true`
during zero-likelihood observation so retraction resets `logPot true` to baseline `c_reset`. -/
def naiveOverwriteRetractSlot (slot : FactorSlot Bool) (c_reset : ℝ) : FactorSlot Bool where
  zeroCount := slot.zeroCount
  logPot b := if b then c_reset else slot.logPot false

/-- Counterexample C52: While `(z, ℓ)` separation restores the exact pre-zero posterior (`d_TV = 0`),
overwriting `ℓ` on a zero-likelihood observation and resetting to any fixed baseline `c_reset` upon
retraction incurs posterior TV error `> 1 - ε` for arbitrarily small `ε > 0`. -/
theorem counterexample_C52_overwrite_catastrophic_tv_error (c_reset : ℝ) {ε : ℝ} (hε : 0 < ε) :
    ∃ slot : FactorSlot Bool,
      (∀ b, slot.zeroCount b = 0) ∧
      globalTvDist (slotPosterior ((slot.insertZeroMask (fun b ↦ b)).retractZeroMask (fun b ↦ b)))
        (slotPosterior slot) = 0 ∧
      1 - ε < globalTvDist (slotPosterior slot) (slotPosterior (naiveOverwriteRetractSlot slot c_reset)) := by
  let E : ℝ := 2 / ε + 2
  have hE_gt2 : 2 < E := by
    have hdiv : 0 < 2 / ε := div_pos (by norm_num) hε
    dsimp [E]
    linarith
  have hE_pos : 0 < E := by linarith
  let B : ℝ := Real.log E
  have hexpB : Real.exp B = E := Real.exp_log hE_pos
  let slot : FactorSlot Bool := {
    zeroCount := fun _ ↦ 0
    logPot := fun b ↦ if b then c_reset + 2 * B else c_reset + B
  }
  refine ⟨slot, fun _ ↦ rfl, ?_, ?_⟩
  · rw [FactorSlot.retract_insertZeroMask]
    unfold globalTvDist
    simp
  · let slot_bad := naiveOverwriteRetractSlot slot c_reset
    have h1 : Real.exp (c_reset + 2 * B) = Real.exp c_reset * (E * E) := by
      rw [show c_reset + 2 * B = c_reset + B + B by ring, Real.exp_add, Real.exp_add, hexpB]
      ring
    have h2 : Real.exp (c_reset + B) = Real.exp c_reset * E := by
      rw [Real.exp_add, hexpB]
    have hc : Real.exp c_reset ≠ 0 := ne_of_gt (Real.exp_pos c_reset)
    have hp_false : slotPosterior slot false = 1 / (1 + E) := by
      unfold slotPosterior
      simp only [Fintype.sum_bool, slot, Bool.false_eq_true, ↓reduceIte]
      rw [h1, h2]
      field_simp [hc, ne_of_gt hE_pos, show E + 1 ≠ 0 by linarith, show 1 + E ≠ 0 by linarith]
      ring
    have hp_true : slotPosterior slot true = E / (1 + E) := by
      unfold slotPosterior
      simp only [Fintype.sum_bool, slot, Bool.false_eq_true, ↓reduceIte]
      rw [h1, h2]
      field_simp [hc, ne_of_gt hE_pos, show E + 1 ≠ 0 by linarith, show 1 + E ≠ 0 by linarith]
      ring
    have hq_false : slotPosterior slot_bad false = E / (1 + E) := by
      unfold slotPosterior
      simp only [Fintype.sum_bool, slot_bad, naiveOverwriteRetractSlot, slot, Bool.false_eq_true,
        ↓reduceIte]
      rw [h2]
      field_simp [hc, show 1 + E ≠ 0 by linarith]
    have hq_true : slotPosterior slot_bad true = 1 / (1 + E) := by
      unfold slotPosterior
      simp only [Fintype.sum_bool, slot_bad, naiveOverwriteRetractSlot, slot, Bool.false_eq_true,
        ↓reduceIte]
      rw [h2]
      field_simp [hc, show 1 + E ≠ 0 by linarith]
    have htv : globalTvDist (slotPosterior slot) (slotPosterior slot_bad) = (E - 1) / (E + 1) := by
      unfold globalTvDist
      rw [Fintype.sum_bool, hp_true, hp_false, hq_true, hq_false]
      have hdiff1 : E / (1 + E) - 1 / (1 + E) = (E - 1) / (E + 1) := by
        field_simp [show 1 + E ≠ 0 by linarith, show E + 1 ≠ 0 by linarith]
        ring
      have hdiff2 : 1 / (1 + E) - E / (1 + E) = -((E - 1) / (E + 1)) := by
        field_simp [show 1 + E ≠ 0 by linarith, show E + 1 ≠ 0 by linarith]
        ring
      have hnn : 0 ≤ (E - 1) / (E + 1) := div_nonneg (by linarith) (by linarith)
      rw [hdiff1, hdiff2, abs_neg, abs_of_nonneg hnn]
      ring
    rw [htv]
    have hgt : 1 - ε < (E - 1) / (E + 1) := by
      rw [lt_div_iff₀ (by linarith : 0 < E + 1)]
      have hE_def : ε * E = 2 + 2 * ε := by
        dsimp [E]
        field_simp [ne_of_gt hε]
      nlinarith
    exact hgt

end OscillationAndContraction

/-! ## §4B. Theorem 2C(1): Factorized Zero-Mask Posterior & Horizon-Free Adaptive Quantization -/

section Theorem2CPart1

/-- Eq. (4.1d) zero-mask indicator product identity:
`∏_{j ∈ J} 1{z_j(proj_j x) = 0} = 1` if `∀ j, z_j(proj_j x) = 0`, and `0` otherwise. -/
theorem prod_zeroMask_eq_ite {X J : Type*} [Fintype J]
    {D : J → Type*} (proj : (j : J) → X → D j)
    (z : (j : J) → D j → ℕ) (x : X) :
    (∏ j : J, (if z j (proj j x) = 0 then (1 : ℝ) else 0)) =
      if ∀ j : J, z j (proj j x) = 0 then 1 else 0 := by
  classical
  by_cases hall : ∀ j : J, z j (proj j x) = 0
  · rw [ite_eq_left_of_eq_true _ _ (eq_true hall)]
    exact Finset.prod_eq_one fun j _ ↦ ite_eq_left_of_eq_true _ _ (eq_true (hall j))
  · rw [ite_eq_right_of_eq_false _ _ (eq_false hall)]
    push Not at hall
    rcases hall with ⟨j₀, hj₀⟩
    exact Finset.prod_eq_zero (Finset.mem_univ j₀) (ite_eq_right_of_eq_false _ _ (eq_false hj₀))

/-- Unnormalized factorized weight of Eq. (4.1d):
`K_stat(x) * (∏_j 1{z_j(x_{S_j}) = 0}) * exp(∑_j ℓ_j(x_{S_j}))`. -/
noncomputable def factorUnnormWeight {X J : Type*} [Fintype J]
    {D : J → Type*} (proj : (j : J) → X → D j)
    (K_stat : X → ℝ) (z : (j : J) → D j → ℕ) (ℓ : (j : J) → D j → ℝ) (x : X) : ℝ :=
  by
    classical
    exact if ∀ j : J, z j (proj j x) = 0 then
      K_stat x * Real.exp (∑ j : J, ℓ j (proj j x))
    else
      0

/-- Normalized factorized posterior distribution of Eq. (4.1d). -/
noncomputable def factorPosterior {X J : Type*} [Fintype X] [Fintype J]
    {D : J → Type*} (proj : (j : J) → X → D j)
    (K_stat : X → ℝ) (z : (j : J) → D j → ℕ) (ℓ : (j : J) → D j → ℝ) (x : X) : ℝ :=
  factorUnnormWeight proj K_stat z ℓ x /
    ∑ x' : X, factorUnnormWeight proj K_stat z ℓ x'

/-- Strict positive support `{x | 0 < p(x)}` of a distribution `p`. -/
def distSupport {X : Type*} (p : X → ℝ) : Set X :=
  {x | 0 < p x}

/-- Active finite support `{x ∈ X | 0 < K_stat(x) ∧ ∀ j, z_j(proj_j x) = 0}`. -/
noncomputable def activeSupportFinset {X J : Type*} [Fintype X]
    {D : J → Type*} (proj : (j : J) → X → D j)
    (K_stat : X → ℝ) (z : (j : J) → D j → ℕ) : Finset X := by
  classical
  exact Finset.univ.filter fun x ↦ 0 < K_stat x ∧ ∀ j : J, z j (proj j x) = 0

theorem mem_activeSupportFinset_iff {X J : Type*} [Fintype X]
    {D : J → Type*} (proj : (j : J) → X → D j)
    (K_stat : X → ℝ) (z : (j : J) → D j → ℕ) (x : X) :
    x ∈ activeSupportFinset proj K_stat z ↔ (0 < K_stat x ∧ ∀ j : J, z j (proj j x) = 0) := by
  classical
  simp [activeSupportFinset]

theorem factorUnnormWeight_nonneg {X J : Type*} [Fintype J]
    {D : J → Type*} (proj : (j : J) → X → D j)
    {K_stat : X → ℝ} (hK : ∀ x, 0 ≤ K_stat x)
    (z : (j : J) → D j → ℕ) (ℓ : (j : J) → D j → ℝ) (x : X) :
    0 ≤ factorUnnormWeight proj K_stat z ℓ x := by
  classical
  unfold factorUnnormWeight
  split_ifs
  · exact mul_nonneg (hK x) (le_of_lt (Real.exp_pos _))
  · exact le_rfl

theorem factorUnnormWeight_pos_iff {X J : Type*} [Fintype J]
    {D : J → Type*} (proj : (j : J) → X → D j)
    {K_stat : X → ℝ} (hK : ∀ x, 0 ≤ K_stat x)
    (z : (j : J) → D j → ℕ) (ℓ : (j : J) → D j → ℝ) (x : X) :
    0 < factorUnnormWeight proj K_stat z ℓ x ↔ (0 < K_stat x ∧ ∀ j : J, z j (proj j x) = 0) := by
  classical
  unfold factorUnnormWeight
  split_ifs with hz
  · constructor
    · intro hpos
      refine ⟨?_, hz⟩
      by_contra hnot
      have h0 : K_stat x = 0 := le_antisymm (not_lt.mp hnot) (hK x)
      rw [h0, zero_mul] at hpos
      exact lt_irrefl 0 hpos
    · rintro ⟨hKpos, _⟩
      exact mul_pos hKpos (Real.exp_pos _)
  · exact ⟨fun h ↦ absurd h (lt_irrefl 0), fun ⟨_, hall⟩ ↦ absurd hall hz⟩

theorem factorUnnormWeight_eq_zero_of_not_mem {X J : Type*} [Fintype X] [Fintype J]
    {D : J → Type*} (proj : (j : J) → X → D j)
    {K_stat : X → ℝ} (hK : ∀ x, 0 ≤ K_stat x)
    (z : (j : J) → D j → ℕ) (ℓ : (j : J) → D j → ℝ)
    {x : X} (hx : x ∉ activeSupportFinset proj K_stat z) :
    factorUnnormWeight proj K_stat z ℓ x = 0 := by
  rw [mem_activeSupportFinset_iff, ← factorUnnormWeight_pos_iff proj hK z ℓ x] at hx
  exact le_antisymm (not_lt.mp hx) (factorUnnormWeight_nonneg proj hK z ℓ x)

theorem factorPartition_pos {X J : Type*} [Fintype X] [Fintype J]
    {D : J → Type*} (proj : (j : J) → X → D j)
    {K_stat : X → ℝ} (hK : ∀ x, 0 ≤ K_stat x)
    (z : (j : J) → D j → ℕ) (ℓ : (j : J) → D j → ℝ)
    (hne : (activeSupportFinset proj K_stat z).Nonempty) :
    0 < ∑ x' : X, factorUnnormWeight proj K_stat z ℓ x' := by
  rcases hne with ⟨x₀, hx₀⟩
  have hx₀_pos : 0 < factorUnnormWeight proj K_stat z ℓ x₀ :=
    (factorUnnormWeight_pos_iff proj hK z ℓ x₀).mpr
      ((mem_activeSupportFinset_iff proj K_stat z x₀).mp hx₀)
  exact lt_of_lt_of_le hx₀_pos
    (Finset.single_le_sum (fun x _ ↦ factorUnnormWeight_nonneg proj hK z ℓ x) (Finset.mem_univ x₀))

theorem factorPosterior_valid {X J : Type*} [Fintype X] [Fintype J]
    {D : J → Type*} (proj : (j : J) → X → D j)
    {K_stat : X → ℝ} (hK : ∀ x, 0 ≤ K_stat x)
    (z : (j : J) → D j → ℕ) (ℓ : (j : J) → D j → ℝ)
    (hne : (activeSupportFinset proj K_stat z).Nonempty) :
    (∀ x ∈ activeSupportFinset proj K_stat z, 0 < factorPosterior proj K_stat z ℓ x) ∧
      (∀ x ∉ activeSupportFinset proj K_stat z, factorPosterior proj K_stat z ℓ x = 0) ∧
      (∑ x : X, factorPosterior proj K_stat z ℓ x) = 1 ∧
      distSupport (factorPosterior proj K_stat z ℓ) =
        {x | 0 < K_stat x ∧ ∀ j : J, z j (proj j x) = 0} := by
  have hZ : 0 < ∑ x' : X, factorUnnormWeight proj K_stat z ℓ x' :=
    factorPartition_pos proj hK z ℓ hne
  refine ⟨?_, ?_, ?_, ?_⟩
  · intro x hx
    unfold factorPosterior
    have hw : 0 < factorUnnormWeight proj K_stat z ℓ x :=
      (factorUnnormWeight_pos_iff proj hK z ℓ x).mpr
        ((mem_activeSupportFinset_iff proj K_stat z x).mp hx)
    exact div_pos hw hZ
  · intro x hx
    unfold factorPosterior
    rw [factorUnnormWeight_eq_zero_of_not_mem proj hK z ℓ hx, zero_div]
  · unfold factorPosterior
    simp_rw [div_eq_mul_inv]
    rw [← Finset.sum_mul, mul_inv_cancel₀ (ne_of_gt hZ)]
  · ext x
    simp only [distSupport, Set.mem_ofPred_eq, factorPosterior]
    rw [div_pos_iff_of_pos_right hZ]
    exact factorUnnormWeight_pos_iff proj hK z ℓ x

/-- Theorem 2C(1a): Exact support invariance `supp(p̂_t) = supp(p_t) = {x | K_stat x > 0 ∧ ∀ j, z_{j,t}(proj_j x) = 0}`
for every pair of true and quantized finite log-potential tables sharing zero-count mask `z`. -/
theorem thm2C_1_exact_support_invariance {X J : Type*} [Fintype X] [Fintype J]
    {D : J → Type*} (proj : (j : J) → X → D j)
    {K_stat : X → ℝ} (hK : ∀ x, 0 ≤ K_stat x)
    (z : (j : J) → D j → ℕ) (ℓ_true ℓ_hat : (j : J) → D j → ℝ)
    (hne : (activeSupportFinset proj K_stat z).Nonempty) :
    distSupport (factorPosterior proj K_stat z ℓ_hat) =
        distSupport (factorPosterior proj K_stat z ℓ_true) ∧
      distSupport (factorPosterior proj K_stat z ℓ_true) =
        {x | 0 < K_stat x ∧ ∀ j : J, z j (proj j x) = 0} := by
  have ht := (factorPosterior_valid proj hK z ℓ_true hne).2.2.2
  have hh := (factorPosterior_valid proj hK z ℓ_hat hne).2.2.2
  exact ⟨hh.trans ht.symm, ht⟩

/-- Pairwise criterion for bounding `hilbertSymDom S hS p q ≤ C`. -/
theorem hilbertSymDom_le_of_pairwise {ι : Type*} (S : Finset ι) (hS : S.Nonempty)
    {p q : ι → ℝ} {C : ℝ}
    (h : ∀ x₁ ∈ S, ∀ x₂ ∈ S, Real.log (p x₁ / q x₁) + Real.log (q x₂ / p x₂) ≤ C) :
    AlayaFormal.SharedCost.hilbertSymDom S hS p q ≤ C := by
  unfold AlayaFormal.SharedCost.hilbertSymDom AlayaFormal.SharedCost.directedLogDom
  have h1 : S.sup' hS (fun u ↦ Real.log (p u / q u)) ≤
      C - S.sup' hS (fun v ↦ Real.log (q v / p v)) := by
    refine Finset.sup'_le hS _ fun x₁ hx₁ ↦ ?_
    have h2 : S.sup' hS (fun v ↦ Real.log (q v / p v)) ≤ C - Real.log (p x₁ / q x₁) := by
      refine Finset.sup'_le hS _ fun x₂ hx₂ ↦ ?_
      linarith [h x₁ hx₁ x₂ hx₂]
    linarith
  linarith

/-- Hilbert projective error between `p_true` and `p_hat` is bounded by the sum of local factor
error oscillations `∑_j osc(ℓ̂_j - ℓ_j)` (Vol. III §C.4). -/
theorem hilbertSymDom_factorPosterior_le_sum_osc {X J : Type*} [Fintype X] [Fintype J]
    {D : J → Type*} [∀ j, Fintype (D j)] [∀ j, Nonempty (D j)]
    (proj : (j : J) → X → D j)
    {K_stat : X → ℝ} (hK : ∀ x, 0 ≤ K_stat x)
    (z : (j : J) → D j → ℕ) (ℓ_true ℓ_hat : (j : J) → D j → ℝ)
    (hne : (activeSupportFinset proj K_stat z).Nonempty) :
    AlayaFormal.SharedCost.hilbertSymDom (activeSupportFinset proj K_stat z) hne
      (factorPosterior proj K_stat z ℓ_true) (factorPosterior proj K_stat z ℓ_hat) ≤
      ∑ j : J, tableOscOn Finset.univ Finset.univ_nonempty (fun u ↦ ℓ_hat j u - ℓ_true j u) := by
  classical
  set S := activeSupportFinset proj K_stat z
  have hZt : 0 < ∑ x' : X, factorUnnormWeight proj K_stat z ℓ_true x' :=
    factorPartition_pos proj hK z ℓ_true hne
  have hZh : 0 < ∑ x' : X, factorUnnormWeight proj K_stat z ℓ_hat x' :=
    factorPartition_pos proj hK z ℓ_hat hne
  refine hilbertSymDom_le_of_pairwise S hne fun x₁ hx₁ x₂ hx₂ ↦ ?_
  rcases (mem_activeSupportFinset_iff proj K_stat z x₁).mp hx₁ with ⟨hKx₁, hzx₁⟩
  rcases (mem_activeSupportFinset_iff proj K_stat z x₂).mp hx₂ with ⟨hKx₂, hzx₂⟩
  let Zt := ∑ x' : X, factorUnnormWeight proj K_stat z ℓ_true x'
  let Zh := ∑ x' : X, factorUnnormWeight proj K_stat z ℓ_hat x'
  let St₁ := ∑ j : J, ℓ_true j (proj j x₁)
  let Sh₁ := ∑ j : J, ℓ_hat j (proj j x₁)
  let St₂ := ∑ j : J, ℓ_true j (proj j x₂)
  let Sh₂ := ∑ j : J, ℓ_hat j (proj j x₂)
  have hrat1 : factorPosterior proj K_stat z ℓ_true x₁ / factorPosterior proj K_stat z ℓ_hat x₁ =
      (Zh / Zt) * Real.exp (St₁ - Sh₁) := by
    change (factorUnnormWeight proj K_stat z ℓ_true x₁ / Zt) /
        (factorUnnormWeight proj K_stat z ℓ_hat x₁ / Zh) = _
    unfold factorUnnormWeight
    rw [ite_eq_left_of_eq_true _ _ (eq_true hzx₁), ite_eq_left_of_eq_true _ _ (eq_true hzx₁),
      Real.exp_sub]
    change ((K_stat x₁ * Real.exp St₁) / Zt) / ((K_stat x₁ * Real.exp Sh₁) / Zh) =
      (Zh / Zt) * (Real.exp St₁ / Real.exp Sh₁)
    field_simp [ne_of_gt hKx₁, ne_of_gt hZt, ne_of_gt hZh, ne_of_gt (Real.exp_pos Sh₁)]
  have hrat2 : factorPosterior proj K_stat z ℓ_hat x₂ / factorPosterior proj K_stat z ℓ_true x₂ =
      (Zt / Zh) * Real.exp (Sh₂ - St₂) := by
    change (factorUnnormWeight proj K_stat z ℓ_hat x₂ / Zh) /
        (factorUnnormWeight proj K_stat z ℓ_true x₂ / Zt) = _
    unfold factorUnnormWeight
    rw [ite_eq_left_of_eq_true _ _ (eq_true hzx₂), ite_eq_left_of_eq_true _ _ (eq_true hzx₂),
      Real.exp_sub]
    change ((K_stat x₂ * Real.exp Sh₂) / Zh) / ((K_stat x₂ * Real.exp St₂) / Zt) =
      (Zt / Zh) * (Real.exp Sh₂ / Real.exp St₂)
    field_simp [ne_of_gt hKx₂, ne_of_gt hZt, ne_of_gt hZh, ne_of_gt (Real.exp_pos St₂)]
  rw [hrat1, hrat2,
    Real.log_mul (ne_of_gt (div_pos hZh hZt)) (ne_of_gt (Real.exp_pos _)),
    Real.log_mul (ne_of_gt (div_pos hZt hZh)) (ne_of_gt (Real.exp_pos _)),
    Real.log_exp, Real.log_exp]
  have hZcancel : Real.log (Zh / Zt) + Real.log (Zt / Zh) = 0 := by
    rw [← Real.log_mul (ne_of_gt (div_pos hZh hZt)) (ne_of_gt (div_pos hZt hZh))]
    have h1 : (Zh / Zt) * (Zt / Zh) = 1 := by
      rw [div_mul_div_comm, mul_comm Zh Zt, div_self (mul_ne_zero (ne_of_gt hZt) (ne_of_gt hZh))]
    rw [h1, Real.log_one]
  have hsum_diff : (St₁ - Sh₁) + (Sh₂ - St₂) =
      ∑ j : J, ((ℓ_hat j (proj j x₂) - ℓ_true j (proj j x₂)) -
        (ℓ_hat j (proj j x₁) - ℓ_true j (proj j x₁))) := by
    dsimp [St₁, Sh₁, St₂, Sh₂]
    simp only [← Finset.sum_sub_distrib, ← Finset.sum_add_distrib]
    refine Finset.sum_congr rfl fun j _ ↦ by ring
  have hsum_le : ∑ j : J, ((ℓ_hat j (proj j x₂) - ℓ_true j (proj j x₂)) -
        (ℓ_hat j (proj j x₁) - ℓ_true j (proj j x₁))) ≤
      ∑ j : J, tableOscOn Finset.univ Finset.univ_nonempty (fun u ↦ ℓ_hat j u - ℓ_true j u) := by
    refine Finset.sum_le_sum fun j _ ↦ ?_
    exact diff_le_tableOscOn Finset.univ Finset.univ_nonempty
      (fun u ↦ ℓ_hat j u - ℓ_true j u) (Finset.mem_univ _) (Finset.mem_univ _)
  linarith

/-- Telescoping summation identity `∑_{s=1}^t 1 / (s(s+1)) = 1 - 1 / (t + 1)` for all `t : ℕ`. -/
theorem telescoping_inv_mul_succ (t : ℕ) :
    (∑ s ∈ Finset.Icc 1 t, (1 : ℝ) / ((s : ℝ) * ((s : ℝ) + 1))) = 1 - 1 / ((t : ℝ) + 1) := by
  induction t with
  | zero =>
    have hempty : Finset.Icc 1 0 = ∅ := by decide
    rw [hempty, Finset.sum_empty]
    norm_num
  | succ k ih =>
    have hIcc : Finset.Icc 1 (k + 1) = insert (k + 1) (Finset.Icc 1 k) := by
      ext s
      simp only [Finset.mem_Icc, Finset.mem_insert]
      omega
    have hnotmem : k + 1 ∉ Finset.Icc 1 k := by
      simp only [Finset.mem_Icc]
      omega
    rw [hIcc, Finset.sum_insert hnotmem, ih]
    push_cast
    have hk1 : (k : ℝ) + 1 ≠ 0 := by positivity
    have hk2 : (k : ℝ) + 1 + 1 ≠ 0 := by positivity
    field_simp [hk1, hk2]
    ring

/-- Initial `t = 0` quantization grid step `δ_{j,0} = Γ / (2 m)`. -/
noncomputable def initStepSize (Γ : ℝ) (m : ℕ) : ℝ :=
  Γ / (2 * (m : ℝ))

/-- Horizon-free summable adaptive quantization step size `δ_t = Γ / (2 q_t t (t + 1))` (Eq. 4.1e).
The count can be the total changed-slot count, including zero-mask-only changes, when those slots
are also requantized with zero finite-log increment. -/
noncomputable def adaptiveStepSize (Γ : ℝ) (q s : ℕ) : ℝ :=
  Γ / (2 * (q : ℝ) * (s : ℝ) * ((s : ℝ) + 1))

/-- For any nonempty total changed-slot set, the slot count cancels exactly from the error quota. -/
theorem adaptiveStepSize_total_changed_slot_quota {m t : ℕ} (Γ : ℝ)
    (U_total : Finset (Fin m)) (hU : U_total.Nonempty) (ht : 1 ≤ t) :
    1 ≤ U_total.card ∧
      (U_total.card : ℝ) * adaptiveStepSize Γ U_total.card t =
        Γ / (2 * (t : ℝ) * ((t : ℝ) + 1)) := by
  have hq : 0 < U_total.card := Finset.card_pos.mpr hU
  have hqr : (U_total.card : ℝ) ≠ 0 := by exact_mod_cast Nat.ne_of_gt hq
  have htr : (t : ℝ) ≠ 0 := by exact_mod_cast Nat.ne_of_gt (lt_of_lt_of_le Nat.zero_lt_one ht)
  have hsucc : (t : ℝ) + 1 ≠ 0 := by positivity
  refine ⟨hq, ?_⟩
  unfold adaptiveStepSize
  field_simp [hqr, htr, hsucc]

/-- True accumulated finite log-potential trajectory `ℓ_{j,t}` under step updates `(U_step, Δ_step)`. -/
def trueLogPot {m : ℕ} {D : Fin m → Type*}
    (ℓ₀ : (j : Fin m) → D j → ℝ)
    (U_step : ℕ → Finset (Fin m))
    (Δ_step : ℕ → (j : Fin m) → D j → ℝ) :
    ℕ → (j : Fin m) → D j → ℝ
  | 0, j => ℓ₀ j
  | k + 1, j =>
    if j ∈ U_step k then fun u ↦ trueLogPot ℓ₀ U_step Δ_step k j u + Δ_step k j u
    else trueLogPot ℓ₀ U_step Δ_step k j

/-- Accumulated true-table oscillation grows by `t L` under the oscillation convention. -/
theorem trueLogPot_osc_bound {m : ℕ} {D : Fin m → Type*}
    [∀ j, Fintype (D j)] [∀ j, Nonempty (D j)]
    (ℓ₀ : (j : Fin m) → D j → ℝ) (U_step : ℕ → Finset (Fin m))
    (Δ_step : ℕ → (j : Fin m) → D j → ℝ) {R L : ℝ} (hL : 0 ≤ L)
    (hR : ∀ j, tableOscOn Finset.univ Finset.univ_nonempty (ℓ₀ j) ≤ R)
    (hΔ : ∀ s j, tableOscOn Finset.univ Finset.univ_nonempty (Δ_step s j) ≤ L)
    (t : ℕ) (j : Fin m) :
    tableOscOn Finset.univ Finset.univ_nonempty (trueLogPot ℓ₀ U_step Δ_step t j) ≤
      R + (t : ℝ) * L := by
  induction t with
  | zero => simpa [trueLogPot] using hR j
  | succ t ih =>
    by_cases hj : j ∈ U_step t
    · simp only [trueLogPot, hj, ↓reduceIte]
      have hadd := tableOscOn_add_le Finset.univ Finset.univ_nonempty
        (trueLogPot ℓ₀ U_step Δ_step t j) (Δ_step t j)
      push_cast
      linarith [hΔ t j]
    · simp only [trueLogPot, hj, ↓reduceIte]
      push_cast
      linarith

/-- Uniform absolute increments bounded by `L∞` give the corresponding `R + 2 t L∞` bound. -/
theorem trueLogPot_osc_bound_of_abs_le {m : ℕ} {D : Fin m → Type*}
    [∀ j, Fintype (D j)] [∀ j, Nonempty (D j)]
    (ℓ₀ : (j : Fin m) → D j → ℝ) (U_step : ℕ → Finset (Fin m))
    (Δ_step : ℕ → (j : Fin m) → D j → ℝ) {R L : ℝ} (hL : 0 ≤ L)
    (hR : ∀ j, tableOscOn Finset.univ Finset.univ_nonempty (ℓ₀ j) ≤ R)
    (hΔ : ∀ s j u, |Δ_step s j u| ≤ L) (t : ℕ) (j : Fin m) :
    tableOscOn Finset.univ Finset.univ_nonempty (trueLogPot ℓ₀ U_step Δ_step t j) ≤
      R + 2 * (t : ℝ) * L := by
  have hosc := trueLogPot_osc_bound ℓ₀ U_step Δ_step (by linarith : 0 ≤ 2 * L) hR
    (fun s j ↦ tableOscOn_le_two_mul_of_abs_le Finset.univ Finset.univ_nonempty
      (fun u _ ↦ hΔ s j u)) t j
  nlinarith

/-- Horizon-free quantized finite log-potential trajectory `ℓ̂_{j,t}` (Eq. 4.1e): untouched slots
(`j ∉ U_step k`, including pure zero-mask steps `q = 0`) incur zero extra quantization error. -/
noncomputable def quantLogPot {m : ℕ} {D : Fin m → Type*}
    [∀ j, Fintype (D j)] [∀ j, Nonempty (D j)]
    (Γ : ℝ) (ℓ₀ : (j : Fin m) → D j → ℝ)
    (U_step : ℕ → Finset (Fin m))
    (Δ_step : ℕ → (j : Fin m) → D j → ℝ) :
    ℕ → (j : Fin m) → D j → ℝ
  | 0, j => quantizeZeroMin Finset.univ Finset.univ_nonempty (initStepSize Γ m) (ℓ₀ j)
  | k + 1, j =>
    if j ∈ U_step k then
      quantizeZeroMin Finset.univ Finset.univ_nonempty
        (adaptiveStepSize Γ (U_step k).card (k + 1))
        (fun u ↦ quantLogPot Γ ℓ₀ U_step Δ_step k j u + Δ_step k j u)
    else quantLogPot Γ ℓ₀ U_step Δ_step k j

/-- Total factor log-quantization oscillation at any step `t : ℕ` satisfies
`∑_j osc(ℓ̂_{j,t} - ℓ_{j,t}) ≤ Γ (1 - 1 / (2 (t + 1))) < Γ` without any horizon `H`. -/
theorem thm2C_1_sum_osc_horizon_free_bound {m : ℕ} (hm : 1 ≤ m)
    {D : Fin m → Type*} [∀ j, Fintype (D j)] [∀ j, Nonempty (D j)]
    {Γ : ℝ} (hΓ : 0 < Γ)
    (ℓ₀ : (j : Fin m) → D j → ℝ)
    (U_step : ℕ → Finset (Fin m))
    (Δ_step : ℕ → (j : Fin m) → D j → ℝ)
    (t : ℕ) :
    (∑ j : Fin m, tableOscOn Finset.univ Finset.univ_nonempty
      (fun u ↦ quantLogPot Γ ℓ₀ U_step Δ_step t j u - trueLogPot ℓ₀ U_step Δ_step t j u)) ≤
        Γ * (1 - 1 / (2 * ((t : ℝ) + 1))) ∧
      Γ * (1 - 1 / (2 * ((t : ℝ) + 1))) < Γ := by
  have hm_pos : (0 : ℝ) < (m : ℝ) := by exact_mod_cast (lt_of_lt_of_le Nat.zero_lt_one hm)
  have hind : ∀ n : ℕ,
      (∑ j : Fin m, tableOscOn Finset.univ Finset.univ_nonempty
        (fun u ↦ quantLogPot Γ ℓ₀ U_step Δ_step n j u - trueLogPot ℓ₀ U_step Δ_step n j u)) ≤
        Γ / 2 + (Γ / 2) * ∑ s ∈ Finset.Icc 1 n, (1 : ℝ) / ((s : ℝ) * ((s : ℝ) + 1)) := by
    intro n
    induction n with
    | zero =>
      have hempty : Finset.Icc 1 0 = ∅ := by decide
      rw [hempty, Finset.sum_empty, mul_zero, add_zero]
      have hδ0 : 0 < initStepSize Γ m := div_pos hΓ (by positivity)
      calc
        (∑ j : Fin m, tableOscOn Finset.univ Finset.univ_nonempty
            (fun u ↦ quantLogPot Γ ℓ₀ U_step Δ_step 0 j u - trueLogPot ℓ₀ U_step Δ_step 0 j u))
          ≤ ∑ _j : Fin m, initStepSize Γ m := by
            refine Finset.sum_le_sum fun j _ ↦ ?_
            exact tableOscOn_quantizeZeroMin_sub_le Finset.univ Finset.univ_nonempty hδ0 (ℓ₀ j)
        _ = (m : ℝ) * (Γ / (2 * (m : ℝ))) := by
            simp [initStepSize]
        _ = Γ / 2 := by
            field_simp [ne_of_gt hm_pos]
    | succ k ih =>
      let δ := adaptiveStepSize Γ (U_step k).card (k + 1)
      have hpoint : ∀ j : Fin m,
          tableOscOn Finset.univ Finset.univ_nonempty
            (fun u ↦ quantLogPot Γ ℓ₀ U_step Δ_step (k + 1) j u -
              trueLogPot ℓ₀ U_step Δ_step (k + 1) j u) ≤
            tableOscOn Finset.univ Finset.univ_nonempty
              (fun u ↦ quantLogPot Γ ℓ₀ U_step Δ_step k j u -
                trueLogPot ℓ₀ U_step Δ_step k j u) +
              (if j ∈ U_step k then δ else 0) := by
        intro j
        by_cases hj : j ∈ U_step k
        · simp only [quantLogPot, trueLogPot, hj, ↓reduceIte]
          have hq_pos : (0 : ℝ) < ((U_step k).card : ℝ) := by
            exact_mod_cast Finset.card_pos.mpr ⟨j, hj⟩
          have hs_pos : (0 : ℝ) < ((k + 1 : ℕ) : ℝ) := by positivity
          have hδ_pos : 0 < δ := by
            dsimp [δ, adaptiveStepSize]
            positivity
          let g := fun u ↦ quantLogPot Γ ℓ₀ U_step Δ_step k j u + Δ_step k j u
          let r := fun u ↦ quantizeZeroMin Finset.univ Finset.univ_nonempty δ g u - g u
          let e_prev := fun u ↦ quantLogPot Γ ℓ₀ U_step Δ_step k j u -
            trueLogPot ℓ₀ U_step Δ_step k j u
          have hdecomp : (fun u ↦ quantizeZeroMin Finset.univ Finset.univ_nonempty δ g u -
              (trueLogPot ℓ₀ U_step Δ_step k j u + Δ_step k j u)) =
              (fun u ↦ e_prev u + r u) := by
            ext u; dsimp [e_prev, r, g]; ring
          rw [hdecomp]
          exact le_trans (tableOscOn_add_le Finset.univ Finset.univ_nonempty e_prev r)
            (add_le_add_right
              (tableOscOn_quantizeZeroMin_sub_le Finset.univ Finset.univ_nonempty hδ_pos g) _)
        · simp only [quantLogPot, trueLogPot, hj, ↓reduceIte, add_zero]
          exact le_rfl
      have hstep_sum : (∑ j : Fin m, (if j ∈ U_step k then δ else 0)) ≤
          (Γ / 2) * ((1 : ℝ) / (((k + 1 : ℕ) : ℝ) * (((k + 1 : ℕ) : ℝ) + 1))) := by
        have hcard_mul : (∑ j : Fin m, (if j ∈ U_step k then δ else 0)) =
            ((U_step k).card : ℝ) * δ := by
          rw [← Finset.sum_filter]
          have hfu : Finset.univ.filter (fun j : Fin m ↦ j ∈ U_step k) = U_step k := by
            ext j; simp
          rw [hfu, Finset.sum_const, nsmul_eq_mul]
        rw [hcard_mul]
        by_cases hq0 : (U_step k).card = 0
        · rw [hq0, Nat.cast_zero, zero_mul]
          positivity
        · have hq_ne : ((U_step k).card : ℝ) ≠ 0 := Nat.cast_ne_zero.mpr hq0
          have hs1 : (((k + 1 : ℕ) : ℝ)) ≠ 0 := by positivity
          have hs2 : (((k + 1 : ℕ) : ℝ) + 1) ≠ 0 := by positivity
          dsimp [δ, adaptiveStepSize]
          field_simp [hq_ne, hs1, hs2]
          exact le_rfl
      have hIcc : Finset.Icc 1 (k + 1) = insert (k + 1) (Finset.Icc 1 k) := by
        ext s; simp only [Finset.mem_Icc, Finset.mem_insert]; omega
      have hnotmem : k + 1 ∉ Finset.Icc 1 k := by simp only [Finset.mem_Icc]; omega
      calc
        (∑ j : Fin m, tableOscOn Finset.univ Finset.univ_nonempty
            (fun u ↦ quantLogPot Γ ℓ₀ U_step Δ_step (k + 1) j u -
              trueLogPot ℓ₀ U_step Δ_step (k + 1) j u))
          ≤ (∑ j : Fin m, tableOscOn Finset.univ Finset.univ_nonempty
              (fun u ↦ quantLogPot Γ ℓ₀ U_step Δ_step k j u -
                trueLogPot ℓ₀ U_step Δ_step k j u)) +
              ∑ j : Fin m, (if j ∈ U_step k then δ else 0) := by
            rw [← Finset.sum_add_distrib]
            exact Finset.sum_le_sum fun j _ ↦ hpoint j
        _ ≤ (Γ / 2 + (Γ / 2) * ∑ s ∈ Finset.Icc 1 k, (1 : ℝ) / ((s : ℝ) * ((s : ℝ) + 1))) +
              (Γ / 2) * ((1 : ℝ) / (((k + 1 : ℕ) : ℝ) * (((k + 1 : ℕ) : ℝ) + 1))) :=
            add_le_add ih hstep_sum
        _ = Γ / 2 + (Γ / 2) * ∑ s ∈ Finset.Icc 1 (k + 1), (1 : ℝ) / ((s : ℝ) * ((s : ℝ) + 1)) := by
            rw [hIcc, Finset.sum_insert hnotmem]
            ring
  have hmain := hind t
  rw [telescoping_inv_mul_succ t] at hmain
  have halg : Γ / 2 + (Γ / 2) * (1 - 1 / ((t : ℝ) + 1)) =
      Γ * (1 - 1 / (2 * ((t : ℝ) + 1))) := by
    have ht1 : (t : ℝ) + 1 ≠ 0 := by positivity
    field_simp [ht1]
    ring
  rw [halg] at hmain
  refine ⟨hmain, ?_⟩
  have hpos_sub : 0 < Γ * (1 / (2 * ((t : ℝ) + 1))) := by positivity
  linarith

/-- Theorem 2C(1) (Eq. 4.1d–4.1f): Across ALL finite times `t : ℕ` without knowing any horizon `H`,
the zero-count-masked adaptive log-quantized posterior `p̂_t` preserves exact support
`supp(p̂_t) = supp(p_t)` and uniformly satisfies
`D_H(p_t, p̂_t) ≤ Γ (1 - 1 / (2 (t + 1))) < Γ` and `d_TV(p_t, p̂_t) ≤ tanh(Γ / 4)`. -/
theorem thm2C_1_horizon_free_projective_and_tv_bound
    {X : Type*} [Fintype X] [DecidableEq X]
    {m : ℕ} (hm : 1 ≤ m)
    {D : Fin m → Type*} [∀ j, Fintype (D j)] [∀ j, Nonempty (D j)]
    (proj : (j : Fin m) → X → D j)
    {K_stat : X → ℝ} (hK : ∀ x, 0 ≤ K_stat x)
    (z_traj : ℕ → (j : Fin m) → D j → ℕ)
    {Γ : ℝ} (hΓ : 0 < Γ)
    (ℓ₀ : (j : Fin m) → D j → ℝ)
    (U_step : ℕ → Finset (Fin m))
    (Δ_step : ℕ → (j : Fin m) → D j → ℝ)
    (t : ℕ)
    (hne : (activeSupportFinset proj K_stat (z_traj t)).Nonempty) :
    let p_true := factorPosterior proj K_stat (z_traj t) (trueLogPot ℓ₀ U_step Δ_step t)
    let p_hat := factorPosterior proj K_stat (z_traj t) (quantLogPot Γ ℓ₀ U_step Δ_step t)
    let S_t := activeSupportFinset proj K_stat (z_traj t)
    distSupport p_hat = distSupport p_true ∧
      distSupport p_true = {x | 0 < K_stat x ∧ ∀ j : Fin m, z_traj t j (proj j x) = 0} ∧
      AlayaFormal.SharedCost.hilbertSymDom S_t hne p_true p_hat ≤
        Γ * (1 - 1 / (2 * ((t : ℝ) + 1))) ∧
      AlayaFormal.SharedCost.hilbertSymDom S_t hne p_true p_hat < Γ ∧
      globalTvDist p_true p_hat ≤ Real.tanh (Γ / 4) := by
  intro p_true p_hat S_t
  rcases thm2C_1_exact_support_invariance proj hK (z_traj t)
    (trueLogPot ℓ₀ U_step Δ_step t) (quantLogPot Γ ℓ₀ U_step Δ_step t) hne with ⟨hsupp1, hsupp2⟩
  rcases thm2C_1_sum_osc_horizon_free_bound hm hΓ ℓ₀ U_step Δ_step t with ⟨hosc_le, hosc_lt⟩
  have hdh_le : AlayaFormal.SharedCost.hilbertSymDom S_t hne p_true p_hat ≤
      Γ * (1 - 1 / (2 * ((t : ℝ) + 1))) :=
    le_trans (hilbertSymDom_factorPosterior_le_sum_osc proj hK (z_traj t)
      (trueLogPot ℓ₀ U_step Δ_step t) (quantLogPot Γ ℓ₀ U_step Δ_step t) hne) hosc_le
  have hdh_lt : AlayaFormal.SharedCost.hilbertSymDom S_t hne p_true p_hat < Γ :=
    lt_of_le_of_lt hdh_le hosc_lt
  rcases factorPosterior_valid proj hK (z_traj t) (trueLogPot ℓ₀ U_step Δ_step t) hne with
    ⟨hpt_pos, hpt_zero, hpt_sum, _⟩
  rcases factorPosterior_valid proj hK (z_traj t) (quantLogPot Γ ℓ₀ U_step Δ_step t) hne with
    ⟨hph_pos, hph_zero, hph_sum, _⟩
  have htv : globalTvDist p_true p_hat ≤ Real.tanh (Γ / 4) :=
    tvDist_le_tanh_quarter_of_hilbert_le S_t hne hpt_pos hpt_zero hpt_sum
      hph_pos hph_zero hph_sum (le_of_lt hdh_lt)
  exact ⟨hsupp1, hsupp2, hdh_le, hdh_lt, htv⟩

end Theorem2CPart1

/-! ## §5. Theorem 2C(2): Binary Contraction Tree `log-sum-exp` Truncation & Non-Accumulation -/

section Theorem2CPart2

/-- Exact `log-sum-exp` marginalization operator `M_v(g)(x) = log(∑_{z ∈ B(x)} exp(g(x, z)))`. -/
noncomputable def lseMarginal {X_sep Z : Type*} (B : X_sep → Finset Z)
    (g : X_sep × Z → ℝ) (x : X_sep) : ℝ :=
  Real.log (∑ z ∈ B x, Real.exp (g (x, z)))

/-- Theorem 2C(2a, Interval Non-Expansiveness): If `a ≤ g₁(x, z) - g₂(x, z) ≤ b` for all `z ∈ B(x)`
(`B(x)` nonempty), then `a ≤ M_v(g₁)(x) - M_v(g₂)(x) ≤ b`. -/
theorem lseMarginal_sub_mem_Icc {X_sep Z : Type*} (B : X_sep → Finset Z)
    {g₁ g₂ : X_sep × Z → ℝ} {x : X_sep} (hBx : (B x).Nonempty)
    {a b : ℝ} (hbdd : ∀ z ∈ B x, a ≤ g₁ (x, z) - g₂ (x, z) ∧ g₁ (x, z) - g₂ (x, z) ≤ b) :
    a ≤ lseMarginal B g₁ x - lseMarginal B g₂ x ∧
      lseMarginal B g₁ x - lseMarginal B g₂ x ≤ b := by
  unfold lseMarginal
  rcases hBx with ⟨z₀, hz₀⟩
  have hS₁_pos : 0 < ∑ z ∈ B x, Real.exp (g₁ (x, z)) :=
    lt_of_lt_of_le (Real.exp_pos _)
      (Finset.single_le_sum (fun z _ ↦ le_of_lt (Real.exp_pos _)) hz₀)
  have hS₂_pos : 0 < ∑ z ∈ B x, Real.exp (g₂ (x, z)) :=
    lt_of_lt_of_le (Real.exp_pos _)
      (Finset.single_le_sum (fun z _ ↦ le_of_lt (Real.exp_pos _)) hz₀)
  have hlo_sum : Real.exp a * (∑ z ∈ B x, Real.exp (g₂ (x, z))) ≤
      ∑ z ∈ B x, Real.exp (g₁ (x, z)) := by
    rw [Finset.mul_sum]
    refine Finset.sum_le_sum fun z hz ↦ ?_
    rw [← Real.exp_add]
    exact Real.exp_le_exp.mpr (by linarith [(hbdd z hz).1])
  have hhi_sum : ∑ z ∈ B x, Real.exp (g₁ (x, z)) ≤
      Real.exp b * (∑ z ∈ B x, Real.exp (g₂ (x, z))) := by
    rw [Finset.mul_sum]
    refine Finset.sum_le_sum fun z hz ↦ ?_
    rw [← Real.exp_add]
    exact Real.exp_le_exp.mpr (by linarith [(hbdd z hz).2])
  have hlo_log := Real.log_le_log (mul_pos (Real.exp_pos a) hS₂_pos) hlo_sum
  rw [Real.log_mul (ne_of_gt (Real.exp_pos a)) (ne_of_gt hS₂_pos), Real.log_exp] at hlo_log
  have hhi_log := Real.log_le_log hS₁_pos hhi_sum
  rw [Real.log_mul (ne_of_gt (Real.exp_pos b)) (ne_of_gt hS₂_pos), Real.log_exp] at hhi_log
  exact ⟨by linarith, by linarith⟩

/-- Theorem 2C(2a, Oscillation `1`-Non-Expansiveness): `osc(M_v(g₁) - M_v(g₂)) ≤ osc(g₁ - g₂)`. -/
theorem tableOscOn_lseMarginal_sub_le {X_sep Z : Type*}
    (S_sep : Finset X_sep) (hS_sep : S_sep.Nonempty)
    (W : Finset (X_sep × Z)) (hW : W.Nonempty)
    (B : X_sep → Finset Z) (hB : ∀ x ∈ S_sep, (B x).Nonempty)
    (hsub : ∀ x ∈ S_sep, ∀ z ∈ B x, (x, z) ∈ W)
    (g₁ g₂ : X_sep × Z → ℝ) :
    tableOscOn S_sep hS_sep (fun x ↦ lseMarginal B g₁ x - lseMarginal B g₂ x) ≤
      tableOscOn W hW (fun w ↦ g₁ w - g₂ w) := by
  let a := W.inf' hW (fun w ↦ g₁ w - g₂ w)
  let b := W.sup' hW (fun w ↦ g₁ w - g₂ w)
  refine tableOscOn_of_bdd_interval S_sep hS_sep (a := a) (b := b) fun x hx ↦ ?_
  refine lseMarginal_sub_mem_Icc B (hB x hx) fun z hz ↦ ?_
  have hw : (x, z) ∈ W := hsub x hx z hz
  exact ⟨Finset.inf'_le (fun w ↦ g₁ w - g₂ w) hw, Finset.le_sup' (fun w ↦ g₁ w - g₂ w) hw⟩

/-- Max-shifted tail truncation threshold `T_v = log(max 4 (4 K_v / η_v))` (Vol. III §C.4). -/
noncomputable def truncThreshold (K η : ℝ) : ℝ :=
  Real.log (max 4 (4 * K / η))

/-- Clamping keeps the truncation threshold strictly positive even for a very large node quota. -/
theorem truncThreshold_ge_log_four_and_pos (K η : ℝ) :
    Real.log 4 ≤ truncThreshold K η ∧ 0 < truncThreshold K η := by
  have hlog : (0 : ℝ) < Real.log 4 := Real.log_pos (by norm_num)
  have hle : Real.log 4 ≤ truncThreshold K η :=
    Real.log_le_log (by norm_num) (le_max_left _ _)
  exact ⟨hle, lt_of_lt_of_le hlog hle⟩

/-- Kept entries `{z ∈ F | u_max - T ≤ u(z)}` after max-shifted tail pruning. -/
noncomputable def keptTailEntries {Z : Type*} (F : Finset Z) (hF : F.Nonempty)
    (T : ℝ) (u : Z → ℝ) : Finset Z := by
  classical
  exact F.filter fun z ↦ F.sup' hF u - T ≤ u z

/-- Max-shifted tail-truncated `log-sum-exp`: `u_max + log(∑_{z ∈ kept} exp(u(z) - u_max))`. -/
noncomputable def lseTruncated {Z : Type*} (F : Finset Z) (hF : F.Nonempty)
    (K η : ℝ) (u : Z → ℝ) : ℝ :=
  let T := truncThreshold K η
  let u_max := F.sup' hF u
  u_max + Real.log (∑ z ∈ keptTailEntries F hF T u, Real.exp (u z - u_max))

/-- Theorem 2C(2b, Max Entry Kept Alive): Threshold `T_v = log(max 4 (4 K_v / η_v))` satisfies
`T_v ≥ 0` and retains the maximum entry of `F`, so `keptTailEntries` is always nonempty. -/
theorem keptTailEntries_nonempty_and_has_max {Z : Type*} (F : Finset Z) (hF : F.Nonempty)
    (K η : ℝ) (u : Z → ℝ) :
    ∃ z_max ∈ keptTailEntries F hF (truncThreshold K η) u, u z_max = F.sup' hF u := by
  classical
  rcases Finset.exists_mem_eq_sup' hF u with ⟨z_max, hz_mem, hz_eq⟩
  have hT_nn : 0 ≤ truncThreshold K η := by
    unfold truncThreshold
    exact Real.log_nonneg (le_trans (by norm_num : (1 : ℝ) ≤ 4) (le_max_left 4 _))
  refine ⟨z_max, ?_, hz_eq.symm⟩
  simp only [keptTailEntries, Finset.mem_filter]
  exact ⟨hz_mem, by linarith⟩

theorem lseTruncated_eq_log_sum_exp {Z : Type*} (F : Finset Z) (hF : F.Nonempty)
    (K η : ℝ) (u : Z → ℝ) :
    lseTruncated F hF K η u =
      Real.log (∑ z ∈ keptTailEntries F hF (truncThreshold K η) u, Real.exp (u z)) := by
  rcases keptTailEntries_nonempty_and_has_max F hF K η u with ⟨z_max, hz_kept, _⟩
  unfold lseTruncated
  set T := truncThreshold K η
  set u_max := F.sup' hF u
  have hsum_pos : 0 < ∑ z ∈ keptTailEntries F hF T u, Real.exp (u z - u_max) :=
    lt_of_lt_of_le (Real.exp_pos _)
      (Finset.single_le_sum (fun z _ ↦ le_of_lt (Real.exp_pos _)) hz_kept)
  have hfactor : (∑ z ∈ keptTailEntries F hF T u, Real.exp (u z)) =
      Real.exp u_max * ∑ z ∈ keptTailEntries F hF T u, Real.exp (u z - u_max) := by
    rw [Finset.mul_sum]
    refine Finset.sum_congr rfl fun z _ ↦ ?_
    rw [← Real.exp_add]
    ring_nf
  rw [hfactor, Real.log_mul (ne_of_gt (Real.exp_pos u_max)) (ne_of_gt hsum_pos), Real.log_exp]

/-- Theorem 2C(2b, Tail Truncation Error Bound): For `K ≥ 1`, `|F| ≤ K`, and `η > 0`, max-shifted
tail truncation at `T_v = log(max 4 (4 K / η))` incurs log error in `[-η / 2, 0]`. -/
theorem lseTruncated_error_mem_Icc {Z : Type*} (F : Finset Z) (hF : F.Nonempty)
    {K η : ℝ} (hK1 : 1 ≤ K) (hKcard : (F.card : ℝ) ≤ K) (hη : 0 < η) (u : Z → ℝ) :
    -(η / 2) ≤ lseTruncated F hF K η u - Real.log (∑ z ∈ F, Real.exp (u z)) ∧
      lseTruncated F hF K η u - Real.log (∑ z ∈ F, Real.exp (u z)) ≤ 0 := by
  classical
  rw [lseTruncated_eq_log_sum_exp]
  set T := truncThreshold K η
  set u_max := F.sup' hF u
  set kept := keptTailEntries F hF T u
  let dropped := F.filter fun z ↦ ¬ (u_max - T ≤ u z)
  rcases keptTailEntries_nonempty_and_has_max F hF K η u with ⟨z_max, hz_kept, hz_eq⟩
  have hkept_pos : 0 < ∑ z ∈ kept, Real.exp (u z) :=
    lt_of_lt_of_le (Real.exp_pos _)
      (Finset.single_le_sum (fun z _ ↦ le_of_lt (Real.exp_pos _)) hz_kept)
  have hexp_umax_le : Real.exp u_max ≤ ∑ z ∈ kept, Real.exp (u z) := by
    have hz_umax : u z_max = u_max := hz_eq
    rw [← hz_umax]
    exact Finset.single_le_sum (fun z _ ↦ le_of_lt (Real.exp_pos _)) hz_kept
  have hsplit : (∑ z ∈ kept, Real.exp (u z)) + (∑ z ∈ dropped, Real.exp (u z)) =
      ∑ z ∈ F, Real.exp (u z) := by
    dsimp [kept, keptTailEntries, dropped]
    exact Finset.sum_filter_add_sum_filter_not F (fun z ↦ u_max - T ≤ u z) _
  have hdrop_nn : 0 ≤ ∑ z ∈ dropped, Real.exp (u z) :=
    Finset.sum_nonneg fun z _ ↦ le_of_lt (Real.exp_pos _)
  have hall_pos : 0 < ∑ z ∈ F, Real.exp (u z) := by linarith
  have hup : Real.log (∑ z ∈ kept, Real.exp (u z)) ≤ Real.log (∑ z ∈ F, Real.exp (u z)) :=
    Real.log_le_log hkept_pos (by linarith)
  let M := max (4 : ℝ) (4 * K / η)
  have hM_pos : 0 < M := lt_of_lt_of_le (by norm_num) (le_max_left 4 _)
  have hexpT : Real.exp T = M := by
    dsimp [T, truncThreshold, M]
    exact Real.exp_log hM_pos
  have hM_ge : 4 * K / η ≤ M := le_max_right 4 (4 * K / η)
  have hdrop_le : (∑ z ∈ dropped, Real.exp (u z)) ≤ (η / 4) * ∑ z ∈ kept, Real.exp (u z) := by
    have hterm : ∀ z ∈ dropped, Real.exp (u z) ≤ Real.exp u_max / M := by
      intro z hz
      have hlt : ¬ (u_max - T ≤ u z) := (Finset.mem_filter.mp hz).2
      have hexp_le : Real.exp (u z) ≤ Real.exp (u_max - T) :=
        Real.exp_le_exp.mpr (by linarith)
      rwa [Real.exp_sub, hexpT] at hexp_le
    have hcard_drop : (dropped.card : ℝ) ≤ K :=
      le_trans (by exact_mod_cast Finset.card_filter_le F _) hKcard
    have hKM : K / M ≤ η / 4 := by
      have h4K_pos : 0 < 4 * K / η := by positivity
      rw [div_le_iff₀ hM_pos]
      have hmul : (η / 4) * (4 * K / η) ≤ (η / 4) * M :=
        mul_le_mul_of_nonneg_left hM_ge (by positivity)
      have hsimp : (η / 4) * (4 * K / η) = K := by field_simp [ne_of_gt hη]
      linarith
    calc
      (∑ z ∈ dropped, Real.exp (u z))
        ≤ ∑ _z ∈ dropped, (Real.exp u_max / M) := Finset.sum_le_sum hterm
      _ = (dropped.card : ℝ) * (Real.exp u_max / M) := by
          rw [Finset.sum_const, nsmul_eq_mul]
      _ ≤ K * (Real.exp u_max / M) :=
          mul_le_mul_of_nonneg_right hcard_drop (div_nonneg (le_of_lt (Real.exp_pos _)) (le_of_lt hM_pos))
      _ = (K / M) * Real.exp u_max := by ring
      _ ≤ (η / 4) * Real.exp u_max :=
          mul_le_mul_of_nonneg_right hKM (le_of_lt (Real.exp_pos _))
      _ ≤ (η / 4) * ∑ z ∈ kept, Real.exp (u z) :=
          mul_le_mul_of_nonneg_left hexp_umax_le (by positivity)
  have hall_le : (∑ z ∈ F, Real.exp (u z)) ≤ Real.exp (η / 2) * ∑ z ∈ kept, Real.exp (u z) := by
    have h1 : 1 + η / 4 ≤ Real.exp (η / 2) := by
      calc
        1 + η / 4 ≤ 1 + η / 2 := by linarith
        _ = η / 2 + 1 := by ring
        _ ≤ Real.exp (η / 2) := Real.add_one_le_exp (η / 2)
    calc
      (∑ z ∈ F, Real.exp (u z))
        ≤ (1 + η / 4) * ∑ z ∈ kept, Real.exp (u z) := by linarith
      _ ≤ Real.exp (η / 2) * ∑ z ∈ kept, Real.exp (u z) :=
          mul_le_mul_of_nonneg_right h1 (le_of_lt hkept_pos)
  have hlo_log := Real.log_le_log hall_pos hall_le
  rw [Real.log_mul (ne_of_gt (Real.exp_pos (η / 2))) (ne_of_gt hkept_pos), Real.log_exp] at hlo_log
  exact ⟨by linarith, by linarith⟩

/-- Theorem 2C(2b, Single-Node Combined Truncation + `η_v / 4` Grid Rounding Oscillation):
Tail truncation contributes `≤ η / 2` oscillation, and `η / 4` grid rounding contributes `≤ η / 4`
oscillation, adding at most `(3 / 4) * η < 2 * η` oscillation at node `v`. -/
theorem singleNode_trunc_and_round_osc_le {X_sep Z : Type*}
    (S_sep : Finset X_sep) (hS_sep : S_sep.Nonempty)
    (B : X_sep → Finset Z) (hB : ∀ x ∈ S_sep, (B x).Nonempty)
    {K η : ℝ} (hK1 : 1 ≤ K) (hKcard : ∀ x ∈ S_sep, ((B x).card : ℝ) ≤ K) (hη : 0 < η)
    (g : X_sep × Z → ℝ) :
    let approxMsg := fun x : X_sep ↦
      by
        classical
        exact if hx : x ∈ S_sep then
          roundToGrid (η / 4) (lseTruncated (B x) (hB x hx) K η (fun z ↦ g (x, z)))
        else 0
    tableOscOn S_sep hS_sep (fun x ↦ approxMsg x - lseMarginal B g x) ≤ (3 / 4) * η ∧
      tableOscOn S_sep hS_sep (fun x ↦ approxMsg x - lseMarginal B g x) < 2 * η := by
  classical
  intro approxMsg
  have hbdd : ∀ x ∈ S_sep,
      -(η / 2 + η / 8) ≤ approxMsg x - lseMarginal B g x ∧
        approxMsg x - lseMarginal B g x ≤ η / 8 := by
    intro x hx
    have hap : approxMsg x =
        roundToGrid (η / 4) (lseTruncated (B x) (hB x hx) K η (fun z ↦ g (x, z))) := by
      simp only [approxMsg, hx, ↓reduceDIte]
    rw [hap]
    have htr := lseTruncated_error_mem_Icc (B x) (hB x hx) hK1 (hKcard x hx) hη (fun z ↦ g (x, z))
    have hrd := abs_le.mp (abs_roundToGrid_sub_le (by positivity : 0 < η / 4)
      (lseTruncated (B x) (hB x hx) K η (fun z ↦ g (x, z))))
    unfold lseMarginal
    exact ⟨by linarith, by linarith⟩
  have hle : tableOscOn S_sep hS_sep (fun x ↦ approxMsg x - lseMarginal B g x) ≤ (3 / 4) * η := by
    calc
      tableOscOn S_sep hS_sep (fun x ↦ approxMsg x - lseMarginal B g x)
        ≤ η / 8 - -(η / 2 + η / 8) := tableOscOn_of_bdd_interval S_sep hS_sep hbdd
      _ = (3 / 4) * η := by ring
  exact ⟨hle, lt_of_le_of_lt hle (by linarith)⟩

/-- Explicit binary contraction tree over active bag supports, recomputed bottom-up from current
factor tables (independent of update step count `t`). -/
inductive ContractionTree : {X : Type} → Finset X → Type 1 where
  | leaf {X : Type} (S : Finset X) (hS : S.Nonempty)
      (table : X → ℝ) : ContractionTree S
  | elim1 {X Z : Type}
      (S : Finset X) (hS : S.Nonempty)
      {S_child : Finset (X × Z)}
      (B : X → Finset Z) (hB : ∀ x ∈ S, (B x).Nonempty)
      (hcompat : ∀ x ∈ S, ∀ z ∈ B x, (x, z) ∈ S_child)
      (K : ℝ) (hK1 : 1 ≤ K) (hKcard : ∀ x ∈ S, ((B x).card : ℝ) ≤ K)
      (localPot : X × Z → ℝ) (η : ℝ) (hη : 0 < η)
      (child : ContractionTree S_child) : ContractionTree S
  | joinElim2 {X Z L R : Type}
      (S : Finset X) (hS : S.Nonempty)
      {S_L : Finset L} {S_R : Finset R}
      (projL : X × Z → L) (projR : X × Z → R)
      (B : X → Finset Z) (hB : ∀ x ∈ S, (B x).Nonempty)
      (hcompatL : ∀ x ∈ S, ∀ z ∈ B x, projL (x, z) ∈ S_L)
      (hcompatR : ∀ x ∈ S, ∀ z ∈ B x, projR (x, z) ∈ S_R)
      (K : ℝ) (hK1 : 1 ≤ K) (hKcard : ∀ x ∈ S, ((B x).card : ℝ) ≤ K)
      (localPot : X × Z → ℝ) (η : ℝ) (hη : 0 < η)
      (left : ContractionTree S_L) (right : ContractionTree S_R) : ContractionTree S

theorem ContractionTree.supportNonempty {X : Type} {S : Finset X} (T : ContractionTree S) :
    S.Nonempty := by
  cases T with
  | leaf _ hS _ => exact hS
  | elim1 _ hS _ _ _ _ _ _ _ _ _ _ => exact hS
  | joinElim2 _ hS _ _ _ _ _ _ _ _ _ _ _ _ _ _ => exact hS

/-- Sum of node truncation/rounding quotas `∑_{v ∈ T} η_v` across a binary contraction tree. -/
def ContractionTree.quotaSum {X : Type} {S : Finset X} : ContractionTree S → ℝ
  | .leaf _ _ _ => 0
  | .elim1 _ _ _ _ _ _ _ _ _ η _ child => η + child.quotaSum
  | .joinElim2 _ _ _ _ _ _ _ _ _ _ _ _ η _ left right => η + left.quotaSum + right.quotaSum

theorem ContractionTree.quotaSum_nonneg {X : Type} {S : Finset X} (T : ContractionTree S) :
    0 ≤ T.quotaSum := by
  induction T with
  | leaf _ _ _ => exact le_rfl
  | elim1 _ _ _ _ _ _ _ _ _ η hη _ ih =>
      change 0 ≤ η + _
      linarith
  | joinElim2 _ _ _ _ _ _ _ _ _ _ _ _ η hη _ _ ihL ihR =>
      change 0 ≤ η + _ + _
      linarith

/-- Exact bottom-up `log-sum-exp` evaluation of `ContractionTree`. -/
noncomputable def ContractionTree.evalExact {X : Type} {S : Finset X} :
    ContractionTree S → (X → ℝ)
  | .leaf _ _ table => table
  | .elim1 _ _ B _ _ _ _ _ localPot _ _ child =>
      lseMarginal B (fun w ↦ localPot w + child.evalExact w)
  | .joinElim2 _ _ projL projR B _ _ _ _ _ _ localPot _ _ left right =>
      lseMarginal B (fun w ↦ localPot w + left.evalExact (projL w) + right.evalExact (projR w))

/-- Approximate bottom-up evaluation of `ContractionTree` using max-shifted tail truncation at `T_v`
and `η_v / 4` grid rounding at every internal elimination node. -/
noncomputable def ContractionTree.evalApprox {X : Type} {S : Finset X} :
    ContractionTree S → (X → ℝ)
  | .leaf _ _ table => table
  | .elim1 S _ B hB _ K _ _ localPot η _ child => fun x ↦ by
      classical
      exact if hx : x ∈ S then
        roundToGrid (η / 4)
          (lseTruncated (B x) (hB x hx) K η (fun z ↦ localPot (x, z) + child.evalApprox (x, z)))
      else 0
  | .joinElim2 S _ projL projR B hB _ _ K _ _ localPot η _ left right => fun x ↦ by
      classical
      exact if hx : x ∈ S then
        roundToGrid (η / 4)
          (lseTruncated (B x) (hB x hx) K η
            (fun z ↦ localPot (x, z) + left.evalApprox (projL (x, z)) +
              right.evalApprox (projR (x, z))))
      else 0

/-- Theorem 2C(2c, Non-Accumulation Induction over `ContractionTree`): Root log-evaluation error
oscillation satisfies `osc(evalApprox - evalExact) ≤ (3 / 4) ∑_{v ∈ T} η_v ≤ 2 ∑_{v ∈ T} η_v`,
depending solely on the current tree quotas and never on historical update step count `t`. -/
theorem thm2C_2_contractionTree_osc_bound {X : Type} {S : Finset X} (T : ContractionTree S) :
    tableOscOn S T.supportNonempty (fun x ↦ T.evalApprox x - T.evalExact x) ≤
        (3 / 4) * T.quotaSum ∧
      tableOscOn S T.supportNonempty (fun x ↦ T.evalApprox x - T.evalExact x) ≤
        2 * T.quotaSum := by
  have htight :
      tableOscOn S T.supportNonempty (fun x ↦ T.evalApprox x - T.evalExact x) ≤
        (3 / 4) * T.quotaSum := by
    induction T with
    | leaf S hS table =>
      have h0 : (fun x ↦ table x - table x) = (fun _ ↦ (0 : ℝ)) := by ext x; ring
      change tableOscOn S hS (fun x ↦ table x - table x) ≤ (3 / 4) * 0
      rw [h0, mul_zero]
      exact (tableOscOn_le_iff S hS _ 0).mpr fun _ _ _ _ ↦ by norm_num
    | @elim1 X Z S hS S_child B hB hcompat K hK1 hKcard localPot η hη child ih =>
      classical
      let hSc := child.supportNonempty
      let eC := fun w : X × Z ↦ child.evalApprox w - child.evalExact w
      let aC := S_child.inf' hSc eC
      let bC := S_child.sup' hSc eC
      have hoscC : bC - aC ≤ (3 / 4) * child.quotaSum := ih
      let g_ex := fun w : X × Z ↦ localPot w + child.evalExact w
      let g_ap := fun w : X × Z ↦ localPot w + child.evalApprox w
      have hbdd : ∀ x ∈ S,
          aC - (η / 2 + η / 8) ≤
              (ContractionTree.elim1 S hS B hB hcompat K hK1 hKcard localPot η hη child).evalApprox x -
                lseMarginal B g_ex x ∧
            (ContractionTree.elim1 S hS B hB hcompat K hK1 hKcard localPot η hη child).evalApprox x -
                lseMarginal B g_ex x ≤ bC + η / 8 := by
        intro x hx
        have hap : (ContractionTree.elim1 S hS B hB hcompat K hK1 hKcard localPot η hη child).evalApprox x =
            roundToGrid (η / 4) (lseTruncated (B x) (hB x hx) K η (fun z ↦ g_ap (x, z))) := by
          simp only [ContractionTree.evalApprox, hx, ↓reduceDIte, g_ap]
        rw [hap]
        have hlse := lseMarginal_sub_mem_Icc B (hB x hx) (g₁ := g_ap) (g₂ := g_ex)
          (a := aC) (b := bC) fun z hz ↦ by
            have hw : (x, z) ∈ S_child := hcompat x hx z hz
            have heq : g_ap (x, z) - g_ex (x, z) = eC (x, z) := by dsimp [g_ap, g_ex, eC]; ring
            rw [heq]
            exact ⟨Finset.inf'_le eC hw, Finset.le_sup' eC hw⟩
        have htr := lseTruncated_error_mem_Icc (B x) (hB x hx) hK1 (hKcard x hx) hη
          (fun z ↦ g_ap (x, z))
        have hrd := abs_le.mp (abs_roundToGrid_sub_le (by positivity : 0 < η / 4)
          (lseTruncated (B x) (hB x hx) K η (fun z ↦ g_ap (x, z))))
        unfold lseMarginal at hlse ⊢
        exact ⟨by linarith, by linarith⟩
      calc
        tableOscOn S hS _
          ≤ (bC + η / 8) - (aC - (η / 2 + η / 8)) := tableOscOn_of_bdd_interval S hS hbdd
        _ = (bC - aC) + (3 / 4) * η := by ring
        _ ≤ (3 / 4) * child.quotaSum + (3 / 4) * η := by linarith
        _ = (3 / 4) * (η + child.quotaSum) := by ring
    | @joinElim2 X Z L R S hS S_L S_R projL projR B hB hcompatL hcompatR K hK1 hKcard localPot η hη
        left right ihL ihR =>
      classical
      let hSL := left.supportNonempty
      let hSR := right.supportNonempty
      let eL := fun l : L ↦ left.evalApprox l - left.evalExact l
      let eR := fun r : R ↦ right.evalApprox r - right.evalExact r
      let aL := S_L.inf' hSL eL
      let bL := S_L.sup' hSL eL
      let aR := S_R.inf' hSR eR
      let bR := S_R.sup' hSR eR
      have hoscL : bL - aL ≤ (3 / 4) * left.quotaSum := ihL
      have hoscR : bR - aR ≤ (3 / 4) * right.quotaSum := ihR
      let g_ex := fun w : X × Z ↦ localPot w + left.evalExact (projL w) + right.evalExact (projR w)
      let g_ap := fun w : X × Z ↦ localPot w + left.evalApprox (projL w) + right.evalApprox (projR w)
      have hbdd : ∀ x ∈ S,
          (aL + aR) - (η / 2 + η / 8) ≤
              (ContractionTree.joinElim2 S hS projL projR B hB hcompatL hcompatR
                K hK1 hKcard localPot η hη left right).evalApprox x - lseMarginal B g_ex x ∧
            (ContractionTree.joinElim2 S hS projL projR B hB hcompatL hcompatR
                K hK1 hKcard localPot η hη left right).evalApprox x - lseMarginal B g_ex x ≤
              (bL + bR) + η / 8 := by
        intro x hx
        have hap : (ContractionTree.joinElim2 S hS projL projR B hB hcompatL hcompatR
            K hK1 hKcard localPot η hη left right).evalApprox x =
            roundToGrid (η / 4) (lseTruncated (B x) (hB x hx) K η (fun z ↦ g_ap (x, z))) := by
          simp only [ContractionTree.evalApprox, hx, ↓reduceDIte, g_ap]
        rw [hap]
        have hlse := lseMarginal_sub_mem_Icc B (hB x hx) (g₁ := g_ap) (g₂ := g_ex)
          (a := aL + aR) (b := bL + bR) fun z hz ↦ by
            have hwL : projL (x, z) ∈ S_L := hcompatL x hx z hz
            have hwR : projR (x, z) ∈ S_R := hcompatR x hx z hz
            have heq : g_ap (x, z) - g_ex (x, z) = eL (projL (x, z)) + eR (projR (x, z)) := by
              dsimp [g_ap, g_ex, eL, eR]; ring
            rw [heq]
            exact ⟨add_le_add (Finset.inf'_le eL hwL) (Finset.inf'_le eR hwR),
              add_le_add (Finset.le_sup' eL hwL) (Finset.le_sup' eR hwR)⟩
        have htr := lseTruncated_error_mem_Icc (B x) (hB x hx) hK1 (hKcard x hx) hη
          (fun z ↦ g_ap (x, z))
        have hrd := abs_le.mp (abs_roundToGrid_sub_le (by positivity : 0 < η / 4)
          (lseTruncated (B x) (hB x hx) K η (fun z ↦ g_ap (x, z))))
        unfold lseMarginal at hlse ⊢
        exact ⟨by linarith, by linarith⟩
      calc
        tableOscOn S hS _
          ≤ ((bL + bR) + η / 8) - ((aL + aR) - (η / 2 + η / 8)) :=
            tableOscOn_of_bdd_interval S hS hbdd
        _ = (bL - aL) + (bR - aR) + (3 / 4) * η := by ring
        _ ≤ (3 / 4) * left.quotaSum + (3 / 4) * right.quotaSum + (3 / 4) * η := by linarith
        _ = (3 / 4) * (η + left.quotaSum + right.quotaSum) := by ring
  refine ⟨htight, le_trans htight ?_⟩
  have hnn := T.quotaSum_nonneg
  linarith

/-- Normalized softmax distribution supported on active finite set `S`. -/
noncomputable def softmaxOn {R : Type*} (S : Finset R) (g : R → ℝ) (r : R) : ℝ := by
  classical
  exact if r ∈ S then Real.exp (g r) / ∑ r' ∈ S, Real.exp (g r') else 0

/-- Transporting the active support changes no numerical evaluation or node quota. -/
theorem ContractionTree.cast_properties {X : Type} {S S' : Finset X}
    (h : S = S') (T : ContractionTree S) :
    (h ▸ T).quotaSum = T.quotaSum ∧
      softmaxOn S' (h ▸ T).evalExact = softmaxOn S T.evalExact ∧
      softmaxOn S' (h ▸ T).evalApprox = softmaxOn S T.evalApprox := by
  subst S'
  exact ⟨rfl, rfl, rfl⟩

theorem softmaxOn_valid {R : Type*} [Fintype R] [DecidableEq R]
    (S : Finset R) (hS : S.Nonempty) (g : R → ℝ) :
    (∀ r ∈ S, 0 < softmaxOn S g r) ∧
      (∀ r ∉ S, softmaxOn S g r = 0) ∧
      (∑ r : R, softmaxOn S g r) = 1 := by
  rcases hS with ⟨r₀, hr₀⟩
  have hZ : 0 < ∑ r' ∈ S, Real.exp (g r') :=
    lt_of_lt_of_le (Real.exp_pos _)
      (Finset.single_le_sum (fun r _ ↦ le_of_lt (Real.exp_pos _)) hr₀)
  refine ⟨?_, ?_, ?_⟩
  · intro r hr
    unfold softmaxOn
    simp only [hr, ↓reduceIte]
    exact div_pos (Real.exp_pos _) hZ
  · intro r hr
    unfold softmaxOn
    simp [hr]
  · have hsub : ∑ r : R, softmaxOn S g r = ∑ r ∈ S, softmaxOn S g r :=
      (Finset.sum_subset (Finset.subset_univ S) fun r _ hr ↦ by
        unfold softmaxOn; simp [hr]).symm
    rw [hsub]
    have hcongr : ∑ r ∈ S, softmaxOn S g r = ∑ r ∈ S, (Real.exp (g r) / ∑ r' ∈ S, Real.exp (g r')) :=
      Finset.sum_congr rfl fun r hr ↦ by unfold softmaxOn; simp [hr]
    rw [hcongr]
    simp_rw [div_eq_mul_inv]
    rw [← Finset.sum_mul, mul_inv_cancel₀ (ne_of_gt hZ)]

theorem hilbertSymDom_softmaxOn_le_osc {R : Type*} (S : Finset R) (hS : S.Nonempty)
    (g₁ g₂ : R → ℝ) :
    AlayaFormal.SharedCost.hilbertSymDom S hS (softmaxOn S g₁) (softmaxOn S g₂) ≤
      tableOscOn S hS (fun r ↦ g₂ r - g₁ r) := by
  classical
  rcases hS with ⟨r₀, hr₀⟩
  have hZ₁ : 0 < ∑ r' ∈ S, Real.exp (g₁ r') :=
    lt_of_lt_of_le (Real.exp_pos _)
      (Finset.single_le_sum (fun r _ ↦ le_of_lt (Real.exp_pos _)) hr₀)
  have hZ₂ : 0 < ∑ r' ∈ S, Real.exp (g₂ r') :=
    lt_of_lt_of_le (Real.exp_pos _)
      (Finset.single_le_sum (fun r _ ↦ le_of_lt (Real.exp_pos _)) hr₀)
  refine hilbertSymDom_le_of_pairwise S ⟨r₀, hr₀⟩ fun r₁ hr₁ r₂ hr₂ ↦ ?_
  let Z₁ := ∑ r' ∈ S, Real.exp (g₁ r')
  let Z₂ := ∑ r' ∈ S, Real.exp (g₂ r')
  have h1 : softmaxOn S g₁ r₁ / softmaxOn S g₂ r₁ = (Z₂ / Z₁) * Real.exp (g₁ r₁ - g₂ r₁) := by
    unfold softmaxOn
    simp only [hr₁, ↓reduceIte]
    rw [Real.exp_sub]
    change (Real.exp (g₁ r₁) / Z₁) / (Real.exp (g₂ r₁) / Z₂) =
      (Z₂ / Z₁) * (Real.exp (g₁ r₁) / Real.exp (g₂ r₁))
    field_simp [ne_of_gt hZ₁, ne_of_gt hZ₂, ne_of_gt (Real.exp_pos (g₂ r₁))]
  have h2 : softmaxOn S g₂ r₂ / softmaxOn S g₁ r₂ = (Z₁ / Z₂) * Real.exp (g₂ r₂ - g₁ r₂) := by
    unfold softmaxOn
    simp only [hr₂, ↓reduceIte]
    rw [Real.exp_sub]
    change (Real.exp (g₂ r₂) / Z₂) / (Real.exp (g₁ r₂) / Z₁) =
      (Z₁ / Z₂) * (Real.exp (g₂ r₂) / Real.exp (g₁ r₂))
    field_simp [ne_of_gt hZ₁, ne_of_gt hZ₂, ne_of_gt (Real.exp_pos (g₁ r₂))]
  rw [h1, h2,
    Real.log_mul (ne_of_gt (div_pos hZ₂ hZ₁)) (ne_of_gt (Real.exp_pos _)),
    Real.log_mul (ne_of_gt (div_pos hZ₁ hZ₂)) (ne_of_gt (Real.exp_pos _)),
    Real.log_exp, Real.log_exp]
  have hZcancel : Real.log (Z₂ / Z₁) + Real.log (Z₁ / Z₂) = 0 := by
    rw [← Real.log_mul (ne_of_gt (div_pos hZ₂ hZ₁)) (ne_of_gt (div_pos hZ₁ hZ₂))]
    have hmul : (Z₂ / Z₁) * (Z₁ / Z₂) = 1 := by
      rw [div_mul_div_comm, mul_comm Z₂ Z₁, div_self (mul_ne_zero (ne_of_gt hZ₁) (ne_of_gt hZ₂))]
    rw [hmul, Real.log_one]
  have hdiff := diff_le_tableOscOn S ⟨r₀, hr₀⟩ (fun r ↦ g₂ r - g₁ r) hr₂ hr₁
  linarith

/-- Pushforward (marginal / query event) distribution `(π_* p)(r) = ∑_{x : π(x) = r} p(x)`. -/
noncomputable def pushforwardDist {X R : Type*} [Fintype X] [DecidableEq R]
    (π : X → R) (p : X → ℝ) (r : R) : ℝ :=
  ∑ x ∈ Finset.univ.filter (fun x : X ↦ π x = r), p x

/-- Pushforward non-expansiveness under total variation distance `d_TV(π_* p, π_* q) ≤ d_TV(p, q)`. -/
theorem tvDist_pushforward_le {X R : Type*} [Fintype X] [Fintype R] [DecidableEq R]
    (π : X → R) (p q : X → ℝ) :
    globalTvDist (pushforwardDist π p) (pushforwardDist π q) ≤ globalTvDist p q := by
  unfold globalTvDist
  refine mul_le_mul_of_nonneg_left ?_ (by norm_num)
  have hsum_le : (∑ r : R, |pushforwardDist π p r - pushforwardDist π q r|) ≤
      ∑ r : R, ∑ x ∈ Finset.univ.filter (fun x : X ↦ π x = r), |p x - q x| := by
    refine Finset.sum_le_sum fun r _ ↦ ?_
    unfold pushforwardDist
    rw [← Finset.sum_sub_distrib]
    exact Finset.abs_sum_le_sum_abs _ _
  have hfiber : (∑ r : R, ∑ x ∈ Finset.univ.filter (fun x : X ↦ π x = r), |p x - q x|) =
      ∑ x : X, |p x - q x| := by
    simp_rw [Finset.sum_filter]
    rw [Finset.sum_comm]
    refine Finset.sum_congr rfl fun x _ ↦ ?_
    simp
  linarith

theorem pushforwardDist_valid_and_hilbert_le {X R : Type*}
    [Fintype X] [DecidableEq X] [Fintype R] [DecidableEq R]
    (S_X : Finset X) (hS_X : S_X.Nonempty) (π : X → R)
    {p q : X → ℝ}
    (hp_pos : ∀ x ∈ S_X, 0 < p x) (hp_zero : ∀ x ∉ S_X, p x = 0) (hp_sum : ∑ x : X, p x = 1)
    (hq_pos : ∀ x ∈ S_X, 0 < q x) (hq_zero : ∀ x ∉ S_X, q x = 0) :
    let S_R := S_X.image π
    let hS_R : S_R.Nonempty := hS_X.image π
    (∀ r ∈ S_R, 0 < pushforwardDist π p r) ∧
      (∀ r ∉ S_R, pushforwardDist π p r = 0) ∧
      (∑ r : R, pushforwardDist π p r) = 1 ∧
      AlayaFormal.SharedCost.hilbertSymDom S_R hS_R (pushforwardDist π p) (pushforwardDist π q) ≤
        AlayaFormal.SharedCost.hilbertSymDom S_X hS_X p q := by
  intro S_R hS_R
  have hpf_S : ∀ (μ : X → ℝ), (∀ x ∉ S_X, μ x = 0) → ∀ r : R,
      pushforwardDist π μ r = ∑ x ∈ S_X.filter (fun x ↦ π x = r), μ x := by
    intro μ hμ r
    unfold pushforwardDist
    symm
    refine Finset.sum_subset (fun x hx ↦ ?_) (fun x hx hnot ↦ ?_)
    · simp only [Finset.mem_filter, Finset.mem_univ, true_and] at hx ⊢
      exact hx.2
    · simp only [Finset.mem_filter, Finset.mem_univ, true_and] at hx hnot
      exact hμ x fun hmem ↦ hnot ⟨hmem, hx⟩
  have hp_R_pos : ∀ r ∈ S_R, 0 < pushforwardDist π p r := by
    intro r hr
    rw [hpf_S p hp_zero r]
    rcases Finset.mem_image.mp hr with ⟨x₀, hx₀, rfl⟩
    exact lt_of_lt_of_le (hp_pos x₀ hx₀)
      (Finset.single_le_sum (fun x hx ↦ le_of_lt (hp_pos x (Finset.mem_filter.mp hx).1))
        (Finset.mem_filter.mpr ⟨hx₀, rfl⟩))
  have hq_R_pos : ∀ r ∈ S_R, 0 < pushforwardDist π q r := by
    intro r hr
    rw [hpf_S q hq_zero r]
    rcases Finset.mem_image.mp hr with ⟨x₀, hx₀, rfl⟩
    exact lt_of_lt_of_le (hq_pos x₀ hx₀)
      (Finset.single_le_sum (fun x hx ↦ le_of_lt (hq_pos x (Finset.mem_filter.mp hx).1))
        (Finset.mem_filter.mpr ⟨hx₀, rfl⟩))
  have hp_R_zero : ∀ r ∉ S_R, pushforwardDist π p r = 0 := by
    intro r hr
    rw [hpf_S p hp_zero r]
    refine Finset.sum_eq_zero fun x hx ↦ ?_
    rcases Finset.mem_filter.mp hx with ⟨hxS, hπ⟩
    exact absurd (Finset.mem_image.mpr ⟨x, hxS, hπ⟩) hr
  have hp_R_sum : (∑ r : R, pushforwardDist π p r) = 1 := by
    unfold pushforwardDist
    simp_rw [Finset.sum_filter]
    rw [Finset.sum_comm]
    have hinner : (∑ x : X, ∑ r : R, if π x = r then p x else 0) = ∑ x : X, p x :=
      Finset.sum_congr rfl fun x _ ↦ by simp
    rw [hinner, hp_sum]
  have hdir : ∀ (μ ν : X → ℝ)
      (_hμ : ∀ x ∈ S_X, 0 < μ x) (hμ0 : ∀ x ∉ S_X, μ x = 0)
      (hν : ∀ x ∈ S_X, 0 < ν x) (hν0 : ∀ x ∉ S_X, ν x = 0)
      (hμR : ∀ r ∈ S_R, 0 < pushforwardDist π μ r)
      (hνR : ∀ r ∈ S_R, 0 < pushforwardDist π ν r),
      AlayaFormal.SharedCost.directedLogDom S_R hS_R (pushforwardDist π μ) (pushforwardDist π ν) ≤
        AlayaFormal.SharedCost.directedLogDom S_X hS_X μ ν := by
    intro μ ν hμ hμ0 hν hν0 hμR hνR
    let L := AlayaFormal.SharedCost.directedLogDom S_X hS_X μ ν
    refine Finset.sup'_le hS_R _ fun r hr ↦ ?_
    have hsum_le : pushforwardDist π μ r ≤ Real.exp L * pushforwardDist π ν r := by
      rw [hpf_S μ hμ0 r, hpf_S ν hν0 r, Finset.mul_sum]
      refine Finset.sum_le_sum fun x hx ↦ ?_
      have hxS : x ∈ S_X := (Finset.mem_filter.mp hx).1
      have hlog : Real.log (μ x / ν x) ≤ L :=
        Finset.le_sup' (fun u ↦ Real.log (μ u / ν u)) hxS
      have hdiv : μ x / ν x ≤ Real.exp L := by
        rw [← Real.exp_log (div_pos (hμ x hxS) (hν x hxS))]
        exact Real.exp_le_exp.mpr hlog
      exact (div_le_iff₀ (hν x hxS)).mp hdiv
    have hdivR : pushforwardDist π μ r / pushforwardDist π ν r ≤ Real.exp L :=
      (div_le_iff₀ (hνR r hr)).mpr hsum_le
    have hlogR := Real.log_le_log (div_pos (hμR r hr) (hνR r hr)) hdivR
    rwa [Real.log_exp] at hlogR
  refine ⟨hp_R_pos, hp_R_zero, hp_R_sum, ?_⟩
  unfold AlayaFormal.SharedCost.hilbertSymDom
  exact add_le_add
    (hdir p q hp_pos hp_zero hq_pos hq_zero hp_R_pos hq_R_pos)
    (hdir q p hq_pos hq_zero hp_pos hp_zero hq_R_pos hp_R_pos)

/-- Triangle inequality for `hilbertSymDom` on a common nonempty support `S`. -/
theorem hilbertSymDom_triangle {ι : Type*} (S : Finset ι) (hS : S.Nonempty)
    {p₁ p₂ p₃ : ι → ℝ}
    (h₁ : ∀ v ∈ S, 0 < p₁ v) (h₂ : ∀ v ∈ S, 0 < p₂ v) (h₃ : ∀ v ∈ S, 0 < p₃ v) :
    AlayaFormal.SharedCost.hilbertSymDom S hS p₁ p₃ ≤
      AlayaFormal.SharedCost.hilbertSymDom S hS p₁ p₂ +
        AlayaFormal.SharedCost.hilbertSymDom S hS p₂ p₃ := by
  unfold AlayaFormal.SharedCost.hilbertSymDom
  have ht1 := AlayaFormal.SharedCost.directedLogDom_triangle S hS h₁ h₂ h₃
  have ht2 := AlayaFormal.SharedCost.directedLogDom_triangle S hS h₃ h₂ h₁
  linarith

/-- Theorem 2C(2) End-to-End Composition: At ANY unbounded step `t : ℕ`, evaluating any marginal
projection `π : X → R` via a binary contraction tree `T : ContractionTree S_R` (`S_R = S_t.image π`)
with node quota sum `∑_{v ∈ T} η_v ≤ ζ` yields total projective error `≤ Γ + 2 ζ` (in fact `< Γ + 2 ζ`)
and marginal / downstream query TV error `≤ tanh((Γ + 2 ζ) / 4)`, never accumulating with `t`. -/
theorem thm2C_2_global_projective_and_query_tv_bound
    {X R Q : Type} [Fintype X] [DecidableEq X] [Fintype R] [DecidableEq R]
    [Fintype Q] [DecidableEq Q]
    {m : ℕ} (hm : 1 ≤ m)
    {D : Fin m → Type} [∀ j, Fintype (D j)] [∀ j, Nonempty (D j)]
    (proj : (j : Fin m) → X → D j)
    {K_stat : X → ℝ} (hK : ∀ x, 0 ≤ K_stat x)
    (z_traj : ℕ → (j : Fin m) → D j → ℕ)
    {Γ ζ : ℝ} (hΓ : 0 < Γ) (_hζ : 0 ≤ ζ)
    (ℓ₀ : (j : Fin m) → D j → ℝ)
    (U_step : ℕ → Finset (Fin m))
    (Δ_step : ℕ → (j : Fin m) → D j → ℝ)
    (t : ℕ)
    (hne : (activeSupportFinset proj K_stat (z_traj t)).Nonempty)
    (π : X → R) (qMap : R → Q)
    (T : ContractionTree ((activeSupportFinset proj K_stat (z_traj t)).image π))
    (hquota : T.quotaSum ≤ ζ)
    (hexact_tree : ∀ r : R,
      pushforwardDist π
        (factorPosterior proj K_stat (z_traj t) (quantLogPot Γ ℓ₀ U_step Δ_step t)) r =
        softmaxOn ((activeSupportFinset proj K_stat (z_traj t)).image π) T.evalExact r) :
    let S_t := activeSupportFinset proj K_stat (z_traj t)
    let S_R := S_t.image π
    let hS_R : S_R.Nonempty := hne.image π
    let p_true_marg := pushforwardDist π
      (factorPosterior proj K_stat (z_traj t) (trueLogPot ℓ₀ U_step Δ_step t))
    let p_tilde := softmaxOn S_R T.evalApprox
    AlayaFormal.SharedCost.hilbertSymDom S_R hS_R p_true_marg p_tilde ≤ Γ + 2 * ζ ∧
      globalTvDist p_true_marg p_tilde ≤ Real.tanh ((Γ + 2 * ζ) / 4) ∧
      globalTvDist (pushforwardDist qMap p_true_marg) (pushforwardDist qMap p_tilde) ≤
        Real.tanh ((Γ + 2 * ζ) / 4) := by
  intro S_t S_R hS_R p_true_marg p_tilde
  let p_true := factorPosterior proj K_stat (z_traj t) (trueLogPot ℓ₀ U_step Δ_step t)
  let p_hat := factorPosterior proj K_stat (z_traj t) (quantLogPot Γ ℓ₀ U_step Δ_step t)
  let p_hat_marg := pushforwardDist π p_hat
  rcases factorPosterior_valid proj hK (z_traj t) (trueLogPot ℓ₀ U_step Δ_step t) hne with
    ⟨hpt_pos, hpt_zero, hpt_sum, _⟩
  rcases factorPosterior_valid proj hK (z_traj t) (quantLogPot Γ ℓ₀ U_step Δ_step t) hne with
    ⟨hph_pos, hph_zero, hph_sum, _⟩
  rcases pushforwardDist_valid_and_hilbert_le S_t hne π hpt_pos hpt_zero hpt_sum hph_pos hph_zero with
    ⟨hptm_pos, hptm_zero, hptm_sum, hdh_marg⟩
  rcases pushforwardDist_valid_and_hilbert_le S_t hne π hph_pos hph_zero hph_sum hpt_pos hpt_zero with
    ⟨hphm_pos, _, _, _⟩
  rcases softmaxOn_valid S_R hS_R T.evalApprox with ⟨hptilde_pos, hptilde_zero, hptilde_sum⟩
  have hdh_2c1 : AlayaFormal.SharedCost.hilbertSymDom S_t hne p_true p_hat ≤ Γ :=
    le_of_lt (thm2C_1_horizon_free_projective_and_tv_bound
      hm proj hK z_traj hΓ ℓ₀ U_step Δ_step t hne).2.2.2.1
  have hphm_eq : p_hat_marg = softmaxOn S_R T.evalExact := funext hexact_tree
  have hdh_tree : AlayaFormal.SharedCost.hilbertSymDom S_R hS_R p_hat_marg p_tilde ≤ 2 * ζ := by
    rw [hphm_eq]
    calc
      AlayaFormal.SharedCost.hilbertSymDom S_R hS_R
          (softmaxOn S_R T.evalExact) (softmaxOn S_R T.evalApprox)
        ≤ tableOscOn S_R hS_R (fun r ↦ T.evalApprox r - T.evalExact r) :=
          hilbertSymDom_softmaxOn_le_osc S_R hS_R T.evalExact T.evalApprox
      _ = tableOscOn S_R T.supportNonempty (fun r ↦ T.evalApprox r - T.evalExact r) := rfl
      _ ≤ 2 * T.quotaSum := (thm2C_2_contractionTree_osc_bound T).2
      _ ≤ 2 * ζ := by linarith
  have hdh_tot : AlayaFormal.SharedCost.hilbertSymDom S_R hS_R p_true_marg p_tilde ≤ Γ + 2 * ζ := by
    calc
      AlayaFormal.SharedCost.hilbertSymDom S_R hS_R p_true_marg p_tilde
        ≤ AlayaFormal.SharedCost.hilbertSymDom S_R hS_R p_true_marg p_hat_marg +
            AlayaFormal.SharedCost.hilbertSymDom S_R hS_R p_hat_marg p_tilde :=
          hilbertSymDom_triangle S_R hS_R hptm_pos hphm_pos hptilde_pos
      _ ≤ AlayaFormal.SharedCost.hilbertSymDom S_t hne p_true p_hat + 2 * ζ :=
          add_le_add hdh_marg hdh_tree
      _ ≤ Γ + 2 * ζ := by linarith
  have htv_marg : globalTvDist p_true_marg p_tilde ≤ Real.tanh ((Γ + 2 * ζ) / 4) :=
    tvDist_le_tanh_quarter_of_hilbert_le S_R hS_R
      hptm_pos hptm_zero hptm_sum hptilde_pos hptilde_zero hptilde_sum hdh_tot
  have htv_query : globalTvDist (pushforwardDist qMap p_true_marg) (pushforwardDist qMap p_tilde) ≤
      Real.tanh ((Γ + 2 * ζ) / 4) :=
    le_trans (tvDist_pushforward_le qMap p_true_marg p_tilde) htv_marg
  exact ⟨hdh_tot, htv_marg, htv_query⟩

end Theorem2CPart2

/-! ## §6. Explicit Finite Discrete Code `(gridScaleIdx, intQuantEntries, boundedZeroCounts)` for Eq. (4.1g) -/

section DiscreteFactorCodeEq41g

/-- Index of all quantization grid scales reachable up to time step `t` across `m` factor slots:
either the initial `t = 0` scale `Γ / (2 m)` or an adaptive step scale `(s, q)` (`1 ≤ s ≤ t`,
`1 ≤ q ≤ m`) corresponding to `δ = Γ / (2 q s (s + 1))`. -/
inductive GridScaleIdx (t m : ℕ) : Type
  | init : GridScaleIdx t m
  | step : Fin t → Fin m → GridScaleIdx t m
  deriving DecidableEq

/-- Canonical bijection between `GridScaleIdx t m` and `Unit ⊕ (Fin t × Fin m)`. -/
def gridScaleIdxEquivSum (t m : ℕ) : GridScaleIdx t m ≃ Unit ⊕ (Fin t × Fin m) where
  toFun
    | .init => .inl ()
    | .step s q => .inr (s, q)
  invFun
    | .inl () => .init
    | .inr (s, q) => .step s q
  left_inv x := by cases x <;> rfl
  right_inv x := by rcases x with ⟨⟨⟩⟩ | ⟨s, q⟩ <;> rfl

instance (t m : ℕ) : Fintype (GridScaleIdx t m) :=
  Fintype.ofEquiv (Unit ⊕ (Fin t × Fin m)) (gridScaleIdxEquivSum t m).symm

theorem card_gridScaleIdx (t m : ℕ) : Fintype.card (GridScaleIdx t m) = 1 + t * m := by
  rw [Fintype.card_congr (gridScaleIdxEquivSum t m)]
  simp

/-- Embeds a `GridScaleIdx t m` into `GridScaleIdx (t + 1) m` when a slot is untouched at step `t + 1`. -/
def GridScaleIdx.weakenTime {t m : ℕ} : GridScaleIdx t m → GridScaleIdx (t + 1) m
  | .init => .init
  | .step s q => .step s.castSucc q

/-- Real grid step size `δ > 0` represented by a discrete `GridScaleIdx t m`. -/
noncomputable def gridScaleStep (Γ : ℝ) {t m : ℕ} : GridScaleIdx t m → ℝ
  | .init => initStepSize Γ m
  | .step s q => adaptiveStepSize Γ (q.val + 1) (s.val + 1)

@[simp]
theorem gridScaleStep_weakenTime (Γ : ℝ) {t m : ℕ} (idx : GridScaleIdx t m) :
    gridScaleStep Γ idx.weakenTime = gridScaleStep Γ idx := by
  cases idx <;> rfl

theorem gridScaleStep_pos_and_lower_bound {Γ : ℝ} (hΓ : 0 < Γ) {t m : ℕ} (hm : 1 ≤ m)
    (idx : GridScaleIdx t m) :
    0 < gridScaleStep Γ idx ∧
      Γ / (2 * (m : ℝ) * ((t : ℝ) + 1) ^ 2) ≤ gridScaleStep Γ idx := by
  have hm_pos : (0 : ℝ) < (m : ℝ) := by exact_mod_cast (lt_of_lt_of_le Nat.zero_lt_one hm)
  cases idx with
  | init =>
    unfold gridScaleStep initStepSize
    have hpos : 0 < Γ / (2 * (m : ℝ)) := div_pos hΓ (by positivity)
    refine ⟨hpos, ?_⟩
    have h1 : (1 : ℝ) ≤ ((t : ℝ) + 1) ^ 2 := by
      have ht1 : (1 : ℝ) ≤ (t : ℝ) + 1 := by linarith [Nat.cast_nonneg (α := ℝ) t]
      nlinarith
    have hden_le : 2 * (m : ℝ) ≤ 2 * (m : ℝ) * ((t : ℝ) + 1) ^ 2 := by nlinarith
    exact div_le_div_of_nonneg_left (le_of_lt hΓ) (by positivity) hden_le
  | step s q =>
    unfold gridScaleStep adaptiveStepSize
    have hq_le : ((q.val + 1 : ℕ) : ℝ) ≤ (m : ℝ) := by exact_mod_cast (Nat.succ_le_of_lt q.isLt)
    have hs1_le : ((s.val + 1 : ℕ) : ℝ) ≤ (t : ℝ) := by exact_mod_cast (Nat.succ_le_of_lt s.isLt)
    have hs2_le : ((s.val + 1 : ℕ) : ℝ) + 1 ≤ (t : ℝ) + 1 := by linarith
    have hq_pos : (0 : ℝ) < ((q.val + 1 : ℕ) : ℝ) := by positivity
    have hs_pos : (0 : ℝ) < ((s.val + 1 : ℕ) : ℝ) := by positivity
    have hden_pos : 0 < 2 * ((q.val + 1 : ℕ) : ℝ) * ((s.val + 1 : ℕ) : ℝ) *
        (((s.val + 1 : ℕ) : ℝ) + 1) := by positivity
    refine ⟨div_pos hΓ hden_pos, ?_⟩
    have hprod1 : ((s.val + 1 : ℕ) : ℝ) * (((s.val + 1 : ℕ) : ℝ) + 1) ≤ ((t : ℝ) + 1) ^ 2 := by
      have ht_le : (t : ℝ) ≤ (t : ℝ) + 1 := by linarith
      have hmul1 : ((s.val + 1 : ℕ) : ℝ) * (((s.val + 1 : ℕ) : ℝ) + 1) ≤
          (t : ℝ) * ((t : ℝ) + 1) :=
        mul_le_mul hs1_le hs2_le (by positivity) (Nat.cast_nonneg t)
      nlinarith
    have hden_le : 2 * ((q.val + 1 : ℕ) : ℝ) * ((s.val + 1 : ℕ) : ℝ) *
          (((s.val + 1 : ℕ) : ℝ) + 1) ≤ 2 * (m : ℝ) * ((t : ℝ) + 1) ^ 2 := by
      have h2q : 2 * ((q.val + 1 : ℕ) : ℝ) ≤ 2 * (m : ℝ) := by linarith
      have hrew : 2 * ((q.val + 1 : ℕ) : ℝ) * ((s.val + 1 : ℕ) : ℝ) *
            (((s.val + 1 : ℕ) : ℝ) + 1) =
          (2 * ((q.val + 1 : ℕ) : ℝ)) *
            (((s.val + 1 : ℕ) : ℝ) * (((s.val + 1 : ℕ) : ℝ) + 1)) := by ring
      rw [hrew]
      exact mul_le_mul h2q hprod1 (by positivity) (by positivity)
    exact div_le_div_of_nonneg_left (le_of_lt hΓ) hden_pos hden_le

/-- Explicit finite discrete representation `(gridScaleIdx, intQuantEntries, boundedZeroCounts)`
of a quantized dynamic factor slot at step `t` for Eq. (4.1g). -/
structure DiscreteFactorSlotCode (U : Type) (t m M_quant K_max : ℕ) where
  gridScaleIdx      : GridScaleIdx t m
  intQuantEntries   : U → Fin M_quant
  boundedZeroCounts : U → Fin (K_max + 1)

/-- Canonical product equivalence for `DiscreteFactorSlotCode`. -/
def discreteFactorSlotCodeEquiv (U : Type) (t m M_quant K_max : ℕ) :
    DiscreteFactorSlotCode U t m M_quant K_max ≃
      GridScaleIdx t m × (U → Fin M_quant) × (U → Fin (K_max + 1)) where
  toFun c := (c.gridScaleIdx, c.intQuantEntries, c.boundedZeroCounts)
  invFun p := ⟨p.1, p.2.1, p.2.2⟩
  left_inv c := by cases c; rfl
  right_inv p := by rcases p with ⟨_, _, _⟩; rfl

instance {U : Type} [Fintype U] [DecidableEq U] (t m M_quant K_max : ℕ) :
    Fintype (DiscreteFactorSlotCode U t m M_quant K_max) :=
  Fintype.ofEquiv _ (discreteFactorSlotCodeEquiv U t m M_quant K_max).symm

/-- Exact finite cardinality of a single discrete factor-slot code space. -/
theorem card_discreteFactorSlotCode {U : Type} [Fintype U] [DecidableEq U]
    (t m M_quant K_max : ℕ) :
    Fintype.card (DiscreteFactorSlotCode U t m M_quant K_max) =
      (1 + t * m) * M_quant ^ Fintype.card U * (K_max + 1) ^ Fintype.card U := by
  rw [Fintype.card_congr (discreteFactorSlotCodeEquiv U t m M_quant K_max)]
  simp [card_gridScaleIdx, mul_assoc]

/-- Decoder mapping a discrete code `(gridScaleIdx, intQuantEntries, boundedZeroCounts)` back to
its exact semantic `FactorSlot U`. -/
noncomputable def decodeDiscreteFactorSlot {U : Type} {t m M_quant K_max : ℕ}
    (Γ : ℝ) (code : DiscreteFactorSlotCode U t m M_quant K_max) : FactorSlot U where
  zeroCount u := (code.boundedZeroCounts u).val
  logPot u := gridScaleStep Γ code.gridScaleIdx * ((code.intQuantEntries u).val : ℝ)

/-- At any fixed scale index `idx : GridScaleIdx t m` (`Γ > 0, m ≥ 1`), decoding
`(intQuantEntries, boundedZeroCounts)` into `FactorSlot U` is strictly injective, inducing an
exact decoding bijection onto its quantized slot image. -/
theorem decodeDiscreteFactorSlot_fixedScale_injective {U : Type} {t m M_quant K_max : ℕ}
    {Γ : ℝ} (hΓ : 0 < Γ) (hm : 1 ≤ m) (idx : GridScaleIdx t m) :
    Function.Injective
      (fun p : (U → Fin M_quant) × (U → Fin (K_max + 1)) ↦
        decodeDiscreteFactorSlot Γ ⟨idx, p.1, p.2⟩) := by
  intro ⟨q₁, z₁⟩ ⟨q₂, z₂⟩ heq
  have hδ_pos : 0 < gridScaleStep Γ idx := (gridScaleStep_pos_and_lower_bound hΓ hm idx).1
  have hδ_ne : gridScaleStep Γ idx ≠ 0 := ne_of_gt hδ_pos
  have hz_eq : (fun u ↦ (z₁ u).val) = (fun u ↦ (z₂ u).val) := congrArg FactorSlot.zeroCount heq
  have hq_eq : (fun u ↦ gridScaleStep Γ idx * ((q₁ u).val : ℝ)) =
      (fun u ↦ gridScaleStep Γ idx * ((q₂ u).val : ℝ)) := congrArg FactorSlot.logPot heq
  apply Prod.ext
  · ext u
    have hu := congrFun hq_eq u
    have hcast : ((q₁ u).val : ℝ) = ((q₂ u).val : ℝ) := mul_left_cancel₀ hδ_ne hu
    exact_mod_cast hcast
  · ext u
    exact congrFun hz_eq u

/-- Explicit decoding bijection between fixed-scale discrete table pairs and their decoded
`FactorSlot U` subtype. -/
noncomputable def fixedScaleFactorSlotCodeEquiv {U : Type} {t m M_quant K_max : ℕ}
    {Γ : ℝ} (hΓ : 0 < Γ) (hm : 1 ≤ m) (idx : GridScaleIdx t m) :
    ((U → Fin M_quant) × (U → Fin (K_max + 1))) ≃
      Set.range (fun p : (U → Fin M_quant) × (U → Fin (K_max + 1)) ↦
        decodeDiscreteFactorSlot Γ ⟨idx, p.1, p.2⟩) :=
  Equiv.ofInjective _ (decodeDiscreteFactorSlot_fixedScale_injective hΓ hm idx)

/-- Every `quantizeZeroMin` step produces non-negative integer multiples of `δ` with at least one
zero entry. -/
theorem quantizeZeroMin_exists_nat_multiples {U : Type} [Fintype U] [Nonempty U]
    {δ : ℝ} (hδ : 0 < δ) (f : U → ℝ) :
    ∃ (k : U → ℕ) (u₀ : U), k u₀ = 0 ∧
      ∀ u : U, quantizeZeroMin Finset.univ Finset.univ_nonempty δ f u = δ * (k u : ℝ) := by
  let n_int : U → ℤ := fun u ↦ ⌊f u / δ + 1 / 2⌋
  rcases Finset.exists_mem_eq_inf' Finset.univ_nonempty n_int with ⟨u₀, hu₀_mem, hu₀_eq⟩
  have hinf_real :
      Finset.univ.inf' Finset.univ_nonempty (fun w ↦ roundToGrid δ (f w)) =
        δ * ((n_int u₀ : ℤ) : ℝ) := by
    apply le_antisymm
    · change Finset.univ.inf' Finset.univ_nonempty (fun w ↦ roundToGrid δ (f w)) ≤
        roundToGrid δ (f u₀)
      exact Finset.inf'_le (fun w ↦ roundToGrid δ (f w)) hu₀_mem
    · refine Finset.le_inf' Finset.univ_nonempty _ fun w _ ↦ ?_
      have hle_z : n_int u₀ ≤ n_int w := by
        rw [← hu₀_eq]
        exact Finset.inf'_le n_int (Finset.mem_univ w)
      have hle_r : ((n_int u₀ : ℤ) : ℝ) ≤ ((n_int w : ℤ) : ℝ) := by exact_mod_cast hle_z
      unfold roundToGrid
      exact mul_le_mul_of_nonneg_left hle_r (le_of_lt hδ)
  let k : U → ℕ := fun u ↦ (n_int u - n_int u₀).toNat
  refine ⟨k, u₀, ?_, ?_⟩
  · simp [k]
  · intro u
    have hle_z : n_int u₀ ≤ n_int u := by
      rw [← hu₀_eq]
      exact Finset.inf'_le n_int (Finset.mem_univ u)
    have hsub_nn : 0 ≤ n_int u - n_int u₀ := sub_nonneg.mpr hle_z
    have htoNat : ((k u : ℕ) : ℝ) = ((n_int u : ℤ) : ℝ) - ((n_int u₀ : ℤ) : ℝ) := by
      have hz : ((k u : ℕ) : ℤ) = n_int u - n_int u₀ := Int.toNat_of_nonneg hsub_nn
      have hr : (((k u : ℕ) : ℤ) : ℝ) = ((n_int u - n_int u₀ : ℤ) : ℝ) := by rw [hz]
      simpa using hr
    unfold quantizeZeroMin
    rw [hinf_real]
    unfold roundToGrid
    dsimp [n_int] at htoNat
    rw [htoNat]
    ring

/-- At any time `t : ℕ`, each quantized log-potential table `quantLogPot Γ ℓ₀ U_step Δ_step t j`
lies on an explicit `GridScaleIdx t m` lattice with zero minimum. -/
theorem quantLogPot_exists_gridScale_and_nat_multiples {m : ℕ} (hm : 1 ≤ m)
    {D : Fin m → Type} [∀ j, Fintype (D j)] [∀ j, Nonempty (D j)]
    {Γ : ℝ} (hΓ : 0 < Γ)
    (ℓ₀ : (j : Fin m) → D j → ℝ)
    (U_step : ℕ → Finset (Fin m))
    (Δ_step : ℕ → (j : Fin m) → D j → ℝ)
    (t : ℕ) (j : Fin m) :
    ∃ (idx : GridScaleIdx t m) (k : D j → ℕ) (u₀ : D j),
      k u₀ = 0 ∧
      ∀ u : D j,
        quantLogPot Γ ℓ₀ U_step Δ_step t j u = gridScaleStep Γ idx * (k u : ℝ) := by
  induction t with
  | zero =>
    have hδ0 : 0 < initStepSize Γ m := by
      unfold initStepSize
      have hm_pos : (0 : ℝ) < (m : ℝ) := by exact_mod_cast (lt_of_lt_of_le Nat.zero_lt_one hm)
      positivity
    rcases quantizeZeroMin_exists_nat_multiples hδ0 (ℓ₀ j) with ⟨k, u₀, hk0, hkeq⟩
    exact ⟨.init, k, u₀, hk0, hkeq⟩
  | succ s ih =>
    by_cases hj : j ∈ U_step s
    · have hq_pos : 1 ≤ (U_step s).card := Finset.card_pos.mpr ⟨j, hj⟩
      have hq_le : (U_step s).card ≤ m := by
        simpa using Finset.card_le_univ (U_step s)
      let q_fin : Fin m := ⟨(U_step s).card - 1, by omega⟩
      let s_fin : Fin (s + 1) := ⟨s, Nat.lt_succ_self s⟩
      have hq_eq : q_fin.val + 1 = (U_step s).card := by dsimp [q_fin]; omega
      have hstep_eq : gridScaleStep Γ (GridScaleIdx.step s_fin q_fin) =
          adaptiveStepSize Γ (U_step s).card (s + 1) := by
        unfold gridScaleStep
        dsimp [s_fin]
        rw [hq_eq]
      have hδ_pos : 0 < adaptiveStepSize Γ (U_step s).card (s + 1) := by
        rw [← hstep_eq]
        exact (gridScaleStep_pos_and_lower_bound hΓ hm (.step s_fin q_fin)).1
      rcases quantizeZeroMin_exists_nat_multiples hδ_pos
          (fun u ↦ quantLogPot Γ ℓ₀ U_step Δ_step s j u + Δ_step s j u) with
        ⟨k, u₀, hk0, hkeq⟩
      refine ⟨.step s_fin q_fin, k, u₀, hk0, fun u ↦ ?_⟩
      simp only [quantLogPot, hj, ↓reduceIte]
      rw [hkeq u, hstep_eq]
    · rcases ih with ⟨idx, k, u₀, hk0, hkeq⟩
      refine ⟨idx.weakenTime, k, u₀, hk0, fun u ↦ ?_⟩
      simp only [quantLogPot, hj, ↓reduceIte, gridScaleStep_weakenTime]
      exact hkeq u

/-- Integer quantization budget `M_quant(t) = ⌊2 m (t + 1)² (R + t L + Γ) / Γ⌋₊ + 1` of Eq. (4.1g). -/
noncomputable def eq41gQuantBound (Γ R L : ℝ) (m t : ℕ) : ℕ :=
  ⌊2 * (m : ℝ) * ((t : ℝ) + 1) ^ 2 * (R + (t : ℝ) * L + Γ) / Γ⌋₊ + 1

/-- Theorem 2C(1) Eq. (4.1g) Explicit Finite Discrete Code Completeness & Space Bound:
Under initial single-table oscillation `≤ R`, step increment oscillation `≤ L` (in particular
`L = 2 L_∞` when `‖Δ_{j,s}‖_∞ ≤ L_∞`), and active zero-count bound `≤ K_max`:
1. Every reachable `m`-slot state `(z_{j,t}, ℓ̂_{j,t})_{j=1}^m` at step `t` is Losslessly encoded by
   an explicit discrete code family `∀ j : Fin m, DiscreteFactorSlotCode (D j) t m M_quant K_max`
   with `M_quant = eq41gQuantBound Γ R L m t`;
2. When each local domain has cardinality `|D_j| ≤ d^a`, the total number of discrete `m`-slot codes
   is at most `((1 + t * m) * (M_quant * (K_max + 1)) ^ (d ^ a)) ^ m`, matching Eq. (4.1g). -/
theorem thm2C_1_eq41g_discrete_code_completeness_and_card_bound
    {m : ℕ} (hm : 1 ≤ m)
    {D : Fin m → Type} [∀ j, Fintype (D j)] [∀ j, DecidableEq (D j)] [∀ j, Nonempty (D j)]
    {Γ R L : ℝ} (hΓ : 0 < Γ) (_hR : 0 ≤ R) (hL : 0 ≤ L)
    (ℓ₀ : (j : Fin m) → D j → ℝ)
    (hR_init : ∀ j : Fin m, tableOscOn Finset.univ Finset.univ_nonempty (ℓ₀ j) ≤ R)
    (U_step : ℕ → Finset (Fin m))
    (Δ_step : ℕ → (j : Fin m) → D j → ℝ)
    (hL_step : ∀ s j, tableOscOn Finset.univ Finset.univ_nonempty (Δ_step s j) ≤ L)
    (z_traj : ℕ → (j : Fin m) → D j → ℕ)
    (K_max d a t : ℕ)
    (hz_bdd : ∀ j u, z_traj t j u ≤ K_max)
    (hdom_bdd : ∀ j : Fin m, Fintype.card (D j) ≤ d ^ a) :
    let M_quant := eq41gQuantBound Γ R L m t
    (∃ codes : ∀ j : Fin m, DiscreteFactorSlotCode (D j) t m M_quant K_max,
      ∀ j : Fin m,
        decodeDiscreteFactorSlot Γ (codes j) =
          ⟨z_traj t j, quantLogPot Γ ℓ₀ U_step Δ_step t j⟩) ∧
    Fintype.card (∀ j : Fin m, DiscreteFactorSlotCode (D j) t m M_quant K_max) ≤
      ((1 + t * m) * (M_quant * (K_max + 1)) ^ (d ^ a)) ^ m := by
  intro M_quant
  have htrue_osc : ∀ (n : ℕ) (j : Fin m),
      tableOscOn Finset.univ Finset.univ_nonempty (trueLogPot ℓ₀ U_step Δ_step n j) ≤
        R + (n : ℝ) * L :=
    trueLogPot_osc_bound ℓ₀ U_step Δ_step hL hR_init hL_step
  have herr_osc : ∀ j : Fin m,
      tableOscOn Finset.univ Finset.univ_nonempty
        (fun u ↦ quantLogPot Γ ℓ₀ U_step Δ_step t j u -
          trueLogPot ℓ₀ U_step Δ_step t j u) ≤ Γ := by
    intro j
    have hsum := le_of_lt (thm2C_1_sum_osc_horizon_free_bound hm hΓ ℓ₀ U_step Δ_step t).2
    have hle_sum :
        tableOscOn Finset.univ Finset.univ_nonempty
          (fun u ↦ quantLogPot Γ ℓ₀ U_step Δ_step t j u -
            trueLogPot ℓ₀ U_step Δ_step t j u) ≤
        ∑ j' : Fin m, tableOscOn Finset.univ Finset.univ_nonempty
          (fun u ↦ quantLogPot Γ ℓ₀ U_step Δ_step t j' u -
            trueLogPot ℓ₀ U_step Δ_step t j' u) :=
      Finset.single_le_sum
        (f := fun j' : Fin m ↦ tableOscOn Finset.univ Finset.univ_nonempty
          (fun u ↦ quantLogPot Γ ℓ₀ U_step Δ_step t j' u - trueLogPot ℓ₀ U_step Δ_step t j' u))
        (fun j' _ ↦ tableOscOn_nonneg Finset.univ Finset.univ_nonempty _)
        (Finset.mem_univ j)
    exact le_trans (le_trans hle_sum
      (thm2C_1_sum_osc_horizon_free_bound hm hΓ ℓ₀ U_step Δ_step t).1) hsum
  have hquant_osc : ∀ j : Fin m,
      tableOscOn Finset.univ Finset.univ_nonempty (quantLogPot Γ ℓ₀ U_step Δ_step t j) ≤
        R + (t : ℝ) * L + Γ := by
    intro j
    have hrew : quantLogPot Γ ℓ₀ U_step Δ_step t j =
        fun u ↦ trueLogPot ℓ₀ U_step Δ_step t j u +
          (quantLogPot Γ ℓ₀ U_step Δ_step t j u - trueLogPot ℓ₀ U_step Δ_step t j u) := by
      ext u; ring
    rw [hrew]
    exact le_trans (tableOscOn_add_le Finset.univ Finset.univ_nonempty _ _)
      (by linarith [htrue_osc t j, herr_osc j])
  have hslot_code : ∀ j : Fin m,
      ∃ c : DiscreteFactorSlotCode (D j) t m M_quant K_max,
        decodeDiscreteFactorSlot Γ c = ⟨z_traj t j, quantLogPot Γ ℓ₀ U_step Δ_step t j⟩ := by
    intro j
    rcases quantLogPot_exists_gridScale_and_nat_multiples hm hΓ ℓ₀ U_step Δ_step t j with
      ⟨idx, k, u₀, hk0, hkeq⟩
    rcases gridScaleStep_pos_and_lower_bound hΓ hm idx with ⟨hδ_pos, hδ_lo⟩
    have hk_lt : ∀ u : D j, k u < M_quant := by
      intro u
      have hu0_val : quantLogPot Γ ℓ₀ U_step Δ_step t j u₀ = 0 := by
        rw [hkeq u₀, hk0]; simp
      have hval_le : gridScaleStep Γ idx * (k u : ℝ) ≤ R + (t : ℝ) * L + Γ := by
        rw [← hkeq u, ← sub_zero (quantLogPot Γ ℓ₀ U_step Δ_step t j u), ← hu0_val]
        exact le_trans (diff_le_tableOscOn Finset.univ Finset.univ_nonempty _
          (Finset.mem_univ u) (Finset.mem_univ u₀)) (hquant_osc j)
      have hmin_pos : 0 < Γ / (2 * (m : ℝ) * ((t : ℝ) + 1) ^ 2) := by
        have hm_pos : (0 : ℝ) < (m : ℝ) := by exact_mod_cast (lt_of_lt_of_le Nat.zero_lt_one hm)
        positivity
      have hmul_lo : (Γ / (2 * (m : ℝ) * ((t : ℝ) + 1) ^ 2)) * (k u : ℝ) ≤
          R + (t : ℝ) * L + Γ :=
        le_trans (mul_le_mul_of_nonneg_right hδ_lo (Nat.cast_nonneg (k u))) hval_le
      have hk_real : (k u : ℝ) ≤
          2 * (m : ℝ) * ((t : ℝ) + 1) ^ 2 * (R + (t : ℝ) * L + Γ) / Γ := by
        have hm_pos : (0 : ℝ) < (m : ℝ) := by exact_mod_cast (lt_of_lt_of_le Nat.zero_lt_one hm)
        have hden2 : 0 < 2 * (m : ℝ) * ((t : ℝ) + 1) ^ 2 := by positivity
        have h1 : Γ * (k u : ℝ) ≤
            (R + (t : ℝ) * L + Γ) * (2 * (m : ℝ) * ((t : ℝ) + 1) ^ 2) := by
          have hrew : (Γ / (2 * (m : ℝ) * ((t : ℝ) + 1) ^ 2)) * (k u : ℝ) =
              (Γ * (k u : ℝ)) / (2 * (m : ℝ) * ((t : ℝ) + 1) ^ 2) := by ring
          rw [hrew, div_le_iff₀ hden2] at hmul_lo
          exact hmul_lo
        rw [le_div_iff₀ hΓ]
        linarith
      have hlt_real : (k u : ℝ) <
          (⌊2 * (m : ℝ) * ((t : ℝ) + 1) ^ 2 * (R + (t : ℝ) * L + Γ) / Γ⌋₊ : ℝ) + 1 :=
        lt_of_le_of_lt hk_real (Nat.lt_floor_add_one _)
      dsimp [M_quant, eq41gQuantBound]
      exact_mod_cast hlt_real
    refine ⟨⟨idx, fun u ↦ ⟨k u, hk_lt u⟩, fun u ↦ ⟨z_traj t j u, Nat.lt_succ_of_le (hz_bdd j u)⟩⟩,
      ?_⟩
    unfold decodeDiscreteFactorSlot
    simp only [FactorSlot.mk.injEq, true_and]
    ext u
    exact (hkeq u).symm
  choose codes hcodes using hslot_code
  refine ⟨⟨codes, hcodes⟩, ?_⟩
  rw [Fintype.card_pi]
  have hfactor_le : ∀ j : Fin m,
      Fintype.card (DiscreteFactorSlotCode (D j) t m M_quant K_max) ≤
        (1 + t * m) * (M_quant * (K_max + 1)) ^ (d ^ a) := by
    intro j
    rw [card_discreteFactorSlotCode]
    have hmul_pow : M_quant ^ Fintype.card (D j) * (K_max + 1) ^ Fintype.card (D j) =
        (M_quant * (K_max + 1)) ^ Fintype.card (D j) := (Nat.mul_pow _ _ _).symm
    rw [mul_assoc, hmul_pow]
    have hbase_pos : 1 ≤ M_quant * (K_max + 1) := by
      dsimp [M_quant, eq41gQuantBound]
      exact Nat.mul_pos (Nat.succ_pos _) (Nat.succ_pos _)
    exact Nat.mul_le_mul_left (1 + t * m) (Nat.pow_le_pow_right hbase_pos (hdom_bdd j))
  calc
    ∏ j : Fin m, Fintype.card (DiscreteFactorSlotCode (D j) t m M_quant K_max)
      ≤ ∏ _j : Fin m, ((1 + t * m) * (M_quant * (K_max + 1)) ^ (d ^ a)) :=
        Finset.prod_le_prod (fun j _ ↦ hfactor_le j)
    _ = ((1 + t * m) * (M_quant * (K_max + 1)) ^ (d ^ a)) ^ m := by simp

end DiscreteFactorCodeEq41g

/-! ## §7. Constructive Well-Formed Variable Elimination Tree Deriving `hexact_tree` & Incremental Ancestor-Chain Updates -/

section ConstructiveFactorElimination

/-- Global assignment `Fin n → Fin D` over `n` finite variables of domain size `D`. -/
abbrev VarAssign (n D : ℕ) : Type := Fin n → Fin D

/-- Local bag assignment `(i : bag) → Fin D` over a variable subset `bag : Finset (Fin n)`. -/
abbrev BagAssign (n D : ℕ) (bag : Finset (Fin n)) : Type := (i : bag) → Fin D

/-- Restriction of a global assignment `x : Fin n → Fin D` to `bag : Finset (Fin n)`. -/
def restrictGlobalToBag {n D : ℕ} (bag : Finset (Fin n)) (x : VarAssign n D) :
    BagAssign n D bag :=
  fun i ↦ x i.1

/-- Total bag projection from `BagAssign n D B_src` to `BagAssign n D B_dst` (proof-irrelevant on
`B_dst ⊆ B_src`, allowing clean `Finset.prod_union` algebra without dependent casts). -/
def projBag {n D : ℕ} (hD : 1 ≤ D) {B_src : Finset (Fin n)} (B_dst : Finset (Fin n))
    (w : BagAssign n D B_src) : BagAssign n D B_dst :=
  fun i ↦ if h : i.1 ∈ B_src then w ⟨i.1, h⟩ else ⟨0, hD⟩

theorem projBag_trans {n D : ℕ} (hD : 1 ≤ D) {S B₁ B₂ : Finset (Fin n)}
    (h₁ : S ⊆ B₁) (h₂ : B₁ ⊆ B₂) (w : BagAssign n D B₂) :
    projBag hD S (projBag hD B₁ w) = projBag hD S w := by
  ext ⟨v, hvS⟩
  have hv₁ : v ∈ B₁ := h₁ hvS
  have hv₂ : v ∈ B₂ := h₂ hv₁
  simp [projBag, hv₁, hv₂]

theorem projBag_restrictGlobal {n D : ℕ} (hD : 1 ≤ D) {S B : Finset (Fin n)}
    (hSB : S ⊆ B) (x : VarAssign n D) :
    projBag hD S (restrictGlobalToBag B x) = restrictGlobalToBag S x := by
  ext ⟨v, hvS⟩
  have hvB : v ∈ B := hSB hvS
  simp [projBag, restrictGlobalToBag, hvB]

/-- Bijection splitting assignments on `A ∪ B` (`Disjoint A B`) into `(BagAssign A) × (BagAssign B)`. -/
def splitBagAssign {n D : ℕ} {A B : Finset (Fin n)} (hdisj : Disjoint A B) :
    BagAssign n D (A ∪ B) ≃ BagAssign n D A × BagAssign n D B where
  toFun w := (fun i ↦ w ⟨i.1, Finset.mem_union_left B i.2⟩,
              fun i ↦ w ⟨i.1, Finset.mem_union_right A i.2⟩)
  invFun p i :=
    if hA : i.1 ∈ A then p.1 ⟨i.1, hA⟩
    else p.2 ⟨i.1, (Finset.mem_union.mp i.2).resolve_left hA⟩
  left_inv w := by
    ext ⟨v, hv⟩
    by_cases hA : v ∈ A <;> simp [hA]
  right_inv p := by
    rcases p with ⟨p₁, p₂⟩
    apply Prod.ext
    · ext ⟨v, hvA⟩
      simp [hvA]
    · ext ⟨v, hvB⟩
      have hnotA : v ∉ A := Finset.disjoint_left.mp hdisj.symm hvB
      simp [hnotA]

theorem projBag_split_left {n D : ℕ} (hD : 1 ≤ D) {S A B : Finset (Fin n)}
    (hdisj : Disjoint A B) (hSA : S ⊆ A)
    (xA : BagAssign n D A) (xB : BagAssign n D B) :
    projBag hD S ((splitBagAssign hdisj).symm (xA, xB)) = projBag hD S xA := by
  ext ⟨v, hvS⟩
  have hvA : v ∈ A := hSA hvS
  have hvAB : v ∈ A ∪ B := Finset.mem_union_left B hvA
  simp [projBag, splitBagAssign, hvA, hvAB]

/-- Bijection splitting `VarAssign n D` into `(BagAssign A) × (BagAssign B)` when `Disjoint A B`
and `A ∪ B = Finset.univ`. -/
def globalSplitEquiv {n D : ℕ} {A B : Finset (Fin n)}
    (hdisj : Disjoint A B) (huniv : A ∪ B = Finset.univ) :
    VarAssign n D ≃ BagAssign n D A × BagAssign n D B where
  toFun x := (restrictGlobalToBag A x, restrictGlobalToBag B x)
  invFun p v :=
    if hA : v ∈ A then p.1 ⟨v, hA⟩
    else p.2 ⟨v, (Finset.mem_union.mp (huniv ▸ Finset.mem_univ v)).resolve_left hA⟩
  left_inv x := by
    ext v
    by_cases hA : v ∈ A <;> simp [restrictGlobalToBag, hA]
  right_inv p := by
    rcases p with ⟨p₁, p₂⟩
    apply Prod.ext
    · ext ⟨v, hvA⟩
      simp [restrictGlobalToBag, hvA]
    · ext ⟨v, hvB⟩
      have hnotA : v ∉ A := Finset.disjoint_left.mp hdisj.symm hvB
      simp [restrictGlobalToBag, hnotA]

theorem restrictGlobalToBag_globalSplitEquiv_symm {n D : ℕ} (hD : 1 ≤ D)
    {A B : Finset (Fin n)} (hdisj : Disjoint A B) (huniv : A ∪ B = Finset.univ)
    (S : Finset (Fin n)) (p : BagAssign n D A × BagAssign n D B) :
    restrictGlobalToBag S ((globalSplitEquiv hdisj huniv).symm p) =
      projBag hD S ((splitBagAssign hdisj).symm p) := by
  rcases p with ⟨xA, xB⟩
  ext ⟨v, _⟩
  have hvAB : v ∈ A ∪ B := huniv ▸ Finset.mem_univ v
  by_cases hA : v ∈ A <;> simp [restrictGlobalToBag, globalSplitEquiv, projBag, splitBagAssign,
    hvAB, hA]

/-- Explicit factor configuration over `m` local factors on `Fin n → Fin D`, storing non-negative
local static prior weights `K_loc`, exact zero-count masks `z`, and finite log-potentials `ℓ`. -/
structure FactorConfig (n D m : ℕ) (scope : Fin m → Finset (Fin n)) where
  K_loc        : (j : Fin m) → BagAssign n D (scope j) → ℝ
  K_loc_nonneg : ∀ j u, 0 ≤ K_loc j u
  z            : (j : Fin m) → BagAssign n D (scope j) → ℕ
  ℓ            : (j : Fin m) → BagAssign n D (scope j) → ℝ

/-- Factored global static prior `K_stat(x) = ∏_{j=1}^m K_loc_j(x|_{scope j}) ≥ 0`. -/
def FactorConfig.globalKStat {n D m : ℕ} {scope : Fin m → Finset (Fin n)}
    (cfg : FactorConfig n D m scope) (x : VarAssign n D) : ℝ :=
  ∏ j : Fin m, cfg.K_loc j (restrictGlobalToBag (scope j) x)

theorem FactorConfig.globalKStat_nonneg {n D m : ℕ} {scope : Fin m → Finset (Fin n)}
    (cfg : FactorConfig n D m scope) (x : VarAssign n D) :
    0 ≤ cfg.globalKStat x :=
  Finset.prod_nonneg fun j _ ↦ cfg.K_loc_nonneg j _

/-- Local unnormalized non-negative factor value `1{z_j(u) = 0} * K_loc_j(u) * exp(ℓ_j(u))`. -/
noncomputable def FactorConfig.factorVal {n D m : ℕ} {scope : Fin m → Finset (Fin n)}
    (cfg : FactorConfig n D m scope) (j : Fin m) (u : BagAssign n D (scope j)) : ℝ :=
  if cfg.z j u = 0 then cfg.K_loc j u * Real.exp (cfg.ℓ j u) else 0

theorem FactorConfig.factorVal_nonneg {n D m : ℕ} {scope : Fin m → Finset (Fin n)}
    (cfg : FactorConfig n D m scope) (j : Fin m) (u : BagAssign n D (scope j)) :
    0 ≤ cfg.factorVal j u := by
  unfold FactorConfig.factorVal
  split_ifs
  · exact mul_nonneg (cfg.K_loc_nonneg j u) (le_of_lt (Real.exp_pos _))
  · exact le_rfl

/-- Local active predicate `0 < K_loc_j(u) ∧ z_j(u) = 0` for factor `j`. -/
def FactorConfig.factorActive {n D m : ℕ} {scope : Fin m → Finset (Fin n)}
    (cfg : FactorConfig n D m scope) (j : Fin m) (u : BagAssign n D (scope j)) : Prop :=
  0 < cfg.K_loc j u ∧ cfg.z j u = 0

theorem FactorConfig.factorVal_pos_iff {n D m : ℕ} {scope : Fin m → Finset (Fin n)}
    (cfg : FactorConfig n D m scope) (j : Fin m) (u : BagAssign n D (scope j)) :
    0 < cfg.factorVal j u ↔ cfg.factorActive j u := by
  unfold FactorConfig.factorVal FactorConfig.factorActive
  split_ifs with hz
  · constructor
    · intro hpos
      refine ⟨?_, hz⟩
      by_contra hnot
      have h0 : cfg.K_loc j u = 0 := le_antisymm (not_lt.mp hnot) (cfg.K_loc_nonneg j u)
      rw [h0, zero_mul] at hpos
      exact lt_irrefl 0 hpos
    · rintro ⟨hK, _⟩
      exact mul_pos hK (Real.exp_pos _)
  · exact ⟨fun h ↦ absurd h (lt_irrefl 0), fun ⟨_, h0⟩ ↦ absurd h0 hz⟩

theorem FactorConfig.factorVal_eq_exp_of_active {n D m : ℕ} {scope : Fin m → Finset (Fin n)}
    (cfg : FactorConfig n D m scope) (j : Fin m) {u : BagAssign n D (scope j)}
    (hact : cfg.factorActive j u) :
    cfg.factorVal j u = Real.exp (Real.log (cfg.K_loc j u) + cfg.ℓ j u) := by
  rcases hact with ⟨hK, hz⟩
  unfold FactorConfig.factorVal
  rw [ite_eq_left hz, Real.exp_add, Real.exp_log hK]

/-- Product of all `m` local factor values equals Eq. (4.1d)'s `factorUnnormWeight` pointwise. -/
theorem FactorConfig.prod_factorVal_eq_factorUnnormWeight {n D m : ℕ}
    {scope : Fin m → Finset (Fin n)} (cfg : FactorConfig n D m scope) (x : VarAssign n D) :
    (∏ j : Fin m, cfg.factorVal j (restrictGlobalToBag (scope j) x)) =
      factorUnnormWeight (fun j ↦ restrictGlobalToBag (scope j)) cfg.globalKStat cfg.z cfg.ℓ x := by
  classical
  unfold factorUnnormWeight FactorConfig.globalKStat
  by_cases hz : ∀ j : Fin m, cfg.z j (restrictGlobalToBag (scope j) x) = 0
  · rw [ite_eq_left hz, Real.exp_sum, ← Finset.prod_mul_distrib]
    refine Finset.prod_congr rfl fun j _ ↦ ?_
    unfold FactorConfig.factorVal
    rw [ite_eq_left (hz j)]
  · rw [ite_eq_right hz]
    push Not at hz
    rcases hz with ⟨j₀, hj₀⟩
    refine Finset.prod_eq_zero (Finset.mem_univ j₀) ?_
    unfold FactorConfig.factorVal
    rw [ite_eq_right hj₀]

/-- Well-formed binary variable-elimination / tree-decomposition contraction tree over `Fin n`:
- Every elimination step sums over the **entire** active domain fiber of eliminated variables `E_v`
  (zero omitted valid branches);
- Disjoint `ownFactors` at nodes partition `subFactors`, placing each factor at a **unique** owner
  node whose bag contains its scope (`scope j ⊆ bag_v`);
- Eliminated variables `elimVars` are pairwise disjoint across branches and never reappear in
  ancestor bags (running-intersection / variable-elimination soundness). -/
inductive FactorElimTree {n m : ℕ} (scope : Fin m → Finset (Fin n)) :
    Finset (Fin n) → Finset (Fin n) → Finset (Fin m) → Type where
  | leaf
      (sep : Finset (Fin n))
      (ownFactors : Finset (Fin m))
      (hscope : ∀ j ∈ ownFactors, scope j ⊆ sep) :
      FactorElimTree scope sep ∅ ownFactors
  | elim1
      {sep E_v elimC : Finset (Fin n)} {factorsC : Finset (Fin m)}
      (hdisj_sep_E : Disjoint sep E_v)
      (hdisj_bag_elimC : Disjoint (sep ∪ E_v) elimC)
      (ownFactors : Finset (Fin m))
      (hdisj_fac : Disjoint ownFactors factorsC)
      (hscope : ∀ j ∈ ownFactors, scope j ⊆ sep ∪ E_v)
      (η : ℝ) (hη : 0 < η)
      (child : FactorElimTree scope (sep ∪ E_v) elimC factorsC) :
      FactorElimTree scope sep (E_v ∪ elimC) (ownFactors ∪ factorsC)
  | joinElim2
      {sep E_v sepL elimL sepR elimR : Finset (Fin n)}
      {factorsL factorsR : Finset (Fin m)}
      (hdisj_sep_E : Disjoint sep E_v)
      (hsubL : sepL ⊆ sep ∪ E_v)
      (hsubR : sepR ⊆ sep ∪ E_v)
      (hdisj_elimLR : Disjoint elimL elimR)
      (hdisj_bag_elimL : Disjoint (sep ∪ E_v) elimL)
      (hdisj_bag_elimR : Disjoint (sep ∪ E_v) elimR)
      (ownFactors : Finset (Fin m))
      (hdisj_ownL : Disjoint ownFactors factorsL)
      (hdisj_ownR : Disjoint ownFactors factorsR)
      (hdisj_LR : Disjoint factorsL factorsR)
      (hscope : ∀ j ∈ ownFactors, scope j ⊆ sep ∪ E_v)
      (η : ℝ) (hη : 0 < η)
      (left : FactorElimTree scope sepL elimL factorsL)
      (right : FactorElimTree scope sepR elimR factorsR) :
      FactorElimTree scope sep (E_v ∪ (elimL ∪ elimR)) (ownFactors ∪ (factorsL ∪ factorsR))

/-- Height (maximum root-to-leaf edge depth) of a `FactorElimTree`. -/
def FactorElimTree.treeDepth {n m : ℕ} {scope : Fin m → Finset (Fin n)}
    {sep elimVars : Finset (Fin n)} {subFactors : Finset (Fin m)} :
    FactorElimTree scope sep elimVars subFactors → ℕ
  | .leaf _ _ _ => 0
  | .elim1 _ _ _ _ _ _ _ child => 1 + child.treeDepth
  | .joinElim2 _ _ _ _ _ _ _ _ _ _ _ _ _ left right => 1 + max left.treeDepth right.treeDepth

/-- Sum of node truncation/rounding quotas `∑_v η_v` on a `FactorElimTree`. -/
def FactorElimTree.quotaSum {n m : ℕ} {scope : Fin m → Finset (Fin n)}
    {sep elimVars : Finset (Fin n)} {subFactors : Finset (Fin m)} :
    FactorElimTree scope sep elimVars subFactors → ℝ
  | .leaf _ _ _ => 0
  | .elim1 _ _ _ _ _ η _ child => η + child.quotaSum
  | .joinElim2 _ _ _ _ _ _ _ _ _ _ _ η _ left right => η + left.quotaSum + right.quotaSum

/-- Number of nodes in `E` claiming ownership of factor `j`. -/
def FactorElimTree.ownerCount {n m : ℕ} {scope : Fin m → Finset (Fin n)}
    {sep elimVars : Finset (Fin n)} {subFactors : Finset (Fin m)}
    (E : FactorElimTree scope sep elimVars subFactors) (j : Fin m) : ℕ :=
  match E with
  | .leaf _ ownFactors _ => if j ∈ ownFactors then 1 else 0
  | .elim1 _ _ ownFactors _ _ _ _ child =>
      (if j ∈ ownFactors then 1 else 0) + child.ownerCount j
  | .joinElim2 _ _ _ _ _ _ ownFactors _ _ _ _ _ _ left right =>
      (if j ∈ ownFactors then 1 else 0) + left.ownerCount j + right.ownerCount j

/-- Unique factor ownership: every factor `j ∈ subFactors` is owned by **exactly one** node in `E`
(and `0` nodes if `j ∉ subFactors`). -/
theorem FactorElimTree.ownerCount_eq_ite {n m : ℕ} {scope : Fin m → Finset (Fin n)}
    {sep elimVars : Finset (Fin n)} {subFactors : Finset (Fin m)}
    (E : FactorElimTree scope sep elimVars subFactors) (j : Fin m) :
    E.ownerCount j = if j ∈ subFactors then 1 else 0 := by
  induction E with
  | leaf _ _ _ => rfl
  | @elim1 _ _ _ factorsC _ _ ownFactors hdisj_fac _ _ _ _ ih =>
    simp only [FactorElimTree.ownerCount, ih, Finset.mem_union]
    by_cases h1 : j ∈ ownFactors
    · have h2 : j ∉ factorsC := Finset.disjoint_left.mp hdisj_fac h1
      simp [h1, h2]
    · by_cases h2 : j ∈ factorsC <;> simp [h1, h2]
  | @joinElim2 _ _ _ _ _ _ factorsL factorsR
      _ _ _ _ _ _ ownFactors hdisj_ownL hdisj_ownR hdisj_LR _ _ _ _ _ ihL ihR =>
    simp only [FactorElimTree.ownerCount, ihL, ihR, Finset.mem_union]
    by_cases h1 : j ∈ ownFactors
    · have h2 : j ∉ factorsL := Finset.disjoint_left.mp hdisj_ownL h1
      have h3 : j ∉ factorsR := Finset.disjoint_left.mp hdisj_ownR h1
      simp [h1, h2, h3]
    · by_cases h2 : j ∈ factorsL
      · have h3 : j ∉ factorsR := Finset.disjoint_left.mp hdisj_LR h2
        simp [h1, h2, h3]
      · by_cases h3 : j ∈ factorsR <;> simp [h1, h2, h3]

theorem FactorElimTree.disjoint_sep_elim {n m : ℕ} {scope : Fin m → Finset (Fin n)}
    {sep elimVars : Finset (Fin n)} {subFactors : Finset (Fin m)}
    (E : FactorElimTree scope sep elimVars subFactors) :
    Disjoint sep elimVars := by
  cases E with
  | leaf _ _ _ => exact Finset.disjoint_empty_right sep
  | elim1 hdisj_sep_E hdisj_bag_elimC _ _ _ _ _ _ =>
    exact Finset.disjoint_union_right.mpr
      ⟨hdisj_sep_E, Finset.disjoint_of_subset_left Finset.subset_union_left hdisj_bag_elimC⟩
  | joinElim2 hdisj_sep_E _ _ _ hdisj_bag_elimL hdisj_bag_elimR _ _ _ _ _ _ _ _ _ =>
    refine Finset.disjoint_union_right.mpr ⟨hdisj_sep_E, Finset.disjoint_union_right.mpr ⟨?_, ?_⟩⟩
    · exact Finset.disjoint_of_subset_left Finset.subset_union_left hdisj_bag_elimL
    · exact Finset.disjoint_of_subset_left Finset.subset_union_left hdisj_bag_elimR

theorem FactorElimTree.scope_subset {n m : ℕ} {scope : Fin m → Finset (Fin n)}
    {sep elimVars : Finset (Fin n)} {subFactors : Finset (Fin m)}
    (E : FactorElimTree scope sep elimVars subFactors) :
    ∀ j ∈ subFactors, scope j ⊆ sep ∪ elimVars := by
  induction E with
  | leaf sep ownFactors hscope =>
    intro j hj
    simpa using hscope j hj
  | elim1 _ _ ownFactors _ hscope _ _ _ ih =>
    intro j hj
    rcases Finset.mem_union.mp hj with hown | hchild
    · exact Finset.Subset.trans (hscope j hown) (by intro v hv; simp at hv ⊢; tauto)
    · exact Finset.Subset.trans (ih j hchild) (by intro v hv; simp at hv ⊢; tauto)
  | joinElim2 _ hsubL hsubR _ _ _ ownFactors _ _ _ hscope _ _ _ _ ihL ihR =>
    intro j hj
    rcases Finset.mem_union.mp hj with hown | hLR
    · exact Finset.Subset.trans (hscope j hown) (by intro v hv; simp at hv ⊢; tauto)
    · rcases Finset.mem_union.mp hLR with hL | hR
      · exact Finset.Subset.trans (ihL j hL) fun v hv ↦ by
          rcases Finset.mem_union.mp hv with hvL | hveL
          · have hvb := hsubL hvL
            simp at hvb ⊢; tauto
          · simp [hveL]
      · exact Finset.Subset.trans (ihR j hR) fun v hv ↦ by
          rcases Finset.mem_union.mp hv with hvR | hveR
          · have hvb := hsubR hvR
            simp at hvb ⊢; tauto
          · simp [hveR]

/-- True mathematical marginal sum of the product of all factors in `subFactors` over all
eliminated variables `elimVars` (the ground-truth marginal specification). -/
noncomputable def FactorElimTree.trueSubtreeMarginal {n D m : ℕ} (hD : 1 ≤ D)
    {scope : Fin m → Finset (Fin n)}
    {sep elimVars : Finset (Fin n)} {subFactors : Finset (Fin m)}
    (E : FactorElimTree scope sep elimVars subFactors)
    (cfg : FactorConfig n D m scope) (x_sep : BagAssign n D sep) : ℝ :=
  ∑ x_elim : BagAssign n D elimVars,
    ∏ j ∈ subFactors,
      cfg.factorVal j
        (projBag hD (scope j) ((splitBagAssign E.disjoint_sep_elim).symm (x_sep, x_elim)))

theorem FactorElimTree.trueSubtreeMarginal_nonneg {n D m : ℕ} (hD : 1 ≤ D)
    {scope : Fin m → Finset (Fin n)}
    {sep elimVars : Finset (Fin n)} {subFactors : Finset (Fin m)}
    (E : FactorElimTree scope sep elimVars subFactors)
    (cfg : FactorConfig n D m scope) (x_sep : BagAssign n D sep) :
    0 ≤ E.trueSubtreeMarginal hD cfg x_sep :=
  Finset.sum_nonneg fun _ _ ↦ Finset.prod_nonneg fun j _ ↦ cfg.factorVal_nonneg j _

/-- Local active predicate for a node bag `B_v` holding `ownFactors`. -/
def bagOwnActive {n D m : ℕ} (hD : 1 ≤ D) {scope : Fin m → Finset (Fin n)}
    (cfg : FactorConfig n D m scope) (ownFactors : Finset (Fin m))
    {B_v : Finset (Fin n)} (w : BagAssign n D B_v) : Prop :=
  ∀ j ∈ ownFactors, cfg.factorActive j (projBag hD (scope j) w)

/-- Local finite log-potential sum `∑_{j ∈ ownFactors} (log K_loc_j + ℓ_j)` on node bag `B_v`. -/
noncomputable def bagOwnLogPot {n D m : ℕ} (hD : 1 ≤ D) {scope : Fin m → Finset (Fin n)}
    (cfg : FactorConfig n D m scope) (ownFactors : Finset (Fin m))
    {B_v : Finset (Fin n)} (w : BagAssign n D B_v) : ℝ :=
  ∑ j ∈ ownFactors,
    (Real.log (cfg.K_loc j (projBag hD (scope j) w)) + cfg.ℓ j (projBag hD (scope j) w))

theorem prod_ownFactors_eq_ite_exp {n D m : ℕ} (hD : 1 ≤ D) {scope : Fin m → Finset (Fin n)}
    (cfg : FactorConfig n D m scope) (ownFactors : Finset (Fin m))
    {B_v : Finset (Fin n)} (w : BagAssign n D B_v) :
    (∏ j ∈ ownFactors, cfg.factorVal j (projBag hD (scope j) w)) =
      by
        classical
        exact if bagOwnActive hD cfg ownFactors w then
          Real.exp (bagOwnLogPot hD cfg ownFactors w)
        else 0 := by
  classical
  by_cases hact : bagOwnActive hD cfg ownFactors w
  · rw [ite_eq_left hact, bagOwnLogPot, Real.exp_sum]
    refine Finset.prod_congr rfl fun j hj ↦ ?_
    exact cfg.factorVal_eq_exp_of_active j (hact j hj)
  · rw [ite_eq_right hact]
    unfold bagOwnActive at hact
    push Not at hact
    rcases hact with ⟨j₀, hj₀, hnot⟩
    refine Finset.prod_eq_zero hj₀ ?_
    rw [← cfg.factorVal_pos_iff] at hnot
    exact le_antisymm (not_lt.mp hnot) (cfg.factorVal_nonneg j₀ _)

/-- Entire active elimination fiber `B(x)` for unary elimination `elim1` (no valid branch omitted). -/
noncomputable def elim1ActiveFiber {n D m : ℕ} (hD : 1 ≤ D) {scope : Fin m → Finset (Fin n)}
    {sep E_v : Finset (Fin n)} (hdisj_sep_E : Disjoint sep E_v)
    (cfg : FactorConfig n D m scope) (ownFactors : Finset (Fin m))
    (S_child : Finset (BagAssign n D (sep ∪ E_v))) (x : BagAssign n D sep) :
    Finset (BagAssign n D E_v) := by
  classical
  exact Finset.univ.filter fun z ↦
    let w := (splitBagAssign hdisj_sep_E).symm (x, z)
    bagOwnActive hD cfg ownFactors w ∧ w ∈ S_child

/-- Entire active elimination fiber `B(x)` for binary join-and-elimination `joinElim2`
(no valid branch omitted). -/
noncomputable def join2ActiveFiber {n D m : ℕ} (hD : 1 ≤ D) {scope : Fin m → Finset (Fin n)}
    {sep E_v sepL sepR : Finset (Fin n)} (hdisj_sep_E : Disjoint sep E_v)
    (cfg : FactorConfig n D m scope) (ownFactors : Finset (Fin m))
    (S_L : Finset (BagAssign n D sepL)) (S_R : Finset (BagAssign n D sepR))
    (x : BagAssign n D sep) : Finset (BagAssign n D E_v) := by
  classical
  exact Finset.univ.filter fun z ↦
    let w := (splitBagAssign hdisj_sep_E).symm (x, z)
    bagOwnActive hD cfg ownFactors w ∧ projBag hD sepL w ∈ S_L ∧ projBag hD sepR w ∈ S_R

/-- Active separator support `S_v ⊆ BagAssign n D sep` computed bottom-up along `FactorElimTree`. -/
noncomputable def FactorElimTree.activeSep {n D m : ℕ} (hD : 1 ≤ D)
    {scope : Fin m → Finset (Fin n)}
    {sep elimVars : Finset (Fin n)} {subFactors : Finset (Fin m)}
    (E : FactorElimTree scope sep elimVars subFactors)
    (cfg : FactorConfig n D m scope) : Finset (BagAssign n D sep) := by
  classical
  exact match E with
  | .leaf _ ownFactors _ =>
      Finset.univ.filter fun x ↦ bagOwnActive hD cfg ownFactors x
  | .elim1 hdisj_sep_E _ ownFactors _ _ _ _ child =>
      let S_c := child.activeSep hD cfg
      Finset.univ.filter fun x ↦ (elim1ActiveFiber hD hdisj_sep_E cfg ownFactors S_c x).Nonempty
  | .joinElim2 hdisj_sep_E _ _ _ _ _ ownFactors _ _ _ _ _ _ left right =>
      let S_L := left.activeSep hD cfg
      let S_R := right.activeSep hD cfg
      Finset.univ.filter fun x ↦
        (join2ActiveFiber hD hdisj_sep_E cfg ownFactors S_L S_R x).Nonempty

theorem card_bagAssign_le_pow {n D : ℕ} (_hD : 1 ≤ D) (E_v : Finset (Fin n))
    (F : Finset (BagAssign n D E_v)) :
    (F.card : ℝ) ≤ (D : ℝ) ^ E_v.card := by
  have hle_nat : F.card ≤ D ^ E_v.card := by
    calc
      F.card ≤ Fintype.card (BagAssign n D E_v) := Finset.card_le_univ F
      _ = D ^ E_v.card := by simp [BagAssign]
  exact_mod_cast hle_nat

theorem one_le_pow_bag {D : ℕ} (hD : 1 ≤ D) (k : ℕ) : (1 : ℝ) ≤ (D : ℝ) ^ k :=
  one_le_pow₀ (by exact_mod_cast hD)

/-- Compiles a well-formed `FactorElimTree` with nonempty root active support into a verified
`ContractionTree` preserving exact `quotaSum`. -/
noncomputable def FactorElimTree.toContractionTree {n D m : ℕ} (hD : 1 ≤ D)
    {scope : Fin m → Finset (Fin n)}
    {sep elimVars : Finset (Fin n)} {subFactors : Finset (Fin m)}
    (E : FactorElimTree scope sep elimVars subFactors)
    (cfg : FactorConfig n D m scope)
    (hS : (E.activeSep hD cfg).Nonempty) :
    ContractionTree (E.activeSep hD cfg) := by
  classical
  exact match E with
  | .leaf sep ownFactors hscope =>
      .leaf _ hS (bagOwnLogPot hD cfg ownFactors)
  | .elim1 (E_v := E_v) hdisj_sep_E _ ownFactors _ _ η hη child =>
      let S_v := (FactorElimTree.elim1 hdisj_sep_E ‹_› ownFactors ‹_› ‹_› η hη child).activeSep hD cfg
      let S_c := child.activeSep hD cfg
      let B := elim1ActiveFiber hD hdisj_sep_E cfg ownFactors S_c
      have hB : ∀ x ∈ S_v, (B x).Nonempty := by
        intro x hx
        change x ∈ Finset.univ.filter (fun x ↦ (B x).Nonempty) at hx
        exact (Finset.mem_filter.mp hx).2
      have hSc_ne : S_c.Nonempty := by
        rcases hS with ⟨x₀, hx₀⟩
        rcases hB x₀ hx₀ with ⟨z₀, hz₀⟩
        exact ⟨(splitBagAssign hdisj_sep_E).symm (x₀, z₀), (Finset.mem_filter.mp hz₀).2.2⟩
      let dummyR : ContractionTree ({()} : Finset Unit) :=
        .leaf {()} (Finset.singleton_nonempty ()) (fun _ ↦ 0)
      .joinElim2 S_v hS
        (fun p ↦ (splitBagAssign hdisj_sep_E).symm p)
        (fun _ ↦ ())
        B hB
        (fun x _ z hz ↦ (Finset.mem_filter.mp hz).2.2)
        (fun _ _ _ _ ↦ Finset.mem_singleton_self ())
        ((D : ℝ) ^ E_v.card) (one_le_pow_bag hD E_v.card)
        (fun x _ ↦ card_bagAssign_le_pow hD E_v (B x))
        (fun p ↦ bagOwnLogPot hD cfg ownFactors ((splitBagAssign hdisj_sep_E).symm p))
        η hη
        (child.toContractionTree hD cfg hSc_ne)
        dummyR
  | .joinElim2 (E_v := E_v) (sepL := sepL) (sepR := sepR)
      hdisj_sep_E hsubL hsubR hdisj_elimLR hdisj_bag_elimL hdisj_bag_elimR
      ownFactors hdisj_ownL hdisj_ownR hdisj_LR hscope η hη left right =>
      let S_v := (FactorElimTree.joinElim2 hdisj_sep_E hsubL hsubR hdisj_elimLR
        hdisj_bag_elimL hdisj_bag_elimR ownFactors hdisj_ownL hdisj_ownR hdisj_LR
        hscope η hη left right).activeSep hD cfg
      let S_L := left.activeSep hD cfg
      let S_R := right.activeSep hD cfg
      let B := join2ActiveFiber hD hdisj_sep_E cfg ownFactors S_L S_R
      have hB : ∀ x ∈ S_v, (B x).Nonempty := by
        intro x hx
        change x ∈ Finset.univ.filter (fun x ↦ (B x).Nonempty) at hx
        exact (Finset.mem_filter.mp hx).2
      have hSL_ne : S_L.Nonempty := by
        rcases hS with ⟨x₀, hx₀⟩
        rcases hB x₀ hx₀ with ⟨z₀, hz₀⟩
        exact ⟨_, (Finset.mem_filter.mp hz₀).2.2.1⟩
      have hSR_ne : S_R.Nonempty := by
        rcases hS with ⟨x₀, hx₀⟩
        rcases hB x₀ hx₀ with ⟨z₀, hz₀⟩
        exact ⟨_, (Finset.mem_filter.mp hz₀).2.2.2⟩
      .joinElim2 S_v hS
        (fun p ↦ projBag hD sepL ((splitBagAssign hdisj_sep_E).symm p))
        (fun p ↦ projBag hD sepR ((splitBagAssign hdisj_sep_E).symm p))
        B hB
        (fun x _ z hz ↦ (Finset.mem_filter.mp hz).2.2.1)
        (fun x _ z hz ↦ (Finset.mem_filter.mp hz).2.2.2)
        ((D : ℝ) ^ E_v.card) (one_le_pow_bag hD E_v.card)
        (fun x _ ↦ card_bagAssign_le_pow hD E_v (B x))
        (fun p ↦ bagOwnLogPot hD cfg ownFactors ((splitBagAssign hdisj_sep_E).symm p))
        η hη
        (left.toContractionTree hD cfg hSL_ne)
        (right.toContractionTree hD cfg hSR_ne)

theorem FactorElimTree.toContractionTree_quotaSum {n D m : ℕ} (hD : 1 ≤ D)
    {scope : Fin m → Finset (Fin n)}
    {sep elimVars : Finset (Fin n)} {subFactors : Finset (Fin m)}
    (E : FactorElimTree scope sep elimVars subFactors)
    (cfg : FactorConfig n D m scope)
    (hS : (E.activeSep hD cfg).Nonempty) :
    (E.toContractionTree hD cfg hS).quotaSum = E.quotaSum := by
  induction E with
  | leaf _ _ _ => rfl
  | elim1 _ _ _ _ _ η _ child ih =>
    simp only [FactorElimTree.toContractionTree, ContractionTree.quotaSum,
      FactorElimTree.quotaSum, add_zero]
    rw [ih]
  | joinElim2 _ _ _ _ _ _ _ _ _ _ _ η _ left right ihL ihR =>
    simp only [FactorElimTree.toContractionTree, ContractionTree.quotaSum,
      FactorElimTree.quotaSum]
    rw [ihL, ihR]

/-- Single-step algebraic factorization of `trueSubtreeMarginal` at an `elim1` node:
`W_v(x) = ∑_{z ∈ D^{E_v}} (∏_{j ∈ ownFactors} factorVal_j(x, z)) * W_child(x, z)`. -/
private theorem trueSubtreeMarginal_elim1_eq {n D m : ℕ} (hD : 1 ≤ D)
    {scope : Fin m → Finset (Fin n)}
    {sep E_v elimC : Finset (Fin n)} {factorsC : Finset (Fin m)}
    (hdisj_sep_E : Disjoint sep E_v)
    (hdisj_bag_elimC : Disjoint (sep ∪ E_v) elimC)
    (ownFactors : Finset (Fin m))
    (hdisj_fac : Disjoint ownFactors factorsC)
    (hscope : ∀ j ∈ ownFactors, scope j ⊆ sep ∪ E_v)
    (η : ℝ) (hη : 0 < η)
    (child : FactorElimTree scope (sep ∪ E_v) elimC factorsC)
    (cfg : FactorConfig n D m scope) (x_sep : BagAssign n D sep) :
    (FactorElimTree.elim1 hdisj_sep_E hdisj_bag_elimC ownFactors hdisj_fac hscope η hη child).trueSubtreeMarginal
        hD cfg x_sep =
      ∑ z : BagAssign n D E_v,
        (∏ j ∈ ownFactors,
            cfg.factorVal j (projBag hD (scope j) ((splitBagAssign hdisj_sep_E).symm (x_sep, z)))) *
          child.trueSubtreeMarginal hD cfg ((splitBagAssign hdisj_sep_E).symm (x_sep, z)) := by
  have hdisj_EC : Disjoint E_v elimC :=
    Finset.disjoint_of_subset_left Finset.subset_union_right hdisj_bag_elimC
  unfold FactorElimTree.trueSubtreeMarginal
  rw [← (splitBagAssign (n := n) (D := D) hdisj_EC).symm.sum_comp, Fintype.sum_prod_type]
  refine Finset.sum_congr rfl fun z _ ↦ ?_
  rw [Finset.mul_sum]
  refine Finset.sum_congr rfl fun xC _ ↦ ?_
  rw [Finset.prod_union hdisj_fac]
  set w := (splitBagAssign hdisj_sep_E).symm (x_sep, z)
  set y := (splitBagAssign
    (FactorElimTree.elim1 hdisj_sep_E hdisj_bag_elimC ownFactors hdisj_fac hscope η hη child).disjoint_sep_elim).symm
    (x_sep, (splitBagAssign hdisj_EC).symm (z, xC))
  set yC := (splitBagAssign child.disjoint_sep_elim).symm (w, xC)
  have hagree : ∀ {S : Finset (Fin n)}, S ⊆ (sep ∪ E_v) ∪ elimC →
      projBag hD S y = projBag hD S yC := by
    intro S hS
    ext ⟨v, hvS⟩
    have hv_all : v ∈ (sep ∪ E_v) ∪ elimC := hS hvS
    have hv_assoc : v ∈ sep ∪ (E_v ∪ elimC) := by simp at hv_all ⊢; tauto
    by_cases hv_sep : v ∈ sep
    · have hv_bag : v ∈ sep ∪ E_v := Finset.mem_union_left E_v hv_sep
      simp [y, yC, w, projBag, splitBagAssign, hv_assoc, hv_sep]
    · by_cases hv_E : v ∈ E_v
      · have hv_bag : v ∈ sep ∪ E_v := Finset.mem_union_right sep hv_E
        have hv_EC : v ∈ E_v ∪ elimC := Finset.mem_union_left elimC hv_E
        simp [y, yC, w, projBag, splitBagAssign, hv_assoc, hv_sep, hv_E]
      · have hv_C : v ∈ elimC := by simp [hv_sep, hv_E] at hv_all; exact hv_all
        have hv_bag : v ∉ sep ∪ E_v := by simp [hv_sep, hv_E]
        have hv_EC : v ∈ E_v ∪ elimC := Finset.mem_union_right E_v hv_C
        simp [y, yC, w, projBag, splitBagAssign, hv_assoc, hv_sep, hv_E]
  congr 1
  · refine Finset.prod_congr rfl fun j hj ↦ ?_
    have hsub_all : scope j ⊆ (sep ∪ E_v) ∪ elimC :=
      Finset.Subset.trans (hscope j hj) Finset.subset_union_left
    rw [hagree hsub_all, projBag_split_left hD child.disjoint_sep_elim (hscope j hj)]
  · refine Finset.prod_congr rfl fun j hj ↦ ?_
    rw [hagree (child.scope_subset j hj)]

/-- Single-step algebraic factorization of `trueSubtreeMarginal` at a `joinElim2` node:
`W_v(x) = ∑_{z ∈ D^{E_v}} (∏_{j ∈ ownFactors} factorVal_j(w)) * W_L(w|_{sepL}) * W_R(w|_{sepR})`. -/
private theorem trueSubtreeMarginal_join2_eq {n D m : ℕ} (hD : 1 ≤ D)
    {scope : Fin m → Finset (Fin n)}
    {sep E_v sepL elimL sepR elimR : Finset (Fin n)}
    {factorsL factorsR : Finset (Fin m)}
    (hdisj_sep_E : Disjoint sep E_v)
    (hsubL : sepL ⊆ sep ∪ E_v)
    (hsubR : sepR ⊆ sep ∪ E_v)
    (hdisj_elimLR : Disjoint elimL elimR)
    (hdisj_bag_elimL : Disjoint (sep ∪ E_v) elimL)
    (hdisj_bag_elimR : Disjoint (sep ∪ E_v) elimR)
    (ownFactors : Finset (Fin m))
    (hdisj_ownL : Disjoint ownFactors factorsL)
    (hdisj_ownR : Disjoint ownFactors factorsR)
    (hdisj_LR : Disjoint factorsL factorsR)
    (hscope : ∀ j ∈ ownFactors, scope j ⊆ sep ∪ E_v)
    (η : ℝ) (hη : 0 < η)
    (left : FactorElimTree scope sepL elimL factorsL)
    (right : FactorElimTree scope sepR elimR factorsR)
    (cfg : FactorConfig n D m scope) (x_sep : BagAssign n D sep) :
    (FactorElimTree.joinElim2 hdisj_sep_E hsubL hsubR hdisj_elimLR hdisj_bag_elimL hdisj_bag_elimR
        ownFactors hdisj_ownL hdisj_ownR hdisj_LR hscope η hη left right).trueSubtreeMarginal
        hD cfg x_sep =
      ∑ z : BagAssign n D E_v,
        let w := (splitBagAssign hdisj_sep_E).symm (x_sep, z)
        (∏ j ∈ ownFactors, cfg.factorVal j (projBag hD (scope j) w)) *
          left.trueSubtreeMarginal hD cfg (projBag hD sepL w) *
          right.trueSubtreeMarginal hD cfg (projBag hD sepR w) := by
  have hdisj_E_LR : Disjoint E_v (elimL ∪ elimR) :=
    Finset.disjoint_union_right.mpr
      ⟨Finset.disjoint_of_subset_left Finset.subset_union_right hdisj_bag_elimL,
       Finset.disjoint_of_subset_left Finset.subset_union_right hdisj_bag_elimR⟩
  have hdisj_own_LR : Disjoint ownFactors (factorsL ∪ factorsR) :=
    Finset.disjoint_union_right.mpr ⟨hdisj_ownL, hdisj_ownR⟩
  unfold FactorElimTree.trueSubtreeMarginal
  rw [← (splitBagAssign (n := n) (D := D) hdisj_E_LR).symm.sum_comp, Fintype.sum_prod_type]
  refine Finset.sum_congr rfl fun z _ ↦ ?_
  rw [← (splitBagAssign (n := n) (D := D) hdisj_elimLR).symm.sum_comp, Fintype.sum_prod_type]
  set w := (splitBagAssign hdisj_sep_E).symm (x_sep, z)
  dsimp only
  rw [mul_assoc, Finset.sum_mul_sum]
  simp_rw [Finset.mul_sum]
  refine Finset.sum_congr rfl fun xL _ ↦ ?_
  refine Finset.sum_congr rfl fun xR _ ↦ ?_
  rw [Finset.prod_union hdisj_own_LR, Finset.prod_union hdisj_LR, ← mul_assoc]
  set y := (splitBagAssign
    (FactorElimTree.joinElim2 hdisj_sep_E hsubL hsubR hdisj_elimLR hdisj_bag_elimL hdisj_bag_elimR
      ownFactors hdisj_ownL hdisj_ownR hdisj_LR hscope η hη left right).disjoint_sep_elim).symm
    (x_sep, (splitBagAssign hdisj_E_LR).symm (z, (splitBagAssign hdisj_elimLR).symm (xL, xR)))
  have hown_proj : ∀ j ∈ ownFactors, projBag hD (scope j) y = projBag hD (scope j) w := by
    intro j hj
    ext ⟨v, hv⟩
    have hv_bag : v ∈ sep ∪ E_v := hscope j hj hv
    have hv_all : v ∈ sep ∪ (E_v ∪ (elimL ∪ elimR)) := by simp at hv_bag ⊢; tauto
    by_cases hv_sep : v ∈ sep
    · simp [y, w, projBag, splitBagAssign, hv_bag, hv_all, hv_sep]
    · have hv_E : v ∈ E_v := (Finset.mem_union.mp hv_bag).resolve_left hv_sep
      have hv_ELR : v ∈ E_v ∪ (elimL ∪ elimR) := Finset.mem_union_left _ hv_E
      simp [y, w, projBag, splitBagAssign, hv_bag, hv_all, hv_sep, hv_E]
  have hL_proj : ∀ j ∈ factorsL,
      projBag hD (scope j) y =
        projBag hD (scope j)
          ((splitBagAssign left.disjoint_sep_elim).symm (projBag hD sepL w, xL)) := by
    intro j hj
    ext ⟨v, hv⟩
    have hv_L : v ∈ sepL ∪ elimL := left.scope_subset j hj hv
    by_cases hv_sepL : v ∈ sepL
    · have hv_bag : v ∈ sep ∪ E_v := hsubL hv_sepL
      have hv_all : v ∈ sep ∪ (E_v ∪ (elimL ∪ elimR)) := by simp at hv_bag ⊢; tauto
      by_cases hv_sep : v ∈ sep
      · simp [y, w, projBag, splitBagAssign, hv_L, hv_sepL, hv_bag, hv_all, hv_sep]
      · have hv_E : v ∈ E_v := (Finset.mem_union.mp hv_bag).resolve_left hv_sep
        have hv_ELR : v ∈ E_v ∪ (elimL ∪ elimR) := Finset.mem_union_left _ hv_E
        simp [y, w, projBag, splitBagAssign, hv_L, hv_sepL, hv_bag, hv_all, hv_sep, hv_E]
    · have hv_eL : v ∈ elimL := (Finset.mem_union.mp hv_L).resolve_left hv_sepL
      have hv_not_bag : v ∉ sep ∪ E_v := Finset.disjoint_left.mp hdisj_bag_elimL.symm hv_eL
      have hv_not_sep : v ∉ sep := fun h ↦ hv_not_bag (Finset.mem_union_left _ h)
      have hv_not_E : v ∉ E_v := fun h ↦ hv_not_bag (Finset.mem_union_right _ h)
      have hv_LR : v ∈ elimL ∪ elimR := Finset.mem_union_left _ hv_eL
      have hv_ELR : v ∈ E_v ∪ (elimL ∪ elimR) := Finset.mem_union_right _ hv_LR
      have hv_all : v ∈ sep ∪ (E_v ∪ (elimL ∪ elimR)) := Finset.mem_union_right _ hv_ELR
      simp [y, w, projBag, splitBagAssign, hv_L, hv_sepL, hv_eL, hv_not_sep, hv_not_E, hv_all]
  have hR_proj : ∀ j ∈ factorsR,
      projBag hD (scope j) y =
        projBag hD (scope j)
          ((splitBagAssign right.disjoint_sep_elim).symm (projBag hD sepR w, xR)) := by
    intro j hj
    ext ⟨v, hv⟩
    have hv_R : v ∈ sepR ∪ elimR := right.scope_subset j hj hv
    by_cases hv_sepR : v ∈ sepR
    · have hv_bag : v ∈ sep ∪ E_v := hsubR hv_sepR
      have hv_all : v ∈ sep ∪ (E_v ∪ (elimL ∪ elimR)) := by simp at hv_bag ⊢; tauto
      by_cases hv_sep : v ∈ sep
      · simp [y, w, projBag, splitBagAssign, hv_R, hv_sepR, hv_bag, hv_all, hv_sep]
      · have hv_E : v ∈ E_v := (Finset.mem_union.mp hv_bag).resolve_left hv_sep
        have hv_ELR : v ∈ E_v ∪ (elimL ∪ elimR) := Finset.mem_union_left _ hv_E
        simp [y, w, projBag, splitBagAssign, hv_R, hv_sepR, hv_bag, hv_all, hv_sep, hv_E]
    · have hv_eR : v ∈ elimR := (Finset.mem_union.mp hv_R).resolve_left hv_sepR
      have hv_not_bag : v ∉ sep ∪ E_v := Finset.disjoint_left.mp hdisj_bag_elimR.symm hv_eR
      have hv_not_sep : v ∉ sep := fun h ↦ hv_not_bag (Finset.mem_union_left _ h)
      have hv_not_E : v ∉ E_v := fun h ↦ hv_not_bag (Finset.mem_union_right _ h)
      have hv_not_eL : v ∉ elimL := Finset.disjoint_left.mp hdisj_elimLR.symm hv_eR
      have hv_LR : v ∈ elimL ∪ elimR := Finset.mem_union_right _ hv_eR
      have hv_ELR : v ∈ E_v ∪ (elimL ∪ elimR) := Finset.mem_union_right _ hv_LR
      have hv_all : v ∈ sep ∪ (E_v ∪ (elimL ∪ elimR)) := Finset.mem_union_right _ hv_ELR
      simp [y, w, projBag, splitBagAssign, hv_R, hv_sepR, hv_not_sep, hv_not_E,
        hv_not_eL, hv_all]
  have hown : (∏ j ∈ ownFactors, cfg.factorVal j (projBag hD (scope j) y)) =
      ∏ j ∈ ownFactors, cfg.factorVal j (projBag hD (scope j) w) :=
    Finset.prod_congr rfl fun j hj ↦ by rw [hown_proj j hj]
  have hleft : (∏ j ∈ factorsL, cfg.factorVal j (projBag hD (scope j) y)) =
      ∏ j ∈ factorsL, cfg.factorVal j (projBag hD (scope j)
        ((splitBagAssign left.disjoint_sep_elim).symm (projBag hD sepL w, xL))) :=
    Finset.prod_congr rfl fun j hj ↦ by rw [hL_proj j hj]
  have hright : (∏ j ∈ factorsR, cfg.factorVal j (projBag hD (scope j) y)) =
      ∏ j ∈ factorsR, cfg.factorVal j (projBag hD (scope j)
        ((splitBagAssign right.disjoint_sep_elim).symm (projBag hD sepR w, xR))) :=
    Finset.prod_congr rfl fun j hj ↦ by rw [hR_proj j hj]
  rw [hown, hleft, hright]
  ring

/-- Core Inductive Soundness of Variable Elimination:
1. `x ∈ E.activeSep hD cfg ↔ 0 < E.trueSubtreeMarginal hD cfg x` (zero omitted valid branches);
2. For nonempty `E.activeSep hD cfg` and every `x ∈ E.activeSep hD cfg`,
   `Real.exp ((E.toContractionTree hD cfg hS).evalExact x) = E.trueSubtreeMarginal hD cfg x`. -/
theorem FactorElimTree.activeSep_and_evalExact_eq_trueSubtreeMarginal
    {n D m : ℕ} (hD : 1 ≤ D) {scope : Fin m → Finset (Fin n)}
    {sep elimVars : Finset (Fin n)} {subFactors : Finset (Fin m)}
    (E : FactorElimTree scope sep elimVars subFactors)
    (cfg : FactorConfig n D m scope) :
    (∀ x : BagAssign n D sep, x ∈ E.activeSep hD cfg ↔ 0 < E.trueSubtreeMarginal hD cfg x) ∧
    (∀ (hS : (E.activeSep hD cfg).Nonempty), ∀ x ∈ E.activeSep hD cfg,
      Real.exp ((E.toContractionTree hD cfg hS).evalExact x) = E.trueSubtreeMarginal hD cfg x) := by
  classical
  induction E with
  | leaf sep ownFactors hscope =>
    have hempty_unique : Fintype.card (BagAssign n D ∅) = 1 := by simp [BagAssign]
    have hval : ∀ x : BagAssign n D sep,
        (FactorElimTree.leaf sep ownFactors hscope).trueSubtreeMarginal hD cfg x =
          if bagOwnActive hD cfg ownFactors x then Real.exp (bagOwnLogPot hD cfg ownFactors x)
          else 0 := by
      intro x
      unfold FactorElimTree.trueSubtreeMarginal
      let e0 : BagAssign n D ∅ := fun i ↦ Finset.notMem_empty i.1 i.2 |>.elim
      have huniv : (Finset.univ : Finset (BagAssign n D ∅)) = {e0} := by
        symm
        apply Finset.eq_of_subset_of_card_le (Finset.subset_univ _)
        rw [Finset.card_univ, hempty_unique, Finset.card_singleton]
      rw [huniv, Finset.sum_singleton]
      have hproj : ∀ j ∈ ownFactors,
          projBag hD (scope j)
            ((splitBagAssign (Finset.disjoint_empty_right sep)).symm (x, e0)) =
          projBag hD (scope j) x :=
        fun j hj ↦ projBag_split_left hD (Finset.disjoint_empty_right sep) (hscope j hj) x e0
      have hcongr :
          (∏ j ∈ ownFactors,
            cfg.factorVal j (projBag hD (scope j)
              ((splitBagAssign (Finset.disjoint_empty_right sep)).symm (x, e0)))) =
          ∏ j ∈ ownFactors, cfg.factorVal j (projBag hD (scope j) x) :=
        Finset.prod_congr rfl fun j hj ↦ by rw [hproj j hj]
      rw [hcongr, prod_ownFactors_eq_ite_exp hD cfg ownFactors x]
    refine ⟨?_, ?_⟩
    · intro x
      rw [hval x]
      simp only [FactorElimTree.activeSep, Finset.mem_filter, Finset.mem_univ, true_and]
      by_cases hact : bagOwnActive hD cfg ownFactors x
      · simp [hact, Real.exp_pos]
      · simp [hact]
    · intro hS x hx
      rw [hval x]
      have hact : bagOwnActive hD cfg ownFactors x := (Finset.mem_filter.mp hx).2
      simp [FactorElimTree.toContractionTree, ContractionTree.evalExact, hact]
  | @elim1 sep E_v elimC factorsC hdisj_sep_E hdisj_bag_elimC ownFactors hdisj_fac hscope η hη child ih =>
    rcases ih with ⟨ih_supp, ih_eval⟩
    let S_c := child.activeSep hD cfg
    let B := elim1ActiveFiber hD hdisj_sep_E cfg ownFactors S_c
    have hterm_pos_iff : ∀ (x : BagAssign n D sep) (z : BagAssign n D _),
        let w := (splitBagAssign hdisj_sep_E).symm (x, z)
        0 < (∏ j ∈ ownFactors, cfg.factorVal j (projBag hD (scope j) w)) *
              child.trueSubtreeMarginal hD cfg w ↔
          z ∈ B x := by
      intro x z
      set w := (splitBagAssign hdisj_sep_E).symm (x, z)
      dsimp only
      rw [prod_ownFactors_eq_ite_exp hD cfg ownFactors w]
      simp only [B, elim1ActiveFiber, Finset.mem_filter, Finset.mem_univ, true_and]
      by_cases hact : bagOwnActive hD cfg ownFactors w
      · rw [ite_eq_left hact, mul_pos_iff_of_pos_left (Real.exp_pos _), ← ih_supp w]
        exact ⟨fun hw ↦ ⟨hact, hw⟩, fun ⟨_, hw⟩ ↦ hw⟩
      · rw [ite_eq_right hact, zero_mul]
        exact ⟨fun h ↦ absurd h (lt_irrefl 0), fun ⟨ha, _⟩ ↦ absurd ha hact⟩
    have hterm_nn : ∀ (x : BagAssign n D sep) (z : BagAssign n D _),
        let w := (splitBagAssign hdisj_sep_E).symm (x, z)
        0 ≤ (∏ j ∈ ownFactors, cfg.factorVal j (projBag hD (scope j) w)) *
              child.trueSubtreeMarginal hD cfg w := fun x z ↦
      mul_nonneg (Finset.prod_nonneg fun j _ ↦ cfg.factorVal_nonneg j _)
        (child.trueSubtreeMarginal_nonneg hD cfg _)
    refine ⟨?_, ?_⟩
    · intro x
      rw [trueSubtreeMarginal_elim1_eq hD hdisj_sep_E hdisj_bag_elimC ownFactors hdisj_fac
        hscope η hη child cfg x]
      simp only [FactorElimTree.activeSep, Finset.mem_filter, Finset.mem_univ, true_and]
      change (B x).Nonempty ↔ _
      constructor
      · rintro ⟨z₀, hz₀⟩
        exact lt_of_lt_of_le ((hterm_pos_iff x z₀).mpr hz₀)
          (Finset.single_le_sum (fun z _ ↦ hterm_nn x z) (Finset.mem_univ z₀))
      · intro hpos
        by_contra hemp
        rw [Finset.not_nonempty_iff_eq_empty] at hemp
        have hzero : (∑ z, (∏ j ∈ ownFactors,
            cfg.factorVal j (projBag hD (scope j) ((splitBagAssign hdisj_sep_E).symm (x, z)))) *
            child.trueSubtreeMarginal hD cfg ((splitBagAssign hdisj_sep_E).symm (x, z))) = 0 := by
          refine Finset.sum_eq_zero fun z _ ↦ ?_
          have hz_not : z ∉ B x := by rw [hemp]; exact Finset.notMem_empty z
          have hnot_pos := mt (hterm_pos_iff x z).mp hz_not
          exact le_antisymm (not_lt.mp hnot_pos) (hterm_nn x z)
        linarith
    · intro hS x hx
      rw [trueSubtreeMarginal_elim1_eq hD hdisj_sep_E hdisj_bag_elimC ownFactors hdisj_fac
        hscope η hη child cfg x]
      have hBx : (B x).Nonempty := (Finset.mem_filter.mp hx).2
      have hSc_ne : S_c.Nonempty := by
        rcases hBx with ⟨z₀, hz₀⟩
        exact ⟨_, (Finset.mem_filter.mp hz₀).2.2⟩
      have hsum_restrict :
          (∑ z : BagAssign n D _,
            (∏ j ∈ ownFactors,
              cfg.factorVal j (projBag hD (scope j) ((splitBagAssign hdisj_sep_E).symm (x, z)))) *
              child.trueSubtreeMarginal hD cfg ((splitBagAssign hdisj_sep_E).symm (x, z))) =
          ∑ z ∈ B x,
            Real.exp (bagOwnLogPot hD cfg ownFactors ((splitBagAssign hdisj_sep_E).symm (x, z)) +
              (child.toContractionTree hD cfg hSc_ne).evalExact
                ((splitBagAssign hdisj_sep_E).symm (x, z))) := by
        rw [← Finset.sum_subset (Finset.subset_univ (B x))]
        · refine Finset.sum_congr rfl fun z hz ↦ ?_
          rcases (Finset.mem_filter.mp hz).2 with ⟨hact, hwC⟩
          rw [prod_ownFactors_eq_ite_exp hD cfg ownFactors _, ite_eq_left hact, Real.exp_add,
            ih_eval hSc_ne _ hwC]
        · intro z _ hz_not
          have hnot_pos := mt (hterm_pos_iff x z).mp hz_not
          exact le_antisymm (not_lt.mp hnot_pos) (hterm_nn x z)
      rw [hsum_restrict]
      rcases hBx with ⟨z₀, hz₀⟩
      have hpos_exp : 0 < ∑ z ∈ B x,
          Real.exp (bagOwnLogPot hD cfg ownFactors ((splitBagAssign hdisj_sep_E).symm (x, z)) +
            (child.toContractionTree hD cfg hSc_ne).evalExact
              ((splitBagAssign hdisj_sep_E).symm (x, z)) + 0) :=
        lt_of_lt_of_le (Real.exp_pos _)
          (Finset.single_le_sum (fun _ _ ↦ le_of_lt (Real.exp_pos _)) hz₀)
      simp only [FactorElimTree.toContractionTree, ContractionTree.evalExact, lseMarginal]
      rw [Real.exp_log hpos_exp]
      refine Finset.sum_congr rfl fun z _ ↦ by rw [add_zero]
  | @joinElim2 sep E_v sepL elimL sepR elimR factorsL factorsR
      hdisj_sep_E hsubL hsubR hdisj_elimLR hdisj_bag_elimL hdisj_bag_elimR
      ownFactors hdisj_ownL hdisj_ownR hdisj_LR hscope η hη left right ihL ihR =>
    rcases ihL with ⟨ihL_supp, ihL_eval⟩
    rcases ihR with ⟨ihR_supp, ihR_eval⟩
    let S_L := left.activeSep hD cfg
    let S_R := right.activeSep hD cfg
    let B := join2ActiveFiber hD hdisj_sep_E cfg ownFactors S_L S_R
    have hterm_pos_iff : ∀ (x : BagAssign n D sep) (z : BagAssign n D _),
        let w := (splitBagAssign hdisj_sep_E).symm (x, z)
        0 < (∏ j ∈ ownFactors, cfg.factorVal j (projBag hD (scope j) w)) *
              left.trueSubtreeMarginal hD cfg (projBag hD _ w) *
              right.trueSubtreeMarginal hD cfg (projBag hD _ w) ↔
          z ∈ B x := by
      intro x z
      set w := (splitBagAssign hdisj_sep_E).symm (x, z)
      dsimp only
      rw [prod_ownFactors_eq_ite_exp hD cfg ownFactors w]
      simp only [B, join2ActiveFiber, Finset.mem_filter, Finset.mem_univ, true_and]
      by_cases hact : bagOwnActive hD cfg ownFactors w
      · rw [ite_eq_left hact, mul_assoc, mul_pos_iff_of_pos_left (Real.exp_pos _)]
        have hL_nn := left.trueSubtreeMarginal_nonneg hD cfg (projBag hD _ w)
        have hR_nn := right.trueSubtreeMarginal_nonneg hD cfg (projBag hD _ w)
        constructor
        · intro hmul
          have hLp : 0 < left.trueSubtreeMarginal hD cfg (projBag hD _ w) := by
            by_contra h0
            have hz0 : left.trueSubtreeMarginal hD cfg (projBag hD _ w) = 0 :=
              le_antisymm (not_lt.mp h0) hL_nn
            rw [hz0, zero_mul] at hmul
            exact lt_irrefl 0 hmul
          have hRp : 0 < right.trueSubtreeMarginal hD cfg (projBag hD _ w) := by
            by_contra h0
            have hz0 : right.trueSubtreeMarginal hD cfg (projBag hD _ w) = 0 :=
              le_antisymm (not_lt.mp h0) hR_nn
            rw [hz0, mul_zero] at hmul
            exact lt_irrefl 0 hmul
          exact ⟨hact, (ihL_supp _).mpr hLp, (ihR_supp _).mpr hRp⟩
        · rintro ⟨_, hwL, hwR⟩
          exact mul_pos ((ihL_supp _).mp hwL) ((ihR_supp _).mp hwR)
      · rw [ite_eq_right hact, zero_mul, zero_mul]
        exact ⟨fun h ↦ absurd h (lt_irrefl 0), fun ⟨ha, _, _⟩ ↦ absurd ha hact⟩
    have hterm_nn : ∀ (x : BagAssign n D sep) (z : BagAssign n D _),
        let w := (splitBagAssign hdisj_sep_E).symm (x, z)
        0 ≤ (∏ j ∈ ownFactors, cfg.factorVal j (projBag hD (scope j) w)) *
              left.trueSubtreeMarginal hD cfg (projBag hD _ w) *
              right.trueSubtreeMarginal hD cfg (projBag hD _ w) := fun x z ↦
      mul_nonneg
        (mul_nonneg (Finset.prod_nonneg fun j _ ↦ cfg.factorVal_nonneg j _)
          (left.trueSubtreeMarginal_nonneg hD cfg _))
        (right.trueSubtreeMarginal_nonneg hD cfg _)
    refine ⟨?_, ?_⟩
    · intro x
      rw [trueSubtreeMarginal_join2_eq hD hdisj_sep_E hsubL hsubR hdisj_elimLR
        hdisj_bag_elimL hdisj_bag_elimR ownFactors hdisj_ownL hdisj_ownR hdisj_LR
        hscope η hη left right cfg x]
      simp only [FactorElimTree.activeSep, Finset.mem_filter, Finset.mem_univ, true_and]
      change (B x).Nonempty ↔ _
      constructor
      · rintro ⟨z₀, hz₀⟩
        exact lt_of_lt_of_le ((hterm_pos_iff x z₀).mpr hz₀)
          (Finset.single_le_sum (fun z _ ↦ hterm_nn x z) (Finset.mem_univ z₀))
      · intro hpos
        by_contra hemp
        rw [Finset.not_nonempty_iff_eq_empty] at hemp
        have hzero : (∑ z,
            (∏ j ∈ ownFactors,
              cfg.factorVal j (projBag hD (scope j) ((splitBagAssign hdisj_sep_E).symm (x, z)))) *
              left.trueSubtreeMarginal hD cfg
                (projBag hD _ ((splitBagAssign hdisj_sep_E).symm (x, z))) *
              right.trueSubtreeMarginal hD cfg
                (projBag hD _ ((splitBagAssign hdisj_sep_E).symm (x, z)))) = 0 := by
          refine Finset.sum_eq_zero fun z _ ↦ ?_
          have hz_not : z ∉ B x := by rw [hemp]; exact Finset.notMem_empty z
          have hnot_pos := mt (hterm_pos_iff x z).mp hz_not
          exact le_antisymm (not_lt.mp hnot_pos) (hterm_nn x z)
        linarith
    · intro hS x hx
      rw [trueSubtreeMarginal_join2_eq hD hdisj_sep_E hsubL hsubR hdisj_elimLR
        hdisj_bag_elimL hdisj_bag_elimR ownFactors hdisj_ownL hdisj_ownR hdisj_LR
        hscope η hη left right cfg x]
      have hBx : (B x).Nonempty := (Finset.mem_filter.mp hx).2
      have hSL_ne : S_L.Nonempty := by
        rcases hBx with ⟨z₀, hz₀⟩
        exact ⟨_, (Finset.mem_filter.mp hz₀).2.2.1⟩
      have hSR_ne : S_R.Nonempty := by
        rcases hBx with ⟨z₀, hz₀⟩
        exact ⟨_, (Finset.mem_filter.mp hz₀).2.2.2⟩
      have hsum_restrict :
          (∑ z : BagAssign n D _,
            (∏ j ∈ ownFactors,
              cfg.factorVal j (projBag hD (scope j) ((splitBagAssign hdisj_sep_E).symm (x, z)))) *
              left.trueSubtreeMarginal hD cfg
                (projBag hD _ ((splitBagAssign hdisj_sep_E).symm (x, z))) *
              right.trueSubtreeMarginal hD cfg
                (projBag hD _ ((splitBagAssign hdisj_sep_E).symm (x, z)))) =
          ∑ z ∈ B x,
            Real.exp (bagOwnLogPot hD cfg ownFactors ((splitBagAssign hdisj_sep_E).symm (x, z)) +
              (left.toContractionTree hD cfg hSL_ne).evalExact
                (projBag hD _ ((splitBagAssign hdisj_sep_E).symm (x, z))) +
              (right.toContractionTree hD cfg hSR_ne).evalExact
                (projBag hD _ ((splitBagAssign hdisj_sep_E).symm (x, z)))) := by
        rw [← Finset.sum_subset (Finset.subset_univ (B x))]
        · refine Finset.sum_congr rfl fun z hz ↦ ?_
          rcases (Finset.mem_filter.mp hz).2 with ⟨hact, hwL, hwR⟩
          rw [prod_ownFactors_eq_ite_exp hD cfg ownFactors _, ite_eq_left hact,
            Real.exp_add, Real.exp_add, ihL_eval hSL_ne _ hwL, ihR_eval hSR_ne _ hwR]
        · intro z _ hz_not
          have hnot_pos := mt (hterm_pos_iff x z).mp hz_not
          exact le_antisymm (not_lt.mp hnot_pos) (hterm_nn x z)
      rw [hsum_restrict]
      rcases hBx with ⟨z₀, hz₀⟩
      have hpos_exp : 0 < ∑ z ∈ B x,
          Real.exp (bagOwnLogPot hD cfg ownFactors ((splitBagAssign hdisj_sep_E).symm (x, z)) +
            (left.toContractionTree hD cfg hSL_ne).evalExact
              (projBag hD _ ((splitBagAssign hdisj_sep_E).symm (x, z))) +
            (right.toContractionTree hD cfg hSR_ne).evalExact
              (projBag hD _ ((splitBagAssign hdisj_sep_E).symm (x, z)))) :=
        lt_of_lt_of_le (Real.exp_pos _)
          (Finset.single_le_sum (fun _ _ ↦ le_of_lt (Real.exp_pos _)) hz₀)
      simp only [FactorElimTree.toContractionTree, ContractionTree.evalExact, lseMarginal]
      exact Real.exp_log hpos_exp

/-- At a complete root elimination tree (`rootSep ∪ rootElim = Finset.univ`,
`rootFactors = Finset.univ`), `E.trueSubtreeMarginal` equals the exact global marginal sum of
`factorUnnormWeight` over `{x : Fin n → Fin D | x|_{rootSep} = r}`. -/
theorem FactorElimTree.root_trueSubtreeMarginal_eq_global_marginal
    {n D m : ℕ} (hD : 1 ≤ D) {scope : Fin m → Finset (Fin n)}
    {rootSep rootElim : Finset (Fin n)} {rootFactors : Finset (Fin m)}
    (E : FactorElimTree scope rootSep rootElim rootFactors)
    (huniv_vars : rootSep ∪ rootElim = Finset.univ)
    (huniv_facs : rootFactors = Finset.univ)
    (cfg : FactorConfig n D m scope) (r : BagAssign n D rootSep) :
    E.trueSubtreeMarginal hD cfg r =
      ∑ x ∈ Finset.univ.filter (fun x : VarAssign n D ↦ restrictGlobalToBag rootSep x = r),
        factorUnnormWeight (fun j ↦ restrictGlobalToBag (scope j))
          cfg.globalKStat cfg.z cfg.ℓ x := by
  classical
  unfold FactorElimTree.trueSubtreeMarginal
  subst huniv_facs
  let eqv := globalSplitEquiv (D := D) E.disjoint_sep_elim huniv_vars
  rw [Finset.sum_filter, ← eqv.symm.sum_comp, Fintype.sum_prod_type]
  have hcollapse : ∀ (r' : BagAssign n D rootSep) (x_elim : BagAssign n D rootElim),
      restrictGlobalToBag rootSep (eqv.symm (r', x_elim)) = r' := by
    intro r' x_elim
    exact congrArg Prod.fst (eqv.right_inv (r', x_elim))
  simp_rw [hcollapse]
  rw [Finset.sum_comm]
  refine Finset.sum_congr rfl fun x_elim _ ↦ ?_
  have hsingle :
      (∑ r' : BagAssign n D rootSep,
        if r' = r then
          factorUnnormWeight (fun j ↦ restrictGlobalToBag (scope j)) cfg.globalKStat cfg.z cfg.ℓ
            (eqv.symm (r', x_elim))
        else 0) =
      factorUnnormWeight (fun j ↦ restrictGlobalToBag (scope j)) cfg.globalKStat cfg.z cfg.ℓ
        (eqv.symm (r, x_elim)) := by
    simp
  rw [hsingle, ← cfg.prod_factorVal_eq_factorUnnormWeight]
  refine Finset.prod_congr rfl fun j _ ↦ ?_
  rw [restrictGlobalToBag_globalSplitEquiv_symm hD E.disjoint_sep_elim huniv_vars (scope j)]

/-- **Derived `hexact_tree` Theorem (Astra P1 #4 / #7)**:
For any complete well-formed `FactorElimTree` (`rootSep ∪ rootElim = Finset.univ`,
`rootFactors = Finset.univ`) and nonempty global active support:
1. The tree's root active support `E.activeSep hD cfg` equals the exact projected active support
   `(activeSupportFinset ...).image (restrictGlobalToBag rootSep)`;
2. Softmax of the unrounded tree evaluation `(E.toContractionTree ...).evalExact` **equals the
   exact marginal pushforward of `factorPosterior`**, deriving `hexact_tree` constructively! -/
theorem FactorElimTree.derived_hexact_tree
    {n D m : ℕ} (hD : 1 ≤ D) {scope : Fin m → Finset (Fin n)}
    {rootSep rootElim : Finset (Fin n)} {rootFactors : Finset (Fin m)}
    (E : FactorElimTree scope rootSep rootElim rootFactors)
    (huniv_vars : rootSep ∪ rootElim = Finset.univ)
    (huniv_facs : rootFactors = Finset.univ)
    (cfg : FactorConfig n D m scope)
    (hne : (activeSupportFinset (fun j ↦ restrictGlobalToBag (scope j))
      cfg.globalKStat cfg.z).Nonempty) :
    let proj := fun j ↦ restrictGlobalToBag (scope j)
    let S_glob := activeSupportFinset proj cfg.globalKStat cfg.z
    let π := restrictGlobalToBag (D := D) rootSep
    ∃ (_ : E.activeSep hD cfg = S_glob.image π)
      (hS_root : (E.activeSep hD cfg).Nonempty),
      ∀ r : BagAssign n D rootSep,
        pushforwardDist π (factorPosterior proj cfg.globalKStat cfg.z cfg.ℓ) r =
          softmaxOn (E.activeSep hD cfg) (E.toContractionTree hD cfg hS_root).evalExact r := by
  classical
  intro proj S_glob π
  rcases E.activeSep_and_evalExact_eq_trueSubtreeMarginal hD cfg with ⟨hact_iff, heval_exp⟩
  have hsupp_eq : E.activeSep hD cfg = S_glob.image π := by
    ext r
    rw [hact_iff r, E.root_trueSubtreeMarginal_eq_global_marginal hD huniv_vars huniv_facs cfg r,
      Finset.mem_image]
    constructor
    · intro hpos
      by_contra hno
      push Not at hno
      have hzero :
          (∑ x ∈ Finset.univ.filter (fun x : VarAssign n D ↦ π x = r),
            factorUnnormWeight proj cfg.globalKStat cfg.z cfg.ℓ x) = 0 := by
        refine Finset.sum_eq_zero fun x hx ↦ ?_
        have hπ : π x = r := (Finset.mem_filter.mp hx).2
        have hx_not : x ∉ S_glob := fun hxS ↦ hno x hxS hπ
        exact factorUnnormWeight_eq_zero_of_not_mem proj cfg.globalKStat_nonneg cfg.z cfg.ℓ hx_not
      linarith
    · rintro ⟨x₀, hx₀, rfl⟩
      have hx₀_pos : 0 < factorUnnormWeight proj cfg.globalKStat cfg.z cfg.ℓ x₀ :=
        (factorUnnormWeight_pos_iff proj cfg.globalKStat_nonneg cfg.z cfg.ℓ x₀).mpr
          ((mem_activeSupportFinset_iff proj cfg.globalKStat cfg.z x₀).mp hx₀)
      exact lt_of_lt_of_le hx₀_pos
        (Finset.single_le_sum
          (fun x _ ↦ factorUnnormWeight_nonneg proj cfg.globalKStat_nonneg cfg.z cfg.ℓ x)
          (Finset.mem_filter.mpr ⟨Finset.mem_univ x₀, rfl⟩))
  have hS_root : (E.activeSep hD cfg).Nonempty := by
    rw [hsupp_eq]
    exact hne.image π
  refine ⟨hsupp_eq, hS_root, fun r ↦ ?_⟩
  let W := factorUnnormWeight proj cfg.globalKStat cfg.z cfg.ℓ
  let Z_tot := ∑ x : VarAssign n D, W x
  have hZ_pos : 0 < Z_tot := factorPartition_pos proj cfg.globalKStat_nonneg cfg.z cfg.ℓ hne
  have hsum_root :
      (∑ r' ∈ E.activeSep hD cfg, Real.exp ((E.toContractionTree hD cfg hS_root).evalExact r')) =
        Z_tot := by
    have hcongr :
        (∑ r' ∈ E.activeSep hD cfg, Real.exp ((E.toContractionTree hD cfg hS_root).evalExact r')) =
        ∑ r' ∈ E.activeSep hD cfg,
          ∑ x ∈ Finset.univ.filter (fun x : VarAssign n D ↦ π x = r'), W x := by
      refine Finset.sum_congr rfl fun r' hr' ↦ ?_
      rw [heval_exp hS_root r' hr',
        E.root_trueSubtreeMarginal_eq_global_marginal hD huniv_vars huniv_facs cfg r']
    rw [hcongr]
    have hfull :
        (∑ r' ∈ E.activeSep hD cfg,
          ∑ x ∈ Finset.univ.filter (fun x : VarAssign n D ↦ π x = r'), W x) =
        ∑ r' : BagAssign n D rootSep,
          ∑ x ∈ Finset.univ.filter (fun x : VarAssign n D ↦ π x = r'), W x := by
      refine Finset.sum_subset (Finset.subset_univ _) fun r' _ hr'_not ↦ ?_
      have hle0 : E.trueSubtreeMarginal hD cfg r' ≤ 0 := by
        by_contra hgt
        exact hr'_not ((hact_iff r').mpr (lt_of_not_ge hgt))
      have heq0 := le_antisymm hle0 (E.trueSubtreeMarginal_nonneg hD cfg r')
      rwa [E.root_trueSubtreeMarginal_eq_global_marginal hD huniv_vars huniv_facs cfg r'] at heq0
    rw [hfull]
    simp_rw [Finset.sum_filter]
    rw [Finset.sum_comm]
    refine Finset.sum_congr rfl fun x _ ↦ by simp
  unfold pushforwardDist factorPosterior softmaxOn
  rw [hsum_root]
  by_cases hr : r ∈ E.activeSep hD cfg
  · rw [ite_eq_left hr, heval_exp hS_root r hr,
      E.root_trueSubtreeMarginal_eq_global_marginal hD huniv_vars huniv_facs cfg r]
    simp_rw [div_eq_mul_inv]
    rw [Finset.sum_mul]
  · rw [ite_eq_right hr]
    have hle0 : E.trueSubtreeMarginal hD cfg r ≤ 0 := by
      by_contra hgt
      exact hr ((hact_iff r).mpr (lt_of_not_ge hgt))
    have heq0 := le_antisymm hle0 (E.trueSubtreeMarginal_nonneg hD cfg r)
    rw [E.root_trueSubtreeMarginal_eq_global_marginal hD huniv_vars huniv_facs cfg r] at heq0
    simp_rw [div_eq_mul_inv]
    rw [← Finset.sum_mul, heq0, zero_mul]

/-- **Constructive End-to-End Theorem 2C(2) without `hexact_tree` Assumption**:
Composes `FactorElimTree.derived_hexact_tree` directly with `thm2C_2_global_projective_and_query_tv_bound`,
proving `D_H ≤ Γ + 2 ζ` and `d_TV ≤ tanh((Γ + 2 ζ) / 4)` from the well-formed factor elimination tree
alone! -/
theorem thm2C_2_constructive_factorElim_projective_and_tv_bound
    {n D m : ℕ} (hD : 1 ≤ D) (hm : 1 ≤ m)
    {Q : Type} [Fintype Q] [DecidableEq Q]
    (scope : Fin m → Finset (Fin n))
    (K_loc : (j : Fin m) → BagAssign n D (scope j) → ℝ)
    (hK_loc : ∀ j u, 0 ≤ K_loc j u)
    (z_traj : ℕ → (j : Fin m) → BagAssign n D (scope j) → ℕ)
    {Γ ζ : ℝ} (hΓ : 0 < Γ) (hζ : 0 ≤ ζ)
    (ℓ₀ : (j : Fin m) → BagAssign n D (scope j) → ℝ)
    (U_step : ℕ → Finset (Fin m))
    (Δ_step : ℕ → (j : Fin m) → BagAssign n D (scope j) → ℝ)
    (t : ℕ)
    {rootSep rootElim : Finset (Fin n)} {rootFactors : Finset (Fin m)}
    (E : FactorElimTree scope rootSep rootElim rootFactors)
    (huniv_vars : rootSep ∪ rootElim = Finset.univ)
    (huniv_facs : rootFactors = Finset.univ)
    (hquota : E.quotaSum ≤ ζ)
    (qMap : BagAssign n D rootSep → Q)
    (hne : (activeSupportFinset (fun j ↦ restrictGlobalToBag (scope j))
      (fun x : VarAssign n D ↦ ∏ j : Fin m, K_loc j (restrictGlobalToBag (scope j) x))
      (z_traj t)).Nonempty) :
    letI : Nonempty (Fin D) := ⟨⟨0, hD⟩⟩
    let cfg_hat : FactorConfig n D m scope :=
      ⟨K_loc, hK_loc, z_traj t, quantLogPot Γ ℓ₀ U_step Δ_step t⟩
    let proj := fun j ↦ restrictGlobalToBag (scope j)
    let π := restrictGlobalToBag (D := D) rootSep
    let S_R := E.activeSep hD cfg_hat
    let hS_R : S_R.Nonempty :=
      (E.derived_hexact_tree hD huniv_vars huniv_facs cfg_hat hne).choose_spec.1
    let p_true_marg := pushforwardDist π
      (factorPosterior proj cfg_hat.globalKStat (z_traj t) (trueLogPot ℓ₀ U_step Δ_step t))
    let p_tilde := softmaxOn S_R (E.toContractionTree hD cfg_hat hS_R).evalApprox
    AlayaFormal.SharedCost.hilbertSymDom S_R hS_R p_true_marg p_tilde ≤ Γ + 2 * ζ ∧
      globalTvDist p_true_marg p_tilde ≤ Real.tanh ((Γ + 2 * ζ) / 4) ∧
      globalTvDist (pushforwardDist qMap p_true_marg) (pushforwardDist qMap p_tilde) ≤
        Real.tanh ((Γ + 2 * ζ) / 4) := by
  classical
  let : Nonempty (Fin D) := ⟨⟨0, hD⟩⟩
  intro cfg_hat proj π S_R hS_R p_true_marg p_tilde
  have hsupp_eq : S_R = (activeSupportFinset proj cfg_hat.globalKStat (z_traj t)).image π :=
    (E.derived_hexact_tree hD huniv_vars huniv_facs cfg_hat hne).choose
  have hexact :=
    (E.derived_hexact_tree hD huniv_vars huniv_facs cfg_hat hne).choose_spec.2
  let T_orig := E.toContractionTree hD cfg_hat hS_R
  let T_cast : ContractionTree ((activeSupportFinset proj cfg_hat.globalKStat (z_traj t)).image π) :=
    hsupp_eq ▸ T_orig
  have hcast := ContractionTree.cast_properties hsupp_eq T_orig
  have hcast_quota : T_cast.quotaSum ≤ ζ := by
    rw [hcast.1, E.toContractionTree_quotaSum]
    exact hquota
  have hcast_exact : ∀ r : BagAssign n D rootSep,
      pushforwardDist π
        (factorPosterior proj cfg_hat.globalKStat (z_traj t) (quantLogPot Γ ℓ₀ U_step Δ_step t)) r =
      softmaxOn ((activeSupportFinset proj cfg_hat.globalKStat (z_traj t)).image π)
        T_cast.evalExact r := by
    intro r
    rw [congrFun hcast.2.1 r]
    exact hexact r
  have hmain := thm2C_2_global_projective_and_query_tv_bound
    hm proj cfg_hat.globalKStat_nonneg z_traj hΓ hζ ℓ₀ U_step Δ_step t hne π qMap
    T_cast hcast_quota hcast_exact
  dsimp only at hmain
  rw [hcast.2.2] at hmain
  simpa only [← hsupp_eq] using hmain

/-! ### Incremental Ancestor-Chain Cached Re-Evaluation (Counting All Changed Factors Including Zero-Masks) -/

/-- Set of ALL modified factors between `cfg₁` and `cfg₂`, explicitly counting zero-mask changes,
static weight changes, and finite log-potential changes. -/
noncomputable def changedFactors {n D m : ℕ} {scope : Fin m → Finset (Fin n)}
    (cfg₁ cfg₂ : FactorConfig n D m scope) : Finset (Fin m) := by
  classical
  exact Finset.univ.filter fun j ↦
    cfg₁.K_loc j ≠ cfg₂.K_loc j ∨ cfg₁.z j ≠ cfg₂.z j ∨ cfg₁.ℓ j ≠ cfg₂.ℓ j

theorem unchanged_of_not_mem_changedFactors {n D m : ℕ} {scope : Fin m → Finset (Fin n)}
    {cfg₁ cfg₂ : FactorConfig n D m scope} {j : Fin m}
    (hj : j ∉ changedFactors cfg₁ cfg₂) :
    cfg₁.K_loc j = cfg₂.K_loc j ∧ cfg₁.z j = cfg₂.z j ∧ cfg₁.ℓ j = cfg₂.ℓ j := by
  classical
  simp only [changedFactors, Finset.mem_filter, Finset.mem_univ, true_and, not_or, not_ne_iff] at hj
  exact hj

/-- Cached active-support and approximate `lseTruncated`+`roundToGrid` message tables stored at
every node of a `FactorElimTree`. -/
inductive CachedElimTree {n m : ℕ} (D : ℕ) {scope : Fin m → Finset (Fin n)} :
    {sep elimVars : Finset (Fin n)} → {subFactors : Finset (Fin m)} →
      FactorElimTree scope sep elimVars subFactors → Type where
  | leaf {sep : Finset (Fin n)} {ownFactors : Finset (Fin m)}
      {hscope : ∀ j ∈ ownFactors, scope j ⊆ sep}
      (S_v : Finset (BagAssign n D sep)) (msg_v : BagAssign n D sep → ℝ) :
      CachedElimTree D (.leaf sep ownFactors hscope)
  | elim1 {sep E_v elimC : Finset (Fin n)} {factorsC : Finset (Fin m)}
      {hdisj_sep_E : Disjoint sep E_v} {hdisj_bag_elimC : Disjoint (sep ∪ E_v) elimC}
      {ownFactors : Finset (Fin m)} {hdisj_fac : Disjoint ownFactors factorsC}
      {hscope : ∀ j ∈ ownFactors, scope j ⊆ sep ∪ E_v}
      {η : ℝ} {hη : 0 < η} {child : FactorElimTree scope (sep ∪ E_v) elimC factorsC}
      (S_v : Finset (BagAssign n D sep)) (msg_v : BagAssign n D sep → ℝ)
      (childCache : CachedElimTree D child) :
      CachedElimTree D (.elim1 hdisj_sep_E hdisj_bag_elimC ownFactors hdisj_fac hscope η hη child)
  | joinElim2 {sep E_v sepL elimL sepR elimR : Finset (Fin n)}
      {factorsL factorsR : Finset (Fin m)}
      {hdisj_sep_E : Disjoint sep E_v} {hsubL : sepL ⊆ sep ∪ E_v} {hsubR : sepR ⊆ sep ∪ E_v}
      {hdisj_elimLR : Disjoint elimL elimR}
      {hdisj_bag_elimL : Disjoint (sep ∪ E_v) elimL}
      {hdisj_bag_elimR : Disjoint (sep ∪ E_v) elimR}
      {ownFactors : Finset (Fin m)}
      {hdisj_ownL : Disjoint ownFactors factorsL}
      {hdisj_ownR : Disjoint ownFactors factorsR}
      {hdisj_LR : Disjoint factorsL factorsR}
      {hscope : ∀ j ∈ ownFactors, scope j ⊆ sep ∪ E_v}
      {η : ℝ} {hη : 0 < η}
      {left : FactorElimTree scope sepL elimL factorsL}
      {right : FactorElimTree scope sepR elimR factorsR}
      (S_v : Finset (BagAssign n D sep)) (msg_v : BagAssign n D sep → ℝ)
      (leftCache : CachedElimTree D left) (rightCache : CachedElimTree D right) :
      CachedElimTree D (.joinElim2 hdisj_sep_E hsubL hsubR hdisj_elimLR hdisj_bag_elimL
        hdisj_bag_elimR ownFactors hdisj_ownL hdisj_ownR hdisj_LR hscope η hη left right)

/-- Extracts the root active separator set from a `CachedElimTree`. -/
def CachedElimTree.rootSepSet {n D m : ℕ} {scope : Fin m → Finset (Fin n)}
    {sep elimVars : Finset (Fin n)} {subFactors : Finset (Fin m)}
    {E : FactorElimTree scope sep elimVars subFactors} :
    CachedElimTree D E → Finset (BagAssign n D sep)
  | .leaf S_v _ => S_v
  | .elim1 S_v _ _ => S_v
  | .joinElim2 S_v _ _ _ => S_v

/-- Extracts the root approximate message table from a `CachedElimTree`. -/
def CachedElimTree.rootMsg {n D m : ℕ} {scope : Fin m → Finset (Fin n)}
    {sep elimVars : Finset (Fin n)} {subFactors : Finset (Fin m)}
    {E : FactorElimTree scope sep elimVars subFactors} :
    CachedElimTree D E → (BagAssign n D sep → ℝ)
  | .leaf _ msg_v => msg_v
  | .elim1 _ msg_v _ => msg_v
  | .joinElim2 _ msg_v _ _ => msg_v

/-- Single-node recomputation for `elim1` from child cached `(S_c, msg_c)`. -/
noncomputable def recomputeElim1Node {n D m : ℕ} (hD : 1 ≤ D)
    {scope : Fin m → Finset (Fin n)} {sep E_v : Finset (Fin n)}
    (hdisj_sep_E : Disjoint sep E_v) (cfg : FactorConfig n D m scope)
    (ownFactors : Finset (Fin m)) (η : ℝ)
    (S_c : Finset (BagAssign n D (sep ∪ E_v)))
    (msg_c : BagAssign n D (sep ∪ E_v) → ℝ) :
    Finset (BagAssign n D sep) × (BagAssign n D sep → ℝ) := by
  classical
  let B := elim1ActiveFiber hD hdisj_sep_E cfg ownFactors S_c
  let S_v := Finset.univ.filter fun x : BagAssign n D sep ↦ (B x).Nonempty
  let msg_v : BagAssign n D sep → ℝ := fun x ↦
    if hx : x ∈ S_v then
      roundToGrid (η / 4)
        (lseTruncated (B x) ((Finset.mem_filter.mp hx).2) ((D : ℝ) ^ E_v.card) η
          (fun z ↦
            let w := (splitBagAssign hdisj_sep_E).symm (x, z)
            bagOwnLogPot hD cfg ownFactors w + msg_c w + 0))
    else 0
  exact (S_v, msg_v)

/-- Single-node recomputation for `joinElim2` from left and right cached `(S_L, msg_L), (S_R, msg_R)`. -/
noncomputable def recomputeJoin2Node {n D m : ℕ} (hD : 1 ≤ D)
    {scope : Fin m → Finset (Fin n)} {sep E_v sepL sepR : Finset (Fin n)}
    (hdisj_sep_E : Disjoint sep E_v) (cfg : FactorConfig n D m scope)
    (ownFactors : Finset (Fin m)) (η : ℝ)
    (S_L : Finset (BagAssign n D sepL)) (msg_L : BagAssign n D sepL → ℝ)
    (S_R : Finset (BagAssign n D sepR)) (msg_R : BagAssign n D sepR → ℝ) :
    Finset (BagAssign n D sep) × (BagAssign n D sep → ℝ) := by
  classical
  let B := join2ActiveFiber hD hdisj_sep_E cfg ownFactors S_L S_R
  let S_v := Finset.univ.filter fun x : BagAssign n D sep ↦ (B x).Nonempty
  let msg_v : BagAssign n D sep → ℝ := fun x ↦
    if hx : x ∈ S_v then
      roundToGrid (η / 4)
        (lseTruncated (B x) ((Finset.mem_filter.mp hx).2) ((D : ℝ) ^ E_v.card) η
          (fun z ↦
            let w := (splitBagAssign hdisj_sep_E).symm (x, z)
            bagOwnLogPot hD cfg ownFactors w + msg_L (projBag hD sepL w) +
              msg_R (projBag hD sepR w)))
    else 0
  exact (S_v, msg_v)

/-- Full bottom-up evaluation building `CachedElimTree D E` from scratch under `cfg`. -/
noncomputable def buildElimCache {n D m : ℕ} (hD : 1 ≤ D)
    {scope : Fin m → Finset (Fin n)}
    {sep elimVars : Finset (Fin n)} {subFactors : Finset (Fin m)}
    (E : FactorElimTree scope sep elimVars subFactors)
    (cfg : FactorConfig n D m scope) : CachedElimTree D E := by
  classical
  exact match E with
  | .leaf _ ownFactors _ =>
      .leaf (Finset.univ.filter fun x ↦ bagOwnActive hD cfg ownFactors x)
        (bagOwnLogPot hD cfg ownFactors)
  | .elim1 hdisj_sep_E _ ownFactors _ _ η _ child =>
      let cCache := buildElimCache hD child cfg
      let cur := recomputeElim1Node hD hdisj_sep_E cfg ownFactors η cCache.rootSepSet cCache.rootMsg
      .elim1 cur.1 cur.2 cCache
  | .joinElim2 hdisj_sep_E _ _ _ _ _ ownFactors _ _ _ _ η _ left right =>
      let lCache := buildElimCache hD left cfg
      let rCache := buildElimCache hD right cfg
      let cur := recomputeJoin2Node hD hdisj_sep_E cfg ownFactors η
        lCache.rootSepSet lCache.rootMsg rCache.rootSepSet rCache.rootMsg
      .joinElim2 cur.1 cur.2 lCache rCache

/-- Incremental ancestor-chain re-evaluation: skips clean subtrees (`Disjoint subFactors dirtySet`,
incurring `0` recomputed local/message table entries; achieving `O(1)` wall-time skip requires an
indexed dirty-flag representation rather than finite-set disjointness scanning) and recomputes ONLY
ancestor nodes of `dirtySet`. -/
noncomputable def incrementalElimUpdate {n D m : ℕ} (hD : 1 ≤ D)
    {scope : Fin m → Finset (Fin n)}
    {sep elimVars : Finset (Fin n)} {subFactors : Finset (Fin m)}
    (E : FactorElimTree scope sep elimVars subFactors)
    (cache : CachedElimTree D E)
    (cfg' : FactorConfig n D m scope)
    (dirtySet : Finset (Fin m)) : CachedElimTree D E := by
  classical
  exact if Disjoint subFactors dirtySet then
    cache
  else
    match cache with
    | .leaf (ownFactors := ownFactors) _ _ =>
        .leaf (Finset.univ.filter fun x ↦ bagOwnActive hD cfg' ownFactors x)
          (bagOwnLogPot hD cfg' ownFactors)
    | .elim1 (hdisj_sep_E := hdisj_sep_E) (ownFactors := ownFactors)
        (η := η) (child := child) _ _ childCache =>
        let cCache' := incrementalElimUpdate hD child childCache cfg' dirtySet
        let cur := recomputeElim1Node hD hdisj_sep_E cfg' ownFactors η
          cCache'.rootSepSet cCache'.rootMsg
        .elim1 cur.1 cur.2 cCache'
    | .joinElim2 (hdisj_sep_E := hdisj_sep_E) (ownFactors := ownFactors)
        (η := η) (left := left) (right := right) _ _ leftCache rightCache =>
        let lCache' := incrementalElimUpdate hD left leftCache cfg' dirtySet
        let rCache' := incrementalElimUpdate hD right rightCache cfg' dirtySet
        let cur := recomputeJoin2Node hD hdisj_sep_E cfg' ownFactors η
          lCache'.rootSepSet lCache'.rootMsg rCache'.rootSepSet rCache'.rootMsg
        .joinElim2 cur.1 cur.2 lCache' rCache'

/-- Exact count of node message-table recomputations executed by `incrementalElimUpdate`. -/
def incrementalRecompCount {n m : ℕ} {scope : Fin m → Finset (Fin n)}
    {sep elimVars : Finset (Fin n)} {subFactors : Finset (Fin m)}
    (E : FactorElimTree scope sep elimVars subFactors)
    (dirtySet : Finset (Fin m)) : ℕ :=
  if Disjoint subFactors dirtySet then
    0
  else
    match E with
    | .leaf _ _ _ => 1
    | .elim1 _ _ _ _ _ _ _ child => 1 + incrementalRecompCount child dirtySet
    | .joinElim2 _ _ _ _ _ _ _ _ _ _ _ _ _ left right =>
        1 + incrementalRecompCount left dirtySet + incrementalRecompCount right dirtySet

theorem buildElimCache_congr_on_subFactors {n D m : ℕ} (hD : 1 ≤ D)
    {scope : Fin m → Finset (Fin n)}
    {sep elimVars : Finset (Fin n)} {subFactors : Finset (Fin m)}
    (E : FactorElimTree scope sep elimVars subFactors)
    {cfg₁ cfg₂ : FactorConfig n D m scope}
    (hagree : ∀ j ∈ subFactors,
      cfg₁.K_loc j = cfg₂.K_loc j ∧ cfg₁.z j = cfg₂.z j ∧ cfg₁.ℓ j = cfg₂.ℓ j) :
    buildElimCache hD E cfg₁ = buildElimCache hD E cfg₂ := by
  classical
  induction E with
  | leaf sep ownFactors _ =>
    have hact : ∀ x : BagAssign n D sep,
        bagOwnActive hD cfg₁ ownFactors x ↔ bagOwnActive hD cfg₂ ownFactors x := by
      intro x
      unfold bagOwnActive FactorConfig.factorActive
      exact ⟨fun h j hj ↦ by rcases hagree j hj with ⟨hK, hz, _⟩; rw [← hK, ← hz]; exact h j hj,
             fun h j hj ↦ by rcases hagree j hj with ⟨hK, hz, _⟩; rw [hK, hz]; exact h j hj⟩
    have hpot : bagOwnLogPot hD cfg₁ ownFactors (B_v := sep) =
        bagOwnLogPot hD cfg₂ ownFactors (B_v := sep) := by
      ext x
      unfold bagOwnLogPot
      refine Finset.sum_congr rfl fun j hj ↦ ?_
      rcases hagree j hj with ⟨hK, _, hℓ⟩
      rw [hK, hℓ]
    simp only [buildElimCache, hact, hpot]
  | elim1 hdisj_sep_E _ ownFactors _ _ η _ child ih =>
    have hc : buildElimCache hD child cfg₁ = buildElimCache hD child cfg₂ :=
      ih fun j hj ↦ hagree j (Finset.mem_union_right _ hj)
    have hown : ∀ {B_v : Finset (Fin n)} (w : BagAssign n D B_v),
        (bagOwnActive hD cfg₁ ownFactors w ↔ bagOwnActive hD cfg₂ ownFactors w) ∧
        bagOwnLogPot hD cfg₁ ownFactors w = bagOwnLogPot hD cfg₂ ownFactors w := by
      intro B_v w
      refine ⟨?_, ?_⟩
      · unfold bagOwnActive FactorConfig.factorActive
        exact ⟨fun h j hj ↦ by
                rcases hagree j (Finset.mem_union_left _ hj) with ⟨hK, hz, _⟩
                rw [← hK, ← hz]; exact h j hj,
               fun h j hj ↦ by
                rcases hagree j (Finset.mem_union_left _ hj) with ⟨hK, hz, _⟩
                rw [hK, hz]; exact h j hj⟩
      · unfold bagOwnLogPot
        refine Finset.sum_congr rfl fun j hj ↦ ?_
        rcases hagree j (Finset.mem_union_left _ hj) with ⟨hK, _, hℓ⟩
        rw [hK, hℓ]
    have hfib : elim1ActiveFiber hD hdisj_sep_E cfg₁ ownFactors
        (buildElimCache hD child cfg₁).rootSepSet =
        elim1ActiveFiber hD hdisj_sep_E cfg₂ ownFactors
          (buildElimCache hD child cfg₂).rootSepSet := by
      ext x z
      rw [hc]
      simp only [elim1ActiveFiber, Finset.mem_filter, Finset.mem_univ, true_and]
      rw [(hown _).1]
    have hnode : recomputeElim1Node hD hdisj_sep_E cfg₁ ownFactors η
        (buildElimCache hD child cfg₁).rootSepSet (buildElimCache hD child cfg₁).rootMsg =
        recomputeElim1Node hD hdisj_sep_E cfg₂ ownFactors η
          (buildElimCache hD child cfg₂).rootSepSet (buildElimCache hD child cfg₂).rootMsg := by
      unfold recomputeElim1Node
      simp_rw [hfib, hc, (hown _).2]
    simp only [buildElimCache]
    rw [hnode, hc]
  | joinElim2 hdisj_sep_E _ _ _ _ _ ownFactors _ _ _ _ η _ left right ihL ihR =>
    have hL : buildElimCache hD left cfg₁ = buildElimCache hD left cfg₂ :=
      ihL fun j hj ↦ hagree j (Finset.mem_union_right _ (Finset.mem_union_left _ hj))
    have hR : buildElimCache hD right cfg₁ = buildElimCache hD right cfg₂ :=
      ihR fun j hj ↦ hagree j (Finset.mem_union_right _ (Finset.mem_union_right _ hj))
    have hown : ∀ {B_v : Finset (Fin n)} (w : BagAssign n D B_v),
        (bagOwnActive hD cfg₁ ownFactors w ↔ bagOwnActive hD cfg₂ ownFactors w) ∧
        bagOwnLogPot hD cfg₁ ownFactors w = bagOwnLogPot hD cfg₂ ownFactors w := by
      intro B_v w
      refine ⟨?_, ?_⟩
      · unfold bagOwnActive FactorConfig.factorActive
        exact ⟨fun h j hj ↦ by
                rcases hagree j (Finset.mem_union_left _ hj) with ⟨hK, hz, _⟩
                rw [← hK, ← hz]; exact h j hj,
               fun h j hj ↦ by
                rcases hagree j (Finset.mem_union_left _ hj) with ⟨hK, hz, _⟩
                rw [hK, hz]; exact h j hj⟩
      · unfold bagOwnLogPot
        refine Finset.sum_congr rfl fun j hj ↦ ?_
        rcases hagree j (Finset.mem_union_left _ hj) with ⟨hK, _, hℓ⟩
        rw [hK, hℓ]
    have hfib : join2ActiveFiber hD hdisj_sep_E cfg₁ ownFactors
        (buildElimCache hD left cfg₁).rootSepSet (buildElimCache hD right cfg₁).rootSepSet =
        join2ActiveFiber hD hdisj_sep_E cfg₂ ownFactors
          (buildElimCache hD left cfg₂).rootSepSet (buildElimCache hD right cfg₂).rootSepSet := by
      ext x z
      rw [hL, hR]
      simp only [join2ActiveFiber, Finset.mem_filter, Finset.mem_univ, true_and]
      rw [(hown _).1]
    have hnode : recomputeJoin2Node hD hdisj_sep_E cfg₁ ownFactors η
        (buildElimCache hD left cfg₁).rootSepSet (buildElimCache hD left cfg₁).rootMsg
        (buildElimCache hD right cfg₁).rootSepSet (buildElimCache hD right cfg₁).rootMsg =
        recomputeJoin2Node hD hdisj_sep_E cfg₂ ownFactors η
          (buildElimCache hD left cfg₂).rootSepSet (buildElimCache hD left cfg₂).rootMsg
          (buildElimCache hD right cfg₂).rootSepSet (buildElimCache hD right cfg₂).rootMsg := by
      unfold recomputeJoin2Node
      simp_rw [hfib, hL, hR, (hown _).2]
    simp only [buildElimCache]
    rw [hnode, hL, hR]

/-- Full bottom-up `buildElimCache` agrees identically with `(E.activeSep, (E.toContractionTree ...).evalApprox)`. -/
theorem buildElimCache_root_eq_toContractionTree {n D m : ℕ} (hD : 1 ≤ D)
    {scope : Fin m → Finset (Fin n)}
    {sep elimVars : Finset (Fin n)} {subFactors : Finset (Fin m)}
    (E : FactorElimTree scope sep elimVars subFactors)
    (cfg : FactorConfig n D m scope) :
    (buildElimCache hD E cfg).rootSepSet = E.activeSep hD cfg ∧
    ∀ (hS : (E.activeSep hD cfg).Nonempty),
      (buildElimCache hD E cfg).rootMsg = (E.toContractionTree hD cfg hS).evalApprox := by
  classical
  induction E with
  | leaf _ _ _ =>
    exact ⟨rfl, fun _ ↦ rfl⟩
  | elim1 hdisj_sep_E _ ownFactors _ _ η _ child ih =>
    rcases ih with ⟨ih_sep, ih_msg⟩
    have hsep : (buildElimCache hD (.elim1 hdisj_sep_E ‹_› ownFactors ‹_› ‹_› η ‹_› child) cfg).rootSepSet =
        (FactorElimTree.elim1 hdisj_sep_E ‹_› ownFactors ‹_› ‹_› η ‹_› child).activeSep hD cfg := by
      change (recomputeElim1Node hD hdisj_sep_E cfg ownFactors η
        (buildElimCache hD child cfg).rootSepSet (buildElimCache hD child cfg).rootMsg).1 = _
      dsimp only [recomputeElim1Node, FactorElimTree.activeSep]
      rw [ih_sep]
    refine ⟨hsep, fun hS ↦ ?_⟩
    have hSc_ne : (child.activeSep hD cfg).Nonempty := by
      rcases hS with ⟨x₀, hx₀⟩
      rcases (Finset.mem_filter.mp hx₀).2 with ⟨z₀, hz₀⟩
      exact ⟨_, (Finset.mem_filter.mp hz₀).2.2⟩
    ext x
    change (recomputeElim1Node hD hdisj_sep_E cfg ownFactors η
      (buildElimCache hD child cfg).rootSepSet (buildElimCache hD child cfg).rootMsg).2 x = _
    rw [ih_sep, ih_msg hSc_ne]
    dsimp only [recomputeElim1Node, FactorElimTree.toContractionTree,
      ContractionTree.evalApprox]
    simp only [FactorElimTree.activeSep, Finset.mem_filter, Finset.mem_univ, true_and]
    split_ifs with h₁ h₂ h₃
    · simp only [Finset.mem_filter, Finset.mem_univ, true_and, h₁, ↓reduceDIte]
    · exact False.elim (h₂ (by
        simpa only [Finset.mem_filter, Finset.mem_univ, true_and] using h₁))
    · exact False.elim (h₁ (by
        simpa only [Finset.mem_filter, Finset.mem_univ, true_and] using h₃))
    · simp only [Finset.mem_filter, Finset.mem_univ, true_and, h₁, ↓reduceDIte]
  | joinElim2 hdisj_sep_E _ _ _ _ _ ownFactors _ _ _ _ η _ left right ihL ihR =>
    rcases ihL with ⟨ihL_sep, ihL_msg⟩
    rcases ihR with ⟨ihR_sep, ihR_msg⟩
    have hsep : (buildElimCache hD (.joinElim2 hdisj_sep_E ‹_› ‹_› ‹_› ‹_› ‹_› ownFactors
          ‹_› ‹_› ‹_› ‹_› η ‹_› left right) cfg).rootSepSet =
        (FactorElimTree.joinElim2 hdisj_sep_E ‹_› ‹_› ‹_› ‹_› ‹_› ownFactors
          ‹_› ‹_› ‹_› ‹_› η ‹_› left right).activeSep hD cfg := by
      change (recomputeJoin2Node hD hdisj_sep_E cfg ownFactors η
        (buildElimCache hD left cfg).rootSepSet (buildElimCache hD left cfg).rootMsg
        (buildElimCache hD right cfg).rootSepSet (buildElimCache hD right cfg).rootMsg).1 = _
      dsimp only [recomputeJoin2Node, FactorElimTree.activeSep]
      rw [ihL_sep, ihR_sep]
    refine ⟨hsep, fun hS ↦ ?_⟩
    have hSL_ne : (left.activeSep hD cfg).Nonempty := by
      rcases hS with ⟨x₀, hx₀⟩
      rcases (Finset.mem_filter.mp hx₀).2 with ⟨z₀, hz₀⟩
      exact ⟨_, (Finset.mem_filter.mp hz₀).2.2.1⟩
    have hSR_ne : (right.activeSep hD cfg).Nonempty := by
      rcases hS with ⟨x₀, hx₀⟩
      rcases (Finset.mem_filter.mp hx₀).2 with ⟨z₀, hz₀⟩
      exact ⟨_, (Finset.mem_filter.mp hz₀).2.2.2⟩
    ext x
    change (recomputeJoin2Node hD hdisj_sep_E cfg ownFactors η
      (buildElimCache hD left cfg).rootSepSet (buildElimCache hD left cfg).rootMsg
      (buildElimCache hD right cfg).rootSepSet (buildElimCache hD right cfg).rootMsg).2 x = _
    rw [ihL_sep, ihR_sep, ihL_msg hSL_ne, ihR_msg hSR_ne]
    dsimp only [recomputeJoin2Node, FactorElimTree.toContractionTree,
      ContractionTree.evalApprox]
    simp only [FactorElimTree.activeSep, Finset.mem_filter, Finset.mem_univ, true_and]
    split_ifs with h₁ h₂ h₃
    · simp only [Finset.mem_filter, Finset.mem_univ, true_and, h₁, ↓reduceDIte]
    · exact False.elim (h₂ (by
        simpa only [Finset.mem_filter, Finset.mem_univ, true_and] using h₁))
    · exact False.elim (h₁ (by
        simpa only [Finset.mem_filter, Finset.mem_univ, true_and] using h₃))
    · simp only [Finset.mem_filter, Finset.mem_univ, true_and, h₁, ↓reduceDIte]

/-- **Exact Incremental Ancestor-Chain Equivalence & Recomputation Bound**:
Whenever `changedFactors cfg₁ cfg₂ ⊆ dirtySet` (counting ALL changed factors including zero-mask
changes):
1. `incrementalElimUpdate` produces the **exact same cached tree and root message table** as a full
   bottom-up `buildElimCache` from `cfg₂`;
2. It recomputes at most `(subFactors ∩ dirtySet).card * (E.treeDepth + 1) ≤ dirtySet.card * (E.treeDepth + 1)`
   ancestor nodes! -/
theorem incrementalElimUpdate_exact_and_recomp_bound {n D m : ℕ} (hD : 1 ≤ D)
    {scope : Fin m → Finset (Fin n)}
    {sep elimVars : Finset (Fin n)} {subFactors : Finset (Fin m)}
    (E : FactorElimTree scope sep elimVars subFactors)
    (cfg₁ cfg₂ : FactorConfig n D m scope)
    {dirtySet : Finset (Fin m)} (hdirty : changedFactors cfg₁ cfg₂ ⊆ dirtySet) :
    incrementalElimUpdate hD E (buildElimCache hD E cfg₁) cfg₂ dirtySet =
        buildElimCache hD E cfg₂ ∧
      incrementalRecompCount E dirtySet ≤
        (subFactors ∩ dirtySet).card * (E.treeDepth + 1) ∧
      incrementalRecompCount E dirtySet ≤
        dirtySet.card * (E.treeDepth + 1) := by
  classical
  have hexact :
      incrementalElimUpdate hD E (buildElimCache hD E cfg₁) cfg₂ dirtySet =
        buildElimCache hD E cfg₂ := by
    induction E with
    | leaf sep ownFactors hscope =>
      unfold incrementalElimUpdate
      split_ifs with hdisj
      · exact buildElimCache_congr_on_subFactors hD (.leaf sep ownFactors hscope) fun j hj ↦
          unchanged_of_not_mem_changedFactors
            (fun hmem ↦ Finset.disjoint_left.mp hdisj hj (hdirty hmem))
      · rfl
    | elim1 hdisj_sep_E hdisj_bag_elimC ownFactors hdisj_fac hscope η hη child ih =>
      unfold incrementalElimUpdate
      split_ifs with hdisj
      · exact buildElimCache_congr_on_subFactors hD
          (.elim1 hdisj_sep_E hdisj_bag_elimC ownFactors hdisj_fac hscope η hη child) fun j hj ↦
          unchanged_of_not_mem_changedFactors
            (fun hmem ↦ Finset.disjoint_left.mp hdisj hj (hdirty hmem))
      · simp only [buildElimCache]
        rw [ih]
    | joinElim2 hdisj_sep_E hsubL hsubR hdisj_elimLR hdisj_bag_elimL hdisj_bag_elimR
        ownFactors hdisj_ownL hdisj_ownR hdisj_LR hscope η hη left right ihL ihR =>
      unfold incrementalElimUpdate
      split_ifs with hdisj
      · exact buildElimCache_congr_on_subFactors hD
          (.joinElim2 hdisj_sep_E hsubL hsubR hdisj_elimLR hdisj_bag_elimL hdisj_bag_elimR
            ownFactors hdisj_ownL hdisj_ownR hdisj_LR hscope η hη left right) fun j hj ↦
          unchanged_of_not_mem_changedFactors
            (fun hmem ↦ Finset.disjoint_left.mp hdisj hj (hdirty hmem))
      · simp only [buildElimCache]
        rw [ihL, ihR]
  have hbound :
      incrementalRecompCount E dirtySet ≤
        (subFactors ∩ dirtySet).card * (E.treeDepth + 1) := by
    clear hexact
    induction E with
    | leaf _ ownFactors _ =>
      simp only [incrementalRecompCount, FactorElimTree.treeDepth, zero_add, Nat.mul_one]
      split_ifs with hdisj
      · exact Nat.zero_le _
      · rw [Finset.not_disjoint_iff] at hdisj
        rcases hdisj with ⟨j, hj₁, hj₂⟩
        have hpos : 1 ≤ (ownFactors ∩ dirtySet).card :=
          Finset.card_pos.mpr ⟨j, Finset.mem_inter.mpr ⟨hj₁, hj₂⟩⟩
        omega
    | @elim1 _ _ _ factorsC _ _ ownFactors hdisj_fac _ _ _ child ih =>
      unfold incrementalRecompCount FactorElimTree.treeDepth
      split_ifs with hdisj
      · exact Nat.zero_le _
      · rw [Finset.not_disjoint_iff] at hdisj
        rcases hdisj with ⟨j, hj₁, hj₂⟩
        have hk_pos : 1 ≤ ((ownFactors ∪ factorsC) ∩ dirtySet).card :=
          Finset.card_pos.mpr ⟨j, Finset.mem_inter.mpr ⟨hj₁, hj₂⟩⟩
        have hsub_inter : (factorsC ∩ dirtySet) ⊆ ((ownFactors ∪ factorsC) ∩ dirtySet) :=
          Finset.inter_subset_inter_right Finset.subset_union_right
        have hkc_le : (factorsC ∩ dirtySet).card ≤ ((ownFactors ∪ factorsC) ∩ dirtySet).card :=
          Finset.card_le_card hsub_inter
        calc
          1 + incrementalRecompCount child dirtySet
            ≤ 1 + (factorsC ∩ dirtySet).card * (child.treeDepth + 1) := Nat.add_le_add_left ih 1
          _ ≤ ((ownFactors ∪ factorsC) ∩ dirtySet).card +
                ((ownFactors ∪ factorsC) ∩ dirtySet).card * (child.treeDepth + 1) :=
              Nat.add_le_add hk_pos (Nat.mul_le_mul_right _ hkc_le)
          _ = ((ownFactors ∪ factorsC) ∩ dirtySet).card * (1 + child.treeDepth + 1) := by ring
    | @joinElim2 _ _ _ _ _ _ factorsL factorsR
        _ _ _ _ _ _ ownFactors hdisj_ownL hdisj_ownR hdisj_LR _ _ _ left right ihL ihR =>
      unfold incrementalRecompCount FactorElimTree.treeDepth
      split_ifs with hdisj
      · exact Nat.zero_le _
      · rw [Finset.not_disjoint_iff] at hdisj
        rcases hdisj with ⟨j, hj₁, hj₂⟩
        set allF := ownFactors ∪ (factorsL ∪ factorsR)
        have hk_pos : 1 ≤ (allF ∩ dirtySet).card :=
          Finset.card_pos.mpr ⟨j, Finset.mem_inter.mpr ⟨hj₁, hj₂⟩⟩
        have hdisj_interLR : Disjoint (factorsL ∩ dirtySet) (factorsR ∩ dirtySet) :=
          Finset.disjoint_of_subset_left Finset.inter_subset_left
            (Finset.disjoint_of_subset_right Finset.inter_subset_left hdisj_LR)
        have hsum_LR : (factorsL ∩ dirtySet).card + (factorsR ∩ dirtySet).card ≤ (allF ∩ dirtySet).card := by
          rw [← Finset.card_union_of_disjoint hdisj_interLR]
          refine Finset.card_le_card fun x hx ↦ ?_
          rcases Finset.mem_union.mp hx with hxL | hxR
          · rcases Finset.mem_inter.mp hxL with ⟨h1, h2⟩
            exact Finset.mem_inter.mpr ⟨Finset.mem_union_right _ (Finset.mem_union_left _ h1), h2⟩
          · rcases Finset.mem_inter.mp hxR with ⟨h1, h2⟩
            exact Finset.mem_inter.mpr ⟨Finset.mem_union_right _ (Finset.mem_union_right _ h1), h2⟩
        set d := 1 + max left.treeDepth right.treeDepth
        have hdL : left.treeDepth + 1 ≤ d := by dsimp [d]; omega
        have hdR : right.treeDepth + 1 ≤ d := by dsimp [d]; omega
        calc
          1 + incrementalRecompCount left dirtySet + incrementalRecompCount right dirtySet
            ≤ 1 + (factorsL ∩ dirtySet).card * (left.treeDepth + 1) +
                (factorsR ∩ dirtySet).card * (right.treeDepth + 1) :=
              Nat.add_le_add (Nat.add_le_add_left ihL 1) ihR
          _ ≤ 1 + (factorsL ∩ dirtySet).card * d + (factorsR ∩ dirtySet).card * d :=
              Nat.add_le_add (Nat.add_le_add_left (Nat.mul_le_mul_left _ hdL) 1)
                (Nat.mul_le_mul_left _ hdR)
          _ = 1 + ((factorsL ∩ dirtySet).card + (factorsR ∩ dirtySet).card) * d := by ring
          _ ≤ (allF ∩ dirtySet).card + (allF ∩ dirtySet).card * d :=
              Nat.add_le_add hk_pos (Nat.mul_le_mul_right d hsum_LR)
          _ = (allF ∩ dirtySet).card * (d + 1) := by ring
  refine ⟨hexact, hbound, le_trans hbound ?_⟩
  exact Nat.mul_le_mul_right _ (Finset.card_le_card Finset.inter_subset_right)

/-- Per-node shape contract for arithmetic table-entry work: bounded bag size,
owned factors, and incoming child messages. -/
def FactorElimTree.TableShapeBound {n m : ℕ} {scope : Fin m → Finset (Fin n)}
    {sep elimVars : Finset (Fin n)} {subFactors : Finset (Fin m)}
    (maxOwnedFactors maxChildren w : ℕ) : FactorElimTree scope sep elimVars subFactors → Prop
  | .leaf sep own _ => own.card ≤ maxOwnedFactors ∧ sep.card ≤ w + 1
  | .elim1 (sep := sep) (E_v := E_v) _ _ own _ _ _ _ child =>
      own.card ≤ maxOwnedFactors ∧ 1 ≤ maxChildren ∧ (sep ∪ E_v).card ≤ w + 1 ∧
        child.TableShapeBound maxOwnedFactors maxChildren w
  | .joinElim2 (sep := sep) (E_v := E_v) _ _ _ _ _ _ own _ _ _ _ _ _ left right =>
      own.card ≤ maxOwnedFactors ∧ 2 ≤ maxChildren ∧ (sep ∪ E_v).card ≤ w + 1 ∧
        left.TableShapeBound maxOwnedFactors maxChildren w ∧
        right.TableShapeBound maxOwnedFactors maxChildren w

/-- Table-entry arithmetic charge: for each recomputed bag assignment, inspect
each owned factor and incoming child message once. Unchanged subtrees cost zero. -/
def incrementalTableEntryOps {n m : ℕ} {scope : Fin m → Finset (Fin n)}
    {sep elimVars : Finset (Fin n)} {subFactors : Finset (Fin m)} (D : ℕ)
    (E : FactorElimTree scope sep elimVars subFactors) (dirty : Finset (Fin m)) : ℕ :=
  if Disjoint subFactors dirty then 0 else
    match E with
    | .leaf sep own _ => own.card * D ^ sep.card
    | .elim1 (sep := sep) (E_v := E_v) _ _ own _ _ _ _ child =>
        (own.card + 1) * D ^ (sep ∪ E_v).card + incrementalTableEntryOps D child dirty
    | .joinElim2 (sep := sep) (E_v := E_v) _ _ _ _ _ _ own _ _ _ _ _ _ left right =>
        (own.card + 2) * D ^ (sep ∪ E_v).card +
          incrementalTableEntryOps D left dirty + incrementalTableEntryOps D right dirty

theorem incrementalTableEntryOps_le_recomp {n D m : ℕ} (hD : 1 ≤ D)
    {scope : Fin m → Finset (Fin n)} {sep elimVars : Finset (Fin n)}
    {subFactors : Finset (Fin m)} (E : FactorElimTree scope sep elimVars subFactors)
    (dirty : Finset (Fin m)) {maxOwnedFactors maxChildren w : ℕ}
    (hshape : E.TableShapeBound maxOwnedFactors maxChildren w) :
    incrementalTableEntryOps D E dirty ≤ incrementalRecompCount E dirty *
      ((maxOwnedFactors + maxChildren) * D ^ (w + 1)) := by
  induction E with
  | leaf sep own hscope =>
    simp only [incrementalTableEntryOps, incrementalRecompCount]
    split_ifs
    · simp
    · simpa only [one_mul] using Nat.mul_le_mul
        (hshape.1.trans (Nat.le_add_right _ _)) (Nat.pow_le_pow_right hD hshape.2)
  | elim1 _ _ own _ _ _ _ child ih =>
    rcases hshape with ⟨ho, hc, hb, hchild⟩
    have hl := Nat.mul_le_mul (Nat.add_le_add ho hc) (Nat.pow_le_pow_right hD hb)
    have hi := ih hchild
    simp only [incrementalTableEntryOps, incrementalRecompCount]
    split_ifs
    · simp
    · calc _ ≤ _ + _ := Nat.add_le_add hl hi
           _ = _ := by ring
  | joinElim2 _ _ _ _ _ _ own _ _ _ _ _ _ left right ihl ihr =>
    rcases hshape with ⟨ho, hc, hb, hleft, hright⟩
    have hl := Nat.mul_le_mul (Nat.add_le_add ho hc) (Nat.pow_le_pow_right hD hb)
    have hL := ihl hleft
    have hR := ihr hright
    simp only [incrementalTableEntryOps, incrementalRecompCount]
    split_ifs
    · simp
    · calc _ ≤ _ + _ + _ := Nat.add_le_add (Nat.add_le_add hl hL) hR
           _ = _ := by ring

/-- Ancestor count times the explicit per-node table-entry bound. -/
theorem thm2C_2_incremental_arithmetic_table_entry_bound {n D m : ℕ} (hD : 1 ≤ D)
    {scope : Fin m → Finset (Fin n)} {sep elimVars : Finset (Fin n)}
    {subFactors : Finset (Fin m)} (E : FactorElimTree scope sep elimVars subFactors)
    (cfg₁ cfg₂ : FactorConfig n D m scope) (dirty : Finset (Fin m))
    (hdirty : changedFactors cfg₁ cfg₂ ⊆ dirty) {maxOwnedFactors maxChildren w : ℕ}
    (hshape : E.TableShapeBound maxOwnedFactors maxChildren w) :
    incrementalTableEntryOps D E dirty ≤ dirty.card * (E.treeDepth + 1) *
      ((maxOwnedFactors + maxChildren) * D ^ (w + 1)) :=
  (incrementalTableEntryOps_le_recomp hD E dirty hshape).trans
    (Nat.mul_le_mul_right _ (incrementalElimUpdate_exact_and_recomp_bound
      hD E cfg₁ cfg₂ hdirty).2.2)

end ConstructiveFactorElimination

/-! ## §8. Positive-Event Conditioning Hilbert/TV Stability & `H`-Step Safe Planning Regret Bound -/

section PositiveConditioningAndSafePlanning

/-- Conditional probability distribution `p(· | E)` on a finite event `E : Finset R`. -/
noncomputable def condEventDist {R : Type} [DecidableEq R] (E : Finset R)
    (p : R → ℝ) (r : R) : ℝ :=
  if r ∈ E then p r / (∑ r' ∈ E, p r') else 0

/-- **Positive-Event Conditioning Hilbert Projective Non-Expansiveness & TV Contraction**:
If `p, q` share active support `S` and `E : Finset R` satisfies `(S ∩ E).Nonempty` (positive
event probability under both `p` and `q`), then:
1. `condEventDist E p` and `condEventDist E q` are valid probability distributions with exact
   common support `S ∩ E`;
2. `D_H(p(· | E), q(· | E)) ≤ D_H(p, q)` (zero rare-event amplification!);
3. Whenever `D_H(p, q) ≤ B`, `d_TV(p(· | E), q(· | E)) ≤ tanh(B / 4)`. -/
theorem condEventDist_hilbert_and_tv_bound {R : Type} [Fintype R] [DecidableEq R]
    (S E : Finset R) (hS : S.Nonempty) (hSE : (S ∩ E).Nonempty)
    {p q : R → ℝ}
    (hp_pos : ∀ r ∈ S, 0 < p r) (hp_zero : ∀ r ∉ S, p r = 0)
    (hq_pos : ∀ r ∈ S, 0 < q r) (hq_zero : ∀ r ∉ S, q r = 0)
    {B : ℝ} (hB : AlayaFormal.SharedCost.hilbertSymDom S hS p q ≤ B) :
    (∀ r ∈ S ∩ E, 0 < condEventDist E p r) ∧
      (∀ r ∉ S ∩ E, condEventDist E p r = 0) ∧
      (∑ r : R, condEventDist E p r) = 1 ∧
      AlayaFormal.SharedCost.hilbertSymDom (S ∩ E) hSE
        (condEventDist E p) (condEventDist E q) ≤
        AlayaFormal.SharedCost.hilbertSymDom S hS p q ∧
      globalTvDist (condEventDist E p) (condEventDist E q) ≤ Real.tanh (B / 4) := by
  have hvalid : ∀ (μ : R → ℝ), (∀ r ∈ S, 0 < μ r) → (∀ r ∉ S, μ r = 0) →
      0 < (∑ r' ∈ E, μ r') ∧
      (∀ r ∈ S ∩ E, 0 < condEventDist E μ r) ∧
      (∀ r ∉ S ∩ E, condEventDist E μ r = 0) ∧
      (∑ r : R, condEventDist E μ r) = 1 := by
    intro μ hμ_pos hμ_zero
    have hsum_eq : (∑ r' ∈ E, μ r') = ∑ r' ∈ S ∩ E, μ r' := by
      symm
      refine Finset.sum_subset Finset.inter_subset_right fun r hrE hnot ↦ ?_
      have hr_notS : r ∉ S := fun hrS ↦ hnot (Finset.mem_inter.mpr ⟨hrS, hrE⟩)
      exact hμ_zero r hr_notS
    rcases hSE with ⟨r₀, hr₀⟩
    have hZ_pos : 0 < ∑ r' ∈ E, μ r' := by
      rw [hsum_eq]
      exact lt_of_lt_of_le (hμ_pos r₀ (Finset.mem_inter.mp hr₀).1)
        (Finset.single_le_sum
          (fun r hr ↦ le_of_lt (hμ_pos r (Finset.mem_inter.mp hr).1)) hr₀)
    refine ⟨hZ_pos, ?_, ?_, ?_⟩
    · intro r hr
      rcases Finset.mem_inter.mp hr with ⟨hrS, hrE⟩
      unfold condEventDist
      rw [ite_eq_left hrE]
      exact div_pos (hμ_pos r hrS) hZ_pos
    · intro r hr
      unfold condEventDist
      by_cases hrE : r ∈ E
      · have hr_notS : r ∉ S := fun hrS ↦ hr (Finset.mem_inter.mpr ⟨hrS, hrE⟩)
        rw [ite_eq_left hrE, hμ_zero r hr_notS, zero_div]
      · rw [ite_eq_right hrE]
    · have hsub : (∑ r : R, condEventDist E μ r) = ∑ r ∈ E, (μ r / ∑ r' ∈ E, μ r') := by
        rw [← Finset.sum_subset (Finset.subset_univ E)]
        · exact Finset.sum_congr rfl fun r hrE ↦ by unfold condEventDist; rw [ite_eq_left hrE]
        · intro r _ hrE
          unfold condEventDist; rw [ite_eq_right hrE]
      rw [hsub]
      simp_rw [div_eq_mul_inv]
      rw [← Finset.sum_mul, mul_inv_cancel₀ (ne_of_gt hZ_pos)]
  rcases hvalid p hp_pos hp_zero with ⟨hZp, hcp_pos, hcp_zero, hcp_sum⟩
  rcases hvalid q hq_pos hq_zero with ⟨hZq, hcq_pos, hcq_zero, hcq_sum⟩
  have hdh_cond :
      AlayaFormal.SharedCost.hilbertSymDom (S ∩ E) hSE
        (condEventDist E p) (condEventDist E q) ≤
      AlayaFormal.SharedCost.hilbertSymDom S hS p q := by
    refine hilbertSymDom_le_of_pairwise (S ∩ E) hSE fun r₁ hr₁ r₂ hr₂ ↦ ?_
    rcases Finset.mem_inter.mp hr₁ with ⟨hr₁S, hr₁E⟩
    rcases Finset.mem_inter.mp hr₂ with ⟨hr₂S, hr₂E⟩
    let Zp := ∑ r' ∈ E, p r'
    let Zq := ∑ r' ∈ E, q r'
    have hrat₁ : condEventDist E p r₁ / condEventDist E q r₁ = (Zq / Zp) * (p r₁ / q r₁) := by
      unfold condEventDist
      rw [ite_eq_left hr₁E, ite_eq_left hr₁E]
      change (p r₁ / Zp) / (q r₁ / Zq) = (Zq / Zp) * (p r₁ / q r₁)
      field_simp [ne_of_gt hZp, ne_of_gt hZq, ne_of_gt (hq_pos r₁ hr₁S)]
    have hrat₂ : condEventDist E q r₂ / condEventDist E p r₂ = (Zp / Zq) * (q r₂ / p r₂) := by
      unfold condEventDist
      rw [ite_eq_left hr₂E, ite_eq_left hr₂E]
      change (q r₂ / Zq) / (p r₂ / Zp) = (Zp / Zq) * (q r₂ / p r₂)
      field_simp [ne_of_gt hZp, ne_of_gt hZq, ne_of_gt (hp_pos r₂ hr₂S)]
    rw [hrat₁, hrat₂,
      Real.log_mul (ne_of_gt (div_pos hZq hZp)) (ne_of_gt (div_pos (hp_pos r₁ hr₁S) (hq_pos r₁ hr₁S))),
      Real.log_mul (ne_of_gt (div_pos hZp hZq)) (ne_of_gt (div_pos (hq_pos r₂ hr₂S) (hp_pos r₂ hr₂S)))]
    have hZcancel : Real.log (Zq / Zp) + Real.log (Zp / Zq) = 0 := by
      rw [← Real.log_mul (ne_of_gt (div_pos hZq hZp)) (ne_of_gt (div_pos hZp hZq))]
      have h1 : (Zq / Zp) * (Zp / Zq) = 1 := by
        have hp0 : Zp ≠ 0 := ne_of_gt hZp
        have hq0 : Zq ≠ 0 := ne_of_gt hZq
        field_simp [hp0, hq0]
      rw [h1, Real.log_one]
    have hle₁ : Real.log (p r₁ / q r₁) ≤ AlayaFormal.SharedCost.directedLogDom S hS p q :=
      Finset.le_sup' (fun u ↦ Real.log (p u / q u)) hr₁S
    have hle₂ : Real.log (q r₂ / p r₂) ≤ AlayaFormal.SharedCost.directedLogDom S hS q p :=
      Finset.le_sup' (fun u ↦ Real.log (q u / p u)) hr₂S
    unfold AlayaFormal.SharedCost.hilbertSymDom
    linarith
  have htv : globalTvDist (condEventDist E p) (condEventDist E q) ≤ Real.tanh (B / 4) :=
    tvDist_le_tanh_quarter_of_hilbert_le (S ∩ E) hSE
      hcp_pos hcp_zero hcp_sum hcq_pos hcq_zero hcq_sum (le_trans hdh_cond hB)
  exact ⟨hcp_pos, hcp_zero, hcp_sum, hdh_cond, htv⟩

/-- Condition on the JOINT positive support before taking an arbitrary query marginal.
The event may depend on variables discarded by the query. Its positive mass is used only to
establish nonempty joint support, never as a divisor in either error bound. -/
theorem joint_conditioning_then_query_pushforward_bound
    {X Q : Type} [Fintype X] [DecidableEq X] [Fintype Q] [DecidableEq Q]
    (S E : Finset X) (hS : S.Nonempty) (π : X → Q) {p q : X → ℝ}
    (hp_pos : ∀ x ∈ S, 0 < p x) (hp_zero : ∀ x ∉ S, p x = 0)
    (hq_pos : ∀ x ∈ S, 0 < q x) (hq_zero : ∀ x ∉ S, q x = 0)
    (hE : 0 < ∑ x ∈ E, p x) {B : ℝ}
    (hB : AlayaFormal.SharedCost.hilbertSymDom S hS p q ≤ B) :
    ∃ hSE : (S ∩ E).Nonempty,
      AlayaFormal.SharedCost.hilbertSymDom (S ∩ E) hSE
          (condEventDist E p) (condEventDist E q) ≤
        AlayaFormal.SharedCost.hilbertSymDom S hS p q ∧
      AlayaFormal.SharedCost.hilbertSymDom (S ∩ E) hSE
          (condEventDist E p) (condEventDist E q) ≤ B ∧
      globalTvDist (pushforwardDist π (condEventDist E p))
          (pushforwardDist π (condEventDist E q)) ≤
        globalTvDist (condEventDist E p) (condEventDist E q) ∧
      globalTvDist (condEventDist E p) (condEventDist E q) ≤ Real.tanh (B / 4) ∧
      globalTvDist (pushforwardDist π (condEventDist E p))
          (pushforwardDist π (condEventDist E q)) ≤ Real.tanh (B / 4) := by
  have hSE : (S ∩ E).Nonempty := by
    by_contra hnone
    have hz : (∑ x ∈ E, p x) = 0 := by
      apply Finset.sum_eq_zero
      intro x hx
      apply hp_zero x
      intro hxS
      exact hnone ⟨x, Finset.mem_inter.mpr ⟨hxS, hx⟩⟩
    linarith
  obtain ⟨_, _, _, hdh, htv⟩ :=
    condEventDist_hilbert_and_tv_bound S E hS hSE hp_pos hp_zero hq_pos hq_zero hB
  have hmarg := tvDist_pushforward_le π (condEventDist E p) (condEventDist E q)
  exact ⟨hSE, hdh, hdh.trans hB, hmarg, htv, hmarg.trans htv⟩

/-- The horizon-free factor posterior supplies the joint Hilbert premise constructively. Events
may inspect the entire world, and query projections are applied only after joint conditioning. -/
theorem thm2C_1_joint_conditioning_query_bound
    {X Q : Type} [Fintype X] [DecidableEq X] [Fintype Q] [DecidableEq Q]
    {m : ℕ} (hm : 1 ≤ m) {D : Fin m → Type*}
    [∀ j, Fintype (D j)] [∀ j, Nonempty (D j)]
    (proj : (j : Fin m) → X → D j) {K_stat : X → ℝ} (hK : ∀ x, 0 ≤ K_stat x)
    (z_traj : ℕ → (j : Fin m) → D j → ℕ) {Γ : ℝ} (hΓ : 0 < Γ)
    (ℓ₀ : (j : Fin m) → D j → ℝ) (U_step : ℕ → Finset (Fin m))
    (Δ_step : ℕ → (j : Fin m) → D j → ℝ) (t : ℕ)
    (hne : (activeSupportFinset proj K_stat (z_traj t)).Nonempty)
    (E : Finset X) (π : X → Q)
    (hE : 0 < ∑ x ∈ E,
      factorPosterior proj K_stat (z_traj t) (trueLogPot ℓ₀ U_step Δ_step t) x) :
    let p := factorPosterior proj K_stat (z_traj t) (trueLogPot ℓ₀ U_step Δ_step t)
    let q := factorPosterior proj K_stat (z_traj t) (quantLogPot Γ ℓ₀ U_step Δ_step t)
    let S := activeSupportFinset proj K_stat (z_traj t)
    ∃ hSE : (S ∩ E).Nonempty,
      AlayaFormal.SharedCost.hilbertSymDom (S ∩ E) hSE
          (condEventDist E p) (condEventDist E q) ≤
        AlayaFormal.SharedCost.hilbertSymDom S hne p q ∧
      AlayaFormal.SharedCost.hilbertSymDom (S ∩ E) hSE
          (condEventDist E p) (condEventDist E q) ≤ Γ ∧
      globalTvDist (pushforwardDist π (condEventDist E p))
          (pushforwardDist π (condEventDist E q)) ≤ Real.tanh (Γ / 4) := by
  intro p q S
  obtain ⟨hp, hpz, _, _⟩ :=
    factorPosterior_valid proj hK (z_traj t) (trueLogPot ℓ₀ U_step Δ_step t) hne
  obtain ⟨hq, hqz, _, _⟩ :=
    factorPosterior_valid proj hK (z_traj t) (quantLogPot Γ ℓ₀ U_step Δ_step t) hne
  obtain ⟨_, _, _, hdh, _⟩ :=
    thm2C_1_horizon_free_projective_and_tv_bound hm proj hK z_traj hΓ ℓ₀ U_step Δ_step t hne
  obtain ⟨hSE, hnonexp, hbound, _, _, hquery⟩ :=
    joint_conditioning_then_query_pushforward_bound S E hne π hp hpz hq hqz hE (le_of_lt hdh)
  exact ⟨hSE, hnonexp, hbound, hquery⟩

/-- Theorem 2C(2) Positive-Event Conditioning Corollary (`d_TV(p(· | E), p̃(· | E)) ≤ tanh((Γ + 2 ζ)/4)`):
Conditioning the contraction-tree marginal on a positive-probability event over retained root
variables preserves projective error `≤ Γ + 2 ζ` and TV error `≤ tanh((Γ + 2 ζ) / 4)`.
An event involving eliminated variables must instead be conditioned on the joint support before
query projection, as in `joint_conditioning_then_query_pushforward_bound`. -/
theorem thm2C_2_positive_event_conditioning_tv_bound
    {n D m : ℕ} (hD : 1 ≤ D) (hm : 1 ≤ m)
    (scope : Fin m → Finset (Fin n))
    (K_loc : (j : Fin m) → BagAssign n D (scope j) → ℝ)
    (hK_loc : ∀ j u, 0 ≤ K_loc j u)
    (z_traj : ℕ → (j : Fin m) → BagAssign n D (scope j) → ℕ)
    {Γ ζ : ℝ} (hΓ : 0 < Γ) (hζ : 0 ≤ ζ)
    (ℓ₀ : (j : Fin m) → BagAssign n D (scope j) → ℝ)
    (U_step : ℕ → Finset (Fin m))
    (Δ_step : ℕ → (j : Fin m) → BagAssign n D (scope j) → ℝ)
    (t : ℕ)
    {rootSep rootElim : Finset (Fin n)} {rootFactors : Finset (Fin m)}
    (E : FactorElimTree scope rootSep rootElim rootFactors)
    (huniv_vars : rootSep ∪ rootElim = Finset.univ)
    (huniv_facs : rootFactors = Finset.univ)
    (hquota : E.quotaSum ≤ ζ)
    (hne : (activeSupportFinset (fun j ↦ restrictGlobalToBag (scope j))
      (fun x : VarAssign n D ↦ ∏ j : Fin m, K_loc j (restrictGlobalToBag (scope j) x))
      (z_traj t)).Nonempty)
    :
    letI : Nonempty (Fin D) := ⟨⟨0, hD⟩⟩
    ∀ (Ev : Finset (BagAssign n D rootSep))
    (hEv : ((E.activeSep hD ⟨K_loc, hK_loc, z_traj t, quantLogPot Γ ℓ₀ U_step Δ_step t⟩) ∩ Ev).Nonempty),
    let cfg_hat : FactorConfig n D m scope :=
      ⟨K_loc, hK_loc, z_traj t, quantLogPot Γ ℓ₀ U_step Δ_step t⟩
    let proj := fun j ↦ restrictGlobalToBag (scope j)
    let π := restrictGlobalToBag (D := D) rootSep
    let S_R := E.activeSep hD cfg_hat
    let hS_R : S_R.Nonempty :=
      (E.derived_hexact_tree hD huniv_vars huniv_facs cfg_hat hne).choose_spec.1
    let p_true_marg := pushforwardDist π
      (factorPosterior proj cfg_hat.globalKStat (z_traj t) (trueLogPot ℓ₀ U_step Δ_step t))
    let p_tilde := softmaxOn S_R (E.toContractionTree hD cfg_hat hS_R).evalApprox
    AlayaFormal.SharedCost.hilbertSymDom (S_R ∩ Ev) hEv
        (condEventDist Ev p_true_marg) (condEventDist Ev p_tilde) ≤ Γ + 2 * ζ ∧
      globalTvDist (condEventDist Ev p_true_marg) (condEventDist Ev p_tilde) ≤
        Real.tanh ((Γ + 2 * ζ) / 4) := by
  classical
  let : Nonempty (Fin D) := ⟨⟨0, hD⟩⟩
  intro Ev hEv cfg_hat proj π S_R hS_R p_true_marg p_tilde
  have hdh := (thm2C_2_constructive_factorElim_projective_and_tv_bound
    hD hm scope K_loc hK_loc z_traj hΓ hζ ℓ₀ U_step Δ_step t
    E huniv_vars huniv_facs hquota id hne).1
  have hsupp_eq : S_R = (activeSupportFinset proj cfg_hat.globalKStat (z_traj t)).image π :=
    (E.derived_hexact_tree hD huniv_vars huniv_facs cfg_hat hne).choose
  rcases factorPosterior_valid proj cfg_hat.globalKStat_nonneg (z_traj t)
      (trueLogPot ℓ₀ U_step Δ_step t) hne with ⟨hpt_pos, hpt_zero, hpt_sum, _⟩
  rcases factorPosterior_valid proj cfg_hat.globalKStat_nonneg (z_traj t)
      (quantLogPot Γ ℓ₀ U_step Δ_step t) hne with ⟨hph_pos, hph_zero, _, _⟩
  rcases pushforwardDist_valid_and_hilbert_le _ hne π hpt_pos hpt_zero hpt_sum hph_pos hph_zero with
    ⟨hptm_pos, hptm_zero, _, _⟩
  change ∀ r ∈ (activeSupportFinset proj cfg_hat.globalKStat (z_traj t)).image π,
    0 < p_true_marg r at hptm_pos
  change ∀ r ∉ (activeSupportFinset proj cfg_hat.globalKStat (z_traj t)).image π,
    p_true_marg r = 0 at hptm_zero
  rw [← hsupp_eq] at hptm_pos hptm_zero
  rcases softmaxOn_valid S_R hS_R (E.toContractionTree hD cfg_hat hS_R).evalApprox with
    ⟨hptilde_pos, hptilde_zero, _⟩
  rcases condEventDist_hilbert_and_tv_bound S_R Ev hS_R hEv
      hptm_pos hptm_zero hptilde_pos hptilde_zero hdh with ⟨_, _, _, hdh_c, htv_c⟩
  exact ⟨le_trans hdh_c hdh, htv_c⟩

/-- Install evidence at its owning factor before any elimination. The existing
zero-mask channel carries the clamp, so rounding never changes the event. -/
noncomputable def clampEvidenceMask {J : Type*} [DecidableEq J] {D : J → Type*}
    (z : (j : J) → D j → ℕ) (owner : J) (Ev : Finset (D owner)) : (j : J) → D j → ℕ := by
  classical
  exact Function.update z owner (fun u ↦ z owner u + if u ∈ Ev then 0 else 1)

theorem clampEvidenceMask_zero_iff {X J : Type*} [DecidableEq J] {D : J → Type*}
    (proj : (j : J) → X → D j) (z : (j : J) → D j → ℕ)
    (owner : J) (Ev : Finset (D owner)) (x : X) :
    (∀ j, clampEvidenceMask z owner Ev j (proj j x) = 0) ↔
      (∀ j, z j (proj j x) = 0) ∧ proj owner x ∈ Ev := by
  classical
  constructor
  · intro h
    have howner := h owner
    have hEv : proj owner x ∈ Ev := by
      by_contra hn
      simp [clampEvidenceMask, hn] at howner
    refine ⟨fun j ↦ ?_, hEv⟩
    by_cases hj : j = owner
    · subst j
      simpa [clampEvidenceMask, hEv] using howner
    · simpa [clampEvidenceMask, hj] using h j
  · rintro ⟨h, he⟩ j
    by_cases hj : j = owner
    · subst j
      simp [clampEvidenceMask, h owner, he]
    · simpa [clampEvidenceMask, hj] using h j

/-- Installing a local event in the owning zero-mask produces the exact joint
conditional posterior, before root projection discards any variable. -/
theorem factorPosterior_preElimination_clamp_eq_conditioning
    {X : Type} {J : Type*} [Fintype X] [DecidableEq X] [Fintype J] [DecidableEq J] {D : J → Type*}
    (proj : (j : J) → X → D j) {K : X → ℝ} (hK : ∀ x, 0 ≤ K x)
    (z : (j : J) → D j → ℕ) (ℓ : (j : J) → D j → ℝ)
    (hne : (activeSupportFinset proj K z).Nonempty)
    (owner : J) [DecidableEq (D owner)] (Ev : Finset (D owner)) :
    factorPosterior proj K (clampEvidenceMask z owner Ev) ℓ =
      condEventDist (Finset.univ.filter fun x ↦ proj owner x ∈ Ev)
        (factorPosterior proj K z ℓ) := by
  classical
  let W := factorUnnormWeight proj K z ℓ
  let event : Finset X := Finset.univ.filter fun x ↦ proj owner x ∈ Ev
  have hweight x : factorUnnormWeight proj K (clampEvidenceMask z owner Ev) ℓ x =
      if x ∈ event then W x else 0 := by
    simp only [factorUnnormWeight, clampEvidenceMask_zero_iff]
    by_cases he : proj owner x ∈ Ev <;> by_cases hz : ∀ j, z j (proj j x) = 0 <;>
      simp [event, W, factorUnnormWeight, he, hz]
  have hsum : (∑ x, factorUnnormWeight proj K (clampEvidenceMask z owner Ev) ℓ x) =
      ∑ x ∈ event, W x := by
    simp_rw [hweight]
    rw [← Finset.sum_filter]
    simp
  have hZ : (∑ x, W x) ≠ 0 := ne_of_gt (factorPartition_pos proj hK z ℓ hne)
  funext x
  unfold factorPosterior condEventDist
  rw [hweight, hsum]
  change (if x ∈ event then W x else 0) / (∑ x ∈ event, W x) =
    if x ∈ event then (W x / ∑ x, W x) / (∑ x ∈ event, W x / ∑ x, W x) else 0
  by_cases hx : x ∈ event
  · simp only [hx, ↓reduceIte, ← Finset.sum_div]
    by_cases hs : (∑ x ∈ event, W x) = 0
    · simp [hs]
    · field_simp [hZ, hs]
  · simp [hx]

/-- Two joint laws retain the same `X` marginal but yield opposite `X` posteriors
after observing the eliminated variable `Y = true`. -/
theorem eliminated_evidence_equal_marginal_opposite_posteriors :
    let p : Bool × Bool → ℝ := fun xy ↦ if xy.1 = xy.2 then 1 / 2 else 0
    let q : Bool × Bool → ℝ := fun xy ↦ if xy.1 ≠ xy.2 then 1 / 2 else 0
    let Ev : Finset (Bool × Bool) := Finset.univ.filter fun xy ↦ xy.2 = true
    (∀ xy, 0 ≤ p xy ∧ 0 ≤ q xy) ∧
      (∑ xy, p xy) = 1 ∧ (∑ xy, q xy) = 1 ∧
      (∀ x, pushforwardDist Prod.fst p x = 1 / 2 ∧ pushforwardDist Prod.fst q x = 1 / 2) ∧
      pushforwardDist Prod.fst (condEventDist Ev p) true = 1 ∧
      pushforwardDist Prod.fst (condEventDist Ev q) true = 0 := by
  intro p q Ev
  refine ⟨?_, ?_, ?_, ?_, ?_, ?_⟩
  · rintro ⟨x, y⟩
    cases x <;> cases y <;> norm_num [p, q]
  · norm_num [p, Fintype.sum_prod_type, Fintype.sum_bool]
  · norm_num [q, Fintype.sum_prod_type, Fintype.sum_bool]
  · intro x
    cases x <;> norm_num [pushforwardDist, p, q, Fintype.sum_prod_type, Fintype.sum_bool,
      Finset.sum_filter]
  · norm_num [pushforwardDist, condEventDist, Ev, p, Fintype.sum_prod_type, Fintype.sum_bool,
      Finset.sum_filter]
  · norm_num [pushforwardDist, condEventDist, Ev, q, Fintype.sum_prod_type, Fintype.sum_bool,
      Finset.sum_filter]

/-- Exact safety-interface finite-horizon planning tree coupled with contraction-tree approximate
observation predictions (Vol. I §3.2 Theorem 2C(2), Vol. III §C.4(2)). -/
structure FactorBeliefSafePlanModel (K BState Act Obs : Type) [Fintype Obs] where
  admAct          : K → Finset Act
  admAct_nonempty : ∀ κ, (admAct κ).Nonempty
  stepInterface   : K → Act → Obs → K
  stepBelief      : BState → K → Act → Obs → BState
  trueObsDist     : BState → K → Act → Obs → ℝ
  trueObs_nonneg  : ∀ b κ a y, 0 ≤ trueObsDist b κ a y
  trueObs_sum_one : ∀ b κ a, ∑ y : Obs, trueObsDist b κ a y = 1
  tildeObsDist    : BState → K → Act → Obs → ℝ
  tildeObs_nonneg : ∀ b κ a y, 0 ≤ tildeObsDist b κ a y
  tildeObs_sum_one : ∀ b κ a, ∑ y : Obs, tildeObsDist b κ a y = 1
  termUtil        : K → ℝ
  termUtil_bounds : ∀ κ, 0 ≤ termUtil κ ∧ termUtil κ ≤ 1

/-- Finite-horizon adaptive execution policy tree of depth `rem`. -/
inductive SafePlanPolicy (Act Obs : Type) : ℕ → Type
  | stop : SafePlanPolicy Act Obs 0
  | step {rem : ℕ} (a : Act) (next : Obs → SafePlanPolicy Act Obs rem) :
      SafePlanPolicy Act Obs (rem + 1)

/-- Pathwise zero-slack hard-safety admissibility governed exclusively by exact interface `κ`. -/
def SafePlanPolicy.AllPathsSafe {K BState Act Obs : Type} [Fintype Obs]
    (M : FactorBeliefSafePlanModel K BState Act Obs) :
    {rem : ℕ} → K → SafePlanPolicy Act Obs rem → Prop
  | 0, _, .stop => True
  | _ + 1, κ, .step a next =>
      a ∈ M.admAct κ ∧ ∀ y : Obs, (next y).AllPathsSafe M (M.stepInterface κ a y)

/-- True expected terminal utility of `rem`-step policy `π` from `(b, κ)`. -/
def FactorBeliefSafePlanModel.evalTruePolicy {K BState Act Obs : Type} [Fintype Obs]
    (M : FactorBeliefSafePlanModel K BState Act Obs) :
    {rem : ℕ} → BState → K → SafePlanPolicy Act Obs rem → ℝ
  | 0, _, κ, .stop => M.termUtil κ
  | _ + 1, b, κ, .step a next =>
      ∑ y : Obs, M.trueObsDist b κ a y *
        M.evalTruePolicy (M.stepBelief b κ a y) (M.stepInterface κ a y) (next y)

/-- True backward Bellman optimal expected terminal utility `V*` over `rem` steps. -/
noncomputable def FactorBeliefSafePlanModel.trueOptVal {K BState Act Obs : Type} [Fintype Obs]
    (M : FactorBeliefSafePlanModel K BState Act Obs) :
    ℕ → BState → K → ℝ
  | 0, _, κ => M.termUtil κ
  | rem + 1, b, κ =>
      (M.admAct κ).sup' (M.admAct_nonempty κ) fun a ↦
        ∑ y : Obs, M.trueObsDist b κ a y *
          M.trueOptVal rem (M.stepBelief b κ a y) (M.stepInterface κ a y)

/-- Approximate contraction-tree backward Bellman optimal value `Ṽ*` over `rem` steps. -/
noncomputable def FactorBeliefSafePlanModel.tildeOptVal {K BState Act Obs : Type} [Fintype Obs]
    (M : FactorBeliefSafePlanModel K BState Act Obs) :
    ℕ → BState → K → ℝ
  | 0, _, κ => M.termUtil κ
  | rem + 1, b, κ =>
      (M.admAct κ).sup' (M.admAct_nonempty κ) fun a ↦
        ∑ y : Obs, M.tildeObsDist b κ a y *
          M.tildeOptVal rem (M.stepBelief b κ a y) (M.stepInterface κ a y)

/-- Greedy contraction-tree DP policy maximizing `tildeOptVal` over admissible actions `M.admAct κ`. -/
noncomputable def FactorBeliefSafePlanModel.tildeGreedyPolicy {K BState Act Obs : Type} [Fintype Obs]
    (M : FactorBeliefSafePlanModel K BState Act Obs) :
    (rem : ℕ) → BState → K → SafePlanPolicy Act Obs rem
  | 0, _, _ => .stop
  | rem + 1, b, κ =>
      let Q : Act → ℝ := fun a ↦
        ∑ y : Obs, M.tildeObsDist b κ a y *
          M.tildeOptVal rem (M.stepBelief b κ a y) (M.stepInterface κ a y)
      let a_star := Classical.choose (Finset.exists_mem_eq_sup' (M.admAct_nonempty κ) Q)
      .step a_star fun y ↦
        M.tildeGreedyPolicy rem (M.stepBelief b κ a_star y) (M.stepInterface κ a_star y)

theorem abs_expect_sub_le_globalTvDist {Obs : Type} [Fintype Obs]
    {P Q f : Obs → ℝ} (hsum : (∑ y, P y) = ∑ y, Q y)
    (hf : ∀ y, 0 ≤ f y ∧ f y ≤ 1) :
    |(∑ y : Obs, P y * f y) - ∑ y : Obs, Q y * f y| ≤ globalTvDist P Q := by
  have hshift : (∑ y : Obs, P y * f y) - (∑ y : Obs, Q y * f y) =
      ∑ y : Obs, (P y - Q y) * (f y - 1 / 2) := by
    have hzero : ∑ y : Obs, (P y - Q y) * (1 / 2 : ℝ) = 0 := by
      rw [← Finset.sum_mul, Finset.sum_sub_distrib, hsum, sub_self, zero_mul]
    rw [← sub_zero ((∑ y, P y * f y) - ∑ y, Q y * f y), ← hzero,
      ← Finset.sum_sub_distrib, ← Finset.sum_sub_distrib]
    refine Finset.sum_congr rfl fun y _ ↦ by ring
  rw [hshift]
  unfold globalTvDist
  calc
    |∑ y : Obs, (P y - Q y) * (f y - 1 / 2)|
      ≤ ∑ y : Obs, |(P y - Q y) * (f y - 1 / 2)| := Finset.abs_sum_le_sum_abs _ _
    _ = ∑ y : Obs, |P y - Q y| * |f y - 1 / 2| :=
        Finset.sum_congr rfl fun y _ ↦ abs_mul _ _
    _ ≤ ∑ y : Obs, |P y - Q y| * (1 / 2) := by
        refine Finset.sum_le_sum fun y _ ↦ mul_le_mul_of_nonneg_left ?_ (abs_nonneg _)
        rw [abs_le]
        exact ⟨by linarith [(hf y).1], by linarith [(hf y).2]⟩
    _ = (1 / 2 : ℝ) * ∑ y : Obs, |P y - Q y| := by rw [← Finset.sum_mul]; ring

/-- Predictive observation kernel non-expansiveness: for any stochastic observation channel
`L : R → Obs → ℝ` (`0 ≤ L r y`, `∑_y L r y = 1`), predictive observation TV error is bounded by
posterior marginal TV error `d_TV(p, p̃) ≤ tanh((Γ + 2 ζ) / 4)`. -/
theorem tvDist_predictiveObs_le {R Obs : Type} [Fintype R] [Fintype Obs]
    (L : R → Obs → ℝ) (hL_nn : ∀ r y, 0 ≤ L r y) (hL_sum : ∀ r, ∑ y : Obs, L r y = 1)
    (p q : R → ℝ) :
    globalTvDist (fun y ↦ ∑ r : R, p r * L r y) (fun y ↦ ∑ r : R, q r * L r y) ≤
      globalTvDist p q := by
  unfold globalTvDist
  refine mul_le_mul_of_nonneg_left ?_ (by norm_num)
  calc
    (∑ y : Obs, |(∑ r : R, p r * L r y) - ∑ r : R, q r * L r y|)
      = ∑ y : Obs, |∑ r : R, (p r - q r) * L r y| := by
        refine Finset.sum_congr rfl fun y _ ↦ ?_
        rw [← Finset.sum_sub_distrib]
        apply congrArg abs
        exact Finset.sum_congr rfl fun r _ ↦ by ring
    _ ≤ ∑ y : Obs, ∑ r : R, |(p r - q r) * L r y| :=
        Finset.sum_le_sum fun y _ ↦ Finset.abs_sum_le_sum_abs _ _
    _ = ∑ r : R, ∑ y : Obs, |p r - q r| * L r y := by
        rw [Finset.sum_comm]
        refine Finset.sum_congr rfl fun r _ ↦ Finset.sum_congr rfl fun y _ ↦ ?_
        rw [abs_mul, abs_of_nonneg (hL_nn r y)]
    _ = ∑ r : R, |p r - q r| := by
        refine Finset.sum_congr rfl fun r _ ↦ ?_
        rw [← Finset.mul_sum, hL_sum r, mul_one]

/-- Normalized root predictions with a checked projective-to-TV certificate.
The constructive elimination constructor below supplies all fields from the tree. -/
structure CertifiedFactorPrediction (R : Type) [Fintype R] (Γ ζ : ℝ) where
  trueLaw : R → ℝ
  roundedLaw : R → ℝ
  true_nonneg : ∀ x, 0 ≤ trueLaw x
  rounded_nonneg : ∀ x, 0 ≤ roundedLaw x
  true_sum : ∑ x, trueLaw x = 1
  rounded_sum : ∑ x, roundedLaw x = 1
  tv_bound : globalTvDist trueLaw roundedLaw ≤ Real.tanh ((Γ + 2 * ζ) / 4)

/-- Construct actual predictions from rounded factor elimination, without a
caller-supplied observation-error premise. -/
noncomputable def certifiedFactorElimPrediction
    {n D m : ℕ} (hD : 1 ≤ D) (hm : 1 ≤ m)
    (scope : Fin m → Finset (Fin n))
    (K_loc : (j : Fin m) → BagAssign n D (scope j) → ℝ)
    (hK_loc : ∀ j u, 0 ≤ K_loc j u)
    (z_traj : ℕ → (j : Fin m) → BagAssign n D (scope j) → ℕ)
    {Γ ζ : ℝ} (hΓ : 0 < Γ) (hζ : 0 ≤ ζ)
    (ℓ₀ : (j : Fin m) → BagAssign n D (scope j) → ℝ)
    (U_step : ℕ → Finset (Fin m))
    (Δ_step : ℕ → (j : Fin m) → BagAssign n D (scope j) → ℝ) (t : ℕ)
    {rootSep rootElim : Finset (Fin n)} {rootFactors : Finset (Fin m)}
    (E : FactorElimTree scope rootSep rootElim rootFactors)
    (huniv_vars : rootSep ∪ rootElim = Finset.univ) (huniv_facs : rootFactors = Finset.univ)
    (hquota : E.quotaSum ≤ ζ)
    (hne : (activeSupportFinset (fun j ↦ restrictGlobalToBag (scope j))
      (fun x : VarAssign n D ↦ ∏ j : Fin m, K_loc j (restrictGlobalToBag (scope j) x))
      (z_traj t)).Nonempty) : CertifiedFactorPrediction (BagAssign n D rootSep) Γ ζ := by
  classical
  letI : Nonempty (Fin D) := ⟨⟨0, hD⟩⟩
  let cfg : FactorConfig n D m scope :=
    ⟨K_loc, hK_loc, z_traj t, quantLogPot Γ ℓ₀ U_step Δ_step t⟩
  let proj := fun j ↦ restrictGlobalToBag (D := D) (scope j)
  let π := restrictGlobalToBag (D := D) rootSep
  let S := activeSupportFinset proj cfg.globalKStat (z_traj t)
  let S_R := E.activeSep hD cfg
  have hS_R : S_R.Nonempty :=
    (E.derived_hexact_tree hD huniv_vars huniv_facs cfg hne).choose_spec.1
  let p := factorPosterior proj cfg.globalKStat (z_traj t) (trueLogPot ℓ₀ U_step Δ_step t)
  let q := softmaxOn S_R (E.toContractionTree hD cfg hS_R).evalApprox
  obtain ⟨hp, hpz, hpsum, _⟩ := factorPosterior_valid proj cfg.globalKStat_nonneg
    (z_traj t) (trueLogPot ℓ₀ U_step Δ_step t) hne
  obtain ⟨hq, hqz, hqsum⟩ := softmaxOn_valid S_R hS_R
    (E.toContractionTree hD cfg hS_R).evalApprox
  have hpnn x : 0 ≤ p x := by
    by_cases hx : x ∈ S
    · exact (hp x hx).le
    · exact (hpz x hx).ge
  refine ⟨pushforwardDist π p, q,
    (fun r ↦ Finset.sum_nonneg fun x _ ↦ hpnn x), ?_, ?_, hqsum, ?_⟩
  · intro r
    by_cases hr : r ∈ S_R
    · exact (hq r hr).le
    · exact (hqz r hr).ge
  · unfold pushforwardDist
    simp_rw [Finset.sum_filter]
    rw [Finset.sum_comm]
    simpa using hpsum
  · exact (thm2C_2_constructive_factorElim_projective_and_tv_bound hD hm scope
      K_loc hK_loc z_traj hΓ hζ ℓ₀ U_step Δ_step t E huniv_vars huniv_facs hquota id hne).2.1

noncomputable def CertifiedFactorPrediction.observation {R Act Obs : Type}
    [Fintype R] [Fintype Obs] {Γ ζ : ℝ} (P : CertifiedFactorPrediction R Γ ζ)
    (emit : R → Act → Obs → ℝ) (a : Act) : (Obs → ℝ) × (Obs → ℝ) :=
  (fun y ↦ ∑ x, P.trueLaw x * emit x a y,
    fun y ↦ ∑ x, P.roundedLaw x * emit x a y)

theorem CertifiedFactorPrediction.observation_valid_and_tv {R Act Obs : Type}
    [Fintype R] [Fintype Obs] {Γ ζ : ℝ} (P : CertifiedFactorPrediction R Γ ζ)
    (emit : R → Act → Obs → ℝ) (hnn : ∀ x a y, 0 ≤ emit x a y)
    (hsum : ∀ x a, ∑ y, emit x a y = 1) (a : Act) :
    let obs := P.observation emit a
    (∀ y, 0 ≤ obs.1 y ∧ 0 ≤ obs.2 y) ∧
      (∑ y, obs.1 y) = 1 ∧ (∑ y, obs.2 y) = 1 ∧
      globalTvDist obs.1 obs.2 ≤ Real.tanh ((Γ + 2 * ζ) / 4) := by
  intro obs
  refine ⟨fun y ↦ ⟨Finset.sum_nonneg fun x _ ↦ mul_nonneg (P.true_nonneg x) (hnn x a y),
    Finset.sum_nonneg fun x _ ↦ mul_nonneg (P.rounded_nonneg x) (hnn x a y)⟩, ?_, ?_, ?_⟩
  · dsimp [obs, CertifiedFactorPrediction.observation]
    rw [Finset.sum_comm]
    simp_rw [← Finset.mul_sum, hsum, mul_one]
    exact P.true_sum
  · dsimp [obs, CertifiedFactorPrediction.observation]
    rw [Finset.sum_comm]
    simp_rw [← Finset.mul_sum, hsum, mul_one]
    exact P.rounded_sum
  · exact (tvDist_predictiveObs_le (fun x y ↦ emit x a y) (fun x y ↦ hnn x a y)
      (fun x ↦ hsum x a) P.trueLaw P.roundedLaw).trans P.tv_bound

/-- Concrete stochastic-emission instantiation of the planning model. -/
noncomputable def FactorBeliefSafePlanModel.ofFactorPrediction {R K BState Act Obs : Type}
    [Fintype R] [Fintype Obs] {Γ ζ : ℝ}
    (pred : BState → K → CertifiedFactorPrediction R Γ ζ)
    (adm : K → Finset Act) (hne : ∀ κ, (adm κ).Nonempty)
    (stepK : K → Act → Obs → K) (stepB : BState → K → Act → Obs → BState)
    (emit : R → Act → Obs → ℝ) (hnn : ∀ x a y, 0 ≤ emit x a y)
    (hsum : ∀ x a, ∑ y, emit x a y = 1)
    (util : K → ℝ) (hu : ∀ κ, 0 ≤ util κ ∧ util κ ≤ 1) :
    FactorBeliefSafePlanModel K BState Act Obs where
  admAct := adm
  admAct_nonempty := hne
  stepInterface := stepK
  stepBelief := stepB
  trueObsDist b κ a := ((pred b κ).observation emit a).1
  trueObs_nonneg b κ a y := ((pred b κ).observation_valid_and_tv emit hnn hsum a).1 y |>.1
  trueObs_sum_one b κ a := ((pred b κ).observation_valid_and_tv emit hnn hsum a).2.1
  tildeObsDist b κ a := ((pred b κ).observation emit a).2
  tildeObs_nonneg b κ a y := ((pred b κ).observation_valid_and_tv emit hnn hsum a).1 y |>.2
  tildeObs_sum_one b κ a := ((pred b κ).observation_valid_and_tv emit hnn hsum a).2.2.1
  termUtil := util
  termUtil_bounds := hu

/-- **Theorem 2C(2) `H`-Step Safe Planning Regret Bound (`≤ min 1 (2 H tanh((Γ + 2 ζ) / 4))`)**:
When step predictive observation TV error is uniformly bounded by `tanh((Γ + 2 ζ) / 4)` (from
Theorem 2C(2)'s horizon-free contraction-tree evaluation) while admissibility is enforced by exact
interface `κ`:
1. `M.tildeGreedyPolicy H b₀ κ₀` satisfies pathwise hard-safety zero-slack along EVERY trajectory;
2. `M.trueOptVal H b₀ κ₀` dominates every pathwise-safe policy;
3. `0 ≤ V* - V^{π̃} ≤ min 1 (2 * H * tanh((Γ + 2 ζ) / 4))`. -/
theorem thm2C_2_safe_planning_regret_bound
    {K BState Act Obs : Type} [Fintype Obs]
    (M : FactorBeliefSafePlanModel K BState Act Obs)
    {Γ ζ : ℝ} (hΓ : 0 < Γ) (hζ : 0 ≤ ζ)
    (htv_obs : ∀ b κ, ∀ a ∈ M.admAct κ,
      globalTvDist (M.trueObsDist b κ a) (M.tildeObsDist b κ a) ≤
        Real.tanh ((Γ + 2 * ζ) / 4))
    (H : ℕ) (b₀ : BState) (κ₀ : K) :
    let π_tilde := M.tildeGreedyPolicy H b₀ κ₀
    let V_star := M.trueOptVal H b₀ κ₀
    let V_pi := M.evalTruePolicy b₀ κ₀ π_tilde
    π_tilde.AllPathsSafe M κ₀ ∧
      (∀ π : SafePlanPolicy Act Obs H, π.AllPathsSafe M κ₀ →
        M.evalTruePolicy b₀ κ₀ π ≤ V_star) ∧
      0 ≤ V_star - V_pi ∧
      V_star - V_pi ≤ min 1 (2 * (H : ℝ) * Real.tanh ((Γ + 2 * ζ) / 4)) := by
  set δ := Real.tanh ((Γ + 2 * ζ) / 4)
  have hsafe : ∀ (rem : ℕ) (b : BState) (κ : K),
      (M.tildeGreedyPolicy rem b κ).AllPathsSafe M κ := by
    intro rem
    induction rem with
    | zero => intro _ _; trivial
    | succ rem ih =>
      intro b κ
      simp only [FactorBeliefSafePlanModel.tildeGreedyPolicy, SafePlanPolicy.AllPathsSafe]
      refine ⟨(Classical.choose_spec (Finset.exists_mem_eq_sup' (M.admAct_nonempty κ) _)).1,
        fun y ↦ ih _ _⟩
  have hdom : ∀ (rem : ℕ) (b : BState) (κ : K) (π : SafePlanPolicy Act Obs rem),
      π.AllPathsSafe M κ → M.evalTruePolicy b κ π ≤ M.trueOptVal rem b κ := by
    intro rem
    induction rem with
    | zero =>
      intro b κ π _
      cases π
      exact le_rfl
    | succ rem ih =>
      intro b κ π hπ
      cases π with
      | step a next =>
        rcases hπ with ⟨ha, hnext⟩
        simp only [FactorBeliefSafePlanModel.evalTruePolicy, FactorBeliefSafePlanModel.trueOptVal]
        refine le_trans ?_ (Finset.le_sup'
          (fun a' ↦ ∑ y : Obs, M.trueObsDist b κ a' y *
            M.trueOptVal rem (M.stepBelief b κ a' y) (M.stepInterface κ a' y)) ha)
        refine Finset.sum_le_sum fun y _ ↦
          mul_le_mul_of_nonneg_left (ih _ _ (next y) (hnext y)) (M.trueObs_nonneg b κ a y)
  have htilde_bds : ∀ (rem : ℕ) (b : BState) (κ : K),
      0 ≤ M.tildeOptVal rem b κ ∧ M.tildeOptVal rem b κ ≤ 1 := by
    intro rem
    induction rem with
    | zero => intro _ κ; exact M.termUtil_bounds κ
    | succ rem ih =>
      intro b κ
      simp only [FactorBeliefSafePlanModel.tildeOptVal]
      rcases M.admAct_nonempty κ with ⟨a₀, ha₀⟩
      constructor
      · refine le_trans ?_ (Finset.le_sup'
          (fun a ↦ ∑ y, M.tildeObsDist b κ a y * M.tildeOptVal rem _ _) ha₀)
        exact Finset.sum_nonneg fun y _ ↦
          mul_nonneg (M.tildeObs_nonneg b κ a₀ y) (ih _ _).1
      · refine Finset.sup'_le (M.admAct_nonempty κ) _ fun a _ ↦ ?_
        calc
          (∑ y : Obs, M.tildeObsDist b κ a y * M.tildeOptVal rem _ _)
            ≤ ∑ y : Obs, M.tildeObsDist b κ a y * 1 :=
              Finset.sum_le_sum fun y _ ↦
                mul_le_mul_of_nonneg_left (ih _ _).2 (M.tildeObs_nonneg b κ a y)
          _ = 1 := by simp_rw [mul_one]; exact M.tildeObs_sum_one b κ a
  have htrue_bds : ∀ (rem : ℕ) (b : BState) (κ : K),
      0 ≤ M.trueOptVal rem b κ ∧ M.trueOptVal rem b κ ≤ 1 := by
    intro rem
    induction rem with
    | zero => intro _ κ; exact M.termUtil_bounds κ
    | succ rem ih =>
      intro b κ
      simp only [FactorBeliefSafePlanModel.trueOptVal]
      rcases M.admAct_nonempty κ with ⟨a₀, ha₀⟩
      constructor
      · refine le_trans ?_ (Finset.le_sup'
          (fun a ↦ ∑ y, M.trueObsDist b κ a y * M.trueOptVal rem _ _) ha₀)
        exact Finset.sum_nonneg fun y _ ↦
          mul_nonneg (M.trueObs_nonneg b κ a₀ y) (ih _ _).1
      · refine Finset.sup'_le (M.admAct_nonempty κ) _ fun a _ ↦ ?_
        calc
          (∑ y : Obs, M.trueObsDist b κ a y * M.trueOptVal rem _ _)
            ≤ ∑ y : Obs, M.trueObsDist b κ a y * 1 :=
              Finset.sum_le_sum fun y _ ↦
                mul_le_mul_of_nonneg_left (ih _ _).2 (M.trueObs_nonneg b κ a y)
          _ = 1 := by simp_rw [mul_one]; exact M.trueObs_sum_one b κ a
  have heval_bds : ∀ (rem : ℕ) (b : BState) (κ : K) (π : SafePlanPolicy Act Obs rem),
      0 ≤ M.evalTruePolicy b κ π ∧ M.evalTruePolicy b κ π ≤ 1 := by
    intro rem
    induction rem with
    | zero =>
      intro _ κ π; cases π; exact M.termUtil_bounds κ
    | succ rem ih =>
      intro b κ π
      cases π with
      | step a next =>
        simp only [FactorBeliefSafePlanModel.evalTruePolicy]
        constructor
        · exact Finset.sum_nonneg fun y _ ↦
            mul_nonneg (M.trueObs_nonneg b κ a y) (ih _ _ (next y)).1
        · calc
            (∑ y : Obs, M.trueObsDist b κ a y * M.evalTruePolicy _ _ (next y))
              ≤ ∑ y : Obs, M.trueObsDist b κ a y * 1 :=
                Finset.sum_le_sum fun y _ ↦
                  mul_le_mul_of_nonneg_left (ih _ _ (next y)).2 (M.trueObs_nonneg b κ a y)
            _ = 1 := by simp_rw [mul_one]; exact M.trueObs_sum_one b κ a
  have hbellman_err : ∀ (rem : ℕ) (b : BState) (κ : K),
      |M.trueOptVal rem b κ - M.tildeOptVal rem b κ| ≤ (rem : ℝ) * δ ∧
      |M.evalTruePolicy b κ (M.tildeGreedyPolicy rem b κ) - M.tildeOptVal rem b κ| ≤
        (rem : ℝ) * δ := by
    intro rem
    induction rem with
    | zero =>
      intro b κ
      simp [FactorBeliefSafePlanModel.trueOptVal, FactorBeliefSafePlanModel.tildeOptVal,
        FactorBeliefSafePlanModel.tildeGreedyPolicy, FactorBeliefSafePlanModel.evalTruePolicy]
    | succ rem ih =>
      intro b κ
      push_cast
      have hact : ∀ a ∈ M.admAct κ,
          let fHat := fun y : Obs ↦ M.tildeOptVal rem (M.stepBelief b κ a y) (M.stepInterface κ a y)
          |(∑ y : Obs, M.trueObsDist b κ a y *
              M.trueOptVal rem (M.stepBelief b κ a y) (M.stepInterface κ a y)) -
            ∑ y : Obs, M.tildeObsDist b κ a y * fHat y| ≤ ((rem : ℝ) + 1) * δ ∧
          |(∑ y : Obs, M.trueObsDist b κ a y *
              M.evalTruePolicy (M.stepBelief b κ a y) (M.stepInterface κ a y)
                (M.tildeGreedyPolicy rem (M.stepBelief b κ a y) (M.stepInterface κ a y))) -
            ∑ y : Obs, M.tildeObsDist b κ a y * fHat y| ≤ ((rem : ℝ) + 1) * δ := by
        intro a ha
        set fHat := fun y : Obs ↦ M.tildeOptVal rem (M.stepBelief b κ a y) (M.stepInterface κ a y)
        have hker : |(∑ y : Obs, M.trueObsDist b κ a y * fHat y) -
            ∑ y : Obs, M.tildeObsDist b κ a y * fHat y| ≤ δ := by
          refine le_trans (abs_expect_sub_le_globalTvDist ?_ ?_) (htv_obs b κ a ha)
          · rw [M.trueObs_sum_one, M.tildeObs_sum_one]
          · intro y; exact htilde_bds rem _ _
        have hcomb : ∀ g : Obs → ℝ,
            (∀ y : Obs, |g y - fHat y| ≤ (rem : ℝ) * δ) →
            |(∑ y : Obs, M.trueObsDist b κ a y * g y) -
              ∑ y : Obs, M.tildeObsDist b κ a y * fHat y| ≤ ((rem : ℝ) + 1) * δ := by
          intro g hg
          have h1 : |(∑ y : Obs, M.trueObsDist b κ a y * g y) -
              ∑ y : Obs, M.trueObsDist b κ a y * fHat y| ≤ (rem : ℝ) * δ := by
            calc
              |(∑ y, M.trueObsDist b κ a y * g y) - ∑ y, M.trueObsDist b κ a y * fHat y|
                = |∑ y, M.trueObsDist b κ a y * (g y - fHat y)| := by
                    rw [← Finset.sum_sub_distrib]
                    apply congrArg abs
                    exact Finset.sum_congr rfl fun y _ ↦ by ring
              _ ≤ ∑ y, |M.trueObsDist b κ a y * (g y - fHat y)| :=
                    Finset.abs_sum_le_sum_abs _ _
              _ = ∑ y, M.trueObsDist b κ a y * |g y - fHat y| :=
                    Finset.sum_congr rfl fun y _ ↦ by
                      rw [abs_mul, abs_of_nonneg (M.trueObs_nonneg b κ a y)]
              _ ≤ ∑ y, M.trueObsDist b κ a y * ((rem : ℝ) * δ) :=
                    Finset.sum_le_sum fun y _ ↦
                      mul_le_mul_of_nonneg_left (hg y) (M.trueObs_nonneg b κ a y)
              _ = (rem : ℝ) * δ := by
                    rw [← Finset.sum_mul, M.trueObs_sum_one, one_mul]
          have htri := abs_sub_le
            (∑ y, M.trueObsDist b κ a y * g y)
            (∑ y, M.trueObsDist b κ a y * fHat y)
            (∑ y, M.tildeObsDist b κ a y * fHat y)
          linarith
        exact ⟨hcomb _ (fun y ↦ (ih _ _).1), hcomb _ (fun y ↦ (ih _ _).2)⟩
      constructor
      · simp only [FactorBeliefSafePlanModel.trueOptVal, FactorBeliefSafePlanModel.tildeOptVal]
        exact abs_sup'_sub_sup'_le (M.admAct κ) (M.admAct_nonempty κ)
          (fun a ha ↦ (hact a ha).1)
      · simp only [FactorBeliefSafePlanModel.tildeGreedyPolicy,
          FactorBeliefSafePlanModel.evalTruePolicy]
        set Q : Act → ℝ := fun a ↦
          ∑ y : Obs, M.tildeObsDist b κ a y *
            M.tildeOptVal rem (M.stepBelief b κ a y) (M.stepInterface κ a y)
        rcases Classical.choose_spec (Finset.exists_mem_eq_sup' (M.admAct_nonempty κ) Q) with
          ⟨ha_mem, ha_eq⟩
        rw [show M.tildeOptVal (rem + 1) b κ = Q _ from ha_eq]
        exact (hact _ ha_mem).2
  have _ : 0 < Γ + 2 * ζ := by linarith
  intro π_tilde V_star V_pi
  have hsafe0 := hsafe H b₀ κ₀
  have hv_le := hdom H b₀ κ₀ π_tilde hsafe0
  have h1 : V_star - V_pi ≤ 1 := by
    linarith [(htrue_bds H b₀ κ₀).2, (heval_bds H b₀ κ₀ π_tilde).1]
  have h2 : V_star - V_pi ≤ 2 * (H : ℝ) * δ := by
    have he1 := (abs_le.mp (hbellman_err H b₀ κ₀).1).2
    have he2 := (abs_le.mp (hbellman_err H b₀ κ₀).2).1
    linarith
  exact ⟨hsafe0, hdom H b₀ κ₀, by linarith, le_min h1 h2⟩

/-- Posterior-driven terminal actions extend the original ABI without changing it. -/
structure PosteriorTerminalPlanModel (R K BState Act Obs Term : Type)
    [Fintype R] [Fintype Obs] (Γ ζ : ℝ) where
  base : FactorBeliefSafePlanModel K BState Act Obs
  prediction : BState → K → CertifiedFactorPrediction R Γ ζ
  termAct : K → Finset Term
  termAct_nonempty : ∀ κ, (termAct κ).Nonempty
  utility : K → R → Term → ℝ
  utility_bounds : ∀ κ x a, 0 ≤ utility κ x a ∧ utility κ x a ≤ 1

/-- Bernoulli readout encodes an expected terminal utility exactly as an extra
observation. It adds one Bellman stage, without observing the hidden root state. -/
def terminalUtilityEmission {R Term : Type} (u : R → Term → ℝ)
    (x : R) (a : Term) (y : Bool) : ℝ := if y then u x a else 1 - u x a

theorem terminalUtilityEmission_stochastic {R Term : Type} (u : R → Term → ℝ)
    (hu : ∀ x a, 0 ≤ u x a ∧ u x a ≤ 1) :
    (∀ x a y, 0 ≤ terminalUtilityEmission u x a y) ∧
      (∀ x a, ∑ y : Bool, terminalUtilityEmission u x a y = 1) := by
  constructor
  · intro x a y
    cases y <;> simp only [terminalUtilityEmission, Bool.false_eq_true, ↓reduceIte]
    · exact sub_nonneg.mpr (hu x a).2
    · exact (hu x a).1
  · intro x a
    simp [terminalUtilityEmission]

noncomputable def PosteriorTerminalPlanModel.withTerminalDecision
    {R K BState Act Obs Term : Type} [Fintype R] [Fintype Obs] {Γ ζ : ℝ}
    (M : PosteriorTerminalPlanModel R K BState Act Obs Term Γ ζ) :
    FactorBeliefSafePlanModel (ℕ × K × Bool) BState (Act ⊕ Term) (Obs ⊕ Bool) := by
  classical
  let terminalObs (b : BState) (κ : K) (a : Term) :=
    (M.prediction b κ).observation (terminalUtilityEmission (M.utility κ)) a
  have ht b κ a := (M.prediction b κ).observation_valid_and_tv
    (terminalUtilityEmission (M.utility κ))
    (terminalUtilityEmission_stochastic (M.utility κ) (M.utility_bounds κ)).1
    (terminalUtilityEmission_stochastic (M.utility κ) (M.utility_bounds κ)).2 a
  refine {
    admAct := fun st ↦ if st.1 = 0 then (M.termAct st.2.1).image Sum.inr
      else (M.base.admAct st.2.1).image Sum.inl
    admAct_nonempty := ?_
    stepInterface := fun st a y ↦ match a, y with
      | .inl a, .inl y => (st.1 - 1, M.base.stepInterface st.2.1 a y, false)
      | .inr _, .inr y => (0, st.2.1, y)
      | _, _ => (0, st.2.1, false)
    stepBelief := fun b st a y ↦ match a, y with
      | .inl a, .inl y => M.base.stepBelief b st.2.1 a y
      | _, _ => b
    trueObsDist := fun b st a y ↦ match a, y with
      | .inl a, .inl y => M.base.trueObsDist b st.2.1 a y
      | .inr a, .inr y => (terminalObs b st.2.1 a).1 y
      | _, _ => 0
    trueObs_nonneg := ?_
    trueObs_sum_one := ?_
    tildeObsDist := fun b st a y ↦ match a, y with
      | .inl a, .inl y => M.base.tildeObsDist b st.2.1 a y
      | .inr a, .inr y => (terminalObs b st.2.1 a).2 y
      | _, _ => 0
    tildeObs_nonneg := ?_
    tildeObs_sum_one := ?_
    termUtil := fun st ↦ if st.2.2 then 1 else 0
    termUtil_bounds := ?_ }
  · intro st
    split_ifs
    · exact (M.termAct_nonempty st.2.1).image _
    · exact (M.base.admAct_nonempty st.2.1).image _
  · intro b st a y
    cases a <;> cases y
    · exact M.base.trueObs_nonneg _ _ _ _
    · exact le_rfl
    · exact le_rfl
    · exact (ht _ _ _).1 _ |>.1
  · intro b st a
    cases a with
    | inl a => simpa [Fintype.sum_sum_type] using M.base.trueObs_sum_one b st.2.1 a
    | inr a => simpa [Fintype.sum_sum_type] using (ht b st.2.1 a).2.1
  · intro b st a y
    cases a <;> cases y
    · exact M.base.tildeObs_nonneg _ _ _ _
    · exact le_rfl
    · exact le_rfl
    · exact (ht _ _ _).1 _ |>.2
  · intro b st a
    cases a with
    | inl a => simpa [Fintype.sum_sum_type] using M.base.tildeObs_sum_one b st.2.1 a
    | inr a => simpa [Fintype.sum_sum_type] using (ht b st.2.1 a).2.2.1
  · intro st
    cases st.2.2 <;> norm_num

/-- The final-stage action value is exactly posterior expected utility. -/
theorem PosteriorTerminalPlanModel.terminal_action_value
    {R K BState Act Obs Term : Type} [Fintype R] [Fintype Obs] {Γ ζ : ℝ}
    (M : PosteriorTerminalPlanModel R K BState Act Obs Term Γ ζ)
    (b : BState) (κ : K) (a : Term) :
    let P := M.withTerminalDecision
    (∑ y : Obs ⊕ Bool, P.trueObsDist b (0, κ, false) (.inr a) y *
      P.termUtil (P.stepInterface (0, κ, false) (.inr a) y)) =
        ∑ x, (M.prediction b κ).trueLaw x * M.utility κ x a ∧
    (∑ y : Obs ⊕ Bool, P.tildeObsDist b (0, κ, false) (.inr a) y *
      P.termUtil (P.stepInterface (0, κ, false) (.inr a) y)) =
        ∑ x, (M.prediction b κ).roundedLaw x * M.utility κ x a := by
  simp [withTerminalDecision, CertifiedFactorPrediction.observation,
    terminalUtilityEmission, Fintype.sum_sum_type]

/-- At horizon zero of the original experiment, the extra stage chooses an
admissible terminal action maximizing utility under the rounded posterior. -/
theorem PosteriorTerminalPlanModel.terminal_greedy_argmax
    {R K BState Act Obs Term : Type} [Fintype R] [Fintype Obs] {Γ ζ : ℝ}
    (M : PosteriorTerminalPlanModel R K BState Act Obs Term Γ ζ) (b : BState) (κ : K) :
    let P := M.withTerminalDecision
    ∃ a ∈ M.termAct κ, ∃ next : Obs ⊕ Bool → SafePlanPolicy (Act ⊕ Term) (Obs ⊕ Bool) 0,
      P.tildeGreedyPolicy 1 b (0, κ, false) = .step (.inr a) next ∧
      ∀ a' ∈ M.termAct κ,
        (∑ x, (M.prediction b κ).roundedLaw x * M.utility κ x a') ≤
          ∑ x, (M.prediction b κ).roundedLaw x * M.utility κ x a := by
  classical
  intro P
  let Q : Act ⊕ Term → ℝ := fun a ↦ ∑ y : Obs ⊕ Bool,
    P.tildeObsDist b (0, κ, false) a y *
      P.tildeOptVal 0 (P.stepBelief b (0, κ, false) a y) (P.stepInterface (0, κ, false) a y)
  let pick := Classical.choose (Finset.exists_mem_eq_sup' (P.admAct_nonempty (0, κ, false)) Q)
  have hpick := Classical.choose_spec (Finset.exists_mem_eq_sup' (P.admAct_nonempty (0, κ, false)) Q)
  have hmem : pick ∈ (M.termAct κ).image Sum.inr := by
    have hmem0 : pick ∈ P.admAct (0, κ, false) := hpick.1
    exact hmem0
  obtain ⟨a, ha, hea⟩ := Finset.mem_image.mp hmem
  have hQ a : Q (.inr a) = ∑ x, (M.prediction b κ).roundedLaw x * M.utility κ x a := by
    simpa [Q, FactorBeliefSafePlanModel.tildeOptVal] using (M.terminal_action_value b κ a).2
  refine ⟨a, ha, (fun _ ↦ .stop), ?_, fun a' ha' ↦ ?_⟩
  · change SafePlanPolicy.step pick (fun _ ↦ .stop) = SafePlanPolicy.step (.inr a) (fun _ ↦ .stop)
    rw [hea]
  · rw [← hQ a', ← hQ a, hea]
    calc Q (.inr a') ≤ (P.admAct (0, κ, false)).sup' (P.admAct_nonempty _) Q :=
        Finset.le_sup' Q (by exact Finset.mem_image_of_mem Sum.inr ha')
      _ = Q pick := hpick.2

/-- Adding the posterior-driven terminal decision yields the `H + 1` bound. -/
theorem thm2C_2_posterior_terminal_safe_planning_regret_bound
    {R K BState Act Obs Term : Type} [Fintype R] [Fintype Obs] {Γ ζ : ℝ}
    (M : PosteriorTerminalPlanModel R K BState Act Obs Term Γ ζ)
    (hΓ : 0 < Γ) (hζ : 0 ≤ ζ)
    (htv : ∀ b κ, ∀ a ∈ M.base.admAct κ,
      globalTvDist (M.base.trueObsDist b κ a) (M.base.tildeObsDist b κ a) ≤
        Real.tanh ((Γ + 2 * ζ) / 4)) (H : ℕ) (b : BState) (κ : K) :
    let P := M.withTerminalDecision
    let st := (H, κ, false)
    let π := P.tildeGreedyPolicy (H + 1) b st
    π.AllPathsSafe P st ∧
      (∀ π' : SafePlanPolicy (Act ⊕ Term) (Obs ⊕ Bool) (H + 1), π'.AllPathsSafe P st →
        P.evalTruePolicy b st π' ≤ P.trueOptVal (H + 1) b st) ∧
      0 ≤ P.trueOptVal (H + 1) b st - P.evalTruePolicy b st π ∧
      P.trueOptVal (H + 1) b st - P.evalTruePolicy b st π ≤
        min 1 (2 * ((H : ℝ) + 1) * Real.tanh ((Γ + 2 * ζ) / 4)) := by
  classical
  intro P st π
  have hpred b st a (ha : a ∈ P.admAct st) :
      globalTvDist (P.trueObsDist b st a) (P.tildeObsDist b st a) ≤
        Real.tanh ((Γ + 2 * ζ) / 4) := by
    cases a with
    | inl a =>
      have ha' : a ∈ M.base.admAct st.2.1 := by
        by_cases hz : st.1 = 0
        · simp [P, PosteriorTerminalPlanModel.withTerminalDecision, hz] at ha
        · simpa [P, PosteriorTerminalPlanModel.withTerminalDecision, hz] using ha
      simpa [P, PosteriorTerminalPlanModel.withTerminalDecision, globalTvDist,
        Fintype.sum_sum_type] using htv b st.2.1 a ha'
    | inr a =>
      have ht := (M.prediction b st.2.1).observation_valid_and_tv
        (terminalUtilityEmission (M.utility st.2.1))
        (terminalUtilityEmission_stochastic _ (M.utility_bounds st.2.1)).1
        (terminalUtilityEmission_stochastic _ (M.utility_bounds st.2.1)).2 a
      simpa [P, PosteriorTerminalPlanModel.withTerminalDecision, globalTvDist,
        Fintype.sum_sum_type] using ht.2.2.2
  simpa only [Nat.cast_add, Nat.cast_one] using
    thm2C_2_safe_planning_regret_bound P hΓ hζ hpred (H + 1) b st

/-- The terminal extension with actual certified root predictions and stochastic
emissions has no black-box observation-TV hypothesis. Use
`certifiedFactorElimPrediction` for each history's constructive certificate. -/
theorem thm2C_2_constructive_emission_terminal_planning_regret_bound
    {R K BState Act Obs Term : Type} [Fintype R] [Fintype Obs] {Γ ζ : ℝ}
    (hΓ : 0 < Γ) (hζ : 0 ≤ ζ)
    (pred : BState → K → CertifiedFactorPrediction R Γ ζ)
    (adm : K → Finset Act) (hne : ∀ κ, (adm κ).Nonempty)
    (stepK : K → Act → Obs → K) (stepB : BState → K → Act → Obs → BState)
    (emit : R → Act → Obs → ℝ) (hnn : ∀ x a y, 0 ≤ emit x a y)
    (hsum : ∀ x a, ∑ y, emit x a y = 1)
    (termAct : K → Finset Term) (hterm : ∀ κ, (termAct κ).Nonempty)
    (u : K → R → Term → ℝ) (hu : ∀ κ x a, 0 ≤ u κ x a ∧ u κ x a ≤ 1)
    (H : ℕ) (b : BState) (κ : K) :
    let M : PosteriorTerminalPlanModel R K BState Act Obs Term Γ ζ :=
      ⟨FactorBeliefSafePlanModel.ofFactorPrediction pred adm hne stepK stepB emit hnn hsum
        (fun _ ↦ 0) (fun _ ↦ ⟨le_rfl, by norm_num⟩), pred, termAct, hterm, u, hu⟩
    let P := M.withTerminalDecision
    let st := (H, κ, false)
    let π := P.tildeGreedyPolicy (H + 1) b st
    π.AllPathsSafe P st ∧
      0 ≤ P.trueOptVal (H + 1) b st - P.evalTruePolicy b st π ∧
      P.trueOptVal (H + 1) b st - P.evalTruePolicy b st π ≤
        min 1 (2 * ((H : ℝ) + 1) * Real.tanh ((Γ + 2 * ζ) / 4)) := by
  intro M P st π
  have ht b κ a (_ha : a ∈ M.base.admAct κ) :
      globalTvDist (M.base.trueObsDist b κ a) (M.base.tildeObsDist b κ a) ≤
        Real.tanh ((Γ + 2 * ζ) / 4) :=
    ((pred b κ).observation_valid_and_tv emit hnn hsum a).2.2.2
  have h := thm2C_2_posterior_terminal_safe_planning_regret_bound M hΓ hζ ht H b κ
  exact ⟨h.1, h.2.2⟩

/-- Pre-elimination evidence may mention variables absent from the root separator.
The owning factor's mask is clamped first; constructive elimination then certifies
the conditioned root law with the full `Γ + 2 ζ` TV bound. -/
theorem thm2C_2_preElimination_evidence_conditioned_tv_bound
    {n D m : ℕ} (hD : 1 ≤ D) (hm : 1 ≤ m)
    (scope : Fin m → Finset (Fin n))
    (K_loc : (j : Fin m) → BagAssign n D (scope j) → ℝ)
    (hK_loc : ∀ j u, 0 ≤ K_loc j u)
    (z_traj : ℕ → (j : Fin m) → BagAssign n D (scope j) → ℕ)
    {Γ ζ : ℝ} (hΓ : 0 < Γ) (hζ : 0 ≤ ζ)
    (ℓ₀ : (j : Fin m) → BagAssign n D (scope j) → ℝ)
    (U_step : ℕ → Finset (Fin m))
    (Δ_step : ℕ → (j : Fin m) → BagAssign n D (scope j) → ℝ) (t : ℕ)
    {rootSep rootElim : Finset (Fin n)} {rootFactors : Finset (Fin m)}
    (E : FactorElimTree scope rootSep rootElim rootFactors)
    (huniv_vars : rootSep ∪ rootElim = Finset.univ) (huniv_facs : rootFactors = Finset.univ)
    (hquota : E.quotaSum ≤ ζ) (owner : Fin m) (Ev : Finset (BagAssign n D (scope owner)))
    (hpositive : ((activeSupportFinset (fun j ↦ restrictGlobalToBag (scope j))
      (fun x : VarAssign n D ↦ ∏ j : Fin m, K_loc j (restrictGlobalToBag (scope j) x))
      (z_traj t)).filter fun x ↦ restrictGlobalToBag (scope owner) x ∈ Ev).Nonempty) :
    let proj := fun j ↦ restrictGlobalToBag (D := D) (scope j)
    let K := fun x : VarAssign n D ↦ ∏ j : Fin m, K_loc j (proj j x)
    let z_clamped := fun s ↦ clampEvidenceMask (z_traj s) owner Ev
    ∃ hclamped : (activeSupportFinset proj K (z_clamped t)).Nonempty,
      let P := certifiedFactorElimPrediction hD hm scope K_loc hK_loc z_clamped hΓ hζ
        ℓ₀ U_step Δ_step t E huniv_vars huniv_facs hquota hclamped
      P.trueLaw = pushforwardDist (restrictGlobalToBag rootSep)
        (condEventDist (Finset.univ.filter fun x ↦ proj owner x ∈ Ev)
          (factorPosterior proj K (z_traj t) (trueLogPot ℓ₀ U_step Δ_step t))) ∧
        globalTvDist P.trueLaw P.roundedLaw ≤ Real.tanh ((Γ + 2 * ζ) / 4) := by
  classical
  intro proj K z_clamped
  rcases hpositive with ⟨x, hx⟩
  obtain ⟨hxS, hxE⟩ := Finset.mem_filter.mp hx
  have hclamped : (activeSupportFinset proj K (z_clamped t)).Nonempty := by
    refine ⟨x, (mem_activeSupportFinset_iff _ _ _ _).mpr ?_⟩
    obtain ⟨hKx, hzx⟩ := (mem_activeSupportFinset_iff _ _ _ _).mp hxS
    exact ⟨hKx, (clampEvidenceMask_zero_iff proj (z_traj t) owner Ev x).mpr ⟨hzx, hxE⟩⟩
  refine ⟨hclamped, ?_, ?_⟩
  · change pushforwardDist (restrictGlobalToBag rootSep)
      (factorPosterior proj K (clampEvidenceMask (z_traj t) owner Ev)
        (trueLogPot ℓ₀ U_step Δ_step t)) = _
    rw [factorPosterior_preElimination_clamp_eq_conditioning proj
      (fun x ↦ Finset.prod_nonneg fun j _ ↦ hK_loc j (proj j x))
      (z_traj t) (trueLogPot ℓ₀ U_step Δ_step t) ⟨x, hxS⟩ owner Ev]
  · exact CertifiedFactorPrediction.tv_bound _

end PositiveConditioningAndSafePlanning

end AlayaFormal.OnlineState
