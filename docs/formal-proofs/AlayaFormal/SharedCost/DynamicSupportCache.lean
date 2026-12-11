module

public import AlayaFormal.SharedCost.ParameterizedCone
public import Mathlib.Order.Interval.Finset.Nat
public import Mathlib.Tactic.Positivity

@[expose] public section

/-!
# Dynamic Support Cache, Minimax Lifecycle Recovery Identity, and Weight-Drift Lifetime

Formalizes Volume I §2.3 (Eq. 4.6, Theorem 4C(1)–(5), Eqs. 4.6a–4.6g), Volume III §D.8, and
Volume IV §3 tightness counterexamples (C53, C54(a)–(b), C56, C69(a)):
- **Eq. (4.6) & Theorem 4C(1)**: Instantaneous `C_τ` minimizer invariance across all `τ : ℝ`,
  stepwise projective drift `σ_t` (Eq. 4.6a), per-step positive global rescaling invariance,
  trajectory `α`-approximation preservation, and lazy recovery upper bound
  `R ≤ 1 + ⌊(∑_{t=1}^T σ_t) / log(α / β)⌋₊` (Eq. 4.6b).
- **Theorem 4C(2) & Counterexample C53**: Full step-by-step online lazy exact cache state machine
  (`IsFullOnlineExactLazyCache`) with non-omission refresh extraction into `IsLazyExactRecoverySeq`,
  calculus-free residual contraction inequality (Eq. 4.6c), zero-initial-residual collapse
  (`r_0 = 0 → R = 1`), exact minimax integer recovery formula `RStar τ ε` (Eq. 4.6d),
  unconditional upper bound `R ≤ RStar τ ε`, refined instance bound `RStarInstance τ ε r_0 v_0`
  under `0 < r_0` (and `max 1 ...` for `r_0 = 0, v_0 > 0` with `r_0 = 0, v_0 = 1, T = 0` witness),
  and explicit `(2M + 1)`-element matching integer lower-bound construction attaining `R = RStar τ ε`.
- **Theorem 4C(3) & Counterexamples C54(a)–(b), C56**: Pure incremental (`τ = 0`) dynamic-range
  tight bound `R ≤ 1 + max 1 ⌈log(r_0 / μ) / log(1 + ε)⌉₊` (Eq. 4.6e), extended `WithTop ℕ`
  all-`τ ∈ [0, 1]` joint bound `R ≤ min (RStarExt τ ε) (1 + max 1 ⌈log(r_0 / μ) / log(1 + ε)⌉₊)`,
  `r_0 = μ` boundary witness showing `max 1` is indispensable, complete C54(a) geometric chain
  with pure-shared terminal support `A_{N+1}` achieving `N + 2` online recoveries and matching
  `1 + max 1 ⌈log(r_0 / μ) / log(1 + ε)⌉₊`, C54(b) non-monotone alternating `V_t` (`|U| = 2, τ = 1`)
  forcing `T + 1` recoveries, full budget-schedule (`B_t`) joint-gating online execution under
  multiplicative headroom, additive headroom (`Δ_gap = Δ_B`), integer weights (`Δ_gap = 1`), and
  3-term effective gap `underlineDelta` (with explicit finite witness showing the 2-term reduction
  fails even when `ε(1 - τ) ≤ 1`), plus C56 exact integer attainment `R = m + 1`.
- **Theorem 4C(4)**: Static `UR / OE` certificate lifetime under zero-preserving weight drift
  (`α ↦ α e^Δ`, `Δ = log(λ_+ / λ_-)`), exact 2-singleton tightness, positive scale invariance when
  `λ_- = λ_+`, and multi-step maintenance-free lifetime under `∑_s Δ_s ≤ log(α_max / α_0)`.
- **Theorem 4C(5) & Counterexample C69(a)**: Varying-candidate-family online lazy cache state
  machine with forced infeasibility / cached-witness invalidation resets (`J_wit`), survivor projective drift `σ_t` and
  candidate-improvement drift `ι_t` (Eq. 4.6f), unconditional disjoint-interval upper bound
  `R ≤ 1 + J_wit + ⌊(∑_{t : C_t ≠ ∅} (σ_t + ι_t)) / log(α / β)⌋₊` (Eq. 4.6g), and C69(a) zero-retraction
  monotone geometric expansion `ℱ_t = {0, ..., t}`, `c(i) = 3^{-i}` forcing `T + 1` recoveries.
-/

namespace AlayaFormal.SharedCost

/-! ## Small Arithmetic and Interval Telescoping Helpers -/

section Helpers

lemma sum_Icc_succ_sub (g : ℕ → ℝ) {a b : ℕ} (hab : a ≤ b) :
    ∑ s ∈ Finset.Icc (a + 1) b, (g s - g (s - 1)) = g b - g a := by
  induction b with
  | zero =>
    have ha : a = 0 := by omega
    subst ha
    simp
  | succ b ih =>
    by_cases h : a ≤ b
    · have hEq : Finset.Icc (a + 1) (b + 1) = insert (b + 1) (Finset.Icc (a + 1) b) := by
        ext x
        simp only [Finset.mem_Icc, Finset.mem_insert]
        omega
      have hnot : b + 1 ∉ Finset.Icc (a + 1) b := by
        simp only [Finset.mem_Icc]
        omega
      rw [hEq, Finset.sum_insert hnot, ih h]
      simp only [Nat.add_sub_cancel]
      ring
    · have ha : a = b + 1 := by omega
      subst ha
      simp

lemma sum_range_sub (g : ℕ → ℝ) (n : ℕ) :
    ∑ k ∈ Finset.range n, (g k - g (k + 1)) = g 0 - g n := by
  induction n with
  | zero => simp
  | succ n ih =>
    rw [Finset.sum_range_succ, ih]
    ring

lemma succ_le_ceil_of_lt {m : ℕ} {x : ℝ} (h : (m : ℝ) < x) : m + 1 ≤ ⌈x⌉₊ := by
  by_contra hnot
  have hle : (⌈x⌉₊ : ℝ) ≤ (m : ℝ) := by exact_mod_cast (show ⌈x⌉₊ ≤ m by omega)
  linarith [Nat.le_ceil x]

lemma pred_ceil_lt {x : ℝ} (hx : 0 < x) : ((⌈x⌉₊ - 1 : ℕ) : ℝ) < x := by
  have hpos : 1 ≤ ⌈x⌉₊ := Nat.ceil_pos.mpr hx
  by_contra hnot
  have hle : x ≤ ((⌈x⌉₊ - 1 : ℕ) : ℝ) := by linarith
  have hc : ⌈x⌉₊ ≤ ⌈x⌉₊ - 1 := Nat.ceil_le.mpr hle
  omega

/-- Remainder of `S : Finset ℕ` after removing its `k` smallest elements. -/
def dropSmallest (S : Finset ℕ) : ℕ → Finset ℕ
  | 0 => S
  | k + 1 =>
    if h : (dropSmallest S k).Nonempty then
      (dropSmallest S k).erase ((dropSmallest S k).inf' h id)
    else
      ∅

/-- `k`-th smallest element of `S : Finset ℕ` (`0` when `k ≥ S.card`). -/
def nthSmallest (S : Finset ℕ) (k : ℕ) : ℕ :=
  if h : (dropSmallest S k).Nonempty then
    (dropSmallest S k).inf' h id
  else
    0

lemma inf'_id_mem {S : Finset ℕ} (h : S.Nonempty) : S.inf' h id ∈ S := by
  rcases Finset.exists_mem_eq_inf' h id with ⟨x, hx, heq⟩
  rw [heq]
  exact hx

lemma card_dropSmallest (S : Finset ℕ) (k : ℕ) :
    (dropSmallest S k).card = S.card - k := by
  induction k with
  | zero => simp [dropSmallest]
  | succ k ih =>
    dsimp [dropSmallest]
    split_ifs with h
    · rw [Finset.card_erase_of_mem (inf'_id_mem h), ih]
      omega
    · rw [Finset.not_nonempty_iff_eq_empty] at h
      have h0 : (dropSmallest S k).card = 0 := by rw [h, Finset.card_empty]
      rw [Finset.card_empty]
      omega

lemma dropSmallest_nonempty {S : Finset ℕ} {k : ℕ} (hk : k < S.card) :
    (dropSmallest S k).Nonempty := by
  apply Finset.card_pos.mp
  rw [card_dropSmallest]
  omega

lemma dropSmallest_subset (S : Finset ℕ) (k : ℕ) :
    dropSmallest S k ⊆ S := by
  induction k with
  | zero => exact Finset.Subset.rfl
  | succ k ih =>
    dsimp [dropSmallest]
    split_ifs with h
    · exact Finset.Subset.trans (Finset.erase_subset _ _) ih
    · exact Finset.empty_subset _

lemma nthSmallest_mem_dropSmallest {S : Finset ℕ} {k : ℕ} (hk : k < S.card) :
    nthSmallest S k ∈ dropSmallest S k := by
  have hne := dropSmallest_nonempty hk
  unfold nthSmallest
  simp only [hne, ↓reduceDIte]
  exact inf'_id_mem hne

lemma nthSmallest_mem {S : Finset ℕ} {k : ℕ} (hk : k < S.card) :
    nthSmallest S k ∈ S :=
  dropSmallest_subset S k (nthSmallest_mem_dropSmallest hk)

lemma nthSmallest_le_of_mem_dropSmallest {S : Finset ℕ} {k x : ℕ}
    (hx : x ∈ dropSmallest S k) :
    nthSmallest S k ≤ x := by
  have hne : (dropSmallest S k).Nonempty := ⟨x, hx⟩
  unfold nthSmallest
  simp only [hne, ↓reduceDIte]
  exact Finset.inf'_le id hx

lemma nthSmallest_zero_of_zero_mem {S : Finset ℕ} (h0 : 0 ∈ S) :
    nthSmallest S 0 = 0 := by
  have hle : nthSmallest S 0 ≤ 0 :=
    nthSmallest_le_of_mem_dropSmallest (show 0 ∈ dropSmallest S 0 from h0)
  omega

lemma nthSmallest_strict {S : Finset ℕ} {k : ℕ} (hk : k + 1 < S.card) :
    nthSmallest S k < nthSmallest S (k + 1) := by
  have hk0 : k < S.card := by omega
  have hne : (dropSmallest S k).Nonempty := dropSmallest_nonempty hk0
  have hmem1 : nthSmallest S (k + 1) ∈ dropSmallest S (k + 1) :=
    nthSmallest_mem_dropSmallest hk
  have hEq : dropSmallest S (k + 1) =
      (dropSmallest S k).erase ((dropSmallest S k).inf' hne id) := by
    simp [dropSmallest, hne]
  rw [hEq] at hmem1
  have hmem_k : nthSmallest S (k + 1) ∈ dropSmallest S k := Finset.mem_of_mem_erase hmem1
  have hne_k : nthSmallest S (k + 1) ≠ (dropSmallest S k).inf' hne id :=
    Finset.ne_of_mem_erase hmem1
  have heq_k : nthSmallest S k = (dropSmallest S k).inf' hne id := by
    simp [nthSmallest, hne]
  rw [← heq_k] at hne_k
  have hle : nthSmallest S k ≤ nthSmallest S (k + 1) :=
    nthSmallest_le_of_mem_dropSmallest hmem_k
  omega

lemma nthSmallest_mono {S : Finset ℕ} {i j : ℕ} (hij : i ≤ j) (hj : j < S.card) :
    nthSmallest S i ≤ nthSmallest S j := by
  induction j with
  | zero =>
    have hi : i = 0 := by omega
    subst hi; exact le_rfl
  | succ j ih =>
    by_cases h : i ≤ j
    · exact le_trans (ih h (by omega)) (nthSmallest_strict hj).le
    · have hi : i = j + 1 := by omega
      subst hi; exact le_rfl

lemma mem_dropSmallest_of_gt_prev {S : Finset ℕ} {x : ℕ} (hx : x ∈ S) :
    ∀ i ≤ S.card, (∀ j < i, nthSmallest S j < x) → x ∈ dropSmallest S i := by
  intro i
  induction i with
  | zero => intro _ _; exact hx
  | succ i ih =>
    intro hi hgt
    have hmem_i : x ∈ dropSmallest S i := ih (by omega) fun j hj ↦ hgt j (by omega)
    have hne : (dropSmallest S i).Nonempty := ⟨x, hmem_i⟩
    have hgt_i : nthSmallest S i < x := hgt i (Nat.lt_succ_self i)
    have heq_i : nthSmallest S i = (dropSmallest S i).inf' hne id := by
      simp [nthSmallest, hne]
    have hx_ne : x ≠ (dropSmallest S i).inf' hne id := by omega
    simp only [dropSmallest, hne, ↓reduceDIte]
    exact Finset.mem_erase.mpr ⟨hx_ne, hmem_i⟩

lemma not_mem_between_nthSmallest {S : Finset ℕ} {k s : ℕ}
    (hk : k + 1 < S.card) (h1 : nthSmallest S k < s) (h2 : s < nthSmallest S (k + 1)) :
    s ∉ S := by
  intro hs
  have hmem : s ∈ dropSmallest S (k + 1) := by
    refine mem_dropSmallest_of_gt_prev hs (k + 1) (by omega) fun j hj ↦ ?_
    have hle : nthSmallest S j ≤ nthSmallest S k :=
      nthSmallest_mono (by omega) (by omega)
    omega
  have hle : nthSmallest S (k + 1) ≤ s := nthSmallest_le_of_mem_dropSmallest hmem
  omega

lemma not_mem_after_last_nthSmallest {S : Finset ℕ} (hS : S.Nonempty) {s : ℕ}
    (h1 : nthSmallest S (S.card - 1) < s) :
    s ∉ S := by
  intro hs
  have hpos : 1 ≤ S.card := Finset.card_pos.mpr hS
  have hmem : s ∈ dropSmallest S S.card := by
    refine mem_dropSmallest_of_gt_prev hs S.card le_rfl fun j hj ↦ ?_
    have hle : nthSmallest S j ≤ nthSmallest S (S.card - 1) :=
      nthSmallest_mono (by omega) (by omega)
    omega
  have hcard : (dropSmallest S S.card).card = 0 := by
    rw [card_dropSmallest]; omega
  have hpos_drop : 0 < (dropSmallest S S.card).card := Finset.card_pos.mpr ⟨s, hmem⟩
  omega

lemma card_insert_zero_Icc_one (T : ℕ) :
    (insert 0 (Finset.Icc 1 T)).card = T + 1 := by
  have hnot : 0 ∉ Finset.Icc 1 T := by simp
  rw [Finset.card_insert_of_notMem hnot, Nat.card_Icc]
  omega

end Helpers

/-! ## Eq. (4.6) & Theorem 4C(1): Minimizer Invariance and Projective Oscillation Drift Bound -/

section Theorem4CPart1

/-- Exact minimizer of `C_τ(·, V)` over a finite support family `ℱ`. -/
def IsParamMinimizer {U : Type*} [DecidableEq U] (w : U → ℝ) (τ : ℝ)
    (ℱ : Finset (Finset U)) (V A : Finset U) : Prop :=
  A ∈ ℱ ∧ ∀ B ∈ ℱ, paramCost w τ A V ≤ paramCost w τ B V

/-- Exact minimizer of pure incremental residual cost `c(· \ V)` over `ℱ`. -/
def IsResidualMinimizer {U : Type*} [DecidableEq U] (w : U → ℝ)
    (ℱ : Finset (Finset U)) (V A : Finset U) : Prop :=
  A ∈ ℱ ∧ ∀ B ∈ ℱ, setCost w (A \ V) ≤ setCost w (B \ V)

/-- Strict unique minimizer of `C_τ(·, V)` over `ℱ`. -/
def IsStrictParamMinimizer {U : Type*} [DecidableEq U] (w : U → ℝ) (τ : ℝ)
    (ℱ : Finset (Finset U)) (V A : Finset U) : Prop :=
  A ∈ ℱ ∧ ∀ B ∈ ℱ, B ≠ A → paramCost w τ A V < paramCost w τ B V

theorem IsStrictParamMinimizer.isParamMinimizer {U : Type*} [DecidableEq U]
    {w : U → ℝ} {τ : ℝ} {ℱ : Finset (Finset U)} {V A : Finset U}
    (h : IsStrictParamMinimizer w τ ℱ V A) :
    IsParamMinimizer w τ ℱ V A := by
  refine ⟨h.1, fun B hB ↦ ?_⟩
  by_cases hBA : B = A
  · subst hBA; exact le_rfl
  · exact (h.2 B hB hBA).le

theorem IsStrictParamMinimizer.unique {U : Type*} [DecidableEq U]
    {w : U → ℝ} {τ : ℝ} {ℱ : Finset (Finset U)} {V A B : Finset U}
    (hA : IsStrictParamMinimizer w τ ℱ V A) (hB : IsParamMinimizer w τ ℱ V B) :
    B = A := by
  by_contra hne
  have hlt := hA.2 B hB.1 hne
  have hle := hB.2 A hA.1
  linarith

/-- Eq. (4.6) (Vol. I §2.3): Instantaneous minimizer invariance across all `τ : ℝ` —
`A` minimizes `C_τ(A, V) = c(A \ V) + τ c(V)` over `ℱ` iff `A` minimizes `c(A \ V)` over `ℱ`. -/
theorem eq4_6_instantaneous_minimizer_invariance {U : Type*} [DecidableEq U]
    (w : U → ℝ) (τ : ℝ) (ℱ : Finset (Finset U)) (V A : Finset U) :
    ((∀ B ∈ ℱ, paramCost w τ A V ≤ paramCost w τ B V) ↔
      (∀ B ∈ ℱ, setCost w (A \ V) ≤ setCost w (B \ V))) ∧
    (IsParamMinimizer w τ ℱ V A ↔ IsResidualMinimizer w ℱ V A) ∧
    (IsStrictParamMinimizer w τ ℱ V A ↔
      (A ∈ ℱ ∧ ∀ B ∈ ℱ, B ≠ A → setCost w (A \ V) < setCost w (B \ V))) := by
  have hle_iff : ∀ B : Finset U,
      paramCost w τ A V ≤ paramCost w τ B V ↔ setCost w (A \ V) ≤ setCost w (B \ V) := by
    intro B
    unfold paramCost
    constructor <;> intro h <;> linarith
  have hlt_iff : ∀ B : Finset U,
      paramCost w τ A V < paramCost w τ B V ↔ setCost w (A \ V) < setCost w (B \ V) := by
    intro B
    unfold paramCost
    constructor <;> intro h <;> linarith
  refine ⟨⟨fun h B hB ↦ (hle_iff B).mp (h B hB), fun h B hB ↦ (hle_iff B).mpr (h B hB)⟩,
    ⟨fun h ↦ ⟨h.1, fun B hB ↦ (hle_iff B).mp (h.2 B hB)⟩,
     fun h ↦ ⟨h.1, fun B hB ↦ (hle_iff B).mpr (h.2 B hB)⟩⟩,
    ⟨fun h ↦ ⟨h.1, fun B hB hne ↦ (hlt_iff B).mp (h.2 B hB hne)⟩,
     fun h ↦ ⟨h.1, fun B hB hne ↦ (hlt_iff B).mpr (h.2 B hB hne)⟩⟩⟩

/-- Stepwise local projective oscillation drift
`σ_t = sup_{x ∈ 𝒳} log(f_t(x) / f_{t-1}(x)) - inf_{x ∈ 𝒳} log(f_t(x) / f_{t-1}(x))`
(Vol. I Eq. 4.6a). -/
noncomputable def projectiveDrift {X : Type*} (𝒳 : Finset X) (h𝒳 : 𝒳.Nonempty)
    (f : ℕ → X → ℝ) (t : ℕ) : ℝ :=
  𝒳.sup' h𝒳 (fun x ↦ Real.log (f t x / f (t - 1) x)) -
    𝒳.inf' h𝒳 (fun x ↦ Real.log (f t x / f (t - 1) x))

theorem log_ratio_sub_le_projectiveDrift {X : Type*} (𝒳 : Finset X) (h𝒳 : 𝒳.Nonempty)
    (f : ℕ → X → ℝ) (t : ℕ) {x y : X} (hx : x ∈ 𝒳) (hy : y ∈ 𝒳) :
    Real.log (f t x / f (t - 1) x) - Real.log (f t y / f (t - 1) y) ≤
      projectiveDrift 𝒳 h𝒳 f t := by
  unfold projectiveDrift
  have hsup : Real.log (f t x / f (t - 1) x) ≤
      𝒳.sup' h𝒳 (fun z ↦ Real.log (f t z / f (t - 1) z)) :=
    Finset.le_sup' (fun z ↦ Real.log (f t z / f (t - 1) z)) hx
  have hinf : 𝒳.inf' h𝒳 (fun z ↦ Real.log (f t z / f (t - 1) z)) ≤
      Real.log (f t y / f (t - 1) y) :=
    Finset.inf'_le (fun z ↦ Real.log (f t z / f (t - 1) z)) hy
  linarith

theorem projectiveDrift_nonneg {X : Type*} (𝒳 : Finset X) (h𝒳 : 𝒳.Nonempty)
    (f : ℕ → X → ℝ) (t : ℕ) :
    0 ≤ projectiveDrift 𝒳 h𝒳 f t := by
  rcases h𝒳 with ⟨x₀, hx₀⟩
  have h := log_ratio_sub_le_projectiveDrift 𝒳 ⟨x₀, hx₀⟩ f t hx₀ hx₀
  linarith

/-- Theorem 4C(1), Rescaling Invariance: `σ_t` is invariant under arbitrary per-step positive
global rescalings `f_s(x) ↦ γ_s f_s(x)` (`γ_s > 0`). -/
theorem projectiveDrift_rescale_invariant {X : Type*} (𝒳 : Finset X) (h𝒳 : 𝒳.Nonempty)
    {f : ℕ → X → ℝ} (hf : ∀ s, ∀ x ∈ 𝒳, 0 < f s x)
    {γ : ℕ → ℝ} (hγ : ∀ s, 0 < γ s) (t : ℕ) :
    projectiveDrift 𝒳 h𝒳 (fun s x ↦ γ s * f s x) t = projectiveDrift 𝒳 h𝒳 f t := by
  let c : ℝ := Real.log (γ t / γ (t - 1))
  let g : X → ℝ := fun x ↦ Real.log (f t x / f (t - 1) x)
  let g_scaled : X → ℝ := fun x ↦ Real.log ((γ t * f t x) / (γ (t - 1) * f (t - 1) x))
  have hpoint : ∀ x ∈ 𝒳, g_scaled x = c + g x := by
    intro x hx
    dsimp [g_scaled, c, g]
    have hrew : (γ t * f t x) / (γ (t - 1) * f (t - 1) x) =
        (γ t / γ (t - 1)) * (f t x / f (t - 1) x) := by ring
    rw [hrew, Real.log_mul (ne_of_gt (div_pos (hγ t) (hγ (t - 1))))
      (ne_of_gt (div_pos (hf t x hx) (hf (t - 1) x hx)))]
  have hsup : 𝒳.sup' h𝒳 g_scaled = c + 𝒳.sup' h𝒳 g := by
    apply le_antisymm
    · refine Finset.sup'_le h𝒳 _ fun x hx ↦ ?_
      rw [hpoint x hx]
      linarith [Finset.le_sup' g hx]
    · rcases Finset.exists_mem_eq_sup' h𝒳 g with ⟨x_max, hx_max, heq⟩
      rw [heq, ← hpoint x_max hx_max]
      exact Finset.le_sup' g_scaled hx_max
  have hinf : 𝒳.inf' h𝒳 g_scaled = c + 𝒳.inf' h𝒳 g := by
    apply le_antisymm
    · rcases Finset.exists_mem_eq_inf' h𝒳 g with ⟨x_min, hx_min, heq⟩
      rw [heq, ← hpoint x_min hx_min]
      exact Finset.inf'_le g_scaled hx_min
    · refine Finset.le_inf' h𝒳 _ fun x hx ↦ ?_
      rw [hpoint x hx]
      linarith [Finset.inf'_le g hx]
  change 𝒳.sup' h𝒳 g_scaled - 𝒳.inf' h𝒳 g_scaled = 𝒳.sup' h𝒳 g - 𝒳.inf' h𝒳 g
  rw [hsup, hinf]
  ring

/-- Trajectory approximation preservation (Vol. I Theorem 4C(1)): whenever non-trigger steps obey
`f_t(x_cache) ≤ α min_x f_t(x)` and trigger steps replace `x_cache` by a `β`-approximate point
(`β ≤ α`), `f_t(x_cache) ≤ α f_t(x)` holds at every step `t ≤ T` and every `x ∈ 𝒳`. -/
theorem thm4C_1_trajectory_alpha_approx {X : Type*} (𝒳 : Finset X)
    {f : ℕ → X → ℝ} {T : ℕ} (hf : ∀ s ≤ T, ∀ x ∈ 𝒳, 0 < f s x)
    {α β : ℝ} (hβα : β ≤ α) (x_cache : ℕ → X)
    (hstep : ∀ s ≤ T,
      (∀ x ∈ 𝒳, f s (x_cache s) ≤ α * f s x) ∨
      (∀ x ∈ 𝒳, f s (x_cache s) ≤ β * f s x)) :
    ∀ s ≤ T, ∀ x ∈ 𝒳, f s (x_cache s) ≤ α * f s x := by
  intro s hs x hx
  rcases hstep s hs with hα | hβ
  · exact hα x hx
  · have hpos := (hf s hs x hx).le
    calc f s (x_cache s) ≤ β * f s x := hβ x hx
      _ ≤ α * f s x := mul_le_mul_of_nonneg_right hβα hpos

lemma recovery_time_mono {R : ℕ} {t : ℕ → ℕ}
    (ht_strict : ∀ k, k + 1 < R → t k < t (k + 1)) {i j : ℕ} (hij : i ≤ j) (hj : j < R) :
    t i ≤ t j := by
  induction j with
  | zero =>
    have hi : i = 0 := by omega
    subst hi; exact le_rfl
  | succ j ih =>
    by_cases h : i ≤ j
    · exact le_trans (ih h (by omega)) (ht_strict j hj).le
    · have hi : i = j + 1 := by omega
      subst hi; exact le_rfl

lemma sum_Icc_telescope_intervals (σ : ℕ → ℝ) (t : ℕ → ℕ) {R : ℕ}
    (ht_strict : ∀ k, k + 1 < R → t k < t (k + 1)) :
    ∀ m, m < R →
      ∑ k ∈ Finset.range m, ∑ s ∈ Finset.Icc (t k + 1) (t (k + 1)), σ s =
        ∑ s ∈ Finset.Icc (t 0 + 1) (t m), σ s := by
  intro m
  induction m with
  | zero =>
    intro _
    have hEmpty : Finset.Icc (t 0 + 1) (t 0) = ∅ := by
      ext s; simp only [Finset.mem_Icc, Finset.notMem_empty, iff_false]; omega
    rw [Finset.sum_range_zero, hEmpty, Finset.sum_empty]
  | succ m ih =>
    intro hm
    have hm_lt : m < R := by omega
    have ht0_le : t 0 ≤ t m := recovery_time_mono ht_strict (Nat.zero_le m) hm_lt
    have htm_lt : t m < t (m + 1) := ht_strict m hm
    have hdisj : Disjoint (Finset.Icc (t 0 + 1) (t m)) (Finset.Icc (t m + 1) (t (m + 1))) := by
      rw [Finset.disjoint_left]
      intro s h1 h2
      simp only [Finset.mem_Icc] at h1 h2
      omega
    have hunion : Finset.Icc (t 0 + 1) (t m) ∪ Finset.Icc (t m + 1) (t (m + 1)) =
        Finset.Icc (t 0 + 1) (t (m + 1)) := by
      ext s
      simp only [Finset.mem_union, Finset.mem_Icc]
      omega
    rw [Finset.sum_range_succ, ih hm_lt, ← Finset.sum_union hdisj, hunion]

/-- Theorem 4C(1) (Vol. I Eq. 4.6b & Vol. III §D.8):
Projective oscillation drift lazy recovery bound for general positive objectives `f_t : X → (0, ∞)`
with `β`-approximate recoveries (`1 ≤ β < α`) and trigger threshold `α`:
`(R - 1) log(α / β) < ∑_{t=1}^T σ_t` whenever `R ≥ 2`, and
`R ≤ 1 + ⌊(∑_{t=1}^T σ_t) / log(α / β)⌋₊` unconditionally. -/
theorem thm4C_1_projective_drift_lazy_recovery_bound {X : Type*}
    (𝒳 : Finset X) (h𝒳 : 𝒳.Nonempty)
    {f : ℕ → X → ℝ} {T R : ℕ} (hf : ∀ s ≤ T, ∀ x ∈ 𝒳, 0 < f s x)
    {α β : ℝ} (hβ : 1 ≤ β) (hβα : β < α)
    {t : ℕ → ℕ} {x_rec : ℕ → X}
    (ht0 : t 0 = 0)
    (ht_strict : ∀ k, k + 1 < R → t k < t (k + 1))
    (ht_le : ∀ k, k < R → t k ≤ T)
    (hx_mem : ∀ k, k < R → x_rec k ∈ 𝒳)
    (h_recover : ∀ k, k < R → ∀ x ∈ 𝒳, f (t k) (x_rec k) ≤ β * f (t k) x)
    (h_trigger : ∀ k, k + 1 < R →
      ∃ x_star ∈ 𝒳, α * f (t (k + 1)) x_star < f (t (k + 1)) (x_rec k)) :
    (2 ≤ R →
      (R - 1 : ℝ) * Real.log (α / β) <
        ∑ s ∈ Finset.Icc 1 T, projectiveDrift 𝒳 h𝒳 f s) ∧
    R ≤ 1 + ⌊(∑ s ∈ Finset.Icc 1 T, projectiveDrift 𝒳 h𝒳 f s) / Real.log (α / β)⌋₊ := by
  have hβ_pos : 0 < β := lt_of_lt_of_le zero_lt_one hβ
  have hα_pos : 0 < α := lt_trans hβ_pos hβα
  have hdiv_gt_one : 1 < α / β := (one_lt_div hβ_pos).mpr hβα
  have hlog_pos : 0 < Real.log (α / β) := Real.log_pos hdiv_gt_one
  have hstep_lt : ∀ k, k + 1 < R →
      Real.log (α / β) <
        ∑ s ∈ Finset.Icc (t k + 1) (t (k + 1)), projectiveDrift 𝒳 h𝒳 f s := by
    intro k hk
    have hk_lt : k < R := by omega
    rcases h_trigger k hk with ⟨x_star, hx_star, htrig⟩
    have hxk : x_rec k ∈ 𝒳 := hx_mem k hk_lt
    have htk_le : t k ≤ T := ht_le k hk_lt
    have htk1_le : t (k + 1) ≤ T := ht_le (k + 1) hk
    have htk_lt : t k < t (k + 1) := ht_strict k hk
    have hrec_star : f (t k) (x_rec k) ≤ β * f (t k) x_star := h_recover k hk_lt x_star hx_star
    let u : ℕ → ℝ := fun s ↦ Real.log (f s (x_rec k) / f s x_star)
    have hu_b : Real.log α < u (t (k + 1)) := by
      dsimp [u]
      have hdiv_gt : α < f (t (k + 1)) (x_rec k) / f (t (k + 1)) x_star :=
        (lt_div_iff₀ (hf (t (k + 1)) htk1_le x_star hx_star)).mpr htrig
      exact Real.log_lt_log hα_pos hdiv_gt
    have hu_a : u (t k) ≤ Real.log β := by
      dsimp [u]
      have hdiv_le : f (t k) (x_rec k) / f (t k) x_star ≤ β :=
        (div_le_iff₀ (hf (t k) htk_le x_star hx_star)).mpr hrec_star
      exact Real.log_le_log
        (div_pos (hf (t k) htk_le (x_rec k) hxk) (hf (t k) htk_le x_star hx_star)) hdiv_le
    have hlog_diff : Real.log (α / β) < u (t (k + 1)) - u (t k) := by
      rw [Real.log_div (ne_of_gt hα_pos) (ne_of_gt hβ_pos)]
      linarith
    have htel := sum_Icc_succ_sub u htk_lt.le
    rw [← htel] at hlog_diff
    refine lt_of_lt_of_le hlog_diff (Finset.sum_le_sum fun s hs ↦ ?_)
    rcases Finset.mem_Icc.mp hs with ⟨hs1, hs2⟩
    have hs_le_T : s ≤ T := le_trans hs2 htk1_le
    have hs_sub_le_T : s - 1 ≤ T := by omega
    have hfs_k := ne_of_gt (hf s hs_le_T (x_rec k) hxk)
    have hfs_star := ne_of_gt (hf s hs_le_T x_star hx_star)
    have hfp_k := ne_of_gt (hf (s - 1) hs_sub_le_T (x_rec k) hxk)
    have hfp_star := ne_of_gt (hf (s - 1) hs_sub_le_T x_star hx_star)
    have hrew : u s - u (s - 1) =
        Real.log (f s (x_rec k) / f (s - 1) (x_rec k)) -
          Real.log (f s x_star / f (s - 1) x_star) := by
      dsimp [u]
      rw [Real.log_div hfs_k hfs_star, Real.log_div hfp_k hfp_star,
        Real.log_div hfs_k hfp_k, Real.log_div hfs_star hfp_star]
      ring
    rw [hrew]
    exact log_ratio_sub_le_projectiveDrift 𝒳 h𝒳 f s hxk hx_star
  have hmain : 2 ≤ R →
      (R - 1 : ℝ) * Real.log (α / β) <
        ∑ s ∈ Finset.Icc 1 T, projectiveDrift 𝒳 h𝒳 f s := by
    intro hR2
    have hne : (Finset.range (R - 1)).Nonempty :=
      Finset.nonempty_range_iff.mpr (by omega)
    have hsum_lt :
        ∑ _k ∈ Finset.range (R - 1), Real.log (α / β) <
          ∑ k ∈ Finset.range (R - 1),
            ∑ s ∈ Finset.Icc (t k + 1) (t (k + 1)), projectiveDrift 𝒳 h𝒳 f s := by
      refine Finset.sum_lt_sum_of_nonempty hne fun k hk ↦ ?_
      rw [Finset.mem_range] at hk
      exact hstep_lt k (by omega)
    have hconst : ∑ _k ∈ Finset.range (R - 1), Real.log (α / β) =
        (R - 1 : ℝ) * Real.log (α / β) := by
      rw [Finset.sum_const, Finset.card_range, nsmul_eq_mul, Nat.cast_sub (by omega), Nat.cast_one]
    rw [hconst, sum_Icc_telescope_intervals _ t ht_strict (R - 1) (by omega), ht0] at hsum_lt
    have hsub : Finset.Icc 1 (t (R - 1)) ⊆ Finset.Icc 1 T := by
      have hlast : t (R - 1) ≤ T := ht_le (R - 1) (by omega)
      intro s hs
      simp only [Finset.mem_Icc] at hs ⊢
      omega
    exact lt_of_lt_of_le hsum_lt
      (Finset.sum_le_sum_of_subset_of_nonneg hsub fun s _ _ ↦ projectiveDrift_nonneg 𝒳 h𝒳 f s)
  refine ⟨hmain, ?_⟩
  by_cases hR2 : 2 ≤ R
  · have hlt := hmain hR2
    have hcast : (((R - 1 : ℕ) : ℝ)) = (R - 1 : ℝ) := by
      rw [Nat.cast_sub (by omega), Nat.cast_one]
    rw [← hcast] at hlt
    have hdiv : ((R - 1 : ℕ) : ℝ) <
        (∑ s ∈ Finset.Icc 1 T, projectiveDrift 𝒳 h𝒳 f s) / Real.log (α / β) :=
      (lt_div_iff₀ hlog_pos).mpr hlt
    have hfl : R - 1 ≤
        ⌊(∑ s ∈ Finset.Icc 1 T, projectiveDrift 𝒳 h𝒳 f s) / Real.log (α / β)⌋₊ :=
      Nat.le_floor hdiv.le
    omega
  · omega

end Theorem4CPart1

/-! ## Theorem 4C(2): Exact Minimax Integer Recovery Identity `R*(τ, ε)` and Counterexample C53 -/

section Theorem4CPart2

/-- Lazy exact recovery event sequence `0 = t_0 < t_1 < ... < t_{R-1} ≤ T` (`R ≥ 1`) under
relative distortion trigger `(1 + ε) C_τ(A_{t_{k+1}}, V_{t_{k+1}}) < C_τ(A_{t_k}, V_{t_{k+1}})`. -/
structure IsLazyExactRecoverySeq {U : Type*} [DecidableEq U]
    (w : U → ℝ) (τ ε : ℝ) (ℱ : Finset (Finset U)) (T : ℕ) (V : ℕ → Finset U)
    (R : ℕ) (t : ℕ → ℕ) (A_rec : ℕ → Finset U) : Prop where
  one_le_R : 1 ≤ R
  t_zero : t 0 = 0
  t_strict : ∀ k, k + 1 < R → t k < t (k + 1)
  t_le_T : ∀ k, k < R → t k ≤ T
  minimizer : ∀ k, k < R → IsParamMinimizer w τ ℱ (V (t k)) (A_rec k)
  trigger : ∀ k, k + 1 < R →
    (1 + ε) * paramCost w τ (A_rec (k + 1)) (V (t (k + 1))) <
      paramCost w τ (A_rec k) (V (t (k + 1)))

/-- Eq. (4.6c) (Vol. I Theorem 4C(2) & Vol. III §D.8): Universal calculus-free residual contraction
inequality under monotone paid sets `V_0 ⊆ ... ⊆ V_T` across all `τ ∈ [0, 1]` and `ε > 0`,
together with initial-zero collapse `r_0 = 0 → R = 1`. -/
theorem eq4_6c_residual_contraction {U : Type*} [DecidableEq U]
    {w : U → ℝ} (hw : ∀ u, 0 ≤ w u) {τ ε : ℝ} (hτ0 : 0 ≤ τ) (_hτ1 : τ ≤ 1) (hε : 0 < ε)
    {ℱ : Finset (Finset U)} {T R : ℕ} {V : ℕ → Finset U}
    (hV_mono : ∀ s₁ s₂, s₁ ≤ s₂ → s₂ ≤ T → V s₁ ⊆ V s₂)
    {t : ℕ → ℕ} {A_rec : ℕ → Finset U}
    (hseq : IsLazyExactRecoverySeq w τ ε ℱ T V R t A_rec) :
    let r : ℕ → ℝ := fun k ↦ setCost w (A_rec k \ V (t k))
    let v : ℕ → ℝ := fun k ↦ setCost w (V (t k))
    (∀ k, k + 1 < R →
      (1 + ε) * r (k + 1) + ε * τ * v (k + 1) < r k ∧
      (1 + ε * (1 - τ)) * r (k + 1) + ε * τ * (r 0 + v 0) ≤
        (1 + ε) * r (k + 1) + ε * τ * v (k + 1)) ∧
    (r 0 = 0 → R = 1) := by
  intro r v
  have hstep : ∀ k, k + 1 < R →
      (1 + ε) * r (k + 1) + ε * τ * v (k + 1) < r k ∧
      (1 + ε * (1 - τ)) * r (k + 1) + ε * τ * (r 0 + v 0) ≤
        (1 + ε) * r (k + 1) + ε * τ * v (k + 1) := by
    intro k hk
    have htk1_le_T : t (k + 1) ≤ T := hseq.t_le_T (k + 1) hk
    have hV_k_k1 : V (t k) ⊆ V (t (k + 1)) :=
      hV_mono (t k) (t (k + 1)) (hseq.t_strict k hk).le htk1_le_T
    have hsdiff_sub : A_rec k \ V (t (k + 1)) ⊆ A_rec k \ V (t k) :=
      Finset.sdiff_subset_sdiff Finset.Subset.rfl hV_k_k1
    have hcost_cache : paramCost w τ (A_rec k) (V (t (k + 1))) ≤ r k + τ * v (k + 1) := by
      unfold paramCost
      have hle := setCost_mono hw hsdiff_sub
      dsimp [r, v]
      linarith
    have htrig := hseq.trigger k hk
    have hcost_next : paramCost w τ (A_rec (k + 1)) (V (t (k + 1))) = r (k + 1) + τ * v (k + 1) := by
      unfold paramCost; dsimp [r, v]
    have hineq1 : (1 + ε) * r (k + 1) + ε * τ * v (k + 1) < r k := by
      rw [hcost_next] at htrig
      linarith
    have hmin0 := (eq4_6_instantaneous_minimizer_invariance w τ ℱ (V (t 0)) (A_rec 0)).2.1.mp
      (hseq.minimizer 0 hseq.one_le_R)
    have hAk1_mem : A_rec (k + 1) ∈ ℱ := (hseq.minimizer (k + 1) hk).1
    have hr0_le : r 0 ≤ setCost w (A_rec (k + 1) \ V (t 0)) := hmin0.2 (A_rec (k + 1)) hAk1_mem
    have hV_0_k1 : V (t 0) ⊆ V (t (k + 1)) :=
      hV_mono (t 0) (t (k + 1)) (recovery_time_mono hseq.t_strict (Nat.zero_le _) hk) htk1_le_T
    have hcover : A_rec (k + 1) \ V (t 0) ⊆
        (A_rec (k + 1) \ V (t (k + 1))) ∪ (V (t (k + 1)) \ V (t 0)) := by
      intro u hu
      simp only [Finset.mem_sdiff, Finset.mem_union] at hu ⊢
      by_cases huv : u ∈ V (t (k + 1))
      · exact Or.inr ⟨huv, hu.2⟩
      · exact Or.inl ⟨hu.1, huv⟩
    have hunion_le : setCost w ((A_rec (k + 1) \ V (t (k + 1))) ∪ (V (t (k + 1)) \ V (t 0))) ≤
        r (k + 1) + setCost w (V (t (k + 1)) \ V (t 0)) := by
      have hun := setCost_union_add_inter w
        (A_rec (k + 1) \ V (t (k + 1))) (V (t (k + 1)) \ V (t 0))
      have hnn := setCost_nonneg hw
        ((A_rec (k + 1) \ V (t (k + 1))) ∩ (V (t (k + 1)) \ V (t 0)))
      dsimp [r]
      linarith
    have hv_diff : setCost w (V (t (k + 1)) \ V (t 0)) + v 0 = v (k + 1) := by
      have hs := setCost_sdiff_add_inter w (V (t (k + 1))) (V (t 0))
      rw [Finset.inter_eq_right.mpr hV_0_k1] at hs
      exact hs
    have hv_ge : r 0 + v 0 - r (k + 1) ≤ v (k + 1) := by
      have h1 := setCost_mono hw hcover
      linarith
    have hmul : ε * τ * (r 0 + v 0 - r (k + 1)) ≤ ε * τ * v (k + 1) :=
      mul_le_mul_of_nonneg_left hv_ge (mul_nonneg hε.le hτ0)
    have hineq2 : (1 + ε * (1 - τ)) * r (k + 1) + ε * τ * (r 0 + v 0) ≤
        (1 + ε) * r (k + 1) + ε * τ * v (k + 1) := by
      linarith
    exact ⟨hineq1, hineq2⟩
  refine ⟨hstep, fun hr0 ↦ ?_⟩
  by_contra hne1
  have h2 : 2 ≤ R := by have := hseq.one_le_R; omega
  have h0 := (hstep 0 (by omega)).1
  have hr1_nn : 0 ≤ r 1 := setCost_nonneg hw _
  have hv1_nn : 0 ≤ v 1 := setCost_nonneg hw _
  have h1e_nn : 0 ≤ (1 + ε) * r 1 := mul_nonneg (by linarith) hr1_nn
  have het_nn : 0 ≤ ε * τ * v 1 := mul_nonneg (mul_nonneg hε.le hτ0) hv1_nn
  linarith

/-- Exact minimax integer recovery count `R*(τ, ε)` under monotone reuse (`0 < τ ≤ 1`, `ε > 0`,
Vol. I Eq. 4.6d): `⌈log(1 / τ) / log(1 + ε(1 - τ))⌉₊` for `0 < τ < 1`, and `⌈1 / ε⌉₊` for `τ = 1`. -/
noncomputable def RStar (τ ε : ℝ) : ℕ :=
  if τ < 1 then
    ⌈Real.log (1 / τ) / Real.log (1 + ε * (1 - τ))⌉₊
  else
    ⌈1 / ε⌉₊

theorem RStar_of_lt_one {τ ε : ℝ} (hτ1 : τ < 1) :
    RStar τ ε = ⌈Real.log (1 / τ) / Real.log (1 + ε * (1 - τ))⌉₊ := by
  simp [RStar, hτ1]

theorem RStar_one (ε : ℝ) : RStar 1 ε = ⌈1 / ε⌉₊ := by
  simp [RStar]

theorem one_le_RStar {τ ε : ℝ} (hτ0 : 0 < τ) (_hτ1 : τ ≤ 1) (hε : 0 < ε) :
    1 ≤ RStar τ ε := by
  unfold RStar
  split_ifs with hlt
  · have h1 : 1 < 1 / τ := (one_lt_div hτ0).mpr hlt
    have h2 : 1 < 1 + ε * (1 - τ) := by
      have : 0 < ε * (1 - τ) := mul_pos hε (by linarith)
      linarith
    exact Nat.ceil_pos.mpr (div_pos (Real.log_pos h1) (Real.log_pos h2))
  · exact Nat.ceil_pos.mpr (div_pos one_pos hε)

lemma affine_contraction_pow_lt {r : ℕ → ℝ} {a C : ℝ} {R : ℕ}
    (ha : 0 < a) (hstep : ∀ k, k + 1 < R → a * (r (k + 1) + C) < r k + C) :
    ∀ m, 1 ≤ m → m < R → a ^ m * (r m + C) < r 0 + C := by
  intro m hm1
  induction m with
  | zero => omega
  | succ m ih =>
    intro hmR
    by_cases hm0 : m = 0
    · subst hm0
      simpa using hstep 0 hmR
    · have hm_ge : 1 ≤ m := by omega
      have hprev := ih hm_ge (by omega)
      have hcur := hstep m hmR
      have hmul : a ^ m * (a * (r (m + 1) + C)) < a ^ m * (r m + C) :=
        mul_lt_mul_of_pos_left hcur (pow_pos ha m)
      calc a ^ (m + 1) * (r (m + 1) + C)
          = a ^ m * (a * (r (m + 1) + C)) := by ring
        _ < a ^ m * (r m + C) := hmul
        _ < r 0 + C := hprev

/-- Theorem 4C(2), Unconditional Upper Bound (Vol. I Eq. 4.6d & Vol. III §D.8(a)):
For any finite support family `ℱ`, nonnegative weights `w`, horizon `T`, monotone sequence
`V_0 ⊆ ... ⊆ V_T`, `τ ∈ (0, 1]`, and `ε > 0`, any lazy exact recovery sequence satisfies
`R ≤ RStar τ ε`. -/
theorem thm4C_2_unconditional_upper_bound {U : Type*} [DecidableEq U]
    {w : U → ℝ} (hw : ∀ u, 0 ≤ w u) {τ ε : ℝ} (hτ0 : 0 < τ) (hτ1 : τ ≤ 1) (hε : 0 < ε)
    {ℱ : Finset (Finset U)} {T R : ℕ} {V : ℕ → Finset U}
    (hV_mono : ∀ s₁ s₂, s₁ ≤ s₂ → s₂ ≤ T → V s₁ ⊆ V s₂)
    {t : ℕ → ℕ} {A_rec : ℕ → Finset U}
    (hseq : IsLazyExactRecoverySeq w τ ε ℱ T V R t A_rec) :
    R ≤ RStar τ ε := by
  by_cases hR1 : R ≤ 1
  · exact le_trans hR1 (one_le_RStar hτ0 hτ1 hε)
  have hR2 : 2 ≤ R := by omega
  have hcontr := eq4_6c_residual_contraction hw hτ0.le hτ1 hε hV_mono hseq
  let r : ℕ → ℝ := fun k ↦ setCost w (A_rec k \ V (t k))
  let v : ℕ → ℝ := fun k ↦ setCost w (V (t k))
  have hr0_ne : r 0 ≠ 0 := fun h0 ↦ by
    have := hcontr.2 h0
    omega
  have hr0_pos : 0 < r 0 := lt_of_le_of_ne (setCost_nonneg hw _) (Ne.symm hr0_ne)
  have hv0_nn : 0 ≤ v 0 := setCost_nonneg hw _
  have hrv_pos : 0 < r 0 + v 0 := by linarith
  have hstep_strict : ∀ k, k + 1 < R →
      (1 + ε * (1 - τ)) * r (k + 1) + ε * τ * (r 0 + v 0) < r k := fun k hk ↦
    lt_of_le_of_lt (hcontr.1 k hk).2 (hcontr.1 k hk).1
  by_cases hτ_lt : τ < 1
  · rw [RStar_of_lt_one hτ_lt]
    let a : ℝ := 1 + ε * (1 - τ)
    let C : ℝ := τ * (r 0 + v 0) / (1 - τ)
    have h1mτ : 0 < 1 - τ := by linarith
    have ha1 : 1 < a := by
      dsimp [a]
      have : 0 < ε * (1 - τ) := mul_pos hε h1mτ
      linarith
    have ha_pos : 0 < a := lt_trans zero_lt_one ha1
    have hC_pos : 0 < C := div_pos (mul_pos hτ0 hrv_pos) h1mτ
    have haff : ∀ k, k + 1 < R → a * (r (k + 1) + C) < r k + C := by
      intro k hk
      have hid : a * (r (k + 1) + C) - C = a * r (k + 1) + ε * τ * (r 0 + v 0) := by
        dsimp [a, C]
        field_simp [ne_of_gt h1mτ]
        ring
      have hs := hstep_strict k hk
      change a * r (k + 1) + ε * τ * (r 0 + v 0) < r k at hs
      linarith
    have hpow := affine_contraction_pow_lt ha_pos haff (R - 1) (by omega) (by omega)
    have hr_last_nn : 0 ≤ r (R - 1) := setCost_nonneg hw _
    have hpowC : a ^ (R - 1) * C < r 0 + C := by
      calc a ^ (R - 1) * C
          ≤ a ^ (R - 1) * (r (R - 1) + C) :=
            mul_le_mul_of_nonneg_left (by linarith) (pow_pos ha_pos _).le
        _ < r 0 + C := hpow
    have hr0C_le : r 0 + C ≤ (1 / τ) * C := by
      have hid : r 0 + v 0 + C = (1 / τ) * C := by
        dsimp [C]
        field_simp [ne_of_gt h1mτ, ne_of_gt hτ0]
        ring
      linarith
    have ha_pow_lt : a ^ (R - 1) < 1 / τ :=
      lt_of_mul_lt_mul_right (lt_of_lt_of_le hpowC hr0C_le) hC_pos.le
    have hlog_lt : ((R - 1 : ℕ) : ℝ) * Real.log a < Real.log (1 / τ) := by
      have hl := Real.log_lt_log (pow_pos ha_pos _) ha_pow_lt
      rwa [Real.log_pow] at hl
    have hdiv_lt : ((R - 1 : ℕ) : ℝ) < Real.log (1 / τ) / Real.log a :=
      (lt_div_iff₀ (Real.log_pos ha1)).mpr hlog_lt
    have hceil := succ_le_ceil_of_lt hdiv_lt
    dsimp [a] at hceil
    omega
  · have hτ_eq : τ = 1 := by linarith
    subst hτ_eq
    rw [RStar_one]
    have hne : (Finset.range (R - 1)).Nonempty :=
      Finset.nonempty_range_iff.mpr (by omega)
    have hsum_lt :
        ∑ _k ∈ Finset.range (R - 1), (ε * (r 0 + v 0)) <
          ∑ k ∈ Finset.range (R - 1), (r k - r (k + 1)) := by
      refine Finset.sum_lt_sum_of_nonempty hne fun k hk ↦ ?_
      rw [Finset.mem_range] at hk
      have hs := hstep_strict k (by omega)
      linarith
    rw [Finset.sum_const, Finset.card_range, nsmul_eq_mul, sum_range_sub] at hsum_lt
    have hr_last_nn : 0 ≤ r (R - 1) := setCost_nonneg hw _
    have hprod_lt : ((R - 1 : ℕ) : ℝ) * (ε * (r 0 + v 0)) < r 0 + v 0 := by linarith
    have h1 : ((R - 1 : ℕ) : ℝ) < (r 0 + v 0) / (ε * (r 0 + v 0)) :=
      (lt_div_iff₀ (mul_pos hε hrv_pos)).mpr hprod_lt
    have hrew : (r 0 + v 0) / (ε * (r 0 + v 0)) = 1 / ε := by
      field_simp [ne_of_gt hε, ne_of_gt hrv_pos]
    rw [hrew] at h1
    have hceil := succ_le_ceil_of_lt h1
    omega

/-! ### Full Step-by-Step Online Exact Lazy Cache State Machine & Refined Instance Bound -/

/-- Exact step minimum `m_V = min_{B ∈ ℱ} C_τ(B, V)` over a nonempty finite support family `ℱ`. -/
def minParamCost {U : Type*} [DecidableEq U] (w : U → ℝ) (τ : ℝ)
    (ℱ : Finset (Finset U)) (hℱ : ℱ.Nonempty) (V : Finset U) : ℝ :=
  ℱ.inf' hℱ (fun B ↦ paramCost w τ B V)

theorem isParamMinimizer_iff_eq_minParamCost {U : Type*} [DecidableEq U]
    (w : U → ℝ) (τ : ℝ) (ℱ : Finset (Finset U)) (hℱ : ℱ.Nonempty) (V A : Finset U) :
    IsParamMinimizer w τ ℱ V A ↔
      A ∈ ℱ ∧ paramCost w τ A V = minParamCost w τ ℱ hℱ V := by
  unfold IsParamMinimizer minParamCost
  constructor
  · rintro ⟨hA, hmin⟩
    refine ⟨hA, le_antisymm ?_ (Finset.inf'_le (fun B ↦ paramCost w τ B V) hA)⟩
    exact Finset.le_inf' hℱ (fun B ↦ paramCost w τ B V) hmin
  · rintro ⟨hA, hEq⟩
    refine ⟨hA, fun B hB ↦ ?_⟩
    rw [hEq]
    exact Finset.inf'_le (fun B' ↦ paramCost w τ B' V) hB

theorem minParamCost_nonneg {U : Type*} [DecidableEq U]
    {w : U → ℝ} (hw : ∀ u, 0 ≤ w u) {τ : ℝ} (hτ0 : 0 ≤ τ)
    (ℱ : Finset (Finset U)) (hℱ : ℱ.Nonempty) (V : Finset U) :
    0 ≤ minParamCost w τ ℱ hℱ V := by
  unfold minParamCost
  refine Finset.le_inf' hℱ _ fun B _ ↦ ?_
  unfold paramCost
  exact add_nonneg (setCost_nonneg hw _) (mul_nonneg hτ0 (setCost_nonneg hw _))

/-- Full step-by-step online execution machine for the lazy exact support cache on `t = 0..T`
(Vol. I Theorem 4C(2)):
- `t = 0`: `cache 0 ∈ ℱ` minimizes `C_τ(·, V 0)`;
- `t → t + 1` (`t < T`): keeps `cache (t + 1) = cache t` whenever
  `C_τ(cache t, V (t + 1)) ≤ (1 + ε) minCost_{t+1}`, and triggers exact recovery
  `cache (t + 1) ∈ argmin_{B ∈ ℱ} C_τ(B, V (t + 1))` iff
  `C_τ(cache t, V (t + 1)) > (1 + ε) minCost_{t+1}` (preventing omitted violations between or after
  refreshes). -/
structure IsFullOnlineExactLazyCache {U : Type*} [DecidableEq U]
    (w : U → ℝ) (τ ε : ℝ) (ℱ : Finset (Finset U)) (hℱ : ℱ.Nonempty)
    (T : ℕ) (V : ℕ → Finset U) (cache : ℕ → Finset U) : Prop where
  init_min : IsParamMinimizer w τ ℱ (V 0) (cache 0)
  lazy_keep : ∀ t < T,
    paramCost w τ (cache t) (V (t + 1)) ≤ (1 + ε) * minParamCost w τ ℱ hℱ (V (t + 1)) →
      cache (t + 1) = cache t
  exact_refresh : ∀ t < T,
    (1 + ε) * minParamCost w τ ℱ hℱ (V (t + 1)) < paramCost w τ (cache t) (V (t + 1)) →
      IsParamMinimizer w τ ℱ (V (t + 1)) (cache (t + 1))

/-- Exact set of refresh steps on `0..T` for `IsFullOnlineExactLazyCache`: initial extraction `0`
together with every step `1 ≤ s ≤ T` where `C_τ(cache (s - 1), V s) > (1 + ε) minCost_s`. -/
noncomputable def onlineRefreshSteps {U : Type*} [DecidableEq U]
    (w : U → ℝ) (τ ε : ℝ) (ℱ : Finset (Finset U)) (hℱ : ℱ.Nonempty)
    (T : ℕ) (V : ℕ → Finset U) (cache : ℕ → Finset U) : Finset ℕ :=
  insert 0 ((Finset.Icc 1 T).filter fun s ↦
    (1 + ε) * minParamCost w τ ℱ hℱ (V s) < paramCost w τ (cache (s - 1)) (V s))

/-- Total recovery count (initial extraction at `t = 0` plus all distortion refreshes on `1..T`)
of the full step-by-step online exact lazy cache machine. -/
noncomputable def onlineRecoveryCount {U : Type*} [DecidableEq U]
    (w : U → ℝ) (τ ε : ℝ) (ℱ : Finset (Finset U)) (hℱ : ℱ.Nonempty)
    (T : ℕ) (V : ℕ → Finset U) (cache : ℕ → Finset U) : ℕ :=
  (onlineRefreshSteps w τ ε ℱ hℱ T V cache).card

theorem mem_onlineRefreshSteps_iff {U : Type*} [DecidableEq U]
    (w : U → ℝ) (τ ε : ℝ) (ℱ : Finset (Finset U)) (hℱ : ℱ.Nonempty)
    (T : ℕ) (V : ℕ → Finset U) (cache : ℕ → Finset U) (s : ℕ) :
    s ∈ onlineRefreshSteps w τ ε ℱ hℱ T V cache ↔
      s = 0 ∨ (1 ≤ s ∧ s ≤ T ∧
        (1 + ε) * minParamCost w τ ℱ hℱ (V s) < paramCost w τ (cache (s - 1)) (V s)) := by
  simp only [onlineRefreshSteps, Finset.mem_insert, Finset.mem_filter, Finset.mem_Icc]
  tauto

/-- Full online execution guarantees `(1 + ε)`-optimality at **every** step `t ≤ T`. -/
theorem thm4C_1_2_full_online_trajectory_alpha_optimal {U : Type*} [DecidableEq U]
    {w : U → ℝ} (hw : ∀ u, 0 ≤ w u) {τ ε : ℝ} (hτ0 : 0 ≤ τ) (hε : 0 ≤ ε)
    {ℱ : Finset (Finset U)} {hℱ : ℱ.Nonempty} {T : ℕ} {V cache : ℕ → Finset U}
    (hexec : IsFullOnlineExactLazyCache w τ ε ℱ hℱ T V cache) :
    ∀ t ≤ T, cache t ∈ ℱ ∧
      paramCost w τ (cache t) (V t) ≤ (1 + ε) * minParamCost w τ ℱ hℱ (V t) := by
  intro t
  induction t with
  | zero =>
    intro _
    rcases (isParamMinimizer_iff_eq_minParamCost w τ ℱ hℱ (V 0) (cache 0)).mp hexec.init_min with
      ⟨hmem, hEq⟩
    have hm_nn := minParamCost_nonneg hw hτ0 ℱ hℱ (V 0)
    refine ⟨hmem, ?_⟩
    rw [hEq]
    nlinarith
  | succ t ih =>
    intro ht1
    have ht_lt : t < T := by omega
    by_cases hle :
        paramCost w τ (cache t) (V (t + 1)) ≤ (1 + ε) * minParamCost w τ ℱ hℱ (V (t + 1))
    · have hkeep := hexec.lazy_keep t ht_lt hle
      rw [hkeep]
      exact ⟨(ih (by omega)).1, hle⟩
    · have hgt : (1 + ε) * minParamCost w τ ℱ hℱ (V (t + 1)) <
          paramCost w τ (cache t) (V (t + 1)) := not_le.mp hle
      rcases (isParamMinimizer_iff_eq_minParamCost w τ ℱ hℱ (V (t + 1)) (cache (t + 1))).mp
        (hexec.exact_refresh t ht_lt hgt) with ⟨hmem, hEq⟩
      have hm_nn := minParamCost_nonneg hw hτ0 ℱ hℱ (V (t + 1))
      refine ⟨hmem, ?_⟩
      rw [hEq]
      nlinarith

lemma IsFullOnlineExactLazyCache.cache_eq_of_no_refresh {U : Type*} [DecidableEq U]
    {w : U → ℝ} {τ ε : ℝ} {ℱ : Finset (Finset U)} {hℱ : ℱ.Nonempty}
    {T : ℕ} {V cache : ℕ → Finset U}
    (hexec : IsFullOnlineExactLazyCache w τ ε ℱ hℱ T V cache)
    {a b : ℕ} (hbT : b ≤ T + 1)
    (hno : ∀ s, a < s → s < b → s ∉ onlineRefreshSteps w τ ε ℱ hℱ T V cache) :
    ∀ s, a ≤ s → s < b → cache s = cache a := by
  intro s
  induction s with
  | zero =>
    intro ha _
    have ha0 : a = 0 := by omega
    subst ha0; rfl
  | succ s ih =>
    intro has hsb
    by_cases heq : a = s + 1
    · subst heq; rfl
    · have ha_lt : a < s + 1 := by omega
      have hnot_mem : s + 1 ∉ onlineRefreshSteps w τ ε ℱ hℱ T V cache := hno (s + 1) ha_lt hsb
      have hs_lt_T : s < T := by omega
      have hle : paramCost w τ (cache s) (V (s + 1)) ≤
          (1 + ε) * minParamCost w τ ℱ hℱ (V (s + 1)) := by
        by_contra hnot_le
        have hgt := not_le.mp hnot_le
        apply hnot_mem
        rw [mem_onlineRefreshSteps_iff]
        exact Or.inr ⟨by omega, by omega, by simpa using hgt⟩
      rw [hexec.lazy_keep s hs_lt_T hle, ih (by omega) (by omega)]

/-- Complete non-omitting extraction of the refresh-index sequence `t = nthSmallest S` from
`IsFullOnlineExactLazyCache` into `IsLazyExactRecoverySeq`, certifying both exact trigger parity
and constancy / non-violation on all intermediate and trailing steps. -/
theorem IsFullOnlineExactLazyCache.extractLazyExactRecoverySeq {U : Type*} [DecidableEq U]
    {w : U → ℝ} {τ ε : ℝ} {ℱ : Finset (Finset U)} {hℱ : ℱ.Nonempty}
    {T : ℕ} {V cache : ℕ → Finset U}
    (hexec : IsFullOnlineExactLazyCache w τ ε ℱ hℱ T V cache) :
    let S := onlineRefreshSteps w τ ε ℱ hℱ T V cache
    let R := onlineRecoveryCount w τ ε ℱ hℱ T V cache
    let t := nthSmallest S
    let A_rec := fun k ↦ cache (t k)
    IsLazyExactRecoverySeq w τ ε ℱ T V R t A_rec ∧
    A_rec 0 = cache 0 ∧
    (∀ k, k + 1 < R → ∀ s, t k ≤ s → s < t (k + 1) → cache s = cache (t k)) ∧
    (∀ s, t (R - 1) ≤ s → s ≤ T → cache s = cache (t (R - 1))) := by
  intro S R t A_rec
  have h0_mem : 0 ∈ S := Finset.mem_insert_self 0 _
  have hS_ne : S.Nonempty := ⟨0, h0_mem⟩
  have hR1 : 1 ≤ R := Finset.card_pos.mpr hS_ne
  have ht0 : t 0 = 0 := nthSmallest_zero_of_zero_mem h0_mem
  have ht_strict : ∀ k, k + 1 < R → t k < t (k + 1) := fun _ hk ↦ nthSmallest_strict hk
  have ht_le : ∀ k, k < R → t k ≤ T := by
    intro k hk
    have hmem : t k ∈ S := nthSmallest_mem hk
    rcases (mem_onlineRefreshSteps_iff w τ ε ℱ hℱ T V cache (t k)).mp hmem with h0 | ⟨_, hleT, _⟩
    · omega
    · exact hleT
  have hmin : ∀ k, k < R → IsParamMinimizer w τ ℱ (V (t k)) (A_rec k) := by
    intro k hk
    have hmem : t k ∈ S := nthSmallest_mem hk
    rcases (mem_onlineRefreshSteps_iff w τ ε ℱ hℱ T V cache (t k)).mp hmem with
      h0 | ⟨h1, hleT, hgt⟩
    · dsimp [A_rec]
      rw [h0]
      exact hexec.init_min
    · dsimp [A_rec]
      have hidx : t k - 1 + 1 = t k := by omega
      have hltT : t k - 1 < T := by omega
      rw [← hidx] at hgt ⊢
      exact hexec.exact_refresh (t k - 1) hltT (by simpa [hidx] using hgt)
  have hbetween : ∀ k, k + 1 < R → ∀ s, t k ≤ s → s < t (k + 1) → cache s = cache (t k) := by
    intro k hk
    have htk1_le : t (k + 1) ≤ T := ht_le (k + 1) hk
    refine hexec.cache_eq_of_no_refresh (b := t (k + 1)) (by omega) fun s hs1 hs2 ↦ ?_
    exact not_mem_between_nthSmallest hk hs1 hs2
  have htail : ∀ s, t (R - 1) ≤ s → s ≤ T → cache s = cache (t (R - 1)) := by
    intro s hs1 hs2
    refine hexec.cache_eq_of_no_refresh (a := t (R - 1)) (b := T + 1) le_rfl
      (fun u hu1 _ ↦ not_mem_after_last_nthSmallest hS_ne hu1) s hs1 (by omega)
  have htrig : ∀ k, k + 1 < R →
      (1 + ε) * paramCost w τ (A_rec (k + 1)) (V (t (k + 1))) <
        paramCost w τ (A_rec k) (V (t (k + 1))) := by
    intro k hk
    have htk_lt : t k < t (k + 1) := ht_strict k hk
    have hmem1 : t (k + 1) ∈ S := nthSmallest_mem hk
    rcases (mem_onlineRefreshSteps_iff w τ ε ℱ hℱ T V cache (t (k + 1))).mp hmem1 with
      h0 | ⟨_, _, hgt⟩
    · omega
    · have hprev_eq : cache (t (k + 1) - 1) = cache (t k) :=
        hbetween k hk (t (k + 1) - 1) (by omega) (by omega)
      have hmin_eq : paramCost w τ (A_rec (k + 1)) (V (t (k + 1))) =
          minParamCost w τ ℱ hℱ (V (t (k + 1))) :=
        ((isParamMinimizer_iff_eq_minParamCost w τ ℱ hℱ (V (t (k + 1))) (A_rec (k + 1))).mp
          (hmin (k + 1) hk)).2
      dsimp [A_rec] at hmin_eq ⊢
      rw [hprev_eq, ← hmin_eq] at hgt
      exact hgt
  refine ⟨{
    one_le_R := hR1
    t_zero := ht0
    t_strict := ht_strict
    t_le_T := ht_le
    minimizer := hmin
    trigger := htrig
  }, ?_, hbetween, htail⟩
  dsimp [A_rec]
  rw [ht0]

/-- When `A_t` minimizes `C_τ(·, V_t)` at every `t ≤ T` and every transition `1 ≤ t ≤ T` strictly
triggers distortion, `A` is a valid `IsFullOnlineExactLazyCache` with `onlineRecoveryCount = T + 1`. -/
theorem isFullOnlineExactLazyCache_of_strict_step_triggers {U : Type*} [DecidableEq U]
    {w : U → ℝ} {τ ε : ℝ} {ℱ : Finset (Finset U)} (hℱ : ℱ.Nonempty)
    {T : ℕ} {V A : ℕ → Finset U}
    (hmin : ∀ t ≤ T, IsParamMinimizer w τ ℱ (V t) (A t))
    (htrig : ∀ t, 1 ≤ t → t ≤ T →
      (1 + ε) * paramCost w τ (A t) (V t) < paramCost w τ (A (t - 1)) (V t)) :
    IsFullOnlineExactLazyCache w τ ε ℱ hℱ T V A ∧
    onlineRecoveryCount w τ ε ℱ hℱ T V A = T + 1 := by
  have hmin_eq : ∀ t ≤ T, paramCost w τ (A t) (V t) = minParamCost w τ ℱ hℱ (V t) := fun t ht ↦
    ((isParamMinimizer_iff_eq_minParamCost w τ ℱ hℱ (V t) (A t)).mp (hmin t ht)).2
  have hexec : IsFullOnlineExactLazyCache w τ ε ℱ hℱ T V A := {
    init_min := hmin 0 (Nat.zero_le T)
    lazy_keep := fun t ht hle ↦ by
      have hgt := htrig (t + 1) (by omega) (by omega)
      rw [Nat.add_sub_cancel, hmin_eq (t + 1) (by omega)] at hgt
      linarith
    exact_refresh := fun t ht _ ↦ hmin (t + 1) (by omega)
  }
  have hsteps : onlineRefreshSteps w τ ε ℱ hℱ T V A = insert 0 (Finset.Icc 1 T) := by
    ext s
    rw [mem_onlineRefreshSteps_iff]
    simp only [Finset.mem_insert, Finset.mem_Icc]
    constructor
    · rintro (rfl | ⟨h1, h2, _⟩)
      · exact Or.inl rfl
      · exact Or.inr ⟨h1, h2⟩
    · rintro (rfl | ⟨h1, h2⟩)
      · exact Or.inl rfl
      · refine Or.inr ⟨h1, h2, ?_⟩
        rw [← hmin_eq s h2]
        exact htrig s h1 h2
  refine ⟨hexec, ?_⟩
  unfold onlineRecoveryCount
  rw [hsteps, card_insert_zero_Icc_one]

/-- Direct Theorem 4C(2) unconditional upper bound and zero-residual collapse on the full
step-by-step online execution machine `IsFullOnlineExactLazyCache`. -/
theorem thm4C_2_full_online_unconditional_upper_bound {U : Type*} [DecidableEq U]
    {w : U → ℝ} (hw : ∀ u, 0 ≤ w u) {τ ε : ℝ} (hτ0 : 0 < τ) (hτ1 : τ ≤ 1) (hε : 0 < ε)
    {ℱ : Finset (Finset U)} {hℱ : ℱ.Nonempty} {T : ℕ} {V cache : ℕ → Finset U}
    (hV_mono : ∀ s₁ s₂, s₁ ≤ s₂ → s₂ ≤ T → V s₁ ⊆ V s₂)
    (hexec : IsFullOnlineExactLazyCache w τ ε ℱ hℱ T V cache) :
    onlineRecoveryCount w τ ε ℱ hℱ T V cache ≤ RStar τ ε ∧
    (setCost w (cache 0 \ V 0) = 0 → onlineRecoveryCount w τ ε ℱ hℱ T V cache = 1) := by
  rcases hexec.extractLazyExactRecoverySeq with ⟨hseq, _, _, _⟩
  have hup := thm4C_2_unconditional_upper_bound hw hτ0 hτ1 hε hV_mono hseq
  have hcontr := eq4_6c_residual_contraction hw hτ0.le hτ1 hε hV_mono hseq
  refine ⟨hup, fun hr0 ↦ hcontr.2 ?_⟩
  dsimp only
  rw [hseq.t_zero]
  exact hr0

/-- Zero initial residual collapses the full online execution to its initial extraction for every
`τ ∈ [0, 1]`, including the pure incremental endpoint `τ = 0`. -/
theorem thm4C_2_full_online_zero_residual_collapse {U : Type*} [DecidableEq U]
    {w : U → ℝ} (hw : ∀ u, 0 ≤ w u) {τ ε : ℝ}
    (hτ0 : 0 ≤ τ) (hτ1 : τ ≤ 1) (hε : 0 < ε)
    {ℱ : Finset (Finset U)} {hℱ : ℱ.Nonempty} {T : ℕ} {V cache : ℕ → Finset U}
    (hV_mono : ∀ s₁ s₂, s₁ ≤ s₂ → s₂ ≤ T → V s₁ ⊆ V s₂)
    (hexec : IsFullOnlineExactLazyCache w τ ε ℱ hℱ T V cache)
    (hr0 : setCost w (cache 0 \ V 0) = 0) :
    onlineRecoveryCount w τ ε ℱ hℱ T V cache = 1 := by
  rcases hexec.extractLazyExactRecoverySeq with ⟨hseq, _, _, _⟩
  apply (eq4_6c_residual_contraction hw hτ0 hτ1 hε hV_mono hseq).2
  dsimp only
  rw [hseq.t_zero]
  exact hr0

/-- Unclamped instance-specific ceiling expression from Vol. I Eq. (4.6d) parenthetical
(`0 < τ ≤ 1`, `ε > 0`):
`⌈log(1 + ((1 - τ) / τ) * (r₀ / (r₀ + v₀))) / log(1 + ε * (1 - τ))⌉₊` for `0 < τ < 1`,
and `⌈r₀ / (ε * (r₀ + v₀))⌉₊` for `τ = 1`. -/
noncomputable def RStarInstance (τ ε r₀ v₀ : ℝ) : ℕ :=
  if τ < 1 then
    ⌈Real.log (1 + ((1 - τ) / τ) * (r₀ / (r₀ + v₀))) / Real.log (1 + ε * (1 - τ))⌉₊
  else
    ⌈r₀ / (ε * (r₀ + v₀))⌉₊

/-- Theorem 4C(2), Refined Instance-Specific Upper Bound (Vol. I Eq. 4.6d parenthetical &
Vol. III §D.8(a)):
- Under `0 < r_0`, `R ≤ RStarInstance τ ε r_0 v_0 ≤ RStar τ ε`;
- For all `0 ≤ r_0` (in particular whenever `0 < r_0 + v_0`, covering `r_0 = 0, v_0 > 0`),
  `R ≤ max 1 (RStarInstance τ ε r_0 v_0)`. -/
theorem thm4C_2_refined_instance_upper_bound {U : Type*} [DecidableEq U]
    {w : U → ℝ} (hw : ∀ u, 0 ≤ w u) {τ ε : ℝ} (hτ0 : 0 < τ) (hτ1 : τ ≤ 1) (hε : 0 < ε)
    {ℱ : Finset (Finset U)} {T R : ℕ} {V : ℕ → Finset U}
    (hV_mono : ∀ s₁ s₂, s₁ ≤ s₂ → s₂ ≤ T → V s₁ ⊆ V s₂)
    {t : ℕ → ℕ} {A_rec : ℕ → Finset U}
    (hseq : IsLazyExactRecoverySeq w τ ε ℱ T V R t A_rec) :
    let r₀ := setCost w (A_rec 0 \ V (t 0))
    let v₀ := setCost w (V (t 0))
    (0 < r₀ → R ≤ RStarInstance τ ε r₀ v₀ ∧ RStarInstance τ ε r₀ v₀ ≤ RStar τ ε) ∧
    R ≤ max 1 (RStarInstance τ ε r₀ v₀) := by
  intro r₀ v₀
  have hcontr := eq4_6c_residual_contraction hw hτ0.le hτ1 hε hV_mono hseq
  let r : ℕ → ℝ := fun k ↦ setCost w (A_rec k \ V (t k))
  let v : ℕ → ℝ := fun k ↦ setCost w (V (t k))
  have hr_eq : r 0 = r₀ := rfl
  have hv_eq : v 0 = v₀ := rfl
  have hv0_nn : 0 ≤ v₀ := setCost_nonneg hw _
  have hpos_case : 0 < r₀ → R ≤ RStarInstance τ ε r₀ v₀ ∧ RStarInstance τ ε r₀ v₀ ≤ RStar τ ε := by
    intro hr0_pos
    have hrv_pos : 0 < r₀ + v₀ := by linarith
    have hinst_le : RStarInstance τ ε r₀ v₀ ≤ RStar τ ε := by
      unfold RStarInstance RStar
      split_ifs with hτ_lt
      · have h1mτ : 0 < 1 - τ := by linarith
        have ha1 : 1 < 1 + ε * (1 - τ) := by
          have : 0 < ε * (1 - τ) := mul_pos hε h1mτ
          linarith
        have hfrac_le : r₀ / (r₀ + v₀) ≤ 1 := (div_le_one hrv_pos).mpr (by linarith)
        have hcoef_pos : 0 < (1 - τ) / τ := div_pos h1mτ hτ0
        have hfrac_pos : 0 < r₀ / (r₀ + v₀) := div_pos hr0_pos hrv_pos
        have harg_pos : 0 < 1 + ((1 - τ) / τ) * (r₀ / (r₀ + v₀)) := by
          have : 0 < ((1 - τ) / τ) * (r₀ / (r₀ + v₀)) := mul_pos hcoef_pos hfrac_pos
          linarith
        have harg_le : 1 + ((1 - τ) / τ) * (r₀ / (r₀ + v₀)) ≤ 1 / τ := by
          have h1 : ((1 - τ) / τ) * (r₀ / (r₀ + v₀)) ≤ (1 - τ) / τ := by
            nlinarith
          have hid : 1 + (1 - τ) / τ = 1 / τ := by
            field_simp [ne_of_gt hτ0]
            ring
          linarith
        exact Nat.ceil_mono (div_le_div_of_nonneg_right
          (Real.log_le_log harg_pos harg_le) (Real.log_pos ha1).le)
      · have hτ_eq : τ = 1 := by linarith
        have hden_pos : 0 < ε * (r₀ + v₀) := mul_pos hε hrv_pos
        have hdiv_le : r₀ / (ε * (r₀ + v₀)) ≤ 1 / ε := by
          have h1 : r₀ / (ε * (r₀ + v₀)) ≤ (r₀ + v₀) / (ε * (r₀ + v₀)) :=
            div_le_div_of_nonneg_right (by linarith) hden_pos.le
          have h2 : (r₀ + v₀) / (ε * (r₀ + v₀)) = 1 / ε := by
            field_simp [ne_of_gt hε, ne_of_gt hrv_pos]
          linarith
        exact Nat.ceil_mono hdiv_le
    refine ⟨?_, hinst_le⟩
    by_cases hR1 : R ≤ 1
    · refine le_trans hR1 ?_
      unfold RStarInstance
      split_ifs with hτ_lt
      · have h1mτ : 0 < 1 - τ := by linarith
        have ha1 : 1 < 1 + ε * (1 - τ) := by
          have : 0 < ε * (1 - τ) := mul_pos hε h1mτ
          linarith
        have harg1 : 1 < 1 + ((1 - τ) / τ) * (r₀ / (r₀ + v₀)) := by
          have : 0 < ((1 - τ) / τ) * (r₀ / (r₀ + v₀)) :=
            mul_pos (div_pos h1mτ hτ0) (div_pos hr0_pos hrv_pos)
          linarith
        exact Nat.ceil_pos.mpr (div_pos (Real.log_pos harg1) (Real.log_pos ha1))
      · exact Nat.ceil_pos.mpr (div_pos hr0_pos (mul_pos hε hrv_pos))
    · have hR2 : 2 ≤ R := by omega
      have hstep_strict : ∀ k, k + 1 < R →
          (1 + ε * (1 - τ)) * r (k + 1) + ε * τ * (r₀ + v₀) < r k := fun k hk ↦
        lt_of_le_of_lt (hcontr.1 k hk).2 (hcontr.1 k hk).1
      unfold RStarInstance
      split_ifs with hτ_lt
      · let a : ℝ := 1 + ε * (1 - τ)
        let C : ℝ := τ * (r₀ + v₀) / (1 - τ)
        have h1mτ : 0 < 1 - τ := by linarith
        have ha1 : 1 < a := by
          dsimp [a]
          have : 0 < ε * (1 - τ) := mul_pos hε h1mτ
          linarith
        have ha_pos : 0 < a := lt_trans zero_lt_one ha1
        have hC_pos : 0 < C := div_pos (mul_pos hτ0 hrv_pos) h1mτ
        have haff : ∀ k, k + 1 < R → a * (r (k + 1) + C) < r k + C := by
          intro k hk
          have hid : a * (r (k + 1) + C) - C = a * r (k + 1) + ε * τ * (r₀ + v₀) := by
            dsimp [a, C]
            field_simp [ne_of_gt h1mτ]
            ring
          have hs := hstep_strict k hk
          change a * r (k + 1) + ε * τ * (r₀ + v₀) < r k at hs
          linarith
        have hpow := affine_contraction_pow_lt ha_pos haff (R - 1) (by omega) (by omega)
        have hr_last_nn : 0 ≤ r (R - 1) := setCost_nonneg hw _
        have hpowC : a ^ (R - 1) * C < r₀ + C := by
          calc a ^ (R - 1) * C
              ≤ a ^ (R - 1) * (r (R - 1) + C) :=
                mul_le_mul_of_nonneg_left (by linarith) (pow_pos ha_pos _).le
            _ < r 0 + C := hpow
            _ = r₀ + C := by rw [hr_eq]
        have hid : r₀ + C = (1 + ((1 - τ) / τ) * (r₀ / (r₀ + v₀))) * C := by
          dsimp [C]
          field_simp [ne_of_gt h1mτ, ne_of_gt hτ0, ne_of_gt hrv_pos]
          ring
        rw [hid] at hpowC
        have ha_pow_lt : a ^ (R - 1) < 1 + ((1 - τ) / τ) * (r₀ / (r₀ + v₀)) :=
          lt_of_mul_lt_mul_right hpowC hC_pos.le
        have hlog_lt :
            ((R - 1 : ℕ) : ℝ) * Real.log a <
              Real.log (1 + ((1 - τ) / τ) * (r₀ / (r₀ + v₀))) := by
          have hl := Real.log_lt_log (pow_pos ha_pos _) ha_pow_lt
          rwa [Real.log_pow] at hl
        have hdiv_lt :
            ((R - 1 : ℕ) : ℝ) <
              Real.log (1 + ((1 - τ) / τ) * (r₀ / (r₀ + v₀))) / Real.log a :=
          (lt_div_iff₀ (Real.log_pos ha1)).mpr hlog_lt
        have hceil := succ_le_ceil_of_lt hdiv_lt
        dsimp [a] at hceil
        omega
      · have hτ_eq : τ = 1 := by linarith
        have hne : (Finset.range (R - 1)).Nonempty :=
          Finset.nonempty_range_iff.mpr (by omega)
        have hsum_lt :
            ∑ _k ∈ Finset.range (R - 1), (ε * (r₀ + v₀)) <
              ∑ k ∈ Finset.range (R - 1), (r k - r (k + 1)) := by
          refine Finset.sum_lt_sum_of_nonempty hne fun k hk ↦ ?_
          rw [Finset.mem_range] at hk
          have hs := hstep_strict k (by omega)
          rw [hτ_eq] at hs
          linarith
        rw [Finset.sum_const, Finset.card_range, nsmul_eq_mul, sum_range_sub] at hsum_lt
        have hr_last_nn : 0 ≤ r (R - 1) := setCost_nonneg hw _
        have hprod_lt : ((R - 1 : ℕ) : ℝ) * (ε * (r₀ + v₀)) < r₀ := by
          rw [hr_eq] at hsum_lt
          linarith
        have hdiv_lt : ((R - 1 : ℕ) : ℝ) < r₀ / (ε * (r₀ + v₀)) :=
          (lt_div_iff₀ (mul_pos hε hrv_pos)).mpr hprod_lt
        have hceil := succ_le_ceil_of_lt hdiv_lt
        omega
  refine ⟨hpos_case, ?_⟩
  by_cases hr0_zero : r₀ = 0
  · have hR1 : R = 1 := hcontr.2 hr0_zero
    rw [hR1]
    exact le_max_left 1 _
  · have hr0_pos : 0 < r₀ := lt_of_le_of_ne (setCost_nonneg hw _) (Ne.symm hr0_zero)
    exact le_trans (hpos_case hr0_pos).1 (le_max_right 1 _)

/-- Direct refined instance bound for the full step-by-step online execution machine
`IsFullOnlineExactLazyCache`. -/
theorem thm4C_2_full_online_refined_instance_bound {U : Type*} [DecidableEq U]
    {w : U → ℝ} (hw : ∀ u, 0 ≤ w u) {τ ε : ℝ} (hτ0 : 0 < τ) (hτ1 : τ ≤ 1) (hε : 0 < ε)
    {ℱ : Finset (Finset U)} {hℱ : ℱ.Nonempty} {T : ℕ} {V cache : ℕ → Finset U}
    (hV_mono : ∀ s₁ s₂, s₁ ≤ s₂ → s₂ ≤ T → V s₁ ⊆ V s₂)
    (hexec : IsFullOnlineExactLazyCache w τ ε ℱ hℱ T V cache) :
    let r₀ := setCost w (cache 0 \ V 0)
    let v₀ := setCost w (V 0)
    (0 < r₀ →
      onlineRecoveryCount w τ ε ℱ hℱ T V cache ≤ RStarInstance τ ε r₀ v₀ ∧
      RStarInstance τ ε r₀ v₀ ≤ RStar τ ε) ∧
    onlineRecoveryCount w τ ε ℱ hℱ T V cache ≤ max 1 (RStarInstance τ ε r₀ v₀) := by
  intro r₀ v₀
  rcases hexec.extractLazyExactRecoverySeq with ⟨hseq, _, _, _⟩
  have href := thm4C_2_refined_instance_upper_bound hw hτ0 hτ1 hε hV_mono hseq
  dsimp only at href
  rwa [hseq.t_zero] at href

/-- Explicit `r_0 = 0, v_0 = 1, T = 0` boundary witness showing why `RStarInstance τ ε r_0 v_0`
requires `0 < r_0` (or `max 1 ...` when `r_0 = 0 < r_0 + v_0`): actual online recovery count is
`R = 1` (the mandatory initial extraction at `t = 0`), whereas the unguarded ceiling formula
`RStarInstance τ ε r_0 v_0` evaluates to `0 < 1` for every `τ ∈ (0, 1]` and `ε > 0`. -/
theorem thm4C_2_zero_residual_unguarded_ceiling_witness (τ ε : ℝ) :
    let w : Fin 1 → ℝ := fun _ ↦ 1
    let ℱ : Finset (Finset (Fin 1)) := {{0}}
    let hℱ : ℱ.Nonempty := ⟨{0}, Finset.mem_singleton_self {0}⟩
    let V : ℕ → Finset (Fin 1) := fun _ ↦ {0}
    let cache : ℕ → Finset (Fin 1) := fun _ ↦ {0}
    let r₀ := setCost w (cache 0 \ V 0)
    let v₀ := setCost w (V 0)
    r₀ = 0 ∧
    v₀ = 1 ∧
    0 < r₀ + v₀ ∧
    IsFullOnlineExactLazyCache w τ ε ℱ hℱ 0 V cache ∧
    onlineRecoveryCount w τ ε ℱ hℱ 0 V cache = 1 ∧
    RStarInstance τ ε r₀ v₀ = 0 := by
  intro w ℱ hℱ V cache r₀ v₀
  have hr0 : r₀ = 0 := by
    dsimp [r₀, cache, V]
    rw [Finset.sdiff_self]
    simp [setCost]
  have hv0 : v₀ = 1 := by
    dsimp [v₀, V]
    simp [setCost, w]
  have hmin0 : IsParamMinimizer w τ ℱ (V 0) (cache 0) := by
    refine ⟨by simp [ℱ, cache], fun B hB ↦ ?_⟩
    simp only [ℱ, Finset.mem_singleton] at hB
    subst hB
    exact le_rfl
  have hexec : IsFullOnlineExactLazyCache w τ ε ℱ hℱ 0 V cache := {
    init_min := hmin0
    lazy_keep := fun _ ht _ ↦ by omega
    exact_refresh := fun _ ht _ ↦ by omega
  }
  have hcount : onlineRecoveryCount w τ ε ℱ hℱ 0 V cache = 1 := by
    unfold onlineRecoveryCount onlineRefreshSteps
    have hIcc : Finset.Icc 1 0 = ∅ := by decide
    rw [hIcc, Finset.filter_empty]
    rfl
  have hceil : RStarInstance τ ε r₀ v₀ = 0 := by
    rw [hr0, hv0]
    unfold RStarInstance
    split_ifs <;> simp
  exact ⟨hr0, hv0, by linarith, hexec, hcount, hceil⟩

/-! ### Reusable `(2M + 1)`-Element Private/Shared Chain Topology (for C53, C54(a), C56) -/

/-- Element weights on `Fin (2 * M + 1)`: indices `0..M` are private elements `p_0..p_M` with
weight `wp k`, and indices `(M + 1)..(2M)` are shared elements `s_1..s_M` with weight `ws i`. -/
def chainWeight (M : ℕ) (wp ws : ℕ → ℝ) (u : Fin (2 * M + 1)) : ℝ :=
  if u.val ≤ M then wp u.val else ws (u.val - (M + 1))

/-- Monotone paid set `V_t = {s_1, ..., s_t}` (`t ≥ 0`) in `Fin (2 * M + 1)`. -/
def chainPaidSet (M t : ℕ) : Finset (Fin (2 * M + 1)) :=
  Finset.univ.filter fun u ↦ M + 1 ≤ u.val ∧ u.val ≤ M + t

/-- Candidate support `A_k = {s_1, ..., s_k, p_k}` for `k ≤ M` in `Fin (2 * M + 1)`. -/
def chainSupport (M k : ℕ) : Finset (Fin (2 * M + 1)) :=
  if hk : k ≤ M then insert ⟨k, by omega⟩ (chainPaidSet M k) else ∅

/-- Candidate support family `ℱ = {A_0, ..., A_M}` on `Fin (2 * M + 1)`. -/
def chainFamily (M : ℕ) : Finset (Finset (Fin (2 * M + 1))) :=
  (Finset.range (M + 1)).image (chainSupport M)

lemma chainPaidSet_zero (M : ℕ) : chainPaidSet M 0 = ∅ := by
  ext u
  simp only [chainPaidSet, Finset.mem_filter, Finset.mem_univ, true_and, Finset.notMem_empty,
    iff_false]
  omega

lemma chainPaidSet_mono (M : ℕ) {t₁ t₂ : ℕ} (h : t₁ ≤ t₂) :
    chainPaidSet M t₁ ⊆ chainPaidSet M t₂ := by
  intro u hu
  simp only [chainPaidSet, Finset.mem_filter, Finset.mem_univ, true_and] at hu ⊢
  omega

lemma setCost_chainPaidSet (M : ℕ) (wp ws : ℕ → ℝ) {t : ℕ} (ht : t ≤ M) :
    setCost (chainWeight M wp ws) (chainPaidSet M t) = ∑ i ∈ Finset.range t, ws i := by
  induction t with
  | zero =>
    rw [chainPaidSet_zero, Finset.range_zero]
    simp [setCost]
  | succ t ih =>
    have htM : t ≤ M := by omega
    let s_t : Fin (2 * M + 1) := ⟨M + 1 + t, by omega⟩
    have hEq : chainPaidSet M (t + 1) = insert s_t (chainPaidSet M t) := by
      ext u
      simp only [chainPaidSet, Finset.mem_filter, Finset.mem_univ, true_and, Finset.mem_insert,
        Fin.ext_iff, s_t]
      omega
    have hnot : s_t ∉ chainPaidSet M t := by
      simp only [chainPaidSet, Finset.mem_filter, Finset.mem_univ, true_and, s_t]
      omega
    have hw_st : chainWeight M wp ws s_t = ws t := by
      unfold chainWeight
      have hgt : ¬ (s_t.val ≤ M) := by dsimp [s_t]; omega
      simp only [hgt, ↓reduceIte]
      dsimp [s_t]
      congr 1
      omega
    unfold setCost at ih ⊢
    rw [hEq, Finset.sum_insert hnot, ih htM, hw_st, Finset.sum_range_succ, add_comm]

lemma setCost_chainSupport_sdiff_of_le (M : ℕ) (wp ws : ℕ → ℝ) {k t : ℕ}
    (hkt : k ≤ t) (ht : t ≤ M) :
    setCost (chainWeight M wp ws) (chainSupport M k \ chainPaidSet M t) = wp k := by
  have hkM : k ≤ M := le_trans hkt ht
  let p_k : Fin (2 * M + 1) := ⟨k, by omega⟩
  have hsupp : chainSupport M k = insert p_k (chainPaidSet M k) := by
    simp [chainSupport, hkM, p_k]
  have hsub : chainPaidSet M k ⊆ chainPaidSet M t := chainPaidSet_mono M hkt
  have hsdiff : insert p_k (chainPaidSet M k) \ chainPaidSet M t = {p_k} := by
    ext u
    simp only [Finset.mem_sdiff, Finset.mem_insert, Finset.mem_singleton]
    constructor
    · rintro ⟨ rfl | huk, hnot⟩
      · rfl
      · exact False.elim (hnot (hsub huk))
    · rintro rfl
      refine ⟨Or.inl rfl, ?_⟩
      simp only [chainPaidSet, Finset.mem_filter, Finset.mem_univ, true_and, p_k]
      omega
  rw [hsupp, hsdiff]
  simp only [setCost, Finset.sum_singleton, chainWeight, p_k, hkM, ↓reduceIte]

lemma setCost_chainSupport_sdiff_of_ge (M : ℕ) (wp ws : ℕ → ℝ) {k t : ℕ}
    (htk : t ≤ k) (hk : k ≤ M) :
    setCost (chainWeight M wp ws) (chainSupport M k \ chainPaidSet M t) =
      wp k + (∑ i ∈ Finset.range k, ws i - ∑ i ∈ Finset.range t, ws i) := by
  have htM : t ≤ M := le_trans htk hk
  let p_k : Fin (2 * M + 1) := ⟨k, by omega⟩
  have hsupp : chainSupport M k = insert p_k (chainPaidSet M k) := by
    simp [chainSupport, hk, p_k]
  have hsdiff : insert p_k (chainPaidSet M k) \ chainPaidSet M t =
      insert p_k (chainPaidSet M k \ chainPaidSet M t) := by
    ext u
    simp only [Finset.mem_sdiff, Finset.mem_insert, chainPaidSet, Finset.mem_filter,
      Finset.mem_univ, true_and, Fin.ext_iff, p_k]
    omega
  have hp_not : p_k ∉ chainPaidSet M k \ chainPaidSet M t := by
    simp only [Finset.mem_sdiff, chainPaidSet, Finset.mem_filter, Finset.mem_univ, true_and, p_k]
    omega
  have hsub : chainPaidSet M t ⊆ chainPaidSet M k := chainPaidSet_mono M htk
  have hv_split := setCost_sdiff_add_inter (chainWeight M wp ws) (chainPaidSet M k) (chainPaidSet M t)
  rw [Finset.inter_eq_right.mpr hsub, setCost_chainPaidSet M wp ws hk,
    setCost_chainPaidSet M wp ws htM] at hv_split
  rw [hsupp, hsdiff]
  have hins : setCost (chainWeight M wp ws) (insert p_k (chainPaidSet M k \ chainPaidSet M t)) =
      chainWeight M wp ws p_k + setCost (chainWeight M wp ws) (chainPaidSet M k \ chainPaidSet M t) :=
    Finset.sum_insert hp_not
  rw [hins]
  have hwp : chainWeight M wp ws p_k = wp k := by
    simp only [chainWeight, p_k, hk, ↓reduceIte]
  rw [hwp]
  linarith

lemma chainSupport_mem_chainFamily (M : ℕ) {k : ℕ} (hk : k ≤ M) :
    chainSupport M k ∈ chainFamily M :=
  Finset.mem_image.mpr ⟨k, Finset.mem_range.mpr (by omega), rfl⟩

lemma chainSupport_inj (M : ℕ) {j k : ℕ} (hj : j ≤ M) (hk : k ≤ M)
    (hEq : chainSupport M j = chainSupport M k) : j = k := by
  let p_j : Fin (2 * M + 1) := ⟨j, by omega⟩
  have hmem : p_j ∈ chainSupport M j := by
    simp only [chainSupport, hj, ↓reduceDIte]
    exact Finset.mem_insert_self _ _
  rw [hEq] at hmem
  simp only [chainSupport, hk, ↓reduceDIte, Finset.mem_insert] at hmem
  rcases hmem with hpk | hpaid
  · exact congrArg Fin.val hpk
  · simp only [chainPaidSet, Finset.mem_filter, Finset.mem_univ, true_and, p_j] at hpaid
    omega

/-! ### Counterexample C53: Explicit `(2M + 1)`-Element Tight Attainment `R = R*(τ, ε)` -/

/-- Unperturbed affine recurrence `ρ_0 = 1`, `ρ_{k+1} = (ρ_k - ε τ) / (1 + ε(1 - τ))` (Vol. III §D.8(b)). -/
noncomputable def c53UnperturbedSeq (τ ε : ℝ) : ℕ → ℝ
  | 0 => 1
  | k + 1 => (c53UnperturbedSeq τ ε k - ε * τ) / (1 + ε * (1 - τ))

/-- Perturbation slack `ξ = ρ_M / (2 (M + 1))` ensuring `1 = r_0 > r_1 > ... > r_M > 0`. -/
noncomputable def c53SlackXi (τ ε : ℝ) : ℝ :=
  let M := RStar τ ε - 1
  c53UnperturbedSeq τ ε M / (2 * ((M : ℝ) + 1))

/-- Perturbed residual sequence `r_0 = 1`, `r_{k+1} = (r_k - ε τ - ξ) / (1 + ε(1 - τ))`. -/
noncomputable def c53ResidualSeq (τ ε : ℝ) : ℕ → ℝ
  | 0 => 1
  | k + 1 => (c53ResidualSeq τ ε k - ε * τ - c53SlackXi τ ε) / (1 + ε * (1 - τ))

/-- Tie-breaking private increment `η = ξ / (4 (1 + ε) (M + 1))` for C53. -/
noncomputable def c53Eta (τ ε : ℝ) : ℝ :=
  let M := RStar τ ε - 1
  c53SlackXi τ ε / (4 * (1 + ε) * ((M : ℝ) + 1))

lemma c53Unperturbed_pos_at_M {τ ε : ℝ} (hτ0 : 0 < τ) (hτ1 : τ ≤ 1) (hε : 0 < ε) :
    0 < c53UnperturbedSeq τ ε (RStar τ ε - 1) := by
  let M := RStar τ ε - 1
  change 0 < c53UnperturbedSeq τ ε M
  by_cases hM0 : M = 0
  · rw [hM0]; simp [c53UnperturbedSeq]
  by_cases hτ_lt : τ < 1
  · let a : ℝ := 1 + ε * (1 - τ)
    have h1mτ : 0 < 1 - τ := by linarith
    have ha1 : 1 < a := by
      dsimp [a]
      have : 0 < ε * (1 - τ) := mul_pos hε h1mτ
      linarith
    have ha_pos : 0 < a := lt_trans zero_lt_one ha1
    have hinv : ∀ k : ℕ, a ^ k * ((1 - τ) * c53UnperturbedSeq τ ε k + τ) = 1 := by
      intro k
      induction k with
      | zero => simp [c53UnperturbedSeq]
      | succ k ih =>
        have hstep : a * ((1 - τ) * c53UnperturbedSeq τ ε (k + 1) + τ) =
            (1 - τ) * c53UnperturbedSeq τ ε k + τ := by
          dsimp [c53UnperturbedSeq, a]
          have ha_ne : 1 + ε * (1 - τ) ≠ 0 := ne_of_gt ha_pos
          field_simp [ha_ne]
          ring
        calc a ^ (k + 1) * ((1 - τ) * c53UnperturbedSeq τ ε (k + 1) + τ)
            = a ^ k * (a * ((1 - τ) * c53UnperturbedSeq τ ε (k + 1) + τ)) := by ring
          _ = a ^ k * ((1 - τ) * c53UnperturbedSeq τ ε k + τ) := by rw [hstep]
          _ = 1 := ih
    have hlog_pos : 0 < Real.log (1 / τ) / Real.log a :=
      div_pos (Real.log_pos ((one_lt_div hτ0).mpr hτ_lt)) (Real.log_pos ha1)
    have hM_lt : (M : ℝ) < Real.log (1 / τ) / Real.log a := by
      dsimp [M]
      rw [RStar_of_lt_one hτ_lt]
      exact pred_ceil_lt hlog_pos
    have hlog_pow : Real.log (a ^ M) < Real.log (1 / τ) := by
      rw [Real.log_pow]
      exact (lt_div_iff₀ (Real.log_pos ha1)).mp hM_lt
    have hpow_lt : a ^ M < 1 / τ :=
      (Real.log_lt_log_iff (pow_pos ha_pos M) (div_pos one_pos hτ0)).mp hlog_pow
    have hpow_tau : a ^ M * τ < 1 := (lt_div_iff₀ hτ0).mp hpow_lt
    have hM_inv := hinv M
    have hprod_pos : 0 < a ^ M * (1 - τ) * c53UnperturbedSeq τ ε M := by linarith
    have hfac_pos : 0 < a ^ M * (1 - τ) := mul_pos (pow_pos ha_pos M) h1mτ
    exact pos_of_mul_pos_right hprod_pos hfac_pos.le
  · have hτ_eq : τ = 1 := by linarith
    subst hτ_eq
    have hlin : ∀ k : ℕ, c53UnperturbedSeq 1 ε k = 1 - (k : ℝ) * ε := by
      intro k
      induction k with
      | zero => simp [c53UnperturbedSeq]
      | succ k ih =>
        simp only [c53UnperturbedSeq, ih, sub_self, mul_zero, add_zero, mul_one, div_one,
          Nat.cast_add, Nat.cast_one]
        ring
    rw [hlin M]
    have hM_lt : (M : ℝ) < 1 / ε := by
      dsimp [M]
      rw [RStar_one]
      exact pred_ceil_lt (div_pos one_pos hε)
    have hMe : (M : ℝ) * ε < 1 := (lt_div_iff₀ hε).mp hM_lt
    linarith

lemma c53ResidualSeq_properties {τ ε : ℝ} (hτ0 : 0 < τ) (hτ1 : τ ≤ 1) (hε : 0 < ε) :
    let M := RStar τ ε - 1
    let ξ := c53SlackXi τ ε
    0 < ξ ∧
    (∀ k, c53ResidualSeq τ ε k =
      (1 + ε * (1 - τ)) * c53ResidualSeq τ ε (k + 1) + ε * τ + ξ) ∧
    (∀ k ≤ M, 0 < c53ResidualSeq τ ε k) ∧
    (∀ k < M, ξ < c53ResidualSeq τ ε k - c53ResidualSeq τ ε (k + 1)) := by
  intro M ξ
  have hρ_pos : 0 < c53UnperturbedSeq τ ε M := c53Unperturbed_pos_at_M hτ0 hτ1 hε
  have hξ_pos : 0 < ξ := by
    dsimp [ξ, c53SlackXi]
    exact div_pos hρ_pos (by positivity)
  let a : ℝ := 1 + ε * (1 - τ)
  have ha1 : 1 ≤ a := by
    dsimp [a]
    have : 0 ≤ ε * (1 - τ) := mul_nonneg hε.le (by linarith)
    linarith
  have ha_pos : 0 < a := lt_of_lt_of_le zero_lt_one ha1
  have hrec : ∀ k, c53ResidualSeq τ ε k = a * c53ResidualSeq τ ε (k + 1) + ε * τ + ξ := by
    intro k
    dsimp [c53ResidualSeq, a, ξ]
    field_simp [ne_of_gt ha_pos]
    ring
  have hdiff_le : ∀ k : ℕ, c53UnperturbedSeq τ ε k - c53ResidualSeq τ ε k ≤ (k : ℝ) * ξ ∧
      0 ≤ c53UnperturbedSeq τ ε k - c53ResidualSeq τ ε k := by
    intro k
    induction k with
    | zero => simp [c53UnperturbedSeq, c53ResidualSeq]
    | succ k ih =>
      have hEq : c53UnperturbedSeq τ ε (k + 1) - c53ResidualSeq τ ε (k + 1) =
          (c53UnperturbedSeq τ ε k - c53ResidualSeq τ ε k + ξ) / a := by
        dsimp [c53UnperturbedSeq, c53ResidualSeq, a, ξ]
        field_simp [ne_of_gt ha_pos]
        ring
      rw [hEq]
      have hnum_nn : 0 ≤ c53UnperturbedSeq τ ε k - c53ResidualSeq τ ε k + ξ := by
        linarith [ih.2]
      refine ⟨?_, div_nonneg hnum_nn ha_pos.le⟩
      have hdiv_le : (c53UnperturbedSeq τ ε k - c53ResidualSeq τ ε k + ξ) / a ≤
          c53UnperturbedSeq τ ε k - c53ResidualSeq τ ε k + ξ :=
        div_le_self hnum_nn ha1
      rw [Nat.cast_add, Nat.cast_one]
      linarith [ih.1]
  have hrM_pos : 0 < c53ResidualSeq τ ε M := by
    have hM := (hdiff_le M).1
    have hMξ : (M : ℝ) * ξ < c53UnperturbedSeq τ ε M := by
      dsimp [ξ, c53SlackXi]
      have hden : (0 : ℝ) < 2 * ((M : ℝ) + 1) := by positivity
      rw [mul_div_assoc', div_lt_iff₀ hden]
      nlinarith
    linarith
  have hback : ∀ d ≤ M, 0 < c53ResidualSeq τ ε (M - d) := by
    intro d
    induction d with
    | zero => intro _; simpa using hrM_pos
    | succ d ih =>
      intro hd
      have hnext : 0 < c53ResidualSeq τ ε (M - d) := ih (by omega)
      have hidx : M - (d + 1) + 1 = M - d := by omega
      have hr := hrec (M - (d + 1))
      rw [hidx] at hr
      have ha_mul : 0 < a * c53ResidualSeq τ ε (M - d) := mul_pos ha_pos hnext
      have het : 0 < ε * τ := mul_pos hε hτ0
      linarith
  have hall_pos : ∀ k ≤ M, 0 < c53ResidualSeq τ ε k := by
    intro k hk
    have hEq : M - (M - k) = k := by omega
    rw [← hEq]
    exact hback (M - k) (by omega)
  refine ⟨hξ_pos, hrec, hall_pos, fun k hk ↦ ?_⟩
  have hr := hrec k
  have hk1_pos : 0 < c53ResidualSeq τ ε (k + 1) := hall_pos (k + 1) (by omega)
  have h1 : (a - 1) * c53ResidualSeq τ ε (k + 1) ≥ 0 :=
    mul_nonneg (by linarith) hk1_pos.le
  have het : 0 < ε * τ := mul_pos hε hτ0
  linarith

/-- Counterexample C53 (Vol. I Theorem 4C(2), Vol. III §D.8(b), Vol. IV §3 C53):
For every `τ ∈ (0, 1]` and `ε > 0` (`M = RStar τ ε - 1`), there is an explicit finite instance on
`Fin (2 * M + 1)` (`2M + 1` elements) with strictly positive weights, monotone paid sets
`V_0 ⊆ ... ⊆ V_M`, and `(M + 1)` supports `A_0, ..., A_M` such that `A_t` is the **strict unique**
minimizer at every `t ∈ {0, ..., M}` and every step `t = 1, ..., M` strictly triggers lazy recovery,
attaining `R = M + 1 = RStar τ ε`. -/
theorem c53_tight_lower_bound_witness {τ ε : ℝ} (hτ0 : 0 < τ) (hτ1 : τ ≤ 1) (hε : 0 < ε) :
    let M := RStar τ ε - 1
    let r := c53ResidualSeq τ ε
    let η := c53Eta τ ε
    let w := chainWeight M (fun k ↦ r k + (k : ℝ) * η) (fun i ↦ r i - r (i + 1))
    let V := chainPaidSet M
    let A := chainSupport M
    let ℱ := chainFamily M
    Fintype.card (Fin (2 * M + 1)) = 2 * M + 1 ∧
    (∀ u, 0 < w u) ∧
    V 0 = ∅ ∧
    (∀ t₁ t₂, t₁ ≤ t₂ → t₂ ≤ M → V t₁ ⊆ V t₂) ∧
    (∀ t ≤ M, IsStrictParamMinimizer w τ ℱ (V t) (A t)) ∧
    (∀ t, 1 ≤ t → t ≤ M →
      (1 + ε) * paramCost w τ (A t) (V t) < paramCost w τ (A (t - 1)) (V t)) ∧
    IsLazyExactRecoverySeq w τ ε ℱ M V (RStar τ ε) (fun k ↦ k) A := by
  intro M r η w V A ℱ
  rcases c53ResidualSeq_properties hτ0 hτ1 hε with ⟨hξ_pos, hrec, hr_pos, hstep_gap⟩
  let ξ := c53SlackXi τ ε
  have hη_pos : 0 < η := by
    dsimp [η, c53Eta]
    have h1e : 0 < 1 + ε := by linarith
    positivity
  have hη_lt_xi4 : η < ξ / 4 := by
    dsimp [η, c53Eta, ξ]
    have hden : 1 < (1 + ε) * ((M : ℝ) + 1) := by
      have : (0 : ℝ) ≤ M := Nat.cast_nonneg M
      nlinarith
    have h4 : 4 < 4 * (1 + ε) * ((M : ℝ) + 1) := by linarith
    exact div_lt_div_of_pos_left hξ_pos (by norm_num) h4
  have hη_bound_M : (1 + ε) * (M : ℝ) * η < ξ / 2 := by
    dsimp [η, c53Eta, ξ]
    have h1e : 0 < 1 + ε := by linarith
    have hM1 : (0 : ℝ) < (M : ℝ) + 1 := by positivity
    have hrew : (1 + ε) * (M : ℝ) * (ξ / (4 * (1 + ε) * ((M : ℝ) + 1))) =
        ξ * ((M : ℝ) / (4 * ((M : ℝ) + 1))) := by
      field_simp [ne_of_gt h1e, ne_of_gt hM1]
    change (1 + ε) * (M : ℝ) * (ξ / (4 * (1 + ε) * ((M : ℝ) + 1))) < ξ / 2
    rw [hrew]
    have hfrac : (M : ℝ) / (4 * ((M : ℝ) + 1)) < 1 / 2 := by
      rw [div_lt_div_iff₀ (by positivity) (by norm_num)]
      linarith [Nat.cast_nonneg (α := ℝ) M]
    nlinarith
  have hw_pos : ∀ u : Fin (2 * M + 1), 0 < w u := by
    intro u
    dsimp [w, chainWeight]
    split_ifs with hu
    · have hr_u := hr_pos u.val hu
      have hkn : (0 : ℝ) ≤ (u.val : ℝ) * η := mul_nonneg (Nat.cast_nonneg _) hη_pos.le
      linarith
    · have hi : u.val - (M + 1) < M := by omega
      have hgap := hstep_gap (u.val - (M + 1)) hi
      linarith
  have hv_cost : ∀ t ≤ M, setCost w (V t) = 1 - r t := by
    intro t ht
    dsimp [w, V]
    rw [setCost_chainPaidSet M _ _ ht, sum_range_sub r t]
    simp [r, c53ResidualSeq]
  have hf_strict_dec : ∀ j k, j < k → k ≤ M → r k + (k : ℝ) * η < r j + (j : ℝ) * η := by
    intro j k hjk hkM
    induction k with
    | zero => omega
    | succ k ih =>
      have hstep1 : r (k + 1) + ((k + 1 : ℕ) : ℝ) * η < r k + (k : ℝ) * η := by
        have hgap := hstep_gap k (by omega)
        rw [Nat.cast_add, Nat.cast_one]
        linarith
      by_cases hjk' : j = k
      · subst hjk'; exact hstep1
      · exact lt_trans hstep1 (ih (by omega) (by omega))
  have hstrict_min : ∀ t ≤ M, IsStrictParamMinimizer w τ ℱ (V t) (A t) := by
    intro t ht
    rw [(eq4_6_instantaneous_minimizer_invariance w τ ℱ (V t) (A t)).2.2]
    refine ⟨chainSupport_mem_chainFamily M ht, fun B hB hne ↦ ?_⟩
    rcases Finset.mem_image.mp hB with ⟨j, hj_range, rfl⟩
    have hjM : j ≤ M := by rw [Finset.mem_range] at hj_range; omega
    have hjt_ne : j ≠ t := fun hEq ↦ hne (hEq ▸ rfl)
    have hAt : setCost w (A t \ V t) = r t + (t : ℝ) * η :=
      setCost_chainSupport_sdiff_of_le M _ _ le_rfl ht
    rw [hAt]
    by_cases hjt : j < t
    · have hAj : setCost w (A j \ V t) = r j + (j : ℝ) * η :=
        setCost_chainSupport_sdiff_of_le M _ _ hjt.le ht
      rw [hAj]
      exact hf_strict_dec j t hjt ht
    · have htj : t < j := by omega
      have hAj : setCost w (A j \ V t) =
          (r j + (j : ℝ) * η) + (∑ i ∈ Finset.range j, (r i - r (i + 1)) -
            ∑ i ∈ Finset.range t, (r i - r (i + 1))) :=
        setCost_chainSupport_sdiff_of_ge M _ _ htj.le hjM
      rw [hAj, sum_range_sub r j, sum_range_sub r t]
      have ht_lt_j : (t : ℝ) < (j : ℝ) := by exact_mod_cast htj
      nlinarith
  have htrig : ∀ t, 1 ≤ t → t ≤ M →
      (1 + ε) * paramCost w τ (A t) (V t) < paramCost w τ (A (t - 1)) (V t) := by
    intro t ht1 htM
    have hcost_t : paramCost w τ (A t) (V t) = r t + (t : ℝ) * η + τ * (1 - r t) := by
      unfold paramCost
      rw [setCost_chainSupport_sdiff_of_le M _ _ le_rfl htM, hv_cost t htM]
    have hcost_prev : paramCost w τ (A (t - 1)) (V t) =
        r (t - 1) + ((t - 1 : ℕ) : ℝ) * η + τ * (1 - r t) := by
      unfold paramCost
      rw [setCost_chainSupport_sdiff_of_le M _ _ (by omega) htM, hv_cost t htM]
    have hr_prev : r (t - 1) = (1 + ε * (1 - τ)) * r t + ε * τ + ξ := by
      have h := hrec (t - 1)
      have hidx : t - 1 + 1 = t := by omega
      rwa [hidx] at h
    have hdiff : paramCost w τ (A (t - 1)) (V t) - (1 + ε) * paramCost w τ (A t) (V t) =
        ξ + ((t - 1 : ℕ) : ℝ) * η - (1 + ε) * (t : ℝ) * η := by
      rw [hcost_t, hcost_prev, hr_prev]
      ring
    have ht_le_M : (t : ℝ) ≤ (M : ℝ) := by exact_mod_cast htM
    have hte_le : (1 + ε) * (t : ℝ) * η ≤ (1 + ε) * (M : ℝ) * η :=
      mul_le_mul_of_nonneg_right
        (mul_le_mul_of_nonneg_left ht_le_M (by linarith)) hη_pos.le
    have htm1_nn : 0 ≤ ((t - 1 : ℕ) : ℝ) * η := mul_nonneg (Nat.cast_nonneg _) hη_pos.le
    linarith
  have hR_pos : 1 ≤ RStar τ ε := one_le_RStar hτ0 hτ1 hε
  refine ⟨Fintype.card_fin _, hw_pos, chainPaidSet_zero M,
    fun t₁ t₂ h12 _ ↦ chainPaidSet_mono M h12, hstrict_min, htrig, ?_⟩
  refine {
    one_le_R := hR_pos
    t_zero := rfl
    t_strict := fun k _ ↦ Nat.lt_succ_self k
    t_le_T := fun k hk ↦ by dsimp [M]; omega
    minimizer := fun k hk ↦ (hstrict_min k (by dsimp [M]; omega)).isParamMinimizer
    trigger := fun k hk ↦ by
      have h := htrig (k + 1) (by omega) (by dsimp [M]; omega)
      simpa using h
  }

/-- C53 attains the integer lower bound through the full online machine, including every
intermediate step, on exactly `2 * (RStar τ ε - 1) + 1` components. -/
theorem c53_full_online_exact_integer_attainment {τ ε : ℝ}
    (hτ0 : 0 < τ) (hτ1 : τ ≤ 1) (hε : 0 < ε) :
    let M := RStar τ ε - 1
    let r := c53ResidualSeq τ ε
    let η := c53Eta τ ε
    let w := chainWeight M (fun k ↦ r k + (k : ℝ) * η) (fun i ↦ r i - r (i + 1))
    let V := chainPaidSet M
    let A := chainSupport M
    let ℱ := chainFamily M
    let hℱ : ℱ.Nonempty := ⟨A 0, chainSupport_mem_chainFamily M (Nat.zero_le M)⟩
    IsFullOnlineExactLazyCache w τ ε ℱ hℱ M V A ∧
    onlineRecoveryCount w τ ε ℱ hℱ M V A = RStar τ ε := by
  intro M r η w V A ℱ hℱ
  rcases c53_tight_lower_bound_witness hτ0 hτ1 hε with
    ⟨_, _, _, _, hstrict, htrig, _⟩
  have hfull := isFullOnlineExactLazyCache_of_strict_step_triggers hℱ
    (fun t ht ↦ (hstrict t ht).isParamMinimizer) htrig
  have hR := one_le_RStar hτ0 hτ1 hε
  refine ⟨hfull.1, ?_⟩
  rw [hfull.2]
  omega

/-- Theorem 4C(2), Exact Minimax Integer Recovery Identity (Vol. I Eq. 4.6d):
Packages both the universal upper bound `R ≤ RStar τ ε` across all instances and exact integer
attainment `R = RStar τ ε` on Counterexample C53 for every `τ ∈ (0, 1]` and `ε > 0`. -/
theorem thm4C_2_exact_minimax_recovery_identity {τ ε : ℝ}
    (hτ0 : 0 < τ) (hτ1 : τ ≤ 1) (hε : 0 < ε) :
    (∀ {U : Type*} [DecidableEq U] {w : U → ℝ} {ℱ : Finset (Finset U)}
        {T R : ℕ} {V : ℕ → Finset U} {t : ℕ → ℕ} {A_rec : ℕ → Finset U},
      (∀ u, 0 ≤ w u) →
      (∀ s₁ s₂, s₁ ≤ s₂ → s₂ ≤ T → V s₁ ⊆ V s₂) →
      IsLazyExactRecoverySeq w τ ε ℱ T V R t A_rec → R ≤ RStar τ ε) ∧
    (∃ (N : ℕ) (w : Fin N → ℝ) (ℱ : Finset (Finset (Fin N))) (T : ℕ)
        (V : ℕ → Finset (Fin N)) (t : ℕ → ℕ) (A_rec : ℕ → Finset (Fin N)),
      (∀ u, 0 ≤ w u) ∧
      (∀ s₁ s₂, s₁ ≤ s₂ → s₂ ≤ T → V s₁ ⊆ V s₂) ∧
      (∀ s ≤ T, IsStrictParamMinimizer w τ ℱ (V s) (A_rec s)) ∧
      IsLazyExactRecoverySeq w τ ε ℱ T V (RStar τ ε) t A_rec) := by
  refine ⟨fun hw hV hseq ↦ thm4C_2_unconditional_upper_bound hw hτ0 hτ1 hε hV hseq, ?_⟩
  rcases c53_tight_lower_bound_witness hτ0 hτ1 hε with
    ⟨_, hw_pos, _, hV_mono, hstrict, _, hseq⟩
  exact ⟨_, _, _, _, _, _, _, fun u ↦ (hw_pos u).le, hV_mono, hstrict, hseq⟩

end Theorem4CPart2

/-! ## Theorem 4C(3): `τ = 0` Dynamic-Range Tight Bound, Hard-Budget Gating, and C54(a)–(b), C56 -/

section Theorem4CPart3

lemma geom_contraction_pow_lt {r : ℕ → ℝ} {a : ℝ} {R : ℕ}
    (ha : 0 < a) (hstep : ∀ k, k + 1 < R → a * r (k + 1) < r k) :
    ∀ m, 1 ≤ m → m < R → a ^ m * r m < r 0 := by
  intro m hm1
  induction m with
  | zero => omega
  | succ m ih =>
    intro hmR
    by_cases hm0 : m = 0
    · subst hm0; simpa using hstep 0 hmR
    · have hprev := ih (by omega) (by omega)
      have hcur := hstep m hmR
      calc a ^ (m + 1) * r (m + 1)
          = a ^ m * (a * r (m + 1)) := by ring
        _ < a ^ m * r m := mul_lt_mul_of_pos_left hcur (pow_pos ha m)
        _ < r 0 := hprev

/-- Theorem 4C(3), Eq. (4.6e) (Vol. I §2.3 & Vol. III §D.8):
At `τ = 0` with minimum positive residual `μ > 0` (`∀ k < R, 0 < r_k → μ ≤ r_k`) and `r_0 ≥ μ`,
the total recovery count satisfies `R ≤ 1 + max 1 ⌈log(r_0 / μ) / log(1 + ε)⌉₊`. -/
theorem thm4C_3_tau_zero_dynamic_range_bound {U : Type*} [DecidableEq U]
    {w : U → ℝ} (hw : ∀ u, 0 ≤ w u) {ε μ : ℝ} (hε : 0 < ε) (hμ : 0 < μ)
    {ℱ : Finset (Finset U)} {T R : ℕ} {V : ℕ → Finset U}
    (hV_mono : ∀ s₁ s₂, s₁ ≤ s₂ → s₂ ≤ T → V s₁ ⊆ V s₂)
    {t : ℕ → ℕ} {A_rec : ℕ → Finset U}
    (hseq : IsLazyExactRecoverySeq w 0 ε ℱ T V R t A_rec)
    (hfloor : ∀ k < R, 0 < setCost w (A_rec k \ V (t k)) → μ ≤ setCost w (A_rec k \ V (t k)))
    (_hr0 : μ ≤ setCost w (A_rec 0 \ V (t 0))) :
    R ≤ 1 + max 1 ⌈Real.log (setCost w (A_rec 0 \ V (t 0)) / μ) / Real.log (1 + ε)⌉₊ := by
  by_cases hR2 : R ≤ 2
  · have hmax : 1 ≤ max 1 ⌈Real.log (setCost w (A_rec 0 \ V (t 0)) / μ) / Real.log (1 + ε)⌉₊ :=
      le_max_left _ _
    omega
  have hR3 : 3 ≤ R := by omega
  let r : ℕ → ℝ := fun k ↦ setCost w (A_rec k \ V (t k))
  have hcontr := (eq4_6c_residual_contraction hw le_rfl zero_le_one hε hV_mono hseq).1
  have hstep : ∀ k, k + 1 < R → (1 + ε) * r (k + 1) < r k := by
    intro k hk
    have h := (hcontr k hk).1
    simpa [r] using h
  have h1e_pos : 0 < 1 + ε := by linarith
  have h1e_gt : 1 < 1 + ε := by linarith
  have hr_penult_pos : 0 < r (R - 2) := by
    have h := hstep (R - 2) (by omega)
    have hidx : R - 2 + 1 = R - 1 := by omega
    rw [hidx] at h
    have hr_last_nn : 0 ≤ r (R - 1) := setCost_nonneg hw _
    nlinarith
  have hr_penult_ge : μ ≤ r (R - 2) := hfloor (R - 2) (by omega) hr_penult_pos
  have hpow := geom_contraction_pow_lt h1e_pos hstep (R - 2) (by omega) (by omega)
  have hpow_mu : (1 + ε) ^ (R - 2) * μ < r 0 := by
    calc (1 + ε) ^ (R - 2) * μ
        ≤ (1 + ε) ^ (R - 2) * r (R - 2) :=
          mul_le_mul_of_nonneg_left hr_penult_ge (pow_pos h1e_pos _).le
      _ < r 0 := hpow
  have hpow_div : (1 + ε) ^ (R - 2) < r 0 / μ := (lt_div_iff₀ hμ).mpr hpow_mu
  have hlog : ((R - 2 : ℕ) : ℝ) * Real.log (1 + ε) < Real.log (r 0 / μ) := by
    have hl := Real.log_lt_log (pow_pos h1e_pos _) hpow_div
    rwa [Real.log_pow] at hl
  have hdiv : ((R - 2 : ℕ) : ℝ) < Real.log (r 0 / μ) / Real.log (1 + ε) :=
    (lt_div_iff₀ (Real.log_pos h1e_gt)).mpr hlog
  have hceil : (R - 2) + 1 ≤ ⌈Real.log (r 0 / μ) / Real.log (1 + ε)⌉₊ :=
    succ_le_ceil_of_lt hdiv
  have hle_max : ⌈Real.log (r 0 / μ) / Real.log (1 + ε)⌉₊ ≤
      max 1 ⌈Real.log (r 0 / μ) / Real.log (1 + ε)⌉₊ := le_max_right _ _
  dsimp [r] at hceil hle_max
  omega

/-- Extended minimax recovery cap `RStarExt τ ε : WithTop ℕ` across all `τ ∈ [0, 1]`
(Vol. I line 519): `⊤` (`+∞`) when `τ ≤ 0` (in particular `τ = 0`), and `(RStar τ ε : WithTop ℕ)`
when `0 < τ`. -/
noncomputable def RStarExt (τ ε : ℝ) : WithTop ℕ :=
  if τ ≤ 0 then ⊤ else (RStar τ ε : WithTop ℕ)

@[simp]
theorem RStarExt_zero (ε : ℝ) : RStarExt 0 ε = ⊤ := by
  simp [RStarExt]

theorem RStarExt_of_pos {τ ε : ℝ} (hτ : 0 < τ) :
    RStarExt τ ε = (RStar τ ε : WithTop ℕ) := by
  have hnot : ¬ (τ ≤ 0) := not_le.mpr hτ
  simp [RStarExt, hnot]

/-- Dynamic-range recovery bound across **all** `τ ∈ [0, 1]` (Vol. I Eq. 4.6e & line 519):
because Eq. (4.6c) implies `(1 + ε) r_{k+1} ≤ (1 + ε) r_{k+1} + ε τ v_{k+1} < r_k` for every
`τ ≥ 0`, `R ≤ 1 + max 1 ⌈log(r_0 / μ) / log(1 + ε)⌉₊` holds across the entire interval `τ ∈ [0, 1]`. -/
theorem thm4C_3_all_tau_dynamic_range_bound {U : Type*} [DecidableEq U]
    {w : U → ℝ} (hw : ∀ u, 0 ≤ w u) {τ ε μ : ℝ}
    (hτ0 : 0 ≤ τ) (hτ1 : τ ≤ 1) (hε : 0 < ε) (hμ : 0 < μ)
    {ℱ : Finset (Finset U)} {T R : ℕ} {V : ℕ → Finset U}
    (hV_mono : ∀ s₁ s₂, s₁ ≤ s₂ → s₂ ≤ T → V s₁ ⊆ V s₂)
    {t : ℕ → ℕ} {A_rec : ℕ → Finset U}
    (hseq : IsLazyExactRecoverySeq w τ ε ℱ T V R t A_rec)
    (hfloor : ∀ k < R, 0 < setCost w (A_rec k \ V (t k)) → μ ≤ setCost w (A_rec k \ V (t k))) :
    R ≤ 1 + max 1 ⌈Real.log (setCost w (A_rec 0 \ V (t 0)) / μ) / Real.log (1 + ε)⌉₊ := by
  by_cases hR2 : R ≤ 2
  · have hmax : 1 ≤ max 1 ⌈Real.log (setCost w (A_rec 0 \ V (t 0)) / μ) / Real.log (1 + ε)⌉₊ :=
      le_max_left _ _
    omega
  have hR3 : 3 ≤ R := by omega
  let r : ℕ → ℝ := fun k ↦ setCost w (A_rec k \ V (t k))
  let v : ℕ → ℝ := fun k ↦ setCost w (V (t k))
  have hcontr := (eq4_6c_residual_contraction hw hτ0 hτ1 hε hV_mono hseq).1
  have hstep : ∀ k, k + 1 < R → (1 + ε) * r (k + 1) < r k := by
    intro k hk
    have h1 := (hcontr k hk).1
    have hnn : 0 ≤ ε * τ * v (k + 1) :=
      mul_nonneg (mul_nonneg hε.le hτ0) (setCost_nonneg hw _)
    dsimp [r, v] at h1 hnn ⊢
    linarith
  have h1e_pos : 0 < 1 + ε := by linarith
  have h1e_gt : 1 < 1 + ε := by linarith
  have hr_penult_pos : 0 < r (R - 2) := by
    have h := hstep (R - 2) (by omega)
    have hidx : R - 2 + 1 = R - 1 := by omega
    rw [hidx] at h
    have hr_last_nn : 0 ≤ r (R - 1) := setCost_nonneg hw _
    nlinarith
  have hr_penult_ge : μ ≤ r (R - 2) := hfloor (R - 2) (by omega) hr_penult_pos
  have hpow := geom_contraction_pow_lt h1e_pos hstep (R - 2) (by omega) (by omega)
  have hpow_mu : (1 + ε) ^ (R - 2) * μ < r 0 := by
    calc (1 + ε) ^ (R - 2) * μ
        ≤ (1 + ε) ^ (R - 2) * r (R - 2) :=
          mul_le_mul_of_nonneg_left hr_penult_ge (pow_pos h1e_pos _).le
      _ < r 0 := hpow
  have hpow_div : (1 + ε) ^ (R - 2) < r 0 / μ := (lt_div_iff₀ hμ).mpr hpow_mu
  have hlog : ((R - 2 : ℕ) : ℝ) * Real.log (1 + ε) < Real.log (r 0 / μ) := by
    have hl := Real.log_lt_log (pow_pos h1e_pos _) hpow_div
    rwa [Real.log_pow] at hl
  have hdiv : ((R - 2 : ℕ) : ℝ) < Real.log (r 0 / μ) / Real.log (1 + ε) :=
    (lt_div_iff₀ (Real.log_pos h1e_gt)).mpr hlog
  have hceil : (R - 2) + 1 ≤ ⌈Real.log (r 0 / μ) / Real.log (1 + ε)⌉₊ :=
    succ_le_ceil_of_lt hdiv
  have hle_max : ⌈Real.log (r 0 / μ) / Real.log (1 + ε)⌉₊ ≤
      max 1 ⌈Real.log (r 0 / μ) / Real.log (1 + ε)⌉₊ := le_max_right _ _
  dsimp [r] at hceil hle_max
  omega

/-- Unified `WithTop ℕ` joint upper bound across **all** `τ ∈ [0, 1]` (Vol. I line 519):
`(R : WithTop ℕ) ≤ min (RStarExt τ ε) (1 + max 1 ⌈log(r_0 / μ) / log(1 + ε)⌉₊)`,
evaluating to `min ⊤ (...) = 1 + max 1 ⌈log(r_0 / μ) / log(1 + ε)⌉₊` at `τ = 0` and
`min (RStar τ ε) (1 + max 1 ⌈log(r_0 / μ) / log(1 + ε)⌉₊)` on `0 < τ ≤ 1`. -/
theorem thm4C_3_unified_all_tau_joint_bound {U : Type*} [DecidableEq U]
    {w : U → ℝ} (hw : ∀ u, 0 ≤ w u) {τ ε μ : ℝ}
    (hτ0 : 0 ≤ τ) (hτ1 : τ ≤ 1) (hε : 0 < ε) (hμ : 0 < μ)
    {ℱ : Finset (Finset U)} {T R : ℕ} {V : ℕ → Finset U}
    (hV_mono : ∀ s₁ s₂, s₁ ≤ s₂ → s₂ ≤ T → V s₁ ⊆ V s₂)
    {t : ℕ → ℕ} {A_rec : ℕ → Finset U}
    (hseq : IsLazyExactRecoverySeq w τ ε ℱ T V R t A_rec)
    (hfloor : ∀ k < R, 0 < setCost w (A_rec k \ V (t k)) → μ ≤ setCost w (A_rec k \ V (t k))) :
    (R : WithTop ℕ) ≤
      min (RStarExt τ ε)
        ((1 + max 1 ⌈Real.log (setCost w (A_rec 0 \ V (t 0)) / μ) / Real.log (1 + ε)⌉₊ : ℕ) :
          WithTop ℕ) := by
  refine le_min ?_ ?_
  · by_cases hτ_pos : 0 < τ
    · rw [RStarExt_of_pos hτ_pos]
      exact WithTop.coe_le_coe.mpr
        (thm4C_2_unconditional_upper_bound hw hτ_pos hτ1 hε hV_mono hseq)
    · have hle0 : τ ≤ 0 := not_lt.mp hτ_pos
      have htop : RStarExt τ ε = ⊤ := by simp [RStarExt, hle0]
      rw [htop]
      exact le_top
  · exact WithTop.coe_le_coe.mpr
      (thm4C_3_all_tau_dynamic_range_bound hw hτ0 hτ1 hε hμ hV_mono hseq hfloor)

/-- Direct unified `WithTop ℕ` all-`τ ∈ [0, 1]` joint bound for the full step-by-step online
execution machine `IsFullOnlineExactLazyCache`. -/
theorem thm4C_3_full_online_unified_all_tau_joint_bound {U : Type*} [DecidableEq U]
    {w : U → ℝ} (hw : ∀ u, 0 ≤ w u) {τ ε μ : ℝ}
    (hτ0 : 0 ≤ τ) (hτ1 : τ ≤ 1) (hε : 0 < ε) (hμ : 0 < μ)
    {ℱ : Finset (Finset U)} {hℱ : ℱ.Nonempty} {T : ℕ} {V cache : ℕ → Finset U}
    (hV_mono : ∀ s₁ s₂, s₁ ≤ s₂ → s₂ ≤ T → V s₁ ⊆ V s₂)
    (hexec : IsFullOnlineExactLazyCache w τ ε ℱ hℱ T V cache)
    (hfloor : ∀ s ≤ T, ∀ B ∈ ℱ, 0 < setCost w (B \ V s) → μ ≤ setCost w (B \ V s)) :
    (onlineRecoveryCount w τ ε ℱ hℱ T V cache : WithTop ℕ) ≤
      min (RStarExt τ ε)
        ((1 + max 1 ⌈Real.log (setCost w (cache 0 \ V 0) / μ) / Real.log (1 + ε)⌉₊ : ℕ) :
          WithTop ℕ) := by
  rcases hexec.extractLazyExactRecoverySeq with ⟨hseq, _, _, _⟩
  have hbound := thm4C_3_unified_all_tau_joint_bound hw hτ0 hτ1 hε hμ hV_mono hseq
    fun k hk hpos ↦ hfloor _ (hseq.t_le_T k hk) _ (hseq.minimizer k hk).1 hpos
  rwa [hseq.t_zero] at hbound

/-- Boundary witness for Eq. (4.6e) at `τ = 0`: when `r_0 = μ` jumps in one step to `r_1 = 0`,
recovery count is `R = 2 = 1 + max 1 ⌈log(r_0 / μ) / log(1 + ε)⌉₊`, while dropping `max 1`
gives `1 + ⌈log(r_0 / μ) / log(1 + ε)⌉₊ = 1 < 2`. -/
theorem thm4C_3_tau_zero_boundary_max_one_witness {μ ε : ℝ} (hμ : 0 < μ) (_hε : 0 < ε) :
    let w : Fin 2 → ℝ := fun i ↦ if i.val = 0 then μ else 2 * μ
    let A : ℕ → Finset (Fin 2) := fun t ↦ if t = 0 then {0} else {1}
    let V : ℕ → Finset (Fin 2) := fun t ↦ if t = 0 then ∅ else {1}
    let ℱ : Finset (Finset (Fin 2)) := {{0}, {1}}
    (∀ u, 0 < w u) ∧
    (∀ s ≤ 1, ∀ B ∈ ℱ, 0 < setCost w (B \ V s) → μ ≤ setCost w (B \ V s)) ∧
    setCost w (A 0 \ V 0) = μ ∧
    setCost w (A 1 \ V 1) = 0 ∧
    (∀ s ≤ 1, IsStrictParamMinimizer w 0 ℱ (V s) (A s)) ∧
    IsLazyExactRecoverySeq w 0 ε ℱ 1 V 2 (fun k ↦ k) A ∧
    1 + ⌈Real.log (setCost w (A 0 \ V 0) / μ) / Real.log (1 + ε)⌉₊ = 1 := by
  intro w A V ℱ
  have hw_pos : ∀ u : Fin 2, 0 < w u := by
    intro u; fin_cases u <;> dsimp [w] <;> linarith
  have hB0_0 : setCost w (({0} : Finset (Fin 2)) \ V 0) = μ := by
    have hd : ({0} : Finset (Fin 2)) \ V 0 = {0} := by decide
    rw [hd]; simp [setCost, w]
  have hB1_1 : setCost w (({1} : Finset (Fin 2)) \ V 1) = 0 := by
    have hd : ({1} : Finset (Fin 2)) \ V 1 = ∅ := by decide
    rw [hd]; simp [setCost]
  have hr0 : setCost w (A 0 \ V 0) = μ := hB0_0
  have hr1 : setCost w (A 1 \ V 1) = 0 := hB1_1
  have hB1_0 : setCost w (({1} : Finset (Fin 2)) \ V 0) = 2 * μ := by
    have hd : ({1} : Finset (Fin 2)) \ V 0 = {1} := by decide
    rw [hd]; simp [setCost, w]
  have hB0_1 : setCost w (({0} : Finset (Fin 2)) \ V 1) = μ := by
    have hd : ({0} : Finset (Fin 2)) \ V 1 = {0} := by decide
    rw [hd]; simp [setCost, w]
  have hfloor : ∀ s ≤ 1, ∀ B ∈ ℱ, 0 < setCost w (B \ V s) → μ ≤ setCost w (B \ V s) := by
    intro s hs B hB hpos
    have hs_cases : s = 0 ∨ s = 1 := by omega
    have hB_cases : B = {0} ∨ B = {1} := by
      simp only [ℱ, Finset.mem_insert, Finset.mem_singleton] at hB
      exact hB
    rcases hs_cases with rfl | rfl <;> rcases hB_cases with rfl | rfl
    · rw [hB0_0]
    · rw [hB1_0]; linarith
    · rw [hB0_1]
    · rw [hB1_1] at hpos; linarith
  have hstrict : ∀ s ≤ 1, IsStrictParamMinimizer w 0 ℱ (V s) (A s) := by
    intro s hs
    rw [(eq4_6_instantaneous_minimizer_invariance w 0 ℱ (V s) (A s)).2.2]
    have hs_cases : s = 0 ∨ s = 1 := by omega
    rcases hs_cases with rfl | rfl
    · refine ⟨by simp [ℱ, A], fun B hB hne ↦ ?_⟩
      simp only [ℱ, Finset.mem_insert, Finset.mem_singleton] at hB
      rcases hB with rfl | rfl
      · exact False.elim (hne rfl)
      · rw [hr0, hB1_0]; linarith
    · refine ⟨by simp [ℱ, A], fun B hB hne ↦ ?_⟩
      simp only [ℱ, Finset.mem_insert, Finset.mem_singleton] at hB
      rcases hB with rfl | rfl
      · rw [hr1, hB0_1]; exact hμ
      · exact False.elim (hne rfl)
  have htrig : (1 + ε) * paramCost w 0 (A 1) (V 1) < paramCost w 0 (A 0) (V 1) := by
    unfold paramCost
    change (1 + ε) * (setCost w (A 1 \ V 1) + 0 * setCost w (V 1)) <
      setCost w (({0} : Finset (Fin 2)) \ V 1) + 0 * setCost w (V 1)
    rw [hr1, hB0_1]
    linarith
  have hceil0 : 1 + ⌈Real.log (setCost w (A 0 \ V 0) / μ) / Real.log (1 + ε)⌉₊ = 1 := by
    rw [hr0, div_self (ne_of_gt hμ), Real.log_one, zero_div, Nat.ceil_zero]
  refine ⟨hw_pos, hfloor, hr0, hr1, hstrict, ?_, hceil0⟩
  exact {
    one_le_R := by omega
    t_zero := rfl
    t_strict := fun k _ ↦ Nat.lt_succ_self k
    t_le_T := fun k hk ↦ by omega
    minimizer := fun k hk ↦ (hstrict k (by omega)).isParamMinimizer
    trigger := fun k hk ↦ by
      have hk0 : k = 0 := by omega
      subst hk0
      exact htrig
  }

/-- Counterexample C54(a) (Vol. I Theorem 4C(3) & Vol. IV §3 C54(a)):
At `τ = 0`, without a positive-residual dynamic-range bound, no finite recovery cap exists:
for every `ε > 0` and every `N ≥ 1`, a geometric private chain (`q = 1 / (2 (1 + ε))`) on
`2(N - 1) + 1` elements with monotone `V_0 ⊆ ... ⊆ V_{N-1}` has a strict unique minimizer at
every step and strictly forces `R = N` lazy recoveries. -/
theorem c54a_tau_zero_geometric_chain_unbounded {ε : ℝ} (hε : 0 < ε) (N : ℕ) (hN : 1 ≤ N) :
    let M := N - 1
    let q : ℝ := 1 / (2 * (1 + ε))
    let η : ℝ := q ^ M / (8 * (1 + ε) * ((M : ℝ) + 1))
    let w := chainWeight M (fun k ↦ q ^ k + (k : ℝ) * η) (fun i ↦ q ^ i - q ^ (i + 1))
    let V := chainPaidSet M
    let A := chainSupport M
    let ℱ := chainFamily M
    (∀ u, 0 < w u) ∧
    (∀ t₁ t₂, t₁ ≤ t₂ → t₂ ≤ M → V t₁ ⊆ V t₂) ∧
    (∀ t ≤ M, IsStrictParamMinimizer w 0 ℱ (V t) (A t)) ∧
    IsLazyExactRecoverySeq w 0 ε ℱ M V N (fun k ↦ k) A := by
  intro M q η w V A ℱ
  have h1e_pos : 0 < 1 + ε := by linarith
  have hq_pos : 0 < q := by dsimp [q]; positivity
  have hq_half : (1 + ε) * q = 1 / 2 := by
    dsimp [q]
    field_simp [ne_of_gt h1e_pos]
  have hq_lt_half : q < 1 / 2 := by
    have : 1 * q < (1 + ε) * q := mul_lt_mul_of_pos_right (by linarith) hq_pos
    linarith
  have hq_le_one : q ≤ 1 := by linarith
  have hη_pos : 0 < η := by
    dsimp [η]
    have hqM : 0 < q ^ M := pow_pos hq_pos M
    positivity
  have hη_lt_qM4 : η < q ^ M / 4 := by
    dsimp [η]
    have hqM : 0 < q ^ M := pow_pos hq_pos M
    have hden : 4 < 8 * (1 + ε) * ((M : ℝ) + 1) := by
      have : (0 : ℝ) ≤ M := Nat.cast_nonneg M
      nlinarith
    exact div_lt_div_of_pos_left hqM (by norm_num) hden
  have hq_gap : ∀ i ≤ M, q ^ M / 2 < q ^ i - q ^ (i + 1) := by
    intro i hi
    have hpow_ge : q ^ M ≤ q ^ i := pow_le_pow_of_le_one hq_pos.le hq_le_one hi
    have hrew : q ^ i - q ^ (i + 1) = q ^ i * (1 - q) := by ring
    rw [hrew]
    have h1mq : 1 / 2 < 1 - q := by linarith
    have hqM_pos : 0 < q ^ M := pow_pos hq_pos M
    nlinarith
  have hw_pos : ∀ u : Fin (2 * M + 1), 0 < w u := by
    intro u
    dsimp [w, chainWeight]
    split_ifs with hu
    · have h1 : 0 < q ^ u.val := pow_pos hq_pos _
      have h2 : 0 ≤ (u.val : ℝ) * η := mul_nonneg (Nat.cast_nonneg _) hη_pos.le
      linarith
    · have hi : u.val - (M + 1) ≤ M := by omega
      have hg := hq_gap (u.val - (M + 1)) hi
      have hqM : 0 < q ^ M := pow_pos hq_pos M
      linarith
  have hf_dec : ∀ j k, j < k → k ≤ M → q ^ k + (k : ℝ) * η < q ^ j + (j : ℝ) * η := by
    intro j k hjk hkM
    induction k with
    | zero => omega
    | succ k ih =>
      have hstep1 : q ^ (k + 1) + ((k + 1 : ℕ) : ℝ) * η < q ^ k + (k : ℝ) * η := by
        have hg := hq_gap k (by omega)
        rw [Nat.cast_add, Nat.cast_one]
        linarith
      by_cases hjk' : j = k
      · subst hjk'; exact hstep1
      · exact lt_trans hstep1 (ih (by omega) (by omega))
  have hstrict : ∀ t ≤ M, IsStrictParamMinimizer w 0 ℱ (V t) (A t) := by
    intro t ht
    rw [(eq4_6_instantaneous_minimizer_invariance w 0 ℱ (V t) (A t)).2.2]
    refine ⟨chainSupport_mem_chainFamily M ht, fun B hB hne ↦ ?_⟩
    rcases Finset.mem_image.mp hB with ⟨j, hj_range, rfl⟩
    have hjM : j ≤ M := by rw [Finset.mem_range] at hj_range; omega
    have hjt_ne : j ≠ t := fun hEq ↦ hne (hEq ▸ rfl)
    rw [setCost_chainSupport_sdiff_of_le M _ _ le_rfl ht]
    by_cases hjt : j < t
    · rw [setCost_chainSupport_sdiff_of_le M _ _ hjt.le ht]
      exact hf_dec j t hjt ht
    · have htj : t < j := by omega
      rw [setCost_chainSupport_sdiff_of_ge M _ _ htj.le hjM,
        sum_range_sub (fun i ↦ q ^ i) j, sum_range_sub (fun i ↦ q ^ i) t]
      have ht_lt_j : (t : ℝ) < (j : ℝ) := by exact_mod_cast htj
      nlinarith
  have htrig : ∀ k, k + 1 < N →
      (1 + ε) * paramCost w 0 (A (k + 1)) (V (k + 1)) < paramCost w 0 (A k) (V (k + 1)) := by
    intro k hk
    have hk1M : k + 1 ≤ M := by dsimp [M]; omega
    unfold paramCost
    rw [zero_mul, add_zero, add_zero,
      setCost_chainSupport_sdiff_of_le M _ _ le_rfl hk1M,
      setCost_chainSupport_sdiff_of_le M _ _ (Nat.le_succ k) hk1M]
    have hpow_rew : (1 + ε) * q ^ (k + 1) = (1 / 2) * q ^ k := by
      calc (1 + ε) * q ^ (k + 1) = ((1 + ε) * q) * q ^ k := by ring
        _ = (1 / 2) * q ^ k := by rw [hq_half]
    have hpow_ge : q ^ M ≤ q ^ k := pow_le_pow_of_le_one hq_pos.le hq_le_one (by omega)
    have hη_mul : (1 + ε) * ((k + 1 : ℕ) : ℝ) * η < q ^ M / 4 := by
      have hk1_le : ((k + 1 : ℕ) : ℝ) ≤ (M : ℝ) := by exact_mod_cast hk1M
      have hle1 : (1 + ε) * ((k + 1 : ℕ) : ℝ) * η ≤ (1 + ε) * (M : ℝ) * η :=
        mul_le_mul_of_nonneg_right
          (mul_le_mul_of_nonneg_left hk1_le h1e_pos.le) hη_pos.le
      have hM_bound : (1 + ε) * (M : ℝ) * η < q ^ M / 4 := by
        dsimp [η]
        have hM1 : (0 : ℝ) < (M : ℝ) + 1 := by positivity
        have hqM : 0 < q ^ M := pow_pos hq_pos M
        have hrew : (1 + ε) * (M : ℝ) * (q ^ M / (8 * (1 + ε) * ((M : ℝ) + 1))) =
            q ^ M * ((M : ℝ) / (8 * ((M : ℝ) + 1))) := by
          field_simp [ne_of_gt h1e_pos, ne_of_gt hM1]
        rw [hrew]
        have hfrac : (M : ℝ) / (8 * ((M : ℝ) + 1)) < 1 / 4 := by
          rw [div_lt_div_iff₀ (by positivity) (by norm_num)]
          linarith [Nat.cast_nonneg (α := ℝ) M]
        nlinarith
      linarith
    have hk_nn : 0 ≤ (k : ℝ) * η := mul_nonneg (Nat.cast_nonneg _) hη_pos.le
    have hexp : (1 + ε) * (q ^ (k + 1) + ((k + 1 : ℕ) : ℝ) * η) =
        (1 / 2) * q ^ k + (1 + ε) * ((k + 1 : ℕ) : ℝ) * η := by
      calc (1 + ε) * (q ^ (k + 1) + ((k + 1 : ℕ) : ℝ) * η)
          = (1 + ε) * q ^ (k + 1) + (1 + ε) * ((k + 1 : ℕ) : ℝ) * η := by ring
        _ = (1 / 2) * q ^ k + (1 + ε) * ((k + 1 : ℕ) : ℝ) * η := by rw [hpow_rew]
    rw [hexp]
    linarith
  refine ⟨hw_pos, fun t₁ t₂ h12 _ ↦ chainPaidSet_mono M h12, hstrict, ?_⟩
  exact {
    one_le_R := hN
    t_zero := rfl
    t_strict := fun k _ ↦ Nat.lt_succ_self k
    t_le_T := fun k hk ↦ by dsimp [M]; omega
    minimizer := fun k hk ↦ (hstrict k (by dsimp [M]; omega)).isParamMinimizer
    trigger := htrig
  }

lemma one_sub_nsmul_le_pow {δ : ℝ} (_hδ0 : 0 ≤ δ) (hδ1 : δ ≤ 1) (n : ℕ) :
    1 - (n : ℝ) * δ ≤ (1 - δ) ^ n := by
  induction n with
  | zero => simp
  | succ n ih =>
    rw [pow_succ, Nat.cast_add, Nat.cast_one]
    have h1mδ : 0 ≤ 1 - δ := by linarith
    have hmul : (1 - (n : ℝ) * δ) * (1 - δ) ≤ (1 - δ) ^ n * (1 - δ) :=
      mul_le_mul_of_nonneg_right ih h1mδ
    have hexp : (1 - (n : ℝ) * δ) * (1 - δ) = 1 - ((n : ℝ) + 1) * δ + (n : ℝ) * δ ^ 2 := by
      ring
    have hsq : 0 ≤ (n : ℝ) * δ ^ 2 := mul_nonneg (Nat.cast_nonneg n) (sq_nonneg δ)
    linarith

/-- Candidate support `A_k` in complete Counterexample C54(a) (`0 ≤ k ≤ N + 1`):
`A_k = {s_1, ..., s_k, p_k}` for `k ≤ N`, and pure-shared terminal support
`A_{N+1} = {s_1, ..., s_{N+1}}` for `k = N + 1` (Vol. IV §3 C54(a)). -/
def c54aCompleteSupport (N k : ℕ) : Finset (Fin (2 * (N + 1) + 1)) :=
  if k ≤ N then chainSupport (N + 1) k else chainPaidSet (N + 1) (N + 1)

/-- Complete candidate family `ℱ = {A_0, ..., A_N, A_{N+1}}` for C54(a). -/
def c54aCompleteFamily (N : ℕ) : Finset (Finset (Fin (2 * (N + 1) + 1))) :=
  (Finset.range (N + 2)).image (c54aCompleteSupport N)

/-- Complete Counterexample C54(a) with Pure-Shared Terminal Zero-Residual Support
(Vol. I Eq. 4.6e & Vol. IV §3 C54(a)):
For every `ε > 0` and every `N : ℕ` (`N ≥ 0`), appending the pure-shared terminal support
`A_{N+1} = {s_1, ..., s_{N+1}}` with weight `c(s_{N+1}) = q^N + (N + 1) η` along
`V_t = {s_1, ..., s_t}` (`0 ≤ t ≤ N + 1`) at `τ = 0` ensures:
- `A_t` is the **strict unique** minimizer at every `t ∈ {0, ..., N + 1}` (jumping to zero
  residual `c(A_{N+1} \ V_{N+1}) = 0` at `t = N + 1`);
- Every step `t = 1, ..., N + 1` strictly triggers in `IsFullOnlineExactLazyCache`, yielding
  `onlineRecoveryCount = N + 2` actual online recoveries;
- Minimum positive residual across all `t ≤ N + 1, B ∈ ℱ` is `μ = q^N + N η`, and Eq. (4.6e)
  matches integer-for-integer:
  `1 + max 1 ⌈log(r_0 / μ) / log(1 + ε)⌉₊ = N + 2 = onlineRecoveryCount`. -/
theorem c54a_complete_terminal_support_tight_attainment {ε : ℝ} (hε : 0 < ε) (N : ℕ) :
    let δ : ℝ := ε / (2 * (1 + ε) * ((N : ℝ) + 1))
    let q : ℝ := (1 - δ) / (1 + ε)
    let η : ℝ := δ * q ^ N / (4 * (1 + ε) * ((N : ℝ) + 1))
    let μ : ℝ := q ^ N + (N : ℝ) * η
    let wp : ℕ → ℝ := fun k ↦ q ^ k + (k : ℝ) * η
    let ws : ℕ → ℝ := fun i ↦ if i < N then q ^ i - q ^ (i + 1) else q ^ N + ((N + 1 : ℕ) : ℝ) * η
    let w := chainWeight (N + 1) wp ws
    let V := chainPaidSet (N + 1)
    let A := c54aCompleteSupport N
    let ℱ := c54aCompleteFamily N
    let hℱ : ℱ.Nonempty := ⟨A 0, Finset.mem_image.mpr ⟨0, Finset.mem_range.mpr (by omega), rfl⟩⟩
    (∀ u, 0 < w u) ∧
    (∀ t₁ t₂, t₁ ≤ t₂ → t₂ ≤ N + 1 → V t₁ ⊆ V t₂) ∧
    setCost w (A 0 \ V 0) = 1 ∧
    setCost w (A (N + 1) \ V (N + 1)) = 0 ∧
    0 < μ ∧
    (∀ t ≤ N + 1, ∀ B ∈ ℱ, 0 < setCost w (B \ V t) → μ ≤ setCost w (B \ V t)) ∧
    (∀ t ≤ N + 1, IsStrictParamMinimizer w 0 ℱ (V t) (A t)) ∧
    IsFullOnlineExactLazyCache w 0 ε ℱ hℱ (N + 1) V A ∧
    onlineRecoveryCount w 0 ε ℱ hℱ (N + 1) V A = N + 2 ∧
    1 + max 1 ⌈Real.log (setCost w (A 0 \ V 0) / μ) / Real.log (1 + ε)⌉₊ = N + 2 := by
  intro δ q η μ wp ws w V A ℱ hℱ
  have h1e : 0 < 1 + ε := by linarith
  have h1e_gt : 1 < 1 + ε := by linarith
  have hN1 : (0 : ℝ) < (N : ℝ) + 1 := by positivity
  have hδ_pos : 0 < δ := by dsimp [δ]; positivity
  have hδ_lt_half : δ < 1 / 2 := by
    dsimp [δ]
    rw [div_lt_div_iff₀ (by positivity) (by norm_num)]
    have hN_nn : (0 : ℝ) ≤ (N : ℝ) := Nat.cast_nonneg N
    nlinarith
  have hlam_pos : 0 < 1 - δ := by linarith
  have hq_pos : 0 < q := div_pos hlam_pos h1e
  have h1eq : (1 + ε) * q = 1 - δ := by
    dsimp [q]
    field_simp [ne_of_gt h1e]
  have hq_lt_lam : q < 1 - δ := by
    have : 1 * q < (1 + ε) * q := mul_lt_mul_of_pos_right h1e_gt hq_pos
    linarith
  have hq_le_one : q ≤ 1 := by linarith
  have hδ_lt_1mq : δ < 1 - q := by linarith
  have hqN_pos : 0 < q ^ N := pow_pos hq_pos N
  have hη_pos : 0 < η := by dsimp [η]; positivity
  have hμ_pos : 0 < μ := by
    dsimp [μ]
    have : 0 ≤ (N : ℝ) * η := mul_nonneg (Nat.cast_nonneg N) hη_pos.le
    linarith
  have hη_bound : (1 + ε) * ((N + 1 : ℕ) : ℝ) * η = δ * q ^ N / 4 := by
    dsimp [η]
    rw [Nat.cast_add, Nat.cast_one]
    field_simp [ne_of_gt h1e, ne_of_gt hN1]
  have hη_lt_gap : η < δ * q ^ N / 2 := by
    have h1 : 1 * η ≤ (1 + ε) * ((N + 1 : ℕ) : ℝ) * η := by
      refine mul_le_mul_of_nonneg_right ?_ hη_pos.le
      rw [Nat.cast_add, Nat.cast_one]
      have hN_nn : (0 : ℝ) ≤ (N : ℝ) := Nat.cast_nonneg N
      nlinarith
    linarith
  have hws_sum_le : ∀ m ≤ N, ∑ i ∈ Finset.range m, ws i = 1 - q ^ m := by
    intro m hm
    have hcongr : ∑ i ∈ Finset.range m, ws i = ∑ i ∈ Finset.range m, (q ^ i - q ^ (i + 1)) := by
      refine Finset.sum_congr rfl fun i hi ↦ ?_
      rw [Finset.mem_range] at hi
      have hiN : i < N := lt_of_lt_of_le hi hm
      simp [ws, hiN]
    rw [hcongr, sum_range_sub (fun i ↦ q ^ i) m, pow_zero]
  have hws_sum_top : ∑ i ∈ Finset.range (N + 1), ws i = 1 + ((N + 1 : ℕ) : ℝ) * η := by
    rw [Finset.sum_range_succ, hws_sum_le N le_rfl]
    have hwsN : ws N = q ^ N + ((N + 1 : ℕ) : ℝ) * η := by simp [ws]
    rw [hwsN]
    ring
  have hw_pos : ∀ u : Fin (2 * (N + 1) + 1), 0 < w u := by
    intro u
    dsimp [w, chainWeight, wp, ws]
    split_ifs with hu hi
    · have h1 : 0 < q ^ u.val := pow_pos hq_pos _
      have h2 : 0 ≤ (u.val : ℝ) * η := mul_nonneg (Nat.cast_nonneg _) hη_pos.le
      linarith
    · have h1 : 0 < q ^ (u.val - (N + 1 + 1)) := pow_pos hq_pos _
      have hrew : q ^ (u.val - (N + 1 + 1)) - q ^ (u.val - (N + 1 + 1) + 1) =
          q ^ (u.val - (N + 1 + 1)) * (1 - q) := by ring
      rw [hrew]
      exact mul_pos h1 (by linarith)
    · positivity
  have hf_dec : ∀ j k, j < k → k ≤ N → q ^ k + (k : ℝ) * η < q ^ j + (j : ℝ) * η := by
    intro j k hjk hkN
    induction k with
    | zero => omega
    | succ k ih =>
      have hstep1 : q ^ (k + 1) + ((k + 1 : ℕ) : ℝ) * η < q ^ k + (k : ℝ) * η := by
        have hpow_ge : q ^ N ≤ q ^ k := pow_le_pow_of_le_one hq_pos.le hq_le_one (by omega)
        have hgap : δ * q ^ N < q ^ k - q ^ (k + 1) := by
          have hrew : q ^ k - q ^ (k + 1) = q ^ k * (1 - q) := by ring
          rw [hrew]
          nlinarith [pow_pos hq_pos k]
        rw [Nat.cast_add, Nat.cast_one]
        linarith
      by_cases hjk' : j = k
      · subst hjk'; exact hstep1
      · exact lt_trans hstep1 (ih (by omega) (by omega))
  have hres_le : ∀ k t, k ≤ N → k ≤ t → t ≤ N + 1 →
      setCost w (A k \ V t) = q ^ k + (k : ℝ) * η := by
    intro k t hkN hkt ht
    have hAk : A k = chainSupport (N + 1) k := by simp [A, c54aCompleteSupport, hkN]
    rw [hAk]
    exact setCost_chainSupport_sdiff_of_le (N + 1) wp ws hkt ht
  have hres_gt_leN : ∀ k t, t < k → k ≤ N →
      setCost w (A k \ V t) = q ^ t + (k : ℝ) * η := by
    intro k t htk hkN
    have hAk : A k = chainSupport (N + 1) k := by simp [A, c54aCompleteSupport, hkN]
    rw [hAk, setCost_chainSupport_sdiff_of_ge (N + 1) wp ws htk.le (by omega),
      hws_sum_le k hkN, hws_sum_le t (le_trans htk.le hkN)]
    dsimp [wp]
    ring
  have hres_term_lt : ∀ t ≤ N,
      setCost w (A (N + 1) \ V t) = q ^ t + ((N + 1 : ℕ) : ℝ) * η := by
    intro t htN
    have hAN1 : A (N + 1) = V (N + 1) := by simp [A, V, c54aCompleteSupport]
    rw [hAN1]
    have hsub : V t ⊆ V (N + 1) := chainPaidSet_mono (N + 1) (by omega)
    have hsplit := setCost_sdiff_add_inter w (V (N + 1)) (V t)
    rw [Finset.inter_eq_right.mpr hsub,
      setCost_chainPaidSet (N + 1) wp ws le_rfl,
      setCost_chainPaidSet (N + 1) wp ws (by omega),
      hws_sum_top, hws_sum_le t htN] at hsplit
    linarith
  have hres_term_top : setCost w (A (N + 1) \ V (N + 1)) = 0 := by
    have hAN1 : A (N + 1) = V (N + 1) := by simp [A, V, c54aCompleteSupport]
    rw [hAN1, Finset.sdiff_self]
    simp [setCost]
  have hr0 : setCost w (A 0 \ V 0) = 1 := by
    rw [hres_le 0 0 (Nat.zero_le N) le_rfl (by omega)]
    simp
  have hk_ge_mu : ∀ k ≤ N, μ ≤ q ^ k + (k : ℝ) * η := by
    intro k hkN
    by_cases hkEq : k = N
    · subst hkEq; exact le_rfl
    · exact (hf_dec k N (by omega) le_rfl).le
  have hfloor : ∀ t ≤ N + 1, ∀ B ∈ ℱ, 0 < setCost w (B \ V t) → μ ≤ setCost w (B \ V t) := by
    intro t ht B hB hpos
    rcases Finset.mem_image.mp hB with ⟨k, hk_range, rfl⟩
    have hk_le : k ≤ N + 1 := by rw [Finset.mem_range] at hk_range; omega
    by_cases hkN : k ≤ N
    · by_cases hkt : k ≤ t
      · rw [hres_le k t hkN hkt ht]
        exact hk_ge_mu k hkN
      · have htk : t < k := by omega
        rw [hres_gt_leN k t htk hkN]
        have ht_ge := hk_ge_mu t (by omega)
        have ht_lt_k : (t : ℝ) < (k : ℝ) := by exact_mod_cast htk
        nlinarith
    · have hk_eq : k = N + 1 := by omega
      subst hk_eq
      by_cases htN : t ≤ N
      · rw [hres_term_lt t htN]
        have ht_ge := hk_ge_mu t htN
        have ht_le_N1 : (t : ℝ) ≤ ((N + 1 : ℕ) : ℝ) := by exact_mod_cast (show t ≤ N + 1 by omega)
        nlinarith
      · have ht_eq : t = N + 1 := by omega
        subst ht_eq
        rw [hres_term_top] at hpos
        linarith
  have hstrict : ∀ t ≤ N + 1, IsStrictParamMinimizer w 0 ℱ (V t) (A t) := by
    intro t ht
    rw [(eq4_6_instantaneous_minimizer_invariance w 0 ℱ (V t) (A t)).2.2]
    refine ⟨Finset.mem_image.mpr ⟨t, Finset.mem_range.mpr (by omega), rfl⟩, fun B hB hne ↦ ?_⟩
    rcases Finset.mem_image.mp hB with ⟨k, hk_range, rfl⟩
    have hk_le : k ≤ N + 1 := by rw [Finset.mem_range] at hk_range; omega
    have hkt_ne : k ≠ t := fun hEq ↦ hne (hEq ▸ rfl)
    by_cases htN : t ≤ N
    · rw [hres_le t t htN le_rfl ht]
      by_cases hkN : k ≤ N
      · by_cases hkt : k < t
        · rw [hres_le k t hkN hkt.le ht]
          exact hf_dec k t hkt htN
        · have htk : t < k := by omega
          rw [hres_gt_leN k t htk hkN]
          have ht_lt_k : (t : ℝ) < (k : ℝ) := by exact_mod_cast htk
          nlinarith
      · have hk_eq : k = N + 1 := by omega
        subst hk_eq
        rw [hres_term_lt t htN]
        have ht_lt_N1 : (t : ℝ) < ((N + 1 : ℕ) : ℝ) := by exact_mod_cast (show t < N + 1 by omega)
        nlinarith
    · have ht_eq : t = N + 1 := by omega
      subst ht_eq
      rw [hres_term_top]
      have hkN : k ≤ N := by omega
      rw [hres_le k (N + 1) hkN (by omega) le_rfl]
      exact lt_of_lt_of_le hμ_pos (hk_ge_mu k hkN)
  have htrig : ∀ t, 1 ≤ t → t ≤ N + 1 →
      (1 + ε) * paramCost w 0 (A t) (V t) < paramCost w 0 (A (t - 1)) (V t) := by
    intro t ht1 ht_le
    unfold paramCost
    rw [zero_mul, add_zero, add_zero]
    by_cases htN : t ≤ N
    · rw [hres_le t t htN le_rfl ht_le, hres_le (t - 1) t (by omega) (by omega) ht_le]
      have hidx : t - 1 + 1 = t := by omega
      have hpow_rew : (1 + ε) * q ^ t = (1 - δ) * q ^ (t - 1) := by
        conv_lhs => rw [← hidx, pow_succ']
        calc (1 + ε) * (q * q ^ (t - 1)) = ((1 + ε) * q) * q ^ (t - 1) := by ring
          _ = (1 - δ) * q ^ (t - 1) := by rw [h1eq]
      have hpow_ge : q ^ N ≤ q ^ (t - 1) :=
        pow_le_pow_of_le_one hq_pos.le hq_le_one (by omega)
      have ht_le_N1 : (t : ℝ) ≤ ((N + 1 : ℕ) : ℝ) := by exact_mod_cast ht_le
      have hη_t : (1 + ε) * (t : ℝ) * η ≤ δ * q ^ N / 4 := by
        calc (1 + ε) * (t : ℝ) * η
            ≤ (1 + ε) * ((N + 1 : ℕ) : ℝ) * η :=
              mul_le_mul_of_nonneg_right (mul_le_mul_of_nonneg_left ht_le_N1 h1e.le) hη_pos.le
          _ = δ * q ^ N / 4 := hη_bound
      have htm1_nn : 0 ≤ ((t - 1 : ℕ) : ℝ) * η := mul_nonneg (Nat.cast_nonneg _) hη_pos.le
      have hexp : (1 + ε) * (q ^ t + (t : ℝ) * η) =
          (1 - δ) * q ^ (t - 1) + (1 + ε) * (t : ℝ) * η := by
        calc (1 + ε) * (q ^ t + (t : ℝ) * η)
            = (1 + ε) * q ^ t + (1 + ε) * (t : ℝ) * η := by ring
          _ = (1 - δ) * q ^ (t - 1) + (1 + ε) * (t : ℝ) * η := by rw [hpow_rew]
      rw [hexp]
      nlinarith
    · have ht_eq : t = N + 1 := by omega
      subst ht_eq
      rw [Nat.add_sub_cancel, hres_term_top, mul_zero, hres_le N (N + 1) le_rfl (by omega) le_rfl]
      exact hμ_pos
  rcases isFullOnlineExactLazyCache_of_strict_step_triggers hℱ
    (fun t ht ↦ (hstrict t ht).isParamMinimizer) htrig with ⟨hexec, hcount⟩
  have hlower_bound :
      N + 2 ≤ 1 + max 1 ⌈Real.log (setCost w (A 0 \ V 0) / μ) / Real.log (1 + ε)⌉₊ := by
    rcases hexec.extractLazyExactRecoverySeq with ⟨hseq, _, _, _⟩
    have hr0_ge_mu : μ ≤ setCost w (A 0 \ V 0) := by
      rw [hr0]
      have h0 := hk_ge_mu 0 (Nat.zero_le N)
      simpa using h0
    have hb := thm4C_3_tau_zero_dynamic_range_bound (fun u ↦ (hw_pos u).le) hε hμ_pos
      (fun s₁ s₂ h12 _ ↦ chainPaidSet_mono (N + 1) h12) hseq
      (fun k hk hpos ↦ hfloor _ (hseq.t_le_T k hk) _ (hseq.minimizer k hk).1 hpos)
      (by rw [hseq.t_zero]; exact hr0_ge_mu)
    rw [hseq.t_zero, hcount] at hb
    exact hb
  have hupper_bound :
      1 + max 1 ⌈Real.log (setCost w (A 0 \ V 0) / μ) / Real.log (1 + ε)⌉₊ ≤ N + 2 := by
    have hbern := one_sub_nsmul_le_pow hδ_pos.le (by linarith) N
    have hNδ_lt : (N : ℝ) * δ < ε / (2 * (1 + ε)) := by
      calc (N : ℝ) * δ < ((N : ℝ) + 1) * δ :=
            mul_lt_mul_of_pos_right (by linarith) hδ_pos
        _ = ε / (2 * (1 + ε)) := by
            dsimp [δ]
            field_simp [ne_of_gt h1e, ne_of_gt hN1]
    have hlamN_gt : 1 - ε / (2 * (1 + ε)) < (1 - δ) ^ N := by linarith
    have hmul_gt1 : 1 < (1 + ε) * (1 - δ) ^ N := by
      have h1 : (1 + ε) * (1 - ε / (2 * (1 + ε))) < (1 + ε) * (1 - δ) ^ N :=
        mul_lt_mul_of_pos_left hlamN_gt h1e
      have hid : (1 + ε) * (1 - ε / (2 * (1 + ε))) = 1 + ε / 2 := by
        field_simp [ne_of_gt h1e]
        ring
      linarith
    have hpow_q : (1 + ε) ^ (N + 1) * q ^ N = (1 + ε) * (1 - δ) ^ N := by
      dsimp [q]
      rw [div_pow, pow_succ']
      field_simp [ne_of_gt (pow_pos h1e N)]
    have hqN_le_mu : q ^ N ≤ μ := by
      dsimp [μ]
      have : 0 ≤ (N : ℝ) * η := mul_nonneg (Nat.cast_nonneg N) hη_pos.le
      linarith
    have hprod_mu : 1 < (1 + ε) ^ (N + 1) * μ := by
      calc (1 : ℝ) < (1 + ε) * (1 - δ) ^ N := hmul_gt1
        _ = (1 + ε) ^ (N + 1) * q ^ N := hpow_q.symm
        _ ≤ (1 + ε) ^ (N + 1) * μ :=
            mul_le_mul_of_nonneg_left hqN_le_mu (pow_pos h1e (N + 1)).le
    have hdiv_pow : setCost w (A 0 \ V 0) / μ < (1 + ε) ^ (N + 1) := by
      rw [hr0]
      exact (div_lt_iff₀ hμ_pos).mpr (by linarith)
    have hlog_lt : Real.log (setCost w (A 0 \ V 0) / μ) <
        ((N + 1 : ℕ) : ℝ) * Real.log (1 + ε) := by
      have hl := Real.log_lt_log (div_pos (by rw [hr0]; norm_num) hμ_pos) hdiv_pow
      rwa [Real.log_pow] at hl
    have hquot_lt : Real.log (setCost w (A 0 \ V 0) / μ) / Real.log (1 + ε) <
        ((N + 1 : ℕ) : ℝ) :=
      (div_lt_iff₀ (Real.log_pos h1e_gt)).mpr hlog_lt
    have hceil_le :
        ⌈Real.log (setCost w (A 0 \ V 0) / μ) / Real.log (1 + ε)⌉₊ ≤ N + 1 :=
      Nat.ceil_le.mpr hquot_lt.le
    have hmax_le :
        max 1 ⌈Real.log (setCost w (A 0 \ V 0) / μ) / Real.log (1 + ε)⌉₊ ≤ N + 1 :=
      max_le (by omega) hceil_le
    omega
  exact ⟨hw_pos, fun t₁ t₂ h12 _ ↦ chainPaidSet_mono (N + 1) h12, hr0, hres_term_top,
    hμ_pos, hfloor, hstrict, hexec, hcount, le_antisymm hupper_bound hlower_bound⟩

/-- Counterexample C54(b) (Vol. I Theorem 4C(2)–(3) & Vol. IV §3 C54(b)):
Dropping monotonicity of `V_t` destroys finite horizon-free recovery bounds even on `|U| = 2` at
`τ = 1`: for any `0 < ε < 1` (in particular `ε = 1/2`) and any horizon `T`, alternating
`V_{2s} = {0}`, `V_{2s+1} = {1}` has a strict unique minimizer at every step and forces
`R = T + 1` lazy recoveries. -/
theorem c54b_nonmonotone_alternating_linear_recoveries {ε : ℝ} (_hε0 : 0 < ε) (hε1 : ε < 1)
    (T : ℕ) :
    let w : Fin 2 → ℝ := fun _ ↦ 1
    let V : ℕ → Finset (Fin 2) := fun t ↦ if t % 2 = 0 then {0} else {1}
    let A : ℕ → Finset (Fin 2) := V
    let ℱ : Finset (Finset (Fin 2)) := {{0}, {1}}
    Fintype.card (Fin 2) = 2 ∧
    (∀ t ≤ T, IsStrictParamMinimizer w 1 ℱ (V t) (A t)) ∧
    IsLazyExactRecoverySeq w 1 ε ℱ T V (T + 1) (fun k ↦ k) A := by
  intro w V A ℱ
  have hcost_same : ∀ u : Fin 2, paramCost w 1 {u} {u} = 1 := by
    intro u
    unfold paramCost
    rw [Finset.sdiff_self]
    simp [setCost, w]
  have hcost_diff : ∀ u v : Fin 2, u ≠ v → paramCost w 1 {u} {v} = 2 := by
    intro u v huv
    unfold paramCost
    have hsdiff : ({u} : Finset (Fin 2)) \ {v} = {u} := by
      ext x; simp only [Finset.mem_sdiff, Finset.mem_singleton]
      exact ⟨fun h ↦ h.1, fun hx ↦ ⟨hx, hx ▸ huv⟩⟩
    rw [hsdiff]
    simp only [setCost, Finset.sum_singleton, w]
    norm_num
  have hstrict : ∀ t ≤ T, IsStrictParamMinimizer w 1 ℱ (V t) (A t) := by
    intro t _
    dsimp [A, V]
    split_ifs with hpar
    · refine ⟨by simp [ℱ], fun B hB hne ↦ ?_⟩
      simp only [ℱ, Finset.mem_insert, Finset.mem_singleton] at hB
      rcases hB with rfl | rfl
      · exact False.elim (hne rfl)
      · rw [hcost_same 0, hcost_diff 1 0 (by decide)]; norm_num
    · refine ⟨by simp [ℱ], fun B hB hne ↦ ?_⟩
      simp only [ℱ, Finset.mem_insert, Finset.mem_singleton] at hB
      rcases hB with rfl | rfl
      · rw [hcost_same 1, hcost_diff 0 1 (by decide)]; norm_num
      · exact False.elim (hne rfl)
  have htrig : ∀ k, k + 1 < T + 1 →
      (1 + ε) * paramCost w 1 (A (k + 1)) (V (k + 1)) < paramCost w 1 (A k) (V (k + 1)) := by
    intro k _
    dsimp [A, V]
    by_cases hpar : k % 2 = 0
    · have hpar1 : (k + 1) % 2 ≠ 0 := by omega
      simp only [hpar, hpar1, ↓reduceIte]
      rw [hcost_same 1, hcost_diff 0 1 (by decide)]
      linarith
    · have hpar1 : (k + 1) % 2 = 0 := by omega
      simp only [hpar, hpar1, ↓reduceIte]
      rw [hcost_same 0, hcost_diff 1 0 (by decide)]
      linarith
  refine ⟨rfl, hstrict, ?_⟩
  exact {
    one_le_R := by omega
    t_zero := rfl
    t_strict := fun k _ ↦ Nat.lt_succ_self k
    t_le_T := fun k hk ↦ by omega
    minimizer := fun k hk ↦ (hstrict k (by omega)).isParamMinimizer
    trigger := htrig
  }

/-- Theorem 4C(3)(i) (Vol. I §2.3 & Vol. III §D.8):
Hard-budget joint gating under multiplicative headroom `B_t ≥ (1 + η) m_t` (`η > 0`):
every joint-gated trigger `C_τ(A_{t_k}, V_{t_{k+1}}) > min((1 + ε) m_{t_{k+1}}, B_{t_{k+1}})`
satisfies relative distortion tolerance `min ε η > 0`, yielding `R ≤ RStar τ (min ε η)`. -/
theorem thm4C_3_hard_budget_multiplicative_headroom {U : Type*} [DecidableEq U]
    {w : U → ℝ} (hw : ∀ u, 0 ≤ w u) {τ ε η : ℝ}
    (hτ0 : 0 < τ) (hτ1 : τ ≤ 1) (hε : 0 < ε) (hη : 0 < η)
    {ℱ : Finset (Finset U)} {T R : ℕ} {V : ℕ → Finset U} {B_bud : ℕ → ℝ}
    (hV_mono : ∀ s₁ s₂, s₁ ≤ s₂ → s₂ ≤ T → V s₁ ⊆ V s₂)
    {t : ℕ → ℕ} {A_rec : ℕ → Finset U}
    (hR1 : 1 ≤ R) (ht0 : t 0 = 0)
    (ht_strict : ∀ k, k + 1 < R → t k < t (k + 1))
    (ht_le : ∀ k, k < R → t k ≤ T)
    (hmin : ∀ k, k < R → IsParamMinimizer w τ ℱ (V (t k)) (A_rec k))
    (hheadroom : ∀ k, k + 1 < R →
      (1 + η) * paramCost w τ (A_rec (k + 1)) (V (t (k + 1))) ≤ B_bud (t (k + 1)))
    (hjoint_trig : ∀ k, k + 1 < R →
      min ((1 + ε) * paramCost w τ (A_rec (k + 1)) (V (t (k + 1)))) (B_bud (t (k + 1))) <
        paramCost w τ (A_rec k) (V (t (k + 1)))) :
    (∀ k, k + 1 < R →
      (1 + min ε η) * paramCost w τ (A_rec (k + 1)) (V (t (k + 1))) <
        paramCost w τ (A_rec k) (V (t (k + 1)))) ∧
    R ≤ RStar τ (min ε η) := by
  have hm_nn : ∀ k, 0 ≤ paramCost w τ (A_rec (k + 1)) (V (t (k + 1))) := by
    intro k
    unfold paramCost
    exact add_nonneg (setCost_nonneg hw _) (mul_nonneg hτ0.le (setCost_nonneg hw _))
  have htrig_eff : ∀ k, k + 1 < R →
      (1 + min ε η) * paramCost w τ (A_rec (k + 1)) (V (t (k + 1))) <
        paramCost w τ (A_rec k) (V (t (k + 1))) := by
    intro k hk
    let m_next := paramCost w τ (A_rec (k + 1)) (V (t (k + 1)))
    have h1 : (1 + min ε η) * m_next ≤ (1 + ε) * m_next :=
      mul_le_mul_of_nonneg_right (by linarith [min_le_left ε η]) (hm_nn k)
    have h2 : (1 + min ε η) * m_next ≤ B_bud (t (k + 1)) :=
      le_trans (mul_le_mul_of_nonneg_right (by linarith [min_le_right ε η]) (hm_nn k))
        (hheadroom k hk)
    exact lt_of_le_of_lt (le_min h1 h2) (hjoint_trig k hk)
  have hseq : IsLazyExactRecoverySeq w τ (min ε η) ℱ T V R t A_rec := {
    one_le_R := hR1
    t_zero := ht0
    t_strict := ht_strict
    t_le_T := ht_le
    minimizer := hmin
    trigger := htrig_eff
  }
  exact ⟨htrig_eff, thm4C_3_unconditional_aux⟩
where
  thm4C_3_unconditional_aux : R ≤ RStar τ (min ε η) :=
    thm4C_2_unconditional_upper_bound hw hτ0 hτ1 (lt_min hε hη)
      hV_mono {
        one_le_R := hR1
        t_zero := ht0
        t_strict := ht_strict
        t_le_T := ht_le
        minimizer := hmin
        trigger := fun k hk ↦ by
          let m_next := paramCost w τ (A_rec (k + 1)) (V (t (k + 1)))
          have hm : 0 ≤ m_next :=
            add_nonneg (setCost_nonneg hw _) (mul_nonneg hτ0.le (setCost_nonneg hw _))
          have h1 : (1 + min ε η) * m_next ≤ (1 + ε) * m_next :=
            mul_le_mul_of_nonneg_right (by linarith [min_le_left ε η]) hm
          have h2 : (1 + min ε η) * m_next ≤ B_bud (t (k + 1)) :=
            le_trans (mul_le_mul_of_nonneg_right (by linarith [min_le_right ε η]) hm)
              (hheadroom k hk)
          exact lt_of_le_of_lt (le_min h1 h2) (hjoint_trig k hk)
      }

/-- Theorem 4C(3)(ii) (Vol. I §2.3 & Vol. III §D.8):
Under violation gap `Δ_gap > 0` on budget triggers (`C_τ(A_{t_k}, V_{t_{k+1}}) - m_{t_{k+1}} ≥ Δ_gap`)
with monotone `V_0 ⊆ ... ⊆ V_T`, every trigger decreases residual cost by at least `Δ_gap`
(`r_k - r_{k+1} ≥ Δ_gap`), yielding the pure budget-gated bound `R ≤ 1 + ⌊r_0 / Δ_gap⌋₊`
across all `τ : ℝ`. -/
theorem thm4C_3_hard_budget_violation_gap_bound {U : Type*} [DecidableEq U]
    {w : U → ℝ} (hw : ∀ u, 0 ≤ w u) {τ Δ_gap : ℝ} (hΔ : 0 < Δ_gap)
    {T R : ℕ} {V : ℕ → Finset U}
    (hV_mono : ∀ s₁ s₂, s₁ ≤ s₂ → s₂ ≤ T → V s₁ ⊆ V s₂)
    {t : ℕ → ℕ} {A_rec : ℕ → Finset U}
    (ht_strict : ∀ k, k + 1 < R → t k < t (k + 1))
    (ht_le : ∀ k, k < R → t k ≤ T)
    (hgap : ∀ k, k + 1 < R →
      Δ_gap ≤ paramCost w τ (A_rec k) (V (t (k + 1))) -
        paramCost w τ (A_rec (k + 1)) (V (t (k + 1)))) :
    let r : ℕ → ℝ := fun k ↦ setCost w (A_rec k \ V (t k))
    (∀ k, k + 1 < R → Δ_gap ≤ r k - r (k + 1)) ∧
    R ≤ 1 + ⌊r 0 / Δ_gap⌋₊ := by
  intro r
  have hstep : ∀ k, k + 1 < R → Δ_gap ≤ r k - r (k + 1) := by
    intro k hk
    have hV_sub : V (t k) ⊆ V (t (k + 1)) :=
      hV_mono (t k) (t (k + 1)) (ht_strict k hk).le (ht_le (k + 1) hk)
    have hle : setCost w (A_rec k \ V (t (k + 1))) ≤ r k :=
      setCost_mono hw (Finset.sdiff_subset_sdiff Finset.Subset.rfl hV_sub)
    have hg := hgap k hk
    unfold paramCost at hg
    dsimp [r]
    linarith
  refine ⟨hstep, ?_⟩
  by_cases hR1 : R ≤ 1
  · omega
  · have hsum_le :
        ∑ _k ∈ Finset.range (R - 1), Δ_gap ≤
          ∑ k ∈ Finset.range (R - 1), (r k - r (k + 1)) := by
      refine Finset.sum_le_sum fun k hk ↦ ?_
      rw [Finset.mem_range] at hk
      exact hstep k (by omega)
    rw [Finset.sum_const, Finset.card_range, nsmul_eq_mul, sum_range_sub] at hsum_le
    have hr_last_nn : 0 ≤ r (R - 1) := setCost_nonneg hw _
    have hprod_le : ((R - 1 : ℕ) : ℝ) * Δ_gap ≤ r 0 := by linarith
    have hdiv_le : ((R - 1 : ℕ) : ℝ) ≤ r 0 / Δ_gap := (le_div_iff₀ hΔ).mpr hprod_le
    have hfl : R - 1 ≤ ⌊r 0 / Δ_gap⌋₊ := Nat.le_floor hdiv_le
    omega

/-- Theorem 4C(3)(ii) Unified Joint-Gating Effective Gap Bound (Vol. I line 517 & Vol. III line 580):
When each recovery `t_{k+1}` (`k + 1 < R`) is triggered EITHER by relative distortion
`(1 + ε) C_τ(A_{t_{k+1}}, V_{t_{k+1}}) < C_τ(A_{t_k}, V_{t_{k+1}})` OR by hard-budget violation
with gap `Δ_gap ≤ C_τ(A_{t_k}, V_{t_{k+1}}) - C_τ(A_{t_{k+1}}, V_{t_{k+1}})`, and every positive
residual satisfies `μ ≤ r_k` (`0 < μ`), the unified effective gap
`underlineDelta = min Δ_gap (min (max μ (ε * τ * (r_0 + v_0))) (ε * (τ * (r_0 + v_0) + (1 - τ) * μ)))`
bounds every step drop `underlineDelta ≤ r_k - r_{k+1}` across ALL `ε > 0, τ ∈ [0, 1]`, yielding
`R ≤ 1 + ⌊r_0 / underlineDelta⌋₊` whenever `0 < underlineDelta` (in particular whenever `0 < r_0`
with `τ < 1` or `0 < τ * (r_0 + v_0)`). -/
theorem thm4C_3_unified_effective_gap_bound {U : Type*} [DecidableEq U]
    {w : U → ℝ} (hw : ∀ u, 0 ≤ w u) {τ ε Δ_gap μ : ℝ}
    (hτ0 : 0 ≤ τ) (hτ1 : τ ≤ 1) (hε : 0 < ε) (hΔ : 0 < Δ_gap) (hμ : 0 < μ)
    {ℱ : Finset (Finset U)} {T R : ℕ} {V : ℕ → Finset U}
    (hV_mono : ∀ s₁ s₂, s₁ ≤ s₂ → s₂ ≤ T → V s₁ ⊆ V s₂)
    {t : ℕ → ℕ} {A_rec : ℕ → Finset U}
    (hR1 : 1 ≤ R)
    (ht_strict : ∀ k, k + 1 < R → t k < t (k + 1))
    (ht_le : ∀ k, k < R → t k ≤ T)
    (hmin : ∀ k, k < R → IsParamMinimizer w τ ℱ (V (t k)) (A_rec k))
    (hpos_floor : ∀ k, k < R → 0 < setCost w (A_rec k \ V (t k)) →
      μ ≤ setCost w (A_rec k \ V (t k)))
    (hjoint : ∀ k, k + 1 < R →
      (1 + ε) * paramCost w τ (A_rec (k + 1)) (V (t (k + 1))) <
        paramCost w τ (A_rec k) (V (t (k + 1))) ∨
      Δ_gap ≤ paramCost w τ (A_rec k) (V (t (k + 1))) -
        paramCost w τ (A_rec (k + 1)) (V (t (k + 1)))) :
    let r : ℕ → ℝ := fun k ↦ setCost w (A_rec k \ V (t k))
    let v : ℕ → ℝ := fun k ↦ setCost w (V (t k))
    let underlineDelta : ℝ :=
      min Δ_gap (min (max μ (ε * τ * (r 0 + v 0))) (ε * (τ * (r 0 + v 0) + (1 - τ) * μ)))
    (∀ k, k + 1 < R → underlineDelta ≤ r k - r (k + 1)) ∧
    ((0 < τ * (r 0 + v 0) ∨ τ < 1) → 0 < underlineDelta) ∧
    (0 < underlineDelta → R ≤ 1 + ⌊r 0 / underlineDelta⌋₊) := by
  intro r v underlineDelta
  have hstep : ∀ k, k + 1 < R → underlineDelta ≤ r k - r (k + 1) := by
    intro k hk
    have htk1_le_T : t (k + 1) ≤ T := ht_le (k + 1) hk
    have hV_sub : V (t k) ⊆ V (t (k + 1)) :=
      hV_mono (t k) (t (k + 1)) (ht_strict k hk).le htk1_le_T
    have hcache_le : setCost w (A_rec k \ V (t (k + 1))) ≤ r k :=
      setCost_mono hw (Finset.sdiff_subset_sdiff Finset.Subset.rfl hV_sub)
    rcases hjoint k hk with hrel | hbud
    · have hcost_cache : paramCost w τ (A_rec k) (V (t (k + 1))) ≤ r k + τ * v (k + 1) := by
        unfold paramCost; dsimp [r, v]; linarith
      have hcost_next : paramCost w τ (A_rec (k + 1)) (V (t (k + 1))) = r (k + 1) + τ * v (k + 1) := by
        unfold paramCost; dsimp [r, v]
      have hineq1 : (1 + ε) * r (k + 1) + ε * τ * v (k + 1) < r k := by
        rw [hcost_next] at hrel; linarith
      have hmin0 := (eq4_6_instantaneous_minimizer_invariance w τ ℱ (V (t 0)) (A_rec 0)).2.1.mp
        (hmin 0 hR1)
      have hr0_le : r 0 ≤ setCost w (A_rec (k + 1) \ V (t 0)) :=
        hmin0.2 (A_rec (k + 1)) (hmin (k + 1) hk).1
      have hV_0_k1 : V (t 0) ⊆ V (t (k + 1)) :=
        hV_mono (t 0) (t (k + 1)) (recovery_time_mono ht_strict (Nat.zero_le _) hk) htk1_le_T
      have hcover : A_rec (k + 1) \ V (t 0) ⊆
          (A_rec (k + 1) \ V (t (k + 1))) ∪ (V (t (k + 1)) \ V (t 0)) := by
        intro u hu
        rw [Finset.mem_sdiff] at hu
        by_cases huv : u ∈ V (t (k + 1))
        · exact Finset.mem_union_right _ (Finset.mem_sdiff.mpr ⟨huv, hu.2⟩)
        · exact Finset.mem_union_left _ (Finset.mem_sdiff.mpr ⟨hu.1, huv⟩)
      have hv_diff : setCost w (V (t (k + 1)) \ V (t 0)) ≤ v (k + 1) - v 0 := by
        have hun := setCost_sdiff_add_inter w (V (t (k + 1))) (V (t 0))
        rw [Finset.inter_eq_right.mpr hV_0_k1] at hun
        dsimp [v]; linarith
      have hcov_cost : setCost w (A_rec (k + 1) \ V (t 0)) ≤ r (k + 1) + (v (k + 1) - v 0) := by
        have h1 := setCost_mono hw hcover
        have h2 := setCost_union_add_inter w (A_rec (k + 1) \ V (t (k + 1))) (V (t (k + 1)) \ V (t 0))
        have h3 : 0 ≤ setCost w ((A_rec (k + 1) \ V (t (k + 1))) ∩ (V (t (k + 1)) \ V (t 0))) :=
          setCost_nonneg hw _
        dsimp [r] at *; linarith
      have hv_lb : r 0 + v 0 - r (k + 1) ≤ v (k + 1) := by linarith
      have hmul_lb : ε * τ * (r 0 + v 0 - r (k + 1)) ≤ ε * τ * v (k + 1) :=
        mul_le_mul_of_nonneg_left hv_lb (mul_nonneg hε.le hτ0)
      have hdrop_lb : ε * (1 - τ) * r (k + 1) + ε * τ * (r 0 + v 0) < r k - r (k + 1) := by linarith
      have hrk1_nn : 0 ≤ r (k + 1) := setCost_nonneg hw _
      have hvk1_nn : 0 ≤ v (k + 1) := setCost_nonneg hw _
      have hr0_nn : 0 ≤ r 0 := setCost_nonneg hw _
      have hv0_nn : 0 ≤ v 0 := setCost_nonneg hw _
      have hrk_pos : 0 < r k := by
        have : 0 ≤ (1 + ε) * r (k + 1) + ε * τ * v (k + 1) :=
          add_nonneg (mul_nonneg (by linarith) hrk1_nn) (mul_nonneg (mul_nonneg hε.le hτ0) hvk1_nn)
        linarith
      have hrk_ge_mu : μ ≤ r k := hpos_floor k (by omega) hrk_pos
      by_cases hrk1_zero : r (k + 1) ≤ 0
      · have hrk1_eq0 : r (k + 1) = 0 := le_antisymm hrk1_zero hrk1_nn
        have hmax_le : max μ (ε * τ * (r 0 + v 0)) ≤ r k - r (k + 1) := by
          rw [hrk1_eq0] at hdrop_lb ⊢
          exact max_le (by linarith) (by linarith)
        have hmin2 : underlineDelta ≤ max μ (ε * τ * (r 0 + v 0)) :=
          le_trans (min_le_right _ _) (min_le_left _ _)
        linarith
      · have hrk1_pos : 0 < r (k + 1) := not_le.mp hrk1_zero
        have hrk1_ge_mu : μ ≤ r (k + 1) := hpos_floor (k + 1) hk hrk1_pos
        have h1mτ : 0 ≤ ε * (1 - τ) := mul_nonneg hε.le (by linarith)
        have hterm : ε * (1 - τ) * μ ≤ ε * (1 - τ) * r (k + 1) :=
          mul_le_mul_of_nonneg_left hrk1_ge_mu h1mτ
        have hmin3 : underlineDelta ≤ ε * (τ * (r 0 + v 0) + (1 - τ) * μ) :=
          le_trans (min_le_right _ _) (min_le_right _ _)
        linarith
    · unfold paramCost at hbud
      have hgap_le : Δ_gap ≤ r k - r (k + 1) := by dsimp [r] at hcache_le ⊢; linarith
      exact le_trans (min_le_left _ _) hgap_le
  have hunder_pos_of : (0 < τ * (r 0 + v 0) ∨ τ < 1) → 0 < underlineDelta := by
    intro hcond
    have hmax_pos : 0 < max μ (ε * τ * (r 0 + v 0)) := lt_max_of_lt_left hμ
    have hr0v0_nn : 0 ≤ τ * (r 0 + v 0) :=
      mul_nonneg hτ0 (add_nonneg (setCost_nonneg hw _) (setCost_nonneg hw _))
    have h1mτ_nn : 0 ≤ (1 - τ) * μ := mul_nonneg (by linarith) hμ.le
    have hlin_pos : 0 < ε * (τ * (r 0 + v 0) + (1 - τ) * μ) := by
      apply mul_pos hε
      rcases hcond with h1 | h2
      · linarith
      · have : 0 < (1 - τ) * μ := mul_pos (by linarith) hμ
        linarith
    exact lt_min hΔ (lt_min hmax_pos hlin_pos)
  refine ⟨hstep, hunder_pos_of, fun hunder_pos ↦ ?_⟩
  by_cases hR1_le : R ≤ 1
  · omega
  · have hsum_le :
        ∑ _k ∈ Finset.range (R - 1), underlineDelta ≤
          ∑ k ∈ Finset.range (R - 1), (r k - r (k + 1)) :=
      Finset.sum_le_sum fun k hk ↦ hstep k (by rw [Finset.mem_range] at hk; omega)
    rw [Finset.sum_const, Finset.card_range, nsmul_eq_mul, sum_range_sub] at hsum_le
    have hr_last_nn : 0 ≤ r (R - 1) := setCost_nonneg hw _
    have hprod_le : ((R - 1 : ℕ) : ℝ) * underlineDelta ≤ r 0 := by linarith
    have hdiv_le : ((R - 1 : ℕ) : ℝ) ≤ r 0 / underlineDelta := (le_div_iff₀ hunder_pos).mpr hprod_le
    have hfl : R - 1 ≤ ⌊r 0 / underlineDelta⌋₊ := Nat.le_floor hdiv_le
    omega

/-- Counterexample C56 (Vol. I Theorem 4C(3)(ii) & Vol. IV §3 C56):
For every `m ≥ 1`, at `τ = 1` with `w(s_i) = m + 1`, `w(p_k) = (m - k) * m`, and static integer
budget `B_t ≡ m (m + 1)` on `Fin (2 * m + 1)`:
- `A_t` is the **strict unique** minimizer at every `t ∈ {0, ..., m}` with feasible optimal cost
  `C_1(A_t, V_t) = m^2 + t ≤ B_t`;
- Initial residual is `r_0 = m^2`;
- Every step `t ∈ {1, ..., m}` strictly violates budget (`C_1(A_{t-1}, V_t) = B_t + t > B_t`) with
  exact violation gap `C_1(A_{t-1}, V_t) - C_1(A_t, V_t) = m = Δ_gap`;
- Pure budget-gated recovery count attains `R = m + 1 = 1 + ⌊r_0 / Δ_gap⌋₊`. -/
theorem c56_pure_hard_budget_tight_attainment (m : ℕ) (hm : 1 ≤ m) :
    let w := chainWeight m (fun k ↦ ((m - k : ℕ) : ℝ) * (m : ℝ)) (fun _ ↦ (m : ℝ) + 1)
    let V := chainPaidSet m
    let A := chainSupport m
    let ℱ := chainFamily m
    let B_static : ℝ := (m : ℝ) * ((m : ℝ) + 1)
    let Δ_gap : ℝ := (m : ℝ)
    (∀ u, 0 ≤ w u) ∧
    (∀ t₁ t₂, t₁ ≤ t₂ → t₂ ≤ m → V t₁ ⊆ V t₂) ∧
    setCost w (A 0 \ V 0) = (m : ℝ) ^ 2 ∧
    (∀ t ≤ m, IsStrictParamMinimizer w 1 ℱ (V t) (A t) ∧ paramCost w 1 (A t) (V t) ≤ B_static) ∧
    (∀ t, 1 ≤ t → t ≤ m →
      B_static < paramCost w 1 (A (t - 1)) (V t) ∧
      paramCost w 1 (A (t - 1)) (V t) - paramCost w 1 (A t) (V t) = Δ_gap) ∧
    1 + ⌊setCost w (A 0 \ V 0) / Δ_gap⌋₊ = m + 1 := by
  intro w V A ℱ B_static Δ_gap
  have hm_pos : (0 : ℝ) < (m : ℝ) := by exact_mod_cast (show 0 < m by omega)
  have hw_nn : ∀ u : Fin (2 * m + 1), 0 ≤ w u := by
    intro u
    dsimp [w, chainWeight]
    split_ifs <;> positivity
  have hv_cost : ∀ t ≤ m, setCost w (V t) = (t : ℝ) * ((m : ℝ) + 1) := by
    intro t ht
    dsimp [w, V]
    rw [setCost_chainPaidSet m _ _ ht, Finset.sum_const, Finset.card_range, nsmul_eq_mul]
  have hcost_le : ∀ k t, k ≤ t → t ≤ m →
      paramCost w 1 (A k) (V t) = ((m : ℝ) - (k : ℝ)) * (m : ℝ) + (t : ℝ) * ((m : ℝ) + 1) := by
    intro k t hkt htm
    unfold paramCost
    rw [one_mul, setCost_chainSupport_sdiff_of_le m _ _ hkt htm, hv_cost t htm,
      Nat.cast_sub (le_trans hkt htm)]
  have hcost_ge : ∀ k t, t ≤ k → k ≤ m →
      paramCost w 1 (A k) (V t) = (m : ℝ) ^ 2 + (k : ℝ) := by
    intro k t htk hkm
    unfold paramCost
    rw [one_mul, setCost_chainSupport_sdiff_of_ge m _ _ htk hkm, hv_cost t (le_trans htk hkm)]
    simp only [Finset.sum_const, Finset.card_range, nsmul_eq_mul]
    rw [Nat.cast_sub hkm]
    ring
  have hr0 : setCost w (A 0 \ V 0) = (m : ℝ) ^ 2 := by
    rw [setCost_chainSupport_sdiff_of_le m _ _ le_rfl (Nat.zero_le m), Nat.sub_zero]
    ring
  have hopt : ∀ t ≤ m,
      IsStrictParamMinimizer w 1 ℱ (V t) (A t) ∧ paramCost w 1 (A t) (V t) ≤ B_static := by
    intro t ht
    have hAt : paramCost w 1 (A t) (V t) = (m : ℝ) ^ 2 + (t : ℝ) := hcost_ge t t le_rfl ht
    have hfeas : paramCost w 1 (A t) (V t) ≤ B_static := by
      rw [hAt]
      dsimp [B_static]
      have htm : (t : ℝ) ≤ (m : ℝ) := by exact_mod_cast ht
      nlinarith
    refine ⟨⟨chainSupport_mem_chainFamily m ht, fun B hB hne ↦ ?_⟩, hfeas⟩
    rcases Finset.mem_image.mp hB with ⟨k, hk_range, rfl⟩
    have hkm : k ≤ m := by rw [Finset.mem_range] at hk_range; omega
    have hkt_ne : k ≠ t := fun hEq ↦ hne (hEq ▸ rfl)
    rw [hAt]
    by_cases hkt : k < t
    · rw [hcost_le k t hkt.le ht]
      have hk_lt_t : (k : ℝ) < (t : ℝ) := by exact_mod_cast hkt
      nlinarith
    · have htk : t < k := by omega
      rw [hcost_ge k t htk.le hkm]
      have ht_lt_k : (t : ℝ) < (k : ℝ) := by exact_mod_cast htk
      linarith
  have htrig : ∀ t, 1 ≤ t → t ≤ m →
      B_static < paramCost w 1 (A (t - 1)) (V t) ∧
      paramCost w 1 (A (t - 1)) (V t) - paramCost w 1 (A t) (V t) = Δ_gap := by
    intro t ht1 htm
    have hprev := hcost_le (t - 1) t (by omega) htm
    have hcur := hcost_ge t t le_rfl htm
    rw [Nat.cast_sub ht1, Nat.cast_one] at hprev
    rw [hprev, hcur]
    dsimp [B_static, Δ_gap]
    have ht_pos : (1 : ℝ) ≤ (t : ℝ) := by exact_mod_cast ht1
    refine ⟨by nlinarith, by ring⟩
  have hfloor_eq : 1 + ⌊setCost w (A 0 \ V 0) / Δ_gap⌋₊ = m + 1 := by
    rw [hr0]
    dsimp [Δ_gap]
    have hdiv : (m : ℝ) ^ 2 / (m : ℝ) = (m : ℝ) := by
      field_simp [ne_of_gt hm_pos]
    rw [hdiv, Nat.floor_natCast]
    omega
  exact ⟨hw_nn, fun t₁ t₂ h12 _ ↦ chainPaidSet_mono m h12, hr0, hopt, htrig, hfloor_eq⟩

/-! ### Full Budget-Schedule (`B_t`) Joint-Gating Execution & 3-Term Gap Necessity -/

/-- Full step-by-step online execution machine under relative distortion `ε` and hard-budget
schedule `B_bud : ℕ → ℝ` on `t = 0..T` (Vol. I Theorem 4C(3)):
- `t = 0`: `cache 0 ∈ ℱ` minimizes `C_τ(·, V 0)`;
- `t → t + 1` (`t < T`):
  * Budget-infeasible steps (`B_bud (t + 1) < minCost_{t+1}`) skip fruitless recovery
    (`cache (t + 1) = cache t`);
  * Budget-feasible non-violating steps (`minCost_{t+1} ≤ B_bud (t + 1)` and
    `C_τ(cache t, V (t + 1)) ≤ min ((1 + ε) minCost_{t+1}) (B_bud (t + 1))`) lazily keep
    `cache (t + 1) = cache t`;
  * Budget-feasible joint-gate violations (`minCost_{t+1} ≤ B_bud (t + 1)` and
    `C_τ(cache t, V (t + 1)) > min ((1 + ε) minCost_{t+1}) (B_bud (t + 1))`) trigger exact
    recovery `IsParamMinimizer w τ ℱ (V (t + 1)) (cache (t + 1))`. -/
structure IsFullOnlineJointBudgetLazyCache {U : Type*} [DecidableEq U]
    (w : U → ℝ) (τ ε : ℝ) (ℱ : Finset (Finset U)) (hℱ : ℱ.Nonempty)
    (T : ℕ) (V : ℕ → Finset U) (B_bud : ℕ → ℝ) (cache : ℕ → Finset U) : Prop where
  init_min : IsParamMinimizer w τ ℱ (V 0) (cache 0)
  skip_infeasible : ∀ t < T,
    B_bud (t + 1) < minParamCost w τ ℱ hℱ (V (t + 1)) →
      cache (t + 1) = cache t
  lazy_keep_feasible : ∀ t < T,
    minParamCost w τ ℱ hℱ (V (t + 1)) ≤ B_bud (t + 1) →
    paramCost w τ (cache t) (V (t + 1)) ≤
      min ((1 + ε) * minParamCost w τ ℱ hℱ (V (t + 1))) (B_bud (t + 1)) →
      cache (t + 1) = cache t
  exact_refresh_feasible : ∀ t < T,
    minParamCost w τ ℱ hℱ (V (t + 1)) ≤ B_bud (t + 1) →
    min ((1 + ε) * minParamCost w τ ℱ hℱ (V (t + 1))) (B_bud (t + 1)) <
      paramCost w τ (cache t) (V (t + 1)) →
      IsParamMinimizer w τ ℱ (V (t + 1)) (cache (t + 1))

/-- Exact set of refresh steps on `0..T` for `IsFullOnlineJointBudgetLazyCache`: initial `0` plus
every budget-feasible step `1 ≤ s ≤ T` where `C_τ(cache (s - 1), V s) > min ((1 + ε) m_s) B_s`. -/
noncomputable def jointBudgetRefreshSteps {U : Type*} [DecidableEq U]
    (w : U → ℝ) (τ ε : ℝ) (ℱ : Finset (Finset U)) (hℱ : ℱ.Nonempty)
    (T : ℕ) (V : ℕ → Finset U) (B_bud : ℕ → ℝ) (cache : ℕ → Finset U) : Finset ℕ :=
  insert 0 ((Finset.Icc 1 T).filter fun s ↦
    minParamCost w τ ℱ hℱ (V s) ≤ B_bud s ∧
    min ((1 + ε) * minParamCost w τ ℱ hℱ (V s)) (B_bud s) <
      paramCost w τ (cache (s - 1)) (V s))

/-- Total recovery count of `IsFullOnlineJointBudgetLazyCache` on `0..T`. -/
noncomputable def jointBudgetRecoveryCount {U : Type*} [DecidableEq U]
    (w : U → ℝ) (τ ε : ℝ) (ℱ : Finset (Finset U)) (hℱ : ℱ.Nonempty)
    (T : ℕ) (V : ℕ → Finset U) (B_bud : ℕ → ℝ) (cache : ℕ → Finset U) : ℕ :=
  (jointBudgetRefreshSteps w τ ε ℱ hℱ T V B_bud cache).card

theorem mem_jointBudgetRefreshSteps_iff {U : Type*} [DecidableEq U]
    (w : U → ℝ) (τ ε : ℝ) (ℱ : Finset (Finset U)) (hℱ : ℱ.Nonempty)
    (T : ℕ) (V : ℕ → Finset U) (B_bud : ℕ → ℝ) (cache : ℕ → Finset U) (s : ℕ) :
    s ∈ jointBudgetRefreshSteps w τ ε ℱ hℱ T V B_bud cache ↔
      s = 0 ∨ (1 ≤ s ∧ s ≤ T ∧
        minParamCost w τ ℱ hℱ (V s) ≤ B_bud s ∧
        min ((1 + ε) * minParamCost w τ ℱ hℱ (V s)) (B_bud s) <
          paramCost w τ (cache (s - 1)) (V s)) := by
  simp only [jointBudgetRefreshSteps, Finset.mem_insert, Finset.mem_filter, Finset.mem_Icc]
  tauto

/-- Joint-budget online execution satisfies both `(1 + ε)`-optimality and budget feasibility at
every budget-feasible step `t ≤ T`. -/
theorem thm4C_3_joint_budget_feasible_step_guarantee {U : Type*} [DecidableEq U]
    {w : U → ℝ} (hw : ∀ u, 0 ≤ w u) {τ ε : ℝ} (hτ0 : 0 ≤ τ) (hε : 0 ≤ ε)
    {ℱ : Finset (Finset U)} {hℱ : ℱ.Nonempty} {T : ℕ}
    {V : ℕ → Finset U} {B_bud : ℕ → ℝ} {cache : ℕ → Finset U}
    (hexec : IsFullOnlineJointBudgetLazyCache w τ ε ℱ hℱ T V B_bud cache) :
    (∀ t ≤ T, cache t ∈ ℱ) ∧
    (∀ t ≤ T, minParamCost w τ ℱ hℱ (V t) ≤ B_bud t →
      paramCost w τ (cache t) (V t) ≤
        min ((1 + ε) * minParamCost w τ ℱ hℱ (V t)) (B_bud t)) := by
  have hmem_all : ∀ t ≤ T, cache t ∈ ℱ := by
    intro t
    induction t with
    | zero => intro _; exact hexec.init_min.1
    | succ t ih =>
      intro ht1
      have ht_lt : t < T := by omega
      by_cases hfeas : minParamCost w τ ℱ hℱ (V (t + 1)) ≤ B_bud (t + 1)
      · by_cases hle : paramCost w τ (cache t) (V (t + 1)) ≤
            min ((1 + ε) * minParamCost w τ ℱ hℱ (V (t + 1))) (B_bud (t + 1))
        · rw [hexec.lazy_keep_feasible t ht_lt hfeas hle]
          exact ih (by omega)
        · exact (hexec.exact_refresh_feasible t ht_lt hfeas (not_le.mp hle)).1
      · rw [hexec.skip_infeasible t ht_lt (not_le.mp hfeas)]
        exact ih (by omega)
  refine ⟨hmem_all, fun t ht hfeas ↦ ?_⟩
  cases t with
  | zero =>
    have hEq := ((isParamMinimizer_iff_eq_minParamCost w τ ℱ hℱ (V 0) (cache 0)).mp
      hexec.init_min).2
    have hm_nn := minParamCost_nonneg hw hτ0 ℱ hℱ (V 0)
    rw [hEq]
    exact le_min (by nlinarith) hfeas
  | succ t =>
    have ht_lt : t < T := by omega
    by_cases hle : paramCost w τ (cache t) (V (t + 1)) ≤
        min ((1 + ε) * minParamCost w τ ℱ hℱ (V (t + 1))) (B_bud (t + 1))
    · rwa [hexec.lazy_keep_feasible t ht_lt hfeas hle]
    · have hmin1 := hexec.exact_refresh_feasible t ht_lt hfeas (not_le.mp hle)
      have hEq := ((isParamMinimizer_iff_eq_minParamCost w τ ℱ hℱ (V (t + 1))
        (cache (t + 1))).mp hmin1).2
      have hm_nn := minParamCost_nonneg hw hτ0 ℱ hℱ (V (t + 1))
      rw [hEq]
      exact le_min (by nlinarith) hfeas

lemma IsFullOnlineJointBudgetLazyCache.cache_eq_of_no_refresh {U : Type*} [DecidableEq U]
    {w : U → ℝ} {τ ε : ℝ} {ℱ : Finset (Finset U)} {hℱ : ℱ.Nonempty}
    {T : ℕ} {V : ℕ → Finset U} {B_bud : ℕ → ℝ} {cache : ℕ → Finset U}
    (hexec : IsFullOnlineJointBudgetLazyCache w τ ε ℱ hℱ T V B_bud cache)
    {a b : ℕ} (hbT : b ≤ T + 1)
    (hno : ∀ s, a < s → s < b → s ∉ jointBudgetRefreshSteps w τ ε ℱ hℱ T V B_bud cache) :
    ∀ s, a ≤ s → s < b → cache s = cache a := by
  intro s
  induction s with
  | zero =>
    intro ha _
    have ha0 : a = 0 := by omega
    subst ha0; rfl
  | succ s ih =>
    intro has hsb
    by_cases heq : a = s + 1
    · subst heq; rfl
    · have ha_lt : a < s + 1 := by omega
      have hnot_mem := hno (s + 1) ha_lt hsb
      have hs_lt_T : s < T := by omega
      by_cases hfeas : minParamCost w τ ℱ hℱ (V (s + 1)) ≤ B_bud (s + 1)
      · have hle : paramCost w τ (cache s) (V (s + 1)) ≤
            min ((1 + ε) * minParamCost w τ ℱ hℱ (V (s + 1))) (B_bud (s + 1)) := by
          by_contra hnot_le
          apply hnot_mem
          rw [mem_jointBudgetRefreshSteps_iff]
          exact Or.inr ⟨by omega, by omega, hfeas, by simpa using not_le.mp hnot_le⟩
        rw [hexec.lazy_keep_feasible s hs_lt_T hfeas hle, ih (by omega) (by omega)]
      · rw [hexec.skip_infeasible s hs_lt_T (not_le.mp hfeas), ih (by omega) (by omega)]

/-- Complete extraction of the joint-budget refresh sequence from
`IsFullOnlineJointBudgetLazyCache`. -/
theorem IsFullOnlineJointBudgetLazyCache.extractJointRecoverySeq {U : Type*} [DecidableEq U]
    {w : U → ℝ} {τ ε : ℝ} {ℱ : Finset (Finset U)} {hℱ : ℱ.Nonempty}
    {T : ℕ} {V : ℕ → Finset U} {B_bud : ℕ → ℝ} {cache : ℕ → Finset U}
    (hexec : IsFullOnlineJointBudgetLazyCache w τ ε ℱ hℱ T V B_bud cache) :
    let S := jointBudgetRefreshSteps w τ ε ℱ hℱ T V B_bud cache
    let R := jointBudgetRecoveryCount w τ ε ℱ hℱ T V B_bud cache
    let t := nthSmallest S
    let A_rec := fun k ↦ cache (t k)
    1 ≤ R ∧
    t 0 = 0 ∧
    A_rec 0 = cache 0 ∧
    (∀ k, k + 1 < R → t k < t (k + 1)) ∧
    (∀ k, k < R → t k ≤ T) ∧
    (∀ k, k < R → IsParamMinimizer w τ ℱ (V (t k)) (A_rec k)) ∧
    (∀ k, k + 1 < R →
      1 ≤ t (k + 1) ∧
      cache (t (k + 1) - 1) = A_rec k ∧
      paramCost w τ (A_rec (k + 1)) (V (t (k + 1))) ≤ B_bud (t (k + 1)) ∧
      min ((1 + ε) * paramCost w τ (A_rec (k + 1)) (V (t (k + 1)))) (B_bud (t (k + 1))) <
        paramCost w τ (A_rec k) (V (t (k + 1)))) := by
  intro S R t A_rec
  have h0_mem : 0 ∈ S := Finset.mem_insert_self 0 _
  have hS_ne : S.Nonempty := ⟨0, h0_mem⟩
  have hR1 : 1 ≤ R := Finset.card_pos.mpr hS_ne
  have ht0 : t 0 = 0 := nthSmallest_zero_of_zero_mem h0_mem
  have ht_strict : ∀ k, k + 1 < R → t k < t (k + 1) := fun _ hk ↦ nthSmallest_strict hk
  have ht_le : ∀ k, k < R → t k ≤ T := by
    intro k hk
    rcases (mem_jointBudgetRefreshSteps_iff w τ ε ℱ hℱ T V B_bud cache (t k)).mp
      (nthSmallest_mem hk) with h0 | ⟨_, hleT, _, _⟩
    · omega
    · exact hleT
  have hmin : ∀ k, k < R → IsParamMinimizer w τ ℱ (V (t k)) (A_rec k) := by
    intro k hk
    rcases (mem_jointBudgetRefreshSteps_iff w τ ε ℱ hℱ T V B_bud cache (t k)).mp
      (nthSmallest_mem hk) with h0 | ⟨h1, hleT, hfeas, hgt⟩
    · dsimp [A_rec]; rw [h0]; exact hexec.init_min
    · dsimp [A_rec]
      have hidx : t k - 1 + 1 = t k := by omega
      have hltT : t k - 1 < T := by omega
      rw [← hidx] at hfeas hgt ⊢
      exact hexec.exact_refresh_feasible (t k - 1) hltT hfeas (by simpa [hidx] using hgt)
  have hbetween : ∀ k, k + 1 < R → ∀ s, t k ≤ s → s < t (k + 1) → cache s = cache (t k) := by
    intro k hk
    have htk1_le : t (k + 1) ≤ T := ht_le (k + 1) hk
    refine hexec.cache_eq_of_no_refresh (b := t (k + 1)) (by omega) fun s hs1 hs2 ↦ ?_
    exact not_mem_between_nthSmallest hk hs1 hs2
  refine ⟨hR1, ht0, by dsimp [A_rec]; rw [ht0], ht_strict, ht_le, hmin, fun k hk ↦ ?_⟩
  have htk_lt : t k < t (k + 1) := ht_strict k hk
  rcases (mem_jointBudgetRefreshSteps_iff w τ ε ℱ hℱ T V B_bud cache (t (k + 1))).mp
    (nthSmallest_mem hk) with h0 | ⟨h1, _, hfeas, hgt⟩
  · omega
  · have hprev_eq : cache (t (k + 1) - 1) = A_rec k :=
      hbetween k hk (t (k + 1) - 1) (by omega) (by omega)
    have hmin_eq : paramCost w τ (A_rec (k + 1)) (V (t (k + 1))) =
        minParamCost w τ ℱ hℱ (V (t (k + 1))) :=
      ((isParamMinimizer_iff_eq_minParamCost w τ ℱ hℱ (V (t (k + 1))) (A_rec (k + 1))).mp
        (hmin (k + 1) hk)).2
    rw [← hmin_eq] at hfeas hgt
    rw [hprev_eq] at hgt
    exact ⟨h1, hprev_eq, hfeas, hgt⟩

/-- Direct Theorem 4C(3)(i) multiplicative-headroom bound on the full budget-schedule online
execution machine `IsFullOnlineJointBudgetLazyCache`. -/
theorem thm4C_3_full_online_budget_multiplicative_headroom {U : Type*} [DecidableEq U]
    {w : U → ℝ} (hw : ∀ u, 0 ≤ w u) {τ ε η : ℝ}
    (hτ0 : 0 < τ) (hτ1 : τ ≤ 1) (hε : 0 < ε) (hη : 0 < η)
    {ℱ : Finset (Finset U)} {hℱ : ℱ.Nonempty} {T : ℕ}
    {V : ℕ → Finset U} {B_bud : ℕ → ℝ} {cache : ℕ → Finset U}
    (hV_mono : ∀ s₁ s₂, s₁ ≤ s₂ → s₂ ≤ T → V s₁ ⊆ V s₂)
    (hexec : IsFullOnlineJointBudgetLazyCache w τ ε ℱ hℱ T V B_bud cache)
    (hheadroom : ∀ s ∈ Finset.Icc 1 T,
      minParamCost w τ ℱ hℱ (V s) ≤ B_bud s →
        (1 + η) * minParamCost w τ ℱ hℱ (V s) ≤ B_bud s) :
    jointBudgetRecoveryCount w τ ε ℱ hℱ T V B_bud cache ≤ RStar τ (min ε η) := by
  rcases hexec.extractJointRecoverySeq with
    ⟨hR1, ht0, _, ht_strict, ht_le, hmin, htrig⟩
  refine (thm4C_3_hard_budget_multiplicative_headroom hw hτ0 hτ1 hε hη hV_mono
    hR1 ht0 ht_strict ht_le hmin ?_ fun k hk ↦ (htrig k hk).2.2.2).2
  intro k hk
  rcases htrig k hk with ⟨h1, _, hfeas, _⟩
  have hmin_eq : paramCost w τ (cache (nthSmallest
      (jointBudgetRefreshSteps w τ ε ℱ hℱ T V B_bud cache) (k + 1)))
      (V (nthSmallest (jointBudgetRefreshSteps w τ ε ℱ hℱ T V B_bud cache) (k + 1))) =
      minParamCost w τ ℱ hℱ
        (V (nthSmallest (jointBudgetRefreshSteps w τ ε ℱ hℱ T V B_bud cache) (k + 1))) :=
    ((isParamMinimizer_iff_eq_minParamCost w τ ℱ hℱ _ _).mp (hmin (k + 1) hk)).2
  rw [hmin_eq] at hfeas ⊢
  exact hheadroom _ (Finset.mem_Icc.mpr ⟨h1, ht_le (k + 1) hk⟩) hfeas

/-- Direct Theorem 4C(3)(ii) 3-term effective-gap bound on the full budget-schedule online
execution machine `IsFullOnlineJointBudgetLazyCache` across **all** `τ ∈ [0, 1]` and `ε > 0`
(including `r_0 = 0`, where `jointBudgetRecoveryCount = 1`). -/
theorem thm4C_3_full_online_budget_schedule_effective_gap {U : Type*} [DecidableEq U]
    {w : U → ℝ} (hw : ∀ u, 0 ≤ w u) {τ ε Δ_gap μ : ℝ}
    (hτ0 : 0 ≤ τ) (hτ1 : τ ≤ 1) (hε : 0 < ε) (hΔ : 0 < Δ_gap) (hμ : 0 < μ)
    {ℱ : Finset (Finset U)} {hℱ : ℱ.Nonempty} {T : ℕ}
    {V : ℕ → Finset U} {B_bud : ℕ → ℝ} {cache : ℕ → Finset U}
    (hV_mono : ∀ s₁ s₂, s₁ ≤ s₂ → s₂ ≤ T → V s₁ ⊆ V s₂)
    (hexec : IsFullOnlineJointBudgetLazyCache w τ ε ℱ hℱ T V B_bud cache)
    (hpos_floor : ∀ s ≤ T, ∀ B ∈ ℱ, 0 < setCost w (B \ V s) → μ ≤ setCost w (B \ V s))
    (hbud_gap : ∀ s ∈ Finset.Icc 1 T,
      minParamCost w τ ℱ hℱ (V s) ≤ B_bud s →
      B_bud s < paramCost w τ (cache (s - 1)) (V s) →
        Δ_gap ≤ paramCost w τ (cache (s - 1)) (V s) - minParamCost w τ ℱ hℱ (V s)) :
    let r₀ := setCost w (cache 0 \ V 0)
    let v₀ := setCost w (V 0)
    let underlineDelta :=
      min Δ_gap (min (max μ (ε * τ * (r₀ + v₀))) (ε * (τ * (r₀ + v₀) + (1 - τ) * μ)))
    jointBudgetRecoveryCount w τ ε ℱ hℱ T V B_bud cache ≤ 1 + ⌊r₀ / underlineDelta⌋₊ := by
  intro r₀ v₀ underlineDelta
  rcases hexec.extractJointRecoverySeq with
    ⟨hR1, ht0, _, ht_strict, ht_le, hmin, htrig⟩
  let S := jointBudgetRefreshSteps w τ ε ℱ hℱ T V B_bud cache
  let R := jointBudgetRecoveryCount w τ ε ℱ hℱ T V B_bud cache
  let t := nthSmallest S
  let A_rec := fun k ↦ cache (t k)
  have hjoint : ∀ k, k + 1 < R →
      (1 + ε) * paramCost w τ (A_rec (k + 1)) (V (t (k + 1))) <
        paramCost w τ (A_rec k) (V (t (k + 1))) ∨
      Δ_gap ≤ paramCost w τ (A_rec k) (V (t (k + 1))) -
        paramCost w τ (A_rec (k + 1)) (V (t (k + 1))) := by
    intro k hk
    rcases htrig k hk with ⟨h1, hprev, hfeas, hmin_lt⟩
    rcases min_lt_iff.mp hmin_lt with hrel | hbud
    · exact Or.inl hrel
    · apply Or.inr
      have hmin_eq : paramCost w τ (A_rec (k + 1)) (V (t (k + 1))) =
          minParamCost w τ ℱ hℱ (V (t (k + 1))) :=
        ((isParamMinimizer_iff_eq_minParamCost w τ ℱ hℱ _ _).mp (hmin (k + 1) hk)).2
      rw [hmin_eq] at hfeas ⊢
      dsimp [A_rec, t, S] at hprev hbud ⊢
      rw [← hprev] at hbud ⊢
      exact hbud_gap (t (k + 1)) (Finset.mem_Icc.mpr ⟨h1, ht_le (k + 1) hk⟩) hfeas hbud
  by_cases hr0_zero : r₀ = 0
  · by_cases hR1_le : R ≤ 1
    · omega
    · exfalso
      rcases htrig 0 (by omega) with ⟨_, _, hfeas1, hlt1⟩
      have hV01 : V 0 ⊆ V (t 1) := hV_mono 0 (t 1) (Nat.zero_le _) (ht_le 1 (by omega))
      have hsdiff0 : setCost w (cache 0 \ V (t 1)) ≤ r₀ :=
        setCost_mono hw (Finset.sdiff_subset_sdiff Finset.Subset.rfl hV01)
      have hc0 : setCost w (cache 0 \ V (t 1)) = 0 :=
        le_antisymm (by linarith) (setCost_nonneg hw _)
      have hcache_le_m1 :
          paramCost w τ (A_rec 0) (V (t 1)) ≤ paramCost w τ (A_rec 1) (V (t 1)) := by
        dsimp [A_rec, t, S]
        rw [ht0]
        unfold paramCost
        rw [hc0]
        have hnn := setCost_nonneg hw (A_rec 1 \ V (t 1))
        dsimp [A_rec, t, S] at hnn
        linarith
      have hm1_nn : 0 ≤ paramCost w τ (A_rec 1) (V (t 1)) :=
        add_nonneg (setCost_nonneg hw _) (mul_nonneg hτ0 (setCost_nonneg hw _))
      have hm1_le_min :
          paramCost w τ (A_rec 1) (V (t 1)) ≤
            min ((1 + ε) * paramCost w τ (A_rec 1) (V (t 1))) (B_bud (t 1)) :=
        le_min (by nlinarith) hfeas1
      linarith
  · have hr0_pos : 0 < r₀ := lt_of_le_of_ne (setCost_nonneg hw _) (Ne.symm hr0_zero)
    have heff := thm4C_3_unified_effective_gap_bound hw hτ0 hτ1 hε hΔ hμ hV_mono
      hR1 ht_strict ht_le hmin
      (fun k hk hpos ↦ hpos_floor _ (ht_le k hk) _ (hmin k hk).1 hpos) hjoint
    dsimp only [A_rec, t, S] at heff
    rw [ht0] at heff
    have hcond : 0 < τ * (r₀ + v₀) ∨ τ < 1 := by
      by_cases hlt : τ < 1
      · exact Or.inr hlt
      · have hτ_eq : τ = 1 := by linarith
        have hv0_nn : 0 ≤ v₀ := setCost_nonneg hw _
        exact Or.inl (by rw [hτ_eq]; linarith)
    exact heff.2.2 (heff.2.1 hcond)

/-- Theorem 4C(3)(ii), Additive Budget Headroom Derivation (`B_t ≥ m_t + Δ_B`, `Δ_B > 0`):
automatically derives `Δ_gap = Δ_B` on every budget-triggered step and establishes the 3-term
effective-gap bound `jointBudgetRecoveryCount ≤ 1 + ⌊r_0 / underlineDelta(Δ_B)⌋₊`. -/
theorem thm4C_3_additive_headroom_derives_delta_gap {U : Type*} [DecidableEq U]
    {w : U → ℝ} (hw : ∀ u, 0 ≤ w u) {τ ε Δ_B μ : ℝ}
    (hτ0 : 0 ≤ τ) (hτ1 : τ ≤ 1) (hε : 0 < ε) (hΔB : 0 < Δ_B) (hμ : 0 < μ)
    {ℱ : Finset (Finset U)} {hℱ : ℱ.Nonempty} {T : ℕ}
    {V : ℕ → Finset U} {B_bud : ℕ → ℝ} {cache : ℕ → Finset U}
    (hV_mono : ∀ s₁ s₂, s₁ ≤ s₂ → s₂ ≤ T → V s₁ ⊆ V s₂)
    (hexec : IsFullOnlineJointBudgetLazyCache w τ ε ℱ hℱ T V B_bud cache)
    (hpos_floor : ∀ s ≤ T, ∀ B ∈ ℱ, 0 < setCost w (B \ V s) → μ ≤ setCost w (B \ V s))
    (hadd_headroom : ∀ s ∈ Finset.Icc 1 T,
      minParamCost w τ ℱ hℱ (V s) ≤ B_bud s →
        minParamCost w τ ℱ hℱ (V s) + Δ_B ≤ B_bud s) :
    let r₀ := setCost w (cache 0 \ V 0)
    let v₀ := setCost w (V 0)
    let underlineDelta :=
      min Δ_B (min (max μ (ε * τ * (r₀ + v₀))) (ε * (τ * (r₀ + v₀) + (1 - τ) * μ)))
    (∀ s ∈ Finset.Icc 1 T,
      minParamCost w τ ℱ hℱ (V s) ≤ B_bud s →
      B_bud s < paramCost w τ (cache (s - 1)) (V s) →
        Δ_B ≤ paramCost w τ (cache (s - 1)) (V s) - minParamCost w τ ℱ hℱ (V s)) ∧
    jointBudgetRecoveryCount w τ ε ℱ hℱ T V B_bud cache ≤ 1 + ⌊r₀ / underlineDelta⌋₊ := by
  intro r₀ v₀ underlineDelta
  have hgap : ∀ s ∈ Finset.Icc 1 T,
      minParamCost w τ ℱ hℱ (V s) ≤ B_bud s →
      B_bud s < paramCost w τ (cache (s - 1)) (V s) →
        Δ_B ≤ paramCost w τ (cache (s - 1)) (V s) - minParamCost w τ ℱ hℱ (V s) := by
    intro s hs hfeas hgt
    have hadd := hadd_headroom s hs hfeas
    linarith
  exact ⟨hgap,
    thm4C_3_full_online_budget_schedule_effective_gap hw hτ0 hτ1 hε hΔB hμ hV_mono hexec
      hpos_floor hgap⟩

/-- Theorem 4C(3)(ii), Nonnegative Integer Weights & Integer Budgets Derivation (`Δ_gap = 1`,
`μ = 1`): even at zero budget headroom (`B_t = m_t`) and across **all** real/fractional
`τ ∈ [0, 1]`, cancelling the common `τ c(V_t)` term in `m_t ≤ B_t < C_τ(cache, V_t)` forces strict
integer residual decrease `c(A_t \ V_t) < c(cache \ V_t)`, hence `C_τ(cache, V_t) - m_t ≥ 1`
(`Δ_gap = 1`) and `μ = 1`. -/
theorem thm4C_3_integer_weights_derive_unit_delta_gap {U : Type*} [DecidableEq U]
    (w_nat : U → ℕ) (B_nat : ℕ → ℕ) {τ ε : ℝ}
    (hτ0 : 0 ≤ τ) (hτ1 : τ ≤ 1) (hε : 0 < ε)
    {ℱ : Finset (Finset U)} {hℱ : ℱ.Nonempty} {T : ℕ}
    {V : ℕ → Finset U} {cache : ℕ → Finset U}
    (hV_mono : ∀ s₁ s₂, s₁ ≤ s₂ → s₂ ≤ T → V s₁ ⊆ V s₂)
    (hexec : IsFullOnlineJointBudgetLazyCache (fun u ↦ (w_nat u : ℝ)) τ ε ℱ hℱ T V
      (fun s ↦ (B_nat s : ℝ)) cache) :
    let w : U → ℝ := fun u ↦ (w_nat u : ℝ)
    let B_bud : ℕ → ℝ := fun s ↦ (B_nat s : ℝ)
    let r₀ := setCost w (cache 0 \ V 0)
    let v₀ := setCost w (V 0)
    let underlineDelta :=
      min 1 (min (max 1 (ε * τ * (r₀ + v₀))) (ε * (τ * (r₀ + v₀) + (1 - τ) * 1)))
    (∀ S : Finset U, 0 < setCost w S → 1 ≤ setCost w S) ∧
    (∀ s ∈ Finset.Icc 1 T,
      cache (s - 1) ∈ ℱ →
      minParamCost w τ ℱ hℱ (V s) ≤ B_bud s →
      B_bud s < paramCost w τ (cache (s - 1)) (V s) →
        1 ≤ paramCost w τ (cache (s - 1)) (V s) - minParamCost w τ ℱ hℱ (V s)) ∧
    jointBudgetRecoveryCount w τ ε ℱ hℱ T V B_bud cache ≤ 1 + ⌊r₀ / underlineDelta⌋₊ := by
  intro w B_bud r₀ v₀ underlineDelta
  have hw_nn : ∀ u, 0 ≤ w u := fun u ↦ Nat.cast_nonneg (w_nat u)
  have hset_cast : ∀ S : Finset U, setCost w S = ((∑ u ∈ S, w_nat u : ℕ) : ℝ) := by
    intro S
    unfold setCost
    dsimp [w]
    rw [Nat.cast_sum]
  have hunit_floor : ∀ S : Finset U, 0 < setCost w S → 1 ≤ setCost w S := by
    intro S hpos
    rw [hset_cast S] at hpos ⊢
    have hpos_nat : 0 < ∑ u ∈ S, w_nat u := by exact_mod_cast hpos
    exact_mod_cast (show 1 ≤ ∑ u ∈ S, w_nat u by omega)
  have hmem_all := (thm4C_3_joint_budget_feasible_step_guarantee hw_nn hτ0 hε.le hexec).1
  have hgap : ∀ s ∈ Finset.Icc 1 T,
      minParamCost w τ ℱ hℱ (V s) ≤ B_bud s →
      B_bud s < paramCost w τ (cache (s - 1)) (V s) →
        1 ≤ paramCost w τ (cache (s - 1)) (V s) - minParamCost w τ ℱ hℱ (V s) := by
    intro s _ hfeas hgt
    rcases Finset.exists_mem_eq_inf' hℱ (fun B ↦ paramCost w τ B (V s)) with
      ⟨A_star, _, hmin_eq⟩
    have hm_eq : minParamCost w τ ℱ hℱ (V s) = paramCost w τ A_star (V s) := hmin_eq
    have hstrict_cost : paramCost w τ A_star (V s) < paramCost w τ (cache (s - 1)) (V s) := by
      rw [← hm_eq]
      exact lt_of_le_of_lt hfeas hgt
    have hdiff_eq : paramCost w τ (cache (s - 1)) (V s) - minParamCost w τ ℱ hℱ (V s) =
        setCost w (cache (s - 1) \ V s) - setCost w (A_star \ V s) := by
      rw [hm_eq]
      unfold paramCost
      ring
    have hres_lt : setCost w (A_star \ V s) < setCost w (cache (s - 1) \ V s) := by
      unfold paramCost at hstrict_cost
      linarith
    rw [hset_cast (A_star \ V s), hset_cast (cache (s - 1) \ V s)] at hres_lt
    have hlt_nat :
        ∑ u ∈ A_star \ V s, w_nat u < ∑ u ∈ cache (s - 1) \ V s, w_nat u := by
      exact_mod_cast hres_lt
    have h1_nat :
        (∑ u ∈ A_star \ V s, w_nat u) + 1 ≤ ∑ u ∈ cache (s - 1) \ V s, w_nat u := by
      omega
    have h1_real :
        ((∑ u ∈ A_star \ V s, w_nat u : ℕ) : ℝ) + 1 ≤
          ((∑ u ∈ cache (s - 1) \ V s, w_nat u : ℕ) : ℝ) := by
      exact_mod_cast h1_nat
    rw [hdiff_eq, hset_cast (cache (s - 1) \ V s), hset_cast (A_star \ V s)]
    linarith
  refine ⟨hunit_floor, fun s hs _ hfeas hgt ↦ hgap s hs hfeas hgt, ?_⟩
  exact thm4C_3_full_online_budget_schedule_effective_gap hw_nn hτ0 hτ1 hε zero_lt_one
    zero_lt_one hV_mono hexec (fun _ _ _ _ hpos ↦ hunit_floor _ hpos) hgap

/-- Finite Counterexample Demonstrating Necessity of the Full 3-Term Effective Gap `underlineDelta`
Even When `ε (1 - τ) ≤ 1`:
On `U = {a, b, c}` (`Fin 3`) with `τ = 1/2`, `ε = 1` (`ε (1 - τ) = 1/2 ≤ 1`), `ℱ = {{a}, {b}}`,
`w(a) = 1, w(b) = 5/4, w(c) = 1/2`, `V_0 = {c} ⊆ V_1 = {b, c}`, `B_t ≡ 10`, and `Δ_gap = 2`:
- Exact minimum positive residual across the trajectory is `μ = 1`, with `r_0 = 1, v_0 = 1/2`;
- Full online joint-budget execution triggers at `t = 1` (`C_{1/2}({a}, V_1) = 15/8 > 14/8 = 2 m_1`)
  for **`jointBudgetRecoveryCount = 2`** actual online recoveries;
- The 3-term effective gap evaluates to `Δ_eff = 1`, giving `1 + ⌊r_0 / Δ_eff⌋₊ = 2`;
- Dropping `max μ (ε τ (r_0 + v_0))` yields `5/4` and falsely predicts `1 + ⌊4/5⌋₊ = 1 < 2`! -/
theorem thm4C_3_three_term_effective_gap_necessity_witness :
    let τ : ℝ := 1 / 2
    let ε : ℝ := 1
    let Δ_gap : ℝ := 2
    let μ : ℝ := 1
    let w : Fin 3 → ℝ := fun i ↦ if i.val = 0 then 1 else if i.val = 1 then 5 / 4 else 1 / 2
    let ℱ : Finset (Finset (Fin 3)) := {{0}, {1}}
    let hℱ : ℱ.Nonempty := ⟨{0}, Finset.mem_insert_self {0} {{1}}⟩
    let V : ℕ → Finset (Fin 3) := fun t ↦ if t = 0 then {2} else {1, 2}
    let B_bud : ℕ → ℝ := fun _ ↦ 10
    let cache : ℕ → Finset (Fin 3) := fun t ↦ if t = 0 then {0} else {1}
    let r₀ := setCost w (cache 0 \ V 0)
    let v₀ := setCost w (V 0)
    let Δ_eff :=
      min Δ_gap (min (max μ (ε * τ * (r₀ + v₀))) (ε * (τ * (r₀ + v₀) + (1 - τ) * μ)))
    let Δ_two := min Δ_gap (ε * (τ * (r₀ + v₀) + (1 - τ) * μ))
    ε * (1 - τ) ≤ 1 ∧
    (∀ u, 0 < w u) ∧
    (∀ s₁ s₂, s₁ ≤ s₂ → s₂ ≤ 1 → V s₁ ⊆ V s₂) ∧
    (∀ s ≤ 1, ∀ B ∈ ℱ, 0 < setCost w (B \ V s) → μ ≤ setCost w (B \ V s)) ∧
    (∀ s ∈ Finset.Icc 1 1,
      minParamCost w τ ℱ hℱ (V s) ≤ B_bud s →
      B_bud s < paramCost w τ (cache (s - 1)) (V s) →
        Δ_gap ≤ paramCost w τ (cache (s - 1)) (V s) - minParamCost w τ ℱ hℱ (V s)) ∧
    IsFullOnlineJointBudgetLazyCache w τ ε ℱ hℱ 1 V B_bud cache ∧
    jointBudgetRecoveryCount w τ ε ℱ hℱ 1 V B_bud cache = 2 ∧
    Δ_eff = 1 ∧
    1 + ⌊r₀ / Δ_eff⌋₊ = 2 ∧
    Δ_two = 5 / 4 ∧
    1 + ⌊r₀ / Δ_two⌋₊ = 1 := by
  intro τ ε Δ_gap μ w ℱ hℱ V B_bud cache r₀ v₀ Δ_eff Δ_two
  have hw_pos : ∀ u : Fin 3, 0 < w u := by
    intro u; fin_cases u <;> dsimp [w] <;> norm_num
  have hV_mono : ∀ s₁ s₂, s₁ ≤ s₂ → s₂ ≤ 1 → V s₁ ⊆ V s₂ := by
    intro s₁ s₂ h12 h2
    have hcases : (s₁ = 0 ∧ s₂ = 0) ∨ (s₁ = 0 ∧ s₂ = 1) ∨ (s₁ = 1 ∧ s₂ = 1) := by omega
    rcases hcases with ⟨rfl, rfl⟩ | ⟨rfl, rfl⟩ | ⟨rfl, rfl⟩
    · exact Finset.Subset.rfl
    · decide
    · exact Finset.Subset.rfl
  have hc_a0 : setCost w (({0} : Finset (Fin 3)) \ V 0) = 1 := by
    have hd : ({0} : Finset (Fin 3)) \ V 0 = {0} := by decide
    rw [hd]; simp [setCost, w]
  have hc_b0 : setCost w (({1} : Finset (Fin 3)) \ V 0) = 5 / 4 := by
    have hd : ({1} : Finset (Fin 3)) \ V 0 = {1} := by decide
    rw [hd]; simp [setCost, w]
  have hc_a1 : setCost w (({0} : Finset (Fin 3)) \ V 1) = 1 := by
    have hd : ({0} : Finset (Fin 3)) \ V 1 = {0} := by decide
    rw [hd]; simp [setCost, w]
  have hc_b1 : setCost w (({1} : Finset (Fin 3)) \ V 1) = 0 := by
    have hd : ({1} : Finset (Fin 3)) \ V 1 = ∅ := by decide
    rw [hd]; simp [setCost]
  have hv0_eq : v₀ = 1 / 2 := by
    dsimp [v₀, V]
    simp [setCost, w]
  have hv1_eq : setCost w (V 1) = 7 / 4 := by
    have hV1 : V 1 = insert (1 : Fin 3) {2} := by decide
    rw [hV1]
    unfold setCost
    rw [Finset.sum_insert (by decide), Finset.sum_singleton]
    dsimp [w]; norm_num
  have hr0_eq : r₀ = 1 := hc_a0
  have hp_a1 : paramCost w τ {0} (V 1) = 15 / 8 := by
    unfold paramCost
    rw [hc_a1, hv1_eq]; dsimp [τ]; norm_num
  have hp_b1 : paramCost w τ {1} (V 1) = 7 / 8 := by
    unfold paramCost
    rw [hc_b1, hv1_eq]; dsimp [τ]; norm_num
  have hmin0 : IsParamMinimizer w τ ℱ (V 0) {0} := by
    rw [(eq4_6_instantaneous_minimizer_invariance w τ ℱ (V 0) {0}).2.1]
    refine ⟨by simp [ℱ], fun B hB ↦ ?_⟩
    simp only [ℱ, Finset.mem_insert, Finset.mem_singleton] at hB
    rcases hB with rfl | rfl
    · exact le_rfl
    · rw [hc_a0, hc_b0]; norm_num
  have hmin1 : IsParamMinimizer w τ ℱ (V 1) {1} := by
    rw [(eq4_6_instantaneous_minimizer_invariance w τ ℱ (V 1) {1}).2.1]
    refine ⟨by simp [ℱ], fun B hB ↦ ?_⟩
    simp only [ℱ, Finset.mem_insert, Finset.mem_singleton] at hB
    rcases hB with rfl | rfl
    · rw [hc_b1, hc_a1]; norm_num
    · exact le_rfl
  have hm1_eq : minParamCost w τ ℱ hℱ (V 1) = 7 / 8 := by
    have hEq := ((isParamMinimizer_iff_eq_minParamCost w τ ℱ hℱ (V 1) {1}).mp hmin1).2
    linarith
  have hfloor : ∀ s ≤ 1, ∀ B ∈ ℱ, 0 < setCost w (B \ V s) → μ ≤ setCost w (B \ V s) := by
    intro s hs B hB hpos
    have hs_cases : s = 0 ∨ s = 1 := by omega
    simp only [ℱ, Finset.mem_insert, Finset.mem_singleton] at hB
    rcases hs_cases with rfl | rfl <;> rcases hB with rfl | rfl
    · rw [hc_a0]
    · rw [hc_b0]; dsimp [μ]; norm_num
    · rw [hc_a1]
    · rw [hc_b1] at hpos; linarith
  have hbud_vac : ∀ s ∈ Finset.Icc 1 1,
      minParamCost w τ ℱ hℱ (V s) ≤ B_bud s →
      B_bud s < paramCost w τ (cache (s - 1)) (V s) →
        Δ_gap ≤ paramCost w τ (cache (s - 1)) (V s) - minParamCost w τ ℱ hℱ (V s) := by
    intro s hs _ hgt
    have hs1 : s = 1 := by rw [Finset.mem_Icc] at hs; omega
    subst hs1
    dsimp [B_bud, cache] at hgt
    rw [hp_a1] at hgt
    norm_num at hgt
  have hexec : IsFullOnlineJointBudgetLazyCache w τ ε ℱ hℱ 1 V B_bud cache := {
    init_min := hmin0
    skip_infeasible := fun t ht hinf ↦ by
      have ht0 : t = 0 := by omega
      subst ht0
      rw [hm1_eq] at hinf
      dsimp [B_bud] at hinf
      norm_num at hinf
    lazy_keep_feasible := fun t ht _ hle ↦ by
      have ht0 : t = 0 := by omega
      subst ht0
      dsimp [cache, B_bud, ε] at hle
      rw [hp_a1, hm1_eq] at hle
      have hmin_val : min ((1 + (1 : ℝ)) * (7 / 8)) 10 = 7 / 4 := by
        rw [min_eq_left] <;> norm_num
      rw [hmin_val] at hle
      norm_num at hle
    exact_refresh_feasible := fun t ht _ _ ↦ by
      have ht0 : t = 0 := by omega
      subst ht0
      simpa [cache] using hmin1
  }
  have hcount : jointBudgetRecoveryCount w τ ε ℱ hℱ 1 V B_bud cache = 2 := by
    have hsteps : jointBudgetRefreshSteps w τ ε ℱ hℱ 1 V B_bud cache = {0, 1} := by
      ext s
      rw [mem_jointBudgetRefreshSteps_iff]
      simp only [Finset.mem_insert, Finset.mem_singleton]
      constructor
      · rintro (rfl | ⟨h1, h2, _, _⟩)
        · exact Or.inl rfl
        · exact Or.inr (by omega)
      · rintro (rfl | rfl)
        · exact Or.inl rfl
        · refine Or.inr ⟨le_rfl, le_rfl, ?_, ?_⟩
          · rw [hm1_eq]; dsimp [B_bud]; norm_num
          · dsimp [cache, B_bud, ε]
            rw [hm1_eq, hp_a1]
            exact min_lt_iff.mpr (Or.inl (by norm_num))
    unfold jointBudgetRecoveryCount
    rw [hsteps]
    decide
  have hΔ_eff : Δ_eff = 1 := by
    dsimp [Δ_eff, Δ_gap, μ, ε, τ]
    rw [hr0_eq, hv0_eq]
    have hmax : max (1 : ℝ) (1 * (1 / 2) * (1 + 1 / 2)) = 1 := by
      rw [max_eq_left]
      norm_num
    rw [hmax]
    have hmin_in : min (1 : ℝ) (1 * (1 / 2 * (1 + 1 / 2) + (1 - 1 / 2) * 1)) = 1 := by
      rw [min_eq_left]
      norm_num
    rw [hmin_in, min_eq_right]
    norm_num
  have hfl_eff : 1 + ⌊r₀ / Δ_eff⌋₊ = 2 := by
    rw [hr0_eq, hΔ_eff, div_one]
    have h1 : ⌊(1 : ℝ)⌋₊ = 1 := by exact_mod_cast Nat.floor_natCast (1 : ℕ)
    rw [h1]
  have hΔ_two : Δ_two = 5 / 4 := by
    dsimp [Δ_two, Δ_gap, μ, ε, τ]
    rw [hr0_eq, hv0_eq]
    rw [min_eq_right] <;> norm_num
  have hfl_two : 1 + ⌊r₀ / Δ_two⌋₊ = 1 := by
    rw [hr0_eq, hΔ_two]
    have hlt1 : (1 : ℝ) / (5 / 4) < 1 := by norm_num
    rw [Nat.floor_eq_zero.mpr hlt1]
  exact ⟨by dsimp [ε, τ]; norm_num, hw_pos, hV_mono, hfloor, hbud_vac, hexec, hcount,
    hΔ_eff, hfl_eff, hΔ_two, hfl_two⟩

end Theorem4CPart3

/-! ## Theorem 4C(4): Static `UR / OE` Certificate Lifetime under Zero-Preserving Weight Drift -/

section Theorem4CPart4

/-- Parameterized `α`-`UR` (uniform representative) subfamily `ℛ ⊆ ℱ` across context family `𝒱`:
for every `B ∈ ℱ`, a single representative `A ∈ ℛ` satisfies `C_τ(A, V) ≤ α C_τ(B, V)` for all `V ∈ 𝒱`. -/
def IsParamUR {U : Type*} [DecidableEq U] (w : U → ℝ) (τ : ℝ)
    (𝒱 : Set (Finset U)) (ℱ ℛ : Finset (Finset U)) (α : ℝ) : Prop :=
  ℛ ⊆ ℱ ∧ ∀ B ∈ ℱ, ∃ A ∈ ℛ, ∀ V ∈ 𝒱, paramCost w τ A V ≤ α * paramCost w τ B V

/-- Parameterized `α`-`OE` (ex-post optimal envelope) subfamily `ℛ ⊆ ℱ` across context family `𝒱`:
for every context `V ∈ 𝒱` and `B ∈ ℱ`, some `A ∈ ℛ` (allowed to depend on `V`) satisfies
`C_τ(A, V) ≤ α C_τ(B, V)` (equivalently `min_{A ∈ ℛ} C_τ(A, V) ≤ α min_{B ∈ ℱ} C_τ(B, V)`). -/
def IsParamOE {U : Type*} [DecidableEq U] (w : U → ℝ) (τ : ℝ)
    (𝒱 : Set (Finset U)) (ℱ ℛ : Finset (Finset U)) (α : ℝ) : Prop :=
  ℛ ⊆ ℱ ∧ ∀ V ∈ 𝒱, ∀ B ∈ ℱ, ∃ A ∈ ℛ, paramCost w τ A V ≤ α * paramCost w τ B V

theorem IsParamUR.isParamOE {U : Type*} [DecidableEq U]
    {w : U → ℝ} {τ α : ℝ} {𝒱 : Set (Finset U)} {ℱ ℛ : Finset (Finset U)}
    (h : IsParamUR w τ 𝒱 ℱ ℛ α) :
    IsParamOE w τ 𝒱 ℱ ℛ α := by
  refine ⟨h.1, fun V hV B hB ↦ ?_⟩
  rcases h.2 B hB with ⟨A, hA, hdom⟩
  exact ⟨A, hA, hdom V hV⟩

/-- Exact equivalence between `IsParamOE` and the ex-post minimum-cost envelope inequality
`min_{A ∈ ℛ} C_τ(A, V) ≤ α min_{B ∈ ℱ} C_τ(B, V)` on nonempty finite families (`α ≥ 0`). -/
theorem isParamOE_iff_min_envelope {U : Type*} [DecidableEq U]
    {w : U → ℝ} {τ α : ℝ} (hα : 0 ≤ α) {𝒱 : Set (Finset U)}
    {ℱ ℛ : Finset (Finset U)} (hℱ : ℱ.Nonempty) (hℛ : ℛ.Nonempty) :
    IsParamOE w τ 𝒱 ℱ ℛ α ↔
      (ℛ ⊆ ℱ ∧ ∀ V ∈ 𝒱,
        ℛ.inf' hℛ (fun A ↦ paramCost w τ A V) ≤ α * ℱ.inf' hℱ (fun B ↦ paramCost w τ B V)) := by
  constructor
  · intro h
    refine ⟨h.1, fun V hV ↦ ?_⟩
    rcases Finset.exists_mem_eq_inf' hℱ (fun B ↦ paramCost w τ B V) with ⟨B_star, hB_star, hminB⟩
    rcases h.2 V hV B_star hB_star with ⟨A, hA, hle⟩
    rw [← hminB] at hle
    exact le_trans (Finset.inf'_le (fun A' ↦ paramCost w τ A' V) hA) hle
  · intro h
    refine ⟨h.1, fun V hV B hB ↦ ?_⟩
    rcases Finset.exists_mem_eq_inf' hℛ (fun A ↦ paramCost w τ A V) with ⟨A_star, hA_star, hminA⟩
    refine ⟨A_star, hA_star, ?_⟩
    rw [← hminA]
    exact le_trans (h.2 V hV)
      (mul_le_mul_of_nonneg_left (Finset.inf'_le (fun B' ↦ paramCost w τ B' V) hB) hα)

/-- Zero-preserving component weight drift `w → w'` with positive sandwich bounds
`0 < lamMin ≤ lamMax` (Vol. I Theorem 4C(4)). -/
structure ZeroPreservingWeightDrift {U : Type*} (w w' : U → ℝ) (lamMin lamMax : ℝ) : Prop where
  nonneg_w : ∀ u, 0 ≤ w u
  pos_min : 0 < lamMin
  min_le_max : lamMin ≤ lamMax
  zero_iff : ∀ u, w u = 0 ↔ w' u = 0
  drift_pos : ∀ u, 0 < w u → lamMin * w u ≤ w' u ∧ w' u ≤ lamMax * w u

/-- Projective weight drift span `Δ = log(λ_+ / λ_-) ≥ 0` (Vol. I Theorem 4C(4)). -/
noncomputable def weightDriftSpan (lamMin lamMax : ℝ) : ℝ :=
  Real.log (lamMax / lamMin)

theorem ZeroPreservingWeightDrift.of_pointwise {U : Type*} {w w' : U → ℝ} {lamMin lamMax : ℝ}
    (hw : ∀ u, 0 ≤ w u) (hpos : 0 < lamMin) (hle : lamMin ≤ lamMax)
    (hpoint : ∀ u, lamMin * w u ≤ w' u ∧ w' u ≤ lamMax * w u) :
    ZeroPreservingWeightDrift w w' lamMin lamMax where
  nonneg_w := hw
  pos_min := hpos
  min_le_max := hle
  zero_iff := fun u ↦ by
    rcases hpoint u with ⟨h1, h2⟩
    constructor
    · intro h0; rw [h0, mul_zero] at h1 h2; linarith
    · intro h0; rw [h0] at h1
      have hnn := hw u
      nlinarith
  drift_pos := fun u _ ↦ hpoint u

theorem ZeroPreservingWeightDrift.pointwise_bounds {U : Type*} {w w' : U → ℝ} {lamMin lamMax : ℝ}
    (h : ZeroPreservingWeightDrift w w' lamMin lamMax) (u : U) :
    lamMin * w u ≤ w' u ∧ w' u ≤ lamMax * w u ∧ 0 ≤ w' u := by
  by_cases h0 : w u = 0
  · have hw'0 : w' u = 0 := (h.zero_iff u).mp h0
    rw [h0, hw'0, mul_zero, mul_zero]
    exact ⟨le_rfl, le_rfl, le_rfl⟩
  · have hpos : 0 < w u := lt_of_le_of_ne (h.nonneg_w u) (Ne.symm h0)
    rcases h.drift_pos u hpos with ⟨h1, h2⟩
    exact ⟨h1, h2, le_trans (mul_nonneg h.pos_min.le hpos.le) h1⟩

theorem ZeroPreservingWeightDrift.paramCost_sandwich {U : Type*} [DecidableEq U]
    {w w' : U → ℝ} {lamMin lamMax τ : ℝ}
    (h : ZeroPreservingWeightDrift w w' lamMin lamMax) (hτ0 : 0 ≤ τ)
    (A V : Finset U) :
    lamMin * paramCost w τ A V ≤ paramCost w' τ A V ∧
    paramCost w' τ A V ≤ lamMax * paramCost w τ A V := by
  have hset : ∀ S : Finset U,
      lamMin * setCost w S ≤ setCost w' S ∧ setCost w' S ≤ lamMax * setCost w S := by
    intro S
    unfold setCost
    rw [Finset.mul_sum, Finset.mul_sum]
    exact ⟨Finset.sum_le_sum fun u _ ↦ (h.pointwise_bounds u).1,
      Finset.sum_le_sum fun u _ ↦ (h.pointwise_bounds u).2.1⟩
  rcases hset (A \ V) with ⟨hAV1, hAV2⟩
  rcases hset V with ⟨hV1, hV2⟩
  unfold paramCost
  refine ⟨?_, ?_⟩
  · have hm := mul_le_mul_of_nonneg_left hV1 hτ0
    linarith
  · have hm := mul_le_mul_of_nonneg_left hV2 hτ0
    linarith

theorem weightDriftSpan_nonneg {lamMin lamMax : ℝ} (hpos : 0 < lamMin) (hle : lamMin ≤ lamMax) :
    0 ≤ weightDriftSpan lamMin lamMax :=
  Real.log_nonneg ((one_le_div hpos).mpr hle)

theorem exp_weightDriftSpan {lamMin lamMax : ℝ} (hpos : 0 < lamMin) (hle : lamMin ≤ lamMax) :
    Real.exp (weightDriftSpan lamMin lamMax) = lamMax / lamMin :=
  Real.exp_log (div_pos (lt_of_lt_of_le hpos hle) hpos)

/-- Theorem 4C(4a) (Vol. I §2.3 & Vol. III §D.8):
Under zero-preserving weight drift `w → w'` (`Δ = log(λ_+ / λ_-)`), any `α`-`UR` (resp. `α`-`OE`)
subfamily `ℛ ⊆ ℱ` under `(w, τ)` is automatically `(α e^Δ)`-`UR` (resp. `(α e^Δ)`-`OE`)
under `(w', τ)` without re-extraction. -/
theorem thm4C_4_weight_drift_preserves_ur_oe {U : Type*} [DecidableEq U]
    {w w' : U → ℝ} {lamMin lamMax τ α : ℝ}
    (hdrift : ZeroPreservingWeightDrift w w' lamMin lamMax)
    (hτ0 : 0 ≤ τ) (hα : 0 ≤ α)
    (𝒱 : Set (Finset U)) (ℱ ℛ : Finset (Finset U)) :
    let Δ := weightDriftSpan lamMin lamMax
    (IsParamUR w τ 𝒱 ℱ ℛ α → IsParamUR w' τ 𝒱 ℱ ℛ (α * Real.exp Δ)) ∧
    (IsParamOE w τ 𝒱 ℱ ℛ α → IsParamOE w' τ 𝒱 ℱ ℛ (α * Real.exp Δ)) := by
  intro Δ
  have hexp : Real.exp Δ = lamMax / lamMin := exp_weightDriftSpan hdrift.pos_min hdrift.min_le_max
  have hlamMax_pos : 0 < lamMax := lt_of_lt_of_le hdrift.pos_min hdrift.min_le_max
  have hdom_lift : ∀ A B V : Finset U,
      paramCost w τ A V ≤ α * paramCost w τ B V →
      paramCost w' τ A V ≤ (α * Real.exp Δ) * paramCost w' τ B V := by
    intro A B V hAB
    rcases hdrift.paramCost_sandwich hτ0 A V with ⟨_, hA_up⟩
    rcases hdrift.paramCost_sandwich hτ0 B V with ⟨hB_low, _⟩
    rw [hexp]
    have h1 : paramCost w' τ A V ≤ lamMax * (α * paramCost w τ B V) :=
      le_trans hA_up (mul_le_mul_of_nonneg_left hAB hlamMax_pos.le)
    have hrew : lamMax * (α * paramCost w τ B V) =
        (α * (lamMax / lamMin)) * (lamMin * paramCost w τ B V) := by
      field_simp [ne_of_gt hdrift.pos_min]
    have h2 : (α * (lamMax / lamMin)) * (lamMin * paramCost w τ B V) ≤
        (α * (lamMax / lamMin)) * paramCost w' τ B V :=
      mul_le_mul_of_nonneg_left hB_low (mul_nonneg hα (div_pos hlamMax_pos hdrift.pos_min).le)
    linarith
  refine ⟨fun hur ↦ ⟨hur.1, fun B hB ↦ ?_⟩, fun hoe ↦ ⟨hoe.1, fun V hV B hB ↦ ?_⟩⟩
  · rcases hur.2 B hB with ⟨A, hA, hdom⟩
    exact ⟨A, hA, fun V hV ↦ hdom_lift A B V (hdom V hV)⟩
  · rcases hoe.2 V hV B hB with ⟨A, hA, hdom⟩
    exact ⟨A, hA, hdom_lift A B V hdom⟩

/-- Theorem 4C(4), Exact 2-Singleton Tightness (Vol. III §D.8(4)):
On `ℱ = {{0}, {1}}`, `ℛ = {{1}}`, `𝒱 = {∅}`, `w = (1, α)` and `w' = (λ_-, λ_+ α)`, `ℛ` is
`α`-`UR` (and `α`-`OE`) under `(w, τ)`, `w → w'` satisfies `ZeroPreservingWeightDrift`, and the
exact drifted ratio is `α e^Δ` (so no factor `α' < α e^Δ` satisfies even `α'`-`OE` under `w'`). -/
theorem thm4C_4_weight_drift_two_singleton_tight {lamMin lamMax τ α : ℝ}
    (hpos : 0 < lamMin) (hle : lamMin ≤ lamMax) (hα : 1 ≤ α) :
    let w : Fin 2 → ℝ := fun i ↦ if i.val = 0 then 1 else α
    let w' : Fin 2 → ℝ := fun i ↦ if i.val = 0 then lamMin else lamMax * α
    let ℱ : Finset (Finset (Fin 2)) := {{0}, {1}}
    let ℛ : Finset (Finset (Fin 2)) := {{1}}
    let 𝒱 : Set (Finset (Fin 2)) := {∅}
    let Δ := weightDriftSpan lamMin lamMax
    ZeroPreservingWeightDrift w w' lamMin lamMax ∧
    IsParamUR w τ 𝒱 ℱ ℛ α ∧
    paramCost w' τ {1} ∅ / paramCost w' τ {0} ∅ = α * Real.exp Δ ∧
    (∀ α' : ℝ, IsParamOE w' τ 𝒱 ℱ ℛ α' → α * Real.exp Δ ≤ α') := by
  intro w w' ℱ ℛ 𝒱 Δ
  have _hα_pos : 0 < α := lt_of_lt_of_le zero_lt_one hα
  have hdrift : ZeroPreservingWeightDrift w w' lamMin lamMax := by
    refine ZeroPreservingWeightDrift.of_pointwise ?_ hpos hle ?_
    · intro u; fin_cases u <;> dsimp [w] <;> linarith
    · intro u; fin_cases u <;> dsimp [w, w']
      · exact ⟨by linarith, by linarith⟩
      · exact ⟨by nlinarith, by linarith⟩
  have hpw : ∀ (wt : Fin 2 → ℝ) (u : Fin 2), paramCost wt τ {u} ∅ = wt u := by
    intro wt u
    unfold paramCost
    simp [setCost]
  have hur : IsParamUR w τ 𝒱 ℱ ℛ α := by
    refine ⟨by intro x hx; simp only [ℛ, Finset.mem_singleton] at hx; subst hx; simp [ℱ], ?_⟩
    intro B hB
    refine ⟨{1}, by simp [ℛ], fun V hV ↦ ?_⟩
    rw [Set.mem_singleton_iff] at hV
    subst hV
    simp only [ℱ, Finset.mem_insert, Finset.mem_singleton] at hB
    rcases hB with rfl | rfl
    · rw [hpw w 1, hpw w 0]; dsimp [w]; linarith
    · rw [hpw w 1]; dsimp [w]; nlinarith
  have hexp : Real.exp Δ = lamMax / lamMin := exp_weightDriftSpan hpos hle
  have hratio : paramCost w' τ {1} ∅ / paramCost w' τ {0} ∅ = α * Real.exp Δ := by
    rw [hpw w' 1, hpw w' 0, hexp]
    dsimp [w']
    field_simp [ne_of_gt hpos]
  refine ⟨hdrift, hur, hratio, fun α' hoe ↦ ?_⟩
  rcases hoe.2 ∅ (Set.mem_singleton ∅) {0} (by simp [ℱ]) with ⟨A, hA, hdom⟩
  simp only [ℛ, Finset.mem_singleton] at hA
  subst hA
  rw [hpw w' 1, hpw w' 0] at hdom
  dsimp [w'] at hdom
  rw [hexp]
  have hdiv : lamMax * α / lamMin ≤ α' := (div_le_iff₀ hpos).mpr (by linarith)
  have hrew : lamMax * α / lamMin = α * (lamMax / lamMin) := by ring
  linarith

/-- Theorem 4C(4), Positive Global Scale Invariance (`λ_- = λ_+ = γ > 0`):
`weightDriftSpan γ γ = 0` and both `α`-`UR` and `α`-`OE` are invariant under `w ↦ γ • w`. -/
theorem thm4C_4_positive_scale_invariance {U : Type*} [DecidableEq U]
    {w : U → ℝ} (hw : ∀ u, 0 ≤ w u) {γ τ α : ℝ} (hγ : 0 < γ) (hτ0 : 0 ≤ τ) (hα : 0 ≤ α)
    (𝒱 : Set (Finset U)) (ℱ ℛ : Finset (Finset U)) :
    weightDriftSpan γ γ = 0 ∧
    (IsParamUR (fun u ↦ γ * w u) τ 𝒱 ℱ ℛ α ↔ IsParamUR w τ 𝒱 ℱ ℛ α) ∧
    (IsParamOE (fun u ↦ γ * w u) τ 𝒱 ℱ ℛ α ↔ IsParamOE w τ 𝒱 ℱ ℛ α) := by
  have hspan0 : weightDriftSpan γ γ = 0 := by
    unfold weightDriftSpan
    rw [div_self (ne_of_gt hγ), Real.log_one]
  have hfwd : ZeroPreservingWeightDrift w (fun u ↦ γ * w u) γ γ :=
    ZeroPreservingWeightDrift.of_pointwise hw hγ le_rfl (fun _ ↦ ⟨le_rfl, le_rfl⟩)
  have hbwd : ZeroPreservingWeightDrift (fun u ↦ γ * w u) w (1 / γ) (1 / γ) :=
    ZeroPreservingWeightDrift.of_pointwise (fun u ↦ mul_nonneg hγ.le (hw u))
      (div_pos one_pos hγ) le_rfl fun u ↦ by
        have hcancel : (1 / γ) * (γ * w u) = w u := by
          field_simp [ne_of_gt hγ]
        rw [hcancel]
        exact ⟨le_rfl, le_rfl⟩
  have hspan_inv0 : weightDriftSpan (1 / γ) (1 / γ) = 0 := by
    unfold weightDriftSpan
    rw [div_self (ne_of_gt (div_pos one_pos hγ)), Real.log_one]
  have hf := thm4C_4_weight_drift_preserves_ur_oe hfwd hτ0 hα 𝒱 ℱ ℛ
  have hb := thm4C_4_weight_drift_preserves_ur_oe hbwd hτ0 hα 𝒱 ℱ ℛ
  dsimp only at hf hb
  rw [hspan0, Real.exp_zero, mul_one] at hf
  rw [hspan_inv0, Real.exp_zero, mul_one] at hb
  exact ⟨hspan0, ⟨hb.1, hf.1⟩, ⟨hb.2, hf.2⟩⟩

lemma isParamUR_mono_alpha {U : Type*} [DecidableEq U]
    {w : U → ℝ} (hw : ∀ u, 0 ≤ w u) {τ α₁ α₂ : ℝ} (hτ0 : 0 ≤ τ) (hα : α₁ ≤ α₂)
    {𝒱 : Set (Finset U)} {ℱ ℛ : Finset (Finset U)}
    (h : IsParamUR w τ 𝒱 ℱ ℛ α₁) :
    IsParamUR w τ 𝒱 ℱ ℛ α₂ := by
  refine ⟨h.1, fun B hB ↦ ?_⟩
  rcases h.2 B hB with ⟨A, hA, hdom⟩
  refine ⟨A, hA, fun V hV ↦ le_trans (hdom V hV) ?_⟩
  have hp_nn : 0 ≤ paramCost w τ B V :=
    add_nonneg (setCost_nonneg hw _) (mul_nonneg hτ0 (setCost_nonneg hw _))
  exact mul_le_mul_of_nonneg_right hα hp_nn

lemma isParamOE_mono_alpha {U : Type*} [DecidableEq U]
    {w : U → ℝ} (hw : ∀ u, 0 ≤ w u) {τ α₁ α₂ : ℝ} (hτ0 : 0 ≤ τ) (hα : α₁ ≤ α₂)
    {𝒱 : Set (Finset U)} {ℱ ℛ : Finset (Finset U)}
    (h : IsParamOE w τ 𝒱 ℱ ℛ α₁) :
    IsParamOE w τ 𝒱 ℱ ℛ α₂ := by
  refine ⟨h.1, fun V hV B hB ↦ ?_⟩
  rcases h.2 V hV B hB with ⟨A, hA, hdom⟩
  refine ⟨A, hA, le_trans hdom ?_⟩
  have hp_nn : 0 ≤ paramCost w τ B V :=
    add_nonneg (setCost_nonneg hw _) (mul_nonneg hτ0 (setCost_nonneg hw _))
  exact mul_le_mul_of_nonneg_right hα hp_nn

/-- Theorem 4C(4b), Multi-Step Maintenance-Free Lifetime (Vol. I §2.3 & Vol. III §D.8):
Along any `S`-step zero-preserving weight evolution `w^(0) → w^(1) → ... → w^(S)` with step
spans `Δ_s = log(λ_{+,s} / λ_{-,s})`, an initial `α_0`-`UR` (resp. `α_0`-`OE`) menu (`0 < α_0 ≤ α_max`)
remains `α_max`-`UR` (resp. `α_max`-`OE`) at **every** step `0 ≤ s ≤ S` whenever cumulative
projective drift satisfies `∑_{s=0}^{S-1} Δ_s ≤ log(α_max / α_0)`. -/
theorem thm4C_4_multistep_maintenance_free_lifetime {U : Type*} [DecidableEq U]
    {w_seq : ℕ → U → ℝ} {lamMin lamMax : ℕ → ℝ} {S : ℕ}
    (hw0 : ∀ u, 0 ≤ w_seq 0 u)
    (hsteps : ∀ s < S,
      ZeroPreservingWeightDrift (w_seq s) (w_seq (s + 1)) (lamMin s) (lamMax s))
    {τ α₀ α_max : ℝ} (hτ0 : 0 ≤ τ) (hα₀ : 0 < α₀) (hα_le : α₀ ≤ α_max)
    (hcum : ∑ s ∈ Finset.range S, weightDriftSpan (lamMin s) (lamMax s) ≤ Real.log (α_max / α₀))
    (𝒱 : Set (Finset U)) (ℱ ℛ : Finset (Finset U)) :
    (IsParamUR (w_seq 0) τ 𝒱 ℱ ℛ α₀ →
      ∀ s ≤ S, IsParamUR (w_seq s) τ 𝒱 ℱ ℛ α_max) ∧
    (IsParamOE (w_seq 0) τ 𝒱 ℱ ℛ α₀ →
      ∀ s ≤ S, IsParamOE (w_seq s) τ 𝒱 ℱ ℛ α_max) := by
  let Δ : ℕ → ℝ := fun s ↦ weightDriftSpan (lamMin s) (lamMax s)
  have hw_nn : ∀ s ≤ S, ∀ u, 0 ≤ w_seq s u := by
    intro s
    induction s with
    | zero => intro _; exact hw0
    | succ s _ =>
      intro hs u
      exact ((hsteps s (by omega)).pointwise_bounds u).2.2
  have hexact : ∀ s ≤ S,
      (IsParamUR (w_seq 0) τ 𝒱 ℱ ℛ α₀ →
        IsParamUR (w_seq s) τ 𝒱 ℱ ℛ (α₀ * Real.exp (∑ i ∈ Finset.range s, Δ i))) ∧
      (IsParamOE (w_seq 0) τ 𝒱 ℱ ℛ α₀ →
        IsParamOE (w_seq s) τ 𝒱 ℱ ℛ (α₀ * Real.exp (∑ i ∈ Finset.range s, Δ i))) := by
    intro s
    induction s with
    | zero =>
      intro _
      simp
    | succ s ih =>
      intro hsS
      rcases ih (by omega) with ⟨ih_ur, ih_oe⟩
      have hd := hsteps s (by omega)
      have hα_s_nn : 0 ≤ α₀ * Real.exp (∑ i ∈ Finset.range s, Δ i) :=
        mul_nonneg hα₀.le (Real.exp_pos _).le
      have hpres := thm4C_4_weight_drift_preserves_ur_oe hd hτ0 hα_s_nn 𝒱 ℱ ℛ
      have hrew : (α₀ * Real.exp (∑ i ∈ Finset.range s, Δ i)) * Real.exp (Δ s) =
          α₀ * Real.exp (∑ i ∈ Finset.range (s + 1), Δ i) := by
        rw [Finset.sum_range_succ, Real.exp_add, mul_assoc]
      refine ⟨fun hur ↦ ?_, fun hoe ↦ ?_⟩
      · have h1 := hpres.1 (ih_ur hur)
        rwa [hrew] at h1
      · have h1 := hpres.2 (ih_oe hoe)
        rwa [hrew] at h1
  have hfactor_le : ∀ s ≤ S, α₀ * Real.exp (∑ i ∈ Finset.range s, Δ i) ≤ α_max := by
    intro s hsS
    have hsub : Finset.range s ⊆ Finset.range S := Finset.range_mono hsS
    have hsum_le : ∑ i ∈ Finset.range s, Δ i ≤ ∑ i ∈ Finset.range S, Δ i := by
      refine Finset.sum_le_sum_of_subset_of_nonneg hsub fun i hi _ ↦ ?_
      rw [Finset.mem_range] at hi
      have hd := hsteps i hi
      exact weightDriftSpan_nonneg hd.pos_min hd.min_le_max
    have hlog_le : ∑ i ∈ Finset.range s, Δ i ≤ Real.log (α_max / α₀) :=
      le_trans hsum_le hcum
    have hexp_le : Real.exp (∑ i ∈ Finset.range s, Δ i) ≤ α_max / α₀ := by
      calc Real.exp (∑ i ∈ Finset.range s, Δ i)
          ≤ Real.exp (Real.log (α_max / α₀)) := Real.exp_le_exp.mpr hlog_le
        _ = α_max / α₀ := Real.exp_log (div_pos (lt_of_lt_of_le hα₀ hα_le) hα₀)
    have hm := mul_le_mul_of_nonneg_left hexp_le hα₀.le
    have hcancel : α₀ * (α_max / α₀) = α_max := by
      field_simp [ne_of_gt hα₀]
    rwa [hcancel] at hm
  refine ⟨fun hur s hs ↦
      isParamUR_mono_alpha (hw_nn s hs) hτ0 (hfactor_le s hs) ((hexact s hs).1 hur),
    fun hoe s hs ↦
      isParamOE_mono_alpha (hw_nn s hs) hτ0 (hfactor_le s hs) ((hexact s hs).2 hoe)⟩

end Theorem4CPart4

/-! ## Theorem 4C(5) & Counterexample C69(a): Varying Candidate Families and Improvement Drift -/

section Theorem4CPart5

/-- Step minimum `m_t = min_{A ∈ ℱ_t} f_t(A)` along a varying candidate-family trajectory
`ℱ : Fin (T + 1) → Finset Cand` (Vol. I Theorem 4C(5)). -/
def varyingStepMin {Cand : Type*} {T : ℕ}
    (ℱ : Fin (T + 1) → Finset Cand) (hℱ : ∀ t, (ℱ t).Nonempty)
    (f : Fin (T + 1) → Cand → ℝ) (t : Fin (T + 1)) : ℝ :=
  (ℱ t).inf' (hℱ t) (f t)

/-- Common survivor intersection `C_t = ℱ_t ∩ ℱ_{t+1}` at transition `t → t + 1` (`t : Fin T`). -/
def commonSurvivors {Cand : Type*} [DecidableEq Cand] {T : ℕ}
    (ℱ : Fin (T + 1) → Finset Cand) (t : Fin T) : Finset Cand :=
  ℱ t.castSucc ∩ ℱ t.succ

/-- Transition steps `t : Fin T` with nonempty common survivor set `C_t ≠ ∅`. -/
def survivorSteps {Cand : Type*} [DecidableEq Cand] {T : ℕ}
    (ℱ : Fin (T + 1) → Finset Cand) : Finset (Fin T) :=
  Finset.univ.filter fun t ↦ (commonSurvivors ℱ t).Nonempty

/-- Survivor projective drift `σ_t` on `C_t = ℱ_t ∩ ℱ_{t+1}` (Vol. I Eq. 4.6f):
`max_{A ∈ C_t} log(f_{t+1}(A) / f_t(A)) - min_{A ∈ C_t} log(f_{t+1}(A) / f_t(A))` when `C_t ≠ ∅`
(and `0` when `C_t = ∅`). -/
noncomputable def survivorProjectiveDrift {Cand : Type*} [DecidableEq Cand] {T : ℕ}
    (ℱ : Fin (T + 1) → Finset Cand) (f : Fin (T + 1) → Cand → ℝ) (t : Fin T) : ℝ :=
  if hC : (commonSurvivors ℱ t).Nonempty then
    (commonSurvivors ℱ t).sup' hC (fun A ↦ Real.log (f t.succ A / f t.castSucc A)) -
      (commonSurvivors ℱ t).inf' hC (fun A ↦ Real.log (f t.succ A / f t.castSucc A))
  else
    0

/-- Candidate-improvement drift `ι_t` on `C_t = ℱ_t ∩ ℱ_{t+1}` (Vol. I Eq. 4.6f):
`log((min_{A ∈ C_t} f_{t+1}(A)) / m_{t+1})` when `C_t ≠ ∅` (and `0` when `C_t = ∅`). -/
noncomputable def candidateImprovementDrift {Cand : Type*} [DecidableEq Cand] {T : ℕ}
    (ℱ : Fin (T + 1) → Finset Cand) (hℱ : ∀ s, (ℱ s).Nonempty)
    (f : Fin (T + 1) → Cand → ℝ) (t : Fin T) : ℝ :=
  if hC : (commonSurvivors ℱ t).Nonempty then
    Real.log (((commonSurvivors ℱ t).inf' hC (f t.succ)) / varyingStepMin ℱ hℱ f t.succ)
  else
    0

theorem varyingStepMin_pos {Cand : Type*} {T : ℕ}
    {ℱ : Fin (T + 1) → Finset Cand} (hℱ : ∀ t, (ℱ t).Nonempty)
    {f : Fin (T + 1) → Cand → ℝ} (hf : ∀ t, ∀ A ∈ ℱ t, 0 < f t A) (t : Fin (T + 1)) :
    0 < varyingStepMin ℱ hℱ f t := by
  unfold varyingStepMin
  rcases Finset.exists_mem_eq_inf' (hℱ t) (f t) with ⟨A_min, hA_min, hEq⟩
  rw [hEq]
  exact hf t A_min hA_min

theorem varyingStepMin_le {Cand : Type*} {T : ℕ}
    {ℱ : Fin (T + 1) → Finset Cand} (hℱ : ∀ t, (ℱ t).Nonempty)
    (f : Fin (T + 1) → Cand → ℝ) (t : Fin (T + 1)) {A : Cand} (hA : A ∈ ℱ t) :
    varyingStepMin ℱ hℱ f t ≤ f t A :=
  Finset.inf'_le (f t) hA

theorem survivorProjectiveDrift_of_nonempty {Cand : Type*} [DecidableEq Cand] {T : ℕ}
    (ℱ : Fin (T + 1) → Finset Cand) (f : Fin (T + 1) → Cand → ℝ) (t : Fin T)
    (hC : (commonSurvivors ℱ t).Nonempty) :
    survivorProjectiveDrift ℱ f t =
      (commonSurvivors ℱ t).sup' hC (fun A ↦ Real.log (f t.succ A / f t.castSucc A)) -
        (commonSurvivors ℱ t).inf' hC (fun A ↦ Real.log (f t.succ A / f t.castSucc A)) := by
  simp [survivorProjectiveDrift, hC]

theorem candidateImprovementDrift_of_nonempty {Cand : Type*} [DecidableEq Cand] {T : ℕ}
    (ℱ : Fin (T + 1) → Finset Cand) (hℱ : ∀ s, (ℱ s).Nonempty)
    (f : Fin (T + 1) → Cand → ℝ) (t : Fin T)
    (hC : (commonSurvivors ℱ t).Nonempty) :
    candidateImprovementDrift ℱ hℱ f t =
      Real.log (((commonSurvivors ℱ t).inf' hC (f t.succ)) / varyingStepMin ℱ hℱ f t.succ) := by
  simp [candidateImprovementDrift, hC]

theorem survivorProjectiveDrift_nonneg {Cand : Type*} [DecidableEq Cand] {T : ℕ}
    (ℱ : Fin (T + 1) → Finset Cand) (f : Fin (T + 1) → Cand → ℝ) (t : Fin T) :
    0 ≤ survivorProjectiveDrift ℱ f t := by
  unfold survivorProjectiveDrift
  split_ifs with hC
  · rcases hC with ⟨A₀, hA₀⟩
    have hsup := Finset.le_sup' (s := commonSurvivors ℱ t)
      (fun A ↦ Real.log (f t.succ A / f t.castSucc A)) hA₀
    have hinf := Finset.inf'_le (s := commonSurvivors ℱ t)
      (fun A ↦ Real.log (f t.succ A / f t.castSucc A)) hA₀
    linarith
  · exact le_rfl

theorem candidateImprovementDrift_nonneg {Cand : Type*} [DecidableEq Cand] {T : ℕ}
    (ℱ : Fin (T + 1) → Finset Cand) (hℱ : ∀ s, (ℱ s).Nonempty)
    {f : Fin (T + 1) → Cand → ℝ} (hf : ∀ s, ∀ A ∈ ℱ s, 0 < f s A) (t : Fin T) :
    0 ≤ candidateImprovementDrift ℱ hℱ f t := by
  unfold candidateImprovementDrift
  split_ifs with hC
  · have hm_pos : 0 < varyingStepMin ℱ hℱ f t.succ := varyingStepMin_pos hℱ hf t.succ
    have hm_le : varyingStepMin ℱ hℱ f t.succ ≤ (commonSurvivors ℱ t).inf' hC (f t.succ) := by
      refine Finset.le_inf' hC (f t.succ) fun A hA ↦ ?_
      exact varyingStepMin_le hℱ f t.succ (Finset.mem_of_mem_inter_right hA)
    exact Real.log_nonneg ((one_le_div hm_pos).mpr hm_le)
  · exact le_rfl

/-- Eq. (4.6f), Pure Deletion Collapse: when no new candidates enter (`ℱ_{t+1} ⊆ ℱ_t`),
candidate-improvement drift vanishes (`ι_t = 0`). -/
theorem candidateImprovementDrift_eq_zero_of_subset {Cand : Type*} [DecidableEq Cand] {T : ℕ}
    (ℱ : Fin (T + 1) → Finset Cand) (hℱ : ∀ s, (ℱ s).Nonempty)
    {f : Fin (T + 1) → Cand → ℝ} (hf : ∀ s, ∀ A ∈ ℱ s, 0 < f s A)
    (t : Fin T) (hsub : ℱ t.succ ⊆ ℱ t.castSucc) :
    candidateImprovementDrift ℱ hℱ f t = 0 := by
  have hC_eq : commonSurvivors ℱ t = ℱ t.succ := by
    unfold commonSurvivors
    exact Finset.inter_eq_right.mpr hsub
  have hC : (commonSurvivors ℱ t).Nonempty := by
    rw [hC_eq]
    exact hℱ t.succ
  rw [candidateImprovementDrift_of_nonempty ℱ hℱ f t hC]
  have hinf_eq : (commonSurvivors ℱ t).inf' hC (f t.succ) = varyingStepMin ℱ hℱ f t.succ := by
    unfold varyingStepMin
    congr 1
  have hm_pos : 0 < varyingStepMin ℱ hℱ f t.succ := varyingStepMin_pos hℱ hf t.succ
  rw [hinf_eq, div_self (ne_of_gt hm_pos), Real.log_one]

/-- Eq. (4.6f), Uniform Positive Rescaling Collapse: when `f_{t+1}(A) = γ f_t(A)` (`γ > 0`) on
`C_t`, survivor projective drift vanishes (`σ_t = 0`). -/
theorem survivorProjectiveDrift_eq_zero_of_uniform_scale {Cand : Type*} [DecidableEq Cand] {T : ℕ}
    (ℱ : Fin (T + 1) → Finset Cand)
    {f : Fin (T + 1) → Cand → ℝ} (hf : ∀ s, ∀ A ∈ ℱ s, 0 < f s A)
    (t : Fin T) {γ : ℝ} (_hγ : 0 < γ)
    (hscale : ∀ A ∈ commonSurvivors ℱ t, f t.succ A = γ * f t.castSucc A) :
    survivorProjectiveDrift ℱ f t = 0 := by
  unfold survivorProjectiveDrift
  split_ifs with hC
  · have hpoint : ∀ A ∈ commonSurvivors ℱ t,
        Real.log (f t.succ A / f t.castSucc A) = Real.log γ := by
      intro A hA
      have hpos : 0 < f t.castSucc A := hf t.castSucc A (Finset.mem_of_mem_inter_left hA)
      rw [hscale A hA, mul_div_cancel_right₀ γ (ne_of_gt hpos)]
    have hsup : (commonSurvivors ℱ t).sup' hC
        (fun A ↦ Real.log (f t.succ A / f t.castSucc A)) = Real.log γ := by
      apply le_antisymm
      · refine Finset.sup'_le hC _ fun A hA ↦ ?_
        rw [hpoint A hA]
      · rcases hC with ⟨A₀, hA₀⟩
        rw [← hpoint A₀ hA₀]
        exact Finset.le_sup' (fun A ↦ Real.log (f t.succ A / f t.castSucc A)) hA₀
    have hinf : (commonSurvivors ℱ t).inf' hC
        (fun A ↦ Real.log (f t.succ A / f t.castSucc A)) = Real.log γ := by
      apply le_antisymm
      · rcases hC with ⟨A₀, hA₀⟩
        rw [← hpoint A₀ hA₀]
        exact Finset.inf'_le (fun A ↦ Real.log (f t.succ A / f t.castSucc A)) hA₀
      · refine Finset.le_inf' hC _ fun A hA ↦ ?_
        rw [hpoint A hA]
    rw [hsup, hinf, sub_self]
  · rfl

/-- Single-step normalized log-optimality-ratio amplification across a survivor step (Vol. III
§D.8(5)): for every `A ∈ C_t`,
`log(f_{t+1}(A) / m_{t+1}) - log(f_t(A) / m_t) ≤ σ_t + ι_t` (equivalently
`f_{t+1}(A) / m_{t+1} ≤ exp(σ_t + ι_t) * (f_t(A) / m_t)`). -/
theorem thm4C_5_survivor_step_log_ratio_amplification {Cand : Type*} [DecidableEq Cand] {T : ℕ}
    (ℱ : Fin (T + 1) → Finset Cand) (hℱ : ∀ s, (ℱ s).Nonempty)
    {f : Fin (T + 1) → Cand → ℝ} (hf : ∀ s, ∀ A ∈ ℱ s, 0 < f s A)
    (t : Fin T) {A : Cand} (hA : A ∈ commonSurvivors ℱ t) :
    (Real.log (f t.succ A / varyingStepMin ℱ hℱ f t.succ) -
      Real.log (f t.castSucc A / varyingStepMin ℱ hℱ f t.castSucc) ≤
        survivorProjectiveDrift ℱ f t + candidateImprovementDrift ℱ hℱ f t) ∧
    (f t.succ A / varyingStepMin ℱ hℱ f t.succ ≤
      Real.exp (survivorProjectiveDrift ℱ f t + candidateImprovementDrift ℱ hℱ f t) *
        (f t.castSucc A / varyingStepMin ℱ hℱ f t.castSucc)) := by
  have hC : (commonSurvivors ℱ t).Nonempty := ⟨A, hA⟩
  rcases Finset.exists_mem_eq_inf' hC (f t.succ) with ⟨B_min, hB_min, hB_eq⟩
  have hA_prev : A ∈ ℱ t.castSucc := Finset.mem_of_mem_inter_left hA
  have hA_next : A ∈ ℱ t.succ := Finset.mem_of_mem_inter_right hA
  have hB_prev : B_min ∈ ℱ t.castSucc := Finset.mem_of_mem_inter_left hB_min
  have hB_next : B_min ∈ ℱ t.succ := Finset.mem_of_mem_inter_right hB_min
  have hfA_prev := hf t.castSucc A hA_prev
  have hfA_next := hf t.succ A hA_next
  have hfB_prev := hf t.castSucc B_min hB_prev
  have hfB_next := hf t.succ B_min hB_next
  have hm_prev := varyingStepMin_pos hℱ hf t.castSucc
  have hm_next := varyingStepMin_pos hℱ hf t.succ
  have hm_le_B : varyingStepMin ℱ hℱ f t.castSucc ≤ f t.castSucc B_min :=
    varyingStepMin_le hℱ f t.castSucc hB_prev
  have hlog_m_le : Real.log (varyingStepMin ℱ hℱ f t.castSucc) ≤ Real.log (f t.castSucc B_min) :=
    Real.log_le_log hm_prev hm_le_B
  have hsup_A : Real.log (f t.succ A / f t.castSucc A) ≤
      (commonSurvivors ℱ t).sup' hC (fun X ↦ Real.log (f t.succ X / f t.castSucc X)) :=
    Finset.le_sup' (fun X ↦ Real.log (f t.succ X / f t.castSucc X)) hA
  have hinf_B : (commonSurvivors ℱ t).inf' hC (fun X ↦ Real.log (f t.succ X / f t.castSucc X)) ≤
      Real.log (f t.succ B_min / f t.castSucc B_min) :=
    Finset.inf'_le (fun X ↦ Real.log (f t.succ X / f t.castSucc X)) hB_min
  have hσ_ge : Real.log (f t.succ A / f t.castSucc A) -
      Real.log (f t.succ B_min / f t.castSucc B_min) ≤ survivorProjectiveDrift ℱ f t := by
    rw [survivorProjectiveDrift_of_nonempty ℱ f t hC]
    linarith
  have hι_eq : candidateImprovementDrift ℱ hℱ f t =
      Real.log (f t.succ B_min) - Real.log (varyingStepMin ℱ hℱ f t.succ) := by
    rw [candidateImprovementDrift_of_nonempty ℱ hℱ f t hC, hB_eq,
      Real.log_div (ne_of_gt hfB_next) (ne_of_gt hm_next)]
  have hlog_ineq :
      Real.log (f t.succ A / varyingStepMin ℱ hℱ f t.succ) -
        Real.log (f t.castSucc A / varyingStepMin ℱ hℱ f t.castSucc) ≤
          survivorProjectiveDrift ℱ f t + candidateImprovementDrift ℱ hℱ f t := by
    rw [Real.log_div (ne_of_gt hfA_next) (ne_of_gt hm_next),
      Real.log_div (ne_of_gt hfA_prev) (ne_of_gt hm_prev), hι_eq]
    have h1 := Real.log_div (ne_of_gt hfA_next) (ne_of_gt hfA_prev)
    have h2 := Real.log_div (ne_of_gt hfB_next) (ne_of_gt hfB_prev)
    linarith
  refine ⟨hlog_ineq, ?_⟩
  have hratio_prev_pos : 0 < f t.castSucc A / varyingStepMin ℱ hℱ f t.castSucc :=
    div_pos hfA_prev hm_prev
  have hratio_next_pos : 0 < f t.succ A / varyingStepMin ℱ hℱ f t.succ :=
    div_pos hfA_next hm_next
  have hlog_le : Real.log (f t.succ A / varyingStepMin ℱ hℱ f t.succ) ≤
      (survivorProjectiveDrift ℱ f t + candidateImprovementDrift ℱ hℱ f t) +
        Real.log (f t.castSucc A / varyingStepMin ℱ hℱ f t.castSucc) := by linarith
  have hexp_le := Real.exp_le_exp.mpr hlog_le
  rwa [Real.exp_log hratio_next_pos, Real.exp_add, Real.exp_log hratio_prev_pos] at hexp_le

/-- Full step-by-step online lazy cache state machine on a varying candidate-family trajectory
`ℱ : Fin (T + 1) → Finset Cand` (`1 ≤ β < α`, Vol. I Theorem 4C(5)):
- At `t = 0`: `cache 0 ∈ ℱ 0` and `f 0 (cache 0) ≤ β * m_0` (`1` initial extraction);
- At each transition `t → t + 1` (`t : Fin T`):
  (a) **Forced infeasibility or witness reset** (`cache t ∉ ℱ (t + 1)` or the currently cached
      witness is invalidated at `t ∈ witnessInvalidations`): refreshes to
      `cache (t + 1) ∈ ℱ (t + 1)` with `f (t + 1) (cache (t + 1)) ≤ β * m_{t+1}`;
  (b) **Cost-distortion refresh** (feasible candidate and valid cached witness, with cost
      `f (t + 1) (cache t) > α * m_{t+1}`):
      refreshes to `cache (t + 1) ∈ ℱ (t + 1)` with `f (t + 1) (cache (t + 1)) ≤ β * m_{t+1}`;
  (c) **Lazy keep** (feasible candidate, valid cached witness, and cost at most `α * m_{t+1}`):
      keeps `cache (t + 1) = cache t` without refresh.
The default empty invalidation set is the direct-candidate special case `J_wit = J`. -/
structure IsVaryingOnlineLazyCache {Cand : Type*} [DecidableEq Cand] {T : ℕ}
    (ℱ : Fin (T + 1) → Finset Cand) (hℱ : ∀ t, (ℱ t).Nonempty)
    (f : Fin (T + 1) → Cand → ℝ) (α β : ℝ)
    (cache : Fin (T + 1) → Cand) (witnessInvalidations : Finset (Fin T) := ∅) : Prop where
  init_mem : cache 0 ∈ ℱ 0
  init_approx : f 0 (cache 0) ≤ β * varyingStepMin ℱ hℱ f 0
  forced_reset : ∀ t : Fin T, cache t.castSucc ∉ ℱ t.succ →
    cache t.succ ∈ ℱ t.succ ∧ f t.succ (cache t.succ) ≤ β * varyingStepMin ℱ hℱ f t.succ
  witness_reset : ∀ t ∈ witnessInvalidations,
    cache t.succ ∈ ℱ t.succ ∧ f t.succ (cache t.succ) ≤ β * varyingStepMin ℱ hℱ f t.succ
  cost_refresh : ∀ t : Fin T, cache t.castSucc ∈ ℱ t.succ →
    α * varyingStepMin ℱ hℱ f t.succ < f t.succ (cache t.castSucc) →
    cache t.succ ∈ ℱ t.succ ∧ f t.succ (cache t.succ) ≤ β * varyingStepMin ℱ hℱ f t.succ
  lazy_keep : ∀ t : Fin T, cache t.castSucc ∈ ℱ t.succ →
    t ∉ witnessInvalidations →
    f t.succ (cache t.castSucc) ≤ α * varyingStepMin ℱ hℱ f t.succ →
    cache t.succ = cache t.castSucc

/-- Invalidate precisely the witness currently in the cache, tested against the updated snapshot.
An alternative valid derivation of the same candidate does not make this cached skeleton valid. -/
noncomputable def cachedWitnessInvalidations {Cand Witness : Type*} {T : ℕ}
    (valid : Fin (T + 1) → Cand → Witness → Prop)
    (cache : Fin (T + 1) → Cand) (skeleton : Fin (T + 1) → Witness) : Finset (Fin T) := by
  classical
  exact Finset.univ.filter fun t ↦ ¬ valid t.succ (cache t.castSucc) (skeleton t.castSucc)

/-- Transition indices where the cached candidate leaves the current family or its cached witness
is invalidated. Their union counts a simultaneous event once (`J_wit` in Eq. 4.6g). -/
def forcedResetSteps {Cand : Type*} [DecidableEq Cand] {T : ℕ}
    (ℱ : Fin (T + 1) → Finset Cand) (cache : Fin (T + 1) → Cand)
    (witnessInvalidations : Finset (Fin T) := ∅) : Finset (Fin T) :=
  Finset.univ.filter fun t ↦ cache t.castSucc ∉ ℱ t.succ ∨ t ∈ witnessInvalidations

/-- Transition indices `t : Fin T` where `cache t ∈ ℱ (t + 1)` survives feasibility but triggers a
cost-distortion refresh `f (t + 1) (cache t) > α * m_{t+1}`. -/
noncomputable def costDistortionSteps {Cand : Type*} [DecidableEq Cand] {T : ℕ}
    (ℱ : Fin (T + 1) → Finset Cand) (hℱ : ∀ s, (ℱ s).Nonempty)
    (f : Fin (T + 1) → Cand → ℝ) (α : ℝ) (cache : Fin (T + 1) → Cand)
    (witnessInvalidations : Finset (Fin T) := ∅) : Finset (Fin T) :=
  Finset.univ.filter fun t ↦
    (cache t.castSucc ∈ ℱ t.succ ∧
      α * varyingStepMin ℱ hℱ f t.succ < f t.succ (cache t.castSucc)) ∧
    t ∉ witnessInvalidations

/-- Total recoveries: initialization, the union of candidate / witness forced resets, and cost
refreshes on the remaining transitions. A forced reset is never counted again as a cost refresh. -/
noncomputable def varyingTotalRecoveries {Cand : Type*} [DecidableEq Cand] {T : ℕ}
    (ℱ : Fin (T + 1) → Finset Cand) (hℱ : ∀ s, (ℱ s).Nonempty)
    (f : Fin (T + 1) → Cand → ℝ) (α : ℝ) (cache : Fin (T + 1) → Cand)
    (witnessInvalidations : Finset (Fin T) := ∅) : ℕ :=
  1 + (forcedResetSteps ℱ cache witnessInvalidations).card +
    (costDistortionSteps ℱ hℱ f α cache witnessInvalidations).card

/-- Exact `J_wit` alignment, including skeleton invalidation while the candidate remains feasible. -/
theorem mem_forcedResetSteps_cached_witness_iff {Cand Witness : Type*} [DecidableEq Cand] {T : ℕ}
    (ℱ : Fin (T + 1) → Finset Cand) (valid : Fin (T + 1) → Cand → Witness → Prop)
    (cache : Fin (T + 1) → Cand) (skeleton : Fin (T + 1) → Witness) (t : Fin T) :
    t ∈ forcedResetSteps ℱ cache (cachedWitnessInvalidations valid cache skeleton) ↔
      cache t.castSucc ∉ ℱ t.succ ∨
        ¬ valid t.succ (cache t.castSucc) (skeleton t.castSucc) := by
  classical
  simp [forcedResetSteps, cachedWitnessInvalidations]

/-- Full witness-bearing execution: every retained skeleton is valid, and a lazy keep preserves
the skeleton as well as the candidate. Thus an uncounted background skeleton extraction is not
part of this policy. Forced resets are computed from the old cached skeleton in the new snapshot. -/
structure IsCachedWitnessOnlineLazyCache {Cand Witness : Type*} [DecidableEq Cand] {T : ℕ}
    (ℱ : Fin (T + 1) → Finset Cand) (hℱ : ∀ t, (ℱ t).Nonempty)
    (f : Fin (T + 1) → Cand → ℝ) (α β : ℝ)
    (valid : Fin (T + 1) → Cand → Witness → Prop)
    (cache : Fin (T + 1) → Cand) (skeleton : Fin (T + 1) → Witness) : Prop
    extends IsVaryingOnlineLazyCache ℱ hℱ f α β cache
      (cachedWitnessInvalidations valid cache skeleton) where
  witness_valid : ∀ t, valid t (cache t) (skeleton t)
  skeleton_keep : ∀ t : Fin T, cache t.castSucc ∈ ℱ t.succ →
    valid t.succ (cache t.castSucc) (skeleton t.castSucc) →
    f t.succ (cache t.castSucc) ≤ α * varyingStepMin ℱ hℱ f t.succ →
      skeleton t.succ = skeleton t.castSucc

theorem forcedResetSteps_disjoint_costDistortionSteps {Cand : Type*} [DecidableEq Cand] {T : ℕ}
    (ℱ : Fin (T + 1) → Finset Cand) (hℱ : ∀ s, (ℱ s).Nonempty)
    (f : Fin (T + 1) → Cand → ℝ) (α : ℝ) (cache : Fin (T + 1) → Cand)
    (witnessInvalidations : Finset (Fin T) := ∅) :
    Disjoint (forcedResetSteps ℱ cache witnessInvalidations)
      (costDistortionSteps ℱ hℱ f α cache witnessInvalidations) := by
  rw [Finset.disjoint_left]
  intro t h1 h2
  simp only [forcedResetSteps, costDistortionSteps, Finset.mem_filter, Finset.mem_univ,
    true_and] at h1 h2
  rcases h1 with hnot | hinvalid
  · exact hnot h2.1.1
  · exact h2.2 hinvalid

/-- Trajectory feasibility and `α`-optimality of `IsVaryingOnlineLazyCache` at every `t : Fin (T + 1)`. -/
theorem thm4C_5_varying_trajectory_alpha_optimal {Cand : Type*} [DecidableEq Cand] {T : ℕ}
    {ℱ : Fin (T + 1) → Finset Cand} {hℱ : ∀ t, (ℱ t).Nonempty}
    {f : Fin (T + 1) → Cand → ℝ} (hf : ∀ t, ∀ A ∈ ℱ t, 0 < f t A)
    {α β : ℝ} (hβα : β ≤ α) {cache : Fin (T + 1) → Cand}
    {witnessInvalidations : Finset (Fin T)}
    (hexec : IsVaryingOnlineLazyCache ℱ hℱ f α β cache witnessInvalidations) :
    ∀ t : Fin (T + 1), cache t ∈ ℱ t ∧ f t (cache t) ≤ α * varyingStepMin ℱ hℱ f t := by
  refine Fin.induction ?_ ?_
  · have hm0 := (varyingStepMin_pos hℱ hf 0).le
    exact ⟨hexec.init_mem, le_trans hexec.init_approx (mul_le_mul_of_nonneg_right hβα hm0)⟩
  · intro t _
    have hm1 := (varyingStepMin_pos hℱ hf t.succ).le
    by_cases hmem : cache t.castSucc ∈ ℱ t.succ
    · by_cases hinvalid : t ∈ witnessInvalidations
      · rcases hexec.witness_reset t hinvalid with ⟨hm_succ, hβ_succ⟩
        exact ⟨hm_succ, le_trans hβ_succ (mul_le_mul_of_nonneg_right hβα hm1)⟩
      · by_cases hgt : α * varyingStepMin ℱ hℱ f t.succ < f t.succ (cache t.castSucc)
        · rcases hexec.cost_refresh t hmem hgt with ⟨hm_succ, hβ_succ⟩
          exact ⟨hm_succ, le_trans hβ_succ (mul_le_mul_of_nonneg_right hβα hm1)⟩
        · have hle : f t.succ (cache t.castSucc) ≤ α * varyingStepMin ℱ hℱ f t.succ :=
            not_lt.mp hgt
          rw [hexec.lazy_keep t hmem hinvalid hle]
          exact ⟨hmem, hle⟩
    · rcases hexec.forced_reset t hmem with ⟨hm_succ, hβ_succ⟩
      exact ⟨hm_succ, le_trans hβ_succ (mul_le_mul_of_nonneg_right hβα hm1)⟩

/-- Theorem 4C(5) (Vol. I Eqs. 4.6f–4.6g & Vol. III §D.8(5)):
Varying-candidate-family lazy cache recovery upper bound across disjoint cost-distortion intervals
`(u_j, v_j]`:
- Whenever at least one cost-distortion refresh occurs,
  `R_cost * log(α / β) < ∑_{t : C_t ≠ ∅} (σ_t + ι_t)`;
- Unconditionally, total recoveries (`1` initial + `J_wit` candidate / witness forced resets + `R_cost`
  cost-distortion refreshes) satisfy Eq. (4.6g):
  `varyingTotalRecoveries ≤ 1 + J_wit + ⌊(∑_{t ∈ survivorSteps ℱ} (σ_t + ι_t)) / log(α / β)⌋₊`. -/
theorem thm4C_5_varying_family_improvement_drift_bound {Cand : Type*} [DecidableEq Cand] {T : ℕ}
    {ℱ : Fin (T + 1) → Finset Cand} (hℱ : ∀ t, (ℱ t).Nonempty)
    {f : Fin (T + 1) → Cand → ℝ} (hf : ∀ t, ∀ A ∈ ℱ t, 0 < f t A)
    {α β : ℝ} (hβ : 1 ≤ β) (hβα : β < α)
    {cache : Fin (T + 1) → Cand}
    {witnessInvalidations : Finset (Fin T)}
    (hexec : IsVaryingOnlineLazyCache ℱ hℱ f α β cache witnessInvalidations) :
    let J := (forcedResetSteps ℱ cache witnessInvalidations).card
    let R_cost := (costDistortionSteps ℱ hℱ f α cache witnessInvalidations).card
    let driftSum :=
      ∑ t ∈ survivorSteps ℱ,
        (survivorProjectiveDrift ℱ f t + candidateImprovementDrift ℱ hℱ f t)
    ((costDistortionSteps ℱ hℱ f α cache witnessInvalidations).Nonempty →
      (R_cost : ℝ) * Real.log (α / β) < driftSum) ∧
    varyingTotalRecoveries ℱ hℱ f α cache witnessInvalidations ≤
      1 + J + ⌊driftSum / Real.log (α / β)⌋₊ := by
  intro J R_cost driftSum
  have hβ_pos : 0 < β := lt_of_lt_of_le zero_lt_one hβ
  have hα_pos : 0 < α := lt_trans hβ_pos hβα
  have hlog_pos : 0 < Real.log (α / β) := Real.log_pos ((one_lt_div hβ_pos).mpr hβα)
  have htraj := thm4C_5_varying_trajectory_alpha_optimal hf hβα.le hexec
  let refreshNats : Finset ℕ :=
    insert 0 (((forcedResetSteps ℱ cache witnessInvalidations) ∪ (costDistortionSteps ℱ hℱ f α cache witnessInvalidations)).image
      fun t : Fin T ↦ t.val + 1)
  have h0_ref : 0 ∈ refreshNats := Finset.mem_insert_self 0 _
  have href_beta : ∀ u ∈ refreshNats, ∀ (hu : u < T + 1),
      f ⟨u, hu⟩ (cache ⟨u, hu⟩) ≤ β * varyingStepMin ℱ hℱ f ⟨u, hu⟩ := by
    intro u hu_mem hu
    rcases Finset.mem_insert.mp hu_mem with rfl | himg
    · have h0_eq : (⟨0, hu⟩ : Fin (T + 1)) = 0 := rfl
      rw [h0_eq]
      exact hexec.init_approx
    · rcases Finset.mem_image.mp himg with ⟨t, ht_union, hval_eq⟩
      have hfin_eq : (⟨u, hu⟩ : Fin (T + 1)) = t.succ := by
        ext; dsimp; omega
      rw [hfin_eq]
      rcases Finset.mem_union.mp ht_union with hforced | hcost
      · simp only [forcedResetSteps, Finset.mem_filter, Finset.mem_univ, true_and] at hforced
        rcases hforced with hinfeas | hinvalid
        · exact (hexec.forced_reset t hinfeas).2
        · exact (hexec.witness_reset t hinvalid).2
      · simp only [costDistortionSteps, Finset.mem_filter, Finset.mem_univ, true_and] at hcost
        exact (hexec.cost_refresh t hcost.1.1 hcost.1.2).2
  have hno_ref_keep : ∀ t : Fin T, t.val + 1 ∉ refreshNats →
      cache t.castSucc ∈ ℱ t.succ ∧ cache t.succ = cache t.castSucc := by
    intro t hnot
    have hmem_succ : cache t.castSucc ∈ ℱ t.succ := by
      by_contra hnot_mem
      apply hnot
      refine Finset.mem_insert_of_mem (Finset.mem_image.mpr ⟨t, ?_, rfl⟩)
      exact Finset.mem_union_left _ (Finset.mem_filter.mpr ⟨Finset.mem_univ t, Or.inl hnot_mem⟩)
    have hvalid : t ∉ witnessInvalidations := by
      intro hinvalid
      apply hnot
      refine Finset.mem_insert_of_mem (Finset.mem_image.mpr ⟨t, ?_, rfl⟩)
      exact Finset.mem_union_left _
        (Finset.mem_filter.mpr ⟨Finset.mem_univ t, Or.inr hinvalid⟩)
    have hle : f t.succ (cache t.castSucc) ≤ α * varyingStepMin ℱ hℱ f t.succ := by
      by_contra hnot_le
      apply hnot
      refine Finset.mem_insert_of_mem (Finset.mem_image.mpr ⟨t, ?_, rfl⟩)
      exact Finset.mem_union_right _
        (Finset.mem_filter.mpr ⟨Finset.mem_univ t, ⟨hmem_succ, not_le.mp hnot_le⟩, hvalid⟩)
    exact ⟨hmem_succ, hexec.lazy_keep t hmem_succ hvalid hle⟩
  let earlier : Fin T → Finset ℕ := fun v ↦ refreshNats.filter fun u ↦ u ≤ v.val
  have hearlier_ne : ∀ v : Fin T, (earlier v).Nonempty := fun v ↦
    ⟨0, Finset.mem_filter.mpr ⟨h0_ref, Nat.zero_le v.val⟩⟩
  let u_of : Fin T → ℕ := fun v ↦ (earlier v).sup' (hearlier_ne v) id
  have hu_mem_earlier : ∀ v : Fin T, u_of v ∈ earlier v := by
    intro v
    rcases Finset.exists_mem_eq_sup' (hearlier_ne v) id with ⟨u, hu, heq⟩
    dsimp [u_of]
    rw [heq]
    exact hu
  have hu_ref : ∀ v : Fin T, u_of v ∈ refreshNats := fun v ↦
    (Finset.mem_filter.mp (hu_mem_earlier v)).1
  have hu_le : ∀ v : Fin T, u_of v ≤ v.val := fun v ↦
    (Finset.mem_filter.mp (hu_mem_earlier v)).2
  have hu_lt : ∀ v : Fin T, u_of v < T + 1 := fun v ↦ by
    have hv := v.isLt
    have hle := hu_le v
    omega
  have hle_u_of : ∀ (v : Fin T) {w : ℕ}, w ∈ refreshNats → w ≤ v.val → w ≤ u_of v :=
    fun v {_} hw_ref hw_le ↦
      Finset.le_sup' (s := earlier v) id (Finset.mem_filter.mpr ⟨hw_ref, hw_le⟩)
  have hnot_ref_mid : ∀ (v t : Fin T), u_of v ≤ t.val → t.val < v.val → t.val + 1 ∉ refreshNats := by
    intro v t ht1 ht2 hmem
    have hle := hle_u_of v hmem (by omega)
    omega
  have hcache_const : ∀ (v : Fin T) (s : ℕ) (hs : s < T + 1),
      u_of v ≤ s → s ≤ v.val → cache ⟨s, hs⟩ = cache ⟨u_of v, hu_lt v⟩ := by
    intro v s
    induction s with
    | zero =>
      intro hs hu0 _
      have hu_eq : u_of v = 0 := by omega
      congr 1; ext; dsimp; omega
    | succ s ih =>
      intro hs hus hsv
      by_cases heq : u_of v = s + 1
      · congr 1; ext; dsimp; omega
      · let ts : Fin T := ⟨s, by have := v.isLt; omega⟩
        have hkeep := (hno_ref_keep ts
          (hnot_ref_mid v ts (by dsimp [ts]; omega) (by dsimp [ts]; omega))).2
        have hsucc : ts.succ = ⟨s + 1, hs⟩ := by ext; rfl
        have hcast : ts.castSucc = ⟨s, by omega⟩ := by ext; rfl
        rw [← hsucc, hkeep, hcast, ih (by omega) (by omega) (by omega)]
  let distInterval : Fin T → Finset (Fin T) := fun v ↦
    Finset.univ.filter fun t : Fin T ↦ u_of v ≤ t.val ∧ t.val ≤ v.val
  have hint_surv_and_lt : ∀ v ∈ costDistortionSteps ℱ hℱ f α cache witnessInvalidations,
      distInterval v ⊆ survivorSteps ℱ ∧
      Real.log (α / β) <
        ∑ t ∈ distInterval v,
          (survivorProjectiveDrift ℱ f t + candidateImprovementDrift ℱ hℱ f t) := by
    intro v hv_mem
    have hv_cond : cache v.castSucc ∈ ℱ v.succ ∧
        α * varyingStepMin ℱ hℱ f v.succ < f v.succ (cache v.castSucc) := by
      exact (Finset.mem_filter.mp hv_mem).2.1
    let u_fin : Fin (T + 1) := ⟨u_of v, hu_lt v⟩
    let A : Cand := cache u_fin
    have hA_in_C : ∀ t ∈ distInterval v, A ∈ commonSurvivors ℱ t := by
      intro t ht
      have ht_bounds : u_of v ≤ t.val ∧ t.val ≤ v.val := by
        simpa [distInterval] using ht
      have hcast_eq : cache t.castSucc = A := by
        have hc := hcache_const v t.val (by have := t.isLt; omega) ht_bounds.1 ht_bounds.2
        have hfin : (⟨t.val, by have := t.isLt; omega⟩ : Fin (T + 1)) = t.castSucc := by ext; rfl
        rwa [hfin] at hc
      have hmem_prev : A ∈ ℱ t.castSucc := by
        rw [← hcast_eq]
        exact (htraj t.castSucc).1
      have hmem_next : A ∈ ℱ t.succ := by
        rw [← hcast_eq]
        by_cases htv : t.val < v.val
        · exact (hno_ref_keep t (hnot_ref_mid v t ht_bounds.1 htv)).1
        · have ht_eq_v : t = v := by ext; omega
          rw [ht_eq_v]
          exact hv_cond.1
      exact Finset.mem_inter.mpr ⟨hmem_prev, hmem_next⟩
    have hsub_surv : distInterval v ⊆ survivorSteps ℱ := by
      intro t ht
      exact Finset.mem_filter.mpr ⟨Finset.mem_univ t, ⟨A, hA_in_C t ht⟩⟩
    let g : ℕ → ℝ := fun s ↦
      if hs : s < T + 1 then
        Real.log (f ⟨s, hs⟩ A / varyingStepMin ℱ hℱ f ⟨s, hs⟩)
      else
        0
    have hgu_le : g (u_of v) ≤ Real.log β := by
      dsimp [g]
      simp only [hu_lt v, ↓reduceDIte]
      have hβ_u := href_beta (u_of v) (hu_ref v) (hu_lt v)
      have hm_u := varyingStepMin_pos hℱ hf u_fin
      have hf_u := hf u_fin A (htraj u_fin).1
      exact Real.log_le_log (div_pos hf_u hm_u) ((div_le_iff₀ hm_u).mpr hβ_u)
    have hgv_gt : Real.log α < g (v.val + 1) := by
      have hv1 : v.val + 1 < T + 1 := by have := v.isLt; omega
      dsimp [g]
      simp only [hv1, ↓reduceDIte]
      have hv_succ_eq : (⟨v.val + 1, hv1⟩ : Fin (T + 1)) = v.succ := by ext; rfl
      rw [hv_succ_eq]
      have hcache_v : cache v.castSucc = A := by
        have hc := hcache_const v v.val (by have := v.isLt; omega) (hu_le v) le_rfl
        have hfin : (⟨v.val, by have := v.isLt; omega⟩ : Fin (T + 1)) = v.castSucc := by ext; rfl
        rwa [hfin] at hc
      have hgt_A : α * varyingStepMin ℱ hℱ f v.succ < f v.succ A := by
        rw [← hcache_v]; exact hv_cond.2
      have hm_v := varyingStepMin_pos hℱ hf v.succ
      exact Real.log_lt_log hα_pos ((lt_div_iff₀ hm_v).mpr hgt_A)
    have hlog_diff : Real.log (α / β) < g (v.val + 1) - g (u_of v) := by
      rw [Real.log_div (ne_of_gt hα_pos) (ne_of_gt hβ_pos)]
      linarith
    have htel := sum_Icc_succ_sub g (Nat.le_succ_of_le (hu_le v))
    rw [← htel] at hlog_diff
    have himg_eq :
        (distInterval v).image (fun t : Fin T ↦ t.val + 1) =
          Finset.Icc (u_of v + 1) (v.val + 1) := by
      ext s
      simp only [distInterval, Finset.mem_image, Finset.mem_filter, Finset.mem_univ, true_and,
        Finset.mem_Icc]
      constructor
      · rintro ⟨t, ⟨ht1, ht2⟩, rfl⟩
        omega
      · rintro ⟨hs1, hs2⟩
        refine ⟨⟨s - 1, by have := v.isLt; omega⟩, ?_, ?_⟩
        · dsimp; omega
        · dsimp; omega
    rw [← himg_eq, Finset.sum_image (fun t₁ _ t₂ _ heq ↦ Fin.ext (by omega))] at hlog_diff
    refine ⟨hsub_surv, lt_of_lt_of_le hlog_diff (Finset.sum_le_sum fun t ht ↦ ?_)⟩
    have ht1_lt : t.val + 1 < T + 1 := by have := t.isLt; omega
    have ht0_lt : t.val < T + 1 := by have := t.isLt; omega
    have hstep_eq : g (t.val + 1) - g (t.val + 1 - 1) =
        Real.log (f t.succ A / varyingStepMin ℱ hℱ f t.succ) -
          Real.log (f t.castSucc A / varyingStepMin ℱ hℱ f t.castSucc) := by
      rw [Nat.add_sub_cancel]
      dsimp [g]
      simp only [ht1_lt, ht0_lt, ↓reduceDIte]
      have hs_eq : (⟨t.val + 1, ht1_lt⟩ : Fin (T + 1)) = t.succ := by ext; rfl
      have hc_eq : (⟨t.val, ht0_lt⟩ : Fin (T + 1)) = t.castSucc := by ext; rfl
      rw [hs_eq, hc_eq]
    rw [hstep_eq]
    exact (thm4C_5_survivor_step_log_ratio_amplification ℱ hℱ hf t (hA_in_C t ht)).1
  have hdisj :
      Set.PairwiseDisjoint (↑(costDistortionSteps ℱ hℱ f α cache witnessInvalidations) : Set (Fin T)) distInterval := by
    intro v₁ hv₁ v₂ hv₂ hne
    change Disjoint (distInterval v₁) (distInterval v₂)
    rw [Finset.disjoint_left]
    intro t ht₁ ht₂
    have hb₁ : u_of v₁ ≤ t.val ∧ t.val ≤ v₁.val := by simpa [distInterval] using ht₁
    have hb₂ : u_of v₂ ≤ t.val ∧ t.val ≤ v₂.val := by simpa [distInterval] using ht₂
    have hv₁_ref : v₁.val + 1 ∈ refreshNats :=
      Finset.mem_insert_of_mem (Finset.mem_image.mpr ⟨v₁, Finset.mem_union_right _ hv₁, rfl⟩)
    have hv₂_ref : v₂.val + 1 ∈ refreshNats :=
      Finset.mem_insert_of_mem (Finset.mem_image.mpr ⟨v₂, Finset.mem_union_right _ hv₂, rfl⟩)
    have hval_ne : v₁.val ≠ v₂.val := fun hEq ↦ hne (Fin.ext hEq)
    rcases Nat.lt_or_gt_of_ne hval_ne with hlt | hgt
    · have hle := hle_u_of v₂ hv₁_ref (by omega)
      omega
    · have hle := hle_u_of v₁ hv₂_ref (by omega)
      omega
  have hstrict_sum : (costDistortionSteps ℱ hℱ f α cache witnessInvalidations).Nonempty →
      (R_cost : ℝ) * Real.log (α / β) < driftSum := by
    intro hne_cost
    have hsum_lt :
        ∑ _v ∈ costDistortionSteps ℱ hℱ f α cache witnessInvalidations, Real.log (α / β) <
          ∑ v ∈ costDistortionSteps ℱ hℱ f α cache witnessInvalidations,
            ∑ t ∈ distInterval v,
              (survivorProjectiveDrift ℱ f t + candidateImprovementDrift ℱ hℱ f t) :=
      Finset.sum_lt_sum_of_nonempty hne_cost fun v hv ↦ (hint_surv_and_lt v hv).2
    rw [Finset.sum_const, nsmul_eq_mul, ← Finset.sum_biUnion hdisj] at hsum_lt
    have hbi_sub : (costDistortionSteps ℱ hℱ f α cache witnessInvalidations).biUnion distInterval ⊆ survivorSteps ℱ := by
      intro t ht
      rcases Finset.mem_biUnion.mp ht with ⟨v, hv, htv⟩
      exact (hint_surv_and_lt v hv).1 htv
    refine lt_of_lt_of_le hsum_lt (Finset.sum_le_sum_of_subset_of_nonneg hbi_sub fun t _ _ ↦ ?_)
    exact add_nonneg (survivorProjectiveDrift_nonneg ℱ f t)
      (candidateImprovementDrift_nonneg ℱ hℱ hf t)
  refine ⟨hstrict_sum, ?_⟩
  unfold varyingTotalRecoveries
  by_cases hne_cost : (costDistortionSteps ℱ hℱ f α cache witnessInvalidations).Nonempty
  · have hlt := hstrict_sum hne_cost
    have hdiv : (R_cost : ℝ) < driftSum / Real.log (α / β) := (lt_div_iff₀ hlog_pos).mpr hlt
    have hfl : R_cost ≤ ⌊driftSum / Real.log (α / β)⌋₊ := Nat.le_floor hdiv.le
    dsimp [J, R_cost] at hfl
    omega
  · have hEmpty : costDistortionSteps ℱ hℱ f α cache witnessInvalidations = ∅ :=
      Finset.not_nonempty_iff_eq_empty.mp hne_cost
    rw [hEmpty, Finset.card_empty]
    dsimp [J]
    omega

/-- Eq. (4.6g) with the forced-reset set derived from the actual cached witness skeleton, rather
than merely from changes to the feasible candidate family. The drift remains over the original
candidate family: invalidating one derivation does not redefine `σ_t`, `ι_t`, or `m_t`. -/
theorem thm4C_5_cached_witness_skeleton_drift_bound {Cand Witness : Type*}
    [DecidableEq Cand] {T : ℕ} {ℱ : Fin (T + 1) → Finset Cand}
    (hℱ : ∀ t, (ℱ t).Nonempty) {f : Fin (T + 1) → Cand → ℝ}
    (hf : ∀ t, ∀ A ∈ ℱ t, 0 < f t A) {α β : ℝ} (hβ : 1 ≤ β) (hβα : β < α)
    (valid : Fin (T + 1) → Cand → Witness → Prop)
    (cache : Fin (T + 1) → Cand) (skeleton : Fin (T + 1) → Witness)
    (hexec : IsCachedWitnessOnlineLazyCache ℱ hℱ f α β valid cache skeleton) :
    let invalidations := cachedWitnessInvalidations valid cache skeleton
    let J_wit := (forcedResetSteps ℱ cache invalidations).card
    (∀ t, valid t (cache t) (skeleton t)) ∧
      varyingTotalRecoveries ℱ hℱ f α cache invalidations ≤ 1 + J_wit +
        ⌊(∑ t ∈ survivorSteps ℱ,
          (survivorProjectiveDrift ℱ f t + candidateImprovementDrift ℱ hℱ f t)) /
            Real.log (α / β)⌋₊ :=
  ⟨hexec.witness_valid,
    (thm4C_5_varying_family_improvement_drift_bound hℱ hf hβ hβα
      hexec.toIsVaryingOnlineLazyCache).2⟩

/-- Positive witness: a singleton candidate stays feasible and has constant positive cost, while
each updated snapshot invalidates its old skeleton and supplies a fresh valid one. All `T` resets
are witness resets, none is a candidate deletion or a cost refresh. -/
theorem thm4C_5_cached_witness_invalidation_positive_witness (T : ℕ) :
    let ℱ : Fin (T + 1) → Finset Unit := fun _ ↦ {()}
    let hℱ : ∀ t, (ℱ t).Nonempty := fun _ ↦ ⟨(), Finset.mem_singleton_self ()⟩
    let f : Fin (T + 1) → Unit → ℝ := fun _ _ ↦ 1
    let cache : Fin (T + 1) → Unit := fun _ ↦ ()
    let skeleton : Fin (T + 1) → ℕ := fun t ↦ t.val
    let valid : Fin (T + 1) → Unit → ℕ → Prop := fun t _ s ↦ s = t.val
    let invalidations := cachedWitnessInvalidations valid cache skeleton
    (∀ t, valid t (cache t) (skeleton t)) ∧
    invalidations = Finset.univ ∧
    IsVaryingOnlineLazyCache ℱ hℱ f 2 1 cache invalidations ∧
    IsCachedWitnessOnlineLazyCache ℱ hℱ f 2 1 valid cache skeleton ∧
    (forcedResetSteps ℱ cache).card = 0 ∧
    (forcedResetSteps ℱ cache invalidations).card = T ∧
    costDistortionSteps ℱ hℱ f 2 cache invalidations = ∅ ∧
    varyingTotalRecoveries ℱ hℱ f 2 cache invalidations = T + 1 := by
  intro ℱ hℱ f cache skeleton valid invalidations
  have hinvalid : invalidations = Finset.univ := by
    ext t
    simp [invalidations, cachedWitnessInvalidations, valid, skeleton, Fin.val_succ]
  have hmin : ∀ t, varyingStepMin ℱ hℱ f t = 1 := by
    intro t
    simp [varyingStepMin, ℱ, f]
  have hexec : IsVaryingOnlineLazyCache ℱ hℱ f 2 1 cache invalidations := {
    init_mem := Finset.mem_singleton_self ()
    init_approx := by rw [hmin]; norm_num [f]
    forced_reset := fun t _ ↦ ⟨Finset.mem_singleton_self (), by rw [hmin]; norm_num [f]⟩
    witness_reset := fun t _ ↦ ⟨Finset.mem_singleton_self (), by rw [hmin]; norm_num [f]⟩
    cost_refresh := fun t _ _ ↦ ⟨Finset.mem_singleton_self (), by rw [hmin]; norm_num [f]⟩
    lazy_keep := fun _ _ _ _ ↦ rfl
  }
  have hforced : forcedResetSteps ℱ cache invalidations = Finset.univ := by
    ext t
    simp [forcedResetSteps, hinvalid]
  have hcost : costDistortionSteps ℱ hℱ f 2 cache invalidations = ∅ := by
    ext t
    simp [costDistortionSteps, hinvalid]
  have hwexec : IsCachedWitnessOnlineLazyCache ℱ hℱ f 2 1 valid cache skeleton := {
    toIsVaryingOnlineLazyCache := hexec
    witness_valid := fun _ ↦ rfl
    skeleton_keep := fun t _ hvalid _ ↦ by
      change t.val = t.val + 1 at hvalid
      omega
  }
  refine ⟨fun _ ↦ rfl, hinvalid, hexec, hwexec, ?_, ?_, hcost, ?_⟩
  · simp [forcedResetSteps, ℱ, cache]
  · rw [hforced]; simp
  · rw [varyingTotalRecoveries, hforced, hcost]
    simp [Nat.add_comm]

/-! ### Counterexample C69(a): Zero-Retraction Monotone Expansion Forcing `T + 1` Recoveries -/

/-- Monotone expanding candidate family `ℱ_t = {0, ..., t}` (`0 ≤ t ≤ T`) for C69(a). -/
def c69aFamily (T : ℕ) (t : Fin (T + 1)) : Finset ℕ :=
  Finset.Icc 0 t.val

/-- Geometric candidate weight `c(i) = 3^{-i}` for C69(a). -/
noncomputable def c69aWeight (i : ℕ) : ℝ :=
  (1 / 3 : ℝ) ^ i

/-- Empty paid-context trajectory `V_t ≡ ∅` for C69(a). -/
def c69aPaidSet (T : ℕ) (_ : Fin (T + 1)) : Finset ℕ :=
  ∅

/-- Shared-cost objective `f_t(i) = C_1({i}, ∅) = 3^{-i}` (`τ = 1, V_t = ∅`) for C69(a). -/
noncomputable def c69aObj (T : ℕ) (t : Fin (T + 1)) (i : ℕ) : ℝ :=
  paramCost c69aWeight 1 {i} (c69aPaidSet T t)

lemma c69aFamily_nonempty (T : ℕ) (t : Fin (T + 1)) : (c69aFamily T t).Nonempty :=
  ⟨t.val, Finset.mem_Icc.mpr ⟨Nat.zero_le t.val, le_rfl⟩⟩

/-- Counterexample C69(a) (Vol. I Theorem 4C(5), Vol. III §D.8(5), Vol. IV §3 C69(a)):
Under zero-retraction monotone candidate expansion `ℱ_t = {0, ..., t}` with `c(i) = 3^{-i}`,
`V_t = ∅`, `τ = 1`, `ε = 1` (distortion gate `α = 1 + ε = 2`, exact recovery `β = 1`):
- Every step has zero retractions (`ℱ_t ⊆ ℱ_{t+1}`, `ℱ_t \ ℱ_{t+1} = ∅`) and zero forced resets
  (`J = 0`);
- Every step has zero survivor projective drift (`σ_t = 0`), while candidate-improvement drift is
  `ι_t = log 3 > log 2`;
- The full step-by-step online lazy cache state machine triggers cost-distortion recovery at
  **every** transition `t = 1..T` for **`T + 1` total recoveries**, refuting unguarded application
  of fixed-family `RStar 1 1 = 1` on growing candidate families! -/
theorem c69a_zero_retraction_monotone_expansion_linear_recoveries (T : ℕ) :
    let ℱ := c69aFamily T
    let hℱ := c69aFamily_nonempty T
    let f := c69aObj T
    let cache : Fin (T + 1) → ℕ := fun t ↦ t.val
    (∀ t i, f t i = (1 / 3 : ℝ) ^ i ∧ 0 < f t i) ∧
    (∀ t : Fin T, ℱ t.castSucc ⊆ ℱ t.succ ∧ ℱ t.castSucc \ ℱ t.succ = ∅) ∧
    (∀ t : Fin (T + 1), varyingStepMin ℱ hℱ f t = (1 / 3 : ℝ) ^ t.val) ∧
    survivorSteps ℱ = Finset.univ ∧
    (∀ t : Fin T, survivorProjectiveDrift ℱ f t = 0) ∧
    (∀ t : Fin T, candidateImprovementDrift ℱ hℱ f t = Real.log 3) ∧
    Real.log 2 < Real.log 3 ∧
    IsVaryingOnlineLazyCache ℱ hℱ f 2 1 cache ∧
    (forcedResetSteps ℱ cache).card = 0 ∧
    costDistortionSteps ℱ hℱ f 2 cache = Finset.univ ∧
    varyingTotalRecoveries ℱ hℱ f 2 cache = T + 1 ∧
    RStar 1 1 = 1 := by
  intro ℱ hℱ f cache
  have hf_eq : ∀ t i, f t i = (1 / 3 : ℝ) ^ i := by
    intro t i
    unfold f c69aObj paramCost c69aPaidSet c69aWeight
    simp [setCost]
  have hf_pos : ∀ t i, 0 < f t i := by
    intro t i
    rw [hf_eq t i]
    exact pow_pos (by norm_num) i
  have hmono_ret : ∀ t : Fin T, ℱ t.castSucc ⊆ ℱ t.succ ∧ ℱ t.castSucc \ ℱ t.succ = ∅ := by
    intro t
    have hsub : ℱ t.castSucc ⊆ ℱ t.succ := by
      intro i hi
      simp only [ℱ, c69aFamily, Finset.mem_Icc] at hi ⊢
      exact ⟨hi.1, le_trans hi.2 (Nat.le_succ t.val)⟩
    exact ⟨hsub, Finset.sdiff_eq_empty_iff_subset.mpr hsub⟩
  have hmin_eq : ∀ t : Fin (T + 1), varyingStepMin ℱ hℱ f t = (1 / 3 : ℝ) ^ t.val := by
    intro t
    unfold varyingStepMin
    apply le_antisymm
    · have hmem : t.val ∈ ℱ t := Finset.mem_Icc.mpr ⟨Nat.zero_le _, le_rfl⟩
      calc (ℱ t).inf' (hℱ t) (f t) ≤ f t t.val := Finset.inf'_le (f t) hmem
        _ = (1 / 3 : ℝ) ^ t.val := hf_eq t t.val
    · refine Finset.le_inf' (hℱ t) (f t) fun i hi ↦ ?_
      rw [hf_eq t i]
      have hi_le : i ≤ t.val := (Finset.mem_Icc.mp hi).2
      exact pow_le_pow_of_le_one (by norm_num) (by norm_num) hi_le
  have hC_eq : ∀ t : Fin T, commonSurvivors ℱ t = ℱ t.castSucc := by
    intro t
    unfold commonSurvivors
    exact Finset.inter_eq_left.mpr (hmono_ret t).1
  have hsurv_univ : survivorSteps ℱ = Finset.univ := by
    ext t
    simp only [survivorSteps, Finset.mem_filter, Finset.mem_univ, true_and, iff_true]
    rw [hC_eq t]
    exact hℱ t.castSucc
  have hσ_zero : ∀ t : Fin T, survivorProjectiveDrift ℱ f t = 0 := by
    intro t
    refine survivorProjectiveDrift_eq_zero_of_uniform_scale ℱ
      (fun s i _ ↦ hf_pos s i) t zero_lt_one fun i _ ↦ ?_
    rw [hf_eq, hf_eq, one_mul]
  have hι_log3 : ∀ t : Fin T, candidateImprovementDrift ℱ hℱ f t = Real.log 3 := by
    intro t
    have hC : (commonSurvivors ℱ t).Nonempty := by
      rw [hC_eq t]; exact hℱ t.castSucc
    rw [candidateImprovementDrift_of_nonempty ℱ hℱ f t hC, hmin_eq t.succ]
    have hinf_C : (commonSurvivors ℱ t).inf' hC (f t.succ) = (1 / 3 : ℝ) ^ t.val := by
      apply le_antisymm
      · have hmem : t.val ∈ commonSurvivors ℱ t := by
          rw [hC_eq t]
          exact Finset.mem_Icc.mpr ⟨Nat.zero_le _, le_rfl⟩
        calc (commonSurvivors ℱ t).inf' hC (f t.succ) ≤ f t.succ t.val :=
              Finset.inf'_le (f t.succ) hmem
          _ = (1 / 3 : ℝ) ^ t.val := hf_eq t.succ t.val
      · refine Finset.le_inf' hC (f t.succ) fun i hi ↦ ?_
        rw [hf_eq t.succ i]
        rw [hC_eq t] at hi
        exact pow_le_pow_of_le_one (by norm_num) (by norm_num) (Finset.mem_Icc.mp hi).2
    rw [hinf_C]
    have hsucc_val : t.succ.val = t.val + 1 := rfl
    rw [hsucc_val, pow_succ']
    have hpow_pos : 0 < (1 / 3 : ℝ) ^ t.val := pow_pos (by norm_num) t.val
    have hratio : ((1 / 3 : ℝ) ^ t.val) / ((1 / 3 : ℝ) * (1 / 3 : ℝ) ^ t.val) = 3 := by
      field_simp [ne_of_gt hpow_pos]
    rw [hratio]
  have hlog2_lt_log3 : Real.log 2 < Real.log 3 := Real.log_lt_log (by norm_num) (by norm_num)
  have htrig_all : ∀ t : Fin T,
      2 * varyingStepMin ℱ hℱ f t.succ < f t.succ (cache t.castSucc) := by
    intro t
    rw [hmin_eq t.succ, hf_eq]
    dsimp [cache]
    rw [pow_succ']
    have hpow_pos : 0 < (1 / 3 : ℝ) ^ t.val := pow_pos (by norm_num) t.val
    nlinarith
  have hexec : IsVaryingOnlineLazyCache ℱ hℱ f 2 1 cache := {
    init_mem := by simp [ℱ, c69aFamily, cache]
    init_approx := by rw [hmin_eq 0, hf_eq 0 (cache 0), one_mul]
    forced_reset := fun t hnot ↦ by
      exfalso
      apply hnot
      simp only [ℱ, c69aFamily, cache, Finset.mem_Icc]
      exact ⟨Nat.zero_le _, Nat.le_succ t.val⟩
    witness_reset := by
      intro t ht
      simp at ht
    cost_refresh := fun t _ _ ↦ by
      refine ⟨Finset.mem_Icc.mpr ⟨Nat.zero_le _, le_rfl⟩, ?_⟩
      rw [hmin_eq t.succ, hf_eq t.succ (cache t.succ), one_mul]
    lazy_keep := fun t _ _ hle ↦ by
      linarith [htrig_all t]
  }
  have hforced_empty : forcedResetSteps ℱ cache = ∅ := by
    ext t
    simp only [forcedResetSteps, Finset.mem_filter, Finset.mem_univ, true_and,
      Finset.notMem_empty, or_false, iff_false, not_not]
    exact Finset.mem_Icc.mpr ⟨Nat.zero_le _, Nat.le_succ t.val⟩
  have hforced_card : (forcedResetSteps ℱ cache).card = 0 := by
    rw [hforced_empty, Finset.card_empty]
  have hcost_univ : costDistortionSteps ℱ hℱ f 2 cache = Finset.univ := by
    ext t
    constructor
    · intro _; exact Finset.mem_univ t
    · intro _
      exact Finset.mem_filter.mpr ⟨Finset.mem_univ t,
        ⟨Finset.mem_Icc.mpr ⟨Nat.zero_le _, Nat.le_succ t.val⟩, htrig_all t⟩,
        Finset.notMem_empty t⟩
  have htotal : varyingTotalRecoveries ℱ hℱ f 2 cache = T + 1 := by
    unfold varyingTotalRecoveries
    rw [hforced_card, hcost_univ, Finset.card_univ, Fintype.card_fin]
    omega
  have hrstar11 : RStar 1 1 = 1 := by
    rw [RStar_one, div_one]
    have h1 : (1 : ℝ) = ((1 : ℕ) : ℝ) := by norm_num
    rw [h1, Nat.ceil_natCast]
  exact ⟨fun t i ↦ ⟨hf_eq t i, hf_pos t i⟩, hmono_ret, hmin_eq, hsurv_univ, hσ_zero, hι_log3,
    hlog2_lt_log3, hexec, hforced_card, hcost_univ, htotal, hrstar11⟩

end Theorem4CPart5

end AlayaFormal.SharedCost
