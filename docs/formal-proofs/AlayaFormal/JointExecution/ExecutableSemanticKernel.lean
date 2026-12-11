module

public import Mathlib.Data.Fintype.Pi
public import Mathlib.Data.Fin.VecNotation
public import Mathlib.Tactic

@[expose] public section

/-!
# Executable finite semantic kernel (Volume I §1.1, Volume III §I.8(1))

Records, conditions, and reality assertions occupy different constructors of a finite language.
The verifier checks actual half-open byte slices, typed substitutions, decreasing parent indices,
target metadata, disclosure, and a common model. Its soundness proof is strong induction on the
checked topological indices, rather than a premise asserting that the graph is sound.

Only nodes reachable from the root are proof dependencies; redundant array entries are not support.
Approval authorizes a condition as a leaf; it does not assert its truth in every reality state.
Soundness quantifies over the declared interpretations satisfying records and disclosed conditions;
it makes no coverage claim about an actual world, an author, a parser, or a language model.

This single cohesive module also contains executable finite regression witnesses for the theorem's
semantic boundaries. Keeping definitions, proof, and witnesses together is required by the scoped
formalization; their shared finite semantics is intentional.
-/

namespace AlayaFormal.JointExecution

/-- Finite vocabularies; byte strings are values in the finite record inventory, not propositions. -/
structure KernelSignature where
  sources : Nat
  versions : Nat
  entities : Nat
  scopes : Nat
  records : Nat
  conditions : Nat
  claims : Nat

abbrev Bytes := List (Fin 256)

structure ByteInterval where
  lo : Nat
  hi : Nat
  deriving DecidableEq

structure ByteRecord (σ : KernelSignature) where
  source : Fin σ.sources
  version : Fin σ.versions
  interval : ByteInterval
  expected : Bytes
  deriving DecidableEq

abbrev SourceBytes (σ : KernelSignature) := Fin σ.sources → Fin σ.versions → Bytes

/-- Bounds are checked before reading exactly `[lo, hi)`; malformed/out-of-bounds reads fail. -/
def readInterval (bytes : Bytes) (interval : ByteInterval) : Option Bytes :=
  if interval.lo ≤ interval.hi ∧ interval.hi ≤ bytes.length then
    some ((bytes.drop interval.lo).take (interval.hi - interval.lo))
  else none

/-- Equation (1.3a), with no conversion from this record predicate to a reality assertion. -/
def Record {σ : KernelSignature} (bytes : SourceBytes σ) (r : ByteRecord σ) : Prop :=
  readInterval (bytes r.source r.version) r.interval = some r.expected

instance {σ : KernelSignature} (bytes : SourceBytes σ) (r : ByteRecord σ) :
    Decidable (Record bytes r) := inferInstanceAs (Decidable (_ = some r.expected))

structure SourceSnapshot (σ : KernelSignature) where
  currentVersion : Fin σ.versions
  bytes : SourceBytes σ
  active : Fin σ.sources → Fin σ.versions → Bool

/-- Reopening checks both the pinned current version and the actual bytes, independently of models. -/
def SourceSnapshot.reopens {σ : KernelSignature} (s : SourceSnapshot σ) (r : ByteRecord σ) :
    Prop := r.version = s.currentVersion ∧ s.active r.source r.version = true ∧ Record s.bytes r

instance {σ : KernelSignature} (s : SourceSnapshot σ) (r : ByteRecord σ) :
    Decidable (s.reopens r) := by unfold SourceSnapshot.reopens; infer_instance

inductive ConditionCategory
  | interpretation | authority | temporal | coreference | assumption
  deriving DecidableEq

instance : Fintype ConditionCategory where
  elems := {.interpretation, .authority, .temporal, .coreference, .assumption}
  complete := by intro c; cases c <;> simp

structure Metadata (σ : KernelSignature) where
  entity : Fin σ.entities
  scope : Fin σ.scopes
  version : Fin σ.versions
  deriving DecidableEq, Fintype

/-- In particular, `.record r` and `.reality p` are disjoint language constructors. -/
inductive Formula (σ : KernelSignature)
  | record (id : Fin σ.records)
  | condition (category : ConditionCategory) (id : Fin σ.conditions)
  | reality (id : Fin σ.claims)
  deriving DecidableEq

instance (σ : KernelSignature) : Fintype (Formula σ) :=
  Fintype.ofEquiv (Fin σ.records ⊕ ((ConditionCategory × Fin σ.conditions) ⊕ Fin σ.claims)) {
    toFun := fun code => match code with
      | .inl r => .record r
      | .inr (.inl (category, id)) => .condition category id
      | .inr (.inr p) => .reality p
    invFun := fun formula => match formula with
      | .record r => .inl r
      | .condition category id => .inr (.inl (category, id))
      | .reality p => .inr (.inr p)
    left_inv := by
      intro code
      rcases code with r | code
      · rfl
      · rcases code with ⟨category, id⟩ | p <;> rfl
    right_inv := by intro formula; cases formula <;> rfl }

structure Statement (σ : KernelSignature) where
  formula : Formula σ
  metadata : Metadata σ
  deriving DecidableEq, Fintype

structure ExplicitCondition (σ : KernelSignature) where
  category : ConditionCategory
  id : Fin σ.conditions
  metadata : Metadata σ
  deriving DecidableEq

instance (σ : KernelSignature) : Fintype (ExplicitCondition σ) :=
  Fintype.ofEquiv (ConditionCategory × Fin σ.conditions × Metadata σ) {
    toFun := fun ⟨category, id, metadata⟩ => ⟨category, id, metadata⟩
    invFun := fun c => ⟨c.category, c.id, c.metadata⟩
    left_inv := by rintro ⟨category, id, metadata⟩; rfl
    right_inv := by intro c; cases c; rfl }

def ExplicitCondition.statement {σ : KernelSignature} (c : ExplicitCondition σ) : Statement σ :=
  ⟨.condition c.category c.id, c.metadata⟩

structure RealityAssertion (σ : KernelSignature) where
  id : Fin σ.claims
  metadata : Metadata σ
  deriving DecidableEq, Fintype

def RealityAssertion.statement {σ : KernelSignature} (p : RealityAssertion σ) : Statement σ :=
  ⟨.reality p.id, p.metadata⟩

theorem record_is_not_reality {σ : KernelSignature} (r : Fin σ.records)
    (p : RealityAssertion σ) (metadata : Metadata σ) :
    (⟨.record r, metadata⟩ : Statement σ) ≠ p.statement := by
  intro h
  have h' := congrArg Statement.formula h
  cases h'

/-- Source bytes are interpreted literally; only conditions and reality atoms have Boolean valuations. -/
structure Interpretation (σ : KernelSignature) where
  bytes : SourceBytes σ
  condition : ConditionCategory → Fin σ.conditions → Metadata σ → Bool
  reality : Fin σ.claims → Metadata σ → Bool

structure DeclaredSemantics (σ : KernelSignature) where
  records : Fin σ.records → ByteRecord σ
  count : Nat
  world : Fin count → Interpretation σ

def evaluates {σ : KernelSignature} (d : DeclaredSemantics σ) (m : Fin d.count)
    (p : Statement σ) : Bool :=
  match p.formula with
  | .record r => decide (Record (d.world m).bytes (d.records r))
  | .condition category id => (d.world m).condition category id p.metadata
  | .reality id => (d.world m).reality id p.metadata

def Satisfies {σ : KernelSignature} (d : DeclaredSemantics σ) (m : Fin d.count)
    (p : Statement σ) : Prop := evaluates d m p = true

instance {σ : KernelSignature} (d : DeclaredSemantics σ) (m : Fin d.count) (p : Statement σ) :
    Decidable (Satisfies d m p) := inferInstanceAs (Decidable (_ = true))

/-- Typed metadata variables have separate entity, scope, and version substitutions. -/
inductive Term (α : Type) (variableCount : Nat)
  | literal (value : α)
  | var (index : Fin variableCount)

def Term.instantiate {α : Type} {n : Nat} (sub : Fin n → α) : Term α n → α
  | .literal value => value
  | .var index => sub index

structure Substitution (σ : KernelSignature) (variableCount : Nat) where
  entity : Fin variableCount → Fin σ.entities
  scope : Fin variableCount → Fin σ.scopes
  version : Fin variableCount → Fin σ.versions
  deriving DecidableEq, Fintype

structure StatementPattern (σ : KernelSignature) (variableCount : Nat) where
  formula : Formula σ
  entity : Term (Fin σ.entities) variableCount
  scope : Term (Fin σ.scopes) variableCount
  version : Term (Fin σ.versions) variableCount

def StatementPattern.instantiate {σ : KernelSignature} {n : Nat}
    (p : StatementPattern σ n) (sub : Substitution σ n) : Statement σ :=
  ⟨p.formula, p.entity.instantiate sub.entity, p.scope.instantiate sub.scope,
    p.version.instantiate sub.version⟩

structure InferenceRule (σ : KernelSignature) where
  variableCount : Nat
  premises : List (StatementPattern σ variableCount)
  conclusion : StatementPattern σ variableCount

structure RuleSet (σ : KernelSignature) where
  count : Nat
  rule : Fin count → InferenceRule σ

def InferenceRule.instantiatedPremises {σ : KernelSignature} (r : InferenceRule σ)
    (sub : Substitution σ r.variableCount) : List (Statement σ) :=
  r.premises.map (fun p => p.instantiate sub)

/-- Reality needs both kinds of leaf support; records and conditions preserve their own kind. -/
inductive SupportKind
  | source | condition
  deriving DecidableEq

instance : Fintype SupportKind where
  elems := {.source, .condition}
  complete := by intro kind; cases kind <;> simp

def Formula.requiresSupport {σ : KernelSignature} : Formula σ → SupportKind → Bool
  | .record _, .condition => false
  | .condition _ _, .source => false
  | _, _ => true

/-- No empty rules or manufactured support: a reality rule must lift record + condition or chain
through a reality premise. Auxiliary record/condition conclusions must also preserve leaf support. -/
def RuleWellFormed {σ : KernelSignature} (r : InferenceRule σ) : Prop :=
  r.premises ≠ [] ∧ ∀ kind, r.conclusion.formula.requiresSupport kind = true →
    ∃ premise ∈ r.premises, premise.formula.requiresSupport kind = true

instance {σ : KernelSignature} (r : InferenceRule σ) : Decidable (RuleWellFormed r) := by
  unfold RuleWellFormed
  infer_instance

/-- The support check enforces precisely the two permitted shapes for a reality conclusion. -/
theorem reality_rule_lifts_or_chains {σ : KernelSignature} (r : InferenceRule σ)
    (wf : RuleWellFormed r) (p : Fin σ.claims) (conclusion : r.conclusion.formula = .reality p) :
    ((∃ premise ∈ r.premises, ∃ id, premise.formula = .record id) ∧
      (∃ premise ∈ r.premises, ∃ category id, premise.formula = .condition category id)) ∨
    (∃ premise ∈ r.premises, ∃ id, premise.formula = .reality id) := by
  obtain ⟨a, ha, sa⟩ := wf.2 .source (by simp [conclusion, Formula.requiresSupport])
  obtain ⟨b, hb, sb⟩ := wf.2 .condition (by simp [conclusion, Formula.requiresSupport])
  cases ea : a.formula with
  | record id =>
    cases eb : b.formula with
    | record _ => simp [eb, Formula.requiresSupport] at sb
    | condition category id' => exact Or.inl ⟨⟨a, ha, id, ea⟩, ⟨b, hb, category, id', eb⟩⟩
    | reality id' => exact Or.inr ⟨b, hb, id', eb⟩
  | condition _ _ => simp [ea, Formula.requiresSupport] at sa
  | reality id => exact Or.inr ⟨a, ha, id, ea⟩

def RulesSemanticallyValid {σ : KernelSignature} (d : DeclaredSemantics σ) (rules : RuleSet σ) :
    Prop := ∀ r (sub : Substitution σ (rules.rule r).variableCount) (m : Fin d.count),
      (∀ p ∈ (rules.rule r).instantiatedPremises sub, Satisfies d m p) →
        Satisfies d m ((rules.rule r).conclusion.instantiate sub)

instance {σ : KernelSignature} (d : DeclaredSemantics σ) (rules : RuleSet σ) :
    Decidable (RulesSemanticallyValid d rules) := by
  unfold RulesSemanticallyValid
  infer_instance

/-- Finite enumeration checks rule validity over every declared world and typed substitution. -/
def checkRules {σ : KernelSignature} (d : DeclaredSemantics σ) (rules : RuleSet σ) : Bool :=
  decide (RulesSemanticallyValid d rules)

theorem checkRules_correct {σ : KernelSignature} (d : DeclaredSemantics σ) (rules : RuleSet σ) :
    checkRules d rules = true ↔ RulesSemanticallyValid d rules := by simp [checkRules]

/-- Leaves are partitioned by constructors; an inference cannot masquerade as an approved leaf. -/
inductive ProofNode (σ : KernelSignature) (rules : RuleSet σ) (size : Nat)
  | source (record : Fin σ.records)
  | approved (condition : ExplicitCondition σ)
  | assumption (condition : ExplicitCondition σ)
  | inference (rule : Fin rules.count) (sub : Substitution σ (rules.rule rule).variableCount)
      (parents : List (Fin size))
  deriving DecidableEq

def ProofNode.parents {σ : KernelSignature} {rules : RuleSet σ} {n : Nat} :
    ProofNode σ rules n → List (Fin n)
  | .inference _ _ parents => parents
  | _ => []

/-- A finite candidate DAG. Clause (i) checks its strict topological order before acceptance. -/
structure ProofDAG (σ : KernelSignature) (rules : RuleSet σ) where
  size : Nat
  statement : Fin size → Statement σ
  node : Fin size → ProofNode σ rules size
  root : Fin size

/-- Executable DFS on decreasing node indices. Clause (i) rejects every nondecreasing edge,
so on an accepted DAG this is exactly reflexive parent-edge reachability. -/
def reachableFrom {σ : KernelSignature} {rules : RuleSet σ} (g : ProofDAG σ rules)
    (i v : Fin g.size) : Bool :=
  decide (i = v) || (g.node i).parents.any (fun parent =>
    if _h : parent.val < i.val then reachableFrom g parent v else false)
termination_by i.val

def ReachableFromRoot {σ : KernelSignature} {rules : RuleSet σ} (g : ProofDAG σ rules)
    (v : Fin g.size) : Prop := reachableFrom g g.root v = true

instance {σ : KernelSignature} {rules : RuleSet σ} (g : ProofDAG σ rules) (v : Fin g.size) :
    Decidable (ReachableFromRoot g v) := inferInstanceAs (Decidable (_ = true))

theorem reachableFrom_self {σ : KernelSignature} {rules : RuleSet σ}
    (g : ProofDAG σ rules) (i : Fin g.size) : reachableFrom g i i = true := by
  rw [reachableFrom]
  simp

theorem reachableFrom_parent {σ : KernelSignature} {rules : RuleSet σ}
    (g : ProofDAG σ rules) {i parent v : Fin g.size}
    (edge : parent ∈ (g.node i).parents) (rank : parent.val < i.val)
    (path : reachableFrom g parent v = true) : reachableFrom g i v = true := by
  rw [reachableFrom, Bool.or_eq_true]
  right
  apply List.any_eq_true.mpr
  exact ⟨parent, edge, by simpa [rank] using path⟩

theorem reachableFrom_trans {σ : KernelSignature} {rules : RuleSet σ}
    (g : ProofDAG σ rules) (i j v : Fin g.size)
    (first : reachableFrom g i j = true) (second : reachableFrom g j v = true) :
    reachableFrom g i v = true := by
  have compose : ∀ k : Nat, ∀ i : Fin g.size, i.val = k → ∀ j v,
      reachableFrom g i j = true → reachableFrom g j v = true →
        reachableFrom g i v = true := by
    intro k
    induction k using Nat.strong_induction_on with
    | ind k ih =>
      intro i hi j v first second
      rw [reachableFrom, Bool.or_eq_true] at first
      rcases first with same | step
      · have same' : i = j := of_decide_eq_true same
        simpa [same'] using second
      · obtain ⟨parent, edge, path⟩ := List.any_eq_true.mp step
        split at path
        next rank =>
          exact reachableFrom_parent g edge rank
            (ih parent.val (by omega) parent rfl j v path second)
        next => simp at path
  exact compose i.val i rfl j v first second

theorem root_reachable {σ : KernelSignature} {rules : RuleSet σ} (g : ProofDAG σ rules) :
    ReachableFromRoot g g.root := reachableFrom_self g g.root

theorem reachable_parent {σ : KernelSignature} {rules : RuleSet σ}
    (g : ProofDAG σ rules) {i parent : Fin g.size} (path : ReachableFromRoot g i)
    (edge : parent ∈ (g.node i).parents) (rank : parent.val < i.val) :
    ReachableFromRoot g parent :=
  reachableFrom_trans g g.root i parent path
    (reachableFrom_parent g edge rank (reachableFrom_self g parent))

structure IssuanceContext (σ : KernelSignature) where
  snapshot : SourceSnapshot σ
  approved : Finset (ExplicitCondition σ)

structure CertifiedOutput (σ : KernelSignature) where
  claim : RealityAssertion σ
  conditions : Finset (ExplicitCondition σ)

def NodeWellTyped {σ : KernelSignature} {rules : RuleSet σ} (d : DeclaredSemantics σ)
    (ctx : IssuanceContext σ) (g : ProofDAG σ rules) (i : Fin g.size) : Prop :=
  match g.node i with
  | .source r => (g.statement i).formula = .record r ∧
      (g.statement i).metadata.version = (d.records r).version
  | .approved c => g.statement i = c.statement ∧ c ∈ ctx.approved
  | .assumption c => g.statement i = c.statement
  | .inference r sub parents =>
      parents.map g.statement = (rules.rule r).instantiatedPremises sub ∧
      g.statement i = (rules.rule r).conclusion.instantiate sub

instance {σ : KernelSignature} {rules : RuleSet σ} (d : DeclaredSemantics σ)
    (ctx : IssuanceContext σ) (g : ProofDAG σ rules) (i : Fin g.size) :
    Decidable (NodeWellTyped d ctx g i) := by
  unfold NodeWellTyped
  split <;> infer_instance

/-- (i) Reachable nodes are typed; all edges decrease and every rule preserves leaf support. -/
def ClauseI {σ : KernelSignature} {rules : RuleSet σ} (d : DeclaredSemantics σ)
    (ctx : IssuanceContext σ) (g : ProofDAG σ rules) : Prop :=
  (∀ i, ReachableFromRoot g i → NodeWellTyped d ctx g i) ∧
    (∀ i, ∀ parent ∈ (g.node i).parents, parent.val < i.val) ∧
    ∀ r, RuleWellFormed (rules.rule r)

/-- (ii) Every root-reachable source leaf reopens with current active version and matching bytes. -/
def ClauseII {σ : KernelSignature} {rules : RuleSet σ} (d : DeclaredSemantics σ)
    (ctx : IssuanceContext σ) (g : ProofDAG σ rules) : Prop :=
  ∀ i, ReachableFromRoot g i → ∀ r, g.node i = .source r → ctx.snapshot.reopens (d.records r)

/-- (iii) The root and encoded output equal the requested reality assertion and all its metadata. -/
def ClauseIII {σ : KernelSignature} {rules : RuleSet σ} (g : ProofDAG σ rules)
    (target : RealityAssertion σ) (out : CertifiedOutput σ) : Prop :=
  g.statement g.root = target.statement ∧ out.claim = target

/-- (iv) Neither approval nor assumption permits erasing a depended-upon explicit condition. -/
def ClauseIV {σ : KernelSignature} {rules : RuleSet σ} (g : ProofDAG σ rules)
    (out : CertifiedOutput σ) : Prop :=
  ∀ i, ReachableFromRoot g i → ∀ c,
    (g.node i = .approved c ∨ g.node i = .assumption c) → c ∈ out.conditions

def SourcesHold {σ : KernelSignature} {rules : RuleSet σ} (d : DeclaredSemantics σ)
    (g : ProofDAG σ rules) (m : Fin d.count) : Prop :=
  ∀ i, ReachableFromRoot g i → ∀ r,
    g.node i = .source r → Record (d.world m).bytes (d.records r)

def Admissible {σ : KernelSignature} {rules : RuleSet σ} (d : DeclaredSemantics σ)
    (g : ProofDAG σ rules) (out : CertifiedOutput σ) (m : Fin d.count) : Prop :=
  SourcesHold d g m ∧ ∀ c ∈ out.conditions, Satisfies d m c.statement

/-- (v) A *single* declared interpretation satisfies all sources and all disclosed conditions. -/
def ClauseV {σ : KernelSignature} {rules : RuleSet σ} (d : DeclaredSemantics σ)
    (g : ProofDAG σ rules) (out : CertifiedOutput σ) : Prop := ∃ m, Admissible d g out m

instance {σ : KernelSignature} {rules : RuleSet σ} (d : DeclaredSemantics σ)
    (ctx : IssuanceContext σ) (g : ProofDAG σ rules) : Decidable (ClauseI d ctx g) := by
  unfold ClauseI
  infer_instance

instance {σ : KernelSignature} {rules : RuleSet σ} (d : DeclaredSemantics σ)
    (ctx : IssuanceContext σ) (g : ProofDAG σ rules) : Decidable (ClauseII d ctx g) := by
  unfold ClauseII
  infer_instance

instance {σ : KernelSignature} {rules : RuleSet σ} (g : ProofDAG σ rules)
    (target : RealityAssertion σ) (out : CertifiedOutput σ) :
    Decidable (ClauseIII g target out) := by unfold ClauseIII; infer_instance

instance {σ : KernelSignature} {rules : RuleSet σ} (g : ProofDAG σ rules)
    (out : CertifiedOutput σ) : Decidable (ClauseIV g out) := by
  unfold ClauseIV
  infer_instance

instance {σ : KernelSignature} {rules : RuleSet σ} (d : DeclaredSemantics σ)
    (g : ProofDAG σ rules) (m : Fin d.count) : Decidable (SourcesHold d g m) := by
  unfold SourcesHold
  infer_instance

instance {σ : KernelSignature} {rules : RuleSet σ} (d : DeclaredSemantics σ)
    (g : ProofDAG σ rules) (out : CertifiedOutput σ) (m : Fin d.count) :
    Decidable (Admissible d g out m) := by unfold Admissible; infer_instance

instance {σ : KernelSignature} {rules : RuleSet σ} (d : DeclaredSemantics σ)
    (g : ProofDAG σ rules) (out : CertifiedOutput σ) : Decidable (ClauseV d g out) := by
  unfold ClauseV
  infer_instance

def FirstFourClauses {σ : KernelSignature} {rules : RuleSet σ} (d : DeclaredSemantics σ)
    (ctx : IssuanceContext σ) (g : ProofDAG σ rules) (target : RealityAssertion σ)
    (out : CertifiedOutput σ) : Prop :=
  ClauseI d ctx g ∧ ClauseII d ctx g ∧ ClauseIII g target out ∧ ClauseIV g out

instance {σ : KernelSignature} {rules : RuleSet σ} (d : DeclaredSemantics σ)
    (ctx : IssuanceContext σ) (g : ProofDAG σ rules) (target : RealityAssertion σ)
    (out : CertifiedOutput σ) : Decidable (FirstFourClauses d ctx g target out) := by
  unfold FirstFourClauses
  infer_instance

def verifyIssuance {σ : KernelSignature} {rules : RuleSet σ} (d : DeclaredSemantics σ)
    (ctx : IssuanceContext σ) (g : ProofDAG σ rules) (target : RealityAssertion σ)
    (out : CertifiedOutput σ) : Bool :=
  decide (FirstFourClauses d ctx g target out ∧ ClauseV d g out)

theorem verifyIssuance_correct {σ : KernelSignature} {rules : RuleSet σ}
    (d : DeclaredSemantics σ) (ctx : IssuanceContext σ) (g : ProofDAG σ rules)
    (target : RealityAssertion σ) (out : CertifiedOutput σ) :
    verifyIssuance d ctx g target out = true ↔
      FirstFourClauses d ctx g target out ∧ ClauseV d g out := by simp [verifyIssuance]

/-- Either enumerate all declared worlds or check a supplied finite model witness. -/
def checkModelWitness {σ : KernelSignature} {rules : RuleSet σ} (d : DeclaredSemantics σ)
    (g : ProofDAG σ rules) (out : CertifiedOutput σ) (m : Fin d.count) : Bool :=
  decide (Admissible d g out m)

def commonModels {σ : KernelSignature} {rules : RuleSet σ} (d : DeclaredSemantics σ)
    (g : ProofDAG σ rules) (out : CertifiedOutput σ) : Finset (Fin d.count) :=
  Finset.univ.filter (Admissible d g out)

theorem finite_common_model_check {σ : KernelSignature} {rules : RuleSet σ}
    (d : DeclaredSemantics σ) (g : ProofDAG σ rules) (out : CertifiedOutput σ) :
    (ClauseV d g out ↔ (commonModels d g out).Nonempty) ∧
      (∀ m, checkModelWitness d g out m = true ↔ Admissible d g out m) := by
  simp [ClauseV, commonModels, Finset.Nonempty, checkModelWitness]

/-- Every edge strictly decreases a natural rank; hence even a nonempty closed path is impossible. -/
theorem checked_graph_has_no_closed_descent {σ : KernelSignature} {rules : RuleSet σ}
    (d : DeclaredSemantics σ) (ctx : IssuanceContext σ) (g : ProofDAG σ rules)
    (h : ClauseI d ctx g) (i : Fin g.size) :
    ¬ Relation.TransGen (fun child parent => parent ∈ (g.node child).parents) i i := by
  intro cycle
  have descent : ∀ a b, Relation.TransGen
      (fun child parent => parent ∈ (g.node child).parents) a b → b.val < a.val := by
    intro a b path
    induction path with
    | single edge => exact h.2.1 _ _ edge
    | tail _ edge ih => exact lt_trans (h.2.1 _ _ edge) ih
  exact (Nat.lt_irrefl i.val) (descent i i cycle)

/-- The semantic induction uses the actual checked edges and instantiated premise list. -/
theorem checked_nodes_sound {σ : KernelSignature} {rules : RuleSet σ}
    (d : DeclaredSemantics σ) (ctx : IssuanceContext σ) (g : ProofDAG σ rules)
    (out : CertifiedOutput σ) (valid : RulesSemanticallyValid d rules)
    (typed : ClauseI d ctx g) (disclosed : ClauseIV g out)
    (m : Fin d.count) (adm : Admissible d g out m) :
    ∀ i, ReachableFromRoot g i → Satisfies d m (g.statement i) := by
  have allNodes : ∀ k : Nat, ∀ i : Fin g.size, i.val = k →
      ReachableFromRoot g i → Satisfies d m (g.statement i) := by
    intro k
    induction k using Nat.strong_induction_on with
    | ind k ih =>
      intro i hi reachable
      have ti := typed.1 i reachable
      cases nodeEq : g.node i with
      | source r =>
        have ti' : (g.statement i).formula = .record r ∧
            (g.statement i).metadata.version = (d.records r).version := by
          simpa [NodeWellTyped, nodeEq] using ti
        change evaluates d m (g.statement i) = true
        simp only [evaluates, ti'.1, decide_eq_true_eq]
        exact adm.1 i reachable r nodeEq
      | approved c =>
        have ti' : g.statement i = c.statement ∧ c ∈ ctx.approved := by
          simpa [NodeWellTyped, nodeEq] using ti
        rw [ti'.1]
        exact adm.2 c (disclosed i reachable c (Or.inl nodeEq))
      | assumption c =>
        have shape : g.statement i = c.statement := by
          simpa [NodeWellTyped, nodeEq] using ti
        rw [shape]
        exact adm.2 c (disclosed i reachable c (Or.inr nodeEq))
      | inference r sub parents =>
        have shape : parents.map g.statement = (rules.rule r).instantiatedPremises sub ∧
            g.statement i = (rules.rule r).conclusion.instantiate sub := by
          simpa [NodeWellTyped, nodeEq] using ti
        rw [shape.2]
        apply valid r sub m
        intro p hp
        rw [← shape.1] at hp
        obtain ⟨parent, parentMem, parentEq⟩ := List.mem_map.mp hp
        have edge : parent ∈ (g.node i).parents := by
          simpa [nodeEq, ProofNode.parents] using parentMem
        have rank := typed.2.1 i parent edge
        rw [← parentEq]
        exact ih parent.val (by omega) parent rfl (reachable_parent g reachable edge rank)
  intro i
  exact allNodes i.val i rfl

/-- J1: conditional universal soundness together with an actual satisfying common model. -/
theorem thmJ1_conditional_issuance_soundness {σ : KernelSignature} {rules : RuleSet σ}
    (d : DeclaredSemantics σ) (ctx : IssuanceContext σ) (g : ProofDAG σ rules)
    (target : RealityAssertion σ) (out : CertifiedOutput σ)
    (valid : RulesSemanticallyValid d rules)
    (verified : verifyIssuance d ctx g target out = true) :
    (∀ m, Admissible d g out m → Satisfies d m target.statement) ∧
      ∃ m, Admissible d g out m ∧ Satisfies d m target.statement := by
  obtain ⟨⟨types, _, root, disclosure⟩, common⟩ :=
    (verifyIssuance_correct d ctx g target out).mp verified
  have sound : ∀ m, Admissible d g out m → Satisfies d m target.statement := by
    intro m hm
    rw [← root.1]
    exact checked_nodes_sound d ctx g out valid types disclosure m hm g.root (root_reachable g)
  exact ⟨sound, common.elim (fun m hm => ⟨m, hm, sound m hm⟩)⟩

/-- Support is an actual verified source leaf or an actual disclosed condition leaf. -/
def VerifiedLeafSupport {σ : KernelSignature} {rules : RuleSet σ} (d : DeclaredSemantics σ)
    (ctx : IssuanceContext σ) (g : ProofDAG σ rules) (out : CertifiedOutput σ)
    (kind : SupportKind) (i : Fin g.size) : Prop :=
  match kind with
  | .source => ∃ r, g.node i = .source r ∧ ctx.snapshot.reopens (d.records r)
  | .condition => ∃ c, (g.node i = .approved c ∨ g.node i = .assumption c) ∧ c ∈ out.conditions

/-- Decreasing induction follows rule premises all the way to leaves, including through auxiliary
record/condition conclusions. Merely labelling an internal formula a record cannot forge support. -/
theorem checked_nodes_have_leaf_support {σ : KernelSignature} {rules : RuleSet σ}
    (d : DeclaredSemantics σ) (ctx : IssuanceContext σ) (g : ProofDAG σ rules)
    (out : CertifiedOutput σ) (typed : ClauseI d ctx g) (live : ClauseII d ctx g)
    (disclosed : ClauseIV g out) :
    ∀ i, ReachableFromRoot g i → ∀ kind, (g.statement i).formula.requiresSupport kind = true →
      ∃ leaf, reachableFrom g i leaf = true ∧ VerifiedLeafSupport d ctx g out kind leaf := by
  have support : ∀ k : Nat, ∀ i : Fin g.size, i.val = k → ReachableFromRoot g i →
      ∀ kind, (g.statement i).formula.requiresSupport kind = true →
        ∃ leaf, reachableFrom g i leaf = true ∧ VerifiedLeafSupport d ctx g out kind leaf := by
    intro k
    induction k using Nat.strong_induction_on with
    | ind k ih =>
      intro i hi reachable kind required
      have ti := typed.1 i reachable
      cases nodeEq : g.node i with
      | source r =>
        have shape : (g.statement i).formula = .record r := by
          exact (show (g.statement i).formula = .record r ∧
            (g.statement i).metadata.version = (d.records r).version from
              by simpa [NodeWellTyped, nodeEq] using ti).1
        cases kind with
        | source => exact ⟨i, reachableFrom_self g i, r, nodeEq, live i reachable r nodeEq⟩
        | condition => simp [shape, Formula.requiresSupport] at required
      | approved c =>
        have shape : g.statement i = c.statement := by
          exact (show g.statement i = c.statement ∧ c ∈ ctx.approved from
            by simpa [NodeWellTyped, nodeEq] using ti).1
        cases kind with
        | source => simp [shape, ExplicitCondition.statement, Formula.requiresSupport] at required
        | condition => exact ⟨i, reachableFrom_self g i, c, Or.inl nodeEq,
            disclosed i reachable c (Or.inl nodeEq)⟩
      | assumption c =>
        have shape : g.statement i = c.statement := by
          simpa [NodeWellTyped, nodeEq] using ti
        cases kind with
        | source => simp [shape, ExplicitCondition.statement, Formula.requiresSupport] at required
        | condition => exact ⟨i, reachableFrom_self g i, c, Or.inr nodeEq,
            disclosed i reachable c (Or.inr nodeEq)⟩
      | inference r sub parents =>
        have shape : parents.map g.statement = (rules.rule r).instantiatedPremises sub ∧
            g.statement i = (rules.rule r).conclusion.instantiate sub := by
          simpa [NodeWellTyped, nodeEq] using ti
        have conclusion : (rules.rule r).conclusion.formula.requiresSupport kind = true := by
          simpa [shape.2, StatementPattern.instantiate] using required
        obtain ⟨premise, member, carries⟩ := (typed.2.2 r).2 kind conclusion
        have member' : premise.instantiate sub ∈ parents.map g.statement := by
          rw [shape.1]
          exact List.mem_map.mpr ⟨premise, member, rfl⟩
        obtain ⟨parent, edge', statement⟩ := List.mem_map.mp member'
        have edge : parent ∈ (g.node i).parents := by
          simpa [nodeEq, ProofNode.parents] using edge'
        have rank := typed.2.1 i parent edge
        have parentRequired : (g.statement parent).formula.requiresSupport kind = true := by
          simpa [statement, StatementPattern.instantiate] using carries
        obtain ⟨leaf, path, leafSupport⟩ := ih parent.val (by omega) parent rfl
          (reachable_parent g reachable edge rank) kind parentRequired
        exact ⟨leaf, reachableFrom_parent g edge rank path, leafSupport⟩
  intro i
  exact support i.val i rfl

/-- Direct issuance corollary: reality always has both root-reachable reopened source support
and a root-reachable explicit condition leaf in the disclosed output. No semantic-validity or
separate lifting-contract hypothesis is needed for this structural guarantee. -/
theorem verified_reality_has_source_and_condition_support {σ : KernelSignature} {rules : RuleSet σ}
    (d : DeclaredSemantics σ) (ctx : IssuanceContext σ) (g : ProofDAG σ rules)
    (target : RealityAssertion σ) (out : CertifiedOutput σ)
    (verified : verifyIssuance d ctx g target out = true) :
    (∃ i r, ReachableFromRoot g i ∧ g.node i = .source r ∧ ctx.snapshot.reopens (d.records r)) ∧
    (∃ i c, ReachableFromRoot g i ∧
      (g.node i = .approved c ∨ g.node i = .assumption c) ∧ c ∈ out.conditions) := by
  obtain ⟨⟨typed, live, root, disclosed⟩, _⟩ :=
    (verifyIssuance_correct d ctx g target out).mp verified
  have support := checked_nodes_have_leaf_support d ctx g out typed live disclosed
    g.root (root_reachable g)
  have required : ∀ kind, (g.statement g.root).formula.requiresSupport kind = true := by
    intro kind
    rw [root.1]
    cases kind <;> rfl
  obtain ⟨source, path, r, node, reopens⟩ := support .source (required .source)
  obtain ⟨condition, path', c, node', member⟩ := support .condition (required .condition)
  exact ⟨⟨source, r, path, node, reopens⟩, ⟨condition, c, path', node', member⟩⟩

/-- Equation (1.3b) keeps its conditions as explicit premises, separate from byte equality. -/
def LiftingContract {σ : KernelSignature} (d : DeclaredSemantics σ)
    (conditions : Finset (ExplicitCondition σ)) (record : Fin σ.records)
    (target : RealityAssertion σ) : Prop :=
  ∀ m, (∀ c ∈ conditions, Satisfies d m c.statement) ∧
    Record (d.world m).bytes (d.records record) → Satisfies d m target.statement

instance {σ : KernelSignature} (d : DeclaredSemantics σ)
    (conditions : Finset (ExplicitCondition σ)) (record : Fin σ.records)
    (target : RealityAssertion σ) : Decidable (LiftingContract d conditions record target) := by
  unfold LiftingContract
  infer_instance

def retractVersion {σ : KernelSignature} (ctx : IssuanceContext σ)
    (source : Fin σ.sources) (version : Fin σ.versions) : IssuanceContext σ :=
  { ctx with snapshot := { ctx.snapshot with active := fun s v =>
      if s = source ∧ v = version then false else ctx.snapshot.active s v } }

def DependsOnVersion {σ : KernelSignature} {rules : RuleSet σ} (d : DeclaredSemantics σ)
    (g : ProofDAG σ rules) (source : Fin σ.sources) (version : Fin σ.versions) : Prop :=
  ∃ i r, ReachableFromRoot g i ∧ g.node i = .source r ∧
    (d.records r).source = source ∧ (d.records r).version = version

theorem retract_invalidates_dependent_DAG {σ : KernelSignature} {rules : RuleSet σ}
    (d : DeclaredSemantics σ) (ctx : IssuanceContext σ) (g : ProofDAG σ rules)
    (source : Fin σ.sources) (version : Fin σ.versions) (target : RealityAssertion σ)
    (out : CertifiedOutput σ) (dep : DependsOnVersion d g source version) :
    verifyIssuance d (retractVersion ctx source version) g target out ≠ true := by
  intro verified
  obtain ⟨⟨_, live, _, _⟩, _⟩ :=
    (verifyIssuance_correct d (retractVersion ctx source version) g target out).mp verified
  obtain ⟨i, r, reachable, node, hs, hv⟩ := dep
  have active := (live i reachable r node).2.1
  simp [retractVersion, hs, hv] at active

/-- Independence preserves the complete verifier, including its original common-model witness. -/
theorem retract_preserves_independent_DAG {σ : KernelSignature} {rules : RuleSet σ}
    (d : DeclaredSemantics σ) (ctx : IssuanceContext σ) (g : ProofDAG σ rules)
    (source : Fin σ.sources) (version : Fin σ.versions) (target : RealityAssertion σ)
    (out : CertifiedOutput σ) (independent : ¬ DependsOnVersion d g source version)
    (verified : verifyIssuance d ctx g target out = true) :
    verifyIssuance d (retractVersion ctx source version) g target out = true := by
  obtain ⟨⟨types, live, root, disclosure⟩, common⟩ :=
    (verifyIssuance_correct d ctx g target out).mp verified
  apply (verifyIssuance_correct d (retractVersion ctx source version) g target out).mpr
  refine ⟨⟨?_, ?_, root, disclosure⟩, common⟩
  · exact types
  · intro i reachable r node
    have different : ¬ ((d.records r).source = source ∧ (d.records r).version = version) := by
      intro h
      exact independent ⟨i, r, reachable, node, h⟩
    change (d.records r).version = ctx.snapshot.currentVersion ∧
      (if (d.records r).source = source ∧ (d.records r).version = version then false
        else ctx.snapshot.active (d.records r).source (d.records r).version) = true ∧
      Record ctx.snapshot.bytes (d.records r)
    rw [ite_eq_right different]
    exact live i reachable r node

/-- General dead-node preservation, covering any appended source leaf outside the root path.
All nodes for the retracted version may remain in the array; only their unreachability matters. -/
theorem retract_preserves_unreachable_dead_node_DAG {σ : KernelSignature} {rules : RuleSet σ}
    (d : DeclaredSemantics σ) (ctx : IssuanceContext σ) (g : ProofDAG σ rules)
    (source : Fin σ.sources) (version : Fin σ.versions) (target : RealityAssertion σ)
    (out : CertifiedOutput σ)
    (unreachable : ∀ i r, g.node i = .source r → (d.records r).source = source →
      (d.records r).version = version → ¬ ReachableFromRoot g i)
    (verified : verifyIssuance d ctx g target out = true) :
    verifyIssuance d (retractVersion ctx source version) g target out = true := by
  apply retract_preserves_independent_DAG d ctx g source version target out ?_ verified
  rintro ⟨i, r, reachable, node, hs, hv⟩
  exact unreachable i r node hs hv reachable

/-- Identical visible inputs force the same deterministic output, regardless of source anchors. -/
theorem thmJ1_visible_record_indistinguishability {Ω V A : Type*}
    (visibleRecords : Ω → V) (claim : Ω → A) (ω₁ ω₂ : Ω)
    (same : visibleRecords ω₁ = visibleRecords ω₂) (different : claim ω₁ ≠ claim ω₂) :
    ∀ f : V → A, ¬ (f (visibleRecords ω₁) = claim ω₁ ∧ f (visibleRecords ω₂) = claim ω₂) := by
  intro f ⟨h₁, h₂⟩
  exact different (h₁.symm.trans ((congrArg f same).trans h₂))

section FiniteWitnesses

/- The two worlds agree on bytes; authority is true only in world 0. Reality is not read from bytes.
   All four interpretation/authority/temporal/coreference conditions are explicitly disclosed. -/

abbrev exampleSignature : KernelSignature := ⟨2, 2, 1, 1, 2, 4, 3⟩

abbrev ExampleStatement := Statement exampleSignature

def exampleMetadata : Metadata exampleSignature := ⟨0, 0, 0⟩

def exampleRecord (r : Fin exampleSignature.records) : ByteRecord exampleSignature :=
  ⟨r, 0, ⟨1, 3⟩, [65, 66]⟩

def exampleBytes : SourceBytes exampleSignature := fun _ _ => [0, 65, 66, 255]

def exampleCondition (category : ConditionCategory) (id : Fin exampleSignature.conditions) :
    ExplicitCondition exampleSignature := ⟨category, id, exampleMetadata⟩

def interpretationCondition := exampleCondition .interpretation 0
def authorityCondition := exampleCondition .authority 1
def temporalCondition := exampleCondition .temporal 2
def coreferenceCondition := exampleCondition .coreference 3
def denialCondition := exampleCondition .assumption 0

def exampleConditions : Finset (ExplicitCondition exampleSignature) :=
  {interpretationCondition, authorityCondition, temporalCondition, coreferenceCondition}

abbrev exampleSemantics : DeclaredSemantics exampleSignature where
  records := exampleRecord
  count := 2
  world := fun m => {
    bytes := exampleBytes
    condition := fun category _ _ => match category with
      | .authority => decide (m.val = 0)
      | .assumption => decide (m.val ≠ 0)
      | _ => true
    reality := fun id _ => decide (id.val ≠ 2 ∧ m.val = 0) }

def exampleContext : IssuanceContext exampleSignature :=
  ⟨⟨0, exampleBytes, fun _ _ => true⟩, exampleConditions⟩

def exampleTarget : RealityAssertion exampleSignature := ⟨1, exampleMetadata⟩
def falseTarget : RealityAssertion exampleSignature := ⟨2, exampleMetadata⟩
def exampleOutput : CertifiedOutput exampleSignature := ⟨exampleTarget, exampleConditions⟩

/-- One typed variable for each metadata sort; rule validity checks both version substitutions. -/
def pattern (formula : Formula exampleSignature) : StatementPattern exampleSignature 1 :=
  ⟨formula, .var 0, .var 0, .var 0⟩

def conditionPatterns : List (StatementPattern exampleSignature 1) :=
  [pattern (.condition .interpretation 0), pattern (.condition .authority 1),
    pattern (.condition .temporal 2), pattern (.condition .coreference 3)]

def exampleRule : Fin 4 → InferenceRule exampleSignature := ![
  ⟨1, pattern (.record 0) :: conditionPatterns, pattern (.reality 0)⟩,
  ⟨1, [pattern (.reality 0), pattern (.record 1)], pattern (.reality 1)⟩,
  ⟨1, [pattern (.record 0), pattern (.condition .authority 1),
    pattern (.condition .assumption 0)], pattern (.reality 2)⟩,
  ⟨1, pattern (.record 1) :: conditionPatterns, pattern (.reality 1)⟩]

abbrev exampleRules : RuleSet exampleSignature := ⟨4, exampleRule⟩

def exampleSubstitution : Substitution exampleSignature 1 :=
  ⟨fun _ => 0, fun _ => 0, fun _ => 0⟩

def recordStatement (r : Fin exampleSignature.records) : ExampleStatement :=
  ⟨.record r, exampleMetadata⟩

/-- Eight nodes, two distinct source leaves, four conditions, and two compositional rule steps. -/
def positiveDAG : ProofDAG exampleSignature exampleRules where
  size := 8
  statement := ![recordStatement 0, recordStatement 1, interpretationCondition.statement,
    authorityCondition.statement, temporalCondition.statement, coreferenceCondition.statement,
    ⟨.reality 0, exampleMetadata⟩, exampleTarget.statement]
  node := ![.source 0, .source 1, .approved interpretationCondition, .approved authorityCondition,
    .approved temporalCondition, .assumption coreferenceCondition,
    .inference 0 exampleSubstitution [0, 2, 3, 4, 5], .inference 1 exampleSubstitution [6, 1]]
  root := 7

/-- A separate lifting path uses only the second versioned source. -/
def independentDAG : ProofDAG exampleSignature exampleRules where
  size := 6
  statement := ![recordStatement 1, interpretationCondition.statement, authorityCondition.statement,
    temporalCondition.statement, coreferenceCondition.statement, exampleTarget.statement]
  node := ![.source 1, .approved interpretationCondition, .approved authorityCondition,
    .approved temporalCondition, .assumption coreferenceCondition,
    .inference 3 exampleSubstitution [0, 1, 2, 3, 4]]
  root := 5

/-- The independent six-node proof with an unrelated source-0 leaf appended at index 6. -/
abbrev deadLeafDAG : ProofDAG exampleSignature exampleRules where
  size := 7
  statement := ![recordStatement 1, interpretationCondition.statement, authorityCondition.statement,
    temporalCondition.statement, coreferenceCondition.statement, exampleTarget.statement,
    recordStatement 0]
  node := ![.source 1, .approved interpretationCondition, .approved authorityCondition,
    .approved temporalCondition, .assumption coreferenceCondition,
    .inference 3 exampleSubstitution [0, 1, 2, 3, 4], .source 0]
  root := 5

/-- The two audit attacks: either no premise, or only a record with no explicit lifting condition. -/
abbrev unconditionalRules (includeRecord : Bool) : RuleSet exampleSignature :=
  ⟨1, fun _ => ⟨1, if includeRecord then [pattern (.record 0)] else [],
    pattern (.reality 1)⟩⟩

def unconditionalDAG (includeRecord : Bool) :
    ProofDAG exampleSignature (unconditionalRules includeRecord) where
  size := 2
  statement := ![recordStatement 0, exampleTarget.statement]
  node := ![.source 0, .inference 0 exampleSubstitution (if includeRecord then [0] else [])]
  root := 1

theorem unconditional_reality_rule_rejected :
    ((unconditionalRules false).rule 0).premises = [] ∧
    ((unconditionalRules true).rule 0).premises = [pattern (.record 0)] ∧
    verifyIssuance exampleSemantics exampleContext (unconditionalDAG false) exampleTarget
      ⟨exampleTarget, ∅⟩ = false ∧
    verifyIssuance exampleSemantics exampleContext (unconditionalDAG true) exampleTarget
      ⟨exampleTarget, ∅⟩ = false := by
  refine ⟨rfl, rfl, ?_, ?_⟩ <;> decide +kernel

def contradictoryDAG : ProofDAG exampleSignature exampleRules where
  size := 4
  statement := ![recordStatement 0, authorityCondition.statement, denialCondition.statement,
    falseTarget.statement]
  node := ![.source 0, .approved authorityCondition, .assumption denialCondition,
    .inference 2 exampleSubstitution [0, 1, 2]]
  root := 3

def contradictoryOutput : CertifiedOutput exampleSignature :=
  ⟨falseTarget, {authorityCondition, denialCondition}⟩

set_option maxRecDepth 4096 in
theorem example_rules_valid : RulesSemanticallyValid exampleSemantics exampleRules := by decide

set_option maxRecDepth 4096 in
theorem positive_five_clause_verification :
    verifyIssuance exampleSemantics exampleContext positiveDAG exampleTarget exampleOutput = true :=
  by decide +kernel

theorem positive_multistep_nonvacuous_certificate :
    (∀ m, Admissible exampleSemantics positiveDAG exampleOutput m →
      Satisfies exampleSemantics m exampleTarget.statement) ∧
    ∃ m, Admissible exampleSemantics positiveDAG exampleOutput m ∧
      Satisfies exampleSemantics m exampleTarget.statement :=
  thmJ1_conditional_issuance_soundness exampleSemantics exampleContext positiveDAG
    exampleTarget exampleOutput example_rules_valid positive_five_clause_verification

theorem positive_common_model_exactly_one :
    commonModels exampleSemantics positiveDAG exampleOutput = {0} ∧
      checkModelWitness exampleSemantics positiveDAG exampleOutput 0 = true := by decide +kernel

theorem explicit_four_condition_lifting :
    LiftingContract exampleSemantics exampleConditions 0 exampleTarget := by decide

/-- Clauses (i)–(iv) accept the explosion rule, whose contradictory premises have no common world. -/
theorem vacuity_block_witness :
    FirstFourClauses exampleSemantics exampleContext contradictoryDAG falseTarget
      contradictoryOutput ∧
    (∀ m, Satisfies exampleSemantics m denialCondition.statement ↔
      ¬ Satisfies exampleSemantics m authorityCondition.statement) ∧
    (∀ m, ¬ Satisfies exampleSemantics m falseTarget.statement) ∧
    ¬ ClauseV exampleSemantics contradictoryDAG contradictoryOutput ∧
    verifyIssuance exampleSemantics exampleContext contradictoryDAG falseTarget
      contradictoryOutput = false := by decide +kernel

/-- The same reopened record holds in both worlds; removing A falsely admits world 1. -/
theorem condition_erasure_failure_witness :
    Record (exampleSemantics.world 0).bytes (exampleRecord 0) ∧
    Record (exampleSemantics.world 1).bytes (exampleRecord 0) ∧
    (∀ c ∈ exampleConditions, Satisfies exampleSemantics 0 c.statement) ∧
    ¬ Satisfies exampleSemantics 1 authorityCondition.statement ∧
    Satisfies exampleSemantics 0 exampleTarget.statement ∧
    ¬ Satisfies exampleSemantics 1 exampleTarget.statement ∧
    ¬ ClauseIV positiveDAG { exampleOutput with conditions := ∅ } ∧
    Admissible exampleSemantics positiveDAG { exampleOutput with conditions := ∅ } 1 :=
  by decide +kernel

theorem retraction_non_falsification_and_multi_path_survival :
    verifyIssuance exampleSemantics exampleContext positiveDAG exampleTarget exampleOutput = true ∧
    verifyIssuance exampleSemantics (retractVersion exampleContext 0 0)
      positiveDAG exampleTarget exampleOutput = false ∧
    verifyIssuance exampleSemantics (retractVersion exampleContext 0 0)
      independentDAG exampleTarget exampleOutput = true ∧
    Satisfies exampleSemantics 0 exampleTarget.statement ∧
    ¬ (∀ m, Admissible exampleSemantics independentDAG exampleOutput m →
      ¬ Satisfies exampleSemantics m exampleTarget.statement) ∧
    (∃ other : ProofDAG exampleSignature exampleRules,
      verifyIssuance exampleSemantics (retractVersion exampleContext 0 0)
        other exampleTarget exampleOutput = true) := by
  refine ⟨positive_five_clause_verification, ?_, ?_, ?_, ?_, ?_⟩
  · decide +kernel
  · decide +kernel
  · decide
  · intro h
    exact h 0 (by decide +kernel) (by decide)
  · exact ⟨independentDAG, by decide +kernel⟩

theorem unreachable_dead_source_retraction_witness :
    deadLeafDAG.node 6 = .source 0 ∧
    ¬ ReachableFromRoot deadLeafDAG 6 ∧
    verifyIssuance exampleSemantics exampleContext deadLeafDAG exampleTarget exampleOutput = true ∧
    verifyIssuance exampleSemantics (retractVersion exampleContext 0 0)
      deadLeafDAG exampleTarget exampleOutput = true := by
  have verified : verifyIssuance exampleSemantics exampleContext deadLeafDAG
      exampleTarget exampleOutput = true := by decide +kernel
  refine ⟨by decide, by decide +kernel, verified, ?_⟩
  exact retract_preserves_unreachable_dead_node_DAG exampleSemantics exampleContext deadLeafDAG
    0 0 exampleTarget exampleOutput (by decide +kernel) verified

def visibleRecordsWithAnchor (_ : Fin 2) : Bytes × ByteRecord exampleSignature :=
  (exampleBytes 0 0, exampleRecord 0)

def twoWorldClaim (m : Fin 2) : Bool := decide (m.val = 0)

/-- An identical version, byte interval, and source anchor provide no missing reality information. -/
theorem same_source_anchor_cannot_bypass_indistinguishability :
    ∀ f : (Bytes × ByteRecord exampleSignature) → Bool,
      ¬ (f (visibleRecordsWithAnchor 0) = twoWorldClaim 0 ∧
        f (visibleRecordsWithAnchor 1) = twoWorldClaim 1) :=
  thmJ1_visible_record_indistinguishability visibleRecordsWithAnchor twoWorldClaim 0 1 rfl (by decide)

/-- Enumerating candidates alone is no proof that the actual reality belongs to that inventory. -/
theorem candidate_inventory_does_not_establish_coverage :
    (1 : Fin 2) ∉ ({0} : Finset (Fin 2)) ∧
    visibleRecordsWithAnchor 0 = visibleRecordsWithAnchor 1 ∧
    twoWorldClaim 0 ≠ twoWorldClaim 1 := by decide

end FiniteWitnesses

end AlayaFormal.JointExecution
