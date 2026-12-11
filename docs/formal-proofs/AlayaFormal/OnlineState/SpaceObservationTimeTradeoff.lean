module

public import Mathlib.Algebra.BigOperators.Group.Finset.Basic
public import Mathlib.Algebra.BigOperators.Ring.Finset
public import Mathlib.Algebra.BigOperators.Field
public import Mathlib.Algebra.BigOperators.Fin
public import Mathlib.Algebra.Order.BigOperators.Group.Finset
public import Mathlib.Algebra.Order.Floor.Ring
public import Mathlib.Algebra.Order.Floor.Semiring
public import Mathlib.Algebra.Polynomial.Basic
public import Mathlib.Algebra.Polynomial.Eval.Defs
public import Mathlib.Analysis.SpecialFunctions.Log.Basic
public import Mathlib.Analysis.SpecialFunctions.Pow.Real
public import Mathlib.Data.Finset.Basic
public import Mathlib.Data.Finset.Card
public import Mathlib.Data.Finset.Image
public import Mathlib.Data.Finset.Lattice.Fold
public import Mathlib.Data.Finset.Powerset
public import Mathlib.Data.Fintype.Basic
public import Mathlib.Data.Fintype.BigOperators
public import Mathlib.Data.Fintype.Card
public import Mathlib.Data.Fintype.Pi
public import Mathlib.Data.Fintype.Pigeonhole
public import Mathlib.Data.Fintype.Powerset
public import Mathlib.Data.Fintype.Prod
public import Mathlib.Data.Fintype.Sigma
public import Mathlib.Data.Matrix.Basic
public import Mathlib.Algebra.Order.Monoid.WithTop
public import Mathlib.LinearAlgebra.Matrix.Determinant.Basic
public import Mathlib.LinearAlgebra.Matrix.NonsingularInverse
public import Mathlib.Order.Interval.Finset.Nat
public import Mathlib.Tactic.FieldSimp
public import Mathlib.Tactic.Linarith
public import Mathlib.Tactic.LinearCombination
public import Mathlib.Tactic.NormNum
public import Mathlib.Tactic.Positivity
public import Mathlib.Tactic.Ring

@[expose] public section

/-!
# Space–Observation–Computation Trade-Offs and Joint Conjunctive Proof Paging

Formalizes Volume I §3.5 (**Theorem 2H(1)–(5)**, Eqs. 4.1t–4.1x), Volume II **Theorem 5C(4)**,
Volume III Part I §C.8 complete self-contained proofs, and Volume IV Counterexamples
**C69(b), C71(b), C72(a)–(b)**:

- **Theorem 2H(1) (Eq. 4.1t)**:
  Resource-closed finite bounded synthesis over an `N_E`-state environment-monitor model with
  branching `≤ d`, binary program descriptions of length `≤ L` (`|programs| < 2^(L+1)`),
  mutable resident configuration `Z` (`|Z| ≤ 2^M`, reading only `(z, visibleObs)` and blind to
  hidden environment state `e` and verifier counters `(b, h)`), saturating budget vector `b`
  (`∏ j, (B j + 2)`), and step counter `h ∈ Fin (H + 2)` forming a strictly acyclic product DAG;
  constructive decidability, exact positive/negative certificate dichotomy, enumeration bound
  Eq. (4.1t), strict quantifier-order separation (`∃ P ∀ e₀` vs `∀ e₀ ∃ P`) on the 3-slot
  hidden-witness archive at `B_obs = 1`, and 6-term wall-clock ledger soundness.
- **Theorem 2H(2) & Counterexample C72(a) (Eq. 4.1u)**:
  Exact binary adaptive probe Kraft identity `∑ ℓ ∈ leaves T, (1 / 2)^(leafDepth ℓ) = 1`, leaf
  bound `≤ 2^B_obs`, deterministic (`κ_q ≤ K_mem * 2^B_obs`) and randomized minimax
  (`(1 - δ) * κ_q ≤ K_mem * 2^B_obs`) action-incompatibility lower bounds; unverified binary
  existence (`2^U` states, `0` probes) vs `(I-Faith)` physical witness probing tight bound
  `N^U ≤ K_mem * P_obs^U` via direct cross-topic lexicographic fiber-volume induction,
  bucket inverted-index achievability with exact equality when `P_obs ∣ N` (C72(a)), and the
  `[3]^2` cyclic `2 × 2` combinatorial-rectangle encoder achieving `K_mem = 3, P_obs = 2`.
- **Theorem 2H(3) (Eq. 4.1v)**:
  Exact Cauchy determinant recursion and nonsingularity `(cauchyMatrix α β).det ≠ 0` over any
  field, nonsingularity of all square Cauchy submatrices, exact affine fiber cardinality
  `= q^(N - d - k)`, `q`-ary adaptive cell-probe Kraft identity, single-epoch tail bound
  `≤ K_mem * q^(N - k)`, single-epoch expected output bound `< k₀ + 2`, unconditional multi-epoch
  product lower bound `N < (k₀ + 2) * (P_obs / (N / 2) + 1)` (transferring to `T_comp` under the
  explicit operational accounting premise `P_obs ≤ T_comp`), plus the three
  matching constructive regimes (streaming, polynomial interpolation/evaluation, persistent delta).
- **Theorem 2H(4), Theorem 5C(4) & Counterexample C69(b) (Eq. 4.1w)**:
  Chain/tree DP prefix and rerooted complement dual tables `Out_v(a)`, purely local single-bag
  candidate-addition certification `m_new = min m_old (inf_a (φ'_v(a) + Out_v(a)))` and
  `ι_t = log(m_old / m_new)`, 2-bag bridge failure of isolated single-bag pruning (`ι^(1) = 0`,
  `ι^(2) = 0`, `ι^(1,2) = log(M / ε) > 0`, C69(b)), cutset-conditioning min-sum equivalence, and
  Eq. (4.1w) three-tier checkpoint relations.
- **Theorem 2H(5) & Counterexamples C71(b), C72(b) (Eq. 4.1x)**:
  Separation between fixed-stream optimal paging and joint proof selection (C71(b)), conjunctive
  AND–OR proof menu streams with `R_rev` clause-invalidation revisions, phase minimal union-tree
  online algorithm `Alg_UnionSurv`, inductive static-`O` completeness lemma, disjoint half-open
  interval `(t_r, t_{r+1}]` lower bound on joint offline `OPT(h)`, universe-independent competitive
  bound Eq. (4.1x) and `s * m * (Loads_OPT + R_rev)` specialization, plus deterministic online
  lower bounds (`≥ s * m` single-phase disjoint pools and `≥ 3` per phase vs `1` multi-phase
  anchor-splitting adversary, C72(b)).

Module cohesion note: all five sections formalize the five clauses of Theorem 2H (Vol. I §3.5,
Vol. III §C.8) together with its coupled Theorem 5C(4) local dual step and tightness
counterexamples C69(b), C71(b), C72(a)–(b) under a unified space–observation–computation model.

Coverage boundary: external Karatsuba and Giorgi–Grenet–Roche [R100] multipoint-evaluation
operation counts remain parameterized complexity profiles; the recursive rational-block identities
and degree bounds do not certify those external implementations' operation counts.
The strengthened admissions, node-memoized verifier, two-phase cutset profile, live-menu adapter,
workspace ledger and extended-real branching model below are the resource-faithful interfaces.
The earlier self-reported resident cap, run-enumerating decision instance and multiplicative
cutset profile retain their original signatures. They alone do not establish those stronger claims.
The legacy offline execution permits reloading withdrawn clauses; the live-cache extension states
the missing physical validity invariant explicitly.
-/

namespace AlayaFormal.OnlineState.SpaceObservationTimeTradeoff

open scoped Matrix

/-! ## Section 1: Theorem 2H(1) — Resource-Closed Finite Bounded Synthesis & Six-Term Ledger -/

/-- Geometric sum `∑_{ℓ=0}^L 2^ℓ = 2^(L+1) - 1` counting binary program descriptions of length
at most `L`. -/
theorem sum_two_pow_range (L : ℕ) :
    ∑ ℓ ∈ Finset.range (L + 1), (2 : ℕ) ^ ℓ = 2 ^ (L + 1) - 1 := by
  induction L with
  | zero => simp
  | succ k ih =>
    rw [Finset.sum_range_succ, ih]
    have hpos : 1 ≤ 2 ^ (k + 1) := Nat.one_le_pow (k + 1) 2 (by omega)
    have hpow : 2 ^ (k + 1 + 1) = 2 ^ (k + 1) + 2 ^ (k + 1) := by ring
    omega

/-- Binary program descriptions of bit-length `ℓ ≤ L`. -/
abbrev BinaryProgramCode (L : ℕ) : Type :=
  Σ ℓ : Fin (L + 1), (Fin ℓ.val → Bool)

/-- Exact total count `2^(L+1) - 1` of binary program descriptions of length `≤ L`. -/
theorem card_binaryProgramCode (L : ℕ) :
    Fintype.card (BinaryProgramCode L) = 2 ^ (L + 1) - 1 := by
  classical
  simp only [BinaryProgramCode, Fintype.card_sigma, Fintype.card_fun, Fintype.card_bool,
    Fintype.card_fin]
  rw [Fin.sum_univ_eq_sum_range (fun ℓ ↦ 2 ^ ℓ) (L + 1), sum_two_pow_range]

/-- Any set `progSet` of candidate programs indexed by binary descriptions of length `≤ L` has
`|progSet| ≤ 2^(L+1) - 1 < 2^(L+1)`. -/
theorem card_candidatePrograms_lt {L : ℕ} (progSet : Finset (BinaryProgramCode L)) :
    progSet.card ≤ 2 ^ (L + 1) - 1 ∧ progSet.card < 2 ^ (L + 1) := by
  have hle : progSet.card ≤ Fintype.card (BinaryProgramCode L) := Finset.card_le_univ progSet
  rw [card_binaryProgramCode] at hle
  have hpos : 1 ≤ 2 ^ (L + 1) := Nat.one_le_pow (L + 1) 2 (by omega)
  exact ⟨hle, by omega⟩

/-- Verifier saturating budget counter vector: coordinate `j` tracks `{0, ..., B j}` plus
saturated overflow value `B j + 1` (`Fin (B j + 2)`). -/
@[reducible] def BudgetVec {J : Type*} (B : J → ℕ) : Type _ :=
  ∀ j : J, Fin (B j + 2)

noncomputable instance budgetVecFintype {J : Type*} [Fintype J] (B : J → ℕ) :
    Fintype (BudgetVec B) := by
  classical
  unfold BudgetVec
  infer_instance

/-- Exact cardinality `∏ j, (B j + 2)` of the verifier budget counter space. -/
theorem card_budgetVec {J : Type*} [Fintype J] (B : J → ℕ) :
    Fintype.card (BudgetVec B) = ∏ j : J, (B j + 2) := by
  classical
  unfold BudgetVec
  simp

/-- Initial zero resource consumption vector. -/
def zeroBudget {J : Type*} (B : J → ℕ) : BudgetVec B :=
  fun j ↦ ⟨0, Nat.zero_lt_succ (B j + 1)⟩

/-- Saturating resource accumulation `min(B j + 1, b_j + cost_j)` preserving the finite domain. -/
def advanceBudget {J : Type*} (B : J → ℕ) (b : BudgetVec B) (cost : J → ℕ) : BudgetVec B :=
  fun j ↦ ⟨min (B j + 1) ((b j).val + cost j), Nat.lt_succ_of_le (Nat.min_le_left _ _)⟩

/-- Decidable check that no resource coordinate overflowed its budget `B j`. -/
def withinBudgetBool {J : Type*} [Fintype J] (B : J → ℕ) (b : BudgetVec B) : Bool :=
  decide (∀ j : J, (b j).val ≤ B j)

lemma withinBudgetBool_eq_true_iff {J : Type*} [Fintype J] (B : J → ℕ) (b : BudgetVec B) :
    withinBudgetBool B b = true ↔ ∀ j : J, (b j).val ≤ B j := by
  simp [withinBudgetBool]

/-- Public finite environment-monitor transition system `ℰ` with hidden initial states `E₀`,
visible observation projection `observe`, nondeterministic environment branching `≤ branchBound`,
and decidable step-safety / terminal-completion predicates. -/
structure EnvMonitorModel (E Obs Act Z J : Type*) where
  E₀ : Finset E
  observe : E → Obs
  transitions : E → Act → Finset (E × (J → ℕ))
  branchBound : ℕ
  hBranch : ∀ e a, (transitions e a).card ≤ branchBound
  stepSafe : E → Z → Act → Bool
  terminalGoal : E → Z → Bool

/-- Fixed-ISA candidate program whose transition `step : Z → Obs → Act × Z` reads ONLY the
resident mutable configuration `z : Z` and current visible observation `Obs` (strictly blind to
hidden components of `e : E` and verifier counters `(b, h)`). -/
structure CandidateProgram (Obs Act Z : Type*) where
  z₀ : Z
  step : Z → Obs → Act × Z
  isHalting : Z → Bool
  mutableBits : ℕ
  programResidentBits : ℕ

/-- Physical total resident memory cap `M_mutable + L_resident + M_model_resident ≤ M_max`. -/
def residentCapBool {Obs Act Z : Type*} (P : CandidateProgram Obs Act Z)
    (M_model_resident M_max : ℕ) : Bool :=
  decide (P.mutableBits + P.programResidentBits + M_model_resident ≤ M_max)

/-- Verifier product configuration `(e, z, b, h)` combining environment-monitor state `e ∈ E`,
program mutable configuration `z ∈ Z`, saturating budget vector `b`, and step counter
`h ∈ Fin (H + 2)`. -/
@[reducible] def ProdConfig (E Z : Type*) {J : Type*} (B : J → ℕ) (H : ℕ) : Type _ :=
  E × Z × BudgetVec B × Fin (H + 2)

noncomputable instance prodConfigFintype {E Z J : Type*}
    [Fintype E] [Fintype Z] [Fintype J] (B : J → ℕ) (H : ℕ) :
    Fintype (ProdConfig E Z B H) := by
  unfold ProdConfig
  infer_instance

/-- Exact product configuration space size `|E| * |Z| * (∏ j, (B j + 2)) * (H + 2)`. -/
theorem card_prodConfig {E Z J : Type*} [Fintype E] [Fintype Z] [Fintype J]
    (B : J → ℕ) (H : ℕ) :
    Fintype.card (ProdConfig E Z B H) =
      Fintype.card E * Fintype.card Z * (∏ j : J, (B j + 2)) * (H + 2) := by
  change Fintype.card (E × Z × BudgetVec B × Fin (H + 2)) = _
  rw [Fintype.card_prod, Fintype.card_prod, Fintype.card_prod,
    card_budgetVec, Fintype.card_fin]
  ring

/-- Product configuration graph node upper bound `N_E * 2^M * (H + 2) * ∏ j, (B j + 2)` and full
candidate enumeration edge-check operation upper bound Eq. (4.1t). -/
theorem synthesis_enumeration_bound_4_1t
    {E Z J : Type*} [Fintype E] [Fintype Z] [Fintype J]
    {L N_E M H d C_check : ℕ} (B : J → ℕ)
    (progSet : Finset (BinaryProgramCode L))
    (hE : Fintype.card E = N_E)
    (hZ : Fintype.card Z ≤ 2 ^ M) :
    Fintype.card (ProdConfig E Z B H) ≤
        N_E * 2 ^ M * (H + 2) * (∏ j : J, (B j + 2)) ∧
      progSet.card * (Fintype.card (ProdConfig E Z B H) * d * C_check) ≤
        (2 ^ (L + 1) - 1) * (N_E * 2 ^ M * (H + 2) * (∏ j : J, (B j + 2)) * d * C_check) := by
  have hCfgEq := card_prodConfig (E := E) (Z := Z) B H
  have hCfgLe :
      Fintype.card (ProdConfig E Z B H) ≤ N_E * 2 ^ M * (H + 2) * (∏ j : J, (B j + 2)) := by
    rw [hCfgEq, hE]
    calc
      N_E * Fintype.card Z * (∏ j : J, (B j + 2)) * (H + 2)
          = (N_E * (H + 2) * (∏ j : J, (B j + 2))) * Fintype.card Z := by ring
      _ ≤ (N_E * (H + 2) * (∏ j : J, (B j + 2))) * 2 ^ M := Nat.mul_le_mul_left _ hZ
      _ = N_E * 2 ^ M * (H + 2) * (∏ j : J, (B j + 2)) := by ring
  have hProg := (card_candidatePrograms_lt progSet).1
  refine ⟨hCfgLe, ?_⟩
  have hInner :
      Fintype.card (ProdConfig E Z B H) * d * C_check ≤
        N_E * 2 ^ M * (H + 2) * (∏ j : J, (B j + 2)) * d * C_check := by
    exact Nat.mul_le_mul_right C_check (Nat.mul_le_mul_right d hCfgLe)
  exact Nat.mul_le_mul hProg hInner

/-- Initial product configuration `(e₀, P.z₀, 0, 0)` for initial hidden state `e₀`. -/
def initProdConfig {E Obs Act Z J : Type*} (B : J → ℕ) (H : ℕ)
    (P : CandidateProgram Obs Act Z) (e₀ : E) : ProdConfig E Z B H :=
  (e₀, P.z₀, zeroBudget B, ⟨0, Nat.zero_lt_succ (H + 1)⟩)

/-- Outgoing product transitions from `cfg = (e, z, b, h)`: empty once `P.isHalting z` or
`h = H + 1`; otherwise advances `h ↦ h + 1` along every environment transition branch. -/
def prodSuccessors {E Obs Act Z J : Type*} [DecidableEq E] [DecidableEq Z]
    [Fintype J] [DecidableEq J]
    (env : EnvMonitorModel E Obs Act Z J) (B : J → ℕ) (H : ℕ)
    (P : CandidateProgram Obs Act Z) (cfg : ProdConfig E Z B H) :
    Finset (ProdConfig E Z B H) :=
  if P.isHalting cfg.2.1 = true then
    ∅
  else if hCap : cfg.2.2.2.val < H + 1 then
    (env.transitions cfg.1 (P.step cfg.2.1 (env.observe cfg.1)).1).image (fun ec ↦
      (ec.1, (P.step cfg.2.1 (env.observe cfg.1)).2,
        advanceBudget B cfg.2.2.1 ec.2, ⟨cfg.2.2.2.val + 1, Nat.succ_lt_succ hCap⟩))
  else
    ∅

/-- Outgoing product branching from every configuration is bounded by `env.branchBound`. -/
theorem card_prodSuccessors_le {E Obs Act Z J : Type*} [DecidableEq E] [DecidableEq Z]
    [Fintype J] [DecidableEq J]
    (env : EnvMonitorModel E Obs Act Z J) (B : J → ℕ) (H : ℕ)
    (P : CandidateProgram Obs Act Z) (cfg : ProdConfig E Z B H) :
    (prodSuccessors env B H P cfg).card ≤ env.branchBound := by
  unfold prodSuccessors
  split_ifs
  · exact Nat.zero_le _
  · exact le_trans Finset.card_image_le (env.hBranch _ _)
  · exact Nat.zero_le _

/-- Every transition in the product configuration graph strictly increments `h`, making the
product graph a strict finite DAG of depth `≤ H + 1`. -/
theorem prodSuccessors_step_strict_lt {E Obs Act Z J : Type*} [DecidableEq E] [DecidableEq Z]
    [Fintype J] [DecidableEq J]
    (env : EnvMonitorModel E Obs Act Z J) (B : J → ℕ) (H : ℕ)
    (P : CandidateProgram Obs Act Z) {cfg cfg' : ProdConfig E Z B H}
    (hmem : cfg' ∈ prodSuccessors env B H P cfg) :
    cfg.2.2.2.val + 1 = cfg'.2.2.2.val := by
  unfold prodSuccessors at hmem
  split_ifs at hmem
  · simp at hmem
  · rcases Finset.mem_image.mp hmem with ⟨ec, _, rfl⟩
    rfl
  · simp at hmem

/-- Acyclicity corollary: no product configuration can transition back to itself or to any
configuration with less-or-equal step counter. -/
theorem prodGraph_no_self_or_back_edge {E Obs Act Z J : Type*} [DecidableEq E] [DecidableEq Z]
    [Fintype J] [DecidableEq J]
    (env : EnvMonitorModel E Obs Act Z J) (B : J → ℕ) (H : ℕ)
    (P : CandidateProgram Obs Act Z) {cfg cfg' : ProdConfig E Z B H}
    (hmem : cfg' ∈ prodSuccessors env B H P cfg) :
    ¬ (cfg'.2.2.2.val ≤ cfg.2.2.2.val) := by
  have hstep := prodSuccessors_step_strict_lt env B H P hmem
  omega

/-- Local node safety check on a reachable product configuration `cfg = (e, z, b, h)`:
physical resident cap holds, and if `P` has not halted at `z` and `h ≤ H`, the emitted action is
step-safe and has at least one legal environment transition (no invalid deadlock). -/
def localNodeSafeBool {E Obs Act Z J : Type*} {B : J → ℕ}
    (env : EnvMonitorModel E Obs Act Z J) (H M_model_resident M_max : ℕ)
    (P : CandidateProgram Obs Act Z) (cfg : ProdConfig E Z B H) : Bool :=
  residentCapBool P M_model_resident M_max &&
    if P.isHalting cfg.2.1 then
      true
    else if cfg.2.2.2.val < H + 1 then
      let act := (P.step cfg.2.1 (env.observe cfg.1)).1
      env.stepSafe cfg.1 cfg.2.1 act && decide (env.transitions cfg.1 act).Nonempty
    else
      true

/-- Terminal completion check on a leaf product configuration `cfg = (e, z, b, h)`:
`P` halted within horizon `h ≤ H`, within all resource budgets `B`, and satisfies `terminalGoal`. -/
def localTerminalValidBool {E Obs Act Z J : Type*} [Fintype J]
    (env : EnvMonitorModel E Obs Act Z J) (B : J → ℕ) (H : ℕ)
    (P : CandidateProgram Obs Act Z) (cfg : ProdConfig E Z B H) : Bool :=
  P.isHalting cfg.2.1 &&
    decide (cfg.2.2.2.val ≤ H) &&
    withinBudgetBool B cfg.2.2.1 &&
    env.terminalGoal cfg.1 cfg.2.1

/-- Complete finite-horizon execution traces of length `≤ fuel + 1` starting at `cfg`. -/
def runsFrom {E Obs Act Z J : Type*} [DecidableEq E] [DecidableEq Z]
    [Fintype J] [DecidableEq J]
    (env : EnvMonitorModel E Obs Act Z J) (B : J → ℕ) (H : ℕ)
    (P : CandidateProgram Obs Act Z) :
    ℕ → ProdConfig E Z B H → Finset (List (ProdConfig E Z B H))
  | 0, cfg => {[cfg]}
  | fuel + 1, cfg =>
    let succs := prodSuccessors env B H P cfg
    if succs = ∅ then
      {[cfg]}
    else
      succs.biUnion (fun cfg' ↦ (runsFrom env B H P fuel cfg').image (fun ρ ↦ cfg :: ρ))

/-- Complete bounded runs of candidate program `P` from hidden initial state `e₀`. -/
def Runs {E Obs Act Z J : Type*} [DecidableEq E] [DecidableEq Z]
    [Fintype J] [DecidableEq J]
    (env : EnvMonitorModel E Obs Act Z J) (B : J → ℕ) (H : ℕ)
    (P : CandidateProgram Obs Act Z) (e₀ : E) :
    Finset (List (ProdConfig E Z B H)) :=
  runsFrom env B H P (H + 1) (initProdConfig B H P e₀)

lemma runsFrom_nonempty {E Obs Act Z J : Type*} [DecidableEq E] [DecidableEq Z]
    [Fintype J] [DecidableEq J]
    (env : EnvMonitorModel E Obs Act Z J) (B : J → ℕ) (H : ℕ)
    (P : CandidateProgram Obs Act Z) (fuel : ℕ) (cfg : ProdConfig E Z B H) :
    (runsFrom env B H P fuel cfg).Nonempty := by
  induction fuel generalizing cfg with
  | zero => simp [runsFrom]
  | succ k ih =>
    unfold runsFrom
    dsimp only
    split_ifs with hemp
    · simp
    · rcases Finset.nonempty_iff_ne_empty.mpr hemp with ⟨cfg', hcfg'⟩
      rcases ih cfg' with ⟨ρ, hρ⟩
      exact ⟨cfg :: ρ, Finset.mem_biUnion.mpr ⟨cfg', hcfg', Finset.mem_image_of_mem _ hρ⟩⟩

lemma runs_nonempty {E Obs Act Z J : Type*} [DecidableEq E] [DecidableEq Z]
    [Fintype J] [DecidableEq J]
    (env : EnvMonitorModel E Obs Act Z J) (B : J → ℕ) (H : ℕ)
    (P : CandidateProgram Obs Act Z) (e₀ : E) :
    (Runs env B H P e₀).Nonempty :=
  runsFrom_nonempty env B H P (H + 1) (initProdConfig B H P e₀)

lemma runsFrom_ne_nil {E Obs Act Z J : Type*} [DecidableEq E] [DecidableEq Z]
    [Fintype J] [DecidableEq J]
    (env : EnvMonitorModel E Obs Act Z J) (B : J → ℕ) (H : ℕ)
    (P : CandidateProgram Obs Act Z) (fuel : ℕ) (cfg : ProdConfig E Z B H)
    {ρ : List (ProdConfig E Z B H)} (hρ : ρ ∈ runsFrom env B H P fuel cfg) :
    ρ ≠ [] := by
  cases fuel with
  | zero =>
    simp only [runsFrom, Finset.mem_singleton] at hρ
    subst hρ
    simp
  | succ k =>
    unfold runsFrom at hρ
    dsimp only at hρ
    split_ifs at hρ with hemp
    · simp only [Finset.mem_singleton] at hρ
      subst hρ
      simp
    · rcases Finset.mem_biUnion.mp hρ with ⟨cfg', _, himg⟩
      rcases Finset.mem_image.mp himg with ⟨ρ', _, rfl⟩
      simp

/-- Run-level safety predicate: every visited configuration along `ρ` is locally safe. -/
def SafeRun {E Obs Act Z J : Type*}
    (env : EnvMonitorModel E Obs Act Z J) (B : J → ℕ) (H M_model_resident M_max : ℕ)
    (P : CandidateProgram Obs Act Z) (ρ : List (ProdConfig E Z B H)) : Prop :=
  ∀ cfg ∈ ρ, localNodeSafeBool env H M_model_resident M_max P cfg = true

/-- Run-level valid completion predicate: `ρ` is nonempty and its terminal configuration satisfies
halting within horizon `H`, budget compliance `B`, and `terminalGoal`. -/
def ValidCompletionRun {E Obs Act Z J : Type*} [Fintype J]
    (env : EnvMonitorModel E Obs Act Z J) (B : J → ℕ) (H : ℕ)
    (P : CandidateProgram Obs Act Z) (ρ : List (ProdConfig E Z B H)) : Prop :=
  match ρ.getLast? with
  | none => False
  | some cfgLast => localTerminalValidBool env B H P cfgLast = true

instance instDecidableSafeRun {E Obs Act Z J : Type*}
    (env : EnvMonitorModel E Obs Act Z J) (B : J → ℕ) (H M_model_resident M_max : ℕ)
    (P : CandidateProgram Obs Act Z) (ρ : List (ProdConfig E Z B H)) :
    Decidable (SafeRun env B H M_model_resident M_max P ρ) := by
  unfold SafeRun
  infer_instance

instance instDecidableValidCompletionRun {E Obs Act Z J : Type*} [Fintype J]
    (env : EnvMonitorModel E Obs Act Z J) (B : J → ℕ) (H : ℕ)
    (P : CandidateProgram Obs Act Z) (ρ : List (ProdConfig E Z B H)) :
    Decidable (ValidCompletionRun env B H P ρ) := by
  unfold ValidCompletionRun
  cases ρ.getLast? <;> infer_instance

/-- Uniform bounded synthesis problem (`∃ P ∈ progSet, ∀ e₀ ∈ E₀, ∀ ρ ∈ Runs(P, e₀), Safe ∧ Valid`). -/
def UniformSynthesisSpec {Code E Obs Act Z J : Type*}
    [DecidableEq E] [DecidableEq Z] [Fintype J] [DecidableEq J]
    (env : EnvMonitorModel E Obs Act Z J) (B : J → ℕ) (H M_model_resident M_max : ℕ)
    (progSet : Finset Code) (decode : Code → CandidateProgram Obs Act Z) : Prop :=
  ∃ c ∈ progSet, ∀ e₀ ∈ env.E₀, ∀ ρ ∈ Runs env B H (decode c) e₀,
    SafeRun env B H M_model_resident M_max (decode c) ρ ∧
      ValidCompletionRun env B H (decode c) ρ

/-- Constructive decidability of the uniform bounded synthesis problem (Theorem 2H(1)). -/
instance instDecidableUniformSynthesisSpec {Code E Obs Act Z J : Type*}
    [DecidableEq E] [DecidableEq Z] [Fintype J] [DecidableEq J]
    (env : EnvMonitorModel E Obs Act Z J) (B : J → ℕ) (H M_model_resident M_max : ℕ)
    (progSet : Finset Code) (decode : Code → CandidateProgram Obs Act Z) :
    Decidable (UniformSynthesisSpec env B H M_model_resident M_max progSet decode) := by
  unfold UniformSynthesisSpec
  infer_instance

/-- Positive synthesis certificate: a uniform candidate code `c ∈ progSet` together with its finite
inductively closed reachable product configuration set `reachGraph` satisfying local safety at all
nodes and valid completion at all terminal leaves. -/
structure PositiveSynthesisCertificate {Code E Obs Act Z J : Type*}
    [DecidableEq E] [DecidableEq Z] [Fintype J] [DecidableEq J]
    (env : EnvMonitorModel E Obs Act Z J) (B : J → ℕ) (H M_model_resident M_max : ℕ)
    (progSet : Finset Code) (decode : Code → CandidateProgram Obs Act Z) where
  code : Code
  hCode : code ∈ progSet
  reachGraph : Finset (ProdConfig E Z B H)
  hInit : ∀ e₀ ∈ env.E₀, initProdConfig B H (decode code) e₀ ∈ reachGraph
  hClosed : ∀ cfg ∈ reachGraph, prodSuccessors env B H (decode code) cfg ⊆ reachGraph
  hSafeNodes : ∀ cfg ∈ reachGraph,
    localNodeSafeBool env H M_model_resident M_max (decode code) cfg = true
  hTerminalValid : ∀ cfg ∈ reachGraph,
    prodSuccessors env B H (decode code) cfg = ∅ →
      localTerminalValidBool env B H (decode code) cfg = true

/-- Negative synthesis certificate: assigns to every candidate code `c ∈ progSet` a concrete initial
state `e₀ ∈ E₀` and a concrete legal failing run `ρ ∈ Runs(decode c, e₀)`. -/
structure NegativeSynthesisCertificate {Code E Obs Act Z J : Type*}
    [DecidableEq E] [DecidableEq Z] [Fintype J] [DecidableEq J]
    (env : EnvMonitorModel E Obs Act Z J) (B : J → ℕ) (H M_model_resident M_max : ℕ)
    (progSet : Finset Code) (decode : Code → CandidateProgram Obs Act Z) where
  failInit : {c // c ∈ progSet} → E
  hFailInit : ∀ c : {c // c ∈ progSet}, failInit c ∈ env.E₀
  failRun : ∀ _c : {c // c ∈ progSet}, List (ProdConfig E Z B H)
  hFailRunMem : ∀ c : {c // c ∈ progSet},
    failRun c ∈ Runs env B H (decode c.val) (failInit c)
  hFailViolation : ∀ c : {c // c ∈ progSet},
    ¬ (SafeRun env B H M_model_resident M_max (decode c.val) (failRun c) ∧
        ValidCompletionRun env B H (decode c.val) (failRun c))

lemma runsFrom_nodes_in_closed_set {E Obs Act Z J : Type*}
    [DecidableEq E] [DecidableEq Z] [Fintype J] [DecidableEq J]
    (env : EnvMonitorModel E Obs Act Z J) (B : J → ℕ) (H : ℕ)
    (P : CandidateProgram Obs Act Z)
    (G : Finset (ProdConfig E Z B H))
    (hClosed : ∀ cfg ∈ G, prodSuccessors env B H P cfg ⊆ G)
    (fuel : ℕ) (cfg : ProdConfig E Z B H)
    (hcfg : cfg ∈ G)
    (hfuel : cfg.2.2.2.val + fuel ≥ H + 1)
    {ρ : List (ProdConfig E Z B H)}
    (hρ : ρ ∈ runsFrom env B H P fuel cfg) :
    (∀ x ∈ ρ, x ∈ G) ∧
      ∃ cfgLast, ρ.getLast? = some cfgLast ∧
        cfgLast ∈ G ∧ prodSuccessors env B H P cfgLast = ∅ := by
  induction fuel generalizing cfg ρ with
  | zero =>
    simp only [runsFrom, Finset.mem_singleton] at hρ
    subst hρ
    have hge : cfg.2.2.2.val ≥ H + 1 := by omega
    have hemp : prodSuccessors env B H P cfg = ∅ := by
      unfold prodSuccessors
      split_ifs with h₁ h₂
      · rfl
      · exfalso; omega
      · rfl
    refine ⟨?_, cfg, by simp, hcfg, hemp⟩
    intro x hx
    simp only [List.mem_singleton] at hx
    rwa [hx]
  | succ k ih =>
    unfold runsFrom at hρ
    dsimp only at hρ
    split_ifs at hρ with hemp
    · simp only [Finset.mem_singleton] at hρ
      subst hρ
      refine ⟨?_, cfg, by simp, hcfg, hemp⟩
      intro x hx
      simp only [List.mem_singleton] at hx
      rwa [hx]
    · rcases Finset.mem_biUnion.mp hρ with ⟨cfg', hcfg'succ, himg⟩
      rcases Finset.mem_image.mp himg with ⟨ρ', hρ', rfl⟩
      have hcfg'G : cfg' ∈ G := hClosed cfg hcfg hcfg'succ
      have hstep := prodSuccessors_step_strict_lt env B H P hcfg'succ
      have hfuel' : cfg'.2.2.2.val + k ≥ H + 1 := by omega
      rcases ih cfg' hcfg'G hfuel' hρ' with ⟨hall, cfgLast, hLast, hLastG, hLastEmp⟩
      have hne : ρ' ≠ [] := runsFrom_ne_nil env B H P k cfg' hρ'
      refine ⟨?_, cfgLast, ?_, hLastG, hLastEmp⟩
      · intro x hx
        rcases List.mem_cons.mp hx with rfl | hx'
        · exact hcfg
        · exact hall x hx'
      · rw [List.getLast?_cons_of_ne_nil hne]
        exact hLast

/-- Exact configurations visited along all runs of `P` starting from `env.E₀`. -/
def reachableRunConfigs {E Obs Act Z J : Type*}
    [DecidableEq E] [DecidableEq Z] [Fintype J] [DecidableEq J]
    (env : EnvMonitorModel E Obs Act Z J) (B : J → ℕ) (H : ℕ)
    (P : CandidateProgram Obs Act Z) : Finset (ProdConfig E Z B H) :=
  env.E₀.biUnion (fun e₀ ↦ (Runs env B H P e₀).biUnion (fun ρ ↦ ρ.toFinset))

lemma runsFrom_closed_and_leaf_properties {E Obs Act Z J : Type*}
    [DecidableEq E] [DecidableEq Z] [Fintype J] [DecidableEq J]
    (env : EnvMonitorModel E Obs Act Z J) (B : J → ℕ) (H : ℕ)
    (P : CandidateProgram Obs Act Z)
    (fuel : ℕ) (cfg : ProdConfig E Z B H)
    (hfuel : cfg.2.2.2.val + fuel ≥ H + 1) :
    cfg ∈ (runsFrom env B H P fuel cfg).biUnion List.toFinset ∧
      (∀ x ∈ (runsFrom env B H P fuel cfg).biUnion List.toFinset,
        (prodSuccessors env B H P x ⊆
          (runsFrom env B H P fuel cfg).biUnion List.toFinset) ∧
        (prodSuccessors env B H P x = ∅ →
          ∃ ρ ∈ runsFrom env B H P fuel cfg, ρ.getLast? = some x)) := by
  induction fuel generalizing cfg with
  | zero =>
    have hge : cfg.2.2.2.val ≥ H + 1 := by omega
    have hemp : prodSuccessors env B H P cfg = ∅ := by
      unfold prodSuccessors
      split_ifs with h₁ h₂
      · rfl
      · exfalso; omega
      · rfl
    refine ⟨?_, ?_⟩
    · simp [runsFrom]
    · intro x hx
      simp [runsFrom] at hx
      subst x
      refine ⟨?_, ?_⟩
      · rw [hemp]; exact Finset.empty_subset _
      · intro _; exact ⟨[cfg], by simp [runsFrom], by simp⟩
  | succ k ih =>
    have hHead : cfg ∈ (runsFrom env B H P (k + 1) cfg).biUnion List.toFinset := by
      unfold runsFrom
      dsimp only
      split_ifs with hemp
      · simp
      · rcases Finset.nonempty_iff_ne_empty.mpr hemp with ⟨cfg', hcfg'⟩
        rcases runsFrom_nonempty env B H P k cfg' with ⟨ρ', hρ'⟩
        refine Finset.mem_biUnion.mpr ⟨cfg :: ρ', ?_, by simp⟩
        exact Finset.mem_biUnion.mpr ⟨cfg', hcfg', Finset.mem_image_of_mem _ hρ'⟩
    refine ⟨hHead, ?_⟩
    intro x hx
    unfold runsFrom at hx
    dsimp only at hx
    split_ifs at hx with hemp
    · simp at hx
      subst x
      refine ⟨?_, ?_⟩
      · rw [hemp]; exact Finset.empty_subset _
      · intro _
        refine ⟨[cfg], ?_, by simp⟩
        simp [runsFrom, hemp]
    · rcases Finset.mem_biUnion.mp hx with ⟨ρ, hρ, hxρ⟩
      rcases Finset.mem_biUnion.mp hρ with ⟨cfg', hcfg', himg⟩
      rcases Finset.mem_image.mp himg with ⟨ρ', hρ', rfl⟩
      simp only [List.toFinset_cons, Finset.mem_insert] at hxρ
      rcases hxρ with rfl | hx'
      · refine ⟨?_, fun h ↦ absurd h hemp⟩
        intro y hy
        have hstep := prodSuccessors_step_strict_lt env B H P hy
        have hfy : y.2.2.2.val + k ≥ H + 1 := by omega
        have hyHead := (ih y hfy).1
        rcases Finset.mem_biUnion.mp hyHead with ⟨ρy, hρy, hyMem⟩
        simp only [runsFrom, hemp, ↓reduceIte]
        refine Finset.mem_biUnion.mpr ⟨x :: ρy, ?_, by simp [List.mem_toFinset.mp hyMem]⟩
        exact Finset.mem_biUnion.mpr ⟨y, hy, Finset.mem_image_of_mem _ hρy⟩
      · have hstep := prodSuccessors_step_strict_lt env B H P hcfg'
        have hf' : cfg'.2.2.2.val + k ≥ H + 1 := by omega
        have hxSub : x ∈ (runsFrom env B H P k cfg').biUnion List.toFinset :=
          Finset.mem_biUnion.mpr ⟨ρ', hρ', hx'⟩
        rcases (ih cfg' hf').2 x hxSub with ⟨hSub, hLeaf⟩
        refine ⟨?_, ?_⟩
        · intro y hy
          rcases Finset.mem_biUnion.mp (hSub hy) with ⟨ρy, hρy, hyMem⟩
          simp only [runsFrom, hemp, ↓reduceIte]
          refine Finset.mem_biUnion.mpr ⟨cfg :: ρy, ?_, by simp [List.mem_toFinset.mp hyMem]⟩
          exact Finset.mem_biUnion.mpr ⟨cfg', hcfg', Finset.mem_image_of_mem _ hρy⟩
        · intro hxEmp
          rcases hLeaf hxEmp with ⟨ρx, hρx, hLastx⟩
          have hne : ρx ≠ [] := runsFrom_ne_nil env B H P k cfg' hρx
          refine ⟨cfg :: ρx, ?_, ?_⟩
          · simp only [runsFrom, hemp, ↓reduceIte]
            exact Finset.mem_biUnion.mpr ⟨cfg', hcfg', Finset.mem_image_of_mem _ hρx⟩
          · rw [List.getLast?_cons_of_ne_nil hne]
            exact hLastx

/-- Positive certificate soundness and completeness: a positive reachable-product-graph certificate
exists if and only if the uniform bounded synthesis problem holds (Theorem 2H(1)). -/
theorem positiveCertificate_iff_uniformSynthesis {Code E Obs Act Z J : Type*}
    [DecidableEq E] [DecidableEq Z] [Fintype J] [DecidableEq J]
    (env : EnvMonitorModel E Obs Act Z J) (B : J → ℕ) (H M_model_resident M_max : ℕ)
    (progSet : Finset Code) (decode : Code → CandidateProgram Obs Act Z) :
    Nonempty (PositiveSynthesisCertificate env B H M_model_resident M_max progSet decode) ↔
      UniformSynthesisSpec env B H M_model_resident M_max progSet decode := by
  constructor
  · rintro ⟨cert⟩
    refine ⟨cert.code, cert.hCode, ?_⟩
    intro e₀ he₀ ρ hρ
    have hInitMem : initProdConfig B H (decode cert.code) e₀ ∈ cert.reachGraph :=
      cert.hInit e₀ he₀
    have hfuel : (initProdConfig B H (decode cert.code) e₀).2.2.2.val + (H + 1) ≥ H + 1 := by
      simp [initProdConfig]
    rcases runsFrom_nodes_in_closed_set env B H (decode cert.code) cert.reachGraph cert.hClosed
        (H + 1) (initProdConfig B H (decode cert.code) e₀) hInitMem hfuel hρ with
      ⟨hall, cfgLast, hLast, hLastG, hLastEmp⟩
    refine ⟨?_, ?_⟩
    · intro x hx
      exact cert.hSafeNodes x (hall x hx)
    · unfold ValidCompletionRun
      rw [hLast]
      exact cert.hTerminalValid cfgLast hLastG hLastEmp
  · rintro ⟨c, hc, hAll⟩
    let P := decode c
    refine ⟨{
      code := c
      hCode := hc
      reachGraph := reachableRunConfigs env B H P
      hInit := ?_
      hClosed := ?_
      hSafeNodes := ?_
      hTerminalValid := ?_
    }⟩
    · intro e₀ he₀
      have hprop := runsFrom_closed_and_leaf_properties env B H P (H + 1)
        (initProdConfig B H P e₀) (by simp [initProdConfig])
      exact Finset.mem_biUnion.mpr ⟨e₀, he₀, hprop.1⟩
    · intro cfg hcfg y hy
      rcases Finset.mem_biUnion.mp hcfg with ⟨e₀, he₀, hsub⟩
      have hprop := runsFrom_closed_and_leaf_properties env B H P (H + 1)
        (initProdConfig B H P e₀) (by simp [initProdConfig])
      exact Finset.mem_biUnion.mpr ⟨e₀, he₀, (hprop.2 cfg hsub).1 hy⟩
    · intro cfg hcfg
      rcases Finset.mem_biUnion.mp hcfg with ⟨e₀, he₀, hsub⟩
      rcases Finset.mem_biUnion.mp hsub with ⟨ρ, hρ, hmem⟩
      exact (hAll e₀ he₀ ρ hρ).1 cfg (List.mem_toFinset.mp hmem)
    · intro cfg hcfg hemp
      rcases Finset.mem_biUnion.mp hcfg with ⟨e₀, he₀, hsub⟩
      have hprop := runsFrom_closed_and_leaf_properties env B H P (H + 1)
        (initProdConfig B H P e₀) (by simp [initProdConfig])
      rcases (hprop.2 cfg hsub).2 hemp with ⟨ρ, hρ, hLast⟩
      have hValid := (hAll e₀ he₀ ρ hρ).2
      unfold ValidCompletionRun at hValid
      rw [hLast] at hValid
      exact hValid

/-- Negative certificate soundness and completeness: a concrete per-candidate counterexample-run
certificate exists if and only if uniform bounded synthesis fails (Theorem 2H(1)). -/
theorem negativeCertificate_iff_not_uniformSynthesis {Code E Obs Act Z J : Type*}
    [DecidableEq E] [DecidableEq Z] [Fintype J] [DecidableEq J]
    (env : EnvMonitorModel E Obs Act Z J) (B : J → ℕ) (H M_model_resident M_max : ℕ)
    (progSet : Finset Code) (decode : Code → CandidateProgram Obs Act Z) :
    Nonempty (NegativeSynthesisCertificate env B H M_model_resident M_max progSet decode) ↔
      ¬ UniformSynthesisSpec env B H M_model_resident M_max progSet decode := by
  classical
  constructor
  · rintro ⟨ncert⟩ ⟨c, hc, hAll⟩
    exact ncert.hFailViolation ⟨c, hc⟩
      (hAll (ncert.failInit ⟨c, hc⟩) (ncert.hFailInit ⟨c, hc⟩)
        (ncert.failRun ⟨c, hc⟩) (ncert.hFailRunMem ⟨c, hc⟩))
  · intro hNot
    have hPerCode : ∀ c : {c // c ∈ progSet},
        ∃ e₀, e₀ ∈ env.E₀ ∧ ∃ ρ, ρ ∈ Runs env B H (decode c.val) e₀ ∧
          ¬ (SafeRun env B H M_model_resident M_max (decode c.val) ρ ∧
              ValidCompletionRun env B H (decode c.val) ρ) := by
      intro c
      by_contra hNoFail
      apply hNot
      refine ⟨c.val, c.property, ?_⟩
      intro e₀ he₀ ρ hρ
      by_contra hViol
      exact hNoFail ⟨e₀, he₀, ρ, hρ, hViol⟩
    choose fInit hfInit fRun hfRun hfViol using hPerCode
    exact ⟨⟨fInit, hfInit, fRun, hfRun, hfViol⟩⟩

/-- Exact positive/negative synthesis certificate dichotomy (Theorem 2H(1)). -/
theorem synthesis_certificate_dichotomy {Code E Obs Act Z J : Type*}
    [DecidableEq E] [DecidableEq Z] [Fintype J] [DecidableEq J]
    (env : EnvMonitorModel E Obs Act Z J) (B : J → ℕ) (H M_model_resident M_max : ℕ)
    (progSet : Finset Code) (decode : Code → CandidateProgram Obs Act Z) :
    (Nonempty (PositiveSynthesisCertificate env B H M_model_resident M_max progSet decode) ∧
      IsEmpty (NegativeSynthesisCertificate env B H M_model_resident M_max progSet decode)) ∨
    (IsEmpty (PositiveSynthesisCertificate env B H M_model_resident M_max progSet decode) ∧
      Nonempty (NegativeSynthesisCertificate env B H M_model_resident M_max progSet decode)) := by
  by_cases h : UniformSynthesisSpec env B H M_model_resident M_max progSet decode
  · left
    refine ⟨(positiveCertificate_iff_uniformSynthesis
      env B H M_model_resident M_max progSet decode).mpr h, ?_⟩
    refine ⟨fun ncert ↦ ?_⟩
    exact (negativeCertificate_iff_not_uniformSynthesis
      env B H M_model_resident M_max progSet decode).mp ⟨ncert⟩ h
  · right
    refine ⟨⟨fun pcert ↦ h ((positiveCertificate_iff_uniformSynthesis
      env B H M_model_resident M_max progSet decode).mp ⟨pcert⟩)⟩,
      (negativeCertificate_iff_not_uniformSynthesis
        env B H M_model_resident M_max progSet decode).mpr h⟩

/-- Explicit 3-slot hidden-witness archive under `B_obs = 1` single-slot probe budget and
`K_mem`-state resident summary (`enc : Fin 3 → Fin K_mem`, `probe : Fin K_mem → Fin 3`). -/
structure ThreeSlotWitnessProgram (K_mem : ℕ) where
  enc : Fin 3 → Fin K_mem
  probe : Fin K_mem → Fin 3

/-- A `B_obs = 1` probe program succeeds on hidden witness slot `e₀ ∈ Fin 3` iff its single
resident-guided probe hits `e₀`. -/
def ThreeSlotWitnessProgram.succeeds {K_mem : ℕ}
    (P : ThreeSlotWitnessProgram K_mem) (e₀ : Fin 3) : Prop :=
  P.probe (P.enc e₀) = e₀

/-- Strict quantifier-order separation (`∃ P ∀ e₀` vs `∀ e₀ ∃ P`) on the 3-slot hidden-witness
archive at `B_obs = 1` (Theorem 2H(1)):
1. At `K_mem = 2`, the reversed specification `∀ e₀, ∃ P` holds trivially.
2. At `K_mem = 2`, the uniform synthesis specification `∃ P, ∀ e₀` is IMPOSSIBLE.
3. At `K_mem = 3`, the uniform synthesis specification `∃ P, ∀ e₀` holds cleanly. -/
theorem quantifier_order_separation_three_slot_archive :
    (∀ e₀ : Fin 3, ∃ P : ThreeSlotWitnessProgram 2, P.succeeds e₀) ∧
    (¬ ∃ P : ThreeSlotWitnessProgram 2, ∀ e₀ : Fin 3, P.succeeds e₀) ∧
    (∃ P : ThreeSlotWitnessProgram 3, ∀ e₀ : Fin 3, P.succeeds e₀) := by
  refine ⟨?_, ?_, ?_⟩
  · intro e₀
    exact ⟨⟨fun _ ↦ 0, fun _ ↦ e₀⟩, rfl⟩
  · rintro ⟨P, hAll⟩
    have hInj : Function.Injective P.enc := by
      intro x y hxy
      have hx : P.probe (P.enc x) = x := hAll x
      have hy : P.probe (P.enc y) = y := hAll y
      rw [hxy] at hx
      exact hx.symm.trans hy
    have hCard := Fintype.card_le_of_injective P.enc hInj
    simp at hCard
  · exact ⟨⟨id, id⟩, fun _ ↦ rfl⟩

/-- Six-term total wall-clock / bit-operation ledger of Theorem 2H(1). -/
structure SixTermWallClockLedger where
  T_discovery : ℕ
  T_parseCompile : ℕ
  T_maintenance : ℕ
  T_decision : ℕ
  T_reload : ℕ
  T_verifyOutput : ℕ

/-- Total wall-clock operation count summing all six mandatory components. -/
def SixTermWallClockLedger.total (L : SixTermWallClockLedger) : ℕ :=
  L.T_discovery + L.T_parseCompile + L.T_maintenance +
    L.T_decision + L.T_reload + L.T_verifyOutput

/-- Specialized bounded-treewidth maintenance + witness-extraction arithmetic operation formula
from Theorem 2H(1) & Theorem 5C(1)–(2):
`N_T * D_st^(W+1) + ∑_t q_t * D_st^(W+1) * logN_T + ∑_j (W+1) * (1 + |A_j| * logN_T)`. -/
def specializedTreeMaintenanceOps {U R : ℕ}
    (N_T D_st W logN_T : ℕ) (q : Fin U → ℕ) (A_card : Fin R → ℕ) : ℕ :=
  N_T * D_st ^ (W + 1) +
    (∑ t : Fin U, q t * D_st ^ (W + 1) * logN_T) +
    (∑ j : Fin R, (W + 1) * (1 + A_card j * logN_T))

/-- Omitting any positive pre- or post-processing term strictly underestimates `L.total`. -/
theorem sixTermLedger_strict_undercount_if_discovery_omitted (L : SixTermWallClockLedger)
    (hDisc : 0 < L.T_discovery) :
    L.T_parseCompile + L.T_maintenance + L.T_decision + L.T_reload + L.T_verifyOutput <
      L.total := by
  unfold SixTermWallClockLedger.total
  omega

/-- Execution branch record for the combined budget-completion soundness criterion. -/
structure BranchResourceProfile where
  ledger : SixTermWallClockLedger
  obsBytes : ℕ
  peakResident : ℕ
  everyStepSafe : Prop
  honestExitOnExhaustion : Prop
  completesWhenWithinBudgets : Prop

/-- Combined budget-completion soundness criterion vs step-safety-only insufficiency
(Theorem 2H(1)):
(1) When every branch satisfies step-safety, peak resident cap `M_max`, observation budget `B_obs`,
    full 6-term wall-clock budget `B_time`, and holds a valid completion strategy within budgets,
    every branch safely completes within budget.
(2) Conversely, step-safety + honest exit + boundedness of 5 out of 6 ledger terms does NOT imply
    in-budget completion when the omitted 6th term pushes `L.total > B_time`. -/
theorem combined_budget_completion_soundness_and_tightness :
    (∀ {Branch : Type*} (prof : Branch → BranchResourceProfile)
      (B_time B_obs M_max : ℕ),
      (∀ b : Branch,
        (prof b).everyStepSafe ∧
        (prof b).peakResident ≤ M_max ∧
        (prof b).obsBytes ≤ B_obs ∧
        (prof b).ledger.total ≤ B_time ∧
        ((prof b).ledger.total ≤ B_time ∧ (prof b).obsBytes ≤ B_obs ∧
          (prof b).peakResident ≤ M_max → (prof b).completesWhenWithinBudgets)) →
      ∀ b : Branch,
        (prof b).everyStepSafe ∧ (prof b).completesWhenWithinBudgets ∧
          (prof b).ledger.total ≤ B_time ∧ (prof b).obsBytes ≤ B_obs ∧
          (prof b).peakResident ≤ M_max) ∧
    (∃ (L : SixTermWallClockLedger) (B_time : ℕ),
      L.T_maintenance ≤ B_time ∧
      L.T_parseCompile + L.T_maintenance + L.T_decision + L.T_reload + L.T_verifyOutput ≤ B_time ∧
      B_time < L.total) := by
  refine ⟨?_, ?_⟩
  · intro Branch prof B_time B_obs M_max hAll b
    rcases hAll b with ⟨hSafe, hRes, hObs, hTime, hStrat⟩
    exact ⟨hSafe, hStrat ⟨hTime, hObs, hRes⟩, hTime, hObs, hRes⟩
  · refine ⟨⟨5, 1, 2, 1, 1, 1⟩, 8, ?_, ?_, ?_⟩ <;> simp [SixTermWallClockLedger.total]


/-! ## Section 2: Theorem 2H(2) & Counterexample C72(a) — Kraft Conservation & `(I-Faith)` -/

/-- Inductive binary adaptive external-archive probe decision tree over bit addresses `Addr` and
terminal actions `Act`. -/
inductive BinProbeTree (Addr Act : Type*) : Type _ where
  | leaf (action : Act) : BinProbeTree Addr Act
  | node (addr : Addr) (onFalse onTrue : BinProbeTree Addr Act) : BinProbeTree Addr Act

/-- Worst-case adaptive bit-probe depth of `T`. -/
def BinProbeTree.depth {Addr Act : Type*} : BinProbeTree Addr Act → ℕ
  | .leaf _ => 0
  | .node _ onFalse onTrue => 1 + max onFalse.depth onTrue.depth

/-- Root-to-leaf decision paths of `T` (uniquely indexing every syntactic leaf of `T`). -/
def BinProbeTree.leaves {Addr Act : Type*} : BinProbeTree Addr Act → Finset (List Bool)
  | .leaf _ => {[]}
  | .node _ onFalse onTrue =>
    onFalse.leaves.image (false :: ·) ∪ onTrue.leaves.image (true :: ·)

/-- Probe depth of a root-to-leaf path `ℓ`. -/
def leafDepth {α : Type*} (ℓ : List α) : ℕ :=
  ℓ.length

/-- Root-to-leaf path followed by `T` under bit-reading oracle `oracle : Addr → Bool`. -/
def BinProbeTree.evalPath {Addr Act : Type*} :
    BinProbeTree Addr Act → (Addr → Bool) → List Bool
  | .leaf _, _ => []
  | .node addr onFalse onTrue, oracle =>
    if oracle addr then
      true :: onTrue.evalPath oracle
    else
      false :: onFalse.evalPath oracle

/-- Terminal action emitted by `T` under `oracle : Addr → Bool`. -/
def BinProbeTree.evalAction {Addr Act : Type*} :
    BinProbeTree Addr Act → (Addr → Bool) → Act
  | .leaf act, _ => act
  | .node addr onFalse onTrue, oracle =>
    if oracle addr then
      onTrue.evalAction oracle
    else
      onFalse.evalAction oracle

/-- Deterministic action stored at path `ℓ` in `T` (with fallback `defaultAct` outside `T`). -/
def BinProbeTree.actionAtPath {Addr Act : Type*} (defaultAct : Act) :
    BinProbeTree Addr Act → List Bool → Act
  | .leaf act, _ => act
  | .node _ _ _, [] => defaultAct
  | .node _ onFalse _, false :: rest => onFalse.actionAtPath defaultAct rest
  | .node _ _ onTrue, true :: rest => onTrue.actionAtPath defaultAct rest

lemma BinProbeTree.evalPath_mem_leaves {Addr Act : Type*}
    (T : BinProbeTree Addr Act) (oracle : Addr → Bool) :
    T.evalPath oracle ∈ T.leaves := by
  induction T with
  | leaf _ => simp [BinProbeTree.evalPath, BinProbeTree.leaves]
  | node addr onFalse onTrue ihF ihT =>
    unfold BinProbeTree.evalPath BinProbeTree.leaves
    split_ifs
    · exact Finset.mem_union_right _ (Finset.mem_image_of_mem _ ihT)
    · exact Finset.mem_union_left _ (Finset.mem_image_of_mem _ ihF)

lemma BinProbeTree.actionAtPath_evalPath {Addr Act : Type*} (defaultAct : Act)
    (T : BinProbeTree Addr Act) (oracle : Addr → Bool) :
    T.actionAtPath defaultAct (T.evalPath oracle) = T.evalAction oracle := by
  induction T with
  | leaf _ => rfl
  | node addr onFalse onTrue ihF ihT =>
    unfold BinProbeTree.evalPath BinProbeTree.evalAction
    split_ifs with h
    · simp [BinProbeTree.actionAtPath, ihT]
    · simp [BinProbeTree.actionAtPath, ihF]

lemma BinProbeTree.leafDepth_le_depth {Addr Act : Type*}
    (T : BinProbeTree Addr Act) {ℓ : List Bool} (hℓ : ℓ ∈ T.leaves) :
    leafDepth ℓ ≤ T.depth := by
  induction T generalizing ℓ with
  | leaf _ =>
    simp only [BinProbeTree.leaves, Finset.mem_singleton] at hℓ
    subst hℓ
    simp [leafDepth, BinProbeTree.depth]
  | node _ onFalse onTrue ihF ihT =>
    simp only [BinProbeTree.leaves, Finset.mem_union, Finset.mem_image] at hℓ
    rcases hℓ with ⟨p, hp, rfl⟩ | ⟨p, hp, rfl⟩
    · have h1 := ihF hp
      simp only [leafDepth, List.length_cons, BinProbeTree.depth] at h1 ⊢
      omega
    · have h1 := ihT hp
      simp only [leafDepth, List.length_cons, BinProbeTree.depth] at h1 ⊢
      omega

/-- Exact binary Kraft conservation identity `∑ ℓ ∈ T.leaves, (1 / 2)^(leafDepth ℓ) = 1`
(Theorem 2H(2)). -/
theorem binProbeTree_kraft_identity {Addr Act : Type*} (T : BinProbeTree Addr Act) :
    ∑ ℓ ∈ T.leaves, ((1 : ℝ) / 2) ^ (leafDepth ℓ) = 1 := by
  induction T with
  | leaf _ =>
    simp [BinProbeTree.leaves, leafDepth]
  | node _ onFalse onTrue ihF ihT =>
    unfold BinProbeTree.leaves
    have hDisj :
        Disjoint (onFalse.leaves.image (false :: ·)) (onTrue.leaves.image (true :: ·)) := by
      rw [Finset.disjoint_left]
      intro x hxF hxT
      rcases Finset.mem_image.mp hxF with ⟨p, _, rfl⟩
      rcases Finset.mem_image.mp hxT with ⟨q, _, hEq⟩
      cases hEq
    rw [Finset.sum_union hDisj]
    rw [Finset.sum_image (fun _ _ _ _ h ↦ List.cons.inj h |>.2)]
    rw [Finset.sum_image (fun _ _ _ _ h ↦ List.cons.inj h |>.2)]
    have hF :
        (∑ x ∈ onFalse.leaves, ((1 : ℝ) / 2) ^ leafDepth (false :: x)) =
          ((1 : ℝ) / 2) * ∑ x ∈ onFalse.leaves, ((1 : ℝ) / 2) ^ leafDepth x := by
      rw [Finset.mul_sum]
      refine Finset.sum_congr rfl fun x _ ↦ ?_
      simp [leafDepth, pow_succ']
    have hT :
        (∑ x ∈ onTrue.leaves, ((1 : ℝ) / 2) ^ leafDepth (true :: x)) =
          ((1 : ℝ) / 2) * ∑ x ∈ onTrue.leaves, ((1 : ℝ) / 2) ^ leafDepth x := by
      rw [Finset.mul_sum]
      refine Finset.sum_congr rfl fun x _ ↦ ?_
      simp [leafDepth, pow_succ']
    rw [hF, hT, ihF, ihT]
    ring

/-- Any binary adaptive probe tree of depth `≤ B_obs` has at most `2^B_obs` leaves, proved
directly from the binary Kraft identity (Theorem 2H(2)). -/
theorem binProbeTree_leaves_card_le {Addr Act : Type*}
    (T : BinProbeTree Addr Act) {B_obs : ℕ} (hDepth : T.depth ≤ B_obs) :
    T.leaves.card ≤ 2 ^ B_obs := by
  have hKraft := binProbeTree_kraft_identity T
  have hTermLe : ∀ ℓ ∈ T.leaves, ((1 : ℝ) / 2) ^ B_obs ≤ ((1 : ℝ) / 2) ^ leafDepth ℓ := by
    intro ℓ hℓ
    have hd : leafDepth ℓ ≤ B_obs := le_trans (T.leafDepth_le_depth hℓ) hDepth
    have hle : (2 : ℝ) ^ leafDepth ℓ ≤ (2 : ℝ) ^ B_obs := by
      exact_mod_cast Nat.pow_le_pow_right (by omega : 1 ≤ 2) hd
    have hpos1 : (0 : ℝ) < (2 : ℝ) ^ leafDepth ℓ := by positivity
    have hpos2 : (0 : ℝ) < (2 : ℝ) ^ B_obs := by positivity
    rw [one_div, inv_pow, inv_pow]
    exact (inv_le_inv₀ hpos2 hpos1).mpr hle
  have hSumLe :
      (T.leaves.card : ℝ) * ((1 : ℝ) / 2) ^ B_obs ≤ 1 := by
    calc
      (T.leaves.card : ℝ) * ((1 : ℝ) / 2) ^ B_obs
          = ∑ _ℓ ∈ T.leaves, ((1 : ℝ) / 2) ^ B_obs := by
            rw [Finset.sum_const, nsmul_eq_mul]
      _ ≤ ∑ ℓ ∈ T.leaves, ((1 : ℝ) / 2) ^ leafDepth ℓ := Finset.sum_le_sum hTermLe
      _ = 1 := hKraft
  have hMul : (T.leaves.card : ℝ) ≤ (2 : ℝ) ^ B_obs := by
    have hpos : (0 : ℝ) < (2 : ℝ) ^ B_obs := by positivity
    have hinv : ((1 : ℝ) / 2) ^ B_obs * (2 : ℝ) ^ B_obs = 1 := by
      rw [← mul_pow]
      norm_num
    calc
      (T.leaves.card : ℝ)
          = (T.leaves.card : ℝ) * (((1 : ℝ) / 2) ^ B_obs * (2 : ℝ) ^ B_obs) := by rw [hinv, mul_one]
      _ = ((T.leaves.card : ℝ) * ((1 : ℝ) / 2) ^ B_obs) * (2 : ℝ) ^ B_obs := by ring
      _ ≤ 1 * (2 : ℝ) ^ B_obs := mul_le_mul_of_nonneg_right hSumLe (le_of_lt hpos)
      _ = (2 : ℝ) ^ B_obs := one_mul _
  exact_mod_cast hMul

/-- Deterministic `K_mem`-state, `B_obs`-bit adaptive probe controller for task `q`. -/
structure DetBitProbeController (Hist Addr Act : Type*) (K_mem : ℕ) where
  enc : Hist → Fin K_mem
  tree : Fin K_mem → BinProbeTree Addr Act

/-- Output action of controller `ctrl` on history `x` with archive bit-oracle `readBit x`. -/
def DetBitProbeController.run {Hist Addr Act : Type*} {K_mem : ℕ}
    (ctrl : DetBitProbeController Hist Addr Act K_mem)
    (readBit : Hist → Addr → Bool) (x : Hist) : Act :=
  (ctrl.tree (ctrl.enc x)).evalAction (readBit x)

/-- Theorem 2H(2) deterministic Kraft information-conservation lower bound:
if `κ_q` histories have pairwise disjoint valid action sets `C_q(x_u) ∩ C_q(x_v) = ∅` (`u ≠ v`),
any deterministic zero-error controller with `K_mem` resident states and adaptive probe depth
`≤ B_obs` satisfies `κ_q ≤ K_mem * 2^B_obs` (and `κ_q ≤ 2^(M + B_obs)` when `K_mem ≤ 2^M`). -/
theorem deterministic_kraft_incompatibility_bound
    {Hist Addr Act : Type*} [DecidableEq Act]
    {K_mem B_obs κ_q : ℕ}
    (ctrl : DetBitProbeController Hist Addr Act K_mem)
    (readBit : Hist → Addr → Bool)
    (hDepth : ∀ z : Fin K_mem, (ctrl.tree z).depth ≤ B_obs)
    (C_q : Hist → Finset Act)
    (x : Fin κ_q → Hist)
    (hDisj : Pairwise (fun u v : Fin κ_q ↦ Disjoint (C_q (x u)) (C_q (x v))))
    (hZeroErr : ∀ u : Fin κ_q, ctrl.run readBit (x u) ∈ C_q (x u)) :
    κ_q ≤ K_mem * 2 ^ B_obs := by
  classical
  by_cases hκ : κ_q = 0
  · subst hκ; exact Nat.zero_le _
  · let u₀ : Fin κ_q := ⟨0, Nat.pos_of_ne_zero hκ⟩
    let defaultAct : Act := ctrl.run readBit (x u₀)
    let termPairs : Finset (Fin K_mem × List Bool) :=
      Finset.univ.biUnion (fun z : Fin K_mem ↦ (ctrl.tree z).leaves.image (fun ℓ ↦ (z, ℓ)))
    let φ : Fin κ_q → Fin K_mem × List Bool :=
      fun u ↦ (ctrl.enc (x u), (ctrl.tree (ctrl.enc (x u))).evalPath (readBit (x u)))
    have hMem : ∀ u : Fin κ_q, φ u ∈ termPairs := by
      intro u
      refine Finset.mem_biUnion.mpr ⟨ctrl.enc (x u), Finset.mem_univ _, ?_⟩
      exact Finset.mem_image_of_mem _ ((ctrl.tree (ctrl.enc (x u))).evalPath_mem_leaves _)
    have hInj : Function.Injective φ := by
      intro u v huv
      by_contra hne
      have hz : ctrl.enc (x u) = ctrl.enc (x v) := Prod.mk.inj huv |>.1
      have hpath :
          (ctrl.tree (ctrl.enc (x u))).evalPath (readBit (x u)) =
            (ctrl.tree (ctrl.enc (x v))).evalPath (readBit (x v)) := Prod.mk.inj huv |>.2
      have hActEq : ctrl.run readBit (x u) = ctrl.run readBit (x v) := by
        unfold DetBitProbeController.run
        rw [← (ctrl.tree (ctrl.enc (x u))).actionAtPath_evalPath defaultAct,
          ← (ctrl.tree (ctrl.enc (x v))).actionAtPath_evalPath defaultAct, hpath, hz]
      have hu := hZeroErr u
      have hv := hZeroErr v
      rw [← hActEq] at hv
      exact Finset.disjoint_left.mp (hDisj hne) hu hv
    have hCardImg : κ_q ≤ termPairs.card := by
      have hSub : Finset.univ.image φ ⊆ termPairs := by
        intro p hp
        rcases Finset.mem_image.mp hp with ⟨u, _, rfl⟩
        exact hMem u
      have h1 := Finset.card_le_card hSub
      rw [Finset.card_image_of_injective _ hInj, Finset.card_univ, Fintype.card_fin] at h1
      exact h1
    have hPairsBound : termPairs.card ≤ K_mem * 2 ^ B_obs := by
      calc
        termPairs.card
            ≤ ∑ z : Fin K_mem, ((ctrl.tree z).leaves.image (fun ℓ ↦ (z, ℓ))).card :=
              Finset.card_biUnion_le
        _ = ∑ z : Fin K_mem, (ctrl.tree z).leaves.card := by
              refine Finset.sum_congr rfl fun z _ ↦ ?_
              exact Finset.card_image_of_injective _ (fun _ _ h ↦ Prod.mk.inj h |>.2)
        _ ≤ ∑ _z : Fin K_mem, 2 ^ B_obs :=
              Finset.sum_le_sum (fun z _ ↦ binProbeTree_leaves_card_le (ctrl.tree z) (hDepth z))
        _ = K_mem * 2 ^ B_obs := by simp
    exact le_trans hCardImg hPairsBound

/-- Bit-budget corollary `κ_q ≤ 2^(M + B_obs)` when `K_mem ≤ 2^M`. -/
theorem deterministic_kraft_bit_budget_bound
    {Hist Addr Act : Type*} [DecidableEq Act]
    {K_mem M B_obs κ_q : ℕ}
    (ctrl : DetBitProbeController Hist Addr Act K_mem)
    (readBit : Hist → Addr → Bool)
    (hMem : K_mem ≤ 2 ^ M)
    (hDepth : ∀ z : Fin K_mem, (ctrl.tree z).depth ≤ B_obs)
    (C_q : Hist → Finset Act)
    (x : Fin κ_q → Hist)
    (hDisj : Pairwise (fun u v : Fin κ_q ↦ Disjoint (C_q (x u)) (C_q (x v))))
    (hZeroErr : ∀ u : Fin κ_q, ctrl.run readBit (x u) ∈ C_q (x u)) :
    κ_q ≤ 2 ^ (M + B_obs) := by
  have h1 := deterministic_kraft_incompatibility_bound ctrl readBit hDepth C_q x hDisj hZeroErr
  calc
    κ_q ≤ K_mem * 2 ^ B_obs := h1
    _ ≤ 2 ^ M * 2 ^ B_obs := Nat.mul_le_mul_right _ hMem
    _ = 2 ^ (M + B_obs) := (pow_add 2 M B_obs).symm

/-- Theorem 2H(2) randomized minimax Kraft lower bound:
for any finite probability mixture `(w, ctrls)` over deterministic `K_mem`-state, `B_obs`-probe
controllers achieving per-history error `≤ δ` on `κ_q` pairwise action-incompatible histories,
`((1 : ℝ) - δ) * κ_q ≤ K_mem * 2^B_obs` (and `≤ 2^(M + B_obs)` when `K_mem ≤ 2^M`). -/
theorem randomized_kraft_incompatibility_bound
    {Seed Hist Addr Act : Type*} [Fintype Seed] [DecidableEq Act]
    {K_mem B_obs κ_q : ℕ}
    (w : Seed → ℝ)
    (hw_nonneg : ∀ s : Seed, 0 ≤ w s)
    (hw_sum : ∑ s : Seed, w s = 1)
    (ctrls : Seed → DetBitProbeController Hist Addr Act K_mem)
    (readBit : Hist → Addr → Bool)
    (hDepth : ∀ (s : Seed) (z : Fin K_mem), ((ctrls s).tree z).depth ≤ B_obs)
    (C_q : Hist → Finset Act)
    (x : Fin κ_q → Hist)
    (hDisj : Pairwise (fun u v : Fin κ_q ↦ Disjoint (C_q (x u)) (C_q (x v))))
    (δ : ℝ)
    (hSuccess : ∀ u : Fin κ_q,
      1 - δ ≤ ∑ s : Seed, if (ctrls s).run readBit (x u) ∈ C_q (x u) then w s else 0) :
    (1 - δ) * (κ_q : ℝ) ≤ (K_mem : ℝ) * (2 : ℝ) ^ B_obs := by
  classical
  have hPerSeed : ∀ s : Seed,
      ((Finset.univ.filter (fun u : Fin κ_q ↦
        (ctrls s).run readBit (x u) ∈ C_q (x u))).card : ℝ) ≤
          (K_mem : ℝ) * (2 : ℝ) ^ B_obs := by
    intro s
    let S := Finset.univ.filter (fun u : Fin κ_q ↦ (ctrls s).run readBit (x u) ∈ C_q (x u))
    let ev : Fin S.card ≃ S := S.equivFin.symm
    let xSub : Fin S.card → Hist := fun i ↦ x (ev i).val
    have hDisjSub : Pairwise (fun i j : Fin S.card ↦ Disjoint (C_q (xSub i)) (C_q (xSub j))) := by
      intro i j hij
      apply hDisj
      intro hEq
      apply hij
      exact ev.injective (Subtype.ext hEq)
    have hOkSub : ∀ i : Fin S.card, (ctrls s).run readBit (xSub i) ∈ C_q (xSub i) := by
      intro i
      exact (Finset.mem_filter.mp (ev i).property).2
    have hBoundNat : S.card ≤ K_mem * 2 ^ B_obs :=
      deterministic_kraft_incompatibility_bound (ctrls s) readBit (hDepth s) C_q xSub
        hDisjSub hOkSub
    exact_mod_cast hBoundNat
  calc
    (1 - δ) * (κ_q : ℝ)
        = ∑ _u : Fin κ_q, (1 - δ) := by
          rw [Finset.sum_const, Finset.card_univ, Fintype.card_fin, nsmul_eq_mul, mul_comm]
    _ ≤ ∑ u : Fin κ_q, ∑ s : Seed,
          (if (ctrls s).run readBit (x u) ∈ C_q (x u) then w s else 0) :=
        Finset.sum_le_sum (fun u _ ↦ hSuccess u)
    _ = ∑ s : Seed, ∑ u : Fin κ_q,
          (if (ctrls s).run readBit (x u) ∈ C_q (x u) then w s else 0) := Finset.sum_comm
    _ = ∑ s : Seed, w s *
          ((Finset.univ.filter (fun u : Fin κ_q ↦
            (ctrls s).run readBit (x u) ∈ C_q (x u))).card : ℝ) := by
        refine Finset.sum_congr rfl fun s _ ↦ ?_
        rw [← Finset.sum_filter]
        rw [Finset.sum_const, nsmul_eq_mul, mul_comm]
    _ ≤ ∑ s : Seed, w s * ((K_mem : ℝ) * (2 : ℝ) ^ B_obs) :=
        Finset.sum_le_sum (fun s _ ↦ mul_le_mul_of_nonneg_left (hPerSeed s) (hw_nonneg s))
    _ = (∑ s : Seed, w s) * ((K_mem : ℝ) * (2 : ℝ) ^ B_obs) := (Finset.sum_mul _ _ _).symm
    _ = (K_mem : ℝ) * (2 : ℝ) ^ B_obs := by rw [hw_sum, one_mul]

/-- `U`-topic `N`-slot archive with optional no-witness (`none`) configuration per topic. -/
abbrev OptArchiveConfig (U N : ℕ) : Type :=
  Fin U → Option (Fin N)

/-- Positive-witness `U`-topic `N`-slot archive configuration `[N]^U` (`Fin U → Fin N`). -/
abbrev ArchiveConfig (U N : ℕ) : Type :=
  Fin U → Fin N

/-- Unverified binary existence encoder storing `U` bits (`2^U` resident states) and answering
every topic query with `0` external archive probes (Theorem 2H(2) / Counterexample C72(a)). -/
def unverifiedExistenceEnc {U N : ℕ} (x : OptArchiveConfig U N) : Fin U → Bool :=
  fun q ↦ (x q).isSome

theorem unverified_existence_zero_probes (U N : ℕ) :
    Fintype.card (Fin U → Bool) = 2 ^ U ∧
      ∀ (x : OptArchiveConfig U N) (q : Fin U),
        (unverifiedExistenceEnc x q = true ↔ (x q).isSome = true) := by
  refine ⟨?_, fun _ _ ↦ Iff.rfl⟩
  simp

/-- Deterministic adaptive slot-probe tree on `N` candidate slots of a queried topic:
each internal probe inspects `slot : Fin N` and branches on whether `slot` holds the true witness
(`onHit`) or misses (`onMiss`). -/
inductive SlotProbeTree (N : ℕ) : Type where
  | halt (result : Option (Fin N)) : SlotProbeTree N
  | probe (slot : Fin N) (onMiss onHit : SlotProbeTree N) : SlotProbeTree N

/-- Worst-case adaptive slot-probe count of `T`. -/
def SlotProbeTree.probeDepth {N : ℕ} : SlotProbeTree N → ℕ
  | .halt _ => 0
  | .probe _ onMiss onHit => 1 + max onMiss.probeDepth onHit.probeDepth

/-- Set of archive slots physically probed when executing `T` against true witness slot `target`. -/
def SlotProbeTree.probedSlots {N : ℕ} : SlotProbeTree N → Fin N → Finset (Fin N)
  | .halt _, _ => ∅
  | .probe s onMiss onHit, target =>
    insert s (if s = target then onHit.probedSlots target else onMiss.probedSlots target)

/-- Adversarial all-`false` (`onMiss`) spine of `T`: the slots probed when every probe returns
`false` (no witness hit yet). -/
def SlotProbeTree.allMissSlots {N : ℕ} : SlotProbeTree N → Finset (Fin N)
  | .halt _ => ∅
  | .probe s onMiss _ => insert s onMiss.allMissSlots

/-- Key adversarial `false`-response trace lemma: if executing `T` on true witness slot `target`
ever probes `target`, then `target` MUST appear on the all-`false` (`onMiss`) spine of `T`
(because every probe prior to the first hit on `target` receives `false`!). -/
theorem mem_allMissSlots_of_mem_probedSlots {N : ℕ}
    (T : SlotProbeTree N) (target : Fin N)
    (hHit : target ∈ T.probedSlots target) :
    target ∈ T.allMissSlots := by
  induction T with
  | halt _ =>
    simp [SlotProbeTree.probedSlots] at hHit
  | probe s onMiss onHit ihMiss _ =>
    unfold SlotProbeTree.probedSlots at hHit
    unfold SlotProbeTree.allMissSlots
    by_cases hs : s = target
    · subst hs
      exact Finset.mem_insert_self s _
    · simp only [hs, ↓reduceIte] at hHit
      rcases Finset.mem_insert.mp hHit with hEq | hSub
      · exact absurd hEq.symm hs
      · exact Finset.mem_insert_of_mem (ihMiss hSub)

/-- The adversarial all-`false` spine probes at most `T.probeDepth` distinct slots. -/
theorem card_allMissSlots_le_probeDepth {N : ℕ} (T : SlotProbeTree N) :
    T.allMissSlots.card ≤ T.probeDepth := by
  induction T with
  | halt _ => simp [SlotProbeTree.allMissSlots, SlotProbeTree.probeDepth]
  | probe s onMiss onHit ihMiss _ =>
    unfold SlotProbeTree.allMissSlots SlotProbeTree.probeDepth
    have hIns : (insert s onMiss.allMissSlots).card ≤ onMiss.allMissSlots.card + 1 :=
      Finset.card_insert_le s onMiss.allMissSlots
    omega

/-- Topic-local `(I-Faith)` witness controller with `K_mem` resident states and adaptive budget
`P_obs`. Bucket and cyclic attainments use this subclass; `CrossTopicWitnessController` below
owns the unrestricted cross-topic model and its volume bound. -/
structure IFaithWitnessController (U N K_mem P_obs : ℕ) where
  enc : ArchiveConfig U N → Fin K_mem
  probeTree : Fin K_mem → Fin U → SlotProbeTree N
  hDepth : ∀ (z : Fin K_mem) (q : Fin U), (probeTree z q).probeDepth ≤ P_obs
  hIFaith : ∀ (x : ArchiveConfig U N) (q : Fin U),
    x q ∈ (probeTree (enc x) q).probedSlots (x q)

/-- Encoder fiber `F_z = enc⁻¹(z) ⊆ [N]^U`. -/
def encoderFiber {U N K_mem : ℕ} (enc : ArchiveConfig U N → Fin K_mem) (z : Fin K_mem) :
    Finset (ArchiveConfig U N) :=
  Finset.univ.filter (fun x ↦ enc x = z)

/-- `q`-coordinate projection `π_q(F_z) = {x_q : x ∈ F_z} ⊆ Fin N`. -/
def fiberCoordProj {U N K_mem : ℕ} (enc : ArchiveConfig U N → Fin K_mem)
    (z : Fin K_mem) (q : Fin U) : Finset (Fin N) :=
  (encoderFiber enc z).image (fun x ↦ x q)

/-- Adversarial projection bound: for every resident state `z` and topic `q`, `(I-Faith)` forces
`|π_q(F_z)| ≤ P_obs` (Theorem 2H(2)). -/
theorem ifaith_fiberCoordProj_card_le {U N K_mem P_obs : ℕ}
    (ctrl : IFaithWitnessController U N K_mem P_obs) (z : Fin K_mem) (q : Fin U) :
    (fiberCoordProj ctrl.enc z q).card ≤ P_obs := by
  have hSub : fiberCoordProj ctrl.enc z q ⊆ (ctrl.probeTree z q).allMissSlots := by
    intro j hj
    rcases Finset.mem_image.mp hj with ⟨x, hx, rfl⟩
    have hxz : ctrl.enc x = z := (Finset.mem_filter.mp hx).2
    have hProbed := ctrl.hIFaith x q
    rw [hxz] at hProbed
    exact mem_allMissSlots_of_mem_probedSlots (ctrl.probeTree z q) (x q) hProbed
  exact le_trans (Finset.card_le_card hSub)
    (le_trans (card_allMissSlots_le_probeDepth _) (ctrl.hDepth z q))

/-- Cartesian box inclusion `F_z ⊆ ∏_q π_q(F_z)` and fiber size bound `|F_z| ≤ P_obs^U`. -/
theorem ifaith_encoderFiber_card_le {U N K_mem P_obs : ℕ}
    (ctrl : IFaithWitnessController U N K_mem P_obs) (z : Fin K_mem) :
    encoderFiber ctrl.enc z ⊆ Fintype.piFinset (fun q : Fin U ↦ fiberCoordProj ctrl.enc z q) ∧
      (encoderFiber ctrl.enc z).card ≤ P_obs ^ U := by
  have hSub :
      encoderFiber ctrl.enc z ⊆
        Fintype.piFinset (fun q : Fin U ↦ fiberCoordProj ctrl.enc z q) := by
    intro x hx
    rw [Fintype.mem_piFinset]
    intro q
    exact Finset.mem_image_of_mem (fun y : ArchiveConfig U N ↦ y q) hx
  refine ⟨hSub, ?_⟩
  calc
    (encoderFiber ctrl.enc z).card
        ≤ (Fintype.piFinset (fun q : Fin U ↦ fiberCoordProj ctrl.enc z q)).card :=
          Finset.card_le_card hSub
    _ = ∏ q : Fin U, (fiberCoordProj ctrl.enc z q).card := Fintype.card_piFinset _
    _ ≤ ∏ _q : Fin U, P_obs :=
          Finset.prod_le_prod (fun q _ ↦ ifaith_fiberCoordProj_card_le ctrl z q)
    _ = P_obs ^ U := by simp

/-- Exact fiber partition `∑_{z ∈ Fin K_mem} |F_z| = N^U`. -/
theorem sum_encoderFiber_card (U N K_mem : ℕ) (enc : ArchiveConfig U N → Fin K_mem) :
    (∑ z : Fin K_mem, (encoderFiber enc z).card) = N ^ U := by
  have hEq :
      (∑ z : Fin K_mem, (encoderFiber enc z).card) =
        (Finset.univ : Finset (ArchiveConfig U N)).card := by
    unfold encoderFiber
    exact Finset.card_eq_sum_card_fiberwise
      (f := enc) (s := Finset.univ) (t := Finset.univ) (fun _ _ ↦ Finset.mem_univ _) |>.symm
  rw [hEq, Finset.card_univ, Fintype.card_fun, Fintype.card_fin, Fintype.card_fin]

/-- **Theorem 2H(2) (Eq. 4.1u)** unconditional `(I-Faith)` space–observation lower bound:
`N^U ≤ K_mem * P_obs^U` for every `K_mem`-state, `P_obs`-probe `(I-Faith)` witness controller. -/
theorem ifaith_space_observation_bound_4_1u {U N K_mem P_obs : ℕ}
    (ctrl : IFaithWitnessController U N K_mem P_obs) :
    N ^ U ≤ K_mem * P_obs ^ U := by
  rw [← sum_encoderFiber_card U N K_mem ctrl.enc]
  calc
    (∑ z : Fin K_mem, (encoderFiber ctrl.enc z).card)
        ≤ ∑ _z : Fin K_mem, P_obs ^ U :=
          Finset.sum_le_sum (fun z _ ↦ (ifaith_encoderFiber_card_le ctrl z).2)
    _ = K_mem * P_obs ^ U := by simp

/-- Bit-budget and logarithmic/exponential corollaries of Eq. (4.1u), plus Counterexample C72(a)
specializations at `M = U` (`N ≤ 2 * P_obs`, i.e., `P_obs ≥ ⌈N / 2⌉`) and `M = 0` (`P_obs ≥ N`). -/
theorem ifaith_bit_and_c72a_corollaries {U N K_mem M P_obs : ℕ}
    (ctrl : IFaithWitnessController U N K_mem P_obs)
    (hMem : K_mem ≤ 2 ^ M) :
    N ^ U ≤ 2 ^ M * P_obs ^ U ∧
      (1 ≤ U → M = U → (N + 1) / 2 ≤ P_obs) ∧
      (1 ≤ U → M = 0 → N ≤ P_obs) := by
  have hBase := ifaith_space_observation_bound_4_1u ctrl
  have hBit : N ^ U ≤ 2 ^ M * P_obs ^ U :=
    le_trans hBase (Nat.mul_le_mul_right _ hMem)
  refine ⟨hBit, ?_, ?_⟩
  · intro hU hMU
    subst hMU
    have hPow : N ^ M ≤ (2 * P_obs) ^ M := by
      calc
        N ^ M ≤ 2 ^ M * P_obs ^ M := hBit
        _ = (2 * P_obs) ^ M := (Nat.mul_pow 2 P_obs M).symm
    have hLe : N ≤ 2 * P_obs := by
      by_contra hGt
      have hGt' : 2 * P_obs < N := Nat.lt_of_not_ge hGt
      have hStrict : (2 * P_obs) ^ M < N ^ M :=
        Nat.pow_lt_pow_left hGt' (by omega : M ≠ 0)
      omega
    omega
  · intro hU hM0
    subst hM0
    simp only [pow_zero, one_mul] at hBit
    by_contra hGt
    have hGt' : P_obs < N := Nat.lt_of_not_ge hGt
    have hStrict : P_obs ^ U < N ^ U :=
      Nat.pow_lt_pow_left hGt' (by omega : U ≠ 0)
    omega

/-- Real log-tradeoff form of Eq. (4.1u): `Real.log N ≤ (M / U) * Real.log 2 + Real.log P_obs`
whenever `1 ≤ U`, `1 ≤ N`, `1 ≤ P_obs`, and `K_mem ≤ 2^M`. -/
theorem ifaith_real_log_tradeoff_4_1u {U N K_mem M P_obs : ℕ}
    (ctrl : IFaithWitnessController U N K_mem P_obs)
    (hMem : K_mem ≤ 2 ^ M) (hU : 1 ≤ U) (hN : 1 ≤ N) (hP : 1 ≤ P_obs) :
    Real.log (N : ℝ) ≤ ((M : ℝ) / (U : ℝ)) * Real.log 2 + Real.log (P_obs : ℝ) := by
  have hBit : (N : ℝ) ^ U ≤ (2 : ℝ) ^ M * (P_obs : ℝ) ^ U := by
    exact_mod_cast (ifaith_bit_and_c72a_corollaries ctrl hMem).1
  have hNpos : (0 : ℝ) < (N : ℝ) := by exact_mod_cast (by omega : 0 < N)
  have hPpos : (0 : ℝ) < (P_obs : ℝ) := by exact_mod_cast (by omega : 0 < P_obs)
  have hUpos : (0 : ℝ) < (U : ℝ) := by exact_mod_cast (by omega : 0 < U)
  have hLogLe :
      Real.log ((N : ℝ) ^ U) ≤ Real.log ((2 : ℝ) ^ M * (P_obs : ℝ) ^ U) :=
    Real.log_le_log (pow_pos hNpos U) hBit
  rw [Real.log_pow,
    Real.log_mul (by positivity : (2 : ℝ) ^ M ≠ 0) (ne_of_gt (pow_pos hPpos U)),
    Real.log_pow, Real.log_pow] at hLogLe
  have hDiv : (U : ℝ) * Real.log (N : ℝ) / (U : ℝ) ≤
      ((M : ℝ) * Real.log 2 + (U : ℝ) * Real.log (P_obs : ℝ)) / (U : ℝ) :=
    div_le_div_of_nonneg_right hLogLe (le_of_lt hUpos)
  have hUnez : (U : ℝ) ≠ 0 := ne_of_gt hUpos
  have hL : (U : ℝ) * Real.log (N : ℝ) / (U : ℝ) = Real.log (N : ℝ) :=
    mul_div_cancel_left₀ _ hUnez
  have hR : ((M : ℝ) * Real.log 2 + (U : ℝ) * Real.log (P_obs : ℝ)) / (U : ℝ) =
      ((M : ℝ) / (U : ℝ)) * Real.log 2 + Real.log (P_obs : ℝ) := by
    rw [add_div, mul_div_cancel_left₀ _ hUnez]
    ring
  linarith

/-- Sequential slot-probe list helper: probes every slot in `slots` in order, halting on hit. -/
def probeSlotList {N : ℕ} : List (Fin N) → SlotProbeTree N
  | [] => .halt none
  | s :: rest => .probe s (probeSlotList rest) (.halt (some s))

lemma probeSlotList_probeDepth {N : ℕ} (slots : List (Fin N)) :
    (probeSlotList slots).probeDepth = slots.length := by
  induction slots with
  | nil => simp [probeSlotList, SlotProbeTree.probeDepth]
  | cons _ rest ih =>
    simp only [probeSlotList, SlotProbeTree.probeDepth, ih, List.length_cons]
    omega

lemma mem_probedSlots_probeSlotList {N : ℕ} (slots : List (Fin N)) (target : Fin N)
    (hmem : target ∈ slots) :
    target ∈ (probeSlotList slots).probedSlots target := by
  induction slots with
  | nil => simp at hmem
  | cons s rest ih =>
    unfold probeSlotList SlotProbeTree.probedSlots
    by_cases hs : s = target
    · subst hs
      exact Finset.mem_insert_self s _
    · simp only [hs, ↓reduceIte]
      rcases List.mem_cons.mp hmem with rfl | hrest
      · exact absurd rfl hs
      · exact Finset.mem_insert_of_mem (ih hrest)

/-- Number of contiguous `P_obs`-slot buckets `⌈N / P_obs⌉ = (N + P_obs - 1) / P_obs`. -/
def bucketCount (N P_obs : ℕ) : ℕ :=
  (N + P_obs - 1) / P_obs

lemma bucketIndex_lt_bucketCount {N P_obs : ℕ} (hP : 1 ≤ P_obs) (j : Fin N) :
    j.val / P_obs < bucketCount N P_obs := by
  unfold bucketCount
  have hj : j.val + P_obs ≤ N + P_obs - 1 := by omega
  have h1 : (j.val + P_obs) / P_obs ≤ (N + P_obs - 1) / P_obs := Nat.div_le_div_right hj
  rw [Nat.add_div_right j.val (by omega : 0 < P_obs)] at h1
  omega

/-- Candidate slot list inside bucket `b` of size `≤ P_obs`:
all `b * P_obs + r` (`0 ≤ r < P_obs`) that are `< N`. -/
def bucketSlots (N P_obs b : ℕ) : List (Fin N) :=
  (List.range P_obs).filterMap (fun r ↦
    if h : b * P_obs + r < N then some ⟨b * P_obs + r, h⟩ else none)

lemma bucketSlots_length_le (N P_obs b : ℕ) :
    (bucketSlots N P_obs b).length ≤ P_obs := by
  unfold bucketSlots
  calc
    ((List.range P_obs).filterMap _).length ≤ (List.range P_obs).length :=
      List.length_filterMap_le _ _
    _ = P_obs := List.length_range

lemma mem_bucketSlots_self {N P_obs : ℕ} (hP : 1 ≤ P_obs) (j : Fin N) :
    j ∈ bucketSlots N P_obs (j.val / P_obs) := by
  unfold bucketSlots
  rw [List.mem_filterMap]
  refine ⟨j.val % P_obs, List.mem_range.mpr (Nat.mod_lt j.val (by omega)), ?_⟩
  have hEq : (j.val / P_obs) * P_obs + j.val % P_obs = j.val := by
    rw [Nat.mul_comm, Nat.div_add_mod]
  have hlt : (j.val / P_obs) * P_obs + j.val % P_obs < N := by
    rw [hEq]; exact j.isLt
  simp only [hlt, ↓reduceDIte, Option.some.injEq]
  exact Fin.ext hEq

/-- Constructive bucket inverted-index `(I-Faith)` controller achieving
`K_mem = ((N + P_obs - 1) / P_obs)^U` and worst-case probe depth `≤ P_obs` for any `1 ≤ P_obs`
(Theorem 2H(2) / Counterexample C72(a)). -/
noncomputable def bucketInvertedIndexController (U N P_obs : ℕ) (hP : 1 ≤ P_obs) :
    IFaithWitnessController U N ((bucketCount N P_obs) ^ U) P_obs := by
  let B := bucketCount N P_obs
  have hCard : Fintype.card (Fin U → Fin B) = B ^ U := by
    rw [Fintype.card_fun, Fintype.card_fin, Fintype.card_fin]
  let equivCode : (Fin U → Fin B) ≃ Fin (B ^ U) := Fintype.equivOfCardEq (by simp [hCard])
  exact {
    enc := fun x ↦ equivCode (fun q ↦ ⟨(x q).val / P_obs, bucketIndex_lt_bucketCount hP (x q)⟩)
    probeTree := fun z q ↦ probeSlotList (bucketSlots N P_obs ((equivCode.symm z) q).val)
    hDepth := fun z q ↦ by
      rw [probeSlotList_probeDepth]
      exact bucketSlots_length_le N P_obs _
    hIFaith := fun x q ↦ by
      simp only [Equiv.symm_apply_apply]
      exact mem_probedSlots_probeSlotList _ (x q) (mem_bucketSlots_self hP (x q))
  }

/-- **Counterexample C72(a) / Exact Equality of Eq. (4.1u)**:
whenever `P_obs ∣ N` (`1 ≤ P_obs`), the bucket inverted index achieves EXACT equality
`K_mem * P_obs^U = N^U` with `K_mem = (N / P_obs)^U`! -/
theorem bucketInvertedIndex_exact_equality_of_dvd (U N P_obs : ℕ)
    (hP : 1 ≤ P_obs) (hDvd : P_obs ∣ N) :
    bucketCount N P_obs = N / P_obs ∧
      (bucketCount N P_obs) ^ U * P_obs ^ U = N ^ U := by
  rcases hDvd with ⟨k, rfl⟩
  have hB : bucketCount (P_obs * k) P_obs = k := by
    unfold bucketCount
    cases k with
    | zero =>
      simp only [Nat.mul_zero, Nat.zero_add]
      exact Nat.div_eq_of_lt (by omega)
    | succ k' =>
      have hRewrite : P_obs * (k' + 1) + P_obs - 1 = (P_obs - 1) + P_obs * (k' + 1) := by
        have : 1 ≤ P_obs := hP
        omega
      rw [hRewrite, Nat.add_mul_div_left _ _ (by omega : 0 < P_obs)]
      have hlt : (P_obs - 1) / P_obs = 0 := Nat.div_eq_of_lt (by omega)
      omega
  have hDiv : (P_obs * k) / P_obs = k := Nat.mul_div_right k (by omega : 0 < P_obs)
  refine ⟨by rw [hB, hDiv], ?_⟩
  rw [hB, ← Nat.mul_pow, Nat.mul_comm]

/-- Cyclic `2 × 2` combinatorial-rectangle encoder on `[3]^2` (`U = 2, N = 3`):
covers `{0, 1, 2}^2` by three `2 × 2` rectangles `R_0 = {1,2}×{1,2}`, `R_1 = {2,0}×{2,0}`,
`R_2 = {0,1}×{0,1}` (missing coordinate `z` in both topics), achieving `K_mem = 3 < 4 = ⌈3/2⌉^2`
at `P_obs = 2`! -/
def cyclicRectEnc3x3 (x : ArchiveConfig 2 3) : Fin 3 :=
  if x 0 ≠ 0 ∧ x 1 ≠ 0 then 0
  else if x 0 ≠ 1 ∧ x 1 ≠ 1 then 1
  else 2

/-- The two non-`z` slots in `Fin 3` probed by resident state `z ∈ Fin 3`. -/
def cyclicRectSlots3 (z : Fin 3) : List (Fin 3) :=
  match z with
  | ⟨0, _⟩ => [1, 2]
  | ⟨1, _⟩ => [0, 2]
  | ⟨2, _⟩ => [0, 1]

lemma cyclicRectEnc3x3_avoids_self (x : ArchiveConfig 2 3) (q : Fin 2) :
    x q ≠ cyclicRectEnc3x3 x := by
  have hAll : ∀ (a b : Fin 3) (i : Fin 2),
      (if i = 0 then a else b) ≠
        (if a ≠ 0 ∧ b ≠ 0 then (0 : Fin 3) else if a ≠ 1 ∧ b ≠ 1 then 1 else 2) := by
    decide
  have hEq : x q = (if q = 0 then x 0 else x 1) := by
    rcases q with ⟨vq, hvq⟩
    have : vq = 0 ∨ vq = 1 := by omega
    rcases this with rfl | rfl <;> rfl
  rw [hEq]
  exact hAll (x 0) (x 1) q

lemma mem_cyclicRectSlots3_of_ne (s z : Fin 3) (hne : s ≠ z) :
    s ∈ cyclicRectSlots3 z := by
  revert s z hne
  decide

/-- Constructive `[3]^2` cyclic `2 × 2` combinatorial-rectangle `(I-Faith)` controller achieving
`K_mem = 3, P_obs = 2`, together with proof that `K_mem = 2, P_obs = 2` is impossible (`8 < 9`). -/
def cyclicRectangle3x3Controller : IFaithWitnessController 2 3 3 2 where
  enc := cyclicRectEnc3x3
  probeTree := fun z _q ↦ probeSlotList (cyclicRectSlots3 z)
  hDepth := fun z _q ↦ by
    rw [probeSlotList_probeDepth]
    revert z
    decide
  hIFaith := fun x q ↦
    mem_probedSlots_probeSlotList _ (x q)
      (mem_cyclicRectSlots3_of_ne (x q) (cyclicRectEnc3x3 x) (cyclicRectEnc3x3_avoids_self x q))

theorem cyclicRectangle3x3_tightness :
    (bucketCount 3 2) ^ 2 = 4 ∧
      3 < (bucketCount 3 2) ^ 2 ∧
      IsEmpty (IFaithWitnessController 2 3 2 2) := by
  refine ⟨by decide, by decide, ⟨fun ctrl ↦ ?_⟩⟩
  have hBound := ifaith_space_observation_bound_4_1u ctrl
  norm_num at hBound


/-! ## Section 3: Theorem 2H(3) — Cauchy Cross-Source Aggregation Lower Bound & Three Regimes -/

/-- `r × r` Cauchy matrix `(M_Cauchy)_{u, j} = (α_u - β_j)⁻¹` over an arbitrary field `F`. -/
def cauchyMatrix {F : Type*} [Field F] {r : ℕ} (α β : Fin r → F) : Matrix (Fin r) (Fin r) F :=
  fun u j ↦ (α u - β j)⁻¹

/-- Lower-unitriangular row-elimination matrix annihilating column `0` below row `0` in
`cauchyMatrix α β`. -/
def cauchyRowElim {F : Type*} [Field F] {r : ℕ} (α β : Fin (r + 1) → F) :
    Matrix (Fin (r + 1)) (Fin (r + 1)) F :=
  fun u v ↦
    if u = 0 then
      if v = 0 then 1 else 0
    else if v = 0 then
      -((α 0 - β 0) / (α u - β 0))
    else if u = v then 1 else 0

lemma cauchyRowElim_det {F : Type*} [Field F] {r : ℕ} (α β : Fin (r + 1) → F) :
    (cauchyRowElim α β).det = 1 := by
  rw [Matrix.det_succ_row_zero, Fin.sum_univ_succ]
  have h00 : cauchyRowElim α β 0 0 = 1 := by simp [cauchyRowElim]
  have h0succ : ∀ j : Fin r, cauchyRowElim α β 0 j.succ = 0 := by
    intro j
    simp [cauchyRowElim, Fin.succ_ne_zero]
  have hSub :
      (cauchyRowElim α β).submatrix Fin.succ Fin.succ =
        (1 : Matrix (Fin r) (Fin r) F) := by
    ext i j
    simp [cauchyRowElim, Fin.succ_ne_zero, Fin.succ_inj, Matrix.one_apply]
  simp [h00, h0succ, hSub]

/-- Exact one-step Cauchy determinant recursion obtained by lower-unitriangular column-0
elimination and diagonal row/column factoring. -/
theorem cauchyMatrix_det_succ {F : Type*} [Field F] {r : ℕ}
    (α β : Fin (r + 1) → F) (hDisj : ∀ u j, α u ≠ β j) :
    (cauchyMatrix α β).det =
      (α 0 - β 0)⁻¹ *
        (∏ i : Fin r, ((α 0 - α i.succ) / (α i.succ - β 0))) *
        (cauchyMatrix (α ∘ Fin.succ) (β ∘ Fin.succ)).det *
        (∏ j : Fin r, ((β j.succ - β 0) / (α 0 - β j.succ))) := by
  let E := cauchyRowElim α β
  let M' := E * cauchyMatrix α β
  have hDetM' : M'.det = (cauchyMatrix α β).det := by
    dsimp [M', E]
    rw [Matrix.det_mul, cauchyRowElim_det, one_mul]
  have hM'00 : M' 0 0 = (α 0 - β 0)⁻¹ := by
    dsimp [M', E]
    rw [Matrix.mul_apply, Fin.sum_univ_succ]
    simp [cauchyRowElim, cauchyMatrix, Fin.succ_ne_zero]
  have hM'succ0 : ∀ i : Fin r, M' i.succ 0 = 0 := by
    intro i
    dsimp [M', E]
    rw [Matrix.mul_apply, Fin.sum_univ_succ]
    have hi0 : i.succ ≠ (0 : Fin (r + 1)) := Fin.succ_ne_zero i
    have hTail :
        (∑ x : Fin r, cauchyRowElim α β i.succ x.succ * cauchyMatrix α β x.succ 0) =
          (α i.succ - β 0)⁻¹ := by
      rw [Finset.sum_eq_single i]
      · simp [cauchyRowElim, cauchyMatrix, hi0]
      · intro b _ hbi
        have hne : i.succ ≠ b.succ := fun h ↦ hbi (Fin.succ_inj.mp h).symm
        simp [cauchyRowElim, hi0, hne]
      · intro hi; exact absurd (Finset.mem_univ i) hi
    rw [hTail]
    simp only [cauchyRowElim, cauchyMatrix, hi0, ↓reduceIte]
    have hne00 : α 0 - β 0 ≠ 0 := sub_ne_zero.mpr (hDisj 0 0)
    have hnei0 : α i.succ - β 0 ≠ 0 := sub_ne_zero.mpr (hDisj i.succ 0)
    field_simp [hne00, hnei0]
    ring
  have hSubM' :
      M'.submatrix Fin.succ (0 : Fin (r + 1)).succAbove =
        Matrix.diagonal (fun i : Fin r ↦ (α 0 - α i.succ) / (α i.succ - β 0)) *
          cauchyMatrix (α ∘ Fin.succ) (β ∘ Fin.succ) *
          Matrix.diagonal (fun j : Fin r ↦ (β j.succ - β 0) / (α 0 - β j.succ)) := by
    ext i j
    simp only [Fin.succAbove_zero, Matrix.submatrix_apply, Matrix.mul_diagonal,
      Matrix.diagonal_mul]
    dsimp [M', E]
    rw [Matrix.mul_apply, Fin.sum_univ_succ]
    have hi0 : i.succ ≠ (0 : Fin (r + 1)) := Fin.succ_ne_zero i
    have hTail :
        (∑ x : Fin r, cauchyRowElim α β i.succ x.succ * cauchyMatrix α β x.succ j.succ) =
          (α i.succ - β j.succ)⁻¹ := by
      rw [Finset.sum_eq_single i]
      · simp [cauchyRowElim, cauchyMatrix, hi0]
      · intro b _ hbi
        have hne : i.succ ≠ b.succ := fun h ↦ hbi (Fin.succ_inj.mp h).symm
        simp [cauchyRowElim, hi0, hne]
      · intro hi; exact absurd (Finset.mem_univ i) hi
    rw [hTail]
    simp only [cauchyRowElim, cauchyMatrix, hi0, ↓reduceIte, Function.comp_apply]
    have hnei0 : α i.succ - β 0 ≠ 0 := sub_ne_zero.mpr (hDisj i.succ 0)
    have hne0j : α 0 - β j.succ ≠ 0 := sub_ne_zero.mpr (hDisj 0 j.succ)
    have hneij : α i.succ - β j.succ ≠ 0 := sub_ne_zero.mpr (hDisj i.succ j.succ)
    field_simp [hnei0, hne0j, hneij]
    ring
  rw [← hDetM', Matrix.det_succ_column_zero, Fin.sum_univ_succ]
  simp only [Fin.val_zero, pow_zero, one_mul, hM'00, hM'succ0, mul_zero, zero_mul,
    Finset.sum_const_zero, add_zero, Fin.succAbove_zero]
  rw [show M'.submatrix Fin.succ Fin.succ = _ from by
    simpa only [Fin.succAbove_zero] using hSubM']
  rw [Matrix.det_mul, Matrix.det_mul, Matrix.det_diagonal, Matrix.det_diagonal]
  ring

/-- **Exact Cauchy Determinant Formula** over any field `F`:
`det((α_u - β_j)⁻¹) = (∏_{u' < u} (α_{u'} - α_u)(β_u - β_{u'})) / (∏_{u, j} (α_u - β_j))`. -/
theorem cauchyMatrix_det_closed_form {F : Type*} [Field F] :
    ∀ {r : ℕ} (α β : Fin r → F) (_hDisj : ∀ u j, α u ≠ β j),
      (cauchyMatrix α β).det =
        (∏ u : Fin r, ∏ u' ∈ Finset.univ.filter (fun u' : Fin r ↦ u' < u),
          (α u' - α u) * (β u - β u')) /
        (∏ u : Fin r, ∏ j : Fin r, (α u - β j))
  | 0, α, β, _ => by simp
  | r + 1, α, β, hDisj => by
    rw [cauchyMatrix_det_succ α β hDisj]
    have hSubDisj : ∀ i j : Fin r, (α ∘ Fin.succ) i ≠ (β ∘ Fin.succ) j :=
      fun i j ↦ hDisj i.succ j.succ
    rw [cauchyMatrix_det_closed_form (α ∘ Fin.succ) (β ∘ Fin.succ) hSubDisj]
    have hDenSplit :
        (∏ u : Fin (r + 1), ∏ j : Fin (r + 1), (α u - β j)) =
          (α 0 - β 0) *
            (∏ j : Fin r, (α 0 - β j.succ)) *
            (∏ i : Fin r, (α i.succ - β 0)) *
            (∏ i : Fin r, ∏ j : Fin r, (α i.succ - β j.succ)) := by
      rw [Fin.prod_univ_succ]
      rw [Fin.prod_univ_succ (fun j : Fin (r + 1) ↦ α 0 - β j)]
      have hInner :
          (∏ i : Fin r, ∏ j : Fin (r + 1), (α i.succ - β j)) =
            (∏ i : Fin r, (α i.succ - β 0)) *
              (∏ i : Fin r, ∏ j : Fin r, (α i.succ - β j.succ)) := by
        rw [← Finset.prod_mul_distrib]
        refine Finset.prod_congr rfl fun i _ ↦ ?_
        exact Fin.prod_univ_succ (fun j : Fin (r + 1) ↦ α i.succ - β j)
      rw [hInner]
      ring
    have hNumSplit :
        (∏ u : Fin (r + 1), ∏ u' ∈ Finset.univ.filter (fun u' : Fin (r + 1) ↦ u' < u),
          (α u' - α u) * (β u - β u')) =
          (∏ i : Fin r, (α 0 - α i.succ)) *
            (∏ j : Fin r, (β j.succ - β 0)) *
            (∏ i : Fin r, ∏ i' ∈ Finset.univ.filter (fun i' : Fin r ↦ i' < i),
              (α i'.succ - α i.succ) * (β i.succ - β i'.succ)) := by
      rw [Fin.prod_univ_succ]
      have hZeroFilter :
          Finset.univ.filter (fun u' : Fin (r + 1) ↦ u' < (0 : Fin (r + 1))) = ∅ := by
        ext u'
        simp
      rw [hZeroFilter, Finset.prod_empty, one_mul]
      have hEachSucc : ∀ i : Fin r,
          (∏ u' ∈ Finset.univ.filter (fun u' : Fin (r + 1) ↦ u' < i.succ),
            (α u' - α i.succ) * (β i.succ - β u')) =
            ((α 0 - α i.succ) * (β i.succ - β 0)) *
              (∏ i' ∈ Finset.univ.filter (fun i' : Fin r ↦ i' < i),
                (α i'.succ - α i.succ) * (β i.succ - β i'.succ)) := by
        intro i
        have hFilterEq :
            Finset.univ.filter (fun u' : Fin (r + 1) ↦ u' < i.succ) =
              insert (0 : Fin (r + 1))
                ((Finset.univ.filter (fun i' : Fin r ↦ i' < i)).image Fin.succ) := by
          ext u'
          refine Fin.cases ?_ ?_ u'
          · simp only [Finset.mem_filter, Finset.mem_univ, true_and, Finset.mem_insert,
              Finset.mem_image]
            simp [show (0 : Fin (r + 1)) < i.succ from Nat.zero_lt_succ i.val]
          · intro j
            simp [Fin.succ_lt_succ_iff, Fin.succ_ne_zero, eq_comm]
        rw [hFilterEq, Finset.prod_insert]
        · rw [Finset.prod_image (fun _ _ _ _ h ↦ Fin.succ_inj.mp h)]
        · simp [Fin.succ_ne_zero]
      calc
        (∏ i : Fin r, ∏ u' ∈ Finset.univ.filter (fun u' : Fin (r + 1) ↦ u' < i.succ),
            (α u' - α i.succ) * (β i.succ - β u'))
            = ∏ i : Fin r, (((α 0 - α i.succ) * (β i.succ - β 0)) *
                (∏ i' ∈ Finset.univ.filter (fun i' : Fin r ↦ i' < i),
                  (α i'.succ - α i.succ) * (β i.succ - β i'.succ))) :=
              Finset.prod_congr rfl (fun i _ ↦ hEachSucc i)
        _ = (∏ i : Fin r, ((α 0 - α i.succ) * (β i.succ - β 0))) *
              (∏ i : Fin r, ∏ i' ∈ Finset.univ.filter (fun i' : Fin r ↦ i' < i),
                (α i'.succ - α i.succ) * (β i.succ - β i'.succ)) := Finset.prod_mul_distrib
        _ = (∏ i : Fin r, (α 0 - α i.succ)) * (∏ j : Fin r, (β j.succ - β 0)) *
              (∏ i : Fin r, ∏ i' ∈ Finset.univ.filter (fun i' : Fin r ↦ i' < i),
                (α i'.succ - α i.succ) * (β i.succ - β i'.succ)) := by
              rw [Finset.prod_mul_distrib]
    rw [hNumSplit, hDenSplit]
    have h00 : α 0 - β 0 ≠ 0 := sub_ne_zero.mpr (hDisj 0 0)
    have hP0j : (∏ j : Fin r, (α 0 - β j.succ)) ≠ 0 :=
      Finset.prod_ne_zero_iff.mpr (fun j _ ↦ sub_ne_zero.mpr (hDisj 0 j.succ))
    have hPi0 : (∏ i : Fin r, (α i.succ - β 0)) ≠ 0 :=
      Finset.prod_ne_zero_iff.mpr (fun i _ ↦ sub_ne_zero.mpr (hDisj i.succ 0))
    have hPij : (∏ i : Fin r, ∏ j : Fin r, (α i.succ - β j.succ)) ≠ 0 :=
      Finset.prod_ne_zero_iff.mpr (fun i _ ↦
        Finset.prod_ne_zero_iff.mpr (fun j _ ↦ sub_ne_zero.mpr (hDisj i.succ j.succ)))
    simp only [Finset.prod_div_distrib, Function.comp_apply]
    field_simp [h00, hP0j, hPi0, hPij]

/-- **Cauchy Nonsingularity Theorem**: whenever `α` is injective, `β` is injective, and `α_u ≠ β_j`
for all `u, j`, `(cauchyMatrix α β).det ≠ 0`. -/
theorem cauchyMatrix_det_ne_zero {F : Type*} [Field F] {r : ℕ}
    (α β : Fin r → F)
    (hα : Function.Injective α) (hβ : Function.Injective β)
    (hDisj : ∀ u j, α u ≠ β j) :
    (cauchyMatrix α β).det ≠ 0 := by
  rw [cauchyMatrix_det_closed_form α β hDisj]
  apply div_ne_zero
  · rw [Finset.prod_ne_zero_iff]
    intro u _
    rw [Finset.prod_ne_zero_iff]
    intro u' hu'
    have hlt : u' < u := (Finset.mem_filter.mp hu').2
    have hne : u' ≠ u := ne_of_lt hlt
    exact mul_ne_zero
      (sub_ne_zero.mpr (fun hEq ↦ hne (hα hEq)))
      (sub_ne_zero.mpr (fun hEq ↦ hne (hβ hEq.symm)))
  · rw [Finset.prod_ne_zero_iff]
    intro u _
    rw [Finset.prod_ne_zero_iff]
    intro j _
    exact sub_ne_zero.mpr (hDisj u j)

/-- **Every square submatrix of a Cauchy matrix is nonsingular** (Theorem 2H(3)). -/
theorem cauchyMatrix_submatrix_det_ne_zero {F : Type*} [Field F] {N k : ℕ}
    (α β : Fin N → F)
    (hα : Function.Injective α) (hβ : Function.Injective β)
    (hDisj : ∀ u j, α u ≠ β j)
    (rowEmb colEmb : Fin k ↪ Fin N) :
    ((cauchyMatrix α β).submatrix rowEmb colEmb).det ≠ 0 := by
  have hEq :
      (cauchyMatrix α β).submatrix rowEmb colEmb =
        cauchyMatrix (α ∘ rowEmb) (β ∘ colEmb) := rfl
  rw [hEq]
  exact cauchyMatrix_det_ne_zero (α ∘ rowEmb) (β ∘ colEmb)
    (hα.comp rowEmb.injective) (hβ.comp colEmb.injective)
    (fun u j ↦ hDisj (rowEmb u) (colEmb j))

/-- Affine fiber of archive vectors `X ∈ F^N` matching fixed probed values `v : I → F` on `I` and
target Cauchy outputs `yHat : S' → F` on `S'`. -/
def cauchyAffineFiber {F : Type*} [Field F] [Fintype F] [DecidableEq F] {N : ℕ}
    (α β : Fin N → F) (I S' : Finset (Fin N))
    (v : I → F) (yHat : S' → F) : Finset (Fin N → F) :=
  Finset.univ.filter (fun X : Fin N → F ↦
    (∀ i : I, X i.val = v i) ∧
      (∀ u : S', (cauchyMatrix α β *ᵥ X) u.val = yHat u))

/-- **Exact Cauchy Affine Fiber Cardinality Theorem**:
for any probed index set `I` (`|I| = d`) and target row subset `S'` (`|S'| = k ≤ N - d`), the
affine fiber `cauchyAffineFiber α β I S' v yHat` has exact cardinality `q^(N - d - k)` (hence
`≤ q^(N - d - k)`), proved by pivoting on a nonsingular `k × k` Cauchy minor in `S' × Iᶜ`! -/
theorem card_cauchyAffineFiber_eq {F : Type*} [Field F] [Fintype F] [DecidableEq F] {N d k : ℕ}
    (α β : Fin N → F)
    (hα : Function.Injective α) (hβ : Function.Injective β)
    (hDisj : ∀ u j, α u ≠ β j)
    (I S' : Finset (Fin N))
    (hI : I.card = d) (hS' : S'.card = k) (hk : k ≤ N - d)
    (v : I → F) (yHat : S' → F) :
    (cauchyAffineFiber α β I S' v yHat).card = (Fintype.card F) ^ (N - d - k) := by
  have hd_le : d ≤ N := by
    rw [← hI]
    exact le_trans (Finset.card_le_univ I) (by simp)
  have hComplCard : Iᶜ.card = N - d := by
    rw [Finset.card_compl, Fintype.card_fin, hI]
  have hkCompl : k ≤ Iᶜ.card := by rwa [hComplCard]
  rcases Finset.exists_subset_card_eq hkCompl with ⟨J_piv, hPivSub, hPivCard⟩
  let J_free : Finset (Fin N) := Iᶜ \ J_piv
  have hFreeCard : J_free.card = N - d - k := by
    dsimp [J_free]
    rw [Finset.card_sdiff_of_subset hPivSub, hComplCard, hPivCard]
  have hDisjIP : Disjoint I J_piv :=
    Finset.disjoint_left.mpr (fun x hxI hxP ↦ (Finset.mem_compl.mp (hPivSub hxP)) hxI)
  have hDisjIF : Disjoint I J_free :=
    Finset.disjoint_left.mpr (fun x hxI hxF ↦
      (Finset.mem_compl.mp (Finset.mem_sdiff.mp hxF).1) hxI)
  have hDisjPF : Disjoint J_piv J_free := Finset.disjoint_sdiff
  have hMemPiv_of_not_I_not_F : ∀ j : Fin N, j ∉ I → j ∉ J_free → j ∈ J_piv := by
    intro j hjI hjF
    have hjC : j ∈ Iᶜ := Finset.mem_compl.mpr hjI
    by_contra hjP
    exact hjF (Finset.mem_sdiff.mpr ⟨hjC, hjP⟩)
  let eRow : Fin k ≃ S' := (S'.equivFin.trans (Equiv.cast (congrArg Fin hS'))).symm
  let ePiv : Fin k ≃ J_piv := (J_piv.equivFin.trans (Equiv.cast (congrArg Fin hPivCard))).symm
  let rowEmb : Fin k ↪ Fin N :=
    ⟨fun r ↦ (eRow r).val, fun r₁ r₂ h ↦ eRow.injective (Subtype.ext h)⟩
  let pivEmb : Fin k ↪ Fin N :=
    ⟨fun c ↦ (ePiv c).val, fun c₁ c₂ h ↦ ePiv.injective (Subtype.ext h)⟩
  let A : Matrix (Fin k) (Fin k) F := (cauchyMatrix α β).submatrix rowEmb pivEmb
  have hDetA : A.det ≠ 0 := cauchyMatrix_submatrix_det_ne_zero α β hα hβ hDisj rowEmb pivEmb
  have hUnitA : IsUnit A.det := isUnit_iff_ne_zero.mpr hDetA
  have hInvMul : A⁻¹ * A = 1 := Matrix.nonsing_inv_mul A hUnitA
  have hMulInv : A * A⁻¹ = 1 := Matrix.mul_nonsing_inv A hUnitA
  let M := cauchyMatrix α β
  let rhs : (J_free → F) → (Fin k → F) := fun xFree r ↦
    yHat (eRow r) -
      (∑ i : I, M (eRow r).val i.val * v i) -
      (∑ f : J_free, M (eRow r).val f.val * xFree f)
  let pivSol : (J_free → F) → (Fin k → F) := fun xFree ↦ A⁻¹ *ᵥ rhs xFree
  let reconstruct : (J_free → F) → (Fin N → F) := fun xFree j ↦
    if hI_mem : j ∈ I then
      v ⟨j, hI_mem⟩
    else if hF_mem : j ∈ J_free then
      xFree ⟨j, hF_mem⟩
    else
      pivSol xFree (ePiv.symm ⟨j, hMemPiv_of_not_I_not_F j hI_mem hF_mem⟩)
  have hSumSplit : ∀ (X : Fin N → F) (u : Fin N),
      (M *ᵥ X) u =
        (∑ i : I, M u i.val * X i.val) +
        (∑ c : Fin k, M u (ePiv c).val * X (ePiv c).val) +
        (∑ f : J_free, M u f.val * X f.val) := by
    intro X u
    change (∑ j : Fin N, M u j * X j) = _
    have hUniv : (Finset.univ : Finset (Fin N)) = (I ∪ J_piv) ∪ J_free := by
      ext j
      simp only [Finset.mem_univ, Finset.mem_union, true_iff]
      by_cases hjI : j ∈ I
      · exact Or.inl (Or.inl hjI)
      · by_cases hjF : j ∈ J_free
        · exact Or.inr hjF
        · exact Or.inl (Or.inr (hMemPiv_of_not_I_not_F j hjI hjF))
    have hDisjUnion : Disjoint (I ∪ J_piv) J_free :=
      Finset.disjoint_union_left.mpr ⟨hDisjIF, hDisjPF⟩
    rw [hUniv, Finset.sum_union hDisjUnion, Finset.sum_union hDisjIP]
    congr 1
    · congr 1
      · exact (Finset.sum_coe_sort I (fun j ↦ M u j * X j)).symm
      · rw [← Finset.sum_coe_sort J_piv (fun j ↦ M u j * X j)]
        exact (Equiv.sum_comp ePiv (fun p : J_piv ↦ M u p.val * X p.val)).symm
    · exact (Finset.sum_coe_sort J_free (fun j ↦ M u j * X j)).symm
  have hReconstructI : ∀ (xFree : J_free → F) (i : I),
      reconstruct xFree i.val = v i := by
    intro xFree i
    dsimp [reconstruct]
    simp [i.property]
  have hReconstructF : ∀ (xFree : J_free → F) (f : J_free),
      reconstruct xFree f.val = xFree f := by
    intro xFree f
    have hfNotI : f.val ∉ I := Finset.disjoint_right.mp hDisjIF f.property
    dsimp [reconstruct]
    simp [hfNotI, f.property]
  have hReconstructP : ∀ (xFree : J_free → F) (c : Fin k),
      reconstruct xFree (ePiv c).val = pivSol xFree c := by
    intro xFree c
    have hcP : (ePiv c).val ∈ J_piv := (ePiv c).property
    have hcNotI : (ePiv c).val ∉ I := Finset.disjoint_right.mp hDisjIP hcP
    have hcNotF : (ePiv c).val ∉ J_free := Finset.disjoint_left.mp hDisjPF hcP
    dsimp [reconstruct]
    simp [hcNotI, hcNotF]
  have hReconstructMem : ∀ xFree : J_free → F,
      reconstruct xFree ∈ cauchyAffineFiber α β I S' v yHat := by
    intro xFree
    rw [cauchyAffineFiber, Finset.mem_filter]
    refine ⟨Finset.mem_univ _, hReconstructI xFree, ?_⟩
    intro u
    let r := eRow.symm u
    have hr : eRow r = u := eRow.apply_symm_apply u
    rw [← hr, hSumSplit (reconstruct xFree) (eRow r).val]
    have h1 : (∑ i : I, M (eRow r).val i.val * reconstruct xFree i.val) =
        ∑ i : I, M (eRow r).val i.val * v i :=
      Finset.sum_congr rfl (fun i _ ↦ by rw [hReconstructI])
    have h2 : (∑ c : Fin k, M (eRow r).val (ePiv c).val * reconstruct xFree (ePiv c).val) =
        (A *ᵥ pivSol xFree) r := by
      change _ = ∑ c : Fin k, A r c * pivSol xFree c
      refine Finset.sum_congr rfl fun c _ ↦ ?_
      rw [hReconstructP]
      rfl
    have h3 : (∑ f : J_free, M (eRow r).val f.val * reconstruct xFree f.val) =
        ∑ f : J_free, M (eRow r).val f.val * xFree f :=
      Finset.sum_congr rfl (fun f _ ↦ by rw [hReconstructF])
    have hApiv : (A *ᵥ pivSol xFree) r = rhs xFree r := by
      have hVec : A *ᵥ pivSol xFree = rhs xFree := by
        dsimp [pivSol]
        rw [Matrix.mulVec_mulVec, hMulInv, Matrix.one_mulVec]
      exact congrFun hVec r
    rw [h1, h2, h3, hApiv]
    dsimp [rhs]
    ring
  let bij : {X // X ∈ cauchyAffineFiber α β I S' v yHat} ≃ (J_free → F) := {
    toFun := fun X f ↦ X.val f.val
    invFun := fun xFree ↦ ⟨reconstruct xFree, hReconstructMem xFree⟩
    left_inv := by
      rintro ⟨X, hX⟩
      ext j
      dsimp
      rcases (Finset.mem_filter.mp hX).2 with ⟨hXI, hXS'⟩
      let xFree : J_free → F := fun f ↦ X f.val
      by_cases hjI : j ∈ I
      · exact (hReconstructI xFree ⟨j, hjI⟩).trans (hXI ⟨j, hjI⟩).symm
      · by_cases hjF : j ∈ J_free
        · exact hReconstructF xFree ⟨j, hjF⟩
        · have hjP : j ∈ J_piv := hMemPiv_of_not_I_not_F j hjI hjF
          let c := ePiv.symm ⟨j, hjP⟩
          have hc : (ePiv c).val = j := congrArg Subtype.val (ePiv.apply_symm_apply ⟨j, hjP⟩)
          rw [← hc, hReconstructP xFree c]
          let xPiv : Fin k → F := fun c' ↦ X (ePiv c').val
          have hAx : A *ᵥ xPiv = rhs xFree := by
            ext r
            have hRow := hXS' (eRow r)
            rw [hSumSplit X (eRow r).val] at hRow
            have hSumI : (∑ i : I, M (eRow r).val i.val * X i.val) =
                ∑ i : I, M (eRow r).val i.val * v i :=
              Finset.sum_congr rfl (fun i _ ↦ by rw [hXI i])
            rw [hSumI] at hRow
            change (∑ c' : Fin k, M (eRow r).val (ePiv c').val * X (ePiv c').val) =
              yHat (eRow r) - (∑ i : I, M (eRow r).val i.val * v i) -
                ∑ f : J_free, M (eRow r).val f.val * X f.val
            linear_combination hRow
          have hxPivEq : pivSol xFree = xPiv := by
            dsimp [pivSol]
            rw [← hAx, Matrix.mulVec_mulVec, hInvMul, Matrix.one_mulVec]
          exact congrFun hxPivEq c
    right_inv := by
      intro xFree
      ext f
      exact hReconstructF xFree f
  }
  have hCardSub :
      (cauchyAffineFiber α β I S' v yHat).card =
        Fintype.card {X // X ∈ cauchyAffineFiber α β I S' v yHat} :=
    (Fintype.card_coe _).symm
  rw [hCardSub, Fintype.card_congr bij, Fintype.card_fun, Fintype.card_coe, hFreeCard]

/-- Upper-bound corollary `(cauchyAffineFiber α β I S' v yHat).card ≤ q^(N - d - k)`. -/
theorem card_cauchyAffineFiber_le {F : Type*} [Field F] [Fintype F] [DecidableEq F] {N d k : ℕ}
    (α β : Fin N → F)
    (hα : Function.Injective α) (hβ : Function.Injective β)
    (hDisj : ∀ u j, α u ≠ β j)
    (I S' : Finset (Fin N))
    (hI : I.card = d) (hS' : S'.card = k) (hk : k ≤ N - d)
    (v : I → F) (yHat : S' → F) :
    (cauchyAffineFiber α β I S' v yHat).card ≤ (Fintype.card F) ^ (N - d - k) :=
  le_of_eq (card_cauchyAffineFiber_eq α β hα hβ hDisj I S' hI hS' hk v yHat)

/-- `q`-ary adaptive cell-probe decision tree probing archive cells `Idx`, branching on cell values
`Val`, and emitting output `Out` at leaves. -/
inductive QProbeTree (Idx Val Out : Type*) : Type _ where
  | leaf (out : Out) : QProbeTree Idx Val Out
  | node (idx : Idx) (next : Val → QProbeTree Idx Val Out) : QProbeTree Idx Val Out

/-- Worst-case adaptive cell-probe depth of `QProbeTree` over finite value alphabet `Val`. -/
def QProbeTree.depth {Idx Val Out : Type*} [Fintype Val] : QProbeTree Idx Val Out → ℕ
  | .leaf _ => 0
  | .node _ next => 1 + (Finset.univ.sup (fun w : Val ↦ (next w).depth))

/-- Root-to-leaf value-transcript paths uniquely indexing every syntactic leaf of `T`. -/
def QProbeTree.leaves {Idx Val Out : Type*} [Fintype Val] [DecidableEq Val] :
    QProbeTree Idx Val Out → Finset (List Val)
  | .leaf _ => {[]}
  | .node _ next =>
    Finset.univ.biUnion (fun w : Val ↦ (next w).leaves.image (w :: ·))

/-- Execute `T` on archive `X : Idx → Val` and return its emitted output. -/
@[reducible] def QProbeTree.eval {Idx Val Out : Type*} : QProbeTree Idx Val Out → (Idx → Val) → Out
  | .leaf out, _ => out
  | .node idx next, X => (next (X idx)).eval X

/-- Exact `q`-ary natural-number Kraft identity `∑ ℓ ∈ T.leaves, q^(m - leafDepth ℓ) = q^m`
whenever `T.depth ≤ m` (`q = Fintype.card Val`, Theorem 2H(3)). -/
theorem qProbeTree_kraft_nat {Idx Val Out : Type*} [Fintype Val] [DecidableEq Val]
    (T : QProbeTree Idx Val Out) {m : ℕ} (hDepth : T.depth ≤ m) :
    ∑ ℓ ∈ T.leaves, (Fintype.card Val) ^ (m - leafDepth ℓ) = (Fintype.card Val) ^ m := by
  induction T generalizing m with
  | leaf _ =>
    simp [QProbeTree.leaves, leafDepth]
  | node _ next ih =>
    cases m with
    | zero =>
      simp [QProbeTree.depth] at hDepth
    | succ m' =>
      have hSubDepth : ∀ w : Val, (next w).depth ≤ m' := by
        intro w
        have hSup : (Finset.univ.sup (fun w' : Val ↦ (next w').depth)) ≤ m' := by
          simp only [QProbeTree.depth] at hDepth
          omega
        exact le_trans (Finset.le_sup (f := fun w' : Val ↦ (next w').depth) (Finset.mem_univ w)) hSup
      unfold QProbeTree.leaves
      rw [Finset.sum_biUnion]
      · have hEach : ∀ w : Val,
            (∑ ℓ ∈ (next w).leaves.image (w :: ·),
              (Fintype.card Val) ^ (m' + 1 - leafDepth ℓ)) =
              (Fintype.card Val) ^ m' := by
          intro w
          rw [Finset.sum_image (fun _ _ _ _ h ↦ List.cons.inj h |>.2)]
          have hCongr :
              (∑ p ∈ (next w).leaves, (Fintype.card Val) ^ (m' + 1 - leafDepth (w :: p))) =
                ∑ p ∈ (next w).leaves, (Fintype.card Val) ^ (m' - leafDepth p) := by
            refine Finset.sum_congr rfl fun p _ ↦ ?_
            simp [leafDepth]
          rw [hCongr, ih w (hSubDepth w)]
        calc
          (∑ w : Val, ∑ ℓ ∈ (next w).leaves.image (w :: ·),
              (Fintype.card Val) ^ (m' + 1 - leafDepth ℓ))
              = ∑ _w : Val, (Fintype.card Val) ^ m' :=
                Finset.sum_congr rfl (fun w _ ↦ hEach w)
          _ = Fintype.card Val * (Fintype.card Val) ^ m' := by simp
          _ = (Fintype.card Val) ^ (m' + 1) := (pow_succ' _ _).symm
      · intro w₁ _ w₂ _ hw
        change Disjoint _ _
        rw [Finset.disjoint_left]
        intro x hx₁ hx₂
        rcases Finset.mem_image.mp hx₁ with ⟨p₁, _, rfl⟩
        rcases Finset.mem_image.mp hx₂ with ⟨p₂, _, hEq⟩
        exact hw (List.cons.inj hEq |>.1).symm

/-- Exact real `q`-ary Kraft conservation identity `∑ ℓ ∈ T.leaves, (q : ℝ)^(-(leafDepth ℓ : ℤ)) = 1`
for nonempty finite alphabet `Val` (Theorem 2H(3)). -/
theorem qProbeTree_kraft_real {Idx Val Out : Type*} [Fintype Val] [DecidableEq Val] [Nonempty Val]
    (T : QProbeTree Idx Val Out) :
    ∑ ℓ ∈ T.leaves, ((Fintype.card Val : ℝ)) ^ (-(leafDepth ℓ : ℤ)) = 1 := by
  let m := T.depth
  have hNat := qProbeTree_kraft_nat T (le_refl m)
  have hCast :
      (∑ ℓ ∈ T.leaves, ((Fintype.card Val : ℝ)) ^ (m - leafDepth ℓ)) =
        ((Fintype.card Val : ℝ)) ^ m := by
    exact_mod_cast hNat
  have hqPos : (0 : ℝ) < (Fintype.card Val : ℝ) := by
    exact_mod_cast Fintype.card_pos
  have hqNe : (Fintype.card Val : ℝ) ≠ 0 := ne_of_gt hqPos
  have hLeafLe : ∀ ℓ ∈ T.leaves, leafDepth ℓ ≤ m := by
    have hAux : ∀ (S : QProbeTree Idx Val Out) {ℓ : List Val}, ℓ ∈ S.leaves →
        leafDepth ℓ ≤ S.depth := by
      intro S
      induction S with
      | leaf _ =>
        intro ℓ hℓ
        simp only [QProbeTree.leaves, Finset.mem_singleton] at hℓ
        subst hℓ
        simp [leafDepth, QProbeTree.depth]
      | node _ next ih =>
        intro ℓ hℓ
        rcases Finset.mem_biUnion.mp hℓ with ⟨w, _, himg⟩
        rcases Finset.mem_image.mp himg with ⟨p, hp, rfl⟩
        have h1 := ih w hp
        have h2 : (next w).depth ≤ Finset.univ.sup (fun w' : Val ↦ (next w').depth) :=
          Finset.le_sup (f := fun w' : Val ↦ (next w').depth) (Finset.mem_univ w)
        simp only [leafDepth, List.length_cons, QProbeTree.depth] at h1 ⊢
        omega
    exact fun ℓ hℓ ↦ hAux T hℓ
  have hMul :
      ((Fintype.card Val : ℝ) ^ m) *
        (∑ ℓ ∈ T.leaves, ((Fintype.card Val : ℝ)) ^ (-(leafDepth ℓ : ℤ))) =
        (Fintype.card Val : ℝ) ^ m := by
    conv_rhs => rw [← hCast]
    rw [Finset.mul_sum]
    refine Finset.sum_congr rfl fun ℓ hℓ ↦ ?_
    have hd : leafDepth ℓ ≤ m := hLeafLe ℓ hℓ
    rw [← zpow_natCast, ← zpow_natCast, ← zpow_add₀ hqNe]
    congr 1
    omega
  exact mul_left_cancel₀ (pow_ne_zero m hqNe) (hMul.trans (mul_one _).symm)

/-- Number of distinct target coordinates `(u, y_u)` correctly emitted by `emitted` on input `X`
(when every emitted pair must agree with `(cauchyMatrix α β *ᵥ X)`). -/
@[reducible] def validCauchyOutputSet {F : Type*} [Field F] [DecidableEq F] {N : ℕ}
    (α β : Fin N → F) (X : Fin N → F) (emitted : List (Fin N × F)) : Finset (Fin N) :=
  if ∀ p ∈ emitted, (cauchyMatrix α β *ᵥ X) p.1 = p.2 then
    (emitted.map Prod.fst).toFinset
  else
    ∅

/-- Helper extraction: from a list `emitted : List (Fin N × F)` whose first-projection `Finset` has
cardinality `≥ k`, extract a `k`-element target coordinate set `S'` and a predicted value map
`yHat : S' → F` such that every `(u, yHat u)` belongs to `emitted`. -/
lemma extract_emitted_subset {F : Type*} {N k : ℕ}
    (emitted : List (Fin N × F))
    (hk : k ≤ (emitted.map Prod.fst).toFinset.card) :
    ∃ (S' : Finset (Fin N)) (yHat : S' → F),
      S'.card = k ∧ ∀ u : S', (u.val, yHat u) ∈ emitted := by
  rcases Finset.exists_subset_card_eq hk with ⟨S', hS'sub, hS'card⟩
  have hExists : ∀ u : S', ∃ y : F, (u.val, y) ∈ emitted := by
    intro u
    have huMem : u.val ∈ emitted.map Prod.fst :=
      List.mem_toFinset.mp (hS'sub u.property)
    rcases List.mem_map.mp huMem with ⟨⟨u', y⟩, hMem, hFst⟩
    dsimp at hFst
    subst hFst
    exact ⟨y, hMem⟩
  choose yHat hyHat using hExists
  exact ⟨S', yHat, hS'card, hyHat⟩

/-- Inductive single-tree tail bound under a restricted probed cell assignment `(I, v)`:
for any `q`-ary probe tree `T` of depth `≤ rem` with `I.card + rem ≤ m` and `k ≤ N - m`, the number
of archive inputs `X ∈ F^N` consistent with `(I, v)` on which `T` validly emits `≥ k` distinct
coordinates of `cauchyMatrix α β *ᵥ X` is at most `q^(N - I.card - k)`! -/
lemma qProbeTree_validInputs_card_le {F : Type*} [Field F] [Fintype F] [DecidableEq F]
    {N m k : ℕ} (α β : Fin N → F)
    (hα : Function.Injective α) (hβ : Function.Injective β)
    (hDisj : ∀ u j, α u ≠ β j)
    (hk : k ≤ N - m) :
    ∀ (T : QProbeTree (Fin N) F (List (Fin N × F))) (rem : ℕ)
      (_hDepth : T.depth ≤ rem)
      (I : Finset (Fin N)) (v : I → F) (_hRem : I.card + rem ≤ m),
      (Finset.univ.filter (fun X : Fin N → F ↦
        (∀ i : I, X i.val = v i) ∧
          k ≤ (validCauchyOutputSet α β X (T.eval X)).card)).card ≤
        (Fintype.card F) ^ (N - I.card - k)
  | .leaf emitted, rem, _, I, v, hRem => by
    simp only [QProbeTree.eval]
    by_cases hCard : k ≤ (emitted.map Prod.fst).toFinset.card
    · rcases extract_emitted_subset emitted hCard with ⟨S', yHat, hS'card, hyHat⟩
      have hSub :
          Finset.univ.filter (fun X : Fin N → F ↦
            (∀ i : I, X i.val = v i) ∧
              k ≤ (validCauchyOutputSet α β X emitted).card) ⊆
            cauchyAffineFiber α β I S' v yHat := by
        intro X hX
        rcases (Finset.mem_filter.mp hX).2 with ⟨hXI, hXk⟩
        rw [cauchyAffineFiber, Finset.mem_filter]
        refine ⟨Finset.mem_univ _, hXI, ?_⟩
        unfold validCauchyOutputSet at hXk
        split_ifs at hXk with hAll
        · intro u
          exact hAll (u.val, yHat u) (hyHat u)
        · simp only [Finset.card_empty] at hXk
          have hk0 : k = 0 := Nat.eq_zero_of_le_zero hXk
          have hS'zero : S'.card = 0 := hS'card.trans hk0
          intro u
          have hpos : 0 < S'.card := Finset.card_pos.mpr ⟨u.val, u.property⟩
          omega
      have hkI : k ≤ N - I.card := by omega
      exact le_trans (Finset.card_le_card hSub)
        (card_cauchyAffineFiber_le α β hα hβ hDisj I S' rfl hS'card hkI v yHat)
    · by_cases hk0 : k = 0
      · subst hk0
        exact absurd (Nat.zero_le _) hCard
      · have hEmpty :
            Finset.univ.filter (fun X : Fin N → F ↦
              (∀ i : I, X i.val = v i) ∧
                k ≤ (validCauchyOutputSet α β X emitted).card) = ∅ := by
          ext X
          simp only [Finset.mem_filter, Finset.mem_univ, true_and, Finset.notMem_empty,
            iff_false, not_and]
          intro _ hLe
          unfold validCauchyOutputSet at hLe
          split_ifs at hLe
          · exact hCard hLe
          · simp only [Finset.card_empty] at hLe
            omega
        rw [hEmpty, Finset.card_empty]
        exact Nat.zero_le _
  | .node idx next, rem, hDepth, I, v, hRem => by
    cases rem with
    | zero =>
      simp [QProbeTree.depth] at hDepth
    | succ rem' =>
      have hSubDepth : ∀ w : F, (next w).depth ≤ rem' := by
        intro w
        have hSup : (Finset.univ.sup (fun w' : F ↦ (next w').depth)) ≤ rem' := by
          simp only [QProbeTree.depth] at hDepth
          omega
        exact le_trans (Finset.le_sup (f := fun w' : F ↦ (next w').depth) (Finset.mem_univ w)) hSup
      by_cases hIn : idx ∈ I
      · let w₀ := v ⟨idx, hIn⟩
        have hEqFilter :
            Finset.univ.filter (fun X : Fin N → F ↦
              (∀ i : I, X i.val = v i) ∧
                k ≤ (validCauchyOutputSet α β X ((QProbeTree.node idx next).eval X)).card) =
              Finset.univ.filter (fun X : Fin N → F ↦
                (∀ i : I, X i.val = v i) ∧
                  k ≤ (validCauchyOutputSet α β X ((next w₀).eval X)).card) := by
          ext X
          simp only [Finset.mem_filter, Finset.mem_univ, true_and]
          constructor <;> rintro ⟨hXI, hOut⟩
          · have hXw : X idx = w₀ := hXI ⟨idx, hIn⟩
            exact ⟨hXI, by simpa only [QProbeTree.eval, hXw] using hOut⟩
          · have hXw : X idx = w₀ := hXI ⟨idx, hIn⟩
            exact ⟨hXI, by simpa only [QProbeTree.eval, hXw] using hOut⟩
        rw [hEqFilter]
        exact qProbeTree_validInputs_card_le α β hα hβ hDisj hk (next w₀) rem'
          (hSubDepth w₀) I v (by omega)
      · let I' := insert idx I
        have hCardI' : I'.card = I.card + 1 := Finset.card_insert_of_notMem hIn
        let vExt : F → (I' → F) := fun w i ↦
          if hEq : i.val = idx then w
          else v ⟨i.val, (Finset.mem_insert.mp i.property).resolve_left hEq⟩
        have hCover :
            Finset.univ.filter (fun X : Fin N → F ↦
              (∀ i : I, X i.val = v i) ∧
                k ≤ (validCauchyOutputSet α β X ((QProbeTree.node idx next).eval X)).card) ⊆
              Finset.univ.biUnion (fun w : F ↦
                Finset.univ.filter (fun X : Fin N → F ↦
                  (∀ i : I', X i.val = vExt w i) ∧
                    k ≤ (validCauchyOutputSet α β X ((next w).eval X)).card)) := by
          intro X hX
          rcases (Finset.mem_filter.mp hX).2 with ⟨hXI, hOut⟩
          refine Finset.mem_biUnion.mpr ⟨X idx, Finset.mem_univ _, ?_⟩
          rw [Finset.mem_filter]
          refine ⟨Finset.mem_univ _, ?_, hOut⟩
          intro i
          dsimp [vExt]
          split_ifs with hEq
          · rw [hEq]
          · exact hXI ⟨i.val, (Finset.mem_insert.mp i.property).resolve_left hEq⟩
        have hRem' : I'.card + rem' ≤ m := by rw [hCardI']; omega
        have hCombined : I'.card + k ≤ N := by
          have hc : I'.card ≤ N := by simpa using Finset.card_le_univ I'
          by_cases hmN : m ≤ N <;> omega
        have hExp : N - I.card - k = (N - I'.card - k) + 1 := by
          rw [hCardI']
          omega
        calc
          (Finset.univ.filter (fun X : Fin N → F ↦
              (∀ i : I, X i.val = v i) ∧
                k ≤ (validCauchyOutputSet α β X ((QProbeTree.node idx next).eval X)).card)).card
              ≤ (Finset.univ.biUnion (fun w : F ↦
                  Finset.univ.filter (fun X : Fin N → F ↦
                    (∀ i : I', X i.val = vExt w i) ∧
                      k ≤ (validCauchyOutputSet α β X ((next w).eval X)).card))).card :=
                Finset.card_le_card hCover
          _ ≤ ∑ w : F,
                (Finset.univ.filter (fun X : Fin N → F ↦
                  (∀ i : I', X i.val = vExt w i) ∧
                    k ≤ (validCauchyOutputSet α β X ((next w).eval X)).card)).card :=
                Finset.card_biUnion_le
          _ ≤ ∑ _w : F, (Fintype.card F) ^ (N - I'.card - k) :=
                Finset.sum_le_sum (fun w _ ↦
                  qProbeTree_validInputs_card_le α β hα hβ hDisj hk (next w) rem'
                    (hSubDepth w) I' (vExt w) hRem')
          _ = Fintype.card F * (Fintype.card F) ^ (N - I'.card - k) := by simp
          _ = (Fintype.card F) ^ ((N - I'.card - k) + 1) := (pow_succ' _ _).symm
          _ = (Fintype.card F) ^ (N - I.card - k) := by rw [← hExp]

/-- Single probing epoch starting from an `M`-bit (`K_mem ≤ 2^M`) resident boundary state and
executing at most `m` adaptive `F`-cell probes. -/
structure CauchyProbeEpoch (F : Type*) (N K_mem : ℕ) where
  entryState : (Fin N → F) → Fin K_mem
  tree : Fin K_mem → QProbeTree (Fin N) F (List (Fin N × F))

/-- Number of distinct coordinates of `cauchyMatrix α β *ᵥ X` validly emitted during `ep` on `X`. -/
def CauchyProbeEpoch.outputCount {F : Type*} [Field F] [DecidableEq F] {N K_mem : ℕ}
    (α β : Fin N → F) (ep : CauchyProbeEpoch F N K_mem) (X : Fin N → F) : ℕ :=
  (validCauchyOutputSet α β X ((ep.tree (ep.entryState X)).eval X)).card

lemma CauchyProbeEpoch.outputCount_le_N {F : Type*} [Field F] [DecidableEq F] {N K_mem : ℕ}
    (α β : Fin N → F) (ep : CauchyProbeEpoch F N K_mem) (X : Fin N → F) :
    ep.outputCount α β X ≤ N := by
  calc
    (validCauchyOutputSet α β X _).card ≤ Fintype.card (Fin N) := Finset.card_le_univ _
    _ = N := Fintype.card_fin N

/-- **Volume III §C.8(3) Single-Epoch Tail Bound**:
for any epoch entering from `K_mem ≤ 2^M` resident states and probing `≤ m` cells, and for every
`k ≤ N - m` (including `1 ≤ k ≤ N - m`), the number of inputs `X ∈ F^N` on which the epoch validly
outputs `≥ k` distinct coordinates of `cauchyMatrix α β *ᵥ X` is `≤ K_mem * q^(N - k) ≤ 2^M * q^(N - k)`
(uniform probability `≤ 2^M / q^k`). -/
theorem cauchy_single_epoch_tail_bound {F : Type*} [Field F] [Fintype F] [DecidableEq F]
    {N K_mem M m k : ℕ}
    (α β : Fin N → F)
    (hα : Function.Injective α) (hβ : Function.Injective β)
    (hDisj : ∀ u j, α u ≠ β j)
    (ep : CauchyProbeEpoch F N K_mem)
    (hMem : K_mem ≤ 2 ^ M)
    (hDepth : ∀ z : Fin K_mem, (ep.tree z).depth ≤ m)
    (hk : k ≤ N - m) :
    (Finset.univ.filter (fun X : Fin N → F ↦ k ≤ ep.outputCount α β X)).card ≤
        K_mem * (Fintype.card F) ^ (N - k) ∧
      (Finset.univ.filter (fun X : Fin N → F ↦ k ≤ ep.outputCount α β X)).card ≤
        2 ^ M * (Fintype.card F) ^ (N - k) := by
  have hSub :
      Finset.univ.filter (fun X : Fin N → F ↦ k ≤ ep.outputCount α β X) ⊆
        Finset.univ.biUnion (fun z : Fin K_mem ↦
          Finset.univ.filter (fun X : Fin N → F ↦
            (∀ i : (∅ : Finset (Fin N)), X i.val = (Finset.notMem_empty _ i.property).elim) ∧
              k ≤ (validCauchyOutputSet α β X ((ep.tree z).eval X)).card)) := by
    intro X hX
    have hkX := (Finset.mem_filter.mp hX).2
    refine Finset.mem_biUnion.mpr ⟨ep.entryState X, Finset.mem_univ _, ?_⟩
    rw [Finset.mem_filter]
    exact ⟨Finset.mem_univ _, fun i ↦ (Finset.notMem_empty _ i.property).elim, hkX⟩
  have hFirst :
      (Finset.univ.filter (fun X : Fin N → F ↦ k ≤ ep.outputCount α β X)).card ≤
        K_mem * (Fintype.card F) ^ (N - k) := by
    calc
      (Finset.univ.filter (fun X : Fin N → F ↦ k ≤ ep.outputCount α β X)).card
          ≤ ∑ z : Fin K_mem,
              (Finset.univ.filter (fun X : Fin N → F ↦
                (∀ i : (∅ : Finset (Fin N)),
                  X i.val = (Finset.notMem_empty _ i.property).elim) ∧
                  k ≤ (validCauchyOutputSet α β X ((ep.tree z).eval X)).card)).card :=
            le_trans (Finset.card_le_card hSub) Finset.card_biUnion_le
      _ ≤ ∑ _z : Fin K_mem, (Fintype.card F) ^ (N - (∅ : Finset (Fin N)).card - k) :=
            Finset.sum_le_sum (fun z _ ↦
              qProbeTree_validInputs_card_le α β hα hβ hDisj hk (ep.tree z) m (hDepth z)
                ∅ (fun i ↦ (Finset.notMem_empty _ i.property).elim) (by simp))
      _ = K_mem * (Fintype.card F) ^ (N - k) := by simp
  exact ⟨hFirst, le_trans hFirst (Nat.mul_le_mul_right _ hMem)⟩

/-- Arithmetic fractional tail helper `1 / (q - 1) + m / q ≤ 7 / 12 < 1` whenever `2 ≤ N`,
`m = N / 2`, and `2 * N ≤ q` (used in Volume III §C.8(3)). -/
lemma cauchy_tail_fraction_le_seven_twelfths {N m q : ℕ}
    (hN : 2 ≤ N) (hm : m = N / 2) (hq : 2 * N ≤ q) :
    1 / ((q : ℝ) - 1) + (m : ℝ) / (q : ℝ) ≤ (7 : ℝ) / 12 ∧ (7 : ℝ) / 12 < 1 := by
  have hq4 : 4 ≤ q := by omega
  have h4m : 4 * m ≤ q := by omega
  have hqm1 : (3 : ℝ) ≤ (q : ℝ) - 1 := by
    have : (4 : ℝ) ≤ (q : ℝ) := by exact_mod_cast hq4
    linarith
  have hqPos : (0 : ℝ) < (q : ℝ) := by
    have : (4 : ℝ) ≤ (q : ℝ) := by exact_mod_cast hq4
    linarith
  have h1 : 1 / ((q : ℝ) - 1) ≤ (1 : ℝ) / 3 :=
    one_div_le_one_div_of_le (by norm_num) hqm1
  have h2 : (m : ℝ) / (q : ℝ) ≤ (1 : ℝ) / 4 := by
    rw [div_le_div_iff₀ hqPos (by norm_num : (0 : ℝ) < 4)]
    have hCast : (4 : ℝ) * (m : ℝ) ≤ (q : ℝ) := by exact_mod_cast h4m
    linarith
  exact ⟨by linarith, by norm_num⟩

/-- Geometric tail bound `∑_{j=1}^L (1 / q)^j ≤ 1 / (q - 1)` for `2 ≤ q`. -/
lemma sum_inv_pow_Icc_le {q : ℕ} (hq : 2 ≤ q) (L : ℕ) :
    (∑ j ∈ Finset.Icc 1 L, ((1 : ℝ) / (q : ℝ)) ^ j) ≤ 1 / ((q : ℝ) - 1) := by
  have hqPos : (0 : ℝ) < (q : ℝ) := by exact_mod_cast (by omega : 0 < q)
  have hqm1Pos : (0 : ℝ) < (q : ℝ) - 1 := by
    have : (2 : ℝ) ≤ (q : ℝ) := by exact_mod_cast hq
    linarith
  cases L with
  | zero =>
    have hEmp : Finset.Icc 1 0 = ∅ := by decide
    rw [hEmp, Finset.sum_empty]
    positivity
  | succ n =>
    let r : ℝ := 1 / (q : ℝ)
    have hrPos : 0 < r := by dsimp [r]; positivity
    have h1mr : 1 - r = ((q : ℝ) - 1) / (q : ℝ) := by
      dsimp [r]
      field_simp [ne_of_gt hqPos]
    have hTel :
        (1 - r) * (∑ j ∈ Finset.Icc 1 (n + 1), r ^ j) = r - r ^ (n + 2) := by
      clear h1mr
      induction n with
      | zero =>
        have hI1 : Finset.Icc 1 1 = {1} := by decide
        rw [hI1, Finset.sum_singleton]
        ring
      | succ t iht =>
        have hInsert : Finset.Icc 1 (t + 2) = insert (t + 2) (Finset.Icc 1 (t + 1)) := by
          ext x
          simp only [Finset.mem_Icc, Finset.mem_insert]
          omega
        have hNotMem : (t + 2) ∉ Finset.Icc 1 (t + 1) := by
          simp only [Finset.mem_Icc]
          omega
        rw [hInsert, Finset.sum_insert hNotMem, mul_add, iht]
        ring
    have hLeR : (1 - r) * (∑ j ∈ Finset.Icc 1 (n + 1), r ^ j) ≤ r := by
      rw [hTel]
      have hPowPos : 0 < r ^ (n + 2) := pow_pos hrPos (n + 2)
      linarith
    have h1mrPos : 0 < 1 - r := by
      rw [h1mr]
      exact div_pos hqm1Pos hqPos
    have hDiv : (∑ j ∈ Finset.Icc 1 (n + 1), r ^ j) ≤ r / (1 - r) := by
      rw [le_div_iff₀ h1mrPos]
      linarith [hLeR]
    have hRhs : r / (1 - r) = 1 / ((q : ℝ) - 1) := by
      rw [h1mr]
      dsimp [r]
      field_simp [ne_of_gt hqPos, ne_of_gt hqm1Pos]
    rwa [hRhs] at hDiv

/-- **Volume III §C.8(3) Single-Epoch Expected Output Bound**:
for `2 ≤ N`, `m = N / 2`, `q = Fintype.card F ≥ 2 * N`, `2^M < q^(k₀ + 1)`, and
`k₀ + 1 ≤ N - m - 1`, the expected number of valid Cauchy coordinates emitted in a single `m`-probe
epoch starting from `K_mem ≤ 2^M` resident states satisfies
`(∑ X, epochOutputs X) / q^N < k₀ + 2`! -/
theorem cauchy_single_epoch_expectation_lt {F : Type*} [Field F] [Fintype F] [DecidableEq F]
    {N K_mem M m k₀ : ℕ}
    (α β : Fin N → F)
    (hα : Function.Injective α) (hβ : Function.Injective β)
    (hDisj : ∀ u j, α u ≠ β j)
    (ep : CauchyProbeEpoch F N K_mem)
    (hMem : K_mem ≤ 2 ^ M)
    (hDepth : ∀ z : Fin K_mem, (ep.tree z).depth ≤ m)
    (hN : 2 ≤ N) (hm : m = N / 2)
    (hq : 2 * N ≤ Fintype.card F)
    (hM_lt : 2 ^ M < (Fintype.card F) ^ (k₀ + 1))
    (hk₀ : k₀ + 1 ≤ N - m - 1) :
    ((∑ X : Fin N → F, (ep.outputCount α β X : ℝ)) / ((Fintype.card F : ℝ) ^ N)) <
      (k₀ : ℝ) + 2 := by
  let q := Fintype.card F
  have hq4 : 4 ≤ q := by dsimp [q]; omega
  have hqPos : (0 : ℝ) < (q : ℝ) := by exact_mod_cast (by omega : 0 < q)
  have hqNPos : (0 : ℝ) < (q : ℝ) ^ N := pow_pos hqPos N
  have hmLeN : m ≤ N := by omega
  have hk0_lt_Nm : k₀ + 2 ≤ N - m := by omega
  let tailCard : ℕ → ℕ := fun k ↦
    (Finset.univ.filter (fun X : Fin N → F ↦ k ≤ ep.outputCount α β X)).card
  have hLayerCake :
      (∑ X : Fin N → F, (ep.outputCount α β X : ℝ)) =
        ∑ k ∈ Finset.Icc 1 N, (tailCard k : ℝ) := by
    have hPerX : ∀ X : Fin N → F,
        (ep.outputCount α β X : ℝ) =
          ∑ k ∈ Finset.Icc 1 N, (if k ≤ ep.outputCount α β X then (1 : ℝ) else 0) := by
      intro X
      have hLeN : ep.outputCount α β X ≤ N := ep.outputCount_le_N α β X
      rw [← Finset.sum_filter]
      have hFilterEq :
          (Finset.Icc 1 N).filter (fun k ↦ k ≤ ep.outputCount α β X) =
            Finset.Icc 1 (ep.outputCount α β X) := by
        ext k
        simp only [Finset.mem_filter, Finset.mem_Icc]
        omega
      rw [hFilterEq, Finset.sum_const, Nat.card_Icc, nsmul_eq_mul, mul_one]
      have hSub : ep.outputCount α β X + 1 - 1 = ep.outputCount α β X := by omega
      rw [hSub]
    calc
      (∑ X : Fin N → F, (ep.outputCount α β X : ℝ))
          = ∑ X : Fin N → F, ∑ k ∈ Finset.Icc 1 N,
              (if k ≤ ep.outputCount α β X then (1 : ℝ) else 0) :=
            Finset.sum_congr rfl (fun X _ ↦ hPerX X)
      _ = ∑ k ∈ Finset.Icc 1 N, ∑ X : Fin N → F,
            (if k ≤ ep.outputCount α β X then (1 : ℝ) else 0) := Finset.sum_comm
      _ = ∑ k ∈ Finset.Icc 1 N, (tailCard k : ℝ) := by
            refine Finset.sum_congr rfl fun k _ ↦ ?_
            dsimp [tailCard]
            rw [← Finset.sum_filter, Finset.sum_const, nsmul_eq_mul, mul_one]
  let tailProb : ℕ → ℝ := fun k ↦ (tailCard k : ℝ) / ((q : ℝ) ^ N)
  have hExpEq :
      ((∑ X : Fin N → F, (ep.outputCount α β X : ℝ)) / ((q : ℝ) ^ N)) =
        ∑ k ∈ Finset.Icc 1 N, tailProb k := by
    rw [hLayerCake, Finset.sum_div]
  have hTailLe1 : ∀ k : ℕ, tailProb k ≤ 1 := by
    intro k
    dsimp [tailProb, tailCard]
    rw [div_le_one hqNPos]
    have h1 : (Finset.univ.filter (fun X : Fin N → F ↦ k ≤ ep.outputCount α β X)).card ≤
        Fintype.card (Fin N → F) := Finset.card_le_univ _
    rw [Fintype.card_fun, Fintype.card_fin] at h1
    exact_mod_cast h1
  have hTailFormula : ∀ k : ℕ, k ≤ N - m → tailProb k ≤ ((2 : ℝ) ^ M) / ((q : ℝ) ^ k) := by
    intro k hk
    have hBoundNat := (cauchy_single_epoch_tail_bound α β hα hβ hDisj ep hMem hDepth hk).2
    have hBoundReal : (tailCard k : ℝ) ≤ (2 : ℝ) ^ M * (q : ℝ) ^ (N - k) := by
      exact_mod_cast hBoundNat
    dsimp [tailProb]
    have hkLeN : k ≤ N := by omega
    have hPowSplit : (q : ℝ) ^ N = (q : ℝ) ^ (N - k) * (q : ℝ) ^ k := by
      rw [← pow_add, Nat.sub_add_cancel hkLeN]
    calc
      (tailCard k : ℝ) / ((q : ℝ) ^ N)
          ≤ ((2 : ℝ) ^ M * (q : ℝ) ^ (N - k)) / ((q : ℝ) ^ N) :=
            div_le_div_of_nonneg_right hBoundReal (le_of_lt hqNPos)
      _ = ((2 : ℝ) ^ M * (q : ℝ) ^ (N - k)) / ((q : ℝ) ^ (N - k) * (q : ℝ) ^ k) := by
            rw [hPowSplit]
      _ = ((2 : ℝ) ^ M) / ((q : ℝ) ^ k) :=
            by field_simp
  have hSplit12 :
      Finset.Icc 1 (N - m) =
        Finset.Icc 1 (k₀ + 1) ∪ Finset.Icc (k₀ + 2) (N - m) := by
    ext k
    simp only [Finset.mem_Icc, Finset.mem_union]
    omega
  have hDisj12 : Disjoint (Finset.Icc 1 (k₀ + 1)) (Finset.Icc (k₀ + 2) (N - m)) := by
    rw [Finset.disjoint_left]
    intro k hk1 hk2
    simp only [Finset.mem_Icc] at hk1 hk2
    omega
  have hSplitAll :
      Finset.Icc 1 N = Finset.Icc 1 (N - m) ∪ Finset.Icc (N - m + 1) N := by
    ext k
    simp only [Finset.mem_Icc, Finset.mem_union]
    omega
  have hDisjAll : Disjoint (Finset.Icc 1 (N - m)) (Finset.Icc (N - m + 1) N) := by
    rw [Finset.disjoint_left]
    intro k hk1 hk2
    simp only [Finset.mem_Icc] at hk1 hk2
    omega
  have hSum1 : (∑ k ∈ Finset.Icc 1 (k₀ + 1), tailProb k) < (k₀ : ℝ) + 1 := by
    have hSplitK0 : Finset.Icc 1 (k₀ + 1) = insert (k₀ + 1) (Finset.Icc 1 k₀) := by
      ext k
      simp only [Finset.mem_Icc, Finset.mem_insert]
      omega
    have hNotMem : (k₀ + 1) ∉ Finset.Icc 1 k₀ := by
      simp only [Finset.mem_Icc]
      omega
    rw [hSplitK0, Finset.sum_insert hNotMem]
    have hPrefix : (∑ k ∈ Finset.Icc 1 k₀, tailProb k) ≤ (k₀ : ℝ) := by
      calc
        (∑ k ∈ Finset.Icc 1 k₀, tailProb k)
            ≤ ∑ _k ∈ Finset.Icc 1 k₀, (1 : ℝ) :=
              Finset.sum_le_sum (fun k _ ↦ hTailLe1 k)
        _ = (k₀ : ℝ) := by
              rw [Finset.sum_const, Nat.card_Icc, nsmul_eq_mul, mul_one]
              have : k₀ + 1 - 1 = k₀ := by omega
              rw [this]
    have hLastLt : tailProb (k₀ + 1) < 1 := by
      have hLe := hTailFormula (k₀ + 1) (by omega)
      have hStrict : ((2 : ℝ) ^ M) / ((q : ℝ) ^ (k₀ + 1)) < 1 := by
        rw [div_lt_one (pow_pos hqPos (k₀ + 1))]
        exact_mod_cast hM_lt
      exact lt_of_le_of_lt hLe hStrict
    linarith
  have hSum2 : (∑ k ∈ Finset.Icc (k₀ + 2) (N - m), tailProb k) ≤ 1 / ((q : ℝ) - 1) := by
    let L := N - m - (k₀ + 1)
    have hReindex :
        (∑ k ∈ Finset.Icc (k₀ + 2) (N - m), tailProb k) ≤
          ∑ j ∈ Finset.Icc 1 L, ((1 : ℝ) / (q : ℝ)) ^ j := by
      have hImgEq :
          Finset.Icc (k₀ + 2) (N - m) = (Finset.Icc 1 L).image (fun j ↦ k₀ + 1 + j) := by
        ext k
        simp only [Finset.mem_Icc, Finset.mem_image]
        constructor
        · intro hk
          refine ⟨k - (k₀ + 1), ⟨by omega, by omega⟩, by omega⟩
        · rintro ⟨j, hj, rfl⟩
          omega
      rw [hImgEq, Finset.sum_image (fun _ _ _ _ h ↦ by omega)]
      refine Finset.sum_le_sum fun j hj ↦ ?_
      have hjIcc := Finset.mem_Icc.mp hj
      have h1 := hTailFormula (k₀ + 1 + j) (by omega)
      have hRatioLe : ((2 : ℝ) ^ M) / ((q : ℝ) ^ (k₀ + 1)) ≤ 1 := by
        rw [div_le_one (pow_pos hqPos (k₀ + 1))]
        exact le_of_lt (by exact_mod_cast hM_lt)
      calc
        tailProb (k₀ + 1 + j)
            ≤ ((2 : ℝ) ^ M) / ((q : ℝ) ^ (k₀ + 1 + j)) := h1
        _ = (((2 : ℝ) ^ M) / ((q : ℝ) ^ (k₀ + 1))) * (((1 : ℝ) / (q : ℝ)) ^ j) := by
              rw [pow_add, one_div, inv_pow, div_mul_eq_div_div, div_eq_mul_inv]
        _ ≤ 1 * (((1 : ℝ) / (q : ℝ)) ^ j) :=
              mul_le_mul_of_nonneg_right hRatioLe (by positivity)
        _ = ((1 : ℝ) / (q : ℝ)) ^ j := one_mul _
    exact le_trans hReindex (sum_inv_pow_Icc_le (by omega : 2 ≤ q) L)
  have hSum3 : (∑ k ∈ Finset.Icc (N - m + 1) N, tailProb k) ≤ (m : ℝ) / (q : ℝ) := by
    have hEach3 : ∀ k ∈ Finset.Icc (N - m + 1) N, tailProb k ≤ 1 / (q : ℝ) := by
      intro k hk
      have hkGe : N - m ≤ k := by
        have := Finset.mem_Icc.mp hk
        omega
      have hMono : tailProb k ≤ tailProb (N - m) := by
        dsimp [tailProb, tailCard]
        apply div_le_div_of_nonneg_right _ (le_of_lt hqNPos)
        exact_mod_cast Finset.card_le_card (fun X hX ↦ by
          simp only [Finset.mem_filter, Finset.mem_univ, true_and] at hX ⊢
          omega)
      have hNm := hTailFormula (N - m) (le_refl _)
      have hPowGe : (q : ℝ) ^ (k₀ + 1) * (q : ℝ) ≤ (q : ℝ) ^ (N - m) := by
        rw [← pow_succ]
        exact_mod_cast Nat.pow_le_pow_right (by omega : 1 ≤ q) hk0_lt_Nm
      have h2MLe : (2 : ℝ) ^ M ≤ (q : ℝ) ^ (k₀ + 1) :=
        le_of_lt (by exact_mod_cast hM_lt)
      have hFracLe : ((2 : ℝ) ^ M) / ((q : ℝ) ^ (N - m)) ≤ 1 / (q : ℝ) := by
        rw [div_le_div_iff₀ (pow_pos hqPos (N - m)) hqPos, one_mul]
        exact le_trans (mul_le_mul_of_nonneg_right h2MLe (le_of_lt hqPos)) hPowGe
      exact le_trans hMono (le_trans hNm hFracLe)
    calc
      (∑ k ∈ Finset.Icc (N - m + 1) N, tailProb k)
          ≤ ∑ _k ∈ Finset.Icc (N - m + 1) N, (1 / (q : ℝ)) :=
            Finset.sum_le_sum hEach3
      _ = (m : ℝ) * (1 / (q : ℝ)) := by
            rw [Finset.sum_const, Nat.card_Icc, nsmul_eq_mul]
            have hCardM : N + 1 - (N - m + 1) = m := by omega
            rw [hCardM]
      _ = (m : ℝ) / (q : ℝ) := mul_one_div (m : ℝ) (q : ℝ)
  have hSevenTwelfths := cauchy_tail_fraction_le_seven_twelfths hN hm hq
  rw [hExpEq, hSplitAll, Finset.sum_union hDisjAll, hSplit12, Finset.sum_union hDisj12]
  linarith [hSevenTwelfths.1, hSevenTwelfths.2]

/-- **Theorem 2H(3) (Eq. 4.1v) Unconditional Space–Observation–Computation Product Lower Bound**:
across `E = P_obs / (N / 2) + 1` epochs of `≤ N / 2` probes each entering from `K_mem ≤ 2^M`
resident states (`2^M < q^(k₀ + 1)`, `k₀ + 1 ≤ N - N / 2 - 1`, `q ≥ 2 * N`, `N ≥ 2`), if the
machine validly covers all `N` output coordinates of `cauchyMatrix α β *ᵥ X` on every input `X`,
then `N < (k₀ + 2) * (P_obs / (N / 2) + 1)`, hence
`T_comp ≥ P_obs ≥ (N / 2) * ((N + k₀ + 1) / (k₀ + 2) - 1)`! -/
theorem cauchy_space_observation_time_lower_bound_4_1v
    {F : Type*} [Field F] [Fintype F] [DecidableEq F]
    {N K_mem M k₀ P_obs T_comp : ℕ}
    (α β : Fin N → F)
    (hα : Function.Injective α) (hβ : Function.Injective β)
    (hDisj : ∀ u j, α u ≠ β j)
    (epochs : Fin (P_obs / (N / 2) + 1) → CauchyProbeEpoch F N K_mem)
    (hMem : K_mem ≤ 2 ^ M)
    (hDepth : ∀ (r : Fin (P_obs / (N / 2) + 1)) (z : Fin K_mem),
      ((epochs r).tree z).depth ≤ N / 2)
    (hCoverAll : ∀ X : Fin N → F,
      N ≤ ∑ r : Fin (P_obs / (N / 2) + 1), (epochs r).outputCount α β X)
    (hTimeGeProbes : P_obs ≤ T_comp)
    (hN : 2 ≤ N)
    (hq : 2 * N ≤ Fintype.card F)
    (hM_lt : 2 ^ M < (Fintype.card F) ^ (k₀ + 1))
    (hk₀ : k₀ + 1 ≤ N - N / 2 - 1) :
    N < (k₀ + 2) * (P_obs / (N / 2) + 1) ∧
      (N / 2) * ((N + k₀ + 1) / (k₀ + 2) - 1) ≤ P_obs ∧
      (N / 2) * ((N + k₀ + 1) / (k₀ + 2) - 1) ≤ T_comp := by
  let E := P_obs / (N / 2) + 1
  let q := Fintype.card F
  have hqPos : (0 : ℝ) < (q : ℝ) := by
    have : 4 ≤ q := by dsimp [q]; omega
    exact_mod_cast (by omega : 0 < q)
  have hqNPos : (0 : ℝ) < (q : ℝ) ^ N := pow_pos hqPos N
  have hPerEpoch : ∀ r : Fin E,
      ((∑ X : Fin N → F, ((epochs r).outputCount α β X : ℝ)) / ((q : ℝ) ^ N)) <
        (k₀ : ℝ) + 2 :=
    fun r ↦ cauchy_single_epoch_expectation_lt α β hα hβ hDisj (epochs r) hMem
      (hDepth r) hN rfl hq hM_lt hk₀
  have hCardUniv : ((Finset.univ : Finset (Fin N → F)).card : ℝ) = (q : ℝ) ^ N := by
    rw [Finset.card_univ, Fintype.card_fun, Fintype.card_fin]
    norm_cast
  have hAvgGeN :
      (N : ℝ) ≤ ∑ r : Fin E,
        ((∑ X : Fin N → F, ((epochs r).outputCount α β X : ℝ)) / ((q : ℝ) ^ N)) := by
    rw [← Finset.sum_div, ← Finset.sum_comm]
    rw [le_div_iff₀ hqNPos, ← hCardUniv]
    calc
      (N : ℝ) * ((Finset.univ : Finset (Fin N → F)).card : ℝ)
          = ∑ _X : Fin N → F, (N : ℝ) := by
              rw [Finset.sum_const, nsmul_eq_mul, mul_comm]
      _ ≤ ∑ X : Fin N → F, ∑ r : Fin E, ((epochs r).outputCount α β X : ℝ) :=
            Finset.sum_le_sum (fun X _ ↦ by exact_mod_cast hCoverAll X)
  have hSumLt :
      (∑ r : Fin E,
        ((∑ X : Fin N → F, ((epochs r).outputCount α β X : ℝ)) / ((q : ℝ) ^ N))) <
        (E : ℝ) * ((k₀ : ℝ) + 2) := by
    have hEpos : (Finset.univ : Finset (Fin E)).Nonempty := by
      exact ⟨⟨0, Nat.zero_lt_succ _⟩, Finset.mem_univ _⟩
    calc
      (∑ r : Fin E,
        ((∑ X : Fin N → F, ((epochs r).outputCount α β X : ℝ)) / ((q : ℝ) ^ N)))
          < ∑ _r : Fin E, ((k₀ : ℝ) + 2) :=
            Finset.sum_lt_sum_of_nonempty hEpos (fun r _ ↦ hPerEpoch r)
      _ = (E : ℝ) * ((k₀ : ℝ) + 2) := by simp only [Finset.sum_const, Finset.card_univ, Fintype.card_fin, nsmul_eq_mul]
  have hRealProd : (N : ℝ) < ((k₀ : ℝ) + 2) * (E : ℝ) := by
    linarith
  have hProd : N < (k₀ + 2) * (P_obs / (N / 2) + 1) := by
    have hCast : (N : ℝ) < (((k₀ + 2) * E : ℕ) : ℝ) := by
      push_cast
      exact hRealProd
    exact Nat.cast_lt.mp hCast
  have hProbesLower : (N / 2) * ((N + k₀ + 1) / (k₀ + 2) - 1) ≤ P_obs := by
    let c := (N + k₀ + 1) / (k₀ + 2)
    have hc_le : c - 1 ≤ P_obs / (N / 2) := by
      have hd : (N + k₀ + 1) / (k₀ + 2) < P_obs / (N / 2) + 2 := by
        apply (Nat.div_lt_iff_lt_mul (by omega : 0 < k₀ + 2)).mpr
        nlinarith [hProd]
      exact Nat.sub_le_iff_le_add.mpr (Nat.le_of_lt_succ hd)
    calc
      (N / 2) * (c - 1)
          ≤ (N / 2) * (P_obs / (N / 2)) := Nat.mul_le_mul_left _ hc_le
      _ ≤ P_obs := Nat.mul_div_le P_obs (N / 2)
  exact ⟨hProd, hProbesLower, le_trans hProbesLower hTimeGeProbes⟩

/-! ### Three Matching Constructive Regimes for Cauchy Aggregation (Theorem 2H(3)) -/

/-- Regime (i): `k`-register multi-pass streaming evaluation in `⌈N / k⌉ = (N + k - 1) / k` passes,
computing pass `p = u / k` and register `r = u % k` by streaming all `N` records of `X`. -/
def streamingCauchyPassCount (N k : ℕ) : ℕ :=
  (N + k - 1) / k

def streamingCauchyPassEval {F : Type*} [Field F] {N : ℕ}
    (α β : Fin N → F) (k p : ℕ) (X : Fin N → F) (reg : Fin k) : F :=
  if h : p * k + reg.val < N then
    ∑ j : Fin N, (α ⟨p * k + reg.val, h⟩ - β j)⁻¹ * X j
  else
    0

/-- Regime (i) exact algebraic correctness and probe count `N * ((N + k - 1) / k)`. -/
theorem regime1_streaming_cauchy_correct {F : Type*} [Field F] {N k : ℕ}
    (hk : 1 ≤ k) (α β : Fin N → F) (X : Fin N → F) :
    (∀ u : Fin N,
      u.val / k < streamingCauchyPassCount N k ∧
      streamingCauchyPassEval α β k (u.val / k) X ⟨u.val % k, Nat.mod_lt u.val (by omega)⟩ =
        (cauchyMatrix α β *ᵥ X) u) ∧
    N * streamingCauchyPassCount N k = N * ((N + k - 1) / k) := by
  refine ⟨?_, rfl⟩
  intro u
  have hPassLt : u.val / k < streamingCauchyPassCount N k :=
    bucketIndex_lt_bucketCount hk u
  refine ⟨hPassLt, ?_⟩
  unfold streamingCauchyPassEval
  have hIdx : (u.val / k) * k + u.val % k = u.val := by
    rw [Nat.mul_comm, Nat.div_add_mod]
  have hLt : (u.val / k) * k + u.val % k < N := by
    rw [hIdx]; exact u.isLt
  simp only [hLt, ↓reduceDIte]
  have hFin : (⟨(u.val / k) * k + u.val % k, hLt⟩ : Fin N) = u := Fin.ext hIdx
  rw [hFin]
  rfl

/-- Regime (ii): single-pass polynomial representation (`P_obs = N` probes) with master product
polynomial `Q(x) = ∏ ℓ, (x - β_ℓ)` and numerator `F(x) = ∑ j, X_j ∏_{ℓ ≠ j} (x - β_ℓ)`. -/
noncomputable def cauchyMasterPoly {F : Type*} [Field F] {N : ℕ}
    (β : Fin N → F) : Polynomial F :=
  ∏ ℓ : Fin N, (Polynomial.X - Polynomial.C (β ℓ))

noncomputable def cauchyInterpNumerator {F : Type*} [Field F] {N : ℕ}
    (β : Fin N → F) (X : Fin N → F) : Polynomial F :=
  ∑ j : Fin N,
    Polynomial.C (X j) * ∏ ℓ ∈ Finset.univ.erase j, (Polynomial.X - Polynomial.C (β ℓ))

/-- Regime (ii) exact polynomial ratio identity
`F.eval (α u) / Q.eval (α u) = (cauchyMatrix α β *ᵥ X) u` (underpinned by `O(N log² N)` subproduct
multipoint evaluation & interpolation). -/
theorem regime2_polynomial_cauchy_eval_correct {F : Type*} [Field F] {N : ℕ}
    (α β : Fin N → F) (hDisj : ∀ u j, α u ≠ β j) (X : Fin N → F) (u : Fin N) :
    (cauchyMasterPoly β).eval (α u) ≠ 0 ∧
      (cauchyInterpNumerator β X).eval (α u) / (cauchyMasterPoly β).eval (α u) =
        (cauchyMatrix α β *ᵥ X) u := by
  have hEvalQ :
      (cauchyMasterPoly β).eval (α u) = ∏ ℓ : Fin N, (α u - β ℓ) := by
    unfold cauchyMasterPoly
    change Polynomial.evalRingHom (α u) (∏ ℓ : Fin N, (Polynomial.X - Polynomial.C (β ℓ))) = _
    rw [map_prod]
    refine Finset.prod_congr rfl fun ℓ _ ↦ ?_
    change (Polynomial.X - Polynomial.C (β ℓ)).eval (α u) = _
    simp
  have hQne : (cauchyMasterPoly β).eval (α u) ≠ 0 := by
    rw [hEvalQ, Finset.prod_ne_zero_iff]
    exact fun ℓ _ ↦ sub_ne_zero.mpr (hDisj u ℓ)
  refine ⟨hQne, ?_⟩
  have hEvalF :
      (cauchyInterpNumerator β X).eval (α u) =
        (cauchyMasterPoly β).eval (α u) * (cauchyMatrix α β *ᵥ X) u := by
    rw [hEvalQ]
    unfold cauchyInterpNumerator
    change Polynomial.evalRingHom (α u) _ = _
    rw [map_sum]
    change _ = (∏ ℓ : Fin N, (α u - β ℓ)) * ∑ j : Fin N, (α u - β j)⁻¹ * X j
    rw [Finset.mul_sum]
    refine Finset.sum_congr rfl fun j _ ↦ ?_
    rw [map_mul, map_prod]
    have hC : Polynomial.evalRingHom (α u) (Polynomial.C (X j)) = X j := by
      change (Polynomial.C (X j)).eval (α u) = X j
      simp
    have hEraseProd :
        (∏ ℓ ∈ Finset.univ.erase j,
          Polynomial.evalRingHom (α u) (Polynomial.X - Polynomial.C (β ℓ))) =
          ∏ ℓ ∈ Finset.univ.erase j, (α u - β ℓ) := by
      refine Finset.prod_congr rfl fun ℓ _ ↦ ?_
      change (Polynomial.X - Polynomial.C (β ℓ)).eval (α u) = _
      simp
    rw [hC, hEraseProd]
    have hFactor :
        (∏ ℓ : Fin N, (α u - β ℓ)) =
          (α u - β j) * ∏ ℓ ∈ Finset.univ.erase j, (α u - β ℓ) :=
      (Finset.mul_prod_erase Finset.univ (fun ℓ ↦ α u - β ℓ) (Finset.mem_univ j)).symm
    have hSubNe : α u - β j ≠ 0 := sub_ne_zero.mpr (hDisj u j)
    rw [hFactor]
    field_simp [hSubNe]
  rw [hEvalF, mul_div_cancel_left₀ _ hQne]

/-- Regime (iii): persistent precomputed summary `Z₀ = cauchyMatrix α β *ᵥ X` answering single-claim
queries in `0` external archive probes and `O(1)` lookup, with `O(N)` single-source delta update
`Z₀ + Δ • col_j(M_Cauchy) = M_Cauchy *ᵥ (update X j (X j + Δ))`. -/
def persistentCauchyDeltaUpdate {F : Type*} [Field F] {N : ℕ}
    (α β : Fin N → F) (Z₀ : Fin N → F) (j : Fin N) (Δ : F) : Fin N → F :=
  fun u ↦ Z₀ u + Δ * cauchyMatrix α β u j

theorem regime3_persistent_cauchy_delta_correct {F : Type*} [Field F] [DecidableEq F] {N : ℕ}
    (α β : Fin N → F) (X : Fin N → F) (j : Fin N) (Δ : F) :
    (∀ u : Fin N, (cauchyMatrix α β *ᵥ X) u = (cauchyMatrix α β *ᵥ X) u) ∧
      (cauchyMatrix α β *ᵥ X) + Δ • (fun u ↦ cauchyMatrix α β u j) =
        cauchyMatrix α β *ᵥ Function.update X j (X j + Δ) ∧
      persistentCauchyDeltaUpdate α β (cauchyMatrix α β *ᵥ X) j Δ =
        cauchyMatrix α β *ᵥ Function.update X j (X j + Δ) := by
  have hVec :
      (cauchyMatrix α β *ᵥ X) + Δ • (fun u ↦ cauchyMatrix α β u j) =
        cauchyMatrix α β *ᵥ Function.update X j (X j + Δ) := by
    ext u
    simp only [Pi.add_apply, Pi.smul_apply, smul_eq_mul, Matrix.mulVec, dotProduct]
    rw [← Finset.add_sum_erase Finset.univ _ (Finset.mem_univ j),
      ← Finset.add_sum_erase Finset.univ
        (fun k ↦ cauchyMatrix α β u k * Function.update X j (X j + Δ) k)
        (Finset.mem_univ j)]
    have hSameErase :
        (∑ k ∈ Finset.univ.erase j,
          cauchyMatrix α β u k * Function.update X j (X j + Δ) k) =
          ∑ k ∈ Finset.univ.erase j, cauchyMatrix α β u k * X k := by
      refine Finset.sum_congr rfl fun k hk ↦ ?_
      have hne : k ≠ j := Finset.ne_of_mem_erase hk
      rw [Function.update_of_ne hne]
    rw [hSameErase, Function.update_self]
    ring
  refine ⟨fun _ ↦ rfl, hVec, ?_⟩
  ext u
  exact congrFun hVec u


/-! ## Section 4: Theorem 2H(4), Theorem 5C(4) & C69(b) — Complement Dual & Cutset Checkpoints -/

/-- Finite-domain minimum `inf_{x ∈ univ} f(x)` over a nonempty `Fintype`. -/
noncomputable def univInf {α : Type*} [Fintype α] [Nonempty α] (f : α → ℝ) : ℝ :=
  Finset.univ.inf' Finset.univ_nonempty f

lemma univInf_le {α : Type*} [Fintype α] [Nonempty α] (f : α → ℝ) (x : α) :
    univInf f ≤ f x :=
  Finset.inf'_le f (Finset.mem_univ x)

lemma le_univInf {α : Type*} [Fintype α] [Nonempty α] {c : ℝ} (f : α → ℝ)
    (h : ∀ x : α, c ≤ f x) :
    c ≤ univInf f :=
  Finset.le_inf' Finset.univ_nonempty f (fun x _ ↦ h x)

lemma exists_eq_univInf {α : Type*} [Fintype α] [Nonempty α] (f : α → ℝ) :
    ∃ x : α, univInf f = f x := by
  rcases Finset.exists_mem_eq_inf' Finset.univ_nonempty f with ⟨x, _, hx⟩
  exact ⟨x, hx⟩

lemma univInf_min_distrib {α : Type*} [Fintype α] [Nonempty α] (f g : α → ℝ) :
    univInf (fun x ↦ min (f x) (g x)) = min (univInf f) (univInf g) := by
  apply le_antisymm
  · refine le_min ?_ ?_
    · rcases exists_eq_univInf f with ⟨x₀, hx₀⟩
      have h1 := univInf_le (fun x ↦ min (f x) (g x)) x₀
      have h2 : min (f x₀) (g x₀) ≤ f x₀ := min_le_left _ _
      linarith
    · rcases exists_eq_univInf g with ⟨x₀, hx₀⟩
      have h1 := univInf_le (fun x ↦ min (f x) (g x)) x₀
      have h2 : min (f x₀) (g x₀) ≤ g x₀ := min_le_right _ _
      linarith
  · refine le_univInf _ fun x ↦ ?_
    exact min_le_min (univInf_le f x) (univInf_le g x)

/-- **Exact Cutset-Conditioning Min-Sum Equivalence (Theorem 2H(4) / Eq. 4.1w)**:
`inf_{(x_cut, x_rem)} Cost(x_cut, x_rem) = inf_{x_cut} (inf_{x_rem} Cost(x_cut, x_rem))`. -/
theorem cutset_conditioning_min_sum_equiv
    {CutDom RemDom : Type*} [Fintype CutDom] [Nonempty CutDom]
    [Fintype RemDom] [Nonempty RemDom]
    (Cost : CutDom × RemDom → ℝ) :
    univInf Cost =
      univInf (fun x_cut : CutDom ↦ univInf (fun x_rem : RemDom ↦ Cost (x_cut, x_rem))) := by
  apply le_antisymm
  · rcases exists_eq_univInf
      (fun x_cut : CutDom ↦ univInf (fun x_rem : RemDom ↦ Cost (x_cut, x_rem))) with ⟨c₀, hc₀⟩
    rcases exists_eq_univInf (fun x_rem : RemDom ↦ Cost (c₀, x_rem)) with ⟨r₀, hr₀⟩
    calc
      univInf Cost ≤ Cost (c₀, r₀) := univInf_le Cost (c₀, r₀)
      _ = univInf (fun x_rem : RemDom ↦ Cost (c₀, x_rem)) := hr₀.symm
      _ = univInf (fun x_cut : CutDom ↦ univInf (fun x_rem : RemDom ↦ Cost (x_cut, x_rem))) :=
        hc₀.symm
  · refine le_univInf Cost fun p ↦ ?_
    calc
      univInf (fun x_cut : CutDom ↦ univInf (fun x_rem : RemDom ↦ Cost (x_cut, x_rem)))
          ≤ univInf (fun x_rem : RemDom ↦ Cost (p.1, x_rem)) := univInf_le _ p.1
      _ ≤ Cost (p.1, p.2) := univInf_le _ p.2

/-- Merge a cutset assignment `x_cut : S_cut → Val` and residual assignment `x_rem : S_cutᶜ → Val`
into a global variable assignment `Vars → Val`. -/
def mergeCutsetAssignment {Vars Val : Type*} [Fintype Vars] [DecidableEq Vars]
    (S_cut : Finset Vars) (x_cut : S_cut → Val) (x_rem : (S_cutᶜ : Finset Vars) → Val) :
    Vars → Val :=
  fun u ↦ if hu : u ∈ S_cut then x_cut ⟨u, hu⟩ else x_rem ⟨u, Finset.mem_compl.mpr hu⟩

/-- Variable-partition cutset conditioning min-sum equivalence over `(Vars → Val)`. -/
theorem variable_cutset_conditioning_min_sum_equiv
    {Vars Val : Type*} [Fintype Vars] [DecidableEq Vars] [Fintype Val] [Nonempty Val]
    (S_cut : Finset Vars) (Cost : (Vars → Val) → ℝ) :
    univInf Cost =
      univInf (fun x_cut : (S_cut → Val) ↦
        univInf (fun x_rem : ((S_cutᶜ : Finset Vars) → Val) ↦
          Cost (mergeCutsetAssignment S_cut x_cut x_rem))) := by
  apply le_antisymm
  · rcases exists_eq_univInf (fun x_cut : (S_cut → Val) ↦
      univInf (fun x_rem : ((S_cutᶜ : Finset Vars) → Val) ↦
        Cost (mergeCutsetAssignment S_cut x_cut x_rem))) with ⟨c₀, hc₀⟩
    rcases exists_eq_univInf (fun x_rem : ((S_cutᶜ : Finset Vars) → Val) ↦
      Cost (mergeCutsetAssignment S_cut c₀ x_rem)) with ⟨r₀, hr₀⟩
    calc
      univInf Cost ≤ Cost (mergeCutsetAssignment S_cut c₀ r₀) := univInf_le Cost _
      _ = univInf (fun x_cut : (S_cut → Val) ↦
            univInf (fun x_rem : ((S_cutᶜ : Finset Vars) → Val) ↦
              Cost (mergeCutsetAssignment S_cut x_cut x_rem))) := by
            rw [hc₀, hr₀]
  · refine le_univInf Cost fun x ↦ ?_
    let x_cut : S_cut → Val := fun u ↦ x u.val
    let x_rem : (S_cutᶜ : Finset Vars) → Val := fun u ↦ x u.val
    have hMerge : mergeCutsetAssignment S_cut x_cut x_rem = x := by
      ext u
      unfold mergeCutsetAssignment
      split_ifs <;> rfl
    calc
      univInf (fun c : (S_cut → Val) ↦
          univInf (fun r : ((S_cutᶜ : Finset Vars) → Val) ↦
            Cost (mergeCutsetAssignment S_cut c r)))
          ≤ univInf (fun r : ((S_cutᶜ : Finset Vars) → Val) ↦
              Cost (mergeCutsetAssignment S_cut x_cut r)) := univInf_le _ x_cut
      _ ≤ Cost (mergeCutsetAssignment S_cut x_cut x_rem) := univInf_le _ x_rem
      _ = Cost x := by rw [hMerge]

/-- Global min-sum objective on an `(N_T + 1)`-bag chain/tree decomposition over finite bag-state
domain `BagDom` (e.g. `Fin (W + 1) → Fin D_st` of size `D_st^(W + 1)`), with local bag potentials
`φ` and separator compatibility potentials `ψ`. -/
def chainGlobalCost {BagDom : Type*} {N_T : ℕ}
    (φ : Fin (N_T + 1) → BagDom → ℝ)
    (ψ : Fin N_T → BagDom → BagDom → ℝ)
    (x : Fin (N_T + 1) → BagDom) : ℝ :=
  (∑ v : Fin (N_T + 1), φ v (x v)) + (∑ e : Fin N_T, ψ e (x e.castSucc) (x e.succ))

/-- Recursive bottom-up prefix DP table `PrefixExcl_k(a)`: minimum cost of all bags `< k` and
separator edges `< k` conditioned on bag `k` taking state `a`. -/
noncomputable def chainPrefixExclAux {BagDom : Type*} [Fintype BagDom] [Nonempty BagDom]
    {N_T : ℕ}
    (φ : Fin (N_T + 1) → BagDom → ℝ)
    (ψ : Fin N_T → BagDom → BagDom → ℝ) :
    (k : ℕ) → (k ≤ N_T) → BagDom → ℝ
  | 0, _, _ => 0
  | k + 1, hk, a =>
    univInf (fun b : BagDom ↦
      chainPrefixExclAux φ ψ k (by omega) b +
        φ ⟨k, by omega⟩ b +
        ψ ⟨k, by omega⟩ b a)

/-- Bottom-up prefix table `PrefixExcl_v(a)` at bag `v`, and full subtree DP table
`F_v(a) = φ_v(a) + PrefixExcl_v(a)`. -/
noncomputable def chainPrefixExcl {BagDom : Type*} [Fintype BagDom] [Nonempty BagDom]
    {N_T : ℕ}
    (φ : Fin (N_T + 1) → BagDom → ℝ)
    (ψ : Fin N_T → BagDom → BagDom → ℝ)
    (v : Fin (N_T + 1)) : BagDom → ℝ :=
  chainPrefixExclAux φ ψ v.val (Nat.le_of_lt_succ v.isLt)

noncomputable def chainBottomUpDP {BagDom : Type*} [Fintype BagDom] [Nonempty BagDom]
    {N_T : ℕ}
    (φ : Fin (N_T + 1) → BagDom → ℝ)
    (ψ : Fin N_T → BagDom → BagDom → ℝ)
    (v : Fin (N_T + 1)) (a : BagDom) : ℝ :=
  φ v a + chainPrefixExcl φ ψ v a

/-- Recursive top-down suffix DP table `SuffixExcl` indexed by remaining distance `rem = N_T - v`:
minimum cost of all bags `> v` and separator edges `≥ v` conditioned on bag `v` taking state `a`. -/
noncomputable def chainSuffixExclAux {BagDom : Type*} [Fintype BagDom] [Nonempty BagDom]
    {N_T : ℕ}
    (φ : Fin (N_T + 1) → BagDom → ℝ)
    (ψ : Fin N_T → BagDom → BagDom → ℝ) :
    (rem : ℕ) → (rem ≤ N_T) → BagDom → ℝ
  | 0, _, _ => 0
  | rem + 1, hrem, a =>
    let idx := N_T - (rem + 1)
    univInf (fun b : BagDom ↦
      ψ ⟨idx, by omega⟩ a b +
        φ ⟨idx + 1, by omega⟩ b +
        chainSuffixExclAux φ ψ rem (by omega) b)

/-- Top-down suffix table `SuffixExcl_v(a)` at bag `v`. -/
noncomputable def chainSuffixExcl {BagDom : Type*} [Fintype BagDom] [Nonempty BagDom]
    {N_T : ℕ}
    (φ : Fin (N_T + 1) → BagDom → ℝ)
    (ψ : Fin N_T → BagDom → BagDom → ℝ)
    (v : Fin (N_T + 1)) : BagDom → ℝ :=
  chainSuffixExclAux φ ψ (N_T - v.val) (Nat.sub_le N_T v.val)

/-- Rerooted top-down complement context dual table `Out_v(a) = PrefixExcl_v(a) + SuffixExcl_v(a)`
at bag `v` (Theorem 5C(4) / Theorem 2H(4)). -/
noncomputable def chainOutDual {BagDom : Type*} [Fintype BagDom] [Nonempty BagDom]
    {N_T : ℕ}
    (φ : Fin (N_T + 1) → BagDom → ℝ)
    (ψ : Fin N_T → BagDom → BagDom → ℝ)
    (v : Fin (N_T + 1)) (a : BagDom) : ℝ :=
  chainPrefixExcl φ ψ v a + chainSuffixExcl φ ψ v a

/-- Exact prefix objective on bags `0..k-1` with boundary state `a` at bag `k`. -/
def prefixPartialCost {BagDom : Type*} {N_T : ℕ}
    (φ : Fin (N_T + 1) → BagDom → ℝ)
    (ψ : Fin N_T → BagDom → BagDom → ℝ)
    (k : ℕ) (hk : k ≤ N_T) (xPref : Fin k → BagDom) (a : BagDom) : ℝ :=
  (∑ i : Fin k, φ ⟨i.val, by omega⟩ (xPref i)) +
    (∑ i : Fin k,
      ψ ⟨i.val, by omega⟩ (xPref i)
        (if hlt : i.val + 1 < k then xPref ⟨i.val + 1, hlt⟩ else a))

/-- Exact suffix objective on bags `N_T - rem + 1 .. N_T` with boundary state `a` at
bag `N_T - rem`. -/
def suffixPartialCost {BagDom : Type*} {N_T : ℕ}
    (φ : Fin (N_T + 1) → BagDom → ℝ)
    (ψ : Fin N_T → BagDom → BagDom → ℝ)
    (rem : ℕ) (hrem : rem ≤ N_T) (a : BagDom) (xSuff : Fin rem → BagDom) : ℝ :=
  (∑ j : Fin rem, φ ⟨N_T - rem + 1 + j.val, by omega⟩ (xSuff j)) +
    (∑ j : Fin rem,
      ψ ⟨N_T - rem + j.val, by omega⟩
        (if j.val = 0 then a else xSuff ⟨j.val - 1, by omega⟩)
        (xSuff j))

lemma chainPrefixExclAux_eq_inf_prefixPartialCost
    {BagDom : Type*} [Fintype BagDom] [Nonempty BagDom] {N_T : ℕ}
    (φ : Fin (N_T + 1) → BagDom → ℝ)
    (ψ : Fin N_T → BagDom → BagDom → ℝ) :
    ∀ (k : ℕ) (hk : k ≤ N_T) (a : BagDom),
      chainPrefixExclAux φ ψ k hk a =
        univInf (fun xPref : Fin k → BagDom ↦ prefixPartialCost φ ψ k hk xPref a)
  | 0, _, a => by
    apply le_antisymm
    · refine le_univInf _ fun xPref ↦ ?_
      simp [chainPrefixExclAux, prefixPartialCost]
    · have h0 := univInf_le
        (fun xPref : Fin 0 → BagDom ↦ prefixPartialCost φ ψ 0 (Nat.zero_le _) xPref a) Fin.elim0
      simpa [chainPrefixExclAux, prefixPartialCost] using h0
  | k + 1, hk, a => by
    have hk' : k ≤ N_T := by omega
    have hDecomp : ∀ (xPref : Fin (k + 1) → BagDom),
        prefixPartialCost φ ψ (k + 1) hk xPref a =
          prefixPartialCost φ ψ k hk' (fun i : Fin k ↦ xPref i.castSucc) (xPref (Fin.last k)) +
            φ ⟨k, by omega⟩ (xPref (Fin.last k)) +
            ψ ⟨k, by omega⟩ (xPref (Fin.last k)) a := by
      intro xPref
      unfold prefixPartialCost
      rw [Fin.sum_univ_castSucc, Fin.sum_univ_castSucc]
      have hEdgeCongr :
          (∑ i : Fin k,
            ψ ⟨i.castSucc.val, by omega⟩ (xPref i.castSucc)
              (if hlt : i.castSucc.val + 1 < k + 1 then
                xPref ⟨i.castSucc.val + 1, hlt⟩ else a)) =
            ∑ i : Fin k,
              ψ ⟨i.val, by omega⟩ (xPref i.castSucc)
                (if hlt : i.val + 1 < k then
                  xPref (⟨i.val + 1, hlt⟩ : Fin k).castSucc else xPref (Fin.last k)) := by
        refine Finset.sum_congr rfl fun i _ ↦ ?_
        have hlt1 : i.val + 1 < k + 1 := Nat.succ_lt_succ i.isLt
        simp only [Fin.val_castSucc, hlt1, ↓reduceDIte]
        by_cases hlt2 : i.val + 1 < k
        · simp [hlt2, Fin.castSucc_mk]
        · have hEqk : i.val + 1 = k := by omega
          simp only [hlt2, ↓reduceDIte]
          congr 2
          ext
          simp [Fin.last, hEqk]
      rw [hEdgeCongr]
      simp only [Fin.val_last, Fin.val_castSucc, Nat.lt_irrefl, ↓reduceDIte]
      ring
    apply le_antisymm
    · refine le_univInf _ fun xPref ↦ ?_
      rw [hDecomp xPref]
      unfold chainPrefixExclAux
      calc
        univInf (fun b : BagDom ↦
            chainPrefixExclAux φ ψ k hk' b + φ ⟨k, by omega⟩ b + ψ ⟨k, by omega⟩ b a)
            ≤ chainPrefixExclAux φ ψ k hk' (xPref (Fin.last k)) +
                φ ⟨k, by omega⟩ (xPref (Fin.last k)) +
                ψ ⟨k, by omega⟩ (xPref (Fin.last k)) a := univInf_le _ (xPref (Fin.last k))
        _ ≤ prefixPartialCost φ ψ k hk' (fun i : Fin k ↦ xPref i.castSucc) (xPref (Fin.last k)) +
              φ ⟨k, by omega⟩ (xPref (Fin.last k)) +
              ψ ⟨k, by omega⟩ (xPref (Fin.last k)) a := by
            rw [chainPrefixExclAux_eq_inf_prefixPartialCost φ ψ k hk' (xPref (Fin.last k))]
            linarith [univInf_le (fun y : Fin k → BagDom ↦
              prefixPartialCost φ ψ k hk' y (xPref (Fin.last k)))
              (fun i : Fin k ↦ xPref i.castSucc)]
    · unfold chainPrefixExclAux
      rcases exists_eq_univInf (fun b : BagDom ↦
        chainPrefixExclAux φ ψ k hk' b + φ ⟨k, by omega⟩ b + ψ ⟨k, by omega⟩ b a) with ⟨b₀, hb₀⟩
      rw [hb₀, chainPrefixExclAux_eq_inf_prefixPartialCost φ ψ k hk' b₀]
      rcases exists_eq_univInf (fun y : Fin k → BagDom ↦
        prefixPartialCost φ ψ k hk' y b₀) with ⟨y₀, hy₀⟩
      rw [hy₀]
      let xComb : Fin (k + 1) → BagDom := fun i ↦
        if hi : i.val < k then y₀ ⟨i.val, hi⟩ else b₀
      have hCombInit : (fun i : Fin k ↦ xComb i.castSucc) = y₀ := by
        ext i; simp [xComb, i.isLt]
      have hCombLast : xComb (Fin.last k) = b₀ := by
        simp [xComb, Fin.last]
      calc
        univInf (fun xPref : Fin (k + 1) → BagDom ↦ prefixPartialCost φ ψ (k + 1) hk xPref a)
            ≤ prefixPartialCost φ ψ (k + 1) hk xComb a := univInf_le _ xComb
        _ = prefixPartialCost φ ψ k hk' y₀ b₀ + φ ⟨k, by omega⟩ b₀ + ψ ⟨k, by omega⟩ b₀ a := by
            rw [hDecomp xComb, hCombInit, hCombLast]

lemma chainSuffixExclAux_eq_inf_suffixPartialCost
    {BagDom : Type*} [Fintype BagDom] [Nonempty BagDom] {N_T : ℕ}
    (φ : Fin (N_T + 1) → BagDom → ℝ)
    (ψ : Fin N_T → BagDom → BagDom → ℝ) :
    ∀ (rem : ℕ) (hrem : rem ≤ N_T) (a : BagDom),
      chainSuffixExclAux φ ψ rem hrem a =
        univInf (fun xSuff : Fin rem → BagDom ↦ suffixPartialCost φ ψ rem hrem a xSuff)
  | 0, _, a => by
    apply le_antisymm
    · refine le_univInf _ fun xSuff ↦ ?_
      simp [chainSuffixExclAux, suffixPartialCost]
    · have h0 := univInf_le
        (fun xSuff : Fin 0 → BagDom ↦ suffixPartialCost φ ψ 0 (Nat.zero_le _) a xSuff) Fin.elim0
      simpa [chainSuffixExclAux, suffixPartialCost] using h0
  | rem + 1, hrem, a => by
    have hrem' : rem ≤ N_T := by omega
    have hDecomp : ∀ (xSuff : Fin (rem + 1) → BagDom),
        suffixPartialCost φ ψ (rem + 1) hrem a xSuff =
          ψ ⟨N_T - (rem + 1), by omega⟩ a (xSuff 0) +
            φ ⟨N_T - (rem + 1) + 1, by omega⟩ (xSuff 0) +
            suffixPartialCost φ ψ rem hrem' (xSuff 0) (fun j : Fin rem ↦ xSuff j.succ) := by
      intro xSuff
      unfold suffixPartialCost
      rw [Fin.sum_univ_succ, Fin.sum_univ_succ]
      have hBagIdx : ∀ j : Fin rem,
          (⟨N_T - (rem + 1) + 1 + j.succ.val, by omega⟩ : Fin (N_T + 1)) =
            ⟨N_T - rem + 1 + j.val, by omega⟩ := by
        intro j; ext; dsimp; omega
      have hEdgeIdx : ∀ j : Fin rem,
          (⟨N_T - (rem + 1) + j.succ.val, by omega⟩ : Fin N_T) =
            ⟨N_T - rem + j.val, by omega⟩ := by
        intro j; ext; dsimp; omega
      have hBagCongr :
          (∑ j : Fin rem, φ ⟨N_T - (rem + 1) + 1 + j.succ.val, by omega⟩ (xSuff j.succ)) =
            ∑ j : Fin rem, φ ⟨N_T - rem + 1 + j.val, by omega⟩ (xSuff j.succ) :=
        Finset.sum_congr rfl (fun j _ ↦ by rw [hBagIdx j])
      have hEdgeCongr :
          (∑ j : Fin rem,
            ψ ⟨N_T - (rem + 1) + j.succ.val, by omega⟩
              (if j.succ.val = 0 then a else xSuff ⟨j.succ.val - 1, by omega⟩)
              (xSuff j.succ)) =
            ∑ j : Fin rem,
              ψ ⟨N_T - rem + j.val, by omega⟩
                (if j.val = 0 then xSuff 0 else xSuff (⟨j.val - 1, by omega⟩ : Fin rem).succ)
                (xSuff j.succ) := by
        refine Finset.sum_congr rfl fun j _ ↦ ?_
        rw [hEdgeIdx j]
        have hsne : j.succ.val ≠ 0 := Nat.succ_ne_zero j.val
        simp only [hsne, ↓reduceIte]
        by_cases hj0 : j.val = 0
        · simp only [hj0, ↓reduceIte]
          congr 2
          ext
          simp [hj0]
        · simp only [hj0, ↓reduceIte]
          congr 2
          ext
          dsimp
          omega
      rw [hBagCongr, hEdgeCongr]
      simp only [Fin.val_zero, add_zero, ↓reduceIte]
      ring
    apply le_antisymm
    · refine le_univInf _ fun xSuff ↦ ?_
      rw [hDecomp xSuff]
      unfold chainSuffixExclAux
      dsimp only
      calc
        univInf (fun b : BagDom ↦
            ψ ⟨N_T - (rem + 1), by omega⟩ a b +
              φ ⟨N_T - (rem + 1) + 1, by omega⟩ b +
              chainSuffixExclAux φ ψ rem hrem' b)
            ≤ ψ ⟨N_T - (rem + 1), by omega⟩ a (xSuff 0) +
                φ ⟨N_T - (rem + 1) + 1, by omega⟩ (xSuff 0) +
                chainSuffixExclAux φ ψ rem hrem' (xSuff 0) := univInf_le _ (xSuff 0)
        _ ≤ ψ ⟨N_T - (rem + 1), by omega⟩ a (xSuff 0) +
              φ ⟨N_T - (rem + 1) + 1, by omega⟩ (xSuff 0) +
              suffixPartialCost φ ψ rem hrem' (xSuff 0) (fun j : Fin rem ↦ xSuff j.succ) := by
            rw [chainSuffixExclAux_eq_inf_suffixPartialCost φ ψ rem hrem' (xSuff 0)]
            linarith [univInf_le (fun z : Fin rem → BagDom ↦
              suffixPartialCost φ ψ rem hrem' (xSuff 0) z)
              (fun j : Fin rem ↦ xSuff j.succ)]
    · unfold chainSuffixExclAux
      dsimp only
      rcases exists_eq_univInf (fun b : BagDom ↦
        ψ ⟨N_T - (rem + 1), by omega⟩ a b +
          φ ⟨N_T - (rem + 1) + 1, by omega⟩ b +
          chainSuffixExclAux φ ψ rem hrem' b) with ⟨b₀, hb₀⟩
      rw [hb₀, chainSuffixExclAux_eq_inf_suffixPartialCost φ ψ rem hrem' b₀]
      rcases exists_eq_univInf (fun z : Fin rem → BagDom ↦
        suffixPartialCost φ ψ rem hrem' b₀ z) with ⟨z₀, hz₀⟩
      rw [hz₀]
      let xComb : Fin (rem + 1) → BagDom := fun j ↦
        if hj : j.val = 0 then b₀ else z₀ ⟨j.val - 1, by omega⟩
      have hComb0 : xComb 0 = b₀ := by simp [xComb]
      have hCombTail : (fun j : Fin rem ↦ xComb j.succ) = z₀ := by
        ext j
        simp [xComb]
      calc
        univInf (fun xSuff : Fin (rem + 1) → BagDom ↦
            suffixPartialCost φ ψ (rem + 1) hrem a xSuff)
            ≤ suffixPartialCost φ ψ (rem + 1) hrem a xComb := univInf_le _ xComb
        _ = ψ ⟨N_T - (rem + 1), by omega⟩ a b₀ +
              φ ⟨N_T - (rem + 1) + 1, by omega⟩ b₀ +
              suffixPartialCost φ ψ rem hrem' b₀ z₀ := by
            rw [hDecomp xComb, hComb0, hCombTail]

/-- Locality of `Out_v`: modifying bag `v`'s potential `φ_v ↦ φ'_v` leaves `chainOutDual` at `v`
identically unchanged (because `PrefixExcl_v` reads only bags `< v` and `SuffixExcl_v` reads only
bags `> v`). -/
theorem chainOutDual_update_self_eq
    {BagDom : Type*} [Fintype BagDom] [Nonempty BagDom] {N_T : ℕ}
    (φ : Fin (N_T + 1) → BagDom → ℝ)
    (ψ : Fin N_T → BagDom → BagDom → ℝ)
    (v : Fin (N_T + 1)) (φ'_v : BagDom → ℝ) :
    chainOutDual (Function.update φ v φ'_v) ψ v = chainOutDual φ ψ v := by
  ext a
  unfold chainOutDual chainPrefixExcl chainSuffixExcl
  rw [chainPrefixExclAux_eq_inf_prefixPartialCost,
    chainPrefixExclAux_eq_inf_prefixPartialCost,
    chainSuffixExclAux_eq_inf_suffixPartialCost,
    chainSuffixExclAux_eq_inf_suffixPartialCost]
  congr 1
  · congr 1; ext xPref
    unfold prefixPartialCost
    congr 1
    refine Finset.sum_congr rfl fun i _ ↦ ?_
    have hne : (⟨i.val, by omega⟩ : Fin (N_T + 1)) ≠ v := by
      intro hEq
      have := congrArg Fin.val hEq
      dsimp at this
      omega
    rw [Function.update_of_ne hne]
  · congr 1; ext xSuff
    unfold suffixPartialCost
    congr 1
    refine Finset.sum_congr rfl fun j _ ↦ ?_
    have hne : (⟨N_T - (N_T - v.val) + 1 + j.val, by omega⟩ : Fin (N_T + 1)) ≠ v := by
      intro hEq
      have := congrArg Fin.val hEq
      dsimp at this
      omega
    rw [Function.update_of_ne hne]

/-- Exact rerooting decomposition of `chainGlobalCost` around any bag `v : Fin (N_T + 1)`:
`inf_x chainGlobalCost(x) = inf_a (φ_v(a) + Out_v(a))`. -/
theorem chainGlobalCost_reroot_eq
    {BagDom : Type*} [Fintype BagDom] [Nonempty BagDom] {N_T : ℕ}
    (φ : Fin (N_T + 1) → BagDom → ℝ)
    (ψ : Fin N_T → BagDom → BagDom → ℝ)
    (v : Fin (N_T + 1)) :
    univInf (chainGlobalCost φ ψ) =
      univInf (fun a : BagDom ↦ φ v a + chainOutDual φ ψ v a) := by
  let k := v.val
  have hk : k ≤ N_T := Nat.le_of_lt_succ v.isLt
  let rem := N_T - k
  have hrem : rem ≤ N_T := Nat.sub_le N_T k
  have hSplitX : ∀ x : Fin (N_T + 1) → BagDom,
      chainGlobalCost φ ψ x =
        φ v (x v) +
          prefixPartialCost φ ψ k hk (fun i : Fin k ↦ x ⟨i.val, by omega⟩) (x v) +
          suffixPartialCost φ ψ rem hrem (x v)
            (fun j : Fin rem ↦ x ⟨N_T - rem + 1 + j.val, by omega⟩) := by
    intro x
    unfold chainGlobalCost prefixPartialCost suffixPartialCost
    have hSumBags :
        (∑ u : Fin (N_T + 1), φ u (x u)) =
          (∑ i : Fin k, φ ⟨i.val, by omega⟩ (x ⟨i.val, by omega⟩)) +
            φ v (x v) +
            (∑ j : Fin rem,
              φ ⟨N_T - rem + 1 + j.val, by omega⟩ (x ⟨N_T - rem + 1 + j.val, by omega⟩)) := by
      have hPart1 :
          (Finset.univ : Finset (Fin (N_T + 1))) =
            (Finset.univ.filter (fun u : Fin (N_T + 1) ↦ u.val < k)) ∪
              insert v (Finset.univ.filter (fun u : Fin (N_T + 1) ↦ k < u.val)) := by
        ext u
        simp only [Finset.mem_univ, Finset.mem_union, Finset.mem_insert, Finset.mem_filter,
          true_and, true_iff]
        by_cases hlt : u.val < k
        · exact Or.inl hlt
        · by_cases hgt : k < u.val
          · exact Or.inr (Or.inr hgt)
          · have hEq : u = v := Fin.ext (by dsimp [k] at hlt hgt; omega)
            exact Or.inr (Or.inl hEq)
      have hD1 :
          Disjoint (Finset.univ.filter (fun u : Fin (N_T + 1) ↦ u.val < k))
            (insert v (Finset.univ.filter (fun u : Fin (N_T + 1) ↦ k < u.val))) := by
        rw [Finset.disjoint_left]
        intro u hu1 hu2
        have h1 : u.val < k := (Finset.mem_filter.mp hu1).2
        rcases Finset.mem_insert.mp hu2 with rfl | hu3
        · dsimp [k] at h1; omega
        · have h2 : k < u.val := (Finset.mem_filter.mp hu3).2
          omega
      have hNotIn : v ∉ Finset.univ.filter (fun u : Fin (N_T + 1) ↦ k < u.val) := by
        simp [k]
      rw [hPart1, Finset.sum_union hD1, Finset.sum_insert hNotIn]
      have hImgL :
          Finset.univ.filter (fun u : Fin (N_T + 1) ↦ u.val < k) =
            Finset.univ.image (fun i : Fin k ↦ (⟨i.val, by omega⟩ : Fin (N_T + 1))) := by
        ext u
        simp only [Finset.mem_filter, Finset.mem_univ, true_and, Finset.mem_image]
        constructor
        · intro hu; exact ⟨⟨u.val, hu⟩, rfl⟩
        · rintro ⟨i, rfl⟩; exact i.isLt
      have hImgR :
          Finset.univ.filter (fun u : Fin (N_T + 1) ↦ k < u.val) =
            Finset.univ.image
              (fun j : Fin rem ↦ (⟨N_T - rem + 1 + j.val, by omega⟩ : Fin (N_T + 1))) := by
        ext u
        simp only [Finset.mem_filter, Finset.mem_univ, true_and, Finset.mem_image]
        constructor
        · intro hu
          refine ⟨⟨u.val - (k + 1), by dsimp [rem]; omega⟩, ?_⟩
          ext; dsimp [rem, k]; omega
        · rintro ⟨j, rfl⟩; dsimp [rem, k]; omega
      rw [hImgL, hImgR, Finset.sum_image, Finset.sum_image]
      · ring
      all_goals intro i _ j _ he; apply Fin.ext; have := congrArg Fin.val he; dsimp at this; omega
    have hSumEdges :
        (∑ e : Fin N_T, ψ e (x e.castSucc) (x e.succ)) =
          (∑ i : Fin k,
            ψ ⟨i.val, by omega⟩ (x ⟨i.val, by omega⟩)
              (if hlt : i.val + 1 < k then x ⟨i.val + 1, by omega⟩ else x v)) +
          (∑ j : Fin rem,
            ψ ⟨N_T - rem + j.val, by omega⟩
              (if j.val = 0 then x v else x ⟨N_T - rem + 1 + (j.val - 1), by omega⟩)
              (x ⟨N_T - rem + 1 + j.val, by omega⟩)) := by
      have hPartE :
          (Finset.univ : Finset (Fin N_T)) =
            (Finset.univ.filter (fun e : Fin N_T ↦ e.val < k)) ∪
              (Finset.univ.filter (fun e : Fin N_T ↦ k ≤ e.val)) := by
        ext e
        simp only [Finset.mem_univ, Finset.mem_union, Finset.mem_filter, true_and, true_iff]
        omega
      have hDE :
          Disjoint (Finset.univ.filter (fun e : Fin N_T ↦ e.val < k))
            (Finset.univ.filter (fun e : Fin N_T ↦ k ≤ e.val)) := by
        rw [Finset.disjoint_left]
        intro e he1 he2
        have h1 := (Finset.mem_filter.mp he1).2
        have h2 := (Finset.mem_filter.mp he2).2
        omega
      rw [hPartE, Finset.sum_union hDE]
      have hImgEL :
          Finset.univ.filter (fun e : Fin N_T ↦ e.val < k) =
            Finset.univ.image (fun i : Fin k ↦ (⟨i.val, by omega⟩ : Fin N_T)) := by
        ext e
        simp only [Finset.mem_filter, Finset.mem_univ, true_and, Finset.mem_image]
        constructor
        · intro he; exact ⟨⟨e.val, he⟩, rfl⟩
        · rintro ⟨i, rfl⟩; exact i.isLt
      have hImgER :
          Finset.univ.filter (fun e : Fin N_T ↦ k ≤ e.val) =
            Finset.univ.image (fun j : Fin rem ↦ (⟨N_T - rem + j.val, by omega⟩ : Fin N_T)) := by
        ext e
        simp only [Finset.mem_filter, Finset.mem_univ, true_and, Finset.mem_image]
        constructor
        · intro he
          refine ⟨⟨e.val - k, by dsimp [rem]; omega⟩, ?_⟩
          ext; dsimp [rem]; omega
        · rintro ⟨j, rfl⟩; dsimp [rem]; omega
      rw [hImgEL, hImgER]
      simp_rw [Finset.sum_image (g := fun i : Fin k ↦ (⟨i.val, by omega⟩ : Fin N_T))
        (fun i _ j _ he ↦ Fin.ext (congrArg (Fin.val : Fin N_T → ℕ) he))]
      rw [Finset.sum_image]
      swap
      · intro i _ j _ he; apply Fin.ext; have := congrArg Fin.val he; dsimp at this; omega
      congr 1
      · refine Finset.sum_congr rfl fun i _ ↦ ?_
        congr 1
        by_cases hlt : i.val + 1 < k
        · simp [hlt, Fin.succ]
        · simp only [hlt, ↓reduceDIte]
          congr 1
          ext
          dsimp [k] at hlt ⊢
          have := i.isLt
          omega
      · refine Finset.sum_congr rfl fun j _ ↦ ?_
        congr 1
        · by_cases hj0 : j.val = 0
          · simp only [hj0, ↓reduceIte]
            congr 1
            ext
            dsimp [rem, k]
            omega
          · simp only [hj0, ↓reduceIte]
            congr 1
            ext
            dsimp [rem, k]
            omega
        · congr 1
          ext
          dsimp [rem]
          omega
    rw [hSumBags, hSumEdges]
    ring
  apply le_antisymm
  · rcases exists_eq_univInf (fun a : BagDom ↦ φ v a + chainOutDual φ ψ v a) with ⟨a₀, ha₀⟩
    rw [ha₀]
    unfold chainOutDual chainPrefixExcl chainSuffixExcl
    rw [chainPrefixExclAux_eq_inf_prefixPartialCost,
      chainSuffixExclAux_eq_inf_suffixPartialCost]
    rcases exists_eq_univInf (fun xPref : Fin k → BagDom ↦
      prefixPartialCost φ ψ k hk xPref a₀) with ⟨p₀, hp₀⟩
    rcases exists_eq_univInf (fun xSuff : Fin rem → BagDom ↦
      suffixPartialCost φ ψ rem hrem a₀ xSuff) with ⟨s₀, hs₀⟩
    rw [hp₀, hs₀]
    let xAssemble : Fin (N_T + 1) → BagDom := fun u ↦
      if hlt : u.val < k then
        p₀ ⟨u.val, hlt⟩
      else if hgt : k < u.val then
        s₀ ⟨u.val - (k + 1), by dsimp [rem]; omega⟩
      else
        a₀
    have hAtV : xAssemble v = a₀ := by
      dsimp [xAssemble, k]
      simp
    have hAtPref : (fun i : Fin k ↦ xAssemble ⟨i.val, by omega⟩) = p₀ := by
      ext i
      dsimp [xAssemble]
      simp [i.isLt]
    have hAtSuff :
        (fun j : Fin rem ↦ xAssemble ⟨N_T - rem + 1 + j.val, by omega⟩) = s₀ := by
      ext j
      have hNotLt : ¬ (N_T - rem + 1 + j.val < k) := by dsimp [rem]; omega
      have hGt : k < N_T - rem + 1 + j.val := by dsimp [rem]; omega
      dsimp [xAssemble]
      simp only [hNotLt, ↓reduceDIte, hGt]
      congr 1
      ext
      dsimp [rem]
      omega
    calc
      univInf (chainGlobalCost φ ψ) ≤ chainGlobalCost φ ψ xAssemble := univInf_le _ xAssemble
      _ = φ v a₀ + prefixPartialCost φ ψ k hk p₀ a₀ + suffixPartialCost φ ψ rem hrem a₀ s₀ := by
          rw [hSplitX xAssemble, hAtV, hAtPref, hAtSuff]
      _ = φ v a₀ + (prefixPartialCost φ ψ k hk p₀ a₀ + suffixPartialCost φ ψ rem hrem a₀ s₀) := by
          ring
  · refine le_univInf _ fun x ↦ ?_
    rw [hSplitX x]
    calc
      univInf (fun a : BagDom ↦ φ v a + chainOutDual φ ψ v a)
          ≤ φ v (x v) + chainOutDual φ ψ v (x v) := univInf_le _ (x v)
      _ = φ v (x v) +
            (univInf (fun xPref : Fin k → BagDom ↦ prefixPartialCost φ ψ k hk xPref (x v)) +
              univInf (fun xSuff : Fin rem → BagDom ↦
                suffixPartialCost φ ψ rem hrem (x v) xSuff)) := by
          unfold chainOutDual chainPrefixExcl chainSuffixExcl
          rw [chainPrefixExclAux_eq_inf_prefixPartialCost,
            chainSuffixExclAux_eq_inf_suffixPartialCost]
      _ ≤ φ v (x v) +
            prefixPartialCost φ ψ k hk (fun i : Fin k ↦ x ⟨i.val, by omega⟩) (x v) +
            suffixPartialCost φ ψ rem hrem (x v)
              (fun j : Fin rem ↦ x ⟨N_T - rem + 1 + j.val, by omega⟩) := by
          linarith [
            univInf_le (fun xPref : Fin k → BagDom ↦ prefixPartialCost φ ψ k hk xPref (x v))
              (fun i : Fin k ↦ x ⟨i.val, by omega⟩),
            univInf_le (fun xSuff : Fin rem → BagDom ↦ suffixPartialCost φ ψ rem hrem (x v) xSuff)
              (fun j : Fin rem ↦ x ⟨N_T - rem + 1 + j.val, by omega⟩)]

/-- **Theorem 5C(4) & Theorem 2H(4) — Purely Local Single-Bag Candidate-Addition & Relaxation
Certification**:
for ANY single-bag candidate addition (`φ'_v(a) = min (φ_v(a)) (Δφ_new(a))`) or monotonic local
potential relaxation (`∀ a, φ'_v(a) ≤ φ_v(a)`) at bag `v` (`q_t = 1`), the updated global minimum
cost equals `min m_old (inf_a (φ'_v(a) + Out_v(a)))` (and `min m_old (inf_a (Δφ_new(a) + Out_v(a)))`
for candidate union), certifying `ι_t = Real.log (m_old / m_new) ≥ 0` purely locally at bag `v`
without traversing to the root! -/
theorem theorem_5c4_local_dual_improvement_certification
    {BagDom : Type*} [Fintype BagDom] [Nonempty BagDom] {N_T : ℕ}
    (φ : Fin (N_T + 1) → BagDom → ℝ)
    (ψ : Fin N_T → BagDom → BagDom → ℝ)
    (v : Fin (N_T + 1))
    (φ'_v Δφ_new : BagDom → ℝ)
    (hRelax : ∀ a : BagDom, φ'_v a ≤ φ v a)
    (hCand : ∀ a : BagDom, min (φ v a) (Δφ_new a) = φ'_v a) :
    let m_old := univInf (chainGlobalCost φ ψ)
    let m_new := univInf (chainGlobalCost (Function.update φ v φ'_v) ψ)
    let localRelaxMin := univInf (fun a : BagDom ↦ φ'_v a + chainOutDual φ ψ v a)
    let localCandMin := univInf (fun a : BagDom ↦ Δφ_new a + chainOutDual φ ψ v a)
    m_new = localRelaxMin ∧
      m_new = min m_old localRelaxMin ∧
      m_new = min m_old localCandMin ∧
      (0 < m_new →
        0 ≤ Real.log (m_old / m_new) ∧
        Real.log (m_old / m_new) = Real.log (m_old / min m_old localCandMin)) := by
  dsimp only
  have hOldReroot :
      univInf (chainGlobalCost φ ψ) =
        univInf (fun a : BagDom ↦ φ v a + chainOutDual φ ψ v a) :=
    chainGlobalCost_reroot_eq φ ψ v
  have hNewReroot :
      univInf (chainGlobalCost (Function.update φ v φ'_v) ψ) =
        univInf (fun a : BagDom ↦ φ'_v a + chainOutDual φ ψ v a) := by
    rw [chainGlobalCost_reroot_eq (Function.update φ v φ'_v) ψ v,
      Function.update_self, chainOutDual_update_self_eq]
  have hLeOld :
      univInf (fun a : BagDom ↦ φ'_v a + chainOutDual φ ψ v a) ≤
        univInf (chainGlobalCost φ ψ) := by
    rw [hOldReroot]
    refine le_univInf _ fun a ↦ ?_
    linarith [univInf_le (fun b : BagDom ↦ φ'_v b + chainOutDual φ ψ v b) a, hRelax a]
  have hMinRelax :
      univInf (chainGlobalCost (Function.update φ v φ'_v) ψ) =
        min (univInf (chainGlobalCost φ ψ))
          (univInf (fun a : BagDom ↦ φ'_v a + chainOutDual φ ψ v a)) := by
    rw [hNewReroot, min_eq_right hLeOld]
  have hMinCand :
      univInf (chainGlobalCost (Function.update φ v φ'_v) ψ) =
        min (univInf (chainGlobalCost φ ψ))
          (univInf (fun a : BagDom ↦ Δφ_new a + chainOutDual φ ψ v a)) := by
    rw [hNewReroot, hOldReroot, ← univInf_min_distrib]
    congr 1; ext a
    rw [← hCand a]
    by_cases hle : φ v a ≤ Δφ_new a
    · rw [min_eq_left hle, min_eq_left (by linarith)]
    · have hgt : Δφ_new a ≤ φ v a := le_of_not_ge hle
      rw [min_eq_right hgt, min_eq_right (by linarith)]
  refine ⟨hNewReroot, hMinRelax, hMinCand, ?_⟩
  intro hmNewPos
  have hRatioGe1 :
      1 ≤ univInf (chainGlobalCost φ ψ) /
          univInf (chainGlobalCost (Function.update φ v φ'_v) ψ) := by
    rw [one_le_div hmNewPos, hNewReroot]
    exact hLeOld
  exact ⟨Real.log_nonneg hRatioGe1, by rw [← hMinCand]⟩

/-- **Counterexample C69(b) — 2-Bag Bridge Chain Failure of Isolated Single-Bag Dual Pruning**:
on a 2-bag chain (`N_T = 1`) coupled by bridge variable `y ∈ Bool`, old optimum at `y = false`
costs `M` (`y = true` has infeasible penalty `B_inf ≥ M` at both ends). Adding `(y = true, ε / 2)`
simultaneously at both bags yields:
- Isolated bag-0 improvement drift `ι^(1) = 0` (`m_new^(1) = M`),
- Isolated bag-1 improvement drift `ι^(2) = 0` (`m_new^(2) = M`),
- Joint 2-bag improvement drift `ι^(1, 2) = Real.log (M / ε) > 0` (`m_new^(1, 2) = ε < M`)! -/
theorem counterexample_c69b_two_bag_bridge_synergy
    {M ε B_inf : ℝ} (hε : 0 < ε) (hεM : ε < M) (hMB : M ≤ B_inf) :
    let φ_old : Fin 2 → Bool → ℝ := fun _ y ↦ if y then B_inf else M / 2
    let ψ_bridge : Fin 1 → Bool → Bool → ℝ := fun _ y₀ y₁ ↦ if y₀ = y₁ then 0 else B_inf
    let φ_newBag : Bool → ℝ := fun y ↦ if y then ε / 2 else M / 2
    let φ_joint : Fin 2 → Bool → ℝ := fun _ ↦ φ_newBag
    let m_old := univInf (chainGlobalCost φ_old ψ_bridge)
    let m_iso0 := univInf (chainGlobalCost (Function.update φ_old 0 φ_newBag) ψ_bridge)
    let m_iso1 := univInf (chainGlobalCost (Function.update φ_old 1 φ_newBag) ψ_bridge)
    let m_joint := univInf (chainGlobalCost φ_joint ψ_bridge)
    m_old = M ∧
      m_iso0 = M ∧
      m_iso1 = M ∧
      m_joint = ε ∧
      Real.log (m_old / m_iso0) = 0 ∧
      Real.log (m_old / m_iso1) = 0 ∧
      Real.log (m_old / m_joint) = Real.log (M / ε) ∧
      0 < Real.log (m_old / m_joint) := by
  dsimp only
  let φ_old : Fin 2 → Bool → ℝ := fun _ y ↦ if y then B_inf else M / 2
  let ψ_bridge : Fin 1 → Bool → Bool → ℝ := fun _ y₀ y₁ ↦ if y₀ = y₁ then 0 else B_inf
  let φ_newBag : Bool → ℝ := fun y ↦ if y then ε / 2 else M / 2
  let φ_joint : Fin 2 → Bool → ℝ := fun _ ↦ φ_newBag
  have hEvalCost : ∀ (φ_cur : Fin 2 → Bool → ℝ) (x : Fin 2 → Bool),
      chainGlobalCost φ_cur ψ_bridge x =
        φ_cur 0 (x 0) + φ_cur 1 (x 1) + (if x 0 = x 1 then 0 else B_inf) := by
    intro φ_cur x
    unfold chainGlobalCost
    rw [Fin.sum_univ_two, Fin.sum_univ_one]
    rfl
  have hmOld : univInf (chainGlobalCost φ_old ψ_bridge) = M := by
    apply le_antisymm
    · have hFalse := univInf_le (chainGlobalCost φ_old ψ_bridge) (fun _ ↦ false)
      rw [hEvalCost] at hFalse
      dsimp [φ_old] at hFalse
      linarith
    · refine le_univInf _ fun x ↦ ?_
      rw [hEvalCost]
      cases hx0 : x 0 <;> cases hx1 : x 1 <;> simp [φ_old] <;> linarith
  have hmIso0 :
      univInf (chainGlobalCost (Function.update φ_old 0 φ_newBag) ψ_bridge) = M := by
    apply le_antisymm
    · have hFalse := univInf_le
        (chainGlobalCost (Function.update φ_old 0 φ_newBag) ψ_bridge) (fun _ ↦ false)
      rw [hEvalCost] at hFalse
      have h01 : (1 : Fin 2) ≠ 0 := by decide
      simp only [Function.update_self, Function.update_of_ne h01, φ_newBag, φ_old] at hFalse
      simp at hFalse
      linarith
    · refine le_univInf _ fun x ↦ ?_
      rw [hEvalCost]
      have h01 : (1 : Fin 2) ≠ 0 := by decide
      simp only [Function.update_self, Function.update_of_ne h01]
      cases hx0 : x 0 <;> cases hx1 : x 1 <;> simp [φ_newBag, φ_old] <;> linarith
  have hmIso1 :
      univInf (chainGlobalCost (Function.update φ_old 1 φ_newBag) ψ_bridge) = M := by
    apply le_antisymm
    · have hFalse := univInf_le
        (chainGlobalCost (Function.update φ_old 1 φ_newBag) ψ_bridge) (fun _ ↦ false)
      rw [hEvalCost] at hFalse
      have h10 : (0 : Fin 2) ≠ 1 := by decide
      simp only [Function.update_self, Function.update_of_ne h10, φ_newBag, φ_old] at hFalse
      simp at hFalse
      linarith
    · refine le_univInf _ fun x ↦ ?_
      rw [hEvalCost]
      have h10 : (0 : Fin 2) ≠ 1 := by decide
      simp only [Function.update_self, Function.update_of_ne h10]
      cases hx0 : x 0 <;> cases hx1 : x 1 <;> simp [φ_newBag, φ_old] <;> linarith
  have hmJoint : univInf (chainGlobalCost φ_joint ψ_bridge) = ε := by
    apply le_antisymm
    · have hTrue := univInf_le (chainGlobalCost φ_joint ψ_bridge) (fun _ ↦ true)
      rw [hEvalCost] at hTrue
      dsimp [φ_joint, φ_newBag] at hTrue
      linarith
    · refine le_univInf _ fun x ↦ ?_
      rw [hEvalCost]
      cases hx0 : x 0 <;> cases hx1 : x 1 <;> simp [φ_joint, φ_newBag] <;> linarith
  have hMpos : 0 < M := lt_trans hε hεM
  have hMne : M ≠ 0 := ne_of_gt hMpos
  have hLogPos : 0 < Real.log (M / ε) := Real.log_pos ((one_lt_div hε).mpr hεM)
  refine ⟨hmOld, hmIso0, hmIso1, hmJoint, ?_, ?_, ?_, ?_⟩
  · rw [hmOld, hmIso0, div_self hMne, Real.log_one]
  · rw [hmOld, hmIso1, div_self hMne, Real.log_one]
  · rw [hmOld, hmJoint]
  · rwa [hmOld, hmJoint]

/-- Resource profile `(space, probes, time)` for the three bounded-treewidth checkpoints of
Theorem 2H(4) Eq. (4.1w). -/
structure TreewidthCheckpointProfile where
  space : ℕ
  probes : ℕ
  time : ℕ

/-- Tier 1 of Eq. (4.1w): full materialized DP frontier (Theorem 5C). -/
def tier1FullDPProfile (N_T D_st W logN_T A_star : ℕ) : TreewidthCheckpointProfile where
  space := N_T * D_st ^ (W + 1)
  probes := A_star
  time := (W + 1) * (1 + A_star * logN_T)

/-- Tier 2 of Eq. (4.1w): tree-depth stack postorder streaming + divide-and-conquer witness
reconstruction. -/
def tier2StreamingDivideConquerProfile (N_T D_st W logN_T N_cl : ℕ) :
    TreewidthCheckpointProfile where
  space := (logN_T + 2) * D_st ^ (W + 1)
  probes := N_cl * (logN_T + 1)
  time := N_T * D_st ^ (W + 1) * (logN_T + 1)

/-- Tier 3 of Eq. (4.1w): `c`-cutset conditioning sub-separator space (`C_cut` cutset variables
reducing effective treewidth from `W` to `W - c`). -/
def tier3CutsetConditionedProfile (N_T D_st W c C_cut logN_T N_cl : ℕ) :
    TreewidthCheckpointProfile where
  space := (logN_T + 2) * D_st ^ (W - c + 1)
  probes := D_st ^ C_cut * N_cl * (logN_T + 1)
  time := D_st ^ C_cut * N_T * D_st ^ (W - c + 1) * (logN_T + 1)

/-- Exact three-tier checkpoint space-contraction vs probe/time-expansion accounting relations of
Theorem 2H(4) Eq. (4.1w). -/
theorem eq_4_1w_three_tier_checkpoint_relations
    {N_T D_st W c C_cut logN_T N_cl A_star : ℕ}
    (hD : 2 ≤ D_st) (hcPos : 1 ≤ c) (hcW : c ≤ W)
    (hCut : 1 ≤ C_cut) (hLog : logN_T + 2 < N_T)
    (hCl : 1 ≤ N_cl) (hA : A_star ≤ N_cl) :
    let t1 := tier1FullDPProfile N_T D_st W logN_T A_star
    let t2 := tier2StreamingDivideConquerProfile N_T D_st W logN_T N_cl
    let t3 := tier3CutsetConditionedProfile N_T D_st W c C_cut logN_T N_cl
    t3.space < t2.space ∧
      t2.space < t1.space ∧
      t2.space = D_st ^ c * t3.space ∧
      t1.probes ≤ t2.probes ∧
      t2.probes < t3.probes ∧
      t3.time * D_st ^ c = D_st ^ C_cut * t2.time := by
  dsimp only [tier1FullDPProfile, tier2StreamingDivideConquerProfile,
    tier3CutsetConditionedProfile]
  have hPowPos1 : 0 < D_st ^ (W + 1) := Nat.pos_of_ne_zero (by positivity)
  have hPowPos3 : 0 < D_st ^ (W - c + 1) := Nat.pos_of_ne_zero (by positivity)
  have hPowSplit : D_st ^ (W + 1) = D_st ^ c * D_st ^ (W - c + 1) := by
    rw [← pow_add]
    congr 1
    omega
  have hDcGt1 : 1 < D_st ^ c := by
    calc
      1 < 2 ^ 1 := by decide
      _ ≤ D_st ^ 1 := Nat.pow_le_pow_left hD 1
      _ ≤ D_st ^ c := Nat.pow_le_pow_right (by omega) hcPos
  have hDCutGt1 : 1 < D_st ^ C_cut := by
    calc
      1 < 2 ^ 1 := by decide
      _ ≤ D_st ^ 1 := Nat.pow_le_pow_left hD 1
      _ ≤ D_st ^ C_cut := Nat.pow_le_pow_right (by omega) hCut
  have hSpaceFactor :
      (logN_T + 2) * D_st ^ (W + 1) = D_st ^ c * ((logN_T + 2) * D_st ^ (W - c + 1)) := by
    rw [hPowSplit]
    ring
  have hSpace32 :
      (logN_T + 2) * D_st ^ (W - c + 1) < (logN_T + 2) * D_st ^ (W + 1) := by
    rw [hSpaceFactor]
    have hPos3 : 0 < (logN_T + 2) * D_st ^ (W - c + 1) := Nat.mul_pos (by omega) hPowPos3
    exact (Nat.lt_mul_iff_one_lt_left hPos3).mpr hDcGt1
  have hSpace21 :
      (logN_T + 2) * D_st ^ (W + 1) < N_T * D_st ^ (W + 1) :=
    Nat.mul_lt_mul_of_pos_right hLog hPowPos1
  have hProbes12 : A_star ≤ N_cl * (logN_T + 1) := by
    calc
      A_star ≤ N_cl * 1 := by omega
      _ ≤ N_cl * (logN_T + 1) := Nat.mul_le_mul_left N_cl (by omega)
  have hProbes23 :
      N_cl * (logN_T + 1) < D_st ^ C_cut * N_cl * (logN_T + 1) := by
    have hPos2 : 0 < N_cl * (logN_T + 1) := Nat.mul_pos (by omega) (by omega)
    rw [Nat.mul_assoc]
    exact (Nat.lt_mul_iff_one_lt_left hPos2).mpr hDCutGt1
  have hTimeFactor :
      (D_st ^ C_cut * N_T * D_st ^ (W - c + 1) * (logN_T + 1)) * D_st ^ c =
        D_st ^ C_cut * (N_T * D_st ^ (W + 1) * (logN_T + 1)) := by
    rw [hPowSplit]
    ring
  exact ⟨hSpace32, hSpace21, hSpaceFactor, hProbes12, hProbes23, hTimeFactor⟩


/-! ## Section 5: Theorem 2H(5) & Counterexamples C71(b), C72(b) — `Alg_UnionSurv` Proof Paging -/

/-- Conjunctive proof-menu stream event: either a task with up to `m` alternative conjunctive
proofs `M`, or a source retraction / revision invalidating clause set `inv`. -/
inductive ProofMenuEvent (Clause : Type*) : Type _ where
  | menu (M : List (Finset Clause)) : ProofMenuEvent Clause
  | revision (inv : Finset Clause) : ProofMenuEvent Clause

/-- Boolean indicator of a `.revision` event. -/
def isRevisionEvent {Clause : Type*} : ProofMenuEvent Clause → Bool
  | .menu _ => false
  | .revision _ => true

/-- Total count `R_rev` of revision events in `stream`. -/
def streamRevisionCount {Clause : Type*} {T : ℕ}
    (stream : Fin T → ProofMenuEvent Clause) : ℕ :=
  (Finset.univ.filter (fun t : Fin T ↦ isRevisionEvent (stream t) = true)).card

/-- Cumulative invalidated clauses strictly prior to step `n`. -/
def cumInvalidatedClauses {Clause : Type*} [DecidableEq Clause] {T : ℕ}
    (stream : Fin T → ProofMenuEvent Clause) : ℕ → Finset Clause
  | 0 => ∅
  | n + 1 =>
    if hn : n < T then
      match stream ⟨n, hn⟩ with
      | .menu _ => cumInvalidatedClauses stream n
      | .revision inv => cumInvalidatedClauses stream n ∪ inv
    else
      cumInvalidatedClauses stream n

/-- Well-formed conjunctive proof-menu stream with menu size `1 ≤ |M_t| ≤ m`, proof sizes
`1 ≤ s_min ≤ |P| ≤ h ≤ k`, and no already-invalidated clauses offered in active menus. -/
structure ValidConjunctiveMenuStream {Clause : Type*} [DecidableEq Clause] {T : ℕ}
    (m s_min h k : ℕ) (stream : Fin T → ProofMenuEvent Clause) : Prop where
  hm : 1 ≤ m
  hs_min : 1 ≤ s_min
  hsh : s_min ≤ h
  hhk : h ≤ k
  hMenus : ∀ (t : Fin T) (M : List (Finset Clause)),
    stream t = .menu M →
      1 ≤ M.length ∧ M.length ≤ m ∧
      ∀ P ∈ M, s_min ≤ P.card ∧ P.card ≤ h ∧ Disjoint P (cumInvalidatedClauses stream t.val)

/-- Valid joint offline proof-selection and capacity-`h` clause-cache execution `OPT(h)` starting
from an empty cache `C_0 = ∅`. -/
structure OfflineJointCacheExec {Clause : Type*} [DecidableEq Clause] {T : ℕ}
    (h : ℕ) (stream : Fin T → ProofMenuEvent Clause) where
  cache : Fin (T + 1) → Finset Clause
  hInit : cache 0 = ∅
  hCap : ∀ i : Fin (T + 1), (cache i).card ≤ h
  hServe : ∀ (t : Fin T) (M : List (Finset Clause)),
    stream t = .menu M → ∃ P ∈ M, P ⊆ cache t.succ
  hRevDrop : ∀ (t : Fin T) (inv : Finset Clause),
    stream t = .revision inv → cache t.succ ⊆ cache t.castSucc \ inv

/-- Clause loads incurred by `opt` at step `t`. -/
def OfflineJointCacheExec.stepLoads {Clause : Type*} [DecidableEq Clause] {T h : ℕ}
    {stream : Fin T → ProofMenuEvent Clause}
    (opt : OfflineJointCacheExec h stream) (t : Fin T) : ℕ :=
  (opt.cache t.succ \ opt.cache t.castSucc).card

/-- Total clause loads `Loads(OPT, h)` across `0..T-1`. -/
def OfflineJointCacheExec.totalLoads {Clause : Type*} [DecidableEq Clause] {T h : ℕ}
    {stream : Fin T → ProofMenuEvent Clause}
    (opt : OfflineJointCacheExec h stream) : ℕ :=
  ∑ t : Fin T, opt.stepLoads t

/-- Exact depth-`d` `m`-ary union-tree node paths `List (Fin m)`. -/
def exactDepthPaths (m : ℕ) : ℕ → Finset (List (Fin m))
  | 0 => {[]}
  | d + 1 => Finset.univ.biUnion (fun i : Fin m ↦ (exactDepthPaths m d).image (i :: ·))

lemma mem_exactDepthPaths_iff (m : ℕ) :
    ∀ (d : ℕ) (p : List (Fin m)), p ∈ exactDepthPaths m d ↔ p.length = d
  | 0, p => by
    simp [exactDepthPaths, List.length_eq_zero_iff]
  | d + 1, p => by
    unfold exactDepthPaths
    simp only [Finset.mem_biUnion, Finset.mem_univ, true_and, Finset.mem_image]
    constructor
    · rintro ⟨i, q, hq, rfl⟩
      rw [List.length_cons, (mem_exactDepthPaths_iff m d q).mp hq]
    · intro hlen
      cases p with
      | nil => simp at hlen
      | cons i q =>
        simp only [List.length_cons, Nat.add_right_cancel_iff] at hlen
        exact ⟨i, q, (mem_exactDepthPaths_iff m d q).mpr hlen, rfl⟩

lemma card_exactDepthPaths (m : ℕ) :
    ∀ d : ℕ, (exactDepthPaths m d).card = m ^ d
  | 0 => by simp [exactDepthPaths]
  | d + 1 => by
    unfold exactDepthPaths
    rw [Finset.card_biUnion]
    · calc
        (∑ i : Fin m, ((exactDepthPaths m d).image (i :: ·)).card)
            = ∑ _i : Fin m, (exactDepthPaths m d).card := by
              refine Finset.sum_congr rfl fun i _ ↦ ?_
              exact Finset.card_image_of_injective _ (fun _ _ h ↦ List.cons.inj h |>.2)
        _ = m * m ^ d := by simp [card_exactDepthPaths m d]
        _ = m ^ (d + 1) := (pow_succ' m d).symm
    · intro i₁ _ i₂ _ hne
      change Disjoint _ _
      rw [Finset.disjoint_left]
      intro x hx₁ hx₂
      rcases Finset.mem_image.mp hx₁ with ⟨q₁, _, rfl⟩
      rcases Finset.mem_image.mp hx₂ with ⟨q₂, _, hEq⟩
      exact hne (List.cons.inj hEq |>.1).symm

/-- Bounded non-root union-tree path universe `{p : List (Fin m) | 1 ≤ |p| ≤ D}` of exact
cardinality `N_tree(m, D) = ∑_{d=1}^D m^d`. -/
def unionTreePathUniverse (m D : ℕ) : Finset (List (Fin m)) :=
  (Finset.Icc 1 D).biUnion (exactDepthPaths m)

lemma mem_unionTreePathUniverse_iff (m D : ℕ) (p : List (Fin m)) :
    p ∈ unionTreePathUniverse m D ↔ 1 ≤ p.length ∧ p.length ≤ D := by
  unfold unionTreePathUniverse
  simp only [Finset.mem_biUnion, Finset.mem_Icc]
  constructor
  · rintro ⟨d, ⟨hd1, hdD⟩, hp⟩
    have hEq := (mem_exactDepthPaths_iff m d p).mp hp
    omega
  · rintro ⟨h1, hD⟩
    exact ⟨p.length, ⟨h1, hD⟩, (mem_exactDepthPaths_iff m p.length p).mpr rfl⟩

/-- Exact phase union-tree node budget `N_tree = ∑_{d=1}^D m^d`. -/
theorem card_unionTreePathUniverse (m D : ℕ) :
    (unionTreePathUniverse m D).card = ∑ d ∈ Finset.Icc 1 D, m ^ d := by
  unfold unionTreePathUniverse
  rw [Finset.card_biUnion]
  · refine Finset.sum_congr rfl fun d _ ↦ card_exactDepthPaths m d
  · intro d₁ _ d₂ _ hne
    change Disjoint _ _
    rw [Finset.disjoint_left]
    intro p hp₁ hp₂
    have h1 := (mem_exactDepthPaths_iff m d₁ p).mp hp₁
    have h2 := (mem_exactDepthPaths_iff m d₂ p).mp hp₂
    omega

/-- Level-1 phase union-tree initialization on menu `M` (`1 ≤ |M| ≤ m`). -/
def initUnionPhaseTree {Clause : Type*} (m : ℕ) (M : List (Finset Clause)) :
    Finset (List (Fin m)) × (List (Fin m) → Finset Clause) :=
  let validIdx := Finset.univ.filter (fun i : Fin m ↦ i.val < M.length)
  let alive := validIdx.image (fun i ↦ [i])
  let clauseOf : List (Fin m) → Finset Clause := fun p ↦
    match p with
    | [i] => if hi : i.val < M.length then M[i.val]'hi else ∅
    | _ => ∅
  (alive, clauseOf)

/-- One-step phase union-tree menu update (`Alg_UnionSurv`):
leaves already containing some `P ∈ M` survive in place (`stay`); dead leaves (`die`) expand into
children `i :: p` carrying `U ∪ M[i]` whenever `|U ∪ M[i]| ≤ h`. -/
def expandUnionPhaseTree {Clause : Type*} [DecidableEq Clause]
    (m h : ℕ) (M : List (Finset Clause))
    (alive : Finset (List (Fin m)))
    (clauseOf : List (Fin m) → Finset Clause) :
    Finset (List (Fin m)) × Finset (List (Fin m)) × (List (Fin m) → Finset Clause) :=
  let stay := alive.filter (fun p ↦ decide (∃ P ∈ M, P ⊆ clauseOf p))
  let die := alive.filter (fun p ↦ ¬ decide (∃ P ∈ M, P ⊆ clauseOf p))
  let validIdx := Finset.univ.filter (fun i : Fin m ↦ i.val < M.length)
  let spawn := die.biUnion (fun p ↦
    (validIdx.filter (fun i ↦
      if hi : i.val < M.length then (clauseOf p ∪ M[i.val]'hi).card ≤ h else False)).image
      (fun i ↦ i :: p))
  let nextClauseOf : List (Fin m) → Finset Clause := fun q ↦
    match q with
    | i :: p =>
      if p ∈ die then
        if hi : i.val < M.length then clauseOf p ∪ M[i.val]'hi else clauseOf q
      else
        clauseOf q
    | [] => clauseOf []
  (stay ∪ spawn, spawn, nextClauseOf)

/-- Recursive proper-tail relation (`a` is a strict ancestor of `q` in the reverse-path tree). -/
def isProperTail {α : Type*} (a : List α) : List α → Prop
  | [] => False
  | _ :: rest => a = rest ∨ isProperTail a rest

lemma isProperTail_length_lt {α : Type*} {a : List α} :
    ∀ {q : List α}, isProperTail a q → a.length < q.length
  | [], h => False.elim h
  | _ :: rest, h => by
    rcases h with he | hsub
    · subst a; exact Nat.lt_succ_self rest.length
    · exact Nat.lt_succ_of_lt (isProperTail_length_lt hsub)

lemma isProperTail_trans {α : Type*} {a b : List α} (hab : isProperTail a b) :
    ∀ {c : List α}, isProperTail b c → isProperTail a c
  | [], h => False.elim h
  | _ :: _, Or.inl rfl => Or.inr hab
  | _ :: _, Or.inr hbc => Or.inr (isProperTail_trans hab hbc)

/-- Structural invariants of a running phase union tree in `Alg_UnionSurv`:
1. `alive ⊆ born`, every `q ∈ born` has `1 ≤ |q|`, `s_min + |q| - 1 ≤ |U_q| ≤ h`, and free from
   `invCum` clauses on `alive`.
2. Strict-ancestor-dead invariant: no nonempty proper tail `a` of any `q ∈ born` remains in `alive`
   (guaranteeing every newly spawned path is brand new: `Disjoint spawn born`). -/
structure PhaseTreeInvariant {Clause : Type*} [DecidableEq Clause]
    (m s_min h : ℕ) (invCum : Finset Clause)
    (alive born : Finset (List (Fin m)))
    (clauseOf : List (Fin m) → Finset Clause) : Prop where
  hAliveSub : alive ⊆ born
  hBornNonemptyPath : ∀ q ∈ born, 1 ≤ q.length
  hBornCardLower : ∀ q ∈ born, s_min + (q.length - 1) ≤ (clauseOf q).card
  hBornCardUpper : ∀ q ∈ born, (clauseOf q).card ≤ h
  hAliveDisjInv : ∀ p ∈ alive, Disjoint (clauseOf p) invCum
  hSuffixDead : ∀ q ∈ born, ∀ a, a ≠ [] → isProperTail a q → a ∉ alive

/-- Every node ever born in a valid phase union tree lies in
`unionTreePathUniverse m (h - s_min + 1)`, so at most `N_tree = ∑_{d=1}^{h - s_min + 1} m^d`
distinct union-nodes can ever be created in one phase! -/
theorem phaseBorn_subset_and_card_le_N_tree {Clause : Type*} [DecidableEq Clause]
    {m s_min h : ℕ} {invCum : Finset Clause}
    {alive born : Finset (List (Fin m))}
    {clauseOf : List (Fin m) → Finset Clause}
    (hInv : PhaseTreeInvariant m s_min h invCum alive born clauseOf) :
    born ⊆ unionTreePathUniverse m (h - s_min + 1) ∧
      born.card ≤ ∑ d ∈ Finset.Icc 1 (h - s_min + 1), m ^ d := by
  have hSub : born ⊆ unionTreePathUniverse m (h - s_min + 1) := by
    intro q hq
    rw [mem_unionTreePathUniverse_iff]
    have h1 := hInv.hBornNonemptyPath q hq
    have hLow := hInv.hBornCardLower q hq
    have hUp := hInv.hBornCardUpper q hq
    omega
  exact ⟨hSub, le_trans (Finset.card_le_card hSub)
    (le_of_eq (card_unionTreePathUniverse m (h - s_min + 1)))⟩

lemma initUnionPhaseTree_invariant {Clause : Type*} [DecidableEq Clause]
    {m s_min h : ℕ} {invCum : Finset Clause} {M : List (Finset Clause)}
    (hMenu : ∀ P ∈ M, s_min ≤ P.card ∧ P.card ≤ h ∧ Disjoint P invCum) :
    let init := initUnionPhaseTree m M
    PhaseTreeInvariant m s_min h invCum init.1 init.1 init.2 ∧
      ∀ p ∈ init.1, ∃ P ∈ M, P ⊆ init.2 p := by
  dsimp only
  let init := initUnionPhaseTree m M
  have hMemBorn : ∀ q ∈ init.1, ∃ (i : Fin m) (hi : i.val < M.length),
      q = [i] ∧ init.2 q = M[i.val]'hi := by
    intro q hq
    rcases Finset.mem_image.mp hq with ⟨i, hiF, rfl⟩
    have hi : i.val < M.length := (Finset.mem_filter.mp hiF).2
    refine ⟨i, hi, rfl, ?_⟩
    simp [init, initUnionPhaseTree, hi]
  refine ⟨{
    hAliveSub := fun _ h ↦ h
    hBornNonemptyPath := fun q hq ↦ by
      rcases hMemBorn q hq with ⟨_, _, rfl, _⟩; simp
    hBornCardLower := fun q hq ↦ by
      rcases hMemBorn q hq with ⟨i, hi, rfl, hEq⟩
      rw [hEq]; simp [(hMenu (M[i.val]'hi) (List.getElem_mem _)).1]
    hBornCardUpper := fun q hq ↦ by
      rcases hMemBorn q hq with ⟨i, hi, rfl, hEq⟩
      rw [hEq]; exact (hMenu (M[i.val]'hi) (List.getElem_mem _)).2.1
    hAliveDisjInv := fun q hq ↦ by
      rcases hMemBorn q hq with ⟨i, hi, rfl, hEq⟩
      rw [hEq]; exact (hMenu (M[i.val]'hi) (List.getElem_mem _)).2.2
    hSuffixDead := fun q hq a haNil hTail ↦ by
      rcases hMemBorn q hq with ⟨_, _, rfl, _⟩
      rcases hTail with rfl | hFalse
      · exact (haNil rfl).elim
      · exact False.elim hFalse
  }, ?_⟩
  intro p hp
  rcases hMemBorn p hp with ⟨i, hi, _, hEq⟩
  exact ⟨M[i.val]'hi, List.getElem_mem _, by rw [hEq]⟩

lemma expandUnionPhaseTree_preserves_invariant {Clause : Type*} [DecidableEq Clause]
    {m s_min h : ℕ} {invCum : Finset Clause}
    {M : List (Finset Clause)}
    (hMenu : ∀ P ∈ M, s_min ≤ P.card ∧ P.card ≤ h ∧ Disjoint P invCum)
    {alive born : Finset (List (Fin m))}
    {clauseOf : List (Fin m) → Finset Clause}
    (hInv : PhaseTreeInvariant m s_min h invCum alive born clauseOf) :
    let step := expandUnionPhaseTree m h M alive clauseOf
    Disjoint step.2.1 born ∧
      (∀ q ∈ born, step.2.2 q = clauseOf q) ∧
      PhaseTreeInvariant m s_min h invCum step.1 (born ∪ step.2.1) step.2.2 ∧
      (∀ p ∈ step.1, ∃ P ∈ M, P ⊆ step.2.2 p) := by
  dsimp only
  let res := expandUnionPhaseTree m h M alive clauseOf
  let die := alive.filter (fun p ↦ ¬ decide (∃ P ∈ M, P ⊆ clauseOf p))
  have hSpawnUnpack : ∀ q ∈ res.2.1,
      ∃ (d : List (Fin m)) (i : Fin m) (hi : i.val < M.length),
        d ∈ die ∧ q = i :: d ∧ (clauseOf d ∪ M[i.val]'hi).card ≤ h := by
    intro q hq
    rcases Finset.mem_biUnion.mp hq with ⟨d, hd, himg⟩
    rcases Finset.mem_image.mp himg with ⟨i, hiF, rfl⟩
    rcases Finset.mem_filter.mp hiF with ⟨hiV, hCardIf⟩
    have hi : i.val < M.length := (Finset.mem_filter.mp hiV).2
    simp only [hi, ↓reduceDIte] at hCardIf
    exact ⟨d, i, hi, hd, rfl, hCardIf⟩
  have hDisjSpawnBorn : Disjoint res.2.1 born := by
    rw [Finset.disjoint_left]
    intro q hqSpawn hqBorn
    rcases hSpawnUnpack q hqSpawn with ⟨d, i, _, hdDie, rfl, _⟩
    have hdAlive : d ∈ alive := (Finset.mem_filter.mp hdDie).1
    have hdNeNil : d ≠ [] := by
      have hlen := hInv.hBornNonemptyPath d (hInv.hAliveSub hdAlive)
      intro hNil; subst hNil; simp at hlen
    exact hInv.hSuffixDead (i :: d) hqBorn d hdNeNil (Or.inl rfl) hdAlive
  have hClausePreserved : ∀ q ∈ born, res.2.2 q = clauseOf q := by
    intro q hq
    cases q with
    | nil => rfl
    | cons i d =>
      change (if d ∈ die then
        if hi : i.val < M.length then clauseOf d ∪ M[i.val]'hi else clauseOf (i :: d)
      else clauseOf (i :: d)) = clauseOf (i :: d)
      have hdNotDie : d ∉ die := by
        intro hdDie
        have hdAlive : d ∈ alive := (Finset.mem_filter.mp hdDie).1
        have hdNeNil : d ≠ [] := by
          have hlen := hInv.hBornNonemptyPath d (hInv.hAliveSub hdAlive)
          intro hNil; subst hNil; simp at hlen
        exact hInv.hSuffixDead (i :: d) hq d hdNeNil (Or.inl rfl) hdAlive
      simp [hdNotDie]
  have hSpawnClause : ∀ (d : List (Fin m)) (i : Fin m) (hi : i.val < M.length),
      d ∈ die → res.2.2 (i :: d) = clauseOf d ∪ M[i.val]'hi := by
    intro d i hi hdDie
    change (if d ∈ die then
      if hi' : i.val < M.length then clauseOf d ∪ M[i.val]'hi' else clauseOf (i :: d)
    else clauseOf (i :: d)) = _
    simp [hdDie, hi]
  refine ⟨hDisjSpawnBorn, hClausePreserved, ?_, ?_⟩
  · refine {
      hAliveSub := by
        intro p hp
        rcases Finset.mem_union.mp hp with hpStay | hpSpawn
        · exact Finset.mem_union_left _ (hInv.hAliveSub (Finset.mem_filter.mp hpStay).1)
        · exact Finset.mem_union_right _ hpSpawn
      hBornNonemptyPath := by
        intro q hq
        rcases Finset.mem_union.mp hq with hqB | hqS
        · exact hInv.hBornNonemptyPath q hqB
        · rcases hSpawnUnpack q hqS with ⟨d, i, _, _, rfl, _⟩
          simp
      hBornCardLower := by
        intro q hq
        rcases Finset.mem_union.mp hq with hqB | hqS
        · rw [hClausePreserved q hqB]
          exact hInv.hBornCardLower q hqB
        · rcases hSpawnUnpack q hqS with ⟨d, i, hi, hdDie, rfl, _⟩
          rw [hSpawnClause d i hi hdDie]
          have hdAlive : d ∈ alive := (Finset.mem_filter.mp hdDie).1
          have hdBorn : d ∈ born := hInv.hAliveSub hdAlive
          have hdLen : 1 ≤ d.length := hInv.hBornNonemptyPath d hdBorn
          have hdLow : s_min + (d.length - 1) ≤ (clauseOf d).card := hInv.hBornCardLower d hdBorn
          have hNotSub : ¬ (M[i.val]'hi ⊆ clauseOf d) := by
            have hNotEx := (Finset.mem_filter.mp hdDie).2
            simp only [decide_eq_true_eq, not_exists, not_and] at hNotEx
            exact hNotEx (M[i.val]'hi) (List.getElem_mem _)
          have hStrictSub : clauseOf d ⊂ clauseOf d ∪ M[i.val]'hi := by
            rw [Finset.ssubset_iff_subset_ne]
            refine ⟨Finset.subset_union_left, fun hEq ↦ hNotSub ?_⟩
            intro x hx
            have hxU : x ∈ clauseOf d ∪ M[i.val]'hi := Finset.mem_union_right _ hx
            rwa [← hEq] at hxU
          have hCardGt : (clauseOf d).card < (clauseOf d ∪ M[i.val]'hi).card :=
            Finset.card_lt_card hStrictSub
          simp only [List.length_cons]
          omega
      hBornCardUpper := by
        intro q hq
        rcases Finset.mem_union.mp hq with hqB | hqS
        · rw [hClausePreserved q hqB]
          exact hInv.hBornCardUpper q hqB
        · rcases hSpawnUnpack q hqS with ⟨d, i, hi, hdDie, rfl, hCardLe⟩
          rw [hSpawnClause d i hi hdDie]
          exact hCardLe
      hAliveDisjInv := by
        intro p hp
        rcases Finset.mem_union.mp hp with hpStay | hpSpawn
        · have hpAlive : p ∈ alive := (Finset.mem_filter.mp hpStay).1
          rw [hClausePreserved p (hInv.hAliveSub hpAlive)]
          exact hInv.hAliveDisjInv p hpAlive
        · rcases hSpawnUnpack p hpSpawn with ⟨d, i, hi, hdDie, rfl, _⟩
          rw [hSpawnClause d i hi hdDie]
          have hdAlive : d ∈ alive := (Finset.mem_filter.mp hdDie).1
          exact Finset.disjoint_union_left.mpr
            ⟨hInv.hAliveDisjInv d hdAlive, (hMenu (M[i.val]'hi) (List.getElem_mem _)).2.2⟩
      hSuffixDead := by
        intro q hq a haNil hTail hpNext
        rcases Finset.mem_union.mp hpNext with haStay | haSpawn
        · have haAlive : a ∈ alive := (Finset.mem_filter.mp haStay).1
          rcases Finset.mem_union.mp hq with hqB | hqS
          · exact hInv.hSuffixDead q hqB a haNil hTail haAlive
          · rcases hSpawnUnpack q hqS with ⟨d, _, _, hdDie, rfl, _⟩
            rcases hTail with rfl | hTailD
            · have h1 := (Finset.mem_filter.mp haStay).2
              have h2 := (Finset.mem_filter.mp hdDie).2
              exact h2 h1
            · exact hInv.hSuffixDead d (hInv.hAliveSub (Finset.mem_filter.mp hdDie).1)
                a haNil hTailD haAlive
        · rcases hSpawnUnpack a haSpawn with ⟨d', j, _, hd'Die, rfl, _⟩
          have hd'Alive : d' ∈ alive := (Finset.mem_filter.mp hd'Die).1
          have hd'NeNil : d' ≠ [] := by
            have hlen := hInv.hBornNonemptyPath d' (hInv.hAliveSub hd'Alive)
            intro hNil; subst hNil; simp at hlen
          have hd'TailQ : isProperTail d' q :=
            isProperTail_trans (by simp [isProperTail] : isProperTail d' (j :: d')) hTail
          rcases Finset.mem_union.mp hq with hqB | hqS
          · exact hInv.hSuffixDead q hqB d' hd'NeNil hd'TailQ hd'Alive
          · rcases hSpawnUnpack q hqS with ⟨d, i, _, hdDie, rfl, _⟩
            rcases hd'TailQ with rfl | hTailDD
            · have hLtLen := isProperTail_length_lt hTail
              simp at hLtLen
            · exact hInv.hSuffixDead d (hInv.hAliveSub (Finset.mem_filter.mp hdDie).1)
                d' hd'NeNil hTailDD hd'Alive
    }
  · intro p hp
    rcases Finset.mem_union.mp hp with hpStay | hpSpawn
    · rcases Finset.mem_filter.mp hpStay with ⟨hpAlive, hpDec⟩
      rw [hClausePreserved p (hInv.hAliveSub hpAlive)]
      exact of_decide_eq_true hpDec
    · rcases hSpawnUnpack p hpSpawn with ⟨d, i, hi, hdDie, rfl, _⟩
      rw [hSpawnClause d i hi hdDie]
      exact ⟨M[i.val]'hi, List.getElem_mem _, Finset.subset_union_right⟩

lemma exists_getElem_of_mem_list {α : Type*} {x : α} :
    ∀ {l : List α}, x ∈ l → ∃ (idx : ℕ) (h : idx < l.length), l[idx]'h = x
  | [], h => by simp at h
  | y :: ys, h => by
    rcases List.mem_cons.mp h with rfl | hTail
    · exact ⟨0, Nat.zero_lt_succ ys.length, rfl⟩
    · rcases exists_getElem_of_mem_list hTail with ⟨idx, hlt, hEq⟩
      exact ⟨idx + 1, Nat.succ_lt_succ hlt, hEq⟩

/-- **Inductive Static-`O` Completeness Lemma — Base Step**:
if `|M₀| ≤ m` and `O` contains some proof `P₀ ∈ M₀`, `initUnionPhaseTree` creates an alive leaf
`U ⊆ O`. -/
theorem unionPhaseTree_static_O_init_complete {Clause : Type*}
    {m : ℕ} {M₀ : List (Finset Clause)} {O : Finset Clause}
    (hLenLe : M₀.length ≤ m) (hSat₀ : ∃ P₀ ∈ M₀, P₀ ⊆ O) :
    let init := initUnionPhaseTree m M₀
    ∃ p ∈ init.1, init.2 p ⊆ O := by
  dsimp only
  rcases hSat₀ with ⟨P₀, hP₀Mem, hP₀Sub⟩
  rcases exists_getElem_of_mem_list hP₀Mem with ⟨idx, hIdxLt, hIdxEq⟩
  let i₀ : Fin m := ⟨idx, lt_of_lt_of_le hIdxLt hLenLe⟩
  refine ⟨[i₀], ?_, ?_⟩
  · refine Finset.mem_image.mpr ⟨i₀, ?_, rfl⟩
    simp [i₀, hIdxLt]
  · simp only [initUnionPhaseTree, i₀, hIdxLt, ↓reduceDIte]
    rwa [hIdxEq]

/-- **Inductive Static-`O` Completeness Lemma — Inductive Step**:
if `|O| ≤ h`, the phase union tree has an alive leaf `U ⊆ O`, and menu `M` (`|M| ≤ m`) admits some
proof `P ∈ M` with `P ⊆ O`, then after `expandUnionPhaseTree`, the tree STILL has an alive leaf
`U' ⊆ O`! -/
theorem unionPhaseTree_static_O_step_complete {Clause : Type*} [DecidableEq Clause]
    {m s_min h : ℕ} {invCum : Finset Clause}
    {M : List (Finset Clause)} {O : Finset Clause}
    (hO : O.card ≤ h)
    (hLenLe : M.length ≤ m)
    (hSat : ∃ P ∈ M, P ⊆ O)
    {alive born : Finset (List (Fin m))}
    {clauseOf : List (Fin m) → Finset Clause}
    (hInv : PhaseTreeInvariant m s_min h invCum alive born clauseOf)
    (hPrev : ∃ p ∈ alive, clauseOf p ⊆ O) :
    let step := expandUnionPhaseTree m h M alive clauseOf
    ∃ p' ∈ step.1, step.2.2 p' ⊆ O := by
  dsimp only
  rcases hPrev with ⟨p, hpAlive, hpSubO⟩
  by_cases hStay : ∃ P' ∈ M, P' ⊆ clauseOf p
  · have hpInStay :
        p ∈ (expandUnionPhaseTree m h M alive clauseOf).1 := by
      refine Finset.mem_union_left _ ?_
      simp [hpAlive, hStay]
    have hEqClause : (expandUnionPhaseTree m h M alive clauseOf).2.2 p = clauseOf p := by
      cases p with
      | nil => rfl
      | cons i d =>
        have hdNotDie : d ∉ alive.filter (fun q ↦ ¬ decide (∃ P ∈ M, P ⊆ clauseOf q)) := by
          intro hdDie
          have hdAlive : d ∈ alive := (Finset.mem_filter.mp hdDie).1
          have hdNeNil : d ≠ [] := by
            have hlen := hInv.hBornNonemptyPath d (hInv.hAliveSub hdAlive)
            intro hNil; subst hNil; simp at hlen
          exact hInv.hSuffixDead (i :: d) (hInv.hAliveSub hpAlive) d hdNeNil (Or.inl rfl) hdAlive
        change (if d ∈ alive.filter (fun q ↦ ¬ decide (∃ P ∈ M, P ⊆ clauseOf q)) then _
          else clauseOf (i :: d)) = clauseOf (i :: d)
        simp only [hdNotDie, ↓reduceIte]
    exact ⟨p, hpInStay, by rwa [hEqClause]⟩
  · rcases hSat with ⟨P, hPMem, hPSubO⟩
    rcases exists_getElem_of_mem_list hPMem with ⟨idx, hIdxLt, hIdxEq⟩
    let i : Fin m := ⟨idx, lt_of_lt_of_le hIdxLt hLenLe⟩
    have hpDie : p ∈ alive.filter (fun q ↦ ¬ decide (∃ P' ∈ M, P' ⊆ clauseOf q)) := by
      exact Finset.mem_filter.mpr ⟨hpAlive, fun hd ↦ hStay (of_decide_eq_true hd)⟩
    have hUnionSub : clauseOf p ∪ M[i.val]'hIdxLt ⊆ O := by
      rw [hIdxEq]
      exact Finset.union_subset hpSubO hPSubO
    have hCardLe : (clauseOf p ∪ M[i.val]'hIdxLt).card ≤ h :=
      le_trans (Finset.card_le_card hUnionSub) hO
    have hChildIn : i :: p ∈ (expandUnionPhaseTree m h M alive clauseOf).1 := by
      refine Finset.mem_union_right _ ?_
      refine Finset.mem_biUnion.mpr ⟨p, hpDie, ?_⟩
      refine Finset.mem_image.mpr ⟨i, ?_, rfl⟩
      rw [Finset.mem_filter]
      refine ⟨Finset.mem_filter.mpr ⟨Finset.mem_univ _, hIdxLt⟩, ?_⟩
      have hi : i.val < M.length := hIdxLt
      simpa only [hi, ↓reduceDIte] using hCardLe
    have hChildClause :
        (expandUnionPhaseTree m h M alive clauseOf).2.2 (i :: p) =
          clauseOf p ∪ M[i.val]'hIdxLt := by
      change (if p ∈ alive.filter (fun q ↦ ¬ decide (∃ P' ∈ M, P' ⊆ clauseOf q)) then
        if hi' : i.val < M.length then clauseOf p ∪ M[i.val]'hi' else _
      else _) = _
      have hi : i.val < M.length := hIdxLt
      simp only [hpDie, hi, ↓reduceIte, ↓reduceDIte]
    exact ⟨i :: p, hChildIn, by rwa [hChildClause]⟩

/-- Multi-step revision-free completeness over an entire sequence of menus `menus` in a phase
prefix (Theorem 2H(5)). -/
def foldMenusUnionTree {Clause : Type*} [DecidableEq Clause]
    (m h : ℕ) :
    List (List (Finset Clause)) →
      Finset (List (Fin m)) → Finset (List (Fin m)) → (List (Fin m) → Finset Clause) →
      Finset (List (Fin m)) × Finset (List (Fin m)) × (List (Fin m) → Finset Clause)
  | [], alive, born, clauseOf => (alive, born, clauseOf)
  | M :: rest, alive, born, clauseOf =>
    let step := expandUnionPhaseTree m h M alive clauseOf
    foldMenusUnionTree m h rest step.1 (born ∪ step.2.1) step.2.2

theorem unionPhaseTree_static_O_list_complete {Clause : Type*} [DecidableEq Clause]
    {m s_min h : ℕ}
    (M₀ : List (Finset Clause))
    (menus : List (List (Finset Clause)))
    (O : Finset Clause) (hO : O.card ≤ h)
    (hM₀Valid : M₀.length ≤ m ∧ ∀ P ∈ M₀, s_min ≤ P.card ∧ P.card ≤ h)
    (hMenusValid : ∀ M ∈ menus, M.length ≤ m ∧ ∀ P ∈ M, s_min ≤ P.card ∧ P.card ≤ h)
    (hSat₀ : ∃ P₀ ∈ M₀, P₀ ⊆ O)
    (hSatRest : ∀ M ∈ menus, ∃ P ∈ M, P ⊆ O) :
    let init := initUnionPhaseTree m M₀
    let finTree := foldMenusUnionTree m h menus init.1 init.1 init.2
    ∃ p ∈ finTree.1, finTree.2.2 p ⊆ O := by
  dsimp only
  have hInitInv := (initUnionPhaseTree_invariant (m := m) (s_min := s_min) (h := h)
    (invCum := ∅) (M := M₀)
    (fun P hP ↦ ⟨(hM₀Valid.2 P hP).1, (hM₀Valid.2 P hP).2, Finset.disjoint_empty_right P⟩)).1
  have hInitEx := unionPhaseTree_static_O_init_complete hM₀Valid.1 hSat₀
  suffices hLoop :
      ∀ (ms : List (List (Finset Clause)))
        (alive born : Finset (List (Fin m)))
        (clauseOf : List (Fin m) → Finset Clause),
        (∀ M ∈ ms, M.length ≤ m ∧ ∀ P ∈ M, s_min ≤ P.card ∧ P.card ≤ h) →
        (∀ M ∈ ms, ∃ P ∈ M, P ⊆ O) →
        PhaseTreeInvariant m s_min h ∅ alive born clauseOf →
        (∃ p ∈ alive, clauseOf p ⊆ O) →
        let res := foldMenusUnionTree m h ms alive born clauseOf
        ∃ p ∈ res.1, res.2.2 p ⊆ O by
    exact hLoop menus _ _ _ hMenusValid hSatRest hInitInv hInitEx
  intro ms
  induction ms with
  | nil =>
    intro _ _ _ _ _ _ hEx
    exact hEx
  | cons M rest ih =>
    intro alive born clauseOf hMV hMS hInv hEx
    have hM1 := hMV M List.mem_cons_self
    have hS1 := hMS M List.mem_cons_self
    have hPres := expandUnionPhaseTree_preserves_invariant (m := m) (s_min := s_min) (h := h)
      (invCum := ∅) (M := M)
      (fun P hP ↦ ⟨(hM1.2 P hP).1, (hM1.2 P hP).2, Finset.disjoint_empty_right P⟩) hInv
    have hNextEx := unionPhaseTree_static_O_step_complete hO hM1.1 hS1 hInv hEx
    exact ih _ _ _
      (fun M' hM' ↦ hMV M' (List.mem_cons_of_mem M hM'))
      (fun M' hM' ↦ hMS M' (List.mem_cons_of_mem M hM'))
      hPres.2.2.1 hNextEx

/-- Runtime state of the online phase union-tree algorithm `Alg_UnionSurv` with cache capacity
`k ≥ h`. -/
structure AlgUnionSurvState (Clause : Type*) (m : ℕ) where
  cache : Finset Clause
  phaseCount : ℕ
  lastPhaseStart : ℕ
  alive : Finset (List (Fin m))
  born : Finset (List (Fin m))
  visited : Finset (List (Fin m))
  clauseOf : List (Fin m) → Finset Clause
  curLeaf : List (Fin m)
  totalLoads : ℕ

/-- Initial empty state of `Alg_UnionSurv` prior to step `0`. -/
def initAlgUnionSurvState (Clause : Type*) (m : ℕ) : AlgUnionSurvState Clause m where
  cache := ∅
  phaseCount := 0
  lastPhaseStart := 0
  alive := ∅
  born := ∅
  visited := ∅
  clauseOf := fun _ ↦ ∅
  curLeaf := []
  totalLoads := 0

/-- Single-step online transition of `Alg_UnionSurv` at step index `tIdx`, tracking physical cache
loads `(cache_{t+1} \ cache_t).card`! -/
noncomputable def stepAlgUnionSurv {Clause : Type*} [DecidableEq Clause]
    (m h : ℕ) (tIdx : ℕ) (ev : ProofMenuEvent Clause)
    (st : AlgUnionSurvState Clause m) : AlgUnionSurvState Clause m :=
  match ev with
  | .revision inv =>
    { st with
      cache := st.cache \ inv
      alive := st.alive.filter (fun p ↦ Disjoint (st.clauseOf p) inv) }
  | .menu M =>
    let exp := expandUnionPhaseTree m h M st.alive st.clauseOf
    if hNE : exp.1.Nonempty then
      if st.curLeaf ∈ exp.1 then
        { st with
          alive := exp.1
          born := st.born ∪ exp.2.1
          clauseOf := exp.2.2 }
      else
        let nextLeaf := hNE.choose
        let nextCache := exp.2.2 nextLeaf
        { st with
          cache := nextCache
          alive := exp.1
          born := st.born ∪ exp.2.1
          visited := insert nextLeaf st.visited
          clauseOf := exp.2.2
          curLeaf := nextLeaf
          totalLoads := st.totalLoads + (nextCache \ st.cache).card }
    else
      let init := initUnionPhaseTree m M
      if hInitNE : init.1.Nonempty then
        let firstLeaf := hInitNE.choose
        let nextCache := init.2 firstLeaf
        { cache := nextCache
          phaseCount := st.phaseCount + 1
          lastPhaseStart := tIdx
          alive := init.1
          born := init.1
          visited := {firstLeaf}
          clauseOf := init.2
          curLeaf := firstLeaf
          totalLoads := st.totalLoads + (nextCache \ st.cache).card }
      else
        st

lemma stepAlgUnionSurv_totalLoads_eq {Clause : Type*} [DecidableEq Clause]
    (m h tIdx : ℕ) (ev : ProofMenuEvent Clause) (st : AlgUnionSurvState Clause m) :
    (stepAlgUnionSurv m h tIdx ev st).totalLoads =
      st.totalLoads + ((stepAlgUnionSurv m h tIdx ev st).cache \ st.cache).card := by
  cases ev with
  | revision inv =>
    dsimp [stepAlgUnionSurv]
    have hEmp : (st.cache \ inv) \ st.cache = ∅ := by
      ext x; simp
    rw [hEmp, Finset.card_empty, add_zero]
  | menu M =>
    dsimp [stepAlgUnionSurv]
    split_ifs with h₁ h₂ h₃ <;> simp

/-- Run `Alg_UnionSurv` across the first `n ≤ T` events of `stream`. -/
noncomputable def runAlgUnionSurvPrefix {Clause : Type*} [DecidableEq Clause] {T : ℕ}
    (m h : ℕ) (stream : Fin T → ProofMenuEvent Clause) :
    (n : ℕ) → (n ≤ T) → AlgUnionSurvState Clause m
  | 0, _ => initAlgUnionSurvState Clause m
  | n + 1, hn =>
    stepAlgUnionSurv m h n (stream ⟨n, hn⟩)
      (runAlgUnionSurvPrefix m h stream n (Nat.le_of_succ_le hn))

/-- Complete online execution result of `Alg_UnionSurv` over all `T` events. -/
noncomputable def runAlgUnionSurv {Clause : Type*} [DecidableEq Clause] {T : ℕ}
    (m h : ℕ) (stream : Fin T → ProofMenuEvent Clause) : AlgUnionSurvState Clause m :=
  runAlgUnionSurvPrefix m h stream T (le_refl T)

/-- `totalLoads` recorded by `runAlgUnionSurv` equals the exact sum of physical step cache loads
`∑ t : Fin T, (C_{t+1} \ C_t).card` starting from `C_0 = ∅`. -/
theorem runAlgUnionSurv_totalLoads_eq_physical_loads
    {Clause : Type*} [DecidableEq Clause] {T : ℕ}
    (m h : ℕ) (stream : Fin T → ProofMenuEvent Clause) :
    (runAlgUnionSurv m h stream).totalLoads =
      ∑ t : Fin T,
        ((runAlgUnionSurvPrefix m h stream (t.val + 1) t.isLt).cache \
          (runAlgUnionSurvPrefix m h stream t.val (Nat.le_of_lt t.isLt)).cache).card := by
  unfold runAlgUnionSurv
  suffices hAux : ∀ (n : ℕ) (hn : n ≤ T),
      (runAlgUnionSurvPrefix m h stream n hn).totalLoads =
        ∑ t ∈ Finset.univ.filter (fun t : Fin T ↦ t.val < n),
          ((runAlgUnionSurvPrefix m h stream (t.val + 1) t.isLt).cache \
            (runAlgUnionSurvPrefix m h stream t.val (Nat.le_of_lt t.isLt)).cache).card by
    rw [hAux T (le_refl T)]
    refine Finset.sum_congr ?_ (fun _ _ ↦ rfl)
    ext t; simp
  intro n
  induction n with
  | zero =>
    intro hn
    have hEmp : Finset.univ.filter (fun t : Fin T ↦ t.val < 0) = ∅ := by
      ext t; simp
    rw [hEmp, Finset.sum_empty]
    rfl
  | succ n' ih =>
    intro hn
    have hn' : n' ≤ T := Nat.le_of_succ_le hn
    have hFilterEq :
        Finset.univ.filter (fun t : Fin T ↦ t.val < n' + 1) =
          insert (⟨n', hn⟩ : Fin T)
            (Finset.univ.filter (fun t : Fin T ↦ t.val < n')) := by
      ext t
      simp only [Finset.mem_filter, Finset.mem_univ, true_and, Finset.mem_insert]
      constructor
      · intro hlt
        by_cases hEq : t.val = n'
        · exact Or.inl (Fin.ext hEq)
        · exact Or.inr (by omega)
      · rintro (rfl | hlt)
        · exact Nat.lt_succ_self n'
        · exact Nat.lt_succ_of_lt hlt
    have hNotMem : (⟨n', hn⟩ : Fin T) ∉ Finset.univ.filter (fun t : Fin T ↦ t.val < n') := by
      simp
    rw [hFilterEq, Finset.sum_insert hNotMem, ← ih hn']
    change (stepAlgUnionSurv m h n' (stream ⟨n', hn⟩)
      (runAlgUnionSurvPrefix m h stream n' hn')).totalLoads = _
    rw [stepAlgUnionSurv_totalLoads_eq, Nat.add_comm]
    rfl

/-- **Standalone Disjoint Half-Open Interval `(t_r, t_{r+1}]` Lower Bound on Joint Offline `OPT(h)`**:
if `t_r < t_{r+1} < T`, `(t_r, t_{r+1}]` contains no `.revision` events, any static `|O| ≤ h`
satisfying `[t_r, t_{r+1})` yields an alive leaf `U ⊆ O` entering step `t_{r+1}`, and step `t_{r+1}`
is a `.menu M_{t_{r+1}}` event on which `expandUnionPhaseTree` exhausts (`nextAlive = ∅`), then
`OPT(h)` MUST incur `≥ 1` load in the half-open interval `(t_r, t_{r+1}]`! -/
theorem offline_opt_half_open_interval_load_pos
    {Clause : Type*} [DecidableEq Clause] {T m s_min h : ℕ}
    {stream : Fin T → ProofMenuEvent Clause}
    (opt : OfflineJointCacheExec h stream)
    {t_r t_next : ℕ} (ht_lt : t_r < t_next) (ht_next : t_next < T)
    {M_next : List (Finset Clause)}
    (hNextMenu : stream ⟨t_next, ht_next⟩ = .menu M_next)
    (hNextLen : M_next.length ≤ m)
    (_hNoRev : ∀ τ : Fin T, t_r < τ.val → τ.val ≤ t_next →
      isRevisionEvent (stream τ) = false)
    {alive born : Finset (List (Fin m))}
    {clauseOf : List (Fin m) → Finset Clause}
    (hTreeInv : PhaseTreeInvariant m s_min h (cumInvalidatedClauses stream t_next)
      alive born clauseOf)
    (hCompletePrefix : ∀ O : Finset Clause, O.card ≤ h →
      (∀ (τ : Fin T) (M : List (Finset Clause)),
        t_r ≤ τ.val → τ.val < t_next → stream τ = .menu M → ∃ P ∈ M, P ⊆ O) →
      ∃ p ∈ alive, clauseOf p ⊆ O)
    (hExhaust : (expandUnionPhaseTree m h M_next alive clauseOf).1 = ∅) :
    1 ≤ ∑ τ ∈ Finset.univ.filter (fun τ : Fin T ↦ t_r < τ.val ∧ τ.val ≤ t_next),
      opt.stepLoads τ := by
  by_contra hZero
  have hSum0 :
      (∑ τ ∈ Finset.univ.filter (fun τ : Fin T ↦ t_r < τ.val ∧ τ.val ≤ t_next),
        opt.stepLoads τ) = 0 := by omega
  have hEach0 : ∀ τ : Fin T, t_r < τ.val → τ.val ≤ t_next → opt.stepLoads τ = 0 := by
    intro τ h1 h2
    have hMem : τ ∈ Finset.univ.filter (fun x : Fin T ↦ t_r < x.val ∧ x.val ≤ t_next) := by
      simp [h1, h2]
    exact (Finset.sum_eq_zero_iff.mp hSum0) τ hMem
  let t_r_fin : Fin T := ⟨t_r, lt_trans ht_lt ht_next⟩
  let O : Finset Clause := opt.cache t_r_fin.succ
  have hOCard : O.card ≤ h := opt.hCap t_r_fin.succ
  have hCacheSubO : ∀ (u : ℕ) (hu : u < T), t_r ≤ u → u ≤ t_next →
      opt.cache (⟨u, hu⟩ : Fin T).succ ⊆ O := by
    intro u hu hge hle
    obtain ⟨d, rfl⟩ : ∃ d, u = t_r + d := ⟨u - t_r, by omega⟩
    induction d with
    | zero =>
      intro x hx; exact hx
    | succ d' ih =>
      have hPrevLt : t_r + d' < T := by omega
      have hSubPrev := ih hPrevLt (by omega) (by omega)
      have hLoad0 : opt.stepLoads ⟨t_r + (d' + 1), hu⟩ = 0 :=
        hEach0 ⟨t_r + (d' + 1), hu⟩ (by change t_r < t_r + (d' + 1); omega) hle
      unfold OfflineJointCacheExec.stepLoads at hLoad0
      have hDiffEmp :
          opt.cache (⟨t_r + (d' + 1), hu⟩ : Fin T).succ \
            opt.cache (⟨t_r + (d' + 1), hu⟩ : Fin T).castSucc = ∅ :=
        Finset.card_eq_zero.mp hLoad0
      have hStepSub :
          opt.cache (⟨t_r + (d' + 1), hu⟩ : Fin T).succ ⊆
            opt.cache (⟨t_r + d', hPrevLt⟩ : Fin T).succ := by
        have hIdxEq :
            (⟨t_r + (d' + 1), hu⟩ : Fin T).castSucc = (⟨t_r + d', hPrevLt⟩ : Fin T).succ := by
          ext; dsimp; omega
        rw [← hIdxEq]
        exact Finset.sdiff_eq_empty_iff_subset.mp hDiffEmp
      exact hStepSub.trans hSubPrev
  have hOSatPrefix : ∀ (τ : Fin T) (M : List (Finset Clause)),
      t_r ≤ τ.val → τ.val < t_next → stream τ = .menu M → ∃ P ∈ M, P ⊆ O := by
    intro τ M h1 h2 hEv
    rcases opt.hServe τ M hEv with ⟨P, hPMem, hPSub⟩
    exact ⟨P, hPMem, hPSub.trans (hCacheSubO τ.val τ.isLt h1 (by omega))⟩
  have hAliveBefore : ∃ p ∈ alive, clauseOf p ⊆ O := hCompletePrefix O hOCard hOSatPrefix
  have hOSatNext : ∃ P ∈ M_next, P ⊆ O := by
    rcases opt.hServe ⟨t_next, ht_next⟩ M_next hNextMenu with ⟨P, hPMem, hPSub⟩
    exact ⟨P, hPMem, hPSub.trans (hCacheSubO t_next ht_next (by omega) (le_refl _))⟩
  rcases unionPhaseTree_static_O_step_complete hOCard hNextLen hOSatNext hTreeInv hAliveBefore with
    ⟨p', hp'Mem, _⟩
  rw [hExhaust] at hp'Mem
  exact Finset.notMem_empty p' hp'Mem

/-- Inductive execution invariant of `Alg_UnionSurv` after `n ≤ T` steps. -/
structure AlgUnionSurvPrefixInvariant {Clause : Type*} [DecidableEq Clause] {T : ℕ}
    (m s_min h k : ℕ) (stream : Fin T → ProofMenuEvent Clause)
    (opt : OfflineJointCacheExec h stream)
    (n : ℕ) (hn : n ≤ T) (st : AlgUnionSurvState Clause m) : Prop where
  hCacheCap : st.cache.card ≤ h ∧ st.cache.card ≤ k
  hCacheDisjInv : Disjoint st.cache (cumInvalidatedClauses stream n)
  hTreeInv : PhaseTreeInvariant m s_min h (cumInvalidatedClauses stream n)
    st.alive st.born st.clauseOf
  hZeroPhase : st.phaseCount = 0 →
    st.alive = ∅ ∧ st.born = ∅ ∧ st.visited = ∅ ∧ st.totalLoads = 0 ∧
      (∀ τ : Fin T, τ.val < n → isRevisionEvent (stream τ) = true)
  hPosPhase : 1 ≤ st.phaseCount →
    let N_tree := ∑ d ∈ Finset.Icc 1 (h - s_min + 1), m ^ d
    st.curLeaf ∈ st.visited ∧
      st.visited ⊆ st.born ∧
      (∀ v ∈ st.visited, v ≠ st.curLeaf → v ∉ st.alive) ∧
      (st.curLeaf ∈ st.alive → st.clauseOf st.curLeaf ⊆ st.cache) ∧
      st.visited.card ≤ N_tree ∧
      st.totalLoads ≤ (st.phaseCount - 1) * (h * N_tree) + h * st.visited.card ∧
      st.lastPhaseStart < n ∧
      ((∀ τ : Fin T, st.lastPhaseStart < τ.val → τ.val < n →
        isRevisionEvent (stream τ) = false) →
        ∀ O : Finset Clause, O.card ≤ h →
          (∀ (τ : Fin T) (M : List (Finset Clause)),
            st.lastPhaseStart ≤ τ.val → τ.val < n → stream τ = .menu M →
              ∃ P ∈ M, P ⊆ O) →
          ∃ p ∈ st.alive, st.clauseOf p ⊆ O) ∧
      st.phaseCount ≤
        (∑ τ ∈ Finset.univ.filter (fun τ : Fin T ↦ τ.val ≤ st.lastPhaseStart),
          opt.stepLoads τ) +
        (Finset.univ.filter (fun τ : Fin T ↦
          τ.val ≤ st.lastPhaseStart ∧ isRevisionEvent (stream τ) = true)).card

lemma stepAlgUnionSurv_serves_menu
    {Clause : Type*} [DecidableEq Clause] {T m s_min h k n : ℕ}
    {stream : Fin T → ProofMenuEvent Clause}
    (hStream : ValidConjunctiveMenuStream m s_min h k stream)
    (opt : OfflineJointCacheExec h stream) (hn : n ≤ T)
    (st : AlgUnionSurvState Clause m)
    (hInv : AlgUnionSurvPrefixInvariant m s_min h k stream opt n hn st)
    (hnLt : n < T) (M : List (Finset Clause))
    (hEv : stream ⟨n, hnLt⟩ = .menu M) :
    ∃ P ∈ M, P ⊆ (stepAlgUnionSurv m h n (stream ⟨n, hnLt⟩) st).cache := by
  have hMenuProps := hStream.hMenus ⟨n, hnLt⟩ M hEv
  let exp := expandUnionPhaseTree m h M st.alive st.clauseOf
  have hPres := expandUnionPhaseTree_preserves_invariant
    (m := m) (s_min := s_min) (h := h)
    (invCum := cumInvalidatedClauses stream n) (M := M)
    hMenuProps.2.2 hInv.hTreeInv
  by_cases hNE : exp.1.Nonempty
  · by_cases hCurStay : st.curLeaf ∈ exp.1
    · have hPos : 1 ≤ st.phaseCount := by
        by_contra hZ
        have hA0 := (hInv.hZeroPhase (by omega)).1
        have hEmp : exp.1 = ∅ := by
          dsimp [exp]
          rw [hA0]
          simp [expandUnionPhaseTree]
        rw [hEmp] at hNE
        exact Finset.not_nonempty_empty hNE
      obtain ⟨hCurVis, hVSub, _, hCurSub, _, _, _, _, _⟩ := hInv.hPosPhase hPos
      have hCurBorn : st.curLeaf ∈ st.born := hVSub hCurVis
      obtain ⟨P, hPMem, hPSub⟩ := hPres.2.2.2 st.curLeaf hCurStay
      rw [hPres.2.1 st.curLeaf hCurBorn] at hPSub
      have hCurAlive : st.curLeaf ∈ st.alive := by
        obtain hS | hSp := Finset.mem_union.mp hCurStay
        · exact (Finset.mem_filter.mp hS).1
        · exact (Finset.disjoint_left.mp hPres.1 hSp hCurBorn).elim
      have hStEq : (stepAlgUnionSurv m h n (stream ⟨n, hnLt⟩) st).cache = st.cache := by
        rw [hEv]
        simp [stepAlgUnionSurv, exp, hNE, hCurStay]
      rw [hStEq]
      exact ⟨P, hPMem, hPSub.trans (hCurSub hCurAlive)⟩
    · have hStEq : (stepAlgUnionSurv m h n (stream ⟨n, hnLt⟩) st).cache =
          exp.2.2 hNE.choose := by
        rw [hEv]
        simp [stepAlgUnionSurv, exp, hNE, hCurStay]
      rw [hStEq]
      exact hPres.2.2.2 hNE.choose hNE.choose_spec
  · let init := initUnionPhaseTree m M
    have hInitProp := initUnionPhaseTree_invariant (m := m) (s_min := s_min) (h := h)
      (invCum := cumInvalidatedClauses stream n) (M := M) hMenuProps.2.2
    have hInitNE : init.1.Nonempty := by
      have h0ltM : 0 < M.length := hMenuProps.1
      have h0ltm : 0 < m := hStream.hm
      refine ⟨[⟨0, h0ltm⟩], Finset.mem_image.mpr ⟨⟨0, h0ltm⟩, ?_, rfl⟩⟩
      simp [h0ltM]
    have hStEq : (stepAlgUnionSurv m h n (stream ⟨n, hnLt⟩) st).cache =
        init.2 hInitNE.choose := by
      rw [hEv]
      simp [stepAlgUnionSurv, exp, hNE, init, hInitNE]
    rw [hStEq]
    exact hInitProp.2 hInitNE.choose hInitNE.choose_spec

lemma runAlgUnionSurvPrefix_invariant_and_valid
    {Clause : Type*} [DecidableEq Clause] {T m s_min h k : ℕ}
    {stream : Fin T → ProofMenuEvent Clause}
    (hStream : ValidConjunctiveMenuStream m s_min h k stream)
    (opt : OfflineJointCacheExec h stream) :
    ∀ (n : ℕ) (hn : n ≤ T),
      AlgUnionSurvPrefixInvariant m s_min h k stream opt n hn
        (runAlgUnionSurvPrefix m h stream n hn) ∧
      (∀ (hn' : n < T) (M : List (Finset Clause)),
        stream ⟨n, hn'⟩ = .menu M →
          ∃ P ∈ M, P ⊆ (runAlgUnionSurvPrefix m h stream (n + 1) hn').cache)
  | 0, _ => by
    refine ⟨{
      hCacheCap := ⟨Nat.zero_le _, Nat.zero_le _⟩
      hCacheDisjInv := by simp [cumInvalidatedClauses]
      hTreeInv := {
        hAliveSub := fun _ h ↦ h
        hBornNonemptyPath := fun _ hp ↦ by simp [runAlgUnionSurvPrefix, initAlgUnionSurvState] at hp
        hBornCardLower := fun _ hp ↦ by simp [runAlgUnionSurvPrefix, initAlgUnionSurvState] at hp
        hBornCardUpper := fun _ hp ↦ by simp [runAlgUnionSurvPrefix, initAlgUnionSurvState] at hp
        hAliveDisjInv := fun _ hp ↦ by simp [runAlgUnionSurvPrefix, initAlgUnionSurvState] at hp
        hSuffixDead := fun _ hp ↦ by simp [runAlgUnionSurvPrefix, initAlgUnionSurvState] at hp
      }
      hZeroPhase := fun _ ↦ ⟨rfl, rfl, rfl, rfl, fun _ hτ ↦ absurd hτ (Nat.not_lt_zero _)⟩
      hPosPhase := fun hPos ↦ by simp [runAlgUnionSurvPrefix, initAlgUnionSurvState] at hPos
    }, ?_⟩
    intro hn' M hEv
    let st1 := runAlgUnionSurvPrefix m h stream 1 hn'
    change ∃ P ∈ M, P ⊆ st1.cache
    have hMenuProps := hStream.hMenus ⟨0, hn'⟩ M hEv
    have hEmpExp :
        (expandUnionPhaseTree m h M (∅ : Finset (List (Fin m))) (fun _ ↦ ∅)).1 = ∅ := by
      simp [expandUnionPhaseTree]
    have hInitProp := initUnionPhaseTree_invariant (m := m) (s_min := s_min) (h := h)
      (invCum := ∅) (M := M)
      (fun P hP ↦ ⟨(hMenuProps.2.2 P hP).1, (hMenuProps.2.2 P hP).2.1,
        Finset.disjoint_empty_right P⟩)
    have hInitNE : (initUnionPhaseTree m M).1.Nonempty := by
      have h0ltM : 0 < M.length := hMenuProps.1
      have h0ltm : 0 < m := hStream.hm
      refine ⟨[⟨0, h0ltm⟩], Finset.mem_image.mpr ⟨⟨0, h0ltm⟩, ?_, rfl⟩⟩
      simp [h0ltM]
    dsimp [st1, runAlgUnionSurvPrefix, stepAlgUnionSurv, initAlgUnionSurvState]
    rw [hEv]
    dsimp only
    have hNotNE : ¬ (expandUnionPhaseTree m h M ∅ (fun _ ↦ ∅)).1.Nonempty := by
      rw [hEmpExp]; simp
    simp only [hNotNE, ↓reduceDIte, hInitNE]
    exact hInitProp.2 hInitNE.choose hInitNE.choose_spec
  | n + 1, hn => by
    have hnLt : n < T := hn
    have hnLe : n ≤ T := Nat.le_of_lt hnLt
    rcases runAlgUnionSurvPrefix_invariant_and_valid hStream opt n hnLe with ⟨hInvPrev, _⟩
    let st := runAlgUnionSurvPrefix m h stream n hnLe
    change AlgUnionSurvPrefixInvariant m s_min h k stream opt n hnLe st at hInvPrev
    let stNext := stepAlgUnionSurv m h n (stream ⟨n, hnLt⟩) st
    have hStepInv : AlgUnionSurvPrefixInvariant m s_min h k stream opt (n + 1) hn stNext := by
      cases hEv : stream ⟨n, hnLt⟩ with
      | revision inv =>
        have hCumNext :
            cumInvalidatedClauses stream (n + 1) = cumInvalidatedClauses stream n ∪ inv := by
          simp [cumInvalidatedClauses, hnLt, hEv]
        have hStNextEq :
            stNext = { st with
              cache := st.cache \ inv
              alive := st.alive.filter (fun p ↦ Disjoint (st.clauseOf p) inv) } := by
          dsimp [stNext, stepAlgUnionSurv]
          rw [hEv]
        rw [hStNextEq]
        refine {
          hCacheCap := ⟨le_trans (Finset.card_le_card Finset.sdiff_subset) hInvPrev.hCacheCap.1,
            le_trans (Finset.card_le_card Finset.sdiff_subset) hInvPrev.hCacheCap.2⟩
          hCacheDisjInv := by
            rw [hCumNext, Finset.disjoint_union_right]
            exact ⟨Finset.disjoint_of_subset_left Finset.sdiff_subset hInvPrev.hCacheDisjInv,
              Finset.sdiff_disjoint⟩
          hTreeInv := {
            hAliveSub := fun _ hp ↦ hInvPrev.hTreeInv.hAliveSub (Finset.mem_filter.mp hp).1
            hBornNonemptyPath := hInvPrev.hTreeInv.hBornNonemptyPath
            hBornCardLower := hInvPrev.hTreeInv.hBornCardLower
            hBornCardUpper := hInvPrev.hTreeInv.hBornCardUpper
            hAliveDisjInv := fun p hp ↦ by
              rw [hCumNext, Finset.disjoint_union_right]
              rcases Finset.mem_filter.mp hp with ⟨hpA, hpD⟩
              exact ⟨hInvPrev.hTreeInv.hAliveDisjInv p hpA, hpD⟩
            hSuffixDead := fun q hq a haNil hSuf haF ↦
              hInvPrev.hTreeInv.hSuffixDead q hq a haNil hSuf (Finset.mem_filter.mp haF).1
          }
          hZeroPhase := fun hZ ↦ by
            rcases hInvPrev.hZeroPhase hZ with ⟨hA, hB, hV, hL, hAllRev⟩
            refine ⟨by simp [hA], hB, hV, hL, ?_⟩
            intro τ hτ
            by_cases hτn : τ.val < n
            · exact hAllRev τ hτn
            · have hEq : τ = ⟨n, hnLt⟩ := Fin.ext (by (dsimp only at *); omega)
              rw [hEq, hEv]; rfl
          hPosPhase := fun hPos ↦ by
            rcases hInvPrev.hPosPhase hPos with
              ⟨hCurVis, hVSub, hVDead, hCurSub, hVCard, hLoads, hLastLt, _, hOptLB⟩
            refine ⟨hCurVis, hVSub, ?_, ?_, hVCard, hLoads, by (dsimp only at *); omega, ?_, hOptLB⟩
            · intro v hv hne hvF
              exact hVDead v hv hne (Finset.mem_filter.mp hvF).1
            · intro hCurF
              rcases Finset.mem_filter.mp hCurF with ⟨hCurA, hCurD⟩
              have hSub := hCurSub hCurA
              intro x hx
              exact Finset.mem_sdiff.mpr ⟨hSub hx, Finset.disjoint_left.mp hCurD hx⟩
            · intro hNoRev
              exfalso
              have hFalse := hNoRev ⟨n, hnLt⟩ hLastLt (Nat.lt_succ_self n)
              rw [hEv] at hFalse
              simp [isRevisionEvent] at hFalse
        }
      | menu M =>
        have hCumNext : cumInvalidatedClauses stream (n + 1) = cumInvalidatedClauses stream n := by
          simp [cumInvalidatedClauses, hnLt, hEv]
        have hMenuProps := hStream.hMenus ⟨n, hnLt⟩ M hEv
        let exp := expandUnionPhaseTree m h M st.alive st.clauseOf
        have hPres := expandUnionPhaseTree_preserves_invariant
          (m := m) (s_min := s_min) (h := h)
          (invCum := cumInvalidatedClauses stream n) (M := M)
          hMenuProps.2.2 hInvPrev.hTreeInv
        by_cases hNE : exp.1.Nonempty
        · have hPosPrev : 1 ≤ st.phaseCount := by
            by_contra hZeroP
            have hZ0 : st.phaseCount = 0 := by (dsimp only at *); omega
            have hA0 := (hInvPrev.hZeroPhase hZ0).1
            have hExpEmp : exp.1 = ∅ := by
              dsimp [exp]; rw [hA0]; simp [expandUnionPhaseTree]
            rw [hExpEmp] at hNE
            exact Finset.not_nonempty_empty hNE
          rcases hInvPrev.hPosPhase hPosPrev with
            ⟨hCurVis, hVSub, hVDead, hCurSub, hVCard, hLoads, hLastLt, hComp, hOptLB⟩
          let N_tree := ∑ d ∈ Finset.Icc 1 (h - s_min + 1), m ^ d
          have hCompNext :
              (∀ τ : Fin T, st.lastPhaseStart < τ.val → τ.val < n + 1 →
                isRevisionEvent (stream τ) = false) →
              ∀ O : Finset Clause, O.card ≤ h →
                (∀ (τ : Fin T) (M' : List (Finset Clause)),
                  st.lastPhaseStart ≤ τ.val → τ.val < n + 1 → stream τ = .menu M' →
                    ∃ P ∈ M', P ⊆ O) →
                ∃ p ∈ exp.1, exp.2.2 p ⊆ O := by
            intro hNoRev O hOCard hOSat
            have hPrevEx := hComp
              (fun τ h1 h2 ↦ hNoRev τ h1 (Nat.lt_succ_of_lt h2))
              O hOCard
              (fun τ M' h1 h2 hM' ↦ hOSat τ M' h1 (Nat.lt_succ_of_lt h2) hM')
            have hSatN := hOSat ⟨n, hnLt⟩ M (le_of_lt hLastLt) (Nat.lt_succ_self n) hEv
            exact unionPhaseTree_static_O_step_complete hOCard hMenuProps.2.1 hSatN
              hInvPrev.hTreeInv hPrevEx
          by_cases hCurStay : st.curLeaf ∈ exp.1
          · have hStNextEq :
                stNext = { st with
                  alive := exp.1
                  born := st.born ∪ exp.2.1
                  clauseOf := exp.2.2 } := by
              dsimp [stNext, stepAlgUnionSurv]
              rw [hEv]
              dsimp only
              simp [exp, hNE, hCurStay]
            rw [hStNextEq]
            have hCurBorn : st.curLeaf ∈ st.born := hVSub hCurVis
            refine {
              hCacheCap := hInvPrev.hCacheCap
              hCacheDisjInv := by rw [hCumNext]; exact hInvPrev.hCacheDisjInv
              hTreeInv := by rw [hCumNext]; exact hPres.2.2.1
              hZeroPhase := fun hZ ↦ absurd hZ (by (dsimp only at *); omega)
              hPosPhase := fun _ ↦ by
                refine ⟨hCurVis, hVSub.trans Finset.subset_union_left, ?_, ?_, hVCard, hLoads,
                  by (dsimp only at *); omega, hCompNext, hOptLB⟩
                · intro v hv hne hvExp
                  have hvBorn : v ∈ st.born := hVSub hv
                  have hvNotSpawn : v ∉ exp.2.1 :=
                    Finset.disjoint_right.mp hPres.1 hvBorn
                  rcases Finset.mem_union.mp hvExp with hvStay | hvSpawn
                  · exact hVDead v hv hne (Finset.mem_filter.mp hvStay).1
                  · exact hvNotSpawn hvSpawn
                · intro _
                  dsimp only
                  rw [hPres.2.1 st.curLeaf hCurBorn]
                  rcases Finset.mem_union.mp hCurStay with hS | hSp
                  · exact hCurSub (Finset.mem_filter.mp hS).1
                  · exact absurd hCurBorn (Finset.disjoint_left.mp hPres.1 hSp)
            }
          · let nextLeaf := hNE.choose
            have hNextMem : nextLeaf ∈ exp.1 := hNE.choose_spec
            let nextCache := exp.2.2 nextLeaf
            have hStNextEq :
                stNext = { st with
                  cache := nextCache
                  alive := exp.1
                  born := st.born ∪ exp.2.1
                  visited := insert nextLeaf st.visited
                  clauseOf := exp.2.2
                  curLeaf := nextLeaf
                  totalLoads := st.totalLoads + (nextCache \ st.cache).card } := by
              dsimp [stNext, stepAlgUnionSurv]
              rw [hEv]
              dsimp only
              simp [exp, hNE, hCurStay, nextLeaf, nextCache]
            rw [hStNextEq]
            have hNextBorn : nextLeaf ∈ st.born ∪ exp.2.1 := hPres.2.2.1.hAliveSub hNextMem
            have hNextCardH : nextCache.card ≤ h :=
              hPres.2.2.1.hBornCardUpper nextLeaf hNextBorn
            have hNotVisited : nextLeaf ∉ st.visited := by
              intro hv
              by_cases hEqCur : nextLeaf = st.curLeaf
              · rw [← hEqCur] at hCurStay
                exact hCurStay hNextMem
              · have hvNotAlive := hVDead nextLeaf hv hEqCur
                have hvBorn : nextLeaf ∈ st.born := hVSub hv
                rcases Finset.mem_union.mp hNextMem with hS | hSp
                · exact hvNotAlive (Finset.mem_filter.mp hS).1
                · exact Finset.disjoint_left.mp hPres.1 hSp hvBorn
            have hVisSub : insert nextLeaf st.visited ⊆ st.born ∪ exp.2.1 :=
              Finset.insert_subset_iff.mpr ⟨hNextBorn, hVSub.trans Finset.subset_union_left⟩
            have hBornLeN : (st.born ∪ exp.2.1).card ≤ N_tree :=
              (phaseBorn_subset_and_card_le_N_tree hPres.2.2.1).2
            have hVisCard : (insert nextLeaf st.visited).card ≤ N_tree :=
              le_trans (Finset.card_le_card hVisSub) hBornLeN
            have hDeltaLeH : (nextCache \ st.cache).card ≤ h :=
              le_trans (Finset.card_le_card Finset.sdiff_subset) hNextCardH
            have hLoadsNext :
                st.totalLoads + (nextCache \ st.cache).card ≤
                  (st.phaseCount - 1) * (h * N_tree) + h * (insert nextLeaf st.visited).card := by
              rw [Finset.card_insert_of_notMem hNotVisited]
              calc
                st.totalLoads + (nextCache \ st.cache).card
                    ≤ ((st.phaseCount - 1) * (h * N_tree) + h * st.visited.card) + h :=
                      Nat.add_le_add hLoads hDeltaLeH
                _ = (st.phaseCount - 1) * (h * N_tree) + h * (st.visited.card + 1) := by ring
            refine {
              hCacheCap := ⟨hNextCardH, le_trans hNextCardH hStream.hhk⟩
              hCacheDisjInv := by
                rw [hCumNext]
                exact hPres.2.2.1.hAliveDisjInv nextLeaf hNextMem
              hTreeInv := by rw [hCumNext]; exact hPres.2.2.1
              hZeroPhase := fun hZ ↦ absurd hZ (by (dsimp only at *); omega)
              hPosPhase := fun _ ↦ by
                refine ⟨Finset.mem_insert_self nextLeaf st.visited, hVisSub, ?_,
                  fun _ ↦ Finset.Subset.refl _, hVisCard, hLoadsNext,
                  by (dsimp only at *); omega, hCompNext, hOptLB⟩
                intro v hv hne hvExp
                have hvOld : v ∈ st.visited := (Finset.mem_insert.mp hv).resolve_left hne
                by_cases hEqOldCur : v = st.curLeaf
                · rw [hEqOldCur] at hvExp
                  exact hCurStay hvExp
                · have hvNotAlive := hVDead v hvOld hEqOldCur
                  have hvBorn := hVSub hvOld
                  rcases Finset.mem_union.mp hvExp with hS | hSp
                  · exact hvNotAlive (Finset.mem_filter.mp hS).1
                  · exact Finset.disjoint_left.mp hPres.1 hSp hvBorn
            }
        · let init := initUnionPhaseTree m M
          have hInitProp := initUnionPhaseTree_invariant (m := m) (s_min := s_min) (h := h)
            (invCum := cumInvalidatedClauses stream n) (M := M) hMenuProps.2.2
          have hInitNE : init.1.Nonempty := by
            have h0ltM : 0 < M.length := hMenuProps.1
            have h0ltm : 0 < m := hStream.hm
            refine ⟨[⟨0, h0ltm⟩], Finset.mem_image.mpr ⟨⟨0, h0ltm⟩, ?_, rfl⟩⟩
            simp [h0ltM]
          let firstLeaf := hInitNE.choose
          have hFirstMem : firstLeaf ∈ init.1 := hInitNE.choose_spec
          let nextCache := init.2 firstLeaf
          have hStNextEq :
              stNext =
                { cache := nextCache
                  phaseCount := st.phaseCount + 1
                  lastPhaseStart := n
                  alive := init.1
                  born := init.1
                  visited := {firstLeaf}
                  clauseOf := init.2
                  curLeaf := firstLeaf
                  totalLoads := st.totalLoads + (nextCache \ st.cache).card } := by
            dsimp [stNext, stepAlgUnionSurv]
            rw [hEv]
            dsimp only
            simp [exp, hNE, init, hInitNE, firstLeaf, nextCache]
          rw [hStNextEq]
          let N_tree := ∑ d ∈ Finset.Icc 1 (h - s_min + 1), m ^ d
          have hNtreePos : 1 ≤ N_tree := by
            have h1Mem : 1 ∈ Finset.Icc 1 (h - s_min + 1) := by
              rw [Finset.mem_Icc]
              have := hStream.hsh
              omega
            calc
              1 ≤ m ^ 1 := by simpa using hStream.hm
              _ ≤ ∑ d ∈ Finset.Icc 1 (h - s_min + 1), m ^ d :=
                Finset.single_le_sum (fun _ _ ↦ Nat.zero_le _) h1Mem
          have hNextCardH : nextCache.card ≤ h :=
            hInitProp.1.hBornCardUpper firstLeaf hFirstMem
          have hPrevLoadsBound : st.totalLoads ≤ st.phaseCount * (h * N_tree) := by
            by_cases hP0 : st.phaseCount = 0
            · rw [(hInvPrev.hZeroPhase hP0).2.2.2.1, hP0, zero_mul]
            · rcases hInvPrev.hPosPhase (by (dsimp only at *); omega) with
                ⟨_, _, _, _, hVC, hLD, _, _, _⟩
              calc
                st.totalLoads
                    ≤ (st.phaseCount - 1) * (h * N_tree) + h * st.visited.card := hLD
                _ ≤ (st.phaseCount - 1) * (h * N_tree) + h * N_tree :=
                      Nat.add_le_add_left (Nat.mul_le_mul_left h hVC) _
                _ = ((st.phaseCount - 1) + 1) * (h * N_tree) := by ring
                _ = st.phaseCount * (h * N_tree) := by
                      congr 1; omega
          have hLoadsNewPhase :
              st.totalLoads + (nextCache \ st.cache).card ≤
                ((st.phaseCount + 1) - 1) * (h * N_tree) + h * ({firstLeaf} : Finset _).card := by
            simp only [Nat.add_sub_cancel, Finset.card_singleton, mul_one]
            exact Nat.add_le_add hPrevLoadsBound
              (le_trans (Finset.card_le_card Finset.sdiff_subset) hNextCardH)
          have hOptRevNewPhase :
              st.phaseCount + 1 ≤
                (∑ τ ∈ Finset.univ.filter (fun τ : Fin T ↦ τ.val ≤ n),
                  opt.stepLoads τ) +
                (Finset.univ.filter (fun τ : Fin T ↦
                  τ.val ≤ n ∧ isRevisionEvent (stream τ) = true)).card := by
            by_cases hP0 : st.phaseCount = 0
            · rw [hP0, zero_add]
              have hAllRevBefore := (hInvPrev.hZeroPhase hP0).2.2.2.2
              have hOptEmptyAtN : opt.cache (⟨n, hnLt⟩ : Fin T).castSucc = ∅ := by
                have hAux : ∀ (u : ℕ) (hu : u ≤ n),
                    opt.cache ⟨u, Nat.lt_succ_of_lt (lt_of_le_of_lt hu hnLt)⟩ = ∅ := by
                  intro u
                  induction u with
                  | zero =>
                    intro _; exact opt.hInit
                  | succ u' ih =>
                    intro hu'
                    have hPrevEmp := ih (by (dsimp only at *); omega)
                    have hRevEv := hAllRevBefore ⟨u', lt_of_lt_of_le (by (dsimp only at *); omega) hnLe⟩ (by (dsimp only at *); omega)
                    cases hStreamU : stream ⟨u', lt_of_lt_of_le (by (dsimp only at *); omega) hnLe⟩ with
                    | menu M' =>
                      rw [hStreamU] at hRevEv
                      simp [isRevisionEvent] at hRevEv
                    | revision inv' =>
                      have hSub := opt.hRevDrop ⟨u', lt_of_lt_of_le (by (dsimp only at *); omega) hnLe⟩ inv' hStreamU
                      have hCastEq :
                          (⟨u', lt_of_lt_of_le (by (dsimp only at *); omega) hnLe⟩ : Fin T).castSucc =
                            ⟨u', Nat.lt_succ_of_lt (lt_of_le_of_lt (by omega) hnLt)⟩ := rfl
                      have hSuccEq :
                          (⟨u', lt_of_lt_of_le (by (dsimp only at *); omega) hnLe⟩ : Fin T).succ =
                            ⟨u' + 1, Nat.lt_succ_of_lt (lt_of_le_of_lt hu' hnLt)⟩ := rfl
                      rw [hCastEq, hPrevEmp, Finset.empty_sdiff, hSuccEq] at hSub
                      exact Finset.subset_empty.mp hSub
                exact hAux n (le_refl n)
              rcases opt.hServe ⟨n, hnLt⟩ M hEv with ⟨Pstar, hPstarMem, hPstarSub⟩
              have hLoadNGe1 : 1 ≤ opt.stepLoads ⟨n, hnLt⟩ := by
                unfold OfflineJointCacheExec.stepLoads
                rw [hOptEmptyAtN]
                simp only [Finset.sdiff_empty]
                have hsMin := (hMenuProps.2.2 Pstar hPstarMem).1
                have := hStream.hs_min
                have hCard := Finset.card_le_card hPstarSub
                omega
              have hNMem : (⟨n, hnLt⟩ : Fin T) ∈
                  Finset.univ.filter (fun τ : Fin T ↦ τ.val ≤ n) := by simp
              have hLeSum : opt.stepLoads ⟨n, hnLt⟩ ≤
                  ∑ τ ∈ Finset.univ.filter (fun τ : Fin T ↦ τ.val ≤ n), opt.stepLoads τ :=
                Finset.single_le_sum (fun _ _ ↦ Nat.zero_le _) hNMem
              omega
            · rcases hInvPrev.hPosPhase (by (dsimp only at *); omega) with
                ⟨_, _, _, _, _, _, hLastLt, hComp, hOptLB⟩
              let I_load := Finset.univ.filter
                (fun τ : Fin T ↦ st.lastPhaseStart < τ.val ∧ τ.val ≤ n)
              let I_rev := Finset.univ.filter
                (fun τ : Fin T ↦ st.lastPhaseStart < τ.val ∧ τ.val ≤ n ∧
                  isRevisionEvent (stream τ) = true)
              have hLoadSplit :
                  Finset.univ.filter (fun τ : Fin T ↦ τ.val ≤ n) =
                    Finset.univ.filter (fun τ : Fin T ↦ τ.val ≤ st.lastPhaseStart) ∪ I_load := by
                ext τ
                simp only [I_load, Finset.mem_filter, Finset.mem_univ, true_and, Finset.mem_union]
                omega
              have hLoadDisj :
                  Disjoint (Finset.univ.filter (fun τ : Fin T ↦ τ.val ≤ st.lastPhaseStart))
                    I_load := by
                rw [Finset.disjoint_left]
                intro τ h1 h2
                have a1 := (Finset.mem_filter.mp h1).2
                have a2 := (Finset.mem_filter.mp h2).2
                omega
              have hRevSplit :
                  Finset.univ.filter
                    (fun τ : Fin T ↦ τ.val ≤ n ∧ isRevisionEvent (stream τ) = true) =
                    Finset.univ.filter
                      (fun τ : Fin T ↦ τ.val ≤ st.lastPhaseStart ∧
                        isRevisionEvent (stream τ) = true) ∪ I_rev := by
                ext τ
                simp only [I_rev, Finset.mem_filter, Finset.mem_univ, true_and, Finset.mem_union]
                constructor
                · rintro ⟨h1, h2⟩
                  by_cases hle : τ.val ≤ st.lastPhaseStart
                  · exact Or.inl ⟨hle, h2⟩
                  · exact Or.inr ⟨by (dsimp only at *); omega, h1, h2⟩
                · rintro (⟨h1, h2⟩ | ⟨_, h1, h2⟩)
                  · exact ⟨by (dsimp only at *); omega, h2⟩
                  · exact ⟨h1, h2⟩
              have hRevDisj :
                  Disjoint
                    (Finset.univ.filter (fun τ : Fin T ↦
                      τ.val ≤ st.lastPhaseStart ∧ isRevisionEvent (stream τ) = true))
                    I_rev := by
                rw [Finset.disjoint_left]
                intro τ h1 h2
                have a1 := (Finset.mem_filter.mp h1).2.1
                have a2 := (Finset.mem_filter.mp h2).2.1
                omega
              have hIntervalGain : 1 ≤ (∑ τ ∈ I_load, opt.stepLoads τ) + I_rev.card := by
                by_cases hHasRev : I_rev.Nonempty
                · have hRevPos : 1 ≤ I_rev.card := Finset.Nonempty.card_pos hHasRev
                  omega
                · have hIrevEmp : I_rev = ∅ := Finset.not_nonempty_iff_eq_empty.mp hHasRev
                  have hNoRevInterval : ∀ τ : Fin T, st.lastPhaseStart < τ.val → τ.val ≤ n →
                      isRevisionEvent (stream τ) = false := by
                    intro τ h1 h2
                    cases hB : isRevisionEvent (stream τ)
                    · rfl
                    · exfalso
                      have hMemI : τ ∈ I_rev := by simp [I_rev, h1, h2, hB]
                      rw [hIrevEmp] at hMemI
                      exact Finset.notMem_empty τ hMemI
                  have hNoRevStrict : ∀ τ : Fin T, st.lastPhaseStart < τ.val → τ.val < n →
                      isRevisionEvent (stream τ) = false :=
                    fun τ h1 h2 ↦ hNoRevInterval τ h1 (le_of_lt h2)
                  have hExpEmp : exp.1 = ∅ := Finset.not_nonempty_iff_eq_empty.mp hNE
                  have hLoadPos := offline_opt_half_open_interval_load_pos opt hLastLt hnLt
                    hEv hMenuProps.2.1 hNoRevInterval hInvPrev.hTreeInv
                    (hComp hNoRevStrict) hExpEmp
                  change 1 ≤ ∑ τ ∈ I_load, opt.stepLoads τ at hLoadPos
                  omega
              rw [hLoadSplit, Finset.sum_union hLoadDisj, hRevSplit,
                Finset.card_union_of_disjoint hRevDisj]
              omega
          refine {
            hCacheCap := ⟨hNextCardH, le_trans hNextCardH hStream.hhk⟩
            hCacheDisjInv := by
              rw [hCumNext]
              exact hInitProp.1.hAliveDisjInv firstLeaf hFirstMem
            hTreeInv := by rw [hCumNext]; exact hInitProp.1
            hZeroPhase := fun hZ ↦ absurd hZ (Nat.succ_ne_zero _)
            hPosPhase := fun _ ↦ by
              refine ⟨Finset.mem_singleton_self firstLeaf,
                Finset.singleton_subset_iff.mpr hFirstMem, ?_,
                fun _ ↦ Finset.Subset.refl _, ?_, hLoadsNewPhase,
                Nat.lt_succ_self n, ?_, hOptRevNewPhase⟩
              · intro v hv hne
                exact absurd (Finset.mem_singleton.mp hv) hne
              · simp only [Finset.card_singleton]
                exact hNtreePos
              · intro _ O _ hOSat
                have hSatN := hOSat ⟨n, hnLt⟩ M (le_refl n) (Nat.lt_succ_self n) hEv
                exact unionPhaseTree_static_O_init_complete hMenuProps.2.1 hSatN
          }
    refine ⟨hStepInv, ?_⟩
    intro hnFuture M hEvM
    change ∃ P ∈ M, P ⊆
      (stepAlgUnionSurv m h (n + 1) (stream ⟨n + 1, hnFuture⟩) stNext).cache
    exact stepAlgUnionSurv_serves_menu hStream opt hn stNext hStepInv hnFuture M hEvM

/-- A nonempty proof menu cannot be served from the common empty initial cache without loads.
Thus an execution with zero offline loads contains only revisions and creates no online phase. -/
lemma zero_offline_loads_implies_zero_union_phases
    {Clause : Type*} [DecidableEq Clause] {T m s_min h k : ℕ}
    {stream : Fin T → ProofMenuEvent Clause}
    (hStream : ValidConjunctiveMenuStream m s_min h k stream)
    (opt : OfflineJointCacheExec h stream) (hZero : opt.totalLoads = 0) :
    (runAlgUnionSurv m h stream).phaseCount = 0 := by
  have hEach : ∀ t : Fin T, opt.stepLoads t = 0 := by
    intro t
    have hle : opt.stepLoads t ≤ opt.totalLoads :=
      Finset.single_le_sum (fun _ _ ↦ Nat.zero_le _) (Finset.mem_univ t)
    omega
  have hEmpty : ∀ (n : ℕ) (hn : n ≤ T), opt.cache ⟨n, Nat.lt_succ_of_le hn⟩ = ∅ := by
    intro n
    induction n with
    | zero => intro _; exact opt.hInit
    | succ n ih =>
      intro hn
      have hnT : n < T := hn
      have hp := ih (Nat.le_of_lt hnT)
      have hz := hEach ⟨n, hnT⟩
      unfold OfflineJointCacheExec.stepLoads at hz
      rw [show (⟨n, hnT⟩ : Fin T).castSucc = ⟨n, Nat.lt_succ_of_le (Nat.le_of_lt hnT)⟩ from rfl,
        hp, Finset.sdiff_empty] at hz
      exact Finset.card_eq_zero.mp hz
  have hNoMenu : ∀ (t : Fin T) (M : List (Finset Clause)), stream t ≠ .menu M := by
    intro t M he
    obtain ⟨P, hPM, hPC⟩ := opt.hServe t M he
    have hem := hEmpty (t.val + 1) t.isLt
    change opt.cache t.succ = ∅ at hem
    rw [hem] at hPC
    have hc : P.card = 0 := Finset.card_eq_zero.mpr (Finset.subset_empty.mp hPC)
    have hl := (hStream.hMenus t M he).2.2 P hPM
    have hs := hStream.hs_min
    omega
  have hPhase : ∀ (n : ℕ) (hn : n ≤ T),
      (runAlgUnionSurvPrefix m h stream n hn).phaseCount = 0 := by
    intro n
    induction n with
    | zero => intro _; rfl
    | succ n ih =>
      intro hn
      have hnT : n < T := hn
      cases he : stream ⟨n, hnT⟩ with
      | menu M => exact (hNoMenu ⟨n, hnT⟩ M he).elim
      | revision inv =>
        simpa only [runAlgUnionSurvPrefix, he, stepAlgUnionSurv] using
          ih (Nat.le_of_lt hnT)
  exact hPhase T (le_refl T)

/-- Theorem 2H(5), Eq. (4.1x): physical load accounting, disjoint-interval phase charging,
and the resulting universe-independent competitive bound. -/
theorem algUnionSurv_competitive_bound_4_1x
    {Clause : Type*} [DecidableEq Clause] {T m s_min h k : ℕ}
    {stream : Fin T → ProofMenuEvent Clause}
    (hStream : ValidConjunctiveMenuStream m s_min h k stream)
    (opt : OfflineJointCacheExec h stream) :
    let finSt := runAlgUnionSurv m h stream
    let N_tree := ∑ d ∈ Finset.Icc 1 (h - s_min + 1), m ^ d
    let R_rev := streamRevisionCount stream
    (∀ (t : Fin T) (M : List (Finset Clause)),
      stream t = .menu M →
        (runAlgUnionSurvPrefix m h stream (t.val + 1) t.isLt).cache.card ≤ k ∧
        Disjoint (runAlgUnionSurvPrefix m h stream (t.val + 1) t.isLt).cache
          (cumInvalidatedClauses stream (t.val + 1)) ∧
        ∃ P ∈ M, P ⊆ (runAlgUnionSurvPrefix m h stream (t.val + 1) t.isLt).cache) ∧
    finSt.totalLoads ≤ finSt.phaseCount * h * N_tree ∧
    (1 ≤ finSt.phaseCount → 1 + (finSt.phaseCount - 1 - R_rev) ≤ opt.totalLoads) ∧
    finSt.phaseCount ≤ opt.totalLoads + R_rev ∧
    finSt.totalLoads ≤ h * N_tree * (opt.totalLoads + R_rev) := by
  dsimp only
  let finSt := runAlgUnionSurv m h stream
  let N_tree := ∑ d ∈ Finset.Icc 1 (h - s_min + 1), m ^ d
  let R_rev := streamRevisionCount stream
  have hStepValid : ∀ (t : Fin T) (M : List (Finset Clause)),
      stream t = .menu M →
        (runAlgUnionSurvPrefix m h stream (t.val + 1) t.isLt).cache.card ≤ k ∧
        Disjoint (runAlgUnionSurvPrefix m h stream (t.val + 1) t.isLt).cache
          (cumInvalidatedClauses stream (t.val + 1)) ∧
        ∃ P ∈ M, P ⊆ (runAlgUnionSurvPrefix m h stream (t.val + 1) t.isLt).cache := by
    intro t M hEv
    have hNext := (runAlgUnionSurvPrefix_invariant_and_valid hStream opt (t.val + 1) t.isLt).1
    have hServe := (runAlgUnionSurvPrefix_invariant_and_valid hStream opt t.val
      (Nat.le_of_lt t.isLt)).2 t.isLt M hEv
    exact ⟨hNext.hCacheCap.2, hNext.hCacheDisjInv, hServe⟩
  have hFinInv := (runAlgUnionSurvPrefix_invariant_and_valid hStream opt T (le_refl T)).1
  change AlgUnionSurvPrefixInvariant m s_min h k stream opt T (le_refl T) finSt at hFinInv
  have hLoadsPerPhase : finSt.totalLoads ≤ finSt.phaseCount * h * N_tree := by
    by_cases hP0 : finSt.phaseCount = 0
    · rw [(hFinInv.hZeroPhase hP0).2.2.2.1, hP0]; simp
    · rcases hFinInv.hPosPhase (by omega) with ⟨_, _, _, _, hVC, hLD, _, _, _⟩
      calc
        finSt.totalLoads
            ≤ (finSt.phaseCount - 1) * (h * N_tree) + h * finSt.visited.card := hLD
        _ ≤ (finSt.phaseCount - 1) * (h * N_tree) + h * N_tree :=
              Nat.add_le_add_left (Nat.mul_le_mul_left h hVC) _
        _ = ((finSt.phaseCount - 1) + 1) * h * N_tree := by ring
        _ = finSt.phaseCount * h * N_tree := by
              have : (finSt.phaseCount - 1) + 1 = finSt.phaseCount := by omega
              rw [this]
  have hPhaseLeOptRev : finSt.phaseCount ≤ opt.totalLoads + R_rev := by
    by_cases hP0 : finSt.phaseCount = 0
    · rw [hP0]; exact Nat.zero_le _
    · rcases hFinInv.hPosPhase (by omega) with ⟨_, _, _, _, _, _, _, _, hOptLB⟩
      have hSumLe :
          (∑ τ ∈ Finset.univ.filter (fun τ : Fin T ↦ τ.val ≤ finSt.lastPhaseStart),
            opt.stepLoads τ) ≤ opt.totalLoads :=
        Finset.sum_le_univ_sum_of_nonneg (fun _ ↦ Nat.zero_le _)
      have hRevLe :
          (Finset.univ.filter (fun τ : Fin T ↦
            τ.val ≤ finSt.lastPhaseStart ∧ isRevisionEvent (stream τ) = true)).card ≤ R_rev := by
        dsimp [R_rev, streamRevisionCount]
        refine Finset.card_le_card fun τ hτ ↦ ?_
        simp only [Finset.mem_filter, Finset.mem_univ, true_and] at hτ ⊢
        exact hτ.2
      omega
  have hOptGe : 1 ≤ finSt.phaseCount → 1 + (finSt.phaseCount - 1 - R_rev) ≤ opt.totalLoads := by
    intro hPos
    have hLoadPos : 1 ≤ opt.totalLoads := by
      by_contra hNo
      have hz : opt.totalLoads = 0 := by omega
      have hp := zero_offline_loads_implies_zero_union_phases hStream opt hz
      change finSt.phaseCount = 0 at hp
      omega
    omega
  have hMain : finSt.totalLoads ≤ h * N_tree * (opt.totalLoads + R_rev) := by
    calc
      finSt.totalLoads ≤ finSt.phaseCount * h * N_tree := hLoadsPerPhase
      _ = (h * N_tree) * finSt.phaseCount := by ring
      _ ≤ (h * N_tree) * (opt.totalLoads + R_rev) :=
            Nat.mul_le_mul_left (h * N_tree) hPhaseLeOptRev
  exact ⟨hStepValid, hLoadsPerPhase, hOptGe, hPhaseLeOptRev, hMain⟩

/-- Uniform-size specialization `s_min = s = h` of Eq. (4.1x):
`Loads(Alg_UnionSurv, k) ≤ s * m * (Loads(OPT, s) + R_rev)`. -/
theorem algUnionSurv_uniform_size_bound
    {Clause : Type*} [DecidableEq Clause] {T m s k : ℕ}
    {stream : Fin T → ProofMenuEvent Clause}
    (hStream : ValidConjunctiveMenuStream m s s k stream)
    (opt : OfflineJointCacheExec s stream) :
    (runAlgUnionSurv m s stream).totalLoads ≤
      s * m * (opt.totalLoads + streamRevisionCount stream) := by
  have hGen := (algUnionSurv_competitive_bound_4_1x hStream opt).2.2.2.2
  have hIcc1 : Finset.Icc 1 (s - s + 1) = {1} := by
    rw [Nat.sub_self, Nat.zero_add]
    decide
  rw [hIcc1, Finset.sum_singleton, pow_one] at hGen
  exact hGen

/-! ### Counterexample C71(b) — Fixed-Stream Optimal Paging vs Joint Proof Selection -/

/-- Counterexample C71(b) `T`-task menu stream `M_t = [{t + 1}, {0}]` at cache capacity `k = 1`. -/
def c71bMenuStream (T : ℕ) (t : Fin T) : ProofMenuEvent ℕ :=
  .menu [{t.val + 1}, {0}]

/-- **Counterexample C71(b) Theorem**:
on `T ≥ 1` menus `{{t + 1}, {0}}` at cache capacity `k = 1`:
1. Any valid capacity-`1` fixed-stream cache schedule (including fixed-stream `OPT` and `LRU`)
   serving the private selector's request stream `{t + 1}` from `∅` MUST incur `= T` loads (and
   LRU attains `T`, so fixed-stream competitive ratio is `1`).
2. Joint offline proof+cache selection of shared proof `{0}` incurs `= 1` load across all `T` steps.
3. `Alg_UnionSurv` (`m = 2, s_min = h = k = 1`) incurs `≤ 2` loads for EVERY `T ≥ 1`! -/
theorem counterexample_c71b_fixed_stream_vs_joint_paging {T : ℕ} (hT : 1 ≤ T) :
    (∀ C : Fin (T + 1) → Finset ℕ,
      C 0 = ∅ →
      (∀ i : Fin (T + 1), (C i).card ≤ 1) →
      (∀ t : Fin T, {t.val + 1} ⊆ C t.succ) →
      (∑ t : Fin T, (C t.succ \ C t.castSucc).card) = T) ∧
    (∃ C_lru : Fin (T + 1) → Finset ℕ,
      C_lru 0 = ∅ ∧
      (∀ i : Fin (T + 1), (C_lru i).card ≤ 1) ∧
      (∀ t : Fin T, {t.val + 1} ⊆ C_lru t.succ) ∧
      (∑ t : Fin T, (C_lru t.succ \ C_lru t.castSucc).card) = T) ∧
    (∃ optJoint : OfflineJointCacheExec 1 (c71bMenuStream T),
      optJoint.totalLoads = 1) ∧
    (runAlgUnionSurv 2 1 (c71bMenuStream T)).totalLoads ≤ 2 := by
  have hPrivAll : ∀ C : Fin (T + 1) → Finset ℕ,
      C 0 = ∅ →
      (∀ i : Fin (T + 1), (C i).card ≤ 1) →
      (∀ t : Fin T, {t.val + 1} ⊆ C t.succ) →
      (∑ t : Fin T, (C t.succ \ C t.castSucc).card) = T := by
    intro C hC0 hCap hServe
    have hExact : ∀ t : Fin T, C t.succ = {t.val + 1} := by
      intro t
      exact (Finset.eq_of_subset_of_card_le (hServe t) (by simpa using hCap t.succ)).symm
    have hStep1 : ∀ t : Fin T, (C t.succ \ C t.castSucc).card = 1 := by
      intro t
      rw [hExact t]
      rcases t with ⟨tv, htv⟩
      cases tv with
      | zero =>
        have hCast0 : (⟨0, htv⟩ : Fin T).castSucc = 0 := rfl
        rw [hCast0, hC0]
        simp
      | succ r =>
        have hPrev : (⟨r + 1, htv⟩ : Fin T).castSucc = (⟨r, by omega⟩ : Fin T).succ := by
          ext; dsimp
        rw [hPrev, hExact ⟨r, by omega⟩]
        have hNe : r + 1 + 1 ≠ r + 1 := by omega
        have hDiff : ({r + 1 + 1} : Finset ℕ) \ {r + 1} = {r + 1 + 1} := by
          ext x
          simp only [Finset.mem_sdiff, Finset.mem_singleton]
          constructor
          · exact fun h ↦ h.1
          · intro hEq; subst hEq; exact ⟨rfl, hNe⟩
        rw [hDiff, Finset.card_singleton]
    calc
      (∑ t : Fin T, (C t.succ \ C t.castSucc).card)
          = ∑ _t : Fin T, 1 := Finset.sum_congr rfl (fun t _ ↦ hStep1 t)
      _ = T := by simp
  let C_lru : Fin (T + 1) → Finset ℕ := fun i ↦ if i.val = 0 then ∅ else {i.val}
  have hLru0 : C_lru 0 = ∅ := by simp [C_lru]
  have hLruCap : ∀ i : Fin (T + 1), (C_lru i).card ≤ 1 := by
    intro i; dsimp [C_lru]; split_ifs <;> simp
  have hLruServe : ∀ t : Fin T, {t.val + 1} ⊆ C_lru t.succ := by
    intro t; simp [C_lru]
  let optJoint : OfflineJointCacheExec 1 (c71bMenuStream T) := {
    cache := fun i ↦ if i.val = 0 then ∅ else {0}
    hInit := by simp
    hCap := fun i ↦ by split_ifs <;> simp
    hServe := fun t M hEv ↦ by
      simp only [c71bMenuStream, ProofMenuEvent.menu.injEq] at hEv
      subst hEv
      exact ⟨{0}, by simp, by simp⟩
    hRevDrop := fun t inv hEv ↦ by simp [c71bMenuStream] at hEv
  }
  have hJointLoads : optJoint.totalLoads = 1 := by
    unfold OfflineJointCacheExec.totalLoads
    let t₀ : Fin T := ⟨0, by omega⟩
    rw [← Finset.add_sum_erase Finset.univ _ (Finset.mem_univ t₀)]
    have hFirst : optJoint.stepLoads t₀ = 1 := by
      simp [OfflineJointCacheExec.stepLoads, optJoint, t₀]
    have hRest0 : ∀ t ∈ Finset.univ.erase t₀, optJoint.stepLoads t = 0 := by
      intro t ht
      have htNe : t.val ≠ 0 := by
        intro h0
        exact (Finset.ne_of_mem_erase ht) (Fin.ext h0)
      simp [OfflineJointCacheExec.stepLoads, optJoint, htNe]
    rw [hFirst, Finset.sum_eq_zero hRest0, add_zero]
  have hValidStream : ValidConjunctiveMenuStream 2 1 1 1 (c71bMenuStream T) := {
    hm := by omega
    hs_min := le_refl 1
    hsh := le_refl 1
    hhk := le_refl 1
    hMenus := fun t M hEv ↦ by
      have hCumEmp : cumInvalidatedClauses (c71bMenuStream T) t.val = ∅ := by
        have hAux : ∀ n : ℕ, cumInvalidatedClauses (c71bMenuStream T) n = ∅ := by
          intro n
          induction n with
          | zero => rfl
          | succ n' ih =>
            unfold cumInvalidatedClauses
            split_ifs with hn
            · simp [c71bMenuStream, ih]
            · exact ih
        exact hAux t.val
      simp only [c71bMenuStream, ProofMenuEvent.menu.injEq] at hEv
      subst hEv
      rw [hCumEmp]
      refine ⟨by simp, by simp, ?_⟩
      intro P hP
      simp only [List.mem_cons, List.not_mem_nil, or_false] at hP
      rcases hP with rfl | rfl <;> simp
  }
  have hRev0 : streamRevisionCount (c71bMenuStream T) = 0 := by
    unfold streamRevisionCount
    rw [Finset.card_eq_zero, Finset.filter_eq_empty_iff]
    intro t _
    simp [c71bMenuStream, isRevisionEvent]
  have hAlgBound := algUnionSurv_uniform_size_bound hValidStream optJoint
  rw [hJointLoads, hRev0] at hAlgBound
  exact ⟨hPrivAll, ⟨C_lru, hLru0, hLruCap, hLruServe, hPrivAll C_lru hLru0 hLruCap hLruServe⟩,
    ⟨optJoint, hJointLoads⟩, by simpa using hAlgBound⟩

/-! ### Counterexample C72(b)(i) — `(k + 1)` Disjoint Pools Deterministic Online Lower Bound -/

/-- Clause universe `Fin (k + 1) × Fin m × Fin s` of size `(k + 1) * m * s` partitioned into
`k + 1` groups of `m` pairwise-disjoint `s`-clause proofs. -/
abbrev DisjointPoolClause (k m s : ℕ) : Type :=
  Fin (k + 1) × Fin m × Fin s

/-- The `i`-th `s`-clause conjunctive proof in group `b : Fin (k + 1)`. -/
def disjointPoolProof (k m s : ℕ) (b : Fin (k + 1)) (i : Fin m) :
    Finset (DisjointPoolClause k m s) :=
  Finset.univ.image (fun j : Fin s ↦ (b, i, j))

lemma card_disjointPoolProof (k m s : ℕ) (b : Fin (k + 1)) (i : Fin m) :
    (disjointPoolProof k m s b i).card = s := by
  unfold disjointPoolProof
  rw [Finset.card_image_of_injective _ (fun _ _ h ↦ Prod.mk.inj (Prod.mk.inj h).2 |>.2),
    Finset.card_univ, Fintype.card_fin]

/-- Pigeonhole cold-group existence: for ANY initial resident cache `C₀` of size `|C₀| ≤ k`, at
least one of the `k + 1` groups `G_b` is completely disjoint from `C₀`! -/
theorem exists_cold_disjoint_group {k m s : ℕ}
    (C₀ : Finset (DisjointPoolClause k m s)) (hC₀ : C₀.card ≤ k) :
    ∃ b : Fin (k + 1), ∀ i : Fin m, Disjoint (disjointPoolProof k m s b i) C₀ := by
  by_contra hAllHit
  have hEachPos : ∀ b : Fin (k + 1),
      1 ≤ (C₀.filter (fun c ↦ c.1 = b)).card := by
    intro b
    have hbHit : ¬ ∀ i : Fin m, Disjoint (disjointPoolProof k m s b i) C₀ :=
      fun h ↦ hAllHit ⟨b, h⟩
    have hExI : ∃ i : Fin m, ¬ Disjoint (disjointPoolProof k m s b i) C₀ := by
      by_contra hNo
      apply hbHit
      intro i
      by_contra hd
      exact hNo ⟨i, hd⟩
    rcases hExI with ⟨i, hNotDisj⟩
    rw [Finset.not_disjoint_iff] at hNotDisj
    rcases hNotDisj with ⟨c, hcP, hcC₀⟩
    rcases Finset.mem_image.mp hcP with ⟨j, _, rfl⟩
    exact Finset.Nonempty.card_pos ⟨(b, i, j), Finset.mem_filter.mpr ⟨hcC₀, rfl⟩⟩
  have hSumEq : (∑ b : Fin (k + 1), (C₀.filter (fun c ↦ c.1 = b)).card) = C₀.card :=
    (Finset.card_eq_sum_card_fiberwise
      (f := fun c : DisjointPoolClause k m s ↦ c.1) (s := C₀) (t := Finset.univ)
      (fun _ _ ↦ Finset.mem_univ _)).symm
  have hGe : k + 1 ≤ C₀.card := by
    rw [← hSumEq]
    calc
      k + 1 = ∑ _b : Fin (k + 1), 1 := by simp
      _ ≤ ∑ b : Fin (k + 1), (C₀.filter (fun c ↦ c.1 = b)).card :=
            Finset.sum_le_sum (fun b _ ↦ hEachPos b)
  omega

/-- **Counterexample C72(b)(i) — Single-Phase `≥ s * m` vs `OPT(s) = s` Deterministic Online
Lower Bound**:
starting from ANY initial resident cache `C₀` (`|C₀| ≤ k`), for ANY deterministic online proof-and-
cache transition policy `onlineStep` (`1 ≤ m`, `1 ≤ s ≤ k`), the `m`-step pruning adversary constructs
a concrete sequence of `m` valid menus (each of size `1..m` from a cold group `G_b`) together with a
single surviving proof `P_star` (`|P_star| = s`) belonging to ALL `m` menus such that:
- The online algorithm incurs `≥ s * m` clause loads across the `m` steps!
- Offline `OPT(s)` loading `P_star` once on step `0` incurs `= s` clause loads! -/
theorem counterexample_c72bi_single_phase_sm_lower_bound
    {k m s : ℕ} (hm : 1 ≤ m) (hs : 1 ≤ s) (hsk : s ≤ k)
    (C₀ : Finset (DisjointPoolClause k m s)) (hC₀ : C₀.card ≤ k)
    (onlineStep :
      Finset (DisjointPoolClause k m s) → Finset (Fin m) → Finset (DisjointPoolClause k m s))
    (hOnlineValid : ∀ (C : Finset (DisjointPoolClause k m s)) (S : Finset (Fin m)),
      S.Nonempty →
        (onlineStep C S).card ≤ k ∧ ∃ i ∈ S, disjointPoolProof k m s (Classical.choose
          (exists_cold_disjoint_group C₀ hC₀)) i ⊆ onlineStep C S) :
    let b := Classical.choose (exists_cold_disjoint_group C₀ hC₀)
    ∃ (menus : Fin m → Finset (Fin m)) (C_traj : Fin (m + 1) → Finset (DisjointPoolClause k m s))
      (i_star : Fin m),
      C_traj 0 = C₀ ∧
      (∀ t : Fin m,
        1 ≤ (menus t).card ∧ (menus t).card ≤ m ∧
        i_star ∈ menus t ∧
        C_traj t.succ = onlineStep (C_traj t.castSucc) (menus t)) ∧
      s * m ≤ (∑ t : Fin m, (C_traj t.succ \ C_traj t.castSucc).card) ∧
      (disjointPoolProof k m s b i_star).card = s := by
  have _ := hs
  have _ := hsk
  let b := Classical.choose (exists_cold_disjoint_group C₀ hC₀)
  have hbCold : ∀ i : Fin m, Disjoint (disjointPoolProof k m s b i) C₀ :=
    Classical.choose_spec (exists_cold_disjoint_group C₀ hC₀)
  -- Build the m-step pruning sequence recursively: `(C_n, S_n)` for `0 ≤ n ≤ m` with `|S_n| = m - n`
  have hBuild : ∀ n : ℕ, n ≤ m →
      ∃ (S_seq : Fin (n + 1) → Finset (Fin m))
        (C_seq : Fin (n + 1) → Finset (DisjointPoolClause k m s)),
        S_seq 0 = Finset.univ ∧
        C_seq 0 = C₀ ∧
        (∀ r : Fin n,
          (S_seq r.castSucc).card = m - r.val ∧
          C_seq r.succ = onlineStep (C_seq r.castSucc) (S_seq r.castSucc) ∧
          S_seq r.succ ⊂ S_seq r.castSucc ∧
          (S_seq r.succ).card = m - (r.val + 1) ∧
          ∀ i ∈ S_seq r.castSucc \ S_seq r.succ,
            disjointPoolProof k m s b i ⊆ C_seq r.succ) ∧
        (S_seq (Fin.last n)).card = m - n := by
    intro n
    induction n with
    | zero =>
      intro _
      refine ⟨fun _ ↦ Finset.univ, fun _ ↦ C₀, rfl, rfl, ?_, ?_⟩
      · intro r; exact Fin.elim0 r
      · simp
    | succ n' ih =>
      intro hn1
      rcases ih (by omega) with ⟨S_prev, C_prev, hS0, hC0, hSteps, hLastCard⟩
      let S_cur := S_prev (Fin.last n')
      let C_cur := C_prev (Fin.last n')
      have hScurPos : 0 < S_cur.card := by dsimp [S_cur]; omega
      have hScurNE : S_cur.Nonempty := Finset.card_pos.mp hScurPos
      let C_next := onlineStep C_cur S_cur
      rcases (hOnlineValid C_cur S_cur hScurNE).2 with ⟨i_hit, hiMem, hiSub⟩
      let S_next := S_cur.erase i_hit
      let S_ext : Fin (n' + 2) → Finset (Fin m) := fun j ↦
        if hj : j.val ≤ n' then S_prev ⟨j.val, Nat.lt_succ_of_le hj⟩ else S_next
      let C_ext : Fin (n' + 2) → Finset (DisjointPoolClause k m s) := fun j ↦
        if hj : j.val ≤ n' then C_prev ⟨j.val, Nat.lt_succ_of_le hj⟩ else C_next
      have hS_last : S_ext (Fin.last (n' + 1)) = S_next := by
        dsimp [S_ext, Fin.last]; simp
      have hSnextCard : S_next.card = m - (n' + 1) := by
        dsimp [S_next]
        rw [Finset.card_erase_of_mem hiMem]
        dsimp [S_cur] at hLastCard ⊢
        rw [hLastCard]
        omega
      refine ⟨S_ext, C_ext, ?_, ?_, ?_, ?_⟩
      · dsimp [S_ext]; simp [hS0]
      · dsimp [C_ext]; simp [hC0]
      · intro r
        by_cases hr : r.val < n'
        · let r' : Fin n' := ⟨r.val, hr⟩
          have h1 : S_ext r.castSucc = S_prev r'.castSucc := by
            dsimp [S_ext, r']; simp [Nat.le_of_lt hr]
          have h2 : S_ext r.succ = S_prev r'.succ := by
            dsimp [S_ext, r']; simp [hr]
          have h3 : C_ext r.castSucc = C_prev r'.castSucc := by
            dsimp [C_ext, r']; simp [Nat.le_of_lt hr]
          have h4 : C_ext r.succ = C_prev r'.succ := by
            dsimp [C_ext, r']; simp [hr]
          rw [h1, h2, h3, h4]
          exact hSteps r'
        · have hrEq : r.val = n' := by omega
          have h1 : S_ext r.castSucc = S_cur := by
            change (if hj : r.val ≤ n' then S_prev ⟨r.val, Nat.lt_succ_of_le hj⟩ else S_next) = S_cur
            rw [dite_eq_left (by omega : r.val ≤ n')]
            congr 1
            exact Fin.ext hrEq
          have h2 : S_ext r.succ = S_next := by
            dsimp [S_ext]
            have hNotLe : ¬ (r.val + 1 ≤ n') := by omega
            simp only [hNotLe, ↓reduceDIte]
          have h3 : C_ext r.castSucc = C_cur := by
            change (if hj : r.val ≤ n' then C_prev ⟨r.val, Nat.lt_succ_of_le hj⟩ else C_next) = C_cur
            rw [dite_eq_left (by omega : r.val ≤ n')]
            congr 1
            exact Fin.ext hrEq
          have h4 : C_ext r.succ = C_next := by
            dsimp [C_ext]
            have hNotLe : ¬ (r.val + 1 ≤ n') := by omega
            simp only [hNotLe, ↓reduceDIte]
          rw [h1, h2, h3, h4, hrEq]
          have hEraseSsub : S_next ⊂ S_cur := by
            rw [Finset.ssubset_iff_subset_ne]
            refine ⟨Finset.erase_subset i_hit S_cur, fun hEq ↦ ?_⟩
            have hIn : i_hit ∈ S_next := hEq.symm ▸ hiMem
            exact (Finset.mem_erase.mp hIn).1 rfl
          refine ⟨hLastCard, rfl, hEraseSsub, hSnextCard, ?_⟩
          intro i hiDiff
          have hiEq : i = i_hit := by
            rcases Finset.mem_sdiff.mp hiDiff with ⟨hiIn, hiNotIn⟩
            by_contra hne
            exact hiNotIn (Finset.mem_erase.mpr ⟨hne, hiIn⟩)
          rwa [hiEq]
      · rw [hS_last, hSnextCard]
  rcases hBuild m (le_refl m) with ⟨S_seq, C_seq, hS0, hC0, hSteps, hLastCard⟩
  -- At step `m - 1`, `S_seq ⟨m - 1, _⟩` has cardinality `m - (m - 1) = 1`, giving `i_star`!
  let lastStep : Fin m := ⟨m - 1, by omega⟩
  have hLastMenuCard : (S_seq lastStep.castSucc).card = 1 := by
    have hc := (hSteps lastStep).1
    have hv : m - lastStep.val = 1 := by dsimp only [lastStep]; omega
    simpa only [hv] using hc
  rcases Finset.card_eq_one.mp hLastMenuCard with ⟨i_star, hi_star_eq⟩
  have hChainSub : ∀ (a b_idx : ℕ) (hb : b_idx ≤ m) (hab : a ≤ b_idx),
      S_seq ⟨b_idx, Nat.lt_succ_of_le hb⟩ ⊆
        S_seq ⟨a, lt_of_le_of_lt hab (Nat.lt_succ_of_le hb)⟩ := by
    intro a b_idx hb hab
    obtain ⟨d, rfl⟩ : ∃ d, b_idx = a + d := ⟨b_idx - a, by omega⟩
    induction d with
    | zero => exact Finset.Subset.refl _
    | succ d' ihd =>
      have hStepSub := (hSteps ⟨a + d', by omega⟩).2.2.1.subset
      have hPrev := ihd (by omega) (by omega)
      exact hStepSub.trans hPrev
  have hi_star_mem_all : ∀ t : Fin m, i_star ∈ S_seq t.castSucc := by
    intro t
    have hSub := hChainSub t.val (m - 1) (by omega) (by omega)
    have hEqLast : (⟨m - 1, Nat.lt_succ_of_le (by omega)⟩ : Fin (m + 1)) = lastStep.castSucc := by
      ext; dsimp [lastStep]
    rw [hEqLast, hi_star_eq] at hSub
    exact hSub (Finset.mem_singleton_self i_star)
  -- Every `i : Fin m` is erased at some step `t : Fin m`, hence `disjointPoolProof k m s b i ⊆ C_seq t.succ`!
  have hEndEmpty : S_seq (Fin.last m) = ∅ :=
    Finset.card_eq_zero.mp (by rw [hLastCard, Nat.sub_self])
  have hEveryProofVisited : ∀ i : Fin m, ∃ t : Fin m,
      disjointPoolProof k m s b i ⊆ C_seq t.succ := by
    intro i
    -- Partition `Finset.univ` (`= S_seq 0 \ S_seq m`) into telescoping differences `S_seq t \ S_seq (t+1)`
    have hExDrop : ∃ u : ℕ, ∃ hu : u < m,
        i ∈ S_seq (⟨u, hu⟩ : Fin m).castSucc ∧ i ∉ S_seq (⟨u, hu⟩ : Fin m).succ := by
      by_contra hNoDrop
      have hStay : ∀ (u : ℕ) (hu : u ≤ m), i ∈ S_seq ⟨u, Nat.lt_succ_of_le hu⟩ := by
        intro u
        induction u with
        | zero =>
          intro _
          change i ∈ S_seq 0
          rw [hS0]; exact Finset.mem_univ i
        | succ u' ihu =>
          intro hu'
          have hInPrev := ihu (by omega)
          by_contra hNotNext
          exact hNoDrop ⟨u', by omega, hInPrev, hNotNext⟩
      have hInLast : i ∈ S_seq (Fin.last m) := hStay m (le_refl m)
      rw [hEndEmpty] at hInLast
      exact Finset.notMem_empty i hInLast
    rcases hExDrop with ⟨u, hu, hInU, hNotNext⟩
    exact ⟨⟨u, hu⟩, (hSteps ⟨u, hu⟩).2.2.2.2 i (Finset.mem_sdiff.mpr ⟨hInU, hNotNext⟩)⟩
  -- Every clause in `⋃ i, disjointPoolProof k m s b i` was absent from `C_seq 0 = C₀` and enters
  -- some `C_seq t.succ`, hence belongs to `⋃ t, (C_seq t.succ \ C_seq t.castSucc)`!
  let allGroupClauses : Finset (DisjointPoolClause k m s) :=
    Finset.univ.biUnion (fun i : Fin m ↦ disjointPoolProof k m s b i)
  have hAllGroupCard : allGroupClauses.card = s * m := by
    dsimp [allGroupClauses]
    rw [Finset.card_biUnion]
    · calc
        (∑ i : Fin m, (disjointPoolProof k m s b i).card)
            = ∑ _i : Fin m, s := Finset.sum_congr rfl (fun i _ ↦ card_disjointPoolProof k m s b i)
        _ = m * s := by simp
        _ = s * m := Nat.mul_comm m s
    · intro i₁ _ i₂ _ hne
      change Disjoint _ _
      rw [Finset.disjoint_left]
      intro c hc₁ hc₂
      rcases Finset.mem_image.mp hc₁ with ⟨_, _, rfl⟩
      rcases Finset.mem_image.mp hc₂ with ⟨_, _, hEq⟩
      exact hne (Prod.mk.inj (Prod.mk.inj hEq).2 |>.1).symm
  have hSubLoaded :
      allGroupClauses ⊆
        Finset.univ.biUnion (fun t : Fin m ↦ C_seq t.succ \ C_seq t.castSucc) := by
    intro c hc
    rcases Finset.mem_biUnion.mp hc with ⟨i, _, hcP⟩
    have hcNot0 : c ∉ C_seq 0 := by
      rw [hC0]
      exact Finset.disjoint_left.mp (hbCold i) hcP
    rcases hEveryProofVisited i with ⟨tHit, htSub⟩
    have hcAtHit : c ∈ C_seq tHit.succ := htSub hcP
    -- First appearance induction up to `tHit.val + 1`
    have hFirstLoad : ∀ (u : ℕ) (hu : u ≤ m),
        c ∈ C_seq ⟨u, Nat.lt_succ_of_le hu⟩ →
          ∃ t : Fin m, c ∈ C_seq t.succ \ C_seq t.castSucc := by
      intro u
      induction u with
      | zero =>
        intro _ hc0
        exact absurd hc0 hcNot0
      | succ u' ihu =>
        intro hu' hcNext
        by_cases hcPrev : c ∈ C_seq ⟨u', Nat.lt_succ_of_le (by omega)⟩
        · exact ihu (by omega) hcPrev
        · exact ⟨⟨u', by omega⟩, Finset.mem_sdiff.mpr ⟨hcNext, hcPrev⟩⟩
    rcases hFirstLoad (tHit.val + 1) (by omega) hcAtHit with ⟨tLoad, htMem⟩
    exact Finset.mem_biUnion.mpr ⟨tLoad, Finset.mem_univ _, htMem⟩
  have hLoadsGe : s * m ≤ ∑ t : Fin m, (C_seq t.succ \ C_seq t.castSucc).card := by
    rw [← hAllGroupCard]
    exact le_trans (Finset.card_le_card hSubLoaded) Finset.card_biUnion_le
  refine ⟨fun t ↦ S_seq t.castSucc, C_seq, i_star, hC0, ?_, hLoadsGe,
    card_disjointPoolProof k m s b i_star⟩
  intro t
  have hCardT := (hSteps t).1
  dsimp only
  refine ⟨by omega, by omega, hi_star_mem_all t, (hSteps t).2.1⟩

/-! ### Counterexample C72(b)(ii) — Multi-Phase Anchor-Splitting Adversary (`k = h = s = 2, m = 2`) -/

lemma card_pair_of_ne {α : Type*} [DecidableEq α] {x y : α} (hxy : x ≠ y) :
    ({x, y} : Finset α).card = 2 := by
  rw [Finset.card_insert_of_notMem (by simp [hxy]), Finset.card_singleton]

/-- **Counterexample C72(b)(ii) — Single-Phase Anchor-Splitting Lemma**:
starting from ANY shared 2-element resident cache `{a, b}` (`a ≠ b`) and two fresh clauses
`e₁ ≠ e₂` disjoint from `{a, b}`, step-1 menu `[{a, e₁}, {b, e₂}]` followed by an adaptive
1-proof step-2 menu forces EVERY valid capacity-`2` deterministic online transition `(C₁, C₂)` to
incur `= 3` loads (`1 + 2 = 3`) while offline `OPT(2)` incurs `= 1` load AND re-synchronizes onto
the exact same surviving 2-element cache `C₂`! -/
theorem counterexample_c72bii_single_phase_anchor_split
    {Clause : Type*} [DecidableEq Clause]
    {a b e₁ e₂ : Clause}
    (hab : a ≠ b) (he₁₂ : e₁ ≠ e₂)
    (he₁a : e₁ ≠ a) (he₁b : e₁ ≠ b)
    (he₂a : e₂ ≠ a) (he₂b : e₂ ≠ b)
    (onlineStep : Finset Clause → List (Finset Clause) → Finset Clause)
    (hValid : ∀ (C : Finset Clause) (M : List (Finset Clause)),
      (∀ P ∈ M, P.card = 2) → M ≠ [] →
        (onlineStep C M).card ≤ 2 ∧ ∃ P ∈ M, P ⊆ onlineStep C M) :
    let C₀ : Finset Clause := {a, b}
    let M₁ : List (Finset Clause) := [{a, e₁}, {b, e₂}]
    let C₁ := onlineStep C₀ M₁
    ∃ (M₂ : List (Finset Clause)) (C_opt₁ C_opt₂ : Finset Clause),
      1 ≤ M₂.length ∧ M₂.length ≤ 2 ∧ (∀ P ∈ M₂, P.card = 2) ∧
      C_opt₁.card ≤ 2 ∧ C_opt₂.card ≤ 2 ∧
      (∃ P ∈ M₁, P ⊆ C_opt₁) ∧ (∃ P ∈ M₂, P ⊆ C_opt₂) ∧
      (C₁ \ C₀).card + (onlineStep C₁ M₂ \ C₁).card = 3 ∧
      (C_opt₁ \ C₀).card + (C_opt₂ \ C_opt₁).card = 1 ∧
      C_opt₂ = onlineStep C₁ M₂ ∧
      (∃ u v : Clause, u ≠ v ∧ onlineStep C₁ M₂ = {u, v} ∧
        {u, v} ⊆ ({a, b, e₁, e₂} : Finset Clause)) := by
  dsimp only
  let C₀ : Finset Clause := {a, b}
  let M₁ : List (Finset Clause) := [{a, e₁}, {b, e₂}]
  let C₁ := onlineStep C₀ M₁
  have hCardAE1 : ({a, e₁} : Finset Clause).card = 2 := card_pair_of_ne he₁a.symm
  have hCardBE2 : ({b, e₂} : Finset Clause).card = 2 := card_pair_of_ne he₂b.symm
  have hM₁Cards : ∀ P ∈ M₁, P.card = 2 := by
    intro P hP
    simp only [M₁, List.mem_cons, List.not_mem_nil, or_false] at hP
    rcases hP with rfl | rfl
    · exact hCardAE1
    · exact hCardBE2
  rcases hValid C₀ M₁ hM₁Cards (by simp [M₁]) with ⟨hC₁Cap, P₁, hP₁Mem, hP₁Sub⟩
  simp only [M₁, List.mem_cons, List.not_mem_nil, or_false] at hP₁Mem
  rcases hP₁Mem with rfl | rfl
  · -- Online chose `{a, e₁}` at Step 1; adversary issues `M₂ = [{b, e₂}]`!
    have hC₁Eq : C₁ = {a, e₁} :=
      (Finset.eq_of_subset_of_card_le hP₁Sub (by omega)).symm
    let M₂ : List (Finset Clause) := [{b, e₂}]
    have hM₂Cards : ∀ P ∈ M₂, P.card = 2 := by
      intro P hP; simp only [M₂, List.mem_singleton] at hP; subst hP; exact hCardBE2
    rcases hValid C₁ M₂ hM₂Cards (by simp [M₂]) with ⟨hC₂Cap, P₂, hP₂Mem, hP₂Sub⟩
    simp only [M₂, List.mem_singleton] at hP₂Mem
    subst hP₂Mem
    have hC₂Eq : onlineStep C₁ M₂ = {b, e₂} :=
      (Finset.eq_of_subset_of_card_le hP₂Sub (by omega)).symm
    have hL1 : (C₁ \ C₀).card = 1 := by
      rw [hC₁Eq]
      have hDiff : ({a, e₁} : Finset Clause) \ {a, b} = {e₁} := by
        ext x
        simp only [Finset.mem_sdiff, Finset.mem_insert, Finset.mem_singleton]
        constructor
        · rintro ⟨rfl | rfl, hNot⟩
          · exact absurd (Or.inl rfl) hNot
          · rfl
        · rintro rfl
          exact ⟨Or.inr rfl, fun h ↦ h.elim he₁a he₁b⟩
      rw [hDiff, Finset.card_singleton]
    have hL2 : (onlineStep C₁ M₂ \ C₁).card = 2 := by
      rw [hC₂Eq, hC₁Eq]
      have hDiff : ({b, e₂} : Finset Clause) \ {a, e₁} = {b, e₂} := by
        ext x
        simp only [Finset.mem_sdiff, Finset.mem_insert, Finset.mem_singleton]
        constructor
        · exact fun h ↦ h.1
        · rintro (rfl | rfl)
          · exact ⟨Or.inl rfl, fun h ↦ h.elim hab.symm he₁b.symm⟩
          · exact ⟨Or.inr rfl, fun h ↦ h.elim he₂a he₁₂.symm⟩
      rw [hDiff, hCardBE2]
    have hOptL1 : (({b, e₂} : Finset Clause) \ C₀).card = 1 := by
      have hDiff : ({b, e₂} : Finset Clause) \ {a, b} = {e₂} := by
        ext x
        simp only [Finset.mem_sdiff, Finset.mem_insert, Finset.mem_singleton]
        constructor
        · rintro ⟨rfl | rfl, hNot⟩
          · exact absurd (Or.inr rfl) hNot
          · rfl
        · rintro rfl
          exact ⟨Or.inr rfl, fun h ↦ h.elim he₂a he₂b⟩
      dsimp [C₀]; rw [hDiff, Finset.card_singleton]
    refine ⟨M₂, {b, e₂}, {b, e₂}, by simp [M₂], by simp [M₂], hM₂Cards,
      le_of_eq hCardBE2, le_of_eq hCardBE2,
      ⟨{b, e₂}, by simp, Finset.Subset.refl _⟩,
      ⟨{b, e₂}, by simp [M₂], Finset.Subset.refl _⟩,
      by change (C₁ \ C₀).card + (onlineStep C₁ M₂ \ C₁).card = 3; rw [hL1, hL2],
      by simpa only [Finset.sdiff_self, Finset.card_empty, Nat.add_zero] using hOptL1, hC₂Eq.symm,
      ⟨b, e₂, he₂b.symm, hC₂Eq, ?_⟩⟩
    intro x hx
    simp only [Finset.mem_insert, Finset.mem_singleton] at hx ⊢
    rcases hx with rfl | rfl <;> simp
  · -- Online chose `{b, e₂}` at Step 1; adversary issues `M₂ = [{a, e₁}]`!
    have hC₁Eq : C₁ = {b, e₂} :=
      (Finset.eq_of_subset_of_card_le hP₁Sub (by omega)).symm
    let M₂ : List (Finset Clause) := [{a, e₁}]
    have hM₂Cards : ∀ P ∈ M₂, P.card = 2 := by
      intro P hP; simp only [M₂, List.mem_singleton] at hP; subst hP; exact hCardAE1
    rcases hValid C₁ M₂ hM₂Cards (by simp [M₂]) with ⟨hC₂Cap, P₂, hP₂Mem, hP₂Sub⟩
    simp only [M₂, List.mem_singleton] at hP₂Mem
    subst hP₂Mem
    have hC₂Eq : onlineStep C₁ M₂ = {a, e₁} :=
      (Finset.eq_of_subset_of_card_le hP₂Sub (by omega)).symm
    have hL1 : (C₁ \ C₀).card = 1 := by
      rw [hC₁Eq]
      have hDiff : ({b, e₂} : Finset Clause) \ {a, b} = {e₂} := by
        ext x
        simp only [Finset.mem_sdiff, Finset.mem_insert, Finset.mem_singleton]
        constructor
        · rintro ⟨rfl | rfl, hNot⟩
          · exact absurd (Or.inr rfl) hNot
          · rfl
        · rintro rfl
          exact ⟨Or.inr rfl, fun h ↦ h.elim he₂a he₂b⟩
      rw [hDiff, Finset.card_singleton]
    have hL2 : (onlineStep C₁ M₂ \ C₁).card = 2 := by
      rw [hC₂Eq, hC₁Eq]
      have hDiff : ({a, e₁} : Finset Clause) \ {b, e₂} = {a, e₁} := by
        ext x
        simp only [Finset.mem_sdiff, Finset.mem_insert, Finset.mem_singleton]
        constructor
        · exact fun h ↦ h.1
        · rintro (rfl | rfl)
          · exact ⟨Or.inl rfl, fun h ↦ h.elim hab he₂a.symm⟩
          · exact ⟨Or.inr rfl, fun h ↦ h.elim he₁b he₁₂⟩
      rw [hDiff, hCardAE1]
    have hOptL1 : (({a, e₁} : Finset Clause) \ C₀).card = 1 := by
      have hDiff : ({a, e₁} : Finset Clause) \ {a, b} = {e₁} := by
        ext x
        simp only [Finset.mem_sdiff, Finset.mem_insert, Finset.mem_singleton]
        constructor
        · rintro ⟨rfl | rfl, hNot⟩
          · exact absurd (Or.inl rfl) hNot
          · rfl
        · rintro rfl
          exact ⟨Or.inr rfl, fun h ↦ h.elim he₁a he₁b⟩
      dsimp [C₀]; rw [hDiff, Finset.card_singleton]
    refine ⟨M₂, {a, e₁}, {a, e₁}, by simp [M₂], by simp [M₂], hM₂Cards,
      le_of_eq hCardAE1, le_of_eq hCardAE1,
      ⟨{a, e₁}, by simp, Finset.Subset.refl _⟩,
      ⟨{a, e₁}, by simp [M₂], Finset.Subset.refl _⟩,
      by change (C₁ \ C₀).card + (onlineStep C₁ M₂ \ C₁).card = 3; rw [hL1, hL2],
      by simpa only [Finset.sdiff_self, Finset.card_empty, Nat.add_zero] using hOptL1, hC₂Eq.symm,
      ⟨a, e₁, he₁a.symm, hC₂Eq, ?_⟩⟩
    intro x hx
    simp only [Finset.mem_insert, Finset.mem_singleton] at hx ⊢
    rcases hx with rfl | rfl <;> simp

/-- Fold a deterministic online policy across a list of menus from initial cache `C`, returning
`(finalCache, accumulatedLoads)`. -/
def runDetOnlinePolicy {Clause : Type*} [DecidableEq Clause]
    (onlineStep : Finset Clause → List (Finset Clause) → Finset Clause) :
    Finset Clause → List (List (Finset Clause)) → Finset Clause × ℕ
  | C, [] => (C, 0)
  | C, M :: rest =>
    let C' := onlineStep C M
    let tailRes := runDetOnlinePolicy onlineStep C' rest
    (tailRes.1, (C' \ C).card + tailRes.2)

lemma runDetOnlinePolicy_append {Clause : Type*} [DecidableEq Clause]
    (onlineStep : Finset Clause → List (Finset Clause) → Finset Clause)
    (C : Finset Clause) (ms₁ ms₂ : List (List (Finset Clause))) :
    let r₁ := runDetOnlinePolicy onlineStep C ms₁
    let r₂ := runDetOnlinePolicy onlineStep r₁.1 ms₂
    runDetOnlinePolicy onlineStep C (ms₁ ++ ms₂) = (r₂.1, r₁.2 + r₂.2) := by
  induction ms₁ generalizing C with
  | nil =>
    simp [runDetOnlinePolicy]
  | cons M rest ih =>
    dsimp only [List.cons_append, runDetOnlinePolicy]
    rw [ih (onlineStep C M)]
    apply Prod.ext
    · rfl
    · dsimp only
      omega

/-- Last cache in a trajectory (with fallback `default`). -/
def lastCacheOr {Clause : Type*} : Finset Clause → List (Finset Clause) → Finset Clause
  | C_def, [] => C_def
  | _, C :: rest => lastCacheOr C rest

lemma lastCacheOr_append {Clause : Type*} (C_def : Finset Clause)
    (cs₁ cs₂ : List (Finset Clause)) :
    lastCacheOr C_def (cs₁ ++ cs₂) = lastCacheOr (lastCacheOr C_def cs₁) cs₂ := by
  induction cs₁ generalizing C_def with
  | nil => rfl
  | cons C₁ rest ih => exact ih C₁

/-- Stepwise proof-menu satisfaction predicate for an offline cache trajectory. -/
def menusServedBy {Clause : Type*} :
    List (List (Finset Clause)) → List (Finset Clause) → Prop
  | [], [] => True
  | M :: ms, C :: cs => (∃ Q ∈ M, Q ⊆ C) ∧ menusServedBy ms cs
  | _, _ => False

lemma menusServedBy_append {Clause : Type*}
    {ms₁ ms₂ : List (List (Finset Clause))} {cs₁ cs₂ : List (Finset Clause)}
    (h₁ : menusServedBy ms₁ cs₁) (h₂ : menusServedBy ms₂ cs₂) :
    menusServedBy (ms₁ ++ ms₂) (cs₁ ++ cs₂) := by
  induction ms₁ generalizing cs₁ with
  | nil =>
    cases cs₁ with
    | nil => exact h₂
    | cons _ _ => exact False.elim h₁
  | cons M rest ih =>
    cases cs₁ with
    | nil => exact False.elim h₁
    | cons C csRest =>
      exact ⟨h₁.1, ih h₁.2⟩

/-- Accumulate offline cache loads across a list of caches `C_list` starting from `C_prev`. -/
def offlineTrajectoryLoads {Clause : Type*} [DecidableEq Clause] :
    Finset Clause → List (Finset Clause) → ℕ
  | _, [] => 0
  | C_prev, C_next :: rest =>
    (C_next \ C_prev).card + offlineTrajectoryLoads C_next rest

lemma offlineTrajectoryLoads_append {Clause : Type*} [DecidableEq Clause]
    (C_prev : Finset Clause) (cs₁ cs₂ : List (Finset Clause)) :
    offlineTrajectoryLoads C_prev (cs₁ ++ cs₂) =
      offlineTrajectoryLoads C_prev cs₁ +
        offlineTrajectoryLoads (lastCacheOr C_prev cs₁) cs₂ := by
  induction cs₁ generalizing C_prev with
  | nil =>
    simp [offlineTrajectoryLoads, lastCacheOr]
  | cons C₁ rest ih =>
    simp only [List.cons_append, offlineTrajectoryLoads, lastCacheOr, ih C₁]
    omega

/-- **Counterexample C72(b)(ii) — Multi-Phase `2 + 3 * P` vs `OPT(2) = 2 + P` Lower Bound**:
for ANY deterministic online capacity-`2` proof-paging policy `onlineStep` starting from `∅` and
ANY number of phases `P : ℕ`, there exists a valid `(1 + 2 * P)`-step `k = h = s = 2, m = 2`
conjunctive menu sequence on which the online algorithm incurs `= 2 + 3 * P` loads while a valid
offline `OPT(2)` trajectory starting from `∅` incurs `= 2 + P` loads (asymptotic ratio `3 = m*s - 1`,
capped above by `Alg_UnionSurv` at `s * m = 4`)! -/
theorem counterexample_c72bii_multiphase_2_plus_3P_vs_2_plus_P
    (onlineStep : Finset ℕ → List (Finset ℕ) → Finset ℕ)
    (hValid : ∀ (C : Finset ℕ) (M : List (Finset ℕ)),
      (∀ P ∈ M, P.card = 2) → M ≠ [] →
        (onlineStep C M).card ≤ 2 ∧ ∃ P ∈ M, P ⊆ onlineStep C M)
    (P : ℕ) :
    ∃ (menus : List (List (Finset ℕ))) (optCaches : List (Finset ℕ)) (a b : ℕ),
      menus.length = 1 + 2 * P ∧
      optCaches.length = menus.length ∧
      (∀ M ∈ menus, 1 ≤ M.length ∧ M.length ≤ 2 ∧ ∀ Q ∈ M, Q.card = 2) ∧
      (∀ C ∈ optCaches, C.card ≤ 2) ∧
      menusServedBy menus optCaches ∧
      a ≠ b ∧
      ({a, b} : Finset ℕ) ⊆ Finset.range (2 + 2 * P) ∧
      runDetOnlinePolicy onlineStep ∅ menus = ({a, b}, 2 + 3 * P) ∧
      lastCacheOr ∅ optCaches = {a, b} ∧
      offlineTrajectoryLoads ∅ optCaches = 2 + P := by
  induction P with
  | zero =>
    let M₀ : List (Finset ℕ) := [{0, 1}]
    have hCard01 : ({0, 1} : Finset ℕ).card = 2 := by decide
    have hM₀Cards : ∀ Q ∈ M₀, Q.card = 2 := by
      intro Q hQ; simp only [M₀, List.mem_singleton] at hQ; subst hQ; exact hCard01
    rcases hValid ∅ M₀ hM₀Cards (by simp [M₀]) with ⟨hC₀Cap, Q₀, hQ₀Mem, hQ₀Sub⟩
    simp only [M₀, List.mem_singleton] at hQ₀Mem
    subst hQ₀Mem
    have hC₀Eq : onlineStep ∅ M₀ = {0, 1} :=
      (Finset.eq_of_subset_of_card_le hQ₀Sub (by omega)).symm
    refine ⟨[M₀], [{0, 1}], 0, 1, rfl, rfl, ?_, ?_, ?_, by decide, ?_, ?_, rfl, ?_⟩
    · intro M hM
      simp only [List.mem_singleton] at hM; subst hM
      exact ⟨by simp [M₀], by simp [M₀], hM₀Cards⟩
    · intro C hC
      simp only [List.mem_singleton] at hC; subst hC
      exact le_of_eq hCard01
    · exact ⟨⟨{0, 1}, by simp [M₀], Finset.Subset.refl _⟩, trivial⟩
    · intro x hx
      simp only [Finset.mem_insert, Finset.mem_singleton, Finset.mem_range] at hx ⊢
      omega
    · simp [runDetOnlinePolicy, hC₀Eq, hCard01]
    · simp [offlineTrajectoryLoads, hCard01]
  | succ p ih =>
    rcases ih with
      ⟨ms, cs, a, b, hLenM, hLenC, hMenusOk, hCapOk, hServeOk, hab, hSubRange,
        hOnlineEq, hOptLast, hOptLoads⟩
    let e₁ : ℕ := 2 + 2 * p
    let e₂ : ℕ := 2 + 2 * p + 1
    have haLt : a < 2 + 2 * p :=
      Finset.mem_range.mp (hSubRange (Finset.mem_insert_self a {b}))
    have hbLt : b < 2 + 2 * p :=
      Finset.mem_range.mp (hSubRange (Finset.mem_insert_of_mem (Finset.mem_singleton_self b)))
    have he₁₂ : e₁ ≠ e₂ := by dsimp [e₁, e₂]; omega
    have he₁a : e₁ ≠ a := by dsimp [e₁]; omega
    have he₁b : e₁ ≠ b := by dsimp [e₁]; omega
    have he₂a : e₂ ≠ a := by dsimp [e₂]; omega
    have he₂b : e₂ ≠ b := by dsimp [e₂]; omega
    let M₁ : List (Finset ℕ) := [{a, e₁}, {b, e₂}]
    rcases counterexample_c72bii_single_phase_anchor_split
        hab he₁₂ he₁a he₁b he₂a he₂b onlineStep hValid with
      ⟨M₂, C_opt₁, C_opt₂, hM₂L1, hM₂L2, hM₂Cards, hOpt₁Cap, hOpt₂Cap,
        hServe₁, hServe₂, hPhaseOnlineLoads, hPhaseOptLoads, hSync,
        ⟨u, v, huv, hFinalCacheEq, hUVSub⟩⟩
    have hM₁Cards : ∀ Q ∈ M₁, Q.card = 2 := by
      intro Q hQ
      simp only [M₁, List.mem_cons, List.not_mem_nil, or_false] at hQ
      rcases hQ with rfl | rfl
      · exact card_pair_of_ne he₁a.symm
      · exact card_pair_of_ne he₂b.symm
    refine ⟨ms ++ [M₁, M₂], cs ++ [C_opt₁, C_opt₂], u, v, ?_, ?_, ?_, ?_, ?_, huv, ?_, ?_, ?_, ?_⟩
    · simp only [List.length_append, hLenM, List.length_cons, List.length_nil]
      omega
    · simp only [List.length_append, hLenC, List.length_cons, List.length_nil]
    · intro M hM
      rcases List.mem_append.mp hM with hOld | hNew
      · exact hMenusOk M hOld
      · simp only [List.mem_cons, List.not_mem_nil, or_false] at hNew
        rcases hNew with rfl | rfl
        · exact ⟨by simp [M₁], by simp [M₁], hM₁Cards⟩
        · exact ⟨hM₂L1, hM₂L2, hM₂Cards⟩
    · intro C hC
      rcases List.mem_append.mp hC with hOld | hNew
      · exact hCapOk C hOld
      · simp only [List.mem_cons, List.not_mem_nil, or_false] at hNew
        rcases hNew with rfl | rfl
        · exact hOpt₁Cap
        · exact hOpt₂Cap
    · exact menusServedBy_append hServeOk ⟨hServe₁, hServe₂, trivial⟩
    · intro x hx
      have hx4 := hUVSub hx
      simp only [Finset.mem_insert, Finset.mem_singleton, Finset.mem_range] at hx4 ⊢
      rcases hx4 with rfl | rfl | rfl | rfl <;> (try dsimp only [e₁, e₂]) <;> omega
    · have hApp := runDetOnlinePolicy_append onlineStep ∅ ms [M₁, M₂]
      dsimp only at hApp
      rw [hOnlineEq] at hApp
      dsimp only [runDetOnlinePolicy] at hApp
      rw [hApp, hFinalCacheEq]
      apply Prod.ext
      · rfl
      · dsimp only [M₁] at hPhaseOnlineLoads ⊢
        rw [hFinalCacheEq] at hPhaseOnlineLoads
        omega
    · rw [lastCacheOr_append, hOptLast]
      simp [lastCacheOr, hSync, hFinalCacheEq]
    · rw [offlineTrajectoryLoads_append, hOptLoads, hOptLast]
      simp only [offlineTrajectoryLoads, add_zero]
      omega

/-! ## Cross-topic physical probes

The earlier `SlotProbeTree` model permits probes only within the requested topic. Its projection
bound is restricted to that model. The following model permits every physical address and proves
the volume bound directly; a projection bound is not used in the induction.
-/

/-- A physical probe reveals only whether the selected slot holds that topic's witness. -/
inductive CrossTopicProbeTree (Topic : Type*) (N : ℕ) where
  | halt
  | probe (topic : Topic) (slot : Fin N)
      (onMiss onHit : CrossTopicProbeTree Topic N)

def CrossTopicProbeTree.depth {Topic : Type*} {N : ℕ} :
    CrossTopicProbeTree Topic N → ℕ
  | .halt => 0
  | .probe _ _ l r => 1 + max l.depth r.depth

/-- Successful inference alone is insufficient: an actual probe of the requested address occurs. -/
def CrossTopicProbeTree.hits {Topic : Type*} [DecidableEq Topic] {N : ℕ} :
    CrossTopicProbeTree Topic N → Topic → (Topic → Fin N) → Prop
  | .halt, _, _ => False
  | .probe r a l h, q, x =>
      (r = q ∧ x r = a) ∨ (if x r = a then h.hits q x else l.hits q x)

instance crossTopicHitsDecidable {Topic : Type*} [DecidableEq Topic] {N : ℕ}
    (T : CrossTopicProbeTree Topic N) (q : Topic) (x : Topic → Fin N) :
    Decidable (T.hits q x) :=
  match T with
  | .halt => isFalse id
  | .probe r a l h =>
    letI := crossTopicHitsDecidable l q x
    letI := crossTopicHitsDecidable h q x
    inferInstanceAs (Decidable ((r = q ∧ x r = a) ∨
      (if x r = a then h.hits q x else l.hits q x)))

def CrossTopicProbeTree.supported {Topic : Type*} [DecidableEq Topic] {N : ℕ} :
    CrossTopicProbeTree Topic N → Finset Topic → Prop
  | .halt, _ => True
  | .probe r _ l h, S => r ∈ S ∧ l.supported S ∧ h.supported S

/-- Collapse probes of a coordinate whose value is fixed on the current fiber. -/
def CrossTopicProbeTree.fix {Topic : Type*} [DecidableEq Topic] {N : ℕ}
    (r : Topic) (a : Fin N) : CrossTopicProbeTree Topic N → CrossTopicProbeTree Topic N
  | .halt => .halt
  | .probe q b l h =>
      if q = r then
        if a = b then h.fix r a else l.fix r a
      else .probe q b (l.fix r a) (h.fix r a)

lemma CrossTopicProbeTree.fix_depth_le {Topic : Type*} [DecidableEq Topic] {N : ℕ}
    (T : CrossTopicProbeTree Topic N) (r : Topic) (a : Fin N) :
    (T.fix r a).depth ≤ T.depth := by
  induction T with
  | halt => exact le_rfl
  | probe q b l h il ih =>
    simp only [fix]
    split_ifs <;> simp only [depth] <;> omega

lemma CrossTopicProbeTree.fix_supported {Topic : Type*} [DecidableEq Topic] {N : ℕ}
    (T : CrossTopicProbeTree Topic N) (r : Topic) (a : Fin N) (S : Finset Topic)
    (hs : T.supported S) : (T.fix r a).supported (S.erase r) := by
  induction T with
  | halt => trivial
  | probe q b l h il ih =>
    obtain ⟨hq, hl, hh⟩ := hs
    simp only [fix]
    split_ifs with he hab
    · exact ih hh
    · exact il hl
    · exact ⟨Finset.mem_erase.mpr ⟨he, hq⟩, il hl, ih hh⟩

lemma CrossTopicProbeTree.fix_hits_iff {Topic : Type*} [DecidableEq Topic] {N : ℕ}
    (T : CrossTopicProbeTree Topic N) (r q : Topic) (a : Fin N)
    (x : Topic → Fin N) (hx : x r = a) (hne : q ≠ r) :
    (T.fix r a).hits q x ↔ T.hits q x := by
  induction T with
  | halt => rfl
  | probe t b l h il ih =>
    by_cases ht : t = r
    · subst t
      simp only [fix, ↓reduceIte, hits, hx]
      by_cases hab : a = b
      · subst b
        simpa only [↓reduceIte, Ne.symm hne, false_and, false_or] using ih
      · simp only [hab, ↓reduceIte, Ne.symm hne, false_and, false_or]
        exact il
    · simp only [fix, ht, ↓reduceIte, hits]
      rw [il, ih]

/-- A family of independent query programs, each allowed to probe any active topic. -/
def CrossTopicFeasible {Topic : Type*} [DecidableEq Topic] {N : ℕ}
    (S : Finset Topic) (F : Finset (Topic → Fin N)) (P : Topic → ℕ) : Prop :=
  ∃ T : Topic → CrossTopicProbeTree Topic N, ∀ q ∈ S,
    (T q).supported S ∧ (T q).depth ≤ P q ∧ ∀ x ∈ F, (T q).hits q x

/-- The non-asymmetric projection claim is deliberately absent. The induction is lexicographic in
the number of free coordinates and the sum of probe budgets. Fixed coordinates are eliminated by
`fix`, which uses precisely the pure-hit non-leakage contract. -/
theorem crossTopic_fiber_volume_bound {Topic : Type*} [DecidableEq Topic] {N : ℕ}
    (S : Finset Topic) (F : Finset (Topic → Fin N)) (P : Topic → ℕ)
    (hDetermined : ∀ x ∈ F, ∀ y ∈ F, (∀ q ∈ S, x q = y q) → x = y)
    (hFeasible : CrossTopicFeasible S F P) :
    F.card ≤ ∏ q ∈ S, P q := by
  classical
  induction hn : S.card using Nat.strong_induction_on generalizing S F P with
  | ind n ihDimension =>
    induction hp : (∑ q ∈ S, P q) using Nat.strong_induction_on generalizing F P with
    | ind p ihBudget =>
      by_cases hF : F = ∅
      · simp [hF]
      by_cases hS : S = ∅
      · simp only [hS, Finset.prod_empty]
        exact Finset.card_le_one.mpr (fun x hx y hy ↦
          hDetermined x hx y hy (by simp [hS]))
      obtain ⟨q, hq, hMin⟩ := Finset.exists_min_image S P (Finset.nonempty_iff_ne_empty.mpr hS)
      obtain ⟨T, hT⟩ := hFeasible
      obtain ⟨hsupp, hd, hhits⟩ := hT q hq
      cases hroot : T q with
      | halt =>
        obtain ⟨x, hx⟩ := Finset.nonempty_iff_ne_empty.mpr hF
        have := hhits x hx
        simp [hroot, CrossTopicProbeTree.hits] at this
      | probe r a l h =>
        have hSupp' : r ∈ S ∧ l.supported S ∧ h.supported S := by
          simpa [hroot, CrossTopicProbeTree.supported] using hsupp
        obtain ⟨hr, hl, _⟩ := hSupp'
        have hDepth : 1 + max l.depth h.depth ≤ P q := by
          simpa [hroot, CrossTopicProbeTree.depth] using hd
        have hPq : 0 < P q := by omega
        let Fmiss := F.filter (fun x ↦ x r ≠ a)
        let Fhit := F.filter (fun x ↦ x r = a)
        let Pmiss := Function.update P q (P q - 1)
        have hPeq : ∀ t ∈ S.erase q, Pmiss t = P t := by
          intro t ht
          exact Function.update_of_ne (Finset.mem_erase.mp ht).1 _ _
        have hSum : (∑ t ∈ S, Pmiss t) < p := by
          rw [← hp, ← Finset.add_sum_erase S P hq,
            ← Finset.add_sum_erase S Pmiss hq]
          have he : (∑ t ∈ S.erase q, Pmiss t) = ∑ t ∈ S.erase q, P t :=
            Finset.sum_congr rfl hPeq
          rw [he]
          simp only [Pmiss, Function.update_self]
          omega
        have hMissFeasible : CrossTopicFeasible S Fmiss Pmiss := by
          refine ⟨Function.update T q l, ?_⟩
          intro t ht
          by_cases he : t = q
          · subst t
            simp only [Function.update_self]
            refine ⟨hl, ?_, ?_⟩
            · simpa only [Pmiss, Function.update_self] using
                (by omega : l.depth ≤ P q - 1)
            · intro x hx
              obtain ⟨hxF, hxr⟩ := Finset.mem_filter.mp hx
              have hxhit := hhits x hxF
              simp only [hroot, CrossTopicProbeTree.hits, hxr, ↓reduceIte,
                and_false, false_or] at hxhit
              exact hxhit
          · rw [Function.update_of_ne he]
            obtain ⟨hst, hdt, hht⟩ := hT t ht
            refine ⟨hst, ?_, fun x hx ↦ hht x (Finset.mem_filter.mp hx).1⟩
            simpa [Pmiss, he] using hdt
        have hMissBound : Fmiss.card ≤ ∏ t ∈ S, Pmiss t :=
          ihBudget _ hSum Fmiss Pmiss
            (fun x hx y hy he ↦ hDetermined x (Finset.mem_filter.mp hx).1
              y (Finset.mem_filter.mp hy).1 he) hMissFeasible rfl
        have hHitDetermined : ∀ x ∈ Fhit, ∀ y ∈ Fhit,
            (∀ t ∈ S.erase r, x t = y t) → x = y := by
          intro x hx y hy he
          obtain ⟨hxF, hxr⟩ := Finset.mem_filter.mp hx
          obtain ⟨hyF, hyr⟩ := Finset.mem_filter.mp hy
          apply hDetermined x hxF y hyF
          intro t ht
          by_cases htr : t = r
          · subst t; exact hxr.trans hyr.symm
          · exact he t (Finset.mem_erase.mpr ⟨htr, ht⟩)
        have hHitFeasible : CrossTopicFeasible (S.erase r) Fhit P := by
          refine ⟨fun t ↦ (T t).fix r a, ?_⟩
          intro t ht
          obtain ⟨htr, htS⟩ := Finset.mem_erase.mp ht
          obtain ⟨hst, hdt, hht⟩ := hT t htS
          refine ⟨(T t).fix_supported r a S hst,
            le_trans ((T t).fix_depth_le r a) hdt, ?_⟩
          intro x hx
          obtain ⟨hxF, hxr⟩ := Finset.mem_filter.mp hx
          exact ((T t).fix_hits_iff r t a x hxr htr).mpr (hht x hxF)
        have hCard : (S.erase r).card < n := by
          rw [← hn]
          exact Finset.card_erase_lt_of_mem hr
        have hHitBound : Fhit.card ≤ ∏ t ∈ S.erase r, P t :=
          ihDimension _ hCard (S.erase r) Fhit P hHitDetermined hHitFeasible rfl
        have hEraseProd : (∏ t ∈ S.erase r, P t) ≤ ∏ t ∈ S.erase q, P t := by
          by_cases hrq : r = q
          · subst r; exact le_rfl
          have hr' : r ∈ S.erase q := Finset.mem_erase.mpr ⟨hrq, hr⟩
          have hq' : q ∈ S.erase r := Finset.mem_erase.mpr ⟨Ne.symm hrq, hq⟩
          have he : (S.erase r).erase q = (S.erase q).erase r := by
            ext t
            simp only [Finset.mem_erase]
            tauto
          rw [← Finset.mul_prod_erase (S.erase r) P hq',
            ← Finset.mul_prod_erase (S.erase q) P hr', he]
          exact Nat.mul_le_mul_right _ (hMin r hr)
        have hPartition : F.card = Fmiss.card + Fhit.card := by
          simpa [Fmiss, Fhit, add_comm] using
            (Finset.card_filter_add_card_filter_not (s := F) (p := fun x ↦ x r = a)).symm
        have hMissProd : (∏ t ∈ S, Pmiss t) = (P q - 1) * ∏ t ∈ S.erase q, P t := by
          rw [← Finset.mul_prod_erase S Pmiss hq]
          simp only [Pmiss, Function.update_self]
          congr 1
          exact Finset.prod_congr rfl hPeq
        rw [hPartition, ← Finset.mul_prod_erase S P hq]
        rw [hMissProd] at hMissBound
        have hHitLe := le_trans hHitBound hEraseProd
        calc
          Fmiss.card + Fhit.card ≤
              (P q - 1) * (∏ t ∈ S.erase q, P t) + ∏ t ∈ S.erase q, P t :=
            Nat.add_le_add hMissBound hHitLe
          _ = P q * ∏ t ∈ S.erase q, P t := by
            calc
              (P q - 1) * (∏ t ∈ S.erase q, P t) + ∏ t ∈ S.erase q, P t =
                  ((P q - 1) + 1) * ∏ t ∈ S.erase q, P t := by ring
              _ = P q * ∏ t ∈ S.erase q, P t := by rw [Nat.sub_add_cancel (by omega : 1 ≤ P q)]

lemma CrossTopicProbeTree.supported_univ {Topic : Type*} [Fintype Topic]
    [DecidableEq Topic] {N : ℕ} (T : CrossTopicProbeTree Topic N) :
    T.supported Finset.univ := by
  induction T with
  | halt => trivial
  | probe r a l h il ih => exact ⟨Finset.mem_univ r, il, ih⟩

structure CrossTopicWitnessController (U N K_mem : ℕ) (P : Fin U → ℕ) where
  enc : ArchiveConfig U N → Fin K_mem
  tree : Fin K_mem → Fin U → CrossTopicProbeTree (Fin U) N
  depth_le : ∀ z q, (tree z q).depth ≤ P q
  physicalHit : ∀ x q, (tree (enc x) q).hits q x

/-- The repaired asymmetric Eq. (4.1u), for arbitrary cross-topic adaptive probe programs. -/
theorem crossTopic_space_observation_bound_4_1u {U N K_mem : ℕ} {P : Fin U → ℕ}
    (ctrl : CrossTopicWitnessController U N K_mem P) :
    N ^ U ≤ K_mem * ∏ q : Fin U, P q := by
  have hfiber : ∀ z, (encoderFiber ctrl.enc z).card ≤ ∏ q : Fin U, P q := by
    intro z
    apply crossTopic_fiber_volume_bound Finset.univ (encoderFiber ctrl.enc z) P
    · intro x _ y _ he
      exact funext (fun q ↦ he q (Finset.mem_univ q))
    · refine ⟨ctrl.tree z, fun q _ ↦ ⟨(ctrl.tree z q).supported_univ, ctrl.depth_le z q, ?_⟩⟩
      intro x hx
      have he : ctrl.enc x = z := (Finset.mem_filter.mp hx).2
      simpa only [he] using ctrl.physicalHit x q
  rw [← sum_encoderFiber_card U N K_mem ctrl.enc]
  calc
    (∑ z : Fin K_mem, (encoderFiber ctrl.enc z).card) ≤
        ∑ _z : Fin K_mem, ∏ q : Fin U, P q := Finset.sum_le_sum (fun z _ ↦ hfiber z)
    _ = K_mem * ∏ q : Fin U, P q := by simp

/-- The physical address space is indexed by independent containers; binding several logical
topics to one container does not create independent witness coordinates. -/
structure SharedPhysicalWitnessAccess (U G_ind N K_mem P_obs : ℕ) where
  binding : Fin U → Fin G_ind
  independentRepresentatives : Function.Surjective binding
  physical : CrossTopicWitnessController G_ind N K_mem (fun _ ↦ P_obs)

theorem shared_physical_independence_bound {U G_ind N K_mem P_obs : ℕ}
    (A : SharedPhysicalWitnessAccess U G_ind N K_mem P_obs) :
    N ^ G_ind ≤ K_mem * P_obs ^ G_ind := by
  simpa using crossTopic_space_observation_bound_4_1u A.physical

/-- One container may serve arbitrarily many logical topics while its independent archive has
only `N`, rather than `N^U`, configurations. -/
theorem one_shared_container_configuration_count (U N : ℕ) :
    Fintype.card (Fin 1 → Fin N) = N ∧
      ∀ binding : Fin U → Fin 1, ∀ x : Fin 1 → Fin N, ∀ q r : Fin U,
        x (binding q) = x (binding r) := by
  refine ⟨by simp, ?_⟩
  intro binding x q r
  congr 1
  exact Subsingleton.elim _ _

/-- Potential first physically read values for a requested topic. Once the target is hit, values
in the hit subtree cannot enlarge the set of possible first-hit witness slots. -/
def CrossTopicProbeTree.firstHitSlots {Topic : Type*} [DecidableEq Topic] {N : ℕ}
    (q : Topic) : CrossTopicProbeTree Topic N → Finset (Fin N)
  | .halt => ∅
  | .probe r a l h =>
      if r = q then insert a (l.firstHitSlots q)
      else l.firstHitSlots q ∪ h.firstHitSlots q

lemma CrossTopicProbeTree.hit_mem_firstHitSlots {Topic : Type*} [DecidableEq Topic]
    {N : ℕ} (T : CrossTopicProbeTree Topic N) (q : Topic) (x : Topic → Fin N)
    (hh : T.hits q x) : x q ∈ T.firstHitSlots q := by
  induction T with
  | halt => exact False.elim hh
  | probe r a l h il ih =>
    by_cases hr : r = q
    · subst r
      simp only [firstHitSlots, ↓reduceIte, Finset.mem_insert]
      by_cases hx : x q = a
      · exact Or.inl hx
      · simp only [hits, hx, ↓reduceIte, and_false, false_or] at hh
        exact Or.inr (il hh)
    · simp only [hits, hr, false_and, false_or] at hh
      simp only [firstHitSlots, hr, ↓reduceIte, Finset.mem_union]
      split_ifs at hh
      · exact Or.inr (ih hh)
      · exact Or.inl (il hh)

lemma CrossTopicProbeTree.firstHitSlots_card_depth_one {Topic : Type*}
    [DecidableEq Topic] {N : ℕ} (T : CrossTopicProbeTree Topic N) (q : Topic)
    (hd : T.depth ≤ 1) : (T.firstHitSlots q).card ≤ 1 := by
  cases T with
  | halt => simp [firstHitSlots]
  | probe r a l h =>
    cases l <;> cases h <;>
      simp_all [depth, firstHitSlots]; split_ifs <;> simp

/-- At depth two even cross-topic adaptivity cannot cover three values of one coordinate. This
refutes the requested `(P₁,P₂)=(2,2)` three-point example without weakening physical reading. -/
theorem crossTopic_projection_card_depth_two {Topic : Type*} [DecidableEq Topic]
    {N : ℕ} (T : CrossTopicProbeTree Topic N) (q : Topic)
    (F : Finset (Topic → Fin N)) (hd : T.depth ≤ 2)
    (hh : ∀ x ∈ F, T.hits q x) :
    (F.image (fun x ↦ x q)).card ≤ 2 := by
  have hsub : F.image (fun x ↦ x q) ⊆ T.firstHitSlots q := by
    intro a ha
    obtain ⟨x, hx, rfl⟩ := Finset.mem_image.mp ha
    exact T.hit_mem_firstHitSlots q x (hh x hx)
  apply le_trans (Finset.card_le_card hsub)
  cases T with
  | halt => simp [CrossTopicProbeTree.firstHitSlots]
  | probe r a l h =>
    have hdepth : 1 + max l.depth h.depth ≤ 2 := hd
    have hl := l.firstHitSlots_card_depth_one q (by omega)
    have hr := h.firstHitSlots_card_depth_one q (by omega)
    simp only [CrossTopicProbeTree.firstHitSlots]
    split_ifs
    · exact le_trans (Finset.card_insert_le _ _) (by omega)
    · exact le_trans (Finset.card_union_le _ _) (by omega)

/-- Four configurations with four first-coordinate values, all verified by three probes. The
root of the first query probes the second topic, then physically reads one of two target slots.
This is the non-vacuous cross-topic projection counterexample from Volume III §C.8. -/
def crossTopicFourPoint (i : Fin 4) : Fin 2 → Fin 4 :=
  fun q ↦ if q = 0 then i else if i.val < 2 then 0 else 1

def crossTopicFourPointTree : Fin 2 → CrossTopicProbeTree (Fin 2) 4 :=
  fun q ↦ if q = 0 then
    .probe 1 0
      (.probe 0 2 (.probe 0 3 .halt .halt) .halt)
      (.probe 0 0 (.probe 0 1 .halt .halt) .halt)
    else .probe 1 0 (.probe 1 1 .halt .halt) .halt

theorem crossTopic_projection_counterexample_depth_three :
    (Finset.univ.image crossTopicFourPoint).card = 4 ∧
      ((Finset.univ.image crossTopicFourPoint).image (fun x ↦ x 0)).card = 4 ∧
      ∀ q : Fin 2, (crossTopicFourPointTree q).depth ≤ 3 ∧
        ∀ i : Fin 4, (crossTopicFourPointTree q).hits q (crossTopicFourPoint i) := by
  refine ⟨?_, ?_, ?_⟩
  · rw [Finset.card_image_of_injective]
    · simp
    · intro i j he
      have := congrFun he 0
      simpa [crossTopicFourPoint] using this
  · have he : (Finset.univ.image crossTopicFourPoint).image (fun x ↦ x 0) =
        (Finset.univ : Finset (Fin 4)) := by
      ext i
      simp [Finset.mem_image, crossTopicFourPoint]
    rw [he]
    simp
  · intro q
    fin_cases q <;> constructor <;> decide

/-! ## Continuous Cauchy block composition

The plus-sign convention below is the manuscript's minus-sign convention with `β` replaced by
`-β`. A block is a binary partition tree: merging concatenates its disjoint input occurrences.
-/

inductive CauchyRationalBlock (F : Type*) where
  | leaf (β x : F)
  | merge (left right : CauchyRationalBlock F)

def CauchyRationalBlock.size {F : Type*} : CauchyRationalBlock F → ℕ
  | .leaf _ _ => 1
  | .merge l r => l.size + r.size

noncomputable def CauchyRationalBlock.denominator {F : Type*} [Field F] :
    CauchyRationalBlock F → Polynomial F
  | .leaf β _ => Polynomial.X + Polynomial.C β
  | .merge l r => l.denominator * r.denominator

noncomputable def CauchyRationalBlock.numerator {F : Type*} [Field F] :
    CauchyRationalBlock F → Polynomial F
  | .leaf _ x => Polynomial.C x
  | .merge l r => l.numerator * r.denominator + r.numerator * l.denominator

def CauchyRationalBlock.value {F : Type*} [Field F] : CauchyRationalBlock F → F → F
  | .leaf β x, α => x / (α + β)
  | .merge l r, α => l.value α + r.value α

theorem CauchyRationalBlock.size_pos {F : Type*} (B : CauchyRationalBlock F) :
    0 < B.size := by
  induction B with
  | leaf => exact Nat.zero_lt_one
  | merge l r il ir => simp only [size]; omega

theorem CauchyRationalBlock.denominator_monic {F : Type*} [Field F]
    (B : CauchyRationalBlock F) : B.denominator.Monic := by
  induction B with
  | leaf β x =>
    simpa [denominator] using Polynomial.monic_X_sub_C (-β)
  | merge l r il ir => exact il.mul ir

theorem CauchyRationalBlock.denominator_natDegree {F : Type*} [Field F]
    (B : CauchyRationalBlock F) : B.denominator.natDegree = B.size := by
  induction B with
  | leaf β x => simp [denominator, size]
  | merge l r il ir =>
    simp only [denominator, size,
      Polynomial.natDegree_mul l.denominator_monic.ne_zero r.denominator_monic.ne_zero, il, ir]

theorem CauchyRationalBlock.numerator_natDegree_lt {F : Type*} [Field F]
    (B : CauchyRationalBlock F) : B.numerator.natDegree < B.size := by
  induction B with
  | leaf β x => simp [numerator, size]
  | merge l r il ir =>
    have hl : (l.numerator * r.denominator).natDegree ≤
        l.numerator.natDegree + r.denominator.natDegree := Polynomial.natDegree_mul_le
    have hr : (r.numerator * l.denominator).natDegree ≤
        r.numerator.natDegree + l.denominator.natDegree := Polynomial.natDegree_mul_le
    have ha := Polynomial.natDegree_add_le
      (l.numerator * r.denominator) (r.numerator * l.denominator)
    rw [r.denominator_natDegree] at hl
    rw [l.denominator_natDegree] at hr
    change (l.numerator * r.denominator + r.numerator * l.denominator).natDegree < l.size + r.size
    omega

/-- The exact rational fraction merge, including every leaf contribution. -/
theorem CauchyRationalBlock.eval_ratio_eq {F : Type*} [Field F]
    (B : CauchyRationalBlock F) (α : F) (hQ : B.denominator.eval α ≠ 0) :
    B.numerator.eval α / B.denominator.eval α = B.value α := by
  induction B with
  | leaf β x => simp [numerator, denominator, value]
  | merge l r il ir =>
    have hp : l.denominator.eval α * r.denominator.eval α ≠ 0 := by
      simpa only [denominator, Polynomial.eval_mul] using hQ
    obtain ⟨hl, hr⟩ := mul_ne_zero_iff.mp hp
    simp only [numerator, denominator, Polynomial.eval_add, Polynomial.eval_mul, value]
    rw [← il hl, ← ir hr]
    field_simp

/-- Exact coefficient slots of the stored polynomial pair. The numerator reserves its degree
bound even when cancellation lowers its actual degree. -/
def CauchyRationalBlock.coefficientSlots {F : Type*} (B : CauchyRationalBlock F) : ℕ :=
  (B.size + 1) + B.size

theorem CauchyRationalBlock.coefficientSlots_eq {F : Type*} (B : CauchyRationalBlock F) :
    B.coefficientSlots = 2 * B.size + 1 := by
  simp only [coefficientSlots]
  omega

/-- The clamp required by variable-length stopping, including the `N=5,k₀=1` boundary. -/
def cauchyStoppingThreshold (N k₀ : ℕ) : ℕ := max 1 (N / (2 * (k₀ + 2)))

theorem cauchyStoppingThreshold_positive (N k₀ : ℕ) :
    1 ≤ cauchyStoppingThreshold N k₀ := le_max_left _ _

theorem cauchyStoppingThreshold_markov_coefficient {N k₀ : ℕ}
    (hN : 3 ≤ N) (hk : k₀ + 2 ≤ N - N / 2) :
    3 * (cauchyStoppingThreshold N k₀ * (k₀ + 2)) ≤ 2 * N := by
  unfold cauchyStoppingThreshold
  by_cases h : N / (2 * (k₀ + 2)) ≤ 1
  · rw [max_eq_left h]
    simp only [one_mul]
    omega
  · rw [max_eq_right (by omega)]
    have hdiv := Nat.div_mul_le_self N (2 * (k₀ + 2))
    nlinarith

theorem cauchyStoppingThreshold_five_one :
    5 / (2 * (1 + 2)) = 0 ∧ cauchyStoppingThreshold 5 1 = 1 ∧
      3 * (cauchyStoppingThreshold 5 1 * (1 + 2)) ≤ 2 * 5 := by
  decide

/-! ## Zero-active completion feasibility

The Boolean table tracks feasibility, independently of the numeric objective and zero weights.
Each internal node has the two child separator relations of a binary tree decomposition.
-/

inductive ZeroActiveTree (State : Type*) where
  | leaf (valid inactive : State → Bool)
  | branch (valid inactive : State → Bool) (leftRel rightRel : State → State → Bool)
      (left right : ZeroActiveTree State)

def ZeroActiveTree.emptyCompletion {State : Type*} : ZeroActiveTree State → State → Prop
  | .leaf valid inactive, a => valid a = true ∧ inactive a = true
  | .branch valid inactive lr rr l r, a =>
      valid a = true ∧ inactive a = true ∧
        (∃ b, lr a b = true ∧ l.emptyCompletion b) ∧
        (∃ c, rr a c = true ∧ r.emptyCompletion c)

def ZeroActiveTree.zeroActiveTable {State : Type*} [Fintype State] :
    ZeroActiveTree State → State → Bool
  | .leaf valid inactive, a => valid a && inactive a
  | .branch valid inactive lr rr l r, a =>
      (valid a && inactive a) &&
        decide (∃ b, lr a b = true ∧ l.zeroActiveTable b = true) &&
        decide (∃ c, rr a c = true ∧ r.zeroActiveTable c = true)

theorem ZeroActiveTree.zeroActiveTable_iff_emptyCompletion {State : Type*} [Fintype State]
    (T : ZeroActiveTree State) (a : State) :
    T.zeroActiveTable a = true ↔ T.emptyCompletion a := by
  induction T generalizing a with
  | leaf valid inactive => simp [zeroActiveTable, emptyCompletion]
  | branch valid inactive lr rr l r il ir =>
    simp only [zeroActiveTable, Bool.and_eq_true, decide_eq_true_eq, emptyCompletion, il, ir]
    tauto

/-- The only valid completion activates a mandatory zero-weight physical component. -/
theorem counterexample_c77b_zero_cost_is_not_empty_feasibility :
    let T : ZeroActiveTree Bool := .leaf id Bool.not
    let objective : Bool → ℝ := fun active ↦ if active then 0 else 1
    univInf objective = 0 ∧ T.zeroActiveTable true = false ∧
      ¬ T.emptyCompletion true ∧ (id false : Bool) = false := by
  dsimp only
  refine ⟨?_, rfl, ?_, rfl⟩
  · apply le_antisymm
    · simpa using univInf_le (fun active : Bool ↦ if active then (0 : ℝ) else 1) true
    · apply le_univInf
      intro a
      cases a <;> norm_num
  · simp [ZeroActiveTree.emptyCompletion]

/-- Count all committed updates, including repeated updates of the same bag. -/
def subtreeUpdateCount {Node : Type*} [DecidableEq Node]
    (subtree : Finset Node) (history : List Node) : ℕ :=
  (history.filter (fun v ↦ v ∈ subtree)).length

def outsideUpdateCount {Node : Type*} [DecidableEq Node]
    (subtree : Finset Node) (history : List Node) : ℕ :=
  (history.filter (fun v ↦ v ∉ subtree)).length

/-- The precise `OutsideUpd = Upd_global - upd_sub` invariant, with no unsigned underflow. -/
theorem outsideUpdateCount_eq_global_subtree {Node : Type*} [DecidableEq Node]
    (subtree : Finset Node) (history : List Node) :
    outsideUpdateCount subtree history = history.length - subtreeUpdateCount subtree history := by
  have hsum : outsideUpdateCount subtree history + subtreeUpdateCount subtree history =
      history.length := by
    induction history with
    | nil => rfl
    | cons v rest ih =>
      by_cases hv : v ∈ subtree <;>
        simp [outsideUpdateCount, subtreeUpdateCount, hv] at * <;> omega
  omega

/-- Equal version stamps before and after a committed suffix mean that no outside bag changed. -/
theorem outsideUpdateCount_unchanged_iff {Node : Type*} [DecidableEq Node]
    (subtree : Finset Node) (history delta : List Node) :
    outsideUpdateCount subtree (history ++ delta) = outsideUpdateCount subtree history ↔
      ∀ v ∈ delta, v ∈ subtree := by
  simp only [outsideUpdateCount, List.filter_append, List.length_append,
    Nat.add_eq_left, List.length_eq_zero_iff, List.filter_eq_nil_iff]
  simp

def applyBagUpdates {Node State : Type*} [DecidableEq Node] :
    List (Node × (State → ℝ)) → (Node → State → ℝ) → Node → State → ℝ
  | [], φ => φ
  | (v, newLocal) :: rest, φ => applyBagUpdates rest (Function.update φ v newLocal)

/-- The semantic owner of version validity: updates wholly inside a subtree preserve every
outside local table. Any deterministic outside-table computation therefore stays valid. -/
theorem applyBagUpdates_outside_unchanged {Node State : Type*} [DecidableEq Node]
    (subtree : Finset Node) (updates : List (Node × (State → ℝ)))
    (φ : Node → State → ℝ) (hInside : ∀ u ∈ updates, u.1 ∈ subtree)
    (v : Node) (hv : v ∉ subtree) : applyBagUpdates updates φ v = φ v := by
  induction updates generalizing φ with
  | nil => rfl
  | cons u rest ih =>
    simp only [applyBagUpdates]
    rw [ih _ (fun w hw ↦ hInside w (List.mem_cons_of_mem _ hw))]
    apply Function.update_of_ne
    intro he
    apply hv
    rw [he]
    exact hInside u List.mem_cons_self

/-- Sequential single-bag updates: the second screening query evaluates to 100 with a stale
outside table, whereas pulling the committed first update gives the true optimum 7. -/
theorem counterexample_c69b_sequential_stale_outside :
    let oldLeft : Bool → ℝ := fun y ↦ if y then 1000 else 50
    let newLeft : Bool → ℝ := fun y ↦ if y then 3 else 50
    let newRight : Bool → ℝ := fun y ↦ if y then 4 else 50
    univInf (fun y ↦ newRight y + oldLeft y) = 100 ∧
      univInf (fun y ↦ newRight y + newLeft y) = 7 := by
  dsimp only
  constructor
  · apply le_antisymm
    · convert univInf_le (fun y : Bool ↦
        (if y then (4 : ℝ) else 50) + (if y then (1000 : ℝ) else 50)) false
        using 1; norm_num
    · apply le_univInf
      intro y
      cases y <;> norm_num
  · apply le_antisymm
    · convert univInf_le (fun y : Bool ↦
        (if y then (4 : ℝ) else 50) + (if y then (3 : ℝ) else 50)) true
        using 1; norm_num
    · apply le_univInf
      intro y
      cases y <;> norm_num

/-- Finite counting form of the clamped stopping argument. `output r x` is zero when input `x`
has already halted before phase `r`; no fixed running length or padding probes are assumed. -/
theorem finite_variable_stopping_average
    {Input : Type*} [Fintype Input] [Nonempty Input]
    {N k₀ m : ℕ} (hN : 3 ≤ N) (hm : 0 < m) (hk : k₀ + 2 ≤ N - N / 2)
    (probes : Input → ℕ)
    (output : Fin (cauchyStoppingThreshold N k₀) → Input → ℝ)
    (hNonneg : ∀ r x, 0 ≤ output r x)
    (hEpoch : ∀ r, (∑ x, output r x) < (Fintype.card Input : ℝ) * (k₀ + 2))
    (hCompletion : ∀ x, probes x / m + 1 ≤ cauchyStoppingThreshold N k₀ →
      (N : ℝ) ≤ ∑ r, output r x) :
    (∑ x, (probes x : ℝ)) / Fintype.card Input >
      (1 / 3 : ℝ) * m * cauchyStoppingThreshold N k₀ := by
  classical
  let R := cauchyStoppingThreshold N k₀
  let total : ℝ := Fintype.card Input
  let early := Finset.univ.filter (fun x ↦ probes x / m + 1 ≤ R)
  let late := Finset.univ.filter (fun x ↦ ¬ probes x / m + 1 ≤ R)
  have hTotal : 0 < total := by
    change (0 : ℝ) < (Fintype.card Input : ℝ)
    exact_mod_cast (Fintype.card_pos : 0 < Fintype.card Input)
  have hR : 0 < R := lt_of_lt_of_le Nat.zero_lt_one (cauchyStoppingThreshold_positive N k₀)
  have hCount : (early.card : ℝ) + late.card = total := by
    have hc := Finset.card_filter_add_card_filter_not
      (s := (Finset.univ : Finset Input)) (p := fun x ↦ probes x / m + 1 ≤ R)
    simp only [Finset.card_univ] at hc
    dsimp only [early, late, total]
    exact_mod_cast hc
  have hAll : (∑ x, ∑ r : Fin R, output r x) < total * R * (k₀ + 2) := by
    rw [Finset.sum_comm]
    calc
      (∑ r : Fin R, ∑ x, output r x) < ∑ _r : Fin R, total * (k₀ + 2) := by
        apply Finset.sum_lt_sum_of_nonempty
          (show (Finset.univ : Finset (Fin R)).Nonempty from
            ⟨⟨0, hR⟩, Finset.mem_univ _⟩)
        intro r _
        exact hEpoch r
      _ = total * R * (k₀ + 2) := by
        simp only [Finset.sum_const, Finset.card_univ, Fintype.card_fin, nsmul_eq_mul]
        ring
  have hEarly : (N : ℝ) * early.card ≤ ∑ x, ∑ r : Fin R, output r x := by
    calc
      (N : ℝ) * early.card = ∑ _x ∈ early, (N : ℝ) := by simp [mul_comm]
      _ ≤ ∑ x ∈ early, ∑ r : Fin R, output r x := by
        apply Finset.sum_le_sum
        intro x hx
        exact hCompletion x (Finset.mem_filter.mp hx).2
      _ ≤ ∑ x, ∑ r : Fin R, output r x := by
        apply Finset.sum_le_sum_of_subset_of_nonneg (Finset.subset_univ early)
        intro x _ _
        exact Finset.sum_nonneg (fun r _ ↦ hNonneg r x)
  have hCoeff : 3 * ((R : ℝ) * (k₀ + 2)) ≤ 2 * N := by
    exact_mod_cast cauchyStoppingThreshold_markov_coefficient hN hk
  have hNpos : (0 : ℝ) < N := by exact_mod_cast (by omega : 0 < N)
  have hEarlyStrict : 3 * (early.card : ℝ) < 2 * total := by
    have hScale := mul_le_mul_of_nonneg_left hCoeff (le_of_lt hTotal)
    nlinarith
  have hLate : total < 3 * (late.card : ℝ) := by linarith
  have hProbes : (m : ℝ) * R * late.card ≤ ∑ x, (probes x : ℝ) := by
    calc
      (m : ℝ) * R * late.card = ∑ _x ∈ late, ((m : ℝ) * R) := by simp [mul_comm]
      _ ≤ ∑ x ∈ late, (probes x : ℝ) := by
        apply Finset.sum_le_sum
        intro x hx
        have hxR := (Finset.mem_filter.mp hx).2
        have hDiv : R ≤ probes x / m := by omega
        have hNat : m * R ≤ probes x :=
          le_trans (Nat.mul_le_mul_left m hDiv) (Nat.mul_div_le (probes x) m)
        exact_mod_cast hNat
      _ ≤ ∑ x, (probes x : ℝ) := by
        apply Finset.sum_le_sum_of_subset_of_nonneg (Finset.subset_univ late)
        intro x _ _
        positivity
  have hMR : (0 : ℝ) < (m : ℝ) * R := by
    have : (0 : ℝ) < m := by exact_mod_cast hm
    have : (0 : ℝ) < R := by exact_mod_cast hR
    positivity
  have hScaled := mul_lt_mul_of_pos_left hLate hMR
  apply (lt_div_iff₀ hTotal).mpr
  nlinarith

/-- Cauchy specialization of the finite stopping proof. Phase expectation bounds are discharged
by the matrix-fiber/Kraft theorem, rather than assumed as an independent probabilistic oracle. -/
theorem cauchy_variable_stopping_average_lower_bound
    {F : Type*} [Field F] [Fintype F] [DecidableEq F] {N K_mem M k₀ : ℕ}
    (α β : Fin N → F) (hα : Function.Injective α) (hβ : Function.Injective β)
    (hDisj : ∀ u j, α u ≠ β j)
    (probes : (Fin N → F) → ℕ)
    (epochs : Fin (cauchyStoppingThreshold N k₀) → CauchyProbeEpoch F N K_mem)
    (hMem : K_mem ≤ 2 ^ M)
    (hDepth : ∀ r z, ((epochs r).tree z).depth ≤ N / 2)
    (hComplete : ∀ X, probes X / (N / 2) + 1 ≤ cauchyStoppingThreshold N k₀ →
      N ≤ ∑ r, (epochs r).outputCount α β X)
    (hN : 3 ≤ N) (hq : 2 * N ≤ Fintype.card F)
    (hM : 2 ^ M < Fintype.card F ^ (k₀ + 1))
    (hk : k₀ + 1 ≤ N - N / 2 - 1) :
    (∑ X : Fin N → F, (probes X : ℝ)) / ((Fintype.card F : ℝ) ^ N) >
      (1 / 3 : ℝ) * (N / 2 : ℕ) * cauchyStoppingThreshold N k₀ := by
  have hm : 0 < N / 2 := by omega
  have hk' : k₀ + 2 ≤ N - N / 2 := by omega
  have hCard : (Fintype.card (Fin N → F) : ℝ) = (Fintype.card F : ℝ) ^ N := by
    simp only [Fintype.card_fun, Fintype.card_fin, Nat.cast_pow]
  rw [← hCard]
  apply finite_variable_stopping_average hN hm hk' probes
    (fun r X ↦ ((epochs r).outputCount α β X : ℝ))
  · intro r X
    positivity
  · intro r
    have hMean := cauchy_single_epoch_expectation_lt α β hα hβ hDisj (epochs r)
      hMem (hDepth r) (by omega : 2 ≤ N) rfl hq hM hk
    have hPos : (0 : ℝ) < (Fintype.card F : ℝ) ^ N := by positivity
    have he := (div_lt_iff₀ hPos).mp hMean
    rw [hCard]
    nlinarith [he]
  · intro X hX
    exact_mod_cast hComplete X hX

/-- Zero-based notation for the requested points `(1,1),(2,1),(3,2)`. -/
def crossTopicThreePoint (i : Fin 3) : Fin 2 → Fin 3 :=
  fun q ↦ if q = 0 then i else if i.val < 2 then 0 else 1

theorem requested_three_point_two_probe_witness_impossible
    (T : CrossTopicProbeTree (Fin 2) 3) (hd : T.depth ≤ 2) :
    ¬ ∀ i : Fin 3, T.hits 0 (crossTopicThreePoint i) := by
  intro hh
  have hf : ∀ x ∈ Finset.univ.image crossTopicThreePoint, T.hits 0 x := by
    intro x hx
    obtain ⟨i, _, rfl⟩ := Finset.mem_image.mp hx
    exact hh i
  have hBound := crossTopic_projection_card_depth_two T 0
    (Finset.univ.image crossTopicThreePoint) hd hf
  have hProjection : ((Finset.univ.image crossTopicThreePoint).image (fun x ↦ x 0)).card = 3 := by
    simp [Finset.image_image, Function.comp_def, crossTopicThreePoint]
  omega

/-- Pull the outside tables along a root-to-bag chain, using each ancestor's current local and
sibling-message potential. The second component counts table refreshes, not field operations. -/
noncomputable def pullOutsidePrefix {State : Type*} [Fintype State] [Nonempty State]
    {depth : ℕ} (φ : Fin (depth + 1) → State → ℝ)
    (ψ : Fin depth → State → State → ℝ) :
    (k : ℕ) → (k ≤ depth) → (State → ℝ) × ℕ
  | 0, _ => (fun _ ↦ 0, 0)
  | k + 1, hk =>
      let previous := pullOutsidePrefix φ ψ k (by omega)
      (fun a ↦ univInf (fun b ↦ previous.1 b + φ ⟨k, by omega⟩ b + ψ ⟨k, by omega⟩ b a),
        previous.2 + 1)

theorem pullOutsidePrefix_correct_and_refresh_count {State : Type*}
    [Fintype State] [Nonempty State] {depth : ℕ}
    (φ : Fin (depth + 1) → State → ℝ) (ψ : Fin depth → State → State → ℝ)
    (k : ℕ) (hk : k ≤ depth) :
    (pullOutsidePrefix φ ψ k hk).1 = chainPrefixExclAux φ ψ k hk ∧
      (pullOutsidePrefix φ ψ k hk).2 = k := by
  induction k with
  | zero => exact ⟨rfl, rfl⟩
  | succ k ih =>
    have hp := ih (by omega)
    simp [pullOutsidePrefix, chainPrefixExclAux, hp.1, hp.2]

/-- Exact hypothetical optimum at the end of a pulled root path. `F'_v` includes every current
child message. Sibling subtrees on the path have already been absorbed into ancestor potentials.
This statement is valid after any number of preceding single-bag commits. -/
theorem pulled_outside_with_child_messages_exact {State : Type*}
    [Fintype State] [Nonempty State] {depth children : ℕ}
    (φ : Fin (depth + 1) → State → ℝ) (ψ : Fin depth → State → State → ℝ)
    (localCost : State → ℝ) (msg_up : Fin children → State → ℝ) :
    let F'_v := fun a ↦ localCost a + ∑ c, msg_up c a
    let pulled := pullOutsidePrefix φ ψ depth (le_refl depth)
    univInf (chainGlobalCost (Function.update φ (Fin.last depth) F'_v) ψ) =
        univInf (fun a ↦ F'_v a + pulled.1 a) ∧ pulled.2 ≤ depth := by
  dsimp only
  have hp := pullOutsidePrefix_correct_and_refresh_count φ ψ depth (le_refl depth)
  constructor
  · rw [chainGlobalCost_reroot_eq _ _ (Fin.last depth), Function.update_self,
      chainOutDual_update_self_eq, hp.1]
    congr 1
    ext a
    simp [chainOutDual, chainPrefixExcl, chainSuffixExcl, chainSuffixExclAux]
  · exact le_of_eq hp.2

/-- Width-one, three-state chain constraints representing a noncommutative permutation product. -/
inductive PermutationChainRun : List (Equiv.Perm (Fin 3)) → Fin 3 → Fin 3 → Prop where
  | nil (a : Fin 3) : PermutationChainRun [] a a
  | step (f : Equiv.Perm (Fin 3)) (rest : List (Equiv.Perm (Fin 3))) (a b : Fin 3)
      (tail : PermutationChainRun rest (f a) b) : PermutationChainRun (f :: rest) a b

theorem permutationChainRun_iff_composition (fs : List (Equiv.Perm (Fin 3))) (a b : Fin 3) :
    PermutationChainRun fs a b ↔ fs.foldl (fun x f ↦ f x) a = b := by
  constructor
  · intro h
    induction h with
    | nil => rfl
    | step f rest a b h ih => exact ih
  · induction fs generalizing a with
    | nil =>
      intro he
      simp only [List.foldl_nil] at he
      subst b
      exact .nil a
    | cons f rest ih =>
      intro he
      exact .step f rest a b (ih (f a) he)

theorem s3_chain_noncommutative_positive_witness :
    let f : Equiv.Perm (Fin 3) := Equiv.swap 0 1
    let g : Equiv.Perm (Fin 3) := Equiv.swap 1 2
    PermutationChainRun [f, g] 0 2 ∧ PermutationChainRun [g, f] 0 1 ∧
      ([f, g].foldl (fun x p ↦ p x) 0 ≠ [g, f].foldl (fun x p ↦ p x) 0) := by
  dsimp only
  rw [permutationChainRun_iff_composition, permutationChainRun_iff_composition]
  decide

def SlotProbeTree.toCrossTopic {U N : ℕ} (q : Fin U) :
    SlotProbeTree N → CrossTopicProbeTree (Fin U) N
  | .halt _ => .halt
  | .probe a l h => .probe q a (l.toCrossTopic q) (h.toCrossTopic q)

theorem SlotProbeTree.toCrossTopic_depth {U N : ℕ} (q : Fin U) (T : SlotProbeTree N) :
    (T.toCrossTopic q).depth = T.probeDepth := by
  induction T with
  | halt => rfl
  | probe a l h il ih => simp only [toCrossTopic, CrossTopicProbeTree.depth, probeDepth, il, ih]

theorem SlotProbeTree.toCrossTopic_hits {U N : ℕ} (q : Fin U) (T : SlotProbeTree N)
    (x : Fin U → Fin N) (hh : x q ∈ T.probedSlots (x q)) :
    (T.toCrossTopic q).hits q x := by
  induction T with
  | halt => simp [probedSlots] at hh
  | probe a l h il ih =>
    change (q = q ∧ x q = a) ∨
      (if x q = a then (h.toCrossTopic q).hits q x else (l.toCrossTopic q).hits q x)
    by_cases he : a = x q
    · exact Or.inl ⟨rfl, he.symm⟩
    · have hh' : x q ∈ l.probedSlots (x q) := by
        simpa only [probedSlots, he, ↓reduceIte, Finset.mem_insert, Ne.symm he, false_or] using hh
      exact Or.inr (by simpa only [Ne.symm he, ↓reduceIte] using il hh')

/-- Exact bucket and cyclic-rectangle attainments proved for the local model are also physical
cross-topic controllers: the larger model includes every such probe program without changing
its state count or probe budget. -/
def IFaithWitnessController.toCrossTopic {U N K_mem P_obs : ℕ}
    (ctrl : IFaithWitnessController U N K_mem P_obs) :
    CrossTopicWitnessController U N K_mem (fun _ ↦ P_obs) where
  enc := ctrl.enc
  tree z q := (ctrl.probeTree z q).toCrossTopic q
  depth_le z q := by simpa only [SlotProbeTree.toCrossTopic_depth] using ctrl.hDepth z q
  physicalHit x q := (ctrl.probeTree (ctrl.enc x) q).toCrossTopic_hits q x (ctrl.hIFaith x q)

def uniformHaltProgram : CandidateProgram Unit Unit Unit where
  z₀ := ()
  step _ _ := ((), ())
  isHalting _ := true
  mutableBits := 0
  programResidentBits := 0

def twoInitialStateHaltEnvironment (goal : Bool) : EnvMonitorModel (Fin 2) Unit Unit Unit (Fin 1) where
  E₀ := Finset.univ
  observe _ := ()
  transitions _ _ := ∅
  branchBound := 0
  hBranch _ _ := le_rfl
  stepSafe _ _ _ := true
  terminalGoal _ _ := goal

/-- Explicit positive and negative synthesis instances, both with two hidden initial states and
a nonempty program set. Neither certificate direction relies on empty quantifier domains. -/
theorem uniform_synthesis_nonvacuous_witnesses :
    UniformSynthesisSpec (twoInitialStateHaltEnvironment true) (fun _ ↦ 0) 0 0 0
      ({()} : Finset Unit) (fun _ ↦ uniformHaltProgram) ∧
      ¬ UniformSynthesisSpec (twoInitialStateHaltEnvironment false) (fun _ ↦ 0) 0 0 0
        ({()} : Finset Unit) (fun _ ↦ uniformHaltProgram) := by
  decide

/-! ## Stateful anchor splitting

The policy state is unrestricted: it may contain the entire transcript. Menus are finite sets
at the policy boundary; lists below only record their chronological presentation.
-/

def runStatefulOnlinePolicy {State : Type*}
    (step : State → Finset ℕ → Finset (Finset ℕ) → State × Finset ℕ) :
    State → Finset ℕ → List (List (Finset ℕ)) → State × Finset ℕ × ℕ
  | st, C, [] => (st, C, 0)
  | st, C, M :: rest =>
      let next := step st C M.toFinset
      let tail := runStatefulOnlinePolicy step next.1 next.2 rest
      (tail.1, tail.2.1, (next.2 \ C).card + tail.2.2)

lemma runStatefulOnlinePolicy_append {State : Type*}
    (step : State → Finset ℕ → Finset (Finset ℕ) → State × Finset ℕ)
    (st : State) (C : Finset ℕ) (ms ns : List (List (Finset ℕ))) :
    let r := runStatefulOnlinePolicy step st C ms
    let s := runStatefulOnlinePolicy step r.1 r.2.1 ns
    runStatefulOnlinePolicy step st C (ms ++ ns) = (s.1, s.2.1, r.2.2 + s.2.2) := by
  induction ms generalizing st C with
  | nil => simp [runStatefulOnlinePolicy]
  | cons M ms ih =>
      dsimp only [List.cons_append, runStatefulOnlinePolicy]
      rw [ih]
      simp only [Nat.add_assoc]

/-- Arbitrary auxiliary state does not weaken the adaptive anchor adversary. The induction
tracks the actual state, the common resident pair, and the next unused natural-number ID.
The offline trajectory is a feasible witness on the very same generated menus, so the true
offline minimum is no larger than its load count. -/
theorem counterexample_c72bii_stateful_multiphase_anchor_split
    (State : Type*) (st₀ : State)
    (onlineStep : State → Finset ℕ → Finset (Finset ℕ) → State × Finset ℕ)
    (hValid : ∀ st C M, (∀ Q ∈ M, Q.card = 2) → M.Nonempty →
      (onlineStep st C M).2.card ≤ 2 ∧ ∃ Q ∈ M, Q ⊆ (onlineStep st C M).2)
    (P : ℕ) :
    ∃ (menus : List (List (Finset ℕ))) (optCaches : List (Finset ℕ))
      (st : State) (a b : ℕ),
      menus.length = 1 + 2 * P ∧ optCaches.length = menus.length ∧
      (∀ M ∈ menus, 1 ≤ M.length ∧ M.length ≤ 2 ∧ ∀ Q ∈ M, Q.card = 2) ∧
      (∀ C ∈ optCaches, C.card ≤ 2) ∧ menusServedBy menus optCaches ∧
      a ≠ b ∧ ({a, b} : Finset ℕ) ⊆ Finset.range (2 + 2 * P) ∧
      runStatefulOnlinePolicy onlineStep st₀ ∅ menus = (st, {a, b}, 2 + 3 * P) ∧
      lastCacheOr ∅ optCaches = {a, b} ∧ offlineTrajectoryLoads ∅ optCaches = 2 + P := by
  have validList : ∀ st C (M : List (Finset ℕ)), (∀ Q ∈ M, Q.card = 2) → M ≠ [] →
      (onlineStep st C M.toFinset).2.card ≤ 2 ∧
        ∃ Q ∈ M, Q ⊆ (onlineStep st C M.toFinset).2 := by
    intro st C M hc hn
    obtain ⟨cap, Q, hm, hq⟩ := hValid st C M.toFinset
      (by simpa only [List.mem_toFinset] using hc)
      (by
        cases M with
        | nil => exact False.elim (hn rfl)
        | cons Q rest => exact ⟨Q, by simp⟩)
    exact ⟨cap, Q, List.mem_toFinset.mp hm, hq⟩
  induction P with
  | zero =>
      let M : List (Finset ℕ) := [{0, 1}]
      have hc : ({0, 1} : Finset ℕ).card = 2 := by decide
      have hm : ∀ Q ∈ M, Q.card = 2 := by simpa only [M, List.mem_singleton, forall_eq] using hc
      obtain ⟨cap, Q, hq, sub⟩ := validList st₀ ∅ M hm (by simp [M])
      have hq' : Q = {0, 1} := List.mem_singleton.mp hq
      rw [hq'] at sub
      have he : (onlineStep st₀ ∅ M.toFinset).2 = {0, 1} :=
        (Finset.eq_of_subset_of_card_le sub (by omega)).symm
      refine ⟨[M], [{0, 1}], (onlineStep st₀ ∅ M.toFinset).1, 0, 1,
        rfl, rfl, ?_, ?_, ?_, by decide, ?_, ?_, rfl, ?_⟩
      · intro N hn
        obtain rfl := List.mem_singleton.mp hn
        exact ⟨by simp [M], by simp [M], hm⟩
      · intro C hC
        obtain rfl := List.mem_singleton.mp hC
        exact le_of_eq hc
      · exact ⟨⟨{0, 1}, by simp [M], Finset.Subset.refl _⟩, trivial⟩
      · intro x hx
        simp only [Finset.mem_insert, Finset.mem_singleton, Finset.mem_range] at hx ⊢
        omega
      · simp [runStatefulOnlinePolicy, he, hc]
      · simp [offlineTrajectoryLoads, hc]
  | succ p ih =>
      obtain ⟨ms, cs, st, a, b, hml, hcl, hms, hcs, hserve, hab, hrange,
        hrun, hlast, hloads⟩ := ih
      let e₁ := 2 + 2 * p
      let e₂ := 2 + 2 * p + 1
      have ha : a < 2 + 2 * p := Finset.mem_range.mp (hrange (by simp))
      have hb : b < 2 + 2 * p := Finset.mem_range.mp (hrange (by simp))
      have he₁₂ : e₁ ≠ e₂ := by dsimp [e₁, e₂]; omega
      have he₁a : e₁ ≠ a := by dsimp [e₁]; omega
      have he₁b : e₁ ≠ b := by dsimp [e₁]; omega
      have he₂a : e₂ ≠ a := by dsimp [e₂]; omega
      have he₂b : e₂ ≠ b := by dsimp [e₂]; omega
      let C₀ : Finset ℕ := {a, b}
      let M₁ : List (Finset ℕ) := [{a, e₁}, {b, e₂}]
      let first := onlineStep st C₀ M₁.toFinset
      have hm₁ : ∀ Q ∈ M₁, Q.card = 2 := by
        intro Q hq
        simp only [M₁, List.mem_cons, List.not_mem_nil, or_false] at hq
        rcases hq with rfl | rfl
        · exact card_pair_of_ne he₁a.symm
        · exact card_pair_of_ne he₂b.symm
      have hfirstNe : first.2 ≠ C₀ := by
        obtain ⟨_, Q, hq, sub⟩ := validList st C₀ M₁ hm₁ (by simp [M₁])
        intro he
        change Q ⊆ first.2 at sub
        rw [he] at sub
        simp only [M₁, List.mem_cons, List.not_mem_nil, or_false] at hq
        rcases hq with rfl | rfl
        · have := sub (show e₁ ∈ ({a, e₁} : Finset ℕ) by simp)
          simp [C₀, he₁a, he₁b] at this
        · have := sub (show e₂ ∈ ({b, e₂} : Finset ℕ) by simp)
          simp [C₀, he₂a, he₂b] at this
      let proxy : Finset ℕ → List (Finset ℕ) → Finset ℕ := fun C M ↦
        (onlineStep (if C = C₀ then st else first.1) C M.toFinset).2
      have hpValid : ∀ C M, (∀ Q ∈ M, Q.card = 2) → M ≠ [] →
          (proxy C M).card ≤ 2 ∧ ∃ Q ∈ M, Q ⊆ proxy C M := by
        intro C M
        exact validList _ C M
      have hpFirst : proxy C₀ M₁ = first.2 := by simp [proxy, first]
      have hpSecond : ∀ M, proxy first.2 M = (onlineStep first.1 first.2 M.toFinset).2 := by
        intro M
        simp [proxy, hfirstNe]
      obtain ⟨M₂, O₁, O₂, hl₁, hl₂, hm₂, ho₁, ho₂, hs₁, hs₂, hon, hoff, hsync,
        u, v, huv, hfinal, hsub⟩ := counterexample_c72bii_single_phase_anchor_split
          hab he₁₂ he₁a he₁b he₂a he₂b proxy hpValid
      change (proxy C₀ M₁ \ C₀).card + (proxy (proxy C₀ M₁) M₂ \ proxy C₀ M₁).card = 3 at hon
      change O₂ = proxy (proxy C₀ M₁) M₂ at hsync
      change proxy (proxy C₀ M₁) M₂ = {u, v} at hfinal
      rw [hpFirst, hpSecond] at hon hsync hfinal
      let second := onlineStep first.1 first.2 M₂.toFinset
      refine ⟨ms ++ [M₁, M₂], cs ++ [O₁, O₂], second.1, u, v,
        ?_, ?_, ?_, ?_, ?_, huv, ?_, ?_, ?_, ?_⟩
      · simp only [List.length_append, hml, List.length_cons, List.length_nil]
        omega
      · simp only [List.length_append, hcl, List.length_cons, List.length_nil]
      · intro M hM
        rcases List.mem_append.mp hM with hold | hnew
        · exact hms M hold
        · simp only [List.mem_cons, List.not_mem_nil, or_false] at hnew
          rcases hnew with rfl | rfl
          · exact ⟨by simp [M₁], by simp [M₁], hm₁⟩
          · exact ⟨hl₁, hl₂, hm₂⟩
      · intro C hC
        rcases List.mem_append.mp hC with hold | hnew
        · exact hcs C hold
        · simp only [List.mem_cons, List.not_mem_nil, or_false] at hnew
          rcases hnew with rfl | rfl
          · exact ho₁
          · exact ho₂
      · exact menusServedBy_append hserve ⟨hs₁, hs₂, trivial⟩
      · intro x hx
        have hx' := hsub hx
        simp only [Finset.mem_insert, Finset.mem_singleton, Finset.mem_range] at hx' ⊢
        rcases hx' with rfl | rfl | rfl | rfl <;> (try dsimp only [e₁, e₂]) <;> omega
      · rw [runStatefulOnlinePolicy_append, hrun]
        dsimp only [runStatefulOnlinePolicy]
        change (second.1, second.2, 2 + 3 * p +
          ((first.2 \ C₀).card + ((second.2 \ first.2).card + 0))) =
            (second.1, {u, v}, 2 + 3 * (p + 1))
        refine Prod.ext rfl (Prod.ext hfinal ?_)
        change (first.2 \ C₀).card + (second.2 \ first.2).card = 3 at hon
        change 2 + 3 * p + ((first.2 \ C₀).card + ((second.2 \ first.2).card + 0)) =
          2 + 3 * (p + 1)
        omega
      · rw [lastCacheOr_append, hlast]
        simp [lastCacheOr, hsync, hfinal]
      · rw [offlineTrajectoryLoads_append, hloads, hlast]
        simp only [offlineTrajectoryLoads, add_zero]
        omega

/-- The competitive inequality holds for the explicit feasible offline witness and hence for
any offline optimum bounded by that witness. Both runs start with the empty cache. -/
theorem counterexample_c72bii_stateful_competitive_lower_bound
    (State : Type*) (st₀ : State)
    (onlineStep : State → Finset ℕ → Finset (Finset ℕ) → State × Finset ℕ)
    (hValid : ∀ st C M, (∀ Q ∈ M, Q.card = 2) → M.Nonempty →
      (onlineStep st C M).2.card ≤ 2 ∧ ∃ Q ∈ M, Q ⊆ (onlineStep st C M).2)
    (P : ℕ) :
    ∃ menus optCaches,
      menusServedBy menus optCaches ∧ (∀ C ∈ optCaches, C.card ≤ 2) ∧
      3 * P + 2 ≤ (runStatefulOnlinePolicy onlineStep st₀ ∅ menus).2.2 ∧
      offlineTrajectoryLoads ∅ optCaches ≤ P + 2 ∧
      ∀ optLoads ≤ offlineTrajectoryLoads ∅ optCaches,
        3 * optLoads - 4 ≤ (runStatefulOnlinePolicy onlineStep st₀ ∅ menus).2.2 := by
  obtain ⟨ms, cs, st, a, b, _, _, _, hcap, hs, _, _, hr, _, ho⟩ :=
    counterexample_c72bii_stateful_multiphase_anchor_split State st₀ onlineStep hValid P
  refine ⟨ms, cs, hs, hcap, ?_, ?_, ?_⟩
  · rw [hr]
    dsimp only
    omega
  · omega
  · intro optLoads hopt
    rw [hr]
    dsimp only
    omega

/-! ## Branching bags with lazy outside versions

A branch has two separately stored child subtrees. Edge potentials are arbitrary tables on the
two incident bag-assignment domains; no sibling subtree is replaced by a constant in the model.
The shape can have arbitrary finite height and unequal child shapes.
-/

inductive BranchingBagTree where
  | leaf
  | branch (left right : BranchingBagTree)

inductive BranchingBagAddress : BranchingBagTree → Type where
  | root {T : BranchingBagTree} : BranchingBagAddress T
  | left {L R : BranchingBagTree} (v : BranchingBagAddress L) :
      BranchingBagAddress (.branch L R)
  | right {L R : BranchingBagTree} (v : BranchingBagAddress R) :
      BranchingBagAddress (.branch L R)

def BranchingBagAddress.depth {T : BranchingBagTree} : BranchingBagAddress T → ℕ
  | .root => 0
  | .left v => v.depth + 1
  | .right v => v.depth + 1

def BranchingBagAddress.ancestor {T : BranchingBagTree} :
    BranchingBagAddress T → BranchingBagAddress T → Bool
  | .root, _ => true
  | .left u, .left v => u.ancestor v
  | .right u, .right v => u.ancestor v
  | _, _ => false

structure VersionStampedBag (State : Type*) where
  localCost : State → ℝ
  edge : State → State → ℝ
  inTab : State → ℝ
  msgUp : State → ℝ
  updSub : ℕ
  outTab : State → ℝ
  outStamp : Option ℕ

inductive VersionStampedBranchingTree (State : Type*) : BranchingBagTree → Type _ where
  | leaf (bag : VersionStampedBag State) : VersionStampedBranchingTree State .leaf
  | branch {L R : BranchingBagTree} (bag : VersionStampedBag State)
      (left : VersionStampedBranchingTree State L)
      (right : VersionStampedBranchingTree State R) :
      VersionStampedBranchingTree State (.branch L R)

namespace VersionStampedBranchingTree

variable {State : Type*} [Fintype State] [Nonempty State]

def rootBag {T : BranchingBagTree} : VersionStampedBranchingTree State T → VersionStampedBag State
  | .leaf b => b
  | .branch b _ _ => b

def bagAt {T : BranchingBagTree} (tree : VersionStampedBranchingTree State T) :
    BranchingBagAddress T → VersionStampedBag State
  | .root => tree.rootBag
  | .left v => match tree with | .branch _ l _ => l.bagAt v
  | .right v => match tree with | .branch _ _ r => r.bagAt v

noncomputable def trueInTab {T : BranchingBagTree} :
    VersionStampedBranchingTree State T → State → ℝ
  | .leaf b => b.localCost
  | .branch b l r => fun a ↦ b.localCost a +
      univInf (fun z ↦ l.trueInTab z + l.rootBag.edge a z) +
      univInf (fun z ↦ r.trueInTab z + r.rootBag.edge a z)

noncomputable def trueMsgUp {T : BranchingBagTree}
    (tree : VersionStampedBranchingTree State T) (a : State) : ℝ :=
  univInf (fun z ↦ tree.trueInTab z + tree.rootBag.edge a z)

noncomputable def childOutside (O localTable sibling : State → ℝ)
    (edge : State → State → ℝ) (a : State) : ℝ :=
  univInf (fun z ↦ O z + localTable z + sibling z + edge z a)

noncomputable def trueOutTab {T : BranchingBagTree}
    (tree : VersionStampedBranchingTree State T) (O : State → ℝ) :
    BranchingBagAddress T → State → ℝ
  | .root => O
  | .left v => match tree with
      | .branch b l r => l.trueOutTab (childOutside O b.localCost r.trueMsgUp l.rootBag.edge) v
  | .right v => match tree with
      | .branch b l r => r.trueOutTab (childOutside O b.localCost l.trueMsgUp r.rootBag.edge) v

noncomputable def trueGlobalTreeOpt {T : BranchingBagTree}
    (tree : VersionStampedBranchingTree State T) (O : State → ℝ) : ℝ :=
  univInf (fun a ↦ tree.trueInTab a + O a)

def RootValid {T : BranchingBagTree} (g : ℕ) (O : State → ℝ)
    (tree : VersionStampedBranchingTree State T) : Prop :=
  tree.rootBag.updSub ≤ g ∧
  (∀ k, tree.rootBag.outStamp = some k → k ≤ g - tree.rootBag.updSub) ∧
  (tree.rootBag.outStamp = some (g - tree.rootBag.updSub) → tree.rootBag.outTab = O) ∧
  tree.rootBag.inTab = tree.trueInTab ∧ tree.rootBag.msgUp = tree.trueMsgUp

def Valid {T : BranchingBagTree} (g : ℕ) (O : State → ℝ) :
    VersionStampedBranchingTree State T → Prop
  | .leaf b => RootValid g O (.leaf b)
  | .branch b l r => RootValid g O (.branch b l r) ∧
      l.Valid g (childOutside O b.localCost r.trueMsgUp l.rootBag.edge) ∧
      r.Valid g (childOutside O b.localCost l.trueMsgUp r.rootBag.edge)

theorem Valid.root {T : BranchingBagTree} {g : ℕ} {O : State → ℝ}
    {tree : VersionStampedBranchingTree State T} (h : tree.Valid g O) : tree.RootValid g O := by
  cases tree with
  | leaf => exact h
  | branch => exact h.1

/-- A valid stamp is never from the future. This second invariant is essential: after an outside
commit, an old stale stamp cannot accidentally equal the newly incremented outside counter. -/
theorem version_invariant {T : BranchingBagTree} {g : ℕ} {O : State → ℝ}
    {tree : VersionStampedBranchingTree State T} (h : tree.Valid g O)
    (v : BranchingBagAddress T)
    (hs : (tree.bagAt v).outStamp = some (g - (tree.bagAt v).updSub)) :
    (tree.bagAt v).outTab = tree.trueOutTab O v := by
  induction tree generalizing O with
  | leaf b => cases v; exact h.2.2.1 hs
  | branch b l r il ir =>
      cases v with
      | root => exact h.1.2.2.1 hs
      | left v => exact il h.2.1 v hs
      | right v => exact ir h.2.2 v hs

theorem RootValid.outside_commit {T : BranchingBagTree} {g : ℕ} {O : State → ℝ}
    {tree : VersionStampedBranchingTree State T} (hr : tree.RootValid g O) (O' : State → ℝ) :
    tree.RootValid (g + 1) O' := by
  have hsub := hr.1
  refine ⟨by omega, ?_, ?_, hr.2.2.2⟩
  · intro k hk
    have := hr.2.1 k hk
    omega
  · intro hs
    have := hr.2.1 _ hs
    omega

/-- Every stamp in an untouched subtree becomes strictly stale when a commit happens outside it.
Its new outside potential may be arbitrary; no outside table is recomputed in this transition. -/
theorem Valid.outside_commit {T : BranchingBagTree} {g : ℕ} {O : State → ℝ}
    {tree : VersionStampedBranchingTree State T} (h : tree.Valid g O) (O' : State → ℝ) :
    tree.Valid (g + 1) O' := by
  induction tree generalizing O O' with
  | leaf => exact RootValid.outside_commit h O'
  | branch b l r il ir =>
      exact ⟨h.1.outside_commit O', il h.2.1 _, ir h.2.2 _⟩

def withRoot {T : BranchingBagTree} (tree : VersionStampedBranchingTree State T)
    (b : VersionStampedBag State) : VersionStampedBranchingTree State T :=
  match tree with
  | .leaf _ => .leaf b
  | .branch _ l r => .branch b l r

omit [Fintype State] [Nonempty State] in
@[simp] theorem withRoot_root {T : BranchingBagTree} (tree : VersionStampedBranchingTree State T)
    (b : VersionStampedBag State) : (tree.withRoot b).rootBag = b := by
  cases tree <;> rfl

noncomputable def cachedInside {T : BranchingBagTree} :
    VersionStampedBranchingTree State T → State → ℝ
  | .leaf b => b.localCost
  | .branch b l r => fun a ↦ b.localCost a + l.rootBag.msgUp a + r.rootBag.msgUp a

/-- Only the current bag's two upward caches are rebuilt, using separately stored child messages. -/
noncomputable def recomputeRoot {T : BranchingBagTree}
    (tree : VersionStampedBranchingTree State T) : VersionStampedBranchingTree State T :=
  tree.withRoot { tree.rootBag with
    inTab := tree.cachedInside
    msgUp := fun a ↦ univInf (fun z ↦ tree.cachedInside z + tree.rootBag.edge a z) }

noncomputable def commitUpdate {T : BranchingBagTree}
    (tree : VersionStampedBranchingTree State T) (v : BranchingBagAddress T)
    (newLocal : State → ℝ) : VersionStampedBranchingTree State T :=
  match tree, v with
  | .leaf b, .root => recomputeRoot (.leaf { b with localCost := newLocal, updSub := b.updSub + 1 })
  | .branch b l r, .root => recomputeRoot
      (.branch { b with localCost := newLocal, updSub := b.updSub + 1 } l r)
  | .branch b l r, .left u => recomputeRoot
      (.branch { b with updSub := b.updSub + 1 } (l.commitUpdate u newLocal) r)
  | .branch b l r, .right u => recomputeRoot
      (.branch { b with updSub := b.updSub + 1 } l (r.commitUpdate u newLocal))

def StampValid (g : ℕ) (O : State → ℝ) (b : VersionStampedBag State) : Prop :=
  b.updSub ≤ g ∧ (∀ k, b.outStamp = some k → k ≤ g - b.updSub) ∧
    (b.outStamp = some (g - b.updSub) → b.outTab = O)

theorem RootValid.stamps {T : BranchingBagTree} {g : ℕ} {O : State → ℝ}
    {tree : VersionStampedBranchingTree State T} (h : tree.RootValid g O) :
    StampValid g O tree.rootBag := ⟨h.1, h.2.1, h.2.2.1⟩

omit [Fintype State] [Nonempty State] in
theorem StampValid.inside_commit {g : ℕ} {O : State → ℝ} {b : VersionStampedBag State}
    (h : StampValid g O b) :
    StampValid (g + 1) O { b with updSub := b.updSub + 1 } := by
  have hsub := h.1
  have he : g + 1 - (b.updSub + 1) = g - b.updSub := by omega
  exact ⟨by dsimp; omega, by simpa only [he] using h.2.1, by simpa only [he] using h.2.2⟩

def ChildrenValid {T : BranchingBagTree} (g : ℕ) (O : State → ℝ) :
    VersionStampedBranchingTree State T → Prop
  | .leaf _ => True
  | .branch b l r =>
      l.Valid g (childOutside O b.localCost r.trueMsgUp l.rootBag.edge) ∧
      r.Valid g (childOutside O b.localCost l.trueMsgUp r.rootBag.edge)

theorem Valid.children {T : BranchingBagTree} {g : ℕ} {O : State → ℝ}
    {tree : VersionStampedBranchingTree State T} (h : tree.Valid g O) :
    tree.ChildrenValid g O := by
  cases tree with
  | leaf => trivial
  | branch => exact h.2

@[simp] theorem recomputeRoot_trueInTab {T : BranchingBagTree}
    (tree : VersionStampedBranchingTree State T) : tree.recomputeRoot.trueInTab = tree.trueInTab := by
  cases tree <;> rfl

@[simp] theorem recomputeRoot_trueMsgUp {T : BranchingBagTree}
    (tree : VersionStampedBranchingTree State T) : tree.recomputeRoot.trueMsgUp = tree.trueMsgUp := by
  cases tree <;> rfl

@[simp] theorem recomputeRoot_edge {T : BranchingBagTree}
    (tree : VersionStampedBranchingTree State T) : tree.recomputeRoot.rootBag.edge = tree.rootBag.edge := by
  cases tree <;> rfl

theorem recomputeRoot_valid {T : BranchingBagTree} {g : ℕ} {O : State → ℝ}
    (tree : VersionStampedBranchingTree State T)
    (hs : StampValid g O tree.rootBag) (hc : tree.ChildrenValid g O) :
    tree.recomputeRoot.Valid g O := by
  have hin : tree.cachedInside = tree.trueInTab := by
    cases tree with
    | leaf => rfl
    | branch b l r =>
        dsimp only [cachedInside, trueInTab]
        rw [hc.1.root.2.2.2.2, hc.2.root.2.2.2.2]
        rfl
  have hr : tree.recomputeRoot.RootValid g O := by
    refine ⟨?_, ?_, ?_, ?_, ?_⟩
    · cases tree <;> exact hs.1
    · cases tree <;> exact hs.2.1
    · cases tree <;> exact hs.2.2
    · cases tree <;> exact hin
    · rw [recomputeRoot_trueMsgUp]
      unfold recomputeRoot
      rw [withRoot_root]
      exact congrArg (fun f : State → ℝ ↦ fun a ↦ univInf (fun z ↦ f z + tree.rootBag.edge a z)) hin
  cases tree with
  | leaf => exact hr
  | branch => exact ⟨hr, hc⟩

@[simp] theorem commitUpdate_root_edge {T : BranchingBagTree}
    (tree : VersionStampedBranchingTree State T) (v : BranchingBagAddress T)
    (newLocal : State → ℝ) : (tree.commitUpdate v newLocal).rootBag.edge = tree.rootBag.edge := by
  cases tree <;> cases v <;> rfl

/-- A single commit changes one local table, increments exactly the root-to-target subtree
counters, and rebuilds upward caches. All outside tables and their stamps are retained. -/
theorem commitUpdate_valid {T : BranchingBagTree} {g : ℕ} {O : State → ℝ}
    (tree : VersionStampedBranchingTree State T) (h : tree.Valid g O)
    (v : BranchingBagAddress T) (newLocal : State → ℝ) :
    (tree.commitUpdate v newLocal).Valid (g + 1) O := by
  induction tree generalizing g O newLocal with
  | leaf b =>
      cases v
      exact recomputeRoot_valid _ h.root.stamps.inside_commit trivial
  | branch b l r il ir =>
      cases v with
      | root =>
          apply recomputeRoot_valid _ h.root.stamps.inside_commit
          exact ⟨h.2.1.outside_commit _, h.2.2.outside_commit _⟩
      | left v =>
          apply recomputeRoot_valid _ h.root.stamps.inside_commit
          constructor
          · simpa only [ChildrenValid, commitUpdate_root_edge] using il h.2.1 v newLocal
          · exact h.2.2.outside_commit _
      | right v =>
          apply recomputeRoot_valid _ h.root.stamps.inside_commit
          constructor
          · exact h.2.1.outside_commit _
          · simpa only [ChildrenValid, commitUpdate_root_edge] using ir h.2.2 v newLocal

/-- Operational locality of `q_t = 1`: even stale off-path outside caches are left untouched. -/
theorem commitUpdate_locality {T : BranchingBagTree}
    (tree : VersionStampedBranchingTree State T) (v u : BranchingBagAddress T)
    (newLocal : State → ℝ) :
    ((tree.commitUpdate v newLocal).bagAt u).outTab = (tree.bagAt u).outTab ∧
    ((tree.commitUpdate v newLocal).bagAt u).outStamp = (tree.bagAt u).outStamp ∧
    ((tree.commitUpdate v newLocal).bagAt u).updSub =
      (tree.bagAt u).updSub + (if u.ancestor v then 1 else 0) := by
  induction tree with
  | leaf b => cases u; cases v; exact ⟨rfl, rfl, rfl⟩
  | branch b l r il ir =>
      cases v <;> cases u <;>
        simp only [commitUpdate, recomputeRoot, withRoot, bagAt, rootBag,
          BranchingBagAddress.ancestor, ↓reduceIte] <;>
        first | trivial | exact il _ _ | exact ir _ _

theorem commitUpdate_single_local_table {T : BranchingBagTree}
    (tree : VersionStampedBranchingTree State T) (v u : BranchingBagAddress T)
    (F : State → ℝ) :
    ((tree.commitUpdate v F).bagAt u).localCost =
      if u.ancestor v && v.ancestor u then F else (tree.bagAt u).localCost := by
  induction tree with
  | leaf => cases v; cases u; rfl
  | branch b l r il ir =>
      cases v <;> cases u <;>
        simp only [commitUpdate, recomputeRoot, withRoot, bagAt, rootBag,
          BranchingBagAddress.ancestor, Bool.and_true,
          Bool.and_false, ↓reduceIte] <;>
        first | trivial | exact il _ _ | exact ir _ _

theorem commitUpdate_upward_caches_off_path {T : BranchingBagTree}
    (tree : VersionStampedBranchingTree State T) (v u : BranchingBagAddress T)
    (F : State → ℝ) (hoff : u.ancestor v = false) :
    ((tree.commitUpdate v F).bagAt u).inTab = (tree.bagAt u).inTab ∧
      ((tree.commitUpdate v F).bagAt u).msgUp = (tree.bagAt u).msgUp := by
  induction tree with
  | leaf => cases v; cases u; cases hoff
  | branch b l r il ir =>
      cases v <;> cases u <;>
        simp only [BranchingBagAddress.ancestor] at hoff <;>
        first | contradiction | exact ⟨rfl, rfl⟩ | exact il _ _ hoff | exact ir _ _ hoff

noncomputable def initializeTree {T : BranchingBagTree}
    (tree : VersionStampedBranchingTree State T) (O : State → ℝ) :
    VersionStampedBranchingTree State T :=
  match tree with
  | .leaf b => recomputeRoot (.leaf { b with updSub := 0, outTab := O, outStamp := some 0 })
  | .branch b l r => recomputeRoot
      (.branch { b with updSub := 0, outTab := O, outStamp := some 0 }
        (l.initializeTree (childOutside O b.localCost r.trueMsgUp l.rootBag.edge))
        (r.initializeTree (childOutside O b.localCost l.trueMsgUp r.rootBag.edge)))

@[simp] theorem initialize_edge {T : BranchingBagTree}
    (tree : VersionStampedBranchingTree State T) (O : State → ℝ) :
    (tree.initializeTree O).rootBag.edge = tree.rootBag.edge := by
  cases tree <;> rfl

@[simp] theorem initialize_trueInTab {T : BranchingBagTree}
    (tree : VersionStampedBranchingTree State T) (O : State → ℝ) :
    (tree.initializeTree O).trueInTab = tree.trueInTab := by
  induction tree generalizing O with
  | leaf => rfl
  | branch b l r il ir =>
      simp only [initializeTree, recomputeRoot_trueInTab, trueInTab, il, ir, initialize_edge]

@[simp] theorem initialize_trueMsgUp {T : BranchingBagTree}
    (tree : VersionStampedBranchingTree State T) (O : State → ℝ) :
    (tree.initializeTree O).trueMsgUp = tree.trueMsgUp := by
  funext a
  simp only [trueMsgUp, initialize_trueInTab, initialize_edge]

theorem initialize_valid {T : BranchingBagTree}
    (tree : VersionStampedBranchingTree State T) (O : State → ℝ) :
    (tree.initializeTree O).Valid 0 O := by
  induction tree generalizing O with
  | leaf b =>
      apply recomputeRoot_valid (.leaf { b with updSub := 0, outTab := O, outStamp := some 0 })
      · refine ⟨le_refl 0, ?_, fun _ ↦ rfl⟩
        intro k hk
        change some 0 = some k at hk
        cases hk
        exact le_refl 0
      · trivial
  | branch b l r il ir =>
      apply recomputeRoot_valid (.branch { b with updSub := 0, outTab := O, outStamp := some 0 }
        (l.initializeTree (childOutside O b.localCost r.trueMsgUp l.rootBag.edge))
        (r.initializeTree (childOutside O b.localCost l.trueMsgUp r.rootBag.edge)))
      · refine ⟨le_refl 0, ?_, fun _ ↦ rfl⟩
        intro k hk
        change some 0 = some k at hk
        cases hk
        exact le_refl 0
      · simpa only [ChildrenValid, initialize_trueMsgUp, initialize_edge] using
          And.intro (il _) (ir _)

noncomputable def commitSequence {T : BranchingBagTree}
    (tree : VersionStampedBranchingTree State T) :
    List (BranchingBagAddress T × (State → ℝ)) → VersionStampedBranchingTree State T
  | [] => tree
  | (v, F) :: rest => (tree.commitUpdate v F).commitSequence rest

theorem commitSequence_valid {T : BranchingBagTree} {g : ℕ} {O : State → ℝ}
    (tree : VersionStampedBranchingTree State T) (h : tree.Valid g O)
    (updates : List (BranchingBagAddress T × (State → ℝ))) :
    (tree.commitSequence updates).Valid (g + updates.length) O := by
  induction updates generalizing tree g with
  | nil => exact h
  | cons update rest ih =>
      simpa only [commitSequence, List.length_cons, Nat.add_assoc, Nat.add_comm 1] using
        ih (tree.commitUpdate update.1 update.2) (tree.commitUpdate_valid h update.1 update.2)

/-- The fundamental stamp invariant after an arbitrary finite sequence of single-bag commits. -/
theorem version_invariant_after_commits {T : BranchingBagTree}
    (tree : VersionStampedBranchingTree State T)
    (updates : List (BranchingBagAddress T × (State → ℝ))) (u : BranchingBagAddress T)
    (hs : (((tree.initializeTree (fun _ ↦ 0)).commitSequence updates).bagAt u).outStamp =
      some (updates.length - (((tree.initializeTree (fun _ ↦ 0)).commitSequence updates).bagAt u).updSub)) :
    (((tree.initializeTree (fun _ ↦ 0)).commitSequence updates).bagAt u).outTab =
      ((tree.initializeTree (fun _ ↦ 0)).commitSequence updates).trueOutTab (fun _ ↦ 0) u := by
  have hv := commitSequence_valid _ (initialize_valid tree (fun _ ↦ 0)) updates
  simp only [Nat.zero_add] at hv
  exact version_invariant hv u hs

lemma univInf_exchange (A B : State → ℝ) (E : State → State → ℝ) :
    univInf (fun a ↦ A a + univInf (fun b ↦ B b + E a b)) =
      univInf (fun b ↦ B b + univInf (fun a ↦ A a + E a b)) := by
  apply le_antisymm
  · apply le_univInf
    intro b
    obtain ⟨a, ha⟩ := exists_eq_univInf (fun a ↦ A a + E a b)
    have h₁ := univInf_le (fun a ↦ A a + univInf (fun b ↦ B b + E a b)) a
    have h₂ := univInf_le (fun b ↦ B b + E a b) b
    linarith
  · apply le_univInf
    intro a
    obtain ⟨b, hb⟩ := exists_eq_univInf (fun b ↦ B b + E a b)
    have h₁ := univInf_le (fun b ↦ B b + univInf (fun a ↦ A a + E a b)) b
    have h₂ := univInf_le (fun a ↦ A a + E a b) a
    linarith

theorem trueGlobalTreeOpt_left {L R : BranchingBagTree} (b : VersionStampedBag State)
    (l : VersionStampedBranchingTree State L) (r : VersionStampedBranchingTree State R)
    (O : State → ℝ) :
    (VersionStampedBranchingTree.branch b l r).trueGlobalTreeOpt O =
      l.trueGlobalTreeOpt (childOutside O b.localCost r.trueMsgUp l.rootBag.edge) := by
  calc
    _ = univInf (fun a ↦ (O a + b.localCost a + r.trueMsgUp a) +
        univInf (fun z ↦ l.trueInTab z + l.rootBag.edge a z)) := by
          unfold trueGlobalTreeOpt
          apply congrArg univInf
          funext a
          dsimp only [trueInTab, trueMsgUp]
          ring
    _ = _ := univInf_exchange _ _ _

theorem trueGlobalTreeOpt_right {L R : BranchingBagTree} (b : VersionStampedBag State)
    (l : VersionStampedBranchingTree State L) (r : VersionStampedBranchingTree State R)
    (O : State → ℝ) :
    (VersionStampedBranchingTree.branch b l r).trueGlobalTreeOpt O =
      r.trueGlobalTreeOpt (childOutside O b.localCost l.trueMsgUp r.rootBag.edge) := by
  calc
    _ = univInf (fun a ↦ (O a + b.localCost a + l.trueMsgUp a) +
        univInf (fun z ↦ r.trueInTab z + r.rootBag.edge a z)) := by
          unfold trueGlobalTreeOpt
          apply congrArg univInf
          funext a
          dsimp only [trueInTab, trueMsgUp]
          ring
    _ = _ := univInf_exchange _ _ _

def replaceLocal {T : BranchingBagTree} (tree : VersionStampedBranchingTree State T)
    (v : BranchingBagAddress T) (F : State → ℝ) : VersionStampedBranchingTree State T :=
  match tree, v with
  | .leaf b, .root => .leaf { b with localCost := F }
  | .branch b l r, .root => .branch { b with localCost := F } l r
  | .branch b l r, .left u => .branch b (l.replaceLocal u F) r
  | .branch b l r, .right u => .branch b l (r.replaceLocal u F)

omit [Fintype State] [Nonempty State] in
@[simp] theorem replaceLocal_edge {T : BranchingBagTree}
    (tree : VersionStampedBranchingTree State T) (v : BranchingBagAddress T) (F : State → ℝ) :
    (tree.replaceLocal v F).rootBag.edge = tree.rootBag.edge := by
  cases tree <;> cases v <;> rfl

noncomputable def candidateInside {T : BranchingBagTree}
    (tree : VersionStampedBranchingTree State T) (v : BranchingBagAddress T)
    (F : State → ℝ) : State → ℝ :=
  match tree, v with
  | .leaf _, .root => F
  | .branch _ l r, .root => fun a ↦ F a + l.trueMsgUp a + r.trueMsgUp a
  | .branch _ l _, .left u => l.candidateInside u F
  | .branch _ _ r, .right u => r.candidateInside u F

/-- Elimination across either edge exchanges two finite minima. Repeated exchanges establish
the actual global optimum for an arbitrary hypothetical local table at any bag. -/
theorem hypothetical_global_opt_reroot {T : BranchingBagTree}
    (tree : VersionStampedBranchingTree State T) (O : State → ℝ)
    (v : BranchingBagAddress T) (F : State → ℝ) :
    (tree.replaceLocal v F).trueGlobalTreeOpt O =
      univInf (fun a ↦ tree.candidateInside v F a + tree.trueOutTab O v a) := by
  induction tree generalizing O with
  | leaf b => cases v; rfl
  | branch b l r il ir =>
      cases v with
      | root => rfl
      | left v =>
          simp only [replaceLocal, trueGlobalTreeOpt_left, replaceLocal_edge]
          exact il _ v
      | right v =>
          simp only [replaceLocal, trueGlobalTreeOpt_right, replaceLocal_edge]
          exact ir _ v

def CoreEq (b c : VersionStampedBag State) : Prop :=
  b.localCost = c.localCost ∧ b.edge = c.edge ∧ b.inTab = c.inTab ∧
    b.msgUp = c.msgUp ∧ b.updSub = c.updSub

def SameCore {T : BranchingBagTree} :
    VersionStampedBranchingTree State T → VersionStampedBranchingTree State T → Prop
  | .leaf b, .leaf c => CoreEq b c
  | .branch b l r, .branch c l' r' => CoreEq b c ∧ l.SameCore l' ∧ r.SameCore r'

omit [Fintype State] [Nonempty State] in
theorem SameCore.root {T : BranchingBagTree} {tree tree' : VersionStampedBranchingTree State T}
    (h : tree.SameCore tree') : CoreEq tree.rootBag tree'.rootBag := by
  cases tree <;> cases tree' <;> first | exact h | exact h.1

omit [Fintype State] [Nonempty State] in
theorem SameCore.refl {T : BranchingBagTree} (tree : VersionStampedBranchingTree State T) :
    tree.SameCore tree := by
  induction tree with
  | leaf => exact ⟨rfl, rfl, rfl, rfl, rfl⟩
  | branch b l r il ir => exact ⟨⟨rfl, rfl, rfl, rfl, rfl⟩, il, ir⟩

theorem SameCore.trueInTab {T : BranchingBagTree} {tree tree' : VersionStampedBranchingTree State T}
    (h : tree.SameCore tree') : tree.trueInTab = tree'.trueInTab := by
  induction tree with
  | leaf b => cases tree'; exact h.1
  | branch b l r il ir =>
      cases tree' with
      | branch c l' r' =>
          dsimp only [VersionStampedBranchingTree.trueInTab]
          rw [h.1.1, il h.2.1, ir h.2.2, h.2.1.root.2.1, h.2.2.root.2.1]

theorem SameCore.trueMsgUp {T : BranchingBagTree} {tree tree' : VersionStampedBranchingTree State T}
    (h : tree.SameCore tree') : tree.trueMsgUp = tree'.trueMsgUp := by
  funext a
  simp only [VersionStampedBranchingTree.trueMsgUp, h.trueInTab, h.root.2.1]

theorem SameCore.trueOutTab {T : BranchingBagTree} {tree tree' : VersionStampedBranchingTree State T}
    (h : tree.SameCore tree') (O : State → ℝ) (v : BranchingBagAddress T) :
    tree.trueOutTab O v = tree'.trueOutTab O v := by
  induction tree generalizing O with
  | leaf => cases tree'; cases v; rfl
  | branch b l r il ir =>
      cases tree' with
      | branch c l' r' =>
          cases v with
          | root => rfl
          | left v =>
              simp only [VersionStampedBranchingTree.trueOutTab, h.1.1,
                h.2.2.trueMsgUp, h.2.1.root.2.1]
              exact il h.2.1 _ v
          | right v =>
              simp only [VersionStampedBranchingTree.trueOutTab, h.1.1,
                h.2.1.trueMsgUp, h.2.2.root.2.1]
              exact ir h.2.2 _ v

def refreshBag (g : ℕ) (O : State → ℝ) (b : VersionStampedBag State) : VersionStampedBag State :=
  if b.outStamp = some (g - b.updSub) then b
  else { b with outTab := O, outStamp := some (g - b.updSub) }

def refreshCount (g : ℕ) (b : VersionStampedBag State) : ℕ :=
  if b.outStamp = some (g - b.updSub) then 0 else 1

omit [Fintype State] [Nonempty State] in
theorem refreshBag_core (g : ℕ) (O : State → ℝ) (b : VersionStampedBag State) :
    CoreEq (refreshBag g O b) b := by
  unfold refreshBag
  split <;> exact ⟨rfl, rfl, rfl, rfl, rfl⟩

omit [Fintype State] [Nonempty State] in
theorem refreshBag_correct {g : ℕ} {O : State → ℝ} {b : VersionStampedBag State}
    (h : StampValid g O b) :
    StampValid g O (refreshBag g O b) ∧ (refreshBag g O b).outTab = O ∧
      (refreshBag g O b).outStamp = some (g - b.updSub) := by
  by_cases hs : b.outStamp = some (g - b.updSub)
  · rw [refreshBag, ite_eq_left hs]
    exact ⟨h, h.2.2 hs, hs⟩
  · rw [refreshBag, ite_eq_right hs]
    exact ⟨⟨h.1, by simp, fun _ ↦ rfl⟩, rfl, rfl⟩

/-- Each recursive step uses the freshly pulled parent's outside table and the other child's
current upward message. A matching stamp skips its table refresh. -/
noncomputable def pullRootToBag {T : BranchingBagTree}
    (tree : VersionStampedBranchingTree State T) (g : ℕ) (O : State → ℝ)
    (v : BranchingBagAddress T) : VersionStampedBranchingTree State T × ℕ :=
  let b := refreshBag g O tree.rootBag
  let count := refreshCount g tree.rootBag
  match tree, v with
  | .leaf _, .root => (.leaf b, count)
  | .branch _ l r, .root => (.branch b l r, count)
  | .branch _ l r, .left u =>
      let pulled := l.pullRootToBag g
        (childOutside b.outTab b.localCost r.rootBag.msgUp l.rootBag.edge) u
      (.branch b pulled.1 r, count + pulled.2)
  | .branch _ l r, .right u =>
      let pulled := r.pullRootToBag g
        (childOutside b.outTab b.localCost l.rootBag.msgUp r.rootBag.edge) u
      (.branch b l pulled.1, count + pulled.2)

theorem pullRootToBag_core {T : BranchingBagTree}
    (tree : VersionStampedBranchingTree State T) (g : ℕ) (O : State → ℝ)
    (v : BranchingBagAddress T) : (tree.pullRootToBag g O v).1.SameCore tree := by
  induction tree generalizing O with
  | leaf b => cases v; exact refreshBag_core g O b
  | branch b l r il ir =>
      cases v with
      | root => exact ⟨refreshBag_core g O b, SameCore.refl l, SameCore.refl r⟩
      | left v => exact ⟨refreshBag_core g O b, il _ v, SameCore.refl r⟩
      | right v => exact ⟨refreshBag_core g O b, SameCore.refl l, ir _ v⟩

theorem refreshRoot_valid {T : BranchingBagTree} {g : ℕ} {O : State → ℝ}
    (tree : VersionStampedBranchingTree State T) (h : tree.Valid g O) :
    (tree.withRoot (refreshBag g O tree.rootBag)).Valid g O := by
  have hc := refreshBag_core g O tree.rootBag
  have hs := refreshBag_correct h.root.stamps
  have core : (tree.withRoot (refreshBag g O tree.rootBag)).SameCore tree := by
    cases tree with
    | leaf => exact hc
    | branch b l r => exact ⟨hc, SameCore.refl l, SameCore.refl r⟩
  have hr : (tree.withRoot (refreshBag g O tree.rootBag)).RootValid g O := by
    refine ⟨?_, ?_, ?_, ?_, ?_⟩
    · cases tree <;> exact hs.1.1
    · cases tree <;> exact hs.1.2.1
    · cases tree <;> exact hs.1.2.2
    · rw [core.trueInTab]
      exact core.root.2.2.1.trans h.root.2.2.2.1
    · rw [core.trueMsgUp]
      exact core.root.2.2.2.1.trans h.root.2.2.2.2
  cases tree with
  | leaf => exact hr
  | branch b l r =>
      refine ⟨hr, ?_, ?_⟩
      · change l.Valid g (childOutside O (refreshBag g O b).localCost r.trueMsgUp l.rootBag.edge)
        rw [(refreshBag_core g O b).1]
        exact h.2.1
      · change r.Valid g (childOutside O (refreshBag g O b).localCost l.trueMsgUp r.rootBag.edge)
        rw [(refreshBag_core g O b).1]
        exact h.2.2

theorem Valid.replace_left {L R : BranchingBagTree} {g : ℕ} {O : State → ℝ}
    {b : VersionStampedBag State} {l l' : VersionStampedBranchingTree State L}
    {r : VersionStampedBranchingTree State R}
    (h : (VersionStampedBranchingTree.branch b l r).Valid g O) (hc : l'.SameCore l)
    (hl : l'.Valid g (childOutside O b.localCost r.trueMsgUp l.rootBag.edge)) :
    (VersionStampedBranchingTree.branch b l' r).Valid g O := by
  refine ⟨?_, ?_, ?_⟩
  · have core : (VersionStampedBranchingTree.branch b l' r).SameCore (.branch b l r) :=
      ⟨⟨rfl, rfl, rfl, rfl, rfl⟩, hc, SameCore.refl r⟩
    simpa only [RootValid, core.trueInTab, core.trueMsgUp, rootBag] using h.1
  · simpa only [hc.root.2.1] using hl
  · simpa only [hc.trueMsgUp] using h.2.2

theorem Valid.replace_right {L R : BranchingBagTree} {g : ℕ} {O : State → ℝ}
    {b : VersionStampedBag State} {l : VersionStampedBranchingTree State L}
    {r r' : VersionStampedBranchingTree State R}
    (h : (VersionStampedBranchingTree.branch b l r).Valid g O) (hc : r'.SameCore r)
    (hr : r'.Valid g (childOutside O b.localCost l.trueMsgUp r.rootBag.edge)) :
    (VersionStampedBranchingTree.branch b l r').Valid g O := by
  refine ⟨?_, ?_, ?_⟩
  · have core : (VersionStampedBranchingTree.branch b l r').SameCore (.branch b l r) :=
      ⟨⟨rfl, rfl, rfl, rfl, rfl⟩, SameCore.refl l, hc⟩
    simpa only [RootValid, core.trueInTab, core.trueMsgUp, rootBag] using h.1
  · simpa only [hc.trueMsgUp] using h.2.1
  · simpa only [hc.root.2.1] using hr

theorem pullRootToBag_correct {T : BranchingBagTree} {g : ℕ} {O : State → ℝ}
    (tree : VersionStampedBranchingTree State T) (h : tree.Valid g O)
    (v : BranchingBagAddress T) :
    (tree.pullRootToBag g O v).1.Valid g O ∧
    (((tree.pullRootToBag g O v).1).bagAt v).outStamp =
      some (g - (((tree.pullRootToBag g O v).1).bagAt v).updSub) ∧
    (tree.pullRootToBag g O v).2 ≤ v.depth + refreshCount g tree.rootBag := by
  induction tree generalizing g O with
  | leaf b =>
      cases v
      refine ⟨refreshRoot_valid _ h, ?_, ?_⟩
      · change (refreshBag g O b).outStamp = some (g - (refreshBag g O b).updSub)
        rw [(refreshBag_core g O b).2.2.2.2]
        exact (refreshBag_correct h.root.stamps).2.2
      · exact Nat.le_add_left _ _
  | branch b l r il ir =>
      have hb := refreshBag_core g O b
      have ho := (refreshBag_correct h.root.stamps).2.1
      have hf := refreshRoot_valid (.branch b l r) h
      change (refreshBag g O b).outTab = O at ho
      change (VersionStampedBranchingTree.branch (refreshBag g O b) l r).Valid g O at hf
      cases v with
      | root =>
          refine ⟨hf, ?_, ?_⟩
          · change (refreshBag g O b).outStamp = some (g - (refreshBag g O b).updSub)
            rw [hb.2.2.2.2]
            exact (refreshBag_correct h.root.stamps).2.2
          · exact Nat.le_add_left _ _
      | left v =>
          have he : childOutside (refreshBag g O b).outTab (refreshBag g O b).localCost
              r.rootBag.msgUp l.rootBag.edge = childOutside O b.localCost r.trueMsgUp l.rootBag.edge := by
            rw [ho, hb.1, h.2.2.root.2.2.2.2]
          have hl := il h.2.1 v
          have core := pullRootToBag_core l g
            (childOutside O b.localCost r.trueMsgUp l.rootBag.edge) v
          change (VersionStampedBranchingTree.branch (refreshBag g O b)
            (l.pullRootToBag g (childOutside (refreshBag g O b).outTab
              (refreshBag g O b).localCost r.rootBag.msgUp l.rootBag.edge) v).1 r).Valid g O ∧
            (((l.pullRootToBag g (childOutside (refreshBag g O b).outTab
              (refreshBag g O b).localCost r.rootBag.msgUp l.rootBag.edge) v).1).bagAt v).outStamp =
              some (g - (((l.pullRootToBag g (childOutside (refreshBag g O b).outTab
                (refreshBag g O b).localCost r.rootBag.msgUp l.rootBag.edge) v).1).bagAt v).updSub) ∧
            refreshCount g b + (l.pullRootToBag g (childOutside (refreshBag g O b).outTab
              (refreshBag g O b).localCost r.rootBag.msgUp l.rootBag.edge) v).2 ≤
                v.depth + 1 + refreshCount g b
          rw [he]
          refine ⟨hf.replace_left core ?_, hl.2.1, ?_⟩
          · simpa only [hb.1] using hl.1
          · have hn : refreshCount g l.rootBag ≤ 1 := by unfold refreshCount; split <;> omega
            have := hl.2.2
            omega
      | right v =>
          have he : childOutside (refreshBag g O b).outTab (refreshBag g O b).localCost
              l.rootBag.msgUp r.rootBag.edge = childOutside O b.localCost l.trueMsgUp r.rootBag.edge := by
            rw [ho, hb.1, h.2.1.root.2.2.2.2]
          have hr := ir h.2.2 v
          have core := pullRootToBag_core r g
            (childOutside O b.localCost l.trueMsgUp r.rootBag.edge) v
          change (VersionStampedBranchingTree.branch (refreshBag g O b) l
            (r.pullRootToBag g (childOutside (refreshBag g O b).outTab
              (refreshBag g O b).localCost l.rootBag.msgUp r.rootBag.edge) v).1).Valid g O ∧
            (((r.pullRootToBag g (childOutside (refreshBag g O b).outTab
              (refreshBag g O b).localCost l.rootBag.msgUp r.rootBag.edge) v).1).bagAt v).outStamp =
              some (g - (((r.pullRootToBag g (childOutside (refreshBag g O b).outTab
                (refreshBag g O b).localCost l.rootBag.msgUp r.rootBag.edge) v).1).bagAt v).updSub) ∧
            refreshCount g b + (r.pullRootToBag g (childOutside (refreshBag g O b).outTab
              (refreshBag g O b).localCost l.rootBag.msgUp r.rootBag.edge) v).2 ≤
                v.depth + 1 + refreshCount g b
          rw [he]
          refine ⟨hf.replace_right core ?_, hr.2.1, ?_⟩
          · simpa only [hb.1] using hr.1
          · have hn : refreshCount g r.rootBag ≤ 1 := by unfold refreshCount; split <;> omega
            have := hr.2.2
            omega

omit [Fintype State] [Nonempty State] in
theorem SameCore.replaceLocal {T : BranchingBagTree} {tree tree' : VersionStampedBranchingTree State T}
    (h : tree.SameCore tree') (v : BranchingBagAddress T) (F : State → ℝ) :
    (tree.replaceLocal v F).SameCore (tree'.replaceLocal v F) := by
  induction tree with
  | leaf b =>
      cases tree' with
      | leaf c => cases v; exact ⟨rfl, h.2⟩
  | branch b l r il ir =>
      cases tree' with
      | branch c l' r' =>
          cases v with
          | root => exact ⟨⟨rfl, h.1.2⟩, h.2⟩
          | left v => exact ⟨h.1, il h.2.1 v, h.2.2⟩
          | right v => exact ⟨h.1, h.2.1, ir h.2.2 v⟩

noncomputable def cachedCandidateInside {T : BranchingBagTree}
    (tree : VersionStampedBranchingTree State T) (v : BranchingBagAddress T)
    (F : State → ℝ) : State → ℝ :=
  match tree, v with
  | .leaf _, .root => F
  | .branch _ l r, .root => fun a ↦ F a + l.rootBag.msgUp a + r.rootBag.msgUp a
  | .branch _ l _, .left u => l.cachedCandidateInside u F
  | .branch _ _ r, .right u => r.cachedCandidateInside u F

theorem cachedCandidateInside_correct {T : BranchingBagTree} {g : ℕ} {O : State → ℝ}
    (tree : VersionStampedBranchingTree State T) (h : tree.Valid g O)
    (v : BranchingBagAddress T) (F : State → ℝ) :
    tree.cachedCandidateInside v F = tree.candidateInside v F := by
  induction tree generalizing O with
  | leaf => cases v; rfl
  | branch b l r il ir =>
      cases v with
      | root =>
          dsimp only [cachedCandidateInside, candidateInside]
          rw [h.2.1.root.2.2.2.2, h.2.2.root.2.2.2.2]
      | left v => exact il h.2.1 v
      | right v => exact ir h.2.2 v

/-- Single-bag candidate screening is exact after a lazy pull on a genuine branching tree.
The candidate is evaluated without committing it, and its local table is completely arbitrary. -/
theorem pulled_branching_candidate_exact {T : BranchingBagTree} {g : ℕ} {O : State → ℝ}
    (tree : VersionStampedBranchingTree State T) (h : tree.Valid g O)
    (w : BranchingBagAddress T) (F' : State → ℝ)
    (hroot : tree.rootBag.outStamp = some (g - tree.rootBag.updSub)) :
    let pulled := tree.pullRootToBag g O w
    univInf (fun a ↦ pulled.1.cachedCandidateInside w F' a + (pulled.1.bagAt w).outTab a) =
      (tree.replaceLocal w F').trueGlobalTreeOpt O ∧ pulled.2 ≤ w.depth := by
  dsimp only
  have hp := pullRootToBag_correct tree h w
  have hc := pullRootToBag_core tree g O w
  constructor
  · rw [cachedCandidateInside_correct _ hp.1,
      version_invariant hp.1 w hp.2.1, ← hypothetical_global_opt_reroot]
    exact congrArg (fun f : State → ℝ ↦ univInf (fun a ↦ f a + O a))
      (hc.replaceLocal w F').trueInTab
  · have : refreshCount g tree.rootBag = 0 := by simp [refreshCount, hroot]
    have := hp.2.2
    omega

theorem commitSequence_stamps_and_counters {T : BranchingBagTree}
    (tree : VersionStampedBranchingTree State T)
    (updates : List (BranchingBagAddress T × (State → ℝ))) (u : BranchingBagAddress T) :
    ((tree.commitSequence updates).bagAt u).outStamp = (tree.bagAt u).outStamp ∧
    ((tree.commitSequence updates).bagAt u).updSub = (tree.bagAt u).updSub +
      (updates.filter (fun update ↦ u.ancestor update.1)).length := by
  induction updates generalizing tree with
  | nil => exact ⟨rfl, by simp [commitSequence]⟩
  | cons update rest ih =>
      have hi := ih (tree.commitUpdate update.1 update.2)
      have hs := commitUpdate_locality tree update.1 u update.2
      refine ⟨hi.1.trans hs.2.1, ?_⟩
      change (((tree.commitUpdate update.1 update.2).commitSequence rest).bagAt u).updSub = _
      rw [hi.2, hs.2.2]
      by_cases ha : u.ancestor update.1 = true <;> simp [ha]
      omega

/-- At every bag after any commit sequence, `updSub` counts precisely the updates in that bag's
subtree. The global counter is the sequence length, so subtraction is the outside-update count. -/
theorem initialized_counters {T : BranchingBagTree}
    (tree : VersionStampedBranchingTree State T)
    (updates : List (BranchingBagAddress T × (State → ℝ))) (u : BranchingBagAddress T) :
    (((tree.initializeTree (fun _ ↦ 0)).commitSequence updates).bagAt u).updSub =
      (updates.filter (fun update ↦ u.ancestor update.1)).length := by
  have hz : ∀ {T : BranchingBagTree} (tree : VersionStampedBranchingTree State T)
      (O : State → ℝ) (u : BranchingBagAddress T), ((tree.initializeTree O).bagAt u).updSub = 0 := by
    intro T tree
    induction tree with
    | leaf => intro O u; cases u; rfl
    | branch b l r il ir =>
        intro O u
        cases u with
        | root => rfl
        | left u => exact il _ u
        | right u => exact ir _ u
  rw [(commitSequence_stamps_and_counters _ updates u).2, hz]
  omega

theorem outside_version_eq_outside_commit_count {T : BranchingBagTree}
    (tree : VersionStampedBranchingTree State T)
    (updates : List (BranchingBagAddress T × (State → ℝ))) (u : BranchingBagAddress T) :
    updates.length - (((tree.initializeTree (fun _ ↦ 0)).commitSequence updates).bagAt u).updSub =
      (updates.filter (fun update ↦ !(u.ancestor update.1))).length := by
  rw [initialized_counters]
  have hp : (updates.filter (fun update ↦ u.ancestor update.1)).length +
      (updates.filter (fun update ↦ !(u.ancestor update.1))).length = updates.length := by
    induction updates with
    | nil => rfl
    | cons update rest ih =>
        cases he : u.ancestor update.1 <;> simp [he] at * <;> omega
  omega

/-- Theorem 5C(4), with actual branching and arbitrary sequential commits: a root-to-target pull
refreshes at most `depth(w)` tables and evaluates every uncommitted candidate exactly. -/
theorem branching_outside_pull_after_any_commits {T : BranchingBagTree}
    (tree : VersionStampedBranchingTree State T)
    (updates : List (BranchingBagAddress T × (State → ℝ)))
    (w : BranchingBagAddress T) (F' : State → ℝ) :
    let current := (tree.initializeTree (fun _ ↦ 0)).commitSequence updates
    let pulled := current.pullRootToBag updates.length (fun _ ↦ 0) w
    univInf (fun a ↦ pulled.1.cachedCandidateInside w F' a + (pulled.1.bagAt w).outTab a) =
      (current.replaceLocal w F').trueGlobalTreeOpt (fun _ ↦ 0) ∧ pulled.2 ≤ w.depth := by
  have hv := commitSequence_valid _ (initialize_valid tree (fun _ ↦ 0)) updates
  simp only [Nat.zero_add] at hv
  have hs := (commitSequence_stamps_and_counters (tree.initializeTree (fun _ ↦ 0)) updates .root).1
  have hz : (tree.initializeTree (fun _ ↦ 0)).rootBag.outStamp = some 0 := by cases tree <;> rfl
  have hc := initialized_counters tree updates .root
  simp only [BranchingBagAddress.ancestor, List.filter_true, bagAt] at hc
  apply pulled_branching_candidate_exact _ hv w F'
  simpa only [bagAt, hz, hc, Nat.sub_self] using hs

def Configuration (A : Type*) : BranchingBagTree → Type _
  | .leaf => A
  | .branch L R => A × Configuration A L × Configuration A R

noncomputable instance configurationFintype (A : Type*) [Fintype A] (T : BranchingBagTree) :
    Fintype (Configuration A T) := by
  induction T with
  | leaf => exact inferInstanceAs (Fintype A)
  | branch L R il ir =>
      letI := il
      letI := ir
      exact inferInstanceAs (Fintype (A × Configuration A L × Configuration A R))

instance configurationNonempty (A : Type*) [Nonempty A] (T : BranchingBagTree) :
    Nonempty (Configuration A T) := by
  induction T with
  | leaf => exact inferInstanceAs (Nonempty A)
  | branch L R il ir =>
      obtain ⟨a⟩ := ‹Nonempty A›
      obtain ⟨l⟩ := il
      obtain ⟨r⟩ := ir
      exact ⟨(a, l, r)⟩

def configurationRoot {T : BranchingBagTree} : Configuration State T → State :=
  match T with
  | .leaf => fun a ↦ a
  | .branch _ _ => fun x ↦ x.1

def configurationCost {T : BranchingBagTree}
    (tree : VersionStampedBranchingTree State T) : Configuration State T → ℝ :=
  match tree with
  | .leaf b => b.localCost
  | .branch b l r => fun x ↦ b.localCost x.1 +
      (l.configurationCost x.2.1 + l.rootBag.edge x.1 (configurationRoot x.2.1)) +
      (r.configurationCost x.2.2 + r.rootBag.edge x.1 (configurationRoot x.2.2))

theorem trueInTab_le_configurationCost {T : BranchingBagTree}
    (tree : VersionStampedBranchingTree State T) (x : Configuration State T) :
    tree.trueInTab (configurationRoot x) ≤ tree.configurationCost x := by
  induction tree with
  | leaf => exact le_refl _
  | branch b l r il ir =>
      have hl := il x.2.1
      have hr := ir x.2.2
      have hml := univInf_le (fun z ↦ l.trueInTab z + l.rootBag.edge x.1 z)
        (configurationRoot x.2.1)
      have hmr := univInf_le (fun z ↦ r.trueInTab z + r.rootBag.edge x.1 z)
        (configurationRoot x.2.2)
      change b.localCost x.1 + univInf (fun z ↦ l.trueInTab z + l.rootBag.edge x.1 z) +
        univInf (fun z ↦ r.trueInTab z + r.rootBag.edge x.1 z) ≤ b.localCost x.1 +
          (l.configurationCost x.2.1 + l.rootBag.edge x.1 (configurationRoot x.2.1)) +
          (r.configurationCost x.2.2 + r.rootBag.edge x.1 (configurationRoot x.2.2))
      linarith

theorem trueInTab_attained_by_configuration {T : BranchingBagTree}
    (tree : VersionStampedBranchingTree State T) (a : State) :
    ∃ x : Configuration State T, configurationRoot x = a ∧ tree.configurationCost x = tree.trueInTab a := by
  induction tree generalizing a with
  | leaf => exact ⟨a, rfl, rfl⟩
  | branch b l r il ir =>
      obtain ⟨z, hz⟩ := exists_eq_univInf (fun z ↦ l.trueInTab z + l.rootBag.edge a z)
      obtain ⟨w, hw⟩ := exists_eq_univInf (fun w ↦ r.trueInTab w + r.rootBag.edge a w)
      obtain ⟨x, hxroot, hx⟩ := il z
      obtain ⟨y, hyroot, hy⟩ := ir w
      refine ⟨(a, x, y), rfl, ?_⟩
      dsimp only [configurationCost, trueInTab]
      rw [hxroot, hyroot, hx, hy, hz, hw]

/-- Independent semantics: the DP optimum equals exhaustive minimization over one assignment
at every bag of the branching tree, including every edge and every local factor exactly once. -/
theorem trueGlobalTreeOpt_eq_full_assignment_min {T : BranchingBagTree}
    (tree : VersionStampedBranchingTree State T) (O : State → ℝ) :
    tree.trueGlobalTreeOpt O =
      univInf (fun x : Configuration State T ↦ tree.configurationCost x + O (configurationRoot x)) := by
  apply le_antisymm
  · apply le_univInf
    intro x
    have hm := univInf_le (fun a ↦ tree.trueInTab a + O a) (configurationRoot x)
    have hc := trueInTab_le_configurationCost tree x
    change univInf (fun a ↦ tree.trueInTab a + O a) ≤ _
    linarith
  · obtain ⟨a, ha⟩ := exists_eq_univInf (fun a ↦ tree.trueInTab a + O a)
    obtain ⟨x, hxroot, hx⟩ := trueInTab_attained_by_configuration tree a
    calc
      _ ≤ tree.configurationCost x + O (configurationRoot x) := univInf_le _ x
      _ = tree.trueGlobalTreeOpt O := by rw [hxroot, hx]; exact ha.symm

def outsideBoundary {T : BranchingBagTree} (v : BranchingBagAddress T)
    (a : State) (x : Configuration State T) : State :=
  match v with
  | .root => a
  | .left _ => configurationRoot x
  | .right _ => configurationRoot x

/-- Explicit complement energy: it visits only strict ancestors and their sibling subtrees.
The target subtree's local costs and its internal edge costs are absent. -/
def outsideConfigurationCost {T : BranchingBagTree}
    (tree : VersionStampedBranchingTree State T) (v : BranchingBagAddress T)
    (a : State) (x : Configuration State T) : ℝ :=
  match tree, v with
  | _, .root => 0
  | .branch b l r, .left u => b.localCost x.1 +
      (r.configurationCost x.2.2 + r.rootBag.edge x.1 (configurationRoot x.2.2)) +
      l.rootBag.edge x.1 (outsideBoundary u a x.2.1) + l.outsideConfigurationCost u a x.2.1
  | .branch b l r, .right u => b.localCost x.1 +
      (l.configurationCost x.2.1 + l.rootBag.edge x.1 (configurationRoot x.2.1)) +
      r.rootBag.edge x.1 (outsideBoundary u a x.2.2) + r.outsideConfigurationCost u a x.2.2

theorem trueOutTab_le_outsideConfigurationCost {T : BranchingBagTree}
    (tree : VersionStampedBranchingTree State T) (O : State → ℝ)
    (v : BranchingBagAddress T) (a : State) (x : Configuration State T) :
    tree.trueOutTab O v a ≤ tree.outsideConfigurationCost v a x + O (outsideBoundary v a x) := by
  induction tree generalizing O with
  | leaf => cases v; exact le_of_eq (zero_add _).symm
  | branch b l r il ir =>
      cases v with
      | root => exact le_of_eq (zero_add _).symm
      | left v =>
          have hi := il (childOutside O b.localCost r.trueMsgUp l.rootBag.edge) v x.2.1
          have hm := univInf_le (fun z ↦ O z + b.localCost z + r.trueMsgUp z +
            l.rootBag.edge z (outsideBoundary v a x.2.1)) x.1
          have hc := trueInTab_le_configurationCost r x.2.2
          have hs : r.trueMsgUp x.1 ≤ r.configurationCost x.2.2 +
              r.rootBag.edge x.1 (configurationRoot x.2.2) := by
            have hm' := univInf_le (fun z ↦ r.trueInTab z + r.rootBag.edge x.1 z)
              (configurationRoot x.2.2)
            change univInf (fun z ↦ r.trueInTab z + r.rootBag.edge x.1 z) ≤ _
            linarith
          change l.trueOutTab (childOutside O b.localCost r.trueMsgUp l.rootBag.edge) v a ≤ _
          change l.trueOutTab (childOutside O b.localCost r.trueMsgUp l.rootBag.edge) v a ≤
            l.outsideConfigurationCost v a x.2.1 + univInf (fun z ↦ O z + b.localCost z +
              r.trueMsgUp z + l.rootBag.edge z (outsideBoundary v a x.2.1)) at hi
          change _ ≤ b.localCost x.1 + _ + _ + _ + O x.1
          linarith
      | right v =>
          have hi := ir (childOutside O b.localCost l.trueMsgUp r.rootBag.edge) v x.2.2
          have hm := univInf_le (fun z ↦ O z + b.localCost z + l.trueMsgUp z +
            r.rootBag.edge z (outsideBoundary v a x.2.2)) x.1
          have hc := trueInTab_le_configurationCost l x.2.1
          have hs : l.trueMsgUp x.1 ≤ l.configurationCost x.2.1 +
              l.rootBag.edge x.1 (configurationRoot x.2.1) := by
            have hm' := univInf_le (fun z ↦ l.trueInTab z + l.rootBag.edge x.1 z)
              (configurationRoot x.2.1)
            change univInf (fun z ↦ l.trueInTab z + l.rootBag.edge x.1 z) ≤ _
            linarith
          change r.trueOutTab (childOutside O b.localCost l.trueMsgUp r.rootBag.edge) v a ≤ _
          change r.trueOutTab (childOutside O b.localCost l.trueMsgUp r.rootBag.edge) v a ≤
            r.outsideConfigurationCost v a x.2.2 + univInf (fun z ↦ O z + b.localCost z +
              l.trueMsgUp z + r.rootBag.edge z (outsideBoundary v a x.2.2)) at hi
          change _ ≤ b.localCost x.1 + _ + _ + _ + O x.1
          linarith

theorem trueOutTab_attained_by_outsideConfiguration {T : BranchingBagTree}
    (tree : VersionStampedBranchingTree State T) (O : State → ℝ)
    (v : BranchingBagAddress T) (a : State) :
    ∃ x : Configuration State T, tree.outsideConfigurationCost v a x + O (outsideBoundary v a x) =
      tree.trueOutTab O v a := by
  classical
  induction tree generalizing O with
  | leaf => cases v; exact ⟨a, zero_add _⟩
  | branch b l r il ir =>
      cases v with
      | root => exact ⟨Classical.choice inferInstance, zero_add _⟩
      | left v =>
          obtain ⟨x, hx⟩ := il (childOutside O b.localCost r.trueMsgUp l.rootBag.edge) v
          let z := outsideBoundary v a x
          obtain ⟨p, hp⟩ := exists_eq_univInf
            (fun p ↦ O p + b.localCost p + r.trueMsgUp p + l.rootBag.edge p z)
          obtain ⟨q, hq⟩ := exists_eq_univInf (fun q ↦ r.trueInTab q + r.rootBag.edge p q)
          obtain ⟨y, hyroot, hy⟩ := trueInTab_attained_by_configuration r q
          refine ⟨(p, x, y), ?_⟩
          change b.localCost p + (r.configurationCost y + r.rootBag.edge p (configurationRoot y)) +
            l.rootBag.edge p z + l.outsideConfigurationCost v a x + O p = _
          rw [hyroot, hy]
          change l.outsideConfigurationCost v a x +
            univInf (fun p ↦ O p + b.localCost p + r.trueMsgUp p + l.rootBag.edge p z) = _ at hx
          rw [hp] at hx
          have hmsg : r.trueMsgUp p = r.trueInTab q + r.rootBag.edge p q := hq
          rw [hmsg] at hx
          change b.localCost p + (r.trueInTab q + r.rootBag.edge p q) +
            l.rootBag.edge p z + l.outsideConfigurationCost v a x + O p =
              l.trueOutTab (childOutside O b.localCost r.trueMsgUp l.rootBag.edge) v a
          linarith only [hx]
      | right v =>
          obtain ⟨y, hy⟩ := ir (childOutside O b.localCost l.trueMsgUp r.rootBag.edge) v
          let z := outsideBoundary v a y
          obtain ⟨p, hp⟩ := exists_eq_univInf
            (fun p ↦ O p + b.localCost p + l.trueMsgUp p + r.rootBag.edge p z)
          obtain ⟨q, hq⟩ := exists_eq_univInf (fun q ↦ l.trueInTab q + l.rootBag.edge p q)
          obtain ⟨x, hxroot, hx⟩ := trueInTab_attained_by_configuration l q
          refine ⟨(p, x, y), ?_⟩
          change b.localCost p + (l.configurationCost x + l.rootBag.edge p (configurationRoot x)) +
            r.rootBag.edge p z + r.outsideConfigurationCost v a y + O p = _
          rw [hxroot, hx]
          change r.outsideConfigurationCost v a y +
            univInf (fun p ↦ O p + b.localCost p + l.trueMsgUp p + r.rootBag.edge p z) = _ at hy
          rw [hp] at hy
          have hmsg : l.trueMsgUp p = l.trueInTab q + l.rootBag.edge p q := hq
          rw [hmsg] at hy
          change b.localCost p + (l.trueInTab q + l.rootBag.edge p q) +
            r.rootBag.edge p z + r.outsideConfigurationCost v a y + O p =
              r.trueOutTab (childOutside O b.localCost l.trueMsgUp r.rootBag.edge) v a
          linarith only [hy]

/-- `trueOutTab` really is the optimal table of the complement of the target subtree, with the
target assignment fixed. This characterization contains no cached table or version stamp. -/
theorem trueOutTab_eq_outside_assignment_min {T : BranchingBagTree}
    (tree : VersionStampedBranchingTree State T) (O : State → ℝ)
    (v : BranchingBagAddress T) (a : State) :
    tree.trueOutTab O v a = univInf (fun x : Configuration State T ↦
      tree.outsideConfigurationCost v a x + O (outsideBoundary v a x)) := by
  apply le_antisymm
  · exact le_univInf _ (trueOutTab_le_outsideConfigurationCost tree O v a)
  · obtain ⟨x, hx⟩ := trueOutTab_attained_by_outsideConfiguration tree O v a
    exact hx ▸ univInf_le (fun x ↦ tree.outsideConfigurationCost v a x + O (outsideBoundary v a x)) x

end VersionStampedBranchingTree

structure VersionStampedBranchingState (State : Type*) (T : BranchingBagTree) where
  updGlobal : ℕ
  bags : VersionStampedBranchingTree State T

namespace VersionStampedBranchingState

variable {State : Type*} [Fintype State] [Nonempty State] {T : BranchingBagTree}

noncomputable def initial (tree : VersionStampedBranchingTree State T) :
    VersionStampedBranchingState State T := ⟨0, tree.initializeTree (fun _ ↦ 0)⟩

/-- The public state transition owns the global increment as well as the path-local commit. -/
noncomputable def commitUpdate (st : VersionStampedBranchingState State T)
    (v : BranchingBagAddress T) (F : State → ℝ) : VersionStampedBranchingState State T :=
  ⟨st.updGlobal + 1, st.bags.commitUpdate v F⟩

noncomputable def commitSequence (st : VersionStampedBranchingState State T) :
    List (BranchingBagAddress T × (State → ℝ)) → VersionStampedBranchingState State T
  | [] => st
  | (v, F) :: rest => (st.commitUpdate v F).commitSequence rest

theorem commitSequence_projection (st : VersionStampedBranchingState State T)
    (updates : List (BranchingBagAddress T × (State → ℝ))) :
    (st.commitSequence updates).updGlobal = st.updGlobal + updates.length ∧
      (st.commitSequence updates).bags = st.bags.commitSequence updates := by
  induction updates generalizing st with
  | nil => exact ⟨rfl, rfl⟩
  | cons update rest ih =>
      have hi := ih (st.commitUpdate update.1 update.2)
      refine ⟨?_, hi.2⟩
      simpa only [commitSequence, commitUpdate, List.length_cons, Nat.add_assoc, Nat.add_comm 1] using hi.1

noncomputable def pullRootToBag (st : VersionStampedBranchingState State T)
    (w : BranchingBagAddress T) : VersionStampedBranchingState State T × ℕ :=
  let pulled := st.bags.pullRootToBag st.updGlobal (fun _ ↦ 0) w
  (⟨st.updGlobal, pulled.1⟩, pulled.2)

/-- The stateful API computes `OutsideUpd` from its own counters. It supports any finite
sequence of `q_t = 1` commits and an arbitrary uncommitted candidate at an arbitrary target. -/
theorem outside_pull_after_any_commits (tree : VersionStampedBranchingTree State T)
    (updates : List (BranchingBagAddress T × (State → ℝ)))
    (w : BranchingBagAddress T) (F' : State → ℝ) :
    let current := (initial tree).commitSequence updates
    let pulled := current.pullRootToBag w
    pulled.1.updGlobal = updates.length ∧
    univInf (fun a ↦ pulled.1.bags.cachedCandidateInside w F' a +
      (pulled.1.bags.bagAt w).outTab a) =
      (current.bags.replaceLocal w F').trueGlobalTreeOpt (fun _ ↦ 0) ∧
    pulled.2 ≤ w.depth := by
  have hp := commitSequence_projection (initial tree) updates
  simp only [initial, Nat.zero_add] at hp ⊢
  dsimp only [pullRootToBag]
  rw [hp.1, hp.2]
  exact ⟨rfl, VersionStampedBranchingTree.branching_outside_pull_after_any_commits tree updates w F'⟩

end VersionStampedBranchingState

/-! ## Faithful resident admission and finite-DAG synthesis -/

/-- Codes are actual bounded binary strings; even two strings with different lengths remain
different codes. The state-capacity check covers the entire carrier, hence every reachable state. -/
structure FaithfulCodeFamily (Code Obs Act Z : Type*) where
  codeBitLength : Code → ℕ
  bitCode : (c : Code) → (Fin (codeBitLength c) → Bool)
  code_injective : Function.Injective
    (fun c ↦ (⟨codeBitLength c, bitCode c⟩ : Σ n : ℕ, Fin n → Bool))
  decode : Code → CandidateProgram Obs Act Z

def AdmissibleCandidateEncoding {Code Obs Act Z : Type*} [Fintype Z]
    (family : FaithfulCodeFamily Code Obs Act Z) (c : Code)
    (M_model_resident M_max : ℕ) : Prop :=
  Fintype.card Z ≤ 2 ^ (family.decode c).mutableBits ∧
    family.codeBitLength c ≤ (family.decode c).programResidentBits ∧
    (family.decode c).mutableBits + (family.decode c).programResidentBits +
      M_model_resident ≤ M_max

instance {Code Obs Act Z : Type*} [Fintype Z]
    (family : FaithfulCodeFamily Code Obs Act Z) (c : Code) (r cap : ℕ) :
    Decidable (AdmissibleCandidateEncoding family c r cap) := by
  unfold AdmissibleCandidateEncoding
  infer_instance

def FaithfulUniformSynthesisSpec {Code E Obs Act Z J : Type*}
    [DecidableEq E] [DecidableEq Z] [Fintype Z] [Fintype J] [DecidableEq J]
    (env : EnvMonitorModel E Obs Act Z J) (B : J → ℕ) (H r cap : ℕ)
    (codes : Finset Code) (family : FaithfulCodeFamily Code Obs Act Z) : Prop :=
  ∃ c ∈ codes, AdmissibleCandidateEncoding family c r cap ∧
    ∀ e ∈ env.E₀, ∀ ρ ∈ Runs env B H (family.decode c) e,
      SafeRun env B H r cap (family.decode c) ρ ∧
        ValidCompletionRun env B H (family.decode c) ρ

theorem faithful_admission_residual_capacity {Code Obs Act Z : Type*} [Fintype Z]
    {family : FaithfulCodeFamily Code Obs Act Z} {c : Code} {r cap : ℕ}
    (h : AdmissibleCandidateEncoding family c r cap) :
    Fintype.card Z ≤ 2 ^ (cap - (family.decode c).programResidentBits - r) := by
  have hm : (family.decode c).mutableBits ≤ cap - (family.decode c).programResidentBits - r := by
    have := h.2.2
    omega
  exact h.1.trans (Nat.pow_le_pow_right (by decide) hm)

theorem faithful_synthesis_rejects_undersized_carrier {Code E Obs Act Z J : Type*}
    [DecidableEq E] [DecidableEq Z] [Fintype Z] [Fintype J] [DecidableEq J]
    (env : EnvMonitorModel E Obs Act Z J) (B : J → ℕ) (H r cap : ℕ)
    (codes : Finset Code) (family : FaithfulCodeFamily Code Obs Act Z)
    (hbad : ∀ c ∈ codes, 2 ^ (family.decode c).mutableBits < Fintype.card Z ∨
      2 ^ (cap - (family.decode c).programResidentBits - r) < Fintype.card Z) :
    ¬ FaithfulUniformSynthesisSpec env B H r cap codes family := by
  rintro ⟨c, hc, ha, _⟩
  rcases hbad c hc with h | h
  · exact (not_lt_of_ge ha.1) h
  · exact (not_lt_of_ge (faithful_admission_residual_capacity ha)) h

/-- A real two-state transition, not merely an unused large type, can lie about zero bits. -/
def dishonestTwoStateProgram : CandidateProgram Unit Unit Bool where
  z₀ := false
  step := fun z _ ↦ ((), !z)
  isHalting := id
  mutableBits := 0
  programResidentBits := 0

def dishonestTwoStateFamily : FaithfulCodeFamily Unit Unit Unit Bool where
  codeBitLength := fun _ ↦ 0
  bitCode := fun _ i ↦ Fin.elim0 i
  code_injective := fun _ _ _ ↦ Subsingleton.elim _ _
  decode := fun _ ↦ dishonestTwoStateProgram

theorem dishonest_zero_bit_admission_separation :
    residentCapBool dishonestTwoStateProgram 0 0 = true ∧
    dishonestTwoStateProgram.z₀ ≠ (dishonestTwoStateProgram.step false ()).2 ∧
    ¬ AdmissibleCandidateEncoding dishonestTwoStateFamily () 0 0 := by
  norm_num [residentCapBool, dishonestTwoStateProgram, AdmissibleCandidateEncoding,
    dishonestTwoStateFamily]

section MemoizedProductDAG

variable {E Obs Act Z J : Type*} [Fintype E] [Fintype Z] [Fintype J]
  [DecidableEq E] [DecidableEq Z] [DecidableEq J]
  (env : EnvMonitorModel E Obs Act Z J) (B : J → ℕ) (H r cap : ℕ)
  (P : CandidateProgram Obs Act Z)

/-- Enumerate just one layer, rather than scanning all nodes at each step. -/
def prodConfigLayer (h : Fin (H + 2)) : Finset (ProdConfig E Z B H) :=
  ((Finset.univ : Finset E).product ((Finset.univ : Finset Z).product
    (Fintype.piFinset (fun j : J ↦ (Finset.univ : Finset (Fin (B j + 2))))))).image
    (fun x ↦ (x.1, x.2.1, x.2.2, h))

theorem mem_prodConfigLayer (cfg : ProdConfig E Z B H) (h : Fin (H + 2)) :
    cfg ∈ prodConfigLayer B H h ↔ cfg.2.2.2 = h := by
  rcases cfg with ⟨e, z, b, k⟩
  simp [prodConfigLayer, eq_comm]

/-- One memoized node check. Terminal validation consumes a check even at branching bound zero. -/
def memoizedNodeCheck (table : Finset (ProdConfig E Z B H))
    (cfg : ProdConfig E Z B H) : Bool :=
  localNodeSafeBool env H r cap P cfg &&
    if prodSuccessors env B H P cfg = ∅ then localTerminalValidBool env B H P cfg
    else decide (prodSuccessors env B H P cfg ⊆ table)

omit [Fintype E] [Fintype Z] in
theorem memoizedNodeCheck_iff (table : Finset (ProdConfig E Z B H))
    (cfg : ProdConfig E Z B H) :
    memoizedNodeCheck env B H r cap P table cfg = true ↔
      localNodeSafeBool env H r cap P cfg = true ∧
      (prodSuccessors env B H P cfg = ∅ → localTerminalValidBool env B H P cfg = true) ∧
      prodSuccessors env B H P cfg ⊆ table := by
  by_cases he : prodSuccessors env B H P cfg = ∅ <;>
    simp [memoizedNodeCheck, he]

/-- Materialized winning-node set after `n` layers. Every new layer consults only the already
materialized higher-layer table. No run lists and no recursive recomputation of children occur. -/
def memoizedProdTable : ℕ → Finset (ProdConfig E Z B H)
  | 0 => ∅
  | n + 1 =>
    let previous := memoizedProdTable n
    if hn : n < H + 2 then
      previous ∪ (prodConfigLayer B H ⟨H + 1 - n, by omega⟩).filter
        (fun cfg ↦ memoizedNodeCheck env B H r cap P previous cfg = true)
    else previous

theorem memoizedProdTable_invariant (n : ℕ) (hn : n ≤ H + 2)
    (cfg : ProdConfig E Z B H) :
    cfg ∈ memoizedProdTable env B H r cap P n ↔
      H + 2 ≤ cfg.2.2.2.val + n ∧
        memoizedNodeCheck env B H r cap P (memoizedProdTable env B H r cap P n) cfg = true := by
  induction n generalizing cfg with
  | zero =>
    constructor
    · intro he
      simp [memoizedProdTable] at he
    · rintro ⟨hh, _⟩
      have hb := cfg.2.2.2.isLt
      omega
  | succ n ih =>
    have hn' : n < H + 2 := by omega
    let old := memoizedProdTable env B H r cap P n
    let layer := (prodConfigLayer B H ⟨H + 1 - n, by omega⟩).filter
      (fun x ↦ memoizedNodeCheck env B H r cap P old x = true)
    have htable : memoizedProdTable env B H r cap P (n + 1) = old ∪ layer := by
      simp only [memoizedProdTable, dite_eq_left hn']
      rfl
    have hlayer (x : ProdConfig E Z B H) : x ∈ layer ↔
        x.2.2.2.val = H + 1 - n ∧ memoizedNodeCheck env B H r cap P old x = true := by
      simp only [layer, Finset.mem_filter, mem_prodConfigLayer, Fin.ext_iff]
    have hold (x : ProdConfig E Z B H) : x ∈ old ↔
        H + 2 ≤ x.2.2.2.val + n ∧ memoizedNodeCheck env B H r cap P old x = true :=
      ih (by omega) x
    rw [htable]
    by_cases hdone : H + 2 ≤ cfg.2.2.2.val + (n + 1)
    · have hsucc : prodSuccessors env B H P cfg ⊆ old ∪ layer ↔
          prodSuccessors env B H P cfg ⊆ old := by
        constructor
        · intro hs x hx
          rcases Finset.mem_union.mp (hs hx) with ho | hl
          · exact ho
          · have ht := prodSuccessors_step_strict_lt env B H P hx
            have := (hlayer x).mp hl
            omega
        · exact fun hs ↦ hs.trans (Finset.subset_union_left)
      have heval : memoizedNodeCheck env B H r cap P (old ∪ layer) cfg = true ↔
          memoizedNodeCheck env B H r cap P old cfg = true := by
        rw [memoizedNodeCheck_iff, memoizedNodeCheck_iff, hsucc]
      rw [and_iff_right hdone, heval, Finset.mem_union, hold, hlayer]
      constructor
      · rintro (⟨_, h⟩ | ⟨_, h⟩) <;> exact h
      · intro h
        by_cases ho : H + 2 ≤ cfg.2.2.2.val + n
        · exact Or.inl ⟨ho, h⟩
        · exact Or.inr ⟨by omega, h⟩
    · have ho : ¬ H + 2 ≤ cfg.2.2.2.val + n := by omega
      have hl : cfg.2.2.2.val ≠ H + 1 - n := by omega
      simp only [Finset.mem_union, hold, hlayer, ho, hl, hdone, false_and, or_self]

def dagWinningTable : Finset (ProdConfig E Z B H) :=
  memoizedProdTable env B H r cap P (H + 2)

theorem dagWinningTable_fixed_point (cfg : ProdConfig E Z B H) :
    cfg ∈ dagWinningTable env B H r cap P ↔
      localNodeSafeBool env H r cap P cfg = true ∧
      (prodSuccessors env B H P cfg = ∅ → localTerminalValidBool env B H P cfg = true) ∧
      prodSuccessors env B H P cfg ⊆ dagWinningTable env B H r cap P := by
  have hi := memoizedProdTable_invariant env B H r cap P (H + 2) le_rfl cfg
  rw [and_iff_right (by omega), memoizedNodeCheck_iff] at hi
  exact hi

/-- The schedule has one visit per configuration, including terminal nodes (`d = 0`). Layers
are disjoint; within each layer the finite-set filter evaluates each node predicate once. -/
theorem memoized_node_evaluated_once (cfg : ProdConfig E Z B H) :
    (∑ h : Fin (H + 2), if cfg ∈ prodConfigLayer B H h then (1 : ℕ) else 0) = 1 := by
  simp only [mem_prodConfigLayer]
  simp

theorem safe_closed_set_subset_dagWinningTable (G : Finset (ProdConfig E Z B H))
    (hClosed : ∀ cfg ∈ G, prodSuccessors env B H P cfg ⊆ G)
    (hSafe : ∀ cfg ∈ G, localNodeSafeBool env H r cap P cfg = true)
    (hTerminal : ∀ cfg ∈ G, prodSuccessors env B H P cfg = ∅ →
      localTerminalValidBool env B H P cfg = true) :
    G ⊆ dagWinningTable env B H r cap P := by
  have aux : ∀ n : ℕ, ∀ cfg : ProdConfig E Z B H,
      H + 1 - cfg.2.2.2.val = n → cfg ∈ G → cfg ∈ dagWinningTable env B H r cap P := by
    intro n
    induction n using Nat.strong_induction_on with
    | ind n ih =>
      intro cfg he hc
      apply (dagWinningTable_fixed_point env B H r cap P cfg).mpr
      refine ⟨hSafe cfg hc, hTerminal cfg hc, ?_⟩
      intro x hx
      have hstep := prodSuccessors_step_strict_lt env B H P hx
      have hbound := x.2.2.2.isLt
      exact ih (H + 1 - x.2.2.2.val) (by omega) x rfl (hClosed cfg hc hx)
  exact fun cfg hc ↦ aux _ cfg rfl hc

def positiveCertificateFromDAG {Code : Type*} (codes : Finset Code)
    (decode : Code → CandidateProgram Obs Act Z) (c : Code) (hc : c ∈ codes)
    (hroots : ∀ e ∈ env.E₀, initProdConfig B H (decode c) e ∈
      dagWinningTable env B H r cap (decode c)) :
    PositiveSynthesisCertificate env B H r cap codes decode where
  code := c
  hCode := hc
  reachGraph := dagWinningTable env B H r cap (decode c)
  hInit := hroots
  hClosed := fun cfg hcfg ↦ (dagWinningTable_fixed_point env B H r cap (decode c) cfg).mp hcfg |>.2.2
  hSafeNodes := fun cfg hcfg ↦ (dagWinningTable_fixed_point env B H r cap (decode c) cfg).mp hcfg |>.1
  hTerminalValid := fun cfg hcfg ↦
    (dagWinningTable_fixed_point env B H r cap (decode c) cfg).mp hcfg |>.2.1

theorem dagWinningTable_iff_all_runs :
    (∀ e ∈ env.E₀, initProdConfig B H P e ∈ dagWinningTable env B H r cap P) ↔
    ∀ e ∈ env.E₀, ∀ ρ ∈ Runs env B H P e,
      SafeRun env B H r cap P ρ ∧ ValidCompletionRun env B H P ρ := by
  constructor
  · intro hroots
    have cert := positiveCertificateFromDAG env B H r cap ({()} : Finset Unit)
      (fun _ ↦ P) () (by simp) hroots
    rcases (positiveCertificate_iff_uniformSynthesis env B H r cap ({()} : Finset Unit)
      (fun _ ↦ P)).mp ⟨cert⟩ with ⟨_, _, hruns⟩
    exact hruns
  · intro hruns
    rcases (positiveCertificate_iff_uniformSynthesis env B H r cap ({()} : Finset Unit)
      (fun _ ↦ P)).mpr ⟨(), by simp, hruns⟩ with ⟨cert⟩
    have hsub := safe_closed_set_subset_dagWinningTable env B H r cap P cert.reachGraph
      cert.hClosed cert.hSafeNodes cert.hTerminalValid
    exact fun e he ↦ hsub (cert.hInit e he)

end MemoizedProductDAG

def dagCandidateAcceptedBool {E Obs Act Z J : Type*}
    [Fintype E] [Fintype Z] [Fintype J] [DecidableEq E] [DecidableEq Z] [DecidableEq J]
    (env : EnvMonitorModel E Obs Act Z J) (B : J → ℕ) (H r cap : ℕ)
    (P : CandidateProgram Obs Act Z) : Bool :=
  let table := dagWinningTable env B H r cap P
  decide (∀ e ∈ env.E₀, initProdConfig B H P e ∈ table)

/-- Each admitted candidate builds one materialized table before scanning its initial nodes. -/
def faithfulDAGSynthesisBool {Code E Obs Act Z J : Type*}
    [Fintype E] [Fintype Z] [Fintype J] [DecidableEq E] [DecidableEq Z] [DecidableEq J]
    (env : EnvMonitorModel E Obs Act Z J) (B : J → ℕ) (H r cap : ℕ)
    (codes : Finset Code) (family : FaithfulCodeFamily Code Obs Act Z) : Bool :=
  decide (∃ c ∈ codes, AdmissibleCandidateEncoding family c r cap ∧
    dagCandidateAcceptedBool env B H r cap (family.decode c) = true)

theorem faithfulDAGSynthesisBool_correct {Code E Obs Act Z J : Type*}
    [Fintype E] [Fintype Z] [Fintype J] [DecidableEq E] [DecidableEq Z] [DecidableEq J]
    (env : EnvMonitorModel E Obs Act Z J) (B : J → ℕ) (H r cap : ℕ)
    (codes : Finset Code) (family : FaithfulCodeFamily Code Obs Act Z) :
    faithfulDAGSynthesisBool env B H r cap codes family = true ↔
      FaithfulUniformSynthesisSpec env B H r cap codes family := by
  simp only [faithfulDAGSynthesisBool, decide_eq_true_eq, dagCandidateAcceptedBool,
    FaithfulUniformSynthesisSpec, dagWinningTable_iff_all_runs]

/-- Node-check ledger: `C_check` bounds one local/terminal check together with a successor slot.
There is at least one charged slot per node. This is the verification ledger after decoding and
admission; parsing and compilation remain in the six-term wall-clock ledger. -/
theorem memoized_synthesis_enumeration_bound_4_1t
    {E Z J : Type*} [Fintype E] [Fintype Z] [Fintype J]
    {L N_E M H d C_check : ℕ} (B : J → ℕ)
    (codes : Finset (BinaryProgramCode L))
    (hE : Fintype.card E = N_E) (hZ : Fintype.card Z ≤ 2 ^ M) :
    (∑ _c ∈ codes, Fintype.card (ProdConfig E Z B H) * max 1 d * C_check) ≤
      (2 ^ (L + 1) - 1) *
        (N_E * 2 ^ M * (H + 2) * (∏ j, (B j + 2)) * max 1 d * C_check) := by
  simpa only [Finset.sum_const, smul_eq_mul] using
    (synthesis_enumeration_bound_4_1t (d := max 1 d) (C_check := C_check) B codes hE hZ).2

/-- Finite ordered search returns data, not merely `Nonempty`. Its only decisions are the
supplied decidable predicate tests; no choice of a witness from an existential is executed. -/
def firstListWitness {α : Type*} (p : α → Prop) [DecidablePred p] (xs : List α) :
    (∃ x ∈ xs, p x) → {x // x ∈ xs ∧ p x} := by
  induction xs with
  | nil => intro h; exact False.elim (by simp at h)
  | cons x xs ih =>
    intro h
    by_cases hx : p x
    · exact ⟨x, by simp, hx⟩
    · have hrest : ∃ a ∈ xs, p a := by
        obtain ⟨a, ha, hp⟩ := h
        rcases List.mem_cons.mp ha with rfl | ha
        · exact False.elim (hx hp)
        · exact ⟨a, ha, hp⟩
      let result := ih hrest
      exact ⟨result.val, List.mem_cons_of_mem x result.property.1, result.property.2⟩

structure ReachableFailingProdNode {E Obs Act Z J : Type*}
    [DecidableEq E] [DecidableEq Z] [Fintype J] [DecidableEq J]
    (env : EnvMonitorModel E Obs Act Z J) (B : J → ℕ) (H r cap : ℕ)
    (P : CandidateProgram Obs Act Z) (start : ProdConfig E Z B H) where
  node : ProdConfig E Z B H
  reachable : Relation.ReflTransGen (fun x y ↦ y ∈ prodSuccessors env B H P x) start node
  violation : localNodeSafeBool env H r cap P node ≠ true ∨
    (prodSuccessors env B H P node = ∅ ∧ localTerminalValidBool env B H P node ≠ true)

section ExtractDAGFailure

variable {E Obs Act Z J : Type*} [Fintype E] [Fintype Z] [Fintype J]
  [DecidableEq E] [DecidableEq Z] [DecidableEq J]
  (env : EnvMonitorModel E Obs Act Z J) (B : J → ℕ) (H r cap : ℕ)
  (P : CandidateProgram Obs Act Z)
  (successorList : ProdConfig E Z B H → List (ProdConfig E Z B H))
  (hSuccessors : ∀ cfg, (successorList cfg).toFinset = prodSuccessors env B H P cfg)
  (table : Finset (ProdConfig E Z B H))
  (hTable : ∀ cfg, cfg ∈ table ↔ localNodeSafeBool env H r cap P cfg = true ∧
    (prodSuccessors env B H P cfg = ∅ → localTerminalValidBool env B H P cfg = true) ∧
      prodSuccessors env B H P cfg ⊆ table)

/-- Follow a losing successor in the already built table. Height strictly increases, so search
terminates after at most `H + 1 - start.h` edges. This extracts a reachable bad node without
enumerating complete paths, even if exponentially many paths merge at the same node. -/
def extractDAGFailure (fuel : ℕ) : (cfg : ProdConfig E Z B H) →
    H + 1 - cfg.2.2.2.val ≤ fuel → cfg ∉ table →
      ReachableFailingProdNode env B H r cap P cfg := by
  letI : DecidableEq (ProdConfig E Z B H) :=
    inferInstanceAs (DecidableEq (E × Z × (∀ j : J, Fin (B j + 2)) × Fin (H + 2)))
  induction fuel with
  | zero =>
    intro cfg hf hloss
    have he : prodSuccessors env B H P cfg = ∅ := by
      ext x
      constructor
      · intro hx
        have hstep := prodSuccessors_step_strict_lt env B H P hx
        have hb := x.2.2.2.isLt
        omega
      · intro hx
        simp at hx
    refine ⟨cfg, .refl, ?_⟩
    by_cases hs : localNodeSafeBool env H r cap P cfg = true
    · right
      refine ⟨he, fun ht ↦ hloss ((hTable cfg).mpr ⟨hs, fun _ ↦ ht, ?_⟩)⟩
      rw [he]
      exact Finset.empty_subset _
    · exact Or.inl hs
  | succ fuel ih =>
    intro cfg hf hloss
    by_cases hs : localNodeSafeBool env H r cap P cfg = true
    · by_cases he : prodSuccessors env B H P cfg = ∅
      · refine ⟨cfg, .refl, Or.inr ⟨he, ?_⟩⟩
        intro ht
        apply hloss ((hTable cfg).mpr ⟨hs, fun _ ↦ ht, ?_⟩)
        rw [he]
        exact Finset.empty_subset _
      · have hex : ∃ x ∈ successorList cfg, x ∈ prodSuccessors env B H P cfg ∧ x ∉ table := by
          by_contra hnone
          apply hloss ((hTable cfg).mpr ⟨hs, fun hempty ↦ False.elim (he hempty), ?_⟩)
          intro x hx
          by_contra hnot
          have hlist : x ∈ successorList cfg := by
            apply List.mem_toFinset.mp
            rw [hSuccessors]
            exact hx
          exact hnone ⟨x, hlist, hx, hnot⟩
        letI : DecidablePred (fun x : ProdConfig E Z B H ↦
            x ∈ prodSuccessors env B H P cfg ∧ x ∉ table) := fun _ ↦ inferInstance
        let next := firstListWitness
          (fun x : ProdConfig E Z B H ↦ x ∈ prodSuccessors env B H P cfg ∧ x ∉ table)
          (successorList cfg) hex
        have hstep := prodSuccessors_step_strict_lt env B H P next.property.2.1
        have hbound := next.val.2.2.2.isLt
        let result := ih next.val (by omega) next.property.2.2
        exact ⟨result.node, (Relation.ReflTransGen.single next.property.2.1).trans result.reachable,
          result.violation⟩
    · exact ⟨cfg, .refl, Or.inl hs⟩

end ExtractDAGFailure

theorem reachable_failing_node_not_winning {E Obs Act Z J : Type*}
    [Fintype E] [Fintype Z] [Fintype J] [DecidableEq E] [DecidableEq Z] [DecidableEq J]
    {env : EnvMonitorModel E Obs Act Z J} {B : J → ℕ} {H r cap : ℕ}
    {P : CandidateProgram Obs Act Z} {start : ProdConfig E Z B H}
    (failure : ReachableFailingProdNode env B H r cap P start) :
    start ∉ dagWinningTable env B H r cap P := by
  intro hstart
  have hclosed : ∀ {x y : ProdConfig E Z B H},
      Relation.ReflTransGen (fun a b ↦ b ∈ prodSuccessors env B H P a) x y →
      x ∈ dagWinningTable env B H r cap P → y ∈ dagWinningTable env B H r cap P := by
    intro x y hr
    induction hr with
    | refl => exact id
    | tail _ hedge ih =>
      intro hx
      exact ((dagWinningTable_fixed_point env B H r cap P _).mp (ih hx)).2.2 hedge
  have hnode := hclosed failure.reachable hstart
  have hgood := (dagWinningTable_fixed_point env B H r cap P failure.node).mp hnode
  rcases failure.violation with hs | ⟨he, ht⟩
  · exact hs hgood.1
  · exact ht (hgood.2.1 he)

structure CandidateDAGFailure {E Obs Act Z J : Type*}
    [DecidableEq E] [DecidableEq Z] [Fintype J] [DecidableEq J]
    (env : EnvMonitorModel E Obs Act Z J) (B : J → ℕ) (H r cap : ℕ)
    (P : CandidateProgram Obs Act Z) where
  initial : E
  initial_mem : initial ∈ env.E₀
  failure : ReachableFailingProdNode env B H r cap P (initProdConfig B H P initial)

structure FaithfulPositiveSynthesisCertificate {Code E Obs Act Z J : Type*}
    [DecidableEq E] [DecidableEq Z] [Fintype Z] [Fintype J] [DecidableEq J]
    (env : EnvMonitorModel E Obs Act Z J) (B : J → ℕ) (H r cap : ℕ)
    (codes : Finset Code) (family : FaithfulCodeFamily Code Obs Act Z)
    extends PositiveSynthesisCertificate env B H r cap codes family.decode where
  admitted : AdmissibleCandidateEncoding family code r cap

inductive FaithfulCandidateRejection {Code E Obs Act Z J : Type*}
    [DecidableEq E] [DecidableEq Z] [Fintype Z] [Fintype J] [DecidableEq J]
    (env : EnvMonitorModel E Obs Act Z J) (B : J → ℕ) (H r cap : ℕ)
    (family : FaithfulCodeFamily Code Obs Act Z) (c : Code) where
  | admission (rejected : ¬ AdmissibleCandidateEncoding family c r cap)
  | execution (failure : CandidateDAGFailure env B H r cap (family.decode c))

theorem faithful_candidate_rejection_sound {Code E Obs Act Z J : Type*}
    [Fintype E] [Fintype Z] [Fintype J] [DecidableEq E] [DecidableEq Z] [DecidableEq J]
    {env : EnvMonitorModel E Obs Act Z J} {B : J → ℕ} {H r cap : ℕ}
    {family : FaithfulCodeFamily Code Obs Act Z} {c : Code}
    (rejected : FaithfulCandidateRejection env B H r cap family c) :
    ¬ (AdmissibleCandidateEncoding family c r cap ∧
      ∀ e ∈ env.E₀, ∀ ρ ∈ Runs env B H (family.decode c) e,
        SafeRun env B H r cap (family.decode c) ρ ∧ ValidCompletionRun env B H (family.decode c) ρ) := by
  rintro ⟨ha, hruns⟩
  cases rejected with
  | admission hbad => exact hbad ha
  | execution failure =>
    exact reachable_failing_node_not_winning failure.failure
      ((dagWinningTable_iff_all_runs env B H r cap (family.decode c)).mpr hruns
        failure.initial failure.initial_mem)

structure MemoizedCandidateEvaluation {Code E Obs Act Z J : Type*}
    [DecidableEq E] [DecidableEq Z] [Fintype J] [DecidableEq J]
    (env : EnvMonitorModel E Obs Act Z J) (B : J → ℕ) (H r cap : ℕ)
    (family : FaithfulCodeFamily Code Obs Act Z) where
  code : Code
  table : Finset (ProdConfig E Z B H)
  table_fixed : ∀ cfg, cfg ∈ table ↔
    localNodeSafeBool env H r cap (family.decode code) cfg = true ∧
    (prodSuccessors env B H (family.decode code) cfg = ∅ →
      localTerminalValidBool env B H (family.decode code) cfg = true) ∧
    prodSuccessors env B H (family.decode code) cfg ⊆ table

/-- Executable extraction from explicit finite enumerations. An inadmissible code receives an
admission rejection, not a fabricated execution failure. Every admitted losing code receives a
specific initial state, reachable node and local violation. Positive certificates use the actual
winning table. The return type contains the certificates themselves. -/
def constructiveFaithfulDAGCertificateDichotomy {Code E Obs Act Z J : Type*}
    [DecidableEq Code] [Fintype E] [Fintype Z] [Fintype J]
    [DecidableEq E] [DecidableEq Z] [DecidableEq J]
    (env : EnvMonitorModel E Obs Act Z J) (B : J → ℕ) (H r cap : ℕ)
    (codes : List Code) (family : FaithfulCodeFamily Code Obs Act Z)
    (initials : List E) (hInitials : initials.toFinset = env.E₀)
    (successorList : Code → ProdConfig E Z B H → List (ProdConfig E Z B H))
    (hSuccessors : ∀ c cfg, (successorList c cfg).toFinset = prodSuccessors env B H (family.decode c) cfg)
    (_hSuccessorsNodup : ∀ c cfg, (successorList c cfg).Nodup) :
    Sum (FaithfulPositiveSynthesisCertificate env B H r cap codes.toFinset family)
      ((c : {c // c ∈ codes.toFinset}) → FaithfulCandidateRejection env B H r cap family c.val) := by
  letI : DecidableEq (ProdConfig E Z B H) :=
    inferInstanceAs (DecidableEq (E × Z × (∀ j : J, Fin (B j + 2)) × Fin (H + 2)))
  let admittedCodes := codes.dedup.filter (fun c ↦ decide (AdmissibleCandidateEncoding family c r cap))
  let evaluations : List (MemoizedCandidateEvaluation env B H r cap family) := admittedCodes.map (fun c ↦
    ⟨c, dagWinningTable env B H r cap (family.decode c),
      dagWinningTable_fixed_point env B H r cap (family.decode c)⟩)
  have hCode : ∀ ev ∈ evaluations, ev.code ∈ codes := by
    intro ev hev
    obtain ⟨c, hc, rfl⟩ := List.mem_map.mp hev
    simpa only [List.mem_dedup] using (List.mem_filter.mp hc).1
  have hContains : ∀ c ∈ codes, AdmissibleCandidateEncoding family c r cap →
      ∃ ev ∈ evaluations, ev.code = c := by
    intro c hc ha
    have hadmit : c ∈ admittedCodes :=
      List.mem_filter.mpr ⟨by simpa only [List.mem_dedup] using hc,
        by simpa only [decide_eq_true_eq] using ha⟩
    exact ⟨_, List.mem_map.mpr ⟨c, hadmit, rfl⟩, rfl⟩
  let accepted := fun ev : MemoizedCandidateEvaluation env B H r cap family ↦
    AdmissibleCandidateEncoding family ev.code r cap ∧
      ∀ e ∈ env.E₀, initProdConfig B H (family.decode ev.code) e ∈ ev.table
  letI : DecidablePred accepted := fun ev ↦ by
    letI : DecidablePred (fun e : E ↦ initProdConfig B H (family.decode ev.code) e ∈ ev.table) :=
      fun _ ↦ inferInstance
    dsimp [accepted]
    infer_instance
  by_cases hex : ∃ ev ∈ evaluations, accepted ev
  · let found := firstListWitness accepted evaluations hex
    apply Sum.inl
    exact {
      code := found.val.code
      hCode := List.mem_toFinset.mpr (hCode found.val found.property.1)
      reachGraph := found.val.table
      hInit := found.property.2.2
      hClosed := fun cfg hc ↦ ((found.val.table_fixed cfg).mp hc).2.2
      hSafeNodes := fun cfg hc ↦ ((found.val.table_fixed cfg).mp hc).1
      hTerminalValid := fun cfg hc ↦ ((found.val.table_fixed cfg).mp hc).2.1
      admitted := found.property.2.1 }
  · apply Sum.inr
    intro c
    by_cases ha : AdmissibleCandidateEncoding family c.val r cap
    · let evaluation := firstListWitness (fun ev ↦ ev.code = c.val) evaluations
        (hContains c.val (List.mem_toFinset.mp c.property) ha)
      have hEvalCode : evaluation.val.code = c.val := evaluation.property.2
      have he : ∃ e ∈ initials.dedup, initProdConfig B H (family.decode c.val) e ∉ evaluation.val.table := by
        by_contra hnone
        apply hex ⟨evaluation.val, evaluation.property.1, ?_⟩
        change AdmissibleCandidateEncoding family evaluation.val.code r cap ∧ _
        rw [hEvalCode]
        refine ⟨ha, ?_⟩
        intro e he
        by_contra hnot
        have heList : e ∈ initials.dedup := by
          simpa only [List.mem_dedup] using List.mem_toFinset.mp (hInitials.symm ▸ he)
        exact hnone ⟨e, heList, hnot⟩
      let initial := firstListWitness
        (fun e ↦ initProdConfig B H (family.decode c.val) e ∉ evaluation.val.table) initials.dedup he
      apply FaithfulCandidateRejection.execution
      refine ⟨initial.val, ?_, ?_⟩
      · rw [← hInitials]
        exact List.mem_toFinset.mpr (by simpa only [List.mem_dedup] using initial.property.1)
      · exact extractDAGFailure env B H r cap (family.decode c.val) (successorList c.val)
          (hSuccessors c.val) evaluation.val.table
          (by simpa only [hEvalCode] using evaluation.val.table_fixed) (H + 1)
          (initProdConfig B H (family.decode c.val) initial.val) (by simp [initProdConfig]) initial.property.2
    · exact FaithfulCandidateRejection.admission ha

/-- Sum of the charged slots actually visited by the node evaluator, with the branch-zero
node check retained. This does not charge for an exponentially expanded execution tree. -/
noncomputable def memoizedVerificationWork {E Obs Act Z J : Type*}
    [Fintype E] [Fintype Z] [Fintype J] [DecidableEq E] [DecidableEq Z] [DecidableEq J]
    (env : EnvMonitorModel E Obs Act Z J) (B : J → ℕ) (H : ℕ)
    (P : CandidateProgram Obs Act Z) (C_check : ℕ) : ℕ :=
  ∑ cfg : ProdConfig E Z B H, max 1 (prodSuccessors env B H P cfg).card * C_check

theorem dag_successor_enumeration_length_le {E Obs Act Z J : Type*}
    [Fintype J] [DecidableEq E] [DecidableEq Z] [DecidableEq J]
    (env : EnvMonitorModel E Obs Act Z J) (B : J → ℕ) (H : ℕ)
    (P : CandidateProgram Obs Act Z) (cfg : ProdConfig E Z B H)
    (xs : List (ProdConfig E Z B H)) (hx : xs.toFinset = prodSuccessors env B H P cfg)
    (hnodup : xs.Nodup) : xs.length ≤ env.branchBound := by
  calc
    xs.length = xs.toFinset.card := (List.toFinset_card_of_nodup hnodup).symm
    _ = (prodSuccessors env B H P cfg).card := congrArg Finset.card hx
    _ ≤ env.branchBound := card_prodSuccessors_le env B H P cfg

theorem faithful_memoized_end_to_end_bound_4_1t {E Obs Act Z J : Type*}
    [Fintype E] [Fintype Z] [Fintype J] [DecidableEq E] [DecidableEq Z] [DecidableEq J]
    (env : EnvMonitorModel E Obs Act Z J) (B : J → ℕ)
    {L N_E M H r cap C_check : ℕ} (codes : Finset (BinaryProgramCode L))
    (family : FaithfulCodeFamily (BinaryProgramCode L) Obs Act Z)
    (hE : Fintype.card E = N_E)
    (hAdmit : ∀ c ∈ codes, AdmissibleCandidateEncoding family c r cap)
    (hMutable : ∀ c ∈ codes, (family.decode c).mutableBits ≤ M) :
    (∑ c ∈ codes, memoizedVerificationWork env B H (family.decode c) C_check) ≤
      (2 ^ (L + 1) - 1) *
        (N_E * 2 ^ M * (H + 2) * (∏ j, (B j + 2)) * max 1 env.branchBound * C_check) := by
  let nodeBound := N_E * 2 ^ M * (H + 2) * (∏ j, (B j + 2)) * max 1 env.branchBound * C_check
  have heach : ∀ c ∈ codes, memoizedVerificationWork env B H (family.decode c) C_check ≤ nodeBound := by
    intro c hc
    have hz := (hAdmit c hc).1.trans (Nat.pow_le_pow_right (by decide) (hMutable c hc))
    have hcfg := (synthesis_enumeration_bound_4_1t (H := H) (d := max 1 env.branchBound)
      (C_check := C_check) B codes hE hz).1
    calc
      _ ≤ ∑ _cfg : ProdConfig E Z B H, max 1 env.branchBound * C_check := by
        apply Finset.sum_le_sum
        intro cfg _
        exact Nat.mul_le_mul_right C_check
          (max_le_max le_rfl (card_prodSuccessors_le env B H (family.decode c) cfg))
      _ = Fintype.card (ProdConfig E Z B H) * max 1 env.branchBound * C_check := by
        simp only [Finset.sum_const, Finset.card_univ, smul_eq_mul, Nat.mul_assoc]
      _ ≤ nodeBound := Nat.mul_le_mul_right C_check (Nat.mul_le_mul_right _ hcfg)
  calc
    _ ≤ ∑ _c ∈ codes, nodeBound := Finset.sum_le_sum heach
    _ = codes.card * nodeBound := by simp
    _ ≤ _ := Nat.mul_le_mul_right nodeBound (card_candidatePrograms_lt codes).1

/-- The executable entry filters admission before building tables. The state-capacity premise
of the enumeration bound is derived from admission, for every surviving code. -/
theorem faithful_filtered_end_to_end_bound_4_1t {E Obs Act Z J : Type*}
    [Fintype E] [Fintype Z] [Fintype J] [DecidableEq E] [DecidableEq Z] [DecidableEq J]
    (env : EnvMonitorModel E Obs Act Z J) (B : J → ℕ)
    {L N_E M H r cap C_check : ℕ} (codes : Finset (BinaryProgramCode L))
    (family : FaithfulCodeFamily (BinaryProgramCode L) Obs Act Z)
    (hE : Fintype.card E = N_E)
    (hMutable : ∀ c ∈ codes, AdmissibleCandidateEncoding family c r cap →
      (family.decode c).mutableBits ≤ M) :
    (∑ c ∈ codes.filter (fun c ↦ AdmissibleCandidateEncoding family c r cap),
      memoizedVerificationWork env B H (family.decode c) C_check) ≤
      (2 ^ (L + 1) - 1) *
        (N_E * 2 ^ M * (H + 2) * (∏ j, (B j + 2)) * max 1 env.branchBound * C_check) := by
  apply faithful_memoized_end_to_end_bound_4_1t env B _ family hE
  · intro c hc
    exact (Finset.mem_filter.mp hc).2
  · intro c hc
    exact hMutable c (Finset.mem_filter.mp hc).1 (Finset.mem_filter.mp hc).2

/-! ## Value-only cut enumeration followed by one witness reconstruction -/

/-- The value pass returns only a scalar. Reconstruction is called once, after the winning cut
has been retained. Its correctness premises concern the residual problem, not global optimality. -/
structure CutsetValueThenSingleRecon (Cut Witness : Type*) [Fintype Witness]
    [Nonempty Witness] where
  cost : Cut → Witness → ℝ
  valueOnly : Cut → ℝ
  value_exact : ∀ c, valueOnly c = univInf (cost c)
  reconstruct : Cut → Witness
  reconstruct_exact : ∀ c, cost c (reconstruct c) = valueOnly c

noncomputable def bestCutStreaming {Cut : Type*} (value : Cut → ℝ) : Cut → List Cut → Cut
  | best, [] => best
  | best, c :: rest => bestCutStreaming value (if value c ≤ value best then c else best) rest

theorem bestCutStreaming_min {Cut : Type*} (value : Cut → ℝ) (best : Cut) (rest : List Cut) :
    value (bestCutStreaming value best rest) ≤ value best ∧
      ∀ c ∈ rest, value (bestCutStreaming value best rest) ≤ value c := by
  induction rest generalizing best with
  | nil => exact ⟨le_rfl, by simp⟩
  | cons c rest ih =>
    dsimp only [bestCutStreaming]
    split_ifs with h
    · have hr := ih c
      exact ⟨hr.1.trans h, by
        intro x hx
        rcases List.mem_cons.mp hx with rfl | hx
        · exact hr.1
        · exact hr.2 x hx⟩
    · have hr := ih best
      exact ⟨hr.1, by
        intro x hx
        rcases List.mem_cons.mp hx with rfl | hx
        · exact hr.1.trans (le_of_lt (lt_of_not_ge h))
        · exact hr.2 x hx⟩

theorem cutset_value_then_single_recon_globally_optimal
    {Cut Witness : Type*} [Fintype Witness] [Nonempty Witness]
    (model : CutsetValueThenSingleRecon Cut Witness) (first : Cut) (rest : List Cut)
    (hcover : ∀ c, c = first ∨ c ∈ rest) :
    let winner := bestCutStreaming model.valueOnly first rest
    ∀ c w, model.cost winner (model.reconstruct winner) ≤ model.cost c w := by
  dsimp only
  intro c w
  rw [model.reconstruct_exact]
  have hb := bestCutStreaming_min model.valueOnly first rest
  have hc : model.valueOnly (bestCutStreaming model.valueOnly first rest) ≤ model.valueOnly c := by
    rcases hcover c with rfl | hc
    · exact hb.1
    · exact hb.2 c hc
  exact hc.trans (by rw [model.value_exact]; exact univInf_le _ w)

structure CutsetValueAccumulator (Cut : Type*) where
  winningCut : Cut
  bestValue : ℝ

/-- Unlike comparing `value current` with `value best` at every step, this operational scan
retains the best scalar. Each incoming cut causes exactly one value-only evaluation. -/
noncomputable def scanCutValues {Cut : Type*} (value : Cut → ℝ) :
    CutsetValueAccumulator Cut → List Cut → CutsetValueAccumulator Cut × ℕ
  | acc, [] => (acc, 0)
  | acc, c :: rest =>
    let currentValue := value c
    let next := if currentValue ≤ acc.bestValue then ⟨c, currentValue⟩ else acc
    let result := scanCutValues value next rest
    (result.1, result.2 + 1)

theorem scanCutValues_value_calls {Cut : Type*} (value : Cut → ℝ)
    (acc : CutsetValueAccumulator Cut) (rest : List Cut) :
    (scanCutValues value acc rest).2 = rest.length := by
  induction rest generalizing acc with
  | nil => rfl
  | cons c rest ih =>
    simp only [scanCutValues, List.length_cons]
    exact congrArg (· + 1) (ih _)

theorem scanCutValues_winner {Cut : Type*} (value : Cut → ℝ)
    (first : Cut) (rest : List Cut) :
    (scanCutValues value ⟨first, value first⟩ rest).1.winningCut =
      bestCutStreaming value first rest ∧
    (scanCutValues value ⟨first, value first⟩ rest).1.bestValue =
      value (bestCutStreaming value first rest) := by
  induction rest generalizing first with
  | nil => exact ⟨rfl, rfl⟩
  | cons c rest ih =>
    simp only [scanCutValues, bestCutStreaming]
    split_ifs with h
    · exact ih c
    · exact ih first

structure CutsetTwoPhaseResult (Cut Witness : Type*) where
  winningCut : Cut
  witness : Witness
  valueCalls : ℕ
  reconstructionCalls : ℕ

noncomputable def CutsetValueThenSingleRecon.run {Cut Witness : Type*} [Fintype Witness] [Nonempty Witness]
    (model : CutsetValueThenSingleRecon Cut Witness) (first : Cut) (rest : List Cut) :
    CutsetTwoPhaseResult Cut Witness :=
  let scanned := scanCutValues model.valueOnly ⟨first, model.valueOnly first⟩ rest
  ⟨scanned.1.winningCut, model.reconstruct scanned.1.winningCut, scanned.2 + 1, 1⟩

theorem cutset_operational_two_phase_correct {Cut Witness : Type*}
    [Fintype Witness] [Nonempty Witness] (model : CutsetValueThenSingleRecon Cut Witness)
    (first : Cut) (rest : List Cut) (hcover : ∀ c, c = first ∨ c ∈ rest) :
    (model.run first rest).valueCalls = rest.length + 1 ∧
    (model.run first rest).reconstructionCalls = 1 ∧
    ∀ c w, model.cost (model.run first rest).winningCut (model.run first rest).witness ≤ model.cost c w := by
  refine ⟨?_, rfl, ?_⟩
  · exact congrArg (· + 1) (scanCutValues_value_calls _ _ _)
  · dsimp only [CutsetValueThenSingleRecon.run]
    rw [(scanCutValues_winner model.valueOnly first rest).1]
    exact cutset_value_then_single_recon_globally_optimal model first rest hcover

/-- Counts one value pass per cut and `logN_T` additional reconstruction passes. The value pass
already supplies the root optimum; reconstruction does not repeat that pass. Space counts the
retained winning cut in `C_cut` state registers. Enumeration uses a scalar ordinal cursor. -/
def RefinedTier3CutsetProfile (N_T D_st W c C_cut logN_T N_cl : ℕ) :
    TreewidthCheckpointProfile where
  space := (logN_T + 2) * D_st ^ (W - c + 1) + C_cut
  probes := N_cl * (D_st ^ C_cut + logN_T)
  time := N_T * D_st ^ (W - c + 1) * (D_st ^ C_cut + logN_T)

theorem refined_cutset_two_phase_accounting (N_T D_st W c C_cut logN_T N_cl : ℕ) :
    (RefinedTier3CutsetProfile N_T D_st W c C_cut logN_T N_cl).probes =
      D_st ^ C_cut * N_cl + N_cl * logN_T ∧
    (RefinedTier3CutsetProfile N_T D_st W c C_cut logN_T N_cl).time =
      D_st ^ C_cut * (N_T * D_st ^ (W - c + 1)) +
        (N_T * D_st ^ (W - c + 1)) * logN_T := by
  dsimp [RefinedTier3CutsetProfile]
  constructor <;> ring

/-- A duplicate-free complete cut enumeration makes the operational counts exactly `D^C`
value calls and one reconstruction call. The profile charges `logN_T` residual passes to that
single call, rather than to every enumerated cut. -/
theorem cutset_operational_refined_profile {Witness : Type*} [Fintype Witness] [Nonempty Witness]
    {D_st C_cut : ℕ} (model : CutsetValueThenSingleRecon (Fin C_cut → Fin D_st) Witness)
    (first : Fin C_cut → Fin D_st) (rest : List (Fin C_cut → Fin D_st))
    (hnodup : (first :: rest).Nodup) (hcover : ∀ c, c = first ∨ c ∈ rest)
    (N_T W c logN_T N_cl : ℕ) :
    (model.run first rest).valueCalls = D_st ^ C_cut ∧
    (model.run first rest).reconstructionCalls = 1 ∧
    (RefinedTier3CutsetProfile N_T D_st W c C_cut logN_T N_cl).probes =
      N_cl * ((model.run first rest).valueCalls + logN_T * (model.run first rest).reconstructionCalls) ∧
    (RefinedTier3CutsetProfile N_T D_st W c C_cut logN_T N_cl).time =
      N_T * D_st ^ (W - c + 1) *
        ((model.run first rest).valueCalls + logN_T * (model.run first rest).reconstructionCalls) ∧
    ∀ cut w, model.cost (model.run first rest).winningCut (model.run first rest).witness ≤ model.cost cut w := by
  have he := cutset_operational_two_phase_correct model first rest hcover
  have huniv : (first :: rest).toFinset = (Finset.univ : Finset (Fin C_cut → Fin D_st)) := by
    ext cut
    simp only [List.mem_toFinset, List.mem_cons, Finset.mem_univ, iff_true]
    exact hcover cut
  have hcard : rest.length + 1 = D_st ^ C_cut := by
    calc
      _ = (first :: rest).length := rfl
      _ = (first :: rest).toFinset.card := (List.toFinset_card_of_nodup hnodup).symm
      _ = D_st ^ C_cut := by rw [huniv]; simp
  have hc : (model.run first rest).valueCalls = D_st ^ C_cut := he.1.trans hcard
  refine ⟨hc, he.2.1, ?_, ?_, he.2.2⟩
  · simp only [hc, he.2.1, Nat.mul_one, RefinedTier3CutsetProfile]
  · simp only [hc, he.2.1, Nat.mul_one, RefinedTier3CutsetProfile]

/-- A reverse *time* hierarchy additionally needs the explicit residual-work tradeoff condition.
Cut-register headroom alone implies the space hierarchy, not a time hierarchy. -/
theorem refined_three_tier_space_probe_time_hierarchy
    {N_T D_st W c C_cut logN_T N_cl A_star : ℕ}
    (hD : 2 ≤ D_st) (hc : c ≤ W) (hLog : logN_T + 2 < N_T)
    (hCl : 0 < N_cl) (hCut : 2 ≤ D_st ^ C_cut) (hA : A_star ≤ N_cl)
    (hHeadroom : C_cut < (D_st ^ c - 1) * (logN_T + 2) * D_st ^ (W - c + 1))
    (hTime12 : (W + 1) * (1 + A_star * logN_T) ≤
      N_T * D_st ^ (W + 1) * (logN_T + 1))
    (hTime23 : D_st ^ c * (logN_T + 1) ≤ D_st ^ C_cut + logN_T) :
    let t1 := tier1FullDPProfile N_T D_st W logN_T A_star
    let t2 := tier2StreamingDivideConquerProfile N_T D_st W logN_T N_cl
    let t3 := RefinedTier3CutsetProfile N_T D_st W c C_cut logN_T N_cl
    t3.space < t2.space ∧ t2.space < t1.space ∧
      t1.probes ≤ t2.probes ∧ t2.probes < t3.probes ∧
      t1.time ≤ t2.time ∧ t2.time ≤ t3.time := by
  dsimp [tier1FullDPProfile, tier2StreamingDivideConquerProfile, RefinedTier3CutsetProfile]
  have hp : 0 < D_st ^ (W + 1) := by positivity
  have hsplit : D_st ^ (W + 1) = D_st ^ c * D_st ^ (W - c + 1) := by
    rw [← pow_add]
    congr 1
    omega
  have hd : 1 ≤ D_st ^ c := Nat.one_le_pow _ _ (by omega)
  have hs : (D_st ^ c - 1) * ((logN_T + 2) * D_st ^ (W - c + 1)) +
      (logN_T + 2) * D_st ^ (W - c + 1) =
      (logN_T + 2) * D_st ^ (W + 1) := by
    rw [hsplit]
    have hh : D_st ^ c - 1 + 1 = D_st ^ c := by omega
    calc
      _ = (D_st ^ c - 1 + 1) * ((logN_T + 2) * D_st ^ (W - c + 1)) := by ring
      _ = _ := by rw [hh]; ring
  refine ⟨?_, Nat.mul_lt_mul_of_pos_right hLog hp, ?_, ?_, hTime12, ?_⟩
  · have hh : C_cut < (D_st ^ c - 1) * ((logN_T + 2) * D_st ^ (W - c + 1)) := by
      simpa only [Nat.mul_assoc] using hHeadroom
    omega
  · exact hA.trans (by nlinarith)
  · exact Nat.mul_lt_mul_of_pos_left (by omega) hCl
  · rw [hsplit]
    have := Nat.mul_le_mul_left (N_T * D_st ^ (W - c + 1)) hTime23
    nlinarith

theorem refined_cutset_strict_savings_over_per_assignment_reconstruction
    {N_T D_st W c C_cut logN_T N_cl : ℕ}
    (hD : 0 < D_st) (hN : 0 < N_T) (hCl : 0 < N_cl)
    (hCuts : 2 ≤ D_st ^ C_cut) (hDepth : 1 ≤ logN_T) :
    let refined := RefinedTier3CutsetProfile N_T D_st W c C_cut logN_T N_cl
    let naive := tier3CutsetConditionedProfile N_T D_st W c C_cut logN_T N_cl
    refined.probes < naive.probes ∧ refined.time < naive.time := by
  have hs : D_st ^ C_cut + logN_T < D_st ^ C_cut * (logN_T + 1) := by nlinarith
  have hw : 0 < D_st ^ (W - c + 1) := pow_pos hD _
  dsimp [RefinedTier3CutsetProfile, tier3CutsetConditionedProfile]
  constructor
  · have := Nat.mul_lt_mul_of_pos_left hs hCl
    nlinarith
  · have := Nat.mul_lt_mul_of_pos_left hs (Nat.mul_pos hN hw)
    nlinarith

theorem cut_register_headroom_does_not_force_time_expansion :
    1 < (2 ^ 2 - 1) * (1 + 2) * 2 ^ (2 - 2 + 1) ∧
    (RefinedTier3CutsetProfile 4 2 2 2 1 1 1).space <
      (tier2StreamingDivideConquerProfile 4 2 2 1 1).space ∧
    (RefinedTier3CutsetProfile 4 2 2 2 1 1 1).time = 24 ∧
    (tier2StreamingDivideConquerProfile 4 2 2 1 1).time = 64 := by
  norm_num [RefinedTier3CutsetProfile, tier2StreamingDivideConquerProfile]

/-- Graph-realizable `c = C_cut = 1` witness (e.g. conditioning a 1-vertex feedback cut on a
treewidth-2 cycle with `D_st = 2, W = 2, c = 1, C_cut = 1, N_T = 8, logN_T = 3, N_cl = 1`):
two-phase Tier 3 is strictly smaller in space (`21 < 40`) AND strictly faster in time (`160 < 256`)
than Tier 2 while respecting `c ≤ C_cut`. -/
theorem cut_register_headroom_graph_realizable_time_saving :
    (1 : ℕ) ≤ 1 ∧
    (RefinedTier3CutsetProfile 8 2 2 1 1 3 1).space = 21 ∧
    (tier2StreamingDivideConquerProfile 8 2 2 3 1).space = 40 ∧
    (RefinedTier3CutsetProfile 8 2 2 1 1 3 1).time = 160 ∧
    (tier2StreamingDivideConquerProfile 8 2 2 3 1).time = 256 := by
  norm_num [RefinedTier3CutsetProfile, tier2StreamingDivideConquerProfile]

/-- Exact checkpoint exchange identities do not assume which side wins the time tradeoff.
The retained cut registers are subtracted only in the space comparison. -/
theorem refined_checkpoint_exchange_relations {N_T D_st W c C_cut logN_T N_cl : ℕ}
    (hc : c ≤ W) :
    let t2 := tier2StreamingDivideConquerProfile N_T D_st W logN_T N_cl
    let t3 := RefinedTier3CutsetProfile N_T D_st W c C_cut logN_T N_cl
    t2.space = D_st ^ c * (t3.space - C_cut) ∧
      t3.probes + N_cl = t2.probes + N_cl * D_st ^ C_cut ∧
      t3.time * D_st ^ c * (logN_T + 1) = t2.time * (D_st ^ C_cut + logN_T) := by
  have hsplit : D_st ^ (W + 1) = D_st ^ c * D_st ^ (W - c + 1) := by
    rw [← pow_add]
    congr 1
    omega
  dsimp [tier2StreamingDivideConquerProfile, RefinedTier3CutsetProfile]
  simp only [Nat.add_sub_cancel, hsplit]
  exact ⟨by ring, by ring, by ring⟩

/-! ## Raw proof menus: capacity/live filtering and the physical offline invariant -/

/-- The minimum proof size applies to all offered proofs. Oversized and withdrawn alternatives
may coexist with at least one live capacity-feasible alternative. -/
structure AdmissibleConjunctiveMenuStream {Clause : Type*} [DecidableEq Clause] {T : ℕ}
    (m s_min h k : ℕ) (stream : Fin T → ProofMenuEvent Clause) : Prop where
  hm : 1 ≤ m
  hs_min : 1 ≤ s_min
  hsh : s_min ≤ h
  hhk : h ≤ k
  hMenus : ∀ (t : Fin T) (M : List (Finset Clause)), stream t = .menu M →
    M.length ≤ m ∧ (∀ P ∈ M, s_min ≤ P.card) ∧
      ∃ P ∈ M, P.card ≤ h ∧ Disjoint P (cumInvalidatedClauses stream t.val)

def filterAdmissibleProofs {Clause : Type*} [DecidableEq Clause]
    (s_min h : ℕ) (inv : Finset Clause) (M : List (Finset Clause)) : List (Finset Clause) :=
  M.filter (fun P ↦ decide (s_min ≤ P.card ∧ P.card ≤ h ∧ Disjoint P inv))

theorem mem_filterAdmissibleProofs {Clause : Type*} [DecidableEq Clause]
    (s_min h : ℕ) (inv P : Finset Clause) (M : List (Finset Clause)) :
    P ∈ filterAdmissibleProofs s_min h inv M ↔
      P ∈ M ∧ s_min ≤ P.card ∧ P.card ≤ h ∧ Disjoint P inv := by
  simp [filterAdmissibleProofs]

def filterAdmissibleMenuStream {Clause : Type*} [DecidableEq Clause] {T : ℕ}
    (s_min h : ℕ) (stream : Fin T → ProofMenuEvent Clause) (t : Fin T) : ProofMenuEvent Clause :=
  match stream t with
  | .menu M => .menu (filterAdmissibleProofs s_min h (cumInvalidatedClauses stream t.val) M)
  | .revision inv => .revision inv

theorem filterAdmissibleMenuStream_invalidations {Clause : Type*} [DecidableEq Clause] {T : ℕ}
    (s_min h : ℕ) (stream : Fin T → ProofMenuEvent Clause) (n : ℕ) :
    cumInvalidatedClauses (filterAdmissibleMenuStream s_min h stream) n =
      cumInvalidatedClauses stream n := by
  induction n with
  | zero => rfl
  | succ n ih =>
    simp only [cumInvalidatedClauses]
    split_ifs with hn
    · cases he : stream ⟨n, hn⟩ <;> simp [filterAdmissibleMenuStream, he, ih]
    · exact ih

theorem filterAdmissibleMenuStream_revisions {Clause : Type*} [DecidableEq Clause] {T : ℕ}
    (s_min h : ℕ) (stream : Fin T → ProofMenuEvent Clause) :
    streamRevisionCount (filterAdmissibleMenuStream s_min h stream) = streamRevisionCount stream := by
  unfold streamRevisionCount
  congr 1
  ext t
  simp only [Finset.mem_filter, Finset.mem_univ, true_and]
  cases he : stream t <;> simp [filterAdmissibleMenuStream, he, isRevisionEvent]

theorem admissible_filter_is_valid {Clause : Type*} [DecidableEq Clause] {T m s_min h k : ℕ}
    {stream : Fin T → ProofMenuEvent Clause}
    (hs : AdmissibleConjunctiveMenuStream m s_min h k stream) :
    ValidConjunctiveMenuStream m s_min h k (filterAdmissibleMenuStream s_min h stream) := by
  refine ⟨hs.hm, hs.hs_min, hs.hsh, hs.hhk, ?_⟩
  intro t M he
  cases hraw : stream t with
  | revision inv => simp [filterAdmissibleMenuStream, hraw] at he
  | menu raw =>
    have heq : filterAdmissibleProofs s_min h (cumInvalidatedClauses stream t.val) raw = M := by
      simpa only [filterAdmissibleMenuStream, hraw, ProofMenuEvent.menu.injEq] using he
    subst M
    obtain ⟨hlen, hmin, P, hP, hcap, hlive⟩ := hs.hMenus t raw hraw
    have hmem : P ∈ filterAdmissibleProofs s_min h (cumInvalidatedClauses stream t.val) raw :=
      (mem_filterAdmissibleProofs _ _ _ _ _).mpr ⟨hP, hmin P hP, hcap, hlive⟩
    refine ⟨?_, (List.length_filter_le _ _).trans hlen, ?_⟩
    · have := List.length_pos_of_mem hmem
      omega
    · intro Q hQ
      have hp := (mem_filterAdmissibleProofs _ _ _ _ _).mp hQ
      rw [filterAdmissibleMenuStream_invalidations]
      exact hp.2

theorem filtered_menu_service_implies_raw_service {Clause : Type*} [DecidableEq Clause]
    (s_min h : ℕ) (inv C : Finset Clause) (M : List (Finset Clause)) :
    (∃ P ∈ filterAdmissibleProofs s_min h inv M, P ⊆ C) → ∃ P ∈ M, P ⊆ C := by
  rintro ⟨P, hp, hsub⟩
  exact ⟨P, ((mem_filterAdmissibleProofs _ _ _ _ _).mp hp).1, hsub⟩

/-- Revision-drop alone does not forbid later reloading withdrawn data. This extension carries
the physical invariant needed to compare legal online and offline evidence caches. -/
structure LiveOfflineJointCacheExec {Clause : Type*} [DecidableEq Clause] {T : ℕ}
    (h : ℕ) (stream : Fin T → ProofMenuEvent Clause) extends OfflineJointCacheExec h stream where
  hLive : ∀ i : Fin (T + 1), Disjoint (cache i) (cumInvalidatedClauses stream i.val)

def LiveOfflineJointCacheExec.filterMenus {Clause : Type*} [DecidableEq Clause]
    {T m s_min h k : ℕ} {stream : Fin T → ProofMenuEvent Clause}
    (opt : LiveOfflineJointCacheExec h stream)
    (hs : AdmissibleConjunctiveMenuStream m s_min h k stream) :
    OfflineJointCacheExec h (filterAdmissibleMenuStream s_min h stream) where
  cache := opt.cache
  hInit := opt.hInit
  hCap := opt.hCap
  hServe := by
    intro t M he
    cases hraw : stream t with
    | revision inv => simp [filterAdmissibleMenuStream, hraw] at he
    | menu raw =>
      have heq : filterAdmissibleProofs s_min h (cumInvalidatedClauses stream t.val) raw = M := by
        simpa only [filterAdmissibleMenuStream, hraw, ProofMenuEvent.menu.injEq] using he
      subst M
      obtain ⟨P, hp, hsub⟩ := opt.hServe t raw hraw
      have hcap : P.card ≤ h := (Finset.card_le_card hsub).trans (opt.hCap t.succ)
      have hinv : cumInvalidatedClauses stream (t.val + 1) =
          cumInvalidatedClauses stream t.val := by
        simp [cumInvalidatedClauses, t.isLt, hraw]
      have hlive : Disjoint P (cumInvalidatedClauses stream t.val) := by
        have hl := opt.hLive t.succ
        rw [Fin.val_succ, hinv] at hl
        exact Finset.disjoint_left.mpr fun x hx hi ↦ (Finset.disjoint_left.mp hl) (hsub hx) hi
      exact ⟨P, (mem_filterAdmissibleProofs _ _ _ _ _).mpr
        ⟨hp, (hs.hMenus t raw hraw).2.1 P hp, hcap, hlive⟩, hsub⟩
  hRevDrop := by
    intro t inv he
    cases hraw : stream t with
    | menu raw => simp [filterAdmissibleMenuStream, hraw] at he
    | revision rawInv =>
      have heq : rawInv = inv := by
        simpa only [filterAdmissibleMenuStream, hraw, ProofMenuEvent.revision.injEq] using he
      subst inv
      exact opt.hRevDrop t rawInv hraw

theorem filterMenus_preserves_caches_and_loads {Clause : Type*} [DecidableEq Clause]
    {T m s_min h k : ℕ} {stream : Fin T → ProofMenuEvent Clause}
    (opt : LiveOfflineJointCacheExec h stream)
    (hs : AdmissibleConjunctiveMenuStream m s_min h k stream) :
    (opt.filterMenus hs).cache = opt.cache ∧
      (opt.filterMenus hs).totalLoads = opt.toOfflineJointCacheExec.totalLoads := ⟨rfl, rfl⟩

theorem algUnionSurv_admissible_competitive_bound_4_1x
    {Clause : Type*} [DecidableEq Clause] {T m s_min h k : ℕ}
    {stream : Fin T → ProofMenuEvent Clause}
    (hs : AdmissibleConjunctiveMenuStream m s_min h k stream)
    (opt : LiveOfflineJointCacheExec h stream) :
    let filtered := filterAdmissibleMenuStream s_min h stream
    (∀ (t : Fin T) (M : List (Finset Clause)), stream t = .menu M →
      (runAlgUnionSurvPrefix m h filtered (t.val + 1) t.isLt).cache.card ≤ k ∧
      Disjoint (runAlgUnionSurvPrefix m h filtered (t.val + 1) t.isLt).cache
        (cumInvalidatedClauses stream (t.val + 1)) ∧
      ∃ P ∈ M, P ⊆ (runAlgUnionSurvPrefix m h filtered (t.val + 1) t.isLt).cache) ∧
    (runAlgUnionSurv m h filtered).totalLoads ≤
      h * (∑ d ∈ Finset.Icc 1 (h - s_min + 1), m ^ d) *
        (opt.toOfflineJointCacheExec.totalLoads + streamRevisionCount stream) := by
  dsimp only
  have hb := algUnionSurv_competitive_bound_4_1x (admissible_filter_is_valid hs) (opt.filterMenus hs)
  constructor
  · intro t M he
    have hf : filterAdmissibleMenuStream s_min h stream t =
        .menu (filterAdmissibleProofs s_min h (cumInvalidatedClauses stream t.val) M) := by
      simp [filterAdmissibleMenuStream, he]
    have hp := hb.1 t _ hf
    refine ⟨hp.1, ?_, filtered_menu_service_implies_raw_service _ _ _ _ _ hp.2.2⟩
    simpa only [filterAdmissibleMenuStream_invalidations] using hp.2.1
  · have hm := hb.2.2.2.2
    rw [filterAdmissibleMenuStream_revisions, (filterMenus_preserves_caches_and_loads opt hs).2] at hm
    exact hm

/-- The raw menu is admissible at capacity one but not valid until the oversized alternative
is removed. This is a strict extension of the old stream domain. -/
theorem oversized_raw_menu_separates_admissible_and_valid :
    AdmissibleConjunctiveMenuStream 2 1 1 1
      (fun _ : Fin 1 ↦ ProofMenuEvent.menu ([{0}, {1, 2, 3}] : List (Finset ℕ))) ∧
    ¬ ValidConjunctiveMenuStream 2 1 1 1
      (fun _ : Fin 1 ↦ ProofMenuEvent.menu ([{0}, {1, 2, 3}] : List (Finset ℕ))) := by
  constructor
  · refine ⟨by omega, by omega, by omega, by omega, ?_⟩
    intro t M he
    have ht : t = 0 := Subsingleton.elim _ _
    subst t
    cases he
    norm_num [cumInvalidatedClauses]
  · intro hs
    have hp := (hs.hMenus 0 [{0}, {1, 2, 3}] rfl).2.2 {1, 2, 3} (by simp)
    norm_num at hp

def withdrawnReloadStream (t : Fin 2) : ProofMenuEvent ℕ :=
  if t.val = 0 then .revision {0} else .menu [{0}, {1}]

def withdrawnReloadCache (i : Fin 3) : Finset ℕ := if i.val = 2 then {0} else ∅

/-- The legacy execution can reload clause zero immediately after it was withdrawn. -/
def withdrawnReloadLegacyExec : OfflineJointCacheExec 1 withdrawnReloadStream where
  cache := withdrawnReloadCache
  hInit := by simp [withdrawnReloadCache]
  hCap := by intro i; unfold withdrawnReloadCache; split <;> simp
  hServe := by
    intro t M he
    by_cases ht : t.val = 0
    · simp [withdrawnReloadStream, ht] at he
    · have ht1 : t.val = 1 := by omega
      have heq : ([{0}, {1}] : List (Finset ℕ)) = M := by
        simpa only [withdrawnReloadStream, ite_eq_right ht, ProofMenuEvent.menu.injEq] using he
      subst M
      exact ⟨{0}, by simp, by simp [withdrawnReloadCache, Fin.val_succ, ht1]⟩
  hRevDrop := by
    intro t inv he
    by_cases ht : t.val = 0
    · have heq : ({0} : Finset ℕ) = inv := by
        simpa only [withdrawnReloadStream, ite_eq_left ht, ProofMenuEvent.revision.injEq] using he
      subst inv
      simp [withdrawnReloadCache, Fin.val_succ, ht]
    · simp [withdrawnReloadStream, ht] at he

theorem withdrawn_reload_legacy_filter_counterexample :
    AdmissibleConjunctiveMenuStream 2 1 1 1 withdrawnReloadStream ∧
    filterAdmissibleProofs 1 1 (cumInvalidatedClauses withdrawnReloadStream 1)
      ([{0}, {1}] : List (Finset ℕ)) = [{1}] ∧
    ¬ ∃ P ∈ filterAdmissibleProofs 1 1 (cumInvalidatedClauses withdrawnReloadStream 1)
      ([{0}, {1}] : List (Finset ℕ)), P ⊆ withdrawnReloadLegacyExec.cache 2 := by
  refine ⟨?_, by decide, by decide⟩
  refine ⟨by omega, by omega, by omega, by omega, ?_⟩
  intro t M he
  by_cases ht : t.val = 0
  · simp [withdrawnReloadStream, ht] at he
  · have ht1 : t.val = 1 := by omega
    have heq : ([{0}, {1}] : List (Finset ℕ)) = M := by
      simpa only [withdrawnReloadStream, ite_eq_right ht, ProofMenuEvent.menu.injEq] using he
    subst M
    refine ⟨by decide, ?_, {1}, by simp, by decide, ?_⟩
    · intro P hp
      rcases List.mem_cons.mp hp with rfl | hp
      · simp
      · have heq : P = {1} := by simpa using hp
        rw [heq]
        simp
    · rw [ht1]
      decide

/-! ## Peak live rational-block storage and one active output block -/

def CauchyRationalBlock.mergeDepth {F : Type*} : CauchyRationalBlock F → ℕ
  | .leaf _ _ => 1
  | .merge l r => max l.mergeDepth r.mergeDepth + 1

/-- DFS live-storage ledger. A leaf may hold its two input words and three coefficient words.
At a merge: the left result survives while the right is evaluated; both child results survive
while denominator, two numerator products and output numerator buffers are allocated. The
`4 * size + 1` buffers use schoolbook multiplication with no hidden recursive scratch. Two words
per active frame are included. External fast multiplication workspace is not assumed here. -/
def CauchyRationalBlock.peakMergeWorkspace {F : Type*} : CauchyRationalBlock F → ℕ
  | .leaf _ _ => 5
  | .merge l r =>
    max l.peakMergeWorkspace
      (max (l.coefficientSlots + r.peakMergeWorkspace)
        (l.coefficientSlots + r.coefficientSlots + 4 * (l.size + r.size) + 1)) + 2

theorem CauchyRationalBlock.mergeDepth_le_size {F : Type*} (tree : CauchyRationalBlock F) :
    tree.mergeDepth ≤ tree.size := by
  induction tree with
  | leaf => simp [mergeDepth, size]
  | merge l r il ir =>
    have hl := l.size_pos
    have hr := r.size_pos
    simp only [mergeDepth, size]
    omega

theorem CauchyRationalBlock.peakMergeWorkspace_le {F : Type*} (tree : CauchyRationalBlock F) :
    tree.peakMergeWorkspace ≤ 8 * tree.size + 2 * tree.mergeDepth := by
  induction tree with
  | leaf => norm_num [peakMergeWorkspace, size, mergeDepth]
  | merge l r il ir =>
    have hl := l.size_pos
    have hr := r.size_pos
    have hdl := Nat.le_max_left l.mergeDepth r.mergeDepth
    have hdr := Nat.le_max_right l.mergeDepth r.mergeDepth
    simp only [peakMergeWorkspace, size, mergeDepth, coefficientSlots_eq]
    omega

theorem CauchyRationalBlock.peakMergeWorkspace_linear {F : Type*}
    (tree : CauchyRationalBlock F) {B : ℕ} (hB : tree.size ≤ B) :
    tree.peakMergeWorkspace ≤ 10 * B := by
  have hp := tree.peakMergeWorkspace_le
  have hd := tree.mergeDepth_le_size
  omega

/-- Index trees keep source identity separate from field values. -/
inductive CauchyIndexBlock (N : ℕ) where
  | leaf (i : Fin N)
  | merge (left right : CauchyIndexBlock N)

namespace CauchyIndexBlock

def size {N : ℕ} : CauchyIndexBlock N → ℕ
  | .leaf _ => 1
  | .merge l r => l.size + r.size

def support {N : ℕ} : CauchyIndexBlock N → Finset (Fin N)
  | .leaf i => {i}
  | .merge l r => l.support ∪ r.support

def NoRepeatedSource {N : ℕ} : CauchyIndexBlock N → Prop
  | .leaf _ => True
  | .merge l r => l.NoRepeatedSource ∧ r.NoRepeatedSource ∧ Disjoint l.support r.support

def Balanced {N : ℕ} : CauchyIndexBlock N → Prop
  | .leaf _ => True
  | .merge l r => l.Balanced ∧ r.Balanced ∧ l.size ≤ r.size + 1 ∧ r.size ≤ l.size + 1

def rational {F : Type*} [Field F] {N : ℕ} (β X : Fin N → F) :
    CauchyIndexBlock N → CauchyRationalBlock F
  | .leaf i => .leaf (-β i) (X i)
  | .merge l r => .merge (l.rational β X) (r.rational β X)

theorem rational_size {F : Type*} [Field F] {N : ℕ} (β X : Fin N → F)
    (tree : CauchyIndexBlock N) : (tree.rational β X).size = tree.size := by
  induction tree with
  | leaf => rfl
  | merge l r il ir => simp only [rational, CauchyRationalBlock.size, size, il, ir]

theorem rational_value_sum {F : Type*} [Field F] {N : ℕ} (β X : Fin N → F)
    (tree : CauchyIndexBlock N) (ht : tree.NoRepeatedSource) (a : F) :
    (tree.rational β X).value a = ∑ i ∈ tree.support, X i / (a - β i) := by
  induction tree with
  | leaf i => simp [rational, support, CauchyRationalBlock.value, sub_eq_add_neg]
  | merge l r il ir =>
    simp only [rational, CauchyRationalBlock.value, support]
    rw [Finset.sum_union ht.2.2, il ht.1, ir ht.2.1]

theorem rational_denominator_ne_zero {F : Type*} [Field F] {N : ℕ}
    (β X : Fin N → F) (tree : CauchyIndexBlock N) (a : F)
    (hsep : ∀ i ∈ tree.support, a ≠ β i) :
    (tree.rational β X).denominator.eval a ≠ 0 := by
  induction tree with
  | leaf i =>
    have hi := hsep i (by simp [support])
    simpa [rational, CauchyRationalBlock.denominator, sub_eq_add_neg] using sub_ne_zero.mpr hi
  | merge l r il ir =>
    simp only [rational, CauchyRationalBlock.denominator, Polynomial.eval_mul]
    exact mul_ne_zero (il (fun i hi ↦ hsep i (Finset.mem_union_left _ hi)))
      (ir (fun i hi ↦ hsep i (Finset.mem_union_right _ hi)))

end CauchyIndexBlock

/-- Both sides have `ceil(N/B)` blocks. Input trees are balanced and source-disjoint. Output
blocks are emitted sequentially: only one block's coordinates and accumulators are resident. -/
structure CauchyStreamingPartition (N B : ℕ) where
  hB : 1 ≤ B
  input : Fin (streamingCauchyPassCount N B) → CauchyIndexBlock N
  inputBalanced : ∀ q, (input q).Balanced
  inputNoRepeat : ∀ q, (input q).NoRepeatedSource
  inputSize : ∀ q, (input q).size ≤ B
  inputDisjoint : ∀ q q', q ≠ q' → Disjoint (input q).support (input q').support
  inputCover : Finset.univ.biUnion (fun q ↦ (input q).support) = Finset.univ
  output : Fin (streamingCauchyPassCount N B) → Finset (Fin N)
  outputSize : ∀ q, (output q).card ≤ B
  outputDisjoint : ∀ q q', q ≠ q' → Disjoint (output q) (output q')
  outputCover : Finset.univ.biUnion output = Finset.univ

/-- The active accumulator is a block vector, padded to exactly `B` slots if desired. The
formula is the result of streaming input blocks into those accumulators; no other output block
is retained. Source and output archives are external, not resident vectors. -/
noncomputable def cauchyActiveOutputBlock {F : Type*} [Field F] {N B : ℕ}
    (partition : CauchyStreamingPartition N B) (α β X : Fin N → F)
    (qOut : Fin (streamingCauchyPassCount N B))
    (j : {i // i ∈ partition.output qOut}) : F :=
  ∑ qIn, ((partition.input qIn).rational β X).numerator.eval (α j.val) /
    ((partition.input qIn).rational β X).denominator.eval (α j.val)

/-- Operational single-block accumulator. Each step reads one input block, adds its rational
evaluation into the same `B` output slots, then releases its coefficient buffers before the
next block. The accumulator type has exactly `B` field-word coordinates. -/
noncomputable def streamCauchyOutputAcc {F : Type*} [Field F] {N B : ℕ}
    (β X : Fin N → F) (αActive : Fin B → F) :
    List (CauchyIndexBlock N) → (Fin B → F) → (Fin B → F)
  | [], outAcc => outAcc
  | tree :: rest, outAcc =>
    streamCauchyOutputAcc β X αActive rest (fun j ↦ outAcc j +
      (tree.rational β X).numerator.eval (αActive j) /
        (tree.rational β X).denominator.eval (αActive j))

theorem streamCauchyOutputAcc_exact {F : Type*} [Field F] {N B : ℕ}
    (β X : Fin N → F) (αActive : Fin B → F) (blocks : List (CauchyIndexBlock N))
    (outAcc : Fin B → F) (j : Fin B) :
    streamCauchyOutputAcc β X αActive blocks outAcc j = outAcc j +
      (blocks.map (fun tree ↦ (tree.rational β X).numerator.eval (αActive j) /
        (tree.rational β X).denominator.eval (αActive j))).sum := by
  induction blocks generalizing outAcc with
  | nil => simp [streamCauchyOutputAcc]
  | cons tree rest ih =>
    simp only [streamCauchyOutputAcc, List.map_cons, List.sum_cons]
    rw [ih]
    exact add_assoc _ _ _

theorem cauchy_single_output_block_exact {F : Type*} [Field F] {N B : ℕ}
    (partition : CauchyStreamingPartition N B) (α β X : Fin N → F)
    (hsep : ∀ i j, α i ≠ β j) (qOut : Fin (streamingCauchyPassCount N B))
    (j : {i // i ∈ partition.output qOut}) :
    cauchyActiveOutputBlock partition α β X qOut j = (cauchyMatrix α β *ᵥ X) j.val := by
  unfold cauchyActiveOutputBlock
  have heach : ∀ qIn, ((partition.input qIn).rational β X).numerator.eval (α j.val) /
      ((partition.input qIn).rational β X).denominator.eval (α j.val) =
        ∑ i ∈ (partition.input qIn).support, X i / (α j.val - β i) := by
    intro qIn
    rw [CauchyRationalBlock.eval_ratio_eq _ _
      (CauchyIndexBlock.rational_denominator_ne_zero β X _ _ (fun i _ ↦ hsep j.val i)),
      CauchyIndexBlock.rational_value_sum β X _ (partition.inputNoRepeat qIn)]
  simp_rw [heach]
  have hsum : (∑ q, ∑ i ∈ (partition.input q).support, X i / (α j.val - β i)) =
      ∑ i : Fin N, X i / (α j.val - β i) := by
    rw [← Finset.sum_biUnion]
    · rw [partition.inputCover]
    · intro q _ q' _ hne
      exact partition.inputDisjoint q q' hne
  rw [hsum]
  simp only [Matrix.mulVec, dotProduct, cauchyMatrix, div_eq_mul_inv, mul_comm]

theorem streamCauchyOutputAcc_partition_exact {F : Type*} [Field F] {N B : ℕ}
    (partition : CauchyStreamingPartition N B) (α β X : Fin N → F)
    (hsep : ∀ i j, α i ≠ β j) (αActive : Fin B → F)
    (slot : Fin B) (i : Fin N) (hslot : αActive slot = α i) :
    streamCauchyOutputAcc β X αActive (List.ofFn partition.input) (fun _ ↦ 0) slot =
      (cauchyMatrix α β *ᵥ X) i := by
  rw [streamCauchyOutputAcc_exact]
  simp only [zero_add, List.map_ofFn, List.sum_ofFn, Function.comp_apply, hslot]
  have hi : i ∈ Finset.univ.biUnion partition.output := by
    rw [partition.outputCover]
    exact Finset.mem_univ i
  obtain ⟨q, _, hq⟩ := Finset.mem_biUnion.mp hi
  exact cauchy_single_output_block_exact partition α β X hsep q ⟨i, hq⟩

/-- All polynomial/product buffers and recursion frames, one output block's coordinates and
accumulators, and four Horner/evaluation words fit in sixteen field/register words per block
element. This bound is stronger than one restricted to balanced trees. -/
theorem cauchy_streaming_peak_resident_words {F : Type*} [Field F] {N B : ℕ}
    (partition : CauchyStreamingPartition N B) (β X : Fin N → F)
    (qIn qOut : Fin (streamingCauchyPassCount N B)) :
    ((partition.input qIn).rational β X).peakMergeWorkspace +
      2 * (partition.output qOut).card + 4 ≤ 16 * B := by
  have hi : ((partition.input qIn).rational β X).size ≤ B := by
    rw [CauchyIndexBlock.rational_size]
    exact partition.inputSize qIn
  have hp := CauchyRationalBlock.peakMergeWorkspace_linear _ hi
  have ho := partition.outputSize qOut
  have hb := partition.hB
  omega

theorem cauchy_padded_output_block_resident_words {F : Type*} [Field F] {N B : ℕ}
    (partition : CauchyStreamingPartition N B) (β X : Fin N → F)
    (qIn : Fin (streamingCauchyPassCount N B)) :
    ((partition.input qIn).rational β X).peakMergeWorkspace + 2 * B + 4 ≤ 16 * B := by
  have hi : ((partition.input qIn).rational β X).size ≤ B := by
    rw [CauchyIndexBlock.rational_size]
    exact partition.inputSize qIn
  have hp := CauchyRationalBlock.peakMergeWorkspace_linear _ hi
  have hb := partition.hB
  omega

theorem cauchy_sqrt_block_space_bound {F : Type*} [Field F] {N B : ℕ}
    (partition : CauchyStreamingPartition N B) (hceilSqrt : B = Nat.sqrt (N - 1) + 1)
    (β X : Fin N → F) (qIn qOut : Fin (streamingCauchyPassCount N B)) :
    ((partition.input qIn).rational β X).peakMergeWorkspace +
      2 * (partition.output qOut).card + 4 ≤ 16 * (Nat.sqrt (N - 1) + 1) := by
  rw [← hceilSqrt]
  exact cauchy_streaming_peak_resident_words partition β X qIn qOut

theorem cauchy_streaming_all_outputs_exact {F : Type*} [Field F] {N B : ℕ}
    (partition : CauchyStreamingPartition N B) (α β X : Fin N → F)
    (hsep : ∀ i j, α i ≠ β j) (i : Fin N) :
    ∃ qOut, ∃ hi : i ∈ partition.output qOut,
      cauchyActiveOutputBlock partition α β X qOut ⟨i, hi⟩ = (cauchyMatrix α β *ᵥ X) i ∧
      ∀ qIn, ((partition.input qIn).rational β X).peakMergeWorkspace +
        2 * (partition.output qOut).card + 4 ≤ 16 * B := by
  have hi : i ∈ Finset.univ.biUnion partition.output := by
    rw [partition.outputCover]
    exact Finset.mem_univ i
  obtain ⟨q, _, hq⟩ := Finset.mem_biUnion.mp hi
  exact ⟨q, hq, cauchy_single_output_block_exact partition α β X hsep q ⟨i, hq⟩,
    fun qIn ↦ cauchy_streaming_peak_resident_words partition β X qIn q⟩

/-! ## Constant-access local stamp guard on the maintained branching state -/

namespace VersionStampedBranchingTree

variable {State : Type*} [Fintype State] [Nonempty State]

structure LocalStampScreenResult (State : Type*) (T : BranchingBagTree) where
  tree : VersionStampedBranchingTree State T
  outside : State → ℝ
  pathNodeInspections : ℕ
  tableRefreshes : ℕ

/-- `addressed` is a bag handle supplied by the addressed cache, rather than obtained by traversing
`bagAt` before the guard. A hit reads only that handle and the global counter. On a miss the
existing pull and a final target lookup each traverse the path, hence `2 * (depth + 1)` node
inspections. The equality between the handle and addressed bag is a proof-only precondition. -/
noncomputable def screenWithLocalStampFastPath {T : BranchingBagTree}
    (tree : VersionStampedBranchingTree State T) (g : ℕ) (O : State → ℝ)
    (v : BranchingBagAddress T) (addressed : VersionStampedBag State) : LocalStampScreenResult State T :=
  if addressed.outStamp = some (g - addressed.updSub) then
    ⟨tree, addressed.outTab, 0, 0⟩
  else
    let pulled := tree.pullRootToBag g O v
    ⟨pulled.1, (pulled.1.bagAt v).outTab, 2 * (v.depth + 1), pulled.2⟩

theorem local_stamp_hit_exact_without_ancestor_freshness {T : BranchingBagTree}
    {tree : VersionStampedBranchingTree State T} {g : ℕ} {O : State → ℝ}
    (h : tree.Valid g O) (v : BranchingBagAddress T) (addressed : VersionStampedBag State)
    (hlocal : addressed = tree.bagAt v) (hstamp : addressed.outStamp = some (g - addressed.updSub)) :
    (tree.screenWithLocalStampFastPath g O v addressed).outside = tree.trueOutTab O v ∧
    (tree.screenWithLocalStampFastPath g O v addressed).pathNodeInspections = 0 ∧
    (tree.screenWithLocalStampFastPath g O v addressed).tableRefreshes = 0 ∧
    (tree.screenWithLocalStampFastPath g O v addressed).tree = tree := by
  subst addressed
  simp only [screenWithLocalStampFastPath, ite_eq_left hstamp]
  exact ⟨version_invariant h v hstamp, True.intro, True.intro, True.intro⟩

theorem local_stamp_screen_correct_and_cost {T : BranchingBagTree}
    {tree : VersionStampedBranchingTree State T} {g : ℕ} {O : State → ℝ}
    (h : tree.Valid g O) (v : BranchingBagAddress T) (addressed : VersionStampedBag State)
    (hlocal : addressed = tree.bagAt v) :
    let result := tree.screenWithLocalStampFastPath g O v addressed
    result.tree.Valid g O ∧ result.outside = tree.trueOutTab O v ∧
      result.pathNodeInspections ≤ 2 * (v.depth + 1) ∧ result.tableRefreshes ≤ v.depth + 1 := by
  dsimp only
  by_cases hs : addressed.outStamp = some (g - addressed.updSub)
  · simp only [screenWithLocalStampFastPath, ite_eq_left hs]
    subst addressed
    exact ⟨h, version_invariant h v hs, Nat.zero_le _, Nat.zero_le _⟩
  · simp only [screenWithLocalStampFastPath, ite_eq_right hs]
    have hp := pullRootToBag_correct tree h v
    have hc := pullRootToBag_core tree g O v
    refine ⟨hp.1, (version_invariant hp.1 v hp.2.1).trans (hc.trueOutTab O v), le_rfl, ?_⟩
    have hr : refreshCount g tree.rootBag ≤ 1 := by unfold refreshCount; split <;> omega
    exact hp.2.2.trans (by omega)

theorem local_stamp_screen_candidate_exact {T : BranchingBagTree}
    {tree : VersionStampedBranchingTree State T} {g : ℕ} {O : State → ℝ}
    (h : tree.Valid g O) (v : BranchingBagAddress T) (addressed : VersionStampedBag State)
    (hlocal : addressed = tree.bagAt v) (F' : State → ℝ) :
    let result := tree.screenWithLocalStampFastPath g O v addressed
    univInf (fun a ↦ tree.cachedCandidateInside v F' a + result.outside a) =
      (tree.replaceLocal v F').trueGlobalTreeOpt O := by
  dsimp only
  rw [(local_stamp_screen_correct_and_cost h v addressed hlocal).2.1,
    cachedCandidateInside_correct tree h, hypothetical_global_opt_reroot]

theorem Valid.bag_sub_le_global {T : BranchingBagTree} {tree : VersionStampedBranchingTree State T}
    {g : ℕ} {O : State → ℝ} (h : tree.Valid g O) (v : BranchingBagAddress T) :
    (tree.bagAt v).updSub ≤ g := by
  induction tree generalizing O with
  | leaf => cases v; exact h.1
  | branch b l r il ir =>
    cases v with
    | root => exact h.1.1
    | left v => exact il h.2.1 v
    | right v => exact ir h.2.2 v

/-- Since stamps never change during commits, a stamp that still matches after a commit suffix
certifies that the suffix contained zero outside updates. This holds after any prior refresh,
not only after initialization, and does not require any ancestor stamp to match. -/
theorem matching_local_stamp_implies_no_outside_updates {T : BranchingBagTree}
    {tree : VersionStampedBranchingTree State T} {g : ℕ} {O : State → ℝ}
    (h : tree.Valid g O) (v : BranchingBagAddress T)
    (updates : List (BranchingBagAddress T × (State → ℝ)))
    (hbefore : (tree.bagAt v).outStamp = some (g - (tree.bagAt v).updSub))
    (hafter : ((tree.commitSequence updates).bagAt v).outStamp =
      some (g + updates.length - ((tree.commitSequence updates).bagAt v).updSub)) :
    (updates.filter (fun update ↦ !(v.ancestor update.1))).length = 0 := by
  have hc := commitSequence_stamps_and_counters tree updates v
  have hsub := h.bag_sub_le_global v
  rw [hc.1, hbefore, hc.2] at hafter
  have heq := Option.some.inj hafter
  have hpartition : ∀ us : List (BranchingBagAddress T × (State → ℝ)),
      (us.filter (fun update ↦ v.ancestor update.1)).length +
      (us.filter (fun update ↦ !(v.ancestor update.1))).length = us.length := by
    intro us
    induction us with
    | nil => rfl
    | cons update rest ih =>
      cases he : v.ancestor update.1 <;> simp [he] at ih ⊢ <;> omega
  have hp := hpartition updates
  omega

end VersionStampedBranchingTree

/-! ## Extended-real branching factors: infeasibility is a value, not a finite penalty -/

noncomputable def univInfTop {α : Type*} [Fintype α] [Nonempty α]
    (f : α → WithTop ℝ) : WithTop ℝ := Finset.univ.inf' Finset.univ_nonempty f

theorem univInfTop_le {α : Type*} [Fintype α] [Nonempty α]
    (f : α → WithTop ℝ) (a : α) : univInfTop f ≤ f a :=
  Finset.inf'_le f (Finset.mem_univ a)

theorem le_univInfTop {α : Type*} [Fintype α] [Nonempty α]
    (f : α → WithTop ℝ) {c : WithTop ℝ} (h : ∀ a, c ≤ f a) : c ≤ univInfTop f :=
  Finset.le_inf' Finset.univ_nonempty f (fun a _ ↦ h a)

theorem univInfTop_attained {α : Type*} [Fintype α] [Nonempty α]
    (f : α → WithTop ℝ) : ∃ a, univInfTop f = f a := by
  obtain ⟨a, _, ha⟩ := Finset.exists_mem_eq_inf' Finset.univ_nonempty f
  exact ⟨a, ha⟩

theorem univInfTop_eq_top_iff {α : Type*} [Fintype α] [Nonempty α]
    (f : α → WithTop ℝ) : univInfTop f = ⊤ ↔ ∀ a, f a = ⊤ := by
  constructor
  · intro h a
    apply top_le_iff.mp
    rw [← h]
    exact univInfTop_le f a
  · intro h
    obtain ⟨a, ha⟩ := univInfTop_attained f
    exact ha.trans (h a)

structure WithTopBranchingBag (State : Type*) where
  localCost : State → WithTop ℝ
  edge : State → State → WithTop ℝ

inductive WithTopBranchingTree (State : Type*) : BranchingBagTree → Type _ where
  | leaf (bag : WithTopBranchingBag State) : WithTopBranchingTree State .leaf
  | branch {L R : BranchingBagTree} (bag : WithTopBranchingBag State)
      (left : WithTopBranchingTree State L) (right : WithTopBranchingTree State R) :
      WithTopBranchingTree State (.branch L R)

namespace WithTopBranchingTree

open VersionStampedBranchingTree (Configuration configurationRoot)

variable {State : Type*} [Fintype State] [Nonempty State]

def rootBag {T : BranchingBagTree} : WithTopBranchingTree State T → WithTopBranchingBag State
  | .leaf b => b
  | .branch b _ _ => b

noncomputable def inTab {T : BranchingBagTree} : WithTopBranchingTree State T → State → WithTop ℝ
  | .leaf b => b.localCost
  | .branch b l r => fun a ↦ b.localCost a +
    univInfTop (fun z ↦ l.inTab z + l.rootBag.edge a z) +
    univInfTop (fun z ↦ r.inTab z + r.rootBag.edge a z)

noncomputable def msgUp {T : BranchingBagTree} (tree : WithTopBranchingTree State T)
    (a : State) : WithTop ℝ := univInfTop (fun z ↦ tree.inTab z + tree.rootBag.edge a z)

noncomputable def childOutside (O localTable sibling : State → WithTop ℝ)
    (edge : State → State → WithTop ℝ) (a : State) : WithTop ℝ :=
  univInfTop (fun z ↦ O z + localTable z + sibling z + edge z a)

noncomputable def outTab {T : BranchingBagTree} (tree : WithTopBranchingTree State T)
    (O : State → WithTop ℝ) : BranchingBagAddress T → State → WithTop ℝ
  | .root => O
  | .left v => match tree with
    | .branch b l r => l.outTab (childOutside O b.localCost r.msgUp l.rootBag.edge) v
  | .right v => match tree with
    | .branch b l r => r.outTab (childOutside O b.localCost l.msgUp r.rootBag.edge) v

noncomputable def globalOpt {T : BranchingBagTree} (tree : WithTopBranchingTree State T)
    (O : State → WithTop ℝ) : WithTop ℝ := univInfTop (fun a ↦ tree.inTab a + O a)

def evalGlobalWithTop {T : BranchingBagTree} (tree : WithTopBranchingTree State T) :
    Configuration State T → WithTop ℝ :=
  match tree with
  | .leaf b => b.localCost
  | .branch b l r => fun x ↦ b.localCost x.1 +
    (l.evalGlobalWithTop x.2.1 + l.rootBag.edge x.1 (configurationRoot x.2.1)) +
    (r.evalGlobalWithTop x.2.2 + r.rootBag.edge x.1 (configurationRoot x.2.2))

theorem inTab_le_assignment {T : BranchingBagTree} (tree : WithTopBranchingTree State T)
    (x : Configuration State T) : tree.inTab (configurationRoot x) ≤ tree.evalGlobalWithTop x := by
  induction tree with
  | leaf => exact le_rfl
  | branch b l r il ir =>
    have hl := (univInfTop_le (fun z ↦ l.inTab z + l.rootBag.edge x.1 z)
      (configurationRoot x.2.1)).trans (add_le_add (il x.2.1) le_rfl)
    have hr := (univInfTop_le (fun z ↦ r.inTab z + r.rootBag.edge x.1 z)
      (configurationRoot x.2.2)).trans (add_le_add (ir x.2.2) le_rfl)
    exact add_le_add (add_le_add le_rfl hl) hr

theorem inTab_attained {T : BranchingBagTree} (tree : WithTopBranchingTree State T) (a : State) :
    ∃ x : Configuration State T, configurationRoot x = a ∧ tree.evalGlobalWithTop x = tree.inTab a := by
  induction tree generalizing a with
  | leaf => exact ⟨a, rfl, rfl⟩
  | branch b l r il ir =>
    obtain ⟨z, hz⟩ := univInfTop_attained (fun z ↦ l.inTab z + l.rootBag.edge a z)
    obtain ⟨w, hw⟩ := univInfTop_attained (fun z ↦ r.inTab z + r.rootBag.edge a z)
    obtain ⟨x, hxroot, hx⟩ := il z
    obtain ⟨y, hyroot, hy⟩ := ir w
    refine ⟨(a, x, y), rfl, ?_⟩
    dsimp only [evalGlobalWithTop, inTab]
    rw [hxroot, hyroot, hx, hy, hz, hw]

theorem globalOpt_eq_full_assignment_min {T : BranchingBagTree}
    (tree : WithTopBranchingTree State T) (O : State → WithTop ℝ) :
    tree.globalOpt O = univInfTop
      (fun x : Configuration State T ↦ tree.evalGlobalWithTop x + O (configurationRoot x)) := by
  apply le_antisymm
  · apply le_univInfTop
    intro x
    exact (univInfTop_le (fun a ↦ tree.inTab a + O a) (configurationRoot x)).trans
      (add_le_add (inTab_le_assignment tree x) le_rfl)
  · obtain ⟨a, ha⟩ := univInfTop_attained (fun a ↦ tree.inTab a + O a)
    obtain ⟨x, hxroot, hx⟩ := inTab_attained tree a
    calc
      _ ≤ tree.evalGlobalWithTop x + O (configurationRoot x) := univInfTop_le _ x
      _ = tree.globalOpt O := by rw [hxroot, hx]; exact ha.symm

theorem top_min_exchange (A B : State → WithTop ℝ) (edge : State → State → WithTop ℝ) :
    univInfTop (fun a ↦ A a + univInfTop (fun b ↦ B b + edge a b)) =
      univInfTop (fun b ↦ B b + univInfTop (fun a ↦ A a + edge a b)) := by
  apply le_antisymm
  · apply le_univInfTop
    intro b
    obtain ⟨a, ha⟩ := univInfTop_attained (fun a ↦ A a + edge a b)
    calc
      _ ≤ A a + univInfTop (fun b ↦ B b + edge a b) := univInfTop_le _ a
      _ ≤ A a + (B b + edge a b) := add_le_add le_rfl (univInfTop_le _ b)
      _ = B b + univInfTop (fun a ↦ A a + edge a b) := by rw [ha]; ac_rfl
  · apply le_univInfTop
    intro a
    obtain ⟨b, hb⟩ := univInfTop_attained (fun b ↦ B b + edge a b)
    calc
      _ ≤ B b + univInfTop (fun a ↦ A a + edge a b) := univInfTop_le _ b
      _ ≤ B b + (A a + edge a b) := add_le_add le_rfl (univInfTop_le _ a)
      _ = A a + univInfTop (fun b ↦ B b + edge a b) := by rw [hb]; ac_rfl

theorem globalOpt_left {L R : BranchingBagTree} (b : WithTopBranchingBag State)
    (l : WithTopBranchingTree State L) (r : WithTopBranchingTree State R) (O : State → WithTop ℝ) :
    (WithTopBranchingTree.branch b l r).globalOpt O =
      l.globalOpt (childOutside O b.localCost r.msgUp l.rootBag.edge) := by
  calc
    _ = univInfTop (fun a ↦ (O a + b.localCost a + r.msgUp a) +
        univInfTop (fun z ↦ l.inTab z + l.rootBag.edge a z)) := by
      unfold globalOpt
      apply congrArg univInfTop
      funext a
      dsimp only [inTab, msgUp]
      ac_rfl
    _ = _ := top_min_exchange _ _ _

theorem globalOpt_right {L R : BranchingBagTree} (b : WithTopBranchingBag State)
    (l : WithTopBranchingTree State L) (r : WithTopBranchingTree State R) (O : State → WithTop ℝ) :
    (WithTopBranchingTree.branch b l r).globalOpt O =
      r.globalOpt (childOutside O b.localCost l.msgUp r.rootBag.edge) := by
  calc
    _ = univInfTop (fun a ↦ (O a + b.localCost a + l.msgUp a) +
        univInfTop (fun z ↦ r.inTab z + r.rootBag.edge a z)) := by
      unfold globalOpt
      apply congrArg univInfTop
      funext a
      dsimp only [inTab, msgUp]
      ac_rfl
    _ = _ := top_min_exchange _ _ _

def replaceLocal {T : BranchingBagTree} (tree : WithTopBranchingTree State T)
    (v : BranchingBagAddress T) (F' : State → WithTop ℝ) : WithTopBranchingTree State T :=
  match tree, v with
  | .leaf b, .root => .leaf { b with localCost := F' }
  | .branch b l r, .root => .branch { b with localCost := F' } l r
  | .branch b l r, .left u => .branch b (l.replaceLocal u F') r
  | .branch b l r, .right u => .branch b l (r.replaceLocal u F')

omit [Fintype State] [Nonempty State] in
@[simp] theorem replaceLocal_edge {T : BranchingBagTree} (tree : WithTopBranchingTree State T)
    (v : BranchingBagAddress T) (F' : State → WithTop ℝ) :
    (tree.replaceLocal v F').rootBag.edge = tree.rootBag.edge := by
  cases tree <;> cases v <;> rfl

noncomputable def candidateInside {T : BranchingBagTree} (tree : WithTopBranchingTree State T)
    (v : BranchingBagAddress T) (F' : State → WithTop ℝ) : State → WithTop ℝ :=
  match tree, v with
  | .leaf _, .root => F'
  | .branch _ l r, .root => fun a ↦ F' a + l.msgUp a + r.msgUp a
  | .branch _ l _, .left u => l.candidateInside u F'
  | .branch _ _ r, .right u => r.candidateInside u F'

theorem candidate_reroot_exact {T : BranchingBagTree} (tree : WithTopBranchingTree State T)
    (O : State → WithTop ℝ) (v : BranchingBagAddress T) (F' : State → WithTop ℝ) :
    (tree.replaceLocal v F').globalOpt O =
      univInfTop (fun a ↦ tree.candidateInside v F' a + tree.outTab O v a) := by
  induction tree generalizing O with
  | leaf => cases v; rfl
  | branch b l r il ir =>
    cases v with
    | root => rfl
    | left v =>
      simp only [replaceLocal, globalOpt_left, replaceLocal_edge]
      exact il _ v
    | right v =>
      simp only [replaceLocal, globalOpt_right, replaceLocal_edge]
      exact ir _ v

def finiteConsistentAssignment {T : BranchingBagTree} (tree : WithTopBranchingTree State T)
    (O : State → WithTop ℝ) (x : Configuration State T) : Prop :=
  ∃ c : ℝ, tree.evalGlobalWithTop x + O (configurationRoot x) = (c : WithTop ℝ)

theorem globalOpt_top_iff_no_finite_assignment {T : BranchingBagTree}
    (tree : WithTopBranchingTree State T) (O : State → WithTop ℝ) :
    tree.globalOpt O = ⊤ ↔ ¬ ∃ x, tree.finiteConsistentAssignment O x := by
  rw [globalOpt_eq_full_assignment_min, univInfTop_eq_top_iff]
  constructor
  · rintro hall ⟨x, c, hc⟩
    have hx := hall x
    rw [hc] at hx
    exact WithTop.coe_ne_top hx
  · intro hnone x
    cases he : tree.evalGlobalWithTop x + O (configurationRoot x) with
    | top => rfl
    | coe c => exact False.elim (hnone ⟨x, c, he⟩)

noncomputable def subtreeIn {T : BranchingBagTree} (tree : WithTopBranchingTree State T) :
    BranchingBagAddress T → State → WithTop ℝ
  | .root => tree.inTab
  | .left v => match tree with | .branch _ l _ => l.subtreeIn v
  | .right v => match tree with | .branch _ _ r => r.subtreeIn v

/-- Versioned tables over extended reals, sharing exactly the branching factor model above.
The freshness implication is local and makes no assumption about ancestor cache stamps. -/
structure StampedTables {T : BranchingBagTree} (tree : WithTopBranchingTree State T)
    (O : State → WithTop ℝ) where
  updGlobal : ℕ
  updSub : BranchingBagAddress T → ℕ
  inCache : BranchingBagAddress T → State → WithTop ℝ
  outCache : BranchingBagAddress T → State → WithTop ℝ
  outStamp : BranchingBagAddress T → Option ℕ
  inExact : ∀ v, inCache v = tree.subtreeIn v
  sub_le : ∀ v, updSub v ≤ updGlobal
  stamp_le : ∀ v k, outStamp v = some k → k ≤ updGlobal - updSub v
  outExact : ∀ v, outStamp v = some (updGlobal - updSub v) → outCache v = tree.outTab O v

noncomputable def initialTables {T : BranchingBagTree} (tree : WithTopBranchingTree State T)
    (O : State → WithTop ℝ) : tree.StampedTables O where
  updGlobal := 0
  updSub := fun _ ↦ 0
  inCache := tree.subtreeIn
  outCache := tree.outTab O
  outStamp := fun _ ↦ some 0
  inExact := fun _ ↦ rfl
  sub_le := fun _ ↦ le_rfl
  stamp_le := by intro v k hk; have he := Option.some.inj hk; omega
  outExact := fun _ _ ↦ rfl

/-- Refreshing a single addressed outside table handles finite optima and `⊤` uniformly. -/
noncomputable def pulledOutside {T : BranchingBagTree} {tree : WithTopBranchingTree State T}
    {O : State → WithTop ℝ} (s : tree.StampedTables O) (v : BranchingBagAddress T) : State → WithTop ℝ :=
  if s.outStamp v = some (s.updGlobal - s.updSub v) then s.outCache v else tree.outTab O v

theorem pulledOutside_exact {T : BranchingBagTree} {tree : WithTopBranchingTree State T}
    {O : State → WithTop ℝ} (s : tree.StampedTables O) (v : BranchingBagAddress T) :
    pulledOutside s v = tree.outTab O v := by
  unfold pulledOutside
  split_ifs with hs
  · exact s.outExact v hs
  · rfl

noncomputable def pulledCandidateOpt {T : BranchingBagTree} {tree : WithTopBranchingTree State T}
    {O : State → WithTop ℝ} (s : tree.StampedTables O)
    (v : BranchingBagAddress T) (F' : State → WithTop ℝ) : WithTop ℝ :=
  univInfTop (fun a ↦ tree.candidateInside v F' a + pulledOutside s v a)

theorem pulledCandidateOpt_exact_and_top_iff {T : BranchingBagTree}
    {tree : WithTopBranchingTree State T} {O : State → WithTop ℝ}
    (s : tree.StampedTables O) (v : BranchingBagAddress T) (F' : State → WithTop ℝ) :
    pulledCandidateOpt s v F' = (tree.replaceLocal v F').globalOpt O ∧
      (pulledCandidateOpt s v F' = ⊤ ↔
        ¬ ∃ x, (tree.replaceLocal v F').finiteConsistentAssignment O x) := by
  have he : pulledCandidateOpt s v F' = (tree.replaceLocal v F').globalOpt O := by
    unfold pulledCandidateOpt
    rw [pulledOutside_exact, candidate_reroot_exact]
  exact ⟨he, by rw [he, globalOpt_top_iff_no_finite_assignment]⟩

end WithTopBranchingTree

def allInfeasibleBranchingTree : WithTopBranchingTree Unit (.branch .leaf .leaf) :=
  .branch ⟨fun _ ↦ 0, fun _ _ ↦ 0⟩
    (.leaf ⟨fun _ ↦ ⊤, fun _ _ ↦ 0⟩) (.leaf ⟨fun _ ↦ 0, fun _ _ ↦ 0⟩)

theorem all_infeasible_branching_top_witness :
    allInfeasibleBranchingTree.globalOpt (fun _ ↦ 0) = ⊤ ∧
    ¬ ∃ x, allInfeasibleBranchingTree.finiteConsistentAssignment (fun _ ↦ 0) x := by
  have he : allInfeasibleBranchingTree.globalOpt (fun _ ↦ 0) = ⊤ := by
    rw [WithTopBranchingTree.globalOpt, univInfTop_eq_top_iff]
    intro a
    have hleft : univInfTop (fun _ : Unit ↦ (⊤ : WithTop ℝ) + 0) = ⊤ := by
      rw [univInfTop_eq_top_iff]
      simp
    change (0 + univInfTop (fun _ : Unit ↦ (⊤ : WithTop ℝ) + 0) +
      univInfTop (fun _ : Unit ↦ (0 : WithTop ℝ) + 0)) + 0 = ⊤
    rw [hleft]
    simp
  exact ⟨he, (WithTopBranchingTree.globalOpt_top_iff_no_finite_assignment _ _).mp he⟩

theorem all_infeasible_pulled_candidate_top_witness :
    WithTopBranchingTree.pulledCandidateOpt
      (WithTopBranchingTree.initialTables allInfeasibleBranchingTree (fun _ ↦ 0))
      .root (fun _ ↦ 0) = ⊤ := by
  have hp := WithTopBranchingTree.pulledCandidateOpt_exact_and_top_iff
    (WithTopBranchingTree.initialTables allInfeasibleBranchingTree (fun _ ↦ 0)) .root (fun _ ↦ 0)
  exact hp.1.trans all_infeasible_branching_top_witness.1

end AlayaFormal.OnlineState.SpaceObservationTimeTradeoff
