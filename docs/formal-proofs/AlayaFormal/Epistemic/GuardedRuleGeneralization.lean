module

public import Mathlib.Analysis.SpecialFunctions.ExpDeriv
public import Mathlib.Analysis.SpecialFunctions.Log.Basic
public import Mathlib.Analysis.SpecialFunctions.Pow.Real
public import Mathlib.MeasureTheory.Measure.Lebesgue.Basic
public import Mathlib.Topology.Algebra.InfiniteSum.Basic
public import Mathlib.Topology.Algebra.InfiniteSum.Order
public import Mathlib.Topology.Algebra.InfiniteSum.Real
public import Mathlib.Data.Finset.Basic
public import Mathlib.Data.Finset.Card
public import Mathlib.Data.Fintype.BigOperators
public import Mathlib.Tactic.Linarith
public import Mathlib.Tactic.Ring
public import Mathlib.Tactic.FieldSimp
public import Mathlib.Tactic.Positivity
public import Mathlib.Probability.Moments.SubGaussian
public import Mathlib.Probability.Independence.Basic
public import Mathlib.Data.Finset.Lattice.Fold
public import Mathlib.Tactic.FinCases

@[expose] public section

/-!
# Guarded Candidate Rule Disclosure, Prefix-Code Kraft Generalization, and Hard-Safety Separation

Formalizes Volume IV §2.9 (**Proposition S.11(1)–(3)**, Eqs. S.8–S.9) and Volume III Part III
§H.5 (**Counterexamples C68(a)–(d)**):

The adaptive pathwise coverage-to-issuance theorem also proves Volume I Eq. (0.20).
Authorized syntactic certificates are separated from semantic countermodels; active refuters
are keyed by `(ScopeKey × RuleId)` and preserve surviving item identities under revocation.

1. **Proposition S.11(1) (Assumption-Disclosure Obligation, Deterministic Refutation Zero-Mask vs.
   Noisy Likelihood Retention, and Fourfold Single-Rule MDL Counterexamples C68(a)–(d))**:
   - Disclosed conditional claim `(θ_holds ω ∧ G ω) → ψ ω` is universally sound on `Ω_K`, whereas
     omitting an uncertified rule assumption upon observing `G ω` violates `(I-Faith)`.
   - Integer refutation counter `z_refute` increments strictly on deterministic contradictions
     `G x ∧ ¬ ψ x` (and source retraction restores "not currently refuted", never "proved true"),
     whereas noisy hypotheses with `p_θ(y) > 0` retain strictly positive weight after rare outcomes.
   - Counterexamples **C68(a)–(d)** separating single-rule MDL net compression from truth, resident
     size bounds, total multi-entity rule memory, and singleton recall coverage.
2. **Proposition S.11(2) (Prefix-Code Kraft Generalization Bound Eq. S.8 & Rare-Guard Conditional
   Error Amplification Eq. S.9)**:
   - First-principles i.i.d. zero-empirical-error probability `(1 - R θ)^n`, single-hypothesis
     exponential bound `(1 - R θ)^n ≤ exp(-n R θ) < exp(-n ε_θ) = δ · 2^(-L θ)`, and union-bound
     simultaneous generalization `R θ ≤ min 1 ((L θ · ln 2 + ln(1/δ)) / n)` for both finite
     subfamilies `Finset Θ` and countable `ℕ`-indexed families (`tsum` and partial sums).
   - Trigger-domain conditional error identity `P(¬ ψ | G) = R / ρ = min 1 (R / ρ) ≤ min 1 (R_ub / ρ)`
     (Eq. S.9) and **Counterexample C68(d)** (`R = ρ < ε` with `P(¬ ψ | G) = 1`).
3. **Proposition S.11(3) (Hard Safety Feasibility Separation from Weighted Penalty Objective)**:
   - Pairwise penalty separation is accompanied by C70(d)'s safe zero-cost unknown decision,
     the exact finite global safe-infimum equivalence, and the bounded-gap/risk-floor sufficient
     penalty for safety. A pairwise comparison alone makes no global-optimality claim.
   - IID product-law theorems derive both zero-error S.8 and the nonzero-error one-sided
     Hoeffding/Kraft bound, including the empirical positive-guard lower-confidence consequence.
(Cohesive end-to-end formalization of Proposition S.11(1)–(3) and Counterexamples C68(a)–(d) in one
isolated namespace accounts for >500 lines.)
-/

namespace AlayaFormal.Epistemic.GuardedRuleGeneralization

open scoped BigOperators NNReal

/-- Eq. (0.20), pathwise. All inputs may depend on the entire sampled adaptive history;
no independence or nonadaptive-query assumption is hidden in the event inclusion. -/
theorem coverage_false_issuance_subset {Sample World : Type*}
    (T : ℕ) (truth : Sample → World) (Ω envelope : Sample → ℕ → Set World)
    (query : Sample → ℕ → World → Prop) (issued : Sample → ℕ → Prop)
    (outer : ∀ s t, t ≤ T → Ω s t ⊆ envelope s t)
    (gate : ∀ s t, t ≤ T → issued s t →
      (envelope s t).Nonempty ∧ ∀ w ∈ envelope s t, query s t w) :
    {s | ∃ t ≤ T, issued s t ∧ ¬ query s t (truth s)} ⊆
      {s | ∃ t ≤ T, truth s ∉ Ω s t} := by
  rintro s ⟨t, ht, hi, hfalse⟩
  exact ⟨t, ht, fun hw ↦ hfalse ((gate s t ht hi).2 _ (outer s t ht hw))⟩

/-- Eq. (0.20), probability risk transfer, directly from the actual trajectory events. -/
theorem coverage_to_issuance_risk_transfer {Sample World : Type*} [MeasurableSpace Sample]
    (P : MeasureTheory.Measure Sample) (T : ℕ) (truth : Sample → World)
    (Ω envelope : Sample → ℕ → Set World) (query : Sample → ℕ → World → Prop)
    (issued : Sample → ℕ → Prop)
    (outer : ∀ s t, t ≤ T → Ω s t ⊆ envelope s t)
    (gate : ∀ s t, t ≤ T → issued s t →
      (envelope s t).Nonempty ∧ ∀ w ∈ envelope s t, query s t w) :
    P {s | ∃ t ≤ T, issued s t ∧ ¬ query s t (truth s)} ≤
      P {s | ∃ t ≤ T, truth s ∉ Ω s t} :=
  MeasureTheory.measure_mono (coverage_false_issuance_subset T truth Ω envelope query issued outer gate)

/-- Nonempty outer domains do not establish true-world coverage: for the singleton
envelope `{false}`, issuing `w=false` fails exactly on the lost true-world outcome `true`.
Thus Eq. (0.20) can be tight, even though its universal issuance gate is satisfied. -/
theorem coverage_transfer_tight_boolean_witness :
    ({false} : Set Bool).Nonempty ∧
      (∀ w ∈ ({false} : Set Bool), w = false) ∧
      {s : Bool | ¬ s = false} = {true} ∧
      {s : Bool | s ∉ ({false} : Set Bool)} = {true} := by
  refine ⟨⟨false, rfl⟩, fun _ h ↦ h, ?_, ?_⟩ <;>
    ext s <;> cases s <;> simp

/-! ## Part 1A: Proposition S.11(1) — Guarded Rule Assumption Disclosure vs. Unconditional Issuance -/

/-- World-domain soundness predicate (`(I-Faith)` semantic entailment across `Ω_K`). -/
def SoundOn {Ω : Type*} (Ω_K : Set Ω) (claim : Ω → Prop) : Prop :=
  ∀ ω ∈ Ω_K, claim ω

/-- Open-history guarded universal candidate rule `θ : ∀ x, G(ω, x) → ψ(ω, x)`. -/
structure GuardedCandidateRule (Ω X : Type*) where
  guard : Ω → X → Prop
  consequent : Ω → X → Prop

/-- World-level truth of the universal guarded rule `θ` at world `ω`. -/
def GuardedCandidateRule.holdsAt {Ω X : Type*} (θ : GuardedCandidateRule Ω X) (ω : Ω) : Prop :=
  ∀ x : X, θ.guard ω x → θ.consequent ω x

/-- Semantic validity on the compatible domain. This legacy predicate name does not
assert availability of an authorized syntactic certificate; that has its own structure below. -/
def GuardedCandidateRule.CertifiedOn {Ω X : Type*} (θ : GuardedCandidateRule Ω X)
    (Ω_K : Set Ω) : Prop :=
  ∀ ω ∈ Ω_K, θ.holdsAt ω

/-- Syntactic authorization is additional evidence, not the negation of semantic validity. -/
structure AuthorizedRuleCertificate {Ω X : Type*} (θ : GuardedCandidateRule Ω X)
    (Ω_K : Set Ω) (Certificate : Type*) where
  authorized : Certificate → Prop
  sound : ∀ c, authorized c → θ.CertifiedOn Ω_K

theorem semantic_countermodel_excludes_authorized_certificate {Ω X Certificate : Type*}
    (θ : GuardedCandidateRule Ω X) (Ω_K : Set Ω)
    (cert : AuthorizedRuleCertificate θ Ω_K Certificate)
    (countermodel : ∃ w ∈ Ω_K, ∃ x, θ.guard w x ∧ ¬ θ.consequent w x) :
    ¬ ∃ c, cert.authorized c := by
  rintro ⟨c, hc⟩
  obtain ⟨w, hw, x, hg, hp⟩ := countermodel
  exact hp (cert.sound c hc w hw x hg)

/-- Non-vacuous separation: a semantically true guarded rule can lack any authorized
syntactic certificate. Both its world domain and its guard are inhabited. -/
theorem absent_certificate_does_not_imply_countermodel :
    ∃ (θ : GuardedCandidateRule Bool Unit) (C : Set Bool)
      (cert : AuthorizedRuleCertificate θ C Unit),
      C.Nonempty ∧ (∃ w ∈ C, ∃ x, θ.guard w x) ∧
      (¬ ∃ c, cert.authorized c) ∧ θ.CertifiedOn C := by
  let θ : GuardedCandidateRule Bool Unit := ⟨fun _ _ ↦ True, fun w _ ↦ w = true⟩
  exact ⟨θ, {true}, ⟨fun _ ↦ False, fun _ h ↦ h.elim⟩,
    ⟨true, rfl⟩, ⟨true, rfl, (), trivial⟩, by simp, fun _ hw _ _ ↦ hw⟩

/-- Scope and rule identity jointly own the active item set. An item may refute several
overlapping scopes; revocation removes that item, never a whole rule or scope bucket. -/
def activeRefuters {ScopeKey RuleId Item : Type*}
    (active : Set Item) (refutes : ScopeKey × RuleId → Item → Prop)
    (key : ScopeKey × RuleId) : Set Item := {i | i ∈ active ∧ refutes key i}

theorem refuter_revocation_preserves_distinct_items {ScopeKey RuleId Item : Type*}
    (active : Set Item) (refutes : ScopeKey × RuleId → Item → Prop)
    (key : ScopeKey × RuleId) (revoked survivor : Item)
    (hneq : survivor ≠ revoked) (hsurv : survivor ∈ activeRefuters active refutes key) :
    survivor ∈ activeRefuters (active \ {revoked}) refutes key :=
  ⟨⟨hsurv.1, hneq⟩, hsurv.2⟩

theorem overlapping_scopes_keep_surviving_refuter :
    let active : Set Bool := Set.univ
    let refutes : Bool × Unit → Bool → Prop := fun _ _ ↦ True
    false ∈ activeRefuters active refutes (false, ()) ∧
      false ∈ activeRefuters active refutes (true, ()) ∧
      true ∈ activeRefuters (active \ {false}) refutes (false, ()) ∧
      true ∈ activeRefuters (active \ {false}) refutes (true, ()) := by
  simp [activeRefuters]

/-- Assumption-disclosed conditional claim `(θ_holds ω ∧ G(ω, x)) → ψ(ω, x)` at instance `x`. -/
def GuardedCandidateRule.disclosedClaim {Ω X : Type*} (θ : GuardedCandidateRule Ω X)
    (x : X) (ω : Ω) : Prop :=
  (θ.holdsAt ω ∧ θ.guard ω x) → θ.consequent ω x

/-- **Proposition S.11(1a-i)**: Issuing the assumption-disclosed conditional claim
`(θ.holdsAt ω ∧ θ.guard ω x) → θ.consequent ω x` is universally sound across every compatible
world domain `Ω_K`, whereas unconditional `θ.consequent · x` is sound once `θ` is certified on
`Ω_K` and `θ.guard · x` holds across `Ω_K`. -/
theorem prop_s11_1_disclosed_claim_sound {Ω X : Type*} (θ : GuardedCandidateRule Ω X)
    (Ω_K : Set Ω) (x : X) :
    SoundOn Ω_K (θ.disclosedClaim x) ∧
      (θ.CertifiedOn Ω_K → SoundOn Ω_K (fun ω ↦ θ.guard ω x) →
        SoundOn Ω_K (fun ω ↦ θ.consequent ω x)) := by
  refine ⟨fun ω _ h ↦ h.1 x h.2, fun hcert hguard ω hω ↦ hcert ω hω x (hguard ω hω)⟩

/-- **Proposition S.11(1a-ii)**: If candidate rule `θ` is semantically invalid on `Ω_K`
(`¬ θ.CertifiedOn Ω_K`, stronger than lacking a syntactic certificate), there exist
a compatible world `ω ∈ Ω_K` and an instance `x : X` where
the guard fires (`θ.guard ω x`) while `θ.consequent ω x` is false; hence issuing unconditional
`ψ` upon observing `G` violates `(I-Faith)` on the nonempty guard-verified fiber
`{ω' ∈ Ω_K | θ.guard ω' x}` and excludes `ω` from every `ψ`-stamped domain `Ω_stamped`. -/
theorem prop_s11_1_uncertified_unconditional_violates_ifaith {Ω X : Type*}
    (θ : GuardedCandidateRule Ω X) (Ω_K : Set Ω) (h_uncert : ¬ θ.CertifiedOn Ω_K) :
    ∃ x : X, ∃ ω ∈ Ω_K,
      θ.guard ω x ∧ ¬ θ.consequent ω x ∧
      ¬ SoundOn {ω' ∈ Ω_K | θ.guard ω' x} (fun ω' ↦ θ.consequent ω' x) ∧
      ∀ Ω_stamped : Set Ω, Ω_stamped ⊆ {ω' | θ.consequent ω' x} →
        ¬ ({ω' ∈ Ω_K | θ.guard ω' x} ⊆ Ω_stamped) := by
  unfold GuardedCandidateRule.CertifiedOn GuardedCandidateRule.holdsAt at h_uncert
  push Not at h_uncert
  rcases h_uncert with ⟨ω, hω, x, hG, hnotψ⟩
  exact ⟨x, ω, hω, hG, hnotψ, fun hsound ↦ hnotψ (hsound ω ⟨hω, hG⟩),
    fun Ω_stamped hsub hfaith ↦ hnotψ (hsub (hfaith ⟨hω, hG⟩))⟩

/-- **Proposition S.11(1a-iii) (Direct World-Predicate Form)**: Given `G ψ θ_holds : Ω → Prop`
where `θ_holds ω` entails `G ω → ψ ω`, if `Ω_K` admits a counterexample `∃ ω ∈ Ω_K, G ω ∧ ¬ ψ ω`,
then `(θ_holds ω ∧ G ω) → ψ ω` remains universally sound on `Ω_K`, whereas unconditional issuance
`G ω → ψ ω` fails `(I-Faith)` on `Ω_K`. -/
theorem prop_s11_1_world_disclosure_vs_unconditional {Ω : Type*} (Ω_K : Set Ω)
    (G ψ θ_holds : Ω → Prop) (h_rule : ∀ ω : Ω, θ_holds ω → G ω → ψ ω)
    (h_uncert : ∃ ω ∈ Ω_K, G ω ∧ ¬ ψ ω) :
    SoundOn Ω_K (fun ω ↦ (θ_holds ω ∧ G ω) → ψ ω) ∧
      ¬ SoundOn Ω_K (fun ω ↦ G ω → ψ ω) ∧
      ∃ ω ∈ Ω_K, G ω ∧ ¬ ψ ω ∧ ¬ θ_holds ω := by
  rcases h_uncert with ⟨ω₀, hω₀, hG₀, hnψ₀⟩
  refine ⟨fun ω _ h ↦ h_rule ω h.1 h.2, fun hall ↦ hnψ₀ (hall ω₀ hω₀ hG₀), ?_⟩
  exact ⟨ω₀, hω₀, hG₀, hnψ₀, fun hθ ↦ hnψ₀ (h_rule ω₀ hθ hG₀)⟩

/-! ## Part 1B: Proposition S.11(1) — Deterministic Zero-Mask Refutation vs. Noisy Rule Retention -/

/-- Boolean indicator of a verified deterministic contradiction `G x ∧ ¬ ψ x`. -/
def isDetContradiction {X : Type*} (G ψ : X → Bool) (x : X) : Bool :=
  G x && !ψ x

/-- Single-observation increment of deterministic refutation counter `z_refute`. -/
def zRefuteObserve {X : Type*} (G ψ : X → Bool) (z : ℕ) (x : X) : ℕ :=
  if isDetContradiction G ψ x then z + 1 else z

/-- Single-source retraction update of deterministic refutation counter `z_refute`. -/
def zRefuteRetract {X : Type*} (G ψ : X → Bool) (z : ℕ) (x : X) : ℕ :=
  if isDetContradiction G ψ x then z - 1 else z

/-- Active deterministic refutation count over a list of currently active verified observations. -/
def zRefuteActive {X : Type*} (G ψ : X → Bool) (active : List X) : ℕ :=
  active.countP (isDetContradiction G ψ)

/-- Zero-mask multiplier induced by `z_refute`: `1` if unrefuted (`z = 0`), `0` if refuted (`z > 0`). -/
def detZeroMask (z : ℕ) : ℝ :=
  if z = 0 then 1 else 0

/-- **Proposition S.11(1b-i)**: `z_refute` increments if and only if a verified deterministic
contradiction `G x = true ∧ ψ x = false` occurs, and zero-masks the deterministic rule iff at
least one active observation witnesses `G x = true ∧ ψ x = false`. -/
theorem prop_s11_1_zRefute_increments_iff_contradiction {X : Type*} (G ψ : X → Bool)
    (z : ℕ) (x : X) (active : List X) :
    (zRefuteObserve G ψ z x = z + 1 ↔ (G x = true ∧ ψ x = false)) ∧
    (zRefuteObserve G ψ z x = z ↔ ¬ (G x = true ∧ ψ x = false)) ∧
    (0 < zRefuteActive G ψ active ↔ ∃ y ∈ active, G y = true ∧ ψ y = false) ∧
    (detZeroMask (zRefuteActive G ψ active) = 0 ↔ ∃ y ∈ active, G y = true ∧ ψ y = false) := by
  have h_ind : ∀ y : X, isDetContradiction G ψ y = true ↔ (G y = true ∧ ψ y = false) :=
    fun y ↦ by simp [isDetContradiction]
  have hpos : 0 < zRefuteActive G ψ active ↔ ∃ y ∈ active, G y = true ∧ ψ y = false := by
    simp [zRefuteActive, List.countP_pos_iff, h_ind]
  refine ⟨?_, ?_, hpos, ?_⟩
  · unfold zRefuteObserve
    by_cases hc : isDetContradiction G ψ x = true
    · simp [hc, (h_ind x).mp hc]
    · have hnc : ¬ (G x = true ∧ ψ x = false) := fun h ↦ hc ((h_ind x).mpr h)
      simp [hc, hnc]
  · unfold zRefuteObserve
    by_cases hc : isDetContradiction G ψ x = true
    · simp [hc, (h_ind x).mp hc]
    · have hnc : ¬ (G x = true ∧ ψ x = false) := fun h ↦ hc ((h_ind x).mpr h)
      simp [hc, hnc]
  · unfold detZeroMask
    by_cases hz : zRefuteActive G ψ active = 0
    · simp [hz, ← hpos]
    · simp [hz, hpos.mp (Nat.pos_of_ne_zero hz)]

/-- **Proposition S.11(1b-ii) (Retraction Restores Unrefuted Status, Not Universal Truth)**:
Retracting a refuting observation exactly reverses the `z_refute` increment (returning `z = 1` to
`z = 0`, i.e. "not currently refuted"), yet `zRefuteActive = 0` after retraction does NOT certify
universal rule truth `∀ x, G x = true → ψ x = true`. -/
theorem prop_s11_1_retract_restores_unrefuted_not_truth :
    (∀ {X : Type*} (G ψ : X → Bool) (z : ℕ) (x : X),
      zRefuteRetract G ψ (zRefuteObserve G ψ z x) x = z) ∧
    ∃ (G ψ : Bool → Bool) (active_after_retract : List Bool) (x_retracted : Bool),
      zRefuteObserve G ψ 0 x_retracted = 1 ∧
      zRefuteRetract G ψ (zRefuteObserve G ψ 0 x_retracted) x_retracted = 0 ∧
      zRefuteActive G ψ active_after_retract = 0 ∧
      ¬ (∀ x : Bool, G x = true → ψ x = true) := by
  refine ⟨fun G ψ z x ↦ ?_, ?_⟩
  · unfold zRefuteObserve zRefuteRetract
    by_cases hc : isDetContradiction G ψ x = true <;> simp [hc]
  · refine ⟨fun _ ↦ true, fun b ↦ !b, [false], true, rfl, rfl, rfl, ?_⟩
    intro hall
    have h := hall true rfl
    revert h; decide

/-- Finite-support normalized Bayes posterior after observing outcome `y` under likelihood `p`. -/
noncomputable def noisyBayesPosterior {Θ Y : Type*} (H : Finset Θ) (w : Θ → ℝ)
    (p : Θ → Y → ℝ) (y : Y) (θ : Θ) : ℝ :=
  (w θ * p θ y) / ∑ θ' ∈ H, w θ' * p θ' y

/-- **Proposition S.11(1b-iii) (Noisy Rule Positive-Likelihood Retention)**:
Unlike deterministic zero-mask exclusion, any noisy hypothesis `θ` with positive prior `0 < w θ`
and positive outcome likelihood `0 < p θ y` retains strictly positive unnormalized weight (across
single and multi-step rare observations) and strictly positive normalized Bayes posterior. -/
theorem prop_s11_1_noisy_positive_likelihood_retains_weight {Θ Y : Type*}
    (H : Finset Θ) (w : Θ → ℝ) (p : Θ → Y → ℝ) {θ : Θ} (hθ : θ ∈ H) (hw_pos : 0 < w θ)
    (hw_nn : ∀ θ' ∈ H, 0 ≤ w θ') (y : Y) (hp_pos : 0 < p θ y)
    (hp_nn : ∀ θ' ∈ H, 0 ≤ p θ' y) (ys : List Y) (hys_pos : ∀ y' ∈ ys, 0 < p θ y') :
    0 < w θ * p θ y ∧
      0 < noisyBayesPosterior H w p y θ ∧
      0 < ys.foldl (fun acc y' ↦ acc * p θ y') (w θ) := by
  have hprod_pos : 0 < w θ * p θ y := mul_pos hw_pos hp_pos
  have hZ_pos : 0 < ∑ θ' ∈ H, w θ' * p θ' y :=
    lt_of_lt_of_le hprod_pos
      (Finset.single_le_sum (fun θ' hθ' ↦ mul_nonneg (hw_nn θ' hθ') (hp_nn θ' hθ')) hθ)
  have hfold : ∀ (l : List Y) (acc : ℝ), 0 < acc → (∀ y' ∈ l, 0 < p θ y') →
      0 < l.foldl (fun a y' ↦ a * p θ y') acc := by
    intro l
    induction l with
    | nil => intro acc hacc _; exact hacc
    | cons hd tl ih =>
      intro acc hacc hall
      exact ih (acc * p θ hd) (mul_pos hacc (hall hd List.mem_cons_self))
        (fun y' hy' ↦ hall y' (List.mem_cons_of_mem hd hy'))
  exact ⟨hprod_pos, div_pos hprod_pos hZ_pos, hfold ys (w θ) hw_pos hys_pos⟩

/-! ## Part 1C: Fourfold Single-Rule MDL Counterexamples C68(a)–(d) -/

/-- Constant-zero history `(0, 0)^n` for **Counterexample C68(a)**. -/
def c68aHistory (n : ℕ) : List (ℕ × ℕ) :=
  List.replicate n (0, 0)

/-- Candidate rule `y = 0` vs. candidate rule `y = x` for **Counterexample C68(a)**. -/
def c68aRuleZero : ℕ → ℕ := fun _ ↦ 0
def c68aRuleId : ℕ → ℕ := fun x ↦ x

/-- **Counterexample C68(a) (Net Compression ≠ Truth)**:
On `(0, 0)^n`, rules `y = 0` and `y = x` both achieve `0` empirical residual errors and identical
short code length `c_rule` (yielding positive net savings `c_rule < n * b_rec`), yet make opposite
predictions at `x = 1`. -/
theorem c68a_net_compression_not_truth (n c_rule b_rec : ℕ) (hsave : c_rule < n * b_rec) :
    (c68aHistory n).countP (fun p ↦ p.2 != c68aRuleZero p.1) = 0 ∧
    (c68aHistory n).countP (fun p ↦ p.2 != c68aRuleId p.1) = 0 ∧
    0 < n * b_rec - c_rule ∧
    c68aRuleZero 1 ≠ c68aRuleId 1 := by
  have h0 : ∀ p ∈ c68aHistory n, (p.2 != c68aRuleZero p.1) = false := by
    intro p hp; rw [c68aHistory, List.mem_replicate] at hp; rcases hp with ⟨_, rfl⟩; rfl
  have h1 : ∀ p ∈ c68aHistory n, (p.2 != c68aRuleId p.1) = false := by
    intro p hp; rw [c68aHistory, List.mem_replicate] at hp; rcases hp with ⟨_, rfl⟩; rfl
  refine ⟨List.countP_eq_zero.mpr (by intro p hp; simp [h0 p hp]),
    List.countP_eq_zero.mpr (by intro p hp; simp [h1 p hp]), Nat.sub_pos_of_lt hsave, by decide⟩

/-- A syntactic 1-predicate set-membership guard `x ∈ S` wrapping an explicit lookup table `S`. -/
structure SetMembershipGuard (α : Type*) where
  literalCount : ℕ := 1
  table : Finset α

/-- **Counterexample C68(b) (Short Guard Syntax ≠ Bounded Resident Size)**:
For every target resident table size `M : ℕ`, a single-predicate set-membership guard (`1` literal)
can wrap an explicit lookup table of cardinality `M` (and `M + 1 > M`). -/
theorem c68b_short_guard_unbounded_resident_table (M : ℕ) :
    ∃ G : SetMembershipGuard ℕ, G.literalCount = 1 ∧ G.table.card = M ∧
      ∃ G' : SetMembershipGuard ℕ, G'.literalCount = 1 ∧ M < G'.table.card := by
  refine ⟨{ literalCount := 1, table := Finset.range M }, rfl, Finset.card_range M,
    { literalCount := 1, table := Finset.range (M + 1) }, rfl, ?_⟩
  rw [Finset.card_range]
  exact Nat.lt_succ_self M

/-- **Counterexample C68(c) (Per-Rule Net Compression ≠ Bounded Total Rule Memory, Plus Shared
Double-Counting)**:
If `N` disjoint entities each replace `100` repeated `b_rec`-bit records by an entity-specific
`c_rule`-bit rule (`0 < c_rule < 100 * b_rec`), every individual rule achieves positive net savings
`0 < 100 * b_rec - c_rule`, yet total resident rule memory is `N * c_rule = Θ(N)` (exceeding any
fixed cap `M_cap`); moreover, `k ≥ 2` rules sharing one `s`-bit savings block overcount union
savings (`s < k * s`). -/
theorem c68c_per_rule_compression_linear_total_memory (c_rule b_rec M_cap : ℕ)
    (hc_pos : 0 < c_rule) (hsave : c_rule < 100 * b_rec) :
    (∀ N : ℕ, (∀ _i : Fin N, 0 < 100 * b_rec - c_rule) ∧
      (∑ _i : Fin N, c_rule) = N * c_rule) ∧
    (∃ N : ℕ, M_cap < ∑ _i : Fin N, c_rule) ∧
    (∀ k s : ℕ, 2 ≤ k → 0 < s → s < k * s) := by
  refine ⟨fun N ↦ ⟨fun _ ↦ Nat.sub_pos_of_lt hsave, ?_⟩, ⟨M_cap + 1, ?_⟩, fun k s hk hs ↦ ?_⟩
  · simp [Finset.sum_const, Finset.card_univ, Fintype.card_fin]
  · simp only [Finset.sum_const, Finset.card_univ, Fintype.card_fin, smul_eq_mul]
    calc M_cap < M_cap + 1 := Nat.lt_succ_self M_cap
      _ = (M_cap + 1) * 1 := (Nat.mul_one _).symm
      _ ≤ (M_cap + 1) * c_rule := Nat.mul_le_mul_left (M_cap + 1) hc_pos
  · calc s = 1 * s := (Nat.one_mul s).symm
      _ < k * s := Nat.mul_lt_mul_of_pos_right (lt_of_lt_of_le Nat.one_lt_two hk) hs

/-- MDL-threshold pruning operator that drops keys with occurrence multiplicity `< 2` (singletons). -/
def pruneIncompressibleSingletons {K V : Type*} (mult : K → ℕ) (db : K → V) (k : K) : Option V :=
  if 2 ≤ mult k then some (db k) else none

/-- **Counterexample C68(d) Part 1 (Incompressible Rare Singleton Fact ≠ Noise)**:
A singleton fact (`mult k_rare = 1`, raw cost `b_fact` bits, rule wrapper cost `c_hdr + b_fact`
bits with `0 < c_hdr`) has strictly negative net rule compression, yet dropping singletons destroys
exact recall on `k_rare` and collapses distinct databases `db₁ k_rare ≠ db₂ k_rare`. -/
theorem c68d_incompressible_singleton_drop_breaks_recall {K V : Type*} [DecidableEq K]
    (k_rare : K) (v₁ v₂ : V) (hne : v₁ ≠ v₂) (b_fact c_hdr : ℕ) (hhdr : 0 < c_hdr) :
    ((b_fact : ℤ) - ((c_hdr + b_fact : ℕ) : ℤ) < 0) ∧
    ∃ (mult : K → ℕ) (db₁ db₂ : K → V),
      mult k_rare = 1 ∧
      db₁ k_rare ≠ db₂ k_rare ∧
      pruneIncompressibleSingletons mult db₁ = pruneIncompressibleSingletons mult db₂ ∧
      pruneIncompressibleSingletons mult db₁ k_rare = none := by
  refine ⟨by omega, fun k ↦ if k = k_rare then 1 else 100,
    fun _ ↦ v₁, fun k ↦ if k = k_rare then v₂ else v₁, by simp, by simpa using hne, ?_, ?_⟩
  · funext k
    by_cases hk : k = k_rare <;> simp [pruneIncompressibleSingletons, hk]
  · simp [pruneIncompressibleSingletons]

/-! ## Part 2A: Proposition S.11(2) — Prefix-Code Kraft Generalization Bound (Eq. S.8) -/

/-- Per-hypothesis Kraft generalization threshold `ε_θ = (L(θ) ln 2 + ln(1/δ)) / n`. -/
noncomputable def kraftThreshold (L_θ δ : ℝ) (n : ℕ) : ℝ :=
  (L_θ * Real.log 2 + Real.log (1 / δ)) / (n : ℝ)

/-- Clipped generalization upper bound `min(1, (L(θ) ln 2 + ln(1/δ)) / n)` (Eq. S.8). -/
noncomputable def kraftGeneralizationBound (L_θ δ : ℝ) (n : ℕ) : ℝ :=
  min 1 (kraftThreshold L_θ δ n)

/-- True single-draw error probability `R(θ)` under discrete sample distribution `D`. -/
def trueErrRate {Θ Z : Type*} [Fintype Z] (D : Z → ℝ) (err : Θ → Z → Bool) (θ : Θ) : ℝ :=
  ∑ z : Z, if err θ z then D z else 0

/-- Product probability weight of an `n`-sample i.i.d. draw `xs : Fin n → Z`. -/
def iidSampleWeight {Z : Type*} (D : Z → ℝ) {n : ℕ} (xs : Fin n → Z) : ℝ :=
  ∏ i : Fin n, D (xs i)

/-- Exact probability mass of observing zero empirical errors across `n` i.i.d. draws from `D`. -/
def iidZeroErrProb {Θ Z : Type*} [Fintype Z] (D : Z → ℝ) (err : Θ → Z → Bool)
    (n : ℕ) (θ : Θ) : ℝ :=
  ∑ xs : Fin n → Z, if (∀ i : Fin n, err θ (xs i) = false) then iidSampleWeight D xs else 0

/-- **Proposition S.11(2a-0) (First-Principles i.i.d. Zero-Empirical-Error Probability)**:
For any finite probability distribution `D` on `Z` (`∀ z, 0 ≤ D z`, `∑ z, D z = 1`), the true error
rate satisfies `0 ≤ R(θ) ≤ 1` and the `n`-sample i.i.d. zero-empirical-error probability equals
`(1 - R(θ)) ^ n`. -/
theorem prop_s11_2_iid_zero_empirical_error_prob {Θ Z : Type*} [Fintype Z]
    (D : Z → ℝ) (hD_nn : ∀ z : Z, 0 ≤ D z) (hD_sum : ∑ z : Z, D z = 1)
    (err : Θ → Z → Bool) (n : ℕ) (θ : Θ) :
    (0 ≤ trueErrRate D err θ ∧ trueErrRate D err θ ≤ 1) ∧
      iidZeroErrProb D err n θ = (1 - trueErrRate D err θ) ^ n := by
  have hpart : (∑ z : Z, if err θ z = false then D z else 0) + trueErrRate D err θ = 1 := by
    unfold trueErrRate
    rw [← Finset.sum_add_distrib, ← hD_sum]
    refine Finset.sum_congr rfl fun z _ ↦ ?_
    cases err θ z <;> simp
  have hR_nn : 0 ≤ trueErrRate D err θ :=
    Finset.sum_nonneg fun z _ ↦ by split_ifs <;> [exact hD_nn z; exact le_rfl]
  have h1R_nn : 0 ≤ ∑ z : Z, if err θ z = false then D z else 0 :=
    Finset.sum_nonneg fun z _ ↦ by split_ifs <;> [exact hD_nn z; exact le_rfl]
  refine ⟨⟨hR_nn, by linarith⟩, ?_⟩
  unfold iidZeroErrProb iidSampleWeight
  have hterm : ∀ xs : Fin n → Z,
      (if (∀ i : Fin n, err θ (xs i) = false) then ∏ i : Fin n, D (xs i) else 0) =
        ∏ i : Fin n, (if err θ (xs i) = false then D (xs i) else 0) := by
    intro xs
    split_ifs with hall
    · refine Finset.prod_congr rfl fun i _ ↦ ?_
      have hi := hall i
      split_ifs; rfl
    · simp only [Classical.not_forall] at hall
      rcases hall with ⟨i₀, hi₀⟩
      symm
      refine Finset.prod_eq_zero (Finset.mem_univ i₀) ?_
      split_ifs; rfl
  simp_rw [hterm]
  rw [← Fintype.prod_sum (fun (_ : Fin n) (z : Z) ↦ if err θ z = false then D z else 0)]
  simp only [Finset.prod_const, Finset.card_univ, Fintype.card_fin]
  congr 1; linarith

lemma one_sub_pow_le_exp_neg_mul {r : ℝ} (_hr₀ : 0 ≤ r) (hr₁ : r ≤ 1) (n : ℕ) :
    (1 - r) ^ n ≤ Real.exp (-(n : ℝ) * r) := by
  induction n with
  | zero => simp
  | succ k ih =>
    have h1 : 1 - r ≤ Real.exp (-r) := by linarith [Real.add_one_le_exp (-r)]
    have hnn : 0 ≤ 1 - r := by linarith
    calc (1 - r) ^ (k + 1)
        = (1 - r) ^ k * (1 - r) := pow_succ (1 - r) k
      _ ≤ Real.exp (-(k : ℝ) * r) * Real.exp (-r) :=
          mul_le_mul ih h1 hnn (le_of_lt (Real.exp_pos _))
      _ = Real.exp (-(k : ℝ) * r + -r) := (Real.exp_add _ _).symm
      _ = Real.exp (-((k + 1 : ℕ) : ℝ) * r) := by push_cast; ring_nf

lemma exp_neg_mul_kraftThreshold (L_θ : ℝ) {δ : ℝ} (hδ₀ : 0 < δ) {n : ℕ} (hn : 1 ≤ n) :
    Real.exp (-(n : ℝ) * kraftThreshold L_θ δ n) = δ * (2 : ℝ) ^ (-L_θ) := by
  have hn_pos : (0 : ℝ) < (n : ℝ) := Nat.cast_pos.mpr (Nat.lt_of_lt_of_le Nat.zero_lt_one hn)
  have hn_ne : (n : ℝ) ≠ 0 := ne_of_gt hn_pos
  have hexp_arg : -(n : ℝ) * kraftThreshold L_θ δ n = -Real.log (1 / δ) + (-L_θ * Real.log 2) := by
    unfold kraftThreshold
    field_simp [hn_ne]
    ring
  have hδ_exp : Real.exp (-Real.log (1 / δ)) = δ := by
    rw [Real.exp_neg, Real.exp_log (div_pos zero_lt_one hδ₀), one_div, inv_inv]
  have h2_exp : Real.exp (-L_θ * Real.log 2) = (2 : ℝ) ^ (-L_θ) := by
    rw [Real.rpow_def_of_pos (by norm_num : (0 : ℝ) < 2)]
    congr 1
    ring
  rw [hexp_arg, Real.exp_add, hδ_exp, h2_exp]

/-- **Proposition S.11(2a-i) (Single-Hypothesis Exponential Chain)**:
Whenever `R(θ) > ε_θ`, `(1 - R θ)^n ≤ exp(-n R θ) < exp(-n ε_θ) = δ · 2^(-L θ)`. -/
theorem prop_s11_2_single_hypothesis_exp_bound (L_θ R_θ δ : ℝ) (n : ℕ)
    (hR₀ : 0 ≤ R_θ) (hR₁ : R_θ ≤ 1) (hn : 1 ≤ n) (hδ₀ : 0 < δ)
    (hbad : kraftThreshold L_θ δ n < R_θ) :
    (1 - R_θ) ^ n ≤ Real.exp (-(n : ℝ) * R_θ) ∧
      Real.exp (-(n : ℝ) * R_θ) < Real.exp (-(n : ℝ) * kraftThreshold L_θ δ n) ∧
      Real.exp (-(n : ℝ) * kraftThreshold L_θ δ n) = δ * (2 : ℝ) ^ (-L_θ) ∧
      (1 - R_θ) ^ n < δ * (2 : ℝ) ^ (-L_θ) := by
  have hn_pos : (0 : ℝ) < (n : ℝ) := Nat.cast_pos.mpr (Nat.lt_of_lt_of_le Nat.zero_lt_one hn)
  have h1 := one_sub_pow_le_exp_neg_mul hR₀ hR₁ n
  have hmul : (n : ℝ) * kraftThreshold L_θ δ n < (n : ℝ) * R_θ :=
    mul_lt_mul_of_pos_left hbad hn_pos
  have h2 : Real.exp (-(n : ℝ) * R_θ) < Real.exp (-(n : ℝ) * kraftThreshold L_θ δ n) :=
    Real.exp_lt_exp.mpr (by linarith)
  have h3 := exp_neg_mul_kraftThreshold L_θ hδ₀ hn
  exact ⟨h1, h2, h3, lt_of_le_of_lt h1 (h3 ▸ h2)⟩

/-- **Proposition S.11(2a-ii) (Finite-Subfamily Kraft Union Bound on Bad-Event Probability Mass)**:
For any finite subfamily `H_fin : Finset Θ` satisfying the Kraft inequality
`∑ θ ∈ H_fin, 2^(-L θ) ≤ 1`, total bad-event mass `∑_{θ ∈ H_fin : R θ > ε_θ} (1 - R θ)^n ≤ δ`,
with strict inequality `< δ` whenever at least one `θ ∈ H_fin` has `R θ > ε_θ`. -/
theorem prop_s11_2_kraft_finset_bad_mass_bound {Θ : Type*} (H_fin : Finset Θ)
    (L R : Θ → ℝ) (_hL_pos : ∀ θ ∈ H_fin, 0 < L θ)
    (hkraft : ∑ θ ∈ H_fin, (2 : ℝ) ^ (-L θ) ≤ 1)
    (hR : ∀ θ ∈ H_fin, 0 ≤ R θ ∧ R θ ≤ 1)
    {n : ℕ} (hn : 1 ≤ n) {δ : ℝ} (hδ₀ : 0 < δ) (_hδ₁ : δ < 1) :
    (∑ θ ∈ H_fin.filter (fun θ ↦ kraftThreshold (L θ) δ n < R θ), (1 - R θ) ^ n ≤ δ) ∧
      ((∃ θ ∈ H_fin, kraftThreshold (L θ) δ n < R θ) →
        ∑ θ ∈ H_fin.filter (fun θ ↦ kraftThreshold (L θ) δ n < R θ), (1 - R θ) ^ n < δ) := by
  let H_bad := H_fin.filter (fun θ ↦ kraftThreshold (L θ) δ n < R θ)
  have hsub_sum : ∑ θ ∈ H_bad, δ * (2 : ℝ) ^ (-L θ) ≤ δ := by
    calc ∑ θ ∈ H_bad, δ * (2 : ℝ) ^ (-L θ)
        ≤ ∑ θ ∈ H_fin, δ * (2 : ℝ) ^ (-L θ) :=
          Finset.sum_le_sum_of_subset_of_nonneg (Finset.filter_subset _ H_fin)
            (fun θ _ _ ↦ mul_nonneg (le_of_lt hδ₀) (Real.rpow_nonneg (by norm_num) _))
      _ = δ * ∑ θ ∈ H_fin, (2 : ℝ) ^ (-L θ) := (Finset.mul_sum _ _ _).symm
      _ ≤ δ * 1 := mul_le_mul_of_nonneg_left hkraft (le_of_lt hδ₀)
      _ = δ := mul_one δ
  have hterm_lt : ∀ θ ∈ H_bad, (1 - R θ) ^ n < δ * (2 : ℝ) ^ (-L θ) := by
    intro θ hθ
    have hmem := Finset.mem_filter.mp hθ
    exact (prop_s11_2_single_hypothesis_exp_bound (L θ) (R θ) δ n
      (hR θ hmem.1).1 (hR θ hmem.1).2 hn hδ₀ hmem.2).2.2.2
  refine ⟨?_, fun hex ↦ ?_⟩
  · exact le_trans (Finset.sum_le_sum fun θ hθ ↦ le_of_lt (hterm_lt θ hθ)) hsub_sum
  · rcases hex with ⟨θ₀, hθ₀, hgt₀⟩
    have hne : H_bad.Nonempty := ⟨θ₀, Finset.mem_filter.mpr ⟨hθ₀, hgt₀⟩⟩
    exact lt_of_lt_of_le (Finset.sum_lt_sum_of_nonempty hne hterm_lt) hsub_sum

lemma measure_toReal_biUnion_finset_le {Ω_s Θ : Type*} [MeasurableSpace Ω_s]
    (μ : MeasureTheory.Measure Ω_s) [MeasureTheory.IsFiniteMeasure μ]
    (S : Finset Θ) (E : Θ → Set Ω_s) :
    (μ (⋃ θ ∈ S, E θ)).toReal ≤ ∑ θ ∈ S, (μ (E θ)).toReal := by
  classical
  induction S using Finset.induction_on with
  | empty => simp
  | @insert a s ha ih =>
    rw [Finset.set_biUnion_insert, Finset.sum_insert ha]
    have hle : μ (E a ∪ ⋃ θ ∈ s, E θ) ≤ μ (E a) + μ (⋃ θ ∈ s, E θ) :=
      MeasureTheory.measure_union_le _ _
    have htop1 : μ (E a) ≠ ⊤ := MeasureTheory.measure_ne_top μ _
    have htop2 : μ (⋃ θ ∈ s, E θ) ≠ ⊤ := MeasureTheory.measure_ne_top μ _
    have htr := ENNReal.toReal_mono (ENNReal.add_ne_top.mpr ⟨htop1, htop2⟩) hle
    rw [ENNReal.toReal_add htop1 htop2] at htr
    linarith

lemma compl_prob_ge_one_sub {Ω_s : Type*} [MeasurableSpace Ω_s]
    (μ : MeasureTheory.Measure Ω_s) [MeasureTheory.IsProbabilityMeasure μ]
    {B G : Set Ω_s} (hB_meas : MeasurableSet B) {δ : ℝ} (hB_le : (μ B).toReal ≤ δ)
    (hsub : Bᶜ ⊆ G) :
    1 - δ ≤ (μ G).toReal := by
  have hcompl : μ Bᶜ + μ B = 1 := by
    rw [add_comm, MeasureTheory.measure_add_measure_compl hB_meas, MeasureTheory.measure_univ]
  have htop1 : μ Bᶜ ≠ ⊤ := MeasureTheory.measure_ne_top μ _
  have htop2 : μ B ≠ ⊤ := MeasureTheory.measure_ne_top μ _
  have hsum : (μ Bᶜ).toReal + (μ B).toReal = 1 := by
    rw [← ENNReal.toReal_add htop1 htop2, hcompl, ENNReal.toReal_one]
  have hmono : (μ Bᶜ).toReal ≤ (μ G).toReal :=
    ENNReal.toReal_mono (MeasureTheory.measure_ne_top μ G) (MeasureTheory.measure_mono hsub)
  linarith

/-- **Proposition S.11(2a-iii) (Finite-Subfamily Simultaneous Generalization Guarantee, Eq. S.8)**:
With probability at least `1 - δ` under `(Ω_s, μ)`, every zero-empirical-error hypothesis
`θ ∈ H_fin` simultaneously satisfies `R(θ) ≤ min(1, (L(θ) ln 2 + ln(1/δ)) / n)`. -/
theorem prop_s11_2_kraft_finset_eq_s8 {Ω_s Θ : Type*} [MeasurableSpace Ω_s]
    (μ : MeasureTheory.Measure Ω_s) [MeasureTheory.IsProbabilityMeasure μ]
    (H_fin : Finset Θ) (L R : Θ → ℝ) (hL_pos : ∀ θ ∈ H_fin, 0 < L θ)
    (hkraft : ∑ θ ∈ H_fin, (2 : ℝ) ^ (-L θ) ≤ 1)
    (hR : ∀ θ ∈ H_fin, 0 ≤ R θ ∧ R θ ≤ 1)
    {n : ℕ} (hn : 1 ≤ n) {δ : ℝ} (hδ₀ : 0 < δ) (hδ₁ : δ < 1)
    (zeroEmpErr : Θ → Set Ω_s) (hmeas : ∀ θ ∈ H_fin, MeasurableSet (zeroEmpErr θ))
    (hprob : ∀ θ ∈ H_fin, (μ (zeroEmpErr θ)).toReal ≤ (1 - R θ) ^ n) :
    1 - δ ≤ (μ {ω : Ω_s | ∀ θ ∈ H_fin, ω ∈ zeroEmpErr θ →
      R θ ≤ kraftGeneralizationBound (L θ) δ n}).toReal := by
  let H_bad := H_fin.filter (fun θ ↦ kraftThreshold (L θ) δ n < R θ)
  let B : Set Ω_s := ⋃ θ ∈ H_bad, zeroEmpErr θ
  have hB_meas : MeasurableSet B :=
    H_bad.measurableSet_biUnion fun θ hθ ↦ hmeas θ (Finset.mem_filter.mp hθ).1
  have hB_le : (μ B).toReal ≤ δ := by
    calc (μ B).toReal
        ≤ ∑ θ ∈ H_bad, (μ (zeroEmpErr θ)).toReal :=
          measure_toReal_biUnion_finset_le μ H_bad zeroEmpErr
      _ ≤ ∑ θ ∈ H_bad, (1 - R θ) ^ n :=
          Finset.sum_le_sum fun θ hθ ↦ hprob θ (Finset.mem_filter.mp hθ).1
      _ ≤ δ :=
          (prop_s11_2_kraft_finset_bad_mass_bound H_fin L R hL_pos hkraft hR hn hδ₀ hδ₁).1
  refine compl_prob_ge_one_sub μ hB_meas hB_le fun ω hω θ hθ hz ↦ ?_
  refine le_min (hR θ hθ).2 (le_of_not_gt fun hgt ↦ hω ?_)
  exact Set.mem_iUnion₂.mpr ⟨θ, Finset.mem_filter.mpr ⟨hθ, hgt⟩, hz⟩

/-- **Proposition S.11(2a-iv) (Countable `ℕ`-Indexed Kraft Equivalence: Partial Sums ↔ `tsum`)**:
A countable `ℕ`-indexed code-length family `L : ℕ → ℝ` has all finite prefix Kraft sums `≤ 1` iff
`fun k ↦ 2^(-L k)` is `Summable` with infinite sum `∑' k, 2^(-L k) ≤ 1`. -/
theorem prop_s11_2_countable_kraft_iff (L : ℕ → ℝ) :
    (∀ N : ℕ, ∑ k ∈ Finset.range N, (2 : ℝ) ^ (-L k) ≤ 1) ↔
      (Summable (fun k : ℕ ↦ (2 : ℝ) ^ (-L k)) ∧ (∑' k : ℕ, (2 : ℝ) ^ (-L k)) ≤ 1) := by
  have hnn : ∀ k : ℕ, 0 ≤ (2 : ℝ) ^ (-L k) := fun k ↦ Real.rpow_nonneg (by norm_num) _
  constructor
  · intro hpart
    have hsum : Summable (fun k : ℕ ↦ (2 : ℝ) ^ (-L k)) := summable_of_sum_range_le hnn hpart
    exact ⟨hsum, Real.tsum_le_of_sum_range_le hnn hpart⟩
  · rintro ⟨hsum, htsum⟩ N
    exact le_trans (hsum.sum_le_tsum (Finset.range N) (fun k _ ↦ hnn k)) htsum

/-- Per-index bad-event probability mass bound for countable `ℕ`-indexed hypothesis families. -/
noncomputable def countableBadMass (L R : ℕ → ℝ) (δ : ℝ) (n k : ℕ) : ℝ :=
  if kraftThreshold (L k) δ n < R k then (1 - R k) ^ n else 0

/-- **Proposition S.11(2a-v) (Countable `ℕ`-Indexed Kraft Union Bound: Partial Sums & `tsum`)**:
For any countable `ℕ`-indexed hypothesis family satisfying `Summable (fun k ↦ 2^(-L k))` and
`∑' k, 2^(-L k) ≤ 1`, all finite partial sums and the infinite `tsum` of zero-empirical-error
bad-event probabilities are bounded by `δ`. -/
theorem prop_s11_2_kraft_countable_bad_mass_bound (L R : ℕ → ℝ)
    (hL_pos : ∀ k : ℕ, 0 < L k)
    (hsum_kraft : Summable (fun k : ℕ ↦ (2 : ℝ) ^ (-L k)))
    (hkraft : (∑' k : ℕ, (2 : ℝ) ^ (-L k)) ≤ 1)
    (hR : ∀ k : ℕ, 0 ≤ R k ∧ R k ≤ 1)
    {n : ℕ} (hn : 1 ≤ n) {δ : ℝ} (hδ₀ : 0 < δ) (hδ₁ : δ < 1) :
    (∀ N : ℕ, ∑ k ∈ Finset.range N, countableBadMass L R δ n k ≤ δ) ∧
      Summable (countableBadMass L R δ n) ∧
      (∑' k : ℕ, countableBadMass L R δ n k) ≤ δ := by
  have hnn : ∀ k : ℕ, 0 ≤ countableBadMass L R δ n k := by
    intro k
    unfold countableBadMass
    split_ifs
    · exact pow_nonneg (by linarith [(hR k).2]) n
    · exact le_rfl
  have hpart : ∀ N : ℕ, ∑ k ∈ Finset.range N, countableBadMass L R δ n k ≤ δ := by
    intro N
    have hkraft_N : ∑ k ∈ Finset.range N, (2 : ℝ) ^ (-L k) ≤ 1 :=
      le_trans (hsum_kraft.sum_le_tsum (Finset.range N)
        (fun k _ ↦ Real.rpow_nonneg (by norm_num) _)) hkraft
    have hfin := (prop_s11_2_kraft_finset_bad_mass_bound (Finset.range N) L R
      (fun k _ ↦ hL_pos k) hkraft_N (fun k _ ↦ hR k) hn hδ₀ hδ₁).1
    simpa only [countableBadMass, Finset.sum_filter] using hfin
  exact ⟨hpart, summable_of_sum_range_le hnn hpart, Real.tsum_le_of_sum_range_le hnn hpart⟩

/-- **Proposition S.11(2a-vi) (Countable `ℕ`-Indexed Simultaneous Generalization, Eq. S.8)**:
Under countable Kraft `∑' k : ℕ, 2^(-L k) ≤ 1`, with probability at least `1 - δ`, every
zero-empirical-error hypothesis across the entire countable family simultaneously satisfies
`R(k) ≤ min(1, (L(k) ln 2 + ln(1/δ)) / n)` (Eq. S.8). -/
theorem prop_s11_2_kraft_countable_eq_s8 {Ω_s : Type*} [MeasurableSpace Ω_s]
    (μ : MeasureTheory.Measure Ω_s) [MeasureTheory.IsProbabilityMeasure μ]
    (L R : ℕ → ℝ) (hL_pos : ∀ k : ℕ, 0 < L k)
    (hsum_kraft : Summable (fun k : ℕ ↦ (2 : ℝ) ^ (-L k)))
    (hkraft : (∑' k : ℕ, (2 : ℝ) ^ (-L k)) ≤ 1)
    (hR : ∀ k : ℕ, 0 ≤ R k ∧ R k ≤ 1)
    {n : ℕ} (hn : 1 ≤ n) {δ : ℝ} (hδ₀ : 0 < δ) (hδ₁ : δ < 1)
    (zeroEmpErr : ℕ → Set Ω_s) (hmeas : ∀ k : ℕ, MeasurableSet (zeroEmpErr k))
    (hprob : ∀ k : ℕ, (μ (zeroEmpErr k)).toReal ≤ (1 - R k) ^ n) :
    1 - δ ≤ (μ {ω : Ω_s | ∀ k : ℕ, ω ∈ zeroEmpErr k →
      R k ≤ kraftGeneralizationBound (L k) δ n}).toReal := by
  let B : ℕ → Set Ω_s := fun k ↦ if kraftThreshold (L k) δ n < R k then zeroEmpErr k else ∅
  have hB_meas : MeasurableSet (⋃ k : ℕ, B k) :=
    MeasurableSet.iUnion fun k ↦ by
      dsimp only [B]
      split_ifs <;> [exact hmeas k; exact MeasurableSet.empty]
  have hbad := prop_s11_2_kraft_countable_bad_mass_bound L R hL_pos hsum_kraft hkraft hR hn hδ₀ hδ₁
  have hbad_nn : ∀ k : ℕ, 0 ≤ countableBadMass L R δ n k := by
    intro k; unfold countableBadMass; split_ifs
    · exact pow_nonneg (by linarith [(hR k).2]) n
    · exact le_rfl
  have hμB_le : ∀ k : ℕ, μ (B k) ≤ ENNReal.ofReal (countableBadMass L R δ n k) := by
    intro k
    rw [← ENNReal.ofReal_toReal (MeasureTheory.measure_ne_top μ (B k))]
    refine ENNReal.ofReal_le_ofReal ?_
    dsimp only [B, countableBadMass]
    split_ifs with hgt
    · exact hprob k
    · simp
  have hUnion_enn : μ (⋃ k : ℕ, B k) ≤ ENNReal.ofReal δ := by
    calc μ (⋃ k : ℕ, B k)
        ≤ ∑' k : ℕ, μ (B k) := MeasureTheory.measure_iUnion_le B
      _ ≤ ∑' k : ℕ, ENNReal.ofReal (countableBadMass L R δ n k) := tsum_le_tsum hμB_le
      _ = ENNReal.ofReal (∑' k : ℕ, countableBadMass L R δ n k) :=
          (ENNReal.ofReal_tsum_of_nonneg hbad_nn hbad.2.1).symm
      _ ≤ ENNReal.ofReal δ := ENNReal.ofReal_le_ofReal hbad.2.2
  have hUnion_le : (μ (⋃ k : ℕ, B k)).toReal ≤ δ := by
    calc (μ (⋃ k : ℕ, B k)).toReal
        ≤ (ENNReal.ofReal δ).toReal := ENNReal.toReal_mono ENNReal.ofReal_ne_top hUnion_enn
      _ = δ := ENNReal.toReal_ofReal (le_of_lt hδ₀)
  refine compl_prob_ge_one_sub μ hB_meas hUnion_le fun ω hω k hz ↦ ?_
  refine le_min (hR k).2 (le_of_not_gt fun hgt ↦ hω ?_)
  refine Set.mem_iUnion.mpr ⟨k, ?_⟩
  dsimp only [B]
  split_ifs with hlt
  · exact hz
  · exact False.elim (hlt hgt)

/-! ## Part 2B: Proposition S.11(2) — Rare-Guard Conditional Error Amplification (Eq. S.9 & C68(d)) -/

/-- Global error probability `R = P(G ∧ ¬ ψ)` of guarded rule `G ⇒ ψ` on `(Ω, P)`. -/
noncomputable def globalGuardError {Ω : Type*} [MeasurableSpace Ω]
    (P : MeasureTheory.Measure Ω) (G ψ : Set Ω) : ℝ :=
  (P (G ∩ ψᶜ)).toReal

/-- Guard trigger rate `ρ = P(G)` on `(Ω, P)`. -/
noncomputable def guardTriggerProb {Ω : Type*} [MeasurableSpace Ω]
    (P : MeasureTheory.Measure Ω) (G : Set Ω) : ℝ :=
  (P G).toReal

/-- Conditional trigger-domain error probability `P(¬ ψ | G) = P(G ∧ ¬ ψ) / P(G)`. -/
noncomputable def condTriggerError {Ω : Type*} [MeasurableSpace Ω]
    (P : MeasureTheory.Measure Ω) (G ψ : Set Ω) : ℝ :=
  (P (G ∩ ψᶜ)).toReal / (P G).toReal

/-- **Proposition S.11(2b) (Rare-Guard Conditional Error Amplification & Tightness, Eq. S.9)**:
For any guarded rule `G ⇒ ψ` on probability space `(Ω, P)` with `ρ = P(G) > 0` and
`R = P(G ∧ ¬ ψ)`, we have `0 ≤ R ≤ ρ`, exact conditional error `P(¬ ψ | G) = R / ρ ≤ 1`,
tight identity `P(¬ ψ | G) = min(1, R / ρ)`, and upper-bound propagation
`R ≤ R_ub → P(¬ ψ | G) ≤ min(1, R_ub / ρ)` (Eq. S.9). -/
theorem prop_s11_2_rare_guard_cond_error_eq_s9 {Ω : Type*} [MeasurableSpace Ω]
    (P : MeasureTheory.Measure Ω) [MeasureTheory.IsProbabilityMeasure P]
    (G ψ : Set Ω) (hρ : 0 < guardTriggerProb P G) :
    (0 ≤ globalGuardError P G ψ ∧ globalGuardError P G ψ ≤ guardTriggerProb P G) ∧
      condTriggerError P G ψ = globalGuardError P G ψ / guardTriggerProb P G ∧
      condTriggerError P G ψ ≤ 1 ∧
      condTriggerError P G ψ = min 1 (globalGuardError P G ψ / guardTriggerProb P G) ∧
      ∀ R_ub : ℝ, globalGuardError P G ψ ≤ R_ub →
        condTriggerError P G ψ ≤ min 1 (R_ub / guardTriggerProb P G) := by
  have hR_nn : 0 ≤ globalGuardError P G ψ := ENNReal.toReal_nonneg
  have hR_le_ρ : globalGuardError P G ψ ≤ guardTriggerProb P G :=
    ENNReal.toReal_mono (MeasureTheory.measure_ne_top P G)
      (MeasureTheory.measure_mono Set.inter_subset_left)
  have hdiv_le_one : condTriggerError P G ψ ≤ 1 := by
    unfold condTriggerError globalGuardError guardTriggerProb at *
    exact (div_le_one hρ).mpr hR_le_ρ
  have hmin_eq : condTriggerError P G ψ =
      min 1 (globalGuardError P G ψ / guardTriggerProb P G) :=
    (min_eq_right hdiv_le_one).symm
  refine ⟨⟨hR_nn, hR_le_ρ⟩, rfl, hdiv_le_one, hmin_eq, fun R_ub hRub ↦ ?_⟩
  refine le_min hdiv_le_one ?_
  change globalGuardError P G ψ / guardTriggerProb P G ≤ R_ub / guardTriggerProb P G
  exact div_le_div_of_nonneg_right hRub (le_of_lt hρ)

/-- Explicit Bernoulli probability measure on `Bool` for **Counterexample C68(d)**. -/
noncomputable def c68dMeasure (ρ : ℝ) : MeasureTheory.Measure Bool :=
  ENNReal.ofReal ρ • MeasureTheory.Measure.dirac true +
    ENNReal.ofReal (1 - ρ) • MeasureTheory.Measure.dirac false

lemma c68dMeasure_isProbabilityMeasure {ρ : ℝ} (h₀ : 0 ≤ ρ) (h₁ : ρ ≤ 1) :
    MeasureTheory.IsProbabilityMeasure (c68dMeasure ρ) := by
  constructor
  have h1ρ : 0 ≤ 1 - ρ := by linarith
  rw [c68dMeasure, add_apply, smul_apply, smul_apply,
    MeasureTheory.measure_univ, MeasureTheory.measure_univ]
  simp only [smul_eq_mul, mul_one]
  rw [← ENNReal.ofReal_add h₀ h1ρ, add_sub_cancel, ENNReal.ofReal_one]

/-- **Counterexample C68(d) Part 2 (Arbitrarily Small Global Error `R < ε` with `100%` Conditional
Trigger Error `P(¬ ψ | G) = 1`)**:
For every `ε > 0`, there exist a genuine probability measure `P` on `Bool` and events `G, ψ` such
that `0 < ρ = P(G)`, `R = P(G ∧ ¬ ψ) = ρ < ε`, yet `P(¬ ψ | G) = 1` (100% wrong whenever `G`
triggers). -/
theorem c68d_rare_guard_total_conditional_failure {ε : ℝ} (hε : 0 < ε) :
    ∃ (P : MeasureTheory.Measure Bool) (_ : MeasureTheory.IsProbabilityMeasure P)
      (G ψ : Set Bool),
      0 < guardTriggerProb P G ∧
      globalGuardError P G ψ = guardTriggerProb P G ∧
      globalGuardError P G ψ < ε ∧
      condTriggerError P G ψ = 1 := by
  let ρ : ℝ := min (ε / 2) (1 / 2)
  have hρ_pos : 0 < ρ := lt_min (by linarith) (by norm_num)
  have hρ_lt_ε : ρ < ε := lt_of_le_of_lt (min_le_left _ _) (by linarith)
  have hρ_le_one : ρ ≤ 1 := le_trans (min_le_right _ _) (by norm_num)
  let P := c68dMeasure ρ
  have hP : MeasureTheory.IsProbabilityMeasure P :=
    c68dMeasure_isProbabilityMeasure (le_of_lt hρ_pos) hρ_le_one
  have hm_true : MeasurableSet ({true} : Set Bool) := trivial
  have hG_eval : guardTriggerProb P {true} = ρ := by
    unfold guardTriggerProb P c68dMeasure
    rw [add_apply, smul_apply, smul_apply,
      MeasureTheory.Measure.dirac_apply' true hm_true,
      MeasureTheory.Measure.dirac_apply' false hm_true]
    simp [Set.indicator, ENNReal.toReal_ofReal (le_of_lt hρ_pos)]
  have hR_eq : globalGuardError P {true} ∅ = guardTriggerProb P {true} := by
    unfold globalGuardError guardTriggerProb
    simp
  refine ⟨P, hP, {true}, ∅, hG_eval ▸ hρ_pos, hR_eq, ?_, ?_⟩
  · rwa [hR_eq, hG_eval]
  · unfold condTriggerError
    have hcompl : ({true} ∩ (∅ : Set Bool)ᶜ) = {true} := by simp
    rw [hcompl]
    change guardTriggerProb P {true} / guardTriggerProb P {true} = 1
    rw [hG_eval]
    exact div_self (ne_of_gt hρ_pos)

/-! ## Part 3: Proposition S.11(3) — Hard Safety Separation from Weighted Penalty Objective -/

/-- Policy accounting tuple `(codeLen, cost, falseIssue)` for two-part MDL + recovery + risk. -/
structure ScalarizedPolicy where
  codeLen : ℝ
  cost : ℝ
  falseIssue : ℝ

/-- Two-part MDL constructor `codeLen = L(Θ) + L(H | Θ)` matching Volume IV §2.9(3). -/
def ScalarizedPolicy.fromTwoPartMDL (modelLen residualLen cost falseIssue : ℝ) : ScalarizedPolicy :=
  { codeLen := modelLen + residualLen, cost := cost, falseIssue := falseIssue }

/-- Hard factual safety feasibility constraint `(I-Faith)`: zero false issuance (`falseIssue = 0`). -/
def IsHardSafe (π : ScalarizedPolicy) : Prop :=
  π.falseIssue = 0

/-- Unconstrained linear scalarized objective `J(π) = codeLen(π) + λ · cost(π) + μ · falseIssue(π)`. -/
def scalarizedObjective (lam mu : ℝ) (π : ScalarizedPolicy) : ℝ :=
  π.codeLen + lam * π.cost + mu * π.falseIssue

/-- Safe abstention/reread candidate `π_safe` (`falseIssue = 0`, `codeLen = L_bad + μ + 1`). -/
def c68SafePolicy (L_bad mu : ℝ) : ScalarizedPolicy :=
  { codeLen := L_bad + mu + 1, cost := 0, falseIssue := 0 }

/-- Short fabricated assertion candidate `π_bad` (`falseIssue = 1`, `codeLen = L_bad`, `cost = 0`). -/
def c68BadPolicy (L_bad : ℝ) : ScalarizedPolicy :=
  { codeLen := L_bad, cost := 0, falseIssue := 1 }

/-- **Proposition S.11(3a) (General Excess-Length Criterion for False-Issuance Preference)**:
Whenever honest safe representation length exceeds `π_bad.codeLen + μ` (for `0 ≤ λ`,
`0 ≤ π_safe.cost`, `π_safe.falseIssue = 0`, `π_bad.cost = 0`, `π_bad.falseIssue = 1`), the
unconstrained weighted objective strictly prefers the false-issuing policy `π_bad`. -/
theorem prop_s11_3_penalty_prefers_bad_when_excess_gt_mu {lam mu : ℝ} (hlam : 0 ≤ lam)
    (π_safe π_bad : ScalarizedPolicy) (hsafe : IsHardSafe π_safe) (hcost : 0 ≤ π_safe.cost)
    (hbad_fi : π_bad.falseIssue = 1) (hbad_cost : π_bad.cost = 0)
    (hexcess : π_bad.codeLen + mu < π_safe.codeLen) :
    scalarizedObjective lam mu π_bad < scalarizedObjective lam mu π_safe := by
  unfold scalarizedObjective
  rw [hsafe, hbad_fi, hbad_cost]
  have hlc : 0 ≤ lam * π_safe.cost := mul_nonneg hlam hcost
  linarith

/-- **Proposition S.11(3b) & Counterexample C68 (Hard Safety Feasibility Separation from Finite
Penalty `L + λ · Cost + μ · FalseIssue`)**:
For ANY finite penalty weights `0 ≤ λ` and `0 ≤ μ < ∞` and any baseline length `0 ≤ L_bad`,
`π_safe = c68SafePolicy L_bad μ` satisfies `(I-Faith)` (`falseIssue = 0`) while
`π_bad = c68BadPolicy L_bad` violates `(I-Faith)` (`falseIssue = 1`), yet
`J(π_bad) = L_bad + μ < L_bad + μ + 1 = J(π_safe)`, so unconstrained minimization strictly chooses
false issuance whereas hard-feasible minimization chooses `π_safe`. -/
theorem prop_s11_3_c68_finite_penalty_separation {lam mu L_bad : ℝ}
    (_hlam : 0 ≤ lam) (hmu : 0 ≤ mu) (hL : 0 ≤ L_bad) :
    let π_safe := c68SafePolicy L_bad mu
    let π_bad := c68BadPolicy L_bad
    IsHardSafe π_safe ∧
      ¬ IsHardSafe π_bad ∧
      0 ≤ π_safe.codeLen ∧
      0 ≤ π_bad.codeLen ∧
      scalarizedObjective lam mu π_bad = L_bad + mu ∧
      scalarizedObjective lam mu π_safe = L_bad + mu + 1 ∧
      scalarizedObjective lam mu π_bad < scalarizedObjective lam mu π_safe ∧
      (∀ π ∈ ({π_safe, π_bad} : Set ScalarizedPolicy), IsHardSafe π → π = π_safe) := by
  dsimp only
  have hsafe : IsHardSafe (c68SafePolicy L_bad mu) := rfl
  have hunsafe : ¬ IsHardSafe (c68BadPolicy L_bad) := by unfold IsHardSafe c68BadPolicy; norm_num
  have hJ_bad : scalarizedObjective lam mu (c68BadPolicy L_bad) = L_bad + mu := by
    unfold scalarizedObjective c68BadPolicy; ring
  have hJ_safe : scalarizedObjective lam mu (c68SafePolicy L_bad mu) = L_bad + mu + 1 := by
    unfold scalarizedObjective c68SafePolicy; ring
  refine ⟨hsafe, hunsafe, by unfold c68SafePolicy; linarith, hL, hJ_bad, hJ_safe, by linarith, ?_⟩
  rintro π (rfl | rfl) hπ
  · rfl
  · exact False.elim (hunsafe hπ)

/-- **Proposition S.11(3c) (Non-Existence of Any Universal Finite Safety Penalty Weight)**:
No finite weight `0 ≤ μ < ∞` can make unconstrained minimization of `J(π)` never strictly prefer a
false-issuing candidate (`falseIssue = 1`) over a valid hard-safe candidate (`falseIssue = 0`). -/
theorem prop_s11_3_no_universal_finite_safety_weight (lam : ℝ) (hlam : 0 ≤ lam) :
    ¬ ∃ mu : ℝ, 0 ≤ mu ∧
      ∀ π_safe π_bad : ScalarizedPolicy,
        0 ≤ π_safe.codeLen → 0 ≤ π_bad.codeLen →
        0 ≤ π_safe.cost → 0 ≤ π_bad.cost →
        IsHardSafe π_safe → π_bad.falseIssue = 1 →
        scalarizedObjective lam mu π_safe ≤ scalarizedObjective lam mu π_bad := by
  rintro ⟨mu, hmu, hall⟩
  have hsep := prop_s11_3_c68_finite_penalty_separation (L_bad := 0) hlam hmu le_rfl
  have hle := hall (c68SafePolicy 0 mu) (c68BadPolicy 0)
    hsep.2.2.1 hsep.2.2.2.1 le_rfl le_rfl hsep.1 rfl
  linarith [hsep.2.2.2.2.2.2.1]

/-! ## IID product-law bridges: zero error (S.8) and nonzero empirical errors (Hoeffding)

These results instantiate the sampling law and derive the tail bound. In particular, a
caller never supplies an unexplained per-rule bad-event probability hypothesis.
-/

open MeasureTheory ProbabilityTheory

/-- The actual `n`-sample IID law; coordinates are independent draws from `D`. -/
noncomputable def iidLaw {Z : Type*} [MeasurableSpace Z] (D : Measure Z) (n : ℕ) :
    Measure (Fin n → Z) := Measure.pi (fun _ ↦ D)

theorem iid_law_zero_error_probability {Z : Type*} [MeasurableSpace Z]
    (D : Measure Z) [IsProbabilityMeasure D] (E : Set Z) (hE : MeasurableSet E) (n : ℕ) :
    (iidLaw D n).real {xs | ∀ i, xs i ∉ E} = (1 - D.real E) ^ n := by
  have hset : {xs : Fin n → Z | ∀ i, xs i ∉ E} = Set.univ.pi (fun _ ↦ Eᶜ) := by
    ext xs
    simp [Set.mem_pi]
  rw [measureReal_def, hset, iidLaw, Measure.pi_pi]
  simp only [Finset.prod_const, Finset.card_univ, Fintype.card_fin, ENNReal.toReal_pow]
  rw [← measureReal_def, probReal_compl_eq_one_sub hE]

theorem iid_zero_error_event_measurable {Z : Type*} [MeasurableSpace Z]
    (E : Set Z) (hE : MeasurableSet E) (n : ℕ) :
    MeasurableSet {xs : Fin n → Z | ∀ i, xs i ∉ E} := by
  have heq : {xs : Fin n → Z | ∀ i, xs i ∉ E} =
      ⋂ i : Fin n, (fun xs : Fin n → Z ↦ xs i) ⁻¹' Eᶜ := by
    ext xs
    simp
  rw [heq]
  exact MeasurableSet.iInter (fun (i : Fin n) ↦ hE.compl.preimage (measurable_pi_apply i))

/-- S.8 on `D^n` itself, for any finite pre-data Kraft family. The zero-training-error
probability is derived from product independence in the preceding theorem. -/
theorem iid_product_kraft_zero_error {Z Θ : Type*} [MeasurableSpace Z]
    (D : Measure Z) [IsProbabilityMeasure D] (H : Finset Θ)
    (E : Θ → Set Z) (hE : ∀ θ ∈ H, MeasurableSet (E θ)) (L : Θ → ℝ)
    (hL : ∀ θ ∈ H, 0 < L θ) (hkraft : ∑ θ ∈ H, (2 : ℝ) ^ (-L θ) ≤ 1)
    {n : ℕ} (hn : 1 ≤ n) {δ : ℝ} (hδ : 0 < δ) (hδ₁ : δ < 1) :
    1 - δ ≤ (iidLaw D n).real {xs | ∀ θ ∈ H, (∀ i, xs i ∉ E θ) →
      D.real (E θ) ≤ kraftGeneralizationBound (L θ) δ n} := by
  let : IsProbabilityMeasure (iidLaw D n) := inferInstanceAs
    (IsProbabilityMeasure (Measure.pi (fun _ : Fin n ↦ D)))
  apply prop_s11_2_kraft_finset_eq_s8 (iidLaw D n) H L (fun θ ↦ D.real (E θ))
    hL hkraft (fun _ _ ↦ ⟨measureReal_nonneg, by simp⟩) hn hδ hδ₁
    (fun θ ↦ {xs | ∀ i, xs i ∉ E θ})
  · intro θ hθ
    exact iid_zero_error_event_measurable (E θ) (hE θ hθ) n
  · intro θ hθ
    exact (iid_law_zero_error_probability D (E θ) (hE θ hθ) n).le

/-- Countable S.8 on the same product law; the codebook is fixed before the sample. -/
theorem iid_product_countable_kraft_zero_error {Z : Type*} [MeasurableSpace Z]
    (D : Measure Z) [IsProbabilityMeasure D] (E : ℕ → Set Z)
    (hE : ∀ k, MeasurableSet (E k)) (L : ℕ → ℝ) (hL : ∀ k, 0 < L k)
    (hsum : Summable (fun k ↦ (2 : ℝ) ^ (-L k)))
    (hkraft : (∑' k, (2 : ℝ) ^ (-L k)) ≤ 1)
    {n : ℕ} (hn : 1 ≤ n) {δ : ℝ} (hδ : 0 < δ) (hδ₁ : δ < 1) :
    1 - δ ≤ (iidLaw D n).real {xs | ∀ k, (∀ i, xs i ∉ E k) →
      D.real (E k) ≤ kraftGeneralizationBound (L k) δ n} := by
  let : IsProbabilityMeasure (iidLaw D n) := inferInstanceAs
    (IsProbabilityMeasure (Measure.pi (fun _ : Fin n ↦ D)))
  apply prop_s11_2_kraft_countable_eq_s8 (iidLaw D n) L (fun k ↦ D.real (E k))
    hL hsum hkraft (fun _ ↦ ⟨measureReal_nonneg, by simp⟩) hn hδ hδ₁
    (fun k ↦ {xs | ∀ i, xs i ∉ E k})
  · intro k
    exact iid_zero_error_event_measurable (E k) (hE k) n
  · intro k
    exact (iid_law_zero_error_probability D (E k) (hE k) n).le

/-- Empirical mean of a bounded loss, including Boolean error/guard indicators. -/
noncomputable def empiricalMean {Z : Type*} (loss : Z → ℝ) {n : ℕ} (xs : Fin n → Z) : ℝ :=
  (∑ i, loss (xs i)) / n

/-- One-sided Hoeffding under the specified product law, proved from bounded IID losses,
not from an outsourced tail assumption. Taking `loss = 1_error` gives `p_true - p̂_n`. -/
theorem iid_product_one_sided_hoeffding {Z : Type*} [MeasurableSpace Z]
    (D : Measure Z) [IsProbabilityMeasure D] (loss : Z → ℝ)
    (hm : Measurable loss) (hb : ∀ z, loss z ∈ Set.Icc (0 : ℝ) 1)
    {n : ℕ} (hn : 1 ≤ n) {ε : ℝ} (hε : 0 ≤ ε) :
    (iidLaw D n).real {xs | (∫ z, loss z ∂D) - empiricalMean loss xs > ε} ≤
      Real.exp (-2 * (n : ℝ) * ε ^ 2) := by
  let P := iidLaw D n
  let m := ∫ z, loss z ∂D
  let X : Fin n → (Fin n → Z) → ℝ := fun i xs ↦ m - loss (xs i)
  let : IsProbabilityMeasure P := inferInstanceAs
    (IsProbabilityMeasure (Measure.pi (fun _ : Fin n ↦ D)))
  have hsg : HasSubgaussianMGF (fun z ↦ m - loss z) (1 / 4 : ℝ≥0) D := by
    have h := hasSubgaussianMGF_of_mem_Icc (a := (-1 : ℝ)) (b := 0)
      hm.neg.aemeasurable (ae_of_all D (fun z ↦ by
        change (-1 : ℝ) ≤ -loss z ∧ -loss z ≤ 0
        exact ⟨neg_le_neg (hb z).2, neg_nonpos.mpr (hb z).1⟩))
    convert h using 1
    · ext z
      simp only [Pi.neg_apply, integral_neg]
      dsimp [m]
      ring
    · norm_num
  have hind : iIndepFun X P :=
    iIndepFun_pi (fun _ ↦ (measurable_const.sub hm).aemeasurable)
  have hsgi : ∀ i : Fin n, HasSubgaussianMGF (X i) (1 / 4 : ℝ≥0) P := by
    intro i
    have hmap : P.map (fun xs : Fin n → Z ↦ xs i) = D :=
      (measurePreserving_eval (fun _ : Fin n ↦ D) i).map_eq
    have hmapsg : HasSubgaussianMGF (fun z ↦ m - loss z) (1 / 4 : ℝ≥0)
        (P.map (fun xs : Fin n → Z ↦ xs i)) := by
      rw [hmap]
      exact hsg
    simpa only [Function.comp_def, X] using HasSubgaussianMGF.of_map
      (μ := P) (Y := fun xs : Fin n → Z ↦ xs i)
      (measurable_pi_apply i).aemeasurable hmapsg
  have hnpos : (0 : ℝ) < n := by exact_mod_cast (Nat.lt_of_lt_of_le Nat.zero_lt_one hn)
  have htail := HasSubgaussianMGF.measure_sum_ge_le_of_iIndepFun hind (s := Finset.univ)
    (c := fun _ ↦ (1 / 4 : ℝ≥0)) (fun i _ ↦ hsgi i) (mul_nonneg hnpos.le hε)
  have hsub : {xs | m - empiricalMean loss xs > ε} ⊆
      {xs | (n : ℝ) * ε ≤ ∑ i, X i xs} := by
    intro xs hxs
    have hsum : ∑ i, X i xs = (n : ℝ) * m - ∑ i, loss (xs i) := by
      simp [X, Finset.sum_sub_distrib, mul_comm]
    change (n : ℝ) * ε ≤ ∑ i, X i xs
    rw [hsum]
    have hmul := (lt_div_iff₀ hnpos).mp
      (show ε < ((n : ℝ) * m - ∑ i, loss (xs i)) / n by
        rw [sub_div, mul_div_cancel_left₀ m hnpos.ne']
        exact hxs)
    linarith
  calc P.real {xs | m - empiricalMean loss xs > ε}
      ≤ P.real {xs | (n : ℝ) * ε ≤ ∑ i, X i xs} := measureReal_mono hsub
    _ ≤ Real.exp (-((n : ℝ) * ε) ^ 2 / (2 * ∑ _ : Fin n, ((1 / 4 : ℝ≥0) : ℝ))) := by
      simpa only [NNReal.coe_sum] using htail
    _ = Real.exp (-2 * (n : ℝ) * ε ^ 2) := by
      congr 1
      simp only [Finset.sum_const, Finset.card_univ, Fintype.card_fin, nsmul_eq_mul]
      norm_num
      field_simp [hnpos.ne']
      ring

/-- Hoeffding threshold for a data-independent Kraft code. -/
noncomputable def hoeffdingKraftThreshold (L δ : ℝ) (n : ℕ) : ℝ :=
  Real.sqrt (kraftThreshold L δ n / 2)

/-- The derived one-rule IID tail, allocated its pre-data Kraft weight. -/
theorem iid_product_hoeffding_kraft_tail {Z : Type*} [MeasurableSpace Z]
    (D : Measure Z) [IsProbabilityMeasure D] (loss : Z → ℝ)
    (hm : Measurable loss) (hb : ∀ z, loss z ∈ Set.Icc (0 : ℝ) 1)
    (L : ℝ) (hL : 0 < L) {n : ℕ} (hn : 1 ≤ n) {δ : ℝ} (hδ : 0 < δ) (hδ₁ : δ < 1) :
    (iidLaw D n).real {xs | (∫ z, loss z ∂D) - empiricalMean loss xs >
      hoeffdingKraftThreshold L δ n} ≤ δ * (2 : ℝ) ^ (-L) := by
  have hlog : 0 ≤ Real.log (1 / δ) := Real.log_nonneg ((one_le_div hδ).mpr hδ₁.le)
  have hthreshold : 0 ≤ kraftThreshold L δ n := by
    unfold kraftThreshold
    exact div_nonneg (add_nonneg (mul_nonneg hL.le
      (Real.log_nonneg (by norm_num))) hlog) (Nat.cast_nonneg n)
  have hsquare : hoeffdingKraftThreshold L δ n ^ 2 = kraftThreshold L δ n / 2 :=
    Real.sq_sqrt (div_nonneg hthreshold (by norm_num))
  have hexp : Real.exp (-2 * (n : ℝ) * hoeffdingKraftThreshold L δ n ^ 2) =
      δ * (2 : ℝ) ^ (-L) := by
    rw [hsquare]
    convert exp_neg_mul_kraftThreshold L hδ hn using 1
    congr 1
    ring
  exact hexp ▸ iid_product_one_sided_hoeffding D loss hm hb hn (Real.sqrt_nonneg _)

/-- Simultaneous `p_true - p̂_n ≤ ε_n` under the actual IID product law, allowing nonzero
empirical errors. The per-rule exponential tail and Kraft union bound are both derived. -/
theorem iid_product_simultaneous_generalization {Z Θ : Type*} [MeasurableSpace Z]
    (D : Measure Z) [IsProbabilityMeasure D] (H : Finset Θ) (loss : Θ → Z → ℝ)
    (hm : ∀ θ ∈ H, Measurable (loss θ))
    (hb : ∀ θ ∈ H, ∀ z, loss θ z ∈ Set.Icc (0 : ℝ) 1)
    (L : Θ → ℝ) (hL : ∀ θ ∈ H, 0 < L θ)
    (hkraft : ∑ θ ∈ H, (2 : ℝ) ^ (-L θ) ≤ 1)
    {n : ℕ} (hn : 1 ≤ n) {δ : ℝ} (hδ : 0 < δ) (hδ₁ : δ < 1) :
    (iidLaw D n).real {xs | ∃ θ ∈ H,
      (∫ z, loss θ z ∂D) - empiricalMean (loss θ) xs > hoeffdingKraftThreshold (L θ) δ n} ≤ δ := by
  let : IsProbabilityMeasure (iidLaw D n) := inferInstanceAs
    (IsProbabilityMeasure (Measure.pi (fun _ : Fin n ↦ D)))
  let bad := fun θ ↦ {xs : Fin n → Z |
    (∫ z, loss θ z ∂D) - empiricalMean (loss θ) xs > hoeffdingKraftThreshold (L θ) δ n}
  have htail : ∀ θ ∈ H, (iidLaw D n).real (bad θ) ≤ δ * (2 : ℝ) ^ (-L θ) := by
    intro θ hθ
    exact iid_product_hoeffding_kraft_tail D (loss θ) (hm θ hθ) (hb θ hθ)
      (L θ) (hL θ hθ) hn hδ hδ₁
  have hevent : {xs | ∃ θ ∈ H,
      (∫ z, loss θ z ∂D) - empiricalMean (loss θ) xs > hoeffdingKraftThreshold (L θ) δ n} =
      ⋃ θ ∈ H, bad θ := by ext xs; simp [bad]
  rw [hevent]
  calc (iidLaw D n).real (⋃ θ ∈ H, bad θ)
      ≤ ∑ θ ∈ H, (iidLaw D n).real (bad θ) :=
        measure_toReal_biUnion_finset_le (iidLaw D n) H bad
    _ ≤ ∑ θ ∈ H, δ * (2 : ℝ) ^ (-L θ) := Finset.sum_le_sum htail
    _ = δ * ∑ θ ∈ H, (2 : ℝ) ^ (-L θ) := (Finset.mul_sum _ _ _).symm
    _ ≤ δ := by nlinarith

/-- Countably many nonzero-empirical-error rules under `D^n`, with the same fixed Kraft
codebook. Countable subadditivity is applied to the derived Hoeffding tails. -/
theorem iid_product_countable_simultaneous_generalization {Z : Type*} [MeasurableSpace Z]
    (D : Measure Z) [IsProbabilityMeasure D] (loss : ℕ → Z → ℝ)
    (hm : ∀ k, Measurable (loss k)) (hb : ∀ k z, loss k z ∈ Set.Icc (0 : ℝ) 1)
    (L : ℕ → ℝ) (hL : ∀ k, 0 < L k)
    (hsum : Summable (fun k ↦ (2 : ℝ) ^ (-L k)))
    (hkraft : (∑' k, (2 : ℝ) ^ (-L k)) ≤ 1)
    {n : ℕ} (hn : 1 ≤ n) {δ : ℝ} (hδ : 0 < δ) (hδ₁ : δ < 1) :
    (iidLaw D n).real {xs | ∃ k,
      (∫ z, loss k z ∂D) - empiricalMean (loss k) xs > hoeffdingKraftThreshold (L k) δ n} ≤ δ := by
  let P := iidLaw D n
  let : IsProbabilityMeasure P := inferInstanceAs
    (IsProbabilityMeasure (Measure.pi (fun _ : Fin n ↦ D)))
  let bad := fun k ↦ {xs : Fin n → Z |
    (∫ z, loss k z ∂D) - empiricalMean (loss k) xs > hoeffdingKraftThreshold (L k) δ n}
  have htail : ∀ k, P (bad k) ≤ ENNReal.ofReal (δ * (2 : ℝ) ^ (-L k)) := by
    intro k
    rw [← ENNReal.ofReal_toReal (measure_ne_top P (bad k))]
    exact ENNReal.ofReal_le_ofReal
      (iid_product_hoeffding_kraft_tail D (loss k) (hm k) (hb k) (L k) (hL k) hn hδ hδ₁)
  have hmass : (∑' k, δ * (2 : ℝ) ^ (-L k)) ≤ δ := by
    rw [tsum_mul_left]
    nlinarith
  have hprob : P (⋃ k, bad k) ≤ ENNReal.ofReal δ := by
    calc P (⋃ k, bad k) ≤ ∑' k, P (bad k) := measure_iUnion_le bad
      _ ≤ ∑' k, ENNReal.ofReal (δ * (2 : ℝ) ^ (-L k)) := tsum_le_tsum htail
      _ = ENNReal.ofReal (∑' k, δ * (2 : ℝ) ^ (-L k)) :=
        (ENNReal.ofReal_tsum_of_nonneg
          (fun k ↦ mul_nonneg hδ.le (Real.rpow_nonneg (by norm_num) _))
          (hsum.mul_left δ)).symm
      _ ≤ ENNReal.ofReal δ := ENNReal.ofReal_le_ofReal hmass
  have hevent : {xs | ∃ k,
      (∫ z, loss k z ∂D) - empiricalMean (loss k) xs > hoeffdingKraftThreshold (L k) δ n} =
      ⋃ k, bad k := by ext xs; simp [bad]
  rw [hevent]
  exact (ENNReal.toReal_mono ENNReal.ofReal_ne_top hprob).trans_eq
    (ENNReal.toReal_ofReal hδ.le)

/-- Eq. S.9 with an empirically certified positive guard lower bound. The joint-error
upper bound and guard lower bound may be obtained simultaneously from the IID theorem
by including error indicators and complemented guard indicators in the same Kraft family. -/
theorem empirical_guard_lower_confidence_bound (joint coverage jointUpper guardLower : ℝ)
    (hjoint : 0 ≤ joint) (hupper : joint ≤ jointUpper)
    (hcover : joint ≤ coverage) (hlower : guardLower ≤ coverage) (hpos : 0 < guardLower) :
    joint / coverage ≤ min 1 (jointUpper / guardLower) := by
  have hcovpos : 0 < coverage := lt_of_lt_of_le hpos hlower
  apply le_min ((div_le_one hcovpos).mpr hcover)
  exact (div_le_div_of_nonneg_right hupper hcovpos.le).trans
    (div_le_div_of_nonneg_left (hjoint.trans hupper) hpos hlower)

/-- Boolean-event loss, used for joint guarded errors and complemented guard indicators. -/
noncomputable def eventLoss {Z : Type*} (E : Set Z) : Z → ℝ := E.indicator (fun _ ↦ 1)

theorem event_loss_mean {Z : Type*} [MeasurableSpace Z] (D : Measure Z)
    (E : Set Z) (hE : MeasurableSet E) :
    (∫ z, eventLoss E z ∂D) = D.real E := by
  simp [eventLoss, integral_indicator hE, measureReal_def]

/-- A fully sampled guard-confidence statement. The pre-data family contains both joint
error and complemented guard events, under one Kraft budget. A false conditional bound
with a positive empirical guard lower bound is contained in that family's Hoeffding bad
event, so its actual `D^n` probability is at most `δ`. -/
theorem iid_guard_lower_confidence_conditional_error {Z Θ : Type*} [MeasurableSpace Z]
    (D : Measure Z) [IsProbabilityMeasure D] (H : Finset Θ)
    (events : Θ → Set Z) (hevents : ∀ θ ∈ H, MeasurableSet (events θ))
    (jointIndex guardComplementIndex : Θ) (hj : jointIndex ∈ H) (hg : guardComplementIndex ∈ H)
    (G ψ : Set Z) (hG : MeasurableSet G)
    (jointDef : events jointIndex = G ∩ ψᶜ) (guardDef : events guardComplementIndex = Gᶜ)
    (L : Θ → ℝ) (hL : ∀ θ ∈ H, 0 < L θ)
    (hkraft : ∑ θ ∈ H, (2 : ℝ) ^ (-L θ) ≤ 1)
    {n : ℕ} (hn : 1 ≤ n) {δ : ℝ} (hδ : 0 < δ) (hδ₁ : δ < 1) :
    (iidLaw D n).real {xs |
      let lower := 1 - empiricalMean (eventLoss (events guardComplementIndex)) xs -
        hoeffdingKraftThreshold (L guardComplementIndex) δ n
      let upper := empiricalMean (eventLoss (events jointIndex)) xs +
        hoeffdingKraftThreshold (L jointIndex) δ n
      0 < lower ∧ condTriggerError D G ψ > min 1 (upper / lower)} ≤ δ := by
  let : IsProbabilityMeasure (iidLaw D n) := inferInstanceAs
    (IsProbabilityMeasure (Measure.pi (fun _ : Fin n ↦ D)))
  have hbounded : ∀ θ ∈ H, ∀ z, eventLoss (events θ) z ∈ Set.Icc (0 : ℝ) 1 := by
    intro θ _ z
    by_cases hz : z ∈ events θ <;> simp [eventLoss, Set.indicator, hz]
  have hsampled := iid_product_simultaneous_generalization D H
    (fun θ ↦ eventLoss (events θ))
    (fun θ hθ ↦ measurable_const.indicator (hevents θ hθ)) hbounded L hL hkraft hn hδ hδ₁
  apply le_trans (measureReal_mono (s₂ := {xs | ∃ θ ∈ H,
    (∫ z, eventLoss (events θ) z ∂D) - empiricalMean (eventLoss (events θ)) xs >
      hoeffdingKraftThreshold (L θ) δ n}) ?_) hsampled
  intro xs hfalse
  by_contra hno
  have hjoint : D.real (G ∩ ψᶜ) ≤ empiricalMean (eventLoss (events jointIndex)) xs +
      hoeffdingKraftThreshold (L jointIndex) δ n := by
    have hnot := not_lt.mp (fun h ↦ hno ⟨jointIndex, hj, h⟩)
    rw [event_loss_mean D _ (hevents _ hj), jointDef] at hnot
    rw [jointDef]
    linarith
  have hguard : 1 - empiricalMean (eventLoss (events guardComplementIndex)) xs -
      hoeffdingKraftThreshold (L guardComplementIndex) δ n ≤ D.real G := by
    have hnot := not_lt.mp (fun h ↦ hno ⟨guardComplementIndex, hg, h⟩)
    rw [event_loss_mean D _ (hevents _ hg), guardDef,
      probReal_compl_eq_one_sub hG] at hnot
    rw [guardDef]
    linarith
  exact (not_lt_of_ge (empirical_guard_lower_confidence_bound _ _ _ _ measureReal_nonneg
    hjoint (measureReal_mono Set.inter_subset_left) hguard hfalse.1)) hfalse.2

/-- Positive sampling witness: under the deterministic one-point distribution, every IID
coordinate is genuinely the supported point with probability one, for any positive `n`. -/
theorem iid_supported_world_positive_witness (n : ℕ) :
    (iidLaw (Measure.dirac true) n).real {xs | ∀ i, xs i = true} = 1 := by
  have h := iid_law_zero_error_probability (Measure.dirac true)
    ({false} : Set Bool) (by trivial) n
  have hset : {xs : Fin n → Bool | ∀ i, xs i ∉ ({false} : Set Bool)} =
      {xs | ∀ i, xs i = true} := by
    ext xs
    simp only [Set.mem_ofPred_eq, Set.mem_singleton_iff, Bool.not_eq_false]
  rw [hset] at h
  simpa using h

/-- Finite, attained minimization supplies the existence missing from pairwise comparisons. -/
theorem finite_objective_minimum {D : Type*} (choices : Finset D) (hne : choices.Nonempty)
    (J : D → ℝ) : ∃ d ∈ choices, ∀ e ∈ choices, J d ≤ J e := by
  classical
  let values := choices.image J
  have hv : values.Nonempty := hne.image J
  obtain ⟨d, hd, heq⟩ := Finset.mem_image.mp (Finset.min'_mem values hv)
  refine ⟨d, hd, fun e he ↦ ?_⟩
  rw [heq]
  exact Finset.min'_le values (J e) (Finset.mem_image_of_mem J he)

/-- The safe infimum is a real infimum over the finite nonempty safe feasible set. -/
noncomputable def safeInfimum {D : Type*} (choices : Finset D) (J₀ risk : D → ℝ) : ℝ :=
  sInf (J₀ '' {d | d ∈ choices ∧ risk d = 0})

theorem safe_infimum_attained {D : Type*} (choices : Finset D) (J₀ risk : D → ℝ)
    (hsafe : ∃ d ∈ choices, risk d = 0) :
    ∃ a ∈ choices, risk a = 0 ∧ J₀ a = safeInfimum choices J₀ risk ∧
      ∀ b ∈ choices, risk b = 0 → J₀ a ≤ J₀ b := by
  classical
  let S := choices.filter (fun d ↦ risk d = 0)
  have hS : S.Nonempty := by
    obtain ⟨a, ha, hra⟩ := hsafe
    exact ⟨a, Finset.mem_filter.mpr ⟨ha, hra⟩⟩
  obtain ⟨a, ha, hmin⟩ := finite_objective_minimum S hS J₀
  have ha' := Finset.mem_filter.mp ha
  have hb : BddBelow (J₀ '' {d | d ∈ choices ∧ risk d = 0}) :=
    ⟨J₀ a, by rintro _ ⟨b, hb, rfl⟩; exact hmin b (Finset.mem_filter.mpr hb)⟩
  have heq : safeInfimum choices J₀ risk = J₀ a := by
    apply le_antisymm (csInf_le hb ⟨a, ha', rfl⟩)
    exact le_csInf ⟨J₀ a, a, ha', rfl⟩
      (by rintro _ ⟨b, hb', rfl⟩; exact hmin b (Finset.mem_filter.mpr hb'))
  exact ⟨a, ha'.1, ha'.2, heq.symm,
    fun b hb hr ↦ hmin b (Finset.mem_filter.mpr ⟨hb, hr⟩)⟩

/-- S.11(3), exact global criterion. The left side excludes ALL safe global minimizers;
the right side compares one unsafe decision against the attained safe infimum. -/
theorem global_safe_infimum_iff {D : Type*} (choices : Finset D) (J₀ risk : D → ℝ)
    (hsafe : ∃ d ∈ choices, risk d = 0) (μ : ℝ) :
    (∀ d ∈ choices, (∀ e ∈ choices, J₀ d + μ * risk d ≤ J₀ e + μ * risk e) →
      risk d ≠ 0) ↔
    ∃ d ∈ choices, risk d ≠ 0 ∧ J₀ d + μ * risk d < safeInfimum choices J₀ risk := by
  obtain ⟨a, ha, hra, heq, hamin⟩ := safe_infimum_attained choices J₀ risk hsafe
  constructor
  · intro hexcludes
    obtain ⟨d, hd, hmin⟩ := finite_objective_minimum choices ⟨a, ha⟩
      (fun d ↦ J₀ d + μ * risk d)
    have hrd := hexcludes d hd hmin
    refine ⟨d, hd, hrd, lt_of_le_of_ne ?_ ?_⟩
    · simpa [hra, heq] using hmin a ha
    · intro hsame
      have hamin' : ∀ e ∈ choices, J₀ a + μ * risk a ≤ J₀ e + μ * risk e := by
        intro e he
        simpa [hra, heq, ← hsame] using hmin e he
      exact hexcludes a ha hamin' hra
  · rintro ⟨d, hd, _, hlt⟩ a' ha' hmin hra'
    have hsafe_le := hamin a' ha' hra'
    have hle := hmin d hd
    rw [hra', mul_zero, add_zero] at hle
    linarith

/-- C68(d)/S.11(3): bounded safe cost advantage plus a positive unsafe risk floor
makes every global minimizer safe once `μ > B/ρ_min`. -/
theorem finite_penalty_preserves_safety {D : Type*} (choices : Finset D) (J₀ risk : D → ℝ)
    (hsafe : ∃ d ∈ choices, risk d = 0) (B ρ μ : ℝ)
    (hμ₀ : 0 ≤ μ) (hρ : 0 < ρ) (hμ : B / ρ < μ)
    (risk_floor : ∀ d ∈ choices, risk d ≠ 0 → ρ ≤ risk d)
    (cost_gap : ∀ d ∈ choices, risk d ≠ 0 → safeInfimum choices J₀ risk - J₀ d ≤ B) :
    ∀ d ∈ choices, (∀ e ∈ choices, J₀ d + μ * risk d ≤ J₀ e + μ * risk e) →
      risk d = 0 := by
  obtain ⟨a, ha, hra, heq, _⟩ := safe_infimum_attained choices J₀ risk hsafe
  have hμρ : B < μ * ρ := (div_lt_iff₀ hρ).mp hμ
  intro d hd hmin
  by_contra hr
  have hfloor := mul_le_mul_of_nonneg_left (risk_floor d hd hr) hμ₀
  have hgap := cost_gap d hd hr
  have hle := hmin a ha
  rw [hra, mul_zero, add_zero, heq] at hle
  linarith

/-- C70(d): risky guessing beats costly rereading, yet the third, safe zero-cost unknown
decision is the unique global minimizer. Actions are 0=guess, 1=reread, 2=unknown. -/
theorem safe_unknown_defeats_pairwise_penalty_argument :
    let J₀ : Fin 3 → ℝ := fun d ↦ if d = 1 then 6 else 0
    let risk : Fin 3 → ℝ := fun d ↦ if d = 0 then 1 else 0
    (J₀ 0 + 5 * risk 0 < J₀ 1 + 5 * risk 1) ∧
      risk 2 = 0 ∧
      (∀ d, J₀ 2 + 5 * risk 2 ≤ J₀ d + 5 * risk d) ∧
      (∀ d, (∀ e, J₀ d + 5 * risk d ≤ J₀ e + 5 * risk e) → d = 2) := by
  dsimp only
  refine ⟨by norm_num, by norm_num, ?_, ?_⟩
  · intro d
    fin_cases d <;> norm_num
  · intro d hmin
    have h := hmin 2
    fin_cases d
    · norm_num at h
    · norm_num at h
    · rfl

end AlayaFormal.Epistemic.GuardedRuleGeneralization
