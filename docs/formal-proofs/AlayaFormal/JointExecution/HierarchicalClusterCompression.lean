module

public import AlayaFormal.JointExecution.DirectedConfigTaskSystem
public import AlayaFormal.JointExecution.FullResourceCertifiedPlanning

@[expose] public section

/-! # Weakly coupled cluster compression

The online comparison transports actual service implementations. The causal comparison
charges cumulative resources along a branch, takes a maximum for peak memory, and charges
terminal error once. Physical microsteps and abstract decisions can have different clocks.
-/

namespace AlayaFormal.JointExecution

noncomputable section

abbrev GlobalConfig (I : Type) {m : ℕ} (L : Fin m → Type) := I × ((j : Fin m) → L j)
abbrev HierConfig (I : Type) {m : ℕ} (L : Fin m → Type) := I × (Σ j : Fin m, L j)

variable {I : Type} {m : ℕ} {L : Fin m → Type}

theorem hierConfig_additive_vs_global_product_card (I : Type) {m : ℕ} (L : Fin m → Type)
    [Fintype I] [∀ j, Fintype (L j)] :
    Fintype.card (GlobalConfig I L) = Fintype.card I * ∏ j, Fintype.card (L j) ∧
    Fintype.card (HierConfig I L) = Fintype.card I * ∑ j, Fintype.card (L j) := by
  simp [GlobalConfig, HierConfig, Fintype.card_prod, Fintype.card_pi, Fintype.card_sigma]

theorem binary_cutset_card (rank : ℕ) (L : Fin m → Type) [∀ j, Fintype (L j)] :
    Fintype.card (HierConfig (Fin rank → Bool) L) = 2 ^ rank * ∑ j, Fintype.card (L j) := by
  rw [(hierConfig_additive_vs_global_product_card (Fin rank → Bool) L).2]
  simp

/-- At the two-factor boundary, strictness needs one size above two. Adding any
further factor of size at least two makes even the boundary case strict. -/
theorem heterogeneous_sum_product {n : ℕ} (k : Fin (n + 2) → ℕ) (hk : ∀ j, 2 ≤ k j) :
    (∑ j, k j) ≤ ∏ j, k j ∧
    (0 < n ∨ 2 < k 0 ∨ 2 < k 1 → (∑ j, k j) < ∏ j, k j) := by
  induction n with
  | zero =>
    change (∑ j : Fin 2, k j) ≤ ∏ j : Fin 2, k j ∧
      (0 < 0 ∨ 2 < k 0 ∨ 2 < k 1 → (∑ j : Fin 2, k j) < ∏ j : Fin 2, k j)
    simp only [Fin.sum_univ_two, Fin.prod_univ_two]
    have a := hk 0
    have b := hk 1
    constructor
    · nlinarith [Nat.mul_le_mul a b, Nat.zero_le ((k 0 - 2) * (k 1 - 2)),
        Nat.mul_le_mul_left (k 0) b, Nat.mul_le_mul_right (k 1) a]
    · rintro (h | h | h)
      · omega
      · nlinarith [Nat.mul_le_mul_left (k 0) b, Nat.mul_le_mul_right (k 1) h]
      · nlinarith [Nat.mul_le_mul_right (k 1) a, Nat.mul_le_mul_left (k 0) h]
  | succ n ih =>
    let s := ∑ j : Fin (n + 2), k j.succ
    let p := ∏ j : Fin (n + 2), k j.succ
    have hsp : s ≤ p := (ih (fun j => k j.succ) (fun j => hk _)).1
    have hs : 4 ≤ s := by
      have h := Finset.sum_le_sum (s := Finset.univ) (fun (j : Fin (n+2)) _ => hk j.succ)
      simp only [Finset.sum_const, Finset.card_univ, Fintype.card_fin, smul_eq_mul] at h
      change 4 ≤ ∑ j : Fin (n + 2), k j.succ
      omega
    rw [Fin.sum_univ_succ, Fin.prod_univ_succ]
    change k 0 + s ≤ k 0 * p ∧ (_ → k 0 + s < k 0 * p)
    have h : k 0 + s < k 0 * p := by
      nlinarith [Nat.mul_le_mul_left (k 0) (hs.trans hsp), Nat.mul_le_mul_right p (hk 0)]
    exact ⟨h.le, fun _ => h⟩

theorem additive_strictly_lt_product {b m k : ℕ} (hb : 0 < b)
    (sizes : (3 ≤ m ∧ 2 ≤ k) ∨ (2 ≤ m ∧ 3 ≤ k)) :
    b * (m * k) < b * k ^ m := by
  have hm : 2 ≤ m := by omega
  obtain ⟨n, rfl⟩ := Nat.exists_eq_add_of_le hm
  rw [Nat.add_comm 2 n] at *
  have h := (heterogeneous_sum_product (fun _ : Fin (n + 2) => k) (fun _ => by omega)).2
    (by omega)
  exact Nat.mul_lt_mul_of_pos_left (by simpa using h) hb

def embed (empty : ∀ j, L j) (h : HierConfig I L) : GlobalConfig I L :=
  (h.1, Function.update empty h.2.1 h.2.2)

/-- The active tag is control information. Evicting the last resident erases it
from the concrete data layout, so realization does not require injectivity. -/
theorem embed_idle (empty : ∀ j, L j) (i : I) (j : Fin m) :
    embed empty (i,⟨j,empty j⟩) = (i,empty) := by simp [embed]

def globalMem (memIf : I → ℕ) (memLoc : ∀ j, L j → ℕ) (c : GlobalConfig I L) : ℕ :=
  memIf c.1 + ∑ j, memLoc j (c.2 j)

def hierMem (memIf : I → ℕ) (memLoc : ∀ j, L j → ℕ) (h : HierConfig I L) : ℕ :=
  memIf h.1 + memLoc h.2.1 h.2.2

theorem activeCluster_embed_eliminates_cross_peak (empty : ∀ j, L j) (memIf : I → ℕ)
    (memLoc : ∀ j, L j → ℕ) (clean : ∀ j, memLoc j (empty j) = 0) (h : HierConfig I L) :
    globalMem memIf memLoc (embed empty h) = hierMem memIf memLoc h := by
  unfold globalMem hierMem embed
  congr 1
  rw [Finset.sum_eq_single h.2.1]
  · simp
  · intro j _ hj
    simpa [Function.update_of_ne hj] using clean j
  · simp

/-! ## Transport of finite service catalogs -/

variable {C D : Type} {f : ℕ → ServiceTask C} {g : ℕ → ServiceTask D}

/-- A transport must preserve a service witness even when the catalog has holes. -/
structure CatalogTransport (f : ℕ → ServiceTask C) (g : ℕ → ServiceTask D) where
  state : C → D
  impl : ∀ n, (f n).Implementation → (g n).Implementation
  location : ∀ n i, (g n).location (impl n i) = state ((f n).location i)

namespace CatalogTransport

variable (t : CatalogTransport f g)

def plan (t : CatalogTransport f g) : {T : ℕ} → CatalogPlan f T → CatalogPlan g T
  | 0, _ => PUnit.unit
  | n+1, (p,i) => (plan t p, t.impl n i)

theorem endpoint (s : C) {T : ℕ} (p : CatalogPlan f T) :
    (t.plan p).endpoint (t.state s) = t.state (p.endpoint s) := by
  cases T with
  | zero => rfl
  | succ n => exact t.location n p.2

end CatalogTransport

def switchCount (cross : C → C → Bool) (s : C) : {T : ℕ} → CatalogPlan f T → ℕ
  | 0, _ => 0
  | n+1, (p,i) => switchCount cross s p + if cross (p.endpoint s) ((f n).location i) then 1 else 0

noncomputable def catalogOpt (d : DirectedDistance C) (s : C) (f : ℕ → ServiceTask C) (T : ℕ) :=
  finiteMin (fun p : CatalogPlan f T => p.cost d.d s)

/-- Base movement error is paid per request. The additional switch toll is paid
exactly on the marked transitions of the comparator trajectory. -/
structure CatalogDistortion (t : CatalogTransport f g) (d : DirectedDistance C)
    (e : DirectedDistance D) (cross : C → C → Bool) (δ η γ : ℝ) : Prop where
  move : ∀ x y, e.d (t.state x) (t.state y) ≤ d.d x y + δ + if cross x y then γ else 0
  service : ∀ n i, (g n).cost (t.impl n i) ≤ (f n).cost i + η

theorem CatalogDistortion.plan_le {t : CatalogTransport f g} {d : DirectedDistance C}
    {e : DirectedDistance D} {cross : C → C → Bool} {δ η γ : ℝ}
    (h : CatalogDistortion t d e cross δ η γ) (s : C) {T : ℕ} (p : CatalogPlan f T) :
    (t.plan p).cost e.d (t.state s) ≤
      p.cost d.d s + T * (δ + η) + switchCount cross s p * γ := by
  induction T with
  | zero => simp [CatalogPlan.cost, switchCount]
  | succ n ih =>
    obtain ⟨p,i⟩ := p
    have hm := h.move (p.endpoint s) ((f n).location i)
    have hs := h.service n i
    simp only [CatalogTransport.plan, CatalogPlan.cost, t.endpoint, t.location, switchCount,
      Nat.cast_succ, Nat.cast_add]
    split <;> rename_i hc <;> simp [hc] at hm ⊢ <;> linarith [ih p]

abbrev activeSwitch (x y : HierConfig I L) : Bool := decide (x.2.1 ≠ y.2.1)

def evicted (empty : ∀ j, L j) (h : HierConfig I L) : HierConfig I L :=
  (h.1, ⟨h.2.1,empty h.2.1⟩)

/-- A finite a-priori toll for a prescribed eviction itinerary. The diagonal and all
within-cluster moves contribute zero. Each cross-cluster entry compares both legs of
the prescribed route with the full shortcut between the original configurations. -/
noncomputable def evictionToll [Fintype C] [Nonempty C] (project : C → HierConfig I L)
    (empty : ∀ j, L j) (d : DirectedDistance C) (e : DirectedDistance (HierConfig I L)) : ℝ :=
  -finiteMin (fun q : C × C =>
    if activeSwitch (project q.1) (project q.2) then
      min 0 (d.d q.1 q.2 - e.d (project q.1) (evicted empty (project q.1)) -
        e.d (evicted empty (project q.1)) (project q.2))
    else 0)

theorem projected_move_le_eviction_toll [Fintype C] [Nonempty C]
    (project : C → HierConfig I L) (empty : ∀ j, L j) (d : DirectedDistance C)
    (e : DirectedDistance (HierConfig I L))
    (within : ∀ x y, (project x).2.1 = (project y).2.1 → e.d (project x) (project y) ≤ d.d x y)
    (x y : C) : e.d (project x) (project y) ≤ d.d x y +
      if activeSwitch (project x) (project y) then evictionToll project empty d e else 0 := by
  split
  next hc =>
    unfold evictionToll
    have h := finiteMin_le (fun q : C × C =>
      if activeSwitch (project q.1) (project q.2) then
        min 0 (d.d q.1 q.2 - e.d (project q.1) (evicted empty (project q.1)) -
          e.d (evicted empty (project q.1)) (project q.2))
      else 0) (x,y)
    simp only [hc,ite_true] at h
    linarith [h.trans (min_le_right _ _), e.triangle (project x) (evicted empty (project x)) (project y)]
  next hc => simpa using within x y (by simpa [activeSwitch] using hc)

/-- An optimal full plan supplies a switch-sensitive certificate. Specializing γ to
zero gives exactly T(δ+η). The two initial-state correspondences are independent:
active tags over wholly empty concrete configurations need not be recoverable. -/
theorem hierarchical_directed_distance_sandwich
    {F : ℕ → ServiceTask (GlobalConfig I L)} {H : ℕ → ServiceTask (HierConfig I L)}
    {d : DirectedDistance (GlobalConfig I L)} {e : DirectedDistance (HierConfig I L)}
    (empty : ∀ j, L j) (up : CatalogTransport H F) (hu : up.state = embed empty)
    (down : CatalogTransport F H) (s : HierConfig I L) (start : down.state (embed empty s) = s)
    (realize : CatalogDistortion up e d (fun _ _ => false) 0 0 0)
    {δ η γ : ℝ} (h : CatalogDistortion down d e
      (fun x y => activeSwitch (down.state x) (down.state y)) δ η γ) (T : ℕ) :
    let c := embed empty s
    let p := finiteArgmin (fun p : CatalogPlan F T => p.cost d.d c)
    catalogOpt d c F T ≤ catalogOpt e s H T ∧
    catalogOpt e s H T ≤ catalogOpt d c F T + T * (δ + η) +
      switchCount (fun x y => activeSwitch (down.state x) (down.state y)) c p * γ := by
  dsimp only
  constructor
  · apply le_finiteMin
    intro q
    have hq := realize.plan_le s q
    rw [hu] at hq
    exact (finiteMin_le _ (up.plan q)).trans (by simpa using hq)
  · let p := finiteArgmin (fun p : CatalogPlan F T => p.cost d.d (embed empty s))
    have hp := h.plan_le (embed empty s) p
    rw [start] at hp
    exact (finiteMin_le _ (down.plan p)).trans hp

/-- The actual WFA implementations, replayed on the full carrier. -/
noncomputable def executedWFA {H : ℕ → ServiceTask (HierConfig I L)}
    [Fintype I] [∀ j, Fintype (L j)] [Nonempty (HierConfig I L)]
    (e : DirectedDistance (HierConfig I L)) (s : HierConfig I L) (T : ℕ) : CatalogPlan H T :=
  CatalogPlan.ofQuotient e H (e.quotientMetric.algorithmPlan (Quotient.mk _ s)
    (fun n => (H n).quotient e) T)

theorem compressed_wfa_of_offline_bound
    [Fintype I] [∀ j, Fintype (L j)] [Nonempty (HierConfig I L)]
    {F : ℕ → ServiceTask (GlobalConfig I L)} {H : ℕ → ServiceTask (HierConfig I L)}
    {d : DirectedDistance (GlobalConfig I L)} {e : DirectedDistance (HierConfig I L)}
    (up : CatalogTransport H F) (s : HierConfig I L) (T : ℕ)
    (realize : CatalogDistortion up e d (fun _ _ => false) 0 0 0)
    (distortion : ℝ) (offline : catalogOpt e s H T ≤ catalogOpt d (up.state s) F T + distortion) :
    let k := Fintype.card e.ZeroQuotient
    k ≤ Fintype.card I * ∑ j, Fintype.card (L j) ∧
    (up.plan (executedWFA e s T)).cost d.d (up.state s) ≤
      (executedWFA (H := H) e s T).cost e.d s ∧
    (executedWFA (H := H) e s T).cost e.d s ≤
      (k : ℝ) * (2*k-1) * (catalogOpt d (up.state s) F T + distortion) +
      (k-1 : ℝ) * (2*k+3) * e.diameter := by
  classical
  dsimp only
  constructor
  · rw [← (hierConfig_additive_vs_global_product_card I L).2]
    exact Fintype.card_le_of_surjective _ (Quotient.mk_surjective (s := e.zeroSetoid))
  · let qs := fun n => (H n).quotient e
    let q := Quotient.mk e.zeroSetoid s
    let p := e.quotientMetric.algorithmPlan q qs T
    have hp := CatalogPlan.toQuotient_cost e H s (CatalogPlan.ofQuotient e H p)
    rw [CatalogPlan.toQuotient_ofQuotient] at hp
    have h₁ := realize.plan_le s (executedWFA (H := H) e s T)
    simp only [add_zero, mul_zero] at h₁
    have h₂ := e.thmJ3_support_wfa_directed_competitive_bound q qs T
    have ho : e.directedOpt q qs T = catalogOpt e s H T := CatalogPlan.quotient_opt_exact e H s T
    rw [ho] at h₂
    have hk : (1 : ℝ) ≤ Fintype.card e.ZeroQuotient := by
      have hn : 1 ≤ Fintype.card e.ZeroQuotient := Fintype.card_pos_iff.mpr inferInstance
      exact_mod_cast hn
    exact ⟨h₁, hp.symm.le.trans (h₂.trans (add_le_add
      (mul_le_mul_of_nonneg_left offline (mul_nonneg (by positivity) (by linarith))) le_rfl))⟩

theorem thmOP1A_compressed_wfa_competitive_bound
    [Fintype I] [∀ j, Fintype (L j)] [Nonempty (HierConfig I L)]
    {F : ℕ → ServiceTask (GlobalConfig I L)} {H : ℕ → ServiceTask (HierConfig I L)}
    {d : DirectedDistance (GlobalConfig I L)} {e : DirectedDistance (HierConfig I L)}
    (empty : ∀ j, L j) (up : CatalogTransport H F) (hu : up.state = embed empty)
    (down : CatalogTransport F H) (s : HierConfig I L) (start : down.state (embed empty s) = s)
    (realize : CatalogDistortion up e d (fun _ _ => false) 0 0 0)
    {δ η γ : ℝ} (h : CatalogDistortion down d e
      (fun x y => activeSwitch (down.state x) (down.state y)) δ η γ) (T : ℕ) :
    let c := embed empty s
    let p := finiteArgmin (fun p : CatalogPlan F T => p.cost d.d c)
    let k := Fintype.card e.ZeroQuotient
    let loss := T * (δ + η) +
      switchCount (fun x y => activeSwitch (down.state x) (down.state y)) c p * γ
    k ≤ Fintype.card I * ∑ j, Fintype.card (L j) ∧
    (up.plan (executedWFA e s T)).cost d.d c ≤ (executedWFA (H := H) e s T).cost e.d s ∧
    (executedWFA (H := H) e s T).cost e.d s ≤
      (k : ℝ)*(2*k-1)*(catalogOpt d c F T + loss) + (k-1 : ℝ)*(2*k+3)*e.diameter := by
  have ho := (hierarchical_directed_distance_sandwich empty up hu down s start realize h T).2
  rw [← hu] at ho ⊢
  apply compressed_wfa_of_offline_bound up s T realize
  simpa only [add_assoc] using ho

/-- When the full distance comes from a legal action graph, the transported plan
has an actual peak-checked realization, including its charged service implementations. -/
theorem executedWFA_physical_realization [Fintype I] [∀ j, Fintype (L j)]
    [Nonempty (HierConfig I L)] {A : Type} [Fintype A]
    (G : PhysicalGraph (GlobalConfig I L) A) (hc : G.StronglyConnected)
    (F : ℕ → PhysicalTask G) {H : ℕ → ServiceTask (HierConfig I L)}
    (up : CatalogTransport H (fun n => (F n).toServiceTask))
    (e : DirectedDistance (HierConfig I L)) (s : HierConfig I L) (T : ℕ) :
    ∃ z, ∃ run : PhysicalExecution.Trajectory G (PhysicalExecution.taskPrefix G F T) (up.state s) z,
      run.cost = (up.plan (executedWFA e s T)).cost (G.distance hc) (up.state s) := by
  obtain ⟨z, run, _, bill⟩ := PhysicalExecution.realize_catalog_plan G hc F (up.state s) T
    (up.plan (executedWFA e s T))
  exact ⟨z, run, bill⟩

/-! ## Causal clocks, quote credits and the resource frontier -/

variable {p : ℕ}

/-- At a supported self-loop a robust policy already has to succeed from the same
state. Following that subtree can save an abstract decision. All other actions
must strictly decrease the rank on every supported observation. -/
structure DecisionRank (E : CausalExecModel p) where
  rank : E.X → ℕ
  progress : ∀ x a, E.terminal x = false → (∃ y ∈ E.support x a, E.successor x a y = x) ∨
    ∀ y ∈ E.support x a, rank (E.successor x a y) < rank x

theorem DecisionRank.normalize {E : CausalExecModel p} (r : DecisionRank E)
    (t : CausalPolicy E) (x : E.X) (h : ℕ) (legal : t.Legal x h) :
    ∃ q, Certified E q x (r.rank x) (t.resource x) (t.memory x) (t.worstLoss x) := by
  induction t generalizing x h with
  | halt => exact ⟨.halt, legal, fun _ => le_rfl, le_rfl, le_rfl⟩
  | act a next ih =>
    cases h with
    | zero => exact False.elim legal
    | succ h =>
      choose q hq using fun y (hy : y ∈ E.support x a) => ih y _ h (legal.2 y hy)
      rcases r.progress x a legal.1 with ⟨y,hy,he⟩ | decrease
      · obtain ⟨hl,hb,hm,hu⟩ := hq y hy
        rw [he] at hl hb hm hu
        refine ⟨q y hy, hl, fun i => ?_, ?_, ?_⟩
        · have hb' := CausalPolicy.branch_resource x a next y hy i
          rw [he] at hb'
          linarith [hb i, E.cost_nonneg x a y i]
        · have hm' := CausalPolicy.branch_memory x a next y hy
          rw [he] at hm'
          exact hm.trans ((le_max_right _ _).trans hm')
        · have hu' := CausalPolicy.branch_loss x a next y hy
          rw [he] at hu'
          exact hu.trans hu'
      · classical
        let child := fun y => if hy : y ∈ E.support x a then q y hy else .halt
        obtain ⟨w,hw⟩ := E.support_nonempty x a
        have pos := decrease w hw
        obtain ⟨k,hk⟩ := Nat.exists_eq_succ_of_ne_zero (show r.rank x ≠ 0 by omega)
        refine ⟨.act a child, ?_⟩
        rw [hk]
        apply certified_act E x a child k _ _ _ legal.1
          (CausalPolicy.resource_nonneg _ _) (CausalPolicy.worstLoss_nonneg _ _)
        intro y hy
        simp only [child, dite_eq_left hy]
        obtain ⟨hl,hb,hm,hu⟩ := hq y hy
        have hd := decrease y hy
        have hm' := CausalPolicy.branch_memory x a next y hy
        exact ⟨PolicyDAG.legal_mono _ _ hl (by omega), fun i =>
          (add_le_add le_rfl (hb i)).trans (CausalPolicy.branch_resource x a next y hy i),
          (le_max_left _ _).trans hm', hm.trans ((le_max_right _ _).trans hm'),
          hu.trans (CausalPolicy.branch_loss x a next y hy)⟩

/-- The relaxation has literally the same states, actions, observations, supports,
successors and terminal predicate. Credits saturate at zero. -/
abbrev couplingRelaxation (A : CausalExecModel p) (δ : Resource p) (Δ : ℕ) (η : ℚ)
    (clock : ℕ) : CausalExecModel p := { A with
  cost := fun x a y i => max 0 (A.cost x a y i - δ i)
  cost_nonneg := fun _ _ _ _ => le_max_left _ _
  peak := fun x a y => A.peak x a y - Δ
  loss := fun x => max 0 (A.loss x - η)
  loss_nonneg := fun _ => le_max_left _ _
  horizon := clock }

namespace CouplingCredit

variable {A : CausalExecModel p} {δ : Resource p} {Δ : ℕ} {η : ℚ} {clock : ℕ}
local notation "F" => couplingRelaxation A δ Δ η clock

def replay : CausalPolicy F → CausalPolicy A
  | .halt => .halt
  | .act a next => .act a (fun y => replay (next y))

theorem replay_certified (δpos : ∀ i, 0 ≤ δ i) (ηpos : 0 ≤ η)
    (t : CausalPolicy F) (x : A.X) (h : ℕ) (legal : t.Legal x h) :
    Certified A (replay t) x h (fun i => t.resource x i + h * δ i)
      (t.memory x + Δ) (t.worstLoss x + η) := by
  induction t generalizing x h with
  | halt =>
    apply certified_halt A _ _ _ _ _ legal
    · intro i
      change 0 ≤ 0 + (h : ℚ) * δ i
      exact add_nonneg le_rfl (mul_nonneg (Nat.cast_nonneg _) (δpos i))
    · change A.loss x ≤ max 0 (A.loss x - η) + η
      linarith [le_max_right (0 : ℚ) (A.loss x - η)]
  | act a next ih =>
    cases h with
    | zero => exact False.elim legal
    | succ h =>
      apply certified_act
      · exact legal.1
      · intro i
        exact add_nonneg (CausalPolicy.resource_nonneg _ _ _) (mul_nonneg (Nat.cast_nonneg _) (δpos i))
      · exact add_nonneg (CausalPolicy.worstLoss_nonneg _ _) ηpos
      · intro y hy
        obtain ⟨hl,hb,hm,hu⟩ := ih y _ h (legal.2 y hy)
        have bm := CausalPolicy.branch_memory (E := F) x a next y hy
        have bu := CausalPolicy.branch_loss (E := F) x a next y hy
        refine ⟨hl, fun i => ?_, ?_, ?_, hu.trans (add_le_add bu le_rfl)⟩
        · have br := CausalPolicy.branch_resource (E := F) x a next y hy i
          change max 0 (A.cost x a y i - δ i) + _ ≤ _ at br
          have hi := hb i
          change (replay (next y)).resource (A.successor x a y) i ≤
            (next y).resource (A.successor x a y) i + h * δ i at hi
          change max 0 (A.cost x a y i - δ i) + (next y).resource (A.successor x a y) i ≤ _ at br
          push_cast
          linarith [le_max_right (0 : ℚ) (A.cost x a y i - δ i)]
        · have hpeak := (le_max_left _ _).trans bm
          change A.peak x a y - Δ ≤ _ at hpeak
          omega
        · exact hm.trans (Nat.add_le_add_right ((le_max_right _ _).trans bm) Δ)

end CouplingCredit

/-- The rank alternative reconciles positive macro span with the atomic simulation
clock. With identical clocks ordinary replay needs no rank. -/
structure WeakClusterPair (I : Type) {m : ℕ} (L : Fin m → Type)
    (E A : CausalExecModel p) (δ : Resource p) (Δ : ℕ) (η : ℚ) (clock : ℕ) where
  carrier : A.X ≃ HierConfig I L
  concrete : E.X ≃ GlobalConfig I L
  empty : ∀ j, L j
  memIf : I → ℕ
  memLoc : ∀ j, L j → ℕ
  empty_free : ∀ j, memLoc j (empty j) = 0
  compression : MacroCompressionMorphism A E
  represents_iff : ∀ h x, compression.represents h x ↔ concrete x = embed empty (carrier h)
  active_peak : ∀ h, hierMem memIf memLoc (carrier h) ≤ compression.peakBound
  relaxation : SimulationRelaxMorphism E (couplingRelaxation A δ Δ η clock)
  cost_nonneg : ∀ i, 0 ≤ δ i
  loss_nonneg : 0 ≤ η
  clockFit : clock ≤ A.horizon ∨
    ∃ r : DecisionRank (couplingRelaxation A δ Δ η clock), r.rank A.initial ≤ A.horizon

variable {E A : CausalExecModel p} {δ : Resource p} {Δ : ℕ} {η : ℚ} {clock : ℕ}
local notation "F" => couplingRelaxation A δ Δ η clock

theorem WeakClusterPair.transfer (pair : WeakClusterPair I L E A δ Δ η clock)
    {b b' : Resource p} {m₀ m' : ℕ} (c : RelaxedController F b m₀)
    (hb : ∀ i, b i + A.horizon * δ i ≤ b' i) (hm : m₀ + Δ ≤ m') :
    ∃ a : RelaxedController A b' m', a.policy.worstLoss A.initial ≤ c.policy.worstLoss (F).initial + η := by
  have trim : ∃ q, Certified F q (F).initial A.horizon b m₀ (c.policy.worstLoss (F).initial) := by
    rcases pair.clockFit with fit | ⟨r,fit⟩
    · exact ⟨c.policy, PolicyDAG.legal_mono _ _ c.legal fit, c.budget, c.memory, le_rfl⟩
    · obtain ⟨q,hl,hr,hmem,hu⟩ := r.normalize c.policy _ _ c.legal
      exact ⟨q, PolicyDAG.legal_mono _ _ hl fit, fun i => (hr i).trans (c.budget i),
        hmem.trans c.memory, hu⟩
  obtain ⟨q,hl,hr,hmem,hu⟩ := trim
  obtain ⟨ha,rb,rm,ru⟩ := CouplingCredit.replay_certified pair.cost_nonneg pair.loss_nonneg
    q A.initial A.horizon hl
  exact ⟨⟨CouplingCredit.replay q, ha, fun i => (rb i).trans ((add_le_add (hr i) le_rfl).trans (hb i)),
    rm.trans ((Nat.add_le_add_right hmem _).trans hm)⟩, ru.trans (add_le_add hu le_rfl)⟩

theorem WeakClusterPair.represents_embed (pair : WeakClusterPair I L E A δ Δ η clock) (h : A.X) :
    pair.compression.represents h (pair.concrete.symm (embed pair.empty (pair.carrier h))) :=
  (pair.represents_iff _ _).mpr (pair.concrete.apply_symm_apply _)

/-- At every macro boundary the concrete cache contains only the active local state. -/
theorem WeakClusterPair.represented_peak (pair : WeakClusterPair I L E A δ Δ η clock)
    {h x} (rep : pair.compression.represents h x) :
    globalMem pair.memIf pair.memLoc (pair.concrete x) ≤ pair.compression.peakBound := by
  rw [(pair.represents_iff h x).mp rep, activeCluster_embed_eliminates_cross_peak
    pair.empty pair.memIf pair.memLoc pair.empty_free]
  exact pair.active_peak h

/-- The declared planning peak and the resident initial snapshot with its control
memory must both fit. Guarded subtraction reserves the per-decision credit. -/
structure ClusterReserve (pair : WeakClusterPair I L E A δ Δ η clock)
    (floor : ControlFloor p) (P : Resource p) (M ctrl planningPeak : ℕ) : Prop where
  covered : floor.Covered P ctrl planningPeak
  fits : ctrl + Δ ≤ M
  peak : pair.compression.peakBound + ctrl ≤ M
  planning : planningPeak ≤ M

private theorem finite_relaxed_value {B : Resource p} {M : ℕ} {u : ℝ}
    (hu : VRel E B M ≤ u) : ((VRel E B M).toReal : EReal) = VRel E B M :=
  EReal.coe_toReal (ne_of_lt (hu.trans_lt (EReal.coe_lt_top _)))
    (ne_of_gt ((EReal.bot_lt_coe (0 : ℝ)).trans_le zero_lower_bound))

theorem thmOP1A_hierarchical_resource_slack_frontier_sandwich
    (pair : WeakClusterPair I L E A δ Δ η clock) (floor : ControlFloor p)
    (B P : Resource p) (M ctrl planningPeak : ℕ) (res : ClusterReserve pair floor P M ctrl planningPeak)
    (feas : RelaxedController F (fun i => B i - P i - A.horizon * δ i) (M - ctrl - Δ)) :
    VRel F B M ≤ VRel E B M ∧ VRel E B M ≤ VTot E floor B M ∧
    VTot E floor B M ≤ VRel A (B - P) (M - ctrl) ∧
    VRel A (B - P) (M - ctrl) ≤
      VRel F (fun i => B i - P i - A.horizon * δ i) (M - ctrl - Δ) + ((η : ℝ) : EReal) ∧
    ∀ h x, pair.compression.represents h x →
      globalMem pair.memIf pair.memLoc (pair.concrete x) + ctrl ≤ M := by
  let tight := fun i => B i - P i - A.horizon * δ i
  have lift (c : RelaxedController F tight (M-ctrl-Δ)) := pair.transfer (b' := B-P)
    (m' := M-ctrl) c (fun i => by change _ ≤ B i - P i; dsimp [tight]; linarith)
    (by have := res.fits; omega)
  have fits {h x} (rep : pair.compression.represents h x) :
      globalMem pair.memIf pair.memLoc (pair.concrete x) + ctrl ≤ M :=
    (Nat.add_le_add_right (pair.represented_peak rep) ctrl).trans res.peak
  refine ⟨pair.relaxation.value_le, optimistic_control_free_le_total, ?_, ?_, fun _ _ rep => fits rep⟩
  · apply le_iInf
    intro a
    let f := pair.compression
    obtain ⟨hl,hr,hm,hu⟩ := f.expand_sound a.policy _ _ A.horizon (B-P)
      (a.policy.worstLoss A.initial) f.initial a.legal a.budget le_rfl
    let resident := globalMem pair.memIf pair.memLoc (pair.concrete E.initial) + ctrl
    let c : FullResourceController E floor B M := {
      policy := f.expand a.policy A.initial E.initial
      paid := P
      controlMemory := ctrl
      planningPeak := max planningPeak resident
      covers := ⟨res.covered.1, res.covered.2.1, res.covered.2.2.trans (le_max_left _ _)⟩
      afterPlanning := E.initial
      preserves_initial := rfl
      legal := PolicyDAG.legal_mono _ _ hl f.horizon
      budget := fun i => by
        have h := hr i
        change _ ≤ B i - P i at h
        linarith
      memory := (Nat.add_le_add_right hm _).trans res.peak
      planning_coexistence := max_le res.planning (fits f.initial) }
    exact (VTot_le_loss c).trans (by exact_mod_cast hu)
  · obtain ⟨a,_⟩ := lift feas
    let v := (VRel A (B-P) (M-ctrl)).toReal
    have hv : (v : EReal) = VRel A (B-P) (M-ctrl) := finite_relaxed_value (VRel_le_loss a)
    have lower : ((v - (η : ℝ) : ℝ) : EReal) ≤ VRel F tight (M-ctrl-Δ) := by
      apply le_iInf
      intro b
      obtain ⟨z,hz⟩ := lift b
      have h := VRel_le_loss z
      rw [← hv] at h
      apply EReal.coe_le_coe_iff.mpr
      have bound := EReal.coe_le_coe_iff.mp h
      have hz' : (z.policy.worstLoss A.initial : ℝ) ≤ (b.policy.worstLoss (F).initial : ℝ) + η := by
        exact_mod_cast hz
      linarith
    rw [← hv, ← sub_add_cancel v (η : ℝ), EReal.coe_add]
    exact add_le_add lower le_rfl

theorem thmOP1A_zero_coupling_exact_closure
    (pair : WeakClusterPair I L E A 0 0 0 clock) (B : Resource p) (M : ℕ)
    (peak : pair.compression.peakBound ≤ M)
    (feas : RelaxedController (couplingRelaxation A 0 0 0 clock) B M) :
    VRel (couplingRelaxation A 0 0 0 clock) B M = VRel E B M ∧ VRel A B M = VRel E B M := by
  have h := thmOP1A_hierarchical_resource_slack_frontier_sandwich pair (zeroFloor p) B 0 M 0 0
    ⟨⟨fun _ => le_rfl, le_rfl, le_rfl⟩, by simp, by simpa using peak, Nat.zero_le _⟩
    (by simpa using feas)
  simp only [Pi.zero_apply, sub_zero, mul_zero, Nat.sub_zero, Rat.cast_zero, EReal.coe_zero, add_zero] at h
  obtain ⟨h₁,h₂,h₃,h₄,_⟩ := h
  exact ⟨le_antisymm h₁ (h₂.trans (h₃.trans h₄)), le_antisymm (h₄.trans h₁) (h₂.trans h₃)⟩

theorem thmOP1A_explicit_additive_gap_under_sensitivity
    (pair : WeakClusterPair I L E A δ Δ η clock) (floor : ControlFloor p)
    (B P : Resource p) (M ctrl planningPeak : ℕ) (res : ClusterReserve pair floor P M ctrl planningPeak)
    (feas : RelaxedController F (fun i => B i - P i - A.horizon * δ i) (M-ctrl-Δ))
    (U lower Λ : ℝ) (upperCert : VRel A (B-P) (M-ctrl) ≤ U) (lowerCert : lower ≤ VRel F B M)
    (sensitivity :
      (VRel F (fun i => B i - P i - A.horizon * δ i) (M-ctrl-Δ)).toReal - (VRel F B M).toReal ≤
        Λ * ∑ i, ((B i - (B i - P i - A.horizon * δ i) : ℚ) : ℝ)) :
    0 ≤ U - lower ∧ U - lower ≤ (U - (VRel A (B-P) (M-ctrl)).toReal) + ((VRel F B M).toReal - lower) +
      η + Λ * ∑ i, ((P i + A.horizon * δ i : ℚ) : ℝ) := by
  obtain ⟨h₁,h₂,h₃,h,_⟩ := thmOP1A_hierarchical_resource_slack_frontier_sandwich pair floor B P M ctrl
    planningPeak res feas
  have chain := h₁.trans (h₂.trans h₃)
  have endpoints := EReal.coe_le_coe_iff.mp (lowerCert.trans (chain.trans upperCert))
  rw [← finite_relaxed_value upperCert, ← finite_relaxed_value (VRel_le_loss feas), ← EReal.coe_add] at h
  have gap := EReal.coe_le_coe_iff.mp h
  have bill (i : Fin p) : B i - (B i - P i - A.horizon * δ i) = P i + A.horizon * δ i := by ring
  simp_rw [bill] at sensitivity
  constructor <;> linarith

theorem ternary_cluster_family (n : ℕ) :
    Fintype.card (GlobalConfig (Fin 2) (fun _ : Fin n => Fin 3)) = 2 * 3 ^ n ∧
    Fintype.card (HierConfig (Fin 2) (fun _ : Fin n => Fin 3)) = 6 * n := by
  rw [(hierConfig_additive_vs_global_product_card (Fin 2) (fun _ : Fin n => Fin 3)).1, (hierConfig_additive_vs_global_product_card (Fin 2) (fun _ : Fin n => Fin 3)).2]
  simp [Nat.mul_comm, Nat.mul_left_comm]

theorem ternary_cluster_counts :
    (Fintype.card (GlobalConfig (Fin 2) (fun _ : Fin 3 => Fin 3)),
      Fintype.card (HierConfig (Fin 2) (fun _ : Fin 3 => Fin 3))) = (54,18) ∧
    (Fintype.card (GlobalConfig (Fin 2) (fun _ : Fin 5 => Fin 3)),
      Fintype.card (HierConfig (Fin 2) (fun _ : Fin 5 => Fin 3))) = (486,30) := by
  rw [(ternary_cluster_family 3).1, (ternary_cluster_family 3).2,
    (ternary_cluster_family 5).1, (ternary_cluster_family 5).2]
  decide

namespace ClusterSwitch

abbrev Local (_ : Fin 2) := Fin 3
abbrev Full := GlobalConfig (Fin 2) Local
abbrev Hier := HierConfig (Fin 2) Local

def empty (j : Fin 2) : Local j := 0
def start (i : Fin 2) : Hier := (i, ⟨0,1⟩)
def goal (i : Fin 2) : Hier := (i, ⟨1,1⟩)
def abandoned (i : Fin 2) : Hier := (i, ⟨1,2⟩)
def ready (x : Full) : Bool := decide (x.2 1 = 1)
def finished (x : Full) : Bool := decide (x.2 1 ≠ 0)
def observe (x : Full) : Hier :=
  if ready x then goal x.1 else if finished x then abandoned x.1 else start x.1
def onlineView (x : Full) : Hier := if ready x then goal x.1 else start x.1
def resident (h : Hier) := ready (embed empty h)

/-- Eviction releases the old cluster, retaining the interface and any recovery already
present. Installation is disabled until the old cluster is empty; a direct shortcut
can recover in one step without first clearing the old cluster. -/
inductive Atomic | evict | install | shortcut | abandon deriving DecidableEq
inductive Decision | wait | recover | abandon deriving DecidableEq

instance : Fintype Decision := ⟨{.wait,.recover,.abandon}, by intro a; cases a <;> decide⟩

instance : Fintype Atomic := ⟨{.evict,.install,.shortcut,.abandon}, by intro a; cases a <;> decide⟩

def clear (x : Full) : Full := (x.1, Function.update x.2 0 0)

def next (x : Full) : Atomic → Full
  | .evict => clear x
  | .install => if x.2 0 = 0 then embed empty (goal x.1) else x
  | .shortcut => embed empty (goal x.1)
  | .abandon => embed empty (abandoned x.1)

/-- The cache budget counts occupied local slots. The interface is a control label. -/
def slotMem (_ : Fin 2) (s : Fin 3) : ℕ := if s = 0 then 0 else 1

def atomicCharge (credit : Bool) : Atomic → ℕ
  | .evict => if credit then 1 else 0
  | .install | .shortcut => 1
  | .abandon => 0

def cachePeak (x y : Full) := max (globalMem (fun _ => 0) slotMem x) (globalMem (fun _ => 0) slotMem y)

noncomputable abbrev physical (credit : Bool) : CausalExecModel 1 where
  X := Full
  A := Atomic
  Y := Unit
  finiteX := inferInstance
  finiteA := inferInstance
  finiteY := inferInstance
  eqX := inferInstance
  eqA := inferInstance
  eqY := inferInstance
  initial := embed empty (start 0)
  support _ _ := Finset.univ
  support_nonempty _ _ := Finset.univ_nonempty
  successor x a _ := next x a
  cost _ a _ _ := atomicCharge credit a
  cost_nonneg _ _ _ _ := Nat.cast_nonneg _
  peak x a _ := cachePeak x (next x a)
  terminal := finished
  loss x := if ready x then 0 else 1
  loss_nonneg x := by split <;> decide
  horizon := 2

def quote (credit : Bool) : ℚ := if credit then 2 else 1
def creditRate (credit : Bool) : Resource 1 := fun _ => if credit then 1 else 0

abbrev executable (credit : Bool) : CausalExecModel 1 where
  X := Hier
  A := Decision
  Y := Unit
  finiteX := inferInstance
  finiteA := inferInstance
  finiteY := inferInstance
  eqX := inferInstance
  eqA := inferInstance
  eqY := inferInstance
  initial := start 0
  support _ _ := Finset.univ
  support_nonempty _ _ := Finset.univ_nonempty
  successor h a _ := match a with
    | .wait => h
    | .recover => goal h.1
    | .abandon => abandoned h.1
  cost _ a _ _ := if a = .recover then quote credit else 0
  cost_nonneg _ a _ _ := by cases a <;> cases credit <;> decide
  peak _ a _ := if a = .wait then 0 else 1
  terminal h := finished (embed empty h)
  loss h := if resident h then 0 else 1
  loss_nonneg h := by split <;> decide
  horizon := 1

abbrev relaxed (b : Bool) := couplingRelaxation (executable b) (creditRate b) 0 0 2

def switchTree (b : Bool) : MacroTree (physical b) Unit :=
  .act .evict (fun _ => .act .install (fun y => .exit y))

theorem switch_states (i : Fin 2) :
    next (embed empty (start i)) .evict = (i,empty) ∧
    next (i,empty) .install = embed empty (goal i) ∧
    next (embed empty (start i)) .install = embed empty (start i) ∧
    next (embed empty (start i)) .shortcut = embed empty (goal i) := by
  fin_cases i <;> decide

private theorem evict_safe : ∀ h : Hier, (physical false).peak (embed empty h) .evict () ≤ 1 := by
  decide +kernel
private theorem install_safe : ∀ h : Hier, (physical false).peak (clear (embed empty h)) .install () ≤ 1 := by
  decide +kernel

def compression (b : Bool) : MacroCompressionMorphism (executable b) (physical b) where
  represents h x := x = embed empty h
  initial := rfl
  span := 2
  peakBound := 1
  fragment _ _ a := match a with
    | .wait => .exit ()
    | .recover => switchTree b
    | .abandon => .act .abandon (fun _ => .exit ())
  fragment_verified h x a hx active := by
    subst x
    cases a with
    | wait => exact ⟨Finset.mem_univ _, rfl, by decide, fun _ => le_rfl⟩
    | abandon =>
      have safe : ∀ h : Hier, (physical b).peak (embed empty h) .abandon () ≤ 1 := by
        cases b <;> decide +kernel
      refine ⟨active, fun _ _ => ⟨safe h, Finset.mem_univ _, rfl, by decide, fun _ => ?_⟩⟩
      change (0 : ℚ) + (0 : ℕ) ≤ 0
      norm_num
    | recover =>
      have stillActive : ∀ x : Full, finished x = false → finished (clear x) = false := by decide +kernel
      refine ⟨active, fun _ _ => ⟨evict_safe h, stillActive _ active, fun _ _ => ?_⟩⟩
      refine ⟨install_safe h, Finset.mem_univ _, ?_, by decide, ?_⟩
      · change next (clear (embed empty h)) .install = embed empty (goal h.1)
        simp [next, clear, embed]
      · intro i
        cases b <;> change (0 : ℚ) + _ + 1 ≤ _ <;> norm_num [quote, atomicCharge]
  terminal h x hx ht := by subst x; exact ⟨ht,le_rfl⟩
  horizon := le_rfl

def projectedAction (x : Full) : Atomic → Decision
  | .evict => .wait
  | .install => if x.2 0 = 0 then .recover else .wait
  | .shortcut => .recover
  | .abandon => .abandon

theorem simulate_next (b : Bool) : ∀ x a,
    observe (next x a) = (relaxed b).successor (observe x) (projectedAction x a) () := by
  cases b <;> decide +kernel

theorem simulate_peak (b : Bool) : ∀ x a,
    (relaxed b).peak (observe x) (projectedAction x a) () ≤ (physical b).peak x a () := by
  cases b <;> decide +kernel

def simulation (b : Bool) : SimulationRelaxMorphism (physical b) (relaxed b) where
  stateMap := observe
  initial := rfl
  action := projectedAction
  branch _ _ _ := ()
  support _ _ _ _ := Finset.mem_univ _
  successor x a _ _ := simulate_next b x a
  cost := by cases b <;> decide +kernel
  peak x a _ _ := simulate_peak b x a
  terminal := by cases b <;> decide +kernel
  earlyStop x hx ht := by
    have same : ∀ x : Full, finished (embed empty (observe x)) = finished x := by decide +kernel
    change finished (embed empty (observe x)) = true at ht
    change finished x = false at hx
    rw [same, hx] at ht
    contradiction
  horizon := le_rfl

def decisionRank (b : Bool) : DecisionRank (relaxed b) where
  rank h := if finished (embed empty h) then 0 else 1
  progress := by cases b <;> decide +kernel

def pair (b : Bool) : WeakClusterPair (Fin 2) Local (physical b) (executable b) (creditRate b) 0 0 2 where
  carrier := Equiv.refl _
  concrete := Equiv.refl _
  empty := empty
  memIf _ := 0
  memLoc := slotMem
  empty_free _ := rfl
  compression := compression b
  represents_iff _ _ := Iff.rfl
  active_peak := by cases b <;> decide +kernel
  relaxation := simulation b
  cost_nonneg := by cases b <;> decide
  loss_nonneg := le_rfl
  clockFit := Or.inr ⟨decisionRank b, by cases b <;> decide⟩

def abandon (b : Bool) : RelaxedController (executable b) (fun _ => 0) 2 where
  policy := .act .abandon (fun _ => .halt)
  legal := ⟨rfl, fun _ _ => rfl⟩
  budget := by cases b <;> decide +kernel
  memory := by cases b <;> decide +kernel

def tightController : RelaxedController (relaxed true) (fun _ => 0) 2 where
  policy := .act .abandon (fun _ => .halt)
  legal := ⟨rfl, fun _ _ => rfl⟩
  budget := by decide +kernel
  memory := by decide +kernel

def recover (b : Bool) : RelaxedController (relaxed b) (fun _ => 1) 2 where
  policy := .act .recover (fun _ => .halt)
  legal := ⟨rfl, fun _ _ => rfl⟩
  budget := by cases b <;> decide +kernel
  memory := by cases b <;> decide +kernel

theorem relaxed_value (b : Bool) : VRel (relaxed b) (fun _ => 1) 2 = 0 := by
  have hu := VRel_le_loss (recover b)
  have loss : (recover b).policy.worstLoss (relaxed b).initial = 0 := by cases b <;> decide +kernel
  rw [loss, Rat.cast_zero, EReal.coe_zero] at hu
  exact le_antisymm hu zero_lower_bound

/-- A single decision with budget one can abandon but cannot buy the recovery quote of two. -/
theorem executable_weak_value : VRel (executable true) (fun _ => 1) 2 = 1 := by
  let A := executable true
  let cheap : RelaxedController A (fun _ => 1) 2 :=
    { abandon true with budget := fun i => ((abandon true).budget i).trans (by decide) }
  apply le_antisymm
  · have h := VRel_le_loss cheap
    have loss : cheap.policy.worstLoss A.initial = 1 := by decide +kernel
    simpa [loss] using h
  · apply le_iInf
    intro c
    obtain ⟨t,legal,budget,_⟩ := c
    suffices h : (1 : ℚ) ≤ t.worstLoss A.initial by exact_mod_cast h
    cases t with
    | halt => contradiction
    | act a n =>
      have hy : () ∈ A.support A.initial a := Finset.mem_univ _
      have hl : (n ()).Legal (A.successor A.initial a ()) 0 := legal.2 () hy
      have hb := CausalPolicy.branch_loss A.initial a n () hy
      cases a with
      | recover =>
        have hr := (CausalPolicy.branch_resource A.initial .recover n () hy 0).trans (budget 0)
        change 2 + _ ≤ (1 : ℚ) at hr
        linarith [(n ()).resource_nonneg (A.successor A.initial .recover ()) 0]
      | wait | abandon =>
        cases he : n () with
        | halt => rw [he] at hb; exact hb
        | act a' n' => rw [he] at hl; exact False.elim hl

end ClusterSwitch

open ClusterSwitch in
theorem op1a_zero_coupling_exact_witness :
    Fintype.card Full = 18 ∧ Fintype.card Hier = 12 ∧
    (compression false).fragment (start 0) (embed empty (start 0)) .recover = switchTree false ∧
    VRel (relaxed false) (fun _ => 1) 2 = VRel (physical false) (fun _ => 1) 2 ∧
    VRel (executable false) (fun _ => 1) 2 = VRel (physical false) (fun _ => 1) 2 ∧
    VRel (physical false) (fun _ => 1) 2 = 0 := by
  obtain ⟨hr,ha⟩ := thmOP1A_zero_coupling_exact_closure (pair false) (fun _ => 1) 2
    (by decide) (recover false)
  exact ⟨(ternary_cluster_family 2).1,(ternary_cluster_family 2).2,rfl,hr,ha,hr.symm.trans (relaxed_value false)⟩

namespace ClusterSwitch

/-- A directed recovery toll: free eviction, a positive charge only on entry to
the recovered class. It is the directed shortest cost on the two-level interface. -/
def recoveryDistance {X : Type} (atGoal : X → Bool) (price : ℝ) (nonneg : 0 ≤ price) : DirectedDistance X where
  d x y := if atGoal x = false ∧ atGoal y = true then price else 0
  nonneg x y := by split <;> first | exact nonneg | exact le_rfl
  self x := by cases atGoal x <;> simp
  triangle x y z := by
    cases atGoal x <;> cases atGoal y <;> cases atGoal z <;> simp [nonneg]

abbrev fullDistance := recoveryDistance ready 1 (by norm_num)
abbrev hierDistance := recoveryDistance resident 2 (by norm_num)

/-- Between requests the executor can also reset the cache or select an interface
and old-cluster layout. These free operations never create recovered data. -/
abbrev Move := Atomic ⊕ Option (Fin 2 × Fin 3)

def layout (y : Full) : Move := .inr (some (y.1, y.2 0))

def moveNext (x : Full) : Move → Full
  | .inl a => next x a
  | .inr none => (x.1, empty)
  | .inr (some (i,u)) => (i, Function.update x.2 0 u)

def moveCharge : Move → ℕ
  | .inl a => atomicCharge true a
  | .inr _ => 0

def enabled (x : Full) (a : Move) : Bool :=
  if a = .inl .install then decide (x.2 0 = 0) else true

def graph : PhysicalGraph Full Move where
  precondition x a := enabled x a = true
  decidablePrecondition _ _ := inferInstance
  successor := moveNext
  cost _ a := moveCharge a
  cost_nonneg _ _ := Nat.cast_nonneg _
  peak x a := cachePeak x (moveNext x a)
  capacity := 2

private theorem cache_fits : ∀ x y : Full, cachePeak x y ≤ 2 := by decide +kernel

/-- First match the recovery slot. A shortcut is necessary only on entry to the
recovered class. The second operation can then restore the requested layout. -/
def prepare (x y : Full) : Move :=
  if x.2 1 = y.2 1 then layout x else
    if y.2 1 = 0 then .inr none else if ready y then .inl .shortcut else .inl .abandon

private def entryCharge (x y : Full) : ℕ := if ready x = false ∧ ready y = true then 1 else 0

private theorem toll (x y : Full) : fullDistance.d x y = (entryCharge x y : ℝ) := by
  by_cases h : ready x = false ∧ ready y = true <;> simp [fullDistance, recoveryDistance, entryCharge, h]

theorem exact_route (x y : Full) : ∃ path : graph.Path x y, path.cost = fullDistance.d x y := by
  have facts : ∀ s t : Full, enabled s (prepare s t) = true ∧
      moveNext (moveNext s (prepare s t)) (layout t) = t ∧
      moveCharge (prepare s t) = entryCharge s t := by decide +kernel
  obtain ⟨ok, endpoint, charge⟩ := facts x y
  let u := moveNext x (prepare x y)
  let z := moveNext u (layout y)
  have route : ∃ path : graph.Path x z, path.cost = fullDistance.d x y := by
    refine ⟨.cons (prepare x y) ⟨ok, cache_fits _ _⟩
      (.cons (layout y) ⟨rfl, cache_fits _ _⟩ (.nil z)), ?_⟩
    change (moveCharge (prepare x y) : ℝ) + ((moveCharge (layout y) : ℝ) + 0) = _
    rw [charge, toll]
    simp [layout, moveCharge]
  change z = y at endpoint
  rwa [endpoint] at route

theorem connected : graph.StronglyConnected := fun x y => ⟨(exact_route x y).choose⟩

theorem physical_distance : graph.distance connected = fullDistance.d := by
  funext x y
  obtain ⟨route, bill⟩ := exact_route x y
  refine le_antisymm ((graph.distance_le_path connected route).trans_eq bill) ?_
  suffices lower : ∀ {s t : Full} (path : graph.Path s t), fullDistance.d s t ≤ path.cost from lower _
  intro s t path
  induction path with
  | nil s => simp [PhysicalGraph.Path.cost, fullDistance.self]
  | @cons s t a _ path ih =>
    have edge : ∀ v : Full, ∀ b : Move, entryCharge v (moveNext v b) ≤ moveCharge b := by decide +kernel
    have step : fullDistance.d s (graph.successor s a) ≤ graph.cost s a := by
      rw [toll]
      change (entryCharge s (moveNext s a) : ℝ) ≤ (moveCharge a : ℝ)
      exact_mod_cast edge s a
    exact (fullDistance.triangle _ _ _).trans (add_le_add step ih)

/-- The two directed charges for this request can be read directly from the atomic
model: one shortcut, or the sum of eviction and the enabled installation. -/
theorem recovery_tolls_are_atomic (i : Fin 2) :
    let x := embed empty (start i)
    fullDistance.d x (next x .shortcut) = (((physical true).cost x .shortcut () 0 : ℚ) : ℝ) ∧
    hierDistance.d (start i) (goal i) =
      ((((physical true).cost x .evict () 0 + (physical true).cost (clear x) .install () 0) : ℚ) : ℝ) := by
  change (1 : ℝ) = ((1 : ℚ) : ℝ) ∧ (2 : ℝ) = (((1 : ℚ) + 1 : ℚ) : ℝ)
  norm_num

theorem switch_via_eviction (x y : Hier) (switch : x.2.1 ≠ y.2.1) :
    let idle : Hier := (x.1,⟨x.2.1,empty x.2.1⟩)
    hierDistance.d x y = hierDistance.d x idle + hierDistance.d idle y := by
  have finiteCheck : ∀ u v : Hier, u.2.1 ≠ v.2.1 →
      ¬ (resident u = true ∧ resident v = true) := by decide +kernel
  have idle : ∀ h : Hier, resident (h.1,⟨h.2.1,empty h.2.1⟩) = false := by decide +kernel
  have h := finiteCheck x y switch
  have hi := idle x
  clear finiteCheck idle
  dsimp only
  cases hx : resident x <;> cases hy : resident y <;>
    simp_all [hierDistance,recoveryDistance]

def request {X : Type} (state : X) : ℕ → ServiceTask X := fun _ => {
  Implementation := Unit
  finiteImplementation := inferInstance
  nonemptyImplementation := inferInstance
  location := fun _ => state
  cost := fun _ => 0
  cost_nonneg := fun _ => le_rfl }

abbrev fullTasks := request (embed empty (goal 0))
abbrev hierTasks := request (goal 0)

def physicalTasks (n : ℕ) : PhysicalTask graph where
  toServiceTask := fullTasks n
  implementationPath _ := .nil _
  fee _ := 0
  fee_nonneg _ := le_rfl
  peak i := globalMem (fun _ => 0) slotMem ((fullTasks n).location i)
  peak_safe _ := by
    change globalMem (fun _ => 0) slotMem (embed empty (goal 0)) ≤ 2
    decide +kernel
  cost_exact _ := by simp [PhysicalGraph.Path.cost, fullTasks, request]

def execute : CatalogTransport hierTasks fullTasks where
  state := embed empty
  impl _ := id
  location _ _ := rfl

def project : CatalogTransport fullTasks hierTasks where
  state := onlineView
  impl _ := id
  location _ _ := rfl

theorem execution_distortion : CatalogDistortion execute hierDistance fullDistance (fun _ _ => false) 0 0 0 where
  move x y := by
    change (if resident x = false ∧ resident y = true then (1 : ℝ) else 0) ≤
      (if resident x = false ∧ resident y = true then (2 : ℝ) else 0) + 0 + 0
    split <;> norm_num
  service _ _ := by change (0 : ℝ) ≤ 0 + 0; norm_num

theorem projection_distortion : CatalogDistortion project fullDistance hierDistance
    (fun x y => activeSwitch (project.state x) (project.state y)) 0 0 1 where
  move x y := by
    have mapReady : ∀ u : Full, resident (onlineView u) = ready u := by decide +kernel
    change (if resident (onlineView x) = false ∧ resident (onlineView y) = true then (2 : ℝ) else 0) ≤
      (if ready x = false ∧ ready y = true then (1 : ℝ) else 0) + 0 +
        if activeSwitch (onlineView x) (onlineView y) then 1 else 0
    rw [mapReady,mapReady]
    cases hx : ready x <;> cases hy : ready y <;>
      norm_num [onlineView,hx,hy,activeSwitch,start,goal]
  service _ _ := by change (0 : ℝ) ≤ 0 + 0; norm_num

theorem one_request_offline :
    catalogOpt fullDistance (embed empty (start 0)) fullTasks 1 = 1 ∧
    catalogOpt hierDistance (start 0) hierTasks 1 = 2 := by
  constructor
  · change (0 : ℝ) + 1 + 0 = 1
    norm_num
  · change (0 : ℝ) + 2 + 0 = 2
    norm_num

/-- Both the comparator and the algorithm execute the unique requested recovery.
The general competitive inequality is instantiated using the proved offline switch bound. -/
theorem weak_online :
    let k : ℝ := Fintype.card hierDistance.ZeroQuotient
    (executedWFA (H := hierTasks) hierDistance (start 0) 1).cost hierDistance.d (start 0) ≤
        k*(2*k-1)*(catalogOpt fullDistance
          (embed empty (start 0)) fullTasks 1 + 1) + (k-1)*(2*k+3)*hierDistance.diameter := by
  have bound := (thmOP1A_compressed_wfa_competitive_bound empty execute rfl project (start 0)
    rfl execution_distortion projection_distortion 1).2.2
  change _ ≤ _ * (_ * _ - 1) * (catalogOpt fullDistance (embed empty (start 0)) fullTasks 1 +
    ((1 : ℕ) * ((0 : ℝ) + 0) + ((1 : ℕ) : ℝ)*1)) + _ at bound
  simpa using bound

/-- The quotient bound pays for the actual peak-checked trajectory, with one
unit of switch distortion. The bill equals the transported WFA plan exactly. -/
theorem weak_physical_online :
    let s := start 0
    let c := embed empty s
    let k : ℝ := Fintype.card hierDistance.ZeroQuotient
    ∃ z, ∃ run : PhysicalExecution.Trajectory graph (PhysicalExecution.taskPrefix graph physicalTasks 1) c z,
      run.cost = (execute.plan (executedWFA hierDistance s 1)).cost fullDistance.d c ∧
      run.cost ≤ k*(2*k-1)*(catalogOpt fullDistance c fullTasks 1 + 1) +
        (k-1)*(2*k+3)*hierDistance.diameter := by
  obtain ⟨z, run, bill⟩ := executedWFA_physical_realization graph connected physicalTasks execute
    hierDistance (start 0) 1
  rw [physical_distance] at bill
  have replay := (thmOP1A_compressed_wfa_competitive_bound empty execute rfl project (start 0)
    rfl execution_distortion projection_distortion 1).2.1
  exact ⟨z, run, bill, bill.le.trans (replay.trans weak_online)⟩

end ClusterSwitch

open ClusterSwitch in
theorem op1a_weak_coupling_distortion_witness :
    let B : Resource 1 := fun _ => 1
    let tight : Resource 1 := fun _ => 0
    let k : ℝ := Fintype.card hierDistance.ZeroQuotient
    Fintype.card Full = 18 ∧ Fintype.card Hier = 12 ∧
    VRel (executable true) B 2 - VRel (relaxed true) B 2 = 1 ∧
    VRel (relaxed true) B 2 ≤ VRel (physical true) B 2 ∧
    VRel (physical true) B 2 ≤ VTot (physical true) (zeroFloor 1) B 2 ∧
    VTot (physical true) (zeroFloor 1) B 2 ≤ VRel (executable true) B 2 ∧
    VRel (executable true) B 2 ≤ VRel (relaxed true) tight 2 ∧
    catalogOpt hierDistance (start 0) hierTasks 1 =
      catalogOpt fullDistance (embed empty (start 0)) fullTasks 1 + 1 ∧
    (executedWFA (H := hierTasks) hierDistance (start 0) 1).cost hierDistance.d (start 0) ≤
      k*(2*k-1)*(catalogOpt fullDistance (embed empty (start 0)) fullTasks 1 + 1) +
        (k-1)*(2*k+3)*hierDistance.diameter ∧
    ∃ z, ∃ run : PhysicalExecution.Trajectory graph (PhysicalExecution.taskPrefix graph physicalTasks 1)
        (embed empty (start 0)) z,
      run.cost = (execute.plan (executedWFA hierDistance (start 0) 1)).cost fullDistance.d
        (embed empty (start 0)) ∧
      run.cost ≤ k*(2*k-1)*(catalogOpt fullDistance
        (embed empty (start 0)) fullTasks 1 + 1) + (k-1)*(2*k+3)*hierDistance.diameter := by
  dsimp only
  have frontier := thmOP1A_hierarchical_resource_slack_frontier_sandwich (pair true)
    (zeroFloor 1) (fun _ => 1) 0 2 0 0 ⟨by decide, by decide, by decide, by decide⟩
    (by simpa [creditRate] using tightController)
  refine ⟨(ternary_cluster_family 2).1, (ternary_cluster_family 2).2,
    by rw [executable_weak_value, relaxed_value]; norm_num, frontier.1, frontier.2.1,
    ?_, ?_, by rw [one_request_offline.1,one_request_offline.2]; norm_num, weak_online, weak_physical_online⟩
  · simpa using frontier.2.2.1
  · simpa [relaxed,creditRate] using frontier.2.2.2.1

end
end AlayaFormal.JointExecution
