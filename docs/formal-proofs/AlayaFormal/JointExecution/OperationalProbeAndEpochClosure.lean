module

public import AlayaFormal.JointExecution.FullResourceCertifiedPlanning
public import AlayaFormal.JointExecution.DynamicInterfaceRefinement
public import AlayaFormal.OnlineState.UnifiedMemoryLoop

@[expose] public section

namespace AlayaFormal.JointExecution.OperationalProbe

open AlayaFormal.OnlineState
open scoped BigOperators

section Objectives

variable {R H : Type*} (S : Finset R) (hne : S.Nonempty)

noncomputable def operationalDistance (f g : R → ℝ) : ℝ :=
  S.sup' hne fun r => |f r - g r|

theorem operational_pseudometric_transfer (f g : R → ℝ) {r : R} (hr : r ∈ S)
    {ζ : ℝ} (solve : g r ≤ S.inf' hne g + ζ) :
    f r - S.inf' hne f ≤ 2 * operationalDistance S hne f g + ζ := by
  let d := operationalDistance S hne f g
  have bound (s : R) (hs : s ∈ S) : |f s - g s| ≤ d :=
    Finset.le_sup' (fun x => |f x - g x|) hs
  have lo : g r - ζ - d ≤ S.inf' hne f := by
    refine Finset.le_inf' hne _ fun s hs => ?_
    linarith [(abs_le.mp (bound s hs)).1, Finset.inf'_le g hs]
  change f r - S.inf' hne f ≤ 2 * d + ζ
  linarith [(abs_le.mp (bound r hr)).2]

theorem observable_interval_stopping_sound (live : Finset H) (hl : live.Nonempty)
    (J : H → R → ℝ) (lower upper : H → ℝ) (r : R) {ε : ℝ}
    (lower_ok : ∀ h ∈ live, lower h ≤ S.inf' hne (J h))
    (upper_ok : ∀ h ∈ live, J h r ≤ upper h)
    (stop : live.sup' hl (fun h => upper h - lower h) ≤ ε)
    {truth : H} (survives : truth ∈ live) :
    J truth r ≤ S.inf' hne (J truth) + ε := by
  have := (Finset.le_sup' (fun h => upper h - lower h) survives).trans stop
  linarith [lower_ok truth survives, upper_ok truth survives]

theorem approximate_operational_cover_transfer (realCost model : R → ℝ)
    {ε ζ ξ : ℝ} {r : R} (hr : r ∈ S)
    (cover : ∀ s ∈ S, |realCost s - model s| ≤ ξ)
    (solve : model r ≤ S.inf' hne model + (ε + ζ)) :
    realCost r ≤ S.inf' hne realCost + ε + ζ + 2 * ξ := by
  have hd : operationalDistance S hne realCost model ≤ ξ := Finset.sup'_le hne _ cover
  linarith [operational_pseudometric_transfer S hne realCost model hr solve]

end Objectives

/-! A history records whether the two predictions conflicted and whether the true
prediction missed. On agreement the second bit is immaterial to the bet.
These conditional laws allow arbitrary dependence on the entire past. -/

abbrev Outcome := Bool × Bool
abbrev History := List Outcome

structure ProbeLaw (η : ℝ) where
  conflict : History → ℝ
  miss : History → ℝ
  conflict_mem : ∀ h, conflict h ∈ Set.Icc 0 1
  miss_nonneg : ∀ h, 0 ≤ miss h
  calibrated : ∀ h, miss h ≤ η

def bern (p : ℝ) (b : Bool) : ℝ := if b then p else 1 - p

noncomputable def ProbeLaw.weight {η : ℝ} (P : ProbeLaw η) (h : History) (y : Outcome) : ℝ :=
  bern (P.conflict h) y.1 * bern (if y.1 then P.miss h else 0) y.2

private theorem weight_nonneg {η : ℝ} (P : ProbeLaw η) (hη : η ≤ 1)
    (h : History) (y : Outcome) : 0 ≤ P.weight h y := by
  obtain ⟨u,v⟩ := y
  have hc := P.conflict_mem h
  have he := (P.calibrated h).trans hη
  cases u <;> cases v <;> simp [ProbeLaw.weight, bern] <;>
    first | exact mul_nonneg (by linarith [hc.1, hc.2]) (by linarith [P.miss_nonneg h])
          | linarith [hc.1, hc.2]

private theorem weight_sum {η : ℝ} (P : ProbeLaw η) (h : History) :
    ∑ y, P.weight h y = 1 := by
  simp [Fintype.sum_prod_type, ProbeLaw.weight, bern]
  ring

noncomputable def challengerFactor (a : ℝ) (y : Outcome) : ℝ :=
  if y.1 then (if y.2 then a else a⁻¹) else 1

private theorem odds_gt_one {η : ℝ} (hp : 0 < η) (hlt : η < 1 / 2) :
    1 < (1 - η) / η := (lt_div_iff₀ hp).mpr (by linarith)

private theorem factor_mean {η : ℝ} (P : ProbeLaw η) (hp : 0 < η) (hlt : η < 1 / 2)
    (h : History) : ∑ y, P.weight h y * challengerFactor ((1-η)/η) y ≤ 1 := by
  let a := (1 - η) / η
  have ha : 1 < a := odds_gt_one hp hlt
  have hi : a⁻¹ ≤ 1 := (inv_le_one₀ (by linarith : 0 < a)).mpr ha.le
  have heq : η*a + (1-η)*a⁻¹ = 1 := by
    dsimp [a]
    field_simp [ne_of_gt hp, ne_of_gt (by linarith : 0 < 1 - η)]
    ring
  have hmean : P.miss h*a + (1-P.miss h)*a⁻¹ ≤ 1 := by
    nlinarith [mul_nonneg (sub_nonneg.mpr (P.calibrated h)) (sub_nonneg.mpr (hi.trans ha.le))]
  change ∑ y, P.weight h y * challengerFactor a y ≤ 1
  simp [Fintype.sum_prod_type, ProbeLaw.weight, bern, challengerFactor]
  nlinarith [mul_nonneg (P.conflict_mem h).1 (sub_nonneg.mpr hmean)]

noncomputable def betTree {η : ℝ} (P : ProbeLaw η) (a : ℝ) :
    ℕ → History → ℝ → UMWealthTree Outcome
  | 0, _, z => .leaf z
  | n+1, h, z => .node z (P.weight h)
      (fun y => betTree P a n (y :: h) (z * challengerFactor a y))

private theorem betTree_root {η : ℝ} (P : ProbeLaw η) (a : ℝ) (n : ℕ) (h : History) (z : ℝ) :
    umRootWealth (betTree P a n h z) = z := by cases n <;> rfl

theorem bounded_noise_bet_supermartingale {η : ℝ} (P : ProbeLaw η) (hp : 0 < η)
    (hlt : η < 1 / 2) (n : ℕ) (h : History) {z : ℝ} (hz : 0 ≤ z) :
    umWealthValid (betTree P ((1-η)/η) n h z) := by
  let a := (1 - η) / η
  have ha : 1 < a := odds_gt_one hp hlt
  change umWealthValid (betTree P a n h z)
  induction n generalizing h z with
  | zero => exact hz
  | succ n ih =>
    refine ⟨hz, weight_nonneg P (by linarith) h, weight_sum P h, ?_, ?_⟩
    · simp only [betTree_root]
      calc
        _ = z * ∑ y, P.weight h y * challengerFactor a y := by
          rw [Finset.mul_sum]
          exact Finset.sum_congr rfl fun _ _ => by ring
        _ ≤ z * 1 := mul_le_mul_of_nonneg_left (factor_mean P hp hlt h) hz
        _ = z := mul_one _
    · intro y
      apply ih _ (mul_nonneg hz ?_)
      unfold challengerFactor
      split <;> first | split <;> positivity | positivity

theorem finite_challenger_ville {η δ : ℝ} {k : ℕ} (P : Fin k → ProbeLaw η)
    (hp : 0 < η) (hlt : η < 1/2) (hk : 0 < k) (hδ : 0 < δ) (n : ℕ) :
    ∑ g, umVilleCrossRisk ((k : ℝ)/δ) (betTree (P g) ((1-η)/η) n [] 1) ≤ δ := by
  have hk' : (0 : ℝ) < k := by exact_mod_cast hk
  calc
    _ ≤ ∑ _ : Fin k, (δ / (k : ℝ)) := by
      apply Finset.sum_le_sum
      intro g _
      have v := um_finite_horizon_ville (betTree (P g) ((1-η)/η) n [] 1) ((k : ℝ)/δ)
        (bounded_noise_bet_supermartingale (P g) hp hlt n [] zero_le_one)
      rw [betTree_root] at v
      apply (le_div_iff₀ hk').mpr
      field_simp [ne_of_gt hδ] at v
      linarith
    _ = δ := by simp; field_simp

/-! The product uses the actual binary predictions; the integer exponents arise
from hit counts, independently of any data-generating law. -/

def hit (prediction observation : Bool) : ℤ := if observation = prediction then 1 else 0

noncomputable def pairBet (a : ℚ) (g h y : Bool) : ℚ :=
  if g = h then 1 else if y = g then a else a⁻¹

theorem pair_bet_equals_score_difference {T : Type*} (s : Finset T) {a : ℚ}
    (ha : 0 < a) (g h y : T → Bool) :
    ∏ t ∈ s, pairBet a (g t) (h t) (y t) =
      a ^ ((∑ t ∈ s, hit (g t) (y t)) - ∑ t ∈ s, hit (h t) (y t)) := by
  classical
  induction s using Finset.induction_on with
  | empty => simp
  | @insert t s ht ih =>
    rw [Finset.prod_insert ht, Finset.sum_insert ht, Finset.sum_insert ht, ih]
    rw [show hit (g t) (y t) + (∑ i ∈ s, hit (g i) (y i)) -
          (hit (h t) (y t) + ∑ i ∈ s, hit (h i) (y i)) =
        (hit (g t) (y t) - hit (h t) (y t)) +
          ((∑ i ∈ s, hit (g i) (y i)) - ∑ i ∈ s, hit (h i) (y i)) by ring,
        zpow_add₀ ha.ne']
    congr 1
    cases g t <;> cases h t <;> cases y t <;> norm_num [pairBet, hit]

section FiniteHistory

variable {X : Type*} [Fintype X]

/-- Conditional expectation of a terminal payoff over the next finite history.
Histories are in reverse chronological order. -/
noncomputable def historyExpectation (p : List X → X → ℝ) (pay : List X → ℝ) :
    ℕ → List X → ℝ
  | 0, h => pay h
  | n+1, h => ∑ x, p h x * historyExpectation p pay n (x :: h)

theorem history_expectation_mono (p : List X → X → ℝ) (hp : ∀ h x, 0 ≤ p h x)
    {f g : List X → ℝ} (leaves : ∀ h, f h ≤ g h) (n : ℕ) (h : List X) :
    historyExpectation p f n h ≤ historyExpectation p g n h := by
  induction n generalizing h with
  | zero => exact leaves _
  | succ n ih => exact Finset.sum_le_sum fun x _ => mul_le_mul_of_nonneg_left (ih _) (hp h x)

theorem history_moment_contraction (p : List X → X → ℝ) (hp : ∀ h x, 0 ≤ p h x)
    (V : List X → ℝ) {c : ℝ} (hc : 0 ≤ c)
    (step : ∀ h, ∑ x, p h x * V (x :: h) ≤ c * V h) (n : ℕ) (h : List X) :
    historyExpectation p V n h ≤ c ^ n * V h := by
  induction n generalizing h with
  | zero => simp [historyExpectation]
  | succ n ih =>
    calc
      _ ≤ ∑ x, p h x * (c ^ n * V (x :: h)) :=
        Finset.sum_le_sum fun x _ => mul_le_mul_of_nonneg_left (ih _) (hp h x)
      _ = c ^ n * ∑ x, p h x * V (x :: h) := by
        rw [Finset.mul_sum]
        exact Finset.sum_congr rfl fun _ _ => by ring
      _ ≤ c ^ n * (c * V h) := mul_le_mul_of_nonneg_left (step h) (pow_nonneg hc _)
      _ = _ := by ring

end FiniteHistory

noncomputable def rootOdds (η : ℝ) := Real.sqrt (1-η) / Real.sqrt η
noncomputable def affinity (η : ℝ) := 2 * Real.sqrt (η*(1-η))

private theorem rootOdds_facts {η : ℝ} (hp : 0 < η) (hlt : η < 1/2) :
    1 < rootOdds η ∧ rootOdds η ^ 2 = (1-η)/η ∧
    η * rootOdds η + (1-η) * (rootOdds η)⁻¹ = affinity η ∧ affinity η < 1 := by
  have hcomp : 0 < 1-η := by linarith
  have hx := Real.sqrt_pos.2 hp
  have hy := Real.sqrt_pos.2 hcomp
  have hsx := Real.sq_sqrt hp.le
  have hsy := Real.sq_sqrt hcomp.le
  have hxy : Real.sqrt η < Real.sqrt (1-η) := Real.sqrt_lt_sqrt (by linarith) (by linarith)
  unfold rootOdds affinity
  rw [Real.sqrt_mul hp.le]
  refine ⟨(one_lt_div hx).2 hxy, ?_, ?_, ?_⟩
  · rw [div_pow, hsx, hsy]
  · rw [inv_div]
    generalize Real.sqrt η = x at hsx hx ⊢
    generalize Real.sqrt (1-η) = y at hsy hy ⊢
    field_simp
    linear_combination -y^2 * hsx - x^2 * hsy
  · nlinarith [sq_pos_of_pos (sub_pos.mpr hxy)]

noncomputable def inverseRootWealth (η : ℝ) (h : History) : ℝ :=
  (h.map (challengerFactor (rootOdds η))).prod

private theorem root_factor_nonneg {η : ℝ} (hp : 0 < η) (hlt : η < 1/2) (y : Outcome) :
    0 ≤ challengerFactor (rootOdds η) y := by
  have hpos : 0 < rootOdds η := lt_trans zero_lt_one (rootOdds_facts hp hlt).1
  rcases y with ⟨u,v⟩
  cases u <;> cases v <;> simp [challengerFactor, hpos.le]

theorem inverse_sqrt_probe_contraction {η p₀ : ℝ} (P : ProbeLaw η)
    (hp : 0 < η) (hlt : η < 1/2) (hpos : 0 < p₀) (coverage : ∀ h, p₀ ≤ P.conflict h)
    (n : ℕ) :
    0 < p₀*(1-affinity η) ∧
    historyExpectation P.weight (inverseRootWealth η) n [] ≤ (1-p₀*(1-affinity η))^n := by
  obtain ⟨hu, _, heq, hrho⟩ := rootOdds_facts hp hlt
  let u := rootOdds η
  have hi : u⁻¹ ≤ 1 := (inv_le_one₀ (by dsimp [u]; linarith : 0 < u)).mpr hu.le
  have hcap := (coverage []).trans (P.conflict_mem []).2
  have hρ : 0 ≤ affinity η := by unfold affinity; positivity
  have hc : 0 ≤ 1-p₀*(1-affinity η) := by nlinarith [mul_nonneg hpos.le hρ]
  refine ⟨mul_pos hpos (sub_pos.mpr hrho), ?_⟩
  have step (h : History) : ∑ y, P.weight h y * challengerFactor u y ≤ 1-p₀*(1-affinity η) := by
    have hstep : P.miss h*u + (1-P.miss h)*u⁻¹ ≤ affinity η := by
      change η*u+(1-η)*u⁻¹=affinity η at heq
      nlinarith [mul_nonneg (sub_nonneg.mpr (P.calibrated h)) (sub_nonneg.mpr (hi.trans hu.le))]
    simp [Fintype.sum_prod_type, ProbeLaw.weight, bern, challengerFactor]
    nlinarith [mul_nonneg (P.conflict_mem h).1 (sub_nonneg.mpr hstep),
      mul_nonneg (sub_nonneg.mpr (coverage h)) (sub_nonneg.mpr hrho.le)]
  have stepV (h : History) :
      ∑ y, P.weight h y * inverseRootWealth η (y :: h) ≤
        (1-p₀*(1-affinity η))*inverseRootWealth η h := by
    have hz : 0 ≤ inverseRootWealth η h := by
      unfold inverseRootWealth
      apply List.prod_nonneg
      intro z hz
      obtain ⟨y, _, rfl⟩ := List.mem_map.mp hz
      exact root_factor_nonneg hp hlt y
    calc
      _ = (∑ y, P.weight h y * challengerFactor u y) * inverseRootWealth η h := by
        rw [Finset.sum_mul]
        apply Finset.sum_congr rfl
        intro y _
        simp [inverseRootWealth, u, mul_assoc]
      _ ≤ _ := mul_le_mul_of_nonneg_right (step h) hz
  simpa [inverseRootWealth] using history_moment_contraction P.weight
    (weight_nonneg P (by linarith)) (inverseRootWealth η) hc stepV n []

/-- In the noiseless experiment a single conflict rules the alternative out. -/
theorem noiseless_probe_survival (P : ProbeLaw 0) {p₀ : ℝ} (coverage : ∀ h, p₀ ≤ P.conflict h)
    (n : ℕ) : historyExpectation P.weight
      (fun h => if h.any Prod.fst then 0 else 1) n [] ≤ (1-p₀)^n := by
  let V : History → ℝ := fun h => if h.any Prod.fst then 0 else 1
  have step (h : History) : ∑ y, P.weight h y * V (y :: h) ≤ (1-p₀)*V h := by
    simp [V, Fintype.sum_prod_type, ProbeLaw.weight, bern]
    split <;> linarith [coverage h]
  simpa [V] using history_moment_contraction P.weight (weight_nonneg P (by norm_num)) V
    (sub_nonneg.mpr ((coverage []).trans (P.conflict_mem []).2)) step n []

/-- A finite design quotes exact rational work. The radical-valued moment bound
is checked by squaring a nonnegative number. -/
theorem rational_batch_threshold {η τ δ : ℚ} (k j d : ℕ) (hp : 0 ≤ η) (hlt : η ≤ 1)
    (ht : 0 ≤ τ) (hd : 0 ≤ δ)
    (quote : (k : ℚ)^2 * τ * (4*η*(1-η))^(j*d) ≤ δ^2) :
    (k : ℝ) * Real.sqrt (τ : ℝ) * affinity (η : ℝ) ^ (j*d) ≤ (δ : ℝ) := by
  have hs : 0 ≤ (η : ℝ) * (1-η) := mul_nonneg (by exact_mod_cast hp)
    (sub_nonneg.mpr (by exact_mod_cast hlt))
  have ha : affinity (η : ℝ)^2 = 4*(η : ℝ)*(1-η) := by
    unfold affinity
    rw [mul_pow, Real.sq_sqrt hs]
    ring
  have sq : ((k : ℝ) * Real.sqrt (τ : ℝ) * affinity (η : ℝ) ^ (j*d))^2 ≤ (δ : ℝ)^2 := by
    rw [mul_pow, mul_pow, Real.sq_sqrt (by exact_mod_cast ht), ← pow_mul, Nat.mul_comm (j*d) 2,
      pow_mul, ha]
    exact_mod_cast quote
  nlinarith [show 0 ≤ (δ : ℝ) by exact_mod_cast hd]

section Kernels

variable {H A Y R : Type*} [Fintype Y]

/-- The primitive observations are the kernel, costs and the acceptable sets.
Identifiability is stated on the raw probabilities. -/
structure Experiment (H A Y R : Type*) [Fintype Y] where
  prob : H → A → Y → ℝ
  positive : ∀ h a y, 0 < prob h a y
  mass : ∀ h a, ∑ y, prob h a y = 1
  cost : A → ℝ
  cost_pos : ∀ a, 0 < cost a
  good : H → Finset R
  good_ne : ∀ h, (good h).Nonempty
  rejects : ∀ r, ∃ h, r ∉ good h
  separates : ∀ h g, h ≠ g → ∃ a y, prob h a y ≠ prob g a y

noncomputable def kl (p q : Y → ℝ) := ∑ y, p y * Real.log (p y / q y)

private theorem scalar_kl {p q : ℝ} (hp : 0 < p) (hq : 0 < q) :
    p-q ≤ p*Real.log (p/q) := by
  have h := mul_le_mul_of_nonneg_left (Real.one_sub_inv_le_log_of_pos (div_pos hp hq)) hp.le
  rwa [inv_div, mul_sub, mul_one, show p*(q/p)=q by field_simp] at h

private theorem scalar_kl_strict {p q : ℝ} (hp : 0 < p) (hq : 0 < q) (hne : p ≠ q) :
    p-q < p*Real.log (p/q) := by
  have h := mul_lt_mul_of_pos_left (Real.log_lt_sub_one_of_pos (div_pos hq hp)
    (by simpa [div_eq_iff hp.ne'] using hne.symm)) hp
  rw [mul_sub, mul_one, show p*(q/p)=q by field_simp, Real.log_div hq.ne' hp.ne'] at h
  rw [Real.log_div hp.ne' hq.ne']
  linarith

theorem kl_nonnegative (D : Experiment H A Y R) (h g : H) (a : A) :
    0 ≤ kl (D.prob h a) (D.prob g a) := by
  have t := Finset.sum_le_sum (s := Finset.univ) fun y _ =>
    scalar_kl (D.positive h a y) (D.positive g a y)
  simpa [kl, Finset.sum_sub_distrib, D.mass] using t

theorem kl_positive_of_separates (D : Experiment H A Y R) {h g : H} (hne : h ≠ g) :
    ∃ a, 0 < kl (D.prob h a) (D.prob g a) := by
  obtain ⟨a,y,hy⟩ := D.separates h g hne
  have t := Finset.sum_lt_sum (s := Finset.univ) (fun i _ =>
    scalar_kl (D.positive h a i) (D.positive g a i))
    ⟨y, Finset.mem_univ _, scalar_kl_strict (D.positive h a y) (D.positive g a y) hy⟩
  exact ⟨a, by simpa [kl, Finset.sum_sub_distrib, D.mass] using t⟩

variable [Fintype H]

noncomputable def alternatives (D : Experiment H A Y R) (r : R) : Finset H := by
  classical exact Finset.univ.filter fun g => r ∉ D.good g

theorem alternatives_ne (D : Experiment H A Y R) (r : R) : (alternatives D r).Nonempty := by
  classical
  obtain ⟨g,hg⟩ := D.rejects r
  exact ⟨g, by simp [alternatives, hg]⟩

variable [Fintype A]

def costSimplex (A : Type*) [Fintype A] : Set (A → ℝ) :=
  {w | (∀ a, 0 ≤ w a) ∧ ∑ a, w a = 1}

private theorem simplex_compact : IsCompact (costSimplex A) := by
  have hclosed : IsClosed (costSimplex A) := by
    change IsClosed ({w : A → ℝ | ∀ a, 0 ≤ w a} ∩ {w : A → ℝ | ∑ a, w a = 1})
    apply IsClosed.inter
    · exact isClosed_iInter (f := fun a : A => {w : A → ℝ | 0 ≤ w a})
        (fun a => isClosed_le continuous_const (continuous_apply a))
        |> fun h => by simpa [Set.iInter_ofPred] using h
    · exact isClosed_eq (by fun_prop) continuous_const
  refine isCompact_Icc.of_isClosed_subset hclosed (s := Set.Icc (0 : A → ℝ) 1) ?_
  intro w hw
  refine ⟨hw.1, fun a => ?_⟩
  have := Finset.single_le_sum (f := w) (fun i _ => hw.1 i) (Finset.mem_univ a)
  simpa [hw.2] using this

noncomputable def rateAt (D : Experiment H A Y R) (h : H) (r : R) (w : A → ℝ) : ℝ :=
  (alternatives D r).inf' (alternatives_ne D r) fun g =>
    ∑ a, w a * (kl (D.prob h a) (D.prob g a) / D.cost a)

noncomputable def gamma (D : Experiment H A Y R) (h : H) (r : R) : ℝ :=
  sSup (rateAt D h r '' costSimplex A)

noncomputable def gammaStar (D : Experiment H A Y R) (h : H) : ℝ :=
  (D.good h).sup' (D.good_ne h) (gamma D h)

theorem answer_rate_attained_positive [Nonempty A] (D : Experiment H A Y R) (h : H)
    {r : R} (hr : r ∈ D.good h) :
    (∃ w ∈ costSimplex A, rateAt D h r w = gamma D h r) ∧
    0 < gamma D h r ∧ 0 < gammaStar D h := by
  classical
  let u : A → ℝ := fun _ => 1/(Fintype.card A : ℝ)
  have hcard : (0 : ℝ) < Fintype.card A := by exact_mod_cast Fintype.card_pos
  have hu : u ∈ costSimplex A := by
    refine ⟨fun _ => (div_pos zero_lt_one hcard).le, ?_⟩
    simp [u, hcard.ne']
  have hrate : 0 < rateAt D h r u := by
    apply (Finset.lt_inf'_iff _).2
    intro g hg
    have hne : h ≠ g := by
      intro he
      subst g
      simp [alternatives, hr] at hg
    obtain ⟨a,ha⟩ := kl_positive_of_separates D hne
    apply Finset.sum_pos'
    · intro i _
      exact mul_nonneg (hu.1 i) (div_nonneg (kl_nonnegative D h g i) (D.cost_pos i).le)
    · exact ⟨a, Finset.mem_univ _, mul_pos (div_pos zero_lt_one hcard) (div_pos ha (D.cost_pos a))⟩
  have hc : Continuous (rateAt D h r) := by
    unfold rateAt
    exact Continuous.finset_inf'_apply _ fun _ _ => by fun_prop
  obtain ⟨w,hw,hm⟩ := simplex_compact.exists_isMaxOn ⟨u,hu⟩ hc.continuousOn
  have hwmax : rateAt D h r w = gamma D h r := by
    refine le_antisymm (le_csSup (simplex_compact.bddAbove_image hc.continuousOn) ⟨w,hw,rfl⟩) ?_
    exact csSup_le ⟨_,u,hu,rfl⟩ (fun _ ⟨v,hv,e⟩ => e ▸ hm hv)
  have hγ := hrate.trans_le ((hm hu).trans hwmax.le)
  exact ⟨⟨w,hw,hwmax⟩, hγ, hγ.trans_le (Finset.le_sup' (gamma D h) hr)⟩

end Kernels

/-! Every answer absent from a class is charged to at least one model. The
argument allows a randomized output with an arbitrary common law. -/
theorem common_output_error {H R : Type*} [Fintype H] [Nonempty H] [Fintype R]
    (accept : H → R → Bool) (q : R → ℝ) (hq : ∀ r, 0 ≤ q r) (mass : ∑ r, q r = 1)
    (rejects : ∀ r, ∃ h, accept h r = false) :
    ∃ h, 1/(Fintype.card H : ℝ) ≤ ∑ r, if accept h r then 0 else q r := by
  classical
  have hcard : (0 : ℝ) < Fintype.card H := by exact_mod_cast Fintype.card_pos
  have hsum : 1 ≤ ∑ h, ∑ r, if accept h r then 0 else q r := by
    rw [Finset.sum_comm, ← mass]
    apply Finset.sum_le_sum
    intro r _
    obtain ⟨h,hh⟩ := rejects r
    have hterm := Finset.single_le_sum (s := Finset.univ)
      (f := fun g => if accept g r then 0 else q r)
      (fun g _ => by split <;> simp [hq]) (Finset.mem_univ h)
    simpa [hh] using hterm
  by_contra! hall
  have hs := Finset.sum_lt_sum_of_nonempty (s := Finset.univ) Finset.univ_nonempty
    (fun h _ => hall h)
  have hone : (∑ _ : H, (1 : ℝ)/(Fintype.card H : ℝ)) = 1 := by simp [hcard.ne']
  linarith

def c88Accept (h r : Fin 3) : Bool := decide (r ≠ (h + 2))

theorem c88_overlapping_non_helly_counterexample :
    (∀ h g : Fin 3, ∃ r, c88Accept h r = true ∧ c88Accept g r = true) ∧
    (∀ r, ∃ h, c88Accept h r = false) ∧
    (∀ (q : Fin 3 → ℝ), (∀ r, 0 ≤ q r) → ∑ r, q r = 1 →
      ∃ h, 1/3 ≤ ∑ r, if c88Accept h r then 0 else q r) := by
  have rejects : ∀ r, ∃ h, c88Accept h r = false := by decide
  exact ⟨by decide, rejects, fun q hq hm => by
    simpa using common_output_error c88Accept q hq hm rejects⟩

section Likelihood

variable {H A Y R : Type*} [Fintype Y]
abbrev Transcript (A Y : Type*) := List (A × Y)

noncomputable def kernelLikelihood (P : A → Y → ℝ) (s : Transcript A Y) : ℝ :=
  (s.map (fun ay => P ay.1 ay.2)).prod

noncomputable abbrev likelihood (D : Experiment H A Y R) (h : H) := kernelLikelihood (D.prob h)

theorem likelihood_pos (D : Experiment H A Y R) (h : H) (s : Transcript A Y) :
    0 < likelihood D h s := by
  induction s with
  | nil => exact zero_lt_one
  | cons ay s ih => exact mul_pos (D.positive h ay.1 ay.2) ih

noncomputable def hellinger (p q : Y → ℝ) := ∑ y, Real.sqrt (p y * q y)

theorem hellinger_le_one (D : Experiment H A Y R) (h g : H) (a : A) :
    hellinger (D.prob h a) (D.prob g a) ≤ 1 := by
  have term (y : Y) : Real.sqrt (D.prob h a y * D.prob g a y) ≤
      (D.prob h a y + D.prob g a y)/2 := by
    rw [Real.sqrt_mul (D.positive h a y).le]
    nlinarith [Real.sq_sqrt (D.positive h a y).le, Real.sq_sqrt (D.positive g a y).le,
      sq_nonneg (Real.sqrt (D.prob h a y) - Real.sqrt (D.prob g a y))]
  simpa [hellinger, ← Finset.sum_div, Finset.sum_add_distrib, D.mass] using
    Finset.sum_le_sum (s := Finset.univ) fun y _ => term y

noncomputable def likelihoodRoot (D : Experiment H A Y R) (h g : H) (s : Transcript A Y) :=
  Real.sqrt (likelihood D g s / likelihood D h s)

noncomputable def sampleLaw (D : Experiment H A Y R) (h : H)
    (design : Transcript A Y → A → ℝ) (s : Transcript A Y) (ay : A × Y) :=
  design s ay.1 * D.prob h ay.1 ay.2

variable [Fintype A]

private theorem likelihood_root_step (D : Experiment H A Y R) (h g : H)
    (design : Transcript A Y → A → ℝ) (s : Transcript A Y) :
    ∑ ay, sampleLaw D h design s ay * likelihoodRoot D h g (ay :: s) =
      (∑ a, design s a * hellinger (D.prob h a) (D.prob g a)) * likelihoodRoot D h g s := by
  rw [Fintype.sum_prod_type, Finset.sum_mul]
  apply Finset.sum_congr rfl
  intro a _
  rw [hellinger, Finset.mul_sum, Finset.sum_mul]
  apply Finset.sum_congr rfl
  intro y _
  change design s a * D.prob h a y *
      Real.sqrt ((D.prob g a y * likelihood D g s)/(D.prob h a y * likelihood D h s)) = _
  rw [mul_div_mul_comm, Real.sqrt_mul (div_pos (D.positive g a y) (D.positive h a y)).le,
    Real.sqrt_div (D.positive g a y).le, Real.sqrt_mul (D.positive h a y).le]
  have hp := Real.sqrt_pos.mpr (D.positive h a y)
  unfold likelihoodRoot
  field_simp
  linear_combination (design s a * Real.sqrt (D.prob g a y) *
    Real.sqrt (likelihood D g s / likelihood D h s)) * (Real.sq_sqrt (D.positive h a y).le).symm

/-- This finite-horizon induction only needs the bound on reachable prefixes.
It allows a time-dependent exploration mixture. -/
theorem history_contraction_to_horizon {X : Type*} [Fintype X] (N : ℕ)
    (p : List X → X → ℝ) (hp : ∀ s x, 0 ≤ p s x) (V : List X → ℝ)
    {c : ℝ} (hc : 0 ≤ c) (step : ∀ s : List X, s.length < N →
      ∑ x, p s x * V (x :: s) ≤ c * V s) (n : ℕ) (s : List X) (horizon : s.length + n ≤ N) :
    historyExpectation p V n s ≤ c^n * V s := by
  induction n generalizing s with
  | zero => simp [historyExpectation]
  | succ n ih =>
    calc
      _ ≤ ∑ x, p s x * (c^n * V (x :: s)) := by
        apply Finset.sum_le_sum
        intro x _
        exact mul_le_mul_of_nonneg_left (ih (x :: s) (by simp; omega)) (hp s x)
      _ = c^n * ∑ x, p s x * V (x :: s) := by
        rw [Finset.mul_sum]
        exact Finset.sum_congr rfl fun _ _ => by ring
      _ ≤ c^n * (c * V s) := mul_le_mul_of_nonneg_left (step s (by omega)) (pow_nonneg hc _)
      _ = _ := by ring

noncomputable def exploration (s : Transcript A Y) : ℝ := (Real.sqrt (s.length + 1 : ℝ))⁻¹

noncomputable def forcedDesign (policy : Transcript A Y → A → ℝ) (u : A → ℝ)
    (s : Transcript A Y) (a : A) := (1-exploration s)*policy s a + exploration s*u a

theorem forced_likelihood_moment (D : Experiment H A Y R) (h g : H)
    (policy : Transcript A Y → A → ℝ) (u : A → ℝ)
    (hp : ∀ s, policy s ∈ costSimplex A) (hu : u ∈ costSimplex A)
    {d : ℝ} (hd : 0 ≤ d)
    (separation : d ≤ ∑ a, u a * (1-hellinger (D.prob h a) (D.prob g a)))
    (n : ℕ) (hn : 0 < n) :
    historyExpectation (sampleLaw D h (forcedDesign policy u)) (likelihoodRoot D h g) n [] ≤
      Real.exp (-d * Real.sqrt n) := by
  let b := fun a => hellinger (D.prob h a) (D.prob g a)
  have hb (a : A) : 0 ≤ b a := Finset.sum_nonneg fun _ _ => Real.sqrt_nonneg _
  have hb1 (a : A) : b a ≤ 1 := hellinger_le_one D h g a
  have mix (v : A → ℝ) (hv : v ∈ costSimplex A) : ∑ a, v a * b a ≤ 1 := by
    rw [← hv.2]
    exact Finset.sum_le_sum fun a _ => by simpa using mul_le_mul_of_nonneg_left (hb1 a) (hv.1 a)
  have huv : ∑ a, u a * b a ≤ 1-d := by
    change d ≤ ∑ a, u a * (1-b a) at separation
    simp only [mul_sub, mul_one, Finset.sum_sub_distrib, hu.2] at separation
    linarith
  have hd1 : d ≤ 1 := by
    linarith [Finset.sum_nonneg (s := Finset.univ) fun a _ => mul_nonneg (hu.1 a) (hb a)]
  have hn1 : (1 : ℝ) ≤ n := by exact_mod_cast hn
  have hsn : 1 ≤ Real.sqrt n := by simpa using Real.sqrt_le_sqrt hn1
  have hsn0 : 0 < Real.sqrt n := by linarith
  have expPos (s : Transcript A Y) : 0 < exploration s := by unfold exploration; positivity
  have expLe (s : Transcript A Y) : exploration s ≤ 1 := by
    apply (inv_le_one₀ (by positivity)).mpr
    simp
  have nonneg (s : Transcript A Y) (a : A) : 0 ≤ forcedDesign policy u s a :=
    add_nonneg (mul_nonneg (sub_nonneg.mpr (expLe s)) ((hp s).1 a))
      (mul_nonneg (expPos s).le (hu.1 a))
  have hc : 0 ≤ 1-d/Real.sqrt n := sub_nonneg.mpr ((div_le_one hsn0).mpr (hd1.trans hsn))
  have step (s : Transcript A Y) (hs : s.length < n) :
      ∑ ay, sampleLaw D h (forcedDesign policy u) s ay * likelihoodRoot D h g (ay :: s) ≤
        (1-d/Real.sqrt n)*likelihoodRoot D h g s := by
    rw [likelihood_root_step]
    apply mul_le_mul_of_nonneg_right _ (Real.sqrt_nonneg _)
    have he : (Real.sqrt n)⁻¹ ≤ exploration s := by
      apply inv_anti₀ (by positivity)
      apply Real.sqrt_le_sqrt
      exact_mod_cast hs
    change (∑ a, ((1-exploration s)*policy s a + exploration s*u a)*b a) ≤ _
    simp_rw [add_mul, mul_assoc, Finset.sum_add_distrib, ← Finset.mul_sum]
    nlinarith [mul_le_mul_of_nonneg_left (mix _ (hp s)) (sub_nonneg.mpr (expLe s)),
      mul_le_mul_of_nonneg_left huv (expPos s).le, mul_le_mul_of_nonneg_left he hd,
      show d/Real.sqrt n = d * (Real.sqrt n)⁻¹ by ring]
  have hbound := history_contraction_to_horizon n (sampleLaw D h (forcedDesign policy u))
    (fun s ay => mul_nonneg (nonneg s ay.1) (D.positive h ay.1 ay.2).le)
    (likelihoodRoot D h g) hc step n [] (by simp)
  have hroot : likelihoodRoot D h g [] = 1 := by simp [likelihoodRoot, likelihood, kernelLikelihood]
  rw [hroot, mul_one] at hbound
  refine hbound.trans ?_
  calc
    _ ≤ Real.exp (-d/Real.sqrt n) ^ n := by
      apply pow_le_pow_left₀ hc _ n
      convert Real.add_one_le_exp (-d/Real.sqrt n) using 1
      ring
    _ = _ := by
      rw [← Real.exp_nat_mul]
      congr 1
      field_simp
      linear_combination d * (Real.sq_sqrt (Nat.cast_nonneg n))

end Likelihood

section StoppedLikelihood

variable {H A Y R : Type*} [Fintype Y]

/-- Randomized continuation, action selection and output use the same mechanism
under each hypothesis. The continuation probabilities are subprobabilities
because the policy can instead stop and issue an answer. -/
structure DecisionRule (A Y R : Type*) [Fintype A] [Fintype R] where
  act : Transcript A Y → A → ℝ
  finish : Transcript A Y → R → ℝ
  act_nonneg : ∀ s a, 0 ≤ act s a
  finish_nonneg : ∀ s r, 0 ≤ finish s r
  normalized : ∀ s, (∑ a, act s a) + ∑ r, finish s r = 1

variable [Fintype A] [Fintype R]

noncomputable def reachFactor (π : DecisionRule A Y R) : Transcript A Y → ℝ
  | [] => 1
  | ay :: s => π.act s ay.1 * reachFactor π s

noncomputable def terminalMass (D : Experiment H A Y R) (π : DecisionRule A Y R)
    (h : H) (r : R) (s : Transcript A Y) : ℝ :=
  reachFactor π s * π.finish s r * likelihood D h s

theorem terminal_mass_nonneg (D : Experiment H A Y R) (π : DecisionRule A Y R)
    (h : H) (r : R) (s : Transcript A Y) : 0 ≤ terminalMass D π h r s := by
  have hn : 0 ≤ reachFactor π s := by
    induction s with
    | nil => exact zero_le_one
    | cons ay s ih => exact mul_nonneg (π.act_nonneg s ay.1) ih
  exact mul_nonneg (mul_nonneg hn (π.finish_nonneg s r)) (likelihood_pos D h s).le

noncomputable def stoppedLogRatio (D : Experiment H A Y R) (h g : H) (s : Transcript A Y) :=
  Real.log (likelihood D h s / likelihood D g s)

omit [Fintype A] [Fintype R] in
theorem stopped_log_increment_bound (D : Experiment H A Y R) (h g : H)
    (L : ℝ) (bound : ∀ a y, |Real.log (D.prob h a y / D.prob g a y)| ≤ L)
    (s : Transcript A Y) : |stoppedLogRatio D h g s| ≤ s.length * L := by
  induction s with
  | nil => simp [stoppedLogRatio, likelihood, kernelLikelihood]
  | cons ay s ih =>
    have increment : stoppedLogRatio D h g (ay::s) =
        Real.log (D.prob h ay.1 ay.2 / D.prob g ay.1 ay.2) + stoppedLogRatio D h g s := by
      unfold stoppedLogRatio
      change Real.log ((D.prob h ay.1 ay.2 * likelihood D h s) /
        (D.prob g ay.1 ay.2 * likelihood D g s)) = _
      rw [mul_div_mul_comm, Real.log_mul (div_pos (D.positive h _ _) (D.positive g _ _)).ne'
        (div_pos (likelihood_pos D h s) (likelihood_pos D g s)).ne']
    rw [increment]
    calc
      _ ≤ _ := abs_add_le _ _
      _ ≤ L + s.length * L := add_le_add (bound _ _) ih
      _ = _ := by simp; ring

/-- Change of measure at an individual stopped transcript cancels every action,
stopping and output randomization, including actions of zero probability. -/
theorem stopped_change_of_measure (D : Experiment H A Y R) (π : DecisionRule A Y R)
    (h g : H) (r : R) (s : Transcript A Y) :
    terminalMass D π h r s * Real.exp (-stoppedLogRatio D h g s) = terminalMass D π g r s := by
  unfold stoppedLogRatio terminalMass
  rw [Real.exp_neg, Real.exp_log (div_pos (likelihood_pos D h s) (likelihood_pos D g s)), inv_div]
  field_simp [(likelihood_pos D h s).ne']

/-- The supporting-line proof of conditional Jensen works directly on the
countable set of finite, stopped transcripts. The first moment of length gives
absolute integrability of the log ratio. -/
theorem stopped_answer_likelihood_lower_bound (D : Experiment H A Y R) (π : DecisionRule A Y R)
    (h g : H) (r : R) {L p q δ : ℝ} (hδ : 0 < δ) (wrong : q ≤ δ)
    (bound : ∀ a y, |Real.log (D.prob h a y / D.prob g a y)| ≤ L)
    (firstMoment : Summable (fun s => terminalMass D π h r s * s.length))
    (hprob : HasSum (terminalMass D π h r) p) (gprob : HasSum (terminalMass D π g r) q) :
    p * Real.log (1/δ) + p * Real.log p ≤
      ∑' s, terminalMass D π h r s * stoppedLogRatio D h g s := by
  let w := terminalMass D π h r
  let v := terminalMass D π g r
  let S := stoppedLogRatio D h g
  have wn (s) : 0 ≤ w s := terminal_mass_nonneg D π h r s
  have hp : 0 ≤ p := hprob.nonneg wn
  have hs : Summable (fun s => w s * S s) := by
    apply Summable.of_norm_bounded (firstMoment.mul_right L)
    intro s
    rw [Real.norm_eq_abs, abs_mul, abs_of_nonneg (wn s), mul_assoc]
    exact mul_le_mul_of_nonneg_left (stopped_log_increment_bound D h g L bound s) (wn s)
  rcases hp.eq_or_lt with he | hp
  · subst p
    have hw (s) : w s = 0 := le_antisymm
      (by simpa [hprob.tsum_eq] using hprob.summable.le_tsum s (fun i _ => wn i)) (wn s)
    change _ ≤ ∑' s, w s * S s
    simp [hw]
  have scale := div_pos hp hδ
  have tangent (s) : w s * (Real.log (p/δ) + 1) - (p/δ)*v s ≤ w s * S s := by
    have changeLaw : w s * Real.exp (-S s) = v s := stopped_change_of_measure D π h g r s
    have b := Real.log_le_sub_one_of_pos (mul_pos scale (Real.exp_pos (-S s)))
    rw [Real.log_mul scale.ne' (Real.exp_pos _).ne', Real.log_exp] at b
    nlinarith [mul_le_mul_of_nonneg_left b (wn s),
      congrArg (fun z : ℝ => (p/δ)*z) changeLaw]
  have hsum := ((hprob.mul_right (Real.log (p/δ) + 1)).sub (gprob.mul_left (p/δ)))
  have hle := hsum.summable.tsum_le_tsum tangent hs
  rw [hsum.tsum_eq] at hle
  change _ ≤ ∑' s, w s * S s
  rw [Real.log_div hp.ne' hδ.ne'] at hle
  rw [one_div, Real.log_inv]
  have prod : p/δ*δ = p := div_mul_cancel₀ _ hδ.ne'
  nlinarith [mul_le_mul_of_nonneg_left wrong scale.le]

end StoppedLikelihood

section MLE

variable {H A Y R : Type*} [Fintype H] [Nonempty H] [Fintype Y]

noncomputable def maximumLikelihood (D : Experiment H A Y R) (s : Transcript A Y) : H :=
  Classical.choose (Finset.exists_mem_eq_sup' Finset.univ_nonempty (fun h => likelihood D h s))

theorem likelihood_le_mle (D : Experiment H A Y R) (s : Transcript A Y) (h : H) :
    likelihood D h s ≤ likelihood D (maximumLikelihood D s) s := by
  have hmax := (Classical.choose_spec
    (Finset.exists_mem_eq_sup' Finset.univ_nonempty (fun g => likelihood D g s))).2
  exact (Finset.le_sup' (fun g => likelihood D g s) (Finset.mem_univ h)).trans hmax.le

private theorem history_expectation_sum {X I : Type*} [Fintype X]
    (p : List X → X → ℝ) (f : I → List X → ℝ) (b : Finset I) (n : ℕ) (s : List X) :
    historyExpectation p (fun t => ∑ i ∈ b, f i t) n s = ∑ i ∈ b, historyExpectation p (f i) n s := by
  induction n generalizing s with
  | zero => rfl
  | succ n ih =>
    simp only [historyExpectation, ih, Finset.mul_sum]
    rw [Finset.sum_comm]

theorem finite_mle_forced_exploration_tail [Fintype A] [DecidableEq H]
    (D : Experiment H A Y R) (h : H) (policy : Transcript A Y → A → ℝ) (u : A → ℝ)
    (hp : ∀ s, policy s ∈ costSimplex A) (hu : u ∈ costSimplex A)
    {d : ℝ} (hd : 0 ≤ d) (hsep : ∀ g, g ≠ h →
      d ≤ ∑ a, u a * (1-hellinger (D.prob h a) (D.prob g a)))
    (n : ℕ) (hn : 0 < n) :
    historyExpectation (sampleLaw D h (forcedDesign policy u))
      (fun s => if maximumLikelihood D s = h then 0 else 1) n [] ≤
      (Fintype.card H - 1 : ℕ) * Real.exp (-d * Real.sqrt n) := by
  classical
  let others := Finset.univ.erase h
  let p := sampleLaw D h (forcedDesign policy u)
  have hnng (s : Transcript A Y) (ay : A × Y) : 0 ≤ p s ay := by
    have ht : exploration s ≤ 1 := by
      apply (inv_le_one₀ (by positivity)).mpr
      simp
    have hu' : 0 ≤ exploration s := by unfold exploration; positivity
    exact mul_nonneg (add_nonneg (mul_nonneg (sub_nonneg.mpr ht) ((hp s).1 ay.1))
      (mul_nonneg hu' (hu.1 ay.1))) (D.positive h ay.1 ay.2).le
  have major (s) : (if maximumLikelihood D s = h then (0 : ℝ) else 1) ≤
      ∑ g ∈ others, likelihoodRoot D h g s := by
    split_ifs with eq
    · exact Finset.sum_nonneg fun _ _ => Real.sqrt_nonneg _
    · have hm : maximumLikelihood D s ∈ others := Finset.mem_erase.mpr ⟨eq, Finset.mem_univ _⟩
      have hr := Real.sqrt_le_sqrt ((one_le_div (likelihood_pos D h s)).mpr (likelihood_le_mle D s h))
      exact (show 1 ≤ likelihoodRoot D h (maximumLikelihood D s) s by simpa [likelihoodRoot] using hr).trans
        (Finset.single_le_sum (f := fun g => likelihoodRoot D h g s) (fun _ _ => Real.sqrt_nonneg _) hm)
  have hb := history_expectation_mono p hnng major n []
  rw [history_expectation_sum] at hb
  refine hb.trans ((Finset.sum_le_sum (fun g (hg : g ∈ others) =>
    forced_likelihood_moment D h g policy u hp hu hd (hsep g (Finset.mem_erase.mp hg).1) n hn)).trans ?_)
  simp [others, Finset.card_erase_of_mem]

end MLE

noncomputable def c88Experiment : Experiment (Fin 3) Unit (Fin 3) (Fin 3) where
  prob h _ y := if h = y then 1/2 else 1/4
  positive h _ y := by split <;> norm_num
  mass h _ := by fin_cases h <;> norm_num [Fin.sum_univ_three]
  cost _ := 1
  cost_pos _ := zero_lt_one
  good h := Finset.univ.filter fun r => c88Accept h r
  good_ne := by decide
  rejects := by decide
  separates h g hn := ⟨(), h, by simp [Ne.symm hn]⟩

theorem c88_positive_answer_rate (h : Fin 3) : 0 < gammaStar c88Experiment h := by
  obtain ⟨r,hr⟩ := c88Experiment.good_ne h
  exact (answer_rate_attained_positive c88Experiment h (r := r) hr).2.2

theorem integer_score_threshold {a τ : ℚ} (ha : 1 < a) (ht : 1 < τ) :
    ∃ d : ℕ, (∀ z : ℤ, τ ≤ a^z ↔ (d : ℤ) ≤ z) ∧
      (∀ m : ℕ, τ ≤ a^m → d ≤ m) := by
  obtain ⟨n, _, hn⟩ := exists_nat_pow_near ht.le ha
  let ex : ∃ m : ℕ, τ ≤ a^m := ⟨n+1,hn.le⟩
  let d := Nat.find ex
  have hc : τ ≤ a^d := Nat.find_spec ex
  have minimal (m : ℕ) (hm : τ ≤ a^m) : d ≤ m := Nat.find_min' ex hm
  refine ⟨d, ?_, minimal⟩
  intro z
  cases z with
  | ofNat m =>
    simp only [Int.ofNat_eq_natCast, zpow_natCast, Int.ofNat_le]
    exact ⟨minimal m, fun hm => hc.trans (pow_le_pow_right₀ ha.le hm)⟩
  | negSucc m =>
    have ha' : 1 ≤ a^(m+1) := one_le_pow₀ ha.le
    have hi := (inv_le_one₀ (zero_lt_one.trans_le ha')).mpr ha'
    rw [zpow_negSucc]
    exact iff_of_false (not_le.mpr (hi.trans_lt ht)) (by omega)

section FixedSchedule

/-- A preannounced schedule may still have a different error probability at
every history. Ages and previous correct and incorrect replies are observable
to this kernel. -/
noncomputable def scheduledRisk {A : Type*} (conflict : A → Bool) (err : History → ℝ)
    (η τ : ℝ) : List A → History → ℝ → ℝ
  | [], _, z => if 1 < Real.sqrt τ*z then 1 else 0
  | a :: as, h, z =>
    if conflict a then
      (1-err h)*scheduledRisk conflict err η τ as ((true,false)::h) (z/(rootOdds η)) +
      err h*scheduledRisk conflict err η τ as ((true,true)::h) (z*rootOdds η)
    else scheduledRisk conflict err η τ as ((false,false)::h) z

theorem schedule_failure_bound {A : Type*} (conflict : A → Bool) (err : History → ℝ)
    {η τ : ℝ} (hp : 0 < η) (hlt : η < 1/2) (cal : ∀ h, err h ∈ Set.Icc 0 η)
    (actions : List A) (h : History) (z : ℝ) (hz : 0 ≤ z) :
    scheduledRisk conflict err η τ actions h z ≤
      Real.sqrt τ*z*affinity η^(actions.countP conflict) := by
  obtain ⟨hu,_,eqm,_⟩ := rootOdds_facts hp hlt
  have ui : (rootOdds η)⁻¹ ≤ 1 := (inv_le_one₀ (by linarith : 0 < rootOdds η)).mpr hu.le
  induction actions generalizing z h with
  | nil =>
    simp only [scheduledRisk, List.countP_nil, pow_zero, mul_one]
    split <;> first | linarith | positivity
  | cons a as ih =>
    cases ha : conflict a with
    | false => simpa [scheduledRisk, ha, List.countP_cons] using ih ((false,false)::h) z hz
    | true =>
      have he := cal h
      have he1 : 0 ≤ 1-err h := by linarith [he.2]
      have m : (1-err h)/(rootOdds η) + err h*rootOdds η ≤ affinity η := by
        rw [div_eq_mul_inv]
        nlinarith [mul_nonneg (sub_nonneg.mpr he.2) (sub_nonneg.mpr (ui.trans hu.le))]
      have hp' : 0 ≤ rootOdds η := (zero_lt_one.trans hu).le
      have rho : 0 ≤ affinity η := by unfold affinity; positivity
      simp only [scheduledRisk, ha, ↓reduceIte, List.countP_cons, pow_succ]
      calc
        _ ≤ (1-err h)*(Real.sqrt τ*(z/rootOdds η)*affinity η^as.countP conflict) +
              err h*(Real.sqrt τ*(z*rootOdds η)*affinity η^as.countP conflict) :=
          add_le_add (mul_le_mul_of_nonneg_left (ih _ _ (div_nonneg hz hp')) he1)
            (mul_le_mul_of_nonneg_left (ih _ _ (mul_nonneg hz hp')) he.1)
        _ = (Real.sqrt τ*z*affinity η^as.countP conflict) *
            ((1-err h)/rootOdds η + err h*rootOdds η) := by ring
        _ ≤ _ := by
          have := mul_le_mul_of_nonneg_left m (show 0 ≤ Real.sqrt τ*z*affinity η^as.countP conflict by positivity)
          convert this using 1
          ring

theorem integer_probe_batch_power_and_cost {A : Type*} {η τ δ : ℚ}
    {k j d : ℕ} (hd : 1 ≤ d) (batch : List A) (cost : A → ℚ) (conflict : Fin k → A → Bool)
    (coverage : ∀ g, d ≤ batch.countP (conflict g)) (err : Fin k → History → ℝ)
    (cal : ∀ g h, err g h ∈ Set.Icc 0 (η : ℝ)) (hp : 0 < η) (hlt : η < 1/2)
    (ht : 0 ≤ τ) (hδ : 0 ≤ δ) (quote : (k : ℚ)^2*τ*(4*η*(1-η))^(j*d) ≤ δ^2) :
    let actions := (List.replicate j batch).flatten
    (∀ g, j ≤ actions.countP (conflict g)) ∧
    (∑ g, scheduledRisk (conflict g) (err g) η τ actions [] 1) ≤ (δ : ℝ) ∧
    (actions.map cost).sum = (j : ℚ)*(batch.map cost).sum := by
  let actions := (List.replicate j batch).flatten
  have count (g) : actions.countP (conflict g) = j * batch.countP (conflict g) := by
    unfold actions
    induction j with
    | zero => simp
    | succ i _ => simp [List.replicate_succ, Nat.succ_mul, Nat.add_comm]
  have conflicts (g) : j*d ≤ actions.countP (conflict g) := by
    rw [count]
    exact Nat.mul_le_mul_left j (coverage g)
  have hj : j ≤ j*d := by simpa using Nat.mul_le_mul_left j hd
  refine ⟨fun g => hj.trans (conflicts g), ?_, ?_⟩
  · have hp' : 0 < (η : ℝ) := by exact_mod_cast hp
    have hlt' : (η : ℝ) < 1/2 := by simpa using (Rat.cast_lt (K := ℝ)).mpr hlt
    have rhole := (rootOdds_facts hp' hlt').2.2.2.le
    calc
      _ ≤ ∑ _ : Fin k, Real.sqrt (τ : ℝ) * affinity (η : ℝ)^(j*d) := by
        apply Finset.sum_le_sum
        intro g _
        have hb := schedule_failure_bound (τ := (τ : ℝ)) (conflict g) (err g) hp' hlt' (cal g) actions [] 1 zero_le_one
        rw [mul_one] at hb
        exact hb.trans (mul_le_mul_of_nonneg_left
          (pow_le_pow_of_le_one (by unfold affinity; positivity) rhole (conflicts g)) (Real.sqrt_nonneg _))
      _ ≤ _ := by
        simpa [mul_assoc] using rational_batch_threshold k j d hp.le (by linarith) ht hδ quote
  · change (actions.map cost).sum = _
    unfold actions
    induction j with
    | zero => simp
    | succ i _ => simp [List.replicate_succ]; ring

end FixedSchedule

section Epoch

inductive Owner where
  | read | probe | discover | maintain | plan | verify | compileMigrate | execute
  deriving DecidableEq

structure Charge (p : ℕ) where
  owner : Owner
  amount : Resource p
  nonneg : ∀ i, 0 ≤ amount i

def ownerSpent {p : ℕ} (journal : List (Charge p)) (o : Owner) (i : Fin p) : ℚ :=
  (journal.map (fun entry => if entry.owner = o then entry.amount i else 0)).sum

def spent {p : ℕ} (journal : List (Charge p)) (i : Fin p) : ℚ :=
  (journal.map (fun entry => entry.amount i)).sum

theorem eight_owner_accounting {p : ℕ} (journal : List (Charge p)) (i : Fin p) :
    spent journal i = ownerSpent journal .read i + ownerSpent journal .probe i +
      ownerSpent journal .discover i + ownerSpent journal .maintain i + ownerSpent journal .plan i +
      ownerSpent journal .verify i + ownerSpent journal .compileMigrate i + ownerSpent journal .execute i := by
  induction journal with
  | nil => simp [ownerSpent, spent]
  | cons e es ih =>
    obtain ⟨o,v,hv⟩ := e
    cases o <;> simp [spent, ownerSpent] at ih ⊢ <;> linarith only [ih]

/-- Every paid J7 transition is bound to its physical journal entries. An
exceptional exit remains reserved even if the live contract is invalidated. -/
inductive EpochRun {p : ℕ} {E : CausalExecModel p} {C : ControlFloor p}
    {B abort : Resource p} {M Mctrl : ℕ} (P : ChunkedPlanner E C B abort M Mctrl) :
    List (Charge p) → ChunkState E → Prop
  | start (entries : List (Charge p)) (exactInit : spent entries = P.Pinit) :
      EpochRun P entries P.initial
  | advance {entries : List (Charge p)} {s t : ChunkState E} (prev : EpochRun P entries s)
      (step : ChunkTransition E C B abort M Mctrl s t) (additional : List (Charge p))
      (charged : ∀ i, t.paid i = s.paid i + spent additional i) :
      EpochRun P (entries ++ additional) t

theorem epoch_path_invariant {p : ℕ} {E : CausalExecModel p} {C : ControlFloor p}
    {B abort : Resource p} {M Mctrl : ℕ} {P : ChunkedPlanner E C B abort M Mctrl}
    {journal s} (run : EpochRun P journal s) :
    (∃ k, ChunkRun P k s) ∧ ChunkInvariant E C B abort M Mctrl s ∧ spent journal = s.paid := by
  induction run with
  | start entries h => exact ⟨⟨0,.start⟩, P.initial_invariant, h⟩
  | advance _ step more charged ih =>
    obtain ⟨⟨k,r⟩,inv,account⟩ := ih
    refine ⟨⟨k+1,.advance r step⟩,chunk_invariant_preserved P.covers.2.1 inv step, ?_⟩
    funext i
    rw [charged, ← account]
    simp [spent]

theorem epoch_dual_guard {p : ℕ} {E : CausalExecModel p} {B abort : Resource p}
    {M Mctrl : ℕ} {s : ChunkState E} (chunk : ChunkAdmission E B abort M Mctrl s) :
    (∀ i, chunk.nextPaid i + rKeep (s.incumbent.node s.incumbent.root).reserve abort i ≤ B i) ∧
    s.incumbent.footprint + chunk.workspaceFootprint + Mctrl ≤ M :=
  ⟨admission_reserve chunk, chunk.coexistence_usage.trans chunk.coexistence_guard⟩

open MeasureTheory

theorem epoch_failure_union {Ω J : Type*} [MeasurableSpace Ω] [Fintype J]
    (μ : Measure Ω) [IsProbabilityMeasure μ] (F : ℕ → J → Set Ω) (length : ℕ → J → ℕ)
    {δ : ℝ} (hδ : 0 ≤ δ) (kraft : ∀ t, ∑ j, (1 : ℝ)/2^length t j ≤ 1)
    (risk : ∀ t j, μ.real (F t j) ≤ δ * umEpochWeight t * (1/2^length t j)) (T : ℕ) :
    μ.real (⋃ t ∈ Finset.range (T+1), ⋃ j, F t j) ≤ δ := by
  refine (measureReal_biUnion_finset_le _ _).trans ?_
  exact (Finset.sum_le_sum (fun t _ => measureReal_iUnion_fintype_le (μ := μ) (F t))).trans
    (um_epoch_kraft_risk_allocation length (fun t j => μ.real (F t j)) hδ kraft risk T)

theorem epoch_cost_and_risk {p : ℕ} {E : CausalExecModel p} {C : ControlFloor p}
    {B abort : Resource p} {M Mctrl : ℕ} {P : ChunkedPlanner E C B abort M Mctrl}
    {journal s} (run : EpochRun P journal s)
    {Ω R : Type*} [MeasurableSpace Ω] (μ : Measure Ω) [IsProbabilityMeasure μ]
    (S : Finset R) (ne : S.Nonempty) (realCost model : R → ℝ)
    (out : Ω → R) (survival power coverage : Set Ω) {δs δp δ₀ ε ζ ξ : ℝ}
    (risks : μ.real survival ≤ δs ∧ μ.real power ≤ δp ∧ μ.real coverage ≤ δ₀)
    (member : ∀ ω, out ω ∈ S)
    (cover : ∀ ω ∉ coverage, ∀ r ∈ S, |realCost r-model r| ≤ ξ)
    (solve : ∀ ω ∉ survival, ω ∉ power → model (out ω) ≤ S.inf' ne model + (ε+ζ)) :
    (∀ i, spent journal i + abort i ≤ B i) ∧
    (s.contractValid = true → (∀ i, spent journal i + s.incumbent.executable.resource E.initial i ≤ B i) ∧
      s.incumbent.executable.memory E.initial + Mctrl ≤ M) ∧
    μ.real {ω | S.inf' ne realCost + ε + ζ + 2*ξ < realCost (out ω)} ≤ δs+δp+δ₀ := by
  obtain ⟨⟨_,r⟩,_,account⟩ := epoch_path_invariant run
  obtain ⟨exitSafe,incumbentSafe,_⟩ := thmJ7_chunked_anytime_exit_and_monotonicity P r
  rw [account]
  refine ⟨exitSafe, fun live => ⟨(incumbentSafe live).1,(incumbentSafe live).2.1⟩, ?_⟩
  have included : {ω | S.inf' ne realCost + ε + ζ + 2*ξ < realCost (out ω)} ⊆
      (survival ∪ power) ∪ coverage := by
    intro ω bad
    by_contra hg
    simp only [Set.mem_union, not_or] at hg
    exact (not_lt_of_ge (approximate_operational_cover_transfer S ne realCost model
      (member ω) (cover ω hg.2) (solve ω hg.1.1 hg.1.2))) bad
  exact (measureReal_mono included).trans ((measureReal_union_le _ _).trans
    (add_le_add ((measureReal_union_le _ _).trans (add_le_add risks.1 risks.2.1)) risks.2.2))

theorem representation_gap_nonneg {R : Type*} (S : Finset R) (ne : S.Nonempty)
    (J : R → ℝ) (full : Set R) (inc : ∀ r ∈ S, r ∈ full) (bounded : BddBelow (J '' full)) :
    0 ≤ S.inf' ne J - sInf (J '' full) := by
  apply sub_nonneg.mpr
  exact Finset.le_inf' ne _ fun r hr => csInf_le bounded ⟨r, inc r hr, rfl⟩

end Epoch

section Blocks

private theorem sum_blocks {f b : ℕ → ℝ} (start : ℕ → ℕ) (hzero : start 0 = 0)
    (inc : StrictMono start) (hf : ∀ n, 0 ≤ f n) (hb : Summable b)
    (bound : ∀ k, ∑ t ∈ Finset.Ico (start k) (start (k+1)), f t ≤ b k) :
    Summable f := by
  have positive (k) : 0 ≤ b k := (Finset.sum_nonneg (fun t _ => hf t)).trans (bound k)
  have aux (k) : ∑ t ∈ Finset.range (start k), f t ≤ ∑ m ∈ Finset.range k, b m := by
    induction k with
    | zero => simp [hzero]
    | succ k ih =>
      rw [← Finset.sum_range_add_sum_Ico f (inc.monotone (Nat.le_succ k)), Finset.sum_range_succ]
      exact add_le_add ih (bound k)
  apply summable_of_sum_range_le hf
  intro N
  exact ((Finset.sum_le_sum_of_subset_of_nonneg (Finset.range_mono (inc.id_le N))
    (fun t _ _ => hf t)).trans (aux N)).trans (hb.sum_le_tsum _ (fun i _ => positive i))

private theorem shifted_poly_geometric (k : ℕ) {r : ℝ} (hr : 0 < r) (hlt : r < 1) :
    Summable fun m : ℕ => ((m+1 : ℕ) : ℝ)^k * r^m := by
  have h := (summable_pow_mul_geometric_of_norm_lt_one k
    (by simpa [Real.norm_eq_abs, abs_of_pos hr] using hlt : ‖r‖ < 1)).comp_injective Nat.succ_injective
  have hh := h.mul_right r⁻¹
  convert hh using 1
  funext m
  simp [pow_succ, mul_assoc, hr.ne']

/-- Each block has at most `(m+1)^k` indices. This coarser polynomial envelope
works for both square and quartic blocks without an integral comparison. -/
theorem geometric_block_summable {f : ℕ → ℝ} {r : ℝ} (hr : 0 < r) (hlt : r < 1)
    (k : ℕ) (hk : k ≠ 0) (hf : ∀ n, 0 ≤ f n)
    (bound : ∀ m n : ℕ, m^k ≤ n → n < (m+1)^k → f n ≤ r^m) : Summable f := by
  apply sum_blocks (fun m => m^k) (by simp [hk]) (fun _ _ h => Nat.pow_lt_pow_left h hk)
    hf (shifted_poly_geometric k hr hlt)
  intro m
  calc
    _ ≤ ∑ _ ∈ Finset.Ico (m^k) ((m+1)^k), r^m :=
      Finset.sum_le_sum fun n hn => bound m n (Finset.mem_Ico.mp hn).1 (Finset.mem_Ico.mp hn).2
    _ ≤ _ := by
      simp only [Finset.sum_const, nsmul_eq_mul, Nat.card_Ico]
      exact mul_le_mul_of_nonneg_right (by exact_mod_cast Nat.sub_le ((m+1)^k) (m^k))
        (pow_nonneg hr.le _)

theorem square_block_exponential_summable {d : ℝ} (hd : 0 < d) :
    Summable (fun t : ℕ => Real.exp (-d*Real.sqrt t)) := by
  apply geometric_block_summable (r := Real.exp (-d)) (Real.exp_pos _) (by simpa using hd)
    2 (by decide) (fun _ => (Real.exp_pos _).le)
  intro k t lo _
  rw [← Real.exp_nat_mul, Real.exp_le_exp]
  have h : (k : ℝ) ≤ Real.sqrt t :=
    (Real.le_sqrt (Nat.cast_nonneg k) (Nat.cast_nonneg t)).2 (by exact_mod_cast lo)
  nlinarith

theorem quartic_block_exponential_summable {d : ℝ} (hd : 0 < d) :
    Summable (fun n : ℕ => Real.exp (-d*Real.sqrt (Nat.sqrt n))) := by
  apply geometric_block_summable (r := Real.exp (-d)) (Real.exp_pos _) (by simpa using hd)
    4 (by decide) (fun _ => (Real.exp_pos _).le)
  intro m n lo _
  rw [← Real.exp_nat_mul, Real.exp_le_exp]
  have hlo : (m^2)*(m^2) ≤ n := by nlinarith only [lo]
  have hnat := Nat.le_sqrt.mpr hlo
  have h : (m : ℝ) ≤ Real.sqrt (Nat.sqrt n) :=
    (Real.le_sqrt (Nat.cast_nonneg m) (Nat.cast_nonneg _)).2 (by exact_mod_cast hnat)
  nlinarith

end Blocks

/-- The extra atom carries the entire probability of issuing an unacceptable
answer. The mass of acceptable answers may be strictly less than one. -/
theorem entropy_with_error_atom {R : Type*} (G : Finset R) (p : R → ℝ)
    (hn : ∀ r ∈ G, 0 ≤ p r) (hm : ∑ r ∈ G, p r ≤ 1) :
    -Real.log ((G.card : ℝ)+1) ≤ ∑ r ∈ G, p r * Real.log (p r) := by
  let u := (1 : ℝ)/((G.card : ℝ)+1)
  have hu : 0 < u := by dsimp [u]; positivity
  let e := 1-∑ r ∈ G, p r
  have hsum := Finset.sum_nonneg hn
  have he : e ∈ Set.Icc 0 1 := ⟨sub_nonneg.mpr hm, by dsimp [e]; linarith⟩
  have tangent (x : ℝ) (hx : 0 ≤ x) :
      x-u + x * Real.log u ≤ x * Real.log x := by
    rcases hx.eq_or_lt with eq | pos
    · subst x
      simp [hu.le]
    · have t := scalar_kl pos hu
      rw [Real.log_div pos.ne' hu.ne'] at t
      linarith
  have te : e*Real.log e ≤ 0 := mul_nonpos_of_nonneg_of_nonpos he.1 (Real.log_nonpos he.1 he.2)
  have hs := Finset.sum_le_sum (fun r (hr : r ∈ G) => tangent (p r) (hn r hr))
  simp only [Finset.sum_add_distrib, Finset.sum_sub_distrib, Finset.sum_const, nsmul_eq_mul,
    ← Finset.sum_mul] at hs
  have hnum : ((G.card : ℝ)+1)*u = 1 := by dsimp [u]; field_simp
  have hlog : Real.log u = -Real.log ((G.card : ℝ)+1) := by simp [u]
  have tr := tangent e he.1
  dsimp [e] at tr te
  nlinarith

/-- The complete transcript probability in a class is independent of which
member supplied the feedback. This includes randomized stopping and output. -/
noncomputable def issuedMass {A Y R : Type*} [Fintype A] [Fintype R]
    (π : DecisionRule A Y R) (P : A → Y → ℝ) (r : R) :=
  ∑' s : Transcript A Y, reachFactor π s * π.finish s r * kernelLikelihood P s

theorem obs_quotient_dichotomy {H A Y R : Type*} [Fintype R] [Fintype A]
    (P : H → A → Y → ℝ) (accept : H → R → Bool) :
    (∀ (V : Finset H) (_ : V.Nonempty) (kernel : A → Y → ℝ)
      (_ : ∀ h ∈ V, P h = kernel) (_ : ∀ r, ∃ h ∈ V, accept h r = false)
      (π : DecisionRule A Y R) (_ : ∑ r, issuedMass π kernel r = 1)
      (_ : ∀ a y, 0 ≤ kernel a y),
      ∃ h ∈ V, 1/(V.card : ℝ) ≤ ∑ r, if accept h r then 0 else issuedMass π (P h) r) ∧
    ((∀ k ∈ Set.range P, ∃ r, ∀ h, P h = k → accept h r = true) →
      ∃ choice : Set.range P → R,
        (∀ h, accept h (choice ⟨P h, h, rfl⟩) = true) ∧
        ∀ k l : Set.range P, k ≠ l → ∃ a y, k.val a y ≠ l.val a y) := by
  classical
  constructor
  · intro V hV kernel same rejects π total pos
    have : Nonempty {h // h ∈ V} := ⟨⟨hV.choose,hV.choose_spec⟩⟩
    have nonneg (r) : 0 ≤ issuedMass π kernel r := by
      apply tsum_nonneg
      intro s
      have hr : 0 ≤ reachFactor π s := by
        induction s with
        | nil => exact zero_le_one
        | cons ay s ih => exact mul_nonneg (π.act_nonneg _ _) ih
      have hk : 0 ≤ kernelLikelihood kernel s := by
        clear hr
        induction s with
        | nil => exact zero_le_one
        | cons ay s ih => exact mul_nonneg (pos _ _) ih
      exact mul_nonneg (mul_nonneg hr (π.finish_nonneg _ _)) hk
    obtain ⟨h,err⟩ := common_output_error (fun h : V => accept h.val) (issuedMass π kernel)
      nonneg total (fun r => by obtain ⟨h,hm,hr⟩ := rejects r; exact ⟨⟨h,hm⟩,hr⟩)
    exact ⟨h,h.property,by simpa [same h h.property] using err⟩
  · intro common
    choose choice hchoice using fun k : Set.range P => common k.val k.property
    refine ⟨choice, fun h => hchoice _ h rfl, ?_⟩
    intro k l differ
    by_contra! eq
    exact differ (Subtype.ext (funext fun a => funext fun y => eq a y))

section HistoryLevels

variable {X : Type*} [Fintype X]
open scoped Classical in
noncomputable def level (X : Type*) [Fintype X] : ℕ → Finset (List X)
  | 0 => {[]}
  | n+1 => (level X n).biUnion (fun s => Finset.univ.image (fun x : X => x :: s))

theorem mem_level (n : ℕ) (s : List X) : s ∈ level X n ↔ s.length = n := by
  classical
  induction n generalizing s with
  | zero => simp [level, List.length_eq_zero_iff]
  | succ n ih => cases s <;> simp [level, ih]

theorem sum_next_level (F : List X → ℝ) (n : ℕ) :
    ∑ t ∈ level X (n+1), F t = ∑ s ∈ level X n, ∑ x : X, F (x::s) := by
  classical
  rw [level]
  rw [Finset.sum_biUnion]
  · exact Finset.sum_congr rfl fun s _ => Finset.sum_image (by intro a _ b _ h; simpa using h)
  · intro s _ t _ st
    apply Finset.disjoint_left.mpr
    intro xs hs ht
    obtain ⟨a,_,rfl⟩ := Finset.mem_image.mp hs
    obtain ⟨b,_,e⟩ := Finset.mem_image.mp ht
    exact st (List.cons.inj e).2.symm

/-- Every finite family of terminal histories fits below a common cutoff. This
is monotone convergence on the countable disjoint union of finite histories. -/
theorem terminal_tsum_of_prefix_bound (f : List X → ℝ) (hn : ∀ s, 0 ≤ f s) {C : ℝ}
    (bounded : ∀ N, ∑ n ∈ Finset.range N, ∑ s ∈ level X n, f s ≤ C) :
    Summable f ∧ ∑' s, f s ≤ C := by
  classical
  have finite (S : Finset (List X)) : ∑ s ∈ S, f s ≤ C := by
    let N := S.sup List.length + 1
    have sub : S ⊆ (Finset.range N).biUnion (level X) := by
      intro s hs
      exact Finset.mem_biUnion.mpr ⟨s.length, Finset.mem_range.mpr (Nat.lt_succ_of_le
        (Finset.le_sup (f := List.length) hs)), (mem_level _ _).mpr rfl⟩
    have dis : ∀ i ∈ Finset.range N, ∀ j ∈ Finset.range N, i ≠ j → Disjoint (level X i) (level X j) := by
      intro i _ j _ hij
      exact Finset.disjoint_left.mpr fun s hi hj => hij (((mem_level _ _).mp hi).symm.trans ((mem_level _ _).mp hj))
    exact (Finset.sum_le_sum_of_subset_of_nonneg sub (fun s _ _ => hn s)).trans
      ((Finset.sum_biUnion (f := f) (by intro i hi j hj; exact dis i hi j hj)).le.trans (bounded N))
  exact ⟨summable_of_sum_le hn finite, Real.tsum_le_of_sum_le hn finite⟩

/-- The total mass-weighted amount released at terminal nodes is bounded by
the initial potential and the sum of predictable per-node charges. Pending
frontier potential is retained before taking the limit. -/
theorem finite_history_potential (V released charge : List X → ℝ)
    (hv : ∀ s, 0 ≤ V s) (hr : ∀ s, 0 ≤ released s) (hc : ∀ s, 0 ≤ charge s)
    (flow : ∀ s, released s + ∑ x : X, V (x :: s) ≤ V s + charge s)
    (total : Summable charge) :
    Summable released ∧ ∑' s, released s ≤ V [] + ∑' s, charge s := by
  classical
  let paid := fun n => ∑ s ∈ level X n, charge s
  let out := fun n => ∑ s ∈ level X n, released s
  let front := fun n => ∑ s ∈ level X n, V s
  have balance (N) : (∑ n ∈ Finset.range N, out n) + front N ≤ V [] + ∑ n ∈ Finset.range N, paid n := by
    induction N with
    | zero => simp [front, level]
    | succ n ih =>
      have f := Finset.sum_le_sum (s := level X n) fun s _ => flow s
      simp only [Finset.sum_add_distrib, ← sum_next_level] at f
      change out n + front (n+1) ≤ front n + paid n at f
      simp only [Finset.sum_range_succ]
      linarith
  apply terminal_tsum_of_prefix_bound released hr
  intro N
  have hpaid : ∑ n ∈ Finset.range N, paid n ≤ ∑' s, charge s := by
    unfold paid
    rw [← Finset.sum_biUnion]
    · exact total.sum_le_tsum _ (fun s _ => hc s)
    · intro i _ j _ ij
      exact Finset.disjoint_left.mpr fun s hi hj => ij (((mem_level _ _).mp hi).symm.trans ((mem_level _ _).mp hj))
  have hf : 0 ≤ front N := Finset.sum_nonneg (fun s _ => hv s)
  change ∑ n ∈ Finset.range N, out n ≤ _
  linarith [balance N]

end HistoryLevels

section Occupation

variable {H A Y R : Type*} [Fintype A] [Fintype Y] [Fintype R]

noncomputable def reachMass (D : Experiment H A Y R) (π : DecisionRule A Y R)
    (h : H) (s : Transcript A Y) := reachFactor π s * likelihood D h s

theorem reach_nonneg (D : Experiment H A Y R) (π : DecisionRule A Y R) (h : H)
    (s : Transcript A Y) : 0 ≤ reachMass D π h s := by
  induction s with
  | nil => simp [reachMass, reachFactor, likelihood, kernelLikelihood]
  | cons ay s ih =>
    change 0 ≤ (π.act s ay.1 * reachFactor π s) * (D.prob h ay.1 ay.2 * likelihood D h s)
    rw [mul_mul_mul_comm]
    exact mul_nonneg (mul_nonneg (π.act_nonneg _ _) (D.positive _ _ _).le) ih

theorem reach_next (D : Experiment H A Y R) (π : DecisionRule A Y R) (h : H)
    (s : Transcript A Y) (x : A × Y) :
    reachMass D π h (x :: s) = reachMass D π h s * sampleLaw D h π.act s x := by
  change (π.act s x.1 * reachFactor π s) * (D.prob h x.1 x.2 * likelihood D h s) =
    (reachFactor π s * likelihood D h s) * (π.act s x.1 * D.prob h x.1 x.2)
  ring

private theorem sample_mass (D : Experiment H A Y R) (π : DecisionRule A Y R) (h : H)
    (s : Transcript A Y) : ∑ x, sampleLaw D h π.act s x = ∑ a, π.act s a := by
  simp [Fintype.sum_prod_type, sampleLaw, ← Finset.mul_sum, D.mass]

noncomputable def physicalCharge (D : Experiment H A Y R) (π : DecisionRule A Y R)
    (h : H) (c : A → ℝ) (s : Transcript A Y) :=
  reachMass D π h s * ∑ a, π.act s a * c a

/-- General terminal potential inequality under the actual history kernel. -/
theorem terminal_potential_bound (D : Experiment H A Y R) (π : DecisionRule A Y R)
    (h : H) (V : Transcript A Y → ℝ) (c : A → ℝ) (hv : ∀ s, 0 ≤ V s)
    (hc : ∀ a, 0 ≤ c a) (finite : Summable (physicalCharge D π h c))
    (step : ∀ s a, ∑ y, D.prob h a y * V ((a,y)::s) ≤ V s + c a) :
    let released := fun s => (∑ r, terminalMass D π h r s)*V s
    Summable released ∧ ∑' s, released s ≤ V [] + ∑' s, physicalCharge D π h c s := by
  let W := reachMass D π h
  have totalStop (s) : ∑ r, terminalMass D π h r s = W s * ∑ r, π.finish s r := by
    rw [Finset.mul_sum]
    exact Finset.sum_congr rfl fun _ _ => by unfold terminalMass W reachMass; ring
  have hrel (s) : 0 ≤ (∑ r, terminalMass D π h r s)*V s :=
    mul_nonneg (Finset.sum_nonneg fun r _ => terminal_mass_nonneg D π h r s) (hv s)
  have flow (s) : (∑ r, terminalMass D π h r s)*V s + ∑ x : A × Y, W (x::s)*V (x::s) ≤
      W s*V s + physicalCharge D π h c s := by
    have next : ∑ x : A × Y, W (x::s)*V (x::s) =
        W s*∑ a, π.act s a * ∑ y, D.prob h a y * V ((a,y)::s) := by
      simp only [W, reach_next, sampleLaw, Fintype.sum_prod_type, Finset.mul_sum]
      exact Finset.sum_congr rfl fun a _ => Finset.sum_congr rfl fun y _ => by ring
    have dom := Finset.sum_le_sum (s := Finset.univ) fun a _ =>
      mul_le_mul_of_nonneg_left (step s a) (π.act_nonneg s a)
    rw [next, totalStop]
    simp only [mul_add, Finset.sum_add_distrib, ← Finset.sum_mul] at dom
    have eq := π.normalized s
    change _ ≤ W s*V s + W s*∑ a, π.act s a*c a
    nlinarith only [mul_le_mul_of_nonneg_left dom (reach_nonneg D π h s),
      congrArg (fun z : ℝ => W s*V s*z) eq]
  have result := finite_history_potential (fun s => W s*V s) _ _
    (fun s => mul_nonneg (reach_nonneg D π h s) (hv s)) hrel
    (fun s => mul_nonneg (reach_nonneg D π h s) (Finset.sum_nonneg fun a _ =>
      mul_nonneg (π.act_nonneg s a) (hc a))) flow finite
  have hi : W [] = 1 := by simp [W, reachMass, reachFactor, likelihood, kernelLikelihood]
  simpa only [hi, one_mul, physicalCharge] using result

noncomputable def centeredLog (D : Experiment H A Y R) (h g : H) : Transcript A Y → ℝ
  | [] => 0
  | (a,y) :: s => centeredLog D h g s +
      (Real.log (D.prob h a y / D.prob g a y) - kl (D.prob h a) (D.prob g a))

theorem stopped_martingale_second_moment (D : Experiment H A Y R) (π : DecisionRule A Y R)
    (h g : H) {L : ℝ} (hL : 0 ≤ L)
    (bound : ∀ a y, |Real.log (D.prob h a y / D.prob g a y)| ≤ L)
    (finite : Summable (physicalCharge D π h (fun _ => 1))) :
    let V := fun s => (∑ r, terminalMass D π h r s)*(centeredLog D h g s)^2
    Summable V ∧ ∑' s, V s ≤ 4*L^2 * ∑' s, physicalCharge D π h (fun _ => 1) s := by
  let c : A → ℝ := fun _ => 4*L^2
  have scalar (s) : physicalCharge D π h c s = (4*L^2)*physicalCharge D π h (fun _ => 1) s := by
    simp [c, physicalCharge, ← Finset.sum_mul]
    ring
  have fcost : Summable (physicalCharge D π h c) := (finite.mul_left _).congr fun s => (scalar s).symm
  have step (s : Transcript A Y) (a : A) : ∑ y, D.prob h a y * centeredLog D h g ((a,y)::s)^2
      ≤ centeredLog D h g s ^ 2 + c a := by
    let p := D.prob h a
    let ℓ := fun y => Real.log (D.prob h a y / D.prob g a y)
    let b := kl p (D.prob g a)
    let M := centeredLog D h g s
    have mean : ∑ y, p y * (ℓ y-b) = 0 := by
      simp only [mul_sub, Finset.sum_sub_distrib, ← Finset.sum_mul]
      change b - (∑ y, D.prob h a y)*b = 0
      rw [D.mass]; ring
    have bk : b ≤ L := by
      calc
        _ ≤ ∑ y, p y*L := Finset.sum_le_sum fun y _ =>
          mul_le_mul_of_nonneg_left (abs_le.mp (bound a y)).2 (D.positive h a y).le
        _ = _ := by rw [← Finset.sum_mul, show ∑ y, p y = 1 from D.mass _ _, one_mul]
    have bounds (y) : (ℓ y-b)^2 ≤ c a := by
      obtain ⟨lo,hi⟩ := abs_le.mp (bound a y)
      change -L ≤ ℓ y at lo
      change ℓ y ≤ L at hi
      have bpos : 0 ≤ b := kl_nonnegative D h g a
      have left : 0 ≤ 2*L + (ℓ y-b) := by linarith
      have right : 0 ≤ 2*L - (ℓ y-b) := by linarith
      dsimp [c]
      nlinarith [mul_nonneg left right]
    calc
      _ = (∑ y, p y)*M^2 + 2*M*(∑ y, p y*(ℓ y-b)) + ∑ y, p y*(ℓ y-b)^2 := by
        rw [Finset.sum_mul, Finset.mul_sum, ← Finset.sum_add_distrib, ← Finset.sum_add_distrib]
        exact Finset.sum_congr rfl fun y _ => by change p y*(M+(ℓ y-b))^2 = _; ring
      _ ≤ M^2 + ∑ y, p y*c a := by
        rw [mean, mul_zero, add_zero, show ∑ y, p y = 1 from D.mass _ _, one_mul]
        exact add_le_add_right (Finset.sum_le_sum fun y _ =>
          mul_le_mul_of_nonneg_left (bounds y) (D.positive h a y).le) _
      _ = _ := by rw [← Finset.sum_mul, show ∑ y, p y = 1 from D.mass _ _, one_mul]
  have answer := terminal_potential_bound D π h (fun s => centeredLog D h g s ^ 2) c
    (fun _ => sq_nonneg _) (fun _ => by dsimp [c]; positivity) fcost step
  simpa only [centeredLog, ne_eq, OfNat.ofNat_ne_zero, not_false_eq_true, zero_pow,
    zero_add, scalar, tsum_mul_left] using answer

end Occupation

section FixedDesignTesting

variable {X : Type*} [Fintype X]

private theorem weighted_affinity_bound (p q t : X → ℝ) (hp : ∀ x, 0 ≤ p x)
    (hq : ∀ x, 0 ≤ q x) (ht : ∀ x, t x ∈ Set.Icc 0 1) (hqsum : ∑ x, q x = 1)
    {δ : ℝ} (err : ∑ x, t x*p x ≤ δ) :
    ∑ x, t x*Real.sqrt (p x*q x) ≤ Real.sqrt δ := by
  have hp' : 0 ≤ ∑ x, t x*p x := Finset.sum_nonneg fun x _ => mul_nonneg (ht x).1 (hp x)
  have hq' : ∑ x, t x*q x ≤ 1 := by
    rw [← hqsum]
    exact Finset.sum_le_sum fun x _ => mul_le_of_le_one_left (hq x) (ht x).2
  have cs := Finset.sum_sq_le_sum_mul_sum_of_sq_le_mul Finset.univ
    (fun x _ => mul_nonneg (ht x).1 (hp x)) (fun x _ => mul_nonneg (ht x).1 (hq x))
    (r := fun x => t x*Real.sqrt (p x*q x)) (fun x _ => by rw [mul_pow, Real.sq_sqrt (mul_nonneg (hp x) (hq x))]; exact le_of_eq (by ring))
  nlinarith [mul_le_of_le_one_right hp' hq', Real.sq_sqrt (hp'.trans err), Real.sqrt_nonneg δ]

/-- Round-count lower bound for a randomized two-point test on a fixed product
design. The affinity is that of the joint action/feedback laws in one round. -/
theorem fixed_design_hellinger_cost_lower (p q : X → ℝ) (hp : ∀ x, 0 ≤ p x) (hq : ∀ x, 0 ≤ q x)
    (pm : ∑ x, p x = 1) (qm : ∑ x, q x = 1) {δ : ℝ} (hδ : 0 < δ)
    (hr : 0 < hellinger p q) (hlt : hellinger p q < 1) (n : ℕ)
    (test : (Fin n → X) → ℝ) (ht : ∀ z, test z ∈ Set.Icc 0 1)
    (ep : ∑ z, test z*(∏ i, p (z i)) ≤ δ) (eq : ∑ z, (1-test z)*(∏ i, q (z i)) ≤ δ) :
    Real.log (1/(4*δ))/(-2*Real.log (hellinger p q)) ≤ n := by
  classical
  let P := fun z : Fin n → X => ∏ i, p (z i)
  let Q := fun z : Fin n → X => ∏ i, q (z i)
  have pn z : 0 ≤ P z := Finset.prod_nonneg (fun i _ => hp _)
  have qn z : 0 ≤ Q z := Finset.prod_nonneg (fun i _ => hq _)
  have mass (f : X → ℝ) (m : ∑ x, f x = 1) : ∑ z : Fin n → X, ∏ i, f (z i) = 1 := by
    rw [← Fintype.prod_sum]
    simp [m]
  have h1 := weighted_affinity_bound P Q test pn qn ht (mass q qm) ep
  have h2 := weighted_affinity_bound Q P (fun z => 1-test z) qn pn
    (fun z => ⟨sub_nonneg.mpr (ht z).2, sub_le_self 1 (ht z).1⟩) (mass p pm) eq
  have ident : hellinger p q ^ n = ∑ z, Real.sqrt (P z*Q z) := by
    calc
      _ = ∏ _ : Fin n, ∑ y, Real.sqrt (p y*q y) := by simp [hellinger]
      _ = _ := by
        rw [Fintype.prod_sum]
        apply Finset.sum_congr rfl
        intro z _
        unfold P Q
        rw [← Finset.prod_mul_distrib]
        exact (Real.sqrt_prod _ fun i _ => mul_nonneg (hp (z i)) (hq (z i))).symm
  have hh : hellinger p q ^ n ≤ 2*Real.sqrt δ := by
    rw [ident]
    calc
      _ = (∑ z, test z*Real.sqrt (P z*Q z)) +
            ∑ z, (1-test z)*Real.sqrt (Q z*P z) := by
        rw [← Finset.sum_add_distrib]
        exact Finset.sum_congr rfl fun z _ => by rw [mul_comm (Q z) (P z)]; ring
      _ ≤ _ := by linarith
  have sq : (hellinger p q ^ n)^2 ≤ 4*δ := by
    nlinarith [sq_le_sq' (by linarith [pow_pos hr n, Real.sqrt_nonneg δ] :
      -(2*Real.sqrt δ) ≤ hellinger p q ^ n) hh, Real.sq_sqrt hδ.le]
  have hl := Real.log_le_log (sq_pos_of_pos (pow_pos hr n)) sq
  rw [Real.log_pow, Real.log_pow] at hl
  rw [one_div, Real.log_inv]
  apply (div_le_iff₀ (by linarith [Real.log_neg hr hlt] : 0 < -2*Real.log (hellinger p q))).mpr
  push_cast at hl
  linarith

/-- Price the round-count bound in physical units using a positive per-probe floor. -/
theorem fixed_design_hellinger_physical_cost_lower (p q : X → ℝ)
    (hp : ∀ x, 0 ≤ p x) (hq : ∀ x, 0 ≤ q x) (pm : ∑ x, p x = 1) (qm : ∑ x, q x = 1)
    {δ cmin totalCost : ℝ} (hδ : 0 < δ) (hr : 0 < hellinger p q) (hlt : hellinger p q < 1)
    (n : ℕ) (test : (Fin n → X) → ℝ) (ht : ∀ z, test z ∈ Set.Icc 0 1)
    (ep : ∑ z, test z*(∏ i, p (z i)) ≤ δ) (eq : ∑ z, (1-test z)*(∏ i, q (z i)) ≤ δ)
    (price : 0 < cmin) (charged : (n : ℝ) * cmin ≤ totalCost) :
    (Real.log (1/(4*δ))/(-2*Real.log (hellinger p q))) * cmin ≤ totalCost :=
  (mul_le_mul_of_nonneg_right
    (fixed_design_hellinger_cost_lower p q hp hq pm qm hδ hr hlt n test ht ep eq) price.le).trans charged

end FixedDesignTesting

section TerminalCosts

variable {H A Y R : Type*} [Fintype A] [Fintype Y] [Fintype R]

noncomputable def pathCost (c : A → ℝ) (s : Transcript A Y) := (s.map (fun x => c x.1)).sum

omit [Fintype A] [Fintype Y] in
theorem path_cost_nonneg (c : A → ℝ) (hc : ∀ a, 0 ≤ c a) (s : Transcript A Y) :
    0 ≤ pathCost c s := by
  induction s with
  | nil => exact le_rfl
  | cons x s ih => exact add_nonneg (hc x.1) ih

theorem terminal_cost_bound (D : Experiment H A Y R) (π : DecisionRule A Y R) (h : H)
    (c : A → ℝ) (hc : ∀ a, 0 ≤ c a) (finite : Summable (physicalCharge D π h c)) :
    let f := fun s => (∑ r, terminalMass D π h r s)*pathCost c s
    Summable f ∧ ∑' s, f s ≤ ∑' s, physicalCharge D π h c s := by
  have step (s : Transcript A Y) (a : A) : ∑ y, D.prob h a y*pathCost c ((a,y)::s)
      ≤ pathCost c s + c a := by
    change ∑ y, D.prob h a y * (c a + pathCost c s) ≤ _
    rw [← Finset.sum_mul, D.mass, one_mul, add_comm]
  simpa [pathCost] using terminal_potential_bound D π h (pathCost c) c (path_cost_nonneg c hc) hc finite step

theorem probability_issued (D : Experiment H A Y R) (π : DecisionRule A Y R) (h : H) :
    Summable (fun s => ∑ r, terminalMass D π h r s) ∧
    ∑' s, ∑ r, terminalMass D π h r s ≤ 1 := by
  have step (s : Transcript A Y) (a : A) : ∑ y, D.prob h a y * (1 : ℝ) ≤ 1+0 := by simp [D.mass]
  have zeroCost : Summable (physicalCharge D π h (fun _ => 0)) := by
    convert (summable_zero : Summable (fun _ : Transcript A Y => (0 : ℝ))) using 1
    funext s
    simp [physicalCharge]
  simpa [physicalCharge] using terminal_potential_bound D π h (fun _ => 1) (fun _ => 0)
    (fun _ => zero_le_one) (fun _ => le_rfl) zeroCost step

theorem answer_mass_summable (D : Experiment H A Y R) (π : DecisionRule A Y R) (h : H) (r : R) :
    Summable (terminalMass D π h r) :=
  (probability_issued D π h).1.of_nonneg_of_le (terminal_mass_nonneg D π h r)
    fun s => Finset.single_le_sum (fun i _ => terminal_mass_nonneg D π h i s) (Finset.mem_univ r)

theorem time_le_cost (D : Experiment H A Y R) (π : DecisionRule A Y R) (h : H)
    {cmin : ℝ} (hc : 0 < cmin) (floor : ∀ a, cmin ≤ D.cost a)
    (finite : Summable (physicalCharge D π h D.cost)) :
    Summable (physicalCharge D π h (fun _ => 1)) ∧
    ∑' s, physicalCharge D π h (fun _ => 1) s ≤ (∑' s, physicalCharge D π h D.cost s)/cmin := by
  let t := physicalCharge D π h (fun _ => 1)
  let C := physicalCharge D π h D.cost
  have tn (s) : 0 ≤ t s := mul_nonneg (reach_nonneg D π h s)
    (Finset.sum_nonneg fun a _ => mul_nonneg (π.act_nonneg s a) zero_le_one)
  have pt (s) : t s ≤ C s/cmin := by
    apply (le_div_iff₀ hc).mpr
    unfold t C physicalCharge
    rw [mul_assoc, Finset.sum_mul]
    apply mul_le_mul_of_nonneg_left _ (reach_nonneg _ _ _ _)
    exact Finset.sum_le_sum fun a _ => by simpa using mul_le_mul_of_nonneg_left (floor a) (π.act_nonneg s a)
  have dom : Summable fun s => C s/cmin := finite.div_const cmin
  have ht := dom.of_nonneg_of_le tn pt
  refine ⟨ht, ?_⟩
  simpa [tsum_div_const] using ht.tsum_le_tsum pt dom

omit [Fintype A] [Fintype R] in
theorem stopped_centering_identity (D : Experiment H A Y R) (h g : H) (s : Transcript A Y) :
    stoppedLogRatio D h g s = pathCost (fun a => kl (D.prob h a) (D.prob g a)) s + centeredLog D h g s := by
  induction s with
  | nil => simp [stoppedLogRatio, likelihood, kernelLikelihood, pathCost, centeredLog]
  | cons ay s ih =>
    obtain ⟨a,y⟩ := ay
    change Real.log ((D.prob h a y*likelihood D h s)/(D.prob g a y*likelihood D g s)) =
      (kl (D.prob h a) (D.prob g a) + pathCost (fun i => kl (D.prob h i) (D.prob g i)) s) +
        (centeredLog D h g s+(Real.log (D.prob h a y/D.prob g a y)-kl (D.prob h a) (D.prob g a)))
    rw [mul_div_mul_comm, Real.log_mul (div_pos (D.positive _ _ _) (D.positive _ _ _)).ne'
      (div_pos (likelihood_pos D h s) (likelihood_pos D g s)).ne']
    change _ + stoppedLogRatio D h g s = _
    rw [ih]
    ring

/-- Finite Cauchy–Schwarz followed by monotone convergence gives the stopped
answer-event square-root penalty, including zero-probability answers. -/
theorem countable_event_cauchy {I : Type*} (w : I → ℝ) (f : I → ℝ) (hn : ∀ i, 0 ≤ w i)
    (h1 : Summable w) (h2 : Summable fun i => w i * (f i)^2) :
    Summable (fun i => w i * f i) ∧
    |∑' i, w i*f i| ≤ Real.sqrt ((∑' i, w i)*(∑' i, w i*(f i)^2)) := by
  let B := Real.sqrt ((∑' i, w i)*(∑' i, w i*(f i)^2))
  have n2 (i) : 0 ≤ w i * (f i)^2 := mul_nonneg (hn i) (sq_nonneg _)
  have finiteBound (s : Finset I) : ∑ i ∈ s, |w i*f i| ≤ B := by
    have h := Finset.sum_sq_le_sum_mul_sum_of_sq_le_mul s (fun i _ => hn i) (fun i _ => n2 i)
      (r := fun i => |w i*f i|) (fun i _ => by rw [sq_abs]; exact le_of_eq (by ring))
    have hm := mul_le_mul (h1.sum_le_tsum s (fun i _ => hn i)) (h2.sum_le_tsum s (fun i _ => n2 i))
      (Finset.sum_nonneg (fun i _ => n2 i)) (tsum_nonneg hn)
    exact Real.le_sqrt_of_sq_le (h.trans hm)
  have ha := summable_of_sum_le (fun i => abs_nonneg (w i*f i)) finiteBound
  have hnorm : Summable (fun i => ‖w i * f i‖) := ha
  have hs : Summable (fun i => w i*f i) := hnorm.of_norm
  refine ⟨hs, ?_⟩
  exact (norm_tsum_le_tsum_norm hnorm).trans (ha.tsum_le_of_sum_le finiteBound)

end TerminalCosts

section Versions

open scoped ENNReal
variable {H A Y R : Type*} [Fintype A] [Fintype Y]

noncomputable def branchSet (b : H → A → Y) (V : Finset H) (a : A) (y : Y) : Finset H := by
  classical exact V.filter fun h => b h a = y

def commonAnswer (G : H → Set R) (V : Finset H) := ∃ r, ∀ h ∈ V, r ∈ G h

def splitting (b : H → A → Y) (V : Finset H) (a : A) :=
  ∀ y, (branchSet b V a y).Nonempty → (branchSet b V a y).card < V.card

open scoped Classical in
noncomputable def versionValue (b : H → A → Y) (G : H → Set R) (cost : A → ℝ≥0∞)
    (V : Finset H) : ℝ≥0∞ :=
  if commonAnswer G V then 0 else
    Finset.univ.inf fun a => if splitting b V a then cost a +
      Finset.univ.sup (fun y => if (branchSet b V a y).Nonempty
        then versionValue b G cost (branchSet b V a y) else 0) else ⊤
termination_by V.card
decreasing_by solve_by_elim

open scoped Classical in
/-- The strong recursion is extensional on every version space. -/
theorem noiseless_version_space_bellman (b : H → A → Y) (G : H → Set R) (cost : A → ℝ≥0∞)
    (F : Finset H → ℝ≥0∞)
    (recurrence : ∀ V, F V = (if commonAnswer G V then 0 else
      Finset.univ.inf fun a => if splitting b V a then cost a + Finset.univ.sup
        (fun y => if (branchSet b V a y).Nonempty then F (branchSet b V a y) else 0) else ⊤))
    (V : Finset H) : F V = versionValue b G cost V := by
  classical
  induction V using (measure (fun W : Finset H => W.card)).wf.induction with
  | h V ih =>
    rw [recurrence V, versionValue]
    split_ifs with common
    · rfl
    · congr 1
      funext a
      split_ifs with cut
      · congr 2
        funext y
        split_ifs with nonempty
        · exact ih _ (cut y nonempty)
        · rfl
      · rfl

/-- Each balanced observation reduces the remaining cardinality, even when the
action itself is history dependent. After the quoted ceiling at most one
hypothesis can survive. -/
theorem balanced_split_depth (K : ℕ) {α : ℝ} (hK : 0 < K) (hα : 0 < α) (hlt : α < 1)
    (sizes : ℕ → ℕ) (initial : sizes 0 ≤ K)
    (shrink : ∀ t, 1 < sizes t → (sizes (t+1) : ℝ) ≤ (1-α)*(sizes t))
    (mono : Antitone sizes) :
    sizes ⌈Real.log K / (-Real.log (1-α))⌉₊ ≤ 1 := by
  let n := ⌈Real.log K / (-Real.log (1-α))⌉₊
  change sizes n ≤ 1
  by_contra! hbad
  have decay (i) (hi : i ≤ n) : (sizes i : ℝ) ≤ (1-α)^i*K := by
    induction i with
    | zero => simpa using (Nat.cast_le.mpr initial : (sizes 0 : ℝ) ≤ K)
    | succ i ih =>
      have hi' := Nat.le_of_succ_le hi
      calc
        _ ≤ (1-α)*sizes i := shrink i (hbad.trans_le (mono hi'))
        _ ≤ (1-α)*((1-α)^i*K) := mul_le_mul_of_nonneg_left (ih hi') (by linarith)
        _ = _ := by ring
  have h1 : 0 < 1-α := by linarith
  have hneg := Real.log_neg h1 (by linarith)
  have bound := (div_le_iff₀ (neg_pos.mpr hneg)).mp (Nat.le_ceil (Real.log K / (-Real.log (1-α))))
  change Real.log K ≤ (n : ℝ)*(-Real.log (1-α)) at bound
  have hk' : (0 : ℝ) < K := by exact_mod_cast hK
  have cap : (1-α)^n*(K : ℝ) ≤ 1 := by
    apply (Real.log_le_log_iff (mul_pos (pow_pos h1 _) hk') zero_lt_one).mp
    rw [Real.log_one, Real.log_mul (pow_pos h1 _).ne' hk'.ne', Real.log_pow]
    linarith
  exact (not_le_of_gt hbad) (by exact_mod_cast (decay n le_rfl).trans cap)

end Versions

section AnswerShares

variable {H A Y R : Type*} [Fintype A] [Fintype Y] [Fintype R]

theorem finite_expectation_sum {I J : Type*} (u : Finset J) (f : J → I → ℝ)
    (hf : ∀ j ∈ u, Summable (f j)) :
    HasSum (fun s => ∑ j ∈ u, f j s) (∑ j ∈ u, ∑' s, f j s) := by
  classical
  induction u using Finset.induction_on with
  | empty => simp
  | @insert j u hj ih =>
    simp only [Finset.sum_insert hj]
    exact (hf j (Finset.mem_insert_self j u)).hasSum.add (ih fun i hi => hf i (Finset.mem_insert_of_mem hi))

noncomputable def visits [DecidableEq A] (a : A) (s : Transcript A Y) : ℝ :=
  pathCost (fun b => if b = a then 1 else 0) s

omit [Fintype Y] in
theorem path_cost_by_visits [DecidableEq A] (c : A → ℝ) (s : Transcript A Y) :
    pathCost c s = ∑ a, c a*visits a s := by
  induction s with
  | nil => simp [pathCost, visits]
  | cons ay s ih =>
    change c ay.1 + pathCost c s =
      ∑ a, c a * ((if ay.1 = a then 1 else 0) + visits a s)
    simp [mul_add, Finset.sum_add_distrib, ih]

private theorem nonnegative_answer_moment (D : Experiment H A Y R) (π : DecisionRule A Y R)
    (h : H) (r : R) (V : Transcript A Y → ℝ) (hv : ∀ s, 0 ≤ V s)
    (hs : Summable (fun s => (∑ t, terminalMass D π h t s)*V s)) :
    Summable fun s => terminalMass D π h r s*V s :=
  hs.of_nonneg_of_le (fun s => mul_nonneg (terminal_mass_nonneg D π h r s) (hv s))
    fun s => mul_le_mul_of_nonneg_right (Finset.single_le_sum
      (fun i _ => terminal_mass_nonneg D π h i s) (Finset.mem_univ r)) (hv s)

omit [Fintype A] [Fintype Y] in
private theorem path_length_cost (s : Transcript A Y) : pathCost (fun _ => 1) s = s.length := by
  induction s with
  | nil => simp [pathCost]
  | cons ay s ih =>
    change 1 + pathCost (fun _ => 1) s = _
    simp [ih, add_comm]

theorem answer_length_summable (D : Experiment H A Y R) (π : DecisionRule A Y R) (h : H) (r : R)
    (finite : Summable (physicalCharge D π h (fun _ => 1))) :
    Summable fun s => terminalMass D π h r s*s.length := by
  have hs := (terminal_cost_bound D π h _ (fun _ => zero_le_one) finite).1
  simp only [path_length_cost] at hs
  exact nonnegative_answer_moment D π h r _ (fun _ => Nat.cast_nonneg _) hs

noncomputable def answerVisits [DecidableEq A] (D : Experiment H A Y R) (π : DecisionRule A Y R)
    (h : H) (r : R) (a : A) := ∑' s, terminalMass D π h r s * visits a s

omit [Fintype A] [Fintype Y] in
private theorem visits_bounds [DecidableEq A] (a : A) (s : Transcript A Y) :
    0 ≤ visits a s ∧ visits a s ≤ s.length := by
  induction s with
  | nil => simp [visits, pathCost]
  | cons x s ih =>
    change 0 ≤ (if x.1 = a then 1 else 0) + visits a s ∧ _ + visits a s ≤ ((x::s).length : ℝ)
    by_cases h : x.1 = a <;> simp [h] <;> constructor <;> linarith [ih.1, ih.2]

theorem answer_integrated_cost [DecidableEq A] (D : Experiment H A Y R) (π : DecisionRule A Y R)
    (h : H) (r : R) (c : A → ℝ) (finite : Summable (physicalCharge D π h (fun _ => 1))) :
    HasSum (fun s => terminalMass D π h r s*pathCost c s)
      (∑ a, c a*answerVisits D π h r a) := by
  let w := terminalMass D π h r
  have hv (a) : Summable (fun s => w s*visits a s) := (answer_length_summable D π h r finite).of_nonneg_of_le
    (fun s => mul_nonneg (terminal_mass_nonneg D π h r s) (visits_bounds a s).1)
    (fun s => mul_le_mul_of_nonneg_left (visits_bounds a s).2 (terminal_mass_nonneg D π h r s))
  have hs := finite_expectation_sum (Finset.univ : Finset A) (fun a s => c a * (w s*visits a s))
    (fun a _ => (hv a).mul_left _)
  convert hs using 1
  · funext s
    rw [path_cost_by_visits, Finset.mul_sum]
    exact Finset.sum_congr rfl fun _ _ => by dsimp [w]; ring
  · simp [answerVisits, w, tsum_mul_left]

theorem answer_centered_deviation (D : Experiment H A Y R) (π : DecisionRule A Y R)
    (h g : H) (r : R) {L : ℝ} (hL : 0 ≤ L)
    (bound : ∀ a y, |Real.log (D.prob h a y / D.prob g a y)| ≤ L)
    (finite : Summable (physicalCharge D π h (fun _ => 1))) :
    let w := terminalMass D π h r
    let T := ∑' s, physicalCharge D π h (fun _ => 1) s
    Summable (fun s => w s*centeredLog D h g s) ∧
      |∑' s, w s * centeredLog D h g s| ≤ 2*L*Real.sqrt ((∑' s, w s)*T) := by
  let w := terminalMass D π h r
  let M := centeredLog D h g
  let T := ∑' s, physicalCharge D π h (fun _ => 1) s
  have hn := terminal_mass_nonneg D π h r
  obtain ⟨sall,ball⟩ := stopped_martingale_second_moment D π h g hL bound finite
  have ev := nonnegative_answer_moment D π h r (fun s => M s ^ 2) (fun _ => sq_nonneg _) sall
  have hu := ev.tsum_le_tsum (fun s => mul_le_mul_of_nonneg_right
    (Finset.single_le_sum (fun i _ => terminal_mass_nonneg D π h i s) (Finset.mem_univ r)) (sq_nonneg (M s))) sall
  obtain ⟨summable,cs⟩ := countable_event_cauchy w M hn (answer_mass_summable D π h r) ev
  refine ⟨summable, cs.trans ?_⟩
  have pw : 0 ≤ ∑' s, w s := tsum_nonneg hn
  have le := Real.sqrt_le_sqrt (mul_le_mul_of_nonneg_left (hu.trans ball) pw)
  change Real.sqrt ((∑' s, w s)*(∑' s, w s*M s^2)) ≤ 2*L*Real.sqrt ((∑' s, w s)*T)
  refine le.trans_eq ?_
  rw [show (∑' s, w s)*(4*L^2*T) = (2*L)^2*((∑' s, w s)*T) by ring,
    Real.sqrt_mul (sq_nonneg _), Real.sqrt_sq (by linarith : 0 ≤ 2*L)]

end AnswerShares

section LowerBound

variable {H A Y R : Type*} [Fintype H] [Fintype A] [Fintype Y] [Fintype R] [Nonempty A]

noncomputable def gammaMin (D : Experiment H A Y R) (h : H) : ℝ :=
  (D.good h).inf' (D.good_ne h) (gamma D h)

omit [Fintype R] [Nonempty A] in
private theorem expected_information_alternative (D : Experiment H A Y R) (h : H) (r : R)
    (v : A → ℝ) (vn : ∀ a, 0 ≤ v a) :
    ∃ g ∈ alternatives D r,
      (∑ a, kl (D.prob h a) (D.prob g a)*v a) ≤ gamma D h r*(∑ a, D.cost a*v a) := by
  classical
  let C := ∑ a, D.cost a*v a
  have cn : 0 ≤ C := Finset.sum_nonneg fun a _ => mul_nonneg (D.cost_pos a).le (vn a)
  rcases cn.eq_or_lt with cz | cp
  · have vz (a) : v a = 0 := by
      have h := Finset.single_le_sum (s := Finset.univ) (f := fun i => D.cost i*v i)
        (fun i _ => mul_nonneg (D.cost_pos i).le (vn i)) (Finset.mem_univ a)
      change _ ≤ C at h
      rcases (vn a).eq_or_lt with e|pos
      · exact e.symm
      · exact False.elim ((not_le_of_gt (mul_pos (D.cost_pos a) pos)) (h.trans cz.ge))
    obtain ⟨g,hg⟩ := alternatives_ne D r
    exact ⟨g,hg,by simp [vz]⟩
  · let w := fun a => D.cost a*v a/C
    have hw : w ∈ costSimplex A := ⟨fun a => div_nonneg (mul_nonneg (D.cost_pos a).le (vn a)) cp.le,
      by simp only [w, ← Finset.sum_div]; exact div_self cp.ne'⟩
    have cont : Continuous (rateAt D h r) :=
      Continuous.finset_inf'_apply _ fun _ _ => by fun_prop
    have optimal : rateAt D h r w ≤ gamma D h r :=
      le_csSup (simplex_compact.bddAbove_image cont.continuousOn) ⟨w,hw,rfl⟩
    obtain ⟨g,hg,attains⟩ := Finset.exists_mem_eq_inf' (alternatives_ne D r)
      (fun g => ∑ a, w a*(kl (D.prob h a) (D.prob g a)/D.cost a))
    refine ⟨g,hg,?_⟩
    calc
      _ = (∑ a, w a*(kl (D.prob h a) (D.prob g a)/D.cost a))*C := by
        rw [Finset.sum_mul]
        exact Finset.sum_congr rfl fun a _ => by dsimp [w]; field_simp [(D.cost_pos a).ne',cp.ne']
      _ ≤ _ := mul_le_mul_of_nonneg_right (attains ▸ optimal) cp.le

noncomputable def outputProb (D : Experiment H A Y R) (π : DecisionRule A Y R) (h : H) (r : R) :=
  ∑' s, terminalMass D π h r s

private theorem accepted_sum_le_total {I : Type*} [Fintype I] {X : Type*}
    (f : I → X → ℝ) (hf : ∀ i x, 0 ≤ f i x) (hs : ∀ i, Summable (f i)) (G : Finset I) :
    ∑ i ∈ G, ∑' x, f i x ≤ ∑' x, ∑ i, f i x := by
  have all := finite_expectation_sum Finset.univ f (fun i _ => hs i)
  rw [all.tsum_eq]
  exact Finset.sum_le_sum_of_subset_of_nonneg (Finset.subset_univ _) fun i _ _ => tsum_nonneg (hf i)

omit [Fintype H] [Nonempty A] in
theorem output_probability_sum (D : Experiment H A Y R) (π : DecisionRule A Y R) (h : H) :
    ∑ r, outputProb D π h r ≤ 1 := by
  have swap := finite_expectation_sum Finset.univ (terminalMass D π h)
    (fun r _ => answer_mass_summable D π h r)
  exact swap.tsum_eq.ge.trans (probability_issued D π h).2

omit [Fintype H] [Nonempty A] in
private theorem answer_information_penalty [DecidableEq A] (D : Experiment H A Y R)
    (π : DecisionRule A Y R) (h g : H) (r : R) {δ L : ℝ} (hδ : 0 < δ)
    (hL : 0 ≤ L) (bound : ∀ a y, |Real.log (D.prob h a y/D.prob g a y)| ≤ L)
    (err : outputProb D π g r ≤ δ) (finite : Summable (physicalCharge D π h (fun _ => 1))) :
    let p := outputProb D π h r
    p*Real.log (1/δ)+p*Real.log p - 2*L*Real.sqrt (p * ∑' s, physicalCharge D π h (fun _ => 1) s) ≤
      ∑ a, kl (D.prob h a) (D.prob g a)*answerVisits D π h r a := by
  let w := terminalMass D π h r
  have per := stopped_answer_likelihood_lower_bound D π h g r hδ err bound
    (answer_length_summable D π h r finite) (answer_mass_summable D π h r).hasSum
    (answer_mass_summable D π g r).hasSum
  obtain ⟨hm,dev⟩ := answer_centered_deviation D π h g r hL bound finite
  have hc := answer_integrated_cost D π h r (fun a => kl (D.prob h a) (D.prob g a)) finite
  have split : (∑' s, w s * stoppedLogRatio D h g s) =
      (∑ a, kl (D.prob h a) (D.prob g a)*answerVisits D π h r a) +
      ∑' s, w s * centeredLog D h g s := by
    simp_rw [stopped_centering_identity, mul_add]
    exact (hc.add hm.hasSum).tsum_eq
  change _ ≤ ∑' s, w s * stoppedLogRatio D h g s at per
  rw [split] at per
  dsimp only [outputProb, w] at per ⊢
  linarith only [per, (abs_le.mp dev).2]

omit [Fintype H] [Nonempty A] in
private theorem acceptable_cost_total [DecidableEq A] (D : Experiment H A Y R)
    (π : DecisionRule A Y R) (h : H) (finite : Summable (physicalCharge D π h D.cost))
    (time : Summable (physicalCharge D π h (fun _ => 1))) :
    ∑ r ∈ D.good h, ∑ a, D.cost a*answerVisits D π h r a ≤ ∑' s, physicalCharge D π h D.cost s := by
  let f := fun r s => terminalMass D π h r s*pathCost D.cost s
  have hs (r) := answer_integrated_cost D π h r D.cost time
  calc
    _ = ∑ r ∈ D.good h, ∑' s, f r s := Finset.sum_congr rfl fun r _ => (hs r).tsum_eq.symm
    _ ≤ ∑' s, ∑ r, f r s := accepted_sum_le_total f
      (fun r s => mul_nonneg (terminal_mass_nonneg D π h r s) (path_cost_nonneg _ (fun a => (D.cost_pos a).le) _))
      (fun r => (hs r).summable) _
    _ ≤ _ := by
      simp only [f, ← Finset.sum_mul]
      exact (terminal_cost_bound D π h _ (fun a => (D.cost_pos a).le) finite).2

end LowerBound

/-- The physical cost charges every reached action, including every branch
prior to stopping. No fixed horizon and no assumption of disjoint good sets. -/
theorem finite_probe_multianswer_cost_lower {H A Y R : Type*}
    [Fintype H] [Fintype A] [Fintype Y] [Fintype R] [Nonempty A]
    (D : Experiment H A Y R) (π : DecisionRule A Y R) (h : H)
    {δ L cmin : ℝ} (hδ : 0 < δ) (hδ1 : δ < 1) (hL : 0 ≤ L)
    (bound : ∀ g a y, |Real.log (D.prob h a y/D.prob g a y)| ≤ L)
    (hc : 0 < cmin) (floor : ∀ a, cmin ≤ D.cost a)
    (correct : ∀ g, 1-δ ≤ ∑ r ∈ D.good g, outputProb D π g r)
    (finite : Summable (physicalCharge D π h D.cost)) :
    let C := ∑' s, physicalCharge D π h D.cost s
    (1-δ)*Real.log (1/δ)/gammaStar D h - Real.log ((D.good h).card + 1 : ℝ)/gammaMin D h -
      (2*L/gammaMin D h)*Real.sqrt ((D.good h).card*C/cmin) ≤ C := by
  classical
  let G := D.good h
  let p := outputProb D π h
  let C := ∑' s, physicalCharge D π h D.cost s
  let T := ∑' s, physicalCharge D π h (fun _ => 1) s
  let b := Real.log (1/δ)
  let lo := gammaMin D h
  let hi := gammaStar D h
  let cost := fun r => ∑ a, D.cost a*answerVisits D π h r a
  have pn (g : H) (r : R) : 0 ≤ outputProb D π g r := tsum_nonneg (terminal_mass_nonneg D π g r)
  have partialMass (g : H) : ∑ r ∈ D.good g, outputProb D π g r ≤ 1 :=
    (Finset.sum_le_sum_of_subset_of_nonneg (Finset.subset_univ _) fun r _ _ => pn g r).trans
      (output_probability_sum D π g)
  have wrong (g : H) (r : R) (hg : r ∉ D.good g) : outputProb D π g r ≤ δ := by
    have hmass := (Finset.sum_le_sum_of_subset_of_nonneg (Finset.subset_univ (insert r (D.good g)))
      (fun i _ _ => pn g i)).trans (output_probability_sum D π g)
    rw [Finset.sum_insert hg] at hmass
    linarith [correct g]
  have pb (r : R) : p r ≤ 1 :=
    (Finset.single_le_sum (fun i _ => pn h i) (Finset.mem_univ r)).trans (output_probability_sum D π h)
  obtain ⟨time,hT⟩ := time_le_cost D π h hc floor finite
  have tpos : 0 ≤ T := tsum_nonneg fun s =>
    mul_nonneg (reach_nonneg D π h s) (Finset.sum_nonneg (fun a _ => mul_nonneg (π.act_nonneg _ _) zero_le_one))
  have bp : 0 ≤ b := Real.log_nonneg ((one_le_div hδ).mpr hδ1.le)
  have gpos (r) (hr : r ∈ G) : 0 < gamma D h r := (answer_rate_attained_positive D h hr).2.1
  have lop : 0 < lo := (Finset.lt_inf'_iff (D.good_ne h)).2 gpos
  have hip : 0 < hi := (answer_rate_attained_positive D h (D.good_ne h).choose_spec).2.2
  have pnlog (r) : p r*Real.log (p r) ≤ 0 := mul_nonpos_of_nonneg_of_nonpos (pn h r)
    (Real.log_nonpos (pn h r) (pb r))
  have row (r : R) (hr : r ∈ G) :
      p r*b/hi + p r*Real.log (p r)/lo - (2*L/lo)*Real.sqrt (p r*T) ≤ cost r := by
    obtain ⟨g,hg,hinfo⟩ := expected_information_alternative D h r (answerVisits D π h r)
      (fun a => tsum_nonneg fun s => mul_nonneg (terminal_mass_nonneg D π h r s) (visits_bounds a s).1)
    have err := wrong g r (by simpa [alternatives] using hg)
    have pen := (answer_information_penalty D π h g r hδ hL (bound g) err time).trans hinfo
    change p r*b+p r*Real.log (p r)-2*L*Real.sqrt (p r*T) ≤ gamma D h r*cost r at pen
    have gp := gpos r hr
    have lower : lo ≤ gamma D h r := Finset.inf'_le (gamma D h) hr
    have upper : gamma D h r ≤ hi := Finset.le_sup' (gamma D h) hr
    have a := div_le_div_of_nonneg_left (mul_nonneg (pn h r) bp) gp upper
    have negterm : 0 ≤ 2*L*Real.sqrt (p r*T)-p r*Real.log (p r) := by
      linarith only [pnlog r, mul_nonneg (show 0 ≤ 2*L by positivity) (Real.sqrt_nonneg (p r*T))]
    have q := div_le_div_of_nonneg_left negterm lop lower
    have e := (div_le_iff₀ gp).mpr (pen.trans_eq (mul_comm _ _))
    simp only [div_eq_mul_inv] at a q e ⊢
    linarith only [a,q,e]
  have mass := partialMass h
  change ∑ r ∈ G, p r ≤ 1 at mass
  have entropy := entropy_with_error_atom G p (fun r _ => pn h r) mass
  have cs := Finset.sum_sq_le_sum_mul_sum_of_sq_le_mul G (fun (_ : R) _ => zero_le_one (α := ℝ))
    (fun r _ => pn h r) (r := fun r => Real.sqrt (p r)) (fun r _ => by rw [Real.sq_sqrt (pn h r), one_mul])
  simp only [Finset.sum_const, nsmul_eq_mul, mul_one] at cs
  have roots : ∑ r ∈ G, Real.sqrt (p r) ≤ Real.sqrt (G.card : ℝ) :=
    Real.le_sqrt_of_sq_le (cs.trans (mul_le_of_le_one_right (by positivity) mass))
  have rootT : ∑ r ∈ G, Real.sqrt (p r*T) ≤ Real.sqrt ((G.card : ℝ)*C/cmin) := by
    calc
      _ = (∑ r ∈ G, Real.sqrt (p r))*Real.sqrt T := by
        rw [Finset.sum_mul]
        exact Finset.sum_congr rfl fun r _ => Real.sqrt_mul (pn h r) T
      _ ≤ Real.sqrt (G.card : ℝ)*Real.sqrt T := mul_le_mul_of_nonneg_right roots (Real.sqrt_nonneg _)
      _ = _ := (Real.sqrt_mul (Nat.cast_nonneg G.card) T).symm
      _ ≤ _ := Real.sqrt_le_sqrt (by rw [mul_div_assoc]; exact mul_le_mul_of_nonneg_left hT (by positivity))
  have sumRows := (Finset.sum_le_sum row).trans (acceptable_cost_total D π h finite time)
  simp only [Finset.sum_sub_distrib, Finset.sum_add_distrib, ← Finset.sum_div, ← Finset.sum_mul,
    ← Finset.mul_sum] at sumRows
  have s := div_le_div_of_nonneg_right (mul_le_mul_of_nonneg_right (correct h) bp) hip.le
  have e := div_le_div_of_nonneg_right entropy lop.le
  have pen := mul_le_mul_of_nonneg_left rootT (by positivity : 0 ≤ 2*L/lo)
  change _ ≤ C
  change (1-δ)*b/hi - Real.log ((G.card : ℝ)+1)/lo - (2*L/lo)*Real.sqrt ((G.card : ℝ)*C/cmin) ≤ C
  change (∑ r ∈ G, p r)*b/hi + (∑ r ∈ G, p r*Real.log (p r))/lo -
    (2*L/lo)*(∑ r ∈ G, Real.sqrt (p r*T)) ≤ C at sumRows
  change (1-δ)*b/hi ≤ (∑ r ∈ G, p r)*b/hi at s
  calc
    _ = (1-δ)*b/hi + (-Real.log ((G.card : ℝ)+1))/lo -
        (2*L/lo)*Real.sqrt ((G.card : ℝ)*C/cmin) := by ring
    _ ≤ _ := (sub_le_sub (add_le_add s e) pen).trans sumRows

theorem positive_uniform_separation {H A Y R : Type*} [Fintype H] [Fintype A] [Fintype Y]
    [Nonempty A] [Nontrivial H] (D : Experiment H A Y R) (h : H) :
    ∃ d : ℝ, 0 < d ∧ ∀ g, g ≠ h →
      d ≤ ∑ a, (1/(Fintype.card A : ℝ))*(1-hellinger (D.prob h a) (D.prob g a)) := by
  classical
  let margin := fun g a => 1-hellinger (D.prob h a) (D.prob g a)
  let av := fun g => ∑ a, (1/(Fintype.card A : ℝ))*margin g a
  have hcard : (0 : ℝ) < Fintype.card A := by exact_mod_cast Fintype.card_pos
  have gap (g) (hg : g ≠ h) : 0 < av g := by
    obtain ⟨a,y,hy⟩ := D.separates h g hg.symm
    have am (i : Y) : Real.sqrt (D.prob h a i * D.prob g a i) ≤ (D.prob h a i+D.prob g a i)/2 := by
      rw [Real.sqrt_mul (D.positive _ _ _).le]
      nlinarith [sq_nonneg (Real.sqrt (D.prob h a i) - Real.sqrt (D.prob g a i)),
        Real.sq_sqrt (D.positive h a i).le, Real.sq_sqrt (D.positive g a i).le]
    have strict : Real.sqrt (D.prob h a y*D.prob g a y) < (D.prob h a y+D.prob g a y)/2 := by
      rw [Real.sqrt_mul (D.positive _ _ _).le]
      have ne : Real.sqrt (D.prob h a y) ≠ Real.sqrt (D.prob g a y) :=
        fun eq => hy ((Real.sqrt_inj (D.positive h a y).le (D.positive g a y).le).mp eq)
      nlinarith [sq_pos_of_ne_zero (sub_ne_zero.mpr ne),
        Real.sq_sqrt (D.positive h a y).le, Real.sq_sqrt (D.positive g a y).le]
    have hsum := Finset.sum_lt_sum (s := Finset.univ) (fun i _ => am i) ⟨y, Finset.mem_univ _, strict⟩
    have pos : 0 < margin g a := by
      simpa [margin, hellinger, ← Finset.sum_div, Finset.sum_add_distrib, D.mass, sub_pos] using hsum
    exact Finset.sum_pos' (fun i _ => mul_nonneg (by positivity)
      (sub_nonneg.mpr (hellinger_le_one D h g i))) ⟨a,Finset.mem_univ _,mul_pos (by positivity) pos⟩
  let alt := Finset.univ.erase h
  obtain ⟨g,hg⟩ := exists_ne h
  have altne : alt.Nonempty := ⟨g, Finset.mem_erase.mpr ⟨hg,Finset.mem_univ _⟩⟩
  refine ⟨alt.inf' altne av,(Finset.lt_inf'_iff _).mpr (fun i hi => gap i (Finset.mem_erase.mp hi).1),?_⟩
  exact fun i hi => Finset.inf'_le av (Finset.mem_erase.mpr ⟨hi,Finset.mem_univ _⟩)

section PredictableAzuma

open MeasureTheory ProbabilityTheory
open scoped NNReal

private noncomputable def finiteLaw {X : Type*} [Fintype X] (p : X → ℝ)
    (hp : ∀ x, 0 ≤ p x) (mass : ∑ x, p x = 1) : PMF X :=
  PMF.ofFintype (fun x => ENNReal.ofReal (p x)) (by rw [← ENNReal.ofReal_sum_of_nonneg (fun i _ => hp i), mass]; simp)

private theorem finite_hoeffding {X : Type*} [Fintype X] (p Z : X → ℝ)
    (hp : ∀ x, 0 ≤ p x) (hm : ∑ x, p x = 1) {b : ℝ} (hb : 0 ≤ b)
    (center : ∑ x, p x*Z x = 0) (bounds : ∀ x, Z x ∈ Set.Icc (-b) b) (tilt : ℝ) :
    ∑ x, p x*Real.exp (tilt*Z x) ≤ Real.exp (b^2*tilt^2/2) := by
  let : MeasurableSpace X := ⊤
  have : MeasurableSingletonClass X := ⟨fun _ => trivial⟩
  let law := finiteLaw p hp hm
  have integ (f : X → ℝ) : ∫ x, f x ∂law.toMeasure = ∑ x, p x*f x := by
    rw [PMF.integral_eq_sum]
    simp [law, finiteLaw, ENNReal.toReal_ofReal, hp]
  have hmg := hasSubgaussianMGF_of_mem_Icc_of_integral_eq_zero (μ := law.toMeasure)
    (X := Z) (Measurable.of_discrete.aemeasurable) (Filter.Eventually.of_forall bounds)
    ((integ Z).trans center)
  have est := hmg.mgf_le tilt
  unfold mgf at est
  rw [integ] at est
  simpa [Real.norm_eq_abs, abs_of_nonneg (add_nonneg hb hb), show (b+b)/2=b by ring] using est

/-- The exponential inequality is applied to the original history law. An
event on which the predictable drift is large is used only by set inclusion. -/
theorem unconditional_history_azuma {X : Type*} [Fintype X] (p : List X → X → ℝ)
    (hp : ∀ s x, 0 ≤ p s x) (mass : ∀ s, ∑ x, p s x = 1) (M : List X → ℝ)
    (initial : M [] = 0) {b ε : ℝ} (hb : 0 < b) (hε : 0 < ε)
    (center : ∀ s, ∑ x, p s x*(M (x::s)-M s) = 0)
    (bounded : ∀ s x, |M (x::s)-M s| ≤ b) (n : ℕ) :
    historyExpectation p (fun s => if M s ≤ -ε*n then 1 else 0) n [] ≤
      Real.exp (-(ε^2)*n/(2*b^2)) := by
  let tilt := ε/b^2
  have hl : 0 < tilt := div_pos hε (sq_pos_of_pos hb)
  let cutoff := Real.exp (-tilt*ε*n)
  let F := fun s => cutoff * Real.exp (-tilt*M s)
  have step (s) : ∑ x, p s x * F (x::s) ≤ Real.exp (b^2*tilt^2/2)*F s := by
    have h := finite_hoeffding (p s) (fun x => M (x::s)-M s) (hp s) (mass s) hb.le (center s)
      (fun x => abs_le.mp (bounded s x)) (-tilt)
    calc
      _ = (∑ x, p s x * Real.exp (-tilt*(M (x::s)-M s)))*F s := by
        rw [Finset.sum_mul]
        apply Finset.sum_congr rfl
        intro x _
        have eq : Real.exp (-tilt*M (x::s)) =
            Real.exp (-tilt*(M (x::s)-M s))*Real.exp (-tilt*M s) := by
          rw [← Real.exp_add]
          congr 1
          ring
        dsimp only [F]
        rw [eq]
        ring
      _ ≤ _ := by
        rw [neg_sq] at h
        exact mul_le_mul_of_nonneg_right h (mul_nonneg (Real.exp_pos _).le (Real.exp_pos _).le)
  have major (s) : (if M s ≤ -ε*n then (1 : ℝ) else 0) ≤ F s := by
    change _ ≤ Real.exp _ * Real.exp _
    rw [← Real.exp_add]
    split_ifs with low
    · apply Real.one_le_exp_iff.mpr
      nlinarith [mul_le_mul_of_nonneg_left low hl.le]
    · exact (Real.exp_pos _).le
  refine (history_expectation_mono p hp major n []).trans ((history_moment_contraction p hp F
    (Real.exp_pos _).le step n []).trans_eq ?_)
  simp only [F, cutoff, initial, mul_zero, ← Real.exp_nat_mul, ← Real.exp_add]
  congr 1
  dsimp [tilt]
  field_simp
  ring

end PredictableAzuma

section OptimalDesign

variable {H A Y R : Type*} [Fintype H] [Fintype A] [Fintype Y] [Nonempty A]

theorem optimal_answer_and_shares (D : Experiment H A Y R) (h : H) :
    ∃ r ∈ D.good h, ∃ w ∈ costSimplex A, rateAt D h r w = gammaStar D h := by
  obtain ⟨r,hr,eq⟩ := Finset.exists_mem_eq_sup' (D.good_ne h) (gamma D h)
  obtain ⟨⟨w,hw,hval⟩,_,_⟩ := answer_rate_attained_positive D h hr
  exact ⟨r,hr,w,hw,hval.trans eq.symm⟩

noncomputable def easiestAnswer (D : Experiment H A Y R) (h : H) :=
  Classical.choose (optimal_answer_and_shares D h)

theorem easiest_acceptable (D : Experiment H A Y R) (h : H) : easiestAnswer D h ∈ D.good h :=
  (Classical.choose_spec (optimal_answer_and_shares D h)).1

noncomputable def optimalShares (D : Experiment H A Y R) (h : H) :=
  Classical.choose (Classical.choose_spec (optimal_answer_and_shares D h)).2

private theorem optimal_shares_spec (D : Experiment H A Y R) (h : H) :
    optimalShares D h ∈ costSimplex A ∧ rateAt D h (easiestAnswer D h) (optimalShares D h) = gammaStar D h :=
  Classical.choose_spec (Classical.choose_spec (optimal_answer_and_shares D h)).2

noncomputable def designNormalizer (D : Experiment H A Y R) (h : H) :=
  ∑ a, optimalShares D h a/D.cost a

noncomputable def sampleDesign (D : Experiment H A Y R) (h : H) (a : A) :=
  (optimalShares D h a/D.cost a)/designNormalizer D h

noncomputable def meanCost (D : Experiment H A Y R) (h : H) := ∑ a, sampleDesign D h a*D.cost a

theorem physical_design_conversion (D : Experiment H A Y R) (h : H) :
    sampleDesign D h ∈ costSimplex A ∧
    0 < meanCost D h ∧ meanCost D h = (designNormalizer D h)⁻¹ ∧
    ∀ g ∈ alternatives D (easiestAnswer D h),
      meanCost D h*gammaStar D h ≤ ∑ a, sampleDesign D h a*kl (D.prob h a) (D.prob g a) := by
  obtain ⟨hw,rate⟩ := optimal_shares_spec D h
  have pos : ∃ a, 0 < optimalShares D h a := by
    by_contra! none
    have z (a) := le_antisymm (none a) (hw.1 a)
    have eq := hw.2
    simp [z] at eq
  have dn : 0 < designNormalizer D h := by
    obtain ⟨a,ha⟩ := pos
    exact Finset.sum_pos' (fun a _ => div_nonneg (hw.1 a) (D.cost_pos a).le)
      ⟨a,Finset.mem_univ _, div_pos ha (D.cost_pos a)⟩
  have norm : sampleDesign D h ∈ costSimplex A := ⟨fun a =>
    div_nonneg (div_nonneg (hw.1 a) (D.cost_pos a).le) dn.le,
    by simp only [sampleDesign, ← Finset.sum_div]; exact div_self dn.ne'⟩
  have mean : meanCost D h = (designNormalizer D h)⁻¹ := by
    calc
      _ = ∑ a, optimalShares D h a/designNormalizer D h := by
        apply Finset.sum_congr rfl
        intro a _
        unfold sampleDesign
        field_simp [(D.cost_pos a).ne', dn.ne']
      _ = _ := by rw [← Finset.sum_div, hw.2, one_div]
  refine ⟨norm, mean ▸ inv_pos.mpr dn, mean, ?_⟩
  intro g hg
  have v := Finset.inf'_le (fun g => ∑ a, optimalShares D h a *
    (kl (D.prob h a) (D.prob g a)/D.cost a)) hg
  change rateAt D h (easiestAnswer D h) (optimalShares D h) ≤ _ at v
  rw [rate] at v
  rw [mean]
  refine (mul_le_mul_of_nonneg_left v (inv_nonneg.mpr dn.le)).trans_eq ?_
  rw [Finset.mul_sum]
  exact Finset.sum_congr rfl fun a _ => by unfold sampleDesign; ring

open scoped Classical in
noncomputable def certifiedModel (D : Experiment H A Y R) (b : ℝ) (s : Transcript A Y) : Option H :=
  if yes : ∃ k, ∀ g ∈ alternatives D (easiestAnswer D k), b ≤ stoppedLogRatio D k g s then
    some yes.choose else none

theorem certified_wrong_likelihood (D : Experiment H A Y R) (b : ℝ) (s : Transcript A Y)
    {h k : H} (issued : certifiedModel D b s = some k) (wrong : easiestAnswer D k ∉ D.good h) :
    h ≠ k ∧ b ≤ stoppedLogRatio D k h s := by
  classical
  unfold certifiedModel at issued
  split at issued
  next existsCert =>
    obtain rfl := Option.some.inj issued
    exact ⟨fun eq => wrong (eq ▸ easiest_acceptable D _),
      existsCert.choose_spec _ (by simpa [alternatives] using wrong)⟩
  next => contradiction

end OptimalDesign

section DriftEvent

open MeasureTheory ProbabilityTheory
open scoped ENNReal

/-- The underlying measure stays fixed when using the bounded adapted detection
theorem. Only the deterministic implication to the stopping test uses the
good-history event. -/
theorem unconditional_bad_drift_union {Ω : Type*} {mΩ : MeasurableSpace Ω} [StandardBorelSpace Ω]
    (μ : Measure Ω) [IsProbabilityMeasure μ] (ℱ : Filtration ℕ mΩ) {J n : ℕ}
    (D : Fin J → ℕ → Ω → ℝ) (drift score : Fin J → Ω → ℝ)
    (good alive : Set Ω) {b η barrier κ : ℝ}
    (hJ : 0 < J) (hn : 0 < n) (hb : 0 < b) (hη : 0 < η) (hηJ : η ≤ J)
    (adapt : ∀ j, StronglyAdapted ℱ (fun i ω => -D j i ω))
    (meas : ∀ j i, Measurable (D j i)) (bound : ∀ j i ω, D j i ω ∈ Set.Icc (-b) b)
    (mean : ∀ j, ∫ ω, D j 0 ω ∂μ = 0)
    (cond : ∀ j i, i < n-1 → ∀ᵐ v ∂(μ.trim (ℱ.le i)),
      ∫ ω, D j (i+1) ω ∂(condExpKernel μ (ℱ i) v) = 0)
    (decompose : ∀ j ω, score j ω = drift j ω + ∑ i ∈ Finset.range n, D j i ω)
    (favorable : ∀ ω ∈ good, ∀ j, (n : ℝ)*κ ≤ drift j ω)
    (still_alive : ∀ ω ∈ alive, ∃ j, score j ω < barrier)
    (separated : barrier ≤ n*κ - b*Real.sqrt (2*n*Real.log ((J : ℝ)/η))) :
    μ.real alive ≤ μ.real goodᶜ + η := by
  let noise := fun j ω => ∑ i ∈ Finset.range n, D j i ω
  let cut := -b*Real.sqrt (2*n*Real.log ((J : ℝ)/η))
  let event := {ω | ∀ j, cut ≤ noise j ω}
  have measurableNoise (j) : Measurable (noise j) := by dsimp [noise]; fun_prop (disch := exact meas _ _)
  have measured : MeasurableSet event := MeasurableSet.iInter (fun j => measurableSet_le measurable_const (measurableNoise j))
    |> fun hh => by simpa [event, Set.iInter_ofPred] using hh
  have pr := um_bounded_adapted_detection_eq_8_4c μ ℱ D noise (κ := 0) (regret := 0)
    (error := 0) hJ hn hb hη hηJ adapt meas bound mean cond (fun j ω => by simp [noise]) measurableNoise
  have mass : 1-η ≤ μ.real event := by simpa [event, cut, neg_mul] using pr
  have complement := measureReal_add_measureReal_compl (μ := μ) measured
  have fail : μ.real eventᶜ ≤ η := by simpa using (show μ.real eventᶜ ≤ η by simp at complement; linarith)
  have incl : alive ⊆ goodᶜ ∪ eventᶜ := by
    intro ω ha
    by_contra outside
    change ¬ (_ ∨ _) at outside
    rw [not_or] at outside
    have gg : ω ∈ good := by simpa using outside.1
    have nn : ω ∈ event := by simpa using outside.2
    obtain ⟨j,hh⟩ := still_alive ω ha
    rw [decompose] at hh
    have hcut := nn j
    change -b*Real.sqrt _ ≤ ∑ i ∈ Finset.range n, D j i ω at hcut
    linarith [favorable ω gg j]
  exact (measureReal_mono incl).trans ((measureReal_union_le _ _).trans (add_le_add le_rfl fail))

end DriftEvent

private theorem history_mean_constant {X : Type*} [Fintype X]
    (p : List X → X → ℝ) (hm : ∀ s, ∑ x, p s x = 1) (z : ℝ) (n : ℕ) (s : List X) :
    historyExpectation p (fun _ => z) n s = z := by
  induction n generalizing s with
  | zero => rfl
  | succ n ih => simp only [historyExpectation, ih, ← Finset.sum_mul, hm, one_mul]

theorem history_markov_elimination {η τ p₀ : ℝ} (P : ProbeLaw η) (hp : 0 < η)
    (hlt : η < 1/2) (hpos : 0 < p₀) (coverage : ∀ h, p₀ ≤ P.conflict h)
    (n : ℕ) :
    historyExpectation P.weight (fun s => if 1 < Real.sqrt τ*inverseRootWealth η s then 1 else 0) n [] ≤
      Real.sqrt τ*(1-p₀*(1-affinity η))^n := by
  have nn := weight_nonneg P (by linarith)
  have wn (s : History) : 0 ≤ inverseRootWealth η s := by
    induction s with
    | nil => exact zero_le_one
    | cons y s ih => exact mul_nonneg (root_factor_nonneg hp hlt y) ih
  have dom (s : History) : (if 1 < Real.sqrt τ*inverseRootWealth η s then (1 : ℝ) else 0) ≤
      Real.sqrt τ*inverseRootWealth η s := by split_ifs <;> first | linarith | exact mul_nonneg (Real.sqrt_nonneg _) (wn s)
  have lin (m : ℕ) (s : History) :
      historyExpectation P.weight (fun k => Real.sqrt τ*inverseRootWealth η k) m s =
        Real.sqrt τ*historyExpectation P.weight (inverseRootWealth η) m s := by
    induction m generalizing s with
    | zero => rfl
    | succ m ih =>
      simp only [historyExpectation, ih, Finset.mul_sum]
      exact Finset.sum_congr rfl fun y _ => by ring
  exact ((history_expectation_mono P.weight nn dom n []).trans_eq (lin n [])).trans
    (mul_le_mul_of_nonneg_left (inverse_sqrt_probe_contraction P hp hlt hpos coverage n).2 (Real.sqrt_nonneg _))

theorem logarithmic_probe_budget {k τ δ γ : ℝ} (hk : 0 < k) (ht : 0 < τ) (hd : 0 < δ)
    (hg : 0 < γ) (hg1 : γ < 1) (n : ℕ)
    (quote : (Real.log k + (1/2)*Real.log τ + Real.log (1/δ))/(-Real.log (1-γ)) ≤ n) :
    k*Real.sqrt τ*(1-γ)^n ≤ δ := by
  have hp : 0 < 1-γ := by linarith
  have denom := neg_pos.mpr (Real.log_neg hp (by linarith))
  have b := (div_le_iff₀ denom).mp quote
  rw [one_div δ, Real.log_inv] at b
  apply (Real.log_le_log_iff (mul_pos (mul_pos hk (Real.sqrt_pos.mpr ht)) (pow_pos hp _)) hd).mp
  rw [Real.log_mul (mul_pos hk (Real.sqrt_pos.mpr ht)).ne' (pow_pos hp _).ne',
    Real.log_mul hk.ne' (Real.sqrt_pos.mpr ht).ne', Real.log_pow, Real.log_sqrt ht.le]
  linarith

section Prefixes

variable {X : Type*} [Fintype X]

theorem history_expectation_append (p : List X → X → ℝ) (f : List X → ℝ) (i j : ℕ) (s : List X) :
    historyExpectation p f (i+j) s =
      historyExpectation p (historyExpectation p f j) i s := by
  induction i generalizing s with
  | zero => simp [historyExpectation]
  | succ i ih => simp only [Nat.succ_add, historyExpectation, ih]

theorem history_drop_futures (p : List X → X → ℝ) (hm : ∀ s, ∑ x, p s x = 1)
    (n : ℕ) (f : List X → ℝ) (s : List X) :
    historyExpectation p (fun t => f (t.drop n)) n s = f s := by
  induction n generalizing f s with
  | zero => rfl
  | succ n ih =>
    have same : (fun t : List X => f (t.drop (n+1))) = fun t => (fun u : List X => f (u.drop 1)) (t.drop n) :=
      funext fun t => by simp [List.drop_drop]
    rw [same, historyExpectation]
    calc
      _ = ∑ x, p s x * f s := Finset.sum_congr rfl fun x _ =>
        congrArg (p s x * ·) (ih (fun u => f (u.drop 1)) (x::s))
      _ = _ := by rw [← Finset.sum_mul, hm, one_mul]

theorem prefix_marginal (p : List X → X → ℝ) (hm : ∀ s, ∑ x, p s x = 1)
    (f : List X → ℝ) {i n : ℕ} (le : i ≤ n) :
    historyExpectation p (fun s => f (s.drop (n-i))) n [] = historyExpectation p f i [] := by
  conv_lhs => arg 3; rw [← Nat.add_sub_of_le le]
  rw [history_expectation_append]
  congr 1
  exact funext fun s => history_drop_futures p hm _ f s

theorem history_terminal_comparison (p : List X → X → ℝ) (hp : ∀ s x, 0 ≤ p s x)
    (f g : List X → ℝ) (n : ℕ) (s : List X) (dom : ∀ t : List X, t.length = s.length+n → f t ≤ g t) :
    historyExpectation p f n s ≤ historyExpectation p g n s := by
  induction n generalizing s with
  | zero => exact dom s (by simp)
  | succ n ih =>
    apply Finset.sum_le_sum
    intro x _
    exact mul_le_mul_of_nonneg_left (ih _ fun t ht => dom t (by simp at ht; omega)) (hp s x)

end Prefixes

section VirtualRun

variable {H A Y R : Type*} [Fintype H] [Nonempty H] [Fintype A] [Nonempty A] [Fintype Y]

noncomputable def uniformAction (A : Type*) [Fintype A] : A → ℝ := fun _ => 1/(Fintype.card A : ℝ)
noncomputable def virtualDesign (D : Experiment H A Y R) :=
  forcedDesign (fun s => sampleDesign D (maximumLikelihood D s)) (uniformAction A)

private theorem uniform_simplex : uniformAction A ∈ costSimplex A := by
  have hn : (0 : ℝ) < Fintype.card A := by exact_mod_cast Fintype.card_pos
  refine ⟨fun _ => (div_pos zero_lt_one hn).le, ?_⟩
  simp [uniformAction, hn.ne']

theorem virtual_design_simplex (D : Experiment H A Y R) (s : Transcript A Y) :
    virtualDesign D s ∈ costSimplex A := by
  have hv := (physical_design_conversion D (maximumLikelihood D s)).1
  have hu := (uniform_simplex (A := A))
  have ep : 0 ≤ exploration s := by unfold exploration; positivity
  have el : exploration s ≤ 1 := by
    apply (inv_le_one₀ (by positivity)).mpr
    simp
  refine ⟨fun a => add_nonneg (mul_nonneg (sub_nonneg.mpr el) (hv.1 a)) (mul_nonneg ep (hu.1 a)), ?_⟩
  simp only [virtualDesign, forcedDesign, Finset.sum_add_distrib, ← Finset.mul_sum, hu.2, hv.2]
  ring

theorem virtual_law_mass (D : Experiment H A Y R) (h : H) (s : Transcript A Y) :
    ∑ x, sampleLaw D h (virtualDesign D) s x = 1 := by
  simp [Fintype.sum_prod_type, sampleLaw, ← Finset.mul_sum, D.mass, (virtual_design_simplex D s).2]

theorem virtual_law_nonnegative (D : Experiment H A Y R) (h : H) (s : Transcript A Y) (x : A × Y) :
    0 ≤ sampleLaw D h (virtualDesign D) s x :=
  mul_nonneg ((virtual_design_simplex D s).1 _) (D.positive h x.1 x.2).le

noncomputable def predictableInformation (D : Experiment H A Y R) (h g : H) (s : Transcript A Y) :=
  ∑ a, virtualDesign D s a * kl (D.prob h a) (D.prob g a)

noncomputable def informationDrift (D : Experiment H A Y R) (h g : H) : Transcript A Y → ℝ
  | [] => 0
  | _::s => informationDrift D h g s + predictableInformation D h g s

theorem optimal_drift_after_correct_mle (D : Experiment H A Y R) (h g : H)
    (hg : g ∈ alternatives D (easiestAnswer D h)) (s : Transcript A Y) (hm : maximumLikelihood D s = h) :
    (1-exploration s)*(meanCost D h*gammaStar D h) ≤ predictableInformation D h g s := by
  have ep : 0 ≤ exploration s := by unfold exploration; positivity
  have el : exploration s ≤ 1 := by
    apply (inv_le_one₀ (by positivity)).mpr
    simp
  have info := (physical_design_conversion D h).2.2.2 g hg
  refine (mul_le_mul_of_nonneg_left info (sub_nonneg.mpr el)).trans ?_
  simp only [predictableInformation, virtualDesign, forcedDesign]
  rw [hm, Finset.mul_sum]
  apply Finset.sum_le_sum
  intro a _
  have plus := mul_nonneg (mul_nonneg ep ((uniform_simplex (A := A)).1 a)) (kl_nonnegative D h g a)
  linarith only [plus]

end VirtualRun

private theorem exploration_sum (n : ℕ) :
    ∑ i ∈ Finset.range n, (Real.sqrt ((i : ℝ)+1))⁻¹ ≤ 2*Real.sqrt n := by
  induction n with
  | zero => simp
  | succ n ih =>
    rw [Finset.sum_range_succ, Nat.cast_succ]
    let x := Real.sqrt (n : ℝ)
    let y := Real.sqrt ((n : ℝ)+1)
    have xx : x^2 = n := Real.sq_sqrt (Nat.cast_nonneg _)
    have yy : y^2 = (n : ℝ)+1 := Real.sq_sqrt (by positivity)
    have xy : x ≤ y := Real.sqrt_le_sqrt (by linarith)
    have yp : 0 < y := Real.sqrt_pos.mpr (by positivity)
    have e : y⁻¹ ≤ 2*(y-x) := by
      rw [inv_eq_one_div, div_le_iff₀ yp]
      nlinarith [sq_nonneg (y-x)]
    change _ + y⁻¹ ≤ 2*y
    change _ ≤ 2*x at ih
    linarith

private theorem path_prefix_sum {X : Type*} (f : List X → ℝ) (V : List X → ℝ) (z : V [] = 0)
    (step : ∀ x s, V (x::s) = V s + f s) (s : List X) :
    V s = ∑ i ∈ Finset.range s.length, f (s.drop (s.length-i)) := by
  induction s with
  | nil => simpa using z
  | cons x s ih =>
    rw [step, ih, List.length_cons, Finset.sum_range_succ]
    have eq (i) (hi : i ∈ Finset.range s.length) :
        (x :: s).drop (s.length+1-i) = s.drop (s.length-i) := by
      rw [show s.length+1-i = (s.length-i)+1 by have := Finset.mem_range.mp hi; omega]
      rfl
    simp only [Nat.add_sub_cancel_left, List.drop_succ_cons, List.drop_zero]
    congr 1
    exact Finset.sum_congr rfl fun i hi => congrArg f (eq i hi).symm

section DriftPath

variable {H A Y R : Type*} [Fintype H] [Nonempty H] [Fintype A] [Nonempty A] [Fintype Y]

theorem good_history_information (D : Experiment H A Y R) (h g : H)
    (alt : g ∈ alternatives D (easiestAnswer D h)) (s : Transcript A Y) (k : ℕ) (hk : k ≤ s.length)
    (good : ∀ i ∈ Finset.Ico k s.length, maximumLikelihood D (s.drop (s.length-i)) = h) :
    (meanCost D h*gammaStar D h) * (s.length-k-2*Real.sqrt s.length : ℝ) ≤ informationDrift D h g s := by
  let κ := meanCost D h*gammaStar D h
  have kn : 0 ≤ κ := mul_nonneg (physical_design_conversion D h).2.1.le
    (answer_rate_attained_positive D h (easiest_acceptable D h)).2.2.le
  let d := fun i => predictableInformation D h g (s.drop (s.length-i))
  have dn (i) : 0 ≤ d i := Finset.sum_nonneg fun a _ =>
    mul_nonneg ((virtual_design_simplex D _).1 a) (kl_nonnegative D _ _ _)
  have term (i) (hi : i ∈ Finset.Ico k s.length) :
      (1-(Real.sqrt ((i : ℝ)+1))⁻¹)*κ ≤ d i := by
    have ilt := (Finset.mem_Ico.mp hi).2
    have len : (s.drop (s.length-i)).length = i := by rw [List.length_drop]; omega
    simpa [κ, d, exploration, len] using optimal_drift_after_correct_mle D h g alt _ (good i hi)
  have sub : Finset.Ico k s.length ⊆ Finset.range s.length := fun i hi =>
    Finset.mem_range.mpr (Finset.mem_Ico.mp hi).2
  have sterm := (Finset.sum_le_sum term).trans
    (Finset.sum_le_sum_of_subset_of_nonneg sub (fun i _ _ => dn i))
  rw [← Finset.sum_mul] at sterm
  have rem : ∑ i ∈ Finset.Ico k s.length, (Real.sqrt ((i : ℝ)+1))⁻¹ ≤ 2*Real.sqrt s.length :=
    (Finset.sum_le_sum_of_subset_of_nonneg sub (fun i _ _ => by positivity)).trans (exploration_sum _)
  have hs : (s.length : ℝ)-k-2*Real.sqrt s.length ≤
      ∑ i ∈ Finset.Ico k s.length, (1-(Real.sqrt ((i : ℝ)+1))⁻¹) := by
    rw [Finset.sum_sub_distrib]
    simp only [Finset.sum_const, nsmul_eq_mul, mul_one, Nat.card_Ico, Nat.cast_sub hk]
    linarith
  rw [path_prefix_sum _ (informationDrift D h g) rfl (fun _ _ => rfl)]
  exact ((mul_comm _ _).le.trans (mul_le_mul_of_nonneg_right hs kn)).trans sterm

theorem centered_predictable_noise (D : Experiment H A Y R) (h g : H) {L : ℝ}
    (bound : ∀ a y, |Real.log (D.prob h a y / D.prob g a y)| ≤ L) :
    let M := fun t => stoppedLogRatio D h g t - informationDrift D h g t
    (∀ s, ∑ x, sampleLaw D h (virtualDesign D) s x*(M (x::s)-M s) = 0) ∧
    ∀ s x, |M (x::s)-M s| ≤ 2*L := by
  let p := sampleLaw D h (virtualDesign D)
  let I := predictableInformation D h g
  let M := fun t => stoppedLogRatio D h g t - informationDrift D h g t
  let ℓ := fun x : A × Y => Real.log (D.prob h x.1 x.2/D.prob g x.1 x.2)
  have increment (x : A × Y) (s) : M (x::s)-M s = ℓ x - I s := by
    have recLog : stoppedLogRatio D h g (x::s) = ℓ x+stoppedLogRatio D h g s := by
      change Real.log ((D.prob h x.1 x.2 * likelihood D h s)/(D.prob g x.1 x.2 * likelihood D g s)) = _
      rw [mul_div_mul_comm, Real.log_mul (div_pos (D.positive _ _ _) (D.positive _ _ _)).ne'
        (div_pos (likelihood_pos D h s) (likelihood_pos D g s)).ne']
      rfl
    dsimp only [M,informationDrift]
    rw [recLog]
    dsimp only [I]
    ring
  have mean (s) : ∑ x, p s x*ℓ x = I s := by
    rw [Fintype.sum_prod_type]
    unfold I predictableInformation kl
    simp only [Finset.mul_sum]
    exact Finset.sum_congr rfl fun a _ => Finset.sum_congr rfl fun y _ => by unfold p sampleLaw ℓ; ring
  constructor
  · intro s
    change ∑ x, p s x * (M (x::s)-M s) = 0
    simp_rw [increment, mul_sub, Finset.sum_sub_distrib, ← Finset.sum_mul, mean,
      show ∑ x, p s x = 1 from virtual_law_mass _ _ _]
    ring
  · intro s x
    change |M (x::s)-M s| ≤ _
    rw [increment]
    have iLo : 0 ≤ I s := Finset.sum_nonneg fun a _ =>
      mul_nonneg ((virtual_design_simplex D s).1 a) (kl_nonnegative D _ _ _)
    have iHi : I s ≤ L := by
      rw [← mean]
      calc
        _ ≤ ∑ x, p s x*L := Finset.sum_le_sum fun x _ =>
          mul_le_mul_of_nonneg_left (abs_le.mp (bound x.1 x.2)).2 (virtual_law_nonnegative _ _ _ _)
        _ = _ := by rw [← Finset.sum_mul, show ∑ x, p s x = 1 from virtual_law_mass _ _ _, one_mul]
    obtain ⟨lo,hi⟩ := abs_le.mp (bound x.1 x.2)
    change -L ≤ ℓ x at lo
    change ℓ x ≤ L at hi
    exact abs_le.mpr ⟨by linarith,by linarith⟩

end DriftPath

section Publication

open DynamicInterface

noncomputable def publishedInterface {n m : ℕ} {O : Type*} (s : State n m O) (live : Bool) :
    Option (Fin n → ℕ) := by
  classical exact if live ∧ s.Valid ∧ s.queue = ∅ ∧ s.dirty = ∅ then some s.block else none

def observationTrace {n m : ℕ} {O : Type*} (s : State n m O) :
    List (Fin m) → Fin n → List O
  | [], x => [s.output x]
  | a::as, x => s.output x :: observationTrace s as (s.target (x,a))

theorem published_multistep_sound {n m : ℕ} {O : Type*} (s : State n m O) {live : Bool}
    {b : Fin n → ℕ} (issued : publishedInterface s live = some b) :
    live = true ∧ s.queue = ∅ ∧ s.dirty = ∅ ∧
      ∀ as x y, b x = b y → observationTrace s as x = observationTrace s as y := by
  classical
  unfold publishedInterface at issued
  split at issued
  next guard =>
    obtain rfl := Option.some.inj issued
    obtain ⟨hl,hv,hq,hd⟩ := guard
    have st := s.stable_at_stop hv hq hd
    refine ⟨hl,hq,hd,?_⟩
    intro as
    induction as with
    | nil => intro x y eq; simp [observationTrace, (st eq).1]
    | cons a as ih =>
      intro x y eq
      simp [observationTrace, (st eq).1, ih _ _ ((st eq).2 a)]
  next => contradiction

/-- Four components of a frozen action quote. The only costs charged by an
epoch are journal entries. A future coarsening obligation is a reservation. -/
structure ActionQuote (Version Key Result : Type*) (p : ℕ) where
  applicable : Version → Prop
  reads : Finset Key
  writes : Finset Key
  check : Version → Result → Bool
  primitiveCaps : List (Charge p)
  workspace : ℕ
  coexistence : ℕ

/-- The end-of-block verifier checks the actual version, observed accesses and
returned value before the stable interface can cross the publication barrier. -/
noncomputable def publishQuotedInterface {V K R O : Type*} {p n m : ℕ}
    (q : ActionQuote V K R p) (frozen current : V) (reads writes : Finset K)
    (result : R) (state : State n m O) (live : Bool) : Option (Fin n → ℕ) := by
  classical
  exact if frozen = current ∧ q.applicable current ∧ reads = q.reads ∧
      writes = q.writes ∧ q.check current result = true then publishedInterface state live else none

theorem quoted_publication_sound {V K R O : Type*} {p n m : ℕ}
    (q : ActionQuote V K R p) (frozen current : V) (reads writes : Finset K)
    (result : R) (state : State n m O) (live : Bool) {b : Fin n → ℕ}
    (issued : publishQuotedInterface q frozen current reads writes result state live = some b) :
    frozen = current ∧ q.applicable current ∧ reads = q.reads ∧ writes = q.writes ∧
      q.check current result = true ∧ live = true ∧ state.queue = ∅ ∧ state.dirty = ∅ ∧
      ∀ actions x y, b x = b y → observationTrace state actions x = observationTrace state actions y := by
  unfold publishQuotedInterface at issued
  split at issued
  next guard =>
    obtain ⟨v,a,r,w,c⟩ := guard
    exact ⟨v,a,r,w,c,published_multistep_sound state issued⟩
  next => contradiction

def futureReservation {V K R : Type*} {p : ℕ} (q : ActionQuote V K R p) (credit : Resource p) :
    Resource p := fun i => spent q.primitiveCaps i + credit i

theorem reservation_covers_paid_chunk {V K R : Type*} {p : ℕ} (q : ActionQuote V K R p)
    (credit keep budget : Resource p) (entries : List (Charge p))
    (validCredit : ∀ i, 0 ≤ credit i)
    (admission : ∀ i, spent entries i + futureReservation q credit i + keep i ≤ budget i) :
    ∀ i, spent (entries ++ q.primitiveCaps) i + keep i ≤ budget i := by
  intro i
  have h := admission i
  unfold futureReservation at h
  simp only [spent, List.map_append, List.sum_append] at h ⊢
  linarith [validCredit i]

end Publication

section StoppingTail

variable {H A Y R : Type*} [Fintype H] [Nonempty H] [Fintype A] [Nonempty A] [Fintype Y]

/-- The virtual experiment continues after a physical stop. At time n this
majorant considers only whether the true model can already certify its answer. -/
theorem forced_no_certificate_tail [DecidableEq H] (D : Experiment H A Y R) (h : H)
    {L d gap b : ℝ} (hL : 0 < L) (hd : 0 < d) (hg : 0 < gap)
    (sep : ∀ g, g ≠ h → d ≤ ∑ a, uniformAction A a*(1-hellinger (D.prob h a) (D.prob g a)))
    (bound : ∀ g a y, |Real.log (D.prob h a y/D.prob g a y)| ≤ L)
    (n : ℕ) (hn : 0 < n)
    (enough : b + gap*n ≤ (meanCost D h*gammaStar D h)*((n : ℝ)-Nat.sqrt n-2*Real.sqrt n)) :
    let p := sampleLaw D h (virtualDesign D)
    let k := (Fintype.card H - 1 : ℕ)
    historyExpectation p (fun s => if (certifiedModel D b s).isNone then 1 else 0) n [] ≤
      (k : ℝ)*(∑' i : ℕ, Real.exp (-(d/2)*Real.sqrt i))*Real.exp (-(d/2)*Real.sqrt (Nat.sqrt n)) +
      (alternatives D (easiestAnswer D h)).card*Real.exp (-gap^2*n/(2*(2*L)^2)) := by
  classical
  let p := sampleLaw D h (virtualDesign D)
  let K := (Fintype.card H - 1 : ℕ)
  let start := Nat.sqrt n
  let window := Finset.Ico start n
  let alt := alternatives D (easiestAnswer D h)
  let miss := fun (s : Transcript A Y) => if maximumLikelihood D s = h then (0 : ℝ) else 1
  let bad := fun i (s : Transcript A Y) => miss (s.drop (n-i))
  let M := fun g (s : Transcript A Y) => stoppedLogRatio D h g s - informationDrift D h g s
  let tail := fun g s => if M g s ≤ -gap*n then (1 : ℝ) else 0
  have posbad i s : 0 ≤ bad i s := by dsimp [bad, miss]; split <;> norm_num
  have postail g s : 0 ≤ tail g s := by dsimp [tail]; split <;> norm_num
  have major (s : Transcript A Y) (len : s.length = n) :
      (if (certifiedModel D b s).isNone then (1 : ℝ) else 0) ≤
        (∑ i ∈ window, bad i s) + ∑ g ∈ alt, tail g s := by
    split_ifs with none
    · by_cases good : ∀ i ∈ window, maximumLikelihood D (s.drop (n-i)) = h
      · have no : ¬ ∀ g ∈ alt, b ≤ stoppedLogRatio D h g s := by
          intro yes
          have cert : ∃ k, ∀ g ∈ alternatives D (easiestAnswer D k), b ≤ stoppedLogRatio D k g s := ⟨h,yes⟩
          simp [certifiedModel,cert] at none
        push Not at no
        obtain ⟨g,hg,low⟩ := no
        have inf := good_history_information D h g hg s start (len ▸ Nat.sqrt_le_self n)
          (by simpa only [len] using good)
        rw [len] at inf
        have neg : M g s ≤ -gap*n := by dsimp [M]; dsimp [start] at inf; linarith only [inf,enough,low]
        have one := Finset.single_le_sum (f := fun j => tail j s) (fun j _ => postail j s) hg
        rw [show tail g s = 1 from ite_eq_left neg] at one
        linarith [Finset.sum_nonneg (s := window) (fun i _ => posbad i s)]
      · push Not at good
        obtain ⟨i,hi,wrong⟩ := good
        have one := Finset.single_le_sum (f := fun j => bad j s) (fun j _ => posbad j s) hi
        rw [show bad i s = 1 by simp [bad,miss,wrong]] at one
        linarith [Finset.sum_nonneg (s := alt) (fun g _ => postail g s)]
    · exact add_nonneg (Finset.sum_nonneg fun i _ => posbad i s) (Finset.sum_nonneg fun i _ => postail i s)
  have addExp (f q : Transcript A Y → ℝ) (m : ℕ) (s) :
      historyExpectation p (fun t => f t+q t) m s = historyExpectation p f m s + historyExpectation p q m s := by
    induction m generalizing s with
    | zero => rfl
    | succ m ih => simp only [historyExpectation, ih, mul_add, Finset.sum_add_distrib]
  have risk := history_terminal_comparison p (virtual_law_nonnegative D h) _ _ n []
    (fun s len => major s (by simpa using len))
  rw [addExp, history_expectation_sum, history_expectation_sum] at risk
  have az (g : H) : historyExpectation p (tail g) n [] ≤ Real.exp (-gap^2*n/(2*(2*L)^2)) := by
    obtain ⟨hm,hb⟩ := centered_predictable_noise D h g (bound g)
    exact unconditional_history_azuma p (virtual_law_nonnegative _ _) (virtual_law_mass _ _) (M g)
      (by simp [M, stoppedLogRatio, likelihood, kernelLikelihood, informationDrift]) (by linarith) hg hm hb n
  have sa : Summable (fun i : ℕ => Real.exp (-(d/2)*Real.sqrt i)) := square_block_exponential_summable (by linarith)
  have windowBound (i) (hi : i ∈ window) :
      historyExpectation p (bad i) n [] ≤ (K : ℝ)*Real.exp (-(d/2)*Real.sqrt i)*Real.exp (-(d/2)*Real.sqrt start) := by
    have hi' := Finset.mem_Ico.mp hi
    have sp : 0 < start := Nat.sqrt_pos.mpr hn
    have e := finite_mle_forced_exploration_tail D h (fun s => sampleDesign D (maximumLikelihood D s))
      (uniformAction A) (fun s => (physical_design_conversion _ _).1) uniform_simplex hd.le sep i (sp.trans_le hi'.1)
    change historyExpectation p (fun s => miss (s.drop (n-i))) n [] ≤ _
    rw [prefix_marginal _ (virtual_law_mass D h) miss hi'.2.le]
    refine e.trans ?_
    have mono : Real.sqrt (start : ℝ) ≤ Real.sqrt i := Real.sqrt_le_sqrt (by exact_mod_cast hi'.1)
    rw [mul_assoc, ← Real.exp_add]
    apply mul_le_mul_of_nonneg_left _ (by positivity)
    exact Real.exp_le_exp.mpr (by nlinarith [mul_nonneg (sub_nonneg.mpr mono) hd.le])
  refine risk.trans (add_le_add ?_ ?_)
  · refine (Finset.sum_le_sum windowBound).trans ?_
    rw [← Finset.sum_mul, ← Finset.mul_sum]
    gcongr
    exact sa.sum_le_tsum _ (fun i _ => (Real.exp_pos _).le)
  · simpa using Finset.sum_le_sum (s := alt) (fun g _ => az g)

end StoppingTail

section VanishingRisk

open Filter
open scoped Topology

private theorem logRisk_grows : Tendsto (fun δ : ℝ => Real.log (1/δ)) (𝓝[>] 0) atTop := by
  simpa [Function.comp_def, one_div] using Real.tendsto_log_atTop.comp (tendsto_inv_nhdsGT_zero (𝕜 := ℝ))

/-- Eventual lower estimates also apply to families whose normalized cost
diverges to infinity. They express the extended-real lower limit. -/
theorem quadratic_cost_liminf (C : ℝ → ℝ) {G k z : ℝ} (hG : 0 < G) (hk : 0 ≤ k)
    (nonneg : ∀ᶠ δ in 𝓝[>] (0 : ℝ), 0 ≤ C δ)
    (estimate : ∀ᶠ δ in 𝓝[>] (0 : ℝ),
      (1-δ)*Real.log (1/δ)/G - z - k*Real.sqrt (C δ) ≤ C δ) :
    ∀ a < 1/G, ∀ᶠ δ in 𝓝[>] (0 : ℝ), a ≤ C δ/Real.log (1/δ) := by
  let b := fun δ : ℝ => Real.log (1/δ)
  have inv : Tendsto (fun δ => (b δ)⁻¹) (𝓝[>] 0) (𝓝 0) := tendsto_inv_atTop_zero.comp logRisk_grows
  have sqrtInv : Tendsto (fun δ => (Real.sqrt (b δ))⁻¹) (𝓝[>] 0) (𝓝 0) :=
    tendsto_inv_atTop_zero.comp (Real.tendsto_sqrt_atTop.comp logRisk_grows)
  have tends : Tendsto (fun δ => (1-δ)/G-z*(b δ)⁻¹-
      (k*Real.sqrt (1/G))*(Real.sqrt (b δ))⁻¹) (𝓝[>] 0) (𝓝 (1/G)) := by
    simpa using (((tendsto_const_nhds (x := (1 : ℝ))).sub
      (tendsto_nhdsWithin_of_tendsto_nhds tendsto_id)).div_const G |>.sub
      (tendsto_const_nhds.mul inv) |>.sub ((tendsto_const_nhds (x := k*Real.sqrt (1/G))).mul sqrtInv))
  intro a ha
  filter_upwards [tends.eventually_const_lt ha, nonneg, estimate, logRisk_grows.eventually_gt_atTop 0]
    with δ near pos bound bp
  change 0 < b δ at bp
  change a ≤ C δ/b δ
  by_cases high : 1/G ≤ C δ/b δ
  · exact ha.le.trans high
  have cap : C δ ≤ (1/G)*b δ := ((div_lt_iff₀ bp).mp (lt_of_not_ge high)).le
  have penalty := mul_le_mul_of_nonneg_left (Real.sqrt_le_sqrt cap) hk
  rw [Real.sqrt_mul (by positivity : 0 ≤ 1/G)] at penalty
  have sq := Real.sq_sqrt bp.le
  have sy := Real.sqrt_pos.mpr bp
  apply (le_div_iff₀ bp).mpr
  change (1-δ)*b δ/G-z-k*Real.sqrt (C δ) ≤ C δ at bound
  have lt' := mul_lt_mul_of_pos_right near bp
  have id : (Real.sqrt (b δ))⁻¹*b δ = Real.sqrt (b δ) := by
    field_simp
    nlinarith
  have calcBound : ((1-δ)/G-z*(b δ)⁻¹-(k*Real.sqrt (1/G))*(Real.sqrt (b δ))⁻¹)*b δ =
      (1-δ)*b δ/G - z - k*(Real.sqrt (1/G)*Real.sqrt (b δ)) := by
    rw [sub_mul, sub_mul, mul_assoc z, inv_mul_cancel₀ bp.ne', mul_one, mul_assoc _ _ (b δ), id]
    ring
  rw [calcBound] at lt'
  linarith only [lt',penalty,bound]

theorem adaptive_family_cost_liminf {H A Y R : Type*}
    [Fintype H] [Fintype A] [Fintype Y] [Fintype R] [Nonempty A]
    (D : Experiment H A Y R) (family : ℝ → DecisionRule A Y R) (h : H)
    {L cmin : ℝ} (hL : 0 ≤ L) (bound : ∀ g a y, |Real.log (D.prob h a y/D.prob g a y)| ≤ L)
    (hc : 0 < cmin) (floor : ∀ a, cmin ≤ D.cost a)
    (correct : ∀ δ ∈ Set.Ioo 0 1, ∀ g, 1-δ ≤ ∑ r ∈ D.good g, outputProb D (family δ) g r)
    (finite : ∀ δ ∈ Set.Ioo 0 1, Summable (physicalCharge D (family δ) h D.cost)) :
    ∀ a < 1/gammaStar D h, ∀ᶠ δ in 𝓝[>] (0 : ℝ),
      a ≤ (∑' s, physicalCharge D (family δ) h D.cost s)/Real.log (1/δ) := by
  let G := gammaStar D h
  let lo := gammaMin D h
  let m := ((D.good h).card : ℝ)
  have gp := (answer_rate_attained_positive D h (D.good_ne h).choose_spec).2.2
  have lp : 0 < lo := (Finset.lt_inf'_iff _).mpr fun r hr => (answer_rate_attained_positive D h hr).2.1
  let k := (2*L/lo)*Real.sqrt (m/cmin)
  apply quadratic_cost_liminf _ gp (k := k) (z := Real.log (m+1)/lo) (by dsimp [k]; positivity)
  · exact Eventually.of_forall fun δ => tsum_nonneg fun s => mul_nonneg (reach_nonneg D (family δ) h s)
      (Finset.sum_nonneg fun a _ => mul_nonneg ((family δ).act_nonneg _ _) (D.cost_pos a).le)
  · have one : ∀ᶠ δ in 𝓝[>] (0 : ℝ), δ < 1 := (eventually_lt_nhds zero_lt_one).filter_mono nhdsWithin_le_nhds
    filter_upwards [self_mem_nhdsWithin, one] with δ hp hu
    have hh : δ ∈ Set.Ioo 0 1 := ⟨hp,hu⟩
    have e := finite_probe_multianswer_cost_lower D (family δ) h hp hu hL bound hc floor
      (correct δ hh) (finite δ hh)
    let C := ∑' s, physicalCharge D (family δ) h D.cost s
    change _ - _ - (2*L/lo)*Real.sqrt (m*C/cmin) ≤ C at e
    rwa [show m*C/cmin = (m/cmin)*C by ring, Real.sqrt_mul (by dsimp [m]; positivity), ← mul_assoc] at e

end VanishingRisk

section PhysicalStopping

variable {H A Y R : Type*} [Fintype H] [Nonempty H] [Fintype A] [Nonempty A] [Fintype Y] [Fintype R]

open scoped Classical in
noncomputable def stopRule (D : Experiment H A Y R) (b : ℝ) : DecisionRule A Y R where
  act s a := if (certifiedModel D b s).isNone then virtualDesign D s a else 0
  finish s r := match certifiedModel D b s with
    | none => 0
    | some k => if r = easiestAnswer D k then 1 else 0
  act_nonneg s a := by split <;> first | exact (virtual_design_simplex D s).1 a | exact le_rfl
  finish_nonneg s r := by cases certifiedModel D b s <;> simp; split <;> norm_num
  normalized s := by cases certifiedModel D b s <;> simp [(virtual_design_simplex D s).2]

noncomputable def logBarrier (H : Type*) [Fintype H] (δ : ℝ) :=
  Real.log (((Fintype.card H - 1 : ℕ) : ℝ)/δ)

open scoped Classical in
theorem anytime_wrong_answer [Nontrivial H] (D : Experiment H A Y R) (h : H) {δ : ℝ} (hd : 0 < δ) :
    ∑ r ∈ Finset.univ.filter (fun r => r ∉ D.good h), outputProb D (stopRule D (logBarrier H δ)) h r ≤ δ := by
  classical
  let b := logBarrier H δ
  let π := stopRule D b
  let others := Finset.univ.erase h
  let K := Fintype.card H - 1
  have hk : 0 < K := by have := Fintype.one_lt_card (α := H); dsimp [K]; omega
  have kpos : (0 : ℝ) < K := by exact_mod_cast hk
  have eb : Real.exp (-b) = δ/(K : ℝ) := by
    unfold b logBarrier
    rw [Real.exp_neg, Real.exp_log (div_pos kpos hd), inv_div]
  have point (r) (wrong : r ∉ D.good h) (s) :
      terminalMass D π h r s ≤ Real.exp (-b)*∑ g ∈ others, terminalMass D π g r s := by
    have nn : 0 ≤ Real.exp (-b)*∑ g ∈ others, terminalMass D π g r s :=
      mul_nonneg (Real.exp_pos _).le (Finset.sum_nonneg fun g _ => terminal_mass_nonneg _ _ _ _ _)
    cases issued : certifiedModel D b s with
    | none =>
      have z : π.finish s r = 0 := by simp [π,stopRule,issued]
      simpa only [terminalMass,z,mul_zero,zero_mul] using nn
    | some k =>
      by_cases good : r = easiestAnswer D k
      · have bad : easiestAnswer D k ∉ D.good h := good ▸ wrong
        obtain ⟨ne,threshold⟩ := certified_wrong_likelihood D b s issued bad
        have pair := stopped_change_of_measure D π k h r s
        rw [← pair]
        have cmp := Real.exp_le_exp.mpr (neg_le_neg threshold)
        calc
          _ ≤ terminalMass D π k r s * Real.exp (-b) := mul_le_mul_of_nonneg_left cmp
            (terminal_mass_nonneg _ _ _ _ _)
          _ ≤ _ := by rw [mul_comm]; exact mul_le_mul_of_nonneg_left (Finset.single_le_sum
            (fun g _ => terminal_mass_nonneg D π g r s) (Finset.mem_erase.mpr ⟨ne.symm, Finset.mem_univ _⟩)) (Real.exp_pos _).le
      · have z : π.finish s r = 0 := by simp [π, stopRule, issued, good]
        simpa only [terminalMass,z,mul_zero,zero_mul] using nn
  have row (r) (wrong : r ∉ D.good h) :
      outputProb D π h r ≤ Real.exp (-b)*∑ g ∈ others, outputProb D π g r := by
    have hs := (finite_expectation_sum others (fun g => terminalMass D π g r)
      (fun g _ => answer_mass_summable D π g r)).mul_left (Real.exp (-b))
    exact ((answer_mass_summable _ _ _ _).tsum_le_tsum (point r wrong) hs.summable).trans_eq hs.tsum_eq
  let bad := Finset.univ.filter (fun r => r ∉ D.good h)
  calc
    _ ≤ ∑ r ∈ bad, Real.exp (-b)*∑ g ∈ others, outputProb D π g r :=
      Finset.sum_le_sum fun r hr => row r (Finset.mem_filter.mp hr).2
    _ = Real.exp (-b)*∑ g ∈ others, ∑ r ∈ bad, outputProb D π g r := by
      rw [← Finset.mul_sum, Finset.sum_comm]
    _ ≤ Real.exp (-b)*∑ _ ∈ others, (1 : ℝ) := by
      apply mul_le_mul_of_nonneg_left _ (Real.exp_pos _).le
      apply Finset.sum_le_sum
      intro g _
      exact (Finset.sum_le_sum_of_subset_of_nonneg (Finset.subset_univ _) fun r _ _ =>
        tsum_nonneg (terminal_mass_nonneg D π g r)).trans (output_probability_sum D π g)
    _ = _ := by simpa [others, Finset.card_erase_of_mem, eb, K] using div_mul_cancel₀ δ kpos.ne'

/-- Mass of an unrestricted prefix; the physical law is dominated by it
because the physical policy can stop but cannot restart. -/
noncomputable def virtualMass (p : List (A × Y) → A × Y → ℝ) : List (A × Y) → ℝ
  | [] => 1
  | x::s => virtualMass p s * p s x

omit [Nonempty A] in
theorem virtual_level_expectation (p : Transcript A Y → A × Y → ℝ) (f : Transcript A Y → ℝ) (n : ℕ) :
    ∑ s ∈ level (A × Y) n, virtualMass p s*f s = historyExpectation p f n [] := by
  induction n generalizing f with
  | zero => simp [level, virtualMass, historyExpectation]
  | succ n ih =>
    rw [sum_next_level, history_expectation_append, ← ih]
    apply Finset.sum_congr rfl
    intro s _
    simp only [historyExpectation, virtualMass, Finset.mul_sum]
    exact Finset.sum_congr rfl fun x _ => by ring

theorem physical_prefix_dominated (D : Experiment H A Y R) (h : H) (b : ℝ) (s : Transcript A Y) :
    reachMass D (stopRule D b) h s ≤ virtualMass (sampleLaw D h (virtualDesign D)) s := by
  induction s with
  | nil => simp [reachMass, reachFactor, likelihood, kernelLikelihood, virtualMass]
  | cons x s ih =>
    rw [reach_next, virtualMass]
    apply mul_le_mul ih _ (mul_nonneg ((stopRule D b).act_nonneg _ _) (D.positive _ _ _).le)
      ((reach_nonneg D _ h s).trans ih)
    apply mul_le_mul_of_nonneg_right _ (D.positive _ _ _).le
    change (if (certifiedModel D b s).isNone then virtualDesign D s x.1 else 0) ≤ virtualDesign D s x.1
    split <;> first | exact le_rfl | exact (virtual_design_simplex D s).1 _

theorem active_level_bounded (D : Experiment H A Y R) (h : H) (b : ℝ) (n : ℕ) :
    ∑ s ∈ level (A × Y) n, physicalCharge D (stopRule D b) h (fun _ => 1) s ≤
      historyExpectation (sampleLaw D h (virtualDesign D)) (fun s => if (certifiedModel D b s).isNone then 1 else 0) n [] := by
  rw [← virtual_level_expectation]
  apply Finset.sum_le_sum
  intro s _
  unfold physicalCharge
  have activity : (∑ a, (stopRule D b).act s a*1) =
      (if (certifiedModel D b s).isNone then 1 else 0) := by
    cases e : certifiedModel D b s <;> simp [stopRule,e,(virtual_design_simplex D s).2]
  rw [activity]
  exact mul_le_mul_of_nonneg_right (physical_prefix_dominated D h b s) (by split <;> norm_num)

end PhysicalStopping

section OccupationLevels

variable {X : Type*} [Fintype X]

private theorem prefix_sum_le_full (f : List X → ℝ) (hn : ∀ s, 0 ≤ f s) (hs : Summable f) (N : ℕ) :
    ∑ i ∈ Finset.range N, ∑ s ∈ level X i, f s ≤ ∑' s, f s := by
  classical
  rw [← Finset.sum_biUnion]
  · exact hs.sum_le_tsum _ (fun s _ => hn s)
  · intro i _ j _ ne
    exact Finset.disjoint_left.mpr fun s hi hj => ne (((mem_level _ _).mp hi).symm.trans ((mem_level _ _).mp hj))

theorem sum_over_history_levels (f : List X → ℝ) (hn : ∀ s, 0 ≤ f s) (hs : Summable f) :
    HasSum (fun n => ∑ s ∈ level X n, f s) (∑' s, f s) := by
  let a := fun n => ∑ s ∈ level X n, f s
  have an (n) : 0 ≤ a n := Finset.sum_nonneg fun s _ => hn s
  have finite := summable_of_sum_range_le an (prefix_sum_le_full f hn hs)
  have le := (terminal_tsum_of_prefix_bound f hn (fun N => finite.sum_le_tsum (Finset.range N)
    (fun n _ => an n))).2
  exact (le_antisymm (Real.tsum_le_of_sum_range_le an (prefix_sum_le_full f hn hs)) le) ▸ finite.hasSum

end OccupationLevels

section FiniteStopping

variable {H A Y R : Type*} [Fintype H] [Fintype A] [Fintype Y] [Fintype R]

omit [Fintype H] in
private theorem charge_nonneg (D : Experiment H A Y R) (π : DecisionRule A Y R) (h : H)
    (c : A → ℝ) (hc : ∀ a, 0 ≤ c a) (s : Transcript A Y) : 0 ≤ physicalCharge D π h c s :=
  mul_nonneg (reach_nonneg D π h s) (Finset.sum_nonneg fun a _ => mul_nonneg (π.act_nonneg _ _) (hc a))

omit [Fintype H] in
private theorem mass_balance (D : Experiment H A Y R) (π : DecisionRule A Y R) (h : H) (s : Transcript A Y) :
    (∑ r, terminalMass D π h r s) + (∑ x : A × Y, reachMass D π h (x::s)) = reachMass D π h s ∧
    (∑ x : A × Y, reachMass D π h (x::s)) = physicalCharge D π h (fun _ => 1) s := by
  have next : ∑ x : A × Y, reachMass D π h (x::s) = reachMass D π h s * ∑ a, π.act s a := by
    simp only [reach_next, ← Finset.mul_sum, sample_mass]
  rw [next]
  constructor
  · have term : ∑ r, terminalMass D π h r s = reachMass D π h s * ∑ r, π.finish s r := by
      rw [Finset.mul_sum]
      exact Finset.sum_congr rfl fun _ _ => by unfold terminalMass reachMass; ring
    rw [term, ← mul_add, add_comm (∑ r, π.finish s r), π.normalized, mul_one]
  · simp [physicalCharge]

omit [Fintype H] in
/-- Finite expected time implies that the full mass of paths eventually
terminates. The unresolved mass at the next frontier is the active mass now. -/
theorem finite_time_issues_answer (D : Experiment H A Y R) (π : DecisionRule A Y R) (h : H)
    (finite : Summable (physicalCharge D π h (fun _ => 1))) : ∑ r, outputProb D π h r = 1 := by
  let doneMass := fun s => ∑ r, terminalMass D π h r s
  let active := fun n => ∑ s ∈ level (A × Y) n, physicalCharge D π h (fun _ => 1) s
  let front := fun n => ∑ s ∈ level (A × Y) n, reachMass D π h s
  have hn (s) : 0 ≤ doneMass s := Finset.sum_nonneg fun r _ => terminal_mass_nonneg _ _ _ _ _
  have next (n) : front (n+1) = active n := by
    unfold front active
    rw [sum_next_level]
    exact Finset.sum_congr rfl fun s _ => (mass_balance D π h s).2
  have balance (N) : (∑ i ∈ Finset.range N, ∑ s ∈ level (A × Y) i, doneMass s) + front N = 1 := by
    induction N with
    | zero => simp [front, level, reachMass, reachFactor, likelihood, kernelLikelihood]
    | succ n ih =>
      have b := Finset.sum_congr (s₁ := level (A × Y) n) rfl (fun s _ => (mass_balance D π h s).1)
      rw [Finset.sum_add_distrib, ← sum_next_level] at b
      change (∑ s ∈ level (A × Y) n, doneMass s) + front (n+1) = front n at b
      rw [Finset.sum_range_succ]
      linarith
  have activeSum := sum_over_history_levels _ (charge_nonneg D π h _ (fun _ => zero_le_one)) finite
  have tends : Filter.Tendsto active Filter.atTop (nhds 0) := activeSum.summable.tendsto_atTop_zero
  have sw := finite_expectation_sum Finset.univ (terminalMass D π h) (fun r _ => answer_mass_summable D π h r)
  refine le_antisymm (output_probability_sum D π h) ?_
  unfold outputProb
  rw [← sw.tsum_eq]
  apply le_of_tendsto (f := fun n => 1-active n) (by simpa using tendsto_const_nhds.sub tends)
  apply Filter.Eventually.of_forall
  intro n
  have eq := balance (n+1)
  rw [next] at eq
  exact (by linarith : 1-active n ≤ ∑ i ∈ Finset.range (n+1), ∑ s ∈ level (A × Y) i, doneMass s).trans
    (prefix_sum_le_full doneMass hn (probability_issued D π h).1 _)

variable [Nonempty H] [Nonempty A]

private theorem active_at_most_one (D : Experiment H A Y R) (h : H) (b : ℝ) (n : ℕ) :
    ∑ s ∈ level (A × Y) n, physicalCharge D (stopRule D b) h (fun _ => 1) s ≤ 1 := by
  refine (active_level_bounded D h b n).trans ?_
  refine LE.le.trans ?_ (history_mean_constant (sampleLaw D h (virtualDesign D)) (virtual_law_mass _ _) 1 n []).le
  apply history_expectation_mono _ (virtual_law_nonnegative _ _)
  intro s
  split <;> norm_num

/-- A cutoff and a summable majorant give a finite, nonasymptotic expected
time. Every term refers to the physically stopped decision rule. -/
theorem physical_stopping_tail_sum (D : Experiment H A Y R) (h : H) (b : ℝ)
    (N : ℕ) (f : ℕ → ℝ) (positive : ∀ n, 0 ≤ f n) (summable : Summable f)
    (tailBound : ∀ n ≥ N, historyExpectation (sampleLaw D h (virtualDesign D))
      (fun s => if (certifiedModel D b s).isNone then 1 else 0) n [] ≤ f n) :
    let t := physicalCharge D (stopRule D b) h (fun _ => 1)
    Summable t ∧ ∑' s, t s ≤ (N : ℝ) + ∑' n, f n := by
  let a := fun n => ∑ s ∈ level (A × Y) n, physicalCharge D (stopRule D b) h (fun _ => 1) s
  have short (m) : ∑ n ∈ Finset.range m, a n ≤ (m : ℝ) := by
    simpa using Finset.sum_le_sum (s := Finset.range m) (fun i _ => active_at_most_one D h b i)
  apply terminal_tsum_of_prefix_bound _ (charge_nonneg _ _ _ _ (fun _ => zero_le_one))
  intro m
  by_cases less : m ≤ N
  · exact (short m).trans (by exact_mod_cast less : (m : ℝ) ≤ N) |>.trans
      (le_add_of_nonneg_right (tsum_nonneg positive))
  · rw [← Finset.sum_range_add_sum_Ico _ (by omega : N ≤ m)]
    refine add_le_add (short N) ?_
    exact (Finset.sum_le_sum fun n hn => (active_level_bounded D h b n).trans
      (tailBound n (Finset.mem_Ico.mp hn).1)).trans (summable.sum_le_tsum _ (fun n _ => positive n))

end FiniteStopping

section TimeRate

variable {H A Y R : Type*} [Fintype H] [Nontrivial H] [Fintype A] [Nonempty A]
  [Fintype Y] [Fintype R]

omit [Nontrivial H] [Nonempty A] [Fintype R] in
/-- A finite kernel gives one uniform bound on every log increment. -/
theorem exists_log_bound (D : Experiment H A Y R) (h : H) :
    ∃ L : ℝ, 0 < L ∧ ∀ g a y, |Real.log (D.prob h a y/D.prob g a y)| ≤ L := by
  classical
  let v := fun (g : H) (a : A) (y : Y) => |Real.log (D.prob h a y/D.prob g a y)|
  let L := 1 + ∑ g, ∑ a, ∑ y, v g a y
  have nn (g a) : 0 ≤ ∑ y, v g a y := Finset.sum_nonneg fun _ _ => abs_nonneg _
  have n2 (g) : 0 ≤ ∑ a, ∑ y, v g a y := Finset.sum_nonneg fun a _ => nn g a
  have n3 := Finset.sum_nonneg (s := Finset.univ) fun g _ => n2 g
  refine ⟨L, by dsimp [L]; linarith,?_⟩
  intro g a y
  have le := (Finset.single_le_sum (f := v g a) (fun i _ => abs_nonneg _) (Finset.mem_univ y)).trans
    ((Finset.single_le_sum (f := fun a => ∑ y, v g a y) (fun a _ => nn g a) (Finset.mem_univ a)).trans
    (Finset.single_le_sum (fun g _ => n2 g) (Finset.mem_univ g)))
  exact le.trans (by dsimp [L]; linarith)

noncomputable def stepRate (D : Experiment H A Y R) (h : H) := meanCost D h*gammaStar D h

omit [Nontrivial H] [Fintype R] in
theorem step_rate_pos (D : Experiment H A Y R) (h : H) : 0 < stepRate D h :=
  mul_pos (physical_design_conversion D h).2.1 (answer_rate_attained_positive D h (easiest_acceptable D h)).2.2

/-- The additive constant is uniform in the stopping barrier. The proof
retains the square and quartic block sums in the MLE term and applies a
separate unconditional exponential bound to each rejected alternative. -/
theorem physical_time_bound (D : Experiment H A Y R) (h : H) {gap : ℝ} (hg : 0 < gap)
    (small : 0 < stepRate D h-2*gap) :
    ∃ c : ℝ, ∀ b ≥ 0,
      Summable (physicalCharge D (stopRule D b) h (fun _ => 1)) ∧
      ∑' s, physicalCharge D (stopRule D b) h (fun _ => 1) s ≤ b/(stepRate D h-2*gap)+c := by
  classical
  let κ := stepRate D h
  have kp : 0 < κ := step_rate_pos D h
  obtain ⟨d,hd,sep⟩ := positive_uniform_separation D h
  obtain ⟨L,hL,lim⟩ := exists_log_bound D h
  let U := ((Fintype.card H-1 : ℕ) : ℝ)*(∑' i : ℕ, Real.exp (-(d/2)*Real.sqrt i))
  let V := ((alternatives D (easiestAnswer D h)).card : ℝ)
  let α := gap^2/(2*(2*L)^2)
  have ap : 0 < α := by dsimp [α]; positivity
  let f := fun n : ℕ => U*Real.exp (-(d/2)*Real.sqrt (Nat.sqrt n))+V*Real.exp (-α*n)
  have un : 0 ≤ U := mul_nonneg (Nat.cast_nonneg _) (tsum_nonneg fun _ => (Real.exp_pos _).le)
  have fn (i) : 0 ≤ f i := add_nonneg (mul_nonneg un (Real.exp_pos _).le)
    (mul_nonneg (Nat.cast_nonneg _) (Real.exp_pos _).le)
  have geom : Summable (fun n : ℕ => Real.exp (-α * n)) := by
    have r := summable_geometric_of_lt_one (Real.exp_pos (-α)).le (by simpa using ap)
    exact r.congr fun n => by rw [← Real.exp_nat_mul, mul_comm]
  have fs : Summable f := ((quartic_block_exponential_summable (by linarith : 0 < d/2)).mul_left U).add (geom.mul_left V)
  let M := ⌈(3*κ/gap)^2⌉₊ + 1
  refine ⟨M + 1 + ∑' n, f n, ?_⟩
  intro b hbp
  let N := ⌈b/(κ-2*gap)⌉₊ + M
  have sufficient (n) (hn : N ≤ n) :
      b+gap*n ≤ κ*((n : ℝ) - Nat.sqrt n - 2*Real.sqrt n) := by
    have bm : ⌈b/(κ-2*gap)⌉₊ ≤ n := (Nat.le_add_right _ _).trans hn
    have bm' := (div_le_iff₀ small).mp ((Nat.le_ceil _).trans (Nat.cast_le.mpr bm))
    have cm : ⌈(3*κ/gap)^2⌉₊ ≤ n := by dsimp [N,M] at hn; omega
    have cm' : (3*κ/gap)^2 ≤ (n : ℝ) := (Nat.le_ceil _).trans (Nat.cast_le.mpr cm)
    have drift : 3*κ ≤ Real.sqrt n*gap :=
      (div_le_iff₀ hg).mp (Real.le_sqrt_of_sq_le cm')
    have ni : (Nat.sqrt n : ℝ) ≤ Real.sqrt n := Real.le_sqrt_of_sq_le (by rw [pow_two]; exact_mod_cast Nat.sqrt_le n)
    nlinarith only [bm',mul_le_mul_of_nonneg_right drift (Real.sqrt_nonneg n),
      mul_le_mul_of_nonneg_left ni kp.le, congrArg (fun q : ℝ => gap*q) (Real.sq_sqrt (Nat.cast_nonneg n))]
  have res := physical_stopping_tail_sum D h b N f fn fs (fun n hn => by
    have np : 0 < n := by dsimp [N,M] at hn; omega
    have hb := forced_no_certificate_tail D h hL hd hg (by simpa [uniformAction] using sep) lim n np (sufficient n hn)
    convert hb using 1
    unfold f U V α
    congr 3
    ring)
  have ceil := Nat.ceil_lt_add_one (div_nonneg hbp small.le)
  refine ⟨res.1,res.2.trans ?_⟩
  dsimp only [N]
  rw [Nat.cast_add]
  linarith

private theorem log_barrier_nonnegative (δ : ℝ) (hp : 0 < δ) (h1 : δ ≤ 1) :
    0 ≤ logBarrier H δ := by
  have hcard := Fintype.one_lt_card (α := H)
  have hk : (1 : ℝ) ≤ (Fintype.card H - 1 : ℕ) := by exact_mod_cast (by omega : 1 ≤ Fintype.card H-1)
  exact Real.log_nonneg ((one_le_div hp).mpr (h1.trans hk))

theorem physical_time_finite (D : Experiment H A Y R) (h : H) {δ : ℝ} (hp : 0 < δ) (h1 : δ ≤ 1) :
    Summable (physicalCharge D (stopRule D (logBarrier H δ)) h (fun _ => 1)) := by
  have pos := step_rate_pos D h
  obtain ⟨_,bound⟩ := physical_time_bound D h (gap := stepRate D h/4) (by linarith) (by linarith)
  exact (bound _ (log_barrier_nonnegative δ hp h1)).1

theorem stop_rule_delta_correct (D : Experiment H A Y R) {δ : ℝ} (hp : 0 < δ) (h1 : δ ≤ 1)
    (h : H) : 1-δ ≤ ∑ r ∈ D.good h, outputProb D (stopRule D (logBarrier H δ)) h r := by
  classical
  have total := finite_time_issues_answer D _ h (physical_time_finite D h hp h1)
  have wrong := anytime_wrong_answer D h hp
  have split := Finset.sum_filter_add_sum_filter_not (s := Finset.univ) (fun r => r ∈ D.good h)
    (outputProb D (stopRule D (logBarrier H δ)) h)
  have identity : Finset.univ.filter (fun r => r ∈ D.good h) = D.good h := by ext; simp
  rw [identity,total] at split
  linarith

end TimeRate

section CostConversion

/-- A fractional survival probability is in [0,1] at each round. Its total
mass is expected time. Telescoping square roots proves the sharp factor two
for the predictable forced-exploration cost. -/
theorem weighted_exploration (a : ℕ → ℝ) (ha : ∀ i, a i ∈ Set.Icc 0 1) (t : Summable a) :
    ∀ n, ∑ i ∈ Finset.range n, a i/(Real.sqrt ((i : ℝ)+1)) ≤ 2*Real.sqrt (∑' i, a i) := by
  let S := fun n => ∑ i ∈ Finset.range n, a i
  have nn (n) : 0 ≤ S n := Finset.sum_nonneg fun i _ => (ha i).1
  have le (n) : S n ≤ (n : ℝ) := by simpa [S] using Finset.sum_le_sum (s := Finset.range n) fun i _ => (ha i).2
  have inc (n) : S (n+1) = S n + a n := Finset.sum_range_succ _ _
  have aux (n) : ∑ i ∈ Finset.range n, a i/(Real.sqrt ((i : ℝ)+1)) ≤ 2*Real.sqrt (S n) := by
    induction n with
    | zero => simp [S]
    | succ n ih =>
      have hp : 0 < Real.sqrt ((n : ℝ)+1) := Real.sqrt_pos.mpr (by positivity)
      have mon : Real.sqrt (S n) ≤ Real.sqrt (S (n+1)) := Real.sqrt_le_sqrt (inc n ▸ le_add_of_nonneg_right (ha n).1)
      have cap : Real.sqrt (S (n+1)) ≤ Real.sqrt ((n : ℝ)+1) := Real.sqrt_le_sqrt (by simpa using le (n+1))
      have step : a n/(Real.sqrt ((n : ℝ)+1)) ≤ 2*(Real.sqrt (S (n+1))-Real.sqrt (S n)) := by
        apply (div_le_iff₀ hp).mpr
        nlinarith only [Real.sq_sqrt (nn (n+1)), Real.sq_sqrt (nn n), inc n,
          mul_nonneg (sub_nonneg.mpr mon) (by linarith : 0 ≤ 2*Real.sqrt ((n : ℝ)+1) -
            (Real.sqrt (S (n+1))+Real.sqrt (S n)))]
      rw [Finset.sum_range_succ]
      linarith
  intro n
  exact (aux n).trans (mul_le_mul_of_nonneg_left (Real.sqrt_le_sqrt (t.sum_le_tsum _ (fun i _ => (ha i).1))) (by norm_num))

variable {H A Y R : Type*} [Fintype H] [Nontrivial H] [Fintype A] [Nonempty A] [Fintype Y] [Fintype R]

omit [Fintype H] [Nontrivial H] [Nonempty A] [Fintype R] in
private theorem design_cost_interval (D : Experiment H A Y R) (v : A → ℝ) (hv : v ∈ costSimplex A)
    {lo hi : ℝ} (range : ∀ a, D.cost a ∈ Set.Icc lo hi) :
    ∑ a, v a*D.cost a ∈ Set.Icc lo hi := by
  have const (c : ℝ) : ∑ a, v a*c = c := by rw [← Finset.sum_mul,hv.2,one_mul]
  exact ⟨(const lo).ge.trans (Finset.sum_le_sum fun a _ => mul_le_mul_of_nonneg_left (range a).1 (hv.1 a)),
    (Finset.sum_le_sum fun a _ => mul_le_mul_of_nonneg_left (range a).2 (hv.1 a)).trans (const hi).le⟩

omit [Fintype R] in
private theorem design_cost_difference [DecidableEq H] (D : Experiment H A Y R) (h : H) (s : Transcript A Y)
    {lo hi : ℝ} (range : ∀ a, D.cost a ∈ Set.Icc lo hi) :
    |(∑ a, virtualDesign D s a*D.cost a)-meanCost D h| ≤
      (hi-lo)*((if maximumLikelihood D s = h then 0 else 1)+exploration s) := by
  let diff := hi-lo
  have nn : 0 ≤ diff := by obtain ⟨a⟩ := ‹Nonempty A›; exact sub_nonneg.mpr ((range a).1.trans (range a).2)
  have base := design_cost_interval D _ (physical_design_conversion D h).1 range
  change meanCost D h ∈ _ at base
  have unif := design_cost_interval D _ (uniform_simplex (A := A)) range
  have active := design_cost_interval D _ (virtual_design_simplex D s) range
  have ep : 0 ≤ exploration s := by unfold exploration; positivity
  by_cases good : maximumLikelihood D s = h
  · simp only [good, ↓reduceIte, zero_add, virtualDesign, forcedDesign, add_mul, mul_assoc,
      Finset.sum_add_distrib, ← Finset.mul_sum]
    change |(1-exploration s)*meanCost D h + exploration s*(∑ a, uniformAction A a*D.cost a) - meanCost D h| ≤ _
    rw [show (1-exploration s)*meanCost D h+exploration s*(∑ a, uniformAction A a*D.cost a)-meanCost D h =
        exploration s*((∑ a, uniformAction A a*D.cost a)-meanCost D h) by ring,
      abs_mul, abs_of_nonneg ep, mul_comm (hi-lo)]
    apply mul_le_mul_of_nonneg_left _ ep
    exact abs_le.mpr ⟨by linarith [unif.1,base.2], by linarith [unif.2,base.1]⟩
  · simp only [good, ↓reduceIte]
    have b : |(∑ a, virtualDesign D s a*D.cost a)-meanCost D h| ≤ diff :=
      abs_le.mpr ⟨by dsimp [diff]; linarith [active.1,base.2], by dsimp [diff]; linarith [active.2,base.1]⟩
    exact b.trans (by change diff ≤ diff*(1+exploration s); nlinarith only [mul_nonneg nn ep])

theorem finite_cost_conversion (D : Experiment H A Y R) (h : H) {lo hi : ℝ}
    (range : ∀ a, D.cost a ∈ Set.Icc lo hi) :
    ∃ C₀ : ℝ, ∀ b, let π := stopRule D b
      let t := physicalCharge D π h (fun _ => 1)
      let c := physicalCharge D π h D.cost
      Summable t → Summable c ∧
        |(∑' s, c s)-meanCost D h*(∑' s, t s)| ≤ C₀+2*(hi-lo)*Real.sqrt (∑' s, t s) := by
  classical
  obtain ⟨d,hd,sep⟩ := positive_uniform_separation D h
  let K := (Fintype.card H - 1 : ℕ)
  let env := fun i : ℕ => (K : ℝ)*Real.exp (-d*Real.sqrt i)
  have es : Summable env := (square_block_exponential_summable hd).mul_left _
  have en (i) : 0 ≤ env i := by dsimp [env]; positivity
  let diff := hi-lo
  have nn : 0 ≤ diff := by obtain ⟨a⟩ := ‹Nonempty A›; exact sub_nonneg.mpr ((range a).1.trans (range a).2)
  refine ⟨diff*(1+∑' i, env i), ?_⟩
  intro b
  let π := stopRule D b
  let t := physicalCharge D π h (fun _ => 1)
  let c := physicalCharge D π h D.cost
  let W := virtualMass (sampleLaw D h (virtualDesign D))
  let miss := fun s => if maximumLikelihood D s = h then (0 : ℝ) else 1
  change Summable t → Summable c ∧ _
  intro ts
  have tn := charge_nonneg D π h _ (fun _ => zero_le_one)
  have tdef (s) : t s = if (certifiedModel D b s).isNone then reachMass D π h s else 0 := by
    unfold t physicalCharge
    cases eq : certifiedModel D b s <;> simp [π, stopRule, eq, (virtual_design_simplex D s).2]
  have cdef (s) : c s = t s * ∑ a, virtualDesign D s a * D.cost a := by
    rw [tdef]
    unfold c physicalCharge
    cases eq : certifiedModel D b s <;> simp [π,stopRule,eq]
  have cs : Summable c := (ts.mul_right hi).of_nonneg_of_le
    (charge_nonneg D π h _ (fun a => (D.cost_pos a).le)) fun s => cdef s ▸
      mul_le_mul_of_nonneg_left (design_cost_interval D _ (virtual_design_simplex D s) range).2 (tn s)
  let ev := fun s => |c s-meanCost D h*t s|
  have step (s) : ev s ≤ diff*(t s*miss s+t s*exploration s) := by
    dsimp [ev]
    rw [cdef, mul_comm (meanCost D h), ← mul_sub, abs_mul, abs_of_nonneg (tn s)]
    exact (mul_le_mul_of_nonneg_left (design_cost_difference D h s range) (tn s)).trans_eq (by dsimp only [diff,miss]; ring)
  let act := fun i => ∑ s ∈ level (A × Y) i, t s
  have acts := sum_over_history_levels t tn ts
  have actBounds (i) : act i ∈ Set.Icc 0 1 := ⟨Finset.sum_nonneg fun s _ => tn s, active_at_most_one D h b i⟩
  have missBound (i) : ∑ s ∈ level (A × Y) i, t s*miss s ≤ (if i=0 then 1 else env i) := by
    by_cases zi : i=0
    · subst i
      simp only [↓reduceIte]
      refine (Finset.sum_le_sum (g := t) (fun s _ => ?_)).trans (actBounds 0).2
      dsimp [miss]
      split <;> simp
      exact tn s
    · rw [ite_eq_right zi]
      have virt := virtual_level_expectation (sampleLaw D h (virtualDesign D)) miss i
      have tail := finite_mle_forced_exploration_tail D h (fun s => sampleDesign D (maximumLikelihood D s))
        (uniformAction A) (fun s => (physical_design_conversion _ _).1) uniform_simplex hd.le
        (by simpa [uniformAction] using sep) i (Nat.pos_of_ne_zero zi)
      refine (Finset.sum_le_sum (g := fun s => W s*miss s) (fun s _ => ?_)).trans (virt.le.trans tail)
      apply mul_le_mul_of_nonneg_right _ (by dsimp [miss]; split <;> norm_num)
      rw [tdef]
      split
      · exact physical_prefix_dominated _ _ _ _
      · exact (reach_nonneg D π h s).trans (physical_prefix_dominated _ _ _ _)
  have totalMiss (N) : ∑ i ∈ Finset.range N, ∑ s ∈ level (A × Y) i, t s*miss s ≤ 1+∑' i, env i := by
    refine (Finset.sum_le_sum (fun i _ => missBound i)).trans ?_
    calc
      _ ≤ ∑ i ∈ Finset.range N, ((if i=0 then 1 else 0)+env i) := Finset.sum_le_sum fun i _ => by
        by_cases eq : i=0 <;> simp [eq, en]
      _ ≤ _ := by rw [Finset.sum_add_distrib]; exact add_le_add (by simp; split <;> norm_num) (es.sum_le_tsum _ (fun i _ => en i))
  have totalExplore (N) : ∑ i ∈ Finset.range N, ∑ s ∈ level (A × Y) i, t s*exploration s ≤
      2*Real.sqrt (∑' s, t s) := by
    have eq (i) : (∑ s ∈ level (A × Y) i, t s*exploration s) = act i / Real.sqrt ((i : ℝ)+1) := by
      rw [div_eq_mul_inv, Finset.sum_mul]
      exact Finset.sum_congr rfl fun s hs => by simp only [exploration, (mem_level _ _).mp hs]
    simp_rw [eq]
    have e := weighted_exploration act actBounds acts.summable N
    rwa [acts.tsum_eq] at e
  have pay := terminal_tsum_of_prefix_bound ev (fun s => abs_nonneg _) (C :=
    diff*(1+∑' i, env i) + 2*diff*Real.sqrt (∑' s, t s)) (fun N => by
      have e := Finset.sum_le_sum (s := Finset.range N) (fun i _ =>
        Finset.sum_le_sum (s := level (A × Y) i) (fun s _ => step s))
      simp only [← Finset.mul_sum, Finset.sum_add_distrib] at e
      exact e.trans (by nlinarith only [mul_le_mul_of_nonneg_left (add_le_add (totalMiss N) (totalExplore N)) nn]))
  have signed := cs.sub (ts.mul_left (meanCost D h))
  have triangle := norm_tsum_le_tsum_norm (f := fun s => c s-meanCost D h*t s) pay.1
  rw [(cs.hasSum.sub (ts.hasSum.mul_left _)).tsum_eq] at triangle
  exact ⟨cs,triangle.trans pay.2⟩

end CostConversion

section ExactLimit

open Filter
open scoped Topology

variable {H A Y R : Type*} [Fintype H] [Nontrivial H] [Fintype A] [Nonempty A] [Fintype Y] [Fintype R]

private theorem eventually_risk_interval : ∀ᶠ δ in 𝓝[>] (0 : ℝ), δ ∈ Set.Ioo 0 1 := by
  have one : ∀ᶠ δ in 𝓝[>] (0 : ℝ), δ < 1 := (eventually_lt_nhds zero_lt_one).filter_mono nhdsWithin_le_nhds
  filter_upwards [self_mem_nhdsWithin,one] with δ hp h1
  exact ⟨hp,h1⟩

noncomputable def stoppingTimeMean (D : Experiment H A Y R) (h : H) (δ : ℝ) :=
  ∑' s, physicalCharge D (stopRule D (logBarrier H δ)) h (fun _ => 1) s

noncomputable def stoppingCostMean (D : Experiment H A Y R) (h : H) (δ : ℝ) :=
  ∑' s, physicalCharge D (stopRule D (logBarrier H δ)) h D.cost s

theorem physical_time_limsup (D : Experiment H A Y R) (h : H) :
    ∀ a > 1/stepRate D h, ∀ᶠ δ in 𝓝[>] (0 : ℝ), stoppingTimeMean D h δ/Real.log (1/δ) ≤ a := by
  intro a ha
  let κ := stepRate D h
  have kp : 0 < κ := step_rate_pos D h
  let v := (a+1/κ)/2
  have vlow : 1/κ < v := by dsimp [v]; linarith
  have vhigh : v < a := by dsimp [v]; linarith
  have vp := (one_div_pos.mpr kp).trans vlow
  let gap := (κ-1/v)/2
  have gv : 1/v < κ := (div_lt_iff₀ vp).mpr (by linarith [((div_lt_iff₀ kp).mp vlow)])
  have gp : 0 < gap := by dsimp [gap]; linarith
  have eq : κ-2*gap = 1/v := by dsimp [gap]; ring
  obtain ⟨c,bound⟩ := physical_time_bound D h gp (eq ▸ one_div_pos.mpr vp)
  let k := ((Fintype.card H - 1 : ℕ) : ℝ)
  have kn : 0 < k := by
    have hk := Fintype.one_lt_card (α := H)
    dsimp [k]
    exact_mod_cast (by omega : 0 < Fintype.card H-1)
  have inv : Tendsto (fun δ : ℝ => (Real.log (1/δ))⁻¹) (𝓝[>] 0) (𝓝 0) :=
    tendsto_inv_atTop_zero.comp logRisk_grows
  have tlim : Tendsto (fun δ : ℝ => v + (v*Real.log k+c)*(Real.log (1/δ))⁻¹)
      (𝓝[>] 0) (𝓝 v) := by
    simpa using ((tendsto_const_nhds (x := v)).add ((tendsto_const_nhds (x := v*Real.log k+c)).mul inv))
  filter_upwards [eventually_risk_interval, logRisk_grows.eventually_gt_atTop 0,
    tlim.eventually_lt_const vhigh] with δ valid pos slack
  have hb := (bound (logBarrier H δ) (log_barrier_nonnegative (H := H) δ valid.1 valid.2.le)).2
  change stoppingTimeMean D h δ ≤ logBarrier H δ/(κ-2*gap)+c at hb
  have split : logBarrier H δ = Real.log k+Real.log (1/δ) := by
    simp [logBarrier,k,Real.log_div kn.ne' valid.1.ne',one_div,Real.log_inv,sub_eq_add_neg]
  rw [split,eq,div_div_eq_mul_div,div_one] at hb
  refine ((div_le_div_of_nonneg_right hb pos.le).trans_eq ?_).trans slack.le
  field_simp [pos.ne']
  ring

theorem finite_probe_multianswer_cost_optimal (D : Experiment H A Y R) (h : H) :
    Tendsto (fun δ => stoppingCostMean D h δ/Real.log (1/δ))
      (nhdsWithin 0 (Set.Ioi 0)) (nhds (1/gammaStar D h)) := by
  let low := Finset.univ.inf' Finset.univ_nonempty D.cost
  let high := Finset.univ.sup' Finset.univ_nonempty D.cost
  have lp : 0 < low := (Finset.lt_inf'_iff _).mpr fun a _ => D.cost_pos a
  have range (a) : D.cost a ∈ Set.Icc low high :=
    ⟨Finset.inf'_le D.cost (Finset.mem_univ _), Finset.le_sup' D.cost (Finset.mem_univ _)⟩
  have width : 0 ≤ high-low := by obtain ⟨a⟩ := ‹Nonempty A›; exact sub_nonneg.mpr ((range a).1.trans (range a).2)
  obtain ⟨L,hL,logBound⟩ := exists_log_bound D h
  let family := fun δ => stopRule D (logBarrier H δ)
  obtain ⟨C₀,dev⟩ := finite_cost_conversion D h range
  have finite (δ : ℝ) (v : δ ∈ Set.Ioo 0 1) :
      Summable (physicalCharge D (family δ) h D.cost) :=
    (dev _ (physical_time_finite D h v.1 v.2.le)).1
  have lower := adaptive_family_cost_liminf D family h hL.le logBound lp (fun a => (range a).1)
    (fun δ v g => stop_rule_delta_correct D v.1 v.2.le g) finite
  let c := meanCost D h
  let κ := stepRate D h
  let G := gammaStar D h
  have cp : 0 < c := (physical_design_conversion D h).2.1
  have kp : 0 < κ := step_rate_pos D h
  have gammaP : 0 < G := (answer_rate_attained_positive D h (easiest_acceptable D h)).2.2
  have ratio : c/κ = 1/G := by change c/(c*G)=1/G; field_simp
  apply tendsto_order.mpr
  constructor
  · intro a ha
    obtain ⟨a',ha',hg⟩ := exists_between ha
    exact (lower a' hg).mono fun _ le => ha'.trans_le le
  · intro a ha
    change 1/G < a at ha
    let v := 1/κ+(a-1/G)/(2*c)
    have vlo : 1/κ < v := by dsimp [v]; linarith only [div_pos (sub_pos.mpr ha) (by positivity : 0 < 2*c)]
    have vp := (one_div_pos.mpr kp).trans vlo
    have slack : c*v < a := by
      have id : c*v = (1/G+a)/2 := by dsimp [v]; field_simp at ratio ⊢; nlinarith only [ratio]
      rw [id]; linarith
    let b := fun δ : ℝ => Real.log (1/δ)
    have inv : Tendsto (fun δ => (b δ)⁻¹) (𝓝[>] 0) (𝓝 0) := tendsto_inv_atTop_zero.comp logRisk_grows
    have sr : Tendsto (fun δ => (Real.sqrt (b δ))⁻¹) (𝓝[>] 0) (𝓝 0) :=
      tendsto_inv_atTop_zero.comp (Real.tendsto_sqrt_atTop.comp logRisk_grows)
    have tlim : Tendsto (fun δ => c*v+C₀*(b δ)⁻¹+
        (2*(high-low)*Real.sqrt v)*(Real.sqrt (b δ))⁻¹) (𝓝[>] 0) (𝓝 (c*v)) := by
      simpa using (((tendsto_const_nhds (x := c*v)).add ((tendsto_const_nhds (x := C₀)).mul inv)).add
        ((tendsto_const_nhds (x := 2*(high-low)*Real.sqrt v)).mul sr))
    filter_upwards [eventually_risk_interval,logRisk_grows.eventually_gt_atTop 0, physical_time_limsup D h v vlo,
      tlim.eventually_lt_const slack] with δ valid bp tm upper
    let T := stoppingTimeMean D h δ
    change 0 < b δ at bp
    have timed : T ≤ v*b δ := (div_le_iff₀ bp).mp tm
    have gap := (abs_le.mp (dev _ (physical_time_finite D h valid.1 valid.2.le)).2).2
    change stoppingCostMean D h δ-c*T ≤ C₀+2*(high-low)*Real.sqrt T at gap
    have sq := Real.sqrt_le_sqrt timed
    rw [Real.sqrt_mul vp.le] at sq
    have pen := mul_le_mul_of_nonneg_left sq (by positivity : 0 ≤ 2*(high-low))
    apply (lt_of_le_of_lt _ upper)
    apply (div_le_iff₀ bp).mpr
    have root : (Real.sqrt (b δ))⁻¹ * b δ = Real.sqrt (b δ) := by
      have := Real.sqrt_pos.mpr bp
      field_simp
      nlinarith [Real.sq_sqrt bp.le]
    rw [add_mul,add_mul,mul_assoc C₀, inv_mul_cancel₀ bp.ne', mul_one,
      mul_assoc (2*(high-low)*Real.sqrt v) _ (b δ), root]
    nlinarith only [gap,pen,mul_le_mul_of_nonneg_left timed cp.le]

end ExactLimit

section Minimax

open scoped ENNReal Classical
variable {H A Y R : Type*} [Fintype A] [Fintype Y]

inductive ProbeTree (A Y R : Type*) where
  | answer (r : R)
  | probe (a : A) (children : Y → ProbeTree A Y R)

noncomputable def treeWorstCost (b : H → A → Y) (G : H → Set R) (c : A → ℝ≥0∞) :
    ProbeTree A Y R → Finset H → ℝ≥0∞
  | .answer r, V => if ∀ h ∈ V, r ∈ G h then 0 else ⊤
  | .probe a children, V => c a + Finset.univ.sup (fun y => if (branchSet b V a y).Nonempty
      then treeWorstCost b G c (children y) (branchSet b V a y) else 0)

private noncomputable def bellmanQuote (b : H → A → Y) (G : H → Set R) (c : A → ℝ≥0∞)
    (V : Finset H) (a : A) : ℝ≥0∞ :=
  if splitting b V a then c a + Finset.univ.sup
    (fun y => if (branchSet b V a y).Nonempty then versionValue b G c (branchSet b V a y) else 0) else ⊤

theorem version_cost_le_any_tree (b : H → A → Y) (G : H → Set R) (c : A → ℝ≥0∞)
    (tree : ProbeTree A Y R) (V : Finset H) : versionValue b G c V ≤ treeWorstCost b G c tree V := by
  classical
  induction tree generalizing V with
  | answer r =>
    rw [treeWorstCost]
    split
    next yes => rw [versionValue, ite_eq_left (show commonAnswer G V from ⟨r,yes⟩)]
    next => exact le_top
  | probe a children ih =>
    by_cases common : commonAnswer G V
    · rw [versionValue, ite_eq_left common]
      exact bot_le
    rw [treeWorstCost]
    by_cases cut : splitting b V a
    · rw [versionValue, ite_eq_right common]
      change Finset.univ.inf (bellmanQuote b G c V) ≤ _
      refine (Finset.inf_le (Finset.mem_univ a)).trans ?_
      rw [bellmanQuote, ite_eq_left cut]
      apply add_le_add le_rfl
      apply Finset.sup_le
      intro y _
      apply le_trans _ (Finset.le_sup (Finset.mem_univ y))
      by_cases ne : (branchSet b V a y).Nonempty <;> simp only [ne, ↓reduceIte]
      · exact ih y _
      · exact le_rfl
    · unfold splitting at cut
      push Not at cut
      obtain ⟨y,yn,full⟩ := cut
      have sub : branchSet b V a y ⊆ V := Finset.filter_subset _ _
      have eq := Finset.eq_of_subset_of_card_le sub full
      have branch := Finset.le_sup (s := Finset.univ)
        (f := fun z => if (branchSet b V a z).Nonempty then treeWorstCost b G c (children z) (branchSet b V a z) else 0)
        (Finset.mem_univ y)
      rw [ite_eq_left yn,eq] at branch
      exact (ih y V).trans (branch.trans (le_add_of_nonneg_left bot_le))

theorem minimax_tree_attained [Nonempty R] (b : H → A → Y) (G : H → Set R) (c : A → ℝ≥0∞)
    (V : Finset H) : ∃ tree, treeWorstCost b G c tree V = versionValue b G c V := by
  classical
  suffices h : ∃ tree, treeWorstCost b G c tree V ≤ versionValue b G c V by
    obtain ⟨t,ht⟩ := h
    exact ⟨t,le_antisymm ht (version_cost_le_any_tree b G c t V)⟩
  induction V using (measure (fun W : Finset H => W.card)).wf.induction with
  | h V ih =>
    by_cases common : commonAnswer G V
    · obtain ⟨r,hr⟩ := common
      exact ⟨.answer r, by rw [treeWorstCost,ite_eq_left hr]; exact bot_le⟩
    have val : versionValue b G c V = Finset.univ.inf (bellmanQuote b G c V) := by
      rw [versionValue,ite_eq_right common]
      rfl
    by_cases top : versionValue b G c V = ⊤
    · exact ⟨.answer (Classical.arbitrary R), top ▸ le_top⟩
    cases isEmpty_or_nonempty A with
    | inl empty =>
      exfalso
      exact top (by simpa using val)
    | inr available =>
      obtain ⟨a,_,attains⟩ := Finset.exists_mem_eq_inf' (Finset.univ_nonempty (α := A)) (bellmanQuote b G c V)
      rw [Finset.inf'_eq_inf] at attains
      have minA := val.trans attains
      by_cases cut : splitting b V a
      · have child (y) : ∃ t : ProbeTree A Y R, (branchSet b V a y).Nonempty →
            treeWorstCost b G c t (branchSet b V a y) ≤ versionValue b G c (branchSet b V a y) := by
          by_cases ne : (branchSet b V a y).Nonempty
          · obtain ⟨t,ht⟩ := ih _ (cut y ne)
            exact ⟨t,fun _ => ht⟩
          · exact ⟨.answer (Classical.arbitrary R),fun yes => (ne yes).elim⟩
        choose trees property using child
        refine ⟨.probe a trees, ?_⟩
        rw [treeWorstCost, minA, bellmanQuote, ite_eq_left cut]
        apply add_le_add le_rfl
        apply Finset.sup_le
        intro y _
        apply le_trans _ (Finset.le_sup (Finset.mem_univ y))
        by_cases ne : (branchSet b V a y).Nonempty <;> simp only [ne, ↓reduceIte]
        · exact property y ne
        · exact le_rfl
      · exact (top (minA.trans (ite_eq_right cut))).elim

theorem noiseless_tree_minimax (b : H → A → Y) (G : H → Set R) (c : A → ℝ≥0∞) [Nonempty R]
    (V : Finset H) : versionValue b G c V = ⨅ tree, treeWorstCost b G c tree V := by
  obtain ⟨t,eq⟩ := minimax_tree_attained b G c V
  exact le_antisymm (le_iInf fun t => version_cost_le_any_tree b G c t V) ((iInf_le _ t).trans_eq eq)

end Minimax

section AnytimeElimination

variable {X : Type*} [Fintype X]

noncomputable def lastWealth (bet : List X → X → ℝ) : List X → ℝ
  | [] => 1
  | x :: s => lastWealth bet s * bet s x

open scoped Classical in
/-- A first hit has exactly one owner even if several challengers cross
simultaneously. The mass of all finite first-hit transcripts is the anytime
rejection probability on the common adaptive history tree. -/
noncomputable def crossingOwner {k : ℕ} (V : Fin k → List X → ℝ) (τ : ℝ) (s : List X) : Option (Fin k) :=
  if yes : ∃ j, τ ≤ V j s then some yes.choose else none

noncomputable def beforeCrossing {k : ℕ} (V : Fin k → List X → ℝ) (τ : ℝ)
    (p : List X → X → ℝ) : List X → ℝ
  | [] => 1
  | x :: s => if (crossingOwner V τ s).isNone then beforeCrossing V τ p s * p s x else 0

theorem anytime_tree_ville_union {k : ℕ} (p : List X → X → ℝ) (hp : ∀ s x, 0 ≤ p s x)
    (bet : Fin k → List X → X → ℝ) (hn : ∀ j s x, 0 ≤ bet j s x)
    (conditionalMean : ∀ j s, ∑ x, p s x*bet j s x ≤ 1)
    {δ : ℝ} (hk : 0 < k) (hδ : 0 < δ) :
    let V := fun j => lastWealth (bet j)
    let τ := (k : ℝ)/δ
    let hit := fun s => if (crossingOwner V τ s).isSome then beforeCrossing V τ p s else 0
    Summable hit ∧ ∑' s, hit s ≤ δ := by
  classical
  let V := fun j => lastWealth (bet j)
  let τ := (k : ℝ)/δ
  let w := beforeCrossing V τ p
  let released := fun j s => if crossingOwner V τ s = some j then w s else 0
  have kp : (0 : ℝ) < k := by exact_mod_cast hk
  have tp : 0 < τ := div_pos kp hδ
  have wn (s) : 0 ≤ w s := by
    induction s with
    | nil => exact zero_le_one
    | cons x s ih => unfold w beforeCrossing; split <;> first | exact mul_nonneg ih (hp s x) | exact le_rfl
  have vn (j s) : 0 ≤ V j s := by
    induction s with
    | nil => exact zero_le_one
    | cons x s ih => exact mul_nonneg ih (hn j s x)
  have rn (j s) : 0 ≤ released j s := by dsimp [released]; split <;> first | exact wn s | exact le_rfl
  have per (j) : Summable (released j) ∧ ∑' s, released j s ≤ τ⁻¹ := by
    have flow (s) : released j s*τ + ∑ x, w (x::s)*V j (x::s) ≤ w s*V j s + 0 := by
      cases choice : crossingOwner V τ s with
      | none =>
        have recMass (x) : w (x::s) = w s*p s x := by simp [w,beforeCrossing,choice]
        simp only [released, choice, reduceCtorEq, ↓reduceIte, zero_mul, zero_add, add_zero]
        calc
          _ = (w s*V j s)*(∑ x, p s x*bet j s x) := by
            rw [Finset.mul_sum]
            exact Finset.sum_congr rfl fun x _ => by rw [recMass]; change _*(V j s*bet j s x) = _; ring
          _ ≤ _ := mul_le_of_le_one_right (mul_nonneg (wn s) (vn j s)) (conditionalMean j s)
      | some i =>
        have recMass (x) : w (x::s) = 0 := by simp [w,beforeCrossing,choice]
        simp only [recMass, zero_mul, Finset.sum_const_zero, add_zero]
        by_cases eq : i=j
        · subst i
          have thresh : τ ≤ V j s := by
            unfold crossingOwner at choice
            split at choice
            next cert => exact Option.some.inj choice ▸ cert.choose_spec
            next => contradiction
          simpa [released,choice] using mul_le_mul_of_nonneg_left thresh (wn s)
        · simp [released,choice,eq,mul_nonneg (wn s) (vn j s)]
    obtain ⟨su,hu⟩ := finite_history_potential (fun s => w s*V j s) (fun s => released j s*τ) (fun _ => 0)
      (fun s => mul_nonneg (wn s) (vn j s)) (fun s => mul_nonneg (rn _ _) tp.le) (fun _ => le_rfl) flow summable_zero
    have rb := su.mul_right τ⁻¹
    have sr : Summable (released j) := by simpa [mul_assoc,tp.ne'] using rb
    refine ⟨sr,?_⟩
    change ∑' s, released j s*τ ≤ 1*1 + ∑' _ : List X, (0 : ℝ) at hu
    rw [tsum_mul_right] at hu
    rw [← one_div]
    exact (le_div_iff₀ tp).mpr (by simpa using hu)
  let hit := fun s => if (crossingOwner V τ s).isSome then w s else 0
  have eq (s) : hit s = ∑ j, released j s := by cases h : crossingOwner V τ s <;> simp [hit,released,h]
  have hs := finite_expectation_sum Finset.univ released (fun j _ => (per j).1)
  have hs' : HasSum hit (∑ j, ∑' s, released j s) := (funext eq) ▸ hs
  refine ⟨hs'.summable, hs'.tsum_eq.le.trans ?_⟩
  calc
    _ ≤ ∑ _ : Fin k, τ⁻¹ := Finset.sum_le_sum fun j _ => (per j).2
    _ = δ := by simp [τ]; field_simp

end AnytimeElimination

section RawFeedback

variable {A : Type*} [Fintype A]
abbrev BinaryHistory (A : Type*) := List (A × Bool)

noncomputable def feedbackLaw (truth : A → Bool) (q e : BinaryHistory A → A → ℝ)
    (s : BinaryHistory A) (x : A × Bool) :=
  q s x.1 * (if x.2 = truth x.1 then 1-e s x.1 else e s x.1)

def feedbackTag (truth challenger : A → Bool) (x : A × Bool) : Outcome :=
  (decide (truth x.1 ≠ challenger x.1), decide (x.2 ≠ truth x.1))

theorem feedback_law_mass (truth : A → Bool) (q e : BinaryHistory A → A → ℝ)
    (hq : ∀ s, q s ∈ costSimplex A) (s) : ∑ x, feedbackLaw truth q e s x = 1 := by
  rw [Fintype.sum_prod_type, ← (hq s).2]
  apply Finset.sum_congr rfl
  intro a _
  cases ha : truth a <;> simp [feedbackLaw, ha] <;> ring

private theorem raw_mean (truth g : A → Bool) (q e : BinaryHistory A → A → ℝ)
    (hq : ∀ s, q s ∈ costSimplex A) {v c η : ℝ} (s : BinaryHistory A)
    (he : ∀ a, e s a ≤ η) (slope : v⁻¹ ≤ v) (calibrated : (1-η)*v⁻¹ + η*v ≤ c) :
    ∑ x, feedbackLaw truth q e s x * challengerFactor v (feedbackTag truth g x) ≤
      1 - (∑ a, if truth a ≠ g a then q s a else 0)*(1-c) := by
  rw [Fintype.sum_prod_type]
  have localBound (a) : ∑ y, feedbackLaw truth q e s (a,y) * challengerFactor v (feedbackTag truth g (a,y)) ≤
      q s a - (if truth a ≠ g a then q s a else 0)*(1-c) := by
    have edge : (1-e s a)*v⁻¹+e s a*v ≤ c := by
      nlinarith only [calibrated,mul_nonneg (sub_nonneg.mpr (he a)) (sub_nonneg.mpr slope)]
    have scale := mul_le_mul_of_nonneg_left edge ((hq s).1 a)
    cases t : truth a <;> cases u : g a <;>
      simp [feedbackLaw, feedbackTag, challengerFactor, t, u] <;> linarith only [scale]
  have sum := Finset.sum_le_sum (s := Finset.univ) fun a _ => localBound a
  simpa only [Finset.sum_sub_distrib, ← Finset.sum_mul, (hq s).2] using sum

theorem calibrated_feedback_anytime_false_elimination {k : ℕ} (truth : A → Bool)
    (g : Fin k → A → Bool) (q e : BinaryHistory A → A → ℝ) (hq : ∀ s, q s ∈ costSimplex A)
    {η δ : ℝ} (hp : 0 < η) (hlt : η < 1/2) (cal : ∀ s a, e s a ∈ Set.Icc 0 η)
    (hk : 0 < k) (hδ : 0 < δ) :
    let w := fun j => lastWealth (fun _ x => challengerFactor ((1-η)/η) (feedbackTag truth (g j) x))
    let τ := (k : ℝ)/δ
    let p := feedbackLaw truth q e
    ∑' s, (if (crossingOwner w τ s).isSome then beforeCrossing w τ p s else 0) ≤ δ := by
  let odds := (1-η)/η
  have one : 1 < odds := odds_gt_one hp hlt
  have op := zero_lt_one.trans one
  have inv := (inv_le_one₀ op).mpr one.le
  have eq : (1-η)*odds⁻¹+η*odds = 1 := by
    unfold odds
    field_simp [hp.ne',ne_of_gt (by linarith : 0 < 1-η)]
    ring
  apply (anytime_tree_ville_union (feedbackLaw truth q e) _ _ _ _ hk hδ).2
  · intro s x
    apply mul_nonneg ((hq s).1 _)
    split <;> first | exact (cal _ _).1 | linarith [(cal s x.1).2]
  · intro j s x
    unfold challengerFactor
    split <;> first | split <;> positivity | positivity
  · intro j s
    simpa using raw_mean truth (g j) q e hq s (fun a => (cal s a).2) (inv.trans one.le) eq.le

theorem calibrated_feedback_inverse_root {η p₀ : ℝ} (truth g : A → Bool)
    (q e : BinaryHistory A → A → ℝ) (hq : ∀ s, q s ∈ costSimplex A) (hp : 0 < η) (hlt : η < 1/2)
    (cal : ∀ s a, e s a ∈ Set.Icc 0 η) (positive : 0 < p₀)
    (cover : ∀ s, p₀ ≤ ∑ a, if truth a ≠ g a then q s a else 0) (n : ℕ) :
    let wealth := lastWealth (fun _ x => (challengerFactor ((1-η)/η) (feedbackTag truth g x))⁻¹)
    0 < p₀*(1-affinity η) ∧ historyExpectation (feedbackLaw truth q e) (fun s => (Real.sqrt (wealth s))⁻¹) n [] ≤
      (1-p₀*(1-affinity η))^n := by
  let u := rootOdds η
  let p := feedbackLaw truth q e
  let B := fun (s : BinaryHistory A) (x : A × Bool) => challengerFactor u (feedbackTag truth g x)
  let wealth := lastWealth (fun (_ : BinaryHistory A) x => (challengerFactor ((1-η)/η) (feedbackTag truth g x))⁻¹)
  obtain ⟨hu,hsq,mean,hr⟩ := rootOdds_facts hp hlt
  refine ⟨mul_pos positive (sub_pos.mpr hr), ?_⟩
  have up : 0 < u := zero_lt_one.trans hu
  have bp (s x) : 0 ≤ B s x := root_factor_nonneg hp hlt _
  have raw (s) : ∑ x, p s x * B s x ≤ 1-p₀*(1-affinity η) := by
    have r := raw_mean truth g q e hq s (fun a => (cal s a).2)
      (((inv_le_one₀ up).mpr hu.le).trans hu.le) (le_of_eq (by simpa [add_comm, u] using mean :
        (1-η)*u⁻¹+η*u = affinity η))
    exact r.trans (by nlinarith only [mul_le_mul_of_nonneg_right (cover s) (sub_nonneg.mpr hr.le)])
  have pn (s x) : 0 ≤ p s x := by
    apply mul_nonneg ((hq s).1 _)
    split <;> first | exact (cal _ _).1 | linarith [(cal s x.1).2]
  have cz : 0 ≤ 1-p₀*(1-affinity η) := (Finset.sum_nonneg fun x _ => mul_nonneg (pn [] x) (bp [] x)).trans (raw [])
  have wp (s) : 0 ≤ lastWealth B s := by
    induction s with
    | nil => exact zero_le_one
    | cons x s ih => exact mul_nonneg ih (bp s x)
  have squares (s) : wealth s * lastWealth B s ^ 2 = 1 := by
    induction s with
    | nil => norm_num [wealth, lastWealth]
    | cons x s ih =>
      have pair : (challengerFactor ((1-η)/η) (feedbackTag truth g x))⁻¹ * (B s x)^2 = 1 := by
        change _ * (challengerFactor u (feedbackTag truth g x))^2 = 1
        rw [← hsq]
        rcases feedbackTag truth g x with ⟨a,b⟩
        cases a <;> cases b <;> simp [challengerFactor, u, ne_of_gt (zero_lt_one.trans hu)]
      change (wealth s * _) * (lastWealth B s * B s x)^2 = 1
      linear_combination (wealth s*lastWealth B s^2) * pair + ih
  have root (s) : (Real.sqrt (wealth s))⁻¹ = lastWealth B s := by
    have recp := squares s
    have hh : lastWealth B s ≠ 0 := by intro z; simp [z] at recp
    have invEq : wealth s = ((lastWealth B s)⁻¹)^2 := by field_simp; linarith only [recp]
    rw [invEq, Real.sqrt_sq (inv_nonneg.mpr (wp s)), inv_inv]
  have drift (s) : ∑ x, p s x*lastWealth B (x::s) ≤ (1-p₀*(1-affinity η))*lastWealth B s := by
    calc
      _ = (∑ x, p s x*B s x)*lastWealth B s := by
        rw [Finset.sum_mul]
        exact Finset.sum_congr rfl fun x _ => by change _*(_*_) = _; ring
      _ ≤ _ := mul_le_mul_of_nonneg_right (raw s) (wp s)
  change historyExpectation p (fun s => (Real.sqrt (wealth s))⁻¹) n [] ≤ _
  simp_rw [root]
  simpa [lastWealth] using history_moment_contraction p pn (lastWealth B) cz drift n []

end RawFeedback

section Closure

open DynamicInterface MeasureTheory

/-- A chunk cap is computed from the primitive journal of the current quote
plus future reservations. Actual work and the terminal verification are billed
to their own owners. The J7 admission primitive receives both guards. -/
def reserveQuotedChunk {V K Result : Type*} {p n : ℕ} {E : CausalExecModel p} {B abort : Resource p}
    {M : ℕ} (s : ChunkState E) (q : ActionQuote V K Result p) (credit : Resource p)
    (work tail : List (Charge p))
    (steps : ∀ i, spent work i + spent tail i ≤ spent q.primitiveCaps i)
    (nonneg : ∀ i, 0 ≤ credit i)
    (budget : ∀ i, s.paid i + futureReservation q credit i +
      rKeep (s.incumbent.node s.incumbent.root).reserve abort i ≤ B i)
    (coexists : s.incumbent.footprint + q.workspace + n ≤ q.coexistence)
    (memory : q.coexistence ≤ M) : ChunkAdmission E B abort M n s where
  work := spent work
  tailCheck := spent tail
  cap := futureReservation q credit
  work_nonneg i := List.sum_nonneg fun x hx => by obtain ⟨e,_,rfl⟩ := List.mem_map.mp hx; exact e.nonneg i
  tail_nonneg i := List.sum_nonneg fun x hx => by obtain ⟨e,_,rfl⟩ := List.mem_map.mp hx; exact e.nonneg i
  actual_le_cap i := (steps i).trans (le_add_of_nonneg_right (nonneg i))
  admitted := budget
  workspaceFootprint := q.workspace
  coexistencePeak := q.coexistence
  coexistence_usage := coexists
  coexistence_guard := memory

/-- C1 composes the stable, version-bound publication barrier with the J7 path
and operational learning event. The caller bounds the probabilities of loss,
harm and noncoverage, supplies the representation error outside noncoverage
and the separation bound outside loss and harm, and certifies roster membership
and the solver's additive error on every outcome. -/
theorem budgeted_epoch_composition {p n m : ℕ} {O V K Result : Type*} (interface : State n m O)
    (quote : ActionQuote V K Result p) (frozen current : V) (reads writes : Finset K) (result : Result)
    {E : CausalExecModel p} {C : ControlFloor p} {B abort : Resource p} {M Mctrl : ℕ}
    {planner : ChunkedPlanner E C B abort M Mctrl} {journal s} (run : EpochRun planner journal s)
    {Ω R : Type*} [MeasurableSpace Ω] (μ : Measure Ω) [IsProbabilityMeasure μ]
    (S : Finset R) (ne : S.Nonempty) (realCost rep : R → ℝ) (out : Ω → R) (selected : Ω → R → ℝ)
    (lost harmful uncovered : Set Ω) {δs δp δ₀ ε ζ ξ : ℝ}
    (risks : μ.real lost ≤ δs ∧ μ.real harmful ≤ δp ∧ μ.real uncovered ≤ δ₀)
    (member : ∀ ω, out ω ∈ S)
    (cover : ∀ ω ∉ uncovered, ∀ r ∈ S, |realCost r-rep r| ≤ ξ)
    (separation : ∀ ω ∉ lost, ω ∉ harmful → operationalDistance S ne rep (selected ω) ≤ ε/2)
    (solver : ∀ ω, selected ω (out ω) ≤ S.inf' ne (selected ω) + ζ)
    (full : Set R) (inc : ∀ r ∈ S, r ∈ full) (bounded : BddBelow (realCost '' full)) :
    let gap := S.inf' ne realCost - sInf (realCost '' full)
    (∀ table, publishQuotedInterface quote frozen current reads writes result interface s.contractValid = some table →
      frozen = current ∧ quote.applicable current ∧ reads = quote.reads ∧ writes = quote.writes ∧
      quote.check current result = true ∧
      s.contractValid = true ∧ interface.queue = ∅ ∧ interface.dirty = ∅ ∧
      ∀ actions x y, table x = table y → observationTrace interface actions x = observationTrace interface actions y) ∧
    (∀ i, spent journal i + abort i ≤ B i) ∧
    (s.contractValid = true → (∀ i, spent journal i + s.incumbent.executable.resource E.initial i ≤ B i) ∧
      s.incumbent.executable.memory E.initial + Mctrl ≤ M) ∧
    (∀ ω ∉ (lost ∪ harmful) ∪ uncovered,
      realCost (out ω) ≤ S.inf' ne realCost + ε + ζ + 2*ξ) ∧
    μ.real {ω | S.inf' ne realCost + ε + ζ + 2*ξ < realCost (out ω)} ≤ δs+δp+δ₀ ∧
    0 ≤ gap ∧ S.inf' ne realCost = sInf (realCost '' full) + gap := by
  have solve (ω) (retained : ω ∉ lost) (clean : ω ∉ harmful) : rep (out ω) ≤ S.inf' ne rep+(ε+ζ) := by
    have transfer := operational_pseudometric_transfer S ne rep (selected ω) (member ω) (solver ω)
    linarith [separation ω retained clean]
  obtain ⟨safe,live,risk⟩ := epoch_cost_and_risk run μ S ne realCost rep out lost harmful uncovered
    risks member cover solve
  refine ⟨fun _ issued => quoted_publication_sound quote frozen current reads writes result interface _ issued,
    safe, live, ?_, risk,
    representation_gap_nonneg S ne realCost full inc bounded, by ring⟩
  intro ω good
  simp only [Set.mem_union,not_or] at good
  exact approximate_operational_cover_transfer S ne realCost rep (member ω) (cover ω good.2)
    (solve ω good.1.1 good.1.2)

end Closure

theorem integer_register_elimination {H T : Type*} [Fintype H] [Nonempty H] (rounds : Finset T)
    (pred : H → T → Bool) (feedback : T → Bool) {a τ : ℚ} (ha : 1 < a) (hτ : 1 < τ) :
    ∃ d : ℕ, ∀ h, (∃ g, τ ≤ ∏ i ∈ rounds, pairBet a (pred g i) (pred h i) (feedback i)) ↔
      (d : ℤ) ≤ Finset.univ.sup' Finset.univ_nonempty (fun g => ∑ i ∈ rounds, hit (pred g i) (feedback i)) -
        ∑ i ∈ rounds, hit (pred h i) (feedback i) := by
  classical
  obtain ⟨d,test,_⟩ := integer_score_threshold ha hτ
  refine ⟨d,fun h => ?_⟩
  simp_rw [pair_bet_equals_score_difference rounds (zero_lt_one.trans ha),test]
  let score := fun g => ∑ i ∈ rounds, hit (pred g i) (feedback i)
  constructor
  · rintro ⟨g,hr⟩
    exact hr.trans (sub_le_sub_right (Finset.le_sup' score (Finset.mem_univ g)) _)
  · intro hr
    obtain ⟨g,_,maxEq⟩ := Finset.exists_mem_eq_sup' Finset.univ_nonempty score
    change (d : ℤ) ≤ Finset.univ.sup' Finset.univ_nonempty score - score h at hr
    rw [maxEq] at hr
    exact ⟨g, hr⟩

theorem fixed_sample_power_certificate {η p₀ δs δp : ℝ} {k : ℕ} (P : Fin k → ProbeLaw η)
    (hp : 0 < η) (hlt : η < 1/2) (hk : 0 < k) (hds : 0 < δs) (hdp : 0 < δp)
    (hpos : 0 < p₀) (coverage : ∀ j h, p₀ ≤ (P j).conflict h) (n : ℕ)
    (quote : (Real.log k+(1/2)*Real.log ((k : ℝ)/δs)+Real.log (1/δp))/
      (-Real.log (1-p₀*(1-affinity η))) ≤ n) :
    let τ := (k : ℝ)/δs
    ∑ j, historyExpectation (P j).weight (fun s => if 1 < Real.sqrt τ*inverseRootWealth η s then 1 else 0) n [] ≤ δp := by
  let j : Fin k := ⟨0,hk⟩
  let γ := p₀*(1-affinity η)
  have gpos := (inverse_sqrt_probe_contraction (P j) hp hlt hpos (coverage j) n).1
  have ple := (coverage j []).trans ((P j).conflict_mem []).2
  have rho : 0 < affinity η := by
    unfold affinity
    have := mul_pos hp (show 0 < 1-η by linarith)
    positivity
  have glt : γ < 1 := by dsimp [γ]; nlinarith only [ple, mul_pos hpos rho]
  have kpos : (0 : ℝ) < k := by exact_mod_cast hk
  have power := logarithmic_probe_budget kpos (div_pos kpos hds) hdp gpos glt n quote
  refine (Finset.sum_le_sum (fun j _ => history_markov_elimination (τ := (k : ℝ)/δs)
    (P j) hp hlt hpos (coverage j) n)).trans ?_
  simpa only [Finset.sum_const, Finset.card_univ, Fintype.card_fin, nsmul_eq_mul, Nat.cast_ofNat, mul_assoc] using power

theorem noiseless_family_power {k : ℕ} (P : Fin k → ProbeLaw 0) {p₀ : ℝ}
    (coverage : ∀ j h, p₀ ≤ (P j).conflict h) (n : ℕ) :
    ∑ j, historyExpectation (P j).weight (fun h => if h.any Prod.fst then 0 else 1) n [] ≤
      (k : ℝ)*(1-p₀)^n := by
  simpa using Finset.sum_le_sum (s := Finset.univ) fun j _ => noiseless_probe_survival (P j) (coverage j) n

section ObservationQuotient

variable {H A Y R : Type*} [Fintype Y] [Fintype R]

open scoped Classical in
/-- The quotient is the image of the observation kernel. Its accepted set is
the intersection over the entire fibre, so a certified answer acts uniformly
on all observationally equivalent hypotheses. -/
noncomputable def quotientExperiment (P : H → A → Y → ℝ) (c : A → ℝ) (good : H → Finset R)
    (pos : ∀ h a y, 0 < P h a y) (mass : ∀ h a, ∑ y, P h a y = 1) (cost : ∀ a, 0 < c a)
    (common : ∀ k : Set.range P, ∃ r, ∀ h, P h = k.val → r ∈ good h)
    (noGlobal : ∀ r, ∃ h, r ∉ good h) : Experiment (Set.range P) A Y R where
  prob k := k.val
  positive k a y := by obtain ⟨h,eq⟩ := k.property; rw [← eq]; exact pos h _ _
  mass k a := by obtain ⟨h,eq⟩ := k.property; rw [← eq]; exact mass h a
  cost := c
  cost_pos := cost
  good k := Finset.univ.filter (fun r => ∀ h, P h = k.val → r ∈ good h)
  good_ne k := by obtain ⟨r,hr⟩ := common k; exact ⟨r, Finset.mem_filter.mpr ⟨Finset.mem_univ _,hr⟩⟩
  rejects r := by
    obtain ⟨h,hr⟩ := noGlobal r
    exact ⟨⟨P h,h,rfl⟩,fun mem => hr ((Finset.mem_filter.mp mem).2 h rfl)⟩
  separates k l ne := by
    by_contra! equal
    exact ne (Subtype.ext (funext fun a => funext fun y => equal a y))

theorem quotient_reliable_actions [Fintype H] [Nonempty H] [Fintype A] [Nonempty A]
    (P : H → A → Y → ℝ) (c : A → ℝ) (good : H → Finset R)
    (pos : ∀ h a y, 0 < P h a y) (mass : ∀ h a, ∑ y, P h a y = 1) (cost : ∀ a, 0 < c a)
    (common : ∀ k : Set.range P, ∃ r, ∀ h, P h = k.val → r ∈ good h)
    (noGlobal : ∀ r, ∃ h, r ∉ good h) {δ : ℝ} (hp : 0 < δ) (h1 : δ ≤ 1) :
    let D := quotientExperiment P c good pos mass cost common noGlobal
    ∃ π : DecisionRule A Y R, ∀ h, 1-δ ≤ ∑ r ∈ good h, outputProb D π ⟨P h,h,rfl⟩ r := by
  classical
  let D := quotientExperiment P c good pos mass cost common noGlobal
  let initial := Classical.arbitrary H
  let k : Set.range P := ⟨P initial,initial,rfl⟩
  let : Fintype (Set.range P) := Fintype.ofFinite _
  have : Nontrivial (Set.range P) := by
    obtain ⟨r,hr⟩ := common k
    obtain ⟨g,hg⟩ := noGlobal r
    refine ⟨⟨k,⟨P g,g,rfl⟩,fun eq => hg (hr g (congrArg Subtype.val eq).symm)⟩⟩
  let π := stopRule D (logBarrier (Set.range P) δ)
  refine ⟨π,fun h => (stop_rule_delta_correct D hp h1 ⟨P h,h,rfl⟩).trans ?_⟩
  apply Finset.sum_le_sum_of_subset_of_nonneg
  · intro r hr
    simp only [D, quotientExperiment, Finset.mem_filter, Finset.mem_univ, true_and] at hr
    exact hr h rfl
  · exact fun r _ _ => tsum_nonneg (terminal_mass_nonneg D π ⟨P h,h,rfl⟩ r)

end ObservationQuotient

theorem c88_physical_limit (h : Fin 3) :
    Filter.Tendsto (fun δ => stoppingCostMean c88Experiment h δ / Real.log (1/δ))
      (nhdsWithin 0 (Set.Ioi 0)) (nhds (1/gammaStar c88Experiment h)) :=
  finite_probe_multianswer_cost_optimal c88Experiment h

theorem operational_distance_laws {R : Type*} (S : Finset R) (ne : S.Nonempty) (f g h : R → ℝ) :
    operationalDistance S ne f f = 0 ∧
    0 ≤ operationalDistance S ne f g ∧
    operationalDistance S ne f g = operationalDistance S ne g f ∧
    operationalDistance S ne f h ≤ operationalDistance S ne f g + operationalDistance S ne g h := by
  have pos (a b : R → ℝ) : 0 ≤ operationalDistance S ne a b :=
    (abs_nonneg _).trans (Finset.le_sup' (fun r => |a r-b r|) ne.choose_spec)
  refine ⟨le_antisymm (Finset.sup'_le ne _ (fun r _ => by simp)) (pos f f),pos f g,?_,?_⟩
  · unfold operationalDistance
    simp_rw [abs_sub_comm (f _) (g _)]
  · refine Finset.sup'_le ne _ fun r hr => ?_
    exact (abs_sub_le (f r) (g r) (h r)).trans (add_le_add
      (Finset.le_sup' (fun i => |f i-g i|) hr) (Finset.le_sup' (fun i => |g i-h i|) hr))

section EpochUnion

open MeasureTheory
open scoped ENNReal

/-- Countably many candidate births consume the budget once. The probability
measure is arbitrary and the epoch events may have any dependence. -/
theorem countable_epoch_failure_union {Ω J : Type*} [MeasurableSpace Ω] [Fintype J]
    (μ : Measure Ω) [IsProbabilityMeasure μ] (F : ℕ → J → Set Ω) (length : ℕ → J → ℕ)
    {δ : ℝ} (hδ : 0 ≤ δ) (kraft : ∀ t, ∑ j, (1 : ℝ)/2^length t j ≤ 1)
    (risk : ∀ t j, μ.real (F t j) ≤ δ*umEpochWeight t*(1/2^length t j)) :
    μ.real (⋃ t, ⋃ j, F t j) ≤ δ := by
  let f := fun t => μ.real (⋃ j, F t j)
  have hn (t) : 0 ≤ f t := measureReal_nonneg
  have bounds (S : Finset ℕ) : ∑ t ∈ S, f t ≤ δ := by
    let T := S.sup id
    have sub : S ⊆ Finset.range (T+1) := fun t ht => Finset.mem_range.mpr
      (Nat.lt_succ_of_le (Finset.le_sup (f := id) ht))
    exact (Finset.sum_le_sum_of_subset_of_nonneg sub (fun t _ _ => hn t)).trans
      ((Finset.sum_le_sum (s := Finset.range (T+1)) fun t _ => measureReal_iUnion_fintype_le (μ := μ) (F t)).trans
      (um_epoch_kraft_risk_allocation length (fun t j => μ.real (F t j)) hδ kraft risk T))
  have enn : ∑' t, μ (⋃ j, F t j) ≤ ENNReal.ofReal δ := by
    rw [tsum_eq_iSup_sum]
    apply iSup_le
    intro S
    calc
      _ = ∑ t ∈ S, ENNReal.ofReal (f t) := Finset.sum_congr rfl fun t _ =>
        (ofReal_measureReal (measure_ne_top μ (⋃ j, F t j))).symm
      _ = _ := (ENNReal.ofReal_sum_of_nonneg fun t _ => hn t).symm
      _ ≤ _ := ENNReal.ofReal_le_ofReal (bounds S)
  have total := (measure_iUnion_le (μ := μ) (fun t => ⋃ j, F t j)).trans enn
  simpa [Measure.real, ENNReal.toReal_ofReal hδ] using ENNReal.toReal_mono ENNReal.ofReal_ne_top total

end EpochUnion

def probeJournal {A : Type*} {p : ℕ} (cost : A → Resource p) (hn : ∀ a i, 0 ≤ cost a i)
    (batch : List A) (j : ℕ) : List (Charge p) :=
  (List.replicate j batch).flatten.map fun a => ⟨.probe,cost a,hn a⟩

theorem probe_journal_quote {A : Type*} {p : ℕ} (cost : A → Resource p)
    (hn : ∀ a i, 0 ≤ cost a i) (batch : List A) (j : ℕ) (i : Fin p) :
    let journal := probeJournal cost hn batch j
    journal.length = j*batch.length ∧
    spent journal i = (j : ℚ)*(batch.map (fun a => cost a i)).sum ∧
    ∀ o, o ≠ Owner.probe → ownerSpent journal o i = 0 := by
  classical
  induction j with
  | zero => simp [probeJournal,spent,ownerSpent]
  | succ j ih =>
    obtain ⟨_,h₂,_⟩ := ih
    simp only [probeJournal,List.replicate_succ,List.flatten_cons,List.map_append,List.length_append,List.length_map]
    refine ⟨by simp [Nat.succ_mul,Nat.add_comm],?_,?_⟩
    · simp [spent,probeJournal,List.map_map,Function.comp_def] at h₂ ⊢
      ring
    · intro o ho
      simp [ownerSpent,List.map_map,Function.comp_def,Ne.symm ho]

end AlayaFormal.JointExecution.OperationalProbe
