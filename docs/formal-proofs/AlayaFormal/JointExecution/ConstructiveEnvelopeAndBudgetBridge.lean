module

public import Mathlib
public import AlayaFormal.JointExecution.OperationalProbeAndEpochClosure

@[expose] public section

namespace AlayaFormal.JointExecution.ConstructiveBridge

open Finset MeasureTheory ProbabilityTheory
open scoped BigOperators ENNReal NNReal

/-! ## A budget clock and the risk of its reserved fallback

The price of probe number `t` is quoted before choosing that probe. This timing
assumption is necessary for the budget clock to be a stopping time. -/

section Budget

variable {Ω : Type*}

def cumulativeCost (c : ℕ → Ω → ℝ) (n : ℕ) (ω : Ω) : ℝ :=
  ∑ t ∈ range n, c t ω

theorem cumulative_mono {c : ℕ → Ω → ℝ} (hc : ∀ t ω, 0 ≤ c t ω) (ω : Ω) :
    Monotone (fun n => cumulativeCost c n ω) := by
  apply monotone_nat_of_le_succ
  intro n
  simp [cumulativeCost, sum_range_succ, hc]

theorem cumulative_floor {c : ℕ → Ω → ℝ} {a : ℝ} (hc : ∀ t ω, a ≤ c t ω)
    (n : ℕ) (ω : Ω) : (n : ℝ) * a ≤ cumulativeCost c n ω := by
  simpa [cumulativeCost] using
    (sum_le_sum (s := range n) (f := fun _ => a) (g := fun t => c t ω) (fun t _ => hc t ω))

/-- Search only up to the physically affordable number of probes. -/
noncomputable def budgetClock (c : ℕ → Ω → ℝ) (a B : ℝ) (ω : Ω) : ℕ := by
  classical
  exact Nat.findGreatest (fun n => cumulativeCost c n ω ≤ B) ⌊B / a⌋₊

noncomputable def truncatedStoppingTime (τ : Ω → ℕ) (c : ℕ → Ω → ℝ) (a B : ℝ)
    (ω : Ω) : ℕ := min (τ ω) (budgetClock c a B ω)

theorem budgetClock_spec {c : ℕ → Ω → ℝ} {a B : ℝ} (ha : 0 < a) (hB : 0 ≤ B)
    (hc : ∀ t ω, a ≤ c t ω) (ω : Ω) (n : ℕ) :
    n ≤ budgetClock c a B ω ↔ cumulativeCost c n ω ≤ B := by
  classical
  have hmono := cumulative_mono (fun t w => ha.le.trans (hc t w)) ω
  have hz : cumulativeCost c 0 ω ≤ B := by simpa [cumulativeCost] using hB
  constructor
  · intro h
    apply (hmono h).trans
    exact Nat.findGreatest_spec (P := fun n => cumulativeCost c n ω ≤ B) (Nat.zero_le _) hz
  · intro h
    have hcap : n ≤ ⌊B / a⌋₊ := Nat.le_floor ((le_div_iff₀ ha).2
      ((cumulative_floor hc n ω).trans h))
    exact Nat.le_findGreatest hcap h

theorem truncated_policy_pathwise_hard_budget_safe {c : ℕ → Ω → ℝ} {a B : ℝ}
    (ha : 0 < a) (hB : 0 ≤ B) (hc : ∀ t ω, a ≤ c t ω) (τ : Ω → ℕ) (ω : Ω) :
    cumulativeCost c (truncatedStoppingTime τ c a B ω) ω ≤ B :=
  (budgetClock_spec ha hB hc ω _).1 (min_le_right _ _)

theorem clock_exhausted_iff {c : ℕ → Ω → ℝ} {a B : ℝ} (ha : 0 < a) (hB : 0 ≤ B)
    (hc : ∀ t ω, a ≤ c t ω) (ω : Ω) (n : ℕ) :
    budgetClock c a B ω < n ↔ B < cumulativeCost c n ω := by
  simpa only [not_le] using not_congr (budgetClock_spec ha hB hc ω n)

def admittedPrefix (quoteOK : ℕ → Bool) : ℕ → ℕ
  | 0 => 0
  | n+1 =>
    let previous := admittedPrefix quoteOK n
    if previous=n then (if quoteOK n then n+1 else previous) else previous

/-- The Boolean controller reads a new quote only after every preceding quote
was admitted. At any horizon it agrees with the mathematical last affordable step. -/
theorem online_quote_controller {c : ℕ → Ω → ℝ} {a B : ℝ} (ha : 0 < a) (hB : 0 ≤ B)
    (hc : ∀ t ω, a ≤ c t ω) (ω : Ω) (quoteOK : ℕ → Bool)
    (quotes : ∀ n, quoteOK n = true ↔ cumulativeCost c n ω + c n ω ≤ B) (n : ℕ) :
    admittedPrefix quoteOK n = min n (budgetClock c a B ω) := by
  induction n with
  | zero => simp [admittedPrefix]
  | succ n ih =>
    have next : quoteOK n = true ↔ n+1 ≤ budgetClock c a B ω := by
      rw [quotes,budgetClock_spec ha hB hc]
      simp [cumulativeCost,sum_range_succ]
    simp only [admittedPrefix,ih]
    by_cases affordable : n+1 ≤ budgetClock c a B ω
    · have hn : n ≤ budgetClock c a B ω := by omega
      simp [min_eq_left hn, min_eq_left affordable, next.mpr affordable]
    · have stop : quoteOK n=false := by cases e : quoteOK n <;> simp_all
      have hn : budgetClock c a B ω ≤ n := by omega
      simp [min_eq_right hn, min_eq_right (hn.trans (Nat.le_succ n)), stop]

variable [mΩ : MeasurableSpace Ω]

/-- With quotes observable at time `n`, the decision to stop by `n` is observable there. -/
theorem truncated_clock_adapted (ℱ : Filtration ℕ mΩ) {τ : Ω → ℕ} {c : ℕ → Ω → ℝ}
    {a B : ℝ} (ha : 0 < a) (hB : 0 ≤ B) (hc : ∀ t ω, a ≤ c t ω)
    (hτ : ∀ n, MeasurableSet[ℱ n] {ω | τ ω ≤ n})
    (quotes : ∀ n, Measurable[ℱ n] (cumulativeCost c (n+1))) (n : ℕ) :
    MeasurableSet[ℱ n] {ω | truncatedStoppingTime τ c a B ω ≤ n} := by
  have he : {ω | truncatedStoppingTime τ c a B ω ≤ n} =
      {ω | τ ω ≤ n} ∪ {ω | B < cumulativeCost c (n+1) ω} := by
    ext ω
    simp only [Set.mem_ofPred_eq, Set.mem_union, truncatedStoppingTime, min_le_iff]
    rw [← clock_exhausted_iff ha hB hc]
    omega
  rw [he]
  exact (hτ n).union (measurableSet_lt measurable_const (quotes n))

variable (μ : Measure Ω) [IsProbabilityMeasure μ]

omit mΩ in
theorem clock_horizon_inclusion {c : ℕ → Ω → ℝ} {a b B : ℝ} (ha : 0 < a)
    (hb : 0 ≤ b) (hB : 0 ≤ B) (hc : ∀ t ω, a ≤ c t ω) (τ : Ω → ℕ) (n : ℕ) :
    {ω | budgetClock c a B ω < τ ω} ⊆
      {ω | n < τ ω} ∪ {ω | B - b < cumulativeCost c n ω} := by
  intro ω h
  change budgetClock c a B ω < τ ω at h
  by_cases hn : n < τ ω
  · exact Or.inl hn
  · have ht := (clock_exhausted_iff ha hB hc ω _).1 h
    have hm := cumulative_mono (fun t w => ha.le.trans (hc t w)) ω (le_of_not_gt hn)
    exact Or.inr (by dsimp; linarith)

theorem clock_horizon_probability {c : ℕ → Ω → ℝ} {a b B : ℝ} (ha : 0 < a)
    (hb : 0 ≤ b) (hB : 0 ≤ B) (hc : ∀ t ω, a ≤ c t ω) (τ : Ω → ℕ) (n : ℕ) :
    μ.real {ω | budgetClock c a B ω < τ ω} ≤
      μ.real {ω | n < τ ω} + μ.real {ω | B - b < cumulativeCost c n ω} :=
  (measureReal_mono (clock_horizon_inclusion ha hb hB hc τ n)).trans
    (measureReal_union_le _ _)

theorem budget_exhaustion_markov {c : ℕ → Ω → ℝ} {a b B : ℝ} (ha : 0 < a)
    (hb : 0 ≤ b) (hB : b < B) (hc : ∀ t ω, a ≤ c t ω) (τ : Ω → ℕ)
    (hi : Integrable (fun ω => cumulativeCost c (τ ω) ω) μ) :
    μ.real {ω | budgetClock c a B ω < τ ω} ≤
      (∫ ω, cumulativeCost c (τ ω) ω ∂μ) / (B - b) := by
  have incl : {ω | budgetClock c a B ω < τ ω} ⊆
      {ω | B-b ≤ cumulativeCost c (τ ω) ω} := by
    intro ω h
    have he := (clock_exhausted_iff ha (hb.trans hB.le) hc ω _).1 h
    change B-b ≤ _
    linarith
  apply (measureReal_mono incl).trans
  apply (le_div_iff₀ (sub_pos.mpr hB)).2
  rw [mul_comm]
  apply mul_meas_ge_le_integral_of_nonneg _ hi
  exact Filter.Eventually.of_forall fun ω => sum_nonneg (fun t _ => ha.le.trans (hc t ω))

/-- Actual expected excess loss, with the two exceptional events charged separately. -/
theorem hard_budget_truncated_risk_decomposition {c : ℕ → Ω → ℝ} {a B : ℝ}
    (τ : Ω → ℕ) (loss : Ω → ℝ) (bad : Set Ω) {ε ζ M δ fb : ℝ}
    (hbase : 0 ≤ ε + ζ) (hM : 0 ≤ M)
    (hmeas : MeasurableSet bad) (hprob : μ.real bad ≤ δ)
    (hex : MeasurableSet {ω | budgetClock c a B ω < τ ω}) (hi : Integrable loss μ)
    (good : ∀ ω, τ ω ≤ budgetClock c a B ω → ω ∉ bad → loss ω ≤ ε + ζ)
    (err : ∀ ω, τ ω ≤ budgetClock c a B ω → ω ∈ bad → loss ω ≤ M)
    (fallback : ∀ ω, budgetClock c a B ω < τ ω → loss ω ≤ fb) :
    (∫ ω, loss ω ∂μ) ≤ ε + ζ + M * δ + fb * μ.real {ω | budgetClock c a B ω < τ ω} := by
  let ex := {ω | budgetClock c a B ω < τ ω}
  have i₁ := (integrable_const (μ := μ) M).indicator hmeas
  have i₂ := (integrable_const (μ := μ) fb).indicator hex
  have bound : ∀ ω, loss ω ≤ ε+ζ + bad.indicator (fun _ => M) ω +
      ex.indicator (fun _ => fb) ω := by
    intro ω
    by_cases e : ω ∈ ex <;> by_cases d : ω ∈ bad
    · simpa [e, d] using (show loss ω ≤ ε+ζ+M+fb by linarith [fallback ω e])
    · simpa [e, d] using (show loss ω ≤ ε+ζ+fb by linarith [fallback ω e])
    · have ok : τ ω ≤ budgetClock c a B ω := le_of_not_gt e
      simpa [e, d] using (show loss ω ≤ ε+ζ+M by linarith [err ω ok d])
    · exact (good ω (le_of_not_gt e) d).trans_eq (by simp [e,d])
  have h := integral_mono hi (((integrable_const (μ := μ) (ε+ζ)).add i₁).add i₂) bound
  rw [integral_add' ((integrable_const (μ := μ) (ε+ζ)).add i₁) i₂,
    integral_add' (integrable_const (μ := μ) (ε+ζ)) i₁] at h
  simp [integral_indicator hmeas, integral_indicator hex] at h
  nlinarith [mul_le_mul_of_nonneg_left hprob hM]

end Budget

/-! ## The finite information converse -/

noncomputable def informationUpper (g gmin m L a B : ℝ) : ℝ :=
  g * B + (g / gmin) * (Real.log (m+1) + 2*L*Real.sqrt (m*B/a))

theorem hard_budget_completion_rate_converse {δ g gmin m L a B C : ℝ}
    (hd : 0 < δ) (hd' : δ < 1) (hg : 0 < g) (hgmin : 0 < gmin)
    (hm : 0 ≤ m) (hL : 0 ≤ L) (ha : 0 < a) (budget : C ≤ B)
    (information : (1-δ)*Real.log (1/δ)/g - Real.log (m+1)/gmin -
      (2*L/gmin)*Real.sqrt (m*C/a) ≤ C) :
    (1-δ)*Real.log (1/δ) ≤ informationUpper g gmin m L a B ∧
      Real.exp (-(informationUpper g gmin m L a B) / (1-δ)) ≤ δ := by
  have h : (1-δ)*Real.log (1/δ) ≤ informationUpper g gmin m L a B := by
    have lhs : (1-δ)*Real.log (1/δ)/g ≤
        C + Real.log (m+1)/gmin + (2*L/gmin)*Real.sqrt (m*C/a) := by linarith
    have expected : (1-δ)*Real.log (1/δ) ≤ informationUpper g gmin m L a C := by
      apply ((div_le_iff₀ hg).1 lhs).trans_eq
      unfold informationUpper
      ring
    apply expected.trans
    unfold informationUpper
    gcongr
  refine ⟨h, ?_⟩
  apply (Real.exp_le_exp.mpr _).trans_eq (Real.exp_log hd)
  apply (div_le_iff₀ (sub_pos.mpr hd')).2
  rw [one_div, Real.log_inv] at h
  linarith

section CappedProbe

open OperationalProbe

variable {H A Y R : Type*} [Fintype A] [Fintype Y] [Fintype R]

/-- Before sampling, check every action in the proposed distribution's support.
If it cannot all be funded, terminate at this transcript with the reserved answer. -/
noncomputable def cappedDecisionRule (price : A → ℝ) (B : ℝ) (base : DecisionRule A Y R)
    (fallback : R) : DecisionRule A Y R := by
  classical
  let fits (s : Transcript A Y) := ∀ a, base.act s a ≠ 0 → pathCost price s + price a ≤ B
  exact {
    act := fun s a => if fits s then base.act s a else 0
    finish := fun s r => if fits s then base.finish s r else if r = fallback then 1 else 0
    act_nonneg := fun s a => by split <;> simp [base.act_nonneg]
    finish_nonneg := fun s r => by split <;> first | exact base.finish_nonneg _ _ | positivity
    normalized := fun s => by by_cases e : fits s <;> simp [e,base.normalized] }

omit [Fintype Y] in
private theorem capped_action_fits (price : A → ℝ) (B : ℝ) (base : DecisionRule A Y R)
    (fallback : R) (s : Transcript A Y) (a : A)
    (used : (cappedDecisionRule price B base fallback).act s a ≠ 0) :
    pathCost price s + price a ≤ B := by
  classical
  unfold cappedDecisionRule at used
  dsimp only at used
  split at used
  next ok => exact ok a used
  next => contradiction

/-- The physical charge at every reached action spends from the same remaining
path budget. Summing this flow covers unfinished prefixes as well as terminal paths. -/
private theorem capped_charge_bound (D : Experiment H A Y R) (B : ℝ) (hB : 0 ≤ B)
    (base : DecisionRule A Y R) (fallback : R) (h : H) :
    let π := cappedDecisionRule D.cost B base fallback
    Summable (physicalCharge D π h D.cost) ∧ ∑' s, physicalCharge D π h D.cost s ≤ B := by
  classical
  let π := cappedDecisionRule D.cost B base fallback
  let rem (s : Transcript A Y) := max (B - pathCost D.cost s) 0
  let W := reachMass D π h
  have step (s : Transcript A Y) (a : A) :
      π.act s a * D.cost a + π.act s a * (∑ y, D.prob h a y * rem ((a,y)::s)) ≤
      π.act s a * rem s := by
    by_cases used : π.act s a = 0
    · simp [used]
    · have fits := capped_action_fits D.cost B base fallback s a used
      have rest (y : Y) : rem ((a,y)::s) = B - pathCost D.cost s - D.cost a := by
        change max (B - (D.cost a + pathCost D.cost s)) 0 = _
        rw [max_eq_left (by linarith)]
        ring
      simp only [rest, ← Finset.sum_mul, D.mass, one_mul]
      unfold rem
      rw [max_eq_left (by linarith [D.cost_pos a])]
      exact le_of_eq (by ring)
  have flow (s : Transcript A Y) :
      physicalCharge D π h D.cost s + ∑ x : A × Y, W (x::s) * rem (x::s) ≤ W s * rem s + 0 := by
    have next : ∑ x : A × Y, W (x::s) * rem (x::s) =
        W s * ∑ a, π.act s a * ∑ y, D.prob h a y * rem ((a,y)::s) := by
      simp only [W,reach_next,sampleLaw,Fintype.sum_prod_type,Finset.mul_sum]
      exact Finset.sum_congr rfl fun a _ => Finset.sum_congr rfl fun y _ => by ring
    have act : ∑ a, π.act s a ≤ 1 := by
      linarith [π.normalized s, Finset.sum_nonneg (s := Finset.univ) (fun r _ => π.finish_nonneg s r)]
    rw [next,add_zero]
    change W s * _ + W s * _ ≤ _
    rw [← mul_add, ← Finset.sum_add_distrib]
    apply mul_le_mul_of_nonneg_left _ (reach_nonneg _ _ _ _)
    exact (Finset.sum_le_sum (fun a _ => step s a)).trans
      (by rw [← Finset.sum_mul]; exact mul_le_of_le_one_left (le_max_right _ _) act)
  have hn (s) : 0 ≤ physicalCharge D π h D.cost s :=
    mul_nonneg (reach_nonneg _ _ _ _) (Finset.sum_nonneg fun a _ =>
      mul_nonneg (π.act_nonneg _ _) (D.cost_pos _).le)
  have budget := finite_history_potential (fun s => W s * rem s) _ (fun _ => 0)
    (fun s => mul_nonneg (reach_nonneg _ _ _ _) (le_max_right _ _)) hn (fun _ => le_rfl) flow summable_zero
  simpa [W,rem,pathCost,reachMass,reachFactor,likelihood,kernelLikelihood,max_eq_left hB,π] using budget

/-- L3 on the capped rule itself. The mass of correct issued answers is at least
`1-δ` under every hypothesis, so the complement charges wrong answers and
noncompletion together. With a positive probe floor the capped rule issues an
answer almost surely, including its fallback, so this is its wrong-answer risk. -/
theorem capped_decision_rule_l3_budget_converse [Fintype H] [Nonempty A]
    (D : Experiment H A Y R) (base : DecisionRule A Y R) (fallback : R) (h : H)
    {B δ L cmin : ℝ} (hB : 0 ≤ B) (hd : 0 < δ) (hd' : δ < 1) (hL : 0 ≤ L)
    (bound : ∀ g a y, |Real.log (D.prob h a y / D.prob g a y)| ≤ L)
    (hc : 0 < cmin) (floor : ∀ a, cmin ≤ D.cost a)
    (correct : ∀ g, 1-δ ≤ ∑ r ∈ D.good g, outputProb D (cappedDecisionRule D.cost B base fallback) g r) :
    let π := cappedDecisionRule D.cost B base fallback
    let upper := informationUpper (gammaStar D h) (gammaMin D h) (D.good h).card L cmin B
    (∀ s r, terminalMass D π h r s ≠ 0 → pathCost D.cost s ≤ B) ∧
    (∑' s, (∑ r, terminalMass D π h r s) * pathCost D.cost s) ≤ B ∧
    (∑' s, physicalCharge D π h D.cost s) ≤ B ∧
    (∀ g, ∑ r, outputProb D π g r = 1) ∧
    (1-δ)*Real.log (1/δ) ≤ upper ∧ Real.exp (-upper/(1-δ)) ≤ δ := by
  let π := cappedDecisionRule D.cost B base fallback
  obtain ⟨finite,budget⟩ := capped_charge_bound D B hB base fallback h
  have l3 := OperationalProbe.finite_probe_multianswer_cost_lower D π h hd hd' hL bound hc floor correct finite
  have rates := answer_rate_attained_positive D h (D.good_ne h).choose_spec
  have gmin : 0 < gammaMin D h := (Finset.lt_inf'_iff (D.good_ne h)).2
    (fun r hr => (answer_rate_attained_positive D h hr).2.1)
  refine ⟨?_, (terminal_cost_bound D π h D.cost (fun a => (D.cost_pos a).le) finite).2.trans budget,
    budget, fun g => finite_time_issues_answer D π g (time_le_cost D π g hc floor
      (capped_charge_bound D B hB base fallback g).1).1,
    hard_budget_completion_rate_converse hd hd' rates.2.2 gmin (Nat.cast_nonneg _) hL hc budget l3⟩
  intro s r issued
  cases s with
  | nil => simpa [pathCost] using hB
  | cons x s =>
    have used : π.act s x.1 ≠ 0 := by
      intro zero
      exact issued (by change (π.act s x.1 * _) * _ * _ = 0; simp [zero])
    change D.cost x.1 + pathCost D.cost s ≤ B
    rw [add_comm]
    exact capped_action_fits _ _ base fallback _ _ used

end CappedProbe

/-- Truncating the root at zero also covers targets below the additive overhead. -/
theorem minimum_hard_budget_threshold {g q s B : ℝ} (hg : 0 < g) (hq : 0 ≤ q)
    (hB : 0 ≤ B) (info : s ≤ g*B + 2*q*Real.sqrt B) :
    (max 0 ((Real.sqrt (q^2 + g*s) - q) / g))^2 ≤ B := by
  have hr := Real.sq_sqrt hB
  have hsq : q^2 + g*s ≤ (g*Real.sqrt B + q)^2 := by
    nlinarith [mul_le_mul_of_nonneg_left info hg.le,
      congrArg (fun x : ℝ => g^2*x) hr]
  have hpos : 0 ≤ g*Real.sqrt B + q := by positivity
  have hs := Real.sqrt_le_sqrt hsq
  rw [Real.sqrt_sq hpos] at hs
  have hroot : max 0 ((Real.sqrt (q^2+g*s)-q)/g) ≤ Real.sqrt B := by
    apply max_le (Real.sqrt_nonneg _)
    apply (div_le_iff₀ hg).2
    linarith
  calc
    _ ≤ (Real.sqrt B)^2 := pow_le_pow_left₀ (le_max_left _ _) hroot _
    _ = _ := hr

/-! ## Unconditional concentration with a drift estimate valid only on a good event -/

section Concentration

variable {Ω : Type*} [mΩ : MeasurableSpace Ω] [StandardBorelSpace Ω]
variable {μ : Measure Ω} [IsProbabilityMeasure μ]

/-- Apply the bounded centered Hoeffding lemma under each conditional law. -/
theorem bounded_conditional_increment (ℱ : Filtration ℕ mΩ) (j : ℕ)
    {Y : Ω → ℝ} {s : ℝ≥0} (hY : Measurable Y)
    (hb : ∀ ω, Y ω ∈ Set.Icc (-(s : ℝ)) s)
    (center : ∀ᵐ ω ∂μ.trim (ℱ.le j), (∫ u, Y u ∂condExpKernel μ (ℱ j) ω) = 0) :
    HasCondSubgaussianMGF (ℱ j) (ℱ.le j) Y (s^2) μ := by
  have hparam : (‖(s : ℝ) - -(s : ℝ)‖₊ / 2)^2 = s^2 := by
    congr 1
    ext
    simp [sub_neg_eq_add, ← two_mul]
  constructor
  · intro t
    rw [condExpKernel_comp_trim]
    exact integrable_exp_mul_of_mem_Icc hY.aemeasurable (.of_forall hb)
  · filter_upwards [center] with ω hω
    have h := hasSubgaussianMGF_of_mem_Icc_of_integral_eq_zero
      (μ := condExpKernel μ (ℱ j) ω) hY.aemeasurable (.of_forall hb) hω
    rw [hparam] at h
    exact h.mgf_le

/-- Iterated conditional moment bounds use the original law throughout, including
histories outside the event on which the predictable drift estimate holds. -/
theorem centered_prefix_subgaussian (ℱ : Filtration ℕ mΩ) (Y : ℕ → Ω → ℝ) (s : ℝ≥0)
    (adapt : ∀ t, Measurable[ℱ (t+1)] (Y t))
    (hb : ∀ t ω, Y t ω ∈ Set.Icc (-(s : ℝ)) s)
    (center : ∀ t, ∀ᵐ ω ∂μ.trim (ℱ.le t), (∫ u, Y t u ∂condExpKernel μ (ℱ t) ω) = 0)
    (n : ℕ) : HasSubgaussianMGF (cumulativeCost Y n) (n*s^2) μ := by
  induction n with
  | zero =>
    have hz : cumulativeCost Y 0 = fun _ => 0 := by funext; simp [cumulativeCost]
    rw [hz]; simp
  | succ n ih =>
    have hprefix : Measurable[ℱ n] (cumulativeCost Y n) :=
      Finset.measurable_fun_sum _ fun t ht =>
        (adapt t).mono (ℱ.mono (mem_range.mp ht)) le_rfl
    have hstep := bounded_conditional_increment (μ := μ) ℱ n
      ((adapt n).mono (ℱ.le _) le_rfl) (hb n) (center n)
    have h := HasSubgaussianMGF.add_of_hasCondSubgaussianMGF (ℱ.le n)
      (ih.trim (ℱ.le n) hprefix) hstep
    have he : cumulativeCost Y (n+1) = cumulativeCost Y n + Y n := by
      funext ω; simp [cumulativeCost, sum_range_succ]
    simpa [he, Nat.cast_succ, add_mul] using h

theorem hard_budget_exponential_tail_bound (ℱ : Filtration ℕ mΩ) (c drift : ℕ → Ω → ℝ)
    (s : ℝ≥0) {B b a avg D α : ℝ} (width : (s : ℝ) = b-a) (n : ℕ) (E : Set Ω)
    (adapt : ∀ t, Measurable[ℱ (t+1)] (fun ω => c t ω - drift t ω))
    (hb : ∀ t ω, |c t ω - drift t ω| ≤ s)
    (center : ∀ t, ∀ᵐ ω ∂μ.trim (ℱ.le t),
      (∫ u, c t u - drift t u ∂condExpKernel μ (ℱ t) ω) = 0)
    (hE : ∀ ω ∈ E, cumulativeCost drift n ω ≤ n*avg+D)
    (gap : α ≤ B-b-n*avg-D) (hα : 0 < α) :
    μ.real {ω | B-b < cumulativeCost c n ω} ≤ μ.real Eᶜ +
      Real.exp (-α^2 / (2*(n : ℝ)*(b-a)^2)) := by
  let Y := fun t ω => c t ω - drift t ω
  have sg := centered_prefix_subgaussian ℱ Y s adapt
    (fun t ω => abs_le.mp (hb t ω)) center n
  have incl : {ω | B-b < cumulativeCost c n ω} ⊆
      Eᶜ ∪ {ω | α ≤ cumulativeCost Y n ω} := by
    intro ω h
    by_cases he : ω ∈ E
    · apply Or.inr
      change α ≤ ∑ t ∈ range n, (c t ω - drift t ω)
      rw [sum_sub_distrib]
      change α ≤ cumulativeCost c n ω - cumulativeCost drift n ω
      change B-b < cumulativeCost c n ω at h
      linarith [hE ω he]
    · exact Or.inl he
  apply (measureReal_mono incl).trans
  apply (measureReal_union_le _ _).trans
  apply add_le_add_right
  simpa [width, mul_assoc] using sg.measure_ge_le hα.le

/-- A deterministic policy can wait beyond any proposed horizon, even at unit cost. -/
theorem arbitrary_policy_can_miss_horizon (n : ℕ) :
    ∃ τ : Unit → ℕ, (∀ ω, n < τ ω) ∧
      (∀ ω, cumulativeCost (fun _ (_ : Unit) => 1) n ω = n) := by
  exact ⟨fun _ => n+1, fun _ => Nat.lt_succ_self _, by simp [cumulativeCost]⟩

/-- With a linear drift margin and a horizon linear in budget, the cost-fluctuation
term has a genuine exponential-in-budget rate. The policy and bad-drift tails
remain explicit independent terms. -/
theorem exponential_exhaustion_transfer (ℱ : Filtration ℕ mΩ) (c drift : ℕ → Ω → ℝ)
    (τ : Ω → ℕ) (s : ℝ≥0) {B a b avg D ρ κ : ℝ} (n : ℕ) (E : Set Ω)
    (ha : 0 < a) (hc : ∀ t ω, a ≤ c t ω) (width : (s : ℝ)=b-a) (spread : a < b)
    (adapt : ∀ t, Measurable[ℱ (t+1)] (fun ω => c t ω - drift t ω))
    (hb : ∀ t ω, |c t ω - drift t ω| ≤ s)
    (center : ∀ t, ∀ᵐ ω ∂μ.trim (ℱ.le t),
      (∫ u, c t u - drift t u ∂condExpKernel μ (ℱ t) ω) = 0)
    (hE : ∀ ω ∈ E, cumulativeCost drift n ω ≤ n*avg+D)
    (hB : 0 < B) (hρ : 0 < ρ) (hκ : 0 < κ) (hn : 0 < n)
    (horizon : (n : ℝ) ≤ κ*B) (margin : ρ*B ≤ B-b-n*avg-D) :
    μ.real {ω | budgetClock c a B ω < τ ω} ≤ μ.real {ω | n < τ ω} + μ.real Eᶜ +
      Real.exp (-(ρ^2/(2*κ*(b-a)^2))*B) := by
  have hcost := hard_budget_exponential_tail_bound ℱ c drift s width n E adapt hb center hE margin
    (mul_pos hρ hB)
  have clock := clock_horizon_probability μ ha (ha.trans spread).le hB.le hc τ n
  have npos : 0 < (n : ℝ) := by exact_mod_cast hn
  have diff : 0 < b-a := sub_pos.mpr spread
  have scale : -(ρ*B)^2/(2*(n : ℝ)*(b-a)^2) ≤ -(ρ^2/(2*κ*(b-a)^2))*B := by
    rw [div_le_iff₀ (by positivity)]
    field_simp
    nlinarith only [horizon]
  linarith [Real.exp_le_exp.mpr scale]

end Concentration

/-- One fixed stopping policy has polynomial survival along a subsequence.
In the fully observed filtration, draw j at time zero and stop at 2^j.
With constant unit prices this mechanism has no cost fluctuation at all. -/
theorem polynomial_survival_with_unit_prices (n : ℕ) :
    let p : unitInterval := ⟨3/4,by constructor <;> norm_num⟩
    (3:ℝ)/(16*(2^n)^2) ≤ (geometricMeasure p).real {j : ℕ | 2^n < 2^j} := by
  dsimp only
  let p : unitInterval := ⟨3/4,by constructor <;> norm_num⟩
  have hp : p ≠ 0 := by
    intro e
    have eq := congrArg (fun z : unitInterval => (z : ℝ)) e
    norm_num [p] at eq
  have incl : ({n+1} : Set ℕ) ⊆ {j : ℕ | 2^n < 2^j} := by
    intro j hj
    obtain rfl : j=n+1 := hj
    change (2:ℕ)^n < 2^(n+1)
    rw [pow_succ]
    have := Nat.two_pow_pos n
    omega
  apply le_trans _ (measureReal_mono (μ := geometricMeasure p) incl)
  rw [geometricMeasure_real_singleton hp]
  change 3 / (16 * ((2:ℝ)^n)^2) ≤ (1-3/4:ℝ)^(n+1)*(3/4)
  norm_num [pow_succ]
  rw [show (1/4:ℝ) = (2^2)⁻¹ by norm_num, inv_pow, ← pow_mul, Nat.mul_comm 2 n, pow_mul]
  field_simp
  norm_num

/-! ## Rooted bag discovery

Indices are topological birth indices of bags. The local separator condition says
that every variable already present at a lower index enters through the parent.
This is a local way to prove the usual path version of running intersection. -/

structure ConstructiveChordalEnvelope (V : Type*) where
  size : ℕ
  parent : ℕ → ℕ
  bag : ℕ → Finset V

namespace ConstructiveChordalEnvelope

variable {V : Type*} [DecidableEq V]

structure Valid (T : ConstructiveChordalEnvelope V) (w : ℕ) : Prop where
  nonempty : 0 < T.size
  rooted : ∀ j < T.size, 0 < j → T.parent j < j
  width : ∀ j < T.size, (T.bag j).card ≤ w+1
  separator : ∀ {i j x}, i < j → j < T.size → x ∈ T.bag i → x ∈ T.bag j → x ∈ T.bag (T.parent j)

def rootBag (b : Finset V) : ConstructiveChordalEnvelope V := ⟨1, fun _ => 0, fun _ => b⟩

omit [DecidableEq V] in
theorem root_valid (b : Finset V) {w : ℕ} (h : b.card ≤ w+1) : (rootBag b).Valid w :=
  ⟨by simp [rootBag], by simp [rootBag], fun _ _ => h, by intro i j x hij hj; change j < 1 at hj; omega⟩

/-- Undirected tree path obtained by lifting the larger endpoint. Valid parents
strictly decrease the sum of endpoints, so this fuel includes the meeting node. -/
def pathAux (T : ConstructiveChordalEnvelope V) : ℕ → ℕ → ℕ → Finset ℕ
  | 0, _, _ => ∅
  | n+1, i, j =>
    if i = j then {i}
    else if i < j then insert j (pathAux T n i (T.parent j))
    else insert i (pathAux T n (T.parent i) j)

def treePath (T : ConstructiveChordalEnvelope V) (i j : ℕ) := pathAux T (i+j+1) i j

omit [DecidableEq V] in
theorem path_absorption {T : ConstructiveChordalEnvelope V} {w : ℕ} (h : T.Valid w)
    {i j : ℕ} (hi : i < T.size) (hj : j < T.size) {x : V}
    (xi : x ∈ T.bag i) (xj : x ∈ T.bag j) :
    ∀ z ∈ T.treePath i j, x ∈ T.bag z := by
  suffices ∀ fuel i j, i < T.size → j < T.size → x ∈ T.bag i → x ∈ T.bag j →
      ∀ z ∈ pathAux T fuel i j, x ∈ T.bag z from this _ _ _ hi hj xi xj
  intro fuel
  induction fuel with
  | zero => simp [pathAux]
  | succ n ih =>
    intro i j hi hj xi xj z hz
    by_cases e : i = j
    · have he : z = j := by simpa [pathAux,e] using hz
      simpa [he] using xj
    · by_cases lt : i < j
      · rcases (by simpa [pathAux,e,lt] using hz :
            z = j ∨ z ∈ pathAux T n i (T.parent j)) with rfl | hz'
        · exact xj
        · exact ih i _ hi ((h.rooted j hj (by omega)).trans hj) xi
            (h.separator lt hj xi xj) z hz'
      · have gt : j < i := by omega
        rcases (by simpa [pathAux,e,lt] using hz :
            z = i ∨ z ∈ pathAux T n (T.parent i) j) with rfl | hz'
        · exact xi
        · exact ih _ j ((h.rooted i hi (by omega)).trans hi) hj
            (h.separator gt hi xj xi) xj z hz'

def edge (T : ConstructiveChordalEnvelope V) (x y : V) :=
  x ≠ y ∧ ∃ i < T.size, x ∈ T.bag i ∧ y ∈ T.bag i

/-- Inclusion of diagonal pairs records vertex coverage, needed for singleton cliques. -/
def PairCovered (T : ConstructiveChordalEnvelope V) (n : ℕ) (K : Finset V) : Prop :=
  ∀ x ∈ K, ∀ y ∈ K, ∃ i < n, x ∈ T.bag i ∧ y ∈ T.bag i

/-- Tree Helly by deleting the last leaf. If a clique meets the complement of
that leaf bag, every clique variable in the leaf occurs earlier, hence in the parent. -/
theorem clique_bag {T : ConstructiveChordalEnvelope V} {w : ℕ} (h : T.Valid w)
    {K : Finset V} (kn : K.Nonempty) {n : ℕ} (hn : n ≤ T.size) (cov : T.PairCovered n K) :
    ∃ i < n, K ⊆ T.bag i := by
  induction n with
  | zero =>
    obtain ⟨x,hx⟩ := kn
    obtain ⟨_,hi,_⟩ := cov x hx x hx
    omega
  | succ n ih =>
    by_cases all : K ⊆ T.bag n
    · exact ⟨n, by omega, all⟩
    · obtain ⟨z,hz,out⟩ := Finset.not_subset.mp all
      have earlier (x : V) (hx : x ∈ K) : ∃ i < n, x ∈ T.bag i := by
        obtain ⟨i,hi,hxi,hzi⟩ := cov x hx z hz
        exact ⟨i, by have ne : i ≠ n := fun eq => out (eq ▸ hzi); omega, hxi⟩
      have reduce : T.PairCovered n K := by
        intro x hx y hy
        obtain ⟨i,hi,hx',hy'⟩ := cov x hx y hy
        by_cases e : i = n
        · subst i
          obtain ⟨a,ha,hxa⟩ := earlier x hx
          obtain ⟨b,hb,hyb⟩ := earlier y hy
          exact ⟨T.parent n, h.rooted n (by omega) (by omega),
            h.separator ha (by omega) hxa hx', h.separator hb (by omega) hyb hy'⟩
        · exact ⟨i, by omega, hx', hy'⟩
      obtain ⟨i,hi,sub⟩ := ih (by omega) reduce
      exact ⟨i, by omega, sub⟩

theorem chordal_clique_width_obstruction {T : ConstructiveChordalEnvelope V} {w : ℕ}
    (h : T.Valid w) {K : Finset V} (hK : K.card = w+2)
    (covered : ∀ x ∈ K, ∀ y ∈ K, x ≠ y → T.edge x y) : False := by
  have multi : ∀ x ∈ K, ∃ y ∈ K, y ≠ x := by
    intro x hx
    by_contra! contra
    have sub : K ⊆ {x} := fun y hy => by simpa using contra y hy
    have := card_le_card sub
    simp at this
    omega
  have cov : T.PairCovered T.size K := by
    intro x hx y hy
    by_cases eq : x = y
    · subst y
      obtain ⟨z,hz,hne⟩ := multi x hx
      obtain ⟨i,hi,hxi,_⟩ := (covered x hx z hz hne.symm).2
      exact ⟨i,hi,hxi,hxi⟩
    · exact (covered x hx y hy eq).2
  obtain ⟨i,hi,sub⟩ := clique_bag h (card_pos.mp (by omega)) le_rfl cov
  have := (card_le_card sub).trans (h.width i hi)
  omega

def attach (T : ConstructiveChordalEnvelope V) (p : ℕ) (b : Finset V) :
    ConstructiveChordalEnvelope V :=
  ⟨T.size+1, fun i => if i=T.size then p else T.parent i,
    fun i => if i=T.size then b else T.bag i⟩

theorem attach_valid {T : ConstructiveChordalEnvelope V} {p w : ℕ} {C F : Finset V}
    (h : T.Valid w) (hp : p < T.size) (sep : C ⊆ T.bag p)
    (fresh : ∀ i < T.size, Disjoint F (T.bag i)) (hw : (C∪F).card ≤ w+1) :
    (T.attach p (C∪F)).Valid w := by
  refine ⟨by simp [attach], ?_, ?_, ?_⟩
  · intro j hj hj0
    change j < T.size+1 at hj
    by_cases e : j=T.size <;> simp [attach, *]; exact h.rooted j (by omega) hj0
  · intro j hj
    change j < T.size+1 at hj
    by_cases e : j=T.size <;> simp [attach, *]; exact h.width j (by omega)
  · intro i j x hij hj xi xj
    change j < T.size+1 at hj
    have hi : i < T.size := by omega
    simp only [attach, ite_eq_right hi.ne] at xi
    by_cases e : j=T.size
    · subst j
      simp [attach,hp.ne] at xj ⊢
      rcases xj with xc | xf
      · exact sep xc
      · exact False.elim (Finset.disjoint_left.mp (fresh i hi) xf xi)
    · have hj' : j < T.size := by omega
      have hp' := (h.rooted j hj' (by omega)).trans hj'
      simp only [attach, ite_eq_right e, ite_eq_right hp'.ne] at xj ⊢
      exact h.separator hij hj' xi xj

omit [DecidableEq V] in
/-- Prefix graph remaining after peeling away variables born in later bags. -/
theorem fresh_neighborhood {T : ConstructiveChordalEnvelope V} {p : ℕ}
    {b : Finset V} {x y : V} (fresh : ∀ i < T.size, x ∉ T.bag i)
    (xb : x ∈ b) (adj : x = y ∨ (T.attach p b).edge x y) : y ∈ b := by
  rcases adj with rfl | ⟨_,i,hi,xi,yi⟩
  · exact xb
  · change i < T.size+1 at hi
    by_cases e : i=T.size
    · simpa [attach,e] using yi
    · exact False.elim (fresh i (by omega) (by simpa [attach,e] using xi))

end ConstructiveChordalEnvelope

/-! ## A canonical dyadic inverted index

We use the maximal aligned blocks contained in the query. For a non-power-of-two
universe the top level is a dyadic forest; no padded virtual root is indexed.
Intervals below use the half-open convention internally. -/

inductive DyadicBlock
  | unit (index : ℕ)
  | twice (smaller : DyadicBlock)
deriving DecidableEq, Repr

def ancestors : ℕ → ℕ → List DyadicBlock
  | 0, _ => []
  | d+1, k => .unit k :: (ancestors d (k/2)).map .twice

def fringe (lo hi : ℕ) : List DyadicBlock :=
  (if lo%2=1 then [.unit lo] else []) ++ (if hi%2=1 then [.unit (hi-1)] else [])

def dyadicCover : ℕ → ℕ → ℕ → List DyadicBlock
  | 0, _, _ => []
  | d+1, lo, hi => if lo < hi then fringe lo hi ++
      (dyadicCover d ((lo+1)/2) (hi/2)).map .twice else []

@[simp] theorem ancestors_length (d k : ℕ) : (ancestors d k).length = d := by
  induction d generalizing k <;> simp [ancestors, *]

theorem cover_length (d lo hi : ℕ) : (dyadicCover d lo hi).length ≤ 2*d := by
  induction d generalizing lo hi with
  | zero => simp [dyadicCover]
  | succ d ih =>
    by_cases e : lo < hi
    · have h := ih ((lo+1)/2) (hi/2)
      simp only [dyadicCover, ite_eq_left e, List.length_append, List.length_map, fringe]
      split_ifs <;> simp only [List.length_cons, List.length_nil] <;> omega
    · simp [dyadicCover,e]

private theorem fringe_unit (lo hi k : ℕ) : DyadicBlock.unit k ∈ fringe lo hi ↔
    (lo%2=1 ∧ k=lo) ∨ (hi%2=1 ∧ k=hi-1) := by
  unfold fringe
  split_ifs <;> simp_all [eq_comm]

private theorem fringe_twice (lo hi : ℕ) (b : DyadicBlock) : DyadicBlock.twice b ∉ fringe lo hi := by
  unfold fringe
  split_ifs <;> simp

/-- Each stabbed interval emits exactly one posting along a key's ancestor scan. -/
theorem dyadic_unique_stabbing (d lo hi k : ℕ) (bound : hi < 2^d) :
    ((ancestors d k).filter (fun b => decide (b ∈ dyadicCover d lo hi))).length =
      if lo ≤ k ∧ k < hi then 1 else 0 := by
  induction d generalizing lo hi k with
  | zero => simp only [pow_zero] at bound; simp [ancestors, show ¬ (lo ≤ k ∧ k < hi) by omega]
  | succ d ih =>
    by_cases e : lo < hi
    · have hhalf : hi/2 < 2^d := by rw [pow_succ] at bound; omega
      have tail := ih ((lo+1)/2) (hi/2) (k/2) hhalf
      have lift (b : DyadicBlock) :
          DyadicBlock.twice b ∈ dyadicCover (d+1) lo hi ↔ b ∈ dyadicCover d ((lo+1)/2) (hi/2) := by
        simp [dyadicCover,e,fringe_twice]
      have head : DyadicBlock.unit k ∈ dyadicCover (d+1) lo hi ↔
          (lo%2=1 ∧ k=lo) ∨ (hi%2=1 ∧ k=hi-1) := by
        simp [dyadicCover,e,fringe_unit]
      simp only [ancestors, List.filter_cons, List.filter_map, Function.comp_def, lift, head]
      split_ifs <;> simp_all <;> omega
    · simp [dyadicCover,e,show ¬ (lo ≤ k ∧ k < hi) by omega]

inductive WriteGuard (U : ℕ)
  | point (k : Fin U)
  | absence (k : Fin U)
  | interval (lo hi : Fin U)
deriving DecidableEq

def WriteGuard.stabbed {U : ℕ} (g : WriteGuard U) (k : Fin U) : Prop :=
  match g with
  | .point x | .absence x => x=k
  | .interval lo hi => lo ≤ k ∧ k ≤ hi

def WriteGuard.equalityKey {U : ℕ} : WriteGuard U → Option (Fin U)
  | .point x | .absence x => some x
  | .interval _ _ => none

def WriteGuard.blocks {U : ℕ} : WriteGuard U → List DyadicBlock
  | .point _ | .absence _ => []
  | .interval lo hi => dyadicCover (Nat.log 2 U+1) lo.val (hi.val+1)

theorem guard_posting_iff {U : ℕ} (g : WriteGuard U) (k : Fin U) :
    (g.equalityKey = some k ∨ ∃ b ∈ ancestors (Nat.log 2 U+1) k.val, b ∈ g.blocks) ↔
      g.stabbed k := by
  cases g with
  | point x => simp [WriteGuard.equalityKey, WriteGuard.blocks, WriteGuard.stabbed]
  | absence x => simp [WriteGuard.equalityKey, WriteGuard.blocks, WriteGuard.stabbed]
  | interval lo hi =>
    have bound := Nat.lt_pow_succ_log_self (b := 2) (by decide) U
    have eqn := dyadic_unique_stabbing (Nat.log 2 U+1) lo.val (hi.val+1) k.val
      (by omega : hi.val+1 < 2^(Nat.log 2 U+1))
    simp only [WriteGuard.equalityKey, reduceCtorEq, false_or, WriteGuard.blocks, WriteGuard.stabbed]
    constructor
    · rintro ⟨b,hb,hc⟩
      have hmem := (List.mem_filter (p := fun b => decide (b ∈ dyadicCover (Nat.log 2 U+1) lo.val (hi.val+1)))).mpr ⟨hb, decide_eq_true hc⟩
      have pos := List.length_pos_of_mem hmem
      split_ifs at eqn with hits
      · exact ⟨hits.1, Nat.lt_succ_iff.mp hits.2⟩
      · omega
    · rintro ⟨hl,hh⟩
      have h : lo.val ≤ k.val ∧ k.val < hi.val+1 := ⟨hl,Nat.lt_succ_of_le hh⟩
      rw [ite_eq_left h] at eqn
      obtain ⟨b,hm⟩ := List.exists_mem_of_length_pos (by omega :
        0 < ((ancestors (Nat.log 2 U+1) k.val).filter (fun b =>
          decide (b ∈ dyadicCover (Nat.log 2 U+1) lo.val (hi.val+1)))).length)
      obtain ⟨ha,hb⟩ := List.mem_filter.mp hm
      exact ⟨b,ha,of_decide_eq_true hb⟩

/-- Buckets preserve registration multiplicity. Distinct registrations in
`build` give distinct IDs within each posting, even for identical intervals. -/
structure GuardIndex (U : ℕ) (I : Type*) where
  equality : Fin U → List I
  ranges : DyadicBlock → List I

def GuardIndex.probe {U : ℕ} {I : Type*} (idx : GuardIndex U I) (k : Fin U) : List I :=
  idx.equality k ++ (ancestors (Nat.log 2 U+1) k.val).flatMap idx.ranges

def GuardIndex.readWork {U : ℕ} {I : Type*} (idx : GuardIndex U I) (k : Fin U) : ℕ :=
  1 + (idx.equality k).length + ((ancestors (Nat.log 2 U+1) k.val).map
    (fun b => 1 + (idx.ranges b).length)).sum

private theorem posting_work {I : Type*} (f : DyadicBlock → List I) (bs : List DyadicBlock) :
    (bs.map (fun b => 1 + (f b).length)).sum = bs.length + (bs.flatMap f).length := by
  induction bs with
  | nil => rfl
  | cons b bs ih => simp [ih]; omega

/-- Exact posting-read work, including repeated registrations in a bucket and
duplicate emissions across writes. With `ids.Nodup`, each built bucket is distinct.
Deduplication needs one additional indexed insertion attempt per emitted ID if charged separately. -/
theorem write_set_generation_sound_and_bounded {U : ℕ} {I : Type*}
    (idx : GuardIndex U I) (guard : I → WriteGuard U) (W : Finset (Fin U))
    (eqIndex : ∀ i k, i ∈ idx.equality k ↔ (guard i).equalityKey = some k)
    (rangeIndex : ∀ i b, i ∈ idx.ranges b ↔ b ∈ (guard i).blocks) :
    (∀ i, (∃ k ∈ W, i ∈ idx.probe k) ↔ ∃ k ∈ W, (guard i).stabbed k) ∧
      (∑ k ∈ W, idx.readWork k) =
        W.card * (Nat.log 2 U+2) + ∑ k ∈ W, (idx.probe k).length := by
  constructor
  · intro i
    simp only [GuardIndex.probe, List.mem_append, List.mem_flatMap, eqIndex, rangeIndex,
      guard_posting_iff]
  · simp only [GuardIndex.readWork, posting_work, ancestors_length, GuardIndex.probe,
      List.length_append]
    rw [← sum_const_nat (m := Nat.log 2 U+2) (s := W) (f := fun _ => Nat.log 2 U+2)
      (fun _ _ => rfl), ← sum_add_distrib]
    exact sum_congr rfl fun _ _ => by omega

namespace ConstructiveChordalEnvelope

variable {V : Type*} [DecidableEq V]

/-- The two copies have consecutive indices. Other nodes keep their relative order. -/
def collapse (v j : ℕ) := if j ≤ v then j else j-1
def liftNode (v i : ℕ) := if i ≤ v then i else i+1

theorem collapse_lift (v i : ℕ) : collapse v (liftNode v i) = i := by
  unfold collapse liftNode
  split_ifs <;> omega

def splitBag (T : ConstructiveChordalEnvelope V) (v : ℕ) (A B : Finset V) (right : ℕ → Bool) :
    ConstructiveChordalEnvelope V where
  size := T.size+1
  bag j := if j=v then A else if j=v+1 then B else T.bag (collapse v j)
  parent j := if j=v+1 then v else
    let i := collapse v j
    if T.parent i = v then (if right i then v+1 else v) else liftNode v (T.parent i)

theorem split_valid {T : ConstructiveChordalEnvelope V} {w v : ℕ} (h : T.Valid w)
    (hv : v < T.size) {A B : Finset V} (bags : T.bag v = A∪B) (right : ℕ → Bool)
    (up : 0 < v → T.bag v ∩ T.bag (T.parent v) ⊆ A)
    (down : ∀ i < T.size, 0 < i → T.parent i = v →
      T.bag v ∩ T.bag i ⊆ if right i then B else A) : (T.splitBag v A B right).Valid w := by
  let S := T.splitBag v A B right
  have cv (j : ℕ) : collapse v j ≤ j := by unfold collapse; split_ifs <;> omega
  have inside {j : ℕ} (hj : j < T.size+1) : collapse v j < T.size := by
    unfold collapse
    split_ifs <;> omega
  have contain (j : ℕ) : S.bag j ⊆ T.bag (collapse v j) := by
    dsimp [S,splitBag]
    split_ifs with e e
    · subst j; simp [collapse,bags]
    · subst j; simp [collapse,bags]
    · exact le_rfl
  have distinct {i j : ℕ} (ij : i<j) (jv : j ≠ v+1) : collapse v i < collapse v j := by
    unfold collapse
    split_ifs <;> omega
  have keep {q : ℕ} (qv : q ≠ v) : S.bag (liftNode v q) = T.bag q := by
    have h₁ : liftNode v q ≠ v := by unfold liftNode; split_ifs <;> omega
    have h₂ : liftNode v q ≠ v+1 := by unfold liftNode; split_ifs <;> omega
    simp [S,splitBag,h₁,h₂,collapse_lift]
  refine ⟨by simp [splitBag], ?_, ?_, ?_⟩
  · intro j hj hpos
    change j < T.size+1 at hj
    by_cases e : j=v+1
    · simp [splitBag,e]
    · have pos : 0 < collapse v j := by unfold collapse; split_ifs <;> omega
      have p := h.rooted _ (inside hj) pos
      simp only [splitBag, ite_eq_right e]
      unfold liftNode collapse at *
      split_ifs at * <;> omega
  · intro j hj
    exact (card_le_card (contain j)).trans (h.width _ (inside hj))
  · intro i j x hij hj xi xj
    change j < T.size+1 at hj
    change x ∈ S.bag i at xi
    change x ∈ S.bag j at xj
    change x ∈ S.bag (S.parent j)
    by_cases e : j=v+1
    · subst j
      have dest : S.parent (v+1) = v := by simp [S,splitBag]
      rw [dest]
      by_cases ev : i=v
      · simpa [ev] using xi
      · have ilt : i<v := by omega
        have xv : x ∈ T.bag v := by simpa [collapse] using contain (v+1) xj
        have xold : x ∈ T.bag i := by simpa [collapse,ilt.le] using contain i xi
        have xa := up (by omega) (mem_inter.mpr ⟨xv,h.separator ilt hv xold xv⟩)
        simpa [S,splitBag] using xa
    · have ii := distinct hij e
      have xx := contain j xj
      have xp := h.separator ii (inside hj) (contain i xi) xx
      by_cases eq : T.parent (collapse v j)=v
      · have good := down _ (inside hj) (by omega) eq (mem_inter.mpr ⟨eq ▸ xp,xx⟩)
        cases side : right (collapse v j) <;> simpa [S,splitBag,e,eq,side] using good
      · have dest : S.parent j = liftNode v (T.parent (collapse v j)) := by
          simp [S,splitBag,e,eq]
        rwa [dest,keep eq]

/-- Preserving physical factors at a split requires a host bag for each installed scope. -/
def Hosts (T : ConstructiveChordalEnvelope V) (scope : Finset V) := ∃ i < T.size, scope ⊆ T.bag i

omit [DecidableEq V] in
theorem absorb {T : ConstructiveChordalEnvelope V} {S : Finset V} {i : ℕ}
    (hi : i < T.size) (sub : S ⊆ T.bag i) : T.Hosts S := ⟨i,hi,sub⟩

inductive Discovery (w : ℕ) : ConstructiveChordalEnvelope V → ConstructiveChordalEnvelope V → Prop
  | absorption (T) (scope : Finset V) (host : T.Hosts scope) : Discovery w T T
  | attachment (T) (p : ℕ) (C F : Finset V) (hp : p < T.size) (sep : C ⊆ T.bag p)
      (fresh : ∀ i < T.size, Disjoint F (T.bag i)) (width : (C∪F).card ≤ w+1) :
      Discovery w T (T.attach p (C∪F))
  | split (T) (v : ℕ) (A B : Finset V) (right : ℕ → Bool) (hv : v < T.size)
      (bags : T.bag v = A∪B) (up : 0 < v → T.bag v ∩ T.bag (T.parent v) ⊆ A)
      (down : ∀ i < T.size, 0 < i → T.parent i = v →
        T.bag v ∩ T.bag i ⊆ if right i then B else A) :
      Discovery w T (T.splitBag v A B right)

theorem discovery_step_valid {w : ℕ} {T U : ConstructiveChordalEnvelope V}
    (h : T.Valid w) (s : Discovery w T U) : U.Valid w := by
  cases s with
  | absorption => exact h
  | attachment _ _ _ hp sep fresh hw => exact attach_valid h hp sep fresh hw
  | split _ _ _ right hv bags up down => exact split_valid h hv bags right up down

theorem constructive_chordal_discovery_preserves_envelope {w : ℕ} {T U : ConstructiveChordalEnvelope V}
    (h : T.Valid w) (steps : Relation.ReflTransGen (Discovery w) T U) : U.Valid w := by
  induction steps with
  | refl => exact h
  | tail _ s ih => exact discovery_step_valid ih s

/-- The first occurrence of a variable in the current topological ordering of bags. -/
def firstBag (T : ConstructiveChordalEnvelope V) (x : V) (b : ℕ) :=
  b < T.size ∧ x ∈ T.bag b ∧ ∀ i < b, x ∉ T.bag i

theorem exists_firstBag {T : ConstructiveChordalEnvelope V} {x : V}
    (live : ∃ i < T.size, x ∈ T.bag i) : ∃ b, T.firstBag x b := by
  classical
  obtain ⟨hb,hx⟩ := Nat.find_spec live
  exact ⟨Nat.find live,hb,hx,fun i hi hxi =>
    Nat.find_min live hi ⟨hi.trans hb,hxi⟩⟩

omit [DecidableEq V] in
/-- All surviving neighbors of x are in its first bag. Ties may be eliminated in any order. -/
theorem reverse_bag_order_zero_fill {T : ConstructiveChordalEnvelope V} {w : ℕ} (h : T.Valid w)
    {x y : V} {b a : ℕ} (hx : T.firstBag x b) (hy : T.firstBag y a) (hle : a≤b)
    (edge : T.edge x y) : y ∈ T.bag b := by
  obtain ⟨_,j,hj,xj,yj⟩ := edge
  induction j using Nat.strong_induction_on with
  | ind j ih =>
    have bj : b≤j := by by_contra! lt; exact hx.2.2 _ lt xj
    by_cases eq : j=b
    · simpa [eq] using yj
    · have lt : b<j := by omega
      have par := h.rooted j hj (by omega)
      exact ih _ par (par.trans hj) (h.separator lt hj hx.2.1 xj)
        (h.separator (hle.trans_lt lt) hj hy.2.1 yj)

end ConstructiveChordalEnvelope

/-! ## Indexed conflict buckets

Arrays store the dense members. A functional map models the dictionary read/write
interface. The primitive counts below are for random-access arrays and indexed
maps. Lean's functional update closures are an executable specification of map
writes; the counts do not assert a wall-time bound for evaluating those closures. -/

structure Packed (A : Type*) where
  slots : Array A
  pos : A → Option ℕ
  first : Option A

namespace Packed

variable {A : Type*} [DecidableEq A]

def empty : Packed A := ⟨#[], fun _ => none, none⟩

def Correct (p : Packed A) := ∀ x i, p.pos x = some i ↔ p.slots[i]? = some x

def pushFresh (p : Packed A) (x : A) : Packed A :=
  ⟨p.slots.push x, Function.update p.pos x (some p.slots.size), if p.slots.size=0 then some x else p.first⟩

/-- Caller supplies the exact position. Removing the tail avoids reading the tail
or rewriting its inverse position. -/
def eraseAt (p : Packed A) (x : A) (i : ℕ) : Packed A :=
  if i+1 = p.slots.size then
    ⟨p.slots.pop, Function.update p.pos x none, if i=0 then none else p.first⟩
  else match p.slots[p.slots.size-1]? with
    | none => p
    | some y => ⟨(p.slots.setIfInBounds i y).pop,
        Function.update (Function.update p.pos y (some i)) x none, if i=0 then some y else p.first⟩

omit [DecidableEq A] in
theorem empty_correct : (empty : Packed A).Correct := by simp [Correct,empty]

omit [DecidableEq A] in
theorem mem_iff_pos {p : Packed A} (h : p.Correct) (x : A) :
    x ∈ p.slots ↔ ∃ i, p.pos x = some i := by
  rw [Array.mem_iff_getElem?]; exact exists_congr (fun i => (h x i).symm)

omit [DecidableEq A] in
theorem slots_unique {p : Packed A} (h : p.Correct) {i j : ℕ} {x : A}
    (hi : p.slots[i]? = some x) (hj : p.slots[j]? = some x) : i=j :=
  Option.some.inj (((h x i).2 hi).symm.trans ((h x j).2 hj))

theorem push_correct {p : Packed A} (h : p.Correct) {x : A} (fresh : p.pos x = none) :
    (p.pushFresh x).Correct := by
  intro y i
  simp only [pushFresh, Function.update_apply, Array.getElem?_push]
  have hi := h y i
  have endIndex : p.slots[p.slots.size]? = none := by simp
  split_ifs <;> grind

/-- Swap-remove proof for both dense arrays; no search for a replacement. -/
theorem erase_spec {p : Packed A} (h : p.Correct) {x : A} {i : ℕ} (atIdx : p.pos x = some i) :
    (p.eraseAt x i).Correct ∧
      (p.eraseAt x i).slots.size+1 = p.slots.size ∧
      (∀ z, z ∈ (p.eraseAt x i).slots ↔ z ≠ x ∧ z ∈ p.slots) := by
  have xi := (h x i).1 atIdx
  have ilt := (Array.getElem?_eq_some_iff.mp xi).1
  have last : p.slots.size-1 < p.slots.size := by omega
  let y := p.slots[p.slots.size-1]
  have yl : p.slots[p.slots.size-1]? = some y := Array.getElem?_eq_some_getElem _ _ last
  have yp := (h y _).2 yl
  have splitMem (q : Packed A) (ok : q.Correct)
      (maps : ∀ z, (∃ j, q.pos z = some j) ↔ z ≠ x ∧ ∃ j, p.pos z = some j) :
      ∀ z, z ∈ q.slots ↔ z ≠ x ∧ z ∈ p.slots := by
    intro z
    rw [mem_iff_pos ok, mem_iff_pos h, maps]
  by_cases tail : i+1=p.slots.size
  · have ok : (p.eraseAt x i).Correct := by
      intro z j
      have hz := h z j
      have bound (e : p.slots[j]? = some z) := (Array.getElem?_eq_some_iff.mp e).1
      have ix : i=p.slots.size-1 := by omega
      simp only [eraseAt,ite_eq_left tail,Function.update_apply,Array.getElem?_pop]
      split_ifs <;> grind
    refine ⟨ok, by simp [eraseAt,tail]; omega, splitMem _ ok ?_⟩
    intro z
    by_cases ez : z=x <;> simp [eraseAt,tail,ez]
  · have ne : x ≠ y := by intro eq; subst x; have := slots_unique h xi yl; omega
    have ok : (p.eraseAt x i).Correct := by
      intro z j
      have hz := h z j
      have bound (e : p.slots[j]? = some z) := (Array.getElem?_eq_some_iff.mp e).1
      simp only [eraseAt,ite_eq_right tail,yl,Function.update_apply,Array.getElem?_pop,
        Array.size_setIfInBounds,Array.getElem?_setIfInBounds,ite_eq_left ilt]
      split_ifs <;> grind
    refine ⟨ok, by simp [eraseAt,tail,yl]; omega, splitMem _ ok ?_⟩
    intro z
    by_cases zx : z=x
    · simp [eraseAt,tail,yl,zx]
    · by_cases zy : z=y
      · simp [eraseAt,tail,yl,zy,yp,ne.symm]
      · simp [eraseAt,tail,yl,zx,zy]

theorem push_first (p : Packed A) (x : A) (hf : p.first = p.slots[0]?) :
    (p.pushFresh x).first = (p.pushFresh x).slots[0]? := by
  simp only [pushFresh,Array.getElem?_push,hf]; split_ifs <;> grind

theorem erase_first {p : Packed A} {x : A} {i : ℕ} (hi : i < p.slots.size)
    (hf : p.first = p.slots[0]?) : (p.eraseAt x i).first = (p.eraseAt x i).slots[0]? := by
  by_cases tail : i+1=p.slots.size
  · simp only [eraseAt,ite_eq_left tail,Array.getElem?_pop,hf]; split_ifs <;> grind
  · cases last : p.slots[p.slots.size-1]? with
    | none => simpa [eraseAt,tail,last] using hf
    | some y =>
      simp only [eraseAt,ite_eq_right tail,last,Array.getElem?_pop,Array.size_setIfInBounds,
        Array.getElem?_setIfInBounds,hf]; split_ifs <;> grind

theorem singleton_erase_empty {p : Packed A} (h : p.Correct) (hf : p.first = p.slots[0]?)
    {x : A} {i : ℕ} (idx : p.pos x=some i) (one : p.slots.size=1) : p.eraseAt x i = empty := by
  obtain ⟨ok,sz,_⟩ := erase_spec h idx
  have zero : (p.eraseAt x i).slots.size=0 := by omega
  have arr : (p.eraseAt x i).slots=#[] := Array.size_eq_zero_iff.mp zero
  have pos : (p.eraseAt x i).pos = fun _ => none := by
    funext z
    cases e : (p.eraseAt x i).pos z with
    | none => rfl
    | some j => have hh := (ok z j).1 e; simp [arr] at hh
  have head := erase_first (x := x) ((Array.getElem?_eq_some_iff.mp ((h x i).1 idx)).1) hf
  have endHead : (p.eraseAt x i).first=none := by simpa [arr] using head
  cases he : p.eraseAt x i with
  | mk a f c => simp_all [empty]

end Packed

structure IndexedConflictBucket (X Y : Type*) where
  members : Y → Packed X
  activeVals : Packed Y

namespace IndexedConflictBucket

variable {X Y : Type*} [DecidableEq X] [DecidableEq Y]

def empty : IndexedConflictBucket X Y := ⟨fun _ => .empty,.empty⟩

/-- Semantic entries of one externally addressed (class,test) pair. -/
structure Represents (b : IndexedConflictBucket X Y) (entries : X → Option Y) : Prop where
  memberIndex : ∀ v, (b.members v).Correct
  valueIndex : b.activeVals.Correct
  memberSem : ∀ x v, x ∈ (b.members v).slots ↔ entries x = some v
  valueSem : ∀ v, v ∈ b.activeVals.slots ↔ 0 < (b.members v).slots.size
  firstSem : ∀ v, (b.members v).first = (b.members v).slots[0]?

def insertEntry (b : IndexedConflictBucket X Y) (x : X) (v : Y) : IndexedConflictBucket X Y :=
  let p := b.members v
  ⟨Function.update b.members v (p.pushFresh x),
    if p.slots.size=0 then b.activeVals.pushFresh v else b.activeVals⟩

/-- The outer caller supplies the active entry's recorded value, so the sole-member
case has known member position zero. -/
def retractEntry (b : IndexedConflictBucket X Y) (x : X) (v : Y) : IndexedConflictBucket X Y :=
  let p := b.members v
  if p.slots.size=1 then
    match b.activeVals.pos v with
    | none => b
    | some j => ⟨Function.update b.members v Packed.empty, b.activeVals.eraseAt v j⟩
  else match p.pos x with
    | none => b
    | some i => ⟨Function.update b.members v (p.eraseAt x i), b.activeVals⟩

def extractConflictWitness (b : IndexedConflictBucket X Y) : Option (X × X) :=
  match b.activeVals.slots[0]?, b.activeVals.slots[1]? with
  | some v, some w => match (b.members v).first, (b.members w).first with
    | some x, some y => some (x,y)
    | _, _ => none
  | _, _ => none

omit [DecidableEq X] [DecidableEq Y] in
theorem empty_represents : (empty : IndexedConflictBucket X Y).Represents (fun _ => none) := by
  constructor <;> simp [empty,Packed.empty,Packed.Correct]

theorem insert_represents {b : IndexedConflictBucket X Y} {e : X → Option Y}
    (h : b.Represents e) (x : X) (v : Y) (free : e x=none) :
    (b.insertEntry x v).Represents (Function.update e x (some v)) := by
  have nox : x ∉ (b.members v).slots := by simp [h.memberSem,free]
  have miss : (b.members v).pos x=none := by
    cases eq : (b.members v).pos x with
    | none => rfl
    | some i => exact False.elim (nox ((Packed.mem_iff_pos (h.memberIndex v) x).2 ⟨i,eq⟩))
  have noVal (z : (b.members v).slots.size=0) : b.activeVals.pos v=none := by
    cases eq : b.activeVals.pos v with
    | none => rfl
    | some i =>
      have := (h.valueSem v).1 ((Packed.mem_iff_pos h.valueIndex v).2 ⟨i,eq⟩)
      omega
  constructor
  · intro w
    by_cases eq : w=v <;> simp [insertEntry,eq,h.memberIndex,
      Packed.push_correct (h.memberIndex v) miss]
  · by_cases z : (b.members v).slots.size=0
    · simpa [insertEntry,z] using Packed.push_correct h.valueIndex (noVal z)
    · simpa [insertEntry,z] using h.valueIndex
  · intro y w
    by_cases eq : w=v <;> by_cases yx : y=x <;>
      simp [insertEntry,Packed.pushFresh,eq,yx,h.memberSem,free]; grind
  · intro w
    by_cases eq : w=v <;> by_cases z : (b.members v).slots.size=0 <;>
      simp [insertEntry,Packed.pushFresh,eq,z,h.valueSem]; omega

  · intro w
    by_cases eq : w=v
    · simpa [insertEntry,eq] using Packed.push_first (b.members v) x (h.firstSem v)
    · simpa [insertEntry,eq] using h.firstSem w

theorem retract_represents {b : IndexedConflictBucket X Y} {e : X → Option Y}
    (h : b.Represents e) {x : X} {v : Y} (live : e x=some v) :
    (b.retractEntry x v).Represents (Function.update e x none) := by
  have mem := (h.memberSem x v).2 live
  obtain ⟨i,idx⟩ := (Packed.mem_iff_pos (h.memberIndex v) x).1 mem
  have ib := (Array.getElem?_eq_some_iff.mp (((h.memberIndex v) x i).1 idx)).1
  have active := (h.valueSem v).2 (by omega)
  obtain ⟨j,valIdx⟩ := (Packed.mem_iff_pos h.valueIndex v).1 active
  obtain ⟨ok,sz,msem⟩ := Packed.erase_spec (h.memberIndex v) idx
  obtain ⟨vok,_,vsem⟩ := Packed.erase_spec h.valueIndex valIdx
  have normal : b.retractEntry x v =
      ⟨Function.update b.members v ((b.members v).eraseAt x i),
        if (b.members v).slots.size=1 then b.activeVals.eraseAt v j else b.activeVals⟩ := by
    by_cases one : (b.members v).slots.size=1
    · have he := Packed.singleton_erase_empty (h.memberIndex v) (h.firstSem v) idx one
      simp [retractEntry,one,valIdx,he]
    · simp [retractEntry,one,idx]
  rw [normal]
  constructor
  · intro w
    by_cases eq : w=v <;> simp [eq,ok,h.memberIndex]
  · split_ifs <;> first | assumption | exact h.valueIndex
  · intro y w
    by_cases eq : w=v <;> by_cases yx : y=x <;>
      simp [eq,yx,msem,h.memberSem,live]; grind
  · intro w
    by_cases eq : w=v
    · subst w
      by_cases one : (b.members v).slots.size=1
      · have zero : ((b.members v).eraseAt x i).slots.size=0 := by omega
        simp [one,vsem,zero]
      · have pos : 0 < ((b.members v).eraseAt x i).slots.size := by omega
        simp [one,pos,active]
    · by_cases one : (b.members v).slots.size=1 <;> simp [eq,one,vsem,h.valueSem]

  · intro w
    by_cases eq : w=v
    · simpa [eq] using Packed.erase_first (x := x) ib (h.firstSem v)
    · simpa [eq] using h.firstSem w

end IndexedConflictBucket

namespace Packed

variable {A : Type*}

theorem nodup {p : Packed A} (h : p.Correct) : p.slots.toList.Nodup := by
  apply List.nodup_iff_injective_getElem.mpr
  intro i j eq
  apply Fin.ext
  apply slots_unique h (Array.getElem?_eq_some_getElem _ i.val i.isLt)
  rw [Array.getElem?_eq_some_getElem p.slots j.val j.isLt]
  exact congrArg some eq.symm

end Packed

namespace IndexedConflictBucket

variable {X Y : Type*} [DecidableEq X] [DecidableEq Y]

theorem representative_swap {b : IndexedConflictBucket X Y} {e : X → Option Y}
    (h : b.Represents e) {x : X} {v : Y} (front : (b.members v).slots[0]?=some x)
    (two : 2 ≤ (b.members v).slots.size) :
    ((b.retractEntry x v).members v).first = (b.members v).slots[(b.members v).slots.size-1]? := by
  have pos := ((h.memberIndex v) x 0).2 front
  have n : (b.members v).slots.size ≠ 1 := by omega
  have l := Array.getElem?_eq_some_getElem (b.members v).slots ((b.members v).slots.size-1) (by omega)
  simp [retractEntry,n,pos,Packed.eraseAt,Ne.symm n,l]

def Conflict (e : X → Option Y) (x y : X) := ∃ v w, e x=some v ∧ e y=some w ∧ v ≠ w

omit [DecidableEq X] [DecidableEq Y] in
theorem witness_sound {b : IndexedConflictBucket X Y} {e : X → Option Y}
    (h : b.Represents e) {x y : X} (found : b.extractConflictWitness = some (x,y)) :
    Conflict e x y := by
  unfold extractConflictWitness at found
  simp only [h.firstSem] at found
  cases hv : b.activeVals.slots[0]? with
  | none => simp [hv] at found
  | some v =>
    cases hw : b.activeVals.slots[1]? with
    | none => simp [hv,hw] at found
    | some w =>
      cases hx : (b.members v).slots[0]? with
      | none => simp [hv,hw,hx] at found
      | some a =>
        cases hy : (b.members w).slots[0]? with
        | none => simp [hv,hw,hx,hy] at found
        | some z =>
          simp [hv,hw,hx,hy] at found
          obtain ⟨rfl,rfl⟩ := found
          refine ⟨v,w,(h.memberSem _ _).1 (Array.mem_of_getElem? hx),
            (h.memberSem _ _).1 (Array.mem_of_getElem? hy),?_⟩
          intro eq
          subst w
          have := Packed.slots_unique h.valueIndex hv hw
          omega

omit [DecidableEq X] [DecidableEq Y] in
theorem witness_complete {b : IndexedConflictBucket X Y} {e : X → Option Y}
    (h : b.Represents e) : (∃ x y, Conflict e x y) ↔ ∃ xy, b.extractConflictWitness = some xy := by
  constructor
  · rintro ⟨x,y,v,w,hx,hy,ne⟩
    have live {z : X} {a : Y} (mem : e z=some a) : a ∈ b.activeVals.slots := by
      obtain ⟨i,hi⟩ := Array.mem_iff_getElem?.1 ((h.memberSem z a).2 mem)
      have := (Array.getElem?_eq_some_iff.mp hi).1
      exact (h.valueSem a).2 (by omega)
    obtain ⟨i,hi⟩ := Array.mem_iff_getElem?.1 (live hx)
    obtain ⟨j,hj⟩ := Array.mem_iff_getElem?.1 (live hy)
    have ib := (Array.getElem?_eq_some_iff.mp hi).1
    have jb := (Array.getElem?_eq_some_iff.mp hj).1
    have ij : i ≠ j := by intro eq; subst j; grind
    have s0 := Array.getElem?_eq_some_getElem b.activeVals.slots 0 (by omega)
    have s1 := Array.getElem?_eq_some_getElem b.activeVals.slots 1 (by omega)
    have p0 := (h.valueSem _).1 (Array.mem_of_getElem? s0)
    have p1 := (h.valueSem _).1 (Array.mem_of_getElem? s1)
    have a0 := Array.getElem?_eq_some_getElem _ 0 p0
    have a1 := Array.getElem?_eq_some_getElem _ 0 p1
    exact ⟨((b.members b.activeVals.slots[0]).slots[0], (b.members b.activeVals.slots[1]).slots[0]),
      by simp only [extractConflictWitness,s0,s1,h.firstSem,a0,a1]⟩
  · rintro ⟨⟨x,y⟩,found⟩
    exact ⟨x,y,witness_sound h found⟩

theorem exact_member_slots [Fintype X] {b : IndexedConflictBucket X Y} {e : X → Option Y}
    (h : b.Represents e) (v : Y) : (b.members v).slots.size =
      ∑ x : X, if e x=some v then 1 else 0 := by
  have eq : (b.members v).slots.toList.toFinset = univ.filter (fun x => e x=some v) := by
    ext x
    simp [← h.memberSem]
  have cnt := List.toFinset_card_of_nodup (Packed.nodup (h.memberIndex v))
  rw [eq,card_filter] at cnt
  exact cnt.symm

theorem exact_space [Fintype X] [Fintype Y] {b : IndexedConflictBucket X Y} {e : X → Option Y}
    (h : b.Represents e) : (∑ v : Y, (b.members v).slots.size) =
      (univ.filter (fun x : X => (e x).isSome)).card ∧
      b.activeVals.slots.size ≤ ∑ v : Y, (b.members v).slots.size := by
  constructor
  · simp_rw [exact_member_slots h]
    rw [sum_comm,card_filter]
    apply sum_congr rfl
    intro x _
    cases hx : e x <;> simp
  · have eq : b.activeVals.slots.toList.toFinset = univ.filter (fun v => 0 < (b.members v).slots.size) := by
      ext v
      simp [← h.valueSem]
    have cnt := List.toFinset_card_of_nodup (Packed.nodup h.valueIndex)
    rw [eq,card_filter] at cnt
    rw [← Array.length_toList (xs := b.activeVals.slots), ← cnt]
    apply sum_le_sum
    intro v _
    split_ifs <;> omega

/-- Class ownership and one value per (state,test) are the semantic source of the
global space bound. A class partition is supplied by its authoritative entry table. -/
theorem global_member_slots {T C : Type*} [Fintype X] [Fintype Y] [Fintype C] [Fintype T]
    [DecidableEq C] (b : T → C → IndexedConflictBucket X Y) (entry : T → X → Option (C × Y))
    (rep : ∀ t c, (b t c).Represents (fun x => (entry t x).bind
      (fun p => if p.1=c then some p.2 else none))) :
    (∑ t : T, ∑ c : C, ∑ v : Y, ((b t c).members v).slots.size) =
      (∑ t : T, (univ.filter (fun x : X => (entry t x).isSome)).card) ∧
      (∑ t : T, (univ.filter (fun x : X => (entry t x).isSome)).card) ≤
        Fintype.card X * Fintype.card T := by
  constructor
  · apply sum_congr rfl
    intro t _
    simp_rw [(exact_space (rep t _)).1, card_filter]
    rw [sum_comm]
    apply sum_congr rfl
    intro x _
    cases eq : entry t x with
    | none => simp
    | some pair =>
      rcases pair with ⟨c,v⟩
      simp [apply_ite,eq_comm]
  · calc
      _ ≤ ∑ _ : T, Fintype.card X := sum_le_sum fun _ _ => card_le_univ _
      _ = _ := by simp [mul_comm]

/-- Removing state 0 swaps state 1 into its representative slot. Deleting the
last state of that value removes its active-value slot as well. -/
theorem three_state_replacement :
    let b := (((empty : IndexedConflictBucket (Fin 3) Bool).insertEntry 0 false).insertEntry 1 false).insertEntry 2 true
    b.extractConflictWitness = some (0,2) ∧
      (b.retractEntry 0 false).extractConflictWitness = some (1,2) ∧
      ((b.retractEntry 0 false).retractEntry 1 false).extractConflictWitness = none := by decide

end IndexedConflictBucket

/-! ## Min-sum routing through low-rank pair interfaces

The vectors are materialized at each step. Empty fibers have infinite cost.
An unrestricted function of the whole label tuple requires different structure;
the pairwise recurrence below uses exactly one interface edge at each step. -/

structure InterfaceLayer (k r : ℕ) where
  label : Fin k → Fin r
  cost : Fin k → ℕ

structure InterfaceStep (k r : ℕ) extends InterfaceLayer k r where
  crossing : Fin r → Fin r → ℕ

def foldMin (xs : List (WithTop ℕ)) := xs.foldr min ⊤

private theorem foldMin_le (xs : List (WithTop ℕ)) (m : ℕ) :
    foldMin xs ≤ m ↔ ∃ a ∈ xs, a ≤ m := by
  induction xs with
  | nil => simp [foldMin]
  | cons x xs ih => simpa [foldMin, min_le_iff] using
      (show x ≤ (m : WithTop ℕ) ∨ foldMin xs ≤ m ↔ x ≤ m ∨ ∃ a ∈ xs, a ≤ m by rw [ih])

def finiteMinimum {n : ℕ} (f : Fin n → WithTop ℕ) :=
  foldMin ((List.finRange n).map f)

theorem finiteMinimum_le {n : ℕ} (f : Fin n → WithTop ℕ) (m : ℕ) :
    finiteMinimum f ≤ m ↔ ∃ i, f i ≤ m := by
  simp [finiteMinimum,foldMin_le]

private theorem add_le_budget (a b : WithTop ℕ) (m : ℕ) :
    a+b ≤ m ↔ ∃ i j : ℕ, a ≤ i ∧ b ≤ j ∧ i+j ≤ m := by
  induction a using WithTop.recTopCoe <;> induction b using WithTop.recTopCoe <;> simp
  rename_i u v
  have eq : ((u : WithTop ℕ) + (v : WithTop ℕ) ≤ (m : WithTop ℕ)) ↔ u+v ≤ m := by exact_mod_cast Iff.rfl
  rw [eq]
  constructor
  · intro h
    exact ⟨u,le_rfl,v,le_rfl,h⟩
  · rintro ⟨i,j,hi,hj,hij⟩
    omega

def fiberTable {k r : ℕ} (v : InterfaceLayer k r) : Vector (WithTop ℕ) r :=
  Vector.ofFn fun y => finiteMinimum fun x => if v.label x=y then v.cost x else ⊤

private theorem fiber_affordable {k r : ℕ} (v : InterfaceLayer k r) (y : Fin r) (m : ℕ) :
    (fiberTable v)[y.val] ≤ m ↔ ∃ x, v.label x=y ∧ v.cost x ≤ m := by
  simp only [fiberTable, Vector.getElem_ofFn,finiteMinimum_le]
  apply exists_congr
  intro x
  by_cases eq : v.label x=y <;> simp [eq]

def routeTable {k r : ℕ} (first : InterfaceLayer k r) :
    List (InterfaceStep k r) → Vector (WithTop ℕ) r
  | [] => fiberTable first
  | s :: tail =>
    let previous := routeTable first tail
    let fiber := fiberTable s.toInterfaceLayer
    Vector.ofFn fun y => fiber[y.val] + finiteMinimum
      (fun a : Fin r => previous[a.val] + (s.crossing a y : ℕ))

/-- Independent dense semantics: a raw state is chosen at every factor, including
the last one. The crossing reads the two endpoint labels only. -/
def pathCost {k r : ℕ} (first : InterfaceLayer k r) :
    List (InterfaceStep k r) → Fin r → ℕ → Prop
  | [], y, m => ∃ x, first.label x=y ∧ first.cost x=m
  | s::tail, y, m => ∃ x a d, s.label x=y ∧ pathCost first tail a d ∧
      m = s.cost x + (d + s.crossing a y)

theorem routeTable_exact {k r : ℕ} (first : InterfaceLayer k r) (ss : List (InterfaceStep k r))
    (y : Fin r) (m : ℕ) :
    (routeTable first ss)[y.val] ≤ m ↔ ∃ d ≤ m, pathCost first ss y d := by
  induction ss generalizing y m with
  | nil =>
    rw [routeTable,fiber_affordable]
    simp only [pathCost]
    constructor
    · rintro ⟨x,lab,cost⟩
      exact ⟨_,cost,x,lab,rfl⟩
    · rintro ⟨d,hd,x,lab,rfl⟩
      exact ⟨x,lab,hd⟩
  | cons s ss ih =>
    simp only [routeTable,Vector.getElem_ofFn,add_le_budget,finiteMinimum_le,fiber_affordable,
      ih,pathCost]
    constructor
    · rintro ⟨i,j,⟨x,lab,price⟩,⟨a,z,t,⟨d,hd,run⟩,ht,hz⟩,hij⟩
      have crossing : s.crossing a y ≤ t := by exact_mod_cast ht
      exact ⟨s.cost x+(d+s.crossing a y),by change s.cost x ≤ i at price; omega,x,a,d,lab,run,rfl⟩
    · rintro ⟨d,hd,x,a,z,lab,run,rfl⟩
      exact ⟨s.cost x,z+s.crossing a y,⟨x,lab,le_rfl⟩,
        ⟨a,z,s.crossing a y,⟨z,le_rfl,run⟩,le_rfl,le_rfl⟩,hd⟩

/-- Candidate evaluation domains of the two loops. Final readout and arithmetic
are distinct from raw-state fiber tests and pair transition evaluations. -/
def routeEvaluations (L k r : ℕ) :=
  Fintype.card (Fin L × Fin r × Fin k) + Fintype.card (Fin (L-1) × Fin r × Fin r)

theorem interface_routed_tree_path_exact_and_saving {k r : ℕ}
    (first : InterfaceLayer k r) (ss : List (InterfaceStep k r)) (m : ℕ) :
    (finiteMinimum (fun a : Fin r => (routeTable first ss)[a.val]) ≤ m ↔
      ∃ a d, d ≤ m ∧ pathCost first ss a d) ∧
    routeEvaluations (ss.length+1) k r = (ss.length+1)*r*k + ss.length*r^2 ∧
    (routeEvaluations 4 8 2 = 76 ∧ routeEvaluations 4 8 2 < 8^4) := by
  refine ⟨by simp [finiteMinimum_le,routeTable_exact], ?_, by decide⟩
  simp [routeEvaluations,pow_two,Nat.mul_assoc]

theorem small_rank_is_not_always_a_saving : 2^2 < routeEvaluations 2 2 1 := by decide

/-- Every transcript omitting a label tuple leaves two indistinguishable opaque
interactions with different minima. This applies to the zero-information branch
of an adaptive exact oracle algorithm just as it does to a fixed query set. -/
theorem opaque_tuple_read_obstruction {L r : ℕ} (read : Finset (Fin L → Fin r))
    (short : read.card < r^L) : ∃ f g : (Fin L → Fin r) → ℕ,
    (∀ a ∈ read, f a = g a) ∧ (∀ a, f a=1) ∧ ∃ a, g a=0 := by
  classical
  have miss : ∃ a, a ∉ read := by
    by_contra! all
    have eq : read = univ := Finset.eq_univ_of_forall all
    simp [eq] at short
  obtain ⟨a,ha⟩ := miss
  refine ⟨fun _ => 1, fun z => if z=a then 0 else 1,?_,fun _ => rfl,a,by simp⟩
  intro z hz
  have ne : z ≠ a := fun e => ha (e ▸ hz)
  simp [ne]

/-! ## Primitive operation counts

One primitive reads or writes one indexed-map key or one array element, or pops
one array tail. Lengths, record projections, comparisons and local arithmetic are
register operations. Updating the cached first member needs only values already
in registers. Dropping a singleton installs the shared empty bucket in one
directory write. Physical reclamation of backing storage is outside this model. -/

structure Counted (A : Type*) where
  value : A
  calls : ℕ

def primitive {A : Type*} (x : A) : Counted A := ⟨x,1⟩
def done {A : Type*} (x : A) : Counted A := ⟨x,0⟩
def after {A B : Type*} (a : Counted A) (next : A → Counted B) : Counted B :=
  let b := next a.value
  ⟨b.value,a.calls+b.calls⟩

namespace Packed

variable {A : Type*} [DecidableEq A]

def eraseProgram (p : Packed A) (x : A) (i : ℕ) : Counted (Packed A) :=
  if i+1=p.slots.size then
    after (primitive p.slots.pop) fun slots =>
    after (primitive (Function.update p.pos x none)) fun pos =>
    done ⟨slots,pos,if i=0 then none else p.first⟩
  else after (primitive p.slots[p.slots.size-1]?) fun tail => match tail with
    | none => done p
    | some y =>
      after (primitive (p.slots.setIfInBounds i y)) fun replaced =>
      after (primitive replaced.pop) fun slots =>
      after (primitive (Function.update p.pos y (some i))) fun loc =>
      after (primitive (Function.update loc x none)) fun pos =>
      done ⟨slots,pos,if i=0 then some y else p.first⟩

theorem erase_program_spec (p : Packed A) (x : A) (i : ℕ) :
    (p.eraseProgram x i).value=p.eraseAt x i ∧ (p.eraseProgram x i).calls ≤ 5 := by
  by_cases eq : i+1=p.slots.size
  · simp [eraseProgram,eraseAt,eq,after,primitive,done]
  · cases e : p.slots[p.slots.size-1]? <;> simp [eraseProgram,eraseAt,eq,after,primitive,done,e]

end Packed

namespace IndexedConflictBucket

variable {X Y : Type*} [DecidableEq X] [DecidableEq Y]

def retractProgram (b : IndexedConflictBucket X Y) (x : X) (v : Y) : Counted (IndexedConflictBucket X Y) :=
  after (primitive (b.members v)) fun p =>
  if p.slots.size=1 then
    after (primitive (b.activeVals.pos v)) fun found => match found with
      | none => done b
      | some j =>
        after (b.activeVals.eraseProgram v j) fun vals =>
        after (primitive (Function.update b.members v Packed.empty)) fun members =>
        done ⟨members,vals⟩
  else after (primitive (p.pos x)) fun found => match found with
    | none => done b
    | some i =>
      after (p.eraseProgram x i) fun remaining =>
      after (primitive (Function.update b.members v remaining)) fun members =>
      done ⟨members,b.activeVals⟩

def witnessProgram (b : IndexedConflictBucket X Y) : Counted (Option (X × X)) :=
  after (primitive b.activeVals.slots[0]?) fun first =>
  after (primitive b.activeVals.slots[1]?) fun second =>
  match first,second with
  | some v,some w =>
    after (primitive (b.members v)) fun p =>
    after (primitive (b.members w)) fun q =>
    done (match p.first,q.first with | some x,some y => some (x,y) | _,_ => none)
  | _,_ => done none

theorem indexed_conflict_bucket_invariants_and_o1_bounds {b : IndexedConflictBucket X Y}
    {e : X → Option Y} (h : b.Represents e) {x : X} {v : Y} (live : e x=some v) :
    (b.retractProgram x v).value = b.retractEntry x v ∧
    (b.retractEntry x v).Represents (Function.update e x none) ∧ (b.retractProgram x v).calls ≤ 8 ∧
    b.witnessProgram.value=b.extractConflictWitness ∧ b.witnessProgram.calls ≤ 4 := by
  have er : (b.retractProgram x v).value=b.retractEntry x v ∧ (b.retractProgram x v).calls ≤ 8 := by
    by_cases one : (b.members v).slots.size=1
    · cases idx : b.activeVals.pos v with
      | none => simp [retractProgram,retractEntry,after,primitive,done,one,idx]
      | some j =>
        obtain ⟨val,cost⟩ := b.activeVals.erase_program_spec v j
        simp [retractProgram,retractEntry,after,primitive,done,one,idx,val]
        omega
    · cases idx : (b.members v).pos x with
      | none => simp [retractProgram,retractEntry,after,primitive,done,one,idx]
      | some i =>
        obtain ⟨val,cost⟩ := (b.members v).erase_program_spec x i
        simp [retractProgram,retractEntry,after,primitive,done,one,idx,val]
        omega
  refine ⟨er.1,retract_represents h live,er.2,?_⟩
  cases hv : b.activeVals.slots[0]? <;> cases hw : b.activeVals.slots[1]? <;>
    simp [witnessProgram,extractConflictWitness,after,primitive,done,hv,hw]

end IndexedConflictBucket

/-- The actual coefficients in the completed square, including the zero-budget case. -/
theorem information_minimum_hard_budget {δ g gmin m L a B : ℝ} (hg : 0 < g) (hmin : 0 < gmin)
    (hm : 0 ≤ m) (hL : 0 ≤ L) (ha : 0 < a) (hB : 0 ≤ B)
    (info : (1-δ)*Real.log (1/δ) ≤ informationUpper g gmin m L a B) :
    let q := (g/gmin)*L*Real.sqrt (m/a)
    let s := (1-δ)*Real.log (1/δ) - (g/gmin)*Real.log (m+1)
    (max 0 ((Real.sqrt (q^2+g*s)-q)/g))^2 ≤ B := by
  dsimp only
  apply minimum_hard_budget_threshold hg (by positivity) hB
  have root : Real.sqrt (m*B/a) = Real.sqrt (m/a)*Real.sqrt B := by
    rw [← Real.sqrt_mul (div_nonneg hm ha.le)]
    congr 1
    ring
  unfold informationUpper at info
  rw [root] at info
  linarith

/-- Exhaustion of a hard budget bounds the expected cost used by the converse. -/
theorem expected_cost_of_pathwise_cap {Ω : Type*} [MeasurableSpace Ω] (μ : Measure Ω)
    [IsProbabilityMeasure μ] (C : Ω → ℝ) (B : ℝ) (hi : Integrable C μ)
    (cap : ∀ ω, C ω ≤ B) : (∫ ω, C ω ∂μ) ≤ B := by
  simpa using integral_mono hi (integrable_const (μ := μ) B) cap

theorem dense_path_assignment_count (distance k : ℕ) :
    Fintype.card (Fin (distance+1) → Fin k) = k^(distance+1) := by simp

namespace ConstructiveChordalEnvelope

variable {V : Type*} [DecidableEq V]

/-- Existing factors have their own invariant. In particular a live factor
straddling both exclusive halves forbids a split at its sole host. -/
def PreservesScopes (T : ConstructiveChordalEnvelope V) (scopes : Finset (Finset V)) :=
  ∀ s ∈ scopes, T.Hosts s

theorem absorb_and_record {T : ConstructiveChordalEnvelope V} {scopes : Finset (Finset V)}
    (live : T.PreservesScopes scopes) {i : ℕ} {s : Finset V} (hi : i < T.size) (sub : s ⊆ T.bag i) :
    T.PreservesScopes (insert s scopes) := by
  intro q hq
  rcases mem_insert.mp hq with rfl | hq
  · exact ⟨i,hi,sub⟩
  · exact live q hq

theorem attachment_keeps_scopes {T : ConstructiveChordalEnvelope V} {scopes : Finset (Finset V)}
    (live : T.PreservesScopes scopes) (p : ℕ) (b : Finset V) :
    (T.attach p b).PreservesScopes (insert b scopes) := by
  intro q hq
  rcases mem_insert.mp hq with rfl | hq
  · exact ⟨T.size,by simp [attach],by simp [attach]⟩
  · obtain ⟨i,hi,sub⟩ := live q hq
    exact ⟨i,by change i < T.size+1; omega,by simpa [attach,hi.ne] using sub⟩

omit [DecidableEq V] in
theorem split_keeps_scopes {T : ConstructiveChordalEnvelope V} {scopes : Finset (Finset V)}
    (live : T.PreservesScopes scopes) {v : ℕ} (hv : v < T.size) (A B : Finset V) (right : ℕ → Bool)
    (route : ∀ s ∈ scopes, s ⊆ T.bag v → s ⊆ A ∨ s ⊆ B ∨ ∃ j < T.size, j ≠ v ∧ s ⊆ T.bag j) :
    (T.splitBag v A B right).PreservesScopes scopes := by
  intro s hs
  have keep {i : ℕ} (hi : i < T.size) (ne : i ≠ v) (sub : s⊆T.bag i) :
      (T.splitBag v A B right).Hosts s := by
    have h₁ : liftNode v i ≠ v := by unfold liftNode; split_ifs <;> omega
    have h₂ : liftNode v i ≠ v+1 := by unfold liftNode; split_ifs <;> omega
    exact ⟨liftNode v i,by change liftNode v i < T.size+1; unfold liftNode; split_ifs <;> omega,
      by simpa [splitBag,h₁,h₂,collapse_lift] using sub⟩
  obtain ⟨i,hi,sub⟩ := live s hs
  by_cases e : i=v
  · subst i
    rcases route s hs sub with left | rightHalf | ⟨j,hj,ne,sub'⟩
    · exact ⟨v,by change v < T.size+1; omega,by simpa [splitBag] using left⟩
    · exact ⟨v+1,by change v+1 < T.size+1; omega,by simpa [splitBag] using rightHalf⟩
    · exact keep hj ne sub'
  · exact keep hi e sub

/-- A discovery history retains every installed factor scope. A split gives a
local placement for each previously hosted factor or identifies another live host. -/
inductive FactorHistory (w : ℕ) : ConstructiveChordalEnvelope V → Finset (Finset V) → Prop
  | start (b : Finset V) (bound : b.card ≤ w+1) : FactorHistory w (rootBag b) ∅
  | absorb {T scopes} (history : FactorHistory w T scopes) (i : ℕ) (s : Finset V)
      (live : i < T.size) (host : s ⊆ T.bag i) : FactorHistory w T (insert s scopes)
  | attach {T scopes} (history : FactorHistory w T scopes) (p : ℕ) (C F : Finset V)
      (step : Discovery w T (T.attach p (C∪F))) :
      FactorHistory w (T.attach p (C∪F)) (insert (C∪F) scopes)
  | split {T scopes} (history : FactorHistory w T scopes) (v : ℕ) (A B : Finset V) (right : ℕ → Bool)
      (hv : v < T.size) (step : Discovery w T (T.splitBag v A B right))
      (route : ∀ s ∈ scopes, s ⊆ T.bag v → s ⊆ A ∨ s ⊆ B ∨ ∃ j < T.size, j ≠ v ∧ s ⊆ T.bag j) :
      FactorHistory w (T.splitBag v A B right) scopes

theorem factor_history_sound {T : ConstructiveChordalEnvelope V} {w : ℕ} {scopes : Finset (Finset V)}
    (history : FactorHistory w T scopes) : T.Valid w ∧ T.PreservesScopes scopes := by
  induction history with
  | start b hw => exact ⟨root_valid b hw,by intro s hs; simp at hs⟩
  | absorb _ _ _ hi sub ih => exact ⟨ih.1,absorb_and_record ih.2 hi sub⟩
  | attach _ p C F step ih => exact ⟨discovery_step_valid ih.1 step,attachment_keeps_scopes ih.2 p (C∪F)⟩
  | split _ _ A B right hv step route ih =>
    exact ⟨discovery_step_valid ih.1 step,split_keeps_scopes ih.2 hv A B right route⟩

/-- Completeness as a representation grammar: replay the bags of any supplied
width-bounded decomposition in parent-first order. The theorem has no online
oracle for the correct decomposition of a future stream. -/
theorem replay_any_decomposition {T : ConstructiveChordalEnvelope V} {w : ℕ}
    (h : T.Valid w) : ∀ n, 0 < n → n ≤ T.size → ∃ U,
      Relation.ReflTransGen (Discovery w) (rootBag (T.bag 0)) U ∧ U.size=n ∧
      (∀ i < n, U.bag i=T.bag i) ∧ (∀ i < n, 0 < i → U.parent i=T.parent i) := by
  intro n
  induction n with
  | zero => omega
  | succ n ih =>
    intro _ hn
    by_cases z : n=0
    · subst n
      refine ⟨rootBag (T.bag 0),.refl,rfl,?_,?_⟩
      · intro i hi
        obtain rfl : i=0 := by omega
        rfl
      · intro i hi pos
        omega
    · obtain ⟨U,steps,sz,bag,par⟩ := ih (by omega) (by omega)
      let p := T.parent n
      have psmall : p<n := h.rooted n (by omega) (by omega)
      let C := T.bag n ∩ T.bag p
      let F := T.bag n \ T.bag p
      have cover : C∪F=T.bag n := by ext x; simp [C,F]
      have sep : C⊆U.bag p := by rw [bag p psmall]; exact inter_subset_right
      have fresh : ∀ i < U.size, Disjoint F (U.bag i) := by
        intro i hi
        have ilt : i<n := by omega
        rw [bag i ilt,Finset.disjoint_left]
        intro x xf xi
        obtain ⟨xn,xp⟩ := mem_sdiff.mp xf
        exact xp (h.separator ilt (by omega) xi xn)
      have ws : (C∪F).card ≤ w+1 := by rw [cover]; exact h.width n (by omega)
      refine ⟨U.attach p (C∪F),steps.tail (.attachment U p C F (by omega) sep fresh ws),by simp [attach,sz],?_,?_⟩
      · intro i hi
        by_cases e : i=n
        · simp [attach,sz,e,cover]
        · simp [attach,sz,e,bag i (by omega)]
      · intro i hi hp
        by_cases e : i=n
        · simp [attach,sz,e,p]
        · simp [attach,sz,e,par i (by omega) hp]

end ConstructiveChordalEnvelope

namespace ConstructiveChordalEnvelope

variable {V : Type*}

theorem later_neighbors_form_clique {T : ConstructiveChordalEnvelope V} {w : ℕ} (h : T.Valid w)
    {x y z : V} {a b c : ℕ} (hx : T.firstBag x b) (hy : T.firstBag y a) (hz : T.firstBag z c)
    (ab : a ≤ b) (cb : c ≤ b) (xy : T.edge x y) (xz : T.edge x z) (ne : y ≠ z) :
    T.edge y z ∧ (T.bag b).card ≤ w+1 :=
  ⟨⟨ne,b,hx.1,reverse_bag_order_zero_fill h hx hy ab xy,reverse_bag_order_zero_fill h hx hz cb xz⟩,
    h.width b hx.1⟩

/-- A split refines the chronological order of first occurrences. It can break
ties within one original bag without reversing the order of different bags. -/
theorem first_occurrence_after_split {T : ConstructiveChordalEnvelope V} {v j : ℕ}
    {A B : Finset V} [DecidableEq V] (bags : T.bag v=A∪B) (right : ℕ → Bool)
    (hv : v<T.size) {x : V} (first : (T.splitBag v A B right).firstBag x j) :
    T.firstBag x (collapse v j) := by
  obtain ⟨bound,hx,before⟩ := first
  change j < T.size+1 at bound
  refine ⟨by unfold collapse; split_ifs <;> omega,?_,?_⟩
  · by_cases e : j=v
    · subst j; simp [splitBag] at hx; simp [collapse,bags,hx]
    · by_cases e' : j=v+1
      · subst j; simp [splitBag] at hx; simp [collapse,bags,hx]
      · simpa [splitBag,e,e'] using hx
  · intro i hi xi
    by_cases e : i=v
    · subst i
      have lt : v+1 < j := by unfold collapse at hi; split_ifs at hi <;> omega
      rw [bags] at xi
      rcases mem_union.mp xi with xa | xb
      · exact before v (by omega) (by simpa [splitBag] using xa)
      · exact before (v+1) lt (by simpa [splitBag] using xb)
    · have old : liftNode v i < j := by unfold liftNode collapse at *; split_ifs at * <;> omega
      have h₁ : liftNode v i ≠ v := by unfold liftNode; split_ifs <;> omega
      have h₂ : liftNode v i ≠ v+1 := by unfold liftNode; split_ifs <;> omega
      exact before _ old (by simpa [splitBag,h₁,h₂,collapse_lift] using xi)

theorem graph_clique_forbids_width [DecidableEq V] (G : V → V → Prop) (K : Finset V) (w : ℕ)
    (large : K.card=w+2) (clique : ∀ x ∈ K, ∀ y ∈ K, x ≠ y → G x y)
    (T : ConstructiveChordalEnvelope V) (covers : ∀ x y, G x y → T.edge x y) : ¬ T.Valid w :=
  fun h => chordal_clique_width_obstruction h large (fun x hx y hy ne => covers x y (clique x hx y hy ne))

/-- Two different endpoint variables can meet at an interior host. Only a variable
required at both endpoints must occur on the whole path. -/
theorem interior_host_for_different_endpoints :
    ∃ T : ConstructiveChordalEnvelope Bool, T.Valid 1 ∧
      T.treePath 0 2 = {0,1,2} ∧ ({false,true} : Finset Bool) ⊆ T.bag 1 ∧
      false ∉ T.bag 2 ∧ true ∉ T.bag 0 := by
  let T : ConstructiveChordalEnvelope Bool := ⟨3,Nat.pred,fun
    | 0 => {false}
    | 1 => {false,true}
    | _ => {true}⟩
  refine ⟨T,?_,by decide,by decide,by decide,by decide⟩
  refine ⟨by decide,?_,?_,?_⟩
  · intro j _ pos
    change j-1 < j
    omega
  · intro j hj
    change j < 3 at hj
    interval_cases j <;> decide
  · intro i j x hij hj xi xj
    change j < 3 at hj
    have hi : i < 3 := hij.trans hj
    interval_cases i <;> interval_cases j <;> cases x <;> simp_all [T]

/-- Even a triangle-free graph can obstruct width one. Choose the cycle vertex
with the latest first bag: its two cycle neighbors must both be in that bag. -/
def cycleEdge (x y : Fin 4) := y=x+1 ∨ y=x+3

theorem four_cycle_triangle_free : ∀ x y z : Fin 4, cycleEdge x y → cycleEdge y z → ¬ cycleEdge x z := by
  unfold cycleEdge; decide

theorem four_cycle_width_obstruction (T : ConstructiveChordalEnvelope (Fin 4))
    (edges : ∀ x y, cycleEdge x y → T.edge x y) : ¬ T.Valid 1 := by
  intro valid
  have live (x : Fin 4) : ∃ b, T.firstBag x b := by
    obtain ⟨_,i,hi,hx,_⟩ := edges x (x+1) (Or.inl rfl)
    exact exists_firstBag ⟨i,hi,hx⟩
  choose birth hb using live
  obtain ⟨x,_,last⟩ := Finset.exists_max_image (univ : Finset (Fin 4)) birth univ_nonempty
  have inBag (y : Fin 4) (adj : cycleEdge x y) : y ∈ T.bag (birth x) :=
    reverse_bag_order_zero_fill valid (hb x) (hb y) (last y (mem_univ _)) (edges x y adj)
  have sub : ({x,x+1,x+3} : Finset (Fin 4)) ⊆ T.bag (birth x) := by
    intro z hz
    simp only [mem_insert,mem_singleton] at hz
    rcases hz with rfl | rfl | rfl
    · exact (hb _).2.1
    · exact inBag _ (Or.inl rfl)
    · exact inBag _ (Or.inr rfl)
  have large : ∀ j : Fin 4, ({j,j+1,j+3} : Finset (Fin 4)).card=3 := by decide
  have bound := (card_le_card sub).trans (valid.width _ (hb x).1)
  rw [large] at bound
  omega

end ConstructiveChordalEnvelope

namespace GuardIndex

variable {I : Type*} {U : ℕ}

def registerBlocks (i : I) (old : DyadicBlock → List I) :
    List DyadicBlock → DyadicBlock → List I
  | [] => old
  | b::bs =>
    let tail := registerBlocks i old bs
    Function.update tail b (i :: tail b)

private theorem register_blocks_iff (i j : I) (old : DyadicBlock → List I)
    (bs : List DyadicBlock) (q : DyadicBlock) :
    j ∈ registerBlocks i old bs q ↔ (j=i ∧ q ∈ bs) ∨ j ∈ old q := by
  induction bs with
  | nil => simp [registerBlocks]
  | cons b bs ih =>
    by_cases eq : q=b
    · subst b; simp [registerBlocks,ih]; grind
    · simp [registerBlocks,eq,ih]

/-- Insert exactly the point key or canonical blocks of the registered guard. -/
def register (idx : GuardIndex U I) (i : I) (g : WriteGuard U) : GuardIndex U I where
  equality := match g.equalityKey with
    | none => idx.equality
    | some k => Function.update idx.equality k (i :: idx.equality k)
  ranges := registerBlocks i idx.ranges g.blocks

def build (g : I → WriteGuard U) : List I → GuardIndex U I
  | [] => ⟨fun _ => [], fun _ => []⟩
  | i::is => (build g is).register i (g i)

theorem build_correct (g : I → WriteGuard U) (ids : List I) (i : I) :
    (∀ k, i ∈ (build g ids).equality k ↔ i ∈ ids ∧ (g i).equalityKey=some k) ∧
    (∀ b, i ∈ (build g ids).ranges b ↔ i ∈ ids ∧ b ∈ (g i).blocks) := by
  induction ids with
  | nil => simp [build]
  | cons j ids ih =>
    constructor
    · intro k
      cases hkey : (g j).equalityKey with
      | none => simp [build,register,hkey,ih.1]; grind
      | some q => by_cases eq : k=q <;> simp [build,register,hkey,eq,ih.1] <;> grind
    · intro b
      simp [build,register,register_blocks_iff,ih.2]
      grind

private theorem cover_nodup (d lo hi : ℕ) : (dyadicCover d lo hi).Nodup := by
  induction d generalizing lo hi with
  | zero => simp [dyadicCover]
  | succ d ih =>
    by_cases h : lo < hi
    · rw [dyadicCover, ite_eq_left h, List.nodup_append]
      refine ⟨?_, (ih _ _).map (fun _ _ e => DyadicBlock.twice.inj e), ?_⟩
      · unfold fringe
        split_ifs <;> simp_all
        omega
      · intro x hx z hx' eq
        subst z
        obtain ⟨b,_,rfl⟩ := List.mem_map.mp hx'
        exact fringe_twice _ _ _ hx
    · simp [dyadicCover,h]

private theorem register_blocks_value (i : I) (old : DyadicBlock → List I)
    (bs : List DyadicBlock) (unique : bs.Nodup) (q : DyadicBlock) :
    registerBlocks i old bs q = if q ∈ bs then i :: old q else old q := by
  induction bs with
  | nil => simp [registerBlocks]
  | cons b bs ih =>
    obtain ⟨fresh,tail⟩ := List.nodup_cons.mp unique
    by_cases eq : q = b
    · subst q; simp [registerBlocks,ih tail,fresh]
    · simp [registerBlocks,eq,ih tail]

/-- A guard contributes once per key or dyadic block. Repeated input IDs
register again, so distinctness of the input is the posting uniqueness premise. -/
theorem build_postings_nodup (g : I → WriteGuard U) (ids : List I) (unique : ids.Nodup) :
    (∀ k, ((build g ids).equality k).Nodup) ∧ (∀ b, ((build g ids).ranges b).Nodup) := by
  induction ids with
  | nil => simp [build]
  | cons i ids ih =>
    obtain ⟨fresh,tail⟩ := List.nodup_cons.mp unique
    obtain ⟨eqs,ranges⟩ := ih tail
    constructor
    · intro k
      have absent : i ∉ (build g ids).equality k :=
        fun hm => fresh (((build_correct g ids i).1 k).mp hm).1
      cases key : (g i).equalityKey with
      | none => simpa [build,register,key] using eqs k
      | some j =>
        by_cases e : k = j
        · subst j; simp [build,register,key,absent,eqs]
        · simpa [build,register,key,e] using eqs k
    · intro b
      have blocks : (g i).blocks.Nodup := by
        cases g i <;> simp [WriteGuard.blocks,cover_nodup]
      have absent : i ∉ (build g ids).ranges b :=
        fun hm => fresh (((build_correct g ids i).2 b).mp hm).1
      change (registerBlocks i _ (g i).blocks b).Nodup
      rw [register_blocks_value _ _ _ blocks]
      split <;> simp [absent,ranges]

/-- Deduplicated mathematical set of emitted verifier IDs. The earlier read-work
identity prices duplicate visits before deduplication across distinct writes. -/
def affected [DecidableEq I] (idx : GuardIndex U I) (writes : Finset (Fin U)) :=
  writes.biUnion (fun k => (idx.probe k).toFinset)

theorem generated_affected_iff [DecidableEq I] (g : I → WriteGuard U) (ids : List I)
    (writes : Finset (Fin U)) (i : I) :
    i ∈ (build g ids).affected writes ↔ i ∈ ids ∧ ∃ k ∈ writes, (g i).stabbed k := by
  simp only [affected,mem_biUnion,List.mem_toFinset,probe,List.mem_append,List.mem_flatMap,
    (build_correct g ids i).1,(build_correct g ids i).2]
  constructor
  · rintro ⟨k,hk,eq | range⟩
    · exact ⟨eq.1,k,hk,(guard_posting_iff _ _).1 (Or.inl eq.2)⟩
    · obtain ⟨b,hb,hi,hit⟩ := range
      exact ⟨hi,k,hk,(guard_posting_iff _ _).1 (Or.inr ⟨b,hb,hit⟩)⟩
  · rintro ⟨hi,k,hk,hit⟩
    refine ⟨k,hk,?_⟩
    rcases (guard_posting_iff _ _).2 hit with eq | ⟨b,hb,range⟩
    · exact Or.inl ⟨hi,eq⟩
    · exact Or.inr ⟨b,hb,hi,range⟩

end GuardIndex

namespace GuardIndex

variable {I : Type*} [DecidableEq I] {U : ℕ}

/-- The result is an indexed set. Emitting an already-present ID still charges
one write. Posting iteration, like the other traversals, keeps its cursor in registers. -/
def emit (seen : I → Bool) : List I → Counted (I → Bool)
  | [] => done seen
  | i::tail => after (primitive (Function.update seen i true)) fun next => emit next tail

theorem emit_spec (seen : I → Bool) (ids : List I) :
    (∀ i, (emit seen ids).value i = true ↔ seen i=true ∨ i ∈ ids) ∧
    (emit seen ids).calls=ids.length := by
  induction ids generalizing seen with
  | nil => simp [emit,done]
  | cons j ids ih =>
    obtain ⟨values,cost⟩ := ih (Function.update seen j true)
    refine ⟨?_,by simp [emit,after,primitive,cost,Nat.add_comm]⟩
    intro i
    by_cases eq : i=j <;> simp [emit,after,primitive,values,eq]

def visitBlocks (idx : GuardIndex U I) (seen : I → Bool) :
    List DyadicBlock → Counted (I → Bool)
  | [] => done seen
  | b::tail => after (primitive (idx.ranges b)) fun posting =>
    after (emit seen posting) fun next => visitBlocks idx next tail

theorem visit_blocks_spec (idx : GuardIndex U I) (seen : I → Bool) (bs : List DyadicBlock) :
    (∀ i, (visitBlocks idx seen bs).value i = true ↔ seen i=true ∨ i ∈ bs.flatMap idx.ranges) ∧
    (visitBlocks idx seen bs).calls = bs.length + (bs.flatMap idx.ranges).length := by
  induction bs generalizing seen with
  | nil => simp [visitBlocks,done]
  | cons b bs ih =>
    obtain ⟨values,cost⟩ := ih (emit seen (idx.ranges b)).value
    obtain ⟨emitted,ec⟩ := emit_spec seen (idx.ranges b)
    constructor
    · intro i
      simp [visitBlocks,after,primitive,values,emitted,or_assoc]
    · simp [visitBlocks,after,primitive,cost,ec]
      omega

def visitKey (idx : GuardIndex U I) (k : Fin U) (seen : I → Bool) : Counted (I → Bool) :=
  after (primitive (idx.equality k)) fun posting =>
  after (emit seen posting) fun next => visitBlocks idx next (ancestors (Nat.log 2 U+1) k.val)

theorem visit_key_spec (idx : GuardIndex U I) (k : Fin U) (seen : I → Bool) :
    (∀ i, (visitKey idx k seen).value i=true ↔ seen i=true ∨ i ∈ idx.probe k) ∧
    (visitKey idx k seen).calls = idx.readWork k := by
  obtain ⟨emitted,ec⟩ := emit_spec seen (idx.equality k)
  obtain ⟨values,cost⟩ := visit_blocks_spec idx (emit seen (idx.equality k)).value
    (ancestors (Nat.log 2 U+1) k.val)
  constructor
  · intro i
    simp [visitKey,after,primitive,values,emitted,probe,or_assoc]
  · simp [visitKey,after,primitive,ec,cost,readWork,Nat.add_assoc]

def generate (idx : GuardIndex U I) (seen : I → Bool) : List (Fin U) → Counted (I → Bool)
  | [] => done seen
  | k::ks => after (visitKey idx k seen) fun next => generate idx next ks

theorem generation_work_with_dedup (idx : GuardIndex U I) (seen : I → Bool) (writes : List (Fin U)) :
    (∀ i, (generate idx seen writes).value i=true ↔ seen i=true ∨ ∃ k ∈ writes, i ∈ idx.probe k) ∧
    (generate idx seen writes).calls = (writes.map idx.readWork).sum := by
  induction writes generalizing seen with
  | nil => simp [generate,done]
  | cons k ks ih =>
    obtain ⟨values,cost⟩ := ih (visitKey idx k seen).value
    obtain ⟨emitted,ec⟩ := visit_key_spec idx k seen
    constructor
    · intro i
      simp [generate,after,values,emitted,or_assoc]
    · simp [generate,after,cost,ec]

end GuardIndex

/-- Store all results of a metered vector traversal before reading either the
values or their counters. This prevents an implicit recursive prefix recomputation. -/
def countedTabulate {A : Type*} {n : ℕ} (f : Fin n → Counted A) : Counted (Vector A n) :=
  let entries := Vector.ofFn f
  ⟨Vector.ofFn (fun i => entries[i.val].value), ∑ i : Fin n, entries[i.val].calls⟩

def countedMin {n : ℕ} (f : Fin n → WithTop ℕ) : Counted (WithTop ℕ) :=
  after (countedTabulate (fun i => primitive (f i))) fun table =>
    done (finiteMinimum (fun i : Fin n => table[i.val]))

theorem countedMin_spec {n : ℕ} (f : Fin n → WithTop ℕ) :
    (countedMin f).value = finiteMinimum f ∧ (countedMin f).calls = n := by
  simp [countedMin,countedTabulate,after,done,primitive]

def countedFiber {k r : ℕ} (v : InterfaceLayer k r) : Counted (Vector (WithTop ℕ) r) :=
  countedTabulate fun y => countedMin (fun x => if v.label x=y then v.cost x else ⊤)

theorem countedFiber_spec {k r : ℕ} (v : InterfaceLayer k r) :
    (countedFiber v).value=fiberTable v ∧ (countedFiber v).calls=r*k := by
  simp [countedFiber,countedTabulate,fiberTable,(countedMin_spec _).1,(countedMin_spec _).2]

def countedRoute {k r : ℕ} (first : InterfaceLayer k r) :
    List (InterfaceStep k r) → Counted (Vector (WithTop ℕ) r)
  | [] => countedFiber first
  | s::ss =>
    after (countedRoute first ss) fun previous =>
    after (countedFiber s.toInterfaceLayer) fun fiber =>
    countedTabulate fun y : Fin r =>
      after (countedMin (fun a : Fin r => previous[a.val] + (s.crossing a y : ℕ))) fun m =>
      done (fiber[y.val]+m)

theorem executed_route_count {k r : ℕ} (first : InterfaceLayer k r) (ss : List (InterfaceStep k r)) :
    (countedRoute first ss).value = routeTable first ss ∧
    (countedRoute first ss).calls = routeEvaluations (ss.length+1) k r := by
  induction ss with
  | nil => simpa [countedRoute,routeTable,routeEvaluations] using countedFiber_spec first
  | cons s ss ih =>
    simp [countedRoute,routeTable,after,done,countedTabulate,(countedFiber_spec _).1,
      (countedFiber_spec _).2,(countedMin_spec _).1,(countedMin_spec _).2,ih.1,ih.2,
      routeEvaluations]
    ring

end AlayaFormal.JointExecution.ConstructiveBridge
