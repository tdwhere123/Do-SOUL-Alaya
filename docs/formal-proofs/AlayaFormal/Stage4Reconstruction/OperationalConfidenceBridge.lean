module

public import Mathlib

@[expose] public section

namespace AlayaFormal.Stage4Reconstruction.OperationalConfidenceBridge

/-! Finite operational experiments. Histories and arm samples are newest first.
The likelihood ratio is a supermartingale on the closed simplex. Exactly unit
mean requires support for all predictions. An empty sample identifies no column. -/

noncomputable section

open Finset Filter Topology

variable {K A : ℕ}

def Simplex {Y : Type} [Fintype Y] (p : Y → ℝ) : Prop :=
  (∀ y, 0 ≤ p y) ∧ ∑ y, p y = 1

section Independence

variable {Y : Type} {N : ℕ}

def transcriptProb (p : Y → ℝ) (event : Finset (Fin N → Y)) : ℝ :=
  ∑ ω ∈ event, ∏ t, p (ω t)

theorem n1_transcriptProb_continuous (event : Finset (Fin N → Y)) :
    Continuous (fun p => transcriptProb p event) := by
  unfold transcriptProb
  fun_prop

def binaryKernel (η : ℝ) (y : Bool × Bool) : ℝ :=
  if y.1 = y.2 then 1/4 + η else 1/4 - η

def Coupled (p : Bool × Bool → ℝ) : Prop :=
  p (true, true) ≠ (∑ b, p (true, b)) * ∑ b, p (b, true)

theorem n1_binary_simplex {η : ℝ} (hl : 0 ≤ η) (hu : η < 1/4) :
    Simplex (binaryKernel η) := by
  constructor
  · intro y
    unfold binaryKernel
    split <;> linarith
  · rw [Fintype.sum_prod_type]
    simp [binaryKernel]
    ring

theorem n1_independent_uniform (a b : Bool) :
    binaryKernel 0 (a,b) = 1/4 ∧
    binaryKernel 0 (a,b) = (∑ y, binaryKernel 0 (a,y)) * ∑ x, binaryKernel 0 (x,b) := by
  simp [binaryKernel]
  norm_num

theorem n1_coupled {η : ℝ} (h : η ≠ 0) : Coupled (binaryKernel η) := by
  simp [Coupled, binaryKernel]
  intro he
  apply h
  linarith

theorem n1_kernel_limit : Tendsto binaryKernel (𝓝 0) (𝓝 (binaryKernel 0)) := by
  apply Continuous.continuousAt
  apply continuous_pi
  intro y
  unfold binaryKernel
  split <;> fun_prop

theorem n1_no_finite_exact_independence_certifier (event : Finset (Fin N → Bool × Bool))
    {δ ε : ℝ} (accept : 1 - δ ≤ transcriptProb (binaryKernel 0) event) (he : 0 < ε) :
    ∃ η ∈ Set.Ioo (0 : ℝ) (1/4), Simplex (binaryKernel η) ∧ Coupled (binaryKernel η) ∧
      1 - δ - ε ≤ transcriptProb (binaryKernel η) event := by
  have hc := (n1_transcriptProb_continuous event).continuousAt.tendsto.comp n1_kernel_limit
  have hp : ∀ᶠ η in 𝓝 (0 : ℝ), 1 - δ - ε < transcriptProb (binaryKernel η) event :=
    hc.eventually (lt_mem_nhds (by linarith))
  have hl' : ∀ᶠ η in 𝓝[>] (0 : ℝ), 0 < η := self_mem_nhdsWithin
  have hu' : ∀ᶠ η in 𝓝 (0 : ℝ), η < 1/4 := gt_mem_nhds (by norm_num)
  obtain ⟨η, hh, hl, hu⟩ := ((hp.filter_mono nhdsWithin_le_nhds).and
    (hl'.and (hu'.filter_mono nhdsWithin_le_nhds))).exists
  exact ⟨η, ⟨hl, hu⟩, n1_binary_simplex hl.le hu, n1_coupled hl.ne', hh.le⟩

theorem n1_anytime_stopping_prefix (event : Finset (Fin N → Bool × Bool))
    {δ ε : ℝ} (accept : 1 - δ - ε/2 ≤ transcriptProb (binaryKernel 0) event) (he : 0 < ε) :
    ∃ η ∈ Set.Ioo (0 : ℝ) (1/4), Simplex (binaryKernel η) ∧ Coupled (binaryKernel η) ∧
      1 - δ - ε ≤ transcriptProb (binaryKernel η) event := by
  obtain ⟨η, hi, hs, hc, hp⟩ := n1_no_finite_exact_independence_certifier event
    (δ := δ + ε/2) (ε := ε/2) (by linarith) (by linarith)
  exact ⟨η, hi, hs, hc, by linarith⟩

theorem n1_single_draw :
    Coupled (binaryKernel (1/8)) ∧
    transcriptProb (binaryKernel (1/8)) {(fun _ : Fin 1 => (true,true))} = 3/8 := by
  exact ⟨n1_coupled (by norm_num), by norm_num [transcriptProb, binaryKernel]⟩

end Independence

section Laplace

def predict (K : ℕ) (xs : List (Fin K)) (y : Fin K) : ℝ :=
  ((xs.count y : ℝ) + 1) / (xs.length + (K : ℝ))

def laplaceMixSeq (K : ℕ) : List (Fin K) → ℝ
  | [] => 1
  | y :: xs => laplaceMixSeq K xs * predict K xs y

def likelihood (p : Fin K → ℝ) (xs : List (Fin K)) : ℝ := ∏ y, p y ^ xs.count y

def empirical (xs : List (Fin K)) (y : Fin K) : ℝ := (xs.count y : ℝ) / xs.length

def empiricalLikelihood (xs : List (Fin K)) : ℝ := likelihood (empirical xs) xs

private theorem counts_sum (xs : List (Fin K)) : ∑ y, xs.count y = xs.length := by
  induction xs with
  | nil => simp
  | cons y xs ih => simp [List.count_cons, Finset.sum_add_distrib, ih]

theorem predict_simplex (hK : 1 ≤ K) (xs : List (Fin K)) : Simplex (predict K xs) := by
  have hk : (0 : ℝ) < K := by exact_mod_cast hK
  refine ⟨fun y => by unfold predict; positivity, ?_⟩
  unfold predict
  rw [← Finset.sum_div, Finset.sum_add_distrib, ← Nat.cast_sum, counts_sum]
  simpa using div_self (by positivity : (xs.length : ℝ) + K ≠ 0)

theorem empirical_simplex {xs : List (Fin K)} (hx : 0 < xs.length) :
    Simplex (empirical xs) := by
  refine ⟨fun y => by unfold empirical; positivity, ?_⟩
  unfold empirical
  rw [← Finset.sum_div, ← Nat.cast_sum, counts_sum, div_self (by positivity)]

theorem likelihood_cons (p : Fin K → ℝ) (y : Fin K) (xs : List (Fin K)) :
    likelihood p (y :: xs) = likelihood p xs * p y := by
  simp only [likelihood, List.count_cons, pow_add, Finset.prod_mul_distrib]
  simp [apply_ite]

def countFactorials (xs : List (Fin K)) : ℕ := ∏ y, (xs.count y).factorial

private theorem factorials_cons (y : Fin K) (xs : List (Fin K)) :
    countFactorials (y :: xs) = (xs.count y + 1) * countFactorials xs := by
  have hy : y ∈ (Finset.univ : Finset (Fin K)) := mem_univ _
  unfold countFactorials
  rw [← mul_prod_erase _ _ hy, ← mul_prod_erase _ (fun i => (xs.count i).factorial) hy]
  have ht : (∏ j ∈ univ.erase y, ((y::xs).count j).factorial) =
      ∏ j ∈ univ.erase y, (xs.count j).factorial := by
    apply prod_congr rfl
    intro j hj
    simp [(mem_erase.mp hj).1.symm]
  rw [ht, List.count_cons_self, Nat.factorial_succ, Nat.mul_assoc]

theorem p1_laplace_exact_factorial_identity (hK : 1 ≤ K) (xs : List (Fin K)) :
    laplaceMixSeq K xs = (countFactorials xs : ℝ) * (K-1).factorial /
      ((xs.length + K - 1).factorial : ℝ) := by
  induction xs with
  | nil => simp [laplaceMixSeq, countFactorials, Nat.factorial_ne_zero]
  | cons y xs ih =>
    simp only [laplaceMixSeq, predict, List.length_cons, factorials_cons, ih]
    rw [show xs.length+1+K-1 = (xs.length+K-1)+1 by omega, Nat.factorial_succ,
      show xs.length+K-1+1 = xs.length+K by omega]
    push_cast
    have hk : (0 : ℝ) < K := by exact_mod_cast hK
    field_simp

theorem laplace_pos (hK : 1 ≤ K) (xs : List (Fin K)) : 0 < laplaceMixSeq K xs := by
  have h : 0 < countFactorials xs := prod_pos fun _ _ => Nat.factorial_pos _
  rw [p1_laplace_exact_factorial_identity hK]
  positivity

theorem choose_le_count_vectors (n k : ℕ) : (n+k).choose k ≤ (n+1)^k := by
  induction k with
  | zero => simp
  | succ k ih =>
    apply Nat.le_of_mul_le_mul_right _ (Nat.succ_pos k)
    have eq : (n+k.succ).choose k.succ * k.succ = (n+k).choose k * (n+k+1) := by
      apply Nat.eq_of_mul_eq_mul_right (Nat.mul_pos (Nat.factorial_pos n) (Nat.factorial_pos k))
      have key := Nat.add_choose_mul_factorial_mul_factorial n k.succ
      rw [Nat.factorial_succ, show n+k.succ = (n+k).succ by omega, Nat.factorial_succ (n+k)] at key
      calc
        _ = (n+k.succ).choose k.succ * n.factorial * (k.succ * k.factorial) := by ring
        _ = (n+k+1) * (n+k).factorial := key
        _ = _ := by rw [← Nat.add_choose_mul_factorial_mul_factorial n k]; ring
    rw [eq, pow_succ, mul_assoc]
    exact Nat.mul_le_mul ih (by nlinarith)

theorem p1_ml_over_laplace_le_choose (hK : 1 ≤ K) (xs : List (Fin K)) :
    empiricalLikelihood xs / laplaceMixSeq K xs ≤
        ((xs.length + K - 1).choose (K - 1) : ℝ) ∧
      ((xs.length + K - 1).choose (K - 1) : ℝ) ≤ (xs.length + 1 : ℝ)^(K - 1) := by
  rw [show xs.length + K - 1 = xs.length + (K-1) by omega]
  refine ⟨?_, by exact_mod_cast choose_le_count_vectors xs.length (K-1)⟩
  by_cases hx : xs.length = 0
  · simp [List.length_eq_zero_iff.mp hx, empiricalLikelihood, likelihood, laplaceMixSeq]
  let p := empirical xs
  let N := fun y => xs.count y
  let n := xs.length
  let k := K - 1
  have hp : Simplex p := empirical_simplex (Nat.pos_of_ne_zero hx)
  have total : ∑ y, N y = n := counts_sum xs
  have ht : N ∈ piAntidiag (univ : Finset (Fin K)) n := by simp [total]
  have term (m : Fin K → ℕ) : 0 ≤ (Nat.multinomial univ m : ℝ) * ∏ y, p y ^ m y :=
    mul_nonneg (Nat.cast_nonneg _) (prod_nonneg fun y _ => pow_nonneg (hp.1 y) _)
  have hterm := single_le_sum (fun i _ => term i) ht
  rw [← sum_pow_eq_sum_piAntidiag, hp.2, one_pow] at hterm
  have mult := Nat.multinomial_spec univ N
  rw [total] at mult
  have ratio : countFactorials xs * Nat.multinomial univ N = n.factorial := mult
  have hc : (((n+k).choose k : ℕ) : ℝ) * n.factorial * k.factorial = (n+k).factorial := by
    exact_mod_cast Nat.add_choose_mul_factorial_mul_factorial n k
  have hm : (countFactorials xs : ℝ) * Nat.multinomial univ N = n.factorial := by
    exact_mod_cast ratio
  have hmult : (0 : ℝ) < Nat.multinomial univ N := by exact_mod_cast Nat.multinomial_pos univ N
  apply (div_le_iff₀ (laplace_pos hK xs)).mpr
  rw [p1_laplace_exact_factorial_identity hK, show xs.length + K - 1 = n+k by dsimp [n,k]; omega]
  change (∏ y, p y ^ N y) ≤ ((n+k).choose k : ℝ) * ((countFactorials xs : ℝ)*k.factorial/(n+k).factorial)
  have eq : ((n+k).choose k : ℝ)*((countFactorials xs : ℝ)*k.factorial/(n+k).factorial) *
      Nat.multinomial univ N = 1 := by
    field_simp
    linear_combination ((n+k).choose k : ℝ) * (k.factorial : ℝ) * hm + hc
  exact le_of_mul_le_mul_right (by rw [eq]; linarith only [hterm]) hmult

theorem p1_cross_arm_laplace_log_regret (hK : 1 ≤ K) (samples : Fin A → ℕ) (N : ℕ)
    (hN : ∀ a, samples a ≤ N) :
    (∑ a, Real.log ((samples a + K - 1).choose (K - 1) : ℝ)) ≤
      (A : ℝ) * ((K-1 : ℕ) : ℝ) * Real.log (N+1 : ℝ) := by
  rw [mul_assoc]
  calc
    _ ≤ ∑ _ : Fin A, ((K-1 : ℕ) : ℝ) * Real.log (N+1 : ℝ) := by
      refine sum_le_sum fun a _ => ?_
      rw [← Real.log_pow, show samples a + K - 1 = samples a + (K-1) by omega]
      apply Real.log_le_log
      · exact_mod_cast Nat.choose_pos (show K-1 ≤ samples a + (K-1) by omega)
      · exact_mod_cast (choose_le_count_vectors (samples a) (K-1)).trans
          (Nat.pow_le_pow_left (Nat.add_le_add_right (hN a) 1) _)
    _ = _ := by simp

end Laplace

section Pinsker

/-- A finite KL formula. Its domain is the support inclusion specified below. -/
def kl (p q : Fin K → ℝ) := ∑ y, p y * Real.log (p y / q y)
def l1 (p q : Fin K → ℝ) := ∑ y, |p y - q y|
def Supported (p q : Fin K → ℝ) := ∀ y, 0 < p y → 0 < q y

private def gap (x : ℝ) := x * Real.log x - x + 1 - 3 * (x-1)^2 / (2*(x+2))
private def slopeGap (x : ℝ) := Real.log x - 3/2 + 27 / (2*(x+2)^2)

private theorem gap_deriv {x : ℝ} (hx : 0 < x) : HasDerivAt gap (slopeGap x) x := by
  unfold gap slopeGap
  convert ((((hasDerivAt_id' x).mul (Real.hasDerivAt_log hx.ne')).sub (hasDerivAt_id' x)).add_const
    (1 : ℝ)).sub ((((hasDerivAt_id' x).sub_const 1).pow 2 |>.const_mul 3).div
      (((hasDerivAt_id' x).add_const 2).const_mul 2) (by positivity)) using 1
  simp only [Pi.pow_apply]
  field_simp
  ring

private theorem slope_deriv {x : ℝ} (hx : 0 < x) :
    HasDerivAt slopeGap ((x-1)^2 * (x+8) / (x*(x+2)^3)) x := by
  unfold slopeGap
  convert ((Real.hasDerivAt_log hx.ne').sub_const (3/2)).add ((hasDerivAt_const x (27 : ℝ)).div
    ((((hasDerivAt_id' x).add_const 2).pow 2).const_mul 2) (by simp only [Pi.pow_apply]; positivity)) using 1
  simp only [Pi.pow_apply]
  field_simp
  ring

private theorem gap_nonneg {x : ℝ} (hx : 0 < x) : 0 ≤ gap x := by
  have mono : MonotoneOn slopeGap (Set.Ioi 0) := by
    apply monotoneOn_of_deriv_nonneg (convex_Ioi 0)
    · exact fun z hz => (slope_deriv hz).continuousAt.continuousWithinAt
    · exact fun z hz => (slope_deriv (interior_subset hz)).differentiableAt.differentiableWithinAt
    · intro z hz
      have h : 0 < z := interior_subset hz
      rw [(slope_deriv h).deriv]
      positivity
  have e : slopeGap 1 = 0 := by norm_num [slopeGap]
  have z : gap 1 = 0 := by norm_num [gap]
  rw [← z]
  rcases le_total x 1 with h|h
  · have anti : AntitoneOn gap (Set.Icc x 1) := by
      apply antitoneOn_of_deriv_nonpos (convex_Icc x 1)
      · exact fun _ hy => (gap_deriv (hx.trans_le hy.1)).continuousAt.continuousWithinAt
      · exact fun _ hy => (gap_deriv (hx.trans_le (interior_subset hy).1)).differentiableAt.differentiableWithinAt
      · intro y hy
        have hy' : y ∈ Set.Icc x 1 := interior_subset hy
        rw [(gap_deriv (hx.trans_le hy'.1)).deriv, ← e]
        exact mono (hx.trans_le hy'.1) zero_lt_one hy'.2
    exact anti (Set.left_mem_Icc.mpr h) (Set.right_mem_Icc.mpr h) h
  · have inc : MonotoneOn gap (Set.Ici 1) := by
      apply monotoneOn_of_deriv_nonneg (convex_Ici 1)
      · exact fun _ hy => (gap_deriv (zero_lt_one.trans_le hy)).continuousAt.continuousWithinAt
      · exact fun _ hy => (gap_deriv (zero_lt_one.trans_le (interior_subset hy))).differentiableAt.differentiableWithinAt
      · intro y hy
        have hy' : 1 ≤ y := interior_subset hy
        rw [(gap_deriv (zero_lt_one.trans_le hy')).deriv, ← e]
        exact mono zero_lt_one (zero_lt_one.trans_le hy') hy'
    exact inc (le_refl 1) h h

/-- Dualize the quadratic bound to avoid any division by a zero weight. -/
private theorem pin_scalar {p q : ℝ} (hp : 0 ≤ p) (hq : 0 ≤ q)
    (hs : 0 < p → 0 < q) (d : ℝ) :
    2*d*|p-q| - d^2*(p+2*q)/3 ≤ 2*(p*Real.log (p/q)-p+q) := by
  have basic : 3*(p-q)^2 ≤ 2*(p*Real.log (p/q)-p+q)*(p+2*q) := by
    rcases hp.eq_or_lt with h|h
    · rw [← h]
      nlinarith [sq_nonneg q]
    have hq' := hs h
    have hg := gap_nonneg (div_pos h hq')
    unfold gap at hg
    field_simp at hg
    nlinarith only [hg]
  by_cases hz : p + 2*q = 0
  · have : p = 0 := by linarith
    have : q = 0 := by linarith
    simp_all
  apply le_of_mul_le_mul_right _ (show 0 < p + 2*q from lt_of_le_of_ne (by positivity) (Ne.symm hz))
  nlinarith only [basic, sq_nonneg (3*|p-q| - d*(p+2*q)), sq_abs (p-q)]

theorem pinsker_l1_le_sqrt_two_kl {p q : Fin K → ℝ} (hp : Simplex p)
    (hq : Simplex q) (hs : Supported p q) : l1 p q ≤ Real.sqrt (2 * kl p q) := by
  have h := Finset.sum_le_sum (s := univ) fun y _ => pin_scalar (hp.1 y) (hq.1 y) (hs y) (l1 p q)
  simp only [sum_sub_distrib, sum_add_distrib, ← mul_sum, ← sum_div, hp.2, hq.2] at h
  change 2*l1 p q*l1 p q - (l1 p q)^2*(1+2*1)/3 ≤ 2*(kl p q-1+1) at h
  exact Real.le_sqrt_of_sq_le (by linarith)

end Pinsker

section Confidence

def radius (A K : ℕ) (δ : ℝ) (n : ℕ) : ℝ :=
  Real.sqrt ((Real.log (A / δ) + ((K-1 : ℕ) : ℝ) * Real.log (n+1 : ℝ)) /
    (2 * max 1 (n : ℝ)))

def Observed (xs : List (Fin K)) (p : Fin K → ℝ) := ∀ y ∈ xs, 0 < p y

theorem likelihood_pos {xs : List (Fin K)} {p : Fin K → ℝ} (hp : Observed xs p) :
    0 < likelihood p xs := by
  apply prod_pos
  intro y _
  by_cases hy : y ∈ xs
  · exact pow_pos (hp y hy) _
  simp [List.count_eq_zero_of_not_mem hy]

private theorem empirical_observed (xs : List (Fin K)) : Observed xs (empirical xs) := by
  intro y hy
  have hc : 0 < xs.count y := List.count_pos_iff.mpr hy
  have hn := hc.trans_le (List.count_le_length (a := y) (l := xs))
  unfold empirical
  positivity

theorem sample_kl_identity {xs : List (Fin K)} {p : Fin K → ℝ} (hp : Observed xs p) :
    xs.length * kl (empirical xs) p =
      Real.log (empiricalLikelihood xs / likelihood p xs) := by
  have he := empirical_observed xs
  by_cases hn : xs.length = 0
  · simp [List.length_eq_zero_iff.mp hn, empiricalLikelihood, likelihood]
  rw [empiricalLikelihood, Real.log_div (likelihood_pos he).ne' (likelihood_pos hp).ne']
  unfold kl likelihood
  have hn' : (xs.length : ℝ) ≠ 0 := by exact_mod_cast hn
  have hnz (q : Fin K → ℝ) (h : Observed xs q) : ∀ y ∈ univ, q y ^ xs.count y ≠ 0 := by
    intro y _
    by_cases hy : y ∈ xs
    · exact (pow_pos (h y hy) _).ne'
    simp [List.count_eq_zero_of_not_mem hy]
  rw [Real.log_prod (hnz _ he), Real.log_prod (hnz _ hp), ← sum_sub_distrib, mul_sum]
  refine sum_congr rfl fun y _ => ?_
  by_cases hy : y ∈ xs
  · rw [Real.log_div (he y hy).ne' (hp y hy).ne', Real.log_pow, Real.log_pow]
    unfold empirical
    field_simp
  simp [empirical, List.count_eq_zero_of_not_mem hy]

theorem p1_confidence_of_ratio {δ : ℝ} (hK : 1 ≤ K) {xs : List (Fin K)}
    (hn : 0 < xs.length) {p : Fin K → ℝ} (hp : Simplex p) (hs : Observed xs p)
    (h : laplaceMixSeq K xs / likelihood p xs < A / δ) :
    l1 p (empirical xs) ≤ 2 * radius A K δ xs.length := by
  have he := empirical_observed xs
  have hq := laplace_pos hK xs
  have ht := likelihood_pos hs
  have hb := (div_pos hq ht).trans h
  have hml : 0 < empiricalLikelihood xs := likelihood_pos he
  have hn' : (0 : ℝ) < xs.length := by exact_mod_cast hn
  have hr := p1_ml_over_laplace_le_choose hK xs
  have hlog : xs.length * kl (empirical xs) p ≤
      Real.log (A / δ) + ((K-1 : ℕ) : ℝ) * Real.log (xs.length+1 : ℝ) := by
    rw [sample_kl_identity hs, ← Real.log_pow, ← Real.log_mul hb.ne' (by positivity)]
    apply Real.log_le_log (div_pos hml ht)
    calc
      _ = laplaceMixSeq K xs / likelihood p xs * (empiricalLikelihood xs / laplaceMixSeq K xs) := by
        field_simp
      _ ≤ _ := mul_le_mul h.le (hr.1.trans hr.2) (by positivity) hb.le
  have hs' : Supported (empirical xs) p := by
    intro y hy
    by_cases hm : y ∈ xs
    · exact hs y hm
    simp [empirical, List.count_eq_zero_of_not_mem hm] at hy
  rw [show l1 p (empirical xs) = l1 (empirical xs) p by
    unfold l1; exact sum_congr rfl fun _ _ => abs_sub_comm _ _]
  apply (pinsker_l1_le_sqrt_two_kl (empirical_simplex hn) hp hs').trans
  unfold radius
  rw [max_eq_right (show (1 : ℝ) ≤ xs.length by exact_mod_cast hn)]
  have sq (w : ℝ) : 2 * Real.sqrt w = Real.sqrt (4 * w) := by
    rw [Real.sqrt_mul (by norm_num : (0 : ℝ) ≤ 4)]
    norm_num
  rw [sq]
  apply Real.sqrt_le_sqrt
  field_simp
  linarith

end Confidence

section Adaptive

open scoped Classical

abbrev Kernel (A K : ℕ) := Fin A → Fin K → ℝ
abbrev History (A K : ℕ) := List (Fin A × Fin K)
abbrev Selector (A K : ℕ) := History A K → Fin A

def samplesOf (a : Fin A) : History A K → List (Fin K)
  | [] => []
  | (b,y) :: h => if a = b then y :: samplesOf a h else samplesOf a h

/-- The selector sees the strict past. The tree has all outcomes at every node,
including zero-mass branches, so that support is explicit in expectation proofs. -/
def treeMean {Arm Z : Type} [Fintype Z] (p : Arm → Z → ℝ)
    (sel : List (Arm × Z) → Arm) (F : List (Arm × Z) → ℝ) :
    ℕ → List (Arm × Z) → ℝ
  | 0, h => F h
  | t+1, h => ∑ y, p (sel h) y * treeMean p sel F t ((sel h,y)::h)

def eventValue (P : Prop) : ℝ := if P then 1 else 0

def prob {Arm Z : Type} [Fintype Z] (p : Arm → Z → ℝ)
    (sel : List (Arm × Z) → Arm) (T : ℕ) (B : List (Arm × Z) → Prop) : ℝ :=
  treeMean p sel (fun h => eventValue (B h)) T []

section PrefixProbability

variable {Arm Z : Type} [Fintype Z] {p : Arm → Z → ℝ}

private theorem mean_const {q : Z → ℝ} (hq : Simplex q) (c : ℝ) :
    ∑ y, q y * c = c := by rw [← sum_mul, hq.2, one_mul]

private theorem event_mono {P Q : Prop} (imp : P → Q) : eventValue P ≤ eventValue Q := by
  by_cases h : P
  · simp [eventValue, h, imp h]
  · simp only [eventValue, ite_eq_right h]
    split <;> norm_num

private theorem horizon_compare (hp : ∀ a, Simplex (p a))
    (sel : List (Arm × Z) → Arm) (F : List (Arm × Z) → ℝ) (s t : ℕ)
    (step : ∀ h, treeMean p sel F s h ≤ treeMean p sel F t h) (n : ℕ) :
    ∀ h, treeMean p sel F (s+n) h ≤ treeMean p sel F (t+n) h := by
  induction n with
  | zero => exact step
  | succ n ih =>
    intro h
    rw [Nat.add_succ, Nat.add_succ, treeMean, treeMean]
    exact sum_le_sum fun y _ => mul_le_mul_of_nonneg_left (ih _) ((hp _).1 y)

theorem prefixProb_monotone (hp : ∀ a, Simplex (p a))
    (sel : List (Arm × Z) → Arm) (accept : List (Arm × Z) → Prop)
    (inc : ∀ h a z, accept h → accept ((a,z)::h)) :
    Monotone (fun n => prob p sel n accept) := by
  apply monotone_nat_of_le_succ
  intro n
  have step (h) : treeMean p sel (fun g => eventValue (accept g)) 0 h ≤
      treeMean p sel (fun g => eventValue (accept g)) 1 h := by
    rw [treeMean, treeMean]
    refine (mean_const (hp (sel h)) _).symm.le.trans (sum_le_sum fun z _ => ?_)
    exact mul_le_mul_of_nonneg_left (event_mono (inc h _ z)) ((hp _).1 z)
  simpa only [prob, zero_add, Nat.one_add] using horizon_compare hp sel _ 0 1 step n []

private theorem prefixProb_bddAbove (hp : ∀ a, Simplex (p a))
    (sel : List (Arm × Z) → Arm) (accept : List (Arm × Z) → Prop) :
    BddAbove (Set.range fun n => prob p sel n accept) := by
  refine ⟨1, ?_⟩
  rintro _ ⟨n,rfl⟩
  suffices ∀ h, treeMean p sel (fun g => eventValue (accept g)) n h ≤ 1 from this []
  induction n with
  | zero => intro h; rw [treeMean]; unfold eventValue; split <;> norm_num
  | succ n ih =>
    intro h
    rw [treeMean]
    exact (sum_le_sum fun z _ => mul_le_mul_of_nonneg_left (ih _) ((hp _).1 z)).trans
      (mean_const (hp (sel h)) 1).le

theorem n1_adaptive_transcript_continuous (sel : List (Arm × Z) → Arm)
    (accept : List (Arm × Z) → Prop) (n : ℕ) :
    Continuous (fun q : Arm → Z → ℝ => prob q sel n accept) := by
  suffices ∀ h, Continuous (fun q : Arm → Z → ℝ =>
      treeMean q sel (fun g => eventValue (accept g)) n h) from this []
  induction n with
  | zero => intro h; simp only [treeMean]; exact continuous_const
  | succ n ih =>
    intro h
    simp only [treeMean]
    refine continuous_finsetSum _ fun z _ => Continuous.mul ?_ (ih _)
    fun_prop

end PrefixProbability

section ProductExperiment

variable {X Y Arm Z : Type} [Fintype X] [Fintype Y] [Fintype Z]

def productKernel (μ : X → ℝ) (ν : Y → ℝ) (z : X × Y) : ℝ := μ z.1 * ν z.2

def contrast {D : Type} (a b x : D) : ℝ :=
  (if x = a then 1 else 0) - (if x = b then 1 else 0)

private theorem contrast_sum {D : Type} [Fintype D] (a b : D) :
    ∑ x, contrast a b x = 0 := by simp [contrast, sum_sub_distrib]

private theorem contrast_mass {D : Type} [Fintype D] {a b : D} (hab : a ≠ b) :
    ∑ x, |contrast a b x| = 2 := by
  have point (x : D) : |contrast a b x| =
      (if x = a then 1 else 0) + (if x = b then 1 else 0) := by
    by_cases hx : x = a
    · simp [contrast, hx, hab]
    · by_cases hy : x = b
      · simp [contrast, hy, hab.symm]
      · simp [contrast, hx, hy]
  simp only [point, sum_add_distrib]
  norm_num

/-- The outer product of two zero-sum contrasts moves mass on four cells only. -/
def coupledKernel (μ : X → ℝ) (ν : Y → ℝ) (x₁ x₂ : X) (y₁ y₂ : Y)
    (η : ℝ) (z : X × Y) : ℝ :=
  productKernel μ ν z + η * contrast x₁ x₂ z.1 * contrast y₁ y₂ z.2

theorem n1_product_perturbation {μ : X → ℝ} {ν : Y → ℝ}
    (hμ : Simplex μ) (hν : Simplex ν) {x₁ x₂ : X} {y₁ y₂ : Y}
    (hx : x₁ ≠ x₂) (hy : y₁ ≠ y₂) {η : ℝ} (hη : 0 < η)
    (small : η < min (μ x₁ * ν y₂) (μ x₂ * ν y₁)) :
    let q := coupledKernel μ ν x₁ x₂ y₁ y₂ η
    Simplex q ∧ (∀ x, ∑ y, q (x,y) = μ x) ∧ (∀ y, ∑ x, q (x,y) = ν y) ∧
    (∑ z, |q z - productKernel μ ν z|) = 4 * η ∧
    q (x₁,y₁) ≠ (∑ y, q (x₁,y)) * ∑ x, q (x,y₁) := by
  intro q
  have row (x : X) : ∑ y, q (x,y) = μ x := by
    simp only [q, coupledKernel, productKernel, sum_add_distrib, ← mul_sum,
      hν.2, contrast_sum, mul_one, mul_zero, add_zero]
  have col (y : Y) : ∑ x, q (x,y) = ν y := by
    simp only [q, coupledKernel, productKernel, sum_add_distrib, ← sum_mul, ← mul_sum,
      hμ.2, contrast_sum, one_mul, mul_zero, zero_mul, add_zero]
  refine ⟨⟨?_, by rw [Fintype.sum_prod_type]; simp only [row, hμ.2]⟩, row, col, ?_, ?_⟩
  · rintro ⟨x,y⟩
    have hbase := mul_nonneg (hμ.1 x) (hν.1 y)
    obtain ⟨h₁,h₂⟩ := lt_min_iff.mp small
    by_cases hxa : x = x₁
    · subst x
      by_cases hya : y = y₁
      · subst y; simp [q, coupledKernel, productKernel, contrast, hx, hy]; linarith
      · by_cases hyb : y = y₂
        · subst y; simp [q, coupledKernel, productKernel, contrast, hx, hy.symm]; linarith
        · simpa [q, coupledKernel, productKernel, contrast, hya, hyb] using hbase
    · by_cases hxb : x = x₂
      · subst x
        by_cases hya : y = y₁
        · subst y; simp [q, coupledKernel, productKernel, contrast, hx.symm, hy]; linarith
        · by_cases hyb : y = y₂
          · subst y; simp [q, coupledKernel, productKernel, contrast, hx.symm, hy.symm]; linarith
          · simpa [q, coupledKernel, productKernel, contrast, hya, hyb] using hbase
      · simpa [q, coupledKernel, productKernel, contrast, hxa, hxb] using hbase
  · rw [Fintype.sum_prod_type]
    simp only [q, coupledKernel, add_sub_cancel_left, abs_mul, abs_of_pos hη,
      ← mul_sum, contrast_mass hy, ← sum_mul, contrast_mass hx]
    ring
  · rw [row, col]
    simp [q, coupledKernel, productKernel, contrast, hx, hy, hη.ne']

/-- Each arm can have its own continuous observation law, including the identity
law on X × Y. Acceptance is absorbing, so a length-n history records acceptance
by time n. The supremum is taken over this one increasing stream of events. -/
theorem n1_general_anytime_exact_independence_impossible
    {μ : X → ℝ} {ν : Y → ℝ} (hμ : Simplex μ) (hν : Simplex ν)
    (mx : ∃ a b, a ≠ b ∧ 0 < μ a ∧ 0 < μ b)
    (my : ∃ a b, a ≠ b ∧ 0 < ν a ∧ 0 < ν b)
    (law : (X × Y → ℝ) → Arm → Z → ℝ) (hc : Continuous law)
    (valid : ∀ q, Simplex q → ∀ a, Simplex (law q a))
    (sel : List (Arm × Z) → Arm) (accept : List (Arm × Z) → Prop)
    (inc : ∀ h a z, accept h → accept ((a,z)::h)) {δ : ℝ}
    (mass : 1 - δ ≤ ⨆ n, prob (law (productKernel μ ν)) sel n accept)
    {ρ ε : ℝ} (hr : 0 < ρ) (he : 0 < ε) :
    ∃ (x₁ x₂ : X) (y₁ y₂ : Y) (η : ℝ),
      let q := coupledKernel μ ν x₁ x₂ y₁ y₂ η
      0 < η ∧ Simplex q ∧ (∑ z, |q z - productKernel μ ν z|) = 4 * η ∧ 4 * η < ρ ∧
      q (x₁,y₁) ≠ (∑ y, q (x₁,y)) * ∑ x, q (x,y₁) ∧
      1 - δ - ε ≤ ⨆ n, prob (law q) sel n accept := by
  obtain ⟨a,b,hx,ha,hb⟩ := mx
  obtain ⟨c,d,hy,hc',hd⟩ := my
  let q := coupledKernel μ ν a b c d
  have h₀ : Simplex (productKernel μ ν) := by
    refine ⟨fun z => mul_nonneg (hμ.1 _) (hν.1 _), ?_⟩
    rw [Fintype.sum_prod_type]
    simp only [productKernel, ← mul_sum, hν.2, mul_one, hμ.2]
  have hprob := valid _ h₀
  have toSup := tendsto_atTop_ciSup (prefixProb_monotone hprob sel accept inc)
    (prefixProb_bddAbove hprob sel accept)
  have approx : ∀ᶠ n in atTop, 1 - δ - ε/2 < prob (law (productKernel μ ν)) sel n accept :=
    toSup.eventually (lt_mem_nhds (by linarith))
  obtain ⟨n,hn⟩ := approx.exists
  have hq : Continuous q := by
    apply continuous_pi
    intro z
    unfold q coupledKernel
    fun_prop
  have limit := ((n1_adaptive_transcript_continuous sel accept n).comp
    (hc.comp hq)).continuousAt (x := 0)
  have hzero : q 0 = productKernel μ ν := by funext z; simp [q, coupledKernel]
  have close : ∀ᶠ η in 𝓝 (0 : ℝ), 1 - δ - ε < prob (law (q η)) sel n accept := by
    apply limit.tendsto.eventually
    apply lt_mem_nhds
    simp only [Function.comp_apply, hzero]
    linarith
  have small : ∀ᶠ η in 𝓝 (0 : ℝ), η < min (min (μ a * ν d) (μ b * ν c)) (ρ/4) :=
    gt_mem_nhds (lt_min (lt_min (mul_pos ha hd) (mul_pos hb hc')) (by positivity))
  have pos : ∀ᶠ η in 𝓝[>] (0 : ℝ), 0 < η := self_mem_nhdsWithin
  obtain ⟨η,hη,hit,hs⟩ := (pos.and ((close.and small).filter_mono nhdsWithin_le_nhds)).exists
  obtain ⟨hs₁,hs₂⟩ := lt_min_iff.mp hs
  obtain ⟨simplex,_,_,dist,dep⟩ := n1_product_perturbation hμ hν hx hy hη hs₁
  refine ⟨a,b,c,d,η,hη,simplex,dist,by linarith,dep,?_⟩
  exact hit.le.trans (le_ciSup (prefixProb_bddAbove (valid _ simplex) sel accept) n)

end ProductExperiment

def EveryPrefix (G : History A K → Prop) : History A K → Prop
  | [] => G []
  | x::h => EveryPrefix G h ∧ G (x::h)

theorem everyPrefix_iff (G : History A K → Prop) (h : History A K) :
    EveryPrefix G h ↔ ∀ t ≤ h.length, G (h.drop t) := by
  induction h with
  | nil => simp [EveryPrefix]
  | cons x h ih =>
    rw [EveryPrefix, ih]
    constructor
    · rintro ⟨all, last⟩ (_|t) ht
      · exact last
      · simpa using all t (by simpa using ht)
    · intro all
      exact ⟨fun t ht => by simpa using all (t+1) (by simpa using ht), all 0 (by simp)⟩

def Reach (p : Kernel A K) (h : History A K) := ∀ a, Observed (samplesOf a h) (p a)

private theorem reach_next {p : Kernel A K} {h : History A K} (hr : Reach p h)
    {a : Fin A} {y : Fin K} (hy : 0 < p a y) : Reach p ((a,y)::h) := by
  intro b
  rw [samplesOf]
  split
  · subst b
    intro z hz
    rcases List.mem_cons.mp hz with rfl | hm
    · exact hy
    · exact hr _ _ hm
  · exact hr b

private theorem reach_nil (p : Kernel A K) : Reach p [] := by
  simp [Reach, Observed, samplesOf]

def capital (p : Kernel A K) (a : Fin A) (h : History A K) : ℝ :=
  laplaceMixSeq K (samplesOf a h) / likelihood (p a) (samplesOf a h)

/-- Stop at the first prefix satisfying any history-measurable predicate, or the horizon. -/
def stopped (F : History A K → ℝ) (stop : History A K → Prop) : History A K → ℝ
  | [] => F []
  | x::h => if EveryPrefix (fun g => ¬ stop g) h then F (x::h) else stopped F stop h

private theorem not_stopped {F : History A K → ℝ} {stop : History A K → Prop}
    {h : History A K} (hh : EveryPrefix (fun g => ¬ stop g) h) : stopped F stop h = F h := by
  cases h with
  | nil => rfl
  | cons x h =>
    rw [EveryPrefix] at hh
    rw [stopped, ite_eq_left hh.1]

theorem p1_laplace_step (hK : 1 ≤ K) {p : Kernel A K} (hp : ∀ a, Simplex (p a))
    (a b : Fin A) {h : History A K} (hr : Reach p h) :
    (∑ y, p b y * capital p a ((b,y)::h)) ≤ capital p a h ∧
    ((∀ y, 0 < p b y) → (∑ y, p b y * capital p a ((b,y)::h)) = capital p a h) := by
  by_cases hab : a = b
  · subst b
    let xs := samplesOf a h
    have eq (y : Fin K) (hy : 0 < p a y) :
        p a y * capital p a ((a,y)::h) = predict K xs y * capital p a h := by
      simp only [capital, samplesOf, ite_true, laplaceMixSeq, likelihood_cons, xs]
      field_simp
    have total : ∑ y, predict K xs y * capital p a h = capital p a h :=
      mean_const (predict_simplex hK _) _
    refine ⟨?_, fun hf => (sum_congr rfl fun y _ => eq y (hf y)).trans total⟩
    apply le_trans _ total.le
    refine sum_le_sum fun y _ => ?_
    rcases (hp a).1 y |>.eq_or_lt with hy|hy
    · rw [← hy, zero_mul]
      exact mul_nonneg ((predict_simplex hK _).1 y)
        (div_nonneg (laplace_pos hK _).le (likelihood_pos (hr a)).le)
    · exact (eq y hy).le
  · have e : ∑ y, p b y * capital p a ((b,y)::h) = capital p a h := by
      simpa [capital, samplesOf, hab] using mean_const (hp b) (capital p a h)
    exact ⟨e.le, fun _ => e⟩

theorem p1_stopped_expectation (hK : 1 ≤ K) {p : Kernel A K} (hp : ∀ a, Simplex (p a))
    (sel : Selector A K) (a : Fin A) (stop : History A K → Prop) (T : ℕ) :
    treeMean p sel (stopped (capital p a) stop) T [] ≤ 1 ∧
    ((∀ b y, 0 < p b y) → treeMean p sel (stopped (capital p a) stop) T [] = 1) := by
  let F := stopped (capital p a) stop
  have aux (t : ℕ) (h : History A K) (hr : Reach p h) :
      treeMean p sel F t h ≤ F h ∧
      ((∀ b y, 0 < p b y) → treeMean p sel F t h = F h) := by
    induction t generalizing h with
    | zero => exact ⟨le_rfl, fun _ => rfl⟩
    | succ t ih =>
      rw [treeMean]
      have step : (∑ y, p (sel h) y * F ((sel h,y)::h)) ≤ F h ∧
          ((∀ b y, 0 < p b y) → (∑ y, p (sel h) y * F ((sel h,y)::h)) = F h) := by
        by_cases hc : EveryPrefix (fun g => ¬ stop g) h
        · have e : F h = capital p a h := not_stopped hc
          rw [e]
          simp only [F, stopped, ite_eq_left hc]
          have main := p1_laplace_step hK hp a (sel h) hr
          exact ⟨main.1, fun hf => main.2 (hf _)⟩
        · have e : ∑ y, p (sel h) y * F ((sel h,y)::h) = F h := by
            simp only [F, stopped, ite_eq_right hc]
            exact mean_const (hp _) _
          exact ⟨e.le, fun _ => e⟩
      constructor
      · refine le_trans (sum_le_sum fun y _ => ?_) step.1
        rcases ((hp (sel h)).1 y).eq_or_lt with hz|hy
        · simp [← hz]
        exact mul_le_mul_of_nonneg_left (ih _ (reach_next hr hy)).1 hy.le
      · intro hf
        exact (sum_congr rfl fun y _ => congrArg (p (sel h) y * ·)
          ((ih _ (reach_next hr (hf _ y))).2 hf)).trans (step.2 hf)
  simpa only [F, stopped, capital, samplesOf, laplaceMixSeq, likelihood, List.count_nil, pow_zero,
    prod_const_one, div_one] using aux T [] (reach_nil p)

theorem p1_fixed_horizon_expectation (hK : 1 ≤ K) {p : Kernel A K} (hp : ∀ a, Simplex (p a))
    (sel : Selector A K) (a : Fin A) (T : ℕ) :
    treeMean p sel (capital p a) T [] ≤ 1 ∧
    ((∀ b y, 0 < p b y) → treeMean p sel (capital p a) T [] = 1) := by
  have e : stopped (capital p a) (fun _ => False) = capital p a := by
    funext h
    apply not_stopped
    rw [everyPrefix_iff]
    simp
  rw [← e]
  exact p1_stopped_expectation hK hp sel a _ T

private theorem mean_mono {p : Kernel A K} (hp : ∀ a, Simplex (p a)) (sel : Selector A K)
    {F G : History A K → ℝ} (le : ∀ h, Reach p h → F h ≤ G h) (T : ℕ)
    (h : History A K) (hr : Reach p h) : treeMean p sel F T h ≤ treeMean p sel G T h := by
  induction T generalizing h with
  | zero => exact le h hr
  | succ t ih =>
    rw [treeMean, treeMean]
    refine sum_le_sum fun y _ => ?_
    rcases ((hp (sel h)).1 y).eq_or_lt with hz|hy
    · simp [← hz]
    exact mul_le_mul_of_nonneg_left (ih _ (reach_next hr hy)) hy.le

private theorem mean_scale (p : Kernel A K) (sel : Selector A K) (F : History A K → ℝ)
    (c : ℝ) (T : ℕ) (h : History A K) :
    treeMean p sel (fun g => c * F g) T h = c * treeMean p sel F T h := by
  induction T generalizing h with
  | zero => rfl
  | succ t ih =>
    simp only [treeMean, ih, mul_sum]
    exact sum_congr rfl fun _ _ => mul_left_comm _ _ _

def Below (p : Kernel A K) (a : Fin A) (c : ℝ) (h : History A K) :=
  EveryPrefix (fun g => capital p a g < c) h

theorem p1_predictable_laplace_martingale_ville (hK : 1 ≤ K) {p : Kernel A K}
    (hp : ∀ a, Simplex (p a)) (sel : Selector A K) (a : Fin A) (T : ℕ) {δ : ℝ} (hd : 0 < δ) :
    prob p sel T (fun h => ¬ Below p a (A / δ) h) ≤ δ / A := by
  have ha : (0 : ℝ) < A := by exact_mod_cast (Nat.zero_le a.val).trans_lt a.isLt
  let c := (A : ℝ) / δ
  let stop := fun g => ¬ capital p a g < c
  let hit := fun h => eventValue (¬ Below p a c h)
  have bound (h : History A K) : c * hit h ≤ stopped (capital p a) stop h := by
    have hn (g : History A K) : 0 ≤ capital p a g := by
      have hL : 0 ≤ likelihood (p a) (samplesOf a g) :=
        prod_nonneg fun y _ => pow_nonneg ((hp a).1 y) _
      exact div_nonneg (laplace_pos hK _).le hL
    have hc (g : History A K) : EveryPrefix (fun u => ¬ stop u) g ↔ Below p a c g := by
      simp [stop, Below]
    induction h with
    | nil =>
      by_cases h0 : capital p a [] < c
      · simpa [hit, eventValue, Below, EveryPrefix, stopped, h0] using hn []
      · simpa [hit, eventValue, Below, EveryPrefix, stopped, h0] using le_of_not_gt h0
    | cons x g ih =>
      rw [stopped, hc]
      by_cases hb : Below p a c g
      · rw [ite_eq_left hb]
        have hb0 : EveryPrefix (fun u => capital p a u < c) g := hb
        by_cases h0 : capital p a (x::g) < c
        · simpa [hit, eventValue, Below, EveryPrefix, hb0, h0] using hn (x::g)
        · simpa [hit, eventValue, Below, EveryPrefix, hb0, h0] using le_of_not_gt h0
      · rw [ite_eq_right hb]
        have hb' : ¬ Below p a c (x::g) := by
          intro hh
          rw [Below, EveryPrefix] at hh
          exact hb hh.1
        simpa only [hit, eventValue, ite_eq_left hb, ite_eq_left hb'] using ih
  have h := (mean_mono hp sel (fun g _ => bound g) T [] (reach_nil p)).trans
    (p1_stopped_expectation hK hp sel a stop T).1
  rw [mean_scale] at h
  change treeMean p sel hit T [] ≤ δ / A
  unfold c at h
  apply (le_div_iff₀ ha).mpr
  field_simp at h
  linarith

private theorem mean_complement_sum {p : Kernel A K} (hp : ∀ a, Simplex (p a))
    (sel : Selector A K) (G : Fin A → History A K → ℝ) (T : ℕ) (h : History A K) :
    treeMean p sel (fun g => 1 - ∑ a, G a g) T h = 1 - ∑ a, treeMean p sel (G a) T h := by
  induction T generalizing h with
  | zero => rfl
  | succ t ih =>
    simp only [treeMean, ih, mul_sub, mul_one, mul_sum, sum_sub_distrib, (hp _).2]
    rw [sum_comm]

theorem p1_simultaneous_ville (hK : 1 ≤ K) {p : Kernel A K} (hp : ∀ a, Simplex (p a))
    (sel : Selector A K) (T : ℕ) {δ : ℝ} (hd : 0 < δ) (B : History A K → Prop)
    (sound : ∀ h, Reach p h → (∀ a, Below p a (A / δ) h) → B h) :
    1 - δ ≤ prob p sel T B := by
  let G := fun a h => eventValue (¬ Below p a (A / δ) h)
  have hh : (∑ a, treeMean p sel (G a) T []) ≤ δ := by
    calc
      _ ≤ ∑ _ : Fin A, δ / A := sum_le_sum fun a _ =>
        p1_predictable_laplace_martingale_ville hK hp sel a T hd
      _ ≤ δ := by
        simp only [sum_const, card_univ, Fintype.card_fin, nsmul_eq_mul]
        by_cases hz : A = 0
        · simpa [hz] using hd.le
        apply le_of_eq
        field_simp
  unfold prob
  apply le_trans _ (mean_mono hp sel (F := fun h => 1 - ∑ a, G a h) _ T [] (reach_nil p))
  · rw [mean_complement_sum hp]
    exact sub_le_sub_left hh _
  intro h hr
  have hn (a : Fin A) : 0 ≤ G a h := by unfold G eventValue; split <;> norm_num
  by_cases hb : B h
  · rw [show eventValue (B h) = 1 by simp [eventValue, hb]]
    exact sub_le_self _ (sum_nonneg fun a _ => hn a)
  · rw [show eventValue (B h) = 0 by simp [eventValue, hb]]
    have hbad : ¬ ∀ a, Below p a (A / δ) h := fun hg => hb (sound h hr hg)
    obtain ⟨a, ha⟩ := not_forall.mp hbad
    have one := single_le_sum (f := fun b => G b h) (fun b _ => hn b) (mem_univ a)
    rw [show G a h = 1 by simp [G, eventValue, ha]] at one
    exact sub_nonpos.mpr one

theorem p1_all_columns_below (hK : 1 ≤ K) {p : Kernel A K} (hp : ∀ a, Simplex (p a))
    (sel : Selector A K) (T : ℕ) {δ : ℝ} (hd : 0 < δ) :
    1 - δ ≤ prob p sel T (fun h => ∀ a, Below p a (A / δ) h) :=
  p1_simultaneous_ville hK hp sel T hd _ (fun _ _ hb => hb)

/-- At count zero, every simplex point maximizes the empty likelihood.
The confidence set takes the union over those centers, leaving this arm free. -/
def InRegion (δ : ℝ) (h : History A K) (p : Kernel A K) : Prop :=
  ∀ a, Simplex (p a) ∧ (0 < (samplesOf a h).length →
    l1 (p a) (empirical (samplesOf a h)) ≤ 2 * radius A K δ (samplesOf a h).length)

private theorem reach_drop {p : Kernel A K} {h : History A K} (hr : Reach p h) (t : ℕ) :
    Reach p (h.drop t) := by
  induction t generalizing h with
  | zero => simpa
  | succ t ih =>
    cases h with
    | nil => simpa
    | cons x g =>
      rcases x with ⟨a,y⟩
      rw [List.drop_succ_cons]
      apply ih
      intro b z hz
      apply hr b z
      rw [samplesOf]
      split
      · exact List.mem_cons_of_mem _ hz
      · exact hz

theorem p1_common_confidence (hK : 1 ≤ K) {p : Kernel A K} (hp : ∀ a, Simplex (p a))
    (sel : Selector A K) (T : ℕ) {δ : ℝ} (hd : 0 < δ) :
    1 - δ ≤ prob p sel T (EveryPrefix fun h => InRegion δ h p) := by
  apply p1_simultaneous_ville hK hp sel T hd
  intro h hr hb
  rw [everyPrefix_iff]
  intro t ht a
  exact ⟨hp a, fun hn => p1_confidence_of_ratio hK hn (hp a) (reach_drop hr t a)
    ((everyPrefix_iff _ h).mp (hb a) t ht)⟩

theorem p2_simultaneous_posthoc_proposals_no_delta_split {ι : Type*}
    {p : Kernel A K} (hp : ∀ a, Simplex (p a)) (sel : Selector A K) (T : ℕ) {δ : ℝ}
    (cover : 1 - δ ≤ prob p sel T (EveryPrefix fun h => InRegion δ h p))
    (prop : History A K → ι → Kernel A K → Prop)
    (sound : ∀ h i q, InRegion δ h q → prop h i q) :
    1 - δ ≤ prob p sel T (EveryPrefix fun h => ∀ i, prop h i p) := by
  refine cover.trans (mean_mono hp sel ?_ T [] (reach_nil p))
  intro h _
  unfold eventValue
  split
  · rename_i hgood
    have hall : EveryPrefix (fun g => ∀ i, prop g i p) h := by
      rw [everyPrefix_iff] at hgood ⊢
      exact fun t ht i => sound _ i p (hgood t ht)
    simp [hall]
  · split <;> norm_num

/-- The probability of surviving all prefixes is the decreasing cylinder limit. -/
def finiteHorizonGoodProb (p : Kernel A K) (sel : Selector A K) (δ : ℝ) (T : ℕ) :=
  prob p sel T (EveryPrefix fun h => InRegion δ h p)

def anytimeGoodProb (p : Kernel A K) (sel : Selector A K) (δ : ℝ) :=
  ⨅ T, finiteHorizonGoodProb p sel δ T

theorem everyPrefix_prob_antitone {p : Kernel A K} (hp : ∀ a, Simplex (p a))
    (sel : Selector A K) (G : History A K → Prop) :
    Antitone (fun T => prob p sel T (EveryPrefix G)) := by
  apply antitone_nat_of_succ_le
  intro n
  let F := fun h => eventValue (EveryPrefix G h)
  have step (h) : treeMean p sel F 1 h ≤ treeMean p sel F 0 h := by
    rw [treeMean, treeMean]
    refine le_trans (sum_le_sum fun z _ => ?_) (mean_const (hp (sel h)) (F h)).le
    apply mul_le_mul_of_nonneg_left _ ((hp _).1 z)
    rw [treeMean]
    exact event_mono (by rw [EveryPrefix]; exact And.left)
  simpa only [prob, F, zero_add, Nat.one_add] using horizon_compare hp sel F 1 0 step n []

theorem finiteHorizonGoodProb_antitone {p : Kernel A K} (hp : ∀ a, Simplex (p a))
    (sel : Selector A K) (δ : ℝ) : Antitone (finiteHorizonGoodProb p sel δ) :=
  everyPrefix_prob_antitone hp sel _

theorem p1_infinite_time_anytime_confidence (hK : 1 ≤ K) {p : Kernel A K}
    (hp : ∀ a, Simplex (p a)) (sel : Selector A K) {δ : ℝ} (hd : 0 < δ) :
    1 - δ ≤ anytimeGoodProb p sel δ :=
  le_ciInf fun T => p1_common_confidence hK hp sel T hd

theorem p1_anytime_survival_limit (hK : 1 ≤ K) {p : Kernel A K}
    (hp : ∀ a, Simplex (p a)) (sel : Selector A K) {δ : ℝ} (hd : 0 < δ) :
    Tendsto (finiteHorizonGoodProb p sel δ) atTop (𝓝 (anytimeGoodProb p sel δ)) := by
  apply tendsto_atTop_ciInf (finiteHorizonGoodProb_antitone hp sel δ)
  exact ⟨1 - δ, by rintro _ ⟨T,rfl⟩; exact p1_common_confidence hK hp sel T hd⟩

theorem p2_infinite_time_posthoc_proposals {ι : Type*} (hK : 1 ≤ K) {p : Kernel A K}
    (hp : ∀ a, Simplex (p a)) (sel : Selector A K) {δ : ℝ} (hd : 0 < δ)
    (prop : History A K → ι → Kernel A K → Prop)
    (sound : ∀ h i q, InRegion δ h q → prop h i q) :
    1 - δ ≤ ⨅ T, prob p sel T (EveryPrefix fun h => ∀ i, prop h i p) :=
  le_ciInf fun T => p2_simultaneous_posthoc_proposals_no_delta_split hp sel T
    (p1_common_confidence hK hp sel T hd) prop sound

/-- Whenever a path law realizes the finite marginals, the projective bound is
the probability of one measurable event on infinite paths. This applies both
to region membership and to the simultaneous post-hoc predicate. -/
theorem everyPrefix_projective_probability {Ω : Type*} [MeasurableSpace Ω]
    (P : MeasureTheory.Measure Ω) [MeasureTheory.IsProbabilityMeasure P]
    {p : Kernel A K} (hp : ∀ a, Simplex (p a)) (sel : Selector A K)
    (G : History A K → Prop) (history : Ω → ℕ → History A K)
    (meas : ∀ T, MeasurableSet {ω | ∀ t ≤ T, G (history ω t)})
    (marginals : ∀ T, (P {ω | ∀ t ≤ T, G (history ω t)}).toReal =
      prob p sel T (EveryPrefix G)) :
    (P {ω | ∀ t, G (history ω t)}).toReal = ⨅ T, prob p sel T (EveryPrefix G) := by
  let good := fun T : ℕ => {ω | ∀ t ≤ T, G (history ω t)}
  have anti : Antitone good := fun _ _ h _ hg t ht => hg t (ht.trans h)
  have allTimes : {ω | ∀ t, G (history ω t)} = ⋂ T, good T := by
    ext ω
    simp only [Set.mem_iInter, good, Set.mem_ofPred_eq]
    exact ⟨fun h _ t _ => h t, fun h t => h t t le_rfl⟩
  rw [allTimes]
  have lim := MeasureTheory.tendsto_measure_iInter_atTop (μ := P) (s := good)
    (fun T => (meas T).nullMeasurableSet) anti ⟨0,MeasureTheory.measure_ne_top _ _⟩
  have realLim : Tendsto (fun T => (P (good T)).toReal) atTop
      (𝓝 (P (⋂ T, good T)).toReal) :=
    (ENNReal.tendsto_toReal (MeasureTheory.measure_ne_top _ _)).comp lim
  have eq : (fun T => (P (good T)).toReal) = (fun T => prob p sel T (EveryPrefix G)) :=
    funext marginals
  rw [eq] at realLim
  apply tendsto_nhds_unique realLim
  apply tendsto_atTop_ciInf (everyPrefix_prob_antitone hp sel G)
  refine ⟨0, ?_⟩
  rintro _ ⟨T,rfl⟩
  exact ENNReal.toReal_nonneg.trans_eq (marginals T)

/-- If the radius already covers the simplex at time zero, an arbitrary
fixed initial estimate works even before the first observation of each arm. -/
theorem p1_fixed_centers_all_times (hK : 1 ≤ K) {p initial : Kernel A K}
    (hp : ∀ a, Simplex (p a)) (hi : ∀ a, Simplex (initial a))
    (sel : Selector A K) (T : ℕ) {δ : ℝ} (hd : 0 < δ) (wide : 2 ≤ Real.log (A/δ)) :
    1 - δ ≤ prob p sel T (EveryPrefix fun h => ∀ a,
      let xs := samplesOf a h
      l1 (p a) (if xs.length = 0 then initial a else empirical xs) ≤ 2 * radius A K δ xs.length) := by
  apply p2_simultaneous_posthoc_proposals_no_delta_split hp sel T
    (p1_common_confidence hK hp sel T hd)
    (fun h a q => let xs := samplesOf a h
                  l1 (q a) (if xs.length = 0 then initial a else empirical xs) ≤
                    2 * radius A K δ xs.length)
  intro h a q hg
  dsimp only
  split
  · rename_i hn
    rw [hn]
    have hr : 1 ≤ radius A K δ 0 := by
      simp only [radius, Nat.cast_zero, zero_add, Real.log_one, mul_zero, add_zero,
        max_eq_left zero_le_one, mul_one]
      exact Real.le_sqrt_of_sq_le (by linarith)
    calc
      _ ≤ ∑ y, (q a y + initial a y) := by
        apply sum_le_sum
        intro y _
        rw [abs_le]
        constructor <;> linarith [(hg a).1.1 y, (hi a).1 y]
      _ = 2 := by rw [sum_add_distrib, (hg a).1.2, (hi a).2]; norm_num
      _ ≤ _ := by linarith
  · exact (hg a).2 (Nat.pos_of_ne_zero ‹_›)

def fairCoin : Fin 2 → ℝ := fun _ => 1/2
def pointCoin (y : Fin 2) : ℝ := if y = 0 then 1 else 0

theorem p2_posthoc_numerator_breaks_martingale :
    Simplex fairCoin ∧
    (∑ y : Fin 2, fairCoin y * (empiricalLikelihood [y] / likelihood fairCoin [y])) = 2 ∧
    (∑ y : Fin 2, ∑ z : Fin 2, fairCoin y * fairCoin z *
      (empiricalLikelihood [z,y] / likelihood fairCoin [z,y])) = 5/2 ∧
    (1 : ℝ) < 5/2 := by
  norm_num [Simplex, Fin.sum_univ_two, empiricalLikelihood, likelihood_cons, likelihood, empirical,
    Fin.prod_univ_two, fairCoin, List.count_cons]

theorem p1_empty_sample_fixed_center_fails :
    2 * radius 1 2 (3/4) 0 < l1 pointCoin fairCoin := by
  have h : Real.log (1 / (3/4)) ≤ 1 / (3/4) - 1 :=
    Real.log_le_sub_one_of_pos (by norm_num)
  have h' : Real.sqrt (Real.log (1 / (3/4)) / 2) < 1/2 := by
    apply (Real.sqrt_lt' (by norm_num : (0:ℝ) < 1/2)).mpr
    linarith
  norm_num [radius, l1, pointCoin, fairCoin, Fin.sum_univ_two] at h' ⊢
  linarith

theorem p1_support_loss :
    Simplex pointCoin ∧
    (∑ y, pointCoin y * (laplaceMixSeq 2 [y] / likelihood pointCoin [y])) = 1/2 := by
  constructor
  · constructor
    · intro y; unfold pointCoin; split <;> norm_num
    norm_num [Fin.sum_univ_two, pointCoin]
  norm_num [Fin.sum_univ_two, pointCoin, laplaceMixSeq, predict, likelihood, Fin.prod_univ_two,
    List.count_cons]

end Adaptive

section Simulation

/-- Center at half the range. The missing constant integrates to zero. -/
theorem tv_range {p q : Fin K → ℝ} (hp : Simplex p) (hq : Simplex q)
    {B r : ℝ} (htv : l1 p q / 2 ≤ r) (hB : 0 ≤ B)
    (f : Fin K → ℝ) (hf : ∀ y, f y ∈ Set.Icc 0 B) :
    |(∑ y, p y * f y) - ∑ y, q y * f y| ≤ B * r := by
  have hz : ∑ y, (p y - q y) * (B/2) = 0 := by
    rw [← sum_mul, sum_sub_distrib, hp.2, hq.2, sub_self, zero_mul]
  calc
    _ = |∑ y, (p y - q y) * (f y - B/2)| := by
      simp only [mul_sub, sum_sub_distrib, hz, sub_zero]
      simp only [sub_mul, sum_sub_distrib]
    _ ≤ ∑ y, |(p y - q y) * (f y - B/2)| := abs_sum_le_sum_abs _ _
    _ ≤ ∑ y, |p y - q y| * (B/2) := by
      apply sum_le_sum
      intro y _
      rw [abs_mul]
      exact mul_le_mul_of_nonneg_left (abs_le.mpr (by
        constructor <;> linarith [(hf y).1, (hf y).2])) (abs_nonneg _)
    _ = B * (l1 p q / 2) := by rw [← sum_mul, l1]; ring
    _ ≤ _ := mul_le_mul_of_nonneg_left htv hB

/-- Histories are the state of the causal interpreter. At depth H only finitely
many states are reachable. A finite-state controller can be unfolded on them. -/
structure Interpreter (A K : ℕ) where
  step : History A K → Fin A → Fin K → ℝ
  terminal : History A K → ℝ

def value (I : Interpreter A K) (p : Kernel A K) (π : Selector A K) :
    ℕ → History A K → ℝ
  | 0, h => I.terminal h
  | t+1, h => ∑ y, p (π h) y * (I.step h (π h) y + value I p π t ((π h,y)::h))

def sensitivity (H : ℕ) (u B : ℝ) : ℝ := H * (H+1 : ℝ) / 2 * u + H * B

structure Bounded (I : Interpreter A K) (u B : ℝ) : Prop where
  hu : 0 ≤ u
  hB : 0 ≤ B
  step : ∀ h a y, I.step h a y ∈ Set.Icc 0 u
  terminal : ∀ h, I.terminal h ∈ Set.Icc 0 B

variable {I : Interpreter A K} {p q : Kernel A K} {u B r ζ : ℝ}

private theorem value_range (hi : Bounded I u B) (hp : ∀ a, Simplex (p a))
    (π : Selector A K) (T : ℕ) (h : History A K) :
    value I p π T h ∈ Set.Icc 0 (T*u+B) := by
  induction T generalizing h with
  | zero => simpa [value] using hi.terminal h
  | succ t ih =>
    rw [value]
    constructor
    · exact sum_nonneg fun y _ => mul_nonneg ((hp _).1 y)
        (add_nonneg (hi.step _ _ _).1 (ih _).1)
    · apply le_trans _ (mean_const (hp (π h)) _).le
      refine sum_le_sum fun y _ => mul_le_mul_of_nonneg_left ?_ ((hp _).1 y)
      push_cast
      linarith [(hi.step h (π h) y).2, (ih ((π h,y)::h)).2]

/-- Shared policy, shared interpreter, arbitrary adaptive actions. -/
theorem SamplingExecutionBridge (hi : Bounded I u B)
    (hp : ∀ a, Simplex (p a)) (hq : ∀ a, Simplex (q a))
    (htv : ∀ a, l1 (p a) (q a) / 2 ≤ r) (π : Selector A K) (H : ℕ) (h : History A K) :
    |value I p π H h - value I q π H h| ≤ sensitivity H u B * r := by
  induction H generalizing h with
  | zero => simp [value, sensitivity]
  | succ t ih =>
    let f := fun (k : Kernel A K) y => I.step h (π h) y + value I k π t ((π h,y)::h)
    have bound (y) : f q y ∈ Set.Icc 0 (((t:ℝ)+1)*u+B) := by
      have hs := hi.step h (π h) y
      have hv := value_range hi hq π t ((π h,y)::h)
      exact ⟨add_nonneg hs.1 hv.1, by unfold f; linarith [hs.2,hv.2]⟩
    have localTV := tv_range (hp _) (hq _) (htv (π h))
      (add_nonneg (mul_nonneg (by positivity) hi.hu) hi.hB) (f q) bound
    have future : |(∑ y, p (π h) y * f p y) - ∑ y, p (π h) y * f q y| ≤
        sensitivity t u B * r := by
      rw [← sum_sub_distrib]
      apply (abs_sum_le_sum_abs _ _).trans
      apply le_trans _ (mean_const (hp (π h)) _).le
      refine sum_le_sum fun y _ => ?_
      rw [← mul_sub, abs_mul, abs_of_nonneg ((hp _).1 y)]
      unfold f
      rw [add_sub_add_left_eq_sub]
      exact mul_le_mul_of_nonneg_left (ih _) ((hp _).1 y)
    rw [value, value]
    exact (abs_sub_le _ (∑ y, p (π h) y * f q y) _).trans <|
      (add_le_add future localTV).trans (by unfold sensitivity; push_cast; apply le_of_eq; ring)

theorem p3_step_loss (hi : Bounded I 1 0)
    (hp : ∀ a, Simplex (p a)) (hq : ∀ a, Simplex (q a))
    (htv : ∀ a, l1 (p a) (q a) / 2 ≤ r) (π : Selector A K) (H : ℕ) :
    |value I p π H [] - value I q π H []| ≤ H * (H+1 : ℝ) / 2 * r := by
  simpa [sensitivity] using SamplingExecutionBridge hi hp hq htv π H []

theorem p3_terminal_loss (H : ℕ) (hi : Bounded I 0 B)
    (hp : ∀ a, Simplex (p a)) (hq : ∀ a, Simplex (q a))
    (htv : ∀ a, l1 (p a) (q a) / 2 ≤ r) (π : Selector A K) :
    |value I p π H [] - value I q π H []| ≤ H * B * r := by
  simpa [sensitivity] using SamplingExecutionBridge hi hp hq htv π H []

/-- For loss in [0,H], the coefficient H applies when the TV control is on
the distribution of complete trajectories (here indexed by Fin K). -/
theorem p3_trajectory_tv (H : ℕ) {P Q : Fin K → ℝ} (hp : Simplex P) (hq : Simplex Q)
    (htv : l1 P Q / 2 ≤ r) (loss : Fin K → ℝ) (hl : ∀ i, loss i ∈ Set.Icc 0 (H : ℝ)) :
    |(∑ y, P y * loss y) - ∑ y, Q y * loss y| ≤ H * r :=
  tv_range hp hq htv (Nat.cast_nonneg _) loss hl

theorem p3_sampling_execution_bridge_regret (hi : Bounded I u B)
    (hp : ∀ a, Simplex (p a)) (hq : ∀ a, Simplex (q a))
    (htv : ∀ a, l1 (p a) (q a) / 2 ≤ r) (H : ℕ)
    (safe : Finset (Selector A K)) {π : Selector A K} (hs : π ∈ safe)
    (near : ∀ σ ∈ safe, value I q π H [] ≤ value I q σ H [] + ζ) :
    value I p π H [] - safe.inf' ⟨π,hs⟩ (fun σ => value I p σ H []) ≤
      ζ + 2 * sensitivity H u B * r := by
  obtain ⟨σ,hσ,he⟩ := exists_mem_eq_inf' (show safe.Nonempty from ⟨π,hs⟩)
    (fun σ => value I p σ H [])
  rw [he]
  linarith [near σ hσ, (abs_le.mp (SamplingExecutionBridge hi hp hq htv π H [])).2,
    (abs_le.mp (SamplingExecutionBridge hi hp hq htv σ H [])).1]

def rare (r : ℝ) (y : Fin 2) := if y = 0 then 1-r else r
def catastrophe (y : Fin 2) : ℝ := if y = 0 then 0 else 1

theorem rare_simplex {r : ℝ} (hl : 0 ≤ r) (hu : r ≤ 1) : Simplex (rare r) := by
  constructor
  · intro y
    unfold rare
    split
    · exact sub_nonneg.mpr hu
    · exact hl
  · simp [Fin.sum_univ_two, rare]

theorem p3_tv_expected_bound_not_worst_path :
    Simplex (rare (1/100)) ∧ Simplex pointCoin ∧
    l1 (rare (1/100)) pointCoin / 2 = 1/100 ∧
    (∑ y, rare (1/100) y * catastrophe y) - (∑ y, pointCoin y * catastrophe y) = 1/100 ∧
    (∃ y, 0 < rare (1/100) y ∧ catastrophe y = 1) ∧
    (∀ y, 0 < pointCoin y → catastrophe y = 0) := by
  refine ⟨rare_simplex (by norm_num) (by norm_num), p1_support_loss.1, ?_⟩
  norm_num [l1, rare, pointCoin, catastrophe, Fin.sum_univ_two, Fin.exists_fin_two, Fin.forall_fin_two]

def anyHit (p : Fin 2 → ℝ) : ℝ :=
  ∑ y, ∑ z, p y * p z * (if y = 0 ∧ z = 0 then 0 else 2)

theorem p3_trajectory_range_counterexample :
    Simplex (rare (1/10)) ∧ Simplex pointCoin ∧
    l1 (rare (1/10)) pointCoin / 2 = 1/10 ∧
    anyHit (rare (1/10)) - anyHit pointCoin = 38/100 ∧ (2:ℝ)*(1/10) < 38/100 := by
  refine ⟨rare_simplex (by norm_num) (by norm_num), p1_support_loss.1, ?_⟩
  norm_num [l1, anyHit, rare, pointCoin, Fin.sum_univ_two]

end Simulation

section SampleSize

def sampleSize (a s : ℝ) := ⌈(4*a*s)*Real.log (4*a*s)⌉₊

private theorem sample_bounds {a s : ℝ} (ha : 1 ≤ a) (hs : 1 ≤ s) :
    1 ≤ Real.log (4*a*s) ∧ 1 ≤ (sampleSize a s : ℝ) ∧
    Real.log (sampleSize a s + 1 : ℝ) ≤ 2 * Real.log (4*a*s) := by
  let x := 4*a*s
  have hx : 4 ≤ x := by unfold x; nlinarith
  have hx' : 0 < x := by linarith
  have hl : 1 ≤ Real.log x := by
    have h := Real.log_le_log (by norm_num : (0:ℝ) < 4) hx
    rw [show (4:ℝ) = 2^2 by norm_num, Real.log_pow] at h
    push_cast at h
    linarith [Real.log_two_gt_d9]
  have hm : x * Real.log x ≤ (sampleSize a s : ℝ) := Nat.le_ceil _
  have hi : (sampleSize a s : ℝ) < x * Real.log x + 1 :=
    Nat.ceil_lt_add_one (mul_nonneg hx'.le (by linarith))
  refine ⟨hl, by nlinarith, ?_⟩
  have hsquare : (sampleSize a s : ℝ) + 1 ≤ x^2 := by
    nlinarith [Real.log_le_sub_one_of_pos hx']
  have h := Real.log_le_log (by positivity) hsquare
  rw [Real.log_pow] at h
  push_cast at h
  exact h

theorem p4_closed_form_sample_bound {a s : ℝ} (ha : 1 ≤ a) (hs : 1 ≤ s) :
    a * (Real.log (sampleSize a s : ℝ) + s) ≤ sampleSize a s := by
  obtain ⟨hl,hm,hu⟩ := sample_bounds ha hs
  have hm' := (Real.log_le_log (by linarith : 0 < (sampleSize a s : ℝ))
    (le_add_of_nonneg_right (by norm_num : (0:ℝ) ≤ 1))).trans hu
  have hb : Real.log (sampleSize a s : ℝ) + s ≤ 4*s*Real.log (4*a*s) := by nlinarith
  exact (mul_le_mul_of_nonneg_left hb (by linarith : 0 ≤ a)).trans
    (by unfold sampleSize; convert Nat.le_ceil (4*a*s*Real.log (4*a*s)) using 1; ring)

def sampleFactor (D gap : ℝ) := max 1 (2*D^2/gap^2)
def sampleScale (A K : ℕ) (δ : ℝ) := Real.log (A/δ) + K
def perArm (A K : ℕ) (δ D gap : ℝ) := sampleSize (sampleFactor D gap) (sampleScale A K δ)

/-- Bound the actual log(m+1) term, including its alphabet multiplier. -/
theorem p4_radius_sufficient {δ D gap : ℝ} (hA : 1 ≤ A) (hK : 1 ≤ K)
    (hd : 0 < δ) (hd' : δ ≤ 1) (hgap : 0 < gap) :
    2 * D * radius A K δ (perArm A K δ D gap) ≤ gap := by
  let a := sampleFactor D gap
  let s := sampleScale A K δ
  let m := sampleSize a s
  let L := Real.log (4*a*s)
  let w := Real.log (A/δ) + ((K-1 : ℕ) : ℝ) * Real.log (m+1 : ℝ)
  have ha : 1 ≤ a := le_max_left _ _
  have hk : (1 : ℝ) ≤ K := by exact_mod_cast hK
  have hlog : 0 ≤ Real.log (A/δ) :=
    Real.log_nonneg ((one_le_div hd).mpr (hd'.trans (by exact_mod_cast hA)))
  have hs : 1 ≤ s := by unfold s sampleScale; linarith
  obtain ⟨hl,hm,hu⟩ := sample_bounds ha hs
  have hw : w ≤ 4*s*L := by
    have h1 := mul_le_mul_of_nonneg_left hu (Nat.cast_nonneg (K-1) (α := ℝ))
    have h2 : ((K-1 : ℕ) : ℝ) ≤ K := by exact_mod_cast Nat.sub_le K 1
    change 1 ≤ L at hl
    change ((K-1 : ℕ) : ℝ) * Real.log (m+1 : ℝ) ≤ ((K-1 : ℕ) : ℝ) * (2 * L) at h1
    have h3 : s = Real.log (A/δ) + K := rfl
    unfold w
    rw [h3]
    nlinarith [mul_nonneg hlog (show 0 ≤ L - 1 by linarith)]
  have hw0 : 0 ≤ w := add_nonneg hlog (mul_nonneg (Nat.cast_nonneg _)
    (Real.log_nonneg (by simp)))
  have enough : 2 * D^2 * w ≤ m * gap^2 := by
    have h1 := mul_le_mul_of_nonneg_left hw (show 0 ≤ a by linarith)
    have h2 := mul_le_mul_of_nonneg_right (show 2*D^2/gap^2 ≤ a from le_max_right _ _) hw0
    have h3 : 4*a*s*L ≤ (m : ℝ) := Nat.le_ceil _
    have h4 : 2*D^2/gap^2*w ≤ m := by linarith
    rw [div_mul_eq_mul_div] at h4
    exact (div_le_iff₀ (by positivity : 0 < gap^2)).mp h4
  change 2 * D * Real.sqrt (w / (2 * max 1 (m : ℝ))) ≤ gap
  rw [max_eq_right hm]
  have hm0 : 0 < (m : ℝ) := by exact lt_of_lt_of_le zero_lt_one hm
  apply le_of_sq_le_sq _ hgap.le
  rw [mul_pow, Real.sq_sqrt (by positivity)]
  field_simp
  linarith

theorem p4_sample_complexity_regret_le_eps {p q : Kernel A K} {I : Interpreter A K}
    {u B ε ζ δ : ℝ} (hA : 1 ≤ A) (hK : 1 ≤ K) (hd : 0 < δ) (hd' : δ ≤ 1)
    (_hζ : 0 ≤ ζ) (he : ζ < ε) (hi : Bounded I u B) (H : ℕ)
    (hp : ∀ a, Simplex (p a)) (hq : ∀ a, Simplex (q a))
    (confidence : ∀ a, l1 (p a) (q a) ≤ 2 * radius A K δ
      (perArm A K δ (sensitivity H u B) (ε-ζ)))
    (safe : Finset (Selector A K)) {π : Selector A K} (hs : π ∈ safe)
    (near : ∀ σ ∈ safe, value I q π H [] ≤ value I q σ H [] + ζ) :
    value I p π H [] - safe.inf' ⟨π,hs⟩ (fun σ => value I p σ H []) ≤ ε := by
  have hb := p4_radius_sufficient (D := sensitivity H u B) hA hK hd hd' (sub_pos.mpr he)
  have htv := fun a => (div_le_iff₀ (by norm_num : (0:ℝ) < 2)).mpr
    ((confidence a).trans_eq (mul_comm _ _))
  linarith [p3_sampling_execution_bridge_regret hi hp hq htv H safe hs near]

/-- Choose any under-sampled arm. The fallback is never reached during the
first A*m draws, regardless of the observed letters. -/
def fillArm (defaultArm : Fin A) (m : ℕ) (h : History A K) : Fin A :=
  if hshort : ∃ a, (samplesOf a h).length < m then Classical.choose hshort else defaultArm

private theorem balanced_mean {p : Kernel A K} (hp : ∀ a, Simplex (p a)) (b : Fin A) (m : ℕ)
    {F G : History A K → ℝ}
    (le : ∀ h, (∀ a, (samplesOf a h).length = m) → F h ≤ G h) :
    treeMean p (fillArm b m) F (A*m) [] ≤ treeMean p (fillArm b m) G (A*m) [] := by
  suffices aux : ∀ (t : ℕ) (h : History A K), (∀ a, (samplesOf a h).length ≤ m) →
      (∑ a, (samplesOf a h).length) + t = A*m →
      treeMean p (fillArm b m) F t h ≤ treeMean p (fillArm b m) G t h from
    aux _ [] (by simp [samplesOf]) (by simp [samplesOf])
  intro t
  induction t with
  | zero =>
    intro h hm ht
    apply le
    have eq : ∑ a, (samplesOf a h).length = ∑ _ : Fin A, m := by simpa using ht
    intro a
    by_contra hne
    have hlt := sum_lt_sum (s := univ) (fun i _ => hm i)
      ⟨a,mem_univ _,lt_of_le_of_ne (hm a) hne⟩
    exact hlt.ne eq
  | succ t ih =>
    intro h hm ht
    have more : ∃ a, (samplesOf a h).length < m := by
      by_contra! hn
      have eq (a) := (hm a).antisymm (hn a)
      simp [eq] at ht
    let a := fillArm b m h
    have short : (samplesOf a h).length < m := by
      unfold a fillArm
      rw [dite_eq_left more]
      exact Classical.choose_spec more
    rw [treeMean, treeMean]
    refine sum_le_sum fun y _ => mul_le_mul_of_nonneg_left (ih _ ?_ ?_) ((hp _).1 y)
    · intro i
      change (samplesOf i ((a,y)::h)).length ≤ m
      rw [samplesOf]
      split
      · subst i; exact short
      · exact hm i
    · have inc (i) : (samplesOf i ((a,y)::h)).length =
          (samplesOf i h).length + if i = a then 1 else 0 := by
        simp only [samplesOf]; split <;> simp
      change (∑ i, (samplesOf i ((a,y)::h)).length) + t = A*m
      simp only [inc, sum_add_distrib, sum_ite_eq', mem_univ, ite_true]
      omega

/-- Under the sampling law, with no assumed confidence event, every safe
empirical near-minimizer (including one selected after sampling) is protected. -/
theorem p4_balanced_sampling_guarantee {p : Kernel A K} {I : Interpreter A K}
    {u B ε ζ δ : ℝ} (b : Fin A) (hK : 1 ≤ K) (hd : 0 < δ) (hd' : δ ≤ 1)
    (hζ : 0 ≤ ζ) (he : ζ < ε) (hi : Bounded I u B) (H : ℕ)
    (hp : ∀ a, Simplex (p a)) (safe : Finset (Selector A K)) :
    let m := perArm A K δ (sensitivity H u B) (ε-ζ)
    1 - δ ≤ prob p (fillArm b m) (A*m) (fun h =>
      let q := fun a => empirical (samplesOf a h)
      ∀ π, ∀ hs : π ∈ safe, (∀ σ ∈ safe, value I q π H [] ≤ value I q σ H [] + ζ) →
        value I p π H [] - safe.inf' ⟨π,hs⟩ (fun σ => value I p σ H []) ≤ ε) := by
  intro m
  have hA : 1 ≤ A := (Nat.zero_le b.val).trans_lt b.isLt
  have hlog : 0 ≤ Real.log (A/δ) :=
    Real.log_nonneg ((one_le_div hd).mpr (hd'.trans (by exact_mod_cast hA)))
  have hs : 1 ≤ sampleScale A K δ :=
    le_add_of_nonneg_of_le hlog (by exact_mod_cast hK)
  have hm : 1 ≤ (m : ℝ) :=
    (sample_bounds (show 1 ≤ sampleFactor (sensitivity H u B) (ε-ζ) from le_max_left _ _) hs).2.1
  apply (p1_common_confidence hK hp (fillArm b m) (A*m) hd).trans
  apply balanced_mean hp
  intro h count
  have hn (a) : 0 < (samplesOf a h).length := by
    rw [count]
    exact (show 1 ≤ m by exact_mod_cast hm)
  have imp : EveryPrefix (fun g => InRegion δ g p) h → InRegion δ h p :=
    fun hc => (everyPrefix_iff _ _).mp hc 0 (Nat.zero_le _)
  unfold eventValue
  split
  · rename_i hg
    apply le_of_eq
    symm
    apply ite_eq_left
    intro π hπ near
    exact p4_sample_complexity_regret_le_eps hA hK hd hd' hζ he hi H hp
      (fun a => empirical_simplex (hn a)) (fun a => by
        have hh := (imp hg a).2 (hn a)
        rw [count] at hh
        exact hh) safe hπ near
  · split <;> norm_num

/-- Ties are resolved from the observed kernel and the safe set alone. -/
def empiricalPolicy (I : Interpreter A K) (H : ℕ) (safe : Finset (Selector A K))
    (hs : safe.Nonempty) (q : Kernel A K) : Selector A K :=
  Classical.choose (exists_mem_eq_inf' hs (fun σ => value I q σ H []))

theorem p4_nonempty_safe_empirical_issuance {p : Kernel A K} {I : Interpreter A K}
    {u B ε ζ δ : ℝ} (b : Fin A) (hK : 1 ≤ K) (hd : 0 < δ) (hd' : δ ≤ 1)
    (hζ : 0 ≤ ζ) (he : ζ < ε) (hi : Bounded I u B) (H : ℕ)
    (hp : ∀ a, Simplex (p a)) (safe : Finset (Selector A K)) (hs : safe.Nonempty) :
    let m := perArm A K δ (sensitivity H u B) (ε-ζ)
    1 - δ ≤ prob p (fillArm b m) (A*m) (fun h =>
      let q := fun a => empirical (samplesOf a h)
      let π := empiricalPolicy I H safe hs q
      π ∈ safe ∧ value I q π H [] = safe.inf' hs (fun σ => value I q σ H []) ∧
      value I p π H [] - safe.inf' hs (fun σ => value I p σ H []) ≤ ε) := by
  intro m
  apply (p4_balanced_sampling_guarantee b hK hd hd' hζ he hi H hp safe).trans
  refine mean_mono hp _ ?_ _ [] (reach_nil _)
  intro h _
  apply event_mono
  intro good
  let q := fun a => empirical (samplesOf a h)
  obtain ⟨mem,eq⟩ := Classical.choose_spec (exists_mem_eq_inf' hs (fun σ => value I q σ H []))
  refine ⟨mem,eq.symm,good _ mem ?_⟩
  intro σ hσ
  exact eq.ge.trans ((inf'_le (fun τ => value I q τ H []) hσ).trans
    (le_add_of_nonneg_right hζ))

theorem p4_small_parameter_counterexample :
    4*(100 : ℝ)*(1/200) = 2 ∧ sampleSize 100 (1/200) = 2 ∧
    100 * (Real.log 2 + 1/200) > (sampleSize 100 (1/200) : ℝ) := by
  have h : sampleSize 100 (1/200) = 2 := by
    unfold sampleSize
    rw [show 4*(100 : ℝ)*(1/200) = 2 by norm_num, Nat.ceil_eq_iff (by decide : 2 ≠ 0)]
    norm_num
    constructor <;> linarith [Real.log_two_gt_d9, Real.log_two_lt_d9]
  refine ⟨by norm_num, h, ?_⟩
  rw [h]
  push_cast
  linarith [Real.log_two_gt_d9]

end SampleSize

end

section RuntimeContracts

open Finset

/-- Source offsets count bytes and the high endpoint is exclusive. -/
structure SpanAssertion where
  sourceId : ℕ
  rev : ℕ
  spanLo : ℕ
  spanHi : ℕ
  deriving DecidableEq

structure DeliveredSpan where
  sourceId : ℕ
  rev : ℕ
  start : ℕ
  bytes : List UInt8

abbrev Replay := ℕ → ℕ → List UInt8

def coversByte (r : SpanAssertion) (i : ℕ) (w : DeliveredSpan) : Bool :=
  decide (w.sourceId = r.sourceId ∧ w.rev = r.rev ∧ w.start ≤ i ∧ i < w.start + w.bytes.length)

/-- At least one fragment supplies each requested byte. Every overlapping
fragment from that revision must replay it, even if another copy is correct. -/
def eligibleUnion (src : Replay) (W : List DeliveredSpan) (r : SpanAssertion) : Bool :=
  let bytes := src r.sourceId r.rev
  decide (r.spanLo < r.spanHi ∧ r.spanHi ≤ bytes.length) &&
    ((List.range (r.spanHi - r.spanLo)).map (r.spanLo + ·)).all fun i =>
      W.any (coversByte r i) && W.all fun w =>
        !(coversByte r i w) || decide (w.bytes[i - w.start]? = bytes[i]?)

def eligible (src : Replay) (a : SpanAssertion) (W : List DeliveredSpan) : Bool :=
  eligibleUnion src W a

theorem s18_minimal_span_attachment (src : Replay) (r : SpanAssertion) (W : List DeliveredSpan) :
    eligible src r W = true ↔
      (r.spanLo < r.spanHi ∧ r.spanHi ≤ (src r.sourceId r.rev).length) ∧
      ∀ i, r.spanLo ≤ i ∧ i < r.spanHi →
        (∃ w ∈ W, coversByte r i w = true) ∧
        ∀ w ∈ W, coversByte r i w = true →
          w.bytes[i - w.start]? = (src r.sourceId r.rev)[i]? := by
  have mem (i) : i ∈ (List.range (r.spanHi - r.spanLo)).map (r.spanLo + ·) ↔
      r.spanLo ≤ i ∧ i < r.spanHi := by
    simp only [List.mem_map, List.mem_range]
    constructor
    · rintro ⟨j,hj,eq⟩; omega
    · intro h; exact ⟨i - r.spanLo, by omega, by omega⟩
  simp only [eligible, eligibleUnion, Bool.and_eq_true, decide_eq_true_eq,
    List.all_eq_true, List.any_eq_true, mem]
  refine and_congr_right fun _ => forall_congr' fun i => imp_congr_right fun _ =>
    and_congr_right fun _ => forall_congr' fun w => imp_congr_right fun _ => ?_
  cases coversByte r i w <;> simp

theorem s18_whole_record_rejection :
    let src : Replay := fun _ _ => [10,20,30,40]
    let w : DeliveredSpan := ⟨7,3,1,[20,30]⟩
    eligible src ⟨7,3,1,3⟩ [w] = true ∧ eligible src ⟨7,3,0,4⟩ [w] = false ∧
    eligible src ⟨7,3,1,3⟩ [⟨7,3,1,[20,31]⟩] = false ∧
    eligible src ⟨7,2,1,3⟩ [w] = false := by decide

theorem s18_union_replay_examples :
    let src : Replay := fun _ _ => [10,20,30,40]
    eligibleUnion src [⟨7,3,1,[20]⟩,⟨7,3,2,[30]⟩] ⟨7,3,1,3⟩ = true ∧
    eligibleUnion src [⟨7,3,1,[20]⟩,⟨7,3,3,[40]⟩] ⟨7,3,1,4⟩ = false ∧
    eligibleUnion src [⟨7,3,1,[20,30]⟩,⟨7,3,2,[31]⟩] ⟨7,3,1,3⟩ = false ∧
    eligibleUnion src [⟨7,3,1,[20]⟩,⟨7,4,2,[30]⟩] ⟨7,3,1,3⟩ = false := by decide

inductive Amount
  | exactValue (q : ℚ)
  | lowerBound (q : ℚ) (strict : Bool)
  deriving DecidableEq

def exactAmount : Amount → Option ℚ
  | .exactValue q => some q
  | .lowerBound _ _ => none

def Amount.boundPart : Amount → ℚ
  | .exactValue _ => 0
  | .lowerBound q _ => q

def Amount.isStrict : Amount → Bool
  | .exactValue _ => false
  | .lowerBound _ strict => strict

def Amount.admits (a : Amount) (actual : ℚ) : Prop :=
  match a with
  | .exactValue q => actual = q
  | .lowerBound q true => q < actual
  | .lowerBound q false => q ≤ actual

/-- Probe aliases disappear before either eligibility or arithmetic is evaluated. -/
def verifiedSet (src : Replay) (W : List DeliveredSpan) (bind : ℕ → SpanAssertion)
    (hits : List ℕ) : Finset SpanAssertion :=
  (hits.map bind).toFinset.filter fun r => eligibleUnion src W r

structure VerifiedSummary where
  count : ℕ
  payloads : Finset (SpanAssertion × Amount)
  exactSum : ℚ
  lowerBoundSum : ℚ
  hasStrictLower : Bool

def VerifiedSummary.combinedLower (s : VerifiedSummary) := s.exactSum + s.lowerBoundSum

def verifiedSummary (s : Finset SpanAssertion) (amount : SpanAssertion → Amount) :
    VerifiedSummary :=
  ⟨s.card, s.image fun r => (r, amount r),
    ∑ r ∈ s, (exactAmount (amount r)).getD 0,
    ∑ r ∈ s, (amount r).boundPart,
    decide (∃ r ∈ s, (amount r).isStrict = true)⟩

theorem s18_alias_deduplication (src : Replay) (W : List DeliveredSpan)
    (bind : ℕ → SpanAssertion) {i j : ℕ} (same : bind i = bind j)
    (ok : eligibleUnion src W (bind i) = true) :
    verifiedSet src W bind [i,j] = {bind i} ∧ (verifiedSet src W bind [i,j]).card = 1 := by
  have hs : verifiedSet src W bind [i,j] = {bind i} := by
    ext r
    simp [verifiedSet, ← same]
    exact fun h => h ▸ ok
  exact ⟨hs, by rw [hs, card_singleton]⟩

theorem s18_verified_set_arithmetic (src : Replay) (W : List DeliveredSpan)
    (bind : ℕ → SpanAssertion) (hits : List ℕ) (amount : SpanAssertion → Amount) :
    let s := verifiedSet src W bind hits
    (∀ r, r ∈ s ↔ (∃ i ∈ hits, bind i = r) ∧ eligibleUnion src W r = true) ∧
    (verifiedSummary s amount).count = s.card ∧
    (verifiedSummary s amount).exactSum =
      ∑ r ∈ s, (match amount r with | .exactValue q => q | .lowerBound _ _ => 0) ∧
    (∀ r ∈ s, (r,amount r) ∈ (verifiedSummary s amount).payloads) := by
  intro s
  refine ⟨by simp [s, verifiedSet], rfl, ?_, ?_⟩
  · dsimp only [verifiedSummary]
    apply sum_congr rfl
    intro r _
    cases amount r <;> rfl
  · intro r hr
    exact mem_image.mpr ⟨r,hr,rfl⟩

theorem s18_verified_summary_exact_and_interval (s : Finset SpanAssertion)
    (amount : SpanAssertion → Amount) (actual : SpanAssertion → ℚ)
    (valid : ∀ r ∈ s, (amount r).admits (actual r)) :
    let summary := verifiedSummary s amount
    summary.combinedLower ≤ ∑ r ∈ s, actual r ∧
    (summary.hasStrictLower = true → summary.combinedLower < ∑ r ∈ s, actual r) ∧
    (∀ r ∈ s, ∀ q strict, amount r = .lowerBound q strict →
      (r, Amount.lowerBound q strict) ∈ summary.payloads ∧ exactAmount (amount r) = none) := by
  let lower := fun r => (exactAmount (amount r)).getD 0 + (amount r).boundPart
  have point (r) (hr : r ∈ s) :
      lower r ≤ actual r ∧ ((amount r).isStrict = true → lower r < actual r) := by
    have h := valid r hr
    unfold lower
    cases e : amount r with
    | exactValue q =>
      simp [e, Amount.admits] at h
      simp [exactAmount, Amount.boundPart, Amount.isStrict, h]
    | lowerBound q strict =>
      rw [e] at h
      cases strict
      · simpa [exactAmount, Amount.boundPart, Amount.isStrict] using
          (show q ≤ actual r from h)
      · have hlt : q < actual r := h
        simp [exactAmount, Amount.boundPart, Amount.isStrict, hlt, hlt.le]
  intro summary
  have total : summary.combinedLower = ∑ r ∈ s, lower r := (sum_add_distrib).symm
  rw [total]
  refine ⟨sum_le_sum fun r hr => (point r hr).1, ?_, ?_⟩
  · intro strict
    obtain ⟨r,hr,h⟩ := of_decide_eq_true strict
    exact sum_lt_sum (fun i hi => (point i hi).1) ⟨r,hr,(point r hr).2 h⟩
  · intro r hr q strict eq
    exact ⟨mem_image.mpr ⟨r,hr,by rw [eq]⟩, by rw [eq]; rfl⟩

theorem s18_over_one_thousand :
    let r : SpanAssertion := ⟨1,2,0,1⟩
    let summary := verifiedSummary {r} (fun _ => .lowerBound 1000 true)
    summary.exactSum = 0 ∧ summary.combinedLower = 1000 ∧ summary.hasStrictLower = true ∧
    (r, Amount.lowerBound 1000 true) ∈ summary.payloads ∧
    (r, Amount.exactValue 1000) ∉ summary.payloads ∧
    exactAmount (.lowerBound 1000 true) = none ∧
    ∀ total, (Amount.lowerBound 1000 true).admits total → 1000 < total := by
  simp [verifiedSummary, VerifiedSummary.combinedLower, exactAmount, Amount.boundPart,
    Amount.isStrict, Amount.admits]

theorem s18_mixed_verified_amounts :
    let bind := fun i => (⟨7,3,i%3,i%3+1⟩ : SpanAssertion)
    let s := verifiedSet (fun _ _ => [10,20,30]) [⟨7,3,0,[10,20,30]⟩] bind [0,1,2,3]
    let summary := verifiedSummary s fun r =>
      if r.spanLo = 2 then .lowerBound 1000 true else .exactValue ((r.spanLo + 1 : ℚ)/3)
    summary.count = 3 ∧ summary.exactSum = 1 ∧ summary.lowerBoundSum = 1000 ∧
    summary.combinedLower = 1001 ∧ summary.hasStrictLower = true := by
  have hs : verifiedSet (fun _ _ => [10,20,30]) [⟨7,3,0,[10,20,30]⟩]
      (fun i => ⟨7,3,i%3,i%3+1⟩) [0,1,2,3] = {⟨7,3,0,1⟩,⟨7,3,1,2⟩,⟨7,3,2,3⟩} := by decide
  dsimp only
  rw [hs]
  norm_num [verifiedSummary, VerifiedSummary.combinedLower, exactAmount, Amount.boundPart,
    Amount.isStrict, Finset.sum_insert]

inductive TemporalClaimPayload
  | resolvedEventInterval (lo hi : Int)
  | unresolvedRelativeCandidates (cands : List Int)
  | utteranceSourceTime (day : Int)
  | untypedAppendedDay (day : Int)
  deriving DecidableEq

/-- Repeated attestations of the same interval are consistent. An utterance
timestamp cannot act as a witness for an event date. -/
def validateTemporalPublication : List TemporalClaimPayload → Bool
  | .resolvedEventInterval lo hi :: rest =>
    decide (lo ≤ hi) && rest.all fun p => decide (p = .resolvedEventInterval lo hi)
  | _ => false

theorem s18_typed_temporal_roles (payloads : List TemporalClaimPayload) :
    validateTemporalPublication payloads = true ↔
      ∃ lo hi rest, payloads = .resolvedEventInterval lo hi :: rest ∧
        lo ≤ hi ∧ ∀ p ∈ rest, p = .resolvedEventInterval lo hi := by
  cases payloads with
  | nil => simp [validateTemporalPublication]
  | cons p rest => cases p <;> simp [validateTemporalPublication]

theorem s18_temporal_publication_examples :
    validateTemporalPublication [.resolvedEventInterval 12 13] = true ∧
    validateTemporalPublication [] = false ∧
    validateTemporalPublication [.resolvedEventInterval 13 12] = false ∧
    validateTemporalPublication [.resolvedEventInterval 12 13, .untypedAppendedDay 14] = false ∧
    validateTemporalPublication [.utteranceSourceTime 14] = false ∧
    validateTemporalPublication [.unresolvedRelativeCandidates [12,14]] = false ∧
    validateTemporalPublication [.resolvedEventInterval 12 12,
      .resolvedEventInterval 14 14] = false := by decide

structure Enumeration where
  incompleteEnumeration : Bool
  directAttested : Bool
  deriving DecidableEq

/-- A column contains the complete ordered candidate list for one holder and slot.
Delivery is a set of canonical, replay-verified bindings in the same snapshot. -/
structure SlotDirectory where
  holder : ℕ
  slotKey : ℕ
  candidates : List SpanAssertion

def SlotDirectory.unresolved (d : SlotDirectory) (delivered : Finset SpanAssertion) :=
  d.candidates.filter fun r => decide (r ∉ delivered)

theorem s18_unresolved_directory_difference (d : SlotDirectory)
    (delivered : Finset SpanAssertion) :
    (d.unresolved delivered).toFinset = d.candidates.toFinset \ delivered := by
  ext r
  simp [SlotDirectory.unresolved]

def enumerateFromDirectory (d : SlotDirectory) (delivered : Finset SpanAssertion) :
    Enumeration :=
  let more := !(d.unresolved delivered).isEmpty
  ⟨more, !d.candidates.isEmpty && !more⟩

inductive Hint
  | openPointer (binding : SpanAssertion)
  | adjacency (binding : SpanAssertion)
  | freeQuery
  deriving DecidableEq

def nextHintFromDirectory (d : SlotDirectory) (delivered : Finset SpanAssertion)
    (adjacent : List SpanAssertion) : Hint :=
  match d.unresolved delivered with
  | r::_ => .openPointer r
  | [] => match adjacent with
    | r::_ => .adjacency r
    | [] => .freeQuery

theorem s18_incomplete_enumeration_gating (d : SlotDirectory) (delivered : Finset SpanAssertion)
    (missing : ∃ r ∈ d.candidates, r ∉ delivered) :
    (d.candidates.toFinset ∩ delivered).card < d.candidates.toFinset.card ∧
    (enumerateFromDirectory d delivered).incompleteEnumeration = true ∧
    (enumerateFromDirectory d delivered).directAttested = false := by
  obtain ⟨r,hr,hn⟩ := missing
  have unresolved : r ∈ d.unresolved delivered := by simp [SlotDirectory.unresolved, hr, hn]
  have more : (d.unresolved delivered).isEmpty = false := by
    cases h : d.unresolved delivered with
    | nil => rw [h] at unresolved; contradiction
    | cons => rfl
  refine ⟨card_lt_card ⟨inter_subset_left, ?_⟩, by simp [enumerateFromDirectory, more],
    by simp [enumerateFromDirectory, more]⟩
  intro hall
  exact hn (mem_inter.mp (hall (List.mem_toFinset.mpr hr))).2

theorem s18_pointer_priority (d : SlotDirectory) (delivered : Finset SpanAssertion)
    (adjacent : List SpanAssertion) (missing : ∃ r ∈ d.candidates, r ∉ delivered) :
    ∃ r ∈ d.candidates, r ∉ delivered ∧
      nextHintFromDirectory d delivered adjacent = .openPointer r := by
  have mem (r) : r ∈ d.unresolved delivered ↔ r ∈ d.candidates ∧ r ∉ delivered := by
    simp [SlotDirectory.unresolved]
  unfold nextHintFromDirectory
  cases he : d.unresolved delivered with
  | nil =>
    obtain ⟨j,hj,hj'⟩ := missing
    have h := (mem j).mpr ⟨hj,hj'⟩
    rw [he] at h
    contradiction
  | cons r xs =>
    have h := (mem r).mp (by rw [he]; simp)
    exact ⟨r,h.1,h.2,rfl⟩

theorem s18_silent_cutoff_undercount :
    let row := fun i => (⟨i,1,0,1⟩ : SpanAssertion)
    let d : SlotDirectory := ⟨1,2,(List.range 7).map row⟩
    let delivered := (d.candidates.take 6).toFinset
    delivered.card = 6 ∧ d.candidates.toFinset.card = 7 ∧
    d.unresolved delivered = [row 6] ∧
    nextHintFromDirectory d delivered [row 0] = .openPointer (row 6) ∧
    nextHintFromDirectory d delivered [] = .openPointer (row 6) ∧
    enumerateFromDirectory d delivered = ⟨true,false⟩ ∧
    enumerateFromDirectory d d.candidates.toFinset = ⟨false,true⟩ := by decide

def pairUtility (a b : ℕ) (v : ℚ) (s : Finset ℕ) :=
  if a ∈ s ∧ b ∈ s then v else 0

/-- One atomic proof closure at its encoded byte cost. Bundles with the same
obligation are alternative proofs, each sufficient on its own. -/
structure CompleteBundle where
  obligation : ℕ
  closure : Finset ℕ
  bytes : ℕ
  deriving DecidableEq

structure BundlePage where
  selected : List CompleteBundle
  deferredObligations : List CompleteBundle
  deriving DecidableEq

def BundlePage.totalBytes (page : BundlePage) := (page.selected.map CompleteBundle.bytes).sum

/-- First fit in the supplied order. A failed fit leaves the full remaining
budget available to subsequent bundles, including cheaper OR alternatives. -/
def packBundles (B : ℕ) : List CompleteBundle → BundlePage
  | [] => ⟨[],[]⟩
  | b::bs =>
    if b.bytes ≤ B then
      let rest := packBundles (B - b.bytes) bs
      { rest with selected := b :: rest.selected }
    else
      let rest := packBundles B bs
      { rest with deferredObligations := b :: rest.deferredObligations }

theorem s18_bundle_budget_and_accounting (B : ℕ) (bundles : List CompleteBundle) :
    let page := packBundles B bundles
    page.totalBytes ≤ B ∧ (page.selected ++ page.deferredObligations).Perm bundles := by
  induction bundles generalizing B with
  | nil => simp [packBundles, BundlePage.totalBytes]
  | cons b bs ih =>
    rw [packBundles]
    split
    · obtain ⟨cost,perm⟩ := ih (B - b.bytes)
      refine ⟨?_,perm.cons b⟩
      simp only [BundlePage.totalBytes, List.map_cons, List.sum_cons] at cost ⊢
      omega
    · obtain ⟨cost,perm⟩ := ih B
      exact ⟨cost, List.perm_middle.trans (perm.cons b)⟩

theorem s18_no_silent_bundle_drop (B : ℕ) (bundles : List CompleteBundle)
    {b : CompleteBundle} (h : b ∈ bundles) (miss : b ∉ (packBundles B bundles).selected) :
    b ∈ (packBundles B bundles).deferredObligations := by
  have mem := (s18_bundle_budget_and_accounting B bundles).2.mem_iff.mpr h
  exact (List.mem_append.mp mem).resolve_left miss

def closureUtility (goal : ℕ) (alternatives : List CompleteBundle) (visible : Finset ℕ) : ℕ :=
  if alternatives.any (fun b => decide (b.obligation = goal ∧ b.closure ⊆ visible)) then 1 else 0

theorem s18_competing_bundles :
    let a : CompleteBundle := ⟨1,{1,2},6⟩
    let b : CompleteBundle := ⟨2,{3,4},6⟩
    let page := packBundles 10 [a,b]
    10 < a.bytes + b.bytes ∧ page.totalBytes = 6 ∧
    page.selected = [a] ∧ page.deferredObligations = [b] := by decide

theorem s18_or_alternative_non_submodularity :
    let a : CompleteBundle := ⟨1,{1,2},6⟩
    let b : CompleteBundle := ⟨1,{3,4},4⟩
    let U := closureUtility 1 [a,b]
    U {1,2} = 1 ∧ U {3,4} = 1 ∧
    U {1} + U {2} < U ({1} ∪ {2}) + U ({1} ∩ {2}) ∧
    packBundles 4 [a,b] = ⟨[b],[a]⟩ := by decide

theorem s18_complementary_closure_protection {a b : ℕ} (hab : a ≠ b)
    {v threshold : ℚ} (hv : 0 < v) (ht : 0 < threshold) (cost : ℕ → ℕ) (budget : ℕ) :
    let U := pairUtility a b v
    let bundle : CompleteBundle := ⟨0,{a,b},cost a + cost b⟩
    let page := packBundles budget [bundle]
    U {a} - U ∅ = 0 ∧ U {b} - U ∅ = 0 ∧
    U (({a,b} : Finset ℕ).filter fun i => threshold ≤ U {i} - U ∅) = 0 ∧
    U {a,b} = v ∧ U ∅ < U {a,b} ∧
    (cost a + cost b ≤ budget → page = ⟨[bundle],[]⟩ ∧ U bundle.closure = v) ∧
    (budget < cost a + cost b → page = ⟨[],[bundle]⟩) := by
  have prune : ({a,b} : Finset ℕ).filter
      (fun i => threshold ≤ pairUtility a b v {i} - pairUtility a b v ∅) = ∅ := by
    ext i
    simp only [mem_filter, mem_insert, mem_singleton, notMem_empty, iff_false]
    rintro ⟨hi,h⟩
    rcases hi with hi | hi
    · subst i
      simp [pairUtility, Ne.symm hab, ht.not_ge] at h
    · subst i
      simp [pairUtility, hab, ht.not_ge] at h
  dsimp only
  rw [prune]
  by_cases fit : cost a + cost b ≤ budget
  · simp [pairUtility, hab, Ne.symm hab, hv, packBundles, fit, not_lt.mpr fit]
  · simp [pairUtility, hab, Ne.symm hab, hv, packBundles, fit]

theorem s18_capacity_not_union_closed :
    let cost := fun _ : ℕ => 1
    (∑ i ∈ ({1} : Finset ℕ), cost i) ≤ 1 ∧ (∑ i ∈ ({2} : Finset ℕ), cost i) ≤ 1 ∧
    1 < ∑ i ∈ ({1} ∪ {2} : Finset ℕ), cost i := by decide

inductive StopReason
  | completed
  | budgetTruncated
  | verificationFailed
  deriving DecidableEq

structure Receipt (α : Type) where
  incumbent : α
  stopReason : StopReason
  deriving DecidableEq

abbrev CertifiedAnswer {α : Type} (certified : α → Prop) := Subtype certified

inductive RoundCandidate {α : Type} (certified : α → Prop)
  | certified (inc : CertifiedAnswer certified)
  | uncertifiedTimedOut
  | verificationFailed

/-- The clock includes the cold snapshot. Crossing the deadline takes
precedence over any later verification result. -/
def commitRoundAtomic {α : Type} {certified : α → Prop} (old : CertifiedAnswer certified)
    (candidate : RoundCandidate certified) (coldLoadCost elapsed budget : ℕ) :
    Receipt (CertifiedAnswer certified) :=
  if coldLoadCost + elapsed ≤ budget then
    match candidate with
    | .certified next => ⟨next,.completed⟩
    | .uncertifiedTimedOut => ⟨old,.budgetTruncated⟩
    | .verificationFailed => ⟨old,.verificationFailed⟩
  else ⟨old,.budgetTruncated⟩

theorem s18_budget_clock_atomic_commit {α : Type} {certified : α → Prop}
    (old : CertifiedAnswer certified) (candidate : RoundCandidate certified)
    (coldLoadCost elapsed budget : ℕ) :
    let r := commitRoundAtomic old candidate coldLoadCost elapsed budget
    certified r.incumbent.val ∧
    (∀ next, r = ⟨next,.completed⟩ ↔
      candidate = .certified next ∧ coldLoadCost + elapsed ≤ budget) ∧
    (r.stopReason ≠ .completed → r.incumbent = old) ∧
    (budget < coldLoadCost + elapsed → r = ⟨old,.budgetTruncated⟩) := by
  refine ⟨Subtype.property _, ?_⟩
  by_cases fit : coldLoadCost + elapsed ≤ budget
  · cases candidate <;> simp [commitRoundAtomic, fit, not_lt.mpr fit]
  · simp [commitRoundAtomic, fit]

theorem s18_cold_load_reservation {α : Type} {certified : α → Prop}
    (old next : CertifiedAnswer certified) :
    9 ≤ (10 : ℕ) ∧ commitRoundAtomic old (.certified next) 3 9 10 =
      ⟨old,.budgetTruncated⟩ := by exact ⟨by decide,rfl⟩

theorem s18_uncertified_round_preserves_incumbent {α : Type} {certified : α → Prop}
    (old : CertifiedAnswer certified) (coldLoadCost elapsed budget : ℕ) :
    commitRoundAtomic old .uncertifiedTimedOut coldLoadCost elapsed budget =
      ⟨old,.budgetTruncated⟩ ∧
    (coldLoadCost + elapsed ≤ budget →
      commitRoundAtomic old .verificationFailed coldLoadCost elapsed budget =
        ⟨old,.verificationFailed⟩) := by
  constructor
  · simp [commitRoundAtomic]
  · intro fit; simp [commitRoundAtomic, fit]

structure UnverifiedPresuppositionClaim where
  missingTarget : ℕ

def acceptMissing (targets verified : Finset ℕ) (c : UnverifiedPresuppositionClaim) : Bool :=
  decide (c.missingTarget ∈ targets \ verified)

def adjudicate {α : Type} (targets verified : Finset ℕ) (c : UnverifiedPresuppositionClaim)
    (answer : α) : Option α :=
  if acceptMissing targets verified c then none else some answer

theorem s18_presupposition_binding {α : Type} (targets verified : Finset ℕ)
    (c : UnverifiedPresuppositionClaim) (answer : α) :
    (acceptMissing targets verified c = true ↔
      c.missingTarget ∈ targets ∧ c.missingTarget ∉ verified) ∧
    (targets ⊆ verified → acceptMissing targets verified c = false ∧
      adjudicate targets verified c answer = some answer) := by
  refine ⟨by simp [acceptMissing], ?_⟩
  intro h
  have no : c.missingTarget ∉ targets \ verified := fun hm =>
    (mem_sdiff.mp hm).2 (h (mem_sdiff.mp hm).1)
  simp [adjudicate, acceptMissing, no]

theorem s18_rejection_examples :
    acceptMissing {1,2} {1} ⟨2⟩ = true ∧
    acceptMissing {1,2} {1} ⟨3⟩ = false ∧ adjudicate {1,2} {1,2} ⟨2⟩ 42 = some 42 ∧
    (commitRoundAtomic (certified := fun n : ℕ => 0 < n) ⟨1,by decide⟩
      (.certified ⟨2,by decide⟩) 3 9 10).stopReason = .budgetTruncated := by decide

end RuntimeContracts

end AlayaFormal.Stage4Reconstruction.OperationalConfidenceBridge
