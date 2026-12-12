module

public import AlayaFormal.Stage4Reconstruction.ClosureInvestment
public import AlayaFormal.Stage4Reconstruction.MeteredIncrementalClosureFlow
public import AlayaFormal.Stage4Reconstruction.OperationalConfidenceBridge

@[expose] public section

namespace AlayaFormal.Stage5FrontierClosures.VariationBudgetedRetention

open Finset AlayaFormal.Stage4Reconstruction
open ClosureInvestment

/-! Volume III §8.5(1). As in R1, round r is served by state r+1.
Each physical state is the restriction of a virtual ideal to that round's lifetime mask. -/

section Reuse

variable {U : Type*} [DecidableEq U]

/-- The prerequisite sets here contain all strict ancestors (or the reflexive closure). -/
def dirtyCone [Fintype U] (pre : U → Finset U) (D : Finset U) : Finset U :=
  univ.filter fun u => u ∈ D ∨ ∃ v ∈ pre u, v ∈ D

def reusable (pre : U → Finset U) (C : Finset U) := C.filter fun u => pre u ⊆ C

theorem v1_maximal_reusable_ideal [Fintype U] (pre : U → Finset U)
    (trans : ∀ u v, v ∈ pre u → pre v ⊆ pre u) (C : Finset U) :
    reusable pre C = univ \ dirtyCone pre (univ \ C) ∧
    IsIdeal pre (reusable pre C) ∧ reusable pre C ⊆ C ∧
    ∀ I, IsIdeal pre I → I ⊆ C → I ⊆ reusable pre C := by
  refine ⟨?_, ?_, filter_subset _ _, ?_⟩
  · ext u
    simp [reusable, dirtyCone, Finset.subset_iff]
  · intro u hu v hv
    have h := (mem_filter.mp hu).2
    exact mem_filter.mpr ⟨h hv, Subset.trans (trans u v hv) h⟩
  · intro I hi hc u hu
    exact mem_filter.mpr ⟨hc hu, Subset.trans (hi u hu) hc⟩

variable {K : Type} [Field K]

/-- The partition needs neither an ideal hypothesis nor positivity. D can be any
expanded dirty cone, including one computed outside the old materialized ideal. -/
theorem v1_step_rematerialization_identity (c : U → K) (old W D : Finset U) :
    price c (W \ (old \ D)) = price c (W \ old) + price c (W ∩ old ∩ D) := by
  have hd : Disjoint (W \ old) (W ∩ old ∩ D) :=
    disjoint_left.mpr fun _ h k => (mem_sdiff.mp h).2 (mem_inter.mp (mem_inter.mp k).1).2
  unfold price
  rw [← sum_union hd]
  congr 1
  ext
  simp only [mem_union, mem_sdiff, mem_inter]
  tauto

def dirtyTax (s c : U → K) (S R D : Finset U) := b s c (S ∩ R ∩ D)

theorem v1_switch_exact (s c : U → K) (S R D : Finset U) :
    price s (S \ (R \ D)) + price c (R \ (S \ D)) -
      (price s (S \ R) + price c (R \ S)) = dirtyTax s c S R D := by
  rw [v1_step_rematerialization_identity, v1_step_rematerialization_identity c,
    inter_comm R S, dirtyTax, b, price_add]
  ring

variable [LinearOrder K] [IsStrictOrderedRing K]

theorem v1_dirty_intersection_tax_bound {ι : Type*} (E : Finset ι)
    (s c : ι → U → K) (hs : ∀ e u, 0 ≤ s e u) (hc : ∀ e u, 0 ≤ c e u)
    (S R D : ι → Finset U) :
    ∑ e ∈ E, dirtyTax (s e) (c e) (S e) (R e) (D e) ≤
      ∑ e ∈ E, b (s e) (c e) (D e) :=
  sum_le_sum fun e _ => b_monotone (hs e) (hc e) inter_subset_right

theorem v1_strict_saving_iff (s c : U → K) (S R D : Finset U) :
    dirtyTax s c S R D < b s c (S ∩ R) ↔ 0 < b s c ((S ∩ R) \ D) := by
  unfold dirtyTax b
  have := price_sdiff_inter (fun u => s u + c u) (S ∩ R) D
  constructor <;> intro <;> linarith

theorem v1_positive_clean_saving (s c : U → K) (S R D : Finset U)
    (hp : ∀ u, 0 < s u + c u) (hne : ((S ∩ R) \ D).Nonempty) :
    dirtyTax s c S R D < b s c (S ∩ R) :=
  (v1_strict_saving_iff ..).2 (sum_pos (fun u _ => hp u) hne)

theorem v1_single_leaf_tightness :
    let S : Finset (Fin 2) := {0, 1}
    let D : Finset (Fin 2) := {1}
    let s := fun _ : Fin 2 => (1 : ℚ)
    let c := fun _ : Fin 2 => (2 : ℚ)
    (∑ _ : Fin 3, dirtyTax s c S S D) = (∑ _ : Fin 3, b s c D) ∧
    dirtyTax s c S S D = 3 ∧ dirtyTax s c S S D < b s c (S ∩ S) := by decide +kernel

theorem v1_zero_price_clean_counterexample :
    let S : Finset (Fin 2) := {0, 1}
    let p := fun u : Fin 2 => if u = 0 then (0 : ℚ) else 1
    (S \ {1}).Nonempty ∧ dirtyTax p p S S {1} = b p p (S ∩ S) := by decide +kernel

end Reuse

section Lift

variable {U : Type*} [Fintype U] [DecidableEq U]
variable {K : Type} [Field K] [LinearOrder K]

structure Incarnations (U : Type*) [Fintype U] [DecidableEq U] (K : Type)
    [Field K] [LinearOrder K] where
  pre : U → Finset U
  live : U → ℕ → Bool
  contains : ∀ u v, v ∈ pre u → ∀ r, live u r → live v r
  interval : ∀ u i j k, i ≤ j → j ≤ k → live u i → live u k → live u j
  install : U → K
  retire : U → K
  hi : ∀ u, 0 ≤ install u
  hd : ∀ u, 0 ≤ retire u
  fee : ℕ → Finset U → K
  pos : ∀ r X, IsIdeal pre X → (∀ u ∈ X, live u r) → 0 ≤ fee r X
  anti : ∀ r X Y, IsIdeal pre X → IsIdeal pre Y → (∀ u ∈ Y, live u r) →
    X ⊆ Y → fee r Y ≤ fee r X
  submod : ∀ r X Y, IsIdeal pre X → IsIdeal pre Y →
    (∀ u ∈ X, live u r) → (∀ u ∈ Y, live u r) →
    fee r (X ∪ Y) + fee r (X ∩ Y) ≤ fee r X + fee r Y

variable (L : Incarnations U K)

def alive (r : ℕ) := univ.filter fun u => L.live u r

theorem alive_ideal (r : ℕ) : IsIdeal L.pre (alive L r) := by
  intro u hu v hv
  exact mem_filter.mpr ⟨mem_univ _, L.contains u v hv r (mem_filter.mp hu).2⟩

def liftedService (r : ℕ) (X : Finset U) := L.fee r (X ∩ alive L r)

theorem v2_lifted_service_preserves_properties (r : ℕ) :
    (∀ X, IsIdeal L.pre X → 0 ≤ liftedService L r X) ∧
    AntitoneOnIdeals L.pre (liftedService L r) ∧
    SubmodularOnIdeals L.pre (liftedService L r) := by
  have ideal (X) (h : IsIdeal L.pre X) := inter_isIdeal h (alive_ideal L r)
  have live (X : Finset U) : ∀ u ∈ X ∩ alive L r, L.live u r :=
    fun _ hu => (mem_filter.mp (mem_inter.mp hu).2).2
  refine ⟨fun X h => L.pos r _ (ideal X h) (live X), ?_, ?_⟩
  · intro X Y hx hy h
    exact L.anti r _ _ (ideal X hx) (ideal Y hy) (live Y) (inter_subset_inter h (Subset.refl _))
  · intro X Y hx hy
    have h : X ∩ Y ∩ alive L r = (X ∩ alive L r) ∩ (Y ∩ alive L r) := by
      ext; simp only [mem_inter]; tauto
    unfold liftedService
    rw [union_inter_distrib_right, h]
    exact L.submod r _ _ (ideal X hx) (ideal Y hy) (live X) (live Y)

def liftedModel : Model U K where
  prereq := L.pre
  install := L.install
  teardown := L.retire
  install_nonneg := L.hi
  teardown_nonneg := L.hd
  service := liftedService L
  service_nonneg r := (v2_lifted_service_preserves_properties L r).1
  service_antitone r := (v2_lifted_service_preserves_properties L r).2.1
  service_submodular r := (v2_lifted_service_preserves_properties L r).2.2

def deploy (X : ℕ → Finset U) : ℕ → Finset U
  | 0 => ∅
  | r+1 => X (r+1) ∩ alive L r

def Feasible (R : ℕ → Finset U) (T : ℕ) :=
  ValidTrajectory L.pre R T ∧ ∀ r < T, R (r+1) ⊆ alive L r

theorem deploy_feasible (X : ℕ → Finset U) (hx : ∀ t, IsIdeal L.pre (X t)) (T : ℕ) :
    Feasible L (deploy L X) T := by
  refine ⟨⟨rfl, ?_⟩, fun _ _ => inter_subset_right⟩
  rintro (_ | r) _
  · exact empty_isIdeal _
  · exact inter_isIdeal (hx _) (alive_ideal L r)

variable [IsStrictOrderedRing K]

/-- Restrict the minimizer to everything already born. The restriction is an ideal,
leaves every past service unchanged, and hence can discard only zero-price units. -/
theorem v2_virtual_monotone_and_causal (t : ℕ) :
    let M := liftedModel L
    M.selected t ⊆ M.selected (t+1) ∧
    (∀ u, 0 < M.weight u → (∀ r < t, u ∉ alive L r) → u ∉ M.selected t) ∧
    Feasible L (deploy L M.selected) t := by
  let M := liftedModel L
  refine ⟨M.r1_monotone_installation (Nat.le_succ t), ?_,
    deploy_feasible L M.selected M.selected_isIdeal t⟩
  let B := (range t).biUnion (alive L)
  let X := M.selected t
  have hb : IsIdeal L.pre B := biUnion_isIdeal _ _ fun r _ => alive_ideal L r
  have h := M.value_le t (inter_isIdeal (M.selected_isIdeal t) hb)
  have eq : (∑ r ∈ range t, M.service r (X ∩ B)) = ∑ r ∈ range t, M.service r X := by
    apply sum_congr rfl
    intro r hr
    change L.fee r (X ∩ B ∩ alive L r) = L.fee r (X ∩ alive L r)
    rw [inter_assoc, inter_eq_right.mpr (show alive L r ⊆ B from
      fun _ hu => mem_biUnion.mpr ⟨r, hr, hu⟩)]
  change price M.weight X + _ ≤ price M.weight (X ∩ B) + _ at h
  rw [eq] at h
  intro u hp hu hx
  have hm : u ∈ X \ B := mem_sdiff.mpr ⟨hx, fun hmem => by
    obtain ⟨r, hr, hru⟩ := mem_biUnion.mp hmem
    exact hu r (mem_range.mp hr) hru⟩
  have hs : M.weight u ≤ price M.weight (X \ B) :=
    single_le_sum (f := M.weight) (fun v _ => M.weight_nonneg v) hm
  linarith [price_sdiff_inter M.weight X B]

omit [IsStrictOrderedRing K] in
/-- A continuous lifetime intersects a monotone virtual path in at most one
run. Hence an entry into the deployment is exactly a first visit. -/
theorem deployment_entries (X : ℕ → Finset U) (hx : Monotone X)
    (w : U → K) (T : ℕ) :
    addedCost w (deploy L X) T = price w (visitedUnion (deploy L X) T) := by
  induction T with
  | zero => simp [addedCost, deploy]
  | succ T ih =>
    let R := deploy L X
    have fresh : R (T+1) \ R T = R (T+1) \ visitedUnion R T := by
      ext u
      simp only [mem_sdiff]
      refine ⟨fun h => ⟨h.1, ?_⟩, fun h => ⟨h.1, fun hu =>
        h.2 (state_subset_visitedUnion R le_rfl hu)⟩⟩
      intro hv
      obtain ⟨i, hi, hui⟩ := mem_biUnion.mp hv
      have hi' := mem_range.mp hi
      cases i with
      | zero => exact notMem_empty u hui
      | succ i =>
        cases T with
        | zero => omega
        | succ t =>
          obtain ⟨xx, li⟩ := mem_inter.mp hui
          have lk := (mem_filter.mp (mem_inter.mp h.1).2).2
          exact h.2 (mem_inter.mpr ⟨hx (show i+1 ≤ t+1 by omega) xx, mem_filter.mpr
            ⟨mem_univ _, L.interval u i t (t+1) (by omega) (by omega) (mem_filter.mp li).2 lk⟩⟩)
    rw [visitedUnion_succ, price_union_sdiff, ← ih, ← fresh]
    exact sum_range_succ _ T

def physicalCost (R : ℕ → Finset U) (T : ℕ) :=
  offlineCost L.install L.retire L.fee R T

def bill (R : ℕ → Finset U) (T : ℕ) (setup : K) :=
  setup + ∑ r ∈ range T, L.fee r (R (r+1))

omit [IsStrictOrderedRing K] in
theorem deployment_bill (X : ℕ → Finset U) (hx : Monotone X) (T : ℕ) :
    physicalCost L (deploy L X) T =
      bill L (deploy L X) T (price (liftedModel L).weight (visitedUnion (deploy L X) T)) := by
  have bal := trajectory_balance L.retire (deploy L X) T
  rw [deployment_entries L X hx, deploy, price_empty, add_zero] at bal
  unfold physicalCost offlineCost bill Model.weight
  rw [price_add, deployment_entries L X hx]
  change _ = price L.install _ + price L.retire _ + _
  rw [bal, add_assoc (price L.install _)]

theorem deployment_bound (X : ℕ → Finset U) (hx : Monotone X) (T : ℕ) :
    physicalCost L (deploy L X) T ≤ price (liftedModel L).weight (X T) +
      ∑ r ∈ range T, liftedService L r (X (r+1)) := by
  rw [deployment_bill L X hx]
  refine add_le_add (price_mono (liftedModel L).weight_nonneg ?_) le_rfl
  intro u hu
  obtain ⟨i, hi, hui⟩ := mem_biUnion.mp hu
  have hi' := mem_range.mp hi
  cases i with
  | zero => exact (notMem_empty u hui).elim
  | succ i => exact hx (show i+1 ≤ T by omega) (mem_inter.mp hui).1

omit [IsStrictOrderedRing K] in
theorem physical_eq_lifted (T : ℕ) (R : ℕ → Finset U) (hr : Feasible L R T) :
    physicalCost L R T =
      offlineCost (liftedModel L).install (liftedModel L).teardown (liftedModel L).service R T := by
  unfold physicalCost offlineCost
  refine congrArg (fun z : K => addedCost L.install R T + removedCost L.retire R T +
    price L.retire (R T) + z) (sum_congr rfl fun r h => ?_)
  change L.fee r _ = L.fee r (R (r+1) ∩ alive L r)
  rw [inter_eq_left.mpr (hr.2 r (mem_range.mp h))]

def lifeOpt (T : ℕ) := (liftedModel L).value T

theorem v2_dynamic_offline_exact_eq (T : ℕ) :
    let M := liftedModel L
    IsLeast {z | ∃ X, IsIdeal L.pre X ∧ z = M.envelope T X} (lifeOpt L T) ∧
    IsLeast {z | ∃ R, Feasible L R T ∧ z = physicalCost L R T} (lifeOpt L T) ∧
    IsLeast {z | ∃ R setup, Feasible L R T ∧ price M.weight (visitedUnion R T) ≤ setup ∧
      z = bill L R T setup} (lifeOpt L T) := by
  let M := liftedModel L
  let X := fun _ : ℕ => M.selected T
  have mono : Monotone X := monotone_const
  have hf := deploy_feasible L X (fun _ => M.selected_isIdeal T) T
  have lo (R) (hr : Feasible L R T) : lifeOpt L T ≤ physicalCost L R T := by
    rw [physical_eq_lifted L T R hr]
    obtain ⟨h, k⟩ := (M.r1_offline_opt_eq_static_envelope T).1 R hr.1
    exact h.trans k
  have eq := (lo _ hf).antisymm (deployment_bound L X mono T)
  refine ⟨⟨⟨M.selected T, M.selected_isIdeal T, rfl⟩, ?_⟩,
    ⟨⟨_, hf, eq⟩, ?_⟩, ⟨⟨_, _, hf, le_rfl, eq.trans (deployment_bill L X mono T)⟩, ?_⟩⟩
  · rintro _ ⟨Y, hy, rfl⟩
    exact M.value_le T hy
  · rintro _ ⟨R, hr, rfl⟩
    exact lo R hr
  · rintro _ ⟨R, setup, hr, hs, rfl⟩
    refine ((M.r1_offline_opt_eq_static_envelope T).1 R hr.1).1.trans (add_le_add hs ?_)
    apply sum_le_sum
    intro r h
    have rT := mem_range.mp h
    have ht : r+1 ≤ T := by omega
    have anti := M.service_antitone r _ _ (hr.1.2 _ ht)
      (visitedUnion_isIdeal R T hr.1.2) (state_subset_visitedUnion R ht)
    change liftedService L r _ ≤ L.fee r (R (r+1) ∩ alive L r) at anti
    rwa [inter_eq_left.mpr (hr.2 r rT)] at anti

def lifeAlg (T : ℕ) := physicalCost L (deploy L (liftedModel L).selected) T

theorem v2_against_moving (T : ℕ) (R : ℕ → Finset U) (hr : Feasible L R T) :
    lifeAlg L T ≤ 2 * physicalCost L R T := by
  rw [physical_eq_lifted L T R hr]
  exact (deployment_bound L _ (liftedModel L).r1_monotone_installation T).trans
    ((liftedModel L).r1_two_competitive_against_moving T R hr.1)

end Lift

noncomputable section Carry

variable {U : Type*} [Fintype U] [DecidableEq U] {I : Type*} [DecidableEq I]
variable (L : Incarnations U ℝ) (slot : U → I)

/-- Keep precisely those retiring (respectively incoming) incarnations whose
logical slot has a successor (respectively predecessor) on the other side. -/
def matched (X Y : Finset U) := X.filter fun u => ∃ v ∈ Y, slot u = slot v

def waiver (r : ℕ) (S R : Finset U) :=
  let old := S ∩ (alive L r \ alive L (r+1))
  let new := R ∩ (alive L (r+1) \ alive L r)
  price L.retire (matched slot old new) + price L.install (matched slot new old)

def variation (T : ℕ) := ∑ r ∈ range (T-1), waiver L slot r univ univ

def carryCost (R : ℕ → Finset U) (T : ℕ) :=
  physicalCost L R T - ∑ r ∈ range (T-1), waiver L slot r (R (r+1)) (R (r+2))

def carryOpt (T : ℕ) :=
  sInf {z | ∃ R, Feasible L R T ∧ z = carryCost L slot R T}

theorem v2_free_carry_comparison (T : ℕ) :
    lifeOpt L T ≤ carryOpt L slot T + variation L slot T := by
  have sub (X Y S R : Finset U) :
      matched slot (S ∩ X) (R ∩ Y) ⊆ matched slot (univ ∩ X) (univ ∩ Y) := by
    intro u hu
    obtain ⟨hx, v, hy, he⟩ := mem_filter.mp hu
    exact mem_filter.mpr ⟨mem_inter.mpr ⟨mem_univ _, (mem_inter.mp hx).2⟩, v,
      mem_inter.mpr ⟨mem_univ _, (mem_inter.mp hy).2⟩, he⟩
  have opt := (v2_dynamic_offline_exact_eq L T).2.1
  apply sub_le_iff_le_add.mp
  apply le_csInf
  · obtain ⟨R, hr, _⟩ := opt.1
    exact ⟨_, R, hr, rfl⟩
  · rintro _ ⟨R, hr, rfl⟩
    refine sub_le_sub (opt.2 ⟨R, hr, rfl⟩) (sum_le_sum fun r _ => ?_)
    exact add_le_add (price_mono L.hd (sub _ _ _ _)) (price_mono L.hi (sub _ _ _ _))

/-- A dirty logical slot contributes the retirement of its old incarnation and
the setup of its distinct successor. An unpaired birth or death contributes zero. -/
def replacements (r : ℕ) (S R : Finset U) :=
  ((S ∩ (alive L r \ alive L (r+1))) ×ˢ (R ∩ (alive L (r+1) \ alive L r))).filter
    fun uv => slot uv.1 = slot uv.2

def dirtyReplacementBudget (T : ℕ) :=
  ∑ r ∈ range (T-1), ∑ uv ∈ replacements L slot r univ univ,
    (L.retire uv.1 + L.install uv.2)

theorem v2_free_carry_unique_slot_bound
    (unique : ∀ t u v, L.live u t → L.live v t → slot u = slot v → u = v) (T : ℕ) :
    (∀ r S R, waiver L slot r S R =
      ∑ uv ∈ replacements L slot r S R, (L.retire uv.1 + L.install uv.2)) ∧
    variation L slot T = dirtyReplacementBudget L slot T ∧
    (∀ R, physicalCost L R T - carryCost L slot R T ≤ dirtyReplacementBudget L slot T) ∧
    lifeOpt L T ≤ carryOpt L slot T + dirtyReplacementBudget L slot T := by
  have step (r : ℕ) (S R : Finset U) :
      waiver L slot r S R =
        ∑ uv ∈ replacements L slot r S R, (L.retire uv.1 + L.install uv.2) := by
    let X := S ∩ (alive L r \ alive L (r+1))
    let Y := R ∩ (alive L (r+1) \ alive L r)
    let D := replacements L slot r S R
    have pair (z : U × U) : z ∈ D ↔ (z.1 ∈ X ∧ z.2 ∈ Y) ∧ slot z.1 = slot z.2 := by
      simp only [D, replacements, X, Y, mem_filter, mem_product]
    have one : Set.InjOn (fun z : U × U => slot z.1) ↑D := by
      intro x hx y hy he
      obtain ⟨⟨hx₁,hx₂⟩,ex⟩ := (pair x).mp hx
      obtain ⟨⟨hy₁,hy₂⟩,ey⟩ := (pair y).mp hy
      have live {i j : ℕ} {u : U} {W : Finset U}
          (h : u ∈ W ∩ (alive L i \ alive L j)) : L.live u i :=
        (mem_filter.mp (mem_sdiff.mp (mem_inter.mp h).2).1).2
      exact Prod.ext (unique r _ _ (live hx₁) (live hy₁) he)
        (unique (r+1) _ _ (live hx₂) (live hy₂) (ex.symm.trans (he.trans ey)))
    have old : matched slot X Y = D.image Prod.fst := by
      ext u
      simp only [matched, mem_filter, mem_image, pair, Prod.exists]
      constructor
      · rintro ⟨hu,v,hv,e⟩
        exact ⟨u,v,⟨⟨hu,hv⟩,e⟩,rfl⟩
      · rintro ⟨x,v,⟨⟨hx,hv⟩,e⟩,rfl⟩
        exact ⟨hx,v,hv,e⟩
    have new : matched slot Y X = D.image Prod.snd := by
      ext v
      simp only [matched, mem_filter, mem_image, pair, Prod.exists]
      constructor
      · rintro ⟨hv,u,hu,e⟩
        exact ⟨u,v,⟨⟨hu,hv⟩,e.symm⟩,rfl⟩
      · rintro ⟨u,y,⟨⟨hu,hy⟩,e⟩,rfl⟩
        exact ⟨hy,u,hu,e.symm⟩
    have fst : Set.InjOn (Prod.fst : U × U → U) ↑D :=
      fun _ hx _ hy he => one hx hy (congrArg slot he)
    have snd : Set.InjOn (Prod.snd : U × U → U) ↑D := by
      intro x hx y hy he
      exact one hx hy (((pair x).mp hx).2.trans
        ((congrArg slot he).trans ((pair y).mp hy).2.symm))
    change price L.retire (matched slot X Y) + price L.install (matched slot Y X) = _
    rw [old, new, price, price, sum_image fst, sum_image snd, sum_add_distrib]
  have eq : variation L slot T = dirtyReplacementBudget L slot T :=
    sum_congr rfl fun r _ => step r univ univ
  refine ⟨step, eq, ?_, eq ▸ v2_free_carry_comparison L slot T⟩
  intro R
  rw [carryCost, sub_sub_cancel]
  refine sum_le_sum fun r _ => ?_
  rw [step]
  refine sum_le_sum_of_subset_of_nonneg ?_ (fun z _ _ => add_nonneg (L.hd z.1) (L.hi z.2))
  intro z hz
  obtain ⟨hxy,e⟩ := mem_filter.mp hz
  obtain ⟨hx,hy⟩ := mem_product.mp hxy
  exact mem_filter.mpr ⟨mem_product.mpr
    ⟨mem_inter.mpr ⟨mem_univ _, (mem_inter.mp hx).2⟩,
     mem_inter.mpr ⟨mem_univ _, (mem_inter.mp hy).2⟩⟩, e⟩

theorem v2_two_competitive_dynamic_retention (T : ℕ) :
    lifeAlg L T ≤ 2 * lifeOpt L T ∧
    2 * lifeOpt L T ≤ 2 * carryOpt L slot T + 2 * variation L slot T := by
  let M := liftedModel L
  have hn := sum_nonneg (s := range T) fun r _ => M.service_nonneg r _ (M.selected_isIdeal T)
  exact ⟨(deployment_bound L _ M.r1_monotone_installation T).trans
    ((M.r1_two_competitive_strengthened T).trans (sub_le_self _ hn)),
    by linarith only [v2_free_carry_comparison L slot T]⟩

end Carry

noncomputable section LiftedFlow

open MeteredIncrementalClosureFlow hiding IsIdeal price physicalCost

variable {U : Type*} [Fintype U] [DecidableEq U] (L : Incarnations U ℝ) (T : ℕ)

/-- Inclusive last round T, hence T+1 arrivals in the Stage 4 prefix convention. -/
def bornBy := (range (T+1)).biUnion (alive L)

theorem mem_bornBy (u : U) : u ∈ bornBy L T ↔ ∃ r ≤ T, L.live u r := by
  simp [bornBy, alive]

def birthVariation := price (liftedModel L).weight (bornBy L T \ alive L 0)

/-- AND supports name incarnations, so a changed support has a new demand
coordinate. Inactive coordinates have zero mass. The grid is exact, with
integer movement prices and service increments in units of 1/q. -/
structure ANDLift (m : ℕ) where
  b : U → ℕ
  weight : ∀ u, (b u : ℝ) = (liftedModel L).weight u
  q : ℕ
  positive : 0 < q
  C : Fin m → Finset U
  zs : ℕ → Fin m → ℕ
  active : ∀ r e, zs r e ≠ 0 → C e ⊆ alive L r
  service : ∀ r X, X ⊆ alive L r →
    L.fee r X = (↑(∑ e, if C e ⊆ X then 0 else zs r e) : ℝ) / q

abbrev BornIndex := Fin (Fintype.card ↥(bornBy L T))

def incarnation (i : BornIndex L T) : U := ((Fintype.equivFin ↥(bornBy L T)).symm i).val

private theorem incarnation_inj : Function.Injective (incarnation L T) :=
  fun _ _ h => (Fintype.equivFin ↥(bornBy L T)).symm.injective (Subtype.ext h)

def encodeSet (X : Finset U) := univ.filter fun i => incarnation L T i ∈ X

def decodeSet (S : Finset (BornIndex L T)) := S.image (incarnation L T)

private theorem decode_encode (X : Finset U) :
    decodeSet L T (encodeSet L T X) = X ∩ bornBy L T := by
  ext u
  constructor
  · intro h
    obtain ⟨i,hi,rfl⟩ := mem_image.mp h
    exact mem_inter.mpr ⟨(mem_filter.mp hi).2, ((Fintype.equivFin ↥(bornBy L T)).symm i).property⟩
  · intro h
    obtain ⟨hx,hb⟩ := mem_inter.mp h
    let i := Fintype.equivFin ↥(bornBy L T) ⟨u,hb⟩
    have e : incarnation L T i = u := by simp [incarnation, i]
    exact mem_image.mpr ⟨i, mem_filter.mpr ⟨mem_univ _, e.symm ▸ hx⟩, e⟩

private theorem encode_subset (X : Finset U) (S : Finset (BornIndex L T))
    (hb : X ⊆ bornBy L T) : encodeSet L T X ⊆ S ↔ X ⊆ decodeSet L T S := by
  constructor
  · intro h
    have he := image_mono (f := incarnation L T) h
    change decodeSet L T (encodeSet L T X) ⊆ _ at he
    rwa [decode_encode, inter_eq_left.mpr hb] at he
  · intro h i hi
    obtain ⟨j,hj,e⟩ := mem_image.mp (h (mem_filter.mp hi).2)
    exact incarnation_inj L T e ▸ hj

variable {m : ℕ} (D : ANDLift L m)

def flowNetwork : Network m (Fintype.card ↥(bornBy L T)) where
  b i := D.b (incarnation L T i)
  prereq i := encodeSet L T (L.pre (incarnation L T i))
  C e := encodeSet L T (D.C e)
  q := D.q
  positive := D.positive

def flowRound (r : ℕ) : Round m (Fintype.card ↥(bornBy L T)) where
  fee := 0
  d e := (D.zs r e : ℝ) / D.q
  truth S := liftedService L r (decodeSet L T S)
  error := 0
  nonneg _ := by positivity

theorem v2_lifted_grid_exact (r : ℕ) :
    quantize (flowNetwork L T D) (flowRound L T D r) = D.zs r := by
  have hq : (D.q : ℝ) ≠ 0 := by exact_mod_cast D.positive.ne'
  funext e
  change ⌈(D.q : ℝ) * ((D.zs r e : ℝ) / D.q)⌉₊ = D.zs r e
  rw [mul_div_cancel₀ _ hq, Nat.ceil_natCast]

private theorem alive_born (r : ℕ) (hr : r ≤ T) : alive L r ⊆ bornBy L T :=
  fun _ hu => (mem_bornBy L T _).mpr ⟨r,hr,(mem_filter.mp hu).2⟩

private theorem flow_envelope (t : ℕ) (ht : t ≤ T+1) (S : Finset (BornIndex L T)) :
    envelope (flowNetwork L T D) (flowRound L T D) t S =
      (liftedModel L).envelope t (decodeSet L T S) := by
  unfold envelope Model.envelope F
  congr 1
  · have hq : (D.q : ℝ) ≠ 0 := by exact_mod_cast D.positive.ne'
    change (↑(∑ i ∈ S, D.q * D.b (incarnation L T i)) : ℝ) / D.q = _
    rw [← mul_sum, Nat.cast_mul, mul_div_cancel_left₀ _ hq, Nat.cast_sum]
    simp only [price, decodeSet, sum_image (incarnation_inj L T).injOn, D.weight]
  · refine sum_congr rfl fun r hr => ?_
    have hrt := mem_range.mp hr
    change billed _ _ _ = L.fee r (decodeSet L T S ∩ alive L r)
    rw [billed, v2_lifted_grid_exact, D.service _ _ inter_subset_right]
    change 0 + (rent (flowNetwork L T D) (D.zs r) S : ℝ) / D.q = _
    rw [zero_add]
    congr 2
    refine sum_congr rfl fun e _ => ?_
    by_cases hz : D.zs r e = 0
    · simp [hz]
    have ha := D.active r e hz
    have eq : (flowNetwork L T D).C e ⊆ S ↔ D.C e ⊆ decodeSet L T S ∩ alive L r := by
      change encodeSet L T (D.C e) ⊆ S ↔ _
      rw [encode_subset L T (D.C e) S (ha.trans (alive_born L T r (by omega)))]
      exact ⟨fun h => subset_inter h ha, fun h => h.trans inter_subset_left⟩
    simp only [eq]

/-- The maximum minimizer is recovered even in the presence of free units.
Prefix optimality gives the value. The greatest-cut property resolves ties. -/
theorem v2_lifted_r7_prefix_optimal (idx : Index (flowNetwork L T D))
    (t : ℕ) (ht : t ≤ T+1) :
    let Y := decodeSet L T (deployed (flowNetwork L T D) idx (flowRound L T D) t)
    Y = (liftedModel L).selected t ∩ bornBy L T ∧
      (liftedModel L).envelope t Y = lifeOpt L t := by
  let a := flowNetwork L T D
  let rs := flowRound L T D
  let M := liftedModel L
  let X := M.selected t
  let S := deployed a idx rs t
  let R := encodeSet L T X
  have hb : IsIdeal L.pre (bornBy L T) :=
    biUnion_isIdeal _ _ fun r _ => alive_ideal L r
  obtain ⟨hs, opt⟩ := prefix_optimal a idx rs t
  have hi : IsIdeal M.prereq (decodeSet L T S) := by
    intro u hu
    obtain ⟨i,hi,rfl⟩ := mem_image.mp hu
    have hborn : incarnation L T i ∈ bornBy L T :=
      ((Fintype.equivFin ↥(bornBy L T)).symm i).property
    exact (encode_subset L T _ S (hb _ hborn)).mp (hs i hi)
  have hr : MeteredIncrementalClosureFlow.IsIdeal a R := by
    intro i hi j hj
    exact mem_filter.mpr ⟨mem_univ _, M.selected_isIdeal t _ (mem_filter.mp hi).2
      (mem_filter.mp hj).2⟩
  have restrict_le : M.envelope t (decodeSet L T R) ≤ M.value t := by
    rw [show decodeSet L T R = X ∩ bornBy L T from decode_encode L T X]
    refine add_le_add (price_mono M.weight_nonneg inter_subset_left) ?_
    refine sum_le_sum fun r h => le_of_eq ?_
    change L.fee r (X ∩ bornBy L T ∩ alive L r) = L.fee r (X ∩ alive L r)
    have hrt := mem_range.mp h
    rw [inter_assoc, inter_eq_right.mpr (alive_born L T r (by omega))]
  have e (W) : envelope a rs t W = M.envelope t (decodeSet L T W) :=
    flow_envelope L T D t ht W
  have chain : envelope a rs t R ≤ M.value t := (e R).le.trans restrict_le
  have low : M.value t ≤ envelope a rs t S := (M.value_le t hi).trans (e S).ge
  have val : M.envelope t (decodeSet L T S) = M.value t :=
    le_antisymm ((e S).ge.trans ((opt R hr).trans chain)) (M.value_le t hi)
  have sub : R ⊆ S := by
    apply ((run_invariants a idx (history a rs t)).1.ideal a).2 R hr |>.2
    have le : envelope a rs t R ≤ envelope a rs t S := chain.trans low
    unfold envelope at le
    rw [prefix_bill a idx, prefix_bill a idx] at le
    have hq : (0:ℝ) < a.q := by exact_mod_cast a.positive
    exact_mod_cast (div_le_div_iff_of_pos_right hq).mp (le_of_add_le_add_right le)
  refine ⟨Subset.antisymm (subset_inter (M.selected_greatest t hi val) ?_) ?_, val⟩
  · intro u hu
    obtain ⟨i,_,rfl⟩ := mem_image.mp hu
    exact ((Fintype.equivFin ↥(bornBy L T)).symm i).property
  · rw [← decode_encode]
    exact image_mono (incarnation L T) sub

/-- The very stream computing the lifted optima is charged only for births
in the inclusive horizon. Each replacement has its own sink capacity. -/
theorem v2_lifted_r7_augmentation_bound :
    let a := flowNetwork L T D
    let s := runStream a (sparseIndex a) (history a (flowRound L T D) (T+1))
    let P₀ := price (liftedModel L).weight (alive L 0)
    s.triggers ≤ s.totalAugs ∧ (s.totalAugs:ℝ) ≤ (D.q:ℝ) * (P₀ + birthVariation L T) := by
  let a := flowNetwork L T D
  have eq : (P a : ℝ) = price (liftedModel L).weight (bornBy L T) := by
    have all : decodeSet L T univ = bornBy L T := by
      simpa [encodeSet] using decode_encode L T univ
    refine Eq.trans ?_ (congrArg (price (liftedModel L).weight) all)
    rw [P, price, decodeSet, sum_image (incarnation_inj L T).injOn, Nat.cast_sum]
    exact sum_congr rfl fun i _ => D.weight _
  dsimp only
  unfold birthVariation price
  rw [add_comm (∑ u ∈ alive L 0, (liftedModel L).weight u),
    sum_sdiff (alive_born L T 0 (Nat.zero_le _))]
  obtain ⟨le, bound⟩ := r7_triggers_and_augs_le_qP a (sparseIndex a)
    (history a (flowRound L T D) (T+1))
  refine ⟨le, ?_⟩
  have cast := Nat.cast_le (α := ℝ) |>.mpr bound
  rw [Nat.cast_mul, eq] at cast
  exact cast

/-- Round one adds just one unit at price 3. The price-1000 units are
respectively born at round two and never born. -/
def horizonExample : Incarnations (Fin 4) ℝ where
  pre _ := ∅
  live u r := decide (u.val ≤ r ∧ u.val < 3)
  contains _ _ h := (notMem_empty _ h).elim
  interval _ _ _ _ _ _ := by simp only [decide_eq_true_eq]; omega
  install u := if u = 0 then 2 else if u = 1 then 3 else 1000
  retire _ := 0
  hi _ := by split_ifs <;> norm_num
  hd _ := le_rfl
  fee _ _ := 0
  pos _ _ _ _ := le_rfl
  anti _ _ _ _ _ _ _ := le_rfl
  submod _ _ _ _ _ _ _ := le_rfl

theorem v2_birth_horizon_witness :
    let L := horizonExample
    (liftedModel L).weight 2 = 1000 ∧ (liftedModel L).weight 3 = 1000 ∧
    L.live 2 2 ∧ (∀ r, ¬ L.live 3 r) ∧ bornBy L 1 = {0,1} ∧
    price (liftedModel L).weight (alive L 0) = 2 ∧ birthVariation L 1 = 3 := by
  have hb : bornBy horizonExample 1 = {0,1} := by decide +kernel
  have ha : alive horizonExample 0 = {0} := by decide +kernel
  dsimp only
  rw [birthVariation, hb, ha]
  norm_num [price, Model.weight, liftedModel, horizonExample]

end LiftedFlow

noncomputable section Statistics

open MeteredIncrementalClosureFlow

/-- Young's inequality at (3, 3/2), applied after cross multiplication.
There is no division by an empty column's participation count. -/
private theorem holderThirds {ι : Type*} [Fintype ι] (f g : ι → ℝ)
    (hf : ∀ i, 0 ≤ f i) (hg : ∀ i, 0 ≤ g i) :
    ∑ i, (f i) ^ ((1:ℝ)/3) * (g i) ^ ((2:ℝ)/3) ≤
      (∑ i, f i) ^ ((1:ℝ)/3) * (∑ i, g i) ^ ((2:ℝ)/3) := by
  have hp := sum_nonneg (s := univ) fun i _ => hf i
  have hq := sum_nonneg (s := univ) fun i _ => hg i
  rcases hp.eq_or_lt with z | hp
  · have h := (sum_eq_zero_iff_of_nonneg (s := univ) (fun i _ => hf i)).mp z.symm
    simp [fun i => h i (mem_univ i)]
  rcases hq.eq_or_lt with z | hq
  · have h := (sum_eq_zero_iff_of_nonneg (s := univ) (fun i _ => hg i)).mp z.symm
    simp [fun i => h i (mem_univ i), Real.zero_rpow (by norm_num : (2:ℝ)/3 ≠ 0)]
  let a := third (∑ i, f i)
  let b := third (∑ i, g i)
  have ha : 0 < a := by unfold a third; positivity
  have hb : 0 < b := by unfold b third; positivity
  have ea : a^3 = ∑ i, f i := (third_pow hp.le).1
  have eb : b^3 = ∑ i, g i := (third_pow hq.le).1
  have step (i) :
      3*b*a^2 * (third (f i) * third (g i)^2) ≤ f i*b^3 + 2*(g i*a^3) := by
    have hx : 0 ≤ third (f i) := Real.rpow_nonneg (hf i) _
    have hy : 0 ≤ third (g i) := Real.rpow_nonneg (hg i) _
    have H := mul_nonneg (sq_nonneg (third (f i)*b - third (g i)*a))
      (show 0 ≤ third (f i)*b + 2*(third (g i)*a) by positivity)
    linarith only [H, congrArg (· * b^3) (third_pow (hf i)).1,
      congrArg (· * a^3) (third_pow (hg i)).1]
  have h := sum_le_sum (s := univ) fun i _ => step i
  rw [← mul_sum, sum_add_distrib, ← sum_mul, ← mul_sum, ← sum_mul, ← ea, ← eb] at h
  simp_rw [← (third_pow hq.le).2, fun i => ((third_pow (hg i)).2).symm]
  change ∑ i, third (f i) * third (g i)^2 ≤ a * b^2
  apply le_of_mul_le_mul_left _ (show 0 < 3*b*a^2 by positivity)
  exact h.trans_eq (by ring)

theorem v3_per_column_holder_concavity {d : ℕ} (n : Fin (1+d) → ℝ)
    (hn : ∀ j, 0 ≤ n j) :
    ∑ j, n j ^ ((2:ℝ)/3) ≤ (1 + (d:ℝ)) ^ ((1:ℝ)/3) * (∑ j, n j) ^ ((2:ℝ)/3) := by
  simpa using holderThirds (fun _ => 1) n (by simp) hn

theorem v3_cross_column_holder_concavity {A : ℕ} (d : Fin A → ℕ) (T : Fin A → ℝ)
    (hT : ∀ a, 0 ≤ T a) :
    ∑ a, (1 + (d a:ℝ)) ^ ((1:ℝ)/3) * T a ^ ((2:ℝ)/3) ≤
      ((A:ℝ) + ↑(∑ a, d a)) ^ ((1:ℝ)/3) * (∑ a, T a) ^ ((2:ℝ)/3) := by
  simpa [sum_add_distrib] using holderThirds (fun a => 1 + (d a:ℝ)) T
    (fun _ => by positivity) hT

variable {A : ℕ} (d : Fin A → ℕ)

def columnTime (n : (a : Fin A) → Fin (1 + d a) → ℕ) (a : Fin A) : ℝ := ∑ j, (n a j : ℝ)

def columnScale (n : (a : Fin A) → Fin (1 + d a) → ℕ) (a : Fin A) : ℝ :=
  (1 + (d a:ℝ)) ^ ((1:ℝ)/3) * columnTime d n a ^ ((2:ℝ)/3)

theorem v3_unchanged_column_zero_restart_penalty
    (n : (a : Fin A) → Fin (1 + d a) → ℕ) (a : Fin A) (ha : d a = 0) :
    (1 + (d a:ℝ)) ^ ((1:ℝ)/3) = 1 ∧
    columnScale d n a = columnTime d n a ^ ((2:ℝ)/3) ∧
    (∑ j, (n a j:ℝ)^((2:ℝ)/3)) = columnScale d n a := by
  have single (k : ℕ) (hk : k = 0) (v : Fin (1+k) → ℕ) :
      (∑ j, (v j:ℝ)^((2:ℝ)/3)) = (∑ j, (v j:ℝ))^((2:ℝ)/3) := by
    subst k
    simp
  have eq : columnScale d n a = columnTime d n a ^ ((2:ℝ)/3) := by simp [columnScale, ha]
  exact ⟨by simp [ha], eq, (single (d a) ha (n a)).trans eq.symm⟩

/-- Explicit local-clock decay summed over all actual epochs. -/
theorem v3_epoch_decay (n : (a : Fin A) → Fin (1 + d a) → ℕ) :
    ∑ a, ∑ j, ∑ k ∈ Icc 1 (n a j), (k:ℝ) ^ (-(1:ℝ)/3) ≤
      3/2 * ∑ a, columnScale d n a := by
  rw [mul_sum]
  refine sum_le_sum fun a _ => ?_
  refine (sum_le_sum (fun j _ => sum_negative_third (n a j))).trans ?_
  rw [← mul_sum]
  exact mul_le_mul_of_nonneg_left (v3_per_column_holder_concavity
    (fun j => (n a j : ℝ)) (fun _ => Nat.cast_nonneg _)) (by norm_num)

/-- For a single kernel epoch the coefficient includes both the log factor and
the integer rounding and verification tail. Empty epochs cost exactly zero. -/
def epochFactor (p : ProbePlan 1) (t : ℕ) :=
  probeCap p * Real.sqrt (logBudget p t) + probeConstant p

def epochBill (p : ProbePlan 1) (t : ℕ) (ε : ℕ → ℝ) :=
  totalProbeCost p t + 2 * ∑ k ∈ Icc 1 t, ε k

private theorem epoch_bound (p : ProbePlan 1) (t : ℕ) (ε : ℕ → ℝ)
    (h : ProbeCertificate p ε t) :
    epochBill p t ε ≤ epochFactor p t * (t:ℝ)^((2:ℝ)/3) := by
  by_cases ht : t = 0
  · subst t
    simp [epochBill, totalProbeCost, probes, Real.zero_rpow (by norm_num : (2:ℝ)/3 ≠ 0)]
  have h1 : (1:ℝ) ≤ (t:ℝ)^((2:ℝ)/3) :=
    Real.one_le_rpow (by exact_mod_cast Nat.one_le_iff_ne_zero.mpr ht) (by norm_num)
  have hs : 0 ≤ probeSlope p :=
    sum_nonneg fun i _ => mul_nonneg (p.prices i) (p.sampling i).le
  have hc : 0 ≤ probeConstant p :=
    add_nonneg (add_nonneg (sum_nonneg fun i _ => p.prices i) hs)
      (mul_nonneg (by norm_num) p.tail)
  unfold epochBill epochFactor
  linarith only [r7_sublinear_probe_and_stat_remainder p t ε h,
    mul_le_mul_of_nonneg_left h1 hc]

/-- The same explicit maximum applies at both levels of aggregation.
Including zero also covers an empty set of columns. -/
theorem v3_statistical_inheritance_bound
    (n : (a : Fin A) → Fin (1 + d a) → ℕ)
    (p : (a : Fin A) → Fin (1 + d a) → ProbePlan 1)
    (ε : (a : Fin A) → Fin (1 + d a) → ℕ → ℝ)
    (h : ∀ a j, ProbeCertificate (p a j) (ε a j) (n a j)) :
    let factor := fun i : Σ a, Fin (1 + d a) => epochFactor (p i.1 i.2) (n i.1 i.2)
    let C := sSup (insert 0 (Set.range factor))
    (∑ a, ∑ j, epochBill (p a j) (n a j) (ε a j)) ≤ C * ∑ a, columnScale d n a ∧
    C * (∑ a, columnScale d n a) ≤ C *
      (((A:ℝ) + ↑(∑ a, d a)) ^ ((1:ℝ)/3) * (∑ a, columnTime d n a) ^ ((2:ℝ)/3)) := by
  intro factor C
  have bounded := ((Set.finite_range factor).insert 0).bddAbove
  have hc : 0 ≤ C := le_csSup bounded (Set.mem_insert 0 _)
  have cap (a) (j) : epochFactor (p a j) (n a j) ≤ C :=
    le_csSup bounded (Set.mem_insert_of_mem _ ⟨⟨a,j⟩, rfl⟩)
  constructor
  · rw [mul_sum]
    refine sum_le_sum fun a _ => ?_
    refine le_trans ?_ (mul_le_mul_of_nonneg_left (v3_per_column_holder_concavity
      (fun j => (n a j : ℝ)) (fun _ => Nat.cast_nonneg _)) hc)
    rw [mul_sum]
    exact sum_le_sum fun j _ => (epoch_bound _ _ _ (h a j)).trans
      (mul_le_mul_of_nonneg_right (cap a j) (by positivity))
  · exact mul_le_mul_of_nonneg_left (v3_cross_column_holder_concavity d (columnTime d n)
      (fun _ => sum_nonneg fun _ _ => Nat.cast_nonneg _)) hc

end Statistics

noncomputable section Confidence

open OperationalConfidenceBridge
open scoped Classical

/-! Enumerate the finite dependent pairs (a,j) by Fin N. A selector can interleave
their probes arbitrarily. At the first probe of a pair the strict past fixes its
weight forever. No splitting of risk on the basis of that probe is allowed. -/

variable {N K : ℕ} (p : Kernel N K) (sel : Selector N K)
  (w : Fin N → History N K → ℝ) (δ : ℝ)

def assigned (a : Fin N) : History N K → ℝ
  | [] => 0
  | (b,_) :: h => if a = b ∧ samplesOf a h = [] then w a h else assigned a h

def Safe (a : Fin N) := EveryPrefix fun h : History N K =>
  samplesOf a h ≠ [] → capital p a h < N / ((N:ℝ) * (δ * assigned w a h))

def excess (a : Fin N) (h : History N K) :=
  eventValue (¬ Safe p w δ a h) - δ * assigned w a h

private theorem virgin (a : Fin N) (h : History N K) (hz : samplesOf a h = []) :
    Safe p w δ a h ∧ assigned w a h = 0 := by
  induction h with
  | nil => simp [Safe, EveryPrefix, assigned, samplesOf]
  | cons x h ih =>
    obtain ⟨b,y⟩ := x
    have hb : a ≠ b := by
      intro eq
      simp [samplesOf, eq] at hz
    obtain ⟨hs, hw⟩ := ih (by simpa [samplesOf, hb] using hz)
    exact ⟨⟨hs, fun ne => (ne hz).elim⟩, by simp [assigned, hb, hw]⟩

private theorem suffix_samples (a : Fin N) (h : History N K) (hz : samplesOf a h = [])
    (g : History N K) : samplesOf a (g ++ h) = samplesOf a g := by
  induction g with
  | nil => exact hz
  | cons x g ih => cases x; simp [samplesOf, ih]

private theorem locked (a : Fin N) (h : History N K) (hz : samplesOf a h = [])
    (y : Fin K) (g : History N K) :
    samplesOf a (g ++ (a,y)::h) ≠ [] ∧ assigned w a (g ++ (a,y)::h) = w a h := by
  induction g with
  | nil => simp [assigned, samplesOf, hz]
  | cons x g ih =>
    cases x
    simp [samplesOf, assigned, ih.1, ih.2]
    split <;> simp [ih.1]

private theorem safe_suffix (a : Fin N) (h : History N K) (hz : samplesOf a h = [])
    (y : Fin K) (g : History N K)
    (hb : Below p a (N / ((N:ℝ) * (δ * w a h))) (g ++ [(a,y)])) :
    Safe p w δ a (g ++ (a,y)::h) := by
  have step (u : History N K)
      (hh : capital p a (u ++ [(a,y)]) < N / ((N:ℝ) * (δ * w a h))) :
      capital p a (u ++ (a,y)::h) < N / ((N:ℝ) * (δ * assigned w a (u ++ (a,y)::h))) := by
    rw [(locked w a h hz y u).2]
    rw [show u ++ (a,y)::h = (u ++ [(a,y)]) ++ h by simp]
    simpa only [capital, suffix_samples a h hz] using hh
  induction g with
  | nil => exact ⟨(virgin p w δ a h hz).1, fun _ => step [] hb.2⟩
  | cons x g ih => exact ⟨ih hb.1, fun _ => step (x::g) hb.2⟩

/-- Restart the Stage 4 Ville calculation just before the first draw of this
pair. Until that time the excess is zero. Afterwards its stake is fixed. -/
private theorem assigned_ville (hK : 1 ≤ K) (hp : ∀ a, Simplex (p a))
    (hw : ∀ a h, 0 < w a h) (hd : 0 < δ) (a : Fin N)
    (T : ℕ) (h : History N K) (hz : samplesOf a h = []) :
    treeMean p sel (excess p w δ a) T h ≤ 0 := by
  induction T generalizing h with
  | zero =>
    obtain ⟨hs, he⟩ := virgin p w δ a h hz
    simp [treeMean, excess, eventValue, hs, he]
  | succ t ih =>
    by_cases ha : sel h = a
    · let α := δ * w a h
      let next : Selector N K := fun g => sel (g ++ h)
      let bad := fun g => eventValue (¬ Below p a (N / ((N:ℝ) * α)) g)
      have hn : 0 < (N:ℝ) := by exact_mod_cast (Nat.zero_le a.val).trans_lt a.isLt
      have hv : treeMean p next bad (t+1) [] ≤ α := by
        have bound := p1_predictable_laplace_martingale_ville hK hp next a (t+1)
          (mul_pos hn (mul_pos hd (hw a h)))
        rwa [mul_div_cancel_left₀ _ hn.ne'] at bound
      have aux (y : Fin K) (s : ℕ) (g : History N K) :
          treeMean p sel (excess p w δ a) s (g ++ (a,y)::h) ≤
            treeMean p next bad s (g ++ [(a,y)]) - α := by
        induction s generalizing g with
        | zero =>
          rw [treeMean, treeMean, excess, (locked w a h hz y g).2]
          refine sub_le_sub ?_ le_rfl
          unfold bad eventValue
          split
          · rename_i hn'
            rw [ite_eq_left (mt (safe_suffix p w δ a h hz y g) hn')]
          · split <;> norm_num
        | succ s ih' =>
          rw [treeMean, treeMean]
          have act : next (g ++ [(a,y)]) = sel (g ++ (a,y)::h) := by simp [next]
          rw [act]
          refine (sum_le_sum fun z _ => mul_le_mul_of_nonneg_left
            (ih' ((sel (g ++ (a,y)::h),z)::g)) ((hp _).1 z)).trans_eq ?_
          simp only [mul_sub, sum_sub_distrib, ← sum_mul, (hp _).2, one_mul, List.cons_append]
      have act : next [] = a := ha
      rw [treeMean, act] at hv
      rw [treeMean, ha]
      refine (sum_le_sum fun y _ => mul_le_mul_of_nonneg_left (aux y t []) ((hp a).1 y)).trans ?_
      simp only [List.nil_append, mul_sub, sum_sub_distrib, ← sum_mul, (hp _).2, one_mul]
      exact sub_nonpos.mpr hv
    · rw [treeMean]
      exact sum_nonpos fun y _ => mul_nonpos_of_nonneg_of_nonpos ((hp _).1 y)
        (ih _ (by simp [samplesOf, Ne.symm ha, hz]))

def Covered (h : History N K) : Prop := EveryPrefix (fun g => ∀ a,
  let xs := samplesOf a g
  0 < xs.length → l1 (p a) (empirical xs) ≤
    2 * radius N K ((N:ℝ) * (δ * assigned w a g)) xs.length) h

theorem v3_predictable_column_epoch_ville (hK : 1 ≤ K) (hp : ∀ a, Simplex (p a))
    (hw : ∀ a h, 0 < w a h) (budget : ∀ h, ∑ a, assigned w a h ≤ 1)
    (hd : 0 < δ) (T : ℕ) :
    1 - δ ≤ prob p sel T (Covered p w δ) := by
  have reach (h : History N K) (hr : Reach p h) (a : Fin N) (y : Fin K) (hy : 0 < p a y) :
      Reach p ((a,y)::h) := by
    intro b
    rw [samplesOf]
    split
    · subst b
      intro z hz
      rcases List.mem_cons.mp hz with rfl | hm
      · exact hy
      · exact hr _ _ hm
    · exact hr b
  let B := fun h => eventValue (Covered p w δ h)
  have total (s : ℕ) (h : History N K) (hr : EveryPrefix (Reach p) h) :
      1 - δ ≤ treeMean p sel B s h + ∑ a, treeMean p sel (excess p w δ a) s h := by
    induction s generalizing h with
    | zero =>
      simp only [treeMean, excess, sum_sub_distrib, ← mul_sum]
      have cost := mul_le_mul_of_nonneg_left (budget h) hd.le
      let G := fun a => eventValue (¬ Safe p w δ a h)
      have nn (a) : 0 ≤ G a := by unfold G eventValue; split <;> norm_num
      by_cases hb : Covered p w δ h
      · have one : B h = 1 := by simp [B, eventValue, hb]
        linarith only [one, cost, sum_nonneg (s := univ) (fun a _ => nn a)]
      · have fail : ¬ ∀ a, Safe p w δ a h := by
          intro safe
          apply hb
          rw [Covered, everyPrefix_iff]
          intro t ht a
          dsimp only
          intro hs
          have hr' := (everyPrefix_iff _ h).mp hr t ht a
          have hcap := (everyPrefix_iff _ h).mp (safe a) t ht
          exact p1_confidence_of_ratio hK hs (hp a) hr' (hcap (List.ne_nil_of_length_pos hs))
        obtain ⟨a, ha⟩ := not_forall.mp fail
        have h1 := single_le_sum (f := G) (fun b _ => nn b) (mem_univ a)
        rw [show G a = 1 by simp [G, eventValue, ha]] at h1
        have h0 : B h = 0 := by simp [B, eventValue, hb]
        linarith only [h0, cost, h1]
    | succ s ih =>
      simp only [treeMean]
      rw [sum_comm (s := (univ : Finset (Fin N))), ← sum_add_distrib]
      calc
        _ = ∑ y, p (sel h) y * (1 - δ) := by rw [← sum_mul, (hp _).2, one_mul]
        _ ≤ _ := by
          apply sum_le_sum
          intro y _
          rw [← mul_sum, ← mul_add]
          rcases ((hp (sel h)).1 y).eq_or_lt with eq | hy
          · simp [← eq]
          have now : Reach p h := by simpa using (everyPrefix_iff _ h).mp hr 0 (by simp)
          exact mul_le_mul_of_nonneg_left (ih _ ⟨hr, reach h now _ _ hy⟩) hy.le
  have risk := sum_nonpos (s := univ) fun a _ =>
    assigned_ville p sel w δ hK hp hw hd a T [] rfl
  exact (total T [] (by simp [EveryPrefix, Reach, Observed, samplesOf])).trans
    (add_le_of_nonpos_right risk)

end Confidence

noncomputable section JointInheritance

open OperationalConfidenceBridge MeteredIncrementalClosureFlow
open scoped Classical

variable {N K A : ℕ} (p : Kernel N K) (sel : Selector N K)
  (w : Fin N → History N K → ℝ) (δ : ℝ)

/-- Histories run backwards. The selector must be queried on the strict past
at every step, including when several columns' samples are interleaved. -/
def Follows : History N K → Prop
  | [] => True
  | (i,_)::h => Follows h ∧ i = sel h

private theorem transfer_coverage (hp : ∀ i, Simplex (p i)) (T : ℕ)
    (B : History N K → Prop)
    (sound : ∀ h, Follows sel h → h.length = T → Covered p w δ h → B h) :
    prob p sel T (Covered p w δ) ≤ prob p sel T B := by
  have step (s : ℕ) (h : History N K) (hf : Follows sel h) (len : h.length + s = T) :
      treeMean p sel (fun g => eventValue (Covered p w δ g)) s h ≤
        treeMean p sel (fun g => eventValue (B g)) s h := by
    induction s generalizing h with
    | zero =>
      by_cases hc : Covered p w δ h
      · simp [treeMean, eventValue, hc, sound h hf len hc]
      · simp only [treeMean, eventValue, ite_eq_right hc]
        split <;> norm_num
    | succ s ih =>
      simp only [treeMean]
      exact sum_le_sum fun y _ => mul_le_mul_of_nonneg_left
        (ih ((sel h,y)::h) ⟨hf,rfl⟩ (by simp; omega)) ((hp _).1 y)
  exact step T [] trivial (by simp)

private theorem assigned_drop (i : Fin N) (h : History N K) (r : ℕ)
    (hne : samplesOf i (h.drop r) ≠ []) :
    samplesOf i h ≠ [] ∧ assigned w i (h.drop r) = assigned w i h := by
  induction h generalizing r with
  | nil => simp [samplesOf] at hne
  | cons x h ih =>
    obtain ⟨b,y⟩ := x
    cases r with
    | zero => exact ⟨hne,rfl⟩
    | succ r =>
      obtain ⟨ne,eq⟩ := ih r hne
      simp [assigned, samplesOf, ne, eq]
      split <;> simp [ne]

private theorem assigned_floor (wMin : ℝ) (hmin : ∀ i h, wMin ≤ w i h)
    (i : Fin N) (h : History N K) :
    assigned w i h = 0 ∨ wMin ≤ assigned w i h := by
  induction h with
  | nil => exact Or.inl rfl
  | cons x h ih =>
    obtain ⟨b,y⟩ := x
    rw [assigned]
    split
    · exact Or.inr (hmin _ _)
    · exact ih

/-- At each local step the empirical kernel is read from a prefix of the
same experiment. The calibration of Stage 4's time-uniform radius is an
explicit hypothesis on these sample sizes, separate from the TV sensitivity
of the surrogate. The terminal count rules out unbilled extra probes. -/
structure LocalSampling (i : Fin N) (h : History N K) (P : ProbePlan 1)
    (t : ℕ) (ε : ℕ → ℝ) (L cK : ℝ) : Prop where
  risk : P.δ = δ * assigned w i h
  terminal : (samplesOf i h).length = probes P 0 t
  clock : ∀ k ∈ Icc 1 t, ∃ r ≤ h.length,
    let xs := samplesOf i (h.drop r)
    xs.length = probes P 0 k ∧
    radius N K ((N:ℝ) * P.δ) xs.length ≤
      Real.sqrt (cK * Real.log (2 / P.δ) / (xs.length:ℝ)) ∧
    ε k ≤ L * (l1 (p i) (empirical xs) / 2) + P.χ k
  verification : ∀ k ∈ Icc 1 t, P.χ k ≤ P.χ₀ / ((k:ℝ) * (k+1))

/-- For risk at most one half the Stage 4 logarithm absorbs the factor
two inside the confidence logarithm even in a one-step epoch. -/
private theorem log_scale (P : ProbePlan 1) (t : ℕ) (ht : 1 ≤ t)
    (hd : P.δ ≤ 1/2) : Real.log (2 / P.δ) ≤ 2 * logBudget P t := by
  have hp := P.confidence.1
  have hu : (1:ℝ) ≤ t := by exact_mod_cast ht
  have h2 : 2 ≤ (t:ℝ) / P.δ := (le_div_iff₀ hp).mpr (by linarith)
  simp only [logBudget, Nat.cast_one, one_mul, two_mul]
  rw [← Real.log_mul (by positivity) (by positivity)]
  refine Real.log_le_log (by positivity) ?_
  exact (div_le_div_of_nonneg_right (show (2:ℝ) ≤ 2 * t by linarith) hp.le).trans
    (by rw [mul_div_assoc]; exact mul_le_mul_of_nonneg_right h2 (by positivity))

theorem v3_probe_certificate_of_coverage {i : Fin N} {h : History N K}
    {P : ProbePlan 1} {t : ℕ} {ε : ℕ → ℝ} {L cK : ℝ}
    (hc : Covered p w δ h) (hs : LocalSampling p w δ i h P t ε L cK)
    (hL : 0 ≤ L) (hK : 0 ≤ cK) (hd : P.δ ≤ 1/2)
    (hB : P.B 0 = L * Real.sqrt (2 * cK)) :
    ProbeCertificate P ε t := by
  intro k hk
  obtain ⟨r,hr,count,calibrate,lip⟩ := hs.clock k hk
  let xs := samplesOf i (h.drop r)
  have hk₁ := (mem_Icc.mp hk).1
  have hkpos : (0:ℝ) < k := by exact_mod_cast (show 0 < k from hk₁)
  have npos : 0 < xs.length := by
    rw [show xs.length = _ from count, probes]
    exact Nat.ceil_pos.mpr (mul_pos (P.sampling _) (by positivity))
  have cov := (everyPrefix_iff _ h).mp hc r hr i npos
  have lock := (assigned_drop w i h r (List.ne_nil_of_length_pos npos)).2
  rw [lock, ← hs.risk] at cov
  have tv : l1 (p i) (empirical xs) / 2 ≤
      Real.sqrt (cK * Real.log (2 / P.δ) / (xs.length:ℝ)) :=
    le_trans (by linarith only [cov] : l1 (p i) (empirical xs) / 2 ≤
      radius N K ((N:ℝ) * P.δ) xs.length) calibrate
  refine ⟨lip.trans (add_le_add_left ?_ _), hs.verification k hk⟩
  simp only [Fin.sum_univ_one, hB]
  rw [← count, mul_assoc, ← Real.sqrt_mul (by positivity : 0 ≤ 2 * cK)]
  refine mul_le_mul_of_nonneg_left (tv.trans (Real.sqrt_le_sqrt ?_)) hL
  rw [← mul_div_assoc]
  refine div_le_div_of_nonneg_right ?_ (by positivity)
  calc
    _ ≤ cK * (2 * logBudget P t) :=
      mul_le_mul_of_nonneg_left (log_scale P t (hk₁.trans (mem_Icc.mp hk).2) hd) hK
    _ = _ := by ring

/-- These constants are fixed before choosing a horizon or observing a
history. Both the slope and the rounding/verification term must be uniform. -/
structure ColumnRates (A : ℕ) where
  c : Fin A → ℝ
  L : Fin A → ℝ
  κ : Fin A → ℝ
  Cmax : ℝ
  Lmax : ℝ
  κmin : ℝ
  κmax : ℝ
  χmax : ℝ
  cK : ℝ
  wMin : ℝ
  prices : ∀ a, c a ∈ Set.Icc 0 Cmax
  sensitivity : ∀ a, L a ∈ Set.Icc 0 Lmax
  sampling : ∀ a, κ a ∈ Set.Icc κmin κmax
  floor_pos : 0 < κmin
  calibration : 0 ≤ cK
  weight : wMin ∈ Set.Ioc 0 1
  nonneg : 0 ≤ Cmax ∧ 0 ≤ Lmax ∧ 0 ≤ κmax ∧ 0 ≤ χmax

variable (b : ColumnRates A)

def ColumnRates.Fits (a : Fin A) (P : ProbePlan 1) :=
  P.price 0 = b.c a ∧ P.κ 0 = b.κ a ∧
    P.B 0 = b.L a * Real.sqrt (2 * b.cK) ∧ P.χ₀ ≤ b.χmax

def uniformCoefficient :=
  b.Cmax * b.κmax / Real.sqrt (Real.log 2) +
    3 * (b.Lmax * Real.sqrt (2 * b.cK) / Real.sqrt b.κmin) +
    (b.Cmax + b.Cmax * b.κmax + 2 * b.χmax) / Real.sqrt (Real.log 2)

def uniformFactor (M : ℝ) :=
  uniformCoefficient b * Real.sqrt (Real.log (max 1 M / (δ * b.wMin)))

private theorem uniform_nonneg (M : ℝ) : 0 ≤ uniformFactor δ b M := by
  obtain ⟨hc,hl,hκ,hχ⟩ := b.nonneg
  unfold uniformFactor uniformCoefficient
  positivity

private theorem epoch_factor_le (hd : δ ∈ Set.Ioc 0 (1/2)) (a : Fin A)
    (P : ProbePlan 1) (fit : b.Fits a P) (lower : δ * b.wMin ≤ P.δ)
    (t : ℕ) (M : ℝ) (ht : (t:ℝ) ≤ M) : epochFactor P t ≤ uniformFactor δ b M := by
  obtain ⟨price,rate,err,tail⟩ := fit
  obtain ⟨hc,hl,hκ,hχ⟩ := b.nonneg
  have hprice := (b.prices a).2
  have hL := (b.sensitivity a).2
  have hrate := b.sampling a
  have hpos := b.floor_pos
  have slope : probeSlope P ≤ b.Cmax * b.κmax := by
    simp only [probeSlope, Fin.sum_univ_one, price, rate]
    exact mul_le_mul hprice hrate.2 (hpos.le.trans hrate.1) hc
  have error : errorSlope P ≤ b.Lmax * Real.sqrt (2 * b.cK) / Real.sqrt b.κmin := by
    simp only [errorSlope, Fin.sum_univ_one, err, rate]
    exact (div_le_div_of_nonneg_right (mul_le_mul_of_nonneg_right hL (Real.sqrt_nonneg _))
      (Real.sqrt_nonneg _)).trans (div_le_div_of_nonneg_left (by positivity)
        (Real.sqrt_pos.mpr hpos) (Real.sqrt_le_sqrt hrate.1))
  have cap := add_le_add (div_le_div_of_nonneg_right slope (Real.sqrt_nonneg (Real.log 2)))
    (mul_le_mul_of_nonneg_left error (by norm_num : (0:ℝ) ≤ 3))
  have constant : probeConstant P ≤ b.Cmax + b.Cmax * b.κmax + 2 * b.χmax := by
    simp only [probeConstant, Fin.sum_univ_one, price]
    exact add_le_add (add_le_add hprice slope) (mul_le_mul_of_nonneg_left tail (by norm_num))
  have hδ := mul_pos hd.1 b.weight.1
  have log2 : Real.log 2 ≤ Real.log (max 1 M / (δ * b.wMin)) := by
    apply Real.log_le_log (by norm_num)
    rw [le_div_iff₀ hδ]
    have := mul_le_of_le_one_right hd.1.le b.weight.2
    exact le_trans (by linarith [hd.2] : 2 * (δ * b.wMin) ≤ 1) (le_max_left _ _)
  have logBound : logBudget P t ≤ Real.log (max 1 M / (δ * b.wMin)) := by
    simp only [logBudget, Nat.cast_one, one_mul]
    by_cases hz : t = 0
    · simpa [hz] using (Real.log_nonneg (show (1:ℝ) ≤ 2 by norm_num)).trans log2
    have h₀ := P.confidence.1
    exact Real.log_le_log (by positivity)
      ((div_le_div_of_nonneg_left (Nat.cast_nonneg _) hδ lower).trans
        (div_le_div_of_nonneg_right (ht.trans (le_max_right _ _)) hδ.le))
  unfold epochFactor probeCap uniformFactor uniformCoefficient
  conv_rhs => rw [add_mul]
  refine add_le_add (mul_le_mul cap (Real.sqrt_le_sqrt logBound)
    (Real.sqrt_nonneg _) (by positivity)) (constant.trans ?_)
  have h₂ := Real.sqrt_pos.mpr (Real.log_pos (show (1:ℝ) < 2 by norm_num))
  exact le_trans (div_mul_cancel₀ _ h₂.ne').symm.le
    (mul_le_mul_of_nonneg_left (Real.sqrt_le_sqrt log2) (by positivity))

/-- The allocation, every local R4 certificate, and the two Hölder sums
hold on one Ville event. The coefficient is common to the whole family of
horizon-dependent plans. V_op is the sum of actual column restarts. -/
theorem v3_joint_predictable_ville_statistical_inheritance
    (d : Fin A → ℕ) (encode : (Σ a, Fin (1 + d a)) ≃ Fin N)
    (n : (a : Fin A) → Fin (1 + d a) → ℕ)
    (plan : ℕ → History N K → (a : Fin A) → Fin (1 + d a) → ProbePlan 1)
    (ε : History N K → (a : Fin A) → Fin (1 + d a) → ℕ → ℝ)
    (T : ℕ) (hK : 1 ≤ K) (hp : ∀ i, Simplex (p i)) (hd : δ ∈ Set.Ioc 0 (1/2))
    (floor : ∀ z h, b.wMin ≤ w (encode z) h)
    (budget : ∀ h, ∑ z, assigned w (encode z) h ≤ 1)
    (uniform : ∀ t h a j, b.Fits a (plan t h a j))
    (sampling : ∀ h, Follows sel h → h.length = T → ∀ a j,
      LocalSampling p w δ (encode ⟨a,j⟩) h (plan (n a j) h a j)
        (n a j) (ε h a j) (b.L a) b.cK) :
    1 - δ ≤ prob p sel T (fun h =>
      let P := fun a j => plan (n a j) h a j
      let M := ∑ a, columnTime d n a
      Covered p w δ h ∧
      (∀ a j, (P a j).δ = δ * assigned w (encode ⟨a,j⟩) h ∧
        b.wMin ≤ assigned w (encode ⟨a,j⟩) h ∧
        ProbeCertificate (P a j) (ε h a j) (n a j)) ∧
      (∑ a, ∑ j, epochBill (P a j) (n a j) (ε h a j)) ≤
        uniformFactor δ b M * (((A:ℝ) + ↑(∑ a, d a)) ^ ((1:ℝ)/3) * M ^ ((2:ℝ)/3))) := by
  have hmin (i : Fin N) (h : History N K) : b.wMin ≤ w i h := by
    simpa using floor (encode.symm i) h
  have total (h : History N K) : ∑ i, assigned w i h ≤ 1 := by
    rw [← Equiv.sum_comp encode (fun i => assigned w i h)]
    exact budget h
  have ville := v3_predictable_column_epoch_ville p sel w δ hK hp
    (fun i h => b.weight.1.trans_le (hmin i h)) total hd.1 T
  refine ville.trans (transfer_coverage p sel w δ hp T _ ?_)
  intro h hf len covered
  let P := fun a j => plan (n a j) h a j
  let M := ∑ a, columnTime d n a
  have hs := sampling h hf len
  have floorOrZero := fun i => assigned_floor w b.wMin hmin i h
  have nn (i) : 0 ≤ assigned w i h :=
    (floorOrZero i).elim (fun e => e.ge) (fun e => b.weight.1.le.trans e)
  have funds (a) (j) : b.wMin ≤ assigned w (encode ⟨a,j⟩) h := by
    rcases floorOrZero (encode ⟨a,j⟩) with hz | he
    · have pos := (P a j).confidence.1
      change 0 < (plan (n a j) h a j).δ at pos
      rw [(hs a j).risk, hz, mul_zero] at pos
      exact (lt_irrefl _ pos).elim
    · exact he
  have cert (a) (j) : ProbeCertificate (P a j) (ε h a j) (n a j) := by
    have small : assigned w (encode ⟨a,j⟩) h ≤ 1 :=
      (single_le_sum (f := fun i => assigned w i h) (fun i _ => nn i)
        (mem_univ (encode ⟨a,j⟩))).trans (total h)
    exact v3_probe_certificate_of_coverage p w δ covered (hs a j)
      (b.sensitivity a).1 b.calibration
      (by rw [(hs a j).risk]; exact (mul_le_of_le_one_right hd.1.le small).trans hd.2)
      (uniform _ _ _ _).2.2.1
  refine ⟨covered, fun a j => ⟨(hs a j).risk, funds a j, cert a j⟩, ?_⟩
  have stat := v3_statistical_inheritance_bound d n P (ε h) cert
  refine (stat.1.trans stat.2).trans (mul_le_mul_of_nonneg_right ?_ ?_)
  · apply csSup_le ⟨0, Set.mem_insert 0 _⟩
    rintro x (rfl | ⟨⟨a,j⟩,rfl⟩)
    · exact uniform_nonneg δ b M
    · have lower : δ * b.wMin ≤ (plan (n a j) h a j).δ := by
        rw [(hs a j).risk]
        exact mul_le_mul_of_nonneg_left (funds a j) hd.1.le
      have col (i) : 0 ≤ columnTime d n i := sum_nonneg fun _ _ => Nat.cast_nonneg _
      have time : (n a j:ℝ) ≤ M :=
        (single_le_sum (f := fun k => (n a k:ℝ)) (fun _ _ => Nat.cast_nonneg _)
          (mem_univ j)).trans (single_le_sum (f := columnTime d n) (fun i _ => col i) (mem_univ a))
      exact epoch_factor_le δ b hd a _ (uniform _ _ _ _) lower _ M time
  · unfold columnTime
    positivity

end JointInheritance

section Witnesses

/-- The two possible leaf incarnations have the same logical slot. -/
def leafLive (u : Fin 3) (r : ℕ) : Bool :=
  if u = 0 then true else if u = 1 then decide (r = 0) else decide (r ≠ 0)

def andFee (leaf : Fin 3) (S : Finset (Fin 3)) : ℚ :=
  if 0 ∈ S ∧ leaf ∈ S then 0 else 5

theorem andFee_submod (i : Fin 3) (X Y : Finset (Fin 3)) :
    andFee i (X ∪ Y) + andFee i (X ∩ Y) ≤ andFee i X + andFee i Y := by
  simp only [andFee, mem_union, mem_inter]
  by_cases hx : 0 ∈ X <;> by_cases hy : 0 ∈ Y <;>
    by_cases ha : i ∈ X <;> by_cases hb : i ∈ Y <;> norm_num [hx, hy, ha, hb]

/-- With a prerequisite this is C.9 at demand vector (0,5,0,5).
Without a prerequisite it models the two independent AND inputs of C99(a). -/
def leafSystem (dependent : Bool) : Incarnations (Fin 3) ℚ where
  pre u := if dependent ∧ u ≠ 0 then {0} else ∅
  live := leafLive
  contains u v hv r _ := by
    split at hv
    · have : v = 0 := mem_singleton.mp hv
      simp [this, leafLive]
    · exact (notMem_empty _ hv).elim
  interval u i j k hij hjk := by
    unfold leafLive
    split
    · simp
    · split <;> simp only [decide_eq_true_eq] <;> omega
  install u := if u = 0 then (if dependent then 3 else 2)
    else if u = 1 then 2 else (if dependent then 2 else 4)
  retire _ := 0
  hi u := by split_ifs <;> norm_num
  hd _ := le_rfl
  fee r := andFee (if r = 0 then 1 else 2)
  pos _ _ _ _ := by unfold andFee; split_ifs <;> norm_num
  anti r X Y _ _ _ h := by
    generalize (if r = 0 then (1 : Fin 3) else 2) = i
    unfold andFee
    by_cases hy : 0 ∈ Y ∧ i ∈ Y
    · rw [ite_eq_left hy]
      split <;> norm_num
    · have hx : ¬ (0 ∈ X ∧ i ∈ X) := fun hh => hy ⟨h hh.1, h hh.2⟩
      rw [ite_eq_right hy, ite_eq_right hx]
  submod _ X Y _ _ _ _ := andFee_submod _ X Y

set_option maxHeartbeats 1000000 in
theorem v2_leaf_replacement_witness :
    let L := leafSystem true
    let M := liftedModel L
    alive L 0 = {0,1} ∧ alive L 1 = {0,2} ∧
    M.selected 1 = {0,1} ∧ M.selected 2 = univ ∧
    deploy L M.selected 2 = {0,2} ∧ lifeOpt L 2 = 7 ∧ lifeAlg L 2 = 7 := by
  decide +kernel

def staticAnd (b₂ : ℚ) (S : Finset (Fin 2)) :=
  price (fun u => if u = 0 then 2 else b₂) S + if univ ⊆ S then 0 else 5

/-- Removing the positive-price qualification from causality is false:
the maximal minimizer includes free future nodes, but deployment masks them. -/
theorem v2_free_unborn_counterexample :
    let L := { leafSystem true with install := fun _ => 0, hi := fun _ => le_rfl }
    let M := liftedModel L
    2 ∉ alive L 0 ∧ 2 ∈ M.selected 1 ∧ 2 ∉ deploy L M.selected 1 := by decide +kernel

/-- Reusing one name for two separated lifetimes undercharges the union. -/
theorem v2_disconnected_lifetime_counterexample :
    let R := fun i : ℕ => if i = 1 ∨ i = 3 then ({()} : Finset Unit) else ∅
    let p := fun _ : Unit => (1:ℚ)
    addedCost p R 3 = 2 ∧ price p (visitedUnion R 3) = 1 := by decide +kernel

set_option maxHeartbeats 1000000 in
theorem c99a_clean_unit_drops_out_of_max_mincut :
    minimizers independentPrereq (staticAnd 2) = {univ} ∧
    minimizers independentPrereq (staticAnd 4) = {∅} ∧
    staticAnd 2 univ = 4 ∧ staticAnd 4 ∅ = 5 ∧ staticAnd 4 univ = 6 ∧
    (let M := liftedModel (leafSystem false)
     M.selected 1 = {0,1} ∧ M.selected 2 = univ ∧
     0 ∈ deploy (leafSystem false) M.selected 2) ∧
    lifeAlg (leafSystem false) 2 ≤ 2 * lifeOpt (leafSystem false) 2 := by
  decide +kernel

/-- Every deletion forces an empty state. Every re-insertion requires the
sole unit. There is no cheaper feasible intermediate choice. -/
theorem c99b_unbounded_variation_linear_divergence (E : ℕ) (R : ℕ → Finset Unit)
    (empty : ∀ i, i ≤ E → R (2*i) = ∅) (need : ∀ i < E, () ∈ R (2*i+1)) :
    (E:ℚ) ≤ addedCost (fun _ => (1:ℚ)) R (2*E) := by
  induction E with
  | zero => simp [addedCost]
  | succ E ih =>
    have lo := ih (fun i hi => empty i (by omega)) (fun i hi => need i (by omega))
    have one : R (2*E+1) = {()} := by ext x; cases x; simp [need E (by omega)]
    rw [Nat.mul_succ]
    unfold addedCost at *
    rw [sum_range_succ, sum_range_succ, one, empty E (by omega),
      show R (2*E+1+1) = ∅ from empty (E+1) le_rfl]
    simpa [price] using add_le_add_left lo (1:ℚ)

def Faithful {U : Type} (used verified : Finset U) := used ⊆ verified

theorem c99b_ghost_support_violates_ifaith {U : Type} [DecidableEq U]
    (old dirty reverified used : Finset U) (u : U) (hu : u ∈ used)
    (hd : u ∈ dirty) (hn : u ∉ reverified) :
    ¬ Faithful used ((old \ dirty) ∪ reverified) := by
  intro hf
  exact (mem_sdiff.mp ((mem_union.mp (hf hu)).resolve_right hn)).2 hd

theorem c99b_reverification_witness :
    let old : Finset (Fin 2) := {0,1}
    let dirty : Finset (Fin 2) := {1}
    {0} ⊆ old \ dirty ∧ ¬ ({1} ⊆ old \ dirty) ∧ old ⊆ (old \ dirty) ∪ {1} := by decide +kernel

abbrev Observation := ℕ × Bool

def adjacentActive : List Observation → List ℕ
  | [] => []
  | [x] => [x.1]
  | x :: y :: xs =>
    if x.2 = y.2 then x.1 :: adjacentActive (y :: xs) else adjacentActive (y :: xs)

/-- Every observation in an old corroboration stage is superseded as soon
as a later conflicting stage exists, including its non-adjacent members. -/
def stageActive (xs : List Observation) :=
  (xs.filter fun x => !xs.any (fun y => x.1 < y.1 && x.2 != y.2)).map Prod.fst

theorem c99c_adjacent_diff_leaks_stale_state_vs_stage_supersession :
    let xs := [(1,false), (2,false), (3,true)]
    adjacentActive xs = [1,3] ∧ stageActive xs = [3] ∧
    stageActive [(1,false), (2,false)] = [1,2] := by decide +kernel

end Witnesses

noncomputable section Switching

open OperationalConfidenceBridge
open MeteredIncrementalClosureFlow (third third_pow)

/-! A finite strategy can be conditioned on its private random tape and its
past. Each internal node then costs one probe. At a leaf we even allow a
fractional decision for the whole epoch after seeing the entire transcript.
Recording the fraction of earlier positive decisions includes online rules. -/

inductive ProbeTree
  | stop (positive : Set.Icc (0:ℝ) 1)
  | probe (yes no : ProbeTree)

structure Transcript where
  Ω : Type
  finite : Fintype Ω
  plus : Ω → ℝ
  minus : Ω → ℝ
  paid : Ω → ℕ
  positive : Ω → Set.Icc (0:ℝ) 1

attribute [local instance] Transcript.finite

def coin (h : ℝ) (y : Fin 2) := if y = 0 then 1/2 + h else 1/2 - h

def binaryKL (h : ℝ) := kl (coin h) (coin (-h))

theorem c99b_binary_kl (h : ℝ) (hl : 0 < h) (hu : h ≤ 1/4) :
    binaryKL h = 2*h * Real.log ((1/2+h)/(1/2-h)) ∧ binaryKL h ≤ 16*h^2 := by
  have hp : 0 < 1/2+h := by linarith
  have hq : 0 < 1/2-h := by linarith
  have eq : binaryKL h = 2*h * Real.log ((1/2+h)/(1/2-h)) := by
    simp only [binaryKL, kl, coin, Fin.sum_univ_two, ite_true, sub_neg_eq_add, ← sub_eq_add_neg]
    norm_num
    rw [Real.log_div hp.ne' hq.ne', Real.log_div hq.ne' hp.ne']
    ring
  refine ⟨eq, eq.le.trans ?_⟩
  have bound : Real.log ((1/2+h)/(1/2-h)) ≤ 8*h := by
    apply (Real.log_le_sub_one_of_pos (div_pos hp hq)).trans
    rw [sub_le_iff_le_add, div_le_iff₀ hq]
    nlinarith
  exact (mul_le_mul_of_nonneg_left bound (by positivity : 0 ≤ 2*h)).trans_eq (by ring)

def branch (h : ℝ) (D E : Transcript) : Transcript where
  Ω := D.Ω ⊕ E.Ω
  finite := inferInstance
  plus := Sum.elim (fun x => (1/2+h)*D.plus x) (fun x => (1/2-h)*E.plus x)
  minus := Sum.elim (fun x => (1/2-h)*D.minus x) (fun x => (1/2+h)*E.minus x)
  paid := Sum.elim (fun x => D.paid x + 1) (fun x => E.paid x + 1)
  positive := Sum.elim D.positive E.positive

def experiment (h : ℝ) : ProbeTree → Transcript
  | .stop d => ⟨Unit, inferInstance, fun _ => 1, fun _ => 1, fun _ => 0, fun _ => d⟩
  | .probe l r => branch h (experiment h l) (experiment h r)

def FullLaw (D : Transcript) :=
  (∀ x, 0 < D.plus x ∧ 0 < D.minus x) ∧ (∑ x, D.plus x) = 1 ∧ (∑ x, D.minus x) = 1

def information (D : Transcript) := ∑ x, D.plus x * Real.log (D.plus x / D.minus x)
def probeMean (D : Transcript) (p : D.Ω → ℝ) := ∑ x, p x * D.paid x
def distance (D : Transcript) := ∑ x, |D.plus x - D.minus x|

private theorem branch_sum (h : ℝ) (D E : Transcript) (f : (branch h D E).Ω → ℝ) :
    (∑ x, f x) = (∑ x : D.Ω, f (Sum.inl x)) + ∑ y : E.Ω, f (Sum.inr y) :=
  Fintype.sum_sum_type (fun x : D.Ω ⊕ E.Ω => f x)

private theorem branch_info (D : Transcript) (hd : FullLaw D) {a b : ℝ}
    (ha : 0 < a) (hb : 0 < b) :
    ∑ x, a * D.plus x * Real.log (a * D.plus x / (b * D.minus x)) =
      a * Real.log (a/b) + a * information D := by
  have step (x) : a * D.plus x * Real.log (a * D.plus x / (b * D.minus x)) =
      a * Real.log (a/b) * D.plus x + a * (D.plus x * Real.log (D.plus x / D.minus x)) := by
    rw [mul_div_mul_comm, Real.log_mul (div_pos ha hb).ne'
      (div_pos (hd.1 x).1 (hd.1 x).2).ne']
    ring
  simp only [step, sum_add_distrib, ← mul_sum, hd.2.1, mul_one, information]

private theorem branch_paid (D : Transcript) (hd : FullLaw D) (a : ℝ) :
    ∑ x, a * D.plus x * ((D.paid x : ℝ) + 1) = a * (probeMean D D.plus + 1) := by
  simp only [mul_add, mul_one, mul_assoc, ← mul_sum, sum_add_distrib, hd.2.1, probeMean]

/-- Chain rule for the actual stopped experiment. Branch sizes, depths,
and the distribution of the stopping time can differ under the two laws. -/
theorem c99b_adaptive_kl_identity (h : ℝ) (hl : 0 < h) (hu : h ≤ 1/4) (P : ProbeTree) :
    let D := experiment h P
    FullLaw D ∧ information D = binaryKL h * probeMean D D.plus := by
  have hp : 0 < 1/2+h := by linarith
  have hq : 0 < 1/2-h := by linarith
  induction P with
  | stop d =>
    simp [experiment, FullLaw, information, probeMean]
    rfl
  | probe l r il ir =>
    let D := experiment h l
    let E := experiment h r
    have hd : FullLaw D := il.1
    have he : FullLaw E := ir.1
    change FullLaw (branch h D E) ∧ information (branch h D E) =
      binaryKL h * probeMean (branch h D E) (branch h D E).plus
    constructor
    · refine ⟨?_, ?_, ?_⟩
      · rintro (x|x)
        · exact ⟨mul_pos hp (hd.1 x).1, mul_pos hq (hd.1 x).2⟩
        · exact ⟨mul_pos hq (he.1 x).1, mul_pos hp (he.1 x).2⟩
      · rw [branch_sum]
        simp only [branch, Sum.elim_inl, Sum.elim_inr,
          ← mul_sum, hd.2.1, he.2.1]
        ring
      · rw [branch_sum]
        simp only [branch, Sum.elim_inl, Sum.elim_inr,
          ← mul_sum, hd.2.2, he.2.2]
        ring
    · have ed : information D = binaryKL h * probeMean D D.plus := il.2
      have ee : information E = binaryKL h * probeMean E E.plus := ir.2
      rw [information, probeMean, branch_sum, branch_sum]
      simp only [branch, Sum.elim_inl, Sum.elim_inr, Nat.cast_add, Nat.cast_one]
      rw [branch_info D hd hp hq, branch_info E he hq hp, branch_paid D hd, branch_paid E he,
        ed, ee]
      norm_num [binaryKL, kl, coin, Fin.sum_univ_two, sub_eq_add_neg]
      ring

private theorem trace_pinsker (D : Transcript) (hd : FullLaw D) :
    distance D ≤ Real.sqrt (2 * information D) := by
  let e := (Fintype.equivFin D.Ω).symm
  have hp : Simplex (D.plus ∘ e) :=
    ⟨fun i => (hd.1 (e i)).1.le, (e.sum_comp D.plus).trans hd.2.1⟩
  have hq : Simplex (D.minus ∘ e) :=
    ⟨fun i => (hd.1 (e i)).2.le, (e.sum_comp D.minus).trans hd.2.2⟩
  have h := pinsker_l1_le_sqrt_two_kl hp hq (fun i _ => (hd.1 (e i)).2)
  unfold distance information
  rw [← e.sum_comp (fun x => |D.plus x - D.minus x|),
    ← e.sum_comp (fun x => D.plus x * Real.log (D.plus x / D.minus x))]
  exact h

def missedPlus (D : Transcript) := ∑ x, D.plus x * (1 - (D.positive x).val)
def missedMinus (D : Transcript) := ∑ x, D.minus x * (D.positive x).val

private theorem testing (D : Transcript) (hd : FullLaw D) :
    1 ≤ missedPlus D + missedMinus D + distance D := by
  unfold missedPlus missedMinus distance
  refine hd.2.1.symm.le.trans ?_
  rw [← sum_add_distrib, ← sum_add_distrib]
  refine sum_le_sum fun x _ => ?_
  have h := (D.positive x).property
  have le := (mul_le_mul_of_nonneg_right (le_abs_self (D.plus x - D.minus x)) h.1).trans
    (mul_le_of_le_one_right (abs_nonneg _) h.2)
  linarith

def bias (n : ℕ) := 1 / (8 * third n)

/-- A wrong sign loses the gap between Bernoulli means. -/
def signCost (n : ℕ) (P : ProbeTree) (sign : Bool) :=
  let D := experiment (bias n) P
  if sign then probeMean D D.plus + 2 * bias n * n * missedPlus D
  else probeMean D D.minus + 2 * bias n * n * missedMinus D

theorem c99b_one_epoch (n : ℕ) (hn : 0 < n) (P : ProbeTree) :
    (1/16:ℝ) * (n:ℝ)^((2:ℝ)/3) ≤ (signCost n P true + signCost n P false) / 2 := by
  let a := third n
  have hn' : (1:ℝ) ≤ n := by exact_mod_cast hn
  have ha : 1 ≤ a := Real.one_le_rpow hn' (by norm_num)
  have ha' : 0 < a := by linarith
  have cube : a^3 = n := (third_pow (Nat.cast_nonneg n)).1
  have square : a^2 = (n:ℝ)^((2:ℝ)/3) := (third_pow (Nat.cast_nonneg n)).2
  let h := bias n
  have hl : 0 < h := by change 0 < 1/(8*a); positivity
  have hu : h ≤ 1/4 := by
    change 1/(8*a) ≤ 1/4
    rw [div_le_div_iff₀ (by positivity) (by norm_num)]
    linarith
  have scale : 2*h*n = a^2 / 4 := by
    change 2*(1/(8*a))*n = _
    rw [← cube]
    field_simp
    ring
  let D := experiment h P
  have hd : FullLaw D := (c99b_adaptive_kl_identity h hl hu P).1
  have hk : information D = binaryKL h * probeMean D D.plus :=
    (c99b_adaptive_kl_identity h hl hu P).2
  have pm : 0 ≤ probeMean D D.minus :=
    sum_nonneg fun x _ => mul_nonneg (hd.1 x).2.le (Nat.cast_nonneg _)
  have pp : 0 ≤ probeMean D D.plus :=
    sum_nonneg fun x _ => mul_nonneg (hd.1 x).1.le (Nat.cast_nonneg _)
  change 1/16 * (n:ℝ)^((2:ℝ)/3) ≤ (probeMean D D.plus + 2*h*n*missedPlus D +
    (probeMean D D.minus + 2*h*n*missedMinus D)) / 2
  rw [← square, scale]
  rcases le_total (a^2/2) (probeMean D D.plus) with high | low
  · have mp : 0 ≤ missedPlus D := sum_nonneg fun x _ =>
      mul_nonneg (hd.1 x).1.le (sub_nonneg.mpr (D.positive x).property.2)
    have mm : 0 ≤ missedMinus D := sum_nonneg fun x _ =>
      mul_nonneg (hd.1 x).2.le (D.positive x).property.1
    linarith only [high, pm, mul_nonneg (sq_nonneg a) mp, mul_nonneg (sq_nonneg a) mm,
      sq_nonneg a]
  · have info : information D ≤ 1/8 := by
      rw [hk]
      refine (mul_le_mul (c99b_binary_kl h hl hu).2 low pp (by positivity)).trans_eq ?_
      change 16*(1/(8*a))^2*(a^2/2) = 1/8
      field_simp
      ring
    have close : distance D ≤ 1/2 := (trace_pinsker D hd).trans
      ((Real.sqrt_le_iff).mpr ⟨by norm_num, by linarith⟩)
    have err : 1/2 ≤ missedPlus D + missedMinus D := by linarith only [testing D hd, close]
    linarith only [mul_le_mul_of_nonneg_left err (sq_nonneg a), pp, pm]

/-- Conditional on past epochs a finite random tape gives an arbitrary mixture
of adaptive trees. Past histories may themselves be included in this mixture. -/
structure Mixture (Ω : Type) [Fintype Ω] where
  mass : Ω → ℝ
  law : Simplex mass
  tree : Ω → ProbeTree

variable {Ω : Type} [Fintype Ω]

def expectedCost (n : ℕ) (M : Mixture Ω) (b : Bool) :=
  ∑ x, M.mass x * signCost n (M.tree x) b

theorem c99b_randomized_epoch (n : ℕ) (hn : 0 < n) (M : Mixture Ω) :
    (1/16:ℝ) * (n:ℝ)^((2:ℝ)/3) ≤ (expectedCost n M true + expectedCost n M false) / 2 := by
  have h := sum_le_sum (s := univ) fun x _ =>
    mul_le_mul_of_nonneg_left (c99b_one_epoch n hn (M.tree x)) (M.law.1 x)
  rw [← sum_mul, M.law.2, one_mul] at h
  simpa only [expectedCost, ← mul_div_assoc, mul_add, ← sum_div, sum_add_distrib] using h

variable {J : ℕ}

def flipEpoch (j : Fin J) : Equiv.Perm (Fin J → Bool) :=
  let f := fun (σ : Fin J → Bool) (i : Fin J) => if i = j then !σ i else σ i
  have inv : Function.Involutive f := by
    intro σ
    funext i
    by_cases hi : i = j <;> simp [f, hi]
  ⟨f, f, inv, inv⟩

def Causal (M : Fin J → (Fin J → Bool) → Mixture Ω) :=
  ∀ j σ τ, (∀ i, i < j → σ i = τ i) → M j σ = M j τ

private theorem epoch_average (n : ℕ) (hn : 0 < n)
    (M : Fin J → (Fin J → Bool) → Mixture Ω) (hm : Causal M) (j : Fin J) :
    (∑ _ : Fin J → Bool, (1/16:ℝ) * (n:ℝ)^((2:ℝ)/3)) ≤
      ∑ σ, expectedCost n (M j σ) (σ j) := by
  let f := fun σ => expectedCost n (M j σ) (σ j)
  have step (σ) : (1/16:ℝ) * (n:ℝ)^((2:ℝ)/3) ≤ (f σ + f (flipEpoch j σ)) / 2 := by
    have same : M j (flipEpoch j σ) = M j σ := hm _ _ _ fun i hi => by
      change (if i = j then !σ i else σ i) = σ i
      exact ite_eq_right (ne_of_lt hi)
    have flip : flipEpoch j σ j = !σ j := by
      change (if j = j then !σ j else σ j) = !σ j
      exact ite_eq_left rfl
    unfold f
    rw [same, flip]
    cases σ j
    · rw [add_comm]
      exact c99b_randomized_epoch n hn _
    · exact c99b_randomized_epoch n hn _
  have h := sum_le_sum (s := univ) fun σ _ => step σ
  rw [← sum_div, sum_add_distrib, Equiv.sum_comp (flipEpoch j) f] at h
  exact h.trans_eq (by unfold f; ring)

private theorem epoch_scaling (n J : ℕ) :
    (J:ℝ) * ((1/16:ℝ) * (n:ℝ)^((2:ℝ)/3)) =
      1/16 * ((J*n:ℕ):ℝ)^((2:ℝ)/3) * (J:ℝ)^((1:ℝ)/3) := by
  rw [Nat.cast_mul, Real.mul_rpow (Nat.cast_nonneg _) (Nat.cast_nonneg _),
    ← (third_pow (Nat.cast_nonneg J)).2]
  change _ = 1/16 * (third J ^ 2 * _) * third J
  linear_combination -(1/16 * (n:ℝ)^((2:ℝ)/3)) * (third_pow (Nat.cast_nonneg J)).1

/-- The uniform product prior pairs each sign vector with its j-th flip.
Conditioning on earlier epochs leaves those two strategies identical. The
average lower bound therefore has a deterministic worst-case witness too. -/
theorem c99b_j_epoch_switching_lower_bound (n : ℕ) (hn : 0 < n)
    (M : Fin J → (Fin J → Bool) → Mixture Ω) (hm : Causal M) :
    let T := J * n
    let cost := fun σ => ∑ j, expectedCost n (M j σ) (σ j)
    let lower := (1/16:ℝ) * (T:ℝ)^((2:ℝ)/3) * (J:ℝ)^((1:ℝ)/3)
    (∑ _ : Fin J → Bool, lower) ≤ (∑ σ, cost σ) ∧ ∃ σ, lower ≤ cost σ := by
  dsimp only
  have h := sum_le_sum (s := univ) fun j _ => epoch_average n hn M hm j
  rw [sum_comm, sum_comm (s := (univ : Finset (Fin J)))] at h
  simp only [sum_const, card_univ, Fintype.card_fin, nsmul_eq_mul, epoch_scaling] at h
  have avg : (∑ _ : Fin J → Bool, (1/16:ℝ) * ((J*n:ℕ):ℝ)^((2:ℝ)/3) * (J:ℝ)^((1:ℝ)/3)) ≤
      ∑ σ, ∑ j, expectedCost n (M j σ) (σ j) := by
    simpa only [sum_const, card_univ, nsmul_eq_mul] using h
  refine ⟨avg, ?_⟩
  by_contra! bad
  exact (not_lt_of_ge avg) (sum_lt_sum_of_nonempty univ_nonempty (fun σ _ => bad σ))

end Switching

end AlayaFormal.Stage5FrontierClosures.VariationBudgetedRetention

end
