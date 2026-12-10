module

public import AlayaFormal.SharedCost.ParameterizedCone
public import Mathlib.Order.Interval.Finset.Nat
public import Mathlib.Tactic.Positivity

@[expose] public section

/-!
# Dynamic Support Cache, Minimax Lifecycle Recovery Identity, and Weight-Drift Lifetime

Formalizes Volume I §2.3 (Eq. 4.6, Theorem 4C(1)–(4), Eqs. 4.6a–4.6e), Volume III §D.8, and
Volume IV §3 tightness counterexamples (C53, C54(a)–(b), C56):
- **Eq. (4.6) & Theorem 4C(1)**: Instantaneous `C_τ` minimizer invariance across all `τ : ℝ`,
  stepwise projective drift `σ_t` (Eq. 4.6a), per-step positive global rescaling invariance,
  trajectory `α`-approximation preservation, and lazy recovery upper bound
  `R ≤ 1 + ⌊(∑_{t=1}^T σ_t) / log(α / β)⌋₊` (Eq. 4.6b).
- **Theorem 4C(2) & Counterexample C53**: Calculus-free residual contraction inequality (Eq. 4.6c),
  zero-initial-residual collapse (`r_0 = 0 → R = 1`), exact minimax integer recovery formula
  `RStar τ ε` (Eq. 4.6d), unconditional upper bound `R ≤ RStar τ ε`, refined instance bound, and
  explicit `(2M + 1)`-element matching integer lower-bound construction attaining `R = RStar τ ε`.
- **Theorem 4C(3) & Counterexamples C54(a)–(b), C56**: Pure incremental (`τ = 0`) dynamic-range
  tight bound `R ≤ 1 + max 1 ⌈log(r_0 / μ) / log(1 + ε)⌉₊` (Eq. 4.6e), `r_0 = μ` boundary witness
  showing `max 1` is indispensable, C54(a) geometric private chain forcing `N` recoveries,
  C54(b) non-monotone alternating `V_t` (`|U| = 2, τ = 1`) forcing `T + 1` recoveries, hard-budget
  joint gating under multiplicative headroom (`R ≤ RStar τ (min ε η)`) and violation gap `Δ_gap`
  (`r_k - r_{k+1} ≥ Δ_gap`, `R ≤ 1 + ⌊r_0 / Δ_gap⌋₊`), plus C56 exact integer attainment `R = m + 1`.
- **Theorem 4C(4)**: Static `UR / OE` certificate lifetime under zero-preserving weight drift
  (`α ↦ α e^Δ`, `Δ = log(λ_+ / λ_-)`), exact 2-singleton tightness, positive scale invariance when
  `λ_- = λ_+`, and multi-step maintenance-free lifetime under `∑_s Δ_s ≤ log(α_max / α_0)`.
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

end AlayaFormal.SharedCost
