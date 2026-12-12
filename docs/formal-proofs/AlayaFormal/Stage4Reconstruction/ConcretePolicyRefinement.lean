module

public import Mathlib

@[expose] public section

namespace AlayaFormal.Stage4Reconstruction.ConcretePolicyRefinement

/-! Fixed concrete policies and normalized nested grids.  Monotonicity over the
relaxed candidate set needs a premise on surviving spurious candidates as well
as feasible ones.  Replay equality is checked explicitly, never inferred from
feasibility.  The counterexample below records the missing monotonicity premise.
This single module keeps the requested theorem family and its executable
counterexamples together; no runtime policy or manuscript assertion is assumed. -/

open scoped BigOperators

section ConcretePolicies

variable {P : Type*} [DecidableEq P]

def minVal (S : Finset P) (val : P → ℚ) : WithTop ℚ :=
  S.inf (fun z => (val z : WithTop ℚ))

def optimalLayer (S : Finset P) (low : P → ℚ) : Finset P :=
  S.filter (fun z => (low z : WithTop ℚ) = minVal S low)

omit [DecidableEq P] in
@[simp] theorem minVal_empty (val : P → ℚ) : minVal ∅ val = ⊤ := by
  simp [minVal]

omit [DecidableEq P] in
theorem g1_sound_lower_bound (S F : Finset P) (low v : P → ℚ)
    (cover : F ⊆ S) (sound : ∀ z ∈ F, low z ≤ v z) :
    minVal S low ≤ minVal F v := by
  apply Finset.le_inf
  intro z hz
  exact (Finset.inf_le (cover hz)).trans (WithTop.coe_le_coe.mpr (sound z hz))

omit [DecidableEq P] in
/-- The premise ranges over every surviving candidate, including spurious ones. -/
theorem g1_lower_bound_monotone (S T : Finset P) (low next : P → ℚ)
    (nested : T ⊆ S) (mono : ∀ z ∈ T, low z ≤ next z) :
    minVal S low ≤ minVal T next := by
  apply Finset.le_inf
  intro z hz
  exact (Finset.inf_le (nested hz)).trans (WithTop.coe_le_coe.mpr (mono z hz))

omit [DecidableEq P] in
theorem g1_sequence_sound_and_monotone (Z : ℕ → Finset P)
    (F : Finset P) (low : ℕ → P → ℚ) (v : P → ℚ)
    (cover : ∀ r, F ⊆ Z r) (nested : ∀ r, Z (r + 1) ⊆ Z r)
    (sound : ∀ r z, z ∈ F → low r z ≤ v z)
    (mono : ∀ r z, z ∈ Z (r + 1) → low r z ≤ low (r + 1) z) (r : ℕ) :
    minVal (Z r) (low r) ≤ minVal (Z (r + 1)) (low (r + 1)) ∧
      minVal (Z r) (low r) ≤ minVal F v :=
  ⟨g1_lower_bound_monotone _ _ _ _ (nested r) (mono r),
    g1_sound_lower_bound _ _ _ _ (cover r) (sound r)⟩

omit [DecidableEq P] in
theorem g1_certification_closure (S F : Finset P) (low v : P → ℚ)
    (cover : F ⊆ S) (sound : ∀ z ∈ F, low z ≤ v z) (z : P)
    (optimal : z ∈ optimalLayer S low) (feasible : z ∈ F)
    (replay : v z = low z) :
    (v z : WithTop ℚ) = minVal S low ∧ (v z : WithTop ℚ) = minVal F v := by
  have exactLower : (v z : WithTop ℚ) = minVal S low := by
    rw [replay]
    exact (Finset.mem_filter.mp optimal).2
  refine ⟨exactLower, le_antisymm ?_ (Finset.inf_le feasible)⟩
  rw [exactLower]
  exact g1_sound_lower_bound S F low v cover sound

omit [DecidableEq P] in
theorem g1_infeasibility_closure (S F : Finset P) (cover : F ⊆ S)
    (empty : S = ∅) : F = ∅ := by
  subst S
  exact Finset.subset_empty.mp cover

/-- A feasible-only monotonicity premise cannot control the relaxed minimum. -/
theorem feasible_only_monotonicity_is_insufficient :
    let Z : Finset Bool := {false, true}
    let F : Finset Bool := {true}
    let low : ℕ → Bool → ℚ := fun r z => if z then 0 else -(r : ℚ)
    (F ⊆ Z) ∧ (∀ r z, z ∈ F → low r z ≤ low (r + 1) z ∧ low r z ≤ 0) ∧
      minVal Z (low 1) < minVal Z (low 0) := by
  norm_num [minVal, Finset.subset_iff]
  exact WithTop.coe_lt_coe.mpr (by norm_num : (-1 : ℚ) < 0)

def soundCut (F S : Finset P) (low : P → ℚ) (cut : Finset P) : Prop :=
  Disjoint F cut ∧ ∃ z ∈ (optimalLayer S low \ F) ∩ cut, True

instance (F S : Finset P) (low : P → ℚ) (cut : Finset P) :
    Decidable (soundCut F S low cut) := inferInstanceAs
      (Decidable (Disjoint F cut ∧ ∃ z ∈ (optimalLayer S low \ F) ∩ cut, True))

theorem g2_sound_cut_preserves_coverage (F S cut : Finset P)
    (cover : F ⊆ S) (sound : Disjoint F cut) : F ⊆ S \ cut ∧ S \ cut ⊆ S := by
  refine ⟨?_, Finset.sdiff_subset⟩
  intro z hz
  exact Finset.mem_sdiff.mpr ⟨cover hz, fun hc => Finset.disjoint_left.mp sound hz hc⟩

theorem g2_spurious_candidate_strict_decrease (F S cut : Finset P)
    (low : P → ℚ) (valid : soundCut F S low cut) :
    ((S \ cut) \ F).card + 1 ≤ (S \ F).card := by
  obtain ⟨z, hz, _⟩ := valid.2
  obtain ⟨hopt, hcut⟩ := Finset.mem_inter.mp hz
  obtain ⟨hzG, hzF⟩ := Finset.mem_sdiff.mp hopt
  have hzS := (Finset.mem_filter.mp hzG).1
  have strict : (S \ cut) \ F ⊂ S \ F := by
    apply Finset.ssubset_iff_subset_ne.mpr
    refine ⟨?_, ?_⟩
    · intro a ha
      obtain ⟨has, haf⟩ := Finset.mem_sdiff.mp ha
      exact Finset.mem_sdiff.mpr ⟨(Finset.mem_sdiff.mp has).1, haf⟩
    · intro heq
      have hz' : z ∈ (S \ cut) \ F := heq.symm ▸ Finset.mem_sdiff.mpr ⟨hzS, hzF⟩
      exact (Finset.mem_sdiff.mp (Finset.mem_sdiff.mp hz').1).2 hcut
  exact Nat.succ_le_of_lt (Finset.card_lt_card strict)

theorem g2_elimination_round_bound (Z : ℕ → Finset P) (F : Finset P)
    (low : ℕ → P → ℚ) (cuts : ℕ → Finset P) (N : ℕ)
    (valid : ∀ r < N, soundCut F (Z r) (low r) (cuts r))
    (transition : ∀ r < N, Z (r + 1) = Z r \ cuts r) :
    N + (Z N \ F).card ≤ (Z 0 \ F).card := by
  induction N with
  | zero => simp
  | succ N ih =>
    have prior := ih (fun r hr => valid r (by omega))
      (fun r hr => transition r (by omega))
    have step := g2_spurious_candidate_strict_decrease F (Z N) (cuts N) (low N)
      (valid N (by omega))
    rw [← transition N (by omega)] at step
    omega

inductive Proposal (P : Type*) where
  | certify : P → Proposal P
  | cut : Finset P → Proposal P
  | tighten : P → Proposal P

inductive RefinementResult (P : Type*) where
  | certified : P → RefinementResult P
  | infeasible : RefinementResult P
  | rejected : RefinementResult P
  | exhausted : RefinementResult P
  deriving DecidableEq

/-- A tightening without elimination must improve a loose minimizer in a
wholly feasible optimal layer. A cut can also improve any surviving values. -/
def validRoundProposal (F S : Finset P) (low next v : P → ℚ) : Proposal P → Bool
  | .certify z => decide (z ∈ optimalLayer S low ∧ z ∈ F ∧ v z = low z)
  | .cut cut => decide (soundCut F S low cut)
  | .tighten z => decide (optimalLayer S low ⊆ F ∧ z ∈ optimalLayer S low ∧
      low z < next z ∧ next z ≤ v z)

def validProposal (F S : Finset P) (low v : P → ℚ) : Proposal P → Bool :=
  validRoundProposal F S low low v

/-- A feasible-only singleton may have a loose lower value and no valid next step. -/
theorem feasible_membership_does_not_imply_replay :
    true ∈ optimalLayer ({true} : Finset Bool) (fun _ => 0) ∧
    (∀ z ∈ ({true} : Finset Bool), (0 : ℚ) ≤ 1) ∧
    (∀ p : Proposal Bool, validProposal {true} {true} (fun _ => 0) (fun _ => 1) p = false) := by
  refine ⟨?_, ?_, ?_⟩
  · norm_num [optimalLayer, minVal]
  · simp
  · intro p
    cases p <;> simp [validProposal, validRoundProposal, soundCut, optimalLayer, minVal]

inductive RefinementStep (P : Type*) where
  | done : RefinementResult P → RefinementStep P
  | advance : Finset P → RefinementStep P
  deriving DecidableEq

def refinementStep (F S : Finset P) (low next v : P → ℚ) (p : Proposal P) :
    RefinementStep P :=
  if S = ∅ then .done .infeasible
  else if validRoundProposal F S low next v p then
    match p with
    | .certify z => .done (.certified z)
    | .cut cut => .advance (S \ cut)
    | .tighten _ => .advance S
  else .done .rejected

/-- Each accepted transition consumes one unit. The terminal check is free. -/
def runRefinementSeq (F : Finset P) (low : ℕ → P → ℚ) (v : P → ℚ)
    (propose : ℕ → Finset P → Proposal P) : ℕ → ℕ → Finset P → RefinementResult P
  | fuel, r, S =>
    match refinementStep F S (low r) (low (r + 1)) v (propose r S) with
    | .done result => result
    | .advance T =>
      match fuel with
      | 0 => .exhausted
      | fuel + 1 => runRefinementSeq F low v propose fuel (r + 1) T

/-- With fixed values only eliminations can consume fuel. -/
def runRefinement (F : Finset P) (low v : P → ℚ)
    (propose : Finset P → Proposal P) (fuel : ℕ) (S : Finset P) : RefinementResult P :=
  runRefinementSeq F (fun _ => low) v (fun _ => propose) fuel 0 S

def ClosedResult (F : Finset P) (v : P → ℚ) : RefinementResult P → Prop
  | .certified z => z ∈ F ∧ (v z : WithTop ℚ) = minVal F v
  | .infeasible => F = ∅
  | .rejected => False
  | .exhausted => False

/-- Reachability follows exactly the validated, nonterminal executable steps. -/
inductive RefinementReachable (Z F : Finset P) (low : ℕ → P → ℚ) (v : P → ℚ)
    (propose : ℕ → Finset P → Proposal P) : ℕ → Finset P → Prop where
  | start : RefinementReachable Z F low v propose 0 Z
  | advance {r S T} (prior : RefinementReachable Z F low v propose r S)
      (step : refinementStep F S (low r) (low (r + 1)) v (propose r S) = .advance T) :
      RefinementReachable Z F low v propose (r + 1) T

/-- Strictly increasing rationals need not reach their upper bound. Count
the remaining valuation levels for each feasible candidate instead. -/
def remainingLevels (F : Finset P) (levels : P → Finset ℚ) (low : P → ℚ) : ℕ :=
  ∑ z ∈ F, ((levels z).filter fun q => low z < q).card

omit [DecidableEq P] in
theorem remainingLevels_progress (F : Finset P) (levels : P → Finset ℚ)
    (low next : P → ℚ) (mono : ∀ z ∈ F, low z ≤ next z) :
    remainingLevels F levels next ≤ remainingLevels F levels low ∧
    ∀ z ∈ F, low z < next z → next z ∈ levels z →
      remainingLevels F levels next < remainingLevels F levels low := by
  have sub (z : P) (hz : z ∈ F) :
      (levels z).filter (fun q => next z < q) ⊆ (levels z).filter (fun q => low z < q) := by
    intro q hq
    obtain ⟨mem, gt⟩ := Finset.mem_filter.mp hq
    exact Finset.mem_filter.mpr ⟨mem, (mono z hz).trans_lt gt⟩
  refine ⟨Finset.sum_le_sum fun z hz => Finset.card_le_card (sub z hz), ?_⟩
  intro z hz inc mem
  refine Finset.sum_lt_sum (fun a ha => Finset.card_le_card (sub a ha)) ⟨z, hz, ?_⟩
  apply Finset.card_lt_card
  refine ⟨sub z hz, fun rev => ?_⟩
  exact (lt_irrefl (next z)) (Finset.mem_filter.mp (rev (Finset.mem_filter.mpr ⟨mem, inc⟩))).2

/-- Each reachable nonempty state requires tight replay, a witnessed sound
cut, or a strict tightening. Only steps without a cut need finite tightening
targets. Cuts may change values subject to soundness on feasible candidates
and monotonicity on all survivors, including spurious ones. -/
theorem g2_runRefinementSeq_terminates (Z F : Finset P) (low : ℕ → P → ℚ) (v : P → ℚ)
    (propose : ℕ → Finset P → Proposal P) (levels : P → Finset ℚ)
    (cover : F ⊆ Z) (sound : ∀ r z, z ∈ F → low r z ≤ v z)
    (mono : ∀ r T, RefinementReachable Z F low v propose (r + 1) T →
      ∀ z ∈ T, low r z ≤ low (r + 1) z)
    (complete : ∀ r S, RefinementReachable Z F low v propose r S →
      F ⊆ S → S ⊆ Z → S.Nonempty →
      validRoundProposal F S (low r) (low (r + 1)) v (propose r S) = true)
    (finiteTargets : ∀ r S z, RefinementReachable Z F low v propose r S →
      S.Nonempty → propose r S = .tighten z → low (r + 1) z ∈ levels z)
    (fuel : ℕ) (budget : (Z \ F).card + remainingLevels F levels (low 0) ≤ fuel) :
    ClosedResult F v (runRefinementSeq F low v propose fuel 0 Z) := by
  suffices run : ∀ n r S, RefinementReachable Z F low v propose r S →
      F ⊆ S → S ⊆ Z → (S \ F).card + remainingLevels F levels (low r) ≤ n →
      ClosedResult F v (runRefinementSeq F low v propose n r S) from
    run fuel 0 Z .start cover (Finset.Subset.refl _) budget
  intro n
  induction n using Nat.strong_induction_on with
  | ind n ih =>
    intro r S reach kept within bound
    by_cases empty : S = ∅
    · simpa [runRefinementSeq, refinementStep, empty, ClosedResult] using
        g1_infeasibility_closure S F kept empty
    have nonempty := Finset.nonempty_iff_ne_empty.mpr empty
    have ok := complete r S reach kept within nonempty
    have advance (T : Finset P)
        (step : refinementStep F S (low r) (low (r + 1)) v (propose r S) = .advance T)
        (retained : F ⊆ T) (nested : T ⊆ S)
        (progress : (T \ F).card < (S \ F).card ∨
          T = S ∧ ∃ z ∈ F, low r z < low (r + 1) z ∧ low (r + 1) z ∈ levels z) :
        ClosedResult F v (runRefinementSeq F low v propose n r S) := by
      have reached := reach.advance step
      obtain ⟨weak, strict⟩ := remainingLevels_progress F levels (low r) (low (r + 1))
        (fun z hz => mono r T reached z (retained hz))
      have drop : (T \ F).card + remainingLevels F levels (low (r + 1)) < n := by
        rcases progress with cut | ⟨rfl, z, hz, inc, mem⟩
        · omega
        · have lt := strict z hz inc mem
          omega
      cases n with
      | zero => omega
      | succ n =>
        rw [runRefinementSeq, step]
        exact ih n (Nat.lt_succ_self _) (r + 1) T reached retained (nested.trans within)
          (Nat.le_of_lt_succ drop)
    cases hp : propose r S with
    | certify z =>
      rw [hp] at ok
      have hz : z ∈ optimalLayer S (low r) ∧ z ∈ F ∧ v z = low r z := by
        simpa [validRoundProposal] using ok
      rw [runRefinementSeq]
      simp only [refinementStep, empty, hp, ok, ↓reduceIte]
      exact ⟨hz.2.1, (g1_certification_closure S F (low r) v kept (sound r) z
        hz.1 hz.2.1 hz.2.2).2⟩
    | cut cut =>
      rw [hp] at ok
      have hc : soundCut F S (low r) cut := by simpa [validRoundProposal] using ok
      obtain ⟨retained, nested⟩ := g2_sound_cut_preserves_coverage F S cut kept hc.1
      refine advance (S \ cut) ?_ retained nested
        (.inl (g2_spurious_candidate_strict_decrease F S cut (low r) hc))
      simp [refinementStep, empty, hp, ok]
    | tighten z =>
      rw [hp] at ok
      have hz : optimalLayer S (low r) ⊆ F ∧ z ∈ optimalLayer S (low r) ∧
          low r z < low (r + 1) z ∧ low (r + 1) z ≤ v z := by
        simpa [validRoundProposal] using ok
      refine advance S ?_ kept (Finset.Subset.refl _)
        (.inr ⟨rfl, z, hz.1 hz.2.1, hz.2.2.1, finiteTargets r S z reach nonempty hp⟩)
      simp [refinementStep, empty, hp, ok]

theorem g2_round_dependent_finite_termination (Z F : Finset P) (low : ℕ → P → ℚ)
    (v : P → ℚ) (propose : ℕ → Finset P → Proposal P) (levels : P → Finset ℚ)
    (cover : F ⊆ Z) (sound : ∀ r z, z ∈ F → low r z ≤ v z)
    (mono : ∀ r T, RefinementReachable Z F low v propose (r + 1) T →
      ∀ z ∈ T, low r z ≤ low (r + 1) z)
    (complete : ∀ r S, RefinementReachable Z F low v propose r S → S.Nonempty →
      validRoundProposal F S (low r) (low (r + 1)) v (propose r S) = true)
    (finiteTargets : ∀ r S z, RefinementReachable Z F low v propose r S →
      S.Nonempty → propose r S = .tighten z → low (r + 1) z ∈ levels z) :
    ClosedResult F v (runRefinementSeq F low v propose
      ((Z \ F).card + remainingLevels F levels (low 0)) 0 Z) :=
  g2_runRefinementSeq_terminates Z F low v propose levels cover sound mono
    (fun r S reach _ _ => complete r S reach) finiteTargets _ le_rfl

/-- The constant sequence has no higher levels, so the original bound suffices. -/
theorem g2_runRefinement_terminates (Z F : Finset P) (low v : P → ℚ)
    (sound : ∀ z ∈ F, low z ≤ v z) (propose : Finset P → Proposal P)
    (complete : ∀ S, F ⊆ S → S ⊆ Z → S.Nonempty →
      validProposal F S low v (propose S) = true)
    (fuel : ℕ) (S : Finset P) (cover : F ⊆ S) (within : S ⊆ Z)
    (budget : (S \ F).card ≤ fuel) :
    ClosedResult F v (runRefinement F low v propose fuel S) := by
  refine g2_runRefinementSeq_terminates S F (fun _ => low) v (fun _ => propose)
    (fun z => {low z}) cover (fun _ => sound) (fun _ _ _ _ _ => le_rfl)
    (fun _ T _ kept nested => complete T kept (nested.trans within)) ?_ fuel ?_
  · intro r T z _ _ _
    exact Finset.mem_singleton_self _
  · simpa [remainingLevels, Finset.filter_singleton] using budget

theorem g2_finite_termination (Z F : Finset P) (low v : P → ℚ)
    (cover : F ⊆ Z) (sound : ∀ z ∈ F, low z ≤ v z)
    (propose : Finset P → Proposal P)
    (complete : ∀ S, F ⊆ S → S ⊆ Z → S.Nonempty →
      validProposal F S low v (propose S) = true) :
    ClosedResult F v (runRefinement F low v propose (Z \ F).card Z) :=
  g2_runRefinement_terminates Z F low v sound propose complete
    (Z \ F).card Z cover (Finset.Subset.refl _) le_rfl

def exampleValue (z : Bool) : ℚ := if z then 1 else 0

def exampleProposal (S : Finset Bool) : Proposal Bool :=
  if false ∈ S then .cut {false} else .certify true

def exampleRoundLow (r : ℕ) (z : Bool) : ℚ :=
  if z then (if r = 0 then 0 else 1) else -1

/-- Here a = true and b = false. Cutting b and tightening a take one
transition together. Freezing the initial valuation rejects the replay. -/
theorem runRefinementSeq_cut_and_tighten_witness :
    let F : Finset Bool := {true}
    let Z : Finset Bool := {false, true}
    let low := exampleRoundLow
    let v := exampleValue
    let propose := fun (_ : ℕ) => exampleProposal
    low 0 true = 0 ∧ low 0 false = -1 ∧
    refinementStep F Z (low 0) (low 1) v (propose 0 Z) = .advance F ∧
    low 1 true = 1 ∧ v true = low 1 true ∧
    runRefinementSeq F low v propose 0 1 F = .certified true ∧
    runRefinementSeq F low v propose 1 0 Z = .certified true ∧
    (v true : WithTop ℚ) = minVal F (low 1) ∧
    minVal F (low 1) = minVal F v ∧ minVal F v = 1 ∧
    runRefinement F (low 0) v exampleProposal 1 Z = .rejected := by
  decide

/-- Without a cut, a strict tightening consumes fuel and a stutter is rejected. -/
theorem runRefinementSeq_tightening_witness :
    let F : Finset Bool := {true}
    let propose := fun (r : ℕ) (_ : Finset Bool) =>
      if r = 0 then Proposal.tighten true else .certify true
    runRefinementSeq F exampleRoundLow exampleValue propose 1 0 F = .certified true ∧
    runRefinementSeq F exampleRoundLow exampleValue propose 0 0 F = .exhausted ∧
    runRefinementSeq F (fun _ => exampleRoundLow 0) exampleValue propose 1 0 F = .rejected := by
  decide

theorem runRefinement_positive_certification_witness :
    runRefinement {true} exampleValue exampleValue exampleProposal 1 {false, true} =
      .certified true ∧
    ClosedResult {true} exampleValue (.certified true) := by
  constructor
  · decide
  · norm_num [ClosedResult, minVal, exampleValue]

theorem runRefinement_rejects_unsound_cut_witness :
    validProposal ({true} : Finset Bool) {false, true} exampleValue exampleValue
      (.cut {false, true}) = false ∧
    runRefinement {true} exampleValue exampleValue (fun _ => .cut {false, true})
      1 {false, true} = .rejected := by
  decide

theorem runRefinement_positive_infeasibility_witness :
    runRefinement (∅ : Finset Bool) exampleValue exampleValue
      (fun _ => .cut {false}) 1 {false} = .infeasible := by
  decide

end ConcretePolicies

/-! The refined identity policy has no coarse deterministic projection. -/

def binaryLoss (a x : Fin 2) : ℚ := if a ≠ x then 1 else 0

def worstLoss (policy : Fin 2 → Fin 2) : ℚ :=
  max (binaryLoss (policy 0) 0) (binaryLoss (policy 1) 1)

theorem c96_adaptive_quotient_policy_lacks_coarse_projection :
    (∀ a : Fin 2, worstLoss (fun _ => a) = 1) ∧
    worstLoss (fun x => x) = 0 ∧ (0 : ℚ) < 1 ∧
    ¬ ∃ q_old : Fin 2, ∀ x : Fin 2, q_old = x := by
  refine ⟨?_, ?_, by norm_num, ?_⟩
  · intro a
    fin_cases a <;> norm_num [worstLoss, binaryLoss]
  · norm_num [worstLoss, binaryLoss]
  · rintro ⟨q, hq⟩
    have h := (hq 0).symm.trans (hq 1)
    norm_num at h

/-! Dimensionless normalized grid: every refinement denominator is a multiple. -/

def normGridSum {m : ℕ} (B : ℚ) (n : ℕ) (c : Fin m → ℚ) : ℤ :=
  ∑ i, ⌊(n : ℚ) * c i / B⌋

def gridAccept {m : ℕ} (B : ℚ) (n : ℕ) (c : Fin m → ℚ) : Prop :=
  normGridSum B n c ≤ (n : ℤ)

instance {m : ℕ} (B : ℚ) (n : ℕ) (c : Fin m → ℚ) :
    Decidable (gridAccept B n c) := inferInstanceAs
      (Decidable (normGridSum B n c ≤ (n : ℤ)))

def gridAcceptBool {m : ℕ} (B : ℚ) (n : ℕ) (c : Fin m → ℚ) : Bool :=
  decide (gridAccept B n c)

@[simp] theorem gridAcceptBool_eq_true {m : ℕ} (B : ℚ) (n : ℕ) (c : Fin m → ℚ) :
    gridAcceptBool B n c = true ↔ gridAccept B n c := by
  simp [gridAcceptBool]

theorem floor_mul_ge_mul_floor (q : ℕ) (_hq : 1 ≤ q) (x : ℚ) :
    (q : ℤ) * ⌊x⌋ ≤ ⌊(q : ℚ) * x⌋ := by
  apply Int.le_floor.mpr
  push_cast
  exact mul_le_mul_of_nonneg_left (Int.floor_le x) (Nat.cast_nonneg q)

theorem normGridSum_integer_multiple {m : ℕ} (B : ℚ) (n q : ℕ)
    (hq : 1 ≤ q) (c : Fin m → ℚ) :
    (q : ℤ) * normGridSum B n c ≤ normGridSum B (n * q) c := by
  unfold normGridSum
  rw [Finset.mul_sum]
  apply Finset.sum_le_sum
  intro i _
  convert floor_mul_ge_mul_floor q hq ((n : ℚ) * c i / B) using 1
  push_cast
  congr 1
  ring

theorem g3_integer_multiple_never_resurrects {m : ℕ} (B : ℚ) (n q : ℕ)
    (c : Fin m → ℚ) (hq : 1 ≤ q) (excluded : ¬ gridAccept B n c) :
    ¬ gridAccept B (n * q) c := by
  have he : (n : ℤ) < normGridSum B n c := lt_of_not_ge excluded
  have hq' : (0 : ℤ) < q := by exact_mod_cast (show 0 < q by omega)
  have strict := mul_lt_mul_of_pos_left he hq'
  have bound := normGridSum_integer_multiple B n q hq c
  unfold gridAccept
  push_cast
  nlinarith

def jumpMult (B : ℚ) (m n : ℕ) (η : ℚ) : ℕ :=
  Nat.ceil ((m : ℚ) * B / ((n : ℚ) * η))

def nextDenom (B : ℚ) (m n : ℕ) (η : ℚ) : ℕ :=
  n * jumpMult B m n η

theorem grid_floor_deficit {m : ℕ} (B : ℚ) (n : ℕ) (c : Fin m → ℚ)
    (hm : 0 < m) :
    (n : ℚ) * (∑ i, c i) / B - m < (normGridSum B n c : ℚ) := by
  let : Nonempty (Fin m) := ⟨⟨0, hm⟩⟩
  have hf := Finset.sum_lt_sum_of_nonempty Finset.univ_nonempty
    (fun (i : Fin m) _ => Int.lt_floor_add_one ((n : ℚ) * c i / B))
  rw [← Finset.sum_div, ← Finset.mul_sum, Finset.sum_add_distrib] at hf
  simp only [Finset.sum_const, Finset.card_univ, Fintype.card_fin,
    nsmul_eq_mul, mul_one] at hf
  have hcast : (∑ i, (⌊(n : ℚ) * c i / B⌋ : ℚ)) = (normGridSum B n c : ℚ) := by
    simp [normGridSum]
  rw [hcast] at hf
  linarith

theorem g3_nested_grid_single_jump {m : ℕ} (B η : ℚ) (n : ℕ)
    (c : Fin m → ℚ) (hB : 0 < B) (hη : 0 < η) (hm : 0 < m) (hn : 0 < n)
    (accepted : gridAccept B n c) (excess : B + η ≤ ∑ i, c i) :
    2 ≤ jumpMult B m n η ∧
    (nextDenom B m n η : ℚ) < 2 * (m : ℚ) * B / η ∧
    ¬ gridAccept B (nextDenom B m n η) c := by
  have hn' : (0 : ℚ) < n := by exact_mod_cast hn
  have hf := grid_floor_deficit B n c hm
  have ha : (normGridSum B n c : ℚ) ≤ n := by exact_mod_cast accepted
  have hscaled : (n : ℚ) * (∑ i, c i) < ((n : ℚ) + m) * B := by
    apply (div_lt_iff₀ hB).mp
    linarith
  have gap : (n : ℚ) * η < (m : ℚ) * B := by
    nlinarith [mul_le_mul_of_nonneg_left excess hn'.le]
  let A : ℚ := (m : ℚ) * B / ((n : ℚ) * η)
  have hA : 1 < A := (lt_div_iff₀ (mul_pos hn' hη)).mpr (by simpa using gap)
  have ceiling : A ≤ (jumpMult B m n η : ℚ) := Nat.le_ceil A
  have upper : (jumpMult B m n η : ℚ) < A + 1 :=
    Nat.ceil_lt_add_one (by linarith : 0 ≤ A)
  have hq : 2 ≤ jumpMult B m n η := by
    have : (1 : ℚ) < jumpMult B m n η := lt_of_lt_of_le hA ceiling
    have : 1 < jumpMult B m n η := by exact_mod_cast this
    omega
  have lowerScale : (m : ℚ) * B ≤
      (nextDenom B m n η : ℚ) * η := by
    have hc := (div_le_iff₀ (mul_pos hn' hη)).mp ceiling
    simpa [A, nextDenom, Nat.cast_mul, mul_assoc, mul_left_comm, mul_comm] using hc
  refine ⟨hq, ?_, ?_⟩
  · apply (lt_div_iff₀ hη).mpr
    have hid : (n : ℚ) * (A + 1) * η = (m : ℚ) * B + (n : ℚ) * η := by
      dsimp [A]
      field_simp
    have hu := mul_lt_mul_of_pos_left upper (mul_pos hn' hη)
    have hnext : (nextDenom B m n η : ℚ) = (n : ℚ) * jumpMult B m n η := by
      simp [nextDenom]
    rw [hnext]
    nlinarith
  · have hnext : (0 : ℚ) ≤ nextDenom B m n η := Nat.cast_nonneg _
    have hs : (nextDenom B m n η : ℚ) + m ≤
        (nextDenom B m n η : ℚ) * (∑ i, c i) / B := by
      apply (le_div_iff₀ hB).mpr
      nlinarith [mul_le_mul_of_nonneg_left excess hnext]
    have hd := grid_floor_deficit B (nextDenom B m n η) c hm
    have ht : (nextDenom B m n η : ℚ) <
        (normGridSum B (nextDenom B m n η) c : ℚ) := by linarith
    have ht' : (nextDenom B m n η : ℤ) < normGridSum B (nextDenom B m n η) c := by
      exact_mod_cast ht
    exact not_le_of_gt ht'

def batchLcmMult : List ℕ → ℕ
  | [] => 1
  | q :: qs => Nat.lcm q (batchLcmMult qs)

theorem batchLcmMult_spec (qs : List ℕ) (positive : ∀ q ∈ qs, 1 ≤ q) :
    1 ≤ batchLcmMult qs ∧ ∀ q ∈ qs, q ∣ batchLcmMult qs := by
  induction qs with
  | nil => simp [batchLcmMult]
  | cons q qs ih =>
    have hp : 1 ≤ q := positive q (by simp)
    obtain ⟨ht, hd⟩ := ih (fun a ha => positive a (by simp [ha]))
    constructor
    · have hz : Nat.lcm q (batchLcmMult qs) ≠ 0 := by
        intro zero
        rcases Nat.lcm_eq_zero_iff.mp zero with zero | zero <;> omega
      simpa [batchLcmMult] using (show 1 ≤ Nat.lcm q (batchLcmMult qs) by omega)
    · intro a ha
      rcases List.mem_cons.mp ha with rfl | ha
      · exact Nat.dvd_lcm_left _ _
      · exact (hd a ha).trans (Nat.dvd_lcm_right _ _)

theorem g3_multi_branch_lcm_jump {J : Type*} [DecidableEq J] {m : ℕ}
    (batch : Finset J) (_nonempty : batch.Nonempty) (B : ℚ) (n : ℕ)
    (c : J → Fin m → ℚ) (η : J → ℚ) (hB : 0 < B) (hm : 0 < m) (hn : 0 < n)
    (gaps : ∀ j ∈ batch, 0 < η j)
    (accepted : ∀ j ∈ batch, gridAccept B n (c j))
    (excess : ∀ j ∈ batch, B + η j ≤ ∑ i, c j i) :
    let Q := batchLcmMult (batch.toList.map (fun j => jumpMult B m n (η j)))
    1 ≤ Q ∧ (∀ j ∈ batch, jumpMult B m n (η j) ∣ Q) ∧
      (∀ d : Fin m → ℚ, ¬ gridAccept B n d → ¬ gridAccept B (n * Q) d) ∧
      ∀ j ∈ batch, ¬ gridAccept B (n * Q) (c j) := by
  let qs := batch.toList.map (fun j => jumpMult B m n (η j))
  let Q := batchLcmMult qs
  have jumps (j : J) (hj : j ∈ batch) :=
    g3_nested_grid_single_jump B (η j) n (c j) hB (gaps j hj) hm hn
      (accepted j hj) (excess j hj)
  have pos : ∀ q ∈ qs, 1 ≤ q := by
    intro q hq
    obtain ⟨j, hj, rfl⟩ := List.mem_map.mp hq
    have hj' : j ∈ batch := Finset.mem_toList.mp hj
    have h := (jumps j hj').1
    omega
  obtain ⟨hQ, hd⟩ := batchLcmMult_spec qs pos
  have divides (j : J) (hj : j ∈ batch) : jumpMult B m n (η j) ∣ Q :=
    hd _ (List.mem_map.mpr ⟨j, Finset.mem_toList.mpr hj, rfl⟩)
  refine ⟨hQ, divides, ?_, ?_⟩
  · intro d excluded
    exact g3_integer_multiple_never_resurrects B n Q d hQ excluded
  · intro j hj
    obtain ⟨k, hk⟩ := divides j hj
    have hkpos : 1 ≤ k := by
      by_contra! hlt
      have hk0 : k = 0 := by omega
      rw [hk0, mul_zero] at hk
      omega
    have he := g3_integer_multiple_never_resurrects B
      (nextDenom B m n (η j)) k (c j) hkpos (jumps j hj).2.2
    change ¬ gridAccept B (n * Q) (c j)
    rw [hk]
    simpa only [nextDenom, mul_assoc] using he

theorem c95a_non_multiple_grid_resurrects_branch :
    let c : Fin 2 → ℚ := ![3 / 5, 3 / 5]
    normGridSum 1 5 c = 6 ∧ ¬ gridAccept 1 5 c ∧
    normGridSum 1 6 c = 6 ∧ gridAccept 1 6 c ∧
    normGridSum 1 10 c = 12 ∧ ¬ gridAccept 1 10 c ∧
    (∀ q : ℕ, 1 ≤ q → ¬ gridAccept 1 (5 * q) c) := by
  dsimp only
  have h5 : ¬ gridAccept 1 5 (![3 / 5, 3 / 5] : Fin 2 → ℚ) := by
    norm_num [gridAccept, normGridSum, Fin.sum_univ_two]
  refine ⟨?_, h5, ?_, ?_, ?_, ?_, ?_⟩
  all_goals first
    | (intro q hq; exact g3_integer_multiple_never_resurrects 1 5 q _ hq h5)
    | norm_num [normGridSum, gridAccept, Fin.sum_univ_two]

def unnormalizedAccept {m : ℕ} (B : ℚ) (n : ℕ) (c : Fin m → ℚ) : Prop :=
  (∑ i, ⌊(n : ℚ) * c i⌋ : ℤ) ≤ ⌊(n : ℚ) * B⌋

theorem c95b_unnormalized_wrong_numerator_stalls :
    let c₁ : Fin 2 → ℚ := ![2 / 5, 2 / 5]
    let c₂ : Fin 2 → ℚ := ![9 / 20, 9 / 20]
    unnormalizedAccept (1 / 5) 1 c₁ ∧
    (∑ i, ⌊(1 : ℚ) * c₁ i⌋ : ℤ) = 0 ∧ ⌊(1 : ℚ) * (1 / 5)⌋ = (0 : ℤ) ∧
    jumpMult (1 / 5) 2 1 (3 / 5) = 1 ∧ nextDenom (1 / 5) 2 1 (3 / 5) = 1 ∧
    gridAccept (1 / 2) 2 c₂ ∧ jumpMult (1 / 2) 2 2 (2 / 5) = 2 ∧
    nextDenom (1 / 2) 2 2 (2 / 5) = 4 ∧ normGridSum (1 / 2) 4 c₂ = 6 ∧
    ¬ gridAccept (1 / 2) 4 c₂ ∧ unnormalizedAccept (1 / 2) 4 c₂ ∧
    (∑ i, ⌊(4 : ℚ) * c₂ i⌋ : ℤ) = 2 ∧ ⌊(4 : ℚ) * (1 / 2)⌋ = (2 : ℤ) := by
  norm_num [unnormalizedAccept, normGridSum, gridAccept, jumpMult, nextDenom,
    Fin.sum_univ_two]

end AlayaFormal.Stage4Reconstruction.ConcretePolicyRefinement
