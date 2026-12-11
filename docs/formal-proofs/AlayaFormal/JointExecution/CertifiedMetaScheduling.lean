module

public import AlayaFormal.JointExecution.FullResourceCertifiedPlanning
public import AlayaFormal.JointExecution.DecomposabilityAndGapAttribution
public import AlayaFormal.JointExecution.EndogenousUnitFission
public import Mathlib.Combinatorics.SimpleGraph.Clique
public import Mathlib.Data.Finset.Card

@[expose] public section

/-!
# Certified updates, leases, policy lifting, and certificate scheduling

Volume III D4--D5 and S0--S4, with C85(b) and C87(a)--(b).
The finite operation models below count primitive applications, independently of
semantic correctness. Controller certificates use the existing execution model,
not a second definition of optimal value. All comparisons use a frozen epoch.

This single module follows the requested single-file ownership boundary; its
sections are independent proof domains within one public namespace.
-/

namespace AlayaFormal.JointExecution.MetaScheduling

open Finset

/-! ## Autonomous interfaces remember every future-distinguishable register -/

def shiftRegister {m : ℕ} (x : Fin m → Bool) : Fin m → Bool :=
  fun i => if h : i.val + 1 < m then x ⟨i.val + 1, h⟩ else false

def registerOutput {m : ℕ} (hm : 0 < m) (x : Fin m → Bool) : Bool := x ⟨0, hm⟩

theorem shift_iterate_coordinate {m : ℕ} (x : Fin m → Bool) (t : ℕ)
    (i : Fin m) (h : i.val + t < m) :
    (shiftRegister^[t] x) i = x ⟨i.val + t, h⟩ := by
  induction t generalizing i with
  | zero => rfl
  | succ t ih =>
    rw [Function.iterate_succ_apply']
    have hi : i.val + 1 < m := by omega
    simp only [shiftRegister, dite_eq_left hi]
    simpa only [Nat.add_assoc, Nat.add_comm, Nat.add_left_comm] using
      ih ⟨i.val + 1, hi⟩ (by change i.val + 1 + t < m; omega)

theorem distinct_registers_future_separated {m : ℕ} (hm : 0 < m)
    {x y : Fin m → Bool} (hne : x ≠ y) :
    ∃ t < m, registerOutput hm (shiftRegister^[t] x) ≠
      registerOutput hm (shiftRegister^[t] y) := by
  classical
  obtain ⟨i, hi⟩ : ∃ i, x i ≠ y i := Function.ne_iff.mp hne
  refine ⟨i.val, i.isLt, ?_⟩
  unfold registerOutput
  rw [shift_iterate_coordinate x i.val ⟨0, hm⟩ (by change 0 + i.val < m; omega),
    shift_iterate_coordinate y i.val ⟨0, hm⟩ (by change 0 + i.val < m; omega)]
  simpa only [Fin.val_zero, Nat.zero_add] using hi

/-- The lower bound is on autonomous states, not on representation bit width. -/
theorem shift_register_autonomous_interface_lower {m : ℕ} (hm : 0 < m)
    {Q : Type*} [Fintype Q] (δ : Q → Q) (out : Q → Bool)
    (enc : (Fin m → Bool) → Q)
    (predicts : ∀ t x, out (δ^[t] (enc x)) = registerOutput hm (shiftRegister^[t] x)) :
    Function.Injective enc ∧ 2 ^ m ≤ Fintype.card Q := by
  classical
  have inj : Function.Injective enc := by
    intro x y he
    by_contra hne
    obtain ⟨t, _, ht⟩ := distinct_registers_future_separated hm hne
    apply ht
    rw [← predicts t x, ← predicts t y, he]
  refine ⟨inj, ?_⟩
  simpa using Fintype.card_le_of_injective enc inj

/-! ## Round-trip leasing: the current quote is known before service -/

/-- Returns the total charge and whether a switch has occurred. The first true
threshold test ends scanning, so the triggering task is never rented. -/
def leaseScan (B paid : ℚ) : List ℚ → ℚ × Bool
  | [] => (paid, false)
  | r :: rs => if B ≤ paid + r then (paid + B, true)
      else leaseScan B (paid + r) rs

/-- The scanned prefix is strictly below B; no bound on an individual quote is used. -/
theorem leaseScan_spec (B paid : ℚ) (rs : List ℚ) (_hB : 0 < B)
    (hp : 0 ≤ paid) (hpB : paid < B) (hr : ∀ r ∈ rs, 0 ≤ r) :
    if (leaseScan B paid rs).2 then
      B ≤ paid + rs.sum ∧ (leaseScan B paid rs).1 < 2 * B
    else (leaseScan B paid rs).1 = paid + rs.sum ∧ paid + rs.sum < B := by
  induction rs generalizing paid with
  | nil => simp [leaseScan, hpB]
  | cons r rs ih =>
    have hr0 := hr r (by simp)
    have htail : ∀ q ∈ rs, 0 ≤ q := fun q hq => hr q (by simp [hq])
    have hs : 0 ≤ rs.sum := List.sum_nonneg htail
    by_cases h : B ≤ paid + r
    · simp only [leaseScan, ite_eq_left h, List.sum_cons, ↓reduceIte]
      constructor <;> linarith
    · have hi := ih (paid + r) (by linarith) (lt_of_not_ge h) htail
      simpa only [leaseScan, ite_eq_right h, List.sum_cons, add_assoc] using hi

/-- Both endpoints are the fine representation; B includes compilation and return. -/
theorem optional_coarsening_lease_two_competitive {T : ℕ} (C S : ℚ)
    (hC : 0 ≤ C) (hS : 0 ≤ S) (hB : 0 < C + S) (r : Fin T → ℚ)
    (hr : ∀ i, 0 ≤ r i) :
    let rents := (List.finRange T).map r
    let alg := leaseScan (C + S) 0 rents
    let opt := min rents.sum (C + S)
    (alg.2 = false → alg.1 = opt) ∧
    (alg.2 = true → alg.1 < 2 * (C + S) ∧ opt = C + S) ∧
    alg.1 ≤ 2 * opt := by
  dsimp only
  let rs := (List.finRange T).map r
  have hrs : ∀ q ∈ rs, 0 ≤ q := by
    intro q hq
    obtain ⟨i, _, rfl⟩ := List.mem_map.mp hq
    exact hr i
  have hi := leaseScan_spec (C + S) 0 rs hB (by norm_num) hB hrs
  have _ := hC
  have _ := hS
  cases hs : (leaseScan (C + S) 0 rs).2 <;> simp only [hs, Bool.false_eq_true,
    ↓reduceIte, zero_add] at hi
  · have hm : min rs.sum (C + S) = rs.sum := min_eq_left hi.2.le
    refine ⟨fun _ => hi.1.trans hm.symm, by simp, ?_⟩
    rw [hm, hi.1]
    have hsum := List.sum_nonneg hrs
    linarith
  · have hm : min rs.sum (C + S) = C + S := min_eq_right hi.1
    exact ⟨by simp, fun _ => ⟨hi.2, hm⟩, by rw [hm]; exact hi.2.le⟩

/-- C=1, S=4, one quote of 5: the round-trip algorithm costs 5, while a
comparator permitted to stop at the coarse endpoint pays only C=1. -/
theorem lease_free_endpoint_breaks_two_competitive :
    (leaseScan (1 + 4) 0 [5]).1 > 2 * min (5 : ℚ) 1 := by
  norm_num [leaseScan]

/-- A unit quote triggers the one-way threshold immediately. Returning to the
fine endpoint then costs four more; the round-trip policy simply rents. -/
theorem lease_omitted_return_threshold_breaks_two_competitive :
    let rents : List ℚ := [1]
    let opt := min rents.sum (1 + 4)
    leaseScan 1 0 rents = (1, true) ∧ opt = 1 ∧
    (leaseScan 1 0 rents).1 + 4 > 2 * opt ∧
    leaseScan (1 + 4) 0 rents = (1, false) ∧ (leaseScan (1 + 4) 0 rents).1 ≤ 2 * opt := by
  norm_num [leaseScan]

/-! ## Staged drift: transport the global trajectory's first state -/

/-- Each stage exposes actual plans, their start-dependent cost, and a transport
operation. The transport law charges a metric distance, not a target OPT bound. -/
structure StageMenu where
  State : Type
  Plan : Type
  distance : State → State → ℝ
  cost : State → Plan → ℝ
  transport : State → State → Plan → Plan
  transport_cost : ∀ s t p, cost s (transport s t p) ≤ distance s t + cost t p

/-- The local optimum is an actual minimizing plan; transporting the global
stage segment gives the advertised drift bound without assuming that bound. -/
theorem stage_optimum_drift (M : StageMenu) (s sstar : M.State)
    (localPlan global : M.Plan) (D : ℝ)
    (minimal : ∀ p, M.cost s localPlan ≤ M.cost s p)
    (diameter : M.distance s sstar ≤ D) :
    M.cost s localPlan ≤ D + M.cost sstar global := by
  have ht := M.transport_cost s sstar global
  have hm := minimal (M.transport s sstar global)
  linarith

theorem staged_reconfiguration_drift_bound {K : ℕ} (M : Fin K → StageMenu)
    (s sstar : (i : Fin K) → (M i).State)
    (localPlan global : (i : Fin K) → (M i).Plan)
    (alg D β C : Fin K → ℝ) (α ctrl optGlobal : ℝ) (hα : 0 ≤ α)
    (minimal : ∀ i p, (M i).cost (s i) (localPlan i) ≤ (M i).cost (s i) p)
    (diameter : ∀ i, (M i).distance (s i) (sstar i) ≤ D i)
    (competitive : ∀ i, alg i ≤ α * (M i).cost (s i) (localPlan i) + β i)
    (globalLedger : ∑ i, (M i).cost (sstar i) (global i) ≤ optGlobal) :
    (∑ i, (alg i + C i)) + ctrl ≤
      α * optGlobal + ∑ i, (α * D i + β i + C i) + ctrl := by
  have pointwise : ∀ i, alg i + C i ≤
      α * (M i).cost (sstar i) (global i) + (α * D i + β i + C i) := by
    intro i
    have hd := stage_optimum_drift (M i) (s i) (sstar i) (localPlan i) (global i)
      (D i) (minimal i) (diameter i)
    have hx := mul_le_mul_of_nonneg_left hd hα
    linarith [competitive i]
  have hs := Finset.sum_le_sum (fun i (_ : i ∈ (Finset.univ : Finset (Fin K))) => pointwise i)
  simp only [Finset.sum_add_distrib, ← Finset.mul_sum] at hs
  have hg := mul_le_mul_of_nonneg_left globalLedger hα
  simp only [Finset.sum_add_distrib, ← Finset.mul_sum] at hs ⊢
  linarith

/-! ## Real structure-gap bounds from the existing causal controller semantics -/

private theorem finite_optimum {v : EReal} {l g : ℝ}
    (lo : (l : EReal) ≤ v) (hi : v ≤ (g : EReal)) : (v.toReal : EReal) = v := by
  apply EReal.coe_toReal <;> rintro rfl <;> simp_all

/-- S0: the only supplied bounds are a checked abstract lower certificate and the
loss of an actual concrete causal controller. Neither optimum is computed. -/
theorem lift_certificate_bounds_structure_gap {p : ℕ} {E A : CausalExecModel p}
    {B : Resource p} {M : ℕ} (π : SimulationRelaxMorphism E A)
    (controller : RelaxedController E B M) (l g : ℝ)
    (lower : (l : EReal) ≤ VRel A B M)
    (loss : (controller.policy.worstLoss E.initial : ℝ) ≤ g) :
    0 ≤ (VRel E B M).toReal - (VRel A B M).toReal ∧
    (VRel E B M).toReal - (VRel A B M).toReal ≤ g - l ∧
    (g = l → VRel E B M = VRel A B M) ∧
    (g = l → (gapAttribution E E A B 0 M 0 g l).relaxation = 0) := by
  have order := π.value_le (B := B) (M := M)
  have upper : VRel E B M ≤ (g : EReal) :=
    (VRel_le_loss controller).trans (EReal.coe_le_coe_iff.mpr loss)
  have fe := finite_optimum (lower.trans order) upper
  have fa := finite_optimum lower (order.trans upper)
  have he : (VRel E B M).toReal ≤ g := by
    exact EReal.coe_le_coe_iff.mp (by rwa [fe])
  have ha : l ≤ (VRel A B M).toReal := by
    exact EReal.coe_le_coe_iff.mp (by rwa [fa])
  have ho : (VRel A B M).toReal ≤ (VRel E B M).toReal := by
    exact EReal.coe_le_coe_iff.mp (by rwa [fa, fe])
  refine ⟨sub_nonneg.mpr ho, by linarith, ?_, ?_⟩
  · intro h
    have eq : (VRel E B M).toReal = (VRel A B M).toReal := by linarith
    rw [← fe, ← fa, eq]
  · intro h
    change (VRel E B M).toReal - (VRel A B M).toReal = 0
    linarith

/-- The checked-lift route discharges the concrete-controller premise using the
real full-support verifier, including its budget, peak, and horizon checks. -/
theorem checked_lift_certificate_bounds_structure_gap {p : ℕ} {E A : CausalExecModel p}
    {B : Resource p} {M : ℕ} (π : SimulationRelaxMorphism E A)
    (closure : LiftClosure A E (zeroFloor p)) (c : RelaxedController A B M)
    (attempt : LiftAttempt A E c.policy)
    (checked : attempt.Checks closure A.initial E.initial) (horizon : A.horizon ≤ E.horizon)
    (l g : ℝ) (lower : (l : EReal) ≤ VRel A B M)
    (loss : (attempt.policy.worstLoss E.initial : ℝ) ≤ g) :
    0 ≤ (VRel E B M).toReal - (VRel A B M).toReal ∧
    (VRel E B M).toReal - (VRel A B M).toReal ≤ g - l := by
  let concrete := (attempt.controller closure c checked horizon
    (attempt.fits_zero_of_checked closure c checked)).strip
  exact ⟨(lift_certificate_bounds_structure_gap π concrete l g lower loss).1,
    (lift_certificate_bounds_structure_gap π concrete l g lower loss).2.1⟩

/-! ## Monotone sound envelopes and actual unit-quantum round-robin counts -/

/-- Complete rounds plus an incomplete round, derived from integer division. -/
def roundRobinSteps (K work : ℕ) (i : Fin K) : ℕ :=
  work / K + if i.val < work % K then 1 else 0

theorem roundRobinSteps_floor (K work : ℕ) (i : Fin K) :
    work / K ≤ roundRobinSteps K work i := by
  unfold roundRobinSteps
  omega

structure CertificateImprover (V : ℝ) where
  lower : ℕ → ℝ
  upper : ℕ → ℝ
  lower_sound : ∀ n, lower n ≤ V
  upper_sound : ∀ n, V ≤ upper n
  lower_mono : Monotone lower
  upper_anti : Antitone upper

noncomputable def combinedLower {K : ℕ} (hK : 0 < K) {V : ℝ}
    (c : Fin K → CertificateImprover V) (steps : Fin K → ℕ) : ℝ :=
  Finset.univ.sup' ⟨⟨0, hK⟩, Finset.mem_univ _⟩ (fun i => (c i).lower (steps i))

noncomputable def combinedUpper {K : ℕ} (hK : 0 < K) {V : ℝ}
    (c : Fin K → CertificateImprover V) (steps : Fin K → ℕ) : ℝ :=
  Finset.univ.inf' ⟨⟨0, hK⟩, Finset.mem_univ _⟩ (fun i => (c i).upper (steps i))

theorem certificate_envelope_dominance {K : ℕ} (hK : 0 < K) (baseline : ℕ)
    {V : ℝ} (c : Fin K → CertificateImprover V) (steps : Fin K → ℕ)
    (allocated : ∀ i, baseline ≤ steps i) :
    0 ≤ combinedUpper hK c steps - combinedLower hK c steps ∧
    combinedUpper hK c steps - combinedLower hK c steps ≤
      Finset.univ.inf' ⟨⟨0, hK⟩, Finset.mem_univ _⟩
        (fun i => (c i).upper baseline - (c i).lower baseline) := by
  classical
  have lo : combinedLower hK c steps ≤ V :=
    Finset.sup'_le _ _ (fun i _ => (c i).lower_sound _)
  have up : V ≤ combinedUpper hK c steps :=
    Finset.le_inf' _ _ (fun i _ => (c i).upper_sound _)
  refine ⟨sub_nonneg.mpr (lo.trans up), ?_⟩
  apply Finset.le_inf'
  intro i _
  have ui : combinedUpper hK c steps ≤ (c i).upper (steps i) :=
    Finset.inf'_le _ (Finset.mem_univ i)
  have li : (c i).lower (steps i) ≤ combinedLower hK c steps :=
    by simpa only [combinedLower] using
      (Finset.le_sup' (fun j : Fin K => (c j).lower (steps j)) (Finset.mem_univ i))
  have hu := (c i).upper_anti (allocated i)
  have hl := (c i).lower_mono (allocated i)
  linarith

theorem round_robin_certificate_dominance {K : ℕ} (hK : 0 < K) (B overhead : ℕ)
    {V : ℝ} (c : Fin K → CertificateImprover V) :
    (∀ i, (B - overhead) / K ≤ roundRobinSteps K (B - overhead) i) ∧
    0 ≤ combinedUpper hK c (roundRobinSteps K (B - overhead)) -
      combinedLower hK c (roundRobinSteps K (B - overhead)) ∧
    combinedUpper hK c (roundRobinSteps K (B - overhead)) -
      combinedLower hK c (roundRobinSteps K (B - overhead)) ≤
      Finset.univ.inf' ⟨⟨0, hK⟩, Finset.mem_univ _⟩
        (fun i => (c i).upper ((B - overhead) / K) - (c i).lower ((B - overhead) / K)) :=
  ⟨roundRobinSteps_floor K (B - overhead), certificate_envelope_dominance hK _ c _
    (roundRobinSteps_floor K (B - overhead))⟩

/-! ## Delayed black-box feedback and hidden shared-state interleavings -/

/-- Every scheduler sees the same blank history until a designated worker has
received p quanta. A schedule is consequently fixed on this blank-history branch. -/
def workerVisits {K T : ℕ} (schedule : Fin T → Fin K) (i : Fin K) : ℕ :=
  (Finset.univ.filter (fun t => schedule t = i)).card

theorem workerVisits_sum {K T : ℕ} (schedule : Fin T → Fin K) :
    ∑ i, workerVisits schedule i = T := by
  classical
  unfold workerVisits
  simpa using Finset.sum_card_fiberwise_eq_card_filter
    (s := (Finset.univ : Finset (Fin T))) (t := (Finset.univ : Finset (Fin K))) schedule

/-- Literal one-quantum schedule, independent of the closed-form allocation. -/
def roundRobinSchedule {K : ℕ} (hK : 0 < K) (work : ℕ) : Fin work → Fin K :=
  fun t => ⟨t.val % K, Nat.mod_lt _ hK⟩

theorem roundRobinSchedule_coverage {K : ℕ} (hK : 0 < K) (work : ℕ) (i : Fin K) :
    work / K ≤ workerVisits (roundRobinSchedule hK work) i := by
  classical
  let visits := Finset.univ.filter (fun t : Fin work => roundRobinSchedule hK work t = i)
  have timeBound (q : Fin (work / K)) : i.val + K * q.val < work := by
    have hq : q.val + 1 ≤ work / K := q.isLt
    have hm := Nat.mul_le_mul_left K hq
    have hd := Nat.mod_add_div work K
    calc
      i.val + K * q.val < K + K * q.val := Nat.add_lt_add_right i.isLt _
      _ = K * (q.val + 1) := by ring
      _ ≤ K * (work / K) := hm
      _ ≤ work := by omega
  let embed : Fin (work / K) → ↥visits := fun q =>
    ⟨⟨i.val + K * q.val, timeBound q⟩, by
      apply Finset.mem_filter.mpr
      refine ⟨Finset.mem_univ _, ?_⟩
      apply Fin.ext
      simp [roundRobinSchedule, Nat.add_mod, Nat.mod_eq_of_lt i.isLt]⟩
  have inj : Function.Injective embed := by
    intro a b he
    have ht := congrArg (fun x : ↥visits => x.val.val) he
    change i.val + K * a.val = i.val + K * b.val at ht
    apply Fin.ext
    nlinarith
  have countBound : work / K ≤ visits.card := by
    simpa only [Fintype.card_fin, Fintype.card_coe] using Fintype.card_le_of_injective embed inj
  exact countBound

theorem round_robin_operational_certificate_dominance {K : ℕ} (hK : 0 < K)
    (B overhead : ℕ) {V : ℝ} (c : Fin K → CertificateImprover V) :
    let steps := workerVisits (roundRobinSchedule hK (B - overhead))
    (∑ i, steps i) = B - overhead ∧
    0 ≤ combinedUpper hK c steps - combinedLower hK c steps ∧
    combinedUpper hK c steps - combinedLower hK c steps ≤
      Finset.univ.inf' ⟨⟨0, hK⟩, Finset.mem_univ _⟩
        (fun i => (c i).upper ((B - overhead) / K) - (c i).lower ((B - overhead) / K)) :=
  ⟨workerVisits_sum _, certificate_envelope_dominance hK _ c _
    (roundRobinSchedule_coverage hK (B - overhead))⟩

def delayedFeedback {K : ℕ} (p : ℕ) (successful i : Fin K) (steps : ℕ) : Bool :=
  decide (i = successful ∧ p ≤ steps)

theorem delayed_certificate_tight_k_lower {K T p : ℕ} (hK : 0 < K) (hp : 0 < p)
    (schedule : Fin T → Fin K) (budget : T < K * p) :
    ∃ i₀ : Fin K, workerVisits schedule i₀ < p ∧
      (∀ i, delayedFeedback p i₀ i (workerVisits schedule i) = false) ∧
      delayedFeedback p i₀ i₀ p = true := by
  classical
  have ex : ∃ i, workerVisits schedule i < p := by
    by_contra hn
    push Not at hn
    have hsum := Finset.sum_le_sum (fun i (_ : i ∈ (Finset.univ : Finset (Fin K))) => hn i)
    rw [workerVisits_sum] at hsum
    simp only [Finset.sum_const, Finset.card_univ, Fintype.card_fin, smul_eq_mul] at hsum
    omega
  obtain ⟨i₀, hi⟩ := ex
  have _ := hK
  have _ := hp
  refine ⟨i₀, hi, ?_, by simp [delayedFeedback]⟩
  intro i
  by_cases he : i = i₀
  · subst i
    simp [delayedFeedback, Nat.not_le.mpr hi]
  · simp [delayedFeedback, he]

/-- A shared-state attempt is its complete action word. Prior to step T the
feedback has no dependence on the hidden word. -/
def hiddenFeedback {T : ℕ} (attempt hidden : Fin T → Bool) (steps : ℕ) : Bool :=
  decide (T ≤ steps ∧ attempt = hidden)

theorem c87b_hidden_interleaving_exp_lower (T : ℕ) (attempt : Fin T → Bool) :
    (Finset.univ.filter (fun z : Fin T → Bool => hiddenFeedback attempt z T = true)).card = 1 ∧
    ((Finset.univ.filter (fun z : Fin T → Bool => hiddenFeedback attempt z T = true)).card : ℚ) /
      (Fintype.card (Fin T → Bool) : ℚ) ≤ 1 / (2 : ℚ) ^ T ∧
    (∀ z : Fin T → Bool, hiddenFeedback z z T = true) ∧
    (∀ z t, t < T → hiddenFeedback attempt z t = false) := by
  classical
  have set_eq : Finset.univ.filter (fun z : Fin T → Bool => hiddenFeedback attempt z T = true) =
      {attempt} := by
    ext z
    simp [hiddenFeedback, eq_comm]
  rw [set_eq]
  refine ⟨by simp, ?_, by simp [hiddenFeedback], ?_⟩
  · simp
  · intro z t ht
    simp [hiddenFeedback, Nat.not_le.mpr ht]

/-! ## Perfect elimination envelopes: scopes remain inside certified cliques -/

noncomputable def laterNeighbors {n : ℕ} (G : SimpleGraph (Fin n)) (v : Fin n) : Finset (Fin n) := by
  classical
  exact Finset.univ.filter (fun u => v.val < u.val ∧ G.Adj v u)

/-- The vertices are already indexed by the elimination ordering π. Causal
precedence is checked separately, so a chordal order cannot authorize lookahead. -/
structure EliminationEnvelope (n w : ℕ) where
  graph : SimpleGraph (Fin n)
  causalBefore : Fin n → Fin n → Prop
  causal_order : ∀ u v, causalBefore u v → u.val < v.val
  perfect : ∀ v, graph.IsClique (↑(insert v (laterNeighbors graph v)) : Set (Fin n))
  width : ∀ v, (insert v (laterNeighbors graph v)).card ≤ w + 1

def synthesizedScope {n : ℕ} (scopes : Finset (Finset (Fin n))) (v : Fin n) : Finset (Fin n) :=
  ((scopes.filter (fun s => v ∈ s)).biUnion id).erase v

def eliminateScope {n : ℕ} (scopes : Finset (Finset (Fin n))) (v : Fin n) :
    Finset (Finset (Fin n)) :=
  insert (synthesizedScope scopes v) (scopes.filter (fun s => v ∉ s))

theorem synthesized_scope_inside_later {n w : ℕ} (E : EliminationEnvelope n w)
    (scopes : Finset (Finset (Fin n))) (v : Fin n)
    (cliques : ∀ s ∈ scopes, E.graph.IsClique (↑s : Set (Fin n)))
    (active : ∀ s ∈ scopes, ∀ u ∈ s, v.val ≤ u.val) :
    synthesizedScope scopes v ⊆ laterNeighbors E.graph v := by
  classical
  intro u hu
  obtain ⟨hne, hu⟩ := Finset.mem_erase.mp hu
  obtain ⟨s, hs, hu⟩ := Finset.mem_biUnion.mp hu
  obtain ⟨hs, hv⟩ := Finset.mem_filter.mp hs
  change u ∈ Finset.univ.filter (fun u => v.val < u.val ∧ E.graph.Adj v u)
  refine Finset.mem_filter.mpr ⟨Finset.mem_univ _, ?_, ?_⟩
  · have hvu := active s hs u hu
    have hn : u.val ≠ v.val := fun h => hne (Fin.ext h)
    omega
  · exact cliques s hs hv hu (Ne.symm hne)

theorem synthesized_scope_clique_and_width {n w : ℕ} (E : EliminationEnvelope n w)
    (scopes : Finset (Finset (Fin n))) (v : Fin n)
    (cliques : ∀ s ∈ scopes, E.graph.IsClique (↑s : Set (Fin n)))
    (active : ∀ s ∈ scopes, ∀ u ∈ s, v.val ≤ u.val) :
    E.graph.IsClique (↑(synthesizedScope scopes v) : Set (Fin n)) ∧
    (synthesizedScope scopes v).card ≤ w + 1 := by
  classical
  have sub := synthesized_scope_inside_later E scopes v cliques active
  have bag : synthesizedScope scopes v ⊆ insert v (laterNeighbors E.graph v) :=
    fun u hu => Finset.mem_insert_of_mem (sub hu)
  exact ⟨fun a ha b hb hn => E.perfect v (bag ha) (bag hb) hn,
    (Finset.card_le_card bag).trans (E.width v)⟩

def eliminationHistory {n : ℕ} (initial : Finset (Finset (Fin n))) :
    ℕ → Finset (Finset (Fin n))
  | 0 => initial
  | k + 1 => if h : k < n then eliminateScope (eliminationHistory initial k) ⟨k, h⟩
      else eliminationHistory initial k

/-- Induction along π includes synthesized factors, rather than rechecking only
the original factor slots. Thus every pair in every future scope is an old edge. -/
theorem elimination_history_no_fill {n w : ℕ} (E : EliminationEnvelope n w)
    (initial : Finset (Finset (Fin n)))
    (cliques : ∀ s ∈ initial, E.graph.IsClique (↑s : Set (Fin n))) (k : ℕ) :
    (∀ s ∈ eliminationHistory initial k, E.graph.IsClique (↑s : Set (Fin n))) ∧
    (∀ s ∈ eliminationHistory initial k, ∀ u ∈ s, k ≤ u.val) := by
  classical
  induction k with
  | zero => exact ⟨cliques, fun _ _ _ _ => Nat.zero_le _⟩
  | succ k ih =>
    by_cases hk : k < n
    · rw [eliminationHistory, dite_eq_left hk]
      have syn := synthesized_scope_clique_and_width E (eliminationHistory initial k)
        ⟨k, hk⟩ ih.1 ih.2
      have sub := synthesized_scope_inside_later E (eliminationHistory initial k)
        ⟨k, hk⟩ ih.1 ih.2
      constructor
      · intro s hs
        rcases Finset.mem_insert.mp hs with rfl | hs
        · exact syn.1
        · exact ih.1 s (Finset.mem_filter.mp hs).1
      · intro s hs u hu
        rcases Finset.mem_insert.mp hs with rfl | hs
        · have h := (Finset.mem_filter.mp (show u ∈ Finset.univ.filter
              (fun u => k < u.val ∧ E.graph.Adj ⟨k, hk⟩ u) from sub hu)).2.1
          exact h
        · obtain ⟨hs, hv⟩ := Finset.mem_filter.mp hs
          have h := ih.2 s hs u hu
          have hn : u.val ≠ k := by
            intro he
            have eq : u = (⟨k, hk⟩ : Fin n) := Fin.ext he
            exact hv (eq ▸ hu)
          omega
    · rw [eliminationHistory, dite_eq_right hk]
      refine ⟨ih.1, ?_⟩
      intro s hs u hu
      have h := ih.2 s hs u hu
      omega

/-! ## Versioned contraction circuits: literal primitive-application counts -/

/-- A row program lists actual algebra primitives. Reading child tables and a
constant seed are not algebra operations. Every list element is one operation. -/
structure TabulationKernel (V : Type) (n : ℕ) where
  arity : ℕ
  /-- Position in the causal elimination order that produced this kernel. -/
  eliminated : ℕ
  /-- Variable named by each distinct coordinate of a tabulated row. -/
  coordinates : Fin arity ↪ ℕ
  domain : ℕ
  seed : V
  rowProgram : Fin (domain ^ arity) → List ((Fin n → V) → V → V)

def TabulationKernel.program {V : Type} {n : ℕ} (k : TabulationKernel V n) :
    List ((Fin n → V) → V → V) :=
  (List.finRange (k.domain ^ k.arity)).flatMap k.rowProgram

def TabulationKernel.eval {V : Type} {n : ℕ} (k : TabulationKernel V n) (input : Fin n → V) : V :=
  k.program.foldl (fun state op => op input state) k.seed

/-- An instrumented interpreter increments its counter at each primitive call. -/
def runPrimitives {V : Type} {n : ℕ} (input : Fin n → V) :
    List ((Fin n → V) → V → V) → V → V × ℕ
  | [], state => (state, 0)
  | op :: ops, state =>
      let rest := runPrimitives input ops (op input state)
      (rest.1, rest.2 + 1)

theorem runPrimitives_value {V : Type} {n : ℕ} (input : Fin n → V)
    (ops : List ((Fin n → V) → V → V)) (state : V) :
    (runPrimitives input ops state).1 = ops.foldl (fun v op => op input v) state := by
  induction ops generalizing state with
  | nil => rfl
  | cons op ops ih => exact ih (op input state)

theorem runPrimitives_steps {V : Type} {n : ℕ} (input : Fin n → V)
    (ops : List ((Fin n → V) → V → V)) (state : V) :
    (runPrimitives input ops state).2 = ops.length := by
  induction ops generalizing state with
  | nil => rfl
  | cons op ops ih => simp [runPrimitives, ih]

theorem tabulation_primitive_count {V : Type} {n : ℕ} (k : TabulationKernel V n)
    (c d b : ℕ) (hd : 1 ≤ d) (domain : k.domain ≤ d) (arity : k.arity ≤ b)
    (rows : ∀ i, (k.rowProgram i).length ≤ c) : k.program.length ≤ c * d ^ b := by
  have hsum : k.program.length ≤ (k.domain ^ k.arity) * c := by
    simp only [TabulationKernel.program, List.length_flatMap]
    calc
      ((List.finRange (k.domain ^ k.arity)).map (fun i => (k.rowProgram i).length)).sum ≤
          ((List.finRange (k.domain ^ k.arity)).map (fun _ => c)).sum :=
        List.sum_le_sum (fun i _ => rows i)
      _ = _ := by simp
  have hp : k.domain ^ k.arity ≤ d ^ b := by
    calc
      k.domain ^ k.arity ≤ d ^ k.arity := by gcongr
      _ ≤ d ^ b := by gcongr
  nlinarith

/-- Nodes are occurrences in a finite rooted syntax tree. Consequently each
nonroot occurrence has exactly one parent, even if leaf table contents coincide.
Leaf identifiers identify factor slots; versions and tables live in the input. -/
inductive ContractionTree (Leaf V : Type) where
  | leaf (slot : Leaf)
  | synth (n : ℕ) (kernel : TabulationKernel V n) (children : Fin n → ContractionTree Leaf V)

namespace ContractionTree

variable {Leaf V : Type}

def eval (data : Leaf → ℕ × V) : ContractionTree Leaf V → V
  | .leaf l => (data l).2
  | .synth _ kernel children => kernel.eval (fun i => eval data (children i))

def height : ContractionTree Leaf V → ℕ
  | .leaf _ => 0
  | .synth _ _ children => 1 + finiteMax Finset.univ (fun i => height (children i))

/-- Number of changed leaf occurrences, not the number of distinct table values. -/
noncomputable def changedLeaves (changed : Leaf → Prop) : ContractionTree Leaf V → ℕ
  | .leaf l => by classical exact if changed l then 1 else 0
  | .synth _ _ children => ∑ i, changedLeaves changed (children i)

/-- Ancestor closure is computed by the unique-parent tree, with changed leaves
themselves included. No speculative invalidation of other subtrees is performed. -/
noncomputable def dirtyNodes (changed : Leaf → Prop) : ContractionTree Leaf V → ℕ
  | .leaf l => by classical exact if changed l then 1 else 0
  | t@(.synth _ _ children) => if 0 < t.changedLeaves changed then
      1 + ∑ i, dirtyNodes changed (children i) else 0

noncomputable def updateOperations (changed : Leaf → Prop) : ContractionTree Leaf V → ℕ
  | .leaf _ => 0
  | t@(.synth _ kernel children) => if 0 < t.changedLeaves changed then
      kernel.program.length + ∑ i, updateOperations changed (children i) else 0

def HostedKernels {n : ℕ} (initial : Finset (Finset (Fin n))) (c d : ℕ) :
    ContractionTree Leaf V → Prop
  | .leaf _ => True
  | .synth _ kernel children => (∃ h : kernel.eliminated < n,
      let v : Fin n := ⟨kernel.eliminated,h⟩
      univ.map kernel.coordinates ⊆
        (insert v (synthesizedScope (eliminationHistory initial v.val) v)).image Fin.val) ∧
      kernel.domain ≤ d ∧ (∀ i, (kernel.rowProgram i).length ≤ c) ∧
      ∀ i, HostedKernels initial c d (children i)

def CacheValid (old : Leaf → ℕ × V) (oldCache : ContractionTree Leaf V → V) : Prop :=
  ∀ node, oldCache node = node.eval old

/-- The old snapshot supplies the cache at every node. Clean nodes read that
cached value; dirty nodes run their row programs after recursively updating their
children. Leaf table replacement and cache lookup are not algebra operations. -/
noncomputable def cachedUpdate (changed : Leaf → Prop) (oldCache : ContractionTree Leaf V → V)
    (new : Leaf → ℕ × V) :
    ContractionTree Leaf V → V × ℕ
  | .leaf l => by classical exact (if changed l then (new l).2 else oldCache (.leaf l), 0)
  | t@(.synth n kernel children) =>
      if 0 < t.changedLeaves changed then
        let childResults := Vector.ofFn fun i => cachedUpdate changed oldCache new (children i)
        let result := runPrimitives (fun i => childResults[i.val].1) kernel.program kernel.seed
        (result.1, result.2 + ∑ i : Fin n, childResults[i.val].2)
      else (oldCache t, 0)

/-- Exact preservation applies at every subtree occurrence outside the changed
leaves' ancestor closure. Equality includes version stamps as well as tables. -/
theorem unchanged_subtree_value (t : ContractionTree Leaf V) (changed : Leaf → Prop)
    (old new : Leaf → ℕ × V) (same : ∀ l, ¬changed l → old l = new l)
    (clean : t.changedLeaves changed = 0) : t.eval old = t.eval new := by
  classical
  induction t with
  | leaf l =>
    have hn : ¬changed l := by simpa [changedLeaves] using clean
    simp only [eval, same l hn]
  | synth n kernel children ih =>
    have hz : ∀ i, (children i).changedLeaves changed = 0 := by
      intro i
      have hle := Finset.single_le_sum (fun j (_ : j ∈ (Finset.univ : Finset (Fin n))) =>
        Nat.zero_le ((children j).changedLeaves changed)) (Finset.mem_univ i)
      change _ ≤ (ContractionTree.synth n kernel children).changedLeaves changed at hle
      omega
    change kernel.eval _ = kernel.eval _
    congr 1
    funext i
    exact ih i (hz i)

theorem cachedUpdate_correct_and_counted (t : ContractionTree Leaf V) (changed : Leaf → Prop)
    (old new : Leaf → ℕ × V) (same : ∀ l, ¬changed l → old l = new l)
    (oldCache : ContractionTree Leaf V → V) (valid : CacheValid old oldCache) :
    (t.cachedUpdate changed oldCache new).1 = t.eval new ∧
    (t.cachedUpdate changed oldCache new).2 = t.updateOperations changed := by
  classical
  induction t with
  | leaf l =>
    by_cases h : changed l
    · simp [cachedUpdate, eval, updateOperations, h]
    · simp [cachedUpdate, valid (.leaf l), eval, updateOperations, h, same l h]
  | synth n kernel children ih =>
    by_cases h : 0 < (ContractionTree.synth n kernel children).changedLeaves changed
    · simp only [cachedUpdate, updateOperations, ite_eq_left h]
      constructor
      · rw [runPrimitives_value]
        change kernel.eval _ = kernel.eval _
        congr 1
        funext i
        simpa using (ih i).1
      · rw [runPrimitives_steps]
        congr 1
        apply Finset.sum_congr rfl
        intro i _
        simpa using (ih i).2
    · have clean : (ContractionTree.synth n kernel children).changedLeaves changed = 0 := by omega
      simp only [cachedUpdate, updateOperations, ite_eq_right h]
      exact ⟨(valid _).trans (unchanged_subtree_value _ changed old new same clean), True.intro⟩

theorem dirtyNodes_bound (t : ContractionTree Leaf V) (changed : Leaf → Prop) :
    t.dirtyNodes changed ≤ t.changedLeaves changed * (t.height + 1) := by
  classical
  induction t with
  | leaf l => simp [dirtyNodes, changedLeaves, height]
  | synth n kernel children ih =>
    let t := ContractionTree.synth n kernel children
    by_cases h : 0 < t.changedLeaves changed
    · have childHeight : ∀ i, (children i).height + 1 ≤ t.height := by
        intro i
        have hi := le_finiteMax (Finset.univ : Finset (Fin n))
          (fun j => (children j).height) (Finset.mem_univ i)
        change _ ≤ 1 + finiteMax Finset.univ (fun j => (children j).height)
        omega
      have hs : ∑ i, (children i).dirtyNodes changed ≤
          (∑ i, (children i).changedLeaves changed) * t.height := by
        calc
          _ ≤ ∑ i, (children i).changedLeaves changed * t.height := by
            apply Finset.sum_le_sum
            intro i _
            exact (ih i).trans (Nat.mul_le_mul_left _ (childHeight i))
          _ = _ := (Finset.sum_mul _ _ _).symm
      change (if 0 < t.changedLeaves changed then 1 + _ else 0) ≤ _
      rw [ite_eq_left h]
      change ∑ i, (children i).dirtyNodes changed ≤ t.changedLeaves changed * t.height at hs
      nlinarith
    · change (if 0 < t.changedLeaves changed then _ else 0) ≤ _
      rw [ite_eq_right h]
      exact Nat.zero_le _

theorem updateOperations_bound {n w : ℕ} (E : EliminationEnvelope n w)
    (initial : Finset (Finset (Fin n)))
    (cliques : ∀ scope ∈ initial, E.graph.IsClique (↑scope : Set (Fin n)))
    (t : ContractionTree Leaf V) (changed : Leaf → Prop)
    (c d : ℕ) (hd : 1 ≤ d) (checks : t.HostedKernels initial c d) :
    t.updateOperations changed ≤ t.dirtyNodes changed * (c * d ^ (w+1)) := by
  classical
  induction t with
  | leaf l => simp [updateOperations]
  | synth ar kernel children ih =>
    obtain ⟨⟨stage,housed⟩,hdom,hrow,hchildren⟩ := checks
    let v : Fin n := ⟨kernel.eliminated,stage⟩
    have harity : kernel.arity ≤ (insert v (synthesizedScope (eliminationHistory initial v.val) v)).card := by
      simpa only [Finset.card_map, Finset.card_univ, Fintype.card_fin,
        Finset.card_image_of_injective _ Fin.val_injective] using Finset.card_le_card housed
    have hist := elimination_history_no_fill E initial cliques v.val
    have sub := synthesized_scope_inside_later E _ v hist.1 hist.2
    have width := (Finset.card_le_card (Finset.insert_subset_insert v sub)).trans (E.width v)
    have hk := tabulation_primitive_count kernel c d (w+1) hd hdom (harity.trans width) hrow
    have hs := Finset.sum_le_sum (fun i (_ : i ∈ (Finset.univ : Finset (Fin ar))) =>
      ih i (hchildren i))
    rw [← Finset.sum_mul] at hs
    simp only [updateOperations, dirtyNodes]
    split_ifs <;> nlinarith [hs, hk]

end ContractionTree

/-- Each row program is hosted at an actual elimination step. Its tabulation
exponent is bounded by that step's bag, hence by the envelope width plus one. -/
theorem versioned_contraction_update_work {n w : ℕ} (E : EliminationEnvelope n w)
    (initial : Finset (Finset (Fin n)))
    (cliques : ∀ scope ∈ initial, E.graph.IsClique (↑scope : Set (Fin n)))
    {Leaf V : Type} (tree : ContractionTree Leaf V) (changed : Leaf → Prop)
    (old new : Leaf → ℕ × V) (same : ∀ l, ¬changed l → old l = new l)
    (oldCache : ContractionTree Leaf V → V) (valid : ContractionTree.CacheValid old oldCache)
    (H c d : ℕ) (hH : tree.height ≤ H) (hd : 1 ≤ d)
    (checks : tree.HostedKernels initial c d) :
    (∀ k scope, scope ∈ eliminationHistory initial k → E.graph.IsClique (↑scope : Set (Fin n))) ∧
    (tree.changedLeaves changed = 0 → tree.eval old = tree.eval new) ∧
    tree.dirtyNodes changed ≤ tree.changedLeaves changed * (H + 1) ∧
    tree.updateOperations changed ≤ c * tree.changedLeaves changed * (H + 1) * d ^ (w+1) ∧
    (tree.cachedUpdate changed oldCache new).1 = tree.eval new ∧
    (tree.cachedUpdate changed oldCache new).2 ≤ c * tree.changedLeaves changed * (H + 1) * d ^ (w+1) := by
  have hdirt := (tree.dirtyNodes_bound changed).trans (Nat.mul_le_mul_left _ (by omega : tree.height + 1 ≤ H + 1))
  have hops := tree.updateOperations_bound E initial cliques changed c d hd checks
  have budget : tree.updateOperations changed ≤ c * tree.changedLeaves changed * (H + 1) * d ^ (w+1) := by
    calc
      _ ≤ (tree.changedLeaves changed * (H + 1)) * (c * d ^ (w+1)) :=
        hops.trans (Nat.mul_le_mul_right _ hdirt)
      _ = _ := by ring
  have execution := tree.cachedUpdate_correct_and_counted changed old new same oldCache valid
  exact ⟨fun k => (elimination_history_no_fill E initial cliques k).1,
    tree.unchanged_subtree_value changed old new same, hdirt, budget,
    execution.1, execution.2.trans_le budget⟩

/-! ## Restart portfolios: frozen prefixes, geometric work, one live context -/

/-- A phase enumerates workers serially. Each job restarts from its frozen input;
its integer payload is a number of primitive worker steps, not wall-clock time. -/
def restartJobs (K r : ℕ) : List (Fin K × ℕ) :=
  (List.range (r + 1)).flatMap (fun j => (List.finRange K).map (fun i => (i, 2 ^ j)))

def restartWork (K r : ℕ) : ℕ := (restartJobs K r).map Prod.snd |>.sum

theorem restartWork_sum (K r : ℕ) : restartWork K r = K * (∑ j ∈ Finset.range (r + 1), 2 ^ j) := by
  have count : ∀ js : List ℕ,
      ((js.flatMap (fun j => (List.finRange K).map (fun i => (i, 2 ^ j)))).map Prod.snd).sum =
        K * (js.map (fun j => 2 ^ j)).sum := by
    intro js
    induction js with
    | nil => simp
    | cons j js ih =>
      simp only [List.flatMap_cons, List.map_append, List.sum_append, List.map_map,
        List.map_cons, List.sum_cons]
      rw [ih]
      simp [Function.comp_def, mul_add]
  have rangeSum : ∀ t : ℕ, ((List.range t).map (fun j => 2 ^ j)).sum =
      ∑ j ∈ Finset.range t, 2 ^ j := by
    intro t
    induction t with
    | zero => simp
    | succ t ih => simp [List.range_succ, Finset.sum_range_succ, ih]
  rw [restartWork, restartJobs, count, rangeSum]

theorem powers_two_sum (r : ℕ) : (∑ j ∈ Finset.range (r + 1), 2 ^ j) = 2 ^ (r + 1) - 1 := by
  induction r with
  | zero => norm_num
  | succ r ih =>
    rw [Finset.sum_range_succ, ih, pow_succ]
    have hp : 0 < 2 ^ (r + 1) := pow_pos (by omega) _
    omega

/-- r is the first phase large enough for p. The success premise is evaluated on
the frozen prefix, and the successful job really occurs in the serial job list. -/
theorem restart_portfolio_budget_four_factor {K p r : ℕ} (hK : 0 < K) (hp : 0 < p)
    (enough : p ≤ 2 ^ r) (first : ∀ j < r, 2 ^ j < p)
    (succeeds : Fin K → ℕ → Prop) (worker : Fin K)
    (success : ∀ q, p ≤ q → succeeds worker q) :
    (worker, 2 ^ r) ∈ restartJobs K r ∧ succeeds worker (2 ^ r) ∧
    restartWork K r = K * (2 ^ (r + 1) - 1) ∧
    restartWork K r < 4 * K * p := by
  have member : (worker, 2 ^ r) ∈ restartJobs K r := by
    apply List.mem_flatMap.mpr
    refine ⟨r, List.mem_range.mpr (by omega), ?_⟩
    exact List.mem_map.mpr ⟨worker, by simp, rfl⟩
  have small : 2 ^ r < 2 * p := by
    cases r with
    | zero => simp; omega
    | succ j =>
      have h := first j (by omega)
      rw [pow_succ]
      omega
  have exactWork : restartWork K r = K * (2 ^ (r + 1) - 1) := by
    rw [restartWork_sum, powers_two_sum]
  have strict : restartWork K r < 4 * K * p := by
    rw [exactWork, pow_succ]
    have hmul := Nat.mul_lt_mul_of_pos_left (show 2 ^ r * 2 - 1 < 4 * p by omega) hK
    nlinarith
  exact ⟨member, success _ enough, exactWork, strict⟩

inductive ContextEvent (K : ℕ) where
  | acquire (worker : Fin K)
  | release (worker : Fin K)

def contextPeak {K : ℕ} (live : ℕ) : List (ContextEvent K) → ℕ
  | [] => live
  | .acquire _ :: rest => max live (contextPeak (live + 1) rest)
  | .release _ :: rest => max live (contextPeak (live - 1) rest)

structure RestartResult (K : ℕ) where
  work : ℕ
  success : Bool
  events : List (ContextEvent K)

/-- A failed job releases its context before starting the next job. Success
emits the final release and returns immediately. -/
def executeRestart {K : ℕ} (firstSuccess : Fin K → Option ℕ) :
    List (Fin K × ℕ) → RestartResult K
  | [] => ⟨0, false, []⟩
  | (i, quantum) :: jobs =>
    let failed := fun (_ : Unit) =>
      let rest := executeRestart firstSuccess jobs
      ⟨quantum + rest.work, rest.success, .acquire i :: .release i :: rest.events⟩
    match firstSuccess i with
    | some p => if p ≤ quantum then ⟨p, true, [.acquire i, .release i]⟩ else failed ()
    | none => failed ()

theorem serial_peak_one {K : ℕ} (firstSuccess : Fin K → Option ℕ)
    (jobs : List (Fin K × ℕ)) :
    contextPeak 0 (executeRestart firstSuccess jobs).events = if jobs.isEmpty then 0 else 1 := by
  induction jobs with
  | nil => rfl
  | cons job jobs ih =>
    obtain ⟨i,q⟩ := job
    cases h : firstSuccess i with
    | none => simp [executeRestart, h, contextPeak, ih]; split <;> decide
    | some p =>
      by_cases hp : p ≤ q
      · simp [executeRestart, h, hp, contextPeak]
      · simp [executeRestart, h, hp, contextPeak, ih]; split <;> decide

theorem executeRestart_work_bound {K : ℕ} (firstSuccess : Fin K → Option ℕ)
    (jobs : List (Fin K × ℕ)) :
    (executeRestart firstSuccess jobs).work ≤ (jobs.map Prod.snd).sum := by
  induction jobs with
  | nil => rfl
  | cons job jobs ih =>
    rcases job with ⟨i, q⟩
    cases h : firstSuccess i with
    | none => simpa [executeRestart, h] using Nat.add_le_add_left ih q
    | some p =>
      by_cases hp : p ≤ q
      · simp only [executeRestart, h, ite_eq_left hp, List.map_cons, List.sum_cons]
        omega
      · simpa [executeRestart, h, hp] using Nat.add_le_add_left ih q

theorem executeRestart_hits {K : ℕ} (firstSuccess : Fin K → Option ℕ)
    (jobs : List (Fin K × ℕ)) (i : Fin K) (p q : ℕ)
    (known : firstSuccess i = some p) (fits : p ≤ q) (member : (i, q) ∈ jobs) :
    (executeRestart firstSuccess jobs).success = true := by
  induction jobs with
  | nil => simp at member
  | cons job jobs ih =>
    rcases job with ⟨j, budget⟩
    rcases List.mem_cons.mp member with eq | member
    · cases eq
      simp [executeRestart, known, fits]
    · have rest := ih member
      cases h : firstSuccess j with
      | none => simpa [executeRestart, h] using rest
      | some k =>
        by_cases hk : k ≤ budget
        · simp [executeRestart, h, hk]
        · simpa [executeRestart, h, hk] using rest

/-- S4's actual early-stopping execution is bounded by the full phase budget.
The one-context statement is witnessed by acquire/release states, not assumed. -/
theorem restart_portfolio_four_factor {K p r : ℕ} (hK : 0 < K) (hp : 0 < p)
    (enough : p ≤ 2 ^ r) (first : ∀ j < r, 2 ^ j < p)
    (firstSuccess : Fin K → Option ℕ) (worker : Fin K)
    (success : firstSuccess worker = some p) :
    let result := executeRestart firstSuccess (restartJobs K r)
    result.success = true ∧ result.work ≤ K * (2 ^ (r + 1) - 1) ∧
    K * (2 ^ (r + 1) - 1) < 4 * K * p ∧
    contextPeak 0 result.events = 1 := by
  dsimp only
  have phase := restart_portfolio_budget_four_factor hK hp enough first
    (fun i q => ∃ k, firstSuccess i = some k ∧ k ≤ q) worker
    (fun q hq => ⟨p, success, hq⟩)
  have work := executeRestart_work_bound firstSuccess (restartJobs K r)
  refine ⟨executeRestart_hits firstSuccess _ worker p (2 ^ r) success enough phase.1,
    ?_, ?_, ?_⟩
  · exact work.trans_eq phase.2.2.1
  · simpa only [← phase.2.2.1] using phase.2.2.2
  · rw [serial_peak_one]
    have hn : restartJobs K r ≠ [] := fun he => by simpa [he] using phase.1
    simp [hn]

/-! ## Two equally optimal abstract paths: failure of one is not a value gap -/

namespace TwoPath

abbrev concrete : CausalExecModel 1 where
  X := Fin 3
  A := Bool
  Y := Unit
  finiteX := inferInstance
  finiteA := inferInstance
  finiteY := inferInstance
  eqX := inferInstance
  eqA := inferInstance
  eqY := inferInstance
  initial := 0
  support _ _ := {()}
  support_nonempty _ _ := by simp
  successor _ a _ := if a then 2 else 1
  cost _ _ _ _ := 0
  cost_nonneg _ _ _ _ := le_rfl
  peak _ _ _ := 0
  terminal x := decide (x ≠ 0)
  loss x := if x = 2 then 1 else 0
  loss_nonneg _ := by split_ifs <;> norm_num
  horizon := 1

abbrev abstractModel : CausalExecModel 1 where
  X := Bool
  A := Bool
  Y := Unit
  finiteX := inferInstance
  finiteA := inferInstance
  finiteY := inferInstance
  eqX := inferInstance
  eqA := inferInstance
  eqY := inferInstance
  initial := false
  support _ _ := {()}
  support_nonempty _ _ := by simp
  successor _ _ _ := true
  cost _ _ _ _ := 0
  cost_nonneg _ _ _ _ := le_rfl
  peak _ _ _ := 0
  terminal := id
  loss _ := 0
  loss_nonneg _ := le_rfl
  horizon := 1

/-- A genuine noninjective state quotient: both concrete terminal states merge. -/
def quotient : SimulationRelaxMorphism concrete abstractModel where
  stateMap x := decide (x ≠ 0)
  initial := rfl
  action _ a := a
  branch _ _ _ := ()
  support _ _ _ _ := by simp
  successor _ a _ _ := by cases a <;> rfl
  cost _ _ _ _ _ := le_rfl
  peak _ _ _ _ := le_rfl
  terminal x h := ⟨h, concrete.loss_nonneg x⟩
  earlyStop x h ht := by
    change decide (x ≠ 0) = false at h
    change decide (x ≠ 0) = true at ht
    simp_all
  horizon := le_rfl

def abstractPolicy (action : Bool) : CausalPolicy abstractModel := .act action (fun _ => .halt)

def abstractController (action : Bool) : RelaxedController abstractModel (fun _ => 0) 0 where
  policy := abstractPolicy action
  legal := by dsimp [abstractPolicy, CausalPolicy.Legal]; decide +kernel +revert
  budget := by dsimp [abstractPolicy, CausalPolicy.resource, finiteMax]; decide +kernel +revert
  memory := by dsimp [abstractPolicy, CausalPolicy.memory, finiteMax]; decide +kernel +revert

def closure : LiftClosure abstractModel concrete (zeroFloor 1) := ⟨fun _ _ => true, fun _ _ => true⟩

def replay (action : Bool) : LiftAttempt abstractModel concrete (abstractPolicy action) :=
  .act action id (fun _ => .halt)

theorem clean_replay_checked : (replay false).Checks closure abstractModel.initial concrete.initial := by
  dsimp [replay, LiftAttempt.Checks, LiftAttempt.LocalChecks, LiftAttempt.EdgeChecks, closure]
  decide +kernel

def goodConcrete : RelaxedController concrete (fun _ => 0) 0 :=
  ((replay false).controller closure (abstractController false) clean_replay_checked
    (by rfl) ((replay false).fits_zero_of_checked closure (abstractController false)
      clean_replay_checked)).strip

theorem two_path_failed_optimum_does_not_imply_structure_gap :
    (abstractPolicy false).worstLoss abstractModel.initial = 0 ∧
    (abstractPolicy true).worstLoss abstractModel.initial = 0 ∧
    abstractPolicy false ≠ abstractPolicy true ∧
    ¬(replay true).Checks closure abstractModel.initial concrete.initial ∧
    (replay false).Checks closure abstractModel.initial concrete.initial ∧
    VRel concrete (fun _ => 0) 0 = 0 ∧ VRel abstractModel (fun _ => 0) 0 = 0 ∧
    (gapAttribution concrete concrete abstractModel (fun _ => 0) 0 0 0 0 0).relaxation = 0 := by
  have goodLoss : goodConcrete.policy.worstLoss concrete.initial = 0 := by decide +kernel
  have e : VRel concrete (fun _ => 0) 0 = 0 := by
    apply le_antisymm
    · simpa [goodLoss] using VRel_le_loss goodConcrete
    · exact zero_lower_bound
  have a : VRel abstractModel (fun _ => 0) 0 = 0 := by
    apply le_antisymm
    · have h := VRel_le_loss (abstractController false)
      have hz : (abstractController false).policy.worstLoss abstractModel.initial = 0 := by decide +kernel
      simpa [hz] using h
    · exact zero_lower_bound
  have failed : ¬(replay true).Checks closure abstractModel.initial concrete.initial := by
    dsimp [replay, LiftAttempt.Checks, LiftAttempt.LocalChecks, LiftAttempt.EdgeChecks, closure]
    decide +kernel
  refine ⟨by decide +kernel, by decide +kernel, ?_, failed,
    clean_replay_checked, e, a, ?_⟩
  · intro h
    have hact := CausalPolicy.act.inj h
    exact Bool.false_ne_true hact.1
  · simp [gapAttribution, e, a]

end TwoPath

/-! ## Concave chains: an exchange bijection, without monotone upper bounds -/

def increment {K : ℕ} (n : Fin K → ℕ) (i : Fin K) : Fin K → ℕ :=
  Function.update n i (n i + 1)

/-- Operational trace: one maximizing choice, one new chain item, and one actual
upper-bound error per transition. No regret conclusion occurs in this relation. -/
inductive ConcaveGreedyRun {K : ℕ} (d u : Fin K → ℕ → ℝ) :
    ℕ → (Fin K → ℕ) → Finset (Fin K × ℕ) → ℝ → Prop
  | start : ConcaveGreedyRun d u 0 (fun _ => 0) ∅ 0
  | step {N n A error} (prior : ConcaveGreedyRun d u N n A error)
      (i : Fin K) (maximal : ∀ j, u j (n j) ≤ u i (n i)) :
      ConcaveGreedyRun d u (N + 1) (increment n i) (insert (i, n i) A)
        (error + (u i (n i) - d i (n i)))

namespace ConcaveGreedyRun

variable {K N : ℕ} {d u : Fin K → ℕ → ℝ} {n : Fin K → ℕ}
  {A : Finset (Fin K × ℕ)} {error : ℝ}

theorem item_mem (run : ConcaveGreedyRun d u N n A error) :
    ∀ x : Fin K × ℕ, x ∈ A ↔ x.2 < n x.1 := by
  induction run with
  | start => simp
  | @step N n A error prior i maximal ih =>
    rintro ⟨j, k⟩
    by_cases he : j = i
    · subst j
      simp only [Finset.mem_insert, ih, Prod.mk.injEq, true_and]
      simp [increment, Function.update]; omega
    · simp [Finset.mem_insert, ih, increment, he]

theorem card (run : ConcaveGreedyRun d u N n A error) : A.card = N := by
  induction run with
  | start => rfl
  | @step N n A error prior i maximal ih =>
    have fresh : (i, n i) ∉ A := by simp [prior.item_mem]
    rw [Finset.card_insert_of_notMem fresh, ih]

/-- Every never-selected item lies after the available head of its chain at
every selected time. Concavity is used on d only; u may oscillate arbitrarily. -/
theorem missing_item_bound (run : ConcaveGreedyRun d u N n A error)
    (concave : ∀ i, Antitone (d i)) (upper : ∀ i k, d i k ≤ u i k) :
    ∀ x ∈ A, ∀ y ∉ A, d y.1 y.2 ≤ u x.1 x.2 := by
  induction run with
  | start => simp
  | @step N n A error prior i maximal ih =>
    intro x hx y hy
    have hyold : y ∉ A := fun hm => hy (Finset.mem_insert_of_mem hm)
    rcases Finset.mem_insert.mp hx with rfl | hx
    · have hn : n y.1 ≤ y.2 := by
        have hnot : ¬y.2 < n y.1 := fun h => hyold ((prior.item_mem y).mpr h)
        omega
      exact ((concave y.1 hn).trans (upper y.1 (n y.1))).trans (maximal y.1)
    · exact ih x hx y hyold

theorem error_sum (run : ConcaveGreedyRun d u N n A error) :
    (∑ x ∈ A, (u x.1 x.2 - d x.1 x.2)) = error := by
  induction run with
  | start => simp
  | @step N n A error prior i maximal ih =>
    have fresh : (i, n i) ∉ A := by simp [prior.item_mem]
    rw [Finset.sum_insert fresh, ih]
    ring

end ConcaveGreedyRun

/-- The finite-set exchange proof chooses a genuine bijection between the two
set differences. It is not an assumed matching inequality or regret certificate. -/
theorem finite_exchange_regret {Item : Type} [DecidableEq Item]
    (A O : Finset Item) (d u : Item → ℝ) (sameCard : A.card = O.card)
    (upper : ∀ x ∈ A, d x ≤ u x)
    (exchange : ∀ x ∈ A, ∀ y ∉ A, d y ≤ u x) :
    (∑ y ∈ O, d y) - (∑ x ∈ A, d x) ≤ ∑ x ∈ A, (u x - d x) := by
  classical
  have diffCard : (A \ O).card = (O \ A).card := by
    have ha := Finset.card_sdiff_add_card_inter A O
    have ho := Finset.card_sdiff_add_card_inter O A
    rw [Finset.inter_comm O A] at ho
    omega
  let pairing : ↥(A \ O) ≃ ↥(O \ A) := Fintype.equivOfCardEq (by simpa using diffCard)
  have paired : (∑ x : ↥(A \ O), d (pairing x).val) = ∑ y ∈ O \ A, d y := by
    calc
      _ = ∑ y : ↥(O \ A), d y.val := Fintype.sum_equiv pairing _ _ (fun _ => rfl)
      _ = _ := Finset.sum_coe_sort _ _
  have hx : (∑ x : ↥(A \ O), (d (pairing x).val - d x.val)) ≤
      ∑ x : ↥(A \ O), (u x.val - d x.val) := by
    apply Finset.sum_le_sum
    intro x _
    have xmem := (Finset.mem_sdiff.mp x.property).1
    have ynot := (Finset.mem_sdiff.mp (pairing x).property).2
    exact sub_le_sub_right (exchange x.val xmem (pairing x).val ynot) _
  simp only [Finset.sum_sub_distrib, paired, Finset.sum_coe_sort] at hx
  have splitSum : ∀ S T : Finset Item,
      (∑ x ∈ S \ T, d x) + (∑ x ∈ S ∩ T, d x) = ∑ x ∈ S, d x := by
    intro S T
    have disjoint : Disjoint (S \ T) (S ∩ T) := by
      apply Finset.disjoint_left.mpr
      intro x hx hx'
      exact (Finset.mem_sdiff.mp hx).2 (Finset.mem_inter.mp hx').2
    rw [← Finset.sum_union disjoint]
    congr 1
    ext x
    simp only [Finset.mem_union, Finset.mem_sdiff, Finset.mem_inter]
    tauto
  have sa := splitSum A O
  have so := splitSum O A
  rw [Finset.inter_comm O A] at so
  have widen : (∑ x ∈ A \ O, (u x - d x)) ≤ ∑ x ∈ A, (u x - d x) :=
    Finset.sum_le_sum_of_subset_of_nonneg Finset.sdiff_subset
      (fun x hx _ => sub_nonneg.mpr (upper x hx))
  simp only [Finset.sum_sub_distrib] at widen
  simp only [Finset.sum_sub_distrib]
  linarith

/-- S3 applies to every N-item comparator, in particular every static prefix
allocation. The right side is precisely the errors accrued by the N transitions. -/
theorem concave_upper_bound_exchange_regret {K N : ℕ} (d u : Fin K → ℕ → ℝ)
    (nonneg : ∀ i k, 0 ≤ d i k) (concave : ∀ i, Antitone (d i))
    (upper : ∀ i k, d i k ≤ u i k) {n : Fin K → ℕ}
    {A : Finset (Fin K × ℕ)} {error : ℝ}
    (run : ConcaveGreedyRun d u N n A error) (O : Finset (Fin K × ℕ)) (hO : O.card = N) :
    (∑ y ∈ O, d y.1 y.2) - (∑ x ∈ A, d x.1 x.2) ≤ error ∧
    (∑ x ∈ A, (u x.1 x.2 - d x.1 x.2)) = error := by
  have bound := finite_exchange_regret A O (fun x => d x.1 x.2) (fun x => u x.1 x.2)
    (run.card.trans hO.symm) (fun x _ => upper x.1 x.2) (run.missing_item_bound concave upper)
  have _ := nonneg
  exact ⟨by simpa only [run.error_sum] using bound, run.error_sum⟩

def chainValue {K : ℕ} (d : Fin K → ℕ → ℝ) (i : Fin K) (n : ℕ) : ℝ :=
  ∑ k ∈ Finset.range n, d i k

def allocationValue {K : ℕ} (d : Fin K → ℕ → ℝ) (n : Fin K → ℕ) : ℝ :=
  ∑ i, chainValue d i (n i)

def prefixItems {K : ℕ} (n : Fin K → ℕ) : Finset (Fin K × ℕ) :=
  Finset.univ.image (fun x : (i : Fin K) × Fin (n i) => (x.1, x.2.val))

theorem prefixItem_embedding_injective {K : ℕ} (n : Fin K → ℕ) :
    Function.Injective (fun x : (i : Fin K) × Fin (n i) => (x.1, x.2.val)) := by
  rintro ⟨i, k⟩ ⟨j, l⟩ h
  have hi : i = j := congrArg Prod.fst h
  cases hi
  have hk : k = l := Fin.ext (congrArg Prod.snd h)
  cases hk
  rfl

theorem prefixItems_card {K : ℕ} (n : Fin K → ℕ) : (prefixItems n).card = ∑ i, n i := by
  rw [prefixItems, Finset.card_image_of_injective _ (prefixItem_embedding_injective n)]
  simp [Fintype.card_sigma]

theorem prefixItems_mem {K : ℕ} (n : Fin K → ℕ) (x : Fin K × ℕ) :
    x ∈ prefixItems n ↔ x.2 < n x.1 := by
  constructor
  · intro hx
    obtain ⟨⟨i, k⟩, _, he⟩ := Finset.mem_image.mp hx
    cases he
    exact k.isLt
  · intro hx
    exact Finset.mem_image.mpr ⟨⟨x.1, ⟨x.2, hx⟩⟩, Finset.mem_univ _, by cases x; rfl⟩

theorem prefixItems_value {K : ℕ} (d : Fin K → ℕ → ℝ) (n : Fin K → ℕ) :
    (∑ x ∈ prefixItems n, d x.1 x.2) = allocationValue d n := by
  rw [prefixItems, Finset.sum_image (fun x _ y _ he => prefixItem_embedding_injective n he)]
  simp [allocationValue, chainValue, Fintype.sum_sigma, Fin.sum_univ_eq_sum_range]

/-- Semantic mapping to additive chain utilities, against every static allocation
of N steps. Taking a maximizing allocation yields the usual Regret_N statement. -/
theorem concave_static_allocation_regret {K N : ℕ} (d u : Fin K → ℕ → ℝ)
    (nonneg : ∀ i k, 0 ≤ d i k) (concave : ∀ i, Antitone (d i))
    (upper : ∀ i k, d i k ≤ u i k) {n : Fin K → ℕ}
    {A : Finset (Fin K × ℕ)} {error : ℝ}
    (run : ConcaveGreedyRun d u N n A error) (offline : Fin K → ℕ)
    (budget : ∑ i, offline i = N) : allocationValue d offline - allocationValue d n ≤ error := by
  have eqA : A = prefixItems n := by
    ext x
    exact (run.item_mem x).trans (prefixItems_mem n x).symm
  have bound := (concave_upper_bound_exchange_regret d u nonneg concave upper run
    (prefixItems offline) ((prefixItems_card offline).trans budget)).1
  rw [eqA, prefixItems_value, prefixItems_value] at bound
  exact bound

theorem first_doubling_phase_exists (p : ℕ) :
    ∃ r, p ≤ 2 ^ r ∧ ∀ j < r, 2 ^ j < p := by
  have powerBound : ∀ n : ℕ, n ≤ 2 ^ n := by
    intro n
    induction n with
    | zero => norm_num
    | succ n ih =>
      have pos : 0 < 2 ^ n := pow_pos (by omega) _
      rw [pow_succ]
      omega
  have ex : ∃ r : ℕ, p ≤ 2 ^ r := ⟨p, powerBound p⟩
  exact ⟨Nat.find ex, Nat.find_spec ex, fun j hj => Nat.lt_of_not_ge (Nat.find_min ex hj)⟩

end AlayaFormal.JointExecution.MetaScheduling
