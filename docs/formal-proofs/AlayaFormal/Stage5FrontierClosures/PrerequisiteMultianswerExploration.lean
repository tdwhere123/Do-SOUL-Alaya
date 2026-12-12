module

public import AlayaFormal.Stage4Reconstruction.OperationalConfidenceBridge

@[expose] public section

namespace AlayaFormal.Stage5FrontierClosures.PrerequisiteMultianswerExploration

open AlayaFormal.Stage4Reconstruction.OperationalConfidenceBridge
open Finset Filter Topology

variable {A K : ℕ}

/-! ## The OR experiment

A seed fixes an entire contingent decision tree. A repeated observation is legal
but does not incur a second installation. The null world is `none`. -/

inductive Search (A : ℕ) where
  | halt (answer : Bool)
  | read (a : Fin A) (zero one : Search A)

def Search.run (world : Option (Fin A)) : Search A → Finset (Fin A) × Bool
  | .halt r => (∅, r)
  | .read a l r =>
    let tail := if world = some a then r.run world else l.run world
    (insert a tail.1, tail.2)

def touches (t : Search A) (w : Option (Fin A)) := (t.run w).1

theorem unchanged_until_touch (t : Search A) (i : Fin A) (hi : i ∉ touches t none) :
    t.run (some i) = t.run none := by
  induction t with
  | halt => rfl
  | read a l r ih _ =>
    simp [touches, Search.run] at hi
    simp [Search.run, hi.1, ih hi.2]

/-- Count a pair by whichever installation occurs first on the all-zero path.
On the diagonal both terms count, giving the extra linear term. -/
theorem first_touch_pair (t : Search A) (i j : Fin A)
    (hi : i ∈ touches t none) (hj : j ∈ touches t none) :
    i ∈ touches t (some j) ∨ j ∈ touches t (some i) := by
  induction t with
  | halt => simp [touches, Search.run] at hi
  | read a l r ih _ =>
    by_cases ei : i = a
    · exact Or.inl (by simp [touches, Search.run, ei])
    by_cases ej : j = a
    · exact Or.inr (by simp [touches, Search.run, ej])
    simp [touches, Search.run, ei, ej] at hi hj ⊢
    exact ih hi hj

theorem oracle_single_install (i : Fin A) :
    (Search.read i (.halt false) (.halt true)).run (some i) = ({i}, true) := by
  simp [Search.run]

theorem deterministic_scan_examples :
    let t : Search 2 := .read 0 (.read 1 (.halt false) (.halt true)) (.halt true)
    t.run none = ({0,1}, false) ∧ t.run (some 1) = ({0,1}, true) ∧
      t.run (some 0) = ({0}, true) ∧
      (Search.halt (A := 2) false).run (some 1) = (∅, false) := by decide

def scan : List (Fin A) → Search A
  | [] => .halt false
  | a :: t => .read a (scan t) (.halt true)

theorem scan_correct (w : Option (Fin A)) :
    ((scan (List.finRange A)).run w).2 = w.isSome := by
  have aux (l : List (Fin A)) : ((scan l).run w).2 = true ↔ ∃ i ∈ l, w = some i := by
    induction l with
    | nil => simp [scan, Search.run]
    | cons a t ih =>
      by_cases h : w = some a <;> simp [scan, Search.run, h, ih]
  cases w with
  | none => simpa using aux (List.finRange A)
  | some a => exact (aux _).mpr ⟨a, List.mem_finRange a, rfl⟩

noncomputable section

open scoped Classical

def hit (t : Search A) (w : Option (Fin A)) (i : Fin A) : ℝ :=
  eventValue (i ∈ touches t w)

def countSetup (t : Search A) (w : Option (Fin A)) : ℝ := (touches t w).card

theorem hit_sum (t : Search A) (w : Option (Fin A)) :
    ∑ i, hit t w i = countSetup t w := by
  rw [← sum_subset (subset_univ (touches t w)) (fun i _ hi => show hit t w i = 0 by
    simp [hit, eventValue, hi])]
  exact (sum_congr rfl (fun i hi => show hit t w i = 1 by simp [hit, eventValue, hi])).trans
    (by simp [countSetup])

theorem triangular_cost (t : Search A) :
    countSetup t none * (countSetup t none + 1) ≤
      2 * ∑ i, countSetup t (some i) := by
  let f := fun i j => hit t (some i) j
  have step (i j : Fin A) :
      hit t none i * (hit t none j + eventValue (i = j)) ≤ f i j + f j i := by
    have h := first_touch_pair t i j
    by_cases e : i = j
    · subst j
      simp only [or_self] at h
      unfold f hit eventValue
      by_cases hi : i ∈ touches t none
      · simp [hi, h hi hi]
      · simp [hi]; split <;> norm_num
    unfold f hit eventValue
    simp only [ite_eq_right e]
    split_ifs <;> norm_num
    grind
  have h := sum_le_sum (s := univ) fun i _ => sum_le_sum (s := univ) fun j _ => step i j
  have diag (i : Fin A) : ∑ j, eventValue (i = j) = 1 := by
    rw [sum_eq_single i] <;> simp [eventValue, eq_comm]
  simp only [← mul_sum, sum_add_distrib, hit_sum, diag, ← sum_mul] at h
  rw [sum_comm (f := fun i j => f j i)] at h
  simp only [f, hit_sum] at h
  linarith

structure Mixture (A : ℕ) (Ω : Type) [Fintype Ω] where
  mass : Ω → ℝ
  dist : Simplex mass
  tree : Ω → Search A

variable {Ω : Type} [Fintype Ω]

def Mixture.mean (m : Mixture A Ω) (f : Search A → ℝ) := ∑ x, m.mass x * f (m.tree x)

def Mixture.correct (m : Mixture A Ω) (δ : ℝ) : Prop :=
  ∀ w, m.mean (fun t => eventValue ((t.run w).2 ≠ w.isSome)) ≤ δ

def setup (b : ℝ) (w : Option (Fin A)) (t : Search A) := b * countSetup t w

def randomGuess (A : ℕ) : Mixture A Bool where
  mass := fun _ => 1/2
  dist := ⟨fun _ => by norm_num, by norm_num [Fintype.sum_bool]⟩
  tree := Search.halt

def exactScan (A : ℕ) : Mixture A Unit where
  mass := fun _ => 1
  dist := ⟨fun _ => zero_le_one, by simp⟩
  tree := fun _ => scan (List.finRange A)

theorem exact_scan_correct {δ : ℝ} (hd : 0 ≤ δ) (A : ℕ) : (exactScan A).correct δ := by
  intro w
  simpa [Mixture.mean, exactScan, scan_correct, eventValue] using hd

/-- At the excluded endpoint, a fair guess is correct at level one half
without performing any installation, even with arbitrarily many arms. -/
theorem half_error_endpoint (A : ℕ) :
    (randomGuess A).correct (1/2) ∧
    ∀ b w, (randomGuess A).mean (setup b w) = 0 := by
  constructor
  · intro w
    cases w <;> norm_num [Mixture.mean, randomGuess, Fintype.sum_bool, eventValue, Search.run]
  intros
  simp [Mixture.mean, randomGuess, setup, countSetup, touches, Search.run]

theorem a1_i_null_touch_prob_lower {m : Mixture A Ω} {δ : ℝ} (hc : m.correct δ) (i : Fin A) :
    1 - 2 * δ ≤ m.mean (fun t => hit t none i) := by
  have hs (t : Search A) :
      1 ≤ hit t none i + eventValue ((t.run none).2 ≠ (none : Option (Fin A)).isSome) +
        eventValue ((t.run (some i)).2 ≠ (some i).isSome) := by
    by_cases h : i ∈ touches t none
    · simp only [hit, eventValue, ite_eq_left h]; split_ifs <;> norm_num
    rw [unchanged_until_touch t i h]
    cases (t.run none).2 <;> simp [hit, eventValue, h]
  have h := sum_le_sum (s := univ) fun x _ =>
    mul_le_mul_of_nonneg_left (hs (m.tree x)) (m.dist.1 x)
  simp only [mul_one, mul_add, sum_add_distrib, m.dist.2] at h
  have h₀ := hc none
  have h₁ := hc (some i)
  unfold Mixture.mean at *
  linarith

theorem a1_i_null_expected_setup_lower {m : Mixture A Ω} {δ b : ℝ} (hc : m.correct δ)
    (hb : 0 < b) :
    A * (1 - 2 * δ) ≤ m.mean (fun t => countSetup t none) ∧
    b * A * (1 - 2 * δ) ≤ m.mean (setup b none) := by
  have h := sum_le_sum (s := univ) fun i _ => a1_i_null_touch_prob_lower hc i
  unfold Mixture.mean at *
  rw [sum_comm (f := fun i x => m.mass x * hit (m.tree x) none i)] at h
  simp only [← mul_sum, hit_sum, sum_const, card_univ, Fintype.card_fin, nsmul_eq_mul] at h
  refine ⟨h, ?_⟩
  rw [mul_assoc]
  refine (mul_le_mul_of_nonneg_left h hb.le).trans_eq ?_
  rw [mul_sum]
  exact sum_congr rfl fun _ _ => mul_left_comm _ _ _

def positiveFloor (A : ℕ) (b δ : ℝ) := b / 2 * (1 - 2*δ) * (A * (1 - 2*δ) + 1)

theorem a1_i_positive_avg_setup_lower {m : Mixture A Ω} {δ b : ℝ} (hc : m.correct δ)
    (ha : 0 < A) (hb : 0 < b) (hd : δ ≤ 1/2) :
    positiveFloor A b δ ≤ (1 / A : ℝ) * ∑ i, m.mean (setup b (some i)) := by
  let k := fun x => countSetup (m.tree x) none
  let μ := ∑ x, m.mass x * k x
  have hm : A * (1 - 2*δ) ≤ μ := (a1_i_null_expected_setup_lower hc hb).1
  have ha' : (0 : ℝ) < A := by exact_mod_cast ha
  have hn : 0 ≤ (A : ℝ) * (1 - 2*δ) := mul_nonneg ha'.le (by linarith)
  have hj : μ * (μ + 1) ≤ 2 * ∑ x, m.mass x * ∑ i, countSetup (m.tree x) (some i) := by
    have hs := sum_le_sum (s := univ) fun x _ =>
      mul_le_mul_of_nonneg_left
        (show (k x * (2*μ+1) - μ^2) ≤ 2 * ∑ i, countSetup (m.tree x) (some i) by
          have h : k x * (k x + 1) ≤ _ := triangular_cost (m.tree x)
          nlinarith [sq_nonneg (k x - μ)]) (m.dist.1 x)
    simp only [mul_sub, ← mul_assoc (m.mass _) (k _), sum_sub_distrib, ← sum_mul, m.dist.2,
      mul_left_comm (m.mass _) (2 : ℝ), ← mul_sum] at hs
    change μ * (2 * μ + 1) - 1 * μ ^ 2 ≤ _ at hs
    linarith
  have h := (mul_self_le_mul_self hn hm)
  unfold Mixture.mean setup positiveFloor
  rw [sum_comm, one_div, inv_mul_eq_div, le_div_iff₀ ha']
  have e : (∑ x, m.mass x * ∑ i, b * countSetup (m.tree x) (some i)) =
      b * ∑ x, m.mass x * ∑ i, countSetup (m.tree x) (some i) := by
    simp only [← mul_sum, mul_left_comm (m.mass _) b]
  simp only [← mul_sum] at e ⊢
  rw [e]
  have hh : (A * (1 - 2*δ)) * (A * (1 - 2*δ) + 1) ≤
      2 * ∑ x, m.mass x * ∑ i, countSetup (m.tree x) (some i) := by linarith
  linarith [mul_le_mul_of_nonneg_left hh hb.le]

theorem c102_hard_instance {m : Mixture A Ω} {δ b : ℝ} (hc : m.correct δ)
    (ha : 0 < A) (hb : 0 < b) (hd : δ ≤ 1/2) :
    ∃ i, positiveFloor A b δ ≤ m.mean (setup b (some i)) := by
  by_contra! h
  have hlt := sum_lt_sum_of_nonempty (s := univ) (univ_nonempty_iff.mpr
    (show Nonempty (Fin A) from ⟨⟨0,ha⟩⟩)) (fun i _ => h i)
  simp only [sum_const, card_univ, Fintype.card_fin, nsmul_eq_mul] at hlt
  have hl := a1_i_positive_avg_setup_lower hc ha hb hd
  rw [one_div, inv_mul_eq_div, le_div_iff₀ (by positivity)] at hl
  linarith

theorem c102_no_constant_setup_competitive_ratio {δ b : ℝ}
    (hd : δ < 1/2) (hb : 0 < b) (C : ℝ) :
    ∃ A : ℕ, 0 < A ∧ ∀ (Ω : Type) [Fintype Ω] (m : Mixture A Ω),
      m.correct δ → ∃ i, C < m.mean (setup b (some i)) / b := by
  have hp : 0 < 1 - 2*δ := by linarith
  obtain ⟨n, hn⟩ := exists_nat_gt (2*C / (1 - 2*δ)^2)
  refine ⟨n+1, Nat.succ_pos _, fun Ω _ m hc => ?_⟩
  obtain ⟨i, hi⟩ := c102_hard_instance hc (Nat.succ_pos n) hb hd.le
  refine ⟨i, (lt_div_iff₀ hb).mpr (lt_of_lt_of_le ?_ hi)⟩
  rw [div_lt_iff₀ (by positivity)] at hn
  unfold positiveFloor
  push_cast
  have he : C < (1 - 2*δ) * (((n : ℝ)+1) * (1 - 2*δ) + 1) / 2 := by
    nlinarith [sq_nonneg (1 - 2*δ)]
  linarith [mul_lt_mul_of_pos_left he hb]

theorem c102_numerical_witness :
    positiveFloor 4 3 (1/20) = 621/100 ∧ positiveFloor 8 3 (1/20) = 1107/100 ∧
      positiveFloor 16 3 (1/20) = 2079/100 ∧
      2*3 < positiveFloor 4 3 (1/20) ∧ 3*3 < positiveFloor 8 3 (1/20) ∧
      3*3 < positiveFloor 16 3 (1/20) := by norm_num [positiveFloor]

/-! ## Positive categorical experiments and stopped likelihoods -/

def Positive (p : Kernel A K) := (∀ a, Simplex (p a)) ∧ ∀ a y, 0 < p a y

def klDiv := @kl K

def moment (s : ℝ) (p q : Fin K → ℝ) :=
  ∑ y, p y * Real.exp (s * Real.log (p y / q y))

def renyiDiv (s : ℝ) (p q : Fin K → ℝ) := Real.log (moment s p q) / s

theorem renyi_power_form (s : ℝ) {p q : Fin K → ℝ} (hp : ∀ y, 0 < p y)
    (hq : ∀ y, 0 < q y) :
    renyiDiv s p q = 1/s * Real.log (∑ y, p y ^ (1+s) * q y ^ (-s)) := by
  rw [one_div, inv_mul_eq_div]
  unfold renyiDiv moment
  congr 2
  refine sum_congr rfl fun y _ => ?_
  rw [Real.rpow_add (hp y), Real.rpow_one, Real.rpow_def_of_pos (hp y),
    Real.rpow_def_of_pos (hq y), mul_assoc, ← Real.exp_add, Real.log_div (hp y).ne' (hq y).ne']
  ring_nf

theorem exp_tangent (x z : ℝ) : Real.exp z * (x - z + 1) ≤ Real.exp x := by
  simpa only [← Real.exp_add, add_sub_cancel] using
    (mul_le_mul_of_nonneg_left (Real.add_one_le_exp (x - z)) (Real.exp_pos z).le).trans_eq
      (show Real.exp z * Real.exp (x - z) = Real.exp x by rw [← Real.exp_add]; congr 1; ring)

theorem moment_lower (s : ℝ) {p : Fin K → ℝ} (hp : Simplex p) (q : Fin K → ℝ) :
    Real.exp (s * klDiv p q) ≤ moment s p q := by
  let z := s * klDiv p q
  have h := sum_le_sum (s := univ) fun y _ =>
    mul_le_mul_of_nonneg_left (exp_tangent (s * Real.log (p y / q y)) z) (hp.1 y)
  simp only [mul_left_comm (p _) (Real.exp z), ← mul_sum, mul_add, mul_sub,
    mul_left_comm (p _) s, sum_add_distrib, sum_sub_distrib, ← sum_mul, mul_one, hp.2] at h
  change Real.exp z * z - Real.exp z * (1 * z) + 1 * Real.exp z ≤ _ at h
  simpa [z, moment] using h

theorem kl_le_renyi {s : ℝ} (hs : 0 < s) {p : Fin K → ℝ} (hp : Simplex p) (q : Fin K → ℝ) :
    klDiv p q ≤ renyiDiv s p q := by
  rw [renyiDiv, le_div_iff₀ hs, mul_comm]
  exact (Real.le_log_iff_exp_le ((Real.exp_pos _).trans_le (moment_lower s hp q))).mpr
    (moment_lower s hp q)

theorem renyi_tendsto_kl {p : Fin K → ℝ} (hp : Simplex p) (q : Fin K → ℝ) :
    Tendsto (fun s => renyiDiv s p q) (𝓝[>] (0 : ℝ)) (𝓝 (klDiv p q)) := by
  have hm : HasDerivAt (fun s => moment s p q) (klDiv p q) 0 := by
    unfold moment klDiv kl
    generalize (univ : Finset (Fin K)) = t
    induction t using Finset.induction_on with
    | empty => simpa using hasDerivAt_const (0 : ℝ) (0 : ℝ)
    | @insert y t hy ih =>
      simp only [sum_insert hy]
      refine HasDerivAt.add ?_ ih
      simpa using (((hasDerivAt_id' (0 : ℝ)).mul_const
        (Real.log (p y / q y))).exp.const_mul (p y))
  have h0 : moment 0 p q = 1 := by simp [moment, hp.2]
  have h := hasDerivAt_iff_tendsto_slope_zero.mp (hm.log (by rw [h0]; norm_num))
  simpa [renyiDiv, h0, div_eq_mul_inv, mul_comm] using
    h.mono_left (nhdsGT_le_nhdsNE (a := (0 : ℝ)))

structure Rule (A K : ℕ) where
  sel : Selector A K
  stop : History A K → Prop
  horizon : ℕ

/-- Unfolding the stopped expectation never charges padded draws. -/
def evalTree (d : Rule A K) (p : Kernel A K) (f : History A K → ℝ) :
    ℕ → History A K → ℝ
  | 0, h => f h
  | n+1, h => if d.stop h then f h else
      ∑ y, p (d.sel h) y * evalTree d p f n ((d.sel h,y)::h)

variable {p q : Kernel A K} {d : Rule A K}

def mean (d : Rule A K) (p : Kernel A K) (f : History A K → ℝ) :=
  evalTree d p f d.horizon []

theorem mean_const (d : Rule A K) (hp : ∀ a, Simplex (p a)) (c : ℝ) :
    mean d p (fun _ => c) = c := by
  suffices ∀ n h, evalTree d p (fun _ => c) n h = c from this _ _
  intro n
  induction n with
  | zero => intros; rfl
  | succ n ih => intro h; simp [evalTree, ih, ← sum_mul, (hp _).2]

theorem mean_mono (hp : ∀ a, Simplex (p a)) {f g : History A K → ℝ}
    (hf : ∀ h, f h ≤ g h) : mean d p f ≤ mean d p g := by
  suffices ∀ n h, evalTree d p f n h ≤ evalTree d p g n h from this _ _
  intro n
  induction n with
  | zero => exact hf
  | succ n ih =>
    intro h
    simp only [evalTree]
    split
    · exact hf h
    exact sum_le_sum fun y _ => mul_le_mul_of_nonneg_left (ih _) ((hp _).1 y)

theorem mean_nn (hp : ∀ a, Simplex (p a)) {f : History A K → ℝ}
    (hf : ∀ h, 0 ≤ f h) : 0 ≤ mean d p f :=
  (mean_const d hp 0).symm.le.trans (mean_mono hp hf)

theorem mean_add (d : Rule A K) (p : Kernel A K) (f g : History A K → ℝ) :
    mean d p (fun h => f h + g h) = mean d p f + mean d p g := by
  suffices ∀ n h, evalTree d p (fun h => f h + g h) n h =
      evalTree d p f n h + evalTree d p g n h from this _ _
  intro n
  induction n with
  | zero => intros; rfl
  | succ n ih => intro h; simp only [evalTree, ih, mul_add, sum_add_distrib]; split <;> rfl

theorem mean_mul (d : Rule A K) (p : Kernel A K) (c : ℝ) (f : History A K → ℝ) :
    mean d p (fun h => c * f h) = c * mean d p f := by
  suffices ∀ n h, evalTree d p (fun h => c * f h) n h =
      c * evalTree d p f n h from this _ _
  intro n
  induction n with
  | zero => intros; rfl
  | succ n ih =>
    intro h
    simp only [evalTree, ih, mul_left_comm (p _ _) c, ← mul_sum]
    split <;> rfl

theorem mean_sub (d : Rule A K) (p : Kernel A K) (f g : History A K → ℝ) :
    mean d p (fun h => f h - g h) = mean d p f - mean d p g := by
  simpa [sub_eq_add_neg, mean_add] using
    congrArg (fun a => mean d p f + a) (mean_mul d p (-1) g)

theorem mean_sum {J : Type} (d : Rule A K) (p : Kernel A K) (U : Finset J)
    (f : J → History A K → ℝ) :
    mean d p (fun h => ∑ j ∈ U, f j h) = ∑ j ∈ U, mean d p (f j) := by
  induction U using Finset.induction_on with
  | empty =>
    simpa using mean_mul d p 0 (fun _ => 0)
  | @insert j U hj ih => simp only [sum_insert hj, mean_add, ih]

def visits (h : History A K) (a : Fin A) : ℝ := (samplesOf a h).length

def logLR (p q : Kernel A K) (h : History A K) :=
  (h.map fun z => Real.log (p z.1 z.2 / q z.1 z.2)).sum

def info (D : Fin A → ℝ) (h : History A K) := ∑ a, D a * visits h a

theorem info_cons (D : Fin A → ℝ) (h : History A K) (a : Fin A) (y : Fin K) :
    info D ((a,y)::h) = D a + info D h := by
  have e (b : Fin A) : D b * visits ((a,y)::h) b =
      (if a = b then D a else 0) + D b * visits h b := by
    by_cases he : a = b
    · subst b; simp [visits, samplesOf]; ring
    · simp [visits, samplesOf, he, Ne.symm he]
  simp [info, e, sum_add_distrib]

def rates (s : ℝ) (p q : Kernel A K) (a : Fin A) := renyiDiv s (p a) (q a)

def exponential (s : ℝ) (p q : Kernel A K) (h : History A K) :=
  Real.exp (s * (logLR p q h - info (rates s p q) h))

theorem stopped_exponential {s : ℝ} (hs : 0 < s) (hp : ∀ a, Simplex (p a))
    (q : Kernel A K) (d : Rule A K) : mean d p (exponential s p q) = 1 := by
  have step (h : History A K) (a : Fin A) :
      ∑ y, p a y * exponential s p q ((a,y)::h) = exponential s p q h := by
    let m := moment s (p a) (q a)
    have hm : 0 < m := (Real.exp_pos _).trans_le (moment_lower s (hp a) (q a))
    have e (y : Fin K) : p a y * exponential s p q ((a,y)::h) =
        p a y * Real.exp (s * Real.log (p a y / q a y)) * (exponential s p q h / m) := by
      have er : s * rates s p q a = Real.log m := mul_div_cancel₀ _ hs.ne'
      have el : logLR p q ((a,y)::h) = Real.log (p a y / q a y) + logLR p q h := rfl
      rw [exponential, info_cons, el, show s * (Real.log (p a y / q a y) + logLR p q h -
        (rates s p q a + info (rates s p q) h)) = s * Real.log (p a y / q a y) +
        (s * (logLR p q h - info (rates s p q) h) - Real.log m) by rw [← er]; ring,
        Real.exp_add, Real.exp_sub, Real.exp_log hm, mul_assoc]
      rfl
    simp only [e, ← sum_mul]
    exact mul_div_cancel₀ _ hm.ne'
  suffices ∀ n h, evalTree d p (exponential s p q) n h = exponential s p q h by
    rw [mean, this]; simp [exponential, info, visits, samplesOf, logLR]
  intro n
  induction n with
  | zero => intros; rfl
  | succ n ih => intro h; simp [evalTree, ih, step]

theorem stopped_change_measure (hp : Positive p) (hq : Positive q)
    (d : Rule A K) (B : History A K → ℝ) :
    mean d p (fun h => B h * Real.exp (-logLR p q h)) = mean d q B := by
  suffices ∀ n h, evalTree d p (fun h => B h * Real.exp (-logLR p q h)) n h =
      evalTree d q B n h * Real.exp (-logLR p q h) by
    rw [mean, this]; simp [logLR, mean]
  intro n
  induction n with
  | zero => intros; rfl
  | succ n ih =>
    intro h
    simp only [evalTree]
    split
    · rfl
    rw [sum_mul]
    refine sum_congr rfl fun y _ => ?_
    have hx := hp.2 (d.sel h) y
    have hy := hq.2 (d.sel h) y
    rw [ih, show logLR p q ((d.sel h,y)::h) = Real.log (p (d.sel h) y / q (d.sel h) y) +
      logLR p q h by rfl, neg_add, Real.exp_add, Real.exp_neg, Real.exp_log (div_pos hx hy)]
    field_simp

theorem conditional_exp_jensen (hp : ∀ a, Simplex (p a)) (B X : History A K → ℝ)
    (hb : ∀ h, 0 ≤ B h) (hπ : 0 < mean d p B) {L : ℝ} (hl : 0 < L)
    (hm : mean d p (fun h => B h * Real.exp (X h)) ≤ L) :
    mean d p (fun h => B h * X h) ≤ mean d p B * Real.log (L / mean d p B) := by
  let z := Real.log (L / mean d p B)
  have h := (mean_mono (d := d) hp (fun h => show
      Real.exp z * (B h * X h - z * B h + B h) ≤ B h * Real.exp (X h) from
    calc
      _ = B h * (Real.exp z * (X h - z + 1)) := by ring
      _ ≤ _ := mul_le_mul_of_nonneg_left (exp_tangent _ _) (hb _))).trans hm
  rw [mean_mul, mean_add, mean_sub, mean_mul, show Real.exp z = L / mean d p B from
    Real.exp_log (div_pos hl hπ), div_mul_eq_mul_div, div_le_iff₀ hπ] at h
  have ht := le_of_mul_le_mul_left h hl
  change _ ≤ _ * z
  linarith

theorem conditional_change_measure (hp : Positive p) (hq : Positive q)
    (B : History A K → ℝ) (hb : ∀ h, 0 ≤ B h) (hπ : 0 < mean d p B)
    {δ : ℝ} (hd : 0 < δ) (err : mean d q B ≤ δ) :
    mean d p B * Real.log (mean d p B / δ) ≤ mean d p (fun h => B h * logLR p q h) := by
  have h := conditional_exp_jensen hp.1 B (fun h => -logLR p q h) hb hπ hd
    ((stopped_change_measure hp hq d B).le.trans err)
  have e : mean d p (fun h => B h * -logLR p q h) =
      -mean d p (fun h => B h * logLR p q h) := by
    simpa using mean_mul d p (-1) (fun h => B h * logLR p q h)
  rw [e, Real.log_div hd.ne' hπ.ne'] at h
  rw [Real.log_div hπ.ne' hd.ne']
  linarith

def loads (d : Rule A K) (p : Kernel A K) (B : History A K → ℝ) (a : Fin A) :=
  mean d p (fun h => B h * visits h a)

theorem mean_info (d : Rule A K) (p : Kernel A K) (B : History A K → ℝ) (D : Fin A → ℝ) :
    mean d p (fun h => B h * info D h) = ∑ a, D a * loads d p B a := by
  simp only [info, mul_sum, mul_left_comm (B _) (D _), mean_sum, mean_mul, loads]

theorem conditional_exponential (hp : ∀ a, Simplex (p a)) (q : Kernel A K)
    (B : History A K → ℝ) (hb : ∀ h, B h ∈ Set.Icc (0 : ℝ) 1)
    (hπ : 0 < mean d p B) {s : ℝ} (hs : 0 < s) :
    mean d p (fun h => B h * logLR p q h) ≤
      (∑ a, rates s p q a * loads d p B a) + mean d p B / s * Real.log (1 / mean d p B) := by
  have h := conditional_exp_jensen hp B
    (fun h => s * (logLR p q h - info (rates s p q) h))
    (fun h => (hb h).1) hπ zero_lt_one
    ((mean_mono (d := d) hp (fun h =>
      mul_le_of_le_one_left (show 0 ≤ exponential s p q h from (Real.exp_pos _).le)
        (hb h).2)).trans_eq (stopped_exponential hs hp q d))
  simp only [mul_left_comm (B _) s, mean_mul, mul_sub (B _), mean_sub, mean_info] at h
  rw [div_mul_eq_mul_div, add_comm, ← sub_le_iff_le_add, le_div_iff₀ hs]
  linarith

/-! ## Physical accounting. Ideals are downsets of a finite prerequisite poset. -/

variable {U R : Type} [PartialOrder U]

abbrev Ideal (U : Type) [PartialOrder U] := {S : Set U // IsLowerSet S}

structure Problem (A K : ℕ) (U R : Type) [PartialOrder U] where
  pre : Fin A → Ideal U
  price : U → ℝ
  nonneg : ∀ u, 0 ≤ price u
  cost : Fin A → ℝ
  pos : ∀ a, 0 < cost a
  models : Set (Kernel A K)
  good : Kernel A K → R → Prop

variable {P : Problem A K U R}

def fee [Fintype U] (P : Problem A K U R) (S : Ideal U) :=
  ∑ u, if u ∈ S.val then P.price u else 0

theorem fee_nn [Fintype U] (P : Problem A K U R) (S : Ideal U) : 0 ≤ fee P S :=
  sum_nonneg fun u _ => by split <;> simp [P.nonneg]

def Alt (P : Problem A K U R) (r : R) := {q ∈ P.models | ¬P.good q r}

def unlocked (P : Problem A K U R) (S : Ideal U) (a : Fin A) := (P.pre a).val ⊆ S.val

structure Experiment (P : Problem A K U R) where
  rule : Rule A K
  out : History A K → R × Ideal U
  legal : ∀ h a, 0 < visits h a → unlocked P (out h).2 a

variable {e : Experiment P}

def branch (e : Experiment P) (j : R × Ideal U) (h : History A K) := eventValue (e.out h = j)

def Correct (e : Experiment P) (δ : ℝ) :=
  ∀ p ∈ P.models, mean e.rule p (fun h => eventValue (¬P.good p (e.out h).1)) ≤ δ

def physical [Fintype U] (e : Experiment P) (h : History A K) :=
  fee P (e.out h).2 + info P.cost h

def expected [Fintype U] (e : Experiment P) (p : Kernel A K) := mean e.rule p (physical e)

theorem ev_range (E : Prop) : eventValue E ∈ Set.Icc (0 : ℝ) 1 := by
  unfold eventValue; split <;> simp

theorem branch_err {δ : ℝ} (hc : Correct e δ) {j : R × Ideal U}
    (hq : q ∈ Alt P j.1) (hs : ∀ a, Simplex (q a)) :
    mean e.rule q (branch e j) ≤ δ := by
  refine (mean_mono hs ?_).trans (hc q hq.1)
  intro h
  by_cases hh : e.out h = j
  · simp [branch, eventValue, hh, hq.2]
  simp [branch, eventValue, hh]
  split <;> norm_num

def budget (P : Problem A K U R) (x : Fin A → ℝ) := ∑ a, P.cost a * x a

def Feasible (P : Problem A K U R) (S : Ideal U) (x : Fin A → ℝ) :=
  (∀ a, 0 ≤ x a) ∧ ∀ a, 0 < x a → unlocked P S a

theorem branch_feasible (e : Experiment P) (hp : Positive p) (j : R × Ideal U) :
    Feasible P j.2 (loads e.rule p (branch e j)) := by
  refine ⟨fun a => mean_nn hp.1 fun h =>
    mul_nonneg (ev_range _).1 (by unfold visits; positivity), ?_⟩
  intro a ha
  by_contra h
  have hz (g : History A K) : branch e j g * visits g a = 0 := by
    by_cases he : e.out g = j
    · have hn : ¬0 < visits g a := fun ht => h (he ▸ e.legal g a ht)
      rw [show visits g a = 0 from le_antisymm (le_of_not_gt hn) (by unfold visits; positivity),
        mul_zero]
    simp [branch, eventValue, he]
  simp only [loads, hz, mean_const _ hp.1, lt_self_iff_false] at ha

theorem branch_accounting [Fintype U] (e : Experiment P) (p : Kernel A K) (j : R × Ideal U) :
    mean e.rule p (fun h => branch e j h * physical e h) =
      fee P j.2 * mean e.rule p (branch e j) + budget P (loads e.rule p (branch e j)) := by
  have he (h : History A K) : branch e j h * fee P (e.out h).2 = fee P j.2 * branch e j h := by
    by_cases hh : e.out h = j <;> simp [branch, eventValue, hh]
  simp only [physical, mul_add, he, mean_add, mean_mul, mean_info, budget]

/-! Unit-budget sample counts are cost shares divided by the unit prices.
The lower section of the maximin avoids choosing a least favourable model. -/

def game (P : Problem A K U R) (j : R × Ideal U)
    (D : Kernel A K → Fin A → ℝ) : Set ℝ :=
  {v | ∃ x, Feasible P j.2 x ∧ budget P x = 1 ∧
    ∀ q ∈ Alt P j.1, v ≤ ∑ a, D q a * x a}

def RenyiRate (P : Problem A K U R) (p : Kernel A K) (s : ℝ)
    (j : R × Ideal U) (g : ℝ) :=
  IsLUB (insert 0 (game P j (rates s p))) g

def klRates (p q : Kernel A K) (a : Fin A) := klDiv (p a) (q a)

def BestKL (P : Problem A K U R) (p : Kernel A K) (g : ℝ) :=
  IsLUB {v | ∃ j : R × Ideal U, P.good p j.1 ∧ v ∈ game P j (klRates p)} g

theorem budget_nn {S : Ideal U} {x : Fin A → ℝ} (hx : Feasible P S x) :
    0 ≤ budget P x := sum_nonneg fun a _ => mul_nonneg (P.pos a).le (hx.1 a)

theorem normalized_game {j : R × Ideal U} {x : Fin A → ℝ} (hx : Feasible P j.2 x)
    (ht : 0 < budget P x) {D : Kernel A K → Fin A → ℝ} {v : ℝ}
    (hv : ∀ q ∈ Alt P j.1, v ≤ ∑ a, D q a * x a) :
    v / budget P x ∈ game P j D := by
  refine ⟨fun a => x a / budget P x,
    ⟨fun a => div_nonneg (hx.1 a) ht.le, fun a ha => hx.2 a ?_⟩, ?_, ?_⟩
  · exact (div_pos_iff_of_pos_right ht).mp ha
  · unfold budget
    simp only [← mul_div_assoc, ← sum_div]
    exact div_self ht.ne'
  intro q hq
  simp only [← mul_div_assoc, ← sum_div]
  exact div_le_div_of_nonneg_right (hv q hq) ht.le

theorem positive_budget {j : R × Ideal U} {x D : Fin A → ℝ} (hx : Feasible P j.2 x)
    (h : 0 < ∑ a, D a * x a) : 0 < budget P x := by
  by_contra! hb
  have hz (a) : x a = 0 := by
    have he := single_le_sum (s := univ) (f := fun i => P.cost i * x i)
      (fun i _ => mul_nonneg (P.pos i).le (hx.1 i)) (mem_univ a)
    exact le_antisymm (nonpos_of_mul_nonpos_right (he.trans hb) (P.pos a)) (hx.1 a)
  simp [hz] at h

def threshold (δ s u : ℝ) := Real.log (1/δ) - (1 + 1/s) * Real.log (1/u)

theorem branch_information {δ s u : ℝ} (hp : Positive p) (hq : Positive q)
    (hc : Correct e δ) (hd : 0 < δ) (hs : 0 < s) (hu : 0 < u)
    {j : R × Ideal U} (hπ : u ≤ mean e.rule p (branch e j)) (ha : q ∈ Alt P j.1) :
    mean e.rule p (branch e j) * threshold δ s u ≤
      ∑ a, rates s p q a * loads e.rule p (branch e j) a := by
  let π := mean e.rule p (branch e j)
  have ht : 0 < π := hu.trans_le hπ
  have hl := conditional_change_measure hp hq (branch e j)
    (fun h => (ev_range _).1) ht hd (branch_err hc ha hq.1)
  have hh := hl.trans (conditional_exponential hp.1 q (branch e j)
    (fun h => ev_range _) ht hs)
  have hlog := Real.log_le_log (div_pos zero_lt_one ht) (one_div_le_one_div_of_le hu hπ)
  calc
    _ ≤ π * threshold δ s π := mul_le_mul_of_nonneg_left
      (sub_le_sub_left (mul_le_mul_of_nonneg_left hlog (by positivity : 0 ≤ 1 + 1/s)) _) ht.le
    _ = π * Real.log (π / δ) - π / s * Real.log (1 / π) := by
      rw [threshold, Real.log_div ht.ne' hd.ne', Real.log_div one_ne_zero hd.ne',
        Real.log_div one_ne_zero ht.ne', Real.log_one]
      ring
    _ ≤ _ := sub_le_iff_le_add.mpr hh

def pairs (R U : Type) [Fintype R] [PartialOrder U] [Fintype U] : ℝ :=
  (Fintype.card R : ℝ) * Fintype.card (Ideal U)

section FinitePairs
variable [Fintype U] [Fintype R]

theorem branch_total (e : Experiment P) (p : Kernel A K) (f : History A K → ℝ) :
    ∑ j, mean e.rule p (fun h => branch e j h * f h) = mean e.rule p f := by
  rw [← mean_sum]
  congr 1
  funext h
  rw [sum_eq_single (e.out h)]
  · simp [branch, eventValue]
  · intro j _ hj; simp [branch, eventValue, Ne.symm hj]
  · simp

theorem discard_small {δ u L : ℝ} (hp : Positive p) (hm : p ∈ P.models)
    (hc : Correct e δ) (hu : 0 < u) (hl : 0 ≤ L)
    (large : ∀ j : R × Ideal U, P.good p j.1 → u ≤ mean e.rule p (branch e j) →
      mean e.rule p (branch e j) * L ≤ mean e.rule p (fun h => branch e j h * physical e h)) :
    (1 - δ - pairs R U * u) * L ≤ expected e p := by
  let bad := fun h => eventValue (¬P.good p (e.out h).1)
  have step (j : R × Ideal U) :
      (mean e.rule p (fun h => branch e j h * 1) -
       mean e.rule p (fun h => branch e j h * bad h) - u) * L ≤
       mean e.rule p (fun h => branch e j h * physical e h) := by
    simp only [mul_one]
    have hn : 0 ≤ mean e.rule p (fun h => branch e j h * bad h) :=
      mean_nn hp.1 fun h => mul_nonneg (ev_range _).1 (ev_range _).1
    have hz : 0 ≤ mean e.rule p (fun h => branch e j h * physical e h) := by
      rw [branch_accounting]
      exact add_nonneg (mul_nonneg (fee_nn _ _) (mean_nn hp.1 fun _ => (ev_range _).1))
        (budget_nn (branch_feasible e hp j))
    by_cases hg : P.good p j.1
    · rcases le_total u (mean e.rule p (branch e j)) with h|h
      · exact (mul_le_mul_of_nonneg_right (by linarith) hl).trans (large j hg h)
      exact (mul_nonpos_of_nonpos_of_nonneg (by linarith) hl).trans hz
    have he : (fun h => branch e j h * bad h) = branch e j := by
      funext h
      by_cases hh : e.out h = j <;> simp [branch, bad, eventValue, hh, hg]
    rw [he]
    exact (mul_nonpos_of_nonpos_of_nonneg (by linarith) hl).trans hz
  have h := sum_le_sum (s := univ) fun j _ => step j
  rw [← sum_mul, sum_sub_distrib, sum_sub_distrib, branch_total, branch_total, branch_total,
    mean_const e.rule hp.1, sum_const, card_univ, Fintype.card_prod, nsmul_eq_mul, Nat.cast_mul] at h
  refine (mul_le_mul_of_nonneg_right ?_ hl).trans h
  exact sub_le_sub (sub_le_sub_left (hc p hm) 1) (le_refl _)

/-- The minimum is over attainable finite values. If the threshold is positive,
a zero-rate branch cannot be large, and its extended cost would be infinite. -/
def jointValues (P : Problem A K U R) (p : Kernel A K) (g : R × Ideal U → ℝ)
    (t : ℝ) : Set ℝ :=
  {v | ∃ j : R × Ideal U, P.good p j.1 ∧ (t ≤ 0 ∨ 0 < g j) ∧
    v = fee P j.2 + max 0 t / g j}

theorem a1_ii_same_ideal_renyi_lower_bound {δ u s L : ℝ} (hp : Positive p)
    (hm : p ∈ P.models) (pos : ∀ q ∈ P.models, Positive q)
    (alt : ∀ r, P.good p r → (Alt P r).Nonempty) (hc : Correct e δ)
    (hd : 0 < δ) (hs : 0 < s) (hu : 0 < u)
    {g : R × Ideal U → ℝ} (hg : ∀ j, RenyiRate P p s j (g j))
    (hL : IsLeast (jointValues P p g (threshold δ s u)) L) :
    (1 - δ - pairs R U * u) * L ≤ expected e p := by
  have g0 (j) : 0 ≤ g j := (hg j).1 (Set.mem_insert _ _)
  have l0 : 0 ≤ L := by
    obtain ⟨j, _, _, hj⟩ := hL.1
    rw [hj]
    exact add_nonneg (fee_nn _ _) (div_nonneg (le_max_left _ _) (g0 _))
  refine discard_small hp hm hc hu l0 (fun j hj hπ => ?_)
  let π := mean e.rule p (branch e j)
  let x := loads e.rule p (branch e j)
  have ht : 0 < π := hu.trans_le hπ
  have hx := branch_feasible e hp j
  rw [branch_accounting]
  rcases le_or_gt (threshold δ s u) 0 with h|h
  · have hl := hL.2 (show fee P j.2 + max 0 (threshold δ s u) / g j ∈
        jointValues P p g (threshold δ s u) from ⟨j,hj,.inl h,rfl⟩)
    rw [max_eq_left h, zero_div, add_zero] at hl
    rw [mul_comm]
    exact (mul_le_mul_of_nonneg_right hl ht.le).trans (le_add_of_nonneg_right (budget_nn hx))
  have he (q) (hq : q ∈ Alt P j.1) := branch_information hp (pos q hq.1) hc hd hs hu hπ hq
  obtain ⟨q,hq⟩ := alt _ hj
  have hb : 0 < budget P x := positive_budget (j := j) hx ((mul_pos ht h).trans_le (he q hq))
  have hr : π * threshold δ s u / budget P x ≤ g j :=
    (hg j).1 (Set.mem_insert_of_mem _ (normalized_game (j := j) hx hb he))
  have hgj := (div_pos (mul_pos ht h) hb).trans_le hr
  have hl := hL.2 (show fee P j.2 + max 0 (threshold δ s u) / g j ∈
      jointValues P p g (threshold δ s u) from ⟨j,hj,.inr hgj,rfl⟩)
  rw [max_eq_right h.le] at hl
  refine (mul_le_mul_of_nonneg_left hl ht.le).trans ?_
  rw [mul_add, mul_comm π (fee _ _), ← mul_div_assoc]
  exact add_le_add_right ((div_le_iff₀ hgj).mpr
    ((div_le_iff₀ hb).mp hr |>.trans_eq (mul_comm _ _))) _

/-! The seed law is common to every model. Correctness is required only
after averaging over the seed, so no per-seed risk guarantee is used.
The likelihood argument uses positive kernels. Uniform Rényi convergence
below uses finiteness of the model family as well as the finite arm set. -/
variable (μ : Ω → ℝ) (E : Ω → Experiment P)

omit [Fintype U] [Fintype R] in
def mixedMean (p : Kernel A K) (f : Ω → History A K → ℝ) :=
  ∑ i, μ i * mean (E i).rule p (f i)

omit [Fintype U] [Fintype R] in
theorem mixed_tangent (law : Simplex μ) (hp : Positive p) (j : R × Ideal U)
    (X : History A K → ℝ) (z : ℝ) :
    Real.exp z * (mixedMean μ E p (fun i h => branch (E i) j h * X h) -
      z * mixedMean μ E p (fun i => branch (E i) j) +
      mixedMean μ E p (fun i => branch (E i) j)) ≤
      mixedMean μ E p (fun i h => branch (E i) j h * Real.exp (X h)) := by
  unfold mixedMean
  rw [mul_sum, ← sum_sub_distrib, ← sum_add_distrib, mul_sum]
  refine sum_le_sum fun i _ => ?_
  let B := branch (E i) j
  have ht := mean_mono (d := (E i).rule) hp.1 (fun h => show
      Real.exp z * (B h * X h - z * B h + B h) ≤ B h * Real.exp (X h) from
    calc
      _ = B h * (Real.exp z * (X h - z + 1)) := by ring
      _ ≤ _ := mul_le_mul_of_nonneg_left (exp_tangent _ _) (ev_range _).1)
  rw [mean_mul, mean_add, mean_sub, mean_mul] at ht
  refine le_trans ?_ (mul_le_mul_of_nonneg_left ht (law.1 i))
  unfold B
  exact le_of_eq (by ring)

omit [Fintype U] [Fintype R] in
theorem mixed_information (law : Simplex μ) (hp : Positive p) (hq : Positive q)
    {δ u s : ℝ} (hd : 0 < δ) (hu : 0 < u) (hs : 0 < s)
    {j : R × Ideal U} (hπ : u ≤ mixedMean μ E p (fun i => branch (E i) j))
    (err : mixedMean μ E q (fun i => branch (E i) j) ≤ δ) :
    mixedMean μ E p (fun i => branch (E i) j) * threshold δ s u ≤
      ∑ a, rates s p q a * (∑ i, μ i * loads (E i).rule p (branch (E i) j) a) := by
  let π := mixedMean μ E p (fun i => branch (E i) j)
  let L := mixedMean μ E p (fun i h => branch (E i) j h * logLR p q h)
  have ht : 0 < π := hu.trans_le hπ
  have change := mixed_tangent μ E law hp j (fun h => -logLR p q h) (Real.log (δ/π))
  have hneg : mixedMean μ E p (fun i h => branch (E i) j h * -logLR p q h) = -L := by
    simp only [mixedMean, L, ← sum_neg_distrib]
    refine sum_congr rfl fun i _ => ?_
    rw [← mul_neg]
    congr 1
    simpa using mean_mul (E i).rule p (-1) (fun h => branch (E i) j h * logLR p q h)
  rw [hneg, Real.exp_log (div_pos hd ht)] at change
  have hcm : mixedMean μ E p (fun i h => branch (E i) j h * Real.exp (-logLR p q h)) ≤ δ := by
    simpa only [mixedMean, stopped_change_measure hp hq] using err
  have hl := change.trans hcm
  rw [div_mul_eq_mul_div, div_le_iff₀ ht, Real.log_div hd.ne' ht.ne'] at hl
  have h1 := le_of_mul_le_mul_left hl hd
  have mg := mixed_tangent μ E law hp j (fun h => s * (logLR p q h -
    info (rates s p q) h)) (Real.log (1/π))
  have hm : mixedMean μ E p (fun i h => branch (E i) j h * exponential s p q h) ≤ 1 := by
    refine (sum_le_sum fun i _ => mul_le_mul_of_nonneg_left
      ((mean_mono (d := (E i).rule) hp.1 fun h =>
        mul_le_of_le_one_left (show 0 ≤ exponential s p q h from (Real.exp_pos _).le)
          (ev_range ((E i).out h = j)).2).trans_eq (stopped_exponential hs hp.1 q _))
        (law.1 i)).trans_eq ?_
    simpa using law.2
  have h2 := mg.trans hm
  let D := ∑ a, rates s p q a * (∑ i, μ i * loads (E i).rule p (branch (E i) j) a)
  have he : mixedMean μ E p (fun i h => branch (E i) j h *
      (s * (logLR p q h - info (rates s p q) h))) = s * (L - D) := by
    unfold D L mixedMean
    have hd' : (∑ a, rates s p q a * (∑ i, μ i * loads (E i).rule p (branch (E i) j) a)) =
        ∑ i, μ i * ∑ a, rates s p q a * loads (E i).rule p (branch (E i) j) a := by
      simp only [mul_sum, mul_left_comm (μ _) (rates _ _ _ _)]
      rw [sum_comm]
    rw [hd', ← sum_sub_distrib, mul_sum]
    refine sum_congr rfl fun i _ => ?_
    simp only [mul_left_comm (branch _ _ _) s, mul_sub (branch _ _ _), mean_mul, mean_sub,
      mean_info]
    ring
  rw [he, Real.exp_log (div_pos zero_lt_one ht), div_mul_eq_mul_div, div_le_iff₀ ht] at h2
  have hlog := Real.log_le_log (div_pos zero_lt_one ht) (one_div_le_one_div_of_le hu hπ)
  calc
    _ ≤ π * threshold δ s π := mul_le_mul_of_nonneg_left
      (sub_le_sub_left (mul_le_mul_of_nonneg_left hlog (by positivity : 0 ≤ 1 + 1/s)) _) ht.le
    _ = π * (Real.log π - Real.log δ) - π * Real.log (1/π) / s := by
      rw [threshold, Real.log_div one_ne_zero hd.ne', Real.log_div one_ne_zero ht.ne',
        Real.log_one]
      ring
    _ ≤ D := by
      have h3 : π * (Real.log π - Real.log δ) ≤ L := by unfold π at *; linarith
      refine (sub_le_sub h3 (le_refl _)).trans ?_
      rw [sub_le_comm, le_div_iff₀ hs]
      change _ ≤ π * _
      change 1 * (s * (L - D) - Real.log (1/π) * π + π) ≤ 1 * π at h2
      linarith

theorem a1_ii_same_ideal_renyi_lower_bound_randomized (law : Simplex μ)
    {δ u s L : ℝ} (hp : Positive p) (hm : p ∈ P.models)
    (pos : ∀ q ∈ P.models, Positive q) (alt : ∀ r, P.good p r → (Alt P r).Nonempty)
    (hc : ∀ q ∈ P.models, mixedMean μ E q
      (fun i h => eventValue (¬P.good q ((E i).out h).1)) ≤ δ)
    (hd : 0 < δ) (hs : 0 < s) (hu : 0 < u)
    {g : R × Ideal U → ℝ} (hg : ∀ j, RenyiRate P p s j (g j))
    (hL : IsLeast (jointValues P p g (threshold δ s u)) L) :
    (1 - δ - pairs R U * u) * L ≤ ∑ i, μ i * expected (E i) p := by
  have l0 : 0 ≤ L := by
    obtain ⟨j, _, _, hj⟩ := hL.1
    rw [hj]
    exact add_nonneg (fee_nn _ _) (div_nonneg (le_max_left _ _)
      ((hg j).1 (Set.mem_insert _ _)))
  let mass := fun j => mixedMean μ E p (fun i => branch (E i) j)
  let cost := fun j => mixedMean μ E p (fun i h => branch (E i) j h * physical (E i) h)
  let bad := fun i h => eventValue (¬P.good p ((E i).out h).1)
  let err := fun j => mixedMean μ E p (fun i h => branch (E i) j h * bad i h)
  have step (j : R × Ideal U) : (mass j - err j - u) * L ≤ cost j := by
    let x := fun a => ∑ i, μ i * loads (E i).rule p (branch (E i) j) a
    have hx : Feasible P j.2 x := by
      refine ⟨fun a => sum_nonneg fun i _ => mul_nonneg (law.1 i)
        ((branch_feasible (E i) hp j).1 a), fun a ha => ?_⟩
      by_contra hn
      exact ha.not_ge (sum_nonpos fun i _ => mul_nonpos_of_nonneg_of_nonpos (law.1 i)
        (le_of_not_gt fun h => hn ((branch_feasible (E i) hp j).2 a h)))
    have account : cost j = fee P j.2 * mass j + budget P x := by
      unfold cost mass mixedMean budget x
      simp only [branch_accounting, budget, mul_add, sum_add_distrib, mul_sum,
        mul_left_comm (μ _) (P.cost _), mul_left_comm (μ _) (fee _ _)]
      rw [sum_comm (s := (univ : Finset Ω)) (t := (univ : Finset (Fin A)))]
    have hn : 0 ≤ err j := sum_nonneg fun i _ => mul_nonneg (law.1 i)
      (mean_nn hp.1 fun h => mul_nonneg (ev_range _).1 (ev_range _).1)
    have hz : 0 ≤ cost j := by
      rw [account]
      exact add_nonneg (mul_nonneg (fee_nn _ _) (sum_nonneg fun i _ =>
        mul_nonneg (law.1 i) (mean_nn hp.1 fun _ => (ev_range _).1))) (budget_nn hx)
    by_cases hj : P.good p j.1
    · rcases le_or_gt u (mass j) with hπ|hπ
      · have ht : 0 < mass j := hu.trans_le hπ
        refine (mul_le_mul_of_nonneg_right (show mass j - err j - u ≤ mass j by linarith)
          l0).trans ?_
        rw [account]
        rcases le_or_gt (threshold δ s u) 0 with h|h
        · have hl := hL.2 (show fee P j.2 + max 0 (threshold δ s u) / g j ∈
              jointValues P p g (threshold δ s u) from ⟨j,hj,.inl h,rfl⟩)
          rw [max_eq_left h, zero_div, add_zero] at hl
          rw [mul_comm]
          exact (mul_le_mul_of_nonneg_right hl ht.le).trans
            (le_add_of_nonneg_right (budget_nn hx))
        have he (q) (hq : q ∈ Alt P j.1) :
            mass j * threshold δ s u ≤ ∑ a, rates s p q a * x a := by
          refine mixed_information μ E law hp (pos q hq.1) hd hu hs hπ ?_
          refine (sum_le_sum fun i _ => mul_le_mul_of_nonneg_left
            (mean_mono (pos q hq.1).1 ?_) (law.1 i)).trans (hc q hq.1)
          intro h'
          have hn' := hq.2
          unfold branch eventValue
          split_ifs <;> grind
        obtain ⟨q,hq⟩ := alt _ hj
        have hb : 0 < budget P x := positive_budget (j := j) hx
          ((mul_pos ht h).trans_le (he q hq))
        have hr : mass j * threshold δ s u / budget P x ≤ g j :=
          (hg j).1 (Set.mem_insert_of_mem _ (normalized_game (j := j) hx hb he))
        have hgj := (div_pos (mul_pos ht h) hb).trans_le hr
        have hl := hL.2 (show fee P j.2 + max 0 (threshold δ s u) / g j ∈
            jointValues P p g (threshold δ s u) from ⟨j,hj,.inr hgj,rfl⟩)
        rw [max_eq_right h.le] at hl
        refine (mul_le_mul_of_nonneg_left hl ht.le).trans ?_
        rw [mul_add, mul_comm (mass j) (fee _ _), ← mul_div_assoc]
        exact add_le_add_right ((div_le_iff₀ hgj).mpr
          ((div_le_iff₀ hb).mp hr |>.trans_eq (mul_comm _ _))) _
      exact (mul_nonpos_of_nonpos_of_nonneg (by linarith) l0).trans hz
    have he : err j = mass j := by
      unfold err mass
      congr 1
      funext i h
      by_cases hh : (E i).out h = j <;> simp [branch, bad, eventValue, hh, hj]
    exact (mul_nonpos_of_nonpos_of_nonneg (by linarith) l0).trans hz
  have total (f : Ω → History A K → ℝ) :
      ∑ j, mixedMean μ E p (fun i h => branch (E i) j h * f i h) = mixedMean μ E p f := by
    unfold mixedMean
    rw [sum_comm]
    simp only [← mul_sum, branch_total]
  have hm' : ∑ j, mass j = 1 := by
    simpa only [mass, mul_one, mixedMean, mean_const _ hp.1, law.2] using total (fun _ _ => 1)
  have he' : ∑ j, err j ≤ δ := (total bad).le.trans (hc p hm)
  have hc' : ∑ j, cost j = ∑ i, μ i * expected (E i) p := total (fun i => physical (E i))
  have he := sum_le_sum (s := univ) fun j _ => step j
  rw [← sum_mul, sum_sub_distrib, sum_sub_distrib, hm', hc', sum_const, card_univ,
    Fintype.card_prod, nsmul_eq_mul, Nat.cast_mul] at he
  exact (mul_le_mul_of_nonneg_right (sub_le_sub (sub_le_sub_left he' 1) (le_refl _)) l0).trans he

end FinitePairs

/-! A finite stopping horizon gives a uniform TV modulus even on the boundary
of the simplex. No likelihood support condition is needed here. -/

theorem bounded_tv (d : Rule A K) (hp : ∀ a, Simplex (p a)) (hq : ∀ a, Simplex (q a))
    (B : History A K → ℝ) (hb : ∀ h, B h ∈ Set.Icc (0 : ℝ) 1)
    {r : ℝ} (hr : 0 ≤ r) (ht : ∀ a, l1 (p a) (q a) / 2 ≤ r) :
    mean d p B ≤ mean d q B + d.horizon * r := by
  have bound (n h) : evalTree d q B n h ∈ Set.Icc (0 : ℝ) 1 := by
    induction n generalizing h with
    | zero => exact hb _
    | succ n ih =>
      rw [evalTree]
      split
      · exact hb _
      refine ⟨sum_nonneg fun y _ => mul_nonneg ((hq _).1 y) (ih _).1, ?_⟩
      exact (sum_le_sum fun y _ =>
        mul_le_of_le_one_right ((hq _).1 y) (ih _).2).trans_eq (hq _).2
  suffices ∀ n h, evalTree d p B n h ≤ evalTree d q B n h + n * r from this _ _
  intro n
  induction n with
  | zero => intro h; simp [evalTree]
  | succ n ih =>
    intro h
    rw [evalTree, evalTree]
    split
    · exact le_add_of_nonneg_right (by positivity)
    have hx := (le_abs_self _).trans (tv_range (hp _) (hq _) (ht (d.sel h)) zero_le_one
      (fun y => evalTree d q B n ((d.sel h,y)::h)) (fun _ => bound _ _))
    refine (sum_le_sum fun y _ => mul_le_mul_of_nonneg_left
      (ih ((d.sel h,y)::h)) ((hp _).1 y)).trans ?_
    rw [show (∑ y, p (d.sel h) y * (evalTree d q B n ((d.sel h,y)::h) + ↑n * r)) =
      (∑ y, p (d.sel h) y * evalTree d q B n ((d.sel h,y)::h)) + ↑n * r by
        simp only [mul_add, sum_add_distrib, ← sum_mul, (hp _).2, one_mul]]
    push_cast
    linarith

def answers [Fintype R] (P : Problem A K U R) (p : Kernel A K) := univ.filter (P.good p)

def ZeroGap (P : Problem A K U R) (p : Kernel A K) :=
  ∀ r, P.good p r → ∀ ε : ℝ, 0 < ε →
    ∃ q ∈ Alt P r, ∀ a, l1 (p a) (q a) / 2 ≤ ε

theorem a1_ii_zero_gap_impossibility [Fintype R] (hm : p ∈ P.models)
    (hs : ∀ q ∈ P.models, ∀ a, Simplex (q a)) (hz : ZeroGap P p)
    {δ : ℝ} (hd : ((answers P p).card + 1 : ℝ) * δ < 1) (e : Experiment P) :
    ¬Correct e δ := by
  intro hc
  let B := fun r h => eventValue ((e.out h).1 = r)
  have each (r) (hg : P.good p r) : mean e.rule p (B r) ≤ δ := by
    by_contra! he
    let ε := (mean e.rule p (B r) - δ) / (e.rule.horizon + 1 : ℝ)
    have hε : 0 < ε := div_pos (sub_pos.mpr he) (by positivity)
    obtain ⟨q, hq, ht⟩ := hz r hg ε hε
    have hx : mean e.rule q (B r) ≤ δ := by
      refine (mean_mono (hs q hq.1) ?_).trans (hc q hq.1)
      intro h
      by_cases hh : (e.out h).1 = r
      · simp [B, hh, eventValue, hq.2]
      simp only [B, eventValue, ite_eq_right hh]
      split <;> norm_num
    have hv := bounded_tv e.rule (hs p hm) (hs q hq.1) (B r) (fun _ => ev_range _) hε.le ht
    have hi : ε * (e.rule.horizon + 1 : ℝ) = mean e.rule p (B r) - δ :=
      div_mul_cancel₀ _ (by positivity)
    linarith
  have hsum := sum_le_sum (s := answers P p) fun r hr => each r (mem_filter.mp hr).2
  rw [← mean_sum, sum_const, nsmul_eq_mul] at hsum
  let bad := fun h => eventValue (¬P.good p (e.out h).1)
  have ht (h) : 1 ≤ (∑ r ∈ answers P p, B r h) + bad h := by
    by_cases hg : P.good p (e.out h).1
    · have hj : (e.out h).1 ∈ answers P p := mem_filter.mpr ⟨mem_univ _, hg⟩
      have hl := single_le_sum (s := answers P p) (f := fun r => B r h)
        (fun r _ => (ev_range _).1) hj
      exact (show (1 : ℝ) ≤ B (e.out h).1 h by simp [B, eventValue]).trans
        (hl.trans (le_add_of_nonneg_right (ev_range _).1))
    have hl : 0 ≤ ∑ r ∈ answers P p, B r h := sum_nonneg fun _ _ => (ev_range _).1
    simpa [bad, eventValue, hg] using hl
  have hh := mean_mono (d := e.rule) (hs p hm) ht
  rw [mean_const e.rule (hs p hm), mean_add] at hh
  have hb : mean e.rule p bad ≤ δ := hc p hm
  linarith

/-- A single policy at all truncations. Only actual stops issue an answer.
The stopped mass is the cumulative law Pr(τ ≤ M), including a stop at M. -/
structure StoppingPolicy (A K : ℕ) (R : Type) where
  sel : Selector A K
  stop : History A K → Prop
  answer : History A K → R

def StoppingPolicy.truncate (d : StoppingPolicy A K R) (M : ℕ) : Rule A K :=
  ⟨d.sel,d.stop,M⟩

def StoppingCorrect (P : Problem A K U R) (d : StoppingPolicy A K R) (δ : ℝ) :=
  ∀ q ∈ P.models, ∀ M, mean (d.truncate M) q
    (fun h => eventValue (d.stop h ∧ ¬P.good q (d.answer h))) ≤ δ

theorem a1_ii_zero_gap_impossibility_as_stopping [Fintype R] (hm : p ∈ P.models)
    (hs : ∀ q ∈ P.models, ∀ a, Simplex (q a)) (hz : ZeroGap P p)
    {δ : ℝ} (hd : ((answers P p).card + 1 : ℝ) * δ < 1)
    (D : StoppingPolicy A K R)
    (terminates : Tendsto (fun M => mean (D.truncate M) p (fun h => eventValue (D.stop h)))
      atTop (𝓝 1)) : ¬StoppingCorrect P D δ := by
  intro hc
  obtain ⟨M,hM⟩ := (terminates.eventually_const_lt hd).exists
  let B := fun r h => eventValue (D.stop h ∧ D.answer h = r)
  have each (r) (hg : P.good p r) : mean (D.truncate M) p (B r) ≤ δ := by
    by_contra! he
    let ε := (mean (D.truncate M) p (B r) - δ) / (M + 1 : ℝ)
    have hε : 0 < ε := div_pos (sub_pos.mpr he) (by positivity)
    obtain ⟨q,hq,ht⟩ := hz r hg ε hε
    have hx : mean (D.truncate M) q (B r) ≤ δ := by
      refine (mean_mono (hs q hq.1) ?_).trans (hc q hq.1 M)
      intro h
      have hn := hq.2
      unfold B eventValue
      split_ifs <;> grind
    have hv := bounded_tv (D.truncate M) (hs p hm) (hs q hq.1) (B r)
      (fun _ => ev_range _) hε.le ht
    have hi : ε * (M + 1 : ℝ) = mean (D.truncate M) p (B r) - δ :=
      div_mul_cancel₀ _ (by positivity)
    change _ ≤ _ + (M : ℝ) * ε at hv
    linarith
  have hsum := sum_le_sum (s := answers P p) fun r hr => each r (mem_filter.mp hr).2
  rw [← mean_sum, sum_const, nsmul_eq_mul] at hsum
  let bad := fun h => eventValue (D.stop h ∧ ¬P.good p (D.answer h))
  have ht (h) : eventValue (D.stop h) ≤ (∑ r ∈ answers P p, B r h) + bad h := by
    have hn : 0 ≤ ∑ r ∈ answers P p, B r h := sum_nonneg fun _ _ => (ev_range _).1
    by_cases hg : P.good p (D.answer h)
    · have hj : D.answer h ∈ answers P p := mem_filter.mpr ⟨mem_univ _,hg⟩
      have hl := single_le_sum (s := answers P p) (f := fun r => B r h)
        (fun r _ => (ev_range _).1) hj
      exact (show eventValue (D.stop h) ≤ B (D.answer h) h by simp [B]).trans
        (hl.trans (le_add_of_nonneg_right (ev_range _).1))
    simpa [bad, hg] using hn
  have hh := mean_mono (d := D.truncate M) (hs p hm) ht
  rw [mean_add] at hh
  have hb : mean (D.truncate M) p bad ≤ δ := hc p hm M
  linarith

/-! ## Joint Laplace rejection. Only the selected factor changes at a step. -/

def joint (p : Kernel A K) (h : History A K) := ∏ a, capital p a h

theorem joint_one_arm_ville (hK : 1 ≤ K) {p : Kernel 1 K} (hp : ∀ a, Simplex (p a))
    (sel : Selector 1 K) (T : ℕ) {δ : ℝ} (hd : 0 < δ) :
    prob p sel T (fun h => ¬ EveryPrefix (fun g => joint p g < 1/δ) h) ≤ δ := by
  simpa [Below, joint] using p1_predictable_laplace_martingale_ville hK hp sel 0 T hd

theorem capital_nn (hK : 1 ≤ K) (hp : ∀ a, Simplex (p a)) (a : Fin A) (h : History A K) :
    0 ≤ capital p a h := div_nonneg (laplace_pos hK _).le
      (prod_nonneg fun y _ => pow_nonneg ((hp a).1 y) _)

theorem joint_step (hK : 1 ≤ K) (hp : ∀ a, Simplex (p a))
    {h : History A K} (hr : Reach p h) (a : Fin A) :
    ∑ y, p a y * joint p ((a,y)::h) ≤ joint p h := by
  let rest := ∏ b ∈ univ.erase a, capital p b h
  have he (y : Fin K) : p a y * joint p ((a,y)::h) =
      rest * (p a y * capital p a ((a,y)::h)) := by
    rw [joint, ← prod_erase_mul _ _ (mem_univ a), mul_left_comm]
    congr 1
    exact prod_congr rfl fun b hb => by
      simp [capital, samplesOf, (mem_erase.mp hb).1]
  simp only [he, ← mul_sum]
  exact (mul_le_mul_of_nonneg_left (p1_laplace_step hK hp a a hr).1
    (prod_nonneg fun b _ => capital_nn hK hp b h)).trans_eq
      (prod_erase_mul _ _ (mem_univ a))

theorem stopped_joint (hK : 1 ≤ K) (hp : ∀ a, Simplex (p a)) (d : Rule A K) :
    mean d p (joint p) ≤ 1 := by
  suffices ∀ n h, Reach p h → evalTree d p (joint p) n h ≤ joint p h by
    have hl := this d.horizon [] (by simp [Reach, Observed, samplesOf])
    simpa [mean, joint, capital, samplesOf, laplaceMixSeq, likelihood] using hl
  intro n
  induction n with
  | zero => intros; exact le_rfl
  | succ n ih =>
    intro h hr
    rw [evalTree]
    split
    · exact le_rfl
    refine le_trans (sum_le_sum fun y _ => ?_) (joint_step hK hp hr (d.sel h))
    rcases ((hp (d.sel h)).1 y).eq_or_lt with hy|hy
    · rw [← hy, zero_mul, zero_mul]
    refine mul_le_mul_of_nonneg_left (ih _ ?_) hy.le
    intro b
    rw [samplesOf]
    split
    · subst b
      intro z hz
      rcases List.mem_cons.mp hz with rfl|hz
      · exact hy
      exact hr _ _ hz
    exact hr b

def jointMix (h : History A K) := ∏ a, laplaceMixSeq K (samplesOf a h)

def jointLikelihood (q : Kernel A K) (h : History A K) :=
  ∏ a, likelihood (q a) (samplesOf a h)

def rejects (P : Problem A K U R) (δ : ℝ) (h : History A K) (r : R) :=
  ∀ q ∈ Alt P r, jointLikelihood q h ≤ δ * jointMix h

theorem a2_cross_mul_iff_ratio_on_pos {δ : ℝ} (hd : 0 < δ) {h : History A K}
    (hl : 0 < jointLikelihood q h) :
    jointLikelihood q h ≤ δ * jointMix h ↔ 1/δ ≤ joint q h := by
  rw [show joint q h = jointMix h / jointLikelihood q h by
    simp only [joint, capital, jointMix, jointLikelihood, prod_div_distrib],
    div_le_div_iff₀ hd hl, one_mul, mul_comm δ]

theorem jointLikelihood_pos {h : History A K} (hr : Reach q h) :
    0 < jointLikelihood q h := prod_pos fun a _ => likelihood_pos (hr a)

theorem a2_zero_likelihood_immediate_rejection_witness {δ : ℝ} (hd : 0 < δ) :
    let q : Kernel 1 2 := fun _ => rare 0
    let h : History 1 2 := [(0,1)]
    (∀ a, Simplex (q a)) ∧ jointLikelihood q h = 0 ∧
      jointLikelihood q h ≤ δ * jointMix h ∧ ¬1/δ ≤ joint q h := by
  have hL : likelihood (rare 0) [1] = 0 := by rw [likelihood_cons]; simp [rare]
  have hn := mul_pos hd (show 0 < jointMix (A := 1) (K := 2) [(0,1)] from
    prod_pos fun _ _ => laplace_pos (by decide) _)
  refine ⟨fun _ => rare_simplex (by norm_num) (by norm_num), ?_, ?_, ?_⟩
  · simp [jointLikelihood, samplesOf, hL]
  · simpa [jointLikelihood, samplesOf, hL] using hn.le
  · simp [joint, capital, samplesOf, hL, hd]

/-- Zero-probability edges impose no comparison obligation on the payoff. -/
theorem mean_mono_reachable (hp : ∀ a, Simplex (p a)) {f g : History A K → ℝ}
    (hf : ∀ h, Reach p h → f h ≤ g h) : mean d p f ≤ mean d p g := by
  suffices ∀ n h, Reach p h → evalTree d p f n h ≤ evalTree d p g n h from
    this _ _ (by simp [Reach, Observed, samplesOf])
  intro n
  induction n with
  | zero => exact hf
  | succ n ih =>
    intro h hr
    rw [evalTree, evalTree]
    split
    · exact hf h hr
    refine sum_le_sum fun y _ => ?_
    rcases ((hp (d.sel h)).1 y).eq_or_lt with hy|hy
    · rw [← hy, zero_mul, zero_mul]
    refine mul_le_mul_of_nonneg_left (ih _ ?_) hy.le
    intro a
    rw [samplesOf]
    split
    · subst a
      intro z hz
      rcases List.mem_cons.mp hz with rfl|hz
      · exact hy
      exact hr _ _ hz
    exact hr a

def laplaceRule (P : Problem A K U R) (δ : ℝ) (sel : Selector A K) (T : ℕ) : Rule A K :=
  ⟨sel, fun h => ∃ r, rejects P δ h r, T⟩

/-- At the horizon a non-rejection is a deferral. Even the event that *some*
wrong answer is issuable covers every data-dependent tie-breaking rule. -/
theorem a2_laplace_rejection_stopping_sound_cross_mul (hK : 1 ≤ K) (hp : ∀ a, Simplex (p a))
    (hm : p ∈ P.models) {δ : ℝ} (hd : 0 < δ) (sel : Selector A K) (T : ℕ) :
    mean (laplaceRule P δ sel T) p (fun h =>
      eventValue (∃ r, rejects P δ h r ∧ ¬P.good p r)) ≤ δ := by
  let d := laplaceRule P δ sel T
  have h (g : History A K) (hg' : Reach p g) :
      eventValue (∃ r, rejects P δ g r ∧ ¬P.good p r) ≤ δ * joint p g := by
    unfold eventValue
    split
    · rename_i h
      obtain ⟨r,hr,hg⟩ := h
      rw [mul_comm]
      exact (div_le_iff₀ hd).mp ((a2_cross_mul_iff_ratio_on_pos hd
        (jointLikelihood_pos hg')).mp (hr p ⟨hm,hg⟩))
    exact mul_nonneg hd.le (prod_nonneg fun a _ => capital_nn hK hp a g)
  refine (mean_mono_reachable hp h).trans ?_
  rw [mean_mul]
  exact mul_le_of_le_one_right hd.le (stopped_joint hK hp d)

theorem a2_laplace_rejection_stopping_sound (hK : 1 ≤ K) (hp : ∀ a, Simplex (p a))
    (hm : p ∈ P.models) {δ : ℝ} (hd : 0 < δ) (sel : Selector A K) (T : ℕ) :
    mean (laplaceRule P δ sel T) p (fun h =>
      eventValue (∃ r, rejects P δ h r ∧ ¬P.good p r)) ≤ δ :=
  a2_laplace_rejection_stopping_sound_cross_mul hK hp hm hd sel T

def triangleAnswers (i : Fin 3) := (univ : Finset (Fin 3)).erase i

theorem a2_non_helly_witness :
    (∀ i j, (triangleAnswers i ∩ triangleAnswers j).Nonempty) ∧
    (¬∃ r, ∀ i, r ∈ triangleAnswers i) ∧
    (∀ r, ∀ i, r ∉ triangleAnswers i ↔ i = r) := by decide

theorem triangle_rejection_examples :
    (¬∃ r, ∀ i : Fin 3, r ∉ triangleAnswers i → (1 : ℕ) ≥ 20) ∧
    (∀ i : Fin 3, 2 ∉ triangleAnswers i → (if i = 2 then 20 else 1 : ℕ) ≥ 20) ∧
    (∀ i : Fin 3, i ≠ 2 → 2 ∈ triangleAnswers i) ∧
    (2 : Fin 3) ∉ triangleAnswers 2 := by decide

def triangleKernel (i : Fin 3) : Kernel 1 2 :=
  fun _ => rare (if i = 0 then 1/2 else if i = 1 then 1/4 else 1/40)

/-- One observed success rejects precisely the third model at level 1/20.
Both surviving models accept answer 2, although their other answers differ. -/
theorem triangle_laplace_test :
    (∀ i, ∀ a, Simplex (triangleKernel i a)) ∧
    (∀ i, joint (triangleKernel i) [] < 1 / (1/20)) ∧
    (∀ i, 1 / (1/20) ≤ joint (triangleKernel i) [(0,1)] ↔
      2 ∉ triangleAnswers i) := by
  refine ⟨fun i a => ?_, fun i => ?_, fun i => ?_⟩
  · apply rare_simplex <;> split_ifs <;> norm_num
  · norm_num [joint, capital, samplesOf, laplaceMixSeq, likelihood]
  have hL (p : Fin 2 → ℝ) : likelihood p [1] = p 1 := by
    rw [likelihood_cons]
    simp [likelihood]
  fin_cases i <;> norm_num [joint, capital, samplesOf, laplaceMixSeq, predict,
    hL, triangleKernel, rare, triangleAnswers]

/-- A column is filled to its fixed separation count on first demand. The
certificate is priced on the residual problem, so shared setup is paid once. -/
structure Coverage (P : Problem A K U R) where
  target : Fin A → ℕ
  certificates : Kernel A K → Set (Finset (Fin A))

def installed (P : Problem A K U R) (t : Finset (Fin A)) : Ideal U :=
  ⟨{u | ∃ a ∈ t, u ∈ (P.pre a).val}, by
    rintro x y hxy ⟨a,ha,hy⟩
    exact ⟨a,ha,(P.pre a).property hxy hy⟩⟩

section CoverageCost
variable [Fintype U]

def bill (c : Coverage P) (t : Finset (Fin A)) :=
  fee P (installed P t) + ∑ a ∈ t, P.cost a * c.target a

theorem bill_mono (c : Coverage P) {t v : Finset (Fin A)} (h : t ⊆ v) :
    bill c t ≤ bill c v := by
  refine add_le_add (sum_le_sum fun u _ => ?_) (sum_le_sum_of_subset_of_nonneg h
    fun a _ _ => mul_nonneg (P.pos a).le (by positivity))
  have hi : (installed P t).val ⊆ (installed P v).val := by
    rintro x ⟨a,ha,hx⟩
    exact ⟨a,h ha,hx⟩
  split_ifs <;> first | exact le_rfl | exact P.nonneg u | grind

theorem bill_subadd (c : Coverage P) (t v : Finset (Fin A)) :
    bill c (t ∪ v) ≤ bill c t + bill c v := by
  unfold bill
  rw [add_add_add_comm]
  refine add_le_add ?_ ?_
  · unfold fee
    rw [← sum_add_distrib]
    refine sum_le_sum fun u _ => ?_
    have hi : u ∈ (installed P (t ∪ v)).val ↔
        u ∈ (installed P t).val ∨ u ∈ (installed P v).val := by
      simp [installed, or_and_right, exists_or]
    have hn := P.nonneg u
    rw [hi]
    split_ifs <;> grind
  exact (le_add_of_nonneg_right (sum_nonneg (s := t ∩ v) fun a _ =>
    mul_nonneg (P.pos a).le (Nat.cast_nonneg (c.target a)))).trans_eq sum_union_inter

inductive OnDemand (c : Coverage P) (p : Kernel A K) : Finset (Fin A) → Prop where
  | start : OnDemand c p ∅
  | fill {t v a q} {region : Set (Kernel A K)} (prev : OnDemand c p t)
      (truth : p ∈ region) (optimistic : q ∈ region) (valid : v ∈ c.certificates q)
      (minimal : ∀ z ∈ region, ∀ w ∈ c.certificates z,
        bill c (t ∪ v) - bill c t ≤ bill c (t ∪ w) - bill c t)
      (needed : a ∈ v) (fresh : a ∉ t) : OnDemand c p (insert a t)

theorem a2_on_demand_finite_coverage_bound {c : Coverage P} {t : Finset (Fin A)}
    (run : OnDemand c p t) {F : ℝ} (opt : IsLeast (bill c '' c.certificates p) F) :
    bill c t ≤ t.card * F ∧ t.card * F ≤ A * F := by
  obtain ⟨w,hw,rfl⟩ := opt.1
  have hn : 0 ≤ bill c w := add_nonneg (fee_nn _ _)
    (sum_nonneg fun a _ => mul_nonneg (P.pos a).le (by positivity))
  have ht : t.card ≤ A := by simpa using card_le_univ t
  refine ⟨?_, mul_le_mul_of_nonneg_right (by exact_mod_cast ht) hn⟩
  clear ht
  induction run with
  | start => simp [bill, fee, installed]
  | @fill t v a q region prev truth _ _ minimal needed fresh ih =>
    have hb := minimal p truth w hw
    have hl : insert a t ⊆ t ∪ v := insert_subset (mem_union_right _ needed) subset_union_left
    rw [card_insert_of_notMem fresh, Nat.cast_add, Nat.cast_one]
    linarith [bill_mono c hl, bill_subadd c t w]

/-- Counts certify an answer only relative to a still plausible model. This
quantifies over actual histories, including the empty history. -/
def Separating (c : Coverage P) (δ : ℝ) (answer : Kernel A K → R) :=
  ∀ q, ∀ v ∈ c.certificates q, ∀ h, InRegion δ h q →
    (∀ a ∈ v, c.target a ≤ (samplesOf a h).length) →
    ∀ z ∈ Alt P (answer q), ¬InRegion δ h z

omit [Fintype U] in
theorem a2_no_zero_certificate {c : Coverage P} {δ : ℝ} {answer : Kernel A K → R}
    (sep : Separating c δ answer) {v : Finset (Fin A)} (valid : v ∈ c.certificates q)
    {h : History A K} (hq : InRegion δ h q)
    (overlap : ∃ z ∈ Alt P (answer q), InRegion δ h z) :
    ∃ a ∈ v, (samplesOf a h).length < c.target a := by
  obtain ⟨z,hz,hi⟩ := overlap
  by_contra! he
  exact sep q v valid h hq he z hz hi

/-- Each choice, including the final completed certificate, uses the Laplace
region at that prefix. The history is in reverse chronological order. -/
inductive RegionRun (c : Coverage P) (δ : ℝ) (p : Kernel A K) :
    Finset (Fin A) → History A K → Prop where
  | start : RegionRun c δ p ∅ []
  | fill {t h v a q} (prev : RegionRun c δ p t h)
      (truth : InRegion δ h p) (optimistic : InRegion δ h q) (valid : v ∈ c.certificates q)
      (minimal : ∀ z, InRegion δ h z → ∀ w ∈ c.certificates z,
        bill c (t ∪ v) - bill c t ≤ bill c (t ∪ w) - bill c t)
      (needed : a ∈ v) (fresh : a ∉ t) (ys : List (Fin K)) (size : ys.length = c.target a) :
      RegionRun c δ p (insert a t) (ys.map (fun y => (a,y)) ++ h)

theorem a2_on_demand_separating_coverage_bound {c : Coverage P} {δ : ℝ}
    {answer : Kernel A K → R} (sep : Separating c δ answer)
    {t v : Finset (Fin A)} {h : History A K} (run : RegionRun c δ p t h)
    {F : ℝ} (opt : IsLeast (bill c '' c.certificates p) F)
    (hq : InRegion δ h q) (valid : v ∈ c.certificates q) (done : v ⊆ t) :
    (bill c t ≤ t.card * F ∧ t.card * F ≤ A * F) ∧
      ∀ z ∈ Alt P (answer q), ¬InRegion δ h z := by
  have spec : OnDemand c p t ∧ ∀ a ∈ t, c.target a ≤ (samplesOf a h).length := by
    clear hq done
    induction run with
    | start => exact ⟨.start, by simp⟩
    | @fill t h v a q prev truth optimistic valid minimal needed fresh ys size ih =>
      refine ⟨.fill (region := {z | InRegion δ h z}) ih.1 truth optimistic valid minimal needed fresh,
        fun b hb => ?_⟩
      have count (xs : List (Fin K)) :
          (samplesOf b (xs.map (fun y => (a,y)) ++ h)).length =
            (if b = a then xs.length else 0) + (samplesOf b h).length := by
        induction xs with
        | nil => simp
        | cons y xs ih' =>
          by_cases he : b = a
          · subst b
            simp [samplesOf] at ih' ⊢
            omega
          · simp [samplesOf, he, ih']
      rw [count, size]
      rcases mem_insert.mp hb with rfl|ht
      · simp
      exact (ih.2 _ ht).trans (Nat.le_add_left _ _)
  exact ⟨a2_on_demand_finite_coverage_bound spec.1 opt,
    sep q v valid h hq (fun a ha => spec.2 a (done ha))⟩

end CoverageCost

/-! ## Vanishing risk. The finite family gives uniform convergence in cost units. -/

def risk (δ : ℝ) := Real.log (1/δ)
def orderShift (H : ℝ) := Real.sqrt (Real.log H / H)
def retained (H : ℝ) := 1 - 2 * (orderShift H ^ 2 + orderShift H)

theorem risk_top : Tendsto risk (𝓝[>] 0) atTop := by
  unfold risk
  simpa only [Function.comp_def, one_div] using
    Real.tendsto_log_atTop.comp (tendsto_inv_nhdsGT_zero (𝕜 := ℝ))

theorem shift_pos {H : ℝ} (hh : 1 < H) : 0 < orderShift H :=
  Real.sqrt_pos.mpr (div_pos (Real.log_pos hh) (by linarith))

theorem log_clip {H : ℝ} (hh : 0 < H) : Real.log H ≤ 2 * Real.sqrt H := by
  have h := Real.log_le_sub_one_of_pos (Real.sqrt_pos.mpr hh)
  rw [Real.log_sqrt hh.le] at h
  linarith

theorem shift_zero : Tendsto orderShift atTop (𝓝 0) := by
  have h : Tendsto (fun H : ℝ => Real.log H / H) atTop (𝓝 0) := by
    have hu : Tendsto (fun H : ℝ => 2 * (Real.sqrt H)⁻¹) atTop (𝓝 0) := by
      simpa using (tendsto_const_nhds (x := (2 : ℝ))).mul
        (tendsto_inv_atTop_zero.comp Real.tendsto_sqrt_atTop)
    refine squeeze_zero' ?_ ?_ hu
    · filter_upwards [eventually_gt_atTop (1 : ℝ)] with H hh
      exact div_nonneg (Real.log_pos hh).le (by linarith)
    filter_upwards [eventually_gt_atTop (0 : ℝ)] with H hh
    have hs := Real.sqrt_pos.mpr hh
    rw [div_le_iff₀ hh]
    refine (log_clip hh).trans_eq ?_
    field_simp
    nlinarith [Real.sq_sqrt hh.le]
  unfold orderShift
  simpa using h.sqrt

theorem retained_limit : Tendsto retained atTop (𝓝 1) := by
  unfold retained
  simpa using (tendsto_const_nhds (x := (1 : ℝ))).sub
    ((tendsto_const_nhds (x := (2 : ℝ))).mul ((shift_zero.pow 2).add shift_zero))

theorem retained_threshold {D δ : ℝ} (hd : 0 < D) (hh : 1 < risk δ) (hle : D ≤ risk δ) :
    risk δ * retained (risk δ) ≤ threshold δ (orderShift (risk δ)) (1/(D * risk δ)) := by
  let H := risk δ
  have hp : 0 < H := lt_trans zero_lt_one hh
  have hs : 0 < orderShift H := shift_pos hh
  have hl : Real.log (1/(1/(D*H))) ≤ 2 * Real.log H := by
    rw [one_div_one_div, Real.log_mul hd.ne' hp.ne']
    linarith [Real.log_le_log hd hle]
  have he : H * orderShift H ^ 2 = Real.log H := by
    rw [orderShift, Real.sq_sqrt (div_pos (Real.log_pos hh) hp).le, mul_div_cancel₀ _ hp.ne']
  change H * (1 - 2 * (orderShift H ^ 2 + orderShift H)) ≤
    H - (1 + 1/orderShift H) * Real.log (1/(1/(D*H)))
  refine le_trans (le_of_eq ?_) (sub_le_sub_left
    (mul_le_mul_of_nonneg_left hl (by positivity : 0 ≤ 1 + 1/orderShift H)) H)
  rw [← he]
  field_simp

def UniformRate (P : Problem A K U R) (p : Kernel A K) (s η : ℝ) :=
  ∀ q ∈ P.models, ∀ a, rates s p q a ≤ klRates p q a + η * P.cost a

theorem finite_uniform (hp : Positive p) (hf : P.models.Finite) {η : ℝ} (hη : 0 < η) :
    ∀ᶠ δ in 𝓝[>] (0 : ℝ), UniformRate P p (orderShift (risk δ)) η := by
  have hs : Tendsto (fun δ => orderShift (risk δ)) (𝓝[>] 0) (𝓝[>] 0) :=
    tendsto_nhdsWithin_iff.mpr ⟨shift_zero.comp risk_top,
      (risk_top.eventually_gt_atTop 1).mono fun _ hh => shift_pos hh⟩
  unfold UniformRate
  refine (hf.eventually_all).mpr fun q _ => ?_
  refine eventually_all.mpr fun a => ?_
  exact (((renyi_tendsto_kl (hp.1 a) (q a)).comp hs).eventually_lt_const
    (lt_add_of_pos_right _ (mul_pos hη (P.pos a)))).mono fun _ h => h.le

theorem best_game_bound {j : R × Ideal U} {x : Fin A → ℝ} {g η s v : ℝ}
    (hg : BestKL P p g) (hj : P.good p j.1)
    (hx : Feasible P j.2 x) (hb : 0 < budget P x)
    (hη : UniformRate P p s η)
    (he : ∀ q ∈ Alt P j.1, v ≤ ∑ a, rates s p q a * x a) :
    v ≤ (g + η) * budget P x := by
  have hk (q) (hq : q ∈ Alt P j.1) : v - η * budget P x ≤ ∑ a, klRates p q a * x a := by
    have hh := (he q hq).trans (sum_le_sum fun a _ =>
      mul_le_mul_of_nonneg_right (hη q hq.1 a) (hx.1 a))
    simp only [add_mul, mul_assoc η, sum_add_distrib, ← mul_sum] at hh
    exact sub_le_iff_le_add.mpr hh
  have ht : (v - η * budget P x) / budget P x ≤ g :=
    hg.1 ⟨j,hj,normalized_game (j := j) hx hb hk⟩
  linarith [(div_le_iff₀ hb).mp ht]

section LowerLimit
variable [Fintype U] [Fintype R]

theorem finite_risk_estimate {g η δ : ℝ} (hp : Positive p) (hm : p ∈ P.models)
    (pos : ∀ q ∈ P.models, Positive q) (alt : ∀ r, P.good p r → (Alt P r).Nonempty)
    (hg : BestKL P p g) (hg0 : 0 < g) (hη : 0 < η) (hd : 0 < δ)
    (hh : 1 < risk δ) (hk : 0 < retained (risk δ))
    (hdp : 0 < pairs R U) (hle : pairs R U ≤ risk δ)
    (hc : Correct e δ) (hu : UniformRate P p (orderShift (risk δ)) η) :
    (1 - δ - (risk δ)⁻¹) * retained (risk δ) / (g + η) ≤ expected e p / risk δ := by
  let H := risk δ
  let D := pairs R U
  let u := 1/(D*H)
  have ht : 0 < H := lt_trans zero_lt_one hh
  have h0 : 0 < u := div_pos zero_lt_one (mul_pos hdp ht)
  have hge : 0 < g + η := by positivity
  have hss := shift_pos hh
  have bound : (1 - δ - D*u) * (H * retained H / (g+η)) ≤ expected e p := by
    refine discard_small hp hm hc h0 (div_nonneg (mul_pos ht hk).le hge.le) ?_
    intro j hj hπ
    let π := mean e.rule p (branch e j)
    have hpos : 0 < π := h0.trans_le hπ
    let x := loads e.rule p (branch e j)
    have he (q) (hq : q ∈ Alt P j.1) : π * (H * retained H) ≤
        ∑ a, rates (orderShift H) p q a * x a :=
      (mul_le_mul_of_nonneg_left (retained_threshold hdp hh hle) hpos.le).trans
        (branch_information hp (pos q hq.1) hc hd hss h0 hπ hq)
    obtain ⟨q,hq⟩ := alt _ hj
    have hx := branch_feasible e hp j
    have hb : 0 < budget P x := positive_budget (j := j) hx
      ((mul_pos hpos (mul_pos ht hk)).trans_le (he q hq))
    have hl := best_game_bound (j := j) hg hj hx hb hu he
    rw [branch_accounting, ← mul_div_assoc]
    exact ((div_le_iff₀ hge).mpr (hl.trans_eq (mul_comm _ _))).trans
      (le_add_of_nonneg_left (mul_nonneg (fee_nn _ _) hpos.le))
  have eq : D * u = H⁻¹ := by
    have hD : 0 < D := hdp
    unfold u
    field_simp
  rw [eq] at bound
  apply (le_div_iff₀ ht).mpr
  exact le_trans (le_of_eq (by unfold H; ring)) bound

theorem a1_ii_first_order_asymptotic_lower (E : ℝ → Experiment P)
    (hp : Positive p) (hm : p ∈ P.models) (pos : ∀ q ∈ P.models, Positive q)
    (hf : P.models.Finite) (alt : ∀ r, P.good p r → (Alt P r).Nonempty)
    {g : ℝ} (hg : BestKL P p g) (hg0 : 0 < g)
    (hc : ∀ᶠ δ in 𝓝[>] (0 : ℝ), Correct (E δ) δ) {ε : ℝ} (he : 0 < ε) :
    ∀ᶠ δ in 𝓝[>] (0 : ℝ), 1/g - ε ≤ expected (E δ) p / risk δ := by
  have hη : Tendsto (fun z : ℝ => 1 / (g + z)) (𝓝[>] 0) (𝓝 (1/g)) := by
    have hz : Tendsto (fun z : ℝ => z) (𝓝[>] 0) (𝓝 0) :=
      tendsto_nhdsWithin_of_tendsto_nhds tendsto_id
    simpa only [Pi.div_def, add_zero] using (tendsto_const_nhds (x := (1 : ℝ))).div
      ((tendsto_const_nhds (x := g)).add hz) (by simpa using hg0.ne')
  have hpos : ∀ᶠ z in 𝓝[>] (0 : ℝ), 0 < z := self_mem_nhdsWithin
  obtain ⟨η, hη0, hηg⟩ := (hpos.and
    (hη.eventually_const_lt (sub_lt_self _ he))).exists
  have hi : Tendsto (fun δ => (risk δ)⁻¹) (𝓝[>] 0) (𝓝 0) :=
    tendsto_inv_atTop_zero.comp risk_top
  have hδ : Tendsto (fun z : ℝ => z) (𝓝[>] 0) (𝓝 0) :=
    tendsto_nhdsWithin_of_tendsto_nhds tendsto_id
  have hr := retained_limit.comp risk_top
  have hlim : Tendsto (fun δ => (1 - δ - (risk δ)⁻¹) * retained (risk δ) / (g + η))
      (𝓝[>] 0) (𝓝 (1 / (g + η))) := by
    simpa [Function.comp_def] using
      ((((tendsto_const_nhds (x := (1 : ℝ))).sub hδ).sub hi).mul hr).div_const (g + η)
  filter_upwards [hc, self_mem_nhdsWithin, risk_top.eventually_gt_atTop 1,
    risk_top.eventually_ge_atTop (pairs R U), hr.eventually_const_lt zero_lt_one,
    finite_uniform hp hf hη0, hlim.eventually_const_lt hηg] with δ hcd hd hh hle hk hu hl
  have hdp : 0 < pairs R U := by
    let _ : Nonempty (R × Ideal U) := ⟨(E δ).out []⟩
    have hh' : 0 < Fintype.card (R × Ideal U) := Fintype.card_pos
    rw [Fintype.card_prod] at hh'
    unfold pairs
    exact_mod_cast hh'
  exact hl.le.trans (finite_risk_estimate hp hm pos alt hg hg0 hη0 hd hh hk hdp hle hcd hu)

end LowerLimit

/-! ## Prefix confidence and the actual product test on the frozen batch -/

def allLeaves (d : Rule A K) (B : History A K → Prop) :
    ℕ → History A K → Prop
  | 0, h => B h
  | n+1, h => if d.stop h then B h else ∀ y, allLeaves d B n ((d.sel h,y)::h)

def Realizes (d : Rule A K) (B : History A K → Prop) := allLeaves d B d.horizon []

theorem mean_on_leaves (hp : ∀ a, Simplex (p a)) {B : History A K → Prop}
    (hr : Realizes d B) {f g : History A K → ℝ} (hfg : ∀ h, B h → f h ≤ g h) :
    mean d p f ≤ mean d p g := by
  suffices ∀ n h, allLeaves d B n h → evalTree d p f n h ≤ evalTree d p g n h from
    this _ _ hr
  intro n
  induction n with
  | zero => exact hfg
  | succ n ih =>
    intro h hh
    simp only [evalTree, allLeaves] at *
    split at hh
    · rename_i hs
      rw [ite_eq_left hs, ite_eq_left hs]
      exact hfg _ hh
    rename_i hs
    rw [ite_eq_right hs, ite_eq_right hs]
    exact sum_le_sum fun y _ => mul_le_mul_of_nonneg_left (ih _ (hh y)) ((hp _).1 y)

/-- A reserved fallback has its own error budget. Primary rejection is
tested only against the true model, regardless of the number of answers. -/
theorem phased_issuance_correct (hK : 1 ≤ K) (pos : ∀ q ∈ P.models, Positive q)
    {δ : ℝ} (hd : 0 < δ) (fallback : History A K → Prop)
    (primary : Realizes e.rule (fun h => ¬fallback h →
      rejects P (δ/2) h (e.out h).1))
    (recovery : ∀ q ∈ P.models, mean e.rule q
      (fun h => eventValue (fallback h ∧ ¬P.good q (e.out h).1)) ≤ δ/2) :
    Correct e δ := by
  intro q hq
  have hs := (pos q hq).1
  have ht := stopped_joint hK hs e.rule
  have hhalf : 0 < δ/2 := by positivity
  have step (h) (hr : ¬fallback h → rejects P (δ/2) h (e.out h).1) :
      eventValue (¬P.good q (e.out h).1) ≤ δ/2 * joint q h +
        eventValue (fallback h ∧ ¬P.good q (e.out h).1) := by
    have hn : 0 ≤ δ/2 * joint q h :=
      mul_nonneg hhalf.le (prod_nonneg fun a _ => capital_nn hK hs a h)
    by_cases hb : P.good q (e.out h).1
    · simpa [eventValue, hb] using hn
    by_cases hf : fallback h
    · simpa [eventValue, hf, hb] using hn
    have hv := (div_le_iff₀ hhalf).mp ((a2_cross_mul_iff_ratio_on_pos hhalf
      (jointLikelihood_pos (q := q) (h := h) fun a y _ => (pos q hq).2 a y)).mp
      (hr hf q ⟨hq,hb⟩))
    simpa [eventValue, hf, hb, mul_comm] using hv
  refine (mean_on_leaves hs primary step).trans ?_
  rw [mean_add, mean_mul]
  linarith [mul_le_mul_of_nonneg_left ht hhalf.le, recovery q hq]

theorem prefix_survives_stopping (hp : ∀ a, Simplex (p a)) (d : Rule A K)
    (G : History A K → Prop) :
    prob p d.sel d.horizon (EveryPrefix G) ≤
      mean d p (fun h => eventValue (EveryPrefix G h)) := by
  let f := fun h => eventValue (EveryPrefix G h)
  have aux (n h) : treeMean p d.sel f n h ≤ f h := by
    induction n generalizing h with
    | zero => exact le_rfl
    | succ n ih =>
      rw [treeMean]
      refine le_trans (sum_le_sum fun y _ => mul_le_mul_of_nonneg_left
        ((ih ((d.sel h,y)::h)).trans (show f ((d.sel h,y)::h) ≤ f h by
          unfold f eventValue; rw [EveryPrefix]; split_ifs <;> grind)) ((hp _).1 y)) ?_
      rw [← sum_mul, (hp _).2, one_mul]
  suffices ∀ n h, treeMean p d.sel f n h ≤ evalTree d p f n h from this _ _
  intro n
  induction n with
  | zero => intros; exact le_rfl
  | succ n ih =>
    intro h
    rw [evalTree]
    split
    · exact aux _ _
    rw [treeMean]
    exact sum_le_sum fun y _ => mul_le_mul_of_nonneg_left (ih _) ((hp _).1 y)

theorem common_confidence (hK : 1 ≤ K) (hp : ∀ a, Simplex (p a)) (d : Rule A K)
    {α : ℝ} (ha : 0 < α) :
    1 - α ≤ mean d p (fun h => eventValue (EveryPrefix (fun g => InRegion α g p) h)) := by
  have h := p2_simultaneous_posthoc_proposals_no_delta_split hp d.sel d.horizon
    (p1_common_confidence hK hp d.sel d.horizon ha)
    (fun g (_ : Unit) q => InRegion α g q) (fun _ _ _ h => h)
  exact (show 1 - α ≤ prob p d.sel d.horizon (EveryPrefix fun g => InRegion α g p) by
    simpa using h).trans (prefix_survives_stopping hp d _)

def empiricalRate (h : History A K) (q : Kernel A K) (a : Fin A) :=
  kl (empirical (samplesOf a h)) (q a)

theorem kl_nn {p q : Fin K → ℝ} (hp : Simplex p) (hs : Simplex q)
    (hq : ∀ y, 0 < q y) : 0 ≤ kl p q := by
  have hh := pinsker_l1_le_sqrt_two_kl hp hs (fun y _ => hq y)
  by_contra! h
  rw [Real.sqrt_eq_zero_of_nonpos (by linarith)] at hh
  have eq (y : Fin K) : p y = q y := by
    apply sub_eq_zero.mp
    exact abs_nonpos_iff.mp ((single_le_sum (s := univ)
      (f := fun z => |p z - q z|) (fun _ _ => abs_nonneg _) (mem_univ y)).trans hh)
  simp [kl, eq, div_self (hq _).ne'] at h

theorem empirical_nn {xs : List (Fin K)} {q : Fin K → ℝ}
    (hs : Simplex q) (hq : ∀ y, 0 < q y) : 0 ≤ kl (empirical xs) q := by
  by_cases hn : 0 < xs.length
  · exact kl_nn (empirical_simplex hn) hs hq
  have hz : xs = [] := List.length_eq_zero_iff.mp (by omega)
  simp [hz, kl, empirical]

theorem laplace_factor (hK : 1 ≤ K) {xs : List (Fin K)} {q : Fin K → ℝ}
    (hq : ∀ y, 0 < q y) :
    kl (empirical xs) q * xs.length ≤ Real.log (laplaceMixSeq K xs / likelihood q xs) +
      Real.log ((xs.length + K - 1).choose (K-1) : ℝ) := by
  have ho : Observed xs q := fun y _ => hq y
  have hl := likelihood_pos ho
  have hQ := laplace_pos hK xs
  have he : 0 < empiricalLikelihood xs := by
    apply likelihood_pos
    intro y hy
    have hc : 0 < xs.count y := List.count_pos_iff.mpr hy
    have hn := hc.trans_le (List.count_le_length (a := y) (l := xs))
    unfold empirical
    positivity
  have hm := (p1_ml_over_laplace_le_choose hK xs).1
  have hr := Real.log_le_log (div_pos he hQ) hm
  rw [mul_comm, sample_kl_identity ho, Real.log_div he.ne' hl.ne',
    Real.log_div hQ.ne' hl.ne']
  rw [Real.log_div he.ne' hQ.ne'] at hr
  linarith

theorem laplace_batch_rejects (hK : 1 ≤ K) (hq : Positive q) {δ : ℝ} (hd : 0 < δ)
    (h : History A K) (N : ℕ) (hn : ∀ a, (samplesOf a h).length ≤ N)
    (hinfo : risk δ + (A : ℝ) * ((K-1 : ℕ) : ℝ) * Real.log (N+1 : ℝ) ≤
      info (empiricalRate h q) h) : 1/δ ≤ joint q h := by
  have hc (a) : 0 < capital q a h := div_pos (laplace_pos hK _)
    (likelihood_pos (fun y _ => hq.2 a y))
  have hj : 0 < joint q h := prod_pos fun a _ => hc a
  apply (Real.log_le_log_iff (by positivity) hj).mp
  rw [joint, Real.log_prod (fun a _ => (hc a).ne')]
  have hs := sum_le_sum (s := univ) fun a _ =>
    laplace_factor hK (xs := samplesOf a h) (hq.2 a)
  rw [sum_add_distrib] at hs
  have hh := hinfo.trans hs
  have hr := p1_cross_arm_laplace_log_regret hK (fun a => (samplesOf a h).length) N hn
  unfold risk at hh
  unfold capital
  linarith

theorem factorial_capital (hK : 1 ≤ K) (a : Fin A) (h : History A K) (p : Kernel A K) :
    capital p a h =
      (countFactorials (samplesOf a h) : ℝ) * (K-1).factorial /
        (((samplesOf a h).length + K - 1).factorial : ℝ) / likelihood (p a) (samplesOf a h) := by
  rw [capital, p1_laplace_exact_factorial_identity hK]

/-! ## Pilot design. Rates use samples per unit of spending. -/

structure Design (P : Problem A K U R) where
  cell : R × Ideal U
  x : Fin A → ℝ
  feasible : Feasible P cell.2 x
  unit : budget P x = 1

def dominates (P : Problem A K U R) (b a : Fin A) :=
  (P.pre b).val ⊂ (P.pre a).val ∧
    ∀ p ∈ P.models, ∀ q ∈ P.models,
      klRates p q a / P.cost a ≤ klRates p q b / P.cost b

/-- Move all spending on a dominated column to its cheaper-information substitute. -/
def redirect (P : Problem A K U R) (x : Fin A → ℝ) (a b i : Fin A) :=
  (if a = i then 0 else x i) + if b = i then P.cost a * x a / P.cost b else 0

theorem redirect_sum (P : Problem A K U R) (x D : Fin A → ℝ) (a b : Fin A) :
    ∑ i, D i * redirect P x a b i =
      (∑ i, D i * x i) - D a * x a + D b * (P.cost a * x a / P.cost b) := by
  have he (i) : D i * redirect P x a b i = D i * x i -
      (if a = i then D a * x a else 0) +
      (if b = i then D b * (P.cost a * x a / P.cost b) else 0) := by
    unfold redirect
    split_ifs <;> subst_vars <;> ring
  simp [he, sum_add_distrib, sum_sub_distrib]

def improves (P : Problem A K U R) (b a : Fin A) :=
  (P.pre b).val ⊆ (P.pre a).val ∧
    ∀ p ∈ P.models, ∀ q ∈ P.models,
      klRates p q a / P.cost a ≤ klRates p q b / P.cost b

theorem redirect_improves (w : Design P) {a b : Fin A} (hd : improves P b a) (hba : b ≠ a) :
    Feasible P w.cell.2 (redirect P w.x a b) ∧
    budget P (redirect P w.x a b) = 1 ∧ redirect P w.x a b a = 0 ∧
    ∀ p ∈ P.models, ∀ q ∈ P.models, (∑ i, klRates p q i * w.x i) ≤
      ∑ i, klRates p q i * redirect P w.x a b i := by
  have hn := div_nonneg (mul_nonneg (P.pos a).le (w.feasible.1 a)) (P.pos b).le
  refine ⟨⟨fun i => ?_, fun i hi => ?_⟩, ?_, by simp [redirect, hba], ?_⟩
  · unfold redirect
    exact add_nonneg (by split; exact le_rfl; exact w.feasible.1 _)
      (by split; exact hn; exact le_rfl)
  · by_cases hx : 0 < w.x i
    · exact w.feasible.2 i hx
    have hz := le_antisymm (le_of_not_gt hx) (w.feasible.1 i)
    by_cases he : b = i
    · subst i
      have ha : 0 < w.x a := by
        by_contra! h
        simp [redirect, le_antisymm h (w.feasible.1 a), hz] at hi
      exact hd.1.trans (w.feasible.2 a ha)
    simp [redirect, he, hz] at hi
  · unfold budget
    rw [redirect_sum, mul_div_cancel₀ _ (P.pos b).ne', sub_add_cancel]
    exact w.unit
  intro p hp q hq
  rw [redirect_sum]
  have hx := (div_le_div_iff₀ (P.pos a) (P.pos b)).mp (hd.2 p hp q hq)
  have hb := P.pos b
  rw [← mul_div_assoc, add_comm, ← sub_le_iff_le_add, le_div_iff₀ hb]
  nlinarith [mul_le_mul_of_nonneg_right hx (w.feasible.1 a)]

theorem dominated_elimination (w : Design P) {a b : Fin A} (hd : dominates P b a) :
    Feasible P w.cell.2 (redirect P w.x a b) ∧
    budget P (redirect P w.x a b) = 1 ∧ redirect P w.x a b a = 0 ∧
    ∀ p ∈ P.models, ∀ q ∈ P.models, (∑ i, klRates p q i * w.x i) ≤
      ∑ i, klRates p q i * redirect P w.x a b i :=
  redirect_improves w ⟨hd.1.1,hd.2⟩ (by rintro rfl; exact hd.1.2 (Set.Subset.refl _))

/-- Break ties only between mutually substitutable columns. -/
def preferred (P : Problem A K U R) (b a : Fin A) :=
  improves P b a ∧ (¬improves P a b ∨ b < a)

def Undominated (P : Problem A K U R) (a : Fin A) := ¬∃ b, preferred P b a

theorem improves_trans {a b c : Fin A} (h : improves P c b) (k : improves P b a) :
    improves P c a :=
  ⟨h.1.trans k.1, fun p hp q hq => (k.2 p hp q hq).trans (h.2 p hp q hq)⟩

theorem preferred_trans {a b c : Fin A} (h : preferred P c b) (k : preferred P b a) :
    preferred P c a := by
  refine ⟨improves_trans h.1 k.1, or_iff_not_imp_left.mpr fun hn => ?_⟩
  have ha := not_not.mp hn
  exact lt_trans (h.2.resolve_left (not_not.mpr (improves_trans k.1 ha)))
    (k.2.resolve_left (not_not.mpr (improves_trans ha h.1)))

theorem preferred_ne {a b : Fin A} (h : preferred P b a) : b ≠ a := by
  rintro rfl
  exact (h.2.resolve_left (not_not.mpr h.1)).false

theorem undominated_substitute {a : Fin A} (ha : ¬Undominated P a) :
    ∃ b, preferred P b a ∧ Undominated P b := by
  let pred := fun i => univ.filter (fun j => preferred P j i)
  obtain ⟨b,hb⟩ := not_not.mp ha
  obtain ⟨c,hc,hm⟩ := exists_min_image (pred a) (fun i => (pred i).card)
    ⟨b,mem_filter.mpr ⟨mem_univ _,hb⟩⟩
  have hca := (mem_filter.mp hc).2
  refine ⟨c,hca,?_⟩
  rintro ⟨i,hi⟩
  have hs : pred i ⊂ pred c := by
    refine ⟨fun j hj => mem_filter.mpr ⟨mem_univ _,preferred_trans (mem_filter.mp hj).2 hi⟩,?_⟩
    intro sub
    exact preferred_ne (mem_filter.mp (sub (mem_filter.mpr ⟨mem_univ i,hi⟩))).2 rfl
  exact (card_lt_card hs).not_ge (hm i (mem_filter.mpr ⟨mem_univ _,preferred_trans hi hca⟩))

/-- Reduction never reintroduces an already eliminated column, since every
transfer goes directly to a minimal element. It preserves the very same ideal. -/
theorem eliminate_dominated_arms (w : Design P) :
    ∃ v : Design P, v.cell = w.cell ∧ (∀ a, 0 < v.x a → Undominated P a) ∧
      ∀ p ∈ P.models, ∀ q ∈ P.models, (∑ i, klRates p q i * w.x i) ≤
        ∑ i, klRates p q i * v.x i := by
  suffices ∀ s : Finset (Fin A), ∃ v : Design P, v.cell = w.cell ∧
      (∀ a ∈ s, 0 < v.x a → Undominated P a) ∧
      ∀ p ∈ P.models, ∀ q ∈ P.models, (∑ i, klRates p q i * w.x i) ≤
        ∑ i, klRates p q i * v.x i by
    obtain ⟨v,hv,hs,he⟩ := this univ
    exact ⟨v,hv,fun a => hs a (mem_univ _),he⟩
  intro s
  induction s using Finset.induction_on with
  | empty => exact ⟨w,rfl,by simp,fun _ _ _ _ => le_rfl⟩
  | @insert a s _ ih =>
    obtain ⟨v,hv,hs,he⟩ := ih
    by_cases ha : Undominated P a
    · refine ⟨v,hv,fun i hi hx => ?_,he⟩
      rcases mem_insert.mp hi with rfl|hi
      · exact ha
      exact hs i hi hx
    obtain ⟨b,hb,hu⟩ := undominated_substitute ha
    obtain ⟨hf,ht,hz,hr⟩ := redirect_improves v hb.1 (preferred_ne hb)
    refine ⟨⟨v.cell,redirect P v.x a b,hf,ht⟩,hv,fun i hi hx => ?_,
      fun p hp q hq => (he p hp q hq).trans (hr p hp q hq)⟩
    change 0 < redirect P v.x a b i at hx
    by_cases hbi : b = i
    · exact hbi ▸ hu
    rcases mem_insert.mp hi with hia|hi
    · subst i; exact (hx.ne hz.symm).elim
    by_cases hai : a = i
    · subst i; exact (hx.ne hz.symm).elim
    exact hs i hi (by simpa [redirect, hbi, hai] using hx)

def root (H : ℝ) := Real.sqrt (Real.sqrt H)
def pilotSize (H : ℝ) := ⌈Real.sqrt H⌉₊
def target (H : ℝ) := H + root H ^ 3
def tailRisk (H : ℝ) := Real.exp (-root H)
def cap (H : ℝ) := ⌊H^2⌋₊
def envelope (P : Problem A K U R) (w : Design P) (z : Kernel A K) (v : ℝ) :=
  ∀ q ∈ Alt P w.cell.1, v ≤ ∑ a, klRates z q a * w.x a

/-- A predictive band covers the true kernel and every empirical kernel
compatible with the same joint confidence event after the frozen allocation. -/
def Tube (α : ℝ) (h : History A K) (z : Kernel A K) :=
  InRegion α h z ∨ ∃ t p, InRegion α h p ∧ InRegion α t p ∧
    (∀ a, (samplesOf a h).length ≤ (samplesOf a t).length) ∧
    z = fun a => empirical (samplesOf a t)

structure Pilot (P : Problem A K U R) where
  pool : Set (Design P)
  low : History A K → Design P → ℝ
  high : History A K → Design P → ℝ
  choose : History A K → Design P

section Phases
variable [Fintype U]

def quote (H : ℝ) (w : Design P) (v : ℝ) := fee P w.cell.2 + H / v

def viable (H : ℝ) (c : Pilot P) (w : Design P) :=
  w ∈ c.pool ∧ 0 < c.high [] w ∧ ∀ v ∈ c.pool, 0 < c.low [] v →
    quote H w (c.high [] w) ≤ quote H v (c.low [] v)

def support (H : ℝ) (c : Pilot P) (a : Fin A) :=
  (¬∃ b, dominates P b a) ∧ ∃ w, viable H c w ∧ 0 < w.x a

def Calibrated (H width : ℝ) (c : Pilot P) (h : History A K) :=
  (∀ w ∈ c.pool, c.high h w - c.low h w ≤ width ∧
    (∀ z, Tube (tailRisk H) h z → envelope P w z (c.low h w)) ∧
    ∀ z, Tube (tailRisk H) h z → ∀ r, envelope P w z r → r ≤ c.high h w) ∧
  ((∃ w ∈ c.pool, 0 < c.low h w) →
    c.choose h ∈ c.pool ∧ 0 < c.low h (c.choose h) ∧
    ∀ w ∈ c.pool, 0 < c.low h w →
      quote H (c.choose h) (c.low h (c.choose h)) ≤ quote H w (c.low h w))

def frozenCount (H : ℝ) (c : Pilot P) (h : History A K) (a : Fin A) :=
  ⌈target H / c.low h (c.choose h) * (c.choose h).x a⌉₊

def setupAll (P : Problem A K U R) := ∑ u, P.price u
def unitAll (P : Problem A K U R) := ∑ a, P.cost a

theorem fee_bound (P : Problem A K U R) (S : Ideal U) : fee P S ≤ setupAll P :=
  sum_le_sum fun u _ => by split <;> first | exact le_rfl | exact P.nonneg _

omit [Fintype U] in
theorem unit_nn (P : Problem A K U R) : 0 ≤ unitAll P :=
  sum_nonneg fun a _ => (P.pos a).le

theorem setup_nn (P : Problem A K U R) : 0 ≤ setupAll P := sum_nonneg fun u _ => P.nonneg u

/-- A successful plan issues its certificate at the checkpoint. Otherwise
the bounded recovery procedure may continue to the overall cap. -/
def Phased (P : Problem A K U R) (δ : ℝ) (c : Pilot P) (h : History A K) :=
  let H := risk δ
  (∀ a, (samplesOf a h).length ≤ cap H) ∧
    ∃ i ≤ h.length, ∃ j ≤ i,
      let pilot := h.drop i
      let check := h.drop j
      (∀ a, (samplesOf a pilot).length = if support H c a then pilotSize H else 0) ∧
      ((0 < c.low pilot (c.choose pilot) ∧
        ∀ a, (samplesOf a pilot).length + frozenCount H c pilot a ≤ cap H) →
        (∀ a, (samplesOf a check).length =
          (samplesOf a pilot).length + frozenCount H c pilot a) ∧
        (rejects P (δ/2) check (c.choose pilot).cell.1 → j = 0))

end Phases

/-! Normalization is done before taking limits. Here `root H` is the fourth
root, so the reserve is exactly the three-quarter power. -/

theorem root_pos {H : ℝ} (hh : 0 < H) : 0 < root H :=
  Real.sqrt_pos.mpr (Real.sqrt_pos.mpr hh)

theorem root_four {H : ℝ} (hh : 0 < H) : root H ^ 4 = H := by
  rw [show 4 = 2*2 from rfl, pow_mul, root, Real.sq_sqrt (Real.sqrt_nonneg _),
    Real.sq_sqrt hh.le]

theorem root_top : Tendsto root atTop atTop :=
  Real.tendsto_sqrt_atTop.comp Real.tendsto_sqrt_atTop

theorem target_ratio {H : ℝ} (hh : 0 < H) : target H / H = 1 + (root H)⁻¹ := by
  rw [target, add_div, div_self hh.ne']
  congr 1
  have hr := root_pos hh
  field_simp
  nlinarith [root_four hh]

theorem tail_negligible : Tendsto (fun H => H * tailRisk H) atTop (𝓝 0) := by
  have hx := (Real.tendsto_pow_mul_exp_neg_atTop_nhds_zero 4).comp root_top
  refine hx.congr' ?_
  filter_upwards [eventually_gt_atTop (0 : ℝ)] with H hh
  simp only [Function.comp_apply, root_four hh, tailRisk]

theorem reserve_covers (A K : ℕ) :
    ∀ᶠ δ in 𝓝[>] (0 : ℝ), risk (δ/2) +
      (A : ℝ) * ((K-1 : ℕ) : ℝ) * Real.log ((cap (risk δ) : ℝ)+1) ≤ target (risk δ) := by
  let c := (A : ℝ) * ((K-1 : ℕ) : ℝ)
  have hc : 0 ≤ c := by unfold c; positivity
  filter_upwards [self_mem_nhdsWithin, risk_top.eventually_gt_atTop 2,
    (root_top.comp risk_top).eventually_ge_atTop (Real.log 2 + 6*c)] with δ hδ hh hr
  have hd : 0 < δ := hδ
  let H := risk δ
  have ht : 2 < H := hh
  have hp : 0 < H := by linarith
  have h1 : 1 ≤ Real.sqrt H := by
    nlinarith [Real.sq_sqrt hp.le, Real.sqrt_nonneg H]
  have hc' : (cap H : ℝ) + 1 ≤ H^3 := by
    have h2 : (cap H : ℝ) ≤ H^2 := Nat.floor_le (sq_nonneg _)
    nlinarith [mul_nonneg (sub_nonneg.mpr ht.le) (sq_nonneg H)]
  have hl : Real.log ((cap H : ℝ) + 1) ≤ 6 * Real.sqrt H := by
    exact (Real.log_le_log (by positivity) hc').trans (by
      rw [Real.log_pow]; norm_num; linarith [log_clip hp])
  have hk : Real.log 2 + c * Real.log ((cap H : ℝ) + 1) ≤ root H ^ 3 := by
    have hb : Real.log 2 + 6*c ≤ root H := hr
    have he : root H ^ 2 = Real.sqrt H := Real.sq_sqrt (Real.sqrt_nonneg _)
    have hn : 0 ≤ Real.log 2 := Real.log_nonneg (by norm_num)
    rw [pow_succ, he]
    nlinarith [mul_le_mul_of_nonneg_right hb (Real.sqrt_nonneg H),
      mul_le_mul_of_nonneg_left hl hc]
  have he : risk (δ/2) = H + Real.log 2 := by
    change Real.log (1/(δ/2)) = Real.log (1/δ) + Real.log 2
    rw [← Real.log_mul (by positivity) (by norm_num)]
    congr 1
    field_simp
  rw [he]
  change H + Real.log 2 + c * Real.log ((cap H : ℝ) + 1) ≤ H + root H ^ 3
  linarith

section PilotCosts
variable [Fintype U]

def batchRatio (P : Problem A K U R) (H g width : ℝ) :=
  (1 + (root H)⁻¹) * (setupAll P / H + 1 / (g - width))

def plannedRatio (P : Problem A K U R) (H g width : ℝ) :=
  setupAll P / H + unitAll P * ((Real.sqrt H)⁻¹ + 2 / H) + batchRatio P H g width

def fallbackRatio (P : Problem A K U R) (H : ℝ) :=
  setupAll P / H + unitAll P * H

theorem planned_limit (P : Problem A K U R) {g : ℝ} (hg : 0 < g)
    {w : ℝ → ℝ} (hw : Tendsto w (𝓝[>] 0) (𝓝 0)) :
    Tendsto (fun δ => plannedRatio P (risk δ) g (w δ)) (𝓝[>] 0) (𝓝 (1/g)) := by
  have hi := tendsto_inv_atTop_zero.comp risk_top
  have hs := tendsto_inv_atTop_zero.comp (Real.tendsto_sqrt_atTop.comp risk_top)
  have hr := tendsto_inv_atTop_zero.comp (root_top.comp risk_top)
  have hb := (tendsto_const_nhds (x := setupAll P)).mul hi
  have hc := (tendsto_const_nhds (x := unitAll P)).mul
    (hs.add ((tendsto_const_nhds (x := (2 : ℝ))).mul hi))
  have hd := (tendsto_const_nhds (x := (1 : ℝ))).div
    ((tendsto_const_nhds (x := g)).sub hw) (by simpa using hg.ne')
  have hm := ((tendsto_const_nhds (x := (1 : ℝ))).add hr).mul (hb.add hd)
  simpa [Function.comp_def, plannedRatio, batchRatio, div_eq_mul_inv] using (hb.add hc).add hm

theorem fallback_limit (P : Problem A K U R) :
    Tendsto (fun δ => fallbackRatio P (risk δ) * tailRisk (risk δ)) (𝓝[>] 0) (𝓝 0) := by
  have ht : Tendsto (fun δ => tailRisk (risk δ)) (𝓝[>] 0) (𝓝 0) :=
    Real.tendsto_exp_neg_atTop_nhds_zero.comp (root_top.comp risk_top)
  have h1 := ((tendsto_const_nhds (x := setupAll P)).mul
    (tendsto_inv_atTop_zero.comp risk_top)).mul ht
  have h2 := (tendsto_const_nhds (x := unitAll P)).mul (tail_negligible.comp risk_top)
  simpa [Function.comp_def, fallbackRatio, add_mul, mul_assoc, div_eq_mul_inv] using h1.add h2

theorem batch_price {H g w : ℝ} (hh : 0 < H) (hw : w < g) {c : Pilot P}
    {h : History A K} (cal : Calibrated H w c h) (hi : InRegion (tailRisk H) h p)
    {opt : Design P} (ho : opt ∈ c.pool) (he : envelope P opt p g) :
    c.choose h ∈ c.pool ∧ 0 < c.low h (c.choose h) ∧
      target H / c.low h (c.choose h) ≤ H * batchRatio P H g w := by
  have hb := cal.1 opt ho
  have hl := hb.2.2 p (.inl hi) _ he
  have ho' : g - w ≤ c.low h opt := by linarith [hb.1]
  have hp := sub_pos.mpr hw
  have h0 := hp.trans_le ho'
  obtain ⟨hm,hpos,hmin⟩ := cal.2 ⟨opt,ho,h0⟩
  refine ⟨hm,hpos,?_⟩
  have hr := root_pos hh
  have hc : H / c.low h (c.choose h) ≤ setupAll P + H / (g-w) := calc
    _ ≤ quote H (c.choose h) (c.low h (c.choose h)) :=
      le_add_of_nonneg_left (fee_nn _ _)
    _ ≤ quote H opt (c.low h opt) := hmin opt ho h0
    _ ≤ _ := add_le_add (fee_bound _ _) (div_le_div_of_nonneg_left hh.le hp ho')
  calc
    _ = (1 + (root H)⁻¹) * (H / c.low h (c.choose h)) := by
      rw [← target_ratio hh]; field_simp
    _ ≤ (1 + (root H)⁻¹) * (setupAll P + H / (g-w)) :=
      mul_le_mul_of_nonneg_left hc (by positivity)
    _ = _ := by unfold batchRatio; field_simp

end PilotCosts

section FrozenBatch
variable [Fintype U]

def plannedCounts (H : ℝ) (c : Pilot P) (h : History A K) (a : Fin A) :=
  (samplesOf a h).length + frozenCount H c h a

def PilotSamples (H : ℝ) (c : Pilot P) (h : History A K) :=
  ∀ a, (samplesOf a h).length = if support H c a then pilotSize H else 0

theorem count_price {H g w : ℝ} (hh : 0 < H) {c : Pilot P} {h : History A K}
    (hs : PilotSamples H c h) (h0 : 0 < c.low h (c.choose h))
    (hb : target H / c.low h (c.choose h) ≤ H * batchRatio P H g w) :
    setupAll P + budget P (fun a => plannedCounts H c h a) ≤ H * plannedRatio P H g w := by
  let t := target H / c.low h (c.choose h)
  have ht : 0 ≤ t := div_nonneg (add_nonneg hh.le (pow_nonneg (root_pos hh).le _)) h0.le
  have step (a : Fin A) :
      P.cost a * (plannedCounts H c h a : ℝ) ≤
        P.cost a * (Real.sqrt H + 2) + t * (P.cost a * (c.choose h).x a) := by
    have hm : ((samplesOf a h).length : ℝ) ≤ Real.sqrt H + 1 := by
      rw [hs a]
      split
      · exact (Nat.ceil_lt_add_one (Real.sqrt_nonneg H)).le
      simp; positivity
    have hc : (frozenCount H c h a : ℝ) ≤ t * (c.choose h).x a + 1 :=
      (Nat.ceil_lt_add_one (mul_nonneg ht ((c.choose h).feasible.1 a))).le
    rw [plannedCounts, Nat.cast_add, mul_left_comm t, ← mul_add]
    exact mul_le_mul_of_nonneg_left (by linarith) (P.pos a).le
  have hsum := sum_le_sum (s := univ) fun a _ => step a
  rw [sum_add_distrib, ← sum_mul, ← mul_sum] at hsum
  change budget P (fun a => plannedCounts H c h a) ≤
    unitAll P * (Real.sqrt H + 2) + t * budget P (c.choose h).x at hsum
  rw [(c.choose h).unit, mul_one] at hsum
  have hr := Real.sqrt_pos.mpr hh
  have hsq : H * (Real.sqrt H)⁻¹ = Real.sqrt H := by
    field_simp
    nlinarith [Real.sq_sqrt hh.le]
  have he : H * plannedRatio P H g w =
      setupAll P + unitAll P * (Real.sqrt H + 2) + H * batchRatio P H g w := by
    unfold plannedRatio
    rw [mul_add, mul_add, mul_div_cancel₀ _ hh.ne', mul_left_comm H (unitAll P),
      mul_add H, hsq, mul_div_cancel₀ _ hh.ne']
  rw [he]
  change t ≤ _ at hb
  linarith

omit [Fintype U] in
theorem frozen_rejection (hK : 1 ≤ K) (pos : ∀ q ∈ P.models, Positive q)
    {δ : ℝ} (hd : 0 < δ) (hh : 0 < risk δ) {c : Pilot P} {pilot check : History A K}
    (h0 : 0 < c.low pilot (c.choose pilot))
    (hn : ∀ a, (samplesOf a check).length = plannedCounts (risk δ) c pilot a)
    (hc : ∀ a, (samplesOf a check).length ≤ cap (risk δ))
    (he : envelope P (c.choose pilot) (fun a => empirical (samplesOf a check))
      (c.low pilot (c.choose pilot)))
    (hr : risk (δ/2) + (A : ℝ) * ((K-1 : ℕ) : ℝ) *
      Real.log ((cap (risk δ) : ℝ)+1) ≤ target (risk δ)) :
    rejects P (δ/2) check (c.choose pilot).cell.1 := by
  intro q hq
  have hq' := pos q hq.1
  apply (a2_cross_mul_iff_ratio_on_pos (by positivity)
    (jointLikelihood_pos (q := q) (h := check) fun a y _ => hq'.2 a y)).mpr
  apply laplace_batch_rejects hK hq' (by positivity) check _ hc
  let t := target (risk δ) / c.low pilot (c.choose pilot)
  have ht : 0 ≤ t := div_nonneg (add_nonneg hh.le (pow_nonneg (root_pos hh).le _)) h0.le
  refine hr.trans ?_
  calc
    _ = t * c.low pilot (c.choose pilot) := (div_mul_cancel₀ _ h0.ne').symm
    _ ≤ t * ∑ a, empiricalRate check q a * (c.choose pilot).x a :=
      mul_le_mul_of_nonneg_left (he q hq) ht
    _ ≤ _ := by
      rw [mul_sum]
      refine sum_le_sum fun a _ => ?_
      rw [mul_left_comm t]
      refine mul_le_mul_of_nonneg_left ?_ (empirical_nn (hq'.1 a) (hq'.2 a))
      rw [visits, hn, plannedCounts, Nat.cast_add]
      exact (Nat.le_ceil _).trans (le_add_of_nonneg_left (Nat.cast_nonneg _))

theorem planned_fits {H g w : ℝ} (hh : 0 < H) (n : Fin A → ℕ)
    (hs : setupAll P + budget P (fun a => n a) ≤ H * plannedRatio P H g w)
    (margin : ∀ a, plannedRatio P H g w ≤ P.cost a * H) :
    ∀ a, n a ≤ cap H := by
  intro a
  apply Nat.le_floor
  apply le_of_mul_le_mul_left _ (P.pos a)
  have hi := single_le_sum (s := univ) (f := fun a => P.cost a * (n a : ℝ))
    (fun a _ => mul_nonneg (P.pos a).le (Nat.cast_nonneg _)) (mem_univ a)
  exact hi.trans ((le_add_of_nonneg_left (setup_nn P)).trans
    (hs.trans ((mul_le_mul_of_nonneg_left (margin a) hh.le).trans_eq (by ring))))

end FrozenBatch

/-! A pilot band can be obtained by optimizing over the entire predictive
tube. We give a quantitative shrinking-width proof for these exact bands. -/

def bandRadius (A K : ℕ) (H : ℝ) :=
  2 * Real.sqrt ((Real.log A + 1 + 4 * ((K-1 : ℕ) : ℝ)) / root H)

theorem band_radius_zero (A K : ℕ) : Tendsto (bandRadius A K) atTop (𝓝 0) := by
  have h := (tendsto_const_nhds (x := Real.log A + 1 + 4 * ((K-1 : ℕ) : ℝ))).mul
    (tendsto_inv_atTop_zero.comp root_top)
  unfold bandRadius
  simpa [div_eq_mul_inv] using (tendsto_const_nhds (x := (2 : ℝ))).mul h.sqrt

theorem radius_at_pilot {H : ℝ} (hA : 0 < A) (hh : 1 ≤ root H)
    {n : ℕ} (hn : pilotSize H ≤ n) :
    2 * radius A K (tailRisk H) n ≤ bandRadius A K H := by
  have hr : 0 < root H := by linarith
  have ha : (1 : ℝ) ≤ A := by exact_mod_cast hA
  have hl := Real.log_nonneg ha
  have he : root H ^ 2 ≤ (n : ℝ) := by
    rw [root, Real.sq_sqrt (Real.sqrt_nonneg _)]
    exact (Nat.le_ceil _).trans (Nat.cast_le.mpr hn)
  have hn1 : (1 : ℝ) ≤ n := by nlinarith
  have hs : Real.log ((n : ℝ)+1) * root H ≤ 4 * n := by
    have ht := log_clip (show (0 : ℝ) < n+1 by positivity)
    nlinarith [Real.sq_sqrt (by positivity : 0 ≤ (n : ℝ)+1),
      sq_nonneg (Real.sqrt ((n : ℝ)+1) - root H), mul_le_mul_of_nonneg_right ht hr.le]
  have ht : Real.log (A / tailRisk H) = Real.log A + root H := by
    rw [tailRisk, Real.log_div (by positivity) (Real.exp_pos _).ne', Real.log_exp, sub_neg_eq_add]
  unfold bandRadius radius
  rw [max_eq_right hn1, ht]
  apply mul_le_mul_of_nonneg_left (Real.sqrt_le_sqrt _) (by norm_num)
  rw [div_le_div_iff₀ (by positivity) hr]
  have hk : 0 ≤ ((K-1 : ℕ) : ℝ) := by positivity
  have hn2 : root H ≤ (n : ℝ) := by nlinarith
  nlinarith [mul_le_mul_of_nonneg_left hs hk, mul_le_mul_of_nonneg_left hn2 hl,
    mul_nonneg hl (Nat.cast_nonneg n), mul_nonneg hk (Nat.cast_nonneg n)]

theorem l1_triangle (x y z : Fin K → ℝ) : l1 x z ≤ l1 x y + l1 y z := by
  unfold l1
  rw [← sum_add_distrib]
  exact sum_le_sum fun a _ => abs_sub_le _ _ _

theorem l1_swap (x y : Fin K → ℝ) : l1 x y = l1 y x :=
  sum_congr rfl fun _ _ => abs_sub_comm _ _

/-- A checkable sufficient condition for the coverage certificates. For
each alternative it suffices to exhibit one column whose two simultaneous
confidence balls are disjoint at every count from the target onwards. -/
theorem a2_diameter_certificate {c : Coverage P} {δ : ℝ} {answer : Kernel A K → R}
    (sep : ∀ q, ∀ v ∈ c.certificates q, ∀ z ∈ Alt P (answer q),
      ∃ a ∈ v, 0 < c.target a ∧ ∀ n ≥ c.target a, 4 * radius A K δ n < l1 (q a) (z a)) :
    Separating c δ answer := by
  intro q v hv h hq hc z hz hi
  obtain ⟨a,ha,ht,hd⟩ := sep q v hv z hz
  have hn := ht.trans_le (hc a ha)
  have hu := l1_triangle (q a) (empirical (samplesOf a h)) (z a)
  rw [l1_swap (empirical (samplesOf a h)) (z a)] at hu
  linarith [(hq a).2 hn,(hi a).2 hn,hd _ (hc a ha)]

theorem tube_radius {H : ℝ} (hh : 1 ≤ root H)
    {h : History A K} (hp : InRegion (tailRisk H) h p)
    {z : Kernel A K} (hz : Tube (tailRisk H) h z)
    (a : Fin A) (ha : pilotSize H ≤ (samplesOf a h).length) :
    l1 (p a) (z a) ≤ 3 * bandRadius A K H := by
  have hA : 0 < A := Nat.zero_le a.val |>.trans_lt a.isLt
  have hm : 0 < pilotSize H := by
    apply Nat.ceil_pos.mpr
    have hx : 0 < root H := by linarith
    exact Real.sqrt_pos.mp hx
  have hbound (t : History A K) (q : Kernel A K) (hq : InRegion (tailRisk H) t q)
      (ht : pilotSize H ≤ (samplesOf a t).length) :
      l1 (q a) (empirical (samplesOf a t)) ≤ bandRadius A K H :=
    ((hq a).2 (hm.trans_le ht)).trans (radius_at_pilot hA hh ht)
  have base (q) (hq : InRegion (tailRisk H) h q) : l1 (p a) (q a) ≤ 2 * bandRadius A K H := by
    have hx := l1_triangle (p a) (empirical (samplesOf a h)) (q a)
    rw [l1_swap (empirical (samplesOf a h)) (q a)] at hx
    linarith [hbound h p hp ha, hbound h q hq ha]
  rcases hz with hz|⟨t,q,hq,ht,hn,rfl⟩
  · have hb : 0 ≤ bandRadius A K H := by unfold bandRadius; positivity
    linarith [base z hz]
  exact (l1_triangle (p a) (q a) _).trans
    ((add_le_add (base q hq) (hbound t q ht (ha.trans (hn a)))).trans_eq (by ring))

theorem scalar_kl_slope {x y q μ : ℝ} (hμ : 0 < μ)
    (hx : μ ≤ x) (hx' : x ≤ 2) (hy : 0 < y) (hq : μ ≤ q) (hq' : q ≤ 2) :
    x * Real.log (x/q) - y * Real.log (y/q) ≤ (2/μ + 1) * |x - y| := by
  have hp := hμ.trans_le hx
  have ht := hμ.trans_le hq
  have bound (z v : ℝ) (hz : 0 < z) (hz' : z ≤ 2) (hv : μ ≤ v) :
      Real.log (z/v) ≤ 2/μ :=
    (Real.log_le_sub_one_of_pos (div_pos hz (hμ.trans_le hv))).trans
      ((sub_le_self _ zero_le_one).trans ((div_le_div_of_nonneg_right hz' (hμ.trans_le hv).le).trans
        (div_le_div_of_nonneg_left (by norm_num) hμ hv)))
  have hab : |Real.log (x/q)| ≤ 2/μ := by
    have h := bound q x ht hq' hx
    rw [show q/x = (x/q)⁻¹ by rw [inv_div], Real.log_inv] at h
    exact abs_le.mpr ⟨by linarith, bound x q hp hx' hq⟩
  have hl := Real.log_le_sub_one_of_pos (div_pos hp hy)
  rw [Real.log_div hp.ne' hy.ne'] at hl
  have he := mul_le_mul_of_nonneg_left hl hy.le
  rw [mul_sub y (x/y), mul_div_cancel₀ _ hy.ne'] at he
  have hlog : Real.log (x/q) - Real.log (y/q) = Real.log x - Real.log y := by
    rw [Real.log_div hp.ne' ht.ne', Real.log_div hy.ne' ht.ne']; ring
  have hprod := (le_abs_self (Real.log (x/q) * (x-y))).trans
    ((abs_mul _ _).le.trans (mul_le_mul_of_nonneg_right hab (abs_nonneg _)))
  rw [← hlog] at he
  linarith [le_abs_self (x-y)]

theorem tube_kl_difference {H μ : ℝ} (hh : 1 ≤ root H) (hμ : 0 < μ) (h1 : μ ≤ 1)
    (hr : 3 * bandRadius A K H ≤ μ) {h : History A K}
    (hp : InRegion (tailRisk H) h p) {z v : Kernel A K}
    (hz : Tube (tailRisk H) h z) (hv : Tube (tailRisk H) h v)
    (a : Fin A) (ha : pilotSize H ≤ (samplesOf a h).length)
    (hp0 : ∀ y, 2*μ ≤ p a y) (hq : Simplex (q a)) (hq0 : ∀ y, 2*μ ≤ q a y) :
    klRates z q a - klRates v q a ≤ (2/μ+1) * (6 * bandRadius A K H) := by
  have htz := tube_radius hh hp hz a ha
  have htv := tube_radius hh hp hv a ha
  have hb (x : Fin K → ℝ) (h : l1 (p a) x ≤ 3 * bandRadius A K H) (y) :
      μ ≤ x y ∧ x y ≤ 2 := by
    have ht := (single_le_sum (s := univ) (f := fun j => |p a j - x j|)
      (fun _ _ => abs_nonneg _) (mem_univ y)).trans (h.trans hr)
    have hs := (single_le_sum (s := univ) (f := p a) (fun j _ => (hp a).1.1 j)
      (mem_univ y)).trans_eq (hp a).1.2
    constructor <;> linarith [(abs_le.mp ht).1, (abs_le.mp ht).2, hp0 y]
  have hdist : l1 (z a) (v a) ≤ 6 * bandRadius A K H := by
    have ht := l1_triangle (z a) (p a) (v a)
    rw [l1_swap (z a) (p a)] at ht
    linarith
  refine le_trans ?_ (mul_le_mul_of_nonneg_left hdist (by positivity : 0 ≤ 2/μ+1))
  unfold klRates klDiv kl l1
  rw [← sum_sub_distrib, mul_sum]
  refine sum_le_sum fun y _ => scalar_kl_slope hμ (hb _ htz y).1 (hb _ htz y).2
    (hμ.trans_le (hb _ htv y).1) (by linarith [hq0 y]) ?_
  have hs := (single_le_sum (s := univ) (f := q a) (fun j _ => hq.1 j)
    (mem_univ y)).trans_eq hq.2
  linarith

section Optimality
variable [Fintype U]

def PilotCalibration (p : Kernel A K) (H w : ℝ) (c : Pilot P) :=
  ∀ h, PilotSamples H c h → InRegion (tailRisk H) h p → Calibrated H w c h

def bandWidth (A K : ℕ) (μ c H : ℝ) :=
  (2/μ+1) * (6 * bandRadius A K H) / c

theorem band_width_zero (A K : ℕ) (μ c : ℝ) :
    Tendsto (fun δ => bandWidth A K μ c (risk δ)) (𝓝[>] 0) (𝓝 0) := by
  have ht := (band_radius_zero A K).comp risk_top
  simpa [bandWidth, Function.comp_def] using
    ((tendsto_const_nhds (x := 2/μ+1)).mul ((tendsto_const_nhds (x := (6 : ℝ))).mul ht)).div_const c

/-- Exact envelopes and a minimizer specify the statistical computation without
assuming a width, separation, stopping probability, or cost estimate. -/
def ExactBands (H : ℝ) (c : Pilot P) (h : History A K) :=
  (∀ w ∈ c.pool, (∀ a, 0 < w.x a → support H c a) ∧
    IsGreatest {v | ∀ z, Tube (tailRisk H) h z → envelope P w z v} (c.low h w) ∧
    IsLUB {v | ∃ z, Tube (tailRisk H) h z ∧ envelope P w z v} (c.high h w)) ∧
  ((∃ w ∈ c.pool, 0 < c.low h w) →
    c.choose h ∈ c.pool ∧ 0 < c.low h (c.choose h) ∧
    ∀ w ∈ c.pool, 0 < c.low h w →
      quote H (c.choose h) (c.low h (c.choose h)) ≤ quote H w (c.low h w))

theorem exact_band_calibration {H μ b : ℝ} (hh : 1 ≤ root H) (hμ : 0 < μ) (h1 : μ ≤ 1)
    (hr : 3 * bandRadius A K H ≤ μ) (hb : 0 < b) (hc : ∀ a, b ≤ P.cost a)
    (hp0 : ∀ a y, 2*μ ≤ p a y)
    (pos : ∀ q ∈ P.models, ∀ a, Simplex (q a) ∧ ∀ y, 2*μ ≤ q a y)
    {c : Pilot P} {h : History A K} (hp : InRegion (tailRisk H) h p)
    (hs : PilotSamples H c h) (hx : ExactBands H c h) :
    Calibrated H (bandWidth A K μ b H) c h := by
  refine ⟨fun w hw => ?_, hx.2⟩
  obtain ⟨ha,hl,hu⟩ := hx.1 w hw
  refine ⟨?_, hl.1, fun z hz r he => hu.1 ⟨z,hz,he⟩⟩
  rw [sub_le_iff_le_add]
  apply hu.2
  rintro r ⟨z,hz,he⟩
  rw [add_comm, ← sub_le_iff_le_add]
  apply hl.2
  intro v hv q hq
  let B := bandWidth A K μ b H
  have hdiff (a) : klRates z q a * w.x a - klRates v q a * w.x a ≤ B * (P.cost a * w.x a) := by
    rcases (w.feasible.1 a).eq_or_lt with h|h
    · simp [← h]
    rw [← sub_mul, ← mul_assoc]
    refine mul_le_mul_of_nonneg_right ?_ h.le
    have hn := hs a
    rw [ite_eq_left (ha a h)] at hn
    have ht := tube_kl_difference hh hμ h1 hr hp hz hv a hn.ge (hp0 a)
      (pos q hq.1 a).1 (pos q hq.1 a).2
    have hb' : 0 ≤ B := by unfold B bandWidth bandRadius; positivity
    exact ht.trans ((div_mul_cancel₀ _ hb.ne').symm.le.trans
      (mul_le_mul_of_nonneg_left (hc a) hb'))
  have ht := sum_le_sum (s := univ) fun a _ => hdiff a
  rw [sum_sub_distrib, ← mul_sum, show (∑ a, P.cost a * w.x a) = 1 from w.unit, mul_one] at ht
  change r - B ≤ _
  linarith [he q hq]

theorem exact_band_consistency {μ b : ℝ} (hμ : 0 < μ) (h1 : μ ≤ 1)
    (hb : 0 < b) (hc : ∀ a, b ≤ P.cost a) (hm : p ∈ P.models)
    (pos : ∀ q ∈ P.models, ∀ a, Simplex (q a) ∧ ∀ y, 2*μ ≤ q a y)
    {c : ℝ → Pilot P}
    (hx : ∀ᶠ δ in 𝓝[>] (0 : ℝ), ∀ h, PilotSamples (risk δ) (c δ) h →
      InRegion (tailRisk (risk δ)) h p → ExactBands (risk δ) (c δ) h) :
    ∀ᶠ δ in 𝓝[>] (0 : ℝ),
      PilotCalibration p (risk δ) (bandWidth A K μ b (risk δ)) (c δ) := by
  have ht : Tendsto (fun δ => 3 * bandRadius A K (risk δ)) (𝓝[>] 0) (𝓝 0) := by
    simpa [Function.comp_def] using (tendsto_const_nhds (x := (3 : ℝ))).mul
      ((band_radius_zero A K).comp risk_top)
  filter_upwards [hx, (root_top.comp risk_top).eventually_ge_atTop 1, ht.eventually_lt_const hμ]
    with δ hbands hh hr
  exact fun h hs hp => exact_band_calibration hh hμ h1 hr.le hb hc
    (fun a => (pos p hm a).2) pos hp hs (hbands h hs hp)

theorem good_path_price (hK : 1 ≤ K) (pos : ∀ q ∈ P.models, Positive q)
    {δ g w : ℝ} (hd : 0 < δ) (hh : 0 < risk δ) (hw : w < g) {c : Pilot P}
    (cal : PilotCalibration p (risk δ) w c)
    {opt : Design P} (ho : opt ∈ c.pool) (he : envelope P opt p g)
    (margin : ∀ a, plannedRatio P (risk δ) g w ≤ P.cost a * risk δ)
    (hr : risk (δ/2) + (A : ℝ) * ((K-1 : ℕ) : ℝ) *
      Real.log ((cap (risk δ) : ℝ)+1) ≤ target (risk δ))
    {h : History A K} (run : Phased P δ c h)
    (good : EveryPrefix (fun t => InRegion (tailRisk (risk δ)) t p) h) :
    physical e h ≤ risk δ * plannedRatio P (risk δ) g w := by
  obtain ⟨_,i,hi,j,hj,hs,freeze⟩ := run
  have hall := (everyPrefix_iff _ _).mp good
  have hp := hall i hi
  have hc := cal (h.drop i) hs hp
  obtain ⟨hm,h0,hb⟩ := batch_price hh hw hc hp ho he
  have cost := count_price hh hs h0 hb
  have fit := planned_fits hh _ cost margin
  obtain ⟨counts, done⟩ := freeze ⟨h0, fit⟩
  have ht : Tube (tailRisk (risk δ)) (h.drop i)
      (fun a => empirical (samplesOf a (h.drop j))) :=
    .inr ⟨h.drop j,p,hp,hall j (hj.trans hi),fun a => by rw [counts]; omega,rfl⟩
  have rej := frozen_rejection hK pos hd hh h0 counts
    (fun a => (counts a).le.trans (fit a)) ((hc.1 _ hm).2.1 _ ht) hr
  have hz := done rej
  subst j
  rw [physical]
  refine (add_le_add (fee_bound _ _) ?_).trans cost
  exact le_of_eq (sum_congr rfl fun a _ => by
    have ha : (samplesOf a h).length = plannedCounts (risk δ) c (h.drop i) a := counts a
    rw [visits, ha])

theorem capped_price {H : ℝ} (hh : 0 < H) {h : History A K}
    (hc : ∀ a, (samplesOf a h).length ≤ cap H) :
    physical e h ≤ H * fallbackRatio P H := by
  have he : H * fallbackRatio P H = setupAll P + unitAll P * H^2 := by
    rw [fallbackRatio, mul_add, mul_div_cancel₀ _ hh.ne']; ring
  rw [he, physical]
  refine add_le_add (fee_bound _ _) ?_
  rw [unitAll, sum_mul]
  exact sum_le_sum fun a _ => mul_le_mul_of_nonneg_left
    ((Nat.cast_le.mpr (hc a)).trans (Nat.floor_le (sq_nonneg H))) (P.pos a).le

theorem expected_pilot_price (hK : 1 ≤ K) (hp : Positive p)
    (pos : ∀ q ∈ P.models, Positive q) {δ g w : ℝ} (hd : 0 < δ) (hh : 0 < risk δ)
    (hw : w < g) {c : Pilot P} (cal : PilotCalibration p (risk δ) w c)
    {opt : Design P} (ho : opt ∈ c.pool) (he : envelope P opt p g)
    (margin : ∀ a, plannedRatio P (risk δ) g w ≤ P.cost a * risk δ)
    (hr : risk (δ/2) + (A : ℝ) * ((K-1 : ℕ) : ℝ) *
      Real.log ((cap (risk δ) : ℝ)+1) ≤ target (risk δ))
    (run : Realizes e.rule (Phased P δ c)) :
    expected e p / risk δ ≤ plannedRatio P (risk δ) g w +
      fallbackRatio P (risk δ) * tailRisk (risk δ) := by
  let H := risk δ
  let L := H * plannedRatio P H g w
  let F := H * fallbackRatio P H
  let G := EveryPrefix (fun t => InRegion (tailRisk H) t p)
  have hL : 0 ≤ L := by
    have h1 := setup_nn P
    have h2 := unit_nn P
    have h3 := (sub_pos.mpr hw)
    have h4 : 0 < H := hh
    have h5 := root_pos h4
    unfold L plannedRatio batchRatio
    positivity
  have hF : 0 ≤ F := by
    have h1 := setup_nn P
    have h2 := unit_nn P
    have h3 : 0 < H := hh
    unfold F fallbackRatio
    positivity
  have hcov : 1 - tailRisk H ≤ mean e.rule p (fun h => eventValue (G h)) :=
    common_confidence hK hp.1 e.rule (Real.exp_pos _)
  have hpath (h) (hph : Phased P δ c h) :
      physical e h ≤ L + F * (1 - eventValue (G h)) := by
    by_cases hg : G h
    · simpa [eventValue, hg] using (show physical e h ≤ L from
        good_path_price hK pos hd hh hw cal ho he margin hr hph hg)
    simpa [eventValue, hg] using
      ((capped_price (e := e) hh hph.1).trans (le_add_of_nonneg_left hL))
  have ht := mean_on_leaves hp.1 run hpath
  rw [mean_add, mean_const _ hp.1, mean_mul, mean_sub, mean_const _ hp.1] at ht
  apply (div_le_iff₀ hh).mpr
  refine (ht.trans (add_le_add_right (mul_le_mul_of_nonneg_left
    (show 1 - mean e.rule p (fun h => eventValue (G h)) ≤ tailRisk H by linarith) hF) _)).trans_eq ?_
  unfold L F H
  ring

/-- Calibration is a statement about the width and validity of statistical
bands. No bound on the stopping time, other than the recovery cap, or on
expected cost is included in the hypotheses. -/
theorem a3_first_order_asymptotic_upper (E : ℝ → Experiment P) (hK : 1 ≤ K)
    (hp : Positive p) (pos : ∀ q ∈ P.models, Positive q) {g : ℝ} (hg : 0 < g)
    {w : ℝ → ℝ} (hw : Tendsto w (𝓝[>] 0) (𝓝 0)) {c : ℝ → Pilot P}
    (cal : ∀ᶠ δ in 𝓝[>] (0 : ℝ), PilotCalibration p (risk δ) (w δ) (c δ))
    (opt : ∀ᶠ δ in 𝓝[>] (0 : ℝ), ∃ z ∈ (c δ).pool, envelope P z p g)
    (run : ∀ᶠ δ in 𝓝[>] (0 : ℝ), Realizes (E δ).rule (Phased P δ (c δ)))
    {ε : ℝ} (he : 0 < ε) :
    ∀ᶠ δ in 𝓝[>] (0 : ℝ), expected (E δ) p / risk δ ≤ 1/g + ε := by
  have ht := planned_limit P hg hw
  have hb := ht.add (fallback_limit P)
  rw [add_zero] at hb
  have fits : ∀ᶠ δ in 𝓝[>] (0 : ℝ), ∀ a, plannedRatio P (risk δ) g (w δ) ≤ P.cost a * risk δ := by
    refine eventually_all.mpr fun a => ?_
    filter_upwards [ht.eventually_lt_const (lt_add_one (1/g)),
      risk_top.eventually_ge_atTop ((1/g + 1) / P.cost a)] with δ hδ h
    exact hδ.le.trans (((div_le_iff₀ (P.pos a)).mp h).trans_eq (mul_comm _ _))
  filter_upwards [self_mem_nhdsWithin, risk_top.eventually_gt_atTop 0, cal, opt, run, fits,
    reserve_covers A K, hw.eventually_lt_const hg, hb.eventually_lt_const (lt_add_of_pos_right _ he)]
    with δ hd hh hc ho hr hm hs hwidth hbound
  obtain ⟨z,hz,he⟩ := ho
  exact (expected_pilot_price hK hp pos hd hh hwidth hc hz he hm hs hr).trans hbound.le

theorem a3_first_order_asymptotic_exact_limit [Fintype R] (E : ℝ → Experiment P) (hK : 1 ≤ K)
    (hp : Positive p) (hm : p ∈ P.models) (pos : ∀ q ∈ P.models, Positive q)
    (hf : P.models.Finite) (alt : ∀ r, P.good p r → (Alt P r).Nonempty)
    {g : ℝ} (hbest : BestKL P p g) (hg : 0 < g)
    (hc : ∀ᶠ δ in 𝓝[>] (0 : ℝ), Correct (E δ) δ)
    {w : ℝ → ℝ} (hw : Tendsto w (𝓝[>] 0) (𝓝 0)) {c : ℝ → Pilot P}
    (cal : ∀ᶠ δ in 𝓝[>] (0 : ℝ), PilotCalibration p (risk δ) (w δ) (c δ))
    (opt : ∀ᶠ δ in 𝓝[>] (0 : ℝ), ∃ z ∈ (c δ).pool, envelope P z p g)
    (run : ∀ᶠ δ in 𝓝[>] (0 : ℝ), Realizes (E δ).rule (Phased P δ (c δ))) :
    Tendsto (fun δ => expected (E δ) p / Real.log (1/δ)) (𝓝[>] 0) (𝓝 (1/g)) := by
  rw [Metric.tendsto_nhds]
  intro ε he
  have h2 : 0 < ε / 2 := by positivity
  filter_upwards [a1_ii_first_order_asymptotic_lower E hp hm pos hf alt hbest hg hc h2,
    a3_first_order_asymptotic_upper E hK hp pos hg hw cal opt run h2] with δ hl hu
  rw [Real.dist_eq, abs_lt]
  change -ε < expected (E δ) p / risk δ - 1/g ∧ expected (E δ) p / risk δ - 1/g < ε
  constructor <;> linarith

omit [Fintype U] in
theorem separation_positive_rate {g gap : ℝ} (hbest : BestKL P p g) (hp : Positive p)
    (pos : ∀ q ∈ P.models, Positive q) (ha : 0 < A) (hg : 0 < gap)
    {r : R} (hr : P.good p r)
    (sep : ∀ q ∈ Alt P r, ∃ a, gap ≤ l1 (p a) (q a) / 2) : 0 < g := by
  let j : R × Ideal U := (r, ⟨Set.univ, fun _ _ _ _ => Set.mem_univ _⟩)
  have hx : Feasible P j.2 (fun _ => 1) :=
    ⟨fun _ => zero_le_one, fun _ _ => Set.subset_univ _⟩
  have hb : 0 < budget P (fun _ => 1) :=
    sum_pos (fun a _ => mul_pos (P.pos a) zero_lt_one)
      (univ_nonempty_iff.mpr ⟨⟨0,ha⟩⟩)
  have ht (q) (hq : q ∈ Alt P r) : 2 * gap ^ 2 ≤ ∑ a, klRates p q a * 1 := by
    obtain ⟨a,ha⟩ := sep q hq
    have hq' := pos q hq.1
    have hkl (i) : 0 ≤ klRates p q i := kl_nn (hp.1 i) (hq'.1 i) (hq'.2 i)
    have hv := pinsker_l1_le_sqrt_two_kl (hp.1 a) (hq'.1 a) (fun y _ => hq'.2 a y)
    have ht : 2 * gap ≤ Real.sqrt (2 * klRates p q a) :=
      (show 2 * gap ≤ l1 (p a) (q a) by linarith).trans hv
    have hs := (mul_self_le_mul_self (by positivity) ht).trans_eq
      (Real.mul_self_sqrt (mul_nonneg (by norm_num) (hkl a)))
    simp only [mul_one]
    exact le_trans (by linarith : 2 * gap ^ 2 ≤ klRates p q a)
      (single_le_sum (s := univ) (fun i _ => hkl i) (mem_univ a))
  exact (div_pos (by positivity : 0 < 2 * gap ^ 2) hb).trans_le
    (hbest.1 ⟨j,hr,normalized_game (j := j) hx hb ht⟩)

/-- Specialization using exact predictive envelopes and explicit primary and
recovery issuance. Neither the calibration limit nor uniform correctness is
assumed in this version. -/
theorem exact_envelope_limit [Fintype R] (E : ℝ → Experiment P) (hK : 1 ≤ K)
    (hA : 0 < A) (hm : p ∈ P.models) (hf : P.models.Finite)
    (alt : ∀ r, P.good p r → (Alt P r).Nonempty) {g : ℝ} (hbest : BestKL P p g)
    {μ b gap : ℝ} (hμ : 0 < μ) (h1 : μ ≤ 1) (hb : 0 < b) (hc : ∀ a, b ≤ P.cost a)
    (pos : ∀ q ∈ P.models, ∀ a, Simplex (q a) ∧ ∀ y, 2*μ ≤ q a y)
    (hg : 0 < gap) {r : R} (hr : P.good p r)
    (sep : ∀ q ∈ Alt P r, ∃ a, gap ≤ l1 (p a) (q a) / 2)
    {c : ℝ → Pilot P}
    (hx : ∀ᶠ δ in 𝓝[>] (0 : ℝ), ∀ h, PilotSamples (risk δ) (c δ) h →
      InRegion (tailRisk (risk δ)) h p → ExactBands (risk δ) (c δ) h)
    (opt : ∀ᶠ δ in 𝓝[>] (0 : ℝ), ∃ z ∈ (c δ).pool, envelope P z p g)
    (run : ∀ᶠ δ in 𝓝[>] (0 : ℝ), Realizes (E δ).rule (Phased P δ (c δ)))
    (issue : ∀ᶠ δ in 𝓝[>] (0 : ℝ), ∃ recovery : History A K → Prop,
      Realizes (E δ).rule (fun h => ¬recovery h → rejects P (δ/2) h ((E δ).out h).1) ∧
      ∀ q ∈ P.models, mean (E δ).rule q
        (fun h => eventValue (recovery h ∧ ¬P.good q ((E δ).out h).1)) ≤ δ/2) :
    Tendsto (fun δ => expected (E δ) p / Real.log (1/δ)) (𝓝[>] 0) (𝓝 (1/g)) := by
  have pp (q) (hq : q ∈ P.models) : Positive q :=
    ⟨fun a => (pos q hq a).1, fun a y => by linarith [(pos q hq a).2 y]⟩
  have hrate := separation_positive_rate hbest (pp p hm) pp hA hg hr sep
  refine a3_first_order_asymptotic_exact_limit E hK (pp p hm) hm pp hf alt hbest hrate ?_
    (band_width_zero A K μ b) (exact_band_consistency hμ h1 hb hc hm pos hx) opt run
  filter_upwards [issue, self_mem_nhdsWithin] with δ hi hd
  obtain ⟨fallback, primary, recovery⟩ := hi
  exact phased_issuance_correct hK pp hd fallback primary recovery

/-! ## Finite-model construction

The input is a finite indexed family with one attained optimal allocation
per model. All these allocations are available before sampling. No model
index is supplied to the selector. Costs are samples per unit budget, so
the corresponding cost shares are cₐ xₐ. -/
structure OptimalFamily (P : Problem A K U R) where
  finite : P.models.Finite
  inhabited : P.models.Nonempty
  μ : ℝ
  positive : 0 < μ
  small : μ ≤ 1
  kernels : ∀ q ∈ P.models, ∀ a, Simplex (q a) ∧ ∀ y, 2*μ ≤ q a y
  rate : Kernel A K → ℝ
  best : ∀ p ∈ P.models, BestKL P p (rate p)
  gap : ∀ p ∈ P.models, 0 < rate p
  attained : ∀ p ∈ P.models, ∃ w : Design P, P.good p w.cell.1 ∧ envelope P w p (rate p)

namespace OptimalFamily
variable (F : OptimalFamily P)
section Pool
omit [Fintype U]
include F in
theorem pos (q) (hq : q ∈ P.models) : Positive q :=
  ⟨fun a => (F.kernels q hq a).1, fun a y => by
    linarith [F.positive, (F.kernels q hq a).2 y]⟩

include F in
theorem alt (r : R) : (Alt P r).Nonempty := by
  obtain ⟨p,hp⟩ := F.inhabited
  obtain ⟨w,_,_⟩ := F.attained p hp
  by_contra h
  have hg : P.good p r := by by_contra hn; exact h ⟨p,hp,hn⟩
  exact (lt_add_one (F.rate p)).not_ge ((F.best p hp).1
    ⟨(r,w.cell.2),hg,w.x,w.feasible,w.unit,fun q hq => (h ⟨q,hq⟩).elim⟩)

theorem a3_undominated_exact_rate (hp : p ∈ P.models) :
    IsGreatest {v | ∃ w : Design P, P.good p w.cell.1 ∧
      (∀ a, 0 < w.x a → Undominated P a) ∧ envelope P w p v} (F.rate p) := by
  constructor
  · obtain ⟨w,hw,he⟩ := F.attained p hp
    obtain ⟨v,hv,hs,ht⟩ := eliminate_dominated_arms w
    refine ⟨v,by rw [hv]; exact hw,hs,fun q hq => ?_⟩
    rw [hv] at hq
    exact (he q hq).trans (ht p hp q hq.1)
  rintro z ⟨w,hw,_,he⟩
  exact (F.best p hp).1 ⟨w.cell,hw,w.x,w.feasible,w.unit,he⟩

def arms (P : Problem A K U R) := univ.filter (Undominated P)

def rehouse (w : Design P) (h : ∀ a, 0 < w.x a → Undominated P a) : Design P :=
  ⟨(w.cell.1,installed P (arms P)),w.x,⟨w.feasible.1,fun a ha _ hu =>
    ⟨a,mem_filter.mpr ⟨mem_univ _,h a ha⟩,hu⟩⟩,w.unit⟩

def optimum (p : P.models) : Design P :=
  let h := (F.a3_undominated_exact_rate p.property).1
  rehouse h.choose h.choose_spec.2.1

theorem optimum_spec (p : P.models) :
    (F.optimum p).cell.2 = installed P (arms P) ∧
    (∀ a, 0 < (F.optimum p).x a → Undominated P a) ∧
    envelope P (F.optimum p) p (F.rate p) :=
  ⟨rfl,(F.a3_undominated_exact_rate p.property).1.choose_spec.2⟩

def single (a : {a // Undominated P a}) : Design P :=
  ⟨((F.optimum ⟨F.inhabited.choose,F.inhabited.choose_spec⟩).cell.1,installed P (arms P)),
    fun i => if i = a.val then 1/P.cost i else 0, by
      refine ⟨fun i => ite_nonneg (one_div_pos.mpr (P.pos i)).le le_rfl, ?_⟩
      intro i hi u hu
      have he : i = a.val := by by_contra hn; simp [hn] at hi
      subst i
      exact ⟨a.val,mem_filter.mpr ⟨mem_univ _,a.property⟩,hu⟩,
    by simp [budget, mul_ite, (P.pos _).ne']⟩

def menu : Finset (Design P) :=
  letI := F.finite.fintype
  (univ.image F.optimum) ∪ (univ.image F.single)

theorem mem_menu (p : P.models) : F.optimum p ∈ F.menu := by
  let _ := F.finite.fintype
  exact mem_union_left _ (mem_image_of_mem _ (mem_univ _))

theorem menu_spec {w : Design P} (hw : w ∈ F.menu) :
    w.cell.2 = installed P (arms P) ∧ ∀ a, 0 < w.x a → Undominated P a := by
  let _ := F.finite.fintype
  rcases mem_union.mp hw with h|h
  · obtain ⟨p,_,rfl⟩ := mem_image.mp h
    exact ⟨(F.optimum_spec p).1,(F.optimum_spec p).2.1⟩
  obtain ⟨a,_,rfl⟩ := mem_image.mp h
  refine ⟨rfl,fun i hi => ?_⟩
  by_cases he : i = a.val
  · exact he.symm ▸ a.property
  simp [single,he] at hi

def priceFloor (P : Problem A K U R) : ℝ :=
  (insert 1 (univ.image P.cost)).min' (insert_nonempty _ _)

theorem floor_spec (P : Problem A K U R) : 0 < priceFloor P ∧ ∀ a, priceFloor P ≤ P.cost a := by
  refine ⟨?_,fun a => min'_le _ _ (mem_insert_of_mem (mem_image_of_mem _ (mem_univ a)))⟩
  have h : priceFloor P ∈ insert 1 (univ.image P.cost) := min'_mem _ _
  rcases mem_insert.mp h with he|hm
  · rw [he]; exact zero_lt_one
  obtain ⟨a,_,he⟩ := mem_image.mp hm
  rw [← he]; exact P.pos a

def estimate (h : History A K) (w : Design P) : ℝ :=
  let V := (F.finite.subset (show Alt P w.cell.1 ⊆ P.models from fun _ hq => hq.1)).toFinset
  V.inf' (by simpa [V] using F.alt w.cell.1)
    (fun q => ∑ a, empiricalRate h q a * w.x a)

theorem estimate_spec (h : History A K) (w : Design P) :
    IsGreatest {v | envelope P w (fun a => empirical (samplesOf a h)) v} (F.estimate h w) := by
  constructor
  · intro q hq
    exact inf'_le _ (by simpa using hq)
  intro v hv
  unfold estimate
  apply le_inf'
  exact fun q hq => hv q (by simpa using hq)

def slack (H : ℝ) := bandWidth A K F.μ (priceFloor P) H

def lower (H : ℝ) (h : History A K) (w : Design P) :=
  if h = [] then 0 else F.estimate h w - F.slack H

def upper (H : ℝ) (h : History A K) (w : Design P) :=
  if h = [] then 1 else F.estimate h w + F.slack H

theorem maximizer (H : ℝ) (h : History A K) :
    ∃ w ∈ F.menu, ∀ v ∈ F.menu, F.lower H h v ≤ F.lower H h w :=
  exists_max_image F.menu (F.lower H h) ⟨_,F.mem_menu ⟨F.inhabited.choose,F.inhabited.choose_spec⟩⟩

def pilot (H : ℝ) : Pilot P :=
  ⟨↑F.menu,F.lower H,F.upper H,fun h => (F.maximizer H h).choose⟩

end Pool

theorem pilot_support (H : ℝ) (a : Fin A) : support H (F.pilot H) a ↔ Undominated P a := by
  constructor
  · rintro ⟨_,w,hw,ha⟩
    exact (F.menu_spec hw.1).2 a ha
  intro ha
  refine ⟨?_,F.single ⟨a,ha⟩,⟨?_,by simp [pilot,upper],?_⟩,?_⟩
  · rintro ⟨b,hb⟩
    exact ha ⟨b,⟨hb.1.1,hb.2⟩,.inl fun he => hb.1.2 he.1⟩
  · exact mem_union_right _ (mem_image_of_mem _ (mem_univ _))
  · intro v _ hv
    simp [pilot,lower] at hv
  · simpa [single] using one_div_pos.mpr (P.pos a)

omit [Fintype U] in
theorem positive_arm (w : Design P) : ∃ a, 0 < w.x a := by
  by_contra! hn
  have hz (a) := le_antisymm (hn a) (w.feasible.1 a)
  have h := w.unit
  simp [budget,hz] at h

theorem spread {H : ℝ} (hh : 1 ≤ root H) (hr : 3 * bandRadius A K H ≤ F.μ)
    (hm : p ∈ P.models) {h : History A K} (hp : InRegion (tailRisk H) h p)
    (hs : PilotSamples H (F.pilot H) h) {w : Design P} (hw : w ∈ F.menu)
    {z v : Kernel A K} (hz : Tube (tailRisk H) h z) (hv : Tube (tailRisk H) h v)
    {r : ℝ} (he : envelope P w z r) : envelope P w v (r - F.slack H) := by
  intro q hq
  have hdiff (a) : klRates z q a * w.x a - klRates v q a * w.x a ≤
      F.slack H * (P.cost a * w.x a) := by
    rcases (w.feasible.1 a).eq_or_lt with ha|ha
    · simp [← ha]
    rw [← sub_mul, ← mul_assoc]
    refine mul_le_mul_of_nonneg_right ?_ ha.le
    have hn := hs a
    rw [F.pilot_support,ite_eq_left ((F.menu_spec hw).2 a ha)] at hn
    have ht := tube_kl_difference hh F.positive F.small hr hp hz hv a hn.ge
      (F.kernels p hm a).2 (F.kernels q hq.1 a).1 (F.kernels q hq.1 a).2
    have hμ := F.positive
    have hb := (floor_spec P).1
    have h0 : 0 ≤ F.slack H := by unfold slack bandWidth bandRadius; positivity
    exact ht.trans ((div_mul_cancel₀ _ hb.ne').symm.le.trans
      (mul_le_mul_of_nonneg_left ((floor_spec P).2 a) h0))
  have ht := sum_le_sum (s := univ) fun a _ => hdiff a
  rw [sum_sub_distrib, ← mul_sum, show (∑ a, P.cost a * w.x a) = 1 from w.unit, mul_one] at ht
  linarith [he q hq]

theorem calibration (hm : p ∈ P.models) :
    ∀ᶠ δ in 𝓝[>] (0 : ℝ), PilotCalibration p (risk δ) (2 * F.slack (risk δ))
      (F.pilot (risk δ)) := by
  have ht : Tendsto (fun δ => 3 * bandRadius A K (risk δ)) (𝓝[>] 0) (𝓝 0) := by
    simpa [Function.comp_def] using (tendsto_const_nhds (x := (3 : ℝ))).mul
      ((band_radius_zero A K).comp risk_top)
  filter_upwards [risk_top.eventually_gt_atTop 0, (root_top.comp risk_top).eventually_ge_atTop 1,
    ht.eventually_lt_const F.positive] with δ hd hh hr
  let H := risk δ
  intro h hs hp
  have hh' : 1 ≤ root H := hh
  have hr' : 3 * bandRadius A K H ≤ F.μ := hr.le
  have htube : Tube (tailRisk H) h (fun a => empirical (samplesOf a h)) :=
    .inr ⟨h,p,hp,hp,fun _ => le_rfl,rfl⟩
  change Calibrated H (2 * F.slack H) (F.pilot H) h
  constructor
  · intro w hw
    have hn : h ≠ [] := by
      obtain ⟨a,ha⟩ := positive_arm w
      have hc := hs a
      change _ = if support H (F.pilot H) a then pilotSize H else 0 at hc
      rw [F.pilot_support,ite_eq_left ((F.menu_spec hw).2 a ha)] at hc
      have hm' : 0 < pilotSize H := Nat.ceil_pos.mpr (Real.sqrt_pos.mpr hd)
      intro he
      simp [he,samplesOf] at hc
      omega
    change F.upper H h w - F.lower H h w ≤ _ ∧
      (∀ z, Tube _ _ z → envelope P w z (F.lower H h w)) ∧
        ∀ z, Tube _ _ z → ∀ r, envelope P w z r → r ≤ F.upper H h w
    rw [upper,lower,ite_eq_right hn,ite_eq_right hn]
    refine ⟨by linarith, fun z hz => F.spread hh' hr' hm hp hs hw htube hz
      (F.estimate_spec h w).1, fun z hz r he => ?_⟩
    exact sub_le_iff_le_add.mp ((F.estimate_spec h w).2
      (F.spread hh' hr' hm hp hs hw hz htube he))
  rintro ⟨w,hw,h0⟩
  have hc := (F.maximizer H h).choose_spec
  refine ⟨hc.1,h0.trans_le (hc.2 _ hw),fun v hv hv0 => ?_⟩
  unfold quote
  rw [(F.menu_spec (w := (F.pilot H).choose h) hc.1).1, (F.menu_spec hv).1]
  exact add_le_add_right (div_le_div_of_nonneg_left hd.le hv0 (hc.2 v hv)) _

end OptimalFamily
/-! A count-driven compiler for frozen stages. Histories store newest
observations first, so a stage boundary is recovered by dropping a suffix
of the draw sequence. Least-filled deficient arms implement round robin. -/
section Schedule
omit [Fintype U]

def tally (h : History A K) (a : Fin A) := (samplesOf a h).length
def totalDraws (n : Fin A → ℕ) := ∑ a, n a
def past (n : ℕ) (h : History A K) := h.drop (h.length - n)

theorem tally_total (h : History A K) : totalDraws (tally h) = h.length := by
  induction h with
  | nil => simp [totalDraws,tally,samplesOf]
  | cons x h ih =>
    obtain ⟨b,y⟩ := x
    have he (a) : tally ((b,y)::h) a = tally h a + if b = a then 1 else 0 := by
      by_cases ha : b = a
      · simp [ha,tally,samplesOf]
      simp [ha,Ne.symm ha,tally,samplesOf]
    simp [totalDraws,he,sum_add_distrib] at ih ⊢
    exact ih

theorem past_trans {h t : History A K} (he : past h.length t = h) (hn : h.length ≤ t.length)
    (m : ℕ) (hm : m ≤ h.length) : past m t = past m h := by
  have eq := congrArg (List.drop (h.length - m)) he
  unfold past at *
  rw [List.drop_drop,show t.length - h.length + (h.length - m) = t.length - m by omega] at eq
  exact eq

def nextDraw (a₀ : Fin A) (n : Fin A → ℕ) (h : History A K) : Fin A :=
  let s := univ.filter (fun a => tally h a < n a)
  if hs : s.Nonempty then (exists_min_image s (tally h) hs).choose else a₀

theorem nextDraw_lt (a₀ : Fin A) (n : Fin A → ℕ) {h : History A K}
    (hl : h.length < totalDraws n) : tally h (nextDraw a₀ n h) < n (nextDraw a₀ n h) := by
  have hs : (univ.filter fun a => tally h a < n a).Nonempty := by
    by_contra hn
    have he : totalDraws n ≤ totalDraws (tally h) := by
      exact sum_le_sum fun a _ => le_of_not_gt fun ha => hn ⟨a,mem_filter.mpr ⟨mem_univ _,ha⟩⟩
    rw [tally_total] at he
    exact hl.not_ge he
  simp only [nextDraw,dite_eq_left hs]
  exact (mem_filter.mp (exists_min_image _ (tally h) hs).choose_spec.1).2

theorem fill_stage (d : Rule A K) (B : History A K → Prop) (n : Fin A → ℕ)
    (h : History A K) (fuel : ℕ) (hcap : totalDraws n ≤ h.length + fuel)
    (hb : ∀ a, tally h a ≤ n a)
    (step : ∀ t : History A K, h.length ≤ t.length → past h.length t = h →
      t.length < totalDraws n → ¬d.stop t ∧ tally t (d.sel t) < n (d.sel t))
    (done : ∀ t : History A K, h.length ≤ t.length → past h.length t = h →
      tally t = n → ∀ r, t.length + r = h.length + fuel → allLeaves d B r t) :
    allLeaves d B fuel h := by
  have aux (r : ℕ) (t : History A K) (hlen : t.length + r = h.length + fuel)
      (ht : h.length ≤ t.length) (hp : past h.length t = h) (hs : ∀ a, tally t a ≤ n a) :
      allLeaves d B r t := by
    induction r generalizing t
    all_goals
      by_cases he : tally t = n
      · exact done t ht hp he _ hlen
      have hl : t.length < totalDraws n := by
        rw [← tally_total t]
        have hi : ∃ a, tally t a < n a := by
          by_contra! hn
          exact he (funext fun a => le_antisymm (hs a) (hn a))
        obtain ⟨a,ha⟩ := hi
        exact sum_lt_sum (fun i _ => hs i) ⟨a,mem_univ _,ha⟩
    · omega
    · rename_i r ih
      obtain ⟨hstop,hsel⟩ := step t ht hp hl
      rw [allLeaves,ite_eq_right hstop]
      intro y
      apply ih
      · simp only [List.length_cons]; omega
      · simp only [List.length_cons]; omega
      · simpa [past,show t.length + 1 - h.length = t.length - h.length + 1 by omega] using hp
      intro a
      by_cases ha : a = d.sel t
      · subst a
        simpa [tally,samplesOf] using Nat.succ_le_of_lt hsel
      simpa [tally,samplesOf,ha] using hs a
  exact aux fuel h rfl le_rfl (by simp [past]) hb

structure Stages (A K : ℕ) where
  first : Fin A → ℕ
  second : History A K → Fin A → ℕ
  last : Fin A → ℕ
  accept : History A K → History A K → Prop
  defaultArm : Fin A

namespace Stages
variable (s : Stages A K)

def readPilot (h : History A K) := past (totalDraws s.first) h

def early (h : History A K) :=
  h.length = totalDraws (s.second (s.readPilot h)) ∧ s.accept (s.readPilot h) h

def rule : Rule A K where
  sel h :=
    if h.length < totalDraws s.first then nextDraw s.defaultArm s.first h
    else if h.length < totalDraws (s.second (s.readPilot h)) then
      nextDraw s.defaultArm (s.second (s.readPilot h)) h
    else nextDraw s.defaultArm s.last h
  stop h := totalDraws s.first ≤ h.length ∧ s.early h
  horizon := totalDraws s.last

def Finished (h : History A K) :=
  ∃ t u : History A K, t.length ≤ u.length ∧ u.length ≤ h.length ∧
    past t.length h = t ∧ past u.length h = u ∧ tally t = s.first ∧
    tally u = s.second t ∧
      ((s.accept t u ∧ h = u ∧ s.early h) ∨
       (¬s.accept t u ∧ tally h = s.last ∧ ¬s.early h))

theorem run (hcap : ∀ a, s.first a ≤ s.last a)
    (plan : ∀ t, tally t = s.first → ∀ a,
      s.first a ≤ s.second t a ∧ s.second t a ≤ s.last a) :
    Realizes s.rule s.Finished := by
  apply fill_stage s.rule s.Finished s.first [] (totalDraws s.last)
  · simpa [totalDraws] using sum_le_sum (s := univ) fun i _ => hcap i
  · simp [tally,samplesOf]
  · intro t _ _ hl
    exact ⟨fun he => hl.not_ge he.1,by
      simpa only [rule,ite_eq_left hl] using nextDraw_lt s.defaultArm s.first hl⟩
  intro t _ _ ht r hr
  have he : totalDraws s.first = t.length := ht ▸ tally_total t
  have hp (u : History A K) (hu : past t.length u = t) : s.readPilot u = t := by
    rwa [readPilot,he]
  apply fill_stage s.rule s.Finished (s.second t) t r
  · rw [hr,List.length_nil,zero_add]
    exact sum_le_sum fun a _ => (plan t ht a).2
  · rw [ht]
    exact fun a => (plan t ht a).1
  · intro u hu hu' hl
    have hne : ¬u.length < totalDraws s.first := by omega
    refine ⟨fun ha => hl.ne ?_, ?_⟩
    · simpa only [hp u hu'] using ha.2.1
    simpa only [rule,ite_eq_right hne,hp u hu',ite_eq_left hl] using
      nextDraw_lt s.defaultArm (s.second t) hl
  intro u hu hu' hcnt m hm
  have hmain : totalDraws (s.second t) = u.length := hcnt ▸ tally_total u
  have hrem : u.length + m = totalDraws s.last := by simpa using hm.trans hr
  by_cases ha : s.accept t u
  · have stop : s.rule.stop u := by
      change totalDraws s.first ≤ u.length ∧ s.early u
      rw [early, hp u hu']
      exact ⟨he.le.trans hu,hmain.symm,ha⟩
    have done : s.Finished u :=
      ⟨t,u,hu,le_rfl,hu',by simp [past],ht,hcnt,.inl ⟨ha,rfl,stop.2⟩⟩
    cases m with
    | zero => exact done
    | succ => rw [allLeaves,ite_eq_left stop]; exact done
  have no (v : History A K) (hv : u.length ≤ v.length) (hv' : past u.length v = u) :
      s.readPilot v = t ∧ ¬s.early v := by
    have hvt := hp v ((past_trans hv' hv t.length hu).trans hu')
    refine ⟨hvt,?_⟩
    rw [early,hvt,hmain]
    rintro ⟨heq,hacc⟩
    have eq : v = u := by simpa [past,heq] using hv'
    exact ha (eq ▸ hacc)
  apply fill_stage s.rule s.Finished s.last u m
  · exact hrem.ge
  · rw [hcnt]
    exact fun a => (plan t ht a).2
  · intro v hv hv' hl
    obtain ⟨hvt,hn⟩ := no v hv hv'
    have h1 : ¬v.length < totalDraws s.first := by omega
    have h2 : ¬v.length < totalDraws (s.second t) := by omega
    exact ⟨fun hs => hn hs.2,by
      simpa only [rule,ite_eq_right h1,hvt,ite_eq_right h2] using nextDraw_lt s.defaultArm s.last hl⟩
  intro v hv hv' hcnt' n hn
  have hlast : totalDraws s.last = v.length := hcnt' ▸ tally_total v
  have hz : n = 0 := by omega
  subst n
  exact ⟨t,u,hu,hv,(past_trans hv' hv t.length hu).trans hu',hv',ht,hcnt,
    .inr ⟨ha,hcnt',(no v hv hv').2⟩⟩

end Stages

end Schedule

/-! Both the recovery confidence radius and the rejection penalty are
controlled by one deterministic cap. The estimates hold eventually as
δ decreases, uniformly over the finite family. -/
omit [Fintype U] in
theorem cap_margin (A K : ℕ) {c : ℝ} (hc : 0 < c) :
    ∀ᶠ δ in 𝓝[>] (0 : ℝ),
      risk (δ/4) + Real.log A + (A : ℝ) * ((K-1 : ℕ) : ℝ) *
        Real.log ((cap (risk δ) : ℝ) + 1) ≤ c * cap (risk δ) := by
  filter_upwards [self_mem_nhdsWithin, reserve_covers A K, risk_top.eventually_gt_atTop 2,
    risk_top.eventually_ge_atTop (Real.log 2 + Real.log A),
    risk_top.eventually_ge_atTop (4/c)] with δ hd hr h2 ha ht
  have hd' : 0 < δ := hd
  let H := risk δ
  have hh : 2 < H := h2
  have hh' : 0 < H := by linarith
  have hroot : 1 ≤ root H := by
    have h1 : 1 ≤ Real.sqrt H := by nlinarith [Real.sq_sqrt hh'.le,Real.sqrt_nonneg H]
    unfold root
    nlinarith [Real.sq_sqrt (Real.sqrt_nonneg H),Real.sqrt_nonneg (Real.sqrt H)]
  have htar : target H ≤ 2*H := by
    have hl := pow_le_pow_right₀ hroot (show 3 ≤ 4 by decide)
    rw [root_four hh'] at hl
    unfold target
    linarith
  have hlog : risk (δ/4) = risk (δ/2) + Real.log 2 := by
    rw [risk,risk,← Real.log_mul (by positivity) (by norm_num)]
    congr 1
    field_simp
    ring
  have he : 3*H ≤ c * cap H := by
    have h4 : 4 ≤ H * c := (div_le_iff₀ hc).mp ht
    have hf : H^2 < (cap H : ℝ) + 1 := Nat.lt_floor_add_one _
    have h3 : 3*H ≤ 4*(H-1/H) := by
      rw [mul_sub,← mul_div_assoc,le_sub_comm,div_le_iff₀ hh']
      nlinarith
    refine h3.trans ?_
    have hx : (H ^ 2 - 1) / H = H - 1/H := by field_simp
    rw [← hx, ← mul_div_assoc, div_le_iff₀ hh']
    nlinarith [mul_le_mul_of_nonneg_right h4 (show 0 ≤ H^2-1 by nlinarith),
      mul_le_mul_of_nonneg_left (show H^2-1 ≤ (cap H : ℝ) by linarith) (mul_pos hh' hc).le]
  rw [hlog]
  unfold H at he htar
  linarith

omit [Fintype U] in
theorem pilot_fits :
    ∀ᶠ δ in 𝓝[>] (0 : ℝ), pilotSize (risk δ) ≤ cap (risk δ) := by
  filter_upwards [risk_top.eventually_gt_atTop 2] with δ h
  apply Nat.le_floor
  have hn : 0 < risk δ := by linarith
  have hs : Real.sqrt (risk δ) ≤ risk δ := by nlinarith [Real.sq_sqrt hn.le]
  exact (Nat.ceil_lt_add_one (Real.sqrt_nonneg _)).le.trans (by nlinarith)

def recoveryCounts (P : Problem A K U R) (H : ℝ) (a : Fin A) :=
  if Undominated P a then cap H else 0

omit [Fintype U] in
theorem recovery_test (hK : 1 ≤ K) (hq : Positive q) {a : Fin A} (ha : Undominated P a)
    {ε δ : ℝ} (hd : 0 < δ) (he : 0 < ε) (hsep : 2 * ε ≤ l1 (p a) (q a))
    (hn : 0 < cap (risk δ))
    (margin : risk (δ/4) + Real.log A + (A : ℝ) * ((K-1 : ℕ) : ℝ) *
      Real.log ((cap (risk δ) : ℝ) + 1) ≤ ε^2/2 * cap (risk δ))
    {h : History A K} (counts : tally h = recoveryCounts P (risk δ))
    (good : InRegion (δ/4) h p) : jointLikelihood q h ≤ δ/4 * jointMix h := by
  let n := cap (risk δ)
  have ha' : (samplesOf a h).length = n := by
    change tally h a = n
    rw [counts,recoveryCounts,ite_eq_left ha]
  have hn' : 0 < (n : ℝ) := by exact_mod_cast hn
  have hA : 0 < A := (Nat.zero_le a.val).trans_lt a.isLt
  have ha1 : (1 : ℝ) ≤ A := by exact_mod_cast hA
  have hlog : Real.log (A / (δ/4)) = Real.log A + risk (δ/4) := by
    rw [risk,← Real.log_mul (by positivity) (by positivity),← mul_div_assoc,mul_one]
  have hpen : 0 ≤ ((K-1 : ℕ) : ℝ) * Real.log ((n : ℝ)+1) :=
    mul_nonneg (by positivity) (Real.log_nonneg (by linarith))
  have hb : 2 * radius A K (δ/4) n ≤ ε := by
    unfold radius
    rw [hlog,max_eq_right (show (1 : ℝ) ≤ n by exact_mod_cast hn)]
    rw [← le_div_iff₀' (by norm_num : (0 : ℝ) < 2),Real.sqrt_le_iff]
    refine ⟨by positivity,(div_le_iff₀ (by positivity)).mpr ?_⟩
    have ht := mul_le_mul_of_nonneg_right ha1 hpen
    unfold n at *
    linarith
  have hlen : 0 < (samplesOf a h).length := ha'.symm ▸ hn
  have hnear := (good a).2 hlen
  rw [ha'] at hnear
  have hd' : ε ≤ l1 (empirical (samplesOf a h)) (q a) := by
    linarith [l1_triangle (p a) (empirical (samplesOf a h)) (q a)]
  have hpins := pinsker_l1_le_sqrt_two_kl (empirical_simplex hlen) (hq.1 a)
    (fun y _ => hq.2 a y)
  have hnn (b) : 0 ≤ empiricalRate h q b := empirical_nn (hq.1 b) (hq.2 b)
  have hs : ε^2/2 ≤ empiricalRate h q a := by
    have ht := (mul_self_le_mul_self he.le (hd'.trans hpins)).trans_eq
      (Real.mul_self_sqrt (mul_nonneg (by norm_num) (hnn a)))
    unfold empiricalRate
    linarith
  apply (a2_cross_mul_iff_ratio_on_pos (by positivity)
    (jointLikelihood_pos (q := q) (h := h) fun b y _ => hq.2 b y)).mpr
  apply laplace_batch_rejects hK hq (by positivity) h n
  · intro b
    change tally h b ≤ n
    rw [counts,recoveryCounts]
    split <;> simp [n]
  refine le_trans ?_ (single_le_sum (s := univ) (f := fun b => empiricalRate h q b * visits h b)
    (fun b _ => mul_nonneg (hnn b) (by unfold visits; positivity)) (mem_univ a))
  rw [visits,ha']
  exact le_trans (by unfold n; linarith [Real.log_nonneg ha1])
    (mul_le_mul_of_nonneg_right hs hn'.le)

namespace OptimalFamily
variable (F : OptimalFamily P)

omit [Fintype U] in
theorem separated (hp : p ∈ P.models) {w : Design P} (hw : ∀ a, 0 < w.x a → Undominated P a)
    (henv : envelope P w p (F.rate p)) (hq : q ∈ Alt P w.cell.1) :
    ∃ a, Undominated P a ∧ 0 < l1 (p a) (q a) := by
  by_contra! hn
  have hz (a) : klRates p q a * w.x a = 0 := by
    rcases (w.feasible.1 a).eq_or_lt with ha|ha
    · rw [← ha,mul_zero]
    have he (y) : p a y = q a y := by
      apply sub_eq_zero.mp
      exact abs_nonpos_iff.mp ((single_le_sum (s := univ) (f := fun z => |p a z - q a z|)
        (fun _ _ => abs_nonneg _) (mem_univ y)).trans (hn a (hw a ha)))
    simp [klRates,klDiv,kl,he,div_self ((F.pos q hq.1).2 a _).ne']
  have hg := (F.gap p hp).trans_le (henv q hq)
  simp [hz] at hg

omit [Fintype U] in
include F in
theorem recovery_ready (hK : 1 ≤ K) :
    ∀ᶠ δ in 𝓝[>] (0 : ℝ), ∀ p ∈ P.models, ∀ h, tally h = recoveryCounts P (risk δ) →
      InRegion (δ/4) h p → ∃ r, rejects P (δ/4) h r := by
  refine F.finite.eventually_all.mpr fun p hp => ?_
  let w := F.optimum ⟨p,hp⟩
  have hf := F.finite.subset (show Alt P w.cell.1 ⊆ P.models from fun _ hq => hq.1)
  suffices ∀ᶠ δ in 𝓝[>] (0 : ℝ), ∀ q ∈ Alt P w.cell.1, ∀ h,
      tally h = recoveryCounts P (risk δ) → InRegion (δ/4) h p →
      jointLikelihood q h ≤ δ/4 * jointMix h by
    filter_upwards [this] with δ ht h hc hi
    exact ⟨w.cell.1,fun q hq => ht q hq h hc hi⟩
  refine hf.eventually_all.mpr fun q hq => ?_
  obtain ⟨a,ha,he⟩ := F.separated hp (F.optimum_spec ⟨p,hp⟩).2.1
    (F.optimum_spec ⟨p,hp⟩).2.2 hq
  let ε := l1 (p a) (q a) / 2
  have he' : 0 < ε := by unfold ε; positivity
  filter_upwards [self_mem_nhdsWithin, pilot_fits, risk_top.eventually_gt_atTop 0,
    cap_margin A K (show 0 < ε^2/2 by positivity)] with δ hd hf' hh hcap h hc hi
  have hn : 0 < pilotSize (risk δ) := Nat.ceil_pos.mpr (Real.sqrt_pos.mpr hh)
  exact recovery_test hK (F.pos q hq.1) ha hd he' (by unfold ε; linarith)
    (hn.trans_le hf') hcap hc hi
end OptimalFamily

namespace OptimalFamily
variable (F : OptimalFamily P)

omit [Fintype U] in
include F in
theorem has_arm : ∃ a, Undominated P a := by
  obtain ⟨p,hp⟩ := F.inhabited
  obtain ⟨a,ha⟩ := positive_arm (F.optimum ⟨p,hp⟩)
  exact ⟨a,(F.optimum_spec ⟨p,hp⟩).2.1 a ha⟩

def firstCounts (P : Problem A K U R) (H : ℝ) (a : Fin A) :=
  if Undominated P a then pilotSize H else 0

def rateFloor (P : Problem A K U R) (H : ℝ) := target H / (unitAll P * cap H)

def mainCounts (H : ℝ) (h : History A K) (a : Fin A) :=
  let w := (F.pilot H).choose h
  let v := max (F.lower H h w) (rateFloor P H)
  min (recoveryCounts P H a) (tally h a + ⌈target H / v * w.x a⌉₊)

def stages (δ : ℝ) : Stages A K :=
  let H := max 2 (risk δ)
  ⟨firstCounts P H,F.mainCounts H,recoveryCounts P H,
    fun t u => rejects P (δ/2) u (((F.pilot H).choose t).cell.1),F.has_arm.choose⟩

omit [Fintype U] in
/-- The floor can only change a plan that would exceed the cap. -/
theorem main_agrees {H : ℝ} (hh : 0 < H) {t : History A K}
    (ht : tally t = firstCounts P H)
    (h0 : 0 < F.lower H t ((F.pilot H).choose t))
    (fit : ∀ a, plannedCounts H (F.pilot H) t a ≤ cap H) :
    F.mainCounts H t = plannedCounts H (F.pilot H) t := by
  let w := (F.pilot H).choose t
  let v := F.lower H t w
  have hv : 0 < v := h0
  have htarget : 0 < target H := add_pos hh (pow_pos (root_pos hh) _)
  have bound (a) : target H / v * w.x a ≤ (cap H : ℝ) := by
    refine (Nat.le_ceil _).trans (Nat.cast_le.mpr ?_)
    exact (Nat.le_add_left (frozenCount H (F.pilot H) t a) _).trans (fit a)
  have he : target H / v ≤ unitAll P * cap H := by
    have h := sum_le_sum (s := univ) fun a _ =>
      mul_le_mul_of_nonneg_left (bound a) (P.pos a).le
    simp only [mul_left_comm (P.cost _) (target H / v),← mul_sum,← sum_mul,
      show (∑ a, P.cost a * w.x a) = 1 from w.unit,mul_one] at h
    exact h
  have hf : rateFloor P H ≤ v :=
    (div_le_iff₀ ((div_pos htarget hv).trans_le he)).mpr
      (((div_le_iff₀ hv).mp he).trans_eq (mul_comm _ _))
  funext a
  change min (recoveryCounts P H a) (tally t a + ⌈target H / max v (rateFloor P H) * w.x a⌉₊) = _
  rw [max_eq_left hf]
  apply min_eq_right
  by_cases ha : Undominated P a
  · rw [recoveryCounts,ite_eq_left ha]; exact fit a
  have hz : w.x a = 0 := le_antisymm (le_of_not_gt fun h => ha
    ((F.menu_spec (F.maximizer H t).choose_spec.1).2 a h)) (w.feasible.1 a)
  simp [ht,firstCounts,ha,hz]

omit [Fintype U] in
theorem stages_run {δ : ℝ} (hh : 2 ≤ risk δ) (hf : pilotSize (risk δ) ≤ cap (risk δ)) :
    Realizes (F.stages δ).rule (F.stages δ).Finished := by
  have he (a) : (F.stages δ).first a ≤ (F.stages δ).last a := by
    simp only [stages,max_eq_right hh,firstCounts,recoveryCounts]
    split <;> first | exact hf | exact le_rfl
  apply Stages.run _ he
  intro t ht a
  refine ⟨le_min (he a) ?_,min_le_left _ _⟩
  rw [← ht]
  exact Nat.le_add_right _ _

theorem finished_phased {δ : ℝ} (hh : 2 ≤ risk δ) {h : History A K}
    (run : (F.stages δ).Finished h) : Phased P δ (F.pilot (risk δ)) h := by
  obtain ⟨t,u,htu,huh,ht,hu,hfirst,hmain,done⟩ := run
  let H := risk δ
  have hpos : 0 < H := by unfold H; linarith
  have ht' : tally t = firstCounts P H := by simpa only [stages,max_eq_right hh] using hfirst
  have hu' : tally u = F.mainCounts H t := by simpa only [stages,max_eq_right hh] using hmain
  have hb : ∀ a, tally h a ≤ recoveryCounts P H a := by
    intro a
    rcases done with ⟨_,rfl,_⟩|⟨_,hl,_⟩
    · rw [hu']; exact min_le_left _ _
    rw [hl]
    simp only [stages,max_eq_right hh,H,le_refl]
  refine ⟨fun a => (hb a).trans ?_,h.length-t.length,Nat.sub_le _ _,h.length-u.length,
    Nat.sub_le_sub_left htu _,?_⟩
  · unfold recoveryCounts
    split <;> first | exact le_rfl | exact Nat.zero_le _
  unfold past at ht hu
  dsimp only
  rw [ht,hu]
  constructor
  · intro a
    rw [F.pilot_support]
    exact congrFun ht' a
  rintro ⟨h0,fit⟩
  refine ⟨fun a => congrFun (hu'.trans (F.main_agrees hpos ht' h0 fit)) a,fun rej => ?_⟩
  have ha : (F.stages δ).accept t u := by simpa only [stages,max_eq_right hh] using rej
  rcases done with ⟨_,rfl,_⟩|⟨hn,_,_⟩
  · exact Nat.sub_self _
  exact (hn ha).elim

/-- At recovery expiry use a passing answer if one exists. The fixed default
is charged separately to the confidence failure event. -/
def answer (δ : ℝ) (h : History A K) : R :=
  let s := F.stages δ
  if s.early h then ((F.pilot (max 2 (risk δ))).choose (s.readPilot h)).cell.1
  else if hr : ∃ r, rejects P (δ/4) h r then hr.choose
  else (F.optimum ⟨F.inhabited.choose,F.inhabited.choose_spec⟩).cell.1

end OptimalFamily

/-- The installed ideal is the union of prerequisites of the arms used,
including on off-tree inputs to the output map. -/
def buildA3Rule (F : OptimalFamily P) (δ : ℝ) : Experiment P where
  rule := (F.stages δ).rule
  out h := (F.answer δ h, installed P (univ.filter fun a => 0 < visits h a))
  legal _ a ha _ hu := ⟨a,mem_filter.mpr ⟨mem_univ _,ha⟩,hu⟩

omit [Fintype U] in
theorem Realizes.mono {B C : History A K → Prop} (hr : Realizes d B)
    (hc : ∀ h, B h → C h) : Realizes d C := by
  suffices ∀ n h, allLeaves d B n h → allLeaves d C n h from this _ _ hr
  intro n
  induction n with
  | zero => exact hc
  | succ n ih =>
    intro h
    rw [allLeaves,allLeaves]
    split
    · exact hc _
    exact fun hh y => ih _ (hh y)

omit [Fintype U] in
theorem a3_uniform_correct (F : OptimalFamily P) (hK : 1 ≤ K) :
    ∀ᶠ δ in 𝓝[>] (0 : ℝ), Correct (buildA3Rule F δ) δ := by
  filter_upwards [self_mem_nhdsWithin, risk_top.eventually_ge_atTop 2, pilot_fits,
    F.recovery_ready hK] with δ hd hh hf ready
  have hd' : 0 < δ := hd
  have h4 : 0 < δ/4 := by positivity
  let s := F.stages δ
  have run : Realizes (buildA3Rule F δ).rule s.Finished := F.stages_run hh hf
  refine phased_issuance_correct hK F.pos hd' (fun h => ¬s.early h)
    (run.mono fun h _ hn => ?_) (fun q hq => ?_)
  · have he := not_not.mp hn
    change rejects P (δ/2) h (F.answer δ h)
    unfold OptimalFamily.answer
    dsimp only
    rw [ite_eq_left he]
    exact he.2
  have hp := F.pos q hq
  let G := EveryPrefix (fun t => InRegion (δ/4) t q)
  have hcov : 1 - δ/4 ≤ mean s.rule q (fun h => eventValue (G h)) :=
    common_confidence hK hp.1 _ h4
  have bound (h) (hr : s.Finished h) :
      eventValue (¬s.early h ∧ ¬P.good q (F.answer δ h)) ≤
        δ/4 * joint q h + (1 - eventValue (G h)) := by
    have hn := mul_nonneg h4.le (show 0 ≤ joint q h from
      prod_nonneg fun a _ => capital_nn hK hp.1 a h)
    have hg : 0 ≤ 1 - eventValue (G h) := sub_nonneg.mpr (ev_range _).2
    by_cases hb : ¬s.early h ∧ ¬P.good q (F.answer δ h)
    · rw [show eventValue (¬s.early h ∧ ¬P.good q (F.answer δ h)) = 1 by
        simp [eventValue,hb]]
      by_cases hi : G h
      · obtain ⟨_,_,_,_,_,_,_,_,done⟩ := hr
        have hc : tally h = recoveryCounts P (risk δ) := by
          rcases done with ⟨_,_,he⟩|⟨_,ht,_⟩
          · exact (hb.1 he).elim
          simpa only [s,OptimalFamily.stages,max_eq_right hh] using ht
        have hreg : InRegion (δ/4) h q := by
          simpa using (everyPrefix_iff _ _).mp hi 0 (Nat.zero_le _)
        have hex := ready q hq h hc hreg
        have hr' : rejects P (δ/4) h (F.answer δ h) := by
          unfold OptimalFamily.answer
          dsimp only
          rw [ite_eq_right hb.1,dite_eq_left hex]
          exact hex.choose_spec
        have hx := (a2_cross_mul_iff_ratio_on_pos h4
          (jointLikelihood_pos (q := q) (h := h) fun a y _ => hp.2 a y)).mp (hr' q ⟨hq,hb.2⟩)
        rw [mul_comm]
        exact ((div_le_iff₀ h4).mp hx).trans (le_add_of_nonneg_right hg)
      simpa [eventValue,hi] using hn
    simpa only [eventValue,ite_eq_right hb] using add_nonneg hn hg
  have ht := mean_on_leaves hp.1 run bound
  change mean s.rule q _ ≤ _
  refine ht.trans ?_
  rw [mean_add,mean_mul,mean_sub,mean_const _ hp.1]
  have hj := mul_le_of_le_one_right h4.le (stopped_joint hK hp.1 s.rule)
  change δ/4 * mean s.rule q (joint q) + (1 - mean s.rule q (fun h => eventValue (G h))) ≤ δ/2
  linarith

/-- A single deterministic family of experiments, with no true-kernel
argument, is uniformly correct for all sufficiently small positive risks.
The optimization input consists only of attained model optima. The proof
constructs the menu, confidence bands, sampling tree, checkpoint, capped
recovery and default. In particular, no oracle for a successful run, error
probability, or cost bound is an input. -/
theorem a3_constructive_asymptotically_optimal_algorithm [Fintype R]
    (F : OptimalFamily P) (hK : 1 ≤ K) :
    (∀ᶠ δ in 𝓝[>] (0 : ℝ), Correct (buildA3Rule F δ) δ) ∧
      ∀ p ∈ P.models, Tendsto (fun δ => expected (buildA3Rule F δ) p / Real.log (1/δ))
        (𝓝[>] 0) (𝓝 (1 / F.rate p)) := by
  have hc := a3_uniform_correct F hK
  refine ⟨hc,fun p hp => ?_⟩
  have hw : Tendsto (fun δ => 2 * F.slack (risk δ)) (𝓝[>] 0) (𝓝 0) := by
    simpa only [OptimalFamily.slack,mul_zero] using (tendsto_const_nhds (x := (2 : ℝ))).mul
      (band_width_zero A K F.μ (OptimalFamily.priceFloor P))
  refine a3_first_order_asymptotic_exact_limit (buildA3Rule F) hK (F.pos p hp) hp F.pos
    F.finite (fun r _ => F.alt r) (F.best p hp) (F.gap p hp) hc hw
    (c := fun δ => F.pilot (risk δ)) (F.calibration hp) ?_ ?_
  · exact Eventually.of_forall fun _ =>
      ⟨_,F.mem_menu ⟨p,hp⟩,(F.optimum_spec ⟨p,hp⟩).2.2⟩
  filter_upwards [risk_top.eventually_ge_atTop 2,pilot_fits] with δ hh hf
  exact (F.stages_run hh hf).mono fun _ hr => F.finished_phased hh hr

end Optimality

end

def routeCost (x : ℕ) := min (3 + 2*x) (8 + x)

theorem a3_route_switch_witness :
    routeCost 4 = 11 ∧ 3 + 2*4 < 8 + 4 ∧
    routeCost 5 = 13 ∧ 3 + 2*5 = 8 + 5 ∧
    routeCost 8 = 16 ∧ 8 + 8 < 3 + 2*8 := by decide

end AlayaFormal.Stage5FrontierClosures.PrerequisiteMultianswerExploration
end
