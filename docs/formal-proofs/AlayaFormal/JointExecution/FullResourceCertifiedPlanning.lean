module

public import Mathlib.Data.Rat.Cast.Order
public import Mathlib.Data.EReal.Operations
public import Mathlib.Data.Finset.Lattice.Fold
public import Mathlib.Data.Fintype.Pi
public import Mathlib.Tactic

@[expose] public section

/-!
# Full-resource certification, chunk reservation, and directed policy morphisms

Volume I §5.4, J6--J8; Volume III §I.8(5).

Resource certificates are rational; optimum values are extended-real infima. An empty feasible class has value ⊤. Policies and the DAG verifier never query these infima.
Unsupported visible outcomes do not constrain a policy. All supported outcomes do.

Two source boundaries are material. Multi-step macro expansion must respect the
*concrete* horizon. Moreover, J8(3), as printed, is false for an arbitrary incumbent
upper bound or a down-rounded lower bound: a gap can be caused entirely by loose
bounds. The corrected localization result below states its tightness premises,
and the finite examples exhibit the missing-premise counterexample explicitly.
-/

namespace AlayaFormal.JointExecution

abbrev Resource (p : ℕ) := Fin p → ℚ

/-- A finite, fully observed snapshot. Costs include every domain-side atomic operation. -/
structure CausalExecModel (p : ℕ) where
  X : Type
  A : Type
  Y : Type
  finiteX : Fintype X
  finiteA : Fintype A
  finiteY : Fintype Y
  eqX : DecidableEq X
  eqA : DecidableEq A
  eqY : DecidableEq Y
  initial : X
  support : X → A → Finset Y
  support_nonempty : ∀ x a, (support x a).Nonempty
  successor : X → A → Y → X
  cost : X → A → Y → Resource p
  cost_nonneg : ∀ x a y i, 0 ≤ cost x a y i
  peak : X → A → Y → ℕ
  terminal : X → Bool
  loss : X → ℚ
  loss_nonneg : ∀ x, 0 ≤ loss x
  horizon : ℕ

attribute [instance] CausalExecModel.finiteX CausalExecModel.finiteA
  CausalExecModel.finiteY CausalExecModel.eqX CausalExecModel.eqA CausalExecModel.eqY

variable {p : ℕ}

/-- A finite causal tree; repeated subtrees may be shared in its input DAG. -/
inductive CausalPolicy (E : CausalExecModel p) where
  | halt : CausalPolicy E
  | act (action : E.A) (next : E.Y → CausalPolicy E) : CausalPolicy E

def finiteMax {α β : Type*} [LinearOrder β] [Zero β]
    (s : Finset α) (f : α → β) : β := s.fold max 0 f

theorem finiteMax_le {α β : Type*} [LinearOrder β] [Zero β]
    (s : Finset α) (f : α → β) (b : β) :
    finiteMax s f ≤ b ↔ 0 ≤ b ∧ ∀ a ∈ s, f a ≤ b := by
  classical
  induction s using Finset.induction_on with
  | empty => simp [finiteMax]
  | @insert a s ha ih =>
    simp only [finiteMax, Finset.fold_insert ha, max_le_iff, Finset.mem_insert,
      forall_eq_or_imp] at *
    tauto

theorem le_finiteMax {α β : Type*} [LinearOrder β] [Zero β]
    (s : Finset α) (f : α → β) {a : α} (ha : a ∈ s) : f a ≤ finiteMax s f :=
  ((finiteMax_le s f _).mp le_rfl).2 a ha

theorem finiteMax_nonneg {α β : Type*} [LinearOrder β] [Zero β]
    (s : Finset α) (f : α → β) : 0 ≤ finiteMax s f :=
  ((finiteMax_le s f _).mp le_rfl).1

theorem finiteMax_const {α β : Type*} [LinearOrder β] [Zero β]
    (s : Finset α) (nonempty : s.Nonempty) (b : β) (nonneg : 0 ≤ b) :
    finiteMax s (fun _ => b) = b := by
  obtain ⟨a, ha⟩ := nonempty
  exact le_antisymm ((finiteMax_le _ _ _).mpr ⟨nonneg, fun _ _ => le_rfl⟩)
    (le_finiteMax s (fun _ => b) ha)

namespace CausalPolicy

variable {E : CausalExecModel p}

/-- Legal leaves and supported causal histories, with a genuine action horizon. -/
def Legal : CausalPolicy E → E.X → ℕ → Prop
  | .halt, x, _ => E.terminal x = true
  | .act _ _, _, 0 => False
  | .act a next, x, h + 1 =>
      E.terminal x = false ∧ ∀ y ∈ E.support x a, Legal (next y) (E.successor x a y) h

/-- Exact worst-case accumulated resource, separately for each coordinate. -/
def resource : CausalPolicy E → E.X → Resource p
  | .halt, _ => 0
  | .act a next, x => fun i => finiteMax (E.support x a)
      (fun y => E.cost x a y i + resource (next y) (E.successor x a y) i)

def memory : CausalPolicy E → E.X → ℕ
  | .halt, _ => 0
  | .act a next, x => finiteMax (E.support x a)
      (fun y => max (E.peak x a y) (memory (next y) (E.successor x a y)))

/-- Exact worst-case terminal loss, rather than the possibly loose certificate. -/
def worstLoss : CausalPolicy E → E.X → ℚ
  | .halt, x => E.loss x
  | .act a next, x => finiteMax (E.support x a)
      (fun y => worstLoss (next y) (E.successor x a y))

theorem resource_nonneg (t : CausalPolicy E) (x : E.X) (i : Fin p) :
    0 ≤ t.resource x i := by
  cases t with
  | halt => exact le_rfl
  | act a next => exact finiteMax_nonneg _ _

theorem worstLoss_nonneg (t : CausalPolicy E) (x : E.X) : 0 ≤ t.worstLoss x := by
  cases t with
  | halt => exact E.loss_nonneg x
  | act a next => exact finiteMax_nonneg _ _

theorem branch_resource (x : E.X) (a : E.A) (next : E.Y → CausalPolicy E)
    (y : E.Y) (hy : y ∈ E.support x a) (i : Fin p) :
    E.cost x a y i + (next y).resource (E.successor x a y) i ≤ (CausalPolicy.act a next).resource x i :=
  le_finiteMax (E.support x a)
    (fun z => E.cost x a z i + (next z).resource (E.successor x a z) i) hy

theorem branch_memory (x : E.X) (a : E.A) (next : E.Y → CausalPolicy E)
    (y : E.Y) (hy : y ∈ E.support x a) :
    max (E.peak x a y) ((next y).memory (E.successor x a y)) ≤ (CausalPolicy.act a next).memory x :=
  le_finiteMax (E.support x a)
    (fun z => max (E.peak x a z) ((next z).memory (E.successor x a z))) hy

theorem branch_loss (x : E.X) (a : E.A) (next : E.Y → CausalPolicy E)
    (y : E.Y) (hy : y ∈ E.support x a) :
    (next y).worstLoss (E.successor x a y) ≤ (CausalPolicy.act a next).worstLoss x :=
  le_finiteMax (E.support x a) (fun z => (next z).worstLoss (E.successor x a z)) hy

end CausalPolicy

/-- Semantic certificate; its four conjuncts are independently computed tree semantics. -/
def Certified (E : CausalExecModel p) (t : CausalPolicy E) (x : E.X)
    (h : ℕ) (r : Resource p) (m : ℕ) (u : ℚ) : Prop :=
  t.Legal x h ∧ (∀ i, t.resource x i ≤ r i) ∧ t.memory x ≤ m ∧ t.worstLoss x ≤ u

theorem certified_halt (E : CausalExecModel p) (x : E.X) (h m : ℕ)
    (r : Resource p) (u : ℚ) (ht : E.terminal x = true)
    (hr : ∀ i, 0 ≤ r i) (hu : E.loss x ≤ u) :
    Certified E .halt x h r m u := ⟨ht, hr, Nat.zero_le _, hu⟩

theorem certified_act (E : CausalExecModel p) (x : E.X) (a : E.A)
    (next : E.Y → CausalPolicy E) (h m : ℕ) (r : Resource p) (u : ℚ)
    (active : E.terminal x = false) (hr : ∀ i, 0 ≤ r i) (hu : 0 ≤ u)
    (children : ∀ y ∈ E.support x a,
      (next y).Legal (E.successor x a y) h ∧
      (∀ i, E.cost x a y i + (next y).resource (E.successor x a y) i ≤ r i) ∧
      E.peak x a y ≤ m ∧ (next y).memory (E.successor x a y) ≤ m ∧
      (next y).worstLoss (E.successor x a y) ≤ u) :
    Certified E (.act a next) x (h + 1) r m u := by
  refine ⟨⟨active, fun y hy => (children y hy).1⟩, ?_, ?_, ?_⟩
  · intro i
    exact (finiteMax_le _ _ _).mpr ⟨hr i, fun y hy => (children y hy).2.1 i⟩
  · exact (finiteMax_le _ _ _).mpr ⟨Nat.zero_le _, fun y hy =>
      max_le (children y hy).2.2.1 (children y hy).2.2.2.1⟩
  · exact (finiteMax_le _ _ _).mpr ⟨hu, fun y hy => (children y hy).2.2.2.2⟩

/-- Explicit finite DAG data. A child pointer is checked only on supported outcomes. -/
structure PolicyNode (E : CausalExecModel p) (n : ℕ) where
  state : E.X
  depth : ℕ
  reserve : Resource p
  upper : ℚ
  action : Option E.A
  child : E.Y → Fin n

structure PolicyDAG (E : CausalExecModel p) where
  size : ℕ
  root : Fin size
  node : Fin size → PolicyNode E size
  memoryBound : ℕ

namespace PolicyDAG

variable {E : CausalExecModel p}

def NodeValid (d : PolicyDAG E) (v : Fin d.size) : Prop :=
  let z := d.node v
  (∀ i, 0 ≤ z.reserve i) ∧ 0 ≤ z.upper ∧ z.depth ≤ E.horizon ∧
  match z.action with
  | none => E.terminal z.state = true ∧ z.reserve = 0 ∧ E.loss z.state ≤ z.upper
  | some a => E.terminal z.state = false ∧ ∀ y ∈ E.support z.state a,
      let w := z.child y
      w.val < v.val ∧ (d.node w).depth + 1 ≤ z.depth ∧
      (d.node w).state = E.successor z.state a y ∧
      E.peak z.state a y ≤ d.memoryBound ∧
      (∀ i, E.cost z.state a y i + (d.node w).reserve i ≤ z.reserve i) ∧
      (d.node w).upper ≤ z.upper

def Valid (d : PolicyDAG E) : Prop :=
  (d.node d.root).state = E.initial ∧ ∀ v, d.NodeValid v

instance nodeValidDecidable (d : PolicyDAG E) (v : Fin d.size) : Decidable (d.NodeValid v) := by
  unfold NodeValid
  dsimp only
  cases (d.node v).action <;> dsimp only <;> infer_instance

instance (d : PolicyDAG E) : Decidable (d.Valid) := by
  unfold Valid
  infer_instance

/-- Finite rational comparisons and finite universal branching, with no optimum oracle. -/
def verifyPolicyDAG (d : PolicyDAG E) : Bool := decide d.Valid

theorem verify_iff (d : PolicyDAG E) : d.verifyPolicyDAG = true ↔ d.Valid := by
  simp [verifyPolicyDAG]

/-- Fuel is the number of available topological indices. Invalid pointers safely halt;
the verifier proves those fallback cases unreachable on supported histories. -/
def decodeFuel (d : PolicyDAG E) : ℕ → Fin d.size → CausalPolicy E
  | 0, _ => .halt
  | fuel + 1, v => match (d.node v).action with
    | none => .halt
    | some a => .act a (fun y => d.decodeFuel fuel ((d.node v).child y))

theorem legal_mono (t : CausalPolicy E) (x : E.X) {h k : ℕ}
    (hl : t.Legal x h) (hk : h ≤ k) : t.Legal x k := by
  induction t generalizing x h k with
  | halt => exact hl
  | act a next ih =>
    cases h with
    | zero => exact False.elim hl
    | succ h =>
      cases k with
      | zero => omega
      | succ k => exact ⟨hl.1, fun y hy => ih y _ (hl.2 y hy) (by omega)⟩

theorem decodeFuel_sound (d : PolicyDAG E) (hd : d.Valid) (fuel : ℕ)
    (v : Fin d.size) (hv : v.val < fuel) :
    Certified E (d.decodeFuel fuel v) (d.node v).state (d.node v).depth
      (d.node v).reserve d.memoryBound (d.node v).upper := by
  induction fuel generalizing v with
  | zero => omega
  | succ fuel ih =>
    obtain ⟨hr, hu, _, hn⟩ := hd.2 v
    cases ha : (d.node v).action with
    | none =>
      rw [ha] at hn
      simpa [decodeFuel, ha] using
        certified_halt E _ _ _ _ _ hn.1 hr hn.2.2
    | some a =>
      rw [ha] at hn
      have hc : ∀ y ∈ E.support (d.node v).state a,
          Certified E (d.decodeFuel fuel ((d.node v).child y))
            (E.successor (d.node v).state a y) ((d.node v).depth - 1)
            (d.node ((d.node v).child y)).reserve d.memoryBound
            (d.node ((d.node v).child y)).upper := by
        intro y hy
        obtain ⟨hv', hdepth, hstate, _, _, _⟩ := hn.2 y hy
        have ch := ih ((d.node v).child y) (by omega)
        rw [hstate] at ch
        exact ⟨legal_mono _ _ ch.1 (by omega), ch.2⟩
      have hp : 0 < (d.node v).depth := by
        obtain ⟨y, hy⟩ := E.support_nonempty (d.node v).state a
        have hh := (hn.2 y hy).2.1
        omega
      have hs := certified_act E (d.node v).state a
        (fun y => d.decodeFuel fuel ((d.node v).child y))
        ((d.node v).depth - 1) d.memoryBound (d.node v).reserve (d.node v).upper hn.1 hr hu
        (by
          intro y hy
          obtain ⟨_, _, _, hpeak, hcost, hloss⟩ := hn.2 y hy
          have ch := hc y hy
          exact ⟨ch.1, fun i => le_trans (add_le_add le_rfl (ch.2.1 i)) (hcost i),
            hpeak, ch.2.2.1, le_trans ch.2.2.2 hloss⟩)
      have heq : (d.node v).depth - 1 + 1 = (d.node v).depth := by omega
      rw [heq] at hs
      simpa [decodeFuel, ha] using hs

def executable (d : PolicyDAG E) : CausalPolicy E := d.decodeFuel d.size d.root

theorem verified_executable (d : PolicyDAG E) (hd : d.verifyPolicyDAG = true) :
    Certified E d.executable E.initial E.horizon
      (d.node d.root).reserve d.memoryBound (d.node d.root).upper := by
  have hv := (d.verify_iff).mp hd
  have hs := d.decodeFuel_sound hv d.size d.root d.root.isLt
  rw [hv.1] at hs
  exact ⟨legal_mono _ _ hs.1 (hv.2 d.root).2.2.1, hs.2⟩

end PolicyDAG

def verifyPolicyDAG {E : CausalExecModel p} (d : PolicyDAG E) : Bool := d.verifyPolicyDAG

/-- An admissible domain policy under free planning/control. -/
structure RelaxedController (E : CausalExecModel p) (B : Resource p) (M : ℕ) where
  policy : CausalPolicy E
  legal : policy.Legal E.initial E.horizon
  budget : ∀ i, policy.resource E.initial i ≤ B i
  memory : policy.memory E.initial ≤ M

/-- Mandatory implementation overhead in resource units and resident/peak memory slots. -/
structure ControlFloor (p : ℕ) where
  minPaid : Resource p
  minPaid_nonneg : ∀ i, 0 ≤ minPaid i
  minControlMem : ℕ
  minPlanningPeak : ℕ

def zeroFloor (p : ℕ) : ControlFloor p := ⟨0, fun _ => le_rfl, 0, 0⟩

/-- The bill must cover all three compulsory components, including during initialization. -/
def ControlFloor.Covered (C : ControlFloor p) (paid : Resource p) (ctrl peak : ℕ) : Prop :=
  (∀ i, C.minPaid i ≤ paid i) ∧ C.minControlMem ≤ ctrl ∧ C.minPlanningPeak ≤ peak

instance (C : ControlFloor p) (paid : Resource p) (ctrl peak : ℕ) :
    Decidable (C.Covered paid ctrl peak) := by unfold ControlFloor.Covered; infer_instance

variable {C : ControlFloor p}

/-- All declared planning, verification, decoding and resident-control overhead is paid.
The pure-planning snapshot equality is explicit; coexistence includes the planning phase.
Accounting correctness is the model's atomic-operation boundary, not an optimality oracle. -/
structure FullResourceController (E : CausalExecModel p) (C : ControlFloor p) (B : Resource p) (M : ℕ) where
  policy : CausalPolicy E
  paid : Resource p
  controlMemory : ℕ
  planningPeak : ℕ
  covers : C.Covered paid controlMemory planningPeak
  afterPlanning : E.X
  preserves_initial : afterPlanning = E.initial
  legal : policy.Legal afterPlanning E.horizon
  budget : ∀ i, paid i + policy.resource afterPlanning i ≤ B i
  memory : policy.memory afterPlanning + controlMemory ≤ M
  planning_coexistence : planningPeak ≤ M

/-- The explicit projection retaining precisely the same causal domain tree. -/
def FullResourceController.strip {E : CausalExecModel p} {C : ControlFloor p} {B : Resource p} {M : ℕ}
    (c : FullResourceController E C B M) : RelaxedController E B M where
  policy := c.policy
  legal := c.preserves_initial ▸ c.legal
  budget i := by
    have hb := c.budget i
    rw [c.preserves_initial] at hb
    linarith [(C.minPaid_nonneg i).trans (c.covers.1 i)]
  memory := by
    have hm := c.memory
    rw [c.preserves_initial] at hm
    omega

theorem FullResourceController.paid_nonneg {E : CausalExecModel p} {B : Resource p} {M : ℕ}
    (c : FullResourceController E C B M) (i : Fin p) : 0 ≤ c.paid i :=
  (C.minPaid_nonneg i).trans (c.covers.1 i)

def relaxedLosses (E : CausalExecModel p) (B : Resource p) (M : ℕ) : Set EReal :=
  Set.range fun c : RelaxedController E B M => ((c.policy.worstLoss E.initial : ℝ) : EReal)

def totalLosses (E : CausalExecModel p) (C : ControlFloor p) (B : Resource p) (M : ℕ) : Set EReal :=
  Set.range fun c : FullResourceController E C B M => ((c.policy.worstLoss E.initial : ℝ) : EReal)

theorem relaxed_bdd (E : CausalExecModel p) (B : Resource p) (M : ℕ) :
    BddBelow (relaxedLosses E B M) := ⟨⊥, fun _ _ => bot_le⟩

theorem total_bdd (E : CausalExecModel p) (C : ControlFloor p) (B : Resource p) (M : ℕ) :
    BddBelow (totalLosses E C B M) := ⟨⊥, fun _ _ => bot_le⟩

/-- Infeasibility has value ⊤. Every feasible policy contributes its finite terminal loss. -/
noncomputable def VRel (E : CausalExecModel p) (B : Resource p) (M : ℕ) : EReal :=
  sInf (relaxedLosses E B M)

noncomputable def VTot (E : CausalExecModel p) (C : ControlFloor p)
    (B : Resource p) (M : ℕ) : EReal :=
  sInf (totalLosses E C B M)

theorem VRel_le_loss {E : CausalExecModel p} {B : Resource p} {M : ℕ}
    (c : RelaxedController E B M) : VRel E B M ≤ (c.policy.worstLoss E.initial : ℝ) :=
  iInf_le _ c

theorem VTot_le_loss {E : CausalExecModel p} {C : ControlFloor p} {B : Resource p} {M : ℕ}
    (c : FullResourceController E C B M) : VTot E C B M ≤ (c.policy.worstLoss E.initial : ℝ) :=
  iInf_le _ c

theorem optimistic_control_free_le_total {E : CausalExecModel p} {C : ControlFloor p}
    {B : Resource p} {M : ℕ} : VRel E B M ≤ VTot E C B M :=
  le_iInf fun c => VRel_le_loss c.strip

theorem zero_lower_bound {E : CausalExecModel p} {B : Resource p} {M : ℕ} :
    0 ≤ VRel E B M :=
  le_iInf fun c => by exact_mod_cast c.policy.worstLoss_nonneg E.initial

/-- Number of cells charged to a single edge. The grid scale is cells per resource unit. -/
def gridCharge (scale : Resource p) (cost : Resource p) (i : Fin p) : ℤ :=
  ⌊cost i * scale i⌋

/-- Finite Bellman replay on an integer balance. Each outcome spends its own rounded
bill, tests the exact physical peak and preserves zero-budget coordinates exactly. -/
def gridBellman (E : CausalExecModel p) (B scale : Resource p) (M : ℕ) :
    ℕ → E.X → (Fin p → ℤ) → WithTop ℚ
  | 0, x, _ => if E.terminal x then ↑(E.loss x) else ⊤
  | h + 1, x, balance =>
    if E.terminal x then ↑(E.loss x) else
      Finset.univ.inf fun a => (E.support x a).sup' (E.support_nonempty x a) fun y =>
        let c := E.cost x a y
        if E.peak x a y ≤ M ∧ ∀ i, (B i = 0 → c i = 0) ∧ gridCharge scale c i ≤ balance i then
          gridBellman E B scale M h (E.successor x a y) (fun i => balance i - gridCharge scale c i)
        else ⊤

/-- Positive budgets require a positive cell count. A zero-budget coordinate admits
only zero-cost edges. Invalid grid parameters yield no finite certificate. -/
def downwardGridLower (E : CausalExecModel p) (B : Resource p) (n : Fin p → ℕ) (M : ℕ) :
    WithTop ℚ :=
  if ∀ i, 0 ≤ B i ∧ (0 < B i → 0 < n i) then
    gridBellman E B (fun i => n i / B i) M E.horizon E.initial (fun i => n i)
  else ⊤

private theorem gridBellman_le_policy {E : CausalExecModel p} {B scale : Resource p}
    {M : ℕ} (scale_nn : ∀ i, 0 ≤ scale i) (t : CausalPolicy E) (x : E.X) (h : ℕ)
    (balance : Fin p → ℤ) (legal : t.Legal x h) (memory : t.memory x ≤ M)
    (zero : ∀ i, B i = 0 → t.resource x i ≤ 0)
    (fits : ∀ i, t.resource x i * scale i ≤ (balance i : ℚ)) :
    gridBellman E B scale M h x balance ≤ (t.worstLoss x : WithTop ℚ) := by
  induction t generalizing x h balance with
  | halt =>
    change E.terminal x = true at legal
    cases h <;> simp [gridBellman, legal, CausalPolicy.worstLoss]
  | act a next ih =>
    cases h with
    | zero => exact False.elim legal
    | succ h =>
      rw [gridBellman, ite_eq_right (by simp [legal.1])]
      apply le_trans (Finset.inf_le (Finset.mem_univ a))
      apply Finset.sup'_le
      intro y hy
      have hr := CausalPolicy.branch_resource x a next y hy
      have hm := (CausalPolicy.branch_memory x a next y hy).trans memory
      have cn := E.cost_nonneg x a y
      have rn := (next y).resource_nonneg (E.successor x a y)
      have branchFits (i : Fin p) :
          (gridCharge scale (E.cost x a y) i : ℚ) +
            (next y).resource (E.successor x a y) i * scale i ≤ balance i := by
        have raw := (mul_le_mul_of_nonneg_right (hr i) (scale_nn i)).trans (fits i)
        rw [add_mul] at raw
        exact (add_le_add (Int.floor_le _) le_rfl).trans raw
      have guard : E.peak x a y ≤ M ∧ ∀ i, (B i = 0 → E.cost x a y i = 0) ∧
          gridCharge scale (E.cost x a y) i ≤ balance i := by
        refine ⟨(le_max_left _ _).trans hm, fun i => ⟨fun hz => ?_, ?_⟩⟩
        · linarith [hr i, zero i hz, cn i, rn i]
        · have := branchFits i
          have := mul_nonneg (rn i) (scale_nn i)
          exact_mod_cast (by linarith : (gridCharge scale (E.cost x a y) i : ℚ) ≤ balance i)
      simp only [ite_eq_left guard]
      apply le_trans (ih y _ h _ (legal.2 y hy) ((le_max_right _ _).trans hm) ?_ ?_)
      · exact_mod_cast CausalPolicy.branch_loss x a next y hy
      · intro i hz
        linarith [hr i, zero i hz, cn i]
      · intro i
        simp only [Int.cast_sub]
        linarith [branchFits i]

theorem downwardGridLower_le_VRel {E : CausalExecModel p} {B : Resource p}
    {n : Fin p → ℕ} {M : ℕ} {L : ℚ} (entry : downwardGridLower E B n M = L) :
    (L : ℝ) ≤ VRel E B M := by
  unfold downwardGridLower at entry
  split at entry
  next valid =>
    apply le_iInf
    intro c
    have table := gridBellman_le_policy (B := B) (scale := fun i => (n i : ℚ) / B i)
      (fun i => div_nonneg (Nat.cast_nonneg _) (valid i).1) c.policy E.initial E.horizon
      (fun i => (n i : ℤ)) c.legal c.memory (fun i hz => hz ▸ c.budget i) (by
        intro i
        rw [Int.cast_natCast]
        by_cases hz : B i = 0
        · simp [hz]
        · have hp := lt_of_le_of_ne (valid i).1 (Ne.symm hz)
          have hb := mul_le_mul_of_nonneg_right (c.budget i)
            (div_nonneg (Nat.cast_nonneg (n i) : (0 : ℚ) ≤ n i) hp.le)
          exact hb.trans_eq (by field_simp))
    rw [entry] at table
    exact_mod_cast (WithTop.coe_le_coe.mp table)
  next => simp at entry

/-- Each node occupies one slot. Reserve the larger of the resident representation
and the declared execution peak when accounting for coexisting policies. -/
def PolicyDAG.footprint {E : CausalExecModel p} (d : PolicyDAG E) : ℕ := max d.size d.memoryBound

/-- The paid pure-planning phase followed by a verified executable DAG. -/
def certifiedAlgorithm {E : CausalExecModel p} {C : ControlFloor p} {B : Resource p} {M : ℕ}
    (d : PolicyDAG E) (hd : verifyPolicyDAG d = true)
    (P : Resource p) (Mctrl planningPeak : ℕ) (hP : C.Covered P Mctrl planningPeak)
    (hB : ∀ i, P i + (d.node d.root).reserve i ≤ B i)
    (_hM : d.memoryBound + Mctrl ≤ M) (hFoot : d.footprint + Mctrl ≤ planningPeak)
    (hPeak : planningPeak ≤ M) :
    FullResourceController E C B M where
  policy := d.executable
  paid := P
  covers := hP
  controlMemory := Mctrl
  planningPeak := planningPeak
  afterPlanning := E.initial
  preserves_initial := rfl
  legal := (d.verified_executable hd).1
  budget i := le_trans (add_le_add le_rfl ((d.verified_executable hd).2.1 i)) (hB i)
  memory := le_trans (Nat.add_le_add_right ((d.verified_executable hd).2.2.1.trans (le_max_right _ _)) _)
    (le_trans hFoot hPeak)
  planning_coexistence := hPeak

/-- J6, (8.8a)--(8.8b), including the true terminal loss and additive certificate. -/
theorem thmJ6_full_resource_certified_gap {E : CausalExecModel p}
    {C : ControlFloor p} {B : Resource p} {M : ℕ} (d : PolicyDAG E) (hd : verifyPolicyDAG d = true)
    (P : Resource p) (Mctrl planningPeak : ℕ) (hP : C.Covered P Mctrl planningPeak)
    (hB : ∀ i, P i + (d.node d.root).reserve i ≤ B i)
    (hM : d.memoryBound + Mctrl ≤ M) (hFoot : d.footprint + Mctrl ≤ planningPeak)
    (hPeak : planningPeak ≤ M)
    (n : Fin p → ℕ) (L : ℚ) (ε : ℝ) (entry : downwardGridLower E B n M = L) :
    (L : ℝ) ≤ VTot E C B M ∧ VTot E C B M ≤ (d.executable.worstLoss E.initial : ℝ) ∧
    (d.executable.worstLoss E.initial : ℝ) ≤ ((d.node d.root).upper : ℝ) ∧
    (((d.node d.root).upper : ℝ) - L ≤ ε →
      (d.executable.worstLoss E.initial : ℝ) ≤ VTot E C B M + ε) := by
  let c := certifiedAlgorithm d hd P Mctrl planningPeak hP hB hM hFoot hPeak
  have hlo : ((L : ℝ) : EReal) ≤ VTot E C B M := le_trans (downwardGridLower_le_VRel entry) optimistic_control_free_le_total
  have hopt : VTot E C B M ≤ (d.executable.worstLoss E.initial : ℝ) :=
    VTot_le_loss c
  have hup : (d.executable.worstLoss E.initial : ℝ) ≤ ((d.node d.root).upper : ℝ) := by
    exact_mod_cast (d.verified_executable hd).2.2.2
  refine ⟨hlo, hopt, hup, fun hgap => ?_⟩
  have hloss : (d.executable.worstLoss E.initial : ℝ) ≤ L + ε := by linarith
  exact (EReal.coe_le_coe_iff.mpr hloss).trans
    (by rw [EReal.coe_add]; exact add_le_add hlo le_rfl)

/-- Reservation is coordinatewise, including a source-independent exceptional exit. -/
def rKeep (r abort : Resource p) : Resource p := fun i => max (r i) (abort i)

structure ChunkState (E : CausalExecModel p) where
  paid : Resource p
  incumbent : PolicyDAG E
  lower : ℝ
  contractValid : Bool

def ChunkState.upper {E : CausalExecModel p} (s : ChunkState E) : ℝ :=
  ((s.incumbent.node s.incumbent.root).upper : ℝ)

/-- Invalidated intervals are explicitly absent, never published as live certificates. -/
def ChunkState.interval {E : CausalExecModel p} (s : ChunkState E) : Option (ℝ × ℝ) :=
  if s.contractValid then some (s.lower, s.upper) else none

def ChunkInvariant (E : CausalExecModel p) (C : ControlFloor p) (B abort : Resource p)
    (M Mctrl : ℕ) (s : ChunkState E) : Prop :=
  (∀ i, C.minPaid i ≤ s.paid i) ∧
  (∀ i, s.paid i + rKeep (s.incumbent.node s.incumbent.root).reserve abort i ≤ B i) ∧
  (s.contractValid = true →
    verifyPolicyDAG s.incumbent = true ∧ s.incumbent.memoryBound + Mctrl ≤ M ∧
    s.lower ≤ VTot E C B M ∧ VTot E C B M ≤ s.upper)

/-- A workspace coexists with the resident incumbent and controller through the tail check. -/
structure ChunkAdmission (E : CausalExecModel p) (B abort : Resource p)
    (M Mctrl : ℕ) (s : ChunkState E) where
  work : Resource p
  tailCheck : Resource p
  cap : Resource p
  work_nonneg : ∀ i, 0 ≤ work i
  tail_nonneg : ∀ i, 0 ≤ tailCheck i
  actual_le_cap : ∀ i, work i + tailCheck i ≤ cap i
  admitted : ∀ i, s.paid i + cap i +
    rKeep (s.incumbent.node s.incumbent.root).reserve abort i ≤ B i
  workspaceFootprint : ℕ
  coexistencePeak : ℕ
  coexistence_usage : s.incumbent.footprint + workspaceFootprint + Mctrl ≤ coexistencePeak
  coexistence_guard : coexistencePeak ≤ M

def ChunkAdmission.nextPaid {E : CausalExecModel p} {B abort : Resource p}
    {M Mctrl : ℕ} {s : ChunkState E} (a : ChunkAdmission E B abort M Mctrl s) : Resource p :=
  fun i => s.paid i + (a.work i + a.tailCheck i)

/-- Replacement and lower-bound publication are atomic. Invalidation keeps only
the financial reservation; it withdraws the semantic interval. -/
inductive ChunkTransition (E : CausalExecModel p) (C : ControlFloor p) (B abort : Resource p) (M Mctrl : ℕ) :
    ChunkState E → ChunkState E → Prop
  | retain (s : ChunkState E) (live : s.contractValid = true)
      (a : ChunkAdmission E B abort M Mctrl s) (newLower : ℝ)
      (lower_valid : newLower ≤ VTot E C B M) :
      ChunkTransition E C B abort M Mctrl s
        ⟨a.nextPaid, s.incumbent, max s.lower newLower, true⟩
  | replace (s : ChunkState E) (live : s.contractValid = true)
      (a : ChunkAdmission E B abort M Mctrl s) (candidate : PolicyDAG E)
      (verified : verifyPolicyDAG candidate = true)
      (reserve : ∀ i, a.nextPaid i + rKeep (candidate.node candidate.root).reserve abort i ≤ B i)
      (memory : candidate.memoryBound + Mctrl ≤ M)
      (switchOverhead switchPeak : ℕ)
      (switch_usage : s.incumbent.footprint + candidate.footprint + Mctrl + switchOverhead ≤ switchPeak)
      (switch_floor : C.minPlanningPeak ≤ switchPeak) (switch_guard : switchPeak ≤ M)
      (improves : ((candidate.node candidate.root).upper : ℝ) ≤ s.upper)
      (newLower : ℝ) (lower_valid : newLower ≤ VTot E C B M) :
      ChunkTransition E C B abort M Mctrl s
        ⟨a.nextPaid, candidate, max s.lower newLower, true⟩
  | invalidate (s : ChunkState E) (live : s.contractValid = true)
      (a : ChunkAdmission E B abort M Mctrl s) :
      ChunkTransition E C B abort M Mctrl s
        ⟨a.nextPaid, s.incumbent, s.lower, false⟩

theorem admission_reserve {E : CausalExecModel p} {B abort : Resource p}
    {M Mctrl : ℕ} {s : ChunkState E} (a : ChunkAdmission E B abort M Mctrl s) (i : Fin p) :
    a.nextPaid i + rKeep (s.incumbent.node s.incumbent.root).reserve abort i ≤ B i := by
  have hc := a.actual_le_cap i
  have hb := a.admitted i
  dsimp [ChunkAdmission.nextPaid]
  linarith

theorem admission_paid_floor {E : CausalExecModel p} {B abort : Resource p}
    {M Mctrl : ℕ} {s : ChunkState E} (a : ChunkAdmission E B abort M Mctrl s)
    {floor : Resource p} (hs : ∀ i, floor i ≤ s.paid i) (i : Fin p) : floor i ≤ a.nextPaid i := by
  dsimp [ChunkAdmission.nextPaid]
  linarith [hs i, a.work_nonneg i, a.tail_nonneg i]

theorem chunk_invariant_preserved {E : CausalExecModel p} {B abort : Resource p}
    {M Mctrl : ℕ} {s t : ChunkState E}
    (ctrl : C.minControlMem ≤ Mctrl) (hs : ChunkInvariant E C B abort M Mctrl s)
    (step : ChunkTransition E C B abort M Mctrl s t) :
    ChunkInvariant E C B abort M Mctrl t := by
  have validMax {l r : ℝ} (hl : l ≤ VTot E C B M) (hr : r ≤ VTot E C B M) :
      (max l r : ℝ) ≤ VTot E C B M := by
    rw [max_def]
    split <;> assumption
  cases step with
  | retain live a newLower lower_valid =>
    obtain ⟨verified, memory, lower, upper⟩ := hs.2.2 live
    exact ⟨admission_paid_floor a hs.1, admission_reserve a,
      fun _ => ⟨verified, memory, validMax lower lower_valid, upper⟩⟩
  | replace live a candidate verified reserve memory switchOverhead switchPeak switch_usage switch_floor switch_guard improves
      newLower lower_valid =>
    have lower := (hs.2.2 live).2.2.1
    have paid := admission_paid_floor a hs.1
    have budget : ∀ i, a.nextPaid i + (candidate.node candidate.root).reserve i ≤ B i := by
      intro i
      exact le_trans (add_le_add le_rfl (le_max_left _ _)) (reserve i)
    let c := certifiedAlgorithm candidate verified a.nextPaid Mctrl switchPeak
      ⟨paid, ctrl, switch_floor⟩ budget memory (by omega) switch_guard
    have opt := VTot_le_loss c
    have loss : (candidate.executable.worstLoss E.initial : ℝ) ≤
        ((candidate.node candidate.root).upper : ℝ) := by
      exact_mod_cast (candidate.verified_executable verified).2.2.2
    exact ⟨paid, reserve,
      fun _ => ⟨verified, memory, validMax lower lower_valid, le_trans opt (EReal.coe_le_coe_iff.mpr loss)⟩⟩
  | invalidate live a =>
    refine ⟨admission_paid_floor a hs.1, admission_reserve a, ?_⟩
    simp

theorem chunk_bounds_monotone {E : CausalExecModel p} {B abort : Resource p}
    {M Mctrl : ℕ} {s t : ChunkState E}
    (step : ChunkTransition E C B abort M Mctrl s t) :
    s.lower ≤ t.lower ∧ t.upper ≤ s.upper := by
  cases step with
  | retain => exact ⟨le_max_left _ _, le_rfl⟩
  | replace live a candidate verified reserve memory switchOverhead switchPeak switch_usage switch_floor switch_guard improves
      newLower lower_valid => exact ⟨le_max_left _ _, improves⟩
  | invalidate => exact ⟨le_rfl, le_rfl⟩

/-- Initialization supplies the checked inputs. The initial interval follows from J6. -/
structure ChunkedPlanner (E : CausalExecModel p) (C : ControlFloor p)
    (B abort : Resource p) (M Mctrl : ℕ) where
  mkFromInit ::
  abort_nonneg : ∀ i, 0 ≤ abort i
  Pinit : Resource p
  incumbent : PolicyDAG E
  lower : ℝ
  planningPeak : ℕ
  covers : C.Covered Pinit Mctrl planningPeak
  initialization_reservation : ∀ i, Pinit i + rKeep (incumbent.node incumbent.root).reserve abort i ≤ B i
  verified : verifyPolicyDAG incumbent = true
  memory : incumbent.memoryBound + Mctrl ≤ M
  initialization_usage : incumbent.footprint + Mctrl ≤ planningPeak
  planning : planningPeak ≤ M
  lower_valid : lower ≤ VTot E C B M

namespace ChunkedPlanner

variable {E : CausalExecModel p} {C : ControlFloor p} {B abort : Resource p} {M Mctrl : ℕ}

def initial (planner : ChunkedPlanner E C B abort M Mctrl) : ChunkState E :=
  ⟨planner.Pinit, planner.incumbent, planner.lower, true⟩

theorem initial_live (planner : ChunkedPlanner E C B abort M Mctrl) :
    planner.initial.contractValid = true := rfl

theorem initial_invariant (planner : ChunkedPlanner E C B abort M Mctrl) :
    ChunkInvariant E C B abort M Mctrl planner.initial := by
  have hb (i : Fin p) : planner.Pinit i + (planner.incumbent.node planner.incumbent.root).reserve i ≤ B i :=
    (add_le_add le_rfl (le_max_left _ _)).trans (planner.initialization_reservation i)
  let c := certifiedAlgorithm planner.incumbent planner.verified planner.Pinit Mctrl planner.planningPeak
    planner.covers hb planner.memory planner.initialization_usage planner.planning
  refine ⟨planner.covers.1, planner.initialization_reservation, fun _ =>
    ⟨planner.verified, planner.memory, planner.lower_valid, (VTot_le_loss c).trans ?_⟩⟩
  apply EReal.coe_le_coe_iff.mpr
  change (planner.incumbent.executable.worstLoss E.initial : ℝ) ≤
    ((planner.incumbent.node planner.incumbent.root).upper : ℝ)
  exact_mod_cast (planner.incumbent.verified_executable planner.verified).2.2.2

end ChunkedPlanner

inductive ChunkRun {E : CausalExecModel p} {B abort : Resource p} {M Mctrl : ℕ}
    (planner : ChunkedPlanner E C B abort M Mctrl) : ℕ → ChunkState E → Prop
  | start : ChunkRun planner 0 planner.initial
  | advance {k : ℕ} {s t : ChunkState E} : ChunkRun planner k s →
      ChunkTransition E C B abort M Mctrl s t → ChunkRun planner (k + 1) t

/-- J7: induction covers every checkpoint, including the checkpoint detecting invalidation.
Only a live snapshot authorizes incumbent execution or a published interval. -/
theorem thmJ7_chunked_anytime_exit_and_monotonicity {E : CausalExecModel p}
    {B abort : Resource p} {M Mctrl k : ℕ}
    (planner : ChunkedPlanner E C B abort M Mctrl) {s : ChunkState E}
    (run : ChunkRun planner k s) :
    (∀ i, s.paid i + abort i ≤ B i) ∧
    (s.contractValid = true →
      (∀ i, s.paid i + s.incumbent.executable.resource E.initial i ≤ B i) ∧
      s.incumbent.executable.memory E.initial + Mctrl ≤ M ∧
      s.lower ≤ VTot E C B M ∧ VTot E C B M ≤ s.upper) ∧
    (∀ t, ChunkTransition E C B abort M Mctrl s t →
      s.lower ≤ t.lower ∧ t.upper ≤ s.upper) := by
  have inv : ChunkInvariant E C B abort M Mctrl s := by
    induction run with
    | start => exact planner.initial_invariant
    | advance _ step ih => exact chunk_invariant_preserved planner.covers.2.1 ih step
  refine ⟨?_, ?_, fun _ step => chunk_bounds_monotone step⟩
  · intro i
    exact le_trans (add_le_add le_rfl (le_max_right _ _)) (inv.2.1 i)
  · intro live
    obtain ⟨verified, mem, lo, hi⟩ := inv.2.2 live
    have cert := s.incumbent.verified_executable verified
    refine ⟨?_, le_trans (Nat.add_le_add_right cert.2.2.1 _) mem, lo, hi⟩
    intro i
    exact le_trans (add_le_add le_rfl (le_trans (cert.2.1 i) (le_max_left _ _))) (inv.2.1 i)

/-- Omitting the independent abort reserve admits a chunk leaving abort unaffordable. -/
theorem abort_reservation_necessity_witness :
    (1 : ℚ) + 7 + 1 ≤ 10 ∧ (1 : ℚ) + 7 + 4 > 10 := by norm_num

/-- A free-looking admission check can itself consume the last reserved execution unit. -/
theorem prepaid_admission_necessity_witness :
    (8 : ℚ) + 2 ≤ 10 ∧ (8 : ℚ) + 1 + 2 > 10 := by norm_num

/-- A causal simulation has the universal quantifier on the *relaxed* outcomes.
Different abstract histories may retain different concrete representatives. -/
structure SimulationRelaxMorphism (E F : CausalExecModel p) where
  stateMap : E.X → F.X
  initial : stateMap E.initial = F.initial
  action : E.X → E.A → F.A
  branch : E.X → E.A → F.Y → E.Y
  support : ∀ x a z, z ∈ F.support (stateMap x) (action x a) →
    branch x a z ∈ E.support x a
  successor : ∀ x a z, z ∈ F.support (stateMap x) (action x a) →
    stateMap (E.successor x a (branch x a z)) =
      F.successor (stateMap x) (action x a) z
  cost : ∀ x a z, z ∈ F.support (stateMap x) (action x a) → ∀ i,
    F.cost (stateMap x) (action x a) z i ≤ E.cost x a (branch x a z) i
  peak : ∀ x a z, z ∈ F.support (stateMap x) (action x a) →
    F.peak (stateMap x) (action x a) z ≤ E.peak x a (branch x a z)
  terminal : ∀ x, E.terminal x = true →
    F.terminal (stateMap x) = true ∧ F.loss (stateMap x) ≤ E.loss x
  /-- A merged terminal may stop a concrete nonterminal only at a sound price. -/
  earlyStop : ∀ x, E.terminal x = false → F.terminal (stateMap x) = true →
    ∀ (t : CausalPolicy E) (h : ℕ), t.Legal x h → F.loss (stateMap x) ≤ t.worstLoss x
  horizon : E.horizon ≤ F.horizon

namespace SimulationRelaxMorphism

variable {E F : CausalExecModel p}

/-- Top-down causal construction: the representative is updated at each observed branch. -/
def simulate (f : SimulationRelaxMorphism E F) : CausalPolicy E → E.X → CausalPolicy F
  | .halt, _ => .halt
  | .act a next, x => if F.terminal (f.stateMap x) then .halt else
      .act (f.action x a) (fun z => f.simulate (next (f.branch x a z)) (E.successor x a (f.branch x a z)))

theorem simulate_sound (f : SimulationRelaxMorphism E F) (t : CausalPolicy E)
    (x : E.X) (h : ℕ) (legal : t.Legal x h) :
    (f.simulate t x).Legal (f.stateMap x) h ∧
    (∀ i, (f.simulate t x).resource (f.stateMap x) i ≤ t.resource x i) ∧
    (f.simulate t x).memory (f.stateMap x) ≤ t.memory x ∧
    (f.simulate t x).worstLoss (f.stateMap x) ≤ t.worstLoss x := by
  induction t generalizing x h with
  | halt =>
    exact ⟨(f.terminal x legal).1, fun _ => le_rfl, le_rfl, (f.terminal x legal).2⟩
  | act a next ih =>
    cases h with
    | zero => exact False.elim legal
    | succ h =>
      by_cases stopped : F.terminal (f.stateMap x) = true
      · simp only [simulate, stopped, ite_true]
        exact ⟨stopped, CausalPolicy.resource_nonneg _ x, Nat.zero_le _,
          f.earlyStop x legal.1 stopped _ _ legal⟩
      have active : F.terminal (f.stateMap x) = false := Bool.eq_false_iff.mpr stopped
      simp only [simulate, ite_eq_right stopped]
      have child : ∀ z ∈ F.support (f.stateMap x) (f.action x a),
          (f.simulate (next (f.branch x a z)) (E.successor x a (f.branch x a z))).Legal
            (F.successor (f.stateMap x) (f.action x a) z) h ∧
          (∀ i, (f.simulate (next (f.branch x a z)) (E.successor x a (f.branch x a z))).resource
            (F.successor (f.stateMap x) (f.action x a) z) i ≤
              (next (f.branch x a z)).resource (E.successor x a (f.branch x a z)) i) ∧
          (f.simulate (next (f.branch x a z)) (E.successor x a (f.branch x a z))).memory
            (F.successor (f.stateMap x) (f.action x a) z) ≤
              (next (f.branch x a z)).memory (E.successor x a (f.branch x a z)) ∧
          (f.simulate (next (f.branch x a z)) (E.successor x a (f.branch x a z))).worstLoss
            (F.successor (f.stateMap x) (f.action x a) z) ≤
              (next (f.branch x a z)).worstLoss (E.successor x a (f.branch x a z)) := by
        intro z hz
        have hi := ih (f.branch x a z) _ h (legal.2 _ (f.support x a z hz))
        rwa [f.successor x a z hz] at hi
      refine ⟨⟨active, fun z hz => (child z hz).1⟩, ?_, ?_, ?_⟩
      · intro i
        apply (finiteMax_le _ _ _).mpr
        refine ⟨CausalPolicy.resource_nonneg (.act a next) x i, ?_⟩
        intro z hz
        exact le_trans (add_le_add (f.cost x a z hz i) ((child z hz).2.1 i))
          (CausalPolicy.branch_resource x a next _ (f.support x a z hz) i)
      · apply (finiteMax_le _ _ _).mpr
        refine ⟨Nat.zero_le _, fun z hz => ?_⟩
        exact le_trans (max_le_max (f.peak x a z hz) (child z hz).2.2.1)
          (CausalPolicy.branch_memory x a next _ (f.support x a z hz))
      · apply (finiteMax_le _ _ _).mpr
        refine ⟨CausalPolicy.worstLoss_nonneg (.act a next) x, fun z hz => ?_⟩
        exact le_trans (child z hz).2.2.2
          (CausalPolicy.branch_loss x a next _ (f.support x a z hz))

def controller (f : SimulationRelaxMorphism E F) {B : Resource p} {M : ℕ}
    (c : RelaxedController E B M) : RelaxedController F B M where
  policy := f.simulate c.policy E.initial
  legal := by
    have h := (f.simulate_sound c.policy E.initial E.horizon c.legal).1
    rw [f.initial] at h
    exact PolicyDAG.legal_mono _ _ h f.horizon
  budget i := by
    have h := (f.simulate_sound c.policy E.initial E.horizon c.legal).2.1 i
    rw [f.initial] at h
    exact le_trans h (c.budget i)
  memory := by
    have h := (f.simulate_sound c.policy E.initial E.horizon c.legal).2.2.1
    rw [f.initial] at h
    exact le_trans h c.memory

theorem value_le (f : SimulationRelaxMorphism E F) {B : Resource p} {M : ℕ} : VRel F B M ≤ VRel E B M := by
  apply le_iInf
  intro c
  have hi := VRel_le_loss (f.controller c)
  have hl := (f.simulate_sound c.policy E.initial E.horizon c.legal).2.2.2
  rw [f.initial] at hl
  exact le_trans hi (by exact_mod_cast hl)

end SimulationRelaxMorphism

/-- J8(2), keeping the intermediate optimistic comparators visible. -/
theorem propJ8_simulation_relaxation_lower {E F : CausalExecModel p}
    (f : SimulationRelaxMorphism E F) {B : Resource p} {M : ℕ}
    (n : Fin p → ℕ) (L : ℚ) (entry : downwardGridLower F B n M = L) :
    (L : ℝ) ≤ VRel F B M ∧ VRel F B M ≤ VRel E B M ∧ VRel E B M ≤ VTot E C B M :=
  ⟨downwardGridLower_le_VRel entry, f.value_le, optimistic_control_free_le_total⟩

/-- A macro is an explicit finite causal fragment, with visible abstract exits. -/
inductive MacroTree (E : CausalExecModel p) (Exit : Type) where
  | exit (outcome : Exit) : MacroTree E Exit
  | act (action : E.A) (next : E.Y → MacroTree E Exit) : MacroTree E Exit

namespace MacroTree

variable {E : CausalExecModel p} {Exit : Type}

/-- Replay all supported concrete outcomes, carrying the real accumulated bill and depth. -/
def Verified (m : ℕ) (exitCheck : Exit → E.X → Resource p → ℕ → Prop) :
    MacroTree E Exit → E.X → Resource p → ℕ → Prop
  | .exit y, x, spent, used => exitCheck y x spent used
  | .act a next, x, spent, used => E.terminal x = false ∧ ∀ y ∈ E.support x a,
      E.peak x a y ≤ m ∧ Verified m exitCheck (next y) (E.successor x a y)
        (fun i => spent i + E.cost x a y i) (used + 1)

def plug (tails : Exit → E.X → CausalPolicy E) : MacroTree E Exit → E.X → CausalPolicy E
  | .exit y, x => tails y x
  | .act a next, x => .act a (fun y => plug tails (next y) (E.successor x a y))

theorem act_from_children (E : CausalExecModel p) (x : E.X) (a : E.A)
    (next : E.Y → CausalPolicy E) (h m : ℕ) (r : Resource p) (u : ℚ)
    (active : E.terminal x = false) (children : ∀ y ∈ E.support x a,
      (next y).Legal (E.successor x a y) h ∧
      (∀ i, E.cost x a y i + (next y).resource (E.successor x a y) i ≤ r i) ∧
      E.peak x a y ≤ m ∧ (next y).memory (E.successor x a y) ≤ m ∧
      (next y).worstLoss (E.successor x a y) ≤ u) :
    Certified E (.act a next) x (h + 1) r m u := by
  obtain ⟨y, hy⟩ := E.support_nonempty x a
  have child := children y hy
  apply certified_act E x a next h m r u active
  · intro i
    linarith [child.2.1 i, E.cost_nonneg x a y i,
      (next y).resource_nonneg (E.successor x a y) i]
  · linarith [child.2.2.2.2, (next y).worstLoss_nonneg (E.successor x a y)]
  · exact children

/-- Structural macro composition, rather than a hypothesis about entire expanded policies. -/
theorem plug_sound (tree : MacroTree E Exit) (x : E.X) (spent : Resource p) (used H m : ℕ)
    (r : Resource p) (u : ℚ) (tails : Exit → E.X → CausalPolicy E)
    (exitCheck : Exit → E.X → Resource p → ℕ → Prop)
    (verified : tree.Verified m exitCheck x spent used)
    (exits : ∀ y x' spent' used', exitCheck y x' spent' used' →
      used' ≤ H ∧ Certified E (tails y x') x' (H - used') (r - spent') m u) :
    used ≤ H ∧ Certified E (tree.plug tails x) x (H - used) (r - spent) m u := by
  induction tree generalizing x spent used with
  | exit y => exact exits y x spent used verified
  | act a next ih =>
    have child : ∀ y ∈ E.support x a, used + 1 ≤ H ∧
        Certified E ((next y).plug tails (E.successor x a y)) (E.successor x a y)
          (H - (used + 1)) (r - (fun i => spent i + E.cost x a y i)) m u := by
      intro y hy
      exact ih y _ _ _ (verified.2 y hy).2
    obtain ⟨y, hy⟩ := E.support_nonempty x a
    have hused := (child y hy).1
    refine ⟨by omega, ?_⟩
    have hs := act_from_children E x a
      (fun y => (next y).plug tails (E.successor x a y)) (H - (used + 1)) m
      (r - spent) u verified.1 (by
        intro z hz
        have hc := (child z hz).2
        refine ⟨hc.1, ?_, (verified.2 z hz).1, hc.2.2.1, hc.2.2.2⟩
        intro i
        have hb := hc.2.1 i
        change _ ≤ r i - (spent i + E.cost x a z i) at hb
        change _ ≤ r i - spent i
        linarith)
    have heq : H - (used + 1) + 1 = H - used := by omega
    rw [heq] at hs
    exact hs

end MacroTree

/-- A representative relation supports both concrete representatives and state subsets.
Each abstract action expands to a checked finite fragment. `span` is an explicit
concrete-step bound, so macro expansion cannot silently exceed the original horizon. -/
structure MacroCompressionMorphism (A E : CausalExecModel p) where
  represents : A.X → E.X → Prop
  initial : represents A.initial E.initial
  span : ℕ
  peakBound : ℕ
  fragment : A.X → E.X → A.A → MacroTree E A.Y
  fragment_verified : ∀ xa x a, represents xa x → A.terminal xa = false →
    (fragment xa x a).Verified peakBound
      (fun y x' spent used => y ∈ A.support xa a ∧
        represents (A.successor xa a y) x' ∧ used ≤ span ∧
        ∀ i, spent i ≤ A.cost xa a y i) x 0 0
  terminal : ∀ xa x, represents xa x → A.terminal xa = true →
    E.terminal x = true ∧ E.loss x ≤ A.loss xa
  horizon : span * A.horizon ≤ E.horizon

namespace MacroCompressionMorphism

variable {A E : CausalExecModel p}

def expand (f : MacroCompressionMorphism A E) : CausalPolicy A → A.X → E.X → CausalPolicy E
  | .halt, _, _ => .halt
  | .act a next, xa, x => (f.fragment xa x a).plug
      (fun y x' => f.expand (next y) (A.successor xa a y) x') x

theorem expand_sound (f : MacroCompressionMorphism A E) (t : CausalPolicy A)
    (xa : A.X) (x : E.X) (h : ℕ) (r : Resource p) (u : ℚ)
    (rep : f.represents xa x) (legal : t.Legal xa h)
    (budget : ∀ i, t.resource xa i ≤ r i) (loss : t.worstLoss xa ≤ u) :
    Certified E (f.expand t xa x) x (f.span * h) r f.peakBound u := by
  induction t generalizing xa x h r u with
  | halt =>
    exact certified_halt E x _ _ r u (f.terminal xa x rep legal).1 budget
      (le_trans (f.terminal xa x rep legal).2 loss)
  | act a next ih =>
    cases h with
    | zero => exact False.elim legal
    | succ h =>
      have hs := MacroTree.plug_sound (f.fragment xa x a) x 0 0 (f.span * (h + 1))
        f.peakBound r u
        (fun y x' => f.expand (next y) (A.successor xa a y) x')
        (fun y x' spent used => y ∈ A.support xa a ∧
          f.represents (A.successor xa a y) x' ∧ used ≤ f.span ∧
          ∀ i, spent i ≤ A.cost xa a y i)
        (f.fragment_verified xa x a rep legal.1) (by
          intro y x' spent used he
          obtain ⟨hy, hrep, hused, hspent⟩ := he
          have hchild := ih y (A.successor xa a y) x' h
            ((next y).resource (A.successor xa a y)) u hrep (legal.2 y hy)
            (fun _ => le_rfl)
            (le_trans (CausalPolicy.branch_loss xa a next y hy) loss)
          have hdepth : used + f.span * h ≤ f.span * (h + 1) := by
            rw [Nat.mul_succ]
            omega
          refine ⟨by omega, PolicyDAG.legal_mono _ _ hchild.1 (by omega), ?_,
            hchild.2.2.1, hchild.2.2.2⟩
          intro i
          have hres : A.cost xa a y i + (next y).resource (A.successor xa a y) i ≤ r i :=
            le_trans (CausalPolicy.branch_resource xa a next y hy i) (budget i)
          have hc := hchild.2.1 i
          change _ ≤ r i - spent i
          linarith [hspent i])
      simpa [expand] using hs.2

/-- J8(1): compression and construction costs are paid before the macro policy runs. -/
theorem upper_bound (f : MacroCompressionMorphism A E) {B : Resource p} {M : ℕ}
    (d : PolicyDAG A) (verified : verifyPolicyDAG d = true)
    (P : Resource p) (Mctrl planningPeak : ℕ) (paid : C.Covered P Mctrl planningPeak)
    (budget : ∀ i, P i + (d.node d.root).reserve i ≤ B i)
    (memory : f.peakBound + Mctrl ≤ M) (planning : planningPeak ≤ M) :
    ∃ c : FullResourceController E C B M,
      (∀ i, c.policy.resource E.initial i ≤ (d.node d.root).reserve i) ∧
      c.policy.memory E.initial + Mctrl ≤ M ∧
      (c.policy.worstLoss E.initial : ℝ) ≤ ((d.node d.root).upper : ℝ) ∧
      VTot E C B M ≤ ((d.node d.root).upper : ℝ) := by
  have hc := d.verified_executable verified
  have hs := f.expand_sound d.executable A.initial E.initial A.horizon
    (d.node d.root).reserve (d.node d.root).upper f.initial hc.1 hc.2.1 hc.2.2.2
  let c : FullResourceController E C B M := {
    policy := f.expand d.executable A.initial E.initial
    paid := P
    covers := paid
    controlMemory := Mctrl
    planningPeak := planningPeak
    afterPlanning := E.initial
    preserves_initial := rfl
    legal := PolicyDAG.legal_mono _ _ hs.1 f.horizon
    budget := fun i => le_trans (add_le_add le_rfl (hs.2.1 i)) (budget i)
    memory := le_trans (Nat.add_le_add_right hs.2.2.1 _) memory
    planning_coexistence := planning }
  have hl : (c.policy.worstLoss E.initial : ℝ) ≤ ((d.node d.root).upper : ℝ) := by
    exact_mod_cast hs.2.2.2
  refine ⟨c, hs.2.1, c.memory, hl, ?_⟩
  exact le_trans (VTot_le_loss c) (EReal.coe_le_coe_iff.mpr hl)

end MacroCompressionMorphism

/-- The two directions have different domains and different inequality orientations. -/
theorem propJ8_bidirectional_compression_morphisms
    {A E F : CausalExecModel p} (compression : MacroCompressionMorphism A E)
    (relaxation : SimulationRelaxMorphism E F) {B : Resource p} {M : ℕ}
    (d : PolicyDAG A) (verified : verifyPolicyDAG d = true)
    (P : Resource p) (Mctrl planningPeak : ℕ) (paid : C.Covered P Mctrl planningPeak)
    (budget : ∀ i, P i + (d.node d.root).reserve i ≤ B i)
    (memory : compression.peakBound + Mctrl ≤ M) (planning : planningPeak ≤ M)
    (L : ℝ) (lower : L ≤ VRel F B M) :
    L ≤ VRel F B M ∧ VRel F B M ≤ VRel E B M ∧
    VRel E B M ≤ VTot E C B M ∧ VTot E C B M ≤ ((d.node d.root).upper : ℝ) := by
  obtain ⟨c, _, _, _, hu⟩ := compression.upper_bound d verified P Mctrl planningPeak
    paid budget memory planning
  exact ⟨lower, relaxation.value_le, optimistic_control_free_le_total, hu⟩

/-! ## Checked local lifting and the exact-bound localization boundary -/

structure LiftClosure (F A : CausalExecModel p) (C : ControlFloor p) where
  scopeClosed : F.X → A.X → Bool
  coreferenceClosed : F.X → A.X → Bool

/-- A concrete replay attempt annotates every abstract causal history, including
an explicit visible-branch map. It does not assume that any annotation is valid. -/
inductive LiftAttempt (F A : CausalExecModel p) : CausalPolicy F → Type
  | halt : LiftAttempt F A .halt
  | act {a : F.A} {next : F.Y → CausalPolicy F}
      (action : A.A) (branch : A.Y → F.Y)
      (children : ∀ z, LiftAttempt F A (next (branch z))) :
      LiftAttempt F A (.act a next)

namespace LiftAttempt

variable {F A : CausalExecModel p}

def policy {t : CausalPolicy F} : LiftAttempt F A t → CausalPolicy A
  | .halt => .halt
  | .act a _ children => .act a (fun z => (children z).policy)

def LocalChecks (closure : LiftClosure F A C) {t : CausalPolicy F}
    (attempt : LiftAttempt F A t) (xf : F.X) (xa : A.X) : Prop :=
  closure.scopeClosed xf xa = true ∧ closure.coreferenceClosed xf xa = true ∧
  match attempt with
  | .halt => A.terminal xa = true ∧ A.loss xa ≤ F.loss xf
  | .act _ _ _ => A.terminal xa = false

def EdgeChecks (xf : F.X) (xa : A.X) (a : F.A) (b : A.A)
    (branch : A.Y → F.Y) (z : A.Y) : Prop :=
  branch z ∈ F.support xf a ∧ A.peak xa b z ≤ F.peak xf a (branch z) ∧
  ∀ i, A.cost xa b z i ≤ F.cost xf a (branch z) i

def Checks (closure : LiftClosure F A C) : {t : CausalPolicy F} →
    LiftAttempt F A t → F.X → A.X → Prop
  | _, .halt, xf, xa => LocalChecks closure .halt xf xa
  | .act a _, attempt@(.act b branch children), xf, xa =>
      attempt.LocalChecks closure xf xa ∧ ∀ z ∈ A.support xa b,
        EdgeChecks xf xa a b branch z ∧
        (children z).Checks closure (F.successor xf a (branch z)) (A.successor xa b z)

/-- The path contains actual supported target outcomes. A failed node check exposes
scope/coreference closure or terminal loss; an edge exposes coverage, peak or cost. -/
def ReachableFailure (F A : CausalExecModel p) (closure : LiftClosure F A C) :
    {t : CausalPolicy F} → LiftAttempt F A t → F.X → A.X → List A.Y → Prop
  | _, attempt, xf, xa, [] => ¬ attempt.LocalChecks closure xf xa
  | _, .halt, _, _, _ :: _ => False
  | .act a _, .act b branch children, xf, xa, z :: path => z ∈ A.support xa b ∧
      ((path = [] ∧ ¬ EdgeChecks xf xa a b branch z) ∨
        ReachableFailure F A closure (children z)
          (F.successor xf a (branch z)) (A.successor xa b z) path)

theorem failure_witness (closure : LiftClosure F A C) {t : CausalPolicy F}
    (attempt : LiftAttempt F A t) (xf : F.X) (xa : A.X)
    (failed : ¬ attempt.Checks closure xf xa) :
    ∃ path, ReachableFailure F A closure attempt xf xa path := by
  classical
  induction attempt generalizing xf xa with
  | halt => exact ⟨[], failed⟩
  | @act a next b branch children ih =>
    by_cases hn : (LiftAttempt.act (a := a) b branch children).LocalChecks closure xf xa
    · have hf : ¬ ∀ z ∈ A.support xa b, EdgeChecks xf xa a b branch z ∧
          (children z).Checks closure (F.successor xf a (branch z)) (A.successor xa b z) :=
        fun h => failed ⟨hn, h⟩
      obtain ⟨z, hz'⟩ := not_forall.mp hf
      obtain ⟨hz, hbad⟩ := not_imp.mp hz'
      by_cases he : EdgeChecks xf xa a b branch z
      · obtain ⟨path, hp⟩ := ih z _ _ (fun hc => hbad ⟨he, hc⟩)
        exact ⟨z :: path, hz, Or.inr hp⟩
      · exact ⟨[z], hz, Or.inl ⟨rfl, he⟩⟩
    · exact ⟨[], hn⟩

theorem checked_sound (closure : LiftClosure F A C) {t : CausalPolicy F}
    (attempt : LiftAttempt F A t) (xf : F.X) (xa : A.X) (h : ℕ)
    (legal : t.Legal xf h) (checked : attempt.Checks closure xf xa) :
    attempt.policy.Legal xa h ∧
    (∀ i, attempt.policy.resource xa i ≤ t.resource xf i) ∧
    attempt.policy.memory xa ≤ t.memory xf ∧ attempt.policy.worstLoss xa ≤ t.worstLoss xf := by
  induction attempt generalizing xf xa h with
  | halt => exact ⟨checked.2.2.1, fun _ => le_rfl, le_rfl, checked.2.2.2⟩
  | @act a next b branch children ih =>
    cases h with
    | zero => exact False.elim legal
    | succ h =>
      have hc := fun z hz => ih z (F.successor xf a (branch z)) (A.successor xa b z) h
        (legal.2 (branch z) (checked.2 z hz).1.1) (checked.2 z hz).2
      refine ⟨⟨checked.1.2.2, fun z hz => (hc z hz).1⟩, ?_, ?_, ?_⟩
      · intro i
        exact (finiteMax_le _ _ _).mpr
          ⟨CausalPolicy.resource_nonneg (.act a next) xf i, fun z hz =>
            le_trans (add_le_add ((checked.2 z hz).1.2.2 i) ((hc z hz).2.1 i))
              (CausalPolicy.branch_resource xf a next _ (checked.2 z hz).1.1 i)⟩
      · exact (finiteMax_le _ _ _).mpr ⟨Nat.zero_le _, fun z hz =>
          le_trans (max_le_max (checked.2 z hz).1.2.1 (hc z hz).2.2.1)
            (CausalPolicy.branch_memory xf a next _ (checked.2 z hz).1.1)⟩
      · exact (finiteMax_le _ _ _).mpr
          ⟨CausalPolicy.worstLoss_nonneg (.act a next) xf, fun z hz =>
            le_trans (hc z hz).2.2.2
              (CausalPolicy.branch_loss xf a next _ (checked.2 z hz).1.1)⟩

/-- A checked lift must also have enough slack for the compulsory control bill. -/
def LiftFits (C : ControlFloor p) {t : CausalPolicy F} (attempt : LiftAttempt F A t) (B : Resource p) (M : ℕ) : Prop :=
  (∀ i, C.minPaid i + attempt.policy.resource A.initial i ≤ B i) ∧
  attempt.policy.memory A.initial + C.minControlMem ≤ M ∧ C.minPlanningPeak ≤ M

def controller (closure : LiftClosure F A C) {B : Resource p} {M : ℕ}
    (c : RelaxedController F B M) (attempt : LiftAttempt F A c.policy)
    (checked : attempt.Checks closure F.initial A.initial) (horizon : F.horizon ≤ A.horizon)
    (fits : LiftFits C attempt B M) : FullResourceController A C B M where
  policy := attempt.policy
  paid := C.minPaid
  controlMemory := C.minControlMem
  planningPeak := C.minPlanningPeak
  covers := ⟨fun _ => le_rfl, le_rfl, le_rfl⟩
  afterPlanning := A.initial
  preserves_initial := rfl
  legal := PolicyDAG.legal_mono _ _ (attempt.checked_sound closure _ _ _ c.legal checked).1 horizon
  budget := fits.1
  memory := fits.2.1
  planning_coexistence := fits.2.2

theorem fits_zero_of_checked (closure : LiftClosure F A (zeroFloor p)) {B : Resource p} {M : ℕ}
    (c : RelaxedController F B M) (attempt : LiftAttempt F A c.policy)
    (checked : attempt.Checks closure F.initial A.initial) : LiftFits (zeroFloor p) attempt B M := by
  have hs := attempt.checked_sound closure _ _ _ c.legal checked
  exact ⟨fun i => by simpa [zeroFloor] using (hs.2.1 i).trans (c.budget i),
    (hs.2.2.1).trans c.memory, Nat.zero_le _⟩

/-- Upper bounds are tightened only after the complete local replay passes. -/
noncomputable def tightenedUpper (closure : LiftClosure F A C) {t : CausalPolicy F}
    (attempt : LiftAttempt F A t) (B : Resource p) (M : ℕ) (U : ℝ) : ℝ := by
  classical
  exact if attempt.Checks closure F.initial A.initial ∧ LiftFits C attempt B M then
    min U (attempt.policy.worstLoss A.initial : ℝ) else U

/-- Corrected J8(3a): the lower bound is exact and the successful optimal lift is
incorporated into the incumbent. No claim is made about an untouched loose incumbent. -/
theorem faithful_lift_closes_gap (closure : LiftClosure F A C) {B : Resource p} {M : ℕ}
    (c : RelaxedController F B M) (attempt : LiftAttempt F A c.policy)
    (checked : attempt.Checks closure F.initial A.initial) (horizon : F.horizon ≤ A.horizon)
    (fits : LiftFits C attempt B M) (L U : ℝ) (optimal : (c.policy.worstLoss F.initial : ℝ) = L)
    (lower : L ≤ VTot A C B M) (upper : L ≤ U) :
    attempt.tightenedUpper closure B M U = L := by
  have sound := attempt.checked_sound closure _ _ _ c.legal checked
  have hl : (attempt.policy.worstLoss A.initial : ℝ) ≤ L := by
    rw [← optimal]
    exact_mod_cast sound.2.2.2
  have hv := VTot_le_loss (controller closure c attempt checked horizon fits)
  have heq : (attempt.policy.worstLoss A.initial : ℝ) = L :=
    le_antisymm hl (EReal.coe_le_coe_iff.mp (lower.trans hv))
  simp [tightenedUpper, checked, fits, heq, min_eq_right upper]

/-- Corrected J8(3b): after exact-bound tightening, any positive residual gap exposes
an actual reachable failed local replay check. `ε` may already include grid/planning slack.
The result is per attempted lift; claiming that *all possible* lifts fail requires
the tightening premise for all those attempts. -/
theorem propJ8_3_divergence_localization (closure : LiftClosure F A C)
    {B : Resource p} {M : ℕ} (c : RelaxedController F B M)
    (attempt : LiftAttempt F A c.policy) (horizon : F.horizon ≤ A.horizon)
    (fits : attempt.Checks closure F.initial A.initial → LiftFits C attempt B M)
    (L U ε : ℝ) (optimal : (c.policy.worstLoss F.initial : ℝ) = L)
    (lower : L ≤ VTot A C B M) (upper : L ≤ U) (epsilon : 0 ≤ ε)
    (gap : ε < attempt.tightenedUpper closure B M U - L) :
    ∃ path, ReachableFailure F A closure attempt F.initial A.initial path := by
  apply attempt.failure_witness closure
  intro checked
  have heq := attempt.faithful_lift_closes_gap closure c checked horizon (fits checked) L U optimal lower upper
  rw [heq] at gap
  linarith

end LiftAttempt

export LiftAttempt (faithful_lift_closes_gap propJ8_3_divergence_localization)

/-! ## Finite, branching positive instances and action-pruning separation -/

namespace FiniteWitness

/-- Two visible outcomes, two decisions, and three distinct terminal states.
The expensive action has losses 1/2; the cheap action has worst loss 5. -/
abbrev model : CausalExecModel 1 where
  X := Fin 4
  A := Bool
  Y := Bool
  finiteX := inferInstance
  finiteA := inferInstance
  finiteY := inferInstance
  eqX := inferInstance
  eqA := inferInstance
  eqY := inferInstance
  initial := 0
  support _ _ := Finset.univ
  support_nonempty _ _ := ⟨false, Finset.mem_univ _⟩
  successor _ a y := if a then (if y then 1 else 2) else 3
  cost _ a _ _ := if a then 2 else 1
  cost_nonneg _ a _ _ := by cases a <;> norm_num
  peak _ _ _ := 2
  terminal x := decide (x ≠ 0)
  loss x := if x = 1 then 1 else if x = 2 then 2 else 5
  loss_nonneg x := by split_ifs <;> norm_num
  horizon := 1

def budget : Resource 1 := fun _ => 10
def abortCost : Resource 1 := fun _ => 3

abbrev dag (good : Bool) : PolicyDAG model where
  size := 4
  root := 3
  memoryBound := 2
  node v := {
    state := if v.val = 3 then 0 else if v.val = 0 then 1 else if v.val = 1 then 2 else 3
    depth := if v.val = 3 then 1 else 0
    reserve := fun _ => if v.val = 3 then (if good then 2 else 1) else 0
    upper := if v.val = 3 then (if good then 2 else 5)
      else if v.val = 0 then 1 else if v.val = 1 then 2 else 5
    action := if v.val = 3 then some good else none
    child := fun y => if good then (if y then 0 else 1) else 2 }

theorem dag_verified (good : Bool) : verifyPolicyDAG (dag good) = true := by
  cases good <;> decide +kernel

def algorithm (good : Bool) : FullResourceController model (zeroFloor 1) budget 5 :=
  certifiedAlgorithm (dag good) (dag_verified good) (fun _ => 1) 1 5
    (by decide) (by intro i; cases good <;> norm_num [dag, budget])
    (by norm_num [dag]) (by cases good <;> decide) (by decide)

theorem zero_horizon_loss (t : CausalPolicy model) (x : model.X)
    (legal : t.Legal x 0) : t.worstLoss x = model.loss x := by
  cases t with
  | halt => rfl
  | act => exact False.elim legal

theorem every_legal_loss_ge_two (t : CausalPolicy model)
    (legal : t.Legal model.initial model.horizon) : 2 ≤ t.worstLoss model.initial := by
  cases t with
  | halt => simp [CausalPolicy.Legal] at legal
  | act a next =>
    have hy : false ∈ model.support model.initial a := Finset.mem_univ _
    have hl := zero_horizon_loss (next false) _ (legal.2 false hy)
    have hm := le_finiteMax (model.support model.initial a)
      (fun y => (next y).worstLoss (model.successor model.initial a y)) hy
    rw [hl] at hm
    change 2 ≤ finiteMax _ _
    cases a <;> norm_num [model] at hm ⊢ <;> linarith

theorem grid_entry : downwardGridLower model budget (fun _ => 2) 5 = (2 : ℚ) := by decide +kernel

theorem value_exact : VRel model budget 5 = (2 : ℝ) ∧ VTot model (zeroFloor 1) budget 5 = (2 : ℝ) := by
  have low : (2 : ℝ) ≤ VRel model budget 5 := by
    apply le_iInf
    intro c
    exact_mod_cast every_legal_loss_ge_two c.policy c.legal
  have upper : VTot model (zeroFloor 1) budget 5 ≤ (2 : ℝ) := (VTot_le_loss (algorithm true)).trans
    (by exact_mod_cast (show (dag true).executable.worstLoss model.initial ≤ (2 : ℚ) from
          ((dag true).verified_executable (dag_verified true)).2.2.2))
  have mid : VRel model budget 5 ≤ VTot model (zeroFloor 1) budget 5 := optimistic_control_free_le_total
  exact ⟨le_antisymm (mid.trans upper) low, le_antisymm upper (low.trans mid)⟩

/-- A genuine J6 instance pays one planning unit, reserves two domain units and one
resident-control unit, and certifies the exact original-comparator value 2. -/
theorem full_resource_gap_instance :
    (2 : ℝ) ≤ VTot model (zeroFloor 1) budget 5 ∧
    VTot model (zeroFloor 1) budget 5 ≤ ((dag true).executable.worstLoss model.initial : ℝ) ∧
    ((dag true).executable.worstLoss model.initial : ℝ) ≤ 2 := by
  have h := thmJ6_full_resource_certified_gap (C := zeroFloor 1) (dag true) (dag_verified true)
    (fun _ => 1) 1 5 (by decide)
    (by intro i; norm_num [dag, budget]) (by norm_num [dag]) (by decide) (by decide)
    (fun _ => 2) 2 0 grid_entry
  simpa [dag] using ⟨h.1, h.2.1, h.2.2.1⟩

abbrev initialState : ChunkState model := ⟨fun _ => 1, dag false, 0, true⟩

theorem chunk_lower : (2 : ℝ) ≤ VTot model (zeroFloor 1) budget 9 := by
  have entry : downwardGridLower model budget (fun _ => 2) 9 = (2 : ℚ) := by decide +kernel
  have h := downwardGridLower_le_VRel entry
  exact (by exact_mod_cast h : ((2 : ℝ) : EReal) ≤ VRel model budget 9).trans optimistic_control_free_le_total

def planner : ChunkedPlanner model (zeroFloor 1) budget abortCost 9 1 :=
  .mkFromInit (by intro i; norm_num [abortCost]) (fun _ => 1) (dag false) 0 5
    (by decide) (by intro i; norm_num [rKeep, dag, abortCost, budget])
    (dag_verified false) (by decide) (by decide) (by decide)
    ((by norm_num : ((0 : ℝ) : EReal) ≤ (2 : ℝ)).trans chunk_lower)

def firstAdmission : ChunkAdmission model budget abortCost 9 1 initialState where
  work := fun _ => 1
  tailCheck := fun _ => 1
  cap := fun _ => 2
  work_nonneg _ := by norm_num
  tail_nonneg _ := by norm_num
  actual_le_cap _ := by norm_num
  admitted _ := by norm_num [initialState, rKeep, dag, abortCost, budget]
  workspaceFootprint := 2
  coexistencePeak := 7
  coexistence_usage := by decide
  coexistence_guard := by norm_num

abbrev improvedState : ChunkState model := ⟨firstAdmission.nextPaid, dag true, max 0 1, true⟩

theorem first_step : ChunkTransition model (zeroFloor 1) budget abortCost 9 1 initialState improvedState :=
  .replace initialState rfl firstAdmission (dag true) (dag_verified true)
    (by intro i; norm_num [firstAdmission, ChunkAdmission.nextPaid, initialState,
      rKeep, dag, abortCost, budget]) (by norm_num [dag]) 0 9 (by decide) (by decide) (by decide)
    (by norm_num [initialState, ChunkState.upper, dag]) 1 ((EReal.coe_le_coe_iff.mpr (by norm_num : (1 : ℝ) ≤ 2)).trans chunk_lower)

def secondAdmission : ChunkAdmission model budget abortCost 9 1 improvedState where
  work := fun _ => 1
  tailCheck := fun _ => 1
  cap := fun _ => 2
  work_nonneg _ := by norm_num
  tail_nonneg _ := by norm_num
  actual_le_cap _ := by norm_num
  admitted _ := by norm_num [improvedState, firstAdmission, ChunkAdmission.nextPaid,
    initialState, rKeep, dag, abortCost, budget]
  workspaceFootprint := 1
  coexistencePeak := 6
  coexistence_usage := by decide
  coexistence_guard := by norm_num

abbrev finalState : ChunkState model :=
  ⟨secondAdmission.nextPaid, dag true, max improvedState.lower 2, true⟩

theorem second_step : ChunkTransition model (zeroFloor 1) budget abortCost 9 1 improvedState finalState :=
  .retain improvedState rfl secondAdmission 2 (by exact_mod_cast chunk_lower)

theorem multi_chunk_run : ChunkRun planner 2 finalState :=
  .advance (.advance .start first_step) second_step

/-- Strict improvement in both bounds, a second prepaid chunk, and preserved abort reserve. -/
theorem strict_gap_narrowing_witness :
    improvedState.upper < initialState.upper ∧ initialState.lower < improvedState.lower ∧
    finalState.lower = finalState.upper ∧
    (∀ i, finalState.paid i + rKeep (finalState.incumbent.node finalState.incumbent.root).reserve
      abortCost i ≤ budget i) ∧ (∀ i, finalState.paid i + abortCost i ≤ budget i) := by
  refine ⟨by norm_num [improvedState, initialState, ChunkState.upper, dag],
    by norm_num [improvedState, initialState],
    by norm_num [finalState, improvedState, ChunkState.upper, dag], ?_, ?_⟩
  · intro i
    norm_num [finalState, secondAdmission, improvedState, firstAdmission,
      ChunkAdmission.nextPaid, initialState, rKeep, dag, abortCost, budget]
  · exact (thmJ7_chunked_anytime_exit_and_monotonicity planner multi_chunk_run).1

def invalidationAdmission : ChunkAdmission model budget abortCost 9 1 finalState where
  work := 0
  tailCheck := fun _ => 1
  cap := fun _ => 1
  work_nonneg _ := le_rfl
  tail_nonneg _ := by norm_num
  actual_le_cap _ := by norm_num
  admitted _ := by norm_num [finalState, secondAdmission, improvedState, firstAdmission,
    ChunkAdmission.nextPaid, initialState, rKeep, dag, abortCost, budget]
  workspaceFootprint := 1
  coexistencePeak := 6
  coexistence_usage := by decide
  coexistence_guard := by norm_num

def invalidatedState : ChunkState model :=
  ⟨invalidationAdmission.nextPaid, finalState.incumbent, finalState.lower, false⟩

theorem invalidation_withdraws_interval_and_preserves_abort :
    invalidatedState.interval = none ∧
    ∀ i, invalidatedState.paid i + abortCost i ≤ budget i := by
  refine ⟨rfl, ?_⟩
  exact (thmJ7_chunked_anytime_exit_and_monotonicity planner
    (.advance multi_chunk_run (.invalidate finalState rfl invalidationAdmission))).1

/-- Removing the good action is executable compression, but raises the relaxed optimum. -/
abbrev pruned : CausalExecModel 1 := {
  model with
  A := Unit
  finiteA := inferInstance
  eqA := inferInstance
  support := fun _ _ => Finset.univ
  support_nonempty := fun _ _ => ⟨false, Finset.mem_univ _⟩
  successor := fun _ _ _ => 3
  cost := fun _ _ _ _ => 1
  cost_nonneg := by intros; norm_num
  peak := fun _ _ _ => 2 }

def pruneCompression : MacroCompressionMorphism pruned model where
  represents xa x := xa = x
  initial := rfl
  span := 1
  peakBound := 2
  fragment _ _ _ := .act false (fun y => .exit y)
  fragment_verified xa x a rep active := by
    subst x
    refine ⟨active, ?_⟩
    intro y hy
    refine ⟨le_rfl, ?_⟩
    change y ∈ Finset.univ ∧ _ = _ ∧ 1 ≤ 1 ∧ _
    exact ⟨Finset.mem_univ _, rfl, le_rfl, fun _ => by norm_num [model, pruned]⟩
  terminal xa x rep term := by
    subst x
    exact ⟨term, le_rfl⟩
  horizon := le_rfl

abbrev prunedDAG : PolicyDAG pruned where
  size := 4
  root := 3
  memoryBound := 2
  node v := {
    state := ((dag false).node v).state
    depth := ((dag false).node v).depth
    reserve := ((dag false).node v).reserve
    upper := ((dag false).node v).upper
    action := ((dag false).node v).action.map (fun _ => ())
    child := ((dag false).node v).child }

theorem pruned_dag_verified : verifyPolicyDAG prunedDAG = true := by decide +kernel

theorem pruning_preserves_executable_upper : VTot model (zeroFloor 1) budget 5 ≤ (5 : ℝ) := by
  obtain ⟨c, _, _, _, h⟩ := pruneCompression.upper_bound (C := zeroFloor 1) (B := budget) (M := 5) prunedDAG pruned_dag_verified
    (fun _ => 1) 1 3 (by decide)
    (by intro i; norm_num [prunedDAG, dag, budget])
    (by norm_num [pruneCompression]) (by norm_num)
  simpa [prunedDAG, dag] using h

def identityRelaxation : SimulationRelaxMorphism model model where
  stateMap := id
  initial := rfl
  action _ a := a
  branch _ _ y := y
  support _ _ _ h := h
  successor _ _ _ _ := rfl
  cost _ _ _ _ _ := le_rfl
  peak _ _ _ _ := le_rfl
  terminal _ h := ⟨h, le_rfl⟩
  earlyStop x h ht := by change model.terminal x = true at ht; rw [h] at ht; contradiction
  horizon := le_rfl

def prunedController : RelaxedController pruned budget 5 where
  policy := .act () (fun _ => .halt)
  legal := by refine ⟨rfl, ?_⟩; intro y hy; rfl
  budget i := by
    change finiteMax (Finset.univ : Finset Bool) (fun _ => (1 : ℚ) + 0) ≤ 10
    exact (finiteMax_le _ _ _).mpr ⟨by norm_num, by intros; norm_num⟩
  memory := by
    change finiteMax (Finset.univ : Finset Bool) (fun _ => max 2 0) ≤ 5
    exact (finiteMax_le _ _ _).mpr ⟨by omega, by intros; omega⟩

theorem pruned_value_exact : VRel pruned budget 5 = (5 : ℝ) := by
  have low : (5 : ℝ) ≤ VRel pruned budget 5 := by
    apply le_iInf
    intro c
    have hl : (5 : ℚ) ≤ c.policy.worstLoss pruned.initial := by
      cases ht : c.policy with
      | halt =>
        have hc := c.legal
        rw [ht] at hc
        simp [CausalPolicy.Legal] at hc
      | act a next =>
        have hy : false ∈ pruned.support pruned.initial a := Finset.mem_univ _
        have hc := c.legal
        rw [ht] at hc
        have leaf := hc.2 false hy
        have heq : (next false).worstLoss 3 = 5 := by
          cases hn : next false with
          | halt => norm_num [CausalPolicy.worstLoss, pruned, model]
          | act b more => rw [hn] at leaf; exact False.elim leaf
        have hb := le_finiteMax (pruned.support pruned.initial a)
          (fun y => (next y).worstLoss (pruned.successor pruned.initial a y)) hy
        change (next false).worstLoss 3 ≤ _ at hb
        rw [heq] at hb
        exact hb
    exact_mod_cast hl
  have upper : VRel pruned budget 5 ≤ (5 : ℝ) := by
    have hi := VRel_le_loss prunedController
    have heq : prunedController.policy.worstLoss pruned.initial = 5 := by
      change finiteMax (Finset.univ : Finset Bool) (fun _ => (5 : ℚ)) = 5
      exact finiteMax_const _ ⟨false, Finset.mem_univ _⟩ _ (by norm_num)
    simpa [heq] using hi
  exact le_antisymm upper low

theorem pruning_is_not_a_lower_bound : VRel model budget 5 < VRel pruned budget 5 := by
  rw [value_exact.1, pruned_value_exact]
  norm_num

def identityCompression : MacroCompressionMorphism model model where
  represents xa x := xa = x
  initial := rfl
  span := 1
  peakBound := 2
  fragment _ _ a := .act a (fun y => .exit y)
  fragment_verified xa x a rep active := by
    subst x
    refine ⟨active, ?_⟩
    intro y hy
    exact ⟨le_rfl, hy, rfl, le_rfl, fun i => by simp⟩
  terminal xa x rep term := by subst x; exact ⟨term, le_rfl⟩
  horizon := le_rfl

/-- A single pair instantiates the upper and lower morphisms on a branching model. -/
theorem paired_compression_relaxation_instance :
    (2 : ℝ) ≤ VRel model budget 5 ∧ VRel model budget 5 ≤ VRel model budget 5 ∧
    VRel model budget 5 ≤ VTot model (zeroFloor 1) budget 5 ∧ VTot model (zeroFloor 1) budget 5 ≤ (2 : ℝ) := by
  simpa [dag] using propJ8_bidirectional_compression_morphisms (C := zeroFloor 1) identityCompression
    identityRelaxation (dag true) (dag_verified true) (fun _ => 1) 1 3
    (by decide) (by intro i; norm_num [dag, budget])
    (by norm_num [identityCompression]) (by norm_num) 2 (le_of_eq value_exact.1.symm)

def closure : LiftClosure model model (zeroFloor 1) where
  scopeClosed _ _ := true
  coreferenceClosed _ _ := true

def identityAttempt : (t : CausalPolicy model) → LiftAttempt model model t
  | .halt => .halt
  | .act a next => .act a id (fun y => identityAttempt (next y))

theorem identity_attempt_policy (t : CausalPolicy model) : (identityAttempt t).policy = t := by
  induction t with
  | halt => rfl
  | act a next ih =>
    change CausalPolicy.act a (fun y => (identityAttempt (next y)).policy) = _
    congr 1
    funext y
    exact ih y

theorem identity_attempt_checked (t : CausalPolicy model) (x : model.X) (h : ℕ)
    (legal : t.Legal x h) : (identityAttempt t).Checks closure x x := by
  induction t generalizing x h with
  | halt => exact ⟨rfl, rfl, legal, le_rfl⟩
  | act a next ih =>
    cases h with
    | zero => exact False.elim legal
    | succ h =>
      refine ⟨⟨rfl, rfl, legal.1⟩, fun y hy => ?_⟩
      exact ⟨⟨hy, le_rfl, fun _ => le_rfl⟩, ih y _ h (legal.2 y hy)⟩

theorem good_algorithm_loss : ((algorithm true).policy.worstLoss model.initial : ℝ) = 2 := by
  have lo : (2 : ℚ) ≤ (algorithm true).policy.worstLoss model.initial :=
    every_legal_loss_ge_two _ (algorithm true).strip.legal
  have hi : (algorithm true).policy.worstLoss model.initial ≤ 2 := by
    simpa [algorithm, certifiedAlgorithm, dag] using
      ((dag true).verified_executable (dag_verified true)).2.2.2
  exact_mod_cast le_antisymm hi lo

/-- J8(3a) closes the loose incumbent 5 to 2 by actually incorporating the faithful lift. -/
theorem faithful_lift_instance :
    (identityAttempt (algorithm true).policy).tightenedUpper closure budget 5 5 = 2 := by
  apply LiftAttempt.faithful_lift_closes_gap closure (algorithm true).strip
    (identityAttempt (algorithm true).policy)
    (identity_attempt_checked _ _ _ (algorithm true).strip.legal) (by omega)
    (LiftAttempt.fits_zero_of_checked _ _ _ (identity_attempt_checked _ _ _ (algorithm true).strip.legal))
    2 5 good_algorithm_loss
  · exact le_of_eq value_exact.2.symm
  · norm_num

/-- Replaying the optimal good policy in the action-pruned model fails at a reachable
terminal loss check. The abstract observation and target observation are explicit. -/
def prunedClosure : LiftClosure model pruned (zeroFloor 1) where
  scopeClosed _ _ := true
  coreferenceClosed _ _ := true

def goodPolicy : CausalPolicy model := .act true (fun _ => .halt)

def failedAttempt : LiftAttempt model pruned goodPolicy :=
  .act () id (fun _ => .halt)

def goodRelaxed : RelaxedController model budget 5 where
  policy := goodPolicy
  legal := by refine ⟨rfl, ?_⟩; intro y hy; cases y <;> rfl
  budget i := by
    exact (finiteMax_le _ _ _).mpr
      ⟨by norm_num [budget], by intro y hy; norm_num [CausalPolicy.resource, model, budget]⟩
  memory := by
    exact (finiteMax_le _ _ _).mpr
      ⟨by omega, by intro y hy; norm_num [CausalPolicy.memory, model]⟩

theorem good_policy_loss : (goodPolicy.worstLoss model.initial : ℝ) = 2 := by
  have lo := every_legal_loss_ge_two goodPolicy goodRelaxed.legal
  have hi : goodPolicy.worstLoss model.initial ≤ 2 :=
    (finiteMax_le _ _ _).mpr ⟨by norm_num,
      by intro y hy; cases y <;> norm_num [CausalPolicy.worstLoss, model]⟩
  exact_mod_cast le_antisymm hi lo

/-- Below two units only the cheap action can run. Its supported loss is five. -/
private theorem costly_action_excluded (t : CausalPolicy model)
    (legal : t.Legal model.initial model.horizon) (cap : t.resource model.initial 0 < 2) :
    5 ≤ t.worstLoss model.initial := by
  cases t with
  | halt => simp [CausalPolicy.Legal] at legal
  | act a next =>
    have hy : false ∈ model.support model.initial a := Finset.mem_univ _
    have leaf := zero_horizon_loss _ _ (legal.2 false hy)
    cases a with
    | false =>
      exact (by rw [leaf]; decide : (5 : ℚ) ≤ (next false).worstLoss _).trans
        (CausalPolicy.branch_loss _ _ next false hy)
    | true =>
      have step := (CausalPolicy.branch_resource _ _ next false hy 0).trans_lt cap
      change 2 + _ < 2 at step
      linarith [(next false).resource_nonneg (model.successor model.initial true false) 0]

abbrev unitControl : ControlFloor 1 := ⟨fun _ => 1, by decide, 1, 1⟩

/-- With budget two both comparators are feasible. Paying one compulsory unit rules
out the loss-two action and leaves the loss-five action executable. -/
theorem strict_comparator_separation_witness :
    VRel model (fun _ => 2) 5 = (2 : ℝ) ∧ VTot model unitControl (fun _ => 2) 5 = (5 : ℝ) ∧
    VRel model (fun _ => 2) 5 < VTot model unitControl (fun _ => 2) 5 := by
  let cheap := certifiedAlgorithm (C := unitControl) (B := fun _ => 2) (M := 5)
    (dag false) (dag_verified false) (fun _ => 1) 1 5 (by decide)
    (by decide +kernel) (by decide) (by decide) (by decide)
  let good := certifiedAlgorithm (C := zeroFloor 1) (B := fun _ => 2) (M := 5)
    (dag true) (dag_verified true) 0 0 4 (by decide) (by decide +kernel) (by decide) (by decide) (by decide)
  have rel : VRel model (fun _ => 2) 5 = (2 : ℝ) := by
    apply le_antisymm
    · exact (VRel_le_loss good.strip).trans
        (by exact_mod_cast (show (dag true).executable.worstLoss model.initial ≤ (2 : ℚ) from
          ((dag true).verified_executable (dag_verified true)).2.2.2))
    · apply le_iInf
      intro c
      exact_mod_cast every_legal_loss_ge_two c.policy c.legal
  have tot : VTot model unitControl (fun _ => 2) 5 = (5 : ℝ) := by
    apply le_antisymm
    · exact (VTot_le_loss cheap).trans
        (by exact_mod_cast (show (dag false).executable.worstLoss model.initial ≤ (5 : ℚ) from
          ((dag false).verified_executable (dag_verified false)).2.2.2))
    · apply le_iInf
      intro c
      have hb := c.budget 0
      rw [c.preserves_initial] at hb
      have paid : 1 ≤ c.paid 0 := c.covers.1 0
      exact_mod_cast costly_action_excluded c.policy c.strip.legal (by linarith)
  exact ⟨rel, tot, by rw [rel, tot]; norm_num⟩

abbrev fractionalBudget : Resource 1 := fun _ => 3 / 2

def fractionalIncumbent : FullResourceController model (zeroFloor 1) fractionalBudget 5 :=
  certifiedAlgorithm (dag false) (dag_verified false) 0 0 4 (by decide) (by decide +kernel) (by decide) (by decide) (by decide)

theorem fractional_value : VRel model fractionalBudget 5 = (5 : ℝ) := by
  apply le_antisymm
  · exact (VRel_le_loss fractionalIncumbent.strip).trans
      (by exact_mod_cast (show (dag false).executable.worstLoss model.initial ≤ (5 : ℚ) from
          ((dag false).verified_executable (dag_verified false)).2.2.2))
  · apply le_iInf
    intro c
    exact_mod_cast costly_action_excluded c.policy c.legal
      ((c.budget 0).trans_lt (by decide +kernel : fractionalBudget 0 < 2))

/-- One loose incumbent and one strict grid underestimate, both with successful
local lifting. In the second case the loss-two action costs two; one rounded cell
admits it at budget 3/2, while the exact optimum is five. -/
theorem loose_bounds_do_not_force_failed_lifting :
    (identityAttempt (algorithm true).policy).Checks closure model.initial model.initial ∧
    VRel model budget 5 < (((dag false).node (dag false).root).upper : ℝ) ∧
    (identityAttempt fractionalIncumbent.policy).Checks closure model.initial model.initial ∧
    downwardGridLower model fractionalBudget (fun _ => 1) 5 = (2 : ℚ) ∧
    VRel model fractionalBudget 5 = (5 : ℝ) ∧ ((2 : ℝ) : EReal) < VRel model fractionalBudget 5 := by
  refine ⟨identity_attempt_checked _ _ _ (algorithm true).strip.legal, ?_,
    identity_attempt_checked _ _ _ fractionalIncumbent.strip.legal, by decide +kernel,
    fractional_value, ?_⟩
  · rw [value_exact.1]
    norm_num [dag]
  · rw [fractional_value]
    norm_num

theorem localization_instance : ∃ path,
    LiftAttempt.ReachableFailure model pruned prunedClosure failedAttempt
      model.initial pruned.initial path := by
  have failed : ¬ failedAttempt.Checks prunedClosure model.initial pruned.initial := by
    intro checked
    have hl := (checked.2 false (Finset.mem_univ _)).2.2.2.2
    norm_num [model, pruned] at hl
  have lower : (2 : ℝ) ≤ VTot pruned (zeroFloor 1) budget 5 := by
    have h : VRel pruned budget 5 ≤ VTot pruned (zeroFloor 1) budget 5 := optimistic_control_free_le_total
    rw [pruned_value_exact] at h
    exact (by norm_num : ((2 : ℝ) : EReal) ≤ (5 : ℝ)).trans h
  apply LiftAttempt.propJ8_3_divergence_localization prunedClosure goodRelaxed failedAttempt
    (by decide) (LiftAttempt.fits_zero_of_checked prunedClosure goodRelaxed failedAttempt) 2 5 0 good_policy_loss lower (by norm_num) (by norm_num)
  change 0 < failedAttempt.tightenedUpper prunedClosure budget 5 5 - 2
  norm_num [LiftAttempt.tightenedUpper, failed]

theorem failed_lift_has_reachable_loss_witness :
    LiftAttempt.ReachableFailure model pruned prunedClosure failedAttempt
      model.initial pruned.initial [false] := by
  refine ⟨Finset.mem_univ _, Or.inr ?_⟩
  change ¬ LiftAttempt.LocalChecks prunedClosure LiftAttempt.halt _ _
  norm_num [LiftAttempt.LocalChecks, prunedClosure]

/-- A two-step macro includes both real domain bills, with two separate visible observations. -/
abbrev twoStepAbstract : CausalExecModel 1 := {
  model with
  cost := fun _ a _ _ => if a then 3 else 2
  cost_nonneg := by intro x a y i; cases a <;> norm_num }

abbrev twoStepConcrete : CausalExecModel 1 := { model with
  X := Option model.X
  eqX := inferInstance
  finiteX := inferInstance
  initial := some 0
  support := fun _ _ => Finset.univ
  support_nonempty := fun _ _ => ⟨false, Finset.mem_univ _⟩
  successor := fun x a y => match x with
    | some _ => none
    | none => some (model.successor 0 a y)
  cost := fun _ a y => model.cost 0 a y
  cost_nonneg := fun _ => model.cost_nonneg 0
  peak := fun _ a y => model.peak 0 a y
  terminal := fun x => x.elim false model.terminal
  loss := fun x => x.elim 0 model.loss
  loss_nonneg := by
    intro x
    cases x with
    | none => exact le_rfl
    | some x => exact model.loss_nonneg x
  horizon := 2 }

def twoStepCompression : MacroCompressionMorphism twoStepAbstract twoStepConcrete where
  represents xa x := some xa = x
  initial := rfl
  span := 2
  peakBound := 2
  fragment _ _ a := .act false (fun _ => .act a (fun y => .exit y))
  fragment_verified xa x a rep active := by
    subst x
    refine ⟨active, ?_⟩
    intro y hy
    refine ⟨le_rfl, rfl, ?_⟩
    intro z hz
    refine ⟨le_rfl, Finset.mem_univ _, rfl, le_rfl, ?_⟩
    intro i
    cases a <;> norm_num [twoStepAbstract, twoStepConcrete, model]
  terminal xa x rep term := by subst x; exact ⟨term, le_rfl⟩
  horizon := le_rfl

theorem finite_multistep_macro_instance :
    Certified twoStepConcrete
      (twoStepCompression.expand (.act true (fun _ => .halt)) 0 (some 0)) (some 0) 2
      (fun _ => 3) 2 2 := by
  apply twoStepCompression.expand_sound (.act true (fun _ => .halt)) 0 (some 0) 1
    (fun _ => 3) 2 rfl
  · refine ⟨rfl, ?_⟩
    intro y hy
    cases y <;> rfl
  · intro i
    exact (finiteMax_le _ _ _).mpr ⟨by norm_num, by intro y hy; norm_num [CausalPolicy.resource]⟩
  · exact (finiteMax_le _ _ _).mpr
      ⟨by norm_num, by intro y hy; cases y <;> norm_num [CausalPolicy.worstLoss, twoStepAbstract, model]⟩

/-- A strict state quotient: the bad terminal is merged into the loss-2 terminal.
The relaxed action and outcome alphabets remain fully causal. -/
abbrev quotient : CausalExecModel 1 where
  X := Fin 3
  A := Bool
  Y := Bool
  finiteX := inferInstance
  finiteA := inferInstance
  finiteY := inferInstance
  eqX := inferInstance
  eqA := inferInstance
  eqY := inferInstance
  initial := 0
  support _ _ := Finset.univ
  support_nonempty _ _ := ⟨false, Finset.mem_univ _⟩
  successor _ a y := if a then (if y then 1 else 2) else 2
  cost _ a _ _ := if a then 2 else 1
  cost_nonneg _ a _ _ := by cases a <;> norm_num
  peak _ _ _ := 2
  terminal x := decide (x ≠ 0)
  loss x := if x = 1 then 1 else 2
  loss_nonneg x := by split_ifs <;> norm_num
  horizon := 1

def quotientRelaxation : SimulationRelaxMorphism model quotient where
  stateMap x := if x.val = 0 then 0 else if x.val = 1 then 1 else 2
  initial := rfl
  action _ a := a
  branch _ _ y := y
  support _ _ _ _ := Finset.mem_univ _
  successor x a y hy := by cases a <;> cases y <;> rfl
  cost _ _ _ _ _ := le_rfl
  peak _ _ _ _ := le_rfl
  terminal x term := by fin_cases x <;> norm_num at *
  earlyStop x h ht := by fin_cases x <;> norm_num at *
  horizon := le_rfl

/-- A strict executable action restriction, retaining the good action only. -/
abbrev selected : CausalExecModel 1 := {
  model with
  A := Unit
  finiteA := inferInstance
  eqA := inferInstance
  support := fun _ _ => Finset.univ
  support_nonempty := fun _ _ => ⟨false, Finset.mem_univ _⟩
  successor := fun _ _ y => if y then 1 else 2
  cost := fun _ _ _ _ => 2
  cost_nonneg := by intros; norm_num
  peak := fun _ _ _ => 2 }

def selectedCompression : MacroCompressionMorphism selected model where
  represents xa x := xa = x
  initial := rfl
  span := 1
  peakBound := 2
  fragment _ _ _ := .act true (fun y => .exit y)
  fragment_verified xa x a rep active := by
    subst x
    refine ⟨active, ?_⟩
    intro y hy
    exact ⟨le_rfl, Finset.mem_univ _, rfl, le_rfl, fun _ => by norm_num⟩
  terminal xa x rep term := by subst x; exact ⟨term, le_rfl⟩
  horizon := le_rfl

abbrev selectedDAG : PolicyDAG selected where
  size := 4
  root := 3
  memoryBound := 2
  node v := {
    state := ((dag true).node v).state
    depth := ((dag true).node v).depth
    reserve := ((dag true).node v).reserve
    upper := ((dag true).node v).upper
    action := ((dag true).node v).action.map (fun _ => ())
    child := ((dag true).node v).child }

theorem selected_verified : verifyPolicyDAG selectedDAG = true := by decide +kernel

theorem quotient_value_exact : VRel quotient budget 5 = (2 : ℝ) := by
  have lower : (2 : ℝ) ≤ VRel quotient budget 5 := by
    apply le_iInf
    intro d
    have hl : (2 : ℚ) ≤ d.policy.worstLoss quotient.initial := by
      cases ht : d.policy with
      | halt =>
        have h := d.legal
        rw [ht] at h
        simp [CausalPolicy.Legal] at h
      | act a next =>
        have h := d.legal
        rw [ht] at h
        have hy : false ∈ quotient.support quotient.initial a := Finset.mem_univ _
        have leaf := h.2 false hy
        have hh : (next false).worstLoss (quotient.successor quotient.initial a false) = 2 := by
          cases hn : next false with
          | halt => cases a <;> rfl
          | act b more => rw [hn] at leaf; exact False.elim leaf
        have hb := CausalPolicy.branch_loss quotient.initial a next false hy
        rw [hh] at hb
        exact hb
    exact_mod_cast hl
  have upper := quotientRelaxation.value_le (B := budget) (M := 5)
  rw [value_exact.1] at upper
  exact le_antisymm upper lower

/-- J8(2) reads the finite table on the quotient itself. -/
theorem quotient_grid_lower_instance :
    ((2 : ℝ) : EReal) ≤ VRel quotient budget 5 ∧ VRel quotient budget 5 ≤ VRel model budget 5 ∧
    VRel model budget 5 ≤ VTot model (zeroFloor 1) budget 5 :=
  propJ8_simulation_relaxation_lower quotientRelaxation (fun _ => 2) 2 (by decide +kernel)

/-- A genuinely smaller relaxed state space and a genuinely restricted executable
action space certify the same original full-resource value. -/
theorem nontrivial_paired_morphisms :
    (2 : ℝ) ≤ VRel quotient budget 5 ∧ VRel quotient budget 5 ≤ VRel model budget 5 ∧
    VRel model budget 5 ≤ VTot model (zeroFloor 1) budget 5 ∧ VTot model (zeroFloor 1) budget 5 ≤ (2 : ℝ) := by
  simpa [selectedDAG, dag] using propJ8_bidirectional_compression_morphisms (C := zeroFloor 1)
    selectedCompression quotientRelaxation (B := budget) (M := 5)
    selectedDAG selected_verified (fun _ => 1) 1 3 (by decide)
    (by intro i; norm_num [selectedDAG, dag, budget])
    (by norm_num [selectedCompression]) (by norm_num) 2 (le_of_eq quotient_value_exact.symm)

def quotientGood : RelaxedController quotient budget 5 where
  policy := .act true (fun _ => .halt)
  legal := by refine ⟨rfl, ?_⟩; intro y hy; cases y <;> rfl
  budget i := (finiteMax_le _ _ _).mpr
    ⟨by norm_num [budget], by intro y hy; norm_num [CausalPolicy.resource, budget]⟩
  memory := (finiteMax_le _ _ _).mpr
    ⟨by omega, by intro y hy; norm_num [CausalPolicy.memory]⟩

def pairClosure : LiftClosure quotient selected (zeroFloor 1) where
  scopeClosed _ _ := true
  coreferenceClosed _ _ := true

def pairLift : LiftAttempt quotient selected quotientGood.policy := .act () id (fun _ => .halt)

theorem nontrivial_pair_faithful_lift : pairLift.tightenedUpper pairClosure budget 5 2 = 2 := by
  have checked : pairLift.Checks pairClosure quotient.initial selected.initial := by
    refine ⟨⟨rfl, rfl, rfl⟩, fun y hy => ?_⟩
    refine ⟨⟨Finset.mem_univ _, le_rfl, fun _ => le_rfl⟩, ?_⟩
    cases y <;> exact ⟨rfl, rfl, rfl, le_rfl⟩
  have loss : (quotientGood.policy.worstLoss quotient.initial : ℝ) = 2 := by
    have lower := VRel_le_loss quotientGood
    rw [quotient_value_exact] at lower
    apply le_antisymm
    · exact_mod_cast (show quotientGood.policy.worstLoss quotient.initial ≤ (2 : ℚ) from
        (finiteMax_le _ _ _).mpr
          ⟨by norm_num, by intro y hy; cases y <;> norm_num [CausalPolicy.worstLoss]⟩)
    · exact_mod_cast lower
  have lower : ((2 : ℝ) : EReal) ≤ VTot selected (zeroFloor 1) budget 5 := by
    have Table : downwardGridLower selected budget (fun _ => 2) 5 = (2 : ℚ) := by decide +kernel
    exact (downwardGridLower_le_VRel Table).trans optimistic_control_free_le_total
  exact LiftAttempt.faithful_lift_closes_gap pairClosure quotientGood pairLift checked
    (by decide) (LiftAttempt.fits_zero_of_checked _ _ _ checked) 2 2 loss lower le_rfl

end FiniteWitness

end AlayaFormal.JointExecution
