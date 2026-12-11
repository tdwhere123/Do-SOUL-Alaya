module

public import Mathlib.Analysis.SpecialFunctions.ExpDeriv
public import Mathlib.Data.Finset.Basic
public import Mathlib.Data.Finset.Card
public import Mathlib.Data.Finset.Lattice.Fold
public import Mathlib.Data.Fintype.Card
public import Mathlib.Data.Fintype.BigOperators
public import Mathlib.Data.Fintype.Prod
public import Mathlib.Algebra.BigOperators.Group.Finset.Basic
public import Mathlib.Algebra.BigOperators.Ring.Finset
public import Mathlib.Algebra.Order.BigOperators.Group.Finset
public import Mathlib.Tactic.Linarith
public import Mathlib.Tactic.NormNum
public import Mathlib.Tactic.Ring
public import Mathlib.Tactic.Positivity
public import Mathlib.Tactic.FunProp

@[expose] public section

/-!
# Shared-Cost Minimax Experiment Decision Trees & TV-Indistinguishability Lower Bounds (Prop. 7C)

Formalizes Volume I §4.2 (Proposition 7C(1)–(2), Eqs. 6.7–6.8), Volume III Part I §G.4, and
Volume IV §3–§4 (Counterexample C65(b)):
- **Proposition 7C(1) (Eq. 6.7)**:
  - Persistent shared-component incremental billing `c(e | U) = ∑_{j ∈ J_e \ U} w_j`, inductive
    adaptive pure-observation experiment trees `ExpTree E Y A`, horizon/budget admissibility
    `ExpTree.Admissible`, deterministic Bellman recursion `bellmanMinimax`, soundness and exact
    attainment;
  - Probability simplex `IsProbSimplex A lam`, randomized terminal minimax LP epigraph
    characterization on `IsProbSimplex A lam`, compactness / Weierstrass attainment of
    `randStopRegret A r V`, and general randomized-leaf Bellman recursion `bellmanRandMinimax`
    (`F_h_rand`) with soundness and exact attainment over `ExpTree.SimplexLeaves A`.
- **Counterexample C65(b)**:
  - On the 8-world 3-bit space `Bool × Bool × Bool` (`(u, v, w)`) with target `u ⊕ v` and unit-cost
    bit reads `{readU, readV, readW}`, `xorRandBellman` is defined directly as an instance of the
    general `bellmanRandMinimax` recursion (`A = Finset.univ : Finset Bool`, `r = xorRegret`),
    proved equal to the finite `{0, 1/2, 1}` saddle Bellman recursion, yielding exact deterministic
    table `(1, 1, 0)` and randomized table `(1/2, 1/2, 0)` across budgets `(0, 1, 2)` and the
    irrelevant-bit `readW` degradation.
- **Proposition 7C(2) (Eq. 6.8)**:
  - Genuine normalized probability distributions `IsTranscriptPMF` (`0 ≤ P t` and `∑ t, P t = 1`),
    admissible shared-cost budgeted randomized observation strategies `BudgetedObsStrategy`
    inducing normalized visible transcript laws `π.transcriptLaw` (including internal random seed),
    minimax expected-regret lower bound `(1 - ν) / 2` over all randomized terminal decision kernels
    `κ : Transcript → [0, 1]` whenever `tvDist ≤ ν`, and the explicit **fair-coin vs. point-mass
    transcript witness** at `ν = 0` (`1/2` for deterministic decoder `d = id` on identical fair-coin
    transcripts vs. `1` on every deterministic/point-mass transcript law).
-/

namespace AlayaFormal.Sequential.MinimaxExperimentTree

open scoped BigOperators

/-! ## Section 1: Proposition 7C(1) — Shared-Cost Deterministic & Randomized Experiment Trees -/

/-- Incremental shared-component cost `c(e | U) = ∑_{j ∈ req \ U} w_j` given already-paid set `U`. -/
def incCost {J : Type*} [DecidableEq J] (w : J → ℝ) (req U : Finset J) : ℝ :=
  ∑ j ∈ req \ U, w j

theorem incCost_nonneg {J : Type*} [DecidableEq J] {w : J → ℝ} (hw : ∀ j, 0 ≤ w j)
    (req U : Finset J) : 0 ≤ incCost w req U :=
  Finset.sum_nonneg fun j _ ↦ hw j

theorem incCost_of_subset {J : Type*} [DecidableEq J] (w : J → ℝ) {req U : Finset J}
    (hsub : req ⊆ U) : incCost w req U = 0 := by
  unfold incCost
  rw [Finset.sdiff_eq_empty_iff_subset.mpr hsub, Finset.sum_empty]

/-- Persistent shared-component union identity: prior paid weight plus incremental charge equals
the union component weight `∑_{j ∈ U ∪ req} w_j` without double-billing `U ∩ req`. -/
theorem paidUnion_cost_add_incCost {J : Type*} [DecidableEq J] (w : J → ℝ) (req U : Finset J) :
    (∑ j ∈ U, w j) + incCost w req U = ∑ j ∈ U ∪ req, w j := by
  unfold incCost
  rw [← Finset.sum_union Finset.disjoint_sdiff, Finset.union_sdiff_self_eq_union]

/-- Deterministic observation fiber `V_{e, y} = {θ ∈ V : o_e(θ) = y}`. -/
def obsFiber {Θ E Y : Type*} [DecidableEq Y]
    (obs : E → Θ → Y) (V : Finset Θ) (e : E) (y : Y) : Finset Θ :=
  V.filter fun θ ↦ obs e θ = y

@[simp]
theorem mem_obsFiber {Θ E Y : Type*} [DecidableEq Y]
    (obs : E → Θ → Y) (V : Finset Θ) (e : E) (y : Y) (θ : Θ) :
    θ ∈ obsFiber obs V e y ↔ θ ∈ V ∧ obs e θ = y :=
  Finset.mem_filter

theorem obsFiber_nonempty_iff {Θ E Y : Type*} [DecidableEq Y]
    (obs : E → Θ → Y) (V : Finset Θ) (e : E) (y : Y) :
    (obsFiber obs V e y).Nonempty ↔ y ∈ V.image (obs e) := by
  simp only [Finset.Nonempty, mem_obsFiber, Finset.mem_image]

theorem nonemptyFibers_eq_image {Θ E Y : Type*} [Fintype Y] [DecidableEq Y]
    (obs : E → Θ → Y) (V : Finset Θ) (e : E) :
    (Finset.univ.filter fun y ↦ (obsFiber obs V e y).Nonempty) = V.image (obs e) := by
  ext y
  simp only [Finset.mem_filter, Finset.mem_univ, true_and, obsFiber_nonempty_iff]

/-- Deterministic stopping minimax regret `R_stop(V) = min_{a ∈ A} max_{θ ∈ V} r_θ(a)` on nonempty
`V : Finset Θ` (conventionally `0` on `∅`). -/
noncomputable def stopRegret {Θ A : Type*} [Fintype A] [Nonempty A]
    (r : Θ → A → ℝ) (V : Finset Θ) : ℝ :=
  if hV : V.Nonempty then
    Finset.univ.inf' Finset.univ_nonempty fun a ↦ V.sup' hV fun θ ↦ r θ a
  else 0

theorem stopRegret_eq {Θ A : Type*} [Fintype A] [Nonempty A]
    (r : Θ → A → ℝ) {V : Finset Θ} (hV : V.Nonempty) :
    stopRegret r V =
      Finset.univ.inf' Finset.univ_nonempty fun a ↦ V.sup' hV fun θ ↦ r θ a := by
  unfold stopRegret; split_ifs; rfl

/-- Inductive adaptive pure-observation experiment decision tree. -/
inductive ExpTree (E Y A : Type*) where
  | stop (a : A) : ExpTree E Y A
  | run (e : E) (k : Y → ExpTree E Y A) : ExpTree E Y A

/-- Functorial action relabeling at the leaves of an experiment tree. -/
def ExpTree.mapAct {E Y A B : Type*} (f : A → B) : ExpTree E Y A → ExpTree E Y B
  | .stop a => .stop (f a)
  | .run e k => .run e fun y ↦ (k y).mapAct f

/-- Terminal action reached by deterministic experiment tree `T` under true mechanism `θ`. -/
def ExpTree.eval {Θ E Y A : Type*} (obs : E → Θ → Y) : ExpTree E Y A → Θ → A
  | .stop a, _ => a
  | .run e k, θ => (k (obs e θ)).eval obs θ

@[simp]
theorem ExpTree.eval_mapAct {Θ E Y A B : Type*} (obs : E → Θ → Y) (f : A → B)
    (T : ExpTree E Y A) (θ : Θ) :
    (T.mapAct f).eval obs θ = f (T.eval obs θ) := by
  induction T with
  | stop _ => rfl
  | run e _ ih => exact ih (obs e θ)

/-- Number of experiments executed along the realized root-to-leaf path on mechanism `θ`. -/
def ExpTree.stepsUsed {Θ E Y A : Type*} (obs : E → Θ → Y) : ExpTree E Y A → Θ → ℕ
  | .stop _, _ => 0
  | .run e k, θ => 1 + (k (obs e θ)).stepsUsed obs θ

/-- Union of shared billing components accessed along the realized path on mechanism `θ`. -/
def ExpTree.usedComponents {Θ E Y A J : Type*} [DecidableEq J]
    (obs : E → Θ → Y) (reqComp : E → Finset J) : ExpTree E Y A → Θ → Finset J
  | .stop _, _ => ∅
  | .run e k, θ => reqComp e ∪ (k (obs e θ)).usedComponents obs reqComp θ

/-- Horizon- and shared-cost-budget admissibility of `T` at `(h, U, b, V)`. -/
def ExpTree.Admissible {Θ E Y A J : Type*} [DecidableEq Y] [DecidableEq J]
    (obs : E → Θ → Y) (reqComp : E → Finset J) (w : J → ℝ) :
    ℕ → Finset J → ℝ → Finset Θ → ExpTree E Y A → Prop
  | _, _, _, _, .stop _ => True
  | 0, _, _, _, .run _ _ => False
  | h + 1, U, b, V, .run e k =>
      incCost w (reqComp e) U ≤ b ∧
      ∀ y, (obsFiber obs V e y).Nonempty →
        ExpTree.Admissible obs reqComp w h (U ∪ reqComp e)
          (b - incCost w (reqComp e) U) (obsFiber obs V e y) (k y)

theorem ExpTree.admissible_mapAct {Θ E Y A B J : Type*} [DecidableEq Y] [DecidableEq J]
    (obs : E → Θ → Y) (reqComp : E → Finset J) (w : J → ℝ) (f : A → B)
    (h : ℕ) (U : Finset J) (b : ℝ) (V : Finset Θ) (T : ExpTree E Y A) :
    (T.mapAct f).Admissible obs reqComp w h U b V ↔
      T.Admissible obs reqComp w h U b V := by
  induction h generalizing U b V T with
  | zero => cases T <;> rfl
  | succ h ih =>
    cases T with
    | stop _ => rfl
    | run e k =>
      simp only [ExpTree.mapAct, ExpTree.Admissible]
      exact and_congr_right fun _ ↦ forall_congr' fun y ↦ imp_congr_right fun _ ↦
        ih (U ∪ reqComp e) (b - incCost w (reqComp e) U) (obsFiber obs V e y) (k y)

/-- Pathwise shared-cost union and step-horizon guarantee: on every `θ ∈ V`, an admissible tree at
`(h, U, b, V)` with `0 ≤ b` executes at most `h` experiments and incurs net unpaid shared-component
union cost `∑_{j ∈ usedComponents(T, θ) \ U} w_j ≤ b`. -/
theorem ExpTree.Admissible.pathwise_budget_and_horizon
    {Θ E Y A J : Type*} [DecidableEq Y] [DecidableEq J]
    (obs : E → Θ → Y) (reqComp : E → Finset J) (w : J → ℝ)
    {h : ℕ} {U : Finset J} {b : ℝ} (hb : 0 ≤ b) {V : Finset Θ} {T : ExpTree E Y A}
    (hAdm : T.Admissible obs reqComp w h U b V) {θ : Θ} (hθ : θ ∈ V) :
    T.stepsUsed obs θ ≤ h ∧
      (∑ j ∈ T.usedComponents obs reqComp θ \ U, w j) ≤ b := by
  induction h generalizing U b V T with
  | zero =>
    cases T with
    | stop _ => simp [ExpTree.stepsUsed, ExpTree.usedComponents, hb]
    | run _ _ => exact False.elim hAdm
  | succ h ih =>
    cases T with
    | stop _ => simp [ExpTree.stepsUsed, ExpTree.usedComponents, hb]
    | run e k =>
      rcases hAdm with ⟨hcost, hcont⟩
      have hθ_fib : θ ∈ obsFiber obs V e (obs e θ) := (mem_obsFiber obs V e _ θ).mpr ⟨hθ, rfl⟩
      obtain ⟨hsteps, hpaid⟩ :=
        ih (sub_nonneg.mpr hcost) (hcont (obs e θ) ⟨θ, hθ_fib⟩) hθ_fib
      refine ⟨by simp [ExpTree.stepsUsed]; omega, ?_⟩
      have hset : (reqComp e ∪ (k (obs e θ)).usedComponents obs reqComp θ) \ U =
          (reqComp e \ U) ∪ ((k (obs e θ)).usedComponents obs reqComp θ \ (U ∪ reqComp e)) := by
        ext j; simp only [Finset.mem_sdiff, Finset.mem_union]; tauto
      have hdisj : Disjoint (reqComp e \ U)
          ((k (obs e θ)).usedComponents obs reqComp θ \ (U ∪ reqComp e)) := by
        rw [Finset.disjoint_left]
        intro j hj1 hj2
        simp only [Finset.mem_sdiff, Finset.mem_union] at hj1 hj2
        exact hj2.2 (Or.inr hj1.1)
      simp only [ExpTree.usedComponents, hset, Finset.sum_union hdisj]
      unfold incCost at hcost hpaid
      linarith

/-- Realized worst-case candidate regret `max_{θ ∈ V} r_θ(T(θ))` on nonempty `V : Finset Θ`. -/
noncomputable def ExpTree.maxRegret {Θ E Y A : Type*}
    (obs : E → Θ → Y) (r : Θ → A → ℝ) (T : ExpTree E Y A) (V : Finset Θ) : ℝ :=
  if hV : V.Nonempty then V.sup' hV fun θ ↦ r θ (T.eval obs θ) else 0

theorem ExpTree.maxRegret_eq {Θ E Y A : Type*}
    (obs : E → Θ → Y) (r : Θ → A → ℝ) (T : ExpTree E Y A) {V : Finset Θ} (hV : V.Nonempty) :
    T.maxRegret obs r V = V.sup' hV fun θ ↦ r θ (T.eval obs θ) := by
  unfold ExpTree.maxRegret; split_ifs; rfl

theorem ExpTree.maxRegret_stop {Θ E Y A : Type*}
    (obs : E → Θ → Y) (r : Θ → A → ℝ) (a : A) {V : Finset Θ} (hV : V.Nonempty) :
    (ExpTree.stop a : ExpTree E Y A).maxRegret obs r V = V.sup' hV fun θ ↦ r θ a := by
  unfold ExpTree.maxRegret ExpTree.eval; split_ifs; rfl

theorem ExpTree.maxRegret_mapAct {Θ E Y A B : Type*}
    (obs : E → Θ → Y) (r : Θ → B → ℝ) (f : A → B) (T : ExpTree E Y A) (V : Finset Θ) :
    (T.mapAct f).maxRegret obs r V = T.maxRegret obs (fun θ a ↦ r θ (f a)) V := by
  unfold ExpTree.maxRegret
  split_ifs with hV
  · simp only [ExpTree.eval_mapAct]
  · rfl

/-- Observation-fiber partition decomposition of worst-case regret (Vol. III §G.4 Proof 1):
`max_{θ ∈ V} r_θ(run e k) = max_{y ∈ o_e(V)} max_{θ ∈ V_{e,y}} r_θ(k y)`. -/
theorem ExpTree.maxRegret_run {Θ E Y A : Type*} [DecidableEq Y]
    (obs : E → Θ → Y) (r : Θ → A → ℝ) (e : E) (k : Y → ExpTree E Y A)
    {V : Finset Θ} (hV : V.Nonempty) :
    (ExpTree.run e k).maxRegret obs r V =
      (V.image (obs e)).sup' (hV.image (obs e)) fun y ↦
        (k y).maxRegret obs r (obsFiber obs V e y) := by
  rw [ExpTree.maxRegret_eq _ _ _ hV]
  refine le_antisymm (Finset.sup'_le hV _ fun θ hθ ↦ ?_)
    (Finset.sup'_le (hV.image (obs e)) _ fun y hy ↦ ?_)
  · have hy_img : obs e θ ∈ V.image (obs e) := Finset.mem_image_of_mem (obs e) hθ
    have hθ_fib : θ ∈ obsFiber obs V e (obs e θ) := (mem_obsFiber obs V e _ θ).mpr ⟨hθ, rfl⟩
    have h1 : r θ ((k (obs e θ)).eval obs θ) ≤
        (k (obs e θ)).maxRegret obs r (obsFiber obs V e (obs e θ)) := by
      rw [ExpTree.maxRegret_eq _ _ _ ⟨θ, hθ_fib⟩]
      exact Finset.le_sup' (fun θ' ↦ r θ' ((k (obs e θ)).eval obs θ')) hθ_fib
    exact le_trans h1
      (Finset.le_sup' (fun y ↦ (k y).maxRegret obs r (obsFiber obs V e y)) hy_img)
  · have hfib_ne : (obsFiber obs V e y).Nonempty := (obsFiber_nonempty_iff obs V e y).mpr hy
    rw [ExpTree.maxRegret_eq _ _ _ hfib_ne]
    refine Finset.sup'_le hfib_ne _ fun θ hθ_fib ↦ ?_
    rcases (mem_obsFiber obs V e y θ).mp hθ_fib with ⟨hθ, heq⟩
    have heval : (k y).eval obs θ = (ExpTree.run e k).eval obs θ := by simp [ExpTree.eval, heq]
    rw [heval]
    exact Finset.le_sup' (fun θ' ↦ r θ' ((ExpTree.run e k).eval obs θ')) hθ

/-- Feasible experiments `{e ∈ E : c(e | U) ≤ b}` under current paid components `U` and budget `b`. -/
noncomputable def feasibleExps {E J : Type*} [Fintype E] [DecidableEq J]
    (reqComp : E → Finset J) (w : J → ℝ) (U : Finset J) (b : ℝ) : Finset E :=
  Finset.univ.filter fun e ↦ incCost w (reqComp e) U ≤ b

@[simp]
theorem mem_feasibleExps {E J : Type*} [Fintype E] [DecidableEq J]
    (reqComp : E → Finset J) (w : J → ℝ) (U : Finset J) (b : ℝ) (e : E) :
    e ∈ feasibleExps reqComp w U b ↔ incCost w (reqComp e) U ≤ b := by
  simp [feasibleExps]

/-- Shared-cost deterministic adaptive experiment-tree minimax Bellman recursion `F_h(V, U, b)`
(Proposition 7C(1), Eq. 6.7). -/
noncomputable def bellmanMinimax {Θ E Y A J : Type*}
    [Fintype E] [DecidableEq Y] [Fintype A] [Nonempty A] [DecidableEq J]
    (obs : E → Θ → Y) (reqComp : E → Finset J) (w : J → ℝ) (r : Θ → A → ℝ) :
    ℕ → Finset Θ → Finset J → ℝ → ℝ
  | 0, V, _, _ => stopRegret r V
  | h + 1, V, U, b =>
      if hV : V.Nonempty then
        let feas := feasibleExps reqComp w U b
        if hFeas : feas.Nonempty then
          min (stopRegret r V)
            (feas.inf' hFeas fun e ↦
              (V.image (obs e)).sup' (hV.image (obs e)) fun y ↦
                bellmanMinimax obs reqComp w r h
                  (obsFiber obs V e y) (U ∪ reqComp e) (b - incCost w (reqComp e) U))
        else
          stopRegret r V
      else
        0

@[simp]
theorem bellmanMinimax_zero {Θ E Y A J : Type*}
    [Fintype E] [DecidableEq Y] [Fintype A] [Nonempty A] [DecidableEq J]
    (obs : E → Θ → Y) (reqComp : E → Finset J) (w : J → ℝ) (r : Θ → A → ℝ)
    (V : Finset Θ) (U : Finset J) (b : ℝ) :
    bellmanMinimax obs reqComp w r 0 V U b = stopRegret r V :=
  rfl

theorem bellmanMinimax_succ_of_nonempty {Θ E Y A J : Type*}
    [Fintype E] [DecidableEq Y] [Fintype A] [Nonempty A] [DecidableEq J]
    (obs : E → Θ → Y) (reqComp : E → Finset J) (w : J → ℝ) (r : Θ → A → ℝ)
    (h : ℕ) {V : Finset Θ} (hV : V.Nonempty) (U : Finset J) (b : ℝ)
    (hFeas : (feasibleExps reqComp w U b).Nonempty) :
    bellmanMinimax obs reqComp w r (h + 1) V U b =
      min (stopRegret r V)
        ((feasibleExps reqComp w U b).inf' hFeas fun e ↦
          (V.image (obs e)).sup' (hV.image (obs e)) fun y ↦
            bellmanMinimax obs reqComp w r h
              (obsFiber obs V e y) (U ∪ reqComp e) (b - incCost w (reqComp e) U)) := by
  simp only [bellmanMinimax, hV, hFeas, ↓reduceDIte]

theorem bellmanMinimax_succ_of_empty {Θ E Y A J : Type*}
    [Fintype E] [DecidableEq Y] [Fintype A] [Nonempty A] [DecidableEq J]
    (obs : E → Θ → Y) (reqComp : E → Finset J) (w : J → ℝ) (r : Θ → A → ℝ)
    (h : ℕ) {V : Finset Θ} (hV : V.Nonempty) (U : Finset J) (b : ℝ)
    (hFeas : ¬(feasibleExps reqComp w U b).Nonempty) :
    bellmanMinimax obs reqComp w r (h + 1) V U b = stopRegret r V := by
  simp only [bellmanMinimax, hV, hFeas, ↓reduceDIte]

theorem bellmanMinimax_le_stopRegret {Θ E Y A J : Type*}
    [Fintype E] [DecidableEq Y] [Fintype A] [Nonempty A] [DecidableEq J]
    (obs : E → Θ → Y) (reqComp : E → Finset J) (w : J → ℝ) (r : Θ → A → ℝ)
    (h : ℕ) {V : Finset Θ} (hV : V.Nonempty) (U : Finset J) (b : ℝ) :
    bellmanMinimax obs reqComp w r h V U b ≤ stopRegret r V := by
  cases h with
  | zero => exact le_refl _
  | succ h =>
    by_cases hFeas : (feasibleExps reqComp w U b).Nonempty
    · rw [bellmanMinimax_succ_of_nonempty obs reqComp w r h hV U b hFeas]
      exact min_le_left _ _
    · rw [bellmanMinimax_succ_of_empty obs reqComp w r h hV U b hFeas]

/-- **Proposition 7C(1a) (Bellman Recursion Soundness / Lower Bound, Eq. 6.7)**:
Every admissible adaptive experiment tree `T` at `(h, U, b, V)` on nonempty `V` has worst-case
candidate regret at least `bellmanMinimax obs reqComp w r h V U b`. -/
theorem prop7C_1_bellman_soundness {Θ E Y A J : Type*}
    [Fintype E] [DecidableEq Y] [Fintype A] [Nonempty A] [DecidableEq J]
    (obs : E → Θ → Y) (reqComp : E → Finset J) (w : J → ℝ) (r : Θ → A → ℝ)
    (h : ℕ) {V : Finset Θ} (hV : V.Nonempty) (U : Finset J) (b : ℝ)
    (T : ExpTree E Y A) (hAdm : T.Admissible obs reqComp w h U b V) :
    bellmanMinimax obs reqComp w r h V U b ≤ T.maxRegret obs r V := by
  induction h generalizing V U b T with
  | zero =>
    cases T with
    | stop a =>
      rw [bellmanMinimax_zero, stopRegret_eq r hV, ExpTree.maxRegret_stop obs r a hV]
      exact Finset.inf'_le (fun a' ↦ V.sup' hV fun θ ↦ r θ a') (Finset.mem_univ a)
    | run _ _ => exact False.elim hAdm
  | succ h ih =>
    cases T with
    | stop a =>
      refine le_trans (bellmanMinimax_le_stopRegret obs reqComp w r (h + 1) hV U b) ?_
      rw [stopRegret_eq r hV, ExpTree.maxRegret_stop obs r a hV]
      exact Finset.inf'_le (fun a' ↦ V.sup' hV fun θ ↦ r θ a') (Finset.mem_univ a)
    | run e k =>
      rcases hAdm with ⟨hcost, hcont⟩
      have he_feas : e ∈ feasibleExps reqComp w U b :=
        (mem_feasibleExps reqComp w U b e).mpr hcost
      have hFeas : (feasibleExps reqComp w U b).Nonempty := ⟨e, he_feas⟩
      rw [bellmanMinimax_succ_of_nonempty obs reqComp w r h hV U b hFeas]
      refine le_trans (min_le_right _ _) (le_trans (Finset.inf'_le _ he_feas) ?_)
      rw [ExpTree.maxRegret_run obs r e k hV]
      refine Finset.sup'_le (hV.image (obs e)) _ fun y hy ↦ ?_
      have hfib_ne : (obsFiber obs V e y).Nonempty := (obsFiber_nonempty_iff obs V e y).mpr hy
      exact le_trans
        (ih hfib_ne (U ∪ reqComp e) (b - incCost w (reqComp e) U) (k y) (hcont y hfib_ne))
        (Finset.le_sup' (fun y' ↦ (k y').maxRegret obs r (obsFiber obs V e y')) hy)

/-- **Proposition 7C(1b) (Bellman Recursion Optimality / Attainability, Eq. 6.7)**:
For every horizon `h`, nonempty candidate set `V`, paid component set `U`, and budget `b`, there
exists an admissible adaptive experiment tree `T*` achieving
`T*.maxRegret obs r V = bellmanMinimax obs reqComp w r h V U b`. -/
theorem prop7C_1_bellman_optimality {Θ E Y A J : Type*}
    [Fintype E] [DecidableEq Y] [Fintype A] [Nonempty A] [DecidableEq J]
    (obs : E → Θ → Y) (reqComp : E → Finset J) (w : J → ℝ) (r : Θ → A → ℝ)
    (h : ℕ) {V : Finset Θ} (hV : V.Nonempty) (U : Finset J) (b : ℝ) :
    ∃ T : ExpTree E Y A,
      T.Admissible obs reqComp w h U b V ∧
      T.maxRegret obs r V = bellmanMinimax obs reqComp w r h V U b := by
  induction h generalizing V U b with
  | zero =>
    rcases Finset.exists_mem_eq_inf' Finset.univ_nonempty
      (fun a : A ↦ V.sup' hV fun θ ↦ r θ a) with ⟨aStar, _, haStar⟩
    refine ⟨.stop aStar, trivial, ?_⟩
    rw [ExpTree.maxRegret_stop obs r aStar hV, bellmanMinimax_zero, stopRegret_eq r hV]
    exact haStar.symm
  | succ h ih =>
    rcases Finset.exists_mem_eq_inf' Finset.univ_nonempty
      (fun a : A ↦ V.sup' hV fun θ ↦ r θ a) with ⟨aStar, _, haStar⟩
    have hStopEq : (ExpTree.stop aStar : ExpTree E Y A).maxRegret obs r V = stopRegret r V := by
      rw [ExpTree.maxRegret_stop obs r aStar hV, stopRegret_eq r hV]; exact haStar.symm
    let feas := feasibleExps reqComp w U b
    by_cases hFeas : feas.Nonempty
    · let branchVal (e : E) : ℝ :=
        (V.image (obs e)).sup' (hV.image (obs e)) fun y ↦
          bellmanMinimax obs reqComp w r h
            (obsFiber obs V e y) (U ∪ reqComp e) (b - incCost w (reqComp e) U)
      have hBell : bellmanMinimax obs reqComp w r (h + 1) V U b =
          min (stopRegret r V) (feas.inf' hFeas branchVal) :=
        bellmanMinimax_succ_of_nonempty obs reqComp w r h hV U b hFeas
      by_cases hle : stopRegret r V ≤ feas.inf' hFeas branchVal
      · exact ⟨.stop aStar, trivial, by rw [hBell, min_eq_left hle, hStopEq]⟩
      · rcases Finset.exists_mem_eq_inf' hFeas branchVal with ⟨eStar, heStar, heEq⟩
        have hcost : incCost w (reqComp eStar) U ≤ b :=
          (mem_feasibleExps reqComp w U b eStar).mp heStar
        let aDefault : A := Classical.arbitrary A
        let k (y : Y) : ExpTree E Y A :=
          if hy : (obsFiber obs V eStar y).Nonempty then
            Classical.choose (ih hy (U ∪ reqComp eStar) (b - incCost w (reqComp eStar) U))
          else .stop aDefault
        have hkEq : ∀ y (hy : (obsFiber obs V eStar y).Nonempty),
            k y = Classical.choose (ih hy (U ∪ reqComp eStar) (b - incCost w (reqComp eStar) U)) :=
          fun y hy ↦ by simp only [k, hy, ↓reduceDIte]
        have hkAdm : ∀ y, (obsFiber obs V eStar y).Nonempty →
            (k y).Admissible obs reqComp w h (U ∪ reqComp eStar)
              (b - incCost w (reqComp eStar) U) (obsFiber obs V eStar y) := fun y hy ↦ by
          rw [hkEq y hy]; exact (Classical.choose_spec (ih hy _ _)).1
        have hkVal : ∀ y ∈ V.image (obs eStar),
            (k y).maxRegret obs r (obsFiber obs V eStar y) =
              bellmanMinimax obs reqComp w r h (obsFiber obs V eStar y)
                (U ∪ reqComp eStar) (b - incCost w (reqComp eStar) U) := fun y hy ↦ by
          have hfib := (obsFiber_nonempty_iff obs V eStar y).mpr hy
          rw [hkEq y hfib]; exact (Classical.choose_spec (ih hfib _ _)).2
        refine ⟨.run eStar k, ⟨hcost, hkAdm⟩, ?_⟩
        rw [hBell, min_eq_right (le_of_not_ge hle), heEq,
          ExpTree.maxRegret_run obs r eStar k hV]
        dsimp only [branchVal]
        exact le_antisymm
          (Finset.sup'_le (hV.image (obs eStar)) _ fun y hy ↦ by
            rw [hkVal y hy]
            exact Finset.le_sup' (fun y' ↦ bellmanMinimax obs reqComp w r h
              (obsFiber obs V eStar y') (U ∪ reqComp eStar)
              (b - incCost w (reqComp eStar) U)) hy)
          (Finset.sup'_le (hV.image (obs eStar)) _ fun y hy ↦ by
            rw [← hkVal y hy]
            exact Finset.le_sup'
              (fun y' ↦ (k y').maxRegret obs r (obsFiber obs V eStar y')) hy)
    · refine ⟨.stop aStar, trivial, ?_⟩
      rw [bellmanMinimax_succ_of_empty obs reqComp w r h hV U b hFeas, hStopEq]

/-- **Proposition 7C(1) (Exact Bellman Minimax Identity, Eq. 6.7)**:
`bellmanMinimax` is the exact minimum worst-case candidate regret across all admissible adaptive
experiment decision trees at `(h, U, b, V)`. -/
theorem prop7C_1_bellman_exact_identity {Θ E Y A J : Type*}
    [Fintype E] [DecidableEq Y] [Fintype A] [Nonempty A] [DecidableEq J]
    (obs : E → Θ → Y) (reqComp : E → Finset J) (w : J → ℝ) (r : Θ → A → ℝ)
    (h : ℕ) {V : Finset Θ} (hV : V.Nonempty) (U : Finset J) (b : ℝ) :
    (∀ T : ExpTree E Y A, T.Admissible obs reqComp w h U b V →
      bellmanMinimax obs reqComp w r h V U b ≤ T.maxRegret obs r V) ∧
    (∃ T : ExpTree E Y A, T.Admissible obs reqComp w h U b V ∧
      T.maxRegret obs r V = bellmanMinimax obs reqComp w r h V U b) :=
  ⟨prop7C_1_bellman_soundness obs reqComp w r h hV U b,
   prop7C_1_bellman_optimality obs reqComp w r h hV U b⟩

/-! ### Simplex Randomized Stopping LP & General Randomized-Leaf Bellman Recursion `F_h_rand` -/

/-- Probability simplex over finite action subset `A : Finset Act`: nonnegative on `A`, supported
on `A` (`0` outside `A`), and summing to `1` across `A`. -/
def IsProbSimplex {Act : Type*} (A : Finset Act) (lam : Act → ℝ) : Prop :=
  (∀ a ∈ A, 0 ≤ lam a) ∧ (∀ a ∉ A, lam a = 0) ∧ ∑ a ∈ A, lam a = 1

/-- Point-mass simplex distribution `δ_{a₀}` for any `a₀ ∈ A`. -/
def simplexPointMass {Act : Type*} [DecidableEq Act] (a₀ : Act) (a : Act) : ℝ :=
  if a = a₀ then 1 else 0

theorem isProbSimplex_pointMass {Act : Type*} [DecidableEq Act]
    {A : Finset Act} {a₀ : Act} (ha₀ : a₀ ∈ A) :
    IsProbSimplex A (simplexPointMass a₀) := by
  refine ⟨fun a _ ↦ by dsimp [simplexPointMass]; split_ifs <;> norm_num,
          fun a ha ↦ ?_, by simp [simplexPointMass, ha₀]⟩
  dsimp [simplexPointMass]
  split_ifs with heq
  · exact False.elim (ha (heq ▸ ha₀))
  · rfl

theorem IsProbSimplex.mem_Icc {Act : Type*} {A : Finset Act} {lam : Act → ℝ}
    (h : IsProbSimplex A lam) (a : Act) :
    0 ≤ lam a ∧ lam a ≤ 1 := by
  classical
  by_cases ha : a ∈ A
  · exact ⟨h.1 a ha, (Finset.single_le_sum (fun b hb ↦ h.1 b hb) ha).trans (le_of_eq h.2.2)⟩
  · rw [h.2.1 a ha]; norm_num

/-- Expected candidate regret `∑_{a ∈ A} λ_a r_θ(a)` of mixed action `lam` under mechanism `θ`. -/
def mixedActRegret {Θ Act : Type*} (A : Finset Act) (r : Θ → Act → ℝ)
    (θ : Θ) (lam : Act → ℝ) : ℝ :=
  ∑ a ∈ A, lam a * r θ a

/-- **Randomized Terminal Minimax LP Epigraph Characterization** (Vol. I §3.4 Theorem 2F(2) &
§4.2 Prop. 7C(1)):
A mixed action `lam` lies on the probability simplex `IsProbSimplex A lam` with worst-case candidate
regret `≤ ρ` iff `(lam, ρ)` satisfies the linear program constraints on `A × V`. -/
theorem prop7C_1_simplex_lp_epigraph_iff {Θ Act : Type*}
    (V : Finset Θ) (hV : V.Nonempty) (A : Finset Act)
    (r : Θ → Act → ℝ) (lam : Act → ℝ) (ρ : ℝ) :
    (IsProbSimplex A lam ∧ (V.sup' hV fun θ ↦ mixedActRegret A r θ lam) ≤ ρ) ↔
      ((∀ a ∈ A, 0 ≤ lam a) ∧ (∀ a ∉ A, lam a = 0) ∧ (∑ a ∈ A, lam a = 1) ∧
        ∀ θ ∈ V, (∑ a ∈ A, lam a * r θ a) ≤ ρ) := by
  rw [Finset.sup'_le_iff hV]
  dsimp [IsProbSimplex, mixedActRegret]
  tauto

/-- Optimal randomized stopping regret `R_stop_rand(V) = inf_{λ ∈ Δ(A)} max_{θ ∈ V} ∑_{a ∈ A} λ_a r_θ(a)`
on nonempty `V` (conventionally `0` on `∅`). -/
noncomputable def randStopRegret {Θ Act : Type*}
    (A : Finset Act) (r : Θ → Act → ℝ) (V : Finset Θ) : ℝ :=
  if hV : V.Nonempty then
    sInf ((fun lam : Act → ℝ ↦ V.sup' hV fun θ ↦ mixedActRegret A r θ lam) ''
      {lam | IsProbSimplex A lam})
  else 0

/-- **Randomized Stopping LP Compactness Attainment, Infimum & Epigraph Theorem**:
For any nonempty finite candidate set `V` and nonempty finite action set `A`:
1. `randStopRegret A r V` is attained by an optimal simplex distribution `lamStar` (`IsProbSimplex A lamStar`);
2. `randStopRegret A r V ≤ V.sup' hV (fun θ ↦ mixedActRegret A r θ lam)` for every `IsProbSimplex A lam`;
3. `randStopRegret A r V ≤ ρ` iff the terminal minimax LP is feasible at threshold `ρ`. -/
theorem prop7C_1_randStopRegret_attained_and_lp {Θ Act : Type*}
    {V : Finset Θ} (hV : V.Nonempty) {A : Finset Act} (hA : A.Nonempty)
    (r : Θ → Act → ℝ) :
    (∃ lamStar : Act → ℝ,
      IsProbSimplex A lamStar ∧
      (V.sup' hV fun θ ↦ mixedActRegret A r θ lamStar) = randStopRegret A r V) ∧
    (∀ lam : Act → ℝ, IsProbSimplex A lam →
      randStopRegret A r V ≤ V.sup' hV fun θ ↦ mixedActRegret A r θ lam) ∧
    (∀ ρ : ℝ, randStopRegret A r V ≤ ρ ↔
      ∃ lam : Act → ℝ,
        (∀ a ∈ A, 0 ≤ lam a) ∧ (∀ a ∉ A, lam a = 0) ∧ (∑ a ∈ A, lam a = 1) ∧
        ∀ θ ∈ V, (∑ a ∈ A, lam a * r θ a) ≤ ρ) := by
  classical
  let obj (lam : Act → ℝ) : ℝ := V.sup' hV fun θ ↦ mixedActRegret A r θ lam
  let K : Set (Act → ℝ) := {lam | IsProbSimplex A lam}
  let box : Set (Act → ℝ) :=
    Set.pi Set.univ fun a : Act ↦ if a ∈ A then Set.Icc (0 : ℝ) 1 else Set.Icc (0 : ℝ) 0
  have hbox_compact : IsCompact box :=
    isCompact_univ_pi fun a ↦ by split_ifs <;> exact isCompact_Icc
  have hsum_closed : IsClosed {lam : Act → ℝ | (∑ a ∈ A, lam a) = 1} :=
    isClosed_eq (by fun_prop) continuous_const
  have hK_eq : K = box ∩ {lam : Act → ℝ | (∑ a ∈ A, lam a) = 1} := by
    ext lam
    simp only [K, Set.mem_ofPred_eq, Set.mem_inter_iff, box, Set.mem_univ_pi]
    constructor
    · intro h
      refine ⟨fun a ↦ ?_, h.2.2⟩
      by_cases ha : a ∈ A
      · simp only [ha, ↓reduceIte, Set.mem_Icc]
        exact h.mem_Icc a
      · simp [ha, h.2.1 a ha]
    · rintro ⟨hbox_mem, hsum⟩
      refine ⟨fun a ha ↦ ?_, fun a ha ↦ ?_, hsum⟩
      · have h := hbox_mem a; simp only [ha, ↓reduceIte, Set.mem_Icc] at h; exact h.1
      · have h := hbox_mem a; simp only [ha, ↓reduceIte, Set.mem_Icc] at h
        exact le_antisymm h.2 h.1
  have hK_compact : IsCompact K := by
    rw [hK_eq]; exact hbox_compact.inter_right hsum_closed
  rcases hA with ⟨a₀, ha₀⟩
  have hK_ne : K.Nonempty := ⟨simplexPointMass a₀, isProbSimplex_pointMass ha₀⟩
  have hobj_cont : Continuous obj := by
    dsimp [obj]
    clear hK_compact hK_eq hbox_compact box K hK_ne
    revert hV
    induction V using Finset.induction_on with
    | empty => intro h; exact False.elim (Finset.not_nonempty_empty h)
    | @insert θ₀ S _ ih =>
      intro hVS
      have hlin : Continuous (fun lam : Act → ℝ ↦ mixedActRegret A r θ₀ lam) :=
        by unfold mixedActRegret; fun_prop
      by_cases hS : S.Nonempty
      · have hrew : (fun lam : Act → ℝ ↦ (insert θ₀ S).sup' hVS fun θ ↦ mixedActRegret A r θ lam) =
            fun lam ↦ max (mixedActRegret A r θ₀ lam) (S.sup' hS fun θ ↦ mixedActRegret A r θ lam) := by
          ext lam; exact Finset.sup'_insert hS _
        rw [hrew]
        exact hlin.max (ih hS)
      · have hSe : S = ∅ := Finset.not_nonempty_iff_eq_empty.mp hS
        subst hSe; simpa using hlin
  obtain ⟨lamStar, hStar_mem, hStar_min⟩ :=
    hK_compact.exists_isMinOn hK_ne hobj_cont.continuousOn
  have hmin_all : ∀ lam ∈ K, obj lamStar ≤ obj lam := isMinOn_iff.mp hStar_min
  have hrand_eq : randStopRegret A r V = obj lamStar := by
    simp only [randStopRegret, hV, ↓reduceDIte]
    have hmem_img : obj lamStar ∈ obj '' K := ⟨lamStar, hStar_mem, rfl⟩
    have hlb_img : ∀ y ∈ obj '' K, obj lamStar ≤ y := by
      rintro _ ⟨lam, hlam, rfl⟩; exact hmin_all lam hlam
    exact le_antisymm (csInf_le ⟨obj lamStar, hlb_img⟩ hmem_img) (le_csInf ⟨_, hmem_img⟩ hlb_img)
  refine ⟨⟨lamStar, hStar_mem, hrand_eq.symm⟩,
    fun lam hlam ↦ by rw [hrand_eq]; exact hmin_all lam hlam,
    fun ρ ↦ ⟨fun hle ↦ ?_, fun ⟨lam, h1, h2, h3, h4⟩ ↦ ?_⟩⟩
  · rw [hrand_eq] at hle
    rcases (prop7C_1_simplex_lp_epigraph_iff V hV A r lamStar ρ).mp ⟨hStar_mem, hle⟩ with
      ⟨h1, h2, h3, h4⟩
    exact ⟨lamStar, h1, h2, h3, h4⟩
  · rcases (prop7C_1_simplex_lp_epigraph_iff V hV A r lam ρ).mpr ⟨h1, h2, h3, h4⟩ with
      ⟨hsimp, hsup⟩
    rw [hrand_eq]
    exact (hmin_all lam hsimp).trans hsup

theorem randStopRegret_le_stopRegret {Θ Act : Type*} [Fintype Act] [Nonempty Act]
    (r : Θ → Act → ℝ) (V : Finset Θ) :
    randStopRegret (Finset.univ : Finset Act) r V ≤ stopRegret r V := by
  classical
  by_cases hV : V.Nonempty
  · rcases Finset.exists_mem_eq_inf' Finset.univ_nonempty
      (fun a : Act ↦ V.sup' hV fun θ ↦ r θ a) with ⟨aStar, haStar, hEq⟩
    rw [stopRegret_eq r hV, hEq]
    have hle := (prop7C_1_randStopRegret_attained_and_lp hV Finset.univ_nonempty r).2.1
      (simplexPointMass aStar) (isProbSimplex_pointMass haStar)
    have hpt : (V.sup' hV fun θ ↦ mixedActRegret Finset.univ r θ (simplexPointMass aStar)) =
        V.sup' hV fun θ ↦ r θ aStar := by
      congr 1; funext θ
      simp [mixedActRegret, simplexPointMass]
    rwa [hpt] at hle
  · simp [randStopRegret, stopRegret, hV]

/-- Leaf validity predicate requiring every terminal leaf of `T : ExpTree E Y (Act → ℝ)` to belong
to the probability simplex `IsProbSimplex A`. -/
def ExpTree.SimplexLeaves {E Y Act : Type*} (A : Finset Act) :
    ExpTree E Y (Act → ℝ) → Prop
  | .stop lam => IsProbSimplex A lam
  | .run _ k => ∀ y, (k y).SimplexLeaves A

/-- Shared-cost randomized-terminal experiment-tree minimax Bellman recursion `F_h_rand(V, U, b)`
(Proposition 7C(1) with Theorem 2F(2) LP stopping leaves `randStopRegret A r V`). -/
noncomputable def bellmanRandMinimax {Θ E Y Act J : Type*}
    [Fintype E] [DecidableEq Y] [DecidableEq J]
    (obs : E → Θ → Y) (reqComp : E → Finset J) (w : J → ℝ)
    (A : Finset Act) (r : Θ → Act → ℝ) :
    ℕ → Finset Θ → Finset J → ℝ → ℝ
  | 0, V, _, _ => randStopRegret A r V
  | h + 1, V, U, b =>
      if hV : V.Nonempty then
        let feas := feasibleExps reqComp w U b
        if hFeas : feas.Nonempty then
          min (randStopRegret A r V)
            (feas.inf' hFeas fun e ↦
              (V.image (obs e)).sup' (hV.image (obs e)) fun y ↦
                bellmanRandMinimax obs reqComp w A r h
                  (obsFiber obs V e y) (U ∪ reqComp e) (b - incCost w (reqComp e) U))
        else
          randStopRegret A r V
      else
        0

theorem bellmanRandMinimax_le_randStopRegret {Θ E Y Act J : Type*}
    [Fintype E] [DecidableEq Y] [DecidableEq J]
    (obs : E → Θ → Y) (reqComp : E → Finset J) (w : J → ℝ)
    (A : Finset Act) (r : Θ → Act → ℝ)
    (h : ℕ) {V : Finset Θ} (hV : V.Nonempty) (U : Finset J) (b : ℝ) :
    bellmanRandMinimax obs reqComp w A r h V U b ≤ randStopRegret A r V := by
  cases h with
  | zero => exact le_refl _
  | succ _ =>
    simp only [bellmanRandMinimax, hV, ↓reduceDIte]
    split_ifs
    · exact min_le_left _ _
    · exact le_refl _

/-- **Proposition 7C(1-Rand) Exact Bellman Minimax Identity for Randomized Terminal Leaves**:
`bellmanRandMinimax` (`F_h_rand`) is both a universal lower bound on every admissible
`SimplexLeaves A` experiment tree and attained by an optimal admissible `SimplexLeaves A` tree. -/
theorem prop7C_1_bellmanRand_exact_identity {Θ E Y Act J : Type*}
    [Fintype E] [DecidableEq Y] [DecidableEq J]
    (obs : E → Θ → Y) (reqComp : E → Finset J) (w : J → ℝ)
    {A : Finset Act} (hA : A.Nonempty) (r : Θ → Act → ℝ)
    (h : ℕ) {V : Finset Θ} (hV : V.Nonempty) (U : Finset J) (b : ℝ) :
    (∀ T : ExpTree E Y (Act → ℝ),
      T.Admissible obs reqComp w h U b V → T.SimplexLeaves A →
      bellmanRandMinimax obs reqComp w A r h V U b ≤
        T.maxRegret obs (mixedActRegret A r) V) ∧
    (∃ T : ExpTree E Y (Act → ℝ),
      T.Admissible obs reqComp w h U b V ∧ T.SimplexLeaves A ∧
      T.maxRegret obs (mixedActRegret A r) V =
        bellmanRandMinimax obs reqComp w A r h V U b) := by
  have hSound : ∀ (k : ℕ) {V' : Finset Θ} (hV' : V'.Nonempty) (U' : Finset J) (b' : ℝ)
      (T : ExpTree E Y (Act → ℝ)),
      T.Admissible obs reqComp w k U' b' V' → T.SimplexLeaves A →
      bellmanRandMinimax obs reqComp w A r k V' U' b' ≤
        T.maxRegret obs (mixedActRegret A r) V' := by
    intro k
    induction k with
    | zero =>
      intro V' hV' U' b' T hAdm hSimp
      cases T with
      | stop lam =>
        rw [show bellmanRandMinimax obs reqComp w A r 0 V' U' b' = randStopRegret A r V' from rfl,
            ExpTree.maxRegret_stop obs (mixedActRegret A r) lam hV']
        exact (prop7C_1_randStopRegret_attained_and_lp hV' hA r).2.1 lam hSimp
      | run _ _ => exact False.elim hAdm
    | succ k ih =>
      intro V' hV' U' b' T hAdm hSimp
      cases T with
      | stop lam =>
        refine le_trans (bellmanRandMinimax_le_randStopRegret obs reqComp w A r (k + 1) hV' U' b') ?_
        rw [ExpTree.maxRegret_stop obs (mixedActRegret A r) lam hV']
        exact (prop7C_1_randStopRegret_attained_and_lp hV' hA r).2.1 lam hSimp
      | run e fn =>
        rcases hAdm with ⟨hcost, hcont⟩
        have he_feas : e ∈ feasibleExps reqComp w U' b' :=
          (mem_feasibleExps reqComp w U' b' e).mpr hcost
        have hFeas : (feasibleExps reqComp w U' b').Nonempty := ⟨e, he_feas⟩
        simp only [bellmanRandMinimax, hV', hFeas, ↓reduceDIte]
        refine le_trans (min_le_right _ _) (le_trans (Finset.inf'_le _ he_feas) ?_)
        rw [ExpTree.maxRegret_run obs (mixedActRegret A r) e fn hV']
        refine Finset.sup'_le (hV'.image (obs e)) _ fun y hy ↦ ?_
        have hfib := (obsFiber_nonempty_iff obs V' e y).mpr hy
        exact le_trans
          (ih hfib (U' ∪ reqComp e) (b' - incCost w (reqComp e) U') (fn y) (hcont y hfib) (hSimp y))
          (Finset.le_sup' (fun y' ↦ (fn y').maxRegret obs (mixedActRegret A r)
            (obsFiber obs V' e y')) hy)
  have hOpt : ∀ (k : ℕ) {V' : Finset Θ} (hV' : V'.Nonempty) (U' : Finset J) (b' : ℝ),
      ∃ T : ExpTree E Y (Act → ℝ),
        T.Admissible obs reqComp w k U' b' V' ∧ T.SimplexLeaves A ∧
        T.maxRegret obs (mixedActRegret A r) V' =
          bellmanRandMinimax obs reqComp w A r k V' U' b' := by
    intro k
    induction k with
    | zero =>
      intro V' hV' U' b'
      obtain ⟨lamStar, hStarSimp, hStarEq⟩ := (prop7C_1_randStopRegret_attained_and_lp hV' hA r).1
      refine ⟨.stop lamStar, trivial, hStarSimp, ?_⟩
      rw [ExpTree.maxRegret_stop obs (mixedActRegret A r) lamStar hV']
      exact hStarEq
    | succ k ih =>
      intro V' hV' U' b'
      obtain ⟨lamStar, hStarSimp, hStarEq⟩ := (prop7C_1_randStopRegret_attained_and_lp hV' hA r).1
      have hStopEq : (ExpTree.stop lamStar : ExpTree E Y (Act → ℝ)).maxRegret
          obs (mixedActRegret A r) V' = randStopRegret A r V' := by
        rw [ExpTree.maxRegret_stop obs (mixedActRegret A r) lamStar hV']; exact hStarEq
      let feas := feasibleExps reqComp w U' b'
      by_cases hFeas : feas.Nonempty
      · let branchVal (e : E) : ℝ :=
          (V'.image (obs e)).sup' (hV'.image (obs e)) fun y ↦
            bellmanRandMinimax obs reqComp w A r k
              (obsFiber obs V' e y) (U' ∪ reqComp e) (b' - incCost w (reqComp e) U')
        have hBell : bellmanRandMinimax obs reqComp w A r (k + 1) V' U' b' =
            min (randStopRegret A r V') (feas.inf' hFeas branchVal) := by
          have hFeas' : (feasibleExps reqComp w U' b').Nonempty := hFeas
          simp only [bellmanRandMinimax, hV', hFeas', ↓reduceDIte, feas, branchVal]
        by_cases hle : randStopRegret A r V' ≤ feas.inf' hFeas branchVal
        · exact ⟨.stop lamStar, trivial, hStarSimp, by rw [hBell, min_eq_left hle, hStopEq]⟩
        · rcases Finset.exists_mem_eq_inf' hFeas branchVal with ⟨eStar, heStar, heEq⟩
          have hcost : incCost w (reqComp eStar) U' ≤ b' :=
            (mem_feasibleExps reqComp w U' b' eStar).mp heStar
          let fn (y : Y) : ExpTree E Y (Act → ℝ) :=
            if hy : (obsFiber obs V' eStar y).Nonempty then
              Classical.choose (ih hy (U' ∪ reqComp eStar) (b' - incCost w (reqComp eStar) U'))
            else .stop lamStar
          have hfnEq : ∀ y (hy : (obsFiber obs V' eStar y).Nonempty),
              fn y = Classical.choose
                (ih hy (U' ∪ reqComp eStar) (b' - incCost w (reqComp eStar) U')) :=
            fun y hy ↦ by simp only [fn, hy, ↓reduceDIte]
          have hfnAdm : ∀ y, (obsFiber obs V' eStar y).Nonempty →
              (fn y).Admissible obs reqComp w k (U' ∪ reqComp eStar)
                (b' - incCost w (reqComp eStar) U') (obsFiber obs V' eStar y) := fun y hy ↦ by
            rw [hfnEq y hy]; exact (Classical.choose_spec (ih hy _ _)).1
          have hfnSimp : ∀ y, (fn y).SimplexLeaves A := fun y ↦ by
            by_cases hy : (obsFiber obs V' eStar y).Nonempty
            · rw [hfnEq y hy]; exact (Classical.choose_spec (ih hy _ _)).2.1
            · simp only [fn, hy, ↓reduceDIte, ExpTree.SimplexLeaves]; exact hStarSimp
          have hfnVal : ∀ y ∈ V'.image (obs eStar),
              (fn y).maxRegret obs (mixedActRegret A r) (obsFiber obs V' eStar y) =
                bellmanRandMinimax obs reqComp w A r k (obsFiber obs V' eStar y)
                  (U' ∪ reqComp eStar) (b' - incCost w (reqComp eStar) U') := fun y hy ↦ by
            have hfib := (obsFiber_nonempty_iff obs V' eStar y).mpr hy
            rw [hfnEq y hfib]; exact (Classical.choose_spec (ih hfib _ _)).2.2
          refine ⟨.run eStar fn, ⟨hcost, hfnAdm⟩, hfnSimp, ?_⟩
          rw [hBell, min_eq_right (le_of_not_ge hle), heEq,
              ExpTree.maxRegret_run obs (mixedActRegret A r) eStar fn hV']
          dsimp only [branchVal]
          exact le_antisymm
            (Finset.sup'_le (hV'.image (obs eStar)) _ fun y hy ↦ by
              rw [hfnVal y hy]
              exact Finset.le_sup' (fun y' ↦ bellmanRandMinimax obs reqComp w A r k
                (obsFiber obs V' eStar y') (U' ∪ reqComp eStar)
                (b' - incCost w (reqComp eStar) U')) hy)
            (Finset.sup'_le (hV'.image (obs eStar)) _ fun y hy ↦ by
              rw [← hfnVal y hy]
              exact Finset.le_sup'
                (fun y' ↦ (fn y').maxRegret obs (mixedActRegret A r)
                  (obsFiber obs V' eStar y')) hy)
      · refine ⟨.stop lamStar, trivial, hStarSimp, ?_⟩
        have hFeas' : ¬ (feasibleExps reqComp w U' b').Nonempty := hFeas
        simpa only [bellmanRandMinimax, hV', hFeas', ↓reduceDIte] using hStopEq
  exact ⟨hSound h hV U b, hOpt h hV U b⟩


/-! ## Section 2: Counterexample C65(b) — 3-Bit `(u, v, w)` XOR Irrelevant-Variable Separation -/

/-- 3-bit candidate world `(u, v, w) ∈ Bool × Bool × Bool` (`|Θ| = 8`). -/
abbrev XorWorld : Type := Bool × Bool × Bool

theorem xorWorld_univ_card : (Finset.univ : Finset XorWorld).card = 8 := by decide

/-- Task target `u ⊕ v` on 3-bit world `(u, v, w)` (independent of `w`). -/
def xorTarget (θ : XorWorld) : Bool :=
  Bool.xor θ.1 θ.2.1

/-- Deterministic 0-1 mismatch regret `r_θ(a) = 0` if `a = u ⊕ v`, else `1`. -/
def xorRegret (θ : XorWorld) (a : Bool) : ℝ :=
  if a = xorTarget θ then 0 else 1

/-- Randomized terminal regret when outputting `true` with probability `p ∈ [0, 1]` and `false`
with probability `1 - p`. -/
def xorMixedRegret (θ : XorWorld) (p : ℝ) : ℝ :=
  p * xorRegret θ true + (1 - p) * xorRegret θ false

theorem xorRegret_bounds (θ : XorWorld) (a : Bool) :
    0 ≤ xorRegret θ a ∧ xorRegret θ a ≤ 1 := by
  unfold xorRegret; split_ifs <;> norm_num

theorem xorMixedRegret_nonneg (θ : XorWorld) {p : ℝ} (hp : 0 ≤ p ∧ p ≤ 1) :
    0 ≤ xorMixedRegret θ p := by
  unfold xorMixedRegret
  nlinarith [(xorRegret_bounds θ true).1, (xorRegret_bounds θ false).1, hp.1, hp.2]

/-- Binary simplex distribution on `Bool` assigning probability `p` to `true` and `1 - p` to `false`. -/
def boolSimplexOfProb (p : ℝ) (b : Bool) : ℝ :=
  if b then p else 1 - p

theorem isProbSimplex_boolSimplexOfProb {p : ℝ} (hp : 0 ≤ p ∧ p ≤ 1) :
    IsProbSimplex (Finset.univ : Finset Bool) (boolSimplexOfProb p) := by
  refine ⟨fun b _ ↦ ?_, fun _ hnot ↦ False.elim (hnot (Finset.mem_univ _)), ?_⟩
  · cases b <;> dsimp [boolSimplexOfProb] <;> linarith
  · simp [boolSimplexOfProb]

theorem mixedActRegret_bool_eq {θ : XorWorld} {lam : Bool → ℝ}
    (hlam : IsProbSimplex (Finset.univ : Finset Bool) lam) :
    mixedActRegret (Finset.univ : Finset Bool) xorRegret θ lam = xorMixedRegret θ (lam true) := by
  have hsum : lam true + lam false = 1 := by
    have hs := hlam.2.2
    simpa [Fintype.sum_bool] using hs
  have hfalse : lam false = 1 - lam true := by linarith
  simp [mixedActRegret, xorMixedRegret, hfalse]

/-- Three unit-cost single-bit observation experiments `{readU, readV, readW}`. -/
inductive BitExp : Type
  | readU | readV | readW
  deriving DecidableEq, Repr

instance : Fintype BitExp where
  elems := {.readU, .readV, .readW}
  complete := fun e ↦ by cases e <;> simp

def bitObs (e : BitExp) (θ : XorWorld) : Bool :=
  match e with
  | .readU => θ.1
  | .readV => θ.2.1
  | .readW => θ.2.2

def bitReqComp (e : BitExp) : Finset BitExp := {e}

def unitBitWeight (_ : BitExp) : ℝ := 1

/-- Leaf validity predicate `0 ≤ p ≤ 1` for binary `[0, 1]`-valued randomized-terminal trees. -/
def ExpTree.ProbLeaves {E Y : Type*} : ExpTree E Y ℝ → Prop
  | .stop p => 0 ≤ p ∧ p ≤ 1
  | .run _ k => ∀ y, (k y).ProbLeaves

theorem ExpTree.ProbLeaves.eval_mem {Θ E Y : Type*} (obs : E → Θ → Y)
    {T : ExpTree E Y ℝ} (hProb : T.ProbLeaves) (θ : Θ) :
    0 ≤ T.eval obs θ ∧ T.eval obs θ ≤ 1 := by
  induction T with
  | stop _ => exact hProb
  | run e _ ih => exact ih (obs e θ) (hProb (obs e θ))

/-- Saddle-point basis `{0, 1/2, 1}` realizing the binary simplex LP on `XorWorld`. -/
inductive XorSaddleAct : Type
  | zero | half | one
  deriving DecidableEq, Repr

instance : Fintype XorSaddleAct where
  elems := {.zero, .half, .one}
  complete := fun a ↦ by cases a <;> simp

instance : Nonempty XorSaddleAct := ⟨.half⟩

noncomputable def XorSaddleAct.toProb : XorSaddleAct → ℝ
  | .zero => 0
  | .half => 1 / 2
  | .one => 1

theorem XorSaddleAct.toProb_mem (a : XorSaddleAct) :
    0 ≤ a.toProb ∧ a.toProb ≤ 1 := by
  cases a <;> norm_num [XorSaddleAct.toProb]

noncomputable def xorSaddleRegret (θ : XorWorld) (a : XorSaddleAct) : ℝ :=
  xorMixedRegret θ a.toProb

/-- Randomized-terminal Bellman minimax value on `XorWorld`, defined directly as an instance of
the general simplex-leaf Bellman recursion `bellmanRandMinimax` (`F_h_rand`) with
`A = Finset.univ : Finset Bool` and `r = xorRegret`. -/
noncomputable abbrev xorRandBellman (h : ℕ) (V : Finset XorWorld)
    (U : Finset BitExp) (b : ℝ) : ℝ :=
  bellmanRandMinimax bitObs bitReqComp unitBitWeight (Finset.univ : Finset Bool) xorRegret h V U b

theorem stopRegret_xorSaddle_le_continuous {V : Finset XorWorld} (hV : V.Nonempty)
    {p : ℝ} (hp : 0 ≤ p ∧ p ≤ 1) :
    stopRegret xorSaddleRegret V ≤ V.sup' hV fun θ ↦ xorMixedRegret θ p := by
  rw [stopRegret_eq xorSaddleRegret hV]
  by_cases hboth : (∃ θ₀ ∈ V, xorTarget θ₀ = false) ∧ (∃ θ₁ ∈ V, xorTarget θ₁ = true)
  · rcases hboth with ⟨⟨θ₀, hθ₀, hpar₀⟩, ⟨θ₁, hθ₁, hpar₁⟩⟩
    refine le_trans (Finset.inf'_le _ (Finset.mem_univ XorSaddleAct.half)) ?_
    have hhalf : V.sup' hV (fun θ ↦ xorSaddleRegret θ .half) ≤ 1 / 2 := by
      refine Finset.sup'_le hV _ fun θ _ ↦ ?_
      dsimp [xorSaddleRegret, XorSaddleAct.toProb, xorMixedRegret, xorRegret]
      cases xorTarget θ <;> norm_num
    have hle₀ := Finset.le_sup' (fun θ ↦ xorMixedRegret θ p) hθ₀
    have hle₁ := Finset.le_sup' (fun θ ↦ xorMixedRegret θ p) hθ₁
    have hv₀ : xorMixedRegret θ₀ p = p := by simp [xorMixedRegret, xorRegret, hpar₀]
    have hv₁ : xorMixedRegret θ₁ p = 1 - p := by simp [xorMixedRegret, xorRegret, hpar₁]
    linarith
  · by_cases hexFalse : ∃ θ₀ ∈ V, xorTarget θ₀ = false
    · refine le_trans (Finset.inf'_le _ (Finset.mem_univ XorSaddleAct.zero)) ?_
      have hzero : V.sup' hV (fun θ ↦ xorSaddleRegret θ .zero) ≤ 0 := by
        refine Finset.sup'_le hV _ fun θ hθ ↦ ?_
        cases hpar : xorTarget θ with
        | false => simp [xorSaddleRegret, XorSaddleAct.toProb, xorMixedRegret, xorRegret, hpar]
        | true => exact False.elim (hboth ⟨hexFalse, ⟨θ, hθ, hpar⟩⟩)
      rcases hV with ⟨θ₀, hθ₀⟩
      exact le_trans hzero (le_trans (xorMixedRegret_nonneg θ₀ hp)
        (Finset.le_sup' (fun θ ↦ xorMixedRegret θ p) hθ₀))
    · refine le_trans (Finset.inf'_le _ (Finset.mem_univ XorSaddleAct.one)) ?_
      have hone : V.sup' hV (fun θ ↦ xorSaddleRegret θ .one) ≤ 0 := by
        refine Finset.sup'_le hV _ fun θ hθ ↦ ?_
        cases hpar : xorTarget θ with
        | true => simp [xorSaddleRegret, XorSaddleAct.toProb, xorMixedRegret, xorRegret, hpar]
        | false => exact False.elim (hexFalse ⟨θ, hθ, hpar⟩)
      rcases hV with ⟨θ₀, hθ₀⟩
      exact le_trans hone (le_trans (xorMixedRegret_nonneg θ₀ hp)
        (Finset.le_sup' (fun θ ↦ xorMixedRegret θ p) hθ₀))

theorem randStopRegret_xor_eq_stopRegret_saddle (V : Finset XorWorld) :
    randStopRegret (Finset.univ : Finset Bool) xorRegret V = stopRegret xorSaddleRegret V := by
  by_cases hV : V.Nonempty
  · have hA : (Finset.univ : Finset Bool).Nonempty := Finset.univ_nonempty
    obtain ⟨⟨lamStar, hStarSimp, hStarEq⟩, hLb, _⟩ :=
      prop7C_1_randStopRegret_attained_and_lp hV hA xorRegret
    refine le_antisymm ?_ ?_
    · rcases Finset.exists_mem_eq_inf' Finset.univ_nonempty
        (fun a : XorSaddleAct ↦ V.sup' hV fun θ ↦ xorSaddleRegret θ a) with ⟨aStar, _, haEq⟩
      rw [stopRegret_eq xorSaddleRegret hV, haEq]
      have hsimp := isProbSimplex_boolSimplexOfProb aStar.toProb_mem
      have hle := hLb (boolSimplexOfProb aStar.toProb) hsimp
      have hcongr : (V.sup' hV fun θ ↦ mixedActRegret Finset.univ xorRegret θ
          (boolSimplexOfProb aStar.toProb)) = V.sup' hV fun θ ↦ xorSaddleRegret θ aStar := by
        congr 1; funext θ
        rw [mixedActRegret_bool_eq hsimp]
        rfl
      rwa [hcongr] at hle
    · rw [← hStarEq]
      have hp : 0 ≤ lamStar true ∧ lamStar true ≤ 1 := hStarSimp.mem_Icc true
      have hle := stopRegret_xorSaddle_le_continuous hV hp
      have hcongr : (V.sup' hV fun θ ↦ xorMixedRegret θ (lamStar true)) =
          V.sup' hV fun θ ↦ mixedActRegret Finset.univ xorRegret θ lamStar := by
        congr 1; funext θ
        exact (mixedActRegret_bool_eq hStarSimp).symm
      rwa [hcongr] at hle
  · simp [randStopRegret, stopRegret, hV]

/-- Exact equivalence between the general simplex-leaf Bellman value `xorRandBellman`
(`= bellmanRandMinimax ... Finset.univ xorRegret`) and the finite `{0, 1/2, 1}` saddle Bellman
recursion. -/
theorem xorRandBellman_eq_saddle_bellman (h : ℕ) (V : Finset XorWorld)
    (U : Finset BitExp) (b : ℝ) :
    xorRandBellman h V U b =
      bellmanMinimax bitObs bitReqComp unitBitWeight xorSaddleRegret h V U b := by
  induction h generalizing V U b with
  | zero => exact randStopRegret_xor_eq_stopRegret_saddle V
  | succ h ih =>
    unfold xorRandBellman
    simp only [bellmanRandMinimax, bellmanMinimax]
    by_cases hV : V.Nonempty
    · simp only [hV, ↓reduceDIte, randStopRegret_xor_eq_stopRegret_saddle V]
      by_cases hFeas : (feasibleExps bitReqComp unitBitWeight U b).Nonempty
      · simp only [hFeas, ↓reduceDIte]
        congr 1
        have hfn : (fun e : BitExp ↦ (V.image (bitObs e)).sup' (hV.image (bitObs e)) fun y ↦
            bellmanRandMinimax bitObs bitReqComp unitBitWeight Finset.univ xorRegret h
              (obsFiber bitObs V e y) (U ∪ bitReqComp e) (b - incCost unitBitWeight (bitReqComp e) U)) =
          (fun e : BitExp ↦ (V.image (bitObs e)).sup' (hV.image (bitObs e)) fun y ↦
            bellmanMinimax bitObs bitReqComp unitBitWeight xorSaddleRegret h
              (obsFiber bitObs V e y) (U ∪ bitReqComp e) (b - incCost unitBitWeight (bitReqComp e) U)) := by
          funext e
          congr 1
          funext y
          exact ih _ _ _
        rw [hfn]
      · simp only [hFeas, ↓reduceDIte]
    · simp only [hV, ↓reduceDIte]

/-- Exact continuous `[0, 1]` soundness and attainability of `xorRandBellman`. -/
theorem xorRandBellman_continuous_exact (h : ℕ) {V : Finset XorWorld} (hV : V.Nonempty)
    (U : Finset BitExp) (b : ℝ) :
    (∀ T : ExpTree BitExp Bool ℝ,
      T.Admissible bitObs bitReqComp unitBitWeight h U b V → T.ProbLeaves →
      xorRandBellman h V U b ≤ T.maxRegret bitObs xorMixedRegret V) ∧
    (∃ T : ExpTree BitExp Bool ℝ,
      T.Admissible bitObs bitReqComp unitBitWeight h U b V ∧ T.ProbLeaves ∧
      T.maxRegret bitObs xorMixedRegret V = xorRandBellman h V U b) := by
  have hId := prop7C_1_bellmanRand_exact_identity bitObs bitReqComp unitBitWeight
    (Finset.univ_nonempty : (Finset.univ : Finset Bool).Nonempty) xorRegret h hV U b
  refine ⟨fun T hAdm hProb ↦ ?_, ?_⟩
  · let Tsimp : ExpTree BitExp Bool (Bool → ℝ) := T.mapAct boolSimplexOfProb
    have hAdmS : Tsimp.Admissible bitObs bitReqComp unitBitWeight h U b V :=
      (ExpTree.admissible_mapAct _ _ _ _ h U b V T).mpr hAdm
    have hSimpS : Tsimp.SimplexLeaves (Finset.univ : Finset Bool) := by
      dsimp [Tsimp]
      clear hAdmS hAdm hId Tsimp
      induction T with
      | stop p => exact isProbSimplex_boolSimplexOfProb hProb
      | run _ _ ih => intro y; exact ih y (hProb y)
    have hle := hId.1 Tsimp hAdmS hSimpS
    have hEqReg : Tsimp.maxRegret bitObs (mixedActRegret Finset.univ xorRegret) V =
        T.maxRegret bitObs xorMixedRegret V := by
      dsimp [Tsimp]
      rw [ExpTree.maxRegret_mapAct]
      unfold ExpTree.maxRegret
      simp only [hV, ↓reduceDIte]
      congr 1; funext θ
      have hp := hProb.eval_mem bitObs θ
      exact mixedActRegret_bool_eq (isProbSimplex_boolSimplexOfProb hp)
    rwa [hEqReg] at hle
  · obtain ⟨Tsimp, hAdmS, hSimpS, hEqS⟩ := hId.2
    let Tprob : ExpTree BitExp Bool ℝ := Tsimp.mapAct (fun lam ↦ lam true)
    have hAdmP : Tprob.Admissible bitObs bitReqComp unitBitWeight h U b V :=
      (ExpTree.admissible_mapAct _ _ _ _ h U b V Tsimp).mpr hAdmS
    have hProbP : Tprob.ProbLeaves := by
      clear hAdmS hEqS hAdmP hId
      induction Tsimp with
      | stop lam => exact hSimpS.mem_Icc true
      | run _ _ ih => intro y; exact ih y (hSimpS y)
    have hSimpEval : ∀ θ : XorWorld,
        IsProbSimplex (Finset.univ : Finset Bool) (Tsimp.eval bitObs θ) := by
      clear hAdmS hEqS hAdmP hProbP hId
      induction Tsimp with
      | stop _ => intro _; exact hSimpS
      | run e _ ih => intro θ; exact ih (bitObs e θ) (hSimpS (bitObs e θ)) θ
    refine ⟨Tprob, hAdmP, hProbP, ?_⟩
    change Tprob.maxRegret bitObs xorMixedRegret V =
      bellmanRandMinimax bitObs bitReqComp unitBitWeight Finset.univ xorRegret h V U b
    rw [← hEqS]
    dsimp [Tprob]
    rw [ExpTree.maxRegret_mapAct]
    unfold ExpTree.maxRegret
    simp only [hV, ↓reduceDIte]
    congr 1; funext θ
    exact (mixedActRegret_bool_eq (hSimpEval θ)).symm

private theorem bitIncCost_eq_one_of_notMem {e : BitExp} {U : Finset BitExp} (he : e ∉ U) :
    incCost unitBitWeight (bitReqComp e) U = 1 := by
  have hsdiff : bitReqComp e \ U = {e} := by
    ext x; simp only [bitReqComp, Finset.mem_sdiff, Finset.mem_singleton]
    exact ⟨fun h ↦ h.1, fun hx ↦ ⟨hx, hx ▸ he⟩⟩
  simp [incCost, hsdiff, unitBitWeight]

/-- Polymorphic two-world leaf-collision lemma (`b < 1`): if `θ₀, θ₁ ∈ V` agree on all already-paid
bits `U` and remaining budget `b < 1`, no unread bit is affordable so `T` reaches the exact same
terminal action on `θ₀` and `θ₁`. -/
theorem xor_two_world_eval_eq {α : Type*} (h : ℕ) (U : Finset BitExp) {b : ℝ} (hb : b < 1)
    (V : Finset XorWorld) {θ₀ θ₁ : XorWorld} (hθ₀ : θ₀ ∈ V) (hθ₁ : θ₁ ∈ V)
    (hagree : ∀ e ∈ U, bitObs e θ₀ = bitObs e θ₁)
    (T : ExpTree BitExp Bool α)
    (hAdm : T.Admissible bitObs bitReqComp unitBitWeight h U b V) :
    T.eval bitObs θ₀ = T.eval bitObs θ₁ := by
  induction h generalizing U b V T with
  | zero =>
    cases T with
    | stop _ => rfl
    | run _ _ => exact False.elim hAdm
  | succ h ih =>
    cases T with
    | stop _ => rfl
    | run e k =>
      rcases hAdm with ⟨hcost, hcont⟩
      have heU : e ∈ U := Classical.byContradiction fun he ↦ by
        linarith [bitIncCost_eq_one_of_notMem he]
      have hinc0 : incCost unitBitWeight (bitReqComp e) U = 0 :=
        incCost_of_subset unitBitWeight (Finset.singleton_subset_iff.mpr heU)
      have hU' : U ∪ bitReqComp e = U :=
        Finset.union_eq_left.mpr (Finset.singleton_subset_iff.mpr heU)
      have heq_obs : bitObs e θ₀ = bitObs e θ₁ := hagree e heU
      let y := bitObs e θ₀
      have hθ₀_fib : θ₀ ∈ obsFiber bitObs V e y := (mem_obsFiber bitObs V e y θ₀).mpr ⟨hθ₀, rfl⟩
      have hθ₁_fib : θ₁ ∈ obsFiber bitObs V e y :=
        (mem_obsFiber bitObs V e y θ₁).mpr ⟨hθ₁, heq_obs.symm⟩
      dsimp only [ExpTree.eval]
      rw [← heq_obs]
      exact ih (U ∪ bitReqComp e) (by linarith) (obsFiber bitObs V e y) hθ₀_fib hθ₁_fib
        (by rw [hU']; exact hagree) (k y) (hcont y ⟨θ₀, hθ₀_fib⟩)

/-- Polymorphic four-world leaf-collision lemma (`b < 2`, `U ⊆ {readW}`): whenever all four
`(u, v, wVal)` worlds belong to `V` and at most `readW` is paid with remaining budget `b < 2`,
every admissible tree `T` maps two opposite-parity worlds `θ₀, θ₁ ∈ V` to the exact same leaf. -/
theorem xor_four_world_eval_collision {α : Type*} (h : ℕ) (wVal : Bool)
    (U : Finset BitExp) (hU : U ⊆ {.readW}) {b : ℝ} (hb : b < 2)
    (V : Finset XorWorld) (hfour : ∀ u v : Bool, (u, v, wVal) ∈ V)
    (T : ExpTree BitExp Bool α)
    (hAdm : T.Admissible bitObs bitReqComp unitBitWeight h U b V) :
    ∃ θ₀ ∈ V, ∃ θ₁ ∈ V,
      xorTarget θ₀ = false ∧ xorTarget θ₁ = true ∧ T.eval bitObs θ₀ = T.eval bitObs θ₁ := by
  induction h generalizing U b V T with
  | zero =>
    cases T with
    | stop _ =>
      exact ⟨(false, false, wVal), hfour false false, (true, false, wVal), hfour true false,
        rfl, rfl, rfl⟩
    | run _ _ => exact False.elim hAdm
  | succ h ih =>
    cases T with
    | stop _ =>
      exact ⟨(false, false, wVal), hfour false false, (true, false, wVal), hfour true false,
        rfl, rfl, rfl⟩
    | run e k =>
      rcases hAdm with ⟨hcost, hcont⟩
      cases e with
      | readW =>
        have hU' : U ∪ bitReqComp .readW ⊆ {.readW} :=
          Finset.union_subset hU (Finset.Subset.refl _)
        have hinc_nn :=
          incCost_nonneg (w := unitBitWeight) (fun _ ↦ by norm_num [unitBitWeight])
            (bitReqComp .readW) U
        have hfour' : ∀ u v : Bool, (u, v, wVal) ∈ obsFiber bitObs V .readW wVal := fun u v ↦
          (mem_obsFiber bitObs V .readW wVal _).mpr ⟨hfour u v, rfl⟩
        obtain ⟨θ₀, hθ₀, θ₁, hθ₁, hp₀, hp₁, hev⟩ :=
          ih _ hU' (by linarith) _ hfour' (k wVal)
            (hcont wVal ⟨(false, false, wVal), hfour' false false⟩)
        rcases (mem_obsFiber bitObs V .readW wVal θ₀).mp hθ₀ with ⟨hθ₀V, hobs₀⟩
        rcases (mem_obsFiber bitObs V .readW wVal θ₁).mp hθ₁ with ⟨hθ₁V, hobs₁⟩
        exact ⟨θ₀, hθ₀V, θ₁, hθ₁V, hp₀, hp₁, by simp [ExpTree.eval, hobs₀, hobs₁, hev]⟩
      | readU =>
        have hnot : BitExp.readU ∉ U := fun hm ↦ by cases Finset.mem_singleton.mp (hU hm)
        have hinc1 := bitIncCost_eq_one_of_notMem hnot
        have hθ₀ : (false, false, wVal) ∈ obsFiber bitObs V .readU false :=
          (mem_obsFiber bitObs V .readU false _).mpr ⟨hfour false false, rfl⟩
        have hθ₁ : (false, true, wVal) ∈ obsFiber bitObs V .readU false :=
          (mem_obsFiber bitObs V .readU false _).mpr ⟨hfour false true, rfl⟩
        have hagree : ∀ e' ∈ U ∪ bitReqComp .readU,
            bitObs e' (false, false, wVal) = bitObs e' (false, true, wVal) := fun e' he' ↦ by
          rcases Finset.mem_union.mp he' with heU | heR <;>
            [rw [Finset.mem_singleton.mp (hU heU)]; rw [Finset.mem_singleton.mp heR]] <;> rfl
        have hev := xor_two_world_eval_eq h _ (by linarith) _ hθ₀ hθ₁ hagree
          (k false) (hcont false ⟨_, hθ₀⟩)
        exact ⟨(false, false, wVal), hfour false false, (false, true, wVal), hfour false true,
          rfl, rfl, hev⟩
      | readV =>
        have hnot : BitExp.readV ∉ U := fun hm ↦ by cases Finset.mem_singleton.mp (hU hm)
        have hinc1 := bitIncCost_eq_one_of_notMem hnot
        have hθ₀ : (false, false, wVal) ∈ obsFiber bitObs V .readV false :=
          (mem_obsFiber bitObs V .readV false _).mpr ⟨hfour false false, rfl⟩
        have hθ₁ : (true, false, wVal) ∈ obsFiber bitObs V .readV false :=
          (mem_obsFiber bitObs V .readV false _).mpr ⟨hfour true false, rfl⟩
        have hagree : ∀ e' ∈ U ∪ bitReqComp .readV,
            bitObs e' (false, false, wVal) = bitObs e' (true, false, wVal) := fun e' he' ↦ by
          rcases Finset.mem_union.mp he' with heU | heR <;>
            [rw [Finset.mem_singleton.mp (hU heU)]; rw [Finset.mem_singleton.mp heR]] <;> rfl
        have hev := xor_two_world_eval_eq h _ (by linarith) _ hθ₀ hθ₁ hagree
          (k false) (hcont false ⟨_, hθ₀⟩)
        exact ⟨(false, false, wVal), hfour false false, (true, false, wVal), hfour true false,
          rfl, rfl, hev⟩

private theorem det_regret_ge_one_of_collision {V : Finset XorWorld} {T : ExpTree BitExp Bool Bool}
    {θ₀ θ₁ : XorWorld} (hθ₀ : θ₀ ∈ V) (hθ₁ : θ₁ ∈ V)
    (hp₀ : xorTarget θ₀ = false) (hp₁ : xorTarget θ₁ = true)
    (hev : T.eval bitObs θ₀ = T.eval bitObs θ₁) :
    1 ≤ T.maxRegret bitObs xorRegret V := by
  rw [ExpTree.maxRegret_eq bitObs xorRegret T ⟨θ₀, hθ₀⟩]
  cases ha : T.eval bitObs θ₀ with
  | false =>
    have h1 : xorRegret θ₁ (T.eval bitObs θ₁) = 1 := by simp [← hev, ha, xorRegret, hp₁]
    rw [← h1]; exact Finset.le_sup' (fun θ ↦ xorRegret θ (T.eval bitObs θ)) hθ₁
  | true =>
    have h0 : xorRegret θ₀ (T.eval bitObs θ₀) = 1 := by simp [ha, xorRegret, hp₀]
    rw [← h0]; exact Finset.le_sup' (fun θ ↦ xorRegret θ (T.eval bitObs θ)) hθ₀

private theorem rand_regret_ge_half_of_collision {V : Finset XorWorld} {T : ExpTree BitExp Bool ℝ}
    {θ₀ θ₁ : XorWorld} (hθ₀ : θ₀ ∈ V) (hθ₁ : θ₁ ∈ V)
    (hp₀ : xorTarget θ₀ = false) (hp₁ : xorTarget θ₁ = true)
    (hev : T.eval bitObs θ₀ = T.eval bitObs θ₁) :
    (1 / 2 : ℝ) ≤ T.maxRegret bitObs xorMixedRegret V := by
  rw [ExpTree.maxRegret_eq bitObs xorMixedRegret T ⟨θ₀, hθ₀⟩]
  have hle₀ := Finset.le_sup' (fun θ ↦ xorMixedRegret θ (T.eval bitObs θ)) hθ₀
  have hle₁ := Finset.le_sup' (fun θ ↦ xorMixedRegret θ (T.eval bitObs θ)) hθ₁
  have hv₀ : xorMixedRegret θ₀ (T.eval bitObs θ₀) = T.eval bitObs θ₀ := by
    simp [xorMixedRegret, xorRegret, hp₀]
  have hv₁ : xorMixedRegret θ₁ (T.eval bitObs θ₁) = 1 - T.eval bitObs θ₀ := by
    simp [← hev, xorMixedRegret, xorRegret, hp₁]
  linarith

/-- Optimal budget-`2` deterministic experiment tree reading `u` then `v` (ignoring `w`). -/
def optXorTree : ExpTree BitExp Bool Bool :=
  .run .readU fun u ↦ .run .readV fun v ↦ .stop (Bool.xor u v)

theorem optXorTree_admissible_and_zero_regret (h : ℕ) :
    optXorTree.Admissible bitObs bitReqComp unitBitWeight (h + 2) ∅ 2 Finset.univ ∧
    optXorTree.maxRegret bitObs xorRegret Finset.univ = 0 := by
  have hcostU : incCost unitBitWeight (bitReqComp .readU) ∅ = 1 :=
    bitIncCost_eq_one_of_notMem (by simp)
  have hcostV : incCost unitBitWeight (bitReqComp .readV) (∅ ∪ bitReqComp .readU) = 1 :=
    bitIncCost_eq_one_of_notMem (by simp [bitReqComp])
  refine ⟨⟨by linarith, fun _ _ ↦ ⟨by linarith, fun _ _ ↦ by simp [ExpTree.Admissible]⟩⟩, ?_⟩
  rw [ExpTree.maxRegret_eq bitObs xorRegret optXorTree Finset.univ_nonempty]
  refine le_antisymm (Finset.sup'_le Finset.univ_nonempty _ fun θ _ ↦ ?_) ?_
  · simp [optXorTree, ExpTree.eval, bitObs, xorRegret, xorTarget]
  · have hle := Finset.le_sup' (fun θ ↦ xorRegret θ (optXorTree.eval bitObs θ))
      (Finset.mem_univ (false, false, false))
    have h0 : xorRegret (false, false, false) (optXorTree.eval bitObs (false, false, false)) = 0 :=
      by simp [optXorTree, ExpTree.eval, bitObs, xorRegret, xorTarget]
    linarith

private theorem xor_four_world_bellman_values (h : ℕ) (wVal : Bool)
    (U : Finset BitExp) (hU : U ⊆ {.readW}) {b : ℝ} (hb : b < 2)
    (V : Finset XorWorld) (hfour : ∀ u v : Bool, (u, v, wVal) ∈ V) :
    bellmanMinimax bitObs bitReqComp unitBitWeight xorRegret h V U b = 1 ∧
    xorRandBellman h V U b = 1 / 2 := by
  have hV : V.Nonempty := ⟨(false, false, wVal), hfour false false⟩
  have hDetLe : bellmanMinimax bitObs bitReqComp unitBitWeight xorRegret h V U b ≤ 1 := by
    refine le_trans (bellmanMinimax_le_stopRegret _ _ _ _ h hV U b) ?_
    rw [stopRegret_eq xorRegret hV]
    exact le_trans (Finset.inf'_le _ (Finset.mem_univ false))
      (Finset.sup'_le hV _ fun θ _ ↦ (xorRegret_bounds θ false).2)
  have hDetGe : 1 ≤ bellmanMinimax bitObs bitReqComp unitBitWeight xorRegret h V U b := by
    obtain ⟨T, hAdm, hEq⟩ := prop7C_1_bellman_optimality bitObs bitReqComp unitBitWeight xorRegret
      h hV U b
    obtain ⟨θ₀, hθ₀, θ₁, hθ₁, hp₀, hp₁, hev⟩ :=
      xor_four_world_eval_collision h wVal U hU hb V hfour T hAdm
    rw [← hEq]; exact det_regret_ge_one_of_collision hθ₀ hθ₁ hp₀ hp₁ hev
  have hRandLe : xorRandBellman h V U b ≤ 1 / 2 := by
    rw [xorRandBellman_eq_saddle_bellman]
    refine le_trans (bellmanMinimax_le_stopRegret _ _ _ _ h hV U b) ?_
    rw [stopRegret_eq xorSaddleRegret hV]
    refine le_trans (Finset.inf'_le _ (Finset.mem_univ XorSaddleAct.half))
      (Finset.sup'_le hV _ fun θ _ ↦ ?_)
    dsimp [xorSaddleRegret, XorSaddleAct.toProb, xorMixedRegret, xorRegret]
    cases xorTarget θ <;> norm_num
  have hRandGe : (1 / 2 : ℝ) ≤ xorRandBellman h V U b := by
    obtain ⟨T, hAdm, _, hEq⟩ := (xorRandBellman_continuous_exact h hV U b).2
    obtain ⟨θ₀, hθ₀, θ₁, hθ₁, hp₀, hp₁, hev⟩ :=
      xor_four_world_eval_collision h wVal U hU hb V hfour T hAdm
    rw [← hEq]; exact rand_regret_ge_half_of_collision hθ₀ hθ₁ hp₀ hp₁ hev
  exact ⟨le_antisymm hDetLe hDetGe, le_antisymm hRandLe hRandGe⟩

/-- **Counterexample C65(b) Part 1 (Exact Minimax Regret Tables across Budgets `b = 0, 1, 2`)**:
At horizon `h + 2` (in particular `h = 0`, horizon `2`), the deterministic Bellman minimax regret
table across budgets `(0, 1, 2)` is `(1, 1, 0)` and the randomized-terminal Bellman minimax regret
table across budgets `(0, 1, 2)` is `(1 / 2, 1 / 2, 0)`. -/
theorem counterexample_C65b_minimax_tables (h : ℕ) :
    let detF (b : ℝ) :=
      bellmanMinimax bitObs bitReqComp unitBitWeight xorRegret (h + 2) Finset.univ ∅ b
    let randF (b : ℝ) := xorRandBellman (h + 2) Finset.univ ∅ b
    (detF 0 = 1 ∧ detF 1 = 1 ∧ detF 2 = 0) ∧
    (randF 0 = 1 / 2 ∧ randF 1 = 1 / 2 ∧ randF 2 = 0) := by
  have hb0 := xor_four_world_bellman_values (h + 2) false ∅ (Finset.empty_subset _)
    (by norm_num : (0 : ℝ) < 2) Finset.univ (fun _ _ ↦ Finset.mem_univ _)
  have hb1 := xor_four_world_bellman_values (h + 2) false ∅ (Finset.empty_subset _)
    (by norm_num : (1 : ℝ) < 2) Finset.univ (fun _ _ ↦ Finset.mem_univ _)
  obtain ⟨hAdmOpt, hZeroOpt⟩ := optXorTree_admissible_and_zero_regret h
  have hDet2 :
      bellmanMinimax bitObs bitReqComp unitBitWeight xorRegret (h + 2) Finset.univ ∅ 2 = 0 := by
    have hle := prop7C_1_bellman_soundness bitObs bitReqComp unitBitWeight xorRegret
      (h + 2) Finset.univ_nonempty ∅ 2 optXorTree hAdmOpt
    obtain ⟨T, _, hEq⟩ := prop7C_1_bellman_optimality bitObs bitReqComp unitBitWeight xorRegret
      (h + 2) Finset.univ_nonempty ∅ 2
    have hge : 0 ≤ T.maxRegret bitObs xorRegret Finset.univ := by
      rw [ExpTree.maxRegret_eq bitObs xorRegret T Finset.univ_nonempty]
      exact le_trans (xorRegret_bounds (false, false, false) (T.eval bitObs (false, false, false))).1
        (Finset.le_sup' (fun θ ↦ xorRegret θ (T.eval bitObs θ))
          (Finset.mem_univ (false, false, false)))
    linarith
  have hRand2 : xorRandBellman (h + 2) Finset.univ ∅ 2 = 0 := by
    let optRand := optXorTree.mapAct (fun b ↦ if b then (1 : ℝ) else 0)
    have hAdmR : optRand.Admissible bitObs bitReqComp unitBitWeight (h + 2) ∅ 2 Finset.univ :=
      (ExpTree.admissible_mapAct _ _ _ _ (h + 2) ∅ 2 Finset.univ optXorTree).mpr hAdmOpt
    have hProbR : optRand.ProbLeaves := by
      dsimp [optRand, optXorTree, ExpTree.mapAct, ExpTree.ProbLeaves]
      intro u v
      split_ifs <;> norm_num
    have hle := (xorRandBellman_continuous_exact (h + 2) Finset.univ_nonempty ∅ 2).1
      optRand hAdmR hProbR
    have hZeroR : optRand.maxRegret bitObs xorMixedRegret Finset.univ = 0 := by
      rw [ExpTree.maxRegret_mapAct]
      have hcongr : (fun (θ : XorWorld) (a : Bool) ↦ xorMixedRegret θ (if a then 1 else 0)) =
          xorRegret := by
        funext θ a; cases a <;> simp [xorMixedRegret, xorRegret]
      rw [hcongr, hZeroOpt]
    obtain ⟨T, _, hProbT, hEq⟩ :=
      (xorRandBellman_continuous_exact (h + 2) Finset.univ_nonempty ∅ 2).2
    have hge : 0 ≤ T.maxRegret bitObs xorMixedRegret Finset.univ := by
      rw [ExpTree.maxRegret_eq bitObs xorMixedRegret T Finset.univ_nonempty]
      exact le_trans
        (xorMixedRegret_nonneg (false, false, false)
          (hProbT.eval_mem bitObs (false, false, false)))
        (Finset.le_sup' (fun θ ↦ xorMixedRegret θ (T.eval bitObs θ))
          (Finset.mem_univ (false, false, false)))
    linarith
  exact ⟨⟨hb0.1, hb1.1, hDet2⟩, ⟨hb0.2, hb1.2, hRand2⟩⟩

/-- **Counterexample C65(b) Part 2 (Irrelevant-Variable Separation: Task Actionability vs. `|V|`)**:
1. Optimal budget-`2` reading of `(u, v)` achieves `0` regret while leaving every posterior leaf
   candidate set `V_{u,v} = {(u, v, false), (u, v, true)}` of size `2` (`w` unidentified);
2. Spending step-1 budget `1` to read the irrelevant bit `w` halves `|V|` from `8` to `4` on every
   outcome `wVal ∈ {false, true}`, yet degrades remaining budget-`1` minimax regret to `1`
   (deterministic) and `1 / 2` (randomized), so every budget-`2` tree starting with `readW` has
   worst-case deterministic regret `1` and randomized regret `≥ 1 / 2`. -/
theorem counterexample_C65b_irrelevant_bit_separation (h : ℕ) :
    (Finset.univ : Finset XorWorld).card = 8 ∧
    (∀ u v : Bool,
      let V_uv := obsFiber bitObs (obsFiber bitObs Finset.univ .readU u) .readV v
      V_uv = {(u, v, false), (u, v, true)} ∧ V_uv.card = 2) ∧
    (∀ wVal : Bool,
      let V_w := obsFiber bitObs Finset.univ .readW wVal
      V_w.card = 4 ∧
      bellmanMinimax bitObs bitReqComp unitBitWeight xorRegret h V_w {.readW} 1 = 1 ∧
      xorRandBellman h V_w {.readW} 1 = 1 / 2) ∧
    (∀ k : Bool → ExpTree BitExp Bool Bool,
      (ExpTree.run .readW k).Admissible bitObs bitReqComp unitBitWeight (h + 1) ∅ 2 Finset.univ →
      (ExpTree.run .readW k).maxRegret bitObs xorRegret Finset.univ = 1) ∧
    (∀ k : Bool → ExpTree BitExp Bool ℝ,
      (ExpTree.run .readW k).Admissible bitObs bitReqComp unitBitWeight (h + 1) ∅ 2 Finset.univ →
      (1 / 2 : ℝ) ≤ (ExpTree.run .readW k).maxRegret bitObs xorMixedRegret Finset.univ) := by
  have hincW : incCost unitBitWeight (bitReqComp .readW) ∅ = 1 :=
    bitIncCost_eq_one_of_notMem (by simp)
  refine ⟨xorWorld_univ_card, fun u v ↦ by cases u <;> cases v <;> decide, ?_, ?_, ?_⟩
  · intro wVal
    have hcard : (obsFiber bitObs Finset.univ .readW wVal).card = 4 := by cases wVal <;> decide
    have hfour : ∀ u v : Bool, (u, v, wVal) ∈ obsFiber bitObs Finset.univ .readW wVal :=
      fun u v ↦ (mem_obsFiber bitObs Finset.univ .readW wVal _).mpr ⟨Finset.mem_univ _, rfl⟩
    obtain ⟨hDet, hRand⟩ := xor_four_world_bellman_values h wVal {.readW} (Finset.Subset.refl _)
      (by norm_num : (1 : ℝ) < 2) _ hfour
    exact ⟨hcard, hDet, hRand⟩
  · intro k hAdm
    rcases hAdm with ⟨_, hcont⟩
    have hfour : ∀ u v : Bool, (u, v, false) ∈ obsFiber bitObs Finset.univ .readW false :=
      fun u v ↦ (mem_obsFiber bitObs Finset.univ .readW false _).mpr ⟨Finset.mem_univ _, rfl⟩
    obtain ⟨θ₀, hθ₀, θ₁, hθ₁, hp₀, hp₁, hev⟩ :=
      xor_four_world_eval_collision h false (∅ ∪ bitReqComp .readW) (by simp [bitReqComp])
        (by linarith) _ hfour (k false) (hcont false ⟨(false, false, false), hfour false false⟩)
    rcases (mem_obsFiber bitObs Finset.univ .readW false θ₀).mp hθ₀ with ⟨hθ₀U, hobs₀⟩
    rcases (mem_obsFiber bitObs Finset.univ .readW false θ₁).mp hθ₁ with ⟨hθ₁U, hobs₁⟩
    have hge := det_regret_ge_one_of_collision (T := .run .readW k) hθ₀U hθ₁U hp₀ hp₁
      (by simp [ExpTree.eval, hobs₀, hobs₁, hev])
    have hle : (ExpTree.run .readW k).maxRegret bitObs xorRegret Finset.univ ≤ 1 := by
      rw [ExpTree.maxRegret_eq bitObs xorRegret _ Finset.univ_nonempty]
      exact Finset.sup'_le Finset.univ_nonempty _ fun θ _ ↦ (xorRegret_bounds θ _).2
    exact le_antisymm hle hge
  · intro k hAdm
    rcases hAdm with ⟨_, hcont⟩
    have hfour : ∀ u v : Bool, (u, v, false) ∈ obsFiber bitObs Finset.univ .readW false :=
      fun u v ↦ (mem_obsFiber bitObs Finset.univ .readW false _).mpr ⟨Finset.mem_univ _, rfl⟩
    obtain ⟨θ₀, hθ₀, θ₁, hθ₁, hp₀, hp₁, hev⟩ :=
      xor_four_world_eval_collision h false (∅ ∪ bitReqComp .readW) (by simp [bitReqComp])
        (by linarith) _ hfour (k false) (hcont false ⟨(false, false, false), hfour false false⟩)
    rcases (mem_obsFiber bitObs Finset.univ .readW false θ₀).mp hθ₀ with ⟨hθ₀U, hobs₀⟩
    rcases (mem_obsFiber bitObs Finset.univ .readW false θ₁).mp hθ₁ with ⟨hθ₁U, hobs₁⟩
    exact rand_regret_ge_half_of_collision (T := .run .readW k) hθ₀U hθ₁U hp₀ hp₁
      (by simp [ExpTree.eval, hobs₀, hobs₁, hev])

/-! ## Section 3: Proposition 7C(2) — Normalized Transcript Laws & Within-Budget TV Lower Bound -/

/-- Genuine probability mass function on finite transcript space `T`: pointwise nonnegative and
summing to `1`. -/
def IsTranscriptPMF {T : Type*} [Fintype T] (P : T → ℝ) : Prop :=
  (∀ t : T, 0 ≤ P t) ∧ (∑ t : T, P t) = 1

theorem IsTranscriptPMF.le_one {T : Type*} [Fintype T] {P : T → ℝ}
    (hP : IsTranscriptPMF P) (t : T) : P t ≤ 1 :=
  (Finset.single_le_sum (fun t' _ ↦ hP.1 t') (Finset.mem_univ t)).trans (le_of_eq hP.2)

/-- Total variation distance `TV(P₀, P₁) = (1 / 2) * ∑_{t ∈ T} |P₀(t) - P₁(t)|` on finite
transcript space `T`. -/
noncomputable def tvDist {T : Type*} [Fintype T] (P₀ P₁ : T → ℝ) : ℝ :=
  (1 / 2 : ℝ) * ∑ t : T, |P₀ t - P₁ t|

theorem tvDist_nonneg {T : Type*} [Fintype T] (P₀ P₁ : T → ℝ) : 0 ≤ tvDist P₀ P₁ :=
  mul_nonneg (by norm_num) (Finset.sum_nonneg fun t _ ↦ abs_nonneg (P₀ t - P₁ t))

theorem tvDist_le_one {T : Type*} [Fintype T] {P₀ P₁ : T → ℝ}
    (hP₀ : IsTranscriptPMF P₀) (hP₁ : IsTranscriptPMF P₁) :
    tvDist P₀ P₁ ≤ 1 := by
  unfold tvDist
  have hsum : (∑ t : T, |P₀ t - P₁ t|) ≤ ∑ t : T, (P₀ t + P₁ t) := by
    refine Finset.sum_le_sum fun t _ ↦ ?_
    have h0 := hP₀.1 t
    have h1 := hP₁.1 t
    rcases le_total (P₀ t) (P₁ t) with hle | hle
    · rw [abs_of_nonpos (sub_nonpos.mpr hle)]; linarith
    · rw [abs_of_nonneg (sub_nonneg.mpr hle)]; linarith
  rw [Finset.sum_add_distrib, hP₀.2, hP₁.2] at hsum
  linarith

theorem tvDist_eq_zero_iff {T : Type*} [Fintype T] (P₀ P₁ : T → ℝ) :
    tvDist P₀ P₁ = 0 ↔ P₀ = P₁ := by
  unfold tvDist
  constructor
  · intro h
    have hsum : (∑ t : T, |P₀ t - P₁ t|) = 0 := by linarith
    have hall := (Finset.sum_eq_zero_iff_of_nonneg fun t _ ↦ abs_nonneg (P₀ t - P₁ t)).mp hsum
    funext t
    exact sub_eq_zero.mp (abs_eq_zero.mp (hall t (Finset.mem_univ t)))
  · rintro rfl; simp

/-- Expected terminal loss under transcript distribution `P : T → ℝ` and randomized binary
decision kernel `κ : T → ℝ` (selecting `a₀` with probability `κ t` and `a₁` with `1 - κ t`). -/
def binaryExpectedLoss {Θ A T : Type*} [Fintype T]
    (loss : Θ → A → ℝ) (a₀ a₁ : A) (θ : Θ) (P κ : T → ℝ) : ℝ :=
  ∑ t : T, P t * (κ t * loss θ a₀ + (1 - κ t) * loss θ a₁)

theorem binaryExpectedLoss_complementary {Θ A T : Type*} [Fintype T]
    (loss : Θ → A → ℝ) {θ₀ θ₁ : Θ} {a₀ a₁ : A}
    (h00 : loss θ₀ a₀ = 0) (h01 : loss θ₀ a₁ = 1)
    (h10 : loss θ₁ a₀ = 1) (h11 : loss θ₁ a₁ = 0)
    (P₀ P₁ κ : T → ℝ) :
    binaryExpectedLoss loss a₀ a₁ θ₀ P₀ κ = (∑ t : T, P₀ t * (1 - κ t)) ∧
    binaryExpectedLoss loss a₀ a₁ θ₁ P₁ κ = (∑ t : T, P₁ t * κ t) := by
  refine ⟨?_, ?_⟩ <;> unfold binaryExpectedLoss <;> simp [h00, h01, h10, h11]

/-- **Proposition 7C(2) (Within-Budget TV-Indistinguishability Minimax Lower Bound, Eq. 6.8)**:
For any genuine probability distributions `P₀, P₁ : T → ℝ` (`IsTranscriptPMF P₀`, `IsTranscriptPMF P₁`)
with `tvDist P₀ P₁ ≤ ν` and any randomized terminal decision kernel `κ : T → ℝ` (`0 ≤ κ t ≤ 1`),
the two complementary error risks sum to at least `1 - ν`, forcing worst-case expected regret
`≥ (1 - ν) / 2`. -/
theorem prop7C_2_tv_minimax_lower_bound {T : Type*} [Fintype T]
    (P₀ P₁ : T → ℝ)
    (hP₀ : IsTranscriptPMF P₀) (hP₁ : IsTranscriptPMF P₁)
    {ν : ℝ} (htv : tvDist P₀ P₁ ≤ ν)
    (κ : T → ℝ) (hκ : ∀ t : T, 0 ≤ κ t ∧ κ t ≤ 1) :
    1 - ν ≤ (∑ t : T, P₀ t * (1 - κ t)) + (∑ t : T, P₁ t * κ t) ∧
    (1 - ν) / 2 ≤ max (∑ t : T, P₀ t * (1 - κ t)) (∑ t : T, P₁ t * κ t) := by
  have hpt : ∀ t : T,
      (1 / 2 : ℝ) * (P₀ t + P₁ t - |P₀ t - P₁ t|) ≤ P₀ t * (1 - κ t) + P₁ t * κ t := by
    intro t
    rcases le_total (P₀ t) (P₁ t) with hle | hle
    · rw [abs_of_nonpos (sub_nonpos.mpr hle)]
      have hmul : 0 ≤ (P₁ t - P₀ t) * κ t := mul_nonneg (sub_nonneg.mpr hle) (hκ t).1
      linarith
    · rw [abs_of_nonneg (sub_nonneg.mpr hle)]
      have hmul : 0 ≤ (P₀ t - P₁ t) * (1 - κ t) :=
        mul_nonneg (sub_nonneg.mpr hle) (sub_nonneg.mpr (hκ t).2)
      linarith
  have hsum_le : (∑ t : T, (1 / 2 : ℝ) * (P₀ t + P₁ t - |P₀ t - P₁ t|)) ≤
      ∑ t : T, (P₀ t * (1 - κ t) + P₁ t * κ t) :=
    Finset.sum_le_sum fun t _ ↦ hpt t
  have hlhs : (∑ t : T, (1 / 2 : ℝ) * (P₀ t + P₁ t - |P₀ t - P₁ t|)) = 1 - tvDist P₀ P₁ := by
    rw [← Finset.mul_sum, Finset.sum_sub_distrib, Finset.sum_add_distrib, hP₀.2, hP₁.2]
    unfold tvDist; ring
  have hrhs : (∑ t : T, (P₀ t * (1 - κ t) + P₁ t * κ t)) =
      (∑ t : T, P₀ t * (1 - κ t)) + (∑ t : T, P₁ t * κ t) :=
    Finset.sum_add_distrib
  have hsum_bound : 1 - ν ≤ (∑ t : T, P₀ t * (1 - κ t)) + (∑ t : T, P₁ t * κ t) := by linarith
  have h0 := le_max_left (∑ t : T, P₀ t * (1 - κ t)) (∑ t : T, P₁ t * κ t)
  have h1 := le_max_right (∑ t : T, P₀ t * (1 - κ t)) (∑ t : T, P₁ t * κ t)
  exact ⟨hsum_bound, by linarith⟩

/-- Tightness of the Le Cam risk-sum bound `1 - tvDist P₀ P₁` via the maximum-likelihood decision
kernel `κ*(t) = 1` if `P₁(t) ≤ P₀(t)` else `0`. -/
theorem prop7C_2_likelihood_test_attains_sum_bound {T : Type*} [Fintype T]
    (P₀ P₁ : T → ℝ)
    (hP₀ : IsTranscriptPMF P₀) (hP₁ : IsTranscriptPMF P₁) :
    let mlKernel (t : T) : ℝ := if P₁ t ≤ P₀ t then 1 else 0
    (∀ t : T, 0 ≤ mlKernel t ∧ mlKernel t ≤ 1) ∧
    (∑ t : T, P₀ t * (1 - mlKernel t)) + (∑ t : T, P₁ t * mlKernel t) =
      1 - tvDist P₀ P₁ := by
  intro mlKernel
  refine ⟨fun t ↦ by dsimp [mlKernel]; split_ifs <;> norm_num, ?_⟩
  rw [← Finset.sum_add_distrib]
  have hpt : ∀ t : T,
      P₀ t * (1 - mlKernel t) + P₁ t * mlKernel t =
        (1 / 2 : ℝ) * (P₀ t + P₁ t - |P₀ t - P₁ t|) := fun t ↦ by
    dsimp [mlKernel]
    split_ifs with hle
    · rw [abs_of_nonneg (sub_nonneg.mpr hle)]; ring
    · rw [abs_of_nonpos (sub_nonpos.mpr (le_of_not_ge hle))]; ring
  simp_rw [hpt, ← Finset.mul_sum, Finset.sum_sub_distrib, Finset.sum_add_distrib,
    hP₀.2, hP₁.2]
  unfold tvDist; ring

/-- Universal branchwise shared-cost budget and step-horizon admissibility for observation trees
under stochastic experiment outcomes (`obsKernel : E → Θ → Y → ℝ`). -/
def ExpTree.BudgetAdmissible {E Y L J : Type*} [DecidableEq J]
    (reqComp : E → Finset J) (w : J → ℝ) :
    ℕ → Finset J → ℝ → ExpTree E Y L → Prop
  | _, _, _, .stop _ => True
  | 0, _, _, .run _ _ => False
  | h + 1, U, b, .run e k =>
      incCost w (reqComp e) U ≤ b ∧
      ∀ y : Y, (k y).BudgetAdmissible reqComp w h (U ∪ reqComp e)
        (b - incCost w (reqComp e) U)

theorem ExpTree.BudgetAdmissible.toAdmissible {Θ E Y L J : Type*}
    [DecidableEq Y] [DecidableEq J]
    (obs : E → Θ → Y) {reqComp : E → Finset J} {w : J → ℝ}
    {h : ℕ} {U : Finset J} {b : ℝ} (V : Finset Θ) {T : ExpTree E Y L}
    (hB : T.BudgetAdmissible reqComp w h U b) :
    T.Admissible obs reqComp w h U b V := by
  induction h generalizing U b V T with
  | zero =>
    cases T with
    | stop _ => trivial
    | run _ _ => exact False.elim hB
  | succ h ih =>
    cases T with
    | stop _ => trivial
    | run e k =>
      rcases hB with ⟨hcost, hcont⟩
      exact ⟨hcost, fun y _ ↦ ih (obsFiber obs V e y) (hcont y)⟩

/-- Terminal leaf-transcript probability distribution induced by observation tree `T` under
stochastic observation kernel `obsKernel : E → Θ → Y → ℝ`. -/
def ExpTree.leafProb {Θ E Y L : Type*} [Fintype Y] [DecidableEq L]
    (obsKernel : E → Θ → Y → ℝ) : ExpTree E Y L → Θ → L → ℝ
  | .stop l₀, _, l => if l = l₀ then 1 else 0
  | .run e k, θ, l => ∑ y : Y, obsKernel e θ y * (k y).leafProb obsKernel θ l

theorem ExpTree.leafProb_isTranscriptPMF {Θ E Y L : Type*}
    [Fintype Y] [Fintype L] [DecidableEq L]
    {obsKernel : E → Θ → Y → ℝ} (hK : ∀ e θ, IsTranscriptPMF (obsKernel e θ))
    (T : ExpTree E Y L) (θ : Θ) :
    IsTranscriptPMF (T.leafProb obsKernel θ) := by
  induction T with
  | stop l₀ =>
    refine ⟨fun l ↦ by dsimp [ExpTree.leafProb]; split_ifs <;> norm_num, ?_⟩
    simp [ExpTree.leafProb]
  | run e k ih =>
    refine ⟨fun l ↦ Finset.sum_nonneg fun y _ ↦ mul_nonneg ((hK e θ).1 y) ((ih y).1 l), ?_⟩
    dsimp [ExpTree.leafProb]
    rw [Finset.sum_comm]
    have hrow : ∀ y : Y,
        (∑ l : L, obsKernel e θ y * (k y).leafProb obsKernel θ l) = obsKernel e θ y := fun y ↦ by
      rw [← Finset.mul_sum, (ih y).2, mul_one]
    simp_rw [hrow]
    exact (hK e θ).2

/-- Canonical embedding of a deterministic observation map `obs : E → Θ → Y` as a stochastic
observation kernel. -/
def detObsKernel {Θ E Y : Type*} [DecidableEq Y] (obs : E → Θ → Y)
    (e : E) (θ : Θ) (y : Y) : ℝ :=
  if obs e θ = y then 1 else 0

theorem detObsKernel_isTranscriptPMF {Θ E Y : Type*} [Fintype Y] [DecidableEq Y]
    (obs : E → Θ → Y) (e : E) (θ : Θ) :
    IsTranscriptPMF (detObsKernel obs e θ) :=
  ⟨fun _ ↦ by dsimp [detObsKernel]; split_ifs <;> norm_num, by simp [detObsKernel]⟩

/-- A complete sequence of experiment choices and returned observations leading to leaf `l`. -/
inductive ExpTree.TraceTo {E Y L : Type*} :
    ExpTree E Y L → List (E × Y) → L → Prop where
  | stop (l : L) : TraceTo (.stop l) [] l
  | run (e : E) (k : Y → ExpTree E Y L) (y : Y) (tr : List (E × Y)) (l : L) :
      TraceTo (k y) tr l → TraceTo (.run e k) ((e, y) :: tr) l

/-- Leaf labels retain the full observation history, rather than an arbitrary lossy statistic. -/
def ExpTree.RecordsFullHistory {E Y L : Type*} (T : ExpTree E Y L) : Prop :=
  ∀ tr tr' l, T.TraceTo tr l → T.TraceTo tr' l → tr = tr'

theorem ExpTree.recordsFullHistory_stop {E Y L : Type*} (l : L) :
    (ExpTree.stop l : ExpTree E Y L).RecordsFullHistory := by
  intro tr tr' a h h'
  cases h
  cases h'
  rfl

/-- Admissible randomized shared-cost budgeted observation strategy at `(h, U, b)` with internal
random seed `s : Seed` (`seedLaw` normalized) and seed-indexed admissible observation trees
`treeOfSeed s : ExpTree E Y L`. Leaf labels must identify the full experiment/observation path. -/
structure BudgetedObsStrategy (E Y J Seed L : Type*) [Fintype Seed] [DecidableEq J]
    (reqComp : E → Finset J) (w : J → ℝ) (h : ℕ) (U : Finset J) (b : ℝ) where
  seedLaw     : Seed → ℝ
  seedLaw_pmf : IsTranscriptPMF seedLaw
  treeOfSeed  : Seed → ExpTree E Y L
  admissible  : ∀ s : Seed, (treeOfSeed s).BudgetAdmissible reqComp w h U b
  recordsFullHistory : ∀ s : Seed, (treeOfSeed s).RecordsFullHistory

/-- Induced probability distribution `P_θ^π` on the complete visible transcript `(s, l) : Seed × L`
(including internal random seed `s` and realized leaf transcript `l`, Vol. I §4.2 Prop. 7C(2)). -/
def BudgetedObsStrategy.transcriptLaw {Θ E Y J Seed L : Type*}
    [Fintype Y] [Fintype Seed] [DecidableEq L] [DecidableEq J]
    {reqComp : E → Finset J} {w : J → ℝ} {h : ℕ} {U : Finset J} {b : ℝ}
    (π : BudgetedObsStrategy E Y J Seed L reqComp w h U b)
    (obsKernel : E → Θ → Y → ℝ) (θ : Θ) (tl : Seed × L) : ℝ :=
  π.seedLaw tl.1 * (π.treeOfSeed tl.1).leafProb obsKernel θ tl.2

theorem BudgetedObsStrategy.transcriptLaw_isTranscriptPMF {Θ E Y J Seed L : Type*}
    [Fintype Y] [Fintype Seed] [Fintype L] [DecidableEq L] [DecidableEq J]
    {reqComp : E → Finset J} {w : J → ℝ} {h : ℕ} {U : Finset J} {b : ℝ}
    (π : BudgetedObsStrategy E Y J Seed L reqComp w h U b)
    {obsKernel : E → Θ → Y → ℝ} (hK : ∀ e θ, IsTranscriptPMF (obsKernel e θ)) (θ : Θ) :
    IsTranscriptPMF (π.transcriptLaw obsKernel θ) := by
  refine ⟨fun tl ↦ mul_nonneg (π.seedLaw_pmf.1 tl.1)
    ((ExpTree.leafProb_isTranscriptPMF hK (π.treeOfSeed tl.1) θ).1 tl.2), ?_⟩
  dsimp [BudgetedObsStrategy.transcriptLaw]
  rw [Fintype.sum_prod_type]
  have hrow : ∀ s : Seed,
      (∑ l : L, π.seedLaw s * (π.treeOfSeed s).leafProb obsKernel θ l) = π.seedLaw s := fun s ↦ by
    rw [← Finset.mul_sum, (ExpTree.leafProb_isTranscriptPMF hK (π.treeOfSeed s) θ).2, mul_one]
  simp_rw [hrow]
  exact π.seedLaw_pmf.2

/-- **Proposition 7C(2) Admissible Shared-Cost Budgeted-Strategy Minimax Lower Bound (Eq. 6.8)**:
If `θ₀, θ₁ ∈ V` have complementary unique zero-loss actions `a₀, a₁` and every admissible
shared-cost budgeted observation strategy `π` at `(h, U, b)` satisfies
`tvDist (π.transcriptLaw obsKernel θ₀) (π.transcriptLaw obsKernel θ₁) ≤ ν`, then EVERY admissible
budgeted strategy `π` combined with EVERY randomized terminal decision kernel
`κ : Seed × L → ℝ` (`0 ≤ κ t ≤ 1`) incurs worst-case expected regret `≥ (1 - ν) / 2`. -/
theorem prop7C_2_budgeted_strategy_minimax_lower_bound
    {Θ A E Y J Seed L : Type*}
    [Fintype Y] [Fintype Seed] [Fintype L] [DecidableEq L] [DecidableEq J]
    (reqComp : E → Finset J) (w : J → ℝ) (h : ℕ) (U : Finset J) (b : ℝ)
    {obsKernel : E → Θ → Y → ℝ} (hK : ∀ e θ, IsTranscriptPMF (obsKernel e θ))
    (loss : Θ → A → ℝ) {V : Finset Θ} {θ₀ θ₁ : Θ} (hθ₀ : θ₀ ∈ V) (hθ₁ : θ₁ ∈ V)
    {a₀ a₁ : A}
    (h00 : loss θ₀ a₀ = 0) (h01 : loss θ₀ a₁ = 1)
    (h10 : loss θ₁ a₀ = 1) (h11 : loss θ₁ a₁ = 0)
    {ν : ℝ}
    (htv : ∀ π : BudgetedObsStrategy E Y J Seed L reqComp w h U b,
      tvDist (π.transcriptLaw obsKernel θ₀) (π.transcriptLaw obsKernel θ₁) ≤ ν)
    (π : BudgetedObsStrategy E Y J Seed L reqComp w h U b)
    (κ : Seed × L → ℝ) (hκ : ∀ t : Seed × L, 0 ≤ κ t ∧ κ t ≤ 1) :
    1 - ν ≤ binaryExpectedLoss loss a₀ a₁ θ₀ (π.transcriptLaw obsKernel θ₀) κ +
            binaryExpectedLoss loss a₀ a₁ θ₁ (π.transcriptLaw obsKernel θ₁) κ ∧
    (1 - ν) / 2 ≤ max
      (binaryExpectedLoss loss a₀ a₁ θ₀ (π.transcriptLaw obsKernel θ₀) κ)
      (binaryExpectedLoss loss a₀ a₁ θ₁ (π.transcriptLaw obsKernel θ₁) κ) ∧
    (1 - ν) / 2 ≤
      V.sup' ⟨θ₀, hθ₀⟩ fun θ ↦
        binaryExpectedLoss loss a₀ a₁ θ (π.transcriptLaw obsKernel θ) κ := by
  have hP₀ := π.transcriptLaw_isTranscriptPMF hK θ₀
  have hP₁ := π.transcriptLaw_isTranscriptPMF hK θ₁
  obtain ⟨heq₀, heq₁⟩ := binaryExpectedLoss_complementary loss h00 h01 h10 h11
    (π.transcriptLaw obsKernel θ₀) (π.transcriptLaw obsKernel θ₁) κ
  obtain ⟨hsum, hmax⟩ := prop7C_2_tv_minimax_lower_bound
    (π.transcriptLaw obsKernel θ₀) (π.transcriptLaw obsKernel θ₁) hP₀ hP₁ (htv π) κ hκ
  rw [← heq₀, ← heq₁] at hsum hmax
  have hle₀ := Finset.le_sup'
    (fun θ ↦ binaryExpectedLoss loss a₀ a₁ θ (π.transcriptLaw obsKernel θ) κ) hθ₀
  have hle₁ := Finset.le_sup'
    (fun θ ↦ binaryExpectedLoss loss a₀ a₁ θ (π.transcriptLaw obsKernel θ) κ) hθ₁
  exact ⟨hsum, hmax, hmax.trans (max_le hle₀ hle₁)⟩

/-- **Proposition 7C(2) General Normalized Policy-Family Form (Eq. 6.8)**:
For any strategy index type `Pol` whose induced transcript distributions `P π θ` are genuine
probability distributions (`IsTranscriptPMF (P π θ)`) with `tvDist (P π θ₀) (P π θ₁) ≤ ν`,
worst-case candidate expected regret across `θ ∈ V` is at least `(1 - ν) / 2`. -/
theorem prop7C_2_candidate_set_minimax_lower_bound {Θ A Pol T : Type*} [Fintype T]
    (loss : Θ → A → ℝ) {V : Finset Θ} {θ₀ θ₁ : Θ} (hθ₀ : θ₀ ∈ V) (hθ₁ : θ₁ ∈ V)
    {a₀ a₁ : A}
    (h00 : loss θ₀ a₀ = 0) (h01 : loss θ₀ a₁ = 1)
    (h10 : loss θ₁ a₀ = 1) (h11 : loss θ₁ a₁ = 0)
    (P : Pol → Θ → T → ℝ)
    (hP_pmf : ∀ (π : Pol) (θ : Θ), θ ∈ V → IsTranscriptPMF (P π θ))
    {ν : ℝ} (htv : ∀ π : Pol, tvDist (P π θ₀) (P π θ₁) ≤ ν)
    (π : Pol) (κ : T → ℝ) (hκ : ∀ t : T, 0 ≤ κ t ∧ κ t ≤ 1) :
    (1 - ν) / 2 ≤
      V.sup' ⟨θ₀, hθ₀⟩ fun θ ↦ binaryExpectedLoss loss a₀ a₁ θ (P π θ) κ := by
  obtain ⟨heq₀, heq₁⟩ :=
    binaryExpectedLoss_complementary loss h00 h01 h10 h11 (P π θ₀) (P π θ₁) κ
  have hlb := (prop7C_2_tv_minimax_lower_bound (P π θ₀) (P π θ₁)
    (hP_pmf π θ₀ hθ₀) (hP_pmf π θ₁ hθ₁) (htv π) κ hκ).2
  have hle₀ := Finset.le_sup' (fun θ ↦ binaryExpectedLoss loss a₀ a₁ θ (P π θ) κ) hθ₀
  have hle₁ := Finset.le_sup' (fun θ ↦ binaryExpectedLoss loss a₀ a₁ θ (P π θ) κ) hθ₁
  rw [heq₀] at hle₀; rw [heq₁] at hle₁
  exact le_trans hlb (max_le hle₀ hle₁)

/-- **`ν = 0` Complete-Indistinguishability Corollary (Randomized Terminal Decision)**:
When `tvDist P₀ P₁ = 0` (`P₀ = P₁`) for genuine distributions `IsTranscriptPMF P₀, P₁`, every
randomized terminal decision kernel `κ : T → ℝ` (`0 ≤ κ t ≤ 1`) incurs worst-case expected regret
`≥ 1 / 2`, and `κ ≡ 1 / 2` attains `1 / 2`. -/
theorem prop7C_2_zero_tv_randomized {T : Type*} [Fintype T]
    (P₀ P₁ : T → ℝ)
    (hP₀ : IsTranscriptPMF P₀) (hP₁ : IsTranscriptPMF P₁)
    (htv0 : tvDist P₀ P₁ = 0) :
    (∀ κ : T → ℝ, (∀ t : T, 0 ≤ κ t ∧ κ t ≤ 1) →
      (1 / 2 : ℝ) ≤ max (∑ t : T, P₀ t * (1 - κ t)) (∑ t : T, P₁ t * κ t)) ∧
    max (∑ t : T, P₀ t * (1 - (1 / 2 : ℝ))) (∑ t : T, P₁ t * (1 / 2 : ℝ)) = 1 / 2 := by
  refine ⟨fun κ hκ ↦ ?_, ?_⟩
  · linarith [(prop7C_2_tv_minimax_lower_bound P₀ P₁ hP₀ hP₁ (le_of_eq htv0) κ hκ).2]
  · have h0 : (∑ t : T, P₀ t * (1 - (1 / 2 : ℝ))) = 1 / 2 := by
      have : (∑ t : T, P₀ t * (1 - (1 / 2 : ℝ))) = (∑ t : T, P₀ t) * (1 / 2 : ℝ) := by
        rw [← Finset.sum_mul]; norm_num
      rw [this, hP₀.2]; ring
    have h1 : (∑ t : T, P₁ t * (1 / 2 : ℝ)) = 1 / 2 := by rw [← Finset.sum_mul, hP₁.2]; ring
    rw [h0, h1, max_self]

private theorem sum_point_mass_eq {T : Type*} [Fintype T] (P : T → ℝ)
    (hP : IsTranscriptPMF P) {t₀ : T} (ht₀ : P t₀ = 1) (f : T → ℝ) :
    (∑ t : T, P t * f t) = f t₀ := by
  classical
  have herase_sum : (∑ t ∈ Finset.univ.erase t₀, P t) = 0 := by
    have hadd := Finset.add_sum_erase Finset.univ P (Finset.mem_univ t₀)
    linarith [hP.2]
  have herase_zero : ∀ t ∈ Finset.univ.erase t₀, P t = 0 :=
    (Finset.sum_eq_zero_iff_of_nonneg fun t _ ↦ hP.1 t).mp herase_sum
  rw [← Finset.add_sum_erase Finset.univ (fun t ↦ P t * f t) (Finset.mem_univ t₀)]
  have htail : (∑ t ∈ Finset.univ.erase t₀, P t * f t) = 0 :=
    Finset.sum_eq_zero fun t ht ↦ by rw [herase_zero t ht, zero_mul]
  rw [htail, ht₀, one_mul, add_zero]

/-- **`ν = 0` Complete-Indistinguishability Corollary (Deterministic Decision & Transcript)**:
When `P₀ = P₁` (`tvDist P₀ P₁ = 0`, `IsTranscriptPMF P₀`) and the terminal decision kernel is
deterministic (`∀ t, κ t = 0 ∨ κ t = 1`):
1. If the observation transcript is deterministic / point-mass (`∃ t₀, P₀ t₀ = 1`), worst-case
   regret is **identically `= 1`**;
2. If `κ` chooses a transcript-independent deterministic action (`(∀ t, κ t = 0) ∨ (∀ t, κ t = 1)`),
   worst-case expected regret is **identically `= 1`**;
3. For any identical distribution `P₀ = P₁`, the risk sum equals `1` and there exists a
   positive-probability transcript `t` (`0 < P₀ t`) on which realized conditional worst-case regret
   `max (1 - κ t) (κ t) = 1`. -/
theorem prop7C_2_zero_tv_deterministic {T : Type*} [Fintype T]
    (P₀ P₁ : T → ℝ)
    (hP₀ : IsTranscriptPMF P₀)
    (heq : P₀ = P₁)
    (κ : T → ℝ) (hκ : ∀ t : T, κ t = 0 ∨ κ t = 1) :
    ((∃ t₀ : T, P₀ t₀ = 1) →
      max (∑ t : T, P₀ t * (1 - κ t)) (∑ t : T, P₁ t * κ t) = 1 ∧
      1 ≤ max (∑ t : T, P₀ t * (1 - κ t)) (∑ t : T, P₁ t * κ t)) ∧
    (((∀ t : T, κ t = 0) ∨ (∀ t : T, κ t = 1)) →
      max (∑ t : T, P₀ t * (1 - κ t)) (∑ t : T, P₁ t * κ t) = 1 ∧
      1 ≤ max (∑ t : T, P₀ t * (1 - κ t)) (∑ t : T, P₁ t * κ t)) ∧
    ((∑ t : T, P₀ t * (1 - κ t)) + (∑ t : T, P₁ t * κ t) = 1 ∧
      ∃ t : T, 0 < P₀ t ∧ max (1 - κ t) (κ t) = 1) := by
  subst heq
  refine ⟨fun ⟨t₀, ht₀⟩ ↦ ?_, fun hconst ↦ ?_, ?_⟩
  · rw [sum_point_mass_eq P₀ hP₀ ht₀ (fun t ↦ 1 - κ t),
      sum_point_mass_eq P₀ hP₀ ht₀ κ]
    have hval : max (1 - κ t₀) (κ t₀) = 1 := by
      rcases hκ t₀ with hk0 | hk1 <;> [rw [hk0]; rw [hk1]] <;> norm_num
    exact ⟨hval, le_of_eq hval.symm⟩
  · have hval : max (∑ t : T, P₀ t * (1 - κ t)) (∑ t : T, P₀ t * κ t) = 1 := by
      rcases hconst with hall0 | hall1 <;> [simp_rw [hall0]; simp_rw [hall1]] <;> simp [hP₀.2]
    exact ⟨hval, le_of_eq hval.symm⟩
  · refine ⟨?_, ?_⟩
    · rw [← Finset.sum_add_distrib]
      have hpt : ∀ t : T, P₀ t * (1 - κ t) + P₀ t * κ t = P₀ t := fun _ ↦ by ring
      simp_rw [hpt, hP₀.2]
    · have hex : ∃ t : T, 0 < P₀ t := Classical.byContradiction fun hnot ↦ by
        have hall0 : ∀ t ∈ (Finset.univ : Finset T), P₀ t = 0 := fun t _ ↦
          le_antisymm (le_of_not_gt fun hpos ↦ hnot ⟨t, hpos⟩) (hP₀.1 t)
        have hzero : (∑ t : T, P₀ t) = 0 := Finset.sum_eq_zero hall0
        linarith [hP₀.2]
      rcases hex with ⟨t, ht_pos⟩
      refine ⟨t, ht_pos, ?_⟩
      rcases hκ t with hk0 | hk1 <;> [rw [hk0]; rw [hk1]] <;> norm_num

/-- Fair-coin transcript distribution `P(false) = P(true) = 1/2` on `Bool`. -/
noncomputable def fairCoinTranscriptLaw : Bool → ℝ :=
  fun _ ↦ 1 / 2

theorem fairCoinTranscriptLaw_isTranscriptPMF : IsTranscriptPMF fairCoinTranscriptLaw :=
  ⟨fun _ ↦ by norm_num [fairCoinTranscriptLaw], by simp [fairCoinTranscriptLaw]⟩

/-- A genuine budget-zero strategy exposing an independent fair seed in its complete transcript. -/
noncomputable def fairCoinStoppingStrategy :
    BudgetedObsStrategy Empty Unit Unit Bool Unit
      (fun e ↦ Empty.elim e) (fun _ ↦ 1) 0 ∅ 0 where
  seedLaw := fairCoinTranscriptLaw
  seedLaw_pmf := fairCoinTranscriptLaw_isTranscriptPMF
  treeOfSeed := fun _ ↦ .stop ()
  admissible := fun _ ↦ by trivial
  recordsFullHistory := fun _ ↦ ExpTree.recordsFullHistory_stop ()

/-- The strategy-induced full transcript law is fair under both hypotheses, without any
assumption about an externally supplied transcript distribution. -/
theorem fairCoinStoppingStrategy_transcriptLaw (θ s : Bool) :
    fairCoinStoppingStrategy.transcriptLaw
      (detObsKernel (fun e : Empty ↦ (Empty.elim e : Bool → Unit))) θ (s, ()) = 1 / 2 := by
  simp [BudgetedObsStrategy.transcriptLaw, fairCoinStoppingStrategy,
    ExpTree.leafProb, fairCoinTranscriptLaw]

/-- Complementary 0-1 binary loss on `Bool` (`a₀ = false` optimal for `θ₀ = false`,
`a₁ = true` optimal for `θ₁ = true`). -/
def compBinaryLoss (θ a : Bool) : ℝ :=
  if a = θ then 0 else 1

/-- Deterministic `{0, 1}`-valued decision kernel induced by a deterministic decoder `d : T → Bool`
(`1` when `d t = false` selects `a₀ = false`, `0` when `d t = true` selects `a₁ = true`). -/
def detDecoderKernel {T : Type*} (d : T → Bool) (t : T) : ℝ :=
  if d t = false then 1 else 0

/-- Conditional on every realized transcript, a deterministic binary decoder has worst-case
loss one. This does not interchange the model maximum with expectation over a random transcript. -/
theorem prop7C_2_deterministic_decoder_conditional_worst_case {T : Type*}
    (d : T → Bool) (t : T) :
    max (compBinaryLoss false (d t)) (compBinaryLoss true (d t)) = 1 := by
  cases d t <;> norm_num [compBinaryLoss]

/-- **Explicit Fair-Coin vs. Point-Mass Transcript Witness at `ν = 0`**:
1. On an identical fair-coin transcript law (`P₀ = P₁ = fairCoinTranscriptLaw`, `IsTranscriptPMF`,
   `tvDist = 0`), a **deterministic** transcript decoder `d = id : Bool → Bool` extracts the
   transcript's internal coin flip to achieve expected regret **`1 / 2`** under both mechanisms
   (`max = 1 / 2 < 1`);
2. Conversely, on **any** identical deterministic / point-mass transcript law
   (`IsTranscriptPMF P`, `∃ t₀, P t₀ = 1`, `tvDist P P = 0`), **every** deterministic decoder
   `d : T → Bool` is forced to suffer worst-case expected regret **identically `= 1`**. -/
theorem prop7C_2_fair_coin_vs_point_mass_witness :
    IsTranscriptPMF fairCoinTranscriptLaw ∧
    tvDist fairCoinTranscriptLaw fairCoinTranscriptLaw = 0 ∧
    (∀ t : Bool, detDecoderKernel (id : Bool → Bool) t = 0 ∨
                 detDecoderKernel (id : Bool → Bool) t = 1) ∧
    binaryExpectedLoss compBinaryLoss false true false
      fairCoinTranscriptLaw (detDecoderKernel (id : Bool → Bool)) = 1 / 2 ∧
    binaryExpectedLoss compBinaryLoss false true true
      fairCoinTranscriptLaw (detDecoderKernel (id : Bool → Bool)) = 1 / 2 ∧
    max
      (binaryExpectedLoss compBinaryLoss false true false
        fairCoinTranscriptLaw (detDecoderKernel (id : Bool → Bool)))
      (binaryExpectedLoss compBinaryLoss false true true
        fairCoinTranscriptLaw (detDecoderKernel (id : Bool → Bool))) = 1 / 2 ∧
    (∀ {T : Type} [Fintype T] (P : T → ℝ),
      IsTranscriptPMF P → (∃ t₀ : T, P t₀ = 1) →
      ∀ d : T → Bool,
        max
          (binaryExpectedLoss compBinaryLoss false true false P (detDecoderKernel d))
          (binaryExpectedLoss compBinaryLoss false true true P (detDecoderKernel d)) = 1) := by
  have hpmf : IsTranscriptPMF fairCoinTranscriptLaw := fairCoinTranscriptLaw_isTranscriptPMF
  have htv0 : tvDist fairCoinTranscriptLaw fairCoinTranscriptLaw = 0 :=
    (tvDist_eq_zero_iff _ _).mpr rfl
  have hdet_id : ∀ t : Bool,
      detDecoderKernel (id : Bool → Bool) t = 0 ∨ detDecoderKernel (id : Bool → Bool) t = 1 :=
    fun t ↦ by cases t <;> simp [detDecoderKernel]
  have hloss0 : binaryExpectedLoss compBinaryLoss false true false
      fairCoinTranscriptLaw (detDecoderKernel (id : Bool → Bool)) = 1 / 2 := by
    simp [binaryExpectedLoss, fairCoinTranscriptLaw, detDecoderKernel,
      compBinaryLoss]
  have hloss1 : binaryExpectedLoss compBinaryLoss false true true
      fairCoinTranscriptLaw (detDecoderKernel (id : Bool → Bool)) = 1 / 2 := by
    simp [binaryExpectedLoss, fairCoinTranscriptLaw, detDecoderKernel,
      compBinaryLoss]
  refine ⟨hpmf, htv0, hdet_id, hloss0, hloss1, by rw [hloss0, hloss1, max_self], ?_⟩
  intro T _ P hP hpt d
  obtain ⟨heq₀, heq₁⟩ := binaryExpectedLoss_complementary compBinaryLoss
    (θ₀ := false) (θ₁ := true) (a₀ := false) (a₁ := true)
    rfl rfl rfl rfl P P (detDecoderKernel d)
  rw [heq₀, heq₁]
  have hdet_d : ∀ t : T, detDecoderKernel d t = 0 ∨ detDecoderKernel d t = 1 := fun t ↦ by
    dsimp [detDecoderKernel]; cases d t <;> simp
  exact ((prop7C_2_zero_tv_deterministic P P hP rfl (detDecoderKernel d) hdet_d).1 hpt).1

end AlayaFormal.Sequential.MinimaxExperimentTree
