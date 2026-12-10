module

public import Mathlib.Data.Finset.Basic
public import Mathlib.Data.Finset.Card
public import Mathlib.Data.Finset.Lattice.Fold
public import Mathlib.Data.Fintype.Card
public import Mathlib.Data.Fintype.BigOperators
public import Mathlib.Data.Fintype.Prod
public import Mathlib.Basic.Real.Basic
public import Mathlib.Algebra.BigOperators.Group.Finset.Basic
public import Mathlib.Algebra.BigOperators.Ring.Finset
public import Mathlib.Algebra.Order.BigOperators.Group.Finset
public import Mathlib.Tactic.Linarith
public import Mathlib.Tactic.NormNum
public import Mathlib.Tactic.Ring
public import Mathlib.Tactic.Positivity

@[expose] public section

/-!
# Shared-Cost Minimax Experiment Decision Trees & TV-Indistinguishability Lower Bounds (Prop. 7C)

Formalizes Volume I §4.2 (Proposition 7C(1)–(2), Eqs. 6.7–6.8), Volume III Part I §G.4, and
Volume IV §3–§4 (Counterexample C65(b)):
- **Proposition 7C(1) (Eq. 6.7)**: Persistent shared-component incremental billing
  `c(e | U) = ∑_{j ∈ J_e \ U} w_j`, inductive adaptive pure-observation experiment trees
  `ExpTree E Y A`, horizon/budget admissibility `ExpTree.Admissible`, realized worst-case candidate
  regret `ExpTree.maxRegret`, dynamic-programming Bellman recursion `bellmanMinimax`, and both
  soundness (`bellmanMinimax ≤ T.maxRegret`) and attainability (`∃ T*, T*.maxRegret = bellmanMinimax`).
- **Counterexample C65(b)**: On the 8-world 3-bit space `Bool × Bool × Bool` (`(u, v, w)`) with
  target `u ⊕ v` and unit-cost bit reads `{readU, readV, readW}`, the exact deterministic minimax
  regret table across budgets `(0, 1, 2)` is `(1, 1, 0)` and randomized-terminal minimax regret
  table is `(1/2, 1/2, 0)`: reading `(u, v)` at budget `2` achieves `0` regret while leaving every
  posterior fiber of size `|V_{u,v}| = 2` (`w` unidentified), whereas reading `w` first halves `|V|`
  from `8` to `4` yet degrades remaining budget-`1` minimax regret to `1` (randomized `1/2`).
- **Proposition 7C(2) (Eq. 6.8)**: Within-budget total-variation indistinguishability
  `tvDist P₀ P₁ ≤ ν` on two complementary-action mechanisms `θ₀, θ₁` forces risk sum `≥ 1 - ν` and
  worst-case expected regret `≥ (1 - ν) / 2` for every randomized terminal decision kernel `κ`,
  with `ν = 0` complete-indistinguishability corollaries (`≥ 1/2` randomized, `= 1` deterministic).

Cohesion note: Proposition 7C(1), its structural tightness counterexample C65(b), and Proposition
7C(2) form a single self-contained formalization of Volume I §4.2 / Volume III §G.4.
-/

namespace AlayaFormal.Sequential.MinimaxExperimentTree

open scoped BigOperators

/-! ## Section 1: Proposition 7C(1) — Shared-Cost Deterministic Adaptive Experiment Trees -/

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

/-- Stopping minimax regret `R_stop(V) = min_{a ∈ A} max_{θ ∈ V} r_θ(a)` on nonempty `V : Finset Θ`
(conventionally `0` on `∅`). -/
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

/-- Leaf validity predicate `0 ≤ p ≤ 1` for arbitrary continuous randomized-terminal trees. -/
def ExpTree.ProbLeaves {E Y : Type*} : ExpTree E Y ℝ → Prop
  | .stop p => 0 ≤ p ∧ p ≤ 1
  | .run _ k => ∀ y, (k y).ProbLeaves

theorem ExpTree.ProbLeaves.eval_mem {Θ E Y : Type*} (obs : E → Θ → Y)
    {T : ExpTree E Y ℝ} (hProb : T.ProbLeaves) (θ : Θ) :
    0 ≤ T.eval obs θ ∧ T.eval obs θ ≤ 1 := by
  induction T with
  | stop _ => exact hProb
  | run e _ ih => exact ih (obs e θ) (hProb (obs e θ))

/-- Saddle-point basis `{0, 1/2, 1}` realizing the continuous `[0, 1]` terminal LP on `XorWorld`. -/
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

/-- Randomized-terminal Bellman minimax value on `XorWorld`, defined via the canonical
`bellmanMinimax` authority and proved below to match the exact minimax over all continuous
`[0, 1]`-valued terminal probability trees `ExpTree BitExp Bool ℝ`. -/
noncomputable abbrev xorRandBellman (h : ℕ) (V : Finset XorWorld)
    (U : Finset BitExp) (b : ℝ) : ℝ :=
  bellmanMinimax bitObs bitReqComp unitBitWeight xorSaddleRegret h V U b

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

/-- Exact continuous `[0, 1]` soundness and attainability of `xorRandBellman`. -/
theorem xorRandBellman_continuous_exact (h : ℕ) {V : Finset XorWorld} (hV : V.Nonempty)
    (U : Finset BitExp) (b : ℝ) :
    (∀ T : ExpTree BitExp Bool ℝ,
      T.Admissible bitObs bitReqComp unitBitWeight h U b V → T.ProbLeaves →
      xorRandBellman h V U b ≤ T.maxRegret bitObs xorMixedRegret V) ∧
    (∃ T : ExpTree BitExp Bool ℝ,
      T.Admissible bitObs bitReqComp unitBitWeight h U b V ∧ T.ProbLeaves ∧
      T.maxRegret bitObs xorMixedRegret V = xorRandBellman h V U b) := by
  refine ⟨?_, ?_⟩
  · intro T hAdm hProb
    induction h generalizing V U b T with
    | zero =>
      cases T with
      | stop p =>
        unfold xorRandBellman
        rw [bellmanMinimax_zero, ExpTree.maxRegret_stop bitObs xorMixedRegret p hV]
        exact stopRegret_xorSaddle_le_continuous hV hProb
      | run _ _ => exact False.elim hAdm
    | succ h ih =>
      cases T with
      | stop p =>
        unfold xorRandBellman
        refine le_trans (bellmanMinimax_le_stopRegret _ _ _ _ (h + 1) hV U b) ?_
        rw [ExpTree.maxRegret_stop bitObs xorMixedRegret p hV]
        exact stopRegret_xorSaddle_le_continuous hV hProb
      | run e k =>
        rcases hAdm with ⟨hcost, hcont⟩
        have he_feas : e ∈ feasibleExps bitReqComp unitBitWeight U b :=
          (mem_feasibleExps bitReqComp unitBitWeight U b e).mpr hcost
        have hFeas : (feasibleExps bitReqComp unitBitWeight U b).Nonempty := ⟨e, he_feas⟩
        unfold xorRandBellman
        rw [bellmanMinimax_succ_of_nonempty _ _ _ _ h hV U b hFeas]
        refine le_trans (min_le_right _ _) (le_trans (Finset.inf'_le _ he_feas) ?_)
        rw [ExpTree.maxRegret_run bitObs xorMixedRegret e k hV]
        refine Finset.sup'_le (hV.image (bitObs e)) _ fun y hy ↦ ?_
        have hfib := (obsFiber_nonempty_iff bitObs V e y).mpr hy
        exact le_trans (ih hfib _ _ (k y) (hcont y hfib) (hProb y))
          (Finset.le_sup' (fun y' ↦ (k y').maxRegret bitObs xorMixedRegret
            (obsFiber bitObs V e y')) hy)
  · obtain ⟨Ts, hAdmS, hEqS⟩ := prop7C_1_bellman_optimality bitObs bitReqComp unitBitWeight
      xorSaddleRegret h hV U b
    refine ⟨Ts.mapAct XorSaddleAct.toProb,
      (ExpTree.admissible_mapAct _ _ _ _ h U b V Ts).mpr hAdmS, ?_, ?_⟩
    · clear hAdmS hEqS
      induction Ts with
      | stop a => exact a.toProb_mem
      | run _ _ ih => intro y; exact ih y
    · rw [ExpTree.maxRegret_mapAct]; exact hEqS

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

/-! ## Section 3: Proposition 7C(2) — Within-Budget TV-Indistinguishability Lower Bound -/

/-- Total variation distance `TV(P₀, P₁) = (1 / 2) * ∑_{t ∈ T} |P₀(t) - P₁(t)|` on finite
transcript space `T`. -/
noncomputable def tvDist {T : Type*} [Fintype T] (P₀ P₁ : T → ℝ) : ℝ :=
  (1 / 2 : ℝ) * ∑ t : T, |P₀ t - P₁ t|

theorem tvDist_nonneg {T : Type*} [Fintype T] (P₀ P₁ : T → ℝ) : 0 ≤ tvDist P₀ P₁ :=
  mul_nonneg (by norm_num) (Finset.sum_nonneg fun t _ ↦ abs_nonneg (P₀ t - P₁ t))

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
For any probability distributions `P₀, P₁ : T → ℝ` with `tvDist P₀ P₁ ≤ ν` and any randomized
terminal decision kernel `κ : T → ℝ` (`0 ≤ κ t ≤ 1`), the two complementary error risks sum to at
least `1 - ν`, forcing worst-case expected regret `≥ (1 - ν) / 2`. -/
theorem prop7C_2_tv_minimax_lower_bound {T : Type*} [Fintype T]
    (P₀ P₁ : T → ℝ)
    (hP₀_sum : (∑ t : T, P₀ t) = 1) (hP₁_sum : (∑ t : T, P₁ t) = 1)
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
    rw [← Finset.mul_sum, Finset.sum_sub_distrib, Finset.sum_add_distrib, hP₀_sum, hP₁_sum]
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
    (hP₀_sum : (∑ t : T, P₀ t) = 1) (hP₁_sum : (∑ t : T, P₁ t) = 1) :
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
    hP₀_sum, hP₁_sum]
  unfold tvDist; ring

/-- **Proposition 7C(2) Candidate-Set Policy-Family Form (Eq. 6.8)**:
If `θ₀, θ₁ ∈ V` have complementary unique zero-loss actions `a₀, a₁`, then for every within-budget
observation policy `π : Pol` whose induced transcript distributions satisfy
`tvDist (P π θ₀) (P π θ₁) ≤ ν` and every randomized terminal kernel `κ : T → ℝ`, the worst-case
candidate expected regret across `θ ∈ V` is at least `(1 - ν) / 2`. -/
theorem prop7C_2_candidate_set_minimax_lower_bound {Θ A Pol T : Type*} [Fintype T]
    (loss : Θ → A → ℝ) {V : Finset Θ} {θ₀ θ₁ : Θ} (hθ₀ : θ₀ ∈ V) (hθ₁ : θ₁ ∈ V)
    {a₀ a₁ : A}
    (h00 : loss θ₀ a₀ = 0) (h01 : loss θ₀ a₁ = 1)
    (h10 : loss θ₁ a₀ = 1) (h11 : loss θ₁ a₁ = 0)
    (P : Pol → Θ → T → ℝ)
    (hP_sum : ∀ (π : Pol) (θ : Θ), θ ∈ V → (∑ t : T, P π θ t) = 1)
    {ν : ℝ} (htv : ∀ π : Pol, tvDist (P π θ₀) (P π θ₁) ≤ ν)
    (π : Pol) (κ : T → ℝ) (hκ : ∀ t : T, 0 ≤ κ t ∧ κ t ≤ 1) :
    (1 - ν) / 2 ≤
      V.sup' ⟨θ₀, hθ₀⟩ fun θ ↦ binaryExpectedLoss loss a₀ a₁ θ (P π θ) κ := by
  obtain ⟨heq₀, heq₁⟩ :=
    binaryExpectedLoss_complementary loss h00 h01 h10 h11 (P π θ₀) (P π θ₁) κ
  have hlb := (prop7C_2_tv_minimax_lower_bound (P π θ₀) (P π θ₁)
    (hP_sum π θ₀ hθ₀) (hP_sum π θ₁ hθ₁) (htv π) κ hκ).2
  have hle₀ := Finset.le_sup' (fun θ ↦ binaryExpectedLoss loss a₀ a₁ θ (P π θ) κ) hθ₀
  have hle₁ := Finset.le_sup' (fun θ ↦ binaryExpectedLoss loss a₀ a₁ θ (P π θ) κ) hθ₁
  rw [heq₀] at hle₀; rw [heq₁] at hle₁
  exact le_trans hlb (max_le hle₀ hle₁)

/-- **`ν = 0` Complete-Indistinguishability Corollary (Randomized Terminal Decision)**:
When `tvDist P₀ P₁ = 0` (equivalently `P₀ = P₁`), every randomized terminal decision kernel
`κ : T → ℝ` (`0 ≤ κ t ≤ 1`) incurs worst-case expected regret `≥ 1 / 2`, and `κ ≡ 1 / 2` attains
`1 / 2`. -/
theorem prop7C_2_zero_tv_randomized {T : Type*} [Fintype T]
    (P₀ P₁ : T → ℝ)
    (hP₀_sum : (∑ t : T, P₀ t) = 1) (hP₁_sum : (∑ t : T, P₁ t) = 1)
    (htv0 : tvDist P₀ P₁ = 0) :
    (∀ κ : T → ℝ, (∀ t : T, 0 ≤ κ t ∧ κ t ≤ 1) →
      (1 / 2 : ℝ) ≤ max (∑ t : T, P₀ t * (1 - κ t)) (∑ t : T, P₁ t * κ t)) ∧
    max (∑ t : T, P₀ t * (1 - (1 / 2 : ℝ))) (∑ t : T, P₁ t * (1 / 2 : ℝ)) = 1 / 2 := by
  refine ⟨fun κ hκ ↦ ?_, ?_⟩
  · linarith [(prop7C_2_tv_minimax_lower_bound P₀ P₁ hP₀_sum hP₁_sum (le_of_eq htv0) κ hκ).2]
  · have h0 : (∑ t : T, P₀ t * (1 - (1 / 2 : ℝ))) = 1 / 2 := by
      have : (∑ t : T, P₀ t * (1 - (1 / 2 : ℝ))) = (∑ t : T, P₀ t) * (1 / 2 : ℝ) := by
        rw [← Finset.sum_mul]; norm_num
      rw [this, hP₀_sum]; ring
    have h1 : (∑ t : T, P₁ t * (1 / 2 : ℝ)) = 1 / 2 := by rw [← Finset.sum_mul, hP₁_sum]; ring
    rw [h0, h1, max_self]

private theorem sum_point_mass_eq {T : Type*} [Fintype T] (P : T → ℝ)
    (hP_nn : ∀ t : T, 0 ≤ P t) (hP_sum : (∑ t : T, P t) = 1)
    {t₀ : T} (ht₀ : P t₀ = 1) (f : T → ℝ) :
    (∑ t : T, P t * f t) = f t₀ := by
  classical
  have herase_sum : (∑ t ∈ Finset.univ.erase t₀, P t) = 0 := by
    have hadd := Finset.add_sum_erase Finset.univ P (Finset.mem_univ t₀)
    linarith
  have herase_zero : ∀ t ∈ Finset.univ.erase t₀, P t = 0 :=
    (Finset.sum_eq_zero_iff_of_nonneg fun t _ ↦ hP_nn t).mp herase_sum
  rw [← Finset.add_sum_erase Finset.univ (fun t ↦ P t * f t) (Finset.mem_univ t₀)]
  have htail : (∑ t ∈ Finset.univ.erase t₀, P t * f t) = 0 :=
    Finset.sum_eq_zero fun t ht ↦ by rw [herase_zero t ht, zero_mul]
  rw [htail, ht₀, one_mul, add_zero]

/-- **`ν = 0` Complete-Indistinguishability Corollary (Deterministic Decision & Transcript)**:
When `P₀ = P₁` (`tvDist P₀ P₁ = 0`) and the terminal decision kernel is deterministic
(`∀ t, κ t = 0 ∨ κ t = 1`):
1. If the observation transcript is deterministic (`∃ t₀, P₀ t₀ = 1` under `P₀ = P₁`), worst-case
   regret is **identically `= 1`** (hence `≥ 1`);
2. If `κ` chooses a transcript-independent deterministic action (`(∀ t, κ t = 0) ∨ (∀ t, κ t = 1)`),
   worst-case expected regret is **identically `= 1`** (hence `≥ 1`);
3. For any identical distribution `P₀ = P₁`, the risk sum equals `1` and there exists a
   positive-probability transcript `t` (`0 < P₀ t`) on which realized conditional worst-case regret
   `max (1 - κ t) (κ t) = 1`. -/
theorem prop7C_2_zero_tv_deterministic {T : Type*} [Fintype T]
    (P₀ P₁ : T → ℝ)
    (hP₀_nn : ∀ t : T, 0 ≤ P₀ t) (hP₀_sum : (∑ t : T, P₀ t) = 1)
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
  · rw [sum_point_mass_eq P₀ hP₀_nn hP₀_sum ht₀ (fun t ↦ 1 - κ t),
      sum_point_mass_eq P₀ hP₀_nn hP₀_sum ht₀ κ]
    have hval : max (1 - κ t₀) (κ t₀) = 1 := by
      rcases hκ t₀ with hk0 | hk1 <;> [rw [hk0]; rw [hk1]] <;> norm_num
    exact ⟨hval, le_of_eq hval.symm⟩
  · have hval : max (∑ t : T, P₀ t * (1 - κ t)) (∑ t : T, P₀ t * κ t) = 1 := by
      rcases hconst with hall0 | hall1 <;> [simp_rw [hall0]; simp_rw [hall1]] <;> simp [hP₀_sum]
    exact ⟨hval, le_of_eq hval.symm⟩
  · refine ⟨?_, ?_⟩
    · rw [← Finset.sum_add_distrib]
      have hpt : ∀ t : T, P₀ t * (1 - κ t) + P₀ t * κ t = P₀ t := fun _ ↦ by ring
      simp_rw [hpt, hP₀_sum]
    · have hex : ∃ t : T, 0 < P₀ t := Classical.byContradiction fun hnot ↦ by
        have hall0 : ∀ t ∈ (Finset.univ : Finset T), P₀ t = 0 := fun t _ ↦
          le_antisymm (le_of_not_gt fun hpos ↦ hnot ⟨t, hpos⟩) (hP₀_nn t)
        have hzero : (∑ t : T, P₀ t) = 0 := Finset.sum_eq_zero hall0
        linarith
      rcases hex with ⟨t, ht_pos⟩
      refine ⟨t, ht_pos, ?_⟩
      rcases hκ t with hk0 | hk1 <;> [rw [hk0]; rw [hk1]] <;> norm_num

end AlayaFormal.Sequential.MinimaxExperimentTree
