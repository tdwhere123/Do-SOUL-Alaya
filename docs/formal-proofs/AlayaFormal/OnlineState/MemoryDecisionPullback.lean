module

public import AlayaFormal.OnlineState.LinearPullbackClosure
public import AlayaFormal.OnlineState.HilbertQuantization
public import Mathlib.Data.Matrix.Basic
public import Mathlib.Order.Interval.Finset.Nat

@[expose] public section

/-!
# Old-Memory Reuse Criteria, Policy-Test Regret Sandwich, and Non-Diagonal Hilbert Stability

Formalizes Volume I §3.3 (**Theorem 2E(1)–(3)**, Eqs. 4.1l–4.1m), Volume III Part I §C.6, and
Volume IV **Counterexamples C60(a)–(b), C62**:

1. **Theorem 2E(1) & Counterexample C62**:
   - Necessary and sufficient linear criteria `g ∈ col(B)` (`B *ᵥ c = g`) for recovering a new
     task test `p · g` from old memory coordinates `z = p ᵥ* B` across `p ∈ Simplex n`, even
     allowing arbitrary nonlinear or discontinuous decoders `ψ : (Fin r → ℝ) → ℝ`.
   - Necessary and sufficient subspace invariance `K'(col(B)) ⊆ col(B)` (`K' * B = B * M'`) for
     recovering unnormalized successor coordinates `p ᵥ* (K' * B)` and branch probabilities.
   - **Counterexample C62**: passive observational indistinguishability of two candidate mechanisms
     `θ₁, θ₂` across arbitrary passive histories while diverging (`1` vs `0`) on an untested
     intervention `a*`.
2. **Theorem 2E(2) & Counterexamples C60(a)–(b)**:
   - Two-sided policy-test seminorm regret sandwich (`|V*(p) - V*(q)| ≤ d_F(p, q)`, cross-policy
     regret `≤ 2 d_F(p, q)`, and merged-state minimax lower bounds `≥ d / 4` randomized,
     `≥ d / 2` deterministic).
   - Basis condition-number bound `|(p - q) · f| ≤ C δ + 2 ξ`, rare-branch conditioning error
     amplification `|N_p / q_p - N_q / q_q| ≤ 2 (C_e δ + 2 ξ_e) / β_e`, **Counterexample C60(a)**
     (`d_TV = ε → 1` jump under positive-probability conditioning), and **Counterexample C60(b)**
     (empty root separator `S_root = ∅` losing composability under monotonic internal addition).
   - Finite-horizon AIS coupling recursion `e_H = η`, `e_t = δ_t + (1 - δ_t) e_{t+1}` with closed
     form `1 - (1 - η) ∏_{j=t}^{H-1} (1 - δ_j)`, additive bound `η + ∑_{j=t}^{H-1} δ_j`, optimal
     value approximation `|V_t*(x) - V̂_t*(φ_t x)| ≤ e_t`, and lifted regret `≤ min 1 (2 e_0)`.
3. **Theorem 2E(3) (Eqs. 4.1l–4.1m)**:
   - Exact common positive output support `J_+` and Birkhoff–Hilbert non-expansiveness /
     model-mismatch perturbation bound `D_H(p K, q K̂) ≤ D_H(p, q) + ξ` for general non-diagonal
     non-negative transition-observation kernels, plus multi-step trajectory stability.

Module cohesion note: all three sections formalize the three clauses of Theorem 2E (Vol. I §3.3,
Vol. III §C.6) and its tightness counterexamples C60(a)–(b), C62 over shared finite probability,
total-variation, and Birkhoff–Hilbert primitives.
-/

namespace AlayaFormal.OnlineState.MemoryDecisionPullback

/-! ## Section 1: Theorem 2E(1) — Linear Reuse Criteria, Nonlinear Impossibility, and C62 -/

/-- Probability simplex `Δ_{n+1}` on `Fin (n + 1)`. -/
def Simplex (n : ℕ) : Set (Fin (n + 1) → ℝ) :=
  {p | (∀ i, 0 ≤ p i) ∧ ∑ i, p i = 1}

/-- Finite-dimensional Fredholm alternative for column spaces over `ℝ`: either `g ∈ col(B)` or
there exists a left-null vector `v` (`v ᵥ* B = 0`) separating `g` (`∑ i, v i * g i ≠ 0`). -/
theorem exists_orthog_of_not_in_col {m r : ℕ}
    (B : Matrix (Fin m) (Fin r) ℝ) (g : Fin m → ℝ) :
    (∃ c : Fin r → ℝ, B.mulVec c = g) ∨
      (∃ v : Fin m → ℝ, B.vecMul v = 0 ∧ ∑ i, v i * g i ≠ 0) := by
  induction r generalizing g with
  | zero =>
    by_cases hg : g = 0
    · left
      refine ⟨Fin.elim0, ?_⟩
      ext i
      simp [hg, Matrix.mulVec, dotProduct]
    · right
      refine ⟨g, ?_, ?_⟩
      · ext j
        exact Fin.elim0 j
      · intro hsum
        have ⟨i₀, hi₀⟩ : ∃ i₀ : Fin m, g i₀ ≠ 0 := by
          by_contra hall
          push Not at hall
          apply hg
          ext i
          exact hall i
        have hpos : 0 < g i₀ * g i₀ := mul_self_pos.mpr hi₀
        have hle : g i₀ * g i₀ ≤ ∑ i : Fin m, g i * g i :=
          Finset.single_le_sum (fun i _ ↦ mul_self_nonneg (g i)) (Finset.mem_univ i₀)
        linarith
  | succ r ih =>
    let B₀ : Matrix (Fin m) (Fin r) ℝ := fun i j ↦ B i j.castSucc
    let b : Fin m → ℝ := fun i ↦ B i (Fin.last r)
    have hmul_ext : ∀ (c₀ : Fin r → ℝ) (α : ℝ) (i : Fin m),
        B.mulVec (Fin.lastCases α c₀) i = B₀.mulVec c₀ i + b i * α := by
      intro c₀ α i
      simp only [Matrix.mulVec, dotProduct, Fin.sum_univ_castSucc,
        Fin.lastCases_castSucc, Fin.lastCases_last, B₀, b]
    have hvec_ext : ∀ (v : Fin m → ℝ),
        B₀.vecMul v = 0 → (∑ i, v i * b i = 0) → B.vecMul v = 0 := by
      intro v hv₀ hvb
      ext j
      refine Fin.lastCases ?_ (fun j₀ ↦ ?_) j
      · change ∑ i, v i * b i = 0
        exact hvb
      · change (B₀.vecMul v) j₀ = 0
        rw [hv₀]
        rfl
    rcases ih B₀ b with ⟨d, hd⟩ | ⟨u, huB₀, hub⟩
    · rcases ih B₀ g with ⟨c₀, hc₀⟩ | ⟨v, hvB₀, hvg⟩
      · left
        refine ⟨Fin.lastCases 0 c₀, ?_⟩
        ext i
        rw [hmul_ext, hc₀]
        ring
      · right
        have hvb : ∑ i, v i * b i = 0 := by
          change dotProduct v b = 0
          rw [← hd, Matrix.dotProduct_mulVec, hvB₀]
          simp [dotProduct]
        exact ⟨v, hvec_ext v hvB₀ hvb, hvg⟩
    · let α : ℝ := (∑ i, u i * g i) / (∑ i, u i * b i)
      let g' : Fin m → ℝ := fun i ↦ g i - b i * α
      have hug' : ∑ i, u i * g' i = 0 := by
        have hsplit : ∑ i, u i * g' i = (∑ i, u i * g i) - (∑ i, u i * b i) * α := by
          dsimp only [g']
          simp_rw [mul_sub, ← mul_assoc]
          rw [Finset.sum_sub_distrib, ← Finset.sum_mul]
        rw [hsplit]
        dsimp only [α]
        rw [mul_div_cancel₀ _ hub, sub_self]
      rcases ih B₀ g' with ⟨c₀, hc₀⟩ | ⟨w, hwB₀, hwg'⟩
      · left
        refine ⟨Fin.lastCases α c₀, ?_⟩
        ext i
        rw [hmul_ext, hc₀]
        dsimp only [g']
        ring
      · right
        let β : ℝ := (∑ i, w i * b i) / (∑ i, u i * b i)
        let v : Fin m → ℝ := fun i ↦ w i - β * u i
        have hvB₀ : B₀.vecMul v = 0 := by
          ext j
          change ∑ i, (w i - β * u i) * B₀ i j = 0
          simp_rw [sub_mul, mul_assoc]
          rw [Finset.sum_sub_distrib, ← Finset.mul_sum]
          have hwj : ∑ i, w i * B₀ i j = 0 := congrFun hwB₀ j
          have huj : ∑ i, u i * B₀ i j = 0 := congrFun huB₀ j
          rw [hwj, huj]
          ring
        have hvb : ∑ i, v i * b i = 0 := by
          dsimp only [v]
          simp_rw [sub_mul, mul_assoc]
          rw [Finset.sum_sub_distrib, ← Finset.mul_sum]
          dsimp only [β]
          rw [div_mul_cancel₀ _ hub, sub_self]
        have hvg : ∑ i, v i * g i ≠ 0 := by
          have hcalc : ∑ i, v i * g i = ∑ i, w i * g' i := by
            have hg_eq : ∀ i, g i = g' i + b i * α := fun i ↦ by dsimp only [g']; ring
            calc ∑ i, v i * g i
                = ∑ i, v i * (g' i + b i * α) := by
                    refine Finset.sum_congr rfl (fun i _ ↦ ?_)
                    rw [hg_eq i]
              _ = (∑ i, v i * g' i) + (∑ i, v i * b i) * α := by
                    simp_rw [mul_add, ← mul_assoc]
                    rw [Finset.sum_add_distrib, ← Finset.sum_mul]
              _ = ∑ i, (w i - β * u i) * g' i := by
                    rw [hvb, zero_mul, add_zero]
              _ = (∑ i, w i * g' i) - β * (∑ i, u i * g' i) := by
                    simp_rw [sub_mul, mul_assoc]
                    rw [Finset.sum_sub_distrib, ← Finset.mul_sum]
              _ = ∑ i, w i * g' i := by rw [hug', mul_zero, sub_zero]
          rw [hcalc]
          exact hwg'
        exact ⟨v, hvec_ext v hvB₀ hvb, hvg⟩

/-- **Simplex Interior Orthogonal Perturbation Witness (Vol. III §C.6)**:
When `1 ∈ col(B)` and `g ∉ col(B)`, perturbing the uniform interior distribution
`p₀ = (1/(n+1), …, 1/(n+1))` along a zero-sum left-null direction `± ε v` yields two strictly
positive probability distributions `p_+, p_- ∈ Simplex n` with identical memory coordinates
`p_+ ᵥ* B = p_- ᵥ* B` yet distinct test expectations `p_+ · g ≠ p_- · g`. -/
theorem thm2e_part1_simplex_perturbation_of_not_in_col {n r : ℕ}
    (B : Matrix (Fin (n + 1)) (Fin r) ℝ)
    (h1 : ∃ c₁ : Fin r → ℝ, B.mulVec c₁ = fun _ ↦ 1)
    {g : Fin (n + 1) → ℝ} (hg : ¬ ∃ c : Fin r → ℝ, B.mulVec c = g) :
    ∃ p_plus p_minus : Fin (n + 1) → ℝ,
      p_plus ∈ Simplex n ∧ p_minus ∈ Simplex n ∧
      (∀ i, 0 < p_plus i ∧ 0 < p_minus i) ∧
      B.vecMul p_plus = B.vecMul p_minus ∧
      (∑ i, p_plus i * g i) ≠ (∑ i, p_minus i * g i) := by
  rcases exists_orthog_of_not_in_col B g with hcol | ⟨v, hvB, hvg⟩
  · exact False.elim (hg hcol)
  rcases h1 with ⟨c₁, hc₁⟩
  have hv_sum : ∑ i : Fin (n + 1), v i = 0 := by
    calc ∑ i, v i
        = dotProduct v (B.mulVec c₁) := by
            simp only [dotProduct]
            refine Finset.sum_congr rfl (fun i _ ↦ ?_)
            rw [congrFun hc₁ i, mul_one]
      _ = dotProduct (B.vecMul v) c₁ := Matrix.dotProduct_mulVec v B c₁
      _ = 0 := by rw [hvB]; simp [dotProduct]
  let N : ℝ := (n : ℝ) + 1
  have hN_pos : 0 < N := by dsimp only [N]; positivity
  let M : ℝ := 1 + ∑ i, |v i|
  have hM_pos : 0 < M := by
    have hnn : 0 ≤ ∑ i, |v i| := Finset.sum_nonneg (fun i _ ↦ abs_nonneg (v i))
    dsimp only [M]; linarith
  let ε : ℝ := 1 / (2 * N * M)
  have hε_pos : 0 < ε := by dsimp only [ε]; positivity
  let p_plus : Fin (n + 1) → ℝ := fun i ↦ 1 / N + ε * v i
  let p_minus : Fin (n + 1) → ℝ := fun i ↦ 1 / N - ε * v i
  have hbound : ∀ i, ε * |v i| ≤ 1 / (2 * N) := by
    intro i
    have hvi : |v i| ≤ M := by
      have hle : |v i| ≤ ∑ k, |v k| :=
        Finset.single_le_sum (fun k _ ↦ abs_nonneg (v k)) (Finset.mem_univ i)
      dsimp only [M]; linarith
    calc ε * |v i|
        ≤ ε * M := mul_le_mul_of_nonneg_left hvi (le_of_lt hε_pos)
      _ = 1 / (2 * N) := by
          dsimp only [ε]
          field_simp [ne_of_gt hN_pos, ne_of_gt hM_pos]
  have hpos_both : ∀ i, 0 < p_plus i ∧ 0 < p_minus i := by
    intro i
    have hb := hbound i
    have hhalf : 0 < 1 / (2 * N) := by positivity
    have hone : 1 / N - 1 / (2 * N) = 1 / (2 * N) := by
      field_simp [ne_of_gt hN_pos]; ring
    have hneg : -(ε * |v i|) ≤ ε * v i := by
      have h1 := mul_le_mul_of_nonneg_left (neg_abs_le (v i)) (le_of_lt hε_pos)
      linarith
    have hpos_v : ε * v i ≤ ε * |v i| :=
      mul_le_mul_of_nonneg_left (le_abs_self (v i)) (le_of_lt hε_pos)
    constructor <;> dsimp only [p_plus, p_minus] <;> linarith
  have hsum_unif : ∑ _i : Fin (n + 1), (1 / N) = 1 := by
    rw [Finset.sum_const, Finset.card_univ, Fintype.card_fin, nsmul_eq_mul]
    dsimp only [N]
    push_cast
    exact mul_one_div_cancel (ne_of_gt hN_pos)
  have hp_plus_mem : p_plus ∈ Simplex n := by
    refine ⟨fun i ↦ le_of_lt (hpos_both i).1, ?_⟩
    dsimp only [p_plus]
    rw [Finset.sum_add_distrib, ← Finset.mul_sum, hsum_unif, hv_sum, mul_zero, add_zero]
  have hp_minus_mem : p_minus ∈ Simplex n := by
    refine ⟨fun i ↦ le_of_lt (hpos_both i).2, ?_⟩
    dsimp only [p_minus]
    rw [Finset.sum_sub_distrib, ← Finset.mul_sum, hsum_unif, hv_sum, mul_zero, sub_zero]
  have hcoord : B.vecMul p_plus = B.vecMul p_minus := by
    ext j
    have hvj : ∑ i, v i * B i j = 0 := congrFun hvB j
    have hdiff : (B.vecMul p_plus) j - (B.vecMul p_minus) j = 2 * ε * (∑ i, v i * B i j) := by
      simp only [Matrix.vecMul, dotProduct, p_plus, p_minus]
      rw [← Finset.sum_sub_distrib, Finset.mul_sum]
      refine Finset.sum_congr rfl (fun i _ ↦ ?_)
      ring
    rw [hvj, mul_zero] at hdiff
    linarith
  have htest_ne : (∑ i, p_plus i * g i) ≠ (∑ i, p_minus i * g i) := by
    intro heq
    have hdiff : (∑ i, p_plus i * g i) - (∑ i, p_minus i * g i) =
        2 * ε * (∑ i, v i * g i) := by
      dsimp only [p_plus, p_minus]
      rw [← Finset.sum_sub_distrib, Finset.mul_sum]
      refine Finset.sum_congr rfl (fun i _ ↦ ?_)
      ring
    have hzero : (2 * ε) * (∑ i, v i * g i) = 0 := by linarith
    exact mul_ne_zero (by linarith) hvg hzero
  exact ⟨p_plus, p_minus, hp_plus_mem, hp_minus_mem, hpos_both, hcoord, htest_ne⟩

/-- **Theorem 2E(1a) (New Test Reuse Criterion & Arbitrary Nonlinear Decoding Impossibility)**:
Assuming `1 ∈ col(B)`, a new test expectation `∑ i, p i * g i` can be decoded from `B.vecMul p`
on `Simplex n` by *some* (possibly arbitrary nonlinear or discontinuous) function `ψ`
if and only if `g ∈ col(B)` (`∃ c, B.mulVec c = g`). -/
theorem thm2e_part1_new_test_reuse_iff {n r : ℕ}
    (B : Matrix (Fin (n + 1)) (Fin r) ℝ)
    (h1 : ∃ c₁ : Fin r → ℝ, B.mulVec c₁ = fun _ ↦ 1)
    (g : Fin (n + 1) → ℝ) :
    (∃ ψ : (Fin r → ℝ) → ℝ, ∀ p ∈ Simplex n, (∑ i, p i * g i) = ψ (B.vecMul p)) ↔
      (∃ c : Fin r → ℝ, B.mulVec c = g) := by
  constructor
  · rintro ⟨ψ, hψ⟩
    by_contra hnot
    rcases thm2e_part1_simplex_perturbation_of_not_in_col B h1 hnot with
      ⟨p_plus, p_minus, hp_plus, hp_minus, _, hcoord, hne⟩
    have h1_eq := hψ p_plus hp_plus
    have h2_eq := hψ p_minus hp_minus
    rw [hcoord] at h1_eq
    exact hne (h1_eq.trans h2_eq.symm)
  · rintro ⟨c, rfl⟩
    refine ⟨fun z ↦ ∑ j, z j * c j, fun p _ ↦ ?_⟩
    simp only [Matrix.mulVec, Matrix.vecMul, dotProduct]
    simp_rw [Finset.mul_sum, Finset.sum_mul, mul_assoc]
    exact Finset.sum_comm

/-- **Theorem 2E(1b) (New Kernel Reuse Criterion)**:
Assuming `1 ∈ col(B)`, unnormalized successor coordinates `B.vecMul (K'.vecMul p)` under a new
operator kernel `K'` are uniquely determined by old memory coordinates `B.vecMul p` across
`p ∈ Simplex n` (even via arbitrary nonlinear `Φ`) if and only if `K'(col(B)) ⊆ col(B)`
(`∃ M', K' * B = B * M'`). -/
theorem thm2e_part1_new_kernel_reuse_iff {n r : ℕ}
    (B : Matrix (Fin (n + 1)) (Fin r) ℝ)
    (h1 : ∃ c₁ : Fin r → ℝ, B.mulVec c₁ = fun _ ↦ 1)
    (K' : Matrix (Fin (n + 1)) (Fin (n + 1)) ℝ) :
    (∃ Φ : (Fin r → ℝ) → (Fin r → ℝ),
        ∀ p ∈ Simplex n, B.vecMul (K'.vecMul p) = Φ (B.vecMul p)) ↔
      (∃ M' : Matrix (Fin r) (Fin r) ℝ, K' * B = B * M') := by
  constructor
  · rintro ⟨Φ, hΦ⟩
    have hcol : ∀ j : Fin r, ∃ m_j : Fin r → ℝ, B.mulVec m_j = fun i ↦ (K' * B) i j := by
      intro j
      rw [← thm2e_part1_new_test_reuse_iff B h1 (fun i ↦ (K' * B) i j)]
      refine ⟨fun z ↦ Φ z j, fun p hp ↦ ?_⟩
      have hassoc : (∑ i, p i * (K' * B) i j) = (B.vecMul (K'.vecMul p)) j := by
        rw [Matrix.vecMul_vecMul]
        rfl
      rw [hassoc, hΦ p hp]
    choose m hm using hcol
    let M' : Matrix (Fin r) (Fin r) ℝ := fun l j ↦ m j l
    refine ⟨M', ?_⟩
    ext i j
    rw [Matrix.mul_apply]
    exact (congrFun (hm j) i).symm
  · rintro ⟨M', hM'⟩
    refine ⟨fun z ↦ M'.vecMul z, fun p _ ↦ ?_⟩
    rw [Matrix.vecMul_vecMul, hM', ← Matrix.vecMul_vecMul]

/-- Under `B.mulVec c₁ = 1` and `K' * B = B * M'`, the branch occurrence probability
`∑ i, (K'.vecMul p) i` is also recovered linearly from `z = B.vecMul p` as `z ⬝ᵥ (M' *ᵥ c₁)`. -/
theorem thm2e_part1_branch_prob_recovery {n r : ℕ}
    (B : Matrix (Fin (n + 1)) (Fin r) ℝ)
    {c₁ : Fin r → ℝ} (hc₁ : B.mulVec c₁ = fun _ ↦ 1)
    {K' : Matrix (Fin (n + 1)) (Fin (n + 1)) ℝ}
    {M' : Matrix (Fin r) (Fin r) ℝ} (hM' : K' * B = B * M')
    (p : Fin (n + 1) → ℝ) :
    (∑ i, (K'.vecMul p) i) = ∑ j, (B.vecMul p) j * (M'.mulVec c₁) j := by
  have h1 : (∑ i, (K'.vecMul p) i) = dotProduct (K'.vecMul p) (B.mulVec c₁) := by
    rw [hc₁]
    simp [dotProduct]
  rw [h1, Matrix.dotProduct_mulVec, Matrix.vecMul_vecMul, hM',
    ← Matrix.vecMul_vecMul, ← Matrix.dotProduct_mulVec]
  rfl

/-- Passive action (`false`) outcome likelihood in Counterexample C62: both mechanisms `θ₁ = false`
and `θ₂ = true` emit binary passive observations uniformly (`1/2` per step). -/
noncomputable def c62PassiveLikelihood (_θ : Bool) (hist : List Bool) : ℝ :=
  (1 / 2 : ℝ) ^ hist.length

/-- Expected payoff in Counterexample C62 under passive action `false` vs untested intervention
`a* = true`: identical (`1/2`) passively, diverging (`1` vs `0`) under `a*`. -/
noncomputable def c62ExpectedPayoff (θ : Bool) (act : Bool) : ℝ :=
  match act with
  | false => 1 / 2
  | true => if θ then 0 else 1

/-- **Counterexample C62 (Passive Indistinguishability vs Untested Intervention Divergence)**:
Two candidate mechanisms `θ₁ = false, θ₂ = true` induce identical likelihoods (ratio `1`) and leave
any prior `π₀ ∈ (0, 1)` strictly unchanged under Bayes updating across every passive observation
history `hist`, while diverging (`1` vs `0`) on the untested intervention `a* = true`; hence every
passive-history estimator `est : List Bool → ℝ` suffers worst-mechanism error `≥ 1 / 2`. -/
theorem c62_passive_indistinguishability (hist : List Bool) {π₀ : ℝ}
    (hπ₀_pos : 0 < π₀) (hπ₀_lt : π₀ < 1) (est : List Bool → ℝ) :
    c62PassiveLikelihood false hist = c62PassiveLikelihood true hist ∧
    c62PassiveLikelihood false hist / c62PassiveLikelihood true hist = 1 ∧
    (π₀ * c62PassiveLikelihood false hist) /
        (π₀ * c62PassiveLikelihood false hist + (1 - π₀) * c62PassiveLikelihood true hist) = π₀ ∧
    c62ExpectedPayoff false false = c62ExpectedPayoff true false ∧
    c62ExpectedPayoff false true = 1 ∧
    c62ExpectedPayoff true true = 0 ∧
    ∃ θ : Bool, 1 / 2 ≤ |est hist - c62ExpectedPayoff θ true| := by
  have hL_pos : 0 < c62PassiveLikelihood true hist := by
    dsimp only [c62PassiveLikelihood]; positivity
  have hden_pos : 0 < π₀ * c62PassiveLikelihood true hist +
      (1 - π₀) * c62PassiveLikelihood true hist := by nlinarith
  refine ⟨rfl, div_self (ne_of_gt hL_pos), ?_, rfl, rfl, rfl, ?_⟩
  · change (π₀ * c62PassiveLikelihood true hist) /
      (π₀ * c62PassiveLikelihood true hist + (1 - π₀) * c62PassiveLikelihood true hist) = π₀
    field_simp [ne_of_gt hden_pos, ne_of_gt hL_pos]
    ring
  · by_cases hhalf : est hist ≤ 1 / 2
    · refine ⟨false, ?_⟩
      change 1 / 2 ≤ |est hist - 1|
      rw [abs_of_nonpos (by linarith)]
      linarith
    · refine ⟨true, ?_⟩
      change 1 / 2 ≤ |est hist - 0|
      rw [sub_zero, abs_of_nonneg (by linarith)]
      linarith

/-! ## Section 2: Theorem 2E(2) — Regret Sandwich, Conditioning Amplification, C60, and AIS -/

/-- Linear pairing `p · f = ∑ i, p i * f i` of state distribution `p` with value test `f`. -/
def testExpect {n : ℕ} (p f : Fin n → ℝ) : ℝ :=
  ∑ i, p i * f i

/-- Policy-test seminorm distance `d_F(p, q) = max_{f ∈ F} |∑ i, (p i - q i) * f i|`. -/
noncomputable def testSeminorm {n : ℕ} (F : Finset (Fin n → ℝ)) (hF : F.Nonempty)
    (p q : Fin n → ℝ) : ℝ :=
  F.sup' hF (fun f ↦ |∑ i, (p i - q i) * f i|)

/-- Optimal policy value `V*(p) = max_{f ∈ F} (p · f)` over finite test family `F`. -/
noncomputable def optTestValue {n : ℕ} (F : Finset (Fin n → ℝ)) (hF : F.Nonempty)
    (p : Fin n → ℝ) : ℝ :=
  F.sup' hF (fun f ↦ testExpect p f)

theorem abs_testExpect_sub_le_testSeminorm {n : ℕ} {F : Finset (Fin n → ℝ)} (hF : F.Nonempty)
    (p q : Fin n → ℝ) {f : Fin n → ℝ} (hf : f ∈ F) :
    |testExpect p f - testExpect q f| ≤ testSeminorm F hF p q := by
  have heq : testExpect p f - testExpect q f = ∑ i, (p i - q i) * f i := by
    dsimp only [testExpect]
    rw [← Finset.sum_sub_distrib]
    refine Finset.sum_congr rfl (fun i _ ↦ ?_)
    ring
  rw [heq]
  exact Finset.le_sup' (fun g ↦ |∑ i, (p i - q i) * g i|) hf

/-- **Theorem 2E(2a-i) (Optimal Value Lipschitz Bound in `d_F`)**:
`|V*(p) - V*(q)| ≤ d_F(p, q)`. -/
theorem thm2e_part2_optValue_diff_le {n : ℕ} (F : Finset (Fin n → ℝ)) (hF : F.Nonempty)
    (p q : Fin n → ℝ) :
    |optTestValue F hF p - optTestValue F hF q| ≤ testSeminorm F hF p q :=
  abs_sup'_sub_sup'_le F hF (fun _ hf ↦ abs_testExpect_sub_le_testSeminorm hF p q hf)

/-- **Theorem 2E(2a-ii) (Cross-Policy Transfer Regret Upper Bound)**:
Applying `q`'s optimal policy `f_q ∈ F` (`q · f_q = V*(q)`) on true state `p` incurs regret
`V*(p) - p · f_q ≤ 2 d_F(p, q)`. -/
theorem thm2e_part2_cross_policy_regret_le {n : ℕ} (F : Finset (Fin n → ℝ)) (hF : F.Nonempty)
    (p q : Fin n → ℝ) {f_q : Fin n → ℝ} (hf_q_mem : f_q ∈ F)
    (hf_q_opt : testExpect q f_q = optTestValue F hF q) :
    optTestValue F hF p - testExpect p f_q ≤ 2 * testSeminorm F hF p q := by
  rcases Finset.exists_mem_eq_sup' hF (fun f ↦ testExpect p f) with ⟨f_p, hf_p_mem, hf_p_opt⟩
  have h1 : testExpect p f_p - testExpect q f_p ≤ testSeminorm F hF p q :=
    (abs_le.mp (abs_testExpect_sub_le_testSeminorm hF p q hf_p_mem)).2
  have h2 : testExpect q f_p ≤ testExpect q f_q := by
    rw [hf_q_opt]
    exact Finset.le_sup' (fun f ↦ testExpect q f) hf_p_mem
  have h3 : testExpect q f_q - testExpect p f_q ≤ testSeminorm F hF p q := by
    have habs := abs_testExpect_sub_le_testSeminorm hF p q hf_q_mem
    linarith [(abs_le.mp habs).1]
  change F.sup' hF (fun f ↦ testExpect p f) - testExpect p f_q ≤ _
  rw [hf_p_opt]
  linarith

/-- **Theorem 2E(2a-iii) (Merged-State Minimax Lower Bound — Randomized & Deterministic)**:
If two states `p, q` merged by the same summary satisfy `p · f - q · f = d ≥ 0`, then in the
two-action task `{execute f, take fixed benchmark c = (p · f + q · f) / 2}`, any summary-based
randomized action probability `θ ∈ [0, 1]` suffers worst-state regret `≥ d / 4`, and any
deterministic choice `θ ∈ {0, 1}` suffers worst-state regret `≥ d / 2`. -/
theorem thm2e_part2_merged_minimax_regret_randomized {n : ℕ}
    (p q f : Fin n → ℝ) {d θ : ℝ}
    (hd : testExpect p f - testExpect q f = d) (hd_nn : 0 ≤ d)
    (_hθ0 : 0 ≤ θ) (_hθ1 : θ ≤ 1) :
    let c := (testExpect p f + testExpect q f) / 2
    let regP := max (testExpect p f) c - (θ * testExpect p f + (1 - θ) * c)
    let regQ := max (testExpect q f) c - (θ * testExpect q f + (1 - θ) * c)
    d / 4 ≤ max regP regQ := by
  intro c regP regQ
  have hpc : max (testExpect p f) c = testExpect p f :=
    max_eq_left (by dsimp only [c]; linarith)
  have hqc : max (testExpect q f) c = c :=
    max_eq_right (by dsimp only [c]; linarith)
  have hregP : regP = (1 - θ) * (d / 2) := by
    dsimp only [regP]; rw [hpc]; dsimp only [c]; rw [← hd]; ring
  have hregQ : regQ = θ * (d / 2) := by
    dsimp only [regQ]; rw [hqc]; dsimp only [c]; rw [← hd]; ring
  have hsum : regP + regQ = d / 2 := by linarith
  have hle1 : regP ≤ max regP regQ := le_max_left _ _
  have hle2 : regQ ≤ max regP regQ := le_max_right _ _
  linarith

theorem thm2e_part2_merged_minimax_regret_deterministic {n : ℕ}
    (p q f : Fin n → ℝ) {d θ : ℝ}
    (hd : testExpect p f - testExpect q f = d) (hd_nn : 0 ≤ d)
    (hθ_det : θ = 0 ∨ θ = 1) :
    let c := (testExpect p f + testExpect q f) / 2
    let regP := max (testExpect p f) c - (θ * testExpect p f + (1 - θ) * c)
    let regQ := max (testExpect q f) c - (θ * testExpect q f + (1 - θ) * c)
    d / 2 ≤ max regP regQ := by
  intro c regP regQ
  have hpc : max (testExpect p f) c = testExpect p f :=
    max_eq_left (by dsimp only [c]; linarith)
  have hqc : max (testExpect q f) c = c :=
    max_eq_right (by dsimp only [c]; linarith)
  rcases hθ_det with rfl | rfl
  · have hregP : regP = d / 2 := by
      dsimp only [regP]; rw [hpc]; dsimp only [c]; linarith
    linarith [le_max_left regP regQ]
  · have hregQ : regQ = d / 2 := by
      dsimp only [regQ]; rw [hqc]; dsimp only [c]; linarith
    linarith [le_max_right regP regQ]

/-- **Theorem 2E(2b-i) (Basis Condition-Number Test Error Bound)**:
If `‖p ᵥ* B - q ᵥ* B‖_∞ ≤ δ` for distributions `p, q` and `f = B *ᵥ c_f + u_f` with
`‖c_f‖₁ ≤ C` and `‖u_f‖_∞ ≤ ξ`, then `|∑ i, (p i - q i) * f i| ≤ C * δ + 2 * ξ`. -/
theorem thm2e_part2_basis_approx_test_error {m r : ℕ}
    (B : Matrix (Fin m) (Fin r) ℝ)
    {p q f u_f : Fin m → ℝ} {c_f : Fin r → ℝ} {δ C ξ : ℝ}
    (hp_nn : ∀ i, 0 ≤ p i) (hp_sum : ∑ i, p i = 1)
    (hq_nn : ∀ i, 0 ≤ q i) (hq_sum : ∑ i, q i = 1)
    (hδ : 0 ≤ δ) (hξ : 0 ≤ ξ)
    (hcoord : ∀ j, |(B.vecMul p) j - (B.vecMul q) j| ≤ δ)
    (hf : ∀ i, f i = (B.mulVec c_f) i + u_f i)
    (hc : (∑ j, |c_f j|) ≤ C)
    (hu : ∀ i, |u_f i| ≤ ξ) :
    |∑ i, (p i - q i) * f i| ≤ C * δ + 2 * ξ := by
  have hdecomp : (∑ i, (p i - q i) * f i) =
      (∑ j, ((B.vecMul p) j - (B.vecMul q) j) * c_f j) + ∑ i, (p i - q i) * u_f i := by
    calc ∑ i, (p i - q i) * f i
        = ∑ i, (p i - q i) * ((B.mulVec c_f) i + u_f i) := by
            refine Finset.sum_congr rfl (fun i _ ↦ ?_)
            rw [hf i]
      _ = (∑ i, (p i - q i) * (B.mulVec c_f) i) + ∑ i, (p i - q i) * u_f i := by
            simp_rw [mul_add]
            rw [Finset.sum_add_distrib]
      _ = (∑ j, ((B.vecMul p) j - (B.vecMul q) j) * c_f j) + ∑ i, (p i - q i) * u_f i := by
            congr 1
            simp only [Matrix.mulVec, Matrix.vecMul, dotProduct]
            simp_rw [Finset.mul_sum, ← mul_assoc]
            rw [Finset.sum_comm]
            refine Finset.sum_congr rfl (fun j _ ↦ ?_)
            rw [← Finset.sum_mul, ← Finset.sum_sub_distrib]
            refine congrArg (· * c_f j) (Finset.sum_congr rfl (fun i _ ↦ ?_))
            ring
  have hterm1 : |∑ j, ((B.vecMul p) j - (B.vecMul q) j) * c_f j| ≤ C * δ := by
    calc |∑ j, ((B.vecMul p) j - (B.vecMul q) j) * c_f j|
        ≤ ∑ j, |((B.vecMul p) j - (B.vecMul q) j) * c_f j| :=
          Finset.abs_sum_le_sum_abs _ _
      _ = ∑ j, |(B.vecMul p) j - (B.vecMul q) j| * |c_f j| := by
          refine Finset.sum_congr rfl (fun j _ ↦ abs_mul _ _)
      _ ≤ ∑ j, δ * |c_f j| :=
          Finset.sum_le_sum (fun j _ ↦ mul_le_mul_of_nonneg_right (hcoord j) (abs_nonneg _))
      _ = δ * ∑ j, |c_f j| := by rw [← Finset.mul_sum]
      _ ≤ δ * C := mul_le_mul_of_nonneg_left hc hδ
      _ = C * δ := mul_comm _ _
  have hterm2 : |∑ i, (p i - q i) * u_f i| ≤ 2 * ξ := by
    have hl1 : (∑ i, |p i - q i|) ≤ 2 := by
      calc ∑ i, |p i - q i|
          ≤ ∑ i, (p i + q i) := by
            refine Finset.sum_le_sum (fun i _ ↦ ?_)
            rw [abs_le]
            constructor <;> linarith [hp_nn i, hq_nn i]
        _ = (∑ i, p i) + (∑ i, q i) := Finset.sum_add_distrib
        _ = 2 := by linarith
    calc |∑ i, (p i - q i) * u_f i|
        ≤ ∑ i, |(p i - q i) * u_f i| := Finset.abs_sum_le_sum_abs _ _
      _ = ∑ i, |p i - q i| * |u_f i| := by
          refine Finset.sum_congr rfl (fun i _ ↦ abs_mul _ _)
      _ ≤ ∑ i, |p i - q i| * ξ :=
          Finset.sum_le_sum (fun i _ ↦ mul_le_mul_of_nonneg_left (hu i) (abs_nonneg _))
      _ = (∑ i, |p i - q i|) * ξ := by rw [← Finset.sum_mul]
      _ ≤ 2 * ξ := mul_le_mul_of_nonneg_right hl1 hξ
  rw [hdecomp]
  exact le_trans (abs_add_le _ _) (add_le_add hterm1 hterm2)

/-- Uniform family bound `d_F(p, q) ≤ C * δ + 2 * ξ` under approximate basis decomposition. -/
theorem thm2e_part2_basis_approx_seminorm_le {m r : ℕ}
    (B : Matrix (Fin m) (Fin r) ℝ)
    (F : Finset (Fin m → ℝ)) (hF : F.Nonempty)
    {p q : Fin m → ℝ} {δ C ξ : ℝ}
    (hp_nn : ∀ i, 0 ≤ p i) (hp_sum : ∑ i, p i = 1)
    (hq_nn : ∀ i, 0 ≤ q i) (hq_sum : ∑ i, q i = 1)
    (hδ : 0 ≤ δ) (hξ : 0 ≤ ξ)
    (hcoord : ∀ j, |(B.vecMul p) j - (B.vecMul q) j| ≤ δ)
    (hF_decomp : ∀ f ∈ F, ∃ (c_f : Fin r → ℝ) (u_f : Fin m → ℝ),
      (∀ i, f i = (B.mulVec c_f) i + u_f i) ∧ (∑ j, |c_f j|) ≤ C ∧ (∀ i, |u_f i| ≤ ξ)) :
    testSeminorm F hF p q ≤ C * δ + 2 * ξ := by
  unfold testSeminorm
  rw [Finset.sup'_le_iff]
  intro f hf
  rcases hF_decomp f hf with ⟨c_f, u_f, hf_eq, hc, hu⟩
  exact thm2e_part2_basis_approx_test_error B hp_nn hp_sum hq_nn hq_sum hδ hξ hcoord hf_eq hc hu

/-- **Theorem 2E(2b-ii) (Post-Conditioning Rare-Branch Coordinate Error Bound)**:
When numerator expectations `N_p, N_q` and event probabilities `q_p, q_q` satisfy
`|N_p - N_q| ≤ C_e * δ + 2 * ξ_e`, `|q_p - q_q| ≤ C_e * δ + 2 * ξ_e`, `0 ≤ N_p ≤ q_p`, and
`0 < β_e ≤ q_p, q_q`, the conditioned ratio error obeys
`|N_p / q_p - N_q / q_q| ≤ 2 * (C_e * δ + 2 * ξ_e) / β_e`. -/
theorem thm2e_part2_post_conditioning_coord_error
    {N_p N_q q_p q_q C_e δ ξ_e β_e : ℝ}
    (hNp_nn : 0 ≤ N_p) (hNp_le : N_p ≤ q_p)
    (hβ_pos : 0 < β_e) (hqp : β_e ≤ q_p) (hqq : β_e ≤ q_q)
    (hN_diff : |N_p - N_q| ≤ C_e * δ + 2 * ξ_e)
    (hq_diff : |q_p - q_q| ≤ C_e * δ + 2 * ξ_e) :
    |N_p / q_p - N_q / q_q| ≤ 2 * (C_e * δ + 2 * ξ_e) / β_e := by
  have hqp_pos : 0 < q_p := lt_of_lt_of_le hβ_pos hqp
  have hqq_pos : 0 < q_q := lt_of_lt_of_le hβ_pos hqq
  have hsplit : N_p / q_p - N_q / q_q =
      (N_p - N_q) / q_q + (N_p / q_p) * ((q_q - q_p) / q_q) := by
    field_simp [ne_of_gt hqp_pos, ne_of_gt hqq_pos]
    ring
  have hratio_nn : 0 ≤ N_p / q_p := div_nonneg hNp_nn (le_of_lt hqp_pos)
  have hratio_le : N_p / q_p ≤ 1 := (div_le_iff₀ hqp_pos).mpr (by linarith)
  have hnum_nn : 0 ≤ 2 * (C_e * δ + 2 * ξ_e) := by
    have h0 : 0 ≤ |N_p - N_q| := abs_nonneg _
    linarith
  rw [hsplit]
  calc |(N_p - N_q) / q_q + (N_p / q_p) * ((q_q - q_p) / q_q)|
      ≤ |(N_p - N_q) / q_q| + |(N_p / q_p) * ((q_q - q_p) / q_q)| := abs_add_le _ _
    _ = |N_p - N_q| / q_q + (N_p / q_p) * (|q_p - q_q| / q_q) := by
        rw [abs_mul, abs_of_nonneg hratio_nn, abs_div, abs_div, abs_of_pos hqq_pos,
          abs_sub_comm q_q q_p]
    _ ≤ |N_p - N_q| / q_q + 1 * (|q_p - q_q| / q_q) := by
        gcongr
    _ = (|N_p - N_q| + |q_p - q_q|) / q_q := by ring
    _ ≤ (2 * (C_e * δ + 2 * ξ_e)) / q_q := by
        exact (div_le_div_iff_of_pos_right hqq_pos).mpr (by linarith)
    _ ≤ 2 * (C_e * δ + 2 * ξ_e) / β_e :=
        div_le_div_of_nonneg_left hnum_nn hβ_pos hqq

/-- **Theorem 2E(2b-iii) (Derived Post-Conditioning Basis Coordinate Error from Approximate Kernel Closure)**:
Composes `thm2e_part2_basis_approx_test_error` on both `K_e *ᵥ b_j` (`j : Fin r`) and `K_e *ᵥ 1`
to **derive** the numerator bound `|N_p(j) - N_q(j)| ≤ C_e * δ + 2 * ξ_e`, the denominator bound
`|q_p - q_q| ≤ C_e * δ + 2 * ξ_e`, and `0 ≤ N_p(j) ≤ q_p`, feeding them directly into
`thm2e_part2_post_conditioning_coord_error` to bound post-conditioning memory coordinates
`|(p_post ᵥ* B)_j - (q_post ᵥ* B)_j| ≤ 2 * (C_e * δ + 2 * ξ_e) / β_e`! -/
theorem thm2e_part2_derived_post_conditioning_basis_coord_error {m r : ℕ}
    (B : Matrix (Fin m) (Fin r) ℝ)
    (K_e : Matrix (Fin m) (Fin m) ℝ)
    {p q : Fin m → ℝ}
    {a_e : Fin r → Fin r → ℝ} {u_e : Fin r → Fin m → ℝ}
    {a_one : Fin r → ℝ} {u_one : Fin m → ℝ}
    {δ C_e ξ_e β_e : ℝ}
    (hp_nn : ∀ i, 0 ≤ p i) (hp_sum : ∑ i, p i = 1)
    (hq_nn : ∀ i, 0 ≤ q i) (hq_sum : ∑ i, q i = 1)
    (hB_bounds : ∀ k j, 0 ≤ B k j ∧ B k j ≤ 1)
    (hKe_nn : ∀ i k, 0 ≤ K_e i k)
    (hδ : 0 ≤ δ) (hξ : 0 ≤ ξ_e)
    (hcoord : ∀ j, |(B.vecMul p) j - (B.vecMul q) j| ≤ δ)
    (hKb : ∀ j i, (K_e.mulVec (fun k ↦ B k j)) i = (B.mulVec (a_e j)) i + u_e j i)
    (ha_e : ∀ j, (∑ l, |a_e j l|) ≤ C_e)
    (hu_e : ∀ j i, |u_e j i| ≤ ξ_e)
    (hK1 : ∀ i, (K_e.mulVec (fun _ ↦ (1 : ℝ))) i = (B.mulVec a_one) i + u_one i)
    (ha_one : (∑ l, |a_one l|) ≤ C_e)
    (hu_one : ∀ i, |u_one i| ≤ ξ_e)
    (hβ_pos : 0 < β_e)
    (hqp_lb : β_e ≤ ∑ k, (K_e.vecMul p) k)
    (hqq_lb : β_e ≤ ∑ k, (K_e.vecMul q) k) :
    let q_p := ∑ k, (K_e.vecMul p) k
    let q_q := ∑ k, (K_e.vecMul q) k
    let p_post : Fin m → ℝ := fun k ↦ (K_e.vecMul p) k / q_p
    let q_post : Fin m → ℝ := fun k ↦ (K_e.vecMul q) k / q_q
    (|q_p - q_q| ≤ C_e * δ + 2 * ξ_e) ∧
    (∀ j : Fin r,
      |(B.vecMul (K_e.vecMul p)) j - (B.vecMul (K_e.vecMul q)) j| ≤ C_e * δ + 2 * ξ_e ∧
      |(B.vecMul p_post) j - (B.vecMul q_post) j| ≤ 2 * (C_e * δ + 2 * ξ_e) / β_e) := by
  intro q_p q_q p_post q_post
  have hvec_assoc : ∀ (μ : Fin m → ℝ) (v : Fin m → ℝ),
      (∑ k, (K_e.vecMul μ) k * v k) = ∑ i, μ i * (K_e.mulVec v) i := by
    intro μ v
    simp only [Matrix.vecMul, Matrix.mulVec, dotProduct]
    simp_rw [Finset.sum_mul, Finset.mul_sum, mul_assoc]
    exact Finset.sum_comm
  have hq_diff_eq : q_p - q_q = ∑ i, (p i - q i) * (K_e.mulVec (fun _ ↦ (1 : ℝ))) i := by
    have hqp1 : q_p = ∑ i, p i * (K_e.mulVec (fun _ ↦ (1 : ℝ))) i := by
      have h := hvec_assoc p (fun _ ↦ (1 : ℝ))
      simpa only [mul_one] using h
    have hqq1 : q_q = ∑ i, q i * (K_e.mulVec (fun _ ↦ (1 : ℝ))) i := by
      have h := hvec_assoc q (fun _ ↦ (1 : ℝ))
      simpa only [mul_one] using h
    rw [hqp1, hqq1, ← Finset.sum_sub_distrib]
    refine Finset.sum_congr rfl fun i _ ↦ by ring
  have hq_diff : |q_p - q_q| ≤ C_e * δ + 2 * ξ_e := by
    rw [hq_diff_eq]
    exact thm2e_part2_basis_approx_test_error B hp_nn hp_sum hq_nn hq_sum hδ hξ hcoord
      hK1 ha_one hu_one
  refine ⟨hq_diff, fun j ↦ ?_⟩
  let N_p := (B.vecMul (K_e.vecMul p)) j
  let N_q := (B.vecMul (K_e.vecMul q)) j
  have hN_diff_eq : N_p - N_q = ∑ i, (p i - q i) * (K_e.mulVec (fun k ↦ B k j)) i := by
    have hNp1 : N_p = ∑ i, p i * (K_e.mulVec (fun k ↦ B k j)) i :=
      hvec_assoc p (fun k ↦ B k j)
    have hNq1 : N_q = ∑ i, q i * (K_e.mulVec (fun k ↦ B k j)) i :=
      hvec_assoc q (fun k ↦ B k j)
    rw [hNp1, hNq1, ← Finset.sum_sub_distrib]
    refine Finset.sum_congr rfl fun i _ ↦ by ring
  have hN_diff : |N_p - N_q| ≤ C_e * δ + 2 * ξ_e := by
    rw [hN_diff_eq]
    exact thm2e_part2_basis_approx_test_error B hp_nn hp_sum hq_nn hq_sum hδ hξ hcoord
      (hKb j) (ha_e j) (hu_e j)
  have hpK_nn : ∀ k, 0 ≤ (K_e.vecMul p) k := by
    intro k
    change 0 ≤ ∑ i, p i * K_e i k
    exact Finset.sum_nonneg fun i _ ↦ mul_nonneg (hp_nn i) (hKe_nn i k)
  have hNp_nn : 0 ≤ N_p := by
    change 0 ≤ ∑ k, (K_e.vecMul p) k * B k j
    exact Finset.sum_nonneg fun k _ ↦ mul_nonneg (hpK_nn k) (hB_bounds k j).1
  have hNp_le : N_p ≤ q_p := by
    dsimp [N_p, q_p, Matrix.vecMul, dotProduct]
    refine Finset.sum_le_sum fun k _ ↦ ?_
    calc
      (∑ i, p i * K_e i k) * B k j
        ≤ (∑ i, p i * K_e i k) * 1 :=
          mul_le_mul_of_nonneg_left (hB_bounds k j).2 (hpK_nn k)
      _ = ∑ i, p i * K_e i k := mul_one _
  have hpost_p : (B.vecMul p_post) j = N_p / q_p := by
    dsimp [p_post, N_p, Matrix.vecMul, dotProduct]
    simp_rw [div_mul_eq_mul_div, ← Finset.sum_div]
  have hpost_q : (B.vecMul q_post) j = N_q / q_q := by
    dsimp [q_post, N_q, Matrix.vecMul, dotProduct]
    simp_rw [div_mul_eq_mul_div, ← Finset.sum_div]
  refine ⟨hN_diff, ?_⟩
  rw [hpost_p, hpost_q]
  exact thm2e_part2_post_conditioning_coord_error
    hNp_nn hNp_le hβ_pos hqp_lb hqq_lb hN_diff hq_diff

/-- Three-state prior `p = (1 - ε, ε, 0)` for Counterexample C60(a). -/
def c60aPriorP (ε : ℝ) : Fin 3 → ℝ
  | ⟨0, _⟩ => 1 - ε
  | ⟨1, _⟩ => ε
  | ⟨2, _⟩ => 0

/-- Three-state prior `q = (1 - ε, 0, ε)` for Counterexample C60(a). -/
def c60aPriorQ (ε : ℝ) : Fin 3 → ℝ
  | ⟨0, _⟩ => 1 - ε
  | ⟨1, _⟩ => 0
  | ⟨2, _⟩ => ε

/-- Rare-event indicator `{1, 2} ⊆ Fin 3` for Counterexample C60(a). -/
def c60aBranch : Fin 3 → ℝ
  | ⟨0, _⟩ => 0
  | ⟨1, _⟩ => 1
  | ⟨2, _⟩ => 1

/-- **Counterexample C60(a) (Small Prior `d_TV = ε` Jumping to `d_TV = 1` After Conditioning)**:
For every `0 < ε < 1`, `p = (1 - ε, ε, 0)` and `q = (1 - ε, 0, ε)` are valid probability
distributions with `d_TV(p, q) = ε` and equal positive branch probability `ε > 0` on `{1, 2}`,
yet their Bayes posteriors `(0, 1, 0)` and `(0, 0, 1)` satisfy `d_TV(p_post, q_post) = 1`. -/
theorem c60a_rare_branch_tv_jump_to_one {ε : ℝ} (hε0 : 0 < ε) (hε1 : ε < 1) :
    (∀ i, 0 ≤ c60aPriorP ε i) ∧ (∑ i, c60aPriorP ε i = 1) ∧
    (∀ i, 0 ≤ c60aPriorQ ε i) ∧ (∑ i, c60aPriorQ ε i = 1) ∧
    tvDist Finset.univ (c60aPriorP ε) (c60aPriorQ ε) = ε ∧
    (∑ i, c60aPriorP ε i * c60aBranch i = ε) ∧
    (∑ i, c60aPriorQ ε i * c60aBranch i = ε) ∧
    tvDist Finset.univ
      (fun i ↦ (c60aPriorP ε i * c60aBranch i) / (∑ k, c60aPriorP ε k * c60aBranch k))
      (fun i ↦ (c60aPriorQ ε i * c60aBranch i) / (∑ k, c60aPriorQ ε k * c60aBranch k)) = 1 := by
  have hp_nn : ∀ i : Fin 3, 0 ≤ c60aPriorP ε i := by
    intro i; fin_cases i <;> simp [c60aPriorP] <;> linarith
  have hq_nn : ∀ i : Fin 3, 0 ≤ c60aPriorQ ε i := by
    intro i; fin_cases i <;> simp [c60aPriorQ] <;> linarith
  have hp_sum : ∑ i : Fin 3, c60aPriorP ε i = 1 := by
    rw [Fin.sum_univ_three]; simp [c60aPriorP]
  have hq_sum : ∑ i : Fin 3, c60aPriorQ ε i = 1 := by
    rw [Fin.sum_univ_three]; simp [c60aPriorQ]
  have htv_prior : tvDist Finset.univ (c60aPriorP ε) (c60aPriorQ ε) = ε := by
    unfold tvDist
    rw [Fin.sum_univ_three]
    simp only [c60aPriorP, c60aPriorQ, sub_self, abs_zero, sub_zero, zero_sub, abs_neg,
      abs_of_pos hε0]
    ring
  have hZp : ∑ i : Fin 3, c60aPriorP ε i * c60aBranch i = ε := by
    rw [Fin.sum_univ_three]; simp [c60aPriorP, c60aBranch]
  have hZq : ∑ i : Fin 3, c60aPriorQ ε i * c60aBranch i = ε := by
    rw [Fin.sum_univ_three]; simp [c60aPriorQ, c60aBranch]
  have htv_post : tvDist Finset.univ
      (fun i ↦ (c60aPriorP ε i * c60aBranch i) / (∑ k, c60aPriorP ε k * c60aBranch k))
      (fun i ↦ (c60aPriorQ ε i * c60aBranch i) / (∑ k, c60aPriorQ ε k * c60aBranch k)) = 1 := by
    simp only [hZp, hZq]
    unfold tvDist
    rw [Fin.sum_univ_three]
    simp only [c60aPriorP, c60aPriorQ, c60aBranch, mul_zero, mul_one, zero_div,
      div_self (ne_of_gt hε0)]
    norm_num
  exact ⟨hp_nn, hp_sum, hq_nn, hq_sum, htv_prior, hZp, hZq, htv_post⟩

/-- Root summary table on an empty root separator `S_root = ∅` (modeled by singleton tuple space
`Unit`) projecting an internal Boolean variable constraint `C : Finset Bool` to `{() | C ≠ ∅}`. -/
def emptyRootSummary (C : Finset Bool) : Finset Unit :=
  if C.Nonempty then {()} else ∅

/-- **Counterexample C60(b) (Empty Root Separator Non-Composability Under Internal Addition)**:
With `S_root = ∅` and forgotten internal variable `x ∈ Bool`, substructures `C₁ = {false}` (`x = 0`)
and `C₂ = {true}` (`x = 1`) have identical satisfiable root summaries `emptyRootSummary C₁ = {()} =
emptyRootSummary C₂`, yet monotonically intersecting with internal constraint `C_add = {false}`
leaves `C₁ ∩ C_add` satisfiable (`{()}`) while rendering `C₂ ∩ C_add` unsatisfiable (`∅`), so no
summary-only transition `U : Finset Unit → Finset Unit` can implement internal addition. -/
theorem c60b_empty_separator_internal_addition_noncomposable :
    let C₁ : Finset Bool := {false}
    let C₂ : Finset Bool := {true}
    let C_add : Finset Bool := {false}
    emptyRootSummary C₁ = {()} ∧
    emptyRootSummary C₂ = {()} ∧
    emptyRootSummary C₁ = emptyRootSummary C₂ ∧
    emptyRootSummary (C₁ ∩ C_add) = {()} ∧
    emptyRootSummary (C₂ ∩ C_add) = ∅ ∧
    ¬ ∃ U : Finset Unit → Finset Unit,
        U (emptyRootSummary C₁) = emptyRootSummary (C₁ ∩ C_add) ∧
        U (emptyRootSummary C₂) = emptyRootSummary (C₂ ∩ C_add) := by
  dsimp only
  have h1 : emptyRootSummary {false} = {()} := by
    simp [emptyRootSummary]
  have h2 : emptyRootSummary {true} = {()} := by
    simp [emptyRootSummary]
  have h1_add : emptyRootSummary (({false} : Finset Bool) ∩ {false}) = {()} := by
    simp [emptyRootSummary]
  have h2_add : emptyRootSummary (({true} : Finset Bool) ∩ {false}) = ∅ := by
    simp [emptyRootSummary]
  refine ⟨h1, h2, h1.trans h2.symm, h1_add, h2_add, ?_⟩
  rintro ⟨U, hU1, hU2⟩
  rw [h1, h1_add] at hU1
  rw [h2, h2_add] at hU2
  have hne : ({()} : Finset Unit) ≠ ∅ := Finset.singleton_ne_empty ()
  exact hne (hU1.symm.trans hU2)

/-! ### Finite-Horizon AIS Coupling Recursion -/

/-- Backward recursion helper for AIS multiplicative coupling error `rem = H - t` steps from `H`. -/
def aisErrRem (η : ℝ) (δ : ℕ → ℝ) (H : ℕ) : ℕ → ℝ
  | 0 => η
  | rem + 1 =>
      let t := H - (rem + 1)
      δ t + (1 - δ t) * aisErrRem η δ H rem

/-- AIS coupling error sequence `e_t` on horizon `H`: `e_H = η`,
`e_t = δ_t + (1 - δ_t) * e_{t+1}` for `t < H`. -/
def aisErr (η : ℝ) (δ : ℕ → ℝ) (H t : ℕ) : ℝ :=
  aisErrRem η δ H (H - t)

@[simp]
theorem aisErr_at_horizon (η : ℝ) (δ : ℕ → ℝ) (H : ℕ) :
    aisErr η δ H H = η := by
  simp [aisErr, aisErrRem]

theorem aisErr_step (η : ℝ) (δ : ℕ → ℝ) {H t : ℕ} (ht : t < H) :
    aisErr η δ H t = δ t + (1 - δ t) * aisErr η δ H (t + 1) := by
  unfold aisErr
  have hsub : H - t = (H - (t + 1)) + 1 := by omega
  have ht_eq : H - ((H - (t + 1)) + 1) = t := by omega
  rw [hsub, aisErrRem, ht_eq]

/-- **Theorem 2E(2c-i) (Closed Form of Finite-Horizon AIS Coupling Recursion)**:
For `t ≤ H`, `aisErr η δ H t = 1 - (1 - η) * ∏ j ∈ Finset.Ico t H, (1 - δ j)`. -/
theorem thm2e_part2_aisErr_closed_form (η : ℝ) (δ : ℕ → ℝ) {H t : ℕ} (ht : t ≤ H) :
    aisErr η δ H t = 1 - (1 - η) * ∏ j ∈ Finset.Ico t H, (1 - δ j) := by
  suffices hrem : ∀ rem ≤ H,
      aisErr η δ H (H - rem) = 1 - (1 - η) * ∏ j ∈ Finset.Ico (H - rem) H, (1 - δ j) by
    have h := hrem (H - t) (Nat.sub_le H t)
    rwa [Nat.sub_sub_self ht] at h
  intro rem
  induction rem with
  | zero =>
    intro _
    simp [aisErr_at_horizon]
  | succ rem ih =>
    intro hle
    have hlt : H - (rem + 1) < H := by omega
    have hsucc : H - (rem + 1) + 1 = H - rem := by omega
    rw [aisErr_step η δ hlt, hsucc, ih (by omega)]
    have hIco : Finset.Ico (H - (rem + 1)) H =
        insert (H - (rem + 1)) (Finset.Ico (H - rem) H) := by
      ext j
      simp only [Finset.mem_Ico, Finset.mem_insert]
      omega
    have hnotmem : H - (rem + 1) ∉ Finset.Ico (H - rem) H := by
      simp only [Finset.mem_Ico]; omega
    rw [hIco, Finset.prod_insert hnotmem]
    ring

/-- Under `η ∈ [0, 1]` and `δ_j ∈ [0, 1]` on `[t, H)`, `aisErr η δ H t ∈ [0, 1]`. -/
theorem aisErr_bounds {η : ℝ} {δ : ℕ → ℝ} {H t : ℕ} (ht : t ≤ H)
    (hη0 : 0 ≤ η) (hη1 : η ≤ 1)
    (hδ : ∀ j ∈ Finset.Ico t H, 0 ≤ δ j ∧ δ j ≤ 1) :
    0 ≤ aisErr η δ H t ∧ aisErr η δ H t ≤ 1 := by
  rw [thm2e_part2_aisErr_closed_form η δ ht]
  have hprod_nn : 0 ≤ ∏ j ∈ Finset.Ico t H, (1 - δ j) :=
    Finset.prod_nonneg (fun j hj ↦ by linarith [(hδ j hj).2])
  have hprod_le : (∏ j ∈ Finset.Ico t H, (1 - δ j)) ≤ 1 := by
    have hmem : ∀ s : Finset ℕ, (∀ j ∈ s, 0 ≤ 1 - δ j ∧ 1 - δ j ≤ 1) →
        (∏ j ∈ s, (1 - δ j)) ≤ 1 := by
      intro s
      refine Finset.cons_induction_on s (by simp) (fun a s' ha ih hs ↦ ?_)
      rw [Finset.prod_cons]
      have ha_b := hs a (Finset.mem_cons_self a s')
      have hs'_b : ∀ j ∈ s', 0 ≤ 1 - δ j ∧ 1 - δ j ≤ 1 :=
        fun j hj ↦ hs j (Finset.mem_cons.mpr (Or.inr hj))
      have hprod_s' : 0 ≤ ∏ j ∈ s', (1 - δ j) :=
        Finset.prod_nonneg (fun j hj ↦ (hs'_b j hj).1)
      nlinarith [ih hs'_b]
    exact hmem (Finset.Ico t H) (fun j hj ↦ ⟨by linarith [(hδ j hj).2], by linarith [(hδ j hj).1]⟩)
  have hmul_nn : 0 ≤ (1 - η) * ∏ j ∈ Finset.Ico t H, (1 - δ j) :=
    mul_nonneg (by linarith) hprod_nn
  have hmul_le : (1 - η) * (∏ j ∈ Finset.Ico t H, (1 - δ j)) ≤ 1 * 1 :=
    mul_le_mul (by linarith) hprod_le hprod_nn (by linarith)
  constructor <;> linarith

/-- **Theorem 2E(2c-ii) (Additive Upper Bound on AIS Coupling Error)**:
For `t ≤ H`, `η ∈ [0, 1]`, and `δ_j ∈ [0, 1]`, `aisErr η δ H t ≤ η + ∑ j ∈ Finset.Ico t H, δ j`. -/
theorem thm2e_part2_aisErr_additive_le {η : ℝ} {δ : ℕ → ℝ} {H t : ℕ} (ht : t ≤ H)
    (hη0 : 0 ≤ η) (hη1 : η ≤ 1)
    (hδ : ∀ j ∈ Finset.Ico t H, 0 ≤ δ j ∧ δ j ≤ 1) :
    aisErr η δ H t ≤ η + ∑ j ∈ Finset.Ico t H, δ j := by
  suffices hrem : ∀ rem ≤ H,
      (∀ j ∈ Finset.Ico (H - rem) H, 0 ≤ δ j ∧ δ j ≤ 1) →
      aisErr η δ H (H - rem) ≤ η + ∑ j ∈ Finset.Ico (H - rem) H, δ j by
    have heq : H - (H - t) = t := Nat.sub_sub_self ht
    have h := hrem (H - t) (Nat.sub_le H t) (by rwa [heq])
    rwa [heq] at h
  intro rem
  induction rem with
  | zero =>
    intro _ _
    simp [aisErr_at_horizon]
  | succ rem ih =>
    intro hle hδ_rem
    set s := H - (rem + 1)
    have hs_lt : s < H := by omega
    have hs_succ : s + 1 = H - rem := by omega
    have hIco : Finset.Ico s H = insert s (Finset.Ico (H - rem) H) := by
      ext j; simp only [Finset.mem_Ico, Finset.mem_insert]; omega
    have hnotmem : s ∉ Finset.Ico (H - rem) H := by
      simp only [Finset.mem_Ico]; omega
    have hs_mem : s ∈ Finset.Ico s H := by simp [Finset.mem_Ico, hs_lt]
    have hδs : 0 ≤ δ s ∧ δ s ≤ 1 := hδ_rem s hs_mem
    have hδ_sub : ∀ j ∈ Finset.Ico (H - rem) H, 0 ≤ δ j ∧ δ j ≤ 1 := by
      intro j hj
      exact hδ_rem j (by rw [hIco]; exact Finset.mem_insert_of_mem hj)
    have he_bounds := aisErr_bounds (by omega : H - rem ≤ H) hη0 hη1 hδ_sub
    have hih := ih (by omega) hδ_sub
    rw [aisErr_step η δ hs_lt, hs_succ, hIco, Finset.sum_insert hnotmem]
    have hstep : (1 - δ s) * aisErr η δ H (H - rem) ≤ 1 * aisErr η δ H (H - rem) :=
      mul_le_mul_of_nonneg_right (by linarith [hδs.1]) he_bounds.1
    linarith

/-- Finite-horizon concrete decision model paired with an approximate information-state (AIS)
abstraction `(φ_t, P̂_t, ĝ)` sharing admissible action sets `admAct t (φ_t x)`. -/
structure FiniteHorizonAIS (X Z Act : Type*) [Fintype X] [Fintype Z] [DecidableEq Z] where
  H : ℕ
  φ : ℕ → X → Z
  admAct : ℕ → Z → Finset Act
  admAct_nonempty : ∀ t z, (admAct t z).Nonempty
  P : ℕ → X → Act → X → ℝ
  P_nonneg : ∀ t x a x', 0 ≤ P t x a x'
  P_sum_one : ∀ t x a, ∑ x', P t x a x' = 1
  Phat : ℕ → Z → Act → Z → ℝ
  Phat_nonneg : ∀ t z a z', 0 ≤ Phat t z a z'
  Phat_sum_one : ∀ t z a, ∑ z', Phat t z a z' = 1
  g : X → ℝ
  g_bounds : ∀ x, 0 ≤ g x ∧ g x ≤ 1
  ghat : Z → ℝ
  ghat_bounds : ∀ z, 0 ≤ ghat z ∧ ghat z ≤ 1

/-- Pushforward next-summary distribution `((φ_{t+1})_# P_t(· | x, a))(z')`. -/
def FiniteHorizonAIS.pushforwardP {X Z Act : Type*} [Fintype X] [Fintype Z] [DecidableEq Z]
    (M : FiniteHorizonAIS X Z Act) (t : ℕ) (x : X) (a : Act) (z' : Z) : ℝ :=
  ∑ x' ∈ Finset.univ.filter (fun x' ↦ M.φ (t + 1) x' = z'), M.P t x a x'

/-- Single-step maximal-coupling expectation bound: if `V ∈ [0, 1]`, `V̂ ∈ [0, 1]`,
`|V(x') - V̂(φ'(x'))| ≤ e` (`e ∈ [0, 1]`), and `d_TV((φ')_# P, P̂) ≤ δ`, then
`|∑ x', P(x') V(x') - ∑ z', P̂(z') V̂(z')| ≤ δ + (1 - δ) * e`. -/
theorem ais_one_step_coupling_bound {X Z : Type*} [Fintype X] [Fintype Z] [DecidableEq Z]
    (φ' : X → Z) {P : X → ℝ} {Phat : Z → ℝ} {V : X → ℝ} {Vhat : Z → ℝ} {δ e : ℝ}
    (hP_nn : ∀ x', 0 ≤ P x') (hP_sum : ∑ x', P x' = 1)
    (hPhat_nn : ∀ z', 0 ≤ Phat z') (hPhat_sum : ∑ z', Phat z' = 1)
    (hV : ∀ x', 0 ≤ V x' ∧ V x' ≤ 1)
    (hVhat : ∀ z', 0 ≤ Vhat z' ∧ Vhat z' ≤ 1)
    (he0 : 0 ≤ e) (he1 : e ≤ 1)
    (hdiff : ∀ x', |V x' - Vhat (φ' x')| ≤ e)
    (htv : tvDist Finset.univ
      (fun z' ↦ ∑ x' ∈ Finset.univ.filter (fun x' ↦ φ' x' = z'), P x') Phat ≤ δ) :
    |(∑ x', P x' * V x') - (∑ z', Phat z' * Vhat z')| ≤ δ + (1 - δ) * e := by
  let μ : Z → ℝ := fun z' ↦ ∑ x' ∈ Finset.univ.filter (fun x' ↦ φ' x' = z'), P x'
  have hμ_nn : ∀ z', 0 ≤ μ z' := fun z' ↦ Finset.sum_nonneg (fun x' _ ↦ hP_nn x')
  have hμ_sum : ∑ z', μ z' = 1 := by
    dsimp only [μ]
    rw [Finset.sum_fiberwise Finset.univ φ' P]
    exact hP_sum
  let Vbar : Z → ℝ := fun z' ↦
    if μ z' = 0 then Vhat z'
    else (∑ x' ∈ Finset.univ.filter (fun x' ↦ φ' x' = z'), P x' * V x') / μ z'
  have hfiber_mul : ∀ z', μ z' * Vbar z' =
      ∑ x' ∈ Finset.univ.filter (fun x' ↦ φ' x' = z'), P x' * V x' := by
    intro z'
    dsimp only [Vbar]
    split_ifs with hz
    · rw [hz, zero_mul]
      have hall_zero : ∀ x' ∈ Finset.univ.filter (fun x' ↦ φ' x' = z'), P x' = 0 :=
        (Finset.sum_eq_zero_iff_of_nonneg (fun x' _ ↦ hP_nn x')).mp hz
      exact (Finset.sum_eq_zero (fun x' hx' ↦ by rw [hall_zero x' hx', zero_mul])).symm
    · have hpos : 0 < μ z' := lt_of_le_of_ne (hμ_nn z') (Ne.symm hz)
      exact mul_div_cancel₀ _ (ne_of_gt hpos)
  have hexp_eq : (∑ x', P x' * V x') = ∑ z', μ z' * Vbar z' := by
    rw [← Finset.sum_fiberwise Finset.univ φ' (fun x' ↦ P x' * V x')]
    refine Finset.sum_congr rfl (fun z' _ ↦ (hfiber_mul z').symm)
  have hVbar_bounds : ∀ z', 0 ≤ Vbar z' ∧ Vbar z' ≤ 1 := by
    intro z'
    dsimp only [Vbar]
    split_ifs with hz
    · exact hVhat z'
    · have hpos : 0 < μ z' := lt_of_le_of_ne (hμ_nn z') (Ne.symm hz)
      constructor
      · exact div_nonneg (Finset.sum_nonneg (fun x' _ ↦ mul_nonneg (hP_nn x') (hV x').1))
          (le_of_lt hpos)
      · rw [div_le_iff₀ hpos, one_mul]
        exact Finset.sum_le_sum (fun x' _ ↦ by
          calc P x' * V x' ≤ P x' * 1 := mul_le_mul_of_nonneg_left (hV x').2 (hP_nn x')
            _ = P x' := mul_one _)
  have hVbar_diff : ∀ z', |Vbar z' - Vhat z'| ≤ e := by
    intro z'
    dsimp only [Vbar]
    split_ifs with hz
    · simpa using he0
    · have hpos : 0 < μ z' := lt_of_le_of_ne (hμ_nn z') (Ne.symm hz)
      have hsub : (∑ x' ∈ Finset.univ.filter (fun x' ↦ φ' x' = z'), P x' * V x') / μ z' -
          Vhat z' = (∑ x' ∈ Finset.univ.filter (fun x' ↦ φ' x' = z'),
            P x' * (V x' - Vhat (φ' x'))) / μ z' := by
        have hnum : (∑ x' ∈ Finset.univ.filter (fun x' ↦ φ' x' = z'), P x' * V x') -
            μ z' * Vhat z' = ∑ x' ∈ Finset.univ.filter (fun x' ↦ φ' x' = z'),
              P x' * (V x' - Vhat (φ' x')) := by
          dsimp only [μ]
          rw [Finset.sum_mul, ← Finset.sum_sub_distrib]
          refine Finset.sum_congr rfl (fun x' hx' ↦ ?_)
          rw [(Finset.mem_filter.mp hx').2]
          ring
        rw [div_sub' (ne_of_gt hpos), hnum]
      rw [hsub, abs_div, abs_of_pos hpos, div_le_iff₀ hpos]
      calc |∑ x' ∈ Finset.univ.filter (fun x' ↦ φ' x' = z'), P x' * (V x' - Vhat (φ' x'))|
          ≤ ∑ x' ∈ Finset.univ.filter (fun x' ↦ φ' x' = z'), |P x' * (V x' - Vhat (φ' x'))| :=
            Finset.abs_sum_le_sum_abs _ _
        _ ≤ ∑ x' ∈ Finset.univ.filter (fun x' ↦ φ' x' = z'), P x' * e := by
            refine Finset.sum_le_sum (fun x' _ ↦ ?_)
            rw [abs_mul, abs_of_nonneg (hP_nn x')]
            exact mul_le_mul_of_nonneg_left (hdiff x') (hP_nn x')
        _ = e * μ z' := by rw [← Finset.sum_mul, mul_comm]
  let m : Z → ℝ := fun z' ↦ min (μ z') (Phat z')
  let d_tv : ℝ := tvDist Finset.univ μ Phat
  have hm_nn : ∀ z', 0 ≤ m z' := fun z' ↦ le_min (hμ_nn z') (hPhat_nn z')
  have hmin_id : ∀ z', μ z' + Phat z' - 2 * m z' = |μ z' - Phat z'| := by
    intro z'
    dsimp only [m]
    rcases le_total (μ z') (Phat z') with hle | hle
    · rw [min_eq_left hle, abs_of_nonpos (by linarith)]; ring
    · rw [min_eq_right hle, abs_of_nonneg (by linarith)]; ring
  have hm_sum : ∑ z', m z' = 1 - d_tv := by
    have hsum_id : ∑ z', (μ z' + Phat z' - 2 * m z') = 2 * d_tv := by
      calc ∑ z', (μ z' + Phat z' - 2 * m z')
          = ∑ z', |μ z' - Phat z'| := Finset.sum_congr rfl (fun z' _ ↦ hmin_id z')
        _ = 2 * d_tv := by dsimp only [d_tv, tvDist]; ring
    have hexpand : ∑ z', (μ z' + Phat z' - 2 * m z') = 2 - 2 * ∑ z', m z' := by
      rw [Finset.sum_sub_distrib, Finset.sum_add_distrib, ← Finset.mul_sum, hμ_sum, hPhat_sum]
      ring
    linarith
  have hsplit_z : (∑ z', μ z' * Vbar z') - (∑ z', Phat z' * Vhat z') =
      (∑ z', m z' * (Vbar z' - Vhat z')) +
        ((∑ z', (μ z' - m z') * Vbar z') - (∑ z', (Phat z' - m z') * Vhat z')) := by
    simp_rw [← Finset.sum_sub_distrib, ← Finset.sum_add_distrib]
    refine Finset.sum_congr rfl (fun z' _ ↦ ?_)
    ring
  have hpart1 : |∑ z', m z' * (Vbar z' - Vhat z')| ≤ (1 - d_tv) * e := by
    calc |∑ z', m z' * (Vbar z' - Vhat z')|
        ≤ ∑ z', |m z' * (Vbar z' - Vhat z')| := Finset.abs_sum_le_sum_abs _ _
      _ ≤ ∑ z', m z' * e := by
          refine Finset.sum_le_sum (fun z' _ ↦ ?_)
          rw [abs_mul, abs_of_nonneg (hm_nn z')]
          exact mul_le_mul_of_nonneg_left (hVbar_diff z') (hm_nn z')
      _ = (1 - d_tv) * e := by rw [← Finset.sum_mul, hm_sum]
  have hA_nn : 0 ≤ ∑ z', (μ z' - m z') * Vbar z' :=
    Finset.sum_nonneg (fun z' _ ↦ mul_nonneg (by dsimp [m]; linarith [min_le_left (μ z') (Phat z')])
      (hVbar_bounds z').1)
  have hA_le : (∑ z', (μ z' - m z') * Vbar z') ≤ d_tv := by
    calc ∑ z', (μ z' - m z') * Vbar z'
        ≤ ∑ z', (μ z' - m z') * 1 := Finset.sum_le_sum (fun z' _ ↦
          mul_le_mul_of_nonneg_left (hVbar_bounds z').2
            (by dsimp [m]; linarith [min_le_left (μ z') (Phat z')]))
      _ = d_tv := by simp_rw [mul_one]; rw [Finset.sum_sub_distrib, hμ_sum, hm_sum]; ring
  have hB_nn : 0 ≤ ∑ z', (Phat z' - m z') * Vhat z' :=
    Finset.sum_nonneg (fun z' _ ↦ mul_nonneg (by dsimp [m]; linarith [min_le_right (μ z') (Phat z')])
      (hVhat z').1)
  have hB_le : (∑ z', (Phat z' - m z') * Vhat z') ≤ d_tv := by
    calc ∑ z', (Phat z' - m z') * Vhat z'
        ≤ ∑ z', (Phat z' - m z') * 1 := Finset.sum_le_sum (fun z' _ ↦
          mul_le_mul_of_nonneg_left (hVhat z').2
            (by dsimp [m]; linarith [min_le_right (μ z') (Phat z')]))
      _ = d_tv := by simp_rw [mul_one]; rw [Finset.sum_sub_distrib, hPhat_sum, hm_sum]; ring
  have hpart2 : |(∑ z', (μ z' - m z') * Vbar z') - (∑ z', (Phat z' - m z') * Vhat z')| ≤ d_tv := by
    rw [abs_le]; constructor <;> linarith
  rw [hexp_eq, hsplit_z]
  have hcomb := le_trans (abs_add_le _ _) (add_le_add hpart1 hpart2)
  have hmono : (1 - d_tv) * e + d_tv ≤ δ + (1 - δ) * e := by
    have h1 : 0 ≤ 1 - e := by linarith
    have h2 : d_tv ≤ δ := htv
    nlinarith
  exact le_trans hcomb hmono

/-- Concrete backward Bellman optimal value `rem = H - t` steps from horizon `M.H`. -/
noncomputable def FiniteHorizonAIS.vStarRem {X Z Act : Type*}
    [Fintype X] [Fintype Z] [DecidableEq Z]
    (M : FiniteHorizonAIS X Z Act) : ℕ → X → ℝ
  | 0, x => M.g x
  | rem + 1, x =>
      let t := M.H - (rem + 1)
      (M.admAct t (M.φ t x)).sup' (M.admAct_nonempty t (M.φ t x))
        (fun a ↦ ∑ x', M.P t x a x' * M.vStarRem rem x')

/-- Abstract backward Bellman optimal value `rem = H - t` steps from horizon `M.H`. -/
noncomputable def FiniteHorizonAIS.vHatStarRem {X Z Act : Type*}
    [Fintype X] [Fintype Z] [DecidableEq Z]
    (M : FiniteHorizonAIS X Z Act) : ℕ → Z → ℝ
  | 0, z => M.ghat z
  | rem + 1, z =>
      let t := M.H - (rem + 1)
      (M.admAct t z).sup' (M.admAct_nonempty t z)
        (fun a ↦ ∑ z', M.Phat t z a z' * M.vHatStarRem rem z')

/-- Abstract policy evaluation `rem = H - t` steps from horizon `M.H`. -/
noncomputable def FiniteHorizonAIS.vHatPiRem {X Z Act : Type*}
    [Fintype X] [Fintype Z] [DecidableEq Z]
    (M : FiniteHorizonAIS X Z Act) (π : ℕ → Z → Act) : ℕ → Z → ℝ
  | 0, z => M.ghat z
  | rem + 1, z =>
      let t := M.H - (rem + 1)
      ∑ z', M.Phat t z (π t z) z' * M.vHatPiRem π rem z'

/-- Concrete value of lifted abstract policy `x ↦ π t (φ_t x)` `rem = H - t` steps from `M.H`. -/
noncomputable def FiniteHorizonAIS.vLiftedPiRem {X Z Act : Type*}
    [Fintype X] [Fintype Z] [DecidableEq Z]
    (M : FiniteHorizonAIS X Z Act) (π : ℕ → Z → Act) : ℕ → X → ℝ
  | 0, x => M.g x
  | rem + 1, x =>
      let t := M.H - (rem + 1)
      ∑ x', M.P t x (π t (M.φ t x)) x' * M.vLiftedPiRem π rem x'

/-- Concrete optimal value `V_t*(x)` at time `t ≤ M.H`. -/
noncomputable def FiniteHorizonAIS.VStar {X Z Act : Type*}
    [Fintype X] [Fintype Z] [DecidableEq Z]
    (M : FiniteHorizonAIS X Z Act) (t : ℕ) (x : X) : ℝ :=
  M.vStarRem (M.H - t) x

/-- Abstract optimal value `V̂_t*(z)` at time `t ≤ M.H`. -/
noncomputable def FiniteHorizonAIS.VHatStar {X Z Act : Type*}
    [Fintype X] [Fintype Z] [DecidableEq Z]
    (M : FiniteHorizonAIS X Z Act) (t : ℕ) (z : Z) : ℝ :=
  M.vHatStarRem (M.H - t) z

/-- Abstract value `V̂_t^π(z)` of abstract Markov policy `π` at time `t ≤ M.H`. -/
noncomputable def FiniteHorizonAIS.VHatPi {X Z Act : Type*}
    [Fintype X] [Fintype Z] [DecidableEq Z]
    (M : FiniteHorizonAIS X Z Act) (π : ℕ → Z → Act) (t : ℕ) (z : Z) : ℝ :=
  M.vHatPiRem π (M.H - t) z

/-- True concrete value `V_t^{π ∘ φ}(x)` of lifted abstract policy `π` at time `t ≤ M.H`. -/
noncomputable def FiniteHorizonAIS.VLiftedPi {X Z Act : Type*}
    [Fintype X] [Fintype Z] [DecidableEq Z]
    (M : FiniteHorizonAIS X Z Act) (π : ℕ → Z → Act) (t : ℕ) (x : X) : ℝ :=
  M.vLiftedPiRem π (M.H - t) x

theorem FiniteHorizonAIS.vStarRem_bounds {X Z Act : Type*}
    [Fintype X] [Fintype Z] [DecidableEq Z]
    (M : FiniteHorizonAIS X Z Act) (rem : ℕ) (x : X) :
    0 ≤ M.vStarRem rem x ∧ M.vStarRem rem x ≤ 1 := by
  induction rem generalizing x with
  | zero => exact M.g_bounds x
  | succ rem ih =>
    simp only [vStarRem]
    set t := M.H - (rem + 1)
    have ⟨a₀, ha₀⟩ := M.admAct_nonempty t (M.φ t x)
    constructor
    · refine le_trans ?_ (Finset.le_sup' (fun a ↦ ∑ x', M.P t x a x' * M.vStarRem rem x') ha₀)
      exact Finset.sum_nonneg (fun x' _ ↦ mul_nonneg (M.P_nonneg t x a₀ x') (ih x').1)
    · rw [Finset.sup'_le_iff]
      intro a _
      calc ∑ x', M.P t x a x' * M.vStarRem rem x'
          ≤ ∑ x', M.P t x a x' * 1 :=
            Finset.sum_le_sum (fun x' _ ↦ mul_le_mul_of_nonneg_left (ih x').2 (M.P_nonneg t x a x'))
        _ = 1 := by simp_rw [mul_one]; exact M.P_sum_one t x a

theorem FiniteHorizonAIS.vHatStarRem_bounds {X Z Act : Type*}
    [Fintype X] [Fintype Z] [DecidableEq Z]
    (M : FiniteHorizonAIS X Z Act) (rem : ℕ) (z : Z) :
    0 ≤ M.vHatStarRem rem z ∧ M.vHatStarRem rem z ≤ 1 := by
  induction rem generalizing z with
  | zero => exact M.ghat_bounds z
  | succ rem ih =>
    simp only [vHatStarRem]
    set t := M.H - (rem + 1)
    let a₀ := (M.admAct_nonempty t z).choose
    have ha₀ : a₀ ∈ M.admAct t z := (M.admAct_nonempty t z).choose_spec
    constructor
    · refine le_trans ?_ (Finset.le_sup' (fun a ↦ ∑ z', M.Phat t z a z' * M.vHatStarRem rem z') ha₀)
      exact Finset.sum_nonneg (fun z' _ ↦ mul_nonneg (M.Phat_nonneg t z a₀ z') (ih z').1)
    · rw [Finset.sup'_le_iff]
      intro a _
      calc ∑ z', M.Phat t z a z' * M.vHatStarRem rem z'
          ≤ ∑ z', M.Phat t z a z' * 1 :=
            Finset.sum_le_sum (fun z' _ ↦
              mul_le_mul_of_nonneg_left (ih z').2 (M.Phat_nonneg t z a z'))
        _ = 1 := by simp_rw [mul_one]; exact M.Phat_sum_one t z a

theorem FiniteHorizonAIS.vHatPiRem_bounds {X Z Act : Type*}
    [Fintype X] [Fintype Z] [DecidableEq Z]
    (M : FiniteHorizonAIS X Z Act) (π : ℕ → Z → Act) (rem : ℕ) (z : Z) :
    0 ≤ M.vHatPiRem π rem z ∧ M.vHatPiRem π rem z ≤ 1 := by
  induction rem generalizing z with
  | zero => exact M.ghat_bounds z
  | succ rem ih =>
    simp only [vHatPiRem]
    set t := M.H - (rem + 1)
    constructor
    · exact Finset.sum_nonneg (fun z' _ ↦ mul_nonneg (M.Phat_nonneg t z (π t z) z') (ih z').1)
    · calc ∑ z', M.Phat t z (π t z) z' * M.vHatPiRem π rem z'
          ≤ ∑ z', M.Phat t z (π t z) z' * 1 :=
            Finset.sum_le_sum (fun z' _ ↦
              mul_le_mul_of_nonneg_left (ih z').2 (M.Phat_nonneg t z (π t z) z'))
        _ = 1 := by simp_rw [mul_one]; exact M.Phat_sum_one t z (π t z)

theorem FiniteHorizonAIS.vLiftedPiRem_bounds {X Z Act : Type*}
    [Fintype X] [Fintype Z] [DecidableEq Z]
    (M : FiniteHorizonAIS X Z Act) (π : ℕ → Z → Act) (rem : ℕ) (x : X) :
    0 ≤ M.vLiftedPiRem π rem x ∧ M.vLiftedPiRem π rem x ≤ 1 := by
  induction rem generalizing x with
  | zero => exact M.g_bounds x
  | succ rem ih =>
    simp only [vLiftedPiRem]
    set t := M.H - (rem + 1)
    constructor
    · exact Finset.sum_nonneg (fun x' _ ↦
        mul_nonneg (M.P_nonneg t x (π t (M.φ t x)) x') (ih x').1)
    · calc ∑ x', M.P t x (π t (M.φ t x)) x' * M.vLiftedPiRem π rem x'
          ≤ ∑ x', M.P t x (π t (M.φ t x)) x' * 1 :=
            Finset.sum_le_sum (fun x' _ ↦
              mul_le_mul_of_nonneg_left (ih x').2 (M.P_nonneg t x (π t (M.φ t x)) x'))
        _ = 1 := by simp_rw [mul_one]; exact M.P_sum_one t x (π t (M.φ t x))

/-- **Theorem 2E(2c-iii) (Finite-Horizon AIS Optimal Value Bound)**:
Under step pushforward TV bounds `≤ δ_t` and terminal reward error `≤ η`,
`|V_t*(x) - V̂_t*(φ_t x)| ≤ aisErr η δ M.H t` for all `t ≤ M.H` and `x : X`. -/
theorem thm2e_part2_ais_opt_value_bound {X Z Act : Type*}
    [Fintype X] [Fintype Z] [DecidableEq Z]
    (M : FiniteHorizonAIS X Z Act) {η : ℝ} {δ : ℕ → ℝ}
    (hη0 : 0 ≤ η) (hη1 : η ≤ 1)
    (hδ_bounds : ∀ j < M.H, 0 ≤ δ j ∧ δ j ≤ 1)
    (hterm : ∀ x, |M.g x - M.ghat (M.φ M.H x)| ≤ η)
    (hstep_tv : ∀ t < M.H, ∀ x, ∀ a ∈ M.admAct t (M.φ t x),
      tvDist Finset.univ (M.pushforwardP t x a) (M.Phat t (M.φ t x) a) ≤ δ t)
    {t : ℕ} (ht : t ≤ M.H) (x : X) :
    |M.VStar t x - M.VHatStar t (M.φ t x)| ≤ aisErr η δ M.H t := by
  suffices hrem : ∀ rem ≤ M.H, ∀ x,
      |M.vStarRem rem x - M.vHatStarRem rem (M.φ (M.H - rem) x)| ≤ aisErrRem η δ M.H rem by
    simpa only [FiniteHorizonAIS.VStar, FiniteHorizonAIS.VHatStar, aisErr, Nat.sub_sub_self ht]
      using hrem (M.H - t) (Nat.sub_le M.H t) x
  intro rem
  induction rem with
  | zero =>
    intro _ x
    simpa [FiniteHorizonAIS.vStarRem, FiniteHorizonAIS.vHatStarRem, aisErrRem] using hterm x
  | succ rem ih =>
    intro hle x
    simp only [FiniteHorizonAIS.vStarRem, FiniteHorizonAIS.vHatStarRem, aisErrRem]
    set s := M.H - (rem + 1)
    have hs_lt : s < M.H := by omega
    have hs_succ : s + 1 = M.H - rem := by omega
    have he_bounds : 0 ≤ aisErrRem η δ M.H rem ∧ aisErrRem η δ M.H rem ≤ 1 := by
      have hb := aisErr_bounds (by omega : M.H - rem ≤ M.H) hη0 hη1
        (fun j hj ↦ hδ_bounds j (Finset.mem_Ico.mp hj).2)
      rwa [aisErr, Nat.sub_sub_self (by omega : rem ≤ M.H)] at hb
    refine abs_sup'_sub_sup'_le (M.admAct s (M.φ s x)) (M.admAct_nonempty s (M.φ s x))
      (fun a ha ↦ ?_)
    refine ais_one_step_coupling_bound (M.φ (s + 1))
      (M.P_nonneg s x a) (M.P_sum_one s x a)
      (M.Phat_nonneg s (M.φ s x) a) (M.Phat_sum_one s (M.φ s x) a)
      (M.vStarRem_bounds rem) (M.vHatStarRem_bounds rem)
      he_bounds.1 he_bounds.2
      (fun x' ↦ by rw [hs_succ]; exact ih (by omega) x')
      (hstep_tv s hs_lt x a ha)

/-- Lifted abstract policy value approximation `|V_t^{π ∘ φ}(x) - V̂_t^π(φ_t x)| ≤ e_t`. -/
theorem thm2e_part2_ais_lifted_policy_value_bound {X Z Act : Type*}
    [Fintype X] [Fintype Z] [DecidableEq Z]
    (M : FiniteHorizonAIS X Z Act) {η : ℝ} {δ : ℕ → ℝ}
    (hη0 : 0 ≤ η) (hη1 : η ≤ 1)
    (hδ_bounds : ∀ j < M.H, 0 ≤ δ j ∧ δ j ≤ 1)
    (hterm : ∀ x, |M.g x - M.ghat (M.φ M.H x)| ≤ η)
    (hstep_tv : ∀ t < M.H, ∀ x, ∀ a ∈ M.admAct t (M.φ t x),
      tvDist Finset.univ (M.pushforwardP t x a) (M.Phat t (M.φ t x) a) ≤ δ t)
    {π : ℕ → Z → Act} (hπ_adm : ∀ t < M.H, ∀ z, π t z ∈ M.admAct t z)
    {t : ℕ} (ht : t ≤ M.H) (x : X) :
    |M.VLiftedPi π t x - M.VHatPi π t (M.φ t x)| ≤ aisErr η δ M.H t := by
  suffices hrem : ∀ rem ≤ M.H, ∀ x,
      |M.vLiftedPiRem π rem x - M.vHatPiRem π rem (M.φ (M.H - rem) x)| ≤ aisErrRem η δ M.H rem by
    simpa only [FiniteHorizonAIS.VLiftedPi, FiniteHorizonAIS.VHatPi, aisErr, Nat.sub_sub_self ht]
      using hrem (M.H - t) (Nat.sub_le M.H t) x
  intro rem
  induction rem with
  | zero =>
    intro _ x
    simpa [FiniteHorizonAIS.vLiftedPiRem, FiniteHorizonAIS.vHatPiRem, aisErrRem] using hterm x
  | succ rem ih =>
    intro hle x
    simp only [FiniteHorizonAIS.vLiftedPiRem, FiniteHorizonAIS.vHatPiRem, aisErrRem]
    set s := M.H - (rem + 1)
    have hs_lt : s < M.H := by omega
    have hs_succ : s + 1 = M.H - rem := by omega
    have he_bounds : 0 ≤ aisErrRem η δ M.H rem ∧ aisErrRem η δ M.H rem ≤ 1 := by
      have hb := aisErr_bounds (by omega : M.H - rem ≤ M.H) hη0 hη1
        (fun j hj ↦ hδ_bounds j (Finset.mem_Ico.mp hj).2)
      rwa [aisErr, Nat.sub_sub_self (by omega : rem ≤ M.H)] at hb
    refine ais_one_step_coupling_bound (M.φ (s + 1))
      (M.P_nonneg s x (π s (M.φ s x))) (M.P_sum_one s x (π s (M.φ s x)))
      (M.Phat_nonneg s (M.φ s x) (π s (M.φ s x))) (M.Phat_sum_one s (M.φ s x) (π s (M.φ s x)))
      (M.vLiftedPiRem_bounds π rem) (M.vHatPiRem_bounds π rem)
      he_bounds.1 he_bounds.2
      (fun x' ↦ by rw [hs_succ]; exact ih (by omega) x')
      (hstep_tv s hs_lt x (π s (M.φ s x)) (hπ_adm s hs_lt (M.φ s x)))

/-- Canonical greedy optimal abstract Markov policy maximizing `V̂_{t+1}*`. -/
noncomputable def FiniteHorizonAIS.optAbsPolicy {X Z Act : Type*}
    [Fintype X] [Fintype Z] [DecidableEq Z]
    (M : FiniteHorizonAIS X Z Act) (t : ℕ) (z : Z) : Act :=
  Classical.choose (Finset.exists_mem_eq_sup' (M.admAct_nonempty t z)
    (fun a ↦ ∑ z', M.Phat t z a z' * M.vHatStarRem (M.H - (t + 1)) z'))

theorem FiniteHorizonAIS.optAbsPolicy_admissible {X Z Act : Type*}
    [Fintype X] [Fintype Z] [DecidableEq Z]
    (M : FiniteHorizonAIS X Z Act) (t : ℕ) (z : Z) :
    M.optAbsPolicy t z ∈ M.admAct t z :=
  (Classical.choose_spec (Finset.exists_mem_eq_sup' (M.admAct_nonempty t z)
    (fun a ↦ ∑ z', M.Phat t z a z' * M.vHatStarRem (M.H - (t + 1)) z'))).1

theorem FiniteHorizonAIS.vHatPi_optAbsPolicy_eq {X Z Act : Type*}
    [Fintype X] [Fintype Z] [DecidableEq Z]
    (M : FiniteHorizonAIS X Z Act) (t : ℕ) (z : Z) :
    M.VHatPi M.optAbsPolicy t z = M.VHatStar t z := by
  suffices hrem : ∀ rem ≤ M.H, ∀ z, M.vHatPiRem M.optAbsPolicy rem z = M.vHatStarRem rem z by
    exact hrem (M.H - t) (Nat.sub_le M.H t) z
  intro rem
  induction rem with
  | zero =>
    intro _ z
    rfl
  | succ rem ih =>
    intro hle z
    simp only [vHatPiRem, vHatStarRem]
    set s := M.H - (rem + 1)
    have hrem_eq : M.H - (s + 1) = rem := by omega
    have hspec := (Classical.choose_spec (Finset.exists_mem_eq_sup' (M.admAct_nonempty s z)
      (fun a ↦ ∑ z', M.Phat s z a z' * M.vHatStarRem (M.H - (s + 1)) z'))).2
    have hcongr : ∑ z', M.Phat s z (M.optAbsPolicy s z) z' * M.vHatPiRem M.optAbsPolicy rem z' =
        ∑ z', M.Phat s z (M.optAbsPolicy s z) z' * M.vHatStarRem (M.H - (s + 1)) z' := by
      refine Finset.sum_congr rfl (fun z' _ ↦ ?_)
      rw [hrem_eq, ih (by omega) z']
    rw [hcongr]
    simpa only [optAbsPolicy, hrem_eq] using hspec.symm

/-- **Theorem 2E(2c-iv) (Lifted Abstract Optimal Policy Regret Bound)**:
For any admissible optimal abstract policy `π_hat` (`V̂_0^{π_hat} = V̂_0*`, witnessed by
`M.optAbsPolicy`), its true regret on any initial concrete state `x₀` satisfies
`V_0*(x₀) - V_0^{π_hat ∘ φ}(x₀) ≤ min 1 (2 * e_0) ≤ min 1 (2 * η + 2 * ∑_{j < H} δ_j)`. -/
theorem thm2e_part2_ais_lifted_regret_bound {X Z Act : Type*}
    [Fintype X] [Fintype Z] [DecidableEq Z]
    (M : FiniteHorizonAIS X Z Act) {η : ℝ} {δ : ℕ → ℝ}
    (hη0 : 0 ≤ η) (hη1 : η ≤ 1)
    (hδ_bounds : ∀ j < M.H, 0 ≤ δ j ∧ δ j ≤ 1)
    (hterm : ∀ x, |M.g x - M.ghat (M.φ M.H x)| ≤ η)
    (hstep_tv : ∀ t < M.H, ∀ x, ∀ a ∈ M.admAct t (M.φ t x),
      tvDist Finset.univ (M.pushforwardP t x a) (M.Phat t (M.φ t x) a) ≤ δ t)
    {π_hat : ℕ → Z → Act} (hπ_adm : ∀ t < M.H, ∀ z, π_hat t z ∈ M.admAct t z)
    (hπ_opt : ∀ z, M.VHatPi π_hat 0 z = M.VHatStar 0 z)
    (x₀ : X) :
    M.VStar 0 x₀ - M.VLiftedPi π_hat 0 x₀ ≤ min 1 (2 * aisErr η δ M.H 0) ∧
    min 1 (2 * aisErr η δ M.H 0) ≤ min 1 (2 * η + 2 * ∑ j ∈ Finset.Ico 0 M.H, δ j) := by
  have h1 : M.VStar 0 x₀ - M.VLiftedPi π_hat 0 x₀ ≤ 1 := by
    have hb1 := M.vStarRem_bounds (M.H - 0) x₀
    have hb2 := M.vLiftedPiRem_bounds π_hat (M.H - 0) x₀
    dsimp only [FiniteHorizonAIS.VStar, FiniteHorizonAIS.VLiftedPi]
    linarith
  have h2 : M.VStar 0 x₀ - M.VLiftedPi π_hat 0 x₀ ≤ 2 * aisErr η δ M.H 0 := by
    have hopt_err := (abs_le.mp (thm2e_part2_ais_opt_value_bound M hη0 hη1 hδ_bounds hterm
      hstep_tv (Nat.zero_le M.H) x₀)).2
    have hpi_err := (abs_le.mp (thm2e_part2_ais_lifted_policy_value_bound M hη0 hη1 hδ_bounds hterm
      hstep_tv hπ_adm (Nat.zero_le M.H) x₀)).1
    have heq := hπ_opt (M.φ 0 x₀)
    linarith
  have hadd := thm2e_part2_aisErr_additive_le (Nat.zero_le M.H) hη0 hη1
    (fun j hj ↦ hδ_bounds j (Finset.mem_Ico.mp hj).2)
  exact ⟨le_min h1 h2, min_le_min_left 1 (by linarith)⟩

/-- Support-aware single-step maximal-coupling expectation bound: requires `|V x' - V̂(φ' x')| ≤ e`
**only on positive-probability successor states** (`0 < P x'`), preventing unreachable bad states
from inflating the coupling error `e`! -/
theorem ais_one_step_coupling_bound_on_support {X Z : Type*}
    [Fintype X] [Fintype Z] [DecidableEq Z]
    (φ' : X → Z) {P : X → ℝ} {Phat : Z → ℝ} {V : X → ℝ} {Vhat : Z → ℝ} {δ e : ℝ}
    (hP_nn : ∀ x', 0 ≤ P x') (hP_sum : ∑ x', P x' = 1)
    (hPhat_nn : ∀ z', 0 ≤ Phat z') (hPhat_sum : ∑ z', Phat z' = 1)
    (hV : ∀ x', 0 ≤ V x' ∧ V x' ≤ 1)
    (hVhat : ∀ z', 0 ≤ Vhat z' ∧ Vhat z' ≤ 1)
    (he0 : 0 ≤ e) (he1 : e ≤ 1)
    (hdiff : ∀ x', 0 < P x' → |V x' - Vhat (φ' x')| ≤ e)
    (htv : tvDist Finset.univ
      (fun z' ↦ ∑ x' ∈ Finset.univ.filter (fun x' ↦ φ' x' = z'), P x') Phat ≤ δ) :
    |(∑ x', P x' * V x') - (∑ z', Phat z' * Vhat z')| ≤ δ + (1 - δ) * e := by
  classical
  let V_mod : X → ℝ := fun x' ↦ if 0 < P x' then V x' else Vhat (φ' x')
  have hV_mod_bounds : ∀ x', 0 ≤ V_mod x' ∧ V_mod x' ≤ 1 := by
    intro x'
    dsimp [V_mod]
    split_ifs
    · exact hV x'
    · exact hVhat (φ' x')
  have hV_mod_diff : ∀ x', |V_mod x' - Vhat (φ' x')| ≤ e := by
    intro x'
    dsimp [V_mod]
    split_ifs with hpos
    · exact hdiff x' hpos
    · simpa using he0
  have hsum_eq : (∑ x', P x' * V x') = ∑ x', P x' * V_mod x' := by
    refine Finset.sum_congr rfl fun x' _ ↦ ?_
    dsimp [V_mod]
    split_ifs with hpos
    · rfl
    · have h0 : P x' = 0 := le_antisymm (not_lt.mp hpos) (hP_nn x')
      rw [h0, zero_mul, zero_mul]
  rw [hsum_eq]
  exact ais_one_step_coupling_bound φ' hP_nn hP_sum hPhat_nn hPhat_sum
    hV_mod_bounds hVhat he0 he1 hV_mod_diff htv

/-- **Theorem 2E(2c-v) (Forward-Closed Reachable-Set AIS Value & Lifted Policy Bounds)**:
Given a forward-closed reachable-set family `Reach : Fin (M.H + 1) → Set X` (`S₀ ⊆ Reach 0`,
positive-probability transitions under admissible actions map `Reach t` into `Reach (t + 1)`),
requiring terminal reward error `≤ η` **only on `Reach H`** and stepwise pushforward TV `≤ δ_t`
**only on `Reach t`** suffices to guarantee `|V_t*(x) - V̂_t*(φ_t x)| ≤ e_t` and
`|V_t^{π ∘ φ}(x) - V̂_t^π(φ_t x)| ≤ e_t` on every `x ∈ Reach t` (so unreachable bad states do not
force `η = 1`)! -/
theorem thm2e_part2_reachable_ais_value_bounds {X Z Act : Type*}
    [Fintype X] [Fintype Z] [DecidableEq Z]
    (M : FiniteHorizonAIS X Z Act)
    (Reach : Fin (M.H + 1) → Set X)
    {η : ℝ} {δ : ℕ → ℝ}
    (hη0 : 0 ≤ η) (hη1 : η ≤ 1)
    (hδ_bounds : ∀ j < M.H, 0 ≤ δ j ∧ δ j ≤ 1)
    (hClosed : ∀ (t : Fin M.H), ∀ x ∈ Reach t.castSucc,
      ∀ a ∈ M.admAct t.val (M.φ t.val x), ∀ x' : X, 0 < M.P t.val x a x' → x' ∈ Reach t.succ)
    (hterm_reach : ∀ x ∈ Reach (Fin.last M.H), |M.g x - M.ghat (M.φ M.H x)| ≤ η)
    (hstep_tv_reach : ∀ (t : Fin M.H), ∀ x ∈ Reach t.castSucc,
      ∀ a ∈ M.admAct t.val (M.φ t.val x),
        tvDist Finset.univ (M.pushforwardP t.val x a) (M.Phat t.val (M.φ t.val x) a) ≤ δ t.val)
    {π : ℕ → Z → Act} (hπ_adm : ∀ t < M.H, ∀ z, π t z ∈ M.admAct t z)
    (t : Fin (M.H + 1)) {x : X} (hx : x ∈ Reach t) :
    |M.VStar t.val x - M.VHatStar t.val (M.φ t.val x)| ≤ aisErr η δ M.H t.val ∧
    |M.VLiftedPi π t.val x - M.VHatPi π t.val (M.φ t.val x)| ≤ aisErr η δ M.H t.val := by
  suffices hrem : ∀ (rem : ℕ) (hrem_le : rem ≤ M.H),
      ∀ y ∈ Reach ⟨M.H - rem, by omega⟩,
        |M.vStarRem rem y - M.vHatStarRem rem (M.φ (M.H - rem) y)| ≤ aisErrRem η δ M.H rem ∧
        |M.vLiftedPiRem π rem y - M.vHatPiRem π rem (M.φ (M.H - rem) y)| ≤ aisErrRem η δ M.H rem by
    have ht_le : t.val ≤ M.H := Nat.le_of_lt_succ t.isLt
    have ht_fin : (⟨M.H - (M.H - t.val), by omega⟩ : Fin (M.H + 1)) = t := by
      ext; simp [Nat.sub_sub_self ht_le]
    have h := hrem (M.H - t.val) (Nat.sub_le M.H t.val) x (by rwa [ht_fin])
    simpa only [FiniteHorizonAIS.VStar, FiniteHorizonAIS.VHatStar,
      FiniteHorizonAIS.VLiftedPi, FiniteHorizonAIS.VHatPi, aisErr,
      Nat.sub_sub_self ht_le] using h
  intro rem
  induction rem with
  | zero =>
    intro _ y hy
    have hlast : (⟨M.H - 0, by omega⟩ : Fin (M.H + 1)) = Fin.last M.H := by ext; simp
    rw [hlast] at hy
    have hb := hterm_reach y hy
    exact ⟨by simpa [FiniteHorizonAIS.vStarRem, FiniteHorizonAIS.vHatStarRem, aisErrRem] using hb,
           by simpa [FiniteHorizonAIS.vLiftedPiRem, FiniteHorizonAIS.vHatPiRem, aisErrRem] using hb⟩
  | succ rem ih =>
    intro hle y hy
    simp only [FiniteHorizonAIS.vStarRem, FiniteHorizonAIS.vHatStarRem,
      FiniteHorizonAIS.vLiftedPiRem, FiniteHorizonAIS.vHatPiRem, aisErrRem]
    set s := M.H - (rem + 1)
    have hs_lt : s < M.H := by omega
    have hs_succ : s + 1 = M.H - rem := by omega
    let t_fin : Fin M.H := ⟨s, hs_lt⟩
    have hy_cast : y ∈ Reach t_fin.castSucc := hy
    have he_bounds : 0 ≤ aisErrRem η δ M.H rem ∧ aisErrRem η δ M.H rem ≤ 1 := by
      have hb := aisErr_bounds (by omega : M.H - rem ≤ M.H) hη0 hη1
        (fun j hj ↦ hδ_bounds j (Finset.mem_Ico.mp hj).2)
      rwa [aisErr, Nat.sub_sub_self (by omega : rem ≤ M.H)] at hb
    have hnext_reach : ∀ a ∈ M.admAct s (M.φ s y), ∀ y' : X,
        0 < M.P s y a y' → y' ∈ Reach ⟨M.H - rem, by omega⟩ := by
      intro a ha y' hpos
      have hmem_succ := hClosed t_fin y hy_cast a ha y' hpos
      have hsucc_eq : t_fin.succ = ⟨M.H - rem, by omega⟩ := by
        ext; dsimp [t_fin]; omega
      rwa [← hsucc_eq]
    constructor
    · refine abs_sup'_sub_sup'_le (M.admAct s (M.φ s y)) (M.admAct_nonempty s (M.φ s y))
        fun a ha ↦ ?_
      refine ais_one_step_coupling_bound_on_support (M.φ (s + 1))
        (M.P_nonneg s y a) (M.P_sum_one s y a)
        (M.Phat_nonneg s (M.φ s y) a) (M.Phat_sum_one s (M.φ s y) a)
        (M.vStarRem_bounds rem) (M.vHatStarRem_bounds rem)
        he_bounds.1 he_bounds.2
        (fun y' hpos ↦ by
          rw [hs_succ]
          exact (ih (by omega) y' (hnext_reach a ha y' hpos)).1)
        (hstep_tv_reach t_fin y hy_cast a ha)
    · have ha_pi : π s (M.φ s y) ∈ M.admAct s (M.φ s y) := hπ_adm s hs_lt (M.φ s y)
      refine ais_one_step_coupling_bound_on_support (M.φ (s + 1))
        (M.P_nonneg s y (π s (M.φ s y))) (M.P_sum_one s y (π s (M.φ s y)))
        (M.Phat_nonneg s (M.φ s y) (π s (M.φ s y))) (M.Phat_sum_one s (M.φ s y) (π s (M.φ s y)))
        (M.vLiftedPiRem_bounds π rem) (M.vHatPiRem_bounds π rem)
        he_bounds.1 he_bounds.2
        (fun y' hpos ↦ by
          rw [hs_succ]
          exact (ih (by omega) y' (hnext_reach _ ha_pi y' hpos)).2)
        (hstep_tv_reach t_fin y hy_cast _ ha_pi)

/-- **Theorem 2E(2c-vi) (Forward-Closed Reachable-Set AIS Lifted Regret Theorem)**:
For any initial state set `S₀ ⊆ Reach 0`, forward-closed `Reach : Fin (M.H + 1) → Set X`,
terminal error `≤ η` only on `Reach H`, and stepwise pushforward TV `≤ δ_t` only on `Reach t`,
any admissible abstract optimal policy `π_hat` (e.g., `M.optAbsPolicy`) achieves concrete regret
`V_0*(x₀) - V_0^{π_hat ∘ φ}(x₀) ≤ min 1 (2 * e_0) ≤ min 1 (2 * η + 2 * ∑_{j < H} δ_j)` for every
`x₀ ∈ S₀`! -/
theorem thm2e_part2_reachable_ais_lifted_regret_bound {X Z Act : Type*}
    [Fintype X] [Fintype Z] [DecidableEq Z]
    (M : FiniteHorizonAIS X Z Act)
    (S₀ : Set X) (Reach : Fin (M.H + 1) → Set X)
    (hInit : S₀ ⊆ Reach 0)
    {η : ℝ} {δ : ℕ → ℝ}
    (hη0 : 0 ≤ η) (hη1 : η ≤ 1)
    (hδ_bounds : ∀ j < M.H, 0 ≤ δ j ∧ δ j ≤ 1)
    (hClosed : ∀ (t : Fin M.H), ∀ x ∈ Reach t.castSucc,
      ∀ a ∈ M.admAct t.val (M.φ t.val x), ∀ x' : X, 0 < M.P t.val x a x' → x' ∈ Reach t.succ)
    (hterm_reach : ∀ x ∈ Reach (Fin.last M.H), |M.g x - M.ghat (M.φ M.H x)| ≤ η)
    (hstep_tv_reach : ∀ (t : Fin M.H), ∀ x ∈ Reach t.castSucc,
      ∀ a ∈ M.admAct t.val (M.φ t.val x),
        tvDist Finset.univ (M.pushforwardP t.val x a) (M.Phat t.val (M.φ t.val x) a) ≤ δ t.val)
    {π_hat : ℕ → Z → Act} (hπ_adm : ∀ t < M.H, ∀ z, π_hat t z ∈ M.admAct t z)
    (hπ_opt : ∀ z, M.VHatPi π_hat 0 z = M.VHatStar 0 z)
    {x₀ : X} (hx₀ : x₀ ∈ S₀) :
    M.VStar 0 x₀ - M.VLiftedPi π_hat 0 x₀ ≤ min 1 (2 * aisErr η δ M.H 0) ∧
    min 1 (2 * aisErr η δ M.H 0) ≤ min 1 (2 * η + 2 * ∑ j ∈ Finset.Ico 0 M.H, δ j) := by
  have hx₀_reach : x₀ ∈ Reach 0 := hInit hx₀
  have h1 : M.VStar 0 x₀ - M.VLiftedPi π_hat 0 x₀ ≤ 1 := by
    have hb1 := M.vStarRem_bounds (M.H - 0) x₀
    have hb2 := M.vLiftedPiRem_bounds π_hat (M.H - 0) x₀
    dsimp only [FiniteHorizonAIS.VStar, FiniteHorizonAIS.VLiftedPi]
    linarith
  rcases thm2e_part2_reachable_ais_value_bounds M Reach hη0 hη1 hδ_bounds
      hClosed hterm_reach hstep_tv_reach hπ_adm 0 hx₀_reach with ⟨hopt_err, hpi_err⟩
  simp only [Fin.val_zero] at hopt_err hpi_err
  have h2 : M.VStar 0 x₀ - M.VLiftedPi π_hat 0 x₀ ≤ 2 * aisErr η δ M.H 0 := by
    have he1 := (abs_le.mp hopt_err).2
    have he2 := (abs_le.mp hpi_err).1
    have heq := hπ_opt (M.φ 0 x₀)
    linarith
  have hadd := thm2e_part2_aisErr_additive_le (Nat.zero_le M.H) hη0 hη1
    (fun j hj ↦ hδ_bounds j (Finset.mem_Ico.mp hj).2)
  exact ⟨le_min h1 h2, min_le_min_left 1 (by linarith)⟩

/-! ## Section 3: Theorem 2E(3) — Non-Diagonal Positive Kernel & Model-Mismatch Hilbert Stability -/

/-- Full row-kernel action `(p K)(j) = ∑ i, p i * K i j` on finite domain `α`. -/
def kernelPush {α β : Type*} [Fintype α] (p : α → ℝ) (K : α → β → ℝ) (j : β) : ℝ :=
  ∑ i : α, p i * K i j

/-- When `p` vanishes outside `I`, `(p K)(j) = ∑ i ∈ I, p i * K i j`. -/
theorem kernelPush_eq_sum_support {α β : Type*} [Fintype α] {I : Finset α} {p : α → ℝ}
    (hp_off : ∀ i, i ∉ I → p i = 0) (K : α → β → ℝ) (j : β) :
    kernelPush p K j = ∑ i ∈ I, p i * K i j :=
  (Finset.sum_subset (Finset.subset_univ I) (fun i _ hi ↦ by rw [hp_off i hi, zero_mul])).symm

/-- Positive output support `J_+ = {j | 0 < ∑ i ∈ I, p i * K i j}`. -/
noncomputable def posOutSupport {α β : Type*} [Fintype β]
    (I : Finset α) (p : α → ℝ) (K : α → β → ℝ) : Finset β :=
  Finset.univ.filter (fun j ↦ 0 < ∑ i ∈ I, p i * K i j)

/-- Pointwise congruence of `hilbertDist` on its support finset `S`. -/
theorem hilbertDist_congr_on {Ω : Type*} (S : Finset Ω) (hS : S.Nonempty)
    {p₁ p₂ q₁ q₂ : Ω → ℝ}
    (hp : ∀ ω ∈ S, p₁ ω = p₂ ω) (hq : ∀ ω ∈ S, q₁ ω = q₂ ω) :
    hilbertDist S hS p₁ q₁ = hilbertDist S hS p₂ q₂ := by
  apply le_antisymm
  · rw [hilbertDist_le_iff]
    intro ω₁ hω₁ ω₂ hω₂
    rw [hp ω₁ hω₁, hq ω₁ hω₁, hp ω₂ hω₂, hq ω₂ hω₂]
    exact sub_log_le_hilbertDist S hS p₂ q₂ hω₁ hω₂
  · rw [hilbertDist_le_iff]
    intro ω₁ hω₁ ω₂ hω₂
    rw [← hp ω₁ hω₁, ← hq ω₁ hω₁, ← hp ω₂ hω₂, ← hq ω₂ hω₂]
    exact sub_log_le_hilbertDist S hS p₁ q₁ hω₁ hω₂

/-- **Theorem 2E(3a) (Exact Common Positive Output Support Under Identical Zero Pattern)**:
If `p, q > 0` on `I` and non-negative kernels `K, K̂` share the same zero pattern on `I`, then
`j ∈ posOutSupport I p K ↔ 0 < ∑ i ∈ I, q i * K̂ i j` (and `posOutSupport I p K = posOutSupport I q K̂`). -/
theorem thm2e_part3_common_pos_output_support {α β : Type*} [Fintype β]
    {I : Finset α} {p q : α → ℝ} {K Khat : α → β → ℝ}
    (hp : ∀ i ∈ I, 0 < p i) (hq : ∀ i ∈ I, 0 < q i)
    (hK_nn : ∀ i ∈ I, ∀ j, 0 ≤ K i j)
    (hKhat_nn : ∀ i ∈ I, ∀ j, 0 ≤ Khat i j)
    (hzero : ∀ i ∈ I, ∀ j, K i j = 0 ↔ Khat i j = 0) (j : β) :
    j ∈ posOutSupport I p K ↔ 0 < ∑ i ∈ I, q i * Khat i j := by
  unfold posOutSupport
  simp only [Finset.mem_filter, Finset.mem_univ, true_and]
  constructor
  · intro hpos
    have ⟨i₀, hi₀, hKi₀⟩ : ∃ i₀ ∈ I, 0 < K i₀ j := by
      by_contra hall
      push Not at hall
      have hsum0 : ∑ i ∈ I, p i * K i j = 0 :=
        Finset.sum_eq_zero (fun i hi ↦ by
          have hz : K i j = 0 := le_antisymm (hall i hi) (hK_nn i hi j)
          rw [hz, mul_zero])
      linarith
    have hKhat_ne : Khat i₀ j ≠ 0 :=
      fun h0 ↦ ne_of_gt hKi₀ ((hzero i₀ hi₀ j).mpr h0)
    have hKhat_pos : 0 < Khat i₀ j :=
      lt_of_le_of_ne (hKhat_nn i₀ hi₀ j) (Ne.symm hKhat_ne)
    exact lt_of_lt_of_le (mul_pos (hq i₀ hi₀) hKhat_pos)
      (Finset.single_le_sum (fun i hi ↦ mul_nonneg (le_of_lt (hq i hi)) (hKhat_nn i hi j)) hi₀)
  · intro hpos
    have ⟨i₀, hi₀, hKhati₀⟩ : ∃ i₀ ∈ I, 0 < Khat i₀ j := by
      by_contra hall
      push Not at hall
      have hsum0 : ∑ i ∈ I, q i * Khat i j = 0 :=
        Finset.sum_eq_zero (fun i hi ↦ by
          have hz : Khat i j = 0 := le_antisymm (hall i hi) (hKhat_nn i hi j)
          rw [hz, mul_zero])
      linarith
    have hK_ne : K i₀ j ≠ 0 :=
      fun h0 ↦ ne_of_gt hKhati₀ ((hzero i₀ hi₀ j).mp h0)
    have hK_pos : 0 < K i₀ j :=
      lt_of_le_of_ne (hK_nn i₀ hi₀ j) (Ne.symm hK_ne)
    exact lt_of_lt_of_le (mul_pos (hp i₀ hi₀) hK_pos)
      (Finset.single_le_sum (fun i hi ↦ mul_nonneg (le_of_lt (hp i hi)) (hK_nn i hi j)) hi₀)

theorem posOutSupport_eq_of_same_zero_pattern {α β : Type*} [Fintype β]
    {I : Finset α} {p q : α → ℝ} {K Khat : α → β → ℝ}
    (hp : ∀ i ∈ I, 0 < p i) (hq : ∀ i ∈ I, 0 < q i)
    (hK_nn : ∀ i ∈ I, ∀ j, 0 ≤ K i j)
    (hKhat_nn : ∀ i ∈ I, ∀ j, 0 ≤ Khat i j)
    (hzero : ∀ i ∈ I, ∀ j, K i j = 0 ↔ Khat i j = 0) :
    posOutSupport I p K = posOutSupport I q Khat := by
  ext j
  rw [thm2e_part3_common_pos_output_support hp hq hK_nn hKhat_nn hzero j]
  simp [posOutSupport]

/-- **Theorem 2E(3b) (Relative Model-Mismatch Birkhoff–Hilbert Stability, Eq. 4.1m)**:
For general non-diagonal non-negative kernels `K, K̂` with identical zero pattern on `I` and
positive-entry log-ratio oscillation bounded by `ξ`,
`D_H(p K, q K̂) ≤ D_H(p, q) + ξ` on the common positive output support `J_+ = posOutSupport I p K`. -/
theorem thm2e_part3_hilbertDist_kernel_mismatch_le {α β : Type*} [Fintype β]
    (I : Finset α) (hI : I.Nonempty)
    {p q : α → ℝ} {K Khat : α → β → ℝ} {ξ : ℝ}
    (hp : ∀ i ∈ I, 0 < p i) (hq : ∀ i ∈ I, 0 < q i)
    (hK_nn : ∀ i ∈ I, ∀ j, 0 ≤ K i j)
    (hKhat_nn : ∀ i ∈ I, ∀ j, 0 ≤ Khat i j)
    (hzero : ∀ i ∈ I, ∀ j, K i j = 0 ↔ Khat i j = 0)
    (hJ : (posOutSupport I p K).Nonempty)
    (hosc : ∀ i₁ ∈ I, ∀ j₁, 0 < K i₁ j₁ → ∀ i₂ ∈ I, ∀ j₂, 0 < K i₂ j₂ →
      Real.log (K i₁ j₁ / Khat i₁ j₁) - Real.log (K i₂ j₂ / Khat i₂ j₂) ≤ ξ) :
    hilbertDist (posOutSupport I p K) hJ
      (fun j ↦ ∑ i ∈ I, p i * K i j)
      (fun j ↦ ∑ i ∈ I, q i * Khat i j) ≤ hilbertDist I hI p q + ξ := by
  set D := hilbertDist I hI p q
  rw [hilbertDist_le_iff]
  intro j₁ hj₁ j₂ hj₂
  set P₁ := ∑ i ∈ I, p i * K i j₁
  set Q₁ := ∑ i ∈ I, q i * Khat i j₁
  set P₂ := ∑ i ∈ I, p i * K i j₂
  set Q₂ := ∑ i ∈ I, q i * Khat i j₂
  have hP₁_pos : 0 < P₁ := (Finset.mem_filter.mp hj₁).2
  have hQ₁_pos : 0 < Q₁ :=
    (thm2e_part3_common_pos_output_support hp hq hK_nn hKhat_nn hzero j₁).mp hj₁
  have hP₂_pos : 0 < P₂ := (Finset.mem_filter.mp hj₂).2
  have hQ₂_pos : 0 < Q₂ :=
    (thm2e_part3_common_pos_output_support hp hq hK_nn hKhat_nn hzero j₂).mp hj₂
  let I₁ := I.filter (fun i ↦ 0 < K i j₁)
  let I₂ := I.filter (fun i ↦ 0 < K i j₂)
  have hP_restrict : ∀ j : β,
      (∑ i ∈ I, p i * K i j) = ∑ i ∈ I.filter (fun i ↦ 0 < K i j), p i * K i j := by
    intro j
    refine (Finset.sum_subset (Finset.filter_subset _ I) (fun i hi hnot ↦ ?_)).symm
    have hle : K i j ≤ 0 := by
      simp only [Finset.mem_filter, not_and, not_lt] at hnot
      exact hnot hi
    have hz : K i j = 0 := le_antisymm hle (hK_nn i hi j)
    rw [hz, mul_zero]
  have hQ_restrict : ∀ j : β,
      (∑ i ∈ I, q i * Khat i j) = ∑ i ∈ I.filter (fun i ↦ 0 < K i j), q i * Khat i j := by
    intro j
    refine (Finset.sum_subset (Finset.filter_subset _ I) (fun i hi hnot ↦ ?_)).symm
    have hle : K i j ≤ 0 := by
      simp only [Finset.mem_filter, not_and, not_lt] at hnot
      exact hnot hi
    have hz : Khat i j = 0 := (hzero i hi j).mp (le_antisymm hle (hK_nn i hi j))
    rw [hz, mul_zero]
  have hpair : ∀ i₁ ∈ I₁, ∀ i₂ ∈ I₂,
      (p i₁ * K i₁ j₁) * (q i₂ * Khat i₂ j₂) ≤
        Real.exp (D + ξ) * ((q i₁ * Khat i₁ j₁) * (p i₂ * K i₂ j₂)) := by
    intro i₁ hi₁ i₂ hi₂
    rcases Finset.mem_filter.mp hi₁ with ⟨hi₁I, hK₁⟩
    rcases Finset.mem_filter.mp hi₂ with ⟨hi₂I, hK₂⟩
    have hKhat₁ : 0 < Khat i₁ j₁ := lt_of_le_of_ne (hKhat_nn i₁ hi₁I j₁)
      (Ne.symm (fun h0 ↦ ne_of_gt hK₁ ((hzero i₁ hi₁I j₁).mpr h0)))
    have hKhat₂ : 0 < Khat i₂ j₂ := lt_of_le_of_ne (hKhat_nn i₂ hi₂I j₂)
      (Ne.symm (fun h0 ↦ ne_of_gt hK₂ ((hzero i₂ hi₂I j₂).mpr h0)))
    have hp₁ := hp i₁ hi₁I
    have hq₁ := hq i₁ hi₁I
    have hp₂ := hp i₂ hi₂I
    have hq₂ := hq i₂ hi₂I
    have hnum_pos : 0 < (p i₁ * K i₁ j₁) * (q i₂ * Khat i₂ j₂) := by positivity
    have hden_pos : 0 < (q i₁ * Khat i₁ j₁) * (p i₂ * K i₂ j₂) := by positivity
    have hlog_eq : Real.log (((p i₁ * K i₁ j₁) * (q i₂ * Khat i₂ j₂)) /
        ((q i₁ * Khat i₁ j₁) * (p i₂ * K i₂ j₂))) =
        (Real.log (p i₁ / q i₁) - Real.log (p i₂ / q i₂)) +
          (Real.log (K i₁ j₁ / Khat i₁ j₁) - Real.log (K i₂ j₂ / Khat i₂ j₂)) := by
      have hrat : ((p i₁ * K i₁ j₁) * (q i₂ * Khat i₂ j₂)) /
          ((q i₁ * Khat i₁ j₁) * (p i₂ * K i₂ j₂)) =
          ((p i₁ / q i₁) * (K i₁ j₁ / Khat i₁ j₁)) /
            ((p i₂ / q i₂) * (K i₂ j₂ / Khat i₂ j₂)) := by
        field_simp [ne_of_gt hq₁, ne_of_gt hq₂, ne_of_gt hp₂, ne_of_gt hKhat₁,
          ne_of_gt hKhat₂, ne_of_gt hK₂]
      rw [hrat,
        Real.log_div (ne_of_gt (by positivity)) (ne_of_gt (by positivity)),
        Real.log_mul (ne_of_gt (by positivity)) (ne_of_gt (by positivity)),
        Real.log_mul (ne_of_gt (by positivity)) (ne_of_gt (by positivity))]
      ring
    have hlog_le : Real.log (((p i₁ * K i₁ j₁) * (q i₂ * Khat i₂ j₂)) /
        ((q i₁ * Khat i₁ j₁) * (p i₂ * K i₂ j₂))) ≤ D + ξ := by
      rw [hlog_eq]
      exact add_le_add (sub_log_le_hilbertDist I hI p q hi₁I hi₂I)
        (hosc i₁ hi₁I j₁ hK₁ i₂ hi₂I j₂ hK₂)
    have hexp := Real.exp_le_exp.mpr hlog_le
    rw [Real.exp_log (div_pos hnum_pos hden_pos)] at hexp
    exact (div_le_iff₀ hden_pos).mp hexp
  have hcross : P₁ * Q₂ ≤ Real.exp (D + ξ) * (Q₁ * P₂) := by
    calc P₁ * Q₂
        = (∑ i₁ ∈ I₁, p i₁ * K i₁ j₁) * (∑ i₂ ∈ I₂, q i₂ * Khat i₂ j₂) := by
            dsimp only [P₁, Q₂, I₁, I₂]
            rw [hP_restrict j₁, hQ_restrict j₂]
      _ = ∑ i₁ ∈ I₁, ∑ i₂ ∈ I₂, (p i₁ * K i₁ j₁) * (q i₂ * Khat i₂ j₂) := by
            rw [Finset.sum_mul]
            refine Finset.sum_congr rfl (fun i₁ _ ↦ Finset.mul_sum _ _ _)
      _ ≤ ∑ i₁ ∈ I₁, ∑ i₂ ∈ I₂,
            Real.exp (D + ξ) * ((q i₁ * Khat i₁ j₁) * (p i₂ * K i₂ j₂)) :=
          Finset.sum_le_sum (fun i₁ hi₁ ↦ Finset.sum_le_sum (fun i₂ hi₂ ↦ hpair i₁ hi₁ i₂ hi₂))
      _ = Real.exp (D + ξ) * ((∑ i₁ ∈ I₁, q i₁ * Khat i₁ j₁) * (∑ i₂ ∈ I₂, p i₂ * K i₂ j₂)) := by
            rw [Finset.sum_mul, Finset.mul_sum]
            refine Finset.sum_congr rfl (fun i₁ _ ↦ ?_)
            rw [Finset.mul_sum, Finset.mul_sum]
      _ = Real.exp (D + ξ) * (Q₁ * P₂) := by
            dsimp only [Q₁, P₂, I₁, I₂]
            rw [hQ_restrict j₁, hP_restrict j₂]
  have hrat_le : (P₁ / Q₁) / (P₂ / Q₂) ≤ Real.exp (D + ξ) := by
    have heq : (P₁ / Q₁) / (P₂ / Q₂) = (P₁ * Q₂) / (Q₁ * P₂) := by
      field_simp [ne_of_gt hQ₁_pos, ne_of_gt hP₂_pos, ne_of_gt hQ₂_pos]
    rw [heq, div_le_iff₀ (mul_pos hQ₁_pos hP₂_pos)]
    exact hcross
  have hlog := Real.log_le_log (by positivity) hrat_le
  rw [Real.log_div (ne_of_gt (div_pos hP₁_pos hQ₁_pos)) (ne_of_gt (div_pos hP₂_pos hQ₂_pos)),
    Real.log_exp] at hlog
  exact hlog

/-- Full-sum `kernelPush` version of Eq. 4.1m when `p, q` vanish outside `I`. -/
theorem thm2e_part3_hilbertDist_kernelPush_mismatch_le {α β : Type*} [Fintype α] [Fintype β]
    (I : Finset α) (hI : I.Nonempty)
    {p q : α → ℝ} {K Khat : α → β → ℝ} {ξ : ℝ}
    (hp : ∀ i ∈ I, 0 < p i) (hp_off : ∀ i, i ∉ I → p i = 0)
    (hq : ∀ i ∈ I, 0 < q i) (hq_off : ∀ i, i ∉ I → q i = 0)
    (hK_nn : ∀ i ∈ I, ∀ j, 0 ≤ K i j)
    (hKhat_nn : ∀ i ∈ I, ∀ j, 0 ≤ Khat i j)
    (hzero : ∀ i ∈ I, ∀ j, K i j = 0 ↔ Khat i j = 0)
    (hJ : (posOutSupport I p K).Nonempty)
    (hosc : ∀ i₁ ∈ I, ∀ j₁, 0 < K i₁ j₁ → ∀ i₂ ∈ I, ∀ j₂, 0 < K i₂ j₂ →
      Real.log (K i₁ j₁ / Khat i₁ j₁) - Real.log (K i₂ j₂ / Khat i₂ j₂) ≤ ξ) :
    hilbertDist (posOutSupport I p K) hJ (kernelPush p K) (kernelPush q Khat) ≤
      hilbertDist I hI p q + ξ := by
  rw [hilbertDist_congr_on (posOutSupport I p K) hJ
    (fun j _ ↦ kernelPush_eq_sum_support hp_off K j)
    (fun j _ ↦ kernelPush_eq_sum_support hq_off Khat j)]
  exact thm2e_part3_hilbertDist_kernel_mismatch_le I hI hp hq hK_nn hKhat_nn hzero hJ hosc

/-- **Theorem 2E(3c) (Common Non-Diagonal Non-Negative Kernel Non-Expansiveness, Eq. 4.1l)**:
At `K̂ = K` (`ξ = 0`), `D_H(p K, q K) ≤ D_H(p, q)` on `J_+ = posOutSupport I p K`. -/
theorem thm2e_part3_hilbertDist_common_kernel_le {α β : Type*} [Fintype β]
    (I : Finset α) (hI : I.Nonempty)
    {p q : α → ℝ} {K : α → β → ℝ}
    (hp : ∀ i ∈ I, 0 < p i) (hq : ∀ i ∈ I, 0 < q i)
    (hK_nn : ∀ i ∈ I, ∀ j, 0 ≤ K i j)
    (hJ : (posOutSupport I p K).Nonempty) :
    hilbertDist (posOutSupport I p K) hJ
      (fun j ↦ ∑ i ∈ I, p i * K i j)
      (fun j ↦ ∑ i ∈ I, q i * K i j) ≤ hilbertDist I hI p q := by
  have h := thm2e_part3_hilbertDist_kernel_mismatch_le I hI hp hq hK_nn hK_nn
    (fun _ _ _ ↦ Iff.rfl) hJ (ξ := 0) (fun i₁ _ j₁ hK₁ i₂ _ j₂ hK₂ ↦ by
      rw [div_self (ne_of_gt hK₁), div_self (ne_of_gt hK₂), sub_self])
  linarith

/-- Full-sum `kernelPush` (`p K`, `q K`) version of Eq. 4.1l when `p, q` vanish outside `I`. -/
theorem thm2e_part3_hilbertDist_kernelPush_common_le {α β : Type*} [Fintype α] [Fintype β]
    (I : Finset α) (hI : I.Nonempty)
    {p q : α → ℝ} {K : α → β → ℝ}
    (hp : ∀ i ∈ I, 0 < p i) (hp_off : ∀ i, i ∉ I → p i = 0)
    (hq : ∀ i ∈ I, 0 < q i) (hq_off : ∀ i, i ∉ I → q i = 0)
    (hK_nn : ∀ i ∈ I, ∀ j, 0 ≤ K i j)
    (hJ : (posOutSupport I p K).Nonempty) :
    hilbertDist (posOutSupport I p K) hJ (kernelPush p K) (kernelPush q K) ≤
      hilbertDist I hI p q := by
  rw [hilbertDist_congr_on (posOutSupport I p K) hJ
    (fun j _ ↦ kernelPush_eq_sum_support hp_off K j)
    (fun j _ ↦ kernelPush_eq_sum_support hq_off K j)]
  exact thm2e_part3_hilbertDist_common_kernel_le I hI hp hq hK_nn hJ

/-- **Theorem 2E(3d) (Multi-Step Dynamic Non-Diagonal Kernel & Quantization Trajectory Bound)**:
Along any trajectory `(I_s, p_s, p̂_s)` (`0 ≤ s ≤ t`) where `p_{s+1} ∝ p_s K_s` on
`I_{s+1} = posOutSupport I_s p_s K_s`, `K̂_s` shares the zero pattern of `K_s` with log-ratio
oscillation `≤ ξ_s`, and projective rounding satisfies `D_H(p̂_s K̂_s, p̂_{s+1}) ≤ η_s`,
we have `D_H(p_t, p̂_t) ≤ D_H(p_0, p̂_0) + ∑_{s < t} (ξ_s + η_s)`. -/
theorem thm2e_part3_trajectory_hilbertDist_le {α : Type*} [Fintype α]
    (I : ℕ → Finset α) {p phat : ℕ → α → ℝ} {K Khat : ℕ → α → α → ℝ}
    {ξ η : ℕ → ℝ} {t : ℕ}
    (hI : ∀ s ≤ t, (I s).Nonempty)
    (hp : ∀ s ≤ t, ∀ i ∈ I s, 0 < p s i)
    (hphat : ∀ s ≤ t, ∀ i ∈ I s, 0 < phat s i)
    (hI_step : ∀ s < t, I (s + 1) = posOutSupport (I s) (p s) (K s))
    (hK_nn : ∀ s < t, ∀ i ∈ I s, ∀ j, 0 ≤ K s i j)
    (hKhat_nn : ∀ s < t, ∀ i ∈ I s, ∀ j, 0 ≤ Khat s i j)
    (hzero : ∀ s < t, ∀ i ∈ I s, ∀ j, K s i j = 0 ↔ Khat s i j = 0)
    (hosc : ∀ s < t, ∀ i₁ ∈ I s, ∀ j₁, 0 < K s i₁ j₁ → ∀ i₂ ∈ I s, ∀ j₂, 0 < K s i₂ j₂ →
      Real.log (K s i₁ j₁ / Khat s i₁ j₁) - Real.log (K s i₂ j₂ / Khat s i₂ j₂) ≤ ξ s)
    (hp_step : ∀ s < t, ∃ Z_s : ℝ, 0 < Z_s ∧
      ∀ j ∈ I (s + 1), p (s + 1) j = Z_s * ∑ i ∈ I s, p s i * K s i j)
    (hround : ∀ (s : ℕ) (hs : s < t),
      hilbertDist (I (s + 1)) (hI (s + 1) (Nat.succ_le_of_lt hs))
        (fun j ↦ ∑ i ∈ I s, phat s i * Khat s i j) (phat (s + 1)) ≤ η s) :
    hilbertDist (I t) (hI t le_rfl) (p t) (phat t) ≤
      hilbertDist (I 0) (hI 0 (Nat.zero_le t)) (p 0) (phat 0) +
        ∑ s ∈ Finset.range t, (ξ s + η s) := by
  induction t with
  | zero =>
    simp
  | succ t ih =>
    have hprev := ih
      (fun s hs ↦ hI s (Nat.le_succ_of_le hs))
      (fun s hs ↦ hp s (Nat.le_succ_of_le hs))
      (fun s hs ↦ hphat s (Nat.le_succ_of_le hs))
      (fun s hs ↦ hI_step s (Nat.lt_succ_of_lt hs))
      (fun s hs ↦ hK_nn s (Nat.lt_succ_of_lt hs))
      (fun s hs ↦ hKhat_nn s (Nat.lt_succ_of_lt hs))
      (fun s hs ↦ hzero s (Nat.lt_succ_of_lt hs))
      (fun s hs ↦ hosc s (Nat.lt_succ_of_lt hs))
      (fun s hs ↦ hp_step s (Nat.lt_succ_of_lt hs))
      (fun s hs ↦ hround s (Nat.lt_succ_of_lt hs))
    have ht_lt : t < t + 1 := Nat.lt_succ_self t
    have ht_le : t ≤ t + 1 := Nat.le_succ t
    rcases hp_step t ht_lt with ⟨Z_t, hZ_pos, hZ_eq⟩
    have hJ : (posOutSupport (I t) (p t) (K t)).Nonempty := by
      rw [← hI_step t ht_lt]
      exact hI (t + 1) le_rfl
    have hpush_p_pos : ∀ j ∈ I (t + 1), 0 < ∑ i ∈ I t, p t i * K t i j := by
      intro j hj
      rw [hI_step t ht_lt] at hj
      exact (Finset.mem_filter.mp hj).2
    have hpush_q_pos : ∀ j ∈ I (t + 1), 0 < ∑ i ∈ I t, phat t i * Khat t i j := by
      intro j hj
      rw [hI_step t ht_lt] at hj
      exact (thm2e_part3_common_pos_output_support (hp t ht_le) (hphat t ht_le)
        (hK_nn t ht_lt) (hKhat_nn t ht_lt) (hzero t ht_lt) j).mp hj
    have hscale : hilbertDist (I (t + 1)) (hI (t + 1) le_rfl)
        (p (t + 1)) (fun j ↦ ∑ i ∈ I t, phat t i * Khat t i j) =
        hilbertDist (I (t + 1)) (hI (t + 1) le_rfl)
          (fun j ↦ ∑ i ∈ I t, p t i * K t i j)
          (fun j ↦ ∑ i ∈ I t, phat t i * Khat t i j) := by
      rw [hilbertDist_congr_on (I (t + 1)) (hI (t + 1) le_rfl) hZ_eq
        (fun j _ ↦ (one_mul (∑ i ∈ I t, phat t i * Khat t i j)).symm)]
      exact hilbertDist_scale_invariant (I (t + 1)) (hI (t + 1) le_rfl)
        hpush_p_pos hpush_q_pos hZ_pos one_pos
    have hmismatch : hilbertDist (I (t + 1)) (hI (t + 1) le_rfl)
        (fun j ↦ ∑ i ∈ I t, p t i * K t i j)
        (fun j ↦ ∑ i ∈ I t, phat t i * Khat t i j) ≤
        hilbertDist (I t) (hI t ht_le) (p t) (phat t) + ξ t := by
      have hsub : hilbertDist (posOutSupport (I t) (p t) (K t)) hJ
          (fun j ↦ ∑ i ∈ I t, p t i * K t i j)
          (fun j ↦ ∑ i ∈ I t, phat t i * Khat t i j) ≤
          hilbertDist (I t) (hI t ht_le) (p t) (phat t) + ξ t :=
        thm2e_part3_hilbertDist_kernel_mismatch_le (I t) (hI t ht_le)
          (hp t ht_le) (hphat t ht_le) (hK_nn t ht_lt) (hKhat_nn t ht_lt)
          (hzero t ht_lt) hJ (hosc t ht_lt)
      have hsupp_eq : ∀ (S₁ S₂ : Finset α) (h₁ : S₁.Nonempty) (h₂ : S₂.Nonempty),
          S₁ = S₂ → ∀ f g, hilbertDist S₁ h₁ f g = hilbertDist S₂ h₂ f g := by
        rintro S₁ _ _ _ rfl _ _; rfl
      rw [hsupp_eq (I (t + 1)) (posOutSupport (I t) (p t) (K t))
        (hI (t + 1) le_rfl) hJ (hI_step t ht_lt)]
      exact hsub
    have htri := hilbertDist_triangle (I (t + 1)) (hI (t + 1) le_rfl)
      (hp (t + 1) le_rfl) hpush_q_pos (hphat (t + 1) le_rfl)
    have hrnd := hround t ht_lt
    rw [Finset.sum_range_succ, hscale] at *
    linarith

/-- Total-variation trajectory corollary `d_TV(p_t, p̂_t) ≤ tanh((D_H(p_0, p̂_0) + ∑ (ξ_s + η_s)) / 4)`
for normalized posterior trajectories `p_t, p̂_t`. -/
theorem thm2e_part3_trajectory_tvDist_le {α : Type*} [Fintype α]
    (I : ℕ → Finset α) {p phat : ℕ → α → ℝ} {K Khat : ℕ → α → α → ℝ}
    {ξ η : ℕ → ℝ} {t : ℕ}
    (hI : ∀ s ≤ t, (I s).Nonempty)
    (hp : ∀ s ≤ t, ∀ i ∈ I s, 0 < p s i)
    (hphat : ∀ s ≤ t, ∀ i ∈ I s, 0 < phat s i)
    (hI_step : ∀ s < t, I (s + 1) = posOutSupport (I s) (p s) (K s))
    (hK_nn : ∀ s < t, ∀ i ∈ I s, ∀ j, 0 ≤ K s i j)
    (hKhat_nn : ∀ s < t, ∀ i ∈ I s, ∀ j, 0 ≤ Khat s i j)
    (hzero : ∀ s < t, ∀ i ∈ I s, ∀ j, K s i j = 0 ↔ Khat s i j = 0)
    (hosc : ∀ s < t, ∀ i₁ ∈ I s, ∀ j₁, 0 < K s i₁ j₁ → ∀ i₂ ∈ I s, ∀ j₂, 0 < K s i₂ j₂ →
      Real.log (K s i₁ j₁ / Khat s i₁ j₁) - Real.log (K s i₂ j₂ / Khat s i₂ j₂) ≤ ξ s)
    (hp_step : ∀ s < t, ∃ Z_s : ℝ, 0 < Z_s ∧
      ∀ j ∈ I (s + 1), p (s + 1) j = Z_s * ∑ i ∈ I s, p s i * K s i j)
    (hround : ∀ (s : ℕ) (hs : s < t),
      hilbertDist (I (s + 1)) (hI (s + 1) (Nat.succ_le_of_lt hs))
        (fun j ↦ ∑ i ∈ I s, phat s i * Khat s i j) (phat (s + 1)) ≤ η s)
    (hp_prob : IsSupportedProb (I t) (p t))
    (hphat_prob : IsSupportedProb (I t) (phat t)) :
    tvDist (I t) (p t) (phat t) ≤
      Real.tanh ((hilbertDist (I 0) (hI 0 (Nat.zero_le t)) (p 0) (phat 0) +
        ∑ s ∈ Finset.range t, (ξ s + η s)) / 4) := by
  have hDH := thm2e_part3_trajectory_hilbertDist_le I hI hp hphat hI_step hK_nn hKhat_nn
    hzero hosc hp_step hround
  have htv := tvDist_le_tanh_hilbertDist_div_four (I t) (hI t le_rfl) hp_prob hphat_prob
  exact le_trans htv (tanh_monotone (by linarith))

/-- Strict positivity alone gives no common equilibrium for an inhomogeneous kernel sequence.
Both row-stochastic kernels erase the input completely, yet alternating them alternates between
two different strictly positive laws. A common limit needs assumptions beyond contraction of
two trajectories subjected to the same kernel at each step. -/
theorem positive_kernels_can_have_distinct_reset_laws :
    ∃ K₀ K₁ : Bool → Bool → ℝ,
      (∀ i j, 0 < K₀ i j ∧ 0 < K₁ i j) ∧
      (∀ i, (∑ j, K₀ i j) = 1 ∧ (∑ j, K₁ i j) = 1) ∧
      (∀ p : Bool → ℝ, (∑ i, p i) = 1 →
        kernelPush p K₀ = (fun j ↦ if j then 3 / 4 else 1 / 4) ∧
        kernelPush p K₁ = (fun j ↦ if j then 1 / 4 else 3 / 4)) ∧
      ¬ ∃ p : Bool → ℝ, (∑ i, p i) = 1 ∧
        kernelPush p K₀ = p ∧ kernelPush p K₁ = p := by
  let K₀ : Bool → Bool → ℝ := fun _ j ↦ if j then 3 / 4 else 1 / 4
  let K₁ : Bool → Bool → ℝ := fun _ j ↦ if j then 1 / 4 else 3 / 4
  have hreset (p : Bool → ℝ) (hp : (∑ i, p i) = 1) :
      kernelPush p K₀ = (fun j ↦ if j then 3 / 4 else 1 / 4) ∧
      kernelPush p K₁ = (fun j ↦ if j then 1 / 4 else 3 / 4) := by
    constructor <;> ext j
    · change (∑ i, p i * (if j then 3 / 4 else 1 / 4)) = _
      rw [← Finset.sum_mul, hp, one_mul]
    · change (∑ i, p i * (if j then 1 / 4 else 3 / 4)) = _
      rw [← Finset.sum_mul, hp, one_mul]
  refine ⟨K₀, K₁, ?_, ?_, hreset, ?_⟩
  · intro i j
    cases j <;> norm_num [K₀, K₁]
  · intro i
    norm_num [K₀, K₁, Fintype.sum_bool]
  · rintro ⟨p, hp, h₀, h₁⟩
    obtain ⟨hr₀, hr₁⟩ := hreset p hp
    have heq := congrFun (hr₀.symm.trans (h₀.trans (h₁.symm.trans hr₁))) true
    norm_num at heq

end AlayaFormal.OnlineState.MemoryDecisionPullback
