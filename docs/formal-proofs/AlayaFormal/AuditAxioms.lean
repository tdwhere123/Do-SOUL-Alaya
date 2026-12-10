import Lean
import Lean.Util.CollectAxioms

/-!
# Automated Transitive Axiom and Proof-Integrity Auditor

Loads the compiled `AlayaFormal` module graph into `Lean.Environment` (including private
module declarations via `importAll := true`) and audits every constant across `AlayaFormal`
and all `AlayaFormal.*` proof modules together with its full transitive dependency closure:
- Zero `sorry` / `sorryAx`.
- Zero custom `axiom` declarations and zero `unsafe` declarations in project proof modules.
- Only standard Lean kernel axioms `{propext, Classical.choice, Quot.sound}` permitted
  (rejecting `Lean.ofReduceBool`, `Lean.trustCompiler`, and any non-standard axiom).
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
  leanVersion      : String
  auditedModules   : List Name
  totalConstants   : Nat
  totalTheorems    : Nat
  observedAxioms   : List Name
  theorems         : List TheoremAuditRow
  violations       : List DeclViolation
  selfTestPassed   : Bool
  deriving Repr

def isCompilerGeneratedImplAux (declName : Name) : Bool :=
  match declName with
  | .str _ s =>
    s == "_impl" || s == "_unsafe_rec" || s.startsWith "_cstage" || s.startsWith "_boxed"
  | _ => false

def validateConstant (modName : Name) (cinfo : ConstantInfo) (axioms : List Name) :
    List DeclViolation := Id.run do
  let mut errs : List DeclViolation := []
  let dname := cinfo.name
  match cinfo with
  | .axiomInfo _ =>
    errs := errs.concat {
      moduleName := modName
      declName := dname
      reason := "custom_axiom_declaration_forbidden"
    }
  | _ => pure ()
  if cinfo.isUnsafe && !isCompilerGeneratedImplAux dname then
    errs := errs.concat {
      moduleName := modName
      declName := dname
      reason := "unsafe_declaration_forbidden"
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

def runValidatorSelfTest : Bool :=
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
    type := dummySort
    isUnsafe := false
  }
  let okClean := (validateConstant `AlayaFormal dummyThm
    [``propext, ``Classical.choice, ``Quot.sound]).isEmpty
  let catchesSorry := !(validateConstant `AlayaFormal dummyThm [``sorryAx]).isEmpty
  let catchesReduceBool := !(validateConstant `AlayaFormal dummyThm [`Lean.ofReduceBool]).isEmpty
  let catchesCustomAx := !(validateConstant `AlayaFormal dummyAx []).isEmpty
  okClean && catchesSorry && catchesReduceBool && catchesCustomAx

private def collectAxiomsInEnv (env : Environment) (declName : Name) : List Name :=
  ((Lean.collectAxioms (m := EnvReader) declName).run env).toList

def auditEnvironment (env : Environment) : AuditSummary := Id.run do
  let modNames := env.header.moduleNames
  let modDataArr := env.header.moduleData
  let mut auditedMods : List Name := []
  let mut totalConsts : Nat := 0
  let mut totalThms : Nat := 0
  let mut allObserved : List Name := []
  let mut thmRows : List TheoremAuditRow := []
  let mut violations : List DeclViolation := []

  for idx in [:modNames.size] do
    let modName := modNames[idx]!
    if isProjectProofModule modName then
      auditedMods := auditedMods.concat modName
      if h : idx < modDataArr.size then
        let mdata := modDataArr[idx]
        for cinfo in mdata.constants do
          totalConsts := totalConsts + 1
          let axs := collectAxiomsInEnv env cinfo.name
          for ax in axs do
            if !allObserved.contains ax then
              allObserved := allObserved.concat ax
          let errs := validateConstant modName cinfo axs
          violations := violations ++ errs
          match cinfo with
          | .thmInfo _ =>
            totalThms := totalThms + 1
            thmRows := thmRows.concat {
              moduleName := modName
              declName := cinfo.name
              axioms := axs
            }
          | _ => pure ()

  let selfOk := runValidatorSelfTest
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
    auditedModules := auditedMods
    totalConstants := totalConsts
    totalTheorems := totalThms
    observedAxioms := allObserved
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
  let status := if s.violations.isEmpty && s.selfTestPassed && s.totalTheorems > 0
    then "PASS" else "FAIL"
  let hasSorry := s.violations.any (fun v ↦ v.reason == "contains_sorryAx")
  let hasCustomAx := s.violations.any (fun v ↦ v.reason == "custom_axiom_declaration_forbidden")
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
  "  \"self_test_passed\": " ++ (if s.selfTestPassed then "true" else "false") ++ ",\n" ++
  "  \"zero_sorry_ax\": " ++ (if !hasSorry then "true" else "false") ++ ",\n" ++
  "  \"zero_custom_axioms\": " ++ (if !hasCustomAx then "true" else "false") ++ ",\n" ++
  "  \"only_standard_axioms\": " ++ (if s.violations.isEmpty then "true" else "false") ++ ",\n" ++
  "  \"allowed_axioms\": " ++ jsonStrList (allowedStandardAxioms.map Name.toString) ++ ",\n" ++
  "  \"observed_axioms\": " ++ jsonStrList (s.observedAxioms.map Name.toString) ++ ",\n" ++
  "  \"audited_modules\": " ++ jsonStrList (s.auditedModules.map Name.toString) ++ ",\n" ++
  "  \"total_constants_audited\": " ++ toString s.totalConstants ++ ",\n" ++
  "  \"total_theorems_audited\": " ++ toString s.totalTheorems ++ ",\n" ++
  "  \"violations\": [" ++ String.intercalate ", " violObjs ++ "],\n" ++
  "  \"theorems\": [\n    " ++ String.intercalate ",\n    " thmObjs ++ "\n  ]\n" ++
  "}\n"

end AlayaFormal.AuditAxioms

unsafe def main (args : List String) : IO UInt32 := do
  Lean.initSearchPath (← Lean.findSysroot)
  let baseEnv ← Lean.importModules #[{ module := `AlayaFormal, importAll := true }] {}
  -- Re-import every discovered AlayaFormal.* proof module with `importAll := true`
  -- so even private helper lemmas inside submodules are loaded and audited.
  let projImports := baseEnv.header.moduleNames.filterMap fun m ↦
    if AlayaFormal.AuditAxioms.isProjectProofModule m then
      some ({ module := m, importAll := true } : Lean.Import)
    else
      none
  let env ← Lean.importModules projImports {}
  let summary := AlayaFormal.AuditAxioms.auditEnvironment env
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

  let passed := summary.violations.isEmpty && summary.selfTestPassed && summary.totalTheorems > 0
  IO.println s!"=== AlayaFormal Transitive Axiom Audit ({if passed then "PASS" else "FAIL"}) ==="
  IO.println s!"Lean version           : {summary.leanVersion}"
  IO.println s!"Audited modules        : {summary.auditedModules.length} ({summary.auditedModules})"
  IO.println s!"Total constants audited: {summary.totalConstants}"
  IO.println s!"Total theorems audited : {summary.totalTheorems}"
  IO.println s!"Observed axioms        : {summary.observedAxioms}"
  IO.println s!"Auditor self-test      : {summary.selfTestPassed}"
  if !passed then
    for v in summary.violations do
      IO.eprintln s!"VIOLATION [{v.moduleName}] {v.declName}: {v.reason}"
    return 1
  return 0
