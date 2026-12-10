module

public import AlayaFormal.SharedCost.ParameterizedCone
public import Mathlib.Analysis.SpecialFunctions.ExpDeriv
public import Mathlib.Data.Fintype.Pi
public import Mathlib.Data.Fintype.Powerset
public import Mathlib.Data.Fintype.Card
public import Mathlib.Order.Interval.Finset.Nat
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

/-- Horizon-free summable adaptive quantization step size `δ_t = Γ / (2 q_t t (t + 1))` (Eq. 4.1e). -/
noncomputable def adaptiveStepSize (Γ : ℝ) (q s : ℕ) : ℝ :=
  Γ / (2 * (q : ℝ) * (s : ℝ) * ((s : ℝ) + 1))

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

end AlayaFormal.OnlineState
