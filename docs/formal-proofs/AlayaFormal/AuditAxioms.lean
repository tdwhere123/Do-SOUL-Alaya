import Lean
import Lean.DeclarationRange
import Lean.Util.CollectAxioms
import Lean.Compiler.ImplementedByAttr
import Lean.Compiler.ExternAttr
import Lean.Compiler.LCNF.PhaseExt

/-!
# Automated Transitive Axiom, Module-Coverage, and Proof-Integrity Auditor

Loads the compiled `AlayaFormal` module graph into `Lean.Environment` (including private
declarations via `importAll := true`), reconciles imported modules against an independent
filesystem walk of `AlayaFormal.lean` and `AlayaFormal/**/*.lean`, and audits every project
constant together with its exact per-declaration transitive kernel axiom closure:
- **Complete module coverage**: every `.lean` proof module on disk must be imported by `AlayaFormal`.
- **Zero `sorry` / `sorryAx`** across the entire transitive dependency closure.
- **Zero custom or non-standard axioms** across the entire transitive dependency closure:
  only `{propext, Classical.choice, Quot.sound}` are permitted (rejecting `Lean.ofReduceBool`,
  `Lean.trustCompiler`, and any user-declared `axiom`).
- **Zero user `unsafe`, `partial` (`opaque` / `_unsafe_rec`), `@[implemented_by]`, or `@[extern]`**
  declarations in project proof modules. No `_cstage*` or `_boxed` name-prefix exemption exists;
  the sole permitted compiler codegen pair `<Inductive>.ctorIdx` / `<Inductive>.ctorIdx._impl`
  must match Lean 4.36's exact `mkCtorIdx` AST (`fun ... x => getObjTagNat _ x`), carry no user
  source `DeclarationRange`, have LCNF base-phase compiler metadata, and pair with a verified safe
  multi-constructor `.inductInfo` kernel definition whose safe `ctorIdx` body is itself audited.
-/

namespace AlayaFormal.AuditAxioms

open Lean

abbrev EnvReader := ReaderT Environment Id

instance : MonadEnv EnvReader where
  getEnv := read
  modifyEnv _ := pure ()

def allowedStandardAxioms : List Name :=
  [``propext, ``Classical.choice, ``Quot.sound]

def isProjectProofModule (modName : Name) : Bool :=
  modName == `AlayaFormal ||
    (modName.getRoot == `AlayaFormal && modName != `AlayaFormal.AuditAxioms)

structure DeclViolation where
  moduleName : Name
  declName   : Name
  reason     : String
  deriving Repr

structure TheoremAuditRow where
  moduleName : Name
  declName   : Name
  axioms     : List Name
  deriving Repr

structure AuditSummary where
  leanVersion              : String
  diskModules              : List Name
  auditedModules           : List Name
  missingDiskModules       : List Name
  totalConstants           : Nat
  totalTheorems            : Nat
  transitiveClosureConsts  : Nat
  observedAxioms           : List Name
  theorems                 : List TheoremAuditRow
  violations               : List DeclViolation
  selfTestPassed           : Bool
  deriving Repr

/-- Peel exactly `n` outer `Expr.lam` binders (`n ≥ 1`), returning `(innermostDomain, innerBody)`
together with rejection if fewer than `n` lambdas are present. -/
private def peelExactLambdas : Nat → Expr → Option (Expr × Expr)
  | 0, _ => none
  | 1, .lam _ dom body _ => some (dom, body)
  | n + 1, .lam _ _ body _ => peelExactLambdas n body
  | _, _ => none

/-- Peel `n` outer `Expr.lam` binders (`n ≥ 0`), returning the remaining inner expression. -/
private def peelExactNLambdas : Nat → Expr → Option Expr
  | 0, e => some e
  | n + 1, .lam _ _ body _ => peelExactNLambdas n body
  | _, _ => none

/-- Peel `n` outer `Expr.forallE` binders (`n ≥ 1`), returning `(innermostDomain, codomain)`. -/
private def peelExactForalls : Nat → Expr → Option (Expr × Expr)
  | 0, _ => none
  | 1, .forallE _ dom cod _ => some (dom, cod)
  | n + 1, .forallE _ _ cod _ => peelExactForalls n cod
  | _, _ => none

/-- Authenticate the exact safe partner `Expr` body emitted by Lean 4.36 `Lean.Meta.mkCtorIdx`
for multi-constructor inductives (`iv.numCtors > 1`):
`fun p_1 ... p_k idx_1 ... idx_m (x : Ind p_1 ... idx_m) =>`
`  Ind.casesOn p_1 ... p_k motive idx_1 ... idx_m x (fun f_1 ... => 0) ... (fun f_1 ... => numCtors - 1)`
verifying `Ind.casesOn`, argument count, major premise `#0`, every constructor's exact field binder
arity `cval.numFields`, and the exact zero-based constructor tag literal `mkRawNatLit k` (`0 .. numCtors - 1`). -/
def matchesCanonicalCtorIdxSafeBody (env : Environment) (indName : Name) (iv : InductiveVal)
    (safeVal : Expr) : Bool :=
  let nBinders := iv.numParams + iv.numIndices + 1
  match peelExactLambdas nBinders safeVal with
  | none => false
  | some (lastDom, innerBody) =>
    let headOk :=
      match lastDom.getAppFn with
      | .const c _ => c == indName && lastDom.getAppNumArgs == iv.numParams + iv.numIndices
      | _ => false
    let fnOk :=
      match innerBody.getAppFn with
      | .const fn _ => fn == Name.str indName "casesOn"
      | _ => false
    let args := innerBody.getAppArgs
    let minorOffset := iv.numParams + 1 + iv.numIndices + 1
    let shapeOk :=
      args.size == minorOffset + iv.numCtors &&
        iv.ctors.length == iv.numCtors &&
        args[iv.numParams + 1 + iv.numIndices]! == .bvar 0
    if !(headOk && fnOk && shapeOk) then
      false
    else
      Id.run do
        let mut allMinorsOk := true
        for k in [:iv.numCtors] do
          let ctorName := iv.ctors[k]!
          let minorExpr := args[minorOffset + k]!
          let armOk :=
            match env.find? ctorName with
            | some (.ctorInfo cval) =>
              cval.induct == indName &&
                cval.cidx == k &&
                match peelExactNLambdas cval.numFields minorExpr with
                | some leaf => leaf.rawNatLit? == some k
                | none => false
            | _ => false
          if !armOk then
            allMinorsOk := false
        return allMinorsOk

/-- Authenticate the exact kernel `Expr` body emitted by Lean 4.36 `Lean.Meta.mkCtorIdx`:
`fun p_1 ... p_k idx_1 ... idx_m (x : Ind p_1 ... idx_m) => @getObjTagNat (Ind p_1 ... idx_m) x`.
Inside the `x` binder (`#0`), outer bound variables in `lastDom` shift by `+1` via
`lastDom.liftLooseBVars 0 1`. -/
def matchesCanonicalCtorIdxImplBody (indName : Name) (numParams numIndices : Nat)
    (implVal : Expr) : Bool :=
  let nBinders := numParams + numIndices + 1
  match peelExactLambdas nBinders implVal with
  | none => false
  | some (lastDom, innerBody) =>
    let headOk :=
      match lastDom.getAppFn with
      | .const c _ => c == indName && lastDom.getAppNumArgs == numParams + numIndices
      | _ => false
    let expectedArgTy := lastDom.liftLooseBVars 0 1
    let bodyOk :=
      match innerBody with
      | .app (.app (.const fn [_]) argTy) (.bvar 0) =>
        fn == `getObjTagNat && argTy == expectedArgTy
      | _ => false
    headOk && bodyOk

private def exprUsesNoUnsafeConstants (env : Environment) (e : Expr) : Bool :=
  e.getUsedConstants.all fun c ↦
    match env.find? c with
    | some ci => !ci.isUnsafe
    | none => false

/-- Authenticate the complete compiler-synthesized `(Ind.ctorIdx, Ind.ctorIdx._impl)` pair
against Lean 4.36's `mkCtorIdx` construction and compiler metadata. -/
def isAuthenticatedCompilerCtorIdxPair (env : Environment) (indName : Name) : Bool :=
  let ctorName := Name.str indName "ctorIdx"
  let implName := Name.str ctorName "_impl"
  match env.find? indName, env.find? ctorName, env.find? implName with
  | some (.inductInfo iv), some (.defnInfo dv), some (.defnInfo implDv) =>
    let nBinders := iv.numParams + iv.numIndices + 1
    let typeShapeOk :=
      match peelExactForalls nBinders dv.type with
      | some (dom, .const ``Nat []) =>
        match dom.getAppFn with
        | .const c _ => c == indName && dom.getAppNumArgs == iv.numParams + iv.numIndices
        | _ => false
      | _ => false
    !iv.isUnsafe &&
      iv.numCtors > 1 &&
      dv.safety == .safe &&
      dv.levelParams == iv.levelParams &&
      !Lean.isExtern env ctorName &&
      Lean.Compiler.getImplementedBy? env ctorName == some implName &&
      typeShapeOk &&
      exprUsesNoUnsafeConstants env dv.type &&
      exprUsesNoUnsafeConstants env dv.value &&
      (Lean.declRangeExt.find? env ctorName).isNone &&
      matchesCanonicalCtorIdxSafeBody env indName iv dv.value &&
      implDv.safety == .unsafe &&
      implDv.levelParams == dv.levelParams &&
      implDv.type == dv.type &&
      !Lean.isExtern env implName &&
      (Lean.Compiler.getImplementedBy? env implName).isNone &&
      (Lean.declRangeExt.find? env implName).isNone &&
      (Lean.Compiler.LCNF.getDeclCore? env Lean.Compiler.LCNF.baseExt implName).isSome &&
      matchesCanonicalCtorIdxImplBody indName iv.numParams iv.numIndices implDv.value
  | _, _, _ => false

/-- True iff `declName` is `<Inductive>.ctorIdx._impl` belonging to an authenticated Lean 4.36
compiler-synthesized constructor-index pair. No `_cstage*` or `_boxed` exemption is granted. -/
def isBuiltinInductiveCtorIdxImpl (env : Environment) (declName : Name) : Bool :=
  match declName with
  | .str (.str indName "ctorIdx") "_impl" => isAuthenticatedCompilerCtorIdxPair env indName
  | _ => false

/-- True iff `declName` is `<Inductive>.ctorIdx` belonging to an authenticated Lean 4.36
compiler-synthesized constructor-index pair. -/
def isBuiltinInductiveCtorIdxOverride (env : Environment) (declName : Name) : Bool :=
  match declName with
  | .str indName "ctorIdx" => isAuthenticatedCompilerCtorIdxPair env indName
  | _ => false

def isCompilerOnlyArtifact (env : Environment) (declName : Name) : Bool :=
  isBuiltinInductiveCtorIdxImpl env declName

def validateConstant (isCompilerCodegen hasUserImplBy isExt : Bool) (modName : Name)
    (cinfo : ConstantInfo) (axioms : List Name) : List DeclViolation := Id.run do
  let mut errs : List DeclViolation := []
  let dname := cinfo.name
  match cinfo with
  | .axiomInfo _ =>
    errs := errs.concat {
      moduleName := modName
      declName := dname
      reason := "custom_axiom_declaration_forbidden"
    }
  | .opaqueInfo _ =>
    errs := errs.concat {
      moduleName := modName
      declName := dname
      reason := "partial_or_opaque_declaration_forbidden"
    }
  | _ => pure ()
  if cinfo.isUnsafe && !isCompilerCodegen then
    errs := errs.concat {
      moduleName := modName
      declName := dname
      reason := "unsafe_declaration_forbidden"
    }
  if hasUserImplBy then
    errs := errs.concat {
      moduleName := modName
      declName := dname
      reason := "compiler_override_implemented_by_forbidden"
    }
  if isExt then
    errs := errs.concat {
      moduleName := modName
      declName := dname
      reason := "compiler_override_extern_forbidden"
    }
  for ax in axioms do
    if ax == ``sorryAx then
      errs := errs.concat {
        moduleName := modName
        declName := dname
        reason := "contains_sorryAx"
      }
    else if !allowedStandardAxioms.contains ax then
      errs := errs.concat {
        moduleName := modName
        declName := dname
        reason := s!"disallowed_transitive_axiom:{ax}"
      }
  return errs

/-- Direct constant dependencies of `cinfo`, matching Lean 4.36 `Lean.CollectAxioms.collect`
case-for-case (including traversing `v.type` on `.axiomInfo v`). -/
def directConstantDeps (cinfo : ConstantInfo) : List Name :=
  match cinfo with
  | .axiomInfo v  => v.type.getUsedConstants.toList
  | .defnInfo v   => v.type.getUsedConstants.toList ++ v.value.getUsedConstants.toList
  | .thmInfo v    => v.type.getUsedConstants.toList ++ v.value.getUsedConstants.toList
  | .opaqueInfo v => v.type.getUsedConstants.toList ++ v.value.getUsedConstants.toList
  | .quotInfo _   => []
  | .ctorInfo v   => v.type.getUsedConstants.toList
  | .recInfo v    => v.type.getUsedConstants.toList
  | .inductInfo v => v.type.getUsedConstants.toList ++ v.ctors

private def collectAxiomsInEnv (env : Environment) (declName : Name) : List Name :=
  ((Lean.collectAxioms (m := EnvReader) declName).run env).toList

private def pushUnvisitedName (c : Name) (visited : NameSet) (worklist : List Name) :
    NameSet × List Name :=
  if visited.contains c then (visited, worklist) else (visited.insert c, c :: worklist)

/-- Single-pass `O(V + E)` forward DAG/graph walk from `roots` building:
1. `visited`: full transitive kernel constant closure (including dependencies inside `axiomInfo.type`),
2. `axioms`: all `.axiomInfo` constants encountered anywhere in `visited`,
3. `revAdj`: reversed dependency adjacency map `dep ↦ [users...]` over `visited` so exact
   per-declaration axiom sets can be computed in `O(|axioms| · (V + E))` via reverse BFS. -/
private partial def collectClosureAndRevGraph (env : Environment) (roots : List Name) :
    NameSet × List Name × NameMap (List Name) := Id.run do
  let mut visited : NameSet := {}
  let mut worklist : List Name := []
  let mut axioms : List Name := []
  let mut revAdj : NameMap (List Name) := {}
  for r in roots do
    let (vNext, wNext) := pushUnvisitedName r visited worklist
    visited := vNext
    worklist := wNext
  while !worklist.isEmpty do
    match worklist with
    | [] => break
    | n :: rest =>
      worklist := rest
      if let some cinfo := env.find? n then
        match cinfo with
        | .axiomInfo _ =>
          if !axioms.contains n then
            axioms := axioms.concat n
        | _ => pure ()
        for dep in directConstantDeps cinfo do
          let prevUsers := revAdj.find? dep |>.getD []
          revAdj := revAdj.insert dep (n :: prevUsers)
          let (vNext, wNext) := pushUnvisitedName dep visited worklist
          visited := vNext
          worklist := wNext
  return (visited, axioms, revAdj)

/-- Reverse BFS from a single axiom `ax`: finds every constant in `visitedClosure` whose
`Lean.collectAxioms` transitive closure contains `ax`. -/
private partial def reverseReachableFromAxiom (revAdj : NameMap (List Name)) (ax : Name) :
    NameSet := Id.run do
  let mut reached : NameSet := NameSet.empty.insert ax
  let mut worklist : List Name := [ax]
  while !worklist.isEmpty do
    match worklist with
    | [] => break
    | cur :: rest =>
      worklist := rest
      for parent in (revAdj.find? cur |>.getD []) do
        if !reached.contains parent then
          reached := reached.insert parent
          worklist := parent :: worklist
  return reached

private def exactAxiomsFromReverseSets (axReach : List (Name × NameSet)) (declName : Name) :
    List Name :=
  axReach.filterMap fun (ax, rset) ↦ if rset.contains declName then some ax else none

private def sameNameSet (xs ys : List Name) : Bool :=
  xs.all (fun x ↦ ys.contains x) && ys.all (fun y ↦ xs.contains y)

/-- Self-test exercising `validateConstant`, the live `isCompilerOnlyArtifact` and
`isBuiltinInductiveCtorIdxOverride` classifiers against imported positive/negative declarations,
tampered `ctorIdx._impl` AST bodies, rejected `_cstage1`/`_boxed` suffixes, and `.axiomInfo`
type-dependency extraction. -/
def runValidatorSelfTest (env : Environment) : Bool :=
  let dummySort := Expr.sort .zero
  let dummyThm : ConstantInfo := .thmInfo {
    name := `AlayaFormal.SelfTest.dummyThm
    levelParams := []
    type := dummySort
    value := dummySort
  }
  let dummyAx : ConstantInfo := .axiomInfo {
    name := `AlayaFormal.SelfTest.customAx
    levelParams := []
    type := Expr.const `AlayaFormal.SelfTest.parentTypeAx []
    isUnsafe := false
  }
  let dummyPartial : ConstantInfo := .opaqueInfo {
    name := `AlayaFormal.SelfTest.partialFn
    levelParams := []
    type := dummySort
    value := dummySort
    isUnsafe := false
  }
  let dummyUnsafeRec : ConstantInfo := .defnInfo {
    name := .str `AlayaFormal.SelfTest.partialFn "_unsafe_rec"
    levelParams := []
    type := dummySort
    value := dummySort
    hints := .opaque
    safety := .unsafe
  }
  let fakeCtorIdxImplName := .str (.str `AlayaFormal.SelfTest.NotAnInductive "ctorIdx") "_impl"
  let dummyFakeCtorIdxImpl : ConstantInfo := .defnInfo {
    name := fakeCtorIdxImplName
    levelParams := []
    type := dummySort
    value := dummySort
    hints := .opaque
    safety := .unsafe
  }
  -- Exercise the actual environment-backed classifier on imported positive and negative fixtures:
  let realEnumName := `AlayaFormal.Epistemic.BelnapFour
  let realGadtName := `AlayaFormal.Epistemic.DerivTree
  let singleCtorStructName := `AlayaFormal.OnlineState.UMMemoryZones
  let posEnumImpl :=
    isCompilerOnlyArtifact env (.str (.str realEnumName "ctorIdx") "_impl") &&
      isBuiltinInductiveCtorIdxOverride env (.str realEnumName "ctorIdx")
  let posGadtImpl :=
    isCompilerOnlyArtifact env (.str (.str realGadtName "ctorIdx") "_impl") &&
      isBuiltinInductiveCtorIdxOverride env (.str realGadtName "ctorIdx")
  let negFakeParent :=
    !isCompilerOnlyArtifact env fakeCtorIdxImplName &&
      !isBuiltinInductiveCtorIdxOverride env (.str `AlayaFormal.SelfTest.NotAnInductive "ctorIdx")
  let negSingleCtor :=
    (env.find? singleCtorStructName).isSome &&
      (env.find? (.str singleCtorStructName "ctorIdx")).isSome &&
      !isCompilerOnlyArtifact env (.str (.str singleCtorStructName "ctorIdx") "_impl") &&
      !isBuiltinInductiveCtorIdxOverride env (.str singleCtorStructName "ctorIdx")
  let negCstageAndBoxed :=
    !isCompilerOnlyArtifact env (.str realEnumName "_cstage1") &&
      !isCompilerOnlyArtifact env (.str (.str realEnumName "ctorIdx") "_cstage1") &&
      !isCompilerOnlyArtifact env (.str (.str realEnumName "ctorIdx") "_boxed")
  let tamperedBody :=
    Expr.lam `x (Expr.const realEnumName []) (Expr.const ``Nat.zero []) .default
  let goodBody :=
    Expr.lam `x (Expr.const realEnumName [])
      (Expr.app (Expr.app (Expr.const `getObjTagNat [.succ .zero]) (Expr.const realEnumName []))
        (.bvar 0))
      .default
  let safePartnerAstCheckOk :=
    match env.find? realEnumName, env.find? (.str realEnumName "ctorIdx") with
    | some (.inductInfo enumIv), some (.defnInfo enumCtorDv) =>
      -- Build a tampered safe `casesOn` partner that swaps constructor indices 0 and 1:
      let swappedSafeBody :=
        Expr.lam `x (Expr.const realEnumName [])
          (mkAppN (Expr.const (.str realEnumName "casesOn") [.succ .zero])
            #[Expr.lam `y (Expr.const realEnumName []) (Expr.const ``Nat []) .default,
              .bvar 0,
              mkRawNatLit 1, mkRawNatLit 0, mkRawNatLit 2, mkRawNatLit 3])
          .default
      matchesCanonicalCtorIdxSafeBody env realEnumName enumIv enumCtorDv.value &&
        !matchesCanonicalCtorIdxSafeBody env realEnumName enumIv swappedSafeBody
    | _, _ => false
  let astCheckOk :=
    matchesCanonicalCtorIdxImplBody realEnumName 0 0 goodBody &&
      !matchesCanonicalCtorIdxImplBody realEnumName 0 0 tamperedBody &&
      safePartnerAstCheckOk
  let axiomTypeDepOk :=
    (directConstantDeps dummyAx).contains `AlayaFormal.SelfTest.parentTypeAx
  let okClean := (validateConstant false false false `AlayaFormal dummyThm
    [``propext, ``Classical.choice, ``Quot.sound]).isEmpty
  let catchesSorry := !(validateConstant false false false `AlayaFormal dummyThm [``sorryAx]).isEmpty
  let catchesReduceBool :=
    !(validateConstant false false false `AlayaFormal dummyThm [`Lean.ofReduceBool]).isEmpty
  let catchesCustomAx := !(validateConstant false false false `AlayaFormal dummyAx []).isEmpty
  let catchesPartial := !(validateConstant false false false `AlayaFormal dummyPartial []).isEmpty
  let catchesUnsafeRec := !(validateConstant false false false `AlayaFormal dummyUnsafeRec []).isEmpty
  let catchesFakeCtorIdx :=
    !(validateConstant (isCompilerOnlyArtifact env fakeCtorIdxImplName) false false
      `AlayaFormal dummyFakeCtorIdxImpl []).isEmpty
  let catchesImplBy := !(validateConstant false true false `AlayaFormal dummyThm []).isEmpty
  let catchesExtern := !(validateConstant false false true `AlayaFormal dummyThm []).isEmpty
  posEnumImpl && posGadtImpl && negFakeParent && negSingleCtor && negCstageAndBoxed &&
    astCheckOk && axiomTypeDepOk && okClean && catchesSorry && catchesReduceBool &&
    catchesCustomAx && catchesPartial && catchesUnsafeRec && catchesFakeCtorIdx &&
    catchesImplBy && catchesExtern

/-- Inspect every constant in `visited` and report any `unsafe` kernel constant. -/
private def findUnsafeInClosure (env : Environment) (visited : NameSet) : List Name := Id.run do
  let mut unsafeDeps : List Name := []
  for n in visited do
    if let some cinfo := env.find? n then
      if cinfo.isUnsafe && !isCompilerOnlyArtifact env n then
        unsafeDeps := unsafeDeps.concat n
  return unsafeDeps

/-- Convert a relative `.lean` path such as `AlayaFormal/SharedCost/DynamicSupportCache.lean`
into its Lean module name `AlayaFormal.SharedCost.DynamicSupportCache`. -/
def pathToModuleName (rootDir : System.FilePath) (file : System.FilePath) : Option Name :=
  let rootStr := rootDir.toString
  let fileStr := file.toString
  if !fileStr.endsWith ".lean" then
    none
  else
    let rel :=
      if rootStr == "." then
        if fileStr.startsWith "./" then (fileStr.drop 2).toString else fileStr
      else if fileStr.startsWith (rootStr ++ "/") then
        (fileStr.drop (rootStr.length + 1)).toString
      else
        fileStr
    let stem := (rel.dropEnd 5).toString
    let parts := stem.splitOn "/"
    if parts.isEmpty then none
    else
      let modName := parts.foldl (fun acc seg ↦ Name.str acc seg) Name.anonymous
      if isProjectProofModule modName then some modName else none

def discoverDiskProofModules (rootDir : System.FilePath) : IO (List Name) := do
  let mut mods : List Name := []
  let rootFile := rootDir / "AlayaFormal.lean"
  if ← rootFile.pathExists then
    mods := mods.concat `AlayaFormal
  let pkgDir := rootDir / "AlayaFormal"
  if ← pkgDir.pathExists then
    let files ← System.FilePath.walkDir pkgDir
    for f in files do
      if !(← f.isDir) then
        if let some m := pathToModuleName rootDir f then
          if !mods.contains m then
            mods := mods.concat m
  return mods

def auditEnvironment (env : Environment) (diskMods : List Name) : AuditSummary := Id.run do
  let modNames := env.header.moduleNames
  let modDataArr := env.header.moduleData
  let mut auditedMods : List Name := []
  let mut totalConsts : Nat := 0
  let mut totalThms : Nat := 0
  let mut thmRows : List TheoremAuditRow := []
  let mut violations : List DeclViolation := []
  let mut projectRoots : List Name := []

  -- Pass 1: enumerate all non-exempt project roots across every imported project module.
  for idx in [:modNames.size] do
    let modName := modNames[idx]!
    if isProjectProofModule modName then
      auditedMods := auditedMods.concat modName
      if h : idx < modDataArr.size then
        let mdata := modDataArr[idx]
        for cinfo in mdata.constants do
          if !isCompilerOnlyArtifact env cinfo.name then
            projectRoots := cinfo.name :: projectRoots

  -- Build full transitive closure (including `.axiomInfo` type dependencies) and reversed graph.
  let (visitedClosure, globalAxioms, revAdj) := collectClosureAndRevGraph env projectRoots
  let axReach : List (Name × NameSet) :=
    globalAxioms.map fun ax ↦ (ax, reverseReachableFromAxiom revAdj ax)

  -- Pass 2: validate every project constant with its exact per-declaration transitive axiom set,
  -- and cross-verify against official `Lean.collectAxioms` on boundary theorems of every module.
  for idx in [:modNames.size] do
    let modName := modNames[idx]!
    if isProjectProofModule modName then
      if h : idx < modDataArr.size then
        let mdata := modDataArr[idx]
        let mut firstThm : Option Name := none
        let mut lastThm : Option Name := none
        for cinfo in mdata.constants do
          totalConsts := totalConsts + 1
          let isCompilerCg := isCompilerOnlyArtifact env cinfo.name
          let axs :=
            if isCompilerCg then []
            else exactAxiomsFromReverseSets axReach cinfo.name
          let hasUserImplBy :=
            (Lean.Compiler.getImplementedBy? env cinfo.name).isSome &&
              !isBuiltinInductiveCtorIdxOverride env cinfo.name
          let isExt := Lean.isExtern env cinfo.name
          let errs := validateConstant isCompilerCg hasUserImplBy isExt modName cinfo axs
          violations := violations ++ errs
          match cinfo with
          | .thmInfo _ =>
            totalThms := totalThms + 1
            if firstThm.isNone then
              firstThm := some cinfo.name
            lastThm := some cinfo.name
            thmRows := thmRows.concat {
              moduleName := modName
              declName := cinfo.name
              axioms := axs
            }
          | _ => pure ()
        for spotName in ([firstThm, lastThm].filterMap id) do
          let ours := exactAxiomsFromReverseSets axReach spotName
          let official := collectAxiomsInEnv env spotName
          if !sameNameSet ours official then
            violations := violations.concat {
              moduleName := modName
              declName := spotName
              reason := s!"axiom_collector_parity_mismatch:ours={ours},official={official}"
            }

  let transCount := visitedClosure.size
  let unsafeTransDeps := findUnsafeInClosure env visitedClosure
  for udep in unsafeTransDeps do
    violations := violations.concat {
      moduleName := `AlayaFormal
      declName := udep
      reason := "transitive_unsafe_kernel_dependency_forbidden"
    }

  let mut missingMods : List Name := []
  for dm in diskMods do
    if !auditedMods.contains dm then
      missingMods := missingMods.concat dm
      violations := violations.concat {
        moduleName := dm
        declName := dm
        reason := "unimported_disk_module_missing_from_AlayaFormal"
      }

  if diskMods.isEmpty then
    violations := violations.concat {
      moduleName := `AlayaFormal
      declName := `AlayaFormal
      reason := "disk_module_discovery_found_zero_files"
    }

  let selfOk := runValidatorSelfTest env
  if !selfOk then
    violations := violations.concat {
      moduleName := `AlayaFormal.AuditAxioms
      declName := `runValidatorSelfTest
      reason := "auditor_self_test_failed"
    }
  if totalThms == 0 then
    violations := violations.concat {
      moduleName := `AlayaFormal
      declName := `AlayaFormal
      reason := "zero_theorems_found_in_project_modules"
    }

  return {
    leanVersion := Lean.versionString
    diskModules := diskMods
    auditedModules := auditedMods
    missingDiskModules := missingMods
    totalConstants := totalConsts
    totalTheorems := totalThms
    transitiveClosureConsts := transCount
    observedAxioms := globalAxioms
    theorems := thmRows
    violations := violations
    selfTestPassed := selfOk
  }

private def jsonEscape (s : String) : String :=
  s.foldl (fun acc c ↦
    match c with
    | '"'  => acc ++ "\\\""
    | '\\' => acc ++ "\\\\"
    | '\n' => acc ++ "\\n"
    | '\r' => acc ++ "\\r"
    | '\t' => acc ++ "\\t"
    | _    => acc.push c) ""

private def jsonStr (s : String) : String :=
  "\"" ++ jsonEscape s ++ "\""

private def jsonStrList (xs : List String) : String :=
  "[" ++ String.intercalate ", " (xs.map jsonStr) ++ "]"

def AuditSummary.toJson (s : AuditSummary) : String :=
  let zeroSorry := !s.observedAxioms.contains ``sorryAx &&
    !s.violations.any (fun v ↦ v.reason == "contains_sorryAx")
  let onlyStandard := s.observedAxioms.all (fun ax ↦ allowedStandardAxioms.contains ax)
  let zeroCustomAx := s.observedAxioms.all (fun ax ↦
      ax == ``sorryAx || allowedStandardAxioms.contains ax) &&
    !s.violations.any (fun v ↦
      v.reason == "custom_axiom_declaration_forbidden" ||
      v.reason.startsWith "disallowed_transitive_axiom:")
  let zeroUnsafeOrPartial := !s.violations.any (fun v ↦
      v.reason == "unsafe_declaration_forbidden" ||
      v.reason == "transitive_unsafe_kernel_dependency_forbidden" ||
      v.reason == "partial_or_opaque_declaration_forbidden" ||
      v.reason.startsWith "compiler_override_")
  let zeroTransitiveUnsafe := !s.violations.any (fun v ↦
      v.reason == "transitive_unsafe_kernel_dependency_forbidden")
  let allDiskImported := s.missingDiskModules.isEmpty && !s.diskModules.isEmpty
  let status := if s.violations.isEmpty && s.selfTestPassed && s.totalTheorems > 0 &&
      zeroSorry && onlyStandard && zeroCustomAx && zeroUnsafeOrPartial && allDiskImported
    then "PASS" else "FAIL"
  let thmObjs := s.theorems.map fun row ↦
    "{\"module\": " ++ jsonStr row.moduleName.toString ++
    ", \"theorem\": " ++ jsonStr row.declName.toString ++
    ", \"axioms\": " ++ jsonStrList (row.axioms.map Name.toString) ++ "}"
  let violObjs := s.violations.map fun v ↦
    "{\"module\": " ++ jsonStr v.moduleName.toString ++
    ", \"declaration\": " ++ jsonStr v.declName.toString ++
    ", \"reason\": " ++ jsonStr v.reason ++ "}"
  "{\n" ++
  "  \"status\": " ++ jsonStr status ++ ",\n" ++
  "  \"lean_version\": " ++ jsonStr s.leanVersion ++ ",\n" ++
  "  \"axiom_provenance_granularity\": \"exact_per_declaration\",\n" ++
  "  \"self_test_passed\": " ++ (if s.selfTestPassed then "true" else "false") ++ ",\n" ++
  "  \"zero_sorry_ax\": " ++ (if zeroSorry then "true" else "false") ++ ",\n" ++
  "  \"zero_custom_axioms\": " ++ (if zeroCustomAx then "true" else "false") ++ ",\n" ++
  "  \"only_standard_axioms\": " ++ (if onlyStandard then "true" else "false") ++ ",\n" ++
  "  \"zero_unsafe_or_partial\": " ++ (if zeroUnsafeOrPartial then "true" else "false") ++ ",\n" ++
  "  \"zero_transitive_unsafe\": " ++ (if zeroTransitiveUnsafe then "true" else "false") ++ ",\n" ++
  "  \"all_disk_modules_imported\": " ++ (if allDiskImported then "true" else "false") ++ ",\n" ++
  "  \"allowed_axioms\": " ++ jsonStrList (allowedStandardAxioms.map Name.toString) ++ ",\n" ++
  "  \"observed_axioms\": " ++ jsonStrList (s.observedAxioms.map Name.toString) ++ ",\n" ++
  "  \"disk_modules_count\": " ++ toString s.diskModules.length ++ ",\n" ++
  "  \"audited_modules_count\": " ++ toString s.auditedModules.length ++ ",\n" ++
  "  \"missing_disk_modules\": " ++ jsonStrList (s.missingDiskModules.map Name.toString) ++ ",\n" ++
  "  \"audited_modules\": " ++ jsonStrList (s.auditedModules.map Name.toString) ++ ",\n" ++
  "  \"total_constants_audited\": " ++ toString s.totalConstants ++ ",\n" ++
  "  \"total_theorems_audited\": " ++ toString s.totalTheorems ++ ",\n" ++
  "  \"transitive_closure_constants_audited\": " ++ toString s.transitiveClosureConsts ++ ",\n" ++
  "  \"violations\": [" ++ String.intercalate ", " violObjs ++ "],\n" ++
  "  \"theorems\": [\n    " ++ String.intercalate ",\n    " thmObjs ++ "\n  ]\n" ++
  "}\n"

end AlayaFormal.AuditAxioms

unsafe def main (args : List String) : IO UInt32 := do
  Lean.initSearchPath (← Lean.findSysroot)
  let diskMods ← AlayaFormal.AuditAxioms.discoverDiskProofModules "."
  let baseEnv ← Lean.importModules #[{ module := `AlayaFormal, importAll := true }] {}
  let projImports := baseEnv.header.moduleNames.filterMap fun m ↦
    if AlayaFormal.AuditAxioms.isProjectProofModule m then
      some ({ module := m, importAll := true } : Lean.Import)
    else
      none
  let env ← Lean.importModules projImports {}
  let summary := AlayaFormal.AuditAxioms.auditEnvironment env diskMods
  let mut jsonOut : Option String := none
  let mut i := 0
  while i < args.length do
    if args[i]! == "--json" && i + 1 < args.length then
      jsonOut := some args[i + 1]!
      i := i + 2
    else
      i := i + 1
  match jsonOut with
  | some path => IO.FS.writeFile path summary.toJson
  | none => pure ()

  let passed := summary.violations.isEmpty && summary.selfTestPassed &&
    summary.totalTheorems > 0 && summary.missingDiskModules.isEmpty && !summary.diskModules.isEmpty
  IO.println s!"=== AlayaFormal Transitive Axiom Audit ({if passed then "PASS" else "FAIL"}) ==="
  IO.println s!"Lean version           : {summary.leanVersion}"
  IO.println s!"Disk / Audited modules : {summary.diskModules.length} / {summary.auditedModules.length}"
  IO.println s!"Missing disk imports   : {summary.missingDiskModules}"
  IO.println s!"Total constants audited: {summary.totalConstants}"
  IO.println s!"Total theorems audited : {summary.totalTheorems}"
  IO.println s!"Transitive kernel DAG  : {summary.transitiveClosureConsts} constants"
  IO.println s!"Observed axioms        : {summary.observedAxioms}"
  IO.println s!"Auditor self-test      : {summary.selfTestPassed}"
  if !passed then
    for v in summary.violations do
      IO.eprintln s!"VIOLATION [{v.moduleName}] {v.declName}: {v.reason}"
    return 1
  return 0
