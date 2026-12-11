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
  progress : ∀ x a, (∃ y ∈ E.support x a, E.successor x a y = x) ∨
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
      choose q hq using fun y (hy : y ∈ E.support x a) => ih y _ h (legal y hy)
      rcases r.progress x a with ⟨y,hy,he⟩ | decrease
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
        apply certified_act E x a child k _ _ _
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
      · intro i
        exact add_nonneg (CausalPolicy.resource_nonneg _ _ _) (mul_nonneg (Nat.cast_nonneg _) (δpos i))
      · exact add_nonneg (CausalPolicy.worstLoss_nonneg _ _) ηpos
      · intro y hy
        obtain ⟨hl,hb,hm,hu⟩ := ih y _ h (legal y hy)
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
  compression : MacroCompressionMorphism A E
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

/-- Exact slack accounting uses rational subtraction for resources and guarded natural
subtraction for memory. The guard excludes underflow in both reservations. -/
structure ClusterReserve (pair : WeakClusterPair I L E A δ Δ η clock)
    (B P : Resource p) (M ctrl : ℕ) : Prop where
  paid : ∀ i, 0 ≤ P i
  fits : ctrl + Δ ≤ M
  peak : pair.compression.peakBound + ctrl ≤ M

theorem thmOP1A_hierarchical_resource_slack_frontier_sandwich
    (pair : WeakClusterPair I L E A δ Δ η clock)
    (B P : Resource p) (M ctrl : ℕ) (res : ClusterReserve pair B P M ctrl)
    (feas : RelaxedController F (fun i => B i - P i - A.horizon * δ i) (M - ctrl - Δ)) :
    VRel F B M ≤ VRel E B M ∧ VRel E B M ≤ VTot E B M ∧
    VTot E B M ≤ VRel A (B - P) (M - ctrl) ∧
    VRel A (B - P) (M - ctrl) ≤
      VRel F (fun i => B i - P i - A.horizon * δ i) (M - ctrl - Δ) + η := by
  let tight := fun i => B i - P i - A.horizon * δ i
  have lift (c : RelaxedController F tight (M-ctrl-Δ)) := pair.transfer (b' := B-P)
    (m' := M-ctrl) c (fun i => by change _ ≤ B i - P i; dsimp [tight]; linarith)
    (by have := res.fits; omega)
  have pay (a : RelaxedController A (B-P) (M-ctrl)) :
      ∃ c : FullResourceController E B M, c.policy.worstLoss E.initial ≤ a.policy.worstLoss A.initial := by
    let f := pair.compression
    obtain ⟨hl,hr,hm,hu⟩ := f.expand_sound a.policy _ _ A.horizon (B-P)
      (a.policy.worstLoss A.initial) f.initial a.legal a.budget le_rfl
    exact ⟨⟨f.expand a.policy A.initial E.initial, P, res.paid, ctrl, ctrl, E.initial, rfl,
      PolicyDAG.legal_mono _ _ hl f.horizon, fun i => by
        have h := hr i
        change _ ≤ B i - P i at h
        linarith,
      (Nat.add_le_add_right hm _).trans res.peak, by have := res.fits; omega⟩, hu⟩
  obtain ⟨a,_⟩ := lift feas
  obtain ⟨c,_⟩ := pay a
  refine ⟨pair.relaxation.value_le c.strip, optimistic_control_free_le_total c, ?_, ?_⟩
  · apply le_csInf (s := relaxedLosses A (B-P) (M-ctrl)) ⟨_,a,rfl⟩
    rintro u ⟨b,rfl⟩
    obtain ⟨z,hz⟩ := pay b
    exact (csInf_le (total_bdd E B M) ⟨z,rfl⟩).trans (by exact_mod_cast hz)
  · apply sub_le_iff_le_add.mp
    apply le_csInf (s := relaxedLosses F tight (M-ctrl-Δ)) ⟨_,feas,rfl⟩
    rintro u ⟨b,rfl⟩
    obtain ⟨z,hz⟩ := lift b
    have lo : VRel A (B-P) (M-ctrl) ≤ (z.policy.worstLoss A.initial : ℝ) :=
      csInf_le (relaxed_bdd _ _ _) ⟨z,rfl⟩
    have hu : (z.policy.worstLoss A.initial : ℝ) ≤ (b.policy.worstLoss (F).initial : ℝ) + η := by
      exact_mod_cast hz
    linarith

theorem thmOP1A_zero_coupling_exact_closure
    (pair : WeakClusterPair I L E A 0 0 0 clock) (B : Resource p) (M : ℕ)
    (peak : pair.compression.peakBound ≤ M)
    (feas : RelaxedController (couplingRelaxation A 0 0 0 clock) B M) :
    VRel (couplingRelaxation A 0 0 0 clock) B M = VRel E B M ∧ VRel A B M = VRel E B M := by
  have h := thmOP1A_hierarchical_resource_slack_frontier_sandwich pair B 0 M 0
    ⟨fun _ => le_rfl, by simp, by simpa using peak⟩ (by simpa using feas)
  simp only [Pi.zero_apply, sub_zero, mul_zero, Nat.sub_zero, Rat.cast_zero, add_zero] at h
  obtain ⟨h₁,h₂,h₃,h₄⟩ := h
  exact ⟨le_antisymm h₁ (h₂.trans (h₃.trans h₄)), le_antisymm (h₄.trans h₁) (h₂.trans h₃)⟩

theorem thmOP1A_explicit_additive_gap_under_sensitivity
    (pair : WeakClusterPair I L E A δ Δ η clock)
    (B P : Resource p) (M ctrl : ℕ) (res : ClusterReserve pair B P M ctrl)
    (feas : RelaxedController F (fun i => B i - P i - A.horizon * δ i) (M-ctrl-Δ))
    (U lower Λ : ℝ) (upperCert : VRel A (B-P) (M-ctrl) ≤ U) (lowerCert : lower ≤ VRel F B M)
    (sensitivity :
      VRel F (fun i => B i - P i - A.horizon * δ i) (M-ctrl-Δ) - VRel F B M ≤
        Λ * ∑ i, ((B i - (B i - P i - A.horizon * δ i) : ℚ) : ℝ)) :
    0 ≤ U - lower ∧ U - lower ≤ (U - VRel A (B-P) (M-ctrl)) + (VRel F B M - lower) +
      η + Λ * ∑ i, ((P i + A.horizon * δ i : ℚ) : ℝ) := by
  obtain ⟨h₁,h₂,h₃,h⟩ := thmOP1A_hierarchical_resource_slack_frontier_sandwich pair B P M ctrl res feas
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
def ready (x : Full) : Bool := decide (x.2 1 ≠ 0)
def observe (x : Full) : Hier := if ready x then goal x.1 else start x.1
def resident (h : Hier) := ready (embed empty h)

/-- Eviction releases the old cluster, retaining the interface and any recovery already
present. Installation is disabled until the old cluster is empty; a direct shortcut
can recover in one step without first clearing the old cluster. -/
inductive Atomic | evict | install | shortcut deriving DecidableEq

instance : Fintype Atomic := ⟨{.evict,.install,.shortcut}, by intro a; cases a <;> decide⟩

def clear (x : Full) : Full := (x.1, Function.update x.2 0 0)

def next (x : Full) : Atomic → Full
  | .evict => clear x
  | .install => if x.2 0 = 0 then embed empty (goal x.1) else x
  | .shortcut => embed empty (goal x.1)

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
  cost _ a _ _ := match a with
    | .evict => if credit then 1 else 0
    | .install | .shortcut => 1
  cost_nonneg _ a _ _ := by cases a <;> cases credit <;> decide
  peak x a _ := max (globalMem Fin.val (fun _ s => if s = 0 then 0 else 1) x)
    (globalMem Fin.val (fun _ s => if s = 0 then 0 else 1) (next x a))
  terminal _ := true
  loss x := if ready x then 0 else 1
  loss_nonneg x := by split <;> decide
  horizon := 2

def quote (credit : Bool) : ℚ := if credit then 2 else 1
def creditRate (credit : Bool) : Resource 1 := fun _ => if credit then 1 else 0

abbrev executable (credit : Bool) : CausalExecModel 1 where
  X := Hier
  A := Bool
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
  successor h recover _ := if recover then goal h.1 else h
  cost _ recover _ _ := if recover then quote credit else 0
  cost_nonneg _ a _ _ := by cases a <;> cases credit <;> decide
  peak h recover _ := if recover then h.1.val + 1 else 0
  terminal _ := true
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

private theorem evict_safe : ∀ h : Hier, (physical false).peak (embed empty h) .evict () ≤ 2 := by
  decide +kernel
private theorem install_safe : ∀ h : Hier, (physical false).peak (clear (embed empty h)) .install () ≤ 2 := by
  decide +kernel

def compression (b : Bool) : MacroCompressionMorphism (executable b) (physical b) where
  represents h x := x = embed empty h
  initial := rfl
  span := 2
  peakBound := 2
  fragment _ _ a := if (a : Bool) then switchTree b else .exit ()
  fragment_verified h x a hx := by
    subst x
    cases a with
    | false => exact ⟨Finset.mem_univ _, rfl, by decide, fun _ => le_rfl⟩
    | true =>
      intro _ _
      refine ⟨evict_safe h, ?_⟩
      intro _ _
      refine ⟨install_safe h, Finset.mem_univ _, ?_, by decide, ?_⟩
      · change next (clear (embed empty h)) .install = embed empty (goal h.1)
        simp [next, clear, embed]
      · intro i
        cases b <;> change (0 : ℚ) + _ + 1 ≤ _ <;> norm_num [quote]
  terminal h x hx _ := by subst x; exact ⟨rfl,le_rfl⟩
  horizon := le_rfl

def projectedAction (x : Full) : Atomic → Bool
  | .evict => false
  | .install => decide (x.2 0 = 0)
  | .shortcut => true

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
  horizon := le_rfl

def decisionRank (b : Bool) : DecisionRank (relaxed b) where
  rank h := if h = goal h.1 then 0 else 1
  progress := by cases b <;> decide +kernel

def pair (b : Bool) : WeakClusterPair (Fin 2) Local (physical b) (executable b) (creditRate b) 0 0 2 where
  carrier := Equiv.refl _
  compression := compression b
  relaxation := simulation b
  cost_nonneg := by cases b <;> decide
  loss_nonneg := le_rfl
  clockFit := Or.inr ⟨decisionRank b, by cases b <;> decide⟩

def stop (b : Bool) (B : Resource 1) (M : ℕ) (pos : ∀ i, 0 ≤ B i) : RelaxedController (relaxed b) B M :=
  ⟨.halt,rfl,pos,Nat.zero_le _⟩

def recover (b : Bool) : RelaxedController (relaxed b) (fun _ => 1) 2 where
  policy := .act true (fun _ => .halt)
  legal := fun _ _ => rfl
  budget := by cases b <;> decide +kernel
  memory := by cases b <;> decide +kernel

theorem relaxed_value (b : Bool) : VRel (relaxed b) (fun _ => 1) 2 = 0 := by
  have hu : VRel (relaxed b) (fun _ => 1) 2 ≤ ((recover b).policy.worstLoss (relaxed b).initial : ℝ) :=
    csInf_le (relaxed_bdd _ _ _) ⟨recover b,rfl⟩
  have loss : (recover b).policy.worstLoss (relaxed b).initial = 0 := by cases b <;> decide +kernel
  rw [loss, Rat.cast_zero] at hu
  exact le_antisymm hu (zero_lower_bound (recover b))

/-- In one decision a quote of two cannot be bought with one unit. Halting, or
waiting and then halting, both have terminal loss one. -/
theorem executable_weak_value : VRel (executable true) (fun _ => 1) 2 = 1 := by
  let A := executable true
  let halt : RelaxedController A (fun _ => 1) 2 :=
    ⟨.halt,rfl,fun _ => (by decide : (0 : ℚ) ≤ 1), by decide⟩
  apply le_antisymm
  · have h : VRel A (fun _ => 1) 2 ≤ (halt.policy.worstLoss A.initial : ℝ) :=
      csInf_le (relaxed_bdd _ _ _) ⟨halt,rfl⟩
    change _ ≤ ((1 : ℚ) : ℝ) at h
    simpa using h
  · apply le_csInf (s := relaxedLosses A (fun _ => 1) 2) ⟨_,halt,rfl⟩
    rintro u ⟨⟨t,legal,budget,mem⟩,rfl⟩
    change (1 : ℝ) ≤ (t.worstLoss A.initial : ℝ)
    cases t with
    | halt => change (1 : ℝ) ≤ ((1 : ℚ) : ℝ); norm_num
    | act a n =>
      have hy : () ∈ A.support A.initial a := Finset.mem_univ _
      have hl : (n ()).Legal (A.successor A.initial a ()) 0 := legal () hy
      cases a with
      | true =>
        have hb := (CausalPolicy.branch_resource A.initial true n () hy 0).trans (budget 0)
        change 2 + _ ≤ (1 : ℚ) at hb
        linarith [(n ()).resource_nonneg (A.successor A.initial true ()) 0]
      | false =>
        have hb := CausalPolicy.branch_loss A.initial false n () hy
        cases he : n () with
        | halt =>
          rw [he] at hb
          change (1 : ℚ) ≤ _ at hb
          exact_mod_cast hb
        | act a' n' =>
          rw [he] at hl
          exact False.elim hl

end ClusterSwitch

open ClusterSwitch in
theorem op1a_zero_coupling_exact_witness :
    Fintype.card Full = 18 ∧ Fintype.card Hier = 12 ∧
    (compression false).fragment (start 0) (embed empty (start 0)) true = switchTree false ∧
    VRel (relaxed false) (fun _ => 1) 2 = VRel (physical false) (fun _ => 1) 2 ∧
    VRel (executable false) (fun _ => 1) 2 = VRel (physical false) (fun _ => 1) 2 ∧
    VRel (physical false) (fun _ => 1) 2 = 0 := by
  obtain ⟨hr,ha⟩ := thmOP1A_zero_coupling_exact_closure (pair false) (fun _ => 1) 2
    le_rfl (recover false)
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

def execute : CatalogTransport hierTasks fullTasks where
  state := embed empty
  impl _ := id
  location _ _ := rfl

def project : CatalogTransport fullTasks hierTasks where
  state := observe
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
    have mapReady : ∀ u : Full, resident (observe u) = ready u := by decide +kernel
    change (if resident (observe x) = false ∧ resident (observe y) = true then (2 : ℝ) else 0) ≤
      (if ready x = false ∧ ready y = true then (1 : ℝ) else 0) + 0 +
        if activeSwitch (observe x) (observe y) then 1 else 0
    rw [mapReady,mapReady]
    cases hx : ready x <;> cases hy : ready y <;>
      norm_num [observe,hx,hy,activeSwitch,start,goal]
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

end ClusterSwitch

open ClusterSwitch in
theorem op1a_weak_coupling_distortion_witness :
    let B : Resource 1 := fun _ => 1
    let tight : Resource 1 := fun _ => 0
    let k : ℝ := Fintype.card hierDistance.ZeroQuotient
    VRel (executable true) B 2 - VRel (relaxed true) B 2 = 1 ∧
    VRel (relaxed true) B 2 ≤ VRel (physical true) B 2 ∧
    VRel (physical true) B 2 ≤ VTot (physical true) B 2 ∧
    VTot (physical true) B 2 ≤ VRel (executable true) B 2 ∧
    VRel (executable true) B 2 ≤ VRel (relaxed true) tight 2 ∧
    catalogOpt hierDistance (start 0) hierTasks 1 =
      catalogOpt fullDistance (embed empty (start 0)) fullTasks 1 + 1 ∧
    (executedWFA (H := hierTasks) hierDistance (start 0) 1).cost hierDistance.d (start 0) ≤
      k*(2*k-1)*(catalogOpt fullDistance
        (embed empty (start 0)) fullTasks 1 + 1) + (k-1)*(2*k+3)*hierDistance.diameter := by
  dsimp only
  have frontier := thmOP1A_hierarchical_resource_slack_frontier_sandwich (pair true)
    (fun _ => 1) 0 2 0 ⟨fun _ => le_rfl, by decide, le_rfl⟩
    (stop true _ _ (fun _ => (by norm_num : (0 : ℚ) ≤ 1 - 0 - 1 * 1)))
  refine ⟨by rw [executable_weak_value, relaxed_value]; norm_num, frontier.1, frontier.2.1,
    ?_, ?_, by rw [one_request_offline.1,one_request_offline.2]; norm_num, weak_online⟩
  · simpa using frontier.2.2.1
  · simpa [relaxed,creditRate] using frontier.2.2.2

#print axioms hierConfig_additive_vs_global_product_card
#print axioms heterogeneous_sum_product
#print axioms additive_strictly_lt_product
#print axioms activeCluster_embed_eliminates_cross_peak
#print axioms hierarchical_directed_distance_sandwich
#print axioms thmOP1A_compressed_wfa_competitive_bound
#print axioms executedWFA_physical_realization
#print axioms DecisionRank.normalize
#print axioms WeakClusterPair.transfer
#print axioms thmOP1A_hierarchical_resource_slack_frontier_sandwich
#print axioms thmOP1A_zero_coupling_exact_closure
#print axioms thmOP1A_explicit_additive_gap_under_sensitivity
#print axioms ternary_cluster_counts
#print axioms op1a_zero_coupling_exact_witness
#print axioms op1a_weak_coupling_distortion_witness

end
end AlayaFormal.JointExecution
